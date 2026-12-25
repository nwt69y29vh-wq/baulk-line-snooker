#!/usr/bin/env python3
"""sheet.py: compiles people.c, photographs the whole cast and packs the
pictures the game loads. Only needed to change the audience.

    cd tools/crowd && python3 sheet.py        (gcc, numpy and Pillow; a minute or two)

Writes, in ../../img:
  crowd.webp   12 x 10 pictures, five poses to a person: the square root of
               the colour, multiplied by the alpha, so it can be shrunk and
               blurred safely. Colour = (rgb / a) squared.
  crowd-light.webp   half the size, same encoding: red and blue are light from
               behind, from the left and the right; green marks cloth the game
               may dye.
"""
import os
import subprocess
import tempfile

import numpy as np
from PIL import Image

W, H, COLS, SAMPLES = 170, 204, 12, 3
here = os.path.dirname(os.path.abspath(__file__))
out = os.path.join(here, "..", "..", "img")
os.makedirs(out, exist_ok=True)

with tempfile.TemporaryDirectory() as tmp:
    exe, raw = os.path.join(tmp, "people"), os.path.join(tmp, "raw")
    subprocess.check_call(["gcc", "-O3", "-march=native", "-ffast-math", "-fopenmp", os.path.join(here, "people.c"), "-o", exe, "-lm"])
    n, poses = map(int, subprocess.check_output([exe, "1", "1", "1", "0", "0", "-", "count"]).split())
    cells = n * poses
    subprocess.check_call([exe, str(W), str(H), str(SAMPLES), "0", str(cells), raw])
    data = np.fromfile(raw, np.float32).reshape(cells, H, W, 7)

rows = -(-cells // COLS)
sheet = np.zeros((rows * H, COLS * W, 7), np.float32)
for i, c in enumerate(data):
    c = c.copy()
    # The slightest softness: the lens is focused on the table.
    for axis in (0, 1):
        c = 0.12 * np.roll(c, 1, axis) + 0.76 * c + 0.12 * np.roll(c, -1, axis)
    c[:2] = c[:, :2] = c[:, -2:] = 0  # nothing leaks into the next picture
    y, x = divmod(i, COLS)
    sheet[y * H : y * H + H, x * W : x * W + W] = c

byte = lambda a: (np.clip(a, 0, 1) * 255 + 0.5).astype(np.uint8)


def coded(v, a):
    """Square root of the colour itself, times the alpha."""
    return np.sqrt(np.clip(v / np.maximum(a, 1e-4), 0, 1)) * a


colour = np.dstack([coded(sheet[..., :3], sheet[..., 3:4]), sheet[..., 3:4]])
Image.fromarray(byte(colour), "RGBA").save(os.path.join(out, "crowd.webp"), quality=86, alpha_quality=90, method=6, exact=True)
half = sheet.reshape(sheet.shape[0] // 2, 2, sheet.shape[1] // 2, 2, 7).mean((1, 3))
light = np.dstack([coded(half[..., 4], half[..., 3]), half[..., 6], coded(half[..., 5], half[..., 3])])
Image.fromarray(byte(light), "RGB").save(os.path.join(out, "crowd-light.webp"), quality=88, method=6)
for f in ("crowd.webp", "crowd-light.webp"):
    print(f, Image.open(os.path.join(out, f)).size, os.path.getsize(os.path.join(out, f)) // 1024, "KB")
