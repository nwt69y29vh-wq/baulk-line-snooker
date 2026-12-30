/** 8-ball referee tests: each case sets up a table and judges one stroke. */
import assert from "node:assert/strict";
globalThis.baulkGame = "pool";
const { Sim } = await import("../js/physics/engine.js");
const { rackFrame } = await import("../js/physics/rack.js");
const { TABLE, BALL, SPOTS, strokeSpeed, isSolid, isStripe } = await import("../js/config.js");
const { Rack, PHASE8, HAND, readShot8 } = await import("../js/rules8.js");
const { POCKETS } = await import("../js/physics/geometry.js");

let n = 0;
const test = (name, fn) => {
  fn();
  n++;
  console.log("ok  " + name);
};
/** A table with these balls left, and who has what. */
const setup = ({ left = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15], phase = PHASE8.GROUPS, groups = ["solid", "stripe"], player = 0 } = {}) => {
  const sim = new Sim();
  rackFrame(sim.balls, () => 0.5);
  for (let id = 1; id < 16; id++) if (!left.includes(id)) sim.balls[id].state = 4;
  const f = new Rack(sim.balls, player);
  f.phase = phase;
  f.groups = phase === PHASE8.GROUPS ? groups : [null, null];
  f.inHand = false;
  return { f, b: sim.balls };
};
const play = (f, shot, call = null) => {
  f.call = call;
  f.beginStroke();
  const s = { potted: [], off: [], first: [], rails: 0, rail: false, cueRails: 0, ...shot };
  for (const { id } of s.potted) f.balls[id].state = 4;
  for (const id of s.off) f.balls[id].state = 5;
  return f.judge(s);
};
const pot = (id, pocket = 0) => ({ id, pocket });

test("rack: first ball on the foot spot, 8 in the middle, a solid and a stripe in the back corners", () => {
  for (let seed = 1; seed < 40; seed++) {
    let s = seed;
    const sim = new Sim();
    rackFrame(sim.balls, () => (s = (s * 16807) % 2147483647) / 2147483647);
    const b = sim.balls;
    const row = (k) => SPOTS.foot.x + k * BALL.R * Math.sqrt(3);
    const at = (x, y) => b.findIndex((q, i) => i && Math.hypot(q.x - x, q.y - y) < 0.002);
    assert.ok(at(row(0), 0) > 0);
    assert.equal(at(row(2), 0), 8);
    const [l, r] = [at(row(4), 4 * BALL.R), at(row(4), -4 * BALL.R)];
    assert.ok((isSolid(l) && isStripe(r)) || (isStripe(l) && isSolid(r)));
    assert.equal(b.filter((q) => q.onTable).length, 16);
  }
});
test("nine-foot table", () => assert.deepEqual([TABLE.HL * 2, TABLE.HW * 2, BALL.R * 2], [2.54, 1.27, 0.05715]));

/* ---- the break */
test("break: a ball down is legal, the breaker goes on and the table stays open", () => {
  const { f } = setup({ phase: PHASE8.BREAK });
  const r = play(f, { first: [1], potted: [pot(3)], rails: 2, rail: true });
  assert.ok(!r.foul && r.continues && f.player === 0);
  assert.deepEqual([f.phase, f.groups, f.inHand], [PHASE8.OPEN, [null, null], false]);
});
test("break: four balls to a cushion is legal, the turn passes", () => {
  const { f } = setup({ phase: PHASE8.BREAK });
  const r = play(f, { first: [1], rails: 4, rail: true });
  assert.ok(!r.foul && !r.choices && f.player === 1);
});
test("break: three balls to a cushion is not legal: take it, or rack again", () => {
  const { f } = setup({ phase: PHASE8.BREAK });
  const r = play(f, { first: [1], rails: 3, rail: true });
  assert.ok(!r.foul);
  assert.deepEqual([f.player, r.choices], [1, ["play", "rerackOwn", "rerackBack"]]);
  assert.equal(f.resolveFoul("rerackBack"), 0);
  assert.equal(f.resolveFoul("rerackOwn"), 1);
  assert.equal(f.resolveFoul("play"), null);
});
test("break: scratch gives the white behind the head string", () => {
  const { f } = setup({ phase: PHASE8.BREAK });
  const r = play(f, { first: [1], potted: [pot(0), pot(5)], rails: 6, rail: true });
  assert.ok(r.foul && !r.choices);
  assert.deepEqual([f.player, f.inHand, f.phase], [1, HAND.HEAD, PHASE8.OPEN]);
});
test("break: the 8 down wins nothing; the breaker has it spotted or breaks again", () => {
  const { f, b } = setup({ phase: PHASE8.BREAK });
  const r = play(f, { first: [1], potted: [pot(8)], rails: 5, rail: true });
  assert.ok(!r.frameOver && !r.foul && f.player === 0);
  assert.deepEqual(r.choices, ["spot", "rerackOwn"]);
  b[1].state = 4;
  b[2].state = b[3].state = 4;
  f.resolveFoul("spot");
  assert.ok(b[8].onTable && b[8].y === 0 && b[8].x >= SPOTS.foot.x);
});
test("break: the 8 and the white both down: the other player chooses", () => {
  const { f } = setup({ phase: PHASE8.BREAK });
  const r = play(f, { first: [1], potted: [pot(8), pot(0)], rails: 5, rail: true });
  assert.deepEqual([r.foul, f.player, r.choices], [true, 1, ["spotHead", "rerackOwn"]]);
  f.resolveFoul("spotHead");
  assert.equal(f.inHand, HAND.HEAD);
});
test("break: a ball off the table is a foul; it stays off", () => {
  const { f, b } = setup({ phase: PHASE8.BREAK });
  const r = play(f, { first: [1], off: [4], rails: 6, rail: true });
  assert.deepEqual([r.foul, f.player, r.choices, b[4].onTable], [true, 1, ["play", "head"], false]);
});

/* ---- open table */
test("open table: groups come with a called ball, not before", () => {
  const { f } = setup({ phase: PHASE8.OPEN });
  const r = play(f, { first: [11], potted: [pot(11, 2)], rail: true }, { ball: 11, pocket: 2 });
  assert.ok(r.called && r.continues);
  assert.deepEqual([f.phase, f.groups, f.player], [PHASE8.GROUPS, ["stripe", "solid"], 0]);
});
test("open table: a ball that was not called stays down, decides nothing and ends the turn", () => {
  const { f, b } = setup({ phase: PHASE8.OPEN });
  const r = play(f, { first: [11], potted: [pot(3, 2)], rail: true }, { ball: 11, pocket: 2 });
  assert.ok(!r.foul && !r.called);
  assert.deepEqual([f.phase, f.groups, f.player, b[3].onTable, f.inHand], [PHASE8.OPEN, [null, null], 1, false, false]);
});
test("open table: called ball in another pocket does not count", () => {
  const { f } = setup({ phase: PHASE8.OPEN });
  play(f, { first: [11], potted: [pot(11, 3)], rail: true }, { ball: 11, pocket: 2 });
  assert.deepEqual([f.phase, f.player], [PHASE8.OPEN, 1]);
});
test("open table: any ball may be hit first, but not the 8", () => {
  let { f } = setup({ phase: PHASE8.OPEN });
  assert.ok(!play(f, { first: [3], potted: [pot(11, 2)], rail: true }, { ball: 11, pocket: 2 }).foul);
  assert.equal(f.groups[0], "stripe");
  ({ f } = setup({ phase: PHASE8.OPEN }));
  assert.ok(play(f, { first: [8], rail: true }).foul);
  assert.equal(f.inHand, HAND.ANY);
});

/* ---- fouls */
test("groups: the other kind first is a foul, with the white anywhere", () => {
  const { f } = setup();
  const r = play(f, { first: [9], rail: true });
  assert.deepEqual([r.foul, f.player, f.inHand], [true, 1, HAND.ANY]);
});
test("groups: the 8 first is a foul until the group is gone", () => {
  let { f } = setup();
  assert.ok(play(f, { first: [8], rail: true }).foul);
  ({ f } = setup({ left: [8, 9, 10] }));
  assert.ok(!play(f, { first: [8], rail: true }).foul);
});
test("no ball hit, and nothing to a cushion, are fouls", () => {
  let { f } = setup();
  assert.ok(play(f, { rail: true }).reasons.includes("No ball hit"));
  ({ f } = setup());
  assert.ok(play(f, { first: [2] }).reasons.includes("Nothing reached a cushion"));
  ({ f } = setup());
  assert.ok(!play(f, { first: [2], potted: [pot(2, 1)] }, { ball: 2, pocket: 1 }).foul);
});
test("scratch: the ball that went down stays down, the turn is lost", () => {
  const { f, b } = setup();
  const r = play(f, { first: [2], potted: [pot(2, 1), pot(0, 4)], rail: true }, { ball: 2, pocket: 1 });
  assert.deepEqual([r.foul, r.called, f.player, f.inHand, b[2].onTable], [true, false, 1, HAND.ANY, false]);
});
test("two balls hit at once is fine if one of them was right", () => {
  const { f } = setup();
  assert.ok(!play(f, { first: [9, 2], rail: true }).foul);
});
test("white behind the head string: a ball there may not be hit straight away", () => {
  const { f, b } = setup({ phase: PHASE8.OPEN });
  b[2].place(-0.9, 0.3);
  f.inHand = HAND.HEAD;
  assert.ok(play(f, { first: [2], rail: true }).reasons.includes("Ball behind the head string"));
  f.player = 0;
  f.inHand = HAND.HEAD;
  assert.ok(!play(f, { first: [2], rail: true, cueRails: 1 }).foul);
});
test("a safety ends the turn even if the ball goes in", () => {
  const { f } = setup();
  const r = play(f, { first: [2], potted: [pot(2, 1)] }, { safe: true });
  assert.deepEqual([r.foul, f.player, f.inHand], [false, 1, false]);
});
test("out of time is a foul; before the break the other player breaks", () => {
  let { f } = setup();
  assert.ok(f.timeout().foul);
  assert.deepEqual([f.player, f.inHand], [1, HAND.ANY]);
  ({ f } = setup({ phase: PHASE8.BREAK }));
  f.timeout();
  assert.deepEqual([f.player, f.inHand, f.phase], [1, HAND.HEAD, PHASE8.BREAK]);
});

/* ---- the 8 */
const last = (shot, call, left = [8, 9, 10]) => {
  const { f } = setup({ left });
  play(f, shot, call);
  return f;
};
test("the 8 in the pocket named wins", () => {
  const f = last({ first: [8], potted: [pot(8, 3)] }, { ball: 8, pocket: 3 });
  assert.deepEqual([f.over, f.winner], [true, 0]);
});
test("the 8 in another pocket, or not named, loses", () => {
  assert.equal(last({ first: [8], potted: [pot(8, 3)] }, { ball: 8, pocket: 2 }).winner, 1);
  assert.equal(last({ first: [8], potted: [pot(8, 3)] }, null).winner, 1);
});
test("the 8 with a foul loses", () => assert.equal(last({ first: [8], potted: [pot(8, 3), pot(0, 1)] }, { ball: 8, pocket: 3 }).winner, 1));
test("the 8 too early loses, also together with the last of the group", () => {
  assert.equal(last({ first: [2], potted: [pot(8, 3)], rail: true }, { ball: 2, pocket: 3 }, [2, 8, 9]).winner, 1);
  assert.equal(last({ first: [2], potted: [pot(2, 1), pot(8, 3)] }, { ball: 2, pocket: 1 }, [2, 8, 9]).winner, 1);
});
test("the 8 off the table loses", () => assert.equal(last({ first: [8], off: [8] }, { ball: 8, pocket: 3 }).winner, 1));
test("missing the 8 legally only ends the turn", () => {
  const f = last({ first: [8], rail: true }, { ball: 8, pocket: 3 });
  assert.deepEqual([f.over, f.player, f.inHand], [false, 1, false]);
});
test("a foul on the 8 without it going down gives ball in hand, not the rack", () => {
  const f = last({ first: [8], potted: [pot(0, 1)] }, { ball: 8, pocket: 3 });
  assert.deepEqual([f.over, f.player, f.inHand], [false, 1, HAND.ANY]);
});

/* ---- facts from the physics */
test("a real break, read from the physics", () => {
  let good = 0;
  for (let k = 0; k < 8; k++) {
    let s = 100 + k;
    const sim = new Sim();
    rackFrame(sim.balls, () => (s = (s * 16807) % 2147483647) / 2147483647);
    const f = new Rack(sim.balls, 0);
    sim.balls[0].place(TABLE.baulkX - 0.05, 0.12 + k * 0.01);
    f.beginStroke();
    const c = sim.balls[0];
    sim.strike(Math.atan2(-c.y, SPOTS.foot.x - c.x), strokeSpeed(1), 0, 0, 0);
    sim.run();
    const shot = readShot8(sim.events, f.before.frozen);
    assert.ok(shot.first.length && shot.rails >= 4, `rails ${shot.rails}`);
    const r = f.judge(shot);
    good += !r.foul;
  }
  assert.ok(good >= 5, `clean breaks ${good} of 8`);
});
test("frozen to a cushion: pushing it along does not count, coming back does", () => {
  const sim = new Sim();
  sim.balls.forEach((b) => (b.state = 4));
  sim.balls[0].place(0.2, 0.3);
  sim.balls[1].place(0.2, TABLE.HW - BALL.R);
  const f = new Rack(sim.balls, 0);
  f.phase = PHASE8.OPEN;
  f.beginStroke();
  assert.deepEqual(f.before.frozen, [1]);
  sim.strike(Math.PI / 2, 0.35, 0, 0, 0);
  sim.run();
  assert.ok(sim.events.some((e) => e.type === "ball"));
  const soft = readShot8(sim.events.filter((e) => e.a !== 0 || e.type !== "cushion"), f.before.frozen);
  assert.equal(soft.rail, false);
});
test("save and load", () => {
  const { f, b } = setup({ left: [1, 8, 9] });
  play(f, { first: [1], potted: [pot(1, 0)] }, { ball: 1, pocket: 0 });
  const g = new Rack(b, 1).load(JSON.parse(JSON.stringify(f.save())));
  assert.deepEqual(g.save(), f.save());
  assert.ok(g.onEight(0));
  assert.deepEqual(g.ballsOn(), [8]);
});
test("six pockets, named", () => assert.equal(new Set(POCKETS.map((p) => p.name)).size, 6));

console.log(`\n${n} 8-ball rules tests passed`);
