/**
 * stance.js: how a body has to stand to play a shot. Given where the hands
 * hold the cue and where the table is, it looks for the pose that a player
 * would take: chin over the cue, bridge arm nearly straight, elbow above the
 * grip, feet on the floor and nothing inside the table. Pure arithmetic: no
 * drawing here.
 *
 * Everything is in the frame of the shot: x along it, y to the player's left,
 * z up from the cloth, from the point where the tip meets the ball.
 */
import { TABLE } from "../config.js";
import data from "./player-data.js";

const { HL, HW, railTop, height } = TABLE;
export const GROUND = -height;
/** Outer edge of the timber. */
export const EDGE = { x: HL + 0.155, y: HW + 0.155 };

/* ------------------------------------------------------------ vector kit */
export const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const len = (a) => Math.hypot(a[0], a[1], a[2]);
export const unit = (a) => {
  const l = len(a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
export const lerp = (a, b, k) => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const mix = (a, b, k) => a + (b - a) * k;
/** Rotations are 9 numbers, rows first. */
export const turn = (m, v) => [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]];
const columns = (a, b, c) => [a[0], b[0], c[0], a[1], b[1], c[1], a[2], b[2], c[2]];
const timesT = (a, b) => {
  const o = new Array(9);
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) o[r * 3 + c] = a[r * 3] * b[c * 3] + a[r * 3 + 1] * b[c * 3 + 1] + a[r * 3 + 2] * b[c * 3 + 2];
  return o;
};
/** Halfway (or any way) between two rotations, by blending and squaring up. */
export function between(a, b, k) {
  const x = unit([mix(a[0], b[0], k), mix(a[3], b[3], k), mix(a[6], b[6], k)]);
  let z = [mix(a[2], b[2], k), mix(a[5], b[5], k), mix(a[8], b[8], k)];
  const y = unit(cross(z, x));
  z = cross(x, y);
  return columns(x, y, z);
}

/**
 * The way a trunk faces: `way` the heading of the spine, `up` its slope (0
 * lying along the shot, pi/2 upright), `roll` raises the right shoulder.
 */
export function facing(way, up, roll) {
  const [ct, st, cf, sf] = [Math.cos(up), Math.sin(up), Math.cos(way), Math.sin(way)];
  const u = [ct * cf, ct * sf, st];
  const f = [st * cf, st * sf, -ct];
  const l = [-sf, cf, 0];
  const [c, s] = [Math.cos(roll), Math.sin(roll)];
  return columns([f[0] * c - l[0] * s, f[1] * c - l[1] * s, f[2] * c - l[2] * s], [l[0] * c + f[0] * s, l[1] * c + f[1] * s, l[2] * c + f[2] * s], u);
}

/* -------------------------------------------------------------- the body */

const at = data.at;
const NAMES = data.bones;
const UPPER = len(sub(at.foreR, at.armR));
const FORE = len(sub(at.handR, at.foreR));
const THIGH = len(sub(at.shinR, at.thighR));
const SHIN = len(sub(at.footR, at.shinR));
const NECK = len(sub(at.head, at.neck));
const EYES = [data.eye[0] - at.head[0], 0, data.eye[2] - at.head[2]];
export const REACH = UPPER + FORE;
/** Height of the hips and the ankles of somebody standing. */
export const HIP = at.hips[2] + GROUND;
export const ANKLE = at.footR[2];
/** From the hip joint to the ankle with the knee straight, and where that
 *  joint is from the middle of the hips. */
export const LEG = THIGH + SHIN;
export const SOCKET = sub(at.thighL, at.hips);

/** Where the ankle is when a foot that stands at `foot` rolls on its toes
 *  (pitch above 0) or on its heel (below). */
export function rolled(foot, toe, pitch) {
  if (!pitch) return foot;
  const b = pitch > 0 ? 0.135 : -0.05;
  const h = ANKLE - 0.012;
  const [cp, sp] = [Math.cos(pitch), Math.sin(pitch)];
  const on = b - b * cp + h * sp;
  return [foot[0] + Math.cos(toe) * on, foot[1] + Math.sin(toe) * on, foot[2] + b * sp + h * (cp - 1)];
}

/** Where the joints of the trunk are, from the hips up. */
function trunk(hips, Rh, Rc) {
  const Rw = between(Rh, Rc, 0.5);
  const waist = add(hips, turn(Rh, sub(at.waist, at.hips)));
  const chest = add(waist, turn(Rw, sub(at.chest, at.waist)));
  const on = (p) => add(chest, turn(Rc, sub(p, at.chest)));
  return { Rw, waist, chest, on, neck: on(at.neck) };
}

/** Outline of the dressed trunk, by height at rest: middle (forward of the
 *  spine's origin), half its depth, half its width. */
export const GIRTH = [
  [0.84, 0.03, 0.1, 0.185],
  [0.92, 0.025, 0.125, 0.186],
  [1.0, 0.029, 0.142, 0.177],
  [1.1, 0.04, 0.132, 0.157],
  [1.2, 0.039, 0.133, 0.15],
  [1.3, 0.035, 0.137, 0.165],
  [1.4, 0.026, 0.132, 0.16],
  [1.47, 0.022, 0.115, 0.15],
  [1.54, 0.02, 0.085, 0.1],
];
/** How deep a point is in the trunk, metres, with `room` to spare; 0 outside.
 *  `form` is the outline of this body. */
function within(p, room, hips, Rh, t, Rc, form = GIRTH) {
  // Which stretch of the spine it lies beside: try from the top.
  let q = turnT(Rc, sub(p, t.chest));
  let h = q[2] + at.chest[2];
  let o = at.chest;
  if (h < 1.21) {
    q = turnT(t.Rw, sub(p, t.waist));
    h = q[2] + at.waist[2];
    o = at.waist;
    if (h < 1.06) {
      q = turnT(Rh, sub(p, hips));
      h = q[2] + at.hips[2];
      o = at.hips;
    }
  }
  if (h <= form[0][0] || h >= 1.56) return 0;
  let i = 0;
  while (i < form.length - 2 && h > form[i + 1][0]) i++;
  const k = clamp((h - form[i][0]) / (form[i + 1][0] - form[i][0]), 0, 1);
  const g = (c) => mix(form[i][c], form[i + 1][c], k);
  const [a, b] = [g(2) + room, g(3) + room];
  const e = Math.hypot((q[0] + o[0] - g(1)) / a, q[1] / b);
  return e < 1 ? (1 - e) * Math.min(a, b) : 0;
}
const turnT = (m, v) => [m[0] * v[0] + m[3] * v[1] + m[6] * v[2], m[1] * v[0] + m[4] * v[1] + m[7] * v[2], m[2] * v[0] + m[5] * v[1] + m[8] * v[2]];
/**
 * How far a stick has to go sideways, away from the middle of a body, to be
 * clear of it: for the moments between two poses, which nobody solved for.
 * @param {number[]} tip, way  its front end, and which way that points
 * @param {number} side  1 to the left of the body, -1 to the right
 */
export function sideways(pose, form, tip, way, a, b, room, side) {
  const Rh = facing(...pose.hip);
  const Rc = facing(...pose.back);
  const t = trunk(pose.hips, Rh, Rc);
  const out = turn(Rc, [0, side, 0]);
  const l = Math.hypot(out[0], out[1]) || 1;
  const left = [out[0] / l, out[1] / l, 0];
  let push = 0;
  for (let it = 0; it < 7; it++) {
    let deep = 0;
    for (let s = a; s <= b; s += 0.07) deep = Math.max(deep, within(add(add(tip, way, -s), left, push), room, pose.hips, Rh, t, Rc, form));
    if (deep < 0.002) break;
    push += deep + 0.008;
  }
  return [left[0] * push, left[1] * push, 0];
}

/** How deep a point is in a limb from a to b, so thick at its ends. */
const deepIn = (p, a, b, ra, rb) => {
  const d = sub(b, a);
  const t = clamp(dot(sub(p, a), d) / (dot(d, d) || 1), 0, 1);
  return mix(ra, rb, t) - len(sub(p, add(a, d, t)));
};
/**
 * How deep a stick is in the person who carries it, added up along it.
 * @param {object} seen  what `bones` returned for this pose
 * @param {object} arms  what it was given
 * @param {object} stick  tip, way, from, to, r; `hold`, where along it the hand
 *   is, and `side`, whose hand
 */
export function tangle(pose, form, seen, arms, { tip, way, from, to, r, hold, side }) {
  const Rh = facing(...pose.hip);
  const Rc = facing(...pose.back);
  const t = trunk(pose.hips, Rh, Rc);
  let sum = 0;
  for (let s = from; s <= to; s += 0.06) {
    const p = add(tip, way, -s);
    let d = within(p, r + 0.008, pose.hips, Rh, t, Rc, form);
    d = Math.max(d, 0.125 + r - len(sub(p, add(seen.head, [0.01, 0, 0.07]))));
    for (const k of "LR") {
      const own = k === side ? 0.35 + 0.65 * smooth3((Math.abs(s - hold) - 0.01) / 0.04) : 1;
      if (own) d = Math.max(d, (r + deepIn(p, seen["elbow" + k], arms["wrist" + k], 0.068, 0.05)) * own);
      d = Math.max(d, r + deepIn(p, seen["shoulder" + k], seen["elbow" + k], 0.076, 0.068));
      const i = k === "L" ? 0 : 1;
      const hip = add(pose.hips, turn(Rh, sub(at["thigh" + k], at.hips)));
      d = Math.max(d, r + deepIn(p, hip, seen["knee" + k], 0.1, 0.078), r + deepIn(p, seen["knee" + k], pose.feet[i], 0.078, 0.066));
    }
    sum += Math.max(0, d);
  }
  return sum;
}
const smooth3 = (k) => ((k = clamp(k, 0, 1)), k * k * (3 - 2 * k));

/** Room for the cue itself and a sleeve's crease, and for the hand round it. */
const CUE_ROOM = 0.024;
const HAND_ROOM = 0.052;

/**
 * Find the pose.
 * @param {object} w
 *   hold     how far behind the tip the back hand is
 *   bridge   where the front wrist is
 *   elbow    where the back elbow is, or else
 *   wrist    where the back wrist is, with the elbow free
 *   cue(x)   height of the cue's axis there
 *   inside(x, y)  how far a point is inside the table's outline, metres
 *   pen(p, r)  how deep a ball of radius r at p is in the table or its balls
 *   stick    [from, way, length] of a rest, to be kept out of the body
 *   eyes     how far behind the tip the eyes are
 *   lift     how high the eyes are above the cue
 *   low      slope of the back that feels natural, radians
 *   throat, girth, rod  extra room between the body and the cue, or a rest
 *   fat, leg   the same between trunk or legs and the table
 *   more     how much longer the cue is than usual
 * @returns {object} the pose, with `strain`: 0 is comfortable, over 1 is not possible
 */
export function solve(w) {
  const { bridge, elbow, cue, inside } = w;
  const pen = w.pen ?? (() => 0);
  const form = w.form ?? GIRTH;
  const eyeX = -w.eyes;
  const start = eyeX - 0.72;
  const r = [];
  const cost = (v) => {
    const [hx, hy, hz, ha, hb, hc, ca, cb, cc, ex, ez, ey] = v;
    r.length = 0;
    const hips = [hx, hy, hz];
    const Rh = facing(ha, hb, hc);
    const Rc = facing(ca, cb, cc);
    const t = trunk(hips, Rh, Rc);
    /* the head: over the cue, looking along it */
    const eyes = [eyeX - ex, ey, cue(eyeX - ex) + w.lift + ez];
    const head = sub(eyes, turn(facing(-ey * 0.6, 1.33, 0), EYES));
    const n = sub(head, t.neck);
    r.push((len(n) - NECK) * 16);
    r.push(Math.max(0, 0.5 - dot(unit(n), turn(Rc, [0, 0, 1]))) * 0.8);
    r.push(Math.max(0, -n[2]) * 6, n[1] * 2.2);
    r.push(ex * 0.6, ez * 1.6, Math.min(0, ez) * 12, ey * (w.elbow ? 8 : 0.7));
    /* the arms */
    const sl = t.on(at.armL);
    const sr = t.on(at.armR);
    const dl = len(sub(bridge, sl));
    r.push(Math.max(0, dl - REACH * 1.05) * 16, Math.max(0, REACH * 0.96 - dl) * 4);
    if (elbow) {
      const dr = len(sub(elbow, sr));
      r.push(Math.max(0, dr - UPPER * 1.12) * 16, Math.max(0, UPPER * 0.98 - dr) * 6);
    } else {
      const dr = len(sub(w.wrist, sr));
      r.push(Math.max(0, dr - REACH * 1.02) * 16, Math.max(0, 0.36 - dr) * 3);
    }
    r.push(Math.max(0, 0.03 - sl[2]) * 6);
    /* the cue runs past the body, never through it */
    for (let i = 0; i < 14; i++) {
      const s = mix(w.eyes + 0.02, w.hold + 0.3, i / 13);
      const p = [-s, w.beside ?? 0, cue(-s)];
      const hand = (s > w.hold - 0.2 ? HAND_ROOM : CUE_ROOM) + (w.girth ?? 0);
      r.push(within(p, hand, hips, Rh, t, Rc, form) * 10);
    }
    for (const k of [0, 0.5, 1]) {
      const p = lerp(t.neck, head, k);
      r.push(Math.max(0, 0.094 + (w.throat ?? 0) - Math.hypot(p[1], p[2] - cue(p[0]))) * 10);
    }
    if (w.stick) {
      const [from, way, long] = w.stick;
      for (let i = 0; i < 9; i++) r.push(within(add(from, way, long * (0.42 + (0.58 * i) / 8)), 0.03 + (w.rod ?? 0), hips, Rh, t, Rc, form) * 10);
    }
    /* nothing may be inside the table: the front of the trunk, by its outline */
    for (const [h, mid, deep, wide] of form) {
      if (h > 1.45) break;
      const [o, R, base] = h < 1.06 ? [hips, Rh, at.hips] : h < 1.21 ? [t.waist, t.Rw, at.waist] : [t.chest, Rc, at.chest];
      for (const [a, b] of [[1, 0], [0.74, 0.7], [0.74, -0.7]]) r.push(pen(add(o, turn(R, [mid + deep * a - base[0], wide * b, h - base[2]])), 0.008 + (w.fat ?? 0)) * 13);
    }
    r.push(pen(sl, 0.082) * 11, pen(sr, 0.078) * 8);
    // The bridge arm, nearly straight, over cushion and balls.
    for (const k of [0.3, 0.55, 0.8]) r.push(pen(lerp(bridge, sl, k), 0.05 + 0.026 * k) * 14);
    // Legs stand against the table, not in it.
    const thighs = [at.thighL, at.thighR].map((p) => add(hips, turn(Rh, sub(p, at.hips))));
    for (const p of thighs) {
      const foot = [p[0] - 0.02, p[1], GROUND + ANKLE];
      for (const k of [0.06, 0.18, 0.32]) r.push(pen(lerp(p, foot, k), 0.102 - 0.05 * k + (w.leg ?? 0)) * 13);
    }
    /* what feels natural */
    r.push((hz - (at.hips[2] + GROUND) + 0.06) * 1.5);
    r.push(Math.max(0, hz - at.hips[2] - GROUND) * 20);
    r.push((hy - 0.2) * 0.25, (hx - start) * 0.12);
    // With the rest, stand so that the arms need not cross.
    if (!elbow) r.push(Math.max(0, 0.1 - hy) * 0.45);
    r.push((cb - w.low) * 0.16, (cc - 0.22) * 0.4, ca * 0.05);
    r.push((hb - 0.72) * 0.1, hc * 0.2);
    const d = Math.atan2(Math.sin(ha - ca), Math.cos(ha - ca));
    r.push(Math.max(0, Math.abs(d) - 0.35) * 0.9, d * 0.06);
    r.push(Math.max(0, Math.abs(hb - cb) - 0.95) * 1.2);
    r.push(Math.max(0, -cb - 0.05) * 1.5, Math.max(0, Math.abs(cc) - 0.55) * 1.5);
    let s = 0;
    for (const x of r) s += x * x;
    return s;
  };

  /* Start from how most shots are played; if that is not comfortable, from the
     nearest places round the table where a player could stand. */
  const hz = at.hips[2] + GROUND;
  const ey = elbow ? 0 : 0.2;
  const starts = [[eyeX - 0.56, 0.3, hz - 0.03, -0.49, 0.97, 0, -0.53, 0.02, 0.16, 0, 0.04, ey]];
  starts.push([eyeX - 0.6, 0.42, hz - 0.05, -0.9, 0.95, 0, -0.95, 0.1, 0.1, 0, 0.03, ey]);
  for (const [x, y] of [[start, 0.2], ...(w.sides?.(start, 0.2) ?? [])]) {
    const way = Math.atan2(-y * 0.8, eyeX - x);
    starts.push([x, y, hz - 0.06, way, 0.75, 0, way * 0.7, w.low, 0.2, 0, 0.01, elbow ? 0 : clamp(y, -0.5, 0.5)]);
  }
  let best = null;
  // Only a little different from the last time: go on from there.
  const { last } = w;
  if (last) starts.unshift(last.v);
  for (const s of starts) {
    const v = descend(cost, r, s.slice());
    const c = cost(v);
    if (!best || c < best.c) best = { v, c };
    if (best.c < (last ? Math.max(0.032, last.c * 1.5 + 0.03) : 0.032)) break;
  }
  const [hx, hy, , ha, hb, hc, ca, cb, cc, ex, ez, eyeY] = best.v;
  if (w.trace) {
    cost(best.v);
    w.trace(r.slice(), best.v);
  }
  const pose = {
    strain: Math.sqrt(best.c) / 0.42,
    hips: [hx, hy, best.v[2]],
    hip: [ha, hb, hc],
    back: [ca, cb, cc],
    look: [-eyeY * 0.6, 1.33, 0],
    way: ha,
    solved: best,
  };
  const eyes = [eyeX - ex, eyeY, cue(eyeX - ex) + w.lift + ez];
  const head = sub(eyes, turn(facing(...pose.look), EYES));
  pose.nod = unit(sub(head, trunk(pose.hips, facing(...pose.hip), facing(...pose.back)).neck));
  plant(pose, inside, w.tread);
  return pose;
}

/** Levenberg-Marquardt with slopes taken by small steps. */
function descend(cost, r, v) {
  const n = v.length;
  let lambda = 0.01;
  let c = cost(v);
  const J = Array.from({ length: n }, () => new Float64Array(r.length));
  const A = Array.from({ length: n }, () => new Float64Array(n));
  const g = new Float64Array(n);
  let slow = 0;
  for (let it = 0; it < 26; it++) {
    const r0 = Float64Array.from(r);
    const rows = r0.length;
    for (let j = 0; j < n; j++) {
      const kept = v[j];
      v[j] += 1e-4;
      cost(v);
      v[j] = kept;
      const a = J[j];
      for (let i = 0; i < rows; i++) a[i] = (r[i] - r0[i]) * 1e4;
    }
    for (let j = 0; j < n; j++) {
      const a = J[j];
      for (let k = 0; k <= j; k++) {
        const b = J[k];
        let x = 0;
        for (let i = 0; i < rows; i++) x += a[i] * b[i];
        A[j][k] = A[k][j] = x;
      }
      let x = 0;
      for (let i = 0; i < rows; i++) x += a[i] * r0[i];
      g[j] = x;
    }
    let better = false;
    let gain = 0;
    for (let t = 0; t < 5 && !better; t++) {
      const d = linear(A.map((row, i) => Array.from(row, (x, j) => (i === j ? x * (1 + lambda) + 1e-6 : x))), Array.from(g));
      const size = Math.max(...d.map(Math.abs));
      const k = size > 0.35 ? 0.35 / size : 1;
      const u = v.map((x, i) => x - d[i] * k);
      const cu = cost(u);
      if (cu < c) {
        better = true;
        gain = c - cu;
        v = u;
        c = cu;
        lambda = Math.max(1e-5, lambda * 0.3);
      } else lambda *= 6;
    }
    // Further steps would move nobody by a millimetre.
    slow = gain < 2e-4 + c * 2e-3 ? slow + 1 : 0;
    if (!better || slow > 1 || gain < 1e-6) break;
    cost(v);
  }
  return v;
}
function linear(A, b) {
  const n = b.length;
  const M = A.map((r, i) => [...r, b[i]]);
  for (let i = 0; i < n; i++) {
    let p = i;
    for (let k = i + 1; k < n; k++) if (Math.abs(M[k][i]) > Math.abs(M[p][i])) p = k;
    [M[i], M[p]] = [M[p], M[i]];
    for (let k = i + 1; k < n; k++) {
      const f = M[k][i] / M[i][i];
      if (f) for (let j = i; j <= n; j++) M[k][j] -= f * M[i][j];
    }
  }
  const x = new Array(n);
  for (let i = n - 1; i >= 0; i--) {
    let s = M[i][n];
    for (let j = i + 1; j < n; j++) s -= M[i][j] * x[j];
    x[i] = s / M[i][i];
  }
  return x;
}

/** Put the feet down: right one back and on the line of the shot, under the
 *  cue; left one forward and out, so that the hips clear the cue. */
export function plant(pose, inside, tread = (x, y, toe) => (toe ? -1 : inside(x, y) + 0.075)) {
  const { hips } = pose;
  const put = (x, y) => {
    let p = [x, y, GROUND + ANKLE];
    // Toes may go under the table's edge, ankles may not.
    for (let i = 0; i < 24; i++) {
      const deep = tread(p[0], p[1]);
      if (deep <= 0) break;
      const e = 1e-3;
      const gx = (tread(p[0] + e, p[1]) - tread(p[0] - e, p[1])) / (2 * e);
      const gy = (tread(p[0], p[1] + e) - tread(p[0], p[1] - e)) / (2 * e);
      p = [p[0] - gx * deep, p[1] - gy * deep, p[2]];
    }
    return p;
  };
  const way = clamp(pose.way, -0.9, 0.9);
  const [c, s] = [Math.cos(way), Math.sin(way)];
  const right = [hips[0] - c * 0.12 - s * 0.14, hips[1] - s * 0.12 - c * 0.14];
  // As near the line as the leg goes comfortably.
  right[1] = clamp(0.05, right[1] - 0.13, right[1] + 0.05);
  pose.feet = [put(hips[0] + c * 0.2 - s * 0.17, hips[1] + s * 0.2 + c * 0.17), put(...right)];
  // Toes turn a little further out, or in, rather than into a table leg.
  pose.toes = [clamp(way, -0.4, 0.4) + 0.42, clamp(way, -0.4, 0.4) - 0.2].map((a, i) => {
    let best = a;
    let least = Infinity;
    for (let k = -8; k <= 8; k++) {
      const t = a + k * 0.12;
      const deep = Math.max(...[0.1, 0.2].map((r) => tread(pose.feet[i][0] + Math.cos(t) * r, pose.feet[i][1] + Math.sin(t) * r, true)));
      const c = Math.max(0, deep) * 40 + Math.abs(k) * 0.12;
      if (c < least) (least = c), (best = t);
    }
    return best;
  });
}

/** On the same feet, but upright and looking on. */
export function rise(pose, inside) {
  const [a, b] = pose.feet;
  const mid = lerp(a, b, 0.5);
  let hips = [mid[0] - 0.03, mid[1], HIP - 0.012];
  const deep = inside(hips[0], hips[1]) + 0.21;
  if (deep > 0) {
    const away = unit([hips[0] - pose.hips[0] - Math.cos(pose.way), hips[1] - pose.hips[1] - Math.sin(pose.way), 0]);
    hips = add(hips, away, Math.min(0.26, deep));
  }
  const way = clamp(pose.way, -1.1, 1.1) * 0.6;
  return { hips, hip: [way, 1.52, 0.02], back: [way * 0.8, 1.48, -0.015], look: [0, 1.3, 0], nod: unit([0.33, 0, 1]), feet: pose.feet, toes: pose.toes, way };
}

/** Somebody standing about, facing along x. */
export function idle() {
  const at = GROUND + ANKLE;
  return { hips: [0, -0.028, HIP + 0.001], hip: [0, 1.54, 0.045], back: [0, 1.51, -0.03], look: [0, 1.34, 0], nod: unit([0.3, 0, 1]), feet: [[0.09, 0.12, at], [-0.03, -0.09, at]], toes: [0.32, -0.16], way: 0 };
}

/** Part of the way from one pose to another. */
export function blend(a, b, k) {
  const each = (p, q) => p.map((x, i) => mix(x, q[i], k));
  return { hips: each(a.hips, b.hips), hip: each(a.hip, b.hip), back: each(a.back, b.back), look: each(a.look, b.look), nod: unit(each(a.nod, b.nod)), feet: a.feet, toes: a.toes, pitch: a.pitch };
}

/* ------------------------------------------------------------- the bones */

const F0 = {};
{
  const chain = (name, a, b, ref) => (F0[name] = columns(...basis(sub(at[b], at[a]), ref)));
  for (const s of "LR") {
    chain("collar" + s, "collar" + s, "arm" + s, [0, 0, 1]);
    const hinge = cross(sub(at["fore" + s], at["arm" + s]), sub(at["hand" + s], at["fore" + s]));
    chain("arm" + s, "arm" + s, "fore" + s, hinge);
    chain("fore" + s, "fore" + s, "hand" + s, hinge);
    chain("thigh" + s, "thigh" + s, "shin" + s, [1, 0, 0]);
    chain("shin" + s, "shin" + s, "foot" + s, [1, 0, 0]);
    chain("foot" + s, "foot" + s, "toe" + s, [0, 0, 1]);
  }
  chain("neck", "neck", "head", [0, 1, 0]);
}
function basis(d, ref) {
  const e1 = unit(d);
  const e2 = unit(add(ref, e1, -dot(ref, e1)));
  return [e1, e2, cross(e1, e2)];
}

/** The middle joint of a limb with two bones, bent toward `pole`. */
export function bend(a, c, l1, l2, pole) {
  const v = sub(c, a);
  const D = Math.min(len(v), (l1 + l2) * 0.9995);
  const d = unit(v);
  const x = (l1 * l1 - l2 * l2 + D * D) / (2 * D);
  const h = Math.sqrt(Math.max(0, l1 * l1 - x * x));
  const p = unit(add(pole, d, -dot(pole, d)));
  return add(add(a, d, (x * len(v)) / D), p, h);
}

/**
 * The middle joint of a limb that may not go into the table: the bend turns
 * round the line from end to end, no further than it has to.
 * @param {(p: number[], r: number) => number} pen  how deep a ball of radius r is
 * @param {number[]} thick  radius at the top, the middle joint and the end
 */
function limb(a, c, l1, l2, pole, pen, [r0, r1, r2]) {
  const b = bend(a, c, l1, l2, pole);
  if (!pen) return b;
  const deep = (q) => {
    let s = 0;
    for (const t of [0.3, 0.55, 0.8, 1]) s += pen(lerp(a, q, t), mix(r0, r1, t));
    for (const t of [0.2, 0.45, 0.7, 0.9]) s += pen(lerp(q, c, t), mix(r1, r2, t));
    return s;
  };
  if (deep(b) < 5e-4) return b;
  const axis = unit(sub(c, a));
  const mid = add(a, axis, dot(sub(b, a), axis));
  const v = sub(b, mid);
  const w = cross(axis, v);
  const turned = (f) => add(add(mid, v, Math.cos(f)), w, Math.sin(f));
  const cost = (f) => deep(turned(f)) * 60 + Math.abs(f) * 0.2;
  let best = 0;
  let least = cost(0);
  for (let k = 1; k <= 20; k++)
    for (const f of [k * 0.1, -k * 0.1]) {
      const x = cost(f);
      if (x < least) (least = x), (best = f);
    }
  for (let step = 0.05; step > 0.003; step /= 2)
    for (const f of [best + step, best - step]) {
      const x = cost(f);
      if (x < least) (least = x), (best = f);
    }
  return turned(best);
}

/**
 * Turn a pose into one matrix for every bone.
 * @param {object} pose  hips, hip, back, look, nod, feet, toes
 * @param {object} arms  wristL, wristR, poleL, poleR: which way the elbows point;
 *                       elbowR, sure: where the right one is, and how firmly;
 *                       pen: how deep a ball of some radius is in the table
 * @param {Float32Array} out  12 numbers a bone, rows first: rest to posed
 */
export function bones(pose, arms, out) {
  const Rh = facing(...pose.hip);
  const Rc = facing(...pose.back);
  const look = facing(...pose.look);
  const t = trunk(pose.hips, Rh, Rc);
  const put = (name, from, R, stretch = 1, axis = null) => {
    const i = NAMES.indexOf(name) * 12;
    let M = R;
    if (stretch !== 1) {
      // Longer along the bone only.
      M = R.slice();
      const e = axis;
      const Re = turn(R, e);
      for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) M[r * 3 + c] += Re[r] * e[c] * (stretch - 1);
    }
    const a = at[name];
    const p = sub(from, turn(M, a));
    for (let r = 0; r < 3; r++) {
      out[i + r * 4] = M[r * 3];
      out[i + r * 4 + 1] = M[r * 3 + 1];
      out[i + r * 4 + 2] = M[r * 3 + 2];
      out[i + r * 4 + 3] = p[r];
    }
  };
  /** A bone laid from one joint to the next. */
  const lay = (name, from, to, ref, natural) => {
    const d = sub(to, from);
    const E = columns(...basis(d, ref));
    const rest = F0[name];
    put(name, from, timesT(E, rest), natural ? len(d) / natural : 1, natural ? [rest[0], rest[3], rest[6]] : null);
  };
  put("hips", pose.hips, Rh);
  put("waist", t.waist, t.Rw);
  put("chest", t.chest, Rc);
  const head = add(t.neck, pose.nod, NECK);
  lay("neck", t.neck, head, turn(between(Rc, look, 0.5), [0, 1, 0]), NECK);
  put("head", head, look);

  const seen = { head, neck: t.neck, chest: t.chest, eyes: add(head, turn(look, EYES)) };
  for (const s of "LR") {
    const collar = t.on(at["collar" + s]);
    let shoulder = t.on(at["arm" + s]);
    const wrist = arms["wrist" + s];
    const fixed = arms["elbow" + s];
    const sure = fixed ? arms.sure ?? 1 : 0;
    // The shoulder blade gives: it lets the arm reach further.
    const v = sub(sure > 0.5 ? fixed : wrist, shoulder);
    const short = mix(len(sub(wrist, shoulder)) - REACH * 0.985, sure ? len(sub(fixed, shoulder)) - UPPER : 0, sure);
    const give = add(shoulder, unit(v), clamp(short, 0, 0.07));
    // Raising the arm lifts the shoulder with it.
    const raise = clamp(dot(unit(v), turn(Rc, [0, 0, 1])) + 0.35, 0, 1);
    shoulder = add(give, turn(Rc, [0, 0, 1]), 0.035 * raise * raise);
    const cl = len(sub(at["arm" + s], at["collar" + s]));
    shoulder = add(collar, unit(sub(shoulder, collar)), clamp(len(sub(shoulder, collar)), cl * 0.96, cl * 1.1));
    lay("collar" + s, collar, shoulder, turn(Rc, [0, 0, 1]), cl);
    let elbow = limb(shoulder, wrist, UPPER, FORE, arms["pole" + s], sure > 0.99 ? null : arms["pen" + s] ?? arms.pen, [0.076, 0.061, 0.043]);
    if (sure) elbow = lerp(elbow, fixed, sure);
    const up = sub(elbow, shoulder);
    const low = sub(wrist, elbow);
    let hinge = cross(up, low);
    const pole = arms["pole" + s];
    // Almost straight: take the hinge from the pole instead of from noise.
    const soft = unit(cross(pole, sub(wrist, shoulder)));
    const flat = len(hinge) / (len(up) * len(low) || 1);
    hinge = lerp(soft, unit(hinge), clamp((flat - 0.08) / 0.2, 0, 1));
    lay("arm" + s, shoulder, elbow, hinge, UPPER);
    lay("fore" + s, elbow, wrist, hinge, FORE);
    // The cuff goes with the forearm.
    const i = NAMES.indexOf("fore" + s) * 12;
    const o = NAMES.indexOf("hand" + s) * 12;
    for (let k = 0; k < 12; k++) out[o + k] = out[i + k];

    /* the leg */
    const hip = add(pose.hips, turn(Rh, sub(at["thigh" + s], at.hips)));
    const k = s === "L" ? 0 : 1;
    let foot = pose.feet[k];
    const toe = pose.toes[k];
    const reach = (THIGH + SHIN) * 0.998;
    // On the ball of the foot if the leg is not quite long enough.
    const ahead = [Math.cos(toe), Math.sin(toe), 0];
    // Rolling on the toes, or on the heel.
    const pitch = pose.pitch?.[k] ?? 0;
    foot = rolled(foot, toe, pitch);
    const gap = len(sub(foot, hip)) - reach;
    const tip = clamp(gap * 1.4, 0, 0.09);
    foot = add(foot, [0, 0, tip]);
    const knee = limb(hip, foot, THIGH, SHIN, add(ahead, [0, 0, 0.1]), arms.pen, [0.1, 0.076, 0.055]);
    lay("thigh" + s, hip, knee, ahead, THIGH);
    lay("shin" + s, knee, foot, ahead, SHIN);
    const flatFoot = sub(at["toe" + s], at["foot" + s]);
    const l = Math.hypot(flatFoot[0], flatFoot[1]);
    const [cp, sp] = [Math.cos(pitch), Math.sin(pitch)];
    const run = l * cp + flatFoot[2] * sp;
    lay("foot" + s, foot, add(foot, [ahead[0] * run, ahead[1] * run, flatFoot[2] * cp - l * sp - tip * 1.3]), [0, 0, 1]);
    seen["knee" + s] = knee;
    seen["elbow" + s] = elbow;
    seen["shoulder" + s] = shoulder;
  }
  return seen;
}
