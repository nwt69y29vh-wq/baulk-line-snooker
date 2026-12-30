/**
 * config.js: every real-world number the game uses lives here.
 *
 * Units are SI throughout (metres, seconds, kilograms, radians).
 * World axes: +x runs from the baulk end to the top (black) end,
 *             +y runs to the LEFT when you stand in baulk looking up the table,
 *             +z is up. The cloth is the plane z = 0.
 *
 * There are two sets of numbers, for the two games: see which.js.
 */
import { POOL } from "./which.js";

export const G = 9.81;

/* ------------------------------------------------------------------ balls */

export const BALL = POOL
  ? {
      R: 0.028575, // 2 1/4 in diameter
      M: 0.163, // 5 3/4 oz, phenolic resin
    }
  : {
      R: 0.02625, // 52.5 mm diameter
      M: 0.142, // about 142 g, phenolic resin
    };

/* ------------------------------------------------------------------ table */

const HL = POOL
  ? 2.54 / 2 // 100 in: a 9-foot table
  : 3.569 / 2; // 11 ft 8 1/2 in between cushion faces
const HW = POOL
  ? 1.27 / 2 // 50 in
  : 1.778 / 2; // 5 ft 10 in between cushion faces

const POOL_TABLE = {
  HL,
  HW,
  baulkX: -HL / 2, // the head string, a quarter of the way along
  dRadius: 0,
  noseH: 1.27 * BALL.R, // height of the cushion nose: 63.5% of a ball
  cushionDepth: 0.05,
  railTop: 0.041,
  railWidth: 0.095,
  height: 0.76, // 30 in
};
const SNOOKER_TABLE = {
  HL,
  HW,
  baulkX: -HL + 0.737, // baulk line, 29 in from the bottom cushion
  dRadius: 0.292, // 11 1/2 in
  noseH: 1.4 * BALL.R, // height of the cushion nose above the cloth (7R/5)
  cushionDepth: 0.05, // nose to timber, 2 in
  railTop: 0.043, // height of the timber above the cloth
  railWidth: 0.1, // visible timber beyond the cushion
  height: 0.86, // cloth above floor
};
export const TABLE = POOL ? POOL_TABLE : SNOOKER_TABLE;

/** Spots for the colours; or the foot spot, where the rack goes, and the head
 *  spot. */
export const SPOTS = POOL ? { foot: { x: HL / 2, y: 0 }, head: { x: -HL / 2, y: 0 } } : {
  yellow: { x: TABLE.baulkX, y: -TABLE.dRadius },
  green: { x: TABLE.baulkX, y: TABLE.dRadius },
  brown: { x: TABLE.baulkX, y: 0 },
  blue: { x: 0, y: 0 },
  pink: { x: HL / 2, y: 0 },
  black: { x: HL - 0.324, y: 0 }, // 12 3/4 in from the top cushion
};

/**
 * Pocket shape. Snooker cushions curve away into the pocket, so each jaw is a
 * circular arc tangent to the straight cushion.
 *   a    distance from the pocket centre line (or table corner) at which the
 *        cushion starts to curve
 *   rho  radius of that curve
 *   out  how far the centre of the hole in the slate sits outside the corner
 *   hole radius of the hole in the slate
 * Corner opening at its narrowest = sqrt(2) * (a - 0.4142 rho), about 86 mm.
 * Middle opening at its narrowest = 2 * (a - rho), about 94 mm.
 */
/**
 * Pool cushions are cut straight. The nose ends in a point, and the facing
 * runs back from it at an angle.
 *   mouth  distance between the two points, 4 9/16 in and 5 1/16 in
 *   cut    how far the facing turns away from the line of the cushion: the
 *          official cut angles are 142 degrees at a corner, 104 at a side
 *   rho    the rubber is not a knife: radius of the point
 */
const POOL_POCKET = {
  corner: { a: 0.1159 / Math.SQRT2, cut: ((180 - 142) * Math.PI) / 180, rho: 0.004, out: 0.041, hole: 0.0595 },
  middle: { a: 0.1286 / 2, cut: ((180 - 104) * Math.PI) / 180, rho: 0.004, out: 0.062, hole: 0.0565 },
};
export const POCKET = POOL ? POOL_POCKET : {
  corner: { a: 0.0919, rho: 0.075, out: 0.045, hole: 0.05 },
  middle: { a: 0.097, rho: 0.05, out: 0.052, hole: 0.05 },
};

/* ---------------------------------------------------------------- physics */

/**
 * Coefficients are measured values from the billiards literature:
 *  - Mathavan, Jackson & Parkin (2009, 2010, 2014): snooker cloth friction,
 *    rolling resistance and the cushion impact model.
 *  - Marlow (1995) as fitted by Alciatore: ball-to-ball friction against
 *    surface speed.
 */
export const PHYS = {
  muSlide: 0.19, // ball sliding on cloth: measured at 0.178 to 0.245, less when the nap is fine
  muRoll: 0.0115, // rolling resistance (overridden by the table speed setting)
  spinDecel: 12, // rad/s^2 lost by side spin turning on the cloth
  // Air resistance on a smooth sphere, per metre: 0.5 x 1.2 kg/m^3 x 0.47 x
  // (pi R^2) / M. Nothing at rolling pace; at 5 m/s it slows a ball about as
  // much as the cloth does.
  drag: 0.0043,

  eBall: 0.94, // ball to ball restitution (measured range 0.89 to 0.98)
  // Ball-to-ball friction: a + b * exp(-c * slip speed)
  muBallA: 9.951e-3,
  muBallB: 0.108,
  muBallC: 1.088,

  eCushion: 0.98, // rubber restitution (energetic) at the contact point
  muCushion: 0.14, // ball to cushion cloth friction

  eBed: 0.5, // slate bounce
  bedBounceMin: 0.16, // m/s; slower landings are absorbed by the cloth

  eLeather: 0.15, // back of the pocket
};
if (POOL)
  Object.assign(PHYS, {
    // Worsted cloth without a nap: as slippery, and it stops a ball less.
    muSlide: 0.2,
    muRoll: 0.0098,
    spinDecel: 10.5,
    drag: 0.0044,
    eBall: 0.95,
  });

export const TABLE_SPEEDS = POOL
  ? {
      club: { label: "Club", muRoll: 0.0125 },
      match: { label: "Match", muRoll: 0.0098 },
      tour: { label: "Tour", muRoll: 0.0078 },
    }
  : {
      club: { label: "Club", muRoll: 0.0145 },
      match: { label: "Match", muRoll: 0.0115 },
      tour: { label: "Tour", muRoll: 0.0092 },
    };

export const CUE = {
  M: 0.52, // about 18.5 oz
  eTip: 0.78, // leather tip restitution
  endMassRatio: 38, // ball mass / effective cue end mass, sets squirt
  maxOffset: 0.5, // tip offset limit in ball radii: beyond this a tip miscues
  // Motion capture of an elite player (Kong et al. 2021) has the tip at 2.6 m/s
  // for a top spin stroke and 4.0 m/s for deep screw. Full power goes a step
  // beyond that. The cue ball leaves about 1.4 times as fast as the tip.
  minSpeed: 0.2, // cue speed at 0% power, m/s
  maxSpeed: 5.2, // cue speed at 100% power, m/s
  curve: 1.6, // power curve: finer control over soft shots
  drive: 0.7, // share of the pace lost by striking low that a player puts back
  length: 1.45,
  tipR: 0.0048,
};
if (POOL)
  Object.assign(CUE, {
    M: 0.54, // 19 oz
    endMassRatio: 32, // a thicker shaft pushes the ball off line a little more
    maxSpeed: 6.6, // enough for a break: the cue ball leaves at about 9 m/s
    curve: 1.85, // and as fine as ever for soft shots
    length: 1.47,
    tipR: 0.0064,
  });

export const powerToSpeed = (p) =>
  CUE.minSpeed + (CUE.maxSpeed - CUE.minSpeed) * Math.pow(Math.min(1, Math.max(0, p)), CUE.curve);
/**
 * How fast the cue really travels for a power setting. A strike off centre
 * turns part of the blow into spin, so at the same cue speed a deep screw
 * leaves a third slower than a plain ball. Players make up for that by hitting
 * their screw shots harder, and so does the power setting: part of the pace
 * lost by going low is put back. It is still never faster than a centre strike.
 */
export const strokeSpeed = (p, height = 0) =>
  powerToSpeed(p) * (1 + CUE.drive * ((2.5 * Math.min(0, height) ** 2) / (1 + BALL.M / CUE.M)));
/** The power setting that gives a cue speed in m/s. */
export const speedToPower = (v) =>
  Math.pow(Math.min(1, Math.max(0, (v - CUE.minSpeed) / (CUE.maxSpeed - CUE.minSpeed))), 1 / CUE.curve);

/* ------------------------------------------------------- ball identities */

/** Ids: 0 cue ball, 1..15 reds, 16 yellow ... 21 black. */
export const CUE_BALL = 0;
export const YELLOW = 16;
export const GREEN = 17;
export const BROWN = 18;
export const BLUE = 19;
export const PINK = 20;
export const BLACK = 21;
export const BALL_COUNT = POOL ? 16 : 22;
export const COLOURS = POOL ? [] : [YELLOW, GREEN, BROWN, BLUE, PINK, BLACK];
/** In 8-ball the ids are the numbers on the balls. */
export const EIGHT = 8;
export const isSolid = (id) => id >= 1 && id <= 7;
export const isStripe = (id) => id >= 9 && id <= 15;

export const isRed = (id) => id >= 1 && id <= 15;
export const isColour = (id) => id >= YELLOW;
export const valueOf = (id) => (id === 0 ? 0 : isRed(id) ? 1 : id - 14);

const NAMES = ["Yellow", "Green", "Brown", "Blue", "Pink", "Black"];
const SPOT_KEYS = ["yellow", "green", "brown", "blue", "pink", "black"];
export const nameOf = (id) => (POOL ? (id ? `The ${id}` : "Cue ball") : id === 0 ? "Cue ball" : isRed(id) ? "Red" : NAMES[id - 16]);
export const spotOf = (id) => SPOTS[SPOT_KEYS[id - 16]];

/** Linear-ish display colours (sRGB hex) used by both the UI and renderer. */
export const HEX = {
  cue: "#f3ecd9",
  red: "#b3101a",
  16: "#f0b400",
  17: "#04663a",
  18: "#6a3214",
  19: "#0f3fae",
  20: "#ef7f9f",
  21: "#0d0d10",
};
/** 1 to 7, and again with a stripe from 9 to 15. */
const POOL_HEX = ["#0c0c0f", "#f2b705", "#1546a8", "#c4161c", "#4b2482", "#e8590c", "#0a6b3c", "#7a1420"];
export const hexOf = (id) => (POOL && id ? POOL_HEX[id % 8] : id === 0 ? HEX.cue : isRed(id) ? HEX.red : HEX[id]);
