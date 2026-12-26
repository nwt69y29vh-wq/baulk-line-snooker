/** words.js: a line for every ball. */
import { SPOT_NAMES } from "./fielding.js";

const name = (k) => SPOT_NAMES[k] || k || "";
/** @returns [plate, sentence] */
export function tell(b) {
  const s = b.stroke;
  const f = b.field;
  const shot = s?.shot.name || "";
  if (b.out) {
    const o = b.out;
    if (o.how === "bowled") return ["OUT", o.playedOn ? `Bowled, off the ${s?.contact?.edge ? "inside edge" : "bat"}` : s ? "Bowled! Through the gate" : "Bowled, not playing a shot"];
    if (o.how === "lbw") return ["OUT", "Leg before wicket"];
    if (o.how === "caught behind") return ["OUT", "Edged, and the keeper takes it"];
    if (o.how === "caught and bowled") return ["OUT", "Caught by the bowler"];
    if (o.how === "caught") return ["OUT", `${shot}, caught at ${name(o.by)}`];
    return ["OUT", `Run out, going for ${f.runs + 1}`];
  }
  if (b.extra === "wide") return ["Wd", "Wide ball, one extra"];
  if (!b.hit) return ["0", b.padded ? (b.lbw?.pitched === "Outside leg" ? "On the pad, pitching outside leg" : `On the pad. ${b.lbw?.impact === "Outside off" ? "Outside the line of off" : b.lbw?.wickets === "Hitting" ? "Not in line" : "Missing the stumps"}`) : s ? "Beaten! Past the bat" : "Left alone, through to the keeper"];
  const edge = b.stroke.contact.grade === "edge";
  if (b.boundary === 6) return ["6", `${edge ? "Off the edge and all the way" : shot}, ${f.metres} m over ${b.region}`];
  if (b.boundary === 4) return ["4", edge ? `Edged, and it runs away past ${b.region}` : `${shot} ${b.region === "straight" ? "back past the bowler" : `through ${b.region}`}`];
  if (f.dropped) return [String(b.runs), `Dropped at ${name(f.dropped)}!`];
  if (b.runs) return [String(b.runs), edge ? `Off the edge to ${name(f.by)}` : `${shot} to ${name(f.by)}`];
  return ["0", edge ? `Edged into the ground, ${name(f.by)} picks up` : `${shot}, straight to ${name(f.by)}`];
}
/** The same, short, for the spoken calls. */
export function call(b, m) {
  if (b.out) return b.out.how === "lbw" ? "That's out! L B W." : `Out! ${b.out.how}.`;
  if (b.boundary === 6) return `Six! ${b.field.metres} metres.`;
  if (b.boundary === 4) return "Four runs!";
  if (b.extra) return "Wide.";
  if (m.target !== null && m.left <= 6 && m.need) return `${b.runs || "No"} run${b.runs === 1 ? "" : "s"}. ${m.need} needed from ${m.left}.`;
  return b.runs ? `${b.runs === 1 ? "One" : b.runs === 2 ? "Two" : "Three"}.` : "";
}
