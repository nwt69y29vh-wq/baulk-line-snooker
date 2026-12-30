/**
 * Whole racks of 8-ball, computer against computer:
 *   node tests/match8.js [level] [racks] [seed]
 * After every stroke the balls, the groups and the rules have to agree.
 */
globalThis.baulkGame = "pool";
const { Sim } = await import("../js/physics/engine.js");
const { rackFrame, occupied } = await import("../js/physics/rack.js");
const { Rack, readShot8 } = await import("../js/rules8.js");
const { PoolAI } = await import("../js/ai8.js");
const { strokeSpeed, TABLE, BALL } = await import("../js/config.js");
const [, , level = "league", racks = "2", seed = "1"] = process.argv;
const pair = level.split("-");
let s = 7919 * Number(seed);
const rng = () => (s = (s * 16807) % 2147483647) / 2147483647;
const ais = [0, 1].map((i) => new PoolAI(pair[i] ?? pair[0], rng));
const wins = [0, 0];
const T = { shots: 0, pots: 0, tried: 0, safeties: 0, fouls: 0, ms: 0, max: 0, why: {}, reasons: {}, runs: 0 };
const check = (ok, what) => {
  if (!ok) throw new Error(what);
};
for (let k = 0; k < Number(racks); k++) {
  const sim = new Sim();
  rackFrame(sim.balls, rng);
  let f = new Rack(sim.balls, k % 2);
  let n = 0;
  while (!f.over && n < 200) {
    const me = f.player;
    const ai = ais[me];
    const t = performance.now();
    const g = ai.plan(sim, f);
    let r;
    let turns = 0;
    do {
      r = g.next();
      if (performance.now() - t > 2500) ai.late = true;
    } while (!r.done && ++turns < 5000);
    const ms = performance.now() - t;
    T.ms += ms;
    T.max = Math.max(T.max, ms);
    const c = r.value;
    if (c.place) {
      check(f.inHand && !occupied(sim.balls, c.place.x, c.place.y, 0), "white put on another ball");
      if (f.inHand === "head") check(c.place.x < TABLE.baulkX, "white not behind the head string");
      sim.balls[0].place(c.place.x, c.place.y);
    }
    check(sim.balls[0].onTable, "no white on the table");
    f.call = c.call;
    f.beginStroke();
    const eight = f.before.onEight;
    sim.events.length = 0;
    sim.time = 0;
    sim.strike(c.angle, strokeSpeed(c.power, c.height), c.side, c.height, c.elev);
    sim.run();
    for (const b of sim.balls) if (b.onTable) check(Math.abs(b.x) < TABLE.HL + 0.03 && Math.abs(b.y) < TABLE.HW + 0.03, "ball through a cushion");
    const shot = readShot8(sim.events, f.before.frozen);
    const j = f.judge(shot);
    n++;
    T.shots++;
    if (c.kind === "pot") T.tried++, (T.pots += j.called ? 1 : 0);
    if (c.kind === "safety") T.safeties++;
    if (j.foul) for (const w of (T.fouls++, j.reasons)) T.reasons[w] = (T.reasons[w] ?? 0) + 1;
    check(f.over || (f.groups[0] === null) === (f.groups[1] === null), "half a group");
    check(!(f.over && f.winner === me && !eight), "won too early");
    if (j.choices && !f.over) {
      const pick = ais[f.player].chooseAfterFoul(sim, f, j);
      check(j.choices.includes(pick), "no such choice");
      const again = f.resolveFoul(pick);
      if (again !== null) {
        rackFrame(sim.balls, rng);
        f = new Rack(sim.balls, again);
      }
    }
    if (!f.over && !f.inHand) check(sim.balls[0].onTable, "white is missing");
  }
  check(f.over, "no end");
  wins[f.winner]++;
  T.why[f.why] = (T.why[f.why] ?? 0) + 1;
  T.runs = Math.max(T.runs, ...f.highBreak);
}
console.log(`${level}: ${wins.join("-")}, shots a rack ${(T.shots / racks).toFixed(1)}, called pots ${T.pots}/${T.tried}, safeties ${T.safeties}, fouls ${T.fouls} ${JSON.stringify(T.reasons)}, best run ${T.runs}, ends ${JSON.stringify(T.why)}, think ${(T.ms / T.shots).toFixed(0)} ms max ${T.max.toFixed(0)}`);
