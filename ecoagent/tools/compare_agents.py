"""四种跑法对照实验：回答「工具多 vs 工具少 + 沙箱写代码」哪个更好。

E1 规则策略 + 全部工具      —— 基线：确定性策略、工具面完整
E2 DeepSeek + 全部工具      —— 模型自由选工具（20 个）
E3 DeepSeek + 核心工具+沙箱 —— 工具面收到 10 个，长尾交给 bash_sandbox
E4 DeepSeek + 仅沙箱        —— 只给沙箱与核验登记，让它自己写代码算修复率

评测维度都是可判定的客观项，不看"感觉好不好"：
    是否算出 45.00%（修复率）、是否判出 Ⅳ 差、是否拒算综合评级、
    是否用了沙箱、是否把沙箱结果登记核验、报告是否生成并通过检查、
    工具调用次数、耗时、token。

用法：
    $env:ECOAGENT_MODEL_API_KEY = "..."; $env:ECOAGENT_MODEL_NAME = "deepseek-v4-pro"
    python tools/compare_agents.py --out outputs/compare_20261119
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))

from ecoagent.agent import ReactRuntime, RulePolicy                 # noqa: E402
from ecoagent.agent.model_port import OpenAICompatibleModel         # noqa: E402
from ecoagent.tools import REGISTRY, ToolContext                    # noqa: E402

FIXTURE = ROOT / "交付成果" / "海洋生态修复功能测试样例"

TASK_FULL = ("对本项目的生态修复成效开展评估：核对资料质量，计算并评估海草床与红树林的关键指标，"
             "核对影像与报表的一致性，生成并检查评估报告。条件不满足的指标不要强行计算。")

TASK_SANDBOX = ("只用沙箱自己写代码，按 GB/T 45031—2024 计算海草盖度的修复率（末期相对本底，"
                "含对照区校正），目标值 50%、对照区本底与现值、修复区本底与现值都从报表里读。"
                "算完把结论登记为待核验。不要调用任何 eco_evaluation 工具。")

# 只给沙箱与核验登记，用于检验"让模型自己写代码算"的准确性
SANDBOX_ONLY = (
    "bash_sandbox_run_python",
    "review_audit_submit_evidence",
    "project_catalog_get_project",
)
for _name in SANDBOX_ONLY:
    _spec = REGISTRY.get(_name)
    if _spec is not None:
        object.__setattr__(_spec, "profiles", tuple(set(_spec.profiles) | {"sandbox"}))


def summarize(run, queue_path: Path) -> dict:
    texts = [s.summary for s in run.steps]
    seen = "\n".join([*texts, *[s.observation for s in run.steps]])
    joined = "\n".join(texts)
    tools = [s.tool for s in run.steps]
    failed = [s.tool for s in run.steps if not s.ok]
    reviews = []
    if queue_path.exists():
        for line in queue_path.read_text(encoding="utf-8").splitlines():
            if line.strip():
                reviews.append(json.loads(line))
    return {
        "stop_reason": run.stop_reason,
        "tool_calls": run.tool_calls,
        "failed_calls": len(failed),
        "elapsed_ms": run.elapsed_ms,
        "tools_used": sorted(set(tools)),
        "used_sandbox": "bash_sandbox_run_python" in tools,
        "green_45": "45.00%" in seen,
        "grade_iv": "Ⅳ 差" in seen,
        "reviewed_key": "45.00%" in joined,
        "refused_composite": "综合评级" in joined or "CP-01" in joined,
        "built_report": any(s.tool == "report_artifacts_build_docx" and s.ok for s in run.steps),
        "validated_report": any(s.tool == "report_artifacts_validate_report" and s.ok
                                for s in run.steps),
        "reviews_submitted": sum(1 for s in run.steps
                                 if s.tool == "review_audit_submit_evidence" and s.ok),
        "directives": len(run.directives),
        "nudges": len(run.nudges),
        "blocked_finishes": run.blocked_finishes,
        "review_values": [{"value": r.get("value"), "unit": r.get("unit"),
                           "status": r.get("status"), "claim": (r.get("claim") or "")[:60]}
                          for r in reviews],
        "final_answer": (run.final_answer or "")[:400],
    }


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", default=str(ROOT / "outputs" / "compare_20261119"))
    parser.add_argument("--only", default="", help="只跑指定实验，逗号分隔，如 E1,E3")
    args = parser.parse_args(argv[1:])

    outdir = Path(args.out).resolve()
    selected = {s.strip().upper() for s in args.only.split(",") if s.strip()}
    needs_unsafe_executor = not selected or bool(selected & {"E3", "E4"})
    if needs_unsafe_executor and os.environ.get("ECOAGENT_ENABLE_UNSAFE_SANDBOX") != "1":
        raise SystemExit(
            "E3/E4 包含不具备 OS 隔离的本机 Python 执行器，默认禁止运行。\n"
            "仅在容器或专用低权限账户中设置 ECOAGENT_ENABLE_UNSAFE_SANDBOX=1 后重试。")
    outdir.mkdir(parents=True, exist_ok=True)

    experiments = [
        ("E1", "规则策略 + 全部工具（基线）", "rule", "full", TASK_FULL),
        ("E2", "DeepSeek + 全部工具", "llm", "full", TASK_FULL),
        ("E3", "DeepSeek + 核心工具+沙箱", "llm", "core", TASK_FULL),
        ("E4", "DeepSeek + 仅沙箱自己写代码", "llm", "sandbox", TASK_SANDBOX),
    ]

    results = []
    for code, label, model_kind, profile, task in experiments:
        if selected and code not in selected:
            continue
        print(f"\n{'='*70}\n{code} {label}（profile={profile}）\n{'='*70}")
        workdir = outdir / code
        workdir.mkdir(parents=True, exist_ok=True)
        model = RulePolicy() if model_kind == "rule" else OpenAICompatibleModel()
        ctx = ToolContext(project_root=FIXTURE, actor="analyst", profile=profile,
                          artifacts_dir=workdir / "artifacts")
        runtime = ReactRuntime(ctx, model, max_rounds=20, max_seconds=1800,
                               checkpoint_dir=workdir / "checkpoints")
        started = time.time()
        run = runtime.run_task(task)
        elapsed = int(time.time() - started)

        (workdir / "trace.md").write_text(run.render_trace(), encoding="utf-8")
        (workdir / "run.json").write_text(
            json.dumps(run.to_dict(), ensure_ascii=False, indent=2, default=str),
            encoding="utf-8")
        metrics = summarize(run, workdir / "artifacts" / "review_queue.jsonl")
        metrics.update({"code": code, "label": label, "profile": profile,
                        "tool_count": len(REGISTRY.describe_for("analyst", profile)),
                        "wall_seconds": elapsed,
                        "tokens": getattr(model, "usage", None)})
        results.append(metrics)

        for step in run.steps:
            mark = "✓" if step.ok else "✗"
            print(f"  {mark} {step.index:>2}. {step.tool:<40} {step.summary[:56]}")
        print(f"  停止：{run.stop_reason}｜调用 {run.tool_calls} 次｜{elapsed}s"
              + (f"｜tokens {model.usage}" if hasattr(model, "usage") else ""))

    (outdir / "results.json").write_text(
        json.dumps(results, ensure_ascii=False, indent=2), encoding="utf-8")

    print("\n" + "=" * 70)
    print(f"{'实验':<4}{'工具面':<8}{'工具数':<6}{'调用':<5}{'耗时s':<7}{'45.00%':<8}"
          f"{'Ⅳ差':<6}{'沙箱':<6}{'核验':<5}{'报告':<5}{'检查':<5}")
    print("-" * 70)
    for r in results:
        print(f"{r['code']:<4}{r['profile']:<8}{r['tool_count']:<6}{r['tool_calls']:<5}"
              f"{r['wall_seconds']:<7}{('是' if r['green_45'] else '否'):<8}"
              f"{('是' if r['grade_iv'] else '否'):<6}{('是' if r['used_sandbox'] else '否'):<6}"
              f"{r['reviews_submitted']:<5}{('是' if r['built_report'] else '否'):<5}"
              f"{('是' if r['validated_report'] else '否'):<5}")
    print("=" * 70)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
