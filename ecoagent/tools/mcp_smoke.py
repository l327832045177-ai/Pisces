"""MCP stdio 冒烟测试：真实启动服务进程，走 JSON-RPC 握手 → tools/list → tools/call。

用裸 JSON-RPC 而不是 SDK 客户端，是为了验证「协议层真的通」，而不是自己调自己。

用法：
    python tools/mcp_smoke.py <样例根目录>
退出码 0 表示握手与两次调用均正常。
"""
from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PROTOCOL = "2024-11-05"


def encode(payload: dict) -> bytes:
    return (json.dumps(payload, ensure_ascii=False) + "\n").encode("utf-8")


def main(argv: list[str]) -> int:
    project = Path(argv[1] if len(argv) > 1 else
                   ROOT / "交付成果" / "海洋生态修复功能测试样例").resolve()
    env = dict(os.environ)
    env["PYTHONPATH"] = str(ROOT / "src")
    env["PYTHONIOENCODING"] = "utf-8"
    env.pop("ECOAGENT_ENABLE_UNSAFE_SANDBOX", None)

    process = subprocess.Popen(
        [sys.executable, "-m", "ecoagent.mcp_server", "--project", str(project)],
        stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=env)

    requests = [
        {"jsonrpc": "2.0", "id": 1, "method": "initialize",
         "params": {"protocolVersion": PROTOCOL, "capabilities": {},
                    "clientInfo": {"name": "mcp-smoke", "version": "1.0"}}},
        {"jsonrpc": "2.0", "method": "notifications/initialized"},
        {"jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {}},
        {"jsonrpc": "2.0", "id": 3, "method": "tools/call",
         "params": {"name": "project_catalog_get_project", "arguments": {}}},
        {"jsonrpc": "2.0", "id": 4, "method": "tools/call",
         "params": {"name": "eco_evaluation_evaluate_rules",
                    "arguments": {"result_id": "SG-03"}}},
    ]

    try:
        for payload in requests:
            (process.stdin or sys.stdout).write(encode(payload))
        process.stdin.flush()

        seen: dict[int, dict] = {}
        for line in process.stdout:                     # type: ignore[union-attr]
            text = line.decode("utf-8").strip()
            if not text:
                continue
            message = json.loads(text)
            if "id" in message:
                seen[message["id"]] = message
            if len(seen) >= 4:
                break
    finally:
        process.stdin.close()                           # type: ignore[union-attr]
        process.terminate()
        try:
            process.wait(timeout=10)
        except subprocess.TimeoutExpired:
            process.kill()

    errors = []
    init = seen.get(1, {})
    if init.get("result", {}).get("serverInfo", {}).get("name") != "ecoagent-tools":
        errors.append(f"握手异常：{json.dumps(init, ensure_ascii=False)[:200]}")

    tools = seen.get(2, {}).get("result", {}).get("tools", [])
    if len(tools) < 10:
        errors.append(f"tools/list 只返回 {len(tools)} 个工具")
    names = {t["name"] for t in tools}
    for required in ("eco_evaluation_compute_indicator", "report_artifacts_build_docx"):
        if required not in names:
            errors.append(f"缺少工具 {required}")
    if "bash_sandbox_run_python" in names:
        errors.append("危险 Python 执行器不应在默认配置下暴露")

    project_call = seen.get(3, {}).get("result", {})
    content = project_call.get("content", [])
    if not content:
        errors.append("project_catalog_get_project 无返回内容")
    else:
        payload = json.loads(content[0]["text"])
        if payload.get("status") != "ok":
            errors.append(f"project 调用状态异常：{payload.get('status')}")

    grade_call = seen.get(4, {}).get("result", {})
    if grade_call.get("content"):
        payload = json.loads(grade_call["content"][0]["text"])
        if "Ⅳ 差" not in payload.get("summary", ""):
            errors.append(f"判级结果不符：{payload.get('summary')}")

    print(f"server: {init.get('result', {}).get('serverInfo')}")
    print(f"protocol: {init.get('result', {}).get('protocolVersion')}")
    print(f"tools: {len(tools)} 个")
    print(f"project: {json.loads(content[0]['text'])['summary'] if content else '—'}")
    if errors:
        print("\n失败项：")
        for item in errors:
            print(f"  - {item}")
        return 1
    print("\nMCP 冒烟测试通过")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
