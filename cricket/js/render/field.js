/** field.js: the grass, the strip and its creases, stumps, rope and boards. */
import * as THREE from "../../vendor/three.min.js";
import { BOARDS, CREASE, PITCH, STUMPS } from "../config.js";
import { rope } from "../game/fielding.js";
import { clamp, seeded, smooth } from "../core/vec.js";
import { Boards, grass, noise, scuff, strip, stumpSkin } from "./textures.js";

export const RANGE = { short: { square: 60, straight: 66 }, normal: { square: 67, straight: 74 }, long: { square: 75, straight: 82 } };

/** Point on the rope, or `out` metres beyond it, at a heading. */
export function ropeAt(ground, a, out = 0) {
  const [x, z] = [Math.sin(a), Math.cos(a)];
  const r = rope(ground, x, z) + out;
  return [x * r, z * r];
}

/** A ribbon round the ground: rings of [offset from the rope, height]. */
export function ribbon(ground, profile, { from = 0, to = Math.PI * 2, steps = 128, length = 1 } = {}) {
  const pos = [];
  const uv = [];
  const index = [];
  let run = 0;
  let prev = null;
  for (let i = 0; i <= steps; i++) {
    const a = from + ((to - from) * i) / steps;
    const p0 = ropeAt(ground, a, profile[0][0]);
    if (prev) run += Math.hypot(p0[0] - prev[0], p0[1] - prev[1]);
    prev = p0;
    profile.forEach(([o, h], j) => {
      const [x, z] = ropeAt(ground, a, o);
      pos.push(x, h, z);
      uv.push(-run / length, profile.length > 1 ? 1 - j / (profile.length - 1) : 0);
    });
  }
  const n = profile.length;
  for (let i = 0; i < steps; i++) for (let j = 0; j < n - 1; j++) {
    const [a, b, c, d] = [i * n + j, (i + 1) * n + j, i * n + j + 1, (i + 1) * n + j + 1];
    index.push(a, c, b, b, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(index);
  g.computeVertexNormals();
  g.userData.length = run;
  return g;
}

const GRASS = `
uniform sampler2D uNoise, uBlade;
uniform vec3 uTint, uSoil;
uniform vec2 uRope;
uniform float uMow, uWet, uDry;
varying vec3 vW;`;

export class Field {
  constructor({ venue, pitch, look, ground, big, accent, seed, kitBall, city }) {
    this.group = new THREE.Group();
    this.ground = ground;
    this.junk = [];
    const add = (geo, mat, o = {}) => {
      const m = new THREE.Mesh(geo, mat);
      m.receiveShadow = o.receive ?? true;
      m.castShadow = o.cast ?? false;
      this.group.add(m);
      this.junk.push(geo, mat);
      return m;
    };

    /* ---- grass ---- */
    const g = new THREE.CircleGeometry(230, 72);
    g.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.92, metalness: 0 });
    const u = (this.u = {
      uNoise: { value: noise() }, uBlade: { value: grass() }, uTint: { value: new THREE.Color(venue.grass) }, uSoil: { value: new THREE.Color(venue.soil) },
      uRope: { value: new THREE.Vector2(ground.square, ground.straight) }, uMow: { value: { colossus: 0, bowl: 0, pavilion: 1, banks: 2, open: 0 }[venue.style] }, uWet: { value: look.rain ? 1 : 0 }, uDry: { value: pitch.grass < 0.1 ? 1 : 0.4 },
    });
    mat.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, u);
      s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vW;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvW = (modelMatrix * vec4(position, 1.)).xyz;");
      s.fragmentShader = s.fragmentShader
        .replace("#include <common>", "#include <common>\n" + GRASS + "\nfloat gB;")
        .replace("#include <map_fragment>", `
vec2 p = vW.xz;
float far = length(vW - cameraPosition);
float near = 1. - smoothstep(6., 38., far);
vec3 broad = texture2D(uNoise, p * .017).rgb;
vec3 patchy = texture2D(uNoise, p * .11 + .3).rgb;
float blade = mix(texture2D(uBlade, p * .55).r, texture2D(uBlade, p.yx * vec2(.21, -.21) + .4).r, .4);
float mid = texture2D(uBlade, p * .07).r;
gB = blade;
// mowing: the roller lays the grass away or toward you
float bandw = 5.2, m;
if (uMow < .5) m = sin(p.x * 3.14159 / bandw);
else if (uMow < 1.5) m = sin(p.x * 3.14159 / bandw) * .7 + sin(p.y * 3.14159 / bandw) * .7;
else m = sin(length(p / uRope * uRope.x) * 3.14159 / bandw);
m = clamp(m * 9., -1., 1.);
float in_ = 1. - smoothstep(.985, 1., length(p / uRope));
vec3 c = uTint * (1. + m * .13 * in_);
c *= .78 + .3 * broad.r + .22 * (patchy.r - .5) + .16 * (patchy.g - .5);
c = mix(c, c * vec3(1.22, 1.12, .8), smoothstep(.52, .8, broad.g * .4 + patchy.r * .6) * .5);
c *= mix(1. + (mid - .5) * .5, .45 + 1.12 * blade, near);
// the square: strips used and unused
vec2 sq = abs(p);
if (sq.x < 14. && sq.y < 13.2) {
  float k = floor(p.x / 3.05 + .5);
  float used = fract(sin(k * 91.7) * 437.5);
  float lane = smoothstep(.0, .05, abs(fract(p.x / 3.05 + .5) - .5) * -1. + .5);
  float edge = (1. - smoothstep(12.2, 13., sq.y + patchy.r * .8)) * (1. - smoothstep(12.6, 13.8, sq.x + patchy.g));
  vec3 bare = mix(uTint * 1.25, uSoil * 1.5, .25 + .35 * used * uDry);
  c = mix(c, bare * (.72 + .45 * blade) * (.86 + .3 * patchy.r), edge * lane * (.35 + .4 * used));
}
// bowlers' run-ups, worn
float run = exp(-pow((abs(p.x) - .75) / .55, 2.)) * smoothstep(10.5, 12., sq.y) * (1. - smoothstep(16., 26., sq.y));
c = mix(c, uSoil * 1.15 * (.7 + .5 * blade), run * .2 * (.4 + patchy.r));
c *= mix(1., .82, uWet);
diffuseColor.rgb = c;`)
        .replace("#include <roughnessmap_fragment>", "float roughnessFactor = mix(.95, .72, uWet) - .1 * gB;")
        .replace("#include <normal_fragment_maps>", "normal = normalize(normal + (viewMatrix * vec4((gB - .5) * .5 * near, 0., (texture2D(uBlade, p * .55 + .01).r - gB) * 2.2 * near, 0.)).xyz);")
        .replace("#include <lights_fragment_end>", "#include <lights_fragment_end>\n// light through the blades when looking toward the sun\nreflectedLight.directDiffuse *= 1. + .22 * near * gB;");
    };
    add(g, mat).position.y = 0;

    /* ---- the strip ---- */
    const w = PITCH.width + 0.16;
    const sg = new THREE.PlaneGeometry(w, PITCH.strip * 2, 1, 1);
    sg.rotateX(-Math.PI / 2);
    const map = strip(pitch, venue.soil, seed, big);
    const sm = new THREE.MeshStandardMaterial({ map, transparent: true, roughness: pitch.wet > 0.5 || look.rain ? 0.42 : 0.94, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    sm.onBeforeCompile = (s) => {
      s.uniforms.uNoise = u.uNoise;
      s.uniforms.uWet = { value: Math.max(pitch.wet, look.rain ? 0.6 : 0) };
      s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vW;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvW = (modelMatrix * vec4(position, 1.)).xyz;");
      s.fragmentShader = s.fragmentShader
        .replace("#include <common>", "#include <common>\nvarying vec3 vW; uniform sampler2D uNoise; uniform float uWet; vec3 gN;")
        .replace("#include <map_fragment>", `#include <map_fragment>
gN = texture2D(uNoise, vW.xz * 1.9).rgb;
vec3 g2 = texture2D(uNoise, vW.zx * 5.3).rgb;
diffuseColor.rgb *= .8 + .22 * gN.g + .26 * g2.b;`)
        .replace("#include <roughnessmap_fragment>", "float roughnessFactor = mix(roughness, roughness * .55, uWet * smoothstep(.42, .62, texture2D(uNoise, vW.xz * .21).r));")
        .replace("#include <normal_fragment_maps>", "normal = normalize(normal + (viewMatrix * vec4((texture2D(uNoise, vW.zx * 5.3).g - .5) * .5, 0., (gN.g - .5) * .5, 0.)).xyz);");
    };
    const st = add(sg, sm);
    st.position.y = 0.004;
    st.renderOrder = 1;
    this.junk.push(map);

    /* ---- creases, in whitewash ---- */
    const lines = [];
    const L = 0.05;
    for (const e of [1, -1]) {
      const z = (v) => e * v;
      lines.push([0, z(PITCH.half), PITCH.returnX * 2 + L, L]); // bowling
      lines.push([0, z(CREASE), 3.66, L]); // popping
      for (const s of [1, -1]) {
        lines.push([s * PITCH.returnX, z(CREASE + 1.22), L, 2.44]); // return
        lines.push([s * 0.89, z(PITCH.half - 0.4), 0.03, 0.8]); // wide guide
      }
    }
    const lp = [];
    const li = [];
    lines.forEach(([x, z, a, b], i) => {
      for (const [p, q] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) lp.push(x + (p * a) / 2, 0, z + (q * b) / 2);
      li.push(...[0, 2, 1, 0, 3, 2].map((k) => k + i * 4));
    });
    const lg = new THREE.BufferGeometry();
    lg.setAttribute("position", new THREE.Float32BufferAttribute(lp, 3));
    lg.setAttribute("normal", new THREE.Float32BufferAttribute(lp.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
    lg.setIndex(li);
    const lm = new THREE.MeshStandardMaterial({ color: "#f4f2ea", roughness: 0.95, transparent: true, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
    lm.onBeforeCompile = (s) => {
      s.uniforms.uNoise = u.uNoise;
      s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vW;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvW = position;");
      s.fragmentShader = s.fragmentShader.replace("#include <common>", "#include <common>\nvarying vec3 vW; uniform sampler2D uNoise;").replace("#include <map_fragment>", "float n = texture2D(uNoise, vW.xz * .9).r * .5 + texture2D(uNoise, vW.xz * 4.).b * .5; diffuseColor.a = smoothstep(.24, .44, n) * .92;");
    };
    const lmesh = add(lg, lm);
    lmesh.position.y = 0.008;
    lmesh.renderOrder = 2;

    /* ---- where balls have landed ---- */
    this.marks = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.16, 0.22).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ map: scuff(), transparent: true, depthWrite: false, roughness: 1, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }), 80);
    this.marks.count = 0;
    this.marks.renderOrder = 1;
    this.marks.position.y = 0.006;
    this.marks.frustumCulled = false;
    this.group.add(this.marks);
    this.marked = 0;

    /* ---- wickets ---- */
    this.wickets = [1, -1].map((e) => new Wicket(e * PITCH.half, accent, city));
    for (const k of this.wickets) this.group.add(k.group);

    /* ---- rope: a run of foam wedges ---- */
    this.edge = new Boards(accent);
    this.edge.say(["MIDDLE STUMP", city.toUpperCase()]);
    const rg = ribbon(ground, [[0.0, 0.0], [0.13, 0.22], [0.26, 0.0]], { steps: 180, length: 24 });
    // only the inner face carries print
    const ruv = rg.attributes.uv;
    for (let i = 0; i < ruv.count; i++) ruv.setY(i, [0, 1, 1][i % 3]);
    const rm = new THREE.MeshStandardMaterial({ map: this.edge.t, roughness: 0.8, side: THREE.DoubleSide });
    add(rg, rm, { cast: false });

    /* ---- boards ---- */
    this.boards = new Boards(accent);
    const bg = ribbon(ground, [[BOARDS.out, 0.02], [BOARDS.out, BOARDS.high]], { steps: 180, length: 24 });
    const buv = bg.attributes.uv;
    for (let i = 0; i < buv.count; i++) buv.setY(i, i % 2);
    const bright = look.night ? 1.1 : look.lamps > 0.2 ? 0.75 : 0.42;
    const bm = new THREE.MeshStandardMaterial({ color: "#222", emissive: "#fff", emissiveMap: this.boards.t, emissiveIntensity: bright, roughness: 0.5, side: THREE.DoubleSide });
    add(bg, bm);
    this.boardMat = bm;

    /* ---- sightscreens ---- */
    const dark = kitBall === "white";
    for (const e of [1, -1]) {
      const s = add(new THREE.BoxGeometry(9, 5.4, 0.3), new THREE.MeshStandardMaterial({ color: dark ? "#0b0c0f" : "#f3f3ef", roughness: 0.9 }));
      s.position.set(0, 3.1, e * (ground.straight + 5.4));
      for (const x of [-3.6, 3.6]) {
        const l = add(new THREE.BoxGeometry(0.2, 1, 1.4), new THREE.MeshStandardMaterial({ color: "#5c6068" }));
        l.position.set(x, 0.4, e * (ground.straight + 5.4));
      }
    }
  }
  /** Leave a mark where the ball pitched. */
  mark(x, z) {
    const m = new THREE.Matrix4().makeTranslation(x, 0, z);
    this.marks.setMatrixAt(this.marked % 80, m);
    this.marked++;
    this.marks.count = Math.min(80, this.marked);
    this.marks.instanceMatrix.needsUpdate = true;
  }
  update(time) {
    this.boards.t.offset.x = (time * 0.012) % 1;
  }
  dispose() {
    for (const j of this.junk) j.dispose();
    for (const k of this.wickets) k.dispose();
    this.boards.t.dispose();
    this.edge.t.dispose();
    this.marks.geometry.dispose();
    this.marks.material.map.dispose();
    this.marks.material.dispose();
    this.group.removeFromParent();
  }
}

/** Three stumps and two bails that can be knocked over. */
class Wicket {
  constructor(z, accent, city) {
    this.z = z;
    this.group = new THREE.Group();
    this.group.position.z = z;
    const h = STUMPS.height;
    const geo = new THREE.LatheGeometry([[0, 0], [0.006, 0], [STUMPS.r * 0.98, 0.03], [STUMPS.r, 0.06], [STUMPS.r, h - 0.02], [STUMPS.r * 0.93, h - 0.004], [STUMPS.r * 0.6, h], [0, h]].map((p) => new THREE.Vector2(...p)), 16);
    this.skin = stumpSkin(accent, city);
    this.mat = new THREE.MeshStandardMaterial({ map: this.skin, roughness: 0.45, emissive: "#ff2a1a", emissiveIntensity: 0 });
    this.stumps = [-1, 0, 1].map((i) => {
      const m = new THREE.Mesh(geo, this.mat);
      m.position.x = i * (STUMPS.half - STUMPS.r);
      m.castShadow = true;
      m.rotation.y = Math.PI * (0.5 + (z > 0 ? 0 : 1));
      this.group.add(m);
      return m;
    });
    const bg = new THREE.LatheGeometry([[0, -0.055], [0.005, -0.053], [0.005, -0.038], [0.0095, -0.034], [0.0095, 0.026], [0.005, 0.03], [0.005, 0.053], [0, 0.055]].map((p) => new THREE.Vector2(...p)), 10);
    bg.rotateZ(Math.PI / 2);
    this.wood = new THREE.MeshStandardMaterial({ color: "#d9b27a", roughness: 0.5, emissive: "#ff2a1a", emissiveIntensity: 0 });
    this.bails = [-1, 1].map((i) => {
      const m = new THREE.Mesh(bg, this.wood);
      m.position.set(i * 0.052, h + 0.006, 0);
      m.castShadow = true;
      this.group.add(m);
      return m;
    });
    this.geo = [geo, bg];
    this.reset();
  }
  reset() {
    this.hit = null;
    this.pose(null);
  }
  /** Break the wicket at t. dir: way the ball was going; k: which stump. */
  smash(t, { stump = 1, power = 1, dir = 1, seed = 1 } = {}) {
    const luck = seeded(seed);
    this.hit = { t, stump, power, dir, spin: [luck.bell(), luck.bell(), luck.bell()], b: [0, 1].map(() => [luck.bell() * 0.8, 2.2 + luck() * 2.4 * power, dir * (2 + luck() * 4 * power), luck.range(8, 26), luck.range(-14, 14)]), lean: [0, 1, 2].map((i) => (i === stump ? 1 : Math.abs(i - stump) === 1 ? luck() * 0.35 * power : 0)) };
  }
  pose(t) {
    const h = this.hit;
    const s = h && t !== null ? t - h.t : -1;
    const lit = s > 0 ? (Math.sin(s * 22) > -0.3 ? 1.6 : 0.5) : 0;
    this.mat.emissiveIntensity = s > 0 ? lit * 0.55 : 0;
    this.wood.emissiveIntensity = s > 0 ? lit : 0;
    this.stumps.forEach((m, i) => {
      m.position.set((i - 1) * (STUMPS.half - STUMPS.r), 0, 0);
      m.rotation.x = 0;
      m.rotation.z = 0;
      if (s <= 0) return;
      const k = h.lean[i];
      if (k === 1 && h.power > 0.55) {
        // out of the ground, end over end
        const v = 2.2 + 2.6 * h.power;
        const up = 1.7 + 1.5 * h.power;
        const y = Math.max(0.02, up * s - 4.905 * s * s);
        const land = Math.min(s, up / 4.905);
        const e = land + (s > land ? (1 - Math.exp(-(s - land) * 5)) * 0.18 : 0);
        m.position.z = h.dir * v * e;
        m.position.y = y;
        const turnTo = Math.PI * (h.power > 0.8 ? 1.5 : 0.5);
        m.rotation.x = h.dir * Math.min(turnTo, (e / (up / 4.905)) * turnTo);
        m.position.x += h.spin[0] * 0.2 * e;
      } else m.rotation.x = h.dir * k * 0.9 * smooth(s / 0.16);
    });
    this.bails.forEach((m, i) => {
      m.position.set((i ? 1 : -1) * 0.052, STUMPS.height + 0.006, 0);
      m.rotation.set(0, 0, 0);
      if (s <= 0) return;
      const [vx, vy, vz, wx, wz] = h.b[i];
      const T = (vy + Math.sqrt(vy * vy + 19.62 * (STUMPS.height - 0.01))) / 9.81;
      const e = Math.min(s, T) + (s > T ? (1 - Math.exp(-(s - T) * 6)) * 0.08 : 0);
      m.position.x += vx * e;
      m.position.y = Math.max(0.012, STUMPS.height + vy * Math.min(s, T) - 4.905 * Math.min(s, T) ** 2);
      m.position.z = vz * e * 0.6;
      m.rotation.x = wx * e;
      m.rotation.z = clamp(s / T) < 1 ? wz * e : 0;
    });
  }
  dispose() {
    this.geo.forEach((g) => g.dispose());
    this.skin.dispose();
    this.mat.dispose();
    this.wood.dispose();
  }
}
