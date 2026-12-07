"""把 PDF 渲染成逐页 PNG、文本与缩略图总览，用于版式核查。

依赖 pypdfium2 / pypdf，安装在 tools/_vendor（通过 PYTHONPATH 或 sys.path 注入），
不进入业务库依赖。

用法：
    python tools/render_pages.py <pdf> <输出目录> [--scale 1.4] [--cols 4]
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

VENDOR = Path(__file__).resolve().parent / "_vendor"
if VENDOR.exists() and str(VENDOR) not in sys.path:
    sys.path.insert(0, str(VENDOR))

import pypdfium2 as pdfium          # noqa: E402
from PIL import Image, ImageDraw, ImageFont  # noqa: E402
from pypdf import PdfReader          # noqa: E402


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("pdf")
    parser.add_argument("outdir")
    parser.add_argument("--scale", type=float, default=1.4)
    parser.add_argument("--cols", type=int, default=4)
    parser.add_argument("--font", default=r"C:\Windows\Fonts\simsun.ttc")
    args = parser.parse_args()

    pdf = Path(args.pdf).resolve()
    outdir = Path(args.outdir).resolve()
    outdir.mkdir(parents=True, exist_ok=True)

    reader = PdfReader(str(pdf))
    document = pdfium.PdfDocument(str(pdf))
    rows = []
    for index in range(len(document)):
        page = document[index]
        image = page.render(scale=args.scale).to_pil().convert("RGB")
        image.save(outdir / f"page-{index + 1:02d}.png")
        text = reader.pages[index].extract_text() or ""
        (outdir / f"page-{index + 1:02d}.txt").write_text(text, encoding="utf-8")
        rows.append({"page": index + 1, "chars": len(text),
                     "start": text[:90].replace("\n", " ")})

    font = ImageFont.truetype(args.font, 20)
    thumb_w, thumb_h = 430, 600
    thumbs = []
    for index in range(len(document)):
        image = Image.open(outdir / f"page-{index + 1:02d}.png")
        image.thumbnail((thumb_w, thumb_h))
        canvas = Image.new("RGB", (thumb_w + 20, thumb_h + 40), "white")
        canvas.paste(image, ((thumb_w + 20 - image.width) // 2, 30))
        ImageDraw.Draw(canvas).text((6, 4), str(index + 1), fill="black", font=font)
        thumbs.append(canvas)

    cols = args.cols
    rows_n = (len(thumbs) + cols - 1) // cols
    sheet = Image.new("RGB", ((thumb_w + 20) * cols, (thumb_h + 40) * rows_n), "#dddddd")
    for i, thumb in enumerate(thumbs):
        sheet.paste(thumb, ((i % cols) * (thumb_w + 20), (i // cols) * (thumb_h + 40)))
    sheet.save(outdir / "overview.png")

    (outdir / "page_audit.json").write_text(
        json.dumps(rows, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"页数 {len(document)}，总览图 {outdir / 'overview.png'}")
    empty = [r["page"] for r in rows if r["chars"] < 120]
    print(f"文字量过少的页：{empty if empty else '无'}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
