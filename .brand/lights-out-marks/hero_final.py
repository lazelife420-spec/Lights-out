"""Final Signal Set hero (11.9): the mark lit from within, and the lights-out sequence.

usage: blender -b --factory-startup -P hero_final.py -- <signal-set.json> <out.png> <samples> <state>

state: lit | outer-out | arcs-out | out. The sun is a real light (emissive), so
the arcs and the floor take its teal; as the arcs go out they turn to dark
glass. Bloom is added after the render (build_heroes.py).

Original notes:

usage: blender -b --factory-startup -P hero_blender.py -- <shapes.json> <out.png> [samples]

shapes.json: {"shapes": [{"pts": [[x, y], ...], "role": "a|b|c|tile"}]} on the
100 x 100 tile (y down). The exact master outline is extruded on a night tile
with bevels: satin Receipt White, anodized Lavender, and a softly lit Proof
Teal. Nothing is re-drawn: the geometry is the flat master's.
"""
import json
import math
import sys

import bpy
import addon_utils

argv = sys.argv[sys.argv.index("--") + 1:]
data = json.load(open(argv[0], encoding="utf-8"))
out = argv[1]
samples = int(argv[2]) if len(argv) > 2 else 96
state = argv[3] if len(argv) > 3 else "lit"

addon_utils.enable("cycles", default_set=True)
scene = bpy.context.scene
for o in list(bpy.data.objects):
    bpy.data.objects.remove(o, do_unlink=True)

S = 0.1  # 100 units -> 10 m


def hexrgb(h, a=1.0):
    h = h.lstrip("#")
    c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    lin = [x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c]
    return (*lin, a)


def material(name, color, rough=0.35, metal=0.0, coat=0.0, emit=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = hexrgb(color)
    b.inputs["Roughness"].default_value = rough
    b.inputs["Metallic"].default_value = metal
    if "Coat Weight" in b.inputs:
        b.inputs["Coat Weight"].default_value = coat
    if emit:
        b.inputs["Emission Color"].default_value = hexrgb(color)
        b.inputs["Emission Strength"].default_value = emit
    return m


SUN_EMIT = {"lit": 2.2, "outer-out": 1.8, "arcs-out": 1.4, "out": 0.12}[state]
MATS = {
    "a": material("Receipt White", "#F4F7FA", rough=0.22, coat=0.8, emit=0.02),
    "b": material("Lavender", "#A496FF", rough=0.22, metal=0.3, coat=0.8, emit=0.3 if state != "out" else 0.08),
    "c": material("Proof Teal", "#00D2B4", rough=0.2, metal=0.0, coat=0.6, emit=SUN_EMIT),
    "dim": material("Out", "#141A2C", rough=0.12, coat=1.0),
}
tile_mat = material("Night Tile", "#0B1022", rough=0.32, coat=0.55)


def curve_from_rings(name, rings, depth, bevel, z, mat):
    cu = bpy.data.curves.new(name, "CURVE")
    cu.dimensions = "2D"
    cu.fill_mode = "BOTH"
    cu.extrude = depth
    cu.bevel_depth = bevel
    cu.bevel_resolution = 4
    for ring in rings:
        sp = cu.splines.new("POLY")
        sp.points.add(len(ring) - 1)
        for i, (x, y) in enumerate(ring):
            sp.points[i].co = ((x - 50) * S, (50 - y) * S, 0, 1)
        sp.use_cyclic_u = True
    ob = bpy.data.objects.new(name, cu)
    ob.location.z = z
    bpy.context.collection.objects.link(ob)
    ob.data.materials.append(mat)
    return ob


# tile: rounded square, thick, bevelled
def rounded(x0, y0, x1, y1, r, n=10):
    pts = []
    for cx, cy, a in [(x1 - r, y0 + r, -90), (x1 - r, y1 - r, 0), (x0 + r, y1 - r, 90), (x0 + r, y0 + r, 180)]:
        for i in range(n + 1):
            t = math.radians(a + 90 * i / n)
            pts.append((cx + r * math.cos(t), cy + r * math.sin(t)))
    return pts


curve_from_rings("Tile", [rounded(0, 0, 100, 100, 16)], 0.5, 0.06, -0.5, tile_mat)

# rectangular profile for stroked lines (the settling wave)
def line_object(name, pts, w, depth, z, mat):
    prof = bpy.data.curves.new(name + "Prof", "CURVE")
    prof.dimensions = "2D"
    sp = prof.splines.new("POLY")
    hw, hd = w * S / 2, depth / 2
    corners = [(-hd, -hw), (hd, -hw), (hd, hw), (-hd, hw)]
    sp.points.add(3)
    for k, (x, y) in enumerate(corners):
        sp.points[k].co = (x, y, 0, 1)
    sp.use_cyclic_u = True
    po = bpy.data.objects.new(name + "Prof", prof)
    bpy.context.collection.objects.link(po)
    cu = bpy.data.curves.new(name, "CURVE")
    cu.dimensions = "3D"
    cu.bevel_mode = "OBJECT"
    cu.bevel_object = po
    cu.use_fill_caps = True
    cu.twist_mode = "Z_UP"
    path = cu.splines.new("POLY")
    path.points.add(len(pts) - 1)
    for k, (x, y) in enumerate(pts):
        path.points[k].co = ((x - 50) * S, (50 - y) * S, 0, 1)
    ob = bpy.data.objects.new(name, cu)
    ob.location.z = z + hd
    bpy.context.collection.objects.link(ob)
    ob.data.materials.append(mat)
    return ob


def extent(sh):
    xs = [p[0] for p in sh["pts"]]
    return max(xs) - min(xs)


arcs = sorted([sh for sh in data["shapes"] if sh["role"] == "a"], key=extent)
off = {"lit": 0, "outer-out": 1, "arcs-out": 2, "out": 2}[state]
for sh in arcs[len(arcs) - off:]:
    sh["role"] = "dim"

for i, sh in enumerate(data["shapes"]):
    role = sh["role"]
    if sh.get("line"):
        line_object(f"Line{i}", sh["line"], sh["w"], 0.36, 0.0, MATS.get(role, MATS["a"]))
        continue
    if role == "tile":
        # a cut channel: a tile-coloured disc flush with the top of the marks
        curve_from_rings(f"Cut{i}", [[tuple(p) for p in sh["pts"]]], 0.001, 0.0, 0.2 + 0.18 + 0.05 + 0.002, tile_mat)
        continue
    pts = [tuple(p) for p in sh["pts"]]
    # dedupe consecutive points
    clean = [pts[0]]
    for p in pts[1:]:
        if math.hypot(p[0] - clean[-1][0], p[1] - clean[-1][1]) > 1e-3:
            clean.append(p)
    rings = [clean] if not sh.get("holes") else [clean] + sh["holes"]
    curve_from_rings(f"Mark{i}", rings, 0.18, 0.05, 0.2, MATS.get(role, MATS["a"]))

# Stand the tile up on a mirror-dark floor: the sun on its horizon, facing us.
rig = bpy.data.objects.new("Rig", None)
bpy.context.collection.objects.link(rig)
for o in list(bpy.data.objects):
    if o is not rig and o.type == "CURVE" and not o.name.endswith("Prof"):
        o.parent = rig
rig.rotation_euler = (math.radians(90), 0, 0)
rig.location = (0, 0, 5.08)

# camera
cam_d = bpy.data.cameras.new("Cam")
cam_d.lens = 62
cam = bpy.data.objects.new("Cam", cam_d)
bpy.context.collection.objects.link(cam)
cam.location = (-7.5, -46.0, 6.2)
target = bpy.data.objects.new("Target", None)
bpy.context.collection.objects.link(target)
target.location = (0, 0, 4.9)
c = cam.constraints.new("TRACK_TO")
c.target = target
c.track_axis = "TRACK_NEGATIVE_Z"
c.up_axis = "UP_Y"
scene.camera = cam


def area(name, loc, energy, size, color="#FFFFFF", rot_target=True):
    ld = bpy.data.lights.new(name, "AREA")
    ld.energy = energy
    ld.size = size
    ld.color = hexrgb(color)[:3]
    lo = bpy.data.objects.new(name, ld)
    lo.location = loc
    bpy.context.collection.objects.link(lo)
    ld.shape = "DISK"
    if name != "Key":
        lo.visible_glossy = False
    lo.visible_camera = False
    if rot_target:
        cc = lo.constraints.new("TRACK_TO")
        cc.target = target
        cc.track_axis = "TRACK_NEGATIVE_Z"
        cc.up_axis = "UP_Y"
    return lo


KEY = {"lit": 1.0, "outer-out": 0.8, "arcs-out": 0.6, "out": 0.4}[state]
area("Key", (-12, -16, 14), 4200 * KEY, 10, "#F4F1FF")
area("Top", (0, -4, 22), 700 * KEY, 16, "#FFFFFF")
area("Fill", (14, -18, 6), 300 * KEY, 14, "#BFD9FF")
area("Back Lavender", (-6, 9, 9), 2600, 10, "#8E7CFF")
area("Back Teal", (7, 9, 7), 1800 * KEY, 8, "#00D2B4")
area("Rim Lavender", (-13, 4, 3), 700, 5, "#9C8EF0")

# ground: a dark floor so the tile casts a soft contact shadow
bpy.ops.mesh.primitive_plane_add(size=200, location=(0, 0, 0))
floor = bpy.context.active_object
floor.data.materials.append(material("Floor", "#05070F", rough=0.18, coat=0.9))

world = bpy.data.worlds.new("W")
world.use_nodes = True
world.node_tree.nodes["Background"].inputs["Color"].default_value = hexrgb("#05070C")
world.node_tree.nodes["Background"].inputs["Strength"].default_value = 0.6
scene.world = world

scene.render.engine = "CYCLES"
scene.cycles.samples = samples
scene.cycles.use_denoising = True
scene.cycles.device = "CPU"
try:
    prefs = bpy.context.preferences.addons["cycles"].preferences
    prefs.refresh_devices()
    for kind in ("OPTIX", "CUDA", "HIP", "ONEAPI"):
        try:
            prefs.compute_device_type = kind
            if any(d.type == kind for d in prefs.devices):
                for d in prefs.devices:
                    d.use = True
                scene.cycles.device = "GPU"
                break
        except TypeError:
            continue
except Exception as e:  # CPU is fine
    print("GPU setup skipped", e)
scene.view_settings.view_transform = "AgX"
scene.view_settings.look = "AgX - Medium High Contrast"
scene.view_settings.exposure = 0.2
scene.render.resolution_x = 1600
scene.render.resolution_y = 1000
scene.render.film_transparent = False
scene.render.filepath = out
bpy.ops.render.render(write_still=True)
print("RENDERED", out, scene.cycles.device)
