"""报告发布前检查（不依赖 Word）。

技术需求方案第九章第 4、5 节要求：生成后必须检查目录与页码、标题分级、表格断裂、
图片清晰度、图例单位、引用编号，且"自动检查通过不等于专业审核通过"。

本模块只做可自动判定、且不需要排版引擎就能判定的那部分：
结构完整性、版式要素齐备性、数值与事实包一致性、证据覆盖。
真实分页与视觉稿仍需人工或 Word 复核，输出中会显式说明这一点。
"""
from __future__ import annotations

import json
import re
import zipfile
from pathlib import Path

from docx import Document
from docx.oxml.ns import qn

from .facts import FactPack

W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
TEXT_WIDTH_CM = 15.9


def _styles_of(doc) -> list[str]:
    return [p.style.name for p in doc.paragraphs if p.text.strip()]


def check(docx_path: Path, pack: FactPack) -> dict:
    doc = Document(str(docx_path))
    findings: list[dict] = []

    def add(ok: bool, code: str, message: str, severity: str = "error") -> None:
        findings.append({"ok": ok, "code": code, "message": message,
                         "severity": severity if not ok else "ok"})

    # 1 结构
    headings = [p for p in doc.paragraphs if p.style.name.startswith("Heading") and p.text.strip()]
    h1 = [p for p in headings if p.style.name == "Heading 1"]
    add(len(doc.paragraphs) > (20 if pack.assessments else 100), "PARAGRAPHS", f"段落数 {len(doc.paragraphs)}")
    add(len(h1) >= 6, "CHAPTERS", f"一级标题 {len(h1)} 个：" + "；".join(p.text.strip() for p in h1))
    add(len(doc.tables) >= (len(pack.results) if pack.assessments else 10), "TABLES", f"表格数 {len(doc.tables)}")
    images = [s for s in doc.inline_shapes]
    add(bool(pack.assessments) or len(images) >= 1, "FIGURES", f"内联图片 {len(images)} 张；规则分析稿不强制插入无关图片")

    # 2 标题不空、层级不跳级
    levels = [int(p.style.name.split()[-1]) for p in headings]
    jumps = [(a, b) for a, b in zip(levels, levels[1:]) if b - a > 1]
    add(not jumps, "HEADING_JUMP", f"标题层级跳级 {jumps}" if jumps else "标题层级连续")

    # 3 表头跨页重复 + 行不拆分
    missing_header, missing_split = [], []
    for i, table in enumerate(doc.tables, 1):
        tr_pr = table.rows[0]._tr.find(qn("w:trPr"))
        if tr_pr is None or tr_pr.find(qn("w:tblHeader")) is None:
            missing_header.append(i)
        for row in table.rows:
            tr_pr = row._tr.find(qn("w:trPr"))
            if tr_pr is None or tr_pr.find(qn("w:cantSplit")) is None:
                missing_split.append(i)
                break
    add(not missing_header, "TABLE_HEADER_REPEAT",
        f"未设置表头重复的表格：{missing_header}" if missing_header else "全部表格表头可跨页重复")
    add(not missing_split, "TABLE_NO_SPLIT",
        f"存在可跨页拆分行的表格：{missing_split}" if missing_split else "全部表格行不跨页拆分")

    # 4 表格宽度不超版心
    overwide = []
    for i, table in enumerate(doc.tables, 1):
        total = 0.0
        for cell in table.rows[0].cells:
            if cell.width:
                total += cell.width.cm
        if total > TEXT_WIDTH_CM + 0.6:
            overwide.append((i, round(total, 2)))
    add(not overwide, "TABLE_WIDTH",
        f"表宽超版心的表格：{overwide}" if overwide else "表格宽度均在版心内")

    # 5 字体与颜色
    fonts, colors = set(), set()
    for paragraph in doc.paragraphs:
        for run in paragraph.runs:
            if run.font.name:
                fonts.add(run.font.name)
            if run.font.color and run.font.color.rgb is not None:
                colors.add(str(run.font.color.rgb))
    add(fonts <= {"宋体"}, "FONT", f"正文字体集合 {sorted(fonts)}")
    add(colors <= {"000000"}, "FONT_COLOR", f"正文颜色集合 {sorted(colors)}")

    # 6 域与页码
    document_xml = doc.element.xml
    add("TOC" in document_xml, "TOC_FIELD",
        "目录域存在" if "TOC" in document_xml else "缺少目录域")
    with zipfile.ZipFile(docx_path) as z:
        settings = z.read("word/settings.xml").decode("utf-8")
        footers = [n for n in z.namelist() if n.startswith("word/footer")]
        footer_xml = "".join(z.read(n).decode("utf-8") for n in footers) if footers else ""
    add('w:updateFields' in settings and 'w:val="true"' in settings, "FIELD_UPDATE_ON_OPEN",
        "已设置打开时自动更新域" if "updateFields" in settings else "未设置 updateFields")
    add("PAGE" in footer_xml, "PAGE_NUMBER",
        "页脚含页码域" if "PAGE" in footer_xml else "页脚缺少页码域")

    # 7 数值与事实包一致
    text = "\n".join(p.text for p in doc.paragraphs)
    for table in doc.tables:
        for row in table.rows:
            text += "\n" + " ".join(c.text for c in row.cells)
    mismatches = []
    for rid, result in pack.results.items():
        if result.value is None:
            continue
        if result.unit == "%":
            token = f"{result.value:.2f}%"
        elif result.unit in {"hm²", "个百分点"}:
            token = f"{result.value:.4g}"
        else:
            continue
        if token not in text:
            mismatches.append(f"{rid}={token}")
    add(not mismatches, "VALUE_CONSISTENCY",
        f"以下结果数值未在正文或表格中出现：{mismatches}" if mismatches else
        "全部可量化结果均在报告正文或表格中出现")

    # 8 证据覆盖
    with_evidence = [rid for rid, r in pack.results.items() if r.evidence]
    evidence_ok = (all(r.evidence or rid.endswith('.summary') for rid,r in pack.results.items() if r.value is not None)
                   if pack.assessments else len(with_evidence) >= len(pack.results) - 3)
    add(evidence_ok, "EVIDENCE",
        f"{len(with_evidence)}/{len(pack.results)} 项结果带来源定位")

    # 9 拒绝项必须在正文说明
    refused = [r for r in pack.results.values() if r.status.value in {"REFUSED", "GAP"}]
    missing_note = []
    for result in refused:
        key = result.label[:6]
        if key not in text and (result.reason or "")[:8] not in text:
            missing_note.append(result.label)
    add(not missing_note, "REFUSAL_EXPLAINED",
        f"以下未计算项在正文中缺少说明：{missing_note}" if missing_note else
        f"{len(refused)} 项未计算/缺项已在正文说明")

    # 10 禁忌表述
    banned = []
    if re.search(r"未检出[^。]{0,6}(为|是|=)\s*0", text):
        banned.append("把未检出写作零")
    if re.search(r"置信度\s*95%", text):
        banned.append("把模型置信度当作统计置信区间")
    add(not banned, "BANNED_PHRASE", f"出现禁用表述：{banned}" if banned else "未出现禁用表述")

    failed = [f for f in findings if not f["ok"]]
    return {
        "docx": str(docx_path),
        "checks": findings,
        "passed": len(findings) - len(failed),
        "failed": len(failed),
        "errors": [f for f in failed if f["severity"] == "error"],
        "limitations": [
            "本检查为结构性与一致性检查，不做真实分页渲染；",
            "目录页码、孤行、表格断裂位置须在 Word 中打开后复核；",
            "自动检查通过不等于专业审核通过。",
        ],
    }


def write_report(result: dict, path: Path) -> Path:
    path.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
    return path
