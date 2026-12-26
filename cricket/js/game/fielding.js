/**
 * fielding.js: where the side stands, and what happens to a ball once it has
 * left the bat. The whole passage of play is worked out at once: who gets
 * there, whether it sticks, the throw, the runs. The cameras can then be placed
 * by somebody who knows what is coming, as a good TV director nearly does.
 */
import { BALL, BOARDS, CREASE, PITCH, STUMPS } from "../config.js";
import { trace } from "../physics/ball.js";
import { RAD, clamp, mix } from "../core/vec.js";
import { bowledAt } from "./batting.js";

/** Positions as [angle, metres from the bat]; angles as in shots.js. A distance
 *  over 1 000 means that share of the way to the boundary (1 930 = 93%). */
export const SPOTS = {
  slip1: [172, 0], slip2: [167, 0], slip3: [162, 0], gully: [138, 15], shortleg: [-62, 4.5], sillypoint: [62, 4.5],
  point: [94, 25], backpoint: [114, 27], cover: [62, 27], extra: [42, 27], midoff: [17, 29], midon: [-17, 29], midwicket: [-56, 26], squareleg: [-90, 25],
  shortfine: [-140, 20], shortthird: [146, 22], fineleg: [-150, 1930], third: [152, 1930], deepsquare: [-92, 1930], deepmid: [-58, 1930], cowcorner: [-38, 1930], longon: [-17, 1930], longoff: [17, 1930], deepcover: [62, 1930], deepextra: [42, 1930], deeppoint: [94, 1930],
};
export const SPOT_NAMES = { slip1: "first slip", slip2: "second slip", slip3: "third slip", gully: "gully", shortleg: "short leg", sillypoint: "silly point", point: "point", backpoint: "backward point", cover: "cover", extra: "extra cover", midoff: "mid-off", midon: "mid-on", midwicket: "midwicket", squareleg: "square leg", shortfine: "short fine leg", shortthird: "short third", fineleg: "fine leg", third: "third man", deepsquare: "deep square leg", deepmid: "deep midwicket", cowcorner: "cow corner", longon: "long-on", longoff: "long-off", deepcover: "deep cover", deepextra: "deep extra cover", deeppoint: "deep point", keeper: "the keeper", bowler: "the bowler" };

export const FIELDS = {
  pace: {
    attack: ["slip1", "slip2", "gully", "point", "cover", "midoff", "midon", "midwicket", "fineleg"],
    balanced: ["slip1", "point", "cover", "midoff", "midon", "midwicket", "deepsquare", "fineleg", "third"],
    defend: ["backpoint", "extra", "deepcover", "longoff", "longon", "deepmid", "deepsquare", "fineleg", "third"],
  },
  spin: {
    attack: ["slip1", "sillypoint", "shortleg", "point", "cover", "midoff", "midon", "midwicket", "squareleg"],
    balanced: ["slip1", "backpoint", "cover", "midoff", "longon", "midwicket", "deepsquare", "deepcover", "shortfine"],
    defend: ["shortthird", "deeppoint", "deepcover", "longoff", "longon", "deepmid", "deepsquare", "extra", "midwicket"],
  },
};

/** Metres from the middle to the rope in a direction. */
export function rope(ground, x, z) {
  const l = Math.hypot(x, z) || 1;
  const [a, b] = [x / l / ground.square, z / l / ground.straight];
  return 1 / Math.hypot(a, b);
}

/** Turn a list of names into places. side mirrors the field for left-handers. */
export function setField(names, { side, ground, bowler, keeperBack }) {
  const men = names.map((name) => {
    const [deg, far] = SPOTS[name];
    let [dx, dz] = [Math.sin(deg * RAD) * side, -Math.cos(deg * RAD)];
    let d = far;
    if (name.startsWith("slip")) {
      // beside the keeper and a stride behind
      const i = +name[4];
      const x = side * (1.5 + (i - 1) * 1.75) * (bowler.spin ? 0.75 : 1);
      return { name, x, z: PITCH.half + keeperBack + (bowler.spin ? 1.6 : 0.6) - (i - 1) * 0.35, close: true };
    }
    if (far > 1000) {
      // walk out from the bat until the share of the rope is reached
      const k = (far - 1000) / 1000;
      d = 30;
      while (Math.hypot(dx * d, CREASE + dz * d) < k * rope(ground, dx * d, CREASE + dz * d)) d += 0.5;
    }
    return { name, x: dx * d, z: CREASE + dz * d, close: d < 18 };
  });
  men.push({ name: "keeper", x: side * (bowler.spin ? 0.14 : 0.45), z: PITCH.half + keeperBack, close: true, keeper: true });
  men.push({ name: "bowler", x: bowler.left ? -0.9 : 0.9, z: -CREASE + (bowler.spin ? 1.5 : 2.6), close: true, bowler: true });
  return men;
}

/** Covered in s seconds from a standing start. */
const covered = (s, v) => (s <= 0 ? 0 : v * (s - 0.32 * (1 - Math.exp(-s / 0.32))));
const timeFor = (d, v) => {
  let t = d / v;
  for (let i = 0; i < 5; i++) t = d / v + 0.32 * (1 - Math.exp(-t / 0.32));
  return t;
};

/** Seconds to complete n runs. */
export const runTime = (n) => 0.25 + n * 2.95 + (n - 1) * 0.32;
export const RUNNING = {
  safe: { name: "Safe", note: "Only runs that are there", margin: 0.55, slip: 0 },
  sharp: { name: "Sharp", note: "Quick singles, now and then too quick", margin: 0.12, slip: 0.3 },
  brave: { name: "Brave", note: "Pushes every run: expect run-outs", margin: -0.12, slip: 0.4 },
};

/**
 * @param {object} q
 *  after      ball leaving the bat (or pad), t its moment
 *  men        from setField   side, env, ground, level, luck, running
 *  hit        whether the bat touched it (runs only count off the bat)
 *  stand      height of the stands at (x, z), 0 on the grass
 * @returns {{track, events, by, result, moves, end}}
 */
export function field({ after, t, men, side, env, ground, level, luck, running, hit = true, stand = () => 0 }) {
  const inside = (p) => Math.hypot(p[0], p[2]) < rope(ground, p[0], p[2]);
  const beyond = { t: null, bounced: false };
  const watch = () => (time, b, track) => {
    if (beyond.t === null && !inside(b.p)) {
      beyond.t = time;
      beyond.bounced = track.bounces.length > 0 || track.rolls < Infinity;
      beyond.p = b.p.slice();
      beyond.high = b.p[1];
    }
    if (beyond.t === null) return false;
    // on into the crowd, or against the boards
    const h = stand(b.p[0], b.p[2]);
    return (h > 0 && b.p[1] < h + 0.4) || time > beyond.t + 3.2 || (beyond.bounced && time > beyond.t + 1.7);
  };
  /** The advertising boards give it back, a little. */
  const wall = (b) => {
    if (beyond.t === null || b.p[1] > BOARDS.high) return;
    const r = Math.hypot(b.p[0], b.p[2]);
    const [x, z] = [b.p[0] / r, b.p[2] / r];
    const out = b.v[0] * x + b.v[2] * z;
    if (out <= 0 || r < rope(ground, b.p[0], b.p[2]) + BOARDS.out - BALL.r) return;
    b.v = [(b.v[0] - x * out * 1.32) * 0.8, b.v[1] * 0.6 + (out > 3 ? 0.5 : 0), (b.v[2] - z * out * 1.32) * 0.8];
  };
  const coarse = { dt: 1 / 240, every: 1 / 60, wall };
  let track = trace(after, env, { t0: t, time: 15, luck, stop: watch(), ...coarse });
  const events = [];
  const result = { runs: 0, how: null, by: null, boundary: 0, caught: false, dropped: false, fielded: null };

  // On to the stumps?
  const own = bowledAt(track, t + 0.004, t + 1.2);
  if (own) {
    result.how = "bowled";
    result.playedOn = hit;
    result.t = own.t;
    result.stump = own.stump;
    return { track: track.cut(Math.min(track.end, own.t + 1.4)), events: [{ t: own.t, what: "stumps", p: own.p }], result, moves: new Map(), end: own.t + 2.4, contact: t };
  }

  const speed = level.run;
  const out = new Set();
  let grab = null;
  let from = t;
  for (let round = 0; round < 5; round++) {
    grab = firstTo(track, men, out, from, t, speed, beyond.t ?? Infinity, side);
    if (!grab) break;
    const { man, air, need, p, time } = grab;
    const pace = Math.hypot(...track.vel(time));
    const quick = time - t; // how long there was to see it
    let chance;
    if (air) {
      const easy = level.catch * (man.keeper ? 1.04 : 1);
      chance = easy - clamp(need / 2.2) * 0.42 - ramp01(pace, 24, 42) * 0.16 - (quick < 0.75 && !man.keeper ? (0.75 - quick) * 0.75 : 0) - (p[1] < 0.25 ? 0.12 : 0) - (p[1] > 2.2 ? 0.1 : 0);
      // He is still falling away from his own follow-through.
      if (man.bowler) chance -= 0.18 + ramp01(pace, 14, 28) * 0.3;
      if (quick < 0.28) chance -= 0.25;
    } else chance = 0.985 - clamp((need - 0.7) / 1.5) * 0.4 - ramp01(pace, 20, 38) * 0.1 - (quick < 0.7 ? (0.7 - quick) * 0.7 : 0) - env.damp * 0.03;
    grab.dive = need > 1.0;
    const good = luck() < clamp(chance, 0.04, 0.99);
    events.push({ t: time, what: air ? (good ? "catch" : "drop") : good ? "stop" : "miss", man, p, dive: grab.dive, need });
    if (good) break;
    // Parried or let through: it goes on slower, or off at an angle.
    out.add(man);
    if (air) result.dropped = man.name;
    const s = track.state(time);
    const k = air ? 0.22 : mix(0.45, 0.9, luck());
    const a = luck.bell() * (air ? 0.9 : 0.25);
    const [c, sn] = [Math.cos(a), Math.sin(a)];
    s.v = [(s.v[0] * c - s.v[2] * sn) * k, air ? Math.abs(s.v[1]) * 0.1 + 0.8 : s.v[1] * 0.6, (s.v[0] * sn + s.v[2] * c) * k];
    s.rolling = false;
    s.p[1] = Math.max(s.p[1], BALL.r + 0.01);
    beyond.t = null;
    beyond.bounced = false;
    track.cut(time);
    const bounced = !air || track.bounces.length > 0;
    track.join(trace(s, env, { t0: time, time: 13, luck, stop: watch(), ...coarse }));
    if (beyond.t !== null && bounced) beyond.bounced = true;
    from = time + (air ? 0.7 : 0.35);
    grab = null;
  }

  const moves = new Map();
  if (!grab) {
    if (beyond.t !== null) {
      result.boundary = beyond.bounced ? 4 : 6;
      result.runs = result.boundary;
      result.t = beyond.t;
      result.where = beyond.p;
      result.over = beyond.high;
      result.carry = Math.hypot(track.at(track.end)[0], track.at(track.end)[2] - CREASE);
      if (result.boundary === 6) result.metres = Math.round(carryOf(after, env, t));
      chaseTo(moves, men, track, beyond.t, t, speed);
      return { track, events, result, moves, end: Math.max(track.end, beyond.t + 1.2), contact: t };
    }
    // Nobody and nothing: it stopped by itself. The nearest walks over.
    const e = track.at(track.end);
    const man = men.filter((m) => !m.bowler).sort((a, b) => Math.hypot(a.x - e[0], a.z - e[2]) - Math.hypot(b.x - e[0], b.z - e[2]))[0];
    grab = { man, time: track.end + timeFor(Math.hypot(man.x - e[0], man.z - e[2]), speed), p: e, air: false, need: 0 };
    events.push({ t: grab.time, what: "stop", man, p: e, need: 0 });
  }
  const { man, time, p, air } = grab;
  result.by = man.name;
  result.t = time;
  result.fielded = p;
  // The less time there is, the sooner he has to be off.
  const off = Math.min(0.25, (time - t) * 0.22);
  moves.set(man, { t0: t + off, t1: Math.max(t + off + 0.05, time - (grab.dive ? Math.min(0.24, (time - t) * 0.3) : 0.03)), to: stopShort(man, p, grab), then: air ? "catch" : grab.dive ? "dive" : "gather", at: time, ball: p, dive: grab.dive });
  if (time < track.end) track.cut(time);
  if (air) {
    result.caught = true;
    result.how = man.keeper ? "caught behind" : man.bowler ? "caught and bowled" : "caught";
    backUp(moves, men, man, p, t, time, speed);
    return { track, events, result, moves, end: time + 2.6, contact: t };
  }

  // Back to the stumps: a throw, unless he is standing there.
  const home = { x: 0, z: PITCH.half };
  const away = { x: 0, z: -PITCH.half };
  const dHome = Math.hypot(p[0] - home.x, p[2] - home.z);
  const dAway = Math.hypot(p[0] - away.x, p[2] - away.z);
  const target = dHome < dAway + 12 ? home : away;
  const d = Math.min(dHome, dAway + (target === away ? 0 : 1e9));
  const gather = (grab.dive ? 1.15 : 0.5) + (Math.hypot(man.x - p[0], man.z - p[2]) > 12 ? 0.15 : 0);
  const v = mix(17, 29, clamp(d / 55)) * (0.94 + 0.02 * speed);
  const release = time + gather;
  const arrive = d < 3 ? release : release + d / (v * 0.88) + (d > 60 ? 0.35 : 0) + 0.12;
  const run = RUNNING[running] || RUNNING.safe;
  let runs = 0;
  if (hit) {
    const seen = arrive - t + luck.bell() * run.slip;
    while (runs < 3 && runTime(runs + 1) + run.margin < seen) runs++;
    if (runs && run.slip && runTime(runs) > arrive - t + 0.02) {
      result.how = "run out";
      result.runOutAt = target === home ? "striker" : "bowler";
      runs -= 1;
    }
  }
  result.runs = runs;
  result.ran = runs + (result.how === "run out" ? 1 : 0);
  if (d >= 3) {
    // The throw is a real flight too: aim it at the top of the stumps.
    const s = [p[0], 1.75, p[2]];
    const tf = d / (v * 0.88);
    const vy = (0.75 - s[1]) / tf + 4.905 * tf;
    const back = { p: s, v: [((target.x - s[0]) / tf) * 1.0, vy, (target.z - s[2]) / tf], w: [0, 0, 0] };
    const calm = { ...env, rho: 0.0001, wind: [0, 0, 0], swing: 0 };
    result.throw = { t0: release, t1: release + tf, target: target === home ? "striker" : "bowler", track: trace(back, calm, { t0: release, time: tf, luck: null }) };
  }
  backUp(moves, men, man, p, t, time, speed);
  return { track, events, result, moves, end: Math.max(result.throw ? result.throw.t1 + 0.5 : release, result.ran ? t + runTime(result.ran) + 0.3 : 0, time + 0.9), contact: t };
}

const ramp01 = (x, a, b) => clamp((x - a) / (b - a));

/** Who can get to the ball first, and is it still in the air? */
function firstTo(track, men, out, from, t0, speed, until, side) {
  let best = null;
  for (const man of men) {
    if (out.has(man)) continue;
    const react = man.keeper ? 0.16 : man.close ? 0.2 : man.bowler ? 0.42 : 0.3;
    const run = man.bowler ? speed * 0.8 : speed;
    let hold = null;
    for (let i = 0; i < track.t.length; i++) {
      const time = track.t[i];
      if (time < from || time > until - 0.02) continue;
      if (best && time > best.time + 0.0001 && !hold) break;
      const p = track.p[i];
      if (p[1] > 2.75) continue;
      // The stumps' end belongs to the keeper; do not stop it on the bat.
      if (time - t0 < 0.06) continue;
      const d = Math.hypot(p[0] - man.x, p[2] - man.z);
      const can = covered(time - t0 - react, run);
      const need = d - can;
      const stretch = man.keeper ? 2.0 : man.bowler ? 1.1 : time - t0 < 0.55 ? 1.5 : 2.1;
      const air = track.bounces.every((b) => b.t > time) && track.rolls > time;
      if (need > stretch || (p[1] > 2.3 && need > 0.8)) continue;
      const c = { man, time, p: p.slice(), need: Math.max(0, need), air };
      if (air) {
        // Under a high ball: wait for it at chest height if there is time.
        const falling = track.v[i][1] < 0;
        const fit = need <= 0.05 && falling && p[1] < 1.7 ? 2 : need <= 0.4 ? 1 : p[1] < 0.95 ? 0.5 : 0; // a dive takes it low
        if (!hold || fit > hold.fit) hold = { ...c, fit };
        if (fit === 2 || p[1] < 0.5) break;
        // a flat, fast one is taken when it comes
        if (Math.hypot(track.v[i][0], track.v[i][2]) > 14 && need <= 0.6 && p[1] < 2.0) break;
        continue;
      }
      if (hold) break;
      hold = { ...c, fit: 0 };
      break;
    }
    if (hold && (!best || hold.time < best.time)) best = hold;
  }
  return best;
}

/** Stand so that the ball arrives in the hands, not in the stomach. */
function stopShort(man, p, grab) {
  if (grab.air && !grab.dive) {
    // Get behind it: a catcher faces the bat.
    const [bx, bz] = [p[0], p[2] - CREASE];
    const b = Math.hypot(bx, bz) || 1;
    return { x: p[0] + (bx / b) * 0.42, z: p[2] + (bz / b) * 0.42 };
  }
  const [dx, dz] = [p[0] - man.x, p[2] - man.z];
  const l = Math.hypot(dx, dz) || 1;
  const gap = Math.min(l, grab.dive ? 1.35 : 0.42);
  return { x: p[0] - (dx / l) * gap, z: p[2] - (dz / l) * gap };
}

/** The others do what others do: back up, cover the stumps, follow the ball. */
function backUp(moves, men, man, p, t, time, speed) {
  const near = men.filter((m) => m !== man && !m.keeper && !m.bowler).sort((a, b) => Math.hypot(a.x - p[0], a.z - p[2]) - Math.hypot(b.x - p[0], b.z - p[2]))[0];
  if (near) {
    const d = Math.hypot(near.x - p[0], near.z - p[2]);
    const go = Math.min(d * 0.55, covered(time - t, speed * 0.8));
    moves.set(near, { t0: t + 0.4, t1: t + 0.4 + timeFor(go, speed * 0.8), to: { x: near.x + ((p[0] - near.x) / d) * go, z: near.z + ((p[2] - near.z) / d) * go }, then: "watch", ball: p });
  }
  for (const m of men) {
    if (m === man) continue;
    if (m.keeper && Math.abs(p[2] - PITCH.half) + Math.abs(p[0]) > 9) {
      const to = { x: Math.sign(m.x || 1) * -0.35, z: PITCH.half + 0.75 };
      moves.set(m, { t0: t + 0.35, t1: t + 0.35 + timeFor(Math.hypot(m.x - to.x, m.z - to.z), speed * 0.9), to, then: "take", ball: p });
    }
    if (m.bowler) moves.set(m, { t0: t + 0.7, t1: t + 0.7 + timeFor(2, 3), to: { x: 0.45, z: -PITCH.half - 0.5 }, then: "take", ball: p });
  }
}
/** Nobody cuts it off: the two nearest chase it to the rope. */
function chaseTo(moves, men, track, tb, t, speed) {
  const e = track.at(tb);
  const order = men.filter((m) => !m.keeper && !m.bowler).sort((a, b) => Math.hypot(a.x - e[0], a.z - e[2]) - Math.hypot(b.x - e[0], b.z - e[2]));
  order.slice(0, 2).forEach((m, i) => {
    const d = Math.hypot(m.x - e[0], m.z - e[2]);
    const go = Math.min(Math.max(0, d - 1.4 - i * 3), covered(tb - t + 0.3, speed));
    moves.set(m, { t0: t + 0.3 + i * 0.15, t1: t + 0.3 + i * 0.15 + timeFor(go, speed), to: { x: m.x + ((e[0] - m.x) / d) * go, z: m.z + ((e[2] - m.z) / d) * go }, then: "chase", ball: e });
  });
}
/** Distance a six would have gone to level ground. */
function carryOf(after, env, t) {
  const tr = trace(after, env, { t0: t, time: 9, dt: 1 / 200, stop: (_, b, k) => k.bounces.length > 0 });
  const e = tr.last.p;
  return Math.hypot(e[0], e[2] - CREASE);
}

/** Is a ball that nobody touched a wide? */
export function isWide(track, side) {
  const t = track.when(CREASE);
  if (t === null) return false;
  const p = track.at(t);
  const s = track.when(PITCH.half);
  const q = s === null ? p : track.at(s);
  return q[0] * side > 0.98 || q[0] * side < -0.42 - STUMPS.half || q[1] > 2.15;
}
