/**
 * hands.js: what the player's hands and sleeves are made of. The hand is one
 * mesh on 25 joints; the sleeve is a tube that bends at a real elbow. Both are
 * bent by the graphics chip, so moving them costs a few numbers a frame.
 */
import * as THREE from "../../vendor/three.min.js";
import { surface } from "./lighting.js";
import { RELIEF, reliefTexture } from "./textures.js";
import { SETTLE_GLSL } from "./lie.js";
import data from "./hands-data.js";

const unpack = (b64, Type) => new Type(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)).buffer);
const DEG = Math.PI / 180;
const JOINTS = data.bones.length;

/* -------------------------------------------------------------- the mesh */

/**
 * One round of Loop subdivision, as a recipe that can be applied to any set of
 * values on the mesh.
 */
function subdivide(index, count) {
  const edges = new Map();
  const at = (a, b, c) => {
    const k = a < b ? a * 65536 + b : b * 65536 + a;
    let e = edges.get(k);
    if (!e) edges.set(k, (e = { a: Math.min(a, b), b: Math.max(a, b), across: [], id: count + edges.size }));
    e.across.push(c);
    return e.id;
  };
  const out = new Uint16Array(index.length * 4);
  for (let i = 0, o = 0; i < index.length; i += 3) {
    const [a, b, c] = [index[i], index[i + 1], index[i + 2]];
    const ab = at(a, b, c);
    const bc = at(b, c, a);
    const ca = at(c, a, b);
    for (const v of [a, ab, ca, b, bc, ab, c, ca, bc, ab, bc, ca]) out[o++] = v;
  }
  const ring = Array.from({ length: count }, () => []);
  for (const e of edges.values()) ring[e.a].push(e.b), ring[e.b].push(e.a);
  const total = count + edges.size;
  /** @param {ArrayLike<number>} src values, `size` to a vertex */
  const apply = (src, size, plain = false) => {
    const dst = new Float32Array(total * size);
    for (let k = 0; k < size; k++) {
      const get = (v) => src[v * size + k];
      ring.forEach((r, v) => {
        let x = get(v);
        if (!plain) {
          const beta = r.length === 3 ? 3 / 16 : 3 / (8 * r.length);
          x = x * (1 - r.length * beta) + beta * r.reduce((s, w) => s + get(w), 0);
        }
        dst[v * size + k] = x;
      });
      for (const e of edges.values()) {
        const mid = get(e.a) + get(e.b);
        dst[e.id * size + k] = plain || e.across.length < 2 ? mid / 2 : 0.375 * mid + 0.125 * (get(e.across[0]) + get(e.across[1]));
      }
    }
    return dst;
  };
  return { index: out, total, apply };
}

/** The hand at rest, smoothed once, with the four joints that lead each point. */
function restMesh() {
  const read = (b64, k) => Float32Array.from(unpack(b64, Int16Array), (v) => v * k);
  const base = unpack(data.index, Uint16Array);
  const coarse = read(data.p, data.unit);
  const mesh = subdivide(base, coarse.length / 3);
  const pos = mesh.apply(coarse, 3);
  const j = unpack(data.joints, Uint8Array);
  const w = unpack(data.weights, Uint8Array);
  const all = new Float32Array((coarse.length / 3) * JOINTS);
  for (let i = 0; i < j.length; i++) all[(i >> 2) * JOINTS + j[i]] += w[i] / 255;
  const fine = mesh.apply(all, JOINTS);
  const joint = new Uint8Array(mesh.total * 4);
  const weight = new Float32Array(mesh.total * 4);
  for (let v = 0; v < mesh.total; v++) {
    const top = Array.from({ length: JOINTS }, (_, k) => k).sort((a, b) => fine[v * JOINTS + b] - fine[v * JOINTS + a]).slice(0, 4);
    const sum = top.reduce((s, k) => s + Math.max(0, fine[v * JOINTS + k]), 0) || 1;
    top.forEach((k, i) => ((joint[v * 4 + i] = k), (weight[v * 4 + i] = Math.max(0, fine[v * JOINTS + k]) / sum)));
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.setAttribute("aData", new THREE.BufferAttribute(mesh.apply(read(data.chart, 1 / 8000), 4, true), 4));
  g.setAttribute("aJoint", new THREE.BufferAttribute(joint, 4));
  g.setAttribute("aWeight", new THREE.BufferAttribute(weight, 4));
  // Where the skin's texture lies: from above, folded down over both sides.
  const uv = new Float32Array(mesh.total * 2);
  for (let v = 0; v < mesh.total; v++) {
    uv[v * 2] = pos[v * 3 + 1];
    uv[v * 2 + 1] = pos[v * 3 + 2] + pos[v * 3] * 0.7;
  }
  g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  g.setIndex(new THREE.BufferAttribute(mesh.index, 1));
  g.computeVertexNormals();
  return g;
}

/* -------------------------------------------------------------- materials */

const relief = { value: null };
const PARS = `
uniform sampler2D uRelief;
/** Tilt a normal by the slope of a height in metres, given its rate of change
 *  across the screen. */
vec3 tilt(vec3 N, float hx, float hy) {
  vec3 a = dFdx(vP), b = dFdy(vP);
  vec3 r1 = cross(b, N), r2 = cross(N, a);
  float det = dot(a, r1);
  return normalize(abs(det) * N - (hx * r1 + hy * r2) * sign(det));
}
/** How fast the relief's height changes along two directions of its plane. */
vec2 climb(vec4 t, vec2 dx, vec2 dy) {
  vec2 g = (t.xy - .5) * ${RELIEF.toFixed(1)};
  return vec2(dot(g, dx), dot(g, dy));
}`;

/**
 * Skin. Light goes in and comes out redder a little further round, so each
 * channel wraps by a different amount. Nails, knuckle creases and the flush at
 * the joints are drawn from where each point lies on its finger (DATA: across,
 * along from the tip, toward the back, how much finger it is).
 */
const SKIN = `
  float m = DATA.w;
  float along = DATA.y;
  float back = smoothstep(-.1, .45, DATA.z);
  float up = back * m;
  float j1 = exp(-pow((along - 1.) * 3.2, 2.));
  float j2 = exp(-pow((along - 2.) * 4.2, 2.));
  float j3 = exp(-pow((along - 3.) * 3.4, 2.));
  vec2 q1 = UV * 17.;
  vec2 q2 = UV * 78.;
  vec2 ux = dFdx(UV), uy = dFdy(UV);
  vec4 t1 = texture2D(uRelief, q1);
  vec4 t2 = texture2D(uRelief, q2 + .37);
  float n1 = smoothstep(.25, .75, t1.z);
  vec3 base = TINT * (.93 + .1 * n1 + .07 * (t2.z - .5));
  vec3 flush = mix(vec3(1.08, .78, .74), vec3(1.02, .9, .88), uDeep);
  base = mix(base, base * flush, clamp((1. - smoothstep(-.7, .8, along)) * m * .55 + (j1 + j2) * up * .55 + j3 * back * .45 + (n1 - .5) * .25, 0., 1.));
  // Wrinkles over the joints, and one fold on the inside of each.
  float wide = fwidth(along);
  float far = 1. - smoothstep(.02, .075, wide);
  float fine = (.5 + .5 * sin(along * 36. + n1 * 5. + DATA.x * DATA.x * 3.)) * far;
  float wr = (exp(-pow((along - 1.) * 4.6, 2.)) + exp(-pow((along - 2.) * 5.5, 2.))) * up * fine * fine * (.4 + n1);
  float fold = m * (1. - smoothstep(-.5, -.05, DATA.z)) * (exp(-pow((along - 1.) * 16., 2.)) + exp(-pow((along - 2.) * 24., 2.)));
  base *= 1. - .16 * wr - .3 * fold;
  // Nails.
  vec2 q = vec2(DATA.x / .78, (along + .32) / .62);
  float shape = pow(abs(q.x), 2.6) + pow(abs(q.y), 2.8);
  float edge = fwidth(shape) + .04;
  float on = smoothstep(.1, .3, DATA.z) * step(.6, m);
  float nail = (1. - smoothstep(1. - edge, 1., shape)) * on;
  float cuticle = smoothstep(.72, 1., shape) * (1. - smoothstep(1., 1.5, shape)) * on;
  base *= 1. - .26 * cuticle * (1. - nail);
  vec3 plate = mix(base * vec3(1.12, .98, .96) + .03, vec3(.72, .6, .52), .18);
  plate = mix(plate, plate * 1.22 + .04, smoothstep(.45, .8, q.y) * .5);
  plate = mix(plate, vec3(.75, .68, .6), (1. - smoothstep(-.86, -.72, q.y)) * .7);
  base = mix(base, plate, nail);
  // Relief: tendons fan out over the back of the hand; then soft unevenness,
  // wrinkles and pores.
  float cord = back * smoothstep(2.9, 3.25, along) * (1. - smoothstep(3.7, 4., along)) * exp(-DATA.x * DATA.x * 3.2);
  float near = 1. - smoothstep(.0002, .0011, fwidth(UV.x) + fwidth(UV.y));
  float h = cord * .0011 - wr * .00035 - fold * .0006 + t2.w * .00009 * near + nail * (1. - shape * shape) * .0002;
  vec2 g = (climb(t1, ux * 17., uy * 17.) * .0013 * (1. - m * .55) + climb(t2, ux * 78., uy * 78.) * .00019) * (1. - nail);
  vec3 n = tilt(N, dFdx(h) + g.x, dFdy(h) + g.y);
  float d = dot(n, L) / length(L);
  vec3 wrap = vec3(.5, .3, .23);
  vec3 lit = clamp((d + wrap) / (1. + wrap), 0., 1.);
  float sh = mix(.35, 1., SH);
  vec3 e = lit * sqrt(lit) * length(L) * LAMP * sh + indirect(n, L, .8) * vec3(1.2, .95, .92);
  // Fingers shade one another, and the hand shades what is under it.
  float web = mix(1., .66, m * (1. - smoothstep(0., .75, abs(DATA.z + .1))) * smoothstep(.35, .9, abs(DATA.x)));
  col = base * e * web * mix(.55, 1., smoothstep(.0, .02, P.z - uFloor));
  float F = schlick(dot(n, V), .03);
  vec3 r = reflect(-V, n);
  col += F * sh * LAMP * mix(glint(P, r, .42) * 1.5 * (.7 + .5 * t2.w) + glint(P, r, .95) * .6, glint(P, r, .14) * 5., nail);`;

/** Cotton: folds, a double-stitched cuff and its button. DATA: metres from the
 *  hem, angle round the arm, how high it stands in a fold, how near the elbow. */
const SHIRT = `
  float s = DATA.x;
  float a = DATA.y;
  vec2 ux = dFdx(UV), uy = dFdy(UV);
  // Two sets of folds: the bias softens the texture so that they run long.
  vec4 c1 = texture2D(uRelief, UV, 3.);
  vec2 k2 = vec2(2.3, 2.);
  vec4 c2 = texture2D(uRelief, UV * k2 + .31, 2.);
  vec4 fine = texture2D(uRelief, vec2(s * 34., a * 2.5465));
  float cuff = 1. - smoothstep(.0595, .0605, s);
  vec3 base = TINT * (.95 + .1 * (fine.w - .5));
  float w = max(fwidth(s), 1e-5);
  float line = 1. - smoothstep(.0004, .0004 + w * 1.5, min(abs(s - .0055), abs(s - .0525)));
  float dash = smoothstep(.2, .35, abs(fract(a * 22.) - .5) * 2.);
  base *= 1. - .2 * line * dash;
  base *= 1. - .5 * exp(-pow((s - .0605) / .0016, 2.));
  // Opening of the cuff, with its button.
  float gap = abs(a - 1.9) * .034;
  base *= 1. - .4 * (1. - smoothstep(.0003, .0009, abs(gap - .009))) * cuff;
  vec2 b = vec2((a - 1.9) * .034, s - .029);
  float disc = length(b);
  base *= 1. - .5 * (1. - smoothstep(.0052, .0072, disc));
  float button = 1. - smoothstep(.0044, .0050, disc);
  float holes = 1. - smoothstep(.0005, .0008, length(abs(b) - .0011));
  base = mix(base, mix(vec3(.62, .6, .55), vec3(.12), holes), button);
  // Creases, more of them where the arm bends and where the cuff gathers it.
  float soft = smoothstep(.062, .1, s);
  float bunch = DATA.w + .6 * exp(-pow((s - .085) / .02, 2.));
  // Each fold is a rounded ridge along a level line of the texture.
  float x1 = (c1.z - .5) * 6., x2 = (c2.z - .5) * 6.;
  float r1 = sqrt(x1 * x1 + .05), r2 = sqrt(x2 * x2 + .08);
  vec2 g = -climb(c1, ux, uy) * 6. * x1 / r1 * .0032 * soft - climb(c2, ux * k2, uy * k2) * 6. * x2 / r2 * .0008 * soft * (.5 + bunch);
  g += climb(fine, dFdx(vec2(s * 34., a * 2.5465)), dFdy(vec2(s * 34., a * 2.5465))) * .00004;
  vec3 n = tilt(N, g.x, g.y);
  // Light is lost in the hollows between them.
  base *= mix(1., .86 + .14 * exp(-r1 * 1.1) + .05 * exp(-r2 * 1.5), soft);
  float ao = mix(1., .62 + .38 * smoothstep(-.8, .6, DATA.z), .8) * mix(1., .75, exp(-pow((s - .064) / .006, 2.)));
  // Thin cotton lets some light through.
  float t = clamp((dot(n, L) / length(L) + .42) / 1.42, 0., 1.);
  col = base * (length(L) * t * sqrt(t) * LAMP * mix(.35, 1., SH) + indirect(n, L, .8) * 1.15) * ao;
  float rim = pow(1. - max(dot(n, V), 0.), 4.);
  col += (base * .4 + .01) * rim * L.z * .35 * ao;`;

/* --------------------------------------------------------------- the hand */

/** 3x4 rigid transforms in flat arrays, rows first. */
const mul = (out, o, a, i, b, j) => {
  for (let r = 0; r < 3; r++) {
    const [x, y, z, w] = [a[i + r * 4], a[i + r * 4 + 1], a[i + r * 4 + 2], a[i + r * 4 + 3]];
    for (let c = 0; c < 4; c++) out[o + r * 4 + c] = x * b[j + c] + y * b[j + 4 + c] + z * b[j + 8 + c] + (c === 3 ? w : 0);
  }
};
const rows = (q, p) => {
  const m = new THREE.Matrix4().compose(new THREE.Vector3(...p), new THREE.Quaternion(...q).normalize(), new THREE.Vector3(1, 1, 1)).elements;
  return [m[0], m[4], m[8], m[12], m[1], m[5], m[9], m[13], m[2], m[6], m[10], m[14]];
};
const REL = Float64Array.from(data.bones.flatMap((b) => rows(b.q, b.p)));
const INV = Float64Array.from(data.bones.flatMap((b) => rows(b.iq, b.ip)));
/** Which of the 21 angles turn each joint: [flex, spread, twist]. */
const TURN = Array.from({ length: JOINTS }, () => null);
{
  let at = 1;
  TURN[at++] = [0, 1, 2];
  TURN[at++] = [3];
  TURN[at++] = [4];
  at++;
  for (let f = 0; f < 4; f++) {
    const a = 5 + f * 4;
    at++;
    TURN[at++] = [a, a + 1];
    TURN[at++] = [a + 2];
    TURN[at++] = [a + 3];
    at++;
  }
}
export const ANGLES = 21;
export const anglesOf = (bend) => Float64Array.from(bend.flat());

let shared = null;
const local = new Float64Array(12);
const step = new Float64Array(12);
const world = new Float64Array(12 * JOINTS);
const skinned = new Float64Array(12);

export class Hand {
  /** @param {number} rods how many shadow rods fall on it */
  constructor(rods = 1) {
    shared ??= restMesh();
    relief.value ??= reliefTexture();
    this.bones = Array.from({ length: JOINTS * 3 }, () => new THREE.Vector4());
    this.floor = { value: 0 };
    this.deep = { value: 0 };
    this.material = surface({
      key: "skin",
      rods,
      data: true,
      pars: `uniform float uFloor, uDeep;${PARS}`,
      shade: SKIN,
      uniforms: { uBone: { value: this.bones }, uFloor: this.floor, uDeep: this.deep, uRelief: relief },
      move: {
        pars: `attribute vec4 aJoint, aWeight;\nuniform vec4 uBone[${JOINTS * 3}];${SETTLE_GLSL}`,
        code: `
          vec4 r0 = vec4(0.), r1 = vec4(0.), r2 = vec4(0.);
          for (int i = 0; i < 4; i++) {
            int k = int(aJoint[i] + .5) * 3;
            r0 += uBone[k] * aWeight[i];
            r1 += uBone[k + 1] * aWeight[i];
            r2 += uBone[k + 2] * aWeight[i];
          }
          vec4 rest = vec4(position, 1.);
          transformed = settle(vec3(dot(r0, rest), dot(r1, rest), dot(r2, rest)), .014);
          objectNormal = vec3(dot(r0.xyz, normal), dot(r1.xyz, normal), dot(r2.xyz, normal));`,
      },
    });
    this.geometry = shared.clone();
    this.flipped = false;
    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
  }

  /** A mirrored hand has its triangles the other way round. */
  flip(on) {
    if (on === this.flipped) return;
    this.flipped = on;
    const a = this.geometry.index.array;
    for (let i = 0; i < a.length; i += 3) [a[i], a[i + 1]] = [a[i + 1], a[i]];
    this.geometry.index.needsUpdate = true;
  }

  /**
   * Bend the joints and put the hand in the world.
   * @param {ArrayLike<number>} t  the 21 angles, in degrees
   * @param {ArrayLike<number>} root  3x4 rows: from the model to the world
   */
  pose(t, root) {
    mul(world, 0, root, 0, REL, 0);
    for (let j = 0; j < JOINTS; j++) {
      if (j) {
        const parent = data.bones[j].up * 12;
        const turn = TURN[j];
        if (turn) {
          // Bend toward the palm, spread sideways, twist along the bone.
          const f = -(t[turn[0]] ?? 0) * DEG;
          const y = (turn.length > 1 ? t[turn[1]] : 0) * DEG;
          const z = (turn.length > 2 ? t[turn[2]] : 0) * DEG;
          const [cx, sx, cy, sy, cz, sz] = [Math.cos(f), Math.sin(f), Math.cos(y), Math.sin(y), Math.cos(z), Math.sin(z)];
          step.set([cy * cz + sy * sx * sz, -cy * sz + sy * sx * cz, sy * cx, 0, cx * sz, cx * cz, -sx, 0, -sy * cz + cy * sx * sz, sy * sz + cy * sx * cz, cy * cx, 0]);
          mul(local, 0, REL, j * 12, step, 0);
          mul(world, j * 12, world, parent, local, 0);
        } else mul(world, j * 12, world, parent, REL, j * 12);
      }
      mul(skinned, 0, world, j * 12, INV, j * 12);
      for (let r = 0; r < 3; r++) this.bones[j * 3 + r].set(skinned[r * 4], skinned[r * 4 + 1], skinned[r * 4 + 2], skinned[r * 4 + 3]);
    }
  }
}

/** Where the wrist is, in a hand's own frame. */
export const WRIST = data.bones[0].p;

/* ------------------------------------------------------------- the sleeve */

/** Distance from the hem of each ring of the sleeve, and its radius there. */
const RINGS = [
  [0.014, 0.0285], [0.003, 0.03], [0, 0.0322], [0.0012, 0.0342], [0.02, 0.0349], [0.04, 0.0351], [0.0585, 0.0348], [0.0605, 0.0332], [0.064, 0.0345],
  [0.072, 0.0374], [0.082, 0.0392], [0.094, 0.0402], [0.108, 0.041], [0.122, 0.0417], [0.136, 0.0424], [0.15, 0.0431], [0.164, 0.0438], [0.178, 0.0445],
  [0.192, 0.0452], [0.204, 0.0458], [0.216, 0.0464], [0.228, 0.047], [0.24, 0.0474], [0.252, 0.0477], [0.264, 0.0479], [0.276, 0.0481], [0.29, 0.0485],
  [0.306, 0.0491], [0.325, 0.0499], [0.345, 0.0508], [0.37, 0.0519], [0.4, 0.0532], [0.44, 0.0548], [0.5, 0.0568], [0.6, 0.06],
];
const SEG = 28;
const FIXED = 0.29; // up to here the sleeve is as long as it is; the rest reaches the shoulder
let tube = null;
function tubeMesh() {
  const g = new THREE.BufferGeometry();
  const pos = [];
  const uv = [];
  const idx = [];
  RINGS.forEach(([s, r], i) => {
    for (let k = 0; k <= SEG; k++) {
      const a = (k / SEG) * 2 * Math.PI - Math.PI;
      pos.push(s, a, r);
      // Creases run aslant round the arm.
      uv.push(s * 4.6 + (a / (2 * Math.PI)) * 1, (a / (2 * Math.PI)) * 2);
      if (i < RINGS.length - 1 && k < SEG) {
        const o = i * (SEG + 1) + k;
        idx.push(o, o + SEG + 1, o + 1, o + SEG + 1, o + SEG + 2, o + 1);
      }
    }
  });
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(new Float32Array(pos.length), 3));
  g.setAttribute("aData", new THREE.Float32BufferAttribute(new Float32Array((pos.length / 3) * 4), 4));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

/**
 * The tube follows a wrist, an elbow and a shoulder. Folds bunch on the inside
 * of the bend, pull tight on the outside, and hang under the arm.
 */
const TUBE = {
  pars: `
uniform vec3 uWrist, uElbow, uShoulder, uSide;
uniform float uHem;
${SETTLE_GLSL}
float foldAt(float s, float a, float bend, vec2 inner, float hang) {
  float loose = smoothstep(.062, .1, s);
  float gather = exp(-pow((s - .076) / .016, 2.)) * sin(a * 9. + 1.) * .45;
  float drape = sin(a * 2. + s * 32.) * .45 + sin(a * 3. - s * 47. + 1.7) * .3 + sin(a + s * 19.) * .4;
  float z = (s - .262) / .05;
  float side = dot(vec2(cos(a), sin(a)), inner);
  float crush = sin(s * 235. + cos(a - .6) * 1.7) * exp(-z * z) * bend * (.5 + .8 * max(side, 0.));
  float slack = hang * .8 * smoothstep(.075, .16, s) * (1. - smoothstep(.2, .26, s));
  return loose * (gather + drape * .6 + crush * 1.5 + slack);
}`,
  code: `
    float s = position.x, a = position.y, rad = position.z;
    vec3 d1 = uElbow - uWrist, d2 = uShoulder - uElbow;
    float l1 = length(d1), l2 = length(d2);
    d1 /= l1; d2 /= l2;
    // Along the arm: true length to the elbow and a little past it.
    float u = uHem + (s < ${FIXED} ? s : ${FIXED} + (s - ${FIXED}) * max(.4, l1 + l2 + .06 - uHem - ${FIXED}) / ${(0.6 - FIXED).toFixed(3)});
    float b = min(.07, .45 * min(l1, l2));
    vec3 c, t = d1;
    if (u < l1 - b) c = uWrist + d1 * u;
    else if (u < l1 + b) {
      float k = (u - l1 + b) / (2. * b);
      vec3 p1 = mix(uElbow - d1 * b, uElbow, k), p2 = mix(uElbow, uElbow + d2 * b, k);
      c = mix(p1, p2, k);
      t = normalize(p2 - p1);
    } else { c = uElbow + d2 * (u - l1); t = d2; }
    vec3 n0 = normalize(uSide - d1 * dot(uSide, d1));
    // Carry the wrist's facing round the bend without twisting it.
    vec3 nn = n0 - (d1 + t) * dot(n0, t) / (1. + dot(d1, t));
    vec3 bb = cross(t, nn);
    float bend = clamp(1. - dot(d1, d2), 0., 1.2);
    vec3 turn = d2 - d1;
    vec2 inner = vec2(-dot(turn, nn), dot(turn, bb));
    inner /= max(length(inner), 1e-3);
    vec3 radial = -cos(a) * nn + sin(a) * bb;
    float hang = max(-radial.z, 0.);
    float f = foldAt(s, a, bend, inner, hang);
    const float H = .0042;
    float fs = (foldAt(s + .004, a, bend, inner, hang) - f) / .004;
    float fa = (foldAt(s, a + .06, bend, inner, hang) - f) / .06;
    // Wrists are wider than they are deep; upper arms are round.
    float oval = .15 * (1. - smoothstep(0., .22, s));
    float r = rad + f * H;
    vec3 across = sin(a) * nn + cos(a) * bb;
    transformed = settle(c - nn * cos(a) * r * (1. - oval) + bb * sin(a) * r * (1. + oval), .04);
    objectNormal = normalize(-nn * cos(a) / (1. - oval) + bb * sin(a) / (1. + oval) - t * fs * H - across * fa * H / rad);`,
};

export class Sleeve {
  constructor() {
    tube ??= tubeMesh();
    relief.value ??= reliefTexture();
    const v = () => ({ value: new THREE.Vector3() });
    this.at = { uWrist: v(), uElbow: v(), uShoulder: v(), uSide: v(), uHem: { value: 0.012 } };
    this.material = surface({
      key: "shirt",
      rods: 1,
      data: true,
      pars: PARS,
      shade: SHIRT,
      side: THREE.DoubleSide,
      uniforms: { ...this.at, uRelief: relief },
      move: { ...TUBE, data: "vec4(s, a, f, exp(-pow((s - .262) / .06, 2.)) * bend)" },
    });
    this.mesh = new THREE.Mesh(tube, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
  }
  /**
   * Run the sleeve from the wrist by the elbow to the shoulder.
   * @param {THREE.Vector3} side  which way the back of the wrist faces
   */
  set(wrist, elbow, shoulder, side) {
    this.at.uWrist.value.copy(wrist);
    this.at.uElbow.value.copy(elbow);
    this.at.uShoulder.value.copy(shoulder);
    this.at.uSide.value.copy(side);
  }
}
