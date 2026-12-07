"""核心数据对象。

设计原则（对应技术需求方案第三章第 3、4 节）：
1. 每一条观测都必须能回到「文件 + 工作表 + 单元格」；
2. 结论不直接引用观测，而是引用 Result，Result 再引用观测与规则条款；
3. 缺失、零值、未检出、未调查、不适用是五种不同状态，不合并。
"""
from __future__ import annotations

import hashlib
from dataclasses import dataclass, field
from enum import Enum


# ---------------------------------------------------------------- 状态枚举
class Status(str, Enum):
    OK = "OK"                    # 可计算且可交付
    PARTIAL = "PARTIAL"          # 部分可用，结论有限定
    REFUSED = "REFUSED"          # 条件不满足，拒绝给出数值
    GAP = "GAP"                  # 资料缺失，未评估
    NA = "NOT_APPLICABLE"        # 不适用


class Severity(str, Enum):
    INFO = "info"
    WARN = "warn"
    ERROR = "error"


class Zone(str, Enum):
    RESTORE = "修复区"
    CONTROL = "对照区"
    REFERENCE = "参照区"
    IMPACT = "影响区"


# ---------------------------------------------------------------- 证据定位
@dataclass(frozen=True)
class Locator:
    """一处可复现的来源定位。file 为相对项目根目录的路径。"""
    file: str
    sha256: str
    sheet: str
    cells: tuple[str, ...] = ()
    note: str = ""

    def summary(self, limit: int = 6) -> str:
        if not self.cells:
            return f"{self.file}｜{self.sheet}"
        head = "、".join(self.cells[:limit])
        if len(self.cells) > limit:
            head += f" 等 {len(self.cells)} 处"
        return f"{self.file}｜{self.sheet}｜{head}"


# ---------------------------------------------------------------- 观测
@dataclass
class Observation:
    """一条标准观测。value 为 None 表示无可用数值（未检出/缺失/无法解析）。"""
    project_id: str
    campaign: str            # T0 / T1 / T2
    stage: str               # 本底 / 跟踪
    station: str
    date: str                # ISO 日期
    indicator: str           # 指标代码，如 seagrass.coverage
    label: str               # 中文名，如 盖度
    unit: str
    value: float | None
    locator: Locator
    zone: Zone | None = None
    zone_group: str | None = None    # 分区（如 SR/SC/SF）
    qualifier: str | None = None     # 限定符，如 "<"
    detection_limit: float | None = None
    raw_text: str | None = None      # 原始文本，保留原样
    flag: str | None = None          # 质控标记

    @property
    def is_censored(self) -> bool:
        """左删失：仅知低于检出限，真实浓度未知。"""
        return self.qualifier == "<" and self.value is None


@dataclass
class Issue:
    """一条质量问题。"""
    code: str
    severity: Severity
    message: str
    locator: Locator | None = None
    affected: tuple[str, ...] = ()
    suggestion: str = ""

    def as_dict(self) -> dict:
        return {
            "code": self.code,
            "severity": self.severity.value,
            "message": self.message,
            "where": self.locator.summary() if self.locator else "",
            "affected": list(self.affected),
            "suggestion": self.suggestion,
        }


# ---------------------------------------------------------------- 结果
@dataclass
class Result:
    """一个评估指标的计算结果，是报告正文唯一可以直接引用的东西。"""
    result_id: str
    indicator: str
    label: str
    value: float | None
    unit: str
    status: Status
    clause: str = ""                     # 条款定位
    formula: str = ""                    # 公式定位
    method: str = ""                     # 计算口径说明
    inputs: dict = field(default_factory=dict)
    grade: str | None = None             # 判级结果
    grade_basis: str = ""                # 判级依据（表号+边界）
    evidence: tuple[Locator, ...] = ()
    reason: str | None = None            # 非 OK 状态的原因
    warnings: tuple[str, ...] = ()

    @property
    def display(self) -> str:
        if self.value is None:
            return "—"
        if self.unit == "%":
            return f"{self.value:.2f}%"
        return f"{self.value:.4g} {self.unit}".strip()

    def as_dict(self) -> dict:
        return {
            "result_id": self.result_id,
            "indicator": self.indicator,
            "label": self.label,
            "value": self.value,
            "unit": self.unit,
            "status": self.status.value,
            "grade": self.grade,
            "grade_basis": self.grade_basis,
            "clause": self.clause,
            "formula": self.formula,
            "method": self.method,
            "inputs": self.inputs,
            "reason": self.reason,
            "warnings": list(self.warnings),
            "evidence": [e.summary(8) for e in self.evidence],
        }


@dataclass
class Claim:
    """报告中的一句结论，必须挂到 result。"""
    claim_id: str
    text: str
    result_ids: tuple[str, ...]
    section: str = ""
    strength: str = "观察到"      # 观察到 / 与目标一致 / 未实现 / 无法判定


# ---------------------------------------------------------------- 项目上下文
@dataclass(frozen=True)
class Target:
    unit: str
    indicator: str
    direction: str          # "≥" / "≤"
    value: float
    unit_text: str
    deadline: str
    basis: str

    @property
    def signed_direction(self) -> str:
        """GB/T 45140—2025 8.1.1 的正负向指标。"""
        return "正向" if self.direction in ("≥", ">") else "负向"


@dataclass(frozen=True)
class Station:
    code: str
    unit: str
    zone: Zone
    section: str
    quadrant: str
    lon: float
    lat: float
    area_m2: float
    note: str


@dataclass(frozen=True)
class Campaign:
    code: str
    date: str
    stage: str
    condition: str
    datum: str


@dataclass
class Dataset:
    """一次装载的全部观测与质量问题。"""
    project_id: str
    observations: list[Observation] = field(default_factory=list)
    issues: list[Issue] = field(default_factory=list)
    files: list[dict] = field(default_factory=list)     # 文件清单（含哈希）

    def by_indicator(self, indicator: str) -> list[Observation]:
        return [o for o in self.observations if o.indicator == indicator]

    def add(self, obs: list[Observation]) -> None:
        self.observations.extend(obs)


def sha256_file(path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def fmt(value: float | None, digits: int = 2, unit: str = "") -> str:
    if value is None:
        return "—"
    text = f"{value:.{digits}f}"
    return f"{text}{unit}" if unit else text
