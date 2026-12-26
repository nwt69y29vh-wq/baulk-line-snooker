/**
 * config.js: every dimension and physical constant. Metres, kilograms, seconds.
 *
 * The world: x across the pitch (to the right as seen from behind the striker),
 * y up, z along the pitch toward the striker's end. The striker's stumps stand
 * at z = +10.06, the bowler's at z = -10.06.
 */
export const G = 9.81;

export const PITCH = {
  half: 10.06, // stumps to stumps is 22 yards, 20.12 m
  width: 3.05, // 10 feet
  popping: 1.22, // popping crease ahead of the stumps
  returnX: 1.32, // return creases either side of middle
  strip: 11.6, // the prepared strip runs on a little behind each set of stumps
};
export const STUMPS = { height: 0.711, half: 0.1143, r: 0.0185, bail: 0.013 };
/** Popping crease at the striker's end. */
export const CREASE = PITCH.half - PITCH.popping;

export const BALL = { r: 0.0362, m: 0.16 };
export const BAT = {
  m: 1.2,
  butt: -0.06, // the bat's origin is the middle of the top hand
  low: 0.115, // the bottom hand
  blade: 0.23, // the shoulders of the blade
  toe: 0.795,
  sweet: 0.625, // the middle of the middle
  half: 0.054, // half the width
  thick: 0.021, // half the thickness
  edge: 0.013, // rounding
  cm: 0.43,
  I: 0.058, // about its middle, end over end
  twist: 0.0034, // about its long axis, stiffened by the hands
  cor: 0.5,
};

/** What the ball lands on. `e` bounce, `mu` grip, `soft` pace lost in the
 *  surface, `seam` sideways kick off the seam, `uneven` how much it varies. */
export const PITCHES = {
  hard: { name: "Hard & true", note: "Even bounce that carries", e: 0.65, mu: 0.27, soft: 0.02, seam: 0.45, uneven: 0.02, grass: 0.12, crack: 0.12, tone: [0.80, 0.71, 0.54], wet: 0 },
  green: { name: "Green & seaming", note: "Grass on it: the seam bites", e: 0.6, mu: 0.36, soft: 0.05, seam: 1.35, uneven: 0.04, grass: 0.75, crack: 0.03, tone: [0.62, 0.62, 0.42], wet: 0 },
  dry: { name: "Dry & spinning", note: "Cracked and gripping", e: 0.52, mu: 0.5, soft: 0.07, seam: 0.6, uneven: 0.06, grass: 0.02, crack: 0.7, tone: [0.78, 0.65, 0.45], wet: 0 },
  slow: { name: "Soft & slow", note: "The ball stops and comes late", e: 0.41, mu: 0.4, soft: 0.16, seam: 0.55, uneven: 0.04, grass: 0.2, crack: 0.05, tone: [0.66, 0.56, 0.40], wet: 0.15 },
  dusty: { name: "Dusty", note: "Sharp turn, low and uneven", e: 0.46, mu: 0.6, soft: 0.1, seam: 0.5, uneven: 0.1, grass: 0, crack: 0.45, tone: [0.80, 0.60, 0.40], wet: 0 },
  wet: { name: "Wet", note: "Skids on, or plugs and sits up", e: 0.42, mu: 0.17, soft: 0.13, seam: 0.95, uneven: 0.09, grass: 0.3, crack: 0, tone: [0.46, 0.39, 0.29], wet: 0.8 },
};

/** The air. `swing` scales the side force on a new ball, `wind` in m/s. */
export const WEATHERS = {
  clear: { name: "Clear", note: "Blue sky, little swing", rho: 1.18, swing: 0.6, wind: 1, damp: 0 },
  overcast: { name: "Overcast", note: "Low cloud: it swings", rho: 1.21, swing: 1.15, wind: 1.5, damp: 0.1 },
  humid: { name: "Humid", note: "Heavy air, late swing", rho: 1.16, swing: 1.35, wind: 0.5, damp: 0.15 },
  windy: { name: "Windy", note: "Carries one way, hangs the other", rho: 1.2, swing: 0.75, wind: 8, damp: 0 },
  rain: { name: "Light rain", note: "Greasy ball, slow outfield", rho: 1.21, swing: 0.9, wind: 3, damp: 0.7 },
};

/** Grass. `roll` steady drag, `drag` drag that grows with pace. */
export const OUTFIELDS = {
  fast: { name: "Fast", roll: 0.9, drag: 0.055, e: 0.46, mu: 0.34 },
  normal: { name: "Normal", roll: 1.45, drag: 0.075, e: 0.4, mu: 0.4 },
  slow: { name: "Slow", roll: 2.3, drag: 0.11, e: 0.33, mu: 0.48 },
};

/** The boards stand this far outside the rope, and this high. */
export const BOARDS = { out: 4.2, high: 0.92 };

export const TIMES = {
  day: { name: "Day" },
  evening: { name: "Evening" },
  night: { name: "Night" },
};

/** How good the opposition is and how much the game helps the batter.
 *  pace: how fast the clock runs while the ball is on its way
 *  window: seconds of early or late that a batter can make up for */
export const LEVELS = {
  easy: { name: "Easy", note: "Gentler bowling, 72% clock", clock: 0.72, window: 0.088, hands: 0.006, aim: 0.5, pace: 0.84, move: 0.7, catch: 0.8, run: 6.2, bad: 0.34, spot: true },
  medium: { name: "Medium", note: "Club quick to county, 85% clock", clock: 0.85, window: 0.064, hands: 0.01, aim: 0.3, pace: 0.95, move: 1, catch: 0.89, run: 6.8, bad: 0.2, spot: true },
  hard: { name: "Hard", note: "Full pace, real time", clock: 1, window: 0.045, hands: 0.013, aim: 0.17, pace: 1.02, move: 1.2, catch: 0.95, run: 7.3, bad: 0.1, spot: false },
};
