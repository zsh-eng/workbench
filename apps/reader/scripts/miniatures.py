"""Render Reader's three miniature animations with Blender and ImageMagick 7.
From apps/reader on macOS:
uv run --python 3.11 --with bpy==4.3.0 --with 'numpy<2' scripts/miniatures.py
"""

import subprocess
import tempfile
import sys

import bpy
from pathlib import Path
from math import pi, cos, sin, radians
from mathutils import Vector

out = Path(__file__).resolve().parents[1] / "src/assets"


def mat(name, hex, rough=0.55, metal=0, grain=0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    tree = m.node_tree
    p = tree.nodes["Principled BSDF"]
    p.inputs["Base Color"].default_value = [
        ((v / 255 + 0.055) / 1.055) ** 2.4 for v in bytes.fromhex(hex)
    ] + [1]
    p.inputs["Roughness"].default_value = rough
    p.inputs["Metallic"].default_value = metal
    if grain:
        n = tree.nodes.new("ShaderNodeTexNoise")
        n.inputs["Scale"].default_value = grain
        b = tree.nodes.new("ShaderNodeBump")
        b.inputs["Strength"].default_value = 0.38
        b.inputs["Distance"].default_value = 0.008
        tree.links.new(
            tree.nodes.new("ShaderNodeTexCoord").outputs["Object"], n.inputs["Vector"]
        )
        tree.links.new(n.outputs["Fac"], b.inputs["Height"])
        tree.links.new(b.outputs["Normal"], p.inputs["Normal"])
    return m


def finish(m, b=0, parent=None, smooth=False):
    o = bpy.context.object
    o.data.materials.append(m)
    if parent:
        o.parent = parent
    if b:
        v = o.modifiers.new("Polished edge", "BEVEL")
        v.width = b
        v.segments = 6
        o.modifiers.new("Normals", "WEIGHTED_NORMAL")
    if smooth or b:
        for f in o.data.polygons:
            f.use_smooth = True
    return o


def box(p, d, m, b=0.02, par=None):
    bpy.ops.mesh.primitive_cube_add(size=1, location=p)
    o = bpy.context.object
    o.dimensions = d
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    return finish(m, b, par)


def cyl(p, r, h, m, b=0.008, par=None, n=96):
    bpy.ops.mesh.primitive_cylinder_add(vertices=n, radius=r, depth=h, location=p)
    return finish(m, b, par)


def ring(p, r, w, m, par=None):
    bpy.ops.mesh.primitive_torus_add(
        location=p,
        major_radius=r,
        minor_radius=w,
        major_segments=112,
        minor_segments=18,
    )
    return finish(m, 0, par, True)


def group(p, deg, par=None):
    o = bpy.data.objects.new("Mount", None)
    bpy.context.collection.objects.link(o)
    o.location = p
    o.rotation_euler.z = radians(deg)
    o.parent = par
    return o


def text(p, val, size, m, par, angle=0):
    c = bpy.data.curves.new("Type", "FONT")
    c.body = val
    c.font = font
    c.align_x = "CENTER"
    c.align_y = "CENTER"
    c.size = size
    c.extrude = 0.0008
    c.offset = 0.00045
    o = bpy.data.objects.new("Letterpress", c)
    o.location = p
    o.parent = par
    o.rotation_euler.z = angle
    bpy.context.collection.objects.link(o)
    o.data.materials.append(m)
    return o


def setup(scale, cy=0):
    global brass, ink, red, gilt, ivory, paper, white, black, font
    bpy.ops.wm.read_factory_settings(use_empty=True)
    s = bpy.context.scene
    s.render.engine = "CYCLES"
    s.cycles.samples = 10
    s.cycles.max_bounces = 6
    s.cycles.use_denoising = True
    s.render.threads_mode = "FIXED"
    s.render.threads = 6
    s.render.resolution_x = s.render.resolution_y = 260
    s.render.resolution_percentage = 100
    s.render.film_transparent = True
    s.view_settings.view_transform = "AgX"
    s.view_settings.look = "AgX - High Contrast"
    s.world = bpy.data.worlds.new("Soft room")
    s.world.color = (0.44, 0.48, 0.55)
    for pt, e, w, h, col in [
        ((-3, -4, 6), 470, 4.1, 3, (1, 0.91, 0.79)),
        ((2, 3, 4), 245, 3.9, 1.5, (0.83, 0.9, 1)),
        ((-4, 2, 1), 240, 2.5, 0.7, (1, 1, 1)),
        ((4, -2, 0.9), 85, 2, 0.3, (1, 0.8, 0.57)),
    ]:
        bpy.ops.object.light_add(type="AREA", location=pt)
        l = bpy.context.object
        l.data.energy = e
        l.data.shape = "RECTANGLE"
        l.data.size = w
        l.data.size_y = h
        l.data.color = col
        l.rotation_euler = (-Vector(pt)).to_track_quat("-Z", "Y").to_euler()
    bpy.ops.object.camera_add()
    cam = bpy.context.object
    s.camera = cam
    cam.data.type = "ORTHO"
    cam.data.ortho_scale = scale
    target = Vector((0, cy, 0.10))
    cam.location = target + Vector((2, -5.5, 9))
    cam.rotation_euler = (target - cam.location).to_track_quat("-Z", "Y").to_euler()
    cam.rotation_euler.rotate_axis("Z", -0.16)
    font = bpy.data.fonts.load("/System/Library/Fonts/Supplemental/Baskerville.ttc")
    brass = mat("Warm brass", "cd924b", 0.27, 0.88, 0)
    gilt = mat("Gilt", "ffce79", 0.20, 0.92)
    ink = mat("Carbon", "161616", 0.44, 0.12, 120)
    red = mat("Vermilion lacquer", "e5341d", 0.3, 0.05, 140)
    ivory = mat("Edges", "e3c69c", 0.71, 0, 90)
    white = mat("Porcelain", "fff4dc", 0.32)
    paper = mat("Cotton", "fff2d7", 0.7, 0, 125)
    black = mat("Ink", "1c1411", 0.65)
    return s


def ease(t):
    t = min(1, max(0, t))
    return t * t * (3 - 2 * t)


def render(s, name, pose):
    if sys.argv[1:] and name not in sys.argv[1:]:
        return
    # One complete movement. Keep the final frame as the still illustration.
    with tempfile.TemporaryDirectory() as tmp:
        frames = []
        for frame in range(36):
            pose(frame / 35)
            s.render.filepath = str(Path(tmp) / f"{frame:02}.png")
            bpy.ops.render.render(write_still=True)
            frames.append(s.render.filepath)
        subprocess.run(
            [
                "magick",
                "montage",
                *frames,
                "-tile",
                "6x6",
                "-geometry",
                "192x192+0+0",
                "-background",
                "none",
                "-quality",
                "86",
                str(out / f"miniature-{name}.webp"),
            ],
            check=True,
        )


s = setup(2.63, 0.045)
dial = mat("Midnight enamel", "111e28", 0.29, 0.14, 200)
o = group((0, -0.112, 0), -25)
ring((0, 1.22, 0.13), 0.207, 0.035, brass, o)
for x in [-1, 1]:
    cyl((x * 0.194, 1.137, 0.135), 0.051, 0.07, gilt, 0.012, o).rotation_euler.y = (
        pi / 2
    )
cyl((0, 1.035, 0.13), 0.079, 0.25, brass, 0.012, o).rotation_euler.x = pi / 2
cyl((0, 1.16, 0.13), 0.13, 0.135, brass, 0.025, o).rotation_euler.x = pi / 2
for i in range(38):
    a = 2 * pi * i / 38
    cyl(
        (0.127 * sin(a), 1.16, 0.13 + 0.127 * cos(a)), 0.008, 0.1, gilt, 0.004, o, 10
    ).rotation_euler.x = pi / 2
cyl((0, 0, 0.04), 1, 0.245, brass, 0.088, o)
ring((0, 0, 0.055), 0.992, 0.013, gilt, o)
cyl((0, 0, 0.153), 0.962, 0.12, gilt, 0.05, o)
ring((0, 0, 0.211), 0.906, 0.029, brass, o)
cyl((0, 0, 0.196), 0.888, 0.056, dial, 0.016, o)
ring((0, 0, 0.225), 0.857, 0.0065, gilt, o)
for k in range(60):
    a = k * pi / 30
    big = k % 5 == 0
    r = 0.778 if big else 0.802
    box(
        (sin(a) * r, cos(a) * r, 0.229),
        (0.033 if big else 0.011, 0.112 if big else 0.05, 0.01),
        gilt if big else white,
        0.004,
        o,
    ).rotation_euler.z = -a
for k, v in enumerate(["12", "3", "6", "9"]):
    a = k * pi / 2
    text((0.589 * sin(a), 0.589 * cos(a), 0.228), v, 0.231, white, o)
text((0, 0.323, 0.231), "R E A D E R", 0.077, gilt, o)
hands = []
for a, l, w, m, z in [
    (58, 0.675, 0.071, white, 0.26),
    (-54, 0.483, 0.09, white, 0.237),
    (171, 0.79, 0.039, red, 0.279),
]:
    hand = group((0, 0, z), -a, o)
    hands.append(hand)
    box((0, l * 0.42, 0), (w, l * 1.16, 0.021), m, 0.01, hand)
    if m == red:
        cyl((0, -0.151, 0.002), 0.057, 0.02, m, 0.006, hand)
cyl((0, 0, 0.30), 0.086, 0.041, gilt, 0.012, o)
cyl((0, 0, 0.328), 0.049, 0.022, red, 0.01, o)


def wind(t):
    # A short wind to ten past ten. Let the seconds hand settle last.
    turn = 1 - ease(t / 0.9)
    # Counter-rotate less than the hour hand's 3.5° sweep so even the
    # shortest hand still moves clockwise on screen.
    o.rotation_euler.z = radians(-25 - 3 * turn)
    minutes = 42 * turn
    hands[0].rotation_euler.z = radians(-58 + minutes)
    hands[1].rotation_euler.z = radians(54 + minutes / 12)
    hands[2].rotation_euler.z = radians(-171 + 108 * (1 - ease(t)))


render(s, "sessions", wind)


def stack(o, w, h, depth):
    box((0, 0, depth / 2), (w, h, depth), ivory, 0.045, o)
    for k in range(6):
        box((0, 0, depth * (k + 1) / 7), (w + 0.004, h + 0.004, 0.011), paper, 0.005, o)


def taper(p, r1, r2, length, m, o, n=48):
    bpy.ops.mesh.primitive_cone_add(
        vertices=n, radius1=r1, radius2=r2, depth=length, location=p
    )
    return finish(m, 0, o, n > 10)


s = setup(2.73, 0.045)
o = group((-0.15, -0.03, 0), -1)
linen = mat("Cloth", "c52d16", 0.65, 0, 140)
edge = mat("Endpapers", "802010", 0.45)
cedar = mat("Cedar", "df9b62", 0.6, 0, 90)
box((0, 0, 0), (1.6, 2.02, 0.083), edge, 0.041, o)
stack(o, 1.55, 1.96, 0.187)
box((0, 0, 0.20), (1.59, 2, 0.054), edge, 0.026, o)
box((0, 0, 0.225), (1.60, 2.02, 0.079), linen, 0.039, o)
for i in range(-3, 4):
    x = i * 0.196
    cyl((x, 0.841, 0.264), 0.046, 0.006, edge, 0.002, o)
    cyl((x, 0.841, 0.267), 0.033, 0.005, black, 0.002, o)
    ring((x, 0.953, 0.134), 0.174, 0.023, brass, o).rotation_euler.y = pi / 2
    ring((x + 0.043, 0.953, 0.134), 0.174, 0.012, gilt, o).rotation_euler.y = pi / 2
text((-0.106, 0.008, 0.266), "¶", 1.12, gilt, o)
cyl((0.118, -0.043, 0.269), 0.048, 0.007, gilt, 0.003, o)
pen = group((0.642, -0.12, 0.410), -27, o)
pen.rotation_euler.x = radians(-89)
cyl((0, 0, 0.025), 0.137, 1.737, ink, 0.009, pen, 6)
taper((0, 0, -0.999), 0.026, 0.137, 0.265, cedar, pen, 6)
taper((0, 0, -1.161), 0.006, 0.027, 0.06, ink, pen)
taper((0, 0, -0.856), 0.137, 0.137, 0.029, cedar, pen, 6)
cyl((0, 0, 0.929), 0.138, 0.246, brass, 0.009, pen)
for z in [0.828, 0.859, 0.995, 1.027]:
    ring((0, 0, z), 0.138, 0.007, gilt, pen)
cyl((0, 0, 1.108), 0.124, 0.153, red, 0.027, pen)
text(
    (0.060, -0.104, 0.22), "R E A D E R   ·   2 B", 0.063, gilt, pen, pi / 2
).rotation_euler = (pi / 2, -pi / 2, pi / 6)


def gesture(tool, rest, angle, tilt, length, t, tip, azimuth, pitch):
    # Rotate about the nib, then arc back to the resting position.
    settle = ease((t - 0.56) / 0.44)
    tool.rotation_euler = (radians(pitch), 0, radians(azimuth))
    end = Vector(tip) + tool.rotation_euler.to_matrix() @ Vector((0, 0, length))
    tool.location = end.lerp(Vector(rest), settle)
    tool.location.z += 0.10 * sin(pi * settle)
    tool.rotation_euler.x = radians(pitch + (tilt - pitch) * settle)
    tool.rotation_euler.z = radians(azimuth + (angle - azimuth) * settle)


def flourish(u):
    return (
        -0.47 + 0.8 * u,
        -0.54 + 0.073 * sin(4 * pi * u) - 0.025 * cos(2 * pi * u),
        0.268,
    )


stroke = bpy.data.curves.new("Underline", "CURVE")
stroke.dimensions = "3D"
stroke.bevel_depth = 0.015
stroke.bevel_resolution = 4
path = stroke.splines.new("POLY")
path.points.add(64)
for i, q in enumerate(path.points):
    q.co = (*flourish(i / 64), 1)
    q.radius = 0.35 + 0.65 * sin(pi * i / 64)
mark = bpy.data.objects.new("Underline", stroke)
bpy.context.collection.objects.link(mark)
mark.parent = o
stroke.materials.append(gilt)


def jot(t):
    u = ease(t / 0.56)
    stroke.bevel_factor_end = u
    gesture(
        pen,
        (0.642, -0.12, 0.410),
        -27,
        -89,
        1.191,
        t,
        flourish(u),
        -47 - 5 * sin(4 * pi * u),
        -22,
    )


render(s, "notes", jot)


s = setup(2.86, -0.045)
o = group((-0.177, 0.08, 0), -3)
under = group((0, 0, 0), 13, o)
box((0, 0, 0), (1.78, 2.04, 0.06), ivory, 0.028, under)
box((0, 0, 0.031), (1.78, 2.04, 0.02), paper, 0.01, under)
box((0, 0, 0.068), (1.78, 2.04, 0.052), ivory, 0.022, o)
box((0, 0, 0.10), (1.78, 2.04, 0.029), paper, 0.014, o)
yellow = mat("Lemon", "fabb00", 0.32, 0.32, 0)
swipe = mat("Highlight", "ffd100", 0.585)
felt = mat("Felt", "f39400", 0.68, 0, 150)
ash = mat("Engraving", "947456", 0.6)
text((0, 0.748, 0.116), "I", 0.255, black, o)
text((0, 0.55, 0.116), "L O O M I N G S", 0.105, black, o)
line = box((-0.018, 0.23, 0.116), (1.356, 0.212, 0.002), swipe, 0.001, o)
line.rotation_euler.z = 0.014
text((0, 0.25, 0.12), "Call me Ishmael.", 0.225, black, o)
for i, w in enumerate([1.31, 1.39, 1.31, 0.91, 1.35, 1.39, 0.74]):
    box((-0.697 + w / 2, -0.012 - i * 0.126, 0.116), (w, 0.031, 0.003), ash, 0.001, o)
p = group((0.674, -0.49, 0.336), -40, o)
p.rotation_euler.x = radians(-88)
box((0, 0, 0.08), (0.491, 0.374, 1.551), yellow, 0.104, p)
box((0, 0, -0.677), (0.478, 0.366, 0.081), ink, 0.036, p)
taper((0, 0, -0.768), 0.125, 0.165, 0.147, ink, p)
cyl((0, 0, -0.839), 0.13, 0.052, ink, 0.015, p)
tip = box((0, 0, -0.917), (0.168, 0.063, 0.12), felt, 0.009, p)
for v in tip.data.vertices:
    if v.co.z < 0:
        v.co.z += v.co.x * 0.39
box((0, 0, 0.831), (0.498, 0.38, 0.295), ink, 0.056, p)
for i in range(-3, 4):
    box((i * 0.045, -0.191, 0.835), (0.019, 0.014, 0.162), ink, 0.006, p)
box((0, 0, 0.68), (0.492, 0.377, 0.025), gilt, 0.011, p)
text((0, -0.19, 0.245), "¶", 0.364, ink, p).rotation_euler.x = pi / 2


def highlight(t):
    lift = 1 - ease((t - 0.56) / 0.44)
    o.location.y = 0.08 - 0.32 * lift
    s.camera.data.ortho_scale = 2.86 + 0.25 * lift
    u = ease(t / 0.56)
    line.scale.x = max(0.001, u)
    line.location.x = -0.696 + 0.678 * u
    line.location.y = 0.221 + 0.009 * u
    gesture(
        p,
        (0.674, -0.49, 0.336),
        -40,
        -88,
        0.977,
        t,
        (-0.696 + 1.356 * u, 0.221 + 0.018 * u, 0.142),
        -83,
        -11,
    )


render(s, "highlights", highlight)
