# Lights Out watch dials: top-down orthographic renders in Cycles, for the
# analog and hybrid faces on the timer's glass (renderer-watchface.js).
# Units: the glass is radius 57; the frame is 116 wide.
#   blender -b --python dial.py -- <out.png> <bars|minutes|arabic|roman|diver|pilot|railway|skeleton> <day|night> <px> <samples> <font.ttf>
# bars, minutes: a sandwich dial, the markers cut through the top plate to a
# lit layer below. arabic, roman: applied numerals standing on the plate.
# diver: round markers and a triangle at 12. pilot: lit numerals, a triangle and
# two dots at 12. railway: black bars on white. skeleton: the dial cut open over
# its gears.
import bpy, sys, math
from mathutils import Vector, Matrix
out, kind, hour, px, spp, font = sys.argv[sys.argv.index('--') + 1:][:6]
S = 0.01; NIGHT = hour == 'night'
bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene

def lin(h):
    c = [int(h[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    return tuple(x / 12.92 if x <= .04045 else ((x + .055) / 1.055) ** 2.4 for x in c) + (1,)

def mat(name, col, rough, metallic=1.0, aniso=0.0, emit=0.0, ecol=None):
    m = bpy.data.materials.new(name); m.use_nodes = True; nt = m.node_tree; b = nt.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = lin(col); b.inputs['Metallic'].default_value = metallic; b.inputs['Roughness'].default_value = rough
    b.inputs['Anisotropic'].default_value = aniso
    if aniso:
        t = nt.nodes.new('ShaderNodeTangent'); t.direction_type = 'RADIAL'; t.axis = 'Z'; nt.links.new(t.outputs[0], b.inputs['Tangent'])
    if emit: b.inputs['Emission Color'].default_value = lin(ecol or col); b.inputs['Emission Strength'].default_value = emit
    return m

# The plate: sunburst brushing (fine lines that run out from the centre) and a
# smoked edge, a little light in the middle and nearly black at the rim.
plate = mat('plate', '#3a3b42', 0.34, 1.0, 0.75)
nt = plate.node_tree; b = nt.nodes['Principled BSDF']; b.inputs['Anisotropic Rotation'].default_value = 0.0
tc = nt.nodes.new('ShaderNodeTexCoord'); sep = nt.nodes.new('ShaderNodeSeparateXYZ'); nt.links.new(tc.outputs['Object'], sep.inputs[0])
at = nt.nodes.new('ShaderNodeMath'); at.operation = 'ARCTAN2'; nt.links.new(sep.outputs[1], at.inputs[0]); nt.links.new(sep.outputs[0], at.inputs[1])
no = nt.nodes.new('ShaderNodeTexNoise'); no.noise_dimensions = '1D'; no.inputs['Scale'].default_value = 130; no.inputs['Detail'].default_value = 4; nt.links.new(at.outputs[0], no.inputs['W'])
bp = nt.nodes.new('ShaderNodeBump'); bp.inputs['Strength'].default_value = 0.16; bp.inputs['Distance'].default_value = 0.002; nt.links.new(no.outputs[0], bp.inputs['Height']); nt.links.new(bp.outputs[0], b.inputs['Normal'])
ln = nt.nodes.new('ShaderNodeVectorMath'); ln.operation = 'LENGTH'; nt.links.new(tc.outputs['Object'], ln.inputs[0])
cr = nt.nodes.new('ShaderNodeValToRGB'); cr.color_ramp.elements[0].color = lin('#4b4a50'); cr.color_ramp.elements[1].color = lin('#08080a'); cr.color_ramp.elements[1].position = 0.54
nt.links.new(ln.outputs['Value'], cr.inputs[0]); nt.links.new(cr.outputs[0], b.inputs['Base Color'])

lume = mat('lume', '#f3dfc0', 0.6, 0.0, 0, 1.15 if NIGHT else 0.42, '#ffb765' if NIGHT else '#ffe3bd')
edge = mat('edge', '#d8c8ae', 0.16)
steel = mat('steel', '#e4dccd', 0.12) if kind != 'roman' else mat('steel', '#f0e2c8', 0.42, 0.6, 0, 0.5 if NIGHT else 0.22, '#ffb765' if NIGHT else '#ffe3bd')
if kind == 'railway': plate = mat('plate', '#e9e4da', 0.55, 0.0, 0, 0.0); lume = mat('lume', '#0b0b0d', 0.5, 0.0)
ring = mat('ring', '#26272b', 0.36, 1.0, 0.6)
ink = mat('ink', '#cfc6b8', 0.7, 0.0, 0, 0.10, '#cfc6b8') if kind != 'railway' else mat('ink', '#101012', 0.6, 0.0)

def link(o): sc.collection.objects.link(o); return o
def curve(name, extrude, bevel, z, m, edgem=None):
    c = bpy.data.curves.new(name, 'CURVE'); c.dimensions = '2D'; c.fill_mode = 'BOTH'; c.extrude = extrude * S; c.bevel_depth = bevel * S; c.bevel_resolution = 3
    c.materials.append(m); o = link(bpy.data.objects.new(name, c)); o.location.z = z * S; return o
def poly(o, pts):
    s = o.data.splines.new('POLY'); s.points.add(len(pts) - 1); s.use_cyclic_u = True
    for p, (x, y) in zip(s.points, pts): p.co = (x * S, y * S, 0, 1)
def circ(o, r, n=720): poly(o, [(r * math.cos(2 * math.pi * i / n), r * math.sin(2 * math.pi * i / n)) for i in range(n)])
def bar(o, deg, r0, r1, w, dx=0.0):   # a rounded bar pointing at the centre
    a = math.radians(deg); rr = min(w, r1 - r0) / 2 * 0.7; pts = []
    for cx, cy, s in ((w/2 - rr, r1 - rr, 0), (-w/2 + rr, r1 - rr, 90), (-w/2 + rr, r0 + rr, 180), (w/2 - rr, r0 + rr, 270)):
        for k in range(7): t = math.radians(s + k * 15); pts.append((cx + rr * math.cos(t) + dx, cy + rr * math.sin(t)))
    poly(o, [(x * math.cos(a) + y * math.sin(a), -x * math.sin(a) + y * math.cos(a)) for x, y in pts])

top = curve('Plate', 0.5, 0.12, 0, plate); circ(top, 55.2)
if kind == 'skeleton': circ(top, 39.5)
under = curve('Lume', 0.05, 0, -1.5, lume); circ(under, 55.0)
if kind == 'skeleton': circ(under, 39.5)
if kind in ('bars', 'minutes'):
    for i in range(12):
        d = i * 30
        if i == 0: bar(top, d, 37.0, 49.6, 2.9, -2.15); bar(top, d, 37.0, 49.6, 2.9, 2.15)   # the double bar says which way is up
        else: bar(top, d, 38.4 if i % 3 == 0 else 41.6, 49.6, 3.5 if i % 3 == 0 else 2.6)
def at(deg, r): a = math.radians(deg); return r * math.sin(a), r * math.cos(a)
def hole(x, y, r): poly(top, [(x + r * math.cos(2 * math.pi * i / 90), y + r * math.sin(2 * math.pi * i / 90)) for i in range(90)])
if kind == 'diver':
    for i in range(1, 12):
        if i % 3 == 0: bar(top, i * 30, 36.5, 49.0, 4.4)
        else: hole(*at(i * 30, 45.0), 3.5)
    poly(top, [(-5.4, 49.4), (5.4, 49.4), (0, 38.6)])
if kind == 'railway':
    for i in range(60): bar(top, i * 6, 37.5 if i % 5 == 0 else 46.5, 52.6, 4.2 if i % 5 == 0 else 1.5)
if kind == 'skeleton':
    for i in range(12): bar(top, i * 30, 43.0, 52.0, 3.2 if i % 3 == 0 else 2.0)
    brass = mat('brass', '#d8a860', 0.46); dark = mat('dark', '#17171a', 0.45, 1.0); jewel = mat('jewel', '#b3163a', 0.08, 0.0, 0, 0.12, '#ff3b5e'); bridge = mat('bridge', '#9a9ba2', 0.42, 1.0, 0.5); steel = mat('gear', '#d6d2cb', 0.46)
    base = curve('Floor', 0.2, 0, -6.5, dark); circ(base, 54)
    def gear(x, y, r, teeth, spokes, z, m, turn=0.0):
        o = curve('Gear', 0.55, 0.1, z, m); pts = []
        for i in range(teeth):
            for da, dr in ((0, 0), (.22, 0), (.32, 1), (.62, 1), (.72, 0)): t = 2 * math.pi * (i + da) / teeth + turn; q = r + dr * min(1.5, r * .12); pts.append((x + q * math.cos(t), y + q * math.sin(t)))
        poly(o, pts); r0, r1 = r * .24, r * .80
        for s in range(spokes):
            a0, a1 = 2 * math.pi * s / spokes + .16 + turn, 2 * math.pi * (s + 1) / spokes - .16 + turn; k = 16
            poly(o, [(x + r1 * math.cos(a0 + (a1 - a0) * i / k), y + r1 * math.sin(a0 + (a1 - a0) * i / k)) for i in range(k + 1)] + [(x + r0 * math.cos(a1 - .25 - (a1 - a0 - .5) * i / k), y + r0 * math.sin(a1 - .25 - (a1 - a0 - .5) * i / k)) for i in range(k + 1)])
        j = curve('Jewel', 0.3, 0.2, z + 1.0, jewel); poly(j, [(x + 1.5 * math.cos(i / 10 * math.pi), y + 1.5 * math.sin(i / 10 * math.pi)) for i in range(20)])
    gear(-13, 14, 18.5, 56, 5, -4.6, brass, .2); gear(17, 11, 13.0, 40, 4, -3.2, steel, .5); gear(13, -17, 16.0, 48, 5, -4.6, brass, .1); gear(-17, -14, 14.0, 44, 4, -3.2, steel, .9); gear(0, -33, 7.0, 22, 3, -2.2, brass); gear(1, 34, 6.5, 20, 3, -2.2, steel)
    for a, b2 in ((-58, 122), (35, 215)):   # two bridges that carry the hands' axle
        o = curve('Bridge', 0.5, 0.2, -1.2, bridge); ax, ay = at(a, 1); poly(o, [(ax * 41 + ay * 2.3, ay * 41 - ax * 2.3), (ax * 41 - ay * 2.3, ay * 41 + ax * 2.3), (-ax * 41 - ay * 2.3, -ay * 41 + ax * 2.3), (-ax * 41 + ay * 2.3, -ay * 41 - ax * 2.3)])
if kind == 'pilot':
    f = bpy.data.fonts.load(font); poly(top, [(-4.8, 50.2), (4.8, 50.2), (0, 41.4)]); hole(-7.6, 47.6, 1.25); hole(7.6, 47.6, 1.25)
    for i in range(1, 12):
        t = bpy.data.curves.new('n', 'FONT'); t.body = str(i); t.font = f; t.align_x = 'CENTER'; t.align_y = 'CENTER'; t.size = 17.5 * S; t.extrude = 0.05 * S; t.offset = 0.22 * S; t.materials.append(lume)
        o = link(bpy.data.objects.new('n', t)); x, y = at(i * 30, 41.4); bpy.context.view_layer.update(); bb = [Vector(v) for v in o.bound_box]; o.location = (x * S - sum(v.x for v in bb) / 8, y * S - sum(v.y for v in bb) / 8, 0.68 * S)
if kind == 'minutes':
    for i in range(60):
        if i % 5: bar(top, i * 6, 47.2, 49.4, 0.75)
if kind in ('arabic', 'roman'):
    f = bpy.data.fonts.load(font)
    words = ['12', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11'] if kind == 'arabic' else ['XII', 'I', 'II', 'III', 'IIII', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI']
    for i, w in enumerate(words):
        a = math.radians(i * 30); R = 42.0 if kind == 'arabic' else 42.6
        for layer in (0, 1):   # a polished body with a lit face let into it (roman: all metal)
            if layer and kind == 'roman': continue
            t = bpy.data.curves.new(w, 'FONT'); t.body = w; t.font = f; t.align_x = 'CENTER'; t.align_y = 'CENTER'
            t.size = (15.0 if kind == 'arabic' else 11.4) * S; t.extrude = (0.55 if layer == 0 else 0.6) * S; t.bevel_depth = (0.2 if layer == 0 else 0) * S; t.offset = (0 if layer == 0 else -0.16) * S; t.bevel_resolution = 3
            t.materials.append(steel if layer == 0 else lume)
            o = link(bpy.data.objects.new(w, t)); o.location = (R * math.sin(a) * S, R * math.cos(a) * S, (1.25 if layer == 0 else 1.42) * S)
            bpy.context.view_layer.update(); bb = [Vector(v) for v in o.bound_box]; cx = sum(v.x for v in bb) / 8; cy = sum(v.y for v in bb) / 8
            rot = 0 if kind == 'arabic' else (-a if math.cos(a) > -0.01 else -a + math.pi)
            o.rotation_euler.z = rot; off = Matrix.Rotation(rot, 3, 'Z') @ Vector((cx, cy, 0)); o.location -= off
# The printed minute track, and the raised ring it sits under.
track = curve('Track', 0.02, 0, 0.66, ink)
for i in range(0 if kind == 'railway' else 60): bar(track, i * 6, 51.4 if i % 5 else 50.9, 53.6, 0.28 if i % 5 else 0.62)
def lathe(name, rows, m):
    n = 720; v = []; fa = []
    for r, z in rows: v += [(r * math.cos(2 * math.pi * i / n) * S, r * math.sin(2 * math.pi * i / n) * S, z * S) for i in range(n)]
    for k in range(len(rows) - 1): fa += [(k * n + i, (k + 1) * n + i, (k + 1) * n + (i + 1) % n, k * n + (i + 1) % n) for i in range(n)]
    me = bpy.data.meshes.new(name); me.from_pydata(v, [], fa); me.materials.append(m); me.polygons.foreach_set('use_smooth', [True] * len(fa)); return link(bpy.data.objects.new(name, me))
lathe('Rehaut', [(54.6, 0.4), (54.8, 1.0), (57.2, 4.2), (57.2, -3)], ring); lathe('Cut', [(54.45, 0.62), (54.65, 1.05), (54.95, 1.15)], edge)

w = bpy.data.worlds.new('w'); sc.world = w; w.use_nodes = True; w.node_tree.nodes['Background'].inputs[0].default_value = (.5, .52, .6, 1); w.node_tree.nodes['Background'].inputs[1].default_value = 0.10 if NIGHT else 0.22
def area(loc, size, power, col):   # the same key light as the knob: high on the left
    l = bpy.data.lights.new('a', 'AREA'); l.size = size; l.energy = power * (0.38 if NIGHT else 1); l.color = lin(col)[:3]
    o = link(bpy.data.objects.new('a', l)); o.location = loc; o.rotation_euler = (-Vector(loc)).to_track_quat('-Z', 'Y').to_euler()
area((-2.2, 3.0, 3.4), 1.6, 300, '#fff1de'); area((2.8, -2.4, 1.6), 1.2, 30, '#dfe4ff')
c = bpy.data.cameras.new('c'); c.type = 'ORTHO'; c.ortho_scale = 116 * S; co = link(bpy.data.objects.new('c', c)); co.location = (0, 0, 6); sc.camera = co
sc.render.engine = 'CYCLES'; sc.cycles.samples = int(spp); sc.cycles.use_denoising = True
sc.render.film_transparent = True; sc.render.resolution_x = sc.render.resolution_y = int(px)
sc.view_settings.view_transform = 'Standard'; sc.render.image_settings.file_format = 'PNG'; sc.render.image_settings.color_mode = 'RGBA'
sc.render.filepath = out; bpy.ops.render.render(write_still=True)
