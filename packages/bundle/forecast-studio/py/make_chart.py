# -*- coding: utf-8 -*-
"""
用数据文件生成插图（用于模板里「需要查询数据/上传数据文件作图」的图片槽位）

用法: python make_chart.py <data.json> <out.png> [width_pt] [height_pt]
data.json:
{
  "kind": "line",
  "title": "天文潮",
  "x": ["00:00", "01:00", ...],
  "y": [48, 62, ...],
  "xLabel": "时间",
  "yLabel": "cm",
  "mark": ["07时", "12时"]      // 可选，红色框范围（x 里的值）
}
也接受 "csv": "时间,数值\\n00:00,48\\n..." 形式。
"""
import json
import os
import sys

import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt

# 中文字体：不设就会变成方块
plt.rcParams['font.sans-serif'] = ['Microsoft YaHei', 'SimHei', 'SimSun',
                                   'Noto Sans CJK SC', 'DejaVu Sans']
plt.rcParams['axes.unicode_minus'] = False


def load_points(spec):
    if spec.get('x') and spec.get('y'):
        return [str(a) for a in spec['x']], [float(b) for b in spec['y']]
    csv = spec.get('csv') or ''
    xs, ys = [], []
    for line in csv.splitlines():
        line = line.strip()
        if not line:
            continue
        parts = [p for p in line.replace('\t', ',').split(',') if p.strip() != '']
        if len(parts) < 2:
            continue
        try:
            ys.append(float(parts[-1]))
            xs.append(parts[0].strip())
        except ValueError:
            continue
    return xs, ys


def main():
    spec = json.load(open(sys.argv[1], encoding='utf-8'))
    out = sys.argv[2]
    w = float(sys.argv[3]) if len(sys.argv) > 3 else 442.0
    h = float(sys.argv[4]) if len(sys.argv) > 4 else 152.0
    xs, ys = load_points(spec)
    if not ys:
        raise SystemExit('数据里没有可用的数值点')

    fig = plt.figure(figsize=(w / 72.0, h / 72.0), dpi=300)
    ax = fig.add_axes([0.10, 0.20, 0.88, 0.68])
    ax.plot(range(len(ys)), ys, color='#2E5C9A', linewidth=1.0)
    ax.grid(axis='y', color='#DDDDDD', linewidth=0.5)
    ax.set_axisbelow(True)
    for side in ('left', 'right', 'bottom'):
        ax.spines[side].set_visible(False)
    ax.spines['top'].set_color('#000000')
    ax.spines['top'].set_linewidth(0.7)
    ax.tick_params(axis='x', labelsize=4.6, colors='#595959', length=2, width=0.4)
    ax.tick_params(axis='y', labelsize=4.6, colors='#595959', length=0)

    step = max(1, len(xs) // 8)
    ax.set_xticks(list(range(0, len(xs), step)))
    ax.set_xticklabels([xs[i] for i in range(0, len(xs), step)], rotation=0)

    mark = spec.get('mark')
    if mark and len(mark) == 2 and mark[0] in xs and mark[1] in xs:
        i0, i1 = xs.index(mark[0]), xs.index(mark[1])
        ax.axvspan(i0, i1, facecolor='none', edgecolor='#C00000', linewidth=1.2)

    ax.set_title(spec.get('title', ''), loc='left', fontsize=6.4, fontweight='bold')
    fig.savefig(out, dpi=300, facecolor='white')
    plt.close(fig)
    print(os.path.abspath(out))


if __name__ == '__main__':
    main()
