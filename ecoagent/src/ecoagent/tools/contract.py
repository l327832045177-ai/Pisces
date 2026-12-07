"""工具契约。

对应技术需求方案第七章第 2 节「统一工具契约」：
每次调用带 project / run / snapshot / 参数 / 权限范围 / 幂等键；
每次返回带 status、error_code、result、summary、evidence_refs、artifacts、
warnings、quality、provenance。

这里只定义契约与执行框架，不含任何生态算法。
"""
from __future__ import annotations

import hashlib
import json
import math
import re
import time
import uuid
from copy import deepcopy
from dataclasses import dataclass, field
from enum import Enum
from pathlib import Path
from typing import Any, Callable

from .. import __version__


class Status(str, Enum):
    OK = "ok"
    PARTIAL = "partial"
    PENDING = "pending"
    FAILED = "failed"
    DENIED = "denied"


class ErrorCode(str, Enum):
    MISSING_INPUT = "MISSING_INPUT"
    INVALID_ARGUMENT = "INVALID_ARGUMENT"
    INCOMPARABLE_DATA = "INCOMPARABLE_DATA"
    RULE_NOT_APPROVED = "RULE_NOT_APPROVED"
    DIVISION_BY_ZERO = "DIVISION_BY_ZERO"
    LOW_IMAGE_QUALITY = "LOW_IMAGE_QUALITY"
    PERMISSION_DENIED = "PERMISSION_DENIED"
    PROJECT_MISMATCH = "PROJECT_MISMATCH"
    TIMEOUT = "TIMEOUT"
    RESOURCE_LIMIT = "RESOURCE_LIMIT"
    TOOL_ERROR = "TOOL_ERROR"


RETRYABLE = {ErrorCode.TIMEOUT, ErrorCode.RESOURCE_LIMIT}


class ToolError(Exception):
    """业务工具抛出的受控错误，会被转换为标准信封。"""

    def __init__(self, code: ErrorCode, message: str, *, hint: str = "",
                 details: dict | None = None):
        super().__init__(message)
        self.code = code
        self.message = message
        self.hint = hint
        self.details = details or {}


@dataclass
class ToolCall:
    tool: str
    arguments: dict
    project_root: str
    run_id: str = ""
    snapshot_id: str = ""
    actor: str = "analyst"
    idempotency_key: str = ""

    def fingerprint(self) -> str:
        payload = json.dumps({"tool": self.tool, "args": self.arguments},
                             ensure_ascii=False, sort_keys=True, default=str)
        return hashlib.sha256(payload.encode("utf-8")).hexdigest()[:32]


@dataclass
class ToolResult:
    status: Status
    result: Any = None
    summary: str = ""
    error_code: ErrorCode | None = None
    error_message: str = ""
    hint: str = ""
    evidence_refs: list[dict] = field(default_factory=list)
    artifacts: list[dict] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)
    quality: dict = field(default_factory=dict)
    provenance: dict = field(default_factory=dict)

    def __post_init__(self) -> None:
        # 幂等缓存走 to_dict/还原，会把枚举降级为字符串，这里统一提回枚举
        if isinstance(self.status, str):
            self.status = Status(self.status)
        if isinstance(self.error_code, str):
            self.error_code = ErrorCode(self.error_code)

    @property
    def ok(self) -> bool:
        return self.status in (Status.OK, Status.PARTIAL)

    @property
    def retryable(self) -> bool:
        return self.error_code in RETRYABLE

    def to_dict(self) -> dict:
        return {
            "status": self.status.value,
            "error_code": self.error_code.value if self.error_code else None,
            "error_message": self.error_message,
            "hint": self.hint,
            "summary": self.summary,
            "result": self.result,
            "evidence_refs": self.evidence_refs,
            "artifacts": self.artifacts,
            "warnings": self.warnings,
            "quality": self.quality,
            "provenance": self.provenance,
        }

    # 供模型阅读的紧凑视图：避免把大表塞进上下文
    def compact(self, limit: int = 2500) -> str:
        payload = self.to_dict()
        result = payload.pop("result", None)
        text = json.dumps(payload, ensure_ascii=False, default=str)
        if result is not None:
            rendered = json.dumps(result, ensure_ascii=False, default=str)
            if len(rendered) > limit:
                rendered = rendered[:limit] + f"…（已截断，共 {len(rendered)} 字符）"
            text += "\nresult: " + rendered
        return text


class Registry:
    """进程内工具注册表。MCP、CLI、ReAct 共用同一套定义，避免三份实现漂移。"""

    def __init__(self) -> None:
        self._specs: dict[str, "ToolSpec"] = {}
        self._cache_generation = 0

    def register(self, spec: "ToolSpec") -> None:
        if spec.name in self._specs:
            raise ValueError(f"工具重名：{spec.name}")
        self._specs[spec.name] = spec

    def tool(self, *, name: str, title: str, description: str, input_schema: dict,
             scopes: tuple[str, ...] = ("analyst",), read_only: bool = True,
             cacheable: bool | None = None,
             availability: Callable[[], bool] | None = None,
             unavailable_hint: str = ""):
        def decorator(func: Callable[["ToolContext", dict], ToolResult]) -> Callable:
            schema = deepcopy(input_schema)
            if schema.get("type") == "object":
                schema.setdefault("additionalProperties", False)
            self.register(ToolSpec(name=name, title=title, description=description,
                                   input_schema=schema, handler=func,
                                   scopes=scopes, read_only=read_only,
                                   cacheable=read_only if cacheable is None else cacheable,
                                   availability=availability,
                                   unavailable_hint=unavailable_hint))
            return func
        return decorator

    def configure(self, name: str, *, arg_aliases: dict | None = None,
                  normalizers: dict | None = None) -> None:
        spec = self._specs[name]
        if arg_aliases:
            object.__setattr__(spec, "arg_aliases", {**spec.arg_aliases, **arg_aliases})
        if normalizers:
            object.__setattr__(spec, "normalizers", {**spec.normalizers, **normalizers})

    def set_profiles(self, name: str, profiles: tuple[str, ...]) -> None:
        """调整工具所属的工具面（full / core），用于做"工具多少"的对照实验。"""
        spec = self._specs[name]
        object.__setattr__(spec, "profiles", profiles)

    def specs_for(self, actor: str, profile: str = "full") -> list["ToolSpec"]:
        return [s for s in self.specs()
                if (actor in s.scopes or "*" in s.scopes)
                and profile in s.profiles and s.is_available()]

    def describe_for(self, actor: str, profile: str = "full") -> list[dict]:
        return [{"name": s.name, "title": s.title, "description": s.description,
                 "input_schema": s.input_schema, "read_only": s.read_only,
                 "scopes": list(s.scopes), "profiles": list(s.profiles)}
                for s in self.specs_for(actor, profile)]

    def get(self, name: str) -> "ToolSpec | None":
        return self._specs.get(name)

    def clear_cache(self) -> None:
        """让所有上下文的工具结果缓存失效；事实包缓存不受影响。"""
        self._cache_generation += 1

    def names(self) -> list[str]:
        return sorted(self._specs)

    def specs(self) -> list["ToolSpec"]:
        return [self._specs[n] for n in self.names()]

    def describe(self) -> list[dict]:
        return [
            {"name": s.name, "title": s.title, "description": s.description,
             "input_schema": s.input_schema, "read_only": s.read_only, "scopes": list(s.scopes)}
            for s in self.specs()
        ]

    # -- 调用 ---------------------------------------------------------------
    def call(self, call: ToolCall, context: "ToolContext") -> ToolResult:
        spec = self.get(call.tool)
        started = time.time()
        provenance = {
            "tool": call.tool,
            "registry_version": context.registry_version,
            "code_commit": context.code_commit,
            "project_id": context.project_id,
            "run_id": call.run_id or context.run_id,
            "snapshot_id": call.snapshot_id or context.snapshot_id,
            "arguments_hash": call.fingerprint(),
            "actor": call.actor,
        }

        if spec is None:
            return ToolResult(status=Status.FAILED, error_code=ErrorCode.INVALID_ARGUMENT,
                              error_message=f"未注册的工具：{call.tool}",
                              hint="调用 tools/list 查看可用工具",
                              provenance=provenance)

        if not spec.is_available():
            return ToolResult(status=Status.DENIED, error_code=ErrorCode.PERMISSION_DENIED,
                              error_message=f"工具 {call.tool} 当前已停用",
                              hint=spec.unavailable_hint,
                              provenance=provenance)

        if context.profile not in spec.profiles:
            return ToolResult(status=Status.DENIED, error_code=ErrorCode.PERMISSION_DENIED,
                              error_message=f"工具 {call.tool} 不在当前工具面（{context.profile}）内",
                              hint="该工具被当前实验配置屏蔽，请用已开放的工具完成",
                              provenance=provenance)

        if call.actor not in spec.scopes and "*" not in spec.scopes:
            return ToolResult(status=Status.DENIED, error_code=ErrorCode.PERMISSION_DENIED,
                              error_message=f"角色 {call.actor} 无权调用 {call.tool}",
                              provenance=provenance)

        if context.actor and call.actor != context.actor:
            return ToolResult(status=Status.DENIED, error_code=ErrorCode.PERMISSION_DENIED,
                              error_message=(f"调用角色与绑定角色不一致："
                                             f"{call.actor} != {context.actor}"),
                              provenance=provenance)

        if context.project_root is None:
            return ToolResult(status=Status.FAILED, error_code=ErrorCode.MISSING_INPUT,
                              error_message="未绑定项目目录", provenance=provenance)

        if call.project_root:
            call_root = Path(call.project_root).expanduser().resolve()
            context_root = Path(context.project_root).expanduser().resolve()
            if call_root != context_root:
                return ToolResult(
                    status=Status.DENIED, error_code=ErrorCode.PROJECT_MISMATCH,
                    error_message=f"调用项目与绑定项目不一致：{call_root} != {context_root}",
                    provenance=provenance)

        try:
            arguments = _normalize_arguments(spec, call.arguments, context)
            _validate_arguments(spec.input_schema, arguments)

            tool_cache = context.tool_result_cache(self._cache_generation)
            cache_key = call.idempotency_key or _tool_cache_key(call, context, arguments)
            if spec.cacheable and cache_key in tool_cache:
                cached = deepcopy(tool_cache[cache_key])
                cached["provenance"] = {
                    **cached.get("provenance", {}),
                    "run_id": call.run_id or context.run_id,
                    "actor": call.actor,
                    "cache_hit": True,
                }
                return ToolResult(**cached)

            # 写工具可能改变队列、报告等外部状态；执行前让同一运行的读缓存失效。
            if not spec.read_only:
                tool_cache.clear()
            result = spec.handler(context, arguments)
        except ToolError as exc:
            result = ToolResult(status=Status.FAILED, error_code=exc.code,
                                error_message=exc.message, hint=exc.hint,
                                result=exc.details or None)
        except Exception as exc:                      # 兜底：不允许把栈抛给模型
            result = ToolResult(status=Status.FAILED, error_code=ErrorCode.TOOL_ERROR,
                                error_message=f"{type(exc).__name__}: {exc}")

        elapsed = int((time.time() - started) * 1000)
        # 项目编号与快照号在首次装载事实包后才确定，这里补齐，避免溯源信息为空
        provenance["project_id"] = context.project_id or provenance.get("project_id")
        provenance["snapshot_id"] = (call.snapshot_id or context.snapshot_id
                                     or provenance.get("snapshot_id", ""))
        result.provenance = {**provenance, **result.provenance, "duration_ms": elapsed}
        if spec.cacheable and result.ok:
            tool_cache[cache_key] = deepcopy(result.to_dict())
        return result


@dataclass
class ToolSpec:
    name: str
    title: str
    description: str
    input_schema: dict
    handler: Callable[["ToolContext", dict], ToolResult]
    scopes: tuple[str, ...]
    read_only: bool
    cacheable: bool = True
    profiles: tuple[str, ...] = ("full",)
    arg_aliases: dict = field(default_factory=dict)     # 模型常写的别名 -> 规范名
    normalizers: dict = field(default_factory=dict)     # 规范名 -> 取值归一函数
    availability: Callable[[], bool] | None = None
    unavailable_hint: str = ""

    def is_available(self) -> bool:
        return self.availability is None or bool(self.availability())


def _normalize_arguments(spec: "ToolSpec", arguments: dict, context: "ToolContext") -> dict:
    """把模型爱用的别名（code/report_path/中文分区名…）收敛到规范参数名与取值。

    宽容入口、严格校验：归一之后仍要过 JSON Schema，不会放过真正的错误。
    """
    if not isinstance(arguments, dict):
        raise ToolError(ErrorCode.INVALID_ARGUMENT, "arguments 必须是对象")
    normalized = dict(arguments)
    for alias, canonical in spec.arg_aliases.items():
        if alias in normalized:
            if canonical not in normalized:
                normalized[canonical] = normalized[alias]
            normalized.pop(alias, None)
    for key, func in spec.normalizers.items():
        if key in normalized:
            try:
                normalized[key] = func(normalized[key], context)
            except Exception:
                pass
    return normalized


def _validate_arguments(schema: dict, arguments: dict) -> None:
    """校验工具使用到的 JSON Schema 子集，不把 Python bool 当作 number。"""
    if not isinstance(arguments, dict):
        raise ToolError(ErrorCode.INVALID_ARGUMENT, "arguments 必须是对象")
    _validate_value("arguments", schema, arguments)


def _validate_value(path: str, schema: dict, value: Any) -> None:
    expected = schema.get("type")
    valid = True
    if expected == "object":
        valid = isinstance(value, dict)
    elif expected == "array":
        valid = isinstance(value, list)
    elif expected == "string":
        valid = isinstance(value, str)
    elif expected == "integer":
        valid = isinstance(value, int) and not isinstance(value, bool)
    elif expected == "number":
        valid = isinstance(value, (int, float)) and not isinstance(value, bool)
        valid = valid and math.isfinite(float(value))
    elif expected == "boolean":
        valid = isinstance(value, bool)
    elif expected == "null":
        valid = value is None
    if not valid:
        raise ToolError(ErrorCode.INVALID_ARGUMENT, f"参数 {path} 类型应为 {expected}")

    if "enum" in schema and value not in schema["enum"]:
        raise ToolError(ErrorCode.INVALID_ARGUMENT,
                        f"参数 {path} 只能取 {schema['enum']}")

    if expected == "object":
        required = schema.get("required", [])
        for key in required:
            if key not in value:
                raise ToolError(ErrorCode.INVALID_ARGUMENT, f"缺少必需参数：{key}",
                                hint=f"该工具必填参数：{', '.join(required)}")
        properties = schema.get("properties", {})
        for key, item in value.items():
            child = properties.get(key)
            if child is None:
                if schema.get("additionalProperties", True) is False:
                    raise ToolError(ErrorCode.INVALID_ARGUMENT, f"未知参数：{key}")
                continue
            _validate_value(key if path == "arguments" else f"{path}.{key}", child, item)

    if expected == "array":
        if "minItems" in schema and len(value) < schema["minItems"]:
            raise ToolError(ErrorCode.INVALID_ARGUMENT,
                            f"参数 {path} 至少需要 {schema['minItems']} 项")
        if "maxItems" in schema and len(value) > schema["maxItems"]:
            raise ToolError(ErrorCode.INVALID_ARGUMENT,
                            f"参数 {path} 最多允许 {schema['maxItems']} 项")
        item_schema = schema.get("items")
        if item_schema:
            for index, item in enumerate(value):
                _validate_value(f"{path}[{index}]", item_schema, item)

    if expected == "string":
        if "minLength" in schema and len(value) < schema["minLength"]:
            raise ToolError(ErrorCode.INVALID_ARGUMENT, f"参数 {path} 不能为空")
        if "maxLength" in schema and len(value) > schema["maxLength"]:
            raise ToolError(ErrorCode.INVALID_ARGUMENT,
                            f"参数 {path} 最长 {schema['maxLength']} 个字符")
        if schema.get("pattern") and re.search(schema["pattern"], value) is None:
            raise ToolError(ErrorCode.INVALID_ARGUMENT, f"参数 {path} 格式不正确")

    if expected in ("integer", "number"):
        if "minimum" in schema and value < schema["minimum"]:
            raise ToolError(ErrorCode.INVALID_ARGUMENT,
                            f"参数 {path} 不得小于 {schema['minimum']}")
        if "maximum" in schema and value > schema["maximum"]:
            raise ToolError(ErrorCode.INVALID_ARGUMENT,
                            f"参数 {path} 不得大于 {schema['maximum']}")
        if "exclusiveMinimum" in schema and value <= schema["exclusiveMinimum"]:
            raise ToolError(ErrorCode.INVALID_ARGUMENT,
                            f"参数 {path} 必须大于 {schema['exclusiveMinimum']}")
        if "exclusiveMaximum" in schema and value >= schema["exclusiveMaximum"]:
            raise ToolError(ErrorCode.INVALID_ARGUMENT,
                            f"参数 {path} 必须小于 {schema['exclusiveMaximum']}")


def _tool_cache_key(call: ToolCall, context: "ToolContext", arguments: dict) -> str:
    payload = {
        "tool": call.tool,
        "args": arguments,
        "project_root": str(Path(context.project_root).expanduser().resolve()),
        "run_id": call.run_id or context.run_id,
        "actor": call.actor,
        "profile": context.profile,
    }
    raw = json.dumps(payload, ensure_ascii=False, sort_keys=True, default=str)
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


@dataclass
class ToolContext:
    """一次运行的工具上下文：项目目录、缓存、角色、快照。"""
    project_root: Any
    project_id: str = ""
    run_id: str = ""
    snapshot_id: str = ""
    actor: str = "analyst"
    profile: str = "full"
    registry_version: str = __version__
    code_commit: str = "local"
    cache: dict = field(default_factory=dict)
    artifacts_dir: Any = None
    trace: list[dict] = field(default_factory=list)

    def tool_result_cache(self, generation: int) -> dict[str, dict]:
        if self.cache.get("_tool_cache_generation") != generation:
            self.cache["tool_results"] = {}
            self.cache["_tool_cache_generation"] = generation
        return self.cache.setdefault("tool_results", {})

    def pack(self):
        """惰性装载事实包，一次运行只解析一次报表。"""
        if "pack" not in self.cache:
            from ..facts import build
            pack = build(self.project_root)
            self.cache["pack"] = pack
            self.project_id = pack.ctx.project_id
            self.snapshot_id = self.snapshot_id or _snapshot_id(pack)
        return self.cache["pack"]

    def evidence(self, locators) -> list[dict]:
        return [
            {"file": loc.file, "sheet": loc.sheet, "cells": list(loc.cells),
             "sha256": loc.sha256, "note": loc.note}
            for loc in locators
        ]


def new_run_id(prefix: str = "RUN") -> str:
    return f"{prefix}_{uuid.uuid4().hex[:10]}"


def _snapshot_id(pack) -> str:
    hashes = sorted(f["sha256"] for f in pack.dataset.files)
    for system, report in sorted(getattr(pack, 'assessments', {}).items()):
        hashes += [system, report['version'], report.get('sourceSha256') or '', report.get('inputSha256') or '']
    digest = hashlib.sha256("".join(hashes).encode("utf-8")).hexdigest()[:12]
    return f"SNAP_{digest}"


REGISTRY = Registry()
