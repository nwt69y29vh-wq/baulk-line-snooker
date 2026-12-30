/**
 * ui.js: scoreboard, thumb controls, menus and messages. Reads from the
 * game and calls its methods; holds no rules or physics of its own.
 */
import { POOL } from "./which.js";
import { COLOURS, hexOf, isRed, nameOf, strokeSpeed, valueOf } from "./config.js";
import { PHASE } from "./rules.js";
import { LAYOUTS } from "./game.js";
import { saveSettings, loadMatch } from "./settings.js";
import { VIEWS } from "./render/camera.js";
import { Options } from "./options.js";
import { Lobby } from "./lobby.js";
import { Pool, chip } from "./ui8.js";

const $ = (id) => document.getElementById(id);
const DEG = 180 / Math.PI;
const PANELS = ["aim", "info", "spin", "power"];
const signed = (v, d = 2) => `${v < -0.0004 ? "−" : ""}${Math.abs(v).toFixed(d)}`;

/** Wire a group of buttons as a single choice. */
function choice(el, get, set) {
  const paint = () =>
    el.querySelectorAll("button").forEach((b) => b.setAttribute("aria-checked", String(b.dataset.v === String(get()))));
  el.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    set(b.dataset.v);
    paint();
  });
  paint();
  return paint;
}

/** Repeat while held, speeding up slightly. */
function hold(btn, fn) {
  let timer = 0;
  const stop = () => clearTimeout(timer);
  btn.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    btn.setPointerCapture?.(e.pointerId);
    let wait = 320;
    const go = () => {
      fn();
      timer = setTimeout(go, wait);
      wait = Math.max(45, wait * 0.72);
    };
    go();
  });
  for (const t of ["pointerup", "pointercancel", "lostpointercapture"]) btn.addEventListener(t, stop);
  btn.addEventListener("click", (e) => {
    if (e.detail === 0) fn(); // keyboard activation
  });
}

function dragOn(el, { start, move, end }) {
  let last = null;
  el.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    el.focus?.({ preventScroll: true });
    el.setPointerCapture?.(e.pointerId);
    last = { x: e.clientX, y: e.clientY, id: e.pointerId };
    start?.(e);
  });
  el.addEventListener("pointermove", (e) => {
    if (!last || e.pointerId !== last.id) return;
    move(e, e.clientX - last.x, e.clientY - last.y);
    last.x = e.clientX;
    last.y = e.clientY;
  });
  const stop = (e) => {
    if (!last) return;
    last = null;
    end?.(e);
  };
  el.addEventListener("pointerup", stop);
  el.addEventListener("pointercancel", stop);
}

export class UI {
  constructor(game, view, sound, settings) {
    Object.assign(this, { game, view, sound, settings });
    this.dragSpeed = 1;
    this.fine = 0; // running total shown on the dial, degrees
    this.open = null;
    this.layout = "full";
    this._stack();
    this._panels();
    this._corner();
    if (POOL) {
      this.pool = new Pool(this);
      for (const e of document.querySelectorAll("[data-pool]")) e.textContent = e.dataset.pool;
    }
    this._menus();
    this._settings();
    this._practice();
    this.controls();
  }

  save() {
    saveSettings(this.settings);
  }

  /* -------------------------------------------------------- the rail */

  /**
   * Each button toggles its panel when tapped. Pressing and sliding adjusts
   * the value directly, so a thumb can set power in one movement.
   */
  _stack() {
    const slide = {
      aim: (dx, dy) => this.fineTurn((dx - dy) * 0.02),
      spin: (dx, dy) => this.game.setTip(this.game.aim.side + dx * 0.008, this.game.aim.height - dy * 0.008),
      power: (dx, dy) => this.game.setPower(this.game.aim.power - dy * 0.0045),
      info: () => {},
    };
    for (const k of PANELS) {
      const b = $("t-" + k);
      let moved = 0;
      dragOn(b, {
        start: () => (moved = 0),
        move: (e, dx, dy) => {
          moved += Math.abs(dx) + Math.abs(dy);
          if (moved < 9 || k === "info") return;
          if (this.open !== k) this.toggle(k, true);
          slide[k](dx, dy);
        },
        end: () => {
          if (moved < 9) this.toggle(k);
        },
      });
      // Keyboards and screen readers click without a pointer.
      b.addEventListener("click", (e) => {
        if (e.detail === 0) this.toggle(k);
      });
    }
  }

  toggle(k, force) {
    const show = force ?? this.open !== k;
    this.open = show ? k : null;
    for (const p of PANELS) {
      $("p-" + p).hidden = p !== this.open;
      $("t-" + p).setAttribute("aria-expanded", String(p === this.open));
    }
    if (this.open === "info") this.info();
    if (this.open === "aim") this.drawDial();
    // Overhead, the table moves over so that nothing covers it.
    if (this.view.rig.view === "top") this.layoutMargins();
  }
  closePanels() {
    this.toggle(null, false);
  }

  /** Fine aim, in degrees; positive turns to the right. */
  fineTurn(deg) {
    if (!this.game.canAim) return;
    this.game.turnAim(-deg / DEG);
    this.fine += deg;
    this.drawDial();
  }

  _panels() {
    dragOn($("dial"), { move: (e, dx, dy) => this.fineTurn(dx * 0.012) });
    $("dial").addEventListener("keydown", (e) => {
      const d = { ArrowLeft: -0.02, ArrowDown: -0.02, ArrowRight: 0.02, ArrowUp: 0.02 }[e.key];
      if (!d) return;
      e.stopPropagation();
      this.fineTurn(d);
    });
    hold($("aim-l"), () => this.fineTurn(-0.02));
    hold($("aim-r"), () => this.fineTurn(0.02));
    const speeds = [[1, "Normal"], [0.2, "Slow"], [0.05, "Slowest"]];
    const paint = () => ($("drag-speed").textContent = speeds.find(([v]) => v === this.dragSpeed)[1]);
    $("drag-speed").onclick = () => {
      const i = speeds.findIndex(([v]) => v === this.dragSpeed);
      this.dragSpeed = speeds[(i + 1) % speeds.length][0];
      paint();
      this.note({ 1: "Dragging the table aims at normal speed", 0.2: "Dragging the table aims slowly", 0.05: "Dragging the table aims at its slowest" }[this.dragSpeed]);
    };
    paint();

    const ball = $("tip-ball");
    const place = (e) => {
      const r = ball.getBoundingClientRect();
      const k = 2 / r.width;
      this.game.setTip((e.clientX - r.left - r.width / 2) * k, -(e.clientY - r.top - r.height / 2) * k);
    };
    // It goes to the thumb, then moves at half its pace: finer, and in sight.
    dragOn(ball, {
      start: place,
      move: (e, dx, dy) => {
        const k = 1 / ball.clientWidth;
        this.game.setTip(this.game.aim.side + dx * k, this.game.aim.height - dy * k);
      },
    });
    ball.addEventListener("keydown", (e) => {
      const d = { ArrowLeft: [-0.04, 0], ArrowRight: [0.04, 0], ArrowUp: [0, 0.04], ArrowDown: [0, -0.04] }[e.key];
      if (!d) return;
      e.stopPropagation();
      this.game.setTip(this.game.aim.side + d[0], this.game.aim.height + d[1]);
    });
    $("spin-reset").onclick = () => {
      this.game.setTip(0, 0);
      this.game.setElevation(0);
    };
    const elev = $("elev-in");
    const lift = (e) => {
      const r = elev.getBoundingClientRect();
      this.game.setElevation(((r.bottom - e.clientY) / r.height) * (60 / DEG));
    };
    dragOn(elev, { start: lift, move: lift });
    elev.addEventListener("keydown", (e) => {
      const d = { ArrowUp: 1, ArrowDown: -1 }[e.key];
      if (!d) return;
      e.stopPropagation();
      this.game.setElevation(this.game.aim.elev + d / DEG);
    });

    const meter = $("meter");
    dragOn(meter, {
      start: (e) => {
        const r = meter.getBoundingClientRect();
        this.game.setPower(1 - (e.clientY - r.top) / r.height);
      },
      move: (e, dx, dy) => this.game.setPower(this.game.aim.power - dy / meter.clientHeight),
    });
    meter.addEventListener("keydown", (e) => {
      const d = { ArrowUp: 0.01, ArrowDown: -0.01 }[e.key];
      if (!d) return;
      e.stopPropagation();
      this.game.setPower(this.game.aim.power + d);
    });
    // The same on the right of the picture, for those who like a bar.
    const bar = $("bar");
    const pull = (e) => {
      const r = bar.getBoundingClientRect();
      this.game.setPower(1 - (e.clientY - r.top) / r.height);
    };
    dragOn(bar, { start: pull, move: pull });
    bar.addEventListener("keydown", (e) => {
      const d = { ArrowUp: 0.01, ArrowDown: -0.01 }[e.key];
      if (!d) return;
      e.stopPropagation();
      this.game.setPower(this.game.aim.power + d);
    });
    $("badge").onclick = () => this.toggle("spin");
    hold($("pow-up"), () => this.game.setPower(Math.round(this.game.aim.power * 100 + 1) / 100));
    hold($("pow-dn"), () => this.game.setPower(Math.round(this.game.aim.power * 100 - 1) / 100));
    $("strike").onclick = () => {
      this.sound.unlock();
      this.game.shoot();
    };
  }

  drawDial() {
    const c = $("dial");
    const g = c.getContext("2d");
    const { width: w, height: h } = c;
    g.clearRect(0, 0, w, h);
    const step = 26; // px per 0.1 degree
    const off = -(this.fine / 0.1) * step;
    const first = Math.floor((-w / 2 - off) / step) - 1;
    for (let i = first; i < first + w / step + 3; i++) {
      const x = w / 2 + off + i * step;
      const edge = 1 - Math.abs(x - w / 2) / (w / 2);
      if (edge <= 0) continue;
      const major = i % 5 === 0;
      g.fillStyle = `rgba(245,247,244,${(0.25 + 0.75 * edge) * (major ? 0.95 : 0.5)})`;
      const t = major ? h * 0.56 : h * 0.3;
      g.fillRect(x - (major ? 1.5 : 1), h - t, major ? 3 : 2, t);
    }
    g.fillStyle = "#f6cf4c";
    g.fillRect(w / 2 - 2.5, 0, 5, h);
    $("aim-read").textContent = `${signed(this.fine)}°`;
    c.setAttribute("aria-valuenow", this.fine.toFixed(2));
  }

  /** Repaint everything that reflects the current stroke. */
  controls() {
    const { aim, cue } = this.game;
    const pct = Math.round(aim.power * 100);
    $("mini-power").style.height = `${pct}%`;
    $("mini-power-n").textContent = pct;
    $("meter-fill").style.height = `${aim.power * 100}%`;
    $("meter").setAttribute("aria-valuenow", pct);
    $("power-read").textContent = pct;
    $("power-speed").textContent = `${strokeSpeed(aim.power, cue.height).toFixed(1)} m/s`;
    $("strike-arc").style.strokeDashoffset = 283 * (1 - aim.power);
    const { meter, spinBadge } = this.settings;
    $("hud").dataset.meter = meter;
    $("bar").setAttribute("aria-valuenow", pct);
    $("bar").style.setProperty("--p", `${pct}%`);
    $("bar-n").textContent = pct;

    const at = (el, s, h) => {
      el.style.left = `${50 + s * 50}%`;
      el.style.top = `${50 - h * 50}%`;
    };
    at($("tip"), aim.side, aim.height);
    at($("tip-real"), cue.side, cue.height);
    $("tip-real").style.opacity = cue.limited ? 1 : 0;
    const mini = $("mini-tip");
    mini.setAttribute("cx", 16 + aim.side * 13);
    mini.setAttribute("cy", 16 - aim.height * 13);
    const text = cue.limited ? "Cushion raises the tip" : spinName(aim.side, aim.height);
    $("spin-read").textContent = text;
    // The large indicator: out of the way until there is something to say.
    const plain = Math.hypot(cue.side, cue.height) < 0.05 && cue.elev < 0.2;
    $("badge").hidden = spinBadge === "off" || (spinBadge === "used" && plain);
    at($("badge").firstElementChild, cue.side, cue.height);
    $("badge").setAttribute("aria-label", `Spin: ${text}`);
    $("tip-ball").setAttribute("aria-valuetext", text);
    const deg = Math.round(cue.elev * DEG);
    $("elev-read").textContent = `${deg}°`;
    $("elev-in").firstElementChild.style.height = `${Math.min(100, (cue.elev * DEG) / 0.6)}%`;
    $("elev-in").setAttribute("aria-valuenow", deg);
  }

  info() {
    if ($("p-info").hidden) return;
    const { game } = this;
    const f = game.frame;
    const rows = [];
    let last = "";
    if (f && POOL) {
      const s = this.pool.info();
      $("info-title").textContent = s.title;
      rows.push(...s.rows);
      last = s.last;
    } else if (f) {
      const [a, b] = f.scores;
      const lead = Math.abs(a - b);
      const behind = a === b ? null : a < b ? 0 : 1;
      $("info-title").textContent =
        game.match.bestOf > 1 ? `Frame ${game.match.number}, best of ${game.match.bestOf}` : "Single frame";
      rows.push(["Ball on", f.onLabel + (f.phase === PHASE.RED ? `, ${f.redsLeft} left` : "")]);
      rows.push(["Points on the table", f.remaining]);
      rows.push(["Lead", behind === null ? "Level" : `${game.name(1 - behind)} by ${lead}`]);
      if (behind !== null && lead > f.remaining) {
        // Each foul is worth at least four.
        const need = lead - f.remaining;
        rows.push([`${game.name(behind)} needs`, `${need} from fouls`]);
      }
      rows.push(["Highest breaks", `${f.highBreak[0]} and ${f.highBreak[1]}`]);
      const l = f.log[f.log.length - 1];
      if (l?.reasons) last = l.foul ? `Last shot: foul, ${l.penalty}. ${l.reasons.join(". ")}.` : `Last shot: ${l.points ? `${l.points} scored` : "no score"}.`;
    } else if (game.practice) {
      $("info-title").textContent = LAYOUTS[game.practice.layout];
      rows.push([POOL ? "Balls this visit" : "Points this visit", game.practice.run], ["Best visit", game.practice.best]);
    }
    const p = game.prediction;
    if (p?.hit) {
      const c = game.sim.balls[0];
      rows.push([`Distance to ${nameOf(p.hit).toLowerCase()}`, `${Math.hypot(p.ghost.x - c.x, p.ghost.y - c.y).toFixed(2)} m`]);
      const o = game.sim.balls[p.hit];
      const line = Math.atan2(p.ghost.y - c.y, p.ghost.x - c.x);
      const cut = Math.abs(Math.atan2(Math.sin(Math.atan2(o.y - p.ghost.y, o.x - p.ghost.x) - line), Math.cos(Math.atan2(o.y - p.ghost.y, o.x - p.ghost.x) - line)));
      const full = Math.max(0, 1 - Math.sin(cut));
      rows.push(["Contact", full > 0.93 ? "Full ball" : full > 0.62 ? "Three-quarter ball" : full > 0.38 ? "Half ball" : full > 0.15 ? "Quarter ball" : "Fine cut"]);
    }
    const dl = $("info-list");
    dl.replaceChildren(
      ...rows.flatMap(([k, v]) => {
        const dt = document.createElement("dt");
        dt.textContent = k;
        const dd = document.createElement("dd");
        dd.textContent = v;
        return [dt, dd];
      })
    );
    if (last) {
      const d = document.createElement("div");
      d.className = "last";
      d.textContent = last;
      dl.append(d);
    }
  }

  /* --------------------------------------------------- right corner */

  _corner() {
    $("b-cam").onclick = () => this.nextView();
    $("b-pause").onclick = () => this.pause(true);
    this.paintView();
  }
  nextView() {
    const { rig } = this.view;
    rig.view = VIEWS[(VIEWS.indexOf(rig.view) + 1) % VIEWS.length];
    rig.moved = true;
    this.paintView();
    this.note({ cue: "Behind the cue", top: "Overhead", free: "Free camera: drag to look around" }[rig.view]);
  }
  paintView() {
    const i = VIEWS.indexOf(this.view.rig.view);
    $("hud").dataset.view = VIEWS[i];
    [...$("cam-dots").children].forEach((c, k) => c.setAttribute("class", k === i ? "now" : ""));
    this.layoutMargins();
  }
  /** Tell the overhead camera which part of the screen is free. */
  layoutMargins() {
    const tall = innerHeight > innerWidth;
    // Overhead, the table fills whatever the bars and buttons leave free.
    const bar = $("board").offsetHeight + 14;
    const drill = this.game.practice ? 56 : 8;
    // What the phone keeps clear for its camera and home bar, on top of the
    // least the controls stand in from each edge.
    const more = (id, side, least) => Math.max(0, (parseFloat(getComputedStyle($(id))[side]) || 0) - least);
    const left = more("t-info", "left", 14);
    const right = more("corner", "right", 14);
    const top = more("corner", "top", 12);
    const bottom = more("board", "bottom", 10);
    // The column of controls, or the wider one that is open in its place.
    const rail = this.open && this.open !== "info" ? Math.max(0, innerWidth - $("p-" + this.open).getBoundingClientRect().left + 8) : 0;
    this.view.rig.margins = tall
      ? { left: 10 + left, right: Math.max(rail, 78 + right), top: (this.game.practice ? 112 : 64) + top, bottom: Math.max(162, bar + 112) + bottom }
      : { left: 66 + left, right: Math.max(rail, 142 + right), top: drill + top, bottom: Math.max(58, bar) + bottom };
    this.view.dirty = true;
  }

  /* ------------------------------------------------------ scoreboard */

  refresh() {
    this.lobby?.paint();
    const { game } = this;
    const f = game.frame;
    const m = game.match;
    const mine = game.state === "aim" || game.state === "decide";
    document.body.classList.toggle("in-menu", game.state === "menu");
    $("hud").hidden = game.state === "menu";
    $("hud").classList.toggle("waiting", game.state !== "aim");
    $("board").classList.toggle("solo", !f);
    $("strike").hidden = !!game.practice?.editing;
    const side = (i) => $("s" + i);
    if (f) {
      for (const i of [0, 1]) {
        const el = side(i);
        const active = f.player === i && !f.over;
        el.classList.toggle("active", active);
        el.querySelector(".who").textContent = m.names[i];
        if (POOL) continue;
        $("pts" + i).textContent = f.scores[i];
        paintOn(el.querySelector(".on"), f);
        this._run($("run" + i), active ? f : null);
      }
      const [a, best, b] = document.querySelector(".frames").children;
      a.textContent = m.frames[0];
      best.textContent = `(${m.bestOf})`;
      b.textContent = m.frames[1];
      a.className = m.frames[0] > m.frames[1] ? "ahead" : "";
      b.className = m.frames[1] > m.frames[0] ? "ahead" : "";
      if (POOL) this.pool.board();
      else $("left").textContent = f.respottedBlack ? "Re-spotted black" : `${f.remaining} left`;
    } else if (game.practice) {
      const el = side(0);
      el.classList.add("active");
      el.querySelector(".who").textContent = "This visit";
      el.querySelector(".on").className = "on";
      el.querySelector(".on").style.background = "none";
      $("pts0").className = "pts";
      $("pts0").textContent = game.practice.run;
      $("run0").replaceChildren();
      $("left").textContent = `Best ${game.practice.best}`;
    }
    this.view.arena.score(
      f ? { names: m.names, scores: POOL ? [0, 1].map((i) => (f.groups[i] ? 7 - f.scores[i] + (f.balls[8].onTable ? 1 : 0) : 8)) : f.scores, frames: m.frames, active: f.over ? -1 : f.player } : null
    ) && (this.view.dirty = true);
    this._nominations(f && mine && game.human && game.state === "aim" ? f : null);
    const p = game.practice;
    $("drill").hidden = !p;
    if (p) {
      $("d-undo").disabled = !p.undo.length;
      $("d-edit").setAttribute("aria-pressed", String(p.editing));
      $("d-edit").textContent = p.editing ? "Done moving" : "Move balls";
      $("d-add").hidden = !p.editing;
      $("d-layout").hidden = p.editing;
      $("d-undo").hidden = p.editing;
    }
    this.info();
  }

  /** Current break and the balls in it, under the player at the table. */
  _run(el, f) {
    if (!f?.breakScore) return el.replaceChildren();
    const b = document.createElement("b");
    b.style.font = "inherit";
    b.textContent = `Break ${f.breakScore}`;
    const balls = document.createElement("span");
    balls.append(
      ...f.breakBalls.slice(innerWidth < 700 ? -8 : -12).map((id) => {
        const p = document.createElement("i");
        p.className = "pip";
        p.style.background = hexOf(id);
        return p;
      })
    );
    el.replaceChildren(...(el.id === "run1" ? [balls, b] : [b, balls]));
  }

  _nominations(f) {
    const box = $("nominate");
    const show = !!f?.mustNominate;
    box.hidden = !show;
    if (!show) return;
    let ids = f.nominations();
    if (f.freeBall && f.phase === PHASE.RED) ids = ids.filter((id) => !isRed(id));
    if (box.dataset.ids !== ids.join()) {
      box.dataset.ids = ids.join();
      box.replaceChildren(
        ...ids.map((id) => {
          const b = document.createElement("button");
          b.className = "ball";
          b.setAttribute("role", "radio");
          b.setAttribute("aria-label", `${nameOf(id)}, ${valueOf(id)} points`);
          b.style.background = hexOf(id);
          b.dataset.id = id;
          b.onclick = () => this.game.nominate(id);
          return b;
        })
      );
    }
    for (const b of box.children) b.setAttribute("aria-checked", String(Number(b.dataset.id) === f.nominated));
  }

  /* -------------------------------------------------------- messages */

  call(title, text = "", foul = false) {
    const el = $("call");
    el.firstElementChild.textContent = title;
    el.lastElementChild.textContent = text;
    el.classList.toggle("foul", foul);
    el.classList.add("show");
    clearTimeout(this._callT);
    this._callT = setTimeout(() => el.classList.remove("show"), 2300);
  }
  /** 8-ball: what is called, and the clocks. */
  called() {
    this.pool?.called();
  }
  clock() {
    this.pool?.clock();
  }

  /** Take a reminder away: it has done its work. */
  hush() {
    $("note").classList.remove("show");
  }
  note(text, once) {
    if (once) {
      const n = (this.settings.hints[once] = (this.settings.hints[once] ?? 0) + 1);
      this.save();
      if (n > 6) return;
    }
    const el = $("note");
    el.textContent = text;
    el.classList.add("show");
    clearTimeout(this._noteT);
    this._noteT = setTimeout(() => el.classList.remove("show"), 2800);
  }

  /** Announce the referee's decision. */
  ruling(r) {
    const { game } = this;
    if (POOL) return this.pool.ruling(r);
    if (r.foul) {
      const who = midName(game.name(1 - r.striker));
      this.call(r.miss ? `Foul and a miss, ${r.penalty}` : `Foul, ${r.penalty}`, `${r.reasons.join(". ")}. ${r.penalty} to ${who}.${r.warning ? ` ${r.warning}.` : ""}`, true);
    } else if (r.points) {
      const b = game.frame.breakScore;
      if (b >= 50 && b - r.points < 50) this.call(`Break of ${b}`, "Half century");
      else if (b >= 100 && b - r.points < 100) this.call(`Break of ${b}`, "Century");
    }
    this.refresh();
  }

  askAfterFoul(r) {
    const { game } = this;
    if (POOL) return this.pool.ask(r);
    const f = game.frame;
    const them = game.name(r.striker);
    const text = r.freeBall
      ? "You are snookered, so you have a free ball: any ball can count as the ball on."
      : r.miss
        ? "A miss was called. You can have the balls put back where they were."
        : f.inHand
          ? "You would have the cue ball in hand in the D."
          : `Play from here, or make ${them === "You" ? "yourself" : them} play again.`;
    const label = { play: r.freeBall ? "Take the free ball" : "Play from here", again: `${them} plays again`, replace: "Put the balls back" };
    this.sheet(`${r.penalty} points to ${midName(game.name(f.player))}`, text, r.choices.map((c) => [label[c], () => game.decide(c)]));
  }
  /** A question at the foot of the screen. @param {Array} acts  [label, what it does] */
  sheet(title, text, acts) {
    $("sheet-title").textContent = title;
    $("sheet-text").textContent = text;
    $("sheet-acts").replaceChildren(
      ...acts.map(([label, act], i) => {
        const b = document.createElement("button");
        b.textContent = label;
        if (!i) b.className = "go";
        b.onclick = () => {
          this.closeSheet();
          act();
        };
        return b;
      })
    );
    $("sheet").hidden = false;
  }
  closeSheet() {
    $("sheet").hidden = true;
  }
  closeOver() {
    clearTimeout(this._overT);
    $("over").hidden = true;
    $("over-next").disabled = false;
  }
  /** One of the two is ready for the next frame. @param {boolean} mine */
  waitReady(mine) {
    const { game } = this;
    const them = game.name(1 - game.match.seat);
    $("over-next").disabled = mine;
    if (mine) $("over-next").textContent = `Waiting for ${them}`;
    else this.note(`${them} is ready`);
  }

  frameOver({ done, winner }) {
    const { game } = this;
    const { match, frame } = game;
    const who = match.names[winner];
    const verb = who === "You" ? "win" : "wins";
    $("over-title").textContent = done && match.bestOf > 1 ? `${who} ${verb} the match` : `${who} ${verb} the ${POOL ? "rack" : "frame"}`;
    this.facts($("over-facts"), done && match.bestOf > 1);
    $("over-next").textContent = done ? "Play again" : POOL ? "Next rack" : "Next frame";
    $("over-next").disabled = false;
    $("over-next").onclick = () => {
      if (match.online) return game.nextFrame();
      $("over").hidden = true;
      if (done) game.newMatch({ mode: match.ai ? "ai" : "two", level: match.level, rival: match.rival, bestOf: match.bestOf, p1: match.names[0], p2: match.names[1] });
      else game.nextFrame();
    };
    $("over-menu").onclick = () => {
      $("over").hidden = true;
      this.toMenu();
    };
    clearTimeout(this._overT);
    this._overT = setTimeout(() => ($("over").hidden = game.state !== "over"), 1500);
  }

  /**
   * Both players side by side, with a bar showing how each figure divides.
   * @param {boolean} whole  the match is over: lead with frames, not points
   */
  facts(el, whole = false) {
    const { match, frame, practice } = this.game;
    const make = (tag, text, cls = "") => Object.assign(document.createElement(tag), { textContent: text, className: cls });
    if (!frame) {
      const last = practice?.best ? `Best visit so far: ${practice.best}.` : "Nothing counts here.";
      return el.replaceChildren(make("p", `${LAYOUTS[practice?.layout] ?? ""}. ${last} Undo any shot, or move the balls and try something new.`, "solo-facts"));
    }
    const head = make("div", "", "vs");
    const score = make("b", "");
    const [x, y] = whole || POOL ? match.frames : frame.scores;
    score.append(make("span", x), make("i", ""), make("span", y));
    score.querySelectorAll("span").forEach((n) => (n.style.font = "inherit"));
    head.append(make("span", match.names[0]), score, make("span", match.names[1]));
    const t = match.tally ?? [];
    const of = (k) => [t[0]?.[k] ?? 0, t[1]?.[k] ?? 0];
    const rows = [
      ...(match.bestOf > 1 && !whole && !POOL ? [["Frames", match.frames]] : []),
      [POOL ? "Longest run" : "Highest break", whole ? match.best : frame.highBreak],
      [POOL ? "Balls pocketed" : "Balls potted", of("potted")],
      [POOL ? "Shots made, %" : "Scoring shots, %", [0, 1].map((i) => (t[i]?.shots ? Math.round((100 * t[i].scored) / t[i].shots) : 0))],
      [POOL ? "Fouls" : "Points given away", of("given")],
    ];
    el.replaceChildren(
      head,
      ...rows.map(([label, [a, b]]) => {
        const r = make("div", "", "fact");
        const bar = make("i", "");
        bar.style.setProperty("--a", `${a + b ? (100 * a) / (a + b) : 50}%`);
        if (!(a + b)) bar.style.opacity = 0.25;
        r.append(make("b", a, a > b ? "most" : ""), make("span", label), make("b", b, b > a ? "most" : ""), bar);
        return r;
      })
    );
  }

  /* ----------------------------------------------------------- menus */

  _menus() {
    const s = this.settings;
    const layout = $("m-layout");
    for (const [k, v] of Object.entries(LAYOUTS)) {
      const b = document.createElement("button");
      b.dataset.v = k;
      b.setAttribute("role", "radio");
      b.textContent = v;
      layout.append(b);
    }
    this.lobby = new Lobby(this);
    const paint = () => {
      document.querySelectorAll(".opts").forEach((o) => (o.hidden = !o.dataset.for.split(" ").includes(s.mode)));
      $("m-start").textContent = { practice: "Start practice", online: "Create a match" }[s.mode] ?? "Break off";
      this.lobby.menu(s.mode === "online");
      const saved = loadMatch();
      $("m-resume").hidden = !saved;
      if (saved) $("m-saved").textContent = `${saved.match.names.join(" v ")}, ${saved.frame.scores.join("–")}`;
    };
    this.paintMenu = paint;
    choice($("m-mode"), () => s.mode, (v) => ((s.mode = v), this.save(), paint()));
    choice($("m-level"), () => s.level, (v) => ((s.level = v), this.save()));
    choice($("m-rival"), () => s.rival, (v) => ((s.rival = v), this.save()));
    choice($("m-frames"), () => s.bestOf, (v) => ((s.bestOf = Number(v)), this.save()));
    choice(layout, () => this.layout, (v) => (this.layout = v));
    for (const [id, k] of [["n1", "p1"], ["n2", "p2"]]) {
      $(id).value = s[k];
      $(id).oninput = (e) => ((s[k] = e.target.value.trim()), this.save());
    }
    $("m-start").onclick = () => {
      this.sound.unlock();
      if (s.mode === "online") return this.lobby.create();
      this.leaveMenu();
      if (s.mode === "practice") this.game.startPractice(this.layout);
      else this.game.newMatch(s);
    };
    $("m-resume").onclick = () => {
      this.sound.unlock();
      this.leaveMenu();
      if (!this.game.resume()) this.toMenu();
    };
    $("m-settings").onclick = () => this.showSettings();
    $("m-help").onclick = () => ($("help").hidden = false);

    $("x-resume").onclick = () => this.pause(false);
    $("x-settings").onclick = () => this.showSettings();
    $("x-help").onclick = () => ($("help").hidden = false);
    $("x-replay").onclick = () => this.replay(true);
    $("r-back").onclick = () => this.replay(false);
    $("r-again").onclick = () => this.game.replay?.begin();
    $("r-slow").onclick = () => {
      const { replay } = this.game;
      if (!replay) return;
      replay.slow = !replay.slow;
      $("r-slow").setAttribute("aria-pressed", String(replay.slow));
    };
    $("help-done").onclick = () => ($("help").hidden = true);
    $("x-rerack").onclick = () => {
      this.pause(false);
      $("sheet").hidden = true;
      this.game.offerRerack();
    };
    $("x-concede").onclick = () => {
      this.pause(false);
      $("sheet").hidden = true;
      this.game.concede();
    };
    $("x-quit").onclick = () => {
      this.pause(false);
      $("sheet").hidden = true;
      this.toMenu();
    };
    const full = $("x-full");
    full.hidden = !document.fullscreenEnabled;
    full.onclick = () => {
      if (document.fullscreenElement) document.exitFullscreen();
      else document.documentElement.requestFullscreen({ navigationUI: "hide" }).then(() => screen.orientation?.lock?.("landscape").catch(() => {})).catch(() => {});
      this.pause(false);
    };
    paint();
  }
  /** Photograph the table for the menu. Called once, behind the loading page. */
  photograph() {
    const shots = {
      ai: { layout: "full", eye: [0.3, -0.5, 0.34], at: [0.9, -0.06, -0.09], fov: 40, white: [0.7, -0.1] },
      online: { layout: "colours", eye: [1.98, 0.86, 0.62], at: [0.5, -0.1, -0.12], fov: 40, white: [0.92, 0.24], extra: { 1: [0.62, -0.32], 2: [1.02, -0.5] } },
      two: { layout: "full", eye: [-2.5, -1.75, 1.12], at: [-0.1, 0.05, -0.12], fov: 40, white: [-1.2, 0.12] },
      practice: { layout: "black", eye: [0.92, 0.22, 0.38], at: [1.46, -0.42, -0.14], fov: 42, white: [1.3, -0.3], extra: { 21: [1.56, -0.62], 1: [1.42, -0.5] } },
      resume: { layout: "colours", eye: [-1.62, 0.5, 0.36], at: [-1.0, 0.0, -0.12], fov: 42, white: [-1.2, 0.16] },
    };
    if (POOL) return this.game.quit();
    for (const c of document.querySelectorAll(".tile canvas")) {
      const s = shots[c.parentElement.dataset.v ?? "resume"];
      this.game.arrange(s.layout, { 0: s.white, ...s.extra });
      this.view.photograph(c, s);
    }
    this.game.quit();
  }
  leaveMenu() {
    document.activeElement?.blur?.();
    $("menu").hidden = true;
    this.fine = 0;
  }
  toMenu() {
    if (this.game.replay) this.replay(false);
    this.closePanels();
    this.closeSheet();
    this.closeOver();
    this.game.quit();
    $("menu").hidden = false;
    this.paintMenu();
    this.refresh();
  }
  /** The last shot again, over the paused match. */
  replay(on) {
    const { game } = this;
    if (on) {
      if (!game.canReplay) return;
      $("pause").hidden = true;
      $("r-slow").setAttribute("aria-pressed", "false");
      game.watch((s) => $("replay").classList.toggle("done", s === "done"));
    } else game.unwatch();
    $("replay").hidden = !game.replay;
    document.body.classList.toggle("replaying", !!game.replay);
    this.refresh();
  }
  pause(on) {
    if (this.game.replay) return this.replay(false);
    if (on && (this.game.state === "menu" || this.game.state === "over")) return;
    this.game.paused = on;
    $("pause").hidden = !on;
    $("x-concede").hidden = !this.game.frame;
    $("x-replay").hidden = !this.game.canReplay;
    $("x-rerack").hidden = !this.game.frame || !["aim", "decide"].includes(this.game.state);
    $("x-quit").textContent = this.game.net ? "Leave for now" : this.game.frame ? "Save and leave" : "Main menu";
    if (on) this.facts($("pause-facts"));
    if (on) $("x-resume").focus({ preventScroll: true });
  }

  /* -------------------------------------------------------- settings */

  _settings() {
    this.options = new Options(this);
    $("set-done").onclick = () => ($("settings").hidden = true);
  }
  showSettings() {
    $("settings").hidden = false;
    this.options.open();
  }

  /* -------------------------------------------------------- practice */

  _practice() {
    const { game } = this;
    $("d-undo").onclick = () => game.undo();
    $("d-add").onclick = () => game.addRed();
    $("d-edit").onclick = () => {
      game.toggleEdit();
      if (!game.practice?.editing) return;
      this.closePanels();
      this.view.rig.view = "top";
      this.paintView();
      this.note("Drag any ball. Drop it in a pocket to take it off.");
    };
    $("d-layout").onclick = () => {
      const keys = Object.keys(LAYOUTS);
      this.layout = keys[(keys.indexOf(game.practice.layout) + 1) % keys.length];
      if (game.state !== "aim") return;
      game.setLayout(this.layout);
      game.beginTurn();
      this.call(LAYOUTS[this.layout]);
    };
  }
}

function paintOn(el, f) {
  el.className = "on ball";
  const any = f.phase === PHASE.COLOUR && !f.nominated;
  if (any) {
    const c = COLOURS.map((id, i) => `${hexOf(id)} ${i * 60}deg ${(i + 1) * 60}deg`).join();
    el.style.background = `conic-gradient(${c})`;
  } else {
    const id = f.phase === PHASE.RED && !f.usingFreeBall ? 1 : (f.nominated ?? f.nextColour ?? 21);
    el.style.background = hexOf(id);
  }
}

/** A name in the middle of a sentence. */
const midName = (n) => (n === "You" ? "you" : n === "Computer" ? "the computer" : n);

/** Plain-language name for a tip position. */
export function spinName(side, height) {
  const v = Math.abs(height) < 0.06 ? "" : height > 0 ? (height > 0.32 ? "Top spin" : "Slight top") : height < -0.32 ? "Deep screw" : height < -0.16 ? "Screw" : "Stun";
  const h = Math.abs(side) < 0.06 ? "" : `${Math.abs(side) > 0.3 ? "strong " : ""}${side > 0 ? "right" : "left"} side`;
  if (!v && !h) return "Centre ball";
  if (!v) return h[0].toUpperCase() + h.slice(1);
  return h ? `${v}, ${h}` : v;
}
