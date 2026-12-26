/**
 * match.js: the state of a game: whose innings, the score, the target, and
 * when it is over. Knows nothing about graphics or physics.
 */
import { LEVELS, PITCHES, WEATHERS } from "../config.js";
import { TEAMS, TEAM_KEYS } from "./teams.js";

/** Ten stops, each in the host's own conditions. */
export const TOUR = [
  { host: "ned", pitch: "slow", weather: "overcast", time: "day", outfield: "normal", bowling: "pace", level: "easy", overs: 1, wickets: 2, target: 7, line: "A gentle start on a club ground" },
  { host: "zim", pitch: "hard", weather: "clear", time: "day", outfield: "normal", bowling: "random", level: "easy", overs: 2, wickets: 2, target: 16, line: "High and dry: the ball carries" },
  { host: "ire", pitch: "green", weather: "overcast", time: "day", outfield: "slow", bowling: "pace", level: "easy", overs: 2, wickets: 2, target: 18, line: "It will seam, and the grass is long" },
  { host: "ban", pitch: "slow", weather: "humid", time: "evening", outfield: "normal", bowling: "spin", level: "medium", overs: 2, wickets: 3, target: 16, line: "Spin from both ends" },
  { host: "nzl", pitch: "green", weather: "windy", time: "day", outfield: "fast", bowling: "pace", level: "medium", overs: 2, wickets: 3, target: 20, line: "Mind which way the wind blows" },
  { host: "sri", pitch: "dusty", weather: "humid", time: "day", outfield: "normal", bowling: "spin", level: "medium", overs: 3, wickets: 3, target: 25, line: "It turns from the first over" },
  { host: "rsa", pitch: "hard", weather: "clear", time: "evening", outfield: "fast", bowling: "pace", level: "medium", overs: 3, wickets: 3, target: 32, line: "Pace and bounce under the mountain" },
  { host: "eng", pitch: "green", weather: "overcast", time: "day", outfield: "normal", bowling: "pace", level: "hard", overs: 3, wickets: 3, target: 27, line: "Cloud cover and a new ball" },
  { host: "aus", pitch: "hard", weather: "clear", time: "night", outfield: "fast", bowling: "random", level: "hard", overs: 4, wickets: 4, target: 38, line: "Under lights, in front of a full house" },
  { host: "ind", pitch: "dry", weather: "clear", time: "night", outfield: "fast", bowling: "random", level: "hard", overs: 5, wickets: 4, target: 50, line: "The final" },
];

/** What a side ought to get, by difficulty and pitch. */
export function par(o, luck = Math.random) {
  const rate = { easy: 8.6, medium: 8.8, hard: 8.2 }[o.difficulty];
  const p = { hard: 1.08, green: 0.95, dry: 0.95, slow: 0.86, dusty: 0.88, wet: 0.85 }[o.pitch] || 1;
  const f = { fast: 1.06, normal: 1, slow: 0.93 }[o.outfield] || 1;
  const n = o.overs || 3;
  const w = Math.min(1, 0.62 + 0.13 * (o.wickets || 10));
  return Math.max(4, Math.round(rate * n * p * f * w * (0.86 + 0.28 * luck())));
}

/** Random but sensible conditions for a quick game. */
export function surprise(luck) {
  const team = luck.pick(TEAM_KEYS.slice(0, 10));
  let opponent = team;
  while (opponent === team) opponent = luck.pick(TEAM_KEYS.slice(0, 12));
  return {
    team, opponent, home: luck() < 0.5 ? "team" : "opponent", pitch: luck.pick(Object.keys(PITCHES)), weather: luck.pick(["clear", "clear", ...Object.keys(WEATHERS)]), time: luck.pick(["day", "evening", "night"]),
    outfield: luck.pick(["fast", "normal", "normal", "slow"]), bowling: luck.pick(["random", "random", "pace", "spin"]), overs: 2, wickets: 3, target: "chase", kit: luck() < 0.6 ? "whites" : "colours", ball: "auto", wind: "auto", field: "auto", boundary: "normal",
  };
}

const innings = (team, name) => ({ team, name, runs: 0, wickets: 0, legal: 0, balls: [], fours: 0, sixes: 0, extras: 0, best: 0, over: false,
  // the two at the wicket, which of them has the strike, and who comes next
  pair: [{ who: 0, runs: 0, balls: 0 }, { who: 1, runs: 0, balls: 0 }], on: 0, next: 2,
  get bat() {
    return this.pair[this.on];
  },
});

export class Match {
  /**
   * @param {string} mode  quick | custom | practice | survival | tour | duel
   * @param {object} o     the options chosen (see core/store.js)
   */
  constructor(mode, o, luck = Math.random) {
    this.mode = mode;
    this.o = { ...o };
    this.level = LEVELS[o.difficulty];
    this.overs = mode === "practice" ? 0 : mode === "survival" ? 0 : +o.overs || 0;
    this.wickets = mode === "practice" ? Infinity : mode === "survival" ? 1 : +o.wickets || 1;
    this.target = null;
    if (mode === "tour") this.target = o.target;
    else if (mode === "quick" || mode === "custom") {
      if (o.target === "chase" && this.overs) this.target = par(o, luck) + 1;
      else if (Number(o.target) > 0) this.target = Number(o.target);
    }
    this.innings = mode === "duel" ? [innings(o.team, "Player 1"), innings(o.opponent, "Player 2")] : [innings(o.team, TEAMS[o.team].name)];
    this.turn = 0;
    this.done = false;
  }
  get now() {
    return this.innings[this.turn];
  }
  get batting() {
    return this.now.team;
  }
  get bowlingSide() {
    return this.mode === "duel" ? this.innings[1 - this.turn].team : this.o.opponent;
  }
  /** Balls into the current over. */
  get inOver() {
    return this.now.legal % 6;
  }
  get oversText() {
    return `${Math.floor(this.now.legal / 6)}.${this.now.legal % 6}`;
  }
  get left() {
    return this.overs ? this.overs * 6 - this.now.legal : Infinity;
  }
  get need() {
    return this.target === null ? null : Math.max(0, this.target - this.now.runs);
  }
  /** Survival gets harder as it goes on. */
  get levelNow() {
    if (this.mode !== "survival") return this.level;
    const k = Math.min(1, this.now.legal / 36);
    const [a, b] = [LEVELS.easy, LEVELS.hard];
    const l = { ...a };
    for (const n of ["clock", "window", "hands", "aim", "pace", "move", "catch", "run", "bad"]) l[n] = a[n] + (b[n] - a[n]) * k;
    l.spot = k < 0.5;
    return l;
  }
  /** Which bowler from the attack bowls this over. */
  get over() {
    return Math.floor(this.now.legal / 6);
  }
  /** The last few balls, for the bowler to think about. */
  get history() {
    return this.now.balls.slice(-6);
  }
  /**
   * Write a ball into the book.
   * @param {object} b  from umpire.rule
   * @returns what it led to: { over, wicket, innings, match, landmark }
   */
  record(b) {
    const i = this.now;
    const e = { runs: b.runs, out: b.out ? b.out.how : null, extra: b.extra, boundary: b.boundary, over: Math.floor(i.legal / 6) };
    const before = i.bat.runs;
    i.balls.push(e);
    i.runs += b.runs;
    if (b.extra) i.extras += b.runs;
    else {
      i.legal++;
      i.bat.balls++;
      i.bat.runs += b.runs;
    }
    if (b.boundary === 4) i.fours++;
    if (b.boundary === 6) i.sixes++;
    const r = { over: false, wicket: !!b.out, innings: false, match: false, landmark: 0 };
    for (const m of [50, 100, 150, 200]) if (before < m && i.bat.runs >= m) r.landmark = m;
    if (b.out) {
      i.wickets++;
      i.best = Math.max(i.best, i.bat.runs);
      if (this.mode !== "practice") i.pair[i.on] = { who: i.next++ % 11, runs: 0, balls: 0 };
    }
    r.over = !b.extra && i.legal % 6 === 0;
    // They change ends when they cross, and stay put when the bowling changes.
    if (this.mode !== "practice" && !b.out && !b.extra && !b.boundary && b.runs % 2) i.on = 1 - i.on;
    if (this.mode !== "practice" && r.over) i.on = 1 - i.on;
    if (this.mode === "practice") return r;
    const won = this.target !== null && i.runs >= this.target;
    if (i.wickets >= this.wickets || (this.overs && i.legal >= this.overs * 6) || won) {
      i.over = true;
      r.innings = true;
      if (this.mode === "duel" && this.turn === 0) this.target = i.runs + 1;
      else {
        r.match = true;
        this.done = true;
      }
    }
    return r;
  }
  nextInnings() {
    this.turn = 1;
  }
  /** Result in words, once done. */
  verdict() {
    const i = this.now;
    const wkts = (n) => `${n} wicket${n === 1 ? "" : "s"}`;
    if (this.mode === "duel") {
      const [a, b] = this.innings;
      if (b.runs >= this.target) return { won: true, title: "Player 2 wins", line: `by ${wkts(this.wickets - b.wickets)}` };
      if (b.runs === a.runs) return { won: false, title: "Match tied", line: "Nothing between you" };
      return { won: true, title: "Player 1 wins", line: `by ${a.runs - b.runs} run${a.runs - b.runs === 1 ? "" : "s"}` };
    }
    if (this.mode === "survival") return { won: true, title: `${i.runs} run${i.runs === 1 ? "" : "s"}`, line: `You lasted ${i.legal} ball${i.legal === 1 ? "" : "s"}` };
    const name = TEAMS[i.team].name;
    if (this.target === null) return { won: true, title: `${i.runs}/${i.wickets}`, line: `${name} in ${this.oversText} overs` };
    if (i.runs >= this.target) return { won: true, title: `${name} win`, line: this.overs && this.left ? `with ${wkts(this.wickets - i.wickets)} and ${this.left} ball${this.left === 1 ? "" : "s"} to spare` : `by ${wkts(this.wickets - i.wickets)}` };
    if (i.runs === this.target - 1) return { won: false, title: "Match tied", line: "One run short" };
    const by = this.target - 1 - i.runs;
    return { won: false, title: `${TEAMS[this.o.opponent].name} win`, line: `by ${by} run${by === 1 ? "" : "s"}` };
  }
  /** Tour stars: getting there, with wickets in hand, with balls to spare. */
  stars() {
    const i = this.now;
    if (this.target === null || i.runs < this.target) return 0;
    return 1 + (i.wickets <= Math.floor(this.wickets / 2) ? 1 : 0) + (this.left >= Math.ceil(this.overs * 6 * 0.15) ? 1 : 0);
  }
}
