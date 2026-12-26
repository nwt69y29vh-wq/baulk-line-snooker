/**
 * hair.js: a head of hair. The scalp is drawn over and over, each time a
 * little further out and a little further along the way the hair is combed,
 * and every layer shows only where a strand passes through it. So it has real
 * depth, a soft outline and a light that runs along the strands, for one draw
 * call.
 *
 * How it is cut and combed is worked out here for each person: strands run
 * away from a pole on the head like meridians, so they never tear or swirl.
 */
import * as THREE from "../../vendor/three.min.js";
import { surface } from "./lighting.js";
import { reliefTexture } from "./textures.js";
import data from "./player-data.js";

/** Layers close by, and from the main camera, where a head is a few pixels. */
const [LAYERS, FEW] = [11, 6];
const HEART = [0.038, 0, 1.692]; // the middle of the head, in the body's own frame
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const mix = (a, b, k) => a + (b - a) * k;
const ramp = (v, a, b) => {
  const k = clamp((v - a) / (b - a), 0, 1);
  return k * k * (3 - 2 * k);
};
const RAD = Math.PI / 180;

/**
 * The cuts. Lengths in metres: `top`, `side`, and `front` on top of that.
 *   pole   where the combing starts: degrees to the left of straight ahead, and up
 *   lift   how much it stands up rather than lies down, 0..1
 *   loose  how far the strands stray from the comb
 *   thin   how much is missing at the temples and on top
 */
const CUTS = {
  you: { pole: [38, 30], top: 0.036, front: 0.008, side: 0.0095, lift: 0.3, loose: 0.5, thin: 0 },
  club: { pole: [6, 26], top: 0.026, front: 0, side: 0.013, lift: 0.2, loose: 0.35, thin: 1 },
  league: { pole: [-150, 66], top: 0.03, front: 0.006, side: 0.009, lift: 0.46, loose: 1, thin: 0 },
  pro: { pole: [-24, 24], top: 0.034, front: 0.01, side: 0.007, lift: 0.36, loose: 0.4, thin: 0 },
  deep: { pole: [180, 60], top: 0.0065, front: 0, side: 0.0035, lift: 0.95, loose: 1, thin: 0 },
};

const unpack = (b64, Type) => new Type(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)).buffer);
const made = new Map();

/** The scalp of one of the people, with every root's comb, length and place
 *  among the meridians. */
function shapeOf(build) {
  if (made.has(build)) return made.get(build);
  const { scalp, unit, others } = data;
  const cut = CUTS[build] ?? CUTS.you;
  const p = Float32Array.from(unpack(scalp.p, Int16Array), (v) => v * unit);
  const own = p.slice();
  const grow = unpack(scalp.grow, Int8Array);
  const n = p.length / 3;
  if (others[build]) {
    const d = unpack(others[build].hair, Int8Array);
    for (let i = 0; i < p.length; i++) p[i] += d[i] * others[build].hairUnit;
  }
  const [az, el] = cut.pole.map((v) => v * RAD);
  const axis = [Math.cos(el) * Math.cos(az), Math.cos(el) * Math.sin(az), Math.sin(el)];
  const N = new Float32Array(n * 3);
  const comb = new Float32Array(n * 4);
  const root = new Float32Array(n * 4);
  for (let v = 0; v < n; v++) {
    const o = v * 3;
    const nn = [grow[v * 4 + 1], grow[v * 4 + 2], grow[v * 4 + 3]];
    const l = Math.hypot(...nn) || 1;
    for (let k = 0; k < 3; k++) N[o + k] = nn[k] /= l;
    const [x, y, z] = [own[o], own[o + 1], own[o + 2]];
    // Away from the pole, along the skin.
    let t = axis.map((a) => -a);
    const s = t[0] * nn[0] + t[1] * nn[1] + t[2] * nn[2];
    t = t.map((a, k) => a - nn[k] * s);
    // Below the crown everything also falls.
    t[2] -= 0.55 * ramp(z, 1.74, 1.66);
    const q = t[0] * nn[0] + t[1] * nn[1] + t[2] * nn[2];
    t = t.map((a, k) => a - nn[k] * q);
    const m = Math.hypot(...t) || 1;
    const top = ramp(z, 1.705, 1.76);
    const front = ramp(x, 0.07, 0.13) * top;
    const line = clamp(grow[v * 4] / 127, -1, 1); // how far inside the hairline
    // Shorter toward the neck and round the ears.
    const low = mix(0.45, 1, ramp(z, 1.62, 1.7));
    comb.set([t[0] / m, t[1] / m, t[2] / m, mix(cut.side * low, cut.top, top) + cut.front * front], v * 4);
    const temple = ramp(x, 0.055, 0.105) * ramp(Math.abs(y), 0.018, 0.05);
    const bare = cut.thin * Math.max(temple * 1.1, 0.42 * top * ramp(x, 0.13, 0.02));
    root.set([line - bare, top, own[o + 2], (unpack.head ??= unpack(scalp.head, Uint8Array))[v] / 255], v * 4);
  }
  const g = new THREE.InstancedBufferGeometry();
  g.instanceCount = LAYERS;
  g.setIndex(new THREE.BufferAttribute(unpack(scalp.index, Uint16Array), 1));
  g.setAttribute("position", new THREE.BufferAttribute(p, 3));
  g.setAttribute("normal", new THREE.BufferAttribute(N, 3));
  g.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(n * 2), 2));
  g.setAttribute("aComb", new THREE.BufferAttribute(comb, 4));
  g.setAttribute("aRoot", new THREE.BufferAttribute(root, 4));
  g.setAttribute("aOwn", new THREE.BufferAttribute(own, 3));
  g.setAttribute("aLayer", new THREE.InstancedBufferAttribute(Float32Array.from({ length: LAYERS }, (_, i) => i), 1));
  const shape = { g, axis, cut };
  made.set(build, shape);
  return shape;
}

const MOVE = {
  pars: `
attribute vec4 aComb, aRoot;
attribute vec3 aOwn;
attribute float aLayer;
uniform vec4 uHead[3], uNeck[3];
uniform float uLift, uStep;
varying vec4 vRoot;
varying vec3 vComb, vOwn;
varying float vLayer, vLong;`,
  code: `
    float s = aLayer * uStep, len = aComb.w;
    // Up from the root, then over: the tip follows the curve of the head.
    float along = len * s * mix(1., s, uLift) * (1. - .55 * uLift);
    float high = .0012 + len * uLift * s * (1.35 - .5 * s) + .0035 * s * aRoot.y;
    vec3 at = position + normal * (high - along * along * 4.6 * (1. - .5 * uLift)) + aComb.xyz * along;
    vec4 rest = vec4(at, 1.);
    vec4 r0 = mix(uNeck[0], uHead[0], aRoot.w), r1 = mix(uNeck[1], uHead[1], aRoot.w), r2 = mix(uNeck[2], uHead[2], aRoot.w);
    transformed = vec3(dot(r0, rest), dot(r1, rest), dot(r2, rest));
    objectNormal = vec3(dot(r0.xyz, normal), dot(r1.xyz, normal), dot(r2.xyz, normal));
    vec3 way = normalize(aComb.xyz + normal * uLift * (1.2 - 1.1 * s));
    vComb = mat3(modelMatrix) * vec3(dot(r0.xyz, way), dot(r1.xyz, way), dot(r2.xyz, way));
    vRoot = aRoot; vOwn = aOwn; vLayer = s; vLong = len;`,
};

const SHADE = `
  if (uShow < .999 && hash(floor(gl_FragCoord.xy)) > uShow) discard;
  // Meridian and distance from the pole: where among the strands this is.
  vec3 q = vOwn - vec3(${HEART.map((v) => v.toFixed(3)).join(", ")});
  vec3 e1 = normalize(cross(uPole, vec3(.21, .37, .9))), e2 = cross(uPole, e1);
  vec2 h = vec2(dot(q, e1), dot(q, e2));
  float w = dot(q, uPole), r2 = max(dot(h, h), 1e-5);
  // Past the ends of the hair, or outside the hairline: no strand can be here.
  if (vRoot.x < -.75) discard;
  float stray = texture2D(uRelief, vOwn.xz * 7. + vOwn.y * 5.).z - .5;
  float turn = atan(h.y, h.x) + stray * .32 * uLoose;
  float down = atan(sqrt(r2), w);
  // The slope of the angle, worked out directly: it jumps where it wraps.
  vec2 hx = dFdx(h), hy = dFdy(h);
  float tx = (h.x * hx.y - h.y * hx.x) / r2, ty = (h.x * hy.y - h.y * hy.x) / r2;
  float dx = dFdx(down), dy = dFdy(down);
  const float K = 1. / 6.2831853;
  vec4 fine = textureGrad(uRelief, vec2(turn * K * 15., down * .16), vec2(tx * K * 15., dx * .16), vec2(ty * K * 15., dy * .16));
  vec4 lock = textureGrad(uRelief, vec2(turn * K * 9. + .3, down * .3 + stray * .2), vec2(tx * K * 9., dx * .3), vec2(ty * K * 9., dy * .3));
  float s = vLayer;
  float strand = fine.w * .72 + lock.z * .28;
  // Some hairs are shorter than others, and all of them taper.
  float tall = .62 + .75 * (lock.z - .25);
  float bar = mix(.36, .6, s / max(tall, .2)) + .1 * uThin * vRoot.y;
  float soft = .05 + fwidth(strand) * .7;
  float a = smoothstep(bar - soft, bar + soft, strand);
  a = mix(max(a, .55), a, smoothstep(0., .12, s));
  // The hairline is hair by hair, not a line.
  a *= smoothstep(-.12, .55, vRoot.x + (fine.w - .5) * .7 + (lock.z - .5) * .5 - .25 * s);
  a *= 1. - smoothstep(tall - .1, tall + .25, s);
  if (a < .03) discard;
  diffuseColor.a = a;
  vec3 T = normalize(vComb);
  float m = length(L);
  vec3 l = L * (pow(LAMP_Z / max(LAMP_Z - P.z, .7), 1.3) * 1.12) / m;
  m *= length(l); l = normalize(l);
  float tl = dot(T, l), tv = dot(T, V);
  float d = clamp(dot(N, l) * .75 + .25, 0., 1.);
  float open = mix(.3, 1., s) * (.72 + .56 * strand);
  float sleek = smoothstep(.003, .02, vLong); // stubble does not shine
  vec3 base = uHair * (.62 + .85 * lock.w * fine.z) * open;
  col = base * (m * (d * .8 + .2 * sqrt(max(0., 1. - tl * tl))) * LAMP * mix(.4, 1., SH) + indirect(N, L, .6) * 1.2);
  // Light along a strand: one gleam from its surface, one through it.
  vec3 H = normalize(l + V);
  float th = dot(T, H) + (fine.z - .5) * .22;
  float g1 = pow(max(0., 1. - pow(th - .06, 2.)), 90.), g2 = pow(max(0., 1. - pow(th + .1, 2.)), 26.);
  col += sleek * (vec3(.045) * g1 + uHair * .55 * g2) * m * smoothstep(-.1, .5, dot(N, l)) * open * LAMP * mix(.4, 1., SH);
  // From behind, the edge glows a little.
  col += uHair * pow(1. - max(dot(N, V), 0.), 3.) * L.z * .1 * s;`;

export class Hair {
  /** @param {object} u  the person's uniforms: uHair, uShow, uBone */
  constructor(u) {
    const bone = (name) => ({ value: u.uBone.value.slice(data.bones.indexOf(name) * 3, data.bones.indexOf(name) * 3 + 3) });
    this.pole = { value: new THREE.Vector3(0, 0, 1) };
    // One plain sample a strand: many layers lie over each other here.
    const relief = reliefTexture();
    relief.anisotropy = 1;
    this.step = { value: 1 / (LAYERS - 1) };
    this.lift = { value: 0.3 };
    this.loose = { value: 0.5 };
    this.thin = { value: 0 };
    this.material = surface({
      key: "hair",
      rods: 1,
      pars: "uniform vec3 uHair, uPole;\nuniform float uShow, uLoose, uThin;\nuniform sampler2D uRelief;\nvarying vec4 vRoot;\nvarying vec3 vComb, vOwn;\nvarying float vLayer, vLong;",
      shade: SHADE,
      uniforms: { uHair: u.uHair, uShow: u.uShow, uHead: bone("head"), uNeck: bone("neck"), uPole: this.pole, uLift: this.lift, uStep: this.step, uLoose: this.loose, uThin: this.thin, uRelief: { value: relief } },
      move: MOVE,
      transparent: true,
      depthWrite: false,
    });
    this.mesh = new THREE.Mesh(shapeOf("you").g, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
  }

  /** Fewer layers will do from far away. */
  far(on) {
    const n = on ? FEW : LAYERS;
    this.mesh.geometry.instanceCount = n;
    this.step.value = 1 / (n - 1);
  }

  /** Whose head it is on. */
  cut(build) {
    const { g, axis, cut } = shapeOf(CUTS[build] ? build : "you");
    this.mesh.geometry = g;
    this.pole.value.set(...axis);
    this.lift.value = cut.lift;
    this.loose.value = cut.loose;
    this.thin.value = cut.thin;
  }
}
