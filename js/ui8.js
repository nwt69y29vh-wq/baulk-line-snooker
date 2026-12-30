/**
 * ui8.js: what the screen shows at 8-ball and nowhere else: a shot clock for
 * each player, whose balls are left, and the pocket that has been named.
 */
import { EIGHT, TABLE, hexOf, isStripe } from "./config.js";
import { POCKETS } from "./physics/geometry.js";
import { PHASE8 } from "./rules8.js";
import { CHOICES, LAYOUTS8, kindName } from "./pool.js";

const $ = (id) => document.getElementById(id);
const make = (tag, cls = "", text = "") => Object.assign(document.createElement(tag), { className: cls, textContent: text });

/** A pool ball, small: its colour, its stripe, and its number if there is room. */
export function chip(id, number = false) {
  const b = make("i", `chip${isStripe(id) ? " stripe" : ""}`);
  b.style.setProperty("--c", hexOf(id));
  if (number) b.append(make("b", "", String(id)));
  return b;
}

export class Pool {
  constructor(ui) {
    this.ui = ui;
    const { game } = ui;
    const now = $("n8-now");
    const pick = $("n8-pick");
    now.onclick = () => this.open(pick.hidden);
    // A small table, the way it lies in the overhead view.
    const mini = $("n8-table");
    this.spots = POCKETS.map((p) => {
      const b = make("button");
      b.style.left = `${(50 * (TABLE.HL - Math.sign(p.x) * TABLE.HL)) / TABLE.HL}%`;
      b.style.top = `${(50 * (Math.sign(p.y) * TABLE.HW + TABLE.HW)) / TABLE.HW}%`;
      b.onclick = () => {
        game.namePocket(p.id);
        this.open(false);
      };
      mini.append(b);
      return b;
    });
    $("n8-safe").onclick = () => {
      game.playSafe();
      this.open(false);
    };
  }

  open(on) {
    $("n8-pick").hidden = !on;
    $("n8-now").setAttribute("aria-expanded", String(on));
    if (!on) return;
    this.ui.closePanels();
    this._mini();
  }

  /** A pocket in words, as the player at the table sees it now. */
  where(id) {
    const p = POCKETS[id];
    const { view } = this.ui;
    if (view.rig.view === "top") {
      // From above, as it lies on the screen: the head of the table is on the
      // right, or at the bottom if the phone is upright.
      const [dx, dy] = view.rig.portrait ? [-p.y, -p.x] : [-p.x, p.y];
      const up = dy > 0 ? "bottom" : "top";
      const side = dx > 0 ? "right" : "left";
      if (p.type !== "middle") return `${up} ${side}`;
      return Math.abs(dx) > Math.abs(dy) ? `middle ${side}` : `${up} middle`;
    }
    const a = this.ui.game.aim.angle;
    const along = Math.abs(Math.cos(a)) >= Math.abs(Math.sin(a));
    const [ux, uy] = along ? [Math.sign(Math.cos(a)), 0] : [0, Math.sign(Math.sin(a))];
    const far = p.x * ux + p.y * uy;
    const left = p.y * ux - p.x * uy;
    const [f, s] = [far > 0 ? "far" : "near", left > 0 ? "left" : "right"];
    return p.type === "middle" ? `${along ? s : f} middle` : `${f} ${s}`;
  }

  /** The balls on the little table, the way they lie on the large one. */
  _mini() {
    const { sim } = this.ui.game;
    this.dots?.forEach((d) => d.remove());
    this.dots = sim.balls
      .filter((b) => b.onTable)
      .map((b) => {
        const d = b.id ? chip(b.id) : make("i", "chip");
        if (!b.id) d.style.setProperty("--c", "#fff");
        d.style.left = `${50 - (50 * b.x) / TABLE.HL}%`;
        d.style.top = `${50 + (50 * b.y) / TABLE.HW}%`;
        return d;
      });
    $("n8-table").prepend(...this.dots);
  }

  /** What is called at the moment. */
  called() {
    const { game } = this.ui;
    const f = game.frame;
    const on = !!f?.mustCall && game.human && game.state === "aim";
    $("name8").hidden = !on;
    if (!on) return this.open(false);
    const { call } = f;
    const now = $("n8-now");
    const key = JSON.stringify([call, game.pocket, call?.pocket >= 0 && this.where(call.pocket)]);
    if (key === this.key) return;
    this.key = key;
    const say = make("span");
    if (call?.safe) say.append("Safety");
    else if (call) say.append(chip(call.ball, true), make("i", "to"), this.where(call.pocket));
    else say.append("No pocket named");
    now.replaceChildren(say, make("i", "more"));
    now.classList.toggle("fixed", game.pocket !== null || !!call?.safe);
    this.spots.forEach((b, i) => {
      b.setAttribute("aria-label", `Pocket: ${this.where(i)}`);
      b.setAttribute("aria-pressed", String(!!call && !call.safe && call.pocket === i));
    });
    $("n8-safe").setAttribute("aria-pressed", String(!!call?.safe));
  }

  /** The two clocks. The one that runs is lit, and red for the last seconds. */
  clock() {
    const { game } = this.ui;
    const f = game.frame;
    if (!f) return;
    const c = game.clock8;
    const all = game.allowed;
    for (const i of [0, 1]) {
      const el = $("pts" + i);
      const mine = f.player === i && !f.over;
      const s = mine && c ? Math.ceil(c.left) : all;
      el.textContent = all ? s : "";
      el.classList.toggle("runs", mine && !!c);
      el.classList.toggle("late", mine && !!c && s <= 10);
      el.style.setProperty("--k", mine && c ? c.left / all : 1);
    }
  }

  /** Whose balls are left, under each name. */
  board() {
    const { game } = this.ui;
    const f = game.frame;
    if (!f) return;
    for (const i of [0, 1]) {
      const g = f.groups[i];
      const run = $("run" + i);
      const on = $("s" + i).querySelector(".on");
      on.className = "on ball";
      on.style.background = !g ? "conic-gradient(#f2b705 0 25%,#1546a8 0 50%,#c4161c 0 75%,#0a6b3c 0)" : f.onEight(i) ? hexOf(EIGHT) : g === "solid" ? "#c4161c" : "linear-gradient(#e9e3d3 27%,#c4161c 27% 73%,#e9e3d3 73%)";
      if (!g) {
        run.replaceChildren();
        continue;
      }
      const ids = g === "solid" ? [1, 2, 3, 4, 5, 6, 7] : [9, 10, 11, 12, 13, 14, 15];
      const row = make("span");
      for (const id of [...ids, EIGHT]) {
        const q = chip(id);
        if (!f.balls[id].onTable) q.classList.add("down");
        row.append(q);
      }
      const word = make("em", "", kindName[g]);
      run.replaceChildren(...(i ? [row, word] : [word, row]));
    }
    $("left").textContent = f.phase === PHASE8.BREAK ? "Break" : f.phase === PHASE8.OPEN ? "Open table" : "";
    this.clock();
    this.called();
  }

  /** Announce what the referee has decided. */
  ruling(r) {
    const { ui } = this;
    const { game } = ui;
    const f = game.frame;
    if (r.frameOver) {
      if (f.why && f.winner !== r.striker) ui.call("Rack lost", `${f.why}.`, true);
    } else if (r.foul) {
      const who = game.name(f.player);
      const hand = f.inHand === "any" ? `Ball in hand for ${who === "You" ? "you" : who}.` : f.inHand === "head" ? `${who === "You" ? "You have" : `${who} has`} the white behind the head string.` : "";
      ui.call(r.reasons[0] === "Out of time" ? "Time" : "Foul", `${r.reasons.join(". ")}. ${r.choices ? "" : hand}`, true);
    } else if (r.groups) ui.call(kindName[r.groups], `${game.name(r.striker)} ${game.name(r.striker) === "You" ? "play" : "plays"} the ${r.groups === "solid" ? "solids, 1 to 7" : "stripes, 9 to 15"}`);
    else if (r.notes?.length) ui.call(r.notes[0]);
    ui.refresh();
  }

  /** After a break that needs a decision. */
  ask(r) {
    const { ui } = this;
    const { game } = ui;
    const why = r.foul ? r.reasons.join(". ") : r.notes[0] ?? "";
    const them = game.name(1 - game.frame.player);
    ui.sheet(r.foul ? "Foul on the break" : "The break", `${why}. What would you like to do?`, r.choices.map((c) => [CHOICES[c].replace("they break", `${them === "You" ? "you break" : `${them} breaks`}`), () => game.decide(c)]));
  }

  /** Rows for the information panel. */
  info() {
    const { game } = this.ui;
    const f = game.frame;
    const m = game.match;
    const l = f.log[f.log.length - 1];
    const rows = [["Balls on", f.phase === PHASE8.GROUPS ? (f.onEight() ? "The 8" : kindName[f.groups[f.player]]) : f.phase === PHASE8.OPEN ? "Any but the 8" : "Break"]];
    for (const i of [0, 1]) if (f.groups[i]) rows.push([game.name(i), f.onEight(i) ? "only the 8" : `${f.left(f.groups[i]).length} to go`]);
    if (game.allowed) rows.push(["Shot clock", `${game.allowed} seconds`]);
    rows.push(["Best runs", `${f.highBreak[0]} and ${f.highBreak[1]}`]);
    const last = l?.reasons ? (l.foul ? `Last shot: foul. ${l.reasons.join(". ")}.` : `Last shot: ${l.called ? "made as called" : l.potted.length ? "nothing that was called" : "nothing down"}.`) : "";
    return { title: m.bestOf > 1 ? `Rack ${m.number}, best of ${m.bestOf}` : "Single rack", rows, last };
  }
}
export { LAYOUTS8 };
