/**
 * rack.js: opening layout, colour spotting and simple table queries.
 */
import { BALL, TABLE, SPOTS, COLOURS, BALL_COUNT, spotOf } from "../config.js";

const { R } = BALL;
const TOUCH = 2 * R;

/** Full opening rack. `rng` adds the sub-millimetre gaps every real rack has. */
export function rackFrame(balls, rng = Math.random) {
  for (const id of COLOURS) {
    const s = spotOf(id);
    balls[id].place(s.x, s.y);
  }
  // Apex red as close as possible to the pink without touching it.
  const gap = 0.00012;
  const pitch = TOUCH + gap;
  const x0 = SPOTS.pink.x + TOUCH + 0.0015;
  let id = 1;
  for (let row = 0; row < 5; row++) {
    for (let i = 0; i <= row; i++) {
      const jx = (rng() - 0.5) * gap * 0.8;
      const jy = (rng() - 0.5) * gap * 0.8;
      balls[id++].place(
        x0 + row * pitch * Math.sqrt(3) * 0.5 + jx,
        (row / 2 - i) * pitch + jy
      );
    }
  }
  balls[0].place(TABLE.baulkX - 0.05, -0.13);
}

/** True if a ball centred at (x, y) would overlap any ball except `skip`. */
export function occupied(balls, x, y, skip = -1) {
  for (let i = 0; i < BALL_COUNT; i++) {
    const b = balls[i];
    if (i === skip || !b.onTable) continue;
    const dx = b.x - x;
    const dy = b.y - y;
    if (dx * dx + dy * dy < TOUCH * TOUCH - 1e-9) return true;
  }
  return false;
}

/**
 * Respot colours by the official procedure: own spot; else the highest value
 * free spot; else as near as possible to its own spot, on a line toward the
 * top cushion; else (pink and black with no room above) away from it.
 * Several colours are spotted in descending order of value.
 */
export function respot(balls, ids) {
  for (const id of [...new Set(ids)].sort((a, b) => b - a)) {
    const own = spotOf(id);
    if (!occupied(balls, own.x, own.y, id)) {
      balls[id].place(own.x, own.y);
      continue;
    }
    let placed = false;
    for (const other of [...COLOURS].reverse()) {
      const s = spotOf(other);
      if (!occupied(balls, s.x, s.y, id)) {
        balls[id].place(s.x, s.y);
        placed = true;
        break;
      }
    }
    for (const dir of [1, -1]) {
      for (let d = 0.0005; !placed; d += 0.0005) {
        const x = own.x + dir * d;
        if (Math.abs(x) > TABLE.HL - R) break;
        if (!occupied(balls, x, own.y, id)) {
          balls[id].place(x, own.y);
          placed = true;
        }
      }
    }
  }
}

/** Put the cue ball at the nearest free position to (x, y) inside the D. */
export function freeSpotInD(balls, x, y, clamp) {
  const p = clamp(x, y);
  if (!occupied(balls, p.x, p.y, 0)) return p;
  for (let r = 0.004; r < 0.6; r += 0.004) {
    for (let k = 0; k < 24; k++) {
      const a = (k / 24) * Math.PI * 2;
      const q = clamp(p.x + r * Math.cos(a), p.y + r * Math.sin(a));
      if (!occupied(balls, q.x, q.y, 0)) return q;
    }
  }
  return p;
}

/** Balls resting against the cue ball. */
export function touchingBalls(balls) {
  const c = balls[0];
  const list = [];
  for (let i = 1; i < BALL_COUNT; i++) {
    const b = balls[i];
    if (b.onTable && Math.hypot(b.x - c.x, b.y - c.y) < TOUCH + 0.00015) list.push(i);
  }
  return list;
}
