"""项目上下文：目标、站位台账、期次、事件、栽植批次。

这些是"项目确定层"的信息（区别于标准确定层），必须来自项目资料而非模型推断。
"""
from __future__ import annotations

import csv
import json
from dataclasses import dataclass, field
from pathlib import Path

from .model import Campaign, Station, Target, Zone


def _read_csv(path: Path) -> list[dict]:
    with open(path, encoding="utf-8-sig", newline="") as f:
        return [row for row in csv.DictReader(f)]


def _f(text) -> float:
    try:
        return float(str(text).strip())
    except (TypeError, ValueError):
        return float("nan")


@dataclass
class PlantBatch:
    station: str
    batch: str
    planted_on: str
    marked_count: int
    checked_on: str
    survived: int
    basis: str


@dataclass
class Event:
    date: str
    unit: str
    name: str
    record: str


@dataclass
class ImageAsset:
    file: str
    date: str
    unit: str
    kind: str
    crs: str
    pixel_m: str
    use: str
    nature: str

    @property
    def georeferenced(self) -> bool:
        return bool(self.crs) and bool(self.pixel_m)


@dataclass
class ProjectContext:
    root: Path
    project_id: str
    targets: list[Target] = field(default_factory=list)
    stations: dict[str, Station] = field(default_factory=dict)
    campaigns: dict[str, Campaign] = field(default_factory=dict)
    campaign_dates: dict[str, list[str]] = field(default_factory=dict)
    campaign_dirs: dict[str, str] = field(default_factory=dict)
    plant_batches: dict[str, list[PlantBatch]] = field(default_factory=dict)
    events: list[Event] = field(default_factory=list)
    images: dict[str, list[ImageAsset]] = field(default_factory=dict)

    # -- 查询 ---------------------------------------------------------------
    def station(self, code: str) -> Station | None:
        return self.stations.get(code)

    def stage_of(self, campaign: str) -> str:
        camp = self.campaigns.get(campaign)
        return camp.stage if camp else ""

    def campaigns_in_order(self) -> list[str]:
        return sorted(self.campaigns)

    def zone_stations(self, zone: Zone) -> list[str]:
        return sorted(s.code for s in self.stations.values() if s.zone == zone)

    def target(self, indicator: str, unit: str | None = None) -> Target | None:
        for t in self.targets:
            if t.indicator == indicator and (unit is None or t.unit == unit):
                return t
        return None

    def planting(self, campaign: str, batch: str = "首批") -> list[PlantBatch]:
        return [b for b in self.plant_batches.get(campaign, []) if b.batch == batch]


def load_project(root: Path) -> ProjectContext:
    """从 01_项目输入 装载项目上下文。"""
    input_root = root / "01_项目输入"
    common = input_root / "00_项目公共资料"

    target_rows = _read_csv(common / "项目目标.csv") if (common / "项目目标.csv").exists() else []
    manifest_path = root / ".pisces-ecology.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8-sig")) if manifest_path.exists() else {}
    project_id = str(manifest.get("projectId") or (target_rows[0]["项目编号"] if target_rows else root.name))
    targets = [
        Target(unit=r["单元"], indicator=r["指标"], direction=r["方向"],
               value=_f(r["目标值"]), unit_text=r["单位"],
               deadline=r["考核时点"], basis=r["依据"])
        for r in target_rows
    ]

    stations: dict[str, Station] = {}
    for r in (_read_csv(common / "站位与样方.csv") if (common / "站位与样方.csv").exists() else []):
        code = r["站位"].strip()
        stations[code] = Station(
            code=code, unit=r["修复单元"], zone=Zone(r["区域角色"]),
            section=r["断面"], quadrant=r["样方编号"],
            lon=_f(r["经度_WGS84"]), lat=_f(r["纬度_WGS84"]),
            area_m2=_f(r["样方面积_m2"]), note=r["位置说明"],
        )

    ctx = ProjectContext(root=root, project_id=project_id, targets=targets, stations=stations)

    for campaign_dir in sorted(p for p in input_root.iterdir() if p.is_dir()) if input_root.exists() else []:
        code = campaign_dir.name.split("_")[0]
        ctx.campaign_dirs[code] = campaign_dir.name
        period_csv = campaign_dir / "调查期次.csv"
        if period_csv.exists():
            rows = _read_csv(period_csv)
            stage = rows[0]["阶段"] if rows else ""
            ctx.campaigns[code] = Campaign(
                code=code, date=rows[0]["调查日期"] if rows else "", stage=stage,
                condition=rows[0]["现场条件"] if rows else "",
                datum=rows[0]["坐标基准"] if rows else "",
            )
            ctx.campaign_dates[code] = [r["调查日期"] for r in rows]

        plant_csv = campaign_dir / "栽植批次复查.csv"
        if plant_csv.exists():
            ctx.plant_batches[code] = [
                PlantBatch(station=r["站位"].strip(), batch=r["栽植批次"].strip(),
                           planted_on=r["初植日期"], marked_count=int(r["初植标记株数"]),
                           checked_on=r["复查日期"], survived=int(r["存活标记株数"]),
                           basis=r["调查口径"])
                for r in _read_csv(plant_csv)
            ]

        event_csv = campaign_dir / "施工管护与事件.csv"
        if event_csv.exists():
            ctx.events.extend(
                Event(date=r["日期"], unit=r["单元"], name=r["事件"], record=r["现场记录"])
                for r in _read_csv(event_csv)
            )

        image_csv = campaign_dir / "影像索引.csv"
        if image_csv.exists():
            ctx.images[code] = [
                ImageAsset(file=r["文件"], date=r["日期"], unit=r["单元"], kind=r["类型"],
                           crs=r["坐标系"], pixel_m=r["像元_m"], use=r["类别或用途"],
                           nature=r["数据属性"])
                for r in _read_csv(image_csv)
            ]

    return ctx
