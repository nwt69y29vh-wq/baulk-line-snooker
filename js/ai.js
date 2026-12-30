/**
 * ai.js: the computer opponent.
 *
 * It plays through the same cue and the same physics as a person. It lists
 * pots from the geometry of the table, corrects each aim for throw and squirt
 * by simulating the contact, plays the promising ones forward on a copy of the
 * table to see where the cue ball finishes, and compares the best pot with the
 * best safety. Then a human-sized error is added to the cue action: the levels
 * differ in cueing accuracy and in how much they consider.
 *
 * League and Pro also ask what a player asks: what do I leave if I miss, is
 * the next ball on, could I lay a snooker instead? Everything is counted in
 * points, as far as they can be expected from the chance that somebody has.
 *
 * plan() is a generator. It yields between simulations so the caller can
 * spread the thinking over several frames without dropping any.
 */
import { POOL } from "./which.js";
import { BALL, TABLE, COLOURS, BLACK, isRed, valueOf, powerToSpeed, speedToPower, strokeSpeed } from "./config.js";
import { Sim, POTTED, BED, FALLING } from "./physics/engine.js";
import { POCKETS, clampToD } from "./physics/geometry.js";
import { resolveCue, clampTip } from "./physics/cue.js";
import { occupied, respot, touchingBalls } from "./physics/rack.js";
import { PHASE, pathClear, isSnookered, readShot } from "./rules.js";

const { R } = BALL;
const D = 2 * R;
const RAD = Math.PI / 180;

export const LEVELS = {
  club: { label: "Club", sigma: 0.24 * RAD, power: 0.07, tip: 0.05, targets: 3, shapes: 6, safeties: 30, nerve: 0.42 },
  league: { label: "League", sigma: 0.1 * RAD, power: 0.045, tip: 0.03, targets: 4, shapes: 12, safeties: 80, nerve: 0.5, craft: 0.5, floor: 0.4 },
  pro: { label: "Pro", sigma: 0.034 * RAD, power: 0.022, tip: 0.015, targets: 7, shapes: 24, safeties: 170, nerve: 0.55, craft: 1, floor: 0.64 },
};

/** The strokes it considers, by the speed of the cue in m/s. */
const PACE = {
  pot: [1.2, 1.85, 0.8, 2.7, 1.5, 3.6, 2.25].map(speedToPower),
  safety: [0.64, 1.05, 1.55, 2.1, 2.85].map(speedToPower),
  escape: [1.5, 2.55].map(speedToPower),
  hopeful: speedToPower(1.65),
  away: speedToPower(0.9), // playing away from a touching ball
  hard: speedToPower(2.7), // beyond this the pocket jaws start to matter
};

export const gauss = (rng) => Math.sqrt(-2 * Math.log(1 - rng())) * Math.cos(2 * Math.PI * rng());

/** Points to expect from a chance `q` (0..1: the best pot there is) with that
 *  many reds up. Long breaks come from good chances only. */
const harvest = (q, reds) => (5 + 2.5 * reds) * q * q * Math.sqrt(q);

/** P(|error| < tol) for a normal error of standard deviation sigma. */
export function within(tol, sigma) {
  if (tol <= 0) return 0;
  const x = tol / (sigma * Math.SQRT2);
  // Abramowitz and Stegun 7.1.26
  const t = 1 / (1 + 0.3275911 * x);
  const y =
    1 -
    ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) *
      t *
      Math.exp(-x * x);
  return y;
}

const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

/** Half-width (m) of the line into a pocket, from the angle of approach. */
function pocketTolerance(p, ux, uy) {
  const c = ux * p.ox + uy * p.oy;
  if (c <= 0.3) return 0;
  const a = Math.acos(Math.min(1, c));
  if (POOL) return p.type === "middle" ? Math.max(0, 0.039 * Math.cos(a * 1.42)) : Math.max(0, 0.034 - 0.026 * a);
  if (p.type === "middle") return Math.max(0, 0.036 * Math.cos(a * 1.28));
  return Math.max(0, 0.031 - 0.02 * a);
}

export class AI {
  constructor(level = "league", rng = Math.random) {
    this.setLevel(level);
    this.rng = rng;
    this.sim = new Sim();
    this.solo = new Sim({ record: false });
    this.next = new Sim({ record: false });
  }

  setLevel(level) {
    this.level = LEVELS[level] ?? LEVELS.league;
  }

  /* -------------------------------------------------------- estimates */

  /** Every geometrically possible pot from (cx, cy), with an estimate of P. */
  listPots(balls, targets, cx, cy, sigma = this.level.sigma) {
    const pots = [];
    const ids = balls.filter((b) => b.id && b.onTable).map((b) => b.id);
    for (const id of targets) {
      const t = balls[id];
      if (!t.onTable) continue;
      const others = ids.filter((i) => i !== id);
      for (const p of POCKETS) {
        let ux = p.tx - t.x;
        let uy = p.ty - t.y;
        const dp = Math.hypot(ux, uy);
        ux /= dp;
        uy /= dp;
        const tol = pocketTolerance(p, ux, uy);
        if (tol <= 0.002) continue;
        const gx = t.x - D * ux;
        const gy = t.y - D * uy;
        if (Math.abs(gx) > TABLE.HL - R * 0.9 || Math.abs(gy) > TABLE.HW - R * 0.9) continue;
        let vx = gx - cx;
        let vy = gy - cy;
        const dc = Math.hypot(vx, vy);
        if (dc < 1e-6) continue;
        vx /= dc;
        vy /= dc;
        const cos = vx * ux + vy * uy;
        if (cos < 0.17) continue; // thinner than about 80 degrees
        if (!pathClear(balls, t.x, t.y, ux, uy, dp - 0.01, others)) continue;
        if (!pathClear(balls, cx, cy, vx, vy, dc, others)) continue;
        const aimTol = ((tol / dp) * D * cos) / Math.max(dc, 0.08);
        const prob = within(aimTol, sigma) * 0.985;
        if (prob < 0.02) continue;
        pots.push({ id, pocket: p, angle: Math.atan2(vy, vx), out: Math.atan2(uy, ux), prob, cos, dc, dp });
      }
    }
    return pots.sort((a, b) => b.prob - a.prob);
  }

  /**
   * How good a position is for whoever plays from it, 0..1: the best pot, and a
   * little for having others. Harder with the white against a cushion.
   */
  chance(balls, on, worth = null) {
    if (!on.length) return 0;
    const c = balls[0];
    const sigma = Math.max(this.level.sigma, 0.05 * RAD);
    let [a, b] = [0, 0];
    for (const p of this.listPots(balls, on, c.x, c.y, sigma)) {
      // Where the cue has to lie: over a cushion the tip cannot get low.
      const bx = Math.abs(c.x - Math.cos(p.angle) * 0.1) - TABLE.HL;
      const by = Math.abs(c.y - Math.sin(p.angle) * 0.1) - TABLE.HW;
      const v = p.prob * (Math.max(bx, by) > 0 ? 0.8 : 1) * (worth ? worth(p) : 1);
      if (v > a) (b = a), (a = v);
      else if (v > b) b = v;
    }
    return Math.min(1, a * (1 - 0.12 * (1 - Math.min(1, b / (a || 1)))));
  }

  /** Best chance waiting for whoever plays next from this position. */
  outlook(balls, on, worth, inHand = false) {
    if (!on.length) return 0;
    const spots = inHand
      ? [-0.2, -0.1, 0.03, 0.1, 0.2].map((y) => clampToD(TABLE.baulkX - 0.02, y))
      : [balls[0]];
    let best = 0;
    for (const s of spots) {
      for (const p of this.listPots(balls, on, s.x, s.y, Math.max(this.level.sigma, 0.05 * RAD))) {
        best = Math.max(best, p.prob * worth(p.id));
      }
    }
    return best;
  }

  /**
   * Find the exact centre of the line into the pocket for this object ball by
   * rolling it alone: jaws are curved, so the centre depends on the approach.
   */
  pocketLine(balls, pot) {
    const t = balls[pot.id];
    const s = this.solo;
    const v = 1.6;
    let lo = null;
    let hi = null;
    for (let off = -0.045; off <= 0.0451; off += 0.005) {
      const a = pot.out + off / pot.dp;
      const b = s.balls[1];
      b.place(t.x, t.y);
      b.vx = v * Math.cos(a);
      b.vy = v * Math.sin(a);
      b.wx = -b.vy / R;
      b.wy = b.vx / R;
      b.state = BED;
      for (let i = 0; i < 1500 && b.state >= BED && b.state < FALLING; i++) {
        s.step();
        // Coming back off a jaw means it did not go.
        if (b.vx * pot.pocket.ox + b.vy * pot.pocket.oy < -0.05) break;
      }
      const ok = b.state === FALLING || b.state === POTTED;
      b.state = POTTED;
      if (ok) {
        if (lo === null) lo = off;
        hi = off;
      } else if (lo !== null && off > 0) break;
    }
    if (lo === null) return null;
    return { out: pot.out + (lo + hi) / 2 / pot.dp, half: (hi - lo) / 2 + 0.002 };
  }

  /** Aim so that the object ball actually leaves along `out`. */
  solveAim(balls, pot, out, power, side, height) {
    const s = this.solo;
    const c = balls[0];
    const t = balls[pot.id];
    // Ghost ball for the refined line.
    const gx = t.x - D * Math.cos(out);
    const gy = t.y - D * Math.sin(out);
    let angle = Math.atan2(gy - c.y, gx - c.x);
    const gain = (D * pot.cos) / Math.max(pot.dc, 0.05);
    let cue = null;
    for (let i = 0; i < 4; i++) {
      cue = resolveCue(balls, angle, side, height);
      s.balls[0].place(c.x, c.y);
      s.balls[1].place(t.x, t.y);
      s.strike(angle, strokeSpeed(power, cue.height), cue.side, cue.height, cue.elev);
      for (let n = 0; n < 1500 && !s.cueContact && s.balls[0].state >= BED; n++) s.step();
      const o = s.balls[1];
      const hit = s.cueContact;
      const err = hit ? wrap(Math.atan2(o.vy, o.vx) - out) : 0;
      s.balls[0].state = s.balls[1].state = POTTED;
      if (!hit) return null;
      if (Math.abs(err) < 2e-4) break;
      angle += Math.max(-0.05, Math.min(0.05, err * gain));
    }
    return { angle, power, ...cue };
  }

  /* ------------------------------------------------- playing it out */

  /** Play a stroke on a copy of the table and report what happened. */
  tryShot(balls, shot, legal) {
    const s = this.sim;
    for (let i = 0; i < balls.length; i++) s.balls[i].copy(balls[i]);
    s.time = 0;
    s.events.length = 0;
    const touching = touchingBalls(s.balls);
    s.strike(shot.angle, strokeSpeed(shot.power, shot.height), shot.side, shot.height, shot.elev);
    s.run(30);
    const ca = Math.cos(shot.angle);
    const sa = Math.sin(shot.angle);
    const rec = readShot(s.events, {
      touching,
      awayFrom: (id) => (balls[id].x - balls[0].x) * ca + (balls[id].y - balls[0].y) * sa <= 0,
      onIds: legal,
      jumped: s.jumped,
    });
    const firstOk = rec.touchingOn || (rec.firstHits.length > 0 && rec.firstHits.every((i) => legal.includes(i)));
    rec.clean =
      firstOk && !rec.jumped && rec.pushed === null && !rec.off.length && !rec.potted.includes(0);
    return rec;
  }

  /** Copy the finished simulation and respot colours, as the referee would. */
  settle(rec, keepDown = []) {
    const n = this.next;
    for (let i = 0; i < n.balls.length; i++) n.balls[i].copy(this.sim.balls[i]);
    const back = [...rec.potted, ...rec.off].filter((id) => id >= COLOURS[0] && !keepDown.includes(id));
    respot(n.balls, back);
    return n.balls;
  }

  /* ---------------------------------------------------------- plan */

  /**
   * Decide a stroke. Returns { angle, power, side, height, elev, nominate,
   * place, kind } with execution error already included.
   */
  *plan(sim, frame) {
    const L = this.level;
    const balls = this.work ?? (this.work = new Sim({ record: false }).balls);
    for (let i = 0; i < balls.length; i++) balls[i].copy(sim.balls[i]);

    let place = null;
    if (frame.inHand) {
      if (this.isBreakOff(balls, frame)) return this.breakOff(balls);
      place = this.choosePlacing(balls, frame);
      balls[0].place(place.x, place.y);
    }

    const phase = frame.phase;
    const redsLeft = frame.redsLeft;
    const free = frame.freeBall;
    const on = frame.ballsOn();
    const targets = frame.mustNominate ? [...new Set([...frame.nominations(), ...on])] : on;
    const nextOrder = frame.nextColour;
    const points = (id) =>
      phase === PHASE.COLOUR ? valueOf(id) : phase === PHASE.ORDER ? valueOf(nextOrder) : 1;
    const behind = frame.scores[1 - frame.player] - frame.scores[frame.player];
    if (L.craft) return this.execute(yield* this.weigh(sim, frame, balls, targets, on), place);

    /* ---- pots ---- */
    let pots = this.listPots(balls, targets, balls[0].x, balls[0].y);
    pots.sort((a, b) => b.prob * (1 + 0.06 * points(b.id)) - a.prob * (1 + 0.06 * points(a.id)));
    pots = pots.slice(0, L.targets);
    let best = null;
    const heights = [0, -0.32, 0.36, -0.48, 0.18, -0.16];
    const powers = PACE.pot;
    for (const pot of pots) {
      const line = this.pocketLine(balls, pot);
      yield;
      if (!line) continue;
      const tol = ((line.half / pot.dp) * D * pot.cos) / Math.max(pot.dc, 0.08);
      const base = within(tol, L.sigma);
      let tried = 0;
      for (let k = 0; tried < L.shapes && k < heights.length * powers.length; k++) {
        const power = powers[k % powers.length];
        const height = heights[(k + Math.floor(k / powers.length)) % heights.length];
        const side = L.shapes > 15 && k % 3 === 2 ? (this.rng() < 0.5 ? -0.25 : 0.25) : 0;
        // Enough pace for the object ball to arrive.
        const vOb = powerToSpeed(power) * 1.4 * 0.97 * pot.cos * 0.72;
        if (vOb * vOb < 2 * sim.muRoll * 9.81 * (pot.dp + 0.12) + 0.03) continue;
        tried++;
        const tip = clampTip(side, height);
        const shot = this.solveAim(balls, pot, line.out, power, tip.side, tip.height);
        if (!shot) continue;
        const legal = frame.mustNominate && !on.includes(pot.id) ? [pot.id] : phase === PHASE.COLOUR ? [pot.id] : on;
        const rec = this.tryShot(balls, shot, legal);
        yield;
        if (!rec.clean || !rec.potted.includes(pot.id)) continue;
        if (rec.potted.some((id) => id !== pot.id && !(phase === PHASE.RED && isRed(id)))) continue;
        const gain = points(pot.id);
        const down = phase === PHASE.ORDER && pot.id === nextOrder ? [pot.id] : [];
        const after = this.settle(rec, down);
        const next = this.nextOn(after, phase, pot.id, nextOrder, free);
        const worth = (id) => (phase === PHASE.RED ? 0.5 + valueOf(id) * 0.09 : 1);
        const look = next.length ? this.outlook(after, next, worth) : 1.2;
        // Hitting hard costs a little accuracy through the pocket jaws.
        const prob = base * (1 - Math.max(0, power - PACE.hard) * 0.35);
        const value = prob * (gain + 14 * look) - (1 - prob) * (4 + redsLeft * 0.25);
        if (!best || value > best.value) {
          best = { ...shot, value, prob, nominate: pot.id, kind: "pot", target: pot.id };
        }
      }
    }

    const lastChance = behind > 0 && phase === PHASE.ORDER;
    if (best && (best.prob > L.nerve || (lastChance && best.prob > 0.3) || best.value > 5)) {
      return this.execute(best, place);
    }

    /* ---- safety, or an escape when snookered ---- */
    const safe = yield* this.findSafety(balls, frame, targets, on);
    if (best && (!safe || best.value > safe.value - 1)) return this.execute(best, place);
    if (safe) return this.execute(safe, place);
    if (best) return this.execute(best, place);

    // Nothing legal found: hit toward the ball on and hope for a cushion.
    const t = balls[on[0]];
    const angle = Math.atan2(t.y - balls[0].y, t.x - balls[0].x);
    return this.execute(
      { angle, power: PACE.hopeful, ...resolveCue(balls, angle, 0, 0), nominate: on[0], kind: "hopeful" },
      place
    );
  }

  /**
   * The same decision as a match player makes it. Every pot worth a look is
   * played out, the best of them also when it misses; then the safeties; then
   * whichever is worth most, in points.
   */
  *weigh(sim, frame, balls, targets, on) {
    const L = this.level;
    this.late = false; // set from outside when it is taking too long
    const { phase, redsLeft: reds, nextColour: nextOrder } = frame;
    const points = (id) => (phase === PHASE.COLOUR ? valueOf(id) : phase === PHASE.ORDER ? valueOf(nextOrder) : 1);
    const behind = frame.scores[1 - frame.player] - frame.scores[frame.player];
    const left = frame.remaining;
    // Not enough left on the table: only penalties can win it now.
    const chasing = behind > left;
    const oppOn = (after) => {
      const r = after.filter((b) => isRed(b.id) && b.onTable).map((b) => b.id);
      return r.length ? r : [COLOURS.find((k) => after[k].onTable) ?? BLACK];
    };
    const legalFor = (id) => ((frame.mustNominate && !on.includes(id)) || phase === PHASE.COLOUR ? [id] : on);

    /* ---- the pots, and where they leave the white ---- */
    const easy = (p) => p.prob * (1 + 0.06 * points(p.id));
    const pots = this.listPots(balls, targets, balls[0].x, balls[0].y).sort((a, b) => easy(b) - easy(a)).slice(0, L.targets);
    const list = [];
    const heights = [0, -0.32, 0.36, -0.48, 0.18, -0.16];
    for (const pot of pots) {
      const line = this.pocketLine(balls, pot);
      yield;
      if (!line) continue;
      const base = within(((line.half / pot.dp) * D * pot.cos) / Math.max(pot.dc, 0.08), L.sigma);
      if (base < 0.12) continue;
      const legal = legalFor(pot.id);
      const gain = points(pot.id);
      const down = phase === PHASE.ORDER && pot.id === nextOrder ? [pot.id] : [];
      let tried = 0;
      for (let k = 0; tried < L.shapes && k < heights.length * PACE.pot.length; k++) {
        const power = PACE.pot[k % PACE.pot.length];
        const height = heights[(k + Math.floor(k / PACE.pot.length)) % heights.length];
        const side = L.shapes > 15 && k % 3 === 2 ? (this.rng() < 0.5 ? -0.25 : 0.25) : 0;
        const vOb = powerToSpeed(power) * 1.4 * 0.97 * pot.cos * 0.72;
        if (vOb * vOb < 2 * sim.muRoll * 9.81 * (pot.dp + 0.12) + 0.03) continue;
        tried++;
        const tip = clampTip(side, height);
        const shot = this.solveAim(balls, pot, line.out, power, tip.side, tip.height);
        if (!shot) continue;
        const rec = this.tryShot(balls, shot, legal);
        yield;
        if (!rec.clean || !rec.potted.includes(pot.id)) continue;
        if (rec.potted.some((id) => id !== pot.id && !(phase === PHASE.RED && isRed(id)))) continue;
        const after = this.settle(rec, down);
        const look = this.prospect(after, phase, pot.id, nextOrder);
        const prob = base * (1 - Math.max(0, power - PACE.hard) * 0.35) * (Math.hypot(side, height) > 0.4 ? 0.985 : 1);
        const redsThen = after.reduce((n, b) => n + (isRed(b.id) && b.onTable ? 1 : 0), 0);
        list.push({ ...shot, pot, tol: base, prob, look, gain, redsThen, legal, nominate: pot.id, target: pot.id, kind: "pot", value: prob * (gain + harvest(look, redsThen)) });
      }
    }
    // A closer look at the best: how it comes out with a real cue action, and
    // what the other player finds after a miss.
    list.sort((a, b) => b.value - a.value);
    let best = null;
    for (const s of list.slice(0, 3 + Math.round(4 * L.craft))) {
      const swing = Math.max(2.2 * L.sigma, 0.0012);
      let [risk, n] = [0, 0];
      for (const e of [-1, 1]) {
        const rec = this.tryShot(balls, { ...s, angle: s.angle + e * swing }, s.legal);
        yield;
        if (rec.potted.includes(s.target)) {
          // Still in: count where that leaves it, with the rest of the shape.
          const after = this.settle(rec, []);
          s.look = s.look * 0.75 + 0.25 * this.prospect(after, phase, s.target, nextOrder);
          continue;
        }
        const after = this.settle(rec);
        risk += rec.clean ? harvest(this.chance(after, oppOn(after)), reds) : 5 + harvest(0.6, reds);
        n++;
      }
      s.risk = n ? risk / n : harvest(0.65, reds);
      s.value = s.prob * (s.gain + harvest(s.look, s.redsThen)) - (1 - s.prob) * (s.risk + 1.5);
      if (chasing && reds <= 1) s.value *= 0.3; // the balls are needed for the snookers
      if (!best || s.value > best.value) best = s;
    }
    if (best) best.why = `next ${best.look.toFixed(2)} risk ${best.risk.toFixed(0)}`;
    // Nothing to think about.
    if (best && best.prob > 0.9 && !(chasing && reds <= 1)) return best;

    /* ---- or keep it safe ---- */
    const safe = yield* this.findSafety(balls, frame, targets, on);
    if (!best && !safe) {
      const t = balls[on[0]];
      const angle = Math.atan2(t.y - balls[0].y, t.x - balls[0].x);
      return { angle, power: PACE.hopeful, ...resolveCue(balls, angle, 0, 0), nominate: on[0], kind: "hopeful" };
    }
    if (!safe) return best;
    if (!best) return safe;
    // Low percentages are for when a miss costs nothing, or time is running out.
    const free = best.risk < harvest(0.35, reds) + 0.5;
    const must = behind > 0 && phase === PHASE.ORDER && best.prob > 0.3;
    if (best.prob < L.floor && !free && !must) return safe;
    if (best.prob < L.floor * 0.6 && !must) return safe;
    return best.value > safe.value + (must ? -4 : 0) ? best : safe;
  }

  /** How good the next shot of a break looks, after `id` has gone. */
  prospect(after, phase, id, nextOrder) {
    const next = this.nextOn(after, phase, id, nextOrder);
    if (!next.length) return 1;
    if (phase !== PHASE.RED) return this.chance(after, next, (p) => this.angle(p));
    // On a colour: its worth, and whether it leads back to the reds.
    const reds = after.filter((b) => isRed(b.id) && b.onTable);
    return this.chance(after, next, (p) => {
      const t = after[p.id];
      let near = 9;
      for (const r of reds) near = Math.min(near, Math.hypot(r.x - t.x, r.y - t.y));
      const way = reds.length ? 1 - 0.09 * Math.min(3, near) : 1;
      return (0.72 + 0.04 * valueOf(p.id)) * way * this.angle(p);
    });
  }
  /** Straight pots hold the white; a little angle takes it somewhere. */
  angle(p) {
    return p.cos > 0.996 ? 0.93 : p.cos < 0.6 ? 0.9 : 1;
  }

  /** Balls on after potting `id` legally. */
  nextOn(balls, phase, id, nextOrder) {
    if (phase === PHASE.RED) return COLOURS.filter((c) => balls[c].onTable);
    const reds = balls.filter((b) => isRed(b.id) && b.onTable).map((b) => b.id);
    if (phase === PHASE.COLOUR && reds.length) return reds;
    const c = COLOURS.find((k) => balls[k].onTable && !(phase === PHASE.ORDER && k === nextOrder && k === id));
    return c ? [c] : [];
  }

  *findSafety(balls, frame, targets, on) {
    const L = this.level;
    const c = balls[0];
    const cands = [];
    const touching = touchingBalls(balls).filter((id) => on.includes(id));
    const all = balls.filter((b) => b.id && b.onTable).map((b) => b.id);

    // Direct contacts of varying thickness on each visible ball.
    const near = [...targets].sort(
      (a, b) => Math.hypot(balls[a].x - c.x, balls[a].y - c.y) - Math.hypot(balls[b].x - c.x, balls[b].y - c.y)
    );
    for (const id of near.slice(0, 9)) {
      const t = balls[id];
      const dist = Math.hypot(t.x - c.x, t.y - c.y);
      const base = Math.atan2(t.y - c.y, t.x - c.x);
      for (const f of [-0.94, -0.85, -0.7, -0.45, 0, 0.45, 0.7, 0.85, 0.94]) {
        const angle = base + Math.asin(Math.min(1, (D * f) / Math.max(dist, D)));
        const reach = Math.max(0, dist * Math.cos(angle - base) - Math.sqrt(Math.max(0, D * D * (1 - f * f))));
        if (!pathClear(balls, c.x, c.y, Math.cos(angle), Math.sin(angle), reach, all.filter((i) => i !== id))) continue;
        for (const power of PACE.safety) cands.push({ id, angle, power });
      }
    }
    if (touching.length) {
      for (let k = 0; k < 24; k++) cands.push({ id: touching[0], angle: (k / 24) * 2 * Math.PI, power: PACE.away });
    }

    // Snookered: sweep the table for cushion escapes, stopping at first contact.
    if (cands.length < 6) {
      const s = this.solo;
      const need = frame.mustNominate ? targets : on;
      for (let k = 0; k < 300; k++) {
        const angle = (k / 300) * 2 * Math.PI;
        for (const power of PACE.escape) {
          for (let i = 0; i < balls.length; i++) s.balls[i].copy(balls[i]);
          const cue = resolveCue(balls, angle, 0, 0);
          s.record = true;
          s.events.length = 0;
          s.strike(angle, strokeSpeed(power, cue.height), cue.side, cue.height, cue.elev);
          for (let n = 0; n < 4000 && !s.cueContact && s.balls[0].state >= BED && s.balls[0].state < POTTED; n++) s.step();
          s.record = false;
          const e = s.events.find((v) => v.type === "ball");
          const hit = e ? (e.a === 0 ? e.b : e.a) : null;
          for (const b of s.balls) b.state = POTTED;
          if (hit && need.includes(hit)) cands.push({ id: hit, angle, power });
        }
        if (k % 6 === 5) yield;
        if (this.late && cands.length > 3) break;
      }
      for (const b of s.balls) b.state = POTTED;
    }

    if (L.craft) return yield* this.choose(balls, frame, on, cands);
    // Shuffle, then play out as many as this level considers.
    for (let i = cands.length - 1; i > 0; i--) {
      const j = Math.floor(this.rng() * (i + 1));
      [cands[i], cands[j]] = [cands[j], cands[i]];
    }
    let best = null;
    for (const cand of cands.slice(0, L.safeties)) {
      const tip = clampTip((this.rng() - 0.5) * 0.4, (this.rng() - 0.4) * 0.5);
      const cue = resolveCue(balls, cand.angle, tip.side, tip.height);
      const shot = { angle: cand.angle, power: cand.power, ...cue };
      const legal = frame.phase === PHASE.COLOUR || !on.includes(cand.id) ? [cand.id] : on;
      const rec = this.tryShot(balls, shot, legal);
      yield;
      if (!rec.clean) continue;
      const after = this.settle(rec);
      const reds = after.filter((b) => isRed(b.id) && b.onTable).map((b) => b.id);
      const oppOn = reds.length ? reds : [COLOURS.find((k) => after[k].onTable) ?? BLACK];
      const threat = this.outlook(after, oppOn, () => 1);
      const hidden = isSnookered(after, oppOn, false);
      const cue0 = after[0];
      const nearest = Math.min(...oppOn.map((i) => Math.hypot(after[i].x - cue0.x, after[i].y - cue0.y)));
      const value =
        2.5 -
        threat * 13 +
        (hidden ? 4 : 0) +
        Math.min(2.6, nearest) * 0.9 +
        (cue0.x < TABLE.baulkX ? 1 : 0) +
        rec.potted.length * 2;
      if (!best || value > best.value) best = { ...shot, value, nominate: cand.id, kind: "safety", target: cand.id };
    }
    return best;
  }

  /**
   * The best safety among candidates: play them all once, work on the most
   * promising (a touch thicker, thinner, softer, with side), then see which of
   * those still does its job with a real cue action. Worth, in points: what
   * the other player cannot do next, and a snooker for what it may bring.
   */
  *choose(balls, frame, on, cands) {
    const L = this.level;
    const reds = frame.redsLeft;
    const behind = frame.scores[1 - frame.player] - frame.scores[frame.player];
    const chasing = behind > frame.remaining;
    const left = harvest(0.75, reds);
    const judge = (shot) => {
      const legal = frame.phase === PHASE.COLOUR || !on.includes(shot.id) ? [shot.id] : on;
      const rec = this.tryShot(balls, shot, legal);
      if (!rec.clean) return -7 - left;
      const after = this.settle(rec);
      const lie = after[0];
      const theirs = after.filter((b) => isRed(b.id) && b.onTable).map((b) => b.id);
      const oppOn = theirs.length ? theirs : [COLOURS.find((k) => after[k].onTable) ?? BLACK];
      const threat = this.chance(after, oppOn);
      let v = -harvest(threat, reds);
      // How many of them can be reached at all, and from how far.
      const all = after.filter((b) => b.id && b.onTable).map((b) => b.id);
      let [seen, near] = [0, 9];
      for (const id of oppOn) {
        const t = after[id];
        const d = Math.hypot(t.x - lie.x, t.y - lie.y);
        if (!pathClear(after, lie.x, lie.y, (t.x - lie.x) / d, (t.y - lie.y) / d, Math.max(0, d - D), all.filter((i) => i !== id))) continue;
        seen++;
        near = Math.min(near, d);
      }
      if (isSnookered(after, oppOn, false)) v += 3.4 + 0.16 * left + (chasing ? 9 : 0);
      else if (!seen) v += 2 + (chasing ? 4 : 0);
      else v += Math.min(2.4, near) * 0.55 - Math.min(4, seen) * 0.12;
      // Tight on a cushion, best of all at the far end from the reds.
      const wall = Math.min(TABLE.HL - Math.abs(lie.x), TABLE.HW - Math.abs(lie.y)) - R;
      if (wall < 0.05) v += 0.9;
      if (reds && lie.x < TABLE.baulkX) v += 0.8;
      // A ball that drops on the way is luck, not a plan: a small bonus. What
      // matters is what is left when it does not.
      if (rec.potted.length) v = 1.5;
      return v;
    };
    const make = (c) => {
      const tip = clampTip(c.side, c.height);
      return { id: c.id, base: c.angle, angle: c.angle, power: c.power, ...resolveCue(balls, c.angle, tip.side, tip.height) };
    };
    for (let i = cands.length - 1; i > 0; i--) {
      const j = Math.floor(this.rng() * (i + 1));
      [cands[i], cands[j]] = [cands[j], cands[i]];
    }
    const field = [];
    for (const c of cands.slice(0, L.safeties)) {
      if (this.late && field.length > 20) break;
      const shot = make({ ...c, side: (this.rng() - 0.5) * 0.4, height: (this.rng() - 0.45) * 0.5 });
      shot.value = judge(shot);
      field.push(shot);
      yield;
    }
    field.sort((a, b) => b.value - a.value);
    // Work on the best few.
    const few = field.slice(0, 2 + Math.round(5 * L.craft));
    for (const shot of [...few]) {
      if (this.late) break;
      const d = Math.hypot(balls[shot.id].x - balls[0].x, balls[shot.id].y - balls[0].y);
      const touch = 0.0045 / Math.max(d, 0.15);
      for (const [a, p, s] of [[1, 1, 0], [-1, 1, 0], [0, 1.09, 0], [0, 0.92, 0], [0, 1, 0.22], [0, 1, -0.22]]) {
        const t = make({ id: shot.id, angle: shot.angle + a * touch, power: Math.min(1, shot.power * p), side: shot.side + s, height: shot.height });
        t.value = judge(t);
        few.push(t);
        yield;
      }
    }
    few.sort((a, b) => b.value - a.value);
    // It has to come off with an ordinary cue action, not only a perfect one.
    let best = null;
    const again = 2 + Math.round(3 * L.craft);
    for (const shot of few.slice(0, 2 + Math.round(4 * L.craft))) {
      let sum = shot.value;
      for (let i = 0; i < again; i++) {
        sum += judge({ ...shot, angle: shot.angle + gauss(this.rng) * L.sigma, power: Math.max(0.03, shot.power * (1 + gauss(this.rng) * L.power)) });
        yield;
      }
      const value = sum / (again + 1);
      if (!best || value > best.value) best = { ...shot, value, nominate: shot.id, kind: "safety", target: shot.id };
    }
    return best;
  }

  isBreakOff(balls, frame) {
    return frame.phase === PHASE.RED && frame.redsLeft === 15 && balls[15].x > 1 && frame.log.length === 0;
  }

  /** The standard break: thin off the end red, round the angles to baulk. */
  breakOff(balls) {
    const right = this.rng() < 0.7;
    const s = right ? 1 : -1;
    const place = { x: TABLE.baulkX, y: -s * BREAK.y };
    balls[0].place(place.x, place.y);
    // End ball of the back row on that side.
    const row = [11, 12, 13, 14, 15].map((i) => balls[i]);
    const t = row.reduce((a, b) => (s * b.y < s * a.y ? b : a));
    const base = Math.atan2(t.y - place.y, t.x - place.x);
    const dist = Math.hypot(t.y - place.y, t.x - place.x);
    const angle = base - s * Math.asin((D * BREAK.thin) / dist);
    const cue = resolveCue(balls, angle, s * BREAK.side, 0);
    return this.execute({ angle, power: BREAK.power, ...cue, nominate: null, kind: "break" }, place);
  }

  choosePlacing(balls, frame) {
    const targets = frame.mustNominate ? frame.nominations() : frame.ballsOn();
    let best = null;
    for (let i = 0; i < 60; i++) {
      const a = Math.PI / 2 + this.rng() * Math.PI;
      const r = TABLE.dRadius * Math.sqrt(this.rng());
      const x = TABLE.baulkX + r * Math.cos(a);
      const y = r * Math.sin(a);
      if (occupied(balls, x, y, 0)) continue;
      const pots = this.listPots(balls, targets, x, y);
      const v = (pots[0]?.prob ?? 0) + this.rng() * 0.02;
      if (!best || v > best.v) best = { x, y, v };
    }
    return best ?? clampToD(TABLE.baulkX - 0.1, 0);
  }

  /** Add human error and package the stroke. */
  execute(shot, place) {
    const L = this.level;
    const tip = clampTip(shot.side + gauss(this.rng) * L.tip, shot.height + gauss(this.rng) * L.tip);
    return {
      ...shot,
      place,
      angle: shot.angle + gauss(this.rng) * L.sigma,
      power: Math.max(0.03, Math.min(1, shot.power * (1 + gauss(this.rng) * L.power))),
      side: tip.side,
      height: shot.kind === "break" ? shot.height : tip.height,
      elev: shot.elev,
    };
  }

  /** What to do after the other player's foul. */
  chooseAfterFoul(sim, frame, result) {
    const targets = frame.freeBall ? frame.nominations().concat(frame.ballsOn()) : frame.ballsOn();
    const chance = this.outlook(sim.balls, targets, () => 1, frame.inHand);
    if (frame.freeBall || chance > 0.45) return "play";
    if (result.choices.includes("replace")) return "replace";
    if (chance < 0.12 && !frame.inHand && isSnookered(sim.balls, frame.ballsOn(), false)) return "again";
    return "play";
  }

  /** Concede when the frame is beyond realistic reach. */
  wantsToConcede(frame) {
    const behind = frame.scores[1 - frame.player] - frame.scores[frame.player];
    return frame.phase === PHASE.ORDER && behind - frame.remaining > 16;
  }
}

export const BREAK = { y: 0.16, thin: 0.66, side: 0.45, power: speedToPower(2.85) };
