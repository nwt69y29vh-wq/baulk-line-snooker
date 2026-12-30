/**
 * arena.js: everything around the table. A ring of LED boards round the
 * carpet, raked seats on four sides with lit stairways, a balcony with an LED
 * ribbon down both long sides, a show wall behind each end, lighting trusses
 * and their beams, and the players' chairs.
 *
 * The light out here is worked out once, at start-up, and stored in the
 * shapes themselves (see venue.js), so the whole hall costs a dozen or so
 * cheap draw calls and the graphics budget stays on the table.
 */
import { POOL } from "../which.js";
import * as THREE from "../../vendor/three.min.js";
import { CANOPY, uUnder } from "./lighting.js";
import { boardTexture, paintScreen, SCREEN, screenTexture, STRIP } from "./boards.js";
import { carpetTexture } from "./textures.js";
import { aisles, AISLE, Bake, BLOCKS, BOARD, SEATS, FLOOR, hue, light, lin, PIT, pillow, pool, row, spot, uHall, wash } from "./venue.js";

export { PIT } from "./venue.js";

const vec = (x, y, z) => new THREE.Vector3(x, y, z);
const glowing = (hex, k) => lin(hex, k);
const STEEL = lin("#6f7785", 0.5);
const DECK = lin("#3a4256", 0.62); // carpet on the steps
const DARK = lin("#262b38", 0.6);
const BACK = 10.95; // wall behind the long sides
const SHOW = { out: 9.95, half: 4.5, low: 2.3, high: 5.3 }; // the big screens

/** An LED surface: a picture that gives out light, and can ripple. */
function led(map, gain) {
  return new THREE.ShaderMaterial({
    uniforms: { map: { value: map }, uGain: { value: gain }, uTime: uHall.time, uBuzz: uHall.buzz },
    vertexShader: `
      varying vec2 vU;
      varying vec3 vP;
      void main() { vU = uv; vP = (modelMatrix * vec4(position, 1.)).xyz; gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.); }`,
    fragmentShader: `
      precision highp float;
      varying vec2 vU;
      varying vec3 vP;
      uniform sampler2D map;
      uniform float uGain, uTime, uBuzz;
      void main() {
        vec3 c = texture2D(map, vU).rgb * uGain;
        // A wave of light runs round the hall when something special happens.
        float wave = pow(.5 + .5 * sin(atan(vP.y, vP.x) * 3. - uTime * 4.5), 5.);
        c *= 1. + uBuzz * (.25 + 1.5 * wave);
        gl_FragColor = vec4(c, 1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}

/** Flat panels with a picture, gathered into one mesh. */
class Panels {
  constructor() {
    this.pos = [];
    this.uv = [];
  }
  /** Corners: bottom left, bottom right, top right, top left, as seen. */
  add(a, b, c, d, [u0, v0, u1, v1]) {
    for (const p of [a, b, c, a, c, d]) this.pos.push(p.x, p.y, p.z);
    this.uv.push(u0, v0, u1, v0, u1, v1, u0, v0, u1, v1, u0, v1);
  }
  mesh(material) {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(this.uv, 2));
    return new THREE.Mesh(g, material);
  }
}

export class Arena {
  constructor() {
    this.group = new THREE.Group();
    this.shell = new THREE.Group(); // also rendered into the reflections
    this.group.add(this.shell);
    this.solid = new Bake();
    this.halos = []; // soft light round anything bright: [centre, across, up, colour]
    this.leds = new Panels();
    this._floor();
    this._stands();
    this._balcony();
    this._ends();
    this._boards();
    this._roof();
    this._chairs();
    this._cameras();
    this.structure = this.solid.mesh();
    this.shell.add(this.structure, this.leds.mesh(led(boardTexture(), 0.52)));
    this._walls();
    this._canopy();
    this._halos();
    this._haze();
    this.score(null);
  }

  _floor() {
    const map = carpetTexture();
    const mat = new THREE.MeshLambertMaterial({ color: POOL ? 0x24262d : 0x1b3378, map });
    map.repeat.set(40, 34);
    // Light falls off the table and dies away toward the stands. The boards
    // are reflected, softly, in the pile along their feet.
    mat.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader
        .replace("#include <common>", "#include <common>\nvarying vec2 vP;")
        .replace("#include <begin_vertex>", "#include <begin_vertex>\nvP = position.xy;");
      sh.fragmentShader = sh.fragmentShader.replace("#include <common>", "#include <common>\nvarying vec2 vP;").replace(
        "#include <opaque_fragment>",
        `vec2 a = abs(vP);
        float r = length(vP * vec2(.86, 1.08));
        outgoingLight *= .13 + .87 / (1. + pow(r / 2.9, 3.6));
        // How far in from the ring of boards, corners included.
        float e = min(min(${PIT.x.toFixed(2)} - a.x, ${PIT.y.toFixed(2)} - a.y), (${(PIT.x + PIT.y - PIT.cut).toFixed(3)} - a.x - a.y) * .7071);
        float pile = texture2D(map, vMapUv).r;
        outgoingLight += ${POOL ? "vec3(.012, .028, .07)" : "vec3(.006, .026, .085)"} * pile * (exp(-max(e, 0.) * 5.) * .9 + exp(-max(e, 0.) * 1.5) * .28);
        outgoingLight *= smoothstep(-.02, .1, e);
        #include <opaque_fragment>`
      );
    };
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(2 * PIT.x + 1.6, 2 * PIT.y + 1.6), mat);
    floor.position.z = FLOOR;
    floor.receiveShadow = true;
    this.shell.add(floor);
    this.floor = floor;
  }

  /** The stepped floors of a block, its stairways and their lights. */
  _steps(b) {
    const s = this.solid;
    for (let r = 0; r < b.rows; r++) {
      const { out, half, h, depth } = row(b, r);
      const from = out - 0.42;
      const to = r === b.rows - 1 ? (b.upper ? from + depth : b.oy ? BACK : SHOW.out) : from + depth;
      const long = half + 0.45;
      const n = Math.ceil(long * 1.4);
      const below = r ? row(b, r - 1).h : b.upper ? h - 0.05 : 0;
      const up = vec(0, 0, 1);
      const along = spot(b, 0, 1, -FLOOR);
      const away = spot(b, 1, 0, -FLOOR);
      s.panel(spot(b, from, long, h), along.clone().multiplyScalar(-2 * long), away.clone().multiplyScalar(to - from), n, 1, DECK);
      s.panel(spot(b, from, long, below), along.clone().multiplyScalar(-2 * long), up.clone().multiplyScalar(h - below), n, 1, DARK);
      for (const a of aisles(b)) {
        // A half step up to each row, with a light under its nose.
        const mid = (h + below) / 2;
        const d = 0.24;
        s.panel(spot(b, from - d, a + AISLE, mid), along.clone().multiplyScalar(-2 * AISLE), away.clone().multiplyScalar(d), 2, 1, DECK);
        s.panel(spot(b, from - d, a + AISLE, below), along.clone().multiplyScalar(-2 * AISLE), up.clone().multiplyScalar(mid - below), 2, 1, DARK);
        const dim = 0.5 * Math.exp(-r * 0.16);
        for (const [o, z] of [[from - d - 0.006, mid], [from - 0.006, h]]) {
          s.panel(spot(b, o, a + AISLE - 0.06, z - 0.034), along.clone().multiplyScalar(-2 * AISLE + 0.12), up.clone().multiplyScalar(0.016), 1, 1, DARK, glowing("#a9dcff", dim));
        }
        this.halos.push([spot(b, from - 0.05, a, h - 0.05), along.clone().multiplyScalar(AISLE * 1.25), up.clone().multiplyScalar(0.12), glowing("#4aa8ff", 0.05 * dim)]);
      }
    }
  }

  _stands() {
    const s = this.solid;
    const up = vec(0, 0, 1);
    for (const b of BLOCKS) if (!b.upper) this._steps(b);
    // Behind the long sides: panelling washed with light from below, slim
    // light columns, and lit doorways at the head of the stairs.
    for (const b of BLOCKS.filter((q) => q.oy && !q.upper)) {
      const top = row(b, b.rows - 1);
      const long = top.half + 0.6;
      const along = spot(b, 0, 1, -FLOOR);
      const rise = 4.1 - top.h;
      const doors = aisles(b);
      s.panel(spot(b, BACK, long, top.h), along.clone().multiplyScalar(-2 * long), up.clone().multiplyScalar(rise), 72, 7, DARK, (p) => {
        const h = p.z - FLOOR - top.h;
        const w = wash(p.x, p.y);
        const k = 0.085 * Math.exp(-h / 0.75) * (0.35 + 0.65 * Math.abs(Math.sin(p.x * 1.309)));
        return new THREE.Color(w[0] * k, w[1] * k, w[2] * k);
      });
      for (let i = -5; i <= 5; i++) {
        const a = i * 2.4 + 1.2 * Math.sign(b.oy);
        if (Math.abs(a) > long - 0.3 || doors.some((d) => Math.abs(a - d) < 0.9)) continue;
        s.add(new THREE.BoxGeometry(b.ox ? 0.05 : 0.07, b.oy ? 0.05 : 0.07, rise - 0.35), DARK, spot(b, BACK - 0.05, a, top.h + rise / 2), 0, glowing("#5fb4ff", 0.5));
        this.halos.push([spot(b, BACK - 0.1, a, top.h + rise / 2), along.clone().multiplyScalar(0.42), up.clone().multiplyScalar(rise * 0.56), glowing("#2f7dff", 0.075)]);
      }
      for (const a of doors) {
        const w = 0.62;
        s.panel(spot(b, BACK - 0.02, a + w, top.h), along.clone().multiplyScalar(-2 * w), up.clone().multiplyScalar(1.75), 2, 8, DARK, (p) => lin("#ffc487", 0.075 * Math.exp(-(p.z - FLOOR - top.h) * 1.5) + 0.006));
        for (const k of [-1, 1]) s.add(new THREE.BoxGeometry(0.1, 0.12, 1.85), DARK, spot(b, BACK - 0.05, a + k * (w + 0.04), top.h + 0.92));
        s.add(new THREE.BoxGeometry(2 * w + 0.2, 0.12, 0.1), DARK, spot(b, BACK - 0.05, a, top.h + 1.8));
        s.add(new THREE.BoxGeometry(0.42, 0.05, 0.15), DARK, spot(b, BACK - 0.08, a, top.h + 1.99), 0, glowing("#2fe08a", 0.4));
        this.halos.push([spot(b, BACK - 0.14, a, top.h + 0.95), along.clone().multiplyScalar(1.3), up.clone().multiplyScalar(1.5), glowing("#ffb870", 0.06)]);
        this.halos.push([spot(b, BACK - 0.14, a, top.h + 1.99), along.clone().multiplyScalar(0.5), up.clone().multiplyScalar(0.35), glowing("#22c878", 0.07)]);
      }
    }
  }

  _balcony() {
    const s = this.solid;
    const up = vec(0, 0, 1);
    for (const b of BLOCKS.filter((q) => q.upper)) {
      this._steps(b);
      const first = row(b, 0);
      const front = first.out - 0.42;
      const long = first.half + 0.45;
      const along = spot(b, 0, 1, -FLOOR);
      const away = spot(b, 1, 0, -FLOOR);
      const low = first.h - 0.18;
      const high = first.h + 0.72;
      // Fascia, its rail, the ribbon, and downlighters under the edge.
      s.panel(spot(b, front, long, low), along.clone().multiplyScalar(-2 * long), up.clone().multiplyScalar(high - low), 30, 1, DARK);
      s.panel(spot(b, front + 1.6, long, low), along.clone().multiplyScalar(-2 * long), away.clone().multiplyScalar(-1.6), 30, 1, DARK);
      s.panel(spot(b, front, long, high), along.clone().multiplyScalar(-2 * long), away.clone().multiplyScalar(0.09), 24, 1, STEEL, glowing("#6db7ff", 0.03));
      const o = front - 0.03;
      const u = (2 * long) / STRIP.metres / 1.35;
      const [v0, v1] = [0, STRIP.ribbon / (2 * STRIP.h + STRIP.ribbon)];
      this.leds.add(spot(b, o, long, low + 0.24), spot(b, o, -long, low + 0.24), spot(b, o, -long, low + 0.58), spot(b, o, long, low + 0.58), [0, v0 + 0.004, u, v1 - 0.004]);
      for (const [at, k] of [[low + 0.41, 1]]) this.halos.push([spot(b, o - 0.05, 0, at), along.clone().multiplyScalar(long * 1.12), up.clone().multiplyScalar(0.62), glowing("#2f74e8", 0.05 * k)]);
      for (let a = -long + 0.8; a < long; a += 1.5) {
        s.add(new THREE.CylinderGeometry(0.07, 0.07, 0.03, 10).rotateX(Math.PI / 2), DARK, spot(b, front + 0.7, a, low - 0.01), 0, glowing("#ffe2b8", 0.8));
        this.halos.push([spot(b, front + 0.62, a, low - 0.14), along.clone().multiplyScalar(0.3), up.clone().multiplyScalar(0.26), glowing("#ffcf90", 0.09)]);
      }
    }
  }

  /** The show wall behind each end: a big screen between lit fins. */
  _ends() {
    const s = this.solid;
    const up = vec(0, 0, 1);
    this.screenTex = screenTexture();
    const screens = new Panels();
    for (const b of BLOCKS.filter((q) => q.ox)) {
      const { out, half, low, high } = SHOW;
      const along = spot(b, 0, 1, -FLOOR);
      const floor = row(b, b.rows - 1).h;
      const span = 9.4;
      s.panel(spot(b, out, span, floor), along.clone().multiplyScalar(-2 * span), up.clone().multiplyScalar(high + 0.6 - floor), 60, 8, DARK, (p) => {
        // Lit from the floor up, except behind the screen.
        const a = Math.abs(p.y);
        const h = p.z - FLOOR - floor;
        const w = wash(p.x, p.y * 0.3);
        const k = 0.1 * Math.exp(-h / 0.8) * (a < half ? 0.4 : 1) * (0.5 + 0.5 * Math.abs(Math.sin(p.y * 1.6)));
        return new THREE.Color(w[0] * k, w[1] * k, w[2] * k);
      });
      const o = out - 0.12;
      screens.add(spot(b, o, half, low), spot(b, o, -half, low), spot(b, o, -half, high), spot(b, o, half, high), [0, 0, 1, 1]);
      // Frame.
      for (const [a, h, w, t] of [[0, low - 0.05, 2 * half + 0.2, 0.1], [0, high + 0.05, 2 * half + 0.2, 0.1]]) s.add(new THREE.BoxGeometry(0.16, w, t), STEEL, spot(b, out - 0.09, a, h));
      for (const k of [-1, 1]) {
        s.add(new THREE.BoxGeometry(0.16, 0.1, high - low + 0.2), STEEL, spot(b, out - 0.09, k * (half + 0.05), (low + high) / 2));
        // Fins, each with a light down its leading edge.
        for (let i = 0; i < 4; i++) {
          const a = k * (half + 0.62 + i * 0.86);
          const tall = high + 0.35 - i * 0.42 - floor;
          s.add(new THREE.BoxGeometry(0.5, 0.07, tall), DARK, spot(b, out - 0.27, a, floor + tall / 2));
          s.add(new THREE.BoxGeometry(0.045, 0.045, tall - 0.1), DARK, spot(b, out - 0.55, a, floor + tall / 2), 0, glowing(i % 2 ? "#8f7bff" : "#5fb9ff", 0.62 - i * 0.09));
          this.halos.push([spot(b, out - 0.6, a, floor + tall / 2), along.clone().multiplyScalar(0.5), up.clone().multiplyScalar(tall * 0.58), glowing(i % 2 ? "#5a3cff" : "#2a78ff", 0.085 - i * 0.012)]);
        }
      }
      this.halos.push([spot(b, out - 0.3, 0, (low + high) / 2), along.clone().multiplyScalar(half * 1.5), up.clone().multiplyScalar(2.6), glowing("#2a5fd8", 0.055)]);
    }
    this.shell.add(screens.mesh(led(this.screenTex, 0.5)));
  }

  /** An unbroken ring of LED boards, cut across at the corners. */
  _boards() {
    const { x: X, y: Y, cut } = PIT;
    const ring = [[X, Y - cut], [X, cut - Y], [X - cut, -Y], [cut - X, -Y], [-X, cut - Y], [-X, Y - cut], [cut - X, Y], [X - cut, Y]];
    const total = 2 * STRIP.h + STRIP.ribbon;
    const rows = { end: [1 - STRIP.h / total, 1], side: [STRIP.ribbon / total, 1 - STRIP.h / total] };
    const z0 = FLOOR + BOARD.lift;
    const z1 = z0 + BOARD.h;
    ring.forEach(([ax, ay], i) => {
      const [bx, by] = ring[(i + 1) % ring.length];
      const len = Math.hypot(bx - ax, by - ay);
      // Seen from the table: a is on the left, and the panel leans away.
      const nx = -(by - ay) / len;
      const ny = (bx - ax) / len;
      const lean = 0.07;
      const corner = i % 2 === 1;
      const [v0, v1] = corner || i % 4 === 0 ? rows.end : rows.side;
      const c = corner ? 0 : 0.5; // the first row carries on round the corners
      const half = len / 2 / STRIP.metres;
      const p = (x, y, z, k = 0) => vec(x + nx * k, y + ny * k, z);
      const out = nx * ax + ny * ay > 0 ? 1 : -1;
      this.leds.add(p(ax, ay, z0), p(bx, by, z0), p(bx, by, z1, lean * out), p(ax, ay, z1, lean * out), [c - half, v0 + 0.004, c + half, v1 - 0.004]);
      // Casing behind, a slim cap, and the plinth it stands on.
      const mid = p((ax + bx) / 2, (ay + by) / 2, 0, 0.11 * out);
      const turn = Math.atan2(by - ay, bx - ax);
      this.solid.add(new THREE.BoxGeometry(len + 0.06, 0.05, BOARD.h + 0.02), DARK, vec(mid.x, mid.y, (z0 + z1) / 2), turn);
      this.solid.add(new THREE.BoxGeometry(len + 0.05, 0.07, 0.022), STEEL, vec(mid.x - nx * out * 0.035, mid.y - ny * out * 0.035, z1 + 0.012), turn, glowing("#7cc0ff", 0.05));
      this.solid.add(new THREE.BoxGeometry(len + 0.06, 0.16, BOARD.lift), DARK, vec(mid.x - nx * out * 0.05, mid.y - ny * out * 0.05, FLOOR + BOARD.lift / 2), turn);
    });
  }

  /** Lighting trusses, their lamps, and the beams that hang in the haze. */
  _roof() {
    const s = this.solid;
    const metal = lin("#9aa3b2", 0.42);
    const lit = glowing("#38527c", 0.05);
    const truss = (a, b) => {
      const d = b.clone().sub(a);
      const l = d.length();
      d.divideScalar(l);
      const side = vec(-d.y, d.x, 0).multiplyScalar(0.19);
      const corner = [vec(0, 0, 0.19), vec(0, 0, -0.19)].flatMap((z) => [side.clone().add(z), side.clone().negate().add(z)]);
      for (const c of corner) s.bar(a.clone().add(c), b.clone().add(c), 0.05, metal, lit);
      const n = Math.round(l / 0.6);
      for (let i = 0; i < n; i++) {
        const p = a.clone().addScaledVector(d, (i * l) / n);
        const q = a.clone().addScaledVector(d, ((i + 1) * l) / n);
        const [j, k] = i % 2 ? [0, 2] : [2, 0];
        s.bar(p.clone().add(corner[j]), q.clone().add(corner[k]), 0.026, metal, lit);
        s.bar(p.clone().add(corner[j + 1]), q.clone().add(corner[k + 1]), 0.026, metal, lit);
      }
    };
    const Y = 5.4;
    const Z = 5.35;
    const X = SHOW.out - 0.35;
    const E = FLOOR + SHOW.high + 0.75;
    for (const k of [-1, 1]) {
      truss(vec(-X, k * Y, Z), vec(X, k * Y, Z));
      truss(vec(k * X, -8.6, E), vec(k * X, 8.6, E));
    }
    /** Lamps: where, where they point, colour. */
    const lamps = [];
    for (const k of [-1, 1]) {
      for (let i = -3; i <= 3; i++) lamps.push([vec(i * 2.7, k * Y, Z - 0.42), vec(i * 3.1, k * (8.2 + (i % 2 ? 1.5 : 0)), FLOOR + 1.2), i % 2 ? "#7a5cff" : "#3f94ff"]);
      for (const y of [-7.6, -5.1, 5.1, 7.6]) lamps.push([vec(k * X, y, E - 0.42), vec(k * 6.4, y * 0.86, FLOOR + 0.6), Math.abs(y) > 6 ? "#7a5cff" : "#3f94ff"]);
    }
    for (const [at, to] of lamps) {
      const d = to.clone().sub(at).normalize();
      s.bar(at.clone().add(vec(0, 0, 0.24)), at.clone().addScaledVector(d, -0.05), 0.09, DARK, lit);
      s.bar(at.clone().addScaledVector(d, -0.16), at.clone().addScaledVector(d, 0.14), 0.19, DARK, lit);
    }
    this._glows(lamps);
    this._beams(lamps);
  }

  /** The lamps' lenses: round, soft, always facing you, all in one draw. */
  _glows(lamps) {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    g.setAttribute("aAt", new THREE.InstancedBufferAttribute(new Float32Array(lamps.flatMap(([a, b]) => a.clone().addScaledVector(b.clone().sub(a).normalize(), 0.16).toArray())), 3));
    g.setAttribute("aTone", new THREE.InstancedBufferAttribute(new Float32Array(lamps.flatMap(([, , c]) => new THREE.Color(c).toArray())), 3));
    const m = new THREE.Mesh(
      g,
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        uniforms: { uBuzz: uHall.buzz },
        vertexShader: `
          attribute vec3 aAt, aTone;
          varying vec2 vP;
          varying vec3 vTone;
          void main() {
            vP = position.xy;
            vTone = aTone;
            vec4 p = viewMatrix * vec4(aAt, 1.);
            p.xy += position.xy * .7;
            gl_Position = projectionMatrix * p;
          }`,
        fragmentShader: `
          precision highp float;
          varying vec2 vP;
          varying vec3 vTone;
          uniform float uBuzz;
          void main() {
            float d = length(vP);
            float core = smoothstep(.13, .08, d);
            float halo = pow(max(0., 1. - d), 3.);
            gl_FragColor = vec4((mix(vTone, vec3(1.), .75) * core * .9 + vTone * halo * .34) * (1. + uBuzz), 1.);
          }`,
      })
    );
    m.frustumCulled = false;
    this.group.add(m);
  }

  _beams(lamps) {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    const attr = (list, n) => new THREE.InstancedBufferAttribute(new Float32Array(list), n);
    g.setAttribute("aFrom", attr(lamps.flatMap(([a]) => a.toArray()), 3));
    g.setAttribute("aTo", attr(lamps.flatMap(([, b]) => b.toArray()), 3));
    g.setAttribute("aTone", attr(lamps.flatMap(([, , c], i) => [...new THREE.Color(c).toArray(), i * 2.4]), 4));
    const m = (this.beams = new THREE.Mesh(
      g,
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        uniforms: { uTime: uHall.time, uBuzz: uHall.buzz },
        vertexShader: `
          attribute vec3 aFrom, aTo;
          attribute vec4 aTone;
          uniform float uTime, uBuzz;
          varying vec2 vP;
          varying vec3 vTone;
          void main() {
            // Each lamp drifts, slowly; more when the hall comes alive.
            float t = uTime * (.16 + .05 * sin(aTone.w)) + aTone.w;
            vec3 to = aTo + vec3(sin(t), cos(t * .8 + 1.), 0.) * (.5 + uBuzz * .9);
            vec3 d = normalize(to - aFrom);
            float len = length(to - aFrom) * .96;
            vec3 p = aFrom + d * (.12 + len * position.y);
            vec3 side = normalize(cross(d, cameraPosition - p));
            gl_Position = projectionMatrix * viewMatrix * vec4(p + side * position.x * mix(.07, .72, position.y), 1.);
            vP = position.xy;
            vTone = aTone.rgb;
          }`,
        fragmentShader: `
          precision highp float;
          varying vec2 vP;
          varying vec3 vTone;
          uniform float uBuzz;
          void main() {
            float e = 1. - vP.x * vP.x;
            float a = e * e * pow(1. - vP.y, 1.35) * (.15 + .14 * uBuzz) * smoothstep(0., .02, vP.y);
            gl_FragColor = vec4(vTone * a, 1.);
          }`,
      })
    ));
    m.frustumCulled = false;
    m.renderOrder = 1;
    this.group.add(m);
  }

  /** The black drapes that close off the hall. */
  _walls() {
    const mat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      vertexShader: `
        varying vec3 vP;
        void main() { vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`,
      fragmentShader: `
        precision highp float;
        varying vec3 vP;
        void main() {
          float a = atan(vP.y, vP.x);
          float fold = .5 + .5 * sin(a * 170. + sin(a * 23.) * 2.);
          float h = clamp((vP.z + .5) / 8., 0., 1.);
          float up = pow(.5 + .5 * cos(a * 18.), 5.) * pow(1. - h, 2.4);
          vec3 tone = mix(vec3(.012, .05, .16), vec3(.055, .02, .16), .5 + .5 * sin(a * 2. + .6));
          vec3 c = vec3(.0028, .0036, .007) + tone * up * .55;
          gl_FragColor = vec4(c * (.45 + .55 * fold), 1.);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.shell.add(new THREE.Mesh(new THREE.CylinderGeometry(16.5, 16.5, 11, 64, 1, true).rotateX(Math.PI / 2).translate(0, 0, 4.4), mat));
  }

  /** The canopy over the table: diffuser panels in a black frame. */
  _canopy() {
    const { z, halfX: X, halfY: Y, cols, rows, gap } = CANOPY;
    const g = (this.canopy = new THREE.Group());
    const b = new Bake();
    const none = new THREE.Color(0, 0, 0);
    const dark = lin("#15161a", 0.7);
    const lit = lin("#8a867c", 0.55);
    const t = 0.1;
    /** Bright on the faces the panels can reach, black elsewhere. */
    const box = (x, y, zz, sx, sy, sz, inward) => b.add(new THREE.BoxGeometry(sx, sy, sz), none, vec(x, y, zz), 0, (p, n) => (inward(n) ? lit : dark));
    for (const s of [-1, 1]) {
      box(0, s * (Y + t / 2 + 0.01), z + 0.1, 2 * X + 2 * t, t, 0.26, (n) => n.y * s < -0.5);
      box(s * (X + t / 2 + 0.01), 0, z + 0.1, t, 2 * Y, 0.26, (n) => n.x * s < -0.5);
    }
    for (let i = 1; i < cols; i++) box(-X + (2 * X * i) / cols, 0, z + 0.03, gap * 2, 2 * Y, 0.05, (n) => n.z < 0.5);
    for (let i = 1; i < rows; i++) box(0, -Y + (2 * Y * i) / rows, z + 0.03, 2 * X, gap * 2, 0.05, (n) => n.z < 0.5);
    box(0, 0, z + 0.24, 2 * X, 2 * Y, 0.02, () => false);
    // Hanging wires.
    for (const x of [-X * 0.8, X * 0.8]) for (const y of [-Y, Y]) box(x, y, z + 2.2, 0.012, 0.012, 4, () => false);
    g.add(b.mesh());
    const panel = new THREE.Mesh(
      new THREE.PlaneGeometry(2 * X, 2 * Y).rotateX(Math.PI).translate(0, 0, z + 0.045),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(9, 8.7, 8.1) })
    );
    g.add(panel);
    this.shell.add(g);
  }

  /** The bloom a lens sees round everything bright, all in one draw. */
  _halos() {
    const pos = [];
    const col = [];
    const uv = [];
    const p = new THREE.Vector3();
    for (const [at, u, v, c] of this.halos)
      for (const [i, j] of [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]]) {
        p.copy(at).addScaledVector(u, i).addScaledVector(v, j);
        pos.push(p.x, p.y, p.z);
        col.push(c.r, c.g, c.b);
        uv.push(i, j);
      }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    const m = new THREE.Mesh(
      g,
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        uniforms: { uBuzz: uHall.buzz },
        vertexShader: `
          attribute vec3 color;
          varying vec2 vU;
          varying vec3 vC;
          void main() { vU = uv; vC = color; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`,
        fragmentShader: `
          precision highp float;
          varying vec2 vU;
          varying vec3 vC;
          uniform float uBuzz;
          void main() {
            vec2 e = max(1. - vU * vU, 0.);
            float a = e.x * e.y;
            gl_FragColor = vec4(vC * a * a * (1. + uBuzz * .8), 1.);
          }`,
      })
    );
    m.renderOrder = -2; // behind the crowd
    this.group.add(m);
    this.halos = null;
  }

  /** Haze under the canopy: two crossed soft sheets. */
  _haze() {
    const haze = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      uniforms: { uUnder },
      vertexShader: `varying vec2 vU; void main() { vU = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`,
      fragmentShader: `
        precision highp float;
        varying vec2 vU;
        uniform float uUnder;
        void main() {
          float x = abs(vU.x - .5) * 2.;
          float w = mix(1., .72, vU.y);
          float a = smoothstep(w, w - .5, x) * smoothstep(0., .5, vU.y) * .028;
          gl_FragColor = vec4(vec3(1., .96, .88) * a * uUnder, 1.);
        }`,
    });
    for (const [w, r] of [[5.4, 0], [2.6, Math.PI / 2]]) {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, CANOPY.z - 0.1).rotateX(Math.PI / 2), haze);
      m.position.z = CANOPY.z / 2 + 0.05;
      m.rotation.z = r;
      m.renderOrder = 8;
      this.group.add(m);
    }
  }

  /** Tip-up seats: one instanced draw. */
  seats(plan) {
    const b = new Bake();
    const none = new THREE.Color(0, 0, 0);
    // Seen from in front: a padded back, brighter along the top where the
    // lamps behind catch it, and the seat below. It looks along +x.
    const pad = (g, x, z, f) => b.add(g, none, vec(x, 0, z), 0, (p, n) => new THREE.Color(1, 1, 1).multiplyScalar(f(p, n)));
    const back = new THREE.BoxGeometry(0.09, 0.49, 0.52, 1, 4, 3);
    const p = back.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const y = p.getY(i) / 0.245;
      p.setX(i, p.getX(i) + 0.035 * y * y); // wraps round a little
      if (p.getZ(i) > 0.2) p.setZ(i, p.getZ(i) - 0.05 * y ** 4);
    }
    pad(back, -0.2, 0.7, (q, n) => (n.z > 0.5 ? 2.6 : 0.42 + 0.6 * (q.z - 0.44)) * (1 - 0.35 * (q.y / 0.245) ** 4));
    pad(new THREE.BoxGeometry(0.42, 0.46, 0.1), 0.04, 0.43, (q, n) => (n.z > 0.5 ? 1 : 0.45));
    pad(new THREE.BoxGeometry(0.08, 0.3, 0.4), 0, 0.2, () => 0.25);
    const m = new THREE.InstancedMesh(b.mesh().geometry, new THREE.MeshBasicMaterial({ vertexColors: true }), plan.length);
    const t = new THREE.Matrix4();
    const col = new THREE.Color();
    const cloth = lin("#33589c", 1);
    plan.forEach((s, i) => {
      t.makeRotationZ(s.face).setPosition(s.x, s.y, s.z);
      m.setMatrixAt(i, t);
      const l = light(vec(s.x, s.y, s.z + 0.7), vec(Math.cos(s.face) * 0.8, Math.sin(s.face) * 0.8, 0.6));
      m.setColorAt(i, col.setRGB(cloth.r * l[0], cloth.g * l[1], cloth.b * l[2]).multiplyScalar(0.95));
    });
    m.computeBoundingSphere();
    this.group.add(m);
    this.seatMesh = m;
  }

  /** @param {object|null} s { names, scores, frames, bestOf, active } */
  score(s) {
    const key = JSON.stringify(s);
    if (key === this.scoreKey) return false;
    this.scoreKey = key;
    paintScreen(this.screenTex, s);
    return true;
  }

  /** Where the players sit out: two tub chairs and a table with water. */
  _chairs() {
    const s = this.solid;
    const hide = lin("#4c5568", 1.25);
    const seam = lin("#8b93a4", 0.6);
    const wood = lin("#6b3a22", 0.8);
    // Its opening looks along -y until it is turned to face the table.
    const face = (way) => way + Math.PI / 2;
    // The shell of the chair: a padded wall turned part of the way round.
    const wall = [[0.27, 0.16], [0.27, 0.66], [0.285, 0.71], [0.315, 0.725], [0.345, 0.71], [0.36, 0.66], [0.345, 0.12], [0.27, 0.12]].map(([r, h]) => new THREE.Vector2(r, h));
    const tub = new THREE.LatheGeometry(wall, 22, Math.PI * 0.36, Math.PI * 1.28).rotateX(Math.PI / 2);
    for (const { x, y, way } of SEATS) {
      const at = vec(x, y, FLOOR);
      s.add(tub, hide, at, face(way));
      s.add(pillow(0.5, 0.5, 0.17, 0.07, 5), hide, vec(x + 0.04 * Math.cos(way), y + 0.04 * Math.sin(way), FLOOR + 0.4), face(way));
      s.add(new THREE.CylinderGeometry(0.035, 0.035, 0.12, 10).rotateX(Math.PI / 2), seam, vec(x, y, FLOOR + 0.08));
      s.add(new THREE.CylinderGeometry(0.25, 0.27, 0.03, 24).rotateX(Math.PI / 2), seam, vec(x, y, FLOOR + 0.015));
    }
    // A small table beside each, with water.
    const glass = lin("#a9c4d6", 0.7);
    for (const { x, y } of SEATS) {
      const t = vec(x - 0.66, y - 0.1 * Math.sign(y), FLOOR);
      s.add(new THREE.CylinderGeometry(0.2, 0.2, 0.026, 28).rotateX(Math.PI / 2), wood, t.clone().add(vec(0, 0, 0.56)));
      s.add(new THREE.CylinderGeometry(0.02, 0.02, 0.54, 10).rotateX(Math.PI / 2), seam, t.clone().add(vec(0, 0, 0.28)));
      s.add(new THREE.CylinderGeometry(0.14, 0.155, 0.022, 24).rotateX(Math.PI / 2), seam, t.clone().add(vec(0, 0, 0.011)));
      for (const [dx, dy, r, h] of [[-0.06, 0.05, 0.036, 0.22], [0.06, -0.04, 0.03, 0.12]])
        s.add(new THREE.CylinderGeometry(r, r * 0.88, h, 16).rotateX(Math.PI / 2), glass, t.clone().add(vec(dx, dy, 0.573 + h / 2)));
      s.add(pillow(0.13, 0.15, 0.03, 0.013, 3), lin("#e9e6df", 0.8), t.clone().add(vec(0.05, 0.09, 0.588)), 0.3);
    }
  }

  /** Two television cameras in the corners at the baulk end. */
  _cameras() {
    const s = this.solid;
    const body = lin("#4a505c", 0.7);
    for (const k of [-1, 1]) {
      const at = vec(-4.72, k * 3.72, FLOOR);
      const turn = Math.atan2(-at.y, -at.x);
      const put = (g, c, f, h, glow = null) => s.add(g, c, vec(at.x + Math.cos(turn) * f, at.y + Math.sin(turn) * f, FLOOR + h), turn, glow);
      put(new THREE.CylinderGeometry(0.3, 0.34, 0.12, 20).rotateX(Math.PI / 2), body, 0, 0.1);
      put(new THREE.CylinderGeometry(0.085, 0.11, 0.95, 16).rotateX(Math.PI / 2), body, 0, 0.6);
      put(pillow(0.16, 0.14, 0.14, 0.03, 3), DARK, 0, 1.13);
      put(pillow(0.44, 0.2, 0.25, 0.04, 3), body, -0.02, 1.32);
      put(new THREE.CylinderGeometry(0.085, 0.075, 0.24, 18).rotateZ(Math.PI / 2), DARK, 0.3, 1.32);
      put(pillow(0.14, 0.2, 0.13, 0.02, 3), DARK, -0.22, 1.5);
      put(new THREE.BoxGeometry(0.03, 0.05, 0.025), DARK, 0.18, 1.465, glowing("#ff2a1c", 0.7));
    }
  }

  /** Called every drawn frame: keep things out of the camera's way. */
  update(camera) {
    const high = camera.position.z > CANOPY.z - 0.14;
    this.canopy.visible = !high;
    uUnder.value = high ? 0 : 1;
  }
}
