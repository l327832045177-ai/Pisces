# -*- coding: utf-8 -*-
"""PDF 逐页渲染为 PNG，供 GUI 预览。用法: python pdf_pages.py <pdf> <out_dir>"""
import os
import sys

import pypdfium2 as pdfium


def main():
    pdf, out = sys.argv[1], sys.argv[2]
    os.makedirs(out, exist_ok=True)
    for f in os.listdir(out):
        if f.startswith('page') and f.endswith('.png'):
            os.remove(os.path.join(out, f))
    doc = pdfium.PdfDocument(pdf)
    for i in range(len(doc)):
        doc[i].render(scale=1.6).to_pil().save(
            os.path.join(out, 'page%02d.png' % (i + 1)))
    print(len(doc))


if __name__ == '__main__':
    main()
