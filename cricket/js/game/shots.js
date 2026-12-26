/**
 * shots.js: the shots a batter owns, and the choice between them. A swipe says
 * where and how hard; the ball says what is on. The shot that suits both best
 * is played.
 *
 * Angles are degrees round from straight back past the bowler: +90 is square on
 * the off side, -90 square on the leg side, 180 straight behind. They are the
 * same for left-handers, whose field is mirrored.
 *
 * For each shot:
 *   az      directions it can sensibly send the ball
 *   len     how far from the stumps the ball pitches (metres) when it is on
 *   h       height of the ball when it is met
 *   off     how far outside off stump line the ball is (negative: down leg)
 *   z       where it is met, metres in front of the popping crease
 *   bat     "v" vertical, "h" cross-batted
 *   body    which movement of the body goes with it (see stances.js)
 *   speed   share of full bat speed it can use
 *   loft    how it goes up when it goes up, degrees
 *   only    "spin" or "pace" if it is only played against one of them
 */
export const SHOTS = [
  { id: "blockF", name: "Forward defence", az: [-30, 35], len: [0, 7.6], h: [0, 0.75], off: [-0.25, 0.4], z: [0.45, 0.95], want: 0.35, bat: "v", body: "drive", speed: 0.2, soft: true, foot: "front" },
  { id: "blockB", name: "Back-foot defence", az: [-35, 35], len: [6.4, 13], h: [0.55, 1.3], off: [-0.25, 0.4], z: [-0.2, 0.25], want: 0.9, bat: "v", body: "punch", speed: 0.2, soft: true, foot: "back" },
  { id: "straight", name: "Straight drive", az: [-10, 13], len: [0, 6.4], h: [0, 0.78], off: [-0.2, 0.3], z: [0.5, 1.05], want: 0.36, bat: "v", body: "drive", speed: 1, loft: 33, foot: "front" },
  { id: "offdrive", name: "Off drive", az: [13, 34], len: [0, 6.2], h: [0, 0.75], off: [-0.08, 0.5], z: [0.5, 1.05], want: 0.34, bat: "v", body: "drive", speed: 1, loft: 33, foot: "front" },
  { id: "cover", name: "Cover drive", az: [34, 70], len: [0, 6.2], h: [0, 0.75], off: [0.08, 0.75], z: [0.45, 1.0], want: 0.34, bat: "v", body: "drive", speed: 1, loft: 31, foot: "front" },
  { id: "square", name: "Square drive", az: [68, 100], len: [0, 5.2], h: [0, 0.6], off: [0.28, 0.95], z: [0.25, 0.8], want: 0.28, bat: "v", body: "drive", speed: 0.9, loft: 27, foot: "front" },
  { id: "ondrive", name: "On drive", az: [-36, -10], len: [0, 6.2], h: [0, 0.75], off: [-0.35, 0.14], z: [0.5, 1.05], want: 0.36, bat: "v", body: "drive", speed: 0.97, loft: 34, foot: "front" },
  { id: "flick", name: "Flick", az: [-104, -36], len: [0, 7.8], h: [0.05, 0.95], off: [-0.5, 0.1], z: [0.3, 0.85], want: 0.5, bat: "v", body: "flick", speed: 0.82, loft: 32, foot: "front" },
  { id: "glance", name: "Leg glance", az: [-168, -98], len: [0, 13], h: [0.1, 1.2], off: [-0.7, 0.0], z: [0.1, 0.6], want: 0.6, bat: "v", body: "flick", speed: 0.34, loft: 24, foot: "front", soft: true },
  { id: "punch", name: "Back-foot punch", az: [-22, 66], len: [6, 11], h: [0.6, 1.3], off: [-0.12, 0.55], z: [-0.25, 0.25], want: 0.9, bat: "v", body: "punch", speed: 0.8, loft: 26, foot: "back" },
  { id: "cut", name: "Square cut", az: [64, 116], len: [6.2, 13], h: [0.45, 1.3], off: [0.26, 1.1], z: [-0.5, -0.05], want: 0.9, bat: "h", body: "cut", speed: 0.94, loft: 26, foot: "back" },
  { id: "latecut", name: "Late cut", az: [114, 168], len: [3.5, 13], h: [0.2, 1.2], off: [0.1, 0.9], z: [-0.75, -0.35], want: 0.7, bat: "h", body: "cut", speed: 0.4, loft: 20, foot: "back", soft: true },
  { id: "uppercut", name: "Upper cut", az: [100, 168], len: [8.6, 14], h: [1.0, 2.0], off: [0.0, 1.0], z: [-0.5, -0.1], want: 1.45, bat: "h", body: "cut", speed: 0.8, loft: 40, foot: "back", up: true },
  { id: "pull", name: "Pull", az: [-126, -34], len: [6.8, 13], h: [0.6, 1.4], off: [-0.5, 0.42], z: [-0.1, 0.45], want: 1.1, bat: "h", body: "pull", speed: 0.98, loft: 30, foot: "back" },
  { id: "hook", name: "Hook", az: [-160, -70], len: [9, 14], h: [1.25, 2.0], off: [-0.45, 0.35], z: [-0.2, 0.3], want: 1.55, bat: "h", body: "pull", speed: 0.92, loft: 36, foot: "back" },
  { id: "sweep", name: "Sweep", az: [-142, -62], len: [0, 5.8], h: [0, 0.6], off: [-0.6, 0.35], z: [0.65, 1.15], want: 0.24, bat: "h", body: "sweep", speed: 0.72, loft: 28, foot: "front", only: "spin" },
  { id: "slogsweep", name: "Slog sweep", az: [-84, -28], len: [0, 6.2], h: [0, 0.75], off: [-0.45, 0.35], z: [0.6, 1.1], want: 0.35, bat: "h", body: "sweep", speed: 0.96, loft: 36, foot: "front", only: "spin", up: true },
  { id: "reverse", name: "Reverse sweep", az: [72, 138], len: [0, 5.6], h: [0, 0.6], off: [-0.3, 0.45], z: [0.65, 1.1], want: 0.24, bat: "h", body: "reverse", speed: 0.62, loft: 26, foot: "front", only: "spin" },
  { id: "slog", name: "Slog over midwicket", az: [-72, -24], len: [0, 8.4], h: [0, 1.0], off: [-0.45, 0.3], z: [0.35, 0.9], want: 0.5, bat: "v", body: "slog", speed: 1.03, loft: 37, foot: "front", up: true },
  { id: "scoop", name: "Scoop", az: [-190, -150], len: [-3, 5.6], h: [0, 0.9], off: [-0.5, 0.25], z: [0.35, 0.8], want: 0.4, bat: "v", body: "scoop", speed: 0.42, loft: 48, foot: "front", only: "pace", up: true },
];
export const SHOT = Object.fromEntries(SHOTS.map((s) => [s.id, s]));

const fit = (x, [a, b], soft) => {
  const d = x < a ? a - x : x > b ? x - b : 0;
  return Math.exp(-((d / soft) ** 2));
};
const turnFit = (az, r, soft) => Math.max(fit(az, r, soft), fit(az - 360, r, soft), fit(az + 360, r, soft));

/**
 * @param {object} w  az (degrees), power 0..1, up (is it meant to go up),
 *                    len (pitched, metres from the stumps; negative for a full
 *                    toss), off(z), height(z) of the ball at z in front of the
 *                    crease, spin (is the bowler a spinner), foot (null|front|back)
 * @returns {{shot, az, control}} control 0..1: how well the ball suits the shot
 */
export function choose(w) {
  let best = null;
  for (const s of SHOTS) {
    const z = (s.z[0] + s.z[1]) / 2;
    const h = w.height(z);
    const off = w.off(z);
    const ball = fit(w.len, s.len, 1.5) * fit(h, s.h, 0.22) * fit(off, s.off, 0.2);
    let k = Math.max(ball, 0.004) * turnFit(w.az, s.az, 20);
    if (s.only) k *= (s.only === "spin") === w.spin ? 1.12 : 0.02;
    // A soft swipe is a defensive shot, a hard one is not.
    if (s.id.startsWith("block")) k *= fit(w.power, [0, 0.2], 0.07) * 1.6;
    else if (!s.soft) k *= fit(w.power, [0.2, 1], 0.12);
    else k *= fit(w.power, [0, 0.72], 0.3);
    if (s.up) k *= w.up ? 1.25 : 0.03;
    else if (s.soft && w.up) k *= 0.5;
    if (w.foot && s.foot !== w.foot) k *= 0.18;
    if (!best || k > best.k) best = { k, shot: s, ball };
  }
  const { shot, ball } = best;
  let az = w.az;
  // Within reach of the shot, the ball goes where the finger pointed.
  const [a, b] = shot.az;
  for (const t of [az, az - 360, az + 360]) if (t >= a - 24 && t <= b + 24) az = t;
  az = Math.min(b + 8, Math.max(a - 8, az));
  return { shot, az, control: Math.pow(ball, 0.6) };
}

/** Where on the field an angle is, for the commentary. */
export function region(az) {
  const a = ((((az + 180) % 360) + 360) % 360) - 180;
  const names = [
    [-172, "straight behind"], [-138, "fine leg"], [-105, "backward square"], [-78, "square leg"], [-42, "midwicket"], [-20, "wide long-on"], [-7, "long-on"], [7, "straight"], [20, "long-off"],
    [48, "extra cover"], [76, "cover"], [104, "point"], [140, "backward point"], [172, "third man"], [181, "straight behind"],
  ];
  return names.find(([to]) => a <= to)[1];
}
