/**
 * sequences.mjs: the list of everything that is drawn. Writes one job a
 * sequence for draw.py, and notes.json: when each picture belongs, where hands
 * and pads are in it, how far the figure has travelled.
 *
 *   node tools/sprites/sequences.mjs <cmu-mocap/data> <jobs folder> [pattern]
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { add, lerp3, mix, smooth, sub, unit } from "../../js/core/vec.js";
import { clip, meld, stride } from "./bvh.mjs";
import { STROKES, ground, leaveOf, liftOf, outOf, portraitOf, pressOf, readyOf, saluteOf, strokeOf, tapOf } from "./moves.mjs";
import { STAND, blendPose, newBones, pose, solve } from "./rig.js";
import * as S from "./stances.js";

const [MOCAP, OUT, only = ""] = process.argv.slice(2);
const C = (f) => join(MOCAP, `${f.split("_")[0].padStart(3, "0")}/${f}.bvh`);
mkdirSync(OUT, { recursive: true });
const notes = {};
const scratch = newBones();

/* ------------------------------------------------------------- recordings */
const sprint = stride(C("09_02"), 0.3, 0.7);
const walk = stride(C("35_01"), 0.8, 1.1);
const wide = clip(C("124_01"), 1.0, 4.4, { turn: -0.8 });

const bend = (p, o) => ({ ...p, ...Object.fromEntries(Object.entries(o).map(([k, v]) => [k, p[k].map((x, i) => x + (v[i] || 0))])) });
const withBat = (p, k) => {
  const s = Math.sin(k * 2 * Math.PI);
  const o = { ...p };
  o.handR = add(p.handR, [-0.03, -0.02, 0.02]);
  const d = unit([-0.08, -0.12 + 0.2 * s, 1]);
  o.gripR = [d, unit([0.95, 0, 0.1])];
  const n = unit([0.2, 1, 0.1]);
  return { pose: o, bat: { o: o.handR, d, n: unit(sub(n, d.map((v) => v * (n[0] * d[0] + n[1] * d[1] + n[2] * d[2])))) } };
};

/* ----------------------------------------------------------------- the list */
const FRONT = { up: 7.6, yaw: 0 };
const BAT = { wear: ["body", "pads", "gloves", "helmet"], bat: true, view: { ...FRONT, ppm: 300, w: 860, h: 820, cx: 450, cy: 760 } };
const BOWL = { wear: ["body", "hands", "hair"], view: { up: 9, yaw: 180, ppm: 250, w: 500, h: 650, cx: 250, cy: 590 } };
const KEEP = { wear: ["body", "pads", "mitts", "hair", "cap"], view: { ...FRONT, ppm: 230, w: 620, h: 560, cx: 310, cy: 510 } };
const MAN = { wear: ["body", "hands", "hair", "cap"], view: { ...FRONT, ppm: 230, w: 620, h: 620, cx: 310, cy: 560 } };
const UMP = { wear: ["body", "hands", "hair", "hat"], view: { ...FRONT, ppm: 240, w: 560, h: 600, cx: 280, cy: 546 } };
/** The other batter, and the umpire, from behind: nearest to the main camera. */
const NEAR = { wear: ["body", "pads", "gloves", "helmet"], bat: true, view: { up: 9, yaw: 180, ppm: 240, w: 560, h: 560, cx: 280, cy: 500 } };
/** From square on the off side, for replays. */
const SIDE = { wear: BAT.wear, bat: true, view: { up: 4, yaw: -90, ppm: 260, w: 900, h: 780, cx: 420, cy: 720 } };
const small = (yaw) => ({ wear: ["body", "hands", "hair", "cap"], view: { up: 10, yaw, ppm: 116, w: 300, h: 320, cx: 150, cy: 280 }, samples: 20, detail: 0 });
const runner = (yaw) => ({ wear: ["body", "pads", "gloves", "helmet"], bat: true, view: { up: 10, yaw, ppm: 116, w: 340, h: 300, cx: 170, cy: 262 }, samples: 20, detail: 0 });
const spread = (a, b, n) => Array.from({ length: n }, (_, i) => a + ((b - a) * i) / (n - 1));
const DIRS = [0, 45, 90, 135, 180];

/** @param at t => pose or {pose, bat}; times: moments drawn; loop: seconds a
 *  loop lasts (its times then run 0..1 through it) */
function seq(name, base, times, at, { loop = 0, lead = 0.25, legs = false, hand = false, travel = false } = {}) {
  if (only && !new RegExp(only).test(name)) return;
  const frames = [];
  const note = { t: times.map((t) => +t.toFixed(4)) };
  if (loop) note.loop = loop;
  const get = (t) => {
    const q = at(t);
    return q.pose ? q : { pose: q };
  };
  const push = (t, clock, draw) => {
    const q = get(t);
    const b = newBones();
    let p = q.pose;
    let dz = 0;
    if (travel) {
      dz = p.hips[2];
      p = { ...p };
      for (const k of ["hips", "footL", "footR", "handL", "handR", "ankleL", "ankleR"]) if (p[k]) p[k] = add(p[k], [0, 0, -dz]);
    }
    const s = solve(p, b);
    const f = { t: clock, draw, bones: b.map((x) => [...x.m, ...x.p].map((v) => +v.toFixed(5))) };
    if (q.bat) {
      f.bat = [q.bat.o, q.bat.d, q.bat.n];
      const [m, n] = [get(t - 0.004 / (loop || 1)), get(t + 0.004 / (loop || 1))];
      f.blur = [m.bat, n.bat].map((v) => [v.o, v.d, v.n]);
    }
    frames.push(f);
    if (!draw) return;
    if (travel) (note.go ||= []).push(+dz.toFixed(3));
    const r = (v) => v.map((x) => +x.toFixed(3));
    if (hand) (note.hand ||= []).push(r(hand === "L" ? add(s.wristL, unit(sub(s.wristL, s.elbowL)), 0.1) : add(s.wristR, unit(sub(s.wristR, s.elbowR)), 0.1)));
    if (legs) (note.legs ||= []).push([s.ankleL, s.kneeL, s.hipL, s.ankleR, s.kneeR, s.hipR].map(r));
  };
  if (loop) {
    // run round once first, so that the cloth is already swinging
    const n = Math.max(24, Math.round(loop / 0.02));
    for (let i = 0; i < n; i++) push(i / n, (i / n) * loop, false);
    let last = 0;
    for (const k of times) {
      const m = Math.max(1, Math.ceil(((k - last) * loop) / 0.02));
      for (let i = 1; i <= m; i++) push(last + ((k - last) * i) / m, (1 + last + ((k - last) * i) / m) * loop, i === m);
      last = k;
    }
  } else {
    let last = times[0] - lead;
    for (let t = last; t < times[0] - 0.001; t += 0.02) push(Math.max(t, times[0] - lead), t, false);
    last = times[0] - 0.02;
    for (const t of times) {
      const m = Math.max(1, Math.ceil((t - last) / 0.02));
      for (let i = 1; i <= m; i++) push(last + ((t - last) * i) / m, last + ((t - last) * i) / m, i === m);
      last = t;
    }
  }
  notes[name] = note;
  writeFileSync(join(OUT, `${name}.json`), JSON.stringify({ name, loop: !!loop, samples: base.samples || 28, ...base, frames }));
}

/* batting */
const SWING = [-0.13, -0.11, -0.092, -0.075, -0.06, -0.045, -0.03, -0.015, 0, 0.015, 0.03, 0.046, 0.064, 0.085, 0.11, 0.14, 0.18, 0.23, 0.29, 0.37, 0.48, 0.62, 0.82];
const SOFT = [-0.13, -0.1, -0.075, -0.05, -0.025, 0, 0.03, 0.07, 0.13, 0.22, 0.36, 0.6];
for (const name of Object.keys(STROKES)) {
  const s = strokeOf(name);
  const times = name.startsWith("block") ? SOFT : SWING;
  seq("s_" + name, BAT, STROKES[name].then ? times.filter((t) => t < 0.24) : times, s.at, { legs: true });
  if (notes["s_" + name]) Object.assign(notes["s_" + name], { c: STROKES[name].c });
}
/* ...and from the side, for the replays that show it best */
const SLOW = [-0.36, -0.28, -0.2, -0.14, -0.105, -0.078, -0.052, -0.026, 0, 0.026, 0.055, 0.09, 0.14, 0.2, 0.3, 0.46, 0.7];
for (const name of ["straight", "straightUp", "cover", "coverUp", "ondrive", "flick", "glance", "punch", "cut", "latecut", "uppercut", "pull", "hook", "sweep", "slogsweep", "slog"]) {
  seq("q_" + name, SIDE, SLOW, strokeOf(name).at);
  if (notes["q_" + name]) Object.assign(notes["q_" + name], { c: STROKES[name].c });
}
for (const back of [false, true]) seq(back ? "b_back" : "b_front", BAT, spread(-0.42, -0.13, 11), pressOf(back).at, { legs: true });
seq("b_leave", BAT, [-0.13, -0.1, -0.07, -0.04, 0, 0.05, 0.11, 0.2, 0.34, 0.6], leaveOf, { legs: true });
seq("b_tap", BAT, spread(0, 13 / 14, 14), tapOf, { loop: 1.1, legs: true });
seq("b_lift", BAT, spread(0, 0.42, 10), (t) => liftOf(t / 0.42), { legs: true });
seq("b_ready", BAT, spread(0, 7 / 8, 8), readyOf, { loop: 1.3, legs: true });
seq("b_out", BAT, spread(0, 1.3, 15), (t) => outOf(strokeOf("straight").at(0.62), Math.max(0, t)));
seq("b_salute", BAT, spread(0, 9 / 10, 10), saluteOf, { loop: 1.6 });
seq("b_portrait", { ...BAT, view: { ...BAT.view, ppm: 400, w: 620, h: 900, cx: 320, cy: 840 } }, spread(0, 11 / 12, 12), portraitOf, { loop: 4 });

/* bowling, from behind */
const carry = (p, k) => bend(p, { handR: [0.04, 0.06, 0.05], handL: [-0.02, 0.02, 0.02] }) && { ...p, handR: add(p.handR, [0.05, 0.05, 0.05]) };
seq("w_run", BOWL, spread(0, 15 / 16, 16), (k) => carry(sprint.at(k), k), { loop: sprint.T, hand: true });
seq("w_walk", BOWL, spread(0, 15 / 16, 16), (k) => bend(walk.at(k), { hips: [0, 0, 0], back: [0, 0.06, 0] }), { loop: walk.T, hand: true });
/** Which moment of a run a pose falls in with: feet and hands as near as can be. */
function falls(p, run) {
  const rel = (q, n) => sub(q[n], [q.hips[0], 0, q.hips[2]]);
  let best = [Infinity, 0];
  for (let k = 0; k < 1; k += 1 / 60) {
    const q = run.at(k);
    const d = ["footL", "footR"].reduce((t, n) => t + Math.hypot(...sub(rel(p, n), rel(q, n))), 0) + 0.25 * ["handL", "handR"].reduce((t, n) => t + Math.hypot(...sub(rel(p, n), rel(q, n))), 0);
    if (d < best[0]) best = [d, k];
  }
  return best[1];
}
for (const [name, kind, end, v0, fade] of [["w_pace", "pace", 0.4, 3.4, 0.62], ["w_spin", "spin", 0.44, 1.9, 0.5]]) {
  const act = (t) => {
    const p = S.actionAt(Math.min(t, end), kind);
    // braced front leg from landing to release; no sinking through the turf
    return t > -0.1 && t < 0.12 ? ground(p, "L", 5) : p;
  };
  const rest = { ...S.setAt(0.3) };
  const run = kind === "pace" ? sprint : walk;
  const last = act(end);
  const k0 = falls(last, run);
  const long = run.speed * run.T;
  const at = (t) => {
    if (t <= end) return act(t);
    // He cannot stop at once: strides that shorten as he slows, then set.
    const u = t - end;
    const go = v0 * fade * (1 - Math.exp(-u / fade));
    const v = v0 * Math.exp(-u / fade);
    const size = mix(0.55, 0.95, Math.min(1, v / v0)); // shorter steps
    const q = run.at(k0 + go / (long * mix(size, 0.8, 0.5)));
    const on = (p, x = 0) => { const o = { ...p }; for (const k of ["hips", "footL", "footR", "handL", "handR", "ankleL", "ankleR"]) if (p[k]) o[k] = add(p[k], [x, 0, last.hips[2] + go - p.hips[2]]); return o; };
    const slow = blendPose(rest, q, mix(0.45, 1, Math.min(1, v / v0)));
    return blendPose(blendPose(on(last), on(slow), smooth(u / 0.24)), on(rest), smooth((u - 0.8) / 0.5));
  };
  seq(name, BOWL, [-0.62, -0.57, -0.52, -0.47, -0.42, -0.37, -0.33, -0.29, -0.25, -0.215, -0.18, -0.15, -0.12, -0.095, -0.07, -0.05, -0.03, -0.015, 0, 0.018, 0.036, 0.056, 0.078, 0.1, 0.13, 0.165, 0.2, 0.24, 0.29, 0.34, 0.4, 0.46, 0.52, 0.58, 0.64, 0.71, 0.78, 0.86, 0.94, 1.03, 1.13, 1.24, 1.38, 1.55, 1.75], at, { hand: true, travel: true });
}
seq("w_cheer", BOWL, spread(0, 11 / 12, 12), (k) => S.cheerAt((k * 2 * Math.PI) / 4.4 / 2, 0), { loop: 0.72 });

/* keeping */
const take = (t, q) => {
  const k = smooth((t + 0.22) / 0.2);
  const a = S.squatAt(1);
  const p = blendPose(a, S.squatAt(0.85, q), k);
  const give = smooth((t - 0.0) / 0.12);
  return bend(p, { handL: [0, -0.03 * give, -0.1 * give], handR: [0, -0.03 * give, -0.1 * give], hips: [q[0] * 0.35 * k, 0, 0] });
};
seq("k_squat", KEEP, spread(0, 5 / 6, 6), (k) => bend(S.squatAt(0), { hips: [0, 0.006 * Math.sin(k * 6.283), 0], handL: [0, 0.008 * Math.sin(k * 6.283), 0], handR: [0, 0.008 * Math.sin(k * 6.283), 0] }), { loop: 1.4 });
seq("k_rise", KEEP, spread(0, 0.3, 8), (t) => S.squatAt(smooth(t / 0.3)));
const TAKE = [-0.2, -0.15, -0.1, -0.05, 0, 0.05, 0.12, 0.25, 0.45];
seq("k_take", KEEP, TAKE, (t) => take(t, [0, 0.72, 0.42]));
seq("k_high", KEEP, TAKE, (t) => take(t, [0.06, 1.35, 0.4]));
seq("k_side", KEEP, TAKE, (t) => take(t, [0.55, 0.6, 0.35]));
seq("k_cheer", KEEP, spread(0, 11 / 12, 12), (k) => S.cheerAt((k * 2 * Math.PI) / 4.4 / 2, 0), { loop: 0.72 });

/* fielding, close to */
const up = (t) => {
  // under a high ball: small steps, eyes up, hands forming, then soft into the chest
  const k = smooth((t + 0.55) / 0.45);
  const sway = Math.sin(t * 9) * 0.03 * (1 - smooth((t + 0.3) / 0.25));
  let p = pose({ hips: [sway, 0.9, 0.02], hip: [0, 0.1, 0], back: [0, 0.06 - 0.14 * k, 0], look: [0, -0.55 + 0.25 * smooth((t + 0.05) / 0.1), 0], footL: [0.2 + Math.max(0, sway), 0, 0.09], footR: [-0.2 + Math.min(0, sway), 0, -0.07], toeL: [0.2, 0], toeR: [-0.25, 0.1], handL: lerp3([0.2, 1.02, 0.36], [0.06, 1.72, 0.32], k), handR: lerp3([-0.2, 1.02, 0.36], [-0.06, 1.72, 0.32], k), poleL: [1, -0.6, 0.1], poleR: [-1, -0.6, 0.1], palmL: [-0.15, 0.6, 0.75], palmR: [0.15, 0.6, 0.75] });
  const g = smooth(t / 0.16);
  p = bend(p, { handL: [0, -0.42 * g, -0.12 * g], handR: [0, -0.42 * g, -0.12 * g], hips: [0, -0.07 * Math.sin(Math.PI * Math.min(1, Math.max(0, t / 0.4))), -0.02 * g], back: [0, 0.2 * g, 0] });
  return p;
};
const joy = (t) => {
  const c = S.cheerAt(Math.max(0, t), 0);
  return c;
};
const CATCH = [-0.55, -0.42, -0.3, -0.2, -0.12, -0.06, 0, 0.04, 0.09, 0.15, 0.22, 0.32, 0.44, 0.52, 0.6, 0.68, 0.76, 0.84, 0.92, 1.0, 1.08];
seq("m_catch", MAN, CATCH, (t) => ground(blendPose(up(t), joy(t - 0.44), smooth((t - 0.4) / 0.24)), "L", 2));
const low = (t) => {
  const k = smooth((t + 0.3) / 0.28);
  const g = smooth((t - 0.02) / 0.2);
  const p = S.reachFor(S.setAt(0.7), [0.02, mix(0.8, 0.28, k), 0.46]);
  return blendPose(blendPose(S.setAt(0.6), p, k), S.setAt(0.15), 0.8 * g);
};
seq("m_low", MAN, CATCH, (t) => blendPose(low(t), joy(t - 0.44), smooth((t - 0.4) / 0.24)));
const dive = (t) => {
  const k = Math.min(1, Math.max(0, (t + 0.32) / 0.7));
  const q = [mix(0.7, 1.55, smooth(k * 2)), mix(1.0, 0.2, smooth(k * 1.9)), 0.05];
  const p = S.diveAt(k, 1, q);
  return t > 0.5 ? blendPose(p, pose({ hips: [0.75, 0.52, 0], hip: [0, 0.5, -0.3], back: [0, 0.7, -0.4], look: [0, 0, 0], footL: [0.35, 0, -0.25], footR: [0.1, 0, -0.45], toeL: [0, 0.9], toeR: [0, 1.0], handL: [1.05, 1.05, 0.35], handR: [0.55, 0.35, 0.4], poleL: [1, 0, 0], poleR: [-1, 0, 0] }), smooth((t - 0.5) / 0.4)) : blendPose(S.setAt(0.8), p, smooth((t + 0.4) / 0.14));
};
seq("m_dive", { ...MAN, view: { ...MAN.view, w: 760, cx: 230 } }, [-0.4, -0.32, -0.25, -0.18, -0.12, -0.06, 0, 0.05, 0.11, 0.18, 0.27, 0.4, 0.55, 0.72, 0.95], (t) => dive(t), { hand: "L" });
seq("m_ready", MAN, spread(0, 5 / 6, 6), (k) => S.setAt(0.9, Math.sin(k * 6.283)), { loop: 1.5 });
seq("m_crouch", MAN, spread(0, 0.4, 7), (t) => S.setAt(mix(0.05, 0.9, smooth(t / 0.4))));
seq("m_joy", { ...MAN, wear: ["body", "hands", "hair"] }, spread(0, 11 / 12, 12), (k) => S.cheerAt((k * 2 * Math.PI) / 4.4 / 2, 0), { loop: 0.72 });
seq("m_rue", MAN, spread(0, 0.9, 9), (t) => blendPose(S.setAt(0.4), S.aghastAt(), smooth(t / 0.5)));

/* fielding, from the stands: five sides, the rest are mirrored */
const hurl = (t) => {
  // the throw itself is a recording: gather, stride, whip through
  const p = wide.at(3.7 + t);
  return bend(p, { hips: [0, 0, 0] });
};
const base = wide.at(3.7);
const still = (p) => { const o = { ...p }; for (const k of ["hips", "footL", "footR", "handL", "handR", "ankleL", "ankleR"]) o[k] = add(p[k], [-base.hips[0], 0, -base.hips[2]]); return o; };
for (const d of DIRS) {
  seq(`f_run${d}`, small(d), spread(0, 13 / 14, 14), (k) => sprint.at(k), { loop: sprint.T });
  seq(`f_walk${d}`, small(d), spread(0, 11 / 12, 12), (k) => walk.at(k), { loop: walk.T });
  seq(`f_crouch${d}`, small(d), spread(0, 0.4, 6), (t) => S.setAt(mix(0.05, 0.85, smooth(t / 0.4))));
  seq(`f_set${d}`, small(d), [0], () => S.setAt(0.85));
  seq(`f_look${d}`, small(d), [0], () => S.setAt(0.05));
  seq(`f_hips${d}`, small(d), [0], () => S.hipsAt());
  seq(`f_pick${d}`, small(d), [-0.3, -0.2, -0.12, -0.05, 0, 0.08, 0.18, 0.3], (t) => blendPose(blendPose(S.setAt(0.5), S.reachFor(S.setAt(0.6), [0.02, 0.1, 0.46]), smooth((t + 0.32) / 0.3)), S.setAt(0.2), smooth((t - 0.04) / 0.26)));
  seq(`f_throw${d}`, small(d), [-0.36, -0.3, -0.24, -0.18, -0.13, -0.08, -0.04, 0, 0.05, 0.12, 0.22, 0.36], (t) => still(hurl(t)));
  seq(`f_cheer${d}`, small(d), spread(0, 7 / 8, 8), (k) => S.cheerAt((k * 2 * Math.PI) / 4.4 / 2, 0), { loop: 0.72 });
  seq(`r_run${d}`, runner(d), spread(0, 13 / 14, 14), (k) => withBat(sprint.at(k), k), { loop: sprint.T });
  seq(`r_wait${d}`, runner(d), [0], () => { const b = { o: [-0.27, 0.84, 0.14], d: unit([-0.05, -1, 0.3]), n: unit([0.1, 0.3, 1]) }; return { pose: { ...STAND, hips: [0, 0.95, 0], back: [0, 0.16, 0], handR: b.o, gripR: [unit([0, -0.62, 0.78]), unit([0.97, 0, 0.12])], handL: [0.28, 0.92, 0.12] }, bat: b }; });
}
seq("f_catch", small(0), [-0.3, -0.15, 0, 0.1, 0.25], up);
seq("f_dive", { ...small(0), view: { ...small(0).view, w: 420, cx: 130 } }, [-0.32, -0.2, -0.1, 0, 0.11, 0.27, 0.5, 0.9], dive, { hand: "L" });

/* the bowler's end, from behind: the other batter, and the umpire */
const easy = (k) => { const w = Math.sin(k * 6.283); const b = { o: [-0.27, 0.84 + 0.004 * w, 0.14], d: unit([-0.05, -1, 0.3]), n: unit([0.1, 0.3, 1]) }; return { pose: { ...STAND, hips: [0.012 * w, 0.95, 0], back: [0.02 * w, 0.16, 0], handR: b.o, gripR: [unit([0, -0.62, 0.78]), unit([0.97, 0, 0.12])], handL: [0.28, 0.92 + 0.004 * w, 0.12] }, bat: b }; };
seq("n_wait", NEAR, spread(0, 5 / 6, 6), easy, { loop: 3 });
seq("n_walk", NEAR, spread(0, 11 / 12, 12), (k) => withBat(walk.at(k), k), { loop: walk.T });
seq("n_run", NEAR, spread(0, 13 / 14, 14), (k) => withBat(sprint.at(k), k), { loop: sprint.T });
seq("n_come", { ...NEAR, view: { ...NEAR.view, yaw: 0 } }, spread(0, 13 / 14, 14), (k) => withBat(sprint.at(k), k), { loop: sprint.T });
seq("u_back", { ...UMP, view: { ...UMP.view, up: 9, yaw: 180 } }, spread(0, 5 / 6, 6), (k) => bend(S.umpireAt(null, 0), { hips: [0.01 * Math.sin(k * 6.283), 0.004 * Math.sin(k * 12.566), 0], look: [0.06 * Math.sin(k * 6.283), 0, 0], back: [0, 0.01 * Math.sin(k * 6.283), 0] }), { loop: 4 });

/* umpiring */
seq("u_stand", UMP, spread(0, 3 / 4, 4), (k) => bend(S.umpireAt(null, 0), { hips: [0.008 * Math.sin(k * 6.283), 0, 0], look: [0.05 * Math.sin(k * 6.283), 0, 0] }), { loop: 3 });
for (const [s, times] of [["out", spread(0, 0.6, 11)], ["six", spread(0, 0.55, 10)], ["wide", spread(0, 0.5, 9)]]) seq(`u_${s}`, UMP, times, (t) => S.umpireAt(s, Math.max(0, t)));
seq("u_four", UMP, spread(0, 1.42, 26), (t) => S.umpireAt("four", Math.max(0, t)));

writeFileSync(join(OUT, "notes.json"), JSON.stringify(notes));
console.log(Object.keys(notes).length, "sequences,", Object.values(notes).reduce((s, n) => s + n.t.length, 0), "pictures; sprint", sprint.speed.toFixed(2), "m/s every", sprint.T.toFixed(2), "s; walk", walk.speed.toFixed(2), walk.T.toFixed(2));
