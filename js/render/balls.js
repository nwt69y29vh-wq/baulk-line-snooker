/**
 * balls.js: draws all 22 balls in one call.
 *
 * Polished phenolic resin is mostly about what it reflects, so the fragment
 * shader traces one reflected ray per pixel through the actual table: other
 * balls, the cloth and the lights above. It only runs on ball pixels, which
 * keeps it cheap on phones.
 */
import * as THREE from "../../vendor/three.min.js";
import { POOL } from "../which.js";
import { BALL, TABLE, BALL_COUNT, hexOf, isStripe } from "../config.js";
import { POTTED } from "../physics/engine.js";
import { LIGHT_GLSL, lightUniforms } from "./lighting.js";
import { mottleTexture } from "./textures.js";

const { R } = BALL;
const f = (n) => n.toFixed(5);

/** The numbers for pool balls: sixteen squares, black on white. */
function numberTexture() {
  const S = 128;
  const c = document.createElement("canvas");
  c.width = c.height = 4 * S;
  const g = c.getContext("2d");
  g.fillStyle = "#fff";
  g.fillRect(0, 0, 4 * S, 4 * S);
  g.fillStyle = "#000";
  g.textAlign = "center";
  g.textBaseline = "alphabetic";
  for (let i = 1; i < 16; i++) {
    const [x, y] = [((i % 4) + 0.5) * S, (Math.floor(i / 4) + 0.5) * S];
    g.font = `700 ${i > 9 ? 80 : 92}px "Barlow Condensed", "Arial Narrow", sans-serif`;
    g.fillText(i, x, y + 31);
    if (i === 6 || i === 9) g.fillRect(x - 19, y + 38, 38, 7);
  }
  const t = new THREE.CanvasTexture(c);
  t.anisotropy = 8;
  return t;
}

/** What is printed on a pool ball: a band round the middle of the stripes, and
 *  the number twice, in a white disc. */
const PRINT = `
          if (vId > 0) {
            vec3 q = normalize(vLocal);
            const vec3 IVORY = vec3(.78, .75, .67);
            float w = fwidth(q.z) + 1e-4;
            if (vId > 8) base = mix(IVORY, base, 1. - smoothstep(.53 - w, .53 + w, abs(q.z)));
            float d = length(q.yz);
            float e = fwidth(d) + 1e-4;
            float disc = 1. - smoothstep(.375 - e, .375 + e, d);
            // The right way round on both sides.
            vec2 uv = vec2(q.x > 0. ? q.y : -q.y, q.z) / .62;
            vec2 cell = vec2(mod(float(vId), 4.), floor(float(vId) / 4.));
            float ink = 1. - texture2D(uNumbers, vec2((cell.x + .5 + clamp(uv.x, -.49, .49)) / 4., 1. - (cell.y + .5 - clamp(uv.y, -.49, .49)) / 4.)).r;
            base = mix(base, mix(IVORY, vec3(.008), ink), disc);
          }`;

const LIB = `
${LIGHT_GLSL}
const float R = ${f(R)};
uniform vec4 uBall[${BALL_COUNT}];
uniform vec3 uColour[${BALL_COUNT}];
uniform vec3 uMean[${BALL_COUNT}];

/* How much of the surroundings neighbouring balls hide. */
float occlude(vec3 p, vec3 n, int self) {
  float o = 1.;
  for (int i = 0; i < ${BALL_COUNT}; i++) {
    if (i == self || uBall[i].w < .5) continue;
    vec3 d = uBall[i].xyz - p;
    float l2 = dot(d, d);
    if (l2 > .02) continue;
    float l = sqrt(l2);
    o *= 1. - clamp(dot(n, d) / l * .8 + .2, 0., 1.) * R * R / l2 * .8;
  }
  return o;
}
/* Everything that lands on a ball: the canopy, the dim room, and green from
   the cloth, which the ball itself shades close to where it stands. */
vec3 light(vec3 n, vec3 L, float occ) {
  float under = smoothstep(-1.02, -.25, n.z);
  vec3 up = GLOW * L.z * (.5 - .5 * n.z) * under * 2.1;
  return (direct(n, L) * LAMP * 1.04 + vec3(.028, .032, .042) * (.6 + .4 * n.z) * (.3 + .7 * under) + up) * occ;
}
vec3 bed(vec2 p, vec3 L) {
  vec2 e = abs(p) - vec2(${f(TABLE.HL)}, ${f(TABLE.HW)});
  return GLOW * 1.12 * L.z * mix(.3, 1., smoothstep(0., .06, -max(e.x, e.y)));
}
/* What a ball at o sees looking along d. */
vec3 trace(vec3 o, vec3 d, vec3 L, int self, float haze) {
  float t = 1e5;
  int hit = -1;
  for (int i = 0; i < ${BALL_COUNT}; i++) {
    if (i == self || uBall[i].w < .5) continue;
    vec3 c = o - uBall[i].xyz;
    float b = dot(c, d);
    float h = b * b - dot(c, c) + R * R;
    if (h <= 0.) continue;
    float s = -b - sqrt(h);
    if (s > 0. && s < t) { t = s; hit = i; }
  }
  if (hit >= 0) {
    vec3 q = o + d * t;
    vec3 n = normalize(q - uBall[hit].xyz);
    vec3 r = reflect(d, n);
    return uMean[hit] * light(n, L, 1.) + glint(q, r, .06) * .8;
  }
  if (d.z < -.002) {
    vec2 p = o.xy + d.xy * (o.z / -d.z);
    vec2 e = abs(p) - vec2(${f(TABLE.HL)}, ${f(TABLE.HW)});
    if (max(e.x, e.y) < 0.) {
      // The bed, with this ball's own shadow and its neighbours' on it.
      float a = 1.;
      for (int i = 0; i < ${BALL_COUNT}; i++) {
        if (uBall[i].w < .5) continue;
        vec2 q = p - uBall[i].xy;
        float l2 = dot(q, q);
        if (l2 < .03) a *= 1. - .86 * R * R * R / pow(l2 + R * R, 1.5);
      }
      return bed(p, L) * a;
    }
    return GLOW * .5 * L.z;
  }
  /* Horizon: far cushion, timber, then the arena in the dark beyond. */
  vec2 inv = 1. / max(abs(d.xy), 1e-4);
  vec2 far = (vec2(${f(TABLE.HL)}, ${f(TABLE.HW)}) - sign(d.xy) * o.xy) * inv;
  float z = o.z + d.z * min(far.x, far.y);
  if (z < .043) return GLOW * L.z * (z < .034 ? .38 : .9);
  if (z < .07) return vec3(.075, .017, .008);
  vec2 out_ = (vec2(5.6, 4.6) - sign(d.xy) * o.xy) * inv;
  float t2 = min(out_.x, out_.y);
  vec2 w = o.xy + d.xy * t2;
  float h = o.z + d.z * t2;
  // Rows of faces, too small to make out, over a strip of lit boards.
  float seat = sin((w.x + w.y) * 11.) * sin(h * 17. + w.x * 3.);
  vec3 room = vec3(.012, .013, .019) * (1. - smoothstep(.8, 4., h));
  room += vec3(.036, .023, .017) * smoothstep(.35, .9, seat) * smoothstep(-.1, .2, h) * (1. - smoothstep(.9, 2.2, h));
  if (d.z > .1) {
    vec2 p = o.xy + d.xy * ((LAMP_Z - o.z) / d.z);
    float soft = clamp(length(fwidth(p)) * .5, .01, .5);
    // The lamps themselves, a halo from the polish, and a wide faint bloom.
    float core = lamps(p, soft);
    float halo = lamps(p, .16 + haze * .8);
    float wide = lamps(p, .62);
    room += vec3(1., .985, .94) * (core * (25. - 12. * haze) + halo * (1.4 + 4. * haze) + wide * 1.1);
  }
  return room;
}`;

export class BallRenderer {
  constructor() {
    this.group = new THREE.Group();
    this.data = Array.from({ length: BALL_COUNT }, () => new THREE.Vector4(0, 0, -9, 0));
    const colours = Array.from({ length: BALL_COUNT }, (_, i) => new THREE.Color(hexOf(i)));
    this.uniforms = {
      uBall: { value: this.data },
      uColour: { value: colours },
      // Seen small, in another ball: a stripe is half white.
      uMean: { value: colours.map((c, i) => (POOL && isStripe(i) ? c.clone().lerp(new THREE.Color(0.78, 0.75, 0.67), 0.45) : c)) },
      ...(POOL && { uNumbers: { value: numberTexture() } }),
      ...lightUniforms(),
      uSpots: { value: 0 },
      uWear: { value: mottleTexture() },
    };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: `
        attribute float aId;
        varying vec3 vPos;
        varying vec3 vNor;
        varying vec3 vLocal;
        flat varying int vId;
        void main() {
          vId = int(aId + .5);
          vLocal = normalize(position);
          vec4 w = instanceMatrix * vec4(position, 1.);
          vPos = w.xyz;
          vNor = mat3(instanceMatrix) * vLocal;
          gl_Position = projectionMatrix * viewMatrix * w;
        }`,
      fragmentShader: `
        precision highp float;
        ${LIB}
        uniform float uSpots;
        uniform sampler2D uWear;
        ${POOL ? "uniform sampler2D uNumbers;" : ""}
        varying vec3 vPos;
        varying vec3 vNor;
        varying vec3 vLocal;
        flat varying int vId;
        void main() {
          vec3 n = normalize(vNor);
          vec3 v = normalize(cameraPosition - vPos);
          vec3 base = uColour[vId];
          if (vId == 0 && uSpots > .5) {
            vec3 a = abs(normalize(vLocal));
            float m = max(a.x, max(a.y, a.z));
            float w = fwidth(m);
            base = mix(base, vec3(.62, .01, .02), smoothstep(.974 - w, .974 + w, m));
          }
          ${POOL ? PRINT : ""}
          /* Polished, not perfect: hairlines and dust that turn with the
             ball, and a trace of chalk on the cue ball. */
          vec3 l = normalize(vLocal);
          vec3 ax = abs(l);
          vec2 uv = ax.z > ax.x && ax.z > ax.y ? l.xy : ax.x > ax.y ? l.yz : l.xz;
          vec3 wear = texture2D(uWear, uv * .55 + float(vId) * .137).rgb;
          float haze = wear.b * .5;
          base *= 1. - wear.r * .06;
          if (vId == 0) base = mix(base, vec3(.42, .6, .78), smoothstep(.72, .95, wear.r) * .1);
          vec3 L = lightAt(vPos.xy);
          float below = clamp((.012 - vPos.z) / .05, 0., 1.);
          float occ = occlude(vPos, n, vId) * (1. - .9 * step(vPos.z, uBall[vId].z) * below * step(uBall[vId].z, R * .95));
          vec3 m = normalize(n + (wear - .5) * .005);
          float ndv = max(dot(m, v), 0.);
          float fres = schlick(ndv, .046);
          vec3 lit = light(n, L, occ);
          /* Light enters the resin, is tinted, and comes out a little further
             round: deep colour in the body, richer where it turns away. */
          vec3 deep = base * base * 1.25;
          vec3 body = mix(deep, base, .35 + .65 * pow(ndv, .7));
          vec3 col = body * lit * (1. - fres);
          col += deep * smoothstep(-.7, .4, dot(n, L) / length(L)) * .11 * occ * L.z;
          col += trace(vPos, reflect(-v, m), L, vId, haze) * fres * (.35 + .65 * occ);
          gl_FragColor = vec4(col, 1.);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    const geo = new THREE.SphereGeometry(R, 56, 36);
    geo.setAttribute("aId", new THREE.InstancedBufferAttribute(new Float32Array(BALL_COUNT).map((_, i) => i), 1));
    this.mesh = new THREE.InstancedMesh(geo, mat, BALL_COUNT);
    this.mesh.frustumCulled = false;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

    /* Soft shadows: exact sphere occlusion of an overcast sky for the contact
       shadow, plus one penumbra per light panel. */
    const quad = new THREE.PlaneGeometry(1, 1);
    this.shadowMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
      vertexShader: `
        varying vec2 vP;
        varying vec3 vC;
        void main() {
          vC = instanceMatrix[3].xyz;
          vP = vC.xy + position.xy * ${f(R * 13)};
          gl_Position = projectionMatrix * viewMatrix * vec4(vP, .0004, 1.);
        }`,
      fragmentShader: `
        precision highp float;
        const float R = ${f(R)};
        const float LAMP_Z = 1.72;
        const float LAMP_X = 1.16;
        varying vec2 vP;
        varying vec3 vC;
        void main() {
          vec2 q = vP - vC.xy;
          float h = max(vC.z, R * .6);
          float d2 = dot(q, q) + h * h;
          float ao = R * R * h / (d2 * sqrt(d2));
          float a = 1. - .93 * min(1., ao);
          for (int k = -1; k <= 1; k++) {
            vec3 l = normalize(vec3(float(k) * LAMP_X, 0., LAMP_Z) - vec3(vP, 0.));
            vec3 c = vec3(vC.xy - vP, h);
            float m = length(c - l * dot(c, l));
            float w = .0045 + .27 * h / LAMP_Z;
            a *= 1. - .21 * (1. - smoothstep(R - w, R + w, m));
          }
          float edge = 1. - smoothstep(${f(R * 5)}, ${f(R * 6.4)}, length(q));
          gl_FragColor = vec4(0., .012, .004, (1. - a) * edge);
        }`,
    });
    this.shadows = new THREE.InstancedMesh(quad, this.shadowMat, BALL_COUNT);
    this.shadows.frustumCulled = false;
    this.shadows.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.shadows.renderOrder = 1;
    this.group.add(this.mesh, this.shadows);

    this.quats = Array.from({ length: BALL_COUNT }, () => new THREE.Quaternion().random());
    this._m = new THREE.Matrix4();
    this._q = new THREE.Quaternion();
    this._v = new THREE.Vector3();
    this._one = new THREE.Vector3(1, 1, 1);
  }

  set spotted(on) {
    this.uniforms.uSpots.value = on ? 1 : 0;
  }

  /**
   * @param {object[]} balls  positions (already interpolated) and spins
   * @param {number} dt       seconds of table time since the last update
   */
  update(balls, dt) {
    for (let i = 0; i < BALL_COUNT; i++) {
      const b = balls[i];
      const show = b.state < POTTED || b.sink > 0;
      const z = b.z;
      this.data[i].set(b.x, b.y, z, show ? 1 : 0);
      const w = Math.hypot(b.wx, b.wy, b.wz);
      if (dt > 0 && w > 1e-4) {
        this._v.set(b.wx / w, b.wy / w, b.wz / w);
        this._q.setFromAxisAngle(this._v, w * dt);
        this.quats[i].premultiply(this._q).normalize();
      }
      this._v.set(b.x, b.y, show ? z : -9);
      this._m.compose(this._v, this.quats[i], this._one);
      this.mesh.setMatrixAt(i, this._m);
      // Potted and falling balls have no cloth beneath them: park the shadow
      // out of sight.
      if (show && z > R * 0.8) this._m.makeTranslation(b.x, b.y, z);
      else this._m.makeTranslation(90, 90, 1);
      this.shadows.setMatrixAt(i, this._m);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    this.shadows.instanceMatrix.needsUpdate = true;
  }
}
