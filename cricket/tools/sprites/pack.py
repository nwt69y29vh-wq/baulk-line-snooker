"""
pack.py: cuts the drawn pictures out and lays them on sheets.

  python tools/sprites/pack.py <drawn folder> <jobs folder>

Writes img/players/<sheet>.webp (light: red sun, blue sky, alpha), a half-size
<sheet>-id.webp (what each pixel is), and js/render/sprites-data.js.
"""
import json, sys
from pathlib import Path
import numpy as np
from PIL import Image
from scipy.ndimage import distance_transform_edt

SRC, JOBS = Path(sys.argv[1]), Path(sys.argv[2])
ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "img/players"
OUT.mkdir(parents=True, exist_ok=True)
notes = json.load(open(JOBS / "notes.json"))
# the small figures share one sheet; everything else has its own
SHARED = {"far": lambda n: n.startswith("f_"), "run": lambda n: n.startswith("r_"), "keep": lambda n: n.startswith("k_"), "ump": lambda n: n.startswith("u_"), "calm": lambda n: n in ("b_tap", "b_lift", "b_ready", "b_front", "b_back")}
sheets, data = {}, {}
for name in notes:
    if not (SRC / f"{name}.npz").exists():
        print("missing", name)
        continue
    sheets.setdefault(next((k for k, f in SHARED.items() if f(name)), name), []).append(name)

total = 0
for sheet, names in sheets.items():
    cells = []
    for name in names:
        d = np.load(SRC / f"{name}.npz")
        view = json.load(open(JOBS / f"{name}.json"))["view"]
        for i, (l, w) in enumerate(zip(d["light"], d["what"])):
            a = l[..., 3] > 6
            ys, xs = np.where(a.any(1))[0], np.where(a.any(0))[0]
            # even edges, so that the half-size sheet lines up
            x0, y0 = xs[0] // 2 * 2, ys[0] // 2 * 2
            x1, y1 = min(l.shape[1], (xs[-1] + 2) // 2 * 2), min(l.shape[0], (ys[-1] + 2) // 2 * 2)
            cells.append((name, i, l[y0:y1, x0:x1], w[y0:y1, x0:x1], view["cx"] - x0, view["cy"] - y0))
        data[name] = {"sheet": sheet, "ppm": view["ppm"], **notes[name], "f": [None] * len(d["light"])}
    # shelves, tallest first
    order = sorted(range(len(cells)), key=lambda i: -cells[i][2].shape[0])
    area = sum((c[2].shape[0] + 4) * (c[2].shape[1] + 4) for c in cells)
    W = min(4096, max(max(c[2].shape[1] for c in cells) + 4, int(np.sqrt(area) * 1.06) // 2 * 2 + 2))
    x = y = row = 0
    at = {}
    for i in order:
        h, w = cells[i][2].shape[:2]
        if x + w + 4 > W:
            x, y, row = 0, y + row, 0
        at[i] = (x + 2, y + 2)
        x += w + 4
        row = max(row, h + 4)
    H = (y + row + 1) // 2 * 2
    light = np.zeros((H, W, 4), "u1")
    what = np.zeros((H, W), "u1")
    for i, (name, k, l, w, ox, oy) in enumerate(cells):
        x, y = at[i]
        h, w_ = l.shape[:2]
        light[y : y + h, x : x + w_] = l
        what[y : y + h, x : x + w_] = w
        data[name]["f"][k] = [x, y, w_, h, int(ox), int(oy)]
    # colour runs on a little under the clear edge, or it would show as a rim
    out = light[..., 3] < 3
    j = distance_transform_edt(out, return_distances=False, return_indices=True)
    light[..., :3] = np.where(out[..., None], light[..., :3][tuple(j)], light[..., :3])
    what = np.where(out, what[tuple(j)], what)
    light[..., :3][distance_transform_edt(out) > 10] = 90
    Image.fromarray(light).save(OUT / f"{sheet}.webp", quality=76, alpha_quality=72, method=6, exact=True)
    half = what[::2, ::2]
    Image.fromarray(np.repeat(half[..., None], 3, 2)).save(OUT / f"{sheet}-id.webp", lossless=True, quality=90, method=6)
    size = sum((OUT / f"{sheet}{e}.webp").stat().st_size for e in ("", "-id"))
    total += size
    for name in names:
        data[name]["size"] = [W, H]
    print(f"{sheet:14s} {W}x{H} {len(cells):4d} pictures {size // 1024:5d} KB")
note = "/** Where every picture of a player is on its sheet, and when it belongs.\n *  Written by tools/sprites/pack.py: f is [x, y, wide, high, feet x, feet y]. */\n"
body = ",\n".join(f'"{k}":{json.dumps(v, separators=(",", ":"))}' for k, v in data.items())
(ROOT / "js/render/sprites-data.js").write_text(note + "export default {\n" + body + "\n};\n")
print(f"{total / 1e6:.1f} MB in {len(sheets)} sheets")
