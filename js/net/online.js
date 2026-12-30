/**
 * online.js: one match on two phones.
 *
 * Whoever plays a stroke is right about it. Their phone sends the stroke as the
 * tip meets the ball, and the outcome when the balls have stopped; the other
 * phone plays the same stroke with the same physics, and then makes sure that
 * it ended the same. Decisions, new frames and concessions are notes too.
 *
 * Everything since the last turn began is kept with the position it began
 * from. A phone that was closed goes through it again and is where it was.
 */
import { CAST, dress } from "../cast.js";
import { BALL_COUNT } from "../config.js";
import { GAME, POOL } from "../which.js";
import { readShot } from "../rules.js";
import { readShot8 } from "../rules8.js";
import { Link, canLink, gameOf, newCode, readCode, CODE_LENGTH } from "./link.js";

export { canLink, gameOf, readCode, CODE_LENGTH };
/** Phones that would not agree about a stroke must not play each other. */
const PROTOCOL = POOL ? 81 : 1;
const KEPT = "baulkline.online.v1";
const DAYS = 3;

const read = () => {
  try {
    const s = JSON.parse(localStorage.getItem(KEPT));
    return s && Date.now() - s.at < DAYS * 864e5 ? s : null;
  } catch {
    return null;
  }
};
const write = (s) => {
  try {
    if (s) localStorage.setItem(KEPT, JSON.stringify(s));
    else localStorage.removeItem(KEPT);
  } catch {
    /* no room, or private browsing: a restart cannot be made good */
  }
};
/** A match that can be gone back to. */
export const keptMatch = () => {
  const s = read();
  return s?.state && s.them ? { name: s.them.name, game: s.game ?? "snooker", scores: s.state.saved?.frame.scores ?? s.state.match.frames } : null;
};
export const dropMatch = () => write(null);

const clean = (s, long) => (typeof s === "string" ? s.replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, long) : "");
/** What the other phone says about its player, as far as we understand it. */
const person = (o) => {
  const look = {};
  for (const k of ["skin", "shirt", "vest", "hair", "build", "hand"]) look[k] = clean(o?.look?.[k], 10);
  if (!["reid", "jet", "cass", "you"].includes(look.build)) look.build = "you";
  if (look.hand !== "left") look.hand = "right";
  const name = clean(o?.name, 14);
  return { name: name && name.toLowerCase() !== "you" ? name : "Your friend", look };
};
/** Numbers where there should be numbers: a garbled note must not stop a match. */
const sound = (m) =>
  (!m.balls || (Array.isArray(m.balls) && m.balls.length === BALL_COUNT && m.balls.every((p) => p === 0 || (Array.isArray(p) && p.length === 2 && p.every(Number.isFinite))))) &&
  (m.t !== "shot" || (m.balls && [m.a, m.p, m.v, m.s, m.h, m.e].every(Number.isFinite))) &&
  (m.t !== "done" || (m.balls && m.shot && m.after));
const layout = (balls) => balls.map((b) => (b.onTable ? [b.x, b.y] : 0));

export class Online {
  /**
   * @param {object} game
   * @param {object} on  { status(state, name), begun(), trouble(kind) }
   */
  constructor(game, on) {
    this.game = game;
    this.on = on;
    this.log = []; // since this turn began: { mine, note }
    this.used = 0; // how many of them the table has seen
    this.state = null; // the match, and how the table was as the turn began
    this.them = null;
    this.glimpse = null;
    this.shown = "";
  }

  /* ------------------------------------------------------ getting there */

  create() {
    this.side = 0;
    this.code = newCode();
    this._link();
    return this.code;
  }
  join(code) {
    this.side = 1;
    this.code = code;
    this._link();
    this._greet("hello");
  }
  /** Back to a match that was going on. @returns false if there is none */
  rejoin() {
    const s = read();
    if (!s?.state || (s.game ?? "snooker") !== GAME) return false;
    Object.assign(this, { side: s.side, code: s.code, them: s.them, state: s.state, log: s.log, used: 0 });
    this._link(s.memory);
    this._restore();
    return true;
  }
  _greet(t, more = {}) {
    const s = this.game.settings;
    this.link.send({ t, v: PROTOCOL, name: s.me || CAST[s.who]?.name || "", look: dress(s), ...more });
  }

  _link(memory) {
    this.link = new Link({
      code: this.code,
      side: this.side,
      memory,
      heard: (m) => this._heard(m),
      overheard: (m) => (this.glimpse = m),
      news: (s) => this._news(s),
      keep: () => this.keep(),
    });
    this.link.open().catch((e) => {
      console.warn("No online play:", e);
      this.on.trouble("none");
    });
  }
  _news(s) {
    if (s === "full") return this.on.trouble("full");
    this.near = s === "together";
    this.on.status(s, this.them?.name);
  }

  keep() {
    if (this.link && this.state && !this.over) write({ at: Date.now(), game: GAME, side: this.side, code: this.code, them: this.them, state: this.state, log: this.log, memory: this.link.memory });
  }

  /** Away from the table. @param {boolean} forGood  the match is not kept */
  leave(forGood) {
    if (forGood) {
      if (this.link.memory.peer) this.link.send({ t: "bye" });
      this.over = true;
      write(null);
    } else this.keep();
    this.link.close();
    this.link.news = this.link.heard = () => {};
  }

  /* -------------------------------------------------------------- notes */

  _heard(m) {
    if (!m || typeof m.t !== "string") return;
    const { game } = this;
    if (m.t === "hello" || m.t === "welcome") {
      if (m.v !== PROTOCOL) {
        if (m.t === "hello") this._greet("welcome");
        return this.on.trouble("version");
      }
      this.them = person(m);
      if (m.t === "hello") {
        if (!this.state) game.newMatch({ mode: "online", net: this, seat: 0, ...this.terms });
        // Everything a phone needs that knows nothing: the match as this turn
        // began, and what has happened since.
        else {
          for (const match of [game.match, this.state.match]) if (match) (match.look = this.them.look), (match.names[1] = this.them.name);
          game.ui.refresh();
        }
        const { saved } = this.state;
        this._greet("welcome", { state: { ...this.state, saved: { ...saved, marks: [] } }, since: this.log.map((e) => ({ mine: !e.mine, note: e.note })) });
      } else if (m.state) {
        this.log = Array.isArray(m.since) ? m.since : [];
        this.used = 0;
        const { match } = m.state;
        this.state = { ...m.state, match: { ...match, seat: 1, names: [this.them.name, "You"], look: this.them.look } };
        this._restore();
      }
      this.keep();
      this.on.begun();
      return;
    }
    if (m.t === "bye") {
      this.gone = true;
      return this.on.trouble("gone");
    }
    if (!sound(m)) return;
    this.log.push({ note: m });
    this.keep();
  }

  /** Tell the other side something that has just been done at this table. */
  send(note) {
    if (this.again) return; // they know: we are only going through it again
    note.f = this.game.match.rack;
    this.log.splice(this.used++, 0, { mine: true, note });
    this.link.send(note);
    this.keep();
  }
  /** A turn begins: this is where a phone goes back to. */
  mark(state) {
    this.state = state;
    this.log = this.log.slice(this.used).filter((e) => !e.gone);
    this.used = 0;
    this.keep();
  }

  _restore() {
    this.game.match = null;
    this.game.restore(this.state, this);
  }

  /* ------------------------------------------------------- at the table */

  /** Take what has arrived, as far as the table is ready for it. */
  feed() {
    const { game } = this;
    for (let i = 0; i < 40; i++) {
      const e = this.log[this.used];
      if (!e) return;
      if (e.gone || (e.note.t !== "frame" && e.note.f !== game.match.rack)) {
        this.used++;
        continue;
      }
      this.again = !!e.mine;
      const taken = this._take(e.note, !!e.mine);
      this.again = false;
      if (!taken) return;
      // `mark` may have cut the log at a new turn.
      if (this.log[this.used] === e) this.used++;
      this.keep();
    }
  }
  /** @returns {boolean} false to leave it for later */
  _take(m, mine) {
    const { game } = this;
    const { state, frame, match } = game;
    const seat = mine ? match.seat : 1 - match.seat;
    // Given up while a stroke was under way: how that ended no longer matters.
    if (frame.over && ["shot", "done", "choice", "timeout", "rerack", "answer"].includes(m.t)) return true;
    switch (m.t) {
      case "frame":
        this.used++;
        game.startFrame(m);
        return true;
      case "concede":
        if (frame.over) return true;
        this.used++;
        game.yielded(seat);
        return true;
      case "ready":
        if (state !== "over") return false;
        this.used++;
        game.ready(seat);
        return true;
      case "shot": {
        if (state !== (mine ? "aim" : "think") || m.n !== match.shots + 1) return m.n <= match.shots;
        const at = this.log.findIndex((e, i) => i > this.used && e.note.t === "done" && e.note.n === m.n && !!e.mine === mine);
        const done = at < 0 ? null : this.log[at];
        // Our own, from before this phone was closed; or we are a stroke or
        // more behind: no need to watch it.
        if (mine || (done && at < this.log.length - 1)) {
          if (!done && !mine) return false;
          if (done) done.gone = true;
          this.used++;
          this._repeat(m, done?.note);
          return true;
        }
        this.used++;
        game.theirShot(m);
        return true;
      }
      case "done":
        if (state !== "await" || m.n !== match.shots) return m.n < match.shots;
        this.used++;
        game.theirResult(m);
        return true;
      case "choice":
        if (state !== (mine ? "decide" : "await")) return false;
        this.used++;
        game.decided(m.c, m.balls);
        return true;
      case "timeout":
        if (state !== (mine ? "aim" : "think") || m.n !== match.shots) return m.n < match.shots;
        this.used++;
        game.timeUp(false);
        return true;
      case "rerack":
        if (mine) return true;
        if (!["aim", "think", "decide", "await"].includes(state)) return false;
        this.used++;
        if (m.n === match.shots) this.on.asked(m);
        return true;
      case "answer":
        this.used++;
        if (!mine) game.answered(m);
        return true;
      default:
        return true; // from a newer version: nothing that matters here
    }
  }

  /** A stroke nobody needs to see: straight to how it ended. */
  _repeat(m, done) {
    const { game } = this;
    const { sim, frame } = game;
    game.lay(m.balls);
    if (m.on) frame.nominate(m.on);
    if (POOL) frame.call = m.call ?? null;
    game.match.shots = m.n;
    const { touching, start, legal } = game.before(m);
    if (!done) {
      sim.events.length = 0;
      sim.time = 0;
      sim.strike(m.a, m.v, m.s, m.h, m.e);
      sim.run();
      const [ca, sa] = [Math.cos(m.a), Math.sin(m.a)];
      const shot = POOL ? readShot8(sim.events, frame.before.frozen) : readShot(sim.events, { touching, awayFrom: (id) => (start[id].x - start[0].x) * ca + (start[id].y - start[0].y) * sa <= 0, onIds: legal, jumped: sim.jumped });
      // They have not been told yet.
      this.again = false;
      game.judge(shot, true);
    } else {
      game.lay(done.balls);
      game.judge(done.shot, false, done.after);
    }
  }

  /** While lining up: where the cue points, a few times a second. */
  show(now, aim, white, inHand) {
    if (now - (this.showed ?? 0) < 220) return;
    const s = `${aim.angle.toFixed(4)} ${aim.power} ${inHand ? white.x.toFixed(3) + white.y.toFixed(3) : ""}`;
    if (s === this.shown && now - this.showed < 3000) return;
    this.showed = now;
    this.shown = s;
    const { match } = this.game;
    this.link.whisper({ f: match.rack, n: match.shots, a: aim.angle, p: aim.power, b: inHand ? [white.x, white.y] : 0 });
  }
}
export { layout };
