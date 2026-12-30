/**
 * company.js: everybody at the table who is not playing the shot. The other
 * player goes back to a chair and sits down; the referee stands to one side,
 * out of the line of the shot, follows the balls and answers what happens with
 * small gestures.
 */
import { POOL } from "../which.js";
import * as THREE from "../../vendor/three.min.js";
import { TABLE } from "../config.js";
import { EASY, HANG } from "./arms.js";
import { anglesOf } from "./hands.js";
import { Player } from "./player.js";
import { GROUND, add, bones, lerp, unit } from "./stance.js";
import { SEATS, SEAT } from "./venue.js";

const { HL, HW } = TABLE;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const mix = (a, b, k) => a + (b - a) * k;
const smooth = (k) => k * k * (3 - 2 * k);
const turned = (a) => Math.atan2(Math.sin(a), Math.cos(a));

/** Seconds to get up, and to sit down. */
const RISE = 1.25;
const LOWER = 1.5;
/** Where somebody stands who is about to sit down. */
const FRONT = SEATS.map(({ x, y, way }) => ({ x: x + Math.cos(way) * SEAT.ahead, y: y + Math.sin(way) * SEAT.ahead, way }));

/* ------------------------------------------------------------ the referee */

/** Fingers held straight and together, and a hand laid in the other. */
const OPEN = anglesOf([[6, 16, 0, 2, 6], [4, -2, 5, 4], [4, 0, 6, 4], [5, 2, 7, 5], [6, 4, 8, 6]]);
const FOLD = anglesOf([[12, 14, 0, 10, 14], [22, -1, 26, 14], [24, 0, 28, 15], [26, 1, 30, 16], [28, 3, 30, 16]]);

/**
 * What a pair of arms can do, for the left arm (the right is its mirror image
 * unless `R` says otherwise): the wrist measured from the hips, which way the
 * fingers point, which way the palm faces, where the elbow goes.
 */
const HOLDS = {
  side: { at: [0.03, 0.25, -0.05], to: [0.16, 0.04, -1], palm: [0.1, -1, -0.05], elbow: [-0.9, 0.35, -0.1], curl: HANG },
  // Hands folded behind the back: how a referee waits.
  behind: { at: [-0.185, 0.055, 0.035], to: [-0.1, -0.86, -0.5], palm: [-1, 0.05, 0.1], elbow: [-0.55, 0.85, -0.1], curl: FOLD, R: { at: [-0.215, -0.02, 0.0], to: [-0.05, 0.8, -0.6] } },
  // Or in front.
  front: { at: [0.215, 0.05, -0.03], to: [0.18, -0.72, -0.62], palm: [-1, -0.05, 0.05], elbow: [-0.3, 0.95, -0.1], curl: FOLD, R: { at: [0.245, -0.03, -0.01], to: [0.15, 0.7, -0.68] } },
  // An open palm, held up: that was a foul.
  halt: { at: [0.27, 0.27, 0.63], to: [0.12, 0.04, 1], palm: [1, 0.12, 0], elbow: [0.1, 0.6, -0.8], curl: OPEN },
  // Toward somebody: your turn, or your frame.
  give: { at: [0.42, 0.33, 0.35], to: [0.86, 0.36, 0.1], palm: [0.1, -0.3, 1], elbow: [-0.3, 0.5, -0.85], curl: OPEN },
  clap: { at: [0.33, 0.1, 0.3], to: [0.75, -0.2, 0.62], palm: [0.05, -1, 0.1], elbow: [-0.2, 0.9, -0.5], curl: EASY },
};
const mirrored = ([x, y, z]) => [x, -y, z];
const armOf = (name, side) => {
  const h = HOLDS[name];
  if (side > 0) return h;
  const o = h.R ?? {};
  return { at: o.at ?? mirrored(h.at), to: o.to ?? mirrored(h.to), palm: o.palm ?? mirrored(h.palm), elbow: o.elbow ?? mirrored(h.elbow), curl: h.curl };
};

/** One arm on its way from one hold to the next, round the body. */
class Arm {
  constructor(side) {
    this.side = side;
    this.name = this.was = "behind";
    this.k = 1;
    this.time = 1;
  }
  to(name, time = 0.75) {
    if (name === this.name) return;
    this.was = this.name;
    this.name = name;
    this.k = 0;
    this.time = time;
  }
  step(dt) {
    if (this.k >= 1) return false;
    this.k = Math.min(1, this.k + dt / this.time);
    return true;
  }
  get now() {
    const b = armOf(this.name, this.side);
    if (this.k >= 1) return b;
    const a = armOf(this.was, this.side);
    const k = smooth(this.k);
    // From behind to the front there is a body in the way: out past the hip.
    const over = a.at[0] * b.at[0] < 0 ? 1 : 0.25;
    const bow = (2 * k * (1 - k)) * over;
    const at = lerp(a.at, b.at, k);
    at[1] += this.side * 0.3 * bow * 1.5;
    return { at, to: unit(lerp(a.to, b.to, k)), palm: unit(lerp(a.palm, b.palm, k)), elbow: lerp(a.elbow, b.elbow, k), curl: a.curl.map((v, i) => mix(v, b.curl[i], k)) };
  }
}

/** Places to stand, and the way each faces. */
const POSTS = (POOL ? [
  [-0.45, 1.85], [-1.95, 1.3], [0.2, 1.85], [-0.45, -1.85], [-1.95, -1.3], [0.2, -1.85],
] : [
  [-0.3, 2.109], [-0.95, 2.109], [0.5, 2.109], [-0.3, -2.109], [-0.95, -2.109], [0.5, -2.109],
]).map(([x, y]) => ({ x, y, way: Math.abs(y) < HW + 1 ? Math.atan2(-y * 0.55, -x) : -Math.sign(y) * (Math.PI / 2) + Math.sign(y) * 0.12 * Math.sign(x) }));

export class Referee extends Player {
  constructor() {
    super();
    this.aside = true;
    this.arms = { L: new Arm(1), R: new Arm(-1) };
    this.acts = []; // what is still to be done: { t, fn }
    this.clock = 0;
    this.eyes = [0, 0.1];
    this.nod_ = 0;
    this.lean = 0;
  }
  wear(o) {
    super.wear(o);
    // White cotton gloves.
    for (const h of this.hands ?? []) {
      h.material.color.set("#e9e7e0");
      h.deep.value = 0;
    }
  }
  /** Stand here at once. */
  stand(i) {
    const p = POSTS[i];
    this.at = i;
    this.post(p.x, p.y, p.way);
    this.route = null;
    this.gone = 0;
  }
  /** Go and stand somewhere else. */
  move(i) {
    if (i === this.at) return;
    const p = POSTS[i];
    this.at = i;
    this.go(p.x, p.y, p.way);
    this.gone = 0;
  }
  get walking() {
    return !!this.route && this.gone < this.route.time;
  }
  both(name, time) {
    this.arms.L.to(name, time);
    this.arms.R.to(name, time);
  }
  /** Do something in a little while. */
  soon(t, fn) {
    this.acts.push({ t, fn });
  }
  /** Hands back to where they rest: usually behind, sometimes in front. */
  fold(t) {
    this.soon(t, () => this.both(Math.random() < 0.72 ? "behind" : "front", 0.95));
  }

  /* ---- what happens at the table */

  potted() {
    if (this.acts.length) return;
    this.soon(0.35, () => (this.bob = 0.9));
  }
  foul() {
    this.acts.length = 0;
    this.soon(0.2, () => {
      this.arms.R.to("halt", 0.6);
      this.arms.L.to("side", 0.7);
    });
    this.fold(2.1);
  }
  /** @param {object} to  somebody's chair, or where they stand */
  invite(to) {
    this.gazeAt = to;
    this.soon(0.15, () => this._toward(to, 0.65));
    this.fold(1.5);
    this.soon(1.7, () => (this.gazeAt = null));
  }
  /** The frame is over. */
  finish(to) {
    this.acts.length = 0;
    this.gazeAt = to;
    this.soon(0.5, () => this._toward(to, 0.75));
    this.soon(2.1, () => this.both("clap", 0.8));
    this.soon(5.4, () => (this.gazeAt = null));
    this.fold(5.2);
  }
  _toward(to, time) {
    const a = turned(Math.atan2(to.y - this.now.y, to.x - this.now.x) - this.way);
    const s = a > 0 ? "L" : "R";
    this.arms[s].to("give", time);
    this.arms[s === "L" ? "R" : "L"].to("side", time);
  }

  /** @param {object} w { show, watch } */
  update(dt, w) {
    const on = !!w && w.show > 0 && !!this.st;
    const was = this.group.visible;
    this.group.visible = on;
    if (!on) return was;
    this.clock += dt;
    for (const a of this.acts) a.t -= dt;
    const due = this.acts.filter((a) => a.t <= 0);
    this.acts = this.acts.filter((a) => a.t > 0);
    due.forEach((a) => a.fn());
    let busy = !was || this.dirty || this.walking;
    this.dirty = false;
    if (this.walking) this.gone += dt;
    for (const a of [this.arms.L, this.arms.R]) busy = a.step(dt) || busy;
    if (this.arms.L.name === "clap" || this.arms.L.k < 1) busy = true;
    const walking = this.walking;
    const base = walking ? this.route.pose(Math.max(0, this.gone)) : this.st.up;
    /* eyes on the ball */
    const at = this.gazeAt ?? w.watch;
    const here = [this.place.X(...base.hips), this.place.Y(...base.hips)];
    let [yaw, nod] = [0, 0.05];
    if (at) {
      yaw = clamp(turned(Math.atan2(at.y - here[1], at.x - here[0]) - this.way - (walking ? base.way : 0)), -1.05, 1.05);
      nod = clamp(Math.atan2(this.gazeAt ? 0.2 : 0.75, Math.hypot(at.y - here[1], at.x - here[0])) - 0.18, -0.1, 0.42);
    }
    const f = 1 - Math.exp(-dt * 2.6);
    const l = this.eyes;
    if (Math.abs(yaw - l[0]) + Math.abs(nod - l[1]) > 0.004) busy = true;
    l[0] += (yaw - l[0]) * f;
    l[1] += (nod - l[1]) * f;
    this._blink(dt);
    if (this.bob > 0) (this.bob = Math.max(0, this.bob - dt)), (busy = true);
    // Breathing and shifting weight: a few times a second is plenty.
    this.idle = (this.idle ?? 0) + dt;
    if (!busy && this.blink.value === this.shut && this.idle < 0.1) return false;
    this.idle = 0;
    this.shut = this.blink.value;
    this.show.value = w.show;
    this.hair.far(true);
    const t = this.clock;
    const still = 1 - (base.going ?? 0);
    const sway = Math.sin(t * 0.37) * still;
    const dip = this.bob > 0 ? 0.16 * Math.sin((1 - this.bob / 0.9) * Math.PI) : 0;
    const pose = {
      ...base,
      hips: add(base.hips, [0.004 * Math.sin(t * 0.5) * still, 0.014 * sway, -0.003 * Math.abs(sway)]),
      hip: [base.hip[0] + 0.03 * sway, base.hip[1], base.hip[2] + 0.018 * sway],
      back: [base.back[0] + l[0] * 0.28, base.back[1] + 0.008 * Math.sin(t * 1.5) * still - dip * 0.12, base.back[2] - 0.02 * sway],
      look: [(base.way ?? 0) + l[0], 1.45 - l[1] - dip, 0.02 * sway],
    };
    const way = base.way ?? 0;
    const [c, s] = [Math.cos(way), Math.sin(way)];
    const world = ([x, y, z]) => [c * x - s * y, s * x + c * y, z];
    const swing = (base.swing ?? 0) * (base.going ?? 0);
    const arms = { elbowR: null, sure: 0, pen: null };
    const roots = {};
    for (const k of ["L", "R"]) {
      const a = this.arms[k];
      const h = a.now;
      const side = a.side;
      const at = [...h.at];
      if (a.name === "side") at[0] += 0.15 * swing * side;
      if (a.name === "clap" && a.k >= 1) at[1] += side * (0.045 + 0.05 * Math.sin(t * 15));
      const wrist = add(pose.hips, world(at));
      const root = this._palm(side, wrist, world(h.to), world(h.palm));
      roots[k] = { root, bend: h.curl };
      arms["wrist" + k] = wrist;
      arms["pole" + k] = world(h.elbow);
    }
    this.low.value = 0;
    this.gaze.value = 0.02;
    this.seen = bones(pose, arms, this.bones);
    this._bones();
    const { X, Y } = this.place;
    this.now = { x: here[0], y: here[1], way: this.way + way, m: 1, feet: pose.feet.map((p) => [X(p[0], p[1]), Y(p[0], p[1]), p[2]]), toes: pose.toes.map((a) => this.way + a) };
    this._hands(roots.L, roots.R);
    this._feet(pose);
    this.stick.group.visible = this.longer.visible = this.cube.visible = false;
    return true;
  }
}

/* ------------------------------------------------------------ everybody */

export class Company {
  /** @param {THREE.Scene} scene, @param {THREE.Group} cue  to copy */
  constructor(scene, cue) {
    this.scene = scene;
    this.cue = cue;
    this.players = [];
    this.at = ["seat", "seat"]; // seat | rise | table | leave | hidden
    this.k = [1, 1]; // 1 sitting, 0 on their feet
    this.t = [0, 0];
    this.referee = null;
    this.active = 0; // who is at the table, or was last
    this.heard = null; // told of footsteps
    this.sphere = new THREE.Sphere(new THREE.Vector3(), 1.05);
    this.frustum = new THREE.Frustum();
  }

  /** Somebody new in the hall. */
  add(player, i) {
    this.players[i] = player;
    player.other = this.cue.clone();
    player.other.visible = false;
    this.scene.add(player.group, player.other);
    this.sit(i);
  }
  judge(referee) {
    this.referee = referee;
    this.scene.add(referee.group);
    referee.stand(0);
  }

  /** Where somebody stands in front of their chair. */
  front(i) {
    return FRONT[i];
  }
  /** Nobody else in the hall: practice. */
  empty() {
    this.at = ["hidden", "hidden"];
  }

  /** In the chair, at once. */
  sit(i) {
    const p = this.players[i];
    this.at[i] = "seat";
    this.k[i] = 1;
    p?.post(FRONT[i].x, FRONT[i].y, FRONT[i].way);
  }
  /** Their turn: up out of the chair. They are at the table once risen. */
  call(i) {
    if (this.at[i] === "table") return;
    if (this.at[i] === "leave") {
      // Called back before they had sat down.
      this.at[i] = "table";
      this.k[i] = 0;
      return;
    }
    this.at[i] = "table";
  }
  /** Straight to the table: the camera has only just come to them. */
  take(i) {
    this.at[i] = "table";
    this.k[i] = 0;
  }
  /** Not to be seen: this is whose eyes we look through. */
  hide(i) {
    this.at[i] = "hidden";
  }
  /**
   * Back to the chair.
   * @param {boolean} cut  the picture has just changed: most of the way is done
   */
  leave(i, cut) {
    const p = this.players[i];
    if (!p || this.at[i] === "seat" || this.at[i] === "leave") return;
    if (this.at[i] === "hidden" || !p.now) return this.sit(i);
    const time = p.go(FRONT[i].x, FRONT[i].y, FRONT[i].way);
    this.at[i] = "leave";
    this.k[i] = 0;
    this.t[i] = cut ? Math.max(0, time - 1.7) : 0;
  }

  /** What to draw with the hall, when the picture is of whoever plays. */
  others() {
    const list = this.referee ? [this.referee.group] : [];
    this.players.forEach((p, i) => (i !== this.active || this.at[i] !== "table") && list.push(p.group, p.other));
    return list;
  }

  /** Can the camera see somebody standing there? */
  _sees(camera, x, y) {
    this.sphere.center.set(x, y, GROUND + 0.95);
    return this.frustum.intersectsSphere(this.sphere);
  }

  /**
   * @param {object|null} w  { watch: what to look at, camera } or
   *   null when nobody is to be seen
   * @returns {boolean} whether something moved
   */
  update(dt, w) {
    let moved = false;
    if (w) w.camera.updateMatrixWorld();
    if (w) this.frustum.setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(w.camera.projectionMatrix, w.camera.matrixWorldInverse));
    for (const i of [0, 1]) {
      const p = this.players[i];
      if (!p) continue;
      const mine = this.at[i] === "table" && this.active === i;
      p.aside = !mine;
      if (mine) {
        if (p.other.visible) (p.other.visible = false), (moved = true);
        continue;
      }
      let walk = null;
      if (this.at[i] === "leave") {
        const was = this.t[i];
        this.t[i] += dt;
        walk = p.route ? this.t[i] : null;
        if (w && p.now && p.route?.heard(was, this.t[i])) this.heard?.(p.now.x, p.now.y);
        if (!p.route || this.t[i] >= p.route.time + 0.15) {
          this.at[i] = "seat";
          p.route = null;
          walk = null;
        }
      } else if (this.at[i] === "seat" && this.k[i] < 1) this.k[i] = Math.min(1, this.k[i] + dt / LOWER);
      const there = p.now ?? FRONT[i];
      const show = !!w && this.at[i] !== "hidden" && this.at[i] !== "table" && this._sees(w.camera, there.x, there.y);
      // Sitting still, a few times a second will do.
      const busy = walk !== null || this.k[i] < 1 || !!p.act;
      p.wait = (p.wait ?? 0) + dt;
      if (show && p.group.visible && !busy && p.wait < 0.1) continue;
      const drawn = p.update(p.wait, show ? { down: 0, pull: 0.05, show: 1, walk, sit: this.k[i], rising: false, watch: w.watch, far: true } : null);
      p.wait = 0;
      if (p.other.visible !== show) (p.other.visible = show), (moved = true);
      if (drawn && show) lay(p);
      moved = drawn || moved;
    }
    const r = this.referee;
    if (r) {
      const there = r.now ?? r.st;
      moved = r.update(dt, w && this._sees(w.camera, there.x, there.y) ? { show: 1, watch: w.watch } : null) || moved;
    }
    return moved;
  }

  /** Would somebody setting off now bump into whoever is on the way back?
   *  @param {Walk} route  in the frame of player i */
  crossing(i) {
    const [a, b] = [this.players[i], this.players[1 - i]];
    if (this.at[1 - i] !== "leave" || !a?.route || !b?.route) return false;
    for (let t = 0; t < 5; t += 0.15) {
      const p = a.route.pose(Math.min(t, a.route.time)).hips;
      const q = b.route.pose(Math.min(this.t[1 - i] + t, b.route.time)).hips;
      if (Math.hypot(a.place.X(...p) - b.place.X(...q), a.place.Y(...p) - b.place.Y(...q)) < 0.72) return true;
    }
    return false;
  }

  /**
   * Where the referee should be for this shot: clear of the player and of the
   * line they look along, and no further to walk than need be.
   * @param {object} s  { x, y, angle } of the cue ball and the shot
   */
  clear(s, at = false) {
    const r = this.referee;
    if (!r) return;
    const [c, n] = [Math.cos(s.angle), Math.sin(s.angle)];
    const body = [s.x - c * 0.95, s.y - n * 0.95];
    let best = [Infinity, 0];
    POSTS.forEach((p, i) => {
      let cost = i === r.at ? 0 : 0.35 + 0.12 * Math.hypot(p.x - POSTS[r.at].x, p.y - POSTS[r.at].y) + 0.03 * i;
      const near = Math.hypot(p.x - body[0], p.y - body[1]);
      cost += 3 * Math.max(0, 1.5 - near);
      // In the player's eyes, beyond the ball.
      const [dx, dy] = [p.x - body[0], p.y - body[1]];
      const off = Math.abs(turned(Math.atan2(dy, dx) - s.angle));
      cost += 4 * Math.max(0, 0.32 - off);
      // Nor between the cameras and whoever is sitting down.
      if (Math.sign(p.y) === Math.sign(SEATS[1 - this.active].y)) cost += 1.5;
      // Nor in the way of the cue as it goes back.
      const back = Math.abs(turned(Math.atan2(p.y - s.y, p.x - s.x) - s.angle - Math.PI));
      if (Math.hypot(p.x - s.x, p.y - s.y) < 2.4) cost += 5 * Math.max(0, 0.45 - back);
      if (cost < best[0]) best = [cost, i];
    });
    if (at) return r.stand(best[1]);
    if (best[1] === r.at) return;
    // Not into the path of a player who is on the move: if there is one, wait
    // until they are by; if that takes too long, stay for now.
    const [from, was, route, gone] = [r.now, r.at, r.route, r.gone];
    r.move(best[1]);
    if (!r.route) return;
    const meets = (delay) =>
      [0, 1].some((i) => {
        const p = this.players[i];
        if (!p?.route || this.at[i] === "seat" || this.at[i] === "hidden") return false;
        const t0 = this.at[i] === "leave" ? this.t[i] : 0;
        for (let t = 0; t < delay + r.route.time + 0.5; t += 0.2) {
          if (this.at[i] === "leave" && t0 + t > p.route.time + 0.6) break; // in the chair by then
          const a = r.route.pose(Math.min(Math.max(0, t - delay), r.route.time)).hips;
          const b = p.route.pose(Math.min(t0 + t, p.route.time)).hips;
          if (Math.hypot(r.place.X(...a) - p.place.X(...b), r.place.Y(...a) - p.place.Y(...b)) < 0.7) return true;
        }
        return false;
      });
    const delay = [0, 0.8, 1.6, 2.4, 3.2, 4, 5].find((d) => !meets(d));
    if (delay !== undefined) return void (r.gone = -delay);
    r.stand(was);
    if (route && gone < route.time) (r.now = from), r.go(POSTS[was].x, POSTS[was].y, POSTS[was].way), (r.gone = 0);
  }
}
const X = new THREE.Vector3(1, 0, 0);
/** Put a player's own cue into their hands. */
function lay(p) {
  const { tip, dir } = p.cue;
  const a = p.out(tip);
  p.other.position.copy(a);
  p.other.quaternion.setFromUnitVectors(X, p.out(add(tip, dir)).sub(a).normalize());
}
