/**
 * boards.js: pictures for the LED boards, the balcony ribbon and the big
 * screens. All of it is the game's own branding.
 */
import { POOL } from "../which.js";
import * as THREE from "../../vendor/three.min.js";

const GAME = POOL ? "8-BALL POOL" : "SNOOKER";
const SAID = POOL
  ? { order: "CALL YOUR POCKET", big: "8", under: "SAVE IT FOR LAST", side: "ONE RACK AT A TIME" }
  : { order: "BEST OF ORDER, PLEASE", big: "147", under: "THE MAXIMUM", side: "ONE FRAME AT A TIME" };
const NAME = POOL ? "BAULK LINE 8-BALL" : "BAULK LINE SNOOKER";
const FACE = '"Barlow Condensed", "Arial Narrow", sans-serif';
const GOLD = "#f4cf4e";
const PALE = "#eaf3f8";
const SOFT = "#cfdbe4"; // large lettering, so that it never glares

/** The game's badge: the D, the baulk line and a ball on it. */
function badge(g, x, y, r, ink = PALE, ball = GOLD) {
  g.save();
  g.translate(x, y);
  g.strokeStyle = ink;
  g.lineWidth = r * 0.16;
  g.lineCap = "round";
  g.beginPath();
  g.moveTo(0, -r);
  g.lineTo(0, r);
  g.stroke();
  g.beginPath();
  g.arc(0, 0, r * 0.62, Math.PI / 2, -Math.PI / 2);
  g.stroke();
  g.fillStyle = ball;
  g.beginPath();
  g.arc(0, 0, r * 0.27, 0, 7);
  g.fill();
  g.restore();
}

/** Words set wide, as on a broadcast board. Returns how wide they came out. */
function words(g, text, x, y, px, { ink = PALE, weight = 700, space = 0.04, align = "center" } = {}) {
  g.font = `${weight} ${px}px ${FACE}`;
  g.fillStyle = ink;
  g.textBaseline = "middle";
  g.textAlign = "left";
  const w = [...text].reduce((s, c) => s + g.measureText(c).width + px * space, -px * space);
  let at = align === "center" ? x - w / 2 : align === "right" ? x - w : x;
  for (const c of text) {
    g.fillText(c, at, y + px * 0.04);
    at += g.measureText(c).width + px * space;
  }
  return w;
}

const texture = (c) => {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
};

/** Slanting blades of light, the pattern behind all the branding. */
function blades(g, x, y, w, h, tones) {
  g.save();
  g.beginPath();
  g.rect(x, y, w, h);
  g.clip();
  tones.forEach(([at, wide, tone]) => {
    g.fillStyle = tone;
    g.beginPath();
    g.moveTo(x + at * w, y + h);
    g.lineTo(x + at * w + wide * w, y + h);
    g.lineTo(x + at * w + wide * w + h * 0.55, y);
    g.lineTo(x + at * w + h * 0.55, y);
    g.fill();
  });
  g.restore();
}

export const STRIP = { px: 2048, h: 224, ribbon: 64, metres: 8 };
/**
 * The perimeter boards: three rows in one picture. The first goes along the
 * ends (and, where it wraps round, across the corners), the second along the
 * sides, the last round the balcony.
 */
export function boardTexture() {
  const { px: W, h: H, ribbon } = STRIP;
  const c = document.createElement("canvas");
  c.width = W;
  c.height = H * 2 + ribbon;
  const g = c.getContext("2d");
  const base = (y, a, b) => {
    const k = g.createLinearGradient(0, y, 0, y + H);
    k.addColorStop(0, a);
    k.addColorStop(1, b);
    g.fillStyle = k;
    g.fillRect(0, y, W, H);
  };
  const small = Math.round(H * 0.27);

  // Ends: the title, large, over a dark strap.
  base(0, "#0a3a86", "#0a2350");
  blades(g, 0, small, W, H - small, [[0.04, 0.05, "rgba(40,120,220,.32)"], [0.1, 0.012, "rgba(120,200,255,.4)"], [0.86, 0.05, "rgba(40,120,220,.32)"], [0.92, 0.012, "rgba(120,200,255,.4)"]]);
  g.fillStyle = "#05080f";
  g.fillRect(0, 0, W, small);
  const mid = small + (H - small) / 2;
  badge(g, W / 2 - 384, mid, 38, SOFT);
  words(g, "BAULK LINE", W / 2 - 70, mid, 112, { weight: 800, ink: SOFT });
  words(g, GAME, W / 2 + (POOL ? 420 : 392), mid, POOL ? 60 : 74, { ink: GOLD, weight: 600, space: 0.1 });
  for (const [x, t] of [[0.5, SAID.order], [0.27, NAME], [0.73, NAME]]) words(g, t, x * W, small / 2, 34, { weight: 600, space: 0.12, ink: x === 0.5 ? GOLD : "#8fa3b4" });
  // The corners: the highest break there is.
  for (const x of [0, W]) {
    words(g, SAID.big, x, mid, POOL ? 150 : 128, { ink: GOLD, weight: 800 });
    words(g, SAID.under, x, small / 2, 34, { weight: 600, space: 0.12, ink: "#8fa3b4" });
  }

  // Sides: quieter, more of it.
  base(H, "#08111f", "#0a1c3c");
  g.fillStyle = "#0b4a8f";
  g.fillRect(0, H + H - small, W, small);
  blades(g, 0, H, W, H - small, [[0.31, 0.03, "rgba(30,96,190,.45)"], [0.355, 0.008, "rgba(120,200,255,.35)"], [0.67, 0.03, "rgba(30,96,190,.45)"], [0.715, 0.008, "rgba(120,200,255,.35)"]]);
  const up = H + (H - small) / 2;
  const w = words(g, "BAULK LINE", W / 2 + 40, up, 104, { weight: 800, ink: SOFT });
  badge(g, W / 2 + 40 - w / 2 - 52, up, 36, SOFT);
  for (const x of [0.17, 0.85]) words(g, GAME, W * x, up, POOL ? 56 : 66, { ink: GOLD, weight: 600, space: 0.16 });
  for (const x of [0.17, 0.5, 0.85]) words(g, SAID.side, W * x, 2 * H - small / 2, 32, { weight: 600, space: 0.12, ink: "#c3d6e6" });

  // The ribbon round the balcony.
  g.fillStyle = "#061330";
  g.fillRect(0, 2 * H, W, ribbon);
  for (let i = 0; i < 4; i++) {
    const x = (W * (i + 0.5)) / 4;
    const l = words(g, NAME, x, 2 * H + ribbon / 2, 38, { weight: 600, space: 0.1, ink: i % 2 ? "#8fd0ff" : PALE });
    badge(g, x - l / 2 - 26, 2 * H + ribbon / 2, 15);
  }
  return texture(c);
}

/** The big screens: a canvas that the score is painted on. */
export const SCREEN = { w: 1536, h: 512 };
export function screenTexture() {
  const c = document.createElement("canvas");
  c.width = SCREEN.w;
  c.height = SCREEN.h;
  const t = texture(c);
  t.wrapS = THREE.ClampToEdgeWrapping;
  t.anisotropy = 4;
  return t;
}
/** @param {object|null} s { names, scores, frames, active } */
export function paintScreen(t, s) {
  const g = t.image.getContext("2d");
  const { w, h } = SCREEN;
  const bg = g.createLinearGradient(0, 0, w, h);
  bg.addColorStop(0, "#071c4a");
  bg.addColorStop(0.5, "#0b2f74");
  bg.addColorStop(1, "#1b1552");
  g.fillStyle = bg;
  g.fillRect(0, 0, w, h);
  blades(g, 0, 0, w, h, [[-0.1, 0.09, "rgba(60,140,240,.22)"], [0.02, 0.02, "rgba(130,210,255,.28)"], [0.78, 0.1, "rgba(120,90,240,.24)"], [0.92, 0.02, "rgba(190,160,255,.3)"]]);
  if (!s) {
    const l = words(g, "BAULK LINE", w / 2 + 84, h * 0.42, 208, { weight: 800 });
    badge(g, w / 2 + 84 - l / 2 - 74, h * 0.42, 92);
    words(g, GAME, w / 2, h * 0.78, 84, { ink: GOLD, weight: 600, space: POOL ? 0.24 : 0.42 });
  } else {
    [0, 1].forEach((i) => {
      const y = h * (i ? 0.72 : 0.3);
      const on = i === s.active;
      g.fillStyle = on ? "rgba(4,12,34,.72)" : "rgba(4,12,34,.42)";
      g.fillRect(150, y - 88, w - 300, 176);
      if (on) {
        g.fillStyle = GOLD;
        g.fillRect(150, y - 88, 18, 176);
      }
      g.textBaseline = "middle";
      g.fillStyle = on ? "#fbe48f" : "#dce9f4";
      g.font = `700 112px ${FACE}`;
      g.textAlign = "left";
      g.fillText(s.names[i], 210, y + 6, 700);
      g.textAlign = "right";
      g.font = `500 88px ${FACE}`;
      g.fillText(s.frames[i], w - 420, y + 6);
      g.font = `800 150px ${FACE}`;
      g.fillText(s.scores[i], w - 190, y + 8);
    });
  }
  t.needsUpdate = true;
}
