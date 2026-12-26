/**
 * people.js: gives the bones a body. One mesh per person, put together from the
 * pieces a role needs and drawn in one call, coloured by a palette. The shader
 * is three.js's own physically based one, with folds, badges, faces and shade
 * added.
 */
import * as THREE from "../../vendor/three.min.js";
import data from "./people-data.js";
import { BONES, newBones, solve } from "./rig.js";

export const PART = { skin: 0, shirt: 1, trouser: 2, shoe: 3, sole: 4, hair: 5, eye: 6, trim: 7, pad: 8, glove: 9, shell: 10, metal: 11, cap: 12, strap: 13, hat: 14, mitt: 15 };
const unpack = (b64, Type) => new Type(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)).buffer);

/** Which pieces each role wears. */
const WEAR = {
  batter: ["body", "pads", "gloves", "helmet"],
  keeper: ["body", "pads", "mitts", "hair", "cap"],
  keeperHelmet: ["body", "pads", "mitts", "helmet"],
  bowler: ["body", "hands", "hair"],
  fielderCap: ["body", "hands", "hair", "cap"],
  fielderHat: ["body", "hands", "hair", "hat"],
  umpire: ["body", "hands", "hair", "hat"],
};
const built = new Map();

/** One geometry for a role, at full detail or light. */
function geometryFor(role, lite) {
  const key = role + (lite ? "-" : "+");
  if (built.has(key)) return built.get(key);
  const list = WEAR[role].map((n) => data.pieces[n + (lite ? "_lo" : "")]);
  const count = list.reduce((s, p) => s + p.count, 0);
  const pos = new Float32Array(count * 3);
  const nor = new Int8Array(count * 4);
  const joint = new Uint8Array(count * 4);
  const weight = new Uint8Array(count * 4);
  const paint = new Uint8Array(count * 4);
  const index = [];
  let o = 0;
  for (const p of list) {
    const q = unpack(p.p, Int16Array);
    const n = unpack(p.n, Int8Array);
    const c = unpack(p.paint, Uint8Array);
    for (let i = 0; i < q.length; i++) pos[o * 3 + i] = q[i] * data.unit;
    for (let i = 0; i < p.count; i++) for (let k = 0; k < 3; k++) nor[(o + i) * 4 + k] = n[i * 3 + k];
    joint.set(unpack(p.joints, Uint8Array), o * 4);
    weight.set(unpack(p.weights, Uint8Array), o * 4);
    for (let i = 0; i < p.count; i++) paint.set([c[i * 3], c[i * 3 + 1], c[i * 3 + 2], 0], (o + i) * 4);
    for (const i of unpack(p.index, Uint16Array)) index.push(i + o);
    o += p.count;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.BufferAttribute(nor, 4, true));
  g.setAttribute("skinIndex", new THREE.BufferAttribute(joint, 4));
  g.setAttribute("skinWeight", new THREE.BufferAttribute(weight, 4, true));
  g.setAttribute("paint", new THREE.BufferAttribute(paint, 4));
  g.setIndex(index);
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 1, 0), 2.2);
  built.set(key, g);
  return g;
}

/* -------------------------------------------------------- cloth in relief */

let foldMap = null;
/** Creases for cloth: slopes in red and green, a soft shade in blue. Tiles. */
function folds() {
  if (foldMap) return foldMap;
  const S = 256;
  const h = new Float32Array(S * S);
  const rnd = (i, j, s) => {
    const t = Math.sin((i & 1023) * 127.1 + (j & 1023) * 311.7 + s * 74.7) * 43758.5453;
    return t - Math.floor(t);
  };
  const noise = (x, y, px, py, s) => {
    const [i, j] = [Math.floor(x), Math.floor(y)];
    let [f, g] = [x - i, y - j];
    f = f * f * (3 - 2 * f);
    g = g * g * (3 - 2 * g);
    const at = (a, b) => rnd(((i + a) % px + px) % px, ((j + b) % py + py) % py, s);
    return (at(0, 0) * (1 - f) + at(1, 0) * f) * (1 - g) + (at(0, 1) * (1 - f) + at(1, 1) * f) * g;
  };
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      const [u, v] = [x / S, y / S];
      const wx = noise(u * 3, v * 3, 3, 3, 9) * 0.35;
      const wy = noise(u * 3, v * 3, 3, 3, 5) * 0.35;
      // ridges: sharp on one side, soft on the other
      let s = 0;
      let amp = 1;
      for (const [px, py, k] of [[3, 2, 1], [6, 3, 2], [11, 6, 3]]) {
        const n = noise((u + wx) * px, (v + wy) * py, px, py, k);
        s += amp * (1 - Math.pow(Math.abs(n * 2 - 1), 0.75));
        amp *= 0.42;
      }
      h[y * S + x] = s;
    }
  const d = new Uint8Array(S * S * 4);
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      const g = (a, b) => h[((y + b + S) % S) * S + ((x + a + S) % S)];
      const o = (y * S + x) * 4;
      const dx = (g(1, 0) - g(-1, 0)) * 9;
      const dy = (g(0, 1) - g(0, -1)) * 9;
      d[o] = 128 + Math.max(-127, Math.min(127, dx * 127));
      d[o + 1] = 128 + Math.max(-127, Math.min(127, dy * 127));
      d[o + 2] = Math.max(0, Math.min(255, h[y * S + x] * 150));
      d[o + 3] = 255;
    }
  foldMap = new THREE.DataTexture(d, S, S, THREE.RGBAFormat);
  foldMap.wrapS = foldMap.wrapT = THREE.RepeatWrapping;
  foldMap.minFilter = THREE.LinearMipmapLinearFilter;
  foldMap.magFilter = THREE.LinearFilter;
  foldMap.generateMipmaps = true;
  foldMap.anisotropy = 4;
  foldMap.needsUpdate = true;
  return foldMap;
}

const E = data.eye;
const f3 = (v) => v.map((x) => Number(x).toFixed(4)).join(", ");

function patch(mat, u, face) {
  mat.defines = { ...(mat.defines || {}), ...(face ? { FACE: 1 } : {}) };
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, u);
    s.vertexShader = s.vertexShader
      .replace("#include <common>", `#include <common>
attribute vec4 paint;
flat varying float vPart;
varying vec3 vRest, vRestN;
varying vec2 vTone;`)
      .replace("#include <begin_vertex>", `#include <begin_vertex>
vPart = paint.y; vRest = position; vRestN = normal; vTone = vec2(paint.x / 255., paint.z / 255.);`);
    s.fragmentShader = s.fragmentShader
      .replace("#include <common>", `#include <common>
flat varying float vPart;
varying vec3 vRest, vRestN;
varying vec2 vTone;
uniform vec3 uCol[16];
uniform float uRough[16];
uniform vec3 uStripe, uName, uHairC;
uniform float uBeard, uMirror, uBand;
uniform sampler2D uFold, uBadge;
int part; float shade; vec2 slope;
const vec3 EYE = vec3(${f3(E)});`)
      .replace("#include <map_fragment>", `
part = int(vPart + .5);
vec3 q = vRest; float side = abs(q.x);
vec3 base = uCol[part];
shade = vTone.x; slope = vec2(0.);
vec3 wn = abs(normalize(vRestN)); wn = pow(wn, vec3(3.)); wn /= wn.x + wn.y + wn.z;
if (part == 1 || part == 7) {
  vec2 uvf = vec2(q.x, q.y), uvs = vec2(q.z + 3.1, q.y);
  vec3 a = texture2D(uFold, uvf * vec2(2.6, 1.7)).xyz * wn.z + texture2D(uFold, uvs * vec2(2.6, 1.7)).xyz * wn.x + texture2D(uFold, vec2(q.x, q.z) * 2.2).xyz * wn.y;
  vec3 b = texture2D(uFold, (uvf + uvs.x).yx * vec2(5.1, 4.3) + .37).xyz;
  slope = (a.xy - .5) * .85 + (b.xy - .5) * .3;
  if (part == 7) slope *= .25;
  base *= .93 + .12 * a.z;
  float sleeve = vTone.y;
  if (part == 1) {
    // colour bands at the end of the sleeve, a yoke line and the placket
    base = mix(base, uStripe, uBand * smoothstep(.835, .845, sleeve) * (1. - smoothstep(.905, .915, sleeve)));
    float mx = q.x * uMirror;
    // chest: front half of the badge sheet; back: the other half
    float front = step(0., vRestN.z);
    vec2 bu = vec2(front > .5 ? mx : -mx, q.y) ;
    bu = vec2((bu.x + .19) / .38, (q.y - 1.13) / .38);
    if (bu.x > 0. && bu.x < 1. && bu.y > 0. && bu.y < 1. && side < .19) {
      float ink = texture2D(uBadge, vec2(bu.x * .5 + (front > .5 ? 0. : .5), bu.y)).a;
      vec3 inkc = texture2D(uBadge, vec2(bu.x * .5 + (front > .5 ? 0. : .5), bu.y)).rgb;
      base = mix(base, inkc, ink * smoothstep(.12, .4, abs(vRestN.z)));
    }
    float open = exp(-pow((side - .013) / .0016, 2.)) * step(.05, q.z) * step(1.40, q.y);
    base *= 1. - .35 * open;
  }
} else if (part == 2) {
  vec3 a = texture2D(uFold, vec2(q.x + q.z * .4, q.y * .55) * 3.2).xyz * wn.z + texture2D(uFold, vec2(q.z + 1.7, q.y * .55) * 3.2).xyz * (wn.x + wn.y);
  float crook = exp(-pow((q.y - .53) / .1, 2.)) + .8 * exp(-pow((q.y - .9) / .09, 2.)) + .8 * exp(-pow((q.y - .1) / .08, 2.));
  slope = (a.xy - .5) * (.75 + .7 * crook);
  base *= .93 + .12 * a.z;
  // the piping down the seam
  base = mix(base, uStripe, uBand * (1. - smoothstep(.007, .009, abs(q.z - .004))) * smoothstep(.55, .8, wn.x) * step(.17, side) * step(vTone.y, .5));
  if (vTone.y > .5) slope *= .2;
} else if (part == 0) {
  vec3 t = texture2D(uFold, vec2(q.x + q.z, q.y) * 9.).xyz;
  base *= .95 + .1 * t.z;
  // sun and blood: warmer on nose, cheeks, ears and knuckles
#ifdef FACE
  vec3 p = vec3(side, q.y, q.z) - vec3(0., EYE.y, 0.);
  if (q.y > 1.53) {
    float faceOn = smoothstep(.07, .11, q.z);
    float warm = exp(-pow(length((p - vec3(.045, -.045, .125)) / vec3(.028, .024, .05)), 2.)) + exp(-pow(length((p - vec3(0., -.035, .165)) / vec3(.02, .02, .02)), 2.));
    base *= mix(vec3(1.), vec3(1.05, .87, .84), clamp(warm, 0., 1.) * .7);
    float socket = exp(-pow(length((p - vec3(.031, .0, .125)) / vec3(.028, .013, .03)), 2.));
    base *= 1. - .3 * socket;
    // brows
    float bx = clamp((side - .012) / .042, 0., 1.);
    float bz = .0235 + .006 * sin(bx * 2.6) - .005 * bx * bx;
    float hs = texture2D(uFold, vec2(q.x * 26., q.y * 60.)).z;
    float brow = 1. - smoothstep(.5, 1.4, abs(p.y - bz) / mix(.0052, .002, bx * bx) + (hs - .5) * .9);
    brow *= smoothstep(.009, .016, side) * (1. - smoothstep(.05, .06, side)) * faceOn;
    base = mix(base, uHairC * .8, brow * .9);
    // lashes and lid line
    float rim = length(vec3(side, q.y, q.z) - EYE);
    base *= 1. - .7 * (1. - smoothstep(.0135, .0165, rim)) * smoothstep(-.002, .003, p.y);
    // lips
    float lips = smoothstep(.1, .55, vTone.y);
    base = mix(base, base * vec3(.86, .6, .6), lips * .75);
    // beard and moustache
    float jaw = (1. - smoothstep(-.075, -.045, p.y + .35 * max(0., side - .035))) * smoothstep(.02, .06, q.z) * smoothstep(-.165, -.135, p.y);
    jaw = max(jaw, smoothstep(.052, .066, side) * (1. - smoothstep(-.02, .0, p.y)) * smoothstep(-.13, -.11, p.y) * smoothstep(.02, .05, q.z) * (1. - smoothstep(.085, .1, q.z)));
    float tash = exp(-pow((p.y + .0605) / .0085, 2.)) * (1. - smoothstep(.026, .036, side)) * step(.12, q.z);
    float bd = clamp(max(jaw, tash), 0., 1.) * (1. - lips);
    hs = texture2D(uFold, vec2(q.x + q.z * .8, q.y) * 34.).z;
    base = mix(base, uHairC * (.7 + .5 * hs), bd * uBeard * (.55 + .45 * smoothstep(.3, .7, hs)));
  }
#endif
} else if (part == 5) {
  float hs = texture2D(uFold, vec2(q.x * 14. + q.z * 3., q.z * 5. + q.y * 3.)).z;
  base *= .6 + .8 * hs;
  slope = (texture2D(uFold, vec2(q.x * 14., q.z * 5.)).xy - .5) * .8;
} else if (part == 6) {
  vec3 e = normalize(vec3(side, q.y, q.z) - EYE);
  float a = length(e.xy - vec2(.02, .0));
  base = mix(vec3(.62, .6, .57), vec3(.09, .05, .03), 1. - smoothstep(.38, .46, a));
  base = mix(base, vec3(.01), 1. - smoothstep(.15, .2, a));
  base *= .55 + .45 * smoothstep(.45, .0, e.y);
} else if (part == 3) {
  // laces and a flash of colour on the side
  float lace = step(.045, q.y) * smoothstep(.055, .075, q.z) * step(q.z, .15) * step(abs(side - .207), .026);
  base *= 1. - .3 * lace * step(.5, fract(q.z * 62.));
  float fl = step(abs(q.y - .055 - (q.z - .07) * .3), .011) * step(abs(q.z - .07), .05) * step(.028, abs(side - .207));
  base = mix(base, uStripe, fl * .8);
} else if (part == 4) {
  base = mix(base, vec3(.12, .13, .15), step(q.y, .008));
} else if (part == 9 || part == 15) {
  if (vTone.y > .5) base = uStripe;
  slope = (texture2D(uFold, vec2(q.x + q.z, q.y) * 24.).xy - .5) * .16;
} else if (part == 8) {
  slope = (texture2D(uFold, vec2(q.x + q.z, q.y) * 7.).xy - .5) * .22;
  base *= .96 + .08 * texture2D(uFold, vec2(q.x, q.y) * 5.).z;
} else if (part == 10 || part == 12) {
  // seams from the button down, eight panels
  vec2 c = q.xz - vec2(0., ${f3([0.05])});
  float an = atan(c.x, c.y) * 8. / 6.28318;
  float seam = abs(fract(an + .5) - .5) * length(c) * .8;
  if (vTone.y < .5) base *= 1. - .22 * (1. - smoothstep(.0006, .0018, seam)) * step(EYE.y + .05, q.y);
  slope = (texture2D(uFold, vec2(q.x + q.z, q.y) * 40.).xy - .5) * .1;
  if (part == 10 && abs(q.x) < .02 && q.z > .12 && abs(q.y - EYE.y - .075) < .02) {
    float r = length(vec2(q.x, q.y - EYE.y - .075));
    base = mix(base, uName, 1. - smoothstep(.0125, .014, r));
    base = mix(base, uCol[part], (1. - smoothstep(.0085, .01, r)) * step(.0045, r));
  }
}
base *= mix(.72, 1., smoothstep(.1, .8, shade));
diffuseColor.rgb = base;`)
      .replace("#include <roughnessmap_fragment>", "float roughnessFactor = uRough[part];")
      .replace("#include <metalnessmap_fragment>", "float metalnessFactor = part == 11 ? .85 : 0.;")
      .replace("#include <normal_fragment_maps>", `
{
  vec3 up = normalize((viewMatrix * vec4(0., 1., 0., 0.)).xyz);
  vec3 A = normalize(cross(up, normal) + 1e-4), B = cross(normal, A);
  normal = normalize(normal - A * slope.x - B * slope.y);
}`)
      .replace("#include <aomap_fragment>", `
{
  float o = shade * shade * .85 + .15;
  reflectedLight.indirectDiffuse *= o;
  reflectedLight.indirectSpecular *= o * o;
  reflectedLight.directDiffuse *= mix(.55, 1., smoothstep(.05, .5, shade));
  if (part == 0) reflectedLight.indirectDiffuse *= vec3(1.12, 1., .95);
}`);
  };
  mat.customProgramCacheKey = () => "people" + (face ? 1 : 0);
}

const ROUGH = [0.52, 0.86, 0.88, 0.55, 0.7, 0.62, 0.15, 0.85, 0.62, 0.6, 0.5, 0.35, 0.8, 0.6, 0.9, 0.6];

/** Blank badge until a team hands one over. */
let blank = null;
const noBadge = () => {
  if (!blank) {
    blank = new THREE.DataTexture(new Uint8Array(4), 1, 1);
    blank.needsUpdate = true;
  }
  return blank;
};

/**
 * Colours for one person.
 * @param {object} c  skin, hair, shirt, trouser, trim, stripe, shell, cap, pad,
 *                    glove, hat (CSS colours); beard 0..1; badge texture
 */
export function materialFor(c, face = true) {
  const mat = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0 });
  const col = (v) => new THREE.Color(v);
  const u = {
    uCol: { value: [c.skin, c.shirt, c.trouser, c.shoe || "#e9e9e6", "#d9d8d2", c.hair, "#ffffff", c.trim, c.pad || "#ebe8de", c.glove || "#ecebe6", c.shell, "#a9adb3", c.cap, "#23262e", c.hat, c.mitt || "#d9dde0"].map(col) },
    uRough: { value: ROUGH },
    uStripe: { value: col(c.stripe) },
    uName: { value: col(c.badge2 || "#e8c96a") },
    uHairC: { value: col(c.hair) },
    uBeard: { value: c.beard ?? 0.5 },
    uMirror: { value: 1 },
    uBand: { value: c.band ?? 1 },
    uFold: { value: folds() },
    uBadge: { value: c.badge || noBadge() },
  };
  patch(mat, u, face);
  mat.userData.u = u;
  mat.envMapIntensity = 1;
  return mat;
}

/** Somebody on the field. */
export class Person {
  /**
   * @param {string} role     a key of WEAR
   * @param {object} colours  see materialFor
   * @param {boolean} lite    fewer triangles, for people far away
   */
  constructor(role, colours, { lite = false, shadow = true } = {}) {
    this.group = new THREE.Group();
    this.role = role;
    this.lite = lite;
    this.bones = BONES.map((n) => {
      const b = new THREE.Bone();
      b.name = n;
      b.matrixAutoUpdate = false;
      return b;
    });
    const inverse = BONES.map((n) => new THREE.Matrix4().makeTranslation(-data.at[n][0], -data.at[n][1], -data.at[n][2]));
    this.skeleton = new THREE.Skeleton(this.bones, inverse);
    this.mesh = new THREE.SkinnedMesh(geometryFor(role, lite), materialFor(colours, !lite));
    this.mesh.castShadow = shadow;
    this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
    for (const b of this.bones) this.mesh.add(b);
    this.mesh.bind(this.skeleton, new THREE.Matrix4());
    this.group.add(this.mesh);
    this.raw = newBones();
    this.joints = null;
  }
  /** Take up a pose (see rig.js). */
  set(p) {
    this.joints = solve(p, this.raw);
    for (let i = 0; i < this.raw.length; i++) {
      const { p: o, m } = this.raw[i];
      this.bones[i].matrix.set(m[0], m[1], m[2], o[0], m[3], m[4], m[5], o[1], m[6], m[7], m[8], o[2], 0, 0, 0, 1);
      this.bones[i].matrixWorldNeedsUpdate = true;
    }
    return this.joints;
  }
  /** Left-handers are the same figure seen in a mirror. */
  mirror(on) {
    this.group.scale.x = on ? -1 : 1;
    this.mesh.material.userData.u.uMirror.value = on ? -1 : 1;
  }
  colours(c) {
    const old = this.mesh.material;
    const mirror = old.userData.u.uMirror.value;
    this.mesh.material = materialFor(c, !this.lite);
    this.mesh.material.userData.u.uMirror.value = mirror;
    old.dispose();
  }
  dispose() {
    this.mesh.material.dispose();
    this.skeleton.dispose();
    this.group.removeFromParent();
  }
}
