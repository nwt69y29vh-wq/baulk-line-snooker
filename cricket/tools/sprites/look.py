"""look.py: puts a kit on drawn frames, to see them. look.py seq.npz out.png [cols] [kit]"""
import sys
import numpy as np
from PIL import Image

KITS = {
    "whites": dict(skin="a56c47", shirt="efede6", trouser="eae7dd", shoe="ecebe7", hair="17110d", trim="efede6", pad="ece9df", glove="eeece6", shell="131d44", metal="a9adb3", cap="131d44", strap="23262e", wood="dfb97f", mitt="e6e2d6", second="1457b8", mark="d3d6db", sticker="1457b8"),
    "india": dict(skin="8a5839", shirt="1457b8", trouser="1457b8", shoe="ecebe7", hair="17110d", trim="ff7a1a", pad="10264f", glove="eeece6", shell="10264f", metal="a9adb3", cap="10264f", strap="23262e", wood="dfb97f", mitt="ff7a1a", second="ff7a1a", mark="ff7a1a", sticker="ff7a1a"),
}
lin = lambda h: np.array([(int(h[i : i + 2], 16) / 255) ** 2.2 for i in (0, 2, 4)])


def tables(k):
    dark, white = lin("1a1410"), lin("f6f3ee")
    p = [k["skin"], k["shirt"], k["trouser"], k["shoe"], "8f9096", k["hair"], "f2efea", k["trim"], k["pad"], k["glove"], k["shell"], k["metal"], k["cap"], k["strap"], k["wood"], k["mitt"]]
    q = [k["hair"], k["mark"], k["mark"], k["second"], "8f9096", k["hair"], "1b0f0a", k["trim"], k["pad"], k["second"], "e8c96a", k["metal"], k["cap"], k["strap"], k["sticker"], k["second"]]
    return np.array([lin(v) for v in p]), np.array([lin(v) for v in q])


def dress(light, what, kit="whites", sun=(0.88, 0.80, 0.68), sky=(0.20, 0.235, 0.29), bg="5b8a4a"):
    A, B = tables(KITS[kit])
    part, mark = what & 15, (what >> 4) / 15.0
    base = A[part] * (1 - mark[..., None]) + B[part] * mark[..., None]
    l = (light[..., :3] / 255.0) ** 2.2 * 2
    K, F = l[..., :1], l[..., 2:3]
    c = base * (np.minimum(K, 1) * np.array(sun) + F * np.array(sky)) + np.maximum(K - 1, 0) * 0.35
    sk = part == 0
    c[sk] *= np.array([1.06, 0.97, 0.94])
    c = (c * (2.51 * c + 0.03)) / (c * (2.43 * c + 0.59) + 0.14)
    a = light[..., 3:] / 255.0
    g = lin(bg)
    return ((np.clip(c * a + g * (1 - a), 0, 1)) ** (1 / 2.2) * 255).astype("u1")


if __name__ == "__main__":
    d = np.load(sys.argv[1])
    cols = int(sys.argv[3]) if len(sys.argv) > 3 else 6
    kit = sys.argv[4] if len(sys.argv) > 4 else "whites"
    ims = [dress(l, w, kit) for l, w in zip(d["light"], d["what"])]
    h, w = ims[0].shape[:2]
    rows = -(-len(ims) // cols)
    sheet = np.zeros((h * rows, w * cols, 3), "u1")
    for i, m in enumerate(ims):
        sheet[(i // cols) * h : (i // cols + 1) * h, (i % cols) * w : (i % cols + 1) * w] = m
    im = Image.fromarray(sheet)
    k = min(1, 2000 / max(im.size))
    im.resize((int(im.size[0] * k), int(im.size[1] * k)), Image.LANCZOS).save(sys.argv[2])
