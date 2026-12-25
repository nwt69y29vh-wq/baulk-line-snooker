/**
 * geometry.js: the shape of the table, shared by the physics and the renderer
 * so that what you see is exactly what the balls hit.
 *
 * Cushion noses are described in plan view as straight segments joined to
 * circular jaw arcs. Pockets are circular holes in the slate.
 */
import { TABLE, POCKET } from "../config.js";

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

// Side cushions: one each side of the middle pocket.
for (const sy of [-1, 1]) {
  for (const sx of [-1, 1]) {
    LINES.push({ ax: sx * M.a, ay: sy * HW, bx: sx * (HL - C.a), by: sy * HW, nx: 0, ny: -sy });
    ARCS.push({ cx: sx * (HL - C.a), cy: sy * (HW + C.rho), rho: C.rho, n0x: 0, n0y: -sy, tx: sx, ty: 0 });
    ARCS.push({ cx: sx * M.a, cy: sy * (HW + M.rho), rho: M.rho, n0x: 0, n0y: -sy, tx: -sx, ty: 0 });
  }
}
// End cushions.
for (const sx of [-1, 1]) {
  LINES.push({ ax: sx * HL, ay: -(HW - C.a), bx: sx * HL, by: HW - C.a, nx: -sx, ny: 0 });
  for (const sy of [-1, 1]) {
    ARCS.push({ cx: sx * (HL + C.rho), cy: sy * (HW - C.a), rho: C.rho, n0x: -sx, n0y: 0, tx: 0, ty: sy });
  }
}

const out = { d: 0, nx: 0, ny: 0 };

/**
 * Signed horizontal distance from point (x, y) to the nearest cushion nose
 * (positive on the playing side) and the horizontal normal there.
 * Returns a shared object: copy what you need before calling again.
 */
export function cushionDistance(x, y) {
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
