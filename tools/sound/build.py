"""
build.py: makes the sounds of the audience.

  python3 -I tools/sound/build.py <folder of clips>

Needs numpy, scipy and ffmpeg. The clapping, coughs and steps are real
recordings, all released as CC0 on freesound.org and taken from the ESC-50
collection (github.com/karolpiczak/ESC-50, folder audio); CREDITS below lists
them. A loop of hushed voices and a sharp breath are made here. Everything is
written, as mp3, into js/sounds-data.js.
"""
import base64, json, subprocess, sys, tempfile
from pathlib import Path
import numpy as np
from scipy.io import wavfile
from scipy.signal import butter, fftconvolve, lfilter, resample_poly, sosfilt

SRC = Path(sys.argv[1])
OUT = Path(__file__).resolve().parents[2] / "js/sounds-data.js"
SR = 44100
rng = np.random.default_rng(11)
CREDITS = {
    "3-138114-A-22": "Small Crowd Clapping 2, by snakebarney",
    "3-149465-A-22": "clapping.wav, by Clagnut",
    "1-115920-B-22": "Clapping, Medium Audience, slow to fast, by issalcake",
    "1-115921-A-22": "Clapping, Small audience, far away, by issalcake",
    "3-181278-A-22": "applause 29.1.11, by toiletrolltube",
    "2-98676-A-24": "distant cough, by TheWah",
    "5-209719-A-24": "Cough, by Bramdv",
    "4-155650-B-24": "Cough, by poorenglishjuggler",
    "5-234855-A-25": "Footsteps_Carpet, by mlsulli",
}


def band(x, lo=None, hi=None, order=2):
    if lo:
        x = sosfilt(butter(order, lo, "high", fs=SR, output="sos"), x)
    if hi:
        x = sosfilt(butter(order, hi, "low", fs=SR, output="sos"), x)
    return x


def load(name):
    sr, x = wavfile.read(SRC / f"{name}.wav")
    assert sr == SR
    return x / 32768


def rms(x):
    return np.sqrt((x**2).mean() + 1e-12)


def far(x, limit=3.2):
    """Nobody claps right beside the microphone: hold down single loud peaks."""
    x = x / rms(x)
    env = np.abs(x)
    k = np.exp(-1 / (0.012 * SR))
    env = np.maximum(env, lfilter([1 - k], [1, -k], env) * 2.2)
    return x * np.minimum(1, (limit / np.maximum(env, 1e-6)) ** 0.75)


def room(seconds, seed, dark=3200):
    r = np.random.default_rng(seed)
    n = int(seconds * SR)
    t = np.arange(n) / SR
    y = r.standard_normal(n) * np.exp(-t * 6.9 / seconds) * np.minimum(1, t / 0.02)
    y = band(y, 180, dark, 1)
    y[0] = 0
    return y / np.sqrt((y**2).sum())


# ------------------------------------------------------------------ clapping
# Stretches are cut from five recordings and laid over one another, so that no
# two rounds of applause are alike and nothing comes round again.
claps = []
for name, a, b, lo in (("3-138114-A-22", 0.05, 4.9, 260), ("3-149465-A-22", 0.05, 4.4, 260), ("1-115920-B-22", 0.0, 2.7, 300), ("1-115921-A-22", 0.1, 4.9, 420), ("3-181278-A-22", 0.1, 3.2, 260)):
    claps.append(far(band(load(name)[int(a * SR) : int(b * SR)], lo, 9000)))
few = [claps[3], claps[4], claps[2]]


def applause(seconds, dense, start, stop):
    """`dense` layers at the height of it; people join over `start` seconds and
    drop out over the last `stop`."""
    n = int(seconds * SR)
    y = np.zeros(n + SR)
    want = lambda t: dense * min(1, (t / start) ** 0.8 if start else 1) * (min(1, max(0, (seconds - t) / stop)) ** 1.3)
    t = 0.0
    while t < seconds - 0.25:
        d = want(t + 0.2)
        # Thin applause comes from the recordings of a few people.
        pool = few if dense < 2 or rng.random() < 0.3 else claps
        x = pool[rng.integers(len(pool))]
        rate = rng.uniform(0.93, 1.08)
        long = min(rng.uniform(0.9, 1.7), len(x) / SR / rate - 0.05)
        m = int(long * SR)
        s = rng.uniform(0, len(x) - m * rate - 2)
        g = np.interp(s + np.arange(m) * rate, np.arange(len(x)), x)
        f = min(m // 2, int(0.35 * SR))
        w = np.ones(m)
        w[:f] = np.sin(np.linspace(0, np.pi / 2, f))
        w[-f:] = np.cos(np.linspace(0, np.pi / 2, f))
        level = min(1, 0.35 + 0.65 * d) if d < 1 else 1
        o = int(t * SR)
        e = min(m, len(y) - o)
        y[o : o + e] += (g * w)[:e] * level * rng.uniform(0.85, 1.05)
        t += long * 0.55 / max(d, 0.55)
    y = y[:n]
    # Each end follows the people, not a fader, but it must reach silence.
    k = np.arange(n) / SR
    y *= np.minimum(1, k / 0.05) * np.minimum(1, np.maximum(0, seconds - k) / 0.5)
    wet = fftconvolve(y, room(1.1, 3), "full")[: n + int(0.7 * SR)]
    dry = np.zeros(len(wet))
    dry[:n] = band(y, None, 6500, 1)
    return band(dry + 0.55 * wet, 200)


# ------------------------------------------------------------- hushed voices
VOWELS = [(300, 870, 2240), (400, 1000, 2450), (640, 1190, 2390), (530, 1840, 2480), (390, 1990, 2550), (270, 2290, 3010), (570, 840, 2410), (490, 1350, 1690)]


def reson(x, f, bw):
    r = np.exp(-np.pi * bw / SR)
    return lfilter([1 - r], [1, -2 * r * np.cos(2 * np.pi * f / SR), r * r], x)


def voice(n, r, man):
    """Somebody murmuring to a neighbour: no words, only their rhythm."""
    pitch = r.uniform(92, 128) if man else r.uniform(172, 225)
    size = r.uniform(0.95, 1.03) if man else r.uniform(1.1, 1.2)
    out = np.zeros(n)
    t = r.uniform(-1, 1.0) * SR
    while t < n:
        for _ in range(r.integers(4, 13)):  # a phrase
            m = int(r.uniform(0.09, 0.23) * SR)
            if t + m >= n:
                break
            if t >= 0:
                f0 = pitch * r.uniform(0.88, 1.16) * np.linspace(1.03, 0.95, m) * (1 + 0.008 * np.cumsum(r.standard_normal(m)) / np.sqrt(np.arange(1, m + 1)))
                ph = np.cumsum(f0 / SR) % 1
                g = np.where(ph < 0.6, np.sin(np.pi * ph / 0.6) ** 2, 0)
                g = np.diff(g, prepend=0) * 30 + r.standard_normal(m) * 0.1
                a, b, c = VOWELS[r.integers(len(VOWELS))]
                s = reson(g, a * size, 90) + 0.9 * reson(g, b * size, 110) + 0.45 * reson(g, c * size, 170)
                s *= np.sin(np.linspace(0, np.pi, m)) ** 0.7 * r.uniform(0.4, 1)
                if r.random() < 0.35:  # s, t, f
                    h = int(0.05 * SR)
                    s[:h] += band(r.standard_normal(h), 2600, 6500) * 0.05 * np.hanning(h)
                out[int(t) : int(t) + m] += s
            t += m * r.uniform(0.95, 1.25)
        t += r.uniform(0.35, 2.4) * SR
    return out


def murmur(seconds, people):
    """A loop: what runs over the end is folded back on to the start."""
    n = int(seconds * SR)
    extra = SR
    y = np.zeros(n + extra)
    for i in range(people):
        r = np.random.default_rng(100 + i)
        near = r.uniform(0.25, 1) ** 1.5
        v = voice(n + extra, r, r.random() < 0.6)
        y += band(v, 170, 1900 + 2600 * near, 1) * near / (rms(v) + 1e-9)
    f = np.linspace(0, 1, extra)
    y[:extra] = y[:extra] * np.sqrt(f) + y[n : n + extra] * np.sqrt(1 - f)
    y = y[:n]
    wet = fftconvolve(np.tile(y, 2), room(1.3, 4, 2500), "full")[n : 2 * n]
    y = 0.35 * y / rms(y) + wet / rms(wet)
    return np.tile(y, 2)[: n + int(0.6 * SR)]


def gasp(seconds, people):
    """The breath a crowd takes when a pot stays up: mostly air, few voices."""
    n = int(seconds * SR)
    y = np.zeros(n)
    for i in range(people):
        r = np.random.default_rng(500 + i)
        man = r.random() < 0.6
        size = r.uniform(0.94, 1.04) if man else r.uniform(1.08, 1.2)
        late = int(abs(r.normal(0.1, 0.09)) * SR)
        m = int(r.uniform(0.45, 0.95) * SR)
        if late + m > n:
            m = n - late
        k = np.linspace(0, 1, m)
        air = r.standard_normal(m)
        f0 = (r.uniform(100, 140) if man else r.uniform(190, 240)) * (1.06 - 0.2 * k) * (1 + 0.01 * np.cumsum(r.standard_normal(m)) / np.sqrt(np.arange(1, m + 1)))
        ph = np.cumsum(f0 / SR) % 1
        g = np.diff(np.where(ph < 0.62, np.sin(np.pi * ph / 0.62) ** 2, 0), prepend=0) * 30
        src = air * 0.5 + g * (r.uniform(0.25, 0.8) if r.random() < 0.45 else 0)
        # "oh" closing to "oo"
        s = (1 - k) * reson(src, 520 * size, 120) + k * reson(src, 360 * size, 110) + 0.4 * reson(src, 900 * size, 140) + 0.1 * reson(src, 2450 * size, 220)
        s *= np.minimum(1, k / 0.18) ** 1.2 * (1 - k) ** 1.4
        near = r.uniform(0.3, 1) ** 1.3
        y[late : late + m] += band(s, 170, 1500 + 2000 * near, 1) * near / (rms(s) + 1e-9)
    wet = fftconvolve(y, room(1.3, 6, 2000), "full")[: n + int(0.8 * SR)]
    dry = np.zeros(len(wet))
    dry[:n] = y
    return band(0.45 * dry / rms(y) + wet / rms(wet) * 0.9, 190)


def cough(name, a, b):
    x = band(load(name)[int(a * SR) : int(b * SR)], 190, 3000, 1)
    n = len(x)
    x *= np.minimum(1, np.arange(n) / 200) * np.minimum(1, (n - np.arange(n)) / 1500)
    wet = fftconvolve(x, room(1.2, 8, 2400), "full")[: n + int(0.7 * SR)]
    dry = np.zeros(len(wet))
    dry[:n] = x
    return 0.5 * dry / rms(x) + 0.9 * wet / rms(wet)


def steps(name, count):
    """Single footfalls, found by their loudness."""
    x = band(load(name), 90, 5000, 1)
    env = np.convolve(x**2, np.hanning(int(0.05 * SR)), "same")
    out = []
    while len(out) < count:
        i = int(env.argmax())
        a, b = max(0, i - int(0.09 * SR)), min(len(x), i + int(0.2 * SR))
        s = x[a:b] * np.hanning(b - a) ** 0.5
        out.append(s / np.abs(s).max())
        env[max(0, i - int(0.3 * SR)) : i + int(0.3 * SR)] = 0
    return out


sounds = {
    "clapFew": applause(3.6, 1.9, 0.45, 2.4),
    "clapFew2": applause(3.1, 1.7, 0.35, 2.1),
    "clapWarm": applause(5.6, 3.0, 0.5, 3.0),
    "clapWarm2": applause(6.2, 2.6, 0.6, 3.4),
    "clapBig": applause(10.5, 6.0, 0.7, 5.0),
    "murmur": murmur(9.0, 70),
    "gasp": gasp(1.1, 60),
    "cough1": cough("2-98676-A-24", 0.0, 0.62),
    "cough2": cough("5-209719-A-24", 0.06, 0.55),
    "cough3": cough("4-155650-B-24", 0.0, 0.8),
}
for i, s in enumerate(steps("5-234855-A-25", 3)):
    sounds[f"step{i + 1}"] = s

RATE = {"clap": 56, "murm": 40, "gasp": 40, "coug": 40, "step": 40}
packed = {}
with tempfile.TemporaryDirectory() as tmp:
    for name, x in sounds.items():
        x = x / np.abs(x).max() * 0.89
        # What the game needs to know to set the volume.
        loud = float(np.sqrt(np.sort(np.convolve(x**2, np.ones(4410) / 4410, "valid"))[-len(x) // 4 :].mean()))
        wavfile.write(f"{tmp}/a.wav", SR, (x * 32767).astype(np.int16))
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", f"{tmp}/a.wav", "-ar", "32000" if name[:4] != "clap" else "44100", "-b:a", f"{RATE[name[:4]]}k", "-map_metadata", "-1", f"{tmp}/a.mp3"], check=True)
        b = Path(f"{tmp}/a.mp3").read_bytes()
        packed[name] = {"loud": round(loud, 4), "mp3": base64.b64encode(b).decode()}
        if len(sys.argv) > 2:
            wavfile.write(f"{sys.argv[2]}/{name}.wav", SR, (x * 32767).astype(np.int16))
        print(f"{name:10s} {len(x) / SR:5.2f} s {len(b) / 1024:6.1f} KB  loud {loud:.3f}")
lines = "".join(f" *    {v}\n" for v in CREDITS.values())
note = f"/** The audience, written by tools/sound/build.py. Clapping, coughs and steps\n *  are recordings released as CC0 (public domain) on freesound.org:\n{lines} */\n"
OUT.write_text(note + "export const LOOP = [0.3, 9.3];\nexport default " + json.dumps(packed, separators=(",", ":")).replace("},", "},\n") + ";\n")
print(OUT.stat().st_size // 1024, "KB")
