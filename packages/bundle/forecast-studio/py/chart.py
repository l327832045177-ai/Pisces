# -*- coding: utf-8 -*-
"""按 JSON 规格画折线/柱状图，供预报单插图使用。

用法:
  python chart.py <spec.json> [out.png]

spec 结构:
{
  "out": "tide.png",
  "title": "南澳站天文潮预测",
  "xlabel": "时间", "ylabel": "潮位（cm）",
  "x": ["07时","08时",...],
  "y": [-48.2, -30.1, ...],
  "kind": "line" | "bar",
  "color": "#1f77b4",
  "ylim": [-60, 180],
  "highlight": {"from": 7, "to": 12, "label": "预测时段", "color": "#d62728"},
  "size": [6.4, 2.4],
  "dpi": 200
}
"""
import json
import os
import sys

import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt                       # noqa: E402
from matplotlib import font_manager                    # noqa: E402


def cjk_font():
    for name in ('Microsoft YaHei', 'SimHei', 'Noto Sans CJK SC',
                 'Source Han Sans SC', 'SimSun'):
        try:
            font_manager.findfont(name, fallback_to_default=False)
            return name
        except Exception:
            continue
    return None


def main():
    spec = json.load(open(sys.argv[1], encoding='utf-8'))
    out = sys.argv[2] if len(sys.argv) > 2 else (spec.get('out') or 'chart.png')
    os.makedirs(os.path.dirname(os.path.abspath(out)), exist_ok=True)

    font = cjk_font()
    if font:
        plt.rcParams['font.family'] = font
    plt.rcParams['axes.unicode_minus'] = False

    xs = list(spec.get('x') or [])
    ys = [float(v) for v in (spec.get('y') or [])]
    if not ys:
        raise SystemExit('spec.y 为空，没有可画的数据')
    if not xs:
        xs = [str(i + 1) for i in range(len(ys))]

    size = spec.get('size') or [6.4, 2.4]
    fig, ax = plt.subplots(figsize=(float(size[0]), float(size[1])),
                           dpi=int(spec.get('dpi') or 200))

    color = spec.get('color') or '#1f77b4'
    if (spec.get('kind') or 'line') == 'bar':
        ax.bar(range(len(ys)), ys, color=color, width=0.72)
    else:
        ax.plot(range(len(ys)), ys, color=color,
                linewidth=float(spec.get('linewidth') or 1.0),
                marker=spec.get('marker') or None, markersize=2.5)

    if spec.get('ylim'):
        ax.set_ylim(float(spec['ylim'][0]), float(spec['ylim'][1]))
    elif spec.get('ylim_pad'):
        pad = float(spec['ylim_pad'])
        ax.set_ylim(min(ys) - pad, max(ys) + pad)
    if spec.get('hline') is not None:
        ax.axhline(float(spec['hline']), color='#888888', linewidth=0.6,
                   linestyle='--')

    ax.set_xticks(range(len(xs)))
    step = int(spec.get('xstep') or max(1, len(xs) // 12))
    ax.set_xticklabels([xs[i] if i % step == 0 else '' for i in range(len(xs))],
                       fontsize=float(spec.get('tick_size') or 7))
    ax.tick_params(axis='y', labelsize=float(spec.get('tick_size') or 7))
    ax.grid(True, color='#e6e6e6', linewidth=0.5)
    ax.set_axisbelow(True)

    hl = spec.get('highlight')
    if hl:
        a = int(hl.get('from') or 0)
        b = int(hl.get('to') or 0)
        if b > a:
            hl_color = hl.get('color') or '#d62728'
            ax.axvspan(a - 0.5, b - 0.5, color=hl_color, alpha=0.10, zorder=0)
            for edge in (a - 0.5, b - 0.5):
                ax.axvline(edge, color=hl_color, linewidth=1.2, linestyle='-')
            if hl.get('label'):
                lo, hi = ax.get_ylim()
                ax.text((a + b) / 2 - 0.5, hi - (hi - lo) * 0.08,
                        str(hl['label']), ha='center', fontsize=7, color=hl_color)

    if spec.get('title'):
        ax.set_title(spec['title'], fontsize=float(spec.get('title_size') or 9))
    if spec.get('xlabel'):
        ax.set_xlabel(spec['xlabel'], fontsize=7)
    if spec.get('ylabel'):
        ax.set_ylabel(spec['ylabel'], fontsize=7)

    if not spec.get('frame'):
        for spine in ('top', 'right'):
            ax.spines[spine].set_visible(False)

    fig.tight_layout(pad=0.4)
    fig.savefig(out)
    plt.close(fig)
    print(json.dumps({'out': out, 'points': len(ys)}, ensure_ascii=False))


if __name__ == '__main__':
    main()
