/**
 * geometry.js: the shape of the table, shared by the physics and the renderer
 * so that what you see is exactly what the balls hit.
 *
 * Cushion noses are described in plan view as straight segments joined to
 * circular jaw arcs. Pockets are circular holes in the slate.
 */
import { POOL } from "../which.js";
import { BALL, TABLE, POCKET } from "../config.js";

const { HL, HW } = TABLE;

/** Straight cushion faces. (nx, ny) points into the playing area. */
export const LINES = [];
/**
 * Jaw arcs. Centre (cx, cy), radius rho. The arc starts in direction n0
 * (facing the playing area) and sweeps toward direction t by up to `sweep`.
 */
export const ARCS = [];
/** Pockets. (ox, oy) is the unit vector pointing out of the table. */
export const POCKETS = [];

const S = Math.SQRT1_2;
const C = POCKET.corner;
const M = POCKET.middle;

for (const sx of [-1, 1]) {
  for (const sy of [-1, 1]) {
    POCKETS.push({
      id: POCKETS.length,
      type: "corner",
      x: sx * (HL + C.out * S),
      y: sy * (HW + C.out * S),
      r: C.hole,
      ox: sx * S,
      oy: sy * S,
      // Where a player aims: just inside the fall, on the pocket's centre line.
      tx: sx * (HL - 0.012),
      ty: sy * (HW - 0.012),
      name: `${sx < 0 ? "bottom" : "top"} ${sy > 0 ? "left" : "right"}`,
    });
  }
}
for (const sy of [-1, 1]) {
  POCKETS.push({
    id: POCKETS.length,
    type: "middle",
    x: 0,
    y: sy * (HW + M.out),
    r: M.hole,
    ox: 0,
    oy: sy,
    tx: 0,
    ty: sy * (HW + 0.004),
    name: `middle ${sy > 0 ? "left" : "right"}`,
  });
}

if (POOL) poolCushions();
// Side cushions: one each side of the middle pocket.
else for (const sy of [-1, 1]) {
  for (const sx of [-1, 1]) {
    LINES.push({ ax: sx * M.a, ay: sy * HW, bx: sx * (HL - C.a), by: sy * HW, nx: 0, ny: -sy });
    ARCS.push({ cx: sx * (HL - C.a), cy: sy * (HW + C.rho), rho: C.rho, n0x: 0, n0y: -sy, tx: sx, ty: 0 });
    ARCS.push({ cx: sx * M.a, cy: sy * (HW + M.rho), rho: M.rho, n0x: 0, n0y: -sy, tx: -sx, ty: 0 });
  }
}
// End cushions.
if (!POOL) for (const sx of [-1, 1]) {
  LINES.push({ ax: sx * HL, ay: -(HW - C.a), bx: sx * HL, by: HW - C.a, nx: -sx, ny: 0 });
  for (const sy of [-1, 1]) {
    ARCS.push({ cx: sx * (HL + C.rho), cy: sy * (HW - C.a), rho: C.rho, n0x: -sx, n0y: 0, tx: 0, ty: sy });
  }
}

/**
 * Six cushions with straight facings. Each point is a small arc that turns from
 * the nose into the facing; the facing then runs back to the pocket.
 */
function poolCushions() {
  const BACK = 0.075; // how far a facing goes
  // Six noses, as (from, to, which way the table lies).
  const noses = [];
  for (const sy of [-1, 1])
    for (const sx of [-1, 1]) noses.push({ p: [sx * M.a, sy * HW, M], q: [sx * (HL - C.a), sy * HW, C], n: [0, -sy] });
  for (const sx of [-1, 1]) noses.push({ p: [sx * HL, -(HW - C.a), C], q: [sx * HL, HW - C.a, C], n: [-sx, 0] });
  for (const { p, q, n } of noses) {
    const l = Math.hypot(q[0] - p[0], q[1] - p[1]);
    const t = [(q[0] - p[0]) / l, (q[1] - p[1]) / l];
    // The point is rounded off, so the straight part ends a little before it.
    const short = (w) => w.rho * Math.tan(w.cut / 2);
    const [a, b] = [short(p[2]), short(q[2])];
    LINES.push({ ax: p[0] + t[0] * a, ay: p[1] + t[1] * a, bx: q[0] - t[0] * b, by: q[1] - t[1] * b, nx: n[0], ny: n[1] });
    for (const [end, s, k] of [[p, -1, a], [q, 1, b]]) {
      const w = end[2];
      const d = [t[0] * s, t[1] * s]; // along the nose, toward the pocket
      const from = [end[0] - d[0] * k, end[1] - d[1] * k];
      const c = [from[0] - n[0] * w.rho, from[1] - n[1] * w.rho];
      ARCS.push({ cx: c[0], cy: c[1], rho: w.rho, n0x: n[0], n0y: n[1], tx: d[0], ty: d[1], sweep: w.cut });
      // Normal and direction of the facing.
      const [cs, sn] = [Math.cos(w.cut), Math.sin(w.cut)];
      const m = [n[0] * cs + d[0] * sn, n[1] * cs + d[1] * sn];
      const e = [d[0] * cs - n[0] * sn, d[1] * cs - n[1] * sn];
      const ax = c[0] + m[0] * w.rho;
      const ay = c[1] + m[1] * w.rho;
      LINES.push({ ax, ay, bx: ax + e[0] * BACK, by: ay + e[1] * BACK, nx: m[0], ny: m[1], facing: true });
    }
  }
}

const out = { d: 0, nx: 0, ny: 0 };

/** The same for cushions cut straight: lines at any angle, arcs of any sweep. */
function poolDistance(x, y) {
  let best = Infinity;
  let nx = 0;
  let ny = 0;
  for (let i = 0; i < LINES.length; i++) {
    const l = LINES[i];
    const ex = l.bx - l.ax;
    const ey = l.by - l.ay;
    const along = (x - l.ax) * ex + (y - l.ay) * ey;
    if (along < 0 || along > ex * ex + ey * ey) continue;
    const d = (x - l.ax) * l.nx + (y - l.ay) * l.ny;
    // Deep behind a facing there is another cushion, not this one.
    if (l.facing && d < -0.03) continue;
    if (d < best) {
      best = d;
      nx = l.nx;
      ny = l.ny;
    }
  }
  for (let i = 0; i < ARCS.length; i++) {
    const a = ARCS[i];
    const dx = x - a.cx;
    const dy = y - a.cy;
    const turn = Math.atan2(dx * a.tx + dy * a.ty, dx * a.n0x + dy * a.n0y);
    if (turn < 0 || turn > a.sweep) continue;
    const len = Math.sqrt(dx * dx + dy * dy);
    const d = len - a.rho;
    if (d < best) {
      best = d;
      nx = dx / len;
      ny = dy / len;
    }
  }
  out.d = best;
  out.nx = nx;
  out.ny = ny;
  return out;
}

/**
 * Signed horizontal distance from point (x, y) to the nearest cushion nose
 * (positive on the playing side) and the horizontal normal there.
 * Returns a shared object: copy what you need before calling again.
 */
export const cushionDistance = POOL ? poolDistance : snookerDistance;
function snookerDistance(x, y) {
  let best = Infinity;
  let nx = 0;
  let ny = 0;
  for (let i = 0; i < LINES.length; i++) {
    const l = LINES[i];
    // Within the extent of the straight run?
    if (l.ny !== 0) {
      const lo = Math.min(l.ax, l.bx);
      const hi = Math.max(l.ax, l.bx);
      if (x < lo || x > hi) continue;
    } else {
      const lo = Math.min(l.ay, l.by);
      const hi = Math.max(l.ay, l.by);
      if (y < lo || y > hi) continue;
    }
    const d = (x - l.ax) * l.nx + (y - l.ay) * l.ny;
    if (d < best) {
      best = d;
      nx = l.nx;
      ny = l.ny;
    }
  }
  for (let i = 0; i < ARCS.length; i++) {
    const a = ARCS[i];
    const dx = x - a.cx;
    const dy = y - a.cy;
    const along = dx * a.tx + dy * a.ty;
    const face = dx * a.n0x + dy * a.n0y;
    if (along < 0 || face < 0) continue; // outside the quarter turn
    const len = Math.sqrt(dx * dx + dy * dy);
    const d = len - a.rho;
    if (d < best) {
      best = d;
      nx = dx / len;
      ny = dy / len;
    }
  }
  out.d = best;
  out.nx = nx;
  out.ny = ny;
  return out;
}

/** The pocket whose hole contains (x, y), or null. */
export function pocketAt(x, y) {
  if (Math.abs(y) < HW - 0.03) return null;
  for (let i = 0; i < POCKETS.length; i++) {
    const p = POCKETS[i];
    const dx = x - p.x;
    const dy = y - p.y;
    if (dx * dx + dy * dy < p.r * p.r) return p;
  }
  return null;
}

/** Is (x, y) inside or on the D? */
export function inD(x, y) {
  const dx = x - TABLE.baulkX;
  return dx <= 1e-9 && dx * dx + y * y <= TABLE.dRadius * TABLE.dRadius + 1e-9;
}

/** Nearest place inside the cushions for the middle of a ball. */
const within = (x, y, back = HL) => ({
  x: Math.min(back, HL - BALL.R, Math.max(-(HL - BALL.R), x)),
  y: Math.min(HW - BALL.R, Math.max(-(HW - BALL.R), y)),
});
/** Behind the head string: its own place counts as behind. */
export const clampToHead = (x, y) => within(x, y, TABLE.baulkX - 1e-4);
export const clampToBed = (x, y) => within(x, y);

/** Nearest legal in-hand position to (x, y). */
export function clampToD(x, y) {
  let dx = Math.min(0, x - TABLE.baulkX);
  let dy = y;
  const len = Math.hypot(dx, dy);
  if (len > TABLE.dRadius) {
    dx *= TABLE.dRadius / len;
    dy *= TABLE.dRadius / len;
  }
  return { x: TABLE.baulkX + dx, y: dy };
}
