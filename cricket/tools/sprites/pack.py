"""
pack.py: cuts the drawn pictures out and lays them on sheets.

  python tools/sprites/pack.py <drawn folder> <jobs folder>

Writes img/players/<sheet>.webp (light: red sun, blue sky, alpha), a half-size
<sheet>-id.webp (what each pixel is), a small <sheet>-go.webp (where it goes: in
red and green, the way to the next picture above, from the one before below), and
js/render/sprites-data.js.
"""
import json, os, sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
import numpy as np
from PIL import Image
from scipy.ndimage import distance_transform_edt, uniform_filter

SRC, JOBS = Path(sys.argv[1]), Path(sys.argv[2])
ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "img/players"
OUT.mkdir(parents=True, exist_ok=True)
notes = json.load(open(JOBS / "notes.json"))
# the small figures share one sheet; everything else has its own
SHARED = {"m_set": lambda n: n in ("m_ready", "m_crouch"), "end": lambda n: n.startswith("n_") or n == "u_back", "far": lambda n: n.startswith("f_"), "run": lambda n: n.startswith("r_"), "keep": lambda n: n.startswith("k_"), "ump": lambda n: n.startswith("u_"), "calm": lambda n: n in ("b_tap", "b_lift", "b_ready", "b_front", "b_back")}
sheets, data = {}, {}


def bats(job):
    """Where the handle's end and the toe of the bat are in each picture, metres
    across and up from the feet."""
    if not job.get("bat"):
        return None
    yaw, el = np.radians(job["view"].get("yaw", 0)), np.radians(job["view"].get("up", 7))
    ahead = np.array([np.cos(yaw), np.sin(yaw), 0])
    right = np.array([-np.sin(yaw), np.cos(yaw), 0])
    up = np.array([0, 0, np.cos(el)]) - ahead * np.sin(el)
    out = []
    for f in job["frames"]:
        if f.get("draw", True):
            o, d = (np.array([v[2], v[0], v[1]]) for v in f["bat"][:2])
            out.append([round(float(p @ a), 3) for p in (o - 0.06 * d, o + 0.795 * d) for a in (right, up)])
    return out


METHOD = int(os.environ.get("METHOD", "6"))  # less is quicker, for trying things out
GRID = 8  # pixels of a sheet to one of its motion
for name in notes:
    if not (SRC / f"{name}.npz").exists():
        print("missing", name)
        continue
    sheets.setdefault(next((k for k, f in SHARED.items() if f(name)), name), []).append(name)

total = 0
HANDLE, WOOD = 13, 14


def tidy(what, bat, view):
    """Where a swinging bat is a blur, bat and leg are mixed point by point. Give
    each place to whichever there is more of."""
    part, mark = what & 15, (what >> 4).astype("f4")
    h, w = part.shape
    yy, xx = np.mgrid[0:h, 0:w]
    x, y = (xx - view["cx"]) / view["ppm"], (view["cy"] - yy) / view["ppm"]
    ax, ay, bx, by = bat
    l2 = max((bx - ax) ** 2 + (by - ay) ** 2, 1e-4)
    k = np.clip(((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / l2, 0, 1)
    near = np.hypot(x - ax - k * (bx - ax), y - ay - k * (by - ay)) < 0.09 + 0.14 * k
    n = 9
    much = {p: uniform_filter(((part == p) & near).astype("f4"), n) for p in (HANDLE, WOOD)}
    new = np.where(much[HANDLE] > much[WOOD], HANDLE, WOOD)
    is_bat = near & (much[HANDLE] + much[WOOD] > 0.42)
    was = np.isin(part, (HANDLE, WOOD)) & near
    if not was.any():
        return what
    out = what.copy()
    rest = distance_transform_edt(was | (what == 0) & near, return_distances=False, return_indices=True)
    out = np.where(was & ~is_bat, what[tuple(rest)], out)
    shade = uniform_filter(np.where((part == WOOD) & near, mark, 0), 5) / np.maximum(uniform_filter(((part == WOOD) & near).astype("f4"), 5), 1e-3)
    ink = np.where(new == WOOD, np.round(np.clip(shade, 0, 15)), 0).astype("u1")
    return np.where(is_bat, new.astype("u1") | (ink << 4), out).astype("u1")


def lay(sheet, names):
    """Cut out the pictures of one sheet, lay them down and write it."""
    data = {}
    cells = []
    for name in names:
        d = np.load(SRC / f"{name}.npz")
        job = json.load(open(JOBS / f"{name}.json"))
        view = job["view"]
        flow = d["flow"].astype("f4") if "flow" in d else np.zeros((*d["what"].shape, 4), "f4")
        # how far anything goes from one picture to the next; coded by its root,
        # so that small movements stay fine
        most = max(1.0, float(np.abs(flow[d["light"][..., 3] > 128]).max()))
        held = bats(job)
        for i, (l, w, g) in enumerate(zip(d["light"], d["what"], flow)):
            if held:
                w = tidy(w, held[i], view)
            a = l[..., 3] > 6
            ys, xs = np.where(a.any(1))[0], np.where(a.any(0))[0]
            # even edges, so that the half-size sheet lines up
            x0, y0 = xs[0] // 2 * 2, ys[0] // 2 * 2
            x1, y1 = min(l.shape[1], (xs[-1] + 2) // 2 * 2), min(l.shape[0], (ys[-1] + 2) // 2 * 2)
            j = distance_transform_edt(l[..., 3] < 128, return_distances=False, return_indices=True)
            g = g[tuple(j)][y0:y1, x0:x1]
            yy = np.minimum(np.arange(0, y1 - y0, GRID) + GRID // 2, y1 - y0 - 1)
            xx = np.minimum(np.arange(0, x1 - x0, GRID) + GRID // 2, x1 - x0 - 1)
            g = np.clip(g[yy][:, xx] / most, -1, 1)
            code = (128 + 2 * np.round(63 * np.sign(g) * np.sqrt(np.abs(g)))).astype("u1")
            cells.append((name, i, l[y0:y1, x0:x1], w[y0:y1, x0:x1], view["cx"] - x0, view["cy"] - y0, code))
        data[name] = {"sheet": sheet, "ppm": view["ppm"], "most": round(most, 1), **notes[name], **({"bat": held} if held else {}), "f": [None] * len(d["light"])}
    # shelves, tallest first
    order = sorted(range(len(cells)), key=lambda i: -cells[i][2].shape[0])
    room = lambda n: (n + 4 + GRID - 1) // GRID * GRID  # corners sit on the grid of the motion
    area = sum(room(c[2].shape[0]) * room(c[2].shape[1]) for c in cells)
    W = min(4096, max(max(room(c[2].shape[1]) for c in cells), room(int(np.sqrt(area) * 1.05))))
    x = y = row = 0
    at = {}
    for i in order:
        h, w = cells[i][2].shape[:2]
        if x + room(w) > W:
            x, y, row = 0, y + row, 0
        at[i] = (x, y)
        x += room(w)
        row = max(row, room(h))
    H = y + row
    light = np.zeros((H, W, 4), "u1")
    what = np.zeros((H, W), "u1")
    go = np.full((2 * H // GRID, W // GRID, 3), 128, "u1")
    go[..., 2] = 0
    for i, (name, k, l, w, ox, oy, g) in enumerate(cells):
        x, y = at[i]
        h, w_ = l.shape[:2]
        light[y : y + h, x : x + w_] = l
        what[y : y + h, x : x + w_] = w
        gy, gx = y // GRID, x // GRID
        go[gy : gy + g.shape[0], gx : gx + g.shape[1], :2] = g[..., :2]
        go[H // GRID + gy : H // GRID + gy + g.shape[0], gx : gx + g.shape[1], :2] = g[..., 2:]
        data[name]["f"][k] = [x, y, w_, h, int(ox), int(oy)]
    # colour runs on a little under the clear edge, or it would show as a rim
    out = light[..., 3] < 3
    j = distance_transform_edt(out, return_distances=False, return_indices=True)
    light[..., :3] = np.where(out[..., None], light[..., :3][tuple(j)], light[..., :3])
    what = np.where(out, what[tuple(j)], what)
    light[..., :3][distance_transform_edt(out) > 10] = 90
    Image.fromarray(light).save(OUT / f"{sheet}.webp", quality=76, alpha_quality=72, method=METHOD, exact=True)
    half = what[::2, ::2]
    Image.fromarray(np.repeat(half[..., None], 3, 2)).save(OUT / f"{sheet}-id.webp", lossless=True, quality=90, method=METHOD)
    Image.fromarray(go).save(OUT / f"{sheet}-go.webp", lossless=True, quality=100, method=METHOD)
    size = sum((OUT / f"{sheet}{e}.webp").stat().st_size for e in ("", "-id", "-go"))
    for name in names:
        data[name]["size"] = [W, H]
    print(f"{sheet:14s} {W}x{H} {len(cells):4d} pictures {size // 1024:5d} KB")
    return data, size


with ProcessPoolExecutor(int(os.environ.get("THREADS", "4"))) as pool:
    for done, size in pool.map(lay, sheets, sheets.values()):
        data.update(done)
        total += size
data = {k: data[k] for k in notes if k in data}
note = "/** Where every picture of a player is on its sheet, and when it belongs.\n *  Written by tools/sprites/pack.py: f is [x, y, wide, high, feet x, feet y]. */\n"
body = ",\n".join(f'"{k}":{json.dumps(v, separators=(",", ":"))}' for k, v in data.items())
(ROOT / "js/render/sprites-data.js").write_text(note + "export default {\n" + body + "\n};\n")
print(f"{total / 1e6:.1f} MB in {len(sheets)} sheets")
