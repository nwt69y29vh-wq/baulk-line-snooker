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
const GIRTH = [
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
/** How deep a point is in the trunk, metres, with `room` to spare; 0 outside. */
function within(p, room, hips, Rh, t, Rc) {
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
  if (h <= GIRTH[0][0] || h >= 1.56) return 0;
  let i = 0;
  while (i < GIRTH.length - 2 && h > GIRTH[i + 1][0]) i++;
  const k = clamp((h - GIRTH[i][0]) / (GIRTH[i + 1][0] - GIRTH[i][0]), 0, 1);
  const g = (c) => mix(GIRTH[i][c], GIRTH[i + 1][c], k);
  const [a, b] = [g(2) + room, g(3) + room];
  const e = Math.hypot((q[0] + o[0] - g(1)) / a, q[1] / b);
  return e < 1 ? (1 - e) * Math.min(a, b) : 0;
}
const turnT = (m, v) => [m[0] * v[0] + m[3] * v[1] + m[6] * v[2], m[1] * v[0] + m[4] * v[1] + m[7] * v[2], m[2] * v[0] + m[5] * v[1] + m[8] * v[2]];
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
 *   eyes     how far behind the tip the eyes are
 *   lift     how high the eyes are above the cue
 *   low      slope of the back that feels natural, radians
 *   throat, girth  extra room between the cue and a stouter body
 * @returns {object} the pose, with `strain`: 0 is comfortable, over 1 is not possible
 */
export function solve(w) {
  const { bridge, elbow, cue, inside } = w;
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
      r.push(within(p, hand, hips, Rh, t, Rc) * 9);
    }
    for (const k of [0, 0.5, 1]) {
      const p = lerp(t.neck, head, k);
      r.push(Math.max(0, 0.094 + (w.throat ?? 0) - Math.hypot(p[1], p[2] - cue(p[0]))) * 10);
    }
    /* nothing may be inside the table */
    const hit = (p, k = 10) => {
      const deep = inside(p[0], p[1]);
      const under = railTop + 0.005 - p[2];
      r.push(deep > 0 && under > 0 ? Math.min(deep, under + 0.02) * k : 0);
    };
    for (const y of [-0.13, 0, 0.13]) {
      hit(add(hips, turn(Rh, [0.115, y, -0.09])));
      hit(add(hips, turn(Rh, [0.13, y, 0.03])));
      hit(add(t.waist, turn(t.Rw, [0.15, y, 0.02])));
      hit(add(t.chest, turn(Rc, [0.155, y, 0.03])));
      hit(add(t.chest, turn(Rc, [0.165, y, 0.17])), 5);
    }
    const thighs = [at.thighL, at.thighR].map((p) => add(hips, turn(Rh, sub(p, at.hips))));
    for (const p of thighs) hit(add(p, [0, 0, -0.1])), r.push(Math.max(0, inside(p[0], p[1]) + 0.09) * 8);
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
  for (const s of starts) {
    const v = descend(cost, r, s);
    const c = cost(v);
    if (!best || c < best.c) best = { v, c };
    if (best.c < 0.032) break;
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
  };
  const eyes = [eyeX - ex, eyeY, cue(eyeX - ex) + w.lift + ez];
  const head = sub(eyes, turn(facing(...pose.look), EYES));
  pose.nod = unit(sub(head, trunk(pose.hips, facing(...pose.hip), facing(...pose.back)).neck));
  plant(pose, inside);
  return pose;
}

/** Levenberg-Marquardt with slopes taken by small steps. */
function descend(cost, r, v) {
  const n = v.length;
  let lambda = 0.01;
  let c = cost(v);
  for (let it = 0; it < 26; it++) {
    const r0 = r.slice();
    const J = [];
    for (let j = 0; j < n; j++) {
      const u = v.slice();
      u[j] += 1e-4;
      cost(u);
      J.push(r.map((x, i) => (x - r0[i]) / 1e-4));
    }
    const A = J.map((a) => J.map((b) => a.reduce((s, x, i) => s + x * b[i], 0)));
    const g = J.map((a) => a.reduce((s, x, i) => s + x * r0[i], 0));
    let better = false;
    for (let t = 0; t < 5 && !better; t++) {
      const d = linear(A.map((row, i) => row.map((x, j) => (i === j ? x * (1 + lambda) + 1e-6 : x))), g);
      const size = Math.max(...d.map(Math.abs));
      const k = size > 0.35 ? 0.35 / size : 1;
      const u = v.map((x, i) => x - d[i] * k);
      const cu = cost(u);
      if (cu < c) {
        better = true;
        const gain = c - cu;
        v = u;
        c = cu;
        lambda = Math.max(1e-5, lambda * 0.3);
        if (gain < 1e-6) return v;
      } else lambda *= 6;
    }
    if (!better) break;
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
export function plant(pose, inside) {
  const { hips } = pose;
  const put = (x, y) => {
    let p = [x, y, GROUND + ANKLE];
    // Toes may go under the table's edge, ankles may not.
    for (let i = 0; i < 8; i++) {
      const deep = inside(p[0], p[1]) + 0.05;
      if (deep <= 0) break;
      const e = 1e-3;
      const gx = (inside(p[0] + e, p[1]) - inside(p[0] - e, p[1])) / (2 * e);
      const gy = (inside(p[0], p[1] + e) - inside(p[0], p[1] - e)) / (2 * e);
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
  pose.toes = [clamp(way, -0.4, 0.4) + 0.42, clamp(way, -0.4, 0.4) - 0.2];
}

/** On the same feet, but upright and looking on. */
export function rise(pose, inside) {
  const [a, b] = pose.feet;
  const mid = lerp(a, b, 0.5);
  let hips = [mid[0] - 0.03, mid[1], HIP - 0.012];
  const deep = inside(hips[0], hips[1]) + 0.2;
  if (deep > 0) {
    const away = unit([hips[0] - pose.hips[0] - Math.cos(pose.way), hips[1] - pose.hips[1] - Math.sin(pose.way), 0]);
    hips = add(hips, away, Math.min(0.14, deep));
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
 * Turn a pose into one matrix for every bone.
 * @param {object} pose  hips, hip, back, look, nod, feet, toes
 * @param {object} arms  wristL, wristR, poleL, poleR: which way the elbows point;
 *                       elbowR, sure: where the right one is, and how firmly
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
    let elbow = bend(shoulder, wrist, UPPER, FORE, arms["pole" + s]);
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
    const knee = bend(hip, foot, THIGH, SHIN, add(ahead, [0, 0, 0.1]));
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
