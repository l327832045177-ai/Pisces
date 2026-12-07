# -*- coding: utf-8 -*-
"""
预报单 PDF 格式拆解
------------------------------------------------
把一份已有的预报单 PDF 拆成可复用的「版面规格」(spec)：
  - 文本块：字体、字号、加粗、颜色、对齐、首行缩进、行距、段前距、下边框
  - 图片块：位置、尺寸、导出为独立图片
  - 分隔线、页眉线、页码
  - 可变字段：日期/时间/数值等自动识别为 {{fN}} 占位符

用法: python decompose.py <input.pdf> <out_dir>
输出: <out_dir>/spec.json  +  <out_dir>/img_*.png
"""
import ctypes
import json
import os
import re
import sys

import pypdfium2 as pdfium
from pypdfium2 import raw
import numpy as np

FONT_MAP = [
    ('simsun', '宋体'), ('songti', '宋体'), ('fangsong', '仿宋'),
    ('simhei', '黑体'), ('heiti', '黑体'), ('kaiti', '楷体'),
    ('yahei', '微软雅黑'), ('msyh', '微软雅黑'), ('dengxian', '等线'),
]
TIMES = 'Times New Roman'


def map_font(name):
    low = name.lower()
    for key, zh in FONT_MAP:
        if key in low:
            return zh
    if any(k in low for k in ('times', 'arial', 'helvetica', 'calibri')):
        return TIMES
    return '宋体'


def font_of(tp, i):
    buf = ctypes.create_string_buffer(256)
    flags = ctypes.c_int(0)
    try:
        raw.FPDFText_GetFontInfo(tp.raw, i, buf, 256, ctypes.byref(flags))
        return buf.value.decode('utf-8', 'replace')
    except Exception:
        return ''


def size_of(tp, i):
    try:
        return float(raw.FPDFText_GetFontSize(tp.raw, i))
    except Exception:
        return 12.0


def ink_color(im, x0, x1, ytop, ybot):
    a = np.asarray(im.convert('RGB')).astype(int)
    xa, xb = int(max(0, x0 * 2)), int(min(a.shape[1], x1 * 2))
    ya, yb = int(max(0, ytop * 2)), int(min(a.shape[0], ybot * 2))
    if xb - xa < 1 or yb - ya < 1:
        return '#000000'
    crop = a[ya:yb, xa:xb].reshape(-1, 3)
    lum = crop.sum(1)
    dark = crop[lum < 420]
    if len(dark) < 6:
        dark = crop[lum < 620]
    if len(dark) < 3:
        return '#000000'
    order = np.argsort(dark.sum(1))[:max(1, len(dark) // 4)]
    med = np.median(dark[order], axis=0).astype(int)
    if med.max() < 100:
        return '#000000'
    return '#%02X%02X%02X' % tuple(med)


def font_weight(tp, i):
    try:
        return int(raw.FPDFText_GetFontWeight(tp.raw, i))
    except Exception:
        return 400


def render_mode(tp, i):
    """文字渲染模式：0=填充，2=填充+描边（WPS 伪加粗就是这种）。"""
    try:
        obj = raw.FPDFText_GetTextObject(tp.raw, i)
        if not obj:
            return -1
        return int(raw.FPDFTextObj_GetTextRenderMode(obj))
    except Exception:
        return -1


def _wide(ch):
    return ord(ch[0]) > 0x2E80


def lines_of_page(pg, im):
    """按内容流顺序收集字符，再聚成行。

    字号不信 PDF 里声明的 Tf 值（WPS 用 1/20 缩放、Word 用真实磅值），
    优先用中文同宽字符的**字距**反推，字距就是字号；纯西文行退回声明值换算。
    聚行按基线；连字符、下划线这类细字形没有基线高度，按纵向重叠归回所在行。
    """
    H = pg.get_height()
    tp = pg.get_textpage()
    chars = []
    for i in range(tp.count_chars()):
        ch = tp.get_text_range(i, 1)
        if not ch.strip():
            continue
        l, b, r, t = tp.get_charbox(i)
        name = font_of(tp, i)
        mode = render_mode(tp, i)
        bold = (mode in (1, 2, 5, 6) or font_weight(tp, i) >= 600
                or 'bold' in name.lower())
        chars.append({'i': i, 'ch': ch, 'l': l, 'b': b, 'r': r, 't': t,
                      'decl': size_of(tp, i), 'h': t - b,
                      'bold': bold, 'name': name})
    if not chars:
        return []

    heights = sorted(c['h'] for c in chars)
    em = heights[len(heights) // 2] or 10.0

    def new_row(c):
        return {'base': c['b'], 'hmax': max(c['h'], 1.0), 'chars': [c]}

    tall = [c for c in chars if c['h'] >= 0.45 * em]
    thin = [c for c in chars if c['h'] < 0.45 * em]

    rows = []
    for c in tall:
        target = None
        for row in rows:
            if abs(c['b'] - row['base']) <= max(3.0, 0.28 * row['hmax']):
                target = row
                break
        if target is None:
            rows.append(new_row(c))
        else:
            target['chars'].append(c)
            target['hmax'] = max(target['hmax'], c['h'])

    for c in thin:
        best, best_ov = None, 0.0
        for row in rows:
            rt = max(x['t'] for x in row['chars'])
            rb = min(x['b'] for x in row['chars'])
            ov = min(c['t'], rt) - max(c['b'], rb)
            if ov > best_ov:
                best, best_ov = row, ov
        if best is not None:
            best['chars'].append(c)
        else:
            rows.append(new_row(c))

    decl_ratio = sorted(c['h'] / c['decl'] for c in chars
                        if c['decl'] > 0 and c['h'] > 0.5)
    if decl_ratio:
        med = decl_ratio[len(decl_ratio) // 2]
        # WPS 一类生成器把 Tf 值放大了 20 倍（twips，h/decl ≈ 0.045）；
        # Word / LibreOffice 导出的就是真实磅值（h/decl ≈ 0.85~0.95）
        if 0.018 <= med <= 0.12:
            unit = 0.05
        elif med < 0.25 or med > 2.5:
            unit = med / 0.92
        else:
            unit = 1.0
    else:
        unit = 1.0
    unit = min(6.0, max(0.02, unit))

    def _clean_ch(ch):
        if ch == '\ufffe':
            return '-'
        code = ord(ch[0]) if ch else 0
        if code < 0x20 and ch not in ('\t', '\n', '\r'):
            return ''
        if code in (0xFFFE, 0xFFFF):
            return ''
        return ch

    out = []
    for row in rows:
        cs = sorted(row['chars'], key=lambda c: (round(c['l'], 1), c['i']))
        size = max(c['decl'] for c in cs) * unit
        if size <= 0.5:
            continue

        gap_limit = max(12.0, size * 1.8)
        pieces = []
        segs = []
        cur_seg = []
        cur_x0 = None
        for idx, c in enumerate(cs):
            ch = _clean_ch(c['ch'])
            if not ch:
                continue
            prev_edge = cs[idx - 1]['r'] if idx else c['l']
            gap_from_prev_l = (c['l'] - cs[idx - 1]['l']) if idx else 0.0
            gap_from_prev_r = (c['l'] - prev_edge) if idx else 0.0
            if idx and (gap_from_prev_l > gap_limit and gap_from_prev_r > max(4.0, size * 0.45)):
                pieces.append('\t')
                seg_txt = ''.join(cur_seg).strip()
                if seg_txt and cur_x0 is not None:
                    segs.append([round(cur_x0, 1), seg_txt])
                cur_seg = [ch]
                cur_x0 = c['l']
            else:
                if cur_x0 is None:
                    cur_x0 = c['l']
                cur_seg.append(ch)
            pieces.append(ch)
        seg_txt = ''.join(cur_seg).strip()
        if seg_txt and cur_x0 is not None:
            segs.append([round(cur_x0, 1), seg_txt])
        text = ''.join(pieces).strip()
        if not text.strip():
            continue

        x0 = min(c['l'] for c in cs)
        w_last = (cs[-1]['l'] - cs[-2]['l']) if len(cs) > 1 else size
        if not (0.3 * size < w_last <= size * 1.2):
            w_last = size
        x1 = cs[-1]['l'] + w_last
        ytop = H - max(c['t'] for c in cs)
        ybot = H - min(c['b'] for c in cs)
        names = [c['name'] for c in cs]
        ink_chars = [c for c in cs if c['ch'].strip()]
        bold = bool(ink_chars) and all(c['bold'] for c in ink_chars)
        # 横向压缩：只在最后两个字都是同宽中文时才可信（否则量到的是数字的窄字距）
        hscale = None
        if size > 0 and len(cs) > 1 and _wide(cs[-1]['ch']) and _wide(cs[-2]['ch']):
            ratio = w_last / size
            if 0.80 <= ratio < 0.985:
                hscale = round(ratio, 3)
        out.append({'text': text, 'x0': x0, 'x1': x1, 'ytop': ytop,
                    'ybot': ybot, 'size': round(size, 2),
                    'font': map_font(max(names) if names else ''),
                    'bold': bold, 'hscale': hscale,
                    'segs': segs if len(segs) > 1 else None})
    out.sort(key=lambda r: r['ytop'])
    return out


def detect_rows(a, mask, min_ratio, y0, y1):
    hits = []
    for y in range(y0, y1):
        if mask[y].sum() > a.shape[1] * min_ratio:
            xs = np.where(mask[y])[0]
            hits.append((y, xs.min(), xs.max(),
                         '#%02X%02X%02X' % tuple(a[y][xs[len(xs) // 2]])))
    merged = []
    for y, xa, xb, col in hits:
        if merged and y - merged[-1][1] <= 2:
            merged[-1][1] = y
        else:
            merged.append([y, y, xa, xb, col])
    out = []
    for first, last, xa, xb, col in merged:
        thick = (last - first + 1) / 2.0
        if thick > 6:
            continue
        out.append({'y': first / 2.0, 'x0': xa / 2.0, 'x1': xb / 2.0,
                    'thickness': round(thick, 2), 'color': col})
    return out


def rules_of(im, page_h, image_boxes):
    a = np.asarray(im.convert('RGB')).astype(int)
    bg = a[2, 2]
    mask = (np.abs(a - bg).sum(2) > 60)
    h = a.shape[0]
    out = detect_rows(a, mask, 0.45, 0, h)
    # 顶部点线（占宽比例低）
    top = detect_rows(a, mask, 0.20, 0, int(120))
    for r in top:
        if r['y'] < 70 and not any(abs(r['y'] - o['y']) < 2 for o in out):
            out.append(r)
    # 去掉落在图片区域内的线（图表网格线）
    def inside_img(r):
        for box in image_boxes:
            if (box['x0'] - 2 <= r['x0'] and r['x1'] <= box['x1'] + 2
                    and box['y0'] - 2 <= r['y'] <= box['y1'] + 2):
                return True
        return False
    out = [r for r in out if not inside_img(r)]
    out.sort(key=lambda r: r['y'])
    return out


FIELD_PATTERNS = [
    (re.compile(r'(0?[1-9]|1[0-2])\s*月\s*(0?[1-9]|[12]\d|3[01])\s*日'), 'date'),
    (re.compile(r'\d{1,2}\s*时\s*\d{1,2}\s*分'), 'time'),
    (re.compile(r'\d{1,2}\s*时\s*[-~—]\s*\d{1,2}\s*时'), 'period'),
    (re.compile(r'-?\d+(?:\.\d+)?\s*[-~—]\s*-?\d+(?:\.\d+)?'), 'range'),
    (re.compile(r'-?\d+(?:\.\d+)?'), 'number'),
]

LABEL_RULES = [
    ('浪高', '浪高'), ('潮位', '潮位'), ('流速', '流速'),
    ('阵风', '阵风'), ('级', '风力'), ('米/秒', '流速'),
    ('厘米', '潮位'), ('米', '浪高'), ('高程', '高程'),
]


def guess_label(text, s, e):
    before = text[max(0, s - 8):s]
    after = text[e:e + 4]
    if before.endswith('第') and after.startswith('期'):
        return '期号'
    if after.startswith('高程'):
        return '高程'
    for key, label in LABEL_RULES:
        if key in before:
            return label
    if after.startswith('米/秒') or after.startswith('米每秒'):
        return '流速'
    if after.startswith('厘米'):
        return '潮位'
    if after.startswith('米'):
        return '浪高'
    if after.startswith('级'):
        return '风力'
    return ''


def extract_fields(blocks):
    fields, n = [], [0]

    def add(sample, label, kind, block_idx, context=''):
        n[0] += 1
        key = 'f%d' % n[0]
        fields.append({'key': key, 'label': label or ('字段%d' % n[0]),
                       'kind': kind, 'sample': sample, 'block': block_idx,
                       'context': context, 'variable': True})
        return key

    for bi, b in enumerate(blocks):
        if b['kind'] != 'text':
            continue
        text = b['text']
        hits = []
        for pat, kind in FIELD_PATTERNS:
            for m in pat.finditer(text):
                if any(s < m.end() and m.start() < e for s, e, _ in hits):
                    continue
                hits.append((m.start(), m.end(), kind))
        hits.sort(key=lambda h: -h[0])
        for s, e, kind in hits:
            sample = text[s:e]
            # 章节序号（单个数字 + 顿号）属于版面结构，不做可变字段
            if sample.isdigit() and len(sample) == 1 and text[e:e + 1] == '、':
                continue
            if sample.isdigit() and len(sample) == 1 and text[max(0, s - 1):s] == '图':
                continue
            default = {'date': '日期', 'time': '时间', 'period': '时段'}.get(kind, '')
            ctx = text[max(0, s - 10):s] + '◻' + text[e:e + 10]
            key = add(sample, guess_label(text, s, e) or default, kind, bi, ctx)
            text = text[:s] + '{{%s}}' % key + text[e:]
        b['text'] = text
    return fields


def decompose(pdf_path, out_dir):
    os.makedirs(out_dir, exist_ok=True)
    doc = pdfium.PdfDocument(pdf_path)
    pages, blocks, images = [], [], []
    img_no = [0]

    for pi in range(len(doc)):
        pg = doc[pi]
        W, H = pg.get_width(), pg.get_height()
        im = pg.render(scale=2.0).to_pil()

        page_images = []
        for o in pg.get_objects():
            if o.type != raw.FPDF_PAGEOBJ_IMAGE:
                continue
            m = o.get_matrix()
            w, h = abs(m.a), abs(m.d)
            if w < 10 or h < 10:
                continue
            img_no[0] += 1
            base = 'img_p%d_%d' % (pi + 1, img_no[0])
            path = os.path.join(out_dir, base)
            try:
                saved = o.extract(path)
                if not (saved and os.path.exists(saved)):
                    import glob as _glob
                    hits = [h for h in _glob.glob(path + '.*') if not h.endswith('.json')]
                    if not hits:
                        raise RuntimeError('no image file written')
                    saved = hits[0]
                fname = os.path.basename(saved)
            except Exception as exc:
                print('WARN image export failed:', exc, file=sys.stderr)
                continue
            box = {'x0': m.e, 'x1': m.e + w, 'y0': H - (m.f + m.d), 'y1': H - m.f}
            page_images.append((box, {'id': 'im%d' % img_no[0], 'file': fname,
                                      'page': pi + 1, 'x': round(m.e, 2),
                                      'y': round(H - (m.f + m.d), 2),
                                      'w': round(w, 2), 'h': round(h, 2),
                                      'mode': 'reuse', 'asset': fname, 'note': ''}))
            images.append(page_images[-1][1])

        boxes = [b for b, _ in page_images]
        rules = rules_of(im, H, boxes)
        lines = lines_of_page(pg, im)

        # 页码
        page_number = ''
        kept = []
        for ln in lines:
            if ln['text'].strip().isdigit() and ln['ybot'] > H - 90:
                page_number = ln['text'].strip()
            else:
                kept.append(ln)
        lines = kept
        for ln in lines:
            ln['color'] = ink_color(im, ln['x0'], ln['x1'], ln['ytop'], ln['ybot'])

        pages.append({'index': pi + 1, 'width': round(W, 2),
                      'height': round(H, 2), 'pageNumber': page_number})

        # 段落聚合
        paras = []
        for ln in lines:
            prev = paras[-1] if paras else None
            same = (prev and abs(prev['size'] - ln['size']) < 0.7
                    and prev['font'] == ln['font'] and prev['bold'] == ln['bold']
                    and prev['color'] == ln['color'])
            gap = (ln['ytop'] - prev['last_bot']) if prev else 999
            pitch = prev['pitch'] if prev else 28
            indented = bool(prev) and ln['x0'] > prev['first_x0'] - (prev['size'] * 0.35)
            if same and gap < max(pitch * 1.7, 14) and not indented:
                prev['lines'].append(ln)
                prev['last_bot'] = ln['ybot']
                prev['x1'] = max(prev['x1'], ln['x1'])
            else:
                paras.append({'lines': [ln], 'size': ln['size'], 'font': ln['font'],
                              'bold': ln['bold'], 'color': ln['color'],
                              'x0': ln['x0'], 'first_x0': ln['x0'], 'x1': ln['x1'],
                              'ytop': ln['ytop'], 'last_bot': ln['ybot'],
                              'pitch': max(28.0, round(ln['size'] * 1.2, 1))})

        for p in paras:
            p['text'] = ''.join(x['text'] for x in p['lines'])
            if len(p['lines']) > 1:
                ds = sorted(p['lines'][i + 1]['ybot'] - p['lines'][i]['ybot']
                            for i in range(len(p['lines']) - 1))
                ds = [d for d in ds if d > 2]
                if ds:
                    p['pitch'] = round(ds[len(ds) // 2], 2)
            p['x1'] = max(l['x1'] for l in p['lines'])

        for p in paras:
            blocks.append({'kind': 'text', 'page': pi + 1, 'text': p['text'],
                           'size': p['size'], 'font': p['font'], 'bold': p['bold'],
                           'color': p['color'], 'x0': round(p['x0'], 2),
                           'x1': round(p['x1'], 2), 'ytop': round(p['ytop'], 2),
                           'ybot': round(p['last_bot'], 2),
                           'lineSpacing': p['pitch'], 'indent': 0,
                           'align': 'left', 'rule': None,
                           'spaceBefore': 0.0, 'padTop': 0.0,
                           'hscale': (p['lines'][0].get('hscale')
                                      if len(p['lines']) == 1 else None)})
        for r in rules:
            blocks.append({'kind': 'rule', 'page': pi + 1, 'y': round(r['y'], 2),
                           'ytop': round(r['y'], 2), 'ybot': round(r['y'], 2),
                           'x0': round(r['x0'], 2), 'x1': round(r['x1'], 2),
                           'thickness': r['thickness'], 'color': r['color']})
        for _, img in page_images:
            blocks.append({'kind': 'image', 'page': pi + 1, 'imageId': img['id'],
                           'ytop': img['y'], 'ybot': round(img['y'] + img['h'], 2),
                           'x0': img['x'], 'x1': round(img['x'] + img['w'], 2)})

    W = pages[0]['width']
    body = [b for b in blocks if b['kind'] == 'text']
    margin_l = round(min(b['x0'] for b in body), 1) if body else 76.0
    margin_r = round(W - max(b['x1'] for b in body), 1) if body else 76.0
    if margin_r < 20:
        margin_r = margin_l

    blocks.sort(key=lambda b: (b['page'], b['ytop']))

    for b in blocks:
        if b['kind'] != 'text':
            continue
        centre = (b['x0'] + b['x1']) / 2.0
        if abs(centre - W / 2.0) < 12 and b['x0'] > margin_l + 6:
            b['align'] = 'center'
            b['indent'] = 0
        elif b['x0'] > margin_l + 6:
            b['align'] = 'justify'
            b['indent'] = round(b['x0'] - margin_l, 1)
        else:
            b['align'] = 'justify' if b['size'] <= 16.5 else 'center'
            b['indent'] = 0

    # 分隔线挂到上方文本块
    for r in [x for x in blocks if x['kind'] == 'rule']:
        best = None
        for b in blocks:
            if b['kind'] != 'text' or b['page'] != r['page']:
                continue
            gap = r['y'] - b['ybot']
            if 0 < gap < 16 and (best is None or gap < best[0]):
                best = (gap, b)
        if best:
            best[1]['rule'] = {'color': r['color'], 'size': max(0.75, r['thickness'])}
            r['attached'] = True
    blocks = [b for b in blocks if b['kind'] != 'rule' or not b.get('attached')]

    header_rule = None
    top = [b for b in blocks if b['kind'] == 'rule' and b['y'] < 70]
    if top:
        header_rule = {'color': top[0]['color'], 'size': max(0.5, top[0]['thickness'])}
        blocks = [b for b in blocks if b not in top]

    prev = None
    for b in blocks:
        if b['kind'] != 'text':
            prev = b
            continue
        if prev and prev['page'] == b['page']:
            ref = prev['ybot']
            gap = b['ytop'] - ref
            b['spaceBefore'] = round(max(0.0, min(gap - (b['lineSpacing'] - b['size']), 60.0)), 1)
        prev = b

    # 底边距按原稿最低的内容算，留 8pt 余量；否则最后一行会被挤到下一页
    H0 = pages[0]['height']
    lowest = max((b['ybot'] for b in blocks if b['kind'] in ('text', 'image')),
                 default=H0 - 70)
    margin_b = round(max(30.0, min(80.0, H0 - lowest - 26)), 1)

    fields = extract_fields(blocks)
    spec = {'pageCount': len(pages), 'pages': pages,
            'marginLeft': margin_l, 'marginRight': margin_r,
            'marginBottom': margin_b,
            'headerRule': header_rule, 'blocks': blocks,
            'images': images, 'fields': fields}
    with open(os.path.join(out_dir, 'spec.json'), 'w', encoding='utf-8') as f:
        json.dump(spec, f, ensure_ascii=False, indent=1)
    return spec


if __name__ == '__main__':
    spec = decompose(sys.argv[1], sys.argv[2])
    print(json.dumps({'blocks': len(spec['blocks']), 'images': len(spec['images']),
                      'fields': len(spec['fields'])}, ensure_ascii=False))
