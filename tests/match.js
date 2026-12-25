/**
 * match.js: plays complete frames between two computer players with no
 * graphics, checking table and scoring invariants after every stroke.
 *   node tests/match.js [level] [frames] [seed]
 */
import { Sim, REST, POTTED } from "../js/physics/engine.js";
import { BALL, TABLE, COLOURS, strokeSpeed, nameOf } from "../js/config.js";
import { rackFrame, touchingBalls, freeSpotInD } from "../js/physics/rack.js";
import { clampToD } from "../js/physics/geometry.js";
import { Frame, PHASE, readShot } from "../js/rules.js";
import { AI } from "../js/ai.js";

const [level = "league", frames = "1", seed = "1", verbose] = process.argv.slice(2);
let s0 = Number(seed) * 7919 + 13;
const rng = () => {
  s0 = (s0 + 0x6d2b79f5) | 0;
  let t = Math.imul(s0 ^ (s0 >>> 15), 1 | s0);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const fail = (msg) => {
  console.error("INVARIANT FAILED:", msg);
  process.exitCode = 1;
  throw new Error(msg);
};

for (let f = 0; f < Number(frames); f++) {
  const sim = new Sim();
  rackFrame(sim.balls, rng);
  const frame = new Frame(sim.balls, f % 2);
  const ai = new AI(level, rng);
  const tally = { shots: 0, fouls: 0, misses: 0, free: 0, pots: 0, tries: 0, safety: 0, think: 0, maxThink: 0 };
  const why = {};
  while (!frame.over && tally.shots < 260) {
    if (ai.wantsToConcede(frame)) {
      frame.concede();
      break;
    }
    const t0 = performance.now();
    const plan = ai.plan(sim, frame);
    let r = plan.next();
    while (!r.done) r = plan.next();
    const ms = performance.now() - t0;
    tally.think += ms;
    tally.maxThink = Math.max(tally.maxThink, ms);
    const shot = r.value;
    if (shot.place) {
      const p = freeSpotInD(sim.balls, shot.place.x, shot.place.y, clampToD);
      sim.balls[0].place(p.x, p.y);
    } else if (frame.inHand) sim.balls[0].place(TABLE.baulkX - 0.1, 0);
    if (frame.mustNominate) frame.nominate(shot.nominate);
    const legal = frame.legalFirst();
    const touching = touchingBalls(sim.balls);
    const start = sim.balls.map((b) => ({ x: b.x, y: b.y }));
    frame.beginStroke();
    const before = { scores: [...frame.scores], reds: frame.redsLeft, phase: frame.phase };
    sim.events.length = 0;
    sim.strike(shot.angle, strokeSpeed(shot.power, shot.height), shot.side, shot.height, shot.elev);
    sim.run(60);
    if (sim.moving) fail("balls never stopped");
    const ca = Math.cos(shot.angle);
    const sa = Math.sin(shot.angle);
    const rec = readShot(sim.events, {
      touching,
      awayFrom: (id) => (start[id].x - start[0].x) * ca + (start[id].y - start[0].y) * sa <= 0,
      onIds: legal,
      jumped: sim.jumped,
    });
    const res = frame.judge(rec);
    tally.shots++;
    if (shot.kind === "pot") {
      tally.tries++;
      if (res.points) tally.pots++;
    } else tally.safety++;
    if (res.foul) {
      tally.fouls++;
      for (const w of res.reasons) why[w] = (why[w] ?? 0) + 1;
    }
    if (verbose) {
      console.log(
        `${res.striker} ${shot.kind.padEnd(7)} ${shot.target ? nameOf(shot.target) : ""} p=${(shot.prob ?? 0).toFixed(2)} ${res.foul ? `FOUL ${res.penalty} ${res.reasons.join("; ")}${res.miss ? " (miss)" : ""}${res.freeBall ? " (free ball)" : ""}` : `+${res.points}`}  ${frame.scores.join("-")} next:${frame.player} ${frame.onLabel}`
      );
    }
    if (frame.inHand && !frame.over) {
      const p = freeSpotInD(sim.balls, TABLE.baulkX - 0.1, 0, clampToD);
      sim.balls[0].place(p.x, p.y);
    }
    if (res.choices) {
      if (res.miss) tally.misses++;
      if (res.freeBall) tally.free++;
      frame.resolveFoul(ai.chooseAfterFoul(sim, frame, res));
    }
    /* invariants */
    if (!frame.over) {
      if (!sim.balls[0].onTable) fail("cue ball missing");
      if (frame.phase !== PHASE.ORDER) for (const c of COLOURS) if (!sim.balls[c].onTable) fail(`${nameOf(c)} missing with reds up`);
      if (frame.phase === PHASE.ORDER && frame.redsLeft) fail("clearing colours with reds up");
      if (!frame.ballsOn().length) fail("nothing on");
    }
    const gained = frame.scores[0] + frame.scores[1] - before.scores[0] - before.scores[1];
    if (gained < 0 || (res.foul && (gained < 4 || gained > 7))) fail(`bad score change ${gained}`);
    for (const b of sim.balls) {
      if (Number.isNaN(b.x + b.y + b.z)) fail("NaN position");
      if (b.state !== REST && b.state < POTTED) fail("ball left moving");
      if (b.onTable && (Math.abs(b.x) > TABLE.HL + 0.03 || Math.abs(b.y) > TABLE.HW + 0.03)) fail(`ball ${b.id} outside table`);
    }
    for (let i = 0; i < 22; i++)
      for (let j = i + 1; j < 22; j++) {
        const a = sim.balls[i];
        const b = sim.balls[j];
        if (a.onTable && b.onTable && Math.hypot(a.x - b.x, a.y - b.y) < 2 * BALL.R - 2e-5) fail(`balls ${i} and ${j} overlap`);
      }
  }
  console.log(
    `${level} frame ${f + 1}: ${frame.scores.join("-")} winner ${frame.winner} ${frame.over ? "" : "(NOT FINISHED)"} shots ${tally.shots}, pots ${tally.pots}/${tally.tries}, safeties ${tally.safety}, fouls ${tally.fouls} (misses ${tally.misses}, free balls ${tally.free}), breaks ${frame.highBreak.join("/")}, think avg ${(tally.think / tally.shots).toFixed(0)} ms max ${tally.maxThink.toFixed(0)} ms`
  );
  if (Object.keys(why).length) console.log("   ", JSON.stringify(why));
}
