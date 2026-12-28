/**
 * arms.js: how the player's own arms move, seen in first person.
 *
 * The hands belong to the cue: the bridge keeps its groove on the shaft and
 * the other hand keeps its hold, in the same frame that the cue moves, so
 * neither can lag behind it. Everything further up the arm follows from bone
 * lengths: each elbow is found from the wrist and the shoulder. Only the parts
 * that carry weight (elbow, the set of the wrist) trail a little on a turn.
 *
 * Worked out in the cue's level frame: x along the shot, y to the left, z up,
 * from the point where the tip meets the ball. A left-handed player is the
 * same thing mirrored in y.
 */
import * as THREE from "../../vendor/three.min.js";
import { BALL, TABLE } from "../config.js";
import { POTTED } from "../physics/engine.js";
import { setRod } from "./lighting.js";
import { solidAt, topAt } from "./lie.js";
import { Rest, RESTS, SETS, chooseRest } from "./rest.js";
import { ANGLES, Hand, Sleeve, WRIST, anglesOf } from "./hands.js";
import data from "./hands-data.js";

export const SKINS = {
  fair: { name: "Fair", hex: "#eac3ab" },
  tan: { name: "Medium", hex: "#d3a184" },
  brown: { name: "Brown", hex: "#9a694e" },
  dark: { name: "Dark", hex: "#5b3826" },
};
export const SHIRTS = {
  white: { name: "White", hex: "#eef0f2" },
  black: { name: "Black", hex: "#1b1c20" },
  blue: { name: "Blue", hex: "#2f4f86" },
  claret: { name: "Claret", hex: "#6d1f2e" },
};

const { R } = BALL;
const { HL, HW, railTop } = TABLE;
const HOLD = [1.18, 0.8]; // from the tip to the back hand: down on the shot, standing over it
export const BRIDGE = 0.26; // from the cue ball to the bridge, when there is room
const FOREARM = 0.262;
const UPPER = 0.3;
const LIFT = 0.12; // how high the cue is carried before the player gets down
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const mix = (a, b, k) => a + (b - a) * k;
const ramp = (v, a, b) => {
  const k = clamp((v - a) / (b - a), 0, 1);
  return k * k * (3 - 2 * k);
};
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

/** A value that settles on its target without overshooting. */
class Eased {
  constructor(x = 0) {
    this.x = x;
    this.v = 0;
  }
  set(x) {
    this.x = x;
    this.v = 0;
  }
  /** @returns {boolean} true while it is still moving */
  to(target, time, dt, eps = 1e-4) {
    const d = this.x - target;
    if (Math.abs(d) < eps && Math.abs(this.v) < eps * 10) {
      const moved = d !== 0;
      this.set(target);
      return moved;
    }
    const w = 2 / time;
    const k = w * dt;
    const e = 1 / (1 + k + 0.48 * k * k + 0.235 * k * k * k);
    const t = (this.v + w * d) * dt;
    this.v = (this.v - w * t) * e;
    this.x = target + (d + t) * e;
    return true;
  }
}

/** A hand's turn and place as a 3x4 matrix in rows, mirrored in x if asked. */
export function frame(q, at, mirror = 1) {
  const e = new THREE.Matrix4().makeRotationFromQuaternion(q).elements;
  return [e[0] * mirror, e[4], e[8], at[0], e[1] * mirror, e[5], e[9], at[1], e[2] * mirror, e[6], e[10], at[2]];
}
export const join = (a, b) => {
  const o = new Array(12);
  for (let r = 0; r < 12; r += 4)
    for (let c = 0; c < 4; c++) o[r + c] = a[r] * b[c] + a[r + 1] * b[4 + c] + a[r + 2] * b[8 + c] + (c === 3 ? a[r + 3] : 0);
  return o;
};
export const through = (m, [x, y, z]) => V(m[0] * x + m[1] * y + m[2] * z + m[3], m[4] * x + m[5] * y + m[6] * z + m[7], m[8] * x + m[9] * y + m[10] * z + m[11]);

/** The bridge hand from above, metres from the groove: along the cue, and out
 *  to the side of the fingers. */
const PALM = [[0.134, 0.012], [0.125, 0.045], [0.12, 0.03], [0.1, -0.005], [0.1, 0.02], [0.1, 0.06], [0.08, 0.04], [0.08, 0.085], [0.055, 0.105], [0.055, -0.02], [0.05, 0.02], [0.045, 0.065], [0.02, -0.02], [0.015, 0.04], [0.015, 0.09], [-0.012, -0.032], [0.02, -0.034], [-0.02, 0.01], [-0.02, 0.065], [-0.05, 0.03], [-0.05, 0.08], [-0.08, 0.02], [-0.08, 0.055], [-0.1, 0.04], [-0.1, 0.08]];
export const POSES = data.bridge.map((b) => ({ height: b.height, q: new THREE.Quaternion(...b.q).normalize(), at: b.at, bend: anglesOf(b.bend) }));
export const GRIP = { q: new THREE.Quaternion(...data.grip.q).normalize(), at: data.grip.at, bend: anglesOf(data.grip.bend) };
export const GRIP_FRAME = frame(GRIP.q, GRIP.at, -1);
export const GRIP_WRIST = through(GRIP_FRAME, WRIST);
/** A hand with nothing to do: thumb, then each finger. */
/** A hand with nothing to do, at the end of a hanging arm. */
export const HANG = anglesOf([[14, 20, 6, 14, 26], [28, -2, 40, 24], [32, 0, 44, 26], [36, 2, 46, 28], [40, 4, 44, 26]]);
export const EASY = anglesOf([[0, 28, 0, 4, 18], [16, -4, 28, 16], [20, 0, 32, 18], [24, 4, 34, 20], [26, 9, 32, 18]]);

/**
 * The bridge for a height above whatever it stands on, loosened by `easy`.
 * @param {Float64Array} bend  where to write the angles
 */
export function bridgeFor(h, easy = 0, bend = new Float64Array(ANGLES)) {
  let i = 0;
  while (i < POSES.length - 2 && h > POSES[i + 1].height) i++;
  const [a, b] = [POSES[i], POSES[i + 1]];
  const k = clamp((h - a.height) / (b.height - a.height), 0, 1);
  for (let j = 0; j < ANGLES; j++) bend[j] = mix(mix(a.bend[j], b.bend[j], k), EASY[j], easy);
  return { bend, height: mix(a.height, b.height, k), frame: frame(a.q.clone().slerp(b.q, k), a.at.map((v, j) => mix(v, b.at[j], k))) };
}

export class Arms {
  constructor() {
    this.group = new THREE.Group();
    this.group.visible = false;
    this.on = true;
    this.mirror = 1; // -1 for a left-handed player
    this.k = 0; // 0 away, 1 at the table
    this.tall = 0; // 0 head down by the cue, 1 standing over it
    this.want = null;
    this.eye = V();
    /** How the cue is being carried, off the line of the shot. */
    this.carry = { back: 0, lift: 0, nose: 0, hold: HOLD[0], span: HOLD[0] - BRIDGE };

    this.bridge = new Hand(1);
    this.grip = new Hand(1);
    this.front = new Sleeve();
    this.back = new Sleeve();
    this.rest = new Rest();
    this.rested = false; // too far for a hand: the cue lies in a rest
    this.group.add(this.bridge.mesh, this.grip.mesh, this.front.mesh, this.back.mesh, this.rest.group);

    this.spot = null; // where the bridge is meant to be: { d, floor }
    this.d = new Eased(BRIDGE);
    this.ground = new Eased();
    this.high = new Eased(POSES[2].height);
    this.air = new Eased(); // the bridge is off the table, moving to a new place
    this.set = new Eased(); // the wrist gives a little as the player turns
    this.sway = new Eased(); // and so does the elbow
    this.bend = new Float64Array(ANGLES);
    this.fist = new Float64Array(ANGLES);
  }

  /** @param {object} s settings: arms, hand, skin, shirt */
  configure(s) {
    this.on = s.arms !== "off";
    this._faint(s.arms === "faint");
    this.mirror = s.hand === "left" ? -1 : 1;
    this.bridge.flip(this.mirror < 0);
    this.grip.flip(this.mirror > 0);
    for (const h of [this.bridge, this.grip]) {
      h.material.color.set(SKINS[s.skin]?.hex ?? SKINS.tan.hex);
      h.deep.value = s.skin === "dark" ? 0.8 : s.skin === "brown" ? 0.45 : 0;
    }
    for (const a of [this.front, this.back]) a.material.color.set(SHIRTS[s.shirt]?.hex ?? SHIRTS.white.hex).multiplyScalar(0.92);
    this.dirty = true;
  }

  /** See-through arms: their depth is laid down first, so that only the nearest
   *  surface shows, and that thinly. */
  _faint(on) {
    const parts = [this.bridge, this.grip, this.front, this.back];
    if (on && !this.under) {
      this.under = parts.map(({ mesh }) => {
        const m = mesh.material.clone();
        m.onBeforeCompile = mesh.material.onBeforeCompile;
        m.customProgramCacheKey = mesh.material.customProgramCacheKey;
        m.colorWrite = false;
        const under = new THREE.Mesh(mesh.geometry, m);
        under.frustumCulled = under.matrixAutoUpdate = false;
        under.renderOrder = 4;
        mesh.add(under);
        return under;
      });
    }
    this.under?.forEach((u) => (u.visible = on));
    for (const { mesh } of parts) {
      mesh.material.transparent = on;
      mesh.material.opacity = on ? 0.36 : 1;
      mesh.material.depthWrite = !on;
      mesh.material.needsUpdate = true;
      mesh.renderOrder = on ? 5 : 0;
    }
  }

  /**
   * Say where the cue is. Called whenever it moves.
   * @param {object|null} w { ball, angle, strike, pull, balls }, or null when the
   *                       player is not at the table
   */
  aim(w) {
    this.want = w;
    this.dirty = true;
  }

  /** Where to put the bridge: near the ball, on cloth or rail but not half on
   *  each, at a height the hand can make, and clear of other balls. The whole
   *  hand is tried on the table as it is, not only its middle.
   *  @param {number} hand  whose: 1 a left hand on the table, -1 a right one;
   *    left out, your own */
  _place(at, ca, sa, balls, hand = 0) {
    const low = POSES[0].height;
    const high = POSES[POSES.length - 1].height;
    const m = hand || this.mirror;
    const kept = hand ? null : this.spot;
    let best = null;
    for (let d = 0.1; d <= 0.441; d += 0.02) {
      const o = at(d);
      let floor = 0;
      let [on, all] = [0, 0];
      // On a very low cue the hand lies beside it: try it there.
      const beside = Math.max(0, low - o.z) * 0.9;
      for (const [x, y] of PALM) {
        const v = (y + beside) * m;
        const z = topAt(o.x + ca * x - sa * v, o.y + sa * x + ca * v, true);
        if (z > floor) floor = z;
        if (z > 0) on++;
        if (z >= 0) all++;
      }
      let cost = Math.abs(d - BRIDGE) * 2 + (kept && Math.abs(d - kept.d) < 0.001 ? 0 : 0.08);
      // Half on the timber and half in the air over the cloth is awkward.
      if (floor > 0) cost += 0.06 + 0.7 * Math.min(1, (all - on) / PALM.length);
      const h = o.z - floor;
      cost += Math.max(0, h - high) * 25 + Math.max(0, low - 0.012 - h) * 25;
      for (let i = 1; i < balls.length; i++) {
        const b = balls[i];
        if (b.state >= POTTED) continue;
        const dx = b.x - o.x;
        const dy = b.y - o.y;
        const u = clamp(dx * ca + dy * sa, -0.105, 0.105);
        const v = clamp((dy * ca - dx * sa) * m - beside, -0.03, 0.112);
        const gap = Math.hypot(dx * ca + dy * sa - u, (dy * ca - dx * sa) * m - beside - v) - R;
        if (gap < 0.003) cost += 1.2 + (0.003 - gap) * 10;
      }
      if (!best || cost < best.cost) best = { cost, d, floor };
    }
    return best;
  }

  /**
   * Once a frame.
   * @param {object} eye
   *   position  the camera
   *   ready     it is where the player's head would be
   *   down      0 standing at the table, 1 down on the shot
   *   leave     0..1, getting up after a shot
   * @returns true while anything is moving
   */
  update(dt, eye) {
    const w = this.want;
    const near = this.on && w && eye.ready;
    const was = this.k;
    this.k = clamp(this.k + (near ? dt / 0.42 : -dt / 0.26), 0, 1);
    if (this.k !== was || this.eye.distanceToSquared(eye.position) > 1e-9) this.dirty = true;
    this.eye.copy(eye.position);
    if (w) this.shot = w;
    const show = this.k > 0 && !!this.shot && eye.leave < 1;
    if (this.group.visible !== show) {
      this.group.visible = show;
      this.dirty = true;
      if (!show) for (let i = 1; i < 8; i++) setRod(i, null);
    }
    if (!show) {
      this.spot = null;
      this._carry(1, ramp(eye.leave, 0, 1), 0);
    }
    if (!show || (!this.dirty && !this.moving)) {
      const d = this.dirty;
      this.dirty = false;
      return d;
    }
    this.dirty = false;
    this.moving = this._pose(dt, eye, was === 0);
    return true;
  }

  /** The cue goes where the hands take it: held up and back while standing,
   *  and drawn away once the shot is over. */
  _carry(down, leave, air) {
    const c = this.carry;
    const up = 1 - down;
    c.back = 0.15 * up + 0.62 * leave * leave;
    c.lift = LIFT * up + 0.05 * leave;
    c.nose = air * 0.02;
    c.hold = mix(HOLD[0], HOLD[1], this.tall);
    c.span = c.hold - this.d.x;
    return c;
  }

  /** Is the white out of reach of a hand on the table? The nearest place to
   *  stand decides, straight behind the cue or a little to either side. */
  _far(ball, angle) {
    let near = 9;
    const [bx, by] = [ball.x - 0.29 * Math.cos(angle), ball.y - 0.29 * Math.sin(angle)];
    for (let t = -0.6; t < 0.65; t += 0.1) {
      const [dx, dy] = [-Math.cos(angle + t), -Math.sin(angle + t)];
      const way = Math.min(Math.abs(dx) < 1e-6 ? 9 : ((HL + 0.155) * Math.sign(dx) - bx) / dx, Math.abs(dy) < 1e-6 ? 9 : ((HW + 0.155) * Math.sign(dy) - by) / dy);
      near = Math.min(near, way * (1 + 0.2 * Math.abs(t)));
    }
    // Not back and forth between the two on the edge of it.
    return near > (this.rested ? 1.02 : 1.06);
  }

  /** The rest in place of the bridge hand: lying ahead, its stick coming back
   *  past the player's side. In the frame of the shot, like all the rest. */
  _rest(dt, fresh, { at, ce, balls, out, top, lift }) {
    const r = chooseRest(at, balls, ce, top);
    const joint = V(r.base[0], r.base[1], RESTS[r.kind].join + r.lift);
    const { stick } = SETS[0];
    let slope = (0.0135 - joint.z) / stick;
    for (let s = 0.08; s < stick; s += 0.04) slope = Math.max(slope, (top(joint.x + r.dir[0] * s, joint.y + r.dir[1] * s) + 0.0145 - joint.z) / s);
    const dir = V(r.dir[0], r.dir[1], slope).normalize();
    // It slides to a better place rather than jump there.
    const k = fresh || !this.lain ? 1 : 1 - Math.exp(-dt / 0.07);
    const was = (this.lain ??= { joint: joint.clone(), dir: dir.clone() });
    const busy = was.joint.distanceToSquared(joint) + was.dir.distanceToSquared(dir) > 1e-9;
    was.joint.lerp(joint, busy ? k : 1);
    was.dir.lerp(dir, busy ? k : 1).normalize();
    const j = was.joint.clone();
    j.z += lift;
    const o = out(j);
    const way = o.clone().sub(out(j.clone().add(was.dir))).normalize();
    this.rest.lay(r.kind, o, way, stick);
    setRod(4, o, 0.008, o.clone().addScaledVector(way, -stick), 0.0135);
    return busy;
  }

  _pose(dt, eye, fresh) {
    const { ball, angle, strike, pull, balls } = this.shot;
    const { side, height, elev } = strike;
    const m = this.mirror;
    const [ca, sa, ce, se] = [Math.cos(angle), Math.sin(angle), Math.cos(elev), Math.sin(elev)];
    // The cue's axis, measured back from where the tip meets the ball.
    const deep = R * Math.sqrt(Math.max(0, 1 - side * side - height * height));
    const ox = ball.x + R * (side * sa + height * ca * se) - deep * ca * ce;
    const oy = ball.y + R * (-side * ca + height * sa * se) - deep * sa * ce;
    const oz = ball.z + R * height * ce + deep * se;
    const world = [ca, -sa * m, 0, ox, sa, ca * m, 0, oy, 0, 0, 1, 0];
    const out = (v) => V(ox + ca * v.x - sa * v.y * m, oy + sa * v.x + ca * v.y * m, v.z);

    /* ---- how fast the player is turning ---- */
    if (fresh) this.last = angle;
    const spin = clamp(Math.atan2(Math.sin(angle - this.last), Math.cos(angle - this.last)) / Math.max(dt, 1e-3), -3, 3) * m;
    this.last = angle;
    this.tall = ramp(eye.position.z, 0.44, 0.85);
    const { tall } = this;
    let busy = this.set.to(-spin * 0.035, 0.12, dt);
    busy = this.sway.to(-spin * 0.02, 0.2, dt, 1e-5) || busy;

    const rested = this._far(ball, angle);
    const swapped = rested !== this.rested;
    this.rested = rested;
    this.bridge.mesh.visible = this.front.mesh.visible = !rested;
    this.rest.group.visible = rested;
    if (swapped) this.lain = null;

    /* ---- where the bridge goes ---- */
    const spot = this._place((d) => ({ x: ox - ca * ce * d, y: oy - sa * ce * d, z: oz + se * d }), ca, sa, balls);
    this.spot = spot;
    const down = ramp(eye.down, 0, 1);
    const need = oz + se * spot.d - spot.floor;
    if (fresh || down < 0.5) {
      // Still in the air: head straight for the right place.
      this.d.set(spot.d);
      this.ground.set(spot.floor);
      this.high.set(need);
      this.air.set(0);
    }
    // Otherwise pick the hand up, carry it across and put it down again.
    busy = this.d.to(spot.d, 0.1, dt) || busy;
    busy = this.ground.to(spot.floor, 0.09, dt) || busy;
    busy = this.high.to(need, 0.06, dt) || busy;
    const hop = clamp(Math.abs(spot.d - this.d.x) / 0.05 + Math.abs(spot.floor - this.ground.x) / 0.03, 0, 1);
    busy = this.air.to(hop, 0.07, dt, 1e-3) || busy;

    /* ---- the carry ---- */
    // Away: below and behind the edge of the picture. In: up into it.
    const gone = 1 - ramp(this.k, 0, 1);
    const off = ramp(eye.leave, 0, 1);
    const c = this._carry(down, off, this.air.x);
    const slip = 0.5 * gone;
    const hand = V(-ce * this.d.x - 0.1 * (1 - down) - slip - 0.62 * off * off, 0, oz + se * this.d.x + c.lift + c.nose + 0.05 * gone);

    /* ---- the bridge hand ---- */
    const flight = clamp(Math.max(this.air.x * 0.8, 1 - ramp(eye.down, 0.35, 0.86), off * 1.4, gone), 0, 1);
    const pose = bridgeFor(this.high.x, flight * 0.75, this.bend);
    // On a very low cue the hand lies beside it.
    const under = Math.max(0, pose.height - this.high.x);
    hand.y = under * 0.9 + 0.05 * off;
    hand.z += under * (1 - flight);
    // Taller than the hand can reach: stand on the fingertips a little.
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0.2 * flight, this.set.x, "ZYX"));
    const place = join(world, join(frame(q, [hand.x, hand.y, hand.z]), pose.frame));
    this.bridge.pose(this.bend, place);
    this.bridge.floor.value = this.ground.x - 0.03 * flight;
    const wrist = through(join(frame(q, [hand.x, hand.y, hand.z]), pose.frame), WRIST);

    /* ---- the arm behind it ---- */
    const ex = (eye.position.x - ox) * ca + (eye.position.y - oy) * sa;
    const ez = eye.position.z;
    // With the eye right down on the cloth the arm lies low and wide, so that
    // it never comes between the eye and the table.
    const low = clamp((0.3 - ez) / 0.16, 0, 1);
    const sz = Math.max(mix(0.17, 0.085, low) + Math.max(0, ez - 0.3) * 0.6, wrist.z + mix(0.06, 0.02, low));
    const sy = mix(0.2, 0.33, low);
    // As far back as the arm is long, or out of sight if that is further.
    const level = Math.sqrt(Math.max(0.03, 0.548 ** 2 - (sy - wrist.y) ** 2 - (sz - wrist.z) ** 2));
    const shoulder = V(Math.min(wrist.x - level, ex + mix(0.15, -0.12, tall)), sy, sz);
    const elbow = bendArm(wrist, shoulder, FOREARM, UPPER, V(0.1, 0.8, -0.55), 0.045);
    elbow.y += this.sway.x;
    const ew = out(elbow);
    const bed = Math.max(Math.abs(ew.x) - HL, Math.abs(ew.y) - HW) > -0.03 ? railTop : 0;
    elbow.z = Math.max(elbow.z, bed + 0.05);
    const [w1, e1, s1] = [out(wrist), out(elbow), out(shoulder)];
    this.front.set(w1, e1, s1, V(0, 0, 1));

    /* ---- the striking hand ---- */
    // Head down, it is behind the player's eyes.
    const seen = tall > 0.02;
    this.grip.mesh.visible = this.back.mesh.visible = seen;
    const along = (p) => V(-ce * (c.hold + p) - c.back - slip * 0.6, 0, oz + se * (c.hold + p) + c.lift - 0.1 * gone);
    const g = along(pull);
    // The fist rolls round the cue until the wrist faces the elbow. That makes
    // the rest flat: x along the cue, n from the cue toward the elbow.
    const roll = mix(0.09, 0.8, tall);
    const ax = V(ce, 0, -se);
    const n = V(se * Math.cos(roll), -Math.sin(roll), ce * Math.cos(roll));
    const link = Math.hypot(GRIP_WRIST.x, GRIP_WRIST.z);
    const rest = Math.atan2(GRIP_WRIST.x, GRIP_WRIST.z);
    // Down on the shot the elbow is a hinge, set above the hand at the moment
    // of contact. Forearm and hand are two links from there to the cue.
    let hx = pull - 0.05;
    let hn = 0.366;
    const far = FOREARM + link - 0.003;
    // At full stretch the elbow gives, as it does in a real stroke.
    if (Math.hypot(hx, hn) > far) hn = Math.sqrt(Math.max(0.012, far * far - hx * hx));
    const D = Math.hypot(hx, hn);
    const beta = Math.acos(clamp((D * D + link * link - FOREARM * FOREARM) / (2 * D * link), -1, 1));
    // Standing, the elbow goes back with the cue and the wrist stays easy.
    const cock = mix(clamp(Math.atan2(hx, hn) - beta - rest, -0.7, 0.7), -0.12, tall);
    const wx = link * Math.sin(rest + cock);
    const wn = link * Math.cos(rest + cock);
    hx = mix(hx, wx - 0.78 * FOREARM, tall);
    hn = mix(hn, wn + 0.62 * FOREARM, tall);
    const elbow2 = g.clone().addScaledVector(ax, hx).addScaledVector(n, hn);
    // Fingers open as the hand tips on the cue, and close through the ball.
    const loose = clamp(Math.abs(cock) * 0.7, 0, 0.4);
    for (let j = 0; j < ANGLES; j++) this.fist[j] = GRIP.bend[j] * (j < 5 ? 1 : 1 - loose * (j < 9 ? 0.35 : 1));
    const by = V().crossVectors(n, ax);
    const q2 = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(ax, by, n)).multiply(new THREE.Quaternion().setFromAxisAngle(V(0, 1, 0), cock));
    const fist = join(frame(q2, [g.x, g.y, g.z]), GRIP_FRAME);
    const wrist2 = through(fist, WRIST);
    const [w2, e2] = [out(wrist2), out(elbow2)];
    if (seen) {
      this.grip.pose(this.fist, join(world, fist));
      this.grip.floor.value = -1;
      const s2 = out(V(Math.min(ex - 0.02, elbow2.x - 0.05), -0.3, ez - 0.25));
      const face = by.clone().multiplyScalar(-1);
      this.back.set(w2, e2, s2, out(face).sub(out(V())));
    }

    /* ---- shadows on the cloth ---- */
    const tip = (x, y) => out(V(hand.x + x, hand.y + y, this.ground.x + 0.012 + 0.6 * (hand.z - this.ground.x - pose.height)));
    setRod(1, out(V(hand.x - 0.005, hand.y + 0.028, hand.z - 0.014)), 0.026, w1, 0.028);
    setRod(2, w1, 0.031, e1, 0.044);
    setRod(3, e1, 0.045, s1, 0.055);
    setRod(4, tip(0.09, 0.008), 0.0085, out(V(hand.x, hand.y + 0.012, hand.z - 0.012)), 0.014);
    setRod(5, tip(0.085, 0.06), 0.0085, out(V(hand.x, hand.y + 0.042, hand.z - 0.014)), 0.016);
    if (rested) {
      for (const i of [1, 2, 3, 5]) setRod(i, null);
      const others = [];
      for (let i = 1; i < balls.length; i++) if (balls[i].state < POTTED) others.push([ca * (balls[i].x - ox) + sa * (balls[i].y - oy), (ca * (balls[i].y - oy) - sa * (balls[i].x - ox)) * m]);
      const top = (x, y) => {
        const p = out(V(x, y, 0));
        return solidAt(p.x, p.y, balls);
      };
      busy = this._rest(dt, fresh || swapped, { at: (s) => oz + se * s, ce, balls: others, out, top, lift: 0.1 * (1 - down) + 0.16 * off + 0.05 * gone }) || busy;
    }
    setRod(6, out(g), 0.03, w2, 0.03);
    setRod(7, w2, 0.033, e2, 0.045);
    return busy;
  }
}

/**
 * Where the elbow is, given the two ends of the arm and its bones.
 * @param {THREE.Vector3} pole which way it points
 * @param {number} least  never quite straight: how far it stands off the line
 */
function bendArm(wrist, shoulder, fore, upper, pole, least) {
  const d = shoulder.clone().sub(wrist);
  const D = d.length();
  d.divideScalar(D);
  const reach = Math.max(upper, Math.hypot(D - Math.sqrt(fore * fore - least * least), least));
  const x = clamp((fore * fore + D * D - reach * reach) / (2 * D), -fore, fore);
  const h = Math.sqrt(Math.max(0, fore * fore - x * x));
  const p = pole.clone().addScaledVector(d, -pole.dot(d)).normalize();
  return wrist.clone().addScaledVector(d, x).addScaledVector(p, h);
}
