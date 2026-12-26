/**
 * bat.js: the bat as a solid thing. A swing is a function of time that says
 * where the bat is; this file finds where the ball meets it and what comes of
 * the collision: middle, toe, shoulder, inside edge, outside edge or nothing.
 *
 * A bat is { o, d, n }: the middle of the top hand, the way the blade points,
 * and the way its face looks.
 */
import { BALL, BAT } from "../config.js";
import { add, clamp, cross, dot, len, mul, sub, unit } from "../core/vec.js";
import { knock } from "./ball.js";

const R = BALL.r;
const mid = (BAT.blade + BAT.toe) / 2;
const long = (BAT.toe - BAT.blade) / 2;

/** Bat's own numbers for a point: s down the blade from the top hand, x across
 *  it (toward the outside edge of a right-hander), f out of the face. */
export function inBat(bat, p) {
  const q = sub(p, bat.o);
  return { s: dot(q, bat.d), x: dot(q, cross(bat.d, bat.n)), f: dot(q, bat.n) };
}

/** Distance from a point to the wood, and the direction out of it. */
export function near(bat, p) {
  const w = cross(bat.d, bat.n);
  const q = sub(p, bat.o);
  const [s, x, f] = [dot(q, bat.d), dot(q, w), dot(q, bat.n)];
  const e = BAT.edge;
  // blade: a box with rounded edges, a touch fuller in the middle of the face
  const bow = 0.004 * (1 - clamp(Math.abs(x) / BAT.half) ** 2);
  const cs = clamp(s, mid - long + e, mid + long - e);
  const cx = clamp(x, -BAT.half + e, BAT.half - e);
  const cf = clamp(f, -(BAT.thick + 0.006) + e, BAT.thick - e + bow);
  let v = [s - cs, x - cx, f - cf];
  let l = Math.hypot(...v);
  let best = { gap: l - e, v, l, s: cs, x: cx };
  if (l < 1e-6) best = { gap: -e, v: [0, 0, Math.sign(f) || 1], l: 1, s: cs, x: cx };
  // handle and hands: a rod
  const hs = clamp(s, BAT.butt, BAT.blade);
  v = [s - hs, x, f];
  l = Math.hypot(...v);
  const thick = hs < 0.17 ? 0.038 : 0.018;
  if (l - thick < best.gap) best = { gap: l - thick, v, l: l || 1, s: hs, x: 0, handle: true };
  const k = 1 / best.l;
  best.n = [0, 1, 2].map((i) => (bat.d[i] * best.v[0] + w[i] * best.v[1] + bat.n[i] * best.v[2]) * k);
  return best;
}

/** How lively the wood is where it is struck, and how much of it is felt. */
export function liveliness(s, x, handle) {
  const off = s - BAT.sweet;
  const e = handle ? 0.22 : clamp(BAT.cor - (off > 0 ? 9 : 3.2) * off * off - 14 * x * x, 0.2, BAT.cor);
  const inv = 1 / BAT.m + (s - BAT.cm) ** 2 / BAT.I + (x * x) / BAT.twist;
  return { e, inv };
}

/**
 * Hit a ball with a bat whose wood moves at `vb` where they touch.
 * Changes the ball; returns a description of the contact.
 */
export function strike(ball, bat, hit, vb) {
  const { e, inv } = liveliness(hit.s, hit.x, hit.handle);
  const rel = len(sub(ball.v, vb));
  // Harder blows squash the ball more and give back a little less.
  const lively = e * clamp(1.08 - 0.0022 * rel, 0.8, 1.05);
  const J = knock(ball, hit.n, lively, 0.32, vb, inv);
  return { ...hit, J, rel, face: dot(hit.n, bat.n), edge: Math.abs(hit.x) > BAT.half - 0.016 || Math.abs(dot(hit.n, cross(bat.d, bat.n))) > 0.55 };
}

/**
 * Look for the moment a moving ball meets a moving bat.
 * @param track   the ball's track
 * @param batAt   t => bat
 * @returns {null | {t, bat, hit, vb}}
 */
export function meet(track, batAt, from, to, dt = 1 / 3000) {
  for (let t = from; t <= to; t += dt) {
    const bat = batAt(t);
    const p = track.at(t);
    if (len(sub(p, bat.o)) > 1.1) {
      // far apart: hurry along
      t += dt * 4;
      continue;
    }
    const c = near(bat, p);
    if (c.gap < R) {
      const b2 = batAt(t + 1e-4);
      const b1 = batAt(t - 1e-4);
      const place = (b) => add(add(b.o, b.d, c.s), cross(b.d, b.n), c.x);
      const vb = mul(sub(place(b2), place(b1)), 5000);
      if (dot(sub(track.vel(t), vb), c.n) < 0) return { t, bat, hit: c, vb };
    }
  }
  return null;
}

/**
 * Which way must the face look so that a ball struck in the middle at bat speed
 * `speed` leaves along `aim`? Solved with the real collision, by correction.
 */
export function faceFor(ballV, ballW, aim, speed, swingDir = null) {
  let n = unit(add(aim, unit(ballV), -0.35));
  let out = null;
  for (let i = 0; i < 24; i++) {
    const b = { p: [0, 0, 0], v: ballV.slice(), w: ballW.slice() };
    const { e, inv } = liveliness(BAT.sweet, 0, false);
    const vb = swingDir ? mul(swingDir, speed) : mul(n, speed);
    const rel = len(sub(b.v, vb));
    knock(b, n, e * clamp(1.08 - 0.0022 * rel, 0.8, 1.05), 0.32, vb, inv);
    out = b.v;
    const err = sub(unit(out), aim);
    if (len(err) < 0.002) break;
    n = unit(add(n, err, -0.55));
  }
  return { n, out };
}
