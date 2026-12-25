/**
 * rules.js: the referee.
 *
 * Pure game logic with no rendering or input, following the WPBSA/WST Official
 * Rules of Snooker, Section 3. The game controller hands `judge()` a factual
 * record of each stroke and applies the ruling it gets back.
 *
 * Covered: ball values and order, nomination, free ball, fouls and penalty
 * values, touching ball, jump shot, foul and a miss (with replacement and the
 * three-miss rule), play again, re-spotting order, cue ball in hand,
 * re-spotted black and conceding.
 */
import { BALL, TABLE, YELLOW, BLACK, PINK, COLOURS, isRed, isColour, valueOf, nameOf } from "./config.js";
import { respot, occupied } from "./physics/rack.js";

const D = 2 * BALL.R;

export const PHASE = {
  RED: "red", // a red is on
  COLOUR: "colour", // any nominated colour is on
  ORDER: "order", // colours in ascending order
};

/* ---------------------------------------------------------- sight lines */

/**
 * Can the cue ball, travelling in a straight line from (x, y), strike both
 * extreme edges of ball `t` without touching any ball in `blockers`?
 */
function fullyVisible(balls, x, y, t, blockers) {
  const dx = t.x - x;
  const dy = t.y - y;
  const dist = Math.hypot(dx, dy);
  if (dist <= D + 1e-4) return true;
  const base = Math.atan2(dy, dx);
  const spread = Math.asin(D / dist);
  const reach = Math.sqrt(dist * dist - D * D);
  for (const side of [-1, 1]) {
    const a = base + side * spread;
    if (!pathClear(balls, x, y, Math.cos(a), Math.sin(a), reach, blockers)) return false;
  }
  return true;
}

export function pathClear(balls, x, y, ux, uy, reach, blockers) {
  for (const id of blockers) {
    const b = balls[id];
    if (!b.onTable) continue;
    const rx = b.x - x;
    const ry = b.y - y;
    const along = rx * ux + ry * uy;
    if (along <= 0) continue;
    const off = Math.abs(rx * uy - ry * ux);
    if (off >= D - 1e-6) continue;
    // Contact happens this far along the path.
    if (along - Math.sqrt(D * D - off * off) < reach - 1e-6) return false;
  }
  return true;
}

/** Snookered from this cue ball position on every ball in `on`? */
export function isSnookeredAt(balls, x, y, on, exclude = []) {
  const blockers = [];
  for (const b of balls) {
    if (b.id !== 0 && b.onTable && !on.includes(b.id) && !exclude.includes(b.id)) blockers.push(b.id);
  }
  return !on.some((id) => fullyVisible(balls, x, y, balls[id], blockers));
}

const D_POINTS = [];
for (let r = 0; r <= 6; r++) {
  for (let k = 0; k <= 12; k++) {
    const a = Math.PI / 2 + (k / 12) * Math.PI;
    D_POINTS.push({
      x: TABLE.baulkX + (r / 6) * TABLE.dRadius * Math.cos(a),
      y: (r / 6) * TABLE.dRadius * Math.sin(a),
    });
  }
}

/** Snookered, taking account of ball in hand (every point of the D counts). */
export function isSnookered(balls, on, inHand, exclude = []) {
  if (!on.length) return false;
  if (!inHand) return isSnookeredAt(balls, balls[0].x, balls[0].y, on, exclude);
  return D_POINTS.every(
    (p) => occupied(balls, p.x, p.y, 0) || isSnookeredAt(balls, p.x, p.y, on, exclude)
  );
}

/** Is a central, full-ball contact available on any ball on? */
function fullBallAvailable(balls, on) {
  const c = balls[0];
  return on.some((id) => {
    const t = balls[id];
    const dx = t.x - c.x;
    const dy = t.y - c.y;
    const dist = Math.hypot(dx, dy);
    const blockers = balls.filter((b) => b.id && b.id !== id && b.onTable && !on.includes(b.id)).map((b) => b.id);
    return pathClear(balls, c.x, c.y, dx / dist, dy / dist, dist - D, blockers);
  });
}

/* ---------------------------------------------------------------- frame */

export class Frame {
  /**
   * @param {object[]} balls   the simulation's balls (positions are read, and
   *                           colours re-spotted, through this array)
   * @param {number} breaker   0 or 1, who breaks off
   * @param {object} options   { missRule: boolean }
   */
  constructor(balls, breaker = 0, options = {}) {
    this.balls = balls;
    this.missRule = options.missRule ?? true;
    this.player = breaker;
    this.scores = [0, 0];
    this.phase = PHASE.RED;
    this.nominated = null; // colour or free ball the striker has declared
    this.freeBall = false;
    this.inHand = true;
    this.breakScore = 0;
    this.breakBalls = [];
    this.highBreak = [0, 0];
    this.respottedBlack = false;
    this.missCount = 0; // consecutive misses while a full ball was on view
    this.over = false;
    this.winner = null;
    this.before = null; // snapshot for "replace the balls"
    this.log = [];
  }

  /* --------------------------------------------------------- queries */

  get redsLeft() {
    let n = 0;
    for (let i = 1; i <= 15; i++) if (this.balls[i].onTable) n++;
    return n;
  }

  /** Lowest colour still up, used when colours are taken in order. */
  get nextColour() {
    return COLOURS.find((id) => this.balls[id].onTable) ?? null;
  }

  /** Balls the rules say are on, ignoring any free ball nomination. */
  ballsOn() {
    if (this.phase === PHASE.RED) return this.balls.filter((b) => isRed(b.id) && b.onTable).map((b) => b.id);
    if (this.phase === PHASE.COLOUR) return COLOURS.filter((id) => this.balls[id].onTable);
    const n = this.nextColour;
    return n ? [n] : [];
  }

  /** Does the striker have a choice to declare? */
  get mustNominate() {
    return this.phase === PHASE.COLOUR || this.freeBall;
  }

  /** Balls that may be nominated now. */
  nominations() {
    if (this.phase === PHASE.COLOUR) return this.ballsOn();
    if (this.freeBall) {
      return this.balls.filter((b) => b.id && b.onTable && !(this.phase === PHASE.RED && isRed(b.id))).map((b) => b.id);
    }
    return [];
  }

  nominate(id) {
    this.nominated = this.nominations().includes(id) ? id : null;
  }

  /** Balls the cue ball may legally strike first, given the nomination. */
  legalFirst() {
    if (this.phase === PHASE.COLOUR) return this.nominated ? [this.nominated] : this.ballsOn();
    if (this.freeBall && this.nominated && !this.ballsOn().includes(this.nominated)) return [this.nominated];
    return this.ballsOn();
  }

  get usingFreeBall() {
    return this.freeBall && this.phase !== PHASE.COLOUR && !!this.nominated && !this.ballsOn().includes(this.nominated);
  }

  /** Value of the ball on for the stroke about to be played. */
  get valueOn() {
    if (this.phase === PHASE.RED) return 1;
    if (this.phase === PHASE.COLOUR) return this.nominated ? valueOf(this.nominated) : 7;
    return valueOf(this.nextColour ?? BLACK);
  }

  /** Points still available to the striker. */
  get remaining() {
    if (this.over) return 0;
    if (this.phase === PHASE.ORDER) {
      return COLOURS.filter((id) => this.balls[id].onTable).reduce((s, id) => s + valueOf(id), 0);
    }
    return this.redsLeft * 8 + 27 + (this.phase === PHASE.COLOUR ? 7 : 0);
  }

  /** Short label for the ball-on indicator. */
  get onLabel() {
    if (this.usingFreeBall) return `Free ball: ${nameOf(this.nominated)}`;
    if (this.phase === PHASE.RED) return "Red";
    if (this.phase === PHASE.COLOUR) return this.nominated ? nameOf(this.nominated) : "Colour";
    return nameOf(this.nextColour ?? BLACK);
  }

  /* -------------------------------------------------------- strokes */

  /** Call immediately before the cue ball is struck. */
  beginStroke() {
    this.before = {
      state: this.save(),
      balls: this.balls.map((b) => ({ x: b.x, y: b.y, on: b.onTable })),
      snookered: isSnookered(this.balls, this.legalFirst(), false),
      fullBall: fullBallAvailable(this.balls, this.legalFirst()),
      needed: this._needsPenalties(),
    };
  }

  /** Does either player need penalty points to win? */
  _needsPenalties() {
    return Math.abs(this.scores[0] - this.scores[1]) > this.remaining;
  }

  /**
   * Judge a completed stroke.
   * @param {object} shot
   *   firstHits  ids struck first by the cue ball (two if simultaneous)
   *   potted     ids pocketed, cue ball included
   *   off        ids forced off the table
   *   jumped     cue ball jumped over a ball before contact
   *   touchingOn a ball on was touching the cue ball, and was played away from
   *   pushed     id of a touching ball that was played into, or null
   */
  judge(shot) {
    const balls = this.balls;
    const striker = this.player;
    const other = 1 - striker;
    const legal = this.legalFirst();
    const onValue = this.valueOn;
    const free = this.usingFreeBall ? this.nominated : null;
    const wasPhase = this.phase;
    const onBefore = this.ballsOn(); // potted balls are already gone from here
    const nextBefore = this._nextBefore(shot);
    const reasons = [];
    let penalty = 0;
    const foul = (why, value) => {
      reasons.push(why);
      penalty = Math.max(penalty, 4, onValue, value);
    };

    /* ---- what was hit first ---- */
    const first = shot.firstHits;
    let missed = false;
    const okFirst = new Set(legal);
    // A ball that was on before the stroke may have been potted since.
    if (wasPhase === PHASE.RED && !free) for (let i = 1; i <= 15; i++) okFirst.add(i);
    if (wasPhase === PHASE.ORDER && !free && nextBefore) okFirst.add(nextBefore);
    if (free) okFirst.add(free);
    if (shot.pushed != null) {
      foul(`Played into the touching ${nameOf(shot.pushed).toLowerCase()}`, valueOf(shot.pushed));
    } else if (!first.length) {
      if (!shot.touchingOn) {
        foul("Missed all balls", 0);
        missed = true;
      }
    } else if (!shot.touchingOn) {
      const simultaneousOk = (id) =>
        okFirst.has(id) ||
        (free && first.includes(free) && (wasPhase === PHASE.RED ? isRed(id) : id === nextBefore));
      const wrong = first.filter((id) => !simultaneousOk(id));
      if (wrong.length) {
        const worst = Math.max(...wrong.map(valueOf));
        const w = wrong.find((id) => valueOf(id) === worst);
        foul(`Hit the ${nameOf(w).toLowerCase()} first`, worst);
        missed = !first.some((id) => okFirst.has(id));
      }
    }

    /* ---- what was potted ---- */
    const scoring = [];
    const respots = [];
    for (const id of shot.potted) {
      if (id === 0) {
        foul("Cue ball potted", 0);
        continue;
      }
      const isOn =
        id === free ||
        (wasPhase === PHASE.RED && isRed(id)) ||
        (wasPhase === PHASE.COLOUR && id === this.nominated) ||
        (wasPhase === PHASE.ORDER && id === nextBefore);
      if (isOn) scoring.push(id);
      else foul(`Potted the ${nameOf(id).toLowerCase()}`, valueOf(id));
      if (isColour(id)) respots.push(id);
    }
    for (const id of shot.off) {
      foul(`${nameOf(id)} off the table`, valueOf(id));
      if (isColour(id)) respots.push(id);
    }
    if (shot.jumped) foul("Jump shot", 0);

    /* ---- outcome ---- */
    const cueLost = shot.potted.includes(0) || shot.off.includes(0);
    const result = {
      striker,
      points: 0,
      penalty: 0,
      foul: false,
      reasons,
      potted: scoring,
      respotted: [],
      miss: false,
      freeBall: false,
      choices: null,
      continues: false,
      frameOver: false,
      respotBlack: false,
      warning: null,
    };

    if (!reasons.length) {
      // A free ball may not be used to lay the snooker that follows.
      const points = this._scorePot(scoring, wasPhase, free, nextBefore);
      if (points === 0 && free && balls[free].onTable) {
        const onNext = this._onAfter(false, wasPhase, scoring, free).on;
        const pinkBlackOnly = balls.every((b) => !b.id || !b.onTable || b.id >= PINK);
        if (
          !pinkBlackOnly &&
          isSnookered(balls, onNext, false) &&
          !isSnookered(balls, onNext, false, [free])
        ) {
          foul("Snookered behind the free ball", 0);
        }
      }
      if (!reasons.length) result.points = points;
    }

    if (reasons.length) {
      this._foul(result, { penalty, respots, cueLost, missed, wasPhase, free, scoring, nextBefore, other });
    } else {
      this._legal(result, { respots, wasPhase, free, scoring, nextBefore });
    }
    this.log.push(result);
    if (this.log.length > 60) this.log.shift();
    return result;
  }

  _nextBefore(shot) {
    if (this.phase !== PHASE.ORDER) return null;
    const gone = [...shot.potted, ...shot.off];
    return COLOURS.find((id) => this.balls[id].onTable || gone.includes(id)) ?? null;
  }

  _scorePot(scoring, phase, free, next) {
    if (!scoring.length) return 0;
    if (phase === PHASE.RED) return scoring.length; // a free ball counts as a red
    if (phase === PHASE.COLOUR) return valueOf(scoring[0]);
    return valueOf(next); // ball on, free ball, or both: scored once
  }

  /** Phase and balls on for the next stroke. */
  _onAfter(continues, wasPhase, scoring, free) {
    let phase;
    if (continues && wasPhase === PHASE.RED) phase = PHASE.COLOUR;
    else if (this.redsLeft > 0) phase = PHASE.RED;
    else phase = PHASE.ORDER;
    const keep = this.phase;
    this.phase = phase;
    const on = this.ballsOn();
    this.phase = keep;
    return { phase, on };
  }

  _legal(result, { respots, wasPhase, free, scoring, nextBefore }) {
    const { striker, points } = result;
    this.scores[striker] += points;
    this.missCount = 0;
    // Colours come back, except the ball on when taken in order.
    const back = respots.filter((id) => !(wasPhase === PHASE.ORDER && id === nextBefore && id !== free));
    respot(this.balls, back);
    result.respotted = back;
    result.continues = points > 0;
    if (points > 0) {
      this.breakScore += points;
      this.breakBalls.push(...(scoring.length ? scoring : []));
      this.highBreak[striker] = Math.max(this.highBreak[striker], this.breakScore);
    }
    const lastBall = wasPhase === PHASE.ORDER && nextBefore === BLACK;
    this.freeBall = false;
    this.nominated = null;
    this.inHand = false;
    if (lastBall && points > 0) return this._afterBlack(result);
    const next = this._onAfter(points > 0, wasPhase, scoring, free);
    this.phase = next.phase;
    if (!result.continues) this._pass(1 - striker);
  }

  _foul(result, { penalty, respots, cueLost, missed, wasPhase, nextBefore, other }) {
    const striker = result.striker;
    result.foul = true;
    result.penalty = penalty;
    result.points = 0;
    result.potted = [];
    const blackOnly = wasPhase === PHASE.ORDER && nextBefore === BLACK;
    this.scores[other] += penalty;

    respot(this.balls, respots);
    result.respotted = [...new Set(respots)];
    this.freeBall = false;
    this.nominated = null;
    this.inHand = cueLost;
    this.phase = this.redsLeft > 0 ? PHASE.RED : PHASE.ORDER;

    if (blackOnly) {
      this._pass(other);
      return this._afterBlack(result);
    }

    /* ---- foul and a miss ---- */
    const b = this.before;
    if (this.missRule && missed && b) {
      const needs = b.needed || this._needsPenalties();
      if (!needs) {
        result.miss = true;
        if (b.fullBall) {
          this.missCount++;
          if (this.missCount === 2) result.warning = "Third miss will lose the frame";
          if (this.missCount >= 3) {
            this.over = true;
            this.winner = other;
            result.frameOver = true;
            result.warning = "Frame awarded: three consecutive misses";
            return;
          }
        } else this.missCount = 0;
      }
    }
    if (!result.miss) this.missCount = 0;

    this._pass(other);
    result.freeBall = isSnookered(this.balls, this.ballsOn(), this.inHand);
    this.freeBall = result.freeBall;
    result.choices = ["play", "again"];
    if (result.miss) result.choices.push("replace");
  }

  /** The black has just been potted or fouled as the last ball. */
  _afterBlack(result) {
    if (this.scores[0] !== this.scores[1]) {
      this.over = true;
      this.winner = this.scores[0] > this.scores[1] ? 0 : 1;
      result.frameOver = true;
      result.continues = false;
      return;
    }
    // Scores level: the black is re-spotted and lots are drawn.
    respot(this.balls, [BLACK]);
    this.respottedBlack = true;
    this.phase = PHASE.ORDER;
    this.breakScore = 0;
    this.breakBalls = [];
    this.player = Math.random() < 0.5 ? 0 : 1;
    this.inHand = true;
    result.respotBlack = true;
    result.continues = false;
    result.choices = null;
  }

  _pass(to) {
    this.player = to;
    this.breakScore = 0;
    this.breakBalls = [];
  }

  /** The incoming player's decision after a foul. */
  resolveFoul(choice) {
    const offender = 1 - this.player;
    if (choice === "play") {
      this.missCount = 0;
      return;
    }
    if (choice === "again") {
      this.missCount = 0;
      this.freeBall = false;
      this.nominated = null;
      this._pass(offender);
      return;
    }
    if (choice === "replace") {
      // Everything goes back except the penalty points.
      const { state, balls } = this.before;
      const scores = [...this.scores];
      const misses = this.missCount;
      const high = [...this.highBreak];
      balls.forEach((p, i) => {
        if (p.on) this.balls[i].place(p.x, p.y);
      });
      this.load(state);
      this.scores = scores;
      this.missCount = misses;
      this.highBreak = high;
      this.inHand = false;
      this.breakScore = 0;
      this.breakBalls = [];
    }
  }

  concede(player = this.player) {
    this.over = true;
    this.winner = 1 - player;
  }

  /* --------------------------------------------------- save and load */

  save() {
    const { player, phase, nominated, freeBall, inHand, breakScore, respottedBlack, missCount, over, winner } = this;
    return {
      player,
      phase,
      nominated,
      freeBall,
      inHand,
      breakScore,
      respottedBlack,
      missCount,
      over,
      winner,
      scores: [...this.scores],
      highBreak: [...this.highBreak],
      breakBalls: [...this.breakBalls],
    };
  }

  load(s) {
    Object.assign(this, s, {
      scores: [...s.scores],
      highBreak: [...s.highBreak],
      breakBalls: [...s.breakBalls],
    });
    return this;
  }
}

/**
 * Turn the simulation's event list into the facts the referee needs.
 * @param {object[]} events  Sim.events for the whole stroke
 * @param {object} ctx       { touching: ids touching at the start, awayFrom:
 *                             (id) => boolean, onIds: legal ids, jumped }
 */
export function readShot(events, ctx) {
  const potted = [];
  const off = [];
  const firstHits = [];
  let firstTime = null;
  let pushed = null;
  for (const e of events) {
    if (e.type === "pot") potted.push(e.a);
    else if (e.type === "off") off.push(e.a);
    else if (e.type === "ball" && (e.a === 0 || e.b === 0)) {
      const id = e.a === 0 ? e.b : e.a;
      if (firstTime === null && ctx.touching.includes(id) && e.t < 0.003 && !ctx.awayFrom(id)) {
        if (pushed === null) pushed = id;
      }
      if (firstTime === null) firstTime = e.t;
      if (e.t - firstTime < 1.5e-5 && !firstHits.includes(id)) firstHits.push(id);
    }
  }
  return {
    potted,
    off,
    firstHits,
    pushed,
    jumped: ctx.jumped,
    touchingOn: ctx.touching.some((id) => ctx.onIds.includes(id) && ctx.awayFrom(id)),
  };
}

export { isRed, YELLOW };
