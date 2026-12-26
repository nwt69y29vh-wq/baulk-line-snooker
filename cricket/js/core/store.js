/** store.js: what is remembered between visits. Works without storage too. */
const KEY = "middle-stump.v1";
let mem = {};
try {
  mem = JSON.parse(localStorage.getItem(KEY) || "{}") || {};
} catch {
  mem = {};
}
const save = () => {
  try {
    localStorage.setItem(KEY, JSON.stringify(mem));
  } catch {
    /* private window, or storage is off: the game still plays */
  }
};

/** Everything under Settings. */
export const SETTINGS = {
  difficulty: "medium", hand: "right", reach: "normal", loft: "power", feet: "auto", running: "safe",
  marker: "auto", meter: true, timing: true, clock: "level",
  camera: "cinematic", height: "standard", replays: "big", shake: true,
  quality: "auto", units: "kmh", sound: true, volume: 0.8, crowd: 0.8, effects: 0.9, calls: false, vibrate: true, textSize: "normal",
};
/** Everything under Custom match. */
export const MATCH = {
  team: "ind", opponent: "aus", home: "team", pitch: "hard", weather: "clear", time: "day", outfield: "normal", bowling: "random", field: "auto", difficulty: "medium", overs: 2, wickets: 3, target: "chase", kit: "whites", ball: "auto", wind: "auto", boundary: "normal",
};
/** Everything under Practice. */
export const PRACTICE = { team: "ind", opponent: "aus", home: "team", pitch: "hard", weather: "clear", time: "day", outfield: "normal", bowling: "medium", difficulty: "easy", length: "any", line: "any", kind: "any", field: "balanced", kit: "whites", ball: "auto", wind: "auto", boundary: "normal" };

const known = (def, got) => {
  const o = { ...def };
  for (const k in def) if (got && k in got && typeof got[k] === typeof def[k]) o[k] = got[k];
  return o;
};
export const settings = known(SETTINGS, mem.settings);
export const custom = known(MATCH, mem.custom);
export const practice = known(PRACTICE, mem.practice);
export const records = { balls: 0, runs: 0, fours: 0, sixes: 0, outs: 0, innings: 0, best: 0, longest: 0, survival: 0, survivalBalls: 0, wins: 0, played: 0, perfect: 0, ...(mem.records || {}) };
/** World tour: which stop is open, and stars won at each. */
export const tour = { stop: 0, stars: [], team: "ind", ...(mem.tour || {}) };

export function keep() {
  mem = { ...mem, settings, custom, practice, records, tour };
  save();
}
export const seen = (what) => !!mem.seen?.[what];
export function mark(what) {
  mem.seen = { ...(mem.seen || {}), [what]: true };
  save();
}
export function forget() {
  Object.assign(records, { balls: 0, runs: 0, fours: 0, sixes: 0, outs: 0, innings: 0, best: 0, longest: 0, survival: 0, survivalBalls: 0, wins: 0, played: 0, perfect: 0 });
  Object.assign(tour, { stop: 0, stars: [] });
  keep();
}
export function resetSettings() {
  Object.assign(settings, SETTINGS);
  keep();
}
