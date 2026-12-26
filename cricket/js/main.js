/**
 * main.js: runs the game. Holds the clock of the ball in play, moves from
 * run-up to delivery to television and back, and passes news between the
 * simulation, the stage, the sound and the interface.
 */
import * as THREE from "../vendor/three.min.js";
import { CREASE, OUTFIELDS, PITCH, PITCHES, WEATHERS } from "./config.js";
import { clamp, ramp, seeded, smooth } from "./core/vec.js";
import * as store from "./core/store.js";
import { LOFT_FROM, play as strike, strokesFor } from "./game/batting.js";
import { BOWLERS, attack, deliver, describe } from "./game/bowling.js";
import { FIELDS, setField } from "./game/fielding.js";
import { Match, TOUR, surprise } from "./game/match.js";
import { TEAMS } from "./game/teams.js";
import { ballAt, rule } from "./game/umpire.js";
import { call, tell } from "./game/words.js";
import { environment } from "./physics/ball.js";
import { aim, clockOf, cut, mainView } from "./render/director.js";
import { Stage } from "./render/stage.js";
import * as sound from "./audio/sound.js";
import { Swipe } from "./ui/input.js";
import { UI } from "./ui/ui.js";

const { settings, custom, practice, records, tour, keep } = store;
const $ = (id) => document.getElementById(id);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const paint = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));

class Game {
  constructor() {
    this.stage = new Stage($("ground"));
    this.ui = new UI({
      go: (w) => this.go(w), stop: (i) => this.tourStop(i), click: () => (sound.wake(), sound.click()),
      preview: () => this.preview(), changed: (page, key) => this.changed(page, key),
      pause: () => this.pause(), leave: () => this.leaveBall(), net: () => this.net(true), ask: (k, v) => this.ask(k, v),
      foot: (f) => this.foot(f), loft: () => ((this.up = !this.up), this.tools()),
    });
    this.swipe = new Swipe($("ground"), $("swipe"), settings, {
      ready: () => this.canHit(), swipe: (angle, p) => this.hit(this.aimOf(angle), p), tap: () => this.tap(),
      early: () => this.mode === "play" && ["wait", "run"].includes(this.phase) && this.ui.hint("Wait until the ball is on its way", 1300),
      up: (p) => this.isUp(p),
    });
    this.mode = "menu"; // menu | play | paused | done
    this.phase = "";
    this.time = 0;
    this.last = performance.now();
    this.shots = [];
    this.luck = seeded((Math.random() * 2 ** 31) | 0);
    this.back = [];

    /* what helps the batter see the ball */
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.15, 0.215, 44).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: "#ffffff", transparent: true, opacity: 0.8, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -8, polygonOffsetUnits: -8, toneMapped: false }));
    ring.position.y = 0.014;
    ring.renderOrder = 4;
    ring.visible = false;
    this.stage.scene.add(ring);
    this.ring = ring;
    this.path = null;
  }

  async start() {
    this.ui.text(settings.textSize);
    sound.levels(settings);
    this.stage.quality(settings.quality);
    await Promise.race([Promise.all([document.fonts.load("900 40px Archivo"), document.fonts.load("700 20px Archivo")]), wait(2500)]);
    this.fitScreen();
    addEventListener("resize", () => this.fitScreen());
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) {
        if (this.mode === "play") this.pause();
        sound.hush();
      } else sound.wake();
    });
    addEventListener("keydown", (e) => this.key(e));
  await this.build(custom, custom.team, custom.opponent);
    this.ui.home();
    this.ui.veil(false);
    requestAnimationFrame((t) => this.loop(t));
    setTimeout(() => this.stage.library.stock(), 4000);
  }
  fitScreen() {
    this.stage.resize();
    this.swipe.size();
  }
  get side() {
    return settings.hand === "left" ? -1 : 1;
  }
  async build(o, batting, bowling) {
    this.stage.build({ o, batting, bowling, side: this.side });
    await this.stage.library.need("b_portrait");
    this.stage.warm();
    await paint();
  }

  /* ------------------------------------------------------------- menus */
  go(where) {
    const { ui } = this;
    const pages = { custom: () => ui.options("custom"), practice: () => ui.options("practice"), duel: () => ui.options("duel"), settings: () => ui.options("settings"), tour: () => ui.tour(), records: () => ui.records(), how: () => ui.how() };
    if (pages[where]) {
      this.back = ["home"];
      pages[where]();
      if (where === "tour") this.preview();
      if (where === "practice") this.preview();
      return;
    }
    if (where === "back") {
      const to = this.back.pop() || "home";
      if (to === "pause") return this.showPause();
      ui.home();
      return this.preview();
    }
    if (where === "home" || where === "quit") return this.home();
    if (where === "resume") return this.resume();
    if (where === "settings-in" || where === "how-in") {
      this.back = ["pause"];
      return where === "how-in" ? ui.how() : ui.options("settings");
    }
    if (where === "quick") return this.begin("quick", { ...surprise(this.luck), difficulty: settings.difficulty });
    if (where === "survival") return this.begin("survival", { ...surprise(this.luck), team: custom.team, opponent: custom.opponent, home: "team", difficulty: "easy", overs: 0, wickets: 1, target: "none", bowling: "random" });
    if (where === "start-custom") return this.begin("custom", custom);
    if (where === "start-duel") return this.begin("duel", { ...custom, overs: custom.overs || 2, target: "none" });
    if (where === "start-practice") return this.begin("practice", practice);
    if (where === "again") return this.begin(this.match.mode, this.asked);
    if (where === "next-stop") return this.tourStop(Math.min(tour.stop, TOUR.length - 1));
    if (where === "tour-list") return this.home().then(() => ((this.back = ["home"]), ui.tour(), this.preview()));
    if (where === "second") return this.second();
    if (where === "bowl") return this.net(false);
    if (where === "defaults") {
      store.resetSettings();
      this.changed("settings", "quality");
      this.changed("settings", "sound");
      ui.text(settings.textSize);
      return ui.options("settings", "sound", true);
    }
    if (where === "forget") {
      store.forget();
      ui.hint("");
      return ui.records();
    }
  }
  async home() {
    this.mode = "menu";
    this.phase = "";
    this.ui.hud(false);
    this.ring.visible = false;
    this.trace(null);
    sound.hold(0.15);
    this.ui.home();
    await this.preview(true);
  }
  tourStop(i) {
    const s = TOUR[i];
    const host = s.host === tour.team ? "sco" : s.host;
    this.stopAt = i;
    this.begin("tour", { ...custom, team: tour.team, opponent: host, home: "opponent", pitch: s.pitch, weather: s.weather, time: s.time, outfield: s.outfield, bowling: s.bowling, difficulty: s.level, overs: s.overs, wickets: s.wickets, target: s.target, kit: i % 3 === 2 ? "whites" : "colours", ball: "auto", wind: "auto", field: "auto", boundary: "normal" });
  }
  /** Something in the menus was changed. */
  changed(page, key) {
    if (page !== "settings") return this.preview();
    if (["sound", "volume", "crowd", "effects"].includes(key)) sound.levels(settings);
    if (key === "volume" || key === "effects") sound.bat("middle", 0.6);
    if (key === "textSize") this.ui.text(settings.textSize);
    if (key === "vibrate" && settings.vibrate) this.buzz(30);
    if (key === "quality") {
      this.stage.quality(settings.quality);
      if (this.mode === "menu") this.preview();
    }
    if (key === "hand" && this.mode === "menu") this.preview();
    if (this.mode !== "menu") {
      this.tools();
      if (this.match) this.level = this.levelNow();
    }
  }
  /** Show the choices on the ground behind the menu. */
  preview(now = false) {
    clearTimeout(this.pv);
    const run = () => {
      if (this.mode !== "menu") return;
      const page = this.ui.page;
      const o = page === "practice" ? practice : page === "tour" ? { ...custom, team: tour.team, opponent: tour.team === "aus" ? "ind" : "aus", home: "team", kit: "colours" } : custom;
      this.stage.build({ o, batting: o.team, bowling: o.opponent, side: this.side });
    };
    if (now) return run();
    this.pv = setTimeout(run, 160);
  }

  /* ------------------------------------------------------------ a match */
  async begin(mode, options) {
    this.asked = { ...options };
    const o = { ...options };
    this.ui.close();
    this.ui.theme(o.team);
    this.ui.veil(true, { hard: "Rolling the pitch", green: "Leaving a little grass on", dry: "Letting it bake", slow: "Rolling the pitch", dusty: "Sweeping the dust off", wet: "Taking the covers off" }[o.pitch]);
    sound.wake();
    await wait(60);
    await paint();
    this.luck = seeded((Math.random() * 2 ** 31) | 0);
    this.match = new Match(mode, o, this.luck);
    await this.open();
    if (!store.seen("how")) {
      this.teach = 3;
      store.mark("how");
    }
  }
  /** Get the ground ready for whoever is batting now. */
  async open() {
    const m = this.match;
    const o = m.o;
    // In a duel the ground stays; only the sides change.
    const ground = m.mode === "duel" ? { ...o, home: o.home === "team" ? o.team : o.home === "opponent" ? o.opponent : o.home } : o;
    this.stage.build({ o: ground, batting: m.batting, bowling: m.bowlingSide, side: this.side });
    this.pair();
    this.stage.cast.assemble();
    this.stage.shout(null);
    this.stage.field.wickets.forEach((w) => w.reset());
    const weather = { ...WEATHERS[o.weather] };
    if (o.wind === "calm") weather.wind = 0;
    else if (o.wind !== "auto") weather.wind = Math.max(weather.wind, 6);
    // Direction it blows toward: 180 is from behind the batter down the ground.
    weather.windDir = { behind: Math.PI, against: 0, left: Math.PI / 2, right: -Math.PI / 2 }[o.wind] ?? this.luck.range(0, 6.28);
    this.env = environment({ pitch: PITCHES[o.pitch], weather, outfield: OUTFIELDS[o.outfield] });
    this.stage.wind = weather.wind;
    this.attack = attack(o.bowling, o.pitch, this.luck);
    this.overAt = -1;
    this.shots = [];
    this.up = false;
    this.footing = null;
    this.play = this.stroke = null;
    this.idle = 0;
    const host = this.stage.host;
    sound.crowdOf(host.crowd);
    this.homeShare = host === TEAMS[m.batting] ? 0.95 : host === TEAMS[m.bowlingSide] ? 0.35 : 0.65;
    sound.hold(0.75);
    this.ui.theme(m.batting);
    this.ui.hud(true);
    this.ui.board(m);
    this.ui.conditions(o, this.env.wind, this.side);
    this.screen();
    this.newOver();
    this.ui.veil(true, "Padding up");
    await Promise.race([this.stage.cast.core(), wait(20000)]);
    this.stage.warm();
    this.mode = "play";
    this.introduce();
    await paint();
    this.ui.veil(false);
  }
  second() {
    this.match.nextInnings();
    this.ui.close();
    this.ui.veil(true, "Changing ends");
    setTimeout(() => this.open(), 80);
  }
  levelNow() {
    const l = { ...this.match.levelNow };
    if (settings.clock === "slow") l.clock = 0.5;
    if (settings.clock === "real") l.clock = 1;
    return l;
  }
  newOver() {
    const m = this.match;
    if (this.overAt === m.over && m.mode !== "practice") return;
    this.overAt = m.over;
    this.bowlerKey = this.attack[m.over % this.attack.length];
    this.setBowler();
  }
  setBowler() {
    const b = (this.bowler = BOWLERS[this.bowlerKey]);
    this.stage.cast.setBowler(b, this.bowlerKey);
    this.setMen();
  }
  /** Put the two batters at their ends. */
  pair() {
    const i = this.match.now;
    this.stage.cast.setPair(i.pair[i.on].who, i.pair[1 - i.on].who);
  }
  /** Where the side stands: their captain looks at the score. */
  setMen() {
    const m = this.match;
    let style = m.o.field;
    if (style === "auto" || !style) {
      const last = m.history.slice(-3);
      const hit = last.filter((b) => b.boundary).length;
      const rate = m.now.legal ? (m.now.runs / m.now.legal) * 6 : 0;
      style = hit >= 2 || rate > 11 ? "defend" : m.now.legal < 6 && rate < 7 && !hit ? (this.bowler.spin ? "balanced" : m.o.pitch === "green" ? "attack" : "balanced") : "balanced";
    }
    const back = this.bowler.spin ? 1.4 : this.bowler.kmh[1] > 130 ? 13 : 10;
    this.men = setField(FIELDS[this.bowler.kind][style], { side: this.side, ground: this.stage.ground, bowler: this.bowler, keeperBack: back });
    this.stage.cast.setMen(this.men);
    this.ui.map(this.men, this.stage.ground);
  }
  screen() {
    const m = this.match;
    const i = m.now;
    this.stage.score(TEAMS[m.batting].code, TEAMS[m.bowlingSide].code, `${i.runs}/${i.wickets}`, m.target !== null ? `Overs ${m.oversText}   Target ${m.target}` : `Overs ${m.oversText}`, TEAMS[m.batting].kit.shirt);
  }
  /** Opening shots, with the conditions written up. */
  introduce() {
    this.phase = "intro";
    this.clock = 0;
    const m = this.match;
    const o = m.o;
    this.ui.live(false);
    const v = TEAMS[m.batting];
    const text = m.mode === "practice" ? "In the nets: any ball you like" : m.mode === "survival" ? "Bat until you are out. It gets harder" : m.target !== null ? `${m.target} to win${m.overs ? ` from ${m.overs} over${m.overs > 1 ? "s" : ""}` : ""}` : `${m.overs ? `${m.overs} over${m.overs > 1 ? "s" : ""}` : "Bat until out"}, ${m.wickets} wicket${m.wickets > 1 ? "s" : ""}`;
    this.ui.third(v.code, `${this.stage.host.ground.city}. ${PITCHES[o.pitch].note}. ${text}`);
    this.prepare();
  }

  /* ------------------------------------------------------------- a ball */
  prepare() {
    const m = this.match;
    if (!this.stage.cast.bowler) this.newOver();
    this.level = this.levelNow();
    this.setMen();
    this.seed = (this.luck() * 2 ** 31) | 0;
    const ask = m.mode === "practice" ? { length: practice.length, line: practice.line, kind: practice.kind } : {};
    this.delivery = deliver({ bowler: this.bowler, level: this.level, pitchKey: m.o.pitch, env: this.env, left: this.side < 0, history: m.history, ask, old: m.over }, this.seed);
    this.stage.cast.begin(this.delivery);
    this.stage.cast.age(m.now.legal / 6);
    this.stage.field.wickets.forEach((w) => w.reset());
    this.play = null;
    this.stroke = null;
    this.left = null;
    this.back = this.goesBack();
    // Every picture that a swipe at this ball could call for, fetched while the
    // bowler walks back; he waits for them if the line is slow.
    this.loaded = false;
    const d = this.delivery;
    Promise.race([this.stage.cast.ready(strokesFor({ delivery: d, side: this.side, foot: settings.feet === "manual" ? this.footing : null })), wait(6000)]).then(() => d === this.delivery && (this.loaded = true));
    this.booked = false;
    this.events = [];
    this.from = -Math.min(this.stage.cast.runTime, 3.1);
    this.t = this.from;
  }
  /** Would a batter go back to this ball, or forward? */
  goesBack() {
    if (settings.feet === "manual" && this.footing) return this.footing === "back";
    const from = this.delivery.full ? 0 : this.delivery.pitched?.from ?? 0;
    return from > (this.bowler.spin ? 5.4 : 7.4);
  }
  /** A direction on the screen as a direction on the field: 0 back past the
   *  bowler, positive on the off side. We face the batter, so down the screen
   *  is down the ground and a right-hander's off side is on our left. */
  aimOf(angle) {
    const a = (angle * Math.PI) / 180;
    const up = settings.aim === "up" ? -Math.cos(a) : Math.cos(a);
    return (Math.atan2(-Math.sin(a) * this.side, -up) * 180) / Math.PI;
  }
  ready() {
    this.phase = "wait";
    this.hold = this.match.mode === "practice" ? 0.45 : 0.7;
    this.ui.live(true);
    this.ui.tag("");
    this.tools();
    this.trace(null);
    this.stage.shout(null);
    this.stage.venue.cheer(0.04);
    if (this.teach) this.ui.hint(settings.meter ? `Swipe where you want to hit it, as the ball reaches the batter. ${settings.aim === "up" ? "Up" : "Down"} is straight back past the bowler` : "Swipe as the ball reaches the batter");
  }
  tools() {
    this.ui.tools({ manual: settings.feet === "manual", loft: settings.loft === "button", practice: this.match?.mode === "practice", foot: this.footing, up: this.up });
  }
  foot(f) {
    this.footing = this.footing === f ? null : f;
    this.tools();
  }
  isUp(power) {
    return settings.loft === "button" ? this.up : power > LOFT_FROM;
  }
  canHit() {
    return this.mode === "play" && this.phase === "ball" && !this.stroke && !this.play && this.left === null;
  }
  /** The swipe has been read. */
  hit(az, power) {
    if (!this.canHit()) return;
    const m = this.match;
    const team = TEAMS[m.batting].bias;
    const spin = this.bowler.spin;
    this.stroke = strike({
      // a touch takes a moment to get from the glass to here
      delivery: this.delivery, now: Math.max(0.01, this.t - 0.03 * this.level.clock), az, power, up: this.isUp(power), side: this.side, env: this.env, level: this.level, luck: this.luck,
      foot: settings.feet === "manual" ? this.footing : null, bias: { power: team.power || 1, control: (team.control || 1) * (spin ? team.spin || 1 : 1) },
    });
    this.judge();
    sound.swish(this.stroke.speed / 28);
    if (this.stroke.speed > 6) this.buzz(6);
    this.ui.hide("hint", "tools");
  }
  leaveBall() {
    if (this.mode !== "play" || this.stroke || this.play || this.left !== null) return;
    if (this.phase === "ball" || (this.phase === "run" && this.t > -0.5)) {
      this.left = Math.max(0.05, this.t);
      this.ui.hide("hint", "tools");
    }
  }
  /** Both sides have done their part: work out what happens. */
  judge() {
    const { stage, stroke, side, delivery } = this;
    const q = { stroke, back: this.back, leave: this.left };
    const legs = (t) => stage.cast.legs({ t, ...q });
    this.play = rule({ delivery, stroke, side, env: this.env, ground: stage.ground, level: this.level, luck: this.luck, men: this.men, running: settings.running, legs, stand: (x, z) => stage.venue.height(x, z) });
    stage.cast.expect(this.play);
    this.schedule();
  }
  /** Everything that will be heard, in order. */
  schedule() {
    const { play: p, stroke, stage } = this;
    const at = (t, f) => this.events.push({ t, f });
    const home = this.homeShare;
    const cheer = (k, flash) => stage.venue.cheer(k, flash);
    if (p.hit) {
      const c = stroke.contact;
      at(p.t, () => {
        sound.bat(c.grade, clamp(c.kmh / 125));
        this.buzz(c.grade === "middle" ? 22 : c.grade === "edge" ? 8 : 14);
        if (settings.shake && c.grade === "middle" && c.kmh > 105) stage.shake = 0.6;
        if (settings.timing) this.ui.timing(stroke.timing, this.level.window);
        if (p.lofted) (sound.react("ooh"), cheer(0.35));
      });
      for (const b of p.after.bounces.slice(0, 4)) at(b.t, () => sound.bounce(b.hit * 0.6, 1));
    } else if (stroke) at(Math.min(stroke.swing.hit, p.t), () => settings.timing && this.ui.timing(stroke.timing, this.level.window));
    for (const e of p.events) {
      if (e.what === "stop") at(e.t, () => sound.glove(0.6));
      if (e.what === "miss") at(e.t, () => sound.react("good", home));
      if (e.what === "drop") at(e.t, () => (sound.glove(0.5), sound.react("ooh")));
      if (e.what === "catch") at(e.t, () => sound.glove(0.2));
      if (e.what === "keeper") at(e.t, () => sound.glove(p.beaten ? 0 : 0.4));
      if (e.what === "pad") at(e.t, () => (sound.pad(), this.buzz(12), p.lbw && p.lbw.wickets !== "Missing" && setTimeout(sound.appeal, 160)));
    }
    if (p.beaten) at(p.t, () => sound.react("ooh"));
    if (p.field?.throw) at(p.field.throw.t1, () => sound.glove(0.5));
    if (p.boundary) {
      const six = p.boundary === 6;
      at(p.field.t - 0.05, () => {
        cheer(1, six ? 1 : 0.5);
        sound.react(six ? "six" : "four", home);
        this.ui.splash(six ? "SIX" : "FOUR", six ? `${p.field.metres} m` : "");
        stage.shout(six ? "SIX" : "FOUR");
      });
    }
    if (p.out) {
      const o = p.out;
      if (o.how === "bowled") {
        const v = p.delivery.track.vel(Math.min(o.t, p.delivery.track.end));
        stage.field.wickets[0].smash(o.t, { stump: o.stump ?? 1, power: clamp(Math.hypot(...v) / 34, 0.45, 1), dir: 1, seed: this.seed & 255 });
        at(o.t, () => (sound.stumps(), settings.shake && (stage.shake = 1)));
      }
      if (o.how === "run out") {
        stage.field.wickets[o.end === "striker" ? 0 : 1].smash(o.t, { stump: 1, power: 0.4, dir: o.end === "striker" ? 1 : -1, seed: this.seed & 255 });
        at(o.t, () => sound.stumps());
      }
      at(o.t + (o.how === "lbw" ? 1.5 : 0.12), () => {
        sound.react("wicket", home);
        cheer(home < 0.6 ? 0.95 : 0.3);
        this.buzz([50, 50, 110]);
        this.ui.splash(o.how === "bowled" ? "BOWLED" : o.how === "lbw" ? "LBW" : o.how === "run out" ? "RUN OUT" : "CAUGHT", "", true);
        stage.shout("OUT");
      });
    } else if (!p.boundary && p.runs >= 2) at(p.field.t, () => sound.react("clap"));
    this.events.sort((a, b) => a.t - b.t);
  }

  /** Cut to the television cameras. */
  televise() {
    const { stage, play } = this;
    this.ctx = { play, side: this.side, ground: stage.ground, style: settings.camera, replays: settings.replays, luck: this.luck, cast: stage.cast };
    this.list = cut(this.ctx);
    this.phase = "tv";
    this.ui.hide("tools");
    this.at = -1;
    this.reached = this.t;
    this.words = tell(play);
    this.ring.visible = false;
    if (play.hit && !play.boundary && !play.out && play.runs === 0 && this.list.length < 2) this.quiet = true;
    else this.quiet = false;
    this.nextShot();
  }
  nextShot() {
    this.at++;
    const s = this.list[this.at];
    this.trace(null);
    if (!s) return this.settle();
    this.s = s;
    this.el = 0;
    this.t = clockOf(s, 0); // or the cut would show the new camera at the old moment
    if (this.at === 1) this.ui.live(false);
    if (s.wipe) this.ui.wipe();
    this.ui.tag(s.label || "");
    if (s.track) {
      this.ui.hide("third");
      this.trace(this.play);
    }
    if (s.replay && !s.track && this.words) this.ui.third(...this.words);
  }
  /** Put the ball in the book and on the scoreboard. */
  book() {
    if (this.booked) return;
    this.booked = true;
    const m = this.match;
    const p = this.play;
    this.news = m.record(p);
    this.ui.board(m);
    this.screen();
    const info = { ...describe(this.delivery), kmh: this.delivery.kmh };
    this.ui.ball(info);
    if (p.hit) {
      const e = ballAt(p, p.field.t ?? p.end);
      this.shots.push({ x: e[0], z: e[2], runs: p.runs, out: !!p.out });
      this.ui.map(this.men, this.stage.ground, this.shots[this.shots.length - 1]);
    }
    if (!this.quiet || this.list.length > 1) this.ui.third(...this.words);
    if (settings.calls) sound.say(call(p, m));
    // the player's own records
    if (!p.extra) records.balls++;
    if (!p.extra) records.runs += p.runs;
    if (p.boundary === 4) records.fours++;
    if (p.boundary === 6) {
      records.sixes++;
      records.longest = Math.max(records.longest, p.field.metres || 0);
    }
    if (p.out) records.outs++;
    if (p.stroke?.timing.word === "Perfect") records.perfect++;
    if (m.mode !== "practice") records.best = Math.max(records.best, m.now.bat.runs, m.now.best);
    keep();
    if (this.teach) this.teach--;
  }
  /** The passage of play is over. */
  settle() {
    this.book();
    const r = this.news;
    const m = this.match;
    if (this.play.pitchMark !== false && this.delivery.pitched) this.stage.field.mark(this.delivery.pitched.x, this.delivery.pitched.z);
    this.ui.tag("");
    if (r.match || r.innings) return this.finish(r);
    if (r.over) {
      this.newOver();
      const last = m.now.balls.filter((b) => b.over === m.over - 1).reduce((s, b) => s + b.runs, 0);
      this.ui.hint(`End of the over: ${last} run${last === 1 ? "" : "s"}. ${this.bowler.name} to bowl`, 2600);
    } else if (r.landmark) this.ui.hint(`${r.landmark} up!`, 2200);
    this.idle = 0;
    if (this.s?.replay) this.ui.wipe();
    this.pair();
    this.prepare();
    this.ready();
  }
  finish(r) {
    const m = this.match;
    this.mode = "done";
    this.phase = "end";
    this.ui.hud(false);
    this.ui.live(false);
    $("tv").hidden = true;
    sound.hold(0.4);
    if (!r.match) return this.ui.handover(m);
    const v = m.verdict();
    let next = null;
    let won = null;
    if (m.mode === "survival") {
      if (m.now.runs > records.survival) (records.survival = m.now.runs), (v.line += ". A new best");
      records.survivalBalls = Math.max(records.survivalBalls, m.now.legal);
    } else if (m.target !== null && m.mode !== "duel") {
      records.played++;
      if (v.won) records.wins++;
    }
    records.innings++;
    if (m.mode === "tour") {
      won = m.stars();
      const i = this.stopAt;
      tour.stars[i] = Math.max(tour.stars[i] || 0, won);
      if (won && i === tour.stop) tour.stop = i + 1;
      next = won ? (tour.stop < TOUR.length ? { go: "next-stop", name: `On to ${TEAMS[TOUR[tour.stop].host === tour.team ? "sco" : TOUR[tour.stop].host].ground.city}` } : { go: "tour-list", name: "The whole tour" }) : null;
    }
    keep();
    sound.react(v.won ? "six" : "clap", 0.9);
    this.ui.result(m, v, { stars: won, next, shots: this.shots, ground: this.stage.ground, side: this.side });
  }

  /* ----------------------------------------------------------- controls */
  tap() {
    sound.wake();
    if (this.mode !== "play") return;
    if (this.phase === "intro") return (this.ui.hide("third"), this.ready());
    if (this.phase === "wait") this.hold = 0;
    if (this.phase === "tv" && this.time - (this.tvFrom || 0) > 0.35) {
      // Straight on to the next ball, with the score made up.
      this.events.length = 0;
      this.stage.shake = 0;
      this.ui.hide("splash", "timing");
      this.settle();
    }
  }
  key(e) {
    if (e.key === "Escape" || e.key === "p") return this.mode === "play" ? this.pause() : this.mode === "paused" && this.ui.page === "pause" ? this.resume() : undefined;
    if (this.mode !== "play") return;
    if (e.key === " ") return (e.preventDefault(), this.tap());
    if (e.key === "l") return this.leaveBall();
    const angle = { ArrowUp: 0, ArrowRight: 90, ArrowLeft: -90, ArrowDown: 180 }[e.key];
    if (angle !== undefined && this.canHit()) this.hit(this.aimOf(angle), e.shiftKey ? 0.97 : 0.62);
  }
  pause() {
    if (this.mode !== "play") return;
    this.mode = "paused";
    sound.hold(0.25);
    this.showPause();
  }
  showPause() {
    const m = this.match;
    this.ui.pause(`${TEAMS[m.batting].name} ${m.now.runs}/${m.now.wickets}`);
  }
  resume() {
    this.ui.close();
    this.ui.theme(this.match.batting);
    this.mode = "play";
    this.last = performance.now();
    this.stage.cast.setHand(this.side);
    // If the hand was changed, bowl this one again.
    if (["wait", "run", "ball"].includes(this.phase) && !this.play) {
      this.prepare();
      this.ready();
    }
    this.tools();
    sound.hold(0.75);
  }
  net(open) {
    if (open) {
      if (this.phase === "tv" || this.phase === "ball") return;
      this.phase = "choose";
      this.t = this.from;
    } else {
      this.prepare();
      this.ready();
      this.hold = 0.3;
    }
    this.ui.net(open, practice);
  }
  ask(k, v) {
    practice[k] = v;
    keep();
    if (k === "bowling") {
      this.attack = [v];
      this.bowlerKey = v;
      this.setBowler();
      this.prepare();
    }
    this.ui.net(true, practice);
  }
  buzz(p) {
    if (settings.vibrate) navigator.vibrate?.(p);
  }

  /* ------------------------------------------------------- the ball path */
  /** Ball tracking for leg before: where it went, and where it was going. */
  trace(play) {
    if (this.path) {
      this.path.traverse((o) => (o.geometry?.dispose(), o.material?.dispose()));
      this.path.removeFromParent();
      this.path = null;
    }
    if (!play) return;
    const k = play.delivery.track;
    const g = (this.path = new THREE.Group());
    const tube = (a, b, col, opacity) => {
      const pts = [];
      for (let i = 0; i <= 60; i++) pts.push(new THREE.Vector3(...k.at(a + ((b - a) * i) / 60)));
      const m = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 80, 0.036, 10), new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity, toneMapped: false }));
      g.add(m);
      return m;
    };
    const end = k.when(PITCH.half + 0.15) ?? k.end;
    this.done = tube(0.02, play.t, "#3aa0ff", 0.9);
    this.todo = tube(play.t, Math.max(play.t + 0.004, end), "#ff3b46", 0.9);
    this.stage.scene.add(g);
  }

  /* ------------------------------------------------------------ the loop */
  loop(now) {
    requestAnimationFrame((t) => this.loop(t));
    const dt = Math.min(0.1, Math.max(0.001, (now - this.last) / 1000));
    this.last = now;
    if (document.hidden || !this.stage.cast) return;
    this.time += dt;
    this.stage.pace(dt);
    if (this.mode === "menu") this.showMenu(dt);
    else {
      if (this.mode === "play") this.step(dt);
      this.frame(dt);
    }
    this.swipe.draw(now);
  }
  showMenu(dt) {
    const { stage } = this;
    const half = this.ui.page && this.ui.page !== "home";
    this.mv = (this.mv ?? 0) + ((half ? 1 : 0) - (this.mv ?? 0)) * Math.min(1, dt * 5);
    const k = smooth(this.mv);
    const d = 15 + 5.6 * k;
    const y = -0.42 - 0.66 * k;
    const a = Math.sin(this.time * 0.13) * 0.1;
    stage.cast.without();
    // the same way round as in play: we face the batter
    stage.look3({ pos: [Math.sin(a) * d, 1.5, CREASE - Math.cos(a) * d], look: [0, y, CREASE], fov: 17.4 });
    stage.cast.portrait(this.time, stage.camera);
    stage.draw(this.time, dt, [0, 0, PITCH.half], 3);
  }
  /** Move the clock on. */
  step(dt) {
    this.idle += dt;
    if (this.phase === "intro") {
      this.clock += dt;
      if (this.clock > 5.2) {
        this.ui.hide("third");
        this.ready();
      }
    } else if (this.phase === "wait") {
      this.hold -= dt;
      this.t = this.from;
      if (this.hold <= 0 && this.loaded) {
        this.phase = "run";
        sound.swell(1);
        if (!this.teach) this.ui.hide("hint");
        this.ui.hide("ball-info");
      }
    } else if (this.phase === "run") {
      this.t += dt;
      if (this.t >= 0) {
        this.phase = "ball";
        this.t = Math.min(this.t, 0.01);
        const b = this.delivery.track.bounces[0];
        if (b) this.events.push({ t: b.t, f: () => sound.bounce(b.hit, this.env.pitch.wet) });
        const on = settings.marker === "on" || (settings.marker === "auto" && this.level.spot);
        this.ring.visible = on && !!this.delivery.pitched && !this.delivery.full;
        if (this.delivery.pitched) this.ring.position.set(this.delivery.pitched.x, 0.014, this.delivery.pitched.z);
      }
    } else if (this.phase === "ball") {
      this.t += dt * this.level.clock;
      const k = this.delivery.track;
      if (this.ring.visible) {
        const b = k.bounces[0];
        const left = b ? b.t - this.t : -1;
        const s = 1 + 1.5 * clamp(left / 0.5);
        this.ring.scale.set(s, 1, s);
        this.ring.material.opacity = left > 0 ? 0.85 : Math.max(0, 0.6 + left * 4);
        if (left < -0.15) this.ring.visible = false;
      }
      this.fire();
      if (!this.play) {
        const by = k.when(CREASE - 0.5) ?? k.end;
        if (this.t >= by) this.judge();
      }
      if (this.play && this.t >= this.play.t - 0.03) {
        this.tvFrom = this.time;
        this.televise();
      }
    } else if (this.phase === "tv") {
      const s = this.s;
      this.el += dt;
      this.t = clockOf(s, this.el);
      if (!s.replay) this.fire();
      if (s.book && this.t >= s.book) this.book();
      if (s.track) {
        const p = ramp(this.t, s.t0, s.t1);
        const n = this.done.geometry.index.count;
        this.done.geometry.setDrawRange(0, Math.floor((n * p) / 60) * 60);
        const q = clamp((this.el - s.len + s.hold) / 0.4);
        this.todo.geometry.setDrawRange(0, Math.floor((this.todo.geometry.index.count * q) / 60) * 60);
        if (q > 0 && $("lbw").hidden) this.ui.lbw(this.play.lbw);
      }
      if (this.el >= s.len) {
        if (s.track) this.ui.hide("lbw");
        this.nextShot();
      }
    }
  }
  fire() {
    while (this.events.length && this.events[0].t <= this.t) this.events.shift().f();
  }
  /** Draw the present moment. */
  frame(dt) {
    const { stage } = this;
    const { cast } = stage;
    let v;
    const tv = this.phase === "tv";
    if (this.phase === "intro" && this.clock < 2.7) {
      const a = 2.5 + this.clock * 0.16;
      v = { pos: [Math.sin(a) * 58, 26 - this.clock * 3, Math.cos(a) * 62], look: [0, 1, 0], fov: 42 };
    } else v = tv ? aim(this.s, this.el) : mainView();
    // Whoever would stand in front of a close shot steps out of it.
    cast.without(...(tv && !["main", "far", "chase", "sky", "rope", "over"].includes(this.s.cam) ? cast.between(v) : []), ...(tv && this.s.cam === "face" ? [cast.keeper] : []));
    stage.look3(v);
    const t = this.phase === "intro" ? -9 : this.t;
    cast.show({ t, play: tv ? this.play : null, stroke: this.stroke, back: this.back, idle: this.idle, leave: this.left, again: tv && !!this.s.replay, square: tv && this.s.cam === "square", rate: tv ? this.s.rate : 1, camera: stage.camera, pixels: stage.pixels, cheer: tv && this.news?.landmark && this.at === this.list.length - 1 ? 1 : 0 });
    cast.ball.visible = this.phase !== "intro";
    for (const w of stage.field.wickets) w.pose(t);
    const far = v.look[2] < 0 ? -PITCH.half : PITCH.half;
    stage.draw(this.time, dt, [0, 0, far], 3.4);
  }
}

const game = (window.game = new Game());
game.start().catch((e) => {
  console.error(e);
  $("veil-text").textContent = /webgl|context/i.test(String(e)) ? "This browser has no 3D graphics. Try another, or update it." : "Something went wrong. Reload to try again.";
});
// Playing without a signal: only where the page is allowed to.
if ("serviceWorker" in navigator && location.protocol.startsWith("http")) navigator.serviceWorker.register("sw.js").catch(() => {});
