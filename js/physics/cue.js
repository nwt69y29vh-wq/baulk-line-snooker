/**
 * cue.js: what a real cue can physically do from a given position.
 *
 * The cue has to clear the cushion, the timber and any ball behind the cue
 * ball. Near a cushion that forces the tip up the ball (you cannot screw back
 * when tight on the rail), and bridging over a ball forces a steep cue. The
 * extra elevation then swerves and hops the cue ball through normal physics.
 */
import { BALL, TABLE, CUE, BALL_COUNT } from "../config.js";

const { R } = BALL;
const EASY = (9 * Math.PI) / 180; // a comfortable angle over a cushion
const cueRadius = (s) => CUE.tipR + 0.0095 * Math.min(1, s / CUE.length);

/** Distance from (x, y) along unit (ux, uy) to the edge of the playing area. */
export function distanceToRail(x, y, ux, uy) {
  const tx = ux > 1e-9 ? (TABLE.HL - x) / ux : ux < -1e-9 ? (-TABLE.HL - x) / ux : Infinity;
  const ty = uy > 1e-9 ? (TABLE.HW - y) / uy : uy < -1e-9 ? (-TABLE.HW - y) / uy : Infinity;
  return Math.min(tx, ty);
}

/**
 * @returns {{side, height, elev, limited, overBall}} the strike that is
 * actually possible. `limited` is true when the cushion raised the tip.
 */
export function resolveCue(balls, angle, side, height, wantElev = 0) {
  const c = balls[0];
  const ux = -Math.cos(angle);
  const uy = -Math.sin(angle);
  const rail = Math.max(0, distanceToRail(c.x, c.y, ux, uy) - R);
  const clear = 0.0015;
  const need = (h, s, top) => Math.atan2(top + cueRadius(s) + clear - (R + h * R), Math.max(s, 0.012));

  // Angle needed to clear the cushion nose and the far edge of the timber.
  const overRail = (h) =>
    Math.max(
      0,
      rail < CUE.length ? need(h, rail, TABLE.noseH) : 0,
      rail + 0.15 < CUE.length ? need(h, rail + 0.15, TABLE.railTop) : 0
    );

  let h = height;
  const cap = Math.sqrt(Math.max(0, CUE.maxOffset ** 2 - side * side));
  while (h < cap && overRail(h) > EASY) h = Math.min(cap, h + 0.02);
  const limited = h > height + 1e-6;

  // Balls in the way of the bridge and shaft.
  let overBall = 0;
  for (let i = 1; i < BALL_COUNT; i++) {
    const b = balls[i];
    if (!b.onTable) continue;
    const dx = b.x - c.x;
    const dy = b.y - c.y;
    const s = dx * ux + dy * uy;
    if (s <= 0 || s > CUE.length) continue;
    const off = Math.abs(dx * uy - dy * ux);
    const reach = R + cueRadius(s);
    if (off >= reach) continue;
    const top = R + Math.sqrt(R * R - Math.min(off, R) ** 2);
    overBall = Math.max(overBall, need(h, s - R, top));
  }
  const elev = Math.min(1.3, Math.max(wantElev, overRail(h), overBall));
  return { side, height: h, elev, limited, overBall: overBall > 0.12 };
}

/** Keep the tip inside the circle where it does not miscue. */
export function clampTip(side, height) {
  const r = Math.hypot(side, height);
  if (r <= CUE.maxOffset) return { side, height };
  return { side: (side * CUE.maxOffset) / r, height: (height * CUE.maxOffset) / r };
}
