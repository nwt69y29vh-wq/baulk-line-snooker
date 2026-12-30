/**
 * guides.js: the aiming lines, the ghost ball and the in-hand marker.
 *
 * The white's line is as wide as the ball itself: a soft core between two fine
 * edges, so you can see exactly what it will touch. From the contact, two soft
 * lines run on: the object ball's to a pocket, a cushion or another ball, and
 * the white's as far as its first cushion or ball. Both grow fainter and finer
 * the further they go. Nothing is drawn after that, so there are no chains of
 * rebounds. The lines come from the real simulation, so they include squirt,
 * swerve, throw and screw.
 */
import * as THREE from "../../vendor/three.min.js";
import { POOL } from "../which.js";
import { BALL, TABLE, hexOf } from "../config.js";
import { POCKETS } from "../physics/geometry.js";
import { AFTER } from "../predict.js";

const { R } = BALL;
const MAX = 240;
const EDGE = 1.16; // half-width of the ribbon, in ball radii: room for a clean edge

/** Shared by every line: metres per CSS pixel at one metre. */
const uPixel = { value: 0.002 };
export const setGuidePixel = (v) => (uPixel.value = v);

/** A ribbon on the cloth that follows a list of points, one ball wide. */
class Ribbon {
  /**
   * @param {object} o z: height; px: least width in pixels; core: width of the
   *   soft middle, in balls; tube: draw the outline of the ball's path as well;
   *   fade: metres over which it fades, floor: how much is left after that;
   *   gone: metres at which nothing is left; taper: how much finer it gets
   */
  constructor({ z, px, core, tube = 0, alpha = 0.8, fade = 1, floor = 1, gone = 1e3, taper = 0 }) {
    this.z = z;
    this.base = { px, core, alpha, fade, floor, taper };
    const g = new THREE.BufferGeometry();
    const attr = (n) => new THREE.BufferAttribute(new Float32Array(MAX * 2 * n), n).setUsage(THREE.DynamicDrawUsage);
    this.pos = attr(3);
    this.dir = attr(2);
    this.along = attr(2);
    g.setAttribute("position", this.pos);
    g.setAttribute("aDir", this.dir);
    g.setAttribute("aAlong", this.along);
    const idx = [];
    for (let i = 0; i < MAX - 1; i++) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 2, i * 2 + 1, i * 2 + 3);
    g.setIndex(idx);
    const u = (value) => ({ value });
    this.uniforms = {
      uPixel,
      uPx: u(px),
      uCore: u(core),
      uTube: u(tube),
      uColour: u(new THREE.Color("#ffffff")),
      uLen: u(1), // where the ball's centre finishes
      uAlpha: u(alpha),
      uFade: u(new THREE.Vector4(fade, floor, gone, taper)),
      uSure: u(1e3), // beyond this the ball runs out of pace
    };
    this.mesh = new THREE.Mesh(
      g,
      new THREE.ShaderMaterial({
        uniforms: this.uniforms,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        vertexShader: `
          attribute vec2 aDir, aAlong;
          uniform float uPixel, uPx;
          uniform vec4 uFade;
          varying vec3 vAlong; // metres from the start, ball radii across, metres in a radius
          void main() {
            vec3 to = cameraPosition - position;
            float dist = length(to);
            // Seen edge-on, a line across the view needs more width.
            float flatness = mix(1., max(.22, to.z / dist), abs(dot(aDir, normalize(to.xy + 1e-5))));
            float r = ${R.toFixed(5)} * (1. - uFade.w * smoothstep(0., uFade.x * 2., aAlong.x));
            r = max(r, uPx * .5 * uPixel * dist / flatness);
            vAlong = vec3(aAlong.x, aAlong.y * ${EDGE.toFixed(2)}, r);
            gl_Position = projectionMatrix * viewMatrix * vec4(position.xy + aDir * aAlong.y * r * ${EDGE.toFixed(2)}, position.z, 1.);
          }`,
        fragmentShader: `
          precision highp float;
          varying vec3 vAlong;
          uniform vec3 uColour;
          uniform vec4 uFade;
          uniform float uLen, uAlpha, uSure, uCore, uTube;
          void main() {
            float x = vAlong.x;
            // Distance from the line of the ball's centre, in radii: round ends.
            float e = length(vec2(max(max(-x, x - uLen), 0.) / vAlong.z, vAlong.y));
            float w = max(fwidth(e), 1e-4);
            float soft = max(.16, w);
            float a = (1. - smoothstep(uCore - soft, uCore + soft, e)) * uAlpha;
            // The path the whole ball sweeps: a breath of light and a fine edge.
            float line = max(.045, w * .75);
            float rim = 1. - smoothstep(line * .5, line * .5 + w, abs(e - 1.));
            float veil = (1. - smoothstep(1. - w, 1., e)) * .1;
            a = max(a, uTube * max(rim * .62, veil)) * (1. - uTube * step(x, 0.));
            // Fainter the further it goes.
            float k = max(x, 0.);
            a *= mix(uFade.y, 1., exp(-k / uFade.x)) * (1. - smoothstep(uFade.z * .2, uFade.z, k));
            // Past where the ball would stop: dashes.
            float past = smoothstep(uSure - .01, uSure + .01, x);
            float beat = abs(fract((x - uSure) / .08) - .5) * 2.;
            float bw = min(.5, fwidth(x) / .04);
            a *= mix(1., .75 * mix(smoothstep(.4 - bw, .4 + bw, beat), .6, smoothstep(.2, .5, bw)), past);
            gl_FragColor = vec4(uColour, a);
            #include <colorspace_fragment>
          }`,
      })
    );
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 3;
    this.mesh.visible = false;
  }

  /**
   * @param {number} width   times the usual thickness
   * @param {number} fade    0 never fades, 0.5 as designed, 1 gone very soon
   * @param {number} bright  times the usual strength
   */
  style(width, fade, bright) {
    const { px, core, alpha, fade: far, floor } = this.base;
    const u = this.uniforms;
    u.uPx.value = px * width;
    u.uCore.value = Math.min(1.02, core * width);
    u.uAlpha.value = Math.min(1, alpha * bright);
    const k = fade * 2;
    u.uFade.value.x = far * 2 ** ((0.5 - fade) * 3);
    u.uFade.value.y = k < 1 ? 1 + (floor - 1) * k : floor * (2 - k) * (floor === 1 ? 0.5 + 0.5 * (2 - k) : 1);
  }

  set(list) {
    this.mesh.visible = false;
    let points = list.slice(0, MAX - 2);
    if (points.length < 2) return;
    // Room for the round ends.
    const on = (p, q) => {
      const d = Math.hypot(p.x - q.x, p.y - q.y) || 1;
      const k = (R * EDGE) / d;
      return { x: p.x + (p.x - q.x) * k, y: p.y + (p.y - q.y) * k };
    };
    points = [on(points[0], points[1]), ...points, on(points[points.length - 1], points[points.length - 2])];
    const n = points.length;
    this.mesh.visible = true;
    let u = -R * EDGE;
    for (let i = 0; i < n; i++) {
      const a = points[Math.max(0, i - 1)];
      const p = points[i];
      const b = points[Math.min(n - 1, i + 1)];
      let ix = p.x - a.x;
      let iy = p.y - a.y;
      const li = Math.hypot(ix, iy);
      let ox = b.x - p.x;
      let oy = b.y - p.y;
      const lo = Math.hypot(ox, oy);
      if (li) (ix /= li), (iy /= li);
      if (lo) (ox /= lo), (oy /= lo);
      let tx = ix + ox;
      let ty = iy + oy;
      const l = Math.hypot(tx, ty) || 1;
      tx /= l;
      ty /= l;
      // Widen the joint so a sharp turn keeps its thickness.
      const cos = li && lo ? Math.max(0.6, tx * ix + ty * iy) : 1;
      u += li;
      for (const k of [0, 1]) {
        const j = i * 2 + k;
        this.pos.setXYZ(j, p.x, p.y, this.z);
        this.dir.setXY(j, -ty / cos, tx / cos);
        this.along.setXY(j, u, k ? -1 : 1);
      }
    }
    this.uniforms.uLen.value = Math.max(u - R * EDGE, 1e-3);
    this.pos.needsUpdate = this.dir.needsUpdate = this.along.needsUpdate = true;
    this.mesh.geometry.setDrawRange(0, (n - 1) * 6);
  }
}

const flat = (color, opacity) =>
  new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });

/** See-through ball: just its bright rim. */
function ghostMaterial() {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { uColour: { value: new THREE.Color("#ffffff") } },
    vertexShader: `
      varying vec3 vN, vV;
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.);
        vN = normalize(position);
        vV = cameraPosition - w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: `
      precision highp float;
      varying vec3 vN, vV;
      uniform vec3 uColour;
      void main() {
        float f = 1. - max(dot(normalize(vN), normalize(vV)), 0.);
        gl_FragColor = vec4(uColour, .1 + .75 * f * f * f);
        #include <colorspace_fragment>
      }`,
  });
}

/** Line colour for a ball: its own colour, lifted so it reads on green. */
export function lineColour(id, target) {
  target.set(hexOf(id));
  const lift = (POOL ? { 2: 0.5, 4: 0.5, 6: 0.25, 7: 0.25, 0: 0.65 }[id % 8] : { 17: 0.5, 18: 0.3, 19: 0.32, 21: 0.6 }[id]) ?? 0.04;
  return target.lerp(WHITE, lift);
}
const WHITE = new THREE.Color("#ffffff");
const WARN = new THREE.Color("#ff9d7a");

export class Guides {
  constructor() {
    this.group = new THREE.Group();
    this.white = new Ribbon({ z: 0.0012, px: 11, core: 0.52, tube: 1, alpha: 0.82 }); // to the first contact
    this.object = new Ribbon({ z: 0.0018, px: 13, core: 0.64, alpha: 0.95, fade: 0.7, floor: 0.17, taper: 0.4 });
    this.after = new Ribbon({ z: 0.0015, px: 13, core: 0.6, alpha: 0.85, fade: 1.1, floor: 0.2, gone: AFTER, taper: 0.35 });

    const ring = (a, b, mat, z, order = 3) => {
      const m = new THREE.Mesh(new THREE.RingGeometry(a, b, 56), mat);
      m.position.z = z;
      m.renderOrder = order;
      return m;
    };
    this.ghost = new THREE.Mesh(new THREE.SphereGeometry(R, 32, 20), ghostMaterial());
    this.ghost.position.z = R;
    this.ghost.renderOrder = 4;

    this.hand = ring(R * 1.45, R * 1.75, flat(0x8fc4ff, 0.9), 0.0016);
    // Shaded half-disc that marks where the cue ball may be placed.
    const s = new THREE.Shape();
    if (POOL) {
      // Behind the head string.
      const [x, y] = [TABLE.baulkX + TABLE.HL, TABLE.HW];
      s.setFromPoints([[0, -y], [0, y], [-x, y], [-x, -y]].map(([a, b]) => new THREE.Vector2(a, b)));
    } else s.absarc(0, 0, TABLE.dRadius, Math.PI / 2, Math.PI * 1.5, false);
    this.dArea = new THREE.Mesh(new THREE.ShapeGeometry(s, 48), flat(0x9fd0ff, 0.13));
    this.dArea.position.set(TABLE.baulkX, 0, 0.0008);
    this.dArea.renderOrder = 2;

    // Four short arcs round the ball in line.
    this.mark = new THREE.Group();
    const arc = flat(0xffffff, 0.6);
    for (let i = 0; i < 4; i++) this.mark.add(new THREE.Mesh(new THREE.RingGeometry(R * 1.14, R * 1.34, 14, 1, (i * Math.PI) / 2 + 0.2, Math.PI / 2 - 0.4), arc));
    for (const m of this.mark.children) m.renderOrder = 3;
    this.mark.position.z = 0.0014;

    // The pocket that has been named: a gold ring laid round it.
    this.named = new THREE.Group();
    const r = 0.0595;
    this.named.add(ring(r + 0.004, r + 0.0125, flat(0xf0cf7a, 0.95), 0, 6), ring(r + 0.0125, r + 0.026, flat(0xf0cf7a, 0.22), 0, 6));
    for (const m of this.named.children) m.material.depthTest = false;
    this.named.visible = false;
    this.group.add(this.named);

    this.lines = [this.white, this.object, this.after];
    this.group.add(...this.lines.map((l) => l.mesh), this.ghost, this.mark, this.hand, this.dArea);
    this.coloured = this.ghosts = true;
    this.clear();
    this.setHand(null);
  }

  clear() {
    for (const l of this.lines) l.mesh.visible = false;
    this.ghost.visible = this.mark.visible = false;
  }

  /** @param {object} s settings: guideWidth, guideFade, guideBright, guideColour, ghost */
  configure(s) {
    for (const l of this.lines) l.style(s.guideWidth, s.guideFade, s.guideBright / 0.85);
    this.coloured = s.guideColour;
    this.ghosts = s.ghost;
  }

  /**
   * @param {object} p     output of Predictor.start(), or null
   * @param {boolean} warn the ball in line is not on
   */
  show(p, warn = false) {
    this.clear();
    if (!p) return;
    const colour = warn ? WARN : WHITE;
    this.white.uniforms.uColour.value.copy(colour);
    this.white.set(p.cue);
    if (!p.ghost) return;
    this.ghost.visible = this.ghosts;
    this.ghost.position.x = p.ghost.x;
    this.ghost.position.y = p.ghost.y;
    this.ghost.material.uniforms.uColour.value.copy(colour);
    // Where the object ball is going: to a pocket, a cushion or another ball.
    if (p.object) {
      this.mark.visible = this.ghosts;
      this.mark.position.x = p.object[0].x;
      this.mark.position.y = p.object[0].y;
      this.mark.rotation.z = Math.atan2(p.object[0].y - p.ghost.y, p.object[0].x - p.ghost.x);
      this.mark.children[0].material.color.copy(colour);
      if (this.coloured) lineColour(p.hit, this.object.uniforms.uColour.value);
      else this.object.uniforms.uColour.value.copy(WHITE);
      this.object.set(p.tail ? [...p.object, p.tail[1]] : p.object);
      let sure = 1e3;
      if (p.short) sure = p.object.reduce((d, q, i) => (i ? d + Math.hypot(q.x - p.object[i - 1].x, q.y - p.object[i - 1].y) : 0), 0);
      this.object.uniforms.uSure.value = sure;
    }
    // And the white, as far as the next thing it meets.
    if (p.after) this.after.set(p.after);
  }

  /** @param {number|null} id  the pocket named, @param {boolean} fixed  by hand */
  setCall(id, fixed = false) {
    this.named.visible = id !== null;
    if (id === null) return;
    const p = POCKETS[id];
    this.named.position.set(p.x, p.y, 0.046);
    this.named.children[1].material.opacity = fixed ? 0.5 : 0.2;
  }

  setHand(ball, showD = true) {
    this.hand.visible = !!ball;
    this.dArea.visible = !!ball && showD;
    if (ball) {
      this.hand.position.x = ball.x;
      this.hand.position.y = ball.y;
    }
  }
}
