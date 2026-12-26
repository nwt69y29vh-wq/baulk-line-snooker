/** vec.js: small vector and rotation kit on plain arrays. No drawing here. */
export const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const len = (a) => Math.hypot(a[0], a[1], a[2]);
export const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
export const unit = (a) => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
export const lerp3 = (a, b, k) => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
/** Take out of a the part that lies along the unit vector n. */
export const flatten = (a, n) => add(a, n, -dot(a, n));

export const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
export const mix = (a, b, k) => a + (b - a) * k;
export const smooth = (k) => ((k = clamp(k)), k * k * (3 - 2 * k));
/** 0 below a, 1 above b, eased between. */
export const ramp = (x, a, b) => smooth((x - a) / (b - a));
export const RAD = Math.PI / 180;

/* Rotations are 9 numbers, rows first. */
export const turn = (m, v) => [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]];
export const turnBack = (m, v) => [m[0] * v[0] + m[3] * v[1] + m[6] * v[2], m[1] * v[0] + m[4] * v[1] + m[7] * v[2], m[2] * v[0] + m[5] * v[1] + m[8] * v[2]];
export const columns = (a, b, c) => [a[0], b[0], c[0], a[1], b[1], c[1], a[2], b[2], c[2]];
export function times(a, b) {
  const o = new Array(9);
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) o[r * 3 + c] = a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c];
  return o;
}
/** a times the inverse of b. */
export function timesT(a, b) {
  const o = new Array(9);
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) o[r * 3 + c] = a[r * 3] * b[c * 3] + a[r * 3 + 1] * b[c * 3 + 1] + a[r * 3 + 2] * b[c * 3 + 2];
  return o;
}
/** Turn about a unit axis by an angle. */
export function about(k, a) {
  const [x, y, z] = k;
  const [c, s] = [Math.cos(a), Math.sin(a)];
  const t = 1 - c;
  return [t * x * x + c, t * x * y - s * z, t * x * z + s * y, t * x * y + s * z, t * y * y + c, t * y * z - s * x, t * x * z - s * y, t * y * z + s * x, t * z * z + c];
}
/** Heading, then a bow forward, then a lean to the side (all radians). In the
 *  body's own frame x is left, y up, z forward. */
export function facing(yaw, pitch = 0, roll = 0) {
  const [cy, sy, cp, sp, cr, sr] = [Math.cos(yaw), Math.sin(yaw), Math.cos(pitch), Math.sin(pitch), Math.cos(roll), Math.sin(roll)];
  // Ry(yaw) * Rx(pitch) * Rz(roll)
  return [cy * cr + sy * sp * sr, -cy * sr + sy * sp * cr, sy * cp, cp * sr, cp * cr, -sp, -sy * cr + cy * sp * sr, sy * sr + cy * sp * cr, cy * cp];
}
/** Somewhere between two rotations, by blending and squaring up. */
export function between(a, b, k) {
  const x = unit([mix(a[0], b[0], k), mix(a[3], b[3], k), mix(a[6], b[6], k)]);
  let z = [mix(a[2], b[2], k), mix(a[5], b[5], k), mix(a[8], b[8], k)];
  const y = unit(cross(z, x));
  z = cross(x, y);
  return columns(x, y, z);
}
/** Square axes with the first along d and the second as near ref as can be. */
export function basis(d, ref) {
  const x = unit(d);
  let y = flatten(ref, x);
  if (len(y) < 1e-4) y = flatten([0.31, 0.77, 0.55], x);
  y = unit(y);
  return columns(x, y, cross(x, y));
}
/** Rotation as a unit quaternion [x, y, z, w]. */
export function quat(m) {
  const t = m[0] + m[4] + m[8];
  let q;
  if (t > 0) {
    const s = Math.sqrt(t + 1) * 2;
    q = [(m[7] - m[5]) / s, (m[2] - m[6]) / s, (m[3] - m[1]) / s, s / 4];
  } else if (m[0] > m[4] && m[0] > m[8]) {
    const s = Math.sqrt(1 + m[0] - m[4] - m[8]) * 2;
    q = [s / 4, (m[1] + m[3]) / s, (m[2] + m[6]) / s, (m[7] - m[5]) / s];
  } else if (m[4] > m[8]) {
    const s = Math.sqrt(1 + m[4] - m[0] - m[8]) * 2;
    q = [(m[1] + m[3]) / s, s / 4, (m[5] + m[7]) / s, (m[2] - m[6]) / s];
  } else {
    const s = Math.sqrt(1 + m[8] - m[0] - m[4]) * 2;
    q = [(m[2] + m[6]) / s, (m[5] + m[7]) / s, s / 4, (m[3] - m[1]) / s];
  }
  return q;
}
export function fromQuat([x, y, z, w]) {
  return [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w), 2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w), 2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)];
}
export function slerp(a, b, k) {
  let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  const s = d < 0 ? -1 : 1;
  d *= s;
  let [p, q] = [1 - k, k];
  if (d < 0.9995) {
    const t = Math.acos(d);
    p = Math.sin((1 - k) * t) / Math.sin(t);
    q = Math.sin(k * t) / Math.sin(t);
  }
  const o = [0, 1, 2, 3].map((i) => a[i] * p + b[i] * q * s);
  const l = Math.hypot(...o);
  return o.map((v) => v / l);
}

/** Seeded random numbers, 0..1, so that a delivery can be played again. */
export function seeded(seed) {
  let s = seed >>> 0 || 1;
  const f = () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  /** Bell-shaped, middle 0 and spread 1. */
  f.bell = () => Math.sqrt(-2 * Math.log(1 - f())) * Math.cos(6.283185 * f());
  f.pick = (list) => list[Math.floor(f() * list.length)];
  f.range = (a, b) => a + (b - a) * f();
  return f;
}
