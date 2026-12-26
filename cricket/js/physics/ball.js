/**
 * ball.js: how a cricket ball flies, bounces and rolls. Nothing here is
 * scripted: a track comes out of gravity, drag, the Magnus force, the side
 * force on a tilted seam, wind, impulses with friction where it lands, and skid
 * before roll on the grass.
 *
 * A ball is { p, v, w, swing, worn }: place, velocity, spin (rad/s) and how the
 * seam is held: swing > 0 moves it toward +x for a ball travelling toward +z.
 * worn: one side is roughed up, so that it swings the other way at pace.
 */
import { BALL, G, PITCH } from "../config.js";
import { add, clamp, cross, dot, len, mix, mul, smooth, unit } from "../core/vec.js";

const { r: R, m: M } = BALL;
const AREA = Math.PI * R * R;
const INERTIA = 0.4 * M * R * R;

/** Drag falls a little as the air round a fast ball turns turbulent. */
export const dragOf = (v) => mix(0.5, 0.4, smooth((v - 24) / 16));
/** Lift against spin, from surface speed over air speed (fit to sports balls). */
export const liftOf = (s) => s / (0.4 + 2.32 * s);
/** A held seam swings best near 70 mph and fades above 85. */
export const swingOf = (v) => 0.28 * smooth((v - 14) / 12) * (1 - 0.72 * smooth((v - 32) / 10));
/** Reverse swing is the other way about: it needs pace. */
export const reverseOf = (v) => 0.2 * smooth((v - 30) / 8);

/** Acceleration of a ball in the air. */
export function pull(b, v, env) {
  const wind = env.wind;
  const a = [v[0] - wind[0], v[1], v[2] - wind[2]];
  const s = len(a);
  const k = (0.5 * env.rho * AREA) / M;
  const out = mul(a, -k * dragOf(s) * s);
  out[1] -= G;
  const wx = cross(b.w, a);
  const ws = len(wx); // |w x v|
  if (ws > 1e-6) {
    const S = (R * ws) / (s * s);
    const l = k * liftOf(S) * s * s;
    out[0] += (wx[0] / ws) * l;
    out[1] += (wx[1] / ws) * l;
    out[2] += (wx[2] / ws) * l;
  }
  if (b.swing) {
    const f = k * env.swing * b.swing * (b.worn ? reverseOf(s) : swingOf(s)) * s * s;
    // across the flight, level: up x v
    const h = Math.hypot(a[0], a[2]) || 1;
    out[0] += (a[2] / h) * f;
    out[2] += (-a[0] / h) * f;
  }
  return out;
}

/** One step through the air (midpoint rule). */
export function fly(b, dt, env) {
  const a1 = pull(b, b.v, env);
  const vm = add(b.v, a1, dt / 2);
  const a2 = pull(b, vm, env);
  b.p = add(b.p, vm, dt);
  b.v = add(b.v, a2, dt);
  const keep = 1 - 0.03 * dt; // spin hardly fades in half a second
  b.w = mul(b.w, keep);
}

/**
 * A knock against a surface. n points out of it, `vs` is how the surface moves
 * where they touch, `inv` one over its effective mass (0 for the ground).
 * Solid sphere: slip is stopped by an impulse of 2/7, or friction gives out.
 * `bite` is what springs back sideways when the ball grips (0 none, 1 all).
 */
export function knock(b, n, e, mu, vs = [0, 0, 0], inv = 0, bite = 0) {
  const arm = mul(n, -R);
  const rel = add(b.v, vs, -1);
  const vn = dot(rel, n);
  if (vn >= 0) return 0;
  const Jn = (-(1 + e) * vn) / (1 / M + inv);
  const slip = add(add(rel, n, -vn), cross(b.w, arm));
  const s = len(slip);
  let J = mul(n, Jn);
  if (s > 1e-6) {
    const stop = ((1 + bite) * s) / (3.5 / M + inv);
    J = add(J, slip, -Math.min(stop, mu * Jn) / s);
  }
  b.v = add(b.v, J, 1 / M);
  b.w = add(b.w, cross(arm, J), 1 / INERTIA);
  return Jn;
}

export const onPitch = (p) => Math.abs(p[0]) < PITCH.width / 2 && Math.abs(p[2]) < PITCH.strip;

/**
 * Land. `luck` is a source of random numbers (or null for what a batter would
 * expect): it decides how the seam lands and how true the surface is.
 */
export function bounce(b, env, luck) {
  const strip = onPitch(b.p);
  const s = strip ? env.pitch : env.outfield;
  const down = -b.v[1];
  const h = Math.hypot(b.v[0], b.v[2]);
  // Hard landings deform the ball and the turf: less of the pace comes back.
  let e = s.e * (1.12 - 0.016 * down);
  let mu = s.mu * (1 - 0.35 * (env.damp || 0));
  let n = [0, 1, 0];
  if (strip) {
    if (luck) {
      e *= 1 + luck.bell() * s.uneven;
      if (b.seam) {
        // The seam digs in and tips the ball one way or the other.
        const kick = clamp(luck.bell() * 0.55 + b.seam, -2.2, 2.2) * s.seam * 0.0155 * smooth((h - 12) / 16);
        const k = h * kick;
        b.v = add(b.v, [b.v[2] / (h || 1), 0, -b.v[0] / (h || 1)], k);
      }
    } else if (b.seam) {
      const k = h * b.seam * 0.35 * s.seam * 0.0155 * smooth((h - 12) / 16);
      b.v = add(b.v, [b.v[2] / (h || 1), 0, -b.v[0] / (h || 1)], k);
    }
  } else if (luck && h > 2) {
    // Outfields are not billiard tables.
    n = unit([luck.bell() * 0.018, 1, luck.bell() * 0.018]);
  }
  // Soft ground gives: the ball digs in and has to climb out of its own dent,
  // which holds it up and makes it sit up.
  const dent = (strip ? s.soft * 0.13 : 0.03) * clamp(down / 7, 0, 1.4);
  if (h > 1) n = unit([n[0] - (b.v[0] / h) * dent, 1, n[2] - (b.v[2] / h) * dent]);
  knock(b, n, clamp(e, 0.08, 0.8), mu, [0, 0, 0], 0, strip ? 0.14 : 0);
  if (strip && s.soft) {
    // ...and some of the pace goes into the ground
    const lose = 1 - s.soft * 0.24;
    b.v[0] *= lose;
    b.v[2] *= lose;
  }
  b.swing = 0;
  b.seam = 0;
}

const EVERY = 1 / 100;
/** Friction of a ball sliding over mown grass. */
const SKID = 0.34;
/**
 * Follow a ball until `stop(t, b)` says so, it comes to rest, or time is up.
 * @returns {Track}
 */
export function trace(ball, env, { t0 = 0, time = 14, dt = 1 / 500, luck = null, stop = null, every = EVERY, wall = null } = {}) {
  const b = { ...ball, p: ball.p.slice(), v: ball.v.slice(), w: ball.w.slice() };
  const track = new Track();
  let t = t0;
  let next = t0 + every;
  let rolling = !!b.rolling;
  track.push(t, b);
  const steps = Math.ceil(time / dt);
  for (let i = 0; i < steps; i++) {
    if (rolling) {
      const s = onPitch(b.p) ? { roll: 0.7, drag: 0.03 } : env.outfield;
      const v = Math.hypot(b.v[0], b.v[2]);
      const a = s.roll + s.drag * v + ((0.5 * env.rho * AREA * 0.45) / M) * v * v;
      const k = Math.max(0, v - a * dt) / (v || 1);
      b.v = [b.v[0] * k, 0, b.v[2] * k];
      // It skids until friction has given it the spin of a rolling ball.
      const [sx, sz] = [b.v[0] + b.w[2] * R, b.v[2] - b.w[0] * R];
      const slip = Math.hypot(sx, sz);
      const f = SKID * G * dt;
      if (slip > 3.5 * f) {
        const [fx, fz] = [(-sx / slip) * f, (-sz / slip) * f];
        b.v[0] += fx;
        b.v[2] += fz;
        b.w = [b.w[0] - (2.5 * fz) / R, b.w[1] * (1 - 2 * dt), b.w[2] + (2.5 * fx) / R];
      } else b.w = [b.v[2] / R, b.w[1] * (1 - 2 * dt), -b.v[0] / R];
      b.p = [b.p[0] + b.v[0] * dt, R, b.p[2] + b.v[2] * dt];
    } else {
      const y0 = b.p[1];
      fly(b, dt, env);
      if (b.p[1] < R && b.v[1] < 0) {
        const k = clamp((y0 - R) / (y0 - b.p[1] || 1), 0, 1);
        const tb = t + dt * k;
        b.p[1] = R;
        track.push(tb, b);
        const hit = -b.v[1];
        bounce(b, env, luck);
        track.bounces.push({ t: tb, p: b.p.slice(), hit, out: b.v.slice(), strip: onPitch(b.p) });
        track.push(tb + 1e-5, b);
        if (b.v[1] < 0.42) {
          rolling = true;
          b.v[1] = 0;
          track.rolls = tb;
        }
      }
    }
    if (wall) wall(b);
    t += dt;
    const end = stop && stop(t, b, track);
    if (t >= next || end) {
      track.push(t, b);
      next += every;
    }
    if (end || (rolling && Math.hypot(b.v[0], b.v[2]) < 0.05)) break;
  }
  track.push(t + 1e-6, b);
  b.rolling = rolling;
  track.last = b;
  return track;
}

/** Where a ball was at any moment, kept as samples. */
export class Track {
  constructor() {
    this.t = [];
    this.p = [];
    this.v = [];
    this.w = [];
    this.bounces = [];
    this.rolls = Infinity;
    this.last = null;
  }
  push(t, b) {
    if (this.t.length && t <= this.t[this.t.length - 1]) return;
    this.t.push(t);
    this.p.push(b.p.slice());
    this.v.push(b.v.slice());
    this.w.push(b.w.slice());
  }
  get start() {
    return this.t[0];
  }
  get end() {
    return this.t[this.t.length - 1];
  }
  index(t) {
    let [a, b] = [0, this.t.length - 1];
    while (b - a > 1) {
      const m = (a + b) >> 1;
      if (this.t[m] <= t) a = m;
      else b = m;
    }
    return a;
  }
  /** Place at a moment: a curve through the samples that respects velocity. */
  at(t) {
    const n = this.t.length - 1;
    if (t <= this.t[0]) return this.p[0].slice();
    if (t >= this.t[n]) return this.p[n].slice();
    const i = this.index(t);
    const h = this.t[i + 1] - this.t[i];
    const k = (t - this.t[i]) / h;
    if (h < 1e-4) return this.p[i].slice();
    const [k2, k3] = [k * k, k * k * k];
    const [a, b, c, d] = [2 * k3 - 3 * k2 + 1, (k3 - 2 * k2 + k) * h, -2 * k3 + 3 * k2, (k3 - k2) * h];
    const [p, q, u, v] = [this.p[i], this.p[i + 1], this.v[i], this.v[i + 1]];
    return [0, 1, 2].map((j) => a * p[j] + b * u[j] + c * q[j] + d * v[j]);
  }
  vel(t) {
    const i = this.index(clamp(t, this.start, this.end));
    const j = Math.min(i + 1, this.t.length - 1);
    const k = clamp((t - this.t[i]) / (this.t[j] - this.t[i] || 1));
    return this.v[i].map((x, c) => mix(x, this.v[j][c], k));
  }
  spin(t) {
    return this.w[this.index(clamp(t, this.start, this.end))];
  }
  /** The whole state at a moment, to carry on from. */
  state(t) {
    return { p: this.at(t), v: this.vel(t), w: this.spin(t).slice(), swing: 0, seam: 0, rolling: t > this.rolls };
  }
  /** First moment the ball reaches z going away from the bowler; null if never. */
  when(z, from = -Infinity) {
    for (let i = 1; i < this.t.length; i++) {
      if (this.t[i] < from) continue;
      const [a, b] = [this.p[i - 1][2], this.p[i][2]];
      if (a < z && b >= z) return this.t[i - 1] + ((z - a) / (b - a)) * (this.t[i] - this.t[i - 1]);
    }
    return null;
  }
  /** Cut everything after t. */
  cut(t) {
    const p = this.at(t);
    const v = this.vel(t);
    const w = this.spin(t).slice();
    const i = this.index(t) + 1;
    for (const l of [this.t, this.p, this.v, this.w]) l.length = i;
    this.push(t, { p, v, w });
    this.bounces = this.bounces.filter((b) => b.t <= t);
    if (this.rolls > t) this.rolls = Infinity;
    return this;
  }
  /** Carry on with another track. */
  join(o) {
    for (let i = 0; i < o.t.length; i++) this.push(Math.max(o.t[i], this.end + 1e-5), { p: o.p[i], v: o.v[i], w: o.w[i] });
    this.bounces.push(...o.bounces);
    if (o.rolls < Infinity) this.rolls = o.rolls;
    this.last = o.last;
    return this;
  }
}

/** Air and ground for a match, from the menu's choices. */
export function environment({ pitch, weather, outfield }) {
  const a = (weather.windDir ?? 0.9) + 0;
  return {
    rho: weather.rho,
    swing: weather.swing,
    damp: weather.damp,
    wind: [Math.sin(a) * weather.wind, 0, Math.cos(a) * weather.wind],
    pitch: { ...pitch, e: pitch.e * (1 - 0.06 * weather.damp), mu: pitch.mu * (1 - 0.3 * weather.damp) },
    outfield: { ...outfield, roll: outfield.roll * (1 + 0.5 * weather.damp), drag: outfield.drag * (1 + 0.35 * weather.damp) },
  };
}
