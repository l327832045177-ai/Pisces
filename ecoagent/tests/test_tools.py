"""工具层测试：契约、权限、幂等、错误码，以及关键工具的数值正确性。"""
from __future__ import annotations

import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))

from ecoagent.tools import (  # noqa: E402
    REGISTRY, ErrorCode, Status, ToolCall, ToolContext, ToolError,
)

FIXTURE = ROOT / "交付成果" / "海洋生态修复功能测试样例"


class ContractTest(unittest.TestCase):
    def setUp(self) -> None:
        REGISTRY.clear_cache()
        self.ctx = ToolContext(project_root=FIXTURE)

    def call(self, tool: str, **arguments):
        return REGISTRY.call(ToolCall(tool=tool, arguments=arguments,
                                      project_root=str(FIXTURE)), self.ctx)

    def test_registry_shape(self) -> None:
        names = REGISTRY.names()
        self.assertGreaterEqual(len(names), 16)
        for required in ("project_catalog_get_project", "survey_data_validate_dataset",
                         "eco_evaluation_compute_indicator", "eco_evaluation_evaluate_rules",
                         "eco_evaluation_test_sensitivity", "geo_image_measure_change",
                         "report_artifacts_build_docx", "report_artifacts_validate_report",
                         "standards_knowledge_search_clauses"):
            self.assertIn(required, names)
        for spec in REGISTRY.specs():
            self.assertEqual(spec.input_schema.get("type"), "object")
            self.assertTrue(spec.description)
            self.assertTrue(spec.title)

    def test_unknown_tool(self) -> None:
        result = self.call("does_not_exist")
        self.assertEqual(result.status, Status.FAILED)
        self.assertEqual(result.error_code, ErrorCode.INVALID_ARGUMENT)

    def test_missing_required_argument(self) -> None:
        result = self.call("eco_evaluation_compute_indicator", indicator="seagrass.coverage")
        self.assertEqual(result.error_code, ErrorCode.INVALID_ARGUMENT)
        self.assertIn("campaign", result.error_message)

    def test_enum_validation(self) -> None:
        result = self.call("eco_evaluation_compute_indicator",
                           indicator="seagrass.coverage", campaign="T2", zone="XX")
        self.assertEqual(result.error_code, ErrorCode.INVALID_ARGUMENT)

    def test_unknown_argument_is_rejected(self) -> None:
        result = self.call("project_catalog_get_project", unexpected="value")
        self.assertEqual(result.error_code, ErrorCode.INVALID_ARGUMENT)
        self.assertIn("未知参数", result.error_message)

    def test_boolean_is_not_an_integer(self) -> None:
        result = self.call("geo_image_measure_change", class_value=True)
        self.assertEqual(result.error_code, ErrorCode.INVALID_ARGUMENT)

    def test_project_mismatch_is_denied(self) -> None:
        result = REGISTRY.call(
            ToolCall(tool="project_catalog_get_project", arguments={},
                     project_root=str(FIXTURE.parent)), self.ctx)
        self.assertEqual(result.status, Status.DENIED)
        self.assertEqual(result.error_code, ErrorCode.PROJECT_MISMATCH)

    def test_permission_denied(self) -> None:
        guest = ToolContext(project_root=FIXTURE, actor="guest")
        result = REGISTRY.call(ToolCall(tool="project_catalog_get_project", arguments={},
                                        project_root=str(FIXTURE), actor="guest"), guest)
        self.assertEqual(result.status, Status.DENIED)
        self.assertEqual(result.error_code, ErrorCode.PERMISSION_DENIED)

    def test_context_actor_cannot_be_escalated(self) -> None:
        reporter = ToolContext(project_root=FIXTURE, actor="reporter")
        result = REGISTRY.call(
            ToolCall(tool="report_artifacts_validate_report",
                     arguments={"docx_path": "missing.docx"},
                     project_root=str(FIXTURE), actor="analyst"), reporter)
        self.assertEqual(result.status, Status.DENIED)
        self.assertEqual(result.error_code, ErrorCode.PERMISSION_DENIED)
        self.assertIn("绑定角色", result.error_message)

    def test_idempotency_cache(self) -> None:
        first = self.call("project_catalog_get_targets")
        second = self.call("project_catalog_get_targets")
        self.assertTrue(first.ok and second.ok)
        self.assertFalse(first.provenance.get("cache_hit", False))
        self.assertTrue(second.provenance.get("cache_hit", False))

    def test_cache_is_scoped_to_context(self) -> None:
        first_ctx = ToolContext(project_root=FIXTURE, run_id="RUN_A")
        second_ctx = ToolContext(project_root=FIXTURE, run_id="RUN_B")
        first = REGISTRY.call(
            ToolCall(tool="project_catalog_get_targets", arguments={},
                     project_root=str(FIXTURE), run_id="RUN_A"), first_ctx)
        second = REGISTRY.call(
            ToolCall(tool="project_catalog_get_targets", arguments={},
                     project_root=str(FIXTURE), run_id="RUN_B"), second_ctx)
        self.assertTrue(first.ok and second.ok)
        self.assertFalse(second.provenance.get("cache_hit", False))
        self.assertEqual(second.provenance["run_id"], "RUN_B")

    def test_report_path_traversal_is_rejected(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            ctx = ToolContext(project_root=FIXTURE, artifacts_dir=Path(tmp) / "artifacts")
            result = REGISTRY.call(
                ToolCall(tool="report_artifacts_build_docx",
                         arguments={"file_name": "../escape.docx"},
                         project_root=str(FIXTURE)), ctx)
            self.assertEqual(result.error_code, ErrorCode.INVALID_ARGUMENT)
            self.assertFalse((Path(tmp) / "escape.docx").exists())

    def test_provenance_fields(self) -> None:
        result = self.call("project_catalog_get_project")
        for key in ("tool", "registry_version", "project_id", "snapshot_id",
                    "arguments_hash", "actor", "duration_ms"):
            self.assertIn(key, result.provenance)
        self.assertTrue(result.provenance["snapshot_id"].startswith("SNAP_"))
        self.assertEqual(result.provenance["registry_version"], "0.3.0")


class IndicatorToolTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.ctx = ToolContext(project_root=FIXTURE)

    def call(self, tool: str, **arguments):
        return REGISTRY.call(ToolCall(tool=tool, arguments=arguments,
                                      project_root=str(FIXTURE)), self.ctx)

    def test_compute_indicator_matches_golden(self) -> None:
        result = self.call("eco_evaluation_compute_indicator",
                           indicator="seagrass.coverage", campaign="T2", zone="SR")
        self.assertTrue(result.ok)
        self.assertAlmostEqual(result.result["value"], 30.0)
        self.assertEqual(result.result["n_station"], 9)
        self.assertEqual(result.result["n_obs"], 27)
        self.assertTrue(result.evidence_refs)
        self.assertIn("G", "".join(result.evidence_refs[0]["cells"][0]))

    def test_compute_indicator_reports_missing(self) -> None:
        result = self.call("eco_evaluation_compute_indicator",
                           indicator="seagrass.coverage", campaign="T9", zone="SR")
        self.assertEqual(result.status, Status.FAILED)
        self.assertEqual(result.error_code, ErrorCode.MISSING_INPUT)

    def test_evaluate_rules_grade(self) -> None:
        result = self.call("eco_evaluation_evaluate_rules", result_id="SG-03")
        self.assertTrue(result.ok)
        self.assertEqual(result.result["grade"], "Ⅳ 差")
        self.assertAlmostEqual(result.result["value"], 45.0)
        self.assertIn("公式(4)", result.result["clause"])
        self.assertTrue(result.result.get("open_questions"), "应带出待澄清事项")

    def test_evaluate_refused_result_is_blocked(self) -> None:
        result = self.call("eco_evaluation_evaluate_rules", result_id="CP-01")
        self.assertEqual(result.status, Status.FAILED)
        self.assertEqual(result.error_code, ErrorCode.RULE_NOT_APPROVED)
        self.assertIn("不能判级", result.error_message)

    def test_sensitivity_marks_unstable(self) -> None:
        result = self.call("eco_evaluation_test_sensitivity", result_id="SG-03")
        self.assertTrue(result.ok)
        self.assertTrue(result.result["scenarios"])
        self.assertIn("base_grade", result.result)


class SurveyAndImageTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.ctx = ToolContext(project_root=FIXTURE)

    def call(self, tool: str, **arguments):
        return REGISTRY.call(ToolCall(tool=tool, arguments=arguments,
                                      project_root=str(FIXTURE)), self.ctx)

    def test_validate_dataset(self) -> None:
        result = self.call("survey_data_validate_dataset")
        self.assertTrue(result.ok)
        self.assertEqual(result.quality["error"], 0)
        self.assertEqual(len(result.result), 4)

    def test_parse_table_rejects_unknown_file(self) -> None:
        result = self.call("survey_data_parse_table", file="../../secret.xlsx")
        self.assertEqual(result.error_code, ErrorCode.INVALID_ARGUMENT)
        self.assertIn("不在资料清单内", result.error_message)

    def test_parse_table_ok(self) -> None:
        assets = self.call("project_catalog_list_assets", standard_id=186)
        path = assets.result[0]["file"]
        result = self.call("survey_data_parse_table", file=path)
        self.assertTrue(result.ok)
        self.assertEqual(result.result["standard_id"], 186)
        self.assertGreater(result.result["observations"], 0)

    def test_measure_change_matches_tables(self) -> None:
        result = self.call("geo_image_measure_change")
        self.assertTrue(result.ok)
        self.assertAlmostEqual(result.result["first"], 0.4, places=6)
        self.assertAlmostEqual(result.result["last"], 1.1, places=6)
        self.assertAlmostEqual(result.result["delta"], 0.7, places=6)
        self.assertTrue(result.warnings, "非地理参考栅格应给出警告")

    def test_match_campaigns(self) -> None:
        result = self.call("survey_data_match_campaigns", indicator="seagrass.coverage")
        self.assertTrue(result.result["passed"])
        self.assertTrue(result.result["checks"])


class StandardsTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.ctx = ToolContext(project_root=FIXTURE)

    def call(self, tool: str, **arguments):
        return REGISTRY.call(ToolCall(tool=tool, arguments=arguments,
                                      project_root=str(FIXTURE)), self.ctx)

    def test_search_finds_clause(self) -> None:
        result = self.call("standards_knowledge_search_clauses", query="修复率 对照区", limit=3)
        self.assertTrue(result.ok)
        self.assertTrue(result.result)
        self.assertGreater(result.result[0]["page"], 0)
        self.assertTrue(result.result[0]["snippet"])

    def test_read_page(self) -> None:
        result = self.call("standards_knowledge_read_source",
                           document="海草床", page=15)
        self.assertTrue(result.ok)
        self.assertIn("修复率", result.result["text"])

    def test_search_no_hit(self) -> None:
        result = self.call("standards_knowledge_search_clauses", query="完全不存在的术语xyz")
        self.assertEqual(result.error_code, ErrorCode.MISSING_INPUT)


if __name__ == "__main__":
    unittest.main(verbosity=2)
