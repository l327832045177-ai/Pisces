"""MCP 协议测试：真实启动服务进程，验证 stdio 握手、工具清单与两次调用。"""
from __future__ import annotations

import json
import os
import subprocess
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SMOKE = ROOT / "tools" / "mcp_smoke.py"
sys.path.insert(0, str(ROOT / "src"))

from ecoagent.mcp_server import _serialize_payload  # noqa: E402
from ecoagent.tools import REGISTRY  # noqa: E402


class McpProtocolTest(unittest.TestCase):
    def test_stdio_handshake(self) -> None:
        self.assertTrue(SMOKE.exists(), "缺少 MCP 冒烟脚本")
        env = dict(os.environ)
        env["PYTHONPATH"] = str(ROOT / "src")
        env["PYTHONIOENCODING"] = "utf-8"
        proc = subprocess.run(
            [sys.executable, str(SMOKE)],
            capture_output=True, text=True, env=env, cwd=str(ROOT), timeout=180)
        output = (proc.stdout or "") + (proc.stderr or "")
        self.assertEqual(proc.returncode, 0, output[-2000:])
        self.assertIn("MCP 冒烟测试通过", output)
        self.assertIn("ecoagent-tools", output)
        import re
        match = re.search(r"tools: (\d+) 个", output)
        self.assertIsNotNone(match, output[-500:])
        self.assertGreaterEqual(int(match.group(1)), 18, "工具数偏少，可能漏注册")
        self.assertIn("version': '0.3.0'", output)

    def test_large_payload_remains_valid_json(self) -> None:
        payload = {
            "status": "ok", "error_code": None, "error_message": "", "hint": "",
            "summary": "大结果", "result": [{"text": "甲" * 300} for _ in range(100)],
            "evidence_refs": [], "artifacts": [], "warnings": [], "quality": {},
            "provenance": {},
        }
        text = _serialize_payload(payload, limit=5000)
        parsed = json.loads(text)
        self.assertLessEqual(len(text), 5000)
        self.assertTrue(parsed["quality"]["mcp_truncated"])
        self.assertLess(len(parsed["result"]), len(payload["result"]))

    def test_reporter_surface_excludes_analyst_tools(self) -> None:
        names = {spec.name for spec in REGISTRY.specs_for("reporter")}
        self.assertIn("report_artifacts_build_docx", names)
        self.assertNotIn("eco_evaluation_compute_indicator", names)
        self.assertNotIn("review_audit_list", names)


if __name__ == "__main__":
    unittest.main(verbosity=2)
