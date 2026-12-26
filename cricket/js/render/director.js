/**
 * director.js: the television side of it. During the delivery there is one
 * camera, front on, and it does not move. Once a passage of play is known, `cut` edits it:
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

/**
 * The view the game is played from, and it never moves: the main camera of a
 * broadcast, high behind the bowler's arm on a long lens, square on to the
 * batter. He fills the upper half; the bowler runs in from below.
 */
const MAIN = [0, 11.2, -82];
const TALL = 4.4; // metres of the batter's world from top to bottom of the picture
export function mainView(side = 1) {
  const look = [0.12 * side, 0.27, CREASE];
  return { pos: MAIN.slice(), look, fov: 2 * Math.atan(TALL / 2 / dist(MAIN, look)) * deg };
}
/** Closer, from the same place: `tall` metres in the picture round a point. */
const tight = (at, tall) => ({ pos: MAIN.slice(), look: at, fov: 2 * Math.atan(tall / 2 / dist(MAIN, at)) * deg });

/** Every camera the director can call for. Each gives { pos, look, fov }. */
const CAMS = {
  /** The main camera, holding still for the contact and then panning after the
   *  ball, easing out to keep it and the fielders in the picture. */
  bat({ play, side }, t) {
    const v = mainView(side);
    if (!play.hit) return v;
    const b = soft(play, t, 0.03, 0.1);
    const k = smooth((t - play.t) / 0.62);
    const near = Math.max(18, dist(b, v.pos));
    const tall = mix(TALL, mix(13, 20, clamp(b[1] / 20)), k);
    // It may run ahead of the pan, but not out of the picture.
    const off = Math.abs(b[0] - v.look[0]);
    const room = tall * 0.17;
    // The operator needs a moment to go with it, so the pan always starts from rest.
    const late = smooth((t - play.t) / 0.24);
    const go = Math.max(k, off > room ? (1 - room / off) * late : 0);
    return { pos: v.pos, look: [mix(v.look[0], b[0], go), mix(v.look[1], Math.max(0.5, b[1] * 0.9), k), mix(v.look[2], b[2], go)], fov: Math.min(46, 2 * Math.atan(tall / 2 / mix(dist(v.look, v.pos), near, k)) * deg) };
  },
  /** High behind one end, long lens, following the ball. */
  gantry({ play, ground }, t, u, s) {
    const e = s.end ?? 1;
    const b = soft(play, t, 0.16, 0.26);
    const pos = [Math.sign(b[0]) * -3, 24, e * (ground.straight + 20)];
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
    const p = s.at || play.field.fielded || ballAt(play, play.field.t);
    const when = s.time ?? play.field.t;
    const from = flat([-p[0], 0, CREASE - p[2]]);
    const sideways = cross([0, 1, 0], from);
    const pos = add(add([p[0], 0, p[2]], from, s.near || 6.4), sideways, 1.9);
    const b = ballAt(play, t);
    const k = clamp(1 - (when - t) / 0.7);
    const hold = [p[0], Math.max(1.05, p[1] * 0.7 + 0.35), p[2]];
    return { pos: [pos[0], s.low ? 1.0 : 1.75, pos[2]], look: lerp3(lerp3(hold, [b[0], Math.min(b[1], 6), b[2]], 0.15), hold, clamp(k)), fov: mix(38, 29, smooth(k)) };
  },
  /** The batter, tighter on the main camera. */
  face({ side }, t, u, s) {
    return tight([-side * 0.25, s.y ?? 1.0, CREASE], mix(s.tall || 3.3, (s.tall || 3.3) * 0.93, u));
  },
  /** The contact again: pushing in on the bat. */
  crease({ side, play }, t, u, s) {
    const c = play.stroke?.contact ? ballAt(play, play.t) : [-side * 0.2, 0.8, CREASE];
    return tight([mix(-side * 0.25, c[0], 0.35), mix(0.98, c[1], 0.25), CREASE], mix(s.from || 3.7, s.to || 2.7, smooth(u * 1.3)));
  },
  /** The stumps, tight, as they go. */
  stumps(ctx, t, u) {
    return tight([0, 0.62, PITCH.half], mix(2.5, 1.95, smooth(u)));
  },
  /** Leg before: down the line of the stumps. */
  line({ play }, t, u) {
    return { pos: [0, mix(2.6, 2.3, u), -5.5], look: [0, 0.45, PITCH.half], fov: 16 };
  },
  /** The umpire's signal. */
  umpire({}, t, u) {
    return { pos: [0.5, 1.75, -PITCH.half + 5.8], look: [-0.1, 1.3, -PITCH.half - 1.5], fov: mix(25, 22.5, u) };
  },
  /** The bowler, before or after. */
  bowler({ play, cast }, t, u) {
    const [x, , z] = cast.bowler.at;
    return { pos: [x + 0.9, 1.5, z + 7.6], look: [x, 1.12, z], fov: mix(21, 19, u) };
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
    const z = clamp(cast.striker.at[2], -9.6, 9.6);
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
  // A ball hit back past the bowler comes at the main camera and over it: pick
  // it up from the other end. The rest the main camera can follow.
  const straight = e ? e[2] < -4 : false;
  const again = (o = {}) => replayOf(ctx, o);
  const wants = (big) => replays === "always" || (replays === "big" && big);
  /** From the bat to `until`: pan with it, then change ends if need be. */
  const follow = (until, o = {}) => {
    if (!straight) return out.push(shot("bat", T - 0.03, until, 1, o));
    const turn = Math.min(until - 0.3, T + 0.62);
    out.push(shot("bat", T - 0.03, turn, 0.8, o));
    out.push(shot("gantry", turn, until, 1, { wide: 5, ...o, shake: false }));
  };

  if (play.out?.how === "bowled") {
    const t = play.out.t;
    out.push(shot("bat", T - 0.02, t + 0.45, 0.6));
    out.push(shot("stumps", t - 0.09, t + 0.8, tv ? 0.26 : 0.6, { shake: true }));
    out.push(shot("bowler", t + 0.7, t + 2.1, 1, { book: true }));
    if (tv) out.push(shot("face", t + 1.5, t + 3.1, 1));
    if (wants(true)) out.push(...again({ stumps: true }));
    return out;
  }
  if (play.out?.how === "lbw") {
    const t = play.t;
    out.push(shot("bat", t - 0.02, t + 0.75, 0.8));
    out.push(shot("umpire", t + 0.7, t + 2.6, 1, { book: true }));
    if (tv) out.push(shot("bowler", t + 1.9, t + 3.1, 1));
    if (replays !== "off") out.push(shot("line", Math.max(0.02, t - 0.62), t + 0.02, 0.3, { replay: true, track: "lbw", wipe: true, hold: 1.7, label: "Ball tracking" }));
    return out;
  }
  if (!play.hit) {
    // Left alone, or beaten.
    const t = play.t;
    const close = play.beaten || play.padded;
    out.push(shot("bat", t - 0.02, t + (close ? 0.6 : 0.45), 0.9, { book: true }));
    if (play.extra === "wide") out.push(shot("umpire", t + 0.25, t + 1.75, 1));
    else if (close && tv) out.push(shot("face", t + 0.35, t + 1.4, 1));
    if (play.lbw && replays === "always") out.push(shot("line", Math.max(0.02, t - 0.62), t + 0.02, 0.3, { replay: true, track: "lbw", wipe: true, hold: 1.4, label: "Ball tracking" }));
    return out;
  }

  /* off the bat */
  const crisp = play.stroke.contact.grade === "middle" && play.stroke.power > 0.55;
  if (play.boundary === 6) {
    const tc = f.t;
    const long = tc - T;
    const land = play.after.end;
    if (!tv) follow(tc + 0.6, { shake: crisp });
    else {
      follow(T + long * (0.46 + 0.08 * luck()), { shake: crisp });
      out.push(luck() < 0.7 ? shot("chase", T + long * 0.5, T + long * 0.8, 1) : shot("sky", T + long * 0.5, T + long * 0.8, 1));
      out.push(shot("over", T + long * 0.78, land + 0.8, 0.8));
    }
    out.push(shot("umpire", tc + 0.75, tc + 2.3, 1, { book: true }));
    if (tv) out.push(shot("face", tc + 1.4, tc + 2.7, 1));
    if (wants(true)) out.push(...again());
    return out;
  }
  if (play.boundary === 4) {
    const tc = f.t;
    const long = tc - T;
    if (!tv) follow(tc + 0.4, { shake: crisp });
    else {
      follow(T + long * 0.5, { shake: crisp });
      out.push(Math.abs(e[0]) > 40 && luck() < 0.35 ? shot("side", T + long * 0.5, T + long * 0.82, 1) : shot("chase", T + long * 0.5, T + long * 0.82, 1));
      out.push(shot("rope", Math.max(T + long * 0.8, tc - 0.9), tc + 0.35, 0.42, { off: 5.5, span: 3.2 }));
    }
    out.push(shot("umpire", tc + 0.55, tc + 2.05, 1, { book: true }));
    if (tv) out.push(shot("face", tc + 1.2, tc + 2.3, 1));
    if (wants(crisp || replays === "always")) out.push(...again());
    return out;
  }
  if (f.caught) {
    const tc = f.t;
    if (tc - T < 0.95) {
      // too quick for a cut: hold the main camera, and look again after
      out.push(shot("bat", T - 0.03, tc + 1.0, 0.7, { book: true }));
      if (f.by !== "keeper" && f.by !== "bowler" && !f.by?.startsWith("slip")) out.push(shot("man", tc - 0.25, tc + 1.4, 0.8));
      if (tv) out.push(shot("face", tc + 1.1, tc + 2.5, 1));
    } else {
      const a = Math.max(T + 0.55, tc - (tv ? 1.15 : 0.9));
      follow(a);
      out.push(shot("man", a, tc - 0.2, 0.85));
      out.push(shot("man", tc - 0.2, tc + 0.42, tv ? 0.38 : 0.7));
      out.push(shot("man", tc + 0.42, tc + 1.7, 1, { book: true, near: 7.4 }));
      if (tv) out.push(shot("face", tc + 1.2, tc + 2.6, 1));
    }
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
  if (drop && drop.t - T > 0.8) {
    follow(drop.t - 0.4);
    out.push(shot("man", drop.t - 0.4, drop.t + 0.7, 0.6, { at: drop.p, time: drop.t }));
    if (drop.t + 0.7 < end) out.push(shot("gantry", drop.t + 0.7, end, 1, { wide: 8, end: straight ? 1 : -1 }));
  } else {
    const live = ran ? Math.max(tf + 0.4, T + 1.5) : tf + 0.6;
    if (tv && !straight && far > 30 && luck() < 0.35) {
      out.push(shot("bat", T - 0.03, T + 0.8, 0.9));
      out.push(shot(luck() < 0.5 ? "side" : "sky", T + 0.8, Math.min(live, end), 1));
    } else follow(Math.min(live, end));
    if (ran && end > live + 0.5) out.push(shot(tv ? "runs" : "gantry", live, end, 1, { wide: 14, end: 1 }));
  }
  out[out.length - 1].book = true;
  if (play.out?.how === "run out") {
    const t = play.out.t;
    out.push(shot(play.out.end === "striker" ? "stumps" : "runs", t - 0.35, t + 0.9, 0.35, { shake: true }));
    out.push(shot("runs", t + 0.5, t + 2.1, 1));
  }
  if (replays === "always") out.push(...again());
  return out;
}

/** The same ball again, slowly, closer. */
function replayOf({ play, style }, { stumps = false } = {}) {
  const T = play.t;
  if (stumps) return [shot("crease", Math.max(0.03, T - 0.4), T + 0.05, 0.3, { replay: true, wipe: true, label: "Replay" }), shot("stumps", T - 0.05, T + 0.6, 0.14, { replay: true, label: "Replay" })];
  const r = [shot("crease", Math.max(0.03, T - 0.42), T + 0.5, 0.26, { replay: true, wipe: true, label: "Replay" })];
  if (style !== "standard" && play.boundary === 6) r.push(shot("chase", T + 0.25, T + Math.min(1.5, (play.field.t - T) * 0.6), 0.6, { replay: true, label: "Replay" }));
  if (play.field?.caught && play.field.t - T > 0.95) r.push(shot("man", play.field.t - 0.5, play.field.t + 0.35, 0.3, { replay: true, label: "Replay", near: 5.2 }));
  return r;
}

/** Keep a camera out of the ground and, near enough, out of the stands. */
export function steady(v) {
  v.pos[1] = Math.max(0.35, v.pos[1]);
  return v;
}
