/**
 * ai8.js: the computer at 8-ball. It aims and sees pots as at snooker (ai.js);
 * what differs is what it is after. It names a ball and a pocket, thinks about
 * the next ball and the one after, puts the white where it likes when it has it
 * in hand, and when nothing is on it hides the white, or at least makes sure of
 * a legal hit.
 */
import { BALL, TABLE, EIGHT, SPOTS, powerToSpeed, speedToPower, strokeSpeed, isSolid } from "./config.js";
import { AI, within } from "./ai.js";
import { cushionDistance, clampToBed, clampToHead } from "./physics/geometry.js";
import { resolveCue, clampTip } from "./physics/cue.js";
import { occupied, spotBall } from "./physics/rack.js";
import { HAND, PHASE8, readShot8 } from "./rules8.js";

const { R } = BALL;
const D = 2 * R;
const RAD = Math.PI / 180;

const LEVELS8 = {
  club: { label: "Club", sigma: 0.34 * RAD, power: 0.08, tip: 0.05, targets: 3, shapes: 5, safeties: 14, floor: 0.12, break: 0.78 },
  league: { label: "League", sigma: 0.15 * RAD, power: 0.05, tip: 0.03, targets: 4, shapes: 12, safeties: 40, floor: 0.3, break: 0.9 },
  pro: { label: "Pro", sigma: 0.05 * RAD, power: 0.025, tip: 0.015, targets: 6, shapes: 20, safeties: 90, floor: 0.45, break: 1 },
};
const PACE = {
  pot: [1.5, 2.3, 1.05, 3.1, 0.75, 1.9].map(speedToPower),
  safety: [0.7, 1.1, 1.6, 2.3].map(speedToPower),
  hard: speedToPower(3),
};
const HEIGHTS = [0, -0.3, 0.34, -0.46, 0.18, -0.15];

export class PoolAI extends AI {
  setLevel(level) {
    this.level = LEVELS8[level] ?? LEVELS8.league;
  }

  /** Balls of one kind that are up. */
  kind(balls, solid) {
    return (solid ? [1, 2, 3, 4, 5, 6, 7] : [9, 10, 11, 12, 13, 14, 15]).filter((id) => balls[id].onTable);
  }
  /** What somebody has to pot next, on this table. */
  goal(balls, group) {
    if (!group) return [...this.kind(balls, true), ...this.kind(balls, false)];
    const own = this.kind(balls, group === "solid");
    return own.length ? own : [EIGHT];
  }

  /** Play a stroke on a copy of the table and say what the referee would. */
  _try(balls, shot, legal, head = null) {
    const s = this.sim;
    for (let i = 0; i < balls.length; i++) s.balls[i].copy(balls[i]);
    s.time = 0;
    s.events.length = 0;
    const frozen = balls.filter((b) => b.onTable && cushionDistance(b.x, b.y).d - R < 0.0006).map((b) => b.id);
    s.strike(shot.angle, strokeSpeed(shot.power, shot.height), shot.side, shot.height, shot.elev);
    s.run(30);
    const rec = readShot8(s.events, frozen);
    rec.clean =
      rec.first.some((id) => legal.includes(id)) &&
      !rec.off.length &&
      !rec.potted.some((p) => p.id === 0) &&
      (rec.potted.length > 0 || rec.rail) &&
      !(head && head.includes(rec.first[0]) && !rec.cueRails);
    rec.eight = rec.potted.some((p) => p.id === EIGHT) || rec.off.includes(EIGHT);
    return rec;
  }

  *plan(sim, frame) {
    this.late = false;
    const balls = this.work ?? (this.work = sim.balls.map((b) => Object.create(Object.getPrototypeOf(b))));
    for (let i = 0; i < balls.length; i++) balls[i].id = i, balls[i].copy(sim.balls[i]);
    if (frame.phase === PHASE8.BREAK) return this._break(balls);
    const mine = frame.groups[frame.player];
    const theirs = frame.groups[1 - frame.player];
    const on = frame.ballsOn();
    const head = frame.inHand === HAND.HEAD ? balls.filter((b) => b.id && b.onTable && b.x <= TABLE.baulkX).map((b) => b.id) : null;
    const state = { on, mine, theirs, head };

    /* where to put the white, if it may be put anywhere */
    let places = [null];
    if (frame.inHand) {
      places = this._places(balls, on, frame.inHand, head);
      yield;
    }
    let best = null;
    for (const place of places) {
      if (place) balls[0].place(place.x, place.y);
      const s = yield* this._pots(balls, state, place);
      if (s && (!best || s.value > best.value)) best = s;
      if (this.late && best) break;
      if (best && place && best.value > 2.2) break;
    }
    const { floor } = this.level;
    if (best && (best.prob > floor || frame.inHand)) return this._ready(best);
    if (places[0]) balls[0].place(places[0].x, places[0].y);
    const safe = yield* this._safety(balls, state, places[0]);
    if (best && (!safe || best.value > safe.value)) return this._ready(best);
    if (safe) return this._ready(safe);
    // Nothing legal found at all: at the nearest ball, and hope.
    const c = balls[0];
    const t = on.map((id) => balls[id]).sort((a, b) => Math.hypot(a.x - c.x, a.y - c.y) - Math.hypot(b.x - c.x, b.y - c.y))[0];
    const angle = Math.atan2(t.y - c.y, t.x - c.x);
    return this._ready({ angle, power: speedToPower(1.9), ...resolveCue(balls, angle, 0, 0), call: { safe: true }, place: places[0], kind: "hopeful" });
  }

  _ready(shot) {
    return { ...this.execute(shot, shot.place ?? null), call: shot.call };
  }

  /** From beside the head string, full into the first ball. */
  _break(balls) {
    const L = this.level;
    const s = this.rng() < 0.5 ? -1 : 1;
    const place = { x: TABLE.baulkX - 0.03, y: s * (0.14 + 0.16 * this.rng()) };
    balls[0].place(place.x, place.y);
    const angle = Math.atan2(-place.y, SPOTS.foot.x - place.x);
    return this._ready({ angle, power: L.break * (0.96 + 0.04 * this.rng()), ...resolveCue(balls, angle, 0, -0.06), call: null, place, kind: "break" });
  }

  /** The pots there are, played out: which leaves the white best? */
  *_pots(balls, state, place) {
    const L = this.level;
    const { on, mine, theirs, head } = state;
    const c = balls[0];
    const targets = head ? on.filter((id) => !head.includes(id)) : on;
    const pots = this.listPots(balls, targets, c.x, c.y)
      .map((p) => ({ ...p, sort: p.prob * (1 + 0.1 * this._loose(balls, p.id)) }))
      .sort((a, b) => b.sort - a.sort)
      .slice(0, L.targets);
    const list = [];
    for (const pot of pots) {
      const line = this.pocketLine(balls, pot);
      yield;
      if (!line) continue;
      const base = within(((line.half / pot.dp) * D * pot.cos) / Math.max(pot.dc, 0.08), L.sigma);
      if (base < 0.08) continue;
      let tried = 0;
      for (let k = 0; tried < L.shapes && k < HEIGHTS.length * PACE.pot.length; k++) {
        const power = PACE.pot[k % PACE.pot.length];
        const height = HEIGHTS[(k + Math.floor(k / PACE.pot.length)) % HEIGHTS.length];
        const side = L.shapes > 15 && k % 3 === 2 ? (this.rng() < 0.5 ? -0.25 : 0.25) : 0;
        const vOb = powerToSpeed(power) * 1.35 * 0.97 * pot.cos * 0.72;
        if (vOb * vOb < 2 * this.sim.muRoll * 9.81 * (pot.dp + 0.1) + 0.03) continue;
        tried++;
        const tip = clampTip(side, height);
        const shot = this.solveAim(balls, pot, line.out, power, tip.side, tip.height);
        if (!shot) continue;
        const rec = this._try(balls, shot, on, head);
        yield;
        if (!rec.clean || !rec.potted.some((p) => p.id === pot.id && p.pocket === pot.pocket.id)) continue;
        if (rec.eight && pot.id !== EIGHT) continue;
        const prob = base * (1 - Math.max(0, power - PACE.hard) * 0.35);
        const call = { ball: pot.id, pocket: pot.pocket.id };
        const own = { ...shot, prob, call, place, target: pot.id, kind: "pot" };
        if (pot.id === EIGHT) {
          list.push({ ...own, value: 6 * prob - 1.2 * (1 - prob) });
          continue;
        }
        const group = mine ?? (isSolid(pot.id) ? "solid" : "stripe");
        const after = this.sim.balls;
        const next = this.goal(after, group);
        const look = this.chance(after, next, (p) => (p.cos > 0.996 ? 0.94 : p.cos < 0.6 ? 0.88 : 1));
        // On an open table, the easier group is worth more.
        const ease = mine ? 0 : 0.06 * (this._open(after, group) - this._open(after, group === "solid" ? "stripe" : "solid"));
        list.push({ ...own, look, value: prob * (1 + 2 * look + 0.9 / (1 + next.length)) + ease - (1 - prob) * 0.8 });
      }
      if (this.late) break;
    }
    list.sort((a, b) => b.value - a.value);
    let best = null;
    // What a slight miss would leave the other player.
    for (const s of list.slice(0, 3)) {
      let risk = 0;
      for (const e of [-1, 1]) {
        const rec = this._try(balls, { ...s, angle: s.angle + e * Math.max(2.2 * L.sigma, 0.0015) }, on, head);
        yield;
        if (rec.potted.some((p) => p.id === s.target && p.pocket === s.call.pocket)) continue;
        risk += rec.clean ? this.chance(this.sim.balls, this.goal(this.sim.balls, theirs)) : 1.1;
      }
      s.value -= (1 - s.prob) * risk * 0.7;
      if (!best || s.value > best.value) best = s;
    }
    return best;
  }

  /** How many balls of a group are easily seen to a pocket: 0..7. */
  _open(balls, group) {
    return this.kind(balls, group === "solid").reduce((n, id) => n + this._loose(balls, id), 0);
  }
  /** Is a ball free of the others? 0 tied up .. 1 on its own. */
  _loose(balls, id) {
    const t = balls[id];
    let near = 1;
    for (const b of balls) if (b.id && b.id !== id && b.onTable) near = Math.min(near, Math.hypot(b.x - t.x, b.y - t.y) - D);
    return Math.max(0, Math.min(1, near / 0.09));
  }

  /** Good places for the white, best first. */
  _places(balls, on, hand, head) {
    const list = [];
    const inside = hand === HAND.HEAD ? clampToHead : clampToBed;
    const add = (x, y) => {
      const p = inside(x, y);
      if (Math.hypot(p.x - x, p.y - y) > 0.02 || occupied(balls, p.x, p.y, 0)) return;
      let v = 0;
      for (const q of this.listPots(balls, head ? on.filter((id) => !head.includes(id)) : on, p.x, p.y)) v = Math.max(v, q.prob * (1 + 0.15 * this._loose(balls, q.id)) * (q.cos > 0.995 ? 0.95 : 1));
      list.push({ ...p, v });
    };
    if (hand === HAND.HEAD) {
      for (const x of [TABLE.baulkX - 0.02, TABLE.baulkX - 0.22, TABLE.baulkX - 0.42]) for (let y = -0.5; y <= 0.51; y += 0.125) add(x, y);
    } else {
      // Behind each ball, as seen from each pocket.
      const cue = { ...balls[0] };
      balls[0].state = 9;
      for (const id of on) {
        const t = balls[id];
        for (const p of this.lines(balls, id)) {
          for (const a of [0.2, -0.2, 0.45, -0.45, 0.02]) for (const d of [0.32, 0.6]) add(t.x - Math.cos(p + a) * (D + d), t.y - Math.sin(p + a) * (D + d));
        }
      }
      Object.assign(balls[0], cue);
    }
    list.sort((a, b) => b.v - a.v);
    const best = [];
    for (const p of list) {
      if (best.length >= 2 + Math.round(this.level.targets / 2)) break;
      if (best.every((q) => Math.hypot(p.x - q.x, p.y - q.y) > 0.15)) best.push(p);
    }
    if (best.length) return best;
    // Every place is as bad: somewhere free will do.
    for (let k = 0; k < 200; k++) {
      const p = inside((this.rng() * 2 - 1) * TABLE.HL, (this.rng() * 2 - 1) * TABLE.HW);
      if (!occupied(balls, p.x, p.y, 0)) return [p];
    }
    return [inside(TABLE.baulkX - 0.05, 0)];
  }
  /** Directions from a ball to the pockets it can go to. */
  lines(balls, id) {
    const t = balls[id];
    const seen = new Set();
    // From everywhere round it, so that no pocket is missed.
    for (let a = 0; a < 6.28; a += 0.52) for (const p of this.listPots(balls, [id], t.x - Math.cos(a) * 0.3, t.y - Math.sin(a) * 0.3)) seen.add(p.out);
    return [...seen];
  }

  /** A legal shot that leaves nothing: round the ball on, or off the cushions. */
  *_safety(balls, state, place) {
    const L = this.level;
    const { on, theirs, head } = state;
    const c = balls[0];
    const tries = [];
    for (const id of on) {
      const t = balls[id];
      const d = Math.hypot(t.x - c.x, t.y - c.y);
      if (d < D * 1.001) continue;
      const a = Math.atan2(t.y - c.y, t.x - c.x);
      const wide = Math.asin(Math.min(1, D / d));
      for (const k of [0.25, -0.25, 0.6, -0.6, 0.88, -0.88, 0]) tries.push(a + wide * k);
    }
    for (let k = 0; k < L.safeties; k++) tries.push(this.rng() * 6.2832);
    let best = null;
    let n = 0;
    for (const angle of tries) {
      if (this.late && best && n > 12) break;
      const power = PACE.safety[Math.floor(this.rng() * PACE.safety.length)];
      const tip = clampTip(0, [0, -0.25, 0.25][Math.floor(this.rng() * 3)]);
      const shot = { angle, power, ...resolveCue(balls, angle, tip.side, tip.height) };
      const rec = this._try(balls, shot, on, head);
      n++;
      yield;
      if (!rec.clean || rec.eight) continue;
      const after = this.sim.balls;
      let value = -this.chance(after, this.goal(after, theirs));
      // It should still be legal if it is not hit perfectly.
      const off = this._try(balls, { ...shot, angle: angle + (this.rng() < 0.5 ? -1 : 1) * Math.max(2 * L.sigma, 0.002) }, on, head);
      yield;
      if (!off.clean) value -= 0.7;
      if (!best || value > best.value) best = { ...shot, value, prob: 1, call: { safe: true }, place, kind: "safety" };
      if (best.value > -0.03) break;
    }
    return best;
  }

  /** After a break that did not go by the book. */
  chooseAfterFoul(sim, frame, r) {
    const balls = sim.balls;
    const list = this.goal(balls, null);
    const at = (x, y) => this.listPots(balls, list, x, y).reduce((m, p) => Math.max(m, p.prob), 0);
    const here = balls[0].onTable ? at(balls[0].x, balls[0].y) : 0;
    const back = Math.max(...[-0.4, -0.2, 0, 0.2, 0.4].map((y) => at(TABLE.baulkX - 0.03, y)));
    const [play, hand] = [r.choices.find((c) => c === "play" || c === "spot"), r.choices.find((c) => c === "head" || c === "spotHead")];
    if (hand && back > 0.35 && back >= here) return hand;
    if (play && here > 0.35) return play;
    if (r.choices.includes("rerackOwn")) return "rerackOwn";
    return hand ?? play ?? r.choices[0];
  }
  wantsToConcede() {
    return false;
  }
}
export { spotBall };
