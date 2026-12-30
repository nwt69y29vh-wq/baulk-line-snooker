/**
 * lie.js: the table as something solid. How high it stands at any place,
 * cushions, timber, leather and balls included; and how a cue has to lie so
 * that neither it nor the hands on it go into any of that.
 *
 * Only for what is seen. The stroke itself, and where the balls go, comes from
 * js/physics and is not touched here.
 */
import { POOL } from "../which.js";
import { BALL, CUE, POCKET, TABLE } from "../config.js";
import { POCKETS, cushionDistance } from "../physics/geometry.js";

const { R } = BALL;
const { HL, HW, cushionDepth: CD, railWidth: RW } = TABLE;
/** Nothing there but the floor. */
export const OFF = -9;
/** The outer edge of the timber, as it is drawn. */
export const RIM = { x: HL + CD + RW - 0.0025, y: HW + CD + RW - 0.0025 };
const LEATHER = 0.0502;
const WOOD = 0.0446;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

/** Top of the table at (x, y): 0 on the cloth, OFF beyond the timber. A hand
 *  does not go down a pocket: with `lid` the leather closes over the hole. */
export const topAt = POOL ? poolTop : snookerTop;
function poolTop(x, y, lid = false) {
  const ax = Math.abs(x);
  const ay = Math.abs(y);
  if (ax > RIM.x || ay > RIM.y) return OFF;
  const corner = ax > HL - 0.055 && ay > HW - 0.055;
  const middle = ax < 0.085 && ay > HW + CD - 0.002;
  if (corner || middle) {
    for (const p of POCKETS) if (Math.hypot(x - p.x, y - p.y) < p.r - 0.001) return lid ? 0.0436 : 0;
    if (middle || ax > HL + CD - 0.002 || ay > HW + CD - 0.002) return 0.0436;
  }
  if (ax > HL + CD || ay > HW + CD) return 0.0416;
  const { d } = cushionDistance(x, y);
  if (d >= 0) return 0;
  return 0.0368 + 0.0046 * clamp(-d / 0.012, 0, 1);
}
function snookerTop(x, y, lid = false) {
  const ax = Math.abs(x);
  const ay = Math.abs(y);
  if (ax > RIM.x || ay > RIM.y) return OFF;
  // Leather round the pockets.
  const corner = ax > HL - 0.034 && ay > HW - 0.034;
  const middle = ax < 0.072 && ay > HW + CD - 0.002;
  if (corner || middle) {
    for (const p of POCKETS) if (Math.hypot(x - p.x, y - p.y) < p.r - 0.001) return lid ? LEATHER : 0;
    if (middle || ax > HL + CD - 0.002 || ay > HW + CD - 0.002) return LEATHER;
  }
  if (ax > HL + CD || ay > HW + CD) return WOOD;
  const { d } = cushionDistance(x, y);
  if (d >= 0) return 0;
  return d < -CD - 0.001 ? WOOD : 0.0372 + 0.0062 * clamp(-d / 0.012, 0, 1);
}

/** The same with the balls: `except` is left out (the one about to be hit). */
export function solidAt(x, y, balls, except = 0) {
  let z = topAt(x, y);
  for (let i = 0; i < balls.length; i++) {
    const b = balls[i];
    if (i === except || !b.onTable) continue;
    const q = (x - b.x) ** 2 + (y - b.y) ** 2;
    if (q < R * R) z = Math.max(z, R + Math.sqrt(R * R - q));
  }
  return z;
}

/** Where the table's own legs stand, and how thick they are. */
export const LEGS = POOL
  ? [-1, 1].flatMap((k) => [[k * (HL - 0.26), HW - 0.06], [k * (HL - 0.26), -(HW - 0.06)]])
  : [-(HL - 0.14), -0.56, 0.56, HL - 0.14].flatMap((x) => [[x, HW - 0.02], [x, -(HW - 0.02)]]);
export const LEG_R = POOL ? 0.118 : 0.078;

/** Half the thickness of the cue, `s` behind the tip. */
export const thick = (s) => CUE.tipR + 0.0095 * clamp(s / CUE.length, 0, 1);

const ACROSS = [-1, 0, 1];
/**
 * How high the cue has to be, `s` behind the tip, to lie clear there.
 * @param {number} room  what it needs under it besides its own thickness
 * @param {number} wide  half the width that has to be clear
 */
export function clearAt(x, y, sa, ca, room, wide, balls) {
  let z = OFF;
  for (const k of ACROSS) z = Math.max(z, solidAt(x - sa * wide * k, y + ca * wide * k, balls));
  return z + room;
}

/**
 * The least slope at which a cue drawn from (ox, oy, oz) clears everything
 * under it, with a few millimetres to spare.
 * @param {number} length  how much of it there is
 */
export function slopeFor(ox, oy, oz, angle, balls, length = CUE.length + 0.015) {
  const ca = Math.cos(angle);
  const sa = Math.sin(angle);
  let slope = 0;
  for (let s = 0.03; s <= length; s += 0.02) {
    const r = thick(s);
    const need = clearAt(ox - ca * s, oy - sa * s, sa, ca, r + 0.0025, r, balls);
    slope = Math.max(slope, (need - oz) / s);
  }
  return slope;
}

/** What the lowest bridge a hand can make holds the cue at, and where. */
const GROOVE = { height: 0.0388, at: 0.26 };

/**
 * A stroke as it is drawn for your own eyes: at the slope it is played with, or
 * a little steeper where the cue would otherwise be in the timber, in another
 * ball, or lower than a hand can hold it. The stroke that is played stays as it
 * is.
 * @returns {object} the strike, `elev` as drawn
 */
export function lying(ball, angle, strike, balls) {
  const { side, height, elev } = strike;
  const [ca, sa, ce, se] = [Math.cos(angle), Math.sin(angle), Math.cos(elev), Math.sin(elev)];
  const deep = R * Math.sqrt(Math.max(0, 1 - side * side - height * height));
  const ox = ball.x + R * (side * sa + height * ca * se) - deep * ca * ce;
  const oy = ball.y + R * (-side * ca + height * sa * se) - deep * sa * ce;
  const oz = R + R * height * ce + deep * se;
  const own = se / ce;
  const hand = Math.min((GROOVE.height - oz) / GROOVE.at, own + 0.09);
  const slope = Math.max(own, hand, slopeFor(ox, oy, oz, angle, balls));
  return slope > own + 1e-5 ? { ...strike, elev: Math.atan(slope) } : strike;
}

/** How far on it can go, for the same stroke. */
export function room(ball, angle, strike, balls) {
  const { side, height, elev } = strike;
  const [ca, sa, ce, se] = [Math.cos(angle), Math.sin(angle), Math.cos(elev), Math.sin(elev)];
  const deep = R * Math.sqrt(Math.max(0, 1 - side * side - height * height));
  return ahead(ball.x + R * side * sa - deep * ca * ce, ball.y - R * side * ca - deep * sa * ce, R + R * height * ce + deep * se, angle, se / ce, balls);
}

/**
 * How far the cue can go on past the white before its tip meets the cloth, a
 * cushion or another ball.
 */
export function ahead(ox, oy, oz, angle, slope, balls, most = 0.3) {
  const ca = Math.cos(angle);
  const sa = Math.sin(angle);
  let free = most;
  if (slope > 1e-3) free = Math.min(free, (oz - 0.0085) / slope);
  for (let s = 0.02; s < free; s += 0.02) {
    if (oz - slope * s < topAt(ox + ca * s, oy + sa * s) + 0.0075) {
      free = Math.max(0, s - 0.02);
      break;
    }
  }
  for (let i = 1; i < balls.length; i++) {
    const b = balls[i];
    if (!b.onTable) continue;
    const u = (b.x - ox) * ca + (b.y - oy) * sa;
    const v = (b.y - oy) * ca - (b.x - ox) * sa;
    const reach = R + CUE.tipR + 0.002;
    if (u > 0 && u < free + R && Math.abs(v) < reach) free = Math.min(free, Math.max(0, u - Math.sqrt(reach * reach - v * v)));
  }
  return Math.max(0, free);
}

/**
 * What gives way: cloth and skin that touch the table lie flat on it, or
 * against its side, as far as `soft` metres; bones and wood never do. The same
 * twice: for the graphics chip, and here for the tests.
 */
export function settle([x, y, z], soft) {
  const side = Math.min(RIM.x - Math.abs(x), RIM.y - Math.abs(y));
  if (side <= 0 || z > 0.05 || z < -0.2) return [x, y, z];
  const d = Math.max(Math.abs(x) - HL, Math.abs(y) - HW);
  const top = d < 0 ? 0 : 0.0372 + 0.0082 * clamp(d / 0.012, 0, 1);
  const up = top + 0.0008 - z;
  if (up <= 0) return [x, y, z];
  if (up <= side) return up < soft ? [x, y, z + up] : [x, y, z];
  if (side >= soft) return [x, y, z];
  return RIM.x - Math.abs(x) < RIM.y - Math.abs(y) ? [Math.sign(x) * (RIM.x + 0.0008), y, z] : [x, Math.sign(y) * (RIM.y + 0.0008), z];
}
const g = (v) => v.toFixed(5);
export const SETTLE_GLSL = `
vec3 settle(vec3 p, float soft) {
  vec2 a = abs(p.xy), rim = vec2(${g(RIM.x)}, ${g(RIM.y)}) - a;
  float side = min(rim.x, rim.y);
  if (side <= 0. || p.z > .05 || p.z < -.2) return p;
  float d = max(a.x - ${g(HL)}, a.y - ${g(HW)});
  float up = (d < 0. ? 0. : .0372 + .0082 * clamp(d / .012, 0., 1.)) + .0008 - p.z;
  if (up <= 0.) return p;
  if (up <= side) { if (up < soft) p.z += up; }
  else if (side < soft) {
    if (rim.x < rim.y) p.x = sign(p.x) * ${g(RIM.x + 0.0008)};
    else p.y = sign(p.y) * ${g(RIM.y + 0.0008)};
  }
  return p;
}`;
