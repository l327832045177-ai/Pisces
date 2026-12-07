"""报表装载：Excel 标准报表 -> 标准观测表。

策略：
1. 以报表 Sheet2 的 STANDARD_ID 认表型，不靠文件名猜；
2. 表头行、单位行、数据起始行由表型登记，并在读取时逐列校验列名，
   列名对不上直接报错，不允许"大概齐"地取值；
3. 每一条观测都带上（文件、工作表、单元格）定位和文件哈希。
"""
from __future__ import annotations

import datetime as dt
import re
from pathlib import Path

import openpyxl
from openpyxl.utils import get_column_letter

from .model import Dataset, Issue, Locator, Observation, Severity, sha256_file
from .project import ProjectContext
from .templates import TemplateSpec, find_by_standard_id

# 表型 -> [(列语义键, 指标代码, 中文名, 单位)]
NUMERIC_INDICATORS: dict[str, list[tuple[str, str, str, str]]] = {
    "186": [
        ("coverage", "seagrass.coverage", "盖度", "%"),
        ("height", "seagrass.height", "高度", "cm"),
        ("density", "seagrass.shoot_density", "茎枝密度（总密度）", "株/m2"),
        ("biomass", "seagrass.biomass", "总生物量", "g/m2"),
    ],
    "188": [
        ("total_density", "mangrove.total_density", "总密度", "株/hm2"),
        ("count", "mangrove.count", "数量", "株"),
        ("dbh", "mangrove.dbh", "平均胸径", "cm"),
        ("height", "mangrove.height", "株高", "cm"),
    ],
    "82": [
        ("count", "benthos.count", "数量", "个"),
        ("density", "benthos.density", "密度", "个/m2"),
        ("biomass", "benthos.biomass", "生物量", "g/m2"),
    ],
    "84": [
        ("count", "benthos.count", "数量", "个"),
        ("density", "benthos.density", "密度", "个/m2"),
        ("biomass", "benthos.biomass", "生物量", "g/m2"),
    ],
    "94": [
        ("organic_carbon", "sediment.organic_carbon", "有机碳", "%"),
        ("sulfide", "sediment.sulfide", "硫化物", "×10-6"),
        ("total_n", "sediment.total_n", "总氮", "mg/kg"),
        ("total_p", "sediment.total_p", "总磷", "mg/kg"),
    ],
    "123": [
        ("water_temp", "water.temperature", "水温", "℃"),
        ("transparency", "water.transparency", "透明度", "m"),
        ("wind_speed", "water.wind_speed", "风速", "m/s"),
    ],
    "2": [
        ("do", "water.do", "溶解氧", "mg/L"),
        ("ss", "water.ss", "悬浮物", "mg/L"),
        ("ph", "water.ph", "pH", ""),
        ("cod", "water.cod", "化学耗氧量", "mg/L"),
        ("po4", "water.po4", "活性磷酸盐", "mg/L"),
        ("no2_n", "water.no2_n", "亚硝酸盐-氮", "mg/L"),
        ("no3_n", "water.no3_n", "硝酸盐-氮", "mg/L"),
        ("nh4_n", "water.nh4_n", "氨-氮", "mg/L"),
        ("chl_a", "water.chl_a", "叶绿素-a", "μg/L"),
    ],
    "77": [
        ("elev_median", "geo.elevation_median", "高程中数", "m"),
        ("elev1", "geo.elevation_1", "第一次测量高程", "m"),
        ("elev2", "geo.elevation_2", "第二次测量高程", "m"),
        ("elev3", "geo.elevation_3", "第三次测量高程", "m"),
    ],
}

_CENSORED = re.compile(r"^\s*(<|≤|<=)\s*([0-9]*\.?[0-9]+)")
_NUMERIC = re.compile(r"^-?[0-9]*\.?[0-9]+([eE][-+]?[0-9]+)?$")

# 列名可接受的写法（标准表体系内部不完全统一）
HINTS: dict[str, tuple[str, ...]] = {
    "station": ("监测站位",),
    "point_id": ("点号",),
    "section_id": ("断面号",),
    "date": ("监测日期", "测量日期", "采样日期"),
    "lon": ("实测经度",),
    "lat": ("实测纬度",),
}

# 样方级字段：在物种分行中重复填写，同一站位同一天只应计一次
SAMPLE_LEVEL_COLUMNS: dict[str, set[str]] = {
    "188": {"total_density", "species_count", "dbh", "height"},
}

# 物种行级字段：每个物种占一行，样方合计需按物种行求和
SPECIES_LEVEL_COLUMNS: dict[str, set[str]] = {
    "188": {"count"},
    "82": {"count", "weight"},
    "84": {"count", "weight"},
}


class ReportFormatError(RuntimeError):
    pass


def parse_number(raw) -> tuple[float | None, str | None, float | None, str]:
    """返回 (数值, 限定符, 检出限, 原始文本)。

    「未检出」只记录为低于检出限，绝不写成 0。
    """
    if raw is None:
        return None, None, None, ""
    if isinstance(raw, bool):
        return None, None, None, str(raw)
    if isinstance(raw, (int, float)):
        return float(raw), None, None, repr(raw)
    text = str(raw).strip()
    if not text:
        return None, None, None, ""
    m = _CENSORED.match(text)
    if m:
        return None, m.group(1), float(m.group(2)), text
    if _NUMERIC.match(text):
        return float(text), None, None, text
    lowered = text.replace(" ", "")
    if lowered in {"未检出", "ND", "nd", "—", "-", "/", "NA", "N/A", "无"}:
        return None, None, None, text
    return None, None, None, text


def _as_date(raw) -> str:
    if isinstance(raw, (dt.datetime, dt.date)):
        return raw.strftime("%Y-%m-%d")
    text = str(raw or "").strip()
    m = re.match(r"^(\d{4})[-/年](\d{1,2})[-/月](\d{1,2})", text)
    if m:
        return f"{int(m.group(1)):04d}-{int(m.group(2)):02d}-{int(m.group(3)):02d}"
    return text


def _read_standard_id(wb) -> int | None:
    for ws in wb.worksheets:
        if ws.max_row is None or ws.max_row < 2:
            continue
        if str(ws.cell(1, 1).value or "").strip().upper() != "STANDARD_ID":
            continue
        try:
            return int(ws.cell(1, 2).value)
        except (TypeError, ValueError):
            return None
    return None


def _verify_header(ws, spec: TemplateSpec) -> list[str]:
    """列名校验：报表列名必须能对上登记表型，否则拒绝读取。"""
    problems: list[str] = []
    header_vals = {
        get_column_letter(c): str(ws.cell(spec.header_row, c).value or "").strip().replace(" ", "")
        for c in range(1, ws.max_column + 1)
    }
    hints = HINTS
    if spec.row_key != "station":
        hints = {k: v for k, v in hints.items() if k != "station"}
    for key, letter in spec.columns.items():
        alternatives = hints.get(key)
        if not alternatives:
            continue
        actual = header_vals.get(letter, "")
        if not any(alt in actual for alt in alternatives):
            problems.append(
                f"{letter}{spec.header_row} 期望列名含「{'/'.join(alternatives)}」，实际「{actual}」")
    return problems


def read_report(path: Path, ctx: ProjectContext, campaign: str) -> tuple[list[Observation], list[Issue], dict, str]:
    """读取一份报表。返回 (观测, 问题, 文件元信息, 文件哈希)。"""
    digest = sha256_file(path)
    rel = str(path.relative_to(ctx.root)).replace("\\", "/")
    issues: list[Issue] = []

    wb = openpyxl.load_workbook(path, data_only=True)
    sid = _read_standard_id(wb)
    if sid is None:
        raise ReportFormatError(f"{rel}：未找到 STANDARD_ID，非标准报表")
    spec = find_by_standard_id(sid)
    if spec is None:
        raise ReportFormatError(f"{rel}：STANDARD_ID={sid} 未登记表型")

    if spec.sheet not in wb.sheetnames:
        raise ReportFormatError(f"{rel}：缺少工作表「{spec.sheet}」")
    ws = wb[spec.sheet]

    header_problems = _verify_header(ws, spec)
    for p in header_problems:
        issues.append(Issue("HEADER_MISMATCH", Severity.ERROR, p,
                            Locator(rel, digest, spec.sheet)))

    # 表头附属值（如红树林总面积）
    header_values: dict[str, float] = {}
    for key, cell in spec.header_cells.items():
        value, _, _, _ = parse_number(ws[cell].value)
        if value is not None:
            header_values[key] = value

    obs: list[Observation] = []
    try:
        station_col = spec.columns[spec.row_key]
    except KeyError as exc:
        raise ReportFormatError(
            f"{rel}：表型 STANDARD_ID={sid} 未登记行主键列「{spec.row_key}」") from exc
    date_col = spec.columns.get("date")
    stopped = None
    seen_sample: set[tuple] = set()
    merged_rows = 0

    first_cell = ws[f"{station_col}{spec.data_start_row}"].value
    if first_cell is None or str(first_cell).strip() == "":
        raise ReportFormatError(
            f"{rel}：第 {spec.data_start_row} 行（登记的起始行）为空，"
            f"报表版式与表型 {sid} 不一致，拒绝读取")

    for row in range(spec.data_start_row, ws.max_row + 1):
        # 签署栏识别：扫整行，避免行主键列恰好为空时误判为「空行」
        row_marks = [ws.cell(row, c).value for c in range(1, ws.max_column + 1)]
        if any(isinstance(v, str) and any(k in v for k in ("填报人", "校对人", "审核人"))
               for v in row_marks):
            stopped = ("签署栏", row)
            break

        raw_station = ws[f"{station_col}{row}"].value
        if raw_station is None or (isinstance(raw_station, str) and not raw_station.strip()):
            stopped = ("空行", row)
            break
        station = str(raw_station).strip()
        if "：" in station or ":" in station:
            stopped = ("签署栏", row)
            break
        if not re.match(r"^[A-Za-z]{1,3}[0-9]{1,4}$", station):
            issues.append(Issue("BAD_STATION_CODE", Severity.WARN,
                                f"行主键编码格式异常「{station}」",
                                Locator(rel, digest, spec.sheet, (f"{station_col}{row}",))))
            stopped = ("非站位行", row)
            break

        date_text = _as_date(ws[f"{date_col}{row}"].value) if date_col else ""
        cell = ctx.station(station)
        sample_cols = SAMPLE_LEVEL_COLUMNS.get(spec.key, set())
        species_cols = SPECIES_LEVEL_COLUMNS.get(spec.key, set())

        for col_key, indicator, label, unit in NUMERIC_INDICATORS.get(spec.key, []):
            letter = spec.columns.get(col_key)
            if not letter:
                continue
            ref = f"{letter}{row}"
            value, qualifier, lod, raw_text = parse_number(ws[ref].value)
            if value is None and qualifier is None and not raw_text:
                continue
            # 样方级字段在物种分行中重复，同一站位同一天只计一次
            if col_key in sample_cols:
                key = (station, date_text, indicator)
                if key in seen_sample:
                    merged_rows += 1
                    continue
                seen_sample.add(key)
            obs.append(Observation(
                project_id=ctx.project_id, campaign=campaign, stage=ctx.stage_of(campaign),
                station=station, date=date_text, indicator=indicator, label=label, unit=unit,
                value=value, locator=Locator(rel, digest, spec.sheet, (ref,)),
                zone=cell.zone if cell else None, zone_group=station[:2],
                qualifier=qualifier, detection_limit=lod, raw_text=raw_text,
                flag="物种行级" if col_key in species_cols else None,
            ))

    if merged_rows:
        issues.append(Issue(
            "SAMPLE_LEVEL_MERGED", Severity.INFO,
            f"同一站位的物种分行记录中，样方级字段（总密度、总种数、胸径、株高）只计一次，"
            f"共合并 {merged_rows} 处重复填写",
            Locator(rel, digest, spec.sheet),
            suggestion="样方级字段不得按物种行重复计次；物种行级字段（数量、重量）另行求和"))

    if stopped is None:
        issues.append(Issue("NO_FOOTER", Severity.WARN, "未找到签署栏，数据可能被截断",
                            Locator(rel, digest, spec.sheet)))
    elif stopped[0] == "空行":
        issues.append(Issue("EMPTY_ROW_STOP", Severity.WARN,
                            f"第 {stopped[1]} 行站位为空，其后内容未读入",
                            Locator(rel, digest, spec.sheet)))

    meta = {
        "file": rel, "sha256": digest, "standard_id": sid, "title": spec.title,
        "sheet": spec.sheet, "campaign": campaign,
        "rows": len({o.locator.cells[0] for o in obs}) or None,
        **{f"header_{k}": v for k, v in header_values.items()},
        "header_values": header_values,
    }
    return obs, issues, meta, digest


def discover_reports(root: Path) -> list[tuple[Path, str]]:
    """扫描 01_项目输入/<期次>/监测原表/*.xlsx，返回 (路径, 期次码)。"""
    found: list[tuple[Path, str]] = []
    input_root = root / "01_项目输入"
    if not input_root.exists():
        raise FileNotFoundError(f"找不到项目输入目录：{input_root}")
    for campaign_dir in sorted(p for p in input_root.iterdir() if p.is_dir()):
        code = campaign_dir.name.split("_")[0]
        table_dir = campaign_dir / "监测原表"
        if not table_dir.exists():
            continue
        for path in sorted(table_dir.glob("*.xlsx")):
            if path.name.startswith("~$"):
                continue
            found.append((path, code))
    return found


def ingest(root: Path, ctx: ProjectContext) -> Dataset:
    dataset = Dataset(project_id=ctx.project_id)
    seen_hash: dict[str, str] = {}
    for path, campaign in discover_reports(root):
        obs, issues, meta, digest = read_report(path, ctx, campaign)
        if digest in seen_hash:
            dataset.issues.append(Issue(
                "DUPLICATE_FILE", Severity.WARN,
                f"与 {seen_hash[digest]} 内容完全相同（哈希一致），本份不重复入库",
                Locator(meta["file"], digest, meta["sheet"]),
                suggestion="以文件哈希+期次作为入库幂等键"))
            continue
        seen_hash[digest] = meta["file"]
        dataset.add(obs)
        dataset.issues.extend(issues)
        dataset.files.append(meta)
    return dataset
