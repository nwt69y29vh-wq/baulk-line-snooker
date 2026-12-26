/** textures.js: everything that looks printed, mown, painted or stitched is
 *  drawn here on canvases, so the game ships almost no pictures. */
import * as THREE from "../../vendor/three.min.js";
import { PITCH } from "../config.js";
import { clamp, mix, seeded } from "../core/vec.js";

const canvas = (w, h) => Object.assign(document.createElement("canvas"), { width: w, height: h });
const FONT = "Archivo, 'Helvetica Neue', Arial, sans-serif";
export const type = (px, weight = 800, stretch = "condensed") => `${stretch} ${weight} ${px}px ${FONT}`;

function wrap(c, { repeat = false, srgb = true, aniso = 8, mip = true } = {}) {
  const t = new THREE.CanvasTexture(c);
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = aniso;
  t.generateMipmaps = mip;
  if (!mip) t.minFilter = THREE.LinearFilter;
  return t;
}

/** Tiling smooth noise, `oct` octaves, as numbers 0..1. */
function field(size, cells, oct, luck) {
  const out = new Float32Array(size * size);
  let amp = 1;
  let sum = 0;
  for (let o = 0; o < oct; o++, cells *= 2, amp *= 0.5) {
    const g = Float32Array.from({ length: cells * cells }, () => luck());
    sum += amp;
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        const [u, v] = [(x / size) * cells, (y / size) * cells];
        const [i, j] = [Math.floor(u), Math.floor(v)];
        let [f, h] = [u - i, v - j];
        f = f * f * (3 - 2 * f);
        h = h * h * (3 - 2 * h);
        const at = (a, b) => g[((j + b) % cells) * cells + ((i + a) % cells)];
        out[y * size + x] += amp * ((at(0, 0) * (1 - f) + at(1, 0) * f) * (1 - h) + (at(0, 1) * (1 - f) + at(1, 1) * f) * h);
      }
  }
  return out.map((v) => v / sum);
}

/** Noise in four strengths, for shaders: r broad, g fine, b very fine, a streaks. */
let noiseTex = null;
export function noise() {
  if (noiseTex) return noiseTex;
  const S = 256;
  const luck = seeded(5);
  const [a, b, c] = [field(S, 4, 5, luck), field(S, 24, 3, luck), field(S, 96, 2, luck)];
  const d = new Uint8Array(S * S * 4);
  for (let i = 0; i < S * S; i++) {
    d[i * 4] = a[i] * 255;
    d[i * 4 + 1] = b[i] * 255;
    d[i * 4 + 2] = c[i] * 255;
    d[i * 4 + 3] = b[(i * 7) % (S * S)] * 255;
  }
  noiseTex = new THREE.DataTexture(d, S, S);
  noiseTex.wrapS = noiseTex.wrapT = THREE.RepeatWrapping;
  noiseTex.magFilter = THREE.LinearFilter;
  noiseTex.minFilter = THREE.LinearMipmapLinearFilter;
  noiseTex.generateMipmaps = true;
  noiseTex.anisotropy = 8;
  noiseTex.needsUpdate = true;
  return noiseTex;
}

/** Cut grass seen from standing height; a grey tile, coloured by the shader. */
let grassTex = null;
export function grass() {
  if (grassTex) return grassTex;
  const S = 512;
  const c = canvas(S, S);
  const g = c.getContext("2d");
  const luck = seeded(3);
  g.fillStyle = "#7c7c7c";
  g.fillRect(0, 0, S, S);
  g.lineCap = "round";
  for (let i = 0; i < 26000; i++) {
    const [x, y] = [luck() * S, luck() * S];
    const l = 3 + luck() * 9;
    const a = -Math.PI / 2 + luck.bell() * 0.55;
    const v = 60 + luck() * 150;
    g.strokeStyle = `rgba(${v},${v},${v * 0.92},${0.25 + luck() * 0.35})`;
    g.lineWidth = 0.7 + luck() * 0.9;
    for (const ox of [0, x < 12 ? S : x > S - 12 ? -S : 0]) for (const oy of [0, y < 12 ? S : y > S - 12 ? -S : 0]) {
      g.beginPath();
      g.moveTo(x + ox, y + oy);
      g.lineTo(x + ox + Math.cos(a) * l, y + oy + Math.sin(a) * l);
      g.stroke();
    }
  }
  grassTex = wrap(c, { repeat: true, srgb: false });
  return grassTex;
}

/** The strip: soil, grass left on, cracks, scuffs and damp. */
export function strip(p, soil, seed, big = true) {
  const [W, H] = big ? [768, 4096] : [384, 2048];
  const c = canvas(W, H);
  const g = c.getContext("2d", { willReadFrequently: true });
  const luck = seeded(seed);
  const S = 256;
  const [broad, fine, grit] = [field(S, 4, 5, luck), field(S, 20, 3, luck), field(S, 90, 2, luck)];
  const s = new THREE.Color(soil).convertLinearToSRGB();
  const base = [0, 1, 2].map((i) => mix(p.tone[i], [s.r, s.g, s.b][i], 0.3));
  const green = [0.44, 0.52, 0.25];
  const im = g.createImageData(W, H);
  const d = im.data;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const at = (f, a, b) => f[(((y * b * S) / H) & (S - 1)) * S + (((x * a * S) / W) & (S - 1))];
      const b = at(broad, 1.1, 5) - 0.5;
      const f = at(fine, 2.3, 9) - 0.5;
      const k = at(grit, 3, 17) - 0.5;
      const roll = at(fine, 7, 0.7) - 0.5; // streaks from the roller
      let v = 1 + b * 0.28 + f * 0.17 + k * 0.2 + roll * 0.09;
      const leaf = clamp(p.grass * 1.15 * (0.55 + 1.7 * (at(fine, 1.7, 7.3) - 0.35) + b * 0.9));
      const wet = p.wet * clamp(0.5 + b * 2.2);
      v *= 1 - wet * 0.32;
      const o = (y * W + x) * 4;
      for (let i = 0; i < 3; i++) d[o + i] = 255 * clamp(mix(base[i] * v, green[i] * (0.86 + k * 0.6 + f * 0.4), leaf));
      // soft edges into the square
      const e = Math.min(x, W - 1 - x) / W;
      const ends = Math.min(y, H - 1 - y) / H;
      d[o + 3] = 255 * clamp((e - 0.012 + f * 0.022 + k * 0.02) / 0.012) * clamp((ends - 0.002 + f * 0.006) / 0.008);
    }
  g.putImageData(im, 0, 0);
  const m = H / (PITCH.strip * 2); // pixels to a metre
  const mx = W / (PITCH.width + 0.16);
  // cracks: dark lines that wander and fork
  const crack = (x, y, a, len, w) => {
    g.beginPath();
    g.moveTo(x, y);
    while (len > 0) {
      a += luck.bell() * 0.5;
      const l = 8 + luck() * 22;
      x += Math.cos(a) * l * (mx / m);
      y += Math.sin(a) * l;
      len -= l;
      g.lineTo(x, y);
      if (luck() < 0.09 && w > 0.8) {
        g.stroke();
        crack(x, y, a + (luck() < 0.5 ? 1 : -1) * 0.9, len * 0.5, w * 0.7);
        g.lineWidth = w;
        g.beginPath();
        g.moveTo(x, y);
      }
    }
    g.lineWidth = w;
    g.stroke();
  };
  const n = Math.round(p.crack * p.crack * (big ? 130 : 80));
  for (const [dx, col] of [[1.6, "rgba(255,240,205,.16)"], [0, "rgba(38,24,14,.62)"]]) {
    const keep = seeded(seed + 9);
    g.save();
    g.translate(dx, dx);
    g.strokeStyle = col;
    for (let i = 0; i < n; i++) {
      const w = (0.5 + keep() * 1.7) * (big ? 1.35 : 0.8);
      g.lineWidth = w;
      crack(keep() * W, keep() * H, keep() < 0.55 ? Math.PI / 2 + keep.bell() * 0.3 : keep.bell() * 0.4, (120 + keep() * 420) * (big ? 1 : 0.5), w);
    }
    g.restore();
  }
  // footholds and guard marks
  for (const end of [PITCH.half - PITCH.popping, -(PITCH.half - PITCH.popping)]) {
    const y0 = (end + PITCH.strip) * m;
    for (let i = 0; i < 900; i++) {
      const side = luck() < 0.5 ? -1 : 1;
      const x = W / 2 + (side * 0.42 + luck.bell() * 0.24) * mx;
      const y = y0 - Math.sign(end) * (0.12 + luck.bell() * 0.42) * m;
      const v = luck();
      g.fillStyle = v < 0.55 ? `rgba(58,40,24,${0.05 + 0.1 * luck()})` : `rgba(240,220,180,${0.04 + 0.09 * luck()})`;
      g.beginPath();
      g.ellipse(x, y, (1 + luck() * 5) * (big ? 1.4 : 0.8), (1 + luck() * 7) * (big ? 1.4 : 0.8), luck() * 3, 0, 7);
      g.fill();
    }
  }
  return wrap(c, { aniso: 16 });
}

/** Leather: two halves, a raised seam of six rows of stitches, a little wear. */
export function leather(kind) {
  const [W, H] = [1024, 512];
  const c = canvas(W, H);
  const b = canvas(W, H);
  const g = c.getContext("2d");
  const h = b.getContext("2d");
  const luck = seeded(17);
  const col = { red: ["#8e1418", "#6d0d12", "#e9ddc4"], white: ["#eceae2", "#cfccc0", "#2f6b3e"], pink: ["#e0337a", "#b81f5c", "#1c1c1c"] }[kind];
  g.fillStyle = col[0];
  g.fillRect(0, 0, W, H);
  h.fillStyle = "#808080";
  h.fillRect(0, 0, W, H);
  for (let i = 0; i < 2600; i++) {
    g.fillStyle = luck() < 0.6 ? col[1] : "rgba(255,255,255,.5)";
    g.globalAlpha = 0.05 + luck() * 0.12;
    g.beginPath();
    g.ellipse(luck() * W, luck() * H, 1 + luck() * 14, 1 + luck() * 4, luck() * 3, 0, 7);
    g.fill();
  }
  g.globalAlpha = 1;
  // seam round the equator
  g.fillStyle = col[1];
  g.fillRect(0, H / 2 - 27, W, 54);
  h.fillStyle = "#b8b8b8";
  h.fillRect(0, H / 2 - 27, W, 54);
  for (const [y, len] of [[-22, 7], [-13, 6], [-4.5, 6], [4.5, 6], [13, 6], [22, 7]]) {
    for (let x = 0; x < W; x += 12.8) {
      const s = (y > 0 ? 1 : -1) * 3;
      for (const [k, style] of [[g, col[2]], [h, "#ffffff"]]) {
        k.strokeStyle = style;
        k.lineWidth = 3.4;
        k.lineCap = "round";
        k.beginPath();
        k.moveTo(x + 2, H / 2 + y - s * 0.5);
        k.lineTo(x + 2 + len, H / 2 + y + s * 0.5);
        k.stroke();
      }
    }
  }
  h.fillStyle = "#505050";
  h.fillRect(0, H / 2 - 1, W, 2);
  // the quarter seam and the gold stamp
  g.strokeStyle = col[1];
  g.lineWidth = 2;
  g.beginPath();
  g.moveTo(W * 0.25, 0);
  g.lineTo(W * 0.25, H);
  g.moveTo(W * 0.75, 0);
  g.lineTo(W * 0.75, H);
  g.stroke();
  g.fillStyle = kind === "white" ? "#2c4a6d" : "#d8b45c";
  g.textAlign = "center";
  g.font = type(30, 800);
  g.fillText("MIDDLE STUMP", W * 0.5, H * 0.27);
  g.font = type(20, 600);
  g.fillText("FIVE LAYER · 156 g", W * 0.5, H * 0.33);
  return { map: wrap(c), bump: wrap(b, { srgb: false }) };
}

/** Willow: grains down the blade, a sticker, a few red cherries. */
export function willow(accent, name) {
  const [W, H] = [256, 1024];
  const c = canvas(W, H);
  const g = c.getContext("2d");
  const luck = seeded(23);
  const grd = g.createLinearGradient(0, 0, W, 0);
  grd.addColorStop(0, "#d4ab6e");
  grd.addColorStop(0.5, "#e8c48b");
  grd.addColorStop(1, "#d0a566");
  g.fillStyle = grd;
  g.fillRect(0, 0, W, H);
  for (let i = 0; i < 9; i++) {
    const x = (i + 0.5) * (W / 9) + luck.bell() * 3;
    g.strokeStyle = `rgba(150,98,48,${0.25 + luck() * 0.25})`;
    g.lineWidth = 1 + luck() * 1.6;
    g.beginPath();
    for (let y = 0; y <= H; y += 32) g.lineTo(x + Math.sin(y * 0.004 + i) * 4 + luck.bell() * 0.6, y);
    g.stroke();
  }
  for (let i = 0; i < 1400; i++) {
    g.fillStyle = `rgba(${luck() < 0.5 ? "110,70,32" : "255,236,196"},${0.03 + luck() * 0.05})`;
    g.fillRect(luck() * W, luck() * H, 1, 8 + luck() * 60);
  }
  // sticker near the shoulders
  g.save();
  g.translate(W / 2, H * 0.2);
  g.fillStyle = accent;
  g.beginPath();
  g.moveTo(-W * 0.34, -120);
  g.lineTo(W * 0.34, -150);
  g.lineTo(W * 0.34, 40);
  g.lineTo(-W * 0.34, 140);
  g.fill();
  g.fillStyle = "rgba(255,255,255,.95)";
  g.fillRect(-W * 0.34, 20, W * 0.68, 9);
  g.rotate(-Math.PI / 2);
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.font = type(74, 900);
  g.fillText(name, 38, 0);
  g.restore();
  // marks where the ball has been
  for (let i = 0; i < 7; i++) {
    g.fillStyle = `rgba(150,28,26,${0.1 + luck() * 0.18})`;
    g.beginPath();
    g.arc(W * (0.3 + luck() * 0.4), H * (0.6 + luck() * 0.22), 9 + luck() * 9, 0, 7);
    g.fill();
  }
  return wrap(c);
}

/** Front and back of a shirt: left half chest, right half back. */
export function badge({ name, code, number, ink, whites, accent }) {
  const S = 512;
  const c = canvas(S * 2, S);
  const g = c.getContext("2d");
  g.textAlign = "center";
  g.fillStyle = ink;
  // A generic crest on the heart side: three stumps in a shield.
  const crest = (x, y, k) => {
    g.save();
    g.translate(x, y);
    g.scale(k, k);
    g.fillStyle = accent;
    g.beginPath();
    g.moveTo(-26, -32);
    g.lineTo(26, -32);
    g.lineTo(26, 6);
    g.quadraticCurveTo(24, 28, 0, 40);
    g.quadraticCurveTo(-24, 28, -26, 6);
    g.fill();
    g.fillStyle = "#fff";
    for (const o of [-11, 0, 11]) g.fillRect(o - 2.4, -16, 4.8, 38);
    g.fillRect(-14, -21, 13, 4);
    g.fillRect(1, -21, 13, 4);
    g.restore();
  };
  crest(S * 0.725, S * 0.2, whites ? 1.05 : 0.95);
  if (!whites) {
    g.font = type(name.length > 10 ? 62 : 82, 900);
    g.fillStyle = ink;
    g.fillText(name.toUpperCase(), S / 2, S * 0.5, S * 0.84);
  }
  g.fillStyle = whites ? "#39404a" : ink;
  g.font = type(whites ? 150 : 210, 900);
  g.fillText(String(number), S * 1.5, S * (whites ? 0.6 : 0.68));
  g.font = type(whites ? 46 : 58, 800);
  g.fillText(whites ? code : name.toUpperCase(), S * 1.5, S * 0.24, S * 0.8);
  const t = wrap(c, { aniso: 4 });
  return t;
}

/** White stumps with a coloured top, and the name of the ground down them. */
export function stumpSkin(accent, words) {
  const c = canvas(64, 512);
  const g = c.getContext("2d");
  g.fillStyle = "#f1f1ee";
  g.fillRect(0, 0, 64, 512);
  g.fillStyle = accent;
  g.fillRect(0, 0, 64, 92);
  g.fillRect(0, 330, 64, 42);
  g.save();
  g.translate(32, 200);
  g.rotate(Math.PI / 2);
  g.fillStyle = accent;
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.font = type(34, 800);
  g.fillText(words.toUpperCase(), 6, 0, 210);
  g.restore();
  g.fillStyle = "#fff";
  g.beginPath();
  g.arc(32, 351, 10, 0, 7);
  g.fill();
  return wrap(c);
}

/** The boards round the rope; text can be changed while the game runs. */
export class Boards {
  constructor(accent) {
    this.c = canvas(2048, 64);
    this.t = wrap(this.c, { repeat: true, mip: false });
    this.accent = accent;
    this.say(["MIDDLE STUMP"]);
  }
  say(words, loud = false) {
    const g = this.c.getContext("2d");
    const [W, H] = [2048, 64];
    g.fillStyle = loud ? this.accent : "#0d1420";
    g.fillRect(0, 0, W, H);
    g.textBaseline = "middle";
    g.textAlign = "center";
    const n = loud ? 8 : words.length * Math.max(1, Math.round(6 / words.length));
    for (let i = 0; i < n; i++) {
      const w = words[i % words.length];
      const x = (i + 0.5) * (W / n);
      if (!loud && i % 2) {
        g.fillStyle = this.accent;
        g.fillRect(x - W / n / 2, 0, W / n, H);
      }
      g.fillStyle = "#fff";
      g.font = type(loud ? 56 : 42, 900, loud ? "expanded" : "normal");
      g.fillText(w, x, H / 2 + 3, (W / n) * 0.88);
    }
    this.t.needsUpdate = true;
  }
}

/** The big screen. */
export class Screen {
  constructor() {
    this.c = canvas(512, 288);
    this.t = wrap(this.c, { mip: false });
  }
  show({ a, b, big, small, accent }) {
    const g = this.c.getContext("2d");
    g.fillStyle = "#070b12";
    g.fillRect(0, 0, 512, 288);
    g.fillStyle = accent;
    g.fillRect(0, 0, 512, 54);
    g.fillStyle = "#fff";
    g.textBaseline = "middle";
    g.textAlign = "center";
    g.font = type(34, 800, "normal");
    g.fillText(`${a} v ${b}`, 256, 29);
    g.font = type(130, 900, "normal");
    g.fillText(big, 256, 158, 480);
    g.font = type(32, 700, "normal");
    g.fillStyle = "#cfd8e6";
    g.fillText(small, 256, 250, 480);
    this.t.needsUpdate = true;
  }
}

/** Foliage drawn dab by dab: "oak" | "round" | "gum" | "palm". */
export function tree(kind, seed = 1) {
  const S = 256;
  const c = canvas(S, S);
  const g = c.getContext("2d");
  const luck = seeded(seed * 77);
  g.strokeStyle = kind === "gum" ? "#a59a88" : "#4a3a28";
  g.lineCap = "round";
  if (kind === "palm") {
    g.lineWidth = 9;
    g.beginPath();
    g.moveTo(S * 0.5, S);
    g.quadraticCurveTo(S * 0.44, S * 0.6, S * 0.52, S * 0.3);
    g.stroke();
    for (let i = 0; i < 15; i++) {
      const a = (i / 15) * Math.PI * 2 + luck() * 0.3;
      const l = S * (0.26 + luck() * 0.1);
      const [x0, y0] = [S * 0.52, S * 0.3];
      const [x1, y1] = [x0 + Math.cos(a) * l, y0 + Math.sin(a) * l * 0.55 + S * 0.09];
      const [cx, cy] = [x0 + Math.cos(a) * l * 0.55, y0 + Math.sin(a) * l * 0.5 - S * 0.09];
      for (let k = 0.05; k < 1; k += 0.035) {
        const q = 1 - k;
        const [x, y] = [q * q * x0 + 2 * q * k * cx + k * k * x1, q * q * y0 + 2 * q * k * cy + k * k * y1];
        const v = 48 + luck() * 60 + (y < y0 ? 28 : 0);
        g.strokeStyle = `rgb(${v * 0.62},${v},${v * 0.38})`;
        g.lineWidth = 2.2;
        for (const s of [-1, 1]) {
          g.beginPath();
          g.moveTo(x, y);
          g.lineTo(x + Math.cos(a) * 6 + s * 5, y + 15 * (1 - k * 0.5));
          g.stroke();
        }
      }
    }
    return wrap(c, { aniso: 2 });
  }
  const tall = kind === "gum";
  g.lineWidth = tall ? 9 : 14;
  g.beginPath();
  g.moveTo(S / 2, S);
  g.lineTo(S / 2, S * 0.5);
  g.stroke();
  const blobs = [];
  for (let i = 0; i < (tall ? 14 : 34); i++) {
    // filling out an oval crown
    const a = luck() * 6.283;
    const q = Math.sqrt(luck()) * (tall ? 0.24 : 0.3);
    blobs.push([S * (0.5 + Math.cos(a) * q), S * ((tall ? 0.34 : 0.42) + Math.sin(a) * q * (tall ? 1.05 : 0.85)), S * (0.09 + luck() * 0.06)]);
  }
  blobs.sort((a, b) => b[1] - a[1]);
  for (const [bx, by, r] of blobs)
    for (let i = 0; i < 330; i++) {
      const a = luck() * 6.283;
      const q = Math.sqrt(luck()) * r;
      const [x, y] = [bx + Math.cos(a) * q, by + Math.sin(a) * q * 0.8];
      const lit = clamp(0.5 - ((y - by) / r) * 0.45 - ((x - bx) / r) * 0.15 + luck.bell() * 0.16);
      const v = mix(34, 122, lit);
      g.fillStyle = `rgba(${v * (tall ? 0.82 : 0.68)},${v},${v * (tall ? 0.62 : 0.4)},.85)`;
      g.beginPath();
      g.ellipse(x, y, 1.6 + luck() * 2.4, 1.2 + luck() * 1.8, luck() * 3, 0, 7);
      g.fill();
    }
  return wrap(c, { aniso: 2 });
}

/** A brick pavilion with balconies: front elevation. */
export function pavilionFront() {
  const c = canvas(1024, 512);
  const g = c.getContext("2d");
  const luck = seeded(4);
  g.fillStyle = "#9a5340";
  g.fillRect(0, 0, 1024, 512);
  for (let y = 0; y < 512; y += 6) for (let x = (y / 6) % 2 ? -8 : 0; x < 1024; x += 16) {
    g.fillStyle = `rgba(${luck() < 0.5 ? "60,24,18" : "214,140,110"},${luck() * 0.16})`;
    g.fillRect(x, y, 15, 5);
  }
  const cream = "#efe6d2";
  for (const [y, h] of [[96, 120], [252, 120], [408, 104]]) {
    g.fillStyle = "#241c1a";
    g.fillRect(150, y, 724, h);
    g.fillStyle = cream;
    for (let x = 150; x <= 874; x += 72.4) g.fillRect(x - 5, y - 8, 10, h + 8);
    g.fillRect(140, y - 14, 744, 12);
    if (y < 400) {
      g.fillRect(150, y + h - 44, 724, 5);
      for (let x = 150; x < 874; x += 12) g.fillRect(x, y + h - 44, 3, 44);
    }
    for (let x = 160; x < 860; x += 13) {
      g.fillStyle = ["#3b4a63", "#6a5a48", "#8b8f98", "#403032", "#c5bba6"][Math.floor(luck() * 5)];
      g.beginPath();
      g.arc(x + luck() * 6, y + h - 62 + luck() * 9, 5, 0, 7);
      g.fill();
      g.fillRect(x - 3, y + h - 56, 11, 16);
    }
  }
  for (const x of [40, 944]) for (const y of [90, 246, 400]) {
    g.fillStyle = cream;
    g.fillRect(x - 24, y, 88, 100);
    g.fillStyle = "#2c3a48";
    g.fillRect(x - 16, y + 8, 72, 84);
    g.fillStyle = cream;
    g.fillRect(x + 17, y + 8, 5, 84);
    g.fillRect(x - 16, y + 46, 72, 5);
  }
  g.fillStyle = cream;
  g.beginPath();
  g.arc(512, 44, 34, 0, 7);
  g.fill();
  g.strokeStyle = "#241c1a";
  g.lineWidth = 4;
  g.beginPath();
  g.moveTo(512, 44);
  g.lineTo(512, 20);
  g.moveTo(512, 44);
  g.lineTo(530, 52);
  g.stroke();
  return wrap(c);
}

/** A soft round glow. */
export function glow() {
  const c = canvas(128, 128);
  const g = c.getContext("2d");
  const r = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  r.addColorStop(0, "rgba(255,255,255,1)");
  r.addColorStop(0.12, "rgba(255,255,255,.75)");
  r.addColorStop(0.35, "rgba(220,232,255,.2)");
  r.addColorStop(1, "rgba(200,220,255,0)");
  g.fillStyle = r;
  g.fillRect(0, 0, 128, 128);
  return wrap(c, { mip: false });
}
/** A small dark scuff, for where balls have landed. */
export function scuff() {
  const c = canvas(64, 64);
  const g = c.getContext("2d");
  const luck = seeded(2);
  for (let i = 0; i < 160; i++) {
    g.fillStyle = `rgba(${luck() < 0.7 ? "50,34,20" : "230,210,170"},${0.05 + luck() * 0.09})`;
    g.beginPath();
    g.ellipse(32 + luck.bell() * 7, 32 + luck.bell() * 10, 1 + luck() * 4, 1 + luck() * 4, 0, 0, 7);
    g.fill();
  }
  return wrap(c);
}
/** Soft dark patch for under people's feet, as an alpha map. */
export function patch() {
  const c = canvas(64, 64);
  const g = c.getContext("2d");
  g.fillStyle = "#000";
  g.fillRect(0, 0, 64, 64);
  const r = g.createRadialGradient(32, 32, 2, 32, 32, 31);
  r.addColorStop(0, "#fff");
  r.addColorStop(0.45, "#777");
  r.addColorStop(1, "#000");
  g.fillStyle = r;
  g.fillRect(0, 0, 64, 64);
  return wrap(c, { srgb: false });
}
/** What stands beyond the ground, all the way round: trees, roofs, towers.
 *  `built` 0..1 is how much of it is town. Tiles sideways. */
export function skyline(built, foliage, seed) {
  const [W, H] = [2048, 128];
  const c = canvas(W, H);
  const g = c.getContext("2d");
  const luck = seeded(seed);
  const col = (r, q, b, a = 1) => `rgba(${r},${q},${b},${a})`;
  for (let x = 0; x < W; ) {
    const w = 26 + luck() * 64;
    if (luck() < built) {
      const h = 26 + Math.pow(luck(), 2.4) * 88;
      const v = 112 + luck() * 60;
      g.fillStyle = col(v, v * 0.97, v * 0.94);
      g.fillRect(x, H - h, w * 0.8, h);
      g.fillStyle = col(v * 0.62, v * 0.66, v * 0.72);
      for (let y = H - h + 5; y < H - 10; y += 7) for (let k = 4; k < w * 0.8 - 5; k += 7) if (luck() < 0.8) g.fillRect(x + k, y, 3.6, 3.8);
    }
    x += w;
  }
  const n = foliage === "none" ? 0 : Math.round(150 * (1 - built * 0.55));
  for (let i = 0; i < n; i++) {
    const x = luck() * W;
    const r = 13 + luck() * 20;
    const y = H - r * (0.7 + luck() * 0.7);
    for (let k = 0; k < 130; k++) {
      const a = luck() * 6.283;
      const q = Math.sqrt(luck()) * r;
      const lit = clamp(0.5 - (Math.sin(a) * q) / r * 0.5 + luck.bell() * 0.14);
      const v = mix(44, 112, lit);
      g.fillStyle = col(v * 0.72, v, v * 0.46, 0.9);
      for (const o of [0, x < 40 ? W : x > W - 40 ? -W : 0]) (g.beginPath(), g.arc(x + o + Math.cos(a) * q, y + Math.sin(a) * q * 0.85, 1.6 + luck() * 2, 0, 7), g.fill());
    }
  }
  g.fillStyle = col(66, 88, 42);
  g.fillRect(0, H - 9, W, 9);
  return wrap(c, { repeat: true, aniso: 4 });
}
