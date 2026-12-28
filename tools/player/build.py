"""
build.py: makes the player seen at the table.

  python3 tools/player/build.py path/to/makehuman/data

The body, its skeleton and weights come from MakeHuman, whose assets are CC0
(public domain). Everything they wear is tailored here from the shape of the
body: shirt, waistcoat, bow tie, trousers, shoes and a head of hair. The result
is one small mesh on 19 bones, written to js/render/player-data.js.

Model frame: metres, x forward, y to the person's left, z up, feet at z = 0.
"""
import base64, json, sys
from pathlib import Path
import numpy as np

DATA = Path(sys.argv[1])
OUT = Path(__file__).resolve().parents[2] / "js/render/player-data.js"
TALL = 1.79
FACE = dict(
    mouth__mouth_angles_up=0.45, mouth__mouth_scale_horiz_incr=0.35, mouth__mouth_upperlip_volume_incr=0.35, mouth__mouth_lowerlip_volume_incr=0.3, mouth__mouth_laugh_lines_in=0.4,
    eyebrows__eyebrows_trans_down=0.2, eyebrows__eyebrows_angle_down=0.3, face__eye_left_opened_up=-0.12,
    cheek__l_cheek_bones_incr=0.35, cheek__l_cheek_inner_decr=0.35, cheek__l_cheek_volume_decr=0.2,
    chin__chin_width_incr=0.3, chin__chin_prominent_incr=0.25, chin__chin_bones_incr=0.3,
    nose__nose_width2_incr=0.25, nose__nose_hump_incr=0.2, nose__nose_scale_vert_decr=0.15,
    head__head_scale_depth_decr=0.1, head__head_oval=0.3, neck__neck_scale_horiz_incr=0.3, neck__neck_scale_vert_decr=0.35,
)
rng = np.random.default_rng(7)

# ---------------------------------------------------------------- the body

V, faces, group = [], [], None
for line in open(DATA / "3dobjs/base.obj"):
    if line.startswith("v "):
        V.append([float(t) for t in line.split()[1:4]])
    elif line.startswith("g "):
        group = line.split()[1]
    elif line.startswith("f "):
        faces.append((group, [int(t.split("/")[0]) - 1 for t in line.split()[1:]]))
V = np.array(V)


def target(name, k=1.0):
    for line in open(DATA / "targets" / f"{name}.target"):
        t = line.split()
        if len(t) == 4 and t[0].isdigit():
            V[int(t[0])] += k * np.array([float(x) for x in t[1:]])


def touched(*names):
    """How much each point is moved by some targets, 0..1: finds ears and lips."""
    d = np.zeros(len(V))
    for name in names:
        for line in open(DATA / "targets" / f"{name}.target"):
            t = line.split()
            if len(t) == 4 and t[0].isdigit():
                d[int(t[0])] += np.linalg.norm([float(x) for x in t[1:]])
    return d / d.max()


def shape(**k):
    """Both sides at once where a target has a left and a right."""
    for name, v in k.items():
        folder, _, rest = name.partition("__")
        rest = rest.replace("_", "-")
        if folder == "face":
            for r in ([rest] if "left" not in rest else [rest, rest.replace("left", "right")]):
                target(f"expression/units/caucasian/{r}", v)
        elif rest.startswith("l-"):
            target(f"{folder}/{rest}", v)
            target(f"{folder}/r-{rest[2:]}", v)
        else:
            target(f"{folder}/{rest}", v)


# A slim man of about thirty-five.
BASE = {
    "macrodetails/caucasian-male-young": 0.75, "macrodetails/caucasian-male-old": 0.25,
    "macrodetails/universal-male-young-averagemuscle-averageweight": 0.85, "macrodetails/universal-male-old-averagemuscle-averageweight": 0.15,
    "macrodetails/proportions/male-young-averagemuscle-averageweight-idealproportions": 0.35,
}
TRIM = dict(
    torso__torso_scale_horiz_decr=0.3, torso__torso_vshape_decr=0.35, torso__torso_muscle_pectoral_decr=0.4, torso__torso_muscle_dorsi_decr=0.5,
    armslegs__l_upperarm_muscle_decr=0.7, armslegs__l_upperarm_shoulder_muscle_decr=0.8, armslegs__l_lowerarm_muscle_decr=0.35,
)


def person(macro, *more):
    """The model's points for one person."""
    global V
    V = RAW.copy()
    for name, k in macro.items():
        target(name, k)
    for d in more:
        shape(**d)
    return V


# The others at the table, as changes to him: an older, heavier man; a younger,
# narrower one; one with an Asian and African family; one from West Africa.
OTHERS = {
    "club": (
        BASE | {"macrodetails/caucasian-male-young": 0.1, "macrodetails/caucasian-male-old": 0.9, "macrodetails/universal-male-young-averagemuscle-averageweight": 0.62, "macrodetails/universal-male-old-averagemuscle-maxweight": 0.23},
        dict(head__head_fat_incr=0.45, neck__neck_double_incr=0.5, nose__nose_scale_horiz_incr=0.4, nose__nose_volume_incr=0.4, chin__chin_width_incr=-0.3, mouth__mouth_angles_up=-0.35, head__head_age_incr=0.5, ears__l_ear_scale_incr=0.3, face__eye_left_opened_up=-0.25),
    ),
    "league": (
        BASE | {"macrodetails/caucasian-male-young": 1.0, "macrodetails/caucasian-male-old": 0.0},
        dict(head__head_oval=0.35, chin__chin_width_decr=0.5, chin__chin_height_incr=0.25, nose__nose_point_up=0.45, nose__nose_width2_incr=-0.4, nose__nose_hump_incr=-0.2, cheek__l_cheek_volume_decr=0.3, mouth__mouth_scale_horiz_incr=-0.3, eyebrows__eyebrows_angle_down=-0.4),
    ),
    "pro": (
        BASE | {"macrodetails/caucasian-male-young": 0.3, "macrodetails/caucasian-male-old": 0.0, "macrodetails/asian-male-young": 0.4, "macrodetails/african-male-young": 0.3},
        dict(head__head_round=0.2, chin__chin_prominent_incr=0.2, mouth__mouth_lowerlip_volume_incr=0.2),
    ),
    "deep": (
        BASE | {"macrodetails/caucasian-male-young": 0.15, "macrodetails/caucasian-male-old": 0.1, "macrodetails/african-male-young": 0.75},
        dict(mouth__mouth_upperlip_volume_incr=0.2),
    ),
}
# Three young players, drawn a little larger than life: big dark eyes under
# strong brows, a clean jaw, a long neck and an athlete's back.
YOUNG = {
    "macrodetails/caucasian-male-young": 1.0,
    "macrodetails/universal-male-young-averagemuscle-averageweight": 0.72, "macrodetails/universal-male-young-maxmuscle-averageweight": 0.28,
    "macrodetails/proportions/male-young-averagemuscle-averageweight-idealproportions": 0.8,
}
FIT = dict(torso__torso_scale_horiz_decr=0.4, torso__torso_scale_depth_decr=0.15, torso__torso_vshape_incr=0.2, armslegs__l_upperarm_muscle_decr=0.85, armslegs__l_upperarm_shoulder_muscle_decr=0.85, armslegs__l_lowerarm_muscle_decr=0.5)
HERO = dict(
    eyes__l_eye_scale_incr=1.0, eyes__l_eye_height1_incr=0.1, eyes__l_eye_height2_incr=0.2, eyes__l_eye_height3_incr=0.05, eyes__l_eye_bag_decr=1.0, eyes__l_eye_bag_in=0.6, eyes__l_eye_corner2_up=0.35, eyes__l_eye_eyefold_up=0.3,
    nose__nose_hump_decr=0.35, nose__nose_width1_decr=0.35, nose__nose_width2_decr=0.5, nose__nose_width3_decr=0.55, nose__nose_volume_decr=0.5, nose__nose_point_up=0.3, nose__nose_nostrils_width_decr=0.5, nose__nose_scale_vert_decr=0.35, nose__nose_scale_depth_decr=0.2, nose__nose_trans_up=0.1,
    mouth__mouth_trans_up=0.2, mouth__mouth_lowerlip_volume_incr=0.35, mouth__mouth_upperlip_volume_incr=0.15, mouth__mouth_laugh_lines_in=1.0, mouth__mouth_angles_down=0.1, mouth__mouth_scale_horiz_decr=0.15,
    cheek__l_cheek_bones_incr=0.4, cheek__l_cheek_volume_decr=0.1,
    chin__chin_width_incr=0.45, chin__chin_bones_incr=0.8, chin__chin_prominent_incr=0.4, chin__chin_cleft_decr=0.4,
    head__head_age_decr=0.2, head__head_scale_vert_incr=0.12, head__head_scale_horiz_incr=0.3, head__head_scale_depth_incr=0.2, neck__neck_scale_horiz_incr=0.25, neck__neck_scale_depth_incr=0.1, ears__l_ear_scale_incr=0.2,
)
HEROES = {
    "jet": dict(head__head_round=0.15, chin__chin_width_incr=0.15),
    "reid": dict(head__head_rectangular=0.3, chin__chin_height_incr=0.25, nose__nose_scale_vert_incr=0.2, cheek__l_cheek_volume_decr=0.2),
    "cass": dict(eyes__l_eye_height2_incr=-0.2, eyes__l_eye_scale_incr=-0.15, chin__chin_height_incr=0.2, mouth__mouth_lowerlip_volume_incr=0.25, mouth__mouth_upperlip_volume_incr=0.25, cheek__l_cheek_bones_incr=0.25, head__head_oval=0.3),
}
RAW = V.copy()
bodies = {k: person(m, TRIM, FACE, d) for k, (m, d) in OTHERS.items()}
bodies |= {k: person(YOUNG, FIT, HERO, d) for k, d in HEROES.items()}
person(BASE, TRIM, FACE)

quads = {}
for g, f in faces:
    quads.setdefault(g, []).append(f)
body_v = sorted({i for f in quads["body"] for i in f})
lo = V[body_v].min(0)[1]
unit = TALL / (V[body_v].max(0)[1] - lo)
place = lambda v: np.stack([v[:, 2] * unit, v[:, 0] * unit, (v[:, 1] - lo) * unit], 1)
P = place(V)
# How far each of the others is from him, point by point.
drift = {k: place(v) - P for k, v in bodies.items()}

skel = json.load(open(DATA / "rigs/default.mhskel"))
weights = json.load(open(DATA / "rigs/default_weights.mhw"))["weights"]
joint = {k: P[v].mean(0) for k, v in skel["joints"].items()}
head = lambda b: joint[skel["bones"][b]["head"]]
tail = lambda b: joint[skel["bones"][b]["tail"]]

BONES = ["hips", "waist", "chest", "neck", "head"] + [f"{b}{s}" for s in "LR" for b in ("collar", "arm", "fore", "hand", "thigh", "shin", "foot")]
ID = {b: i for i, b in enumerate(BONES)}


def owner(name):
    side = name[-1] if name[-2:] in (".L", ".R") else ""
    n = name[:-2] if side else name
    for start, b in (("clavicle", "collar"), ("shoulder", "collar"), ("upperarm", "arm"), ("lowerarm", "fore"), ("wrist", "hand"), ("metacarpal", "hand"), ("finger", "hand"), ("upperleg", "thigh"), ("lowerleg", "shin"), ("foot", "foot"), ("toe", "foot")):
        if n.startswith(start):
            return b + side
    if n in ("root", "pelvis", "spine05"):
        return "hips"
    if n in ("spine04", "spine03"):
        return "waist"
    if n in ("spine02", "spine01", "breast"):
        return "chest"
    if n.startswith("neck"):
        return "neck"
    return "head"


W = np.zeros((len(P), len(BONES)))
for b, list_ in weights.items():
    k = ID[owner(b)]
    for i, w in list_:
        W[i, k] += w
W /= np.maximum(W.sum(1, keepdims=True), 1e-9)

at = {
    "hips": head("spine05"), "waist": head("spine04"), "chest": head("spine02"), "neck": head("neck01"), "head": head("head"), "top": tail("head"),
}
for s in "LR":
    at |= {
        "collar" + s: head(f"clavicle.{s}"), "arm" + s: head(f"upperarm01.{s}"), "fore" + s: head(f"lowerarm01.{s}"), "hand" + s: head(f"wrist.{s}"),
        "palm" + s: tail(f"metacarpal2.{s}"), "thigh" + s: head(f"upperleg01.{s}"), "shin" + s: head(f"lowerleg01.{s}"), "foot" + s: head(f"foot.{s}"), "toe" + s: tail(f"toe2-1.{s}"),
    }

# The shoulder turns inside the muscle, not at its edge; and a real upper arm is
# longer than the model's.
LONGER = 0.024
for s in "LR":
    a = at["arm" + s] = head(f"shoulder01.{s}") * 0.28 + at["arm" + s] * 0.72
    axis = at["fore" + s] - a
    size = np.linalg.norm(axis)
    axis /= size
    k = np.clip(((P - a) @ axis / size - 0.12) / 0.8, 0, 1)
    P += axis * (LONGER * k * sum(W[:, ID[b + s]] for b in ("arm", "fore", "hand")))[:, None]
    for b in ("fore", "hand", "palm"):
        at[b + s] = at[b + s] + axis * LONGER
print("upper arm", np.linalg.norm(at["foreL"] - at["armL"]).round(3), "forearm", np.linalg.norm(at["handL"] - at["foreL"]).round(3), "shoulders", (2 * at["armL"][1]).round(3))

# ------------------------------------------------------------- mesh helpers


class Cloth:
    """A patch of triangles with its own points, bone weights and shading."""

    def __init__(self, tris, pos, w):
        used, inv = np.unique(np.asarray(tris).ravel(), return_inverse=True)
        self.src = used
        self.t = inv.reshape(-1, 3)
        self.p = pos[used].copy()
        self.w = w[used].copy()
        self.mat = 0
        self.tone = np.ones(len(used))
        self.aux = None

    def edges(self):
        e = np.concatenate([self.t[:, [0, 1]], self.t[:, [1, 2]], self.t[:, [2, 0]]])
        return e

    def rim(self):
        """Points on an open edge."""
        e = np.sort(self.edges(), 1)
        u, c = np.unique(e, axis=0, return_counts=True)
        m = np.zeros(len(self.p), bool)
        m[u[c == 1].ravel()] = True
        return m

    def normals(self):
        a, b, c = (self.p[self.t[:, i]] for i in range(3))
        n = np.cross(b - a, c - a)
        out = np.zeros_like(self.p)
        for i in range(3):
            np.add.at(out, self.t[:, i], n)
        return out / np.maximum(np.linalg.norm(out, axis=1, keepdims=True), 1e-12)

    def smooth(self, times, amount=0.5, hold=None, values=None):
        """Even out the points (or any values on them) with their neighbours."""
        x = self.p if values is None else values
        e = np.unique(np.sort(self.edges(), 1), axis=0)
        n = np.zeros(len(self.p))
        np.add.at(n, e[:, 0], 1)
        np.add.at(n, e[:, 1], 1)
        k = np.full(len(self.p), amount) if hold is None else amount * (1 - hold)
        for _ in range(times):
            s = np.zeros_like(x)
            np.add.at(s, e[:, 0], x[e[:, 1]])
            np.add.at(s, e[:, 1], x[e[:, 0]])
            m = s / (n[:, None] if x.ndim > 1 else n)
            x = x + (m - x) * (k[:, None] if x.ndim > 1 else k)
        if values is None:
            self.p = x
            return self
        return x

    def clip(self, f):
        """Keep the part where f > 0, cut cleanly along f = 0."""
        f = np.where(np.abs(f) < 1e-6, 1e-6, f)
        pts, ws, tn, src = list(self.p), list(self.w), list(self.tone), list(self.src)
        new, tris = {}, []

        def cut(a, b):
            key = (min(a, b), max(a, b))
            if key not in new:
                k = f[a] / (f[a] - f[b])
                new[key] = len(pts)
                for l in (pts, ws, tn):
                    l.append(l[a] + (l[b] - l[a]) * k)
                src.append(-1)
            return new[key]

        for t in self.t:
            on = [f[i] > 0 for i in t]
            n = sum(on)
            if n == 3:
                tris.append(tuple(t))
            elif n == 1:
                i = on.index(True)
                a, b, c = t[i], t[(i + 1) % 3], t[(i + 2) % 3]
                tris.append((a, cut(a, b), cut(a, c)))
            elif n == 2:
                i = on.index(False)
                a, b, c = t[i], t[(i + 1) % 3], t[(i + 2) % 3]
                ab, ac = cut(a, b), cut(a, c)
                tris += [(ab, b, c), (ab, c, ac)]
        c = Cloth(np.array(tris), np.array(pts), np.array(ws))
        c.tone = np.array(tn)[c.src]
        c.mat = self.mat
        return c

    def trim(self, times=6):
        """Run a cut edge smooth, along itself only."""
        e = self.edges()
        u, inv, c = np.unique(np.sort(e, 1), axis=0, return_inverse=True, return_counts=True)
        o = e[c[inv.ravel()] == 1]
        for _ in range(times):
            s, r, n = np.zeros_like(self.p), np.zeros_like(self.w), np.zeros(len(self.p))
            for a, b in ((0, 1), (1, 0)):
                np.add.at(s, o[:, a], self.p[o[:, b]])
                np.add.at(n, o[:, a], 1)
                np.add.at(r, o[:, a], self.w[o[:, b]])
            m = n == 2
            self.p[m] += (s[m] / 2 - self.p[m]) * 0.5
            self.w[m] += (r[m] / 2 - self.w[m]) * 0.5
        return self

    def split(self):
        """Each triangle into four."""
        e = np.sort(self.edges(), 1)
        u, inv = np.unique(e, axis=0, return_inverse=True)
        inv = inv.ravel()
        n, m = len(self.p), len(self.t)
        ab, bc, ca = (n + inv[i * m : (i + 1) * m] for i in range(3))
        a, b, c = self.t.T
        for k in ("p", "w", "tone"):
            v = getattr(self, k)
            setattr(self, k, np.concatenate([v, (v[u[:, 0]] + v[u[:, 1]]) / 2]))
        self.t = np.concatenate([np.stack(q, 1) for q in ((a, ab, ca), (ab, b, bc), (ca, bc, c), (ab, bc, ca))])
        self.src = np.arange(len(self.p))
        return self

    def hem(self, depth):
        """Turn the open edges inward, so that cloth looks to have a thickness."""
        n = self.normals()
        e = self.edges()
        s = np.sort(e, 1)
        u, inv, c = np.unique(s, axis=0, return_inverse=True, return_counts=True)
        open_ = e[c[inv.ravel()] == 1]
        ids = np.unique(open_)
        back = {i: len(self.p) + k for k, i in enumerate(ids)}
        self.p = np.concatenate([self.p, self.p[ids] - n[ids] * depth])
        self.w = np.concatenate([self.w, self.w[ids]])
        self.tone = np.concatenate([self.tone, self.tone[ids] * 0.45])
        self.t = np.concatenate([self.t, [(b, a, back[a]) for a, b in open_], [(b, back[a], back[b]) for a, b in open_]])
        self.src = np.arange(len(self.p))
        return self


def tri(qs):
    out = []
    for q in qs:
        out.append((q[0], q[1], q[2]))
        if len(q) == 4:
            out.append((q[0], q[2], q[3]))
    return np.array(out)


step = lambda x, a, b: (lambda k: k * k * (3 - 2 * k))(np.clip((x - a) / (b - a), 0, 1))
grid = rng.random((3, 32, 32, 32))


def noise(p, size, which=0):
    """Smooth 3D noise, -1..1."""
    q = p / size
    i = np.floor(q).astype(int)
    f = q - i
    f = f * f * (3 - 2 * f)
    g = grid[which]
    out = 0
    for dx in (0, 1):
        for dy in (0, 1):
            for dz in (0, 1):
                k = np.prod(np.where([dx, dy, dz], f, 1 - f), axis=1)
                out = out + k * g[(i[:, 0] + dx) % 32, (i[:, 1] + dy) % 32, (i[:, 2] + dz) % 32]
    return out * 2 - 1


body = tri(quads["body"])
arms = sum(W[:, ID[b + s]] for s in "LR" for b in ("arm", "fore", "hand"))
hands = sum(W[:, ID["hand" + s]] for s in "LR")
legs = sum(W[:, ID[b + s]] for s in "LR" for b in ("thigh", "shin", "foot"))
skull = W[:, ID["head"]] + W[:, ID["neck"]]


def along(p, a, b):
    d = at[b] - at[a]
    return (p - at[a]) @ d / (d @ d)


def sided(p, a, b):
    return np.where(p[:, 1] > 0, along(p, a + "L", b + "L"), along(p, a + "R", b + "R"))


def keep(mask):
    """Triangles of the body with every corner in the mask."""
    return body[mask[body].all(1)]


parts = []
WAIST = at["waist"][2] + 0.0
NECK = at["neck"][2]

# ------------------------------------------------------- clothes and shoes
# The suit is cut from one smooth shell that follows the body from neck to sole.

SKIN, COTTON, SATIN, WOOL, LEATHER, EYE, TIE = range(7)
tights = tri(quads["helper-tights"])


def ring(p):
    """How far round the trunk a point is: 0 at the front, pi at the back."""
    return np.arctan2(p[:, 1], p[:, 0] - at["chest"][0] - 0.01)


def shell(mask, times=2):
    c = Cloth(tights[mask[tights].all(1)], P, W)
    return c


def ease(c, by, ups=3):
    """Let cloth out along its normals; the amount is evened out first."""
    n = c.normals()
    n = c.smooth(ups, 0.6, values=n)
    n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-9)
    c.p = c.p + n * (by[:, None] if np.ndim(by) else by)
    return c


def limb(p, chain):
    """Nearest point on a chain of bones, how far along it, and distance off."""
    best = None
    run = 0
    for a, b in zip(chain[:-1], chain[1:]):
        d = b - a
        l = np.linalg.norm(d)
        k = np.clip((p - a) @ d / l**2, 0, 1)
        q = a + d * k[:, None]
        r = np.linalg.norm(p - q, axis=1)
        s = run + k * l
        if best is None:
            best = [q, s, r]
        else:
            m = r < best[2]
            best = [np.where(m[:, None], q, best[0]), np.where(m, s, best[1]), np.where(m, r, best[2])]
        run += l
    return best


zt = P[:, 2]

# Trousers: straight legs that hang from the seat and break on the shoe.
c = shell((zt < 1.12) & (arms < 0.5))
c.smooth(6, 0.5, hold=step(c.p[:, 2], 0.9, 1.0) * 0.6)
z = c.p[:, 2]
ease(c, 0.007 + 0.006 * step(z, 1.0, 0.8))
z = c.p[:, 2]
for s in "LR":
    m = (c.p[:, 1] > 0) == (s == "L")
    chain = [at["thigh" + s] * [1, 1, 1] + [0, 0, 0.0], at["shin" + s] + [-0.008, 0, 0], at["foot" + s] + [-0.012, 0, 0], at["foot" + s] * [1, 1, 0] + [-0.02, 0, 0]]
    q, along_, r = limb(c.p, chain)
    want = np.interp(c.p[:, 2], [0, 0.1, 0.3, 0.52, 0.7, 0.86], [0.082, 0.079, 0.078, 0.082, 0.088, 0.0])
    # Below the calf there is only cloth: a round tube, longer from front to back.
    d = c.p - q
    d[:, 2] = 0
    rr = np.maximum(np.linalg.norm(d, axis=1), 1e-6)
    u = d / rr[:, None]
    want = want * (1 + 0.12 * np.abs(u[:, 0]))
    low = step(c.p[:, 2], 0.2, 0.1)
    new = np.maximum(rr, want)
    new = new + (want - new) * low
    k = np.where(m & (c.p[:, 2] < 0.86), new / rr, 1)
    c.p = c.p + d * (k - 1)[:, None]
c.smooth(5, 0.5, hold=step(c.p[:, 2], 0.8, 0.95))
trousers = c.clip(c.p[:, 2] - 0.035 - 0.012 * np.clip((c.p[:, 0] + 0.02) / 0.1, -1, 1))
trousers.mat = WOOL

# Shirt: trunk and sleeves, fuller in the arm, gathered into a cuff.
c = shell((zt > 0.95) & (legs < 0.6) | (zt > 1.0))
c.w = c.smooth(6, 0.5, values=c.w)
a = c.w[:, [ID[b + s] for s in "LR" for b in ("arm", "fore", "hand")]].sum(1)
c.smooth(4, 0.5)
wrist = sided(c.p, "fore", "hand")
c = c.clip(np.where(a > 0.3, 1.0 - wrist, 1.0))
a = c.w[:, [ID[b + s] for s in "LR" for b in ("arm", "fore", "hand")]].sum(1)
wrist = np.where(a > 0.3, sided(c.p, "fore", "hand"), -9)
full = 0.005 + 0.004 * step(a, 0.1, 0.8)
full = full * np.where(wrist > 0, np.interp(wrist, [0, 0.6, 0.72, 0.78, 0.8, 1], [1, 1.1, 1.15, 0.8, 0.35, 0.35]), 1)
full = full * np.interp(c.p[:, 2], [1.40, 1.5, 1.6], [1, 0.4, 0.2])
ease(c, full)
shirt = c.clip(1.552 - 0.42 * np.clip(c.p[:, 0] - 0.01, -0.03, 0.12) - c.p[:, 2])
shirt.mat = COTTON

# Waistcoat: a deep V in front, cut away round the arms, two points at the hem.
c = shell((zt > 0.9) & (arms < 0.95))
c.w = c.smooth(6, 0.5, values=c.w)
c.smooth(8, 0.5)
ease(c, 0.017 + 0.007 * step(c.p[:, 2], 1.12, 1.0) + 0.004 * step(c.p[:, 2], 1.36, 1.46))
p = c.p
front = step(p[:, 0], -0.01, 0.04)
y = np.abs(p[:, 1])
f = y - front * np.interp(p[:, 2], [1.2, 1.43, 1.5], [0.0, 0.08, 0.096])  # the V
f = np.minimum(f + (1 - front), np.maximum(np.minimum(np.hypot(p[:, 0] - 0.01, y) - 0.086, 1.545 - p[:, 2]), 1.45 - p[:, 2]))  # back of the neck
hole = np.hypot((p[:, 2] - 1.39) / 0.128, (p[:, 0] + 0.005) / 0.1) - 1
f = np.minimum(f, np.maximum(hole * 0.1, 0.128 - y))
f = np.minimum(f, np.maximum(0.168 - y, 1.3 - p[:, 2]))
hem = 0.985 - 0.035 * front * np.exp(-(((y - 0.05) / 0.035) ** 2))
f = np.minimum(f, p[:, 2] - hem)
vest = c.clip(f)
vest.mat = SATIN

# Shoes: the foot of the shell, given a sole, a heel and a rounder toe.
c = shell(zt < 0.12)
c.smooth(3, 0.5)
ease(c, 0.007)
z = c.p[:, 2]
c.p[:, 2] = np.where(z < 0.02, np.maximum(z * 0.3, -0.004) + 0.003, z)
c.p[:, 0] = np.where(c.p[:, 0] > 0.1, 0.1 + (c.p[:, 0] - 0.1) * 1.14, c.p[:, 0])
shoes = c.clip(0.105 - c.p[:, 2])
shoes.mat = LEATHER


# What the waistcoat hides of the shirt and the trousers is not needed.
def under(c, cover, near=0.045, deep=0.03):
    rim = cover.p[cover.rim()]
    n = cover.normals()
    d = np.linalg.norm(c.p[:, None] - cover.p[None], axis=2)
    i = d.argmin(1)
    hid = (d.min(1) < deep) & (((cover.p[i] - c.p) * n[i]).sum(1) > 0.002)
    edge = np.linalg.norm(c.p[:, None] - rim[None], axis=2).min(1)
    hid &= edge > near
    r = Cloth(c.t[~hid[c.t].all(1)], c.p, c.w)
    r.mat = c.mat
    return r


for c in (trousers, shirt, vest):
    c.trim()
shirt = under(shirt.clip(shirt.p[:, 2] - 1.05), vest, 0.055)
trousers = under(trousers, vest)
for c in (trousers, shirt, vest):
    c.hem(0.006)

# ---------------------------------------------------------------- the head


def visible(p, t, cell=0.003, dirs=90):
    """Which triangles can be seen from outside: drops the inside of the mouth."""
    a, b, c = (p[t[:, i]] for i in range(3))
    k = np.array([(i, j) for i in range(12) for j in range(12 - i)]) / 11 * 0.98 + 0.006
    n = len(k)
    q = (a[:, None] * (1 - k.sum(1))[None, :, None] + b[:, None] * k[None, :, :1] + c[:, None] * k[None, :, 1:]).reshape(-1, 3)
    nrm = np.cross(b - a, c - a)
    nrm /= np.maximum(np.linalg.norm(nrm, axis=1, keepdims=True), 1e-12)
    seen = np.zeros(len(t))
    for i in range(dirs):
        z = 1 - (i + 0.5) * 1.6 / dirs
        r, h = np.sqrt(1 - z * z), i * 2.39996
        d = np.array([r * np.cos(h), r * np.sin(h), z])
        u = np.cross(d, [0.3, 0.1, 1])
        u /= np.linalg.norm(u)
        v = np.cross(d, u)
        g = np.floor(np.stack([q @ u, q @ v], 1) / cell).astype(int)
        g -= g.min(0)
        key = g[:, 0] * (g[:, 1].max() + 1) + g[:, 1]
        depth = np.full(key.max() + 1, -9.0)
        np.maximum.at(depth, key, q @ d)
        ok = (q @ d > depth[key] - 0.004).reshape(-1, n).mean(1)
        seen += (nrm @ d > 0.05) * ok
    return seen / dirs


neck = body[((skull[body] > 0.35) & (zt[body] > 1.44)).all(1)]
see = visible(P, neck)
c = Cloth(neck[see > 0.012], P, W)
light = np.zeros(len(c.p))
count = np.zeros(len(c.p))
for i in range(3):
    np.add.at(light, c.t[:, i], see[see > 0.012])
    np.add.at(count, c.t[:, i], 1)
light = np.clip(light / count / 0.3, 0, 1)
eye = {s: P[sorted({i for f in quads[f"helper-{s.lower()}-eye"] for i in f})].mean(0) for s in "LR"}
print("head", len(c.p), len(c.t), "eyes", eye["L"].round(4), c.p.min(0).round(3), c.p.max(0).round(3))
head_ = c

# Where hair grows. The scalp takes its colour from this; the hair itself grows
# out of a finer patch of it, in js/render/hair.js, which also does the cut.
turn = np.degrees(np.arctan2(np.abs(c.p[:, 1]), c.p[:, 0] - 0.03))
line = np.interp(turn, [0, 22, 38, 48, 56, 62, 70, 80, 100, 112, 128, 180], [1.747, 1.75, 1.746, 1.73, 1.704, 1.67, 1.658, 1.668, 1.668, 1.652, 1.624, 1.604])
is_ear = touched("ears/l-ear-scale-incr", "ears/r-ear-scale-incr")
is_lip = touched("mouth/mouth-upperlip-volume-incr", "mouth/mouth-lowerlip-volume-incr")
ear = step(is_ear[c.src], 0.3, 0.55) * step(np.abs(c.p[:, 1]), 0.0765, 0.081) * step(c.p[:, 2], 1.708, 1.694)
# Nothing sprouts out of the ears themselves, but hair grows right up to them.
hair = np.clip((c.p[:, 2] - line) / 0.02, -0.5, 1) * (1 - ear) - 0.5 * ear
hair = c.smooth(1, 0.5, values=hair)
n = c.normals()
n = c.smooth(4, 0.6, values=n)
n /= np.linalg.norm(n, axis=1, keepdims=True)
scalp = Cloth(c.t[(hair[c.t] > -0.3).all(1)], c.p, c.w)
scalp.root = c.src[scalp.src]  # which points of the body these are
scalp.w = scalp.w
grow = np.stack([hair[scalp.src], *n[scalp.src].T], 1)
scalp.tone = np.concatenate([grow, np.eye(len(scalp.p))], 1)  # carried through the split
scalp.split()
grow, mixing = scalp.tone[:, :4], scalp.tone[:, 4:]
grow[:, 1:] /= np.linalg.norm(grow[:, 1:], axis=1, keepdims=True)
print("scalp", len(scalp.p), len(scalp.t))
c.p = c.p + n * (0.0012 * np.clip(hair, 0, 1))[:, None]
c.tone = 0.45 + 0.55 * light
c.aux = hair
c.lips = is_lip[c.src]
c.mat = SKIN


def sheet(nu, nv, at_, weigh, closed=False):
    """A patch from a formula: at_(u, v) in 0..1 gives a point."""
    p = np.array([at_(i / (nu - 1), j / (nv - 1)) for i in range(nu) for j in range(nv)])
    t = []
    for i in range(nu - 1):
        for j in range(nv - 1):
            o = i * nv + j
            t += [(o, o + nv, o + 1), (o + nv, o + nv + 1, o + 1)]
    c = Cloth(np.array(t), p, np.tile(weigh, (len(p), 1)))
    return c


def mixed(**k):
    w = np.zeros(len(BONES))
    for b, v in k.items():
        w[ID[b]] = v
    return w


# The collar: a band that stands round the neck and folds over, with two points.
nape = np.array([0.03, 0, 0])


def collar(u, v):
    a = np.radians(5 + 350 * u)
    front = np.cos(a)
    skin = 0.062 + 0.004 * front
    base = 1.518 - 0.026 * front
    point = np.exp(-((min(u, 1 - u) * 350 / 30) ** 2))
    if v < 0.45:
        k = v / 0.45
        r, z = skin + 0.004, base + 0.033 * k
    else:
        k = (v - 0.45) / 0.55
        r = skin + 0.008 + 0.012 * k + 0.004 * np.sin(np.pi * min(1, k * 3))
        z = base + 0.034 - (0.036 + 0.03 * point) * k + 0.003 * np.sin(np.pi * min(1, k * 4))
        r += 0.012 * point * k
    return nape + [r * np.cos(a), r * np.sin(a) * 0.98, z]


band = sheet(41, 10, collar, mixed(neck=0.2, chest=0.8))
band.mat = COTTON
knot = nape + [0.088, 0, 1.484]


def lobe(side):
    def f(u, v):
        a = 2 * np.pi * v
        y = 0.004 + 0.056 * u
        h = 0.008 + 0.019 * np.sin(min(1, u * 1.25) * np.pi / 2) ** 1.5
        d = 0.0065 * (1 - 0.35 * u) * (1 if 0.02 < u < 0.98 else 0.3)
        pinch = 0.0025 * np.exp(-((u / 0.35) ** 2)) * np.cos(3 * a)
        return knot + [np.cos(a) * d + pinch - 0.12 * u * u * 0.1, side * y, np.sin(a) * h - 0.002 * u]

    return f


tie = []
for side in (1, -1):
    c = sheet(9, 13, lobe(side), mixed(neck=0.1, chest=0.9))
    if side < 0:
        c.t = c.t[:, ::-1]
    tie.append(c)
c = sheet(7, 11, lambda u, v: knot + [0.0095 * np.sin(np.pi * u) * np.cos(2 * np.pi * v), 0.0085 * np.sin(np.pi * u) ** 0.5 * np.sin(2 * np.pi * v), 0.022 * (u - 0.5)], mixed(neck=0.1, chest=0.9))
tie.append(c)
for c in tie:
    c.mat = TIE
parts = [trousers, shirt, vest, shoes, head_, band, *tie]
for s in "LR":
    e = Cloth(tri(quads[f"helper-{s.lower()}-eye"]), P, W)
    e.mat = EYE
    parts.append(e)

# Collar and tie move with the shirt beneath them.
for c in (band, *tie):
    d = np.linalg.norm(shirt.p[None] - (c.p.mean(0)[None] if c is not band else c.p)[:, None], axis=2)
    k = np.exp(-((d / 0.03) ** 2)) + 1e-9
    w = (k @ shirt.w) / k.sum(1, keepdims=True)
    c.w = np.tile(w, (len(c.p), 1)) if c is not band else w

# ------------------------------------------------------------------ writing

pack = lambda a, t: base64.b64encode(np.ascontiguousarray(a, t).tobytes()).decode()
P_ = np.concatenate([c.p for c in parts])
W_ = np.concatenate([c.w for c in parts])
tone = np.concatenate([c.tone for c in parts])
aux = np.concatenate([np.zeros(len(c.p)) if c.aux is None else c.aux for c in parts])
mat = np.concatenate([np.full(len(c.p), c.mat) for c in parts])
# How far each point may be evened out when a joint bends. Layers of clothing
# must move together, so the waistcoat and the shirt around it stay as they are.
d = np.linalg.norm(shirt.p[:, None] - vest.p[None], axis=2).min(1)
free = np.concatenate([step(d, 0.02, 0.1) if c is shirt else np.full(len(c.p), 0.0 if c is vest or c is band or c.mat in (EYE, TIE) else 1.0) for c in parts])
# Skin takes all of it, so there the same number can carry the lips instead.
free = np.concatenate([1.0 - np.clip(c.lips * 1.3, 0, 1) if c is head_ else free[sum(len(q.p) for q in parts[:i]) :][: len(c.p)] for i, c in enumerate(parts)])
T_, n = [], 0
for c in parts:
    T_.append(c.t + n)
    n += len(c.p)
T_ = np.concatenate(T_)
top4 = np.argsort(-W_, 1)[:, :4]
w4 = np.take_along_axis(W_, top4, 1)
w4 = np.round(w4 / w4.sum(1, keepdims=True) * 255).astype(int)
w4[:, 0] += 255 - w4.sum(1)
UNIT = 1 / 16000


def follow(c, d):
    """How a piece of clothing moves when the body under it changes."""
    if c is head_:
        return d[c.src]
    if c.mat == EYE:
        return d[c.src]
    near = NEAR
    if c.mat == TIE:  # stiff
        k = np.linalg.norm(P0[near] - c.p.mean(0), axis=1).argsort()[:12]
        return np.tile(d[near[k]].mean(0), (len(c.p), 1))
    out = np.zeros_like(c.p)
    for i in range(0, len(c.p), 512):
        q = np.linalg.norm(c.p[i : i + 512, None] - P0[near][None], axis=2)
        k = np.argpartition(q, 6, 1)[:, :6]
        w = 1 / (np.take_along_axis(q, k, 1) + 0.004) ** 2
        out[i : i + 512] = (d[near[k]] * w[..., None]).sum(1) / w.sum(1, keepdims=True)
    return c.smooth(3, 0.5, values=out) if len(c.t) else out


NEAR = np.unique(tights)
P0 = P
others = {}
for name, d in drift.items():
    m = np.concatenate([follow(c, d) for c in parts])
    # Hands are not part of this mesh, and the bones stay where they are.
    m *= 1 - np.clip(W_[:, [ID["handL"], ID["handR"]]].sum(1) * 2, 0, 1)[:, None]
    size = np.abs(m).max() / 127
    print(name, "up to", (np.abs(m).max() * 100).round(1), "cm")
    h = mixing @ d[scalp.root]
    fine = np.abs(h).max() / 127
    others[name] = {"unit": float(size), "d": pack(np.round(m / size), "i1"), "hairUnit": float(fine), "hair": pack(np.round(h / fine), "i1")}
out = {
    "unit": UNIT,
    "count": len(P_),
    "bones": BONES,
    "at": {k: [round(float(x), 4) for x in v] for k, v in at.items()},
    "eye": [round(float(x), 4) for x in eye["L"]],
    "p": pack(np.round(P_ / UNIT), "<i2"),
    "joints": pack(top4, "u1"),
    "weights": pack(w4, "u1"),
    "paint": pack(np.stack([np.round(tone * 255), mat, np.round(np.clip(aux, 0, 1) * 255), np.round(free * 255)], 1), "u1"),
    "index": pack(T_, "<u2"),
    "scalp": {
        "p": pack(np.round(scalp.p / UNIT), "<i2"),
        "grow": pack(np.round(np.clip(grow, -1, 1) * 127), "i1"),  # how far inside the hairline, and which way is out
        "head": pack(np.round(np.clip(scalp.w[:, ID["head"]], 0, 1) * 255), "u1"),  # the rest hangs on the neck
        "index": pack(scalp.t, "<u2"),
    },
    "others": others,
}
note = "/** The people in the game: mesh, bones and weights, written by\n *  tools/player/build.py. Body: MakeHuman, released as CC0 (see\n *  js/render/player.LICENSE.txt). The clothes are made for this game. */\n"
OUT.write_text(note + "export default " + json.dumps(out, separators=(",", ":")).replace('","', '",\n"') + ";\n")
print(len(P_), "points", len(T_), "triangles", OUT.stat().st_size // 1024, "KB")
