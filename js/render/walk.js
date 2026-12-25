/**
 * walk.js: getting about on two feet. Plans a way round the table, puts
 * footprints along it that end exactly where the next shot needs the feet, and
 * says at any moment where the body and both feet are. A foot on the floor
 * never slides. Pure arithmetic, in the same frame as stance.js.
 */
import { EDGE, GROUND, HIP, ANKLE, lerp } from "./stance.js";

const PACE = 1.28; // metres a second, unhurried
const STEP = 0.64;
const [START, STOP] = [1.9, 1.15]; // m/s^2
const ROOM = 0.34; // how far the middle of the body keeps from the timber
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const mix = (a, b, k) => a + (b - a) * k;
const smooth = (k) => k * k * (3 - 2 * k);
const ramp = (v, a, b) => smooth(clamp((v - a) / (b - a), 0, 1));
/** An angle, whole turns away from `near` at most half a turn. */
const close = (a, near) => near + Math.atan2(Math.sin(a - near), Math.cos(a - near));

/* ------------------------------------------------------- round the table */

const RX = EDGE.x + ROOM;
const RY = EDGE.y + ROOM;

/** Does the way from p to q cut across the table? */
function crosses(p, q) {
  let [a, b] = [0, 1];
  for (const [o, d, r] of [[p[0], q[0] - p[0], RX - 0.012], [p[1], q[1] - p[1], RY - 0.012]]) {
    if (Math.abs(d) < 1e-9) {
      if (Math.abs(o) >= r) return false;
      continue;
    }
    const [s, t] = [(-r - o) / d, (r - o) / d];
    a = Math.max(a, Math.min(s, t));
    b = Math.min(b, Math.max(s, t));
  }
  return b - a > 1e-6;
}
/** The nearest place with room to stand. */
function outside([x, y]) {
  if (Math.abs(x) >= RX || Math.abs(y) >= RY) return [x, y];
  return RX - Math.abs(x) < RY - Math.abs(y) ? [RX * Math.sign(x || 1), y] : [x, RY * Math.sign(y || 1)];
}
/** Shortest way that keeps clear of the table, by its corners. */
function round(from, to) {
  const c = 0.05;
  const at = [from, [RX + c, RY + c], [RX + c, -RY - c], [-RX - c, -RY - c], [-RX - c, RY + c], to];
  const far = (i, j) => (crosses(at[i], at[j]) ? Infinity : Math.hypot(at[i][0] - at[j][0], at[i][1] - at[j][1]));
  const best = [0, 9e9, 9e9, 9e9, 9e9, 9e9];
  const back = [];
  const open = new Set([0, 1, 2, 3, 4, 5]);
  while (open.size) {
    const i = [...open].reduce((a, b) => (best[b] < best[a] ? b : a));
    open.delete(i);
    for (const j of open) if (best[i] + far(i, j) < best[j]) (best[j] = best[i] + far(i, j)), (back[j] = i);
  }
  const list = [];
  for (let i = 5; i !== undefined; i = back[i]) list.unshift(at[i]);
  return list;
}

/* --------------------------------------------------------------- the walk */

/**
 * @param {object} from  { x, y, way, feet, toes } in the world
 * @param {object} up    the standing pose to arrive in, in the frame of the shot
 * @param {object} w     that frame: { X, Y, local, angle, m }
 */
export class Walk {
  constructor(from, up, w) {
    const goal = [w.X(...up.hips), w.Y(...up.hips)];
    const facing = w.angle + up.way * w.m;
    // Come up to the shot from behind, so that the last steps are along it.
    const turn = [Math.cos(facing), Math.sin(facing)];
    const behind = outside([goal[0] - turn[0] * 0.5, goal[1] - turn[1] * 0.5]);
    let pts = [...round(outside([from.x, from.y]), behind), goal];
    pts[0] = [from.x, from.y];
    if (Math.hypot(goal[0] - from.x, goal[1] - from.y) < 0.75) pts = [pts[0], goal];
    // Cut the corners, three times over.
    for (let k = 0; k < 3; k++) pts = pts.flatMap((p, i) => (i ? [[mix(pts[i - 1][0], p[0], 0.25), mix(pts[i - 1][1], p[1], 0.25)], [mix(pts[i - 1][0], p[0], 0.75), mix(pts[i - 1][1], p[1], 0.75)]] : [p])).concat([pts[pts.length - 1]]);
    pts = pts.map((p) => w.local(...p));
    this.pts = pts;
    this.run = [0];
    for (let i = 1; i < pts.length; i++) this.run.push(this.run[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    const L = (this.length = this.run[this.run.length - 1]);
    // How long it takes: gather pace, walk, slow down.
    const top = (this.top = Math.min(PACE, Math.sqrt((2 * L) / (1 / START + 1 / STOP))));
    this.t1 = top / START;
    this.t3 = top / STOP;
    this.t2 = Math.max(0, (L - (top * (this.t1 + this.t3)) / 2) / top);
    this.time = L < 0.03 ? 0 : this.t1 + this.t2 + this.t3;
    this.up = up;
    this.first = close((from.way - w.angle) * w.m, up.way);

    /* footprints: even strides, then two short steps into the stance itself */
    const even = L - 0.42;
    const n = even > 0.3 ? Math.max(1, Math.round(even / STEP)) : 0;
    const D = (this.step = n ? even / n : STEP);
    this.falls = [];
    for (let i = 1; i <= n; i++) {
      const foot = (n - i) % 2; // 0 left, 1 right
      const [x, y] = this.at(i * D);
      const h = this.heading(i * D);
      const o = foot ? -0.085 : 0.085;
      this.falls.push({ foot, s: i * D, at: [x - Math.sin(h) * o, y + Math.cos(h) * o, GROUND + ANKLE], toe: h + (foot ? -0.13 : 0.13) });
    }
    for (const [foot, s] of [[1, L - 0.1], [0, L + 0.2]]) this.falls.push({ foot, s: Math.max(s, 0.02 + 0.02 * this.falls.length), at: up.feet[foot], toe: up.toes[foot] });
    this.falls.forEach((q, i) => {
      const gap = Math.min(D, q.s - (this.falls[i - 1]?.s ?? 0));
      q.on = Math.min(q.s - 0.4 * gap, L - 0.02 - 0.12 * (this.falls.length - 1 - i));
      q.gap = gap;
    });
    this.falls.forEach((q, i, all) => (q.off = i < all.length - 2 ? all[i + 1].on + 0.22 * all[i + 1].gap : Infinity));
    const lead = this.falls[0].foot;
    this.rest = [0, 1].map((foot) => ({ foot, at: from.feet ? from.feet[foot] : null, toe: from.toes?.[foot], on: -9, off: foot === lead ? 0.01 : this.falls[0].on + 0.1 }));
    for (const r of this.rest) {
      if (r.at) continue;
      const h = this.first;
      const o = r.foot ? -0.1 : 0.1;
      r.at = [pts[0][0] - Math.sin(h) * o, pts[0][1] + Math.cos(h) * o, GROUND + ANKLE];
      r.toe = h + (r.foot ? -0.2 : 0.2);
    }
  }

  /** A place on the path. */
  at(s) {
    const { run, pts } = this;
    let i = 1;
    while (i < run.length - 1 && run[i] < s) i++;
    const k = clamp((s - run[i - 1]) / (run[i] - run[i - 1] || 1), 0, 1);
    return [mix(pts[i - 1][0], pts[i][0], k), mix(pts[i - 1][1], pts[i][1], k)];
  }
  /** Which way the path goes there, looking a little ahead. */
  heading(s) {
    const a = this.at(Math.max(0, s - 0.12));
    const b = this.at(Math.min(this.length, s + 0.2));
    const h = Math.hypot(b[0] - a[0], b[1] - a[1]) < 1e-4 ? this.up.way : Math.atan2(b[1] - a[1], b[0] - a[0]);
    return close(h, this.up.way);
  }
  /** Distance gone after `t` seconds, and the speed then. */
  gone(t) {
    const { t1, t2, t3, top, length } = this;
    if (t <= 0) return [0, 0];
    if (t < t1) return [(START * t * t) / 2, START * t];
    if (t < t1 + t2) return [(top * t1) / 2 + top * (t - t1), top];
    const r = t1 + t2 + t3 - t;
    return r > 0 ? [length - (STOP * r * r) / 2, STOP * r] : [length, 0];
  }

  /** One foot, with the body `s` metres along: place, turn, and pitch (heel up
   *  is positive). */
  _foot(foot, s) {
    let a = this.rest[foot];
    let b = null;
    for (const q of this.falls) {
      if (q.foot !== foot) continue;
      if (q.on <= s) a = q;
      else {
        b = q;
        break;
      }
    }
    const D = this.step;
    if (s <= a.off || !b) {
      // On the floor: land on the heel, roll, and leave from the toes.
      const land = a.on < -1 ? 0 : -0.3 * (1 - clamp((s - a.on) / (0.16 * D), 0, 1));
      const leave = a.off < 1e3 ? 0.62 * ramp(s, a.off - 0.3 * D, a.off) : 0;
      return { at: a.at, toe: a.toe, pitch: land + leave };
    }
    const u = clamp((s - a.off) / (b.on - a.off), 0, 1);
    const k = smooth(u) * 0.7 + u * 0.3;
    const p = lerp(a.at, b.at, k);
    p[2] += 0.055 * Math.sin(Math.PI * Math.pow(u, 0.8));
    return { at: p, toe: a.toe + (close(b.toe, a.toe) - a.toe) * smooth(u), pitch: mix(0.62, -0.3, smooth(clamp(u * 1.15, 0, 1))) };
  }

  /**
   * The whole body `t` seconds in.
   * @returns {object} a pose for bones(), with `swing`: how far each arm is
   *   forward, -1..1, and `going`: 0 standing .. 1 walking
   */
  pose(t) {
    const { up, length: L, step: D } = this;
    const [s, v] = this.gone(t);
    const going = clamp(v / 1.1, 0, 1);
    const [x, y] = this.at(s);
    const [l, r] = [this._foot(0, s), this._foot(1, s)];
    // One turn of the cycle is two steps; a left foot lands at a peak.
    const phase = (Math.PI * (s - (L - 0.42 - 0.4 * D))) / D;
    const cycle = Math.cos(phase) * going;
    let way = this.heading(s);
    // Turn on the spot first, if the way lies behind.
    way = mix(this.first, way, ramp(s, 0, 0.3));
    const side = Math.sin(phase) * going;
    const hips = [x, y, HIP - 0.026 - 0.012 * going + 0.014 * Math.cos(2 * phase) * going * -1];
    // Weight goes over the foot that is down.
    hips[0] -= Math.sin(way) * side * 0.018;
    hips[1] += Math.cos(way) * side * 0.018;
    const pose = {
      hips,
      hip: [way - 0.1 * cycle, 1.5, 0.035 * side],
      back: [way + 0.09 * cycle, 1.47 - 0.035 * going, -0.02 * side],
      look: [way, 1.36, 0],
      nod: up.nod,
      way,
    };
    // Come to rest in the standing pose of the shot.
    const e = ramp(s, L - 0.45, L);
    const each = (p, q) => p.map((a, i) => mix(a, q[i], e));
    pose.hips = each(pose.hips, up.hips);
    pose.hip = each(pose.hip, up.hip);
    pose.back = each(pose.back, up.back);
    pose.look = each(pose.look, up.look);
    pose.way = mix(way, up.way, e);
    pose.feet = [l.at, r.at];
    pose.toes = [l.toe, r.toe];
    pose.pitch = [l.pitch, r.pitch];
    pose.swing = -cycle;
    pose.going = going;
    return pose;
  }

  /** Footfalls between two moments: for the ear. */
  heard(t0, t1) {
    const [a, b] = [this.gone(t0)[0], this.gone(t1)[0]];
    return this.falls.filter((q) => q.on > a && q.on <= b).length;
  }
}
