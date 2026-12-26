/**
 * bvh.mjs: real movement. Reads recordings from the CMU motion capture library
 * (mocap.cs.cmu.edu, free to use) and turns each moment into a pose for our
 * figure: the same joints in the same directions, on our bones' lengths.
 */
import { readFileSync } from "node:fs";
import { add, cross, dot, flatten, len, lerp3, mix, mul, sub, times, turn, unit } from "../../js/core/vec.js";
import { REACH, SIZE, newBones, solve } from "./rig.js";

const R = Math.PI / 180;
const rot = { X: (a) => [1, 0, 0, 0, Math.cos(a), -Math.sin(a), 0, Math.sin(a), Math.cos(a)], Y: (a) => [Math.cos(a), 0, Math.sin(a), 0, 1, 0, -Math.sin(a), 0, Math.cos(a)], Z: (a) => [Math.cos(a), -Math.sin(a), 0, Math.sin(a), Math.cos(a), 0, 0, 0, 1] };

export function load(path) {
  const lines = readFileSync(path, "utf8").split(/\r?\n/);
  const joints = [];
  const stack = [];
  let i = 0;
  let width = 0;
  for (; !lines[i].startsWith("MOTION"); i++) {
    const w = lines[i].trim().split(/\s+/);
    if (w[0] === "ROOT" || w[0] === "JOINT" || w[0] === "End") {
      const j = { name: w[0] === "End" ? stack[stack.length - 1].name + "End" : w[1], parent: stack[stack.length - 1] || null, channels: [], at: width };
      joints.push(j);
      stack.push(j);
    } else if (w[0] === "OFFSET") stack[stack.length - 1].offset = w.slice(1, 4).map(Number);
    else if (w[0] === "CHANNELS") {
      const j = stack[stack.length - 1];
      j.at = width;
      j.channels = w.slice(2);
      width += j.channels.length;
    } else if (w[0] === "}") stack.pop();
  }
  const n = Number(lines[i + 1].split(":")[1]);
  const dt = Number(lines[i + 2].split(":")[1]);
  const data = lines.slice(i + 3, i + 3 + n).map((l) => l.trim().split(/\s+/).map(Number));
  const at = (f) => {
    const row = data[f];
    const out = {};
    for (const j of joints) {
      let m = [1, 0, 0, 0, 1, 0, 0, 0, 1];
      let p = j.offset;
      j.channels.forEach((c, k) => {
        const v = row[j.at + k];
        if (c.endsWith("position")) p = p.map((x, q) => (q === "XYZ".indexOf(c[0]) ? x + v : x));
        else m = times(m, rot[c[0]](v * R));
      });
      if (j.parent) {
        const q = out[j.parent.name];
        out[j.name] = { p: add(q.p, turn(q.m, p)), m: times(q.m, m) };
      } else out[j.name] = { p, m };
    }
    return out;
  };
  return { n, dt, at, secs: n * dt };
}

const angles = (left, up) => {
  const f = unit(cross(left, up));
  const u = cross(f, left);
  const pitch = Math.asin(Math.max(-1, Math.min(1, -f[1])));
  return [Math.atan2(f[0], f[2]), pitch, Math.atan2(left[1], u[1])];
};
const scratch = newBones();

/** One moment of a recording as a pose (see rig.js), still where it was. */
export function poseOf(j) {
  const P = (n) => j[n].p;
  const leg = len(sub(P("LeftLeg"), P("LeftUpLeg"))) + len(sub(P("LeftFoot"), P("LeftLeg")));
  const s = (SIZE.thigh + SIZE.shin) / leg;
  const S = (v) => mul(v, s);
  const hipL = unit(sub(P("LeftUpLeg"), P("RightUpLeg")));
  const mid = lerp3(P("LeftUpLeg"), P("RightUpLeg"), 0.5);
  const spine = unit(sub(P("Spine1") , mid));
  const hip = angles(hipL, unit(flatten(spine, hipL)));
  const shL = unit(sub(P("LeftArm"), P("RightArm")));
  const top = unit(sub(P("Neck1") || P("Neck"), P("Spine")));
  const back = angles(shL, unit(flatten(top, shL)));
  const hu = unit(sub(P("Head"), P("Neck1")));
  const look = angles(unit(flatten(mul(shL, 1), hu)), hu);
  const o = { hips: S(mid), hip, back, look: [look[0], look[1] - 0.25, look[2] * 0.6] };
  for (const [k, side] of [["L", "Left"], ["R", "Right"]]) {
    const ankle = S(P(side + "Foot"));
    const toe = sub(P(side + "ToeBase"), P(side + "Foot"));
    const l = len(toe);
    o["ankle" + k] = ankle;
    o["foot" + k] = [ankle[0], 0, ankle[2]];
    o["toe" + k] = [Math.atan2(toe[0], toe[2]), -Math.asin(toe[1] / l) - 0.22];
    const h = P(side + "UpLeg");
    const a = P(side + "Foot");
    const d = unit(sub(a, h));
    o["kneepole" + k] = unit(add(flatten(sub(P(side + "Leg"), h), d), [Math.sin(hip[0]) * 0.3, 0, Math.cos(hip[0]) * 0.3], 0.35));
    o["hand" + k] = [0, 1, 0.2];
    o["pole" + k] = [0, -1, 0];
  }
  const seen = solve(o, scratch);
  for (const [k, side] of [["L", "Left"], ["R", "Right"]]) {
    const sh = P(side + "Arm");
    const w = sub(P(side + "Hand"), sh);
    const arm = len(sub(P(side + "ForeArm"), sh)) + len(sub(P(side + "Hand"), P(side + "ForeArm")));
    o["hand" + k] = add(seen["shoulder" + k], w, (REACH / arm) * 0.985);
    const d = unit(w);
    o["pole" + k] = unit(add(flatten(sub(P(side + "ForeArm"), sh), d), [0, -0.2, -0.1], 0.15));
  }
  return o;
}

const KEYS = ["hips", "hip", "back", "look", "footL", "footR", "ankleL", "ankleR", "toeL", "toeR", "handL", "handR", "poleL", "poleR", "kneepoleL", "kneepoleR"];
const near = (a, b) => b + Math.round((a - b) / (2 * Math.PI)) * 2 * Math.PI;
/** Between two poses; headings take the short way round. */
export function meld(a, b, k) {
  const o = { ...a };
  for (const n of KEYS) if (a[n] && b[n]) o[n] = a[n].map((v, i) => mix(v, (n === "hip" || n === "back" || n === "look" || n.startsWith("toe")) && i === 0 ? near(b[n][0], v) : b[n][i], k));
  return o;
}
/** Turn about the vertical and move. */
export function place(p, yaw, by) {
  const [c, s] = [Math.cos(yaw), Math.sin(yaw)];
  const o = { ...p };
  for (const n of KEYS) {
    if (!p[n]) continue;
    if (n === "hip" || n === "back" || n === "look" || n.startsWith("toe")) o[n] = [p[n][0] + yaw, ...p[n].slice(1)];
    else {
      const v = n.includes("pole") ? p[n] : add(p[n], by);
      o[n] = [v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c];
    }
  }
  return o;
}
/** A recording as a function of time, facing z, its feet on our ground. */
export function clip(path, from, to, { yaw = null, turn = 0 } = {}) {
  const b = load(path);
  const F = (t) => {
    const f = Math.max(1, Math.min(b.n - 2, t / b.dt));
    const i = Math.floor(f);
    return meld(poseOf(b.at(i)), poseOf(b.at(i + 1)), f - i);
  };
  let low = 9;
  for (let t = from; t < to; t += 0.03) {
    const p = F(t);
    low = Math.min(low, p.ankleL[1], p.ankleR[1]);
  }
  const [a, z] = [F(from).hips, F(to).hips];
  const way = (yaw ?? -Math.atan2(z[0] - a[0], z[2] - a[2])) + turn;
  const by = [-a[0], SIZE.ankle - low, -a[2]];
  return { at: (t) => place(F(t), way, by), dist: Math.hypot(z[0] - a[0], z[2] - a[2]), speed: Math.hypot(z[0] - a[0], z[2] - a[2]) / (to - from), secs: b.secs };
}
/** One full stride out of a run, closed into a loop and run on the spot. */
export function stride(path, from, guess) {
  const c = clip(path, from, from + guess);
  const gap = (a, b) => ["ankleL", "ankleR", "handL", "handR"].reduce((s, n) => s + len(sub(sub(a[n], [0, 0, a.hips[2]]), sub(b[n], [0, 0, b.hips[2]]))), 0);
  let best = [9, guess];
  const p0 = c.at(from);
  for (let d = guess * 0.75; d < guess * 1.3; d += 0.004) {
    const g = gap(p0, c.at(from + d));
    if (g < best[0]) best = [g, d];
  }
  const T = best[1];
  const v = c.at(from + T).hips[2] / T;
  const still = (t) => {
    const p = c.at(from + t);
    return place(p, 0, [-p.hips[0], 0, -v * t]);
  };
  // the last part leans into the first so that the join does not show
  const at = (k) => {
    const t = (((k % 1) + 1) % 1) * T;
    const e = Math.max(0, (t - T * 0.7) / (T * 0.3));
    const p = still(t);
    return e > 0 ? meld(p, still(t - T), e * e * (3 - 2 * e)) : p;
  };
  return { at, T, speed: v, gap: best[0] };
}
export { dot };
