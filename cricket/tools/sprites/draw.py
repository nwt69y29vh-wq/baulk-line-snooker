"""
draw.py: draws sequences of a figure with Blender's path tracer.

  python tools/sprites/draw.py jobs/<name>.json out/        (python with bpy)

A job is written by sequences.mjs: what the figure wears, and for every moment
the 19 bones and the bat. Cloth is simulated between the drawn frames, so shirt
and trousers swing, fold and settle.

Everything is drawn grey. The sun shines only in red and the sky only in blue,
so one picture holds both kinds of light apart and the game can put any kit,
any skin and any time of day on it. A second picture says what each pixel is, and
a third where each pixel goes by the next picture and where it was in the one
before, so that the game can draw every moment in between.

Blender's frame here: x ahead of the person, y to the left, z up.
"""
import json, math, os, sys, time
from pathlib import Path
import bpy, bmesh
import numpy as np
from scipy.sparse import coo_matrix

HERE = Path(__file__).resolve().parent
KIT = np.load(HERE.parent / "figures/kit.npz")
BONES = [str(b) for b in KIT["bones"]]
AT = KIT["at"]
EYE = KIT["eye"]
SKIN, SHIRT, TROUSER, SHOE, SOLE, HAIR, EYEBALL, TRIM, PAD, GLOVE, SHELL, METAL, CAP, STRAP, WOOD, MITT = range(16)
# how much light each stuff gives back while drawing; the palette replaces it
ALBEDO = {SKIN: 0.5, SHIRT: 0.72, TROUSER: 0.72, SHOE: 0.72, SOLE: 0.5, HAIR: 0.1, EYEBALL: 0.7, TRIM: 0.6, PAD: 0.74, GLOVE: 0.74, SHELL: 0.18, METAL: 0.5, CAP: 0.4, STRAP: 0.1, WOOD: 0.55, MITT: 0.6}
ROUGH = {SKIN: 0.48, SHIRT: 0.9, TROUSER: 0.9, SHOE: 0.55, SOLE: 0.7, HAIR: 0.45, EYEBALL: 0.12, TRIM: 0.85, PAD: 0.55, GLOVE: 0.55, SHELL: 0.42, METAL: 0.28, CAP: 0.85, STRAP: 0.6, WOOD: 0.4, MITT: 0.5}
f3 = lambda v: (v[2], v[0], v[1])  # game frame (x left, y up, z ahead) to Blender's


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    s = bpy.context.scene
    s.render.engine = "CYCLES"
    s.cycles.device = "CPU"
    s.render.threads_mode = "FIXED"
    s.render.threads = int(os.environ.get("THREADS", "4"))
    s.render.film_transparent = True
    s.view_settings.view_transform = "Raw"
    s.render.image_settings.media_type = "MULTI_LAYER_IMAGE"
    s.render.image_settings.file_format = "OPEN_EXR_MULTILAYER"
    s.render.image_settings.color_depth = "16"
    s.cycles.use_adaptive_sampling = True
    s.cycles.adaptive_threshold = 0.06
    s.cycles.use_denoising = True
    s.cycles.denoiser = "OPENIMAGEDENOISE"
    s.cycles.max_bounces = 4
    s.cycles.diffuse_bounces = 3
    s.cycles.glossy_bounces = 2
    s.cycles.caustics_reflective = s.cycles.caustics_refractive = False
    s.render.use_persistent_data = True
    s.render.motion_blur_shutter = 1.0
    v = s.view_layers[0]
    v.use_pass_material_index = True
    a = v.aovs.add()
    a.name, a.type = "mark", "VALUE"
    for name in ("ahead", "behind"):
        a = v.aovs.add()
        a.name, a.type = name, "COLOR"
    return s


# ------------------------------------------------------------------ stuffs


class Nodes:
    """A little shorthand for shader arithmetic."""

    def __init__(self, tree):
        self.t = tree
        self.n = tree.nodes

    def make(self, kind, **k):
        n = self.n.new(kind)
        for a, v in k.items():
            setattr(n, a, v)
        return n

    def link(self, a, b):
        self.t.links.new(a, b)

    def math(self, op, a, b=0.0, c=0.0, clamp=False):
        n = self.make("ShaderNodeMath", operation=op, use_clamp=clamp)
        for i, v in enumerate((a, b, c)):
            if hasattr(v, "links"):
                self.link(v, n.inputs[i])
            elif i < len(n.inputs):
                n.inputs[i].default_value = v
        return n.outputs[0]

    def ramp(self, x, lo, hi):
        n = self.make("ShaderNodeMapRange", interpolation_type="SMOOTHSTEP")
        self.link(x, n.inputs["Value"])
        n.inputs["From Min"].default_value, n.inputs["From Max"].default_value = lo, hi
        return n.outputs[0]

    def noise(self, vec, scale, detail=3, rough=0.55, stretch=(1, 1, 1)):
        m = self.make("ShaderNodeMapping")
        self.link(vec, m.inputs["Vector"])
        m.inputs["Scale"].default_value = stretch
        n = self.make("ShaderNodeTexNoise")
        self.link(m.outputs[0], n.inputs["Vector"])
        n.inputs["Scale"].default_value = scale
        n.inputs["Detail"].default_value = detail
        n.inputs["Roughness"].default_value = rough
        return n.outputs[0]


def stuff(part):
    """The material for one part. Patterns are laid out on the body at rest."""
    m = bpy.data.materials.new(f"part{part}")
    m.pass_index = part + 1
    N = Nodes(m.node_tree)
    b = N.n.get("Principled BSDF")
    out = N.make("ShaderNodeOutputAOV", aov_name="mark")
    for name in ("ahead", "behind"):
        o = N.make("ShaderNodeOutputAOV", aov_name=name)
        N.link(N.make("ShaderNodeAttribute", attribute_name=name).outputs["Vector"], o.inputs["Color"])
    rest = N.make("ShaderNodeAttribute", attribute_name="rest").outputs["Vector"]
    aux = N.make("ShaderNodeAttribute", attribute_name="aux").outputs["Fac"]
    sep = N.make("ShaderNodeSeparateXYZ")
    N.link(rest, sep.inputs[0])
    x, y, z = sep.outputs
    side = N.math("ABSOLUTE", y)
    col = ALBEDO[part]
    tone = None  # multiplies the albedo
    mark = None  # how much of the second colour shows
    bump = []
    b.inputs["Roughness"].default_value = ROUGH[part]
    b.inputs["Specular IOR Level"].default_value = 0.5
    if part in (SHIRT, TROUSER, TRIM):
        weave = N.noise(rest, 900, 1)
        # creases: ridges in noise, long one way, deeper where cloth is pushed together
        push = N.make("ShaderNodeAttribute", attribute_name="push").outputs["Fac"]
        warp = N.make("ShaderNodeVectorMath", operation="ADD")
        drift = N.make("ShaderNodeTexNoise")
        N.link(rest, drift.inputs["Vector"])
        drift.inputs["Scale"].default_value = 5
        sc = N.make("ShaderNodeVectorMath", operation="SCALE")
        N.link(drift.outputs["Color"], sc.inputs[0])
        sc.inputs["Scale"].default_value = 0.11
        N.link(rest, warp.inputs[0])
        N.link(sc.outputs[0], warp.inputs[1])
        w = warp.outputs[0]

        def ridge(scale, stretch, sharp):
            n = N.noise(w, scale, 2, 0.5, stretch)
            r = N.math("SUBTRACT", 1.0, N.math("ABSOLUTE", N.math("MULTIPLY", N.math("SUBTRACT", n, 0.5), 5.0)), clamp=True)
            return N.math("POWER", r, sharp)

        long_ = ridge(7.0, (1.0, 1.0, 0.42) if part != TROUSER else (1.0, 1.0, 0.26), 1.6)
        cross_ = ridge(9.0, (0.55, 0.55, 1.5), 1.8)
        fold = N.math("ADD", N.math("MULTIPLY", long_, N.math("ADD", 0.5, N.math("MULTIPLY", push, 0.4))), N.math("MULTIPLY", cross_, N.math("ADD", 0.12, N.math("MULTIPLY", push, 1.0))))
        bump = [(fold, 0.0125 if part != TRIM else 0.002), (weave, 0.00015)]
        b.inputs["Sheen Weight"].default_value = 0.25
        b.inputs["Sheen Roughness"].default_value = 0.5
        if part == SHIRT:
            band = N.math("MULTIPLY", N.ramp(aux, 0.845, 0.852), N.math("SUBTRACT", 1.0, N.ramp(aux, 0.912, 0.919)))
            seam = N.math("SUBTRACT", 1.0, N.math("MULTIPLY", N.ramp(aux, 0.958, 0.962), N.math("SUBTRACT", 1.0, N.ramp(aux, 0.966, 0.970))))
            # placket and its buttons, front only
            front = N.math("GREATER_THAN", x, 0.05)
            edge = N.math("SUBTRACT", 1.0, N.ramp(N.math("ABSOLUTE", N.math("SUBTRACT", side, 0.0145)), 0.0006, 0.0016))
            edge = N.math("MULTIPLY", N.math("MULTIPLY", edge, front), N.math("GREATER_THAN", z, 1.385))
            tone = N.math("MULTIPLY", N.math("SUBTRACT", 1.0, N.math("MULTIPLY", edge, 0.4)), N.math("ADD", 0.75, N.math("MULTIPLY", seam, 0.25)))
            uv = N.make("ShaderNodeCombineXYZ")
            # the badge sheet: chest on the left half, back on the right
            u_front = N.math("ADD", N.math("DIVIDE", N.math("MULTIPLY", y, -1.0), 0.80), 0.25)
            u_back = N.math("ADD", N.math("DIVIDE", y, 0.80), 0.75)
            isb = N.math("LESS_THAN", x, 0.0)
            u = N.math("ADD", N.math("MULTIPLY", u_front, N.math("SUBTRACT", 1.0, isb)), N.math("MULTIPLY", u_back, isb))
            v = N.math("DIVIDE", N.math("SUBTRACT", z, 1.10), 0.40)
            N.link(u, uv.inputs[0])
            N.link(v, uv.inputs[1])
            im = N.make("ShaderNodeTexImage", extension="CLIP", image=badge())
            N.link(uv.outputs[0], im.inputs[0])
            ink = N.math("MULTIPLY", im.outputs["Color"], N.math("LESS_THAN", side, 0.17))
            mark = N.math("MAXIMUM", band, ink)
        if part == TROUSER:
            pipe = N.math("SUBTRACT", 1.0, N.ramp(N.math("ABSOLUTE", x), 0.007, 0.0095))
            pipe = N.math("MULTIPLY", N.math("MULTIPLY", pipe, N.math("GREATER_THAN", side, 0.155)), N.math("LESS_THAN", aux, 0.5))
            mark = pipe
    elif part == SKIN:
        b.inputs["Subsurface Weight"].default_value = 0.35
        b.inputs["Subsurface Radius"].default_value = (0.012, 0.012, 0.012)
        b.inputs["Subsurface Scale"].default_value = 1.0
        pores = N.noise(rest, 420, 2)
        mott = N.noise(rest, 45, 3)
        bump = [(pores, 0.00035), (mott, 0.0008)]
        ex, ey, ez = EYE
        # brows: thick near the nose, thinning outward
        bx = N.math("DIVIDE", N.math("SUBTRACT", side, 0.012), 0.044, clamp=True)
        bz = N.math("ADD", ez + 0.0225, N.math("MULTIPLY", N.math("SINE", N.math("MULTIPLY", bx, 2.7)), 0.0062))
        hairs = N.noise(rest, 380, 2, 0.6, (1, 0.5, 1.6))
        thick = N.math("SUBTRACT", 0.0052, N.math("MULTIPLY", bx, 0.0032))
        brow = N.math("SUBTRACT", 1.0, N.ramp(N.math("ADD", N.math("DIVIDE", N.math("ABSOLUTE", N.math("SUBTRACT", z, bz)), thick), N.math("MULTIPLY", N.math("SUBTRACT", hairs, 0.5), 1.1)), 0.55, 1.35))
        brow = N.math("MULTIPLY", brow, N.math("MULTIPLY", N.ramp(side, 0.008, 0.016), N.math("SUBTRACT", 1.0, N.ramp(side, 0.051, 0.061))))
        brow = N.math("MULTIPLY", brow, N.ramp(x, 0.07, 0.11))
        # a short beard along the jaw and a moustache
        up = N.math("SUBTRACT", z, ez)
        jaw = N.math("SUBTRACT", 1.0, N.ramp(N.math("ADD", up, N.math("MULTIPLY", N.math("MAXIMUM", N.math("SUBTRACT", side, 0.035), 0.0), 0.35)), -0.080, -0.050))
        jaw = N.math("MULTIPLY", jaw, N.math("MULTIPLY", N.ramp(x, 0.02, 0.06), N.ramp(up, -0.165, -0.135)))
        cheek = N.math("MULTIPLY", N.ramp(side, 0.052, 0.067), N.math("SUBTRACT", 1.0, N.ramp(up, -0.02, 0.0)))
        cheek = N.math("MULTIPLY", cheek, N.math("MULTIPLY", N.ramp(up, -0.13, -0.11), N.math("MULTIPLY", N.ramp(x, 0.02, 0.05), N.math("SUBTRACT", 1.0, N.ramp(x, 0.085, 0.1)))))
        tash = N.math("SUBTRACT", 1.0, N.ramp(N.math("ABSOLUTE", N.math("ADD", up, 0.0605)), 0.004, 0.010))
        tash = N.math("MULTIPLY", tash, N.math("MULTIPLY", N.math("SUBTRACT", 1.0, N.ramp(side, 0.026, 0.036)), N.math("GREATER_THAN", x, 0.12)))
        beard = N.math("MAXIMUM", N.math("MAXIMUM", jaw, cheek), tash)
        lips = N.ramp(aux, 0.1, 0.55)
        beard = N.math("MULTIPLY", N.math("MULTIPLY", beard, N.math("SUBTRACT", 1.0, lips)), N.math("ADD", 0.45, N.math("MULTIPLY", N.ramp(hairs, 0.35, 0.65), 0.4)))
        beard = N.math("MULTIPLY", beard, N.math("GREATER_THAN", z, 1.45))
        mark = N.math("MAXIMUM", N.math("MULTIPLY", brow, 0.9), beard)
        dist = N.make("ShaderNodeVectorMath", operation="DISTANCE")
        cx = N.make("ShaderNodeCombineXYZ")
        N.link(x, cx.inputs[0]); N.link(side, cx.inputs[1]); N.link(z, cx.inputs[2])
        N.link(cx.outputs[0], dist.inputs[0])
        dist.inputs[1].default_value = (ex, ey, ez)
        lash = N.math("MULTIPLY", N.math("SUBTRACT", 1.0, N.ramp(dist.outputs["Value"], 0.0130, 0.0165)), N.ramp(up, -0.002, 0.004))
        tone = N.math("MULTIPLY", N.math("SUBTRACT", 1.0, N.math("MULTIPLY", lash, 0.75)), N.math("SUBTRACT", 1.0, N.math("MULTIPLY", lips, 0.3)))
        tone = N.math("MULTIPLY", tone, N.math("ADD", 0.86, N.math("MULTIPLY", mott, 0.28)))
    elif part == HAIR:
        st = N.noise(rest, 160, 3, 0.6, (0.35, 1, 0.5))
        bump = [(st, 0.004)]
        tone = N.math("ADD", 0.5, st)
    elif part == EYEBALL:
        d = N.make("ShaderNodeVectorMath", operation="SUBTRACT")
        cx = N.make("ShaderNodeCombineXYZ")
        N.link(x, cx.inputs[0]); N.link(side, cx.inputs[1]); N.link(z, cx.inputs[2])
        N.link(cx.outputs[0], d.inputs[0])
        d.inputs[1].default_value = tuple(EYE)
        s2 = N.make("ShaderNodeSeparateXYZ")
        N.link(d.outputs[0], s2.inputs[0])
        r = N.math("SQRT", N.math("ADD", N.math("POWER", s2.outputs[1], 2), N.math("POWER", s2.outputs[2], 2)))
        mark = N.math("SUBTRACT", 1.0, N.ramp(r, 0.0052, 0.0060))
    elif part == SHELL or part == CAP:
        cloth = N.noise(rest, 700, 1)
        bump = [(cloth, 0.0002)]
        # eight panels from the button
        ang = N.math("ARCTAN2", y, N.math("SUBTRACT", x, 0.05))
        rad = N.math("SQRT", N.math("ADD", N.math("POWER", y, 2), N.math("POWER", N.math("SUBTRACT", x, 0.05), 2)))
        w = N.math("MULTIPLY", N.math("ABSOLUTE", N.math("SUBTRACT", N.math("FRACT", N.math("ADD", N.math("DIVIDE", ang, math.pi / 4), 0.5)), 0.5)), N.math("MULTIPLY", rad, math.pi / 4))
        groove = N.math("MULTIPLY", N.math("SUBTRACT", 1.0, N.ramp(w, 0.0006, 0.0022)), N.math("GREATER_THAN", z, float(EYE[2]) + 0.05))
        bump.append((N.math("SUBTRACT", 1.0, groove), 0.0012))
        tone = N.math("SUBTRACT", 1.0, N.math("MULTIPLY", groove, 0.35))
        if part == SHELL:
            b.inputs["Coat Weight"].default_value = 0.15
            d2 = N.math("SQRT", N.math("ADD", N.math("POWER", y, 2), N.math("POWER", N.math("SUBTRACT", z, float(EYE[2]) + 0.077), 2)))
            mark = N.math("MULTIPLY", N.math("MULTIPLY", N.math("SUBTRACT", 1.0, N.ramp(d2, 0.013, 0.0145)), N.math("SUBTRACT", 1.0, N.math("MULTIPLY", N.ramp(d2, 0.0045, 0.0055), N.math("SUBTRACT", 1.0, N.ramp(d2, 0.0085, 0.0095))))), N.math("GREATER_THAN", x, 0.12))
    elif part in (PAD, GLOVE, MITT):
        grain = N.noise(rest, 260, 3)
        dent = N.noise(rest, 26, 3)
        bump = [(grain, 0.0006), (dent, 0.0035)]
        dirt = N.noise(rest, 9, 5, 0.65)
        tone = N.math("ADD", 0.86, N.math("MULTIPLY", N.ramp(dirt, 0.3, 0.6), 0.14))
        if part != PAD:
            mark = N.math("GREATER_THAN", aux, 0.5)
    elif part == SHOE:
        grain = N.noise(rest, 220, 2)
        bump = [(grain, 0.0005)]
        # laces across the instep, a flash of colour at the side
        mid = N.math("ABSOLUTE", N.math("SUBTRACT", side, 0.207))
        on = N.math("MULTIPLY", N.math("MULTIPLY", N.math("GREATER_THAN", z, 0.05), N.math("MULTIPLY", N.math("GREATER_THAN", x, 0.055), N.math("LESS_THAN", x, 0.15))), N.math("LESS_THAN", mid, 0.024))
        rung = N.math("GREATER_THAN", N.math("FRACT", N.math("MULTIPLY", x, 60)), 0.5)
        tone = N.math("SUBTRACT", 1.0, N.math("MULTIPLY", N.math("MULTIPLY", on, rung), 0.45))
        fl = N.math("LESS_THAN", N.math("ABSOLUTE", N.math("SUBTRACT", N.math("SUBTRACT", z, 0.055), N.math("MULTIPLY", N.math("SUBTRACT", x, 0.07), 0.3))), 0.0095)
        mark = N.math("MULTIPLY", N.math("MULTIPLY", fl, N.math("LESS_THAN", N.math("ABSOLUTE", N.math("SUBTRACT", x, 0.06)), 0.05)), N.math("GREATER_THAN", mid, 0.03))
    elif part == METAL:
        b.inputs["Metallic"].default_value = 0.6
    elif part == WOOD:
        # rest: along the blade in z, across in y; aux 1 on the sticker
        gr = N.noise(rest, 60, 3, 0.6, (1, 1, 0.03))
        tone = N.math("ADD", 0.78, N.math("MULTIPLY", gr, 0.44))
        bump = [(gr, 0.0003)]
        im = N.make("ShaderNodeTexImage", extension="CLIP", image=sticker())
        uv = N.make("ShaderNodeCombineXYZ")
        N.link(N.math("ADD", N.math("DIVIDE", y, 0.108), 0.5), uv.inputs[0])
        N.link(N.math("DIVIDE", N.math("ADD", z, 0.52), 0.30), uv.inputs[1])
        N.link(uv.outputs[0], im.inputs[0])
        mark = N.math("MULTIPLY", im.outputs["Color"], N.math("GREATER_THAN", aux, 0.5))
    base = N.make("ShaderNodeCombineColor")
    v = N.math("MULTIPLY", tone, col) if tone is not None else col
    for i in range(3):
        if hasattr(v, "links"):
            N.link(v, base.inputs[i])
        else:
            base.inputs[i].default_value = v
    N.link(base.outputs[0], b.inputs["Base Color"])
    last = None
    for h, d in bump:
        n = N.make("ShaderNodeBump")
        n.inputs["Strength"].default_value = 1.0
        n.inputs["Distance"].default_value = d
        N.link(h, n.inputs["Height"])
        if last:
            N.link(last, n.inputs["Normal"])
        last = n.outputs[0]
    if last:
        N.link(last, b.inputs["Normal"])
    if mark is not None:
        N.link(mark, out.inputs["Value"])
    return m


def _picture(name, w, h, draw):
    from PIL import Image, ImageDraw, ImageFont

    im = Image.new("L", (w, h), 0)
    draw(ImageDraw.Draw(im), im)
    a = np.asarray(im, float)[::-1] / 255
    b = bpy.data.images.new(name, w, h, float_buffer=True)
    b.colorspace_settings.name = "Non-Color"
    b.pixels.foreach_set(np.repeat(a[..., None], 4, 2).astype("f4").ravel())
    b.update()
    return b


_kept = {}


def _font(px):
    from PIL import ImageFont

    p = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
    return ImageFont.truetype(p, px) if os.path.exists(p) else ImageFont.load_default(px)


def badge():
    """Crest on the heart side; a number on the back."""

    def draw(d, im):
        S = 512
        cx, cy = int(S * 0.70), int(S * 0.22)
        d.polygon([(cx - 26, cy - 34), (cx + 26, cy - 34), (cx + 26, cy + 8), (cx, cy + 42), (cx - 26, cy + 8)], fill=255)
        for o in (-11, 0, 11):
            d.rectangle([cx + o - 2, cy - 18, cx + o + 2, cy + 18], fill=0)
        d.text((int(S * 1.5), int(S * 0.52)), "8", font=_font(290), fill=255, anchor="mm")

    if "badge" not in _kept:
        _kept["badge"] = _picture("badge", 1024, 512, draw)
    return _kept["badge"]


def sticker():
    def draw(d, im):
        d.polygon([(26, 330), (230, 390), (230, 40), (26, 110)], fill=255)
        d.rectangle([26, 236, 230, 246], fill=0)

    if "sticker" not in _kept:
        _kept["sticker"] = _picture("sticker", 256, 512, draw)
    return _kept["sticker"]


# ----------------------------------------------------------------- figures


def mesh_object(name, p, t, mats, face_mat, rest=None, aux=None, quads=True):
    me = bpy.data.meshes.new(name)
    me.from_pydata([tuple(v) for v in p], [], [tuple(int(i) for i in f) for f in t])
    for m in mats:
        me.materials.append(m)
    me.polygons.foreach_set("material_index", np.asarray(face_mat, "i4"))
    me.polygons.foreach_set("use_smooth", np.ones(len(t), bool))
    r = me.attributes.new("rest", "FLOAT_VECTOR", "POINT")
    r.data.foreach_set("vector", np.asarray(p if rest is None else rest, "f4").ravel())
    me.attributes.new("push", "FLOAT", "POINT")
    for name in ("ahead", "behind"):
        me.attributes.new(name, "FLOAT_VECTOR", "POINT")
    a = me.attributes.new("aux", "FLOAT", "POINT")
    a.data.foreach_set("value", np.asarray(np.zeros(len(p)) if aux is None else aux, "f4"))
    me.update()
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    if quads:
        bm = bmesh.new()
        bm.from_mesh(me)
        bmesh.ops.join_triangles(bm, faces=bm.faces[:], angle_face_threshold=0.7, angle_shape_threshold=0.9)
        bm.to_mesh(me)
        bm.free()
    return ob


class Figure:
    """Pieces of kit on bones, posed by moving their points."""

    def __init__(self, wear, detail=1, cloth=True, bat=False):
        self.mats = {}
        self.parts = []
        self.cloth = cloth
        self.padded = "pads" in wear
        for piece in wear:
            i = 0
            while f"{piece}/{i}/p" in KIT:
                g = lambda k: KIT[f"{piece}/{i}/{k}"]
                p = g("p")
                if piece == "body" and int(g("mat")) == SKIN and p[:, 2].max() < 1.6:
                    p = self.tuck(p, g("t"), g("w"))
                self.add(piece, i, p, g("t"), g("w"), int(g("mat")), g("aux"), detail)
                i += 1
        self.bat = make_bat(self) if bat else None

    @staticmethod
    def tuck(p, t, w):
        n = Figure.frames(p, t, np.concatenate([t[:, [0, 1]], t[:, [1, 2]]]))[:, :, 0]
        k = np.zeros(len(p))
        for s in "LR":
            a, b = AT[BONES.index("arm" + s)], AT[BONES.index("fore" + s)]
            u = (p - a) @ (b - a) / ((b - a) @ (b - a))
            k = np.where(np.sign(p[:, 1]) == (1 if s == "L" else -1), np.clip((1.06 - u) / 0.10, 0, 1), k)
        return p - n * (0.016 * k)[:, None]

    def stuff(self, m):
        if m not in self.mats:
            self.mats[m] = stuff(m)
        return self.mats[m]

    def add(self, piece, i, p, t, w, mat, aux, detail):
        mat = CAP if mat == 14 else mat  # hats take the cap's colour
        ob = mesh_object(f"{piece}{i}", p, t, [self.stuff(mat)], np.zeros(len(t), int), aux=aux)
        # neighbours, for evening out bent joints
        e = np.unique(np.sort(np.concatenate([t[:, [0, 1]], t[:, [1, 2]], t[:, [2, 0]]]), 1), axis=0)
        k = np.bincount(e.ravel(), minlength=len(p)).astype(float)
        soft = mat in (SHIRT, TROUSER, SKIN, TRIM)
        part = dict(ob=ob, p=p.astype(float), w=w.astype(float), e=e, k=np.maximum(k, 1), mat=mat, soft=soft, t=t, now=None, vel=None, aux=aux)
        n_, m_ = len(p), len(e)
        ones = np.ones(m_)
        r = np.arange(m_)
        part["mean"] = (coo_matrix((np.r_[ones, ones], (np.r_[e[:, 0], e[:, 1]], np.r_[e[:, 1], e[:, 0]])), (n_, n_)).tocsr().multiply(0.5 / part["k"][:, None]) + coo_matrix((np.full(n_, 0.5), (np.arange(n_), np.arange(n_))), (n_, n_))).tocsr()
        part["pull"] = coo_matrix((np.r_[ones, -ones], (np.r_[e[:, 0], e[:, 1]], np.r_[r, r])), (n_, m_)).tocsr().multiply(1.25 / np.sqrt(part["k"])[:, None]).tocsr()
        part["fan"] = coo_matrix((np.ones(3 * len(t)), (t.T.ravel(), np.tile(np.arange(len(t)), 3))), (n_, len(t))).tocsr()
        if soft:
            part["even"] = self.even(p.astype(float), part)
        if detail and mat not in (METAL, STRAP, PAD):
            m = ob.modifiers.new("finer", "SUBSURF")
            m.levels = m.render_levels = detail
            m.boundary_smooth = "PRESERVE_CORNERS"
        self.parts.append(part)

    @staticmethod
    def even(x, part, times=10):
        for _ in range(times):
            x = part["mean"] @ x
        return x

    @staticmethod
    def frames(x, t, e, fan=None):
        """A set of axes at each point: normal, and toward one neighbour."""
        n = np.zeros_like(x)
        fn = np.cross(x[t[:, 1]] - x[t[:, 0]], x[t[:, 2]] - x[t[:, 0]])
        if fan is not None:
            n = fan @ fn
        else:
            for i in range(3):
                np.add.at(n, t[:, i], fn)
        n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12)
        far = np.zeros(len(x), int)
        far[e[:, 0]] = e[:, 1]
        far[e[:, 1]] = e[:, 0]
        a = x[far] - x
        a -= n * (a * n).sum(1, keepdims=True)
        a /= np.maximum(np.linalg.norm(a, axis=1, keepdims=True), 1e-12)
        return np.stack([n, a, np.cross(n, a)], 2)

    def shape(self, part, bones):
        """Points of a piece for a set of bones: skinned, then evened out where
        joints bend, with its own detail put back."""
        P, W = part["p"], part["w"]
        R, T = bones
        q = np.einsum("vb,bij,vj->vi", W, R, P) + W @ T
        if not part["soft"]:
            return q
        if "own" not in part:
            F = self.frames(part["even"], part["t"], part["e"])
            part["own"] = np.einsum("vji,vj->vi", F, P - part["even"])
        s = self.even(q, part)
        return s + np.einsum("vij,vj->vi", self.frames(s, part["t"], part["e"], part["fan"]), part["own"])

    def drape(self, part, goal, dt, body_pull):
        """One step of cloth: threads hold their length, the body pulls it along
        and will not let it in, and it has weight."""
        e = part["e"]
        if part["now"] is None:
            part["now"], part["vel"] = goal.copy(), np.zeros_like(goal)
            part["len"] = np.linalg.norm(part["p"][e[:, 0]] - part["p"][e[:, 1]], axis=1) * 1.012
            return
        x, v = part["now"], part["vel"]
        n = self.frames(goal, part["t"], e, part["fan"])[:, :, 0]
        steps = max(1, int(round(dt / 0.004)))
        h = dt / steps
        g0 = part["goal"]
        slack = part["slack"]
        for s in range(steps):
            goal_ = g0 + (goal - g0) * ((s + 1) / steps)
            v = v * math.exp(-5.0 * h) + np.array([0, 0, -9.81]) * h
            y = x + v * h
            # drawn toward where the body carries it, tightly at the hems and yoke
            y += (goal_ - y) * (1 - np.exp(-part["hold"][:, None] * h))
            for _ in range(7):
                d = y[e[:, 1]] - y[e[:, 0]]
                l = np.maximum(np.linalg.norm(d, axis=1), 1e-9)
                stretch = l - part["len"]
                k = np.where(stretch > 0, 0.5, 0.16)  # cloth folds rather than shortens
                c = d / l[:, None] * (stretch * k * 0.5)[:, None]
                y += part["pull"] @ c
                off = y - goal_
                dep = (off * n).sum(1)
                # not into the body, nor further off it than the cut allows
                y += n * (np.clip(dep, -slack * 0.3, slack * 2.0) - dep)[:, None]
                tang = off - n * dep[:, None]
                tl = np.linalg.norm(tang, axis=1)
                y -= tang * np.maximum(0, 1 - slack * 1.5 / np.maximum(tl, 1e-9))[:, None]
            v = (y - x) / h
            x = y
        part["now"], part["vel"], part["goal"] = x, v, goal.copy()

    blur = None

    def pose(self, bones, dt=None, bat=None):
        for part in self.parts:
            q = self.shape(part, bones)
            if self.cloth and part["mat"] in (SHIRT, TROUSER) and len(part["p"]) > 400:
                if part["now"] is None:
                    z, a = part["p"][:, 2], part["aux"]
                    if part["mat"] == SHIRT:
                        part["slack"] = 0.010 + 0.026 * np.clip((1.50 - z) / 0.12, 0, 1) * np.clip((z - 1.05) / 0.08, 0, 1)
                        part["hold"] = 14 + 240 * np.clip((z - 1.46) / 0.06, 0, 1) + 240 * np.clip((1.09 - z) / 0.04, 0, 1)
                    else:
                        part["slack"] = 0.006 + 0.026 * np.clip((0.96 - z) / 0.12, 0, 1)
                        part["hold"] = 16 + 260 * np.clip((z - 0.96) / 0.05, 0, 1) + (90 * np.clip((0.62 - z) / 0.1, 0, 1) if self.padded else 14 * np.clip((0.5 - z) / 0.2, 0, 1))
                    part["goal"] = q.copy()
                self.drape(part, q, dt or 0.02, None)
                q = part["now"]
            part["last"] = q
        if self.bat and bat is not None:
            self.bat_now = bat

    def bat_points(self, bat):
        """The points of the bat, in the world, for one place of it."""
        if "bat_rest" not in self.__dict__:
            me = self.bat.data
            p = np.zeros(len(me.vertices) * 3, "f4")
            me.vertices.foreach_get("co", p)
            self.bat_rest = p.reshape(-1, 3).astype(float)
        o, d, n = (np.array(f3(v)) for v in bat)
        return o + self.bat_rest @ np.stack([n, np.cross(-d, n), -d])

    def show(self):
        for part in self.parts:
            me = part["ob"].data
            me.vertices.foreach_set("co", part["last"].astype("f4").ravel())
            if part["mat"] in (SHIRT, TROUSER):
                # how much shorter each thread is than it was cut
                e, x = part["e"], part["last"]
                l0 = np.linalg.norm(part["p"][e[:, 0]] - part["p"][e[:, 1]], axis=1)
                c = np.clip((l0 - np.linalg.norm(x[e[:, 0]] - x[e[:, 1]], axis=1)) / l0 * 4, 0, 1)
                v = (np.bincount(e[:, 0], c, len(x)) + np.bincount(e[:, 1], c, len(x))) / part["k"]
                v = self.even(v[:, None], part, 3)[:, 0]
                me.attributes["push"].data.foreach_set("value", np.clip(v, 0, 1).astype("f4"))
            me.update()
        if self.bat:
            o, d, n = (np.array(f3(v)) for v in self.bat_now)
            w = np.cross(n, d)
            M = np.eye(4)
            # bat mesh: x out of the face, y across, z against the blade
            M[:3, 0], M[:3, 2] = n, -d
            M[:3, 1] = np.cross(-d, n)
            M[:3, 3] = o
            import mathutils

            self.bat.matrix_world = mathutils.Matrix(M.tolist())
            self.bat.rotation_mode = "QUATERNION"
            self.bat.animation_data_clear()
            if self.blur:
                for k, (o, d, n) in ((0, self.blur[0]), (2, self.blur[1])):
                    o, d, n = (np.array(f3(v)) for v in (o, d, n))
                    M = np.eye(4)
                    M[:3, 0], M[:3, 2], M[:3, 1], M[:3, 3] = n, -d, np.cross(-d, n), o
                    self.bat.matrix_world = mathutils.Matrix(M.tolist())
                    if k == 2:  # the short way round
                        q = self.bat.rotation_quaternion
                        if q.dot(last) < 0:
                            self.bat.rotation_quaternion = -q
                    last = self.bat.rotation_quaternion.copy()
                    self.bat.keyframe_insert("location", frame=k)
                    self.bat.keyframe_insert("rotation_quaternion", frame=k)


def make_bat(fig):
    B = dict(butt=-0.06, blade=0.23, toe=0.795, half=0.054, sweet=0.625)
    H = B["half"]
    rows = [(-0.062, .004, .004, .004, 0, 1), (-0.06, .0185, .0185, .0185, 0, 1), (-0.04, .0175, .0175, .0175, 0, 1), (0.08, .0172, .0172, .0172, 0, 1), (0.2, .0165, .016, .0165, 0, 1), (0.218, .019, .0165, .018, 0, .95), (0.242, .036, .017, .016, .006, .7), (0.275, H - .003, .019, .014, .012, .5), (0.33, H, .021, .014, .018, .42), (0.42, H, .0215, .016, .022, .42), (0.505, H, .022, .018, .026, .42), (0.625, H, .022, .02, .031, .42), (0.745, H, .021, .016, .02, .42), (0.787, H - .004, .018, .012, .01, .45), (0.795, H - .014, .01, .006, .002, .5)]
    N = 28
    p, aux, mats = [], [], []
    for s, half, fr, bk, spine, rnd in rows:
        for i in range(N):
            a = i / N * 2 * math.pi
            c, k = math.cos(a), math.sin(a)
            sq = lambda v: math.copysign(abs(v) ** rnd, v)
            f = sq(k) * (fr if k > 0 else bk)
            if k < 0:
                f -= spine * (1 - abs(c)) ** 1.4
            p.append((f, sq(c) * half, -s))
            aux.append(1.0 if f > 0.004 and s > 0.25 else 0.0)
    t, fm = [], []
    for j in range(len(rows) - 1):
        for i in range(N):
            a, b, c, d = j * N + i, j * N + (i + 1) % N, (j + 1) * N + i, (j + 1) * N + (i + 1) % N
            t.append((a, c, d, b))
            fm.append(0 if rows[j + 1][0] <= 0.21 else 1)
    t.append(tuple(range(N)))
    fm.append(0)
    t.append(tuple(range((len(rows) - 1) * N, len(rows) * N))[::-1])
    fm.append(1)
    ob = mesh_object("bat", np.array(p), t, [fig.stuff(STRAP), fig.stuff(WOOD)], fm, aux=aux, quads=False)
    m = ob.modifiers.new("edge", "EDGE_SPLIT")
    m.split_angle = 0.9
    return ob


# ------------------------------------------------------------- light, camera


def light(scene, view):
    """Sun over the camera's left shoulder, always; the sky all round."""
    import mathutils

    w = bpy.data.worlds.new("sky")
    scene.world = w
    N = Nodes(w.node_tree)
    bg = N.n.get("Background")
    geo = N.make("ShaderNodeTexCoord")
    s = N.make("ShaderNodeSeparateXYZ")
    N.link(geo.outputs["Generated"], s.inputs[0])
    up = N.ramp(s.outputs[2], -0.1, 0.9)
    val = N.math("ADD", 0.55, N.math("MULTIPLY", up, 0.75))
    c = N.make("ShaderNodeCombineColor")
    c.inputs[0].default_value = 0
    half = N.math("MULTIPLY", val, 0.5)
    N.link(half, c.inputs[1])
    N.link(val, c.inputs[2])
    N.link(c.outputs[0], bg.inputs["Color"])
    yaw = math.radians(view.get("yaw", 0))  # which way the camera looks from
    sun = bpy.data.lights.new("sun", "SUN")
    sun.energy = 3.05
    sun.color = (1, 0.5, 0)
    sun.angle = math.radians(2.2)
    ob = bpy.data.objects.new("sun", sun)
    scene.collection.objects.link(ob)
    # camera stands at +x of the figure for yaw 0; its left is +y ... seen from it, -y is right
    fwd = np.array([math.cos(yaw), math.sin(yaw), 0])  # from the figure to the camera
    left = np.array([math.sin(yaw), -math.cos(yaw), 0])  # the camera's left
    d = fwd * 0.42 + left * 0.80 + np.array([0, 0, 0.86])
    ob.rotation_mode = "QUATERNION"
    ob.rotation_quaternion = mathutils.Vector(tuple(d)).to_track_quat("Z", "Y")
    # ground: gives back light and contact shade, but is not seen
    me = bpy.data.meshes.new("ground")
    me.from_pydata([(-9, -9, 0), (9, -9, 0), (9, 9, 0), (-9, 9, 0)], [], [(0, 1, 2, 3)])
    m = bpy.data.materials.new("ground")
    m.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.18, 0.18, 0.18, 1)
    m.node_tree.nodes["Principled BSDF"].inputs["Roughness"].default_value = 1
    me.materials.append(m)
    g = bpy.data.objects.new("ground", me)
    g.visible_camera = False
    scene.collection.objects.link(g)
    cam = bpy.data.cameras.new("cam")
    cam.type = "ORTHO"
    co = bpy.data.objects.new("cam", cam)
    scene.collection.objects.link(co)
    scene.camera = co
    el = math.radians(view.get("up", 7))
    W, H, ppm = view["w"], view["h"], view["ppm"]
    scene.render.resolution_x, scene.render.resolution_y = W, H
    scene.render.resolution_percentage = 100
    cam.ortho_scale = max(W, H) / ppm
    back = fwd * math.cos(el) + np.array([0, 0, math.sin(el)])
    upv = np.array([0, 0, math.cos(el)]) - fwd * math.sin(el)
    # the figure's origin on the ground sits (cx, cy) pixels from the top left
    cx, cy = view["cx"], view["cy"]
    c0 = -left * -1 * 0 + (-left) * 0  # keep numpy shape
    centre = c0 + (-left) * ((W / 2 - cx) / ppm) + upv * ((cy - H / 2) / ppm)
    scene["across"], scene["up"] = [float(v) for v in -left * ppm], [float(v) for v in upv * ppm]
    co.location = tuple(centre + back * 20)
    co.rotation_mode = "QUATERNION"
    co.rotation_quaternion = mathutils.Vector(tuple(back)).to_track_quat("Z", "Y")
    cam.clip_end = 60


def bones_of(frame):
    b = np.array(frame["bones"], float).reshape(-1, 12)
    # game frame to Blender's: permute rows and columns alike
    perm = [2, 0, 1]
    R = b[:, :9].reshape(-1, 3, 3)[:, perm][:, :, perm]
    T = b[:, 9:][:, perm]
    # bones turn about their own heads
    return R, T - np.einsum("bij,bj->bi", R, AT)


def read(path):
    import OpenEXR

    with OpenEXR.File(str(path)) as f:
        ch = {}
        for part in f.parts:
            for k, c in part.channels.items():
                ch[k] = c.pixels
    get = lambda name: next(v for k, v in ch.items() if name in k)
    return tuple(get(k).astype("f4") for k in ("Combined", "Material Index", "mark", "ahead", "behind"))


def main(job_file, out_dir, only=None):
    job = json.load(open(job_file))
    out = Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    s = reset()
    s.cycles.samples = int(os.environ.get("SAMPLES", job.get("samples", 32)))
    light(s, job["view"])
    fig = Figure(job["wear"], job.get("detail", 1), job.get("cloth", True), job.get("bat", False))
    t0, t_last, n, sim = time.time(), None, 0, 0.0
    keep = []
    # Move him first, all the way through, then draw: each picture has to know
    # the next.
    drawn = []
    for i, f in enumerate(job["frames"]):
        dt = None if t_last is None else max(1e-3, f["t"] - t_last)
        t_last = f["t"]
        t1 = time.time()
        fig.pose(bones_of(f), dt, f.get("bat"))
        sim += time.time() - t1
        if not f.get("draw", True) or (only is not None and i not in only):
            continue
        drawn.append((i, f, [p["last"].astype("f4") for p in fig.parts]))
    across, upward = np.array(s["across"]), np.array(s["up"])
    flat = lambda x: np.stack([x @ across, -(x @ upward), np.zeros(len(x))], 1)  # pixels, down the page
    for n, (i, f, shapes) in enumerate(drawn):
        for k, part in enumerate(fig.parts):
            part["last"] = shapes[k]
        near = {"ahead": n + 1, "behind": n - 1}
        for name, j in near.items():
            j = j % len(drawn) if job.get("loop") else min(max(j, 0), len(drawn) - 1)
            for k, part in enumerate(fig.parts):
                part["ob"].data.attributes[name].data.foreach_set("vector", flat(drawn[j][2][k] - shapes[k]).astype("f4").ravel())
            if fig.bat:
                fig.bat.data.attributes[name].data.foreach_set("vector", flat(fig.bat_points(drawn[j][1]["bat"]) - fig.bat_points(f["bat"])).astype("f4").ravel())
        fig.bat_now = f.get("bat")
        fig.blur = f.get("blur")
        fig.show()
        s.render.use_motion_blur = bool(fig.blur)
        s.frame_set(1)
        tmp = out / f"_{job['name']}.exr"
        s.render.filepath = str(tmp)
        bpy.ops.render.render(write_still=True)
        rgba, idx, mark, ahead, behind = read(tmp)
        a = rgba[..., 3]
        rgb = rgba[..., :3] / np.maximum(a, 1e-3)[..., None]
        idx = np.round(idx)
        gap = (idx < 1) & (a > 0.004)
        if gap.any() and (idx >= 1).any():
            from scipy.ndimage import distance_transform_edt

            j = distance_transform_edt(idx < 1, return_distances=False, return_indices=True)
            idx = np.where(gap, idx[tuple(j)], idx)
        part = np.where(a > 0.004, idx - 1, 0).clip(0, 15).astype("u1")
        alb = np.array([ALBEDO[k] for k in range(16)], "f4")[part]
        # light on a perfectly white version of the same thing; 0..2 kept
        lit = np.clip(rgb / alb[..., None] / 2, 0, 1) ** (1 / 2.2)
        img = np.concatenate([lit, a[..., None].clip(0, 1)], 2)
        keep.append((i, (img * 255 + 0.5).astype("u1"), part | (np.round(mark / np.maximum(a, 1e-3) * 15).clip(0, 15).astype("u1") << 4), np.concatenate([ahead[..., :2], behind[..., :2]], 2) / np.maximum(a, 1e-3)[..., None]))
    np.savez_compressed(out / f"{job['name']}.npz", index=np.array([k[0] for k in keep]), light=np.stack([k[1] for k in keep]), what=np.stack([k[2] for k in keep]), flow=np.stack([k[3] for k in keep]).astype("f2"))
    (out / f"_{job['name']}.exr").unlink(missing_ok=True)
    print(f"{job['name']}: {len(keep)} pictures, {time.time() - t0:.0f} s, {sim:.0f} of them cloth")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2], None if len(sys.argv) < 4 else {int(v) for v in sys.argv[3].split(",")})
