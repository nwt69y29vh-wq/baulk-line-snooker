/** settings.js: preferences and saved matches, kept in this browser only. */
import { POOL } from "./which.js";

const KEY = "baulkline.settings.v1";
const MATCH = POOL ? "baulkline.match8.v1" : "baulkline.match.v1";

export const DEFAULTS = {
  /* aiming */
  guide: "full", // none | minimal (to the first ball) | standard (a little beyond) | full
  guideWidth: 1, // times the usual thickness
  guideFade: 0.5, // 0 solid to the end, 1 gone almost at once
  guideBright: 0.85, // 0..1
  guideColour: true, // the object ball's line in its own colour
  ghost: true, // the see-through ball where the white will be
  spinBadge: "used", // off | used (only when it is off centre) | always
  meter: "ring", // ring | bar | both
  sensitivity: 1, // of dragging on the table
  invert: false,
  tapAim: true,
  swings: 2, // practice swings before a shot

  /* cameras */
  after: "tv", // tv | top | cue: where a shot is watched from
  closeups: true, // the computer's player seen close to while getting down
  eye: "normal", // low | normal | high: where your head is to begin with
  stand: true, // begin each turn on your feet
  intro: true, // the crane shot that opens a frame
  players: true, // somebody at the table when a television camera is on
  pace: "normal", // full | normal | quick: how long the computer takes to walk round

  /* sound */
  volume: 0.8,
  volBalls: 1,
  volCue: 1,
  volCrowd: 0.8,
  volAmbient: 0.8,
  vibrate: true,

  /* player */
  who: "reid", // reid | jet | cass, or me: as dressed below
  arms: "full", // full | faint | off: your own arms and hands
  hand: "right",
  skin: "tan",
  shirt: "white",
  vest: "navy",
  hair: "auto",

  /* game */
  miss: true,
  speed: "match",
  clock: 30, // seconds a stroke, at 8-ball
  notes: true, // short reminders at the start of a turn

  /* picture */
  quality: "auto",
  bright: 1,
  marks: "natural", // none | light | natural: chalk on the cloth
  blur: true, // the hall out of focus in close-ups
  crowd: true, // people move
  spots: false,

  mode: "ai",
  level: "league",
  rival: "jet", // reid | jet | cass | house
  bestOf: 3,
  me: "", // your name, for the other phone
  p1: "Player 1",
  p2: "Player 2",
  hints: {},
  rev: 4,
};
/** What belongs to the menus and the match rather than to a settings page. */
const NOT_PREFERENCES = ["mode", "level", "rival", "bestOf", "me", "p1", "p2", "hints", "rev"];

const read = (k) => {
  try {
    return JSON.parse(localStorage.getItem(k));
  } catch {
    return null;
  }
};
const write = (k, v) => {
  try {
    if (v === null) localStorage.removeItem(k);
    else localStorage.setItem(k, JSON.stringify(v));
  } catch {
    /* private browsing: play on without saving */
  }
};

export function loadSettings() {
  const old = read(KEY);
  const s = { ...DEFAULTS, ...(old ?? {}) };
  if (old && (old.rev ?? 1) < 4) {
    // Revision 4: finer choices took the place of a few plain switches.
    s.guide = { off: "none", line: "minimal" }[old.assist] ?? "full";
    s.after = old.follow === false ? "cue" : "tv";
    s.arms = old.arms === false ? "off" : "full";
    if (old.crowd === false) s.volCrowd = 0;
    delete s.assist;
    delete s.follow;
    s.rev = 4;
  }
  return s;
}
/** Put some or all preferences back as they came. */
export function resetSettings(s, keys = Object.keys(DEFAULTS)) {
  for (const k of keys) if (!NOT_PREFERENCES.includes(k)) s[k] = DEFAULTS[k];
}
export const saveSettings = (s) => write(KEY, s);
export const loadMatch = () => read(MATCH);
export const saveMatch = (m) => write(MATCH, m);
