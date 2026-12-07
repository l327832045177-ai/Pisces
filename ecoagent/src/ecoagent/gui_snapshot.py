"""生态评估工作台的只读项目快照。

该模块不引入新的计算口径。它把 :mod:`ecoagent.facts` 已生成的事实包投影成
适合 GUI 加载的紧凑 JSON：项目阶段、站位空间信息、报表覆盖、站位指标摘要、
质控问题与评价结果。Pisces 插件通过子进程调用本模块，MCP 与 GUI 因而共享
同一份业务实现。
"""
from __future__ import annotations

import argparse
import csv
import datetime as dt
import json
import math
import sys
from collections import defaultdict
from pathlib import Path

from .facts import FactPack, build
from .assessment_io import selection


PHASE_LABELS = {
    "common": "项目公共资料",
    "baseline": "本底调查",
    "restoration": "修复实施与过程监测",
    "post": "修复后评估",
    "tracking": "长期跟踪监测",
    "spatial": "遥感与空间资料",
    "standards": "标准规范",
    "artifacts": "评估产物",
}

PHASE_DIRECTORIES = {
    "common": "01_项目输入/00_项目公共资料",
    "baseline": "01_项目输入/T0_本底调查",
    "restoration": "01_项目输入/T1_修复过程",
    "post": "01_项目输入/T2_修复后评估",
    "tracking": "01_项目输入/T3_长期跟踪",
    "spatial": "01_项目输入/空间资料",
    "standards": "03_标准规范",
    "artifacts": "04_评估产物",
}


def _phase_roots(root: Path, phase: str) -> list[Path]:
    """Resolve both the staged Pisces layout and the legacy T0/T1/T2 sample layout."""
    primary = root / PHASE_DIRECTORIES[phase]
    roots = [primary]
    project_input = root / "01_项目输入"
    prefixes = {"baseline": "T0", "restoration": "T1", "post": "T2", "tracking": "T3"}
    prefix = prefixes.get(phase)
    if prefix is not None and project_input.is_dir():
        roots.extend(path for path in project_input.iterdir() if path.is_dir() and path.name.upper().startswith(prefix))
    if phase == "artifacts":
        roots.append(project_input / "ecoagent_artifacts")
    unique = []
    seen = set()
    for path in roots:
        resolved = path.resolve()
        if resolved not in seen:
            seen.add(resolved)
            unique.append(path)
    return unique


def _phase_assets(root: Path, phase: str) -> list[dict]:
    """List physical files for a phase so non-tabular inputs stay visible in the GUI."""
    assets = []
    paths = {
        item.resolve(): item
        for directory in _phase_roots(root, phase) if directory.is_dir()
        for item in directory.rglob("*") if item.is_file()
    }
    for path in sorted(paths.values(), key=lambda item: str(item).lower()):
        try:
            size = path.stat().st_size
        except OSError:
            size = 0
        assets.append({
            "name": path.name,
            "path": str(path.relative_to(root)).replace("\\", "/"),
            "extension": path.suffix.lower().lstrip(".") or "file",
            "sizeBytes": size,
        })
    return assets


def _finite(value: float | None) -> float | None:
    if value is None or not math.isfinite(value):
        return None
    return value


def _phase_of(code: str, stage: str, ordered: list[str]) -> str:
    text = f"{code} {stage}".lower()
    if "本底" in text or code.upper() == "T0":
        return "baseline"
    if "长期" in text or "后续" in text:
        return "tracking"
    if code.upper() == "T2" or "修复后" in text:
        return "post"
    if code == ordered[-1]:
        return "post"
    return "restoration"


def snapshot(pack: FactPack) -> dict:
    """把事实包投影为工作台可直接消费的 JSON 对象。"""
    campaigns = pack.ctx.campaigns_in_order()
    campaign_phase = {
        code: _phase_of(code, pack.ctx.campaigns[code].stage, campaigns)
        for code in campaigns
    }

    reports: list[dict] = []
    report_indicators: dict[str, set[tuple[str, str, str]]] = defaultdict(set)
    for obs in pack.dataset.observations:
        report_indicators[obs.locator.file].add((obs.indicator, obs.label, obs.unit))
    for item in pack.dataset.files:
        rel = str(item["file"]).replace("\\", "/")
        campaign = str(item["campaign"])
        reports.append({
            "file": rel,
            "title": item["title"],
            "standardId": item["standard_id"],
            "campaign": campaign,
            "phase": campaign_phase.get(campaign, "tracking"),
            "sheet": item["sheet"],
            "sha256": item["sha256"],
            "headerValues": {
                str(key): str(value)
                for key, value in item.get("header_values", {}).items()
            },
            "indicators": [
                {"code": code, "label": label, "unit": unit}
                for code, label, unit in sorted(report_indicators.get(rel, set()))
            ],
        })

    grouped: dict[tuple[str, str, str, str, str], list] = defaultdict(list)
    for obs in pack.dataset.observations:
        grouped[(obs.station, obs.campaign, obs.indicator, obs.label, obs.unit)].append(obs)
    monitoring = []
    for (station, campaign, indicator, label, unit), rows in sorted(grouped.items()):
        values = [row.value for row in rows if row.value is not None]
        monitoring.append({
            "station": station,
            "campaign": campaign,
            "phase": campaign_phase.get(campaign, "tracking"),
            "indicator": indicator,
            "label": label,
            "unit": unit,
            "value": _finite(sum(values) / len(values)) if values else None,
            "observations": len(rows),
            "qualified": sum(row.qualifier is not None for row in rows),
            "evidence": [
                {
                    "file": row.locator.file,
                    "sheet": row.locator.sheet,
                    "cells": list(row.locator.cells[:8]),
                }
                for row in rows[:3]
            ],
        })

    phases = []
    for phase, label in PHASE_LABELS.items():
        assets = _phase_assets(pack.root, phase)
        phases.append({
            "id": phase,
            "label": label,
            "campaigns": [code for code in campaigns if campaign_phase.get(code) == phase],
            "files": len(assets),
            "assets": assets,
        })

    boundary_path = pack.root / "01_项目输入" / "00_项目公共资料" / "分区边界.geojson"
    boundary = None
    if boundary_path.exists():
        boundary = json.loads(boundary_path.read_text(encoding="utf-8-sig"))

    return {
        "generatedAt": pack.generated_at,
        "project": {
            "id": pack.ctx.project_id,
            "root": str(pack.root),
            "campaigns": len(campaigns),
            "stations": len(pack.ctx.stations),
            "reports": len(reports),
            "observations": len(pack.dataset.observations),
            "assessment": selection(pack.root),
        },
        "phases": phases,
        "campaigns": [
            {
                "code": code,
                "date": pack.ctx.campaigns[code].date,
                "stage": pack.ctx.campaigns[code].stage,
                "phase": campaign_phase[code],
                "datum": pack.ctx.campaigns[code].datum,
                "replicates": pack.ctx.campaign_dates.get(code, []),
            }
            for code in campaigns
        ],
        "stations": [
            {
                "code": station.code,
                "unit": station.unit,
                "zone": station.zone.value,
                "section": station.section,
                "quadrant": station.quadrant,
                "lon": _finite(station.lon),
                "lat": _finite(station.lat),
                "areaM2": _finite(station.area_m2),
                "note": station.note,
            }
            for station in (pack.ctx.stations[key] for key in sorted(pack.ctx.stations))
        ],
        "reports": reports,
        "monitoring": monitoring,
        "qc": pack.qc,
        "issues": [
            {
                "code": issue.code,
                "severity": issue.severity.value,
                "message": issue.message,
                "where": issue.locator.summary() if issue.locator else "",
                "affected": list(issue.affected),
                "suggestion": issue.suggestion,
            }
            for issue in pack.issues
        ],
        "results": [
            {
                "id": result.result_id,
                "indicator": result.indicator,
                "label": result.label,
                "value": _finite(result.value),
                "unit": result.unit,
                "status": result.status.value,
                "grade": result.grade,
                "reason": result.reason,
                "warnings": list(result.warnings),
                "evidenceCount": len(result.evidence),
            }
            for result in pack.results.values()
        ],
        "gaps": [
            {
                "item": gap.item,
                "blocks": gap.blocks,
                "effect": gap.effect,
                "owner": gap.owner,
                "suggestion": gap.suggestion,
            }
            for gap in pack.gaps
        ],
        "boundaryGeojson": (
            json.dumps(boundary, ensure_ascii=False, separators=(",", ":"))
            if boundary is not None else None
        ),
    }


def _read_rows(path: Path) -> list[dict[str, str]]:
    if not path.is_file():
        return []
    with path.open(encoding="utf-8-sig", newline="") as stream:
        return list(csv.DictReader(stream))


def partial_snapshot(root: Path, cause: Exception) -> dict:
    """Return a navigable project shell while its staged data is still incomplete."""
    manifest_path = root / ".pisces-ecology.json"
    try:
        manifest = json.loads(manifest_path.read_text(encoding="utf-8")) if manifest_path.is_file() else {}
    except (OSError, json.JSONDecodeError):
        manifest = {}
    project_id = str(manifest.get("projectId") or manifest.get("name") or root.name)
    phases = []
    for phase, label in PHASE_LABELS.items():
        assets = _phase_assets(root, phase)
        phases.append({
            "id": phase,
            "label": label,
            "campaigns": [],
            "files": len(assets),
            "assets": assets,
        })

    stations = []
    station_path = root / PHASE_DIRECTORIES["common"] / "站位与样方.csv"
    for row in _read_rows(station_path):
        def number(key: str) -> float | None:
            try:
                return float(row.get(key, ""))
            except (TypeError, ValueError):
                return None
        stations.append({
            "code": row.get("站位", "").strip(),
            "unit": row.get("修复单元", ""),
            "zone": row.get("区域角色", ""),
            "section": row.get("断面", ""),
            "quadrant": row.get("样方编号", ""),
            "lon": number("经度_WGS84"),
            "lat": number("纬度_WGS84"),
            "areaM2": number("样方面积_m2"),
            "note": row.get("位置说明", ""),
        })

    boundary_path = root / PHASE_DIRECTORIES["common"] / "分区边界.geojson"
    boundary = boundary_path.read_text(encoding="utf-8-sig") if boundary_path.is_file() else None
    issue = {
        "code": "PROJECT_DATA_INCOMPLETE",
        "severity": "info",
        "message": "项目已创建，当前资料尚不足以形成完整事实包",
        "where": str(root),
        "affected": [],
        "suggestion": "按阶段导入项目公共资料、调查期次和监测原表",
    }
    return {
        "generatedAt": dt.datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "project": {"id": project_id, "root": str(root), "campaigns": 0, "stations": len(stations), "reports": 0, "observations": 0, "assessment": manifest.get("assessment")},
        "phases": phases,
        "campaigns": [],
        "stations": stations,
        "reports": [],
        "monitoring": [],
        "qc": {"total": 1, "error": 0, "warn": 0, "info": 1, "blocking": False},
        "issues": [issue],
        "results": [],
        "gaps": [{"item": "分阶段项目资料", "blocks": "指标计算与报告生成", "effect": str(cause), "owner": "项目用户", "suggestion": issue["suggestion"]}],
        "boundaryGeojson": boundary,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="ecoagent-gui-snapshot")
    parser.add_argument("--project", required=True, help="包含 01_项目输入 的项目根目录")
    parser.add_argument("--pretty", action="store_true")
    args = parser.parse_args(argv)
    root = Path(args.project).expanduser().resolve()
    if not (root / "01_项目输入").is_dir():
        raise SystemExit(f"不是生态评估项目目录（缺少 01_项目输入）：{root}")
    try:
        payload = snapshot(build(root))
    except Exception as cause:  # A newly created project is intentionally incomplete.
        payload = partial_snapshot(root, cause)
    json.dump(payload, sys.stdout, ensure_ascii=False,
              indent=2 if args.pretty else None)
    sys.stdout.write("\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
