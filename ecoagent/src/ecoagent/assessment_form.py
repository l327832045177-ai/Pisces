"""可编辑的评价输入表单模型。

前端不直接编辑 JSON：本模块把「评价输入.json」投影成区块—字段表单，字段值仍是
JSON 标量、数值数组或证据行；保存时按字段路径回写并做一次试算校验。
科学口径（指标集合、每指标所需字段、措施、权重、疑义）全部来自
:mod:`ecoagent.assessment_catalog`，此处只做展示分类，不新增规则。
"""
from __future__ import annotations

import argparse
import copy
import json
from pathlib import Path

from .assessment import MissingInput, evaluate
from .assessment_catalog import (GROUPS, INDICATORS, LABELS, MEASURES, METHOD_INPUTS,
                                 QUESTIONS, catalog)
from .assessment_io import INPUT_PATH, initialize, read_json, selection, validate_evidence

TEXT_FIELDS = {"unit", "target_basis", "direction", "criterion", "category", "reviewer", "basis", "name"}
NUMBER_LISTS = {"values", "current_values", "baseline_values", "counts"}
JSON_FIELDS = {"species", "pairs", "baseline_components", "current_components", "factors"}
BOOLEAN_FIELDS = {"confirmed", "expert"}
OPTIONAL_FIELDS = {"baseline", "target", "target_basis", "unit", "score", "direction", "criterion", "reviewer", "basis", "category"}
FIELD_LABELS = {
    "current": "现值", "baseline": "本底值", "target": "目标值", "target_basis": "目标值依据",
    "unit": "单位", "numerator": "分子", "denominator": "分母", "criterion": "达标判定标准",
    "baseline_pass": "本底达标站数", "baseline_total": "本底总站数",
    "current_pass": "末期达标站数", "current_total": "末期总站数",
    "values": "监测百分数", "current_values": "修复后百分数", "baseline_values": "修复前百分数",
    "counts": "各物种个体数", "category": "定性类别", "score": "专家评分", "reviewer": "确认人",
    "basis": "确认依据", "direction": "指标方向", "years": "间隔年数", "threshold": "判定阈值",
    "name": "名称", "species": "保护物种（JSON）", "pairs": "逐站成对值（JSON）",
    "baseline_components": "本底四库（JSON）", "current_components": "末期四库（JSON）",
    "factors": "逐元素参数（JSON）", "confirmed": "已完成可比性确认",
    "evidence": "原始资料证据",
}


def _clean(key: str) -> str:
    return key.split("（")[0].strip()


def _kind(key: str, spec: dict) -> str:
    if key == "evidence":
        return "evidence"
    if key == "category" and spec.get("categories"):
        return "choice"
    if key == "direction":
        return "choice"
    if key in JSON_FIELDS:
        return "json"
    if key in NUMBER_LISTS:
        return "numberList"
    if key in BOOLEAN_FIELDS:
        return "boolean"
    if key in TEXT_FIELDS:
        return "text"
    return "number"


def _choices(key: str, spec: dict):
    if key == "category":
        return sorted(spec.get("categories") or {})
    if key == "direction":
        return ["正向", "负向"]
    return None


def _value(row: dict, key: str):
    if key in JSON_FIELDS and isinstance(row.get(key), (list, dict)):
        return json.dumps(row[key], ensure_ascii=False, indent=2)
    if key == "evidence":
        return row.get("evidence") or []
    value = row.get(key)
    if key in NUMBER_LISTS:
        return value if isinstance(value, list) else []
    if isinstance(value, bool):
        return value
    if isinstance(value, (int, float)):
        return value
    return "" if value is None else str(value)


def _field(path: str, kind: str, key: str, row: dict, spec: dict, hint: str = ""):
    return {"path": path, "kind": kind, "label": FIELD_LABELS.get(key, key),
            "value": _value(row, key), "unit": spec.get("unit", ""),
            "choices": _choices(key, spec), "hint": hint,
            "required": key not in OPTIONAL_FIELDS}


def _indicator_section(system: str, spec: dict, row: dict):
    method = spec["method"]
    fields = []
    for raw in METHOD_INPUTS[method]:
        key = _clean(raw)
        fields.append(_field(f"indicators.{spec['id']}.{key}", _kind(key, spec), key,
                             row, spec, "" if raw == key else raw))
    fields.append(_field(f"indicators.{spec['id']}.unit", "text", "unit", row, spec))
    if method in ("recovery", "target"):
        fields.append(_field(f"indicators.{spec['id']}.target_basis", "text", "target_basis", row, spec))
    fields.append(_field(f"indicators.{spec['id']}.evidence", "evidence", "evidence", row, spec))
    clause = spec.get("clause", "")
    title = f"{spec['label']}　{spec['unit']}　{clause}".strip()
    return {"id": f"indicator:{spec['id']}", "title": title, "fields": fields,
            "summary": "未开始" if not row else ("已填写" if row.get("evidence") else "缺证据")}


def _rows(data: dict) -> dict:
    value = data.get("indicators")
    return value if isinstance(value, dict) else {}


def _system_sections(system: str, data: dict):
    sections = []
    comparability = data.get("comparability") if isinstance(data.get("comparability"), dict) else {}
    sections.append({"id": "comparability", "title": "可比性确认",
                     "summary": "已确认" if comparability.get("confirmed") is True else "未确认",
                     "fields": [
                         _field("comparability.confirmed", "boolean", "confirmed", comparability, {}),
                         _field("comparability.reviewer", "text", "reviewer", comparability, {}),
                         _field("comparability.basis", "text", "basis", comparability, {}),
                     ]})
    if system == "seagrass":
        sections.append({"id": "scope", "title": "评价范围",
                         "summary": str(data.get("scope") or "ecosystem"),
                         "fields": [
                             {"path": "scope", "kind": "choice", "label": "评价口径",
                              "value": str(data.get("scope") or "ecosystem"), "unit": "", "hint": "",
                              "choices": ["vegetation", "ecosystem", "establishment"], "required": False},
                             {"path": "planting_method", "kind": "choice", "label": "初期方式",
                              "value": str(data.get("planting_method") or ""), "unit": "", "hint": "scope=establishment 时必填",
                              "choices": ["transplant", "seed"], "required": False},
                             {"path": "years", "kind": "number", "label": "距修复年数",
                              "value": "" if data.get("years") is None else data["years"], "unit": "年", "hint": "",
                              "choices": None, "required": False},
                         ]})
    if system in MEASURES:
        weights = data.get("weights") if isinstance(data.get("weights"), dict) else {}
        policy = data.get("score_policy") if isinstance(data.get("score_policy"), dict) else {}
        review = data.get("weight_review") if isinstance(data.get("weight_review"), dict) else {}
        sections.append({"id": "measures", "title": "措施与权重",
                         "summary": f"{len(data.get('measures') or [])} 项措施",
                         "fields": [
                             {"path": "measures", "kind": "multi", "label": "项目实施措施",
                              "value": list(data.get("measures") or []), "unit": "", "hint": "决定必选二级指标分组",
                              "choices": sorted(MEASURES[system]), "required": True},
                             {"path": "weight_review.reviewer", "kind": "text", "label": "权重确认人",
                              "value": str(review.get("reviewer") or ""), "unit": "", "hint": "",
                              "choices": None, "required": True},
                             {"path": "weight_review.basis", "kind": "text", "label": "权重依据",
                              "value": str(review.get("basis") or ""), "unit": "", "hint": "",
                              "choices": None, "required": True},
                             {"path": "score_policy.method", "kind": "choice", "label": "精确评分口径",
                              "value": str(policy.get("method") or ""), "unit": "", "hint": "原表只给分档；档内插值须项目确认",
                              "choices": ["linear_in_band"], "required": False},
                             {"path": "score_policy.reviewer", "kind": "text", "label": "口径确认人",
                              "value": str(policy.get("reviewer") or ""), "unit": "", "hint": "",
                              "choices": None, "required": False},
                             {"path": "score_policy.basis", "kind": "text", "label": "口径依据",
                              "value": str(policy.get("basis") or ""), "unit": "", "hint": "",
                              "choices": None, "required": False},
                         ] + [
                             {"path": f"weights.{group}", "kind": "number", "label": f"权重：{GROUPS[system][group]}",
                              "value": weights.get(group, ""), "unit": "", "hint": "总和须为 1",
                              "choices": None, "required": False}
                             for group in GROUPS[system]
                         ]})
        questions = [q for q in QUESTIONS if any(s.get("question") == q for s in INDICATORS[system])]
        if system == "estuary" and "Q-EST-GROUP" not in questions:
            questions.append("Q-EST-GROUP")
        interpretations = data.get("interpretations") if isinstance(data.get("interpretations"), dict) else {}
        if questions:
            fields = []
            for code in questions:
                item = interpretations.get(code) if isinstance(interpretations.get(code), dict) else {}
                fields.append({"path": f"interpretations.{code}.reviewer", "kind": "text",
                               "label": f"{code} 确认人", "value": str(item.get("reviewer") or ""),
                               "unit": "", "hint": QUESTIONS[code], "choices": None, "required": False})
                fields.append({"path": f"interpretations.{code}.basis", "kind": "text",
                               "label": f"{code} 确认依据", "value": str(item.get("basis") or ""),
                               "unit": "", "hint": "", "choices": None, "required": False})
            sections.append({"id": "interpretations", "title": "标准疑义确认", "summary": f"{len(questions)} 条", "fields": fields})
    rows = _rows(data)
    for spec in INDICATORS.get(system, []):
        row = rows.get(spec["id"]) if isinstance(rows.get(spec["id"]), dict) else {}
        sections.append(_indicator_section(system, spec, row))
    return sections


def _issues(root: Path, system: str, data: dict):
    hashes: dict[str, str] = {}
    issues = []
    payload = copy.deepcopy(data)
    try:
        validate_evidence(root, payload, hashes)
    except MissingInput as error:
        issues.append({"path": "evidence", "severity": "error", "message": str(error)})
    try:
        report = evaluate(system, payload)
    except (MissingInput, ValueError, TypeError, KeyError) as error:
        issues.append({"path": "", "severity": "error", "message": str(error)})
        return issues
    for row in report["results"]:
        if row.get("reason"):
            indicator = row["id"].split(".", 1)[-1]
            issues.append({"path": f"indicators.{indicator}", "severity": "warn",
                           "message": f"{row['label']}：{row['reason']}"})
    for gap in report["gaps"]:
        issues.append({"path": "", "severity": "info", "message": gap})
    return issues


def form(root) -> dict:
    """把当前项目的评价输入投影为可编辑表单，并附一次试算校验结果。"""
    root = Path(root)
    chosen = selection(root)
    if chosen is None:
        return {"path": str(INPUT_PATH), "exists": False, "systems": [], "issues": [
            {"path": "", "severity": "error", "message": "项目尚未选择评价类型；先在顶部“评价类型”中勾选"}]}
    initialize(root)
    path = root / INPUT_PATH
    payload = read_json(path) if path.exists() else {"schemaVersion": 1, "systems": {}}
    systems = []
    for key in list(chosen["ecosystems"]) + (["composite"] if chosen["composite"] else []):
        data = payload.get("systems", {}).get(key, {})
        if not isinstance(data, dict):
            data = {}
        if key == "composite":
            sections = [{"id": "composite", "title": "综合成效输入", "summary": "结构化编辑",
                         "fields": [{"path": "", "kind": "json", "label": "综合成效（JSON）",
                                     "value": json.dumps(data, ensure_ascii=False, indent=2), "unit": "",
                                     "hint": "含 ecological/service/economic_surveys/social_surveys/evidence",
                                     "choices": None, "required": True}]}]
        else:
            sections = _system_sections(key, data)
        systems.append({"key": key, "label": LABELS[key], "standard": catalog(key)["standard"],
                        "sections": sections, "issues": _issues(root, key, data)})
    return {"path": str((root / INPUT_PATH).relative_to(root)).replace("\\", "/"),
            "exists": path.exists(), "systems": systems, "issues": []}


def _assign(target, path: str, value) -> None:
    if path == "":
        if not isinstance(value, dict):
            raise MissingInput("整块输入必须为 JSON 对象")
        target.clear()
        target.update(value)
        return
    parts = path.split(".")
    cursor = target
    for part in parts[:-1]:
        nxt = cursor.get(part)
        if not isinstance(nxt, dict):
            nxt = {}
            cursor[part] = nxt
        cursor = nxt
    cursor[parts[-1]] = value


def _coerce(field_kind: str, value, field: dict):
    if field_kind == "number":
        if value == "" or value is None:
            return None
        if isinstance(value, bool) or not isinstance(value, (int, float)):
            try:
                return float(str(value).strip())
            except ValueError as error:
                raise MissingInput(f"{field.get('label')}必须为数值") from error
        return value
    if field_kind == "numberList":
        if not isinstance(value, list):
            raise MissingInput(f"{field.get('label')}必须为数值数组")
        return [float(v) for v in value]
    if field_kind == "json":
        if value == "":
            return {}
        if isinstance(value, (dict, list)):
            return value
        try:
            return json.loads(str(value))
        except json.JSONDecodeError as error:
            raise MissingInput(f"{field.get('label')}不是合法 JSON：{error.msg}") from error
    if field_kind == "boolean":
        return value is True
    if field_kind == "multi":
        if not isinstance(value, list):
            raise MissingInput(f"{field.get('label')}必须为数组")
        return [str(v) for v in value]
    if field_kind == "evidence":
        if not isinstance(value, list):
            raise MissingInput("evidence 必须为数组")
        cleaned = []
        for item in value:
            if not isinstance(item, dict) or not str(item.get("file") or "").strip():
                raise MissingInput("每条证据必须填写文件路径")
            row = {"file": str(item["file"]).strip()}
            if str(item.get("sheet") or "").strip():
                row["sheet"] = str(item["sheet"]).strip()
            cells = item.get("cells")
            if isinstance(cells, list) and cells:
                row["cells"] = [str(cell).strip() for cell in cells if str(cell).strip()]
            if str(item.get("location") or "").strip():
                row["location"] = str(item["location"]).strip()
            if not row.get("sheet") and not row.get("cells") and not row.get("location"):
                raise MissingInput(f"证据 {row['file']} 缺工作表、单元格或页码定位")
            cleaned.append(row)
        return cleaned
    text = "" if value is None else str(value)
    return text


def apply(root, system: str, values: dict) -> dict:
    """按字段路径回写评价输入并原子保存；返回刷新后的表单（含试算校验）。

    字段集合由当前表单模型给出：未知路径直接拒绝，避免把拼错的键写进项目输入。
    """
    root = Path(root)
    model = form(root)
    target = next((item for item in model["systems"] if item["key"] == system), None)
    if target is None:
        raise MissingInput(f"当前项目未启用{LABELS.get(system, system)}；先在“评价类型”中勾选")
    fields = {field["path"]: field for section in target["sections"] for field in section["fields"]}
    path = root / INPUT_PATH
    payload = read_json(path) if path.exists() else {"schemaVersion": 1, "systems": {}}
    systems = payload.get("systems")
    if not isinstance(systems, dict):
        raise MissingInput("评价输入 systems 字段无效")
    data = systems.setdefault(system, {})
    if not isinstance(data, dict):
        raise MissingInput(f"{LABELS[system]}输入必须为对象")
    for field_path, value in values.items():
        field = fields.get(field_path)
        if field is None:
            raise MissingInput(f"未知字段：{field_path}")
        _assign(data, field_path, _coerce(field.get("kind", "text"), value, field))
    temporary = path.with_suffix(".json.tmp")
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf8")
    temporary.replace(path)
    return form(root)


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(prog="ecoagent-assessment-form")
    parser.add_argument("--project", required=True)
    parser.add_argument("--system", default="", help="仅输出指定系统的区块（调试用）")
    parser.add_argument("--apply", default="", help="写回指定系统；配合 --values 使用")
    parser.add_argument("--values", default="", help="字段值 JSON 文件：{路径: 值}")
    args = parser.parse_args(argv)
    if args.apply:
        if not args.values:
            parser.error("--apply 需要 --values")
        values = json.loads(Path(args.values).read_text(encoding="utf-8-sig"))
        if not isinstance(values, dict):
            parser.error("--values 必须是 JSON 对象")
        print(json.dumps(apply(Path(args.project), args.apply, values), ensure_ascii=False))
        return 0
    model = form(Path(args.project))
    if args.system:
        model = {**model, "systems": [s for s in model["systems"] if s["key"] == args.system]}
    print(json.dumps(model, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
