/**
 * stances.js: how cricketers move. Every function returns a pose for rig.js in
 * the person's own frame (x left, y up, z ahead). Nothing is played back from a
 * recording: feet, hips and shoulders are placed for the ball in question, and
 * the hands follow the bat. No drawing here, so the pads that a ball can hit in
 * the simulation are the ones on the screen.
 */
import { BAT } from "../../js/config.js";
import { RAD, add, clamp, cross, len, lerp3, mix, mul, ramp, smooth, sub, unit } from "../../js/core/vec.js";
import { LIFTED, TAPPING, between } from "../../js/game/batting.js";
import { REACH, SIZE, blendPose, newBones, pose, solve } from "./rig.js";

const d3 = (a, b = 0, c = 0) => [a * RAD, b * RAD, c * RAD];
const scratch = newBones();

/* --------------------------------------------------------------- batting */

/** Side-on, knees bent, weight even: waiting with the bat raised. */
export const READY = pose({
  hips: [0.33, 0.855, -0.03], hip: d3(-60, 14), back: d3(-52, 27, -4), look: d3(-8, 10),
  footL: [0.24, 0, 0.27], footR: [0.4, 0, -0.27], toeL: [-46 * RAD, 0], toeR: [-80 * RAD, 0], kneeL: -34 * RAD, kneeR: -62 * RAD,
  poleL: [0.2, -0.45, 1], poleR: [0.1, -0.5, -1],
});

/** Where the body is as bat meets ball, by movement. c is the ball. */
export const MEET = {
  drive(c) {
    const x = clamp(c[0] + 0.2, -0.6, 0.55);
    const z = clamp(c[2] - 0.12, 0.35, 0.95);
    return pose({
      hips: [mix(0.32, x + 0.08, 0.6), 0.835, z * 0.5], hip: d3(-46, 13), back: d3(-54, 34, -7), look: d3(-16, 34),
      footL: [x, 0, z], toeL: [-36 * RAD, 0], kneeL: -22 * RAD, footR: [0.31, 0, -0.27], toeR: [-76 * RAD, 0.62], kneeR: -40 * RAD,
      poleL: [0.45, 0.25, 0.9], poleR: [0.65, -0.9, -0.25],
    });
  },
  flick(c) {
    const x = clamp(c[0] + 0.17, -0.4, 0.6);
    const z = clamp(c[2] - 0.12, 0.25, 0.8);
    return pose({
      hips: [mix(0.32, x + 0.08, 0.6), 0.86, z * 0.45], hip: d3(-40, 10), back: d3(-40, 28, -4), look: d3(-8, 32),
      footL: [x, 0, z], toeL: [-24 * RAD, 0], kneeL: -12 * RAD, footR: [0.32, 0, -0.26], toeR: [-70 * RAD, 0.5], kneeR: -38 * RAD,
      poleL: [0.6, 0.1, 0.8], poleR: [0.6, -0.9, -0.2],
    });
  },
  slog(c) {
    const x = clamp(c[0] + 0.42, -0.1, 0.85);
    return pose({
      hips: [mix(0.32, x, 0.45), 0.86, 0.13], hip: d3(-28, 8), back: d3(-34, 24, -10), look: d3(-12, 26),
      footL: [x, 0, clamp(c[2] - 0.1, 0.3, 0.7)], toeL: [4 * RAD, 0], kneeL: 0, footR: [0.27, 0, -0.27], toeR: [-62 * RAD, 0.6], kneeR: -28 * RAD,
      poleL: [0.6, 0.1, 0.8], poleR: [0.5, -0.9, -0.3],
    });
  },
  /** Laid back, letting it come: weight on the back foot, eyes over the bat. */
  late(c) {
    const x = clamp(c[0] + 0.66, -0.25, 0.4);
    return pose({
      hips: [x + 0.08, 0.86, -0.26], hip: d3(-84, 16), back: d3(-74, 34, -4), look: d3(-52, 26),
      footR: [x - 0.0, 0, -0.52], toeR: [-98 * RAD, 0], kneeR: -90 * RAD, footL: [0.3, 0, 0.06], toeL: [-66 * RAD, 0.2], kneeL: -58 * RAD,
      poleL: [0.3, 0.1, 1], poleR: [0.4, -0.9, -0.5],
    });
  },
  punch(c) {
    const x = clamp(c[0] + 0.3, -0.25, 0.5);
    // up on the toes for the one that climbs
    const tall = clamp((c[1] - 0.76) / 0.26);
    return pose({
      hips: [x + 0.06, 0.915 + 0.055 * tall, -0.42], hip: d3(-68, 4), back: d3(-66, 16, -4), look: d3(-14, 18),
      footR: [x + 0.02, 0, -0.6], toeR: [-88 * RAD, 0.3 * tall], kneeR: -75 * RAD, footL: [x + 0.06, 0, -0.2], toeL: [-60 * RAD, 0.3], kneeL: -45 * RAD,
      poleL: [0.4, 0.15, 0.95], poleR: [0.6, -0.9, -0.4],
    });
  },
  cut(c) {
    const x = clamp(c[0] + 0.78, -0.28, 0.34);
    return pose({
      hips: [x + 0.08, 0.87, -0.3], hip: d3(-92, 12), back: d3(-88, 32, -4), look: d3(-62, 22),
      footR: [x - 0.02, 0, -0.55], toeR: [-104 * RAD, 0], kneeR: -96 * RAD, footL: [0.3, 0, 0.06], toeL: [-70 * RAD, 0.3], kneeL: -62 * RAD,
      poleL: [0.3, -0.2, 1], poleR: [0.3, -0.9, -0.7],
    });
  },
  pull(c) {
    const x = clamp(c[0] + 0.5, 0.05, 0.6);
    return pose({
      hips: [x, 0.93, -0.22], hip: d3(-34, 5), back: d3(-34, 15, -4), look: d3(-10, 6),
      footR: [x - 0.18, 0, -0.52], toeR: [-62 * RAD, 0], kneeR: -50 * RAD, footL: [x + 0.2, 0, 0.12], toeL: [-8 * RAD, 0], kneeL: -8 * RAD,
      poleL: [0.6, 0.1, 0.8], poleR: [0.2, -0.8, -0.7],
    });
  },
  sweep(c) {
    const x = clamp(c[0] + 0.24, -0.4, 0.6);
    const z = clamp(c[2] - 0.42, 0.5, 1.0);
    return pose({
      hips: [mix(0.3, x, 0.5), 0.52, 0.16], hip: d3(-36, 18), back: d3(-34, 30, -6), look: d3(-14, 30),
      footL: [x, 0, z], toeL: [-24 * RAD, 0], kneeL: -16 * RAD, footR: [0.32, 0, -0.42], toeR: [-52 * RAD, 1.15], kneeR: -28 * RAD,
      poleL: [0.6, 0.1, 0.8], poleR: [0.4, -0.7, -0.6],
    });
  },
  reverse(c) {
    const p = MEET.sweep(c);
    return { ...p, back: d3(-70, 42, 4), hip: d3(-52, 20), look: d3(-30, 32) };
  },
  scoop(c) {
    const x = clamp(c[0] + 0.3, -0.2, 0.6);
    return pose({
      hips: [x + 0.04, 0.62, 0.12], hip: d3(-36, 16), back: d3(-32, 34), look: d3(-8, 26),
      footL: [x, 0, 0.55], toeL: [-24 * RAD, 0], kneeL: -14 * RAD, footR: [0.3, 0, -0.32], toeR: [-56 * RAD, 0.9], kneeR: -30 * RAD,
      poleL: [0.6, -0.1, 0.8], poleR: [0.4, -0.8, -0.5],
    });
  },
};

/** ...and where the follow-through leaves it. */
export const END = {
  drive: (m) => ({ ...m, hips: add(m.hips, [0.0, 0.045, 0.06]), hip: d3(-34, 8), back: d3(-30, 18, 10), look: d3(-8, 12), toeR: [m.toeR[0] + 0.2, 0.85], poleL: [0.9, -0.4, 0.2], poleR: [-0.5, -0.7, 0.6] }),
  flick: (m) => ({ ...m, hips: add(m.hips, [0.02, 0.05, 0.02]), hip: d3(-20, 6), back: d3(-6, 12, -4), look: d3(16, 6), toeR: [m.toeR[0] + 0.25, 0.7], poleL: [0.9, -0.3, 0.1], poleR: [-0.4, -0.8, 0.5] }),
  slog: (m) => ({ ...m, hips: add(m.hips, [0.05, 0.05, 0.04]), hip: d3(14, 2), back: d3(38, -2, -8), look: d3(12, -8), toeR: [-20 * RAD, 0.95], kneeR: 0, poleL: [0.6, -0.8, -0.3], poleR: [-0.3, -0.4, 0.8] }),
  punch: (m) => ({ ...m, hips: add(m.hips, [0, 0.02, 0.07]), hip: d3(-56, 3), back: d3(-46, 9, -4), look: d3(-8, 6), toeL: [m.toeL[0], 0.1], poleL: [0.8, -0.1, 0.5], poleR: [-0.1, -1, 0.3] }),
  cut: (m) => ({ ...m, hips: add(m.hips, [0.02, 0.03, 0.02]), hip: d3(-76, 8), back: d3(-58, 18, -2), look: d3(-74, 6), poleL: [0.6, -0.6, 0.6], poleR: [-0.3, -0.8, 0.2] }),
  late: (m) => ({ ...m, hips: add(m.hips, [0.01, 0.03, 0.02]), hip: d3(-78, 10), back: d3(-68, 24, -2), look: d3(-78, 14), poleL: [0.4, -0.2, 0.9], poleR: [0.2, -0.9, -0.3] }),
  pull: (m) => ({ ...m, hips: add(m.hips, [0.05, 0.02, 0.05]), hip: d3(22, 2), back: d3(48, 2, -5), look: d3(44, -4), toeR: [-6 * RAD, 0.7], kneeR: 6 * RAD, toeL: [22 * RAD, 0], poleL: [0.7, -0.7, -0.2], poleR: [-0.2, -0.5, 0.9] }),
  sweep: (m) => ({ ...m, hips: add(m.hips, [0.02, 0.03, 0.02]), hip: d3(-10, 16), back: d3(18, 24, -4), look: d3(40, 8), poleL: [0.8, -0.5, 0], poleR: [-0.2, -0.6, 0.8] }),
  reverse: (m) => ({ ...m, back: d3(-88, 34, 6), look: d3(-74, 14) }),
  scoop: (m) => ({ ...m, hips: add(m.hips, [0, 0.12, 0]), back: d3(-24, 14), look: d3(20, -20), poleL: [0.8, -0.4, 0.4], poleR: [-0.3, -0.8, 0.5] }),
};

/** Leaning into the ball's length before the shot is chosen: -1 back, 1 forward. */
function press(k) {
  if (k > 0) return blendPose(READY, MEET.drive([-0.02, 0.4, 0.62]), 0.34 * k);
  return blendPose(READY, MEET.punch([-0.02, 0.9, 0.05]), -0.42 * k);
}

/** Hands on the bat, and the body moved so that both can reach it. */
export function hold(p, bat, times = 3) {
  const palm = mul(bat.n, -1);
  // The handle lies a little across the palm.
  const w = cross(bat.d, bat.n);
  const a1 = unit(add(bat.d, w, 0.25));
  const o = { ...p, handL: bat.o, gripL: [a1, palm], handR: add(bat.o, bat.d, BAT.low), gripR: [a1, bat.n] };
  o.hips = p.hips.slice();
  for (let i = 0; i < times; i++) {
    const s = solve(o, scratch);
    let move = [0, 0, 0];
    for (const h of "LR") {
      const v = sub(s["wrist" + h], s["shoulder" + h]);
      const l = len(v);
      if (l > REACH * 0.965) move = add(move, unit(v), (l - REACH * 0.965) * 0.75);
      else if (l < 0.3) move = add(move, unit(v), (l - 0.3) * 0.6);
    }
    if (len(move) < 0.004) break;
    o.hips = add(o.hips, [move[0], move[1] * 0.7, move[2]]);
    // Reaching down is done with the back as well as the knees.
    if (move[1] < 0) o.back = [o.back[0], o.back[1] - move[1] * 0.9, o.back[2]];
    o.hips[1] = clamp(o.hips[1], 0.42, SIZE.hip);
  }
  return o;
}

/**
 * The striker at a moment.
 * @param {object} q  t: clock with 0 at release; stroke: from batting.play or
 *                    null; lean: -1..1; lift: 0 bat grounded .. 1 raised;
 *                    leave: 0..1 lifting the bat out of the way; tap: time for
 *                    tapping the bat
 * @returns {{pose, bat}} bat in the batter's frame
 */
export function batterAt({ t, stroke = null, lean = 0, lift = 1, leave = 0, tap = 0 }) {
  if (!stroke) {
    const rock = Math.sin(tap * 5.2);
    const ground = { ...TAPPING, o: add(TAPPING.o, [0, 0.03 * Math.max(0, rock) * (1 - lift), 0]) };
    let bat = between(ground, LIFTED, smooth(lift));
    let p = blendPose({ ...READY, hips: add(READY.hips, [0, 0.02 * (1 - lift), 0]), back: d3(-76, 33, -2), look: d3(-6, 10) }, press(lean), smooth(lift));
    if (leave > 0) {
      const up = { o: [0.16, 1.42, 0.02], d: unit([-0.1, 0.96, -0.25]), n: unit([-0.9, 0, 0.4]) };
      bat = between(bat, up, smooth(leave));
      p = blendPose(p, { ...MEET.drive([-0.1, 0.4, 0.55]), back: d3(-66, 14), look: d3(-30, 20), poleL: READY.poleL, poleR: READY.poleR }, 0.7 * smooth(leave));
    }
    return { pose: hold(p, bat), bat };
  }
  const { swing, c, shot } = stroke;
  const bat = swing.at(t);
  const body = shot.body;
  const m = MEET[body](c);
  const a = press(stroke.lean || 0);
  const k = smooth((t - swing.t0) / ((swing.hit - swing.t0) * 0.96));
  let p = blendPose(a, m, k);
  if (t > swing.hit) {
    const soft = shot.id.startsWith("block");
    const e = END[body](m);
    if (soft) e.hips = add(m.hips, [0, 0.01, 0.01]), (e.back = m.back), (e.hip = m.hip);
    p = blendPose(m, e, smooth((t - swing.hit) / 0.4) * (soft ? 0.5 : 1));
  }
  // The feet leave the ground to get there.
  const air = Math.sin(Math.PI * clamp(k));
  for (const s of "LR") {
    const far = len(sub(m["foot" + s], a["foot" + s]));
    p["foot" + s] = add(p["foot" + s], [0, 1, 0], air * Math.min(0.09, far * 0.16));
  }
  return { pose: hold(p, bat), bat };
}

/** The parts of a batter that a ball can run into: pads and thighs. */
export function legsOf(seen) {
  const out = [];
  for (const s of "LR") {
    out.push([seen["ankle" + s], add(seen["knee" + s], unit(sub(seen["knee" + s], seen["ankle" + s])), 0.1), 0.095]);
    out.push([seen["knee" + s], seen["hip" + s], 0.085]);
  }
  return out;
}

/* ---------------------------------------------------------------- running */

/** Running on the spot at a speed; the caller moves the person along.
 *  phase runs 0..1 for two steps. */
export function runAt(phase, v, { carry = null, lean = 0 } = {}) {
  const hard = clamp(v / 7);
  const step = mix(0.42, 1.75, hard); // length of one step
  const down = mix(0.62, 0.34, hard); // share of the cycle a foot is planted
  const half = step * down; // travels this far back while planted
  const foot = (q) => {
    q = ((q % 1) + 1) % 1;
    if (q < down) {
      const k = q / down;
      return { z: half * (1 - 2 * k) + 0.05, y: 0, pitch: k > 0.6 ? (k - 0.6) * 1.9 : (0.12 - k) * 1.2 * hard };
    }
    const k = (q - down) / (1 - down);
    const e = smooth(k);
    return { z: mix(-half, half, e) + 0.05, y: Math.sin(Math.PI * Math.pow(k, 0.8)) * mix(0.09, 0.42, hard), pitch: mix(0.8, -0.2, k) * mix(0.6, 1.3, hard) };
  };
  const [l, r] = [foot(phase), foot(phase + 0.5)];
  const s = Math.sin(phase * 2 * Math.PI + 0.6);
  const bob = Math.cos(phase * 4 * Math.PI + 0.4) * mix(0.012, 0.035, hard);
  const arm = (k, sg) => {
    // k: 1 forward, -1 back; elbows bent when running hard
    const f = mix(0.16, 0.3, hard) * k;
    return [sg * mix(0.29, 0.2, hard), mix(0.9, 1.16, hard) + Math.max(0, k) * 0.2 * hard + Math.abs(k) * 0.03, 0.1 * hard + f + 0.05];
  };
  const p = pose({
    hips: [0, mix(0.95, 0.9, hard) + bob, 0], hip: [-s * 0.14 * (0.4 + hard), 0.05 + 0.1 * hard, lean * 0.5], back: [s * 0.24 * (0.4 + hard), 0.06 + 0.22 * hard, lean], look: [0, 0.04, lean * 0.5],
    footL: [0.1, l.y, l.z], footR: [-0.1, r.y, r.z], toeL: [0.06, l.pitch], toeR: [-0.06, r.pitch],
    handL: arm(-s, 1), handR: arm(s, -1), poleL: [0.5, -0.5, -1], poleR: [-0.5, -0.5, -1],
  });
  if (carry) carry(p, s);
  return p;
}
/** Cycles per second at a speed, to go with runAt. */
export const cadence = (v) => v / (2 * mix(0.42, 1.75, clamp(v / 7)));

/** Running with a bat in one hand (the right). */
export const withBat = (p, s) => {
  p.handR = [-0.27, 0.92 + 0.05 * s, 0.12 + 0.14 * s];
  p.gripR = [unit([-0.15, -0.35 + 0.15 * s, 1]), unit([0.95, 0, 0.1])];
};

/* ---------------------------------------------------------------- bowling */

/** Seconds before release at which the run-up turns into the leap. */
export const LEAP = 0.62;
/**
 * A right-armer's action, t = 0 at release, in a frame fixed to the ground:
 * the front foot lands at the origin, z toward the batter.
 */
const key = (t, p) => ({ t, p: pose(p) });
const ACTION = {
  pace: [
    key(-0.62, { hips: [-0.02, 0.98, -2.5], hip: d3(-14, 8), back: d3(-20, 12), look: d3(0, 6), footL: [0.08, 0, -2.3], toeL: [0, 0.4], footR: [-0.12, 0.3, -2.9], toeR: [0, 0.9], handR: [-0.26, 1.2, -2.3], handL: [0.22, 1.2, -2.2] }),
    key(-0.42, { hips: [-0.02, 1.14, -1.85], hip: d3(-46, 2), back: d3(-60, -4, 4), look: d3(-2, 2), footL: [0.0, 0.42, -1.55], toeL: [-0.2, 0.3], footR: [-0.1, 0.22, -1.75], toeR: [-1.1, 0.3], handR: [-0.2, 1.42, -1.62], handL: [-0.02, 1.78, -1.55] }),
    key(-0.24, { hips: [-0.05, 0.96, -1.18], hip: d3(-62, -4), back: d3(-78, -14, 6), look: d3(-2, 4), footL: [0.02, 0.5, -0.72], toeL: [-0.1, -0.2], footR: [-0.06, 0, -1.28], toeR: [-1.35, 0], handR: [-0.24, 0.98, -1.7], handL: [0.02, 2.02, -0.78] }),
    key(-0.1, { hips: [-0.03, 0.93, -0.55], hip: d3(-34, 0), back: d3(-44, -12, 10), look: d3(0, 6), footL: [0.02, 0, 0.0], toeL: [0.02, -0.18], footR: [-0.08, 0, -1.26], toeR: [-0.9, 0.85], handR: [-0.36, 1.7, -1.02], handL: [0.12, 1.72, 0.08] }),
    key(0, { hips: [-0.02, 0.96, -0.2], hip: d3(4, 12), back: d3(12, 16, 12), look: d3(0, 14), footL: [0.02, 0, 0.0], toeL: [0.04, 0], footR: [-0.12, 0.16, -0.95], toeR: [-0.3, 1.1], handR: [-0.24, 2.14, 0.06], handL: [0.36, 1.1, -0.2] }),
    key(0.1, { hips: [0.02, 0.9, 0.22], hip: d3(22, 34), back: d3(38, 52, 6), look: d3(4, 26), footL: [0.02, 0, 0.0], toeL: [0.06, 0.5], footR: [-0.12, 0.3, -0.2], toeR: [0, 0.9], handR: [0.12, 1.0, 0.92], handL: [0.44, 1.32, -0.25] }),
    key(0.24, { hips: [0.05, 0.86, 0.72], hip: d3(26, 40), back: d3(50, 62), look: d3(2, 24), footL: [0.04, 0.12, -0.05], toeL: [0.1, 1.2], footR: [-0.1, 0, 0.95], toeR: [0, 0], handR: [0.42, 0.68, 0.86], handL: [0.4, 1.35, 0.12] }),
    key(0.46, { hips: [0.05, 0.9, 1.5], hip: d3(4, 24), back: d3(8, 32), look: d3(0, 8), footL: [0.12, 0, 1.75], toeL: [0, 0], footR: [-0.1, 0.1, 0.95], toeR: [0, 0.95], handR: [-0.1, 0.98, 1.85], handL: [0.32, 1.02, 1.4] }),
  ],
  spin: [
    key(-0.62, { hips: [-0.02, 0.96, -1.5], hip: d3(-20, 6), back: d3(-24, 8), look: d3(0, 5), footL: [0.08, 0, -1.35], toeL: [0, 0.3], footR: [-0.12, 0.1, -1.75], toeR: [-0.2, 0.7], handR: [-0.16, 1.2, -1.2], handL: [0.12, 1.24, -1.16] }),
    key(-0.42, { hips: [-0.02, 0.99, -1.12], hip: d3(-50, 2), back: d3(-62, 0, 3), look: d3(-2, 3), footL: [0.05, 0.16, -1.1], toeL: [-0.2, 0.5], footR: [-0.1, 0.06, -1.02], toeR: [-1.0, 0], handR: [-0.2, 1.22, -0.98], handL: [0.0, 1.62, -0.84] }),
    key(-0.26, { hips: [-0.04, 0.93, -0.72], hip: d3(-62, 0), back: d3(-76, -7, 4), look: d3(-2, 4), footL: [0.02, 0.24, -0.34], toeL: [-0.1, -0.1], footR: [-0.06, 0, -0.85], toeR: [-1.3, 0], handR: [-0.3, 1.0, -1.12], handL: [0.04, 1.92, -0.38] }),
    key(-0.11, { hips: [-0.03, 0.93, -0.36], hip: d3(-34, 2), back: d3(-42, -6, 8), look: d3(0, 6), footL: [0.02, 0, 0.0], toeL: [0.02, 0], footR: [-0.08, 0, -0.85], toeR: [-0.9, 0.7], handR: [-0.42, 1.72, -0.72], handL: [0.14, 1.6, 0.12] }),
    key(0, { hips: [-0.02, 0.97, -0.13], hip: d3(2, 8), back: d3(10, 10, 9), look: d3(0, 10), footL: [0.02, 0, 0.0], toeL: [0.04, 0], footR: [-0.12, 0.1, -0.66], toeR: [-0.4, 1.0], handR: [-0.28, 2.06, 0.08], handL: [0.34, 1.12, -0.1] }),
    key(0.12, { hips: [0.0, 0.94, 0.12], hip: d3(18, 18), back: d3(34, 30, 4), look: d3(2, 14), footL: [0.02, 0, 0.0], toeL: [0.06, 0.2], footR: [-0.12, 0.2, -0.12], toeR: [0, 0.6], handR: [0.06, 1.12, 0.62], handL: [0.42, 1.2, -0.15] }),
    key(0.28, { hips: [0.02, 0.93, 0.34], hip: d3(14, 14), back: d3(22, 24), look: d3(0, 8), footL: [0.04, 0, 0.0], toeL: [0.1, 0.5], footR: [-0.14, 0, 0.5], toeR: [0, 0], handR: [0.14, 0.98, 0.66], handL: [0.36, 1.05, 0.2] }),
    key(0.5, { hips: [0, 0.94, 0.5], hip: d3(0, 8), back: d3(0, 14), look: d3(0, 4), footL: [0.14, 0, 0.55], toeL: [0.1, 0], footR: [-0.16, 0, 0.5], toeR: [-0.1, 0], handR: [-0.24, 1.0, 0.82], handL: [0.26, 1.0, 0.82] }),
  ],
};
/** Middle of three: a smooth curve through the keys. */
const curve = (a, b, c, d, k) => 0.5 * (2 * b + (c - a) * k + (2 * a - 5 * b + 4 * c - d) * k * k + (3 * b - a - 3 * c + d) * k * k * k);
export function actionAt(t, kind) {
  const K = ACTION[kind];
  let i = 0;
  while (i < K.length - 2 && t > K[i + 1].t) i++;
  const k = clamp((t - K[i].t) / (K[i + 1].t - K[i].t));
  const get = (j) => K[clamp(j, 0, K.length - 1)].p;
  const [a, b, c, d] = [get(i - 1), get(i), get(i + 1), get(i + 2)];
  const o = {};
  for (const n in b) o[n] = typeof b[n] === "number" ? mix(b[n], c[n], k) : b[n].map((v, j) => (n.startsWith("foot") || n.startsWith("toe") ? mix(v, c[n][j], smooth(k)) : curve(a[n][j], v, c[n][j], d[n][j], k)));
  for (const f of ["footL", "footR"]) o[f][1] = Math.max(0, o[f][1]);
  // The bowling arm is straight and goes over in a circle round the shoulder.
  const s = solve(o, scratch);
  const deg = kind === "pace" ? [[-0.42, -60], [-0.24, -150], [-0.1, -62], [0, 6], [0.1, 118], [0.24, 175]] : [[-0.42, -50], [-0.26, -140], [-0.11, -58], [0, 6], [0.12, 112], [0.28, 170]];
  const A = clampCurve(deg, t);
  const w = ramp(t, -0.4, -0.25) * (1 - ramp(t, 0.1, 0.26));
  if (w > 0) {
    const r = REACH * 0.99;
    const out = 0.14 * Math.cos(A * RAD * 0.5);
    const dir = unit([-out, Math.cos(A * RAD), Math.sin(A * RAD)]);
    o.handR = lerp3(o.handR, add(s.shoulderR, dir, r), w);
    o.poleR = lerp3(o.poleR, [-1, 0.1, 0], w);
  }
  return o;
}
function clampCurve(K, t) {
  if (t <= K[0][0]) return K[0][1];
  for (let i = 1; i < K.length; i++) if (t < K[i][0]) return mix(K[i - 1][1], K[i][1], (t - K[i - 1][0]) / (K[i][0] - K[i - 1][0]));
  return K[K.length - 1][1];
}
/** Where the group's origin is relative to the front foot when the run-up joins. */
export const joinOf = (kind) => ACTION[kind][0].p.hips[2];

/* --------------------------------------------------------------- fielding */

/** Walking in, then set: knees bent, hands ready. low 0..1 */
export function setAt(low, sway = 0) {
  return pose({
    hips: [0.01 * sway, mix(0.95, 0.76, low), -0.07 * low], hip: [0, 0.05 + 0.4 * low, 0], back: [0.03 * sway, 0.06 + 0.72 * low, 0], look: [0, 0.02 + 0.08 * low, 0],
    footL: [mix(0.15, 0.27, low), 0, 0.03], footR: [-mix(0.15, 0.27, low), 0, -0.03], toeL: [0.25, 0.12 * low], toeR: [-0.25, 0.12 * low],
    handL: [mix(0.28, 0.16, low), mix(0.93, 0.62, low), mix(0.12, 0.42, low)], handR: [-mix(0.28, 0.16, low), mix(0.93, 0.62, low), mix(0.12, 0.42, low)],
    poleL: [0.8, -0.1, -0.6], poleR: [-0.8, -0.1, -0.6],
  });
}
/** Keeper: squatting with the gloves together; up comes with the ball. */
export function squatAt(rise, reach = null) {
  const p = pose({
    hips: [0, mix(0.42, 0.84, rise), mix(-0.2, -0.06, rise)], hip: [0, mix(0.5, 0.35, rise), 0], back: [0, mix(0.62, 0.55, rise), 0], look: [0, mix(-0.02, 0.1, rise), 0],
    footL: [0.24, 0, 0.0], footR: [-0.24, 0, 0.0], toeL: [0.5, mix(0.55, 0.05, rise)], toeR: [-0.5, mix(0.55, 0.05, rise)], kneeL: 0.62, kneeR: -0.62,
    handL: [0.07, mix(0.34, 0.8, rise), mix(0.42, 0.46, rise)], handR: [-0.07, mix(0.34, 0.8, rise), mix(0.42, 0.46, rise)],
    poleL: [1, -0.2, -0.3], poleR: [-1, -0.2, -0.3], palmL: [0, 0.2, 1], palmR: [0, 0.2, 1],
  });
  return reach ? reachFor(p, reach) : p;
}
/** Both hands to a ball at q (own frame); the body leans, bends or jumps to it. */
export function reachFor(p, q, both = true) {
  const o = { ...p, hips: p.hips.slice(), back: p.back.slice() };
  const h = q[1];
  o.back[1] = clamp(p.back[1] + (1.15 - h) * 0.75, -0.25, 1.5);
  o.hips[1] = clamp(h < 0.8 ? mix(0.62, p.hips[1], h / 0.8) : p.hips[1], 0.45, 0.97);
  o.back[2] = clamp(-q[0] * 0.5, -0.6, 0.6);
  o.look = [clamp(Math.atan2(q[0], Math.max(q[2], 0.1)), -0.8, 0.8), clamp((1.5 - h) * 0.7, -0.8, 1), 0];
  if (h > 2.05) for (const f of ["footL", "footR"]) o[f] = add(o[f], [0, Math.min(0.5, h - 2.05), 0]);
  if (h > 2.05) o.hips[1] += Math.min(0.5, h - 2.05);
  o.handL = add(q, [0.045, -0.03, -0.08]);
  if (both) o.handR = add(q, [-0.045, -0.03, -0.08]);
  o.palmL = h > 1.3 ? [0, 0.1, 1] : [0, 0.8, 0.6];
  o.palmR = o.palmL;
  return o;
}
/** Full stretch, off the ground to one side (sg > 0 left). k 0..1 through it. */
export function diveAt(k, sg, q) {
  const f = Math.sin(Math.min(1, k * 1.25) * Math.PI);
  const tilt = smooth(k * 1.8) * 1.25;
  const y = mix(0.8, 0.2, smooth((k - 0.15) / 0.6)) + 0.22 * f;
  return pose({
    hips: [sg * mix(0, 0.45, smooth(k * 1.5)), y, 0], hip: [0, 0.15, -sg * tilt], back: [0, 0.15, -sg * tilt * 1.08], look: [sg * 0.2, 0, -sg * 0.7],
    footL: [sg * mix(0.15, -0.42, smooth(k * 1.6)) + 0.08, y * 0.75 * smooth(k * 2), -0.05], footR: [sg * mix(0.15, -0.42, smooth(k * 1.6)) - 0.08, y * 0.6 * smooth(k * 2), -0.12], toeL: [0, 0.9], toeR: [0, 0.9],
    handL: add(q, [0.04, 0, -0.03]), handR: add(q, [-0.04, 0, -0.03]), poleL: [0, 1, -0.5], poleR: [0, 1, -0.5],
  });
}
/** Overarm throw, k 0..1, release at about 0.55. */
export function throwAt(k) {
  const a = pose({ hips: [0, 0.92, -0.06], hip: d3(-52, 4), back: d3(-74, -8, 6), look: d3(0, 0), footL: [0.1, 0.12, 0.42], footR: [-0.12, 0, -0.32], toeL: [0, 0], toeR: [-1.2, 0], handR: [-0.62, 1.52, -0.42], handL: [0.12, 1.5, 0.55], poleR: [-0.4, -0.6, -1], poleL: [0.8, -0.2, 0] });
  const b = pose({ hips: [0, 0.9, 0.2], hip: d3(12, 14), back: d3(26, 20, 10), look: d3(0, 6), footL: [0.1, 0, 0.45], footR: [-0.12, 0.05, -0.3], toeL: [0, 0], toeR: [-0.5, 1.0], handR: [-0.22, 1.82, 0.6], handL: [0.4, 1.1, 0], poleR: [-1, 0.2, -0.3], poleL: [0.8, -0.4, -0.6] });
  const c = pose({ hips: [0, 0.88, 0.32], hip: d3(26, 28), back: d3(48, 44), look: d3(0, 16), footL: [0.1, 0, 0.45], footR: [-0.12, 0.25, 0.1], toeL: [0, 0.2], toeR: [0, 0.8], handR: [0.22, 0.86, 0.72], handL: [0.44, 1.15, 0.05], poleR: [-1, 0, 0], poleL: [0.8, -0.4, -0.6] });
  if (k < 0.3) return blendPose(setAt(0.25), a, smooth(k / 0.3));
  if (k < 0.55) return blendPose(a, b, smooth((k - 0.3) / 0.25));
  return k < 0.8 ? blendPose(b, c, smooth((k - 0.55) / 0.25)) : blendPose(c, setAt(0), smooth((k - 0.8) / 0.4));
}
/** Arms aloft. */
export function cheerAt(t, seed = 0) {
  const j = Math.abs(Math.sin(t * 4.4 + seed));
  const y = 0.16 * j;
  return pose({
    hips: [0, 0.95 + y, 0], hip: [0, 0, 0], back: [Math.sin(t * 3 + seed) * 0.2, -0.1, 0], look: [0, -0.2, 0],
    footL: [0.18, y, 0.02], footR: [-0.18, y, -0.02], toeL: [0.2, y * 3], toeR: [-0.2, y * 3],
    handL: [0.36 + 0.05 * Math.sin(t * 9), 1.95 + y, 0.12], handR: [-0.36 - 0.05 * Math.sin(t * 9), 1.95 + y, 0.12], poleL: [1, 0.2, -0.2], poleR: [-1, 0.2, -0.2],
  });
}
/** Hands on hips, or on the head after a near thing. */
export const hipsAt = () => pose({ handL: [0.24, 1.02, 0.02], handR: [-0.24, 1.02, 0.02], poleL: [1, 0, -0.5], poleR: [-1, 0, -0.5], palmL: [-1, 0, 0], palmR: [1, 0, 0] });
export const aghastAt = () => pose({ handL: [0.13, 1.78, 0.03], handR: [-0.13, 1.78, 0.03], poleL: [1, 0.1, 0.2], poleR: [-1, 0.1, 0.2], back: [0, -0.06, 0], look: [0, -0.1, 0] });
export function clapAt(t) {
  const g = 0.06 + 0.07 * Math.abs(Math.sin(t * 9));
  return pose({ handL: [g, 1.28, 0.36], handR: [-g, 1.28, 0.36], poleL: [1, -0.6, -0.2], poleR: [-1, -0.6, -0.2], palmL: [-1, 0, 0], palmR: [1, 0, 0] });
}

/* ----------------------------------------------------------------- umpire */
const LOW = pose({ handL: [0.09, 0.98, -0.18], handR: [-0.09, 0.98, -0.18], poleL: [1, 0, -0.6], poleR: [-1, 0, -0.6] });
/** Standing umpire and signals: "four" | "six" | "out" | "wide" | null. */
export function umpireAt(sign, t) {
  const k = smooth(t / 0.45);
  let p = LOW;
  if (sign === "out") p = pose({ handR: [-0.24, 2.06, 0.18], poleR: [-1, 0, -0.2], handL: LOW.handL, poleL: LOW.poleL, look: d3(0, -4) });
  else if (sign === "six") p = pose({ handL: [0.3, 2.12, 0.05], handR: [-0.3, 2.12, 0.05], poleL: [1, 0, -0.3], poleR: [-1, 0, -0.3], look: d3(0, -10) });
  else if (sign === "wide") p = pose({ handL: [0.72, 1.45, 0.05], handR: [-0.72, 1.45, 0.05], poleL: [0, -0.2, -1], poleR: [0, -0.2, -1] });
  else if (sign === "four") {
    const w = Math.sin(t * 6.5);
    p = pose({ handR: [-0.12 + 0.34 * w, 1.22 + 0.05 * Math.cos(t * 6.5), 0.42], poleR: [-0.8, -0.6, 0], handL: LOW.handL, poleL: LOW.poleL });
  }
  return blendPose(LOW, p, k);
}

/** Struck out: head down, bat trailing. */
export function dejected(p) {
  return { ...p, back: [p.back[0], p.back[1] + 0.2, 0], look: [p.look[0], 0.6, 0] };
}
/** Bat raised to the crowd. */
export const salute = (t) => pose({ handR: [-0.34, 1.98 + 0.03 * Math.sin(t * 4), 0.12], gripR: [unit([-0.1, 1, 0.15]), unit([0.2, 0, 1])], poleR: [-1, 0, 0], look: d3(-10, -12), handL: [0.3, 0.92, 0.1] });

