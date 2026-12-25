/** Referee tests: each case sets up a table and judges one stroke. */
import assert from "node:assert/strict";
import { Sim } from "../js/physics/engine.js";
import { TABLE, SPOTS, YELLOW, GREEN, BROWN, BLUE, PINK, BLACK, COLOURS, BALL, spotOf } from "../js/config.js";
import { rackFrame, respot, occupied } from "../js/physics/rack.js";
import { Frame, PHASE, isSnookered } from "../js/rules.js";

const D = 2 * BALL.R;
const setup = ({ reds = 15, phase, player = 0, scores, options } = {}) => {
  const sim = new Sim();
  rackFrame(sim.balls, () => 0.5);
  for (let i = reds + 1; i <= 15; i++) sim.balls[i].state = 4;
  const f = new Frame(sim.balls, player, options);
  f.inHand = false;
  if (phase) f.phase = phase;
  if (scores) f.scores = scores;
  return { f, b: sim.balls };
};
const gone = (b, ...ids) => ids.forEach((id) => (b[id].state = 4));
const play = (f, shot) => {
  f.beginStroke();
  for (const id of [...(shot.potted ?? []), ...(shot.off ?? [])]) f.balls[id].state = 4;
  return f.judge({ firstHits: [], potted: [], off: [], jumped: false, touchingOn: false, pushed: null, ...shot });
};
let n = 0;
const test = (name, fn) => {
  fn();
  n++;
  console.log("ok  " + name);
};

test("red then colour then red, colour re-spotted", () => {
  const { f, b } = setup();
  let r = play(f, { firstHits: [1], potted: [1] });
  assert.equal(r.points, 1);
  assert.equal(f.phase, PHASE.COLOUR);
  assert.equal(f.player, 0);
  f.nominate(BLACK);
  r = play(f, { firstHits: [BLACK], potted: [BLACK] });
  assert.equal(r.points, 7);
  assert.deepEqual([b[BLACK].x, b[BLACK].y], [SPOTS.black.x, 0]);
  assert.equal(f.phase, PHASE.RED);
  assert.equal(f.breakScore, 8);
  assert.deepEqual(f.scores, [8, 0]);
});

test("two reds in one stroke score two", () => {
  const { f } = setup();
  assert.equal(play(f, { firstHits: [1], potted: [1, 2] }).points, 2);
});

test("a miss ends the turn, reds are on for the opponent", () => {
  const { f } = setup();
  play(f, { firstHits: [1], potted: [1] });
  f.nominate(PINK);
  const r = play(f, { firstHits: [PINK] });
  assert.ok(!r.foul);
  assert.equal(f.player, 1);
  assert.equal(f.phase, PHASE.RED);
});

test("penalties: 4 minimum, higher of ball on and ball fouled", () => {
  const cases = [
    [{}, 4, "missed everything"],
    [{ firstHits: [YELLOW] }, 4, "yellow first"],
    [{ firstHits: [BLUE] }, 5, "blue first"],
    [{ firstHits: [BLACK] }, 7, "black first"],
    [{ firstHits: [1], potted: [0] }, 4, "in-off"],
    [{ firstHits: [1], potted: [PINK] }, 6, "pink in the pocket"],
    [{ firstHits: [1], off: [BLACK] }, 7, "black off the table"],
    [{ firstHits: [BLUE], potted: [0, PINK] }, 6, "only the highest counts"],
    [{ firstHits: [1], jumped: true }, 4, "jump shot"],
  ];
  for (const [shot, value, name] of cases) {
    const { f } = setup();
    const r = play(f, shot);
    assert.ok(r.foul, name);
    assert.equal(r.penalty, value, name);
    assert.deepEqual(f.scores, [0, value], name);
    assert.equal(f.player, 1, name);
  }
});

test("fouls on a nominated colour use its value", () => {
  const { f } = setup({ phase: PHASE.COLOUR });
  f.nominate(BLACK);
  assert.equal(play(f, { firstHits: [YELLOW] }).penalty, 7);
  const g = setup({ phase: PHASE.COLOUR }).f;
  g.nominate(YELLOW);
  assert.equal(play(g, { firstHits: [3] }).penalty, 4);
});

test("points potted in a foul stroke do not count, reds stay down", () => {
  const { f } = setup();
  const r = play(f, { firstHits: [1], potted: [1, 0] });
  assert.equal(r.penalty, 4);
  assert.deepEqual(f.scores, [0, 4]);
  assert.equal(f.redsLeft, 14);
  assert.ok(f.inHand);
});

test("last red's colour is re-spotted, then colours go in order and stay down", () => {
  const { f, b } = setup({ reds: 1 });
  play(f, { firstHits: [1], potted: [1] });
  f.nominate(YELLOW);
  play(f, { firstHits: [YELLOW], potted: [YELLOW] });
  assert.ok(b[YELLOW].onTable);
  assert.equal(f.phase, PHASE.ORDER);
  assert.equal(f.remaining, 27);
  let total = f.scores[0];
  for (const id of COLOURS) {
    const r = play(f, { firstHits: [id], potted: [id] });
    total += id - 14;
    assert.equal(r.points, id - 14);
    assert.equal(r.frameOver, id === BLACK);
    assert.ok(!b[id].onTable);
  }
  assert.deepEqual(f.scores, [total, 0]);
  assert.equal(f.winner, 0);
});

test("a maximum break is 147", () => {
  const { f } = setup();
  for (let i = 1; i <= 15; i++) {
    play(f, { firstHits: [i], potted: [i] });
    f.nominate(BLACK);
    play(f, { firstHits: [BLACK], potted: [BLACK] });
  }
  for (const id of COLOURS) play(f, { firstHits: [id], potted: [id] });
  assert.equal(f.scores[0], 147);
  assert.equal(f.highBreak[0], 147);
});

test("colour in order potted with a foul comes back", () => {
  const { f, b } = setup({ reds: 0, phase: PHASE.ORDER });
  const r = play(f, { firstHits: [YELLOW], potted: [YELLOW, 0] });
  assert.ok(r.foul);
  assert.ok(b[YELLOW].onTable);
  assert.equal(f.nextColour, YELLOW);
});

test("level scores after the black: re-spotted black, ball in hand", () => {
  const { f, b } = setup({ reds: 0, phase: PHASE.ORDER, scores: [50, 57] });
  gone(b, YELLOW, GREEN, BROWN, BLUE, PINK);
  const r = play(f, { firstHits: [BLACK], potted: [BLACK] });
  assert.ok(r.respotBlack && !f.over && f.inHand && b[BLACK].onTable);
  f.player = 0;
  const e = play(f, { firstHits: [] });
  assert.ok(e.frameOver);
  assert.equal(f.winner, 1);
});

test("a foul on the final black ends the frame", () => {
  const { f, b } = setup({ reds: 0, phase: PHASE.ORDER, scores: [60, 50] });
  gone(b, YELLOW, GREEN, BROWN, BLUE, PINK);
  const r = play(f, { firstHits: [BLACK], potted: [0] });
  assert.ok(r.frameOver);
  assert.deepEqual(f.scores, [60, 57]);
  assert.equal(f.winner, 0);
});

/* A table where the cue ball is hidden from the only red by the green. */
const hidden = (over = {}) => {
  const s = setup({ reds: 1, ...over });
  const { b } = s;
  b[0].place(0, -0.5);
  b[1].place(0, 0.6);
  b[GREEN].place(0, -0.3);
  b[BLUE].place(0.8, 0.5);
  return s;
};

test("snooker detection: both edges must be reachable", () => {
  const { b } = hidden();
  assert.ok(isSnookered(b, [1], false));
  b[GREEN].place(D * 1.2, -0.3);
  assert.ok(!isSnookered(b, [1], false), "clear of the path");
  b[GREEN].place(D * 0.9, -0.3);
  assert.ok(isSnookered(b, [1], false), "one edge covered is a snooker");
});

test("another ball on does not count as an obstruction", () => {
  const { b } = setup({ reds: 2 });
  b[0].place(0, -0.5);
  b[1].place(0, 0.6);
  b[2].place(0, -0.2);
  b[BLUE].place(0.8, 0.5);
  assert.ok(!isSnookered(b, [1, 2], false));
});

test("free ball after a foul: counts as a red and is re-spotted", () => {
  const { f, b } = hidden();
  const r = play(f, { firstHits: [GREEN] });
  assert.ok(r.foul && r.freeBall && f.freeBall);
  f.resolveFoul("play");
  f.nominate(GREEN);
  assert.ok(f.usingFreeBall);
  assert.equal(f.valueOn, 1);
  const p = play(f, { firstHits: [GREEN], potted: [GREEN] });
  assert.equal(p.points, 1);
  assert.ok(b[GREEN].onTable);
  assert.equal(f.phase, PHASE.COLOUR);
  assert.equal(f.redsLeft, 1);
});

test("free ball with colours in order scores the ball on, which stays on", () => {
  const { f, b } = setup({ reds: 0, phase: PHASE.ORDER });
  b[0].place(0, -0.5);
  b[YELLOW].place(0, 0.6);
  b[PINK].place(0, -0.3);
  b[BLUE].place(0.8, 0.5);
  play(f, { firstHits: [PINK] });
  assert.ok(f.freeBall);
  f.nominate(PINK);
  const p = play(f, { firstHits: [PINK], potted: [PINK] });
  assert.equal(p.points, 2);
  assert.ok(b[PINK].onTable);
  assert.equal(f.nextColour, YELLOW);
});

test("laying a snooker behind the free ball is a foul", () => {
  const { f, b } = hidden();
  play(f, { firstHits: [BLACK] });
  f.nominate(GREEN);
  const r = play(f, { firstHits: [GREEN] }); // nothing has moved: still hidden by it
  assert.ok(r.foul, "foul");
  assert.match(r.reasons.join(), /free ball/);
  assert.ok(b[GREEN].onTable);
});

test("foul and a miss: replacement restores the table, keeps the penalty", () => {
  const { f, b } = setup();
  const x = b[0].x;
  const r = play(f, { firstHits: [] });
  assert.ok(r.miss);
  assert.deepEqual(r.choices, ["play", "again", "replace"]);
  b[0].place(0.5, 0.5);
  f.resolveFoul("replace");
  assert.equal(b[0].x, x);
  assert.equal(f.player, 0);
  assert.deepEqual(f.scores, [0, 4]);
});

test("three misses with a full ball on view lose the frame", () => {
  const { f, b } = setup({ reds: 1 });
  b[0].place(0, -0.5);
  b[1].place(0.4, 0.5);
  play(f, {});
  f.resolveFoul("replace");
  const second = play(f, {});
  assert.match(second.warning, /Third miss/);
  f.resolveFoul("replace");
  const third = play(f, {});
  assert.ok(third.frameOver);
  assert.equal(f.winner, 1);
});

test("no miss is called when a player needs snookers", () => {
  const { f } = setup({ reds: 0, phase: PHASE.ORDER, scores: [10, 60] });
  const r = play(f, { firstHits: [] });
  assert.ok(r.foul && !r.miss);
});

test("play again hands the table back without a free ball", () => {
  const { f } = hidden();
  play(f, { firstHits: [GREEN] });
  f.resolveFoul("again");
  assert.equal(f.player, 0);
  assert.ok(!f.freeBall);
});

test("touching ball: playing away is legal, playing into it is a foul", () => {
  const a = setup().f;
  assert.ok(!play(a, { firstHits: [], touchingOn: true }).foul);
  const c = setup().f;
  assert.ok(play(c, { firstHits: [1], pushed: 1 }).foul);
});

test("re-spotting: own spot, highest free spot, then toward the top cushion", () => {
  const { b } = setup();
  b[1].place(SPOTS.blue.x, SPOTS.blue.y);
  gone(b, BLUE, BLACK);
  respot(b, [BLUE]);
  assert.equal(b[BLUE].x, SPOTS.black.x, "blue takes the black spot when it is highest free");
  const t = setup().b;
  COLOURS.forEach((id, i) => {
    const s = spotOf(id);
    t[id].state = 4;
    t[i + 1].place(s.x, s.y);
  });
  for (let i = 7; i <= 15; i++) t[i].state = 4;
  respot(t, [BLUE]);
  assert.ok(t[BLUE].x > D && t[BLUE].x < D + 0.002 && t[BLUE].y === 0, "just above its spot");
  t[7].place(SPOTS.black.x + D + 0.001, 0);
  t[8].place(TABLE.HL - 0.03, 0);
  t[9].place(SPOTS.black.x + 3 * D, 0);
  t[10].place(SPOTS.black.x + 2 * D + 0.002, 0);
  respot(t, [BLACK]);
  assert.ok(!occupied(t, t[BLACK].x, 0, BLACK));
});

console.log(`${n} rules tests passed`);
