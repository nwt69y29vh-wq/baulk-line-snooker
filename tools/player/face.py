"""
face.py: the skin of the head, from MakeHuman's photographed skins (CC0).

  python3 tools/player/face.py path/to/makehuman/data path/to/skin.png out.webp

The game has no map of the body, only where each point of it lies at rest. So
the picture is laid round the head like a label round a tin: across is the
angle, from the right ear past the nose to the left, and up is the height. The
colours are kept as a ratio to the average of the face, so that any skin tone
can be put under them.
"""
import sys
from pathlib import Path
import numpy as np
from PIL import Image, ImageFilter

DATA, SKIN, OUT = Path(sys.argv[1]), sys.argv[2], sys.argv[3]
src = (Path(__file__).parent / "build.py").read_text()
src = src[: src.index("# ------------------------------------------------------------- mesh helpers")]
sys.argv = ["build.py", str(DATA)]
g = {"__file__": str(Path(__file__).parent / "build.py"), "__name__": "part"}
exec(compile(src, "build.py", "exec"), g)
P = g["P"]

vt, tri = [], []
group = None
for line in open(DATA / "3dobjs/base.obj"):
    if line.startswith("vt "):
        vt.append([float(t) for t in line.split()[1:3]])
    elif line.startswith("g "):
        group = line.split()[1]
    elif line.startswith("f ") and group == "body":
        q = [tuple(int(k) - 1 for k in t.split("/")[:2]) for t in line.split()[1:]]
        tri += [(q[0], q[1], q[2])] + ([(q[0], q[2], q[3])] if len(q) == 4 else [])
vt = np.array(vt)

AXIS, WIDE = 0.035, 2.2  # metres in front of the ears' line; radians each way
LOW, HIGH = 1.50, 1.86
W, H, S = 1024, 640, 2
w, h = W * S, H * S
near = np.full((h, w), -1.0)
uv = np.zeros((h, w, 2))
for t in tri:
    p = P[[k[0] for k in t]]
    if p[:, 2].max() < LOW - 0.02 or p[:, 1].__abs__().max() > 0.2:
        continue
    a = np.arctan2(p[:, 1], p[:, 0] - AXIS)
    r = np.hypot(p[:, 1], p[:, 0] - AXIS)
    if a.max() - a.min() > 3:
        continue
    X = (0.5 + a / (2 * WIDE)) * w
    Y = (HIGH - p[:, 2]) / (HIGH - LOW) * h
    x0, x1 = max(0, int(X.min())), min(w - 1, int(X.max()) + 1)
    y0, y1 = max(0, int(Y.min())), min(h - 1, int(Y.max()) + 1)
    if x1 < x0 or y1 < y0:
        continue
    gx, gy = np.meshgrid(np.arange(x0, x1 + 1) + 0.5, np.arange(y0, y1 + 1) + 0.5)
    d = (Y[1] - Y[2]) * (X[0] - X[2]) + (X[2] - X[1]) * (Y[0] - Y[2])
    if abs(d) < 1e-9:
        continue
    b0 = ((Y[1] - Y[2]) * (gx - X[2]) + (X[2] - X[1]) * (gy - Y[2])) / d
    b1 = ((Y[2] - Y[0]) * (gx - X[2]) + (X[0] - X[2]) * (gy - Y[2])) / d
    b2 = 1 - b0 - b1
    e = -1e-4
    rr = b0 * r[0] + b1 * r[1] + b2 * r[2]
    # The outside only: a mouth and eye sockets lie behind it.
    ok = (b0 >= e) & (b1 >= e) & (b2 >= e) & (rr > near[y0 : y1 + 1, x0 : x1 + 1])
    q = vt[[k[1] for k in t]]
    near[y0 : y1 + 1, x0 : x1 + 1][ok] = rr[ok]
    uv[y0 : y1 + 1, x0 : x1 + 1][ok] = (b0[..., None] * q[0] + b1[..., None] * q[1] + b2[..., None] * q[2])[ok]

img = np.asarray(Image.open(SKIN).convert("RGB")).astype(float) / 255
ih, iw = img.shape[:2]
x = np.clip(uv[..., 0] * iw - 0.5, 0, iw - 1.001)
y = np.clip((1 - uv[..., 1]) * ih - 0.5, 0, ih - 1.001)
xi, yi = x.astype(int), y.astype(int)
fx, fy = (x - xi)[..., None], (y - yi)[..., None]
c = (img[yi, xi] * (1 - fx) + img[yi, xi + 1] * fx) * (1 - fy) + (img[yi + 1, xi] * (1 - fx) + img[yi + 1, xi + 1] * fx) * fy
lin = np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)
lin[near < 0] = np.nan
lin = np.nanmean(lin.reshape(H, S, W, S, 3), axis=(1, 3))
# The average of cheeks and forehead.
z = HIGH - (np.arange(H) + 0.5) / H * (HIGH - LOW)
ang = ((np.arange(W) + 0.5) / W - 0.5) * 2 * WIDE
face = lin[np.ix_((z > 1.6) & (z < 1.74), np.abs(ang) < 1.0)]
mean = np.nanmedian(face.reshape(-1, 3), axis=0)
print("average", mean, "empty", np.isnan(lin[..., 0]).mean().round(3))
ratio = np.nan_to_num(lin / mean, nan=1.0)
# 0..2 round the average, as a square root so that the dark parts keep steps.
Image.fromarray((np.clip(np.sqrt(np.clip(ratio, 0, 2) / 2), 0, 1) * 255 + 0.5).astype("uint8")).save(OUT, quality=82, method=6)
Image.fromarray((np.clip(np.sqrt(np.clip(ratio, 0, 2) / 2), 0, 1) * 255 + 0.5).astype("uint8")).save(OUT + ".png")
print(OUT, Path(OUT).stat().st_size // 1024, "KB")
