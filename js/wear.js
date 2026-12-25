/**
 * wear.js: how play marks the cloth. The tip leaves chalk on the white where it
 * strikes; as the white rolls, that spot comes round and prints itself on the
 * cloth, fainter each time, once every sixteen and a half centimetres. Dust
 * shaken off the tip falls round about. A ball that skids polishes a line in
 * the nap. All of it follows from what the physics did; none of it changes it.
 */
import { BALL } from "./config.js";
import { BED } from "./physics/engine.js";
import { HAZE, SKID, SPECK, SPOT } from "./render/marks.js";

const { R } = BALL;
const TOUCH = 0.2; // how near the spot must pass to the cloth to print, radians
const norm = (v) => Math.hypot(v[0], v[1], v[2]);

export class Wear {
  constructor(marks) {
    this.marks = marks;
    this.spots = []; // chalk on the white: { v: unit vector from its middle, a: how much }
    this.run = null; // the skid being drawn
  }

  /** The white has been picked up, wiped and put back. */
  wipe() {
    this.spots = [];
  }

  /**
   * The tip meets the white.
   * @param {object} c  the white, before it moves
   * @param {object} s  { angle, side, height, elev, power }
   */
  strike(c, s) {
    const { marks } = this;
    const [ca, sa, ce, se] = [Math.cos(s.angle), Math.sin(s.angle), Math.cos(s.elev), Math.sin(s.elev)];
    const deep = Math.sqrt(Math.max(0, 1 - s.side * s.side - s.height * s.height));
    const v = [s.side * sa + s.height * ca * se - deep * ca * ce, -s.side * ca + s.height * sa * se - deep * sa * ce, s.height * ce + deep * se];
    for (const q of this.spots) q.a *= 0.6;
    this.spots = this.spots.filter((q) => q.a > 0.06).slice(-3);
    this.spots.push({ v, a: 0.5 + 0.5 * s.power });
    this.run = null;

    // The blow drives the ball into the nap, more so with the butt raised.
    const press = s.power * (0.16 + 1.5 * se);
    marks.add(SPOT, c.x, c.y, 0.0026 + 0.0012 * s.power, 0.0024, s.angle, press);
    // Dust falls off the tip, mostly under it and a little ahead.
    const r = () => Math.random() + Math.random() - 1;
    const at = (along, across) => [c.x + ca * along - sa * across, c.y + sa * along + ca * across];
    const crumbs = 2 + Math.round(9 * s.power);
    for (let i = 0; i < crumbs; i++) {
      const [x, y] = at(-R - 0.012 + 0.05 * r(), 0.028 * r());
      const size = 0.0007 + 0.0009 * Math.random() ** 2;
      marks.add(SPECK, x, y, size * 1.3, size, Math.random() * 3.1, 0.3 + 0.5 * Math.random());
    }
    const [x, y] = at(-R - 0.01, 0);
    marks.add(HAZE, x, y, 0.05 + 0.03 * s.power, 0.034, s.angle, 0.05 + 0.13 * s.power);
  }

  /**
   * Follow the white through one frame.
   * @param {object} from  where it was, { x, y }
   * @param {object} b     where it is now, with its speed and spin
   * @param {number} dt    seconds between the two
   */
  roll(from, b, dt) {
    if (b.state !== BED || dt <= 0) {
      this.run = null;
      return;
    }
    const w = [b.wx, b.wy, b.wz];
    const rate = norm(w);
    if (rate > 0.5) for (const q of this.spots) this._turn(q, w.map((x) => x / rate), rate * dt, from, b);
    this.spots = this.spots.filter((q) => q.a > 0.06);

    // How fast the bottom of the ball is rubbing on the cloth.
    const slip = Math.hypot(b.vx - R * b.wy, b.vy + R * b.wx);
    const go = Math.hypot(b.x - from.x, b.y - from.y);
    if (go < 1e-4) return;
    const a = Math.min(0.5, 0.13 * Math.max(0, slip - 0.4));
    if (a < 0.02) return this.finish();
    const way = Math.atan2(b.y - from.y, b.x - from.x);
    const run = this.run;
    // One long mark for a straight stretch, not one for every frame.
    if (run && Math.abs(Math.atan2(Math.sin(way - run.way), Math.cos(way - run.way))) < 0.05 && Math.abs(run.a - a) < 0.05 && run.long < 0.5) {
      run.long += go;
      run.x2 = b.x;
      run.y2 = b.y;
      return;
    }
    this.finish();
    this.run = { x1: from.x, y1: from.y, x2: b.x, y2: b.y, way, a, long: go };
  }

  /** Put down the last stretch. */
  finish() {
    const { run } = this;
    this.run = null;
    if (!run || run.long < 0.004) return;
    const long = Math.hypot(run.x2 - run.x1, run.y2 - run.y1) / 2;
    this.marks.add(SKID, (run.x1 + run.x2) / 2, (run.y1 + run.y2) / 2, long * 1.06 + 0.002, 0.0032, run.way, run.a);
  }

  /** Turn a spot with the ball, printing it wherever it comes round to the cloth. */
  _turn(q, u, angle, from, to) {
    const { v } = q;
    const along = u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
    const p = u.map((x) => x * along);
    const o = v.map((x, i) => x - p[i]);
    const c = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    // Height of the spot is p + o cos + c sin: lowest where the slope is nil.
    const low = p[2] - Math.hypot(o[2], c[2]);
    const off = Math.acos(Math.max(-1, Math.min(1, -low)));
    if (off < TOUCH && low < 0) {
      let at = Math.atan2(-c[2], -o[2]);
      if (at < 0) at += 2 * Math.PI;
      for (; at <= angle; at += 2 * Math.PI) {
        const k = at / angle;
        const print = q.a * (1 - off / TOUCH);
        this.marks.add(SPOT, from.x + (to.x - from.x) * k, from.y + (to.y - from.y) * k, 0.0021 + Math.random() * 0.0008, 0.0018, Math.random() * 3.1, print * 0.75);
        q.a *= 0.66;
      }
    }
    const [cs, sn] = [Math.cos(angle), Math.sin(angle)];
    q.v = v.map((_, i) => p[i] + o[i] * cs + c[i] * sn);
    const l = norm(q.v) || 1;
    q.v = q.v.map((x) => x / l);
  }
}
