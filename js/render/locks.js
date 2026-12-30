/**
 * locks.js: long wavy hair, in locks. Each lock is a flat, tapering ribbon with
 * some thickness that grows from the scalp, lifts, falls the way the hair is
 * parted and turns up at its end. Together they lie like tiles, the upper ones
 * over the lower ones.
 *
 * One mesh a head, made once from the few numbers in STYLES, and carried by the
 * bone of the head.
 */
import * as THREE from "../../vendor/three.min.js";
import { surface } from "./lighting.js";
import { reliefTexture } from "./textures.js";
import data from "./player-data.js";

/**
 * part   where the parting runs, metres to the left of the middle
 * long   length of the locks on top, and `side` of the others
 * rise   how high the top stands
 * wave   how far a lock swings from side to side, radians, and how often
 * width  half the width of a lock
 * mess   how much each differs from its neighbours
 * flick  how far the ends turn away from the head
 */
export const STYLES = {
  jet: { seed: 5, part: 0.004, long: 0.108, side: 0.05, rise: 0.03, wave: [0.5, 0.8], width: 0.0092, mess: 0.26, flick: 0.012 },
  reid: { seed: 11, part: -0.012, long: 0.112, side: 0.047, rise: 0.027, wave: [0.45, 0.75], width: 0.0088, mess: 0.22, flick: 0.012 },
  cass: { seed: 29, part: -0.016, long: 0.098, side: 0.045, rise: 0.032, wave: [0.95, 1.2], width: 0.0096, mess: 0.5, rings: 15, loose: 0.16, flick: 0.012 },
};

/** Points across a lock: an arch, open underneath. */
const ACROSS = 4;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const mix = (a, b, k) => a + (b - a) * k;
const ramp = (v, a, b) => {
  const k = clamp((v - a) / (b - a), 0, 1);
  return k * k * (3 - 2 * k);
};
const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => {
  const l = Math.hypot(...a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const unpack = (b64, Type) => new Type(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)).buffer);

/** The skull as an ellipsoid: middle and three half axes, fitted to the scalp. */
function skull(p) {
  // x²·A + y²·B + z²·C + x·D + z·E = 1, least squares.
  const M = Array.from({ length: 5 }, () => new Array(6).fill(0));
  for (let i = 0; i < p.length; i += 3) {
    const [x, y, z] = [p[i], p[i + 1], p[i + 2] - 1.69];
    if (z < -0.03) continue;
    const r = [x * x, y * y, z * z, x, z, 1];
    for (let a = 0; a < 5; a++) for (let b = 0; b < 6; b++) M[a][b] += r[a] * r[b];
  }
  for (let i = 0; i < 5; i++) {
    let q = i;
    for (let k = i + 1; k < 5; k++) if (Math.abs(M[k][i]) > Math.abs(M[q][i])) q = k;
    [M[i], M[q]] = [M[q], M[i]];
    for (let k = 0; k < 5; k++) if (k !== i) for (let j = 5, f = M[k][i] / M[i][i]; j >= i; j--) M[k][j] -= f * M[i][j];
  }
  const [A, B, C, D, E] = M.map((r, i) => r[5] / r[i]);
  const [cx, cz] = [-D / (2 * A), -E / (2 * C)];
  const k = 1 + A * cx * cx + C * cz * cz;
  return { c: [cx, 0, cz + 1.69], r: [Math.sqrt(k / A), Math.sqrt(k / B), Math.sqrt(k / C)] };
}

const made = new Map();
function shapeOf(build) {
  if (made.has(build)) return made.get(build);
  const st = STYLES[build];
  const RINGS = st.rings ?? 11; // points along a lock
  const { scalp, unit: U, others } = data;
  const p = Float32Array.from(unpack(scalp.p, Int16Array), (v) => v * U);
  const d = unpack(others[build].hair, Int8Array);
  for (let i = 0; i < p.length; i++) p[i] += d[i] * others[build].hairUnit;
  const grow = unpack(scalp.grow, Int8Array);
  let s0 = st.seed * 7919;
  const rnd = () => {
    s0 = (s0 + 0x6d2b79f5) | 0;
    let t = Math.imul(s0 ^ (s0 >>> 15), 1 | s0);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const { c, r } = skull(p);
  /** On the skull, `h` above it; and the way out there. */
  const out = (q) => unit([(q[0] - c[0]) / (r[0] * r[0]), (q[1] - c[1]) / (r[1] * r[1]), (q[2] - c[2]) / (r[2] * r[2])]);
  const onto = (q) => {
    const u = [(q[0] - c[0]) / r[0], (q[1] - c[1]) / r[1], (q[2] - c[2]) / r[2]];
    const l = Math.hypot(...u) || 1;
    return [c[0] + (u[0] / l) * r[0], c[1] + (u[1] / l) * r[1], c[2] + (u[2] / l) * r[2]];
  };
  /** Which way hair lies at a place, along the skin. */
  const comb = (q, n, side) => {
    const [X, Z] = [(q[0] - c[0]) / r[0], (q[2] - c[2]) / r[2]];
    const top = ramp(Z, 0.3, 0.8);
    const front = ramp(X, 0.25, 0.85);
    const back = ramp(-X, 0.05, 0.7);
    const v = [mix(0.12 - 0.5 * back, 0.62 * front - 0.5 * back, top), side * mix(0.16, 1, top), -mix(1.05, 0.3, top) - 0.45 * front * (1 - top)];
    return unit(add(v, n, -dot(v, n)));
  };

  /* Where they grow: evenly over the scalp, closest along the parting. The
     lower ones first, so that the upper ones lie over them. */
  const n = p.length / 3;
  const roots = [];
  const order = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  for (const v of order) {
    if (grow[v * 4] < 8) continue;
    const q = [p[v * 3], p[v * 3 + 1], p[v * 3 + 2]];
    const high = ramp(q[2], 1.72, 1.77);
    const seam = Math.exp(-(((q[1] - st.part) / 0.02) ** 2)) * high;
    const near = st.width * (1.2 - 0.38 * high - 0.3 * seam);
    if (roots.some((o) => Math.hypot(o[0] - q[0], o[1] - q[1], o[2] - q[2]) < near)) continue;
    roots.push(q);
  }

  // Over them all, single hairs that lie a little apart from the rest.
  const loose = roots.length;
  for (let i = 0; i < loose * (st.loose ?? 0.45); i++) roots.push(roots[Math.floor(loose * (0.25 + 0.75 * rnd()))].slice());

  const pos = [];
  const nor = [];
  const along = [];
  const way = [];
  const idx = [];
  /** Neighbours swing together: a slow wave over the head. */
  const drift = (q) => Math.sin(q[0] * 38 + st.seed) * 1.3 + Math.sin(q[1] * 46 + q[2] * 31 + st.seed * 2) * 1.1;
  roots.forEach((root, id) => {
    const stray = id >= loose;
    const q0 = onto(root);
    const Z = (q0[2] - c[2]) / r[2];
    const X = (q0[0] - c[0]) / r[0];
    const top = ramp(Z, 0.3, 0.68);
    const front = ramp(X, 0.35, 0.8);
    const side = Math.sign(root[1] - st.part - (rnd() - 0.5) * 0.012 * st.mess) || 1;
    const len = mix(st.side, st.long, top) * (1 + (rnd() - 0.5) * st.mess * 1.2) * (1 + 0.1 * front * top);
    const [amp, freq] = [st.wave[0] * (0.75 + 0.5 * rnd()), st.wave[1] * (0.85 + 0.3 * rnd())];
    const phase = drift(root) + (rnd() - 0.5) * 6.283 * st.mess + (side > 0 ? 0 : Math.PI);
    const lean = (rnd() - 0.5) * (1.1 * st.mess + (stray ? 0.9 : 0));
    const high = st.rise * top * (0.75 + 0.5 * rnd()) + 0.003 + 0.006 * rnd() + (stray ? 0.002 + 0.006 * rnd() : 0);
    const w0 = stray ? 0.0011 + 0.0012 * rnd() : st.width * (0.8 + 0.4 * rnd()) * mix(0.8, 1.15, top);
    const shade = 0.86 + 0.28 * rnd();
    const turnUp = st.flick * (0.3 + 0.9 * rnd());
    const reach = rnd();
    let path;
    let ups;
    // Twice: the second time only as long as it has room, so that a lock ends
    // in a point above the eyes and the ears and is not cut off there.
    let far = len;
    for (let pass = 0; pass < 3; pass++) {
      const step = far / (RINGS - 1);
      path = [];
      ups = [];
      let q = q0;
      let stop = 0;
      for (let i = 0; i < RINGS; i++) {
        const t = i / (RINGS - 1);
        const m = out(q);
        const lift = high * Math.pow(Math.sin(Math.PI * Math.min(1, 0.2 + t * 0.72)), 0.8) + mix(0.002, 0.007, top) + turnUp * ramp(t, 0.62, 1);
        path.push(add(q, m, i ? lift : lift * 0.35));
        ups.push(m);
        const go = comb(q, m, side);
        const a = lean + amp * Math.sin(phase + 6.283 * freq * t) * ramp(t, 0, 0.3);
        const across = cross(m, go);
        const to = add(add([0, 0, 0], go, Math.cos(a)), across, Math.sin(a));
        q = onto(add(q, to, step));
        const ear = Math.abs(q[1]) > 0.06 && q[0] > -0.022 && q[0] < 0.05 && q[2] < 1.708;
        const brow = q[0] > 0.085 && q[2] < 1.706 + 0.02 * reach;
        if ((ear || brow) && !stop) stop = i + 1;
      }
      if (!stop) break;
      far *= Math.max(0.25, (stop - 0.4) / (RINGS - 1));
    }
    const base = pos.length / 3;
    for (let i = 0; i < RINGS; i++) {
      const t = i / (RINGS - 1);
      const T = unit(add(path[Math.min(RINGS - 1, i + 1)], path[Math.max(0, i - 1)], -1));
      const B = unit(cross(ups[i], T));
      const N = cross(T, B);
      // Narrow at the root, widest a third of the way, and down to a point.
      const w = w0 * mix(0.8, 1, far / len) * mix(0.55, 1, ramp(t, 0, 0.3)) * Math.pow(1 - Math.pow(t, 1.5), 0.95) + 0.0002;
      const over = lift0(path[i], c, r);
      for (let k = 0; k < ACROSS; k++) {
        const x = (k / (ACROSS - 1)) * 2 - 1;
        const y = 1 - x * x;
        pos.push(...add(add(path[i], B, x * w), N, (y * 0.52 - 0.3) * w));
        // Rounded, but as part of the whole head of hair.
        nor.push(...unit(add(add(add([0, 0, 0], N, 0.75), B, x * 0.95), ups[i], 0.45)));
        along.push(t, x, t * far + shade * 3, shade);
        way.push(...T, ramp(over, -0.002, 0.026));
      }
      if (i) for (let k = 0; k + 1 < ACROSS; k++) {
        const a = base + (i - 1) * ACROSS + k;
        idx.push(a, a + ACROSS, a + 1, a + 1, a + ACROSS, a + 1 + ACROSS);
      }
    }
  });
  const g = new THREE.BufferGeometry();
  const put = (name, list, size) => g.setAttribute(name, new THREE.BufferAttribute(new Float32Array(list), size));
  put("position", pos, 3);
  put("normal", nor, 3);
  put("uv", new Array((pos.length / 3) * 2).fill(0), 2);
  put("aAlong", along, 4);
  put("aWay", way, 4);
  g.setIndex(idx);
  g.userData.locks = roots.length;
  made.set(build, g);
  return g;
}
/** Height above the skull. */
function lift0(q, c, r) {
  const u = [(q[0] - c[0]) / r[0], (q[1] - c[1]) / r[1], (q[2] - c[2]) / r[2]];
  return (Math.hypot(...u) - 1) * r[1];
}

const MOVE = {
  pars: `
attribute vec4 aAlong, aWay;
uniform vec4 uHead[3];
varying vec4 vAlong;
varying vec4 vWay;`,
  code: `
    vec4 rest = vec4(position, 1.);
    transformed = vec3(dot(uHead[0], rest), dot(uHead[1], rest), dot(uHead[2], rest));
    objectNormal = vec3(dot(uHead[0].xyz, normal), dot(uHead[1].xyz, normal), dot(uHead[2].xyz, normal));
    vWay = vec4(mat3(modelMatrix) * vec3(dot(uHead[0].xyz, aWay.xyz), dot(uHead[1].xyz, aWay.xyz), dot(uHead[2].xyz, aWay.xyz)), aWay.w);
    vAlong = aAlong;`,
};

const SHADE = `
  if (uShow < .999 && hash(floor(gl_FragCoord.xy)) > uShow) discard;
  vec3 T = normalize(vWay.xyz);
  float x = vAlong.y, t = vAlong.x;
  // From near by, a lock is a bundle of hairs: they part at its edges, and each
  // ends where it likes.
  float close = 1. - smoothstep(.06, .3, fwidth(x));
  float hair1 = texture2D(uRelief, vec2(x * .2 + vAlong.w * 5.3, vAlong.z * .5)).z;
  float hair2 = texture2D(uRelief, vec2(x * .47 + vAlong.w * 9.1, vAlong.z * .8)).z;
  if (t > .56 + .62 * mix(.7, hair1, close) || abs(x) > .62 + .75 * mix(.6, hair2, close)) discard;
  // Strands run the length of a lock: a few thick ones, and fine ones in them.
  float s1 = texture2D(uRelief, vec2(x * .11 + vAlong.w * 7.1, vAlong.z * 1.1)).z;
  float s2 = texture2D(uRelief, vec2(x * .34 + vAlong.w * 3.7, vAlong.z * 1.5)).z;
  float lines = clamp((s1 - .5) * 1.7 + (s2 - .5) * 1.5 + ((hair1 - .5) * 1.5 + (hair2 - .5) * 1.7) * close + .5, 0., 1.);
  vec3 A = normalize(cross(T, N));
  float g = (texture2D(uRelief, vec2(x * .11 + vAlong.w * 7.1, vAlong.z * 1.1)).x - .5) + (texture2D(uRelief, vec2(x * .34 + vAlong.w * 3.7, vAlong.z * 1.5)).x - .5) * .8 + ((hair1 - .5) + (hair2 - .5)) * .9 * close;
  vec3 n = normalize(N + A * g * 1.1);
  vec3 l = L * (pow(LAMP_Z / max(LAMP_Z - P.z, .7), 1.3) * 1.12);
  float m = length(l); l /= m;
  // Dark where it comes out of the others, and at its edges.
  float deep = mix(.42, 1., vWay.w) * mix(.62, 1., smoothstep(0., .35, t)) * mix(1., .55, smoothstep(.6, 1., abs(x)) * (1. - smoothstep(.75, 1., t)));
  float d = clamp(dot(n, l) * .66 + .34, 0., 1.);
  float tl = dot(T, l);
  vec3 base = uHair * vAlong.w * mix(.34, 1.4, lines) * (1. + .15 * smoothstep(.5, 1., t));
  col = base * deep * (m * d * (.7 + .3 * sqrt(max(0., 1. - tl * tl))) * LAMP * mix(.45, 1., SH) + indirect(n, L, .6) * 1.5 + .03);
  vec3 H = normalize(l + V);
  float th = dot(T, H) + (s2 - .5) * .35 + (hair2 - .5) * .3 * close;
  float g1 = pow(max(0., 1. - pow(th - .05, 2.)), 70.), g2 = pow(max(0., 1. - pow(th + .1, 2.)), 14.);
  col += (vec3(.022) * g1 * lines + uHair * .42 * g2 * (.4 + lines)) * m * smoothstep(-.1, .7, dot(n, l)) * deep * LAMP * mix(.45, 1., SH);
  col += uHair * pow(1. - max(dot(N, V), 0.), 3.) * L.z * .14 * deep;`;

export class Locks {
  /** @param {object} u  the person's uniforms: uHair, uShow, uBone */
  constructor(u) {
    const at = data.bones.indexOf("head") * 3;
    this.material = surface({
      key: "locks",
      rods: 1,
      pars: "uniform vec3 uHair;\nuniform float uShow;\nuniform sampler2D uRelief;\nvarying vec4 vAlong;\nvarying vec4 vWay;",
      shade: SHADE,
      uniforms: { uHair: u.uHair, uShow: u.uShow, uHead: { value: u.uBone.value.slice(at, at + 3) }, uRelief: { value: reliefTexture() } },
      move: MOVE,
      side: THREE.DoubleSide,
    });
    this.mesh = new THREE.Mesh(new THREE.BufferGeometry(), this.material);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
  }
  /** @returns {boolean} whether this person has hair of this kind */
  cut(build) {
    const on = !!STYLES[build];
    if (on) this.mesh.geometry = shapeOf(build);
    this.mesh.visible = on;
    return on;
  }
}
