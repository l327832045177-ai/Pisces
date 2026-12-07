"""工具子包：契约、注册表与实现。

调用方（MCP 服务、CLI、ReAct 运行时）都通过 contract.REGISTRY 取工具定义，
保证三处入口的 Schema、权限与返回结构完全一致。
"""
from .contract import (  # noqa: F401
    REGISTRY,
    ErrorCode,
    Status,
    ToolCall,
    ToolContext,
    ToolError,
    ToolResult,
    ToolSpec,
    new_run_id,
)
from . import sandbox as _sandbox  # noqa: F401  注册 bash_sandbox / review_audit（先于 handlers）
from . import handlers  # noqa: F401  注册评估类工具
from . import ecosystems  # noqa: F401  注册六类独立评价工具
from .handlers import CORE_TOOLS as _CORE_TOOLS

for _name in _CORE_TOOLS:
    if REGISTRY.get(_name) is not None:
        REGISTRY.set_profiles(_name, ("full", "core"))

# 第三档工具面：只给沙箱与核验登记，用于检验"让模型自己写代码算"这条路
SANDBOX_TOOLS = (
    "project_catalog_get_project",
    "bash_sandbox_run_python",
    "review_audit_submit_evidence",
    "review_audit_list",
)
for _name in SANDBOX_TOOLS:
    _spec = REGISTRY.get(_name)
    if _spec is not None:
        REGISTRY.set_profiles(_name, tuple(sorted(set(_spec.profiles) | {"sandbox"})))

__all__ = [
    "REGISTRY", "ErrorCode", "Status", "ToolCall", "ToolContext",
    "ToolError", "ToolResult", "ToolSpec", "new_run_id",
    "sandbox",
]
