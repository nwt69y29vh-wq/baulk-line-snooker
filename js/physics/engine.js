/**
 * engine.js: rigid-body simulation of snooker balls.
 *
 * There are no scripted outcomes here. Every ball carries a 3D position,
 * velocity and angular velocity, and everything else follows from forces:
 *
 *  - Cloth: a struck ball slides, friction at the contact point converts slip
 *    into roll (follow, stun, screw and swerve all come from this), then it
 *    rolls and slows through rolling resistance. Between contacts the motion
 *    is integrated with the exact closed-form solution, not Euler steps.
 *  - Ball to ball: inelastic normal impulse plus Coulomb friction that depends
 *    on surface speed, which gives throw and spin transfer.
 *  - Cushion: the Mathavan et al. impulse model. The nose touches the ball
 *    above centre, so the ball is squeezed against the cloth and slips at both
 *    contacts at once. Side, top and speed all change the rebound.
 *  - Pockets: a hole in the slate. A ball drops when its centre passes the
 *    edge, and jaws are real curved cushions, so balls rattle and hang.
 *  - Flight: balls that leave the cloth follow gravity and bounce on slate.
 *
 * Collisions are found at their time of impact inside a step, so accuracy does
 * not depend on the frame rate and results are identical on every device.
 */
import { G, BALL, TABLE, PHYS, CUE, BALL_COUNT } from "../config.js";
import { cushionDistance, pocketAt } from "./geometry.js";

const { R, M } = BALL;
const D2 = 4 * R * R;
const { HL, HW, noseH, railTop, railWidth, cushionDepth } = TABLE;

const EPS_SLIP = 1e-5;
const CAREFUL = 0.001; // step used when a contact is possible
const COAST = 0.012; // longest step when nothing can touch
const REST_SPEED = 1e-4;

/** Ball motion states. */
export const REST = 0;
export const BED = 1; // sliding or rolling on the cloth
export const AIR = 2;
export const FALLING = 3; // over a pocket hole
export const POTTED = 4;
export const OFF = 5; // left the table

export class Ball {
  constructor(id) {
    this.id = id;
    this.x = 0;
    this.y = 0;
    this.z = R;
    this.vx = 0;
    this.vy = 0;
    this.vz = 0;
    this.wx = 0;
    this.wy = 0;
    this.wz = 0;
    this.state = POTTED;
    this.pocket = null;
  }
  copy(o) {
    this.x = o.x;
    this.y = o.y;
    this.z = o.z;
    this.vx = o.vx;
    this.vy = o.vy;
    this.vz = o.vz;
    this.wx = o.wx;
    this.wy = o.wy;
    this.wz = o.wz;
    this.state = o.state;
    this.pocket = o.pocket;
    return this;
  }
  stop() {
    this.vx = this.vy = this.vz = this.wx = this.wy = this.wz = 0;
  }
  /** Put the ball at rest on the cloth. */
  place(x, y) {
    this.stop();
    this.x = x;
    this.y = y;
    this.z = R;
    this.state = REST;
    this.pocket = null;
  }
  get onTable() {
    return this.state < POTTED;
  }
}

/**
 * Impulse from a cue. Returns the launch state without mutating anything.
 * @param {number} angle   aim direction in the table plane
 * @param {number} speed   cue speed at impact, m/s
 * @param {number} side    tip offset in ball radii, + is right-hand side
 * @param {number} height  tip offset in ball radii, + is above centre
 * @param {number} elev    cue elevation above horizontal, radians
 */
export function cueImpulse(angle, speed, side, height, elev) {
  const r2 = side * side + height * height;
  const depth = Math.sqrt(Math.max(0, 1 - r2));
  const ca = Math.cos(angle);
  const sa = Math.sin(angle);
  const ce = Math.cos(elev);
  const se = Math.sin(elev);
  // Cue direction, its right-hand vector, and the "up" perpendicular to both.
  const d = [ca * ce, sa * ce, -se];
  const rt = [sa, -ca, 0];
  const up = [ca * se, sa * se, ce];
  // Contact point relative to the ball centre.
  const r = [0, 1, 2].map((i) => R * (side * rt[i] + height * up[i] - depth * d[i]));
  // Impulse per unit ball mass, from momentum and energy at the tip.
  const J = ((1 + CUE.eTip) * speed) / (1 + M / CUE.M + 2.5 * r2);
  // Squirt: the tip is pushed aside by the cue's end mass, so the ball leaves
  // slightly off the cue line, away from the side it was struck on.
  const squirt = Math.atan(
    (2.5 * side * Math.sqrt(Math.max(0, 1 - side * side))) /
      (1 + CUE.endMassRatio + 2.5 * (1 - side * side))
  );
  const cq = Math.cos(squirt);
  const sq = Math.sin(squirt);
  const k = J / (0.4 * R * R);
  return {
    vx: J * (d[0] * cq - d[1] * sq),
    vy: J * (d[0] * sq + d[1] * cq),
    vz: J * d[2],
    wx: k * (r[1] * d[2] - r[2] * d[1]),
    wy: k * (r[2] * d[0] - r[0] * d[2]),
    wz: k * (r[0] * d[1] - r[1] * d[0]),
  };
}

export class Sim {
  constructor(options = {}) {
    this.balls = Array.from({ length: BALL_COUNT }, (_, i) => new Ball(i));
    this.muRoll = options.muRoll ?? PHYS.muRoll;
    this.time = 0;
    this.events = [];
    this.record = options.record ?? true;
    this._saved = Array.from({ length: BALL_COUNT }, (_, i) => new Ball(i));
    this._moving = [];
    this.collisions = 0;
    this.cueContact = false; // has the cue ball touched anything this stroke?
    this.jumped = false; // did it clear a ball before that contact?
  }

  copyFrom(o) {
    for (let i = 0; i < BALL_COUNT; i++) this.balls[i].copy(o.balls[i]);
    this.muRoll = o.muRoll;
    this.time = 0;
    this.events.length = 0;
    return this;
  }

  get moving() {
    for (const b of this.balls) if (b.state >= BED && b.state <= FALLING) return true;
    return false;
  }

  emit(type, a, b, speed) {
    if (this.record) this.events.push({ type, a, b, speed, t: this.time });
  }

  strike(angle, speed, side = 0, height = 0, elev = 0) {
    const b = this.balls[0];
    Object.assign(b, cueImpulse(angle, speed, side, height, elev));
    b.state = BED;
    this.cueContact = false;
    this.jumped = false;
    if (b.vz < 0) this._bedImpact(b);
    this.emit("cue", 0, -1, speed);
  }

  /* ------------------------------------------------------- free motion */

  /** Exact motion of one ball for time dt, ignoring other balls and cushions. */
  _advance(b, dt) {
    let guard = 0;
    while (dt > 1e-12 && guard++ < 12) {
      if (b.state === BED) dt = this._advanceBed(b, dt);
      else if (b.state === AIR) dt = this._advanceAir(b, dt);
      else if (b.state === FALLING) dt = this._advanceFall(b, dt);
      else {
        // At rest: only side spin can still be dying away.
        if (b.wz !== 0) b.wz = decay(b.wz, PHYS.spinDecel * dt);
        return;
      }
    }
  }

  _advanceBed(b, dt) {
    const ux = b.vx - R * b.wy;
    const uy = b.vy + R * b.wx;
    const u = Math.sqrt(ux * ux + uy * uy);
    let t = dt;
    if (u > EPS_SLIP) {
      // Sliding: constant friction opposite to the slip, which keeps its
      // direction until the ball rolls. This is what bends a swerve shot.
      const mg = PHYS.muSlide * G;
      const tRoll = (2 * u) / (7 * mg);
      const rolls = tRoll <= dt;
      t = rolls ? tRoll : dt;
      const ax = (-mg * ux) / u;
      const ay = (-mg * uy) / u;
      b.x += b.vx * t + 0.5 * ax * t * t;
      b.y += b.vy * t + 0.5 * ay * t * t;
      const air = 1 - PHYS.drag * Math.sqrt(b.vx * b.vx + b.vy * b.vy) * t;
      b.vx = b.vx * air + ax * t;
      b.vy = b.vy * air + ay * t;
      if (rolls) {
        b.wx = -b.vy / R;
        b.wy = b.vx / R;
      } else {
        const k = (2.5 / R) * t;
        b.wx += k * ay;
        b.wy -= k * ax;
      }
    } else {
      const v = Math.sqrt(b.vx * b.vx + b.vy * b.vy);
      // The air has to slow the turning of a rolling ball too: hence 5/7.
      const a = this.muRoll * G + (5 / 7) * PHYS.drag * v * v;
      const tStop = v / a;
      if (v < REST_SPEED || tStop <= dt) {
        const s = v < REST_SPEED ? 0 : (0.5 * v) / a;
        b.x += b.vx * s;
        b.y += b.vy * s;
        b.vx = b.vy = b.wx = b.wy = 0;
        b.state = REST;
        t = Math.min(dt, tStop);
      } else {
        const k = 1 - (a * dt) / v;
        const s = dt * (1 + k) * 0.5;
        b.x += b.vx * s;
        b.y += b.vy * s;
        b.vx *= k;
        b.vy *= k;
        b.wx = -b.vy / R;
        b.wy = b.vx / R;
      }
    }
    b.wz = decay(b.wz, PHYS.spinDecel * t);
    b.z = R;
    // Has the centre passed the edge of a hole?
    if (Math.abs(b.y) > HW - 0.03) {
      const p = pocketAt(b.x, b.y);
      if (p) {
        b.state = FALLING;
        b.pocket = p;
      }
    }
    return dt - t;
  }

  /** Height of whatever surface is under (x, y): cloth, timber or floor. */
  _surface(x, y) {
    const ox = Math.abs(x) - HL;
    const oy = Math.abs(y) - HW;
    if (ox < 0 && oy < 0) return 0;
    if (ox < 0.09 && oy < 0.09) {
      const c = cushionDistance(x, y).d;
      if (c > 0 && c < 0.07) return 0; // the mouth of a pocket
    }
    const lim = cushionDepth + railWidth;
    return ox < lim && oy < lim ? railTop : -TABLE.height;
  }

  _advanceAir(b, dt) {
    const x0 = b.x;
    const y0 = b.y;
    const nx = b.x + b.vx * dt;
    const ny = b.y + b.vy * dt;
    const nz = b.z + b.vz * dt - 0.5 * G * dt * dt;
    const p = pocketAt(nx, ny);
    if (p && nz < R + 0.02) {
      b.state = FALLING;
      b.pocket = p;
      return dt;
    }
    const h = this._surface(nx, ny);
    if (nz <= h + R && b.vz - G * dt < 0) {
      if (h < 0 || (h > 0 && Math.abs(b.vz) < 0.25)) {
        // On the floor, or settled on the timber.
        b.state = OFF;
        this.emit("off", b.id, -1, Math.abs(b.vz));
        b.stop();
        return 0;
      }
      if (b.z < h + R - 0.004 && h > 0) {
        // Met the side of the rail rather than its top: handled by the cushion.
        b.x = x0;
        b.y = y0;
      } else {
        b.x = nx;
        b.y = ny;
      }
      b.z = h + R;
      b.vz -= G * dt;
      this._bedImpact(b);
      return 0;
    }
    b.x = nx;
    b.y = ny;
    b.z = nz;
    b.vz -= G * dt;
    return 0;
  }

  /** Landing on slate or timber: bounce plus a friction impulse. */
  _bedImpact(b) {
    const vn = -b.vz;
    if (vn <= 0) return;
    const e = vn < PHYS.bedBounceMin ? 0 : PHYS.eBed;
    const ux = b.vx - R * b.wy;
    const uy = b.vy + R * b.wx;
    const u = Math.sqrt(ux * ux + uy * uy);
    if (u > EPS_SLIP) {
      const f = Math.min(PHYS.muSlide * (1 + e) * vn, (2 / 7) * u) / u;
      b.vx -= f * ux;
      b.vy -= f * uy;
      b.wx -= (2.5 / R) * f * uy;
      b.wy += (2.5 / R) * f * ux;
    }
    b.vz = e * vn;
    b.state = b.vz > 0 || b.z > R + 1e-6 ? AIR : BED;
    if (vn > 0.35) this.emit("bed", b.id, -1, vn);
  }

  /** Over a hole: gravity, contact with the slate edge, and the pocket back. */
  _advanceFall(b, dt) {
    const p = b.pocket;
    const h = Math.min(dt, CAREFUL);
    b.vz -= G * h;
    b.x += b.vx * h;
    b.y += b.vy * h;
    b.z += b.vz * h;
    let dx = b.x - p.x;
    let dy = b.y - p.y;
    let d = Math.sqrt(dx * dx + dy * dy) || 1e-9;
    // Edge of the slate: a horizontal circle at z = 0.
    if (b.z > -R) {
      const gx = d - p.r; // negative inside the hole
      const dist = Math.sqrt(gx * gx + b.z * b.z);
      if (dist < R && dist > 1e-6) {
        const nr = gx / dist;
        const n = [(dx / d) * nr, (dy / d) * nr, b.z / dist];
        const vn = b.vx * n[0] + b.vy * n[1] + b.vz * n[2];
        if (vn < 0) {
          const k = -(vn < -0.3 ? 1.15 : 1) * vn;
          b.vx += k * n[0];
          b.vy += k * n[1];
          b.vz += k * n[2];
        }
        const push = R - dist;
        b.x += push * n[0];
        b.y += push * n[1];
        b.z += push * n[2];
        dx = b.x - p.x;
        dy = b.y - p.y;
        d = Math.sqrt(dx * dx + dy * dy) || 1e-9;
      }
    }
    // Leather at the back of the pocket, and the walls below the slate.
    const lim = p.r - R - 0.0005;
    if (d > lim && (b.z < -0.002 || dx * p.ox + dy * p.oy > 0)) {
      const nx = dx / d;
      const ny = dy / d;
      const vn = b.vx * nx + b.vy * ny;
      if (vn > 0) {
        const k = -(1 + PHYS.eLeather) * vn;
        b.vx = (b.vx + k * nx) * 0.8;
        b.vy = (b.vy + k * ny) * 0.8;
        if (vn > 0.3) this.emit("leather", b.id, p.id, vn);
      }
      b.x = p.x + nx * lim;
      b.y = p.y + ny * lim;
    }
    if (b.z < -0.09) {
      b.state = POTTED;
      this.emit("pot", b.id, p.id, Math.hypot(b.vx, b.vy, b.vz));
      return 0;
    }
    if (d > p.r + 1e-6) {
      // Rolled back out over the edge (it can happen on a rattle).
      b.pocket = null;
      if (b.z > R + 1e-4 || b.vz > 0.05) b.state = AIR;
      else {
        b.state = BED;
        b.z = R;
        b.vz = 0;
      }
    }
    return dt - h;
  }

  /* -------------------------------------------------------- collisions */

  _collideBalls(a, b) {
    let nx = b.x - a.x;
    let ny = b.y - a.y;
    let nz = b.z - a.z;
    const d = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1e-9;
    nx /= d;
    ny /= d;
    nz /= d;
    const rx = a.vx - b.vx;
    const ry = a.vy - b.vy;
    const rz = a.vz - b.vz;
    const vn = rx * nx + ry * ny + rz * nz;
    if (vn <= 0) return;
    // Very gentle contacts do not bounce.
    const e = PHYS.eBall * Math.min(1, Math.max(0, (vn - 0.004) / 0.016));
    const Jn = 0.5 * (1 + e) * vn;
    // Slip between the two surfaces at the contact point.
    const sx = a.wx + b.wx;
    const sy = a.wy + b.wy;
    const sz = a.wz + b.wz;
    let ux = rx - vn * nx + R * (sy * nz - sz * ny);
    let uy = ry - vn * ny + R * (sz * nx - sx * nz);
    let uz = rz - vn * nz + R * (sx * ny - sy * nx);
    const u = Math.sqrt(ux * ux + uy * uy + uz * uz);
    let Jt = 0;
    if (u > 1e-7) {
      const mu = PHYS.muBallA + PHYS.muBallB * Math.exp(-PHYS.muBallC * u);
      Jt = Math.min(mu * Jn, u / 7);
      ux /= u;
      uy /= u;
      uz /= u;
    }
    const ix = Jn * nx + Jt * ux;
    const iy = Jn * ny + Jt * uy;
    const iz = Jn * nz + Jt * uz;
    const k = (2.5 * Jt) / R;
    const tx = k * (ny * uz - nz * uy);
    const ty = k * (nz * ux - nx * uz);
    const tz = k * (nx * uy - ny * ux);
    a.vx -= ix;
    a.vy -= iy;
    a.vz -= iz;
    b.vx += ix;
    b.vy += iy;
    b.vz += iz;
    a.wx -= tx;
    a.wy -= ty;
    a.wz -= tz;
    b.wx -= tx;
    b.wy -= ty;
    b.wz -= tz;
    const overlap = 2 * R - d;
    if (overlap > 1e-7) {
      const s = overlap * 0.5;
      a.x -= s * nx;
      a.y -= s * ny;
      b.x += s * nx;
      b.y += s * ny;
    }
    this._settle(a);
    this._settle(b);
    this.collisions++;
    if (a.id === 0 || b.id === 0) this.cueContact = true;
    if (vn > 0.003) this.emit("ball", a.id, b.id, vn);
  }

  /** Re-establish cloth contact (or take-off) after an impulse. */
  _settle(b) {
    if (b.state === FALLING || b.state === AIR) return;
    if (b.vz < 0) this._bedImpact(b);
    else if (b.vz > 0.04) b.state = AIR;
    else {
      b.vz = 0;
      b.state = BED;
    }
  }

  /**
   * Cushion impact, after Mathavan, Jackson & Parkin, "A theoretical analysis
   * of billiard ball dynamics under cushion impacts" (2010). Integrates over
   * normal impulse, with Coulomb friction at the nose and at the cloth, and
   * ends when the stored elastic energy has been returned (Stronge).
   */
  _collideCushion(b, nx, ny) {
    const sinT = Math.max(-0.95, Math.min(0.95, (noseH - b.z) / R));
    const c = Math.sqrt(1 - sinT * sinT);
    const s = sinT;
    const bed = b.state === BED || b.state === REST;
    // Local frame: Y into the cushion, X along it, Z up.
    const Yx = -nx;
    const Yy = -ny;
    const Xx = Yy;
    const Xy = -Yx;
    let vx = b.vx * Xx + b.vy * Xy;
    let vy = b.vx * Yx + b.vy * Yy;
    let vz = bed ? 0 : b.vz;
    let wx = b.wx * Xx + b.wy * Xy;
    let wy = b.wx * Yx + b.wy * Yy;
    let wz = b.wz;

    let vn = c * vy + s * vz;
    if (vn <= 0) return;
    const speed = vn;
    if (vn < 0.004) {
      // Leaning on the cushion: remove the approach, nothing to bounce.
      vy -= vn * c;
    } else {
      const muW = PHYS.muCushion;
      const muS = PHYS.muSlide;
      const e2 = PHYS.eCushion * PHYS.eCushion;
      const dP = (vn * 2) / 160;
      const kw = 2.5 / R;
      let work = 0;
      let target = -1;
      let returned = 0;
      for (let i = 0; i < 1200; i++) {
        const sxI = vx + wy * R * s - wz * R * c;
        const syI = -s * vy + c * vz + wx * R;
        const mI = Math.max(Math.sqrt(sxI * sxI + syI * syI), 0.004);
        const cf = (muW * sxI) / mI;
        const sf = (muW * syI) / mI;
        let nC = 0;
        let cC = 0;
        let sC = 0;
        if (bed) {
          nC = Math.max(0, s + sf * c); // reaction from the slate
          const sxC = vx - wy * R;
          const syC = vy + wx * R;
          const mC = Math.max(Math.sqrt(sxC * sxC + syC * syC), 0.004);
          cC = (muS * nC * sxC) / mC;
          sC = (muS * nC * syC) / mC;
        }
        vx -= dP * (cf + cC);
        vy -= dP * (c - s * sf + sC);
        if (!bed) vz -= dP * (s + sf * c);
        wx -= dP * kw * (sf + sC);
        wy -= dP * kw * (cf * s - cC);
        wz += dP * kw * cf * c;
        const vn1 = c * vy + s * vz;
        const dW = 0.5 * (vn + vn1) * dP;
        vn = vn1;
        if (target < 0) {
          if (vn > 0) work += dW;
          else target = e2 * work;
        } else {
          returned -= dW;
          if (returned >= target) break;
        }
      }
    }
    b.vx = vx * Xx + vy * Yx;
    b.vy = vx * Xy + vy * Yy;
    b.vz = vz;
    b.wx = wx * Xx + wy * Yx;
    b.wy = wx * Xy + wy * Yy;
    b.wz = wz;
    if (bed) b.state = BED;
    if (speed > 0.01) this.emit("cushion", b.id, -1, speed);
  }

  /** Horizontal gap between a ball and the cushion nose at its height. */
  _cushionGap(b) {
    if (b.state === FALLING && b.z < R - 0.008) return Infinity;
    const dz = b.z - noseH;
    if (dz >= R || dz <= -R) return Infinity;
    const c = cushionDistance(b.x, b.y);
    if (c.d < -0.002) return Infinity; // over the top of the cushion
    return c.d - Math.sqrt(R * R - dz * dz);
  }

  /* ---------------------------------------------------------- stepping */

  /**
   * Advance by one internally chosen step and return its length. When nothing
   * can possibly touch within the step, a long exact step is taken; otherwise
   * 1 ms steps are used with collisions resolved at their time of impact.
   */
  step() {
    const balls = this.balls;
    const mv = this._moving;
    mv.length = 0;
    for (let i = 0; i < BALL_COUNT; i++) {
      const st = balls[i].state;
      if (st >= BED && st <= FALLING) mv.push(balls[i]);
    }
    if (mv.length === 0) return 0;
    if (!this.cueContact && balls[0].state === AIR) this._watchJump();

    let dt = COAST;
    for (let m = 0; m < mv.length && dt > CAREFUL; m++) {
      const a = mv[m];
      if (a.state !== BED) {
        dt = CAREFUL;
        break;
      }
      const speed = Math.sqrt(a.vx * a.vx + a.vy * a.vy) + 0.03;
      const wall = Math.min(HL - Math.abs(a.x), HW - Math.abs(a.y)) - R;
      if (wall < speed * dt) dt = Math.max(CAREFUL, wall / speed);
      for (let j = 0; j < BALL_COUNT; j++) {
        const o = balls[j];
        if (o === a || o.state >= POTTED) continue;
        if (o.state !== REST && o.id < a.id) continue;
        const dx = o.x - a.x;
        const dy = o.y - a.y;
        const reach = 2 * R + speed * 2.2 * dt + 0.1 * (o.state !== REST);
        if (dx > reach || dx < -reach || dy > reach || dy < -reach) {
          if (o.state === REST) continue;
        }
        const gap = Math.sqrt(dx * dx + dy * dy) - 2 * R;
        const rvx = a.vx - o.vx;
        const rvy = a.vy - o.vy;
        const close = Math.sqrt(rvx * rvx + rvy * rvy) + 0.05;
        if (gap < close * dt) dt = Math.max(CAREFUL, gap / close);
      }
    }

    for (let i = 0; i < BALL_COUNT; i++) {
      // A ball can stand still and spin like a top until the cloth stops it.
      const b = balls[i];
      if (b.state === REST && b.wz !== 0) b.wz = decay(b.wz, PHYS.spinDecel * dt);
    }

    if (dt > CAREFUL) {
      for (const b of mv) this._advance(b, dt);
      this.time += dt;
      return dt;
    }
    this._carefulStep(CAREFUL, mv);
    return CAREFUL;
  }

  /** Rules support: the cue ball passing over a ball it has not touched. */
  _watchJump() {
    const c = this.balls[0];
    for (let i = 1; i < BALL_COUNT; i++) {
      const b = this.balls[i];
      if (b.state >= POTTED) continue;
      const dx = b.x - c.x;
      const dy = b.y - c.y;
      if (dx * dx + dy * dy < D2 * 0.96 && dx * c.vx + dy * c.vy < 0) this.jumped = true;
    }
  }

  _carefulStep(dt, mv) {
    const balls = this.balls;
    const saved = this._saved;
    let left = dt;
    for (let iter = 0; left > 1e-10; iter++) {
      if (iter > 0) {
        mv.length = 0;
        for (let i = 0; i < BALL_COUNT; i++) {
          const st = balls[i].state;
          if (st >= BED && st <= FALLING) mv.push(balls[i]);
        }
      }
      for (const b of mv) saved[b.id].copy(b);
      const events0 = this.events.length;
      for (const b of mv) {
        b._gap0 = this._cushionGap(b);
        this._advance(b, left);
      }
      if (iter > 600) {
        // Pathological cluster: accept the step rather than stall.
        this.time += left;
        return;
      }

      let best = 2; // fraction of the remaining time
      let hitA = null;
      let hitB = null;
      for (let m = 0; m < mv.length; m++) {
        const a = mv[m];
        if (a.state >= POTTED) continue;
        const a0 = saved[a.id];
        for (let j = 0; j < BALL_COUNT; j++) {
          const o = balls[j];
          if (o === a || o.state >= POTTED) continue;
          const oMoves = o.state !== REST || o.vx !== 0 || isIn(mv, o);
          if (oMoves && o.id < a.id) continue;
          const o0 = oMoves ? saved[o.id] : o;
          const px = o0.x - a0.x;
          const py = o0.y - a0.y;
          if (px > 0.09 || px < -0.09 || py > 0.09 || py < -0.09) continue;
          const pz = o0.z - a0.z;
          const qx = o.x - a.x - px;
          const qy = o.y - a.y - py;
          const qz = o.z - a.z - pz;
          const B = px * qx + py * qy + pz * qz;
          if (B >= 0) continue; // separating
          const C = px * px + py * py + pz * pz - D2;
          if (C <= 1e-9) {
            // Already touching: only a collision if the speeds close.
            const vn =
              (o0.vx - a0.vx) * px + (o0.vy - a0.vy) * py + (o0.vz - a0.vz) * pz;
            if (vn < -1e-8) {
              best = 0;
              hitA = a;
              hitB = o;
              break;
            }
            continue;
          }
          const A = qx * qx + qy * qy + qz * qz;
          const disc = B * B - A * C;
          if (disc <= 0) continue;
          const f = (-B - Math.sqrt(disc)) / A;
          if (f <= 1 && f < best) {
            best = Math.max(0, f);
            hitA = a;
            hitB = o;
          }
        }
        if (best === 0) break;
        // Cushions
        const g0 = a._gap0;
        const g1 = this._cushionGap(a);
        if (g1 < 0 && g1 < g0) {
          let f;
          if (g0 <= 1e-8 || g0 === Infinity) f = 0;
          else f = g0 / (g0 - g1); // nose is locally flat at this scale
          if (f < best) {
            best = f;
            hitA = a;
            hitB = null;
          }
        }
        if (best === 0) break;
      }

      if (best > 1) {
        this.time += left;
        return;
      }
      // Rewind, go to the moment of impact, resolve it, carry on.
      this.events.length = events0;
      for (const b of mv) b.copy(saved[b.id]);
      const t = best * left;
      if (t > 0) for (const b of mv) this._advance(b, t);
      this.time += t;
      left -= t;
      if (hitB) this._collideBalls(hitA, hitB);
      else {
        const c = cushionDistance(hitA.x, hitA.y);
        const before = hitA.vx * c.nx + hitA.vy * c.ny;
        const cx = c.nx;
        const cy = c.ny;
        const dz = hitA.z - noseH;
        const pen = Math.sqrt(Math.max(0, R * R - dz * dz)) - c.d;
        if (pen > 0) {
          hitA.x += pen * cx;
          hitA.y += pen * cy;
        }
        if (before < 0) this._collideCushion(hitA, cx, cy);
        else {
          // Pushed on by curvature only; nudge clear.
          hitA.x += 1e-8 * cx;
          hitA.y += 1e-8 * cy;
          left -= 1e-6;
        }
      }
    }
  }

  /** Run until everything stops (or maxTime). Returns simulated seconds. */
  run(maxTime = 60) {
    const end = this.time + maxTime;
    while (this.time < end) if (this.step() === 0) break;
    return this.time;
  }
}

function decay(w, dw) {
  return w > dw ? w - dw : w < -dw ? w + dw : 0;
}

function isIn(list, b) {
  for (let i = 0; i < list.length; i++) if (list[i] === b) return true;
  return false;
}
