/** Plays a few hundred balls and measures every camera shot: one frame for every
 *  delivery, the ball always in the picture, nothing that jerks or flickers. */
import assert from "node:assert/strict";
import { BALL, CREASE, LEVELS, OUTFIELDS, PITCHES, PITCH, WEATHERS } from "../js/config.js";
import { seeded, sub, unit } from "../js/core/vec.js";
import { DOWNSWING, play } from "../js/game/batting.js";
import { BOWLERS, attack, deliver } from "../js/game/bowling.js";
import { FIELDS, setField } from "../js/game/fielding.js";
import { ballAt, rule } from "../js/game/umpire.js";
import { environment } from "../js/physics/ball.js";
import { cut, inPicture, mainView } from "../js/render/director.js";

let n = 0;
const test = (name, fn) => { try { fn(); n++; console.log("ok  " + name); } catch (e) { process.exitCode = 1; console.log("BAD " + name + ": " + e.message); } };
const TALL = 844; // points from top to bottom of a common phone
const luck = seeded(7);
const ground = { square: 67, straight: 74 };
const env = environment({ pitch: PITCHES.hard, weather: WEATHERS.clear, outfield: OUTFIELDS.normal });
const cast = { bowlerAt: () => [0.4, 0, -6], umpires: [{ at: [-0.25, 0, -11.5] }], sideOn: () => "q" };
const edits = [];
for (let i = 0; i < 420; i++) {
  const bowler = BOWLERS[luck.pick(attack("random", "hard", luck))];
  const side = i % 4 ? 1 : -1;
  const level = LEVELS.easy;
  const delivery = deliver({ bowler, level, pitchKey: "hard", env, left: side < 0 }, 100 + i);
  const men = setField(FIELDS[bowler.kind].balanced, { side, ground, bowler, keeperBack: 10 });
  const now = delivery.track.when(8.2) - DOWNSWING + luck.bell() * 0.02;
  const stroke = play({ delivery, now, az: luck.range(-160, 160), power: luck.range(0.2, 1), side, env, level, luck });
  const p = rule({ delivery, stroke, side, env, ground, level, luck, men, running: "safe", legs: () => [] });
  edits.push([p, cut({ play: p, side, ground, style: "cinematic", replays: "big", luck, cast })]);
}
const shots = edits.flatMap(([p, l]) => l.map((s) => [p, s]));

test("the delivery is always seen from the same place, square on", () => {
  assert.deepEqual(mainView(), mainView(-1));
  assert.equal(mainView().pos[0], 0);
  for (const [, l] of edits) {
    assert.equal(l[0].cam, "main");
    const v = l[0].path[0];
    assert.ok(Math.hypot(...sub(v.look, mainView().look)) < 1e-6 && Math.abs(v.fov - mainView().fov) < 1e-6, "the shot starts from the fixed picture");
  }
});
test("the whole pitch is in it, both wickets, and the ball at its own size", () => {
  const v = mainView();
  for (const p of [[1.5, 0, PITCH.half], [-PITCH.returnX, 0, -PITCH.half], [PITCH.returnX, 0, -PITCH.half], [0, 0.71, PITCH.half], [0, 0, -PITCH.half - 0.5], [0, 2.6, CREASE]]) {
    const q = inPicture(v, p);
    assert.ok(Math.abs(q.x) < 1 && q.y > -0.8 && q.y < 0.95, `${p} at ${q.x.toFixed(2)}, ${q.y.toFixed(2)}`);
  }
  const wide = (z) => (BALL.r / (inPicture(v, [0, 0.5, z]).z * Math.tan((v.fov * Math.PI) / 360))) * TALL;
  assert.ok(wide(CREASE) > 7 && wide(CREASE) < 10, `ball ${wide(CREASE).toFixed(1)} points wide at the bat`);
  assert.ok(wide(-CREASE) / wide(CREASE) < 1.25, "and hardly bigger at the other end");
});
test("the ball stays in the picture and never shrinks to nothing", () => {
  let [all, lost, small] = [0, 0, 0];
  for (const [p, s] of shots) {
    if (!["main", "far", "chase", "sky", "rope", "over"].includes(s.cam)) continue;
    s.path.forEach((v, i) => {
      const q = inPicture(v, ballAt(p, s.T[i]));
      all++;
      if (Math.abs(q.x) > 1 || Math.abs(q.y) > 1 || q.z < 0) lost++;
      else if ((BALL.r / (q.z * Math.tan((v.fov * Math.PI) / 360))) * TALL < 2) small++;
    });
  }
  assert.ok(all > 20000, "plenty to go by");
  assert.ok(lost / all < 0.005, `lost ${((100 * lost) / all).toFixed(2)}% of the time`);
  assert.ok(small / all < 0.02, `under 2 points ${((100 * small) / all).toFixed(2)}% of the time`);
});
test("no camera jumps, jerks or flickers between angles", () => {
  for (const [p, s] of shots) {
    let last = null;
    s.path.forEach((v, i) => {
      if (!i) return;
      const a = s.path[i - 1];
      const w = sub(unit(sub(v.look, v.pos)), unit(sub(a.look, a.pos))).map((x) => x / Math.tan((v.fov * Math.PI) / 360) / 2);
      if (last) assert.ok(Math.hypot(...sub(w, last)) < 0.02, `${s.cam} jerks by ${Math.hypot(...sub(w, last)).toFixed(3)} of a picture`);
      last = w;
    });
    if (p.hit) assert.ok(s.len > 0.99, `${s.cam} is only ${s.len.toFixed(2)} s`);
  }
  for (const [p, l] of edits) if (!p.out && !p.boundary && p.hit && !p.dropped) assert.ok(l.length <= 3, "ordinary balls are left to one camera");
});
console.log(`${n} checks passed`);
