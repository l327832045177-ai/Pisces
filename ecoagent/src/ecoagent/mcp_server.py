"""MCP 服务（stdio 传输）。

使用官方 Python SDK（锁定 mcp==1.30.0 的 Server 低层 API），把 contract.REGISTRY 里的
工具原样暴露出去：工具名、描述、JSON Schema、权限角色与服务端注入的项目上下文一致，
不做二次包装，避免 MCP 与 CLI 出现两套行为。

启动：
    python -m ecoagent.mcp_server --project <样例根目录> [--actor analyst]
或经由 CLI：
    ecoagent mcp serve --project <样例根目录>
"""
from __future__ import annotations

import argparse
import asyncio
import copy
import json
import os
import sys
from pathlib import Path

from . import __version__

VERSION = __version__
MAX_MCP_PAYLOAD_CHARS = 200_000


def _serialize_payload(payload: dict, limit: int = MAX_MCP_PAYLOAD_CHARS) -> str:
    """在保持 JSON 完整可解析的前提下缩减过大的工具结果。"""
    data = copy.deepcopy(payload)
    text = json.dumps(data, ensure_ascii=False, default=str)
    if len(text) <= limit:
        return text

    warnings = list(data.get("warnings") or [])
    result = data.get("result")
    if isinstance(result, list):
        original_count = len(result)
        low, high = 0, original_count
        while low < high:
            middle = (low + high + 1) // 2
            candidate = copy.deepcopy(data)
            candidate["result"] = result[:middle]
            candidate["warnings"] = warnings + [
                f"结果过大，MCP 响应仅返回前 {middle}/{original_count} 项"
            ]
            if len(json.dumps(candidate, ensure_ascii=False, default=str)) <= limit:
                low = middle
            else:
                high = middle - 1
        data["result"] = result[:low]
        data["warnings"] = warnings + [
            f"结果过大，MCP 响应仅返回前 {low}/{original_count} 项"
        ]
        data["quality"] = {
            **(data.get("quality") or {}),
            "mcp_truncated": True,
            "original_items": original_count,
            "returned_items": low,
        }
    else:
        rendered = json.dumps(result, ensure_ascii=False, default=str)
        preview_limit = max(1000, min(len(rendered), limit // 2))
        data["result"] = {
            "mcp_truncated": True,
            "preview": rendered[:preview_limit],
            "original_chars": len(rendered),
        }
        data["warnings"] = warnings + ["结果过大，MCP 响应只返回结构化预览"]
        data["quality"] = {**(data.get("quality") or {}), "mcp_truncated": True}

    text = json.dumps(data, ensure_ascii=False, default=str)
    if len(text) > limit:
        data["evidence_refs"] = []
        data["artifacts"] = []
        data["summary"] = str(data.get("summary", ""))[:2000]
        text = json.dumps(data, ensure_ascii=False, default=str)
    if len(text) > limit:
        minimal = {
            "status": data.get("status", "partial"),
            "error_code": data.get("error_code"),
            "error_message": data.get("error_message", ""),
            "hint": data.get("hint", ""),
            "summary": str(data.get("summary", ""))[:1000],
            "result": None,
            "evidence_refs": [],
            "artifacts": [],
            "warnings": ["结果超过 MCP 响应上限，内容已省略；请缩小查询范围"],
            "quality": {"mcp_truncated": True},
            "provenance": data.get("provenance", {}),
        }
        text = json.dumps(minimal, ensure_ascii=False, default=str)
    return text


def bootstrap_vendor() -> Path | None:
    """把 tools/_vendor 挂进 sys.path，并登记 pywin32 的 DLL 目录。

    mcp 官方 SDK 在 Windows 上会经 stdio 模块导入 pywintypes；用 --target 安装时
    不会执行 .pth，需要手工补齐路径，否则 `import mcp` 直接失败。
    """
    repo = Path(__file__).resolve().parents[2]
    vendor = repo / "tools" / "_vendor"
    if not vendor.exists():
        return None
    for extra in (vendor, vendor / "win32", vendor / "win32" / "lib", vendor / "pythonwin"):
        if extra.exists() and str(extra) not in sys.path:
            sys.path.insert(0, str(extra))
    system32 = vendor / "pywin32_system32"
    if system32.exists() and hasattr(os, "add_dll_directory"):
        os.add_dll_directory(str(system32))
    return vendor


def _load_sdk():
    bootstrap_vendor()
    try:
        import mcp.types as types                       # noqa: F401
        from mcp.server import Server                   # noqa: F401
        from mcp.server.stdio import stdio_server        # noqa: F401
        return types, Server, stdio_server
    except Exception as exc:                             # pragma: no cover
        raise SystemExit(
            "无法加载 MCP 官方 SDK。请先安装：\n"
            '    python -m pip install --target tools/_vendor "mcp==1.30.0"\n'
            f"原始错误：{type(exc).__name__}: {exc}") from exc


def build_server(project_root: Path, actor: str = "analyst",
                 artifacts_dir: Path | None = None):
    types, Server, _ = _load_sdk()
    from .tools import REGISTRY, ToolCall, ToolContext

    context = ToolContext(project_root=project_root, actor=actor,
                          registry_version=VERSION, artifacts_dir=artifacts_dir)
    server = Server("ecoagent-tools", version=VERSION)

    @server.list_tools()
    async def list_tools():
        return [
            types.Tool(
                name=spec.name,
                description=f"{spec.title}｜{spec.description}",
                inputSchema=spec.input_schema,
                annotations=types.ToolAnnotations(
                    title=spec.title,
                    readOnlyHint=spec.read_only,
                    idempotentHint=spec.read_only,
                ),
            )
            for spec in REGISTRY.specs_for(actor, context.profile)
        ]

    @server.call_tool()
    async def call_tool(name: str, arguments: dict | None):
        call = ToolCall(tool=name, arguments=arguments or {},
                        project_root=str(project_root), actor=actor)
        result = REGISTRY.call(call, context)
        payload = _serialize_payload(result.to_dict())
        return [types.TextContent(type="text", text=payload)]

    return server


async def _serve(project_root: Path, actor: str, artifacts_dir: Path | None) -> None:
    _, _, stdio_server = _load_sdk()
    server = build_server(project_root, actor, artifacts_dir)
    async with stdio_server() as (read_stream, write_stream):
        await server.run(read_stream, write_stream, server.create_initialization_options())


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="ecoagent-mcp", description="生态系统评估 MCP 服务")
    parser.add_argument("--project", required=True, help="样例根目录（含 01_项目输入）")
    parser.add_argument("--actor", default="analyst", help="角色：analyst / reporter")
    parser.add_argument("--artifacts", default="", help="产物目录")
    args = parser.parse_args(argv)

    project_root = Path(args.project).expanduser().resolve()
    if not (project_root / "01_项目输入").exists():
        raise SystemExit(f"不是样例根目录（缺 01_项目输入）：{project_root}")
    artifacts = Path(args.artifacts).resolve() if args.artifacts else None
    # Initialize native numerical/Excel libraries before AnyIO starts its stdio
    # worker threads. Lazy NumPy DLL initialization during the first tool call
    # can hang on Windows, even though the same evaluation works synchronously.
    from . import facts  # noqa: F401
    asyncio.run(_serve(project_root, args.actor, artifacts))
    return 0


if __name__ == "__main__":
    sys.exit(main())
