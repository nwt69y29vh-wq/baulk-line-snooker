/**
 * acoustics.js: what a snooker table sounds like, worked out from how things
 * touch. Pure arithmetic: every function fills an array of samples.
 *
 * A snooker ball does not ring. Its lowest note is near 18 kHz, above most
 * people's hearing. What you hear when two balls meet is the air being pushed
 * by two small spheres that change speed in about a third of a millisecond:
 * one dry pulse, then the table and the hall. A rigid sphere of radius a that
 * changes speed radiates its own velocity through a second-order high-pass
 * with its corner at sqrt(2) c / a (Koss and Alfredson, 1973), and the length
 * of the contact (Hertz) decides how bright it is: a soft touch lasts longer
 * and sounds duller.
 */
import { BALL } from "./config.js";

const { R, M } = BALL;
const C = 343; // speed of sound in air, m/s
const TAU = 2 * Math.PI;
const OVER = 4; // worked out at four times the sample rate, then filtered down

/** Phenolic resin, pressed against its like: E / (2 (1 - nu^2)), pascals. */
const STIFF = 3.3e9;
/** How long two balls touch when they meet at `v` m/s, in seconds. */
export function contactTime(v) {
  const squash = Math.pow((15 * (M / 2) * v * v) / (16 * Math.sqrt(R / 2) * STIFF), 0.4);
  return (2.943 * squash) / v;
}

/* --------------------------------------------------------------- tools */

/** Numbers that look random but are the same every time. */
function dice(seed) {
  let s = (seed * 2654435761) >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 4294967296;
  };
}

/** Second-order filters, run in place. */
function filter(x, sr, kind, f, q = Math.SQRT1_2) {
  const w = (TAU * Math.min(f, sr * 0.45)) / sr;
  const [c, a] = [Math.cos(w), Math.sin(w) / (2 * q)];
  const b = kind === "low" ? [(1 - c) / 2, 1 - c, (1 - c) / 2] : kind === "high" ? [(1 + c) / 2, -(1 + c), (1 + c) / 2] : [a, 0, -a];
  const k = 1 / (1 + a);
  let [x1, x2, y1, y2] = [0, 0, 0, 0];
  for (let i = 0; i < x.length; i++) {
    const v = x[i];
    const y = (b[0] * v + b[1] * x1 + b[2] * x2 + 2 * c * y1 - (1 - a) * y2) * k;
    x2 = x1;
    x1 = v;
    y2 = y1;
    y1 = y;
    x[i] = y;
  }
  return x;
}

/** Bring a fine-grained signal down to the output rate. */
function settle(x, sr, out) {
  if (x.length === out.length) return out.set(x), out;
  filter(x, sr * OVER, "low", 17000);
  filter(x, sr * OVER, "low", 17000);
  for (let i = 0; i < out.length; i++) out[i] += x[i * OVER];
  return out;
}

/**
 * How the speed of something changes while it is being pushed: from 0 to 1
 * along the integral of a Hertz pulse.
 */
function push(n, sr, at, time) {
  const u = new Float64Array(n);
  const from = Math.floor(at * sr);
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const t = (i - from) / sr / time;
    if (t > 0 && t < 1) sum += Math.pow(Math.sin(Math.PI * t), 1.5);
    u[i] = sum;
  }
  for (let i = 0; i < n; i++) u[i] /= sum || 1;
  return u;
}
/** The push itself: a smooth hump `time` long with an area of one. */
function pulse(n, sr, at, time) {
  const u = push(n, sr, at, time);
  for (let i = n - 1; i > 0; i--) u[i] = (u[i] - u[i - 1]) * sr;
  u[0] = 0;
  return u;
}
const add = (to, x, gain, delay = 0) => {
  for (let i = Math.max(0, delay); i < to.length; i++) to[i] += x[i - delay] * gain;
};

/** Decaying notes set off by a push: [hertz, loudness, seconds to fade by 1/e]. */
function modes(n, sr, force, list, roll) {
  const y = new Float64Array(n);
  for (const [f, a, tau] of list) {
    // A resonator for each: exact for a decaying sine.
    const r = Math.exp(-1 / (tau * sr));
    const w = (TAU * f) / sr;
    const [c1, c2] = [2 * r * Math.cos(w), -r * r];
    const g = (a * Math.sin(w) * (0.85 + 0.3 * roll())) / sr;
    let [y1, y2] = [0, 0];
    for (let i = 0; i < n; i++) {
      const v = force[i] * g * TAU * f + c1 * y1 + c2 * y2;
      y2 = y1;
      y1 = v;
      y[i] += v;
    }
  }
  return y;
}

/** Scratchy noise under a decaying envelope, between two frequencies. */
function brush(n, sr, at, rise, fall, lo, hi, roll) {
  const y = new Float64Array(n);
  const from = Math.floor(at * sr);
  for (let i = from; i < n; i++) {
    const t = (i - from) / sr;
    y[i] = (roll() * 2 - 1) * Math.min(1, t / rise) * Math.exp(-t / fall);
  }
  filter(y, sr, "low", hi);
  filter(y, sr, "low", hi);
  return filter(y, sr, "high", lo);
}

const loudest = (x) => {
  let p = 1e-9;
  for (const v of x) p = Math.max(p, Math.abs(v));
  return p;
};
/** Scale so that the loudest moment is `to`. */
const level = (x, to) => {
  const k = to / loudest(x);
  for (let i = 0; i < x.length; i++) x[i] *= k;
  return x;
};

/**
 * What the table itself sends back: slate under the cloth a moment later, then
 * cushions and timber. This is where the hollowness of a snooker table comes
 * from. Works on the fine-grained signal.
 */
function table(x, sr, roll, strength = 1) {
  const y = Float64Array.from(x);
  // The bed: cloth keeps the top of it.
  const soft = filter(Float64Array.from(x), sr, "low", 4200, 0.6);
  add(y, soft, 0.72 * strength, Math.round((0.00007 + 0.00006 * roll()) * sr));
  const dull = filter(Float64Array.from(soft), sr, "low", 2300, 0.6);
  for (const [ms, g] of [[1.3, 0.12], [2.2, -0.09], [3.7, 0.1], [5.4, 0.07], [7.6, -0.055], [10.4, 0.05], [13.9, 0.035]])
    add(y, dull, g * strength, Math.round((ms * (0.8 + 0.4 * roll()) * sr) / 1000));
  return y;
}

/* -------------------------------------------------------------- the sounds */

/** Two balls meeting at `v` m/s along the line of centres. */
export function click(v, sr, seed = 1) {
  const roll = dice(seed);
  const n = Math.ceil(0.045 * sr);
  const fine = sr * OVER;
  const N = n * OVER;
  const time = contactTime(v) * 1.12; // heard through a hair of chalk and dust
  const u = filter(push(N, fine, 0.0004, time), fine, "high", (Math.SQRT2 * C) / R / TAU);
  // One ball speeds up as the other slows down, and they are not in quite the
  // same place: what is left is what the gap between them lets through.
  const y = new Float64Array(N);
  const gap = Math.round(((2 * R * (0.72 + 0.2 * roll())) / C) * fine);
  add(y, u, 1);
  add(y, u, -0.8, gap);
  // Each ball gives a little, and knocks on the slate it stands on.
  const force = pulse(N, fine, 0.0004, time);
  add(y, level(modes(N, fine, force, [[640, 0.7, 0.0018], [1130, 1, 0.0014]], roll), loudest(y)), 0.12);
  filter(y, fine, "high", 260);
  return settle(table(y, fine, roll), sr, new Float32Array(n));
}

/**
 * Leather tip on the white. The tip is soft: it stays on the ball for about a
 * millisecond, so the ball itself is almost silent. What you hear is the
 * shaft: a few woody notes, along it and across it, stopped by the hands
 * within a hundredth of a second, and the leather.
 */
export function strike(v, sr, seed = 1) {
  const roll = dice(seed + 40);
  const n = Math.ceil(0.07 * sr);
  const fine = sr * OVER;
  const N = n * OVER;
  const hard = Math.min(1, v / 5);
  const time = 0.00092 * Math.pow(Math.max(0.2, v), -0.17);
  const force = pulse(N, fine, 0.0005, time);
  const wood = modes(N, fine, force, [
    [474, 0.35, 0.006], [662, 0.75, 0.006], [881, 0.95, 0.0052], [1132, 0.95, 0.0044],
    [1468, 2.4, 0.004], [2210, 3.6, 0.0028], [2936, 6 + 5 * hard, 0.0025], [3630, 7 + 7 * hard, 0.0018],
  ], roll);
  const y = level(wood, 1);
  const air = filter(push(N, fine, 0.0005, time), fine, "high", (Math.SQRT2 * C) / R / TAU);
  add(y, level(air, 1), 0.45);
  add(y, level(brush(N, fine, 0.0005, 0.0003, 0.0024, 1100, 4600, roll), 1), 0.22 + 0.14 * hard);
  filter(y, fine, "high", 330);
  return settle(table(y, fine, roll, 0.7), sr, new Float32Array(n));
}

/** Rubber behind cloth: a dull bump, and the timber behind it on a hard shot.
 *  Small speakers lose the bottom of it, so the knock has to carry it. */
export function cushion(v, sr, seed = 1) {
  const roll = dice(seed + 80);
  const n = Math.ceil(0.14 * sr);
  const hard = Math.min(1, v / 4);
  const force = pulse(n, sr, 0.0005, 0.0042 - 0.0017 * hard);
  const y = level(modes(n, sr, force, [[112, 0.8, 0.02], [168, 0.8, 0.017], [254, 0.9, 0.012], [388, 0.9, 0.0085], [570, 0.6 + 0.5 * hard, 0.006], [840, 0.3 + 0.6 * hard, 0.004]], roll), 1);
  // Cloth on cloth.
  add(y, level(brush(n, sr, 0.0004, 0.0012, 0.006, 300, 1900, roll), 1), 0.17 + 0.1 * hard);
  return settle(y, sr, new Float32Array(n));
}

/**
 * Into a pocket: leather and the net take the ball, it runs a hand's breadth
 * down the rails and stops, against another ball if one is there.
 * @param {boolean} full  there is a ball in the pocket already
 */
export function pocket(v, sr, full = false, seed = 1) {
  const roll = dice(seed + 120);
  const n = Math.ceil(0.95 * sr);
  const fine = sr;
  const N = n;
  const hard = Math.min(1, v / 3.5);
  const force = pulse(N, fine, 0.0005, 0.0036 - 0.0014 * hard);
  const y = level(modes(N, fine, force, [[124, 0.9, 0.026], [198, 1, 0.021], [305, 0.95, 0.015], [470, 0.7 + 0.2 * hard, 0.01], [720, 0.4 + 0.4 * hard, 0.006]], roll), 1);
  // The slap of leather.
  add(y, level(brush(N, fine, 0.0004, 0.0006, 0.0075, 220, 1700, roll), 1), 0.3 + 0.2 * hard);
  // Dropping into the net, a tenth of a second on.
  const drop = 0.085 + 0.03 * roll();
  const f2 = pulse(N, fine, drop, 0.007);
  add(y, level(modes(N, fine, f2, [[105, 1, 0.03], [176, 0.9, 0.02], [290, 0.5, 0.013]], roll), 1), 0.34);
  add(y, level(brush(N, fine, drop, 0.004, 0.03, 400, 1900, roll), 1), 0.045);
  // Along the runners: a low murmur that rises a little as it gathers pace.
  const stop = 0.5 + 0.14 * roll();
  const run = new Float64Array(N);
  for (let i = Math.floor((drop + 0.05) * fine); i < stop * fine; i++) {
    const k = (i / fine - drop - 0.05) / (stop - drop - 0.05);
    run[i] = (roll() * 2 - 1) * Math.sin(Math.PI * Math.min(1, k * 1.04)) * (0.35 + 0.65 * k);
  }
  filter(run, fine, "band", 310, 0.8);
  filter(run, fine, "low", 700);
  add(y, level(run, 1), 0.055);
  if (full) {
    const tap = Float64Array.from(click(0.35, sr, seed + 3));
    level(tap, 0.13);
    const s = Math.floor(stop * fine);
    const slow = new Float64Array(N);
    for (let i = 0; i < tap.length && s + i < N; i++) slow[s + i] = tap[i];
    add(y, filter(slow, fine, "low", 2100), 1);
  } else {
    const f3 = pulse(N, fine, stop, 0.004);
    add(y, level(modes(N, fine, f3, [[240, 1, 0.012], [410, 0.6, 0.008]], roll), 1), 0.09);
  }
  return settle(y, sr, new Float32Array(n));
}

/** A ball coming down on the slate through the cloth. */
export function landing(v, sr, seed = 1) {
  const roll = dice(seed + 160);
  const n = Math.ceil(0.12 * sr);
  const fine = sr;
  const N = n;
  const force = pulse(N, fine, 0.0005, 0.0017);
  const y = level(modes(N, fine, force, [[210, 0.8, 0.014], [365, 1, 0.01], [610, 0.8, 0.006], [980, 0.6, 0.004]], roll), 1);
  return settle(y, sr, new Float32Array(n));
}

/** The last seconds of the shot clock: a small dry tick, like a wood block. */
export function tick(sr) {
  const n = Math.ceil(0.07 * sr);
  const y = modes(n, sr, pulse(n, sr, 0.0005, 0.0005), [[1180, 1, 0.009], [2050, 0.6, 0.006], [3300, 0.25, 0.003]], () => 0.5);
  return level(Float32Array.from(y), 1);
}

/** Chalk turned on a leather tip: three or four short dry rubs. */
export function chalking(sr, seed = 1) {
  const roll = dice(seed + 200);
  const n = Math.ceil(1.5 * sr);
  const y = new Float64Array(n);
  let t = 0.03;
  for (let k = 0; k < 4; k++) {
    const long = 0.13 + 0.07 * roll();
    const from = Math.floor(t * sr);
    const m = Math.floor(long * sr);
    // Chalk catches and slips, some hundreds of times a second.
    let grip = 0;
    for (let i = 0; i < m && from + i < n; i++) {
      if (roll() < 520 / sr) grip = 0.4 + 0.6 * roll();
      grip *= 1 - 700 / sr;
      y[from + i] = (roll() * 2 - 1) * (0.25 + grip) * Math.sin((Math.PI * i) / m) ** 0.8 * (0.7 + 0.3 * roll());
    }
    t += long + 0.13 + 0.1 * roll();
  }
  filter(y, sr, "high", 900);
  filter(y, sr, "low", 3400);
  filter(y, sr, "low", 5200);
  return level(Float32Array.from(y), 1);
}

/**
 * A hall with carpet, curtains and a full house: a few early echoes, then a
 * soft tail that is gone in under a second, darker the longer it lasts.
 */
export function hall(sr, seconds = 0.95, seed = 1) {
  const n = Math.ceil(seconds * sr);
  return [0, 1].map((side) => {
    const roll = dice(seed * 7 + side * 31 + 5);
    const y = new Float32Array(n);
    for (let k = 0; k < 9; k++) y[Math.floor((0.009 + 0.052 * Math.pow(roll(), 0.8)) * sr)] += (roll() < 0.5 ? -1 : 1) * (0.25 + 0.5 * roll()) * 0.6;
    let lp = 0;
    let lp2 = 0;
    for (let i = Math.floor(0.014 * sr); i < n; i++) {
      const t = i / sr;
      // The cut-off slides from 3.5 kHz down to 750 Hz.
      const f = 750 + 2700 * Math.exp(-t * 6);
      const k = 1 - Math.exp((-TAU * f) / sr);
      lp += (roll() * 2 - 1 - lp) * k;
      lp2 += (lp - lp2) * k;
      y[i] += lp2 * Math.exp(-t * 8.6) * Math.min(1, (t - 0.014) / 0.02) * 0.55 / Math.sqrt(k);
    }
    // No rumble.
    filter(y, sr, "high", 150);
    return y;
  });
}
export { loudest };
