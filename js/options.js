/**
 * options.js: the settings pages. Each page is a list of rows; every change is
 * saved and takes effect at once. Aiming has a picture of the lines as they
 * will look, and Player a portrait.
 */
import { POOL } from "./which.js";
import { DEFAULTS, resetSettings } from "./settings.js";
import { SKINS, SHIRTS } from "./render/arms.js";
import { CAST } from "./cast.js";

const $ = (id) => document.getElementById(id);
const pct = (v) => `${Math.round(v * 100)}%`;
const VESTS = { navy: ["Navy", "#1c2a4a"], burgundy: ["Burgundy", "#4d1622"], black: ["Black", "#191a1e"], grey: ["Grey", "#4a4d55"], green: ["Green", "#17382c"] };
const HAIRS = { auto: ["To suit", null], dark: ["Dark", "#1d1511"], brown: ["Brown", "#4a2f1d"], fair: ["Fair", "#8a6237"], grey: ["Grey", "#77736d"] };
const swatches = (o) => Object.entries(o).map(([k, v]) => [k, v.name, v.hex]);

/* What is on each page. A row is [kind, key, label, help, ...detail]. */
const PAGES = [
  {
    title: "Aiming",
    side: "lines",
    rows: [
      ["head", "Guide line"],
      ["seg", "guide", "How much to show", { none: "No lines: judge it by eye", minimal: "The white, as far as the first ball", standard: "The first ball, and a little of what follows", full: "Each ball, as far as the next thing it meets" }, [["none", "None"], ["minimal", "Minimal"], ["standard", "Standard"], ["full", "Full"]]],
      ["slide", "guideWidth", "Thickness", "", 0.5, 1.6, 0.1, pct],
      ["slide", "guideFade", "Fade", "How soon the lines die away", 0, 1, 0.1, (v) => (v === 0 ? "Off" : pct(v))],
      ["slide", "guideBright", "Brightness", "", 0.3, 1, 0.05, pct],
      ["switch", "guideColour", "Ball colours", "The object ball's line in its own colour"],
      ["switch", "ghost", "Ghost ball", "Where the white will be at the contact"],
      ["head", "On screen"],
      ["seg", "spinBadge", "Spin indicator", "A large cue ball beside Strike", [["off", "Off"], ["used", "With spin"], ["always", "Always"]]],
      ["seg", "meter", "Power meter", "A ring round Strike, a bar you can drag, or both", [["ring", "Ring"], ["bar", "Bar"], ["both", "Both"]]],
    ],
  },
  {
    title: "Play",
    rows: [
      ["head", "Handling"],
      ["slide", "sensitivity", "Aiming speed", "How far the cue turns as you drag", 0.3, 1.7, 0.1, pct],
      ["seg", "invert", "Dragging moves", "What follows your finger", [[false, "Table"], [true, "Cue"]]],
      ["switch", "tapAim", "Tap to aim", "Tap a ball to face it"],
      ["seg", "swings", "Practice swings", "Before each shot; a touch skips them", [[0, "None"], [1, "1"], [2, "2"], [3, "3"]]],
      ["switch", "vibrate", "Vibration", "A tick as the tip meets the ball"],
      ["head", "Match"],
      ["seg", "speed", "Cloth", "Tour cloth is the fastest", [["club", "Club"], ["match", "Match"], ["tour", "Tour"]]],
      POOL ? ["seg", "clock", "Shot clock", "Seconds for each shot. Too late is a foul", [[0, "Off"], [30, "30"], [45, "45"], [60, "60"]]] : ["switch", "miss", "Foul and a miss", "The balls may be put back after a miss"],
      ["seg", "pace", "Computer's pace", "Touch the screen to skip ahead", [["full", "Unhurried"], ["normal", "Normal"], ["quick", "Quick"]]],
      ["switch", "notes", "Reminders", POOL ? "Open table, ball in hand, on the 8" : "Free ball, touching ball, ball in hand"],
    ],
  },
  {
    title: "Camera",
    rows: [
      ["head", "Your shot"],
      ["seg", "after", "Watch the shot from", "", [["tv", "TV camera"], ["top", "Overhead"], ["cue", "The cue"]]],
      ["seg", "eye", "Eye level", "Down on the shot; drag up or down in play to change it", [["low", "Low"], ["normal", "Normal"], ["high", "High"]]],
      ["switch", "stand", "Stand up first", "Begin each turn on your feet"],
      ["head", "Television"],
      ["switch", "closeups", "Close-ups", "See the computer's player get down on the shot"],
      ["switch", "players", "Players", "Somebody at the table in the TV pictures"],
      ["switch", "blur", "Soft background", "The hall out of focus in close-ups"],
      ["switch", "intro", "Opening shot", `The camera flies in at the start of a ${POOL ? "rack" : "frame"}`],
    ],
  },
  {
    title: "Sound",
    rows: [
      ["slide", "volume", "Master", "", 0, 1, 0.05, pct],
      ["head", "At the table"],
      ["slide", "volBalls", "Balls", "Balls, cushions and pockets", 0, 1, 0.05, pct, "balls"],
      ["slide", "volCue", "Cue", "The strike and the chalk", 0, 1, 0.05, pct, "cue"],
      ["head", "In the hall"],
      ["slide", "volCrowd", "Crowd", "Applause, a held breath, the odd cough", 0, 1, 0.05, pct, "crowd"],
      ["slide", "volAmbient", "Room", "The hush of the hall, and footsteps", 0, 1, 0.05, pct, "ambient"],
    ],
  },
  {
    title: "Player",
    side: "portrait",
    rows: [
      ["seg", "who", "You are", { me: "Dressed as you like, below", reid: "White shirt, black waistcoat", jet: "All in black", cass: "White shirt, and the curls" }, [...Object.entries(CAST).map(([k, c]) => [k, c.name]), ["me", "Custom"]]],
      ["seg", "arms", "Your arms", { full: "Your own arms and hands as you play", faint: "See-through, so nothing is hidden", off: "Only the cue" }, [["full", "Full"], ["faint", "Faint"], ["off", "Off"]]],
      ["seg", "hand", "Cue hand", "The hand that holds the butt", [["left", "Left"], ["right", "Right"]]],
      ["swatch", "skin", "Skin", "", swatches(SKINS)],
      ["swatch", "hair", "Hair", "", Object.entries(HAIRS).map(([k, v]) => [k, ...v])],
      ["swatch", "shirt", "Shirt", "", swatches(SHIRTS)],
      ["swatch", "vest", "Waistcoat", "", Object.entries(VESTS).map(([k, v]) => [k, ...v])],
    ],
  },
  {
    title: "Picture",
    rows: [
      ["seg", "quality", "Quality", "Auto lowers the resolution if the picture stutters", [["auto", "Auto"], ["high", "High"], ["low", "Battery"]]],
      ["slide", "bright", "Brightness", "", 0.75, 1.35, 0.05, pct],
      ["head", "The table"],
      ["seg", "marks", "Chalk on the cloth", "Builds up shot by shot through a match", [["none", "Off"], ["light", "Light"], ["natural", "Natural"]]],
      ["button", "brush", "Brush the cloth", "Clear the chalk so far", "Brush"],
      ["switch", "spots", "Spotted cue ball", "Six red spots make the spin easy to see"],
      ["head", "The hall"],
      ["switch", "crowd", "Moving crowd", "People clap, turn and shift in their seats"],
    ],
  },
];

const make = (tag, cls = "", text = "") => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
};

export class Options {
  constructor(ui) {
    this.ui = ui;
    this.s = ui.settings;
    this.paints = []; // brings every control up to date
    this.now = 0;
    const tabs = $("set-tabs");
    const book = $("set-grid");
    this.pages = PAGES.map((p, i) => {
      const id = `set-${p.title.toLowerCase()}`;
      const page = make("section", p.side ? "has-side" : "");
      page.id = id;
      page.setAttribute("role", "tabpanel");
      const tab = make("button", "", p.title);
      tab.id = `${id}-tab`;
      tab.setAttribute("role", "tab");
      tab.setAttribute("aria-controls", id);
      page.setAttribute("aria-labelledby", tab.id);
      tab.onclick = () => this.turn(i);
      tabs.append(tab);
      const rows = make("div", "rows");
      for (const r of p.rows) {
        const row = this[`_${r[0]}`](...r.slice(1));
        rows.append(row);
        // Your own clothes, only while you wear them.
        if (r[0] === "swatch") this.paints.push(() => (row.hidden = this.s.who !== "me"));
      }
      if (p.side) {
        const side = make("aside");
        const c = make("canvas");
        c.setAttribute("aria-hidden", "true");
        side.append(c);
        page.append(side);
        this[p.side] = c;
      }
      page.append(rows);
      book.append(page);
      return { page, tab, keys: p.rows.map((r) => r[1]).filter((k) => k in DEFAULTS), side: p.side };
    });
    tabs.addEventListener("keydown", (e) => {
      const d = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
      if (!d) return;
      e.preventDefault();
      this.turn((this.now + d + PAGES.length) % PAGES.length);
      this.pages[this.now].tab.focus();
    });
    $("set-reset").onclick = () => {
      resetSettings(this.s, this.pages[this.now].keys);
      this._changed();
      this.ui.note(`${PAGES[this.now].title} settings are back as they came`);
    };
    this.turn(0);
  }

  open() {
    this.turn(this.now);
    for (const p of this.paints) p();
  }

  turn(i) {
    this.now = i;
    this.pages.forEach(({ page, tab }, k) => {
      page.hidden = k !== i;
      tab.setAttribute("aria-selected", String(k === i));
      tab.tabIndex = k === i ? 0 : -1;
    });
    $("set-grid").scrollTop = 0;
    this.pages[i].tab.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    this._picture();
  }

  /** Something is different: keep it, use it, show it. */
  _changed(key) {
    const { ui, s } = this;
    ui.save();
    if (!key || key === "quality") ui.view.setQuality(s.quality);
    ui.game.applySettings();
    ui.controls();
    for (const p of this.paints) p();
    this._picture();
  }
  _picture() {
    if ($("settings").hidden) return;
    const { side } = this.pages[this.now];
    if (side === "lines") this._drawLines();
    else if (side === "portrait") this._portrait();
  }

  /* -------------------------------------------------------------- rows */

  _head(text) {
    return make("h3", "", text);
  }
  /** @param {string|object} help  one line, or one for each value of `key` */
  _row(label, help, control, key, wide = false) {
    const d = make("div", wide ? "opt wide" : "opt");
    const text = make("div");
    const b = make("b", "", label);
    text.append(b);
    if (help) {
      const small = make("small");
      text.append(small);
      const say = () => (small.textContent = typeof help === "string" ? help : help[this.s[key]]);
      if (typeof help !== "string") this.paints.push(say);
      say();
    }
    d.append(text, control);
    return d;
  }
  _choice(key, label, items, swatch) {
    const g = make("div", swatch ? "seg swatch" : "seg");
    g.setAttribute("role", "radiogroup");
    g.setAttribute("aria-label", label);
    const all = items.map(([v, t, colour]) => {
      const b = make("button");
      b.setAttribute("role", "radio");
      if (swatch) {
        b.setAttribute("aria-label", t);
        b.title = t;
        if (colour) b.style.setProperty("--c", colour);
        else b.classList.add("auto");
      } else b.textContent = t;
      b.onclick = () => {
        this.s[key] = v;
        this._changed(key);
      };
      g.append(b);
      return [b, v];
    });
    this.paints.push(() => {
      for (const [b, v] of all) b.setAttribute("aria-checked", String(this.s[key] === v));
    });
    this.paints.at(-1)();
    return g;
  }
  _seg(key, label, help, items) {
    return this._row(label, help, this._choice(key, label, items, false), key, items.length > 3);
  }
  _swatch(key, label, help, items) {
    return this._row(label, help, this._choice(key, label, items, true), key);
  }
  _switch(key, label, help) {
    const b = make("button", "switch");
    b.setAttribute("role", "switch");
    b.setAttribute("aria-label", label);
    b.append(make("i"));
    b.onclick = () => {
      this.s[key] = !this.s[key];
      this._changed(key);
    };
    this.paints.push(() => b.setAttribute("aria-checked", String(!!this.s[key])));
    this.paints.at(-1)();
    return this._row(label, help, b, key);
  }
  _slide(key, label, help, min, max, step, show, sound) {
    const box = make("div", "slide");
    const input = Object.assign(make("input"), { type: "range", min, max, step });
    input.setAttribute("aria-label", label);
    const out = make("output");
    box.append(input, out);
    const paint = () => {
      const v = this.s[key];
      if (Number(input.value) !== v) input.value = v;
      input.style.setProperty("--v", `${(100 * (v - min)) / (max - min)}%`);
      out.textContent = show(v);
      input.setAttribute("aria-valuetext", show(v));
    };
    input.oninput = () => {
      this.s[key] = Number(input.value);
      this._changed(key);
    };
    // Let go of a volume and hear it.
    if (key.startsWith("vol")) {
      input.onpointerdown = () => this.ui.sound.unlock();
      input.onchange = () => this.ui.sound.sample(sound ?? "balls");
    }
    this.paints.push(paint);
    paint();
    return this._row(label, help, box, key);
  }
  _button(name, label, help, text) {
    const b = make("button", "do", text);
    b.onclick = () => {
      this.ui.game.brush();
      this.ui.note("The cloth has been brushed");
    };
    return this._row(label, help, b);
  }

  /* ---------------------------------------------------------- pictures */

  _size(c) {
    const r = c.getBoundingClientRect();
    const k = Math.min(2, window.devicePixelRatio || 1);
    const [w, h] = [Math.round(r.width * k), Math.round(r.height * k)];
    if (!w || !h) return null;
    if (c.width !== w || c.height !== h) (c.width = w), (c.height = h);
    return { w, h, k };
  }

  /** A pot into a corner, from above, with the lines as they are set. */
  _drawLines() {
    const c = this.lines;
    const size = this._size(c);
    if (!size) return;
    const { w, h } = size;
    const { s } = this;
    const g = c.getContext("2d");
    const tall = h > w * 0.8;
    // In metres, measured from the pocket; r is a ball.
    const m = tall ? h / 1.02 : h / 0.62;
    const r = 0.02625 * m * 1.35;
    const at = (x, y) => [w - 0.05 * m - x * m, 0.05 * m + y * m];
    const grad = g.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, "#2c8033");
    grad.addColorStop(1, "#216628");
    g.fillStyle = grad;
    g.fillRect(0, 0, w, h);
    g.fillStyle = "#1c5a24";
    g.fillRect(0, 0, w, 0.045 * m);
    g.fillRect(w - 0.045 * m, 0, w, h);
    g.fillStyle = "#070a08";
    g.beginPath();
    g.arc(w - 0.02 * m, 0.02 * m, 0.075 * m, 0, 7);
    g.fill();

    const red = at(0.2, 0.26);
    const pocket = at(-0.005, 0.0);
    const n = Math.hypot(red[0] - pocket[0], red[1] - pocket[1]);
    const u = [(pocket[0] - red[0]) / n, (pocket[1] - red[1]) / n];
    const ghost = [red[0] - u[0] * 2 * r, red[1] - u[1] * 2 * r];
    const white = tall ? [w * 0.3, h * 0.9] : [w * 0.14, h * 0.86];
    // Away along the tangent, bending with a little follow.
    const side = [u[1], -u[0]];
    const bend = [[ghost[0], ghost[1]], [ghost[0] + side[0] * 0.2 * m - 0.02 * m, ghost[1] + side[1] * 0.2 * m], [ghost[0] + side[0] * 0.42 * m, ghost[1] + side[1] * 0.42 * m - 0.16 * m]];
    const curve = (k) => [0, 1].map((i) => (1 - k) ** 2 * bend[0][i] + 2 * k * (1 - k) * bend[1][i] + k * k * bend[2][i]);

    const width = s.guideWidth;
    const lit = s.guideBright / 0.85;
    const fade = (far, floor) => {
      const k = s.guideFade * 2;
      const f = far * 2 ** ((0.5 - s.guideFade) * 3) * m;
      const left = k < 1 ? 1 + (floor - 1) * k : floor * (2 - k);
      return (d) => left + (1 - left) * Math.exp(-d / f);
    };
    /** A soft line through points, fading along the way it goes. */
    const line = (pts, wide, colour, alpha, dim) => {
      const [p, q] = [pts[0], pts[pts.length - 1]];
      let long = 0;
      for (let i = 1; i < pts.length; i++) long += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
      g.lineCap = g.lineJoin = "round";
      for (const [k, o] of [[1.25, 0.3], [0.85, 0.7]]) {
        const run = g.createLinearGradient(...p, ...q);
        for (let i = 0; i <= 8; i++) run.addColorStop(i / 8, `rgba(${colour},${Math.min(1, alpha * lit * dim((long * i) / 8) * o)})`);
        g.strokeStyle = run;
        g.lineWidth = wide * k;
        g.beginPath();
        pts.forEach((v, i) => (i ? g.lineTo(...v) : g.moveTo(...v)));
        g.stroke();
      }
    };
    const span = (a, b, share = 1) => Array.from({ length: 31 }, (_, i) => [a[0] + (b[0] - a[0]) * share * (i / 30), a[1] + (b[1] - a[1]) * share * (i / 30)]);
    if (s.guide !== "none") {
      const solid = s.guideFade > 0.5 ? fade(1, 0.5) : () => 1;
      line(span(white, ghost), 2 * r * 0.52 * width, "255,255,255", 0.8, solid);
      // The edges of the ball's path.
      const l = Math.hypot(ghost[0] - white[0], ghost[1] - white[1]);
      const o = [(-(ghost[1] - white[1]) / l) * r, ((ghost[0] - white[0]) / l) * r];
      g.strokeStyle = "#fff";
      g.lineWidth = Math.max(1, size.k * 0.9);
      g.globalAlpha = Math.min(1, 0.5 * lit);
      for (const k of [-1, 1]) {
        g.beginPath();
        g.moveTo(white[0] + o[0] * k, white[1] + o[1] * k);
        g.lineTo(ghost[0] + o[0] * k, ghost[1] + o[1] * k);
        g.stroke();
      }
      g.globalAlpha = 1;
    }
    if (s.guide === "standard" || s.guide === "full") {
      const part = s.guide === "full" ? 1 : 0.42;
      line(span(red, pocket, part), 2 * r * 0.64 * width * 0.9, s.guideColour ? "214,58,66" : "255,255,255", 0.95, fade(0.7, 0.17));
      line(Array.from({ length: 31 }, (_, i) => curve((i / 30) * (part === 1 ? 1 : 0.36))), 2 * r * 0.6 * width * 0.9, "255,255,255", 0.85, fade(1.1, 0.2));
    }
    const ball = ([x, y], a, b) => {
      g.fillStyle = "rgba(0,20,4,.4)";
      g.beginPath();
      g.ellipse(x - r * 0.12, y + r * 0.22, r * 1.08, r * 1.02, 0, 0, 7);
      g.fill();
      const q = g.createRadialGradient(x - r * 0.3, y - r * 0.35, r * 0.1, x, y, r);
      q.addColorStop(0, a);
      q.addColorStop(1, b);
      g.fillStyle = q;
      g.beginPath();
      g.arc(x, y, r, 0, 7);
      g.fill();
      g.fillStyle = "rgba(255,255,255,.85)";
      g.beginPath();
      g.ellipse(x - r * 0.28, y - r * 0.38, r * 0.2, r * 0.13, -0.5, 0, 7);
      g.fill();
    };
    ball(red, "#d9333d", "#6d060d");
    if (s.guide !== "none" && s.ghost) {
      g.strokeStyle = "rgba(255,255,255,.8)";
      g.fillStyle = "rgba(255,255,255,.14)";
      g.lineWidth = Math.max(1, r * 0.1);
      g.beginPath();
      g.arc(...ghost, r * 0.95, 0, 7);
      g.fill();
      g.stroke();
    }
    ball(white, "#fffdf4", "#a39f90");
  }

  /** You, as the television will show you. */
  async _portrait() {
    const size = this._size(this.portrait);
    if (!size) return;
    const { ui } = this;
    await ui.view.portrait(this.portrait, ui.game.myOutfit()).catch((e) => console.warn("No portrait:", e));
  }
}
