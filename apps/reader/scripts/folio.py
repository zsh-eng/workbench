"""Render Reader's miniature with Blender Cycles on macOS.

With ImageMagick 7 on PATH, run once per edition (ink and linen):
uv run --python 3.11 --with bpy==4.3.0 --with 'numpy<2' scripts/folio.py /tmp/book --edition ink --strip --size 352 --samples 14

For the live preview, run once with --template and once with --cloth,
both with --size 520 --samples 16 instead of --strip.
Run bun run vp fmt src/features/reader/volume/imprint.json after rendering.
Omit --strip and add --save to keep editable .blend files for the two poses.
"""

import argparse
import json
import math
import random
import subprocess
from math import cos, exp, pi, sin
from pathlib import Path

import bpy
from bpy_extras.object_utils import world_to_camera_view
from mathutils import Vector

parser = argparse.ArgumentParser()
parser.add_argument("output", type=Path)
parser.add_argument("--size", type=int, default=480)
parser.add_argument("--samples", type=int, default=10)
parser.add_argument("--edition", choices=["ink", "linen"], default="ink")
modes = parser.add_mutually_exclusive_group()
modes.add_argument("--strip", action="store_true")
modes.add_argument("--template", action="store_true")
modes.add_argument(
    "--cloth", action="store_true", help="Render the cloth lighting pass"
)
parser.add_argument("--save", action="store_true")
parser.add_argument("poses", type=float, nargs="*")
args = parser.parse_intermixed_args()
cloth_color, stamp_color = (
    ("161513", "f7f3ea") if args.edition == "ink" else ("dcc59b", "161513")
)
args.output.mkdir(exist_ok=True, parents=True)


# In book space the binding runs along Y. A cut through the book is an XZ
# profile swept from head to tail. Position 0 is shut and 1 is open.
def rotate(x, y, z, angle):
    return (x * cos(angle) + z * sin(angle), y, -x * sin(angle) + z * cos(angle))


def rgb(code):
    return [((c / 255 + 0.055) / 1.055) ** 2.4 for c in bytes.fromhex(code)] + [1]


def material(label, color, rough=0.55, metal=0, weave=0):
    mat = bpy.data.materials.new(label)
    mat.use_nodes = True
    tree = mat.node_tree
    surface = tree.nodes["Principled BSDF"]
    surface.inputs["Base Color"].default_value = rgb(color)
    surface.inputs["Metallic"].default_value = metal
    surface.inputs["Roughness"].default_value = rough
    if weave:
        coord = tree.nodes.new("ShaderNodeTexCoord")
        noise = tree.nodes.new("ShaderNodeTexNoise")
        noise.inputs["Scale"].default_value = weave
        noise.inputs["Detail"].default_value = 2
        bump = tree.nodes.new("ShaderNodeBump")
        bump.inputs["Strength"].default_value = 0.34
        bump.inputs["Distance"].default_value = 0.012
        tree.links.new(coord.outputs["Object"], noise.inputs["Vector"])
        # Cross two fine ribs with a small amount of irregularity in each yarn.
        thread = noise.outputs["Fac"]
        for axis in ("X", "Y"):
            wave = tree.nodes.new("ShaderNodeTexWave")
            wave.bands_direction = axis
            wave.inputs["Scale"].default_value = weave * 0.225
            wave.inputs["Distortion"].default_value = 1.5
            wave.inputs["Detail Scale"].default_value = 15
            tree.links.new(coord.outputs["Object"], wave.inputs["Vector"])
            add = tree.nodes.new("ShaderNodeMath")
            add.operation = "ADD"
            tree.links.new(thread, add.inputs[0])
            tree.links.new(wave.outputs["Fac"], add.inputs[1])
            thread = add.outputs[0]
        tree.links.new(thread, bump.inputs["Height"])
        tree.links.new(bump.outputs["Normal"], surface.inputs["Normal"])
        surface.inputs["Sheen Weight"].default_value = 0.045
    return mat


def mesh(name, verts, faces, mat, bevel=0, thickness=0):
    geo = bpy.data.meshes.new(name)
    geo.from_pydata(verts, [], faces)
    geo.update()
    obj = bpy.data.objects.new(name, geo)
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(mat)
    for poly in geo.polygons:
        poly.use_smooth = True
    if thickness:
        mod = obj.modifiers.new("Stock", "SOLIDIFY")
        mod.thickness = thickness
        mod.offset = 0
    if bevel:
        mod = obj.modifiers.new("Soft cut", "BEVEL")
        mod.width = bevel
        mod.segments = 4
        mod.limit_method = "ANGLE"
        mod.angle_limit = 0.38
        obj.modifiers.new("Edge normals", "WEIGHTED_NORMAL")
    return obj


def patch(name, fn, mat, cols=48, rows=1, **kwargs):
    verts = [fn(i / cols, j / rows) for j in range(rows + 1) for i in range(cols + 1)]
    faces = [
        (k, k + 1, k + cols + 2, k + cols + 1)
        for j in range(rows)
        for i in range(cols)
        for k in [j * (cols + 1) + i]
    ]
    return mesh(name, verts, faces, mat, **kwargs)


def lamp(point, power, width, color):
    bpy.ops.object.light_add(type="AREA", location=point)
    obj = bpy.context.object
    obj.data.energy = power
    obj.data.size = width
    obj.data.color = color
    obj.rotation_euler = (-Vector(point)).to_track_quat("-Z", "Y").to_euler()


# The Roman mark from public/icon-small.svg cast as a thin raised die.
def stamp(angle, foil, lacquer):
    def place(x, y):
        return rotate(
            -0.663 - (x - 200) * 0.00258, (200 - y) * 0.00258 + 0.04, -0.186, angle
        )

    outline = [(320.29, 83.16), (176.54, 83.16)]

    def curve(a, b, c):
        start = outline[-1]
        for k in range(1, 17):
            u = k / 16
            outline.append(
                tuple(
                    (1 - u) ** 3 * p
                    + 3 * u * (1 - u) ** 2 * q
                    + 3 * u * u * (1 - u) * r
                    + u**3 * s
                    for p, q, r, s in zip(start, a, b, c)
                )
            )

    curve((109.52, 83.16), (73.76, 114.5), (73.76, 160.1))
    curve((73.76, 203.21), (107.1, 229.06), (149.92, 233.3))
    curve((160.86, 235.99), (164.57, 244.6), (164.57, 258.86))
    curve((164.57, 290.67), (146.67, 300.9), (105.57, 296))
    outline.extend(
        [
            (105.57, 312),
            (214, 312),
            (214, 102),
            (246, 102),
            (246, 312),
            (267, 312),
            (267, 161),
        ]
    )
    curve((267, 121), (284, 105), (320.29, 99))
    dot = [
        (310 + 24 * cos(k * pi / 24), 289 + 24 * sin(k * pi / 24)) for k in range(48)
    ]
    for shape, mat in [(outline, foil), (dot, lacquer)]:
        mesh(
            "Stamp",
            [place(x, y) for x, y in shape],
            [tuple(range(len(shape)))],
            mat,
            thickness=0.012,
            bevel=0.003,
        )


def build(t):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.render.threads_mode = "FIXED"
    scene.render.threads = 6
    scene.cycles.samples = args.samples
    scene.cycles.max_bounces = 4
    scene.cycles.use_denoising = True
    scene.render.resolution_x = scene.render.resolution_y = args.size
    scene.render.resolution_percentage = 100
    scene.render.film_transparent = True
    scene.render.image_settings.color_mode = "RGBA"
    scene.view_settings.view_transform = "AgX"
    scene.view_settings.look = "AgX - High Contrast"
    scene.world = bpy.data.worlds.new("Softbox")
    scene.world.color = (0.39, 0.45, 0.56)
    lamp((-3, -4, 6), 440, 4.1, (1, 0.92, 0.81))
    lamp((2, 3, 4), 215, 3.7, (0.88, 0.94, 1))
    lamp((-4, 2, 1), 190, 2.5, (1, 1, 1))

    cloth = material("Buckram", cloth_color, 0.65, weave=80)
    foil = material("Leaf", stamp_color, 0.34, 0.4)
    marker = material("Vermilion", "e7361c", 0.5, weave=110)
    pages = [
        material("Vellum", code) for code in ["f8eed8", "ecdec1", "e5d4b1", "fff6e3"]
    ]
    ink = material("Ink", "271d12")
    yellow = material("Highlighter", "ffcb28")

    opening = 0.5 - 0.5 * cos(pi * t)
    hinge = pi * (1 - opening)

    # A continuous spine rolls from a semicircle into the back of the spread.
    def spine(u, v):
        return rotate(0, (v - 0.5) * 1.83, -0.155, hinge * u)

    if hinge > 0.001:
        patch("Spine", spine, cloth, thickness=0.058, bevel=0.012)
        # Paper linings inside the curved part of the binding.
        for k in range(5):
            patch(
                "Lining",
                lambda u, v, k=k: rotate(
                    0, (v - 0.5) * 1.718, -0.0125 - k * 0.025, hinge * u
                ),
                pages[1],
                32,
                thickness=0.025,
            )
        # At head and tail the silk thread alternates with undyed cotton.
        for k in range(21):
            patch(
                "Headband",
                lambda u, v, k=k: rotate(
                    0, (v - 0.5) * 1.732, -0.119, hinge * (k + u) / 21
                ),
                marker if k % 2 else pages[3],
                3,
                thickness=0.022,
                bevel=0.003,
            )
    rng = random.Random(34)
    for side, angle in [(-1, hinge), (1, 0)]:

        def board(u, v, side=side, angle=angle):
            x = u * 1.22
            crease = 0.012 * exp(-(((x - 0.065) / 0.026) ** 2))
            corner = 0.07 - math.sqrt(max(0, 0.07**2 - max(0, x - 1.15) ** 2))
            return rotate(
                side * x, (v - 0.5) * (1.83 - 2 * corner), -0.155 + crease, angle
            )

        patch("Cover", board, cloth, 96, thickness=0.058, bevel=0.023)

        # The sewn sections curve most at the centre fold. The top edges
        # fan out progressively and throw separate shadows on the cut.
        def page(u, v, depth=0, side=side, angle=angle):
            arch = 0.16 * sin(pi * u**0.74) - 0.04 * u
            z = -0.018 - depth + opening * (1 - depth / 0.118) * arch
            return rotate(side * u * (1.09 + depth * 0.25), (v - 0.5) * 1.72, z, angle)

        for k in range(9):
            d = 0.012 * k + 0.009
            patch(
                "Signature",
                lambda u, v, d=d: page(u, v, d),
                pages[rng.randrange(3)],
                40,
                thickness=0.012,
                bevel=0.0015,
            )
        patch("Endpaper", page, pages[3], thickness=0.005)
    if not (args.template or args.cloth):
        stamp(hinge, foil, marker)

    # A handful of leaves lag the boards. Their tangents change along the
    # width of the paper, so even the outer tips curl through the turn.
    def leaf(u, v, index, lift=0):
        bend = 0.17 * sin(pi * u**0.75) - 0.032 * u
        phase = min(1, max(0, (t - 0.07 * index) / 0.86))
        a = (
            (pi - 0.048 * index) * (0.5 - 0.5 * cos(pi * phase))
            if index < 3
            else -0.035 * (6 - index) * opening
        )
        flutter = 0.28 * sin(pi * phase) ** 2 * (1 - u)
        left = index < 3
        z = bend * opening + lift + 0.005 + 0.003 * (3 - abs(index - 3))
        if left:
            a = pi - a
        return rotate(
            (-1 if left else 1) * 1.09 * u,
            (v - 0.5) * 1.72,
            z,
            a + flutter if left else a,
        )

    for i in range(1, 6):
        patch(
            "Turning leaf", lambda u, v, i=i: leaf(u, v, i), pages[3], thickness=0.005
        )
    if not (args.template or args.cloth):
        # Typeset two facing pages, then warp the glyph outlines with the paper.
        font = bpy.data.fonts.load("/System/Library/Fonts/Supplemental/Baskerville.ttc")

        def print_type(index, text, x, y, width, height):
            face = bpy.data.curves.new("Type", "FONT")
            face.font = font
            face.body = text
            face.resolution_u = 3
            face.offset = 0.004
            face.space_line = 1.24
            obj = bpy.data.objects.new("Type", face)
            bpy.context.collection.objects.link(obj)
            graph = bpy.context.evaluated_depsgraph_get()
            geo = bpy.data.meshes.new_from_object(obj.evaluated_get(graph))
            bpy.data.objects.remove(obj, do_unlink=True)
            printed = bpy.data.objects.new("Letterpress", geo)
            bpy.context.collection.objects.link(printed)
            printed.data.materials.append(ink)
            low, high = (
                Vector([f(v.co[k] for v in geo.vertices) for k in (0, 1)])
                for f in [min, max]
            )
            for vertex in geo.vertices:
                u = x + width * (vertex.co.x - low.x) / (high.x - low.x)
                v = y + height * (vertex.co.y - low.y) / (high.y - low.y)
                vertex.co = leaf(1 - u if index == 2 else u, v, index, 0.005)

        print_type(2, "I", 0.444, 0.775, 0.053, 0.063)
        print_type(2, "Down the Rabbit-Hole", 0.122, 0.672, 0.69, 0.042)
        print_type(
            2,
            "Alice was beginning to get\nvery tired of sitting by her\nsister on the bank, and of\nhaving nothing to do: once\nor twice she had peeped into\nthe book her sister was reading,\nbut it had no pictures or\nconversations in it.",
            0.11,
            0.18,
            0.72,
            0.40,
        )
        print_type(
            3,
            "‘And what is the use of a\nbook,’ thought Alice ‘without\npictures or conversations?’\n   So she was considering in\nher own mind (as well as she\ncould, for the hot day made\nher feel very sleepy and\nstupid), whether the pleasure\nof making a daisy-chain would\nbe worth the trouble of getting\nup and picking the daisies,",
            0.15,
            0.18,
            0.624,
            0.63,
        )
        patch(
            "Highlight",
            lambda u, v: leaf(
                0.133 + 0.599 * u, 0.645 + 0.055 * v + 0.008 * u, 3, 0.0036
            ),
            yellow,
        )

    # A strip of silk follows the top of the right page and curls off its edge.
    def silk(u, v):
        end = 0.155 + 0.043 * abs(u * 2 - 1)
        f = v * (1 + end)
        x = 0.807 + 0.13 * u + 0.025 * f
        if f <= 1:
            return leaf(x, 1 - f, 3, 0.018)
        xx, yy, zz = leaf(x, 0, 3, 0.018)
        q = f - 1
        return xx + 0.29 * q, yy - 1.33 * q, zz - 0.155 * (1 - cos(q * 12))

    patch("Ribbon", silk, marker, 10, 84, thickness=0.006)

    # Track the centre of the moving boards, with a slight turn towards
    # the light so the spine and page edges do not disappear in silhouette.
    target = Vector(
        (0.54 * (1 - opening) - 0.07 * sin(hinge), -0.045, 0.28 * sin(hinge))
    )
    bpy.ops.object.camera_add()
    camera = bpy.context.object
    scene.camera = camera
    camera.data.type = "ORTHO"
    camera.data.ortho_scale = 2.35 + 0.51 * opening + 0.37 * sin(hinge)
    camera.location = target + Vector((2.2 - 1.0 * opening, -4.3 - 1.2 * opening, 9))
    camera.rotation_euler = (
        (target - camera.location).to_track_quat("-Z", "Y").to_euler()
    )
    camera.rotation_euler.rotate_axis("Z", -0.20 + 0.13 * opening)
    if args.template:
        bpy.context.view_layer.update()

        # Orthographic projection keeps all the lines parallel to the spine.
        # Sample only across the bend, sharing the vertical axis for all strips.
        def surface(point, count):
            def project(x, y):
                p = world_to_camera_view(scene, camera, Vector(point(x, y)))
                return [round(p.x, 5), round(1 - p.y, 5)]

            return [project(0, 1)] + [project(i / count, 0) for i in range(count + 1)]

        projections.append(
            {
                "cover": surface(
                    lambda u, v: rotate(
                        -0.032 - 1.16 * u, 0.888 * (1 - 2 * v), -0.185, hinge
                    ),
                    1,
                ),
                "left": surface(
                    lambda u, v: leaf(0.925 - 0.82 * u, 0.925 - 0.85 * v, 2, 0.004), 16
                ),
                "right": surface(
                    lambda u, v: leaf(0.108 + 0.675 * u, 0.925 - 0.85 * v, 3, 0.004), 16
                ),
            }
        )
    if args.cloth:
        # Isolate the binding. Paper and ribbon still occlude it and cast
        # shadows, but contribute no colour to the cloth pass.
        cloth.node_tree.nodes["Principled BSDF"].inputs[
            "Base Color"
        ].default_value = rgb("dfdfdf")
        for mat in [*pages, marker]:
            tree = mat.node_tree
            tree.links.new(
                tree.nodes.new("ShaderNodeHoldout").outputs[0],
                tree.nodes["Material Output"].inputs["Surface"],
            )
    return scene


# Twenty-four intervals make a reversible half-second flip. Leave the
# endpoints available as stills for readers who prefer reduced motion.
poses = (
    [i / 24 for i in range(25)]
    if args.strip or args.template or args.cloth
    else args.poses or [0.0, 1.0]
)
projections = []
frames = []
for k, t in enumerate(poses):
    scene = build(t)
    scene.render.filepath = str((args.output / f"{k:02}.png").resolve())
    if args.save:
        bpy.ops.wm.save_as_mainfile(
            filepath=str((args.output / f"{k:02}.blend").resolve())
        )
    bpy.ops.render.render(write_still=True)
    frames.append(scene.render.filepath)

if args.strip:
    target = (
        Path(__file__).resolve().parents[1]
        / "src/assets"
        / f"folio-{args.edition}.webp"
    )
    subprocess.run(
        [
            "magick",
            *frames,
            "-resize",
            "156x156",
            "+append",
            "-strip",
            "-quality",
            "85",
            str(target),
        ],
        check=True,
    )

if args.template or args.cloth:
    out = Path(__file__).resolve().parents[1] / "src/features/reader/volume"
    if args.template:
        (out / "imprint.json").write_text(
            json.dumps(projections, separators=(",", ":")) + "\n"
        )
    subprocess.run(
        [
            "magick",
            "montage",
            *frames,
            "-tile",
            "5x5",
            "-geometry",
            "360x360+0+0",
            "-background",
            "none",
            "-quality",
            "89",
            str(out / ("cloth.webp" if args.cloth else "imprint.webp")),
        ],
        check=True,
    )
