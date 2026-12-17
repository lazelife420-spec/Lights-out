"""Lights Out identity: five mark directions, all geometry in one place.

Product essence (from CrossPoint CP-0337 and the code): Lights Out carries a
night from Last Light to First Light. You pick or schedule a Night Mode, wind
down with lights and sound, hand off to a safe Windows ending, and in the
morning the receipt proves it happened. One line:

    From last light to first light, with proof.

Every mark is plain polygons on a 100 x 100 tile (y down), so the same
outline drives the SVG masters, the pixel sizes, the tray states and the
Blender hero. Small sizes (16/20/24) use a heavier "small" variant snapped to
the pixel grid of 16.
"""
from __future__ import annotations

import math

# -- palette (Proof Foundry family + Lights Out's own lavender) ---------------
FOUNDRY_BLACK = "#050B0E"
NIGHT = "#0B0F1C"          # Lights Out tile: Foundry Black pushed toward night blue
TEAL = "#00D2B4"           # Proof Teal: proof, first light
WHITE = "#F0F5F7"          # Receipt White
LAVENDER = "#A99CF5"       # Lights Out Lavender: the night, the wind-down
LAV_DEEP = "#6E5FD0"       # lavender on light grounds
TEAL_DEEP = "#009C86"
GRAPHITE = "#0A1318"
GOLD = "#D29853"
MUTED = "#7692A2"
TILE_R = 16
LAST_SIGNAL_LINE = None


def circle_pts(cx, cy, r, a0=0.0, a1=360.0, n=None):
    """Points on a circle, angles in degrees clockwise from 3 o'clock (y down)."""
    span = a1 - a0
    n = n or max(8, int(abs(span) / 3))
    return [(cx + r * math.cos(math.radians(a0 + span * i / n)), cy + r * math.sin(math.radians(a0 + span * i / n))) for i in range(n + 1)]


def ring_arc(cx, cy, r_out, r_in, a0, a1):
    """A thick arc (ring sector) as one closed polygon."""
    return circle_pts(cx, cy, r_out, a0, a1) + list(reversed(circle_pts(cx, cy, r_in, a0, a1)))


def stroke_polyline(pts, w):
    """Outline of an open polyline of width w with miter joins and flat ends."""
    h = w / 2

    def norm(a, b):
        dx, dy = b[0] - a[0], b[1] - a[1]
        L = math.hypot(dx, dy)
        return (-dy / L, dx / L)

    left, right = [], []
    for i, p in enumerate(pts):
        if i == 0:
            n = norm(pts[0], pts[1])
            left.append((p[0] + n[0] * h, p[1] + n[1] * h)); right.append((p[0] - n[0] * h, p[1] - n[1] * h))
        elif i == len(pts) - 1:
            n = norm(pts[-2], pts[-1])
            left.append((p[0] + n[0] * h, p[1] + n[1] * h)); right.append((p[0] - n[0] * h, p[1] - n[1] * h))
        else:
            n1, n2 = norm(pts[i - 1], p), norm(p, pts[i + 1])
            mx, my = n1[0] + n2[0], n1[1] + n2[1]
            ml = math.hypot(mx, my)
            mx, my = mx / ml, my / ml
            cos = mx * n1[0] + my * n1[1]
            k = h / max(cos, 0.25)
            left.append((p[0] + mx * k, p[1] + my * k)); right.append((p[0] - mx * k, p[1] - my * k))
    return left + list(reversed(right))


def _arc(cx, cy, r, ta, tb, through, n=90):
    """Arc from angle ta to tb (radians) on the side that contains angle `through`."""
    def norm(a):
        return a % (2 * math.pi)
    ccw = norm(tb - ta)                     # sweep going +angle
    contains = norm(through - ta) < ccw
    sweep = ccw if contains else ccw - 2 * math.pi
    return [(cx + r * math.cos(ta + sweep * i / n), cy + r * math.sin(ta + sweep * i / n)) for i in range(n + 1)]


def crescent(cx, cy, r, ox, oy, r2, n=120):
    """Disc (cx,cy,r) minus disc (ox,oy,r2), the discs overlapping: one polygon."""
    d = math.hypot(ox - cx, oy - cy)
    a = (r * r - r2 * r2 + d * d) / (2 * d)
    h = math.sqrt(max(r * r - a * a, 0))
    ux, uy = (ox - cx) / d, (oy - cy) / d
    px, py = cx + a * ux, cy + a * uy
    i1 = (px - h * uy, py + h * ux)
    i2 = (px + h * uy, py - h * ux)
    t1 = math.atan2(i1[1] - cy, i1[0] - cx)
    t2 = math.atan2(i2[1] - cy, i2[0] - cx)
    away = math.atan2(-uy, -ux)             # outer arc runs on the far side from the bite
    outer = _arc(cx, cy, r, t1, t2, away, n)
    s2 = math.atan2(i2[1] - oy, i2[0] - ox)
    s1 = math.atan2(i1[1] - oy, i1[0] - ox)
    toward = math.atan2(cy - oy, cx - ox)   # inner arc bulges into the disc
    inner = _arc(ox, oy, r2, s2, s1, toward, n // 2)[1:-1]
    return outer + inner


def _offset_polygon(poly, t):
    """Inset a convex polygon (clockwise on screen) by t with miter corners."""
    n = len(poly)
    lines = []
    for i in range(n):
        (x1, y1), (x2, y2) = poly[i], poly[(i + 1) % n]
        dx, dy = x2 - x1, y2 - y1
        L = math.hypot(dx, dy)
        nx, ny = -dy / L, dx / L               # inward for clockwise-on-screen
        lines.append(((x1 + nx * t, y1 + ny * t), (dx, dy)))
    out = []
    for i in range(n):
        (p, d), (q, e) = lines[i - 1], lines[i]
        det = d[0] * e[1] - d[1] * e[0]
        k = ((q[0] - p[0]) * e[1] - (q[1] - p[1]) * e[0]) / det
        out.append((p[0] + d[0] * k, p[1] + d[1] * k))
    return out


def point_in_poly(pt, poly):
    x, y = pt
    inside = False
    for i in range(len(poly)):
        (x1, y1), (x2, y2) = poly[i - 1], poly[i]
        if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1) + x1:
            inside = not inside
    return inside


def minus_circle(poly, cx, cy, r, n=60):
    """poly minus the disc (cx,cy,r); assumes the disc bites one edge run."""
    inside = [math.hypot(x - cx, y - cy) < r for x, y in poly]
    if not any(inside):
        return poly
    k = len(poly)
    start = next(i for i in range(k) if not inside[i] and inside[(i + 1) % k])
    out, i = [], (start + 1) % k
    # walk from the first outside point after the bite, all the way round
    while inside[i]:
        i = (i + 1) % k
    first_out = i
    while True:
        out.append(poly[i])
        j = (i + 1) % k
        if inside[j]:
            # find where we come out again
            m = j
            while inside[m]:
                m = (m + 1) % k
            a_in = math.atan2(poly[i][1] - cy, poly[i][0] - cx)
            a_out = math.atan2(poly[m][1] - cy, poly[m][0] - cx)
            for through in (a_in + 0.01, a_in - 0.01):
                arc = _arc(cx, cy, r, a_in, a_out, (a_in + a_out) / 2, n)
                break
            # choose the arc whose middle lies inside the polygon
            arc1 = _arc(cx, cy, r, a_in, a_out, (a_in + a_out) / 2, n)
            arc2 = _arc(cx, cy, r, a_in, a_out, (a_in + a_out) / 2 + math.pi, n)
            mid1 = arc1[len(arc1) // 2]
            arc = arc1 if point_in_poly(mid1, poly) else arc2
            out += arc[1:-1]
            i = m
        else:
            i = j
        if i == first_out:
            break
    return out


def rounded_rect(x0, y0, x1, y1, r):
    if r <= 0:
        return [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]
    pts = []
    for cx, cy, a in [(x1 - r, y0 + r, -90), (x1 - r, y1 - r, 0), (x0 + r, y1 - r, 90), (x0 + r, y0 + r, 180)]:
        pts += circle_pts(cx, cy, r, a, a + 90, 8)
    return pts


# ---------------------------------------------------------------------------
# Each direction returns a list of (polygon, role) for a state. Roles map to
# colours per surface: 'a' primary (white on dark), 'b' accent (lavender),
# 'c' proof (teal), 'dim' (state-only, low contrast).
# States: idle, count (winding down), out (ended), morning (proof).
# small=True gives the heavier art used at 16-24 px.
# ---------------------------------------------------------------------------

def _disc_band(cx, cy, r, ya, yb, n=40):
    """The part of disc (cx,cy,r) between y=ya and y=yb as a polygon."""
    ya, yb = max(ya, cy - r), min(yb, cy + r)
    if yb - ya < 0.05:
        return None
    ys = [ya + (yb - ya) * i / n for i in range(n + 1)]
    right = [(cx + math.sqrt(max(r * r - (y - cy) ** 2, 0)), y) for y in ys]
    left = [(cx - math.sqrt(max(r * r - (y - cy) ** 2, 0)), y) for y in reversed(ys)]
    return right + left


def horizon(state="idle", small=False):
    """1. HORIZON - Last Light to First Light. A sun on a lavender horizon,
    its lower bands cut away like lights going out one by one. It sinks as
    the night winds down, the horizon goes flat when the PC is off with the
    teal proof point waiting, and a teal sun rises with the morning's proof."""
    if small:
        r, gap, bar, x0, x1, base = 31, 6.25, 12.5, 12.5, 87.5, 60
        cuts = []                                 # bands merge at 16-24 px
    else:
        r, gap, bar, x0, x1, base = 31, 4.5, 8, 13, 87, 60
        cuts = [(base - r * 0.36, 3.2), (base - r * 0.15, 2.6)]   # (centre y, channel)
    cx = 50
    sink = {"idle": 0.0, "count": 0.42, "out": 1.0, "morning": 0.0}[state]
    cy = base + r * sink
    role = "c" if state == "morning" else "a"
    shapes = []
    if state != "out":
        edges = [cy - r]
        for y, g in cuts:
            edges += [y - g / 2, y + g / 2]
        edges.append(base)
        for i in range(0, len(edges), 2):
            band = _disc_band(cx, cy, r, edges[i], edges[i + 1])
            if band:
                shapes.append((band, role))
    shapes.append((rounded_rect(x0, base + gap, x1, base + gap + bar, bar / 2 if not small else 0), "b"))
    if state == "out":
        d = bar * (1.0 if small else 1.15)
        shapes.append((circle_pts(x1 - d / 2, base - gap - d / 2, d / 2, 0, 360, 40), "c"))
    return shapes


def signal_set(state="idle", small=False):
    """6. SIGNAL SET - the network, the lights and the day, setting together.
    A sun on the horizon drawn as Wi-Fi arcs: as the Wi-Fi timer and the wind
    -down run, the arcs go out one by one; at Lights Out only the horizon and
    the teal proof point remain; in the morning the arcs come back in teal."""
    if small:
        base, gap, bar, x0, x1 = 60, 6.25, 12.5, 12.5, 87.5
        radii = [(31, 22.5), (14, 0)]               # one arc + the core at 16-24 px
    else:
        base, gap, bar, x0, x1 = 60, 4.5, 8, 13, 87
        radii = [(34, 27.5), (22.5, 16), (11, 0)]   # outer arcs, then the core
    cx = 50
    lit = {"idle": len(radii), "count": len(radii) - 1, "out": 0, "morning": len(radii)}[state]
    role = "c" if state == "morning" else "a"
    shapes = []
    for i, (ro, ri) in enumerate(radii):
        on = i >= len(radii) - lit
        if not on and state != "count":
            continue
        if ri > 0:
            poly = ring_arc(cx, base, ro, ri, 180, 360)
        else:
            poly = circle_pts(cx, base, ro, 180, 360, 60)
        r_role = role if ri > 0 else "c"            # the core is always the teal proof point
        shapes.append((poly, r_role if on else "dim"))
    shapes.append((rounded_rect(x0, base + gap, x1, base + gap + bar, bar / 2 if not small else 0), "b"))
    if state == "out":
        d = bar * (1.0 if small else 1.15)
        shapes.append((circle_pts(x1 - d / 2, base - gap - d / 2, d / 2, 0, 360, 40), "c"))
    return shapes


def lo_power(state="idle", small=False):
    """2. LO POWER - the monogram. L for Lights, an O that is a power ring
    open at the top: Lights Out says what it does in two letters. The L's top
    is cut on the ring's gap angle (family cut, like Cache Vault's CV)."""
    w = 14 if small else 11
    lx0, ly0, ly1 = 12, 22, 78
    foot = 42 if small else 40
    cut = w  # 45-degree terminal
    L = [(lx0, ly0 + cut), (lx0 + w, ly0), (lx0 + w, ly1 - w), (foot, ly1 - w), (foot, ly1), (lx0, ly1)]
    cx, cy = 69, 54 if not small else 54
    ro = 22 if not small else 23
    ri = ro - w
    gap = 64 if not small else 72
    a0, a1 = -90 + gap / 2, 270 - gap / 2
    shapes = [(L, "b")]
    if state == "count":
        shapes.append((ring_arc(cx, cy, ro, ri, a0, a0 + (a1 - a0) * 0.55), "a"))
        shapes.append((ring_arc(cx, cy, ro, ri, a0 + (a1 - a0) * 0.55, a1), "dim"))
    elif state == "out":
        shapes.append((ring_arc(cx, cy, ro, ri, a0, a1), "dim"))
    else:
        shapes.append((ring_arc(cx, cy, ro, ri, a0, a1), "c" if state == "morning" else "a"))
    # the power stem: a short bar dropping into the gap
    sw = w * 0.82
    stem_top = cy - ro - (2 if not small else 0)
    stem_bot = cy - (4 if not small else 2)
    if state != "out":
        shapes.append((rounded_rect(cx - sw / 2, stem_top, cx + sw / 2, stem_bot, 0), "a" if state != "morning" else "c"))
    else:
        shapes.append((rounded_rect(cx - sw / 2, stem_top, cx + sw / 2, stem_bot, 0), "dim"))
    return shapes


def crescent_seal(state="idle", small=False):
    """3. CRESCENT SEAL - the night, sealed. A crescent moon holding a teal
    seal point: the receipt that proves the night ended as planned."""
    if small:
        moon = crescent(46, 50, 36, 64, 40, 29)
        dot = circle_pts(71, 71, 11, 0, 360, 48)
    else:
        moon = crescent(46, 50, 33, 62, 41, 26)
        dot = circle_pts(70, 70, 9, 0, 360, 48)
    if state != "out":
        rr = 11 + 3.5 if small else 9 + 3
        moon = minus_circle(moon, 71 if small else 70, 71 if small else 70, rr)
    shapes = [(moon, "a" if state != "out" else "b")]
    if state in ("idle", "morning"):
        shapes.append((dot, "c"))
    elif state == "count":
        shapes.append((dot, "dim"))
    return shapes


def signal_down(state="idle", small=False):
    """4. SIGNAL DOWN - christian's flatline, read as the PC winding down: the
    day's signal settles, goes flat at Last Light and ends in a teal proof
    point. Not a heartbeat monitor: the peaks fall, the line rests."""
    w = 12 if small else 7.5
    y0 = 52 if not small else 54
    if small:
        amps, xs = [34], (8, 20, 78)
        dot = circle_pts(86, y0, 8.5, 0, 360, 40)
    else:
        amps, xs = [32], (9, 18, 78)
        dot = circle_pts(86, y0, 6.5, 0, 360, 40)
    # a settling wave: a smooth sine whose height dies away to a flat line
    x_start, x_wave, x_end = xs
    span = x_end - 10 - x_wave
    cycles = 2.0 if small else 2.5
    pts = [(x_start, y0)]
    for i in range(0, 161):
        t = i / 160
        amp = amps[0] * math.exp(-3.1 * t) * (1 - t) ** 0.6
        pts.append((x_wave + span * t, y0 - amp * math.sin(2 * math.pi * cycles * t)))
    pts += [(x_end, y0)]
    if state == "out":
        pts = [(pts[0][0], y0), (pts[-1][0], y0)]
    global LAST_SIGNAL_LINE
    LAST_SIGNAL_LINE = (pts, w)
    shapes = [(stroke_polyline(pts, w), "a" if state != "count" else "b")]
    if state != "count":
        shapes.append((dot, "c"))
    return shapes


def house_to_bed(state="idle", small=False):
    """5. HOUSE TO BED - Lights Out puts the whole house to bed: PCs, lights,
    Wi-Fi and the phone. A house outline whose window is the moon."""
    t = 12 if small else 9
    outer = [(50, 12), (88, 46), (88, 88), (12, 88), (12, 46)]
    inner = _offset_polygon(outer, t)
    house = outer + [outer[0]] + list(reversed(inner + [inner[0]]))
    shapes = [(house, "b")]
    if small:
        moon = crescent(50, 64, 15, 58, 58, 12)
    else:
        moon = crescent(50, 63, 15, 57.5, 57.5, 12)
    if state == "morning":
        shapes.append((circle_pts(50, 63, 12 if not small else 14, 0, 360, 48), "c"))
    elif state != "out":
        shapes.append((moon, "a"))
    return shapes


DIRECTIONS = [
    ("signal-set", "Signal Set", signal_set,
     "The sun setting on your house: a sun on the horizon drawn as Wi-Fi arcs. The arcs go out one by one as the Wi-Fi timer and wind-down run, only the horizon and the teal proof point remain at Lights Out, and the arcs come back teal in the morning."),
    ("horizon", "Horizon", horizon,
     "Last Light to First Light. The sun sets as the night winds down, the horizon goes flat when the PC is off, and a teal sun rises with the morning's proof."),
    ("lo-power", "LO Power", lo_power,
     "The monogram. L for Lights, an O that is a power ring: the name and the job in two letters, cut like Cache Vault's CV."),
    ("crescent-seal", "Crescent Seal", crescent_seal,
     "The night, sealed. A crescent moon holding a teal seal point, the receipt that proves the night ended as planned."),
    ("signal-down", "Signal Down", signal_down,
     "Your flatline idea, read as the day winding down rather than a heart monitor: the peaks fall, the line rests, a teal proof point ends it."),
    ("house-to-bed", "House to Bed", house_to_bed,
     "The whole house goes to bed, not just the PC: lights, Wi-Fi, phone and other PCs. The window is tonight's moon."),
]

ESSENCE = "From last light to first light, with proof."
ESSENCE_LONG = ("Lights Out puts the house to bed: a Night Mode winds you down with lights and sound, "
                "the Wi-Fi timer quiets the network, Windows ends the night safely, and in the morning "
                "the receipt proves it happened.")

STATES = [("idle", "Ready"), ("count", "Winding down"), ("out", "Lights out"), ("morning", "Morning proof")]


def colours(surface="dark"):
    if surface == "dark":
        return {"a": WHITE, "b": LAVENDER, "c": TEAL, "dim": "#2A3245", "tile": NIGHT, "cut": NIGHT}
    if surface == "light":
        return {"a": "#0B0F1C", "b": LAV_DEEP, "c": TEAL_DEEP, "dim": "#C9CEDA", "tile": "#F3F4F8", "cut": "#F3F4F8"}
    if surface == "mono-white":
        return {"a": WHITE, "b": WHITE, "c": WHITE, "dim": "#59606e", "tile": None, "cut": NIGHT}
    if surface == "mono-black":
        return {"a": "#0B0F1C", "b": "#0B0F1C", "c": "#0B0F1C", "dim": "#9aa0ab", "tile": None, "cut": "#FFFFFF"}
    raise ValueError(surface)


def svg_body(fn, state="idle", small=False, surface="dark", tile=True, s=1.0, dx=0.0, dy=0.0, scale_mark=1.0):
    col = colours(surface)
    out = []
    if tile and col["tile"]:
        out.append(f'<rect x="{dx:.2f}" y="{dy:.2f}" width="{100 * s:.2f}" height="{100 * s:.2f}" rx="{TILE_R * s:.2f}" fill="{col["tile"]}"/>')
    for poly, role in fn(state, small):
        pts = []
        for x, y in poly:
            x = 50 + (x - 50) * scale_mark
            y = 50 + (y - 50) * scale_mark
            pts.append(f"{x * s + dx:.3f},{y * s + dy:.3f}")
        fill = col["cut"] if role == "tile" else col[role]
        out.append(f'<polygon points="{" ".join(pts)}" fill="{fill}"/>')
    return "".join(out)


def svg_doc(body, w=100, h=100, title="Lights Out"):
    return (f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" viewBox="0 0 {w} {h}" role="img" aria-label="Lights Out">'
            f"<title>{title}</title>{body}</svg>\n")
