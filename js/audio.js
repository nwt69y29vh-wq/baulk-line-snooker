/**
 * audio.js: everything you hear, on five faders.
 *
 * Knocks at the table are worked out by acoustics.js from the speed the
 * physics reports. The audience is a set of recordings (js/sounds-data.js),
 * fetched after the first touch. Between shots a hushed hall; while somebody is
 * at the table, next to nothing.
 */
import { POOL } from "./which.js";
import { click, chalking, cushion, hall, landing, pocket, strike, tick } from "./acoustics.js";

/** Speeds, in m/s, that each knock is made for; the nearest one is played. */
const BALL_AT = [0.12, 0.4, 1, 2.2, 4.5];
const CUE_AT = [0.5, 1.5, 3, 5];
const CUSHION_AT = [0.5, 1.5, 3.2];
const TAKES = 3; // of each, so that no knock is heard twice running

/** How loud the hall is: [voices, air]. A crowd that is watching is silent. */
const SCENES = {
  off: [0, 0],
  menu: [0.02, 0.05],
  gather: [0.075, 0.05], // before the break-off and once a frame is over
  between: [0.011, 0.04], // somebody is choosing a shot
  table: [0.0025, 0.022], // somebody is lining one up
  shot: [0, 0.016], // the balls are running
};

export const CHANNELS = ["balls", "cue", "crowd", "ambient"];

const nearest = (list, v) => list.reduce((b, x, i) => (Math.abs(Math.log(x / v)) < Math.abs(Math.log(list[b] / v)) ? i : b), 0);
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

export class Sound {
  constructor() {
    this.mix = { master: 0.8, balls: 1, cue: 1, crowd: 1, ambient: 1 };
    this.ctx = null;
    this.buf = {};
    this.scene = "off";
    this.burst = 0; // how many balls have just knocked together
    this.last = 0;
    this.claps = [];
    this.nextCough = 40;
  }

  /** Browsers only allow audio after a touch, so call this from a gesture. */
  unlock() {
    if (this.ctx) {
      if (this.ctx.state !== "running") this.ctx.resume().catch(() => {});
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try {
      this.ctx = new AC({ latencyHint: "interactive" });
      this._build();
      this.ctx.resume?.().catch(() => {});
      document.addEventListener("visibilitychange", () => (document.hidden ? this.ctx.suspend() : this.ctx.resume()).catch(() => {}));
    } catch {
      this.ctx = null;
    }
  }

  /* ------------------------------------------------------------ faders */

  /** @param {object} m any of master, balls, cue, crowd, ambient: 0..1 */
  setMix(m) {
    Object.assign(this.mix, m);
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    // Loudness follows the square of a fader: half way sounds half as loud.
    this.master.gain.setTargetAtTime(this.mix.master ** 2 * 1.5, t, 0.03);
    for (const c of CHANNELS) this.bus[c].gain.setTargetAtTime(this.mix[c] ** 2, t, 0.03);
  }

  _build() {
    const { ctx } = this;
    const gain = (v) => {
      const g = ctx.createGain();
      g.gain.value = v;
      return g;
    };
    this.master = gain(this.mix.master ** 2 * 1.5);
    // Only a break-off is ever loud enough to touch this.
    const guard = ctx.createDynamicsCompressor();
    guard.threshold.value = -9;
    guard.knee.value = 6;
    guard.ratio.value = 8;
    guard.attack.value = 0.002;
    guard.release.value = 0.12;
    this.master.connect(guard).connect(ctx.destination);

    const room = ctx.createConvolver();
    const [l, r] = hall(ctx.sampleRate);
    const ir = ctx.createBuffer(2, l.length, ctx.sampleRate);
    ir.getChannelData(0).set(l);
    ir.getChannelData(1).set(r);
    room.buffer = ir;
    room.connect(this.master);
    this.bus = {};
    for (const c of CHANNELS) {
      const b = (this.bus[c] = gain(this.mix[c] ** 2));
      b.connect(this.master);
      // The table is close to the microphones; the seats belong to the room.
      const send = gain({ balls: 0.16, cue: 0.12, crowd: 0.5, ambient: 0.35 }[c]);
      b.connect(send).connect(room);
    }
    this._air();
    this._make();
  }

  _store(name, data, rate = this.ctx.sampleRate) {
    const b = this.ctx.createBuffer(1, data.length, rate);
    let p = 1e-9;
    for (const v of data) p = Math.max(p, Math.abs(v));
    const d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = data[i] / p;
    this.buf[name] = b;
  }

  /** Make the knocks, a few at a time so that the first touch never stutters. */
  async _make() {
    const sr = this.ctx.sampleRate;
    const jobs = [];
    // The commonest first: they are wanted within a second or two.
    for (let k = 0; k < TAKES; k++) {
      CUE_AT.forEach((v, i) => jobs.push([`cue${i}${k}`, () => strike(v, sr, k * 7 + i + 1)]));
      BALL_AT.forEach((v, i) => jobs.push([`ball${i}${k}`, () => click(v, sr, k * 7 + i + 1)]));
      CUSHION_AT.forEach((v, i) => jobs.push([`cushion${i}${k}`, () => cushion(v, sr, k * 7 + i + 1)]));
      jobs.push([`pocket${k}`, () => pocket(1.4 + k * 0.6, sr, false, k + 1)], [`full${k}`, () => pocket(1.4 + k * 0.6, sr, true, k + 4)]);
      jobs.push([`landing${k}`, () => landing(0.8 + 0.5 * k, sr, k + 1)]);
    }
    if (POOL) jobs.push(["tick", () => tick(sr)]);
    jobs.push(["chalk0", () => chalking(sr, 1)], ["chalk1", () => chalking(sr, 2)]);
    let t = performance.now();
    for (const [name, make] of jobs) {
      this._store(name, make());
      if (performance.now() - t < 6) continue;
      await pause(12);
      t = performance.now();
    }
    await this._seat().catch((e) => console.warn("No audience:", e));
  }

  /** The audience takes its seats. */
  async _seat() {
    const { default: data, LOOP } = await import("./sounds-data.js");
    for (const [name, { mp3, loud }] of Object.entries(data)) {
      const bytes = Uint8Array.from(atob(mp3), (c) => c.charCodeAt(0)).buffer;
      const b = await new Promise((ok, no) => this.ctx.decodeAudioData(bytes, ok, no)?.catch?.(no));
      b.loud = loud;
      this.buf[name] = b;
      await pause(8);
    }
    const s = this.ctx.createBufferSource();
    s.buffer = this.buf.murmur;
    s.loop = true;
    [s.loopStart, s.loopEnd] = LOOP;
    this.voices = this.ctx.createGain();
    this.voices.gain.value = 0;
    s.connect(this.voices).connect(this.bus.crowd);
    s.start(0, LOOP[0] + Math.random() * 8);
    this._level(1.5);
  }

  /** Air moving in a large room, and nothing else. */
  _air() {
    const { ctx } = this;
    const sr = ctx.sampleRate;
    const n = Math.floor(5 * sr);
    const over = Math.floor(0.5 * sr);
    const b = ctx.createBuffer(2, n, sr);
    for (const side of [0, 1]) {
      const raw = new Float32Array(n + over);
      let [a, c, e] = [0, 0, 0];
      for (let i = 0; i < raw.length; i++) {
        const w = Math.random() * 2 - 1;
        a += (w - a) * 0.09;
        c += (a - c) * 0.09;
        e += (c - e) * 0.012;
        raw[i] = c - e;
      }
      const d = b.getChannelData(side);
      for (let i = 0; i < n; i++) d[i] = 4 * (i < over ? raw[i] * Math.sqrt(i / over) + raw[n + i] * Math.sqrt(1 - i / over) : raw[i]);
    }
    const s = ctx.createBufferSource();
    s.buffer = b;
    s.loop = true;
    this.air = ctx.createGain();
    this.air.gain.value = 0;
    s.connect(this.air).connect(this.bus.ambient);
    s.start();
  }

  get live() {
    return this.ctx?.state === "running" && this.mix.master > 0;
  }

  /* ------------------------------------------------------ the audience */

  /** Tell the hall what is going on. They hush quickly and stir slowly. */
  setScene(name) {
    if (name === this.scene) return;
    const was = SCENES[this.scene];
    this.scene = name;
    const hush = SCENES[name][0] < was[0];
    this._level(hush ? 0.55 : 1.8);
    // Whoever is still clapping stops when the player gets down.
    if (name === "table" || name === "shot") this._hush(name === "shot" ? 0.35 : 0.8);
  }
  _level(time) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const [voices, air] = SCENES[this.scene];
    this.air.gain.setTargetAtTime(air, t, time);
    this.voices?.gain.setTargetAtTime(voices, t, time);
  }
  _hush(time) {
    const t = this.ctx?.currentTime;
    for (const c of this.claps) if (c.end > t + time) c.g.gain.setTargetAtTime(0, t, time);
    this.claps = this.claps.filter((c) => c.end > t);
  }

  /** Once a frame: in a long silence, somebody at the back coughs. */
  breathe(dt) {
    if (!this.live || this.scene === "off" || this.scene === "menu") return;
    this.nextCough -= dt;
    if (this.nextCough > 0 || this.scene === "shot") return;
    this.nextCough = 45 + Math.random() * 90;
    this._people(`cough${1 + Math.floor(Math.random() * 3)}`, 0.012 + Math.random() * 0.02, Math.random() * 1.6 - 0.8);
  }

  /** Play something from the seats at a chosen loudness. */
  _people(name, loudness, pan = 0, rate = 1) {
    const b = this.buf[name];
    if (!b || !this.live) return null;
    const { ctx } = this;
    const s = ctx.createBufferSource();
    s.buffer = b;
    s.playbackRate.value = rate;
    const g = ctx.createGain();
    g.gain.value = loudness / b.loud;
    let node = s.connect(g);
    if (pan && ctx.createStereoPanner) {
      const p = ctx.createStereoPanner();
      p.pan.value = pan;
      node = node.connect(p);
    }
    node.connect(this.bus.crowd);
    s.start();
    return { s, g, end: ctx.currentTime + b.duration / rate };
  }

  /**
   * A round of applause.
   * @param {number} level 0..1: a few people, most of them, all of them
   * @returns {number} how long it lasts, seconds
   */
  applause(level) {
    const kind = level > 0.85 ? ["clapBig"] : level > 0.5 ? ["clapWarm", "clapWarm2"] : ["clapFew", "clapFew2"];
    const pick = kind[Math.floor(Math.random() * kind.length)];
    const c = this._people(pick, 0.022 + 0.075 * level ** 1.4, 0, 0.96 + Math.random() * 0.08);
    if (c) this.claps.push(c);
    return { clapBig: 9, clapWarm: 4.6, clapWarm2: 5, clapFew: 2.6, clapFew2: 2.2 }[pick];
  }

  /** A sharp breath in the seats: it stayed up, or the white went down. */
  sigh(level) {
    this._people("gasp", 0.03 * level, 0, 0.95 + Math.random() * 0.1);
  }

  /** A foot on the carpet. */
  step(pan = 0, soft = 1) {
    this._near(`step${1 + Math.floor(Math.random() * 3)}`, 0.03 * soft, pan, "ambient");
  }
  /** Chalk on the tip. */
  chalk(pan = 0) {
    this._near(`chalk${Math.floor(Math.random() * 2)}`, 0.022, pan, "cue");
  }

  /** One of the last five seconds, the final one a little higher. */
  tick(left) {
    this._near("tick", 0.09, 0, "balls", left === 1 ? 1.26 : 1);
  }

  /* -------------------------------------------------------- the table */

  _near(name, gain, pan, channel, rate = 1) {
    const b = this.buf[name];
    if (!b || !this.live || gain < 0.002) return;
    const { ctx } = this;
    const s = ctx.createBufferSource();
    s.buffer = b;
    s.playbackRate.value = rate;
    const g = ctx.createGain();
    g.gain.value = gain;
    let node = s.connect(g);
    if (pan && ctx.createStereoPanner) {
      const p = ctx.createStereoPanner();
      p.pan.value = Math.max(-0.6, Math.min(0.6, pan));
      node = node.connect(p);
    }
    node.connect(this.bus[channel]);
    s.start();
  }

  /**
   * Play whatever a simulation event sounds like.
   * @param {object} e     type and speed, from the physics
   * @param {number} pan   -1 left .. 1 right of the picture
   * @param {boolean} full there is already a ball in that pocket
   */
  event(e, pan = 0, full = false) {
    const v = Math.max(0.02, e.speed);
    const take = Math.floor(Math.random() * TAKES);
    const rate = 0.975 + Math.random() * 0.05;
    if (e.type === "ball") {
      // A smashed pack makes dozens of knocks at once: they run together.
      const now = performance.now();
      this.burst = this.burst * Math.exp((this.last - now) / 30) + 1;
      this.last = now;
      if (this.burst > 9 && v < 0.5) return;
      this._near(`ball${nearest(BALL_AT, v)}${take}`, (0.95 * Math.min(1.1, v / 4.5) ** 0.8) / (1 + 0.22 * (this.burst - 1)), pan * 0.5, "balls", rate);
    } else if (e.type === "cue") this._near(`cue${nearest(CUE_AT, v)}${take}`, 0.62 * Math.min(1.1, v / 5) ** 0.62, pan * 0.5, "cue", rate);
    else if (e.type === "cushion") this._near(`cushion${nearest(CUSHION_AT, v)}${take}`, 0.55 * Math.min(1.2, v / 4) ** 1.05, pan * 0.5, "balls", rate);
    else if (e.type === "leather") this._near(`cushion${v > 1.5 ? 2 : 1}${take}`, 0.5 * Math.min(1, v / 4) ** 0.9, pan * 0.5, "balls", rate * 0.86);
    else if (e.type === "pot") this._near(`${full ? "full" : "pocket"}${take}`, 0.3 + 0.16 * Math.min(1, v / 3), pan * 0.5, "balls", rate);
    else if (e.type === "bed" || e.type === "off") this._near(`landing${take}`, 0.12 + 0.3 * Math.min(1, v / 2.5), pan * 0.5, "balls", rate);
  }

  /** Let the player hear a fader. */
  sample(channel) {
    this.unlock();
    if (channel === "cue") this.event({ type: "cue", speed: 2.4 });
    else if (channel === "crowd") {
      this._hush(0.08);
      this.applause(0.3);
    } else if (channel === "ambient") {
      if (!this.ctx) return;
      const t = this.ctx.currentTime;
      // Quieter than anybody notices in a shop window: turn it up for a moment.
      this.air.gain.cancelScheduledValues(t);
      this.air.gain.setTargetAtTime(0.25, t, 0.05);
      this.air.gain.setTargetAtTime(SCENES[this.scene][1], t + 0.9, 0.3);
    } else this.event({ type: "ball", speed: 1.6 });
  }
}
