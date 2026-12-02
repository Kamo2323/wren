"""Lays full-size shots of every page three across, with a label above each, for the judges.

python judge-sheet.py <shots dir> <theme> <size> <out.png> <page> [<page> ...]
"""
import sys
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

shots, theme, size, out, *pages = sys.argv[1:]
w, h = map(int, size.split("x"))
COLS, GAP, LABEL = 3, 24, 44
rows = -(-len(pages) // COLS)
sheet = Image.new("RGB", (COLS * w + (COLS + 1) * GAP, rows * (h + LABEL) + (rows + 1) * GAP), (60, 60, 64))
draw = ImageDraw.Draw(sheet)
font = ImageFont.truetype("arial.ttf", 30)
for i, page in enumerate(pages):
    x = GAP + (i % COLS) * (w + GAP)
    y = GAP + (i // COLS) * (h + LABEL + GAP)
    draw.text((x, y), f"{page}  ({theme}, {size})", fill=(255, 255, 255), font=font)
    sheet.paste(Image.open(Path(shots) / f"{page}-{theme}-{size}.png").convert("RGB"), (x, y + LABEL))
sheet.save(out, optimize=True)
