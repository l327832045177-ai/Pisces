# -*- coding: utf-8 -*-
"""把 master.docx 的 OpenXML 还原成「页面 -> 块节点」树，供前端结构化选块。

不重新排版，只忠实读出 Word 里已经排好的内容：段落样式、每个 run 的字体字号
加粗颜色下划线、制表位、表格行列与合并、插图尺寸。分页依据 render_docx 写入的
分页符（pageBreakBefore / w:br type=page）判定。

用法: python docx_blocks.py <master.docx> [out.json]
"""
import json
import os
import sys
import zipfile

from lxml import etree

W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
NS = {'w': W}
TW = 20.0          # twip -> pt


def q(tag):
    return '{%s}%s' % (W, tag)


def attr(el, name, default=None):
    if el is None:
        return default
    v = el.get(q(name))
    return default if v is None else v


def to_pt(v):
    try:
        return round(float(v) / TW, 2)
    except (TypeError, ValueError):
        return None


def para_runs(p):
    """把 w:p 摊成 run 列表；下划线占位符也保留为带 u 标记的文本。"""
    out = []
    for node in p.iter():
        if node.tag == q('r'):
            rPr = node.find(q('rPr'))
            text = ''
            for child in node:
                if child.tag == q('t'):
                    text += child.text or ''
                elif child.tag == q('tab'):
                    text += '\t'
                elif child.tag == q('br'):
                    text += '\n'
                elif child.tag == q('drawing'):
                    text += '\u0000IMG'
            if not text:
                continue
            font = attr(rPr.find(q('rFonts')), 'eastAsia') if rPr is not None else None
            sz = attr(rPr.find(q('sz')), 'val') if rPr is not None else None
            bold = rPr is not None and rPr.find(q('b')) is not None
            color = attr(rPr.find(q('color')), 'val') if rPr is not None else None
            u = rPr.find(q('u')) if rPr is not None else None
            underline = bool(u is not None and attr(u, 'val', 'single') != 'none')
            strike = rPr is not None and rPr.find(q('strike')) is not None
            out.append({
                't': text,
                'font': font or '',
                'sz': round(float(sz) / 2.0, 1) if sz else None,
                'b': 1 if bold else 0,
                'color': ('#' + color.upper()) if color else '',
                'u': 1 if underline else 0,
                's': 1 if strike else 0,
            })
    return out


def para_border(pPr):
    """读段落底边框（红头分隔线就是它）。"""
    if pPr is None:
        return None
    bdr = pPr.find(q('pBdr'))
    if bdr is None:
        return None
    for edge in ('bottom', 'top'):
        e = bdr.find(q(edge))
        if e is None:
            continue
        val = attr(e, 'val', 'single')
        if val in ('none', 'nil'):
            continue
        color = (attr(e, 'color', '000000') or '000000').upper()
        sz = attr(e, 'sz', '8')
        return {
            'edge': edge,
            'color': ('#' + color) if not color.startswith('#') else color,
            'size': round(float(sz) / 8.0, 2),
        }
    return None


def para_style(p):
    pPr = p.find(q('pPr'))
    out = {
        'align': 'left',
        'indent': 0.0,
        'before': 0.0,
        'after': 0.0,
        'line': None,
        'breakBefore': False,
        'border': para_border(pPr),
        'hasDrawing': p.find('.//' + q('drawing')) is not None,
    }
    if pPr is None:
        return out
    jc = attr(pPr.find(q('jc')), 'val')
    out['align'] = {'center': 'center', 'right': 'right', 'both': 'justify',
                    'distribute': 'justify'}.get(jc or '', 'left')
    ind = pPr.find(q('ind'))
    if ind is not None:
        fl = attr(ind, 'firstLine')
        if fl:
            out['indent'] = to_pt(fl) or 0.0
    sp = pPr.find(q('spacing'))
    if sp is not None:
        out['before'] = to_pt(attr(sp, 'before')) or 0.0
        out['after'] = to_pt(attr(sp, 'after')) or 0.0
        out['line'] = to_pt(attr(sp, 'line'))
    pb = pPr.find(q('pageBreakBefore'))
    if pb is not None and attr(pb, 'val', 'true') not in ('0', 'false'):
        out['breakBefore'] = True
    return out


def table_node(tbl):
    rows = []
    for tr in tbl.findall(q('tr')):
        cells = []
        for tc in tr.findall(q('tc')):
            tcPr = tc.find(q('tcPr'))
            span = 1
            vmerge = None
            if tcPr is not None:
                gs = tcPr.find(q('gridSpan'))
                if gs is not None:
                    span = int(attr(gs, 'val', '1') or 1)
                vm = tcPr.find(q('vMerge'))
                if vm is not None:
                    # 没有 val 或 val=restart 都是合并的起点，只有 continue 才是延续
                    val = attr(vm, 'val', 'restart') or 'restart'
                    vmerge = 'continue' if val == 'continue' else 'restart'
            paras = []
            for p in tc.findall(q('p')):
                runs = para_runs(p)
                paras.append({'runs': runs, 'align': para_style(p)['align']})
            cells.append({'span': span, 'vMerge': vmerge, 'paras': paras})
        rows.append({'cells': cells})
    return {'kind': 'table', 'rows': rows}


def main():
    docx = sys.argv[1]
    with zipfile.ZipFile(docx) as z:
        xml = z.read('word/document.xml')
    root = etree.fromstring(xml)
    body = root.find(q('body'))

    # 页面几何
    sect = body.find(q('sectPr'))
    pgsz = sect.find(q('pgSz'))
    pgmar = sect.find(q('pgMar'))
    page = {
        'width': to_pt(attr(pgsz, 'w')) or 595.3,
        'height': to_pt(attr(pgsz, 'h')) or 841.9,
        'marginLeft': to_pt(attr(pgmar, 'left')) or 76.0,
        'marginRight': to_pt(attr(pgmar, 'right')) or 76.0,
        'marginTop': to_pt(attr(pgmar, 'top')) or 72.0,
        'marginBottom': to_pt(attr(pgmar, 'bottom')) or 72.0,
    }

    pages = [{'index': 1, 'nodes': []}]
    open_marks = {}      # bookmark id -> name
    active = None        # 当前块 id
    for child in body:
        tag = etree.QName(child).localname
        if tag == 'bookmarkStart':
            name = attr(child, 'name', '')
            if name.startswith('_blk_'):
                active = name[5:]
            continue
        if tag == 'bookmarkEnd':
            continue
        if tag not in ('p', 'tbl'):
            continue

        if tag == 'p':
            st = para_style(child)
            if st['breakBefore']:
                pages.append({'index': len(pages) + 1, 'nodes': []})
            runs = para_runs(child)
            if not runs and not st['hasDrawing']:
                continue
            node = {
                'blockId': active, 'kind': 'p',
                'align': st['align'], 'indent': st['indent'],
                'before': st['before'], 'line': st['line'],
                'border': st['border'],
                'runs': runs,
            }
            # 含制表位的行拆成几段，前端按左右两端对齐还原
            if any('\t' in r['t'] for r in runs):
                segs = ['']
                for r in runs:
                    parts = r['t'].split('\t')
                    for k, part in enumerate(parts):
                        if k:
                            segs.append('')
                        segs[-1] += part
                node['tabSegments'] = [x.strip() for x in segs if x.strip()]
            if st['hasDrawing']:
                node['kind'] = 'image'
            pages[-1]['nodes'].append(node)
        else:
            pages[-1]['nodes'].append(
                dict(table_node(child), blockId=active))

    # 去掉末尾空页
    pages = [p for p in pages if p['nodes']] or [{'index': 1, 'nodes': []}]
    for i, p in enumerate(pages):
        p['index'] = i + 1

    out = {
        'file': os.path.basename(docx),
        'page': page,
        'pages': pages,
        'blockCount': len({n.get('blockId') for pg in pages for n in pg['nodes']
                           if n.get('blockId')}),
    }
    if len(sys.argv) > 2:
        with open(sys.argv[2], 'w', encoding='utf-8') as f:
            json.dump(out, f, ensure_ascii=False)
        print(json.dumps({'out': sys.argv[2], 'pages': len(pages),
                          'blocks': out['blockCount']}, ensure_ascii=False))
    else:
        print(json.dumps(out, ensure_ascii=False))


if __name__ == '__main__':
    main()
