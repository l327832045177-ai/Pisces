# -*- coding: utf-8 -*-
"""把 probe.json 压成给模型看的紧凑版面清单（省 token，但保留判断所需的全部信息）。"""

import json
import sys


def main():
    probe = json.load(open(sys.argv[1], encoding='utf-8'))
    out = []
    for pg in probe['pages']:
        out.append('## 第 %d 页  画布 %.1f x %.1f' % (pg['index'], pg['width'], pg['height']))
        rows = [l for l in probe['lines'] if l['page'] == pg['index']]
        for l in rows:
            flags = []
            if l.get('bold'):
                flags.append('粗')
            if l.get('color'):
                flags.append(l['color'])
            if l.get('hscale'):
                flags.append('压缩%.2f' % l['hscale'])
            seg_hint = ''
            if l.get('segs') and len(l['segs']) > 1:
                seg_hint = '  列:' + ' | '.join('@%.0f:%s' % (sx, st) for sx, st in l['segs'])
            out.append('y=%-6.1f x=%-5.1f..%-5.1f sz=%-4.1f %-4s %-6s %s%s'
                       % (l['y'], l['x0'], l['x1'], l['size'], l['font'],
                          ''.join(flags), repr(l['text']), seg_hint))
        for im in probe['images']:
            if im['page'] == pg['index']:
                out.append('图片 x=%.1f y=%.1f w=%.1f h=%.1f'
                           % (im['x'], im['y'], im['w'], im['h']))
        for r in probe['rules']:
            if r['page'] == pg['index']:
                out.append('横线 y=%.1f x=%.1f..%.1f 色=%s 粗=%.1f'
                           % (r['y'], r['x0'], r['x1'], r['color'], r['thickness']))
    print('\n'.join(out))


if __name__ == '__main__':
    main()
