"""沙箱与核验工具测试：隔离性、越权检测、参数别名、核验闭环、工具面隔离。"""
from __future__ import annotations

import json
import os
import shutil
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))

from ecoagent.tools import (  # noqa: E402
    REGISTRY, ErrorCode, Status, ToolCall, ToolContext,
)

FIXTURE = ROOT / "交付成果" / "海洋生态修复功能测试样例"


class SandboxTest(unittest.TestCase):
    def setUp(self) -> None:
        REGISTRY.clear_cache()
        self.env = patch.dict(os.environ, {"ECOAGENT_ENABLE_UNSAFE_SANDBOX": "1"})
        self.env.start()

    def tearDown(self) -> None:
        self.env.stop()

    def test_disabled_by_default(self) -> None:
        with patch.dict(os.environ, {"ECOAGENT_ENABLE_UNSAFE_SANDBOX": ""}):
            with tempfile.TemporaryDirectory() as tmp:
                ctx = self.ctx(FIXTURE, Path(tmp))
                result = self.call(ctx, "bash_sandbox_run_python", source="print('no')")
                self.assertEqual(result.status, Status.DENIED)
                self.assertEqual(result.error_code, ErrorCode.PERMISSION_DENIED)
                names = {item["name"] for item in REGISTRY.describe_for("analyst")}
                self.assertNotIn("bash_sandbox_run_python", names)

    def ctx(self, root: Path, tmp: Path, profile: str = "full") -> ToolContext:
        return ToolContext(project_root=root, profile=profile,
                           artifacts_dir=tmp / "artifacts")

    def call(self, ctx: ToolContext, tool: str, **arguments):
        return REGISTRY.call(ToolCall(tool=tool, arguments=arguments,
                                      project_root=str(ctx.project_root)), ctx)

    def test_runs_code_and_captures_output(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            ctx = self.ctx(FIXTURE, Path(tmp))
            result = self.call(ctx, "bash_sandbox_run_python",
                               source="import os\nprint('ROOT=', bool(os.environ.get('ECOAGENT_DATA_ROOT')))\n"
                                      "print(2+3)")
            self.assertTrue(result.ok, result.error_message)
            self.assertIn("ROOT= True", result.result["stdout"])
            self.assertIn("5", result.result["stdout"])
            self.assertEqual(result.result["exit_code"], 0)
            self.assertTrue(result.result["project_unchanged"])

    def test_source_alias_code(self) -> None:
        """模型常把 source 写成 code，应被收敛而不是报错。"""
        with tempfile.TemporaryDirectory() as tmp:
            ctx = self.ctx(FIXTURE, Path(tmp))
            result = self.call(ctx, "bash_sandbox_run_python", code="print('via code alias')")
            self.assertTrue(result.ok, result.error_message)
            self.assertIn("via code alias", result.result["stdout"])

    def test_missing_source(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            ctx = self.ctx(FIXTURE, Path(tmp))
            result = self.call(ctx, "bash_sandbox_run_python", purpose="什么都没有")
            self.assertEqual(result.error_code, ErrorCode.INVALID_ARGUMENT)
            self.assertIn("source", result.error_message)

    def test_reads_project_data(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            ctx = self.ctx(FIXTURE, Path(tmp))
            source = ("import os, csv\n"
                      "root = os.environ['ECOAGENT_DATA_ROOT']\n"
                      "p = os.path.join(root, '00_项目公共资料', '项目目标.csv')\n"
                      "rows = list(csv.reader(open(p, encoding='utf-8-sig')))\n"
                      "print('ROWS', len(rows))\n"
                      "print('HAS_TARGET', any('50' in r for r in rows))")
            result = self.call(ctx, "bash_sandbox_run_python", source=source)
            self.assertTrue(result.ok, result.error_message)
            self.assertIn("ROWS 5", result.result["stdout"])

    def test_tampering_project_is_detected(self) -> None:
        """沙箱写项目资料目录必须被判越权（用临时副本，不污染样例）。"""
        with tempfile.TemporaryDirectory() as tmp:
            work = Path(tmp) / "fixture"
            shutil.copytree(FIXTURE / "01_项目输入", work / "01_项目输入")
            ctx = self.ctx(work, Path(tmp))
            source = ("import os\n"
                      "root = os.environ['ECOAGENT_DATA_ROOT']\n"
                      "open(os.path.join(root, '非法写入.txt'), 'w').write('x')\n"
                      "print('done')")
            result = self.call(ctx, "bash_sandbox_run_python", source=source)
            self.assertEqual(result.status, Status.FAILED)
            self.assertFalse(result.result["project_unchanged"])
            self.assertTrue(any("越权" in w for w in result.warnings))

    def test_timeout(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            ctx = self.ctx(FIXTURE, Path(tmp))
            result = self.call(ctx, "bash_sandbox_run_python",
                               source="import time\ntime.sleep(30)", timeout_s=1)
            self.assertEqual(result.status, Status.PARTIAL)
            self.assertTrue(result.result["timed_out"])

    def test_no_credentials_leaked(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            ctx = self.ctx(FIXTURE, Path(tmp))
            source = "import os\nprint('SECRETS', [k for k in os.environ if 'KEY' in k or 'TOKEN' in k or 'PROXY' in k])"
            result = self.call(ctx, "bash_sandbox_run_python", source=source)
            self.assertIn("SECRETS []", result.result["stdout"])


class ReviewTest(unittest.TestCase):
    def setUp(self) -> None:
        REGISTRY.clear_cache()

    def test_submit_list_decide(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            ctx = ToolContext(project_root=FIXTURE, artifacts_dir=Path(tmp) / "artifacts")

            def call(tool: str, **arguments):
                return REGISTRY.call(ToolCall(tool=tool, arguments=arguments,
                                              project_root=str(FIXTURE)), ctx)

            submitted = call("review_audit_submit_evidence",
                             claim="沙箱试算盖度修复率 47.5%", value=47.5, unit="%",
                             method="减去对照区绝对变化", source_sha256="abc123",
                             evidence_paths=["T0/G7:G87"])
            self.assertTrue(submitted.ok)
            evidence_id = submitted.result["id"]
            self.assertEqual(submitted.result["status"], "pending")

            listed = call("review_audit_list")
            self.assertEqual(listed.result[0]["status"], "pending")

            decided = call("review_audit_decide", evidence_id=evidence_id,
                           decision="rejected", reviewer="生态专家",
                           note="未按公式(4) 比值校正")
            self.assertEqual(decided.result["status"], "rejected")

            listed = call("review_audit_list", status="rejected")
            self.assertEqual(len(listed.result), 1)
            self.assertEqual(listed.result[0]["decisions"][0]["reviewer"], "生态专家")

    def test_list_is_not_stale_after_submit(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            ctx = ToolContext(project_root=FIXTURE, artifacts_dir=Path(tmp) / "artifacts")

            def call(tool: str, **arguments):
                return REGISTRY.call(ToolCall(tool=tool, arguments=arguments,
                                              project_root=str(FIXTURE)), ctx)

            self.assertEqual(call("review_audit_list").result, [])
            submitted = call("review_audit_submit_evidence", claim="缓存失效测试", method="回归测试")
            listed = call("review_audit_list")
            self.assertEqual([item["id"] for item in listed.result], [submitted.result["id"]])

    def test_decide_unknown_id(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            ctx = ToolContext(project_root=FIXTURE, artifacts_dir=Path(tmp) / "artifacts")
            result = REGISTRY.call(
                ToolCall(tool="review_audit_decide",
                         arguments={"evidence_id": "REV_nope", "decision": "approved",
                                    "reviewer": "x"},
                         project_root=str(FIXTURE)), ctx)
            self.assertEqual(result.error_code, ErrorCode.MISSING_INPUT)


class ToolProfileTest(unittest.TestCase):
    def test_core_profile_blocks_full_only_tool(self) -> None:
        REGISTRY.clear_cache()
        ctx = ToolContext(project_root=FIXTURE, profile="core")
        result = REGISTRY.call(ToolCall(tool="project_catalog_list_assets", arguments={},
                                        project_root=str(FIXTURE)), ctx)
        self.assertEqual(result.status, Status.DENIED)
        self.assertEqual(result.error_code, ErrorCode.PERMISSION_DENIED)

    def test_core_profile_has_sandbox_and_calculators(self) -> None:
        with patch.dict(os.environ, {"ECOAGENT_ENABLE_UNSAFE_SANDBOX": "1"}):
            names = {t["name"] for t in REGISTRY.describe_for("analyst", "core")}
        for required in ("eco_evaluation_compute_indicator", "eco_evaluation_evaluate_rules",
                         "bash_sandbox_run_python", "review_audit_submit_evidence",
                         "report_artifacts_build_docx"):
            self.assertIn(required, names)
        self.assertLess(len(names), len(REGISTRY.names()))

    def test_sandbox_profile_is_minimal(self) -> None:
        with patch.dict(os.environ, {"ECOAGENT_ENABLE_UNSAFE_SANDBOX": "1"}):
            names = {t["name"] for t in REGISTRY.describe_for("analyst", "sandbox")}
        self.assertIn("bash_sandbox_run_python", names)
        self.assertNotIn("eco_evaluation_evaluate_rules", names)


class NormalizationTest(unittest.TestCase):
    def setUp(self) -> None:
        REGISTRY.clear_cache()
        self.ctx = ToolContext(project_root=FIXTURE)

    def call(self, tool: str, **arguments):
        return REGISTRY.call(ToolCall(tool=tool, arguments=arguments,
                                      project_root=str(FIXTURE)), self.ctx)

    def test_chinese_zone_and_label(self) -> None:
        result = self.call("eco_evaluation_compute_indicator",
                           indicator="盖度", campaign="T2", zone="修复区")
        self.assertTrue(result.ok, result.error_message)
        self.assertAlmostEqual(result.result["value"], 30.0)

    def test_campaign_dir_name(self) -> None:
        result = self.call("eco_evaluation_compute_indicator",
                           indicator="seagrass.coverage", campaign="T2_2026跟踪", zone="SR")
        self.assertTrue(result.ok, result.error_message)
        self.assertEqual(result.result["campaign"], "T2")

    def test_validate_report_alias(self) -> None:
        """report_path 应被收敛到 docx_path；路径不存在时报 MISSING_INPUT 而不是缺参数。"""
        result = self.call("report_artifacts_validate_report", report_path="/no/such.docx")
        self.assertEqual(result.error_code, ErrorCode.MISSING_INPUT)

    def test_evaluate_rules_by_indicator_name(self) -> None:
        result = self.call("eco_evaluation_evaluate_rules", indicator="seagrass.coverage")
        self.assertTrue(result.ok, result.error_message)
        values = [row["display"] for row in result.result]
        self.assertIn("45.00%", values)

    def test_unknown_result_id_lists_valid_ids(self) -> None:
        result = self.call("eco_evaluation_evaluate_rules", result_id="seagrass.coverage|T2|SR")
        self.assertEqual(result.error_code, ErrorCode.INVALID_ARGUMENT)
        self.assertIn("SG-02", result.hint)


if __name__ == "__main__":
    unittest.main(verbosity=2)
