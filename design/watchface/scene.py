# Lights Out clock backgrounds: pictures that sit on the timer's glass, behind
# the hands or the countdown (renderer-backdrop.js). Rendered in Cycles.
# The frame is the glass, 116 wide with a radius of 57, like dial.py.
#   blender -b --python scene.py -- <out.png> <moon|dunes|aurora|enamel|copper|embers> <px> <samples>
import bpy, sys, math, random
from mathutils import Vector, noise
out, kind, px, spp = sys.argv[sys.argv.index('--') + 1:][:4]
bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene; random.seed(7)

def lin(h):
    c = [int(h[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    return tuple(x / 12.92 if x <= .04045 else ((x + .055) / 1.055) ** 2.4 for x in c) + (1,)
def link(o): sc.collection.objects.link(o); return o
class N:   # a material's nodes, with less typing
    def __init__(s, name):
        s.m = bpy.data.materials.new(name); s.m.use_nodes = True; s.t = s.m.node_tree; s.b = s.t.nodes['Principled BSDF']
        s.xyz = s.add('ShaderNodeTexCoord').outputs['Object']
    def add(s, kind, **inputs):
        n = s.t.nodes.new(kind)
        for k, v in inputs.items():
            if k in n.inputs: n.inputs[k].default_value = v
        return n
    def join(s, a, b): s.t.links.new(a, b)
    def math(s, op, a, b=None):
        n = s.t.nodes.new('ShaderNodeMath'); n.operation = op
        for i, v in enumerate((a, b)):
            if v is None: continue
            if isinstance(v, (int, float)): n.inputs[i].default_value = v
            else: s.join(v, n.inputs[i])
        return n.outputs[0]
    def ramp(s, fac, stops):
        n = s.t.nodes.new('ShaderNodeValToRGB'); e = n.color_ramp.elements
        while len(e) < len(stops): e.new(0.5)
        for el, (at, col) in zip(e, stops): el.position = at; el.color = lin(col)
        s.join(fac, n.inputs[0]); return n.outputs[0]
    def noise(s, scale, detail=6, rough=0.55, vec=None, distort=0.0):
        n = s.add('ShaderNodeTexNoise', Scale=scale, Detail=detail, Roughness=rough, Distortion=distort); s.join(vec or s.xyz, n.inputs['Vector']); return n.outputs[0]
    def bump(s, h, strength, dist):
        n = s.add('ShaderNodeBump', Strength=strength, Distance=dist); s.join(h, n.inputs['Height']); s.join(n.outputs[0], s.b.inputs['Normal'])
    def polar(s):
        x = s.add('ShaderNodeSeparateXYZ'); s.join(s.xyz, x.inputs[0])
        r = s.math('SQRT', s.math('ADD', s.math('MULTIPLY', x.outputs[0], x.outputs[0]), s.math('MULTIPLY', x.outputs[1], x.outputs[1])))
        return s.math('ARCTAN2', x.outputs[1], x.outputs[0]), r, x.outputs

def plane(m, z=0.0, size=1.3):
    me = bpy.data.meshes.new('p'); s = size / 2; me.from_pydata([(-s, -s, 0), (s, -s, 0), (s, s, 0), (-s, s, 0)], [], [(0, 1, 2, 3)]); me.materials.append(m)
    o = link(bpy.data.objects.new('p', me)); o.location.z = z; return o
def area(loc, size, power, col):
    l = bpy.data.lights.new('a', 'AREA'); l.size = size; l.energy = power; l.color = lin(col)[:3]
    o = link(bpy.data.objects.new('a', l)); o.location = loc; o.rotation_euler = (-Vector(loc)).to_track_quat('-Z', 'Y').to_euler()
def sun(direction, power, col, angle=0.01):
    l = bpy.data.lights.new('s', 'SUN'); l.energy = power; l.color = lin(col)[:3]; l.angle = angle
    o = link(bpy.data.objects.new('s', l)); o.rotation_euler = Vector(direction).to_track_quat('-Z', 'Y').to_euler()
def world(col, k):
    w = bpy.data.worlds.new('w'); sc.world = w; w.use_nodes = True; b = w.node_tree.nodes['Background']; b.inputs[0].default_value = lin(col); b.inputs[1].default_value = k
def stars(n, z, top=1.0, low=-0.6):
    m = N('star'); m.b.inputs['Emission Color'].default_value = lin('#fff1dc'); m.b.inputs['Emission Strength'].default_value = 1.6
    v = []; f = []
    for _ in range(n):
        x, y = random.uniform(-.6, .6), random.uniform(low, .6 * top); r = 0.0007 + 0.0016 * random.random() ** 4; k = len(v)
        v += [(x + r * math.cos(a * math.pi / 4), y + r * math.sin(a * math.pi / 4), z) for a in range(8)]; f.append(tuple(range(k, k + 8)))
    me = bpy.data.meshes.new('stars'); me.from_pydata(v, [], f); me.materials.append(m.m); link(bpy.data.objects.new('stars', me))
def sphere(r, seg, height):
    me = bpy.data.meshes.new('ball'); v = []; f = []; n = seg * 2
    for i in range(seg + 1):
        for j in range(n):
            a, b = math.pi * i / seg, 2 * math.pi * j / n; d = Vector((math.sin(a) * math.cos(b), math.cos(a), math.sin(a) * math.sin(b))); v.append(d * (r * (1 + height(d))))
    for i in range(seg):
        for j in range(n): f.append((i * n + j, i * n + (j + 1) % n, (i + 1) * n + (j + 1) % n, (i + 1) * n + j))
    me.from_pydata(v, [], f); me.polygons.foreach_set('use_smooth', [True] * len(f)); return me

cam = bpy.data.cameras.new('c'); cam.type = 'ORTHO'; cam.ortho_scale = 1.16; co = link(bpy.data.objects.new('c', cam)); co.location = (0, 0, 6); sc.camera = co

if kind == 'moon':
    pits = []
    for _ in range(420):
        d = Vector((random.gauss(0, 1), random.gauss(0, 1), random.gauss(0, 1))).normalized()
        if d.z > -0.2: pits.append((d, 0.012 + 0.10 * random.random() ** 5))
    def height(d):
        h = 0.004 * noise.fractal(d * 5, 1.0, 2.0, 5)
        if d.z < -0.25: return h
        for p, r in pits:
            q = (d - p).length / r
            if q < 1.5: h += r * (0.15 * (min(q, 1) ** 2 - 1) if q < 1 else 0) + r * 0.05 * math.exp(-((q - 1) / 0.16) ** 2)
        return h
    me = sphere(0.43, 420, height); m = N('moon'); m.b.inputs['Roughness'].default_value = 0.95; m.b.inputs['Specular IOR Level'].default_value = 0.1
    m.join(m.ramp(m.noise(4.2, 8, 0.6), [(0.36, '#5d5a58'), (0.52, '#a8a29a'), (0.7, '#cdc5b9')]), m.b.inputs['Base Color']); m.bump(m.noise(60, 8, 0.65), 0.35, 0.004)
    me.materials.append(m.m); o = link(bpy.data.objects.new('moon', me)); o.location = (0.06, -0.05, 0)
    sun((1.0, -0.55, -0.42), 4.6, '#ffe9cc'); world('#0a1230', 0.10); stars(420, -0.5)
elif kind == 'dunes':
    n = 900; v = []; f = []
    for j in range(n):
        for i in range(n):
            x, y = (i / (n - 1) - .5) * 9, (j / (n - 1)) * 11 - 1; s = y * 1.15 + 0.9 * noise.noise(Vector((x * .35, y * .25, 3))) * 2.2 + x * .22
            p = (s / 1.55) % 1; ridge = (p / .72) ** 1.5 if p < .72 else 1 - ((p - .72) / .28) ** .8
            v.append((x, y, ridge * (.42 + .2 * noise.noise(Vector((x * .5, y * .4, 9)))) + .25 * noise.noise(Vector((x * .2, y * .2, 1)))))
    for j in range(n - 1):
        for i in range(n - 1): k = j * n + i; f.append((k, k + 1, k + n + 1, k + n))
    me = bpy.data.meshes.new('d'); me.from_pydata(v, [], f); me.polygons.foreach_set('use_smooth', [True] * len(f)); m = N('sand'); m.b.inputs['Roughness'].default_value = 0.85; m.b.inputs['Base Color'].default_value = lin('#b5673a')
    w = m.add('ShaderNodeTexWave', Scale=5.5, Distortion=3.5, Detail=2.0); w.bands_direction = 'Y'; m.join(m.xyz, w.inputs['Vector']); m.bump(w.outputs[1], 0.25, 0.02)
    me.materials.append(m.m); link(bpy.data.objects.new('d', me))
    cam.type = 'PERSP'; cam.lens = 42; co.location = (0.2, -2.6, 2.1); co.rotation_euler = (math.radians(76), 0, 0)
    sun((-1, 0.25, -0.30), 3.4, '#ffb877', 0.02); world('#1a1c3c', 0.55)
    # Dusk: a low band of warm light behind the dunes, and the first stars.
    sky = N('dusk'); x = sky.add('ShaderNodeSeparateXYZ'); sky.join(sky.xyz, x.inputs[0]); sky.b.inputs['Base Color'].default_value = (0, 0, 0, 1); sky.b.inputs['Specular IOR Level'].default_value = 0
    sky.join(sky.ramp(sky.math('ADD', x.outputs[1], 0.5), [(0.02, '#e88a4e'), (0.12, '#a04a56'), (0.30, '#3a2a5c'), (0.62, '#0b0e26')]), sky.b.inputs['Emission Color']); sky.b.inputs['Emission Strength'].default_value = 1
    o = plane(sky.m, 0, 1); o.scale = (26, 14, 1); o.location = (0, 14, 6.4); o.rotation_euler.x = math.radians(90); o.visible_diffuse = False; o.visible_shadow = False
    st = N('st'); st.b.inputs['Emission Color'].default_value = lin('#fff1dc'); st.b.inputs['Emission Strength'].default_value = 1.4; v = []; f = []
    for _ in range(120):
        sx, sz, q, k = random.uniform(-6, 6), random.uniform(3.4, 9), 0.008 + 0.02 * random.random() ** 4, len(v); v += [(sx + q * math.cos(a * math.pi / 4), 13.9, sz + q * math.sin(a * math.pi / 4)) for a in range(8)]; f.append(tuple(range(k, k + 8)))
    me = bpy.data.meshes.new('st'); me.from_pydata(v, [], f); me.materials.append(st.m); link(bpy.data.objects.new('st', me))
elif kind == 'aurora':
    m = N('sky'); a, r, p = m.polar(); m.b.inputs['Base Color'].default_value = (0, 0, 0, 1); m.b.inputs['Specular IOR Level'].default_value = 0
    sq = m.add('ShaderNodeMapping'); sq.inputs['Scale'].default_value = (1, 0.07, 1); m.join(m.xyz, sq.inputs['Vector'])
    rays = m.noise(16, 5, 0.6, sq.outputs[0]); fold = m.math('MULTIPLY', m.math('SUBTRACT', m.noise(2.3, 2, 0.5, sq.outputs[0]), 0.5), 0.9)
    up = m.math('SUBTRACT', p[1], m.math('ADD', fold, -0.10)); curtain = m.math('MULTIPLY', m.math('MINIMUM', m.math('MAXIMUM', m.math('MULTIPLY', up, 14), 0), 1), m.math('POWER', 2.718, m.math('MULTIPLY', m.math('MAXIMUM', up, 0), -5.2)))
    glow = m.math('MULTIPLY', curtain, m.math('POWER', m.math('MULTIPLY', rays, 1.75), 2.6))
    m.join(m.ramp(up, [(0.0, '#31ffb0'), (0.16, '#22d3a5'), (0.36, '#4b5be0'), (0.6, '#8a3fb8')]), m.b.inputs['Emission Color']); m.join(m.math('MULTIPLY', glow, 0.85), m.b.inputs['Emission Strength']); plane(m.m, -0.6)
    night = N('night'); a, r, p = night.polar(); night.b.inputs['Base Color'].default_value = (0, 0, 0, 1)
    stars(260, -0.5, 1.0, 0.02)
    for z, base, amp, col, sd in ((0.0, -0.27, .13, '#0c1620', 2), (0.1, -0.36, .10, '#05090e', 8)):
        v = []; f = []; n = 500
        for i in range(n):
            x = -.65 + 1.3 * i / (n - 1); v += [(x, -.7, z), (x, base + amp * noise.fractal(Vector((x * 3.2, sd, 0)), 1.0, 2.1, 6), z)]
        for i in range(n - 1): f.append((2 * i, 2 * i + 2, 2 * i + 3, 2 * i + 1))
        me = bpy.data.meshes.new('hill'); me.from_pydata(v, [], f); h = N('hill'); h.b.inputs['Base Color'].default_value = (0, 0, 0, 1); h.b.inputs['Emission Color'].default_value = lin(col); h.b.inputs['Emission Strength'].default_value = 1; me.materials.append(h.m); link(bpy.data.objects.new('hill', me))
    world('#000000', 0)
elif kind == 'enamel':   # engine-turned metal under clear blue enamel
    m = N('enamel'); a, r, p = m.polar(); wave = m.math('MULTIPLY', m.math('SINE', m.math('MULTIPLY', a, 24)), 0.011)
    h = m.math('ABSOLUTE', m.math('SINE', m.math('MULTIPLY', m.math('ADD', r, wave), 150)))
    m.b.inputs['Metallic'].default_value = 1; m.b.inputs['Roughness'].default_value = 0.27; m.bump(h, 0.8, 0.006); m.join(m.ramp(r, [(0.0, '#3f7be0'), (0.34, '#1c45a8'), (0.58, '#081636')]), m.b.inputs['Base Color'])
    m.b.inputs['Coat Weight'].default_value = 0.6; m.b.inputs['Coat Roughness'].default_value = 0.04; plane(m.m)
    area((-2.2, 3.0, 3.4), 1.8, 330, '#fff1de'); area((2.6, -2.2, 2.0), 1.4, 110, '#9fc0ff'); world('#5c74a8', 0.35)
elif kind == 'copper':   # hand-hammered copper, darker at the rim
    m = N('copper'); a, r, p = m.polar(); vo = m.add('ShaderNodeTexVoronoi', Scale=15.0); vo.feature = 'SMOOTH_F1'; vo.inputs['Smoothness'].default_value = 0.35; m.join(m.xyz, vo.inputs['Vector'])
    m.b.inputs['Metallic'].default_value = 1; m.b.inputs['Roughness'].default_value = 0.30; m.bump(m.math('ADD', vo.outputs['Distance'], m.math('MULTIPLY', m.noise(90, 4), 0.015)), 0.5, 0.03); m.join(m.ramp(r, [(0.0, '#c8764a'), (0.34, '#8a4526'), (0.58, '#2a120a')]), m.b.inputs['Base Color'])
    plane(m.m); area((-2.2, 3.0, 3.4), 1.6, 300, '#fff1de'); area((2.8, -2.4, 1.6), 1.2, 50, '#dfe4ff'); world('#6a5a50', 0.30)
elif kind == 'embers':   # a bed of coals, dark skins with the fire showing between
    m = N('coal'); m.b.inputs['Roughness'].default_value = 0.8
    w = m.add('ShaderNodeVectorMath'); w.operation = 'ADD'; nz = m.add('ShaderNodeTexNoise', Scale=6.0, Detail=4.0); m.join(m.xyz, nz.inputs['Vector']); sc2 = m.add('ShaderNodeVectorMath'); sc2.operation = 'SCALE'; sc2.inputs['Scale'].default_value = 0.10; m.join(nz.outputs[1], sc2.inputs[0]); m.join(m.xyz, w.inputs[0]); m.join(sc2.outputs[0], w.inputs[1])
    vo = m.add('ShaderNodeTexVoronoi', Scale=9.0); vo.feature = 'DISTANCE_TO_EDGE'; m.join(w.outputs[0], vo.inputs['Vector']); d = vo.outputs['Distance']
    crack = m.math('POWER', 2.718, m.math('MULTIPLY', d, -26)); heat = m.math('MULTIPLY', crack, m.math('POWER', m.math('MULTIPLY', m.noise(3.4, 4), 1.7), 4))
    m.join(m.ramp(m.noise(30, 6), [(0.35, '#0b0909'), (0.7, '#2b2422')]), m.b.inputs['Base Color']); m.join(m.ramp(heat, [(0.0, '#5a0c02'), (0.35, '#e2430c'), (0.9, '#ffb24d')]), m.b.inputs['Emission Color']); m.join(m.math('MULTIPLY', heat, 1.5), m.b.inputs['Emission Strength'])
    m.bump(m.math('ADD', m.math('MINIMUM', m.math('MULTIPLY', d, 5), 1), m.math('MULTIPLY', m.noise(26, 8), 0.5)), 0.8, 0.03); plane(m.m)
    area((-2.2, 3.0, 2.4), 1.4, 60, '#ffe2c4'); world('#20202a', 0.25)

sc.render.engine = 'CYCLES'; sc.cycles.samples = int(spp); sc.cycles.use_denoising = True
sc.render.resolution_x = sc.render.resolution_y = int(px)
sc.view_settings.view_transform = 'Standard'; sc.render.image_settings.file_format = 'PNG'; sc.render.image_settings.color_mode = 'RGB'
sc.render.filepath = out; bpy.ops.render.render(write_still=True)
