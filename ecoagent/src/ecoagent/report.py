"""Word 报告生成。

版式要求（技术需求方案第九章第 4 节）：标题、正文、图表题、表格和页码统一宋体、黑色；
正文小四；标题分级清楚；表头可跨页重复；图表按编号引用；长表不截断文字。
结构对齐 HY/T 0455.1—2024 附录 E 的报告大纲，并按本项目实际可评估内容作增删。
"""
from __future__ import annotations

from pathlib import Path

from docx import Document
from docx.enum.section import WD_SECTION
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH, WD_LINE_SPACING
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Cm, Pt, RGBColor

from . import charts
from .facts import FactPack
from .model import Result, Status

SONG = "宋体"
BLACK = RGBColor(0, 0, 0)
TEXT_WIDTH_CM = 15.9


def _g(value, digits: int = 4) -> str:
    """数值安全格式化：缺失值渲染为「—」，不抛异常。"""
    return "—" if value is None else f"{value:.{digits}g}"


# ---------------------------------------------------------------- 基础构件
def _set_run(run, size: float = 12, bold: bool = False, name: str = SONG) -> None:
    run.font.name = name
    run.font.size = Pt(size)
    run.font.bold = bold
    run.font.color.rgb = BLACK
    rpr = run._element.get_or_add_rPr()
    rfonts = rpr.find(qn("w:rFonts"))
    if rfonts is None:
        rfonts = OxmlElement("w:rFonts")
        rpr.append(rfonts)
    for attr in ("w:eastAsia", "w:ascii", "w:hAnsi"):
        rfonts.set(qn(attr), name)


def _add_field(paragraph, instruction: str, placeholder: str = "") -> None:
    run = paragraph.add_run()
    begin = OxmlElement("w:fldChar")
    begin.set(qn("w:fldCharType"), "begin")
    instr = OxmlElement("w:instrText")
    instr.set(qn("xml:space"), "preserve")
    instr.text = instruction
    separate = OxmlElement("w:fldChar")
    separate.set(qn("w:fldCharType"), "separate")
    text = OxmlElement("w:t")
    text.text = placeholder
    end = OxmlElement("w:fldChar")
    end.set(qn("w:fldCharType"), "end")
    for element in (begin, instr, separate, text, end):
        run._r.append(element)
    _set_run(run, 10.5)


def _shade(cell, hex_fill: str = "F2F2F2") -> None:
    """底纹必须按 CT_TcPr 的子元素顺序插入，否则 Word 会判定文档损坏并尝试修复。"""
    tc_pr = cell._tc.get_or_add_tcPr()
    shading = OxmlElement("w:shd")
    shading.set(qn("w:val"), "clear")
    shading.set(qn("w:color"), "auto")
    shading.set(qn("w:fill"), hex_fill)
    tc_pr.insert_element_before(
        shading, "w:noWrap", "w:tcMar", "w:textDirection", "w:tcFitText",
        "w:vAlign", "w:hideMark", "w:headers", "w:cellIns", "w:cellDel",
        "w:cellMerge", "w:tcPrChange")


def _repeat_header(row) -> None:
    tr_pr = row._tr.get_or_add_trPr()
    header = OxmlElement("w:tblHeader")
    header.set(qn("w:val"), "true")
    tr_pr.insert_element_before(
        header, "w:tblCellSpacing", "w:jc", "w:hidden", "w:ins", "w:del", "w:trPrChange")


def _cant_split(row) -> None:
    """整行不跨页拆分，保证单元格文字不被页边切断。"""
    tr_pr = row._tr.get_or_add_trPr()
    tr_pr.insert_element_before(
        OxmlElement("w:cantSplit"), "w:trHeight", "w:tblHeader", "w:tblCellSpacing",
        "w:jc", "w:hidden", "w:ins", "w:del", "w:trPrChange")


def _cell(cell, text: str, bold: bool = False, size: float = 10.5,
          align: str = "left", shade: str | None = None) -> None:
    cell.text = ""
    paragraph = cell.paragraphs[0]
    paragraph.alignment = {
        "left": WD_ALIGN_PARAGRAPH.LEFT,
        "center": WD_ALIGN_PARAGRAPH.CENTER,
        "right": WD_ALIGN_PARAGRAPH.RIGHT,
    }[align]
    paragraph.paragraph_format.space_before = Pt(2)
    paragraph.paragraph_format.space_after = Pt(2)
    lines = str(text).split("\n")
    for i, line in enumerate(lines):
        run = paragraph.add_run(line)
        _set_run(run, size, bold)
        if i < len(lines) - 1:
            run.add_break()
    cell.vertical_alignment = 1  # center
    if shade:
        _shade(cell, shade)


class ReportBuilder:
    def __init__(self, pack: FactPack, output: Path, figure_dir: Path | None = None):
        self.pack = pack
        self.output = output
        self.figure_dir = figure_dir or output.parent / "_figures"
        self.doc = Document()
        self.table_no = 0
        self.figure_no = 0

    # -- 版式 ---------------------------------------------------------------
    def _setup(self) -> None:
        section = self.doc.sections[0]
        section.page_width = Cm(21)
        section.page_height = Cm(29.7)
        section.top_margin = Cm(2.54)
        section.bottom_margin = Cm(2.54)
        section.left_margin = Cm(3.17)
        section.right_margin = Cm(3.17)

        normal = self.doc.styles["Normal"]
        normal.font.name = SONG
        normal.font.size = Pt(12)
        normal.font.color.rgb = BLACK
        normal.element.rPr.rFonts.set(qn("w:eastAsia"), SONG)
        normal.paragraph_format.line_spacing_rule = WD_LINE_SPACING.ONE_POINT_FIVE
        normal.paragraph_format.space_after = Pt(0)

        for level, size in ((1, 16), (2, 14), (3, 12)):
            style = self.doc.styles[f"Heading {level}"]
            style.font.name = SONG
            style.font.size = Pt(size)
            style.font.bold = True
            style.font.color.rgb = BLACK
            style.font.italic = False
            style.element.rPr.rFonts.set(qn("w:eastAsia"), SONG)
            style.paragraph_format.space_before = Pt(12 if level == 1 else 8)
            style.paragraph_format.space_after = Pt(8 if level == 1 else 6)
            style.paragraph_format.line_spacing_rule = WD_LINE_SPACING.ONE_POINT_FIVE

    def _h(self, text: str, level: int = 1) -> None:
        heading = self.doc.add_heading(text, level=level)
        for run in heading.runs:
            _set_run(run, {1: 16, 2: 14, 3: 12}[level], bold=True)

    def _p(self, text: str, indent: bool = True, size: float = 12,
           align: str = "justify", space_after: float = 6) -> None:
        paragraph = self.doc.add_paragraph()
        paragraph.alignment = {
            "justify": WD_ALIGN_PARAGRAPH.JUSTIFY,
            "left": WD_ALIGN_PARAGRAPH.LEFT,
            "center": WD_ALIGN_PARAGRAPH.CENTER,
        }[align]
        paragraph.paragraph_format.line_spacing_rule = WD_LINE_SPACING.ONE_POINT_FIVE
        paragraph.paragraph_format.space_after = Pt(space_after)
        if indent:
            paragraph.paragraph_format.first_line_indent = Pt(size * 2)
        run = paragraph.add_run(text)
        _set_run(run, size)

    def _bullet(self, text: str, size: float = 12) -> None:
        paragraph = self.doc.add_paragraph()
        paragraph.paragraph_format.left_indent = Pt(24)
        paragraph.paragraph_format.first_line_indent = Pt(-12)
        paragraph.paragraph_format.line_spacing_rule = WD_LINE_SPACING.ONE_POINT_FIVE
        paragraph.paragraph_format.space_after = Pt(3)
        run = paragraph.add_run("· " + text)
        _set_run(run, size)

    def _table(self, caption: str, headers: list[str], rows: list[list[str]],
               widths: list[float] | None = None, aligns: list[str] | None = None,
               note: str = "", size: float = 10.5) -> None:
        self.table_no += 1
        cap = self.doc.add_paragraph()
        cap.alignment = WD_ALIGN_PARAGRAPH.CENTER
        cap.paragraph_format.space_before = Pt(8)
        cap.paragraph_format.space_after = Pt(3)
        cap.paragraph_format.keep_with_next = True
        _set_run(cap.add_run(f"表 {self.table_no}　{caption}"), 10.5, bold=True)

        table = self.doc.add_table(rows=1, cols=len(headers))
        table.style = "Table Grid"
        table.alignment = WD_TABLE_ALIGNMENT.CENTER
        table.autofit = False

        widths = widths or [TEXT_WIDTH_CM / len(headers)] * len(headers)
        aligns = aligns or ["center"] * len(headers)

        header_row = table.rows[0]
        _repeat_header(header_row)
        _cant_split(header_row)
        for i, name in enumerate(headers):
            _cell(header_row.cells[i], name, bold=True, size=size, align="center", shade="F2F2F2")
            header_row.cells[i].width = Cm(widths[i])

        for row_values in rows:
            row = table.add_row()
            _cant_split(row)
            for i, value in enumerate(row_values):
                _cell(row.cells[i], value, size=size, align=aligns[i])
                row.cells[i].width = Cm(widths[i])

        if note:
            para = self.doc.add_paragraph()
            para.paragraph_format.space_before = Pt(2)
            para.paragraph_format.space_after = Pt(8)
            _set_run(para.add_run(f"注：{note}"), 9)

    def _figure(self, image: Path, caption: str, width_cm: float = 14.5) -> None:
        self.figure_no += 1
        paragraph = self.doc.add_paragraph()
        paragraph.alignment = WD_ALIGN_PARAGRAPH.CENTER
        paragraph.paragraph_format.space_before = Pt(8)
        paragraph.add_run().add_picture(str(image), width=Cm(width_cm))
        cap = self.doc.add_paragraph()
        cap.alignment = WD_ALIGN_PARAGRAPH.CENTER
        cap.paragraph_format.space_after = Pt(8)
        _set_run(cap.add_run(f"图 {self.figure_no}　{caption}"), 10.5, bold=True)

    # -- 内容 ---------------------------------------------------------------
    def build(self, parts: tuple[str, ...] = ("cover", "toc", "body", "appendix", "footer")) -> Path:
        """parts 用于分段构造，便于定位"哪一段让 Word 打不开"这类版式缺陷。"""
        pending = self.pack.results.get("ASSESSMENT-NOT-CONFIGURED")
        if pending is not None:
            raise ValueError(pending.reason)
        self._setup()
        if "cover" in parts:
            self._cover()
        if "toc" in parts:
            self._toc()
        else:
            self._body_section = self.doc.sections[0]
        if "body" in parts:
            if self.pack.assessments:
                self._assessment_body()
            else:
                self._body()
        if "appendix" in parts and not self.pack.assessments:
            self._appendix()
        if "footer" in parts:
            self._footer()
        self._enable_field_update()
        self.output.parent.mkdir(parents=True, exist_ok=True)
        self.doc.save(self.output)
        return self.output

    def _assessment_body(self) -> None:
        """Render the selected rules without assuming seagrass/mangrove result ids."""
        self._h("1 项目与评价范围")
        self._p(f"项目：{self.pack.ctx.project_id}；评价类型：" + "、".join(r["label"] for r in self.pack.assessments.values()))
        self._p("本报告为规则计算与资料核查技术分析稿，不构成正式验收结论。所有结果限于下列来源版本、数据范围及评价输入。")
        self._h("2 标准版本与计算口径")
        for report in self.pack.assessments.values():
            self._p(f"{report['label']}：{report['standard']}；规则版本 {report['version']}；原文SHA256 {report.get('sourceSha256') or '未取得'}。")
            for note in report['notes'] + report['warnings']: self._bullet(note)
        self._h("3 数据与质量检查")
        self._p(f"调查期次 {len(self.pack.ctx.campaigns)}；站位 {len(self.pack.ctx.stations)}；标准报表 {len(self.pack.dataset.files)}；观测记录 {len(self.pack.dataset.observations)}。")
        self._p(f"质检错误 {self.pack.qc.get('error',0)}，警告 {self.pack.qc.get('warn',0)}。")
        for issue in self.pack.issues: self._bullet(f"{issue.code}：{issue.message}")
        self._h("4 指标计算与评价结果")
        for result in self.pack.results.values():
            self._h(f"{result.result_id} {result.label}",2)
            self._table(result.label,["结果","状态/等级","公式/依据"],[[result.display,result.grade or result.status.value,result.formula or result.clause]],size=9)
            self._p(result.clause,size=10)
            if result.reason: self._p(result.reason,size=10)
            for warning in result.warnings: self._bullet(warning,size=9)
            for loc in result.evidence: self._p(loc.summary(12),size=9)
        self._h("5 资料缺口与适用限制")
        if not self.pack.gaps: self._p("本次已配置计算所需资料齐备；专业审核及正式标准版本复核仍需完成。")
        for gap in self.pack.gaps: self._bullet(f"{gap.item}：{gap.effect}；{gap.suggestion}")
        self._h("6 结论与后续工作")
        for report in self.pack.assessments.values():
            score="未形成完整得分" if report['score'] is None else f"得分 {report['score']:.4g}，{report['grade'] or '不单独赋予项目综合等级'}"
            self._p(f"{report['label']}：{score}；状态 {report['status']}。")
        self._p("待核定事项不得通过模型补值、重新赋权或套用其他生态系统等级解决。请按缺口补齐资料，重新计算并核查原始证据。")

    def _enable_field_update(self) -> None:
        """让 Word 打开文档时自动刷新域，目录无需手工「更新域」。

        w:updateFields 在 CT_Settings 中位于 w:savePreviewPicture 之后、w:compat 之前，
        必须按顺序插入，否则 Word 会判定文件损坏。
        """
        settings = self.doc.settings.element
        existing = settings.find(qn("w:updateFields"))
        if existing is not None:
            return
        element = OxmlElement("w:updateFields")
        element.set(qn("w:val"), "true")
        settings.insert_element_before(
            element, "w:hdrShapeDefaults", "w:footnotePr", "w:endnotePr", "w:compat",
            "w:docVars", "w:rsids", "m:mathPr", "w:themeFontLang", "w:clrSchemeMapping",
            "w:doNotIncludeSubdocsInStats", "w:doNotAutoCompressPictures", "w:forceUpgrade",
            "w:captions", "w:readModeInkLockDown", "w:smartTagType", "w:schemaLibrary",
            "w:shapeDefaults", "w:doNotEmbedSmartTags", "w:decimalSymbol", "w:listSeparator")

    def _cover(self) -> None:
        pack = self.pack
        for _ in range(4):
            self.doc.add_paragraph()
        title = self.doc.add_paragraph()
        title.alignment = WD_ALIGN_PARAGRAPH.CENTER
        _set_run(title.add_run(f"{pack.ctx.project_id} 海洋生态修复项目"), 22, bold=True)

        subtitle = self.doc.add_paragraph()
        subtitle.alignment = WD_ALIGN_PARAGRAPH.CENTER
        subtitle.paragraph_format.space_before = Pt(12)
        _set_run(subtitle.add_run("生态修复成效评估报告"), 22, bold=True)

        sub2 = self.doc.add_paragraph()
        sub2.alignment = WD_ALIGN_PARAGRAPH.CENTER
        sub2.paragraph_format.space_before = Pt(18)
        _set_run(sub2.add_run("（技术分析稿　依据本期可得资料编制）"), 14)

        for _ in range(10):
            self.doc.add_paragraph()

        info = self.doc.add_paragraph()
        info.alignment = WD_ALIGN_PARAGRAPH.CENTER
        _set_run(info.add_run("编制单位：待填写" if pack.assessments else "编制单位：（模拟项目）生态监测与评估组"), 14)
        date = self.doc.add_paragraph()
        date.alignment = WD_ALIGN_PARAGRAPH.CENTER
        _set_run(date.add_run(pack.generated_at[:10]), 14)

        self.doc.add_page_break()

    def _toc(self) -> None:
        self._toc_styles()
        heading = self.doc.add_paragraph()
        heading.alignment = WD_ALIGN_PARAGRAPH.CENTER
        heading.paragraph_format.space_before = Pt(0)
        heading.paragraph_format.space_after = Pt(10)
        _set_run(heading.add_run("目　　录"), 16, bold=True)
        paragraph = self.doc.add_paragraph()
        _add_field(paragraph, 'TOC \\o "1-2" \\h \\z \\u',
                   "（目录域：在 Word 中按 F9 或「更新域」刷新页码）")
        self.doc.add_page_break()

        # 正文另起一节，页码从 1 开始
        body_section = self.doc.add_section(WD_SECTION.NEW_PAGE)
        pg = OxmlElement("w:pgNumType")
        pg.set(qn("w:start"), "1")
        body_section._sectPr.insert_element_before(
            pg, "w:cols", "w:formProt", "w:vAlign", "w:noEndnote", "w:titlePg",
            "w:textDirection", "w:bidi", "w:rtlGutter", "w:docGrid",
            "w:printerSettings", "w:sectPrChange")
        self._body_section = body_section

    def _toc_styles(self) -> None:
        """定义目录条目样式，使两级目录能压缩在一页内。

        Word 的目录域用内置样式 TOC 1 / TOC 2 排版；预定义它们可避免
        "一页目录 + 末页只剩一行"的难看排版。
        """
        from docx.enum.style import WD_STYLE_TYPE

        for name, indent_cm in (("TOC 1", 0.0), ("TOC 2", 0.74)):
            try:
                style = self.doc.styles[name]
            except KeyError:
                style = self.doc.styles.add_style(name, WD_STYLE_TYPE.PARAGRAPH)
            # python-docx 新建样式会标记 w:customStyle，Word 便不再把它当作内置目录样式
            element = style.element
            element.attrib.pop(qn("w:customStyle"), None)
            name_val = element.find(qn("w:name"))
            if name_val is not None:
                name_val.set(qn("w:val"), name.lower())
            style.font.name = SONG
            style.font.size = Pt(10)
            style.font.bold = name == "TOC 1"
            style.font.color.rgb = BLACK
            style.element.get_or_add_rPr().get_or_add_rFonts().set(qn("w:eastAsia"), SONG)
            fmt = style.paragraph_format
            fmt.line_spacing_rule = WD_LINE_SPACING.SINGLE
            fmt.space_before = Pt(0)
            fmt.space_after = Pt(0)
            fmt.first_line_indent = Pt(0)
            if indent_cm:
                fmt.left_indent = Cm(indent_cm)

    def _footer(self) -> None:
        section = self._body_section
        section.footer.is_linked_to_previous = False
        paragraph = section.footer.paragraphs[0]
        paragraph.alignment = WD_ALIGN_PARAGRAPH.CENTER
        run = paragraph.add_run()
        _set_run(run, 10.5)
        _add_field(paragraph, "PAGE", "1")

    # -- 正文 ---------------------------------------------------------------
    def _body(self) -> None:
        pack = self.pack
        ctx = pack.ctx
        campaigns = sorted(ctx.campaigns)
        first, last = campaigns[0], campaigns[-1]

        # 1 总论
        self._h("1　总论", 1)
        self._h("1.1　任务由来与评估范围", 2)
        self._p(
            f"本报告针对 {ctx.project_id} 项目开展生态修复成效评估。评估对象为红树林修复单元（单元代码 M）"
            f"与海草床修复单元（单元代码 SR），评估时段自 {ctx.campaigns[first].date} 本底调查（{first}）"
            f"至 {ctx.campaigns[last].date} 跟踪调查（{last}），共 {len(campaigns)} 个调查期次。")
        self._p(
            "本期所用数据为按现行标准报表格式构造的模拟数据，仅用于验证评估流程与计算口径的正确性，"
            "不构成任何真实工程的验收、考核或报送结论。报告中所有数值均可回溯至具体报表文件名、"
            "工作表与单元格，见附录 B 证据目录。")

        self._h("1.2　编制依据", 2)
        self._p("本次采用的标准与项目资料见表 1。标准版本状态已核对，本地报批稿不作为正式评级依据。")
        self._table(
            "编制依据一览",
            ["类别", "名称与编号", "版本状态", "本次用途"],
            [
                ["国家标准", "GB/T 45140—2025 红树林生态修复监测和效果评估技术指南",
                 "现行，2025-05-01 实施", "第 6～8 章、表 1、附录 A"],
                ["国家标准", "GB/T 45031—2024 海草床生态修复监测与效果评估技术指南",
                 "现行，2025-07-01 实施", "第 6～8 章、表 1～5、公式(1)～(5)"],
                ["行业标准", "HY/T 0455.1—2024 海洋生态修复成效评估技术规范 第1部分：总则",
                 "现行（本地文件为报批稿）", "评估结构与报告大纲；本期未启用其综合评级"],
                ["项目资料", "项目目标、站位与样方、调查期次、施工管护与事件、栽植批次复查、影像索引",
                 "项目台账", "目标值、区域角色、期次、事件与影像元数据"],
            ],
            widths=[2.2, 7.0, 3.2, 3.5],
            aligns=["center", "left", "left", "left"],
            note="HY/T 0455.1 本地文件为报批稿，公式变量在文本中已丢失，正式评级前须取得现行正式版全文并逐式复核（见附录 D）。",
        )

        self._h("1.3　评估重点与时段", 2)
        self._p("按方案要求，成效评估须分别回答四个问题，不得相互替代：")
        for text in (
            "工程完成情况：实施了什么、与批准方案是否一致；",
            "目标实现程度：监测值与批准目标相差多少；",
            "生态状态变化：与本底相比改善或退化了多少；",
            "措施贡献：观察到的变化有多少可合理归因于修复措施。",
        ):
            self._bullet(text)
        self._p(
            "本期可完整回答第（2）（3）项；第（1）项依据栽植批次复查与施工管护记录作定性说明；"
            "第（4）项以对照区前后变化作有限校正（海草盖度修复率），因对照区扰动记录缺失，"
            "归因强度定为中等，不作因果结论。")

        # 2 项目情况
        self._h("2　评估区与项目情况", 1)
        self._h("2.1　项目与修复单元", 2)
        units = sorted({s.unit for s in ctx.stations.values()})
        zone_counts = {}
        for station in ctx.stations.values():
            zone_counts[(station.unit, station.zone.value)] = zone_counts.get((station.unit, station.zone.value), 0) + 1
        rows = [
            ["M", "红树林", "补植、标记群体跟踪", f"{ctx.stations['M01'].section} 等 2 个断面",
             f"{zone_counts.get(('M', '修复区'), 0)} 个站位"],
            ["SR", "海草床", "移植", "3 条断面", f"{zone_counts.get(('SR', '修复区'), 0)} 个站位"],
        ]
        self._table("修复单元与站位构成", ["单元", "生态系统", "修复措施", "断面", "站位"],
                    rows, widths=[1.8, 2.6, 4.6, 3.6, 3.3],
                    aligns=["center", "center", "left", "left", "center"],
                    note=f"对照区（SC）{zone_counts.get(('SR', '对照区'), 0)} 个站位、参照区（SF）"
                         f"{zone_counts.get(('SR', '参照区'), 0)} 个站位，均用于海草床对比。")

        self._h("2.2　修复目标", 2)
        self._p("项目批准目标见表 3。目标来源与考核时点逐条登记，未批准目标不参与判级。")
        self._table(
            "项目修复目标",
            ["单元", "指标", "方向", "目标值", "单位", "考核时点", "依据"],
            [[t.unit, t.indicator, t.direction, f"{t.value:g}", t.unit_text, t.deadline, t.basis]
             for t in ctx.targets],
            widths=[1.3, 4.6, 1.2, 1.6, 1.4, 2.4, 3.4],
            aligns=["center", "left", "center", "right", "center", "center", "left"],
        )

        self._h("2.3　监测期次与站位", 2)
        rows = []
        for code in campaigns:
            camp = ctx.campaigns[code]
            rows.append([code, camp.stage, "、".join(ctx.campaign_dates.get(code, [])),
                         f"{len(ctx.stations)}", camp.datum])
        self._table("调查期次", ["期次", "阶段", "调查日期", "站位数", "坐标基准"],
                    rows, widths=[1.6, 2.0, 7.4, 1.8, 3.1],
                    aligns=["center", "center", "left", "center", "center"],
                    note="每期次内的 3 个日期为同一期次的三次复测，统计时先按站位取平均，不作为独立样本。")

        # 3 数据与方法
        self._h("3　数据与方法", 1)
        self._h("3.1　数据来源与构成", 2)
        self._p(
            f"本期共接入标准报表 {len(pack.dataset.files)} 份，解析出标准观测 "
            f"{len(pack.dataset.observations)} 条。报表按 Sheet2 的 STANDARD_ID 认表型，"
            f"列名逐列校验，不按文件名推断。")
        grouped: dict[tuple, list] = {}
        for meta in pack.dataset.files:
            grouped.setdefault((meta["title"], meta["standard_id"]), []).append(meta)
        rows = []
        for (title, sid), metas in sorted(grouped.items(), key=lambda kv: kv[0][1]):
            campaigns_text = "、".join(sorted({m["campaign"] for m in metas}))
            rows.append([str(sid), title.split("—")[-1].strip(), campaigns_text, str(len(metas))])
        self._table("本期接入的标准报表", ["STANDARD_ID", "报表名称", "期次", "份数"],
                    rows, widths=[2.6, 7.4, 3.6, 2.3],
                    aligns=["center", "left", "left", "center"],
                    note=f"项目已清点标准报表模板 {pack.coverage['通用模板总数']} 份，"
                         f"本期建立列映射的表型 {pack.coverage['已登记表型']} 种。")

        self._h("3.2　数据质量检查", 2)
        qc = pack.qc
        self._table(
            "数据质量检查结果统计",
            ["级别", "数量", "说明"],
            [
                ["错误（阻断）", str(qc["error"]), "值域越界、列名不符等，阻断相应指标计算"],
                ["警告", str(qc["warn"]), "站位不匹配、复测缺失、日期异常等，限定解释范围"],
                ["提示", str(qc["info"]), "左删失（未检出）、多行记录合并等，需在报告中说明"],
                ["合计", str(qc["total"]), "—"],
            ],
            widths=[3.0, 1.8, 11.1],
            aligns=["center", "center", "left"],
            note="异常值仅标记并解释，不自动删除；任何剔除须保存规则及其对结果的影响。",
        )
        if pack.issues:
            rows = []
            for issue in pack.issues:
                rows.append([issue.severity.value, issue.code, issue.message,
                             issue.locator.summary(3) if issue.locator else "—"])
            self._table("数据质量问题清单（摘要）", ["级别", "代码", "问题描述", "位置"],
                        rows, widths=[1.5, 3.4, 7.4, 3.6],
                        aligns=["center", "left", "left", "left"],
                        note="完整清单及处理建议见附录 C。")

        self._h("3.3　统计与聚合口径", 2)
        self._p("本报告全部区域统计值按以下两级口径计算，与方法要求一致：")
        for text in (
            "同一期次内，固定站位的多次复测先取算术平均，视为该站位的一个观测值；",
            "分区（修复区、对照区、参照区）内各站位等权平均，不按样方数或面积加权；",
            "同站位的多次复测不视为独立样本，不据此计算自由度或统计显著性；",
            "面积数据取报表表头值，每期读取一次，不按样方累加。",
        ):
            self._bullet(text)

        self._h("3.4　可比性记录", 2)
        rows = []
        for indicator, comp in pack.comps.items():
            if indicator not in {"seagrass.coverage", "seagrass.shoot_density",
                                 "mangrove.total_density", "benthos.density"}:
                continue
            detail = "；".join(f"{n}{'通过' if ok else '未通过'}" for n, ok, _ in comp.checks)
            rows.append([indicator, "通过" if comp.passed else "未通过", detail])
        self._table("主要指标可比性检查", ["指标", "结论", "检查项"],
                    rows, widths=[5.0, 1.8, 9.1],
                    aligns=["left", "center", "left"],
                    note="可比性未通过的指标不得直接进入综合评级。")

        # 4 监测结果
        self._h("4　监测结果", 1)
        self._h("4.1　海草床植被", 2)
        cov = pack.aggs.get("seagrass.coverage", {})
        rows = []
        for zone in ("SR", "SC", "SF"):
            cells = []
            for code in campaigns:
                agg = cov.get(code, {}).get(zone)
                cells.append("—" if not agg or agg.value is None else f"{agg.value:.2f}")
            rows.append([{"SR": "修复区", "SC": "对照区", "SF": "参照区"}[zone]] + cells +
                        [f"{cov[last][zone].n_station}" if cov.get(last, {}).get(zone) else "—"])
        zone_widths = [3.0] + [round((TEXT_WIDTH_CM - 3.0 - 3.1) / len(campaigns), 2)] * len(campaigns) + [3.1]
        self._table(
            "海草盖度分区分期统计（%）",
            ["区域"] + [f"{c}（{ctx.campaigns[c].stage}）" for c in campaigns] + ["末期站位数"],
            rows, widths=zone_widths,
            aligns=["center"] + ["center"] * (len(campaigns) + 1),
            note="每格为区域等权平均，原始值为各站位三次复测均值。",
        )

        fig1 = charts.grouped_bar(
            self.figure_dir / "fig1_seagrass_coverage.png",
            [f"{c}（{ctx.campaigns[c].stage}）" for c in campaigns],
            {"修复区": [cov[c]["SR"].value for c in campaigns],
             "对照区": [cov[c]["SC"].value for c in campaigns],
             "参照区": [cov[c]["SF"].value for c in campaigns]},
            "盖度（%）", target=50.0, target_label="项目目标")
        self._figure(fig1, "海草盖度分区分期变化与项目目标")

        self._h("4.2　红树林", 2)
        mg_area = pack.results.get("MG-01")
        area_series = mg_area.inputs.get("分期", {}) if mg_area else {}
        rows = []
        for code in campaigns:
            rows.append([code, f"{area_series.get(code, float('nan')):.2f}" if code in area_series else "—"])
        self._table("红树林覆盖面积分期统计（hm²）", ["期次", "表面积"],
                    rows, widths=[4.0, 6.0], aligns=["center", "center"],
                    note="取各期红树林群落报表表头「红树林总面积」。")

        fig2 = charts.grouped_bar(
            self.figure_dir / "fig2_mangrove_area.png",
            [f"{c}（{ctx.campaigns[c].stage}）" for c in campaigns],
            {"红树林面积": [area_series.get(c, 0.0) for c in campaigns]},
            "面积（hm²）", target=1.2, target_label="项目目标")
        self._figure(fig2, "红树林覆盖面积分期变化与项目目标")

        rows = [
            ["首批栽植群体", "6 个站位合并", f"{pack.results['MG-04'].display}",
             f"{pack.results['MG-05'].display}"],
        ]
        if "MG-08" in pack.results:
            rows.append(["补植批次（南片）", "M04～M06 独立标记", pack.results["MG-08"].display, "—"])
        if "MG-09" in pack.results:
            inputs = pack.results["MG-09"].inputs
            rows.append(["分片（北片 M01～M03）", "首批子集",
                         f"{inputs['北片（M01-M03）']:.2f}%", "—"])
            rows.append(["分片（南片 M04～M06）", "首批子集",
                         f"{inputs['南片（M04-M06）']:.2f}%", "—"])
        self._table("红树林苗木成活与保存情况", ["统计口径", "范围", "成活率", "保存率"],
                    rows, widths=[4.6, 5.0, 3.2, 3.1],
                    aligns=["left", "left", "center", "center"],
                    note="成活率与保存率分别建立字段与算法；补植批次为独立标记群体，不得并入首批存活数。")

        self._h("4.3　影像与报表核对", 2)
        im = pack.results.get("IM-01")
        if im:
            rasters = list(im.inputs.get("各期影像面积_hm2", {}).items())
            self._p(
                "对红树林单元各期分类栅格按「类别 1 = 红树林」逐像元统计，像元面积 1 m²，"
                "并将结果与同期报表表头面积逐期比对。")
            rows = [[c, f"{img:.2f}", f"{im.inputs['各期表头面积_hm2'].get(c, float('nan')):.2f}",
                     "一致" if abs(img - im.inputs["各期表头面积_hm2"].get(c, -1)) < 1e-6 else "不一致"]
                    for c, img in rasters]
            self._table("红树林面积影像与报表核对（hm²）", ["期次", "影像核算", "报表表头", "比对结论"],
                        rows, widths=[3.0, 4.0, 4.0, 4.9],
                        aligns=["center", "center", "center", "center"],
                        note="栅格文件未内嵌地理参考，坐标系与像元大小取自影像索引台账；"
                             "正式核算应以带地理参考与精度报告的成果为准。")
            self._p(
                "本期影像为程序合成的模拟分类栅格，仅用于验证「影像—报表」交叉核对流程，"
                "不作为面积认定依据。无定位的浏览图不具备比例尺与坐标，只能用于定性阅图，"
                "不能用于面积量算。")
        else:
            self._p("本期未提供可核算的影像成果：缺少带坐标系与像元大小的分类栅格，"
                    "面积以报表表头值为准，影像只作定性阅图，不作为面积认定依据。")

        # 5 效果评估
        self._h("5　修复效果评估", 1)
        self._h("5.1　海草床", 2)
        self._p(
            "海草床按 GB/T 45031—2024 分别评估恢复率与修复率。两者的区别是：恢复率只比较现状与目标值，"
            "修复率还要扣除对照区的同期自然变化，因此修复率更能反映措施本身的净效果。二者不得混用同一定级表述。")
        rows = [
            ["盖度恢复率", pack.results["SG-02"].display, pack.results["SG-02"].grade or "—",
             "GB/T 45031—2024 公式(1)、表3"],
            ["盖度修复率", pack.results["SG-03"].display, pack.results["SG-03"].grade or "—",
             "GB/T 45031—2024 公式(4)、表3"],
            ["植被恢复率评估指数", "不能计算",
             "—", "公式(2)、表2（要求三项指标齐全）"],
            ["茎枝密度恢复率", "不能计算", "—", "公式(1)（缺目标值）"],
        ]
        self._table("海草床修复效果评估结果", ["评估项", "结果", "等级", "依据"],
                    rows, widths=[4.4, 3.2, 2.4, 5.9],
                    aligns=["left", "center", "center", "left"])
        sg03, sg06 = pack.results["SG-03"], pack.results["SG-06"]
        if sg06.inputs:
            self._p(
                f"修复区海草盖度由本底的 {_g(sg06.inputs.get('本底值'))}% 增至 "
                f"{_g(sg06.inputs.get('现值'))}%，增加 {_g(sg06.value)} 个百分点。")
        if sg03.status == Status.OK and sg03.inputs:
            self._p(
                f"同期对照区由 {_g(sg03.inputs.get('对照区本底 Vco'))}% 变为 "
                f"{_g(sg03.inputs.get('对照区现值 Vc'))}%，存在轻微自然上升。")
            self._p(
                f"按公式(4) 扣除对照区变化后，修复率 {sg03.display} 低于恢复率 "
                f"{pack.results['SG-02'].display}，说明部分改善来自区域自然波动而非修复措施，"
                "评估时不应以恢复率单独证明措施有效。")
        else:
            self._p(f"修复率不能计算：{sg03.reason or '资料条件不满足公式(4)要求'}。"
                    "此时只能依据恢复率表述现状与目标的差距，不得声称已完成有对照的贡献评估。")
        self._p(
            "植被恢复率评估指数不能形成：表 2 固定要求分布面积、盖度、茎枝密度三项，"
            "本期既无海草分布面积监测值，也无茎枝密度目标值。按方案要求，不以其余分项重新归一后"
            "冒充完整指数，相应分项结果单列。")

        self._h("5.2　红树林", 2)
        rows = []
        for rid, basis in (("MG-02", "面积"), ("MG-06", "成活率"), ("MG-07", "保存率")):
            result = pack.results.get(rid)
            if not result:
                continue
            unit_text = result.inputs.get("目标单位", "")
            rows.append([basis, f"{_g(result.inputs.get('监测值'))}{unit_text}",
                         f"{_g(result.inputs.get('目标值'))}{unit_text}",
                         result.display, result.grade or "—", result.grade_basis])
        self._table("红树林生态修复目标实现程度", ["指标", "监测值", "目标值", "实现程度", "等级", "判级依据"],
                    rows, widths=[2.0, 2.8, 2.8, 2.4, 2.0, 3.9],
                    aligns=["left", "center", "center", "center", "center", "left"],
                    note="判级按 GB/T 45140—2025 表1：正向指标 >90% 为实现、70%～90% 为基本实现、<70% 为未实现；"
                         "负向指标 <110% 为实现、110%～130% 为基本实现、>130% 为未实现。")
        mg03 = pack.results.get("MG-03")
        if mg03 and mg03.inputs:
            self._p(
                f"红树林覆盖面积由本底 {_g(mg03.inputs.get('本底值'))} hm² 增至 "
                f"{_g(mg03.inputs.get('现值'))} hm²，增加 {_g(mg03.value)} hm²；"
                f"目标实现程度 {pack.results['MG-02'].display}，超过 90% 界限，按表 1 判为「"
                f"{pack.results['MG-02'].grade}」。")
        self._p(
            "成活率与保存率分开计算：成活率对应 2025 年复查，保存率对应 2026 年复查，"
            "两者均以同一批固定标记群体为分母，口径一致，可比。补植批次单独列出，未计入首批。")
        if "MG-09" in pack.results:
            inputs = pack.results["MG-09"].inputs
            self._p(
                f"分片看，北片成活率 {inputs['北片（M01-M03）']:.2f}%、南片 "
                f"{inputs['南片（M04-M06）']:.2f}%，南片明显偏低。结合施工期风浪巡查记录与南片补植安排，"
                "建议将南片列为下一期优先复查与管护片区。")

        self._h("5.3　未评估项与资料缺口", 2)
        self._p("以下评估项因资料不满足标准要求，本期不给出数值结论，逐项列明阻断内容与补充途径。")
        self._table("未评估项与资料缺口清单", ["缺失项", "阻断内容", "影响", "建议提供方"],
                    [[g.item, g.blocks, g.effect, g.owner] for g in pack.gaps],
                    widths=[4.0, 4.2, 4.6, 3.1],
                    aligns=["left", "left", "left", "left"])
        self._p(
            "项目综合成效评级不输出：HY/T 0455.1—2024 第 8.3 条要求生态类与效益类按 0.7:0.3 加权，"
            "而本期效益类所需的社会满意度调查表（不少于 60 份，专家不少于 20%）、经济效益调查表"
            "（不少于 10 份）、验收当年人均 GDP 及单位面积生态系统服务价值参数均缺失。"
            "按方案要求不补分、不重赋权，也不以局部生态结果冒充项目综合得分。")

        # 6 结论与建议
        self._h("6　结论与建议", 1)
        self._h("6.1　主要结论", 2)
        for claim in pack.claims:
            self._p(f"（{claim.claim_id}）{claim.text}")

        self._h("6.2　建议", 2)
        for text in (
            "补充三期海草分布面积与茎枝密度目标值，使表 2 三项指标齐备后重算植被恢复率评估指数；",
            "补做社会满意度与经济效益调查，或由建设单位书面明确本期不开展项目综合评级；",
            "将红树林南片列为下一期优先复查与管护片区，并记录补植批次与首批的分别存活情况；",
            "补充对照区选取理由与同期扰动记录，以提升修复率结果的归因强度；",
            "取得 HY/T 0455.1—2024 现行正式版全文并逐式复核后，再启用正式综合评级；",
            "按 GB/T 45140—2025 附录 A 补齐树栖软体动物、鸟类与鱼类浮游生物监测，完善动物群落结论。",
        ):
            self._bullet(text)

        # 7 限制
        self._h("7　数据质量与限制说明", 1)
        for text in (
            "本报告数据为按标准报表格式构造的模拟数据，仅用于验证评估流程与计算口径，"
            "不代表任何真实项目的生态状况。",
            "评估依据中 HY/T 0455.1 为本地报批稿，其公式变量在文本中已丢失，本期未据此计算任何数值。",
            "海草床综合恢复率（表 4 十三项）未计算，原因是绝大多数指标缺目标值；"
            "仅计算有目标值的单项指标。",
            "修复率已按公式(4) 扣除对照区变化，但对照区是否受同一工程影响缺少记录，"
            "归因强度定为中等，不作因果表述。",
            "影像仅用于交叉核对流程验证；分类栅格未内嵌地理参考，面积结果以报表表头为准。",
            "标准文本中存在若干歧义（见附录 D），本报告的处理方式已逐条声明，"
            "正式报送前须经专业复核确认。",
        ):
            self._bullet(text)

    # -- 附录 ---------------------------------------------------------------
    def _appendix(self) -> None:
        pack = self.pack
        self._h("附录 A　指标计算附表", 1)
        self._p("下表逐个列出评估结果的计算依据、输入与输出，供复核复算。", indent=True)
        rows = []
        for rid, result in sorted(pack.results.items()):
            rows.append([rid, result.label, result.formula or "—", result.display,
                         result.status.value, result.clause or "—"])
        self._table("评估结果与计算依据", ["编号", "指标", "公式", "结果", "状态", "条款依据"],
                    rows, widths=[1.4, 3.8, 3.0, 2.3, 2.2, 3.2],
                    aligns=["center", "left", "left", "center", "center", "left"], size=9)

        self._h("附录 B　证据目录", 1)
        self._p("每个评估结果逐条列出其原始来源，可据此直接定位到文件、工作表与单元格。"
                "完整相对路径与完整哈希保存在同目录 facts.json 中。", indent=True)
        rows, seen = [], set()
        for rid, result in sorted(pack.results.items()):
            for locator in result.evidence:
                key = (rid, locator.file, locator.sheet)
                if key in seen:
                    continue
                seen.add(key)
                short = (locator.file
                         .replace("01_项目输入/", "")
                         .replace("/监测原表/", "/"))
                cells = "、".join(locator.cells[:6]) if locator.cells else "—"
                if len(locator.cells) > 6:
                    cells += f" 等 {len(locator.cells)} 处"
                rows.append([rid, result.label, short, locator.sheet or "—",
                             cells, locator.sha256[:8]])
        self._table("结果—来源对照表", ["结果编号", "指标", "文件（省略 01_项目输入 前缀）",
                                    "工作表", "单元格", "哈希前8位"],
                    rows, widths=[1.5, 3.3, 4.6, 1.5, 3.2, 1.8],
                    aligns=["center", "left", "left", "center", "left", "center"],
                    note="同一结果在同一文件同一工作表内的多个单元格合并为一行。", size=9)

        self._h("附录 C　数据质量问题清单", 1)
        rows = [[i.severity.value, i.code, i.message,
                 i.locator.summary(3) if i.locator else "—", i.suggestion or "—"]
                for i in pack.issues]
        self._table("数据质量问题及处理建议", ["级别", "代码", "问题描述", "位置", "处理建议"],
                    rows or [["—", "—", "未发现问题", "—", "—"]],
                    widths=[1.3, 4.0, 5.0, 3.0, 2.6],
                    aligns=["center", "left", "left", "left", "left"], size=9)

        self._h("附录 D　标准歧义与待澄清事项", 1)
        self._p("以下事项为标准文本自身存在的歧义或笔误，本报告已声明处理方式，须经专业复核确认后固化。", indent=True)
        from .rules import OPEN_QUESTIONS
        rows = [[q["id"], q["clause"], q["text"]] for q in OPEN_QUESTIONS]
        self._table("待澄清事项登记", ["编号", "条款", "问题与本期处理方式"],
                    rows, widths=[1.5, 3.4, 11.0],
                    aligns=["center", "left", "left"])
