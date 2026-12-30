/**
 * rules8.js: the referee for 8-ball, after the World Standardised Rules. It
 * knows nothing about pictures or physics: it is told what a stroke did and
 * says what that means.
 *
 * What is played for: one player has the solids, 1 to 7, the other the
 * stripes, 9 to 15. Clear your own, then put the 8 in a pocket you have named.
 */
import { BALL, TABLE, EIGHT, isSolid, isStripe } from "./config.js";
import { cushionDistance } from "./physics/geometry.js";
import { spotBall } from "./physics/rack.js";

export const PHASE8 = { BREAK: "break", OPEN: "open", GROUPS: "groups" };
/** Where the white may be put: nowhere, behind the head string, or anywhere. */
export const HAND = { NONE: false, HEAD: "head", ANY: "any" };
const kindOf = (id) => (isSolid(id) ? "solid" : isStripe(id) ? "stripe" : null);
const SOLIDS = [1, 2, 3, 4, 5, 6, 7];
const STRIPES = [9, 10, 11, 12, 13, 14, 15];

export class Rack {
  /**
   * @param {object[]} balls   the live table: the 8 may have to be spotted
   * @param {number} breaker
   */
  constructor(balls, breaker = 0) {
    this.balls = balls;
    this.breaker = breaker;
    this.player = breaker;
    this.phase = PHASE8.BREAK;
    this.groups = [null, null]; // "solid" or "stripe"
    this.inHand = HAND.HEAD;
    this.call = null; // { ball, pocket }, or { safe: true }
    this.over = false;
    this.winner = null;
    this.why = ""; // how it ended
    this.scores = [0, 0]; // own balls down
    this.highBreak = [0, 0]; // most balls in one visit
    this.breakScore = 0;
    this.breakBalls = [];
    this.log = [];
  }

  /* what the game asks of any referee, and 8-ball has no use for */
  get mustNominate() {
    return false;
  }
  nominations() {
    return [];
  }
  nominate() {}
  get nominated() {
    return null;
  }
  get freeBall() {
    return false;
  }

  /** Balls still up of one kind. */
  left(kind) {
    return (kind === "solid" ? SOLIDS : STRIPES).filter((id) => this.balls[id].onTable);
  }
  /** Has this player only the 8 to go? */
  onEight(player = this.player) {
    const g = this.groups[player];
    return !!g && this.left(g).length === 0;
  }
  /** Balls that may be hit first. */
  ballsOn() {
    if (this.phase === PHASE8.GROUPS) {
      const own = this.left(this.groups[this.player]);
      return own.length ? own : [EIGHT];
    }
    const all = [...SOLIDS, ...STRIPES].filter((id) => this.balls[id].onTable);
    if (this.phase === PHASE8.BREAK) return [...all, EIGHT];
    return all.length ? all : [EIGHT];
  }
  legalFirst() {
    return this.ballsOn();
  }
  /** Must the pocket be named? Not for the break. */
  get mustCall() {
    return this.phase !== PHASE8.BREAK;
  }

  /** Call immediately before the cue ball is struck. */
  beginStroke() {
    const c = this.balls[0];
    this.before = {
      state: this.save(),
      balls: this.balls.map((b) => ({ x: b.x, y: b.y, on: b.onTable })),
      onEight: this.onEight(),
      legal: this.legalFirst(),
      hand: this.inHand,
      // Balls that rest against a cushion have to leave it before it counts.
      frozen: this.balls.filter((b) => b.onTable && cushionDistance(b.x, b.y).d - BALL.R < 0.0006).map((b) => b.id),
      behind: this.balls.filter((b) => b.id && b.onTable && b.x <= TABLE.baulkX).map((b) => b.id),
      cue: { x: c.x, y: c.y },
    };
  }

  /**
   * Judge a completed stroke.
   * @param {object} shot  from readShot8()
   */
  judge(shot) {
    const striker = this.player;
    const other = 1 - striker;
    const { before, call } = this;
    const reasons = [];
    const foul = (why) => void (reasons.includes(why) || reasons.push(why));
    const breaking = this.phase === PHASE8.BREAK;

    if (shot.potted.some((p) => p.id === 0)) foul("Cue ball in the pocket");
    if (shot.off.includes(0)) foul("Cue ball off the table");
    if (shot.off.some((id) => id)) foul("Ball off the table");
    if (!shot.first.length) foul("No ball hit");
    else if (!breaking) {
      if (!shot.first.some((id) => before.legal.includes(id))) foul(shot.first[0] === EIGHT ? "Hit the 8 first" : "Hit the wrong ball first");
      if (before.hand === HAND.HEAD && before.behind.includes(shot.first[0]) && !shot.cueRails) foul("Ball behind the head string");
      if (!shot.potted.length && !shot.rail) foul("Nothing reached a cushion");
    }

    const down = shot.potted.filter((p) => p.id);
    const result = { striker, foul: reasons.length > 0, reasons, penalty: 0, points: 0, potted: down.map((p) => p.id), called: false, miss: false, freeBall: false, continues: false, choices: null, frameOver: false, notes: [] };
    if (breaking) this._judgeBreak(shot, down, result);
    else this._judgeShot(shot, down, call, result);

    /* own balls down, whoever put them there */
    this.scores = [0, 1].map((p) => (this.groups[p] ? 7 - this.left(this.groups[p]).length : 0));
    if (!result.foul && down.length) {
      const mine = down.filter((p) => p.id !== EIGHT && (!this.groups[striker] || kindOf(p.id) === this.groups[striker])).length;
      this.breakScore += mine;
      this.breakBalls.push(...down.map((p) => p.id));
      this.highBreak[striker] = Math.max(this.highBreak[striker], this.breakScore);
      result.points = mine;
    }
    if (this.player !== striker || this.over) {
      this.breakScore = 0;
      this.breakBalls = [];
    }
    this.call = null;
    this.log.push(result);
    if (result.foul && !this.over) result.to = other;
    return result;
  }

  _judgeBreak(shot, down, result) {
    const { striker } = result;
    const other = 1 - striker;
    const eight = down.some((p) => p.id === EIGHT) || shot.off.includes(EIGHT);
    const lost = shot.potted.some((p) => p.id === 0) || shot.off.includes(0);
    const legal = down.length > 0 || shot.rails >= 4;
    this.phase = PHASE8.OPEN;
    this.inHand = HAND.NONE;
    if (result.foul) {
      this.player = other;
      if (eight) {
        result.notes.push("The 8 went down on the break");
        result.choices = ["spotHead", "rerackOwn"];
      } else if (!legal) result.choices = lost ? ["head", "rerackOwn", "rerackBack"] : ["play", "head", "rerackOwn", "rerackBack"];
      else if (lost) this.inHand = HAND.HEAD;
      else result.choices = ["play", "head"];
      return;
    }
    if (eight) {
      // No win on the break: the breaker chooses.
      result.notes.push("The 8 went down on the break");
      result.choices = ["spot", "rerackOwn"];
      return;
    }
    if (!legal) {
      result.notes.push(shot.rails ? `Only ${shot.rails} ball${shot.rails === 1 ? "" : "s"} reached a cushion` : "Nothing reached a cushion");
      this.player = other;
      result.choices = ["play", "rerackOwn", "rerackBack"];
      return;
    }
    if (down.length) result.continues = true;
    else this.player = other;
  }

  _judgeShot(shot, down, call, result) {
    const { striker } = result;
    const other = 1 - striker;
    const { before } = this;
    const eight = down.find((p) => p.id === EIGHT);
    if (eight || shot.off.includes(EIGHT)) {
      const named = !!call && call.ball === EIGHT && !!eight && call.pocket === eight.pocket;
      const won = before.onEight && !result.foul && named;
      this.over = result.frameOver = true;
      this.winner = won ? striker : other;
      this.why = won ? "The 8, in the pocket named" : !eight ? "The 8 left the table" : !before.onEight ? "The 8 went down too early" : result.foul ? "The 8 went down on a foul" : "The 8 went into another pocket";
      result.notes.push(this.why);
      if (won) result.called = true;
      return;
    }
    this.inHand = HAND.NONE;
    if (result.foul) {
      this.player = other;
      this.inHand = HAND.ANY;
      return;
    }
    const made = !!call && !call.safe && down.some((p) => p.id === call.ball && p.pocket === call.pocket);
    result.called = made;
    if (made && this.phase === PHASE8.OPEN) {
      this.groups[striker] = kindOf(call.ball);
      this.groups[other] = this.groups[striker] === "solid" ? "stripe" : "solid";
      this.phase = PHASE8.GROUPS;
      result.groups = this.groups[striker];
    }
    if (made) result.continues = true;
    else this.player = other;
  }

  /** Out of time: a foul. */
  timeout() {
    const striker = this.player;
    const result = { striker, foul: true, reasons: ["Out of time"], penalty: 0, points: 0, potted: [], called: false, miss: false, freeBall: false, continues: false, choices: null, frameOver: false, notes: [] };
    this.player = 1 - striker;
    // Before the break nothing has happened yet: the other one breaks.
    this.inHand = this.phase === PHASE8.BREAK ? HAND.HEAD : HAND.ANY;
    this.breakScore = 0;
    this.breakBalls = [];
    this.call = null;
    this.log.push(result);
    return result;
  }

  /**
   * What somebody decides after a break.
   * @returns {null|number}  who breaks, if the balls are to be racked again
   */
  resolveFoul(choice) {
    if (choice === "rerackOwn") return this.player;
    if (choice === "rerackBack") return 1 - this.player;
    if (choice === "spot" || choice === "spotHead") spotBall(this.balls, EIGHT);
    this.inHand = choice === "head" || choice === "spotHead" ? HAND.HEAD : HAND.NONE;
    return null;
  }

  concede(player = this.player) {
    this.over = true;
    this.winner = 1 - player;
    this.why = "Conceded";
  }

  /* --------------------------------------------------- save and load */

  save() {
    const { player, breaker, phase, inHand, over, winner, why, breakScore } = this;
    return { player, breaker, phase, inHand, over, winner, why, breakScore, groups: [...this.groups], scores: [...this.scores], highBreak: [...this.highBreak], breakBalls: [...this.breakBalls] };
  }
  load(s) {
    Object.assign(this, s, { groups: [...s.groups], scores: [...s.scores], highBreak: [...s.highBreak], breakBalls: [...s.breakBalls] });
    return this;
  }
}

/**
 * Turn the simulation's events into the facts the referee needs.
 * @param {object[]} events  Sim.events for the whole stroke
 * @param {number[]} frozen  balls that rested against a cushion to begin with
 */
export function readShot8(events, frozen = []) {
  const potted = [];
  const off = [];
  const first = [];
  const railed = new Set();
  let t0 = null; // the first contact
  let rail = false; // anything to a cushion after it
  let cueRails = 0; // cushions the white met before it
  const woke = {};
  for (const e of events) {
    if (e.type === "pot") potted.push({ id: e.a, pocket: e.b });
    else if (e.type === "off") off.push(e.a);
    else if (e.type === "ball") {
      for (const id of [e.a, e.b]) woke[id] ??= e.t;
      if (e.a === 0 || e.b === 0) {
        t0 ??= e.t;
        const id = e.a === 0 ? e.b : e.a;
        if (e.t - t0 < 1.5e-5 && !first.includes(id)) first.push(id);
      }
    } else if (e.type === "cushion") {
      // Pushed along the cushion it was touching: that does not count.
      if (frozen.includes(e.a) && e.t - (woke[e.a] ?? 0) < 0.06) continue;
      if (e.a) railed.add(e.a);
      if (t0 === null) cueRails += e.a === 0 ? 1 : 0;
      else rail = true;
    }
  }
  return { potted, off, first, rails: railed.size, rail, cueRails };
}
