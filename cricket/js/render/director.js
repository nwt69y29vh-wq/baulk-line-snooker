/**
 * director.js: the television side of it. During the delivery there is one
 * camera, behind the batter. Once a passage of play is known, `cut` edits it:
 * a list of shots, each with a camera, a stretch of the ball's clock and a
 * speed. `aim` then says where a camera is at any moment. No state is kept
 * between frames, so a replay is just another shot.
 */
import { CREASE, PITCH } from "../config.js";
import { rope } from "../game/fielding.js";
import { ballAt } from "../game/umpire.js";
import { add, clamp, cross, dist, len, lerp3, mix, ramp, smooth, sub, unit } from "../core/vec.js";

const deg = 180 / Math.PI;
/** Average place of the ball around a moment: a steady hand on the camera. */
function soft(play, t, back = 0.12, ahead = 0.2) {
  let s = [0, 0, 0];
  const n = 7;
  for (let i = 0; i < n; i++) s = add(s, ballAt(play, Math.max(0, t - back + ((back + ahead) * i) / (n - 1))), 1 / n);
  return s;
}
const flat = (v) => unit([v[0], 0, v[2]]);
const HEIGHTS = { low: [1.75, 6.6, 30], standard: [2.5, 7.4, 30], high: [4.3, 8.2, 31] };

/** Behind the batter: the view the game is played from. */
export function batView({ side, height = "standard", t = 0, time = 0, spin = false }) {
  const [h, back, fov] = HEIGHTS[height] || HEIGHTS.standard;
  const push = ramp(t, -2.6, 0.1); // easing in with the run-up
  const sway = [Math.sin(time * 0.7) * 0.012, Math.sin(time * 0.93 + 1) * 0.009];
  return {
    pos: [0.16 * side + sway[0], h + 0.12 * (1 - push) + sway[1], PITCH.half + back - 0.45 * push],
    look: [0.05 * side, height === "high" ? 0.45 : 0.86, -1.6],
    fov: fov - 1.2 * push + (spin ? 0 : 0),
  };
}

/** Every camera the director can call for. Each gives { pos, look, fov }. */
const CAMS = {
  /** Still behind the batter, turning to follow. */
  bat({ play, side, height }, t) {
    const v = batView({ side, height, t });
    const b = soft(play, t, 0.02, 0.12);
    const k = ramp(t, play.t, play.t + 0.6);
    const far = Math.max(0, dist(b, v.pos));
    return { pos: v.pos, look: lerp3(v.look, b, k * 0.85), fov: mix(v.fov, clamp(900 / (far + 20), 20, 34), k) };
  },
  /** High behind one end, long lens, following the ball. */
  gantry({ play, end, ground }, t, u, s) {
    const e = s.end ?? end;
    const b = soft(play, t, 0.16, 0.26);
    const pos = [Math.sign(b[0]) * -3, 25, e * (ground.straight + 22)];
    const d = dist(b, pos);
    const wide = mix(12, 20, clamp(b[1] / 24)) + (s.wide || 0);
    return { pos, look: [b[0] * 0.97, Math.max(0.6, b[1] * 0.86), b[2]], fov: clamp(2 * Math.atan(wide / 2 / d) * deg * 1.35, 8, 34) };
  },
  /** Low and side-on, on the far side from where the ball goes. */
  side({ play, ground }, t, u, s) {
    const b = soft(play, t, 0.14, 0.22);
    const sx = s.sx ?? -Math.sign(ballAt(play, play.field?.t ?? play.end)[0] || 1);
    const pos = [sx * (ground.square + 9), 6.2, 3];
    const d = dist(b, pos);
    return { pos, look: [b[0], Math.max(0.8, b[1] * 0.9), b[2]], fov: clamp(2 * Math.atan(7.5 / d) * deg * 1.2, 9, 30) };
  },
  /** In the air behind the ball, going with it. */
  chase({ play }, t, u, s) {
    const e = Math.min(t, play.after.end - 0.02);
    const b = soft(play, e, 0.1, 0.1);
    const v = sub(soft(play, e + 0.22, 0.1, 0.2), soft(play, e - 0.22, 0.2, 0.1));
    const d = len(v) > 0.05 ? flat(v) : [0, 0, -1];
    const back = mix(5.5, 10, clamp(b[1] / 18));
    return { pos: [b[0] - d[0] * back, Math.max(1.5, b[1] + (b[1] > 4 ? 2.6 : 1.6)), b[2] - d[2] * back], look: add([b[0], b[1] * 0.96, b[2]], d, 6), fov: 46 };
  },
  /** From above, the whole angle of the shot. */
  sky({ play }, t) {
    const a = play.t;
    const b = soft(play, t, 0.2, 0.3);
    const k = smooth((t - a) / 1.6);
    const c = lerp3([0, 0, CREASE - 4], b, 0.5 + 0.35 * k);
    const o = flat([b[0], 0, b[2] - CREASE || -1]);
    return { pos: [c[0] - o[0] * 30, 25, c[2] - o[2] * 30], look: [b[0], b[1] * 0.75, b[2]], fov: 34 };
  },
  /** On the rope where the ball will cross, low, looking back at it. */
  rope({ play, ground }, t, u, s) {
    const c = play.field.where;
    const a = Math.atan2(c[0], c[2]);
    const off = (s.off ?? 9) / Math.hypot(c[0], c[2]);
    const w = [Math.sin(a + off), Math.cos(a + off)];
    const r = rope(ground, w[0], w[1]) + 1.9;
    const b = soft(play, t, 0.08, 0.14);
    const pos = [w[0] * r, s.high ? 3.2 : 1.35, w[1] * r];
    const d = dist(b, pos);
    return { pos, look: [b[0], Math.max(0.35, b[1]), b[2]], fov: clamp(2 * Math.atan((s.span || 5) / d) * deg, 17, 52) };
  },
  /** In front of the stand, as it drops in over the rope. */
  over({ play }, t, u) {
    const e = play.after.at(play.after.end);
    const o = flat(e);
    const r = Math.hypot(e[0], e[2]);
    const b = soft(play, t, 0.05, 0.1);
    const k = ramp(t, play.after.end - 0.75, play.after.end);
    return { pos: [o[0] * (r - 34) + o[2] * 5, 1.6, o[2] * (r - 34) - o[0] * 5], look: lerp3([e[0], e[1] * 0.55 + b[1] * 0.42, e[2]], [e[0], e[1] + 0.8, e[2]], k), fov: mix(46, 27, smooth(u)) };
  },
  /** A fielder waiting under it, or going down for it. */
  man({ play }, t, u, s) {
    const p = play.field.fielded || ballAt(play, play.field.t);
    const from = flat([-p[0], 0, CREASE - p[2]]);
    const sideways = cross([0, 1, 0], from);
    const pos = add(add([p[0], 0, p[2]], from, s.near || 6.4), sideways, 1.9);
    const b = ballAt(play, t);
    const k = clamp(1 - (play.field.t - t) / 0.7);
    const hold = [p[0], Math.max(1.05, p[1] * 0.7 + 0.35), p[2]];
    return { pos: [pos[0], s.low ? 1.0 : 1.75, pos[2]], look: lerp3(lerp3(hold, [b[0], Math.min(b[1], 6), b[2]], 0.15), hold, clamp(k)), fov: mix(38, 29, smooth(k)) };
  },
  /** The batter from the bowler's end, through a long lens. */
  face({ side }, t, u, s) {
    return { pos: [side * 0.9, 4.3, -PITCH.half - 13.5], look: [-side * 0.2, s.y ?? 1.0, CREASE], fov: mix(s.fov || 7.6, (s.fov || 7.6) * 0.9, u) };
  },
  /** Close by the batter, front quarter, low: the contact. */
  crease({ side, play }, t, u, s) {
    const a = mix(s.a0 ?? 0.55, s.a1 ?? 0.95, u);
    const r = s.r || 5.2;
    return { pos: [Math.sin(a) * r * side, s.h || 1.15, CREASE - Math.cos(a) * r], look: [side * 0.05, s.y ?? 0.95, CREASE - 0.35], fov: s.fov || 27 };
  },
  /** By the striker's stumps, looking up the pitch or across it. */
  stumps({ side }, t, u, s) {
    return { pos: [side * mix(1.7, 1.35, u), 0.52, PITCH.half + mix(2.7, 2.3, u)], look: [0, 0.52, PITCH.half - 0.4], fov: 34 };
  },
  /** Leg before: down the line of the stumps. */
  line({ play }, t, u) {
    return { pos: [0, mix(2.5, 1.9, u), -4.5], look: [0, 0.35, PITCH.half], fov: 17 };
  },
  /** The umpire's signal. */
  umpire({}, t, u) {
    return { pos: [1.5, 1.75, -PITCH.half + 5.4], look: [0, 1.32, -PITCH.half - 1.5], fov: mix(27, 24, u) };
  },
  /** The bowler, before or after. */
  bowler({ play, cast }, t, u) {
    const b = cast.bowler.group.position;
    const h = cast.bowler.joints?.head || [0, 1.6, 0];
    return { pos: [b.x + 1.8, 1.55, b.z + 5.4], look: [b.x, h[1] * 0.78, b.z], fov: 26 };
  },
  /** The people it landed among. */
  crowd({ play, ground }, t, u) {
    const e = play.after.at(play.after.end);
    const o = flat(e);
    return { pos: [o[0] * (Math.hypot(e[0], e[2]) - 17), 3.4, o[2] * (Math.hypot(e[0], e[2]) - 17)], look: [e[0], e[1] + 0.6, e[2]], fov: mix(40, 32, u) };
  },
  /** Runners, from square of the wicket. */
  runs({ side, cast }, t) {
    // with the striker, and whichever wicket is nearer
    const z = clamp(cast.striker.group.position.z, -9.6, 9.6);
    return { pos: [-side * 25, 5.6, z * 0.35], look: [0, 0.4, z * 0.8], fov: 33 };
  },
};
export const aim = (ctx, s, t, u) => CAMS[s.cam](ctx, t, clamp(u), s);

const shot = (cam, t0, t1, rate = 1, o = {}) => ({ cam, t0, t1, rate, ...o });

/**
 * Edit a passage of play.
 * @param {object} ctx  play, side, ground, style ("cinematic" | "standard"),
 *                      replays ("off" | "big" | "always"), luck
 * @returns list of shots; `book: true` marks where the score is put up
 */
export function cut(ctx) {
  const { play, style, replays, luck } = ctx;
  const tv = style !== "standard";
  const T = play.t;
  const out = [];
  const f = play.field;
  const end = play.end;
  const e = f ? ballAt(play, Math.min(f.t ?? end, end)) : null;
  // Straight hits are followed from behind the batter, the rest from where the
  // ball stays in front of the camera.
  const straight = e ? e[2] < CREASE - 6 : false;
  ctx.end = straight ? 1 : -1;
  const again = (o = {}) => replayOf(ctx, o);
  const wants = (big) => replays === "always" || (replays === "big" && big);

  if (play.out?.how === "bowled") {
    const t = play.out.t;
    out.push(shot("bat", T - 0.02, t + 0.35, 0.55));
    out.push(shot("stumps", t - 0.1, t + 0.9, tv ? 0.3 : 0.6, { shake: true }));
    out.push(shot("bowler", t + 0.6, t + 2.0, 1, { book: true }));
    if (tv) out.push(shot("face", t + 1.7, t + 3.4, 1, { fov: 6.4, y: 1.15 }));
    if (wants(true)) out.push(...again({ stumps: true }));
    return out;
  }
  if (play.out?.how === "lbw") {
    const t = play.t;
    out.push(shot("bat", t - 0.02, t + 0.55, 0.75));
    out.push(shot("bowler", t + 0.4, t + 1.6, 1));
    out.push(shot("umpire", t + 0.9, t + 2.7, 1, { book: true }));
    if (replays !== "off") out.push(shot("line", Math.max(0.02, t - 0.62), t + 0.02, 0.3, { replay: true, track: "lbw", wipe: true, hold: 1.7, label: "Ball tracking" }));
    return out;
  }
  if (!play.hit) {
    // Left alone, or beaten.
    const t = play.t;
    const near = play.beaten || play.padded;
    out.push(shot("bat", t - 0.02, t + (near ? 0.55 : 0.35), 0.9, { book: true }));
    if (play.extra === "wide") out.push(shot("umpire", t + 0.25, t + 1.75, 1));
    else if (near && tv) out.push(shot("face", t + 0.25, t + 1.45, 1, { fov: 7.4 }));
    if (play.lbw && replays === "always") out.push(shot("line", Math.max(0.02, t - 0.62), t + 0.02, 0.3, { replay: true, track: "lbw", wipe: true, hold: 1.4, label: "Ball tracking" }));
    return out;
  }

  /* off the bat */
  const crisp = play.stroke.contact.grade === "middle" && play.stroke.power > 0.55;
  if (play.boundary === 6) {
    const tc = f.t;
    const long = tc - T;
    out.push(shot("bat", T - 0.03, T + 0.24, crisp ? 0.3 : 0.6, { shake: crisp }));
    if (!tv) {
      out.push(shot("gantry", T + 0.2, tc + 0.7, 1, { wide: 6 }));
      out.push(shot("umpire", tc + 0.6, tc + 2.2, 1, { book: true }));
    } else {
      const a = T + 0.24 + long * (0.3 + 0.1 * luck());
      out.push(luck() < 0.62 || !straight ? shot("gantry", T + 0.2, a, 1, { wide: 5 }) : shot("crease", T + 0.12, a, 1, { a0: 0.75, a1: 0.5, r: 5.6 }));
      out.push(luck() < 0.72 ? shot("chase", a, T + long * 0.8, 1) : shot("sky", a, T + long * 0.8, 1));
      out.push(shot("over", T + long * 0.78, play.after.end + 0.8, 0.8));
      out.push(shot("umpire", tc + 0.75, tc + 2.3, 1, { book: true }));
      out.push(shot("face", tc + 1.4, tc + 2.8, 1, { fov: 6.8, y: 1.2 }));
    }
    if (wants(true)) out.push(...again());
    return out;
  }
  if (play.boundary === 4) {
    const tc = f.t;
    const long = tc - T;
    out.push(shot("bat", T - 0.03, T + 0.24, crisp ? 0.36 : 0.7));
    if (!tv) out.push(shot("gantry", T + 0.2, tc + 0.5, 1, { wide: 4 }));
    else {
      out.push(shot(Math.abs(e[0]) > 40 && luck() < 0.35 ? "side" : "gantry", T + 0.2, T + long * 0.46, 1));
      out.push(shot("chase", T + long * 0.46, T + long * 0.82, 1));
      out.push(shot("rope", Math.max(T + long * 0.8, tc - 0.9), tc + 0.35, 0.42, { off: 5.5, span: 3.2 }));
    }
    out.push(shot("umpire", tc + 0.55, tc + 2.05, 1, { book: true }));
    if (tv) out.push(shot("face", tc + 1.2, tc + 2.4, 1, { fov: 7 }));
    if (wants(crisp || replays === "always")) out.push(...again());
    return out;
  }
  if (f.caught) {
    const tc = f.t;
    const quick = tc - T < 0.95;
    out.push(shot("bat", T - 0.03, T + (quick ? 0.18 : 0.3), 0.6));
    if (quick) out.push(shot(f.by === "keeper" || f.by?.startsWith("slip") ? "gantry" : "side", T + 0.12, tc + 0.6, 0.55, { end: -1 }));
    else {
      const a = Math.max(T + 0.55, tc - (tv ? 1.15 : 0.9));
      out.push(shot("gantry", T + 0.22, a, 1, { wide: 5 }));
      out.push(shot("man", a, tc - 0.25, 0.85));
    }
    out.push(shot("man", quick ? tc - 0.3 : tc - 0.25, tc + 0.45, tv ? 0.35 : 0.7));
    out.push(shot("man", tc + 0.45, tc + 1.7, 1, { book: true, near: 7.4 }));
    if (tv) out.push(shot("face", tc + 1.2, tc + 2.6, 1, { fov: 6.6, y: 1.15 }));
    if (wants(true)) out.push(...again());
    return out;
  }

  /* along the ground, or safe in the air */
  const tf = f.t;
  const ran = f.ran || 0;
  const far = Math.hypot(e[0], e[2] - CREASE);
  if (far < 14 && !ran) {
    out.push(shot("bat", T - 0.03, Math.min(end, tf + 0.55), 0.9, { book: true }));
    if (f.dropped) out.push(shot("man", tf - 0.2, tf + 0.9, 0.8));
    return out;
  }
  const drop = play.events.find((x) => x.what === "drop");
  out.push(shot("bat", T - 0.03, T + 0.26, 0.75));
  const follow = !tv || luck() < 0.55 || straight ? "gantry" : luck() < 0.5 ? "side" : "sky";
  if (drop && drop.t - T > 0.8) {
    out.push(shot("gantry", T + 0.2, drop.t - 0.5, 1, { wide: 5 }));
    out.push(shot("side", drop.t - 0.5, drop.t + 0.9, 0.6));
    if (drop.t + 0.9 < end) out.push(shot("gantry", drop.t + 0.9, end, 1, { wide: 8 }));
  } else {
    const live = ran ? Math.max(tf + 0.4, T + 1.5) : tf + 0.55;
    out.push(shot(follow, T + 0.2, Math.min(live, end), 1));
    if (ran && end > live + 0.5) out.push(shot(tv ? "runs" : "gantry", live, end, 1, { wide: 14 }));
  }
  out[out.length - 1].book = true;
  if (play.out?.how === "run out") {
    const t = play.out.t;
    const z = play.out.end === "striker";
    out.push(shot(z ? "stumps" : "umpire", t - 0.35, t + 0.9, 0.35, { shake: true }));
    out.push(shot("runs", t + 0.5, t + 2.1, 1));
  }
  if (replays === "always") out.push(...again());
  return out;
}

/** The same ball again, slowly, from somewhere else. */
function replayOf({ play, luck, style }, { stumps = false } = {}) {
  const T = play.t;
  const a = Math.max(0.03, T - 0.3);
  if (stumps) return [shot("stumps", Math.max(0.03, T - 0.22), T + 0.7, 0.17, { replay: true, wipe: true, label: "Replay" })];
  const r = [];
  const low = luck() < 0.5;
  r.push(shot("crease", a, T + 0.42, 0.22, { replay: true, wipe: true, label: "Replay", a0: low ? 1.35 : 0.3, a1: low ? 0.9 : 0.75, r: 4.9, h: low ? 0.85 : 1.5 }));
  if (style !== "standard" && play.boundary === 6) r.push(shot("chase", T + 0.25, T + Math.min(1.5, (play.field.t - T) * 0.6), 0.6, { replay: true, label: "Replay" }));
  if (play.field?.caught) r.push(shot("man", play.field.t - 0.5, play.field.t + 0.35, 0.28, { replay: true, label: "Replay", low: true, near: 5 }));
  return r;
}

/** Keep a camera out of the ground and, near enough, out of the stands. */
export function steady(v) {
  v.pos[1] = Math.max(0.35, v.pos[1]);
  return v;
}
