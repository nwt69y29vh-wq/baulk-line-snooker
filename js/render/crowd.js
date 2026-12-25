/**
 * crowd.js: several hundred spectators in one draw call.
 *
 * Two dozen people were sculpted and lit offline (tools/crowd) and their
 * pictures come on two sheets: how each looks in the light from the table, in
 * five poses, and how the lamps behind catch their hair and shoulders. Each
 * spectator is one upright card. The shader picks the pose, dyes the clothes
 * and mixes the light for that seat, so neighbours never match and everyone
 * sits in the same light as the hall around them.
 */
import * as THREE from "../../vendor/three.min.js";
import { lin, pool, spill, uHall, wash } from "./venue.js";

const COLS = 12;
const PEOPLE = 24;
const POSES = 5; // sitting, sitting turned, hands apart, hands together, aghast
const ROWS = (PEOPLE * POSES) / COLS;
const CARD = { w: 0.8, h: 0.96, base: 0.41 }; // metres shown in one picture

let seed = 4242;
const rnd = () => {
  seed = (seed * 16807) % 2147483647;
  return seed / 2147483647;
};
const pick = (list) => list[Math.floor(rnd() * list.length)];

/** What people wear to an evening's snooker, mostly dark. */
const DYES = ["#1d2636", "#2c3442", "#7b2433", "#1f4f68", "#2f5740", "#5d626d", "#a9a499", "#22222c", "#6a5340", "#96653a", "#3a4f8f", "#c9c6bd", "#553a66", "#1a1e26", "#2a3644", "#8c3b2e", "#b78f3c", "#3f6f86", "#4b4f59", "#d8d6cf"];

/** Fetch both sheets. Resolves to textures, or to null if that fails. */
export function loadCrowd() {
  const loader = new THREE.TextureLoader();
  /** Some hosts only let a page draw with pictures it has fetched itself. */
  const fetched = async (url) => {
    const r = await fetch(url);
    if (!r.ok) throw new Error(`${url}: ${r.status}`);
    const local = URL.createObjectURL(await r.blob());
    return loader.loadAsync(local).finally(() => URL.revokeObjectURL(local));
  };
  const get = async (name) => {
    const url = new URL(`../../img/${name}`, import.meta.url).href;
    const t = await loader.loadAsync(url).catch(() => fetched(url));
    t.flipY = false;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.anisotropy = 2;
    return t;
  };
  return Promise.all([get("crowd.webp"), get("crowd-light.webp")]).catch(() => null);
}

export class Crowd {
  /** @param {object[]} plan  seats from venue.seatPlan() */
  constructor(plan) {
    const seats = plan.filter(() => rnd() > 0.06);
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute([-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    const n = seats.length;
    const at = new Float32Array(n * 4);
    const who = new Float32Array(n * 4);
    const dye = new Float32Array(n * 4);
    const rim = new Float32Array(n * 3);
    const recent = [];
    const dyes = DYES.map((c) => {
      // Dim light drains colour; then allow for the grey they were painted in.
      const d = lin(c);
      const grey = d.r * 0.3 + d.g * 0.55 + d.b * 0.15;
      return d.lerp(new THREE.Color(grey, grey, grey), 0.3).multiplyScalar(1 / 0.36);
    });
    seats.forEach((s, i) => {
      let k;
      do k = Math.floor(rnd() * PEOPLE);
      while (recent.includes(k)); // nobody sits near their double
      recent.push(k);
      if (recent.length > 9) recent.shift();
      at.set([s.x + (rnd() - 0.5) * 0.06, s.y + (rnd() - 0.5) * 0.06, s.z, s.face], i * 4);
      who.set([k, rnd(), rnd(), rnd()], i * 4); // person, rhythm, keenness, nerves
      // The table lights the front rows; further back the lamps take over.
      const c = pick(dyes);
      dye.set([c.r, c.g, c.b, (spill(s.x, s.y) * 0.95 + 0.014) * (0.8 + rnd() * 0.36)], i * 4);
      const w = wash(s.x, s.y);
      const b = (0.1 + pool(s.x, s.y) * 0.62) * (s.upper ? 0.75 : 1);
      rim.set(w.map((v) => v * b), i * 3);
    });
    const put = (name, list, size) => g.setAttribute(name, new THREE.InstancedBufferAttribute(list, size));
    put("aAt", at, 4);
    put("aWho", who, 4);
    put("aDye", dye, 4);
    put("aRim", rim, 3);
    this.uniforms = {
      uSheet: { value: null },
      uLight: { value: null },
      uTime: uHall.time,
      uBuzz: uHall.buzz,
      uClap: { value: 0 },
      uGasp: { value: 0 },
      uStand: { value: 0 },
    };
    this.mesh = new THREE.Mesh(
      g,
      new THREE.ShaderMaterial({
        uniforms: this.uniforms,
        transparent: true,
        premultipliedAlpha: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        vertexShader: `
          attribute vec4 aAt, aWho, aDye;
          attribute vec3 aRim;
          uniform float uTime, uClap, uGasp, uStand;
          varying vec2 vU;
          varying vec4 vDye;
          varying vec3 vLeft, vRight;
          void main() {
            vec2 to = normalize(cameraPosition.xy - aAt.xy);
            vec2 face = vec2(cos(aAt.w), sin(aAt.w));
            float side = face.x * to.y - face.y * to.x; // which way they look past you
            bool clapping = aWho.z < uClap;
            float pose = 0.;
            float mirror = aWho.y > .5 ? 1. : -1.;
            if (clapping) {
              float beat = fract(uTime * (3.2 + aWho.y * 1.4) + aWho.y * 9.);
              pose = beat < .42 ? 3. : 2.;
            } else if (aWho.w < uGasp) {
              pose = 4.;
            } else if (abs(side) > .4) {
              pose = 1.;
              mirror = side > 0. ? -1. : 1.;
            }
            float cell = aWho.x * ${POSES.toFixed(1)} + pose;
            vec2 corner = vec2(mod(cell, ${COLS.toFixed(1)}), floor(cell / ${COLS.toFixed(1)}));
            vec2 q = vec2(position.x * mirror + .5, 1. - position.y);
            vU = (corner + mix(vec2(.012), vec2(.988), q)) / vec2(${COLS.toFixed(1)}, ${ROWS.toFixed(1)});
            vDye = aDye;
            // White light from the far side of the hall on one shoulder, the
            // colour of the wash on the other.
            vec3 a = aRim;
            vec3 b = dot(aRim, vec3(.33)) * vec3(.62, .86, 1.15);
            vLeft = mirror > 0. ? a : b;
            vRight = mirror > 0. ? b : a;
            // Breathing, a slow shift of weight, a stir when something happens.
            float t = uTime * (.5 + aWho.y * .5) + aWho.y * 40.;
            float sway = (sin(t) * .006 + sin(t * .37) * .011 + sin(uTime * 5. + aWho.y * 60.) * .012 * uGasp) * position.y;
            float up = clapping ? sin(uTime * 7. + aWho.y * 20.) * .005 : 0.;
            // On their feet for something special.
            up += smoothstep(0., .25, uStand - aWho.w) * (.3 + aWho.y * .08);
            float k = .97 + aWho.w * .07;
            vec2 rt = vec2(-to.y, to.x);
            vec3 p = vec3(aAt.xy + rt * (position.x * ${CARD.w} * k + sway) + face * .12, aAt.z + ${CARD.base} + position.y * ${CARD.h} * k + up);
            // Nobody is ever seen from behind.
            if (dot(face, to) < .1) p.z = -90.;
            gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.);
          }`,
        fragmentShader: `
          precision highp float;
          uniform sampler2D uSheet, uLight;
          uniform float uBuzz;
          varying vec2 vU;
          varying vec4 vDye;
          varying vec3 vLeft, vRight;
          void main() {
            // A little soft: the lens is focused on the table.
            vec4 s = texture2D(uSheet, vU, .8);
            if (s.a < .03) discard;
            vec3 k = s.rgb / s.a;
            k *= k;
            vec3 l = texture2D(uLight, vU, .2).rgb / s.a;
            k *= mix(vec3(1.), vDye.rgb, min(l.g, 1.));
            k = mix(vec3(dot(k, vec3(.3, .55, .15))), k, .88);
            vec3 c = k * vDye.a * vec3(1., .95, .87) * (1. + .5 * uBuzz) + (l.r * l.r * vLeft + l.b * l.b * vRight) * (1. + uBuzz);
            gl_FragColor = vec4(c, 1.);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
            gl_FragColor = vec4(gl_FragColor.rgb * s.a, s.a);
          }`,
      })
    );
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -1;
    this.mesh.visible = false; // until the pictures are here
    this.clap = 0;
    this.gasp = 0;
    this.stand = 0;
    this.hold = 0;
    this.shock = 0;
    this.level = 0;
    this.time = 0;
    this.idle = 0;
    this.lively = true;
  }

  /** @param {THREE.Texture[]|null} sheets  from loadCrowd() */
  dress(sheets) {
    if (!sheets) return;
    [this.uniforms.uSheet.value, this.uniforms.uLight.value] = sheets;
    this.mesh.visible = true;
  }

  /** @param {number} level 0..1 how many clap, @param {number} seconds */
  applaud(level, seconds = 2.2) {
    this.level = Math.max(level, this.clap > 0.05 ? this.level : 0);
    this.hold = Math.max(this.hold, seconds);
    this.shock = 0;
  }
  /** A near miss or a foul: hands go to heads, and a stir runs round. */
  murmur(k = 1) {
    this.shock = Math.max(this.shock, 0.5 + k);
  }

  /** @returns {boolean} whether the hall needs drawing again */
  update(dt) {
    this.time += dt;
    this.hold = Math.max(0, this.hold - dt);
    this.shock = Math.max(0, this.shock - dt);
    const ease = (from, to, up, down) => {
      const v = from + (to - from) * Math.min(1, dt * (to > from ? up : down));
      return to === 0 && v < 0.012 ? 0 : v;
    };
    const special = this.hold > 0 && this.level > 0.9;
    this.clap = ease(this.clap, this.hold > 0 ? this.level : 0, 6, 1.6);
    this.gasp = ease(this.gasp, this.shock > 0 ? 0.45 : 0, 7, 2.2);
    this.stand = ease(this.stand, special ? 0.75 : 0, 1.6, 1.1);
    const u = this.uniforms;
    uHall.time.value = this.time % 1000;
    uHall.buzz.value = this.lively ? ease(uHall.buzz.value, special ? 1 : 0, 3, 0.9) : 0;
    u.uClap.value = this.clap;
    u.uGasp.value = this.gasp;
    u.uStand.value = this.stand;
    if (this.clap > 0 || this.gasp > 0 || this.stand > 0 || uHall.buzz.value > 0) return true;
    if (!this.lively) return false;
    // Nobody is doing much: a few updates a second are plenty.
    this.idle += dt;
    if (this.idle < 0.1) return false;
    this.idle = 0;
    return true;
  }
}
