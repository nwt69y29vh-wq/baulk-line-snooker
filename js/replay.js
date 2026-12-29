/**
 * replay.js: the last shot once more, as television would show it. The stroke
 * is played again on a table of its own, with the same physics, so what you
 * see is what happened: first the player, close to; then the whole table from
 * the main camera; and if a ball went down, its last moments slowly, from
 * behind the pocket. The match itself waits, untouched.
 */
import { BALL, BALL_COUNT } from "./config.js";
import { POCKETS } from "./physics/geometry.js";
import { Sim, POTTED } from "./physics/engine.js";
import { FEATHER, feather, planStroke, waiting } from "./stroke.js";
import { lying, room } from "./render/lie.js";

const { R } = BALL;
const SLOW = 0.35;
/** Seconds round a pot that are shown from the pocket, and how fast they run. */
const BEFORE = 0.8;
const AFTER = 0.3;
const POT = 0.42;
/** Practice swings to begin with, then the stroke. */
const LEAD = FEATHER.time + 0.25;

export class Replay {
  /**
   * @param {object} game
   * @param {object} shot  { who, balls, angle, power, speed, cue }
   * @param {object} on    { state(name) } playing | done
   */
  constructor(game, shot, on) {
    this.game = game;
    this.shot = shot;
    this.on = on;
    this.slow = false;
    this.sim = new Sim();
    this.sim.muRoll = game.sim.muRoll;
    this.show = Array.from({ length: BALL_COUNT }, () => ({ x: 0, y: 0, z: R, wx: 0, wy: 0, wz: 0, state: POTTED }));
    this.prev = Array.from({ length: BALL_COUNT }, () => ({ x: 0, y: 0, z: R }));
    this._scout();
    const { view } = game;
    const { rig, company } = view;
    this.kept = { view: rig.view, at: company && [...company.at], person: game.person };
    rig.view = "cue";
    view.guides.show(null);
    view.guides.setHand(null);
    if (company) {
      // Whoever is not playing sits, as they did.
      const other = 1 - shot.who;
      if (company.at[other] !== "hidden" || game.frame) company.sit(other);
    }
    this.begin();
  }

  _lay() {
    const { sim, shot } = this;
    shot.balls.forEach((p, i) => {
      const b = sim.balls[i];
      if (p) return b.place(p[0], p[1]);
      b.stop();
      b.state = POTTED;
    });
    sim.events.length = 0;
    sim.time = 0;
  }
  _strike() {
    const { angle, speed, cue } = this.shot;
    this.sim.strike(angle, speed, cue.side, cue.height, cue.elev);
  }
  /** Play it through once unseen, to know what is worth showing. */
  _scout() {
    this._lay();
    this._strike();
    this.sim.run();
    const pot = this.sim.events.find((e) => e.type === "pot" && e.a);
    this.pot = pot ? { t: pot.t, pocket: POCKETS.find((p) => p.id === pot.b) ?? POCKETS[pot.b] } : null;
  }

  /** From the top. */
  begin() {
    const { game, shot } = this;
    const { view } = game;
    this._lay();
    this.phase = "address";
    this.t = 0;
    this.clock = 0;
    this.eventAt = 0;
    this.pull = waiting(shot.power);
    this.plan = planStroke(this.pull, shot.power, shot.speed);
    const c = this.sim.balls[0];
    this.ball = { x: c.x, y: c.y, z: R };
    this.person = null;
    if (view.player && game.settings.players) {
      const p = view.turn(shot.who);
      p.wear(game.frame ? game._outfit(shot.who) : game.myOutfit());
      view.company?.take(shot.who);
      if (p.address({ ball: this.ball, angle: shot.angle, strike: shot.cue, balls: this.sim.balls, place: (...a) => view.arms._place(...a) })) this.person = { k: 1 };
      view.company?.clear({ ...this.ball, angle: shot.angle }, true);
    }
    this._remember();
    this._sync();
    view.rig.clock = 0;
    view.rig.cut();
    this.on.state("playing");
  }

  _remember() {
    this.sim.balls.forEach((b, i) => Object.assign(this.prev[i], { x: b.x, y: b.y, z: b.z }));
    this.prevTime = this.sim.time;
  }
  _sync(k = 1, dt = 0) {
    this.sim.balls.forEach((b, i) => {
      const [p, s] = [this.prev[i], this.show[i]];
      for (const a of ["x", "y", "z"]) s[a] = p[a] + (b[a] - p[a]) * k;
      s.wx = b.wx;
      s.wy = b.wy;
      s.wz = b.wz;
      s.state = b.state;
    });
    this.game.view.balls.update(this.show, dt);
    this.game.view.dirty = true;
  }

  tick(real) {
    const { game, sim, shot, pot } = this;
    const { view, sound } = game;
    // Which camera, and how fast.
    const near = pot && this.phase === "run" && this.clock > pot.t - BEFORE && this.clock < pot.t + AFTER;
    const dt = real * (near ? POT * (this.slow ? 0.6 : 1) : this.slow ? SLOW : 1);
    this.t += dt;
    if (this.phase === "address") {
      const s = this.t - LEAD;
      this.pull = s < 0 ? waiting(shot.power) + feather(Math.min(this.t, FEATHER.time), shot.power) : this.plan.at(s);
      if (s >= this.plan.hit) {
        this.phase = "run";
        this.clock = s - this.plan.hit;
        this.after = this.clock;
        this._strike();
      }
    } else if (this.phase === "run") {
      this.clock += dt;
      this.after += dt;
      let going = true;
      while (going && sim.time < this.clock) {
        this._remember();
        going = sim.step() > 0;
      }
      for (; this.eventAt < sim.events.length; this.eventAt++) {
        const e = sim.events[this.eventAt];
        const b = sim.balls[e.a];
        sound.event(e, game._pan(b.x, b.y), false);
      }
      const span = sim.time - this.prevTime;
      this._sync(span > 0 ? Math.min(1, Math.max(0, (this.clock - this.prevTime) / span)) : 1, dt);
      this.pull = this.plan.follow(this.after);
      if (!going || !sim.moving) {
        this.phase = "end";
        this.t = 0;
      }
    } else if (this.phase === "end" && this.t > 0.9) {
      this.phase = "done";
      this.on.state("done");
    }
    this._person(dt);
    this._camera(near);
    sound.setScene(this.phase === "done" ? "between" : "shot");
    sound.breathe(real);
  }

  _person(dt) {
    const { game, shot, person } = this;
    const { view } = game;
    const played = this.phase !== "address";
    if (person && played && this.after > this.plan.hold + 0.5) person.k = Math.max(0, person.k - dt / 1.35);
    const c = this.sim.balls[0];
    view.body = person ? { walk: null, sit: 0, down: person.k, pull: this.pull, chalk: 0, show: 1, far: played, watch: person.k < 1 ? { x: c.x, y: c.y } : null } : null;
    view.around = game.frame && game.settings.players ? { watch: { x: c.x, y: c.y } } : null;
    // The cue alone, if nobody is there to hold it.
    const strike = lying(this.ball, shot.angle, shot.cue, this.sim.balls);
    if (this.pull < 0) this.pull = Math.max(this.pull, -room(this.ball, shot.angle, strike, this.sim.balls));
    view.setCue(this.ball, shot.angle, strike, this.pull, !person && !played, 0);
    view.arms.aim(null);
  }
  _camera(near) {
    const { game, pot, shot } = this;
    const { rig, player } = game.view;
    const cue = { x: this.ball.x, y: this.ball.y };
    const early = this.phase === "address" || (this.phase === "run" && this.after < 0.16);
    if (near) {
      const p = pot.pocket;
      // Behind the pocket and a little to one side, over the leather.
      const [ox, oy] = [p.ox, p.oy];
      return rig.aim({ mode: "spot", eye: [p.x + ox * 0.62 - oy * 0.16, p.y + oy * 0.62 + ox * 0.16, 0.46], at: [p.x - ox * 0.24, p.y - oy * 0.24, 0], lens: rig.portrait ? 52 : 36, cue, angle: shot.angle, elev: 0 });
    }
    rig.aim({ mode: early ? "tv" : "main", cue, angle: shot.angle, elev: shot.cue.elev, person: this.person ? player : null });
  }

  /** Back to the match, exactly as it was left. */
  end() {
    const { game, kept } = this;
    const { view } = game;
    const { rig, company } = view;
    rig.view = kept.view;
    view.body = null;
    view.setCue(this.ball, 0, this.shot.cue, 0.05, false);
    if (company)
      for (const i of [0, 1]) {
        const was = kept.at[i];
        if (was === "hidden") company.hide(i);
        else company.sit(i);
      }
    game.sync();
    rig.cut();
  }
}
