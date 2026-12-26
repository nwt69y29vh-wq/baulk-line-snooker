/**
 * batting.js: what the batter does with a swipe. It picks the shot, works out
 * where to meet the ball, swings a solid bat along a real arc, and lets the
 * collision decide the rest. Good timing puts the middle of the bat there with
 * its face true; bad timing turns the face or misses.
 *
 * Batter's frame ("body"): origin on the popping crease in line with middle
 * stump, x toward the leg side, y up, z toward the bowler. A left-hander is the
 * mirror image, so everything here is written once, for a right-hander.
 */
import { BALL, BAT, CREASE, PITCH, STUMPS } from "../config.js";
import { trace } from "../physics/ball.js";
import { faceFor, meet, strike } from "../physics/bat.js";
import { RAD, about, add, clamp, columns, cross, dot, flatten, fromQuat, lerp3, mix, mul, quat, ramp, slerp, smooth, sub, turn, unit } from "../core/vec.js";
import { choose } from "./shots.js";
import { STROKES, drawingsOf } from "./strokes.js";

/** Between the world and the batter's frame; the same sum both ways. */
export const flipP = (p, side) => [-side * p[0], p[1], CREASE - p[2]];
export const flipD = (d, side) => [-side * d[0], d[1], -d[2]];

/** Nominal time from the swipe to the middle of the bat reaching the ball. */
export const DOWNSWING = 0.13;
export const TOP_SPEED = 28;
/** Swipes harder than this lift the ball. */
export const LOFT_FROM = 0.78;

/** The bat waiting: held up behind, as the bowler lets go. */
export const LIFTED = { o: [0.03, 1.0, -0.2], d: unit([-0.2, 0.9, -0.42]), n: unit([-0.75, 0.1, 0.5]) };
/** The bat resting by the back foot between balls. */
export const TAPPING = { o: [0.02, 0.84, 0.0], d: unit([-0.05, -1, -0.13]), n: unit([-0.25, -0.06, 1]) };
LIFTED.n = unit(flatten(LIFTED.n, LIFTED.d));
TAPPING.n = unit(flatten(TAPPING.n, TAPPING.d));

const matOf = (b) => columns(b.d, b.n, cross(b.d, b.n));
/** Bat between two bats. */
export function between(a, b, k) {
  if (k <= 0) return a;
  if (k >= 1) return b;
  const m = fromQuat(slerp(quat(matOf(a)), quat(matOf(b)), k));
  return { o: lerp3(a.o, b.o, k), d: [m[0], m[3], m[6]], n: [m[1], m[4], m[7]] };
}

/** How each movement ends up holding the bat. */
const FINISH = {
  drive: (c) => ({ o: [mix(0.3, c[0] + 0.28, 0.6) + 0.2, 1.52, c[2] * 0.5 + 0.42], d: [0.2, 0.95, -0.22], n: [0.35, 0.2, 0.9] }),
  slog: (c) => ({ o: [0.52, 1.6, c[2] * 0.4 + 0.12], d: [0.35, 0.3, -0.9], n: [0.8, 0.5, 0.3] }),
  punch: (c) => ({ o: [c[0] + 0.36, 1.3, c[2] + 0.2], d: [-0.22, 0.45, 0.86], n: [0.1, 0.86, -0.45] }),
  flick: (c) => ({ o: [mix(0.3, c[0] + 0.28, 0.6) + 0.24, 1.34, c[2] * 0.5 + 0.34], d: [0.55, 0.62, 0.45], n: [0.6, -0.7, 0.2] }),
  cut: (c) => ({ o: [c[0] + 0.62, 1.42, 0.16], d: [0.35, 0.72, 0.6], n: [0.5, -0.65, 0.5] }),
  late: (c) => ({ o: [c[0] + 0.42, 0.98, c[2] + 0.24], d: [-0.5, 0.05, -0.86], n: [-0.55, 0.75, 0.36] }),
  pull: (c) => ({ o: [c[0] + 0.88, 1.5, -0.08], d: [0.5, 0.42, -0.76], n: [0.4, 0.62, 0.66] }),
  sweep: (c) => ({ o: [0.6, 1.08, 0.52], d: [0.6, 0.5, -0.62], n: [0.3, 0.6, 0.7] }),
  reverse: (c) => ({ o: [-0.12, 0.98, c[2] * 0.6 + 0.1], d: [-0.8, 0.35, -0.4], n: [-0.3, 0.4, 0.8] }),
  scoop: (c) => ({ o: [0.16, 1.24, c[2] * 0.7 + 0.1], d: [0.12, 0.72, -0.68], n: [0.1, 0.66, 0.74] }),
};
/** How the blade would like to lie when it meets the ball. */
export const LIE = {
  drive: (c) => [-0.16 - 0.5 * clamp(-c[0] - 0.05, 0, 0.8), -1, 0],
  slog: () => [-0.3, -0.9, 0.05],
  punch: (c) => [-0.12 - 0.35 * clamp(-c[0], 0, 0.8), -1, 0],
  flick: () => [-0.1, -1, 0.05],
  cut: (c) => [-1, -0.22 + 0.35 * (c[1] - 1), 0.12],
  late: () => [-0.72, -0.42, -0.55],
  pull: (c) => [-0.55, -0.18 + 0.4 * (c[1] - 1.1), 0.9],
  sweep: () => [-0.62, -0.42, 0.75],
  reverse: () => [0.3, -0.42, 0.95],
  scoop: () => [-0.08, -0.62, 0.78],
};
/** Roughly where the chest is at the meeting point: the hands travel round it. */
const CHEST = {
  drive: (c) => [mix(0.3, c[0] + 0.24, 0.6), 1.26, c[2] * 0.5 - 0.02],
  slog: (c) => [mix(0.3, c[0] + 0.4, 0.45), 1.28, 0.14],
  punch: (c) => [c[0] + 0.32, 1.34, -0.4],
  flick: (c) => [mix(0.3, c[0] + 0.24, 0.6), 1.28, c[2] * 0.45],
  cut: (c) => [c[0] + 0.74, 1.26, -0.3],
  late: (c) => [c[0] + 0.62, 1.2, -0.22],
  pull: (c) => [c[0] + 0.46, 1.34, -0.16],
  sweep: (c) => [mix(0.3, c[0] + 0.24, 0.5), 0.92, 0.3],
  reverse: (c) => [mix(0.3, c[0] + 0.24, 0.5), 0.92, 0.3],
  scoop: (c) => [c[0] + 0.3, 1.0, 0.3],
};
/** How far back the bat goes, and through, radians. */
const ARC = { drive: [2.35, 2.5], slog: [2.5, 2.9], punch: [2.0, 0.95], flick: [2.1, 2.0], cut: [2.0, 1.7], late: [1.0, 0.8], pull: [2.2, 2.3], sweep: [2.1, 1.9], reverse: [1.9, 1.5], scoop: [1.2, 1.4] };

/**
 * A swing as a function of time, in the batter's frame.
 * @param c  middle of the ball at the meeting point   @param d,n  bat there
 */
export function swingOf({ c, d, n, speed, body, t0, hit, soft, shift = null, from = LIFTED }) {
  const k = cross(d, n); // turning about this sweeps the blade along its face
  const o = add(add(c, d, -BAT.sweet), n, -(BALL.r + BAT.thick + 0.003));
  let [back, through] = ARC[body];
  if (soft) [back, through] = [0.55 + speed * 0.05, 0.25 + speed * 0.03];
  const T = hit - t0;
  const grip = 0.4;
  const pivot = CHEST[body](c);
  // Hands and wrists both add to the speed of the blade's middle.
  const lever = BAT.sweet + grip * clamp(dot(cross(k, sub(o, pivot)), n), 0, 0.7);
  const w = Math.min(speed / lever, (2.7 * back) / T);
  const end = FINISH[body](c);
  end.d = unit(end.d);
  end.n = unit(flatten(end.n, end.d));
  const arc = (a) => {
    const R = about(k, a);
    return { o: add(pivot, turn(about(k, a * grip), sub(o, pivot))), d: turn(R, d), n: turn(R, n) };
  };
  const at = (t) => {
    const u = t - hit;
    let b;
    if (u <= 0) {
      // Rest at the top, full speed at the ball: a cubic with those ends.
      const s = clamp(1 + u / T);
      const a = -back * (1 - s) ** 2 * (1 + 2 * s) + w * T * (s * s * s - s * s);
      b = between(from, arc(Math.max(a, -back * 1.15)), smooth((s - 0.02) / 0.5));
    } else {
      const a = through * (1 - Math.exp((-w * u) / through));
      b = arc(a);
      if (!soft) b = between(b, end, smooth((u - 0.045) / 0.34));
    }
    return shift ? { ...b, o: add(b.o, shift(t)) } : b;
  };
  return { at, o, d, n, k, w, hit, t0, end: soft ? arc(through) : end };
}

/** Bat in the world. */
export const batToWorld = (b, side) => ({ o: flipP(b.o, side), d: flipD(b.d, side), n: flipD(b.n, side) });

/** Where a ball will be, as a batter sees it: at each distance in front of the
 *  crease, in his own frame; and how full it is. */
function sight(track, delivery, now, side) {
  const whenZ = (z) => track.when(CREASE - z) ?? (z > 0 ? now : track.end);
  const len = delivery.pitched && !delivery.full ? delivery.pitched.from : delivery.pitched ? Math.max(-1, delivery.pitched.from) : -2;
  return { whenZ, len, at: (z) => flipP(track.at(whenZ(z)), side) };
}
/**
 * Where along the ball's path to meet it: near the shot's favourite height, and
 * as close as can be to one of the ways the stroke has been drawn. Best first.
 */
function meetings(names, shot, ballAt, up = false) {
  const across = shot.bat === "h";
  return names.map((name) => {
    const w = STROKES[name].c;
    let best = null;
    for (let i = 0; i <= 16; i++) {
      const z = mix(Math.min(shot.z[0], w[2] - 0.25), Math.max(shot.z[1], w[2] + 0.25), i / 16);
      const p = ballAt(z);
      const cost = Math.abs(p[1] - w[1]) * (across ? 1.6 : 1.1) + 0.16 * Math.abs(z - w[2]) + (p[1] < 0.07 ? 0.3 : 0) + (up && !STROKES[name].up ? 0.09 : 0);
      if (!best || cost < best.cost) best = { cost, z, p, name };
    }
    return best;
  }).sort((a, b) => a.cost - b.cost);
}
/** Every drawn stroke that some swipe could bring out for this ball. */
export function strokesFor({ delivery, side, foot = null }) {
  const s = sight(delivery.track, delivery, 0, side);
  const out = new Set();
  for (let az = -180; az < 180; az += 15) for (const power of [0.08, 0.5, 0.95]) for (const up of power > 0.6 ? [true, false] : [false]) {
    const c = choose({ az, power, up, len: s.len, off: (z) => -s.at(z)[0], height: (z) => s.at(z)[1], spin: delivery.plan.bowler.spin, foot });
    // the one that fits, and the next in case the ball does something
    const [a, b] = meetings(drawingsOf(c.shot.id, c.az, up && (c.shot.loft || 0) > 0), c.shot, s.at, up);
    for (const m of [a, b]) if (m && m.cost < a.cost + 0.14) out.add(m.name), STROKES[m.name].then && out.add(STROKES[m.name].then);
  }
  return [...out];
}

/**
 * Plan and play a shot.
 * @param {object} q
 *   delivery   from bowling.deliver
 *   now        when the swipe was read, on the ball's clock
 *   az, power, up   what the swipe asked for
 *   side       1 right-handed, -1 left-handed
 *   env, level, luck
 *   foot       null, "front" or "back"
 *   bias       { power, control } small differences between sides
 * @returns everything about the shot, including `swing.at(t)` and, if the ball
 *          was hit, `contact` and `after` (the ball's state as it leaves)
 */
export function play(q) {
  const { delivery, now, side, env, level, luck, foot = null, bias = {} } = q;
  const real = delivery.track;
  // What the batter expects: the ball as it is now, landing truly. A batter
  // reads some of the turn from the hand.
  const pitched = delivery.pitched && real.bounces[0].t <= now;
  const b0 = pitched ? real.state(now) : { ...delivery.ball, ...real.state(now), swing: delivery.ball.swing, seam: 0 };
  if (!pitched) b0.w = b0.w.map((w, i) => w * (i === 2 ? 0.75 : 1));
  const guess = trace(b0, env, { t0: now, time: 1.6, dt: 1 / 300, stop: (_, b) => b.p[2] > PITCH.half + 1.5 });
  const { whenZ, at: ballAt, len: len_ } = sight(guess, delivery, now, side);

  const up = q.up ?? q.power > LOFT_FROM;
  const { shot, az, control } = choose({ az: q.az, power: q.power, up, len: len_, off: (z) => -ballAt(z)[0], height: (z) => ballAt(z)[1], spin: delivery.plan.bowler.spin, foot });

  const best = meetings(drawingsOf(shot.id, az, up && (shot.loft || 0) > 0), shot, ballAt, up)[0];
  const tc = whenZ(best.z);

  // How far a batter can get to the side of the ball.
  const c = best.p.slice();
  const reach = shot.bat === "v" ? [-0.92, 0.62] : shot.body === "cut" || shot.body === "late" ? [-1.32, 0.05] : [-0.75, 0.8];
  const stretch = Math.max(0, reach[0] - c[0], c[0] - reach[1]);
  c[0] = clamp(c[0], reach[0], reach[1]);
  c[1] = clamp(c[1], 0.06, 1.95);

  // Timing. A batter adjusts for small errors and is found out by large ones.
  const early = now + DOWNSWING - tc; // > 0 late, < 0 early
  const win = level.window * (bias.control || 1);
  const slip = early ** 3 / (early * early + win * win);
  const hit = Math.max(tc + slip, now + 0.085);
  const t0 = Math.max(now, hit - 0.2);

  // Speed and direction asked of the ball.
  const lofted = up && (shot.loft || 0) > 0;
  const p = clamp(q.power);
  let speed = shot.soft ? shot.speed * TOP_SPEED * mix(0.35, 1, p) : shot.speed * TOP_SPEED * (lofted ? mix(0.74, 1, ramp(p, LOFT_FROM - 0.1, 1)) : mix(0.2, 0.86, Math.pow(p / LOFT_FROM, 1.15)));
  speed *= bias.power || 1;
  // Holding a swing back, or hurrying it, takes some of the force out.
  speed *= 1 - 0.2 * clamp(Math.abs(early) / win / 1.5);
  if (shot.id.startsWith("block")) speed = 0.8 + 3 * p;
  const el = lofted ? shot.loft * mix(0.8, 1.04, p) : shot.id.startsWith("block") ? -16 : clamp(-3 - 5 * (c[1] - 0.3), -9, 1);
  const a = az * RAD;
  const aim = [-Math.sin(a) * Math.cos(el * RAD), Math.sin(el * RAD), Math.cos(a) * Math.cos(el * RAD)];
  const v = flipD(guess.vel(tc), side);
  // Spin is a turning, so it does not mirror the way an arrow does.
  const spin = guess.spin(tc);
  const wb = [-spin[0], spin[1] * side, -spin[2] * side];
  const face = faceFor(v, wb, aim, speed);
  const n = face.n;
  const d = unit(flatten(LIE[shot.body](c), n));

  // Human hands: a little off, more when the shot does not suit the ball.
  const loose = level.hands * (1 + 4.5 * (1 - control)) + stretch * 0.4;
  const off = [luck.bell() * loose * 0.8 + stretch * 0.9, luck.bell() * loose * 1.3];
  // After committing, a batter can still follow some late movement.
  const land = delivery.pitched?.z !== undefined ? real.bounces[0].t : -1;
  const follow = pitched ? 1 : land > 0 && land < tc ? 0.12 + 0.6 * ramp(tc - land, 0.1, 0.42) : 0.6;
  const drift = sub(flipP(real.at(tc), side), flipP(guess.at(tc), side));
  const w = cross(d, n);
  const shift0 = add(mul(add(mul(w, dot(drift, w)), d, dot(drift, d)), follow), add(mul(w, off[0]), d, off[1]));
  // A shot that does not suit the height of the ball is not made to: beyond
  // what knees and arms can make up, the bat is over it or under it.
  const high = c[1] - STROKES[best.name].c[1];
  const give = shot.bat === "v" ? [-0.13, 0.2] : [-0.13, 0.13];
  shift0[1] -= high - clamp(high, ...give);
  const shift = (t) => mul(shift0, ramp(t, t0, hit) * (1 - ramp(t, hit + 0.1, hit + 0.4)));

  const swing = swingOf({ c, d, n, speed, body: shot.body, t0, hit, soft: shot.soft && shot.body !== "late", shift });
  const out = {
    shot, drawing: best.name, az, control, lofted, power: p, speed, side, now, tc, hit, early, swing, c, stretch, aim,
    batAt: (t) => batToWorld(swing.at(t), side),
    contact: null, after: null,
    timing: rate(early, win),
  };
  const m = meet(real, out.batAt, Math.max(t0, real.start), Math.min(hit + 0.25, real.end));
  if (m) {
    const b = real.state(m.t);
    // Nothing helps the ball through the wood.
    b.p = add(b.p, m.hit.n, Math.max(0, BALL.r - m.hit.gap));
    const info = strike(b, m.bat, m.hit, m.vb);
    out.contact = { t: m.t, ...info, s: m.hit.s, x: m.hit.x, kmh: Math.hypot(...b.v) * 3.6 };
    out.contact.grade = grade(out.contact, out);
    out.after = b;
  }
  return out;
}

function rate(early, win) {
  const e = Math.abs(early) / win;
  const word = early < 0 ? "Early" : "Late";
  if (e < 0.5) return { word: "Perfect", score: 1, ms: early * 1000 };
  if (e < 0.95) return { word: early < 0 ? "Good, a touch early" : "Good, a touch late", score: 0.8, ms: early * 1000 };
  if (e < 1.7) return { word, score: 0.45, ms: early * 1000 };
  return { word: "Too " + word.toLowerCase(), score: 0.1, ms: early * 1000 };
}
function grade(c, out) {
  if (c.edge) return "edge";
  if (c.handle || c.s < BAT.blade + 0.1) return "splice";
  if (c.s > BAT.toe - 0.05) return "toe";
  return Math.abs(c.s - BAT.sweet) < 0.075 && Math.abs(c.x) < 0.022 && out.timing.score > 0.5 ? "middle" : "ok";
}

/**
 * What an untouched ball does when it reaches the batter and the stumps.
 * @param legs  t => list of [a, b, radius] in the world: the pads and thighs
 * @returns {{pad, bowled}} either may be null
 */
export function passes(track, legs, from, to) {
  let pad = null;
  if (legs)
    for (let t = from; t < to && !pad; t += 1 / 300) {
      const p = track.at(t);
      if (Math.abs(p[2] - CREASE) > 1.8 || p[1] > 1.1) continue;
      for (const [a, b, r] of legs(t)) {
        const ab = sub(b, a);
        const k = clamp(dot(sub(p, a), ab) / dot(ab, ab));
        const q = add(a, ab, k);
        const g = sub(p, q);
        const l = Math.hypot(...g);
        if (l < r + BALL.r) {
          pad = { t, p, n: unit(g) };
          break;
        }
      }
    }
  return { pad, bowled: bowledAt(track, from, to) };
}

/** Does a track run into the striker's stumps? */
export function bowledAt(track, from, to) {
  for (let i = 1; i < track.t.length; i++) {
    if (track.t[i] < from || track.t[i - 1] > to) continue;
    const [a, b] = [track.p[i - 1], track.p[i]];
    if ((a[2] - PITCH.half) * (b[2] - PITCH.half) > 0) continue;
    const k = (PITCH.half - a[2]) / (b[2] - a[2] || 1e-9);
    const p = lerp3(a, b, k);
    if (Math.abs(p[0]) < STUMPS.half + BALL.r * 0.85 && p[1] < STUMPS.height + STUMPS.bail + BALL.r * 0.7) return { t: mix(track.t[i - 1], track.t[i], k), p, stump: p[0] < -0.055 ? 0 : p[0] > 0.055 ? 2 : 1, v: track.vel(track.t[i]) };
  }
  return null;
}

/**
 * Leg before wicket, as an umpire would give it: only when clearly out.
 * @param track  the ball as it would have gone on without the pad
 */
export function legBefore(pad, delivery, track, side, played) {
  const off = (x) => x * side; // > 0 outside off
  const wide = STUMPS.half + BALL.r;
  const r = { pitched: "In line", impact: "In line", wickets: "Missing", out: false, at: null };
  const pitchedOff = delivery.pitched && !delivery.full ? off(delivery.pitched.x) : 0;
  if (pitchedOff < -wide) r.pitched = "Outside leg";
  else if (pitchedOff > wide) r.pitched = "Outside off";
  const hit = off(pad.p[0]);
  if (hit > wide) r.impact = "Outside off";
  else if (hit < -wide) r.impact = "Outside leg";
  const t = track.when(PITCH.half);
  if (t !== null) {
    const p = track.at(t);
    r.at = p;
    const [dx, dy] = [wide - Math.abs(p[0]), STUMPS.height + BALL.r - p[1]];
    if (dx > 0 && dy > 0) r.wickets = dx > BALL.r && dy > BALL.r ? "Hitting" : "Umpire's call";
  }
  r.out = r.pitched !== "Outside leg" && (r.impact === "In line" || (r.impact === "Outside off" && !played)) && r.wickets === "Hitting";
  return r;
}

