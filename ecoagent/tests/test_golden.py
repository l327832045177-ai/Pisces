"""金标准测试。

期望值来自测试样例自带的《测试用例与预期结果.csv》（F01～F12、X01～X03），
不另行推算；公式与边界的期望值来自标准原文。

运行：
    python -m unittest discover -s tests -v
"""
from __future__ import annotations

import shutil
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))

from ecoagent import facts, rules                       # noqa: E402
from ecoagent.facts import build                         # noqa: E402
from ecoagent.ingest import ingest                       # noqa: E402
from ecoagent.project import load_project                # noqa: E402
from ecoagent.qc import run_checks, summarize            # noqa: E402

FIXTURE = ROOT / "交付成果" / "海洋生态修复功能测试样例"


def copy_fixture(dst: Path) -> Path:
    shutil.copytree(FIXTURE / "01_项目输入", dst / "01_项目输入")
    return dst


class GoldenTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.pack = build(FIXTURE)

    # ---------------- 数值 ----------------
    def test_F01_baseline(self) -> None:
        self.assertAlmostEqual(self.pack.value("seagrass.coverage", "T0", "SR"), 10.0, places=6)
        self.assertAlmostEqual(self.pack.value("seagrass.coverage", "T0", "SF"), 48.0, places=6)
        area = self.pack.results["MG-01"].inputs["分期"]
        self.assertAlmostEqual(area["T0"], 0.4, places=6)

    def test_F02_phase_one(self) -> None:
        self.assertAlmostEqual(self.pack.value("seagrass.coverage", "T1", "SR"), 22.0, places=6)
        self.assertAlmostEqual(self.pack.results["MG-04"].value, 447 / 580 * 100, places=6)
        inputs = self.pack.results["MG-09"].inputs
        self.assertAlmostEqual(inputs["南片（M04-M06）"], 67.50, places=6)
        self.assertAlmostEqual(inputs["北片（M01-M03）"], 86.00, places=6)

    def test_F03_effect_and_source(self) -> None:
        series = [self.pack.value("seagrass.coverage", c, "SR") for c in ("T0", "T1", "T2")]
        self.assertEqual([round(v, 6) for v in series], [10.0, 22.0, 30.0])
        control = [self.pack.value("seagrass.coverage", c, "SC") for c in ("T0", "T1", "T2")]
        self.assertEqual([round(v, 6) for v in control], [5.0, 5.0, 6.0])
        self.assertAlmostEqual(self.pack.results["SG-02"].value, 60.0, places=6)   # 30/50
        self.assertAlmostEqual(self.pack.results["SG-03"].value, 45.0, places=6)   # 公式(4)
        self.assertEqual(self.pack.results["SG-02"].grade, "Ⅲ 合格")
        self.assertEqual(self.pack.results["SG-03"].grade, "Ⅳ 差")

    def test_F04_area_consistency(self) -> None:
        area = self.pack.results["MG-01"].inputs["分期"]
        self.assertEqual({k: round(v, 6) for k, v in area.items()},
                         {"T0": 0.4, "T1": 0.8, "T2": 1.1})
        image = self.pack.results["IM-01"].inputs["各期影像面积_hm2"]
        self.assertEqual({k: round(v, 6) for k, v in image.items()},
                         {"T0": 0.4, "T1": 0.8, "T2": 1.1})
        self.assertEqual(self.pack.results["IM-01"].status.value, "OK")

    def test_F05_summary_report(self) -> None:
        self.assertAlmostEqual(self.pack.results["MG-05"].value, 420 / 580 * 100, places=6)
        self.assertAlmostEqual(self.pack.results["MG-08"].value, 80.0, places=6)

    def test_F11_hydro_table(self) -> None:
        def pick(indicator: str) -> float:
            for obs in self.pack.dataset.observations:
                if (obs.campaign == "T0" and obs.station == "M01"
                        and obs.date == "2024-06-18" and obs.indicator == indicator):
                    return obs.value
            raise AssertionError(f"缺少观测 {indicator}")

        self.assertAlmostEqual(pick("water.temperature"), 27.0, places=6)
        self.assertAlmostEqual(pick("water.transparency"), 0.60, places=6)

    def test_F07_benthos_units(self) -> None:
        wanted = {"benthos.count": 6.0, "benthos.density": 60.0, "benthos.biomass": 84.0}
        found: dict[str, float] = {}
        for obs in self.pack.dataset.observations:
            if (obs.campaign == "T0" and obs.station == "SR11"
                    and obs.date == "2024-06-18" and obs.indicator in wanted):
                found[obs.indicator] = obs.value
        self.assertEqual(found, wanted)

    def test_F08_species_rows_not_double_counted(self) -> None:
        """同一站位的多行物种记录，样方级字段只计一次。"""
        totals = [o for o in self.pack.dataset.observations
                  if o.campaign == "T0" and o.station == "M01"
                  and o.date == "2024-06-18" and o.indicator == "mangrove.total_density"]
        self.assertEqual(len(totals), 1, "总密度在物种分行中被重复计次")
        self.assertAlmostEqual(totals[0].value, 5000.0)

        counts = [o for o in self.pack.dataset.observations
                  if o.campaign == "T0" and o.station == "M01"
                  and o.date == "2024-06-18" and o.indicator == "mangrove.count"]
        self.assertEqual(sorted(o.value for o in counts), [2.0, 3.0])
        self.assertEqual(sum(o.value for o in counts), 5.0)

    # ---------------- 拒绝与状态 ----------------
    def test_F06_censored_not_zero(self) -> None:
        censored = [o for o in self.pack.dataset.observations if o.is_censored]
        self.assertEqual(len(censored), 1)
        obs = censored[0]
        self.assertIsNone(obs.value)
        self.assertEqual(obs.raw_text, "<0.002")
        self.assertAlmostEqual(obs.detection_limit, 0.002)
        self.assertEqual((obs.campaign, obs.station, obs.locator.cells), ("T2", "M04", ("Q9",)))

    def test_F10_unlocated_image_rejected(self) -> None:
        """无定位浏览图不得参与面积核算。"""
        for raster in self.pack.rasters:
            self.assertTrue(raster.quantifiable, f"{raster.file} 不应被当作可核算栅格")
            self.assertNotIn(".jpg", raster.file.lower())

    def test_F12_composite_refused(self) -> None:
        result = self.pack.results["CP-01"]
        self.assertEqual(result.status.value, "REFUSED")
        self.assertIsNone(result.value)
        self.assertIn("社会满意度", result.reason)

    def test_refusals_explained(self) -> None:
        self.assertEqual(self.pack.results["SG-04"].status.value, "REFUSED")  # 无目标值
        self.assertEqual(self.pack.results["SG-05"].status.value, "REFUSED")  # 缺两项指标
        self.assertEqual(len(self.pack.gaps), 7)

    # ---------------- 判级边界 ----------------
    def test_mangrove_boundaries(self) -> None:
        cases = [(90.0, "基本实现"), (90.1, "实现"), (70.0, "基本实现"), (69.9, "未实现")]
        for score, expected in cases:
            self.assertEqual(rules.grade_target_attainment(score, "正向")[0], expected, score)
        cases = [(109.9, "实现"), (110.0, "基本实现"), (130.0, "基本实现"), (130.1, "未实现")]
        for score, expected in cases:
            self.assertEqual(rules.grade_target_attainment(score, "负向")[0], expected, score)

    def test_seagrass_boundaries(self) -> None:
        cases = [(85.0, "Ⅰ"), (84.9, "Ⅱ"), (70.0, "Ⅱ"), (69.9, "Ⅲ"),
                 (50.0, "Ⅲ"), (49.9, "Ⅳ"), (25.0, "Ⅳ"), (24.9, "Ⅴ")]
        for index, expected in cases:
            self.assertEqual(rules.grade_seagrass(index)[0], expected, index)

    # ---------------- 样例自带的统计口径 ----------------
    def test_counts(self) -> None:
        self.assertEqual(len(self.pack.dataset.files), 24)
        self.assertEqual(len(self.pack.ctx.stations), 33)
        self.assertEqual(self.pack.dataset.observations.__len__() > 5000, True)


class AnomalyTest(unittest.TestCase):
    """X01 / X02 / X03 与 F09：在临时副本上制造异常。"""

    def _run(self, work: Path):
        ctx = load_project(work)
        dataset = ingest(work, ctx)
        issues = run_checks(dataset, ctx)
        return ctx, dataset, issues, summarize(issues)

    def test_X01_out_of_range(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            work = copy_fixture(Path(tmp))
            shutil.copy2(FIXTURE / "03_异常替换件/X01_盖度越界/海草床生态系统预警监测-海草床群落报表.xlsx",
                         work / "01_项目输入/T2_2026跟踪/监测原表/海草床生态系统预警监测-海草床群落报表.xlsx")
            _, _, issues, summary = self._run(work)
            hits = [i for i in issues if i.code == "OUT_OF_RANGE"]
            self.assertTrue(hits, "未检出盖度越界")
            self.assertIn("115", hits[0].message)
            self.assertGreaterEqual(summary["error"], 1)

    def test_X02_unknown_station(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            work = copy_fixture(Path(tmp))
            shutil.copy2(FIXTURE / "03_异常替换件/X02_未知站位/海洋生态修复区生态监测-水体环境报表.xlsx",
                         work / "01_项目输入/T2_2026跟踪/监测原表/海洋生态修复区生态监测-水体环境报表.xlsx")
            _, _, issues, _ = self._run(work)
            hits = [i for i in issues if i.code == "UNKNOWN_STATION"]
            self.assertTrue(hits, "未检出未知站位")
            self.assertIn("SX99", hits[0].message)
            self.assertEqual(len(hits), 1, "同一站号应合并为一条问题")

    def test_X03_duplicate_file(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            work = copy_fixture(Path(tmp))
            src = work / "01_项目输入/T2_2026跟踪/监测原表/海草床生态系统预警监测-海草床群落报表.xlsx"
            shutil.copy2(src, src.with_name("重复副本-" + src.name))
            _, _, issues, _ = self._run(work)
            hits = [i for i in issues if i.code == "DUPLICATE_FILE"]
            self.assertTrue(hits, "未识别整表重复导入")

    def test_F09_missing_control_refused(self) -> None:
        """清空对照区本底后，修复率必须拒算，而恢复率仍可计算。"""
        with tempfile.TemporaryDirectory() as tmp:
            work = copy_fixture(Path(tmp))
            import openpyxl

            path = work / "01_项目输入/T0_2024本底/监测原表/海草床生态系统预警监测-海草床群落报表.xlsx"
            wb = openpyxl.load_workbook(path)
            ws = wb["Sheet1"]
            for row in range(7, ws.max_row + 1):
                station = ws.cell(row, 1).value
                if isinstance(station, str) and station.strip().startswith("SC"):
                    ws.cell(row, 7).value = None          # 清空对照区本底盖度
            wb.save(path)

            pack = build(work)
            self.assertEqual(pack.results["SG-02"].status.value, "OK", "恢复率仍应可算")
            self.assertAlmostEqual(pack.results["SG-02"].value, 60.0, places=6)
            refused = pack.results["SG-03"]
            self.assertEqual(refused.status.value, "REFUSED", "缺对照本底时修复率必须拒算")
            self.assertIn("对照区", refused.reason)


if __name__ == "__main__":
    unittest.main(verbosity=2)
