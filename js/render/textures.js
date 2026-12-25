/**
 * textures.js: every surface is generated on a canvas at start-up, so the game
 * ships no image files and works offline.
 */
import * as THREE from "../../vendor/three.min.js";

/* ---- small deterministic value noise ---- */
const P = new Uint8Array(512);
{
  let s = 1234567;
  const base = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 255; i > 0; i--) {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    const j = s % (i + 1);
    [base[i], base[j]] = [base[j], base[i]];
  }
  for (let i = 0; i < 512; i++) P[i] = base[i & 255];
}
const fade = (t) => t * t * (3 - 2 * t);
/** Tileable value noise in 0..1; px, py are the tile periods. */
function noise(x, y, px = 256, py = 256) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const fx = fade(x - xi);
  const fy = fade(y - yi);
  const h = (a, b) => P[(P[((a % px) + px) % px & 255] + (((b % py) + py) % py)) & 511] / 255;
  const a = h(xi, yi);
  const b = h(xi + 1, yi);
  const c = h(xi, yi + 1);
  const d = h(xi + 1, yi + 1);
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}

function paint(w, h, fn) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const g = c.getContext("2d");
  const img = g.createImageData(w, h);
  const d = img.data;
  const out = [0, 0, 0, 255];
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0; x < w; x++, i += 4) {
      out[3] = 255;
      fn(x, y, out);
      d[i] = out[0];
      d[i + 1] = out[1];
      d[i + 2] = out[2];
      d[i + 3] = out[3];
    }
  }
  g.putImageData(img, 0, 0);
  return c;
}

function texture(canvas, { srgb = true, repeat = true, aniso = 8 } = {}) {
  const t = new THREE.CanvasTexture(canvas);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = aniso;
  return t;
}

/** Fractal noise, tileable: octaves of finer and fainter detail. */
function fractal(x, y, px, py, octaves, gain = 0.55) {
  let v = 0;
  let amp = 1;
  let sum = 0;
  for (let k = 0; k < octaves; k++) {
    v += amp * noise(x + k * 17, y + k * 31, px, py);
    sum += amp;
    amp *= gain;
    x *= 2;
    y *= 2;
    px *= 2;
    py *= 2;
  }
  return v / sum;
}

/** Turn a square height field (0..255, red channel) into a normal map with the
 *  height kept in alpha-free blue: xy slope, z height. */
function slopes(h, n, k) {
  const at = (x, y) => h[(((y + n) % n) * n + ((x + n) % n)) * 4];
  return texture(
    paint(n, n, (x, y, o) => {
      o[0] = 128 - (at(x + 1, y) - at(x - 1, y)) * k;
      o[1] = 128 + (at(x, y + 1) - at(x, y - 1)) * k;
      o[2] = at(x, y);
    }),
    { srgb: false, aniso: 16 }
  );
}

/**
 * Worsted baize from a hand's breadth away: thousands of short wool fibres,
 * brushed and ironed up the table, with the weave only just showing between
 * them. One tile is FIBRE_TILE of cloth; no patch in it is darker than another,
 * so it can repeat without being noticed.
 */
export const FIBRE_TILE = 0.062;
export function fibreTexture() {
  const n = 512;
  const c = document.createElement("canvas");
  c.width = c.height = n;
  const g = c.getContext("2d");
  const weave = paint(n, n, (x, y, o) => {
    const w = Math.sin((x * Math.PI) / 4) * Math.sin((y * Math.PI) / 4 + ((x >> 3) & 1) * Math.PI);
    o[0] = o[1] = o[2] = 112 + w * 10 + (noise(x / 3, y / 2, 171, 256) - 0.5) * 34;
  });
  g.drawImage(weave, 0, 0);
  let s = 99;
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  g.lineCap = "round";
  // Laid down in order, light over dark, so that each lies on the ones before.
  const N = 9000;
  for (let i = 0; i < N; i++) {
    const x = rnd() * n;
    const y = rnd() * n;
    const len = 12 + rnd() * 34;
    const stray = rnd() < 0.12;
    const a = (rnd() + rnd() + rnd() - 1.5) * (stray ? 2.4 : 0.62);
    const v = Math.round(48 + 92 * (i / N) + rnd() * 95);
    g.strokeStyle = `rgba(${v},${v},${v},${0.42 + 0.25 * rnd()})`;
    g.lineWidth = 0.8 + rnd() * 1.1;
    const dx = Math.cos(a) * len;
    const dy = Math.sin(a) * len;
    const bend = (rnd() - 0.5) * (stray ? 14 : 5);
    // Draw across the seams so the tile repeats cleanly.
    for (const ox of x + dx > n ? [0, -n] : [0])
      for (const oy of y + dy > n - 8 ? [0, -n] : y + dy < 8 ? [0, n] : [0]) {
        g.beginPath();
        g.moveTo(x + ox, y + oy);
        g.quadraticCurveTo(x + ox + dx / 2, y + oy + dy / 2 + bend, x + ox + dx, y + oy + dy);
        g.stroke();
      }
  }
  return slopes(g.getImageData(0, 0, n, n).data, n, 0.42);
}

/**
 * Slower variation in the cloth, brushed out along the table. Red: long, faint
 * streaks. Green: short ones.
 */
export function napTexture() {
  const n = 512;
  return texture(
    paint(n, n, (x, y, o) => {
      o[0] = 255 * fractal(x / 128, y / 25.6, 4, 20, 5, 0.68);
      o[1] = 255 * fractal(x / 25.6, y / 8, 20, 64, 4, 0.7);
      o[2] = 0;
    }),
    { srgb: false, aniso: 16 }
  );
}

/** Slow variation used for polish wear and chalk on the balls. */
export function mottleTexture() {
  return texture(
    paint(256, 256, (x, y, o) => {
      o[0] = 255 * (0.6 * noise(x / 32, y / 32, 8, 8) + 0.4 * noise(x / 11, y / 11, 23, 23));
      // Long streaks along the brushing direction.
      o[1] = 255 * (0.6 * noise(x / 64, y / 5, 4, 51) + 0.4 * noise(x / 32, y / 2, 8, 128));
      // Hairline scratches and fine dust, for polished balls.
      const fine = P[(P[x & 255] + y) & 511] / 255;
      const hair = noise(x / 40, y * 0.9 + noise(x / 25, y / 25, 10, 10) * 9, 6, 230);
      o[2] = 255 * Math.min(1, (hair > 0.86 ? (hair - 0.86) * 4 : 0) + (fine > 0.985 ? 0.8 : 0) + noise(x / 20, y / 20, 13, 13) * 0.35);
    }),
    { srgb: false }
  );
}

/**
 * French-polished mahogany. The grain runs along u. Red is the figure, green
 * the silvery cross-grain that comes and goes with the viewing angle, blue the
 * open pores. The shader mixes the colours, so one map serves rail and legs.
 */
export function woodTexture() {
  return texture(
    paint(1024, 512, (x, y, o) => {
      const warp = fractal(x / 256, y / 64, 4, 8, 3) * 46 + noise(x / 60, y / 32, 17, 16) * 5;
      const yy = y + warp;
      const bands = noise(x / 512, yy / 21.33, 2, 24);
      const thin = noise(x / 256, yy / 5.33, 4, 96);
      const streak = noise(x / 64, y / 2, 16, 256);
      const fine = noise(x / 14.6, y, 70, 512);
      const pores = noise(x / 20.5, y * 0.75, 50, 384);
      o[0] = 255 * Math.min(1, Math.max(0, 0.08 + bands * 0.42 + thin * 0.3 + (streak - 0.5) * 0.3 + (fine - 0.5) * 0.12 + 0.08));
      o[1] = 255 * fractal(x / 42.67 + noise(x / 100, y / 40, 10, 13) * 0.8, y / 170.67, 24, 3, 3, 0.5);
      o[2] = pores > 0.8 ? 255 * Math.min(1, (pores - 0.8) * 7) : 0;
    }),
    { srgb: false, aniso: 16 }
  );
}

/**
 * A hand-spliced cue unrolled: u runs from tip to butt, v round the cue. Ash
 * with chevron grain, four ebony points edged with veneer, then solid ebony.
 */
export function cueTexture(joint) {
  const w = 2048;
  const h = 128;
  return texture(
    paint(w, h, (x, y, o) => {
      const t = x / w;
      const a = (y / h) * 4; // four faces
      const face = Math.abs((a % 1) - 0.5) * 2; // 0 mid-face, 1 between points
      // Grain lines run the length and close into arrowheads on two sides.
      const arrow = Math.abs(((y / h) * 2) % 1 - 0.5) * 2;
      const g = noise(t * 26 + arrow * arrow * 3.2, y / 64, 256, 2);
      const line = Math.max(0, Math.sin((t * 46 + arrow * arrow * 9 + g * 2.4) * 6.283) - 0.72) * 2.6;
      const pores = noise(x / 9, y, 228, 128);
      const k = 1 - Math.min(1, line) * 0.34 * (0.4 + pores) - noise(x / 40, y / 3, 51, 43) * 0.08;
      let c = [222 * k, 194 * k * (0.98 + 0.02 * k), 148 * k * (0.94 + 0.06 * k)];
      const splice = joint - 0.03 - 0.2 * (1 - face); // each point is longest mid-face
      const d = t - splice;
      if (d > 0) {
        const e = 20 + noise(x / 60, y / 2, 34, 64) * 14;
        c = [e * 1.05, e * 0.84, e * 0.74];
      } else if (d > -0.0035) c = [196, 70, 44];
      else if (d > -0.0065) c = [232, 214, 170];
      o[0] = c[0];
      o[1] = c[1];
      o[2] = c[2];
    }),
    { aniso: 16 }
  );
}

/** Pebbled hide: slopes of a cell pattern, with creases between the cells. */
export function hideTexture() {
  const n = 256;
  const cells = 22;
  const pts = [];
  for (let j = 0; j < cells; j++)
    for (let i = 0; i < cells; i++) pts.push([i + 0.15 + 0.7 * (P[(i * 7 + j * 131) & 511] / 255), j + 0.15 + 0.7 * (P[(i * 53 + j * 17 + 99) & 511] / 255)]);
  const h = paint(n, n, (x, y, o) => {
    const u = (x / n) * cells + (noise(x / 9, y / 9, 28, 28) - 0.5) * 0.5;
    const v = (y / n) * cells + (noise(x / 9 + 40, y / 9, 28, 28) - 0.5) * 0.5;
    let a = 9;
    let b = 9;
    const ci = Math.floor(u);
    const cj = Math.floor(v);
    for (let j = -1; j <= 1; j++)
      for (let i = -1; i <= 1; i++) {
        const q = pts[((cj + j + cells) % cells) * cells + ((ci + i + cells) % cells)];
        const dx = q[0] + (ci + i - ((ci + i + cells) % cells)) - u;
        const dy = q[1] + (cj + j - ((cj + j + cells) % cells)) - v;
        const d = Math.hypot(dx, dy);
        if (d < a) (b = a), (a = d);
        else if (d < b) b = d;
      }
    const e = Math.min(1, (b - a) * 3.2);
    o[0] = o[1] = o[2] = 70 + 150 * (e * (2 - e)) + (noise(x / 2, y / 2, 128, 128) - 0.5) * 26;
  });
  return slopes(h.getContext("2d").getImageData(0, 0, n, n).data, n, 0.55);
}

/** Knotted cord net on transparent ground. */
export function netTexture() {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d");
  g.clearRect(0, 0, 128, 128);
  g.lineCap = "round";
  for (const [w, col] of [
    [15, "#6f6552"],
    [10, "#cfc4a6"],
  ]) {
    g.strokeStyle = col;
    g.lineWidth = w;
    g.beginPath();
    g.moveTo(-10, -10);
    g.lineTo(138, 138);
    g.moveTo(138, -10);
    g.lineTo(-10, 138);
    g.stroke();
  }
  return texture(c);
}

/** Plain arena carpet: a tight loop pile. */
export function carpetTexture() {
  const n = 256;
  return texture(
    paint(n, n, (x, y, o) => {
      const loop = 0.5 + 0.5 * Math.sin((x * Math.PI) / 4 + ((y >> 3) & 1) * Math.PI) * Math.sin((y * Math.PI) / 4);
      const g = P[(P[x & 255] + y) & 511] / 255;
      const m = noise(x / 40, y / 40, 6, 6);
      const v = 160 + loop * 34 + g * 26 + m * 10;
      o[0] = o[1] = o[2] = v;
    })
  );
}

/**
 * Bumps for skin and cloth, baked once so that phones need not work them out
 * for every pixel. Red and green: the slope of a soft, tileable field; blue:
 * its height; alpha: fine grain. A slope stores as slope / RELIEF + 0.5.
 */
export const RELIEF = 16;
export function reliefTexture() {
  const S = 256;
  const h = new Float32Array(S * S);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) h[y * S + x] = fractal((x / S) * 5, (y / S) * 5, 5, 5, 4, 0.48);
  const data = new Uint8Array(S * S * 4);
  const at = (x, y) => h[((y + S) % S) * S + ((x + S) % S)];
  const byte = (v) => Math.max(0, Math.min(255, Math.round(v * 255)));
  for (let y = 0, i = 0; y < S; y++)
    for (let x = 0; x < S; x++, i += 4) {
      data[i] = byte(((at(x + 1, y) - at(x - 1, y)) * S) / 2 / RELIEF + 0.5);
      data[i + 1] = byte(((at(x, y + 1) - at(x, y - 1)) * S) / 2 / RELIEF + 0.5);
      data[i + 2] = byte(at(x, y));
      data[i + 3] = byte(fractal((x / S) * 40, (y / S) * 40, 40, 40, 2, 0.6));
    }
  const t = new THREE.DataTexture(data, S, S, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}
