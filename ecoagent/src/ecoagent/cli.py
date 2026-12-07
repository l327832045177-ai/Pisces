"""命令行入口。

设计原则（技术需求方案第七章第 4 节）：命令行与网页调用同一套业务库，
不把业务计算只放在界面里。本入口是复算与验收的主要通道。

    ecoagent inspect  --input <样例根目录>
    ecoagent facts    --input <样例根目录> --out facts.json
    ecoagent report   --input <样例根目录> --out 报告.docx
    ecoagent run      --input <样例根目录> --out <输出目录>
    ecoagent verify   --input <样例根目录>
    ecoagent anomaly  --input <样例根目录>
"""
from __future__ import annotations

import argparse
import json
import shutil
import sys
import tempfile
from pathlib import Path

from . import facts, rules
from .ingest import ingest
from .project import load_project
from .qc import run_checks, summarize


def _resolve(path: str) -> Path:
    root = Path(path).expanduser().resolve()
    if not (root / "01_项目输入").exists():
        raise SystemExit(f"不是样例根目录（缺 01_项目输入）：{root}")
    return root


def cmd_inspect(args) -> int:
    root = _resolve(args.input)
    ctx = load_project(root)
    print(f"项目编号：{ctx.project_id}")
    print(f"期次：{'、'.join(sorted(ctx.campaigns))}")
    for code in sorted(ctx.campaigns):
        camp = ctx.campaigns[code]
        print(f"  {code} {camp.stage} {camp.date} 复测日 {'、'.join(ctx.campaign_dates[code])}")
    print(f"站位：{len(ctx.stations)} 个")
    zones: dict[str, int] = {}
    for station in ctx.stations.values():
        zones[station.zone.value] = zones.get(station.zone.value, 0) + 1
    for zone, count in zones.items():
        print(f"  {zone}：{count}")
    print(f"目标：{len(ctx.targets)} 条")
    for target in ctx.targets:
        print(f"  [{target.unit}] {target.indicator} {target.direction} {target.value:g}{target.unit_text}"
              f"（{target.deadline}，{target.basis}）")
    return 0


def cmd_facts(args) -> int:
    root = _resolve(args.input)
    pack = facts.build(root)
    out = Path(args.out).resolve()
    facts.dump(pack, out)
    print(f"事实包已写出：{out}")
    print(f"观测 {len(pack.dataset.observations)} 条，报表 {len(pack.dataset.files)} 份，"
          f"结果 {len(pack.results)} 项，问题 {len(pack.issues)} 条")
    return 0


def cmd_report(args) -> int:
    from .report import ReportBuilder

    root = _resolve(args.input)
    pack = facts.build(root)
    out = Path(args.out).resolve()
    ReportBuilder(pack, out).build()
    print(f"报告已生成：{out}")
    print(f"图 {len(pack.rasters)} 项影像、结果 {len(pack.results)} 项、缺口 {len(pack.gaps)} 项")
    return 0


def cmd_run(args) -> int:
    from .report import ReportBuilder

    root = _resolve(args.input)
    outdir = Path(args.out).resolve()
    outdir.mkdir(parents=True, exist_ok=True)

    pack = facts.build(root)
    facts_path = facts.dump(pack, outdir / "facts.json")
    print(f"[1/3] 事实包：{facts_path}")

    report_path = outdir / f"{pack.ctx.project_id}_生态修复成效评估报告.docx"
    ReportBuilder(pack, report_path, figure_dir=outdir / "_figures").build()
    print(f"[2/3] 报告：{report_path}")

    summary = {
        "项目": pack.ctx.project_id,
        "观测数": len(pack.dataset.observations),
        "报表数": len(pack.dataset.files),
        "质量检查": pack.qc,
        "结果": {rid: {"label": r.label, "value": r.value, "unit": r.unit,
                       "status": r.status.value, "grade": r.grade}
                 for rid, r in pack.results.items()},
        "缺口": len(pack.gaps),
    }
    summary_path = outdir / "run_summary.json"
    summary_path.write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"[3/3] 运行摘要：{summary_path}")
    return 0


GOLDEN = [
    ("修复区海草盖度（末期）", "SG-01", 30.0),
    ("海草盖度恢复率", "SG-02", 60.0),
    ("海草盖度修复率", "SG-03", 45.0),
    ("盖度变化量", "SG-06", 20.0),
    ("红树林面积（末期）", "MG-01", 1.1),
    ("面积目标实现程度", "MG-02", 91.66666666666667),
    ("面积变化量", "MG-03", 0.7),
    ("成活率", "MG-04", 77.06896551724138),
    ("保存率", "MG-05", 72.41379310344828),
    ("成活率目标实现程度", "MG-06", 96.33620689655173),
    ("保存率目标实现程度", "MG-07", 96.55172413793103),
    ("补植批次成活率", "MG-08", 80.0),
    ("南片成活率", "MG-09", 67.5),
]


def cmd_verify(args) -> int:
    root = _resolve(args.input)
    pack = facts.build(root)
    failures: list[str] = []

    def _eq(a, e, tol: float = 1e-6) -> bool:
        if e is None:
            return a is None
        if isinstance(e, str):
            return a == e
        if isinstance(e, list):
            return isinstance(a, list) and len(a) == len(e) and all(_eq(x, y, tol) for x, y in zip(a, e))
        if a is None:
            return False
        return abs(a - e) <= max(tol, abs(e) * 1e-9)

    def check(name: str, actual, expected, tol: float = 1e-6) -> None:
        ok = _eq(actual, expected, tol)
        mark = "通过" if ok else "不通过"
        print(f"  [{mark}] {name}: 实际={actual!r} 期望={expected!r}")
        if not ok:
            failures.append(name)

    print("== 数值金标准 ==")
    for name, rid, expected in GOLDEN:
        result = pack.results.get(rid)
        check(name, result.value if result else None, expected)

    print("== 判级金标准 ==")
    check("恢复率等级", pack.results["SG-02"].grade, "Ⅲ 合格")
    check("修复率等级", pack.results["SG-03"].grade, "Ⅳ 差")
    check("面积判级", pack.results["MG-02"].grade, "实现")
    check("成活率判级", pack.results["MG-06"].grade, "实现")
    check("保存率判级", pack.results["MG-07"].grade, "实现")

    print("== 拒绝计算的场景 ==")
    check("茎枝密度恢复率拒绝", pack.results["SG-04"].status.value, "REFUSED")
    check("植被指数拒绝", pack.results["SG-05"].status.value, "REFUSED")
    check("综合评级拒绝", pack.results["CP-01"].status.value, "REFUSED")

    print("== 分期均值 ==")
    for zone, expected in (("SR", [10.0, 22.0, 30.0]), ("SC", [5.0, 5.0, 6.0]), ("SF", [48.0, 49.0, 50.0])):
        actual = [pack.value("seagrass.coverage", c, zone) for c in sorted(pack.aggs["seagrass.coverage"])]
        check(f"{zone} 三期盖度", [round(v, 6) for v in actual if v is not None],
              [round(v, 6) for v in expected])

    print("== 未检出 ==")
    censored = [o for o in pack.dataset.observations if o.is_censored]
    check("左删失记录数", len(censored), 1)
    if censored:
        obs = censored[0]
        check("左删失未写成零", obs.value, None)
        check("左删失保留原文", obs.raw_text, "<0.002")

    print("== 边界判级（表1 / 表3）==")
    cases = [
        ("正向 90.0% 应为基本实现", rules.grade_target_attainment(90.0, "正向")[0], "基本实现"),
        ("正向 90.1% 应为实现", rules.grade_target_attainment(90.1, "正向")[0], "实现"),
        ("正向 70.0% 应为基本实现", rules.grade_target_attainment(70.0, "正向")[0], "基本实现"),
        ("正向 69.9% 应为未实现", rules.grade_target_attainment(69.9, "正向")[0], "未实现"),
        ("负向 110.0% 应为基本实现", rules.grade_target_attainment(110.0, "负向")[0], "基本实现"),
        ("负向 109.9% 应为实现", rules.grade_target_attainment(109.9, "负向")[0], "实现"),
        ("负向 130.0% 应为基本实现", rules.grade_target_attainment(130.0, "负向")[0], "基本实现"),
        ("负向 130.1% 应为未实现", rules.grade_target_attainment(130.1, "负向")[0], "未实现"),
        ("表3 85.0% 应为Ⅰ", rules.grade_seagrass(85.0)[0], "Ⅰ"),
        ("表3 70.0% 应为Ⅱ", rules.grade_seagrass(70.0)[0], "Ⅱ"),
        ("表3 50.0% 应为Ⅲ", rules.grade_seagrass(50.0)[0], "Ⅲ"),
        ("表3 25.0% 应为Ⅳ", rules.grade_seagrass(25.0)[0], "Ⅳ"),
        ("表3 24.9% 应为Ⅴ", rules.grade_seagrass(24.9)[0], "Ⅴ"),
    ]
    for name, actual, expected in cases:
        check(name, actual, expected)

    print()
    if failures:
        print(f"金标准核验未通过 {len(failures)} 项：" + "；".join(failures))
        return 1
    print("金标准核验全部通过")
    return 0


def cmd_check(args) -> int:
    from .check_report import check, write_report

    root = _resolve(args.input)
    pack = facts.build(root)
    docx_path = Path(args.docx).resolve()
    if not docx_path.exists():
        raise SystemExit(f"报告不存在：{docx_path}")
    result = check(docx_path, pack)
    if args.out:
        write_report(result, Path(args.out).resolve())
    print(f"检查项：通过 {result['passed']}，未通过 {result['failed']}")
    for finding in result["checks"]:
        mark = "通过" if finding["ok"] else "不通过"
        print(f"  [{mark}] {finding['code']}: {finding['message']}")
    print("限制说明：")
    for line in result["limitations"]:
        print(f"  - {line}")
    return 0 if result["failed"] == 0 else 1


def cmd_anomaly(args) -> int:
    """在两份异常替换件上验证质量检查与拒绝逻辑。"""
    root = _resolve(args.input)
    replacements = [
        ("X01 盖度越界", "03_异常替换件/X01_盖度越界/海草床生态系统预警监测-海草床群落报表.xlsx",
         "01_项目输入/T2_2026跟踪/监测原表/海草床生态系统预警监测-海草床群落报表.xlsx"),
        ("X02 未知站位", "03_异常替换件/X02_未知站位/海洋生态修复区生态监测-水体环境报表.xlsx",
         "01_项目输入/T2_2026跟踪/监测原表/海洋生态修复区生态监测-水体环境报表.xlsx"),
    ]
    exit_code = 0
    for name, replacement, target in replacements:
        with tempfile.TemporaryDirectory() as tmp:
            work = Path(tmp) / "fixture"
            shutil.copytree(root / "01_项目输入", work / "01_项目输入")
            shutil.copy2(root / replacement, work / target)
            ctx = load_project(work)
            dataset = ingest(work, ctx)
            issues = run_checks(dataset, ctx)
            summary = summarize(issues)
            codes = sorted({i.code for i in issues})
            print(f"[{name}] 问题 {summary['total']} 条（错误 {summary['error']}，警告 {summary['warn']}）")
            for issue in issues:
                if issue.code in {"OUT_OF_RANGE", "UNKNOWN_STATION"}:
                    print(f"   - {issue.code}: {issue.message}")
            if name.startswith("X01") and "OUT_OF_RANGE" not in codes:
                print("   × 未检出越界值，异常用例失败")
                exit_code = 1
            if name.startswith("X02") and "UNKNOWN_STATION" not in codes:
                print("   × 未检出未知站位，异常用例失败")
                exit_code = 1
    return exit_code


def cmd_tools_list(args) -> int:
    from .tools import REGISTRY

    specs = REGISTRY.specs()
    available = sum(1 for spec in specs if spec.is_available())
    print(f"共注册 {len(specs)} 个工具，当前可用 {available} 个\n")
    for spec in specs:
        scope = "只读" if spec.read_only else "写"
        state = "可用" if spec.is_available() else "默认关闭"
        print(f"{spec.name}")
        print(f"    {spec.title}｜{scope}｜{state}｜角色 {','.join(spec.scopes)}")
        print(f"    {spec.description}")
    return 0


def cmd_tools_call(args) -> int:
    import json as _json

    from .tools import REGISTRY, ToolCall, ToolContext

    root = _resolve(args.input)
    raw = args.args or "{}"
    if args.args_file:
        raw = Path(args.args_file).read_text(encoding="utf-8-sig")
    elif raw.startswith("@"):
        raw = Path(raw[1:]).read_text(encoding="utf-8-sig")
    try:
        arguments = _json.loads(raw)
    except _json.JSONDecodeError as exc:
        raise SystemExit(f"--args 不是合法 JSON：{exc}\n（Windows 下建议改用 --args-file，避免引号被 shell 吞掉）")
    ctx = ToolContext(project_root=root, actor=args.actor)
    result = REGISTRY.call(ToolCall(tool=args.tool, arguments=arguments,
                                    project_root=str(root), actor=args.actor), ctx)
    print(_json.dumps(result.to_dict(), ensure_ascii=False, indent=2, default=str))
    return 0 if result.ok else 1


DEFAULT_TASK = (
    "对本项目的生态修复成效开展评估：先核对资料质量，再计算指标并按标准判级，"
    "核对影像与报表的一致性，最后生成并检查评估报告。条件不满足的指标不要强行计算。"
)


def cmd_agent_run(args) -> int:
    import json as _json

    from .agent import ReactRuntime, make_model
    from .tools import ToolContext

    root = _resolve(args.input)
    outdir = Path(args.out).resolve()
    outdir.mkdir(parents=True, exist_ok=True)

    model = make_model(args.model)
    ctx = ToolContext(project_root=root, actor=args.actor, profile=args.profile,
                      artifacts_dir=outdir / "artifacts")
    runtime = ReactRuntime(ctx, model, max_rounds=args.max_rounds,
                           max_seconds=args.max_seconds,
                           checkpoint_dir=outdir / "checkpoints")
    task = args.task or DEFAULT_TASK
    from .tools import REGISTRY as _R
    print(f"模型端口：{model.name}　工具面：{args.profile}"
          f"（{len(_R.describe_for(args.actor, args.profile))} 个工具）"
          f"　轮数上限：{args.max_rounds}")
    print(f"任务：{task}\n")

    run = runtime.run_task(task)

    (outdir / "run.json").write_text(
        _json.dumps(run.to_dict(), ensure_ascii=False, indent=2, default=str), encoding="utf-8")
    (outdir / "trace.md").write_text(run.render_trace(), encoding="utf-8")

    for step in run.steps:
        mark = "✓" if step.ok else "✗"
        print(f"{mark} {step.index:>2}. {step.tool:<42} {step.status:<8} {step.summary[:70]}")
    print(f"\n停止原因：{run.stop_reason}")
    print(f"工具调用 {run.tool_calls} 次，耗时 {run.elapsed_ms} ms")
    if run.warnings:
        print("限制说明：")
        for warning in run.warnings:
            print(f"  - {warning}")
    print(f"\n轨迹：{outdir / 'trace.md'}")
    return 0 if run.stop_reason == "任务完成" else 2


def cmd_mcp_serve(args) -> int:
    from .mcp_server import main as mcp_main

    argv = ["--project", str(_resolve(args.input)), "--actor", args.actor]
    if args.artifacts:
        argv += ["--artifacts", str(Path(args.artifacts).resolve())]
    return mcp_main(argv)


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="ecoagent", description="海洋生态修复成效评估智能体 · 命令行")
    sub = parser.add_subparsers(dest="command", required=True)

    p = sub.add_parser("inspect", help="查看项目上下文")
    p.add_argument("--input", required=True)
    p.set_defaults(func=cmd_inspect)

    p = sub.add_parser("facts", help="生成计算事实包")
    p.add_argument("--input", required=True)
    p.add_argument("--out", default="facts.json")
    p.set_defaults(func=cmd_facts)

    p = sub.add_parser("report", help="生成 Word 报告")
    p.add_argument("--input", required=True)
    p.add_argument("--out", required=True)
    p.set_defaults(func=cmd_report)

    p = sub.add_parser("run", help="跑通一条链：事实包 + 报告")
    p.add_argument("--input", required=True)
    p.add_argument("--out", required=True)
    p.set_defaults(func=cmd_run)

    p = sub.add_parser("verify", help="金标准核验")
    p.add_argument("--input", required=True)
    p.set_defaults(func=cmd_verify)

    p = sub.add_parser("check", help="报告结构检查")
    p.add_argument("--input", required=True)
    p.add_argument("--docx", required=True)
    p.add_argument("--out", default="")
    p.set_defaults(func=cmd_check)

    p = sub.add_parser("anomaly", help="异常替换件验证")
    p.add_argument("--input", required=True)
    p.set_defaults(func=cmd_anomaly)

    p = sub.add_parser("tools", help="工具清单与单次调用")
    tools_sub = p.add_subparsers(dest="tools_command", required=True)

    t = tools_sub.add_parser("list", help="列出全部工具")
    t.set_defaults(func=cmd_tools_list)

    t = tools_sub.add_parser("call", help="调用单个工具")
    t.add_argument("--input", required=True)
    t.add_argument("--tool", required=True)
    t.add_argument("--args", default="{}", help="JSON 参数；也可写 @文件路径")
    t.add_argument("--args-file", default="", help="从文件读取 JSON 参数（Windows 推荐）")
    t.add_argument("--actor", default="analyst")
    t.set_defaults(func=cmd_tools_call)

    p = sub.add_parser("agent", help="ReAct 智能体")
    agent_sub = p.add_subparsers(dest="agent_command", required=True)

    a = agent_sub.add_parser("run", help="运行一次任务")
    a.add_argument("--input", required=True)
    a.add_argument("--out", required=True)
    a.add_argument("--task", default="")
    a.add_argument("--model", default="", help="rule（离线）或 llm（OpenAI 兼容）")
    a.add_argument("--profile", default="full", choices=["full", "core"],
                   help="工具面：full 全部安全工具 / core 少而固化的工具；危险 Python 执行器默认关闭")
    a.add_argument("--actor", default="analyst")
    a.add_argument("--max-rounds", type=int, default=24)
    a.add_argument("--max-seconds", type=float, default=600.0)
    a.set_defaults(func=cmd_agent_run)

    p = sub.add_parser("mcp", help="MCP 服务")
    mcp_sub = p.add_subparsers(dest="mcp_command", required=True)
    m = mcp_sub.add_parser("serve", help="以 stdio 启动 MCP 服务")
    m.add_argument("--input", required=True)
    m.add_argument("--actor", default="analyst")
    m.add_argument("--artifacts", default="")
    m.set_defaults(func=cmd_mcp_serve)
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    return args.func(args)


if __name__ == "__main__":
    sys.exit(main())
