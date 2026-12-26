/**
 * strokes.js: the strokes that have been drawn. For each: the shot it belongs
 * to, where the ball is met in it (the batter's frame: x leg side, y up, z
 * toward the bowler, from the popping crease), which way it sends the ball, how
 * hard, and how steeply if it goes up. The simulation meets the ball as near to
 * these places as the ball allows, so that what is seen is what happens.
 */
export const STROKES = {
  blockF: { shot: "blockF", c: [-0.14, 0.36, 0.72], az: 4, speed: 2 },
  blockB: { shot: "blockB", c: [-0.14, 0.9, 0.05], az: 2, speed: 2 },
  straight: { shot: "straight", c: [-0.12, 0.32, 0.82], az: 5, speed: 21 },
  straightUp: { shot: "straight", c: [-0.1, 0.34, 0.8], az: 2, speed: 27, up: 33 },
  cover: { shot: "cover", c: [-0.44, 0.32, 0.76], az: 48, speed: 21 },
  coverUp: { shot: "cover", c: [-0.4, 0.36, 0.76], az: 44, speed: 26, up: 31 },
  ondrive: { shot: "ondrive", c: [0.02, 0.34, 0.8], az: -22, speed: 20 },
  flick: { shot: "flick", c: [0.06, 0.45, 0.6], az: -66, speed: 17 },
  glance: { shot: "glance", c: [0.08, 0.6, 0.36], az: -128, speed: 7 },
  punch: { shot: "punch", c: [-0.28, 0.88, 0.0], az: 26, speed: 17 },
  cut: { shot: "cut", c: [-0.62, 0.95, -0.26], az: 90, speed: 21 },
  cutLow: { shot: "cut", c: [-0.6, 0.64, -0.24], az: 88, speed: 20 },
  latecut: { shot: "latecut", c: [-0.44, 0.7, -0.55], az: 142, speed: 9 },
  uppercut: { shot: "uppercut", c: [-0.48, 1.38, -0.3], az: 134, speed: 19, up: 38 },
  pull: { shot: "pull", c: [-0.16, 1.1, 0.56], az: -82, speed: 24 },
  pullLow: { shot: "pull", c: [-0.14, 0.8, 0.56], az: -74, speed: 23 },
  hook: { shot: "hook", c: [-0.1, 1.52, 0.46], az: -112, speed: 25, up: 34 },
  sweep: { shot: "sweep", c: [-0.06, 0.24, 1.24], az: -100, speed: 17 },
  slogsweep: { shot: "slogsweep", c: [-0.08, 0.34, 1.2], az: -56, speed: 26, up: 34 },
  reverse: { shot: "reverse", c: [-0.02, 0.24, 1.2], az: 106, speed: 14 },
  slog: { shot: "slog", c: [-0.06, 0.5, 0.66], az: -48, speed: 28, up: 35 },
  scoop: { shot: "scoop", c: [0.04, 0.42, 0.6], az: -172, speed: 11, up: 46 },
};
const NAMES = Object.keys(STROKES);

/** Which drawings can stand for a shot, by its direction and whether it goes up. */
export function drawingsOf(id, az, up) {
  if (id === "offdrive") id = az < 26 ? "straight" : "cover";
  if (id === "square") id = "cover";
  if (id === "ondrive" && up) id = "straight";
  if (id === "flick" && up) id = "slog";
  const own = NAMES.filter((n) => STROKES[n].shot === id);
  const fit = own.filter((n) => !!STROKES[n].up === !!up);
  return fit.length ? fit : own;
}
