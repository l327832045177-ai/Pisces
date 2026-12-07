"""Versioned rules transcribed from the six project-supplied reference PDFs.

Scoring tables are not interpolated across grade boundaries. Values outside the
printed intervals require review, rather than extrapolation or silent clipping.
"""
from __future__ import annotations

RULE_VERSION = "2026-11-25.1"
SYSTEMS = ("seagrass", "mangrove", "tidal_flat", "bay", "estuary")
LABELS = dict(zip(SYSTEMS, ("海草床", "红树林", "滩涂", "海湾", "河口"))) | {"composite": "项目综合成效"}
SOURCES = {
    "seagrass": ("GB/T 45031—2024", "海草床生态修复监测与效果评估技术指南.pdf", "published"),
    "mangrove": ("GB/T 45140—2025", "红树林生态修复监测和效果评估技术指南.pdf", "published"),
    "tidal_flat": ("HY/T XXX.2—XXXX（用户提供的报批稿）", "海洋生态修复成效评估技术规范第2 部分：滩涂.pdf", "draft"),
    "bay": ("HY/T XXX.3—XXXX（用户提供的报批稿）", "海洋生态修复成效评估技术规范第3 部分：海湾.pdf", "draft"),
    "estuary": ("HY/T XXX.5—XXXX（用户提供的草稿）", "20_WD_2403234_海洋生态修复成效评估技术规范+第5部分：河口.pdf", "draft"),
    "composite": ("HY/T XXX.1—XXXX（用户提供的报批稿）", "海洋生态修复成效评估技术规范第1 部分：总则.pdf", "draft"),
}

# Each tuple contains low/high, inclusivity at both endpoints, and endpoint scores.
def increasing(low: float, middle: float, high: float, maximum: float, *, zero_open=False):
    return [(low, middle, not zero_open, False, 0, 59),
            (middle, high, True, True, 60, 75), (high, maximum, False, True, 76, 100)]


def decreasing(low: float, high: float, maximum: float):
    return [(0, low, True, False, 100, 76), (low, high, True, True, 75, 60),
            (high, maximum, False, True, 59, 0)]


H = increasing(0, 1, 2, 3, zero_open=True)
INVASION = decreasing(20, 60, 80)
CATEGORIES = {"good": (76, 100), "medium": (60, 75), "poor": (0, 59)}


def indicator(key, label, group, method, clause, bands=None, unit="%", **extra):
    return {"id": key, "label": label, "group": group, "method": method,
            "clause": clause, "unit": unit, "bands": bands, **extra}


TIDAL = [
    indicator("area", "滩涂面积恢复率", "space", "ratio", "8.1.2.1 公式(2)：增加滩涂面积/项目总面积", increasing(0,25,50,100)),
    indicator("dyke", "堤坝拆除情况", "space", "category", "表C.1 第2项", categories={"中潮位及以下":"good", "中潮位至高潮位":"medium", "高潮位以上":"poor"}),
    indicator("sediment", "沉积物质量变化率", "sediment", "pass_change", "8.1.2.2 公式(3)", increasing(0,20,50,100)),
    indicator("benthos_diversity", "潮间带底栖生物多样性指数", "benthos", "shannon", "8.1.2.3 公式(4)、(5)", H, unit=""),
    indicator("benthos_biomass", "潮间带底栖生物生物量变化率", "benthos", "change", "8.1.2.4 公式(6)", increasing(-10,10,20,100)),
    indicator("bird_diversity", "滩涂鸟类多样性指数", "birds", "shannon", "8.1.2.3 / 表C.1 第6项", H, unit="", optional_basis="不涉及鸟类重要栖息觅食地"),
    indicator("protected", "保护物种资源量变化率", "birds", "species_change", "8.1.2.5 公式(7)", increasing(0,10,20,100)),
    indicator("invasion", "互花米草复发率", "invasion", "ratio", "8.1.2.6 公式(8)", INVASION),
    indicator("mangrove_survival", "红树林成活率", "mangrove", "measured", "8.1.2.7（按LY/T 1938测定）", increasing(0,45,75,100)),
    indicator("canopy", "红树林郁闭度", "mangrove", "measured", "8.1.2.8（按HY/T 081测定）", increasing(0,.2,.5,.8), unit="比例"),
    indicator("oyster_area", "活体牡蛎礁斑块面积变化率", "oyster", "change", "8.1.2.9 公式(9)", increasing(-50,-10,10,50)),
    indicator("oyster_height", "牡蛎礁礁体平均高度变化率", "oyster", "change", "8.1.2.10 公式(10)", increasing(-50,-10,10,50)),
    indicator("vegetation_survival", "盐沼/海草床成活率", "vegetation", "mean_percent", "8.1.2.11 公式(11)", increasing(0,45,75,100), question="Q-TF-SURVIVAL"),
    indicator("vegetation_cover", "盐沼/海草床平均覆盖度", "vegetation", "mean_percent", "8.1.2.12 公式(12)", increasing(0,10,30,50)),
]
BAY = [
    indicator("tidal_volume", "纳潮量变化率", "hydrodynamics", "change", "8.1.2.1 公式(2)", increasing(0,2,5,10)),
    indicator("exchange", "半交换周期变化率", "hydrodynamics", "reduction", "8.1.2.2 公式(3)", increasing(0,2,5,10)),
    indicator("stability", "岸滩稳定性变化情况", "morphology", "category", "8.1.2.3 / 表C.1", categories={"基本无冲刷":"good", "轻微冲刷":"medium", "明显冲刷":"poor"}),
    indicator("grain", "沉积物中粉砂和砂含量百分比变化率", "morphology", "mean_difference", "8.1.2.4 公式(4)", increasing(0,5,10,20), unit="个百分点"),
    indicator("din", "无机氮达标率变化", "quality", "pass_change", "8.1.2.5 公式(5)", increasing(0,10,20,30)),
    indicator("phosphate", "活性磷酸盐达标率变化", "quality", "pass_change", "8.1.2.6 公式(6)", increasing(0,10,20,30)),
    indicator("sediment", "沉积物质量变化率", "quality", "pass_change", "8.1.2.7 公式(7)", increasing(0,20,40,60)),
    indicator("benthos_diversity", "潮间带底栖生物多样性指数", "resources", "shannon", "8.1.2.8 公式(8)、(9)", H, unit=""),
    indicator("subtidal_diversity", "浅海大型底栖生物多样性指数", "resources", "shannon", "8.1.2.9", H, unit=""),
    indicator("fish", "渔业资源量变化率", "resources", "change", "8.1.2.10 公式(10)", increasing(0,10,20,50)),
    indicator("bird_diversity", "鸟类多样性指数", "resources", "shannon", "8.1.2.11", H, unit="", optional_basis="不涉及鸟类重要栖息觅食地"),
    indicator("invasion", "入侵物种复发率", "resources", "ratio", "8.1.2.12 公式(11)", INVASION, optional_basis="不涉及入侵物种"),
    indicator("ecosystem_area", "典型生态系统面积变化率", "sensitive", "change", "8.1.2.13 公式(12)", increasing(0,5,10,20)),
    indicator("protected", "保护物种资源量变化率", "sensitive", "species_change", "8.1.2.14 公式(13)", increasing(0,10,20,50)),
]
ESTUARY = [
    indicator("habitat_area", "重要生物栖息地面积恢复率", "space", "change", "8.1.2.1 公式(5)", increasing(0,10,20,100)),
    indicator("beach_area", "滩涂（含沙滩）面积增加率", "space", "change", "8.1.2.2 公式(6)", increasing(0,25,50,100)),
    indicator("buffer_area", "生态缓冲带面积增加率", "space", "change", "8.1.2.3 公式(7)", increasing(0,10,20,100)),
    indicator("stability", "岸滩稳定性改善情况", "morphology", "category", "表C.1 第4项", categories={"基本无冲刷":"good", "轻微冲刷":"medium", "明显冲刷":"poor"}),
    indicator("grain", "沉积物主要粒径组分含量变化", "morphology", "mean_percent", "8.1.2.4 公式(8)", [(0,5,False,False,100,76),(5,10,True,True,75,60),(10,100,False,True,59,0)], question="Q-EST-GRAIN"),
    indicator("river_water", "入海河口水质情况", "quality", "category", "表C.1 第6项", categories={"I":"good","II":"good","III":"good","IV":"medium","V":"poor","劣V":"poor"}),
    indicator("din", "无机氮达标率变化", "quality", "pass_change", "8.1.2.5 公式(9)", increasing(0,10,20,100)),
    indicator("phosphate", "活性磷酸盐达标率变化", "quality", "pass_change", "8.1.2.6 公式(10)", increasing(0,10,20,100)),
    indicator("pollutant", "水体中新污染物减少率", "quality", "pollutant_reduction", "8.1.2.7 公式(11)、(12)", increasing(0,20,50,100), question="Q-EST-POLLUTANT"),
    indicator("sediment", "沉积物质量达标变化率", "quality", "pass_change", "8.1.2.8 公式(12)", increasing(0,20,40,100)),
    indicator("bio_quality", "生物质量达标率变化", "quality", "pass_change", "8.1.2.9 公式(13)", increasing(0,10,20,100), question="Q-EST-BIO"),
    indicator("buffer_cover", "生态缓冲带植被覆盖度增加率", "resources", "change", "8.1.2.10 公式(14)", increasing(0,10,20,100)),
    indicator("benthos_diversity", "潮间带底栖生物多样性指数", "resources", "shannon", "8.1.2.11 公式(15)、(16)", H, unit=""),
    indicator("subtidal_diversity", "浅海底栖生物多样性指数", "resources", "shannon", "8.1.2.12", H, unit=""),
    indicator("fish", "渔业资源量增加率", "resources", "change", "8.1.2.13 公式(17)", increasing(0,10,20,50)),
    indicator("birds", "鸟类资源增加率", "resources", "change", "8.1.2.14 公式(18)", increasing(0,10,20,50)),
    indicator("invasion", "入侵物种复发率", "resources", "ratio", "8.1.2.15 公式(19)", INVASION),
    indicator("ecosystem_area", "典型生态系统面积恢复率", "sensitive", "change", "8.1.2.16 公式(20)", increasing(0,5,10,20)),
    indicator("protected", "保护物种资源量恢复率", "sensitive", "species_change", "8.1.2.17 公式(21)、(22)", increasing(0,10,20,50)),
    indicator("protected_cover", "保护物种覆盖度恢复率", "sensitive", "species_change", "8.1.2.18 公式(21)、(22)", increasing(0,10,20,50)),
]

SEAGRASS_ITEMS = [
    ("area","分布面积","hm2",200), ("coverage","盖度","%",200),
    ("shoot_density","茎枝密度","株/m2",200), ("benthos_species","大型底栖动物种类","种",75),
    ("benthos_biomass","大型底栖动物生物量","g/m2",75), ("fish_egg_species","鱼卵仔鱼种类","种",75),
    ("fish_egg_density","鱼卵仔鱼密度","ind/m3",75), ("do","溶解氧","mg/L",25),
    ("ss","悬浮物","mg/L",25), ("din","无机氮","mg/L",25),
    ("phosphate","活性磷酸盐（以P计）","mg/L",25), ("organic_carbon","有机碳","%",50),
    ("sulfide","硫化物","μg/g",50),
]
SEAGRASS = [indicator(k,n,"vegetation" if i<3 else "ecosystem","recovery","7.3.3 公式(1) / 表4",unit=u,maximum=m)
            for i,(k,n,u,m) in enumerate(SEAGRASS_ITEMS)]
MANGROVE = [indicator(k,n,g,"target","8.1.2 公式(1)、8.2.2 公式(2)",unit=u,necessary=required)
    for k,n,g,u,required in [
        ("area","覆盖面积","vegetation","hm2",True), ("survival","成活率","vegetation","%",True),
        ("preservation","保存率","vegetation","%",True), ("canopy","郁闭度","vegetation","比例",True),
        ("tree_species","树种数","community","种",True), ("density","植株密度","community","株/hm2",True),
        ("diameter","基径/胸径","community","cm",True), ("height","株高","community","cm",True),
        ("seedling_species","林下幼苗物种数","renewal","种",False), ("seedling_density","林下幼苗密度","renewal","株/m2",False),
        ("benthos_species","大型底栖动物物种数","benthos","种",True), ("benthos_density","大型底栖动物密度","benthos","个/m2",True),
        ("benthos_biomass","大型底栖动物生物量","benthos","g/m2",True), ("mollusk_species","树栖软体动物物种数","mollusk","种",True),
        ("mollusk_density","树栖软体动物密度","mollusk","个/m2",True), ("mollusk_biomass","树栖软体动物生物量","mollusk","g/m2",True),
        ("bird_species","鸟类种数","birds","种",False), ("bird_population","鸟类种群数量","birds","只",False),
        ("fish_species","鱼类浮游生物种数","fish","种",False), ("fish_abundance","鱼类浮游生物丰度","fish","ind/m3",False),
        ("organic_carbon","沉积物有机碳","sediment","%",True), ("total_n","沉积物总氮","sediment","mg/kg",True),
        ("total_p","沉积物总磷","sediment","mg/kg",True), ("grain","沉积物粒度","sediment","μm",True),
        ("salt","水溶性盐总量","sediment","g/kg",True), ("heavy_metals","重金属（项目逐因子配置）","sediment","mg/kg",True),
        ("elevation","滩面高程","terrain","m",False), ("sedimentation","沉积速率","terrain","mm/a",False),
        ("wave","波高","hydrology","m",False), ("velocity","流速","hydrology","cm/s",False),
        ("inundation","淹水时长","hydrology","h",False),
    ]]
MANGROVE += [indicator("carbon","碳储量年变化量","function","carbon","附录B 公式(B.1)",unit="tC/a"),
             indicator("wave_attenuation","波高衰减率","function","reduction","附录B 公式(B.2)"),
             indicator("velocity_attenuation","流速衰减率","function","reduction","附录B 公式(B.3)"),
             indicator("diversity","种类多样性指数","function","measured","附录B（按HY/T 215测定）",unit=""),
             indicator("richness","种类丰富度指数","function","measured","附录B（按HY/T 215测定）",unit="")]

INDICATORS = {"seagrass":SEAGRASS,"mangrove":MANGROVE,"tidal_flat":TIDAL,"bay":BAY,"estuary":ESTUARY}
GROUPS = {
    "tidal_flat": {"space":"生态空间","sediment":"沉积物质量","benthos":"潮间带底栖生物","birds":"鸟类和保护物种","invasion":"入侵物种","mangrove":"红树林","oyster":"牡蛎礁","vegetation":"盐沼/海草床"},
    "bay": {"hydrodynamics":"海湾水动力环境","morphology":"地形地貌和冲淤环境","quality":"海洋环境质量","resources":"海湾生物资源","sensitive":"敏感区保护物种资源"},
    "estuary": {"space":"生态空间恢复","morphology":"海岸线和岸滩环境恢复","quality":"水质、沉积物、生物质量改善","resources":"河口生物资源恢复","sensitive":"生态敏感区保护物种恢复"},
}
# Measure -> mandatory second-level groups, Appendix A. Multiple measures take the union.
MEASURES = {
    "tidal_flat": {
        "退填退养退耕还滩": ["space","benthos","birds"], "水文连通恢复": ["space","benthos","birds"],
        "保滩护滩": ["space","benthos","birds"], "污染底质修复": ["sediment","benthos","birds"],
        "生物资源恢复": ["benthos","birds"], "互花米草控制": ["benthos","birds","invasion"],
        "典型生态系统修复": ["space","sediment","benthos","birds","mangrove","oyster","vegetation"],
    },
    "bay": {
        "水动力改善或连通恢复": ["hydrodynamics","morphology","quality"],
        "岸线养护或生态化": ["hydrodynamics","morphology","resources"],
        "水质或底质改善": ["hydrodynamics","quality","resources"],
        "生物资源恢复": ["quality","resources","sensitive"],
        "典型生态系统面积恢复": ["hydrodynamics","resources","sensitive"],
        "保护物种恢复": ["quality","resources","sensitive"],
    },
    "estuary": {
        "岸滩稳定或水域连通恢复": ["space","morphology","quality"],
        "自然岸线或生态缓冲带恢复": ["space","morphology","resources"],
        "水质底质生物质量改善": ["space","morphology","quality","resources"],
        "生物资源恢复": ["quality","resources","sensitive"],
        "典型生态系统面积恢复": ["space","morphology","resources","sensitive"],
        "保护物种恢复": ["quality","resources","sensitive"],
    },
}
QUESTIONS = {
    "Q-TF-SURVIVAL":"滩涂8.1.2.11标题为成活率，变量释义却为盖度。须明确实际测量口径后才可评分。",
    "Q-EST-GRAIN":"河口表C.1在5%处区间重叠；采用中档归属（75分），0%不在原表区间内。需确认。",
    "Q-EST-POLLUTANT":"河口公式(12)以修复后含量为分母；不得擅改成修复前含量，须确认该稿口径。",
    "Q-EST-BIO":"河口生物质量达标率公式的变量释义误写沉积物。需确认生物质量判定依据。",
    "Q-EST-GROUP":"河口附录A第一组名为海洋水动力环境，附录C为生态空间恢复；需确认分组映射。",
}
METHOD_INPUTS = {
    "change":["baseline","current"], "reduction":["baseline","current"],
    "ratio":["numerator","denominator"], "measured":["current"],
    "mean_percent":["values（百分数数值，25表示25%）"],
    "mean_difference":["baseline_values","current_values"],
    "pass_change":["baseline_pass","baseline_total","current_pass","current_total","criterion"],
    "shannon":["counts（各物种个体数）"], "species_change":["species（1至3种，各含baseline/current）"],
    "pollutant_reduction":["pairs（各站baseline/current，修复后为分母）"],
    "category":["category","score","reviewer","basis"],
    "carbon":["baseline_components（生物质/土壤/死木/凋落物）","current_components","years"],
    "recovery":["current","target（环境指标无目标时按表5）"],
    "target":["current","baseline","target","direction（正向/负向）"],
}


def catalog(system: str) -> dict:
    standard, filename, state = SOURCES[system]
    notes = ["结果仅针对所记录的来源版本；本地草稿不等同正式发布版。", "缺少资料不补零、不重分缺失指标权重；评分表范围外不外推。"]
    if system == "tidal_flat": notes += ["正文8.1.3写16项，表C.1实际14项；本实现逐项对应表C.1。"]
    if system == "estuary": notes += ["正文8.1.3写15项，表C.1实际20项；本实现逐项对应表C.1。"]
    inputs = {"comparability":{"confirmed":"须经项目确认后填true","reviewer":"确认人","basis":"期次、范围、季节、单位和方法的可比性依据"},
              "evidence":[{"file":"相对项目根目录的原始文件路径","sheet":"工作表（表格资料）","cells":["A1"],"location":"页码/行号等定位"}]}
    if system == "seagrass":
        inputs.update(scope="establishment（初期成活）/vegetation（植被）/ecosystem（综合）；缺省ecosystem",
                      years="距修复实施年数；5年内为短期评估，综合效果通常在5年后评估",
                      planting_method="初期必填：transplant或seed",
                      establishment={"transplant_survival":"存活株数numerator/初植株数denominator，80%为措施效果分界",
                                     "seed_germination":"萌发数numerator/种子数denominator；须给物种、threshold及reviewer/basis",
                                     "seedling_survival":"成活苗数numerator/苗数denominator；须给物种、threshold及reviewer/basis"},
                      vegetation_inputs="current/target/target_basis/unit；修复率还需baseline/control_baseline/control_current")
    if system == "mangrove": inputs["heavy_metals"] = "indicators.heavy_metals.factors数组，逐元素给name/current/baseline/target/unit/direction/target_basis/evidence，禁止混合元素浓度"
    if system in GROUPS:
        inputs.update(measures="从measures目录选措施名称",weights="所选二级指标编号:权重，总和1；同组三级指标等权",
                      score_policy="原表仅规定评分档位。逐指标填写经审核的score/reviewer/basis；或项目明确确认{method:linear_in_band,reviewer,basis}采用档内线性插值。未确认时只给指标值和评分区间",
                      weight_review={"reviewer":"权重确认人","basis":"项目权重依据"},
                      interpretations="疑义编号 -> {reviewer,basis}；须由专业人员确认，不能模型代签")
    if system == "composite":
        inputs = {"ecological":"{system: bay/tidal_flat/estuary}引用本次完整100分结果，或{score,reviewer,basis,evidence}引用经审核的外部生态得分；不混合不同生态系统总分",
                  "service":{"years":"项目持续影响时间（年，原文一般20年，须明示）","area_before_ha":"实施前面积hm2","area_after_ha":"实施后面积hm2","value_cny_ha_year":"元/hm2/年，需提供适用依据",
                             "local_gdp":"验收年本地人均GDP（万元）","national_gdp":"同年全国人均GDP（万元）","cost_cny":"项目总投资（元）","evidence":"参数来源和年度定位"},
                  "economic_surveys":"至少10份，逐份{id, score(20/15/10/5/0), evidence}，按附录B第3题",
                  "social_surveys":"至少60份且专家>=20%，逐份{id,expert(布尔),questions(5项各0至6分),evidence}，score可选但须与题目总分一致",
                  "evidence":"评价依据文件定位数组；所有问卷和服务价值参数也须各自附证据"}
    return {"system":system,"label":LABELS[system],"version":RULE_VERSION,"standard":standard,
            "sourceFile":filename,"sourceStatus":state,"notes":notes,"projectInputs":inputs,
            "indicators":[dict(item, inputs=METHOD_INPUTS[item['method']],
                               evidenceRequired=True) for item in INDICATORS.get(system,[])],
            "groups":GROUPS.get(system,{}),"measures":MEASURES.get(system,{}),
            "questions":QUESTIONS if system in ("tidal_flat","estuary") else {},
            "inputFile":"01_项目输入/00_项目公共资料/评价输入.json"}
