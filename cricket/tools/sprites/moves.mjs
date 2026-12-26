/**
 * moves.mjs: how the cricketers move, for drawing. Batting and bowling are
 * built from the mechanics: load, stride, plant, hit, through, settle, with the
 * feet locked to the ground, hips ahead of shoulders ahead of hands. Running,
 * walking, throwing and catching are recordings of people (bvh.mjs).
 */
import { SHOT } from "../../js/game/shots.js";
import { STROKES } from "../../js/game/strokes.js";
import { LIE, LIFTED, TAPPING, between, swingOf } from "../../js/game/batting.js";
import { faceFor } from "../../js/physics/bat.js";
import { RAD, add, clamp, flatten, lerp3, mix, smooth, sub, len, unit } from "../../js/core/vec.js";
import { SIZE, blendPose, newBones, pose, solve } from "./rig.js";
import { END, MEET, READY, hold } from "./stances.js";

const scratch = newBones();
const LEG = (SIZE.thigh + SIZE.shin) * 0.985;
const NUM = ["hips", "hip", "back", "look", "poleL", "poleR"];

/** Bring the hips to where the planted leg can carry them, foot flat. */
export function ground(p, front, times = 8) {
  const o = { ...p, hips: p.hips.slice() };
  for (let i = 0; i < times; i++) {
    const s = solve(o, scratch);
    const foot = add(o["foot" + front], [0, SIZE.ankle, 0]);
    const d = sub(foot, s["hip" + front]);
    const over = len(d) - LEG;
    if (over < 0.002) break;
    o.hips = add(o.hips, unit(d), over * 0.95);
  }
  return o;
}

/** A smooth curve through keyed poses; each part of the body may run a little
 *  ahead of or behind the rest. */
function curve(keys, lag = {}) {
  const slope = (n, i, c) => {
    const [a, b, d] = [keys[Math.max(0, i - 1)], keys[i], keys[Math.min(keys.length - 1, i + 1)]];
    if (a === b || b === d) return 0;
    const [l, r] = [(b.p[n][c] - a.p[n][c]) / (b.t - a.t), (d.p[n][c] - b.p[n][c]) / (d.t - b.t)];
    if (l * r <= 0) return 0; // do not swing past a turning point
    return (2 * l * r) / (l + r) || 0;
  };
  return (t) => {
    const o = {};
    for (const n of NUM) {
      const s = t + (lag[n] || 0);
      let i = 0;
      while (i < keys.length - 2 && s > keys[i + 1].t) i++;
      const [a, b] = [keys[i], keys[i + 1]];
      const h = b.t - a.t;
      const k = clamp((s - a.t) / h);
      const [k2, k3] = [k * k, k * k * k];
      o[n] = a.p[n].map((v, c) => (2 * k3 - 3 * k2 + 1) * v + (k3 - 2 * k2 + k) * h * slope(n, i, c) + (3 * k2 - 2 * k3) * b.p[n][c] + (k3 - k2) * h * slope(n, i + 1, c));
    }
    return o;
  };
}
/** A foot that stands, travels once, and stands again. */
function step(from, to, [a, b], lift) {
  return (t) => {
    const k = clamp((t - a) / (b - a));
    const e = smooth(k);
    const air = Math.sin(Math.PI * Math.pow(k, 0.85));
    const p = lerp3(from.p, to.p, e);
    return { p: [p[0], p[1] + lift * air, p[2]], toe: [mix(from.toe[0], to.toe[0], e), mix(from.toe[1], to.toe[1], e) + (k > 0 && k < 1 ? (k < 0.45 ? 0.5 * Math.sin((k / 0.45) * Math.PI) : -0.2 * Math.sin(((k - 0.45) / 0.55) * Math.PI)) : 0)] };
  };
}
const footOf = (p, s) => ({ p: p["foot" + s], toe: p["toe" + s] });

/** The bat drawn back a little further as the weight loads. */
export const COCKED = { o: [0.12, 1.06, -0.31], d: unit([-0.1, 0.84, -0.53]), n: unit([-0.78, 0.12, 0.42]) };
COCKED.n = unit(flatten(COCKED.n, COCKED.d));
/** ...and when he goes back, his body comes across and the hands with it. */
const COCKED_BACK = { ...COCKED, o: [-0.1, 1.08, -0.42] };
const cocked = (back) => (back ? COCKED_BACK : COCKED);
/** A handle hanging from the fist crosses the palm at a slant. */
const HANG = [unit([0, -0.62, 0.78]), unit([0.97, 0, 0.12])];

const more = (p, o) => ({ ...p, ...Object.fromEntries(Object.entries(o).map(([k, v]) => [k, p[k].map((x, i) => x + (v[i] || 0))])) });
const at = (k, p, q) => blendPose(p, q, k);

/** Body and feet for one shot, as a function of time to the hit. */
function bodyOf(body, c, back, up, az) {
  const m0 = MEET[body](c);
  const front = back && body !== "pull" ? "R" : "L";
  // Weight arrives over the foot that carries the shot.
  const meet = ground(more(m0, back ? { hips: [0, -0.01, 0.02] } : { hips: [0, -0.012, 0.05] }), front);
  let e = END[body](m0);
  const carry = lerp3(e.hips, add(e.footL, [0.03, e.hips[1], -0.16]), back ? (body === "pull" ? 0.42 : 0.2) : 0.5);
  e = { ...e, hips: [carry[0], Math.min(0.95, e.hips[1] + 0.03), carry[2]] };
  const eyes = clamp((((az + 540) % 360) - 180) / 90, -1.2, 1.2);
  e.look = [clamp(-eyes * 0.8 + e.back[0] * 0.25, -1.15, 1.15), up ? -0.28 : 0.1, 0];
  if (!back) e.footR = add(m0.footR, [-0.05, 0, 0.13]); // the toe drags through
  e = ground(e, back && body !== "pull" ? "R" : "L");
  const load = more(READY, { hips: [0.03, -0.022, back ? -0.03 : -0.085], hip: [-7 * RAD, 2 * RAD, 0], back: [-9 * RAD, 1 * RAD, 2 * RAD] });
  const go = at(back ? 0.5 : 0.42, load, meet);
  const plant = { ...at(0.8, load, meet), back: at(0.52, load, meet).back, poleL: at(0.6, load, meet).poleL, poleR: at(0.6, load, meet).poleR };
  const through = { ...at(0.52, meet, e), look: at(0.15, meet, e).look };
  const settle = more(e, { hips: [0, -0.012, -0.03], back: [-5 * RAD, 4 * RAD, 1 * RAD], hip: [-3 * RAD, 1 * RAD, 0] });
  const body_ = curve([{ t: -0.62, p: READY }, { t: -0.4, p: load }, { t: -0.2, p: go }, { t: -0.075, p: plant }, { t: 0, p: meet }, { t: 0.1, p: through }, { t: 0.36, p: e }, { t: 0.62, p: settle }, { t: 0.95, p: more(e, { hips: [0, -0.004, -0.02], back: [-2 * RAD, 2 * RAD, 0] }) }], { hip: 0.022, hips: 0.012, back: -0.004, look: 0 });
  const plan = back ? { R: [-0.37, -0.18], L: [-0.24, -0.05] } : { L: [-0.35, -0.08], R: [-0.13, 0.0] };
  const feet = {};
  for (const s of "LR") {
    const a = step(footOf(READY, s), footOf(m0, s), plan[s], s === "L" ? (back ? 0.05 : 0.085) : back ? 0.06 : 0.0);
    const b = step(footOf(m0, s), footOf(e, s), [0.015, 0.36], 0);
    // Before a stride forward the back foot unweights and goes across first.
    const hop = !back && s === "R" ? (t) => Math.sin(Math.PI * clamp((t + 0.42) / 0.2)) : () => 0;
    feet[s] = (t) => {
      const f = t < 0.015 ? a(t) : b(t);
      const h = hop(t);
      return h > 0 ? { p: add(f.p, [0, 0.035 * h, 0]), toe: [f.toe[0], f.toe[1] + 0.3 * h] } : f;
    };
  }
  const knee = (s, t) => mix(READY["knee" + s] ?? READY["toe" + s][0], m0["knee" + s] ?? m0["toe" + s][0], smooth((t + 0.3) / 0.25)) * (t > 0 ? 1 - 0.45 * smooth(t / 0.3) : 1);
  return (t) => {
    const p = { ...READY, ...body_(t) };
    for (const s of "LR") {
      const f = feet[s](t);
      p["foot" + s] = f.p;
      p["toe" + s] = f.toe;
      p["knee" + s] = knee(s, t);
    }
    return p;
  };
}

const GENERIC = { false: bodyOf("drive", [-0.16, 0.36, 0.74], false, 0, 5), true: bodyOf("punch", [-0.16, 0.8, 0.06], true, 0, 5) };
const preBat = (t, back = false) => between(LIFTED, cocked(back), smooth((t + 0.42) / 0.26));

export function strokeOf(name) {
  const q = STROKES[name];
  const shot = SHOT[q.shot];
  const back = shot.foot === "back";
  const a = q.az * RAD;
  const el = (q.up ?? (shot.id.startsWith("block") ? -16 : -4)) * RAD;
  const aim = [-Math.sin(a) * Math.cos(el), Math.sin(el), Math.cos(a) * Math.cos(el)];
  const { n } = faceFor([0, q.c[1] < 0.5 ? -1.5 : 1.5, -30], [0, 0, 0], aim, q.speed);
  const d = unit(flatten(LIE[shot.body](q.c), n));
  const swing = swingOf({ c: q.c, d, n, speed: q.speed, body: shot.body, t0: -0.155, hit: 0, soft: shot.soft && shot.body !== "late", from: cocked(back) });
  const own = bodyOf(shot.body, q.c, back, !!q.up, q.az);
  const base = GENERIC[back];
  return {
    c: q.c, bat: { d, n }, back,
    at(t) {
      const bat = t < -0.155 ? preBat(t, back) : swing.at(t);
      let p = blendPose(base(t), own(t), smooth((t + 0.13) / 0.085));
      p = hold(p, bat, 3);
      p = ground(p, back && shot.body !== "pull" ? "R" : "L", 5);
      return { pose: hold(p, bat, 2), bat };
    },
  };
}
/** Before the shot is known: loading, and starting forward or back. */
export function pressOf(back) {
  return { at: (t) => { const bat = preBat(t, back); return { pose: hold(GENERIC[back](t), bat, 3), bat }; } };
}
/** Waiting: the bat tapped by the back foot, knees giving with it. */
export function tapOf(k) {
  const s = Math.sin(k * 2 * Math.PI);
  const up = Math.max(0, s) ** 1.3;
  const bat = { ...TAPPING, o: add(TAPPING.o, [0.01, 0.075 * up, -0.02 * up]), d: unit(add(TAPPING.d, [0.03 * up, 0, -0.16 * up])) };
  bat.n = unit(flatten(TAPPING.n, bat.d));
  const p = more(READY, { hips: [0.012 * Math.sin(k * 2 * Math.PI + 1), 0.012 + 0.008 * up, 0.01], back: [0, 6 * RAD - 2 * RAD * up, 0] });
  return { pose: hold(p, bat, 3), bat };
}
/** Bat lifted as the bowler gathers; then breathing, ready. */
export function liftOf(k) {
  const a = tapOf(0);
  const bat = between({ ...TAPPING }, LIFTED, smooth(k));
  const p = blendPose(a.pose, READY, smooth(k));
  return { pose: hold({ ...p, hips: add(p.hips, [0, -0.012 * Math.sin(Math.PI * k), 0]) }, bat, 3), bat };
}
export function readyOf(k) {
  const s = Math.sin(k * 2 * Math.PI);
  const bat = { ...LIFTED, o: add(LIFTED.o, [0.004 * s, 0.008 * s, 0]), d: unit(add(LIFTED.d, [0.012 * s, 0, 0.012 * Math.cos(k * 6.283)])) };
  bat.n = unit(flatten(LIFTED.n, bat.d));
  return { pose: hold(more(READY, { hips: [0.004 * s, 0.004 * s, 0], back: [0, 0.006 * s, 0] }), bat, 3), bat };
}
/** Letting it go: up on the toes, hands and bat out of the way. */
export function leaveOf(t) {
  const k = smooth((t + 0.13) / 0.16);
  const base = GENERIC[false](Math.min(t, -0.02));
  const up = { o: [0.2, 1.36, -0.04], d: unit([-0.08, 0.95, -0.3]), n: unit([-0.9, 0, 0.35]) };
  up.n = unit(flatten(up.n, up.d));
  const bat = between(preBat(-0.13), up, k);
  const p = more(base, { hips: [0.03 * k, 0.04 * k, -0.05 * k], back: [-8 * RAD * k, -12 * RAD * k, 0] });
  p.look = lerp3(base.look, [-0.75, 0.28, 0], smooth((t + 0.02) / 0.3));
  return { pose: ground(hold(p, bat, 3), "L", 4), bat };
}
/** Out: he looks back at the stumps, then down, and the bat drops. */
export function outOf(from, t) {
  const k = smooth(t / 0.55);
  const j = smooth((t - 0.5) / 0.6);
  const hang = { o: [-0.26, 0.86, 0.2], d: unit([-0.1, -1, 0.1]), n: unit([0.2, 0.08, 1]) };
  hang.n = unit(flatten(hang.n, hang.d));
  const bat = between(from.bat, hang, k);
  const p = pose({ hips: [0.12, 0.93, 0.02], hip: [-0.18, 0.05, 0], back: [-0.12, 0.2 + 0.08 * j, 0], look: [mix(-0.5, 0.0, j), mix(0.2, 0.62, j), 0], footL: [0.26, 0, 0.2], footR: [0.02, 0, -0.12], toeL: [0.1, 0], toeR: [-0.5, 0.05], handL: [0.4, 0.9, 0.12], handR: bat.o, poleL: [0.7, -0.4, -0.6], poleR: [-0.6, -0.5, -0.7] });
  const q = blendPose({ ...from.pose, gripL: undefined }, { ...p, gripR: [bat.d, bat.n.map((v) => v)] }, k);
  delete q.gripL;
  q.handR = add(bat.o, bat.d, 0.02);
  q.gripR = [unit(lerp3(from.pose.gripR[0], HANG[0], k)), unit(lerp3(from.pose.gripR[1], HANG[1], k))];
  return { pose: q, bat };
}
/** For the menu: standing easy, facing us, bat in hand. */
export function portraitOf(k) {
  const a = k * 2 * Math.PI;
  const [b, w] = [Math.sin(a * 2), Math.sin(a)];
  const bat = { o: [-0.335, 0.82 + 0.003 * b, 0.13], d: unit([-0.1 + 0.01 * w, -1, 0.14]), n: unit([0.12, 0.12, 1]) };
  bat.n = unit(flatten(bat.n, bat.d));
  return { bat, pose: pose({ hips: [0.022 + 0.012 * w, 0.955, 0], hip: [0.05, 0.02, 0.03], back: [-0.03 + 0.02 * w, 0.02 + 0.008 * b, -0.035], look: [0.06 * w, 0.02, 0.01], footL: [0.19, 0, 0.07], footR: [-0.13, 0, -0.03], toeL: [0.3, 0], toeR: [-0.22, 0], kneeL: 0.3, handL: [0.315, 0.9 + 0.004 * b, 0.1], handR: add(bat.o, bat.d, 0.03), gripR: HANG, palmL: [-1, 0, 0.1], poleL: [0.7, -0.3, -0.8], poleR: [-0.8, -0.3, -0.7] }) };
}
/** Bat raised to the crowd, helmet and all. */
export function saluteOf(k) {
  const a = Math.sin(k * 2 * Math.PI);
  const bat = { o: [-0.3 - 0.03 * a, 1.93, 0.16], d: unit([-0.12 - 0.08 * a, 1, 0.1]), n: unit([0.05, -0.1, 1]) };
  bat.n = unit(flatten(bat.n, bat.d));
  const p = portraitOf(0).pose;
  return { bat, pose: { ...p, back: [0.05, -0.05, 0.05], look: [-0.25, -0.1, 0], handR: bat.o, gripR: [bat.d, unit([0.95, 0, 0.1])], poleR: [-1, -0.1, 0.1] } };
}
export { STROKES };
