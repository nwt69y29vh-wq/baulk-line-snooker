/**
 * pool.js: what the game has to know when it is 8-ball that is being played:
 * where the white may be put, what is called, what to tell the player. The
 * rules themselves are in rules8.js.
 */
import { TABLE, EIGHT, SPOTS, BALL } from "./config.js";
import { POCKETS, clampToBed, clampToHead } from "./physics/geometry.js";
import { POTTED } from "./physics/engine.js";
import { rackFrame } from "./physics/rack.js";
import { isSnookered } from "./rules.js";
import { HAND, PHASE8 } from "./rules8.js";

const { R } = BALL;
const { HL, HW } = TABLE;
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

export const LAYOUTS8 = {
  full: "Full rack",
  three: "Three and the 8",
  circle: "Circle drill",
  eight: "Only the 8",
  long: "Long pots",
};

/** Set up a practice table. @returns whether the white is in hand */
export function layOut(b, layout) {
  rackFrame(b);
  if (layout === "full") return true;
  for (let id = 1; id < b.length; id++) b[id].state = POTTED;
  if (layout === "three") {
    [[2, 0.42, 0.33], [5, -0.18, -0.28], [7, 0.86, -0.2], [EIGHT, 0.7, 0.36]].forEach(([id, x, y]) => b[id].place(x, y));
    b[0].place(-0.35, 0.1);
  } else if (layout === "circle") {
    // Round the white, one for each number: never touch another ball.
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * 2 * Math.PI + 0.3;
      b[i + 1].place(0.42 * Math.cos(a), 0.36 * Math.sin(a));
    }
    b[0].place(0, 0);
  } else if (layout === "eight") {
    b[EIGHT].place(SPOTS.foot.x, 0);
    b[0].place(0.12, 0.3);
  } else if (layout === "long") {
    [[1, 0.9, 0.42], [2, 0.9, -0.42], [3, 0.72, 0.2], [4, 0.72, -0.2], [6, 1.05, 0]].forEach(([id, x, y]) => b[id].place(x, y));
    return true;
  }
  return false;
}

/** Nearest place the white may be put. @param {string|false} hand  see HAND */
export const place = (hand, x, y) => (hand === HAND.HEAD ? clampToHead(x, y) : clampToBed(x, y));

/** Where the white starts from when it is in hand. */
export function start(hand, cue) {
  if (hand === HAND.ANY) return cue.onTable ? { x: cue.x, y: cue.y } : { x: SPOTS.head.x, y: 0 };
  return cue.onTable && cue.x <= TABLE.baulkX ? cue : { x: TABLE.baulkX - 0.04, y: 0 };
}

/**
 * Which pocket somebody means who aims like this: the one the ball is going
 * to, or the nearest to that way. A pocket chosen by hand stays chosen.
 * @param {object} p   the prediction
 * @param {number|null} fixed  pocket chosen by hand
 */
export function callFor(p, balls, fixed = null) {
  if (!p?.hit || !p.ghost) return null;
  const t = balls[p.hit];
  if (fixed !== null) return { ball: p.hit, pocket: fixed };
  if (p.pot) return { ball: p.hit, pocket: p.pot.id };
  const way = Math.atan2(t.y - p.ghost.y, t.x - p.ghost.x);
  let best = null;
  for (const q of POCKETS) {
    const a = Math.abs(wrap(Math.atan2(q.ty - t.y, q.tx - t.x) - way));
    if (!best || a < best.a) best = { a, id: q.id };
  }
  return best.a < 0.3 ? { ball: p.hit, pocket: best.id } : null;
}

/** First line of sight for a new turn. @returns {number|null} an angle */
export function facing(balls, frame) {
  const c = balls[0];
  if (!frame || frame.phase !== PHASE8.BREAK) return null;
  return Math.atan2(-c.y, SPOTS.foot.x - c.x);
}

export function reminder(balls, f) {
  if (f.phase === PHASE8.BREAK) return ["Break: move the white anywhere behind the head string", "break"];
  if (f.inHand === HAND.HEAD) return ["Ball in hand behind the head string"];
  if (f.inHand === HAND.ANY) return ["Ball in hand: drag the white anywhere"];
  if (f.onEight()) return ["You are on the 8: name its pocket"];
  if (f.phase === PHASE8.OPEN) return ["Open table: solids or stripes", "open"];
  if (isSnookered(balls, f.ballsOn(), false)) return ["No straight shot at your balls"];
  return null;
}

/** What can be decided after a break, in words. */
export const CHOICES = {
  play: "Play from here",
  head: "White behind the head string",
  rerackOwn: "Rack again, I break",
  rerackBack: "Rack again, they break",
  spot: "Spot the 8 and play on",
  spotHead: "Spot the 8, white in hand",
};
export const kindName = { solid: "Solids", stripe: "Stripes" };
export { HW, HL, R };
