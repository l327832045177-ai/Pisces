# -*- coding: utf-8 -*-
"""在成品 PDF 上定位若干「目标文字」的精确矩形框，供前端做高亮标点。

用法:
  python locate.py <pdf> <targets.json> [out.json]

targets.json: [{"id":"i1","text":"-48"}, ...]
输出: {"page":{"width":595.3,"height":841.9},
       "highlights":[{"issueId":"i1","page":1,"x0":..,"ytop":..,"x1":..,"ybot":..,
                      "x0p":..,"ytopP":..,"x1p":..,"ybotP":..}]}
百分比以页面左上角为原点，方便前端直接按比例铺层。
"""
import json
import sys

import pypdfium2 as pdfium


def page_chars(pg):
    tp = pg.get_textpage()
    n = tp.count_chars()
    out = []
    for i in range(n):
        try:
            ch = tp.get_text_range(i, 1)
            box = tp.get_charbox(i)
        except Exception:
            continue
        if not ch or box is None:
            continue
        out.append((ch, box))
    return out


PLACEHOLDERS = set('\uff3f_\u2026\u00b7\u00ad~-')


def normalize(chars, skip_placeholders=False):
    """拼成一串并记住每个字符原来的下标。

    skip_placeholders=True 时把下划线、省略号这类占位符也跳过，
    用来匹配「页面上渲染成 ＿＿＿ 但正文里写的是别的」的情况。
    """
    text = []
    idx = []
    for i, (ch, _box) in enumerate(chars):
        if ch.isspace():
            continue
        if skip_placeholders and ch in PLACEHOLDERS:
            continue
        text.append(ch)
        idx.append(i)
    return ''.join(text), idx


def union_boxes(chars, positions):
    left = min(chars[p][1][0] for p in positions)
    bottom = min(chars[p][1][1] for p in positions)
    right = max(chars[p][1][2] for p in positions)
    top = max(chars[p][1][3] for p in positions)
    return left, bottom, right, top


def main():
    pdf_path = sys.argv[1]
    targets = json.load(open(sys.argv[2], encoding='utf-8'))
    doc = pdfium.PdfDocument(pdf_path)
    width = doc[0].get_width()
    height = doc[0].get_height()

    # 先把每页的字符与归一化文本准备好
    pages = []
    for pi in range(len(doc)):
        pg = doc[pi]
        chars = page_chars(pg)
        text, idx = normalize(chars)
        flat, flat_idx = normalize(chars, skip_placeholders=True)
        pages.append({
            'chars': chars, 'text': text, 'idx': idx,
            'flat': flat, 'flatIdx': flat_idx, 'height': pg.get_height(),
        })

    highlights = []
    for item in targets:
        # 先用精确目标文字；找不到再退到「所在段落」的关键词，避免缺测类问题无处可标
        wants = []
        for raw in (item.get('text'), item.get('fallback')):
            w = ''.join(str(raw or '').split())
            if w and w not in wants:
                wants.append(w)

        hit_any = False
        for wi, want in enumerate(wants):
            if hit_any:
                break
            for pi, page in enumerate(pages):
                if hit_any:
                    break
                start = 0
                found = 0
                # 先按原样匹配，匹配不到再忽略占位符匹配一次
                for use_flat in (False, True):
                    if found >= 3:
                        break
                    hay = page['flat'] if use_flat else page['text']
                    mapidx = page['flatIdx'] if use_flat else page['idx']
                    needle = ''.join(c for c in want
                                     if not (use_flat and c in PLACEHOLDERS))
                    if not needle:
                        continue
                    at = hay.find(needle, 0 if use_flat else start)
                    if at < 0:
                        continue
                    start = at + len(needle)
                    positions = [mapidx[at + k] for k in range(len(needle))]
                    l, b, r, t = union_boxes(page['chars'], positions)
                    h = page['height']
                    highlights.append({
                        'issueId': item.get('id'),
                        'page': pi + 1,
                        # stage=primary 表示目标文字原样还在页面上；fallback 是靠段落名兜底定位的
                        'stage': 'primary' if wi == 0 else 'fallback',
                        'matched': want,
                        'x0': round(l, 1), 'ytop': round(h - t, 1),
                        'x1': round(r, 1), 'ybot': round(h - b, 1),
                        'x0p': round(l / width * 100, 2),
                        'ytopP': round((h - t) / h * 100, 2),
                        'x1p': round(r / width * 100, 2),
                        'ybotP': round((h - b) / h * 100, 2),
                    })
                    found += 1
                    hit_any = True
                    start = at + len(want)

    print(json.dumps({
        'page': {'width': round(width, 1), 'height': round(height, 1)},
        'highlights': highlights,
    }, ensure_ascii=False))


if __name__ == '__main__':
    main()
