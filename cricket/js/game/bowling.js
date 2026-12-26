/**
 * bowling.js: the bowler's mind and arm. Chooses what to bowl, then works out
 * the release that would land it on the chosen spot in this air, and lets it go
 * with a bowler's human error. Lines are written for a right-hander: x > 0 is
 * outside off. A left-hander gets the mirror image.
 */
import { BALL, PITCH } from "../config.js";
import { trace } from "../physics/ball.js";
import { clamp, mix, seeded } from "../core/vec.js";

const KMH = 1 / 3.6;
/** Where a ball pitches, metres from the striker's stumps. */
export const LENGTHS = { toss: -2, yorker: 0.75, full: 3.3, good: 6.6, back: 8.3, short: 10, bouncer: 11.4 };
/** Spinners land it fuller. */
export const SPIN_LENGTHS = { toss: -2, yorker: 0.8, full: 2.3, good: 4.4, back: 6, short: 8, bouncer: 8.6 };
export const LENGTH_NAMES = { toss: "Full toss", yorker: "Yorker", full: "Full", good: "Good length", back: "Back of a length", short: "Short", bouncer: "Bouncer" };
export const LINES = { leg: -0.24, middle: -0.02, off: 0.13, channel: 0.32, wide: 0.62 };
export const LINE_NAMES = { leg: "leg stump", middle: "middle", off: "off stump", channel: "outside off", wide: "wide of off" };

/** Bowlers. `h` release height, `arm` which hand, `x` where the hand is. */
export const BOWLERS = {
  fast: { name: "Fast", kind: "pace", kmh: [136, 149], h: 2.18, spin: false, runup: 17, stock: ["outswing", "inswing", "seam", "straight"] },
  medium: { name: "Medium fast", kind: "pace", kmh: [118, 131], h: 2.12, spin: false, runup: 13, stock: ["outswing", "inswing", "seam", "offcut", "legcut"] },
  slow: { name: "Medium", kind: "pace", kmh: [102, 114], h: 2.08, spin: false, runup: 9, stock: ["inswing", "outswing", "offcut", "legcut", "straight"] },
  offspin: { name: "Off spin", kind: "spin", kmh: [78, 91], h: 2.06, spin: true, runup: 4.6, stock: ["offbreak", "offbreak", "topspin", "armball", "doosra"] },
  legspin: { name: "Leg spin", kind: "spin", kmh: [76, 90], h: 2.04, spin: true, runup: 5.2, stock: ["legbreak", "legbreak", "googly", "topspin", "slider"] },
  leftarm: { name: "Left-arm orthodox", kind: "spin", kmh: [79, 92], h: 2.06, spin: true, runup: 4.6, left: true, stock: ["orthodox", "orthodox", "armball", "topspin"] },
  leftfast: { name: "Left-arm fast", kind: "pace", kmh: [132, 145], h: 2.16, spin: false, runup: 16, left: true, stock: ["inswing", "outswing", "seam", "straight"] },
};

/** What the ball does. swing and seam > 0 go away from a right-hander; spin is
 *  [top spin, side turn] in rad/s, turn > 0 being a leg-break. */
export const KINDS = {
  straight: { name: "Straight", swing: 0, seam: 0, spin: [-90, 0] },
  outswing: { name: "Outswinger", swing: 1, seam: 0.25, spin: [-110, 0] },
  inswing: { name: "Inswinger", swing: -1, seam: -0.25, spin: [-110, 0] },
  reverse: { name: "Reverse swing", swing: -1.25, seam: -0.1, spin: [-100, 0] },
  seam: { name: "Seamer", swing: 0.15, seam: 0.001, wild: 1.6, spin: [-110, 0] },
  offcut: { name: "Off-cutter", swing: 0, seam: 0, spin: [10, -95], slow: 0.94 },
  legcut: { name: "Leg-cutter", swing: 0, seam: 0, spin: [10, 95], slow: 0.94 },
  slower: { name: "Slower ball", swing: 0, seam: 0, spin: [90, -60], slow: 0.8 },
  offbreak: { name: "Off-break", swing: 0, seam: 0, spin: [95, -185] },
  legbreak: { name: "Leg-break", swing: 0, seam: 0, spin: [85, 195], slow: 0.98 },
  googly: { name: "Googly", swing: 0, seam: 0, spin: [120, -165], slow: 0.98 },
  doosra: { name: "Doosra", swing: 0, seam: 0, spin: [100, 140] },
  orthodox: { name: "Left-arm spin", swing: 0, seam: 0, spin: [95, 180] },
  topspin: { name: "Top-spinner", swing: 0, seam: 0, spin: [215, 15] },
  slider: { name: "Slider", swing: 0, seam: 0, spin: [-120, 40], slow: 1.07 },
  armball: { name: "Arm ball", swing: 0.55, seam: 0, spin: [-70, 0], slow: 1.08 },
};

const pickBy = (luck, w) => {
  const e = Object.entries(w);
  let r = luck() * e.reduce((s, [, v]) => s + v, 0);
  for (const [k, v] of e) if ((r -= v) <= 0) return k;
  return e[0][0];
};

/** The bowlers who will share the innings, as keys of BOWLERS. */
export function attack(style, pitchKey, luck) {
  if (BOWLERS[style]) return [style];
  const spin = ["offspin", "legspin", "leftarm"];
  const dry = pitchKey === "dry" || pitchKey === "dusty";
  const mostly = style === "pace" ? 0.86 : style === "spin" ? 0.14 : dry ? 0.42 : pitchKey === "green" ? 0.78 : 0.6;
  const list = [];
  while (list.length < 6) {
    const k = luck() < mostly ? pickBy(luck, { fast: 3, medium: 3, leftfast: 2, slow: 1 }) : luck.pick(spin);
    // Nobody bowls two overs running.
    if (list[list.length - 1] !== k) list.push(k);
  }
  return list;
}

/**
 * Decide the next ball.
 * @param {object} s  bowler, level, pitchKey, weatherKey, history (recent balls),
 *                    ask (what a practice session has asked for), old (overs old)
 */
export function plan(s, luck) {
  const { bowler, level, pitchKey, history = [], ask = {}, left = false } = s;
  const hammered = history.slice(-2).filter((h) => h.runs >= 4).length;
  const dots = history.slice(-3).filter((h) => h.runs === 0).length;
  let lengths;
  if (bowler.spin) lengths = { yorker: 0.4, full: 3 + hammered, good: 7, back: 2.4, short: 0.5, toss: 0.12 };
  else {
    lengths = { yorker: 0.9 + hammered * 1.6, full: 2.6, good: 5, back: 3, short: 1.3, bouncer: 0.9 + (dots === 3 ? 0.8 : 0), toss: 0.12 };
    if (pitchKey === "green") lengths.good += 2.5;
    if (pitchKey === "hard") lengths.bouncer += 0.7;
    if (pitchKey === "slow" || pitchKey === "wet") (lengths.bouncer *= 0.4), (lengths.full += 1);
  }
  const lines = bowler.spin ? { leg: 0.6, middle: 2, off: 4, channel: 2.6, wide: 0.4 } : { leg: 0.7, middle: 1.7, off: 3.4, channel: 3.4, wide: 0.7 };
  // Now and then, more often against easier sides, a bad ball.
  if (luck() < level.bad) {
    lengths = bowler.spin ? { toss: 1.2, full: 2, short: 3 } : { toss: 0.6, full: 3, short: 3, back: 1 };
    lines.leg += 1.6;
    lines.wide += 1.6;
  }
  const length = ask.length && ask.length !== "any" ? ask.length : pickBy(luck, lengths);
  const line = ask.line && ask.line !== "any" ? ask.line : pickBy(luck, lines);
  const kinds = {};
  bowler.stock.forEach((k, i) => (kinds[k] = (kinds[k] || 0) + (i < 2 ? 3 : 1.4)));
  if (!bowler.spin) {
    kinds.slower = 0.6 + hammered * 1.4;
    if (s.old > 3 && bowler.kmh[1] > 130) kinds.reverse = 1.5;
    if (length === "bouncer") for (const k of ["slower", "offcut", "legcut"]) delete kinds[k];
  }
  const kind = ask.kind && ask.kind !== "any" ? ask.kind : pickBy(luck, kinds);
  const k = KINDS[kind];
  let kmh = mix(...bowler.kmh, clamp(0.5 + luck.bell() * 0.28)) * (k.slow || 1) * level.pace;
  if (length === "bouncer") kmh *= 1.01;
  return { length, line, kind, kmh, bowler, left, old: s.old || 0 };
}

/** Release the planned ball: solve for the aim, then add human error. */
export function release(p, env, level, luck) {
  const { bowler, left } = p;
  const k = KINDS[p.kind];
  const m = left ? -1 : 1; // a left-hander's off side is the other way
  // Over the wicket, with the bowling arm nearest the stumps, as they nearly all
  // do; finger spinners go round it to a batter of the other hand.
  const arm = bowler.left ? -1 : 1;
  const round = bowler.spin && bowler.stock[0] !== "legbreak" && !!bowler.left !== left;
  const from = [round ? -arm * 0.86 : arm * 0.4, bowler.h, -PITCH.half + PITCH.popping + (bowler.spin ? 0.02 : -0.02)];
  const move = level.move;
  // Spin about x: positive is top spin for a ball going toward +z. Side turn is
  // spin about the line of flight; seen from the bowler a leg-break turns to +x.
  // The axis leans, so in the air it drifts against the turn: an off-break goes
  // away from a right-hander before it comes in.
  const w = [k.spin[0], -(bowler.spin ? 0.42 : 0.15) * k.spin[1] * m, -k.spin[1] * m * (0.85 + 0.15 * move)];
  // A new ball swings most.
  const worn = p.kind === "reverse";
  const swing = (k.swing || 0) * m * move * (0.8 + 0.35 * luck()) * (worn ? 1 : 1.12 - 0.022 * Math.min(18, p.old || 0));
  const seam = k.wild ? 1e-6 + luck.bell() * 0.7 * move : (k.seam || 0) * m * move * (luck() < 0.7 ? 1 : -0.6);
  const speed = p.kmh * KMH;
  const err = level.aim;
  const aimLen = (bowler.spin ? SPIN_LENGTHS : LENGTHS)[p.length];
  const target = {
    z: PITCH.half - (aimLen + luck.bell() * err * (bowler.spin ? 1.1 : 1.7) * (p.length === "yorker" ? 0.8 : 1)),
    x: 0,
  };
  // Lines are meant where the ball passes the stumps; aim off for the movement.
  const line = (LINES[p.line] + luck.bell() * err * 0.3) * m;
  let [vx, vy] = [(line - from[0]) / 0.6, -2];
  const start = () => {
    const vz = Math.sqrt(Math.max(1, speed * speed - vx * vx - vy * vy));
    return { p: from.slice(), v: [vx, vy, vz], w: w.slice(), swing, worn, seam: 0 };
  };
  const full = p.length === "toss";
  let shown = line;
  for (let i = 0; i < 9; i++) {
    const go = (dvx, dvy) => {
      vx += dvx;
      vy += dvy;
      const t = trace(start(), env, { time: 1.6, dt: 1 / 250, stop: (_, b) => b.p[2] > PITCH.half + 0.1 });
      vx -= dvx;
      vy -= dvy;
      const at = t.when(PITCH.half);
      const end = at === null ? t.last.p : t.at(at);
      // A full toss is aimed at a height, the rest at a spot.
      const len_ = full ? end[1] : t.bounces.length ? t.bounces[0].p[2] : PITCH.half + 3;
      return [end[0], len_];
    };
    const want = [shown, full ? 0.55 + 0.25 * luck() : target.z];
    const [x, z] = go(0, 0);
    if (Math.abs(x - want[0]) < 0.01 && Math.abs(z - want[1]) < 0.03) break;
    const [x1] = go(0.2, 0);
    const [, z2] = go(0, 0.2);
    const gx = (x1 - x) / 0.2 || 0.6;
    const gz = (z2 - z) / 0.2 || 2;
    vx += clamp((want[0] - x) / gx, -2, 2);
    vy += clamp((want[1] - z) / gz, -2.5, 2.5);
  }
  const b = start();
  b.seam = seam;
  return b;
}

/**
 * A complete delivery: the plan, the ball at release, and its whole flight if
 * nobody touches it. Time 0 is the moment of release.
 */
export function deliver(s, seed) {
  const luck = seeded(seed);
  const p = s.plan || plan(s, luck);
  const ball = release(p, s.env, s.level, luck);
  const track = trace(ball, s.env, { time: 2.4, luck, dt: 1 / 600, stop: (_, b) => b.p[2] > PITCH.half + 22 });
  const kmh = Math.hypot(...ball.v) * 3.6;
  const b = track.bounces[0];
  const beyond = !b || b.p[2] > PITCH.half - 0.35;
  return { plan: p, ball, track, kmh, seed, pitched: b ? { x: b.p[0], z: b.p[2], from: PITCH.half - b.p[2] } : null, full: beyond, turn: b ? turnOf(track, b) : 0, release: ball.p.slice(), radius: BALL.r };
}
function turnOf(track, b) {
  const i = track.vel(b.t - 0.004);
  return ((Math.atan2(b.out[0], b.out[2]) - Math.atan2(i[0], i[2])) * 180) / Math.PI;
}

/** What the scoreboard says about a ball. */
export function describe(d) {
  const { plan: p } = d;
  const from = d.pitched?.from;
  const k = p.bowler.spin ? 0.68 : 1; // what counts as short depends on pace
  const len_ = d.full ? (from !== undefined && from > -0.2 ? "Yorker" : "Full toss") : from < 1.7 ? "Yorker" : from < 4.9 * k ? "Full" : from < 7.4 * k ? "Good length" : from < 9.1 * k ? "Back of a length" : from < 10.9 ? "Short" : "Bouncer";
  return { length: p.bowler.spin && len_ === "Bouncer" ? "Short" : len_, kind: KINDS[p.kind].name, kmh: Math.round(d.kmh) };
}
