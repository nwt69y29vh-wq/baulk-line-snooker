/**
 * lighting.js: the light canopy over the table, described once, and everything
 * that follows from it. Cloth, timber, leather, balls, cue and arms are all lit
 * by the same rectangle of lamps, so shading and highlights always agree.
 *
 *  - lightField()  how much light arrives where, and from which direction,
 *                  integrated over the real shape of the canopy at start-up
 *  - LIGHT_GLSL    shading helpers used by every surface
 *  - surface()     a material whose look is written as a few lines of GLSL
 *  - setGrade()    the colour grade: deep blacks, true mid-tones, soft whites
 */
import { POOL } from "../which.js";
import * as THREE from "../../vendor/three.min.js";

/** Two rows of five diffuser panels, as used over televised tables. */
export const CANOPY = {
  z: 1.72, // above the cloth
  halfX: 1.75,
  halfY: 0.6,
  cols: 5,
  rows: 2,
  gap: 0.055, // half the bar between panels
};

const f = (n) => n.toFixed(4);
export const RODS = 8;

/** GLSL: lamps(p, soft) is the brightness of the canopy at point p in its
 *  plane, blurred over `soft` metres. */
export const CANOPY_GLSL = `
const float LAMP_Z = ${f(CANOPY.z)};
const vec2 LAMP_HALF = vec2(${f(CANOPY.halfX)}, ${f(CANOPY.halfY)});
float lamps(vec2 p, float soft) {
  vec2 cell = 2. * LAMP_HALF / vec2(${f(CANOPY.cols)}, ${f(CANOPY.rows)});
  vec2 q = LAMP_HALF - abs(p);
  float edge = min(q.x, q.y);
  float s = max(soft, .004);
  float outer = smoothstep(-s, s, edge);
  if (outer <= 0.) return 0.;
  vec2 c = (p + LAMP_HALF) / cell;
  vec2 d = cell * abs(fract(c + .5) - .5);
  float g = min(d.x, d.y);
  float bars = smoothstep(${f(CANOPY.gap)} - s, ${f(CANOPY.gap)} + s, g);
  return outer * mix(bars, .84, smoothstep(.05, .2, s));
}`;

/** 0 when the camera is above the canopy, where it would block the view. */
export const uUnder = { value: 1 };

/* ------------------------------------------------------- the light field */

const FIELD = { x: 2.5, y: 1.6, w: 64, h: 40 };
let field = null;

/**
 * For points on a grid at table height: the direction and strength of the
 * light from the whole canopy (its vector irradiance). Any surface can then be
 * lit with one texture read, and it is correct for a light this size: brighter
 * mid-table, falling away to the corners, always leaning toward the middle.
 */
export function lightField() {
  if (field) return field;
  const { w, h } = FIELD;
  const at = (px, py) => {
    const L = [0, 0, 0];
    const NX = 20;
    const NY = 8;
    for (let i = 0; i < NX; i++) {
      for (let j = 0; j < NY; j++) {
        const dx = ((i + 0.5) / NX - 0.5) * 2 * CANOPY.halfX - px;
        const dy = ((j + 0.5) / NY - 0.5) * 2 * CANOPY.halfY - py;
        const r2 = dx * dx + dy * dy + CANOPY.z ** 2;
        const k = CANOPY.z / (r2 * r2); // cosine at the lamp over r^2, with d = v / r
        L[0] += dx * k;
        L[1] += dy * k;
        L[2] += CANOPY.z * k;
      }
    }
    return L;
  };
  const unit = 1 / at(0, 0)[2];
  const data = new Uint16Array(w * h * 4);
  const half = THREE.DataUtils.toHalfFloat;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const L = at(((x + 0.5) / w - 0.5) * 2 * FIELD.x, ((y + 0.5) / h - 0.5) * 2 * FIELD.y);
      const i = (y * w + x) * 4;
      for (let k = 0; k < 3; k++) data[i + k] = half(L[k] * unit);
      data[i + 3] = half(1);
    }
  }
  field = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.HalfFloatType);
  field.minFilter = field.magFilter = THREE.LinearFilter;
  field.needsUpdate = true;
  return field;
}

/** Green light thrown back up by the bed, before shading. */
export const CLOTH_GLOW = POOL ? new THREE.Color(0.011, 0.082, 0.2) : new THREE.Color(0.026, 0.128, 0.034);

export const LIGHT_GLSL = `
${CANOPY_GLSL}
uniform sampler2D uField;
uniform float uUnder;
const vec3 GLOW = vec3(${CLOTH_GLOW.r}, ${CLOTH_GLOW.g}, ${CLOTH_GLOW.b});
const vec3 LAMP = vec3(1.02, 1., .95);
vec3 lightAt(vec2 p) {
  return texture2D(uField, p / vec2(${f(2 * FIELD.x)}, ${f(2 * FIELD.y)}) + .5).xyz;
}
/* Light from the whole canopy on a surface with normal n. The canopy is wide,
   so light wraps a little way round. */
float direct(vec3 n, vec3 L) {
  float m = length(L);
  float t = clamp((dot(n, L) / m + .3) / 1.3, 0., 1.);
  return m * t * sqrt(t);
}
/* The dim room, plus green bounced up off the bed. */
vec3 indirect(vec3 n, vec3 L, float open) {
  float down = .5 - .5 * n.z;
  return vec3(.03, .034, .042) * (.55 + .45 * n.z) + GLOW * down * open * L.z * 1.5;
}
float schlick(float c, float f0) { return f0 + (1. - f0) * pow(1. - clamp(c, 0., 1.), 5.); }
/* The canopy seen in a glossy surface at p. */
float glint(vec3 p, vec3 r, float blur) {
  if (r.z < .02) return 0.;
  float t = (LAMP_Z - p.z) / r.z;
  return lamps(p.xy + r.xy * t, blur * (1. + t * .5)) * mix(.04, 1., uUnder);
}
/* Shadow of the cue and the player's arms: how much of the canopy each tapered
   rod hides from p. Exact in angle across the rod, so it is tight where the
   cue is close to the cloth and melts away as it rises. */
uniform vec4 uRodA[${RODS}];
uniform vec4 uRodB[${RODS}];
float rods(vec3 p, vec3 L, int count) {
  float open = 1.;
  vec3 l = normalize(L);
  for (int i = 0; i < ${RODS}; i++) {
    if (i >= count) break;
    if (uRodA[i].w <= 0.) continue;
    vec3 a = uRodA[i].xyz;
    vec3 ab = uRodB[i].xyz - a;
    float k = clamp(dot(p - a, ab) / dot(ab, ab), 0., 1.);
    vec3 v = a + ab * k - p;
    float d = length(v);
    float r = mix(uRodA[i].w, uRodB[i].w, k);
    if (d > r * 60.) continue;
    // Half-width of the lamps, in radians, measured across the rod.
    vec2 u = normalize(ab.xy + 1e-6);
    float w = mix(.36, .82, abs(u.y));
    float s = asin(min(.999, r / d));
    float c = dot(v, l) / d;
    float th = acos(clamp(c, -1., 1.));
    float hid = clamp(min(th + s, w) - max(th - s, -w), 0., 2. * w) / (2. * w);
    open *= 1. - hid * .9;
  }
  return open;
}
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }`;

/** The rods that cast soft shadows: the cue first, then the arms. */
const uRodA = { value: Array.from({ length: RODS }, () => new THREE.Vector4(0, 0, 0, 0)) };
const uRodB = { value: Array.from({ length: RODS }, () => new THREE.Vector4(0, 0, 0, 0)) };
/** @param a,b end points {x,y,z}, @param ra,rb radii there; null hides it */
export function setRod(i, a, ra, b, rb) {
  if (!a) return uRodA.value[i].setW(0);
  uRodA.value[i].set(a.x, a.y, a.z, ra);
  uRodB.value[i].set(b.x, b.y, b.z, rb);
}

export const lightUniforms = () => ({ uField: { value: lightField() }, uUnder, uRodA, uRodB });

/**
 * A lit surface. `shade` is GLSL that reads P (world position), N (normal),
 * V (to the camera), L (light vector), SH (cast shadow, 0..1), UV, TINT, and
 * writes `vec3 col`. Works with instancing.
 * @param {object} o { shade, pars, uniforms, key, rods, data, ...material options };
 *   rods: how many of the shadow-casting rods fall on it (the cue is the first);
 *   data: the geometry has a vec4 `aData`, which the shader reads as DATA;
 *   move: { pars, code, data } GLSL that places `transformed` and `objectNormal`,
 *   and what to hand on as DATA; `after` runs once gl_Position is known
 */
export function surface({ shade, pars = "", uniforms = {}, key, rods = RODS, data = false, move = null, ...options }) {
  const m = new THREE.MeshLambertMaterial(options);
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, lightUniforms(), uniforms);
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", `#include <common>\nvarying vec3 vP;\nvarying vec3 vN;\nvarying vec2 vT;${data ? "\nattribute vec4 aData;\nvarying vec4 DATA;\nvarying vec3 vO;" : ""}\n${move?.pars ?? ""}`)
      .replace("#include <begin_vertex>", `#include <begin_vertex>\n${move?.code ?? ""}`)
      .replace(
        "#include <project_vertex>",
        `#include <project_vertex>
        {
          vec4 w = vec4(transformed, 1.);
          vec3 wn = objectNormal;
          #ifdef USE_INSTANCING
            w = instanceMatrix * w;
            wn = mat3(instanceMatrix) * wn;
          #endif
          vP = (modelMatrix * w).xyz;
          vN = mat3(modelMatrix) * wn;
          vT = uv;
          ${data ? `DATA = ${move?.data ?? "aData"}; vO = position;` : ""}
          ${move?.after ?? ""}
        }`
      );
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", `#include <common>\nvarying vec3 vP;\nvarying vec3 vN;\nvarying vec2 vT;${data ? "\nvarying vec4 DATA;\nvarying vec3 vO;" : ""}\n${LIGHT_GLSL}`)
      .replace("#include <shadowmap_pars_fragment>", `#include <shadowmap_pars_fragment>\n${pars}`)
      .replace(
        "#include <opaque_fragment>",
        `{
          vec3 P = vP;
          vec3 N = normalize(vN) * (gl_FrontFacing ? 1. : -1.);
          vec3 V = normalize(cameraPosition - vP);
          vec3 L = lightAt(P.xy);
          float SH = ${rods ? `rods(P, L, ${rods})` : "1."};
          vec2 UV = vT;
          vec3 TINT = diffuse;
          vec3 col = vec3(0.);
          ${shade}
          outgoingLight = col;
        }
        #include <opaque_fragment>`
      );
  };
  m.customProgramCacheKey = () => `surface-${key}`;
  return m;
}

/** Polished brass: all reflection. Lamps above, dark hall around, cloth below. */
export const BRASS_SHADE = `
  vec3 r = reflect(-V, N);
  vec3 seen = LAMP * (glint(P, r, .05) * 5.5 + glint(P, r, .6) * .5);
  seen += mix(vec3(.05, .046, .042), vec3(.16, .15, .15), smoothstep(-.3, .25, r.z));
  seen += vec3(.35, .33, .3) * pow(max(0., 1. - abs(r.z - .12) * 3.), 3.);
  vec3 tint = mix(vec3(.83, .5, .16), vec3(1., .86, .62), pow(1. - max(dot(N, V), 0.), 4.));
  col = tint * (seen + direct(N, L) * .16);`;
export const brass = () => surface({ key: "brass", shade: BRASS_SHADE });

/**
 * Colour grade. The curve is the one published for Gran Turismo (Uchimura
 * 2017): a contrasty toe, a straight middle and a soft shoulder. A touch of
 * cool goes into the shadows and warmth into the lights.
 */
export function setGrade(renderer) {
  THREE.ShaderChunk.tonemapping_pars_fragment = THREE.ShaderChunk.tonemapping_pars_fragment.replace(
    "vec3 CustomToneMapping( vec3 color ) { return color; }",
    `vec3 CustomToneMapping( vec3 color ) {
      vec3 x = max(color * toneMappingExposure, 0.);
      const float a = 1.02, m = .2, l = .42, c = 1.24;
      const float l0 = (1. - m) * l / a, S0 = m + l0, S1 = m + a * l0, C2 = a / (1. - S1);
      vec3 w0 = 1. - smoothstep(0., m, x);
      vec3 w2 = step(m + l0, x);
      vec3 w1 = 1. - w0 - w2;
      vec3 T = m * pow(max(x / m, 1e-6), vec3(c));
      vec3 S = 1. - (1. - S1) * exp(-C2 * (x - S0));
      vec3 y = T * w0 + (m + a * (x - m)) * w1 + S * w2;
      float g = dot(y, vec3(.2126, .7152, .0722));
      y = mix(vec3(g), y, 1.05);
      y += vec3(-.002, .0, .0035) * (1. - smoothstep(0., .12, g));
      return clamp(y * mix(vec3(1.), vec3(1.012, 1., .985), smoothstep(.3, .9, g)), 0., 1.);
    }`
  );
  renderer.toneMapping = THREE.CustomToneMapping;
  renderer.toneMappingExposure = 1;
}
