"""ReAct 运行时。

对应技术需求方案第六章：
* 一轮决策产出结构化行动（action_type、工具、参数、预期证据、理由、停止条件）；
* 工具参数经 Schema 校验与权限检查后执行；
* 每轮落盘检查点，进程重启可继续；
* 同一失败无新证据时最多自动重试 2 次，禁止无限重复同一调用；
* 预算（轮数、墙钟）耗尽保存进展并说明未完成，不假装成功。

本版新增「完成闸门」（Completion Gate）：
模型宣布 finish 时，运行时先检查交付是否完整。不完整就驳回，并给出一条具体、
可执行的指令（缺什么、下一步该调哪个工具），而不是让它在沙箱里一直探索下去。
这解决两个实测问题：只用沙箱时算完不收尾、工具面收窄后提前收工。
"""
from __future__ import annotations

import json
import time
import uuid
from dataclasses import dataclass, field
from pathlib import Path

from ..tools import REGISTRY, ToolCall, ToolContext, ToolResult
from .model_port import Action, ActionFormatError, AgentContextView, ModelPort

MAX_SAME_FAILURE = 3
MAX_SAME_SUCCESS = 2
MAX_RETRY = 2


@dataclass
class CompletionPolicy:
    """交付完整性要求。可由调用方按任务类型放宽。"""
    require_report: bool = True                 # 必须生成报告
    require_report_check: bool = True           # 生成后必须做发布前检查
    require_evidence_when_sandbox_used: bool = True   # 用过沙箱就必须登记结论
    max_sandbox_without_evidence: int = 4       # 沙箱执行到这个次数还没登记，就催收尾
    max_sandbox_calls: int = 8                  # 沙箱总调用上限
    max_blocked_finishes: int = 2               # 最多驳回几次提前结束


@dataclass
class Step:
    index: int
    thought: str
    tool: str
    arguments: dict
    ok: bool
    status: str
    summary: str
    observation: str
    duration_ms: int = 0
    error_code: str | None = None
    evidence_count: int = 0
    artifacts: list[dict] = field(default_factory=list)

    def to_dict(self) -> dict:
        return {"index": self.index, "thought": self.thought, "tool": self.tool,
                "arguments": self.arguments, "ok": self.ok, "status": self.status,
                "summary": self.summary, "observation": self.observation[:2500],
                "duration_ms": self.duration_ms,
                "error_code": self.error_code, "evidence_count": self.evidence_count,
                "artifacts": self.artifacts}


@dataclass
class AgentRun:
    run_id: str
    task: str
    model_name: str
    project_id: str
    steps: list[Step] = field(default_factory=list)
    stop_reason: str = ""
    final_answer: str = ""
    warnings: list[str] = field(default_factory=list)
    started_at: str = ""
    finished_at: str = ""
    elapsed_ms: int = 0
    directives: list[str] = field(default_factory=list)
    nudges: list[str] = field(default_factory=list)
    blocked_finishes: int = 0

    @property
    def tool_calls(self) -> int:
        return len(self.steps)

    @property
    def artifacts(self) -> list[dict]:
        return [a for step in self.steps for a in step.artifacts]

    def to_dict(self) -> dict:
        return {
            "run_id": self.run_id, "task": self.task, "model": self.model_name,
            "project_id": self.project_id, "stop_reason": self.stop_reason,
            "final_answer": self.final_answer, "warnings": self.warnings,
            "started_at": self.started_at, "finished_at": self.finished_at,
            "elapsed_ms": self.elapsed_ms, "tool_calls": self.tool_calls,
            "directives": self.directives, "nudges": self.nudges,
            "blocked_finishes": self.blocked_finishes,
            "steps": [s.to_dict() for s in self.steps],
            "artifacts": self.artifacts,
        }

    def render_trace(self) -> str:
        lines = [f"# 运行轨迹 {self.run_id}",
                 f"任务：{self.task}",
                 f"模型端口：{self.model_name}",
                 f"停止原因：{self.stop_reason}",
                 f"工具调用：{self.tool_calls} 次，耗时 {self.elapsed_ms} ms"]
        if self.blocked_finishes:
            lines.append(f"被驳回的提前结束：{self.blocked_finishes} 次")
        if self.nudges:
            lines.append(f"沙箱催收尾指令：{len(self.nudges)} 次")
        lines.append("")
        for step in self.steps:
            mark = "✓" if step.ok else "✗"
            lines.append(f"## {step.index}. {mark} {step.tool}")
            if step.thought:
                lines.append(f"理由：{step.thought}")
            if step.arguments:
                lines.append(f"参数：{json.dumps(step.arguments, ensure_ascii=False)[:600]}")
            lines.append(f"结果：{step.status}　{step.summary}")
            if step.error_code:
                lines.append(f"错误码：{step.error_code}")
            if step.evidence_count:
                lines.append(f"证据：{step.evidence_count} 处来源定位")
            lines.append("")
        if self.directives:
            lines.append("## 运行时下发的收尾指令")
            for item in self.directives:
                lines.append(f"- {item}")
            lines.append("")
        if self.final_answer:
            lines += ["## 交付说明", self.final_answer]
        return "\n".join(lines)


class ReactRuntime:
    def __init__(self, context: ToolContext, model: ModelPort, *,
                 max_rounds: int = 24, max_seconds: float = 600.0,
                 checkpoint_dir: Path | None = None,
                 policy: CompletionPolicy | None = None):
        self.context = context
        self.model = model
        self.max_rounds = max_rounds
        self.max_seconds = max_seconds
        self.checkpoint_dir = checkpoint_dir
        self.policy = policy or CompletionPolicy()
        self.run = AgentRun(run_id=f"RUN_{uuid.uuid4().hex[:10]}", task="",
                            model_name=getattr(model, "name", type(model).__name__),
                            project_id=context.project_id)
        self._failure_counts: dict[str, int] = {}
        self._success_counts: dict[str, int] = {}
        self._started = 0.0
        # 进度计数，供完成闸门判断
        self._sandbox_calls = 0
        self._sandbox_ok = 0
        self._submissions = 0
        self._report_built = False
        self._report_validated = False
        self._pending_directive = ""

    # -- 上下文 -------------------------------------------------------------
    def _tools_for_actor(self) -> list[dict]:
        return REGISTRY.describe_for(self.context.actor, self.context.profile)

    def _view(self, task: str) -> AgentContextView:
        steps = [{"index": s.index, "tool": s.tool, "arguments": s.arguments,
                  "ok": s.ok, "observation_head": s.summary[:160],
                  "artifacts": [a.get("path") for a in s.artifacts if a.get("path")]}
                 for s in self.run.steps]
        summary = {
            "project_id": self.context.project_id,
            "snapshot_id": self.context.snapshot_id,
            "sandbox_calls": self._sandbox_calls,
            "evidence_submitted": self._submissions,
            "report_built": self._report_built,
        }
        last = self.run.steps[-1].observation if self.run.steps else ""
        return AgentContextView(task=task, tools=self._tools_for_actor(), steps=steps,
                                round=len(self.run.steps) + 1, max_rounds=self.max_rounds,
                                project_summary=summary, last_observation=last,
                                directive=self._pending_directive)

    # -- 完成闸门 -----------------------------------------------------------
    def _completion_blockers(self) -> list[str]:
        """返回"还不能收工"的具体理由；空列表表示交付完整。"""
        blockers: list[str] = []
        available = {tool["name"] for tool in self._tools_for_actor()}
        if (self.policy.require_report and "report_artifacts_build_docx" in available
                and not self._report_built):
            blockers.append("未生成评估报告：还没有成功调用 report_artifacts_build_docx")
        if (self.policy.require_report_check and "report_artifacts_validate_report" in available
                and self._report_built and not self._report_validated):
            blockers.append("报告未做发布前检查：需要调用 report_artifacts_validate_report")
        if (self.policy.require_evidence_when_sandbox_used
                and self._sandbox_calls > 0 and self._submissions == 0):
            blockers.append(
                f"沙箱已执行 {self._sandbox_calls} 次但未登记任何结论："
                "探索得到的数值必须用 review_audit_submit_evidence 登记，"
                "或说明为何无法得出可登记的结论")
        return blockers

    def _directive_for_blockers(self, blockers: list[str]) -> str:
        lines = ["【运行时驳回：任务尚未完成】"]
        for item in blockers:
            lines.append(f"- {item}")
        lines.append("下一步请二选一：")
        lines.append("1. 调用上面提到的缺失工具补齐交付；")
        lines.append("2. 如果确实无法补齐，直接 action=finish，并在 final_answer 里逐条说明"
                     "缺什么、为什么缺、对结论有什么影响。")
        lines.append("不要再重复已经失败的动作，也不要用沙箱继续试探。")
        return "\n".join(lines)

    def _update_progress(self, step: Step) -> None:
        if not step.ok:
            return
        if step.tool == "bash_sandbox_run_python":
            self._sandbox_ok += 1
        if step.tool == "review_audit_submit_evidence":
            self._submissions += 1
        if step.tool == "report_artifacts_build_docx":
            self._report_built = True
        if step.tool == "report_artifacts_validate_report":
            self._report_validated = True

    def _sandbox_budget_exhausted(self) -> bool:
        return self._sandbox_calls >= self.policy.max_sandbox_calls

    def _needs_evidence_nudge(self) -> bool:
        return (self._sandbox_calls >= self.policy.max_sandbox_without_evidence
                and self._submissions == 0)

    # -- 主循环 -------------------------------------------------------------
    def run_task(self, task: str) -> AgentRun:
        self.run.task = task
        self.run.started_at = time.strftime("%Y-%m-%d %H:%M:%S")
        self._started = time.time()

        while True:
            if len(self.run.steps) >= self.max_rounds:
                self.run.stop_reason = f"达到轮数上限 {self.max_rounds}，已保存进展"
                break
            if time.time() - self._started > self.max_seconds:
                self.run.stop_reason = f"达到墙钟上限 {self.max_seconds:.0f}s，已保存进展"
                break

            if self._needs_evidence_nudge() and not self._pending_directive:
                nudge = self._directive_for_blockers([
                    f"沙箱已执行 {self._sandbox_calls} 次，仍未登记任何结论。"
                    "继续探索不会让结果更可信，请立刻收尾"])
                self._pending_directive = nudge
                self.run.nudges.append(nudge)

            view = self._view(task)
            try:
                action = self.model.choose(view)
            except ActionFormatError as exc:
                self.run.warnings.append(f"行动解析失败：{exc}")
                self.run.stop_reason = f"模型输出无法解析：{exc}"
                break

            if action.kind == "finish":
                blockers = self._completion_blockers()
                if blockers and self.run.blocked_finishes < self.policy.max_blocked_finishes:
                    self.run.blocked_finishes += 1
                    directive = self._directive_for_blockers(blockers)
                    self.run.directives.append(directive)
                    self._pending_directive = directive
                    continue
                if blockers:
                    for item in blockers:
                        self.run.warnings.append(f"交付不完整（已驳回 "
                                                 f"{self.run.blocked_finishes} 次）：{item}")
                self.run.final_answer = action.final_answer or action.thought
                self.run.stop_reason = ("任务完成" if not blockers
                                        else "任务结束但交付不完整")
                self._validate_deliverables()
                break

            if action.kind == "ask_user":
                self.run.final_answer = action.question
                self.run.stop_reason = "需要用户补充资料"
                break

            step = self._execute(action)
            self.run.steps.append(step)
            self._update_progress(step)
            self._pending_directive = ""
            try:
                self.model.observe(action, step.observation, step.ok)
            except Exception:                       # 模型侧观察失败不影响主循环
                pass
            self._checkpoint()

            key = f"{step.tool}:{json.dumps(step.arguments, sort_keys=True, ensure_ascii=False)}"
            if step.ok:
                self._success_counts[key] = self._success_counts.get(key, 0) + 1
                if self._success_counts[key] > MAX_SAME_SUCCESS:
                    self.run.stop_reason = (
                        f"工具 {step.tool} 以相同参数成功执行 {self._success_counts[key]} 次，"
                        "无新增进展，停止以避免空转")
                    break
            else:
                self._failure_counts[key] = self._failure_counts.get(key, 0) + 1
                if self._failure_counts[key] >= MAX_SAME_FAILURE:
                    self.run.stop_reason = (
                        f"工具 {step.tool} 以相同参数连续失败 {MAX_SAME_FAILURE} 次，"
                        "无新增证据，停止重试")
                    break

        self.run.finished_at = time.strftime("%Y-%m-%d %H:%M:%S")
        self.run.elapsed_ms = int((time.time() - self._started) * 1000)
        self._checkpoint()
        return self.run

    def _execute(self, action: Action) -> Step:
        index = len(self.run.steps) + 1

        if action.tool == "bash_sandbox_run_python":
            if self._sandbox_budget_exhausted():
                return Step(index=index, thought=action.thought, tool=action.tool,
                            arguments=action.arguments, ok=False, status="denied",
                            summary=f"沙箱调用已达上限 {self.policy.max_sandbox_calls} 次",
                            observation=(
                                "沙箱额度已用尽。请立刻二选一："
                                "用 review_audit_submit_evidence 登记已有结论，"
                                "或 finish 并说明无法得出可登记结论的原因。"),
                            error_code="RESOURCE_LIMIT")
            self._sandbox_calls += 1

        spec = REGISTRY.get(action.tool)
        if spec is None:
            return Step(index=index, thought=action.thought, tool=action.tool,
                        arguments=action.arguments, ok=False, status="failed",
                        summary=f"未注册的工具 {action.tool}",
                        observation=f"工具 {action.tool} 不存在，请从工具清单中选择",
                        error_code="INVALID_ARGUMENT")

        call = ToolCall(tool=action.tool, arguments=action.arguments,
                        project_root=str(self.context.project_root),
                        run_id=self.run.run_id, snapshot_id=self.context.snapshot_id,
                        actor=self.context.actor)
        result: ToolResult = REGISTRY.call(call, self.context)
        self.run.project_id = self.context.project_id
        return Step(
            index=index, thought=action.thought, tool=action.tool,
            arguments=action.arguments, ok=result.ok, status=result.status.value,
            summary=result.summary, observation=result.compact(),
            duration_ms=int(result.provenance.get("duration_ms", 0)),
            error_code=result.error_code.value if result.error_code else None,
            evidence_count=len(result.evidence_refs), artifacts=result.artifacts,
        )

    def _validate_deliverables(self) -> None:
        """结束前的最后一道检查，把"没做完"如实写进交付说明。"""
        tools = {s.tool for s in self.run.steps if s.ok}
        if not tools:
            self.run.warnings.append("未执行任何工具即结束，交付不可信")
        if "report_artifacts_build_docx" in tools and "report_artifacts_validate_report" not in tools:
            self.run.warnings.append("已生成报告但未做发布前检查")
        if "survey_data_validate_dataset" not in tools:
            self.run.warnings.append("未做数据质量检查即给出结论")
        if "report_artifacts_build_docx" not in tools:
            self.run.warnings.append("未生成评估报告，交付不完整")
        if self._sandbox_calls and not self._submissions:
            self.run.warnings.append(
                f"沙箱执行 {self._sandbox_calls} 次但未登记任何结论，探索结果未被采用")
        if self.run.warnings:
            self.run.final_answer += "\n\n限制说明：\n" + "\n".join(
                f"- {w}" for w in self.run.warnings)

    # -- 检查点 -------------------------------------------------------------
    def _checkpoint(self) -> None:
        if not self.checkpoint_dir:
            return
        self.checkpoint_dir.mkdir(parents=True, exist_ok=True)
        path = self.checkpoint_dir / f"{self.run.run_id}.json"
        payload = {
            "run": self.run.to_dict(),
            "progress": {
                "sandbox_calls": self._sandbox_calls,
                "submissions": self._submissions,
                "report_built": self._report_built,
                "report_validated": self._report_validated,
            },
            "context": {"project_root": str(self.context.project_root),
                        "actor": self.context.actor,
                        "profile": self.context.profile,
                        "snapshot_id": self.context.snapshot_id},
            "saved_at": time.strftime("%Y-%m-%d %H:%M:%S"),
        }
        tmp = path.with_suffix(".tmp")
        tmp.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
        tmp.replace(path)


def load_checkpoint(path: Path) -> dict:
    return json.loads(Path(path).read_text(encoding="utf-8"))
