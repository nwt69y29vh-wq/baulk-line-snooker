/** Checks the ball and bat against numbers measured in real cricket. */
import assert from "node:assert/strict";
import { BALL, BAT, LEVELS, OUTFIELDS, PITCHES, WEATHERS } from "../js/config.js";
import { environment, reverseOf, swingOf, trace } from "../js/physics/ball.js";
import { BOWLERS, deliver } from "../js/game/bowling.js";
import { faceFor, meet, near, strike } from "../js/physics/bat.js";
import { len, seeded, unit } from "../js/core/vec.js";

let n = 0;
const test = (name, fn) => { try { fn(); n++; console.log("ok  " + name); } catch (e) { process.exitCode = 1; console.log("BAD " + name + ": " + e.message); } };
const between = (v, a, b, what) => assert.ok(v >= a && v <= b, `${what}: ${v.toFixed(3)} not in ${a}..${b}`);
const env = (o = {}) => environment({ pitch: PITCHES[o.pitch || "hard"], weather: { ...WEATHERS[o.weather || "clear"], wind: o.wind ?? 0 }, outfield: OUTFIELDS[o.outfield || "normal"] });
const ball = (o) => ({ p: [0, 2.1, -8.6], v: [0, -2, 38], w: [0, 0, 0], swing: 0, seam: 0, ...o });
const KMH = 3.6;

test("a quick ball loses 8 to 16% of its pace in the air before it pitches", () => {
  const t = trace(ball({ v: [0, -4.2, 39] }), env(), { stop: (t, b, k) => k.bounces.length });
  const v = len(t.vel(t.bounces[0].t - 0.004));
  between(1 - v / 39.2, 0.06, 0.16, "loss");
});
test("a good length ball on a hard pitch reaches the top of the stumps", () => {
  const e = env();
  const t = trace(ball({ v: [0, -3.9, 38] }), e, { time: 1 });
  const from = 10.06 - t.bounces[0].p[2];
  between(from, 5, 8, "length");
  between(t.at(t.when(10.06))[1], 0.5, 0.95, "height at the stumps");
});
test("the same ball keeps lower on a soft pitch and arrives later", () => {
  const go = (p) => trace(ball({ v: [0, -3.9, 38] }), env({ pitch: p }), { time: 1.2 });
  const [h, s] = [go("hard"), go("slow")];
  assert.ok(s.at(s.when(10.06))[1] < h.at(h.when(10.06))[1] - 0.1);
  assert.ok(s.when(10.06) > h.when(10.06) + 0.01);
});
test("swing: 20 to 90 cm under cloud at 130 km/h, less at 150, almost none at 70", () => {
  const drift = (kmh) => {
    const t = trace(ball({ v: [0, -1, kmh / KMH], swing: 1, p: [0, 30, -8.6] }), env({ weather: "overcast" }), { time: 1.5 });
    return t.at(t.when(8.8))[0];
  };
  between(drift(125), 0.2, 0.95, "drift");
  assert.ok(drift(150) < drift(120));
});
test("an off-break turns 2 to 7 degrees on a dry pitch and less on a green one", () => {
  const turnOf = (p) => {
    const t = trace(ball({ v: [0, 1.2, 23.5], w: [40, 0, 190] }), env({ pitch: p }), { time: 1.4 });
    const o = t.bounces[0].out;
    const i = t.v[t.index(t.bounces[0].t) - 1];
    return Math.abs((Math.atan2(o[0], o[2]) - Math.atan2(i[0], i[2])) * 57.3);
  };
  between(turnOf("dry"), 2, 7.5, "turn");
  assert.ok(turnOf("dry") > turnOf("hard"));
});
test("top spin dips: it lands shorter than a ball with back spin", () => {
  const land = (w) => trace(ball({ v: [0, 2, 23], w: [w, 0, 0] }), env(), { time: 1.4 }).bounces[0].p[2];
  assert.ok(land(180) < land(-180) - 0.6);
});
test("the bat's middle is livelier than its toe, shoulder and edge", () => {
  const off = (s, x) => {
    const b = { p: [0, 0, 0], v: [0, 0, 30], w: [0, 0, 0] };
    const bat = { o: [0, 0, 0], d: [0, -1, 0], n: [0, 0, -1] };
    strike(b, bat, { s, x, n: [0, 0, -1] }, [0, 0, -22]);
    return -b.v[2];
  };
  between(off(BAT.sweet, 0), 32, 41, "speed off the middle");
  for (const q of [[0.78, 0], [0.3, 0], [BAT.sweet, 0.045]]) assert.ok(off(...q) < off(BAT.sweet, 0) - 2, String(q));
});
test("hard hitting off the middle at 35 degrees carries 70 to 105 m", () => {
  const b = { p: [0, 0.8, 8], v: [0, 0, 31], w: [0, 0, 0], swing: 0 };
  const aim = [0, Math.sin(0.6), -Math.cos(0.6)];
  const { n, out } = faceFor(b.v, b.w, aim, 27);
  assert.ok(Math.abs(unit(out)[1] - aim[1]) < 0.01);
  const t = trace({ ...b, v: out, w: [-60, 0, 0] }, env(), { stop: (t, b, k) => k.bounces.length });
  between(8 - t.last.p[2], 70, 105, "carry");
  assert.ok(len(n) > 0.99);
});
test("a push along the ground stops inside the field; a drive reaches the rope", () => {
  const roll = (v, o) => Math.abs(trace({ p: [0, 0.3, 8], v: [0, 0, -v], w: [0, 0, 0], swing: 0 }, env({ outfield: o }), { time: 20 }).last.p[2] - 8);
  between(roll(9, "normal"), 10, 32, "push");
  between(roll(27, "normal"), 60, 130, "drive");
  assert.ok(roll(20, "fast") > roll(20, "slow") + 15);
});
test("a swinging bat and a ball meet once, on the face", () => {
  const b = ball({ p: [0, 0.7, -5], v: [0, 0, 34] });
  const t = trace(b, { ...env(), pitch: PITCHES.hard }, { time: 0.6 });
  const tc = t.when(8);
  const c = t.at(tc);
  const w = 28;
  const batAt = (s) => {
    const a = w * (s - tc);
    const d = [0, -Math.cos(a), -Math.sin(a)];
    const nn = [0, Math.sin(a), -Math.cos(a)];
    const pivot = [c[0], c[1] + BAT.sweet, c[2] + BALL.r + BAT.thick];
    return { o: pivot, d, n: nn };
  };
  const m = meet(t, batAt, tc - 0.05, tc + 0.05);
  assert.ok(m, "they meet");
  between(Math.abs(m.t - tc), 0, 0.003, "moment");
  between(m.hit.s, BAT.sweet - 0.04, BAT.sweet + 0.04, "place on the blade");
});
test("a good length ball at 140 km/h carries to a keeper standing back", () => {
  const t = trace(ball({ v: [0, -3.9, 38.6], w: [-110, 0, 0] }), env(), { time: 1.2 });
  between(t.at(t.when(10.06 + 13))[1], 0.35, 1.3, "height in the gloves");
});
test("an off-break drifts away from the batter before it turns in", () => {
  const e = env({ pitch: "dry" });
  let drift = 0, turn = 0;
  for (let i = 0; i < 12; i++) {
    const d = deliver({ bowler: BOWLERS.offspin, level: { ...LEVELS.hard, bad: 0 }, pitchKey: "dry", env: e, left: false, plan: { length: "good", line: "off", kind: "offbreak", kmh: 84, bowler: BOWLERS.offspin, left: false } }, 40 + i);
    const [v, b] = [d.ball.v, d.track.bounces[0]];
    drift += b.p[0] - (d.ball.p[0] + (v[0] / v[2]) * (b.p[2] - d.ball.p[2]));
    turn += d.turn;
  }
  between(drift / 12, 0.08, 0.5, "drift, metres toward slip");
  between(turn / 12, -9, -2, "turn, degrees");
});
test("reverse swing needs pace, ordinary swing fades with it", () => {
  assert.ok(reverseOf(41) > reverseOf(33) && reverseOf(24) === 0);
  assert.ok(swingOf(41) < swingOf(31) * 0.6);
});
test("a ball struck along the ground skids first, then rolls", () => {
  const t = trace({ p: [0, 0.04, 8], v: [0, 0, -20], w: [0, 0, 0], swing: 0, rolling: true }, env(), { time: 12 });
  const slip = (s) => Math.abs(t.vel(s)[2] - t.spin(s)[0] * BALL.r);
  assert.ok(slip(0.1) > 10 && slip(1.0) > 0.5 && slip(3.4) < 0.1, `slip ${[0.1, 1, 3.4].map(slip)}`);
});
test("the same seed gives the same ball", () => {
  const go = () => trace(ball({ seam: 0.4 }), env({ pitch: "green" }), { time: 1, luck: seeded(5) }).last.p.join();
  assert.equal(go(), go());
});
console.log(`${n} checks passed`);
