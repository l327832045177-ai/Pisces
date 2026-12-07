# -*- coding: utf-8 -*-
"""
按拆解出的 spec 渲染 Word 文档
------------------------------------------------
用法: python render_docx.py <spec.json> <values.json> <out.docx>

values.json: {"f1": "3", "f2": "2026", ...}
spec 里的文本块含 {{fN}} 占位符；未提供值的沿用 sample，并用【】标出，
便于用户在 Word 里一眼看到还没填的地方。
"""
import json
import os
import re
import sys

from docx import Document
from docx.shared import Pt, RGBColor
from docx.enum.text import WD_ALIGN_PARAGRAPH, WD_TAB_ALIGNMENT
from docx.enum.section import WD_ORIENT
from docx.oxml.ns import qn
from docx.oxml import OxmlElement

TIMES = 'Times New Roman'
PLACEHOLDER = re.compile(r'\{\{(f\d+)\}\}')

SUCCESSORS_PBDR = (
    'w:shd', 'w:tabs', 'w:suppressAutoHyphens', 'w:kinsoku', 'w:wordWrap',
    'w:overflowPunct', 'w:topLinePunct', 'w:autoSpaceDE', 'w:autoSpaceDN',
    'w:bidi', 'w:adjustRightInd', 'w:snapToGrid', 'w:spacing', 'w:ind',
    'w:contextualSpacing', 'w:mirrorIndents', 'w:suppressOverlap', 'w:jc',
    'w:textDirection', 'w:textAlignment', 'w:textboxTightWrap', 'w:outlineLvl',
    'w:divId', 'w:cnfStyle', 'w:rPr', 'w:sectPr', 'w:pPrChange',
)


def add_run(p, text, ea, size, bold=False, color=None, ascii_font=TIMES,
            spacing=None, underline=False):
    r = p.add_run(text)
    r.font.size = Pt(size)
    r.font.bold = bold
    r.font.name = ascii_font
    if underline:
        r.font.underline = True
    rPr = r._element.get_or_add_rPr()
    rFonts = rPr.find(qn('w:rFonts'))
    if rFonts is None:
        rFonts = OxmlElement('w:rFonts')
        rPr.insert(0, rFonts)
    rFonts.set(qn('w:ascii'), ascii_font)
    rFonts.set(qn('w:hAnsi'), ascii_font)
    rFonts.set(qn('w:eastAsia'), ea)
    rFonts.set(qn('w:cs'), ascii_font)
    if color and color.upper() not in ('#000000', '#373737'):
        r.font.color.rgb = RGBColor.from_string(color.lstrip('#').upper())
    if spacing:
        sp = OxmlElement('w:spacing')
        sp.set(qn('w:val'), str(int(round(spacing * 20))))
        rPr.insert_element_before(
            sp, 'w:w', 'w:kern', 'w:position', 'w:sz', 'w:szCs', 'w:highlight',
            'w:u', 'w:effect', 'w:bdr', 'w:shd', 'w:fitText', 'w:vertAlign',
            'w:rtl', 'w:cs', 'w:em', 'w:lang', 'w:eastAsianLayout',
            'w:specVanish', 'w:oMath')
    return r


def para_border(p, color='000000', size=1.0, val='single', pos='bottom', space=1):
    pPr = p._p.get_or_add_pPr()
    pbdr = pPr.find(qn('w:pBdr'))
    if pbdr is None:
        pbdr = OxmlElement('w:pBdr')
        pPr.insert_element_before(pbdr, *SUCCESSORS_PBDR)
    edge = OxmlElement('w:' + pos)
    edge.set(qn('w:val'), val)
    edge.set(qn('w:sz'), str(int(round(size * 8))))
    edge.set(qn('w:space'), str(space))
    edge.set(qn('w:color'), color.lstrip('#').upper())
    pbdr.append(edge)


ALIGN = {
    'left': WD_ALIGN_PARAGRAPH.LEFT,
    'center': WD_ALIGN_PARAGRAPH.CENTER,
    'right': WD_ALIGN_PARAGRAPH.RIGHT,
    'justify': WD_ALIGN_PARAGRAPH.JUSTIFY,
}


def _cell_borders(cell, color='000000', size=1.0):
    tcPr = cell._tc.get_or_add_tcPr()
    borders = OxmlElement('w:tcBorders')
    for edge in ('top', 'left', 'bottom', 'right'):
        e = OxmlElement('w:' + edge)
        e.set(qn('w:val'), 'single')
        e.set(qn('w:sz'), str(int(round(size * 8))))
        e.set(qn('w:space'), '0')
        e.set(qn('w:color'), color)
        borders.append(e)
    tcPr.append(borders)


def _fill_cell(cell, text, size, bold, color):
    """合并单元格会把各格内容拼成多段，这里只留第一段并重写文字。"""
    paras = cell.paragraphs
    for extra in list(paras)[1:]:
        extra._element.getparent().remove(extra._element)
    para = paras[0]
    for r in list(para.runs):
        r._element.getparent().remove(r._element)
    para.alignment = WD_ALIGN_PARAGRAPH.CENTER
    para.paragraph_format.space_before = Pt(0)
    para.paragraph_format.space_after = Pt(0)
    para.paragraph_format.line_spacing = Pt(size * 1.05)
    add_run(para, text, '宋体', size, bold=bold, color=color)
    cell.vertical_alignment = 1


def table_matrix(b):
    """把 table 块统一成二维矩阵：[[行1列1, 行1列2], ...]。

    兼容两种写法：老的 cells/rowSpan 结构，和新的纯数据矩阵。
    """
    raw = b.get('rows') or []
    if not raw:
        return []
    if not isinstance(raw[0], dict):
        return [[('' if c is None else str(c)) for c in row] for row in raw]

    out = []
    pending = {}          # 列 -> 剩余要补的跨度与文字
    for row in raw:
        ci = 0
        cells = []
        row_cells = row.get('cells') or []
        pos = 0
        while pos < len(row_cells) or ci in pending:
            if ci in pending:
                left, text = pending[ci]
                cells.append(text)
                if left <= 1:
                    del pending[ci]
                else:
                    pending[ci] = (left - 1, text)
                ci += 1
                continue
            spec0 = row_cells[pos] if pos < len(row_cells) else None
            pos += 1
            if spec0 is None:
                break
            if isinstance(spec0, str):
                cells.append(spec0)
                ci += 1
                continue
            text = str(spec0.get('text', ''))
            rspan = max(1, int(spec0.get('rowSpan') or 1))
            cspan = max(1, int(spec0.get('colSpan') or 1))
            for _ in range(cspan):
                while ci in pending:
                    left, ptxt = pending[ci]
                    cells.append(ptxt)
                    if left <= 1:
                        del pending[ci]
                    else:
                        pending[ci] = (left - 1, ptxt)
                    ci += 1
                cells.append(text)
                if rspan > 1:
                    pending[ci] = (rspan - 1, text)
                ci += 1
        out.append(cells)
    width = max((len(r) for r in out), default=0)
    return [r + [''] * (width - len(r)) for r in out]


def _mask_table_cell_text(val):
    s = str(val or '').strip()
    if not s:
        return ''
    if set(s) <= {'＿', '_'}:
        return s
    return '＿' * max(2, min(8, len(s)))


def render_table(doc, b, master=False):
    """按 spec 的 table 块生成 Word 表格；支持显式多列/表头合并及首列自动合并。"""
    data = table_matrix(b)
    if not data:
        return None
    nrows = len(data)
    ncols = max(len(r) for r in data)
    header_rows = int(b.get('headerRows') or 1)
    raw_fixed = b.get('fixedCols')
    fixed_cols = set(int(x) for x in raw_fixed) if isinstance(raw_fixed, list) else {0}
    empty_cols = set(int(x) for x in (b.get('emptyCols') or []))
    mask_cells = bool(master and b.get('tableMode') != 'fixed')

    table = doc.add_table(rows=nrows, cols=max(1, ncols))
    table.autofit = False
    total_w = max(40.0, float(b.get('x1') or 520.0) - float(b.get('x0') or 76.0))
    widths = list(b.get('colWidths') or [total_w / max(1, ncols)] * ncols)
    while len(widths) < ncols:
        widths.append(widths[-1])
    if len(widths) > ncols:
        widths = widths[:ncols]
    size = b.get('fontSize') or 10.5
    color = (b.get('borderColor') or '#000000').lstrip('#').upper()
    edge = (b.get('borderSize') or 0.75)

    tblPr = table._tbl.tblPr
    mar = OxmlElement('w:tblCellMar')
    for side in ('top', 'bottom', 'left', 'right'):
        e = OxmlElement('w:' + side)
        e.set(qn('w:w'), '0' if side in ('top', 'bottom') else '40')
        e.set(qn('w:type'), 'dxa')
        mar.append(e)
    tblPr.append(mar)

    for ri in range(nrows):
        header = ri < header_rows
        for ci in range(ncols):
            cell = table.cell(ri, ci)
            raw_txt = data[ri][ci] if ci < len(data[ri]) else ''
            is_dyn_slot = (mask_cells and not header and ci not in fixed_cols
                           and ci not in empty_cols and raw_txt.strip() != '')
            txt = _mask_table_cell_text(raw_txt) if is_dyn_slot else raw_txt
            cell_color = '#1D6FE9' if is_dyn_slot else None
            _fill_cell(cell, txt, size, header, cell_color)
            _cell_borders(cell, color=color, size=edge)

    merges = b.get('merges')
    max_merges_row = max((int(m.get('r1', 0)) for m in (merges or []) if isinstance(m, dict)), default=-1)
    if isinstance(merges, list) and merges and max_merges_row < nrows:
        occupied = set()
        for m in merges:
            if not isinstance(m, dict):
                continue
            r0 = max(0, min(nrows - 1, int(m.get('r0', 0))))
            c0 = max(0, min(ncols - 1, int(m.get('c0', 0))))
            r1 = max(r0, min(nrows - 1, int(m.get('r1', r0))))
            c1 = max(c0, min(ncols - 1, int(m.get('c1', c0))))
            if r0 == r1 and c0 == c1:
                continue
            coords = [(rr, cc) for rr in range(r0, r1 + 1) for cc in range(c0, c1 + 1)]
            if any(rc in occupied for rc in coords):
                continue
            occupied.update(coords)
            try:
                merged = table.cell(r0, c0).merge(table.cell(r1, c1))
                raw_m = data[r0][c0]
                is_dyn_m = (mask_cells and r0 >= header_rows and c0 not in fixed_cols
                            and c0 not in empty_cols and raw_m.strip() != '')
                _fill_cell(merged, _mask_table_cell_text(raw_m) if is_dyn_m else raw_m,
                           size, r0 < header_rows, '#1D6FE9' if is_dyn_m else None)
                _cell_borders(merged, color=color, size=edge)
            except Exception:
                pass
    else:
        # 表头横向合并相同相邻单元格（如「预报海区及时段」跨前两列）
        for ri in range(min(header_rows, nrows)):
            ci = 0
            while ci < ncols:
                cj = ci + 1
                while cj < ncols and data[ri][cj] == data[ri][ci] and data[ri][ci] != '':
                    cj += 1
                if cj - ci > 1:
                    merged = table.cell(ri, ci).merge(table.cell(ri, cj - 1))
                    _fill_cell(merged, data[ri][ci], size, True, None)
                    _cell_borders(merged, color=color, size=edge)
                ci = cj
        # 首列相同值纵向合并（岸段/海域/时效分组列）
        if b.get('mergeFirstCol', True) and ncols:
            ri = header_rows
            while ri < nrows:
                rj = ri + 1
                while rj < nrows and data[rj][0] == data[ri][0] and data[ri][0] != '':
                    rj += 1
                if rj - ri > 1:
                    merged = table.cell(ri, 0).merge(table.cell(rj - 1, 0))
                    _fill_cell(merged, data[ri][0], size, False, None)
                    _cell_borders(merged, color=color, size=edge)
                ri = rj

    for ci, w in enumerate(widths):
        for ri in range(nrows):
            try:
                table.cell(ri, ci).width = Pt(w)
            except Exception:
                pass

    from docx.enum.table import WD_ROW_HEIGHT_RULE
    # 行高优先用原稿反算值；没有就用字号的 1.5 倍。
    # 不能用「表高 ÷ 当前行数」——换过数据后行数变了，这个值会失真。
    per_row = float(b.get('rowHeight') or 0)
    if per_row <= 0:
        per_row = size * 1.5
    floor = max(10.0, size * 1.1)
    for ri, row in enumerate(table.rows):
        h = (b.get('rowHeights') or [])[ri] if isinstance(b.get('rowHeights'), list) else per_row
        if not h or h <= 0:
            continue
        row.height = Pt(max(floor, float(h)))
        row.height_rule = WD_ROW_HEIGHT_RULE.EXACTLY
    return table


# ---------------------------------------------------------------- 书签标记
_BM = {'id': 1000, 'pg': 0}


def _mark(element, name):
    """在元素前后各插一个书签，供 docx_blocks.py 把 XML 节点还原成块。"""
    _BM['id'] += 1
    bid = str(_BM['id'])
    start = OxmlElement('w:bookmarkStart')
    start.set(qn('w:id'), bid)
    start.set(qn('w:name'), name)
    end = OxmlElement('w:bookmarkEnd')
    end.set(qn('w:id'), bid)
    element.addprevious(start)
    element.addnext(end)


def mark_block(element, block_id):
    if block_id:
        _mark(element, '_blk_' + str(block_id))


def mark_page(element):
    _BM['pg'] += 1
    _mark(element, '_pg_%d' % _BM['pg'])


def render(spec, values, base_dir, out_path, doc_title='', master=False, slots=False):
    doc = Document()
    st = doc.styles['Normal']
    st.font.name = TIMES
    st.font.size = Pt(16)
    st.element.rPr.rFonts.set(qn('w:eastAsia'), '仿宋')

    page = (spec.get('pages') or [{'width': 595.3, 'height': 841.9}])[0]
    W, H = page['width'], page['height']
    ml = spec.get('marginLeft', 76.0)
    mr = spec.get('marginRight', 76.0)
    text_w = W - ml - mr

    sec = doc.sections[0]
    sec.orientation = WD_ORIENT.PORTRAIT
    sec.page_width = Pt(W)
    sec.page_height = Pt(H)
    sec.left_margin = Pt(ml)
    sec.right_margin = Pt(mr)
    sec.top_margin = Pt(72)
    # 页底留白按内容的实际最低点放宽到 34~46pt：原稿里图注常常贴着页脚，
    # 死卡 60~72pt 会把它顶到下一页，连带后面的强制分页多出一页空白。
    lowest = 0.0
    for b in spec.get('blocks') or []:
        bot = b.get('ybot')
        if isinstance(bot, (int, float)) and bot > lowest:
            lowest = float(bot)
    if lowest > 0:
        bottom = min(46.0, max(34.0, H - lowest))
    else:
        bottom = float(spec.get('marginBottom') or 42)
    sec.bottom_margin = Pt(bottom)
    sec.header_distance = Pt(30)
    sec.footer_distance = Pt(min(28.0, max(6.0, bottom - 12.0)))

    if spec.get('headerRule'):
        hp = sec.header.paragraphs[0]
        hp.paragraph_format.line_spacing = Pt(1)
        para_border(hp, color=spec['headerRule'].get('color', '#808080'),
                    size=0.5, val='dotted', space=0)

    if any(p.get('pageNumber') for p in spec.get('pages', [])):
        fp = sec.footer.paragraphs[0]
        fp.alignment = WD_ALIGN_PARAGRAPH.CENTER
        fp.paragraph_format.line_spacing = Pt(12)
        r = fp.add_run()
        r.font.size = Pt(9)
        r.font.name = TIMES
        fld = OxmlElement('w:fldSimple')
        fld.set(qn('w:instr'), ' PAGE ')
        fp._p.append(fld)

    images = {im['id']: im for im in spec.get('images', [])}
    cur_page = None
    for b in spec.get('blocks', []):
        if b['kind'] == 'text':
            b_page = b.get('page', 1)
            b_size = float(b.get('size') or 12.0)
            new_page = cur_page is not None and b_page != cur_page
            pad = float(b.get('padTop') or 0.0)
            pad_in_flow = 0.0
            if pad > 0.5:
                if new_page:
                    # 分页处 Word 会忽略 spaceBefore，用定高空段落撑
                    spacer = doc.add_paragraph()
                    spacer.paragraph_format.page_break_before = True
                    spacer.paragraph_format.line_spacing = Pt(pad)
                    spacer.paragraph_format.space_before = Pt(0)
                    spacer.paragraph_format.space_after = Pt(0)
                    new_page = False
                else:
                    pad_in_flow = pad
            p = doc.add_paragraph()
            if new_page:
                p.paragraph_format.page_break_before = True
            cur_page = b_page

            pf = p.paragraph_format
            pf.alignment = ALIGN.get(b.get('align', 'left'), WD_ALIGN_PARAGRAPH.LEFT)
            pf.line_spacing = Pt(b.get('lineSpacing') or max(18.0, b_size * 1.6))
            pf.space_before = Pt((b.get('spaceBefore') or 0) + pad_in_flow)
            pf.space_after = Pt(0)
            pf.first_line_indent = Pt(b.get('indent') or 0)
            pf.widow_control = False

            font = b.get('font') or '宋体'
            ascii_font = TIMES if font not in (TIMES,) else TIMES
            segs = segments(b.get('text', ''), spec, values, master, b_size, slots)
            # 制表位一律锚定版心 [0, text_w]：模型抄来的 pos 是纸张绝对坐标，
            # 直接当制表位会跑到 marginLeft + pos，冲出纸边。
            ntabs = sum(piece.count('\t') for piece, _ in segs)
            if ntabs:
                pf.first_line_indent = Pt(0)
                pf.alignment = WD_ALIGN_PARAGRAPH.LEFT
                if ntabs == 1:
                    pf.tab_stops.add_tab_stop(Pt(text_w), WD_TAB_ALIGNMENT.RIGHT)
                else:
                    mid = round(text_w * 0.56, 1)
                    stops = b.get('tabStops') or []
                    if stops:
                        raw = float(stops[0].get('pos') or 0) - float(spec.get('marginLeft') or 0)
                        mid = max(text_w * 0.38, min(text_w * 0.68, raw)) if raw > 0 else mid
                    pf.tab_stops.add_tab_stop(Pt(round(mid, 1)), WD_TAB_ALIGNMENT.CENTER)
                    pf.tab_stops.add_tab_stop(Pt(text_w), WD_TAB_ALIGNMENT.RIGHT)
            spacing = (b['hscale'] - 1.0) * b_size if b.get('hscale') else None
            for seg, underlined in segs:
                add_run(p, seg, font, b_size, bold=b.get('bold', False),
                        color=b.get('color'), ascii_font=ascii_font,
                        spacing=spacing, underline=underlined)
            if b.get('rule'):
                para_border(p, color=b['rule'].get('color', '#000000'),
                            size=b['rule'].get('size', 1.0))
            mark_block(p._p, b.get('id'))

        elif b['kind'] == 'table':
            b_page = b.get('page', 1)
            new_page = cur_page is not None and b_page != cur_page
            if new_page:
                brk = doc.add_paragraph()
                brk.paragraph_format.page_break_before = True
                brk.paragraph_format.line_spacing = Pt(1)
                brk.paragraph_format.space_after = Pt(0)
            cur_page = b_page
            lead = doc.add_paragraph()
            lead.paragraph_format.space_before = Pt(b.get('spaceBefore') or 6)
            lead.paragraph_format.space_after = Pt(0)
            lead.paragraph_format.line_spacing = Pt(1)
            tbl = render_table(doc, b, master=master)
            if tbl is not None:
                mark_block(tbl._tbl, b.get('id'))
            tail = doc.add_paragraph()
            tail.paragraph_format.space_before = Pt(0)
            tail.paragraph_format.space_after = Pt(0)
            tail.paragraph_format.line_spacing = Pt(1)

        elif b['kind'] == 'image':
            img = images.get(b.get('imageId'))
            path = ''
            if img:
                path = img.get('assetPath') or ''
                if path and not os.path.isabs(path):
                    path = os.path.join(base_dir, path)
            if not path or not os.path.exists(path):
                if master:
                    # 母版里把缺口画成虚线框，标明这里要补图或补数据
                    width = max(60.0, b['x1'] - b['x0'])
                    height = max(40.0, b['ybot'] - b['ytop'])
                    p = doc.add_paragraph()
                    if cur_page is not None and b['page'] != cur_page:
                        p.paragraph_format.page_break_before = True
                    cur_page = b['page']
                    left = max(0.0, (b.get('x0') or ml) - ml)
                    pf = p.paragraph_format
                    pf.left_indent = Pt(left)
                    pf.right_indent = Pt(max(0.0, text_w - left - width))
                    pf.space_before = Pt(6)
                    pf.space_after = Pt(6)
                    pf.line_spacing = Pt(16)
                    pf.alignment = WD_ALIGN_PARAGRAPH.CENTER
                    for pos in ('top', 'bottom', 'left', 'right'):
                        para_border(p, color='#9AA7B4', size=0.75, val='dashed',
                                    space=6, pos=pos)
                    add_run(p, '〔此处待补图／补数据，制作时填入〕', '宋体', 10.5,
                            color='#8A97A6', ascii_font='宋体')
                    for _ in range(max(1, int(height / 22))):
                        p.add_run().add_break()
                    mark_block(p._p, b.get('id'))
                continue
            p = doc.add_paragraph()
            if cur_page is not None and b['page'] != cur_page:
                p.paragraph_format.page_break_before = True
            cur_page = b['page']
            from docx.enum.text import WD_LINE_SPACING
            img_w = max(24.0, float(b['x1'] - b['x0']))
            img_h = max(24.0, float((b.get('ybot') or 0) - (b.get('ytop') or 0)))
            # 判断是否为与标题/文字并排的侧边小图（如报头左侧二维码/台标）：
            # 若同一页存在文本块纵向高度与该图大幅重叠，且水平互不重叠，则改为页面绝对定位浮动图，不挤占正文行高
            side_float = False
            for tb in spec.get('blocks', []):
                if tb is b or tb.get('page') != b.get('page') or tb.get('kind') != 'text':
                    continue
                ty0 = float(tb.get('ytop') or 0)
                ty1 = float(tb.get('ybot') or (ty0 + float(tb.get('size') or 12)))
                ov_y = min(float(b.get('ybot') or 0), ty1) - max(float(b.get('ytop') or 0), ty0)
                horiz_sep = (float(b.get('x1') or 0) <= float(tb.get('x0') or 0) + 14.0
                             or float(b.get('x0') or 0) >= float(tb.get('x1') or 0) - 14.0)
                if ov_y > 6.0 and horiz_sep and img_w < text_w * 0.45:
                    side_float = True
                    break

            run = p.add_run()
            run.add_picture(path, width=Pt(img_w))
            if side_float:
                p.paragraph_format.space_before = Pt(0)
                p.paragraph_format.space_after = Pt(0)
                p.paragraph_format.line_spacing = Pt(1)
                try:
                    from lxml import etree as _et
                    drawing = run._r.find(qn('w:drawing'))
                    inline = drawing[0] if drawing is not None and len(drawing) else None
                    if inline is not None and inline.tag.endswith('inline'):
                        extent = inline.find('{http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing}extent')
                        docPr = inline.find('{http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing}docPr')
                        graphic = inline.find('{http://schemas.openxmlformats.org/drawingml/2006/main}graphic')
                        cx = extent.get('cx') if extent is not None else str(int(round(img_w * 12700)))
                        cy = extent.get('cy') if extent is not None else str(int(round(img_h * 12700)))
                        x_emu = int(round(float(b.get('x0') or ml) * 12700))
                        y_emu = int(round(float(b.get('ytop') or 60) * 12700))
                        anchor_xml = (
                            '<wp:anchor xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" '
                            'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" '
                            'distT="0" distB="0" distL="0" distR="0" simplePos="0" relativeHeight="251658240" '
                            'behindDoc="0" locked="0" layoutInCell="1" allowOverlap="1">'
                            '<wp:simplePos x="0" y="0"/>'
                            f'<wp:positionH relativeFrom="page"><wp:posOffset>{x_emu}</wp:posOffset></wp:positionH>'
                            f'<wp:positionV relativeFrom="page"><wp:posOffset>{y_emu}</wp:posOffset></wp:positionV>'
                            f'<wp:extent cx="{cx}" cy="{cy}"/>'
                            '<wp:effectExtent l="0" t="0" r="0" b="0"/>'
                            '<wp:wrapNone/>'
                            '</wp:anchor>'
                        )
                        anchor = _et.fromstring(anchor_xml)
                        if docPr is not None:
                            anchor.append(docPr)
                        cNv = _et.fromstring(
                            '<wp:cNvGraphicFramePr xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"/>'
                        )
                        anchor.append(cNv)
                        if graphic is not None:
                            anchor.append(graphic)
                        drawing.remove(inline)
                        drawing.append(anchor)
                except Exception:
                    pass
            else:
                p.paragraph_format.line_spacing_rule = WD_LINE_SPACING.SINGLE
                p.paragraph_format.space_before = Pt(b.get('spaceBefore') or 4)
                # 图片自带行距，段后再留白会把下面的图注顶下去
                p.paragraph_format.space_after = Pt(0)
                left_pad = max(0.0, (b.get('x0') or ml) - ml)
                p.paragraph_format.left_indent = Pt(left_pad)
                p.alignment = WD_ALIGN_PARAGRAPH.LEFT
                # 图与紧随其后的题注不许被拆到两页
                p.paragraph_format.keep_with_next = True
            mark_block(p._p, b.get('id'))

    if doc_title:
        doc.core_properties.title = doc_title
    doc.save(out_path)
    return out_path


def _raw_sample(spec, key):
    for f in spec.get('fields', []):
        if f['key'] == key:
            return f.get('sample') or ''
    return ''


def segments(text, spec, values, master, size=16.0, slots=False):
    """把一段带 {{fN}} 的文本切成 (文字, 是否下划线) 片段。

    master=True 时生成模板母版：每个字段都画成下划线并保留原值提示；
    master=False 时按实际值填充，没填的用【原值】标出来。
    """
    out = []
    last = 0
    for m in PLACEHOLDER.finditer(text):
        if m.start() > last:
            out.append((text[last:m.start()], False))
        key = m.group(1)
        sample = _raw_sample(spec, key)
        if slots:
            # 槽位模式：把 {{fN}} 原样留在 docx 里，制作时按字符串原地替换
            out.append((m.group(0), False))
        elif master:
            # 母版里字段位置留空：画一段下划线，上面不压字。
            # 用全角下划线字符而不是空格，空格在制表位/两端对齐下表现不稳。
            em = 0.0
            for ch in str(sample).replace('\t', '').replace(' ', ''):
                em += 0.52 if ord(ch) < 128 else 1.0
            # 和原值等宽：母版和成稿的换行位置才会一致，不会因为下划线变宽而多折一行
            n = max(2, int(round(em)))
            if '\t' in text:
                # 制表符行（报头/落款）三段必须同排，下划线不许超过 8 个全角
                n = min(8, n)
            out.append(('\uff3f' * n, False))
        else:
            value = values.get(key)
            if value not in (None, ''):
                out.append((str(value), False))
            else:
                # 没填出值就留一段等宽下划线，而不是【原值】——括弧会污染正文，
                # 也让人误以为那是印出来的字。缺哪些字段由 missing 清单告诉用户。
                em = 0.0
                for ch in str(sample).replace('\t', '').replace(' ', ''):
                    em += 0.52 if ord(ch) < 128 else 1.0
                out.append(('\uff3f' * max(2, int(round(em or 2))), False))
        last = m.end()
    if last < len(text):
        out.append((text[last:], False))
    return out or [(text, False)]


def _sample_of(spec, key):
    for f in spec.get('fields', []):
        if f['key'] == key:
            return '【%s】' % f['sample']
    return ''


if __name__ == '__main__':
    spec = json.load(open(sys.argv[1], encoding='utf-8'))
    vals_path = sys.argv[2]
    values = json.load(open(vals_path, encoding='utf-8')) if os.path.exists(vals_path) else {}
    base = os.path.dirname(os.path.abspath(sys.argv[1]))
    # 允许 spec 里的图片带绝对资产路径
    for im in spec.get('images', []):
        if im.get('assetPath') and not os.path.isabs(im['assetPath']):
            im['assetPath'] = os.path.join(base, im['assetPath'])
    mode = sys.argv[4] if len(sys.argv) > 4 else ''
    master = mode == 'master'
    slots = mode == 'slots'
    print('WROTE', render(spec, values, base, sys.argv[3], master=master, slots=slots))
