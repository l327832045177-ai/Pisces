# -*- coding: utf-8 -*-
"""
版面对标校准
------------------------------------------------
把「按拆解结果生成出来的 PDF」和「原始 PDF」逐块比对，反算出需要修正的
段前距 / 首行缩进 / 横向字距，写回 spec。迭代几轮就能收敛到接近原稿。

文本块、表格块、图片块都参与纵向对位：
  - 文本块：按内容前缀匹配到渲染后的同一行
  - 表格块：用表头首格文字锚定，两侧都换算到「表头上沿」再比较
  - 图片块：按页内出现顺序匹配 pdfium 报出的图片框

用法: python calibrate.py <spec.json> <generated.pdf> <out_spec.json> [values.json] [--report]
输出: 修正后的 spec + 一行 JSON 统计，或 --report 时只输出偏差表
"""
import json
import os
import sys

import pypdfium2 as pdfium
from pypdfium2 import raw

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import decompose as D            # noqa: E402
from render_docx import segments  # noqa: E402

TOL = 1.0          # 小于这个偏差就不动了
MAX_PAD = 400.0       # 段间相对修正的上限：原稿里段与段之间可能有大片空白
MAX_PAD_TOP = 320.0   # 页首留白的上限：首页/换页后上方可能本来就有大片空白


def norm(s):
    return ''.join(str(s).split())


def expected(b, spec, values):
    return norm(''.join(seg for seg, _ in segments(b['text'], spec, values, False,
                                                    b['size'])))


def table_anchor_text(b):
    """表格的锚定文字：表头第一格。"""
    data = b.get('rows') or []
    if not data:
        return ''
    first = data[0]
    if isinstance(first, dict):
        cells = first.get('cells') or []
        return str(cells[0]) if cells else ''
    return str(first[0]) if first else ''


def table_header_pad(b):
    """表头上沿到表头文字上沿的距离，两侧用同一个公式换算。"""
    size = float(b.get('fontSize') or 12)
    rh = float(b.get('rowHeight') or 0) or size * 1.5
    return max(0.0, (rh - size * 1.05) / 2.0)


def measure(pdf_path):
    """逐页量出文本行与图片框。"""
    doc = pdfium.PdfDocument(pdf_path)
    pages = []
    for pi in range(len(doc)):
        pg = doc[pi]
        im = pg.render(scale=2.0).to_pil()
        lines = D.lines_of_page(pg, im)
        H = pg.get_height()
        images = []
        for o in pg.get_objects():
            if o.type != raw.FPDF_PAGEOBJ_IMAGE:
                continue
            m = o.get_matrix()
            w, h = abs(m.a), abs(m.d)
            if w < 8 or h < 8:
                continue
            images.append({'ytop': H - (m.f + m.d), 'ybot': H - m.f,
                           'x0': m.e, 'x1': m.e + w})
        images.sort(key=lambda x: x['ytop'])
        pages.append({'lines': lines, 'images': images, 'height': H})
    return pages


def _probe_page(spec, page_idx, rendered_page, values):
    """把一页里的每个块与其渲染结果对上号，返回 [{block, dy, dx, label, kind}]。"""
    lines = rendered_page['lines'] if rendered_page else []
    imgs = rendered_page['images'] if rendered_page else []
    blocks = [b for b in spec.get('blocks', [])
              if b.get('page') == page_idx and b.get('kind') in ('text', 'table', 'image')]
    out = []
    line_ptr = 0
    img_ptr = 0
    for b in blocks:
        kind = b['kind']
        if kind == 'image':
            if img_ptr >= len(imgs):
                out.append({'kind': kind, 'block': b, 'matched': False,
                            'label': '图片 ' + str(b.get('id') or '')})
                continue
            box = imgs[img_ptr]
            img_ptr += 1
            out.append({
                'kind': kind, 'block': b, 'matched': True,
                'label': '图片 ' + str(b.get('id') or ''),
                'dy': float(b.get('ytop') or 0) - box['ytop'],
                'dx': float(b.get('x0') or 0) - box['x0'],
            })
            continue

        key = expected(b, spec, values)[:8] if kind == 'text' else norm(table_anchor_text(b))[:8]
        if not key:
            out.append({'kind': kind, 'block': b, 'matched': False,
                        'label': kind + ' ' + str(b.get('id') or '')})
            continue
        hit = None
        for j in range(line_ptr, len(lines)):
            if norm(lines[j]['text']).startswith(key):
                hit = j
                break
        if hit is None:
            out.append({'kind': kind, 'block': b, 'matched': False,
                        'label': key})
            continue
        line_ptr = hit + 1
        ln = lines[hit]
        pad = table_header_pad(b) if kind == 'table' else 0.0
        # 表格只比纵向：表头文字是居中的，拿它的 x 当表左边界没有意义
        dx = 0.0 if kind == 'table' else float(b.get('x0') or 0) - ln['x0']
        out.append({
            'kind': kind, 'block': b, 'matched': True, 'label': key,
            'dy': (float(b.get('ytop') or 0) + pad) - ln['ytop'],
            'dx': dx,
        })
    return out


def calibrate(spec, pdf_path, values=None):
    values = values or {}
    rendered = measure(pdf_path)
    moved = 0
    worst = 0.0

    for page in spec.get('pages', []):
        idx = page['index']
        rp = rendered[idx - 1] if idx - 1 < len(rendered) else None
        rows = _probe_page(spec, idx, rp, values)
        page_w = float(page.get('width') or 595.3)
        text_w = page_w - float(spec.get('marginLeft') or 76.0) - float(spec.get('marginRight') or 76.0)
        prev_corr = None
        for i, r in enumerate(rows):
            if not r['matched']:
                continue
            b = r['block']
            if r['kind'] == 'image':
                img_w = max(24.0, float((b.get('x1') or 0) - (b.get('x0') or 0)))
                side_float = False
                for tb in spec.get('blocks', []):
                    if tb is b or tb.get('page') != idx or tb.get('kind') != 'text':
                        continue
                    ty0 = float(tb.get('ytop') or 0)
                    ty1 = float(tb.get('ybot') or (ty0 + float(tb.get('size') or 12)))
                    ov_y = min(float(b.get('ybot') or 0), ty1) - max(float(b.get('ytop') or 0), ty0)
                    horiz_sep = (float(b.get('x1') or 0) <= float(tb.get('x0') or 0) + 14.0
                                 or float(b.get('x0') or 0) >= float(tb.get('x1') or 0) - 14.0)
                    if ov_y > 6.0 and horiz_sep and img_w < text_w * 0.45:
                        side_float = True
                        break
                if side_float:
                    continue
            dy = r['dy']
            dx = r['dx']
            worst = max(worst, abs(dy), abs(dx))

            # 纵向：块间相对修正量，页首块用 padTop 撑
            if i == 0 or prev_corr is None:
                if abs(dy) > TOL:
                    b['padTop'] = round(min(MAX_PAD_TOP,
                                            max(0.0, (b.get('padTop') or 0.0) + dy)), 2)
                    moved += 1
            else:
                adj = dy - prev_corr
                if abs(adj) > TOL:
                    b['spaceBefore'] = round(max(0.0, min(MAX_PAD,
                                                         (b.get('spaceBefore') or 0.0) + adj)), 2)
                    moved += 1
            prev_corr = dy

            # 横向只校首行缩进：行宽受换行和字距估算影响太大，不用来做反馈
            # 顶格角色（报头/期号/签发行/章节标题/图注/落款）以及含制表符、
            # 带底边框的块一律顶格，否则报头单位会和红线左端错开
            TOP_ROLES = ('masthead', 'issue', 'issuer', 'heading', 'caption', 'signature')
            pinned = ('\t' in (b.get('text') or '')
                      or bool(b.get('rule'))
                      or b.get('role') in TOP_ROLES)
            if pinned:
                if (b.get('indent') or 0.0) != 0:
                    b['indent'] = 0
                    moved += 1
            elif r['kind'] == 'text' and b.get('align') != 'center' and abs(dx) > TOL:
                b['indent'] = round(max(0.0, min(200.0,
                                                (b.get('indent') or 0.0) + dx)), 2)
                moved += 1

    return spec, {'maxDelta': round(worst, 2), 'moved': moved,
                  'converged': worst <= TOL * 1.5}


def report(spec, pdf_path, values=None):
    """只量不改：给模型/人一张「目标 vs 实测」的偏差表。"""
    values = values or {}
    rendered = measure(pdf_path)
    rows = []
    for page in spec.get('pages', []):
        idx = page['index']
        rp = rendered[idx - 1] if idx - 1 < len(rendered) else None
        for r in _probe_page(spec, idx, rp, values):
            if not r['matched']:
                rows.append({'page': idx, 'kind': r['kind'], 'text': r['label'],
                             'matched': False})
                continue
            rows.append({
                'page': idx, 'kind': r['kind'], 'text': r['label'], 'matched': True,
                'targetY': round(float(r['block'].get('ytop') or 0), 1),
                'dy': round(r['dy'], 1), 'dx': round(r['dx'], 1),
            })
    moved = [r for r in rows if r.get('matched')]
    worst = max((max(abs(r['dy']), abs(r['dx'])) for r in moved), default=0.0)
    return {'pages': len(rendered), 'specPages': len(spec.get('pages', [])),
            'maxDelta': round(worst, 1), 'rows': rows}


if __name__ == '__main__':
    spec = json.load(open(sys.argv[1], encoding='utf-8'))
    values = {}
    if len(sys.argv) > 4 and os.path.exists(sys.argv[4]):
        values = json.load(open(sys.argv[4], encoding='utf-8'))
    if '--report' in sys.argv:
        print(json.dumps(report(spec, sys.argv[2], values), ensure_ascii=False))
        raise SystemExit(0)
    spec, stats = calibrate(spec, sys.argv[2], values)
    with open(sys.argv[3], 'w', encoding='utf-8') as f:
        json.dump(spec, f, ensure_ascii=False, indent=1)
    print(json.dumps(stats, ensure_ascii=False))
