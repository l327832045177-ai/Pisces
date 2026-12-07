# -*- coding: utf-8 -*-
"""
原生 OpenXML (.docx) 零外部依赖引擎：
  1. scan   <source.docx> <out_dir>
     扫描 header / body / footer 的真实段落、表格（含无边框套表与预留空列）、插图，
     生成与前端 docx-preview sourceLocation 严格同构的 {part, xpath} 以及紧凑 digest。
  2. master <source.docx> <spec.json> <master.docx>
     在原 .docx ZIP 上原地将可变槽位替换为等宽下划线，100% 保留字体/版式/空列/空行/红头线。
  3. fill   <source.docx> <payload.json> <out.docx>
     在原 .docx ZIP 上原地回填字段值、数据表格与动态图片，零重排损耗直出成品。
"""
import copy
import json
import os
import re
import sys
import zipfile
from lxml import etree

W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
M = 'http://schemas.openxmlformats.org/officeDocument/2006/math'
A = 'http://schemas.openxmlformats.org/drawingml/2006/main'
WP = 'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing'
PIC = 'http://schemas.openxmlformats.org/drawingml/2006/picture'
MC = 'http://schemas.openxmlformats.org/markup-compatibility/2006'
V = 'urn:schemas-microsoft-com:vml'
W10 = 'urn:schemas-microsoft-com:office:word'
R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
REL_NS = 'http://schemas.openxmlformats.org/package/2006/relationships'

PREFIX = {
    W: 'w', M: 'm', A: 'a', WP: 'wp', PIC: 'pic', MC: 'mc', V: 'v',
}
NSMAP = {
    'w': W, 'm': M, 'a': A, 'wp': WP, 'pic': PIC, 'mc': MC, 'v': V, 'r': R,
}

PLACEHOLDER = re.compile(r'\{\{(f\d+)\}\}')
PAGE_NUM_RE = re.compile(r'^第\s*\d*\s*页\s*(?:共\s*\d*\s*页)?$')


def q(tag, ns=W):
    return '{%s}%s' % (ns, tag)


def norm_part(part):
    return str(part or '').replace('\\', '/').lstrip('/')


def xpath_of(el):
    """与前端 workspace-files.tsx 的 sourceLocation(part, element) 100% 同构。"""
    steps = []
    node = el
    while node is not None:
        if not isinstance(node.tag, str):
            node = node.getparent()
            continue
        qn_obj = etree.QName(node)
        ns = qn_obj.namespace or ''
        local = qn_obj.localname
        idx = 1
        prev = node.getprevious()
        while prev is not None:
            if isinstance(prev.tag, str) and prev.tag == node.tag:
                idx += 1
            prev = prev.getprevious()
        pfx = PREFIX.get(ns)
        if pfx:
            name = '%s:%s' % (pfx, local)
        elif ns:
            name = "*[local-name()='%s' and namespace-uri()='%s']" % (local, ns)
        else:
            name = local
        parent = node.getparent()
        steps.append('%s[%d]' % (name, idx) if parent is not None else name)
        node = parent
    steps.reverse()
    return '/' + '/'.join(steps)


def find_by_xpath(root, xp):
    """兼容标准前缀与谓词形式的定位。"""
    try:
        hits = root.xpath(xp, namespaces=NSMAP)
        if hits:
            return hits[0]
    except Exception:
        pass
    return None


def rels_map_of(zf, part):
    part = norm_part(part)
    d = os.path.dirname(part)
    b = os.path.basename(part)
    rel_part = ('%s/_rels/%s.rels' % (d, b)).lstrip('/')
    if rel_part not in zf.namelist():
        return {}
    root = etree.fromstring(zf.read(rel_part))
    base_dir = d
    out = {}
    for rel in root.findall('{%s}Relationship' % REL_NS):
        rid = rel.get('Id')
        target = rel.get('Target') or ''
        if not rid or not target or rel.get('TargetMode') == 'External':
            continue
        if target.startswith('/'):
            resolved = target.lstrip('/')
        else:
            resolved = norm_part(os.path.normpath(os.path.join(base_dir, target)))
        out[rid] = resolved
    return out


def in_fallback(el):
    cur = el.getparent()
    while cur is not None:
        if cur.tag == q('Fallback', MC):
            return True
        cur = cur.getparent()
    return False


def is_page_num_para(p):
    for instr in p.iter(q('instrText')):
        if in_fallback(instr):
            continue
        txt = (instr.text or '').upper()
        if 'PAGE' in txt or 'NUMPAGES' in txt:
            return True
    for fld in p.iter(q('fldSimple')):
        if in_fallback(fld):
            continue
        ins = (fld.get(q('instr')) or '').upper()
        if 'PAGE' in ins or 'NUMPAGES' in ins:
            return True
    txt = para_text(p).strip()
    if txt and PAGE_NUM_RE.match(txt):
        return True
    return False


def is_text_run(r):
    """纯文字/制表/换行 run（不含绘图、域控件、OLE 对象）。"""
    for child in r:
        if child.tag in (q('drawing'), q('pict'), q('object'), q('fldChar'), q('AlternateContent', MC)):
            return False
    return True


def para_text(p):
    pieces = []
    for r in p.iter(q('r')):
        if in_fallback(r):
            continue
        # 不进入嵌套文本框 w:txbxContent（避免把浮动图形文字混进宿主段落）
        anc = r.getparent()
        nested = False
        while anc is not None and anc is not p:
            if anc.tag == q('txbxContent'):
                nested = True
                break
            anc = anc.getparent()
        if nested:
            continue
        for child in r:
            if child.tag == q('t'):
                pieces.append(child.text or '')
            elif child.tag == q('tab'):
                pieces.append('\t')
            elif child.tag in (q('br'), q('cr')):
                if child.get(q('type')) != 'page':
                    pieces.append('\n')
    return ''.join(pieces)


def para_font_hint(p):
    fonts = []
    sizes = []
    for rpr in p.iter(q('rPr')):
        if in_fallback(rpr):
            continue
        rf = rpr.find(q('rFonts'))
        if rf is not None:
            fn = rf.get(q('eastAsia')) or rf.get(q('ascii'))
            if fn and fn not in fonts:
                fonts.append(fn)
        sz = rpr.find(q('sz'))
        if sz is not None and sz.get(q('val')):
            try:
                sizes.append(round(float(sz.get(q('val'))) / 2.0, 1))
            except Exception:
                pass
    return (fonts[0] if fonts else '', max(sizes) if sizes else None)


def extract_images_in_para(p, part, zf, rels, out_dir, counter):
    """提取段落内的插图（跳过 VML 横线等装饰线条）。"""
    found = []
    p_xp = xpath_of(p)
    p_txt = para_text(p).strip()

    # 1) DrawingML 图片 (<w:drawing>)
    for drw in p.iter(q('drawing')):
        if in_fallback(drw):
            continue
        blip = drw.find('.//' + q('blip', A))
        if blip is None:
            continue
        rid = blip.get(q('embed', R))
        media = rels.get(rid or '')
        if not media or media not in zf.namelist():
            continue
        ext_el = drw.find('.//' + q('extent', WP))
        w_pt, h_pt = 180.0, 120.0
        if ext_el is not None:
            try:
                w_pt = round(float(ext_el.get('cx') or 0) / 12700.0, 1) or 180.0
                h_pt = round(float(ext_el.get('cy') or 0) / 12700.0, 1) or 120.0
            except Exception:
                pass
        if w_pt < 12 or h_pt < 12:
            continue
        pic_el = drw.find('.//' + q('pic', PIC))
        target_xp = p_xp if not p_txt else (xpath_of(pic_el) if pic_el is not None else p_xp)
        counter[0] += 1
        im_id = 'im%d' % counter[0]
        ext = os.path.splitext(media)[1].lower() or '.png'
        fname = im_id + ext
        if out_dir:
            with open(os.path.join(out_dir, fname), 'wb') as f:
                f.write(zf.read(media))
        found.append({
            'id': im_id, 'part': part, 'xpath': target_xp, 'paraXpath': p_xp,
            'mediaPath': media, 'file': fname, 'w': w_pt, 'h': h_pt,
        })

    # 2) VML 图片 (<w:pict> -> <v:imagedata>)，跳过纯线条 <v:line>
    for pict in p.iter(q('pict')):
        if in_fallback(pict):
            continue
        imdata = pict.find('.//' + q('imagedata', V))
        if imdata is None:
            continue
        rid = imdata.get(q('id', R)) or imdata.get('id')
        media = rels.get(rid or '')
        if not media or media not in zf.namelist():
            continue
        shape = imdata.getparent()
        w_pt, h_pt = 180.0, 120.0
        if shape is not None and shape.get('style'):
            st = shape.get('style')
            mw = re.search(r'width\s*:\s*([\d.]+)pt', st)
            mh = re.search(r'height\s*:\s*([\d.]+)pt', st)
            if mw:
                w_pt = round(float(mw.group(1)), 1)
            if mh:
                h_pt = round(float(mh.group(1)), 1)
        if w_pt < 12 or h_pt < 12:
            continue
        counter[0] += 1
        im_id = 'im%d' % counter[0]
        ext = os.path.splitext(media)[1].lower() or '.png'
        fname = im_id + ext
        if out_dir:
            with open(os.path.join(out_dir, fname), 'wb') as f:
                f.write(zf.read(media))
        found.append({
            'id': im_id, 'part': part, 'xpath': p_xp, 'paraXpath': p_xp,
            'mediaPath': media, 'file': fname, 'w': w_pt, 'h': h_pt,
        })
    return found


def table_has_borders(tbl):
    tblPr = tbl.find(q('tblPr'))
    if tblPr is not None:
        bdr = tblPr.find(q('tblBorders'))
        if bdr is not None:
            for edge in ('top', 'bottom', 'insideH', 'insideV', 'left', 'right'):
                e = bdr.find(q(edge))
                if e is not None and (e.get(q('val')) or 'none') not in ('none', 'nil', ''):
                    return True
    for tc in tbl.findall('.//' + q('tc'))[:12]:
        tcPr = tc.find(q('tcPr'))
        bdr = tcPr.find(q('tcBorders')) if tcPr is not None else None
        if bdr is not None:
            for edge in ('top', 'bottom', 'left', 'right'):
                e = bdr.find(q(edge))
                if e is not None and (e.get(q('val')) or 'none') not in ('none', 'nil', ''):
                    return True
    return False


def scan_table(tbl, part, tbl_id):
    """精确扫描 Word 表格：支持跨列 gridSpan、跨行 vMerge、无边框套表与预留空列识别。"""
    trs = tbl.findall(q('tr'))
    raw_rows = []
    max_cols = 0
    for ri, tr in enumerate(trs):
        row_cells = []
        col_cursor = 0
        for tc in tr.findall(q('tc')):
            tcPr = tc.find(q('tcPr'))
            span = 1
            vmerge = None
            if tcPr is not None:
                gs = tcPr.find(q('gridSpan'))
                if gs is not None and gs.get(q('val')):
                    try:
                        span = max(1, int(gs.get(q('val'))))
                    except Exception:
                        span = 1
                vm = tcPr.find(q('vMerge'))
                if vm is not None:
                    val = vm.get(q('val'))
                    vmerge = 'continue' if val == 'continue' else 'restart'
            paras = [para_text(p).strip() for p in tc.findall(q('p'))]
            txt = '\n'.join(x for x in paras if x) if any(paras) else ''
            row_cells.append({
                'col': col_cursor,
                'colSpan': span,
                'vMerge': vmerge,
                'xpath': xpath_of(tc),
                'text': txt,
            })
            col_cursor += span
        max_cols = max(max_cols, col_cursor)
        raw_rows.append(row_cells)

    nrows = len(raw_rows)
    ncols = max_cols
    matrix = [['' for _ in range(ncols)] for _ in range(nrows)]
    cells_meta = []
    for ri, rcells in enumerate(raw_rows):
        for cell in rcells:
            c0 = cell['col']
            cs = cell['colSpan']
            vm = cell['vMerge']
            if vm == 'continue':
                for dc in range(cs):
                    if c0 + dc < ncols and ri > 0:
                        matrix[ri][c0 + dc] = matrix[ri - 1][c0 + dc]
                continue
            # 计算实际 rowSpan
            rspan = 1
            if vm == 'restart':
                rk = ri + 1
                while rk < nrows:
                    hit = next((x for x in raw_rows[rk] if x['col'] == c0), None)
                    if hit and hit['vMerge'] == 'continue':
                        rspan += 1
                        rk += 1
                    else:
                        break
            for dc in range(cs):
                if c0 + dc < ncols:
                    matrix[ri][c0 + dc] = cell['text']
            cells_meta.append({
                'r': ri, 'c': c0, 'rowSpan': rspan, 'colSpan': cs,
                'xpath': cell['xpath'], 'text': cell['text'],
            })

    # 检测预留全空列（例如石岛核电站高低潮表里的第 6,7,12,13 列）
    empty_cols = []
    if nrows >= 2 and ncols >= 2:
        for ci in range(ncols):
            if all(matrix[ri][ci].strip() == '' for ri in range(nrows)):
                empty_cols.append(ci)

    bordered = table_has_borders(tbl)
    return {
        'id': tbl_id,
        'kind': 'table',
        'part': part,
        'xpath': xpath_of(tbl),
        'bordered': bordered,
        'numRows': nrows,
        'numCols': ncols,
        'emptyCols': empty_cols,
        'matrix': matrix,
        'cells': cells_meta,
    }


def ordered_parts(zf):
    """按阅读顺序返回 [(role, part_path)]：页眉 -> 正文 -> 页脚。"""
    names = set(zf.namelist())
    doc_part = 'word/document.xml'
    if doc_part not in names:
        raise RuntimeError('DOCX 缺少 word/document.xml')
    rels = rels_map_of(zf, doc_part)
    root = etree.fromstring(zf.read(doc_part))
    headers, footers = [], []
    for hr in root.findall('.//' + q('headerReference')):
        t = hr.get(q('type')) or 'default'
        p = rels.get(hr.get(q('id', R)) or '')
        if p and p in names and p not in headers and t in ('default', 'first'):
            headers.append(p)
    for fr in root.findall('.//' + q('footerReference')):
        t = fr.get(q('type')) or 'default'
        p = rels.get(fr.get(q('id', R)) or '')
        if p and p in names and p not in footers and t in ('default', 'first'):
            footers.append(p)
    out = [('header', p) for p in headers]
    out.append(('body', doc_part))
    out.extend([('footer', p) for p in footers])
    return out


def iter_block_containers(root):
    """遍历容器内顶层 w:p 与 w:tbl（自动展开 w:sdt 结构化文档标签）。"""
    body = root.find(q('body')) if root.tag == q('document') else root
    if body is None:
        return

    def _walk(container):
        for ch in container:
            if not isinstance(ch.tag, str):
                continue
            local = etree.QName(ch).localname
            if local in ('p', 'tbl'):
                yield ch
            elif local == 'sdt':
                content = ch.find(q('sdtContent'))
                if content is not None:
                    for sub in _walk(content):
                        yield sub

    for item in _walk(body):
        yield item


def cmd_scan(docx_path, out_dir):
    os.makedirs(out_dir, exist_ok=True)
    zf = zipfile.ZipFile(docx_path, 'r')
    items = []
    images = []
    p_no = 0
    t_no = 0
    im_counter = [0]

    for region, part in ordered_parts(zf):
        root = etree.fromstring(zf.read(part))
        rels = rels_map_of(zf, part)
        for el in iter_block_containers(root):
            local = etree.QName(el).localname
            if local == 'p':
                if is_page_num_para(el):
                    continue
                imgs = extract_images_in_para(el, part, zf, rels, out_dir, im_counter)
                images.extend(imgs)
                # 扫描宿主段落内挂载的浮动文本框（兼容 mc:AlternateContent 双路径与纯 VML w:pict 文本框）
                seen_tb = set()
                for ac in el.findall('.//' + q('AlternateContent', MC)):
                    choice = ac.find(q('Choice', MC))
                    fb = ac.find(q('Fallback', MC))
                    c_ps = choice.findall('.//' + q('txbxContent') + '/' + q('p')) if choice is not None else []
                    f_ps = fb.findall('.//' + q('txbxContent') + '/' + q('p')) if fb is not None else []
                    for x in c_ps:
                        seen_tb.add(x)
                    for x in f_ps:
                        seen_tb.add(x)
                    for idx_tb, tb_p in enumerate(c_ps):
                        tb_txt = para_text(tb_p)
                        if not tb_txt.strip() or is_page_num_para(tb_p):
                            continue
                        p_no += 1
                        font, sz = para_font_hint(tb_p)
                        fb_xp = xpath_of(f_ps[idx_tb]) if idx_tb < len(f_ps) else ''
                        items.append({
                            'id': 'p%d' % p_no,
                            'kind': 'p',
                            'region': 'textbox',
                            'part': part,
                            'xpath': xpath_of(tb_p),
                            'altXpath': fb_xp,
                            'text': tb_txt,
                            'font': font,
                            'size': sz,
                        })
                for tb_p in el.findall('.//' + q('txbxContent') + '/' + q('p')):
                    if tb_p in seen_tb:
                        continue
                    seen_tb.add(tb_p)
                    tb_txt = para_text(tb_p)
                    if not tb_txt.strip() or is_page_num_para(tb_p):
                        continue
                    p_no += 1
                    font, sz = para_font_hint(tb_p)
                    items.append({
                        'id': 'p%d' % p_no,
                        'kind': 'p',
                        'region': 'textbox',
                        'part': part,
                        'xpath': xpath_of(tb_p),
                        'text': tb_txt,
                        'font': font,
                        'size': sz,
                    })
                txt = para_text(el)
                if not txt.strip():
                    continue
                p_no += 1
                font, sz = para_font_hint(el)
                items.append({
                    'id': 'p%d' % p_no,
                    'kind': 'p',
                    'region': region,
                    'part': part,
                    'xpath': xpath_of(el),
                    'text': txt,
                    'font': font,
                    'size': sz,
                })
            elif local == 'tbl':
                # 先提取表格内可能包含的图片
                for sub_p in el.findall('.//' + q('p')):
                    imgs = extract_images_in_para(sub_p, part, zf, rels, out_dir, im_counter)
                    images.extend(imgs)
                t_no += 1
                tinfo = scan_table(el, part, 't%d' % t_no)
                tinfo['region'] = region
                items.append(tinfo)

    # 生成紧凑且信息完整的 AI 阅读摘要 digest
    digest_lines = []
    for it in items:
        if it['kind'] == 'p':
            meta = []
            if it['region'] != 'body':
                meta.append(it['region'])
            if it.get('font'):
                meta.append(it['font'])
            if it.get('size'):
                meta.append('%gpt' % it['size'])
            tag = (' (' + ', '.join(meta) + ')') if meta else ''
            digest_lines.append('[%s] 段落%s: %s' % (it['id'], tag, json.dumps(it['text'], ensure_ascii=False)))
        elif it['kind'] == 'table':
            btag = '有边框表' if it['bordered'] else '无边框排版表'
            ec = (', 预留空列=' + str(it['emptyCols'])) if it['emptyCols'] else ''
            digest_lines.append('[%s] %s (%d行x%d列%s):' % (
                it['id'], btag, it['numRows'], it['numCols'], ec))
            show_rows = it['matrix'][:16]
            for ri, row in enumerate(show_rows):
                digest_lines.append('   r%d: %s' % (ri, json.dumps(row, ensure_ascii=False)))
            if len(it['matrix']) > 16:
                digest_lines.append('   ... 共 %d 行' % len(it['matrix']))
    for im in images:
        digest_lines.append('[%s] 插图 (%.0fx%.0fpt, %s)' % (
            im['id'], im['w'], im['h'], im['part']))

    scan_data = {
        'items': items,
        'images': images,
        'digest': '\n'.join(digest_lines),
    }
    zf.close()
    with open(os.path.join(out_dir, 'scan.json'), 'w', encoding='utf-8') as f:
        json.dump(scan_data, f, ensure_ascii=False, indent=1)
    print(json.dumps({
        'paragraphs': p_no, 'tables': t_no, 'images': len(images),
    }, ensure_ascii=False))


# ============================================================ 原地字符流替换
def underline_str(sample):
    s = str(sample or '').replace('\t', '').replace('\n', '').strip()
    if not s:
        return '\uff3f\uff3f\uff3f'
    em = 0.0
    for ch in s:
        em += 0.55 if ord(ch) < 128 else 1.0
    return '\uff3f' * max(2, min(14, int(round(em))))


def collect_text_runs(p):
    """收集段落直接管辖的纯文本 run（保留含图片的 run 原地不动）。"""
    runs = []
    for child in p:
        if child.tag == q('r') and not in_fallback(child) and is_text_run(child):
            runs.append(child)
    return runs


def flatten_runs_chars(runs):
    chars = []
    default_rpr = None
    for r in runs:
        rpr = r.find(q('rPr'))
        if rpr is not None and default_rpr is None:
            default_rpr = copy.deepcopy(rpr)
        for ch_el in r:
            if ch_el.tag == q('t'):
                for c in (ch_el.text or ''):
                    chars.append((c, copy.deepcopy(rpr) if rpr is not None else None))
            elif ch_el.tag == q('tab'):
                chars.append(('\t', copy.deepcopy(rpr) if rpr is not None else None))
            elif ch_el.tag in (q('br'), q('cr')):
                if ch_el.get(q('type')) == 'page':
                    chars.append(('\f', copy.deepcopy(rpr) if rpr is not None else None))
                else:
                    chars.append(('\n', copy.deepcopy(rpr) if rpr is not None else None))
    return chars, default_rpr


def rebuild_runs_into_para(p, old_runs, char_stream):
    """用新的 [(ch, rPr, is_slot_master)] 序列替换段落内的文本 run，保留段落属性和浮动图。"""
    if not old_runs and not char_stream:
        return
    insert_idx = p.index(old_runs[0]) if old_runs else len(p)
    for r in old_runs:
        p.remove(r)

    groups = []
    for item in char_stream:
        ch, rpr, mark_slot = item[0], item[1], (item[2] if len(item) > 2 else False)
        sig = ((etree.tostring(rpr) if rpr is not None else b''), mark_slot, ch in ('\t', '\n', '\f'))
        if groups and groups[-1][0] == sig and ch not in ('\t', '\n', '\f'):
            groups[-1][1].append(ch)
        else:
            groups.append((sig, [ch], rpr, mark_slot))

    offset = 0
    for _sig, ch_list, rpr, mark_slot in groups:
        r = etree.Element(q('r'))
        use_rpr = copy.deepcopy(rpr) if rpr is not None else None
        if mark_slot:
            if use_rpr is None:
                use_rpr = etree.Element(q('rPr'))
            # 母版下划线槽位标成清晰蓝色，字号字体完全继承原字符
            col = use_rpr.find(q('color'))
            if col is None:
                col = etree.SubElement(use_rpr, q('color'))
            col.set(q('val'), '1D6FE9')
        if use_rpr is not None:
            r.append(use_rpr)
        s = ''.join(ch_list)
        if s == '\t':
            etree.SubElement(r, q('tab'))
        elif s == '\n':
            etree.SubElement(r, q('br'))
        elif s == '\f':
            br = etree.SubElement(r, q('br'))
            br.set(q('type'), 'page')
        else:
            t = etree.SubElement(r, q('t'))
            if s.startswith(' ') or s.endswith(' ') or '  ' in s:
                t.set('{http://www.w3.org/XML/1998/namespace}space', 'preserve')
            t.text = s
        p.insert(insert_idx + offset, r)
        offset += 1


def apply_template_to_para(p, tpl_text, fields_by_key, values, master_mode=False):
    """
    将带 {{fN}} 的模板文本对齐回原段落字符流并原地替换：
    静态字符保留 100% 原始 rPr；槽位继承原样例字符（或相邻字符）的 rPr！
    """
    runs = collect_text_runs(p)
    chars, default_rpr = flatten_runs_chars(runs)
    orig_str = ''.join(c for c, _ in chars)

    # 解析 tpl_text 为 [('lit', str) | ('slot', key)]
    tokens = []
    last = 0
    for m in PLACEHOLDER.finditer(tpl_text):
        if m.start() > last:
            tokens.append(('lit', tpl_text[last:m.start()]))
        tokens.append(('slot', m.group(1)))
        last = m.end()
    if last < len(tpl_text):
        tokens.append(('lit', tpl_text[last:]))

    if not any(k == 'slot' for k, _ in tokens):
        # 纯整段覆写（如审校对话 blockOverrides 改写了整段静态文字）
        if tpl_text == orig_str:
            return False
        new_stream = [(ch, default_rpr, False) for ch in tpl_text]
        rebuild_runs_into_para(p, runs, new_stream)
        return True

    # 在 orig_str 中按顺序游标匹配每个片段，保留每个原字符的精确 rPr
    cursor = 0
    new_stream = []
    for idx, (kind, val) in enumerate(tokens):
        if kind == 'lit':
            pos = orig_str.find(val, cursor)
            if pos >= 0:
                cursor = pos
                for i in range(len(val)):
                    ch_rpr = chars[cursor + i][1] if (cursor + i) < len(chars) else default_rpr
                    new_stream.append((val[i], ch_rpr, False))
                cursor += len(val)
            else:
                for ch in val:
                    new_stream.append((ch, default_rpr, False))
        else:
            fmeta = fields_by_key.get(val) or {}
            sample = str(fmeta.get('sample') or '')
            slot_rpr = default_rpr
            if sample:
                spos = orig_str.find(sample, cursor)
                # 防止跨越下一个静态片段误匹配
                next_lit = next((v for k, v in tokens[idx + 1:] if k == 'lit' and v), '')
                if spos >= 0 and (not next_lit or orig_str.find(next_lit, spos + len(sample)) >= 0):
                    slot_rpr = chars[spos][1] or default_rpr
                    cursor = spos + len(sample)
                elif cursor < len(chars):
                    slot_rpr = chars[cursor][1] or default_rpr
            else:
                if cursor > 0 and (cursor - 1) < len(chars):
                    slot_rpr = chars[cursor - 1][1] or default_rpr
                elif cursor < len(chars):
                    slot_rpr = chars[cursor][1] or default_rpr

            if master_mode:
                rep = underline_str(sample)
                for ch in rep:
                    new_stream.append((ch, slot_rpr, True))
            else:
                raw_v = values.get(val)
                if raw_v is not None and str(raw_v).strip() != '':
                    rep = str(raw_v)
                    for ch in rep:
                        new_stream.append((ch, slot_rpr, False))
                else:
                    rep = underline_str(sample)
                    for ch in rep:
                        new_stream.append((ch, slot_rpr, True))

    rebuild_runs_into_para(p, runs, new_stream)
    return True


def set_cell_plain_text(tc, text, master_slot=False):
    """原地修改表格单元格文字，保留单元格边框、列宽、跨行跨列合并与首段字体样式。"""
    ps = tc.findall(q('p'))
    if not ps:
        p = etree.SubElement(tc, q('p'))
    else:
        p = ps[0]
        for extra in ps[1:]:
            tc.remove(extra)
    runs = collect_text_runs(p)
    _, default_rpr = flatten_runs_chars(runs)
    lines = str(text if text is not None else '')
    stream = [(ch, default_rpr, master_slot) for ch in lines]
    rebuild_runs_into_para(p, runs, stream)


def mask_grid_table_for_master(tbl, b):
    """母版模式下，保留表头、固定分组列和预留空列不动，数据格替换为蓝色下划线占位。"""
    trs = tbl.findall(q('tr'))
    header_rows = int(b.get('headerRows') or 1)
    raw_fixed = b.get('fixedCols')
    fixed_cols = set(int(x) for x in raw_fixed) if isinstance(raw_fixed, list) else {0}
    empty_cols = set(b.get('emptyCols') or [])
    for ri, tr in enumerate(trs):
        if ri < header_rows:
            continue
        col_cursor = 0
        for tc in tr.findall(q('tc')):
            tcPr = tc.find(q('tcPr'))
            span = 1
            vmerge = None
            if tcPr is not None:
                gs = tcPr.find(q('gridSpan'))
                if gs is not None and gs.get(q('val')):
                    try:
                        span = max(1, int(gs.get(q('val'))))
                    except Exception:
                        span = 1
                vm = tcPr.find(q('vMerge'))
                if vm is not None:
                    vmerge = 'continue' if vm.get(q('val')) == 'continue' else 'restart'
            c0 = col_cursor
            col_cursor += span
            if vmerge == 'continue' or c0 in fixed_cols or c0 in empty_cols:
                continue
            cur_txt = '\n'.join(para_text(p).strip() for p in tc.findall(q('p')) if para_text(p).strip())
            if not cur_txt:
                continue
            set_cell_plain_text(tc, underline_str(cur_txt), master_slot=True)


def normalize_incoming_rows(incoming, b):
    """对齐 AI 产出的新表格数据：去重表头，并在存在预留空列时自动对齐回物理列数。"""
    if isinstance(incoming, dict):
        incoming = incoming.get('rows') or []
    if not incoming or not isinstance(incoming, list):
        return []
    rows = incoming
    clean = []
    for r in rows:
        if isinstance(r, dict) and 'cells' in r:
            clean.append([str(c.get('text', '') if isinstance(c, dict) else c) for c in r['cells']])
        elif isinstance(r, list):
            clean.append(['' if c is None else str(c) for c in r])
    if not clean:
        return []

    orig_matrix = b.get('rows') or []
    header_rows = int(b.get('headerRows') or 1)
    ncols = int(b.get('numCols') or (len(orig_matrix[0]) if orig_matrix else len(clean[0])))
    empty_cols = sorted(set(b.get('emptyCols') or []))

    # 若模型把表头也一起输出了，剥掉表头行，绝不覆盖原表头（尤其是双层合并表头）
    if orig_matrix and header_rows > 0 and len(clean) > len(orig_matrix) - header_rows:
        orig_h0 = [x.strip().replace('\n', '') for x in orig_matrix[0] if x.strip()]
        in_h0 = [x.strip().replace('\n', '') for x in clean[0] if x.strip()]
        if orig_h0 and in_h0 and len(set(orig_h0) & set(in_h0)) >= max(1, min(len(orig_h0), len(in_h0)) // 2):
            clean = clean[min(header_rows, len(clean) - 1):]
            # 万一双层表头只剥了一行，再检查第二行表头
            if header_rows >= 2 and len(orig_matrix) >= 2 and clean:
                orig_h1 = [x.strip().replace('\n', '') for x in orig_matrix[1] if x.strip()]
                in_h1 = [x.strip().replace('\n', '') for x in clean[0] if x.strip()]
                if orig_h1 and in_h1 and len(set(orig_h1) & set(in_h1)) >= max(1, len(orig_h1) // 2):
                    clean = clean[1:]

    # 如果模型省略了预留空列（如 13 列表只给了 9 列有效数据），自动把空列插回原位
    expected_non_empty = ncols - len(empty_cols)
    aligned = []
    for r in clean:
        if empty_cols and len(r) == expected_non_empty:
            full = []
            pos = 0
            for ci in range(ncols):
                if ci in empty_cols:
                    full.append('')
                else:
                    full.append(r[pos] if pos < len(r) else '')
                    pos += 1
            aligned.append(full)
        else:
            aligned.append((r + [''] * ncols)[:ncols])
    return aligned


def fill_grid_table_inplace(tbl, b, incoming_rows):
    """原地回填数据网格表：行数相同时 100% 保留全部合并单元格与空列；行数变化时克隆模板行扩展。"""
    data_rows = normalize_incoming_rows(incoming_rows, b)
    if not data_rows:
        return False
    trs = tbl.findall(q('tr'))
    header_rows = min(int(b.get('headerRows') or 1), max(0, len(trs) - 1))
    empty_cols = set(b.get('emptyCols') or [])
    existing_data_trs = trs[header_rows:]
    if not existing_data_trs:
        return False

    if len(data_rows) == len(existing_data_trs):
        for ri, tr in enumerate(existing_data_trs):
            row_vals = data_rows[ri]
            col_cursor = 0
            for tc in tr.findall(q('tc')):
                tcPr = tc.find(q('tcPr'))
                span = 1
                vmerge = None
                if tcPr is not None:
                    gs = tcPr.find(q('gridSpan'))
                    if gs is not None and gs.get(q('val')):
                        try:
                            span = max(1, int(gs.get(q('val'))))
                        except Exception:
                            span = 1
                    vm = tcPr.find(q('vMerge'))
                    if vm is not None:
                        vmerge = 'continue' if vm.get(q('val')) == 'continue' else 'restart'
                c0 = col_cursor
                col_cursor += span
                if vmerge == 'continue' or c0 in empty_cols:
                    continue
                if c0 < len(row_vals):
                    set_cell_plain_text(tc, row_vals[c0], master_slot=False)
        return True

    # 行数不同：以最后一行数据行为原型克隆，保证列宽、边框与空列 100% 一致
    proto = copy.deepcopy(existing_data_trs[-1])
    for vm in proto.findall('.//' + q('vMerge')):
        vm.getparent().remove(vm)
    for tr in existing_data_trs:
        tbl.remove(tr)

    new_trs = []
    for row_vals in data_rows:
        tr = copy.deepcopy(proto)
        col_cursor = 0
        for tc in tr.findall(q('tc')):
            tcPr = tc.find(q('tcPr'))
            span = 1
            if tcPr is not None:
                gs = tcPr.find(q('gridSpan'))
                if gs is not None and gs.get(q('val')):
                    try:
                        span = max(1, int(gs.get(q('val'))))
                    except Exception:
                        span = 1
            c0 = col_cursor
            col_cursor += span
            val = '' if c0 in empty_cols else (row_vals[c0] if c0 < len(row_vals) else '')
            set_cell_plain_text(tc, val, master_slot=False)
        tbl.append(tr)
        new_trs.append(tr)

    # 首列相同分组值自动纵向合并
    if b.get('mergeFirstCol', True) and len(new_trs) > 1:
        i = 0
        while i < len(data_rows):
            j = i + 1
            while j < len(data_rows) and data_rows[j][0] == data_rows[i][0] and data_rows[i][0].strip() != '':
                j += 1
            if j - i > 1:
                for k in range(i, j):
                    tc0 = new_trs[k].find(q('tc'))
                    if tc0 is None:
                        continue
                    tcPr = tc0.find(q('tcPr'))
                    if tcPr is None:
                        tcPr = etree.Element(q('tcPr'))
                        tc0.insert(0, tcPr)
                    vm = etree.SubElement(tcPr, q('vMerge'))
                    vm.set(q('val'), 'restart' if k == i else 'continue')
                    if k > i:
                        set_cell_plain_text(tc0, '', master_slot=False)
            i = j
    return True


def normalize_horizontal_rule_wraps(root):
    """
    修正 .doc 转 .docx 时常见的红头/分隔横线环绕属性偏差：
    当段落内嵌有高度接近 0 的水平分隔线（prst="line" 或 v:line）且被标为 wrapSquare/wrapTopAndBottom 时，
    Word / LibreOffice 会因横线与行框底部重叠而把原本在横线上方的同段文字（如「第1页共1页」）挤到横线下方。
    统一将其规范化为 wrapNone（浮于文字上方/下方不排挤同行文字），使导出 Word 与预览及原稿 100% 一致。
    """
    changed = False
    if root is None:
        return False
    # 1. DrawingML wp:anchor 水平线
    for anc in root.findall('.//' + q('anchor', WP)):
        ext = anc.find(q('extent', WP))
        cy = -1
        if ext is not None:
            try:
                cy = int(ext.get('cy') or '0')
            except Exception:
                cy = -1
        prst = anc.find('.//' + q('prstGeom', A))
        is_hline = (0 <= cy <= 25400) and (prst is not None and prst.get('prst') == 'line')
        if not is_hline:
            continue
        if anc.get('behindDoc') != '1':
            anc.set('behindDoc', '1')
            changed = True
        for bad_tag in ('wrapSquare', 'wrapTight', 'wrapThrough', 'wrapTopAndBottom'):
            for wrap_el in anc.findall(q(bad_tag, WP)):
                idx = anc.index(wrap_el)
                anc.remove(wrap_el)
                if anc.find(q('wrapNone', WP)) is None:
                    anc.insert(idx, etree.Element(q('wrapNone', WP)))
                changed = True

    # 2. VML Fallback v:line 水平线（彻底移除 w10:wrap 子节点并标记 mso-wrap-style:none，兼容 Word / WPS / LibreOffice）
    for vline in root.findall('.//' + q('line', V)):
        fr = str(vline.get('from') or '')
        to = str(vline.get('to') or '')
        y1 = fr.split(',')[1].strip() if ',' in fr else ''
        y2 = to.split(',')[1].strip() if ',' in to else ''
        if y1 and y1 == y2:
            for w10_wrap in list(vline.findall(q('wrap', W10))):
                vline.remove(w10_wrap)
                changed = True
            st = str(vline.get('style') or '')
            if 'mso-wrap-style:square' in st:
                st = st.replace('mso-wrap-style:square', 'mso-wrap-style:none')
                vline.set('style', st)
                changed = True
            elif 'mso-wrap-style:none' not in st:
                vline.set('style', (st.rstrip(';') + ';mso-wrap-style:none').lstrip(';'))
                changed = True
    return changed


def transform_docx(source_docx, spec, out_docx, values=None, tables=None,
                   block_overrides=None, image_replacements=None, master_mode=False):
    values = values or {}
    tables = tables or {}
    block_overrides = block_overrides or {}
    image_replacements = image_replacements or {}
    fields_by_key = {f['key']: f for f in (spec.get('fields') or []) if f.get('key')}

    zin = zipfile.ZipFile(source_docx, 'r')
    trees = {}
    dirty_parts = set()

    def get_root(part):
        p = norm_part(part or 'word/document.xml')
        if p not in trees and p in zin.namelist():
            trees[p] = etree.fromstring(zin.read(p))
        return p, trees.get(p)

    for b in spec.get('blocks') or []:
        kind = b.get('kind')
        part, root = get_root(b.get('part') or 'word/document.xml')
        if root is None or not b.get('xpath'):
            continue

        if kind == 'text' and b.get('cellSlots'):
            # 无边框排版表（按单元格独立挖槽回填，不动表格列宽与固定文字）
            for cs in b.get('cellSlots') or []:
                tc = find_by_xpath(root, cs.get('cellXpath') or '')
                if tc is None:
                    continue
                ps = tc.findall(q('p'))
                if not ps:
                    continue
                # 多段落单元格拼合或定位首段
                tpl_txt = cs.get('text') or ''
                if len(ps) == 1:
                    if apply_template_to_para(ps[0], tpl_txt, fields_by_key, values, master_mode=master_mode):
                        dirty_parts.add(part)
                else:
                    # 逐段匹配含 {{fN}} 的行
                    sub_lines = tpl_txt.split('\n')
                    for pi, sub_p in enumerate(ps):
                        line_tpl = sub_lines[pi] if pi < len(sub_lines) else para_text(sub_p)
                        if PLACEHOLDER.search(line_tpl):
                            if apply_template_to_para(sub_p, line_tpl, fields_by_key, values, master_mode=master_mode):
                                dirty_parts.add(part)
            continue

        if kind == 'text':
            targets = [find_by_xpath(root, b['xpath'])]
            if b.get('altXpath'):
                targets.append(find_by_xpath(root, b['altXpath']))
            over = block_overrides.get(b.get('id'))
            tpl_txt = over if (not master_mode and isinstance(over, str) and over) else (b.get('text') or '')
            if PLACEHOLDER.search(tpl_txt) or (not master_mode and isinstance(over, str) and over):
                for el in targets:
                    if el is not None and etree.QName(el).localname == 'p':
                        if apply_template_to_para(el, tpl_txt, fields_by_key, values, master_mode=master_mode):
                            dirty_parts.add(part)

        elif kind == 'table':
            el = find_by_xpath(root, b['xpath'])
            if el is None or etree.QName(el).localname != 'tbl':
                continue
            if master_mode:
                if b.get('tableMode') != 'fixed':
                    mask_grid_table_for_master(el, b)
                    dirty_parts.add(part)
            else:
                dkey = b.get('dataKey')
                has_rows = False
                if dkey and dkey in tables and tables[dkey]:
                    if fill_grid_table_inplace(el, b, tables[dkey]):
                        dirty_parts.add(part)
                        has_rows = True
                # 若动态数据表在本期未取到任何数据，将可变数值格置为下划线占位，绝不残留模板原稿旧日期的样例数据误导审校
                if not has_rows and b.get('tableMode') != 'fixed' and tables.get('__mask_unfilled__'):
                    mask_grid_table_for_master(el, b)
                    dirty_parts.add(part)

    # 对正文与页眉部件统一修正水平分隔线环绕属性，确保导出 Word 头部不发生文字下掉
    for cand_part in zin.namelist():
        np = norm_part(cand_part)
        if np == 'word/document.xml' or (np.startswith('word/header') and np.endswith('.xml')):
            _, r_tree = get_root(np)
            if normalize_horizontal_rule_wraps(r_tree):
                dirty_parts.add(np)

    media_override = {}
    if not master_mode:
        for im in spec.get('images') or []:
            im_id = im.get('id')
            mpath = norm_part(im.get('mediaPath') or '')
            rep_file = image_replacements.get(im_id)
            if mpath and rep_file and os.path.exists(rep_file):
                media_override[mpath] = rep_file

    os.makedirs(os.path.dirname(os.path.abspath(out_docx)), exist_ok=True)
    zout = zipfile.ZipFile(out_docx, 'w', zipfile.ZIP_DEFLATED)
    for info in zin.infolist():
        fname = norm_part(info.filename)
        if fname in media_override:
            with open(media_override[fname], 'rb') as f:
                zout.writestr(info, f.read())
        elif fname in dirty_parts and fname in trees:
            xml_bytes = etree.tostring(
                trees[fname], xml_declaration=True, encoding='UTF-8', standalone=True)
            zout.writestr(info, xml_bytes)
        else:
            zout.writestr(info, zin.read(info.filename))
    zout.close()
    zin.close()


def main():
    cmd = sys.argv[1]
    if cmd == 'scan':
        cmd_scan(sys.argv[2], sys.argv[3])
    elif cmd == 'master':
        source_docx, spec_path, out_docx = sys.argv[2], sys.argv[3], sys.argv[4]
        spec = json.load(open(spec_path, encoding='utf-8'))
        transform_docx(source_docx, spec, out_docx, master_mode=True)
        print(json.dumps({'ok': True, 'out': out_docx}, ensure_ascii=False))
    elif cmd == 'fill':
        source_docx, payload_path, out_docx = sys.argv[2], sys.argv[3], sys.argv[4]
        payload = json.load(open(payload_path, encoding='utf-8'))
        transform_docx(
            source_docx,
            payload['spec'],
            out_docx,
            values=payload.get('values') or {},
            tables=payload.get('tables') or {},
            block_overrides=payload.get('blockOverrides') or {},
            image_replacements=payload.get('images') or {},
            master_mode=False,
        )
        print(json.dumps({'ok': True, 'out': out_docx}, ensure_ascii=False))
    else:
        raise RuntimeError('未知子命令: ' + cmd)


if __name__ == '__main__':
    main()
