"""图表生成（Pillow，无需额外绘图库）。

只做报告需要的两类图：分组柱状图、带目标线的柱状图。
字号、留白按 A4 正文宽度（约 15.9 cm）排版后缩放的思路设定。
"""
from __future__ import annotations

from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

FONT_CANDIDATES = [
    r"C:\Windows\Fonts\msyh.ttc",
    r"C:\Windows\Fonts\simhei.ttf",
    r"C:\Windows\Fonts\simsun.ttc",
]


def _font(size: int) -> ImageFont.FreeTypeFont:
    for candidate in FONT_CANDIDATES:
        if Path(candidate).exists():
            return ImageFont.truetype(candidate, size)
    return ImageFont.load_default()


BG = (255, 255, 255)
INK = (0, 0, 0)
GRID = (200, 200, 200)
PALETTE = [(0, 0, 0), (120, 120, 120), (190, 190, 190)]


def _nice_step(span: float, ticks: int = 6) -> float:
    """选一个'好看'的刻度步长，避免出现 12.5、37.5 这类刻度。"""
    import math

    if span <= 0:
        return 1.0
    raw = span / ticks
    exp = math.floor(math.log10(raw)) if raw > 0 else 0
    base = 10 ** exp
    for multiple in (1, 2, 2.5, 5, 10):
        candidate = multiple * base
        if candidate >= raw:
            return candidate
    return 10 * base


def grouped_bar(path: Path, categories: list[str], series: dict[str, list[float]],
                ylabel: str, ymax: float | None = None, target: float | None = None,
                target_label: str = "", size: tuple[int, int] = (1680, 900)) -> Path:
    width, height = size
    img = Image.new("RGB", size, BG)
    draw = ImageDraw.Draw(img)
    f_tick, f_label = _font(30), _font(34)

    left, right, top, bottom = 170, 60, 90, 150
    plot_w = width - left - right
    plot_h = height - top - bottom

    values = [v for vs in series.values() for v in vs]
    peak = max(values + ([target] if target else []) + [0.0])
    if ymax:
        step = ymax / 6.0
        ticks = 6
    else:
        step = _nice_step(peak * 1.12, 6)
        ticks = max(4, int(peak * 1.12 / step) + (1 if peak > 0 else 1))
        ticks = 6
        while step * ticks < peak * 1.05:
            ticks += 1
    vmax = step * ticks
    if vmax <= 0:
        vmax, step = 1.0, 0.2

    def y_of(v: float) -> float:
        return top + plot_h - (v / vmax) * plot_h

    for i in range(ticks + 1):
        v = step * i
        y = y_of(v)
        draw.line([(left, y), (width - right, y)], fill=GRID, width=1)
        text = f"{v:.0f}" if step >= 1 else f"{v:g}"
        draw.text((left - 18, y), text, font=f_tick, fill=INK, anchor="rm")

    draw.line([(left, top), (left, top + plot_h)], fill=INK, width=3)
    draw.line([(left, top + plot_h), (width - right, top + plot_h)], fill=INK, width=3)

    n_cat = len(categories)
    n_ser = max(1, len(series))
    group_w = plot_w / max(1, n_cat)
    bar_w = group_w * 0.72 / n_ser

    for ci, cat in enumerate(categories):
        gx = left + group_w * ci + group_w * 0.14
        for si, (name, values_s) in enumerate(series.items()):
            v = values_s[ci] if ci < len(values_s) else 0.0
            x0 = gx + bar_w * si
            y0 = y_of(v)
            draw.rectangle([x0, y0, x0 + bar_w * 0.88, top + plot_h],
                           fill=PALETTE[si % len(PALETTE)], outline=INK)
            draw.text((x0 + bar_w * 0.44, y0 - 10), f"{v:g}", font=f_tick, fill=INK, anchor="mb")
        draw.text((left + group_w * (ci + 0.5), top + plot_h + 24), cat,
                  font=f_label, fill=INK, anchor="mt")

    if target is not None:
        ty = y_of(target)
        dash = 26
        x = left
        while x < width - right:
            draw.line([(x, ty), (min(x + dash, width - right), ty)], fill=(200, 0, 0), width=3)
            x += dash * 2

    draw.text((left, 30), ylabel, font=f_label, fill=INK, anchor="la")

    # 图例：目标值作为独立图例项，避免与柱顶数值标签重叠
    lx = left
    for si, name in enumerate(series):
        draw.rectangle([lx, height - 60, lx + 34, height - 32],
                       fill=PALETTE[si % len(PALETTE)], outline=INK)
        draw.text((lx + 46, height - 46), name, font=f_tick, fill=INK, anchor="lm")
        lx += 60 + draw.textlength(name, font=f_tick) + 40
    if target is not None:
        draw.line([(lx, height - 46), (lx + 44, height - 46)], fill=(200, 0, 0), width=3)
        label = f"{target_label or '目标值'} {target:g}"
        draw.text((lx + 56, height - 46), label, font=f_tick, fill=(200, 0, 0), anchor="lm")

    path.parent.mkdir(parents=True, exist_ok=True)
    img.save(path, dpi=(200, 200))
    return path
