/**
 * walk.js: getting about on two feet. Plans a way round the table, puts
 * footprints along it that end exactly where the next shot needs the feet, and
 * says at any moment where the body and both feet are. A foot on the floor
 * never slides. Pure arithmetic, in the same frame as stance.js.
 */
import { EDGE, GROUND, HIP, ANKLE, LEG, SOCKET, lerp, rolled } from "./stance.js";

const PACE = 1.1; // metres a second, unhurried
const STEP = 0.63;
/** As a part of a step: how far ahead of the body a foot lands, and how long
 *  both feet are on the floor. */
const AHEAD = 0.5;
const BOTH = 0.2;
const [START, STOP] = [1.9, 1.15]; // m/s^2
const ROOM = 0.47; // how far the middle of the body keeps from the timber
const TOES = 1.08; // how far the foot has rolled when it leaves, radians
const SOFT = 170;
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
 * @param {object} w     that frame: { X, Y, local, angle, m }; and `about`, to
 *                       walk up to the place anyhow and turn round on it, as
 *                       people do in front of a chair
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
    if (w.about) pts = [[from.x, from.y], ...round(outside([from.x, from.y]), goal).slice(1)];
    if (Math.hypot(goal[0] - from.x, goal[1] - from.y) < 0.75) pts = [pts[0], goal];
    // Cut the corners, three times over.
    for (let k = 0; k < 3; k++) pts = pts.flatMap((p, i) => (i ? [[mix(pts[i - 1][0], p[0], 0.25), mix(pts[i - 1][1], p[1], 0.25)], [mix(pts[i - 1][0], p[0], 0.75), mix(pts[i - 1][1], p[1], 0.75)]] : [p])).concat([pts[pts.length - 1]]);
    pts = pts.map((p) => w.local(...p));
    this.pts = pts;
    this.run = [0];
    for (let i = 1; i < pts.length; i++) this.run.push(this.run[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    /* turning round at the end counts as so much more of the way */
    const gone = this.run[this.run.length - 1];
    this.spin = 0;
    this.tail = 0;
    if (w.about) {
      this.length = gone;
      this.up = up;
      this.last = gone > 0.05 ? this.heading(Math.max(0, gone - 0.3)) : close((from.way - w.angle) * w.m, up.way);
      this.spin = up.way - this.last;
      this.tail = 0.34 * Math.abs(this.spin);
    }
    const L = (this.length = gone + this.tail);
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
    /* and shorter ones while turning on the spot */
    const strides = [];
    if (this.tail) {
      const m = gone > 0.3 ? Math.max(1, Math.round(gone / STEP)) : 0;
      for (let i = 1; i <= m; i++) strides.push((i * gone) / m);
      const k = Math.max(0, Math.round((this.tail - 0.42) / 0.3));
      for (let i = 1; i <= k; i++) strides.push(gone + (i * (this.tail - 0.42)) / k);
    } else for (let i = 1; i <= n; i++) strides.push(i * D);
    for (let i = 1; i <= strides.length; i++) {
      const s = strides[i - 1];
      const foot = (strides.length - i) % 2; // 0 left, 1 right
      const [x, y] = this.at(s);
      const h = this.heading(s);
      const o = foot ? -0.085 : 0.085;
      this.falls.push({ foot, s, at: [x - Math.sin(h) * o, y + Math.cos(h) * o, GROUND + ANKLE], toe: h + (foot ? -0.13 : 0.13) });
    }
    for (const [foot, s] of [[1, L - 0.1], [0, L + 0.2]]) this.falls.push({ foot, s: Math.max(s, 0.02 + 0.02 * this.falls.length), at: up.feet[foot], toe: up.toes[foot] });
    this.falls.forEach((q, i) => {
      const gap = Math.min(D, q.s - (this.falls[i - 1]?.s ?? 0));
      q.on = Math.min(q.s - AHEAD * gap, L - 0.02 - 0.12 * (this.falls.length - 1 - i));
      q.gap = gap;
    });
    this.falls.forEach((q, i, all) => (q.off = i < all.length - 2 ? all[i + 1].on + BOTH * all[i + 1].gap : Infinity));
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
    if (this.tail && s > this.length - this.tail - 0.3) return this.last + this.spin * ramp(s, this.length - this.tail - 0.1, this.length - 0.05);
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
      // On the floor: land on the heel, roll, and leave from the toes. The heel
      // is up well before the foot goes.
      const land = a.on < -1 ? 0 : -0.32 * (1 - ramp(s, a.on, a.on + 0.2 * D));
      const leave = a.off < 1e3 ? TOES * Math.pow(clamp((s - a.off + 0.5 * D) / (0.5 * D), 0, 1), 1.7) * Math.min(1, b ? b.gap / 0.5 : 1) : 0;
      return { at: a.at, toe: a.toe, pitch: land + leave, up: 0 };
    }
    const u = clamp((s - a.off) / (b.on - a.off), 0, 1);
    const big = Math.min(1, b.gap / 0.5);
    const k = smooth(u) * 0.75 + u * 0.25;
    const p = lerp(a.at, b.at, k);
    p[2] += (0.018 + 0.045 * big) * Math.sin(Math.PI * Math.pow(u, 0.75));
    // The toes trail, clear the floor in the middle, and come up for the heel.
    const pitch = TOES * big * (1 - ramp(u, 0, 0.62)) - 0.32 * ramp(u, 0.45, 0.94);
    return { at: p, toe: a.toe + (close(b.toe, a.toe) - a.toe) * smooth(u), pitch, up: Math.sin(Math.PI * u) };
  }

  /** How high the hips can be: over the leg that carries them, which is nearly
   *  straight. So they rise over the standing foot and dip between steps. */
  _height(s, way, side) {
    // Taken a little before and after as well: a body does not drop.
    let z = 0;
    for (const [k, w] of [[-0.24, 0.11], [-0.12, 0.23], [0, 0.32], [0.12, 0.23], [0.24, 0.11]]) z += w * this._over(clamp(s + k * this.step, 0, this.length), way, side);
    return z;
  }
  _over(s, way, side) {
    const [cx, cy] = this.at(s);
    const [x, y] = [cx - Math.sin(way) * side * 0.024, cy + Math.cos(way) * side * 0.024];
    const feet = [this._foot(0, s), this._foot(1, s)];
    let sum = Math.exp(-SOFT * (HIP + 0.006));
    feet.forEach((f, i) => {
      const side = i ? -SOCKET[1] : SOCKET[1];
      const hip = [x + Math.cos(way) * SOCKET[0] - Math.sin(way) * side, y + Math.sin(way) * SOCKET[0] + Math.cos(way) * side];
      const a = rolled(f.at, f.toe, f.pitch);
      const flat = Math.hypot(a[0] - hip[0], a[1] - hip[1]);
      const z = a[2] + Math.sqrt(Math.max(0.2, (LEG * 0.99) ** 2 - flat * flat)) - SOCKET[2] + 0.07 * f.up;
      sum += Math.exp(-SOFT * z);
    });
    return -Math.log(sum) / SOFT;
  }

  /**
   * The whole body `t` seconds in.
   * @returns {object} a pose for bones(), with `swing`: how far each arm is
   *   forward, -1..1, and `going`: 0 standing .. 1 walking
   */
  pose(t) {
    const { up, length: L, step: D } = this;
    const [s, v] = this.gone(t);
    const going = clamp(v / 1.1, 0, 1) * (this.tail ? 1 - ramp(s, L - this.tail - 0.5, L - this.tail + 0.1) : 1);
    const [x, y] = this.at(s);
    const [l, r] = [this._foot(0, s), this._foot(1, s)];
    // One turn of the cycle is two steps; a left foot lands at a peak.
    const phase = (Math.PI * (s - (L - 0.42 - AHEAD * D))) / D;
    const cycle = Math.cos(phase) * going;
    let way = this.heading(s);
    // Turn on the spot first, if the way lies behind.
    way = mix(this.first, way, ramp(s, 0, 0.3));
    const side = Math.sin(phase) * going;
    // Weight goes over the foot that is down.
    const hips = [x - Math.sin(way) * side * 0.024, y + Math.cos(way) * side * 0.024, 0];
    hips[2] = this._height(s, way, side);
    // Into a bend the shoulders and the eyes go first.
    const soon = close(this.heading(Math.min(L, s + 0.35)), way) - way;
    const pose = {
      hips,
      hip: [way - 0.085 * cycle, 1.53, 0.05 * side],
      back: [way + 0.075 * cycle + 0.2 * soon, 1.525 - 0.035 * going, -0.03 * side],
      look: [way + 0.55 * soon, 1.36, 0],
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
