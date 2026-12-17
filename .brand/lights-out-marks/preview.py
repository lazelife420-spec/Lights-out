"""Quick contact sheet: every direction x state, large and at 1:1 small sizes."""
import pathlib
import sys

from playwright.sync_api import sync_playwright

import marks as M

HERE = pathlib.Path(__file__).resolve().parent
OUT = HERE / "out"
OUT.mkdir(exist_ok=True)


def icon(fn, state, size, surface="dark", small=None):
    small = size <= 24 if small is None else small
    body = M.svg_body(fn, state, small, surface)
    return f'<svg width="{size}" height="{size}" viewBox="0 0 100 100">{body}</svg>'


rows = []
for key, name, fn, _ in M.DIRECTIONS:
    cells = []
    for st, label in M.STATES:
        cells.append(f'<div class="c"><div>{icon(fn, st, 160)}</div><div class="s">{icon(fn, st, 16)} {icon(fn, st, 24)} {icon(fn, st, 32)}</div><span>{label}</span></div>')
    light = icon(fn, "idle", 160, "light")
    rows.append(f'<section><h2>{name}</h2><div class="r">{"".join(cells)}<div class="c lt">{light}<div class="s">{icon(fn, "idle", 16, "light")} {icon(fn, "idle", 24, "light")}</div><span>Light</span></div></div></section>')

html = f"""<html><body style="margin:0;background:#11151c;color:#cfd6e0;font:13px Segoe UI;padding:20px">
<style>section{{margin-bottom:18px}} h2{{margin:0 0 8px;font:600 16px Segoe UI}} .r{{display:flex;gap:16px}} .c{{text-align:center}} .s{{display:flex;gap:8px;justify-content:center;align-items:center;margin:6px 0}} .lt{{background:#e8eaef;padding:6px;border-radius:8px;color:#333}}</style>
{''.join(rows)}</body></html>"""
(OUT / "preview.html").write_text(html, encoding="utf-8")
with sync_playwright() as p:
    b = p.chromium.launch(channel="msedge")
    pg = b.new_page(viewport={"width": 1180, "height": 900}, device_scale_factor=1)
    pg.goto((OUT / "preview.html").as_uri())
    pg.screenshot(path=str(OUT / "preview.png"), full_page=True)
    b.close()
print("ok", OUT / "preview.png")
