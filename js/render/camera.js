/**
 * camera.js: the three views a player can choose (behind the cue, overhead,
 * free) and the camera work around them: a crane shot to open a frame, a low
 * television angle while the computer lines up, and the main television camera,
 * high behind the black end, for every shot once it has been struck. That one
 * is on a tripod: it holds the whole table and never chases a ball.
 *
 * Going to and from the main camera is a cut, softened by a short dissolve
 * (see View.hold). Every other move is a critically damped spring, so nothing
 * jerks or overshoots.
 * Behind the cue the camera is the player's head: it turns with the aim at
 * once, and only what is left of the last move is eased away.
 */
import { POOL } from "../which.js";
import * as THREE from "../../vendor/three.min.js";
import { TABLE } from "../config.js";
import { PIT } from "./arena.js";

export const VIEWS = ["cue", "top", "free"];
const UP = new THREE.Vector3(0, 0, 1);
const { HL, HW } = TABLE;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const mix = (a, b, k) => a + (b - a) * k;
const smooth = (k) => k * k * (3 - 2 * k);

/** The main camera: lens, height above the horizon (radians), and how much of
 *  the picture to leave above the table and on each side of it. */
const MAIN = { fov: 15.5, el: 0.39, sky: 0.14, side: 0.04, upright: { fov: 30, el: 0.78, sky: 0.2, side: 0.03 } };
// The pool table is a good deal smaller. From a little further back the people
// round it are in the picture too, and the balls still come out larger.
if (POOL) Object.assign(MAIN, { fov: 22, el: 0.305, sky: 0.375 });

/** How far each camera opens up: television sees the hall brighter than the
 *  player does. */
const EXPOSURE = { spot: 1.24, cue: 1.1, top: 1.22, free: 1.12, tv: 1.2, main: 1.38, menu: 1.04, over: 1.12 };

/** Where the player's head is to begin with: how far they look down. */
const EYES = { low: 0.12, normal: 0.25, high: 0.52 };

/** Seconds each kind of shot takes to settle on its target. */
const EASE = { cue: 0.3, top: 0.16, free: 0.13, tv: 0.8, menu: 0.5, over: 1.2 };

export class CameraRig {
  constructor(camera) {
    this.camera = camera;
    this.view = "cue";
    const v = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
    this.pos = v(-4, 0, 1.6);
    this.look = v();
    this.up = v(0, 0, 1);
    this.tPos = v();
    this.tLook = v();
    this.tUp = v(0, 0, 1);
    this.vel = { pos: v(), look: v(), up: v() };
    this.pitch = 0.25; // cue view elevation, radians
    this.distance = 1.05; // cue view distance behind the ball
    this.orbit = { az: -2.45, el: 0.4, dist: 4, x: 0, y: 0 };
    this.menu = true;
    this.spin = 0;
    this.margins = { left: 0, right: 0, top: 0, bottom: 0 };
    this.portrait = false;
    this.moved = true;
    this.mode = "menu";
    this.settle = 0; // extra softness just after the kind of shot changes
    this.intro = 0; // seconds of the opening crane shot left
    this.stance = 0; // 1 standing at the table, 0 down on the shot
    this.rush = false; // the player is already playing: get down quickly
    this.lean = { pitch: this.pitch, distance: this.distance, elev: 0 }; // the same, as shown
    this.leanV = { pitch: 0, distance: 0, elev: 0 };
    this.off = { pos: v(), look: v() }; // cue view: how far there is still to go
    this.locked = false; // cue view: on the aim, but for `off`
    this.still = false; // hold the camera while a ball is dragged
    this.fov = 38;
    this.stands = this.cranes = true;
  }

  /** @param {object} s settings: eye, stand, intro */
  configure(s) {
    if (this.eye !== s.eye) this.pitch = EYES[s.eye] ?? EYES.normal;
    this.eye = s.eye;
    this.stands = s.stand;
    this.cranes = s.intro;
  }

  resize(w, h) {
    this.w = w;
    this.h = h;
    this.portrait = h > w;
    this.camera.aspect = w / h;
    this._lens(true);
    this.moved = true;
  }

  /** Base field of view; portrait is wider so the table still fits. */
  get baseFov() {
    if (this.mode === "spot") return this.lens;
    if (this.mode === "main") return this.portrait ? MAIN.upright.fov : MAIN.fov;
    if (this.portrait) return this.mode === "tv" && this.close ? 46 : 58;
    return this.mode === "tv" ? (this.close ? 29 : 33) : this.mode === "cue" ? 42 : 38;
  }
  /** Brightness of the picture, for this camera. */
  get exposure() {
    return EXPOSURE[this.mode] ?? 1.1;
  }
  _lens(now) {
    const want = this.baseFov;
    const next = now ? want : Math.abs(want - this.fov) < 0.05 ? want : mix(this.fov, want, 0.06);
    if (next === this.camera.fov && !now) return;
    this.fov = this.camera.fov = next;
    this.camera.updateProjectionMatrix();
  }

  drag(dx, dy) {
    if (this.view === "free" || this.menu) {
      this.orbit.az -= dx * 0.006;
      this.orbit.el = clamp(this.orbit.el + dy * 0.005, 0.06, 1.5);
    } else if (this.view === "cue") {
      this.pitch = clamp(this.pitch + dy * 0.0035, 0.075, 0.95);
    }
  }

  zoom(f) {
    if (this.view === "cue") this.distance = clamp(this.distance * f, 0.45, 2.6);
    else if (this.view === "free") this.orbit.dist = clamp(this.orbit.dist * f, 0.6, 6);
  }

  /** Open a frame from high in the stands. Any touch cuts it short. */
  startIntro() {
    if (this.view !== "cue" || !this.cranes) return;
    this.pos.set(-4.3, -3.3, 2.3);
    this.look.set(0.6, 0.2, 0.1);
    this.up.copy(UP);
    for (const v of Object.values(this.vel)) v.set(0, 0, 0);
    this.intro = 2.6;
    this.pendingCut = false;
  }
  hurry() {
    this.rush = true;
    if (this.intro > 0) this.intro = 0;
  }

  /** Is this the player's own eye, close enough to the shot to see the arms? */
  get addressing() {
    if (this.menu || this.view !== "cue") return false;
    // Zoomed right in or out, this is no longer where a head would be.
    if (this.distance < 0.75 || this.distance > 1.7) return false;
    return this.mode === "cue" && this.intro <= 0.6 && !this.still && this.away < 0.8;
  }
  /** How far the camera still has to travel. */
  get away() {
    return this.pos.distanceTo(this.tPos);
  }

  /** Jump straight to the target, as a television director would, with a
   *  short dissolve from the picture before. */
  cut() {
    this.pendingCut = true;
  }

  /**
   * Work out where the camera wants to be.
   * @param {object} s
   *   mode   cue | tv | main | top | over
   *   cue    the cue ball, angle and elev of the stroke
 *   person whoever is down on the shot, for the television angle
   */
  aim(s) {
    const { tPos, tLook, tUp } = this;
    const mode = this.menu ? "menu" : this.view !== "cue" ? this.view : s.mode;
    if (mode !== this.mode) {
      // Ease into a different kind of shot, but never make the player wait.
      this.settle = mode === "menu" ? 0 : 1;
      const above = (m) => m === "main" || m === "spot" || (m === "top" && this.view !== "top");
      if (above(mode) || above(this.mode)) this.cut();
      if (mode === "cue") {
        this.stance = !this.stands || matchMedia("(prefers-reduced-motion:reduce)").matches ? 0 : 1;
        this.rush = false;
      }
      this.mode = mode;
      this.clock = 0;
      this.locked = false;
      this.still = false;
    }
    tUp.copy(UP);
    if (mode === "menu" || mode === "over") {
      const d = this.portrait ? 5.2 : 4.6;
      const az = -2.25 + this.spin;
      tPos.set(clamp(Math.cos(az) * d, -PIT.x + 0.3, PIT.x - 0.3), clamp(Math.sin(az) * d * 0.8, -PIT.y + 0.35, PIT.y - 0.35), 1.18);
      // Upright, the menu fills the lower half: keep the table above it.
      if (mode === "over") tLook.set(0.3, 0, 0.12);
      else tLook.set(0.1, 0, this.portrait ? -1.45 : 0.02);
      return;
    }
    if (mode === "top") return this._top();
    if (mode === "free") {
      const o = this.orbit;
      const ce = Math.cos(o.el);
      const dx = Math.cos(o.az) * ce;
      const dy = Math.sin(o.az) * ce;
      // Stay on the arena floor: come closer rather than climb into the crowd.
      let d = o.dist;
      for (const [p, v, lim] of [[o.x, dx, PIT.x - 0.3], [o.y, dy, PIT.y - 0.3]]) if (Math.abs(v) > 1e-3) d = Math.min(d, (lim * Math.sign(v) - p) / v);
      tLook.set(o.x, o.y, 0);
      tPos.set(o.x + dx * d, o.y + dy * d, Math.max(0.12, Math.sin(o.el) * o.dist));
      return;
    }
    if (mode === "tv") return this._tv(s);
    if (mode === "main") return this._main();
    if (mode === "spot") {
      // One place, one direction: a camera somebody has set up.
      this.lens = s.lens;
      tPos.set(...s.eye);
      this._keepIn(tPos, 0.3);
      tLook.set(...s.at);
      return;
    }

    // Moved the cue ball? Then walk round to it rather than jump.
    if (this.still) return;
    if (this.ballAt && Math.hypot(this.ballAt.x - s.cue.x, this.ballAt.y - s.cue.y) > 1e-4) this.locked = false;
    this.ballAt = { x: s.cue.x, y: s.cue.y };
    this.line = { x: s.cue.x, y: s.cue.y, angle: s.angle, elev: s.elev };
    this._behind();
  }

  /** The player's own eye, behind the cue. */
  _behind() {
    const { tPos, tLook, line: s, lean } = this;
    const ca = Math.cos(s.angle);
    const sa = Math.sin(s.angle);
    // Every turn starts on your feet, then goes down on the shot.
    const up = smooth(this.stance);
    // With the butt raised, stand up and look over the cue, not through it.
    const over = lean.elev + 0.19 * smooth(clamp((lean.elev - 0.09) / 0.12, 0, 1));
    const p = Math.max(lean.pitch + (this.portrait ? 0.14 : 0) + 0.32 * up, Math.min(1.42, over));
    // Standing taller also means standing a little further back.
    const tall = smooth(clamp((p - 0.3) / 0.28, 0, 1));
    const d = lean.distance * (this.portrait ? 1.25 : 1) * (1 + 0.34 * tall) + 0.32 * up;
    // Never further back than the arena floor goes.
    let back = d * Math.cos(p);
    for (const [at, dir, lim] of [[s.x, -ca, PIT.x - 0.4], [s.y, -sa, PIT.y - 0.4]]) if (Math.abs(dir) > 1e-3) back = Math.min(back, (lim * Math.sign(dir) - at) / dir);
    tPos.set(s.x - ca * back, s.y - sa * back, 0.045 + d * Math.sin(p));
    // Look up the table when low, and at the ball itself when standing over it.
    const ahead = mix(this.portrait ? 0.3 : 0.5 + d * 0.3, 0, tall * (this.portrait ? 0.7 : 1)) - 0.45 * up;
    tLook.set(s.x + ca * ahead, s.y + sa * ahead, 0.012);
  }

  _top() {
    // Baulk on the right in landscape, at the bottom in portrait.
    const { tPos, tLook, tUp } = this;
    const m = this.margins;
    const fw = Math.max(120, this.w - m.left - m.right);
    const fh = Math.max(120, this.h - m.top - m.bottom);
    const L = 2 * (HL + 0.2);
    const W = 2 * (HW + 0.2);
    const t = Math.tan((this.camera.fov * Math.PI) / 360);
    const perPx = this.portrait ? Math.max(W / fw, L / fh) : Math.max(L / fw, W / fh);
    const height = (perPx * this.h) / (2 * t);
    const ox = ((m.right - m.left) / 2) * perPx; // shift so the table sits in the clear area
    const oy = ((m.top - m.bottom) / 2) * perPx;
    if (this.portrait) {
      tUp.set(1, 0, 0);
      tPos.set(oy, -ox, height);
      tLook.set(oy, -ox, 0);
    } else {
      tUp.set(0, -1, 0);
      tPos.set(-ox, -oy, height);
      tLook.set(-ox, -oy, 0);
    }
  }

  /** Television angle: low, long lens, off to one side of the shot. */
  _tv(s) {
    const { tPos, tLook } = this;
    const c = s.cue;
    this.close = !!s.person;
    if (s.person) {
      // A long lens on the player's face, looking back down the cue.
      const { eye, at } = s.person.framing(this.portrait, this.clock ?? 0);
      tPos.copy(eye);
      tLook.copy(at);
      return;
    }
    if (!this.clock) {
      // Pick a side once per visit, with the crowd behind the player's line.
      this.side = c.y > 0 ? -1 : 1;
      this.tvAngle = s.angle;
    }
    this.tvAngle = s.angle;
    const swing = this.side * (0.5 + 0.05 * Math.sin(this.clock * 0.35));
    const a = this.tvAngle + swing;
    const d = this.portrait ? 2.5 : 2.35;
    tPos.set(c.x - Math.cos(a) * d, c.y - Math.sin(a) * d, 0.62);
    this._keepIn(tPos, 0.5);
    tLook.set(c.x + Math.cos(s.angle) * 0.45, c.y + Math.sin(s.angle) * 0.45, 0.03);
  }

  /**
   * The main camera: end on, high in the seats behind the black, through a long
   * lens. The whole table fits between the top boards and the score bar, on a
   * screen of any shape.
   */
  _main() {
    const { tPos, tLook, margins: m } = this;
    const key = [this.w, this.h, m.top, m.bottom].join();
    if (key !== this.mainKey) {
      this.mainKey = key;
      const { fov, el, sky, side } = this.portrait ? MAIN.upright : MAIN;
      const t = Math.tan((fov * Math.PI) / 360);
      const aspect = this.w / this.h;
      const [ce, se] = [Math.cos(el), Math.sin(el)];
      // Where the timber should come to, as fractions of the half-picture.
      const lo = -1 + (2 * (m.bottom + 6)) / this.h;
      const hi = 1 - 2 * sky;
      const wide = 1 - 2 * side;
      let d = 9;
      let at = 0; // the point of the table in the middle of the picture
      for (let i = 0; i < 24; i++) {
        // An outside corner of the table: across, up, and how far away it is.
        const seen = (x) => {
          const u = x - at;
          const far = d - u * ce;
          return { y: (-u * se) / (far * t), x: (HW + 0.17) / (far * t * aspect) };
        };
        const near = seen(HL + 0.17);
        const back = seen(-HL - 0.17);
        d *= Math.max((back.y - near.y) / (hi - lo), near.x / wide) ** 0.8;
        // Slide the picture until the table sits in the gap.
        at += (((hi + lo) / 2 - (back.y + near.y) / 2) * d * t) / se;
      }
      this.main = { x: at + d * ce, z: d * se, at };
    }
    tPos.set(this.main.x, 0, this.main.z);
    tLook.set(this.main.at, 0, 0);
  }

  _keepIn(p, floor) {
    p.x = clamp(p.x, -PIT.x + 0.4, PIT.x - 0.4);
    p.y = clamp(p.y, -PIT.y + 0.45, PIT.y - 0.45);
    p.z = Math.max(p.z, floor);
  }

  snap() {
    this.pos.copy(this.tPos);
    this.look.copy(this.tLook);
    this.up.copy(this.tUp);
    for (const v of Object.values(this.vel)) v.set(0, 0, 0);
    this.off.pos.set(0, 0, 0);
    this.off.look.set(0, 0, 0);
    this.locked = this.mode === "cue";
    this.settle = 0;
    this._lens(true);
    this.apply();
  }

  /** Ease toward the target. Returns true while still moving. */
  update(dt) {
    this.clock = (this.clock ?? 0) + dt;
    this._lens(false);
    if (this.pendingCut) {
      this.pendingCut = false;
      this.onCut?.();
      this.snap();
      return true;
    }
    this.settle = Math.max(0, this.settle - dt * 1.5);
    // Arrive on your feet first, then get down.
    if (this.intro <= 0.6 && (this.stance < 1 || this.rush || this.away < 0.3)) this.stance = Math.max(0, this.stance - dt / (this.rush ? 0.42 : 1.15));
    if (this.mode === "cue") return this._ride(dt);
    let time = EASE[this.mode] ?? 0.2;
    if (this.intro > 0) {
      this.intro -= dt;
      time = mix(0.4, 0.95, clamp(this.intro / 2.6, 0, 1));
    } else if (this.settle > 0) time = Math.max(time, mix(time, 0.42, this.settle));
    const gap = this.pos.distanceTo(this.tPos) + this.look.distanceTo(this.tLook) + this.up.distanceTo(this.tUp);
    const speed = this.vel.pos.length() + this.vel.look.length();
    if (gap < 2e-4 && speed < 2e-3) {
      const still = this.pos.equals(this.tPos) && this.look.equals(this.tLook) && this.up.equals(this.tUp);
      if (still) return false;
      this.pos.copy(this.tPos);
      this.look.copy(this.tLook);
      this.up.copy(this.tUp);
      this.apply();
      return true;
    }
    damp(this.pos, this.tPos, this.vel.pos, time, dt);
    damp(this.look, this.tLook, this.vel.look, time * 0.85, dt);
    damp(this.up, this.tUp, this.vel.up, time, dt);
    if (this.up.lengthSq() < 0.05) this.up.set(0.3, 0.1, 1);
    this.apply();
    return true;
  }

  /** Cue view: be where the aim says, plus whatever is left of the last move. */
  _ride(dt) {
    const { pos, look, up, off, vel, lean, leanV } = this;
    // Tilt, zoom and the height of the butt change softly but quickly.
    let busy = false;
    for (const [k, want, time] of [["pitch", this.pitch, 0.05], ["distance", this.distance, 0.09], ["elev", this.line?.elev ?? 0, 0.12]]) {
      if (lean[k] === want && Math.abs(leanV[k]) < 1e-4) continue;
      busy = true;
      if (Math.abs(lean[k] - want) < 2e-4 && Math.abs(leanV[k]) < 5e-3) (lean[k] = want), (leanV[k] = 0);
      else spring(lean, want, leanV, k, time, dt);
    }
    if (this.line && !this.still) this._behind();
    if (!this.locked) {
      this.locked = true;
      off.pos.copy(pos).sub(this.tPos);
      off.look.copy(look).sub(this.tLook);
    }
    let time = this.rush ? 0.17 : EASE.cue;
    if (this.intro > 0) {
      this.intro -= dt;
      time = mix(EASE.cue, 0.95, clamp(this.intro / 2.6, 0, 1));
    }
    if (off.pos.lengthSq() + off.look.lengthSq() < 1e-8 && vel.pos.lengthSq() < 1e-6) {
      off.pos.set(0, 0, 0);
      off.look.set(0, 0, 0);
      vel.pos.set(0, 0, 0);
      vel.look.set(0, 0, 0);
    } else {
      damp(off.pos, ZERO, vel.pos, time, dt);
      damp(off.look, ZERO, vel.look, time * 0.85, dt);
      busy = true;
    }
    damp(up, this.tUp, vel.up, 0.2, dt);
    const [x, y, z] = [pos.x, pos.y, pos.z];
    const [lx, ly] = [look.x, look.y];
    pos.copy(this.tPos).add(off.pos);
    look.copy(this.tLook).add(off.look);
    this.apply();
    return busy || pos.x !== x || pos.y !== y || pos.z !== z || look.x !== lx || look.y !== ly;
  }

  apply() {
    // Never let an eased path dip through the timber.
    const { pos } = this;
    const over = Math.abs(pos.x) < HL + 0.3 && Math.abs(pos.y) < HW + 0.3;
    this.camera.position.set(pos.x, pos.y, over ? Math.max(pos.z, 0.1) : pos.z);
    this.camera.up.copy(this.up).normalize();
    this.camera.lookAt(this.look);
  }
}

const ZERO = new THREE.Vector3();
/** Critically damped spring toward a moving target, for one number of `o`. */
function spring(o, target, vel, key, time, dt) {
  if (dt <= 0) return;
  const w = 2 / Math.max(1e-3, time);
  const x = w * dt;
  const e = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
  const d = o[key] - target;
  const t = (vel[key] + w * d) * dt;
  vel[key] = (vel[key] - w * t) * e;
  o[key] = target + (d + t) * e;
}
function damp(v, target, vel, time, dt) {
  for (const a of ["x", "y", "z"]) spring(v, target[a], vel, a, time, dt);
}
