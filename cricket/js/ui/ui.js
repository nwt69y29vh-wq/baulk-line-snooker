/** ui.js: the menus and everything written over the picture. Knows how things
 *  look and what was pressed; what it means is decided in main.js. */
import { LEVELS, OUTFIELDS, PITCHES, TIMES, WEATHERS } from "../config.js";
import { practice, custom, records, settings, tour, keep } from "../core/store.js";
import { mix, seeded } from "../core/vec.js";
import { RANGE } from "../render/field.js";
import { TEAMS, TEAM_KEYS } from "../game/teams.js";
import { TOUR } from "../game/match.js";
import { CUSTOM, NETS, SETUP } from "./options.js";

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const flag = (k) => `img/flags/${k}.svg`;
const BACK = '<button class="back" data-go="back" aria-label="Back"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 5-7 7 7 7"/></svg></button>';
const STAR = (won) => `<svg viewBox="0 0 24 24" class="${won ? "won" : ""}" aria-hidden="true"><path d="m12 2.500 2.900 6.300 6.900.8-5.100 4.700 1.400 6.800L12 17.700l-6.100 3.400 1.400-6.800L2.200 9.600l6.900-.8z"/></svg>`;
const stars = (n) => `<span class="stars" role="img" aria-label="${n} of 3 stars">${[0, 1, 2].map((i) => STAR(i < n)).join("")}</span>`;
export const speed = (kmh) => (settings.units === "mph" ? `${Math.round(kmh * 0.6214)} mph` : `${Math.round(kmh)} km/h`);

/** Black or white, whichever reads on a colour. */
const readable = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.3 ? "#10161b" : "#ffffff";
};

export class UI {
  constructor(on) {
    this.on = on;
    this.menu = $("menu");
    this.page = null;
    this.menu.addEventListener("click", (e) => this.click(e));
    this.menu.addEventListener("input", (e) => this.slide(e));
    $("net").addEventListener("click", (e) => this.click(e));
    $("b-pause").onclick = () => on.pause();
    $("t-leave").onclick = () => on.leave();
    $("t-next").onclick = () => on.net();
    for (const id of ["t-back", "t-front"]) $(id).onclick = () => on.foot($(id).dataset.foot);
    $("t-loft").onclick = () => on.loft();
    this.timers = {};
  }
  /** The country's colours for plates and buttons. */
  theme(key) {
    const k = TEAMS[key].kit;
    const s = document.documentElement.style;
    // The deeper of the two makes the plates.
    s.setProperty("--team", k.shirt);
    s.setProperty("--on", readable(k.shirt));
    const trim = k.trim === "#ffffff" || k.trim === "#c9ced4" || readable(k.trim) === "#ffffff" ? TEAMS[key].accent : k.trim;
    s.setProperty("--trim", readable(trim) === "#ffffff" ? "#ffc53d" : trim);
  }
  text(size) {
    document.documentElement.style.setProperty("--s", size === "large" ? 1.12 : 1);
  }
  veil(on, text) {
    if (text) $("veil-text").textContent = text;
    $("veil").classList.toggle("off", !on);
  }

  /* ---------------------------------------------------------------- pages */
  close() {
    this.menu.innerHTML = "";
    this.page = null;
  }
  put(html, page) {
    this.menu.innerHTML = html;
    this.page = page;
  }
  home() {
    const t = TEAMS[settings.team || custom.team];
    const r = records;
    this.put(`<section class="home">
      <h1>Middle<br>Stump</h1>
      <p>Swipe to bat. The ball does the rest.</p>
      <button class="big" data-go="quick"><b>Quick play</b><span>Two overs, any country,<br>any conditions</span></button>
      <div class="modes">
        <button data-go="custom"><b>Custom match</b><span>Set everything yourself</span></button>
        <button data-go="practice"><b>Practice</b><span>Any ball, as many as you like</span></button>
        <button data-go="tour"><b>World tour</b><span>${tour.stop >= TOUR.length ? "Complete" : `Stop ${tour.stop + 1} of ${TOUR.length}: ${TEAMS[TOUR[tour.stop].host].ground.city}`}</span></button>
        <button data-go="survival"><b>Survival</b><span>${r.survival ? `Best ${r.survival} runs` : "One wicket, getting harder"}</span></button>
        <button data-go="duel"><b>Two players</b><span>Bat in turn on one phone</span></button>
        <button data-go="records"><b>Records</b><span>${r.balls ? `${r.runs} runs, ${r.sixes} sixes` : "Nothing yet"}</span></button>
      </div>
      <nav><button data-go="settings">Settings</button><button data-go="how">How to play</button></nav>
    </section>`, "home");
    this.theme(custom.team);
    return t;
  }
  /** A page of options with tabs. kind: custom | duel | practice | settings */
  options(kind, tab = null, keepScroll = false) {
    const pages = kind === "settings" ? SETUP : kind === "practice" ? NETS : CUSTOM;
    const data = kind === "settings" ? settings : kind === "practice" ? practice : custom;
    const at = pages.find((p) => p.id === tab) || pages[0];
    const old = keepScroll ? this.menu.querySelector(".body")?.scrollTop : 0;
    const title = { custom: "Custom match", duel: "Two players", practice: "Practice", settings: "Settings" }[kind];
    const go = { custom: "Start match", duel: "Start match", practice: "Start practice" }[kind];
    const rows = at.list.filter((o) => !(kind === "duel" && o.solo));
    this.put(`<section class="sheet ${kind === "settings" ? "full" : "half"}" style="${keepScroll ? "animation:none" : ""}">
      <header>${BACK}<h2>${title}</h2><small>${kind === "settings" ? "" : esc(this.summary(data))}</small></header>
      <div class="tabs" role="tablist">${pages.map((p) => `<button role="tab" data-tab="${p.id}" aria-selected="${p === at}">${p.name}</button>`).join("")}</div>
      <div class="body">${rows.map((o) => this.field(o, data, kind)).join("")}${kind === "settings" && at.id === "sound" ? '<div class="two" style="margin-top:22px"><button class="go plain" data-go="defaults">Default settings</button><button class="go plain" data-go="forget">Clear records</button></div>' : ""}</div>
      ${go ? `<footer><button class="go" data-go="start-${kind}">${go}</button></footer>` : ""}
    </section>`, kind);
    this.tab = at.id;
    const b = this.menu.querySelector(".body");
    if (old) b.scrollTop = old;
    this.paint(b, data);
    for (const row of b.querySelectorAll(".teams")) {
      const s = row.querySelector("[aria-checked=true]");
      if (s) row.scrollLeft = s.offsetLeft - row.clientWidth / 2 + 46;
    }
    if (kind !== "settings") this.theme(data.team);
  }
  summary(d) {
    return `${PITCHES[d.pitch].name}, ${WEATHERS[d.weather].name.toLowerCase()}, ${TIMES[d.time].name.toLowerCase()}`;
  }
  field(o, data, kind) {
    const v = data[o.key];
    const at = `data-key="${o.key}"`;
    const pick = (l, cls) => `${at} data-v="${esc(l.v)}" role="radio" aria-checked="${l.v === v}" class="${cls}"`;
    if (o.kind === "teams") {
      const name = kind === "duel" ? { team: "Player 1", opponent: "Player 2" }[o.key] : o.name;
      return `<div class="opt" role="radiogroup" aria-label="${name}"><h3>${name}<em>${esc(TEAMS[v].note)}</em></h3><div class="teams">${TEAM_KEYS.map((k) => `<button ${pick({ v: k }, "team")}><img src="${flag(k)}" alt="" loading="lazy">${esc(TEAMS[k].name)}</button>`).join("")}</div></div>`;
    }
    if (o.kind === "chips") {
      const l = o.list.concat(o.hosts ? TEAM_KEYS.filter((k) => k !== data.team && k !== data.opponent).map((k) => ({ v: k, name: TEAMS[k].ground.city })) : []);
      const names = o.hosts ? { team: TEAMS[data.team].ground.city, opponent: TEAMS[data.opponent].ground.city } : {};
      return `<div class="opt" role="radiogroup" aria-label="${o.name}"><h3>${o.name}</h3><div class="chips">${l.map((c) => `<button ${pick(c, "chip")}>${esc(o.hosts && names[c.v] ? `${c.name}, ${names[c.v]}` : c.name)}</button>`).join("")}</div></div>`;
    }
    if (o.kind === "cards") return `<div class="opt" role="radiogroup" aria-label="${o.name}"><h3>${o.name}</h3><div class="cards ${o.pair ? "pair" : ""}">${o.list.map((c) => `<button ${pick(c, "card")}>${o.art ? `<canvas width="200" height="100" data-art="${o.art}" data-of="${c.v}"></canvas>` : ""}<b>${esc(c.name)}</b><span>${esc(c.note || "")}</span></button>`).join("")}</div></div>`;
    if (o.kind === "switch") return `<div class="line"><span id="l-${o.key}">${o.name}${o.note ? `<small>${esc(o.note)}</small>` : ""}</span><button class="sw" role="switch" ${at} data-v="${!v}" aria-labelledby="l-${o.key}" aria-checked="${!!v}"></button></div>`;
    if (o.kind === "slider") return `<label class="line"><span>${o.name}</span><input type="range" min="0" max="1" step="0.05" value="${v}" id="s-${o.key}" ${at}></label>`;
    if (o.kind === "target") {
      const n = Number(v);
      const own = n > 0;
      const c = (val, name, on) => `<button class="chip" role="radio" ${at} data-v="${val}" aria-checked="${on}">${name}</button>`;
      const limit = data.overs ? "" : "<em>No target when you bat until out</em>";
      return `<div class="opt" role="radiogroup" aria-label="Target"><h3>Target${limit}</h3><div class="chips">${c("chase", "Set by the other side", v === "chase")}${c("none", "Just bat", v === "none")}${c("24", "Choose", own)}</div>${own ? `<div class="line"><span>Runs to win</span><div class="step"><button data-step="-1" aria-label="Fewer">−</button><output>${n}</output><button data-step="1" aria-label="More">+</button></div></div>` : ""}</div>`;
    }
    return "";
  }
  /** Little pictures on the ground cards. */
  paint(root, data) {
    const soil = TEAMS[data.home === "team" ? data.team : data.home === "opponent" ? data.opponent : data.home]?.ground || TEAMS.ind.ground;
    for (const c of root.querySelectorAll("canvas[data-art]")) {
      const g = c.getContext("2d");
      const { art, of } = c.dataset;
      const luck = seeded(of.length * 31 + of.charCodeAt(0));
      const [W, H] = [200, 100];
      if (art === "pitch") {
        const p = PITCHES[of];
        const col = (k, a = 1) => `rgba(${p.tone.map((v) => Math.round(Math.min(1, v * k) * 255)).join()},${a})`;
        g.fillStyle = soil.grass;
        g.fillRect(0, 0, W, H);
        g.save();
        g.beginPath();
        g.moveTo(74, -4);
        g.lineTo(126, -4);
        g.lineTo(196, H + 4);
        g.lineTo(4, H + 4);
        g.fillStyle = col(1);
        g.fill();
        g.clip();
        for (let i = 0; i < 500; i++) {
          g.fillStyle = luck() < p.grass * 0.7 ? `rgba(86,112,48,${0.2 + luck() * 0.3})` : col(0.7 + luck() * 0.6, 0.35);
          g.fillRect(luck() * W, luck() * H, 2 + luck() * 9, 1 + luck() * 3);
        }
        g.strokeStyle = "rgba(48,30,18,.75)";
        for (let i = 0; i < p.crack * 20; i++) {
          g.lineWidth = 0.6 + luck() * 1.3;
          g.beginPath();
          let [x, y] = [luck() * W, luck() * H];
          g.moveTo(x, y);
          for (let j = 0; j < 5; j++) g.lineTo((x += luck.bell() * 9), (y += luck.bell() * 8));
          g.stroke();
        }
        if (p.wet) {
          g.fillStyle = `rgba(190,214,230,${0.14 + p.wet * 0.2})`;
          for (let i = 0; i < 7; i++) (g.beginPath(), g.ellipse(30 + luck() * 140, 20 + luck() * 70, 8 + luck() * 22, 2 + luck() * 6, 0, 0, 7), g.fill());
        }
        g.restore();
        g.fillStyle = "#fff";
        g.fillRect(20, 76, 160, 3);
        for (const x of [90, 100, 110]) g.fillRect(x - 1.5, 38, 3, 46);
      } else {
        const night = art === "time" && of === "night";
        const dusk = art === "time" && of === "evening";
        const sky = { clear: ["#3f86cf", "#bfdcf0"], overcast: ["#8f9aa4", "#c9d0d5"], humid: ["#9fb4bd", "#e3dfcf"], windy: ["#4d8fcb", "#d5e6ef"], rain: ["#5e6a74", "#98a4ac"], day: ["#3f86cf", "#cfe5f2"], evening: ["#4b5c96", "#ffb673"], night: ["#050a18", "#1a2742"] }[of];
        const r = g.createLinearGradient(0, 0, 0, 74);
        r.addColorStop(0, sky[0]);
        r.addColorStop(1, sky[1]);
        g.fillStyle = r;
        g.fillRect(0, 0, W, H);
        const cloud = (x, y, s, a) => {
          g.fillStyle = `rgba(255,255,255,${a})`;
          for (let i = 0; i < 7; i++) (g.beginPath(), g.arc(x + (i - 3) * s * 0.55, y + Math.abs(i - 3) * s * 0.12 + luck() * 3, s * (0.75 - Math.abs(i - 3) * 0.12), 0, 7), g.fill());
        };
        if (of === "clear" || of === "day" || dusk || of === "humid") {
          g.fillStyle = dusk ? "#fff0c4" : "#fff7dc";
          g.globalAlpha = of === "humid" ? 0.6 : 1;
          g.beginPath();
          g.arc(dusk ? 40 : 150, dusk ? 62 : 26, 12, 0, 7);
          g.fill();
          g.globalAlpha = 1;
        }
        if (of === "overcast" || of === "rain") for (let i = 0; i < 6; i++) cloud(i * 40, 10 + luck() * 30, 24, 0.22);
        if (of === "windy") for (let i = 0; i < 3; i++) cloud(30 + i * 62, 18 + i * 12, 11, 0.85);
        if (of === "rain") {
          g.strokeStyle = "rgba(230,240,248,.7)";
          g.lineWidth = 1.4;
          for (let i = 0; i < 46; i++) {
            const [x, y] = [luck() * W, luck() * H];
            g.beginPath();
            g.moveTo(x, y);
            g.lineTo(x - 3, y + 13);
            g.stroke();
          }
        }
        g.fillStyle = night ? "#23512f" : dusk ? "#6a7d3a" : of === "rain" ? "#3f6b3a" : "#4f8a3c";
        g.fillRect(0, 74, W, 26);
        g.fillStyle = night ? "#1a2030" : "#5b6570";
        g.fillRect(0, 60, W, 14);
        if (night) for (const x of [34, 166]) {
          g.fillStyle = "#cfd6de";
          g.fillRect(x - 1.5, 22, 3, 52);
          const q = g.createRadialGradient(x, 20, 1, x, 20, 34);
          q.addColorStop(0, "rgba(255,255,255,.95)");
          q.addColorStop(1, "rgba(200,220,255,0)");
          g.fillStyle = q;
          g.fillRect(x - 34, -14, 68, 68);
        }
        if (of === "windy") {
          g.fillStyle = "#b01c26";
          g.beginPath();
          g.moveTo(120, 30);
          g.quadraticCurveTo(138, 22, 152, 30);
          g.lineTo(150, 42);
          g.quadraticCurveTo(136, 34, 120, 42);
          g.fill();
          g.fillStyle = "#eee";
          g.fillRect(118, 28, 2, 46);
        }
      }
    }
  }
  tour() {
    this.put(`<section class="sheet full"><header>${BACK}<h2>World tour</h2><small>${tour.stars.reduce((a, b) => a + (b || 0), 0)} of ${TOUR.length * 3} stars</small></header>
      <div class="body"><div class="opt"><h3>Your side<em>${esc(TEAMS[tour.team].note)}</em></h3><div class="teams">${TEAM_KEYS.map((k) => `<button class="team" data-side="${k}" role="radio" aria-checked="${k === tour.team}"><img src="${flag(k)}" alt="">${esc(TEAMS[k].name)}</button>`).join("")}</div></div>
      <ol class="stops">${TOUR.map((s, i) => {
        const h = s.host === tour.team ? "sco" : s.host;
        return `<li><button data-stop="${i}" ${i > tour.stop ? "disabled" : ""}><img src="${flag(h)}" alt=""><span><b>${esc(TEAMS[h].ground.city)}</b><small>${esc(s.line)}. ${s.target} to win from ${s.overs} over${s.overs > 1 ? "s" : ""}, ${LEVELS[s.level].name.toLowerCase()}</small></span>${stars(tour.stars[i] || 0)}</button></li>`;
      }).join("")}</ol></div></section>`, "tour");
    this.theme(tour.team);
    const s = this.menu.querySelector(".teams [aria-checked=true]");
    if (s) s.parentElement.scrollLeft = s.offsetLeft - s.parentElement.clientWidth / 2 + 46;
  }
  records() {
    const r = records;
    const f = (k, v) => `<div><dt>${k}</dt><dd>${v}</dd></div>`;
    this.put(`<section class="sheet full"><header>${BACK}<h2>Records</h2></header><div class="body"><dl class="facts">
      ${f("Runs", r.runs)}${f("Balls faced", r.balls)}${f("Highest innings", r.best)}${f("Runs per 100 balls", r.balls ? Math.round((r.runs / r.balls) * 100) : "–")}${f("Fours", r.fours)}${f("Sixes", r.sixes)}${f("Longest six", r.longest ? `${r.longest} m` : "–")}${f("Perfectly timed", r.perfect)}${f("Matches won", `${r.wins}/${r.played}`)}${f("Times out", r.outs)}${f("Survival best", r.survival || "–")}${f("Survival, balls", r.survivalBalls || "–")}
    </dl></div></section>`, "records");
  }
  how() {
    // angles as they look on the screen: 180 is down it
    const at = (deg, r) => [160 + Math.sin((deg * Math.PI) / 180) * r, 150 - Math.cos((deg * Math.PI) / 180) * r];
    const names = [[0, "Straight"], [47, "Cover drive"], [92, "Cut"], [137, "Late cut"], [-24, "On drive"], [-60, "Flick"], [-98, "Pull, sweep"], [-142, "Glance"], [180, "Scoop"]];
    const lefty = settings.hand === "left" ? -1 : 1;
    const down = settings.aim !== "up";
    const turn = (d) => (down ? 180 + d * lefty : -d * lefty);
    this.put(`<section class="sheet full"><header>${BACK}<h2>How to play</h2></header><div class="body how">
      <p>You watch from the main camera, facing the batter. One swipe plays the shot. It can start anywhere on the screen.</p>
      <svg viewBox="0 0 320 306" role="img" aria-label="Swipe directions and the shots they play"><ellipse cx="160" cy="150" rx="116" ry="122" fill="#5b8a3e"/><ellipse cx="160" cy="150" rx="62" ry="66" fill="#6b9a49"/><rect x="152" y="${down ? 142 : 66}" width="16" height="92" fill="#d9c08c"/>
      ${names.map(([d, n]) => { const q = turn(d); const [x1, y1] = at(q, 26); const [x2, y2] = at(q, 92); const [x3, y3] = at(q, 107); const low = Math.cos((q * Math.PI) / 180) < -0.95; return `<path d="M${x1} ${y1}L${x2} ${y2}" stroke="#fff" stroke-width="3.500" stroke-linecap="round" opacity=".9"/><circle cx="${x2}" cy="${y2}" r="4.500" fill="#fff"/><text x="${Math.min(268, Math.max(52, x3))}" y="${y3 + (low ? 14 : 4) - (Math.cos((q * Math.PI) / 180) > 0.95 ? 5 : 0)}" text-anchor="middle" font-size="13.500" font-weight="800" fill="#fff" stroke="#24401c" stroke-width="3.500" paint-order="stroke">${n}</text>`; }).join("")}
      <circle cx="160" cy="150" r="13" fill="#b01c26" stroke="#fff" stroke-width="2.500"/></svg>
      <h3>Direction</h3><p>${down ? "The ball goes where you swipe on the screen: down is back past the bowler, up is behind the wicket." : "Up plays straight, back past the bowler; down plays behind the wicket."} Left and right are as you see them. The batter picks the shot that suits the ball: swipe to the side at a short one and you get a cut or a pull, at a full one a drive or a flick.</p>
      <h3>Power</h3><p>Long and fast is hard, short is soft, and a tiny swipe is a block. ${settings.loft === "button" ? "Press Loft before the ball to hit it in the air." : "Past three-quarter power the guide changes colour: that ball is going up. Clear the fielder or be caught."}</p>
      <h3>Timing</h3><p>Swipe as the ball reaches the batter, just after it bounces. A little early or late still works. Too early drags it, or gets an edge; too late and you miss.</p>
      <h3>Read the ball</h3><p>The ring on the pitch shows where it will land. Wait for spin and seam: if you commit before it bounces, the bat goes where the ball was meant to be, not where it went.</p>
      <h3>Leave it</h3><p>Wide balls cost the bowler a run. Press Leave, or do nothing. Not if it is straight.</p>
      <h3>The field</h3><p>The small map shows every fielder. Hit the gaps.</p>
      <h3>Conditions</h3><p>Green pitches seam. Dry and dusty ones turn. Cloud and damp air make a new ball swing. Slow pitches hold the ball up, so swipe later. Wind carries a high hit or holds it back.</p>
      </div></section>`, "how");
  }
  pause(match) {
    this.put(`<section class="sheet" style="padding-bottom:calc(var(--b) + 14px)"><header style="padding-left:18px"><h2>Paused</h2><small>${esc(match)}</small></header><div class="body" style="flex:none"><button class="go" data-go="resume">Carry on</button><div class="two"><button class="go plain" data-go="settings-in">Settings</button><button class="go plain" data-go="how-in">How to play</button><button class="go plain" data-go="again">Start again</button><button class="go plain" data-go="quit">Leave match</button></div></div></section>`, "pause");
  }
  /** After the last ball. v: verdict; m: match; shots: where they went. */
  result(m, v, { stars: won = null, next = null, shots = [], ground, side } = {}) {
    const rows = m.innings.filter((i) => i.legal || i.balls.length);
    const last = m.innings[m.turn];
    const sr = last.legal ? Math.round((last.runs / last.legal) * 100) : 0;
    this.theme(v.title.startsWith(TEAMS[m.o.opponent].name) && m.mode !== "duel" ? m.o.opponent : m.batting);
    this.put(`<section class="sheet result"><div class="top"><h2>${esc(v.title)}</h2><p>${esc(v.line)}</p>${won === null ? "" : stars(won)}</div><div class="body">
      <div class="wagon">${this.wagon(shots, ground, side)}<dl class="facts" style="gap:0 14px"><div><dt>Score</dt><dd>${last.runs}/${last.wickets}</dd></div><div><dt>Overs</dt><dd>${Math.floor(last.legal / 6)}.${last.legal % 6}</dd></div><div><dt>Fours</dt><dd>${last.fours}</dd></div><div><dt>Sixes</dt><dd>${last.sixes}</dd></div></dl></div>
      ${rows.map((i) => `<div class="opt"><h3>${esc(m.mode === "duel" ? `${i.name}, ${TEAMS[i.team].name}` : "Ball by ball")}<em>${m.mode === "duel" ? `${i.runs}/${i.wickets}` : `${sr} runs per 100 balls`}</em></h3><div class="balls">${i.balls.slice(-60).map((b) => chip(b)).join("")}</div></div>`).join("")}
      </div><footer>${next ? `<button class="go" data-go="${next.go}">${next.name}</button>` : ""}<div class="two" ${next ? "" : 'style="margin-top:0"'}><button class="go ${next ? "plain" : ""}" data-go="again">Play again</button><button class="go plain" data-go="home">Main menu</button></div></footer></section>`, "result");
  }
  handover(m) {
    const a = m.innings[0];
    this.theme(m.innings[1].team);
    this.put(`<section class="sheet result"><div class="top"><h2>Player 2 to bat</h2><p>${esc(TEAMS[m.innings[1].team].name)} need ${m.target} to win</p></div><div class="body"><div class="opt"><h3>Player 1, ${esc(TEAMS[a.team].name)}<em>${a.runs}/${a.wickets}</em></h3><div class="balls">${a.balls.slice(-60).map(chip).join("")}</div></div></div><footer><button class="go" data-go="second">Hand over and start</button></footer></section>`, "handover");
  }
  wagon(shots, ground, side) {
    const { square: a, straight: b } = ground || RANGE.normal;
    return `<svg viewBox="${-a - 4} ${-b - 4} ${2 * a + 8} ${2 * b + 8}" role="img" aria-label="Where the shots went"><g transform="rotate(180)"><ellipse rx="${a}" ry="${b}" fill="#5b8a3e"/><ellipse rx="27" ry="37" fill="#6b9a49"/><rect x="-1.800" y="-10.500" width="3.600" height="21" fill="#d9c08c"/>${shots.map((s) => `<path d="M0 8.800L${s.x.toFixed(1)} ${s.z.toFixed(1)}" stroke="${s.out ? "#b01c26" : s.runs === 6 ? "#ffd23e" : s.runs === 4 ? "#ffffff" : "#ffffff88"}" stroke-width="${s.runs >= 4 || s.out ? 2 : 1.2}"/>`).join("")}</g></svg>`;
  }

  /* --------------------------------------------------------------- presses */
  click(e) {
    const b = e.target.closest("button");
    if (!b || b.disabled) return;
    const d = b.dataset;
    this.on.click?.();
    if (d.go) return this.on.go(d.go);
    if (d.tab) return this.options(this.page, d.tab);
    if (d.stop) return this.on.stop(+d.stop);
    if (d.side) {
      tour.team = d.side;
      keep();
      this.tour();
      return this.on.preview();
    }
    if (d.ask) return this.on.ask(d.ask, d.v);
    if (d.step) {
      custom.target = String(Math.min(400, Math.max(1, Number(custom.target) + Number(d.step))));
      keep();
      return this.options(this.page, this.tab, true);
    }
    if (d.key) {
      const data = this.page === "settings" ? settings : this.page === "practice" ? practice : custom;
      const was = data[d.key];
      data[d.key] = typeof was === "boolean" ? d.v === "true" : typeof was === "number" ? Number(d.v) : d.v;
      if (d.key === "team" && data.opponent === data.team) data.opponent = data.team === was ? "aus" : was;
      if (d.key === "opponent" && data.opponent === data.team) data.team = was;
      if (data.opponent === data.team) data.opponent = data.team === "aus" ? "ind" : "aus";
      if (data.home === data.team) data.home = "team";
      else if (data.home === data.opponent) data.home = "opponent";
      keep();
      this.on.changed(this.page, d.key);
      this.options(this.page, this.tab, true);
    }
  }
  slide(e) {
    const k = e.target.dataset.key;
    if (!k) return;
    settings[k] = Number(e.target.value);
    keep();
    this.on.changed("settings", k);
  }

  /* ----------------------------------------------------------- scoreboard */
  hud(on) {
    $("hud").hidden = !on;
    if (!on) for (const id of ["tv", "splash", "ball-info", "timing", "hint", "net", "lbw", "third", "tag"]) $(id).hidden = true;
  }
  board(m) {
    const i = m.now;
    const t = TEAMS[i.team];
    $("b-flag").src = flag(i.team);
    $("b-code").textContent = t.code;
    $("b-runs").textContent = i.runs;
    $("b-wkts").textContent = `/${i.wickets}`;
    $("b-overs").textContent = m.oversText;
    $("b-of").textContent = m.mode === "practice" ? "nets" : m.overs ? `of ${m.overs}` : m.mode === "survival" ? "until out" : "overs";
    const c = $("chase");
    c.hidden = m.target === null;
    if (m.target !== null) c.textContent = m.need ? `Need ${m.need}${m.overs ? ` from ${m.left}` : ""}` : "Target reached";
    // the two batters, the one facing first
    const [a, b] = [i.pair[i.on], i.pair[1 - i.on]];
    $("pair").innerHTML = m.mode === "practice" ? "" : `<b>${a.runs}* <small>(${a.balls})</small></b><span>${b.runs} <small>(${b.balls})</small></span>`;
    $("pair").hidden = m.mode === "practice";
    // this over, or the one just finished
    const all = i.balls;
    const over = Math.max(0, i.legal && !m.inOver ? m.over - 1 : m.over);
    const now = all.filter((b) => b.over === over);
    const legal = now.filter((b) => !b.extra).length;
    $("over").innerHTML = now.slice(-9).map((b) => chip(b)).join("") + '<i class="none"></i>'.repeat(Math.max(0, 6 - legal));
  }
  conditions(o, wind, side) {
    const w = Math.hypot(wind[0], wind[2]);
    const a = Math.round((Math.atan2(-wind[0], wind[2]) * 180) / Math.PI); // as we see it
    $("cond").innerHTML = `${esc(PITCHES[o.pitch].name)} · ${esc(WEATHERS[o.weather].name)}${w >= 2 ? ` · <svg viewBox="0 0 24 24" style="transform:rotate(${a}deg)" aria-hidden="true"><path d="M12 21V4M5 11l7-7 7 7"/></svg> ${Math.round(w * (settings.units === "mph" ? 2.237 : 3.6))}` : ""}`;
    this.side = side;
    return OUTFIELDS[o.outfield];
  }
  map(men, ground, shot = null) {
    const { square: a, straight: b } = ground;
    $("map").innerHTML = `<svg viewBox="${-a - 3} ${-b - 3} ${2 * a + 6} ${2 * b + 6}"><g transform="rotate(180)"><ellipse rx="${a}" ry="${b}" fill="#3f7a35" fill-opacity=".86" stroke="#fff" stroke-width="2.200"/><rect x="-2.400" y="-11" width="4.800" height="22" fill="#e2cb98"/>${shot ? `<path d="M0 8.800L${shot.x.toFixed(1)} ${shot.z.toFixed(1)}" stroke="${shot.out ? "#ff5a64" : "#fff"}" stroke-width="3.400" stroke-linecap="round"/>` : ""}${men.map((m) => `<circle cx="${m.x.toFixed(1)}" cy="${m.z.toFixed(1)}" r="4.300" fill="${m.keeper || m.bowler ? "#10161b" : "#ffd23e"}" stroke="#10161b" stroke-width="1"/>`).join("")}<circle cx="0" cy="8.800" r="4.300" fill="#fff" stroke="#10161b" stroke-width="1.400"/></g></svg>`;
  }
  /** Things that only show while the ball is being bowled. */
  live(on) {
    $("map").style.opacity = on ? 1 : 0;
    $("tools").hidden = !on;
    $("strip").style.opacity = $("info").style.opacity = on ? 1 : 0;
    $("tv").hidden = on;
    if (on) for (const id of ["third", "lbw", "tag"]) $(id).hidden = true;
  }
  tools({ manual, loft, practice: nets, foot, up }) {
    $("t-back").hidden = $("t-front").hidden = !manual;
    $("t-back").classList.toggle("on", foot === "back");
    $("t-front").classList.toggle("on", foot === "front");
    $("t-loft").hidden = !loft;
    $("t-loft").setAttribute("aria-pressed", !!up);
    $("t-next").hidden = !nets;
  }
  flashFor(id, ms, f) {
    const e = $(id);
    clearTimeout(this.timers[id]);
    e.hidden = true;
    void e.offsetWidth;
    f(e);
    e.hidden = false;
    if (ms) this.timers[id] = setTimeout(() => (e.hidden = true), ms);
  }
  hide(...ids) {
    for (const id of ids) $(id).hidden = true;
  }
  ball(d) {
    this.flashFor("ball-info", 0, () => {
      $("bi-speed").textContent = speed(d.kmh);
      $("bi-kind").textContent = `${d.kind}, ${d.length.toLowerCase()}`;
    });
  }
  timing(t, win) {
    this.flashFor("timing", 1100, (e) => {
      e.querySelector("b").textContent = t.word;
      e.querySelector("u").style.left = `${mix(50, t.ms > 0 ? 97 : 3, Math.min(1, Math.abs(t.ms) / 1000 / (win * 2.6)))}%`;
    });
  }
  hint(text, ms = 0) {
    this.flashFor("hint", ms, (e) => (e.textContent = text));
  }
  third(a, b, ms = 0) {
    this.flashFor("third", ms, (e) => {
      e.querySelector("b").textContent = a;
      e.querySelector("span").textContent = b;
    });
  }
  tag(text) {
    const e = $("tag");
    e.hidden = !text;
    e.textContent = text || "";
  }
  splash(big, small, out = false) {
    this.flashFor("splash", 1700, (e) => {
      e.className = `${big.length > 4 ? "long" : big === "SIX" ? "" : "mid"} ${out ? "out" : ""}`;
      e.querySelector("b").textContent = big;
      e.querySelector("span").textContent = small;
      e.querySelector("span").hidden = !small;
    });
  }
  wipe() {
    const w = $("wipe");
    w.classList.remove("sweep");
    void w.offsetWidth;
    w.classList.add("sweep");
  }
  lbw(l) {
    const k = (v) => (/In line|Hitting/.test(v) ? "red" : /call/.test(v) ? "sky" : "");
    const e = $("lbw");
    this.hide("ball-info", "third");
    e.hidden = false;
    e.innerHTML = [["Pitching", l.pitched], ["Impact", l.impact], ["Wickets", l.wickets]].map(([a, b], i) => `<div style="animation-delay:${0.25 + i * 0.5}s"><span>${a}</span><b class="${k(b)}">${b}</b></div>`).join("");
  }
  net(open, ask) {
    const e = $("net");
    e.hidden = !open;
    $("tools").style.visibility = open ? "hidden" : "";
    if (!open) return;
    const groups = NETS[0].list.filter((o) => ["bowling", "length", "line", "kind"].includes(o.key));
    const scroll = [...e.querySelectorAll(".row")].map((r) => r.scrollLeft);
    e.innerHTML = groups.map((o) => `<h3>${o.name}</h3><div class="row">${o.list.map((c) => `<button class="chip" data-ask="${o.key}" data-v="${c.v}" aria-pressed="${ask[o.key] === c.v}">${esc(c.name)}</button>`).join("")}</div>`).join("") + '<div style="padding:4px 16px 0"><button class="go" data-go="bowl">Bowl it</button></div>';
    e.querySelectorAll(".row").forEach((r, i) => (r.scrollLeft = scroll[i] || 0));
  }
}
function chip(b) {
  if (b.out) return '<i class="out">W</i>';
  if (b.extra) return "<i>Wd</i>";
  return `<i class="${b.boundary === 4 ? "four" : b.boundary === 6 ? "six" : ""}">${b.runs || "·"}</i>`;
}
