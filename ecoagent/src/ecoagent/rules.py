"""规则层：标准给定的确定性计算与判级。

原则：
* 只实现标准正文明确写出的公式与边界；
* 标准本身存在歧义的地方，代码里显式标注「待澄清」，并把这个标注带进报告，
  不替标准做决定、不"看起来合理"地补一个阈值；
* 条件不满足时返回 REFUSED，绝不给一个能用的数字。

边界口径（逐条对照原文，均在报告中声明）：
* GB/T 45140—2025 表1
    正向指标：S>90% 实现；70%≤S≤90% 基本实现；S<70% 未实现
    负向指标：S<110% 实现；110%≤S≤130% 基本实现；S>130% 未实现
  原文用「>90%」「70%~90%」「<70%」，上下限含义不同，不能统一写成闭区间。
* GB/T 45031—2024 表3
    原文写作「≥85%／≥70%~85%／≥50%~70%／≥25%~50%／<25%」，相邻档在 85、70、50
    处字面重叠。本实现按档位从高到低首次命中处理，即 [85,∞)、[70,85)、[50,70)、
    [25,50)、[0,25)。该处理需专业复核确认（见待澄清 TQ-01）。
"""
from __future__ import annotations

from .model import Locator, Result, Status, Target

# ---------------------------------------------------------------- 条款定位
C_TARGET_ATTAIN = "GB/T 45140—2025 8.1.2 公式(1)"
C_GRADE_MANGROVE = "GB/T 45140—2025 8.1.4 表1"
C_STATE_CHANGE = "GB/T 45140—2025 8.2.2 公式(2)"
C_RECOVERY = "GB/T 45031—2024 7.3.3.1 公式(1)"
C_VEG_INDEX = "GB/T 45031—2024 7.3.3.2.2 公式(2) 及表2"
C_GRADE_SEAGRASS = "GB/T 45031—2024 表3"
C_RESTORATION = "GB/T 45031—2024 7.3.4.1 公式(4)"
C_SURVIVAL = "GB/T 45140—2025 附录A（成活率、保存率监测按LY/T 2083）"

# 待澄清登记：标准文本自身的缺陷，任何一条未闭合都不得进入正式评级
OPEN_QUESTIONS: list[dict] = [
    {
        "id": "TQ-01", "clause": "GB/T 45031—2024 表3",
        "text": "档位写作「≥85%／≥70%~85%／≥50%~70%／≥25%~50%／<25%」，85、70、50 处字面重叠，"
                "落点归属未定义。本实现按从高到低首次命中（85 归Ⅰ、70 归Ⅱ、50 归Ⅲ），需专业确认。",
    },
    {
        "id": "TQ-02", "clause": "GB/T 45031—2024 7.3.3.3.5",
        "text": "原文「海草床生态修复效果分级标准宜根据表4的规定执行」，表4 为满分赋值表，"
                "分级标准应为表3，正文疑为笔误。本实现按表3 分级。",
    },
    {
        "id": "TQ-03", "clause": "GB/T 45031—2024 公式(2)、(3)",
        "text": "公式(2) 含「×100%」，公式(3) 同量纲却未含。本实现两式均输出百分数，并在报告中注明。",
    },
    {
        "id": "TQ-04", "clause": "GB/T 45031—2024 表5",
        "text": "区间写作「5~≤6」「10~≤50」等，左端是否含等号需逐格确认，且须与 GB 3097、GB 18668 对齐。",
    },
    {
        "id": "TQ-05", "clause": "HY/T 0455.1 本地报批稿 8.3、附录A、附录D",
        "text": "本地文件为报批稿，公式变量在文本中已丢失（显示为占位符），"
                "正式评级前必须取得现行正式版全文并逐式复核。",
    },
    {
        "id": "TQ-06", "clause": "HY/T 0455.2/3/5 8.1.1",
        "text": "标准只规定「必选指标权重不低于所选二级指标权重平均值、可选指标不高于平均值」，"
                "未给出唯一权重方案，权重须由项目确认后冻结版本。",
    },
]


def _refused(rid: str, indicator: str, label: str, reason: str,
             clause: str = "", evidence: tuple[Locator, ...] = ()) -> Result:
    return Result(result_id=rid, indicator=indicator, label=label, value=None, unit="%",
                  status=Status.REFUSED, clause=clause, reason=reason, evidence=evidence)


# 公开别名：其余模块构造「拒绝给出数值」的结果时统一走这里
refused = _refused


# ---------------------------------------------------------------- 判级
def grade_target_attainment(score: float, direction: str) -> tuple[str, str]:
    """GB/T 45140—2025 表1。direction 为「正向」或「负向」。"""
    if direction == "正向":
        if score > 90:
            return "实现", "正向指标 S>90%"
        if score >= 70:
            return "基本实现", "正向指标 70%≤S≤90%"
        return "未实现", "正向指标 S<70%"
    if score < 110:
        return "实现", "负向指标 S<110%"
    if score <= 130:
        return "基本实现", "负向指标 110%≤S≤130%"
    return "未实现", "负向指标 S>130%"


_SEAGRASS_BANDS = [(85.0, "Ⅰ", "优"), (70.0, "Ⅱ", "良"), (50.0, "Ⅲ", "合格"),
                   (25.0, "Ⅳ", "差"), (0.0, "Ⅴ", "极差")]


def grade_seagrass(index: float) -> tuple[str, str, str]:
    """GB/T 45031—2024 表3。返回 (等级, 描述, 落档说明)。"""
    for low, level, text in _SEAGRASS_BANDS:
        if index >= low:
            return level, text, f"E≥{low:g}%"
    return "Ⅴ", "极差", "E<25%"


# ---------------------------------------------------------------- 计算
def target_attainment(rid: str, indicator: str, label: str, measured: float | None,
                      target: Target, unit: str, evidence: tuple[Locator, ...],
                      method: str) -> Result:
    """目标实现程度 Sij = Iij / Ci × 100%（GB/T 45140 公式1）。"""
    if measured is None:
        return _refused(rid, indicator, label, "监测值缺失", C_TARGET_ATTAIN, evidence)
    if target.value == 0:
        return _refused(rid, indicator, label,
                        "目标值为零，按方案第四章第 7 节不得做除零运算，须改用绝对变化或专门规则",
                        C_TARGET_ATTAIN, evidence)
    score = measured / target.value * 100.0
    grade, basis = grade_target_attainment(score, target.signed_direction)
    return Result(
        result_id=rid, indicator=indicator, label=label, value=score, unit="%",
        status=Status.OK, clause=C_TARGET_ATTAIN, formula="Sij = Iij / Ci × 100%",
        method=method, grade=grade, grade_basis=f"{basis}（{C_GRADE_MANGROVE}）",
        evidence=evidence,
        inputs={"监测值": measured, "目标值": target.value, "目标单位": target.unit_text,
                "指标方向": target.signed_direction, "考核时点": target.deadline,
                "目标依据": target.basis},
    )


def state_change(rid: str, indicator: str, label: str, measured: float | None,
                 baseline: float | None, unit: str, evidence: tuple[Locator, ...],
                 method: str) -> Result:
    """状态变化 ΔIij = Iij − Ii（GB/T 45140 公式2）。"""
    if measured is None or baseline is None:
        return _refused(rid, indicator, label, "缺少现值或本底值", C_STATE_CHANGE, evidence)
    delta = measured - baseline
    return Result(
        result_id=rid, indicator=indicator, label=label, value=delta, unit=unit,
        status=Status.OK, clause=C_STATE_CHANGE, formula="ΔIij = Iij − Ii",
        method=method, evidence=evidence,
        inputs={"现值": measured, "本底值": baseline, "单位": unit},
        warnings=("本值为绝对变化量；若单位本身为百分比，应表述为「百分点」而非「百分比」",),
    )


def recovery_rate(rid: str, indicator: str, label: str, value: float | None,
                  target_value: float | None, evidence: tuple[Locator, ...],
                  method: str) -> Result:
    """恢复率 R = V / Vr × 100%（GB/T 45031 公式1）。"""
    if value is None:
        return _refused(rid, indicator, label, "指标值缺失", C_RECOVERY, evidence)
    if not target_value:
        return _refused(rid, indicator, label,
                        "目标值未提供或为零，无法按公式(1)计算恢复率", C_RECOVERY, evidence)
    rate = value / target_value * 100.0
    level, text, why = grade_seagrass(rate)
    return Result(
        result_id=rid, indicator=indicator, label=label, value=rate, unit="%",
        status=Status.OK, clause=C_RECOVERY, formula="R = V / Vr × 100%",
        method=method, grade=f"{level} {text}", grade_basis=f"{why}（{C_GRADE_SEAGRASS}）",
        evidence=evidence,
        inputs={"指标值 V": value, "目标值 Vr": target_value},
        warnings=("表3 档位边界存在字面重叠，见待澄清 TQ-01",),
    )


def restoration_rate(rid: str, indicator: str, label: str,
                     value: float | None, baseline: float | None,
                     control_now: float | None, control_base: float | None,
                     target_value: float | None, evidence: tuple[Locator, ...],
                     method: str) -> Result:
    """修复率 X = [V − Vo×(Vc/Vco)] / (Vr − Vo) × 100%（GB/T 45031 公式4）。"""
    missing = [n for n, v in (("修复区现值 V", value), ("修复区本底 Vo", baseline),
                              ("对照区现值 Vc", control_now), ("对照区本底 Vco", control_base),
                              ("目标值 Vr", target_value)) if v is None]
    if missing:
        return _refused(rid, indicator, label,
                        "修复率依赖对照区前后数据，缺少：" + "、".join(missing), C_RESTORATION, evidence)
    if control_base == 0:
        return _refused(rid, indicator, label,
                        "对照区本底值为零，比值 Vc/Vco 无定义，不得强行计算修复率",
                        C_RESTORATION, evidence)
    if target_value == baseline:
        return _refused(rid, indicator, label,
                        "目标值等于修复区本底值，分母 Vr−Vo 为零，公式(4)不适用",
                        C_RESTORATION, evidence)
    corrected = baseline * (control_now / control_base)
    rate = (value - corrected) / (target_value - baseline) * 100.0
    level, text, why = grade_seagrass(rate)
    return Result(
        result_id=rid, indicator=indicator, label=label, value=rate, unit="%",
        status=Status.OK, clause=C_RESTORATION,
        formula="X = [V − Vo×(Vc/Vco)] / (Vr − Vo) × 100%",
        method=method, grade=f"{level} {text}", grade_basis=f"{why}（{C_GRADE_SEAGRASS}）",
        evidence=evidence,
        inputs={
            "修复区现值 V": value, "修复区本底 Vo": baseline,
            "对照区现值 Vc": control_now, "对照区本底 Vco": control_base,
            "目标值 Vr": target_value,
            "对照校正后本底 Vo×(Vc/Vco)": corrected,
            "分子 V−校正本底": value - corrected, "分母 Vr−Vo": target_value - baseline,
        },
        warnings=("修复率解释的是「扣除对照区自然变化后的净效果」，"
                  "不能与恢复率、目标实现程度混用同一定级口径",
                  "表3 档位边界存在字面重叠，见待澄清 TQ-01"),
    )


def vegetation_recovery_index(rid: str, items: list[tuple[str, float | None, float]],
                              evidence: tuple[Locator, ...]) -> Result:
    """海草植被恢复率评估指数 Es（公式2、表2）。

    表2 固定为 分布面积、盖度、茎枝密度 三项，各满分 100。少一项即不能按公式(2)
    计算，不做「按可得分项重新归一」——那会改变标准定义的权重。
    """
    label = "海草植被恢复率评估指数"
    missing = [name for name, value, _ in items if value is None]
    if missing:
        return _refused(rid, "seagrass.vegetation_index", label,
                        "公式(2) 要求 3 项指标齐全，缺少：" + "、".join(missing) +
                        "；按方案要求不得用其余分项重新归一后冒充完整指数",
                        C_VEG_INDEX, evidence)
    total_w = sum(w for _, _, w in items)
    if total_w <= 0:
        return _refused(rid, "seagrass.vegetation_index", label, "满分赋值合计为零",
                        C_VEG_INDEX, evidence)
    index = sum(v * w for _, v, w in items) / total_w
    level, text, why = grade_seagrass(index)
    return Result(
        result_id=rid, indicator="seagrass.vegetation_index", label=label,
        value=index, unit="%", status=Status.OK, clause=C_VEG_INDEX,
        formula="Es = Σ(Ri×Mi) / ΣMi × 100%",
        method="按表2 三项各满分 100 加权；分项恢复率由公式(1) 计算",
        grade=f"{level} {text}", grade_basis=f"{why}（{C_GRADE_SEAGRASS}）",
        evidence=evidence,
        inputs={name: {"恢复率": v, "满分赋值": w} for name, v, w in items},
        warnings=("表3 档位边界存在字面重叠，见待澄清 TQ-01",),
    )


def survival_rate(rid: str, label: str, survived: int, planted: int,
                  evidence: tuple[Locator, ...], method: str,
                  clause: str = C_SURVIVAL) -> Result:
    """成活率/保存率 = 存活株数 / 初植株数 × 100%。"""
    if planted <= 0:
        return _refused(rid, "mangrove.survival", label, "初植株数为零，无法计算", clause, evidence)
    rate = survived / planted * 100.0
    return Result(
        result_id=rid, indicator="mangrove.survival", label=label, value=rate, unit="%",
        status=Status.OK, clause=clause, formula="存活株数 / 初植株数 × 100%",
        method=method, evidence=evidence,
        inputs={"存活株数": survived, "初植株数": planted},
        warnings=("成活率与保存率必须分别按批次记录，补植批次不得与首批混算",),
    )
