/**
 * sound.js: bat, ball and crowd. The knocks are modelled as struck objects (a
 * few ringing modes and a burst of noise); the crowd is built from hundreds of
 * voices sung through the shape of a mouth, over recorded applause. Each
 * country's crowd adds its own drums, horns or steel pans.
 */
const TAU = Math.PI * 2;
let ctx = null;
let bus = null;
const buffers = {};
let volumes = { on: true, volume: 0.8, crowd: 0.8, effects: 0.9 };
let bed = null;
let band = null;

/** Phones allow sound only after a touch: call this from one. */
export async function wake() {
  if (ctx) {
    if (ctx.state === "suspended") ctx.resume().catch(() => {});
    return;
  }
  const A = window.AudioContext || window.webkitAudioContext;
  if (!A) return;
  ctx = new A({ latencyHint: "interactive" });
  const out = ctx.createDynamicsCompressor();
  out.threshold.value = -14;
  out.ratio.value = 3;
  out.attack.value = 0.004;
  out.release.value = 0.2;
  const master = ctx.createGain();
  const crowd = ctx.createGain();
  const effects = ctx.createGain();
  crowd.connect(master);
  effects.connect(master);
  master.connect(out);
  out.connect(ctx.destination);
  bus = { master, crowd, effects };
  levels(volumes);
  await prepare();
}
export function levels(v) {
  volumes = { ...volumes, ...v };
  if (!bus) return;
  const t = ctx.currentTime;
  bus.master.gain.setTargetAtTime(volumes.on ? volumes.volume * 0.9 : 0, t, 0.03);
  bus.crowd.gain.setTargetAtTime(volumes.crowd, t, 0.05);
  bus.effects.gain.setTargetAtTime(volumes.effects, t, 0.03);
}
export const hush = () => ctx?.suspend().catch(() => {});

/* ------------------------------------------------------------ rendering */

const buf = (secs, ch, f) => {
  const b = ctx.createBuffer(ch, Math.ceil(secs * ctx.sampleRate), ctx.sampleRate);
  for (let c = 0; c < ch; c++) f(b.getChannelData(c), ctx.sampleRate, c);
  return b;
};
/** Something hit: modes are [Hz, seconds to die, strength]. */
function struck(modes, noise = 0.4, noiseTime = 0.004, secs = 0.4) {
  return buf(secs, 1, (d, sr) => {
    const ph = modes.map(() => Math.random() * TAU);
    let lp = 0;
    for (let i = 0; i < d.length; i++) {
      const t = i / sr;
      let v = 0;
      for (let m = 0; m < modes.length; m++) v += modes[m][2] * Math.exp(-t / modes[m][1]) * Math.sin(TAU * modes[m][0] * t + ph[m] * 0.15);
      lp += ((Math.random() * 2 - 1) - lp) * 0.6;
      v += lp * noise * Math.exp(-t / noiseTime);
      d[i] = v * Math.min(1, t / 0.0004);
    }
  });
}
/** Voices: many throats, each with its own pitch, through three formants. */
async function voices({ secs, n, pitch, shape, formants, env, breath = 0.3 }) {
  const sr = Math.min(ctx.sampleRate, 44100);
  const off = new OfflineAudioContext(2, Math.ceil(secs * sr), sr);
  const sum = off.createGain();
  const wave = off.createPeriodicWave(new Float32Array(24), Float32Array.from({ length: 24 }, (_, i) => (i ? 1 / Math.pow(i, 1.15) : 0)));
  for (let i = 0; i < n; i++) {
    const o = off.createOscillator();
    o.setPeriodicWave(wave);
    const f = pitch[0] * Math.pow(pitch[1] / pitch[0], Math.random());
    const late = Math.random() * 0.28;
    shape.forEach(([t, k], j) => o.frequency[j ? "linearRampToValueAtTime" : "setValueAtTime"](f * k * (1 + (Math.random() - 0.5) * 0.08), Math.min(secs, t * secs + late)));
    const w = off.createOscillator();
    w.frequency.value = 4 + Math.random() * 4;
    const wg = off.createGain();
    wg.gain.value = f * 0.018;
    w.connect(wg).connect(o.frequency);
    w.start();
    const g = off.createGain();
    const a = 0.5 + Math.random();
    env.forEach(([t, k], j) => g.gain[j ? "linearRampToValueAtTime" : "setValueAtTime"](a * k * (0.8 + Math.random() * 0.4), Math.min(secs, Math.max(0, t * secs + late * 0.6))));
    const p = off.createStereoPanner();
    p.pan.value = Math.random() * 1.8 - 0.9;
    o.connect(g).connect(p).connect(sum);
    o.start(0);
  }
  const nb = off.createBuffer(2, off.length, sr);
  for (let c = 0; c < 2; c++) {
    const d = nb.getChannelData(c);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  const ns = off.createBufferSource();
  ns.buffer = nb;
  const ng = off.createGain();
  env.forEach(([t, k], j) => ng.gain[j ? "linearRampToValueAtTime" : "setValueAtTime"](k * breath * n * 0.11, t * secs));
  ns.connect(ng).connect(sum);
  ns.start();
  for (const [f, q, k] of formants) {
    const b = off.createBiquadFilter();
    b.type = "bandpass";
    b.frequency.value = f;
    b.Q.value = q;
    const g = off.createGain();
    g.gain.value = k;
    sum.connect(b).connect(g).connect(off.destination);
  }
  return level(await off.startRendering(), 0.5);
}
function level(b, peak) {
  let m = 0;
  for (let c = 0; c < b.numberOfChannels; c++) for (const v of b.getChannelData(c)) m = Math.max(m, Math.abs(v));
  if (m) for (let c = 0; c < b.numberOfChannels; c++) {
    const d = b.getChannelData(c);
    for (let i = 0; i < d.length; i++) d[i] *= peak / m;
  }
  return b;
}
/** Make a buffer loop without a seam. */
function seam(b, over = 0.6) {
  const n = Math.floor(over * b.sampleRate);
  const o = ctx.createBuffer(b.numberOfChannels, b.length - n, b.sampleRate);
  for (let c = 0; c < b.numberOfChannels; c++) {
    const s = b.getChannelData(c);
    const d = o.getChannelData(c);
    d.set(s.subarray(0, o.length));
    for (let i = 0; i < n; i++) {
      const k = i / n;
      d[i] = s[i] * Math.sqrt(k) + s[o.length + i] * Math.sqrt(1 - k);
    }
  }
  return o;
}

async function prepare() {
  const B = buffers;
  // Willow on leather: a short low knock with a crack on top.
  B.middle = struck([[172, 0.03, 0.55], [428, 0.026, 0.9], [905, 0.018, 0.75], [1640, 0.011, 0.5], [2700, 0.007, 0.32]], 1.1, 0.0022, 0.3);
  B.ok = struck([[190, 0.024, 0.6], [390, 0.02, 0.8], [820, 0.013, 0.5], [1500, 0.008, 0.25]], 0.8, 0.003, 0.25);
  B.toe = struck([[120, 0.03, 0.9], [260, 0.024, 0.8], [600, 0.01, 0.3]], 0.5, 0.005, 0.25);
  B.edge = struck([[1250, 0.012, 0.6], [2350, 0.009, 0.6], [3900, 0.006, 0.4]], 0.9, 0.0016, 0.15);
  B.bounce = struck([[84, 0.035, 1], [160, 0.018, 0.5]], 0.5, 0.006, 0.2);
  B.pad = struck([[96, 0.05, 1], [210, 0.03, 0.6], [340, 0.016, 0.3]], 0.6, 0.012, 0.3);
  B.glove = struck([[180, 0.02, 0.7], [520, 0.01, 0.5]], 1.2, 0.007, 0.2);
  B.tap = struck([[240, 0.018, 0.6], [560, 0.01, 0.4]], 0.4, 0.003, 0.12);
  B.whoosh = buf(0.3, 1, (d, sr) => {
    let a = 0;
    let b = 0;
    for (let i = 0; i < d.length; i++) {
      const k = i / d.length;
      const f = 0.03 + 0.2 * Math.sin(Math.PI * k) ** 2;
      a += (Math.random() * 2 - 1 - a) * f;
      b += (a - b) * f;
      d[i] = (a - b) * Math.sin(Math.PI * k) ** 2 * 2.4;
    }
  });
  B.stumps = buf(0.9, 2, (d, sr, c) => {
    for (let h = 0; h < 7; h++) {
      const at = h ? 0.02 + Math.random() * 0.42 : 0;
      const f = 620 + Math.random() * 900;
      const a = h ? 0.5 * Math.exp(-at * 3) : 1;
      const o = Math.floor(at * sr);
      for (let i = 0; i + o < d.length; i++) {
        const t = i / sr;
        d[i + o] += a * (Math.exp(-t / 0.03) * Math.sin(TAU * f * t) + 0.5 * Math.exp(-t / 0.018) * Math.sin(TAU * f * 2.32 * t + c) + (Math.random() * 2 - 1) * 0.7 * Math.exp(-t / 0.002));
      }
    }
    for (let i = 0; i < d.length; i++) d[i] *= 0.6;
  });
  B.click = struck([[1400, 0.008, 0.5], [2100, 0.005, 0.3]], 0.25, 0.001, 0.05);
  const ah = [[720, 3.2, 1], [1180, 4, 0.75], [2650, 5, 0.3], [380, 1.2, 0.5]];
  [B.roar, B.big, B.ooh, B.shout, B.hum] = await Promise.all([
    voices({ secs: 3.6, n: 60, pitch: [150, 420], shape: [[0, 0.8], [0.12, 1.12], [0.5, 1.05], [1, 0.85]], formants: ah, env: [[0, 0], [0.05, 0.9], [0.35, 0.75], [1, 0]], breath: 0.5 }),
    voices({ secs: 6, n: 90, pitch: [150, 480], shape: [[0, 0.8], [0.08, 1.2], [0.3, 1.12], [0.7, 1.05], [1, 0.85]], formants: ah, env: [[0, 0], [0.03, 1], [0.4, 0.85], [0.7, 0.55], [1, 0]], breath: 0.7 }),
    voices({ secs: 1.7, n: 44, pitch: [140, 300], shape: [[0, 1.05], [0.25, 1.12], [1, 0.72]], formants: [[430, 3.5, 1], [820, 5, 0.6], [2300, 6, 0.1]], env: [[0, 0], [0.14, 0.9], [0.5, 0.6], [1, 0]], breath: 0.3 }),
    voices({ secs: 0.95, n: 12, pitch: [170, 330], shape: [[0, 0.9], [0.3, 1.25], [0.75, 1.3], [1, 0.9]], formants: [[650, 3, 1], [1250, 4, 0.8], [2700, 5, 0.4]], env: [[0, 0], [0.08, 1], [0.35, 0.5], [0.45, 1], [0.8, 0.8], [1, 0]], breath: 0.2 }),
    voices({ secs: 9, n: 40, pitch: [110, 260], shape: [[0, 1], [0.2, 1.1], [0.4, 0.95], [0.6, 1.08], [0.8, 0.97], [1, 1.02]], formants: [[480, 1.4, 1], [900, 1.6, 0.6], [1900, 2, 0.16]], env: Array.from({ length: 28 }, (_, i) => [i / 27, 0.3 + Math.random() * 0.7]), breath: 0.55 }),
  ]);
  startBed();
  try {
    const { default: claps, LOOP } = await import("./claps-data.js");
    await Promise.all(Object.entries(claps).map(async ([k, v]) => {
      const bytes = Uint8Array.from(atob(v.mp3), (c) => c.charCodeAt(0));
      B[k] = await ctx.decodeAudioData(bytes.buffer);
      B[k].loop = LOOP;
    }));
  } catch {
    /* no applause, then */
  }
}

/* -------------------------------------------------------------- playing */

function hit(name, { gain = 1, rate = 1, pan = 0, when = 0, to = "effects", fade = 0, soft = 0 } = {}) {
  if (!ctx || !buffers[name]) return null;
  const s = ctx.createBufferSource();
  s.buffer = buffers[name];
  s.playbackRate.value = rate;
  const g = ctx.createGain();
  const t = ctx.currentTime + when;
  g.gain.setValueAtTime(soft ? 0 : gain, t);
  if (soft) g.gain.linearRampToValueAtTime(gain, t + soft);
  if (fade) g.gain.setTargetAtTime(0, t + fade, 0.4);
  const p = ctx.createStereoPanner();
  p.pan.value = Math.max(-1, Math.min(1, pan));
  s.connect(g).connect(p).connect(bus[to]);
  s.start(t);
  return { s, g };
}
const near = (v, k = 0.06) => v * (1 + (Math.random() - 0.5) * k);

/** Bat on ball. grade as in batting.js, power 0..1. */
export const bat = (grade, power) => {
  const n = grade === "middle" ? "middle" : grade === "edge" ? "edge" : grade === "toe" || grade === "splice" ? "toe" : "ok";
  hit(n, { gain: { middle: 1, ok: 0.85, toe: 0.8, edge: 0.55 }[n] * (0.35 + 0.75 * power), rate: near(n === "middle" ? 1.02 : 0.98) });
};
export const bounce = (speed, wet = 0) => hit("bounce", { gain: Math.min(0.75, 0.12 + speed * 0.055), rate: near(wet ? 0.82 : 1, 0.12) });
export const pad = () => hit("pad", { gain: 0.9, rate: near(1) });
export const glove = (far = 0) => hit("glove", { gain: 0.65 * (1 - far * 0.6), rate: near(1, 0.15) });
export const stumps = () => hit("stumps", { gain: 1, rate: near(1) });
export const swish = (power) => hit("whoosh", { gain: 0.12 + 0.3 * power, rate: 0.9 + power * 0.5 });
export const tapBat = () => hit("tap", { gain: 0.16, rate: near(1, 0.2) });
export const click = () => hit("click", { gain: 0.22 });
export const appeal = () => {
  hit("shout", { gain: 0.75, rate: near(1) });
  hit("shout", { gain: 0.5, rate: near(0.93), when: 0.12, pan: 0.4 });
};

function startBed() {
  if (!buffers.hum || bed) return;
  const s = ctx.createBufferSource();
  s.buffer = seam(buffers.hum);
  s.loop = true;
  const g = ctx.createGain();
  g.gain.value = 0;
  s.connect(g).connect(bus.crowd);
  s.start();
  bed = { s, g, want: 0 };
  hold(bedLevel);
}
let bedLevel = 0;
/** How loud the ground is between balls, 0..1. */
export function hold(v) {
  bedLevel = v;
  if (bed) bed.g.gain.setTargetAtTime(v * 0.3, ctx.currentTime, 0.6);
}
/** The crowd rises as the bowler comes in. */
export const swell = (k) => bed && bed.g.gain.setTargetAtTime(bedLevel * (0.3 + 0.3 * k), ctx.currentTime, 0.4);

/** React: "six" | "four" | "wicket" | "good" | "ooh" | "clap". home: 0..1 how
 *  much the ground is on the batter's side. */
export function react(what, home = 0.7) {
  if (!ctx) return;
  const c = { to: "crowd" };
  const claps = (name, gain, fade) => hit(name, { ...c, gain, fade, soft: 0.25 });
  if (what === "six") {
    hit("big", { ...c, gain: 1.05 * (0.5 + 0.5 * home) });
    claps("clapBig", 0.7, 4.5);
    play(4.6);
  } else if (what === "four") {
    hit("roar", { ...c, gain: 0.95 * (0.5 + 0.5 * home) });
    claps(Math.random() < 0.5 ? "clapWarm" : "clapBig", 0.6, 3.4);
    if (Math.random() < 0.65) play(3.4);
  } else if (what === "wicket") {
    hit("roar", { ...c, gain: 0.95 * (1.1 - 0.6 * home) });
    hit("ooh", { ...c, gain: 0.8 * home, rate: 0.92 });
    claps("clapWarm2", 0.45, 3);
  } else if (what === "ooh") hit("ooh", { ...c, gain: 0.55 });
  else if (what === "good") claps("clapWarm", 0.34, 1.6);
  else if (what === "clap") claps(Math.random() < 0.5 ? "clapFew" : "clapFew2", 0.3, 1.2);
}

/* ------------------------------------------------- the country's musicians */

export function crowdOf(kind) {
  band = kind;
  // worked out ahead of time, not in the middle of a six
  setTimeout(tune, 1600);
}
const kit = {
  low: (t, d, sr, o, a = 1) => tone(d, sr, o, 0.34, (u) => a * Math.sin(TAU * (62 * u + 46 * 0.05 * (1 - Math.exp(-u / 0.05)))) * Math.exp(-u / 0.12)),
  high: (t, d, sr, o, a = 1) => tone(d, sr, o, 0.12, (u) => a * (0.6 * Math.sin(TAU * 330 * u) + 0.4 * Math.sin(TAU * 505 * u) + 0.7 * (Math.random() * 2 - 1) * Math.exp(-u / 0.008)) * Math.exp(-u / 0.035)),
};
function tone(d, sr, o, secs, f) {
  const n = Math.floor(secs * sr);
  const s = Math.floor(o * sr);
  for (let i = 0; i < n && s + i < d.length; i++) if (s + i >= 0) d[s + i] += f(i / sr);
}
const midi = (n) => 440 * Math.pow(2, (n - 69) / 12);
const brass = (d, sr, o, note, secs, a = 0.3) => {
  const f = midi(note);
  tone(d, sr, o, secs, (u) => {
    const e = Math.min(1, u / 0.04) * Math.min(1, (secs - u) / 0.06);
    let v = 0;
    for (let h = 1; h < 9; h++) v += (Math.sin(TAU * f * h * (1 + 0.003 * Math.sin(TAU * 5.2 * u)) * u) / h) * Math.exp(-h * 0.22 * (1.6 - e));
    return v * e * a;
  });
};
const pan = (d, sr, o, note, a = 0.4) => {
  const f = midi(note);
  tone(d, sr, o, 0.7, (u) => a * Math.exp(-u / 0.22) * (Math.sin(TAU * f * u) + 0.5 * Math.sin(TAU * f * 2.01 * u) * Math.exp(-u / 0.1) + 0.25 * Math.sin(TAU * f * 3.02 * u) * Math.exp(-u / 0.05)));
};
const BANDS = {
  // a rolling dhol
  dhol: { secs: 3.2, make: (d, sr) => { const s = 0.1; for (let b = 0; b < 32; b++) { const k = b % 8; if (k === 0 || k === 3 || k === 6) kit.low(0, d, sr, b * s, 0.9); if (k !== 0 && k !== 5) kit.high(0, d, sr, b * s, k % 2 ? 0.3 : 0.48); } } },
  // drums and brass together
  papare: { secs: 3.6, make: (d, sr) => { const s = 0.15; for (let b = 0; b < 24; b++) { if (b % 3 !== 1) kit.low(0, d, sr, b * s, 0.7); kit.high(0, d, sr, b * s, 0.26); } [67, 67, 69, 67, 72, 71, 67, 67, 69, 67, 74, 72].forEach((n, i) => brass(d, sr, i * 0.3, n, 0.26, 0.2)); } },
  // long plastic horns
  horn: { secs: 3.2, make: (d, sr) => { for (const [o, n, l] of [[0, 58, 1.2], [0.25, 58.15, 1.3], [1.7, 58, 1.1], [1.6, 57.9, 1.3], [0.9, 46, 1.6]]) brass(d, sr, o, n, l, 0.17); } },
  // a lone trumpet that the stand joins with claps
  trumpet: { secs: 3.4, make: (d, sr) => { [[0, 67, 0.16], [0.18, 67, 0.16], [0.36, 67, 0.16], [0.54, 72, 0.4], [1.0, 67, 0.18], [1.2, 72, 0.62], [2.0, 71, 0.2], [2.22, 72, 0.2], [2.44, 74, 0.7]].forEach(([o, n, l]) => brass(d, sr, o, n, l, 0.24)); } },
  // steel pans over an off-beat drum
  steel: { secs: 3.84, make: (d, sr) => { const s = 0.16; [72, 0, 76, 79, 0, 76, 81, 79, 0, 77, 0, 74, 77, 0, 76, 72, 72, 0, 76, 79, 0, 84, 0, 83].forEach((n, i) => n && pan(d, sr, i * s, n, 0.3)); for (let b = 0; b < 24; b++) { if (b % 4 === 0) kit.low(0, d, sr, b * s, 0.55); if (b % 4 === 2) kit.high(0, d, sr, b * s, 0.3); } } },
  roar: null,
};
function tune() {
  const b = BANDS[band];
  const key = "band-" + band;
  if (!ctx || !b || buffers[key]) return;
  buffers[key] = level(buf(b.secs, 1, (d, sr) => {
    b.make(d, sr);
    // from the other side of the ground: some echo, less top
    let lp = 0;
    const e1 = Math.floor(0.11 * sr);
    const e2 = Math.floor(0.19 * sr);
    for (let i = 0; i < d.length; i++) {
      d[i] += (i > e1 ? d[i - e1] * 0.3 : 0) + (i > e2 ? d[i - e2] * 0.22 : 0);
      lp += (d[i] - lp) * 0.42;
      d[i] = lp;
    }
  }), 0.5);
}
/** A few bars from the stands. */
export function play(fade = 3) {
  if (!ctx || !BANDS[band]) return;
  tune();
  hit("band-" + band, { to: "crowd", gain: 0.42, when: 0.7, fade, soft: 0.2, pan: Math.random() * 1.2 - 0.6 });
}

/** Spoken calls, in the phone's own voice. */
export function say(words) {
  try {
    const s = window.speechSynthesis;
    if (!s || !volumes.on) return;
    s.cancel();
    const u = new SpeechSynthesisUtterance(words);
    u.rate = 1.08;
    u.volume = volumes.volume;
    const v = s.getVoices().find((q) => /en-(GB|AU|IN|NZ|ZA)/.test(q.lang));
    if (v) u.voice = v;
    s.speak(u);
  } catch {
    /* no voice on this phone */
  }
}
