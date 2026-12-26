/**
 * venue.js: what is round the ground. Each country's home has its own mix of
 * stands, banks, trees and hills; the crowd is drawn as rows of people on a
 * sheet of pictures and moves in the shader.
 */
import * as THREE from "../../vendor/three.min.js";
import { clamp, mix, seeded, smooth } from "../core/vec.js";
import { rope } from "../game/fielding.js";
import { ribbon, ropeAt } from "./field.js";
import { Screen, glow, noise, pavilionFront, skyline, tree } from "./textures.js";

const D = Math.PI / 180;
/**
 * Stands by style. A stand covers headings from..to (0 behind the striker's
 * keeper, 180 behind the bowler), and is a list of tiers:
 *   [metres beyond the rope, height of the front row, rows]; roof over the last.
 */
const PLAN = {
  colossus: { stands: [{ from: 8, to: 172, tiers: [[8, 1.3, 20], [22, 13.5, 20]], roof: true }, { from: 188, to: 352, tiers: [[8, 1.3, 20], [22, 13.5, 20]], roof: true }, { from: 172, to: 188, tiers: [[12, 6.6, 15], [24, 15, 18]], roof: true }, { from: -8, to: 8, tiers: [[12, 6.6, 15], [24, 15, 18]], roof: true }], towers: 0, trees: 0 },
  bowl: { stands: [{ from: 10, to: 80, tiers: [[8, 1.3, 18]], roof: false }, { from: 86, to: 170, tiers: [[8, 1.3, 14], [18, 9.4, 14]], roof: true }, { from: 173, to: 187, tiers: [[13, 6.4, 16]], roof: true }, { from: 190, to: 274, tiers: [[8, 1.3, 14], [18, 9.4, 14]], roof: true }, { from: 280, to: 350, tiers: [[8, 1.3, 18]], roof: false }, { from: -7, to: 7, tiers: [[13, 6.4, 16]], roof: false }], towers: 4, trees: 40 },
  pavilion: { stands: [{ from: 12, to: 74, tiers: [[8, 1.2, 14]], roof: false }, { from: 80, to: 132, tiers: [[8, 1.2, 10], [15, 7.4, 10]], roof: true }, { from: 138, to: 164, tiers: [[8, 1.2, 13]], roof: false }, { from: 196, to: 226, tiers: [[8, 1.2, 13]], roof: false }, { from: 232, to: 286, tiers: [[8, 1.2, 10], [15, 7.4, 10]], roof: true }, { from: 292, to: 348, tiers: [[8, 1.2, 14]], roof: false }], pavilion: 180, towers: 4, trees: 70 },
  banks: { stands: [{ from: 150, to: 174, tiers: [[9, 1.3, 13]], roof: true }, { from: 174, to: 186, tiers: [[13, 6.2, 9]], roof: true }, { from: 186, to: 212, tiers: [[9, 1.3, 13]], roof: true }, { from: 262, to: 300, tiers: [[9, 1.3, 10], [16, 7.2, 9]], roof: true }], bank: [[20, 140], [220, 254], [308, 346]], towers: 4, trees: 90 },
  open: { stands: [{ from: 112, to: 160, tiers: [[8, 1.2, 9]], roof: false }, { from: 200, to: 248, tiers: [[8, 1.2, 9]], roof: false }, { from: 60, to: 100, tiers: [[8, 1.2, 8]], roof: true }, { from: 262, to: 300, tiers: [[8, 1.2, 8]], roof: true }], bank: [[10, 56], [304, 350]], towers: 4, trees: 130 },
};
const RISE = 0.46;
const RUN = 0.8;

const PEOPLE = {
  vertexShader: `
attribute float row;
varying vec2 vU; varying float vRow, vD; varying vec3 vN2;
#include <fog_pars_vertex>
void main() {
  vU = uv; vRow = row; vN2 = normal;
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.);
  vD = -mvPosition.z;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`,
  fragmentShader: `
uniform sampler2D uSheet; uniform float uTime, uMood, uFill, uLight, uFlash; uniform vec3 uA, uB, uSunC, uDir;
varying vec2 vU; varying float vRow, vD; varying vec3 vN2;
#include <fog_pars_fragment>
float h1(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 45758.5453); }
void main() {
  float i = floor(vU.x);
  vec2 id = vec2(i, vRow);
  float r = h1(id), r2 = h1(id + 7.7), r3 = h1(id + 19.1);
  if (r > uFill || mod(i + floor(vRow / 60.) * 5., 34.) < 1.5) discard; // gangways too
  // mood 0: watching. 1: up and shouting. Each has a own idea of when.
  float mine = uMood * 1.35 - r2 * .8 + .12 * sin(uTime * (1.4 + r3) + r * 40.);
  float pose = mine > .5 ? 2. : mine > .16 ? 1. : 0.;
  if (r3 > .985) pose = 2.;
  float hop = pose > 1.5 ? abs(sin(uTime * (5. + 2. * r3) + r2 * 6.3)) * .07 : pose > .5 ? abs(sin(uTime * 9. + r * 30.)) * .012 : .006 * sin(uTime + r * 50.);
  vec2 f = vec2(fract(vU.x), vU.y);
  if (r2 > .5) f.x = 1. - f.x;
  f.x = (f.x - .5) * .94 + .5;
  f.y = clamp(f.y - hop, 0., 1.);
  float col = floor(r3 * 15.99);
  vec2 q = vec2((col + clamp(f.x, .02, .98)) / 16., 1. - (pose + 1. - clamp(f.y, .01, .99)) / 3.);
  vec4 c = textureLod(uSheet, q, clamp(log2(vD * .022), 0., 2.4));
  if (c.a < .5) discard;
  vec3 k = c.rgb / max(c.a, .01);
  float hi = max(k.r, max(k.g, k.b)), lo = min(k.r, min(k.g, k.b));
  float shirt = smoothstep(.42, .26, (hi - lo) / hi) * smoothstep(.09, .2, hi) * step(f.y, .84);
  vec3 w = r < .3 ? uA : r < .5 ? uB : r < .64 ? vec3(.92) : r < .72 ? vec3(.07, .08, .1) : r < .8 ? vec3(.62, .16, .13) : r < .88 ? vec3(.1, .27, .5) : r < .94 ? vec3(.85, .66, .2) : vec3(.35, .42, .4);
  k = mix(k, vec3(hi) * w * 1.3, shirt);
  float sun = .62 + .5 * max(dot(normalize(vN2 + vec3(0., .6, 0.)), uDir), 0.);
  k *= uLight * mix(vec3(1.), uSunC, .5) * sun;
  // phones and flashes
  if (uFlash > 0. && h1(id + floor(uTime * 14.)) > 1. - uFlash * .02) k += vec3(1.6) * smoothstep(.22, .0, length(f - vec2(.5, .62)));
  gl_FragColor = vec4(k, 1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}`,
};

let sheet = null;
function crowdSheet() {
  if (!sheet) {
    sheet = new THREE.TextureLoader().load(new URL("../../img/crowd.webp", import.meta.url).href);
    sheet.colorSpace = THREE.SRGBColorSpace;
    sheet.minFilter = THREE.LinearMipmapLinearFilter;
  }
  return sheet;
}

/** Many small geometries with plain colours, put together as one. */
class Heap {
  constructor() {
    this.p = [];
    this.n = [];
    this.c = [];
  }
  add(geo, colour, matrix = null) {
    let g = geo.index ? geo.toNonIndexed() : geo;
    if (matrix) g = g.clone().applyMatrix4(matrix);
    const k = new THREE.Color(colour);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) this.c.push(k.r, k.g, k.b);
    this.p.push(p.array.slice(0, p.count * 3));
    this.n.push(g.attributes.normal.array.slice(0, p.count * 3));
    return this;
  }
  mesh(mat) {
    const g = new THREE.BufferGeometry();
    const flat = (l) => {
      const o = new Float32Array(l.reduce((s, a) => s + a.length, 0));
      let i = 0;
      for (const a of l) (o.set(a, i), (i += a.length));
      return o;
    };
    g.setAttribute("position", new THREE.BufferAttribute(flat(this.p), 3));
    g.setAttribute("normal", new THREE.BufferAttribute(flat(this.n), 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(this.c, 3));
    return new THREE.Mesh(g, mat);
  }
}
const at = (x, y, z, ry = 0, s = [1, 1, 1]) => new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), ry), new THREE.Vector3(...s));

export class Venue {
  constructor({ venue, look, ground, colours, seed, density = 1 }) {
    this.group = new THREE.Group();
    this.ground = ground;
    const plan = (this.plan = PLAN[venue.style]);
    const luck = seeded(seed);
    const lit = look.crowd;
    this.night = look.night;
    const seatA = new THREE.Color(colours.a);

    /* ---- stands ---- */
    const heap = new Heap();
    const crowd = { p: [], n: [], uv: [], row: [], idx: [] };
    let rowNo = 0;
    const shade = look.night ? 0.8 : 1;
    const rows = (from, to, d0, y0, count, fill, every = 1, rise = RISE, run = RUN) => {
      const steps = Math.max(2, Math.round((to - from) / (density > 0.6 ? 3 : 5)));
      for (let r = 0; r < count; r += every) {
        rowNo++;
        let run_ = luck() * 100;
        let prev = null;
        for (let i = 0; i <= steps; i++) {
          const a = (from + ((to - from) * i) / steps) * D;
          const [x, z] = ropeAt(ground, a, d0 + r * run + 0.35);
          if (prev) run_ += Math.hypot(x - prev[0], z - prev[1]) / 0.6;
          prev = [x, z];
          const y = y0 + r * rise - 0.12;
          const l = Math.hypot(x, z);
          const b = crowd.p.length / 3;
          for (const k of [0, 1]) {
            crowd.p.push(x, y + k * 1.22, z);
            crowd.n.push(-x / l, 0, -z / l);
            crowd.uv.push(run_, k);
            crowd.row.push(rowNo);
          }
          if (i) crowd.idx.push(b - 2, b, b - 1, b - 1, b, b + 1);
        }
      }
      return fill;
    };
    this.slopes = [];
    for (const s of plan.stands) {
      const o = { from: s.from * D, to: s.to * D, steps: Math.max(3, Math.round((s.to - s.from) / 4)) };
      let last = null;
      s.tiers.forEach(([d, y, n], i) => {
        const back = d + n * RUN;
        const top = y + n * RISE;
        this.slopes.push({ from: s.from, to: s.to, d, back, y, top });
        heap.add(ribbon(ground, [[d - 0.6, y > 3 ? y - 1.6 : 0], [d - 0.6, y + 0.35]].reverse(), o), i || y > 3 ? "#cfd3d8" : "#b9bdc2"); // front wall
        heap.add(ribbon(ground, [[d - 0.6, y - 0.55], [back, top - 0.55]].reverse(), o), seatA.clone().multiplyScalar(0.55).lerp(new THREE.Color("#565b63"), 0.55)); // seats
        if (y > 3) heap.add(ribbon(ground, [[d - 0.6, y - 1.6], [back, top - 3]], o), "#6d7278"); // underside
        heap.add(ribbon(ground, [[back, 0], [back, top + (s.roof ? 0.6 : 0.9)]].reverse(), o), "#9ba0a6");
        rows(s.from + 0.4, s.to - 0.4, d, y, n, 1, density > 0.6 ? 1 : 2);
        last = { back, top, d };
      });
      if (s.roof) {
        const y = last.top + 5.4;
        const front = last.d + 1.5;
        heap.add(ribbon(ground, [[front, y + 1.2], [last.back + 1.5, y - 0.6]].reverse(), o), "#e6e9ec");
        heap.add(ribbon(ground, [[front, y + 0.9], [last.back + 1.5, y - 0.9]], o), "#7d838b");
        heap.add(ribbon(ground, [[front, y + 0.75], [front, y + 1.35]].reverse(), o), "#f4f5f6");
        heap.add(ribbon(ground, [[last.back + 0.6, last.top], [last.back + 0.6, y - 0.8]].reverse(), o), "#5d6269");
        const every = 6;
        for (let a = s.from + 2; a < s.to; a += every) {
          const [x, z] = ropeAt(ground, a * D, last.back - 1);
          heap.add(new THREE.BoxGeometry(0.35, y - last.top + 0.4, 0.35), "#d5d9dd", at(x, (y + last.top) / 2, z, a * D));
        }
      }
      // ends
      for (const a of [s.from, s.to]) {
        s.tiers.forEach(([d, y, n]) => {
          const [x0, z0] = ropeAt(ground, a * D, d - 0.6);
          const [x1, z1] = ropeAt(ground, a * D, d + n * RUN);
          const g = new THREE.BufferGeometry();
          const v = [[x0, 0, z0], [x1, 0, z1], [x1, y + n * RISE + 0.6, z1], [x0, y + 0.35, z0]];
          const flip = a === s.from ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2];
          g.setAttribute("position", new THREE.Float32BufferAttribute(flip.flatMap((i) => v[i]), 3));
          g.computeVertexNormals();
          heap.add(g, "#aeb3b9");
        });
      }
    }
    /* ---- grass banks ---- */
    for (const [from, to] of plan.bank || []) {
      const o = { from: from * D, to: to * D, steps: Math.round((to - from) / 4) };
      heap.add(ribbon(ground, [[6, 0], [9, 0.5], [24, 5.6], [32, 6.2], [46, 0]].reverse(), o), new THREE.Color(venue.grass).multiplyScalar(0.82));
      this.slopes.push({ from, to, d: 8, back: 24, y: 0.4, top: 5.6 });
      for (let i = 0; i < 9; i++) rows(from + 1, to - 1, 9.5 + i * 1.75, 0.65 + i * 0.585, 1, 1);
    }

    /* ---- pavilion ---- */
    if (plan.pavilion !== undefined) {
      const a = plan.pavilion * D;
      const [x, z] = ropeAt(ground, a, 24);
      const front = new THREE.Mesh(new THREE.PlaneGeometry(44, 20), new THREE.MeshStandardMaterial({ map: pavilionFront(), roughness: 0.9, emissive: look.night ? "#ffca80" : "#000", emissiveIntensity: look.night ? 0.12 : 0 }));
      const ry = Math.atan2(-x, -z);
      front.position.set(x, 11.5, z);
      front.rotation.y = ry;
      this.group.add(front);
      const [bx, bz] = ropeAt(ground, a, 33);
      heap.add(new THREE.BoxGeometry(44, 21.4, 17.8), "#8a4a39", at(bx, 10.7, bz, ry));
      const roof = new THREE.CylinderGeometry(0.1, 13.5, 6, 4, 1);
      roof.rotateY(Math.PI / 4);
      heap.add(roof, "#5b6068", at(bx, 24.4, bz, ry, [2.4, 1, 1]));
      for (const s of [-1, 1]) {
        const c = new THREE.ConeGeometry(4.6, 9, 4);
        c.rotateY(Math.PI / 4);
        const [ox, oz] = [Math.cos(ry) * 19 * s, -Math.sin(ry) * 19 * s];
        heap.add(new THREE.BoxGeometry(6.4, 25, 6.4), "#94503e", at(bx + ox * 1.0 - (bx - x) * 0.72, 12.5, bz + oz - (bz - z) * 0.72, ry));
        heap.add(c, "#5b6068", at(bx + ox - (bx - x) * 0.72, 29.5, bz + oz - (bz - z) * 0.72, ry));
      }
    }

    /* ---- floodlights ---- */
    const heads = [];
    const towers = plan.towers || (venue.style === "colossus" ? 0 : 4);
    for (let i = 0; i < towers; i++) {
      const a = (45 + i * 90) * D;
      const [x, z] = ropeAt(ground, a, 30);
      heap.add(new THREE.CylinderGeometry(0.5, 0.95, 46, 8), "#c3c8cd", at(x, 23, z));
      const ry = Math.atan2(-x, -z);
      heap.add(new THREE.BoxGeometry(11, 7.5, 0.8), "#4b5057", at(x, 48.5, z, ry));
      heads.push([x, 48.5, z, ry, 10, 6]);
    }
    if (venue.style === "colossus") for (let i = 0; i < 24; i++) {
      const a = (7.5 + i * 15) * D;
      const [x, z] = ropeAt(ground, a, 23.2);
      heads.push([x, 29.2, z, Math.atan2(-x, -z), 7, 1.1]);
    }
    if (look.lamps > 0) {
      const lamps = new Heap();
      for (const [x, y, z, ry, w, h] of heads) {
        const [nx, nz] = [Math.sin(ry), Math.cos(ry)];
        const [cols, rws] = h > 3 ? [8, 5] : [8, 1];
        for (let i = 0; i < cols; i++) for (let j = 0; j < rws; j++) {
          const u = ((i + 0.5) / cols - 0.5) * w;
          const v = ((j + 0.5) / rws - 0.5) * h;
          lamps.add(new THREE.CircleGeometry(h > 3 ? 0.5 : 0.36, 10), "#ffffff", at(x + nx * 0.5 + Math.cos(ry) * u, y + v, z + nz * 0.5 - Math.sin(ry) * u, ry));
        }
      }
      const m = lamps.mesh(new THREE.MeshBasicMaterial({ color: new THREE.Color("#f4f8ff").multiplyScalar(2.6 * look.lamps + 0.6), fog: false }));
      this.group.add(m);
      const tex = glow();
      this.glows = heads.map(([x, y, z, , w]) => {
        const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.55 * look.lamps, fog: false }));
        s.position.set(x, y, z);
        s.scale.setScalar(w * 3.4);
        this.group.add(s);
        return s;
      });
    }

    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, side: THREE.DoubleSide });
    if (look.night) mat.color.setScalar(0.72);
    this.build = heap.mesh(mat);
    this.group.add(this.build);

    /* ---- people ---- */
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(crowd.p, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(crowd.n, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(crowd.uv, 2));
    g.setAttribute("row", new THREE.Float32BufferAttribute(crowd.row, 1));
    g.setIndex(crowd.idx);
    this.crowd = new THREE.ShaderMaterial({
      ...PEOPLE, fog: true, side: THREE.DoubleSide,
      uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), uSheet: { value: crowdSheet() }, uTime: { value: 0 }, uMood: { value: 0 }, uFill: { value: venue.fill * (look.rain ? 0.72 : 1) }, uLight: { value: lit * shade }, uFlash: { value: 0 }, uA: { value: new THREE.Color(colours.a) }, uB: { value: new THREE.Color(colours.b) }, uSunC: { value: look.sun }, uDir: { value: look.dir } },
    });
    this.group.add(new THREE.Mesh(g, this.crowd));
    this.mood = 0;
    this.want = 0;

    /* ---- trees ---- */
    const n = Math.round((plan.trees || 0) * (density > 0.6 ? 1 : 0.6));
    if (n && venue.trees) {
      const tall = { palm: 13, gum: 15, oak: 13, round: 10 }[venue.trees];
      const tg = new THREE.PlaneGeometry(1, 1);
      tg.translate(0, 0.5, 0);
      const tm = new THREE.MeshStandardMaterial({ map: tree(venue.trees), alphaTest: 0.45, side: THREE.DoubleSide, roughness: 1 });
      if (look.night) tm.color.setScalar(0.4);
      const m = new THREE.InstancedMesh(tg, tm, n);
      const k = new THREE.Matrix4();
      for (let i = 0; i < n; i++) {
        const a = luck() * 360;
        const [x, z] = ropeAt(ground, a * D, 44 + luck() * 46);
        const s = tall * (0.75 + luck() * 0.6);
        k.compose(new THREE.Vector3(x, -0.3, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(-x, -z) + luck.bell() * 0.3), new THREE.Vector3(s * (luck() < 0.5 ? -1 : 1), s, s));
        m.setMatrixAt(i, k);
        m.setColorAt(i, new THREE.Color().setHSL(0.25 + luck.bell() * 0.015, 0.1, 0.72 + luck() * 0.25));
      }
      m.frustumCulled = false;
      this.group.add(m);
    }

    /* ---- what stands beyond ---- */
    const town = { colossus: 0.75, bowl: 0.6, pavilion: 0.4, banks: 0.18, open: 0.1 }[venue.style];
    const rg = new THREE.CylinderGeometry(224, 224, 26, 72, 1, true);
    const ruv = rg.attributes.uv;
    for (let i = 0; i < ruv.count; i++) ruv.setX(i, ruv.getX(i) * 7);
    const rm = new THREE.MeshBasicMaterial({ map: skyline(town, "oak", seed), transparent: true, alphaTest: 0.3, side: THREE.BackSide, fog: false });
    rm.color.set(look.night ? "#1c2433" : "#ffffff").lerp(look.low, look.night ? 0.2 : 0.3);
    if (!look.night) rm.color.multiply(look.sun.clone().lerp(new THREE.Color("#fff"), 0.5)).multiplyScalar(look.dull > 0.5 ? 0.62 : 0.8);
    const rim = new THREE.Mesh(rg, rm);
    rim.position.y = 12.4;
    rim.renderOrder = -4;
    this.group.add(rim);

    /* ---- hills on the skyline ---- */
    if (venue.hills) {
      const steps = 220;
      const p = [];
      const c = [];
      const idx = [];
      const near = new THREE.Color(venue.grass).multiplyScalar(0.5).lerp(look.low, look.night ? 0.2 : 0.42);
      const farc = new THREE.Color("#5f6d78").lerp(look.low, look.night ? 0.3 : 0.55);
      if (look.night) (near.multiplyScalar(0.12), farc.multiplyScalar(0.14));
      const layers = [[520, 95, farc, 3.1], [430, 48, near, 7.7]];
      layers.forEach(([r, h, col, f], l) => {
        const b = p.length / 3;
        for (let i = 0; i <= steps; i++) {
          const a = (i / steps) * Math.PI * 2;
          let y = 0;
          for (let o = 0, amp = 1, w = f; o < 5; o++, amp *= 0.5, w *= 2.03) y += amp * Math.abs(Math.sin(a * Math.round(w) + o * 1.7 + l * 2.1));
          y = Math.pow(y / 1.9, 1.35) * h * Math.min(1.6, venue.hills);
          if (venue.city === "Cape Town" && l === 0) {
            // a mountain with a table for a top, behind the bowler
            const q = Math.abs(((a / D + 360) % 360) - 186);
            y = Math.max(y * 0.5, 150 * smooth((34 - q) / 7) + Math.sin(i * 1.3) * 2);
          }
          for (const k of [0, 1]) {
            p.push(Math.sin(a) * r, k ? y : -8, Math.cos(a) * r);
            const m = col.clone().multiplyScalar(k ? 1 + Math.sin(i * 2.7) * 0.06 : 1.12);
            c.push(m.r, m.g, m.b);
          }
          if (i) {
            const o = b + i * 2;
            idx.push(o - 2, o - 1, o, o - 1, o + 1, o);
          }
        }
      });
      const hg = new THREE.BufferGeometry();
      hg.setAttribute("position", new THREE.Float32BufferAttribute(p, 3));
      hg.setAttribute("color", new THREE.Float32BufferAttribute(c, 3));
      hg.setIndex(idx);
      const hm = new THREE.Mesh(hg, new THREE.MeshBasicMaterial({ vertexColors: true, fog: false, side: THREE.DoubleSide }));
      hm.renderOrder = -5;
      this.group.add(hm);
    }

    /* ---- flags along the top ---- */
    const flags = [];
    for (const s of plan.stands) for (let a = s.from + 5; a < s.to; a += 11) {
      const t = s.tiers[s.tiers.length - 1];
      const y = t[1] + t[2] * RISE + (s.roof ? 5.2 : 1);
      const [x, z] = ropeAt(ground, a * D, t[0] + t[2] * RUN + 0.8);
      flags.push([x, y, z]);
    }
    const fg = new THREE.PlaneGeometry(2.6, 1.5, 8, 1);
    fg.translate(1.3, 3.4, 0);
    this.flagU = { uTime: { value: 0 }, uWind: { value: 1 } };
    const fm = new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: 0.9 });
    fm.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, this.flagU);
      s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nuniform float uTime, uWind;").replace("#include <begin_vertex>", `#include <begin_vertex>
float k = position.x / 2.6; float ph = instanceMatrix[3].x;
transformed.z += sin(k * 7. - uTime * (4. + uWind) + ph) * .3 * k * (.4 + uWind * .12);
transformed.y -= k * k * max(0., 1.2 - uWind * .3);`);
    };
    const fl = new THREE.InstancedMesh(fg, fm, flags.length);
    const pl = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.05, 0.06, 4.2, 5).translate(0, 2.1, 0), new THREE.MeshStandardMaterial({ color: "#dfe3e6" }), flags.length);
    flags.forEach(([x, y, z], i) => {
      const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), 0.4), new THREE.Vector3(1, 1, 1));
      fl.setMatrixAt(i, m);
      pl.setMatrixAt(i, m);
      fl.setColorAt(i, new THREE.Color([colours.a, colours.b, "#f4f4f2"][i % 3]));
    });
    fl.frustumCulled = pl.frustumCulled = false;
    this.group.add(fl, pl);

    /* ---- the big screen, square of the wicket and one behind the bowler's arm ---- */
    this.screen = new Screen();
    const sm = new THREE.MeshStandardMaterial({ color: "#111", emissive: "#fff", emissiveMap: this.screen.t, emissiveIntensity: look.night ? 1.15 : 0.7, roughness: 0.4 });
    for (const a of [206, 28]) {
      const s = plan.stands.find((q) => a >= q.from && a <= q.to);
      const t = s ? s.tiers[s.tiers.length - 1] : [14, 0, 0];
      const y = t[1] + t[2] * RISE + (s?.roof ? 11 : 6.4);
      const [x, z] = ropeAt(ground, a * D, t[0] + t[2] * RUN + 1.5);
      const b = new THREE.Mesh(new THREE.BoxGeometry(17, 9.6, 0.6), [0, 1, 2, 3, 4, 5].map((i) => (i === 4 ? sm : (this.frame ||= new THREE.MeshStandardMaterial({ color: "#2c3036" })))));
      b.position.set(x, y, z);
      b.lookAt(0, 2, 0);
      this.group.add(b);
    }
    this.noise = noise();
  }

  /** Height of whatever is there; 0 on the grass. For the simulation. */
  height(x, z) {
    const r = Math.hypot(x, z);
    const out = r - rope(this.ground, x, z);
    if (out < 6) return 0;
    const a = ((Math.atan2(x, z) / D) % 360 + 360) % 360;
    let h = 0;
    for (const s of this.slopes) {
      const q = a > 350 && s.from < 0 ? a - 360 : a;
      if (q >= s.from && q <= s.to && out >= s.d - 0.6 && out <= s.back) h = Math.max(h, mix(s.y, s.top, clamp((out - s.d) / (s.back - s.d))));
    }
    return h;
  }
  /** Tell the crowd how to feel: 0 quiet .. 1 on their feet. */
  cheer(k, flash = 0) {
    this.want = k;
    this.crowd.uniforms.uFlash.value = flash;
  }
  update(time, dt, wind) {
    this.mood += (this.want - this.mood) * Math.min(1, dt * (this.want > this.mood ? 5 : 0.8));
    this.crowd.uniforms.uTime.value = time;
    this.crowd.uniforms.uMood.value = this.mood;
    this.flagU.uTime.value = time;
    this.flagU.uWind.value = wind;
  }
  dispose() {
    this.group.traverse((o) => {
      o.geometry?.dispose();
      for (const m of [].concat(o.material || [])) {
        for (const k of ["map", "emissiveMap"]) if (m[k] && m[k] !== sheet) m[k].dispose();
        m.dispose();
      }
      if (o.isInstancedMesh) o.dispose();
    });
    this.group.removeFromParent();
  }
}
