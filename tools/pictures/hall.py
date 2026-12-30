"""hall.py: the backdrop of the menus: a dark hall, soft beams of light and a
few lamps far out of focus.  python3 tools/pictures/hall.py img/hall.webp"""
import math, random, sys
import numpy as np
from PIL import Image

W, H = 1100, 508
y, x = np.mgrid[0:H, 0:W].astype(float)
u, v = x / W, y / H
img = np.zeros((H, W, 3))
img += np.array([5, 11, 25]) * (1.12 - 0.5 * v)[..., None]
# beams from above, each a cone that widens and dies away
for (px, lean, width, light) in [(0.13, 0.10, 0.045, 30), (0.27, 0.05, 0.03, 20), (0.50, 0.0, 0.07, 22), (0.70, -0.06, 0.03, 20), (0.86, -0.12, 0.045, 32)]:
    mid = px + lean * v
    half = width * (0.35 + 1.6 * v)
    k = np.exp(-((u - mid) / half) ** 2) * np.exp(-2.6 * v) * light
    img += k[..., None] * np.array([0.42, 0.72, 1.25])
# a warm glow low in the middle, where the table would be
k = np.exp(-(((u - 0.5) / 0.42) ** 2 + ((v - 1.02) / 0.34) ** 2)) * 7
img += k[..., None] * np.array([0.5, 0.9, 1.0])
random.seed(11)
for i in range(64):
    side = random.random() < 0.5
    cx = (random.random() ** 1.7) * 0.34
    cx = cx if side else 1 - cx
    cy = random.random() * 0.98
    r = random.uniform(3, 11)
    d = np.hypot(x - cx * W, y - cy * H)
    disc = 1 / (1 + np.exp((d - r) / 1.3))
    ring = 0.75 + 0.45 * np.clip(d / r, 0, 1) ** 3
    img += (disc * ring * random.uniform(9, 44))[..., None] * np.array([1.0, random.uniform(0.62, 0.78), 0.34])
# darker towards the corners
img *= (1 - 0.5 * np.clip(((u - 0.5) / 0.62) ** 4 + ((v - 0.45) / 0.8) ** 4, 0, 1))[..., None]
rng = np.random.default_rng(3)
img += rng.normal(0, 0.75, img.shape[:2])[..., None]  # so that the slow shades do not show steps
Image.fromarray(np.clip(img, 0, 255).astype("uint8")).save(sys.argv[1], quality=72, method=6)
