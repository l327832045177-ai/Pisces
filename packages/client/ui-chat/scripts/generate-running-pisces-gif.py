"""Generate the transparent rotating PISCES status mark used by Chat."""

from __future__ import annotations

import math
from pathlib import Path

import numpy as np
import skia
from PIL import Image


OUTPUT = Path(__file__).resolve().parents[1] / "src" / "client" / "assets" / "running-pisces@2x.gif"
FRAME_SIZE = 56
RENDER_SIZE = FRAME_SIZE * 2
FRAME_COUNT = 36
FRAME_DURATION_MS = 50
MARK_PATH = " ".join(
    (
        "M 5 32 C 7 16 19 6 34 6 C 44 6 52 11 56 18 C 57 20 56 21 54 21 C 46 23 40 22 35 19 Q 32 23 26 25 Q 28 20 29 16 C 25 14 22 15 19 17 C 16 19 14 22 13 25 L 20 26 L 11 31 L 5 39 Z",
        "M 59 32 C 57 48 45 58 30 58 C 20 58 12 53 8 46 C 7 44 8 43 10 43 C 18 41 24 42 29 45 Q 32 41 38 39 Q 36 44 35 48 C 39 50 42 49 45 47 C 48 45 50 42 51 39 L 44 38 L 53 33 L 59 25 Z",
        "M 49 16 a 1.5 1.5 0 1 0 3 0 a 1.5 1.5 0 1 0 -3 0 Z M 12 48 a 1.5 1.5 0 1 0 3 0 a 1.5 1.5 0 1 0 -3 0 Z",
    )
)


def render_frame(angle: float) -> Image.Image:
    svg = f"""
    <svg xmlns="http://www.w3.org/2000/svg" width="{RENDER_SIZE}" height="{RENDER_SIZE}" viewBox="0 0 64 64">
      <defs>
        <linearGradient id="ink" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stop-color="#149ED4"/>
          <stop offset="0.52" stop-color="#147BCC"/>
          <stop offset="1" stop-color="#2457BF"/>
        </linearGradient>
      </defs>
      <g transform="rotate({angle:.6f} 32 32) translate(6 6) scale(0.8125)">
        <path d="{MARK_PATH}" fill="url(#ink)" fill-rule="evenodd"/>
      </g>
    </svg>
    """
    dom = skia.SVGDOM.MakeFromStream(skia.MemoryStream.MakeCopy(svg.encode("utf-8")))
    if dom is None:
        raise RuntimeError("Skia could not parse the PISCES SVG frame")
    surface = skia.Surface(RENDER_SIZE, RENDER_SIZE)
    canvas = surface.getCanvas()
    canvas.clear(skia.ColorTRANSPARENT)
    dom.render(canvas)
    rgba = Image.fromarray(np.array(surface.makeImageSnapshot()), "RGBA")
    return rgba.resize((FRAME_SIZE, FRAME_SIZE), Image.Resampling.LANCZOS)


def palette() -> tuple[list[int], np.ndarray]:
    stops = ((0.0, (20, 158, 212)), (0.52, (20, 123, 204)), (1.0, (36, 87, 191)))
    colors: list[tuple[int, int, int]] = []
    for index in range(64):
        position = index / 63
        left, right = stops[0], stops[-1]
        for start, end in zip(stops, stops[1:]):
            if start[0] <= position <= end[0]:
                left, right = start, end
                break
        phase = (position - left[0]) / (right[0] - left[0])
        colors.append(tuple(round(a + (b - a) * phase) for a, b in zip(left[1], right[1])))
    values = [0, 0, 0]
    for color in colors:
        values.extend(color)
    values.extend([0] * (768 - len(values)))
    return values, np.asarray(colors, dtype=np.int16)


def indexed_frame(frame: Image.Image, gif_palette: list[int], colors: np.ndarray) -> Image.Image:
    rgba = np.asarray(frame, dtype=np.uint8)
    alpha = rgba[:, :, 3]
    rgb = rgba[:, :, :3].astype(np.int16)
    distances = ((rgb[:, :, None, :] - colors[None, None, :, :]) ** 2).sum(axis=3)
    indices = np.argmin(distances, axis=2).astype(np.uint8) + 1
    indices[alpha < 24] = 0
    result = Image.fromarray(indices, "P")
    result.putpalette(gif_palette)
    result.info["transparency"] = 0
    return result


def main() -> None:
    gif_palette, colors = palette()
    frames = [
        indexed_frame(render_frame(360 * index / FRAME_COUNT), gif_palette, colors)
        for index in range(FRAME_COUNT)
    ]
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    frames[0].save(
        OUTPUT,
        save_all=True,
        append_images=frames[1:],
        duration=FRAME_DURATION_MS,
        loop=0,
        disposal=2,
        transparency=0,
        optimize=False,
    )
    print(f"wrote {OUTPUT} ({FRAME_COUNT} frames, {FRAME_DURATION_MS} ms each)")


if __name__ == "__main__":
    main()
