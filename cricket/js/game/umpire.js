/**
 * umpire.js: puts a delivery and a stroke (or none) together into one passage
 * of play with a single timeline, and rules on it. The result is a "Ball":
 * everything the scoreboard, the cameras and the replay need.
 */
import { CREASE, PITCH } from "../config.js";
import { knock, trace } from "../physics/ball.js";
import { legBefore, passes } from "./batting.js";
import { field, isWide } from "./fielding.js";
import { region } from "./shots.js";

/**
 * @param {object} q
 *   delivery, stroke (or null), side, env, ground, level, luck, men, running,
 *   legs   t => the batter's pads in the world (stances.legsOf), or null
 *   stand  see fielding
 */
export function rule(q) {
  const { delivery, stroke, side, env, luck } = q;
  const flight = delivery.track;
  const ball = { delivery, stroke, side, runs: 0, extra: null, out: null, hit: false, boundary: 0, events: [], moves: new Map(), men: q.men, padded: false, lbw: null };

  if (stroke?.contact) {
    ball.hit = true;
    ball.t = stroke.contact.t;
    ball.before = trimmed(flight, ball.t);
    const f = field({ ...q, after: stroke.after, t: ball.t, hit: true });
    return finish(ball, f, stroke);
  }

  const tz = flight.when(PITCH.half) ?? flight.end;
  const { pad, bowled } = passes(flight, q.legs, Math.max(0, (flight.when(CREASE - 1.6) ?? 0) - 0.02), tz + 0.02);
  if (pad && (!bowled || pad.t < bowled.t)) {
    ball.padded = true;
    ball.t = pad.t;
    ball.lbw = legBefore(pad, delivery, flight, side, !!stroke);
    ball.lbw.p = pad.p;
    ball.before = trimmed(flight, pad.t);
    const s = flight.state(pad.t);
    knock(s, pad.n, 0.28, 0.4);
    ball.events.push({ t: pad.t, what: "pad", p: pad.p });
    const f = field({ ...q, after: s, t: pad.t, hit: false });
    f.result.boundary = 0;
    f.result.caught = false;
    if (f.result.how && f.result.how !== "bowled") f.result.how = null;
    finish(ball, f, null);
    ball.runs = 0;
    if (ball.lbw.out && !ball.out) ball.out = { how: "lbw", by: "bowler", t: pad.t };
    return ball;
  }
  if (bowled) {
    ball.t = bowled.t;
    ball.before = trimmed(flight, bowled.t);
    // The stumps take most of it; the ball runs on past them.
    const s = flight.state(bowled.t);
    s.v = [s.v[0] * 0.5 + (bowled.p[0] || 0.01) * 14, Math.max(0.6, s.v[1] * 0.3 + 1), s.v[2] * 0.42];
    ball.after = trace(s, env, { t0: bowled.t, time: 1.6, luck });
    ball.events.push({ t: bowled.t, what: "stumps", p: bowled.p, stump: bowled.stump, v: bowled.v });
    ball.out = { how: "bowled", by: "bowler", t: bowled.t, stump: bowled.stump };
    ball.end = bowled.t + 2.6;
    return ball;
  }
  // Through to the keeper.
  const keeper = q.men.find((m) => m.keeper);
  const tk = flight.when(keeper.z - 0.4) ?? flight.end;
  const p = flight.at(tk);
  ball.t = tk;
  ball.before = trimmed(flight, tk);
  ball.moves.set(keeper, { t0: Math.max(0.1, tk - 0.5), t1: tk - 0.04, to: { x: p[0], z: keeper.z }, then: "catch", at: tk, ball: p, dive: false });
  ball.events.push({ t: tk, what: "keeper", man: keeper, p });
  if (isWide(flight, side)) {
    ball.extra = "wide";
    ball.runs = 1;
  }
  ball.beaten = !!stroke && !stroke.contact;
  ball.end = tk + 0.8;
  return ball;
}

function finish(ball, f, stroke) {
  const r = f.result;
  ball.after = f.track;
  ball.events.push(...f.events);
  ball.moves = f.moves;
  ball.field = r;
  ball.end = f.end;
  ball.boundary = ball.hit ? r.boundary : 0;
  ball.runs = ball.hit ? r.runs : 0;
  ball.dropped = r.dropped;
  if (r.how === "bowled") ball.out = { how: "bowled", by: "bowler", t: r.t, playedOn: r.playedOn, stump: r.stump };
  else if (r.caught && ball.hit) ball.out = { how: r.how, by: r.by, t: r.t };
  else if (r.how === "run out") ball.out = { how: "run out", by: r.by, t: f.end - 0.4, end: r.runOutAt };
  if (stroke) {
    // Where it went, as seen by the commentators.
    const e = f.track.at(Math.min(f.track.end, r.t ?? f.track.end));
    ball.az = (Math.atan2((e[0] - 0) * ball.side, CREASE - e[2]) * 180) / Math.PI;
    ball.region = region(ball.az);
    ball.lofted = f.track.v.length > 4 && Math.max(...f.track.p.slice(0, 400).map((p) => p[1])) > 2.6;
  }
  return ball;
}

/** A copy of a track up to a moment. */
function trimmed(track, t) {
  const c = Object.assign(Object.create(Object.getPrototypeOf(track)), {
    t: track.t.slice(), p: track.p.slice(), v: track.v.slice(), w: track.w.slice(), bounces: track.bounces.slice(), rolls: track.rolls, last: track.last,
  });
  return c.cut(Math.min(t, track.end));
}

/** Where the ball is at any moment of a passage of play. */
export function ballAt(ball, t) {
  if (t <= ball.before.end) return ball.before.at(t);
  const r = ball.field;
  if (r?.throw && t > r.throw.t0) return r.throw.track.at(t);
  return ball.after ? ball.after.at(t) : ball.before.at(t);
}
export function velAt(ball, t) {
  if (t <= ball.before.end || !ball.after) return ball.before.vel(t);
  return ball.after.vel(t);
}
