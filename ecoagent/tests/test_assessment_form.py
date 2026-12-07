"""评价输入可视化编辑表单的回归测试。

覆盖：表单按项目选定类型展开、按字段路径回写、未知路径拒绝、证据必须落在项目内。
"""
from __future__ import annotations

import json
from pathlib import Path

import pytest

from ecoagent.assessment import MissingInput
from ecoagent.assessment_form import apply, form, _coerce


def make_project(root: Path, ecosystems: list[str], composite: bool = False) -> None:
    common = root / "01_项目输入" / "00_项目公共资料"
    common.mkdir(parents=True)
    (root / ".pisces-ecology.json").write_text(json.dumps({
        "schemaVersion": 1, "name": "form-test", "projectId": "FORM-TEST",
        "assessment": {"version": 1, "ecosystems": ecosystems, "composite": composite},
    }, ensure_ascii=False), encoding="utf8")
    (common / "监测记录.csv").write_text("站位,盖度\nS1,25\n", encoding="utf8")


def test_form_lists_selected_systems_and_indicators(tmp_path: Path) -> None:
    make_project(tmp_path, ["seagrass"])
    model = form(tmp_path)
    assert model["exists"] is True
    assert [item["key"] for item in model["systems"]] == ["seagrass"]
    seagrass = model["systems"][0]
    ids = [section["id"] for section in seagrass["sections"]]
    assert "comparability" in ids
    assert "indicator:coverage" in ids
    coverage = next(section for section in seagrass["sections"] if section["id"] == "indicator:coverage")
    paths = [field["path"] for field in coverage["fields"]]
    assert "indicators.coverage.current" in paths
    assert "indicators.coverage.evidence" in paths


def test_apply_writes_values_and_returns_findings(tmp_path: Path) -> None:
    make_project(tmp_path, ["seagrass"])
    form(tmp_path)
    next_form = apply(tmp_path, "seagrass", {
        "comparability.confirmed": True,
        "comparability.reviewer": "张工",
        "comparability.basis": "三期同站位同方法",
        "indicators.coverage.current": 32.5,
        "indicators.coverage.unit": "%",
        "indicators.coverage.target": 40,
        "indicators.coverage.target_basis": "参照区均值",
        "indicators.coverage.evidence": [{"file": "01_项目输入/00_项目公共资料/监测记录.csv", "cells": ["B2"]}],
    })
    stored = json.loads((tmp_path / "01_项目输入" / "00_项目公共资料" / "评价输入.json").read_text(encoding="utf8"))
    assert stored["systems"]["seagrass"]["indicators"]["coverage"]["current"] == 32.5
    assert stored["systems"]["seagrass"]["comparability"]["confirmed"] is True
    coverage = next(section for section in next_form["systems"][0]["sections"] if section["id"] == "indicator:coverage")
    evidence = next(field for field in coverage["fields"] if field["path"] == "indicators.coverage.evidence")
    assert evidence["value"][0]["file"].endswith("监测记录.csv")
    assert coverage["summary"] == "已填写"


def test_apply_rejects_unknown_path(tmp_path: Path) -> None:
    make_project(tmp_path, ["seagrass"])
    with pytest.raises(MissingInput):
        apply(tmp_path, "seagrass", {"indicators.coverage.typo": 1})


def test_evidence_outside_project_is_reported(tmp_path: Path) -> None:
    make_project(tmp_path, ["seagrass"])
    model = apply(tmp_path, "seagrass", {
        "indicators.coverage.evidence": [{"file": "C:/elsewhere.csv", "cells": ["A1"]}],
    })
    messages = [issue["message"] for issue in model["systems"][0]["issues"]]
    assert any("证据文件不存在或超出项目范围" in message for message in messages)


def test_number_coercion_rejects_text() -> None:
    with pytest.raises(MissingInput):
        _coerce("number", "不是数字", {"label": "现值"})
