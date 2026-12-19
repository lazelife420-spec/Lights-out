# Lights Out timer knob: top-down orthographic layers rendered in Cycles.
# Units: the dial is radius 100; the frame is 250 wide (room for the shadow).
#   blender -b --python knob.py -- <outdir> <layer> <px> <samples>
# layers: base (hour ring, seam groove, glass well, with the knob's shadow on
# them), knob (turns, so lit evenly all round), sheen (the fixed key light on
# the knob, composited over it by pack.py).
import bpy, sys, math
import numpy as np
from mathutils import Vector
out, layer, px, spp = sys.argv[sys.argv.index('--') + 1:][:4]
S = 0.01
AR = 0.25   # lathe cut: highlights fan out from the light side, as on turned metal
bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene

def lin(h):
    c = [int(h[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    return tuple(x / 12.92 if x <= .04045 else ((x + .055) / 1.055) ** 2.4 for x in c) + (1,)

def metal(name, col, rough, aniso=0.0, brush=0.0, metallic=1.0, coat=0.0):
    m = bpy.data.materials.new(name); m.use_nodes = True; nt = m.node_tree; b = nt.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = lin(col); b.inputs['Metallic'].default_value = metallic
    b.inputs['Roughness'].default_value = rough; b.inputs['Anisotropic'].default_value = aniso; b.inputs['Coat Weight'].default_value = coat
    b.inputs['Coat Roughness'].default_value = 0.06; b.inputs['Anisotropic Rotation'].default_value = AR
    if aniso:
        t = nt.nodes.new('ShaderNodeTangent'); t.direction_type = 'RADIAL'; t.axis = 'Z'; nt.links.new(t.outputs[0], b.inputs['Tangent'])
    if brush:   # lathe lines: noise that varies with radius only, slightly broken along the turn
        tc = nt.nodes.new('ShaderNodeTexCoord'); sep = nt.nodes.new('ShaderNodeSeparateXYZ'); nt.links.new(tc.outputs['Object'], sep.inputs[0])
        ln = nt.nodes.new('ShaderNodeVectorMath'); ln.operation = 'LENGTH'
        flat = nt.nodes.new('ShaderNodeCombineXYZ'); nt.links.new(sep.outputs[0], flat.inputs[0]); nt.links.new(sep.outputs[1], flat.inputs[1]); nt.links.new(flat.outputs[0], ln.inputs[0])
        n = nt.nodes.new('ShaderNodeTexNoise'); n.noise_dimensions = '1D'; n.inputs['Scale'].default_value = 260; n.inputs['Detail'].default_value = 5
        nt.links.new(ln.outputs['Value'], n.inputs['W'])
        bp = nt.nodes.new('ShaderNodeBump'); bp.inputs['Strength'].default_value = brush; bp.inputs['Distance'].default_value = 0.002
        nt.links.new(n.outputs[0], bp.inputs['Height']); nt.links.new(bp.outputs[0], b.inputs['Normal'])
    return m

def emis(name, col, s):
    m = bpy.data.materials.new(name); m.use_nodes = True; nt = m.node_tree; nt.nodes.clear()
    e = nt.nodes.new('ShaderNodeEmission'); e.inputs[0].default_value = lin(col); e.inputs[1].default_value = s
    o = nt.nodes.new('ShaderNodeOutputMaterial'); nt.links.new(e.outputs[0], o.inputs[0]); return m

def revolve(name, rows, mats, matidx, ang=720, height=None, smooth=True):
    # rows: (r, z); matidx per band; height(r, theta) adds to z
    th = np.linspace(0, 2 * np.pi, ang, endpoint=False); R = np.array([r for r, _ in rows]); Z = np.array([z for _, z in rows])
    v = np.zeros((len(rows), ang, 3)); v[..., 0] = R[:, None] * np.cos(th); v[..., 1] = R[:, None] * np.sin(th); v[..., 2] = Z[:, None]
    if height is not None: v[..., 2] += height(R[:, None], th[None, :])
    i = np.arange(len(rows) - 1)[:, None]; j = np.arange(ang)[None, :]; jn = (j + 1) % ang
    f = np.stack([i * ang + j, (i + 1) * ang + j, (i + 1) * ang + jn, i * ang + jn], -1).reshape(-1, 4)
    if R[-1] > R[0]: pass
    me = bpy.data.meshes.new(name); me.from_pydata((v.reshape(-1, 3) * S).tolist(), [], f.tolist())
    for m in mats: me.materials.append(m)
    mi = np.repeat(np.array(matidx), ang); me.polygons.foreach_set('material_index', mi)
    me.polygons.foreach_set('use_smooth', np.full(len(f), smooth)); me.update()
    o = bpy.data.objects.new(name, me); sc.collection.objects.link(o); return o

def band(pts):   # [(r, z, mat)] -> rows, idx ; mat belongs to the band that starts at this point
    return [(r, z) for r, z, _ in pts], [m for _, _, m in pts[:-1]]

black = metal('anodized', '#46474d', 0.27, 0.8, 0.22)
knurl = metal('knurl', '#4a4b51', 0.22)
cut = metal('cut', '#d8c8ae', 0.13, 0.4)          # diamond-cut edges: the anodize is gone, warm bare metal
ring = metal('ring', '#34353a', 0.36, 0.7, 0.14)
well = metal('well', '#050506', 0.5, 0, 0, 0.0)
glass = metal('glass', '#08090d', 0.6, 0, 0, 0.0)
glass.node_tree.nodes['Principled BSDF'].inputs['Specular IOR Level'].default_value = 0.0
amber = emis('amber', '#ffa245', 1.25)

def knob(smooth=False):   # smooth: no knurl, so a still light never shows a still pattern over a turning one
    H = 17.0; N = 120
    pts = [(61.0, 1, 0), (61.0, H - 3.4, 0), (61.6, H - 2.4, 1), (62.6, H - 1.4, 0), (63.2, H - 1.2, 0)]
    pts += [(r, H - 1.2 + (r - 63.2) / 9.4 * 0.5, 0) for r in (65, 67, 69, 71)] + [(72.6, H - 0.7, 1), (73.6, H - 1.8, 2)]
    flank = np.linspace(74.0, 85.2, 60)
    pts += [(float(r), float(H - 2.3 - (r - 74.0) / 11.2 * 7.5), 2) for r in flank] + [(85.8, H - 11.0, 1), (86.3, H - 12.0, 2), (86.3, 0, 2)]
    rows, idx = band(pts)
    def kn(r, t):
        a = N * t / (2 * np.pi); u = (r - 74.0) / 11.2 * 2.5
        tri = lambda x: np.abs((x % 1.0) - 0.5) * 2
        w = np.clip((r - 74.0) / 0.5, 0, 1) * np.clip((85.2 - r) / 0.5, 0, 1)
        return np.minimum(tri(a + u), tri(a - u)) * 2.6 * w - 1.3 * w
    o = revolve('Knob', rows, [black, cut, knurl], idx, ang=N * 16, height=None if smooth else kn)
    # index: a milled slot with an amber light pipe, at 12 o'clock
    def box(name, w, r0, r1, z0, z1, mat):
        v = [(x, y, z) for x in (-w, w) for y in (r0, r1) for z in (z0, z1)]
        me = bpy.data.meshes.new(name); me.from_pydata([tuple(c * S for c in p) for p in v], [], [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (1, 5, 7, 3), (0, 2, 6, 4)])
        me.materials.append(mat); ob = bpy.data.objects.new(name, me); sc.collection.objects.link(ob)
        bv = ob.modifiers.new('b', 'BEVEL'); bv.width = 0.006; bv.segments = 4; return ob
    return [o, box('Slot', 1.9, 63.6, 72.4, H - 3, H - 0.55, well), box('Pipe', 1.05, 64.5, 71.6, H - 3, H - 0.3, amber)]

def base():
    pts = [(0.01, 0.0, 0), (60.4, 0.0, 1), (60.8, 1.0, 1), (86.6, 1.0, 1), (86.7, 0.2, 1), (89.6, 0.2, 1), (89.8, 3.0, 3), (90.6, 4.2, 2)]
    pts += [(r, 4.2, 2) for r in (92, 95, 98)] + [(99.0, 4.2, 3), (100.0, 3.2, 2), (100.6, 0, 2), (100.7, -6, 2)]
    rows, idx = band(pts)
    return [revolve('Base', rows, [glass, well, ring, cut], idx, ang=1440)]

def area(name, loc, size, power, col='#ffffff'):
    l = bpy.data.lights.new(name, 'AREA'); l.size = size; l.energy = power; l.color = lin(col)[:3]
    o = bpy.data.objects.new(name, l); o.location = loc; o.rotation_euler = (-Vector(loc)).to_track_quat('-Z', 'Y').to_euler(); sc.collection.objects.link(o); return o

w = bpy.data.worlds.new('w'); sc.world = w; w.use_nodes = True; nt = w.node_tree; bg = nt.nodes['Background']
def even_world(k):   # brightness by elevation only, so a turning part keeps its light
    tc = nt.nodes.new('ShaderNodeTexCoord'); sz = nt.nodes.new('ShaderNodeSeparateXYZ'); nt.links.new(tc.outputs['Generated'], sz.inputs[0])
    cr = nt.nodes.new('ShaderNodeValToRGB'); r = cr.color_ramp; r.elements[0].color = (0, 0, 0, 1); r.elements[1].color = (.16, .165, .18, 1)
    for p, v in ((.25, .04), (.52, 1.9), (.72, .9), (.9, .28)): e = r.elements.new(p); e.color = (v, v * .99, v * 1.02, 1)
    nt.links.new(sz.outputs[2], cr.inputs[0]); nt.links.new(cr.outputs[0], bg.inputs[0]); bg.inputs[1].default_value = k

if layer == 'knob':
    even_world(1.0); knob()
elif layer == 'sheen':
    bg.inputs[1].default_value = 0.0; knurl.node_tree.nodes['Principled BSDF'].inputs['Roughness'].default_value = 0.5
    for o in knob(smooth=True):
        if o.name in ('Pipe', 'Slot'): o.hide_render = True
    area('Key', (-2.2, 3.0, 3.4), 2.2, 520, '#fff1de'); area('Rim', (2.8, -2.4, 1.6), 1.6, 16, '#e8e6f4')
else:
    even_world(0.35); base()
    area('Key', (-2.2, 3.0, 3.4), 2.2, 420, '#fff1de'); area('Rim', (2.8, -2.4, 1.6), 1.4, 50, '#dfe4ff')
    for o in knob(): o.visible_camera = False
c = bpy.data.cameras.new('c'); c.type = 'ORTHO'; c.ortho_scale = 250 * S; co = bpy.data.objects.new('c', c); co.location = (0, 0, 6); sc.collection.objects.link(co); sc.camera = co
sc.render.engine = 'CYCLES'; sc.cycles.samples = int(spp); sc.cycles.use_denoising = True
try:
    p = bpy.context.preferences.addons['cycles'].preferences; p.compute_device_type = 'HIP'; p.get_devices()
    for d in p.devices: d.use = d.type == 'HIP'
    sc.cycles.device = 'GPU'
except Exception as e: print('CPU:', e)
sc.render.film_transparent = True; sc.render.resolution_x = sc.render.resolution_y = int(px)
sc.view_settings.view_transform = 'Standard'; sc.render.image_settings.file_format = 'PNG'; sc.render.image_settings.color_mode = 'RGBA'; sc.render.image_settings.color_depth = '16'
sc.render.filepath = f'{out}/{layer}.png'; bpy.ops.render.render(write_still=True)
