"""
build.py: makes the cricketers.

  python3 -I tools/people/build.py path/to/makehuman/data

The body, its skeleton and weights come from MakeHuman, whose assets are CC0
(public domain). Everything worn is tailored here from the shape of that body:
shirt, trousers, shoes, pads, gloves, helmet, cap and sun hat. The result is a
set of named pieces on 19 bones, in two levels of detail, written to
js/render/people-data.js. The game assembles a batsman, a bowler, a fielder, a
keeper or an umpire out of the pieces.

Frame while building: metres, x forward, y to the person's left, z up, soles at
z = 0. It is turned into the game's frame (x left, y up, z forward) on writing.
"""
import base64, json, sys
from pathlib import Path
import numpy as np

DATA = Path(sys.argv[1])
OUT = Path(__file__).resolve().parents[2] / "js/render/people-data.js"
TALL = 1.82
rng = np.random.default_rng(11)

# Material numbers, shared with js/render/people.js
SKIN, SHIRT, TROUSER, SHOE, SOLE, HAIR, EYE, TRIM, PAD, GLOVE, SHELL, METAL, CAP, STRAP, HAT, MITT = range(16)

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
    d = np.zeros(len(V))
    for name in names:
        for line in open(DATA / "targets" / f"{name}.target"):
            t = line.split()
            if len(t) == 4 and t[0].isdigit():
                d[int(t[0])] += np.linalg.norm([float(x) for x in t[1:]])
    return d / d.max()


def shape(**k):
    for name, v in k.items():
        folder, _, rest = name.partition("__")
        rest = rest.replace("_", "-")
        if rest.startswith("l-"):
            target(f"{folder}/{rest}", v)
            target(f"{folder}/r-{rest[2:]}", v)
        else:
            target(f"{folder}/{rest}", v)


# An athletic man in his twenties; the face is a blend of families, so that one
# head serves every side once its skin and hair are coloured.
for name, k in {
    "macrodetails/caucasian-male-young": 0.4,
    "macrodetails/asian-male-young": 0.3,
    "macrodetails/african-male-young": 0.3,
    "macrodetails/universal-male-young-averagemuscle-averageweight": 0.6,
    "macrodetails/universal-male-young-maxmuscle-averageweight": 0.4,
    "macrodetails/proportions/male-young-averagemuscle-averageweight-idealproportions": 0.45,
}.items():
    target(name, k)
shape(chin__chin_width_incr=0.25, chin__chin_prominent_incr=0.2, neck__neck_scale_horiz_incr=0.2, cheek__l_cheek_bones_incr=0.3, cheek__l_cheek_volume_decr=0.25)

quads = {}
for g, f in faces:
    quads.setdefault(g, []).append(f)
body_v = sorted({i for f in quads["body"] for i in f})
lo = V[body_v].min(0)[1]
unit = TALL / (V[body_v].max(0)[1] - lo)
P = np.stack([V[:, 2] * unit, V[:, 0] * unit, (V[:, 1] - lo) * unit], 1)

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
    return "neck" if n.startswith("neck") else "head"


W = np.zeros((len(P), len(BONES)))
FW = {}  # the hand's own bones, for closing the fingers
for b, list_ in weights.items():
    k = ID[owner(b)]
    for i, w in list_:
        W[i, k] += w
    if b.startswith(("finger", "metacarpal", "wrist")):
        FW[b] = {i: w for i, w in list_}
W /= np.maximum(W.sum(1, keepdims=True), 1e-9)

at = {"hips": head("spine05"), "waist": head("spine04"), "chest": head("spine02"), "neck": head("neck01"), "head": head("head"), "top": tail("head")}
for s in "LR":
    at |= {
        "collar" + s: head(f"clavicle.{s}"), "arm" + s: head(f"upperarm01.{s}"), "fore" + s: head(f"lowerarm01.{s}"), "hand" + s: head(f"wrist.{s}"),
        "palm" + s: tail(f"metacarpal2.{s}"), "thigh" + s: head(f"upperleg01.{s}"), "shin" + s: head(f"lowerleg01.{s}"), "foot" + s: head(f"foot.{s}"), "toe" + s: tail(f"toe2-1.{s}"),
    }
LONGER = 0.02
for s in "LR":
    a = at["arm" + s] = head(f"shoulder01.{s}") * 0.28 + at["arm" + s] * 0.72
    axis = at["fore" + s] - a
    size = np.linalg.norm(axis)
    axis /= size
    k = np.clip(((P - a) @ axis / size - 0.12) / 0.8, 0, 1)
    P += axis * (LONGER * k * sum(W[:, ID[b + s]] for b in ("arm", "fore", "hand")))[:, None]
    for b in ("fore", "hand", "palm"):
        at[b + s] = at[b + s] + axis * LONGER
    for n in list(skel["bones"]):
        if n.startswith(("finger", "metacarpal", "wrist")) and n.endswith("." + s):
            for e in ("head", "tail"):
                j = skel["bones"][n][e]
                if not isinstance(joint.get(j), tuple) and j not in ("done",):
                    pass
    # joints of the fingers move with the arm
    for j in {skel["bones"][n][e] for n in skel["bones"] if n.startswith(("finger", "metacarpal")) and n.endswith("." + s) for e in ("head", "tail")}:
        joint[j] = joint[j] + axis * LONGER

# ------------------------------------------------------------- mesh helpers


class Cloth:
    """A patch of triangles with its own points, bone weights and shading."""

    def __init__(self, tris, pos, w, mat=0):
        used, inv = np.unique(np.asarray(tris).ravel(), return_inverse=True)
        self.src = used
        self.t = inv.reshape(-1, 3)
        self.p = np.asarray(pos)[used].copy()
        self.w = np.asarray(w)[used].copy()
        self.mat = mat
        self.aux = np.zeros(len(used))

    def edges(self):
        return np.concatenate([self.t[:, [0, 1]], self.t[:, [1, 2]], self.t[:, [2, 0]]])

    def normals(self):
        a, b, c = (self.p[self.t[:, i]] for i in range(3))
        n = np.cross(b - a, c - a)
        out = np.zeros_like(self.p)
        for i in range(3):
            np.add.at(out, self.t[:, i], n)
        return out / np.maximum(np.linalg.norm(out, axis=1, keepdims=True), 1e-12)

    def smooth(self, times, amount=0.5, hold=None, values=None):
        x = self.p if values is None else values
        e = np.unique(np.sort(self.edges(), 1), axis=0)
        n = np.zeros(len(self.p))
        np.add.at(n, e[:, 0], 1)
        np.add.at(n, e[:, 1], 1)
        n = np.maximum(n, 1)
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
        pts, ws, ax, src = list(self.p), list(self.w), list(self.aux), list(self.src)
        new, tris = {}, []

        def cut(a, b):
            key = (min(a, b), max(a, b))
            if key not in new:
                k = f[a] / (f[a] - f[b])
                new[key] = len(pts)
                for l in (pts, ws, ax):
                    l.append(l[a] + (l[b] - l[a]) * k)
                src.append(src[a] if k < 0.5 else src[b])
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
        c = Cloth(np.array(tris), np.array(pts), np.array(ws), self.mat)
        c.aux = np.array(ax)[c.src]
        c.src = np.array(src)[c.src]
        return c

    def open_edges(self):
        e = self.edges()
        u, inv, c = np.unique(np.sort(e, 1), axis=0, return_inverse=True, return_counts=True)
        return e[c[inv.ravel()] == 1]

    def trim(self, times=6):
        """Run a cut edge smooth, along itself only."""
        o = self.open_edges()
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
        for k in ("p", "w", "aux"):
            v = getattr(self, k)
            setattr(self, k, np.concatenate([v, (v[u[:, 0]] + v[u[:, 1]]) / 2]))
        self.t = np.concatenate([np.stack(q, 1) for q in ((a, ab, ca), (ab, b, bc), (ca, bc, c), (ab, bc, ca))])
        self.src = np.arange(len(self.p))
        return self

    def hem(self, depth):
        """Turn the open edges inward, so that cloth looks to have a thickness."""
        n = self.normals()
        open_ = self.open_edges()
        ids = np.unique(open_)
        back = {i: len(self.p) + k for k, i in enumerate(ids)}
        self.p = np.concatenate([self.p, self.p[ids] - n[ids] * depth])
        self.w = np.concatenate([self.w, self.w[ids]])
        self.aux = np.concatenate([self.aux, self.aux[ids]])
        self.t = np.concatenate([self.t, [(b, a, back[a]) for a, b in open_], [(b, back[a], back[b]) for a, b in open_]])
        self.src = np.arange(len(self.p))
        return self

    def flip(self):
        self.t = self.t[:, ::-1]
        return self


def join(*cs):
    t, n = [], 0
    for c in cs:
        t.append(c.t + n)
        n += len(c.p)
    r = Cloth(np.concatenate(t), np.concatenate([c.p for c in cs]), np.concatenate([c.w for c in cs]), cs[0].mat)
    r.aux = np.concatenate([c.aux for c in cs])
    return r


def lite_of(c, keep):
    import fast_simplification

    if len(c.t) < 60:
        return c
    p, t = fast_simplification.simplify(c.p.astype(np.float32), c.t.astype(np.int32), target_reduction=1 - keep)
    d = np.stack([np.linalg.norm(c.p - q, axis=1).argmin() for q in p])
    r = Cloth(t, p, c.w[d], c.mat)
    used = np.unique(t.ravel())
    r.aux = c.aux[d][used]
    return r


def tri(qs):
    out = []
    for q in qs:
        out.append((q[0], q[1], q[2]))
        if len(q) == 4:
            out.append((q[0], q[2], q[3]))
    return np.array(out)


def norm(v):
    v = np.asarray(v, float)
    return v / max(np.linalg.norm(v), 1e-12)


step = lambda x, a, b: (lambda k: k * k * (3 - 2 * k))(np.clip((np.asarray(x, float) - a) / (b - a), 0, 1))
body = tri(quads["body"])
arms = sum(W[:, ID[b + s]] for s in "LR" for b in ("arm", "fore", "hand"))
legs = sum(W[:, ID[b + s]] for s in "LR" for b in ("thigh", "shin", "foot"))
skull = W[:, ID["head"]] + W[:, ID["neck"]]
zt = P[:, 2]
tights = tri(quads["helper-tights"])
shell = lambda mask: Cloth(tights[mask[tights].all(1)], P, W)


def ease(c, by, ups=3):
    """Let cloth out along its normals; the directions are evened out first."""
    n = c.smooth(ups, 0.6, values=c.normals())
    n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-9)
    c.p = c.p + n * (by[:, None] if np.ndim(by) else by)
    return c


def along(p, a, b):
    d = at[b] - at[a]
    return (p - at[a]) @ d / (d @ d)


def sided(p, a, b):
    return np.where(p[:, 1] > 0, along(p, a + "L", b + "L"), along(p, a + "R", b + "R"))


def limb(p, chain):
    best, run = None, 0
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


def mixed(**k):
    w = np.zeros(len(BONES))
    for b, v in k.items():
        w[ID[b]] = v
    return w


def sheet(nu, nv, at_, weigh, mat, loop_u=False, loop_v=False):
    """A patch from a formula: at_(u, v) in 0..1 gives a point."""
    U = [i / (nu if loop_u else nu - 1) for i in range(nu)]
    Vv = [j / (nv if loop_v else nv - 1) for j in range(nv)]
    p = np.array([at_(u, v) for u in U for v in Vv])
    t = []
    for i in range(nu if loop_u else nu - 1):
        for j in range(nv if loop_v else nv - 1):
            a, b = i * nv + j, ((i + 1) % nu) * nv + j
            c, d = i * nv + (j + 1) % nv, ((i + 1) % nu) * nv + (j + 1) % nv
            t += [(a, b, c), (b, d, c)]
    w = np.tile(weigh, (len(p), 1)) if np.ndim(weigh) == 1 else weigh
    return Cloth(np.array(t), p, w, mat)


def tube(path, r, sides, weigh, mat, closed=False):
    """A round bar along a list of points."""
    path = np.asarray(path, float)
    n = len(path)
    out = []
    for i in range(n):
        a = path[(i - 1) % n] if closed or i > 0 else path[i]
        b = path[(i + 1) % n] if closed or i < n - 1 else path[i]
        d = norm(b - a)
        s = norm(np.cross(d, [0.13, 0.29, 0.95] if abs(d[2]) < 0.9 else [1, 0, 0]))
        t = np.cross(d, s)
        rr = r[i] if np.ndim(r) else r
        out += [path[i] + rr * (s * np.cos(2 * np.pi * k / sides) + t * np.sin(2 * np.pi * k / sides)) for k in range(sides)]
    t = []
    for i in range(n if closed else n - 1):
        for k in range(sides):
            a, b = i * sides + k, i * sides + (k + 1) % sides
            c, d = ((i + 1) % n) * sides + k, ((i + 1) % n) * sides + (k + 1) % sides
            t += [(a, b, c), (b, d, c)]
    if not closed:
        for i, f in ((0, -1), (n - 1, 1)):
            out.append(path[i])
            o = len(out) - 1
            for k in range(sides):
                a, b = i * sides + k, i * sides + (k + 1) % sides
                t.append((o, b, a) if f < 0 else (o, a, b))
    return Cloth(np.array(t), np.array(out), np.tile(weigh, (len(out), 1)), mat)


def blob(c, axes, r, weigh, mat, nu=10, nv=7, power=1.0):
    """A rounded bar or cushion: axes are three directions, r their half sizes."""

    def f(u, v):
        a, b = 2 * np.pi * u, np.pi * (v - 0.5)
        s = lambda x: np.sign(x) * abs(x) ** power
        q = [s(np.cos(b)) * s(np.cos(a)), s(np.cos(b)) * s(np.sin(a)), s(np.sin(b))]
        return np.asarray(c) + sum(np.asarray(axes[i]) * r[i] * q[i] for i in range(3))

    return sheet(nu, nv, f, weigh, mat, loop_u=True)


# --------------------------------------------------------------- the hands
# The fingers are closed with the full hand skeleton, once loosely for bare
# hands and once round a bat handle for gloves.


def fingers(side, curl, thumb):
    """Points of the whole body with one hand's fingers bent."""
    q = P.copy()
    hand = at["hand" + side]
    palm = norm(np.cross(joint[skel["bones"][f"finger2-1.{side}"]["head"]] - hand, joint[skel["bones"][f"finger5-1.{side}"]["head"]] - hand))
    if side == "R":
        palm = -palm  # out of the palm
    # check the direction: fingertips droop toward the palm
    mid = [joint[skel["bones"][f"finger3-{i}.{side}"]["head"]] for i in (1, 2, 3)]
    if (mid[2] - mid[0] - (mid[1] - mid[0]) * 2) @ palm < 0:
        palm = -palm
    pts = {}
    for f in range(1, 6):
        A = np.eye(4)
        names = [f"finger{f}-{i}.{side}" for i in (1, 2, 3)]
        line = []
        T = []
        for i, n in enumerate(names):
            a, b = joint[skel["bones"][n]["head"]], joint[skel["bones"][n]["tail"]]
            d = norm(b - a)
            if f == 1:
                hinge = norm(np.cross(d, thumb["to"](palm, d, side)))
                ang = np.radians(thumb["bend"][i])
            else:
                hinge = norm(np.cross(d, palm))
                ang = np.radians(curl[f - 2][i])
            c, s_ = np.cos(ang), np.sin(ang)
            K = np.array([[0, -hinge[2], hinge[1]], [hinge[2], 0, -hinge[0]], [-hinge[1], hinge[0], 0]])
            R = np.eye(3) + s_ * K + (1 - c) * K @ K
            M = np.eye(4)
            M[:3, :3] = R
            M[:3, 3] = a - R @ a
            A = A @ M
            T.append(A.copy())
            line.append((A @ [*a, 1])[:3])
            if i == 2:
                line.append((A @ [*b, 1])[:3])
        pts[f] = np.array(line)
        for n, A_ in zip(names, T):
            for i, w in FW.get(n, {}).items():
                q[i] += w * ((A_ @ [*P[i], 1])[:3] - P[i])
    return q, pts, palm


loose = [(18, 24, 14), (22, 28, 16), (26, 30, 18), (30, 32, 20)]
fist = [(62, 84, 48), (66, 86, 50), (68, 86, 50), (70, 84, 48)]
across = lambda palm, d, side: palm
hand_tris = {s: body[(W[body][:, :, ID["hand" + s]] > 0.5).all(1)] for s in "LR"}
bare, grip, gripL = [], {}, {}
for s in "LR":
    q, _, _ = fingers(s, loose, {"to": across, "bend": (8, 10, 12)})
    c = Cloth(body[(W[body][:, :, ID["hand" + s]] > 0.12).all(1) & (sided(P, "fore", "hand")[body] > 0.9).all(1)], q, W, SKIN)
    bare.append(c)
    q, pts, palm = fingers(s, fist, {"to": across, "bend": (34, 30, 24)})
    grip[s] = (q, pts, palm)
    # The handle runs where the curled fingers leave room for it.
    ring = [pts[f][:4].mean(0) for f in (2, 3, 4, 5)]
    axis = norm(ring[0] - ring[3])
    at["grip" + s] = np.mean(ring, 0)
    at["gripaxis" + s] = at["grip" + s] + axis * 0.1  # toward the thumb
    at["grippalm" + s] = at["grip" + s] + palm * 0.1

# ------------------------------------------------------- clothes and shoes

# Trousers: easy, straight legs that hang from the seat and break on the shoe.
c = shell((zt < 1.14) & (arms < 0.5))
c.w = c.smooth(5, 0.5, values=c.w)
c.smooth(6, 0.5, hold=step(c.p[:, 2], 0.92, 1.02) * 0.6)
z = c.p[:, 2]
ease(c, 0.008 + 0.008 * step(z, 1.02, 0.84))
for s in "LR":
    m = (c.p[:, 1] > 0) == (s == "L")
    chain = [at["thigh" + s], at["shin" + s] + [-0.006, 0, 0], at["foot" + s] + [-0.010, 0, 0], at["foot" + s] * [1, 1, 0] + [-0.015, 0, 0]]
    q, _, r = limb(c.p, chain)
    want = np.interp(c.p[:, 2], [0, 0.1, 0.3, 0.52, 0.7, 0.88], [0.083, 0.080, 0.081, 0.088, 0.096, 0.0])
    d = c.p - q
    d[:, 2] = 0
    rr = np.maximum(np.linalg.norm(d, axis=1), 1e-6)
    want = want * (1 + 0.1 * np.abs(d[:, 0] / rr))
    low = step(c.p[:, 2], 0.2, 0.1)
    new = np.maximum(rr, want)
    new = new + (want - new) * low
    k = np.where(m & (c.p[:, 2] < 0.88), new / rr, 1)
    c.p = c.p + d * (k - 1)[:, None]
c.smooth(5, 0.5, hold=step(c.p[:, 2], 0.8, 0.97))
trousers = c.clip(np.minimum(c.p[:, 2] - 0.04 - 0.012 * np.clip((c.p[:, 0] + 0.02) / 0.1, -1, 1), 1.055 - c.p[:, 2]))
trousers.mat = TROUSER
trousers.trim()

# Shirt: a loose polo with short sleeves, tucked in and blousing over the belt.
c = shell((zt > 0.98) & (legs < 0.6))
c.w = c.smooth(9, 0.5, values=c.w)
c.smooth(5, 0.5)
armw = lambda c: c.w[:, [ID[b + s] for s in "LR" for b in ("arm", "fore", "hand")]].sum(1)
c = c.clip(np.where(armw(c) > 0.3, 0.98 - sided(c.p, "arm", "fore") - 0.0, 1.0))
a = armw(c)
sleeve = np.where(a > 0.25, sided(c.p, "arm", "fore"), -9)
z = c.p[:, 2]
full = 0.010 + 0.006 * step(a, 0.1, 0.8)
full = full * np.where(sleeve > 0, np.interp(sleeve, [0, 0.35, 0.9, 1], [1.0, 1.35, 1.9, 1.9]), 1)
full = full * np.interp(z, [1.42, 1.52, 1.6], [1, 0.45, 0.2])
full = full + 0.013 * step(z, 1.02, 1.09) * step(z, 1.24, 1.12) * (1 - step(a, 0.05, 0.3))
ease(c, full, 5)
# below the belt it goes inside the trousers
tuck = step(c.p[:, 2], 1.075, 1.045)
mid = np.array([at["waist"][0] + 0.004, 0])
c.p[:, :2] = c.p[:, :2] + (mid - c.p[:, :2]) * (0.13 * tuck)[:, None]
c.smooth(2, 0.4)
shirt = c.clip(np.minimum(1.565 - 0.42 * np.clip(c.p[:, 0] - 0.01, -0.03, 0.12) - c.p[:, 2], c.p[:, 2] - 1.03))
shirt.mat = SHIRT
shirt.trim()

# A waistband that sits over the tuck.
belt_n = 44


def band_r(ang, z, c):
    """Outline of a garment at a height, seen from above."""
    m = np.abs(c.p[:, 2] - z) < 0.03
    m &= armw(c) < 0.3
    q = c.p[m][:, :2] - mid
    t = np.arctan2(q[:, 1], q[:, 0])
    k = np.exp(-((np.angle(np.exp(1j * (t - ang))) / 0.16) ** 2))
    return (np.hypot(*q.T) * k).sum() / k.sum()


br = np.array([band_r(2 * np.pi * i / belt_n, 1.045, trousers) for i in range(belt_n)])


def belt(u, v):
    i = int(round(u * belt_n)) % belt_n
    a = 2 * np.pi * i / belt_n
    r = br[i] + 0.004 + 0.004 * np.sin(np.pi * min(1, max(0, v)))
    r -= 0.012 * step(v, 0.86, 1.0) + 0.008 * step(v, 0.1, 0.0)
    return [mid[0] + r * np.cos(a), mid[1] + r * np.sin(a), 1.032 + 0.036 * v]


waistband = sheet(belt_n, 6, belt, mixed(hips=0.75, waist=0.25), TROUSER, loop_u=True)
waistband.aux[:] = 1

# Shoes: the foot of the shell, given a welt, a heel and a rounder toe.
c = shell(zt < 0.13)
c.smooth(3, 0.5)
ease(c, 0.008)
z = c.p[:, 2]
c.p[:, 0] = np.where(c.p[:, 0] > 0.1, 0.1 + (c.p[:, 0] - 0.1) * 1.16, c.p[:, 0])
c.p[:, 2] = np.where(z < 0.03, 0.012 + np.maximum(z, 0) * 0.6, z)
shoes = c.clip(0.115 - c.p[:, 2])
shoes.mat = SHOE
soles = []
for s in "LR":
    q = shoes.p[(shoes.p[:, 1] > 0) == (s == "L")]
    low = q[q[:, 2] < 0.05]
    c0 = np.array([(low[:, 0].min() + low[:, 0].max()) / 2, (low[:, 1].min() + low[:, 1].max()) / 2])

    def edge(ang, low=low, c0=c0):
        d = np.array([np.cos(ang), np.sin(ang)])
        return ((low[:, :2] - c0) @ d).max()

    hull = np.array([edge(2 * np.pi * i / 64) for i in range(64)])
    # The outline is the envelope of its tangents.
    pts = []
    for i in range(28):
        a = 2 * np.pi * i / 28
        d = np.array([np.cos(a), np.sin(a)])
        t = min(hull[j] / max(np.cos(2 * np.pi * j / 64 - a), 0.05) for j in range(64) if np.cos(2 * np.pi * j / 64 - a) > 0.05)
        pts.append(c0 + d * (t + 0.004))
    pts = np.array(pts)

    def sole(u, v, pts=pts, c0=c0):
        i = int(round(u * 28)) % 28
        k = [0.0, 0.97, 1.0, 1.0, 0.985][int(round(v * 4))]
        z = [0, 0, 0.004, 0.022, 0.027][int(round(v * 4))]
        q = c0 + (pts[i] - c0) * k
        up = 0.005 * step(q[0], 0.16, 0.26)
        return [q[0], q[1], z + up]

    b = sheet(28, 5, sole, mixed(**{"foot" + s: 1}), SOLE, loop_u=True)
    soles.append(b)

# --------------------------------------------------------------- the arms
fore = Cloth(body[((W[:, [ID[b + s] for s in "LR" for b in ("arm", "fore", "hand")]].sum(1) > 0.6) & (sided(P, "arm", "fore") > 0.55) & (sided(P, "fore", "hand") < 1.02))[body].all(1)], P, W, SKIN)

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
        u = norm(np.cross(d, [0.3, 0.1, 1]))
        v = np.cross(d, u)
        g = np.floor(np.stack([q @ u, q @ v], 1) / cell).astype(int)
        g -= g.min(0)
        key = g[:, 0] * (g[:, 1].max() + 1) + g[:, 1]
        depth = np.full(key.max() + 1, -9.0)
        np.maximum.at(depth, key, q @ d)
        ok = (q @ d > depth[key] - 0.004).reshape(-1, n).mean(1)
        seen += (nrm @ d > 0.05) * ok
    return seen / dirs


neck = body[((skull[body] > 0.35) & (zt[body] > 1.46)).all(1)]
see = visible(P, neck)
skin = Cloth(neck[see > 0.012], P, W, SKIN)
is_lip = touched("mouth/mouth-upperlip-volume-incr", "mouth/mouth-lowerlip-volume-incr")
skin.aux = np.clip(is_lip[skin.src] * 1.3, 0, 1)
eye = {s: P[sorted({i for f in quads[f"helper-{s.lower()}-eye"] for i in f})].mean(0) for s in "LR"}
EZ, EX = eye["L"][2], eye["L"][0]
hp = skin.p[skin.p[:, 2] > EZ - 0.02]
HX, HW = (hp[:, 0].min() + hp[:, 0].max()) / 2, np.abs(hp[:, 1]).max()
HD, HT = (hp[:, 0].max() - hp[:, 0].min()) / 2, hp[:, 2].max()
print("head: eye", eye["L"].round(3), "mid x", HX.round(3), "half depth", HD.round(3), "half width", HW.round(3), "top", HT.round(3))
eyes = [Cloth(tri(quads[f"helper-{s.lower()}-eye"]), P, W, EYE) for s in "LR"]

# Short hair: the scalp raised a little above a hairline.
turn = np.degrees(np.arctan2(np.abs(skin.p[:, 1]), skin.p[:, 0] - (HX - 0.02)))
line = np.interp(turn, [0, 22, 36, 46, 54, 62, 74, 88, 104, 125, 180], [EZ + 0.066, EZ + 0.064, EZ + 0.05, EZ + 0.024, EZ - 0.012, EZ - 0.028, EZ - 0.026, EZ - 0.006, EZ - 0.012, EZ - 0.04, EZ - 0.058])
is_ear = touched("ears/l-ear-scale-incr", "ears/r-ear-scale-incr")[skin.src]
f = skin.p[:, 2] - line - 0.03 * step(is_ear, 0.12, 0.3)
hair = skin.clip(f)
hair.smooth(2, 0.5, hold=np.zeros(len(hair.p)))
hz = hair.p[:, 2]
ease(hair, 0.007 + 0.007 * step(hz, EZ + 0.04, EZ + 0.1))
hair.mat = HAIR
hair.aux[:] = 0

# The collar: a band that stands round the neck and folds over, open in front.
nape = np.array([at["neck"][0] + 0.012, 0, at["neck"][2] - 1.52])


def collar(u, v):
    a = np.radians(9 + 342 * u)
    front = np.cos(a)
    skin_ = 0.066 + 0.004 * front
    base = 1.528 - 0.036 * front
    point = np.exp(-((min(u, 1 - u) * 342 / 24) ** 2))
    if v < 0.4:
        k = v / 0.4
        r, z = skin_ + 0.004, base + 0.026 * k
    else:
        k = (v - 0.4) / 0.6
        r = skin_ + 0.007 + 0.036 * k**1.15 + 0.004 * np.sin(np.pi * min(1, k * 3)) + 0.016 * point * k
        z = base + 0.027 - (0.046 + 0.034 * point) * k + 0.004 * np.sin(np.pi * min(1, k * 3)) + 0.012 * k * (np.sin(a) ** 2)
    return nape + [r * np.cos(a), r * np.sin(a) * 1.02, z]


band = sheet(41, 9, collar, mixed(neck=0.15, chest=0.85), TRIM).flip()
d = np.linalg.norm(shirt.p[None] - band.p[:, None], axis=2)
k = np.exp(-((d / 0.03) ** 2)) + 1e-9
band.w = (k @ shirt.w) / k.sum(1, keepdims=True)
# Bands of colour on the sleeve ends are painted by the shader, from aux.
sl = np.where(armw(shirt) > 0.25, sided(shirt.p, "arm", "fore"), 0)
shirt.aux = np.clip(sl, 0, 1)

for c in (shirt, trousers, band):
    c.hem(0.008 if c is not band else 0.003)

# ---------------------------------------------------------------- the pads


def pad(s, lite=False):
    """A leg guard: six canes, three knee rolls and a thigh flap; stiff on the shin."""
    knee, ankle = at["shin" + s], at["foot" + s]
    w = mixed(**{"shin" + s: 1})
    lean = lambda z: ankle + (knee - ankle) * ((z - ankle[2]) / (knee[2] - ankle[2]))
    z0, z1 = 0.052, knee[2] + 0.17
    kn = knee[2]
    out_ = 1 if s == "L" else -1
    canes = 7

    def surf(u, v):
        """u: -1..1 across, v: height; returns the outward offset too."""
        z = z0 + (z1 - z0) * v
        ang = np.radians(104) * u
        c0 = lean(min(z, kn))
        fwd = np.interp(z, [z0, 0.12, 0.3, kn, z1], [0.028, 0.014, 0.004, 0.008, 0.034])
        rx = np.interp(z, [z0, 0.12, 0.3, kn - 0.02, kn + 0.05, z1], [0.082, 0.080, 0.090, 0.098, 0.104, 0.098])
        ry = np.interp(z, [z0, 0.12, 0.3, kn - 0.02, kn + 0.05, z1], [0.078, 0.082, 0.094, 0.103, 0.110, 0.104])
        if v > 0.86:  # rounded top
            k = (v - 0.86) / 0.14
            z -= 0.075 * k * abs(u) ** 2.2
        if v < 0.1:  # cut away over the instep
            z += 0.030 * (1 - v / 0.1) * np.exp(-((u / 0.42) ** 2))
        return np.array([c0[0] + fwd, c0[1], z]), np.array([rx * np.cos(ang), ry * np.sin(ang), 0.0])

    def bump(u, v):
        z = z0 + (z1 - z0) * v
        cane = 0.019 * np.sqrt(max(0, 1 - (((u * 0.5 + 0.5) * canes) % 1 * 2 - 1) ** 2)) ** 0.8
        lo_, hi_ = kn - 0.075, kn + 0.045
        if lo_ < z < hi_:
            k = (z - lo_) / (hi_ - lo_) * 3 % 1
            roll = 0.030 * np.sqrt(max(0, 1 - (k * 2 - 1) ** 2)) ** 0.9
            side = 1 - 0.75 * step(abs(u), 0.72, 1.0)
            return 0.006 + roll * side
        e = min(1, abs(z - lo_) / 0.012, abs(z - hi_) / 0.012)
        return 0.006 + cane * (0.4 + 0.6 * e) * (1 - 0.6 * step(abs(u), 0.85, 1.0)) * step(v, 0, 0.03) * step(v, 1.0, 0.965)

    # heights: dense over the rolls
    lo_, hi_ = (kn - 0.075 - z0) / (z1 - z0), (kn + 0.045 - z0) / (z1 - z0)
    if lite:
        vs = [0, 0.03, 0.25, 0.5, lo_, *np.linspace(lo_ + 0.02, hi_ - 0.02, 5), hi_, 0.9, 1]
        us = np.linspace(-1, 1, 15)
    else:
        vs = [0, 0.012, 0.03, 0.08, 0.16, 0.28, 0.4, 0.5, 0.58, lo_ - 0.004, *np.linspace(lo_ + 0.002, hi_ - 0.002, 13), hi_ + 0.004, 0.84, 0.88, 0.92, 0.95, 0.975, 0.99, 1]
        us = np.linspace(-1, 1, canes * 5 + 1)
    vs = sorted(set(np.round(vs, 4)))
    prof = [(u, 1) for u in us] + [(u, 0) for u in us[::-1][:: 2 if not lite else 3]]
    pts = []
    for u, outer in prof:
        for v in vs:
            c0, r = surf(u, v)
            n = norm(r)
            b = bump(u, v) if outer else 0
            taper = 0.006 * (1 - step(abs(u), 1.0, 0.9)) if outer else 0
            pts.append(c0 + r + n * (b - taper) + np.array([0, 0, 0]))
    pts = np.array(pts)
    nu, nv = len(prof), len(vs)
    t = []
    for i in range(nu):
        for j in range(nv - 1):
            a, b = i * nv + j, ((i + 1) % nu) * nv + j
            t += [(a, b, a + 1), (b, b + 1, a + 1)]
    # close the top and the bottom between the two faces
    half = len(us)
    back = prof[half:]
    for j, f in ((0, 1), (nv - 1, -1)):
        for i in range(half - 1):
            u = prof[i][0]
            k = half + int(np.argmin([abs(b[0] - u) for b in back]))
            k2 = half + int(np.argmin([abs(b[0] - prof[i + 1][0]) for b in back]))
            q = [(i * nv + j, k * nv + j, (i + 1) * nv + j), ((i + 1) * nv + j, k * nv + j, k2 * nv + j)]
            t += [x if f > 0 else x[::-1] for x in q if len(set(x)) == 3]
    c = Cloth(np.array(t), pts, np.tile(w, (len(pts), 1)), PAD)
    parts = [c]
    # an extra bolster at the instep
    c0, r = surf(0, 0.075)
    parts.append(blob(c0 + r + [0.012, 0, 0.012], ([1, 0, 0], [0, 1, 0], [0, 0, 1]), (0.018, 0.045, 0.034), w, PAD, 10 if not lite else 6, 7 if not lite else 5, 0.7))
    # straps behind the calf
    for z in (0.17, 0.29, 0.405):
        c1 = lean(z)
        path = [c1 + [0.004 + 0.092 * np.cos(a), 0.092 * np.sin(a), 0] for a in np.radians(np.linspace(88, 272, 13 if not lite else 7))]
        st = [tube([p + [0, 0, dz] for p in path], 0.0062, 5 if not lite else 4, w, STRAP) for dz in (-0.007, 0.007)]
        parts += st
    return parts


# -------------------------------------------------------------- the gloves


def glove(s, lite=False):
    """A batting glove closed on a handle, with sausage padding on the fingers."""
    q, pts, palm = grip[s]
    w = mixed(**{"hand" + s: 1})
    c = Cloth(hand_tris[s], q, W, GLOVE)
    c.smooth(2, 0.5)
    ease(c, 0.0045)
    c = lite_of(c, 0.1 if lite else 0.4)
    c.w[:] = w
    parts = [c]
    hand = at["hand" + s]
    for f in range(1, 6):
        for i in range(3):
            a, b = pts[f][i], pts[f][i + 1]
            d = norm(b - a)
            o = a + (b - a) / 2
            centre = at["grip" + s]
            off = o - centre
            off = norm(off - d * (off @ d)) if f > 1 else norm(-palm - d * (-palm @ d))
            side = np.cross(d, off)
            l = np.linalg.norm(b - a)
            fat = [0.0145, 0.0138, 0.0115][i]
            n = 1
            for m in range(n):
                k = o + d * l * ((m + 0.5) / n - 0.5)
                parts.append(blob(k + off * 0.0095, (off, side, d), (fat, 0.0122 if f > 1 else 0.0145, l / n * (0.60 if i < 2 else 0.5)), w, GLOVE, 8 if not lite else 5, 6 if not lite else 3, 0.62))
    # the back of the hand: three long cushions
    k1, k5 = pts[2][0], pts[5][0]
    fwd = norm((k1 + k5) / 2 - hand)
    for i in range(4):
        b = k1 + (k5 - k1) * (i / 3)
        a = hand + (b - hand) * 0.28
        o = (a + b) / 2 - palm * 0.019
        d = norm(b - a)
        side = np.cross(d, palm)
        parts.append(blob(o, (palm, side, d), (0.010, 0.0125, np.linalg.norm(b - a) * 0.52), w, GLOVE, 8 if not lite else 5, 5 if not lite else 3, 0.7))
    # cuff and its strap, on the wrist
    ax = norm(hand - at["fore" + s])
    s1 = norm(np.cross(ax, palm))
    s2 = np.cross(ax, s1)

    def cuff(u, v):
        a = 2 * np.pi * u
        z = -0.062 + 0.075 * v
        r = 0.043 - 0.004 * v + 0.004 * np.sin(np.pi * v)
        if v < 0.01:
            r -= 0.008
        return hand + ax * z + s1 * np.cos(a) * r * 1.08 + s2 * np.sin(a) * r * 0.86

    n = 18 if not lite else 9
    cf = sheet(n, 6 if not lite else 3, cuff, w, GLOVE, loop_u=True)
    st = sheet(n, 4 if not lite else 3, lambda u, v: hand + ax * (-0.044 + 0.026 * v) + (s1 * np.cos(2 * np.pi * u) * 1.08 + s2 * np.sin(2 * np.pi * u) * 0.86) * (0.0475 + 0.002 * np.sin(np.pi * v)), w, GLOVE, loop_u=True)
    st.aux[:] = 1  # team colour
    for x in (cf, st):
        # make sure they face outward
        n0 = x.normals()
        if ((x.p - hand - ((x.p - hand) @ ax)[:, None] * ax) * n0).sum() < 0:
            x.flip()
    return parts + [cf, st]


def mitt(s, lite=False):
    """A wicket-keeping glove: webbed, long in the cuff."""
    q, pts, palm = fingers(s, [(24, 26, 14)] * 4, {"to": across, "bend": (6, 8, 10)})
    w = mixed(**{"hand" + s: 1})
    c = Cloth(hand_tris[s], q, W, MITT)
    c.smooth(4, 0.5)
    ease(c, 0.0115, 4)
    c = lite_of(c, 0.12 if lite else 0.4)
    c.w[:] = w
    hand = at["hand" + s]
    ax = norm(hand - at["fore" + s])
    s1 = norm(np.cross(ax, palm))
    s2 = np.cross(ax, s1)
    cf = sheet(16 if not lite else 8, 4, lambda u, v: hand + ax * (-0.11 + 0.13 * v) + (s1 * np.cos(2 * np.pi * u) * 1.1 + s2 * np.sin(2 * np.pi * u) * 0.9) * (0.064 - 0.014 * v), w, MITT, loop_u=True)
    n0 = cf.normals()
    if ((cf.p - hand - ((cf.p - hand) @ ax)[:, None] * ax) * n0).sum() < 0:
        cf.flip()
    cf.aux[:] = 1
    # web between thumb and first finger
    a, b, o = pts[1][3], pts[2][2], (pts[1][0] + pts[2][0]) / 2
    web = blob((a + b + o) / 3, (norm(a - o), norm(b - o), palm), (0.034, 0.04, 0.008), w, MITT, 10, 5)
    web.aux[:] = 1
    return [c, cf, web]


# -------------------------------------------------------- helmet, cap, hat
HEAD = mixed(head=1)
O = np.array([HX - 0.004, 0, EZ + 0.022])  # middle of the skull


def crown(rx, ry, rz, rim, power=2.25):
    """A dome over the head: rim(a) is how low it comes at each heading."""

    def f(u, v):
        a = 2 * np.pi * u
        low = rim(a)
        t = v * np.pi / 2
        # v: 0 at the crown, 1 at the level of the middle; then straight down
        full = 1.0
        z_top = rz
        k = v * (1 + max(0, -low) / 0.12) if low < 0 else v
        if k <= 1:
            t = k * np.pi / 2
            cz, cr = np.cos(t) ** (2 / power), np.sin(t) ** (2 / power)
            z = z_top * cz
            if low > 0:
                z = max(z, low)
        else:
            cr, z = 1 - 0.05 * (k - 1) ** 2, low * (k - 1) / (max(0, -low) / 0.12)
        return O + [rx * cr * np.cos(a), ry * cr * np.sin(a), z]

    return f


def helmet(lite=False):
    parts = []
    rx, ry, rz = HD + 0.026, HW + 0.012, HT - O[2] + 0.022
    ry = max(ry, 0.098)

    def rim(a):
        t = abs(np.degrees(np.angle(np.exp(1j * a))))
        return np.interp(t, [0, 40, 58, 74, 100, 118, 140, 180], [0.026, 0.024, 0.0, -0.058, -0.074, -0.05, -0.045, -0.055])

    # dome down to the rim, by columns
    n, m = (40, 14) if not lite else (18, 7)

    def f(u, v):
        a = 2 * np.pi * u
        low = rim(a)
        z = rz + (low - rz) * v**1.35
        k = np.clip(z / rz, 0, 1)
        cr = (1 - k**2.3) ** (1 / 2.3) if z > 0 else 1 - 0.035 * (z / 0.07) ** 2
        # a raised rim
        cr += 0.022 * step(v, 0.93, 0.965)
        return O + [rx * cr * np.cos(a), ry * cr * np.sin(a), z]

    c = sheet(n, m, f, HEAD, SHELL, loop_u=True)
    c.hem(0.010)
    parts.append(c)
    # peak
    def peak(u, v):
        a = np.radians(-62 + 124 * u)
        edge = np.cos(np.radians(-62 + 124 * u) * 1.32)
        reach = 0.058 * max(edge, 0) ** 0.7
        top = v < 0.5
        k = v * 2 if top else 2 - v * 2
        thick = 0.0035 if top else -0.0035
        thick *= 1 - k**6
        r = 0.995 + 0
        return O + [(rx * r + reach * k) * np.cos(a), (ry * r + reach * k * 0.6) * np.sin(a), rim(0) + 0.006 - 0.020 * k * k + thick - 0.012 * (abs(a) / 1.08) ** 2]

    parts.append(sheet(21 if not lite else 9, 9 if not lite else 5, peak, HEAD, SHELL))
    parts.append(blob(O + [0, 0, rz], ([1, 0, 0], [0, 1, 0], [0, 0, 1]), (0.009, 0.009, 0.005), HEAD, SHELL, 8, 5))
    # the grille: bars from ear to ear, standing off the face
    r0 = 0.0034 if not lite else 0.0042
    sides = 6 if not lite else 3

    def bar(z, out, back=78, n=19 if not lite else 9, droop=0.0):
        a = np.radians(np.linspace(-back, back, n))
        return [O + [(rx - 0.004 + out * np.cos(t * 0.95) ** 0.6 if np.cos(t * 0.95) > 0 else rx) * np.cos(t), (ry + 0.004 + out * 0.32 * abs(np.cos(t))) * np.sin(t), z - droop * np.cos(t)] for t in a]

    rows = [(-0.010, 0.040), (-0.038, 0.046), (-0.064, 0.046), (-0.090, 0.040), (-0.114, 0.028)]
    for z, out in rows:
        parts.append(tube(bar(z + 0.012, out, 84 if z > -0.1 else 66, droop=0.012), r0, sides, HEAD, METAL))
    for deg in (-46, -16, 16, 46):
        t = np.radians(deg)
        line = []
        for z, out in rows:
            line.append(O + [(rx - 0.004 + out * np.cos(t * 0.95) ** 0.6) * np.cos(t), (ry + 0.004 + out * 0.32 * np.cos(t)) * np.sin(t), z + 0.012 - 0.012 * np.cos(t)])
        parts.append(tube(line, r0 * 0.9, sides, HEAD, METAL))
    # side rails that carry the grille, ear pieces and a chin strap
    for sg in (1, -1):
        rail = [O + [rx * 0.34, sg * (ry + 0.006), 0.012], O + [rx * 0.2, sg * (ry + 0.007), -0.03], O + [rx * 0.18, sg * (ry + 0.006), -0.075], O + [rx * 0.42, sg * (ry - 0.004), -0.104]]
        parts.append(tube(rail, 0.0042, sides, HEAD, METAL))
        parts.append(blob(O + [rx * 0.27, sg * (ry + 0.006), 0.012], ([1, 0, 0], [0, 1, 0], [0, 0, 1]), (0.014, 0.005, 0.009), HEAD, METAL, 8, 5, 0.6))
        if not lite:
            chin = [O + [0.02, sg * 0.082, -0.05], O + [0.045, sg * 0.071, -0.095], O + [0.07, sg * 0.036, -0.124], O + [0.074, 0, -0.130]]
            parts.append(tube(chin, 0.0045, 5, HEAD, STRAP))
    return parts


def dome(rx, ry, rz, low, n, m, mat, tilt=0.0):
    def f(u, v):
        a = 2 * np.pi * u
        z = rz + (low - rz) * v**1.3
        k = np.clip(z / rz, 0, 1)
        cr = (1 - k**2.4) ** (1 / 2.4) if z > 0 else 1.0
        return O + [rx * cr * np.cos(a), ry * cr * np.sin(a), z - tilt * np.cos(a) * v]

    return sheet(n, m, f, HEAD, mat, loop_u=True)


def cap(lite=False):
    rx, ry, rz = HD + 0.014, max(HW - 0.006, 0.084), HT - O[2] + 0.022
    parts = [dome(rx, ry, rz, 0.026, 28 if not lite else 12, 9 if not lite else 5, CAP, -0.004).hem(0.006)]

    def peak(u, v):
        a = np.radians(-58 + 116 * u)
        reach = 0.074 * max(np.cos(a * 1.55), 0) ** 0.75
        k = v * 2 if v < 0.5 else 2 - v * 2
        thick = (0.002 if v < 0.5 else -0.002) * (1 - k**6)
        return O + [(rx + reach * k) * np.cos(a) - 0.002, (ry + reach * k * 0.35) * np.sin(a), 0.030 - 0.022 * k**1.5 * max(np.cos(a * 1.55), 0) + thick - 0.004 * a * a]

    parts.append(sheet(17 if not lite else 7, 7 if not lite else 5, peak, HEAD, CAP))
    parts[-1].aux[:] = 1
    if not lite:
        parts.append(blob(O + [0, 0, rz], ([1, 0, 0], [0, 1, 0], [0, 0, 1]), (0.007, 0.007, 0.004), HEAD, CAP, 8, 5))
    return parts


def sunhat(lite=False):
    rx, ry, rz = HD + 0.016, max(HW - 0.004, 0.086), HT - O[2] + 0.028

    def f(u, v):
        a = 2 * np.pi * u
        if v < 0.55:
            k = v / 0.55
            z = rz + (0.03 - rz) * k**1.4
            q = np.clip(z / rz, 0, 1)
            cr = (1 - q**3.4) ** (1 / 3.4)
            return O + [rx * cr * np.cos(a), ry * cr * np.sin(a), z]
        k = (v - 0.55) / 0.45
        top = k < 0.52
        k = k / 0.5 if top else (1 - k) / 0.48
        k = np.clip(k, 0, 1)
        r = 0.075 * k
        dz = 0.03 - 0.026 * k**1.3 + 0.007 * np.cos(2 * a) * k - (0 if top else 0.003)
        return O + [(rx + r) * np.cos(a), (ry + r) * np.sin(a), dz]

    return [sheet(32 if not lite else 14, 19 if not lite else 9, f, HEAD, HAT, loop_u=True)]


# ------------------------------------------------------------- the pieces
for c in (*soles,):
    n0 = c.normals()
    if ((c.p - c.p.mean(0)) * n0).sum() < 0:
        c.flip()


def outward(c):
    """Closed bits made by formula: turn them to face out."""
    n0 = c.normals()
    if ((c.p - c.p.mean(0)) * n0).sum() < 0:
        c.flip()
    return c


pieces = {
    "body": ([shirt, band, trousers, waistband, shoes, *soles, fore, skin, *eyes], [0.42, 0.4, 0.4, 0.4, 0.4, 0.5, 0.5, 0.4, 0.3, 0.12, 0.12]),
    "hair": ([hair], [0.35]),
    "hands": ([lite_of(c, 0.5) for c in bare], [0.3, 0.3]),
}
out_pieces = {}
for name, (cs, keep) in pieces.items():
    out_pieces[name] = cs
    out_pieces[name + "_lo"] = [lite_of(c, k) for c, k in zip(cs, keep)]
for name, make in {"pads": lambda l: pad("L", l) + pad("R", l), "gloves": lambda l: glove("L", l) + glove("R", l), "mitts": lambda l: mitt("L", l) + mitt("R", l), "helmet": helmet, "cap": cap, "hat": sunhat}.items():
    for l in (False, True):
        cs = make(l)
        out_pieces[name + ("_lo" if l else "")] = [outward(c) if c.mat not in (GLOVE, MITT) or len(c.p) < 80 else c for c in cs]


# ------------------------------------------------ how open to the sky it is
def sky(targets, cover, cell=0.012, dirs=70):
    """For each point, how much of the hemisphere round its normal is open."""
    q = []
    for c in cover:
        a, b, d = (c.p[c.t[:, i]] for i in range(3))
        k = np.array([(i, j) for i in range(5) for j in range(5 - i)]) / 4
        q.append((a[:, None] * (1 - k.sum(1))[None, :, None] + b[:, None] * k[None, :, :1] + d[:, None] * k[None, :, 1:]).reshape(-1, 3))
    q = np.concatenate(q)
    res = [np.zeros(len(c.p)) for c in targets]
    tot = [np.zeros(len(c.p)) for c in targets]
    ns = [c.normals() for c in targets]
    for i in range(dirs):
        z = 1 - (i + 0.5) * 1.75 / dirs
        r, h = np.sqrt(max(0, 1 - z * z)), i * 2.39996
        d = np.array([r * np.cos(h), r * np.sin(h), z])
        u = norm(np.cross(d, [0.3, 0.1, 1]))
        v = np.cross(d, u)
        g = np.floor(np.stack([q @ u, q @ v], 1) / cell).astype(int)
        lo_ = g.min(0) - 2
        g -= lo_
        W_ = g[:, 1].max() + 4
        key = g[:, 0] * W_ + g[:, 1]
        depth = np.full(key.max() + W_ * 4, -9.0)
        np.maximum.at(depth, key, q @ d)
        for c, n, o, t in zip(targets, ns, res, tot):
            f = n @ d
            m = f > 0.02
            pp = c.p[m] + n[m] * 0.006
            gg = np.clip(np.floor(np.stack([pp @ u, pp @ v], 1) / cell).astype(int) - lo_, 0, None)
            kk = np.clip(gg[:, 0] * W_ + gg[:, 1], 0, len(depth) - 1)
            w = f[m] * (1.15 + z)
            o[m] += w * (pp @ d > depth[kk] - 0.02)
            t[m] += w
    return [np.clip(o / np.maximum(t, 1e-6), 0, 1) for o, t in zip(res, tot)]


pack = lambda a, t: base64.b64encode(np.ascontiguousarray(a, t).tobytes()).decode()
UNIT = 1 / 16000
flat = lambda p: np.stack([p[:, 1], p[:, 2], p[:, 0]], 1)  # to x left, y up, z forward
meta = {}
base_cover = pieces["body"][0]
for name, cs in out_pieces.items():
    cover = list(base_cover) + (cs if not name.startswith("body") else [])
    shade = sky(cs, cover)
    P_, W_ = np.concatenate([c.p for c in cs]), np.concatenate([c.w for c in cs])
    mat = np.concatenate([np.full(len(c.p), c.mat) for c in cs])
    aux = np.concatenate([c.aux for c in cs])
    ao = np.concatenate(shade)
    T_, n = [], 0
    for c in cs:
        T_.append(c.t + n)
        n += len(c.p)
    T_ = np.concatenate(T_)
    # frame change keeps handedness: (x, y, z) -> (y, z, x) is a rotation
    top4 = np.argsort(-W_, 1)[:, :4]
    w4 = np.take_along_axis(W_, top4, 1)
    w4 = np.round(w4 / w4.sum(1, keepdims=True) * 255).astype(int)
    w4[:, 0] += 255 - w4.sum(1)
    N = np.concatenate([c.normals() for c in cs])
    meta[name] = {
        "count": len(P_),
        "p": pack(np.round(flat(P_) / UNIT), "<i2"),
        "n": pack(np.round(flat(N) * 127), "i1"),
        "joints": pack(top4, "u1"),
        "weights": pack(w4, "u1"),
        "paint": pack(np.stack([np.round(ao * 255), mat, np.round(np.clip(aux, 0, 1) * 255)], 1), "u1"),
        "index": pack(T_, "<u2"),
    }
    print(f"{name:12s} {len(P_):6d} points {len(T_):6d} triangles")
turned = {k: [round(float(v[1]), 4), round(float(v[2]), 4), round(float(v[0]), 4)] for k, v in at.items()}
out = {"unit": UNIT, "bones": BONES, "at": turned, "eye": [round(float(eye["L"][i]), 4) for i in (1, 2, 0)], "pieces": meta}
note = "/** The cricketers: mesh, bones and weights, written by tools/people/build.py.\n *  Body: MakeHuman, released as CC0 (see people.LICENSE.txt). The kit is made\n *  for this game. */\n"
OUT.write_text(note + "export default " + json.dumps(out, separators=(",", ":")).replace('","', '",\n"') + ";\n")
print(OUT.stat().st_size // 1024, "KB")
