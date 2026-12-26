/**
 * director.js: the television side of it. During the delivery there is one
 * camera, front on, and it is the same to the centimetre for every ball. Once a
 * passage of play is known, `cut` edits it the way a highlights package is cut:
 * the main camera follows the ball for most of its way, one other angle at most
 * finishes the story, then a face or a signal, then a replay.
 *
 * Every shot is rehearsed before it is shown. The operator knows what is coming,
 * so his path is worked out from end to end, smoothed both ways and checked: the
 * ball stays inside the picture and nothing starts or stops with a jerk.
 */
import { CREASE, PITCH } from "../config.js";
import { rope, runTime } from "../game/fielding.js";
import { ballAt } from "../game/umpire.js";
import { add, clamp, cross, dist, dot, lerp3, mix, smooth, sub, unit } from "../core/vec.js";

const deg = 180 / Math.PI;
const flat = (v) => unit([v[0], 0, v[2]]);
const angle = (tall, far) => 2 * Math.atan(tall / 2 / far) * deg;

/**
 * The view the game is played from: high behind the bowler's arm on a long lens,
 * square on, so that the whole pitch is in it. From the bottom: the umpire and
 * the bowler's stumps, twenty metres of pitch, the batter, the keeper. It is the
 * same for right- and left-handers, for spin and for pace.
 */
const MAIN = { pos: [0, 15, -100], look: [0, -0.4, CREASE], fov: 3.74, near: 45 };
export const mainView = () => ({ pos: MAIN.pos.slice(), look: MAIN.look.slice(), fov: MAIN.fov, near: MAIN.near });
/** Closer, from the same place: `tall` metres in the picture round a point. */
const tight = (at, tall) => ({ pos: MAIN.pos.slice(), look: at, fov: angle(tall, dist(MAIN.pos, at)), near: MAIN.near });

/* -------------------------------------------------------------- the cameras */
/**
 * Each says where it would like to be at a moment: { pos, look, fov, near }.
 * `steady` is how long the operator takes to answer, seconds; `ball` marks the
 * ones that must keep the ball in the picture.
 */
const CAMS = {
  /** The main camera, still until the contact and then going with the ball. */
  main: {
    ball: true, steady: 0.2,
    at({ play }, t) {
      if (!play.hit) return mainView();
      const b = ballAt(play, Math.max(t, play.t));
      const far = dist(b, MAIN.pos);
      // Room for the ball and for whoever is after it.
      const tall = mix(12.5, 19, clamp(b[1] / 22));
      // High up, it rides in the top of the picture, with the ground under it.
      return { pos: MAIN.pos.slice(), look: [b[0], Math.max(0.7, b[1] - tall * 0.2 * smooth(b[1] / 9)), b[2]], fov: Math.min(40, angle(tall, far)), near: Math.min(MAIN.near, far * 0.3) };
    },
  },
  /** The same from the other end, for what goes back past the bowler. */
  far: {
    ball: true, steady: 0.24,
    at({ play, ground }, t) {
      const b = ballAt(play, t);
      const pos = [0, 17, ground.straight + 26];
      const far = dist(b, pos);
      return { pos, look: [b[0] * 0.98, Math.max(0.7, b[1] - 3.4 * smooth(b[1] / 9)), b[2]], fov: Math.min(30, angle(mix(15, 21, clamp(b[1] / 24)), far)), near: 40 };
    },
  },
  /** In the air behind the ball, going with it. */
  chase: {
    ball: true, steady: 0.3,
    at({ play }, t) {
      const e = play.after.end;
      const b = ballAt(play, Math.min(t, e));
      const d = flat(sub(ballAt(play, Math.min(e, play.t + 2.5)), ballAt(play, play.t + 0.05)));
      const back = mix(9, 14, clamp(b[1] / 20));
      return { pos: [b[0] - d[0] * back, Math.max(2.4, b[1] + 3.2), b[2] - d[2] * back], look: add([b[0], b[1] * 0.94, b[2]], d, 5), fov: 40 };
    },
  },
  /** From above, the whole line of the shot. */
  sky: {
    ball: true, steady: 0.3,
    at({ play }, t) {
      const b = ballAt(play, t);
      const o = flat([b[0], 0, b[2] - CREASE - 1e-3]);
      const e = ballAt(play, play.field?.t ?? play.end);
      const c = [(e[0] + b[0]) * 0.25, 0, CREASE * 0.5 + (e[2] + b[2]) * 0.25];
      return { pos: [c[0] - o[0] * 20, 24, c[2] - o[2] * 20], look: [b[0], b[1] * 0.9, b[2]], fov: Math.min(26, angle(17, dist(b, [c[0] - o[0] * 20, 24, c[2] - o[2] * 20]))) };
    },
  },
  /** On the rope near where it will cross, low, watching it come. */
  rope: {
    ball: true, steady: 0.16,
    at({ play, ground }, t, u, s) {
      const c = play.field.where;
      const a = Math.atan2(c[0], c[2]);
      const off = 8.5 / Math.hypot(c[0], c[2]);
      const w = [Math.sin(a + off * s.hand), Math.cos(a + off * s.hand)];
      const r = rope(ground, w[0], w[1]) + 1.6;
      const b = ballAt(play, t);
      const pos = [w[0] * r, 1.5, w[1] * r];
      return { pos, look: [b[0], Math.max(0.5, b[1]), b[2]], fov: clamp(angle(4.6, dist(b, pos)), 9, 34) };
    },
  },
  /** In front of the stand where it comes down. */
  over: {
    ball: true, steady: 0.24,
    at({ play }, t, u) {
      const e = play.after.at(play.after.end);
      const o = flat(e);
      const r = Math.hypot(e[0], e[2]);
      const b = ballAt(play, t);
      const pos = [o[0] * (r - 38) + o[2] * 7, 2.2, o[2] * (r - 38) - o[0] * 7];
      const k = smooth((t - play.after.end + 0.8) / 0.8);
      return { pos, look: lerp3([mix(e[0], b[0], 0.55), mix(e[1], b[1], 0.55), mix(e[2], b[2], 0.55)], [e[0], e[1] + 0.5, e[2]], k), fov: mix(30, 20, smooth(u)) };
    },
  },
  /** A fielder waiting under it, or going down for it. */
  man: {
    steady: 0.2,
    at({ play }, t, u, s) {
      const p = s.at || play.field.fielded || ballAt(play, play.field.t);
      const when = s.time ?? play.field.t;
      const from = flat([-p[0], 0, CREASE - p[2]]);
      const across = cross([0, 1, 0], from);
      const near = s.near || 8.2;
      const pos = add(add([p[0], 0, p[2]], from, near), across, 1.7);
      pos[1] = 1.7;
      const b = ballAt(play, t);
      const k = smooth(1 - (when - t) / 1.1);
      // on the man all the time, looking up a little while it is still up there
      const mv = [...play.moves.values()].find((m) => m.dive && Math.abs(m.at - when) < 0.01);
      const w = mv ? [(p[0] * 0.45 + mv.to.x * 0.55), (p[2] * 0.45 + mv.to.z * 0.55)] : [p[0] - from[0] * 0.4, p[2] - from[2] * 0.4];
      const hold = [w[0], mv ? 0.95 : 1.12, w[1]];
      const wait = [hold[0], 1.12 + 0.14 * Math.min(b[1], 8), hold[2]];
      return { pos, look: lerp3(wait, hold, k), fov: angle(mix(5.6, mv ? 5.2 : 3.5, k), near) };
    },
  },
  /** From square of the wicket on the off side: the stroke in profile. */
  square: {
    steady: 0.22,
    at({ side, play }, t, u) {
      // on the batter all through, back or forward: the ball comes to him
      const z = CREASE + (play.stroke.shot.foot === "back" ? -0.2 : -0.78);
      return { pos: [side * 24, 1.7, CREASE - 0.6], look: [0, 1.0, mix(z, z + 0.16, smooth(u))], fov: angle(mix(5.3, 4.5, smooth(u * 1.4)), 24) };
    },
  },
  /** The batter, tighter on the main camera. */
  face: { steady: 0.3, at: ({ side }, t, u, s) => tight([-side * 0.2, s.y ?? 0.98, CREASE], mix(3.5, 3.15, smooth(u))) },
  /** The contact again, from the front. */
  crease: { steady: 0.3, at: ({ side }, t, u) => tight([-side * 0.14, 0.94, CREASE], mix(3.9, 3.0, smooth(u * 1.2))) },
  /** The stumps, as they go. */
  stumps: { steady: 0.3, at: (_, t, u) => tight([0, 0.66, PITCH.half], mix(2.9, 2.4, smooth(u))) },
  /** Leg before: down the line of the stumps. */
  line: { steady: 0.3, at: (_, t, u) => ({ pos: [0, mix(2.7, 2.4, smooth(u)), -6.2], look: [0, 0.45, PITCH.half], fov: 15 }) },
  /** The umpire's signal. */
  umpire: {
    steady: 0.3,
    at({ cast }, t, u) {
      const x = cast.umpires[0].at[0];
      return { pos: [x + 0.5, 1.7, -PITCH.half + 8.2], look: [x, 1.2, -PITCH.half - 1.5], fov: mix(18, 16.5, smooth(u)) };
    },
  },
  /** The bowler, after. */
  bowler: {
    steady: 0.3,
    at({ cast, play }, t, u) {
      const [x, , z] = cast.bowlerAt(t, play);
      return { pos: [x + 1.1, 1.6, z + 9.5], look: [x, 1.08, z], fov: mix(18.5, 17, smooth(u)) };
    },
  },
  /** Running between the wickets, from square. */
  runs: {
    steady: 0.35,
    at({ side, play }, t) {
      const z = strikerZ(play, t);
      return { pos: [-side * 30, 6, z * 0.4], look: [0, 0.5, z * 0.8], fov: 24 };
    },
  },
};
/** How far down the pitch the striker is while they run. */
function strikerZ(play, t) {
  const n = play.field?.ran || 0;
  const s = t - play.t;
  let leg = 0;
  while (leg < n && s > runTime(leg + 1)) leg++;
  const k = leg >= n ? 1 : clamp((s - (runTime(leg + 1) - 2.95)) / 2.95);
  const [a, b] = (leg >= n ? n - 1 : leg) % 2 ? [-CREASE, CREASE] : [CREASE, -CREASE];
  return mix(a, b, k);
}

/* ------------------------------------------------------------ the rehearsal */
const STEP = 1 / 60;
const LENS = 0.474; // width of the picture over its height
/** Smooth a row of values over time, both ways, so that nothing lags. */
function even(row, sigma) {
  const w = Math.ceil((sigma * 2.6) / STEP);
  if (w < 1 || row.length < 3) return row;
  const g = Array.from({ length: 2 * w + 1 }, (_, i) => Math.exp(-0.5 * (((i - w) * STEP) / sigma) ** 2));
  const n = row.length - 1;
  // past the ends it carries on the way it was going
  const get = (i) => (i < 0 ? 2 * row[0] - row[Math.min(n, -i)] : i > n ? 2 * row[n] - row[Math.max(0, 2 * n - i)] : row[i]);
  return row.map((_, i) => {
    let [s, k] = [0, 0];
    for (let j = -w; j <= w; j++) (s += get(i + j) * g[j + w]), (k += g[j + w]);
    return s / k;
  });
}
/** Where a point falls in a picture: -1..1 from edge to edge, and how far. */
export function inPicture(v, p, wide = LENS) {
  const f = unit(sub(v.look, v.pos));
  const r = unit(cross(f, [0, 1, 0]));
  const d = sub(p, v.pos);
  const z = dot(d, f);
  const h = z * Math.tan(v.fov / 2 / deg);
  return { x: dot(d, r) / (h * wide), y: dot(d, cross(r, f)) / h, z };
}

/** Work a shot out from beginning to end. */
export function rehearse(ctx, s) {
  const cam = CAMS[s.cam];
  // The ball's clock against ours: slow motion comes in and goes out gently.
  const pace = (t) => {
    if (!s.slow) return s.rate;
    const [a, b, r] = s.slow;
    const k = smooth((t - a + 0.14) / 0.14) * (1 - smooth((t - b) / 0.2));
    return mix(s.rate, r, k);
  };
  const T = [s.t0];
  while (T[T.length - 1] < s.t1 - 1e-6 && T.length < 1500) T.push(Math.min(s.t1, T[T.length - 1] + pace(T[T.length - 1]) * STEP));
  for (let i = 0; i < Math.round((s.hold || 0) / STEP); i++) T.push(s.t1);
  s.T = T;
  s.len = (T.length - 1) * STEP;
  const want = T.map((t, i) => cam.at(ctx, t, i / (T.length - 1), s));
  const col = (f, sigma = cam.steady) => even(want.map(f), sigma);
  const three = (n) => [0, 1, 2].map((c) => col((v) => v[n][c]));
  const [pos, look] = [three("pos"), three("look")];
  let fov = col((v) => Math.log(v.fov)).map(Math.exp);
  const near = want.map((v) => v.near || 0.5);
  s.path = T.map((_, i) => ({ pos: pos.map((c) => c[i]), look: look.map((c) => c[i]), fov: fov[i], near: near[i] }));
  const live = s.cam === "main" && !s.join;
  const go = T.map((t) => (live ? smooth((t - ctx.play.t) / 0.34) : 1));
  if (cam.ball) {
    // Anywhere the ball would slip out of the picture, a wider lens, in time.
    const room = T.map((t, i) => {
      const q = inPicture(s.path[i], ballAt(ctx.play, t));
      return q.z > 0 ? Math.max(1, Math.abs(q.x) / 0.66, Math.abs(q.y) / 0.68) : 1;
    });
    const w = Math.round(0.22 / STEP);
    const most = room.map((_, i) => Math.max(...room.slice(Math.max(0, i - w), i + w + 1)));
    const m = even(most.map(Math.log), 0.14).map(Math.exp);
    s.path.forEach((v, i) => (v.fov = Math.min(52, 2 * Math.atan(Math.tan(v.fov / 2 / deg) * Math.max(1, m[i])) * deg)));
  }
  if (live) {
    // It starts from rest, from the picture the ball was bowled in.
    s.path.forEach((v, i) => {
      v.look = lerp3(MAIN.look, v.look, go[i]);
      v.fov = Math.exp(mix(Math.log(MAIN.fov), Math.log(v.fov), go[i]));
    });
  }
  return s;
}
/** Ball clock and camera at a moment of a rehearsed shot, seconds into it. */
export function clockOf(s, el) {
  const i = clamp(el / STEP, 0, s.T.length - 1);
  const a = Math.floor(i);
  return mix(s.T[a], s.T[Math.min(a + 1, s.T.length - 1)], i - a);
}
export function aim(s, el) {
  const i = clamp(el / STEP, 0, s.path.length - 1);
  const [a, b] = [s.path[Math.floor(i)], s.path[Math.min(Math.floor(i) + 1, s.path.length - 1)]];
  const k = i - Math.floor(i);
  return { pos: lerp3(a.pos, b.pos, k), look: lerp3(a.look, b.look, k), fov: mix(a.fov, b.fov, k), near: Math.min(a.near, b.near) };
}

/* ------------------------------------------------------------------ the edit */
const shot = (cam, t0, t1, rate = 1, o = {}) => ({ cam, t0, t1, rate, ...o });

/**
 * Edit a passage of play.
 * @param {object} ctx  play, side, ground, style ("cinematic" | "standard"),
 *                      replays ("off" | "big" | "always"), luck, cast
 * @returns list of shots, rehearsed; `book` is the moment the score goes up
 */
export function cut(ctx) {
  return edit(ctx).map((s) => rehearse(ctx, s));
}
function edit(ctx) {
  const { play, style, replays, luck } = ctx;
  const tv = style !== "standard";
  const T = play.t;
  const out = [];
  const f = play.field;
  const end = play.end;
  const e = f ? ballAt(play, Math.min(f.t ?? end, end)) : null;
  const again = () => replayOf(ctx);
  const wants = (big) => replays === "always" || (replays === "big" && big);
  /** The ball from the bat to `until`. What comes back past the bowler goes
   *  under the main camera: it is picked up from the other end. */
  const follow = (until, o = {}) => {
    const under = e && e[2] < -42 && Math.abs(e[0]) < 34 && until - T > 2.1;
    if (!under) return out.push(shot("main", T - 0.03, until, 1, o));
    out.push(shot("main", T - 0.03, T + 1.0));
    out.push(shot("far", T + 1.0, until, 1, o));
  };

  if (play.out?.how === "bowled") {
    const t = play.out.t;
    out.push(shot("main", T - 0.03, t + 0.9, 0.9));
    out.push(shot("bowler", t + 0.8, t + 2.5, 1, { book: t + 0.9 }));
    if (tv) out.push(shot("face", t + 1.6, t + 3.3));
    if (wants(true)) out.push(...again());
    return out;
  }
  if (play.out?.how === "lbw") {
    out.push(shot("main", T - 0.03, T + 1.1, 0.95));
    out.push(shot("umpire", T + 0.8, T + 2.7, 1, { book: T + 1.5 }));
    if (replays !== "off") out.push(shot("line", Math.max(0.02, T - 0.62), T + 0.02, 0.3, { replay: true, track: "lbw", wipe: true, hold: 1.8, label: "Ball tracking" }));
    return out;
  }
  if (!play.hit) {
    // Left alone, or beaten.
    const close = play.beaten || play.padded;
    out.push(shot("main", T - 0.03, T + (close ? 1.05 : 0.75), 1, { book: T + 0.3 }));
    if (play.extra === "wide") out.push(shot("umpire", T + 0.4, T + 1.9));
    if (play.lbw && replays === "always") out.push(shot("line", Math.max(0.02, T - 0.62), T + 0.02, 0.3, { replay: true, track: "lbw", wipe: true, hold: 1.4, label: "Ball tracking" }));
    return out;
  }

  /* off the bat */
  const crisp = play.stroke.contact.grade === "middle" && play.stroke.power > 0.55;
  if (play.boundary === 6) {
    const tc = f.t;
    const land = play.after.end;
    if (!tv) follow(land + 0.5);
    else {
      const a = Math.max(T + 1.5, land - 2.7);
      follow(a);
      if (land - a > 2.3) out.push(shot(luck() < 0.6 ? "chase" : "sky", a, land - 1.15));
      out.push(shot("over", Math.max(a, land - 1.15), land + 0.9, 0.85));
    }
    out.push(shot("umpire", tc + 0.7, tc + 2.5, 1, { book: tc + 0.9 }));
    if (wants(true)) out.push(...again());
    return out;
  }
  if (play.boundary === 4) {
    const tc = f.t;
    const long = tc - T;
    if (!tv || long < 2.3) follow(tc + 1.0);
    else {
      follow(Math.max(T + 1.5, tc - 1.35));
      out.push(shot("rope", Math.max(T + 1.5, tc - 1.35), tc + 1.0, 1, { slow: [tc - 0.35, tc + 0.3, 0.45], hand: luck() < 0.5 ? -1 : 1 }));
    }
    out.push(shot(crisp && tv && luck() < 0.5 ? "face" : "umpire", tc + 0.6, tc + 2.3, 1, { book: tc + 0.8 }));
    if (wants(crisp)) out.push(...again());
    return out;
  }
  if (f.caught) {
    const tc = f.t;
    const close = f.by === "keeper" || f.by === "bowler" || f.by?.startsWith("slip");
    if (tc - T < 1.7 || close) {
      // too quick for a cut: hold the main camera, and look again after
      out.push(shot("main", T - 0.03, tc + 1.4, 0.9, { book: tc + 0.6 }));
    } else {
      const a = Math.max(T + 1.0, tc - 1.6);
      follow(a);
      out.push(shot("man", a, tc + 1.8, 1, { book: tc + 0.7, slow: tv ? [tc - 0.3, tc + 0.3, 0.4] : null }));
    }
    if (tv) out.push(shot("face", tc + 1.2, tc + 3.0));
    if (wants(true)) out.push(...again());
    return out;
  }

  /* along the ground, or safe in the air: one camera, all the way and back */
  const ran = f.ran || 0;
  const drop = play.events.find((x) => x.what === "drop");
  if (drop && drop.t - T > 2.25) {
    follow(drop.t - 1.2);
    out.push(shot("man", drop.t - 1.2, drop.t + 0.9, 1, { at: drop.p, time: drop.t, slow: [drop.t - 0.2, drop.t + 0.3, 0.5] }));
    if (drop.t + 1.95 < end) out.push(shot("main", drop.t + 0.9, end, 1, { join: true }));
  } else {
    // until it is dead: the batters are in, or somebody has it
    const dead = Math.max(ran ? T + runTime(ran) + 0.35 : T + 1.1, f.t + (ran ? 0.9 : 0.7));
    out.push(shot("main", T - 0.03, Math.max(T + 1.1, Math.min(end, dead, T + 11))));
  }
  out[out.length - 1].book = out[out.length - 1].t1 - 0.3;
  if (play.out?.how === "run out") {
    const t = play.out.t;
    out.push(shot(play.out.end === "striker" ? "stumps" : "runs", t - 0.5, t + 0.8, 0.4, { replay: true, wipe: true, label: "Replay" }));
    out.push(shot("umpire", t + 0.4, t + 2.0));
  }
  if (replays === "always") out.push(...again());
  return out;
}

/** The same ball again, slowly: from the side if the stroke was drawn so. */
function replayOf({ play, style, cast }) {
  const T = play.t;
  const o = { replay: true, label: "Replay" };
  const profile = style !== "standard" && !!cast.sideOn(play);
  if (play.out?.how === "bowled") return [shot(profile && !play.stroke?.contact ? "square" : "crease", Math.max(0.03, T - 0.5), T + 0.35, 0.3, { ...o, wipe: true }), shot("stumps", T - 0.12, T + 0.7, 0.2, o)];
  const r = [shot(profile ? "square" : "crease", Math.max(0.03, T - 0.5), T + 0.55, 0.9, { ...o, wipe: true, slow: [T - 0.32, T + 0.36, 0.2] })];
  if (play.field?.caught && play.field.t - T > 1.7) r.push(shot("man", play.field.t - 0.6, play.field.t + 0.5, 0.35, { ...o, near: 6.4 }));
  return r;
}

/** Cut short: a camera must stay above the grass. */
export function steady(v) {
  v.pos[1] = Math.max(0.5, v.pos[1]);
  return v;
}
