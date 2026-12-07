# -*- coding: utf-8 -*-
"""
把一份 PDF 摊成「原材料」给模型看：逐行几何 + 图片 + 分隔线 + 页面图，
不做任何合并、分段、字段判断——那些交给模型。

用法: python probe.py <pdf> <out_dir>
输出: <out_dir>/probe.json + <out_dir>/pageNN.png
"""
import json
import os
import sys

import pypdfium2 as pdfium
from pypdfium2 import raw

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import decompose as D            # noqa: E402


def main():
    pdf, out = sys.argv[1], sys.argv[2]
    os.makedirs(out, exist_ok=True)
    doc = pdfium.PdfDocument(pdf)
    pages, lines, images, rules = [], [], [], []
    img_no = 0

    for pi in range(len(doc)):
        pg = doc[pi]
        W, H = pg.get_width(), pg.get_height()
        im = pg.render(scale=2.0).to_pil()
        png = os.path.join(out, 'page%02d.png' % (pi + 1))
        im.save(png)
        pages.append({'index': pi + 1, 'width': round(W, 2),
                      'height': round(H, 2), 'png': png})

        boxes = []
        for o in pg.get_objects():
            if o.type != raw.FPDF_PAGEOBJ_IMAGE:
                continue
            m = o.get_matrix()
            w, h = abs(m.a), abs(m.d)
            if w < 10 or h < 10:
                continue
            ytop = H - (m.f + m.d)
            img_no += 1
            fname = 'img_%d_%d.png' % (pi + 1, img_no)
            try:
                saved = o.extract(os.path.join(out, 'img_%d_%d' % (pi + 1, img_no)))
                if not (saved and os.path.exists(saved)):
                    import glob as _glob
                    hits = [x for x in _glob.glob(os.path.join(out, 'img_%d_%d.*' % (pi + 1, img_no)))
                            if not x.endswith('.json')]
                    saved = hits[0] if hits else None
                fname = os.path.basename(saved) if saved else ''
            except Exception:
                fname = ''
            images.append({'page': pi + 1, 'x': round(m.e, 1),
                           'y': round(ytop, 1), 'w': round(w, 1), 'h': round(h, 1),
                           'file': fname})
            boxes.append({'x0': m.e, 'x1': m.e + w, 'y0': ytop, 'y1': ytop + h})

        for r in D.rules_of(im, H, boxes):
            rules.append({'page': pi + 1, 'y': round(r['y'], 1),
                          'x0': round(r['x0'], 1), 'x1': round(r['x1'], 1),
                          'color': r['color'], 'thickness': r['thickness']})

        for ln in D.lines_of_page(pg, im):
            col = D.ink_color(im, ln['x0'], ln['x1'], ln['ytop'], ln['ybot'])
            item = {'page': pi + 1, 'y': round(ln['ytop'], 1),
                    'x0': round(ln['x0'], 1), 'x1': round(ln['x1'], 1),
                    'size': ln['size'], 'font': ln['font'],
                    'text': ln['text']}
            if ln['bold']:
                item['bold'] = True
            if ln.get('hscale'):
                item['hscale'] = ln['hscale']
            if col and col.upper() not in ('#000000', '#373737'):
                item['color'] = col
            if ln.get('segs'):
                item['segs'] = ln['segs']
            lines.append(item)

    payload = {'pdf': os.path.abspath(pdf), 'pages': pages,
               'lines': lines, 'images': images, 'rules': rules}
    with open(os.path.join(out, 'probe.json'), 'w', encoding='utf-8') as f:
        json.dump(payload, f, ensure_ascii=False, indent=1)
    print(json.dumps({'lines': len(lines), 'images': len(images),
                      'rules': len(rules), 'pages': len(pages)},
                     ensure_ascii=False))


if __name__ == '__main__':
    main()
