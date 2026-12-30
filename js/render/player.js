/**
 * player.js: whoever is at the table, seen from outside: a person in shirt,
 * waistcoat and bow tie who gets down on the shot, plays it and stands up
 * again. stance.js says how they stand; this file gives them a surface, moves
 * them and hands them the cue.
 *
 * The body is one mesh on 19 bones, bent by the graphics chip; the hands are
 * the same ones that are seen in first person.
 */
import * as THREE from "../../vendor/three.min.js";
import { BALL, CUE, TABLE } from "../config.js";
import { setRod, surface } from "./lighting.js";
import { reliefTexture } from "./textures.js";
import { ANGLES, Hand, WRIST } from "./hands.js";
import { BRIDGE, EASY, POSES, bridgeFor, GRIP, GRIP_FRAME, GRIP_WRIST, HANG, SHIRTS, SKINS, frame, join, through } from "./arms.js";
import { SEAT } from "./venue.js";
import { EDGE, GIRTH, GROUND, HIP, add, blend, bones, idle, len, lerp, rise, sideways, solve, sub, tangle, unit } from "./stance.js";
import { Walk } from "./walk.js";
import { Hair } from "./hair.js";
import { Locks, STYLES } from "./locks.js";
import { Rest, RESTS, SETS, chooseRest } from "./rest.js";
import { LEGS, LEG_R, SETTLE_GLSL, ahead, clearAt, slopeFor, solidAt } from "./lie.js";
import data from "./player-data.js";

const { R } = BALL;
const { railTop } = TABLE;
const COUNT = data.bones.length;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const mix = (a, b, k) => a + (b - a) * k;
const smooth = (k) => k * k * (3 - 2 * k);
const V = (p) => new THREE.Vector3(...p);

/* -------------------------------------------------------------- the mesh */

const unpack = (b64, Type) => new Type(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)).buffer);

/** Put points through the bones. */
function skin(p, joint, weight, m) {
  const out = new Float32Array(p.length);
  for (let v = 0; v < p.length / 3; v++) {
    const [x, y, z] = [p[v * 3], p[v * 3 + 1], p[v * 3 + 2]];
    for (let i = 0; i < 4; i++) {
      const w = weight[v * 4 + i];
      if (!w) continue;
      const b = joint[v * 4 + i] * 12;
      for (let r = 0; r < 3; r++) out[v * 3 + r] += (w / 255) * (m[b + r * 4] * x + m[b + r * 4 + 1] * y + m[b + r * 4 + 2] * z + m[b + r * 4 + 3]);
    }
  }
  return out;
}

/**
 * Bones alone pinch the cloth where a joint bends far. So the shape is evened
 * out in each key pose, its own detail is put back on top, and the difference
 * is kept as a correction to the shape at rest (known as delta mush). `paint`
 * says how much of it each point takes.
 */
function corrections(p, index, joint, weight, paint, poses) {
  const n = p.length / 3;
  const near = Array.from({ length: n }, () => new Set());
  for (let i = 0; i < index.length; i += 3)
    for (let k = 0; k < 3; k++) {
      near[index[i + k]].add(index[i + ((k + 1) % 3)]);
      near[index[i + k]].add(index[i + ((k + 2) % 3)]);
    }
  const start = new Uint32Array(n + 1);
  near.forEach((s, v) => (start[v + 1] = start[v] + s.size));
  const list = new Uint32Array(start[n]);
  near.forEach((s, v) => [...s].forEach((w, i) => (list[start[v] + i] = w)));
  const even = (src) => {
    let a = Float32Array.from(src);
    let b = new Float32Array(a.length);
    for (let t = 0; t < 9; t++) {
      for (let v = 0; v < n; v++) {
        const c = start[v + 1] - start[v];
        for (let k = 0; k < 3; k++) {
          let s = 0;
          for (let i = start[v]; i < start[v + 1]; i++) s += a[list[i] * 3 + k];
          b[v * 3 + k] = c ? (a[v * 3 + k] + s / c) / 2 : a[v * 3 + k];
        }
      }
      [a, b] = [b, a];
    }
    return a;
  };
  const normals = (q) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(q, 3));
    g.setIndex(new THREE.BufferAttribute(index, 1));
    g.computeVertexNormals();
    return g.attributes.normal.array;
  };
  /** A frame at every point of a smoothed shape: normal, and toward a neighbour. */
  const frames = (q) => {
    const N = normals(q);
    return (v) => {
      const o = v * 3;
      const e1 = [N[o], N[o + 1], N[o + 2]];
      const w = list[start[v]] * 3;
      let t = [q[w] - q[o], q[w + 1] - q[o + 1], q[w + 2] - q[o + 2]];
      t = unit(add(t, e1, -(t[0] * e1[0] + t[1] * e1[1] + t[2] * e1[2])));
      return [e1, t, [e1[1] * t[2] - e1[2] * t[1], e1[2] * t[0] - e1[0] * t[2], e1[0] * t[1] - e1[1] * t[0]]];
    };
  };
  const s0 = even(p);
  const f0 = frames(s0);
  return poses.map((m) => {
    const posed = skin(p, joint, weight, m);
    const s1 = even(posed);
    const f1 = frames(s1);
    const out = new Float32Array(p.length);
    const M = new THREE.Matrix3();
    const d = new THREE.Vector3();
    for (let v = 0; v < n; v++) {
      const o = v * 3;
      const A = f0(v);
      const B = f1(v);
      const e = [p[o] - s0[o], p[o + 1] - s0[o + 1], p[o + 2] - s0[o + 2]];
      const c = A.map((a) => a[0] * e[0] + a[1] * e[1] + a[2] * e[2]);
      const want = [0, 1, 2].map((k) => s1[o + k] + B[0][k] * c[0] + B[1][k] * c[1] + B[2][k] * c[2]);
      // Back through the bones to where the point lies at rest.
      const q = new Float64Array(9);
      for (let i = 0; i < 4; i++) {
        const w = weight[v * 4 + i] / 255;
        const b = joint[v * 4 + i] * 12;
        for (let r = 0; r < 3; r++) for (let k = 0; k < 3; k++) q[r * 3 + k] += w * m[b + r * 4 + k];
      }
      M.set(...q);
      if (Math.abs(M.determinant()) < 0.05) continue;
      d.set(want[0] - posed[o], want[1] - posed[o + 1], want[2] - posed[o + 2]).applyMatrix3(M.invert());
      // Elbows stay sharper than the rest.
      let [arm, fore] = [0, 0];
      for (let i = 0; i < 4; i++) {
        const name = data.bones[joint[v * 4 + i]];
        if (name.startsWith("arm")) arm += weight[v * 4 + i] / 255;
        if (name.startsWith("fore")) fore += weight[v * 4 + i] / 255;
      }
      // (On skin the fourth number is the lips.)
      d.multiplyScalar((paint[v * 4 + 1] ? paint[v * 4 + 3] / 255 : 1) * (1 - 0.65 * Math.min(1, 4 * arm * fore)));
      if (d.length() > 0.09) d.setLength(0.09);
      out[o] = d.x;
      out[o + 1] = d.y;
      out[o + 2] = d.z;
    }
    return out;
  });
}

const PARTS = { index: null, joint: null, weight: null, paint: null, poses: null, fix: null };
const shapes = new Map();

/**
 * The mesh for one of the people: "you", or one of data.others. The first call
 * does the work that all of them share.
 */
function shapeOf(build, poses = PARTS.poses) {
  if (!data.others[build]) build = "you";
  if (shapes.has(build)) return shapes.get(build);
  const p = Float32Array.from(unpack(data.p, Int16Array), (v) => v * data.unit);
  if (!PARTS.index) {
    PARTS.index = unpack(data.index, Uint16Array);
    PARTS.joint = unpack(data.joints, Uint8Array);
    PARTS.weight = unpack(data.weights, Uint8Array);
    PARTS.paint = unpack(data.paint, Uint8Array);
    PARTS.poses = poses;
    PARTS.fix = corrections(p, PARTS.index, PARTS.joint, PARTS.weight, PARTS.paint, poses);
    // The same for everybody.
    const put = (name, list, size, whole) => (PARTS[name] = new THREE.BufferAttribute(list, size, whole));
    put("aBase", p.slice(), 3); // where eyes, lips and buttons are painted
    put("aDown", PARTS.fix[0], 3);
    put("aUp", PARTS.fix[1], 3);
    put("aJoint", PARTS.joint, 4);
    put("aWeight", PARTS.weight, 4, true);
    put("aData", Float32Array.from(PARTS.paint, (v, i) => (i % 4 === 1 ? v : v / 255)), 4);
    put("uv", new Float32Array((p.length / 3) * 2), 2);
    put("tris", PARTS.index, 1);
  }
  const { joint, weight, fix } = PARTS;
  const other = data.others[build];
  if (other) {
    const d = unpack(other.d, Int8Array);
    for (let i = 0; i < p.length; i++) p[i] += d[i] * other.unit;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(p, 3));
  g.setIndex(PARTS.tris);
  // Normals are taken in each key pose, then brought back to the rest pose.
  const normalsIn = (m, off) => {
    const rest = p.map((v, i) => v + off[i]);
    const h = new THREE.BufferGeometry();
    h.setAttribute("position", new THREE.BufferAttribute(skin(rest, joint, weight, m), 3));
    h.setIndex(g.index);
    h.computeVertexNormals();
    const N = h.attributes.normal.array;
    for (let v = 0; v < N.length / 3; v++) {
      const o = v * 3;
      const q = new Float64Array(9);
      for (let i = 0; i < 4; i++) {
        const w = weight[v * 4 + i] / 255;
        const b = joint[v * 4 + i] * 12;
        for (let r = 0; r < 3; r++) for (let k = 0; k < 3; k++) q[r * 3 + k] += w * m[b + r * 4 + k];
      }
      const a = [N[o], N[o + 1], N[o + 2]];
      const c = unit([0, 1, 2].map((k) => q[k] * a[0] + q[3 + k] * a[1] + q[6 + k] * a[2]));
      N.set(c, o);
    }
    return N;
  };
  g.setAttribute("normal", new THREE.BufferAttribute(normalsIn(PARTS.poses[0], fix[0]), 3));
  g.setAttribute("aStood", new THREE.BufferAttribute(normalsIn(PARTS.poses[1], fix[1]), 3));
  for (const name of ["aBase", "aDown", "aUp", "aJoint", "aWeight", "aData", "uv"]) g.setAttribute(name, PARTS[name]);
  shapes.set(build, g);
  return g;
}

const FACES = {
  young: new URL("../../img/face-young.webp", import.meta.url).href,
  middle: new URL("../../img/face-middle.webp", import.meta.url).href,
  old: new URL("../../img/face-old.webp", import.meta.url).href,
};
const faces = {};
/** The skin of a head, by age. Even skin until the picture has come. */
function faceOf(age) {
  if (faces[age]) return faces[age];
  const c = document.createElement("canvas");
  c.width = c.height = 1;
  const g = c.getContext("2d");
  g.fillStyle = "rgb(180,180,180)"; // the average
  g.fillRect(0, 0, 1, 1);
  const t = (faces[age] = new THREE.Texture(c));
  t.needsUpdate = true;
  new THREE.ImageLoader().load(FACES[age], (img) => {
    t.dispose();
    t.image = img;
    t.generateMipmaps = true;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.anisotropy = 4;
    t.needsUpdate = true;
  });
  return t;
}

const outlines = {};
/** Slice the trunk at the heights of GIRTH. */
function outline(g) {
  const p = g.attributes.position.array;
  const { joint, weight, paint } = PARTS;
  const arm = data.bones.map((b) => /^(arm|fore|hand|collar)/.test(b));
  return GIRTH.map(([h, , , w0]) => {
    let [lo, hi, wide] = [0, 0, 0];
    for (let v = 0; v < p.length / 3; v++) {
      const [x, y, z] = [p[v * 3], p[v * 3 + 1], p[v * 3 + 2]];
      if (Math.abs(z - h) > 0.028 || !paint[v * 4 + 1] || paint[v * 4 + 1] > 3) continue;
      let a = 0;
      for (let i = 0; i < 4; i++) if (arm[joint[v * 4 + i]]) a += weight[v * 4 + i];
      if (a > 90) continue;
      lo = Math.min(lo, x);
      hi = Math.max(hi, x);
      wide = Math.max(wide, Math.abs(y));
    }
    return [h, (lo + hi) / 2, (hi - lo) / 2, Math.min(wide, w0 * 1.25)];
  });
}

/* ----------------------------------------------------------- the surface */

const MOVE = {
  pars: `
attribute vec4 aJoint, aWeight;
attribute vec3 aBase, aDown, aUp, aStood;
uniform vec4 uBone[${COUNT * 3}];
uniform float uLow;
varying vec3 vR;${SETTLE_GLSL}`,
  code: `
    vec4 r0 = vec4(0.), r1 = vec4(0.), r2 = vec4(0.);
    for (int i = 0; i < 4; i++) {
      int k = int(aJoint[i] + .5) * 3;
      r0 += uBone[k] * aWeight[i];
      r1 += uBone[k + 1] * aWeight[i];
      r2 += uBone[k + 2] * aWeight[i];
    }
    vec4 rest = vec4(position + mix(aUp, aDown, uLow), 1.);
    vec3 nn = mix(aStood, normal, uLow);
    transformed = vec3(dot(r0, rest), dot(r1, rest), dot(r2, rest));
    objectNormal = vec3(dot(r0.xyz, nn), dot(r1.xyz, nn), dot(r2.xyz, nn));
    vR = nn;
    // Clothes that touch the table lie against it.
    if (aData.y > .5 && aData.y < 3.5) {
      vec3 w = settle((modelMatrix * vec4(transformed, 1.)).xyz, .042) - modelMatrix[3].xyz;
      transformed = w * mat3(modelMatrix);
    }`,
  // Waistcoat and tie lie on the shirt: a couple of centimetres' head start
  // keeps the shirt from showing through where the body bends.
  after: `
    vO = aBase;
    if (aData.y > 1.5 && aData.y < 2.5 || aData.y > 5.5) {
      vec4 front = projectionMatrix * (mvPosition + vec4(0., 0., aData.y > 5.5 ? .05 : .024, 0.));
      gl_Position.z = front.z / front.w * gl_Position.w;
    }`,
};

const f = (v) => v.map((x) => x.toFixed(4)).join(", ");
/** Tilt a normal by the slope of a texture laid over two directions. */
const DETAIL = `
vec3 rough(vec3 N, vec3 a, vec3 b, vec2 g) { return normalize(N - a * g.x - b * g.y); }`;
/**
 * One shader for skin, hair and clothes. vO is where a point lies on the body
 * at rest, so brows, lips, buttons and folds are drawn where a tailor or a
 * make-up artist would put them. DATA: how open to light, which material,
 * how much hair.
 */
const BODY = `
  if (uShow < .999 && hash(floor(gl_FragCoord.xy)) > uShow) discard;
  float mat = floor(DATA.y + .5);
  float ao = DATA.x;
  vec3 q = vO;
  float side = abs(q.y);
  // The table and the body itself shade what is below the light.
  float low = smoothstep(-.75, .12, P.z);
  float lit = mix(.2, 1., low);
  // Nearer the lamps it is brighter than on the cloth.
  L *= pow(LAMP_Z / max(LAMP_Z - P.z, .7), 1.3) * 1.12;
  float m = length(L);
  vec3 l = L / m;
  float d = dot(N, l);
  vec3 wr = abs(normalize(vR));
  vec2 ua = q.xz, ub = q.yz;
  if (mat < .5) {
    /* ---- skin and hair ---- */
    vec2 fuv = vec2(q.y + q.x * .6, q.z);
    vec4 t1 = texture2D(uRelief, fuv * 9.);
    vec4 t2 = texture2D(uRelief, fuv * 40.);
    vec4 t3 = texture2D(uRelief, fuv * vec2(120., 104.));
    float near = 1. - smoothstep(.0004, .0022, fwidth(q.z) + fwidth(q.y));
    float face = smoothstep(.09, .13, q.x);
    float lips = clamp((1. - DATA.w) * 1.15, 0., 1.);
    // A photograph of real skin, wound round the head (tools/player/face.py),
    // as a ratio to its own average: it goes over any tone.
    vec2 fp = vec2(.5 + atan(q.y, q.x - .035) / 4.4, (q.z - 1.5) / .36);
    float pic = smoothstep(.01, .08, fp.y) * smoothstep(.0, .04, fp.x) * smoothstep(1., .96, fp.x);
    vec3 ph = texture2D(uFace, fp).rgb;
    vec2 pore = vec2(texture2D(uFace, fp + vec2(.0011, 0.)).g, texture2D(uFace, fp + vec2(0., .0018)).g) - ph.g;
    ph *= ph * 2.;
    ph = pow(ph, vec3(1. + .35 * uBold)); // under a tan it shows less
    vec3 base = uSkin * mix(vec3(1.), ph, pic) * (.97 + .07 * (t1.z - .5) + .05 * (t2.z - .5));
    // Blood nearer the surface: cheeks, nose, ears; cooler round the eyes.
    float warm = exp(-pow(length((vec3(q.x, side, q.z) - vec3(.128, .05, 1.628)) / vec3(.05, .026, .024)), 2.)) * .8;
    warm += exp(-pow(length((q - vec3(.17, 0., 1.637)) / vec3(.022, .018, .018)), 2.));
    warm += smoothstep(.079, .088, side) * .7 * step(q.x, .08);
    warm *= .7 + .6 * t1.z;
    base = mix(base, base * vec3(1.08, .8, .76), clamp(warm, 0., 1.) * mix(.62, .1, pic));
    float socket = exp(-pow(length((vec3(q.x, side, q.z) - vec3(.125, .031, 1.672)) / vec3(.03, .022, .011)), 2.));
    base = mix(base, base * vec3(.84, .76, .78), socket * .25 * (1. - pic));
    // A close shave still shows, dot by dot from near by.
    float jaw = (1. - smoothstep(1.604, 1.63, q.z)) * smoothstep(.05, .085, q.x) * smoothstep(1.535, 1.555, q.z) * (1. - lips);
    float lip2 = exp(-pow((q.z - 1.612) / .007, 2.)) * smoothstep(.13, .15, q.x) * (1. - smoothstep(.022, .032, side));
    float beard = max(jaw, lip2 * .8) * (1. - uBold);
    base = mix(base, base * vec3(.78, .8, .83), beard * (.42 + near * (smoothstep(.5, .72, t3.z) - .3) * .8));
    // Lips.
    base = mix(base, base * vec3(.9, .6, .58), smoothstep(.12, .6, lips) * mix(.7, .22, pic));
    // Brows: short hairs that lie outward, thickest nearest the nose.
    float bx = clamp((side - .013) / .042, 0., 1.);
    float bz = mix(1.6965 + .0052 * sin(bx * 2.6) - .0045 * bx * bx, 1.6935 + .0088 * bx - .0098 * bx * bx * bx * bx, uBold);
    float thick = mix(mix(.0047, .0016, bx * bx) * (1. + .45 * uThin), mix(.0062, .0022, bx * bx * bx), uBold);
    vec2 strand = vec2((q.z - bz) * 620. - side * 210., side * 90. + q.z * 120.);
    float hairs = clamp((texture2D(uRelief, strand * vec2(.11, .025)).z - .5) * 1.8 + .5, 0., 1.);
    float brow = 1. - smoothstep(.3, 1.4, abs(q.z - bz) / thick + (hairs - .5) * 1.9 * near + .55 * (1. - smoothstep(.012, .024, side)));
    brow *= smoothstep(.0095, mix(.018, .0165, uBold), side) * (1. - smoothstep(.052, .061, side)) * face;
    base = mix(base, uHair * mix(.55 + .7 * hairs, .22 + .25 * hairs, uBold), brow * mix(.82 - .22 * uThin, .9, uBold));
    // Lashes: a dark edge where the upper lid meets the eye.
    vec3 ball = vec3(${f([data.eye[0], data.eye[1], data.eye[2]])});
    float rim = length(vec3(q.x, side, q.z) - ball);
    base *= 1. - .72 * (1. - smoothstep(.0128, .0158, rim)) * smoothstep(-.002, .003, q.z - ball.z);
    base *= 1. - .3 * (1. - smoothstep(.0128, .0148, rim)) * smoothstep(.002, -.002, q.z - ball.z);
    // Under the hair itself (hair.js) the scalp is dark, less so toward the edge.
    float st = texture2D(uRelief, vec2(q.x * 3. + q.z * 2., q.y * 26. + q.z * 14.)).z;
    float s2 = texture2D(uRelief, vec2(q.x * 9. - q.z * 8., q.y * 170. + q.z * 60.)).z;
    float s3 = texture2D(uRelief, vec2(q.y * 60. + q.x * 50., q.z * 16.)).z;
    float edge = mix(s3, s2 * .65 + st * .35, smoothstep(1.715, 1.745, q.z));
    float h = smoothstep(.04, .62, DATA.z + (edge - .5) * .62 * smoothstep(.0, .2, DATA.z));
    h *= 1. - uThin * smoothstep(.055, .105, q.x) * smoothstep(.018, .05, side);
    h *= 1. - .1 * uThin;
    // Long hair (locks.js): nothing of the skin may show between the locks.
    h = mix(h, smoothstep(.02, .16, DATA.z) * 1.2, uBold);
    vec3 crop = uHair * (1. - .2 * uBold) * (.3 + .5 * st * s2 + .2 * s2);
    h *= mix(.82, 1., uBold);
    base = mix(base, crop, h);
    // Pores, and fine lines across the brow and beside the eyes.
    vec3 A = normalize(cross(vec3(0., 0., 1.), N) + 1e-4), B = cross(N, A);
    float lines = sin(q.z * 900. + t1.z * 9. + side * 20.) * smoothstep(1.705, 1.72, q.z) * (1. - smoothstep(1.738, 1.75, q.z)) * (1. - smoothstep(.025, .045, side)) * face;
    vec2 g = ((t2.xy - .5) * .1 + (t3.xy - .5) * .17 * near + pore * 5.5 * pic * (.35 + .65 * near)) * (1. - h) + vec2(0., lines * .05 * near * (1. - uBold));
    g = mix(g, vec2((s2 - .5) * 1.1, 0.), h);
    vec3 n = rough(N, A, B, g * (1. - .4 * smoothstep(.3, .8, lips)));
    d = dot(n, l);
    vec3 wrap = mix(vec3(.45, .27, .2), vec3(.25), h);
    vec3 e = clamp((d + wrap) / (1. + wrap), 0., 1.);
    e = e * sqrt(e) * m * LAMP * mix(.35, 1., SH) + indirect(n, L, .55) * vec3(1.45, 1., .95) + vec3(.075, .056, .048);
    col = base * e * mix(.35, 1., ao);
    float F = schlick(dot(n, V), .03);
    vec3 r = reflect(-V, n);
    float oil = .75 + .5 * face * exp(-pow(side / .03, 2.)) + .9 * smoothstep(.3, .8, lips);
    col += F * ao * mix(glint(P, r, .5) * 1.15 * oil * (.6 + .8 * t2.w), glint(P, r, .8) * (.3 + 1.7 * st * s2), h) * LAMP;
  } else if (mat > 4.5 && mat < 5.5) {
    /* ---- eyes ---- */
    vec3 c = vec3(${f([data.eye[0], data.eye[1], data.eye[2]])});
    c.y *= sign(q.y);
    vec3 e = normalize(q - c);
    float ey = e.y - sign(q.y) * .03 - uGlance;
    float a = length(vec2(ey, e.z - uGaze));
    float ang = atan(e.z - uGaze, ey);
    vec3 base = mix(vec3(.46, .4, .37), vec3(.6, .57, .55), smoothstep(.75, .4, a)) * (1. + .15 * uBold);
    // Iris: a dark ring outside, fibres toward the pupil.
    float fibre = .7 + .5 * texture2D(uRelief, vec2(ang * 1.6, a * 1.2)).z;
    vec3 iris = mix(vec3(.16, .12, .075), vec3(.05, .036, .024), smoothstep(.3, .45, a)) * fibre;
    // Dark brown, lighter below where the light comes through.
    iris = mix(iris, mix(vec3(.035, .018, .01), vec3(.2, .095, .045), smoothstep(.1, -.4, e.z - uGaze)) * fibre * smoothstep(.56, .42, a), uBold);
    a -= .03 * uBold;
    base = mix(base, iris, 1. - smoothstep(.41, .47, a));
    base = mix(base, vec3(.006), 1. - smoothstep(.17, .21, a));
    // The lid throws a shadow on the top of the eye.
    float lid = smoothstep(.5, .02, e.z);
    col = base * (m * .5 * max(d + .55, 0.) + .05) * mix(.18, 1., lid) * LAMP;
    col += glint(P, reflect(-V, N), .06) * .9 * schlick(dot(N, V), .06) * 5.;
    // Shut: the lid is skin.
    if (uBlink > .5) col = uSkin * vec3(.86, .74, .7) * (m * max(d * .7 + .3, 0.) * LAMP * .75 + .05) * (1. - .45 * exp(-pow((e.z + .35) / .12, 2.)));
  } else if (mat < 1.5) {
    /* ---- cotton ---- */
    // Broad soft folds, more and sharper of them where the arm bends.
    float arm = smoothstep(.19, .25, side);
    // Laid round the trunk and round the arm, so that no fold is torn.
    vec3 mir = vec3(1., sign(q.y), 1.);
    vec3 el = q * mir - vec3(${f(data.at.foreL)});
    vec3 ax = normalize(mix(vec3(${f(unit(sub(data.at.armL, data.at.foreL)))}), -vec3(${f(unit(sub(data.at.handL, data.at.foreL)))}), smoothstep(-.03, .03, el.y)));
    vec3 e1 = normalize(cross(ax, vec3(1., 0., 0.))), e2 = cross(ax, e1);
    vec2 uw = mix(vec2(atan(q.y, .03 - q.x) * .1592, q.z * 1.3), vec2(atan(dot(el, e2), dot(el, e1)) * .1592, dot(el, ax) * 2.6), step(.5, arm));
    vec2 k1 = arm > .5 ? vec2(1., 1.1) : vec2(3., 1.2), k2 = k1 * vec2(2., 2.6);
    vec4 c1 = texture2D(uRelief, (uw + vec2(0., uw.x * .9)) * k1 + mir.y * .13, 2.);
    vec4 c2 = texture2D(uRelief, (uw - vec2(0., uw.x * .7)) * k2 + .3, 2.);
    float x1 = (c1.z - .5) * 3.4, x2 = (c2.z - .5) * 3.4;
    float r1 = sqrt(x1 * x1 + .5), r2 = sqrt(x2 * x2 + .6);
    float crook = exp(-pow((side - .37) / .07, 2.)) * arm;
    vec2 g = -(c1.xy - .5) * x1 / r1 * mix(.62, 1.05, arm) - (c2.xy - .5) * x2 / r2 * (.24 + .3 * arm + .85 * crook);
    vec4 weave = texture2D(uRelief, uw * vec2(30., 24.));
    g += (weave.xy - .5) * .1;
    vec3 T = normalize(cross(vec3(0., 0., 1.), N) + 1e-4), B = cross(N, T);
    vec3 n = normalize(N + T * g.x + B * g.y);
    vec3 base = uShirt * (.97 + .05 * (weave.w - .5) - .07 * exp(-r1 * 2.) - arm * (.16 * exp(-abs(x1) * 3.2) + .1 * exp(-abs(x2) * 3.5) * (.5 + crook)));
    // The cuff: a double seam a hand's breadth from the wrist.
    float s = dot(el, ax) + ${len(sub(data.at.handL, data.at.foreL)).toFixed(4)};
    base *= 1. - arm * (.3 * exp(-pow((s - .056) / .0016, 2.)) + .1 * exp(-pow((s - .05) / .0011, 2.)));
    // Placket down the front.
    base *= 1. - .16 * exp(-pow((side - .016) / .0012, 2.)) * step(.05, q.x) * step(side, .1);
    float t = clamp((dot(n, l) + .42) / 1.42, 0., 1.);
    col = base * (m * t * sqrt(t) * LAMP * mix(.35, 1., SH) * lit + indirect(n, L, .8) * vec3(1.5, .72, 1.25) + .02) * mix(.5, 1., ao);
    col += base * pow(1. - max(dot(n, V), 0.), 4.) * L.z * .12;
  } else {
    /* ---- waistcoat, trousers, shoes, tie ---- */
    bool vest = mat < 2.5, wool = mat > 2.5 && mat < 3.5, shoe = mat > 3.5 && mat < 4.5;
    vec4 c1 = texture2D(uRelief, (wool ? vec2(ub.x + ua.x, ub.y * .42) * 3.2 : vec2(ub.x * 2.2 + ua.x, ub.y * 1.7)) + .17, 1.5);
    vec4 fine = texture2D(uRelief, vec2(q.y + q.x, q.z) * 30.);
    bool back = vest && q.x < .012;
    vec2 g = (c1.xy - .5) * (vest ? (back ? .2 : .42) : wool ? .5 : .0);
    vec3 T = normalize(cross(vec3(0., 0., 1.), N) + 1e-4), B = cross(N, T);
    vec3 n = normalize(N + (T * g.x + B * g.y));
    float buckle = 0.;
    vec3 base = vest ? (back ? uVest * .8 : uVest) : wool ? vec3(.0135, .0135, .0155) : shoe ? vec3(.006) : vec3(.01, .01, .012);
    base *= .86 + .28 * fine.z;
    if (vest && !back) {
      // Front edge, buttons and welt pockets.
      base *= 1. - .55 * exp(-pow((q.y - .012) / .0016, 2.)) * step(q.z, 1.21);
      vec2 b = vec2(q.y + .002, mod(q.z - 1.002, .046) - .023);
      float on = step(1.002, q.z) * step(q.z, 1.186);
      float disc = length(b);
      base = mix(base, vec3(.03), on * (1. - smoothstep(.0058, .0068, disc)));
      vec2 pk = vec2(abs(side - .098) - .042, q.z - 1.062 - (side - .098) * .16);
      base *= 1. - .6 * step(pk.x, 0.) * (exp(-pow(pk.y / .0013, 2.)) + .6 * exp(-pow((pk.y - .017) / .001, 2.)));
    }
    if (back) {
      // Centre seam, and a strap with a buckle.
      base *= 1. - .35 * exp(-pow(q.y / .0014, 2.));
      float strap = abs(q.z - 1.062) - .0095;
      base *= 1. - .55 * exp(-pow(strap / .0011, 2.)) * step(side, .13);
      vec2 bk = abs(vec2(q.y, q.z - 1.062)) - vec2(.0145, .0125);
      float rim = max(bk.x, bk.y);
      buckle = smoothstep(.0008, -.0004, abs(rim) - .0019);
    }
    if (wool) base *= 1. + .5 * exp(-pow(q.x / .004, 2.)) * smoothstep(.35, .9, wr.y);
    float t = clamp((dot(n, l) + .25) / 1.25, 0., 1.);
    float sh = mix(.4, 1., SH) * lit * mix(.4, 1., ao);
    col = base * (m * t * sqrt(t) * LAMP * sh + indirect(n, L, .8) * 1.4);
    float F = schlick(dot(n, V), shoe ? .05 : .035);
    vec3 r = reflect(-V, n);
    float sheen = shoe ? glint(P, r, .12) * 3.5 : mat > 5.5 ? glint(P, r, .55) * 1.5 : back ? glint(P, r, .8) * .55 : glint(P, r, 1.) * .35;
    col += F * sheen * sh * LAMP;
    col = mix(col, vec3(.3) * glint(P, r, .25) * 3. * LAMP + vec3(.05), buckle);
    col += (base * .9 + .0025) * pow(1. - max(dot(n, V), 0.), 3.) * (L.z * .6 + .1) * lit;
  }`;

/* ------------------------------------------------------------ the person */

export const VESTS = { navy: "#1c2a4a", burgundy: "#4d1622", black: "#191a1e", coal: "#2b2c31", grey: "#4a4d55", green: "#17382c" };
export const HAIRS = { jet: "#3a251f", reid: "#432b20", cass: "#5e4533", dark: "#1d1511", brown: "#4a2f1d", fair: "#8a6237", grey: "#77736d" };

/**
 * On a chair, or on the way there and back. The feet stay where they are.
 * @param {object} up     standing in front of it
 * @param {number} s      1 seated, 0 standing
 * @param {boolean} rising  getting up leans further forward than sitting down
 */
function seated(up, s, rising) {
  const way = up.hip[0];
  const [c, z] = [Math.cos(way), Math.sin(way)];
  // The body goes forward over the feet before it goes up, and comes down
  // behind them.
  const back = smooth(clamp((s - 0.12) / 0.72, 0, 1));
  const low = smooth(clamp(s / 0.86, 0, 1));
  const lean = Math.sin(Math.PI * clamp(s * 1.02, 0, 1)) * (rising ? 0.62 : 0.5);
  const at = [up.hips[0] - c * SEAT.ahead * back, up.hips[1] - z * SEAT.ahead * back, mix(up.hips[2], GROUND + SEAT.height + 0.092, low)];
  const e = smooth(s);
  return {
    hips: at,
    hip: [way, mix(up.hip[1], 1.74, e) - lean * 0.55, up.hip[2] * (1 - e)],
    back: [up.back[0], mix(up.back[1], 1.6, e) - lean, up.back[2] * (1 - e)],
    look: [up.look[0], up.look[1] - lean * 0.35, 0],
    nod: unit(lerp(up.nod, [Math.cos(way) * 0.25, Math.sin(way) * 0.25, 1], e)),
    feet: up.feet,
    toes: up.toes,
    pitch: up.pitch,
  };
}

/** A direction turned about the upright. */
const yawed = ([x, y, z], a) => [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a), z];
/** Ways of bringing a stick down beside the body: turned, and held further out. */
const ARCS = [[0, 0], [0.3, 0], [-0.3, 0], [0, 0.1], [0.3, 0.1], [-0.3, 0.1], [0.6, 0], [-0.6, 0], [0, -0.09], [0.3, -0.09], [-0.3, -0.09], [0, 0.2], [0.6, 0.16], [-0.6, 0.16], [0.95, 0.08], [-0.95, 0.08]];

const HOLD = 1.18;
const ELBOW = 0.335; // from the cue up to the elbow
/** Room that other builds need between them and the cue, beyond what yours
 *  does: under the chin, at the throat, round the chest. Metres. */
const STOUT = { club: [0.008, 0.016, 0.008], pro: [0.002, 0.01, 0.003], deep: [0.004, 0.004, 0.014] };
/** How the back arm hangs over the cue. */
const LEAN = 0.09;

/** A left hand laid flat, fingers along x, the palm down. */
const FLAT = frame(POSES[0].q, POSES[0].at);
/** The same fist as a left hand: mirrored end to end along the stick. */
const LEFT_FIST = GRIP_FRAME.map((v, i) => (i < 4 ? -v : v));

/** Heights and places along the cue in the frame of the shot; the tip's place
 *  across the ball is given for a right-handed frame. */
function line(strike) {
  const { side, height, elev } = strike;
  const deep = R * Math.sqrt(Math.max(0, 1 - side * side - height * height));
  const [ce, se] = [Math.cos(elev), Math.sin(elev)];
  const z0 = R + R * height * ce + deep * se;
  return { ce, se, z0, tip: [R * height * se - deep * ce, -R * side, z0], at: (s) => [-ce * s, 0, z0 + se * s] };
}

const ramp01 = (v) => smooth(clamp(v, 0, 1));
/** Part of the way from one place of a hand to another, squared up again. */
function between12(a, b, k) {
  const m = (r) => {
    const o = new THREE.Matrix4().set(...r, 0, 0, 0, 1);
    const flip = o.determinant() < 0 ? -1 : 1;
    o.scale(new THREE.Vector3(flip, 1, 1));
    return [new THREE.Quaternion().setFromRotationMatrix(o), flip];
  };
  const [[p, flip], [q]] = [m(a), m(b)];
  return frame(p.slerp(q, k), [3, 7, 11].map((i) => mix(a[i], b[i], k)), flip);
}

export class Player {
  constructor() {
    this.group = new THREE.Group();
    this.group.visible = false;
    this.bones = new Float32Array(COUNT * 12);
    this.show = { value: 1 };
    this.low = { value: 1 };
    this.gaze = { value: 0.25 };
    this.glance = { value: 0 }; // the eyes turn first, then the head
    this.act = null; // a nod, a shake of the head: see feel()
    this.blink = { value: 0 };
    this.bold = { value: 0 }; // strong brows, big dark eyes, smooth skin
    this.face = { value: faceOf("young") }; // the photographed skin
    this.thin = { value: 0 }; // how far the hair has gone back at the temples
    this.colours = { uSkin: { value: new THREE.Color() }, uHair: { value: new THREE.Color() }, uShirt: { value: new THREE.Color() }, uVest: { value: new THREE.Color() } };
    this.uBone = { value: Array.from({ length: COUNT * 3 }, () => new THREE.Vector4()) };
    this.material = surface({
      key: "person",
      rods: 1,
      data: true,
      pars: `${DETAIL}
uniform vec3 uSkin, uHair, uShirt, uVest;\nuniform float uShow, uGaze, uGlance, uBlink, uThin, uBold;\nuniform sampler2D uRelief, uFace;\nvarying vec3 vR;`,
      shade: BODY,
      uniforms: { ...this.colours, uShow: this.show, uLow: this.low, uGaze: this.gaze, uGlance: this.glance, uBlink: this.blink, uThin: this.thin, uBold: this.bold, uBone: this.uBone, uRelief: { value: reliefTexture() }, uFace: this.face },
      move: MOVE,
      side: THREE.DoubleSide,
    });
    this.hair = new Hair({ uHair: this.colours.uHair, uShow: this.show, uBone: this.uBone });
    this.locks = new Locks({ uHair: this.colours.uHair, uShow: this.show, uBone: this.uBone });
    this.bridge = new Hand(1);
    this.grip = new Hand(1);
    this.hands = [this.bridge, this.grip];
    this.wear({ skin: "fair", shirt: "white", vest: "navy", hair: "dark", hand: "right" });
    this.curl = new Float64Array(ANGLES);
  }

  /** The outline of this body, dressed, from the mesh itself: see GIRTH. */
  get form() {
    if (!this.mesh) return GIRTH;
    return (outlines[this.build] ??= outline(this.mesh.geometry));
  }

  /** Make the mesh, in two steps so that no single frame is long. */
  async dress() {
    this._make();
  }
  _make() {
    const ideal = this._stance({ side: 0, height: 0, elev: 0.04 }, BRIDGE, 0, { inside: () => -1 });
    const out = [new Float32Array(COUNT * 12), new Float32Array(COUNT * 12)];
    bones(ideal.down, this._reach(ideal, 0, 1), out[0]);
    bones(ideal.up, this._reach(ideal, 0, 0), out[1]);
    this.mesh = new THREE.Mesh(shapeOf(this.build, out), this.material);
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.add(this.hair.mesh, this.locks.mesh);
    this._cut();
    this.group.add(this.mesh, this.bridge.mesh, this.grip.mesh);
    this._things();
    this._ground();
  }

  /** What the hands may hold besides the cue: a rest, an extension, chalk. */
  _things() {
    this.stick = new Rest();
    this.group.add(this.stick.group);
    // The extension: a black tube that goes on the end of the cue.
    this.longer = new THREE.Mesh(new THREE.CylinderGeometry(0.0143, 0.0147, 1, 16).rotateZ(-Math.PI / 2), surface({ key: "tube", rods: 0, shade: "col = vec3(.014, .014, .016) * (direct(N, L) * LAMP + indirect(N, L, .8)) + schlick(dot(N, V), .05) * glint(P, reflect(-V, N), .12) * 2. * LAMP;" }));
    this.longer.visible = false;
    this.group.add(this.longer);
    this.cube = new THREE.Mesh(new THREE.BoxGeometry(0.021, 0.021, 0.021), surface({ key: "cube", rods: 0, shade: "col = vec3(.035, .16, .34) * (direct(N, L) * LAMP * 1.2 + indirect(N, L, .8));" }));
    this.cube.visible = false;
    this.group.add(this.cube);
  }

  /** Soft dark patches on the carpet, under the feet and the body. */
  _ground() {
    const c = document.createElement("canvas");
    c.width = c.height = 64;
    const g = c.getContext("2d");
    const r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    for (const [k, a] of [[0, 0.8], [0.35, 0.6], [0.7, 0.18], [1, 0]]) r.addColorStop(k, `rgba(0,0,6,${a})`);
    g.fillStyle = r;
    g.fillRect(0, 0, 64, 64);
    const m = new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false });
    this.patches = [0.42, 0.42, 1.5].map((w) => {
      const p = new THREE.Mesh(new THREE.PlaneGeometry(w, w), m);
      p.renderOrder = -1;
      p.position.z = -50; // until there is somebody to throw it
      this.group.add(p);
      return p;
    });
  }

  /** Have somebody ready before they are needed. */
  expect(o) {
    if (this.mesh) shapeOf(o.build && o.build !== "you" ? o.build : o.skin === "dark" ? "deep" : "you");
  }

  /** @param {object} o skin, shirt, vest, hair, hand, build */
  wear(o) {
    const c = this.colours;
    const skin = SKINS[o.skin]?.hex ?? SKINS.tan.hex;
    c.uSkin.value.set(skin);
    c.uHair.value.set(HAIRS[o.hair] ?? HAIRS.dark);
    c.uShirt.value.set(SHIRTS[o.shirt]?.hex ?? SHIRTS.white.hex).multiplyScalar(0.72);
    c.uVest.value.set(VESTS[o.vest] ?? VESTS.navy);
    // Dark skin on a face that fits it.
    this.build = o.build && o.build !== "you" ? o.build : o.skin === "dark" ? "deep" : "you";
    if (this.mesh) {
      this.mesh.geometry = shapeOf(this.build);
      this._cut();
    }
    this.thin.value = this.build === "club" ? 1 : 0;
    this.face.value = faceOf({ club: "old", league: "young", deep: "young" }[this.build] ?? "middle");
    this.bold.value = STYLES[this.build] ? 1 : 0;
    this.natural = o.hand === "left" ? -1 : 1;
    this._hand(this.natural);
    for (const h of this.hands) {
      h.material.color.set(skin);
      h.deep.value = o.skin === "dark" ? 0.8 : o.skin === "brown" ? 0.45 : 0;
    }
  }
  _cut() {
    const long = this.locks.cut(this.build);
    this.hair.cut(this.build);
    this.hair.mesh.visible = !long;
  }
  /** Which hand holds the butt: 1 right, -1 left. */
  _hand(m) {
    this.mirror = m;
    this.bridge.flip(m < 0);
    this.grip.flip(m > 0);
  }

  /* ------------------------------------------------------- taking a stance */

  _stance(strike, d, floor, w, hold = HOLD) {
    const { inside, sides, pen, tread, form } = w;
    const L = line(strike);
    const cue = (x) => L.z0 + L.se * (-x / L.ce);
    const st = { kind: "bridge", L, d, floor, hold, pen, inside, top: w.top };
    const g = L.at(hold);
    st.elbow = [g[0] - 0.05 * L.ce, -Math.sin(LEAN) * ELBOW, g[2] + Math.cos(LEAN) * ELBOW];
    this._bridge(st, 1);
    this._fit(st, (o) => solve({ bridge: st.wrist, elbow: st.elbow, cue, inside, sides, pen, tread, form, hold, eyes: d + 0.44, lift: 0.134 + o.chin, low: 0.26, ...o }));
    st.up = rise(st.down, inside);
    return st;
  }

  /**
   * Solve, then try the body itself: the outline that the solver uses is only
   * an outline, and clothes fold. Wherever the real shape is in the cue, the
   * rest or the table it gets that much more room, and once more.
   * @param {(o: object) => object} pose  solves with these margins
   */
  _fit(st, pose) {
    const [chin, throat, girth] = STOUT[this.build] ?? [0, 0, 0];
    const o = { chin, throat, girth, fat: 0, leg: 0, rod: 0, last: null };
    let least = Infinity;
    const began = performance.now();
    for (let i = 0; i < (this.distant ? 2 : 7); i++) {
      // A slow phone makes do with fewer rounds.
      if (i > 1 && performance.now() - began > 60) break;
      const down = pose(o);
      o.last = down.solved;
      if (!this.mesh || down.strain > 1.1) {
        if (least === Infinity) st.down = down;
        break;
      }
      const was = st.down;
      st.down = down;
      const q = this._poke(st);
      // And through the stroke, as the elbow comes forward.
      if (!this.distant) for (const on of [0.07, 0.2]) this._poke(st, -on, q);
      const bad = down.strain + 14 * (q.skin + q.cloth + q.rod) + 9 * (Math.max(0, q.trunk - 0.02) + Math.max(0, q.legs - 0.012)) + 3 * (q.trunk + q.legs);
      if (bad < least) (least = bad), (st.sunk = q);
      else st.down = was;
      if (q.skin + q.cloth + q.rod < 5e-4 && q.trunk < 0.012 && q.legs < 0.006) break;
      if (q.skin) (o.throat += q.skin * 0.8 + 0.002), (o.chin += q.skin * 0.5);
      if (q.cloth) o.girth += q.cloth * 0.8 + 0.003;
      if (q.rod) o.rod += q.rod * 0.8 + 0.004;
      o.fat += Math.max(0, q.trunk - 0.006) * 0.8;
      o.leg += Math.max(0, q.legs - 0.003) * 0.9;
    }
    // If only the end of the follow-through touches them, it ends sooner.
    if (st.sunk && !this.distant && st.sunk.skin + st.sunk.cloth > 5e-4) {
      const blank = () => ({ skin: 0, cloth: 0, rod: 0, trunk: 0, legs: 0 });
      const touches = (pull) => ((q) => q.skin + q.cloth > 5e-4)(this._poke(st, pull, blank()));
      if (!touches(0.05))
        for (const on of [0.14, 0.09, 0.05]) {
          st.clear = on;
          if (!touches(-on)) {
            st.sunk.skin = st.sunk.cloth = 0;
            break;
          }
        }
    }
    // Still in something: say so, and another way to play it may be better.
    if (st.sunk) {
      const { skin, cloth, rod, trunk, legs } = st.sunk;
      st.down.strain += 8 * Math.max(0, skin + cloth + rod - 0.004) + 6 * Math.max(0, trunk - 0.035) + 6 * Math.max(0, legs - 0.03);
    }
  }

  /**
   * How deep are cue, rest and table in the body, down on the shot? Tested on
   * the mesh itself. In metres: cue in skin and in clothes, rest in either,
   * trunk and legs in the table.
   */
  _poke(st, pull = 0.05, out = { skin: 0, cloth: 0, rod: 0, trunk: 0, legs: 0 }) {
    const g = this.mesh.geometry.attributes;
    const [p, off] = [g.position.array, g.aDown.array];
    const { joint, weight, paint, index } = PARTS;
    if (!PARTS.near) {
      // Everything they could run into: trunk, neck and jaw, not the arms.
      const arms = data.bones.map((b) => /^(arm|fore|hand)/.test(b));
      const leg = data.bones.map((b) => /^(thigh|shin)/.test(b));
      const near = new Uint8Array(p.length / 3);
      for (let v = 0; v < near.length; v++) {
        let [arm, low] = [0, 0];
        for (let i = 0; i < 4; i++) {
          if (arms[joint[v * 4 + i]]) arm += weight[v * 4 + i];
          if (leg[joint[v * 4 + i]]) low += weight[v * 4 + i];
        }
        const z = p[v * 3 + 2];
        near[v] = arm < 130 && paint[v * 4 + 1] < 4 && z > 0.85 && z < 1.66 ? 1 : 0;
        if (low > 128 && z > 0.3 && z < 0.97 && paint[v * 4 + 1] === 3) near[v] = 2;
      }
      PARTS.near = [];
      for (let i = 0; i < index.length; i += 3) if (near[index[i]] === 1 && near[index[i + 1]] === 1 && near[index[i + 2]] === 1) PARTS.near.push(i);
      PARTS.verts = Uint32Array.from(near.keys()).filter((v) => near[v]);
      PARTS.kind = near;
      PARTS.flat = new Float32Array(near.length * 3);
      PARTS.posed = new Float32Array(near.length * 3);
    }
    const m = (this.trial ??= new Float32Array(COUNT * 12));
    bones(st.down, this._reach(st, pull, 1, rise(st.down, () => -1)), m);
    const { flat, posed, kind } = PARTS;
    for (const v of PARTS.verts) {
      const o = v * 3;
      const [x, y, z] = [p[o] + off[o], p[o + 1] + off[o + 1], p[o + 2] + off[o + 2]];
      let [X, Y, Z] = [0, 0, 0];
      for (let i = 0; i < 4; i++) {
        const w = weight[v * 4 + i] / 255;
        if (!w) continue;
        const b = joint[v * 4 + i] * 12;
        X += w * (m[b] * x + m[b + 1] * y + m[b + 2] * z + m[b + 3]);
        Y += w * (m[b + 4] * x + m[b + 5] * y + m[b + 6] * z + m[b + 7]);
        Z += w * (m[b + 8] * x + m[b + 9] * y + m[b + 10] * z + m[b + 11]);
      }
      posed[o] = X;
      posed[o + 1] = Y;
      posed[o + 2] = Z;
      if (st.pen && Z < 0.05 && paint[v * 4 + 1]) {
        const d = st.pen([X, Y, Z], 0);
        const part = kind[v] === 2 ? "legs" : "trunk";
        if (d > out[part]) out[part] = d;
      }
    }
    /** A stick from `from` along `way`, over the stretch a..b, r thick. */
    const through = (from, way, a, b, r, name) => {
      const across = unit([-way[1], way[0], 0]);
      const over = [way[1] * across[2] - way[2] * across[1], way[2] * across[0] - way[0] * across[2], way[0] * across[1] - way[1] * across[0]];
      for (const v of PARTS.verts) {
        const o = v * 3;
        const q = [posed[o] - from[0], posed[o + 1] - from[1], posed[o + 2] - from[2]];
        flat[o] = q[0] * across[0] + q[1] * across[1];
        flat[o + 1] = q[0] * over[0] + q[1] * over[1] + q[2] * over[2];
        flat[o + 2] = q[0] * way[0] + q[1] * way[1] + q[2] * way[2];
      }
      const hits = {};
      const c = r * 0.72;
      for (const i of PARTS.near) {
        const [A, B, C] = [index[i] * 3, index[i + 1] * 3, index[i + 2] * 3];
        const s = (flat[A + 2] + flat[B + 2] + flat[C + 2]) / 3;
        if (s < a || s > b) continue;
        const [xa, xb, xc, ya, yb, yc] = [flat[A], flat[B], flat[C], flat[A + 1], flat[B + 1], flat[C + 1]];
        if ((xa > r && xb > r && xc > r) || (xa < -r && xb < -r && xc < -r) || (ya > r && yb > r && yc > r) || (ya < -r && yb < -r && yc < -r)) continue;
        // Does its middle, or any side of it, go through this triangle?
        for (const [u, w] of [[0, 0], [r, 0], [-r, 0], [0, r], [0, -r], [c, c], [-c, c], [c, -c], [-c, -c]]) {
          const e = (p1, p2) => (flat[p2] - flat[p1]) * (w - flat[p1 + 1]) - (flat[p2 + 1] - flat[p1 + 1]) * (u - flat[p1]);
          const [e1, e2, e3] = [e(A, B), e(B, C), e(C, A)];
          if ((e1 >= 0 && e2 >= 0 && e3 >= 0) || (e1 <= 0 && e2 <= 0 && e3 <= 0)) {
            const k = name ?? (paint[index[i] * 4 + 1] ? "cloth" : "skin");
            const h = (hits[k] ??= [s, s]);
            h[0] = Math.min(h[0], s);
            h[1] = Math.max(h[1], s);
            break;
          }
        }
      }
      // The shortest way out: left, right or up.
      for (const k in hits) {
        let [lo, hi, bottom] = [0.03, -0.03, 0.03];
        for (const v of PARTS.verts) {
          const o = v * 3;
          if (kind[v] !== 1 || flat[o + 2] < hits[k][0] - 0.02 || flat[o + 2] > hits[k][1] + 0.02) continue;
          if (Math.abs(flat[o + 1]) < 0.022) (lo = Math.min(lo, flat[o])), (hi = Math.max(hi, flat[o]));
          if (Math.abs(flat[o]) < 0.022) bottom = Math.min(bottom, flat[o + 1]);
        }
        out[k] = Math.max(out[k], Math.max(0.001, Math.min(0.09, r - lo, hi + r, r - bottom)));
      }
    };
    const { L } = st;
    const back = [-L.ce, 0, L.se];
    const on = Math.max(pull, -(st.free ?? 9));
    through([0, 0, L.z0], back, 0.45 + on, CUE.length + 0.015 + on, 0.0135);
    if (st.more) through([0, 0, L.z0], back, CUE.length + 0.015 + on, CUE.length + 0.015 + st.more + on, 0.0165);
    if (st.kind === "rest") through(st.joint, st.shaft, 0.3, st.length, 0.0145, "rod");
    return out;
  }

  /** The same with a rest, for a white that is out of reach; `set` 1 or 2 when
   *  that is not enough either: a longer rest, and more on the back of the cue. */
  _rested(strike, w, balls, set = 0) {
    const { inside, sides, pen, top, tread, form } = w;
    const { stick, more } = SETS[set];
    const L = line(strike);
    const cue = (x) => L.z0 + L.se * (-x / L.ce);
    const st = { kind: "rest", L, more, hold: strike.hold, d: 0.3, floor: 0, length: stick, pen, inside, top };
    const g = L.at(st.hold);
    // The arm swings out to the side, elbow level with the hand.
    st.pole = [-0.35, -1, 0.35];
    const wrist = add(g, [-0.02, -0.09, 0.03]);
    const r = chooseRest((s) => L.at(s)[2], balls, L.ce, top);
    st.rest = r.kind;
    st.cramped = r.cost > 1.45;
    st.joint = add(r.base, [0, 0, RESTS[r.kind].join + r.lift]);
    // The stick lies on the cloth, or over the cushion if that is in the way.
    // A hand closes round it, and needs room for its fingers underneath.
    st.along = clamp(st.hold - 0.46 + r.base[0], 0.7, st.length - 0.12);
    let slope = (0.0135 - st.joint[2]) / st.length;
    const over = (s) => {
      let z = -9;
      for (const v of [-0.014, 0, 0.014]) z = Math.max(z, top(r.base[0] + r.dir[0] * s - r.dir[1] * v, r.base[1] + r.dir[1] * s + r.dir[0] * v));
      return z;
    };
    for (let s = 0.08; s < st.length; s += 0.03) {
      const room = Math.abs(s - st.along) < 0.09 ? 0.044 : 0.009 + (0.0055 * s) / st.length;
      slope = Math.max(slope, (over(s) + room - st.joint[2]) / s);
    }
    st.shaft = unit([r.dir[0], r.dir[1], slope]);
    st.hand = add(st.joint, st.shaft, st.along);
    this._fit(st, (o) => solve({ bridge: add(st.hand, [-0.07, 0.015, 0.08]), wrist, cue, inside, sides, pen, tread, form, stick: [st.joint, st.shaft, st.length], hold: st.hold, more, eyes: 1.36 + more * 0.95, lift: 0.27, low: 0.8, ...o }));
    st.up = rise(st.down, inside);
    return st;
  }

  /**
   * Come to the table for a shot.
   * @param {object} s { ball, angle, strike, balls, place(at, balls) }; with
   *   `walk` they come on foot from wherever they are now: see this.route;
   *   `distant` when no camera will be near, so that rougher will do
   * @returns {boolean} false when nobody could reach it: draw the cue alone
   */
  address(s) {
    if (!this.mesh) this._make();
    this.distant = !!s.distant;
    let best = this._try(s, this.natural);
    // Out of reach, or only with the arms crossed: good players swap hands.
    if (best.strain > 0.95) {
      const other = this._try(s, -this.natural);
      if (other.strain + 0.12 < best.strain) best = other;
    }
    const { st, m, ox, oy, X, Y } = best;
    const { angle } = s;
    const [ca, sa] = [Math.cos(angle), Math.sin(angle)];
    this._hand(m);
    this.st = st;
    this._ease(st);
    // From the main camera, somebody at the black end would hide the table.
    const [hx, hy] = [X(...st.up.hips), Y(...st.up.hips)];
    this.blocks = hx > TABLE.HL - 0.05 && Math.abs(hy) < TABLE.HW + 0.4;
    this.world = [ca, -sa * m, 0, ox, sa, ca * m, 0, oy, 0, 0, 1, s.ball.z - R];
    this.can = st.down.strain < (st.kind === "rest" ? 1.15 : 1.1);
    this.way = angle;
    this.place = { X, Y };
    this.mesh.matrix.set(ca, -sa * m, 0, ox, sa, ca * m, 0, oy, 0, 0, 1, s.ball.z - R, 0, 0, 0, 1);
    this.mesh.matrixWorldNeedsUpdate = true;
    this.stick.group.visible = st.kind === "rest";
    this.angle = angle;
    this.k = 0;
    this.look = null;
    this.dirty = true;
    this.route = null;
    if (s.walk && this.can && this.now) {
      const at = this.now;
      const local = (x, y) => [ca * (x - ox) + sa * (y - oy), (ca * (y - oy) - sa * (x - ox)) * m, 0];
      let feet = at.feet.map((p) => [...local(p[0], p[1]).slice(0, 2), p[2]]);
      let toes = at.toes.map((t) => (t - angle) * m);
      if (at.m !== m) (feet = feet.reverse()), (toes = toes.reverse());
      const route = new Walk({ x: at.x, y: at.y, way: at.way, feet, toes }, st.up, { X, Y, local, angle, m });
      if (route.time) this.route = route;
    }
    return this.can;
  }

  /** Stand somewhere, with no shot to play yet. */
  post(x, y, way) {
    if (!this.mesh) this._make();
    const m = (this._hand(this.natural), this.mirror);
    const [c, s] = [Math.cos(way), Math.sin(way)];
    const up = idle();
    this.st = { kind: "bridge", L: line({ side: 0, height: 0, elev: 0.04 }), d: BRIDGE, floor: 0, hold: HOLD, up, down: up };
    this.world = [c, -s * m, 0, x, s, c * m, 0, y, 0, 0, 1, 0];
    this.mesh.matrix.set(...this.world, 0, 0, 0, 1);
    this.mesh.matrixWorldNeedsUpdate = true;
    this.place = { X: (a, b) => x + c * a - s * b * m, Y: (a, b) => y + s * a + c * b * m };
    this.angle = this.way = way;
    this.now = { x, y, way, m, feet: up.feet.map((p) => [this.place.X(p[0], p[1]), this.place.Y(p[0], p[1]), p[2]]), toes: up.toes.map((a) => way + a * m) };
    this.stick.group.visible = false;
    this.blocks = false;
    this.can = true;
    this.route = null;
    this.look = null;
    this.k = 0;
    this.dirty = true;
  }

  /**
   * Walk to a place away from the table and turn to face `way` there.
   * @returns {number} how long that takes, seconds
   */
  go(x, y, way) {
    const from = this.now;
    this.post(x, y, way);
    if (!from) return 0;
    const [m, c, s] = [this.mirror, Math.cos(way), Math.sin(way)];
    const local = (px, py) => [c * (px - x) + s * (py - y), (c * (py - y) - s * (px - x)) * m, 0];
    let feet = from.feet.map((p) => [...local(p[0], p[1]).slice(0, 2), p[2]]);
    let toes = from.toes.map((t) => (t - way) * m);
    if (from.m !== m) (feet = feet.reverse()), (toes = toes.reverse());
    const { X, Y } = this.place;
    const route = new Walk({ x: from.x, y: from.y, way: from.way, feet, toes }, this.st.up, { X, Y, local, angle: way, m, about: true });
    if (route.time) this.route = route;
    return route.time;
  }

  /**
   * How the cue lies for a body to hold it: over cushion, timber and balls with
   * its whole length, and with room for the fingers wherever the back hand goes
   * during the stroke. A real cue is hardly ever level either.
   * @param {number[]} holds  where along the cue the hand may be, best first
   * @returns {object} the strike, with `elev` as drawn and `hold`
   */
  _lie(strike, ball, angle, balls, m, holds, more = 0) {
    const L = line(strike);
    const [ca, sa] = [Math.cos(angle), Math.sin(angle)];
    const ox = ball.x + ca * L.tip[0] - sa * L.tip[1];
    const oy = ball.y + sa * L.tip[0] + ca * L.tip[1];
    const least = Math.max(L.se / L.ce, slopeFor(ox, oy, L.z0, angle, balls, CUE.length + 0.015 + more));
    let best = null;
    for (const h of holds) {
      let slope = least;
      for (let s = h - 0.2; s <= h + 0.33; s += 0.03) slope = Math.max(slope, (clearAt(ox - ca * s, oy - sa * s, sa, ca, 0.0505, 0.045, balls) - L.z0) / s);
      const cost = (slope - least) * 3 + Math.abs(h - holds[0]) * 0.9;
      if (!best || cost < best.cost) best = { cost, slope, hold: h };
    }
    return { ...strike, elev: Math.atan(best.slope), hold: best.hold };
  }

  /** Work the shot out for one hand: 1 right, -1 left. */
  _try({ ball, angle, strike, balls, place }, m) {
    const [ca, sa] = [Math.cos(angle), Math.sin(angle)];
    /** Everything in the frame of this shot, for a cue lying as `s` says. */
    const world = (s) => {
      const L = line(s);
      const ox = ball.x + ca * L.tip[0] - sa * L.tip[1];
      const oy = ball.y + sa * L.tip[0] + ca * L.tip[1];
      const X = (x, y) => ox + ca * x - sa * y * m;
      const Y = (x, y) => oy + sa * x + ca * y * m;
      const inside = (x, y) => Math.min(EDGE.x - Math.abs(X(x, y)), EDGE.y - Math.abs(Y(x, y)));
      const local = (px, py) => [ca * (px - ox) + sa * (py - oy), (ca * (py - oy) - sa * (px - ox)) * m, 0];
      const sides = (x, y) => {
        const [px, py] = [X(x, y), Y(x, y)];
        const [cx, cy] = [clamp(px, -EDGE.x, EDGE.x), clamp(py, -EDGE.y, EDGE.y)];
        const o = 0.17;
        return [[cx, EDGE.y + o], [cx, -EDGE.y - o], [EDGE.x + o, cy], [-EDGE.x - o, cy]]
          .map((p) => local(...p))
          .sort((p, q) => Math.hypot(p[0] - x, p[1] - y) - Math.hypot(q[0] - x, q[1] - y));
      };
      const top = (x, y) => solidAt(X(x, y), Y(x, y), balls);
      const pen = (p, r) => {
        const side = inside(p[0], p[1]) + r;
        if (side <= 0) return 0;
        if (p[2] < -0.2) {
          let d = 0;
          const [wx, wy] = [X(p[0], p[1]), Y(p[0], p[1])];
          for (const [lx, ly] of LEGS) d = Math.max(d, LEG_R + r - Math.hypot(wx - lx, wy - ly));
          return d;
        }
        const t = top(p[0], p[1]);
        return Math.max(0, Math.min(side, (t < -1 ? railTop + 0.002 : t) + r - p[2], p[2] + r + 0.2));
      };
      // Where an ankle may not be: under the edge, or against a leg of the table.
      const tread = (x, y, toe = false) => {
        let d = toe ? -1 : inside(x, y) + 0.075;
        const [wx, wy] = [X(x, y), Y(x, y)];
        for (const [lx, ly] of LEGS) d = Math.max(d, LEG_R + (toe ? 0.05 : 0.15) - Math.hypot(wx - lx, wy - ly));
        return d;
      };
      return { L, ox, oy, X, Y, inside, sides, local, top, pen, tread, form: this.form };
    };
    let lie = this._lie(strike, ball, angle, balls, m, [1.18, 1.12, 1.24, 1.06, 1, 1.3]);
    const spotFor = (s) => {
      const { L, ox, oy } = world(s);
      return place((d) => ({ x: ox - ca * L.ce * d, y: oy - sa * L.ce * d, z: L.z0 + L.se * d }), ca, sa, balls, m);
    };
    let spot = spotFor(lie);
    // The cue comes up to the hand, within reason.
    const want = POSES[0].height + 0.0005 + spot.floor;
    const { L: L0 } = world(lie);
    const rise1 = Math.atan2(want - L0.z0, spot.d);
    if (rise1 > lie.elev && rise1 < Math.max(lie.elev, strike.elev) + 0.09) {
      lie = { ...lie, elev: rise1 };
      spot = spotFor(lie);
    }
    let w = world(lie);
    let st = this._stance(lie, spot.d, spot.floor, w, lie.hold);
    if (st.down.strain > 1) {
      for (let set = 0; set < SETS.length && (!set || st.down.strain > 1.05); set++) {
        const at = 1.36 + SETS[set].more * 0.95;
        const lay = this._lie(strike, ball, angle, balls, m, [at, at - 0.08, at + 0.06, at - 0.16], SETS[set].more);
        // High enough for the cue to lie in the head of a rest that stands on
        // the cloth.
        const l0 = line(lay);
        lay.elev = Math.max(lay.elev, Math.atan2(RESTS.cross.cue - 0.003 - l0.z0, 0.32));
        const v = world(lay);
        const others = balls.filter((b, i) => i && b.onTable).map((b) => v.local(b.x, b.y));
        const r = this._rested(lay, v, others, set);
        // No room for the rest itself: then not with a rest.
        if (r.cramped) r.down.strain += 0.5;
        if (r.down.strain < st.down.strain - (set ? 0.05 : 0)) (st = r), (w = v);
      }
    }
    const { L, ox, oy, X, Y } = w;
    st.free = Math.min(ahead(ox, oy, L.z0, angle, L.se / L.ce, balls), st.clear ?? 0.2);
    return { st, m, ox, oy, X, Y, strain: st.down.strain };
  }

  /* --------------------------------------------------------------- hands */

  /** The front hand on its way between the table and the player's side. */
  _bridge(st, k, side = null) {
    const { L, d, floor } = st;
    const pose = bridgeFor(L.at(d)[2] - floor);
    const g = L.at(d);
    const under = Math.max(0, pose.height - (g[2] - floor));
    const down = [g[0], under * 0.9, g[2] + under];
    const q = new THREE.Quaternion();
    let at = down;
    if (k < 1) {
      q.setFromEuler(new THREE.Euler(0, Math.PI / 2 - 0.25, Math.PI / 2 - 0.2, "ZYX"));
      const hang = sub(side, through(join(frame(q, [0, 0, 0]), pose.frame), WRIST).toArray());
      q.slerp(new THREE.Quaternion(), smooth(clamp(k * 1.25, 0, 1)));
      // Over the edge first, high enough, then down on to the table.
      const there = smooth(clamp(k / 0.84, 0, 1));
      at = lerp(hang, down, there);
      at[2] = mix(hang[2], down[2] + 0.075, there) + 0.05 * Math.sin(Math.PI * there);
      if (st.inside) at[2] = Math.max(at[2], mix(-0.7, railTop + 0.1, smooth(clamp((st.inside(at[0], at[1]) + 0.27) / 0.13, 0, 1))));
      at[2] = mix(at[2], down[2], smooth(clamp((k - 0.76) / 0.24, 0, 1)));
    }
    const root = join(frame(q, at), pose.frame);
    st.wrist = through(root, WRIST).toArray();
    return { root, bend: pose.bend, wrist: st.wrist };
  }

  /** A fist round a stick. `ax` points along it to the tip, `n` to the elbow. */
  /**
   * An open hand: where its wrist is, which way the fingers point, and which
   * way the palm faces.
   * @param {number} side  1 the left hand, -1 the right
   */
  _palm(side, wrist, fingers, palm) {
    const x = unit(fingers);
    const d = palm[0] * x[0] + palm[1] * x[1] + palm[2] * x[2];
    const z = unit(add(palm, x, -d)).map((v) => -v);
    const y = [z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]];
    const own = side > 0 ? FLAT : FLAT.map((v, i) => (i > 3 && i < 8 ? -v : v));
    const root = join([x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0], own);
    const w = through(root, WRIST).toArray();
    [3, 7, 11].forEach((i, k) => (root[i] += wrist[k] - w[k]));
    return root;
  }
  _fist(at, ax, n, cock, right) {
    const e = unit(ax);
    n = unit(add(n, e, -(n[0] * e[0] + n[1] * e[1] + n[2] * e[2])));
    const [X, Z] = [V(right ? e : e.map((v) => -v)), V(n)];
    const by = new THREE.Vector3().crossVectors(Z, X);
    const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(X, by, Z)).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), right ? cock : -cock));
    const root = join(frame(q, at), right ? GRIP_FRAME : LEFT_FIST);
    return { root, wrist: through(root, WRIST).toArray() };
  }

  /**
   * Where the hands and the cue are, `k` of the way down on the shot.
   * @param {object} up     how they stand or walk meanwhile
   * @param {number} chalk  0..1, both hands at the tip
   * @returns what bones() needs; the hands' own places are kept in this.hold
   */
  _reach(st, pull, k, up = st.up, chalk = 0, pose = null) {
    const { L } = st;
    const e = smooth(clamp(k, 0, 1));
    const { way, going = 0, swing = 0 } = up;
    const [c, s] = [Math.cos(way), Math.sin(way)];
    const turned = ([x, y, z]) => [c * x - s * y, s * x + c * y, z];
    const beside = (x, y, z) => add(up.hips, turned([x, y, z]));
    /* the cue: along the shot; upright, its butt on the floor; or carried,
       clear of the floor, going forward and back with the arm */
    const dirDown = [L.ce, 0, -L.se];
    const lean = mix(mix(-0.05, 0.02, chalk), 0.46 - 0.05 * swing, going);
    const dirUp = unit(turned([lean, mix(mix(0.03, 0.03, chalk), -0.1, going), 1]));
    // Sticks are turned level first, beside the body, and then brought forward:
    // the other way round their ends would sweep through table and legs.
    const level = smooth(clamp(k / 0.68, 0, 1));
    const onto = smooth(clamp((k - 0.16) / 0.84, 0, 1));
    // On the way it swings out as `_ease` has found best.
    const arc = Math.sin(Math.PI * clamp(k / 0.96, 0, 1));
    const [yawR, outR] = st.arcR ?? [0, 0];
    const dir = unit(yawed(unit(lerp(dirUp, dirDown, level)), yawR * arc));
    const sit = smooth(up.sit ?? 0);
    const holdUp = mix(mix(mix(0.33, 0.47, chalk), 0.72, going), 0.66, sit);
    // The butt stands beside the right foot, never on it.
    const foot = up.feet[1];
    // Nor under the table, if they stand close to it.
    const [onward, aside] = (st.up ? (st.butt ??= this._room(st, st.up.feet[1], st.up.way, [0.3, -0.21])) : [0.3, -0.21]);
    const butt = add([foot[0], foot[1], GROUND], turned([mix(onward, onward + 0.06, chalk), mix(aside, 0.06, chalk), 0]));
    const stand = lerp(add(butt, dirUp, CUE.length + 0.016 - holdUp), add(up.hips, turned([0.17 + 0.05 * swing, -0.27, 0.09 + 0.01 * swing])), going);
    // The follow-through ends before the tip meets anything.
    pull = Math.max(pull, -(st.free ?? 9));
    const g = L.at(st.hold + pull);
    const grip = lerp(stand, g, onto);
    // On the way down it passes outside the leg and the face.
    const wide = Math.sin(Math.PI * Math.pow(e, 0.8));
    grip[1] -= 0.17 * wide + outR * arc;
    grip[2] += 0.07 * wide;
    const hold = mix(holdUp, st.hold, level);
    if (level < 0.9) for (const [i, v] of this._off(st, add(grip, dir, hold), dir, CUE.length + 0.015).entries()) grip[i] += v;
    // Past the body on the way, never through it.
    // Less and less than that toward the end, where the stance has seen to it.
    const loose = pose && k > 0 && k < 1;
    const ending = smooth(clamp((k - 0.45) / 0.55, 0, 1));
    const long = CUE.length + 0.015 + (st.more ?? 0);
    if (loose) {
      const last = (st.pushR ??= sideways(st.down, this.form, add(L.at(st.hold), dirDown, st.hold), dirDown, 0.2, long, 0.015, -1));
      for (const [i, v] of sideways(pose, this.form, add(grip, dir, hold), dir, 0.2, long, mix(0.08, 0.015, ending), -1).entries()) grip[i] += v - last[i] * ending;
    }
    if (e > 0 && e < 1) grip[2] += this._over(st, add(grip, dir, hold), dir, CUE.length + 0.015 + (st.more ?? 0), 0.0145);
    this.cue = { tip: add(grip, dir, hold), dir, grip };

    /* the striking hand: forearm and hand hang from the elbow like two links */
    // Toward where the elbow hangs, so that the cuff leaves the cue.
    const nUp = unit(lerp(sub(add(up.hips, turned([-0.1, -0.24, 0.16])), stand), turned([-1, -0.12, -0.1]), going));
    let nDown = st.pole ?? [L.se * Math.cos(LEAN), -Math.sin(LEAN), L.ce * Math.cos(LEAN)];
    let cock = 0;
    let elbow = st.elbow ?? null;
    if (!st.pole) {
      const link = Math.hypot(GRIP_WRIST.x, GRIP_WRIST.z);
      const rest = Math.atan2(GRIP_WRIST.x, GRIP_WRIST.z);
      const far = 0.267 + link - 0.003;
      // The elbow is a hinge until the arm is nearly straight. After that, on a
      // full follow-through, it goes forward and drops, as a real one does.
      const on = Math.max(0, -pull - 0.02) * 0.4;
      const hx = pull - 0.05 + on;
      const high = Math.min(ELBOW, Math.sqrt(Math.max(0.02, far * far - hx * hx)));
      if (elbow) elbow = add(elbow, [on, Math.sin(LEAN) * (ELBOW - high), -Math.cos(LEAN) * (ELBOW - high)]);
      const D = Math.hypot(hx, high);
      cock = clamp(Math.atan2(hx, high) - Math.acos(clamp((D * D + link * link - 0.267 * 0.267) / (2 * D * link), -1, 1)) - rest, -0.75, 0.75);
    }
    const right = this._fist(grip, dir, lerp(nUp, nDown, e), mix(-0.1, cock, e), true);
    /* the other: on the table, or by the player's side */
    const hang = beside(0.03 + 0.17 * swing * going, 0.25 - 0.02 * going, -0.06 + 0.035 * Math.abs(swing) * going);
    if (sit) hang.splice(0, 3, ...lerp(hang, beside(0.21, 0.155, 0.135), sit));
    let left;
    if (st.kind === "rest") {
      // The rest comes up with the hand that holds it.
      // Carried at a slope beside the leg, then laid on the table ahead.
      const near = st.up ? (st.carry ??= this._room(st, st.up.hips, st.up.way, [0.2, 0.3])) : [0.2, 0.3];
      const laid = st.shaft.map((v) => -v);
      const [yawL, outL] = st.arcL ?? [0, 0];
      const to = unit(yawed(unit(lerp(unit(turned([mix(0, 0.4, going), mix(0, 0.1, going), 1])), laid, level)), yawL * arc));
      const at = lerp(add(up.hips, turned([mix(near[0], 0.13, going) + 0.05 * swing * going, mix(near[1], 0.28, going), 0.05])), st.hand, onto);
      at[1] += 0.16 * Math.sin(Math.PI * onto) * (1 - 0.5 * onto) + outL * arc;
      at[2] += 0.2 * Math.sin(Math.PI * onto) * (1 - onto);
      const far = mix(0.8, st.along, level);
      if (level < 0.9) for (const [i, v] of this._off(st, add(at, to, far), to, st.length).entries()) at[i] += v;
      if (loose) {
        const last = (st.pushL ??= sideways(st.down, this.form, add(st.hand, laid, st.along), laid, 0.05, st.length, 0.012, 1));
        for (const [i, v] of sideways(pose, this.form, add(at, to, far), to, 0.05, st.length, mix(0.075, 0.012, ending), 1).entries()) at[i] += v - last[i] * ending;
      }
      if (e > 0 && e < 1) at[2] += this._over(st, add(at, to, far), to, st.length, 0.0135);
      const n = lerp(unit(lerp(sub(add(up.hips, turned([-0.1, 0.24, 0.16])), at), turned([-1, 0.1, -0.15]), going)), [-0.2, 0.1, 1], e);
      left = this._fist(at, to, n, -0.85 * e, false);
      this.rest = { at, to, s: far };
      left.bend = GRIP.bend;
    } else left = this._bridge(st, e, hang);
    if (sit) {
      // Palm down on the thigh.
      const lap = this._palm(1, hang, turned([1, -0.32, -0.12]), turned([0.05, 0.1, -1]));
      left = { root: between12(left.root, lap, sit), bend: left.bend };
      left.wrist = through(left.root, WRIST).toArray();
    }
    if (chalk > 0) {
      // The other hand comes up to the tip and turns the chalk on it.
      const twist = 0.4 * Math.sin((this.clock ?? 0) * 8.5) * ramp01((chalk - 0.75) * 4);
      const n = turned([Math.cos(1.9 + twist) * 0.6, Math.sin(1.9 + twist) * 0.6, -0.8]);
      const there = this._fist(add(this.cue.tip, dir, 0.004), dir, n, 0.2, false);
      const q = smooth(chalk);
      left = { root: between12(left.root, there.root, q), bend: left.bend.map((v, i) => mix(v, GRIP.bend[i] * 0.8, q)), wrist: null };
      left.wrist = through(left.root, WRIST).toArray();
      this.busyHand = q;
    } else this.busyHand = 0;
    this.hold = { left, right, loose: 1 - e, cock };
    return {
      wristL: left.wrist,
      wristR: right.wrist,
      elbowR: elbow,
      sure: smooth(clamp((k - 0.75) * 4, 0, 1)),
      pen: st.pen,
      // The arm that holds a rest stays clear of its stick, beyond the hand.
      penL: this._beside(st, left.wrist),
      // The striking arm hangs outside the cue on the way down.
      penR: this._outside(st, hold, 1 - e),
      poleL: lerp(turned(lerp(lerp([-0.95, 0.3, -0.1], [-0.2, 0.7, -0.8], chalk), [-0.6, 0.75, -0.25], sit)), [0.05, 0.75, -0.6], e),
      poleR: lerp(turned(lerp([-0.55, mix(-0.22, -0.4, chalk), -0.8], [-0.35, -0.55, -0.75], sit)), st.pole ?? [-0.35, -0.25, 1], e),
    };
  }

  /**
   * Room for an upright stick beside somebody who stands close to the table: as
   * near to `want` (ahead of `from`, and to the left) as keeps it outside.
   */
  _room(st, from, way, want) {
    if (!st.inside) return want;
    const [c, s] = [Math.cos(way), Math.sin(way)];
    let best = want;
    let least = Infinity;
    for (let a = 0.3; a > -0.36; a -= 0.04)
      for (let k = 0; k < 5; k++) {
        const b = want[1] + Math.sign(want[1]) * k * 0.05;
        const deep = st.inside(from[0] + c * a - s * b, from[1] + s * a + c * b) + 0.05;
        // Not through their own arm and shoulder either.
        const arm = a < 0.17 && a > -0.2 && Math.abs(b) < 0.39 ? 0.6 : 0;
        const cost = Math.max(0, deep) * 20 + Math.abs(a - want[0]) + k * 0.06 + arm;
        if (cost < least) (least = cost), (best = [a, b]);
      }
    return best;
  }

  /**
   * The way down to a shot, chosen before anybody moves: of a few arcs for the
   * cue, and for the rest, the one on which neither goes through a sleeve, the
   * trunk or a leg.
   */
  _ease(st) {
    const { form } = this;
    const m = (this.spare ??= new Float32Array(COUNT * 12));
    const times = [0.1, 0.18, 0.25, 0.3, 0.35, 0.4, 0.45, 0.5, 0.58, 0.68, 0.78, 0.86, 0.94];
    const cost = (rest) => {
      let sum = 0;
      for (const k of times) {
        const pose = blend(st.up, st.down, smooth(k));
        const arms = this._reach(st, 0.05, k, st.up, 0, pose);
        const seen = bones(pose, arms, m);
        const { tip, dir } = this.cue;
        if (!rest) {
          const hold = len(sub(this.cue.tip, this.cue.grip));
          sum += tangle(pose, form, seen, arms, { tip, way: dir, from: 0, to: CUE.length + 0.012 + (st.more ?? 0), r: 0.012, hold, side: "R" });
        } else {
          const { at, to, s } = this.rest;
          sum += tangle(pose, form, seen, arms, { tip: add(at, to, s), way: to, from: 0, to: st.length, r: 0.013, hold: s, side: "L" });
        }
      }
      return sum;
    };
    for (const [name, rest] of st.kind === "rest" ? [["arcR", false], ["arcL", true]] : [["arcR", false]]) {
      let best = ARCS[0];
      let least = Infinity;
      for (const a of ARCS) {
        st[name] = a;
        const c = cost(rest) + 0.01 * (Math.abs(a[0]) + Math.abs(a[1]) * 3);
        if (c < least) (least = c), (best = a);
        if (least < 0.004) break;
      }
      st[name] = best;
      (st.eased ??= {})[name] = least;
    }
  }

  /** How far a stick carried past the table has to be held away from it. */
  _off(st, tip, dir, length) {
    const o = [0, 0, 0];
    if (!st.inside) return o;
    for (let it = 0; it < 4; it++) {
      let deep = 0.004;
      let where = null;
      for (let s = 0; s <= length; s += 0.06) {
        const p = add(add(tip, dir, -s), o);
        if (p[2] > railTop + 0.03) continue;
        const d = st.inside(p[0], p[1]) + 0.03;
        if (d > deep) (deep = d), (where = p);
      }
      if (!where || deep > 0.4) break;
      const e = 1e-3;
      const gx = (st.inside(where[0] + e, where[1]) - st.inside(where[0] - e, where[1])) / (2 * e);
      const gy = (st.inside(where[0], where[1] + e) - st.inside(where[0], where[1] - e)) / (2 * e);
      o[0] -= gx * deep;
      o[1] -= gy * deep;
    }
    return o;
  }

  /** How far a stick has to be lifted to clear the table: its front end, which
   *  way that points, how long and how thick it is. */
  _over(st, tip, dir, length, r) {
    if (!st.top) return 0;
    let up = 0;
    for (let s = 0; s <= length; s += 0.05) {
      const p = add(tip, dir, -s);
      const t = st.top(p[0], p[1]);
      // Below the timber it is beside the table, or under it: that is no lift.
      if (t > -1 && p[2] > -0.45) up = Math.max(up, t + r + 0.004 - p[2]);
    }
    return Math.min(up, 0.3);
  }

  /** For the back arm: the table, and the cue in front of its hand. */
  _outside(st, hold, much) {
    if (!st.pen) return null;
    const { tip, dir } = this.cue;
    return (p, r) => {
      const q = sub(p, tip);
      const t = clamp(-(q[0] * dir[0] + q[1] * dir[1] + q[2] * dir[2]), 0, CUE.length);
      return st.pen(p, r) + Math.max(0, r + 0.012 - len(add(q, dir, t))) * smooth(clamp((Math.abs(hold - t) - 0.07) / 0.08, 0, 1)) * much;
    };
  }

  /** From a point to the middle of the cue. */
  _toCue(p) {
    const { tip, dir } = this.cue;
    const q = sub(p, tip);
    return len(add(q, dir, clamp(-(q[0] * dir[0] + q[1] * dir[1] + q[2] * dir[2]), 0, CUE.length)));
  }
  /** For the front arm: as deep as it is in the table, in the stick that its
   *  hand holds, or in the cue beyond the bridge. */
  _beside(st, wrist) {
    if (!st.pen) return null;
    const rest = st.kind === "rest";
    const [from, to] = rest ? [this.rest.at, this.rest.to] : [this.cue.tip, this.cue.dir];
    const start = rest ? 0 : -(wrist[0] - from[0]) * to[0] - (wrist[1] - from[1]) * to[1] - (wrist[2] - from[2]) * to[2];
    const long = rest ? st.length - this.rest.s : CUE.length;
    return (p, r) => {
      const q = sub(p, from);
      const t = clamp(-(q[0] * to[0] + q[1] * to[1] + q[2] * to[2]), rest ? -this.rest.s : 0, long);
      const off = rest ? Math.abs(t) : t - start;
      const near = Math.max(0, r + 0.012 - len(add(q, to, t))) * smooth(clamp((off - 0.05) / 0.08, 0, 1));
      return st.pen(p, r) + near + (rest ? Math.max(0, r + 0.014 - this._toCue(p)) : 0);
    };
  }

  /* ---------------------------------------------------------- every frame */

  /**
   * @param {object|null} w  null when nobody is there, or
   *   walk   seconds into this.route, or null once they have arrived
   *   down   0 on their feet, 1 down on the shot
   *   pull   tip to ball, metres
   *   chalk  0..1, chalking the cue
   *   show   0 not there, 1 there: fades between
   *   watch  a place on the table to look at when standing
   *   far    seen from across the hall
   * @returns {boolean} true if anything moved
   */
  update(dt, w) {
    const on = !!w && w.show > 0 && !!this.st && this.can;
    const was = this.group.visible;
    this.group.visible = on;
    if (!on) {
      this._uncast();
      return was;
    }
    const { st } = this;
    this.clock = (this.clock ?? Math.random() * 60) + dt; // nobody in step with anybody
    const walking = w.walk != null && this.route && w.walk < this.route.time;
    const base = walking ? this.route.pose(w.walk) : st.up;
    const chalk = w.chalk ?? 0;
    // Nobody stands like a post: while on their feet they breathe and shift.
    let busy = this.dirty || !was || walking || w.down < 0.95 || chalk > 0;
    this.dirty = false;
    if (this.k !== w.down || this.pull !== w.pull || this.show.value !== w.show || (w.sit ?? 0) !== this.sat) busy = true;
    this.sat = w.sit ?? 0;
    /* the head turns after the ball, not at once */
    const face = walking ? base.way : base.way * 0.8;
    const m = this.mirror;
    const here = [this.place.X(...base.hips), this.place.Y(...base.hips)];
    let yaw = 0;
    let nod = 0;
    if (w.watch) {
      const a = (Math.atan2(w.watch.y - here[1], w.watch.x - here[0]) - this.way) * m - face;
      const d = Math.hypot(w.watch.y - here[1], w.watch.x - here[0]);
      yaw = clamp(Math.atan2(Math.sin(a), Math.cos(a)), -0.95, 0.95) * (1 - 0.6 * chalk);
      nod = clamp(Math.atan2(0.75, d) - 0.3, -0.1, 0.45);
    }
    // Now and then the eyes wander off for a moment.
    this.idle = (this.idle ?? 4 + Math.random() * 5) - dt;
    if (this.idle < -1.6) this.idle = 5 + Math.random() * 8;
    else if (this.idle < 0 && w.watch && !walking && w.down < 0.05) {
      this.aside_ ??= [(Math.random() < 0.5 ? -1 : 1) * (0.25 + 0.35 * Math.random()), -0.1 + 0.2 * Math.random()];
      yaw = clamp(yaw + this.aside_[0], -0.95, 0.95);
      nod += this.aside_[1];
    } else this.aside_ = null;
    const now = (this.look ??= [0, 0.1]);
    const f = 1 - Math.exp(-dt * 3.2);
    now[0] += (yaw - now[0]) * f;
    now[1] += (nod - now[1]) * f;
    this.glance.value += (clamp((yaw - now[0]) * 0.8, -0.34, 0.34) - this.glance.value) * (1 - Math.exp(-dt * 14));
    const felt = this._feeling(dt);
    if (felt[0] || felt[1]) busy = true;
    this._blink(dt);
    if (!busy && this.blink.value === this.shut) return false;
    this.shut = this.blink.value;
    this.k = w.down;
    this.pull = w.pull;
    this.show.value = w.show;
    this.hair.far(!!w.far);
    const e = smooth(clamp(w.down, 0, 1));
    const t = this.clock;
    const still = 1 - (base.going ?? 0);
    const up = {
      ...base,
      hips: add(base.hips, [0, (0.007 * Math.sin(t * 0.7) + 0.012 * Math.sin(t * 0.23) ** 3) * still, 0]),
      back: [base.back[0] + now[0] * 0.25, base.back[1] + 0.008 * Math.sin(t * 1.6) * still, base.back[2] - 0.012 * Math.sin(t * 0.7) * still],
      look: [face + now[0] + felt[0], 1.45 - now[1] - felt[1], 0],
    };
    const sit = w.sit ?? 0;
    up.sit = sit;
    const pose = sit ? seated(up, sit, w.rising) : blend(up, st.down, e);
    if (sit) up.hips = pose.hips;
    this.low.value = e;
    this.gaze.value = mix(-0.02, 0.07, e);
    this.seen = bones(pose, this._reach(st, w.pull, w.down, up, chalk, pose), this.bones);
    this._bones();
    // Where they are, in the world, for whoever plans the next walk.
    const { X, Y } = this.place;
    if (!sit) this.now = { x: here[0], y: here[1], way: this.way + base.way * m, m, feet: pose.feet.map((p) => [X(p[0], p[1]), Y(p[0], p[1]), p[2]]), toes: pose.toes.map((a) => this.way + a * m) };

    const { left, right, loose, cock } = this.hold;
    for (let j = 0; j < ANGLES; j++) this.curl[j] = st.kind === "rest" ? left.bend[j] : mix(left.bend[j], mix(HANG[j], EASY[j], sit), loose * (1 - this.busyHand));
    this.bridge.pose(this.curl, join(this.world, left.root));
    const open = clamp(Math.abs(cock) * 0.7, 0, 0.4) * (1 - loose);
    for (let j = 0; j < ANGLES; j++) this.curl[j] = GRIP.bend[j] * (j < 5 ? 1 : 1 - open * (j < 9 ? 0.35 : 1));
    this.grip.pose(this.curl, join(this.world, right.root));
    for (const h of this.hands) {
      h.mesh.visible = w.show > 0.5;
      h.floor.value = -2;
    }
    this.bridge.floor.value = st.floor - 0.03 * loose - loose;
    if (st.kind === "rest") {
      const { at, to, s } = this.rest;
      const o = this.out(at);
      const way = this.out(add(at, to)).sub(o).normalize();
      this.stick.lay(st.rest, o.addScaledVector(way, s), way, st.length);
    }
    this.longer.visible = !!st.more;
    if (st.more) {
      const { tip, dir } = this.cue;
      this.longer.position.copy(this.out(add(tip, dir, -(CUE.length + 0.014 + st.more / 2))));
      this.longer.scale.set(st.more, 1, 1);
      this.longer.quaternion.setFromUnitVectors(new THREE.Vector3(1, 0, 0), this.out(add(tip, dir)).sub(this.out(tip)).normalize());
    }
    this.cube.visible = this.busyHand > 0.5;
    if (this.cube.visible) {
      const { tip, dir } = this.cue;
      this.cube.position.copy(this.out(add(tip, dir, 0.007)));
      this.cube.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), this.out(add(tip, dir)).sub(this.out(tip)).normalize());
    }
    this._shadows(pose, left, right);
    return true;
  }

  /**
   * A small thing somebody does with their head: "nod" (well played), "shake"
   * (that should have gone in), "sink" (a foul, or the frame has gone).
   */
  feel(kind, late = 0) {
    this.act = { kind, t: -late };
  }
  /** How far that has the head turned and bowed just now. */
  _feeling(dt) {
    const a = this.act;
    if (!a) return [0, 0];
    a.t += dt;
    const long = { nod: 1.15, shake: 1.7, sink: 2.4 }[a.kind];
    if (a.t >= long) this.act = null;
    if (a.t <= 0 || a.t >= long) return [0, 0];
    const k = a.t / long;
    const swell = Math.sin(Math.PI * k) ** 0.7;
    if (a.kind === "nod") return [0, 0.15 * swell * Math.sin(2 * Math.PI * k * 1.5) ** 2];
    if (a.kind === "shake") return [0.17 * swell * Math.sin(2 * Math.PI * k * 2.4), 0.13 * swell];
    return [0.03 * swell, 0.34 * swell];
  }

  /** Eyes close for an eighth of a second, every few seconds. */
  _blink(dt) {
    this.nextBlink = (this.nextBlink ?? 2) - dt;
    if (this.nextBlink < -0.13) this.nextBlink = 1.8 + Math.random() * 4.5;
    this.blink.value = this.nextBlink < 0 ? 1 : 0;
  }

  /** What the body keeps of the light from the cloth and the carpet. */
  _shadows(pose, left, right) {
    const { seen } = this;
    const p = (v) => this.out(v);
    this._feet(pose);
    if (this.aside) return this._uncast(); // only whoever plays shades the cloth
    this.casts = true;
    const [wl, el, sl] = [left.wrist, seen.elbowL, seen.shoulderL].map(p);
    const [wr, er, sr] = [right.wrist, seen.elbowR, seen.shoulderR].map(p);
    const palm = p([left.root[3], left.root[7], left.root[11]]);
    setRod(1, palm, 0.03, wl, 0.03);
    setRod(2, wl, 0.036, el, 0.05);
    setRod(3, el, 0.05, sl, 0.065);
    setRod(4, p(seen.head).add(new THREE.Vector3(0, 0, 0.06)), 0.085, p(seen.neck), 0.08);
    setRod(5, p(lerp(seen.shoulderL, seen.shoulderR, 0.5)), 0.15, p(pose.hips), 0.15);
    setRod(6, wr, 0.036, er, 0.05);
    // The rest is nearer the cloth than the upper arm: it gets that shadow.
    if (this.st.kind === "rest") {
      const { at, to, s } = this.rest;
      setRod(7, p(add(at, to, s)), 0.009, p(add(at, to, s - this.st.length)), 0.0135);
    } else setRod(7, er, 0.05, sr, 0.065);
  }
  _bones() {
    for (let i = 0; i < COUNT * 3; i++) this.uBone.value[i].fromArray(this.bones, i * 4);
  }
  /** Two hands that hold nothing. @param {object} left { root, bend } */
  _hands(left, right) {
    this.bridge.pose(left.bend, join(this.world, left.root));
    this.grip.pose(right.bend, join(this.world, right.root));
    for (const h of this.hands) {
      h.mesh.visible = this.show.value > 0.5;
      h.floor.value = -2;
    }
  }
  _uncast() {
    if (this.casts) for (let i = 1; i < 8; i++) setRod(i, null);
    this.casts = false;
  }
  /** The patches on the carpet. */
  _feet(pose) {
    const p = (v) => this.out(v);
    const at = [pose.feet[0], pose.feet[1], lerp(pose.hips, this.seen.chest, 0.4)];
    at.forEach((q, i) => {
      const w = p(q);
      if (i < 2) {
        const a = this.way + pose.toes[i] * this.mirror;
        w.x += Math.cos(a) * 0.06;
        w.y += Math.sin(a) * 0.06;
      }
      this.patches[i].position.set(w.x, w.y, GROUND + 0.004 + i * 0.001);
    });
  }

  /** A point of the shot's frame, in the world. */
  out(p) {
    const w = this.world;
    return new THREE.Vector3(w[0] * p[0] + w[1] * p[1] + w[3], w[4] * p[0] + w[5] * p[1] + w[7], p[2] + w[11]);
  }

  /**
   * Where a camera sees them best: in front, on the side of the cue arm. It
   * tilts down with them.
   */
  framing(portrait, t) {
    const rest = this.st.kind === "rest";
    const up = 1 - smooth(clamp(this.k, 0, 1));
    const far = (portrait ? 1.25 : 1) * (1.06 - 0.06 * Math.min(1, t / 4)) * (1 + 0.18 * up);
    const at = rest ? [0.24 - this.st.hold, 0.05, 0.1] : [-0.62, 0, 0.07];
    const from = rest ? [1.45, -1.55, 0.4] : [1.35, -1.45, 0.42];
    // The player may be leaning in from the side.
    const mid = lerp(this.st.up.hips, [-1.5, 0.1, 0.1], 0.35);
    const aim = lerp(at, [lerp(at, mid, 0.55)[0], lerp(at, mid, 0.55)[1], 0.36], up);
    return { eye: this.out(add(at, from, far)), at: this.out(aim) };
  }
}
