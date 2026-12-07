"""报表模板注册表。

来源：通用模板目录 522 份标准报表。每份报表 Sheet2 的 STANDARD_ID 是报表体系中
的稳定编号，可作为"表型"主键。本模块只登记已逐格核对过的表型；
其余表型仅在清单中出现，标注为"已清点、未建映射"，不假装可用。

已核对表型的列位置来自 工作材料/模板样例制作/inspection.txt 与实际单元格复核。
"""
from __future__ import annotations

from dataclasses import dataclass, field


@dataclass(frozen=True)
class TemplateSpec:
    key: str                      # 稳定标识，用 STANDARD_ID
    standard_id: int
    title: str                    # 报表标题（A1 或相近）
    sheet: str                    # 数据所在工作表
    header_row: int               # 列名行
    unit_row: int | None          # 单位行
    data_start_row: int           # 首行明细
    columns: dict[str, str]       # 语义键 -> 列字母
    units: dict[str, str] = field(default_factory=dict)
    header_cells: dict[str, str] = field(default_factory=dict)  # 表头附属值，如红树林面积
    row_key: str = "station"      # 行主键所在列语义键；湿地高程按「点号」而非「监测站位」
    quantitative: bool = True     # 定量/定性
    note: str = ""

    def col(self, key: str) -> str:
        try:
            return self.columns[key]
        except KeyError as exc:  # pragma: no cover - 配置错误
            raise KeyError(f"表型 {self.title} 未登记列 {key}") from exc


# 列语义键约定：
#   station 监测站位 / date 监测日期 / lon 实测经度 / lat 实测纬度
#   qual 分类字段 / species 物种 / value 主数值 / unit 单位
REGISTRY: dict[str, TemplateSpec] = {}


def _reg(spec: TemplateSpec) -> None:
    REGISTRY[spec.key] = spec


# ---- 海草床群落（STANDARD_ID 186）------------------------------------------
_reg(TemplateSpec(
    key="186", standard_id=186,
    title="海草床生态系统预警监测——海草床群落报表",
    sheet="Sheet1", header_row=5, unit_row=6, data_start_row=7,
    columns={
        "station": "A", "plan_lon": "B", "plan_lat": "C",
        "lon": "D", "lat": "E", "date": "F",
        "coverage": "G", "height": "H", "density": "I", "biomass": "J",
        "species_cn": "K", "species_latin": "L",
        "leaf": "M", "sheath": "N", "root": "O", "shoot_density": "P",
    },
    units={"coverage": "%", "height": "cm", "density": "株/m2", "biomass": "g/m2"},
    header_cells={"quadrat_area": "B4"},   # 样方面积 m2
    note="盖度按站位三次复测取均值，再按区域等权平均",
))

# ---- 红树林群落（STANDARD_ID 188）------------------------------------------
_reg(TemplateSpec(
    key="188", standard_id=188,
    title="海洋生态修复区生态监测——红树林群落报表",
    sheet="Sheet1", header_row=5, unit_row=6, data_start_row=7,
    columns={
        "station": "A", "plan_lon": "B", "plan_lat": "C",
        "lon": "D", "lat": "E", "date": "F",
        "total_density": "G", "species_count": "H",
        "species_cn": "I", "species_latin": "J",
        "count": "K", "dbh": "L", "height": "M", "quadrat_density": "N",
    },
    units={"total_density": "株/hm2", "count": "株", "dbh": "cm", "height": "cm"},
    header_cells={"total_area": "B4"},     # 红树林总面积 hm2
    note="同一站位的多行物种记录属于同一样方，汇总时不得重复计次",
))

# ---- 大型底栖动物定量（STANDARD_ID 82）-------------------------------------
_reg(TemplateSpec(
    key="82", standard_id=82,
    title="海洋生态修复区生态监测——大型底栖动物定量报表",
    sheet="Sheet1", header_row=4, unit_row=5, data_start_row=6,
    columns={
        "station": "A", "plan_lon": "B", "plan_lat": "C",
        "lon": "D", "lat": "E", "date": "F",
        "depth": "G", "substrate": "H", "sampler": "I", "replicates": "J",
        "quadrat_area": "K", "thickness": "L", "taxon": "M",
        "species_cn": "N", "species_latin": "O",
        "count": "P", "density": "Q", "weight": "R", "biomass": "S",
    },
    units={"count": "个", "quadrat_area": "m2", "density": "个/m2", "biomass": "g/m2"},
    note="密度与生物量为单位面积换算值，不再二次换算",
))

# ---- 潮间带生物定量（STANDARD_ID 84）--------------------------------------
_reg(TemplateSpec(
    key="84", standard_id=84,
    title="海洋生态修复区生态监测——潮间带生物定量报表",
    sheet="Sheet1", header_row=4, unit_row=5, data_start_row=6,
    columns={
        "station": "A", "plan_lon": "B", "plan_lat": "C",
        "lon": "D", "lat": "E", "site": "F", "date": "G",
        "tidal_zone": "H", "substrate": "I", "replicates": "J",
        "quadrat_area": "K", "thickness": "L", "taxon": "M",
        "species_cn": "N", "species_latin": "O",
        "count": "P", "density": "Q", "weight": "R", "biomass": "S",
    },
    units={"count": "个", "quadrat_area": "m2", "density": "个/m2", "biomass": "g/m2"},
    note="站位所在地在 F 列，日期在 G 列，与本系列其他表不同",
))

# ---- 沉积物质量（STANDARD_ID 94）------------------------------------------
_reg(TemplateSpec(
    key="94", standard_id=94,
    title="海洋生态修复区生态监测——沉积物质量报表",
    sheet="Sheet1", header_row=4, unit_row=5, data_start_row=6,
    columns={
        "station": "A", "plan_lon": "B", "plan_lat": "C",
        "lon": "D", "lat": "E", "date": "F",
        "depth": "G", "layer": "H", "sample_depth": "I", "sediment": "J",
        "color": "K", "odor": "L",
        "sulfide": "M", "organic_carbon": "N", "total_n": "O", "total_p": "P", "eh": "Q",
    },
    units={"sulfide": "×10-6", "organic_carbon": "%", "total_n": "mg/kg", "total_p": "mg/kg"},
))

# ---- 水文气象（STANDARD_ID 123，工作表名特殊）-----------------------------
_reg(TemplateSpec(
    key="123", standard_id=123,
    title="海洋生态修复区生态监测——水文气象报表",
    sheet="水文气象", header_row=4, unit_row=5, data_start_row=6,
    columns={
        "station": "A", "plan_lon": "B", "plan_lat": "C",
        "lon": "D", "lat": "E", "date": "F",
        "depth": "G", "layer": "H", "sample_depth": "I",
        "wind_speed": "J", "wind_dir": "K", "weather": "L",
        "water_temp": "M", "water_color": "N", "transparency": "O", "sea_state": "P",
    },
    units={"water_temp": "℃", "transparency": "m", "wind_speed": "m/s"},
    note="该表数据在工作表「水文气象」，Sheet1 为模板元信息",
))

# ---- 水体环境（STANDARD_ID 2）---------------------------------------------
_reg(TemplateSpec(
    key="2", standard_id=2,
    title="海洋生态修复区生态监测——水体环境报表",
    sheet="Sheet1", header_row=4, unit_row=5, data_start_row=6,
    columns={
        "station": "A", "plan_lon": "B", "plan_lat": "C",
        "lon": "D", "lat": "E", "date": "F",
        "depth": "G", "layer": "H", "sample_depth": "I", "salinity": "J",
        "ss": "K", "ph": "L", "do": "M", "cod": "N",
        "po4": "O", "sio3": "P", "no2_n": "Q", "no3_n": "R", "nh4_n": "S", "chl_a": "T",
    },
    units={"do": "mg/L", "no2_n": "mg/L", "no3_n": "mg/L", "nh4_n": "mg/L", "chl_a": "μg/L"},
    note="亚硝酸盐氮在 Q 列；检出限以「<」限定符写入，不等同零",
))

# ---- 湿地高程（STANDARD_ID 77）--------------------------------------------
_reg(TemplateSpec(
    key="77", standard_id=77,
    title="红树林生态系统补充调查——湿地高程测量报表",
    sheet="Sheet1", header_row=4, unit_row=5, data_start_row=6,
    columns={
        "section_id": "A", "date": "B", "coord_system": "C", "datum": "D",
        "method": "E", "antenna_height": "F", "point_id": "G",
        "lon1": "H", "lat1": "I", "elev1": "J",
        "lon2": "K", "lat2": "L", "elev2": "M",
        "lon3": "N", "lat3": "O", "elev3": "P",
        "lon_median": "Q", "lat_median": "R", "elev_median": "S",
    },
    units={"elev1": "m", "elev2": "m", "elev3": "m", "elev_median": "m"},
    row_key="point_id",
    note="本表以断面号+点号为行主键，无「监测站位」列；三次高程测量须先修约再取中数",
))


def find_by_standard_id(standard_id: int) -> TemplateSpec | None:
    return REGISTRY.get(str(standard_id))


def find_by_title(title: str) -> TemplateSpec | None:
    """按文件名中的报表名匹配，容忍前后缀差异。"""
    norm = title.replace("—", "—").replace(" ", "")
    for spec in REGISTRY.values():
        core = spec.title.split("—")[-1].replace(" ", "")
        if core and core in norm:
            return spec
    return None


def coverage_summary(inventory_count: int) -> dict:
    return {
        "通用模板总数": inventory_count,
        "已登记表型": len(REGISTRY),
        "已登记STANDARD_ID": sorted(int(k) for k in REGISTRY),
        "说明": "其余表型已清点但未建立列映射，不参与本期计算",
    }
