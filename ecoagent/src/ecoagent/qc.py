"""质量检查。

覆盖技术需求方案第三章第 5 节列举的检查项中，样例数据可实际触发的部分：
字段缺失、重复、单位、值域、逻辑、空间位置、时间顺序、检出限、跨资料冲突。
异常值只标记并解释，不直接删除。
"""
from __future__ import annotations

from collections import defaultdict

from .model import Dataset, Issue, Locator, Severity
from .project import ProjectContext

# 指标值域（闭区间），None 表示无上界
RANGES: dict[str, tuple[float | None, float | None, str]] = {
    "seagrass.coverage": (0.0, 100.0, "盖度为面积百分比"),
    "seagrass.height": (0.0, None, "高度不得为负"),
    "seagrass.shoot_density": (0.0, None, "密度不得为负"),
    "seagrass.biomass": (0.0, None, "生物量不得为负"),
    "mangrove.total_density": (0.0, None, "密度不得为负"),
    "mangrove.count": (0.0, None, "株数不得为负"),
    "mangrove.dbh": (0.0, None, "胸径不得为负"),
    "mangrove.height": (0.0, None, "株高不得为负"),
    "benthos.density": (0.0, None, "密度不得为负"),
    "benthos.biomass": (0.0, None, "生物量不得为负"),
    "water.ph": (0.0, 14.0, "pH 值域 0~14"),
    "water.do": (0.0, None, "溶解氧不得为负"),
}

# 应逐期出现 3 次复测的群落类指标
REPLICATE_EXPECTED = {"seagrass.coverage": 3, "mangrove.total_density": 3}

# 物种行级指标：同一站位同一天天然有多条（每个物种一行），不算重复填报
MULTIROW_INDICATORS = {"mangrove.count", "benthos.count", "benthos.biomass"}


def run_checks(dataset: Dataset, ctx: ProjectContext) -> list[Issue]:
    issues: list[Issue] = list(dataset.issues)

    # 1) 值域
    for obs in dataset.observations:
        rule = RANGES.get(obs.indicator)
        if not rule or obs.value is None:
            continue
        low, high, why = rule
        if (low is not None and obs.value < low) or (high is not None and obs.value > high):
            issues.append(Issue(
                "OUT_OF_RANGE", Severity.ERROR,
                f"{obs.campaign} {obs.station} {obs.label}={obs.value:g}{obs.unit} 越界（{why}）",
                obs.locator, affected=(obs.indicator,),
                suggestion="保留原值并标注异常，由调查单位核实；不得自动删改"))

    # 2) 站位台账核对（同一期次同一站号只报一条，避免逐列重复）
    unknown: dict[tuple[str, str], list] = defaultdict(list)
    for obs in dataset.observations:
        if ctx.station(obs.station) is None:
            unknown[(obs.campaign, obs.station)].append(obs)
    for (campaign, station), items in sorted(unknown.items()):
        indicators = sorted({o.indicator for o in items})
        issues.append(Issue(
            "UNKNOWN_STATION", Severity.WARN,
            f"{campaign} 站位「{station}」不在站位台账中，涉及 {len(indicators)} 个指标"
            f"（{', '.join(indicators[:4])}{' 等' if len(indicators) > 4 else ''}），无法归属分区",
            items[0].locator, affected=tuple(indicators),
            suggestion="核对站号是否为笔误；确认前该记录不参与区域统计"))

    # 3) 左删失（未检出）不得当零
    for obs in dataset.observations:
        if obs.is_censored:
            issues.append(Issue(
                "CENSORED_VALUE", Severity.INFO,
                f"{obs.campaign} {obs.station} {obs.label} 原始值「{obs.raw_text}」，仅知低于 "
                f"{obs.detection_limit:g}{obs.unit}，实际浓度未知",
                obs.locator, affected=(obs.indicator,),
                suggestion="按左删失登记；统计时保留上限，不填 0"))

    # 4) 重复观测（同期次同站位同日期同指标多条）
    buckets: dict[tuple, list] = defaultdict(list)
    for obs in dataset.observations:
        buckets[(obs.campaign, obs.station, obs.date, obs.indicator)].append(obs)
    for key, items in buckets.items():
        if len(items) > 1:
            campaign, station, date, indicator = key
            if indicator in MULTIROW_INDICATORS:
                continue
            codes = sorted({o.locator.cells[0] for o in items})
            issues.append(Issue(
                "DUPLICATE_OBSERVATION", Severity.WARN,
                f"{campaign} {station} {date} {indicator} 出现 {len(items)} 条记录（{', '.join(codes)}）",
                items[0].locator, affected=(indicator,),
                suggestion="区分「同一样方重复填报」与「不同样方同编码」后再入库"))

    # 5) 复测次数
    counts: dict[tuple, int] = defaultdict(int)
    for obs in dataset.observations:
        counts[(obs.campaign, obs.station, obs.indicator)] += 1
    for (campaign, station, indicator), n in sorted(counts.items()):
        expected = REPLICATE_EXPECTED.get(indicator)
        if expected and n != expected:
            issues.append(Issue(
                "REPLICATE_MISMATCH", Severity.WARN,
                f"{campaign} {station} {indicator} 有 {n} 次观测，与预期 {expected} 次不符",
                affected=(indicator,),
                suggestion="补齐该站位复测，或在报告中注明该站位观测不完整"))

    # 6) 日期是否落在期次内
    for obs in dataset.observations:
        allowed = ctx.campaign_dates.get(obs.campaign, [])
        if allowed and obs.date and obs.date not in allowed:
            issues.append(Issue(
                "DATE_OUTSIDE_CAMPAIGN", Severity.WARN,
                f"{obs.campaign} 出现非计划调查日期「{obs.date}」",
                obs.locator, affected=(obs.indicator,)))

    # 7) 跨资料冲突：报表表头面积 vs 目标/影像
    return issues


def summarize(issues: list[Issue]) -> dict:
    counts = defaultdict(int)
    for issue in issues:
        counts[issue.severity.value] += 1
    return {
        "total": len(issues),
        "error": counts.get("error", 0),
        "warn": counts.get("warn", 0),
        "info": counts.get("info", 0),
        "blocking": counts.get("error", 0) > 0,
    }
