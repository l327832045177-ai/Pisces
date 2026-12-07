"""统计与聚合。

口径（与样例说明一致，并写入报告）：
1. 同一期次内，固定站位的多次复测先取算术平均，视为一个站位观测；
2. 分区（修复区/对照区/参照区）内各站位等权平均，不按样方数加权；
3. 不把同站位多次复测当作独立样本，不据此计算自由度。
"""
from __future__ import annotations

import statistics
from collections import defaultdict
from dataclasses import dataclass, field

from .model import Locator, Observation, Zone


@dataclass
class Aggregate:
    indicator: str
    label: str
    unit: str
    campaign: str
    zone: Zone | None
    zone_group: str
    value: float | None
    n_station: int
    n_obs: int
    minimum: float | None = None
    maximum: float | None = None
    sd: float | None = None
    level: str = "区域"          # 区域 / 站位
    station: str | None = None
    evidence: tuple[Locator, ...] = ()

    @property
    def spread(self) -> str:
        if self.minimum is None or self.maximum is None:
            return "—"
        return f"{self.minimum:g}~{self.maximum:g}"

    def as_dict(self) -> dict:
        return {
            "indicator": self.indicator, "label": self.label, "unit": self.unit,
            "campaign": self.campaign, "zone": self.zone.value if self.zone else "",
            "zone_group": self.zone_group, "level": self.level,
            "station": self.station, "value": self.value,
            "n_station": self.n_station, "n_obs": self.n_obs,
            "min": self.minimum, "max": self.maximum, "sd": self.sd,
        }


def _usable(observations: list[Observation]) -> list[Observation]:
    return [o for o in observations if o.value is not None]


def station_means(observations: list[Observation]) -> dict[str, list[Observation]]:
    grouped: dict[str, list[Observation]] = defaultdict(list)
    for obs in _usable(observations):
        grouped[obs.station].append(obs)
    return dict(grouped)


def aggregate_zone(observations: list[Observation], indicator: str,
                   zone_group: str, campaign: str) -> Aggregate:
    """对一个（指标 × 期次 × 分区）做两级聚合。"""
    subset = [o for o in _usable(observations)
              if o.indicator == indicator and o.campaign == campaign
              and o.zone_group == zone_group]
    label = subset[0].label if subset else indicator
    unit = subset[0].unit if subset else ""
    zone = subset[0].zone if subset else None

    means: list[float] = []
    n_obs = 0
    for _, rows in sorted(station_means(subset).items()):
        values = [r.value for r in rows if r.value is not None]
        if not values:
            continue
        means.append(statistics.fmean(values))
        n_obs += len(values)

    if not means:
        return Aggregate(indicator, label, unit, campaign, zone, zone_group,
                         None, 0, 0, evidence=())

    evidence = tuple(sorted({r.locator for r in subset}, key=lambda l: (l.file, l.cells)))
    return Aggregate(
        indicator=indicator, label=label, unit=unit, campaign=campaign, zone=zone,
        zone_group=zone_group, value=statistics.fmean(means), n_station=len(means),
        n_obs=n_obs, minimum=min(means), maximum=max(means),
        sd=statistics.stdev(means) if len(means) > 1 else None,
        evidence=evidence,
    )


def aggregate_all(observations: list[Observation], indicator: str,
                  campaigns: list[str], zone_groups: list[str]) -> list[Aggregate]:
    return [aggregate_zone(observations, indicator, z, c)
            for c in campaigns for z in zone_groups]


def station_table(observations: list[Observation], indicator: str, campaign: str,
                  zone_group: str) -> list[Aggregate]:
    """站位级明细：每个站位的复测均值，供表格展示与异常定位。"""
    subset = [o for o in _usable(observations)
              if o.indicator == indicator and o.campaign == campaign
              and o.zone_group == zone_group]
    rows: list[Aggregate] = []
    for station, items in sorted(station_means(subset).items()):
        values = [i.value for i in items if i.value is not None]
        rows.append(Aggregate(
            indicator=indicator, label=items[0].label, unit=items[0].unit,
            campaign=campaign, zone=items[0].zone, zone_group=zone_group,
            value=statistics.fmean(values), n_station=1, n_obs=len(values),
            minimum=min(values), maximum=max(values),
            sd=statistics.stdev(values) if len(values) > 1 else None,
            level="站位", station=station,
            evidence=tuple(i.locator for i in items),
        ))
    return rows


@dataclass
class Comparability:
    """可比性记录：不通过的指标不能直接进入综合评级。"""
    indicator: str
    passed: bool
    checks: list[tuple[str, bool, str]] = field(default_factory=list)

    def add(self, name: str, ok: bool, detail: str) -> None:
        self.checks.append((name, ok, detail))
        self.passed = self.passed and ok

    @property
    def failed(self) -> list[str]:
        return [f"{n}：{d}" for n, ok, d in self.checks if not ok]


def comparability(observations: list[Observation], indicator: str,
                  campaigns: list[str]) -> Comparability:
    comp = Comparability(indicator=indicator, passed=True)
    subsets = {c: [o for o in _usable(observations)
                   if o.indicator == indicator and o.campaign == c] for c in campaigns}
    present = {c: {o.station: len([x for x in v if x.station == o.station])
                   for o in v} for c, v in subsets.items()}

    common = set.intersection(*[set(p) for p in present.values()]) if present else set()
    all_stations = set().union(*[set(p) for p in present.values()]) if present else set()
    comp.add("站位一致", common == all_stations,
             f"共 {len(common)} 个共同站位，{len(all_stations)} 个出现站位")

    replicates = {c: sorted(set(p.values())) for c, p in present.items()}
    comp.add("复测次数一致", len({tuple(v) for v in replicates.values()}) == 1,
             "；".join(f"{c}:{v}" for c, v in replicates.items()))

    units = {o.unit for c in subsets for o in subsets[c]}
    comp.add("单位一致", len(units) <= 1, f"出现单位：{'、'.join(sorted(units)) or '无'}")

    methods = {(o.indicator, o.unit) for c in subsets for o in subsets[c]}
    comp.add("方法可对应", len({m[0] for m in methods}) <= 1,
             "同一指标代码下未混用不同计量口径")

    return comp
