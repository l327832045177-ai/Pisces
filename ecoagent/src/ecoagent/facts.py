"""事实包：把观测、质控、聚合、规则结果、结论、缺口装成一个可追溯的对象。

报告只允许从事实包取数。任何数值都必须能沿
claim → result → observation → (文件, 工作表, 单元格)
一路回到原始报表。
"""
from __future__ import annotations

import json
from dataclasses import dataclass, field
from pathlib import Path

from . import rules
from .imagery import ClassRaster, describe as describe_rasters, read_class_raster
from .ingest import ingest
from .model import Dataset, Issue, Locator, Result, Status, sha256_file
from .project import ProjectContext, load_project
from .qc import run_checks, summarize
from .stats import Aggregate, aggregate_zone, comparability, station_table
from .templates import coverage_summary

ZONE_GROUPS = ["SR", "SC", "SF"]
ZONE_NAMES = {"SR": "修复区", "SC": "对照区", "SF": "参照区"}


@dataclass
class Gap:
    item: str
    blocks: str
    effect: str
    owner: str
    suggestion: str

    def as_dict(self) -> dict:
        return {
            "缺失项": self.item, "阻断内容": self.blocks, "影响": self.effect,
            "建议提供方": self.owner, "处理建议": self.suggestion,
        }


@dataclass
class Claim:
    claim_id: str
    section: str
    text: str
    result_ids: tuple[str, ...]
    strength: str = "观察到"

    def as_dict(self) -> dict:
        return {"claim_id": self.claim_id, "section": self.section, "text": self.text,
                "result_ids": list(self.result_ids), "strength": self.strength}


@dataclass
class FactPack:
    root: Path
    ctx: ProjectContext
    dataset: Dataset
    issues: list[Issue]
    qc: dict
    aggs: dict[str, dict[str, dict[str, Aggregate]]]
    comps: dict
    results: dict[str, Result]
    claims: list[Claim]
    gaps: list[Gap]
    rasters: list[ClassRaster]
    coverage: dict
    generated_at: str = ""
    assessments: dict = field(default_factory=dict)

    # -- 便捷访问 -----------------------------------------------------------
    def r(self, rid: str) -> Result:
        return self.results[rid]

    def agg(self, indicator: str, campaign: str, zone: str) -> Aggregate | None:
        return self.aggs.get(indicator, {}).get(campaign, {}).get(zone)

    def value(self, indicator: str, campaign: str, zone: str) -> float | None:
        a = self.agg(indicator, campaign, zone)
        return a.value if a else None

    def series(self, indicator: str, zone: str) -> list[tuple[str, float | None]]:
        return [(c, self.value(indicator, c, zone)) for c in sorted(self.aggs.get(indicator, {}))]

    def by_status(self, status: Status) -> list[Result]:
        return [r for r in self.results.values() if r.status == status]

    # -- 导出 ---------------------------------------------------------------
    def to_json(self) -> dict:
        return {
            "generated_at": self.generated_at,
            "assessments": self.assessments,
            "project": {
                "project_id": self.ctx.project_id,
                "root": str(self.ctx.root),
                "campaigns": [
                    {"code": c.code, "date": c.date, "stage": c.stage,
                     "dates": self.ctx.campaign_dates.get(c.code, []), "datum": c.datum}
                    for c in (self.ctx.campaigns[k] for k in sorted(self.ctx.campaigns))
                ],
                "targets": [
                    {"unit": t.unit, "indicator": t.indicator, "direction": t.direction,
                     "value": t.value, "unit_text": t.unit_text, "deadline": t.deadline,
                     "basis": t.basis}
                    for t in self.ctx.targets
                ],
                "stations": [
                    {"code": s.code, "zone": s.zone.value, "section": s.section,
                     "quadrant": s.quadrant, "area_m2": s.area_m2, "note": s.note}
                    for s in (self.ctx.stations[k] for k in sorted(self.ctx.stations))
                ],
            },
            "files": self.dataset.files,
            "template_coverage": self.coverage,
            "observations": len(self.dataset.observations),
            "qc": self.qc,
            "issues": [i.as_dict() for i in self.issues],
            "comparability": {k: {"passed": v.passed, "checks": v.checks, "failed": v.failed}
                              for k, v in self.comps.items()},
            "aggregates": {
                ind: {c: {z: a.as_dict() for z, a in zones.items()} for c, zones in per.items()}
                for ind, per in self.aggs.items()
            },
            "results": [r.as_dict() for r in self.results.values()],
            "claims": [c.as_dict() for c in self.claims],
            "gaps": [g.as_dict() for g in self.gaps],
            "imagery": {
                "rasters": [
                    {"file": r.file, "width": r.width, "height": r.height, "pixel_m": r.pixel_m,
                     "crs": r.crs, "classes": r.classes,
                     "area_ha": {str(k): r.area_ha(k) for k in r.classes},
                     "embedded_georef": r.embedded_georef, "nature": r.nature}
                    for r in self.rasters
                ],
                **describe_rasters(self.rasters),
            },
            "open_questions": rules.OPEN_QUESTIONS,
        }


# ---------------------------------------------------------------- 工具
def _csv_locator(root: Path, rel: str, note: str, cells: tuple[str, ...]) -> Locator:
    path = root / rel
    digest = sha256_file(path) if path.exists() else ""
    return Locator(rel.replace("\\", "/"), digest, "CSV", cells, note)


def _measured(rid: str, indicator: str, label: str, value: float | None, unit: str,
              evidence: tuple[Locator, ...], method: str,
              extra_inputs: dict | None = None) -> Result:
    return Result(
        result_id=rid, indicator=indicator, label=label, value=value, unit=unit,
        status=Status.OK if value is not None else Status.GAP,
        clause="报表填报值，经两级聚合", method=method, evidence=evidence,
        inputs=extra_inputs or {},
    )


def _template_count(root: Path) -> int:
    listing = root / "00_模板筛选" / "全部模板筛选清单.csv"
    if not listing.exists():
        return 0
    with open(listing, encoding="utf-8-sig") as f:
        return max(0, len(f.read().strip().splitlines()) - 1)


# ---------------------------------------------------------------- 主流程
def build(root: Path) -> FactPack:
    ctx = load_project(root)
    dataset = ingest(root, ctx)
    issues = run_checks(dataset, ctx)
    qc = summarize(issues)
    campaigns = sorted(ctx.campaigns)

    indicators = sorted({o.indicator for o in dataset.observations})
    aggs: dict[str, dict[str, dict[str, Aggregate]]] = {}
    for indicator in indicators:
        per_campaign: dict[str, dict[str, Aggregate]] = {}
        for campaign in campaigns:
            per_campaign[campaign] = {
                z: aggregate_zone(dataset.observations, indicator, z, campaign)
                for z in ZONE_GROUPS
            }
        aggs[indicator] = per_campaign

    comps = {ind: comparability(dataset.observations, ind, campaigns) for ind in indicators}

    from .assessment_io import as_results, evaluate_project, selection
    if selection(root) is not None or ("seagrass.coverage" not in aggs and any(i.startswith("mangrove.") for i in aggs)):
        assessments = evaluate_project(root, ctx, dataset, aggs, qc)
        results = as_results(assessments)
        gaps = [Gap(report["label"], "完整评价", message, "项目负责人", "按对应规则要求补充或核定评价输入")
                for report in assessments.values() for message in report["gaps"]]
        claims = [Claim(f"ASSESS-{i}", "指标评价", f"{r.label}：{r.display}；{r.grade or r.status.value}", (r.result_id,))
                  for i, r in enumerate(results.values()) if r.value is not None]
        return FactPack(root, ctx, dataset, issues, qc, aggs, comps, results, claims, gaps, [],
                        coverage_summary(_template_count(root)), generated_at=_now(), assessments=assessments)

    # The existing assessment below requires the seagrass-led report combination.
    # Other monitoring projects remain readable without inheriting its grades.
    if "seagrass.coverage" not in aggs:
        reason = ("通用监测资料已加载，但当前预设评估链依赖海草床盖度资料。"
                  "此监测组合的专属评价规则尚未接入；不能套用海草床、红树林评级。"
                  "可查看站位监测、质检及原始文件，正式成效评级和报告需对应场景规则。")
        pending = Result(
            result_id="ASSESSMENT-NOT-CONFIGURED", indicator="project.assessment",
            label="专属评价规则待配置", value=None, unit="", status=Status.REFUSED,
            reason=reason,
        )
        return FactPack(
            root=root, ctx=ctx, dataset=dataset, issues=issues, qc=qc,
            aggs=aggs, comps=comps, results={pending.result_id: pending}, claims=[],
            gaps=[Gap("适用于本监测组合的评价规则", "正式成效评级与报告", reason,
                      "生态评估业务负责人", "核实生态系统类型、适用标准和项目目标后接入对应规则")],
            rasters=[], coverage=coverage_summary(_template_count(root)), generated_at=_now(),
        )

    results: dict[str, Result] = {}
    claims: list[Claim] = []
    gaps: list[Gap] = []

    # ---- 海草床盖度 -------------------------------------------------------
    sg_target = ctx.target("修复区海草平均盖度")
    sr_series = [(c, aggs["seagrass.coverage"][c]["SR"].value) for c in campaigns]
    sr_t2 = sr_series[-1][1]
    sr_t0 = sr_series[0][1]
    sc_series = [(c, aggs["seagrass.coverage"][c]["SC"].value) for c in campaigns]
    sf_series = [(c, aggs["seagrass.coverage"][c]["SF"].value) for c in campaigns]

    sg_evidence = tuple(
        e for c in campaigns
        for e in aggs["seagrass.coverage"][c]["SR"].evidence
    )
    methods = ("同期次内三次复测按站位取算术平均，再对区域内站位等权平均；"
               "三次复测不视为独立样本")

    results["SG-01"] = _measured(
        "SG-01", "seagrass.coverage", "修复区海草平均盖度（末期）", sr_t2, "%",
        aggs["seagrass.coverage"][campaigns[-1]]["SR"].evidence, methods,
        {"分期": {c: v for c, v in sr_series},
         "站位数": aggs["seagrass.coverage"][campaigns[-1]]["SR"].n_station,
         "观测数": aggs["seagrass.coverage"][campaigns[-1]]["SR"].n_obs},
    )

    if sg_target:
        tgt_loc = _csv_locator(root, "01_项目输入/00_项目公共资料/项目目标.csv",
                               sg_target.basis, ("SR 行：修复区海草平均盖度 ≥50%",))
        results["SG-02"] = rules.recovery_rate(
            "SG-02", "seagrass.coverage", "海草盖度恢复率", sr_t2,
            sg_target.value, sg_evidence + (tgt_loc,),
            f"V={sr_t2:.4g}%（{campaigns[-1]} 修复区均值），Vr={sg_target.value:g}%（{sg_target.basis}）")

        results["SG-03"] = rules.restoration_rate(
            "SG-03", "seagrass.coverage", "海草盖度修复率", sr_t2, sr_t0,
            sc_series[-1][1], sc_series[0][1], sg_target.value,
            sg_evidence + (tgt_loc,),
            "按 GB/T 45031—2024 公式(4)，以对照区前后变化校正修复区本底")
    else:
        results["SG-02"] = rules._refused(
            "SG-02", "seagrass.coverage", "海草盖度恢复率", "项目未提供盖度目标值", rules.C_RECOVERY)
        results["SG-03"] = rules._refused(
            "SG-03", "seagrass.coverage", "海草盖度修复率", "项目未提供盖度目标值", rules.C_RESTORATION)

    density_target = None
    density_series = [(c, aggs["seagrass.shoot_density"][c]["SR"].value) for c in campaigns]
    density_evidence = tuple(
        e for c in campaigns for e in aggs["seagrass.shoot_density"][c]["SR"].evidence
    )
    results["SG-04"] = rules.recovery_rate(
        "SG-04", "seagrass.shoot_density", "海草茎枝密度恢复率",
        density_series[-1][1], density_target, density_evidence,
        "茎枝密度以「总密度」列（株/m2）代表，按站位均值再区域等权平均")

    # 植被恢复率评估指数：表2 固定三项，缺一即拒算
    coverage_recovery = results["SG-02"].value if sg_target else None
    items = [("分布面积", None, 100.0), ("盖度", coverage_recovery, 100.0), ("茎枝密度", None, 100.0)]
    results["SG-05"] = rules.vegetation_recovery_index("SG-05", items, sg_evidence)

    results["SG-06"] = rules.state_change(
        "SG-06", "seagrass.coverage", "海草盖度变化量（末期−本底）", sr_t2, sr_t0, "个百分点",
        sg_evidence, f"{campaigns[0]} 至 {campaigns[-1]} 修复区均值之差")

    # ---- 红树林 -----------------------------------------------------------
    area_by_campaign: dict[str, float] = {}
    area_evidence: list[Locator] = []
    for meta in dataset.files:
        if meta["standard_id"] == 188 and "header_total_area" in meta:
            area_by_campaign[meta["campaign"]] = meta["header_total_area"]
            area_evidence.append(Locator(meta["file"], meta["sha256"], meta["sheet"],
                                         ("B4",), "红树林总面积（每期读一次）"))

    area_target = ctx.target("红树林覆盖面积")
    if area_by_campaign and area_target:
        t2_area = area_by_campaign.get(campaigns[-1])
        t0_area = area_by_campaign.get(campaigns[0])
        tgt_area_loc = _csv_locator(root, "01_项目输入/00_项目公共资料/项目目标.csv",
                                    area_target.basis, ("M 行：红树林覆盖面积 ≥1.2 hm²",))
        results["MG-01"] = _measured(
            "MG-01", "mangrove.area", "红树林覆盖面积（末期）", t2_area, "hm²",
            tuple(area_evidence), "取报表表头「红树林总面积」，每期读一次，不按样方累加",
            {"分期": area_by_campaign})
        results["MG-02"] = rules.target_attainment(
            "MG-02", "mangrove.area", "红树林覆盖面积目标实现程度", t2_area, area_target,
            "hm²", tuple(area_evidence) + (tgt_area_loc,),
            f"监测值取 {campaigns[-1]} 表头面积，目标值取项目目标 {area_target.value:g} hm²")
        results["MG-03"] = rules.state_change(
            "MG-03", "mangrove.area", "红树林覆盖面积变化量（末期−本底）",
            t2_area, t0_area, "hm²", tuple(area_evidence),
            f"{campaigns[0]} 至 {campaigns[-1]} 表头面积之差")

    # 成活率 / 保存率：分批计算，补植单列
    first_batches = {c: ctx.planting(c, "首批") for c in campaigns}
    filled = {c: b for c, b in first_batches.items() if b}
    if filled:
        campaigns_with_plant = sorted(filled)
        first_campaign = campaigns_with_plant[0]
        last_campaign = campaigns_with_plant[-1]

        def _batch_stats(batches, campaign: str) -> tuple[int, int, Locator]:
            planted = sum(b.marked_count for b in batches)
            survived = sum(b.survived for b in batches)
            dirname = ctx.campaign_dirs.get(campaign, campaign)
            loc = _csv_locator(
                root, f"01_项目输入/{dirname}/栽植批次复查.csv", f"{campaign} 首批复查",
                tuple(f"第{i + 2}行 {b.station}" for i, b in enumerate(batches)))
            return survived, planted, loc

        s1, p1, loc1 = _batch_stats(filled[first_campaign], first_campaign)
        results["MG-04"] = rules.survival_rate(
            "MG-04", "首批栽植标记群体成活率", s1, p1, (loc1,),
            f"{first_campaign} 对固定标记群体全数复查，六个站位合并；补植批次不并入")

        s2, p2, loc2 = _batch_stats(filled[last_campaign], last_campaign)
        results["MG-05"] = rules.survival_rate(
            "MG-05", "首批栽植标记群体保存率", s2, p2, (loc2,),
            f"{last_campaign} 对同一批固定标记群体复查，六个站位合并")

        surv_target = ctx.target("首批栽植标记群体成活率")
        pres_target = ctx.target("首批栽植标记群体保存率")
        if surv_target:
            results["MG-06"] = rules.target_attainment(
                "MG-06", "mangrove.survival", "成活率目标实现程度", results["MG-04"].value,
                surv_target, "%", results["MG-04"].evidence,
                f"成活率 {results['MG-04'].value:.4g}% 对比目标 {surv_target.value:g}%")
        if pres_target:
            results["MG-07"] = rules.target_attainment(
                "MG-07", "mangrove.survival", "保存率目标实现程度", results["MG-05"].value,
                pres_target, "%", results["MG-05"].evidence,
                f"保存率 {results['MG-05'].value:.4g}% 对比目标 {pres_target.value:g}%")

        # 补植批次独立计算，不与首批混算
        replant = ctx.planting(last_campaign, "补植")
        if replant:
            rs = sum(b.marked_count for b in replant)
            rv = sum(b.survived for b in replant)
            dirname = ctx.campaign_dirs.get(last_campaign, last_campaign)
            results["MG-08"] = rules.survival_rate(
                "MG-08", "补植批次成活率", rv, rs,
                (_csv_locator(root, f"01_项目输入/{dirname}/栽植批次复查.csv",
                              "补植批次单独标记", tuple(f"{b.station} 补植" for b in replant)),),
                "补植批次为独立标记群体，单列评估，不并入首批存活数")

        # 分片
        north = [b for b in filled[first_campaign] if b.station in {"M01", "M02", "M03"}]
        south = [b for b in filled[first_campaign] if b.station in {"M04", "M05", "M06"}]
        if north and south:
            north_rate = sum(b.survived for b in north) / sum(b.marked_count for b in north) * 100
            south_rate = sum(b.survived for b in south) / sum(b.marked_count for b in south) * 100
            results["MG-09"] = _measured(
                "MG-09", "mangrove.survival", "分片成活率（南片，最低）", south_rate, "%",
                results["MG-04"].evidence,
                "按断面分片合并计算；分片结果用于定位优先复查片区，不替代整体成活率",
                {"北片（M01-M03）": north_rate, "南片（M04-M06）": south_rate,
                 "北片株数": [sum(b.survived for b in north), sum(b.marked_count for b in north)],
                 "南片株数": [sum(b.survived for b in south), sum(b.marked_count for b in south)]},
            )

    # ---- 影像核对 ---------------------------------------------------------
    rasters: list[ClassRaster] = []
    raster_pairs: list[tuple[str, ClassRaster]] = []
    for campaign, assets in sorted(ctx.images.items()):
        dirname = ctx.campaign_dirs.get(campaign, campaign)
        base_dir = root / "01_项目输入" / dirname
        for asset in assets:
            raster = read_class_raster(base_dir, asset)
            if raster:
                raster.file = f"01_项目输入/{dirname}/{asset.file}".replace("\\", "/")
                rasters.append(raster)
                raster_pairs.append((campaign, raster))
    if raster_pairs and area_by_campaign:
        mismatches = []
        for campaign, raster in raster_pairs:
            img = raster.area_ha(1)
            tab = area_by_campaign.get(campaign)
            if img is not None and tab is not None and abs(img - tab) > 1e-6:
                mismatches.append(f"{campaign}: 影像 {img:.3f} vs 表头 {tab:.3f}")
        results["IM-01"] = Result(
            result_id="IM-01", indicator="imagery.mangrove_area", label="红树林面积影像与报表核对",
            value=None if mismatches else 1.0, unit="",
            status=Status.OK if not mismatches else Status.PARTIAL,
            clause="影像索引.csv + 分类栅格逐像元统计",
            method="类别1（红树林）像元数 × 像元面积（1 m²），与同一期报表表头面积逐期比对",
            inputs={"各期影像面积_hm2": {c: r.area_ha(1) for c, r in raster_pairs},
                    "各期表头面积_hm2": area_by_campaign,
                    "栅格内嵌地理参考": {r.file: r.embedded_georef for _, r in raster_pairs}},
            reason="；".join(mismatches) if mismatches else None,
            warnings=("栅格文件未内嵌地理参考，坐标系与像元大小取自影像索引.csv，"
                      "并非栅格自带；正式核算须以带地理参考的成果为准",),
            evidence=tuple(Locator(r.file, r.sha256, "栅格", ()) for _, r in raster_pairs),
        )

    # ---- 综合评级 ---------------------------------------------------------
    results["CP-01"] = Result(
        result_id="CP-01", indicator="project.composite", label="项目综合成效评级",
        value=None, unit="分", status=Status.REFUSED,
        clause="HY/T 0455.1—2024 8.3.1 公式(1)、8.3.2",
        reason="综合得分要求生态类指标（满分100）与效益类指标（满分100）按 0.7:0.3 加权。"
               "本项目效益类所需资料缺失：社会满意度调查表（≥60 份，专家≥20%）、"
               "经济效益调查表（≥10 份）、验收当年县市级与全国人均 GDP、"
               "单位面积生态系统服务价值参数。按方案要求不补分、不重赋权、"
               "不以局部生态结果冒充项目综合得分。",
    )

    # ---- 缺口清单 ---------------------------------------------------------
    gaps = [
        Gap("海草分布面积（三期）", "海草植被恢复率评估指数（公式2）、海草床综合恢复率（表4）",
            "表2 三项指标缺一项即不能按标准加权，指数无法形成",
            "调查监测单位", "补充三期海草分布面积实测或经精度检验的正射影像解译"),
        Gap("海草茎枝密度目标值", "茎枝密度恢复率与修复率",
            "无目标值即无分母，只能报告监测值",
            "项目/生态专家", "从参照生态系统或批准方案确定目标值并冻结版本"),
        Gap("大型底栖动物、鱼卵仔鱼、水体与底质环境目标值",
            "海草床综合恢复率（表4 十三项指标）",
            "表4 十三项中本项目仅有监测值，无目标值，无法按公式(1)计算恢复率",
            "项目/生态专家", "按 GB/T 45031—2024 7.2.2 确定目标值来源并留痕"),
        Gap("效益类四类资料", "项目综合成效评级（HY/T 0455.1 8.3）",
            "综合得分无法计算，不能给出合格/良好/优秀等级",
            "建设单位", "补做社会满意度与经济效益调查，或明确本期不开展综合评级"),
        Gap("带坐标系与精度报告的海草正射影像", "海草分布面积量化、空间变化分析",
            "现有影像仅覆盖红树林单元，且为程序合成数据",
            "测绘/影像单位", "提供含控制点、分辨率与精度检验报告的正射成果"),
        Gap("对照区相似性与扰动记录", "修复率的归因强度",
            "修复率已按公式4计算，但对照区是否受同一工程影响缺少记录",
            "项目/调查单位", "补充对照区选取理由、相似性比对与同期扰动事件记录"),
        Gap("红树林树栖软体动物、鸟类、鱼类浮游生物",
            "GB/T 45140—2025 附录A 必要指标的完整性",
            "必要指标（带*）中树栖软体动物缺失，动物群落恢复评估不完整",
            "调查监测单位", "按附录A 补充监测，或在报告中限定动物群落结论范围"),
    ]

    # ---- 结论 -------------------------------------------------------------
    def grade_of(rid: str) -> str:
        r = results.get(rid)
        return f"{r.grade}" if r and r.grade else "未判定"

    def num(value: float | None, digits: int = 4) -> str:
        return "—" if value is None else f"{value:.{digits}g}"

    claims = [
        Claim("CL-01", "监测结果",
              f"修复区海草平均盖度由 {campaigns[0]} 的 {num(sr_series[0][1])}% 变为 "
              f"{campaigns[-1]} 的 {num(sr_series[-1][1])}%，绝对增加 "
              f"{num(results['SG-06'].value)} 个百分点；同期对照区由 {num(sc_series[0][1])}% 变为 "
              f"{num(sc_series[-1][1])}%，参照区由 {num(sf_series[0][1])}% 变为 "
              f"{num(sf_series[-1][1])}%。",
              ("SG-01", "SG-06"), "观察到"),
        Claim("CL-02", "修复效果评估",
              f"按 GB/T 45031—2024 公式(1)，海草盖度恢复率为 {results['SG-02'].display}，"
              f"对应表3 等级 {grade_of('SG-02')}。",
              ("SG-02",), "与目标一致" if results["SG-02"].grade and "Ⅰ" in results["SG-02"].grade else "观察到"),
        Claim("CL-03", "修复效果评估",
              f"按公式(4) 扣除对照区自然变化后，海草盖度修复率为 {results['SG-03'].display}，"
              f"对应表3 等级 {grade_of('SG-03')}；该值低于恢复率，说明部分改善来自区域自然波动。",
              ("SG-03", "SG-02"), "观察到"),
        Claim("CL-04", "修复效果评估",
              "海草植被恢复率评估指数不能按公式(2) 计算：表2 要求的分布面积与茎枝密度两项"
              "既无监测值也无目标值，按方案不得用其余分项重新归一后冒充完整指数。",
              ("SG-05",), "无法判定"),
        Claim("CL-05", "修复效果评估",
              f"红树林覆盖面积 {results['MG-01'].display}，目标实现程度 "
              f"{results['MG-02'].display}，按 GB/T 45140—2025 表1 判为「{grade_of('MG-02')}」。",
              ("MG-01", "MG-02"), "与目标一致"),
        Claim("CL-06", "修复效果评估",
              f"首批栽植群体成活率 {results['MG-04'].display}，目标实现程度 "
              f"{results['MG-06'].display}，判为「{grade_of('MG-06')}」。",
              ("MG-04", "MG-06"), "与目标一致"),
        Claim("CL-07", "修复效果评估",
              f"首批栽植群体保存率 {results['MG-05'].display}，目标实现程度 "
              f"{results['MG-07'].display}，判为「{grade_of('MG-07')}」。",
              ("MG-05", "MG-07"), "与目标一致"),
        Claim("CL-08", "修复效果评估",
              "补植批次为独立标记群体，成活率单列，未并入首批存活数，避免拉高整体成活率口径。",
              ("MG-08",), "观察到"),
        Claim("CL-09", "结论与建议",
              "本期不输出项目综合成效等级：效益类四类资料缺失，按方案不补分、不重赋权。",
              ("CP-01",), "无法判定"),
    ]

    pack = FactPack(
        root=root, ctx=ctx, dataset=dataset, issues=issues, qc=qc,
        aggs=aggs, comps=comps, results=results, claims=claims, gaps=gaps,
        rasters=rasters,
        coverage=coverage_summary(_template_count(root)),
        generated_at=_now(),
    )
    return pack


def _now() -> str:
    import datetime as dt
    return dt.datetime.now().strftime("%Y-%m-%d %H:%M:%S")


def dump(pack: FactPack, path: Path) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(pack.to_json(), ensure_ascii=False, indent=2), encoding="utf-8")
    return path
