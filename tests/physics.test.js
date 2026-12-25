/** Checks the simulation against known results from billiards physics. */
import assert from "node:assert/strict";
import { Sim, BED, POTTED, FALLING, cueImpulse } from "../js/physics/engine.js";
import { BALL, TABLE, PHYS, G, powerToSpeed } from "../js/config.js";
import { POCKETS } from "../js/physics/geometry.js";
import { rackFrame } from "../js/physics/rack.js";
import { resolveCue } from "../js/physics/cue.js";

const { R, M } = BALL;
const I = 0.4 * M * R * R;
const deg = (a) => (a * 180) / Math.PI;
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: got ${a}, expected ${b} +/- ${tol}`);
const energy = (s) =>
  s.balls.reduce(
    (e, b) =>
      b.state >= POTTED
        ? e
        : e + 0.5 * M * (b.vx ** 2 + b.vy ** 2 + b.vz ** 2) + 0.5 * I * (b.wx ** 2 + b.wy ** 2 + b.wz ** 2) + M * G * (b.z - R),
    0
  );
const untilHit = (s) => {
  while (s.moving && !s.cueContact) s.step();
  assert.ok(s.cueContact, "cue ball reached the object ball");
};
const forTime = (s, t) => {
  const end = s.time + t;
  while (s.moving && s.time < end) s.step();
};
let n = 0;
const test = (name, fn) => {
  fn();
  n++;
  console.log("ok  " + name);
};

test("a sliding ball starts to roll at 5/7 of its speed, after 12v^2/(49 mu g)", () => {
  const s = new Sim();
  const b = s.balls[0];
  b.place(-1.6, 0);
  b.vx = 2.5;
  b.state = BED;
  while (b.vx - R * b.wy > 1e-5) s.step();
  near(b.vx, (2.5 * 5) / 7, 0.02, "speed at roll");
  near(b.x + 1.6, (12 * 2.5 ** 2) / (49 * PHYS.muSlide * G), 0.03, "distance slid");
});

test("rolling distance: v^2 / (2 mu g), and a little less for the air", () => {
  const s = new Sim();
  const b = s.balls[0];
  b.place(-1.6, 0.2);
  b.vx = 0.7;
  b.wy = 0.7 / R;
  b.state = BED;
  s.run();
  const k = (5 / 7) * PHYS.drag;
  near(b.x + 1.6, Math.log(1 + (k * 0.7 ** 2) / (PHYS.muRoll * G)) / (2 * k), 0.002, "distance");
});

test("hitting 2/5 R above centre gives immediate natural roll", () => {
  const i = cueImpulse(0, 2, 0, 0.4, 0);
  near((i.wy * R) / i.vx, 1, 1e-9, "roll ratio");
});

test("stun shot: balls part at close to 90 degrees", () => {
  const s = new Sim();
  s.balls[0].place(0, 0);
  s.balls[1].place(0.2, 0);
  const cut = (35 * Math.PI) / 180;
  // Slight screw so the cue ball arrives without topspin.
  const a = Math.atan2(-2 * R * Math.sin(cut), 0.2 - 2 * R * Math.cos(cut));
  s.strike(a, 3, 0, -0.03);
  untilHit(s);
  forTime(s, 0.01);
  const [c, o] = s.balls;
  near(deg(Math.atan2(o.vy, o.vx) - Math.atan2(c.vy, c.vx)), 90, 6, "separation");
});

test("rolling half-ball contact deflects the cue ball about 34 degrees", () => {
  const s = new Sim();
  s.balls[0].place(-1.0, 0);
  s.balls[1].place(0, 0);
  const a = Math.asin((2 * R * 0.5) / 1.0);
  s.strike(-a, 1.6, 0, 0.4);
  untilHit(s);
  forTime(s, 0.5);
  const c = s.balls[0];
  near(Math.abs(deg(Math.atan2(c.vy, c.vx) + a)), 33.5, 4, "natural angle");
});

test("straight shots: top follows, centre stuns, bottom screws back", () => {
  const move = (h) => {
    const s = new Sim();
    s.balls[0].place(-0.6, 0.1);
    s.balls[1].place(-0.2, 0.1);
    s.strike(0, 2.4, 0, h);
    untilHit(s);
    const x = s.balls[0].x;
    while (s.moving && s.balls[1].x < 1.7 && Math.abs(s.balls[0].vx) + Math.abs(s.balls[0].wy) * R > 0.05) s.step();
    return s.balls[0].x - x;
  };
  const [top, mid, low] = [0.45, -0.08, -0.45].map(move);
  assert.ok(top > 0.4, `follow ${top}`);
  assert.ok(Math.abs(mid) < 0.25, `stun ${mid}`);
  assert.ok(low < -0.4, `screw ${low}`);
});

test("throw matches the friction law, and vanishes with gearing outside side", () => {
  const throwFor = (wz) => {
    const s = new Sim();
    const c = s.balls[0];
    s.balls[1].place(0.3, 0);
    const cut = Math.PI / 6;
    // Start next to the contact point so squirt and swerve play no part.
    c.place(0.3 - 2.001 * R * Math.cos(cut), -2.001 * R * Math.sin(cut));
    c.vx = 1.2;
    c.wz = wz;
    c.state = BED;
    untilHit(s);
    return 30 - deg(Math.atan2(s.balls[1].vy, s.balls[1].vx));
  };
  const slip = 1.2 * Math.sin(Math.PI / 6);
  const mu = PHYS.muBallA + PHYS.muBallB * Math.exp(-PHYS.muBallC * slip);
  near(throwFor(0), deg(Math.atan(mu)), 0.15, "cut-induced throw");
  near(throwFor(slip / R), 0, 0.15, "throw at gearing");
  assert.ok(throwFor((2.5 * slip) / R) < -1, "extra outside side throws the other way");
});

test("side spin opens and closes the angle off a cushion", () => {
  const leave = (w) => {
    const s = new Sim();
    const b = s.balls[0];
    b.place(0.4, 0.6);
    b.vx = b.vy = 1.4;
    b.wx = -b.vy / R;
    b.wy = b.vx / R;
    b.wz = w;
    b.state = BED;
    while (b.vy > 0) s.step();
    return deg(Math.atan2(b.vx, -b.vy));
  };
  assert.ok(leave(-60) < leave(0) && leave(0) < leave(60), "running side lengthens");
});

test("a rolling ball keeps 50 to 70% of its speed after a square cushion", () => {
  const s = new Sim();
  const b = s.balls[0];
  b.place(1.6, 0.3);
  b.vx = 2;
  b.wy = 2 / R;
  b.state = BED;
  while (b.vx > 0) s.step();
  forTime(s, 0.5);
  assert.ok(-b.vx > 1 && -b.vx < 1.4, `rebound ${b.vx}`);
});

test("full power is about four lengths of the table", () => {
  const s = new Sim();
  const b = s.balls[0];
  b.place(-1.4, 0.3);
  s.strike(0, powerToSpeed(1));
  let d = 0;
  let x = b.x;
  while (s.moving) {
    s.step();
    d += Math.abs(b.x - x);
    x = b.x;
  }
  near(d / (2 * TABLE.HL), 4.1, 0.4, "lengths");
});

test("swerve: right-hand side with a raised cue curls the ball right", () => {
  const path = (elev) => {
    const s = new Sim();
    const b = s.balls[0];
    b.place(-1.2, 0);
    s.strike(0, 1.4, 0.4, 0, elev);
    const heading = [];
    while (s.moving && b.x < 0.3) {
      s.step();
      heading.push(deg(Math.atan2(b.vy, b.vx)));
    }
    return heading;
  };
  const flat = path(0);
  const raised = path(0.25);
  near(flat[0], flat.at(-1), 0.05, "level cue runs straight");
  assert.ok(flat[0] > 0.3 && flat[0] < 2, `squirt goes left, ${flat[0]} degrees`);
  assert.ok(raised[0] - raised.at(-1) > 1.5, `curl ${raised[0]} to ${raised.at(-1)}`);
});

test("energy never increases, through a full-power smash of the pack", () => {
  const s = new Sim();
  rackFrame(s.balls, () => 0.37);
  s.strike(0.12, powerToSpeed(1), 0.2, 0.1);
  let e = energy(s);
  while (s.moving) {
    s.step();
    const now = energy(s);
    assert.ok(now <= e * (1 + 1e-6) + 1e-9, `energy rose from ${e} to ${now} at t=${s.time}`);
    e = now;
  }
});

test("momentum is conserved in a collision", () => {
  const s = new Sim();
  const [a, b] = s.balls;
  a.place(0, 0);
  b.place(2 * R * Math.cos(0.4), 2 * R * Math.sin(0.4));
  a.vx = 1.7;
  a.vy = 0.2;
  a.wz = 30;
  a.state = BED;
  s._collideBalls(a, b);
  near(a.vx + b.vx, 1.7, 1e-12, "px");
  near(a.vy + b.vy, 0.2, 1e-12, "py");
});

test("the simulation is deterministic", () => {
  const go = () => {
    const s = new Sim();
    rackFrame(s.balls, () => 0.61);
    s.strike(0.05, 4, 0.1, -0.2);
    s.run();
    return s.balls.map((b) => [b.x, b.y, b.state]);
  };
  assert.deepEqual(go(), go());
});

test("pockets: centre-line pots drop at every sensible speed, wide ones rattle", () => {
  for (const p of POCKETS) {
    for (const v of [0.6, 1.5, 3, 6]) {
      const s = new Sim();
      const b = s.balls[1];
      b.place(p.tx - p.ox * 0.6, p.ty - p.oy * 0.6);
      b.vx = v * p.ox;
      b.vy = v * p.oy;
      b.wx = -b.vy / R;
      b.wy = b.vx / R;
      b.state = BED;
      s.run(10);
      assert.equal(b.state, POTTED, `${p.name} at ${v} m/s`);
    }
  }
  const s = new Sim();
  const p = POCKETS.find((q) => q.type === "corner");
  const b = s.balls[1];
  b.place(p.tx - p.ox * 0.8, p.ty - p.oy * 0.8);
  const a = Math.atan2(p.oy, p.ox) + 0.06;
  b.vx = 3 * Math.cos(a);
  b.vy = 3 * Math.sin(a);
  b.state = BED;
  s.run(10);
  assert.ok(b.state < FALLING, "3.4 degrees off line does not drop");
});

test("near a cushion the cue is forced up the ball", () => {
  const s = new Sim();
  s.balls[0].place(-TABLE.HL + R + 0.002, 0.2);
  const c = resolveCue(s.balls, 0, 0, -0.45);
  assert.ok(c.limited && c.height > 0, `tip ${c.height}`);
  s.balls[0].place(0, 0);
  const open = resolveCue(s.balls, 0, 0, -0.45);
  assert.ok(!open.limited && open.elev < 0.1, "no restriction in open play");
  s.balls[1].place(-0.08, 0);
  assert.ok(resolveCue(s.balls, 0, 0, 0).elev > 0.4, "bridging over a ball");
});

test("speed: a break-off simulates far faster than real time", () => {
  const t = performance.now();
  for (let i = 0; i < 20; i++) {
    const s = new Sim();
    rackFrame(s.balls);
    s.strike(0.03, 3.5, 0.2);
    s.run();
  }
  const ms = (performance.now() - t) / 20;
  assert.ok(ms < 80, `${ms} ms`);
  console.log(`    ${ms.toFixed(1)} ms for about 9 s of play`);
});

console.log(`${n} physics tests passed`);
