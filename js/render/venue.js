/**
 * venue.js: the plan of the hall and the light in it. The stands, the seats,
 * the people and the carpet all ask light() how bright and what colour it is
 * where they are, so the whole arena agrees and almost nothing out there has
 * to be lit while the game is running.
 */
import * as THREE from "../../vendor/three.min.js";
import { POOL } from "../which.js";
import { TABLE } from "../config.js";

export const FLOOR = -TABLE.height;
/** Half-size of the playing area, to the perimeter boards. */
export const PIT = { x: 4.75, y: 3.75, cut: 1.15 };
export const BOARD = { h: 0.86, lift: 0.05 };
/** The players' chairs: middle of the seat, and the way it faces. The first is
 *  yours. They stand where nobody plays a shot. */
const [SX, SY] = POOL ? [-1.55, 2.25] : [-2.0, 2.72];
export const SEATS = [
  { x: SX, y: SY, way: -1.05 },
  { x: SX, y: -SY, way: 1.05 },
];
/** Height of the cushion over the floor, and where its front is. */
export const SEAT = { height: 0.485, ahead: 0.37 };

const DEPTH = 0.82; // row to row
const PITCH = 0.55; // seat to seat
const FIRST = 0.8; // boards to the front row

/**
 * The blocks of seats. (ox, oy) points away from the table; `reach` is how far
 * out the block starts, `half` its half-width there, `base` its first floor.
 */
export const BLOCKS = [
  { ox: 0, oy: 1, reach: PIT.y, half: PIT.x, rows: 8, base: 0.12, rise: 0.27 },
  { ox: 0, oy: -1, reach: PIT.y, half: PIT.x, rows: 8, base: 0.12, rise: 0.27 },
  { ox: 1, oy: 0, reach: PIT.x, half: PIT.y, rows: 5, base: 0.12, rise: 0.24 },
  { ox: -1, oy: 0, reach: PIT.x, half: PIT.y, rows: 5, base: 0.12, rise: 0.24 },
  // The balcony, over the back of the long sides.
  { ox: 0, oy: 1, reach: 9.35, half: 7.6, rows: 3, base: 4.2, rise: 0.42, upper: true },
  { ox: 0, oy: -1, reach: 9.35, half: 7.6, rows: 3, base: 4.2, rise: 0.42, upper: true },
];
export const AISLE = 0.44; // half its width
/** Distance out, half-length and floor height of a row. */
export const row = (b, r) => ({ out: b.reach + FIRST + r * DEPTH, half: b.half + (b.upper ? 0.5 : FIRST + r * DEPTH), h: b.base + r * b.rise, depth: DEPTH });
/** Where the stairways run, as distances along a block. */
export const aisles = (b) => [-b.half * 0.52, b.half * 0.52];
/** A point in the hall: distance out, distance along, height off the floor. */
export const spot = (b, out, along, h) => new THREE.Vector3(b.ox * out - b.oy * along, b.oy * out + b.ox * along, FLOOR + h);

/**
 * Every seat, furthest first so that see-through edges blend correctly.
 * @returns {{x, y, z, face, row, upper}[]} face is the angle the seat looks
 */
export function seatPlan() {
  const seats = [];
  for (const b of [...BLOCKS].reverse()) {
    for (let r = b.rows - 1; r >= 0; r--) {
      const { out, half, h } = row(b, r);
      const n = Math.floor((2 * (half - 0.62)) / PITCH);
      for (let i = 0; i <= n; i++) {
        const a = (i - n / 2) * PITCH;
        if (aisles(b).some((q) => Math.abs(a - q) < AISLE + 0.2)) continue;
        const p = spot(b, out, a, h);
        seats.push({ x: p.x, y: p.y, z: p.z, face: Math.atan2(-b.oy, -b.ox), row: r, upper: !!b.upper });
      }
    }
  }
  return seats;
}

/* ------------------------------------------------------------- the light */

const BLUE = [0.1, 0.3, 1];
const VIOLET = [0.46, 0.14, 1];
const WARM = [1, 0.93, 0.83];

/** Light that spills off the table, by distance from the middle of it. */
export const spill = (x, y) => 1 / (1 + (Math.hypot(x, y * 1.12) / 4.3) ** 3);
/** How far the overhead wash has turned from blue to violet. */
export const hue = (x, y) => {
  const k = 0.5 + 0.5 * Math.sin(Math.atan2(y, x) * 2 + 0.6);
  return k * k * 0.85;
};
/** Soft pools from the lamps on the trusses: none over the table. */
export const pool = (x, y) => {
  const out = Math.min(1, Math.max(0, (Math.hypot(x, y) - 4.6) / 3.4));
  const a = Math.atan2(y, x);
  return out * (0.42 + 0.58 * (0.5 + 0.5 * Math.cos(a * 11)) ** 1.6);
};
/** Colour of the wash at a place. */
export const wash = (x, y) => {
  const k = hue(x, y);
  return BLUE.map((v, i) => v + (VIOLET[i] - v) * k);
};

/** Light arriving at p on a surface facing n: [r, g, b], linear. */
export function light(p, n) {
  const d = Math.hypot(p.x, p.y, 1.1 - p.z) || 1;
  const face = (-n.x * p.x - n.y * p.y + n.z * (1.1 - p.z)) / d;
  const front = spill(p.x, p.y) * Math.max(0, face * 0.86 + 0.14) * 0.62;
  const top = pool(p.x, p.y) * Math.max(0, n.z * 0.8 + 0.2) ** 1.4 * 0.34;
  const w = wash(p.x, p.y);
  return [0, 1, 2].map((i) => WARM[i] * front + w[i] * top + 0.006 + w[i] * 0.012);
}

/* ------------------------------------------------------------- building */

export const lin = (hex, k = 1) => new THREE.Color(hex).multiplyScalar(k);

/** A box with rounded edges, `n` steps along each side. */
export function pillow(x, y, z, r, n = 4) {
  const g = new THREE.BoxGeometry(x, y, z, n, n, n);
  const p = g.attributes.position;
  const m = g.attributes.normal;
  const h = [x / 2 - r, y / 2 - r, z / 2 - r];
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    const q = [p.getX(i), p.getY(i), p.getZ(i)];
    const c = q.map((a, k) => Math.max(-h[k], Math.min(h[k], a)));
    v.set(q[0] - c[0], q[1] - c[1], q[2] - c[2]).normalize();
    p.setXYZ(i, c[0] + v.x * r, c[1] + v.y * r, c[2] + v.z * r);
    m.setXYZ(i, v.x, v.y, v.z);
  }
  return g;
}

/** Collects shapes into one mesh, with the light in the hall baked in. */
export class Bake {
  constructor() {
    this.pos = [];
    this.col = [];
    this.idx = [];
  }
  _point(p, n, colour, glow) {
    const l = light(p, n);
    const g = typeof glow === "function" ? glow(p, n) : glow;
    this.pos.push(p.x, p.y, p.z);
    this.col.push(colour.r * l[0] + (g?.r ?? 0), colour.g * l[1] + (g?.g ?? 0), colour.b * l[2] + (g?.b ?? 0));
  }
  /**
   * Any geometry, placed at `at` and turned about the vertical.
   * @param {THREE.Color|function|null} glow light it gives out itself
   */
  add(geo, colour, at, turn = 0, glow = null) {
    const m = new THREE.Matrix4().makeRotationZ(turn).setPosition(at);
    const p = geo.attributes.position;
    const q = geo.attributes.normal;
    const from = this.pos.length / 3;
    const v = new THREE.Vector3();
    const n = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) this._point(v.fromBufferAttribute(p, i).applyMatrix4(m), n.fromBufferAttribute(q, i).transformDirection(m), colour, glow);
    if (geo.index) for (const i of geo.index.array) this.idx.push(from + i);
    else for (let i = 0; i < p.count; i++) this.idx.push(from + i);
    return this;
  }
  /** A flat panel from corner `o` along `u` and `v`, facing u x v. */
  panel(o, u, v, nu, nv, colour, glow = null) {
    const n = new THREE.Vector3().crossVectors(u, v).normalize();
    const from = this.pos.length / 3;
    const p = new THREE.Vector3();
    for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) this._point(p.copy(o).addScaledVector(u, i / nu).addScaledVector(v, j / nv), n, colour, glow);
    for (let j = 0; j < nv; j++)
      for (let i = 0; i < nu; i++) {
        const a = from + j * (nu + 1) + i;
        const b = a + nu + 1;
        this.idx.push(a, a + 1, b + 1, a, b + 1, b);
      }
    return this;
  }
  /** A straight bar between two points. */
  bar(a, b, w, colour, glow = null) {
    const d = new THREE.Vector3().subVectors(b, a);
    const l = d.length();
    const g = new THREE.BoxGeometry(w, w, l).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), d.divideScalar(l)));
    return this.add(g, colour, new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5), 0, glow);
  }
  mesh() {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.idx);
    return new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true }));
  }
}

/** Shared by everything that moves out there: seconds, and how excited the
 *  hall is, 0..1. */
export const uHall = { time: { value: 0 }, buzz: { value: 0 } };
