/** Checks scoring, results and umpiring. */
import assert from "node:assert/strict";
import { LEVELS, OUTFIELDS, PITCHES, WEATHERS } from "../js/config.js";
import { seeded } from "../js/core/vec.js";
import { DOWNSWING, legBefore, play } from "../js/game/batting.js";
import { BOWLERS, KINDS, LENGTHS, LINES, deliver } from "../js/game/bowling.js";
import { FIELDS, SPOTS, setField } from "../js/game/fielding.js";
import { Match, TOUR, par, surprise } from "../js/game/match.js";
import { SHOTS, choose } from "../js/game/shots.js";
import { TEAMS } from "../js/game/teams.js";
import { ballAt, rule } from "../js/game/umpire.js";
import { environment, trace } from "../js/physics/ball.js";

let n = 0;
const test = (name, fn) => { try { fn(); n++; console.log("ok  " + name); } catch (e) { process.exitCode = 1; console.log("BAD " + name + ": " + e.message); } };
const env = environment({ pitch: PITCHES.hard, weather: { ...WEATHERS.clear, wind: 0 }, outfield: OUTFIELDS.normal });
const ground = { square: 67, straight: 74 };
const ball = (o) => ({ runs: 0, out: null, extra: null, boundary: 0, ...o });
const base = { team: "ind", opponent: "aus", difficulty: "medium", pitch: "hard", outfield: "normal", overs: 1, wickets: 2, target: "none" };

test("an over is six legal balls; a wide is a run and does not count", () => {
  const m = new Match("custom", base);
  m.record(ball({ extra: "wide", runs: 1 }));
  assert.equal(m.now.legal, 0);
  assert.equal(m.now.runs, 1);
  let r;
  for (let i = 0; i < 6; i++) r = m.record(ball({ runs: 1 }));
  assert.ok(r.over && r.match);
  assert.equal(m.now.runs, 7);
});
test("a chase ends the moment the target is reached", () => {
  const m = new Match("custom", { ...base, target: 10 });
  m.record(ball({ runs: 4, boundary: 4 }));
  const r = m.record(ball({ runs: 6, boundary: 6 }));
  assert.ok(r.match && m.verdict().won);
  assert.match(m.verdict().line, /2 wickets and 4 balls/);
});
test("one short is a tie, two short a defeat", () => {
  for (const [runs, title] of [[9, "Match tied"], [8, "Australia win"]]) {
    const m = new Match("custom", { ...base, target: 10 });
    m.record(ball({ runs }));
    for (let i = 0; i < 5; i++) m.record(ball({}));
    assert.equal(m.verdict().title, title);
  }
});
test("last wicket ends the innings; in a duel the second side then chases", () => {
  const m = new Match("duel", base);
  m.record(ball({ runs: 5 }));
  m.record(ball({ out: { how: "bowled" } }));
  const r = m.record(ball({ out: { how: "lbw" } }));
  assert.ok(r.innings && !r.match);
  assert.equal(m.target, 6);
  m.nextInnings();
  assert.equal(m.batting, "aus");
  assert.ok(m.record(ball({ runs: 6 })).match);
  assert.equal(m.verdict().title, "Player 2 wins");
});
test("until out never runs out of overs; practice never ends", () => {
  const s = new Match("survival", base);
  for (let i = 0; i < 100; i++) assert.ok(!s.record(ball({ runs: 1 })).match);
  assert.ok(s.record(ball({ out: { how: "caught" } })).match);
  const p = new Match("practice", base);
  for (let i = 0; i < 30; i++) assert.ok(!p.record(ball({ out: { how: "caught" } })).innings);
});
test("survival gets harder", () => {
  const s = new Match("survival", base);
  const a = s.levelNow.clock;
  for (let i = 0; i < 40; i++) s.record(ball({}));
  assert.ok(s.levelNow.clock > a);
});
test("every shot in the book can be brought out by some swipe", () => {
  const got = new Set();
  for (let az = -180; az < 180; az += 6) for (const power of [0.08, 0.45, 0.95]) for (const len of [-1, 1, 3, 5, 7, 9, 11.5]) for (const off of [-0.4, -0.1, 0.1, 0.3, 0.6]) for (const spin of [true, false]) {
    const h = (z) => (len < 0 ? 0.6 : Math.max(0.1, len * 0.13 - z * 0.05 + (spin ? 0 : 0.05)));
    got.add(choose({ az, power, up: power > 0.78, len, off: () => off, height: h, spin }).shot.id);
  }
  assert.deepEqual(SHOTS.map((s) => s.id).filter((id) => !got.has(id)), []);
});
test("a well-timed shot goes where the finger pointed", () => {
  const luck = seeded(3);
  let good = 0;
  for (let i = 0; i < 60; i++) {
    const d = deliver({ bowler: BOWLERS.medium, level: LEVELS.easy, pitchKey: "hard", env, plan: null }, 300 + i);
    const tc = d.track.when(8.1);
    if (Math.abs(d.track.at(tc)[0]) > 0.4) { good++; continue; }
    const s = play({ delivery: d, now: tc - DOWNSWING, az: 20, power: 0.6, side: 1, env, level: LEVELS.easy, luck });
    if (!s.contact) continue;
    const v = s.after.v;
    if (Math.abs((Math.atan2(v[0], -v[2]) * 180) / Math.PI - s.az) < 12) good++;
  }
  assert.ok(good > 50, `${good} of 60`);
});
test("far too early or too late misses or mishits", () => {
  const luck = seeded(4);
  let clean = 0;
  for (let i = 0; i < 40; i++) {
    const d = deliver({ bowler: BOWLERS.medium, level: LEVELS.medium, pitchKey: "hard", env }, 900 + i);
    const tc = d.track.when(8.1);
    const s = play({ delivery: d, now: tc - DOWNSWING + (i % 2 ? 0.14 : -0.2), az: 20, power: 0.6, side: 1, env, level: LEVELS.medium, luck });
    if (s.contact?.grade === "middle") clean++;
  }
  assert.ok(clean <= 3, `${clean} clean`);
});
test("left- and right-handers are mirror images", () => {
  const men = (side) => setField(FIELDS.pace.balanced, { side, ground, bowler: BOWLERS.fast, keeperBack: 14 });
  const [r, l] = [men(1), men(-1)];
  r.forEach((m, i) => m.bowler || assert.ok(Math.abs(m.x + l[i].x) < 1e-9 && Math.abs(m.z - l[i].z) < 1e-9, m.name));
});
test("every field has nine men, all in known places, none on the pitch", () => {
  for (const k of ["pace", "spin"]) for (const names of Object.values(FIELDS[k])) {
    assert.equal(new Set(names).size, 9);
    names.forEach((x) => assert.ok(SPOTS[x], x));
    for (const m of setField(names, { side: 1, ground, bowler: BOWLERS[k === "spin" ? "offspin" : "fast"], keeperBack: k === "spin" ? 1.4 : 14 })) if (!m.bowler && !m.keeper) assert.ok(Math.abs(m.x) > 1.53 || Math.abs(m.z) > 11.6 || m.name.startsWith("s"), m.name);
  }
});
test("a straight ball that beats everything is bowled; on the pads it is lbw", () => {
  const d = deliver({ bowler: BOWLERS.fast, level: { ...LEVELS.hard, aim: 0, bad: 0, move: 0 }, pitchKey: "hard", env: { ...env, pitch: { ...env.pitch, uneven: 0, seam: 0 } }, plan: { length: "full", line: "middle", kind: "straight", kmh: 135, bowler: BOWLERS.fast } }, 2);
  const men = setField(FIELDS.pace.balanced, { side: 1, ground, bowler: BOWLERS.fast, keeperBack: 14 });
  const q = { delivery: d, stroke: null, side: 1, env, ground, level: LEVELS.medium, luck: seeded(1), men, running: "safe" };
  assert.equal(rule({ ...q, legs: null }).out.how, "bowled");
  const legs = () => [[[0, 0, 8.7], [0, 0.6, 8.7], 0.1]];
  assert.equal(rule({ ...q, legs }).out.how, "lbw");
});
test("not lbw when it pitches outside leg", () => {
  const e = { ...env };
  const t = trace({ p: [-0.6, 2, -8.6], v: [0.9, -4, 36], w: [0, 0, 0] }, e, { time: 0.8 });
  const r = legBefore({ p: [0, 0.4, 8.6] }, { pitched: { x: -0.4 }, full: false }, t, 1, true);
  assert.equal(r.out, false);
  assert.equal(r.pitched, "Outside leg");
});
test("whatever is chosen in the menus, a ball can be bowled, hit and followed", () => {
  const luck = seeded(8);
  let i = 0;
  for (const pitch of Object.keys(PITCHES)) for (const weather of Object.keys(WEATHERS)) for (const outfield of Object.keys(OUTFIELDS)) {
    const e = environment({ pitch: PITCHES[pitch], weather: WEATHERS[weather], outfield: OUTFIELDS[outfield] });
    const bowler = luck.pick(Object.values(BOWLERS));
    const level = luck.pick(Object.values(LEVELS));
    const side = i % 2 ? 1 : -1;
    const d = deliver({ bowler, level, pitchKey: pitch, env: e, left: side < 0, ask: { length: luck.pick(Object.keys(LENGTHS)), line: luck.pick(Object.keys(LINES)), kind: luck.pick(Object.keys(KINDS)) } }, 50 + i++);
    const men = setField(luck.pick(Object.values(FIELDS[bowler.kind])), { side, ground, bowler, keeperBack: bowler.spin ? 1.4 : 14 });
    const tc = d.track.when(8.2) ?? 0.6;
    const stroke = play({ delivery: d, now: tc - DOWNSWING, az: luck.range(-170, 170), power: luck(), side, env: e, level, luck });
    const b = rule({ delivery: d, stroke, side, env: e, ground, level, luck, men, running: "brave", legs: null });
    assert.ok([0, 1, 2, 3, 4, 6].includes(b.runs), String(b.runs));
    assert.ok(b.end > b.t && b.end < 40, `ends at ${b.end}`);
    for (let t = 0; t < b.end; t += 0.1) assert.ok(ballAt(b, t).every(Number.isFinite));
  }
});
test("tour, targets and random games use things that exist", () => {
  for (const s of TOUR) assert.ok(TEAMS[s.host] && PITCHES[s.pitch] && WEATHERS[s.weather] && LEVELS[s.level] && s.target > 0);
  const luck = seeded(1);
  for (let i = 0; i < 50; i++) {
    const o = { ...surprise(luck), difficulty: "medium" };
    assert.notEqual(o.team, o.opponent);
    const p = par(o, luck);
    assert.ok(p >= 8 && p <= 30, String(p));
  }
});
console.log(`${n} checks passed`);
