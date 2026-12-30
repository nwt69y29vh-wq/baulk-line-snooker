/**
 * game.js: runs a match. Owns the table state and moves between aiming,
 * striking, running, thinking and deciding. Rendering, sound and interface are
 * told what happened; none of them influence the physics or the rules.
 */
import { POOL } from "./which.js";
import { lying, room } from "./render/lie.js";
import {
  BALL,
  TABLE,
  TABLE_SPEEDS,
  COLOURS,
  BLACK,
  PINK,
  BALL_COUNT,
  isRed,
  isColour,
  valueOf,
  strokeSpeed,
} from "./config.js";
import { Sim, POTTED } from "./physics/engine.js";
import { rackFrame, respot, occupied, freeSpotInD, touchingBalls } from "./physics/rack.js";
import { POCKETS, clampToD } from "./physics/geometry.js";
import { resolveCue, clampTip } from "./physics/cue.js";
import { Frame, PHASE, pathClear, isSnookered, readShot } from "./rules.js";
import { AI } from "./ai.js";
import { FEATHER, feather, planStroke, waiting } from "./stroke.js";
import { Predictor } from "./predict.js";
import { saveMatch, loadMatch } from "./settings.js";
import { Wear } from "./wear.js";
import { Replay } from "./replay.js";
import * as pool from "./pool.js";
import { Rack, PHASE8, readShot8 } from "./rules8.js";
import { PoolAI } from "./ai8.js";
import { CAST, dress, dressed, other } from "./cast.js";
import { layout } from "./net/online.js";

const { R } = BALL;
/** Seconds after the strike before the picture goes to the main camera. */
const WATCH = 0.24;
/** Seconds the computer's player takes to get down on a shot. */
const DOWN = 1.3;
/**
 * How the computer goes about a shot: `wide`, the most of its walk that the
 * main camera shows; `near`, the last of it that the close-up shows; `chalk`,
 * how often it chalks first; `swings`, practice swings at most.
 */
const PACES = {
  full: { wide: 9, near: 1.1, chalk: 0.6, swings: 3 },
  normal: { wide: 1.6, near: 0.95, chalk: 0.25, swings: 2 },
  quick: { wide: 0, near: 0.5, chalk: 0, swings: 1 },
};
const CHALK = 1.9; // seconds
const RISE = 1.25; // to get up from the chair
/** How much of the guide to work out, for each setting. */
const GUIDE = { none: "off", minimal: "line", standard: "short", full: "both" };
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

/** Whoever keeps the rules of the game that is being played. */
const referee = (balls, breaker, options) => (POOL ? new Rack(balls, breaker) : new Frame(balls, breaker, options));
/** The nearest place to (x, y) where the white in hand may go. */
const inPlace = (hand) => (POOL ? (x, y) => pool.place(hand, x, y) : clampToD);

export const LAYOUTS = POOL ? pool.LAYOUTS8 : {
  full: "Full rack",
  colours: "Colours only",
  lineup: "Line-up",
  black: "Black off its spot",
  long: "Long pots",
};

/** A number that glides to where it is wanted. */
class Follow {
  constructor(x) {
    this.x = x;
    this.v = 0;
  }
  set(x) {
    this.x = x;
    this.v = 0;
  }
  /** Critically damped. @returns true while moving */
  to(want, time, dt) {
    const d = this.x - want;
    if (Math.abs(d) < 1e-4 && Math.abs(this.v) < 1e-3) {
      this.set(want);
      return d !== 0;
    }
    const w = 2 / time;
    const k = w * dt;
    const t = (this.v + w * d) * dt;
    const e = 1 / (1 + k + 0.48 * k * k + 0.235 * k * k * k);
    this.v = (this.v - w * t) * e;
    this.x = want + (d + t) * e;
    return true;
  }
}

const blankTally = () => [0, 1].map(() => ({ shots: 0, scored: 0, potted: 0, given: 0 }));

export class Game {
  constructor(view, sound, settings) {
    this.view = view;
    this.sound = sound;
    this.settings = settings;
    this.ui = null; // set by main.js
    this.sim = new Sim();
    this.show = Array.from({ length: BALL_COUNT }, () => ({ x: 0, y: 0, z: R, wx: 0, wy: 0, wz: 0, state: POTTED }));
    this.prev = Array.from({ length: BALL_COUNT }, () => ({ x: 0, y: 0, z: R }));
    this.ai = POOL ? new PoolAI("league") : new AI("league");
    this.predictor = new Predictor(); // the aim guide
    this.caller = POOL ? new Predictor() : null; // which pocket is meant
    this.director = new Predictor(); // tells the audience what is about to happen
    this.story = null;
    this.wear = new Wear(view.marks); // chalk and polish on the cloth
    this.aim = { angle: 0, power: 0.45, side: 0, height: 0, elev: 0 };
    this.cue = { side: 0, height: 0, elev: 0, limited: false };
    this.pull = 0.05; // from the tip to the ball
    this.rest = new Follow(0.05); // where it waits, following the power
    this.turning = new Follow(0); // still to turn after tapping a new target
    this.person = null; // whoever is at the table, seen from outside
    this.swing = null; // the computer, getting down on its shot
    this.practise = -1; // seconds into the practice swings, below zero for none
    this.state = "menu";
    this.match = null;
    this.frame = null;
    this.practice = null;
    this.net = null; // the other phone, in an online match
    this.last = null; // the shot before, for the replay
    this.replay = null; // while it is being shown
    this.fast = false;
    this.paused = false;
    this.applySettings();
    rackFrame(this.sim.balls);
    this.sync();
  }

  applySettings() {
    // Online, both play on the same cloth, by the same rules.
    const s = { ...this.settings, ...this.match?.rules };
    this.sim.muRoll = TABLE_SPEEDS[s.speed].muRoll;
    this.sound.setMix({ master: s.volume, balls: s.volBalls, cue: s.volCue, crowd: s.volCrowd, ambient: s.volAmbient });
    this.view.balls.spotted = s.spots;
    this.view.arms.configure({ ...s, ...dress(s) });
    if (this.frame) this.frame.missRule = s.miss;
    this.view.crowd.lively = s.crowd && s.quality !== "low" && !matchMedia("(prefers-reduced-motion:reduce)").matches;
    this.view.guides.configure(s);
    this.view.rig.configure(s);
    this.view.blur = s.blur;
    this.view.bright = s.bright;
    this.view.marks.amount.value = { none: 0, light: 0.5 }[s.marks] ?? 1;
    this.aimDirty = true;
    this.view.dirty = true;
  }

  /* ----------------------------------------------------------- match */

  get human() {
    const m = this.match;
    if (m?.online) return this.frame?.player === m.seat;
    return !m || !m.ai || this.frame?.player === 0;
  }
  get canAim() {
    return this.state === "aim" && !this.paused;
  }

  newMatch(opts) {
    this.practice = null;
    if (opts.mode === "online") return this._newOnline(opts);
    this.net = null;
    const rival = other(opts.rival, this.settings.who);
    this.match = {
      ai: opts.mode === "ai",
      level: opts.level,
      bestOf: opts.bestOf,
      rival, // who the other one is
      names: opts.mode === "ai" ? ["You", CAST[rival]?.name ?? "Computer"] : [opts.p1 || "Player 1", opts.p2 || "Player 2"],
      frames: [0, 0],
      best: [0, 0],
      tally: blankTally(),
      breaker: Math.random() < 0.5 ? 0 : 1,
      number: 1,
    };
    this.ai.setLevel(opts.level);
    this.brush();
    this.startFrame();
    this._expect();
  }

  /** The phone that made the match sets it up for both. */
  _newOnline({ net, seat, bestOf }) {
    const { speed, miss, clock } = this.settings;
    this.net = net;
    this.match = {
      online: true,
      seat,
      bestOf,
      rules: { speed, miss, clock },
      names: seat ? [net.them.name, "You"] : ["You", net.them.name],
      look: net.them.look,
      frames: [0, 0],
      best: [0, 0],
      tally: blankTally(),
      breaker: Math.random() < 0.5 ? 0 : 1,
      number: 1,
      rack: 0, // counts every time the balls are set up
      shots: 0,
      ready: [false, false],
    };
    this.applySettings();
    this.brush();
    this.startFrame();
    this._expect();
  }

  /** Brush the cloth and wipe the white. */
  brush() {
    this.view.marks.clear();
    this.wear.wipe();
    this.view.dirty = true;
  }

  /** Dress whoever is going to play, in quiet moments. */
  _expect() {
    for (const i of [1, 0]) setTimeout(() => this.match && this.view.player?.expect(this._outfit(i)), 300 + 500 * i);
  }

  /** @param {object} given  how the other phone has set it up, if it has */
  startFrame(given = null) {
    rackFrame(this.sim.balls);
    if (this.net) {
      const { match } = this;
      if (given) {
        for (const k of ["breaker", "number", "frames", "best", "tally", "rack"]) match[k] = given[k];
        this.lay(given.balls);
      } else match.rack++;
      Object.assign(match, { shots: 0, ready: [false, false] });
      const { breaker, number, frames, best, tally, rack } = match;
      if (!given) this.net.send({ t: "frame", breaker, number, frames, best, tally, rack, balls: layout(this.sim.balls) });
      this.ui.closeOver();
    }
    this.nets = null;
    this.frame = referee(this.sim.balls, this.match.breaker, { missRule: this.settings.miss });
    this.aim.power = POOL ? 1 : 0.65;
    this.ui.call(
      this.match.bestOf > 1 ? `${POOL ? "Rack" : "Frame"} ${this.match.number}` : POOL ? "New rack" : "New frame",
      `${this.name(this.match.breaker)} to break`
    );
    this.beginTurn();
    this.view.rig.startIntro();
    this.react("clap", 0.75, 2.4);
  }

  name(i) {
    return this.match.names[i];
  }

  /** Running figures for the pause and results pages. */
  _tally(r) {
    const t = ((this.match.tally ??= blankTally())[r.striker]);
    t.shots++;
    if (POOL ? r.called || r.points : r.points) t.scored++;
    t.potted += r.foul ? 0 : r.potted.length;
    t.given += POOL ? Number(r.foul) : r.penalty;
  }

  startPractice(layout = "full") {
    this.last = null;
    this.match = null;
    this.frame = null;
    this.practice = { layout, run: 0, best: 0, undo: [], editing: false, inHand: true };
    this.brush();
    this.setLayout(layout);
    this.beginTurn();
    this.ui.call("Practice", "No fouls, no opponent. Undo any shot.");
  }

  setLayout(layout) {
    const b = this.sim.balls;
    rackFrame(b);
    const p = this.practice;
    this.nets = null;
    p.layout = layout;
    p.run = 0;
    p.undo = [];
    if (POOL) return void (p.inHand = pool.layOut(b, layout));
    p.inHand = true;
    if (layout !== "full") for (let i = 1; i <= 15; i++) b[i].state = POTTED;
    const reds = (list) => list.forEach(([x, y], i) => b[i + 1].place(x, y));
    if (layout === "lineup") {
      // Reds up the middle of the table between and beyond the spots.
      const xs = [];
      for (let x = 0.09; x < 0.86; x += 0.09) xs.push([x, 0]);
      for (let x = 0.98; x < 1.4; x += 0.09) xs.push([x, 0]);
      xs.push([1.55, 0], [1.64, 0]);
      reds(xs.slice(0, 15));
      b[0].place(0.4, 0.3);
      p.inHand = false;
    } else if (layout === "black") {
      for (const id of COLOURS) if (id !== BLACK) b[id].state = POTTED;
      b[0].place(TABLE.HL - 0.62, 0.36);
      p.inHand = false;
    } else if (layout === "long") {
      for (const id of COLOURS) if (id === PINK || id === BLACK) b[id].state = POTTED;
      reds([[0.95, 0.5], [0.95, -0.5], [1.2, 0.25], [1.2, -0.25], [0.6, 0.62], [0.6, -0.62]]);
    }
  }

  /** Lay out balls for a picture on the menu. @param {object} at id: [x, y] */
  arrange(layout, at) {
    this.practice = { layout, undo: [] };
    this.setLayout(layout);
    for (const [id, [x, y]] of Object.entries(at)) this.sim.balls[id].place(x, y);
    this.sync();
  }

  quit() {
    if (this.net) {
      // Once somebody has won there is nothing to come back to.
      this.net.leave(this.state === "over" || !!this.net.gone);
      this.net = null;
    } else if (this.match && this.state !== "over") this.save();
    this.state = "menu";
    this.replay?.end();
    this.replay = this.last = null;
    this.plan = null;
    this.match = this.frame = this.practice = null;
    this.applySettings();
    rackFrame(this.sim.balls);
    this.sync();
    this.view.guides.show(null);
    this.view.guides.setHand(null);
    this.view.rig.menu = true;
    this.view.dirty = true;
  }

  /* ------------------------------------------------- save and resume */

  save() {
    if (this.net) return this.net.keep();
    if (!this.match || !this.saved) return;
    saveMatch({ v: 1, match: this.match, ...this.saved });
  }

  snapshot() {
    this.saved = {
      marks: this.view.marks.save(),
      frame: this.frame.save(),
      balls: layout(this.sim.balls),
    };
    if (this.net) this.net.mark({ match: structuredClone(this.match), saved: this.saved });
    else this.save();
  }

  resume() {
    const s = loadMatch();
    if (!s || s.v !== 1) return false;
    this.net = null;
    this.ai.setLevel(s.match.level);
    this._setUp(s.match, s);
    this.ui.call("Match resumed", `${this.name(this.frame.player)} to play`);
    this.beginTurn();
    return true;
  }

  /** An online match as it was, or as the other phone says it is. */
  restore({ match, saved, over }, net) {
    this.net = net;
    this.state = "pause";
    this.wait = null;
    this._setUp(structuredClone(match), saved);
    this.applySettings();
    this.view.rig.menu = false;
    if (over) return this._frameOver(true);
    this.beginTurn();
  }

  /** Put the balls where somebody says they are. */
  lay(balls) {
    balls.forEach((p, i) => {
      const b = this.sim.balls[i];
      if (p) return b.place(p[0], p[1]);
      b.stop();
      b.state = POTTED;
    });
    this.sync();
  }

  _setUp(match, s) {
    this.practice = null;
    this.match = match;
    this.view.marks.load(s.marks);
    this.wear.wipe();
    this._expect();
    this.lay(s.balls);
    this.frame = referee(this.sim.balls, 0, { missRule: this.settings.miss }).load(s.frame);
    this.frame.log.push({}); // not a fresh rack: no scripted break-off
    if (!POOL && this.frame.redsLeft === 15 && this.frame.scores[0] + this.frame.scores[1] === 0) this.frame.log = [];
  }

  /* ------------------------------------------------------------ turns */

  get inHand() {
    return this.frame ? this.frame.inHand : !!this.practice?.inHand;
  }

  onIds() {
    if (this.frame) return this.frame.mustNominate ? this.frame.nominations() : this.frame.ballsOn();
    return this.sim.balls.filter((b) => b.id && b.onTable).map((b) => b.id);
  }

  beginTurn() {
    const { sim, view } = this;
    view.rig.menu = false;
    sim.events.length = 0;
    const c = sim.balls[0];
    if (this.inHand) {
      const want = POOL ? pool.start(this.inHand, c) : c.onTable && c.x <= TABLE.baulkX ? c : { x: TABLE.baulkX - 0.03, y: -0.13 };
      const p = freeSpotInD(sim.balls, want.x, want.y, inPlace(this.inHand));
      c.place(p.x, p.y);
    }
    this.sync();
    this.locked = false;
    this.aim.side = this.aim.height = this.aim.elev = 0;
    this.touching = touchingBalls(sim.balls);
    if (this.frame) this.snapshot();
    this.aim.angle = this.defaultAim();
    this.aimDirty = true;
    this.pull = 0.05;
    this.rest.set(waiting(this.aim.power));
    this.turning.set(0);
    this.practise = matchMedia("(prefers-reduced-motion:reduce)").matches ? -1 : 0;
    this.pocket = null; // named by hand
    this.safe = false; // a safety has been announced
    this._startClock();
    if (this.human) {
      this.state = "aim";
      this._seats();
      this.tellPlayer();
    } else {
      this.state = "think";
      this.swing = null;
      this.ready_ = null;
      this.watched = false;
      this._seats();
      this._wait();
      if (this.net) this.plan = "wait";
      else this.plan = this.ai.wantsToConcede(this.frame) ? "concede" : this.ai.plan(sim, this.frame);
      this.thinkTime = 0;
      this.view.guides.show(null);
    }
    this.updateHand();
    this.ui.refresh();
  }

  tellPlayer() {
    const f = this.frame;
    if (!f || !this.settings.notes) return;
    if (POOL) {
      const n = pool.reminder(this.sim.balls, f);
      return n && this.ui.note(...n);
    }
    if (this.touching.some((id) => f.ballsOn().includes(id))) this.ui.note("Touching ball: play away from it");
    else if (f.freeBall) this.ui.note("Free ball: choose any ball");
    else if (f.inHand) this.ui.note("Drag the cue ball to place it in the D", "hand");
    else if (isSnookered(this.sim.balls, f.ballsOn(), false)) this.ui.note("You are snookered");
  }

  /** Start by facing the nearest ball on that can be hit. */
  defaultAim() {
    const b = this.sim.balls;
    const c = b[0];
    const on = this.onIds();
    const first = POOL ? pool.facing(b, this.frame) : null;
    if (first !== null) return first;
    const reds = b.filter((q) => isRed(q.id) && q.onTable).length;
    if (!POOL && reds === 15 && this.inHand && (!this.frame || this.frame.phase === PHASE.RED)) {
      // Break-off: face the end red on the side the cue ball is on.
      const side = c.y <= 0 ? -1 : 1;
      const t = b.filter((q) => isRed(q.id)).reduce((m, q) => (side * q.y > side * m.y ? q : m));
      const d = Math.hypot(t.x - c.x, t.y - c.y);
      return Math.atan2(t.y - c.y, t.x - c.x) + side * Math.asin((2 * R * 0.8) / d);
    }
    const all = b.filter((q) => q.id && q.onTable).map((q) => q.id);
    let best = null;
    for (const id of on) {
      const t = b[id];
      const dx = t.x - c.x;
      const dy = t.y - c.y;
      const d = Math.hypot(dx, dy);
      if (d < 2 * R + 0.0003) continue;
      const clear = pathClear(b, c.x, c.y, dx / d, dy / d, d - 2 * R, all.filter((i) => i !== id));
      const score = d + (clear ? 0 : 10);
      if (!best || score < best.score) best = { score, angle: Math.atan2(dy, dx) };
    }
    return best ? best.angle : this.aim.angle;
  }

  /* --------------------------------------------------- player controls */

  turnAim(delta) {
    if (!this.canAim) return;
    this.aim.angle = wrap(this.aim.angle + delta);
    this.aimDirty = true;
  }
  aimAt(x, y) {
    const c = this.sim.balls[0];
    if (!this.canAim || Math.hypot(x - c.x, y - c.y) < 0.01) return;
    // The player swings round to the new line; dragging has no such delay.
    const shown = this.aim.angle + this.turning.x;
    this.aim.angle = Math.atan2(y - c.y, x - c.x);
    this.turning.x = wrap(shown - this.aim.angle);
    this.aimDirty = true;
  }
  setPower(p) {
    if (!this.canAim) return;
    this.aim.power = Math.min(1, Math.max(0, p));
    this.aimDirty = true;
    this.ui.controls();
  }
  setTip(side, height) {
    if (!this.canAim) return;
    Object.assign(this.aim, clampTip(side, height));
    this.aimDirty = true;
    this.ui.controls();
  }
  setElevation(e) {
    if (!this.canAim) return;
    this.aim.elev = Math.min(Math.PI / 3, Math.max(0, e));
    this.aimDirty = true;
    this.ui.controls();
  }
  nominate(id) {
    if (!this.frame || !this.canAim) return;
    this.locked = true;
    this.frame.nominate(id);
    this.aimDirty = true;
    this.ui.refresh();
  }

  /** 8-ball: this pocket, whatever the aim says; or null to follow the aim. */
  namePocket(id) {
    if (!this.canAim || !this.frame?.mustCall) return;
    this.pocket = id === this.pocket ? null : id;
    this.safe = false;
    this._name();
  }
  /** 8-ball: nothing is meant to go in. */
  playSafe(on = !this.safe) {
    if (!this.canAim || !this.frame?.mustCall) return;
    this.safe = on;
    this.pocket = null;
    this._name();
  }
  /** Tell the referee what is called, and show it. */
  _name() {
    const f = this.frame;
    if (!f) return;
    f.call = !f.mustCall ? null : this.safe ? { safe: true } : pool.callFor(this.named, this.sim.balls, this.pocket);
    this.view.guides.setCall(f.call && !f.call.safe ? f.call.pocket : null, this.pocket !== null);
    this.view.dirty = true;
    this.ui.called();
  }

  /* ----------------------------------------------------- the shot clock */

  /** Seconds for each stroke; none at snooker or in practice. */
  get allowed() {
    return POOL && this.frame ? (this.match?.rules?.clock ?? this.settings.clock) : 0;
  }
  _startClock() {
    this.clock8 = this.allowed ? { left: this.allowed, at: performance.now(), said: null } : null;
    this.ui?.clock();
  }
  _runClock(dt) {
    const c = this.clock8;
    if (!c || !this.frame || !["aim", "think"].includes(this.state)) return;
    const now = performance.now();
    // Online it runs on through a pause, but not while a phone is put away.
    const gone = this.net ? Math.min(0.5, (now - c.at) / 1000) : dt;
    c.at = now;
    if (this.net && !this.human && !this.net.near) return;
    // Nobody is timed while the television shows the hall.
    if (this.view.rig.intro > 0.3) return;
    // Once they are down on it, the stroke that is coming counts as played.
    if (this.state === "think" && this.swing) return;
    c.left = Math.max(0, c.left - gone);
    const s = Math.ceil(c.left);
    if (s !== c.said) {
      c.said = s;
      if (s <= 5 && s > 0 && this.human) this.sound.tick(s);
      this.ui.clock();
    }
    if (c.left > 0) return;
    // Each phone is right about its own player.
    if (this.human) this.timeUp();
    else if (!this.net) this.ai.late = true;
  }
  /** Out of time: a foul, and the white to the other player. */
  timeUp(tell = true) {
    if (!this.frame || this.frame.over) return;
    if (tell && this.net) this.net.send({ t: "timeout", n: this.match.shots });
    this.plan = this.ready_ = this.swing = null;
    this.view.guides.show(null);
    this.view.guides.setHand(null);
    this.view.guides.setCall(null);
    this.ui.closePanels();
    const r = this.frame.timeout();
    this._tally(r);
    this.react("sigh", 0.5);
    this.view.company?.referee?.foul();
    this.ui.ruling(r);
    this._later(1.7, () => this.beginTurn());
  }

  /** Move the cue ball in hand, or any ball while arranging in practice. */
  moveBall(id, x, y) {
    const b = this.sim.balls;
    if (id === 0 && !this.practice?.editing) {
      if (!this.canAim || !this.inHand) return;
      const p = this.practice ? { x: clampX(x), y: clampY(y) } : inPlace(this.inHand)(x, y);
      if (occupied(b, p.x, p.y, 0)) return;
      b[0].place(p.x, p.y);
      this.touching = touchingBalls(b);
    } else {
      if (!this.practice?.editing) return;
      const p = { x: clampX(x), y: clampY(y) };
      if (occupied(b, p.x, p.y, id)) return;
      b[id].place(p.x, p.y);
    }
    this.sync();
    this.aimDirty = true;
    this.updateHand();
  }

  updateHand() {
    const on = this.state === "aim" && (this.inHand || this.practice?.editing);
    this.view.guides.setHand(on ? this.sim.balls[0] : null, POOL ? this.inHand === "head" : !!this.frame);
    this.view.dirty = true;
  }

  /* ---- practice tools ---- */
  toggleEdit() {
    const p = this.practice;
    if (!p || this.state !== "aim") return;
    p.editing = !p.editing;
    this.updateHand();
    this.ui.refresh();
  }
  addRed() {
    const b = this.sim.balls;
    const free = b.find((q) => isRed(q.id) && !q.onTable) ?? b.find((q) => isColour(q.id) && !q.onTable);
    if (!free) return this.ui.note("All balls are on the table");
    for (let k = 0; k < 400; k++) {
      const x = (Math.random() - 0.3) * TABLE.HL;
      const y = (Math.random() - 0.5) * 1.6 * TABLE.HW;
      if (!occupied(b, x, y, free.id)) {
        free.place(x, y);
        break;
      }
    }
    this.sync();
    this.aimDirty = true;
  }
  removeBall(id) {
    if (!this.practice?.editing || id === 0) return;
    this.sim.balls[id].state = POTTED;
    this.sync();
    this.aimDirty = true;
  }
  undo() {
    const p = this.practice;
    const u = p?.undo.pop();
    if (!u || (this.state !== "aim" && this.state !== "run")) return;
    u.balls.forEach((q, i) => {
      if (q) this.sim.balls[i].place(q[0], q[1]);
      else {
        this.sim.balls[i].stop();
        this.sim.balls[i].state = POTTED;
      }
    });
    p.run = u.run;
    p.inHand = u.inHand;
    this.beginTurn();
    Object.assign(this.aim, u.aim);
    this.aimDirty = true;
    this.ui.controls();
  }

  /* --------------------------------------------------------- striking */

  shoot() {
    if (!this.canAim || this.practice?.editing) return;
    this.resolve();
    this.ui.closePanels();
    this.play();
  }

  play() {
    const { frame, sim, aim } = this;
    if (this.practice) {
      this.practice.undo.push({
        balls: sim.balls.map((b) => (b.onTable ? [b.x, b.y] : 0)),
        run: this.practice.run,
        inHand: this.practice.inHand,
        aim: { ...aim },
      });
      if (this.practice.undo.length > 40) this.practice.undo.shift();
    }
    const speed = this.net && !this.human ? this.speed : strokeSpeed(aim.power, this.cue.height);
    if (this.net) {
      this.match.shots++;
      const { side, height, elev } = this.cue;
      if (this.human) this.net.send({ t: "shot", n: this.match.shots, balls: layout(sim.balls), on: frame.nominated, ...(POOL && { call: frame.call }), a: aim.angle, p: aim.power, v: speed, s: side, h: height, e: elev });
    }
    this.before();
    this.view.guides.show(null);
    this.view.guides.setHand(null);
    this.ui.hush();
    this.view.guides.setCall?.(null);
    this.state = "strike";
    this.last = POOL ? null : { who: frame?.player ?? 0, balls: layout(sim.balls), angle: aim.angle, power: aim.power, speed, cue: { ...this.cue } };
    this.story = null;
    this.cheer = 0;
    this.director.start(sim, { angle: aim.angle, power: aim.power, ...this.cue }, "all");
    this.stroke = { mine: this.human, t: 0, speed, plan: planStroke(this.pull, aim.power, speed), ball: { x: sim.balls[0].x, y: sim.balls[0].y, z: R } };
    // The main camera is about to see who played it.
    if (this.human) this._come(aim.angle, this.cue);
    this.ui.refresh();
  }

  /** Take down what the referee needs to know about the position. */
  before() {
    const { sim, frame } = this;
    this.start = sim.balls.map((b) => ({ x: b.x, y: b.y }));
    this.touching = touchingBalls(sim.balls);
    this.legal = frame ? frame.legalFirst() : [];
    frame?.beginStroke();
    return this;
  }

  _strikeFrame(dt) {
    const s = this.stroke;
    s.t += dt;
    this.director.run(5);
    this.turning.to(0, 0.12, dt);
    this.pull = s.plan.at(s.t);
    if (s.t >= s.plan.hit) this._impact(s.speed, s.t - s.plan.hit);
    this._drawCue();
  }

  /** @param {number} late how long ago, within this frame, the tip got there */
  _impact(speed, late = 0) {
    const { sim, aim, cue } = this;
    this._tellStory();
    const c = sim.balls[0];
    this.view.chalk.puff(c.x - Math.cos(aim.angle) * R, c.y - Math.sin(aim.angle) * R, R * (1 + cue.height), aim.angle, aim.power);
    this.wear.strike(c, { angle: aim.angle, power: aim.power, ...cue });
    sim.events.length = 0;
    sim.time = 0;
    this.eventAt = 0;
    sim.strike(aim.angle, speed, cue.side, cue.height, cue.elev);
    this.state = "run";
    this.clock = late;
    this.stroke.t = late;
    this._remember();
    if (this.settings.vibrate) navigator.vibrate?.(8);
  }

  /** Through the ball, stay down a moment, then draw the cue away. */
  _followThrough(dt) {
    const s = this.stroke;
    s.t += dt;
    if (!this.view.stroke && !this.person) return;
    const c = this.sim.balls[0];
    const dx = c.x - s.ball.x;
    const dy = c.y - s.ball.y;
    const gone = dx * Math.cos(this.aim.angle) + dy * Math.sin(this.aim.angle);
    const beside = Math.abs(dy * Math.cos(this.aim.angle) - dx * Math.sin(this.aim.angle));
    this.pull = s.plan.follow(s.t);
    // The tip never goes through the white, even when it stops or comes back.
    if (c.onTable && beside < 1.6 * R) this.pull = Math.max(this.pull, -Math.max(0, gone));
    const leave = Math.min(1, Math.max(0, s.t - s.plan.hold) / 0.5);
    // From the main camera it is in the player's hands, or put away.
    this._drawCue(leave < 1 && this.view.rig.mode !== "main", leave);
  }

  /* -------------------------------------------- who is at the table */

  /**
   * A turn begins, or somebody has to choose: whoever is not wanted goes back
   * to their chair, and the referee makes room.
   */
  _seats() {
    const { company } = this.view;
    if (!company) return;
    company.heard ??= (x, y) => this.sound.step(this._pan(x, y), 0.35);
    if (!this.frame) return company.empty();
    const who = this.frame.player;
    if (this.fresh !== this.frame) {
      // A new frame, or an old one taken up again: everybody in their place.
      this.fresh = this.frame;
      for (const i of [0, 1]) {
        company.players[i].wear(this._outfit(i));
        company.sit(i);
      }
      company.clear({ x: this.sim.balls[0].x, y: this.sim.balls[0].y, angle: this.aim.angle }, true);
      company.referee.invite(company.front(who));
    }
    company.leave(1 - who, this.human);
    if (this.human) {
      this.view.turn(who);
      company.hide(who);
      const c = this.sim.balls[0];
      company.clear({ x: c.x, y: c.y, angle: this.aim.angle });
    }
  }

  /** Are there people to be seen, from the cameras in use? */
  get peopled() {
    const { view, settings } = this;
    return !!view.player && settings.players && view.rig.view === "cue" && !this.practice?.editing;
  }

  /**
   * Have the player on strike stand where this shot needs them.
   * @param {boolean} walk  they go there on foot, and get down
   */
  _come(angle, strike, walk = false) {
    const { view, sim } = this;
    const who = this.frame?.player ?? 0;
    this.person = null;
    if (!this.peopled) return;
    const p = view.turn(who);
    p.wear(this._outfit(who));
    view.company?.take(who);
    const at = { ball: { x: sim.balls[0].x, y: sim.balls[0].y, z: R }, angle, strike, balls: sim.balls, place: (...a) => view.arms._place(...a), walk, distant: !walk };
    if (p.address(at)) this.person = { who, k: walk ? 0 : 1, t: 0, seen: 1 };
    if (walk) view.company?.clear({ ...at.ball, angle });
  }

  /** The computer is choosing, or the other phone is: its player waits where
   *  the last shot was played, or gets up from the chair. */
  _wait() {
    const who = this.frame.player;
    const { view } = this;
    const { company } = view;
    if (!this.peopled || !company) return void (this.person = null);
    if (this.person?.who === who && company.at[who] === "table") return void Object.assign(this.person, { k: 0, t: 0, walk: null });
    const p = view.turn(who);
    p.wear(this._outfit(who));
    // On the way to the chair already? Then they stop there, and turn back.
    const home = company.at[who] === "leave" ? company.t[who] : null;
    this.person = { who, k: 0, t: 0, seen: 1, sit: company.k[who], home };
    company.call(who);
  }

  /** What you wear, for the television and for your portrait. */
  myOutfit() {
    return dress(this.settings);
  }
  _outfit(i) {
    if (this.match?.online) {
      if (i === this.match.seat) return this.myOutfit();
      const them = this.match.look;
      // Two of the same: one wears another waistcoat.
      return them.build === this.myOutfit().build ? { ...them, vest: them.vest === "burgundy" ? "green" : "burgundy" } : them;
    }
    if (i === 0) return this.myOutfit();
    // Somebody may have become them since the match began.
    return dressed(other(this.match.rival, this.settings.who), this.match.ai ? this.match.level : "league");
  }

  /** Down for the shot; up again, and watching, once it is played. */
  _attend(dt) {
    const { person, view } = this;
    this._around();
    const played = ["run", "pause", "await"].includes(this.state) && !!this.stroke;
    if (person && !played && this.state !== "think" && this.state !== "strike") this.person = null;
    if (!this.person || !this.peopled) {
      view.body = null;
      return;
    }
    if (played) {
      person.t += dt;
      if (person.t > this.stroke.plan.hold + 0.5) person.k = Math.max(0, person.k - dt / 1.35);
    }
    person.seen = Math.min(1, person.seen + dt / 0.35);
    if (person.sit > 0) person.sit = Math.max(0, person.sit - dt / RISE);
    // Finishing the way to the chair before turning back.
    if (person.home != null && !this.swing) {
      person.walk = person.home += dt;
      if (!(person.home < view.player.route?.time)) person.home = person.walk = null;
    }
    const { mode } = view.rig;
    const clear = !view.player.blocks || (this.state === "think" && person.k === 0);
    const show = mode === "tv" ? 1 : mode === "main" && clear ? person.seen : 0;
    const hit = this.sim.balls[(played && this.story?.hit) || 0];
    const watch = person.k < 1 ? (hit.onTable ? hit : this.sim.balls[0]) : null;
    view.body = { walk: person.walk ?? null, sit: person.sit ?? 0, rising: true, down: person.k, pull: this.pull, chalk: person.chalk ?? 0, show, far: mode === "main", watch: watch && { x: watch.x, y: watch.y } };
  }

  /** What the others in the hall look at, if they are to be seen. */
  _around() {
    const { view } = this;
    const on = !!this.frame && this.settings.players && this.state !== "menu" && view.rig.mode !== "top";
    const b = this.sim.balls;
    // The ball that was played at, once it runs; otherwise the white.
    const hit = (this.state === "run" && this.story?.hit) || 0;
    const at = b[hit].onTable ? b[hit] : b[0];
    view.around = on ? { watch: { x: at.x, y: at.y } } : null;
  }

  /** Still at the table, seeing the ball leave the tip? */
  get down() {
    return this.state === "run" && this.stroke.t < WATCH;
  }

  /** Work out, before the ball is struck, what is in store: it decides
   *  how the audience takes it. */
  _tellStory() {
    const p = this.director.out;
    this.story = { hit: p.hit, pot: null, nearest: 9, difficulty: 0 };
    if (p.hit === null) return;
    const from = this.start[p.hit];
    const goal = p.potted.find((q) => q.id === p.hit);
    if (!goal) return;
    this.story.pot = p.hit;
    // Long and thin is hard: this decides how warmly the crowd responds.
    const c = this.start[0];
    const a = Math.hypot(p.ghost.x - c.x, p.ghost.y - c.y);
    const b = Math.hypot(goal.pocket.x - from.x, goal.pocket.y - from.y);
    const turn = Math.abs(wrap(Math.atan2(from.y - p.ghost.y, from.x - p.ghost.x) - Math.atan2(p.ghost.y - c.y, p.ghost.x - c.x)));
    this.story.difficulty = Math.min(1, (a * 0.5 + b * 0.8) / 3 + turn * 0.22);
  }

  /**
   * The audience: "clap" or "sigh".
   * @param {number} level 0..1, @param {number} seconds how long hands move
   */
  react(kind, level, seconds = 1.8) {
    if (kind === "clap") {
      const long = this.sound.applause(level);
      this.view.crowd.applaud(level, Math.min(seconds, long * 0.8));
    } else {
      this.view.crowd.murmur(level);
      this.sound.sigh(level);
    }
  }

  _remember() {
    for (let i = 0; i < BALL_COUNT; i++) {
      const b = this.sim.balls[i];
      const p = this.prev[i];
      p.x = b.x;
      p.y = b.y;
      p.z = b.z;
    }
    this.prevTime = this.sim.time;
  }

  _runFrame(dt) {
    const { sim } = this;
    // Hold a finger on the screen to hurry slow balls along.
    this.clock += dt * (this.fast ? 4 : 1);
    let going = true;
    const c = sim.balls[0];
    while (going && sim.time < this.clock) {
      this._remember();
      going = sim.step() > 0;
      this.wear.roll(this.prev[0], c, sim.time - this.prevTime);
    }
    for (; this.eventAt < sim.events.length; this.eventAt++) {
      const e = sim.events[this.eventAt];
      const b = sim.balls[e.a];
      this.sound.event(e, this._pan(b.x, b.y), e.type === "pot" && this._pocketed(b));
      if (e.type === "pot") this._dropped(e.a);
    }
    const span = sim.time - this.prevTime;
    this.sync(span > 0 ? Math.min(1, Math.max(0, (this.clock - this.prevTime) / span)) : 1, dt * (this.fast ? 4 : 1));
    this._followThrough(dt);
    const { story } = this;
    if (story.hit !== null && story.pot === null) {
      const o = sim.balls[story.hit];
      for (const q of POCKETS) story.nearest = Math.min(story.nearest, Math.hypot(o.x - q.x, o.y - q.y));
    }
    if (this.cheer && (!sim.moving || sim.balls.every((b) => b.state >= POTTED || Math.hypot(b.vx, b.vy) < 0.3))) {
      this.react("clap", this.cheer, 1.2 + this.cheer);
      this.cheer = 0;
    }
    if (!going || !sim.moving) this._settled();
  }

  /** Left or right in the picture, for the ear. */
  _pan(x, y) {
    const p = this.view.project(x, y);
    return p.front ? Math.max(-1, Math.min(1, (2 * p.x) / this.view.w - 1)) : 0;
  }
  /** Count a ball into its pocket. @returns {boolean} true if it met another */
  _pocketed(b) {
    let at = 0;
    POCKETS.forEach((q, i) => Math.hypot(b.x - q.x, b.y - q.y) < Math.hypot(b.x - POCKETS[at].x, b.y - POCKETS[at].y) && (at = i));
    // Colours and the white are taken out again; reds stay in the net.
    const full = (this.nets ??= [0, 0, 0, 0, 0, 0])[at] > 0;
    if (isRed(b.id)) this.nets[at]++;
    return full;
  }

  /** What the hall should sound like just now. */
  _scene() {
    const { rig } = this.view;
    if (this.state === "menu") return "menu";
    if (this.state === "strike" || this.state === "run") return "shot";
    if (this.state === "over" || rig.intro > 0.3) return "gather";
    if (this.state === "aim" || (this.state === "think" && this.swing?.t > this.swing?.cut)) return "table";
    return "between";
  }

  /** A ball has gone down. */
  _dropped(id) {
    const { story, frame } = this;
    this.view.dirty = true;
    if (id) this.view.company?.referee.potted();
    if (id === 0) return this.react("sigh", 0.9);
    const good = !frame || this.legal.includes(id) || id === frame.nominated;
    if (!good || this.director.out.inOff) return;
    // Only for something special, and only when it is all but over: nobody
    // makes a sound while the white still has work to do.
    const level = story.pot === id ? story.difficulty : 0;
    if (level > 0.5) this.cheer = Math.min(0.8, level * 0.75);
  }

  _settled() {
    const { sim, aim } = this;
    this.wear.finish();
    // In off: it comes back clean.
    if (!sim.balls[0].onTable) this.wear.wipe();
    const ca = Math.cos(aim.angle);
    const sa = Math.sin(aim.angle);
    const start = this.start;
    const shot = POOL ? readShot8(sim.events, this.frame?.before.frozen) : readShot(sim.events, {
      touching: this.touching,
      awayFrom: (id) => (start[id].x - start[0].x) * ca + (start[id].y - start[0].y) * sa <= 0,
      onIds: this.legal,
      jumped: sim.jumped,
    });
    this.sync();
    this._drawCue(false);
    if (this.practice) return this._practiceSettled(shot);
    // Their stroke: they say how it ended.
    if (this.net && !this.stroke.mine) return this._await("done");
    this.judge(shot, this.stroke.mine);
  }

  /**
   * The referee.
   * @param {boolean} tell  the other phone, of a stroke played on this one
   * @param {object} after  the frame as the striker's phone has it
   */
  judge(shot, tell = false, after = null) {
    const { sim } = this;
    const f = this.frame;
    const balls = this.net && tell ? layout(sim.balls) : null;
    // A colour hit without being declared counts as the declared one.
    if (!POOL && f.phase === PHASE.COLOUR && !f.nominated && shot.firstHits.length) f.nominate(shot.firstHits[0]);
    const before = f.scores.slice();
    const r = f.judge(shot);
    if (after && JSON.stringify(f.save()) !== JSON.stringify(after)) f.load(after);
    if (balls) this.net.send({ t: "done", n: this.match.shots, balls, shot, after: f.save() });
    this._tally(r);
    this.sync();
    this._audience(r, before);
    if (r.foul && !r.frameOver) this.view.company?.referee.foul();
    this._feelings(r, before);
    this.ui.ruling(r, before);
    if (r.frameOver) return this._frameOver();
    if (r.respotBlack) {
      this.ui.call("Re-spotted black", `${this.name(f.player)} won the toss and plays first`);
      return this._later(1.6, () => this.beginTurn());
    }
    if (r.choices) {
      this._placeForDecision();
      if (this.human) {
        this.state = "decide";
        this._seats();
        this.ui.refresh();
        this.ui.askAfterFoul(r);
      } else if (this.net) {
        this._await("choice");
      } else {
        this._later(1.5, () => {
          const c = this.ai.chooseAfterFoul(sim, f, r);
          if (POOL) this.ui.call(this.name(f.player), pool.CHOICES[c].replace("I break", "and breaks").replace("they break", "you break"));
          else if (c !== "play") this.ui.call(c === "replace" ? "Balls replaced" : "Play again", `${this.name(f.player)} asks you to play again`);
          this.decide(c);
        });
      }
      return;
    }
    this._later(r.continues ? 0.6 : 0.9, () => this.beginTurn(), true);
  }

  /** What it does to the two of them. */
  _feelings(r) {
    const { company } = this.view;
    if (!company) return;
    const [me, them] = [company.players[r.striker], company.players[1 - r.striker]];
    if (r.frameOver) {
      const won = this.frame.winner === r.striker;
      (won ? me : them)?.feel("nod", 0.5);
      return (won ? them : me)?.feel("sink", 0.3);
    }
    const hard = this.story?.difficulty ?? 0;
    if (r.foul) return me?.feel("sink", 0.35);
    if (r.points || r.called) {
      // Credit where it is due.
      if (hard > 0.5 || (!POOL && this.frame.breakScore >= 50)) them?.feel("nod", 0.4);
    } else if ((this.story?.nearest ?? 1) < 0.09) me?.feel("shake", 0.25);
  }

  _audience(r, before) {
    if (r.frameOver) return this.react("clap", 1, 5.5);
    const f = this.frame;
    const run = f.breakScore;
    if (r.foul) this.react("sigh", 0.6);
    else if (r.points) {
      for (const mark of [50, 100, 147]) if (run >= mark && run - r.points < mark) this.react("clap", 1, 4);
    } else {
      const last = this.lastRun ?? 0;
      if (last >= 25) this.react("clap", 0.7, 2.6);
      else if (this.story?.nearest < 0.075) this.react("sigh", 0.8);
    }
    this.lastRun = r.points ? run : 0;
  }

  _placeForDecision() {
    if (!this.frame.inHand) return;
    const p = freeSpotInD(this.sim.balls, TABLE.baulkX - 0.03, -0.13, inPlace(this.frame.inHand));
    this.sim.balls[0].place(p.x, p.y);
    this.sync();
  }

  /** The person at this phone has chosen. */
  decide(choice) {
    let rack = null;
    if (POOL && choice.startsWith("rerack")) {
      // Racked here, and the same on the other phone.
      const fresh = new Sim();
      rackFrame(fresh.balls);
      rack = layout(fresh.balls);
    }
    this.net?.send({ t: "choice", c: choice, ...(rack && { balls: rack }) });
    this.decided(choice, rack);
  }
  decided(choice, rack = null) {
    if (POOL) return this._decided8(choice, rack);
    if (this.net && !this.human && choice !== "play") this.ui.call(choice === "replace" ? "Balls replaced" : "Play again", `${this.name(this.frame.player)} asks you to play again`);
    this.ui.closeSheet();
    this.frame.resolveFoul(choice);
    this.sync();
    this.beginTurn();
  }

  _decided8(choice, rack) {
    const { frame } = this;
    if (this.net && !this.human) this.ui.call(this.name(frame.player), pool.CHOICES[choice].replace("I break", "and breaks").replace("they break", "you break"));
    this.ui.closeSheet();
    const breaker = frame.resolveFoul(choice);
    if (breaker !== null && rack) {
      this.lay(rack);
      this.frame = new Rack(this.sim.balls, breaker);
      this.fresh = this.frame; // the same people, where they are
      this.aim.power = 1;
    }
    this.sync();
    this.beginTurn();
  }

  _practiceSettled(shot) {
    const p = this.practice;
    if (POOL) {
      const down = shot.potted.map((q) => q.id);
      const lost = down.includes(0) || shot.off.includes(0);
      const n = down.filter((id) => id).length;
      p.run = n && !lost ? p.run + n : 0;
      p.best = Math.max(p.best, p.run);
      p.inHand = !this.sim.balls[0].onTable;
      if (p.inHand) this.ui.note("Scratch: ball in hand");
      return this._later(0.6, () => this.beginTurn(), true);
    }
    let points = 0;
    for (const id of shot.potted) if (id) points += valueOf(id);
    p.run = points && !shot.potted.includes(0) ? p.run + points : 0;
    p.best = Math.max(p.best, p.run);
    const reds = this.sim.balls.some((b) => isRed(b.id) && b.onTable);
    const back = [...shot.potted, ...shot.off].filter((id) => isColour(id));
    // Colours come back while reds are up, and always in the single-ball drill.
    if (reds || p.layout === "black" || shot.off.length) respot(this.sim.balls, back);
    p.inHand = !this.sim.balls[0].onTable;
    if (p.inHand) this.ui.note("In off: cue ball in hand");
    this._later(0.6, () => this.beginTurn(), true);
  }

  /** @param {boolean} short a touch may cut the wait short */
  _later(seconds, fn, short = false) {
    this.state = "pause";
    this.wait = { t: seconds, fn, short };
    this.ui.refresh();
  }

  /** The player has touched the screen: don't keep them waiting. */
  hurry() {
    this.view.rig.hurry();
    if (this.wait?.short) this.wait.t = 0;
    // Seen enough of the walk: straight to the shot.
    if (this.state === "think" && this.person?.sit) this.person.sit = Math.min(this.person.sit, 0.3);
    if (this.state === "think" && this.swing?.down) this.swing.t = Math.max(this.swing.t, this.swing.down);
  }

  /* ------------------------------------------------ the other phone */

  /** Nothing to do until they have told us more. */
  _await(what) {
    this.state = "await";
    this.awaiting = what;
    this.wait = null;
    this.ui.refresh();
  }
  /** They have struck the ball: play the same stroke here. */
  theirShot(m) {
    this.view.guides.show(null);
    this.lay(m.balls);
    this.plan = null;
    if (m.on) this.frame.nominate(m.on);
    if (POOL) this.frame.call = m.call ?? null;
    this.speed = m.v;
    this.ready_ = { angle: m.a, power: m.p, side: m.s, height: m.h, elev: m.e };
  }
  /** And this is how it ended for them. */
  theirResult({ balls, shot, after }) {
    const { sim } = this;
    // Should the two differ, the balls glide the last bit.
    const far = Math.max(...balls.map((p, i) => (p && sim.balls[i].onTable ? Math.hypot(p[0] - sim.balls[i].x, p[1] - sim.balls[i].y) : !p === !sim.balls[i].onTable ? 0 : 1)));
    this.differed = far;
    const end = () => {
      this.lay(balls);
      this.judge(shot, false, after);
    };
    if (far < 0.0005 || far >= 1) return end();
    this.glide = { t: 0, from: layout(sim.balls), to: balls, end };
  }
  _glideFrame(dt) {
    const g = this.glide;
    g.t = Math.min(1, g.t + dt / 0.35);
    const k = g.t * g.t * (3 - 2 * g.t);
    g.from.forEach((p, i) => p && g.to[i] && this.sim.balls[i].place(p[0] + (g.to[i][0] - p[0]) * k, p[1] + (g.to[i][1] - p[1]) * k));
    this.sync();
    if (g.t < 1) return;
    this.glide = null;
    g.end();
  }
  /** Show where they are pointing the cue while they line up. */
  _watchAim(dt) {
    const g = this.net.glimpse;
    const { match, sim, aim } = this;
    if (!g || g.f !== match.rack || g.n !== match.shots) return;
    const c = sim.balls[0];
    let moved = false;
    if (g.b && this.inHand) {
      const p = inPlace(this.inHand)(g.b[0], g.b[1]);
      const k = 1 - Math.exp(-dt * 9);
      if (Math.hypot(p.x - c.x, p.y - c.y) > 1e-4) {
        c.place(c.x + (p.x - c.x) * k, c.y + (p.y - c.y) * k);
        this.sync();
        moved = true;
      }
    }
    const turn = wrap(g.a - aim.angle);
    if (Math.abs(turn) > 1e-5 || !this.watched) {
      aim.angle += Math.abs(turn) < 2e-4 ? turn : turn * (1 - Math.exp(-dt * 8));
      moved = true;
    }
    if (moved) {
      this.predictor.start(sim, { angle: aim.angle, power: 0.5, side: 0, height: 0, elev: 0 }, "line");
      this.watched = true;
    }
    if (this.predictor.run(4) || moved) {
      this.prediction = this.predictor.out;
      this.view.guides.show(this.prediction, false);
      this.view.dirty = true;
    }
  }
  /** Somebody gives up the frame. */
  yielded(who) {
    this.plan = this.wait = this.glide = null;
    this.ui.closeSheet();
    this.frame.concede(who);
    this.view.guides.show(null);
    if (who !== this.match.seat) this.ui.call(POOL ? "Rack conceded" : "Frame conceded", `${this.name(who)} concedes`);
    this._frameOver();
  }
  /** Ready for the next frame; it begins when both are. */
  ready(who) {
    const { match } = this;
    match.ready[who] = true;
    if (match.ready[0] && match.ready[1]) {
      if (match.seat === 0 && !this.net.again) this._onward();
      else if (match.seat === 0) this.due = true;
    } else this.ui.waitReady(match.ready[match.seat]);
  }
  _onward() {
    const { match } = this;
    if (Math.max(...match.frames) > match.bestOf / 2) Object.assign(match, { frames: [0, 0], best: [0, 0], number: 0 });
    if (match.bestOf > 1 || !match.number) match.tally = blankTally();
    match.number++;
    match.breaker = 1 - match.breaker;
    this.startFrame();
  }
  /** Their answer to the offer of a re-rack. */
  answered({ yes, n }) {
    if (n !== this.match.shots) return;
    if (!yes) return this.ui.note(`${this.name(1 - this.match.seat)} wants to play on`);
    if (this.match.seat === 0) this._again();
  }
  answer(yes) {
    this.net.send({ t: "answer", yes, n: this.match.shots });
    if (yes && this.match.seat === 0) this._again();
  }
  _again() {
    this.lastRun = 0;
    this.startFrame();
    this.ui.call("Stalemate", `Balls re-racked, ${this.name(this.match.breaker)} to break again`);
  }

  _frameOver(again = false) {
    const { match, frame } = this;
    if (!again) match.frames[frame.winner]++;
    frame.highBreak.forEach((b, i) => (match.best[i] = Math.max(match.best[i], b)));
    const need = Math.floor(match.bestOf / 2) + 1;
    const done = match.frames[frame.winner] >= need;
    this.state = "over";
    if (this.net) this.net.mark({ match: structuredClone(match), saved: { marks: [], frame: frame.save(), balls: layout(this.sim.balls) }, over: true });
    else saveMatch(null);
    this.saved = null;
    this._applaudWinner();
    this.ui.refresh();
    this.ui.frameOver({ done, winner: frame.winner });
  }

  /** Back to the chairs; the referee gives the frame. */
  _applaudWinner() {
    const { company } = this.view;
    if (!company) return;
    this.person = null;
    for (const i of [0, 1]) company.leave(i, false);
    company.referee.finish(company.front(this.frame.winner));
  }

  nextFrame() {
    if (this.net) {
      this.net.send({ t: "ready" });
      return this.ready(this.match.seat);
    }
    if (this.match.bestOf > 1) this.match.tally = blankTally();
    this.match.number++;
    this.match.breaker = 1 - this.match.breaker;
    this.startFrame();
  }

  /**
   * Stalemate. In the rules the referee offers a fresh start when neither
   * player can make progress; scores are wiped and the same player breaks.
   * The computer agrees once six strokes running have scored nothing.
   */
  offerRerack() {
    const { frame, match } = this;
    if (!frame || frame.over || !["aim", "decide"].includes(this.state)) return;
    if (this.net) {
      if (!this.human || this.state !== "aim") return this.ui.note("Offer it when it is your shot");
      this.net.send({ t: "rerack", n: match.shots });
      return this.ui.note(`${this.name(1 - match.seat)} has been asked`);
    }
    let quiet = 0;
    for (let i = frame.log.length - 1; i >= 0 && !frame.log[i].points; i--) quiet++;
    if (match.ai && quiet < 6) return this.ui.note("The computer wants to play on");
    this.lastRun = 0;
    this.startFrame();
    this.ui.call("Stalemate", `Balls re-racked, ${this.name(match.breaker)} to break again`);
  }

  concede() {
    if (!this.frame || this.frame.over || this.state === "over") return;
    if (this.net) {
      this.net.send({ t: "concede" });
      return this.yielded(this.match.seat);
    }
    this.plan = null;
    this.frame.concede(this.match.ai ? 0 : this.frame.player);
    this.view.guides.show(null);
    this._frameOver();
  }

  /* --------------------------------------------------------- computer */

  _thinkFrame(dt) {
    this.thinkTime += dt;
    if (this.plan === "wait") return this._watchAim(dt);
    if (this.plan === "concede") {
      if (this.thinkTime < 1.2) return;
      this.plan = null;
      this.ui.call(POOL ? "Rack conceded" : "Frame conceded", `${this.name(this.frame.player)} concedes`);
      this.frame.concede();
      return this._frameOver();
    }
    if (this.plan) {
      const until = performance.now() + 9;
      if (this.thinkTime > 3.5) this.ai.late = true;
      do {
        const r = this.plan.next();
        if (r.done) {
          this.plan = null;
          const c = r.value;
          if (c.place) {
            const p = freeSpotInD(this.sim.balls, c.place.x, c.place.y, inPlace(this.inHand));
            this.sim.balls[0].place(p.x, p.y);
            this.sync();
          }
          if (this.frame.mustNominate) this.frame.nominate(c.nominate);
          if (POOL) this.frame.call = c.call ?? null;
          this.ready_ = c;
          break;
        }
      } while (performance.now() < until);
      return;
    }
    if (this.ready_) {
      // On their feet first.
      if (this.person?.sit > 0.03) return;
      const c = this.ready_;
      this.ready_ = null;
      this._go(c);
    }
    // Walk round to the line, settle, and play.
    const s = this.swing;
    s.t += dt;
    if (this.person) return this._approach(s, dt);
    const k = Math.min(1, s.t / 0.9);
    const e = k * k * (3 - 2 * k);
    const c = this.choice;
    this.aim.angle = s.from + s.turn * e;
    this.aim.power = c.power;
    this.cue = { side: c.side * e, height: c.height * e, elev: c.elev * e, limited: false };
    this.pull = 0.03 + 0.12 * c.power * e;
    this._drawCue();
    if (s.t > 1.35 && this.thinkTime > 1.5) {
      this.aim.angle = c.angle;
      this.cue = { side: c.side, height: c.height, elev: c.elev, limited: false };
      this.play();
    }
  }

  /** They know what to play: up to the table. */
  _go(c) {
    this.choice = c;
    this.swing = { t: 0, from: this.aim.angle, turn: wrap(c.angle - this.aim.angle), cut: 0 };
    const stood = this.person;
    this._come(c.angle, { side: c.side, height: c.height, elev: c.elev }, true);
    if (this.person) this._plan(stood);
    if (this.view.rig.mode !== "main") this.view.rig.cut();
    this.ui.refresh();
  }

  /** The computer's turn as a timetable, in seconds from now. */
  _plan(stood) {
    const s = this.swing;
    // Online the stroke has been played already: only the end of the walk.
    const pace = PACES[this.net ? "quick" : this.settings.pace] ?? PACES.normal;
    const still = matchMedia("(prefers-reduced-motion:reduce)").matches;
    const long = this.view.player.route?.time ?? 0;
    this.person.seen = stood?.seen ?? 0;
    // On an upright phone they may be out of the picture to begin with: start
    // where they come into it, and never chalk where nobody can see.
    const from = this._enters(long);
    // Somebody in the way is another reason to stop and chalk.
    const wait = this.view.company?.crossing(this.frame.player);
    s.chalk = !still && from === 0 && (wait || Math.random() < pace.chalk) ? CHALK : 0;
    s.from = this.settings.closeups ? Math.min(from, Math.max(0, long - pace.near)) : 0;
    // The main camera follows the start of the walk; the close-up the end.
    const wide = still || !this.settings.closeups ? 0 : Math.min(pace.wide, Math.max(0, long - pace.near - s.from));
    s.near = Math.min(long, still ? 0 : this.settings.closeups ? pace.near : long);
    s.cut = s.chalk + wide;
    s.skip = long - s.near - wide; // what is left out
    s.arrive = s.cut + s.near;
    s.down = Math.max(s.cut, s.arrive - 0.3); // they lean in on the last step
    s.swings = Math.min(pace.swings, this.settings.swings);
    s.play = s.down + DOWN * 0.94 + s.swings * FEATHER.time + 0.12;
  }

  /** Seconds into the walk at which the main camera first sees them. */
  _enters(long) {
    const { player, w } = this.view;
    if (this.view.rig.mode !== "main") return 0;
    const inside = (x, y) => {
      const p = this.view.project(x, y, 0.2);
      return p.front && p.x > w * 0.02 && p.x < w * 0.98;
    };
    if (inside(player.now.x, player.now.y)) return 0;
    for (let t = 0; t < long; t += 0.15) {
      const { hips } = player.route.pose(t);
      if (inside(player.place.X(...hips), player.place.Y(...hips))) return Math.max(0, t - 0.2);
    }
    return long;
  }

  /** Chalk, walk round, step in, get down, and play. */
  _approach(s, dt) {
    const c = this.choice;
    const { person, view } = this;
    const { route } = view.player;
    const t = s.t - s.chalk;
    const was = person.walk ?? 0;
    person.walk = route ? Math.max(0, s.t < s.cut ? t + s.from : t + s.skip) : null;
    if (route && person.walk > was && route.heard(was, person.walk) && s.t !== s.cut) {
      const { x, y } = view.player.now;
      this.sound.step(this._pan(x, y), view.rig.mode === "tv" ? 1 : 0.6);
    }
    // Hands go up to the tip, work for a second, and come down again.
    const h = s.chalk ? Math.min(1, s.t / 0.45, Math.max(0, s.chalk - s.t) / 0.4) : 0;
    person.chalk = h > 0 ? h : 0;
    if (h > 0.8 && !s.heard) {
      s.heard = true;
      this.sound.chalk();
    }
    person.k = Math.min(1, Math.max(0, (s.t - s.down) / DOWN));
    this.aim.angle = c.angle;
    this.aim.power = c.power;
    this.cue = { side: c.side, height: c.height, elev: c.elev, limited: false };
    const swinging = Math.min(s.swings * FEATHER.time, Math.max(0, s.t - s.down - DOWN * 0.94));
    this.pull = waiting(c.power) + feather(swinging, c.power);
    this._drawCue();
    if (s.t >= s.play) this.play();
  }

  /* ------------------------------------------------------------ frame */

  /** Work out the real cue position and the aim guide. */
  resolve() {
    const { aim, sim } = this;
    this.cue = resolveCue(sim.balls, aim.angle, aim.side, aim.height, aim.elev);
    const shot = { angle: aim.angle, power: aim.power, ...this.cue };
    const p = this.predictor.start(sim, shot, GUIDE[this.settings.guide]);
    this.predictor.run(6);
    this.prediction = p;
    const f = this.frame;
    if (f?.mustNominate && !this.locked && p.firstHit && f.nominated !== p.firstHit) {
      const can = f.nominations().includes(p.firstHit) || f.ballsOn().includes(p.firstHit);
      f.nominate(can ? p.firstHit : null);
      this.ui.refresh();
    }
    if (POOL && f) {
      const { guide } = this.settings;
      // The guide may be shorter than what the referee has to hear.
      this.named = guide === "full" ? p : this.caller.start(sim, shot, "both");
      if (guide !== "full") this.caller.run(4);
      this._name();
    }
    const wrong = f && p.firstHit && !f.legalFirst().includes(p.firstHit);
    const into =
      this.touching.length &&
      this.touching.some((id) => {
        const t = sim.balls[id];
        const c = sim.balls[0];
        return (t.x - c.x) * Math.cos(aim.angle) + (t.y - c.y) * Math.sin(aim.angle) > 0;
      });
    this.warn = wrong || !!(f && into);
    this._showGuide();
    this.aimDirty = false;
    this.ui.controls();
  }

  _showGuide() {
    this.view.guides.show(this.practice?.editing ? null : this.prediction, this.warn);
    this.view.dirty = true;
  }

  _drawCue(visible = true, leave = 0) {
    const ball = this.state === "run" || this.state === "strike" ? this.stroke.ball : this.sim.balls[0];
    const angle = this.aim.angle + this.turning.x;
    // As it lies in the hands: over the timber, and never in it.
    const strike = visible ? lying(ball, angle, this.cue, this.sim.balls) : this.cue;
    if (visible && this.pull < 0) this.pull = Math.max(this.pull, -room(ball, angle, strike, this.sim.balls));
    this.view.setCue(ball, angle, strike, this.pull, visible, leave);
    const mine = visible && this.human && !this.practice?.editing && this.state !== "menu";
    this.view.arms.aim(mine ? { ball: { x: ball.x, y: ball.y, z: ball.z }, angle, strike, pull: this.pull, balls: this.sim.balls } : null);
    this.view.dirty = true;
  }

  /** Copy (interpolated) positions to the renderer. */
  sync(k = 1, spinTime = 0) {
    for (let i = 0; i < BALL_COUNT; i++) {
      const b = this.sim.balls[i];
      const p = this.prev[i];
      const s = this.show[i];
      s.x = k < 1 ? p.x + (b.x - p.x) * k : b.x;
      s.y = k < 1 ? p.y + (b.y - p.y) * k : b.y;
      s.z = k < 1 ? p.z + (b.z - p.z) * k : b.z;
      s.wx = b.wx;
      s.wy = b.wy;
      s.wz = b.wz;
      s.state = b.state;
    }
    this.view.balls.update(this.show, spinTime);
    this.view.dirty = true;
  }

  /** Lining up: the cue waits, further back for more power. */
  _ready(dt) {
    let busy = this.rest.to(waiting(this.aim.power), 0.09, dt);
    busy = this.turning.to(0, 0.2, dt) || busy;
    // Once down on the shot, a couple of practice swings. Any touch ends them.
    const { rig } = this.view;
    let swing = 0;
    if (this.practise >= 0 && this.human && rig.addressing && rig.stance === 0) {
      if (rig.rush || this.practise >= this.settings.swings * FEATHER.time) this.practise = -1;
      else {
        this.practise += dt;
        swing = feather(this.practise, this.aim.power);
      }
      busy = true;
    }
    this.pull += (this.rest.x + swing - this.pull) * (swing || this.practise >= 0 ? 1 : 1 - Math.exp(-dt * 22));
    if (Math.abs(this.pull - this.rest.x) < 2e-4 && !swing) this.pull = this.rest.x;
    else busy = true;
    if (busy || this.view.dirty) this._drawCue(!this.practice?.editing);
  }

  /* ---------------------------------------------------------- replay */

  /** Is there a shot to look at again, and is this a moment for it? */
  get canReplay() {
    return !POOL && !!this.last && !!this.frame && ["aim", "think", "decide"].includes(this.state);
  }
  /** @param {function} state  told "playing" and "done" */
  watch(state) {
    if (!this.canReplay || this.replay) return;
    this.paused = true;
    this.replay = new Replay(this, this.last, { state });
  }
  /** And back to the table. */
  unwatch() {
    if (!this.replay) return;
    this.replay.end();
    this.replay = null;
    this.paused = false;
    this.aimDirty = true;
    this.view.dirty = true;
    this.updateHand();
    if (this.state === "think") {
      // They were thinking, or on their way: they set off again.
      const c = this.swing ? this.choice : this.ready_;
      this.person = this.swing = null;
      this._wait();
      this.ready_ = c;
    } else if (this.human) this.view.turn(this.frame.player);
  }

  tick(dt) {
    if (this.replay) return this.replay.tick(dt);
    if (this.net && this.match && !this.paused) {
      this.net.feed();
      if (this.due) (this.due = false), this._onward();
      if (this.state === "aim" && this.human) this.net.show(performance.now(), this.aim, this.sim.balls[0], this.inHand);
    }
    if (POOL && (!this.paused || this.net)) this._runClock(dt);
    if (!this.paused) {
      if (this.state === "aim") {
        if (this.aimDirty) this.resolve();
        else {
          const more = this.predictor.run(6);
          if (more) this._showGuide();
          if (POOL && this.frame && (this.settings.guide === "full" ? more : this.caller.run(4))) this._name();
        }
        this._ready(dt);
      } else if (this.state === "strike") this._strikeFrame(dt);
      else if (this.state === "run") this._runFrame(dt);
      else if (this.state === "think") this._thinkFrame(dt);
      else if (this.state === "pause" && this.wait) {
        this.wait.t -= dt * (this.fast ? 4 : 1);
        if (this.wait.t <= 0) {
          const { fn } = this.wait;
          this.wait = null;
          fn();
        }
      } else if (this.state === "await" && this.glide) this._glideFrame(dt);
      else if (this.state === "menu") this._drawCue(false);
    }
    const rig = this.view.rig;
    // Once the ball is on its way, the main camera has it until play resumes.
    const running = ["run", "pause", "await"].includes(this.state);
    // The computer thinks and walks round in the main camera, and gets down in
    // close-up.
    const wide = (this.state === "think" && (!this.swing || this.swing.t < this.swing.cut)) || !this.settings.closeups;
    const watching = !this.human && ["think", "strike", "run", "pause", "await"].includes(this.state) ? (wide ? "main" : "tv") : "cue";
    rig.aim({
      mode: this.state === "over" ? "over" : running && this.settings.after !== "cue" && !this.down ? (this.settings.after === "top" ? "top" : "main") : watching,
      cue: running && this.stroke ? this.stroke.ball : this.sim.balls[0].onTable ? this.sim.balls[0] : this.stroke?.ball ?? this.sim.balls[0],
      angle: this.aim.angle + this.turning.x,
      elev: this.cue.elev,
      person: this.person ? this.view.player : null,
    });
    this._attend(dt);
    this.sound.setScene(this._scene());
    this.sound.breathe(dt);
  }
}

const clampX = (x) => {
  const m = TABLE.HL - R;
  return Math.max(-m, Math.min(m, x));
};
const clampY = (y) => {
  const m = TABLE.HW - R;
  return Math.max(-m, Math.min(m, y));
};
