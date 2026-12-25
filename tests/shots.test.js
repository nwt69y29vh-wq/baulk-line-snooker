/**
 * shots.test.js: the shots a player notices first. Straight pots, cuts with
 * side, cushion rebounds, natural roll, colours going back on their spots, and
 * the aim guide telling the truth.
 */
import assert from "node:assert/strict";
import { Sim, BED, POTTED, REST } from "../js/physics/engine.js";
import { BALL, CUE, TABLE, SPOTS, PHYS, G, BLUE, PINK, BLACK, BALL_COUNT, powerToSpeed, speedToPower, strokeSpeed } from "../js/config.js";
import { freeSpotInD, rackFrame } from "../js/physics/rack.js";
import { POCKETS, clampToD, cushionDistance, pocketAt } from "../js/physics/geometry.js";
import { AFTER, predict } from "../js/predict.js";
import { Frame, PHASE, readShot } from "../js/rules.js";
import { feather, planStroke, waiting } from "../js/stroke.js";

const { R } = BALL;
const DEG = 180 / Math.PI;
let n = 0;
const test = (name, fn) => {
  const note = fn();
  n++;
  console.log(`ok  ${name}${note ? `\n    ${note}` : ""}`);
};
const table = (...list) => {
  const s = new Sim();
  for (const b of s.balls) b.state = POTTED;
  for (const [id, x, y] of list) s.balls[id].place(x, y);
  return s;
};
const corner = POCKETS.find((p) => p.type === "corner" && p.x > 0 && p.y > 0);
const aimPoint = { x: corner.tx, y: corner.ty };

/** Cue ball, object ball and corner pocket in one straight line. */
const straight = (gapCue, gapPocket) => {
  const a = Math.atan2(aimPoint.y - 0.1, aimPoint.x - 0.6);
  const o = { x: aimPoint.x - Math.cos(a) * gapPocket, y: aimPoint.y - Math.sin(a) * gapPocket };
  const c = { x: o.x - Math.cos(a) * gapCue, y: o.y - Math.sin(a) * gapCue };
  return { a, o, c, s: table([0, c.x, c.y], [BLUE, o.x, o.y]) };
};

test("straight pots drop at every pace, and screw, stun and follow differ", () => {
  const out = [];
  for (const [label, height] of [["screw", -0.42], ["stun", -0.13], ["follow", 0.35]]) {
    for (const speed of [1.6, 2.6, 4]) {
      const { a, o, s } = straight(0.5, 0.6);
      s.strike(a, speed, 0, height, 0);
      s.run();
      assert.equal(s.balls[BLUE].state, POTTED, `${label} at ${speed} m/s should pot`);
      const c = s.balls[0];
      const along = c.state === REST ? (c.x - o.x) * Math.cos(a) + (c.y - o.y) * Math.sin(a) : 9;
      if (speed === 2.6) out.push([label, along]);
    }
  }
  const [screw, stun, follow] = out.map((x) => x[1]);
  assert.ok(screw < -0.15, `screw should come back (${screw.toFixed(2)} m)`);
  assert.ok(Math.abs(stun) < 0.2, `stun should stay near the contact (${stun.toFixed(2)} m)`);
  assert.ok(follow > 0.25, `follow should run on (${follow.toFixed(2)} m)`);
  return `cue ball finishes ${screw.toFixed(2)} m, ${stun.toFixed(2)} m, ${follow > 8 ? "in off" : follow.toFixed(2) + " m"} along the line`;
});

/** The white after a straight shot: furthest point back, and the way travelled. */
function after(power, height, gap) {
  const s = table([0, -0.9, 0], [PINK, -0.9 + gap, 0]);
  s.strike(0, strokeSpeed(power, height), 0, height, 0);
  const c = s.balls[0];
  const launched = Math.hypot(c.vx, c.vy);
  while (!s.cueContact && s.step());
  const x0 = c.x;
  s.balls[PINK].state = POTTED;
  let [x, way, least, most] = [c.x, 0, c.x, c.x];
  while (s.moving && s.step()) {
    way += Math.abs(c.x - x);
    x = c.x;
    least = Math.min(least, x);
    most = Math.max(most, x);
  }
  return { way, back: x0 - least, on: most - x0, launched };
}

test("screw: more power and a lower tip bring the white back further, most of all together", () => {
  const LOW = -CUE.maxOffset;
  for (const gap of [0.4, 1, 1.6]) {
    let was = -1;
    for (const power of [0.6, 0.7, 0.8, 0.9, 1]) {
      const deep = after(power, LOW, gap);
      const mild = after(power, -0.3, gap);
      assert.ok(deep.launched < after(power, 0, gap).launched, "a low strike is never faster than a centre one");
      assert.ok(deep.back > mild.back - 0.02, `lower goes further, gap ${gap}, power ${power}`);
      assert.ok(deep.way > was, `harder goes further, gap ${gap}, power ${power}`);
      was = deep.way;
    }
  }
  const at = [0.6, 0.8, 1].map((p) => after(p, LOW, 1));
  assert.ok(at[0].back > 0.8, "60%, a metre away: comes back most of the way");
  assert.ok(at[1].back > 1.6 && at[1].way > 3, "80%: back to the cushion behind it and off again");
  assert.ok(at[2].way > 5.5, "full power: over a table length and a half in all");
  assert.ok(after(0.4, LOW, 1.6).back < 0.1, "played softly from distance, the cloth takes the spin off first");
  const stun = after(0.7, -0.1, 0.5);
  assert.ok(Math.max(stun.on, stun.back) < 0.15, "stun still stops close to dead");
  return `full screw, a metre away: ${at.map((r, i) => `${[60, 80, 100][i]}% ${r.way.toFixed(1)} m`).join(", ")}`;
});

test("cuts with side: throw follows the slip between the balls, at the measured friction", () => {
  const notes = [];
  for (const cut of [20, 40, 55]) {
    for (const side of [-0.3, 0, 0.3]) {
      const s = table([0, 0, 0], [PINK, 0.25, 0]);
      // Close together, because squirt would turn the thin cuts into misses.
      // Look at the two balls in the instant of contact, not a step later.
      let seen = null;
      const collide = s._collideBalls.bind(s);
      s._collideBalls = (a, b) => {
        const [c, p] = a.id === 0 ? [a, b] : [b, a];
        const l = Math.hypot(p.x - c.x, p.y - c.y);
        const nx = (p.x - c.x) / l;
        const ny = (p.y - c.y) / l;
        const across = -c.vx * ny + c.vy * nx + c.wz * R; // sideways slip
        const up = -(c.wx * -ny + c.wy * nx) * R; // slip from top or bottom spin
        collide(a, b);
        seen ??= { across, slip: Math.hypot(across, up), thrown: (-p.vx * ny + p.vy * nx) / (p.vx * nx + p.vy * ny) };
      };
      const t = cut / DEG;
      s.strike(Math.atan2(-2 * R * Math.sin(t), 0.25 - 2 * R * Math.cos(t)), 1.8, side, 0, 0);
      while (!seen && s.step());
      assert.ok(seen, "the balls should meet");
      const mu = PHYS.muBallA + PHYS.muBallB * Math.exp(-PHYS.muBallC * seen.slip);
      const most = (mu * Math.abs(seen.across)) / seen.slip;
      if (Math.abs(seen.across) > 0.05) assert.equal(Math.sign(seen.thrown), Math.sign(seen.across), "thrown the way the surface drags it");
      assert.ok(Math.abs(seen.thrown) <= most * 1.001 + 1e-6, "never more than friction allows");
      if (Math.abs(seen.across) > 1) assert.ok(Math.abs(seen.thrown) > most * 0.98, "full friction while the surfaces slide");
      if (cut === 40) notes.push((Math.atan(seen.thrown) * DEG).toFixed(1));
    }
  }
  return `40 degree cut is thrown ${notes.join(", ")} degrees (right side, none, left side)`;
});

test("cushions: side bites on a square approach, and saturates on a shallow one", () => {
  // Angles are measured from square to the cushion, straight after the rebound.
  const leave = (into, side) => {
    const s = table([0, -0.6, TABLE.HW - R - 0.45]);
    const c = s.balls[0];
    let angle = null;
    const bounce = s._collideCushion.bind(s);
    s._collideCushion = (b, nx, ny) => {
      bounce(b, nx, ny);
      angle ??= Math.atan2(c.vx, -c.vy) * DEG;
    };
    s.strike((90 - into) / DEG, 2, side, 0, 0);
    while (angle === null && s.step());
    return angle;
  };
  const [check, plain, running] = [-0.4, 0, 0.4].map((k) => leave(20, k));
  assert.ok(check < plain - 5 && running > plain + 10, `20 degrees in: ${check}, ${plain}, ${running}`);
  // At 45 degrees the ball already slides along the rubber, so friction is at
  // its limit and check side has little left to add. Running side still does.
  const [check45, plain45, running45] = [-0.4, 0, 0.4].map((k) => leave(45, k));
  assert.ok(Math.abs(check45 - plain45) < 4 && running45 > plain45 + 8, `45 degrees in: ${check45}, ${plain45}, ${running45}`);
  const f = (v) => v.toFixed(0);
  return `20 in leaves at ${f(check)}, ${f(plain)}, ${f(running)}; 45 in at ${f(check45)}, ${f(plain45)}, ${f(running45)} (check, plain, running)`;
});

test("cushions take pace off: never a trampoline", () => {
  const list = [1, 2, 3].map((v) => {
    const s = table([0, 0.7, 0]); // clear of the middle pocket
    const c = s.balls[0];
    // Rolling when it gets there, and measured once it is rolling again.
    Object.assign(c, { vx: 0, vy: v, wx: -v / R, wy: 0, state: 1 });
    let before = v;
    while (s.step() && !s.events.some((e) => e.type === "cushion")) before = Math.hypot(c.vx, c.vy);
    while (s.step() && Math.hypot(c.vx - c.wy * R, c.vy + c.wx * R) > 0.005);
    const kept = Math.hypot(c.vx, c.vy) / before;
    assert.ok(kept > 0.45 && kept < 0.75, `keeps ${kept.toFixed(2)}`);
    return `${Math.round(kept * 100)}%`;
  });
  return `a rolling ball keeps ${list.join(", ")} of its speed off a square cushion at 1, 2 and 3 m/s`;
});

test("roll dies away as friction says it should, with no floating", () => {
  const s = table([0, -1.6, 0.2]);
  const c = s.balls[0];
  Object.assign(c, { vx: 0.8, vy: 0, wx: 0, wy: 0.8 / R, state: 1 });
  s.run();
  const k = (5 / 7) * PHYS.drag; // the air slows it too, if only by 1%
  const want = Math.log(1 + (k * 0.8 ** 2) / (PHYS.muRoll * G)) / (2 * k);
  assert.ok(Math.abs(c.x + 1.6 - want) < 0.01, `${(c.x + 1.6).toFixed(3)} against ${want.toFixed(3)}`);
  assert.equal(c.z, R);
  return `0.8 m/s rolls ${want.toFixed(2)} m`;
});

test("pace: the power bar runs from a trickle to a full-blooded stroke", () => {
  const lap = 2 * (TABLE.HL - R);
  const play = (power) => {
    const s = table([0, -TABLE.HL + 0.6, 0.3]);
    const c = s.balls[0];
    s.strike(0, powerToSpeed(power), 0, 0, 0);
    const out = { off: Math.hypot(c.vx, c.vy), far: 0 };
    for (let x = c.x, y = c.y; s.step() > 0; x = c.x, y = c.y) out.far += Math.hypot(c.x - x, c.y - y);
    out.laps = out.far / lap;
    out.time = s.time;
    return out;
  };
  const [soft, half, full] = [0.1, 0.5, 1].map(play);
  assert.ok(soft.far > 0.3 && soft.far < 0.8, `10% rolls ${soft.far}`);
  assert.ok(half.laps > 1.7 && half.laps < 2.2, `50% runs ${half.laps} lengths`);
  assert.ok(full.laps > 3.6 && full.laps < 5 && full.off < 7.5, `100% runs ${full.laps} lengths from ${full.off} m/s`);
  for (let p = 0; p <= 1; p += 0.05) assert.ok(Math.abs(speedToPower(powerToSpeed(p)) - p) < 1e-9);
  const f = (o) => `${o.off.toFixed(1)} m/s ${o.laps.toFixed(1)} lengths`;
  return `10%: ${soft.far.toFixed(2)} m; 50%: ${f(half)}; 100%: ${f(full)}`;
});

test("a potted black scores seven and goes back exactly on its spot", () => {
  const s = table([0, SPOTS.black.x - 0.42, 0.18], [BLACK, SPOTS.black.x, SPOTS.black.y], [1, -1, 0.5]);
  const f = new Frame(s.balls, 0);
  f.inHand = false;
  f.phase = PHASE.COLOUR;
  f.nominate(BLACK);
  const c = s.balls[0];
  const b = s.balls[BLACK];
  const line = Math.atan2(b.y - c.y, b.x - c.x);
  let shot = null;
  for (let k = -900; k < 900 && !shot; k++) {
    const t = { angle: line + k * 2e-4, power: 0.42, side: 0, height: -0.2, elev: 0.02 };
    const p = predict(s, t, "all");
    if (p.potted.length === 1 && p.potted[0].id === BLACK) shot = t;
  }
  assert.ok(shot, "the black should be pottable from there");
  const legal = f.legalFirst();
  f.beginStroke();
  s.events.length = 0;
  s.strike(shot.angle, strokeSpeed(shot.power, shot.height), shot.side, shot.height, shot.elev);
  s.run();
  assert.equal(b.state, POTTED);
  const r = f.judge(readShot(s.events, { touching: [], awayFrom: () => true, onIds: legal, jumped: false }));
  assert.equal(r.points, 7);
  assert.deepEqual([b.x, b.y, b.state], [SPOTS.black.x, SPOTS.black.y, REST]);
});

test("the aim guide is the stroke: every ball finishes where it said", () => {
  let worst = 0;
  for (let i = 0; i < 40; i++) {
    const s = new Sim();
    rackFrame(s.balls);
    s.strike(0.03 + i * 0.002, 3.2, 0.2);
    s.run();
    if (!s.balls[0].onTable) s.balls[0].place(TABLE.baulkX - 0.05, 0.1);
    const t = { angle: i / 6.4, power: 0.25 + (i % 7) * 0.09, side: 0.35 * Math.sin(i), height: 0.35 * Math.cos(i), elev: 0.04 };
    const p = predict(s, t, "all");
    s.events.length = 0;
    s.strike(t.angle, strokeSpeed(t.power, t.height), t.side, t.height, t.elev);
    s.run();
    const gone = s.events.filter((e) => e.type === "pot").map((e) => e.a).sort();
    if (p.hit !== null) assert.deepEqual(p.potted.map((q) => q.id).sort(), gone);
    if (p.rest) worst = Math.max(worst, Math.hypot(p.rest.x - s.balls[0].x, p.rest.y - s.balls[0].y));
    for (const o of p.others) {
      const b = s.balls[o.id];
      const e = o.points[o.points.length - 1];
      if (b.state === REST && o.length < 6.9) worst = Math.max(worst, Math.hypot(e.x - b.x, e.y - b.y));
    }
  }
  assert.ok(worst < 0.0015, `worst error ${(worst * 1000).toFixed(2)} mm`);
  return `40 strokes, worst error ${(worst * 1000).toFixed(2)} mm`;
});

test("the aiming line: the white to the contact, then each ball to the next thing it meets", () => {
  const length = (q) => q.slice(1).reduce((d, p, i) => d + Math.hypot(p.x - q[i].x, p.y - q[i].y), 0);
  /** Sharpest corner in a path, in degrees. A rebound would be a big one. */
  const corner = (q) => {
    let most = 0;
    for (let i = 2; i < q.length; i++) {
      const a = Math.atan2(q[i - 1].y - q[i - 2].y, q[i - 1].x - q[i - 2].x);
      const b = Math.atan2(q[i].y - q[i - 1].y, q[i].x - q[i - 1].x);
      if (Math.hypot(q[i].x - q[i - 1].x, q[i].y - q[i - 1].y) < 6e-3) continue;
      // Leaving a ball it was touching: out of sight, under the ball itself.
      if (Math.hypot(q[i - 1].x - q[0].x, q[i - 1].y - q[0].y) < 0.012) continue;
      most = Math.max(most, Math.abs(Math.atan2(Math.sin(b - a), Math.cos(b - a))) * DEG);
    }
    return most;
  };
  let hits = 0;
  const ends = { pocket: 0, cushion: 0, ball: 0 };
  let furthest = 0;
  for (let i = 0; i < 300; i++) {
    const s = new Sim();
    rackFrame(s.balls);
    s.strike(0.03 + (i % 40) * 0.002, 3.4, 0.2);
    s.run();
    if (!s.balls[0].onTable) {
      const p = freeSpotInD(s.balls, TABLE.baulkX - 0.05, 0.1, clampToD);
      s.balls[0].place(p.x, p.y);
    }
    const c = { x: s.balls[0].x, y: s.balls[0].y };
    // Half the aims go all round the table, half at a ball, thick or thin.
    const aimed = s.balls[1 + (i % 21)];
    const at = Math.atan2(aimed.y - c.y, aimed.x - c.x) + ((i % 7) - 3) * 0.004;
    const t = { angle: i % 2 ? at : i / 47.7, power: 0.15 + (i % 9) * 0.1, side: 0, height: 0, elev: 0 };
    const p = predict(s, t, "both");
    assert.deepEqual([p.others.length, p.rest, p.potted.length], [0, null, 0]);
    // Only a white sent straight down with nothing in its way counts as going in.
    assert.ok(p.inOff === null || p.hit === null);
    assert.ok(corner(p.inOff ? p.cue.slice(0, -1) : p.cue) < 6, "the line to the first ball never turns off a cushion"); // a graze along one may bend it slightly
    if (p.hit === null) continue;
    hits++;
    const o = s.balls[p.hit];
    assert.ok(Math.abs(Math.hypot(p.ghost.x - o.x, p.ghost.y - o.y) - 2 * R) < 1e-4, "it ends where the balls touch");
    assert.ok(Math.abs(length(p.cue) - Math.hypot(p.ghost.x - c.x, p.ghost.y - c.y)) < 2e-3);
    // The white's own line: from the contact, along its real path, no further
    // than its next cushion or ball.
    {
      const e = p.after[p.after.length - 1];
      const far = length(p.after);
      furthest = Math.max(furthest, far);
      assert.ok(Math.hypot(p.after[0].x - p.ghost.x, p.after[0].y - p.ghost.y) < 1e-6 && far < AFTER + 0.06);
      const q = new Sim().copyFrom(s);
      q.events.length = 0;
      q.strike(t.angle, strokeSpeed(t.power, t.height), t.side, t.height, t.elev);
      const w = q.balls[0];
      let off = 9; // how close the real white comes to where the line ends
      let gone = 0; // how far it has gone since the contact
      let hit = false;
      let next = 99; // how far it gets before something new is in the way
      let again = false; // it met the object ball a second time just there
      for (let ev = 0; q.moving && gone < far + 0.05; ) {
        const was = { x: w.x, y: w.y };
        if (!(q.step() > 0)) break;
        for (; ev < q.events.length; ev++) {
          const v = q.events[ev];
          if (v.a !== 0 && v.b !== 0) continue;
          if (!hit) hit = v.type === "ball";
          else if (v.type === "cushion" || (v.type === "ball" && v.a !== p.hit && v.b !== p.hit && gone > 0.025)) next = Math.min(next, gone);
          else if (v.type === "ball") again ||= Math.abs(gone - far) < 0.025;
        }
        if (!hit) continue;
        const dx = w.x - was.x;
        const dy = w.y - was.y;
        gone += Math.hypot(dx, dy);
        const k = Math.max(0, Math.min(1, ((e.x - was.x) * dx + (e.y - was.y) * dy) / (dx * dx + dy * dy || 1)));
        off = Math.min(off, Math.hypot(was.x + dx * k - e.x, was.y + dy * k - e.y));
      }
      if (far > 0.006) assert.ok(off < 0.004, `the white's line ends ${(off * 1000).toFixed(1)} mm from where the white goes`);
      assert.ok(far < next + 0.025, "nothing is shown past the white's next contact");
      const why = far > AFTER - 0.03 || next < far + 0.04 || again || !q.moving || w.vx ** 2 + w.vy ** 2 < 1e-4 || !w.onTable || w.state !== BED;
      assert.ok(why, `the white's line stops for no reason after ${far.toFixed(3)} m`);
    }
    // The line runs on until something is in the way, whatever the pace.
    const line = p.tail ? [...p.object, p.tail[1]] : p.object;
    const e = line[line.length - 1];
    const wall = cushionDistance(e.x, e.y).d - R;
    if (p.pot || pocketAt(e.x, e.y)) ends.pocket++;
    else if (wall < 2e-3) ends.cushion++;
    else {
      // Another ball: it may itself have been moved by then, so play the
      // stroke, and look for a contact in that very place.
      ends.ball++;
      if (p.tail && p.short) continue;
      const q = new Sim().copyFrom(s);
      q.events.length = 0;
      q.strike(t.angle, strokeSpeed(t.power, t.height), t.side, t.height, t.elev);
      const b = q.balls[p.hit];
      let met = false;
      for (let ev = 0; !met && q.step() > 0; ev = q.events.length)
        met = Math.hypot(b.x - e.x, b.y - e.y) < 0.02 && q.events.slice(ev).some((v) => v.type === "ball" && [v.a, v.b].includes(p.hit));
      // Or it stops of its own accord, all but touching the next ball.
      met ||= q.balls.some((o) => o.onTable && o !== b && Math.hypot(o.x - b.x, o.y - b.y) < 2 * R + 3e-3);
      assert.ok(met, `ball ${p.hit}'s line stops for no reason at ${e.x.toFixed(2)}, ${e.y.toFixed(2)}`);
    }
    // Only a ball going in off a jaw may turn, and only into the pocket.
    assert.ok(corner(p.pot ? p.object.slice(0, -1) : line) < 12, "the object ball line has no rebound in it");
    if (p.pot) {
      const q = new Sim().copyFrom(s);
      q.strike(t.angle, strokeSpeed(t.power, t.height), t.side, t.height, t.elev);
      q.run();
      assert.equal(q.balls[p.hit].pocket, p.pot, "a line into a pocket is a pot");
    }
  }
  assert.ok(hits > 120, `only ${hits} contacts`);
  return `300 aims, ${hits} contacts; the line ended at ${ends.pocket} pockets, ${ends.cushion} cushions, ${ends.ball} balls; the white's longest ${furthest.toFixed(2)} m`;
});

test("the cue action: the tip arrives at the speed the ball is struck with, and never jumps", () => {
  for (const [power, low] of Array.from({ length: 22 }, (_, i) => [(i >> 1) / 10, i % 2 ? -CUE.maxOffset : 0])) {
    const speed = strokeSpeed(power, low);
    const from = waiting(power);
    const plan = planStroke(from, power, speed);
    assert.ok(Math.abs(plan.at(0) - from) < 1e-9 && Math.abs(plan.at(plan.hit)) < 1e-9, "from where it waits, to the ball");
    const e = 1e-5;
    const arrive = (plan.at(plan.hit - e) - plan.at(plan.hit)) / e;
    assert.ok(Math.abs(arrive - speed) < speed * 0.02, `arrives at ${arrive.toFixed(2)}, struck at ${speed.toFixed(2)}`);
    // Continuous: no frame moves further than the cue's own top speed allows.
    let was = from;
    for (let t = 0; t < plan.hit; t += 1e-3) {
      const now = plan.at(t);
      assert.ok(Math.abs(now - was) < Math.max(speed, 1.4) * 1.1e-3, `jump of ${((now - was) * 1000).toFixed(1)} mm at ${t.toFixed(3)} s`);
      was = now;
    }
    // After the strike the cue goes on more slowly than the ball, and stops.
    assert.ok(plan.follow(0) === 0 || Math.abs(plan.follow(0)) < 1e-9);
    assert.ok(-plan.follow(e) / e < speed && plan.follow(2) < -0.03 && plan.follow(2) > -0.25);
  }
  for (let t = -0.5; t < 3; t += 0.01) assert.ok(feather(t, 0.5) >= 0, "practice swings never touch the ball");
  return `half power: ${planStroke(waiting(0.5), 0.5, powerToSpeed(0.5)).hit.toFixed(2)} s from the first movement to the ball`;
});

assert.equal(BALL_COUNT, 22);
console.log(`${n} key shots passed`);
