/**
 * stroke.js: the timing of a cue action. One curve says where the tip is at
 * every moment, and the cue and both hands follow it, so they can never drift
 * apart. Distances are from the tip to the ball, in metres; below zero the tip
 * has gone through where the ball was.
 */
import { BALL, CUE } from "./config.js";

/** Where the tip waits while the shot is lined up: further back for more power. */
export const waiting = (power) => 0.02 + 0.15 * power;

/** How fast the cue is still going once the ball has left it. */
export const speedAfter = (speed) => (speed * (CUE.M - CUE.eTip * BALL.M)) / (CUE.M + BALL.M);

const ease = (k) => k * k * k * (10 + k * (6 * k - 15)); // starts and stops with no jerk
const SWING = 0.45; // the longest delivery, in seconds
const CURVE = 2.2; // how the cue gathers speed: 2 would be a constant push

/**
 * Backswing, a moment's pause, delivery, follow-through.
 * @param {number} from   where the tip is now
 * @param {number} power  0..1
 * @param {number} speed  cue speed wanted at the ball, m/s
 */
export function planStroke(from, power, speed) {
  // The softer the shot, the shorter the backswing: a tap is not a slow swing.
  const draw = Math.max(from + 0.015, Math.min(0.055 + 0.215 * power, (speed * SWING) / CURVE));
  const back = 0.3 + 0.14 * power;
  const pause = 0.06;
  // The cue arrives at exactly the speed the ball is struck with.
  const swing = Math.max(0.05, (CURVE * draw) / speed);
  const hit = back + pause + swing;
  const through = 0.035 + 0.185 * power;
  const after = speedAfter(Math.min(speed, (CURVE * draw) / swing));
  return {
    draw,
    hit,
    hold: 0.36 + 0.12 * power, // stay down this long after the strike
    /** Tip to ball, `t` seconds after the stroke began. */
    at(t) {
      if (t < back) return from + (draw - from) * ease(t / back);
      if (t < back + pause) return draw;
      return draw * (1 - Math.pow(Math.min(1, (t - back - pause) / swing), CURVE));
    },
    /** The same, `t` seconds after the strike. */
    follow: (t) => -through * (1 - Math.exp((-after * t) / through)),
  };
}

/** Easy practice swings once the bridge is down: extra distance `t` seconds in.
 *  The first is short, to find the line; the next draw back a little further. */
export const FEATHER = { time: 0.78 };
export function feather(t, power) {
  if (t <= 0) return 0;
  const n = t / FEATHER.time;
  const reach = [0.7, 1, 1.12][Math.min(2, Math.floor(n))];
  return reach * (0.024 + 0.05 * power) * (0.5 - 0.5 * Math.cos(2 * Math.PI * n));
}
