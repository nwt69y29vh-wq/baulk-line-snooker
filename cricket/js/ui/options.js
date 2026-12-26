/** options.js: every choice in the menus, in one list. The pages are drawn from
 *  it, so adding an option here (and using it in the game) is all it takes. */
import { LEVELS, OUTFIELDS, PITCHES, TIMES, WEATHERS } from "../config.js";
import { BOWLERS, KINDS, LENGTH_NAMES } from "../game/bowling.js";
import { RUNNING } from "../game/fielding.js";

const list = (o) => Object.entries(o).map(([v, d]) => ({ v, name: d.name, note: d.note }));
const c = (v, name, note) => ({ v, name, note });

const teams = [
  { key: "team", kind: "teams", name: "Bat for" },
  { key: "opponent", kind: "teams", name: "Against" },
  { key: "home", kind: "chips", name: "Played", list: [c("team", "At home"), c("opponent", "Away")], hosts: true },
  { key: "kit", kind: "chips", name: "Kit", list: [c("whites", "Whites"), c("colours", "Colours")] },
  { key: "ball", kind: "chips", name: "Ball", list: [c("auto", "To suit"), c("red", "Red"), c("white", "White"), c("pink", "Pink")] },
];
const ground = [
  { key: "pitch", kind: "cards", name: "Pitch", art: "pitch", list: list(PITCHES) },
  { key: "weather", kind: "cards", name: "Weather", art: "weather", list: list(WEATHERS) },
  { key: "time", kind: "cards", name: "Time", art: "time", list: [c("day", "Day", "High sun"), c("evening", "Evening", "Long shadows"), c("night", "Night", "Under lights")] },
  { key: "wind", kind: "chips", name: "Wind", list: [c("auto", "As forecast"), c("calm", "None"), c("behind", "Down the ground"), c("against", "Back at the batter"), c("left", "To the left"), c("right", "To the right")] },
  { key: "outfield", kind: "chips", name: "Outfield", list: list(OUTFIELDS) },
  { key: "boundary", kind: "chips", name: "Boundaries", list: [c("short", "Short, 60 m"), c("normal", "Normal, 67 m"), c("long", "Long, 75 m")] },
];
const bowling = [
  { key: "bowling", kind: "cards", pair: true, name: "Who bowls", list: [c("random", "A mix", "Pace and spin"), c("pace", "Mostly pace", "Five in six quick"), c("spin", "Mostly spin", "Five in six slow"), ...Object.entries(BOWLERS).map(([v, b]) => c(v, b.name, b.spin ? `${b.kmh[0]} to ${b.kmh[1]} km/h, turning` : `${b.kmh[0]} to ${b.kmh[1]} km/h`))] },
  { key: "field", kind: "chips", name: "Field", list: [c("auto", "Their captain decides"), c("attack", "Attacking"), c("balanced", "Balanced"), c("defend", "On the rope")] },
  { key: "difficulty", kind: "cards", name: "Difficulty", list: list(LEVELS) },
];
export const CUSTOM = [
  { id: "teams", name: "Teams", list: teams },
  { id: "ground", name: "Ground", list: ground },
  { id: "bowling", name: "Bowling", list: bowling },
  { id: "match", name: "Match", list: [
    { key: "overs", kind: "chips", name: "Length", list: [c(1, "1 over"), c(2, "2 overs"), c(5, "5 overs"), c(10, "10 overs"), c(20, "20 overs"), c(0, "Until out")] },
    { key: "wickets", kind: "chips", name: "Wickets in hand", list: [1, 2, 3, 5, 10].map((n) => c(n, String(n))) },
    { key: "target", kind: "target", name: "Target", solo: true },
  ] },
];
export const NETS = [
  { id: "ball", name: "The ball", list: [
    { key: "bowling", kind: "cards", pair: true, name: "Bowler", list: Object.entries(BOWLERS).map(([v, b]) => c(v, b.name, `${b.kmh[0]} to ${b.kmh[1]} km/h`)) },
    { key: "length", kind: "chips", name: "Length", list: [c("any", "Any"), ...Object.entries(LENGTH_NAMES).map(([v, n]) => c(v, n))] },
    { key: "line", kind: "chips", name: "Line", list: [c("any", "Any"), c("leg", "Leg stump"), c("middle", "Middle"), c("off", "Off stump"), c("channel", "Outside off"), c("wide", "Wide")] },
    { key: "kind", kind: "chips", name: "Movement", list: [c("any", "Any"), ...Object.entries(KINDS).map(([v, k]) => c(v, k.name))] },
    { key: "difficulty", kind: "cards", name: "Difficulty", list: list(LEVELS) },
    { key: "field", kind: "chips", name: "Field", list: [c("attack", "Attacking"), c("balanced", "Balanced"), c("defend", "On the rope")] },
  ] },
  { id: "teams", name: "Teams", list: teams },
  { id: "ground", name: "Ground", list: ground },
];
export const SETUP = [
  { id: "play", name: "Batting", list: [
    { key: "hand", kind: "chips", name: "Bats", list: [c("right", "Right-handed"), c("left", "Left-handed")] },
    { key: "difficulty", kind: "cards", name: "Difficulty of quick games", list: list(LEVELS) },
    { key: "clock", kind: "chips", name: "Speed of the ball on screen", list: [c("level", "Set by difficulty"), c("slow", "Half speed"), c("real", "Real time")] },
    { key: "reach", kind: "chips", name: "Swipe length for full power", list: [c("short", "Short"), c("normal", "Normal"), c("long", "Long")] },
    { key: "aim", kind: "chips", name: "To hit straight, swipe", list: [c("seen", "Down, where the ball goes"), c("up", "Up")] },
    { key: "loft", kind: "chips", name: "Hitting in the air", list: [c("power", "Hard swipes go up"), c("button", "With a Loft button")] },
    { key: "feet", kind: "chips", name: "Footwork", list: [c("auto", "Automatic"), c("manual", "Front and back buttons")] },
    { key: "running", kind: "cards", name: "Running between wickets", list: list(RUNNING) },
  ] },
  { id: "help", name: "Aids", list: [
    { key: "marker", kind: "chips", name: "Mark where the ball will pitch", list: [c("auto", "Easy and Medium"), c("on", "Always"), c("off", "Never")] },
    { key: "meter", kind: "switch", name: "Power and direction guide", note: "Drawn under your finger as you swipe" },
    { key: "timing", kind: "switch", name: "Timing verdict", note: "How early or late you were" },
    { key: "vibrate", kind: "switch", name: "Vibration", note: "On contact and on wickets, where the phone allows it" },
    { key: "textSize", kind: "chips", name: "Text size", list: [c("normal", "Normal"), c("large", "Large")] },
    { key: "units", kind: "chips", name: "Speeds in", list: [c("kmh", "km/h"), c("mph", "mph")] },
  ] },
  { id: "camera", name: "Camera", list: [
    { key: "camera", kind: "cards", pair: true, name: "After the shot", list: [c("cinematic", "Full broadcast", "Many angles, slow motion"), c("standard", "Simple", "One camera follows the ball")] },
    { key: "replays", kind: "chips", name: "Replays", list: [c("big", "Boundaries and wickets"), c("always", "Every ball"), c("off", "None")] },
    { key: "shake", kind: "switch", name: "Camera shake", note: "On big hits" },
    { key: "quality", kind: "chips", name: "Picture", list: [c("auto", "Suit this phone"), c("low", "Light"), c("medium", "Medium"), c("high", "Best")] },
  ] },
  { id: "sound", name: "Sound", list: [
    { key: "sound", kind: "switch", name: "Sound" },
    { key: "volume", kind: "slider", name: "Everything" },
    { key: "crowd", kind: "slider", name: "Crowd" },
    { key: "effects", kind: "slider", name: "Bat and ball" },
    { key: "calls", kind: "switch", name: "Spoken calls", note: "Read out in your phone's own voice" },
  ] },
];
export { TIMES };
