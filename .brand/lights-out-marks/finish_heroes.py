"""Finish the Signal Set hero renders (11.9): night haze, bloom, the sequence.

    python finish_heroes.py      # reads out/final/raw-*.png from hero_final.py

Writes out/final/hero-<state>.png, a 4-up sequence sheet, and
lights-out-sequence.mp4 (needs ffmpeg on PATH; skipped if absent).
"""
from __future__ import annotations

import pathlib
import shutil
import subprocess

from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont

HERE = pathlib.Path(__file__).resolve().parent
OUT = HERE / "out" / "final"
STATES = ["lit", "outer-out", "arcs-out", "out"]
LEVEL = {"lit": 1.0, "outer-out": 0.75, "arcs-out": 0.5, "out": 0.18}
CAPTION = {
    "lit": "Idle. The house is awake.",
    "outer-out": "The run counts down: the outer arc goes out.",
    "arcs-out": "Wi-Fi paused, lights down.",
    "out": "Lights out. One point of light stays: the receipt.",
}


def haze(size, level):
    w, h = size
    g = Image.new("RGB", size, (0, 0, 0))
    d = ImageDraw.Draw(g)
    # lavender horizon haze behind the tile, teal heart, both follow the level
    for r, col, a in [(560, (110, 95, 208), 0.30), (330, (0, 210, 180), 0.14)]:
        a *= 0.35 + 0.65 * level
        d.ellipse([w / 2 - r * 1.5, h * 0.5 - r * 0.8, w / 2 + r * 1.5, h * 0.5 + r * 0.8],
                  fill=tuple(int(c * a) for c in col))
    return g.filter(ImageFilter.GaussianBlur(170))


def bloom(img, level):
    lum = img.convert("L").point(lambda v: 0 if v < 150 else min(255, (v - 150) * 3))
    bright = Image.composite(img, Image.new("RGB", img.size), lum)
    b1 = bright.filter(ImageFilter.GaussianBlur(14))
    b2 = bright.filter(ImageFilter.GaussianBlur(48))
    b1 = b1.point(lambda v: int(v * 0.4))
    b2 = b2.point(lambda v: int(v * 0.35))
    return ImageChops.add(ImageChops.add(img, b1), b2)


def finish(state):
    raw = Image.open(OUT / f"raw-{state}.png").convert("RGB")
    lvl = LEVEL[state]
    img = ImageChops.add(raw, haze(raw.size, lvl))
    img = bloom(img, lvl)
    # gentle vignette
    w, h = img.size
    v = Image.new("L", img.size, 0)
    ImageDraw.Draw(v).ellipse([-w * 0.15, -h * 0.25, w * 1.15, h * 1.25], fill=255)
    v = v.filter(ImageFilter.GaussianBlur(160))
    img = Image.composite(img, Image.new("RGB", img.size), v)
    img.save(OUT / f"hero-{state}.png")
    return img


def main():
    frames = [finish(s) for s in STATES]
    w, h = frames[0].size
    s = 0.5
    sheet = Image.new("RGB", (int(w * s) * 2 + 30, int(h * s) * 2 + 30 + 2 * 46), (4, 6, 12))
    try:
        font = ImageFont.truetype("bahnschrift.ttf", 22)
    except OSError:
        font = ImageFont.load_default()
    d = ImageDraw.Draw(sheet)
    for k, (st, im) in enumerate(zip(STATES, frames)):
        x = 10 + (k % 2) * (int(w * s) + 10)
        y = 10 + (k // 2) * (int(h * s) + 56)
        sheet.paste(im.resize((int(w * s), int(h * s)), Image.LANCZOS), (x, y))
        d.text((x + 6, y + int(h * s) + 12), f"{k + 1}. {CAPTION[st]}", fill=(200, 196, 240), font=font)
    sheet.save(OUT / "lights-out-sequence-sheet.png")

    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        print("ffmpeg not found: sequence video skipped")
        return
    seq = OUT / "seq"
    seq.mkdir(exist_ok=True)
    n = 0
    hold, fade = 36, 18
    order = frames + [frames[0]]
    for i in range(len(order) - 1):
        for _ in range(hold if i else hold + 12):
            order[i].save(seq / f"f{n:04d}.png"); n += 1
        for t in range(1, fade + 1):
            Image.blend(order[i], order[i + 1], t / fade).save(seq / f"f{n:04d}.png"); n += 1
    subprocess.run([ffmpeg, "-y", "-loglevel", "error", "-framerate", "30", "-i", str(seq / "f%04d.png"),
                    "-vf", "scale=1280:-2", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "18",
                    str(OUT / "lights-out-sequence.mp4")], check=True)
    shutil.rmtree(seq)
    print("wrote", OUT)


if __name__ == "__main__":
    main()
