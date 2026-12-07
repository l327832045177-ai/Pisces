"""工具实现。

原则：**工具不重写算法**，全部转调业务库（ingest / qc / stats / rules / facts / report），
这样 CLI、MCP、ReAct 三种入口结果必然一致——这正是技术需求方案第七章第 4 节的要求。
"""
from __future__ import annotations

import hashlib
from pathlib import Path

import re

from .. import __version__
from .. import rules, stats
from ..model import Status as ResultStatus
from .contract import REGISTRY, ErrorCode, Status, ToolContext, ToolError, ToolResult

VERSION = __version__


def _ok(result=None, summary: str = "", *, evidence=None, warnings=None,
        quality=None, artifacts=None, status: Status = Status.OK) -> ToolResult:
    return ToolResult(status=status, result=result, summary=summary,
                      evidence_refs=evidence or [], warnings=warnings or [],
                      quality=quality or {}, artifacts=artifacts or [])


def _refs(locators, max_cells: int = 40) -> list[dict]:
    """按（文件, 工作表）归并证据定位，避免一次聚合返回上百条 ref。"""
    grouped: dict[tuple[str, str], dict] = {}
    for loc in locators:
        key = (loc.file, loc.sheet)
        entry = grouped.setdefault(key, {"file": loc.file, "sheet": loc.sheet,
                                         "cells": [], "sha256": loc.sha256,
                                         "note": loc.note, "count": 0})
        entry["count"] += len(loc.cells)
        for cell in loc.cells:
            if len(entry["cells"]) < max_cells and cell not in entry["cells"]:
                entry["cells"].append(cell)
    for entry in grouped.values():
        if entry["count"] > len(entry["cells"]):
            entry["note"] = (entry["note"] + " " if entry["note"] else "") + \
                            f"共 {entry['count']} 处，此处列出前 {len(entry['cells'])} 处"
    return list(grouped.values())


def _safe_docx_path(outdir: Path, file_name: str) -> Path:
    """只允许产物目录下的普通 docx 文件名，拒绝绝对路径和目录穿越。"""
    raw = str(file_name).strip()
    candidate = Path(raw)
    if (not raw or len(raw) > 128 or "\x00" in raw or candidate.is_absolute()
            or candidate.name != raw or "/" in raw or "\\" in raw
            or raw in {".", ".."}):
        raise ToolError(ErrorCode.INVALID_ARGUMENT,
                        "file_name 只能是产物目录下的普通文件名，不得包含路径")
    if candidate.suffix:
        if candidate.suffix.lower() != ".docx":
            raise ToolError(ErrorCode.INVALID_ARGUMENT, "报告文件扩展名必须是 .docx")
    else:
        candidate = candidate.with_suffix(".docx")
    if candidate.stem.upper() in {
        "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5",
        "COM6", "COM7", "COM8", "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5",
        "LPT6", "LPT7", "LPT8", "LPT9",
    }:
        raise ToolError(ErrorCode.INVALID_ARGUMENT, "file_name 使用了系统保留名称")
    resolved_outdir = outdir.expanduser().resolve()
    path = (resolved_outdir / candidate).resolve()
    if path.parent != resolved_outdir:
        raise ToolError(ErrorCode.PERMISSION_DENIED, "报告输出路径越过产物目录")
    return path


# ---------------------------------------------------------------- 项目与资料
@REGISTRY.tool(
    name="project_catalog_get_project",
    title="项目概况",
    description="返回项目编号、调查期次、站位构成与目标数量。任何评估动作之前先用它确认对象。",
    input_schema={"type": "object", "properties": {}, "required": []},
)
def get_project(ctx: ToolContext, args: dict) -> ToolResult:
    pack = ctx.pack()
    ctx_obj = pack.ctx
    zones: dict[str, int] = {}
    for station in ctx_obj.stations.values():
        zones[station.zone.value] = zones.get(station.zone.value, 0) + 1
    result = {
        "project_id": ctx_obj.project_id,
        "campaigns": [
            {"code": code, "stage": ctx_obj.campaigns[code].stage,
             "date": ctx_obj.campaigns[code].date,
             "replicates": ctx_obj.campaign_dates.get(code, [])}
            for code in sorted(ctx_obj.campaigns)
        ],
        "stations": {"total": len(ctx_obj.stations), "by_zone": zones},
        "targets": len(ctx_obj.targets),
        "reports": len(pack.dataset.files),
        "observations": len(pack.dataset.observations),
        "assessment_systems": list(pack.assessments),
        "assessment_tools": ["eco_assessment_" + key for key in pack.assessments],
    }
    return _ok(result, f"{ctx_obj.project_id}：{len(ctx_obj.campaigns)} 期、"
                       f"{len(ctx_obj.stations)} 站位、{len(ctx_obj.targets)} 条目标",
               quality={"qc": pack.qc})


@REGISTRY.tool(
    name="project_catalog_get_targets",
    title="项目修复目标",
    description="返回逐条修复目标：指标、方向、目标值、单位、考核时点、依据。判级必须有目标值，缺目标即无法计算。",
    input_schema={"type": "object", "properties": {}, "required": []},
)
def get_targets(ctx: ToolContext, args: dict) -> ToolResult:
    pack = ctx.pack()
    rows = [
        {"unit": t.unit, "indicator": t.indicator, "direction": t.direction,
         "value": t.value, "unit_text": t.unit_text, "deadline": t.deadline,
         "basis": t.basis, "direction_type": t.signed_direction}
        for t in pack.ctx.targets
    ]
    return _ok(rows, f"共 {len(rows)} 条目标")


@REGISTRY.tool(
    name="project_catalog_list_assets",
    title="资料清单",
    description="列出已接入的标准报表（文件、STANDARD_ID、期次、行数、哈希）。可按期次或表型过滤。",
    input_schema={
        "type": "object",
        "properties": {
            "campaign": {"type": "string", "description": "期次代码，如 T0"},
            "standard_id": {"type": "integer", "description": "报表表型编号"},
        },
        "required": [],
    },
)
def list_assets(ctx: ToolContext, args: dict) -> ToolResult:
    pack = ctx.pack()
    files = pack.dataset.files
    if args.get("campaign"):
        files = [f for f in files if f["campaign"] == args["campaign"]]
    if args.get("standard_id") is not None:
        files = [f for f in files if f["standard_id"] == int(args["standard_id"])]
    rows = [
        {"file": f["file"], "standard_id": f["standard_id"], "campaign": f["campaign"],
         "title": f["title"], "sheet": f["sheet"], "sha256": f["sha256"][:16],
         "header_values": f.get("header_values", {})}
        for f in files
    ]
    return _ok(rows, f"符合条件 {len(rows)} 份报表",
               quality={"total_files": len(pack.dataset.files)})


@REGISTRY.tool(
    name="survey_data_parse_table",
    title="解析单份报表",
    description="解析一份已接入的报表，返回其观测条数、涉及指标与表头附属值。只能取清单内的文件。",
    input_schema={
        "type": "object",
        "properties": {"file": {"type": "string", "description": "资料清单中的相对路径"}},
        "required": ["file"],
    },
)
def parse_table(ctx: ToolContext, args: dict) -> ToolResult:
    pack = ctx.pack()
    target = args["file"]
    known = {f["file"]: f for f in pack.dataset.files}
    if target not in known:
        raise ToolError(ErrorCode.INVALID_ARGUMENT, f"不在资料清单内：{target}",
                        hint="先用 project_catalog_list_assets 取得合法路径")
    meta = known[target]
    observations = [o for o in pack.dataset.observations if o.locator.file == target]
    indicators: dict[str, int] = {}
    for obs in observations:
        indicators[obs.label] = indicators.get(obs.label, 0) + 1
    result = {
        "file": target, "standard_id": meta["standard_id"], "title": meta["title"],
        "campaign": meta["campaign"], "sheet": meta["sheet"],
        "observations": len(observations), "indicators": indicators,
        "header_values": meta.get("header_values", {}),
    }
    return _ok(result, f"{meta['title']}：{len(observations)} 条观测、"
                       f"{len(indicators)} 个指标",
               evidence=_refs([observations[0].locator] if observations else []))


@REGISTRY.tool(
    name="survey_data_validate_dataset",
    title="数据质量检查",
    description="对全部已接入资料做质量检查：值域越界、未知站位、整表重复、未检出、复测缺失、日期偏离。"
                "返回问题清单与分级统计；有 error 级问题时不得直接进入综合评级。",
    input_schema={
        "type": "object",
        "properties": {
            "severity": {"type": "string", "enum": ["error", "warn", "info"],
                         "description": "只返回指定级别的问题"},
        },
        "required": [],
    },
)
def validate_dataset(ctx: ToolContext, args: dict) -> ToolResult:
    pack = ctx.pack()
    issues = pack.issues
    if args.get("severity"):
        issues = [i for i in issues if i.severity.value == args["severity"]]
    rows = [{"code": i.code, "severity": i.severity.value, "message": i.message,
             "where": i.locator.summary(4) if i.locator else "",
             "affected": list(i.affected), "suggestion": i.suggestion}
            for i in issues]
    status = Status.OK
    if pack.qc["error"] > 0:
        status = Status.PARTIAL
    return _ok(rows, f"问题 {len(rows)} 条（错误 {pack.qc['error']}、警告 {pack.qc['warn']}、"
                     f"提示 {pack.qc['info']}）",
               status=status, quality=pack.qc,
               warnings=["存在阻断级问题时不得直接进入综合评级"] if pack.qc["blocking"] else [])


@REGISTRY.tool(
    name="survey_data_match_campaigns",
    title="期次与站位匹配",
    description="检查某指标在各期次间是否同站位、同复测次数、同单位、同方法，给出可比性结论。",
    input_schema={
        "type": "object",
        "properties": {"indicator": {"type": "string", "description": "指标代码，如 seagrass.coverage"}},
        "required": ["indicator"],
    },
)
def match_campaigns(ctx: ToolContext, args: dict) -> ToolResult:
    pack = ctx.pack()
    indicator = args["indicator"]
    comp = pack.comps.get(indicator)
    if comp is None:
        raise ToolError(ErrorCode.INVALID_ARGUMENT, f"未发现指标 {indicator}",
                        hint="可用指标见 project_catalog_list_assets 之后解析的指标名")
    result = {"indicator": indicator, "passed": comp.passed,
              "checks": [{"check": n, "ok": ok, "detail": d} for n, ok, d in comp.checks],
              "failed": comp.failed}
    return _ok(result, "可比性通过" if comp.passed else "可比性未通过：" + "；".join(comp.failed),
               status=Status.OK if comp.passed else Status.PARTIAL)


# ---------------------------------------------------------------- 评估计算
@REGISTRY.tool(
    name="eco_evaluation_compute_indicator",
    title="计算指标值",
    description="按期次与分区计算一个指标的两级聚合值（站位均值→区域等权均值），返回站位数、观测数、"
                "离散程度与来源定位。这一步只算值，不判级。",
    input_schema={
        "type": "object",
        "properties": {
            "indicator": {"type": "string", "description": "指标代码，如 seagrass.coverage"},
            "campaign": {"type": "string", "description": "期次代码，如 T2"},
            "zone": {"type": "string", "enum": ["SR", "SC", "SF"],
                     "description": "分区：SR 修复区 / SC 对照区 / SF 参照区"},
        },
        "required": ["indicator", "campaign"],
    },
)
def compute_indicator(ctx: ToolContext, args: dict) -> ToolResult:
    pack = ctx.pack()
    indicator, campaign = args["indicator"], args["campaign"]
    zone = args.get("zone", "SR")
    agg = pack.agg(indicator, campaign, zone)
    if agg is None:
        raise ToolError(ErrorCode.MISSING_INPUT,
                        f"{campaign} 期 {zone} 区无 {indicator} 数据",
                        hint="确认期次代码与分区代码是否正确")
    if agg.value is None:
        raise ToolError(ErrorCode.MISSING_INPUT,
                        f"{campaign} 期 {zone} 区 {indicator} 无可计算数值",
                        hint="该站组的观测可能全部缺失或为未检出")
    result = {
        "indicator": indicator, "label": agg.label, "campaign": campaign, "zone": zone,
        "value": agg.value, "unit": agg.unit, "n_station": agg.n_station, "n_obs": agg.n_obs,
        "min": agg.minimum, "max": agg.maximum, "sd": agg.sd,
        "method": "同一期次内三次复测按站位取算术平均，再对区域内站位等权平均",
    }
    return _ok(result, f"{campaign} {zone} {agg.label} = {agg.value:.4g}{agg.unit}"
                       f"（{agg.n_station} 站 {agg.n_obs} 观测）",
               evidence=_refs(agg.evidence))


@REGISTRY.tool(
    name="eco_evaluation_list_results",
    title="评估结果一览",
    description="列出全部已计算与已拒算的结果：编号、指标、数值、状态、等级、依据。可按状态过滤。",
    input_schema={
        "type": "object",
        "properties": {
            "status": {"type": "string", "enum": ["OK", "PARTIAL", "REFUSED", "GAP"],
                       "description": "结果状态"},
        },
        "required": [],
    },
)
def list_results(ctx: ToolContext, args: dict) -> ToolResult:
    pack = ctx.pack()
    rows = []
    for rid, result in sorted(pack.results.items()):
        if args.get("status") and result.status.value != args["status"]:
            continue
        # 只为"模型能看清全表"服务：保留编号、名称、数值、状态、等级，依据留给 evaluate_rules
        row = {"result_id": rid, "label": result.label, "display": result.display,
               "status": result.status.value, "grade": result.grade}
        if result.status.value != "OK":
            row["reason"] = (result.reason or "")[:60]
        rows.append(row)
    ok = sum(1 for r in rows if r["status"] == "OK")
    refused = sum(1 for r in rows if r["status"] in ("REFUSED", "GAP"))
    return _ok(rows, f"结果 {len(rows)} 项：可交付 {ok}，拒算/缺项 {refused}")


@REGISTRY.tool(
    name="eco_evaluation_evaluate_rules",
    title="按规则判级",
    description="对一个已有结果按其条款判级，返回等级、判级依据（表号与边界）、公式、输入值与"
                "标准文本中的待澄清事项。条件不满足的结果会被拒算并说明原因。",
    input_schema={
        "type": "object",
        "properties": {
            "result_id": {"type": "string", "description": "结果编号，如 SG-02、MG-02"},
            "indicator": {"type": "string",
                          "description": "也可直接给指标名（代码或中文），返回该指标的全部判级结果"},
        },
        "required": [],
    },
)
def evaluate_rules(ctx: ToolContext, args: dict) -> ToolResult:
    pack = ctx.pack()

    if not args.get("result_id") and args.get("indicator"):
        from .handlers import normalize_indicator
        code = normalize_indicator(args["indicator"], ctx)
        rows = [{"result_id": rid, "label": r.label, "display": r.display,
                 "grade": r.grade, "grade_basis": r.grade_basis, "clause": r.clause}
                for rid, r in sorted(pack.results.items())
                if r.indicator == code and r.status == ResultStatus.OK]
        if not rows:
            raise ToolError(ErrorCode.MISSING_INPUT,
                            f"指标 {args['indicator']} 没有可判级的结果",
                            hint="先用 eco_evaluation_list_results 看有哪些结果")
        return _ok(rows, f"{code} 可判级结果 {len(rows)} 项")

    rid = args.get("result_id", "")
    result = pack.results.get(rid)
    if result is None:
        valid = "、".join(sorted(pack.results))
        raise ToolError(ErrorCode.INVALID_ARGUMENT,
                        f"未知结果编号 {rid}",
                        hint=f"result_id 必须是下列之一：{valid}。"
                             "它不是指标代码，也不是 indicator|campaign|zone 的组合")
    if result.status != ResultStatus.OK:
        raise ToolError(ErrorCode.RULE_NOT_APPROVED,
                        f"{result.label} 不能判级：{result.reason or '条件不满足'}",
                        hint="该项须先补齐资料，不得用替代口径强行给等级")
    payload = {
        "result_id": rid, "label": result.label, "value": result.value, "unit": result.unit,
        "grade": result.grade, "grade_basis": result.grade_basis,
        "clause": result.clause, "formula": result.formula,
        "inputs": result.inputs, "warnings": list(result.warnings),
    }
    haystack = " ".join([result.clause or "", *result.warnings])
    related = [q for q in rules.OPEN_QUESTIONS if _mentions(q["clause"], haystack)]
    if related:
        payload["open_questions"] = related
    return _ok(payload, f"{result.label}：{result.display} → {result.grade or '无等级'}",
               evidence=_refs(result.evidence), warnings=list(result.warnings),
               quality={"clause": result.clause})


def _mentions(a: str, b: str) -> bool:
    for token in ("表1", "表2", "表3", "表4", "表5", "公式(1)", "公式(2)", "公式(3)", "公式(4)"):
        if token in a and token in b:
            return True
    return False


@REGISTRY.tool(
    name="eco_evaluation_test_sensitivity",
    title="敏感性分析",
    description="对判级结果做敏感性测试：目标值上下浮动、剔除异常站位后，看等级是否跨档。"
                "用于回答「结论是否稳健」。",
    input_schema={
        "type": "object",
        "properties": {
            "result_id": {"type": "string"},
            "target_shift": {"type": "number", "exclusiveMinimum": 0,
                             "exclusiveMaximum": 1,
                             "description": "目标值相对变化，默认 ±0.1，必须在 0 与 1 之间"},
        },
        "required": ["result_id"],
    },
)
def test_sensitivity(ctx: ToolContext, args: dict) -> ToolResult:
    pack = ctx.pack()
    rid = args["result_id"]
    result = pack.results.get(rid)
    if result is None or result.status != ResultStatus.OK:
        raise ToolError(ErrorCode.RULE_NOT_APPROVED, f"{rid} 不可做敏感性分析（未成功计算）")
    shift = float(args.get("target_shift", 0.1))
    base_grade = result.grade
    scenarios = []

    # 按结果类型取输入键，不靠猜键名
    if rid == "SG-02" and result.inputs.get("目标值 Vr"):
        monitor = result.inputs["指标值 V"]
        target = result.inputs["目标值 Vr"]
        for factor, label in ((1 - shift, f"目标值下调{shift:.0%}"),
                              (1 + shift, f"目标值上调{shift:.0%}")):
            value = monitor / (target * factor) * 100
            grade = rules.grade_seagrass(value)[0]
            scenarios.append({"scenario": label, "value": value, "grade": grade,
                              "grade_changed": grade != base_grade})

    elif rid == "SG-03" and result.inputs.get("目标值 Vr"):
        v = result.inputs["修复区现值 V"]
        vo = result.inputs["修复区本底 Vo"]
        vc = result.inputs["对照区现值 Vc"]
        vco = result.inputs["对照区本底 Vco"]
        target = result.inputs["目标值 Vr"]
        for factor, label in ((1 - shift, f"目标值下调{shift:.0%}"),
                              (1 + shift, f"目标值上调{shift:.0%}")):
            denominator = target * factor - vo
            if denominator == 0:
                continue
            value = (v - vo * (vc / vco)) / denominator * 100
            grade = rules.grade_seagrass(value)[0]
            scenarios.append({"scenario": label, "value": value, "grade": grade,
                              "grade_changed": grade != base_grade})

    elif rid in {"MG-02", "MG-06", "MG-07"} and result.inputs.get("目标值"):
        monitor = result.inputs["监测值"]
        target = result.inputs["目标值"]
        direction = result.inputs.get("指标方向", "正向")
        for factor, label in ((1 - shift, f"目标值下调{shift:.0%}"),
                              (1 + shift, f"目标值上调{shift:.0%}")):
            value = monitor / (target * factor) * 100
            grade = rules.grade_target_attainment(value, direction)[0]
            scenarios.append({"scenario": label, "value": value, "grade": grade,
                              "grade_changed": grade != base_grade})

    outliers = [i for i in pack.issues if i.code == "OUT_OF_RANGE"]
    if outliers and rid in {"SG-02", "SG-01", "SG-06"}:
        bad_station = outliers[0].message.split()[1] if " " in outliers[0].message else ""
        if bad_station:
            scenarios.append({
                "scenario": f"剔除异常站位 {bad_station}",
                "note": "异常值已标记但未自动删除；此处仅演示剔除后的影响",
                "grade_changed": None,
            })

    payload = {"result_id": rid, "base_grade": base_grade, "base_value": result.value,
               "scenarios": scenarios,
               "unstable": any(s.get("grade_changed") for s in scenarios)}
    if not scenarios:
        return _ok(payload, f"{rid}：当前资料条件下无可用扰动场景", status=Status.PARTIAL)
    return _ok(payload, f"{rid}：" + ("等级随参数变化，结论不稳健"
                                      if payload["unstable"] else "等级未跨档，结论较稳健"),
               status=Status.PARTIAL if payload["unstable"] else Status.OK)


# ---------------------------------------------------------------- 影像
@REGISTRY.tool(
    name="geo_image_inspect_asset",
    title="影像可核算性判定",
    description="检查影像是否具备坐标系与像元大小，判定能否用于面积核算。无定位影像只能定性阅图。",
    input_schema={"type": "object", "properties": {}, "required": []},
)
def inspect_asset(ctx: ToolContext, args: dict) -> ToolResult:
    pack = ctx.pack()
    rows = [{"file": r.file, "width": r.width, "height": r.height,
             "pixel_m": r.pixel_m, "crs": r.crs, "quantifiable": r.quantifiable,
             "embedded_georef": r.embedded_georef, "classes": r.classes,
             "nature": r.nature}
            for r in pack.rasters]
    unquantifiable = [a for assets in pack.ctx.images.values() for a in assets
                      if not a.georeferenced]
    warnings = ["无定位影像不计入面积核算：" + "、".join(
        Path(a.file).name for a in unquantifiable)] if unquantifiable else []
    if not rows:
        raise ToolError(ErrorCode.LOW_IMAGE_QUALITY, "本项目无可核算分类栅格",
                        hint="面积类结论只能依据报表表头或补测正射成果")
    return _ok({"rasters": rows, "excluded": [a.file for a in unquantifiable]},
               f"可核算栅格 {len(rows)} 幅，排除无定位影像 {len(unquantifiable)} 幅",
               warnings=warnings)


@REGISTRY.tool(
    name="geo_image_measure_change",
    title="面积核算与变化",
    description="按类别统计逐像元面积，与同期报表表头面积比对，并给出期末相对本底的变化量。",
    input_schema={
        "type": "object",
        "properties": {"class_value": {"type": "integer", "description": "目标地物类别值，默认 1"}},
        "required": [],
    },
)
def measure_change(ctx: ToolContext, args: dict) -> ToolResult:
    pack = ctx.pack()
    cls = int(args.get("class_value", 1))
    areas = {r.file.split("/")[1] if r.file.count("/") > 1 else r.file: r.area_ha(cls)
             for r in pack.rasters}
    series = sorted(areas.values())
    if not series or any(v is None for v in series):
        raise ToolError(ErrorCode.LOW_IMAGE_QUALITY, "影像不具备像元大小，无法核算面积")
    report = pack.results.get("IM-01")
    delta = series[-1] - series[0]
    payload = {"class_value": cls, "area_ha_by_campaign": areas,
               "first": series[0], "last": series[-1], "delta": delta,
               "cross_check": report.inputs if report else None}
    warnings = list(report.warnings) if report else []
    return _ok(payload, f"类别 {cls} 面积 {series[0]:.3f}→{series[-1]:.3f} hm²"
                        f"（变化 {delta:+.3f} hm²）", warnings=warnings)


# ---------------------------------------------------------------- 成果
@REGISTRY.tool(
    name="report_artifacts_build_docx",
    title="生成 Word 报告",
    description="按事实包与模板生成可编辑 Word 报告。只允许从事实包取数，不接受外部数值。",
    input_schema={
        "type": "object",
        "properties": {"file_name": {"type": "string", "minLength": 1, "maxLength": 128,
                                      "description": "输出文件名，可选；不得包含目录"}},
        "required": [],
    },
    scopes=("analyst", "reporter"),
    read_only=False,
)
def build_docx(ctx: ToolContext, args: dict) -> ToolResult:
    from ..report import ReportBuilder

    outdir = Path(ctx.artifacts_dir or (Path(ctx.project_root).parent / "ecoagent_artifacts"))
    path = _safe_docx_path(outdir, args["file_name"]) if args.get("file_name") else None
    pack = ctx.pack()
    pending = pack.results.get("ASSESSMENT-NOT-CONFIGURED")
    if pending is not None:
        raise ToolError(ErrorCode.MISSING_INPUT, pending.reason)
    outdir.mkdir(parents=True, exist_ok=True)
    path = path or _safe_docx_path(outdir, f"{pack.ctx.project_id}_生态修复成效评估报告.docx")
    ReportBuilder(pack, path, figure_dir=outdir / "_figures").build()
    digest = hashlib.sha256(path.read_bytes()).hexdigest()
    return _ok({"path": str(path), "sha256": digest, "bytes": path.stat().st_size},
               f"报告已生成：{path.name}",
               artifacts=[{"kind": "docx", "path": str(path), "sha256": digest}])


@REGISTRY.tool(
    name="report_artifacts_validate_report",
    title="报告发布前检查",
    description="检查报告结构、版式要素、数值与事实包一致性、证据覆盖与禁用表述。"
                "自动检查通过不等于专业审核通过。",
    input_schema={
        "type": "object",
        "properties": {"docx_path": {"type": "string", "description": "报告绝对路径"}},
        "required": ["docx_path"],
    },
    scopes=("analyst", "reporter"),
    cacheable=False,
)
def validate_report(ctx: ToolContext, args: dict) -> ToolResult:
    from ..check_report import check

    pack = ctx.pack()
    path = Path(args["docx_path"])
    if not path.exists():
        raise ToolError(ErrorCode.MISSING_INPUT, f"报告不存在：{path}")
    result = check(path, pack)
    status = Status.OK if result["failed"] == 0 else Status.PARTIAL
    return _ok(result, f"检查 {result['passed'] + result['failed']} 项，"
                       f"未通过 {result['failed']} 项",
               status=status, warnings=result["limitations"])


# ---------------------------------------------------------------- 标准
@REGISTRY.tool(
    name="standards_knowledge_search_clauses",
    title="检索标准条款",
    description="在已入库的标准全文（红树林 GB/T 45140、海草床 GB/T 45031、成效评估规范各分则）中"
                "检索条款。返回原文片段与物理页码；检索结果是候选，正式引用须核对原文。",
    input_schema={
        "type": "object",
        "properties": {
            "query": {"type": "string", "minLength": 2,
                      "description": "检索词，如「修复率」「表1 实现程度」"},
            "limit": {"type": "integer", "minimum": 1, "maximum": 50,
                      "description": "返回条数，默认 5，上限 50"},
        },
        "required": ["query"],
    },
)
def search_clauses(ctx: ToolContext, args: dict) -> ToolResult:
    from ..standards import search

    hits = search(args["query"], int(args.get("limit", 5)))
    if not hits:
        raise ToolError(ErrorCode.MISSING_INPUT, f"未检索到与「{args['query']}」相关的条款",
                        hint="换用标准原文用语，如「恢复率」「目标实现程度」「盖度」")
    rows = [{"document": h["document"], "page": h["page"], "snippet": h["snippet"],
             "clause_hint": h["clause_hint"]} for h in hits]
    return _ok(rows, f"命中 {len(rows)} 条候选条款",
               warnings=["检索结果为候选片段，正式引用须回到原文核对版本与上下文"])


@REGISTRY.tool(
    name="standards_knowledge_read_source",
    title="读取标准原文",
    description="按文件名与物理页码读取标准原文，用于核对条款、表格与公式。",
    input_schema={
        "type": "object",
        "properties": {
            "document": {"type": "string", "minLength": 1,
                         "description": "标准文件名（含扩展名前缀足以匹配）"},
            "page": {"type": "integer", "minimum": 1,
                     "description": "物理页码，从 1 开始"},
        },
        "required": ["document", "page"],
    },
)
def read_source(ctx: ToolContext, args: dict) -> ToolResult:
    from ..standards import read_page

    page = read_page(args["document"], int(args["page"]))
    if page is None:
        raise ToolError(ErrorCode.MISSING_INPUT,
                        f"未找到 {args['document']} 第 {args['page']} 页")
    return _ok(page, f"{page['document']} 第 {page['page']} 页，{len(page['text'])} 字符")


__all__ = ["REGISTRY", "VERSION"]


# 核心工具面：只保留「口径必须固化 + 证据必须自动带出」的少数工具，
# 长尾探索交给 bash_sandbox。用于对照实验 core vs full。
CORE_TOOLS = (
    "project_catalog_get_project",
    "survey_data_validate_dataset",
    "eco_evaluation_compute_indicator",
    "eco_evaluation_evaluate_rules",
    "geo_image_measure_change",
    "report_artifacts_build_docx",
    "report_artifacts_validate_report",
    "bash_sandbox_run_python",
    "review_audit_submit_evidence",
    "review_audit_list",
)


# ---------------------------------------------------------------- 参数归一
ZONE_ALIASES = {
    "sr": "SR", "修复区": "SR", "restore": "SR", "restoration": "SR", "措施区": "SR",
    "sc": "SC", "对照区": "SC", "control": "SC",
    "sf": "SF", "参照区": "SF", "reference": "SF", "参照生态系统": "SF",
}


def normalize_zone(value, ctx) -> str:
    text = str(value).strip()
    return ZONE_ALIASES.get(text.lower(), ZONE_ALIASES.get(text, text))


def normalize_campaign(value, ctx) -> str:
    text = str(value).strip()
    pack = ctx.pack()
    if text in pack.ctx.campaigns:
        return text
    for code, name in pack.ctx.campaign_dirs.items():
        if text == name or text.startswith(code):
            return code
    for code, camp in pack.ctx.campaigns.items():
        if text in (camp.stage, camp.date):
            return code
    return text[:2] if re.match(r"^[Tt]\d", text) else text


def normalize_indicator(value, ctx) -> str:
    """接受指标代码、中文名、或包含中文名的自然语言。"""
    text = str(value).strip()
    pack = ctx.pack()
    codes = {o.indicator for o in pack.dataset.observations}
    if text in codes:
        return text
    labels: dict[str, str] = {}
    for obs in pack.dataset.observations:
        labels.setdefault(obs.label, obs.indicator)
    if text in labels:
        return labels[text]
    for label, code in labels.items():
        if label and (label in text or text in label):
            return code
    return text


REGISTRY.configure(
    "eco_evaluation_compute_indicator",
    normalizers={"zone": normalize_zone, "campaign": normalize_campaign,
                 "indicator": normalize_indicator},
)
REGISTRY.configure(
    "survey_data_match_campaigns",
    normalizers={"indicator": normalize_indicator},
)
REGISTRY.configure(
    "report_artifacts_validate_report",
    arg_aliases={"report_path": "docx_path", "path": "docx_path", "file": "docx_path"},
)
REGISTRY.configure(
    "bash_sandbox_run_python",
    arg_aliases={"code": "source", "py": "source", "script": "source", "python": "source"},
)
REGISTRY.configure(
    "survey_data_parse_table",
    arg_aliases={"path": "file", "filename": "file", "file_path": "file"},
)
