from pathlib import Path

from ecoagent.facts import build
from ecoagent.gui_snapshot import partial_snapshot, snapshot


FIXTURE = Path(__file__).resolve().parents[1] / "交付成果" / "海洋生态修复功能测试样例"


def test_gui_snapshot_exposes_spatial_and_monitoring_views():
    data = snapshot(build(FIXTURE))

    assert data["project"]["id"] == "DEMO-QJ"
    assert data["project"]["stations"] == len(data["stations"])
    assert any(row["lon"] is not None and row["lat"] is not None for row in data["stations"])
    assert {row["phase"] for row in data["campaigns"]} == {"baseline", "restoration", "post"}
    assert any(row["indicators"] for row in data["reports"])
    assert any(row["indicator"] == "seagrass.coverage" for row in data["monitoring"])
    assert '"FeatureCollection"' in data["boundaryGeojson"]
    baseline = next(row for row in data["phases"] if row["id"] == "baseline")
    assert baseline["files"] == len(baseline["assets"])
    assert any(asset["extension"] == "xlsx" for asset in baseline["assets"])


def test_partial_snapshot_keeps_a_new_project_navigable(tmp_path: Path):
    (tmp_path / "01_项目输入" / "00_项目公共资料").mkdir(parents=True)
    standards = tmp_path / "03_标准规范"
    standards.mkdir()
    (standards / "海洋生态修复技术规范.pdf").write_bytes(b"%PDF-1.4 test")

    data = partial_snapshot(tmp_path, ValueError("waiting for staged data"))

    assert data["project"]["id"] == tmp_path.name
    assert data["project"]["observations"] == 0
    assert len(data["phases"]) == 8
    assert data["issues"][0]["code"] == "PROJECT_DATA_INCOMPLETE"
    standard_phase = next(row for row in data["phases"] if row["id"] == "standards")
    assert standard_phase["files"] == 1
    assert standard_phase["assets"][0]["name"] == "海洋生态修复技术规范.pdf"
