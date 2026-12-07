"""ReAct 运行时测试：行动解析、完整循环、故障适应、预算与防空转。"""
from __future__ import annotations

import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))

from ecoagent.agent import (  # noqa: E402
    Action, ActionFormatError, ReactRuntime, RulePolicy, parse_action,
)
from ecoagent.tools import ToolContext  # noqa: E402

FIXTURE = ROOT / "交付成果" / "海洋生态修复功能测试样例"


class ScriptedModel:
    """按脚本吐行动，用来测试运行时本身（而不是策略）。"""
    name = "scripted"

    def __init__(self, actions: list[Action]):
        self.actions = list(actions)
        self.index = 0

    def choose(self, ctx) -> Action:
        if self.index < len(self.actions):
            action = self.actions[self.index]
            self.index += 1
            return action
        return Action(thought="脚本结束", kind="finish", final_answer="done")

    def observe(self, action, observation, ok) -> None:
        return None


class BrokenModel:
    name = "broken"

    def choose(self, ctx):
        raise ActionFormatError("模型输出不是 JSON")

    def observe(self, action, observation, ok) -> None:
        return None


class ActionParseTest(unittest.TestCase):
    def test_plain_json(self) -> None:
        action = parse_action('{"thought":"看资料","action":"call_tool",'
                              '"tool":"project_catalog_get_project","arguments":{}}')
        self.assertEqual(action.kind, "call_tool")
        self.assertEqual(action.tool, "project_catalog_get_project")

    def test_fenced_json(self) -> None:
        action = parse_action('```json\n{"action":"finish","final_answer":"好了"}\n```')
        self.assertEqual(action.kind, "finish")
        self.assertEqual(action.final_answer, "好了")

    def test_json_with_prose(self) -> None:
        action = parse_action('我的决定是：\n{"action":"ask_user","question":"缺目标值"}\n谢谢')
        self.assertEqual(action.kind, "ask_user")
        self.assertEqual(action.question, "缺目标值")

    def test_alias_tool(self) -> None:
        action = parse_action('{"action":"tool","tool":"x","arguments":{}}')
        self.assertEqual(action.kind, "call_tool")

    def test_invalid(self) -> None:
        with self.assertRaises(ActionFormatError):
            parse_action("这不是 JSON")
        with self.assertRaises(ActionFormatError):
            parse_action('{"action":"explode"}')


class RuntimeTest(unittest.TestCase):
    def run_agent(self, model, max_rounds: int = 16):
        import json as _json

        with tempfile.TemporaryDirectory() as tmp:
            ctx = ToolContext(project_root=FIXTURE, artifacts_dir=Path(tmp) / "artifacts")
            runtime = ReactRuntime(ctx, model, max_rounds=max_rounds,
                                   max_seconds=120, checkpoint_dir=Path(tmp) / "ckpt")
            run = runtime.run_task("评估本项目生态修复成效")
            files = sorted((Path(tmp) / "ckpt").glob("*.json"))
            saved = [_json.loads(f.read_text(encoding="utf-8")) for f in files]
            return run, saved

    def test_rule_policy_full_chain(self) -> None:
        run, checkpoints = self.run_agent(RulePolicy())
        self.assertEqual(run.stop_reason, "任务完成")
        tools = [s.tool for s in run.steps if s.ok]
        for required in ("project_catalog_get_project", "survey_data_validate_dataset",
                         "eco_evaluation_list_results", "geo_image_measure_change",
                         "report_artifacts_build_docx", "report_artifacts_validate_report"):
            self.assertIn(required, tools, f"轨迹缺少 {required}")
        self.assertFalse(run.warnings, f"不应有交付告警：{run.warnings}")
        self.assertTrue(any(a["kind"] == "docx" for a in run.artifacts))
        # 检查点按 run 覆盖写入，内容始终是"最新一轮"的状态
        self.assertEqual(len(checkpoints), 1, "应落盘检查点文件")
        saved = checkpoints[0]
        self.assertEqual(len(saved["run"]["steps"]), len(run.steps))
        self.assertEqual(saved["run"]["stop_reason"], "任务完成")
        self.assertIn("运行轨迹", run.render_trace())

    def test_invalid_json_stops_gracefully(self) -> None:
        run, _ = self.run_agent(BrokenModel())
        self.assertIn("无法解析", run.stop_reason)
        self.assertEqual(run.tool_calls, 0)

    def test_repeated_failure_guard(self) -> None:
        """同一个必然失败的动作重复 3 次后必须停下，不能无限重试。"""
        bad = Action(thought="试图给拒算结果判级", kind="call_tool",
                     tool="eco_evaluation_evaluate_rules", arguments={"result_id": "CP-01"})
        run, _ = self.run_agent(ScriptedModel([bad] * 5))
        self.assertIn("连续失败", run.stop_reason)
        self.assertLessEqual(len(run.steps), 3)
        self.assertTrue(all(not s.ok for s in run.steps))

    def test_repeated_success_guard(self) -> None:
        """同一个成功的动作重复执行也算空转，必须停下。"""
        same = Action(thought="重复查目标", kind="call_tool",
                      tool="project_catalog_get_targets", arguments={})
        run, _ = self.run_agent(ScriptedModel([same] * 5))
        self.assertIn("无新增进展", run.stop_reason)
        self.assertLessEqual(len(run.steps), 3)

    def test_finish_without_work_is_blocked(self) -> None:
        """一个工具都没调就宣布完成，必须被闸门驳回，最后如实标注交付不完整。"""
        run, _ = self.run_agent(ScriptedModel([Action(thought="直接交付", kind="finish",
                                                     final_answer="完成了")]))
        self.assertEqual(run.blocked_finishes, 2, "应驳回两次（达到上限）")
        self.assertEqual(run.stop_reason, "任务结束但交付不完整")
        self.assertTrue(run.directives)
        self.assertIn("未生成评估报告", run.directives[0])
        self.assertTrue(any("交付不完整" in w for w in run.warnings))

    def test_gate_directive_names_missing_tool(self) -> None:
        run, _ = self.run_agent(ScriptedModel([Action(thought="收工", kind="finish",
                                                     final_answer="done")]))
        directive = run.directives[0]
        self.assertIn("report_artifacts_build_docx", directive)
        self.assertIn("二选一", directive)

    def test_rule_policy_passes_gate_cleanly(self) -> None:
        run, _ = self.run_agent(RulePolicy())
        self.assertEqual(run.blocked_finishes, 0, "规则策略交付完整，不应被驳回")
        self.assertEqual(run.stop_reason, "任务完成")

    def test_sandbox_budget_is_enforced(self) -> None:
        actions = [Action(thought="探索", kind="call_tool",
                          tool="bash_sandbox_run_python",
                          arguments={"source": "print(1)", "purpose": f"probe-{i}"})
                   for i in range(10)]
        run, _ = self.run_agent(ScriptedModel(actions), max_rounds=14)
        denied = [s for s in run.steps if s.error_code == "RESOURCE_LIMIT"]
        self.assertTrue(denied, "超出沙箱额度应被拒绝")
        self.assertIn("沙箱调用已达上限", denied[0].summary)
        self.assertLessEqual(len([s for s in run.steps
                                  if s.tool == "bash_sandbox_run_python" and s.ok]), 8)

    def test_round_budget(self) -> None:
        noisy = Action(thought="查目标", kind="call_tool",
                       tool="project_catalog_get_targets", arguments={})
        run, _ = self.run_agent(ScriptedModel([noisy] * 10), max_rounds=3)
        self.assertLessEqual(len(run.steps), 3)
        self.assertTrue(run.stop_reason)

    def test_ask_user(self) -> None:
        run, _ = self.run_agent(ScriptedModel([
            Action(thought="缺目标", kind="ask_user", question="请提供批准的目标值")]))
        self.assertEqual(run.stop_reason, "需要用户补充资料")
        self.assertIn("目标值", run.final_answer)


class DirectiveRenderTest(unittest.TestCase):
    def test_directive_is_rendered_first(self) -> None:
        from ecoagent.agent.model_port import AgentContextView
        view = AgentContextView(task="t", tools=[], steps=[], round=1, max_rounds=5,
                                project_summary={}, last_observation="",
                                directive="【运行时驳回】缺报告")
        rendered = view.render()
        self.assertTrue(rendered.startswith("【运行时指令"))
        self.assertIn("【运行时驳回】缺报告", rendered)
        self.assertLess(rendered.index("运行时指令"), rendered.index("任务："))


class PolicyTest(unittest.TestCase):
    def test_policy_adapts_after_failure(self) -> None:
        """同一动作失败两次后应改道，而不是死循环。"""
        policy = RulePolicy()
        from ecoagent.agent.model_port import AgentContextView

        steps = [
            {"index": 1, "tool": "project_catalog_get_project", "arguments": {}, "ok": True,
             "observation_head": "ok", "artifacts": []},
            {"index": 2, "tool": "survey_data_validate_dataset", "arguments": {}, "ok": True,
             "observation_head": "ok", "artifacts": []},
            {"index": 3, "tool": "eco_evaluation_list_results", "arguments": {}, "ok": True,
             "observation_head": "ok", "artifacts": []},
        ]
        for _ in range(2):
            steps.append({"index": len(steps) + 1, "tool": "eco_evaluation_test_sensitivity",
                          "arguments": {"result_id": "SG-02"}, "ok": False,
                          "observation_head": "failed", "artifacts": []})
        view = AgentContextView(task="t", tools=[], steps=steps, round=6, max_rounds=12,
                                project_summary={}, last_observation="failed")
        action = policy.choose(view)
        self.assertNotEqual((action.tool, action.arguments.get("result_id")),
                            ("eco_evaluation_test_sensitivity", "SG-02"),
                            "失败两次后应改道")


if __name__ == "__main__":
    unittest.main(verbosity=2)
