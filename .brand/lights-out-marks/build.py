"""Lights Out identity: exports and in-context boards for every direction.

    python build.py        # svg/, png/, ico/ per direction + board_<key>.png + board_overview.png

Headless (Playwright + installed Edge). Heroes come from hero_blender.py
(out/hero/<key>.png). Nothing here touches the app.
"""
from __future__ import annotations

import base64
import io
import json
import pathlib

from PIL import Image
from playwright.sync_api import sync_playwright

import marks as M

HERE = pathlib.Path(__file__).resolve().parent
OUT = HERE / "out"
CV = pathlib.Path(r"C:\Users\KickA\Projects\Worktrees\CacheVault\cv-1.1.2-integration\.brand\vault-precision-cut\out\png")
PICK = "signal-set"
SIZES = [16, 20, 24, 32, 40, 48, 64, 128, 256, 512]
SERIF = "Georgia,'Times New Roman',serif"
SANS = "'Segoe UI',system-ui,sans-serif"


def svg(fn, state="idle", size=100, surface="dark", tile=True, small=None):
    small = size <= 24 if small is None else small
    k = 1.1 if small else 1.14          # mark coverage ~78% of the tile, like Cache Vault's 76%
    return f'<svg width="{size}" height="{size}" viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg">{M.svg_body(fn, state, small, surface, tile, scale_mark=k)}</svg>'


def tray_svg(fn, state, size=16, surface="dark"):
    # The tray glyph has no tile: the taskbar is the ground. Scaled up a little.
    return f'<svg width="{size}" height="{size}" viewBox="6 6 88 88" xmlns="http://www.w3.org/2000/svg">{M.svg_body(fn, state, True, surface, tile=False)}</svg>'


def data_uri(path):
    return "data:image/png;base64," + base64.b64encode(pathlib.Path(path).read_bytes()).decode()


def lockup(fn, surface="dark", scale=1.0):
    dark = surface == "dark"
    fg = M.WHITE if dark else "#0B0F1C"
    sub = M.MUTED if dark else "#4A5663"
    gold = M.GOLD if dark else "#9C6A2E"
    bg = "#070A12" if dark else "#F4F5F8"
    return f'''<div class="lockup" style="background:{bg}">
      {svg(fn, "idle", int(112 * scale), surface)}
      <div><div class="wm" style="color:{fg}">Lights Out<sup>™</sup></div><div style="width:46px;height:3px;background:{M.LAVENDER if dark else M.LAV_DEEP};margin-top:12px"></div>
      <div class="tag" style="color:{fg}">LAST LIGHT · FIRST LIGHT · PROOF</div>
      <div class="desc" style="color:{sub}">Local-first bedtime and morning routine.</div>
      <div class="credit" style="color:{gold}">PRODUCT BY THE PROOF FOUNDRY™</div></div></div>'''


def taskbar(fn, surface, state="count"):
    dark = surface == "dark"
    bar = "#101318" if dark else "#E9ECF1"
    fg = "#E6E9EE" if dark else "#1A1F27"
    dummy = ["#3B82F6", "#F59E0B", "#10B981", "#8B5CF6"]
    pins = "".join(f'<span class="pin"><i style="background:{c}"></i></span>' for c in dummy)
    return f'''<div class="taskbar" style="background:{bar};color:{fg}">
      <span class="start">{_win_logo(fg)}</span><span class="search" style="border-color:{'#2a2f38' if dark else '#c9ced8'}">Type here to search</span>
      {pins}<span class="pin active">{svg(fn, "idle", 24, surface)}<b></b></span>
      <span class="sp"></span>
      <span class="tray"><span class="chev">^</span>{tray_svg(fn, state, 16, surface)}<span class="sysi">◔</span><span class="sysi">🔈</span>
      <span class="clock">1:39 AM<br>12/17/2026</span></span></div>'''


def _win_logo(c):
    return f'<svg width="16" height="16" viewBox="0 0 16 16"><path fill="{c}" d="M0 2.2 6.5 1.3v6.2H0zM7.3 1.2 16 0v7.5H7.3zM0 8.3h6.5v6.3L0 13.7zM7.3 8.3H16V16l-8.7-1.2z"/></svg>'


def clock_face(fn, night=False):
    """The app's Timer clock with the mark where the lamp sits today."""
    ring = "#2b1515" if night else "#1a2330"
    glow = "rgba(255,70,50,.18)" if night else "rgba(169,156,245,.18)"
    txt = "#d65a4a" if night else "#f2f7f8"
    surface = "mono-red" if night else "dark"
    body = M.svg_body(fn, "count", False, "dark", tile=False)
    if night:
        body = body.replace(M.WHITE, "#d65a4a").replace(M.LAVENDER, "#8a2f28").replace(M.TEAL, "#b0463a")
    return f'''<div class="face" style="box-shadow:0 0 60px {glow};border-color:{ring}">
      <svg class="face-mark" width="64" height="64" viewBox="0 0 100 100">{body}</svg>
      <div class="face-label" style="color:{txt};opacity:.7">{'NIGHT MODE' if night else 'WINDING DOWN'}</div>
      <div class="face-time" style="color:{txt}">24:18</div>
      <div class="face-sub" style="color:{txt};opacity:.6">Sleep at 1:58 AM · Wi-Fi off at 1:50</div></div>''' + ("" if surface else "")


def browser_tab(fn, surface):
    dark = surface == "dark"
    bg = "#202124" if dark else "#DEE1E6"
    tab = "#35363A" if dark else "#FFFFFF"
    fg = "#E8EAED" if dark else "#202124"
    return f'''<div class="browser" style="background:{bg}"><div class="btab" style="background:{tab};color:{fg}">{svg(M_FN, "idle", 16, surface)}<span>Lights Out · bedtime routine for Windows</span><span class="x">×</span></div>
      <div class="btab dim" style="color:{fg}"><i></i><span>Proof Foundry</span></div></div>'''


M_FN = None


def zoom_png(fn, state, size=16, factor=6, surface="dark"):
    """Rasterised 1:1 tray icon, then enlarged with nearest-neighbour."""
    return f'<img class="pix" src="{data_uri(OUT / "png" / "_tray" / f"{fn.__name__}-{state}-{surface}-{size}.png")}" width="{size * factor}" height="{size * factor}">'


CSS = f"""
*{{box-sizing:border-box}} body{{margin:0;background:#06080D;color:#CBD3DE;font:14px {SANS};width:1600px}}
.wrap{{padding:48px 56px}} h1{{font:400 44px {SERIF};color:#F0F5F7;margin:0}} h1 small{{font:600 13px {SANS};letter-spacing:.14em;color:{M.TEAL};margin-left:14px;vertical-align:middle;border:1px solid {M.TEAL};padding:4px 10px;border-radius:99px}}
.lede{{max-width:1100px;font-size:16px;line-height:1.55;color:#AEB8C6;margin:10px 0 0}} .ess{{color:{M.LAVENDER};font:italic 18px {SERIF};margin-top:6px}}
h2{{font:600 12px {SANS};letter-spacing:.16em;color:#7E8A9A;text-transform:uppercase;margin:42px 0 14px}}
.hero{{width:100%;border-radius:18px;display:block}} .row{{display:flex;gap:28px;align-items:flex-end;flex-wrap:wrap}}
.sizes{{display:flex;gap:22px;align-items:flex-end;padding:26px;border-radius:14px}} .sizes span{{display:block;text-align:center;font-size:11px;color:#7E8A9A;margin-top:8px}}
.taskbar{{height:40px;display:flex;align-items:center;gap:2px;font-size:12px;width:1488px;padding-right:8px}} .start{{width:48px;display:flex;justify-content:center}}
.search{{width:300px;height:40px;display:flex;align-items:center;padding-left:14px;border-right:1px solid;opacity:.7}}
.pin{{width:48px;height:40px;display:flex;align-items:center;justify-content:center;position:relative}} .pin i{{width:24px;height:24px;border-radius:5px;display:block;opacity:.85}}
.pin.active{{background:rgba(255,255,255,.08)}} .pin b{{position:absolute;bottom:0;left:6px;right:6px;height:2px;background:{M.LAVENDER}}}
.sp{{flex:1}} .tray{{display:flex;align-items:center;gap:10px}} .clock{{text-align:center;font-size:11px;line-height:1.3;margin-left:6px}} .sysi{{opacity:.8;font-size:13px}} .chev{{opacity:.7}}
.states{{display:flex;gap:30px}} .state{{text-align:center}} .state .lbl{{font-size:12px;color:#9AA6B5;margin-top:8px}} .pix{{image-rendering:pixelated;border-radius:4px;display:block;margin:0 auto}}
.lockup{{display:flex;gap:30px;align-items:center;padding:40px 46px;border-radius:16px;width:730px}} .wm{{font:700 58px {SERIF};line-height:1;letter-spacing:-.01em}} .wm sup{{font-size:14px;font-weight:400;vertical-align:top;margin-left:2px}}
.tag{{font:600 13px {SANS};letter-spacing:.22em;margin-top:12px}} .desc{{font-size:13px;margin-top:6px}} .credit{{font:700 10px {SANS};letter-spacing:.2em;margin-top:14px}}
.start-menu{{display:flex;gap:18px;background:#1b1f27;padding:18px;border-radius:6px;width:560px}} .list{{flex:1}} .li{{display:flex;align-items:center;gap:12px;padding:6px 8px;color:#E6E9EE;font-size:13px}} .li.on{{background:rgba(255,255,255,.07)}} .li i{{width:32px;height:32px;border-radius:4px;display:block}}
.tile{{width:150px;height:150px;background:#2a2357;display:flex;flex-direction:column;justify-content:space-between;align-items:flex-start;padding:10px;color:#fff;font-size:12px}} .tile svg{{align-self:center;margin-top:20px}}
.face{{width:340px;height:340px;border-radius:50%;border:14px solid;background:radial-gradient(circle at 50% 40%,#121826,#070a10);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px}}
.face-time{{font:300 64px 'Segoe UI Light',{SANS}}} .face-label{{font:600 11px {SANS};letter-spacing:.2em}} .face-sub{{font-size:12px}}
.browser{{width:720px;padding:8px 8px 0;border-radius:10px 10px 0 0;display:flex;gap:4px}} .btab{{display:flex;align-items:center;gap:10px;padding:9px 14px;border-radius:8px 8px 0 0;font-size:12px;width:300px}} .btab .x{{margin-left:auto;opacity:.6}} .btab.dim{{opacity:.6}} .btab i{{width:16px;height:16px;border-radius:3px;background:#555;display:block}}
.fam{{display:flex;gap:40px;align-items:center;background:#070A12;padding:36px;border-radius:16px}} .fam img{{display:block}} .fam .cap{{font-size:12px;color:#7E8A9A;text-align:center;margin-top:8px}}
.why{{display:grid;grid-template-columns:repeat(3,1fr);gap:20px}} .why div{{background:#0B0F18;border:1px solid #161c28;border-radius:12px;padding:18px;line-height:1.5}} .why b{{color:#F0F5F7;display:block;margin-bottom:6px}}
"""


def board(key, name, fn, blurb, rank):
    global M_FN
    M_FN = fn
    hero = data_uri(OUT / "hero" / f"{key}.png")
    sz_dark = "".join(f'<div>{svg(fn, "idle", s, "dark")}<span>{s}</span></div>' for s in [16, 20, 24, 32, 48, 64, 128])
    sz_light = "".join(f'<div>{svg(fn, "idle", s, "light")}<span>{s}</span></div>' for s in [16, 20, 24, 32, 48, 64, 128])
    states = "".join(f'<div class="state">{zoom_png(fn, st)}<div style="margin-top:10px">{tray_svg(fn, st, 16)}</div><div class="lbl">{lbl}</div></div>' for st, lbl in M.STATES)
    states_l = "".join(f'<div class="state">{zoom_png(fn, st, surface="light")}<div style="margin-top:10px">{tray_svg(fn, st, 16, "light")}</div><div class="lbl">{lbl}</div></div>' for st, lbl in M.STATES)
    cv64 = data_uri(CV / "cache-vault-icon-64.png") if (CV / "cache-vault-icon-64.png").exists() else ""
    cv128 = data_uri(CV / "cache-vault-icon-128.png") if (CV / "cache-vault-icon-128.png").exists() else ""
    cv_lock = data_uri(CV / "cache-vault-lockup-dark@2x.png") if (CV / "cache-vault-lockup-dark@2x.png").exists() else ""
    badge = '<small>MY PICK</small>' if key == PICK else f'<small style="color:#9AA6B5;border-color:#3a4352">DIRECTION {rank}</small>'
    html = f"""<html><head><meta charset="utf-8"><style>{CSS}</style></head><body><div class="wrap">
    <h1>{name}{badge}</h1><p class="lede">{blurb}</p><div class="ess">{M.ESSENCE}</div>
    <h2>Hero · Blender render of the exact master outline</h2><img class="hero" src="{hero}">
    <h2>App icon at true size · dark and light</h2>
    <div class="row"><div class="sizes" style="background:#0A0E16">{sz_dark}</div><div class="sizes" style="background:#F1F3F7">{sz_light}</div></div>
    <h2>Windows taskbar and tray · actual size (tray shows "winding down")</h2>
    {taskbar(fn, "dark")}<div style="height:12px"></div>{taskbar(fn, "light")}
    <h2>Tray states · 16 px, 1:1 and enlarged 6x from the real pixels</h2>
    <div class="row"><div class="states" style="background:#101318;padding:24px;border-radius:14px">{states}</div><div class="states" style="background:#E9ECF1;padding:24px;border-radius:14px">{states_l}</div></div>
    <h2>Start menu</h2>
    <div class="start-menu"><div class="list"><div class="li"><i style="background:#3B82F6"></i>Calculator</div><div class="li"><i style="background:#F59E0B"></i>Files</div>
      <div class="li on">{svg(fn, "idle", 32, "dark")}Lights Out</div><div class="li"><i style="background:#10B981"></i>Mail</div></div>
      <div class="tile">{svg(fn, "idle", 64, "dark", tile=False)}<span>Lights Out</span></div></div>
    <h2>Wordmark lockups</h2><div class="row">{lockup(fn, "dark")}{lockup(fn, "light")}</div>
    <h2>In the app · Timer clock, and the same clock in Night Mode</h2><div class="row" style="gap:60px">{clock_face(fn)}{clock_face(fn, True)}</div>
    <h2>Favicon · dark and light browser</h2><div class="row">{browser_tab(fn, "dark")}{browser_tab(fn, "light")}</div>
    <h2>Proof Foundry family · next to Cache Vault Precision Cut</h2>
    <div class="fam"><div><img src="{cv128}" width="128"><div class="cap">Cache Vault</div></div><div>{svg(fn, "idle", 128, "dark")}<div class="cap">Lights Out</div></div>
      <div><img src="{cv64}" width="64"></div><div>{svg(fn, "idle", 64, "dark")}</div>
      <div style="margin-left:30px"><img src="{cv_lock}" width="560"></div></div>
    {lockup(fn, "dark", 0.9).replace('class="lockup"', 'class="lockup" style="margin-top:14px"')}
    </div></body></html>"""
    (OUT / f"board_{key}.html").write_text(html, encoding="utf-8")
    return OUT / f"board_{key}.html"


def overview():
    cards = []
    for i, (key, name, fn, blurb) in enumerate(M.DIRECTIONS):
        hero = data_uri(OUT / "hero" / f"{key}.png")
        trays = "".join(f'<span style="display:inline-flex;flex-direction:column;align-items:center;gap:4px;margin-right:14px">{tray_svg(fn, st, 16)}<em style="font-size:10px;color:#7E8A9A;font-style:normal">{lbl}</em></span>' for st, lbl in M.STATES)
        sizes = "".join(svg(fn, "idle", s, "dark") for s in [16, 24, 32, 48, 64])
        pick = '<b style="color:#00D2B4;letter-spacing:.14em;font-size:11px">MY PICK · </b>' if key == PICK else f'<b style="color:#7E8A9A;letter-spacing:.14em;font-size:11px">{i + 1} · </b>'
        cards.append(f'''<div style="background:#0A0E16;border:1px solid {'#00D2B4' if key == PICK else '#161c28'};border-radius:16px;overflow:hidden">
          <img src="{hero}" style="width:100%;display:block"><div style="padding:16px 18px">
          <div style="font:400 24px {SERIF};color:#F0F5F7">{pick}{name}</div><p style="font-size:13px;line-height:1.5;color:#AEB8C6;margin:6px 0 12px;min-height:58px">{blurb}</p>
          <div style="display:flex;gap:10px;align-items:flex-end;margin-bottom:12px">{sizes}</div><div style="background:#101318;padding:10px 12px;border-radius:8px">{trays}</div></div></div>''')
    html = f"""<html><head><meta charset="utf-8"><style>{CSS}</style></head><body><div class="wrap">
      <h1>Lights Out · six logo directions</h1><p class="lede">{M.ESSENCE_LONG}</p><div class="ess">{M.ESSENCE}</div>
      <h2>Ranked: my pick first. Each has its own board with taskbar, tray, Start, lockups, clock face, favicon and the family fit.</h2>
      <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:22px">{''.join(cards)}</div></div></body></html>"""
    (OUT / "board_overview.html").write_text(html, encoding="utf-8")
    return OUT / "board_overview.html"


def export_assets(page):
    """SVG masters, 1:1 PNGs at every size, tray PNGs per state, ICOs."""
    for key, name, fn, _ in M.DIRECTIONS:
        d = OUT / "assets" / key
        (d / "svg").mkdir(parents=True, exist_ok=True)
        (d / "png").mkdir(parents=True, exist_ok=True)
        for surface in ("dark", "light"):
            (d / "svg" / f"lights-out-{key}-icon-{surface}.svg").write_text(svg(fn, "idle", 100, surface, small=False), encoding="utf-8")
        (d / "svg" / f"lights-out-{key}-icon-small.svg").write_text(svg(fn, "idle", 100, "dark", small=True), encoding="utf-8")
        for st, _ in M.STATES:
            (d / "svg" / f"lights-out-{key}-tray-{st}.svg").write_text(tray_svg(fn, st, 100), encoding="utf-8")
        for s in SIZES:
            page.set_content(f'<html><body style="margin:0;background:transparent">{svg(fn, "idle", s, "dark")}</body></html>')
            page.locator("svg").screenshot(path=str(d / "png" / f"lights-out-icon-{s}.png"), omit_background=True)
        imgs = [Image.open(d / "png" / f"lights-out-icon-{s}.png").convert("RGBA") for s in [16, 20, 24, 32, 40, 48, 64, 128, 256]]
        imgs[-1].save(d / f"lights-out-{key}.ico", sizes=[(i.width, i.height) for i in imgs], append_images=imgs[:-1])
        tdir = OUT / "png" / "_tray"
        tdir.mkdir(parents=True, exist_ok=True)
        for st, _ in M.STATES:
            for surface in ("dark", "light"):
                for s in (16, 20, 24):
                    bg = "#101318" if surface == "dark" else "#E9ECF1"
                    page.set_content(f'<html><body style="margin:0;background:{bg}">{tray_svg(fn, st, s, surface)}</body></html>')
                    page.locator("svg").screenshot(path=str(tdir / f"{fn.__name__}-{st}-{surface}-{s}.png"))
            tray_imgs = [Image.open(tdir / f"{fn.__name__}-{st}-dark-{s}.png").convert("RGBA") for s in (16, 20, 24)]
            page.set_content(f'<html><body style="margin:0;background:transparent">{tray_svg(fn, st, 32)}</body></html>')
            page.locator("svg").screenshot(path=str(d / "png" / f"lights-out-tray-{st}-32.png"), omit_background=True)
            for s in (16, 20, 24):
                page.set_content(f'<html><body style="margin:0;background:transparent">{tray_svg(fn, st, s)}</body></html>')
                page.locator("svg").screenshot(path=str(d / "png" / f"lights-out-tray-{st}-{s}.png"), omit_background=True)
            _ = tray_imgs


def main():
    with sync_playwright() as p:
        b = p.chromium.launch(channel="msedge")
        page = b.new_page(device_scale_factor=1)
        export_assets(page)
        shots = []
        for i, (key, name, fn, blurb) in enumerate(M.DIRECTIONS):
            shots.append((board(key, name, fn, blurb, i + 1), OUT / f"board_{key}.png"))
        shots.append((overview(), OUT / "board_overview.png"))
        big = b.new_page(viewport={"width": 1600, "height": 1000}, device_scale_factor=1)
        for html, png in shots:
            big.goto(html.as_uri())
            big.wait_for_timeout(300)
            big.screenshot(path=str(png), full_page=True)
        b.close()
    print(json.dumps([str(p) for _, p in shots], indent=1))


if __name__ == "__main__":
    main()
