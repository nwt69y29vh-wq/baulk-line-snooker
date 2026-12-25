/**
 * marks.js: what play leaves on the cloth. A sheet as big as the bed collects
 * chalk (red channel), polish where balls have skidded and run (green), and
 * fine dust (blue). Marks are only ever added, so the sheet costs nothing
 * until something new has happened. The list of marks is kept too, small
 * enough to save with a match.
 */
import * as THREE from "../../vendor/three.min.js";
import { TABLE } from "../config.js";

const { HL, HW } = TABLE;
/** Half-size of the sheet: a little beyond the cushion noses, for pockets. */
export const SHEET = { x: HL + 0.05, y: HW + 0.05 };
const BATCH = 160;
const MOST = 900; // marks remembered; older ones stay on the sheet until it is redrawn
/** Kinds of mark. */
export const SPOT = 0; // chalk pressed into the nap
export const SPECK = 1; // a crumb of chalk
export const HAZE = 2; // dust
export const SKID = 3; // a line where a ball slid or ran

export class Marks {
  constructor() {
    this.amount = { value: 1 };
    this.list = [];
    this.waiting = [];
    this.since = 0;
    this._sheet(2048);

    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0]), 3));
    g.setIndex([0, 1, 2, 2, 1, 3]);
    const put = (name, n) => {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(BATCH * n), n).setUsage(THREE.DynamicDrawUsage);
      g.setAttribute(name, a);
      return a;
    };
    this.at = put("aAt", 4); // x, y, half-length, half-width
    this.how = put("aHow", 4); // angle, kind, amount, a number of its own
    this.geometry = g;
    const mesh = new THREE.Mesh(
      g,
      new THREE.ShaderMaterial({
        transparent: true,
        depthTest: false,
        depthWrite: false,
        // Each mark covers what is left bare, so the sheet can fill but not overflow.
        blending: THREE.CustomBlending,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneMinusSrcColorFactor,
        vertexShader: `
          attribute vec4 aAt, aHow;
          varying vec2 vQ;
          varying vec3 vK;
          void main() {
            vQ = position.xy;
            vK = aHow.yzw;
            float c = cos(aHow.x), s = sin(aHow.x);
            vec2 p = position.xy * aAt.zw;
            p = aAt.xy + vec2(p.x * c - p.y * s, p.x * s + p.y * c);
            gl_Position = vec4(p / vec2(${SHEET.x.toFixed(4)}, ${SHEET.y.toFixed(4)}), 0., 1.);
          }`,
        fragmentShader: `
          precision highp float;
          varying vec2 vQ;
          varying vec3 vK;
          float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
          float noise(vec2 p) {
            vec2 i = floor(p), f = fract(p);
            f = f * f * (3. - 2. * f);
            return mix(mix(hash(i), hash(i + vec2(1., 0.)), f.x), mix(hash(i + vec2(0., 1.)), hash(i + 1.), f.x), f.y);
          }
          void main() {
            float r = length(vQ);
            float n = noise(vQ * 2.6 + vK.z * 37.);
            vec3 c = vec3(0.);
            if (vK.x < .5) c.r = (1. - smoothstep(.35, 1., r + (n - .5) * .7)) * (.55 + .6 * n);
            else if (vK.x < 1.5) c.r = 1. - smoothstep(.2, 1., r + (n - .5) * .5);
            else if (vK.x < 2.5) c.b = pow(max(0., 1. - r), 1.4) * (.5 + n) * (.6 + .8 * noise(vQ * 9. + vK.z * 11.));
            else c.g = (1. - smoothstep(.2, 1., abs(vQ.y))) * (1. - smoothstep(.8, 1., abs(vQ.x))) * (.6 + .6 * n);
            gl_FragColor = vec4(c * vK.y, 1.);
          }`,
      })
    );
    mesh.frustumCulled = false;
    this.scene = new THREE.Scene();
    this.scene.add(mesh);
    this.camera = new THREE.Camera();
  }

  _sheet(w) {
    this.target?.dispose();
    this.target = new THREE.WebGLRenderTarget(w, w / 2, { depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, anisotropy: 8 });
    (this.map ??= { value: null }).value = this.target.texture;
    this.fresh = true;
  }

  /** Smaller for weak devices. */
  detail(low) {
    const w = low ? 1024 : 2048;
    if (this.target.width === w) return;
    this._sheet(w);
    this.waiting = this.list.slice();
  }

  /** @param {number} kind SPOT..SKID, @param {number} long,wide half-sizes in metres */
  add(kind, x, y, long, wide = long, angle = 0, amount = 0.5) {
    if (Math.abs(x) > SHEET.x || Math.abs(y) > SHEET.y || amount < 0.01) return;
    const m = [kind, x, y, long, wide, angle, Math.min(1, amount), Math.random()];
    this.waiting.push(m);
    this.list.push(m);
    if (this.list.length > MOST) this.list.splice(0, this.list.length - MOST);
  }

  /** The table has been brushed. */
  clear() {
    this.list = [];
    this.waiting = [];
    this.fresh = true;
  }

  /** Small whole numbers, for a saved match. */
  save() {
    return this.list.map(([k, x, y, l, w, a, m]) => [k, x * 1e3, y * 1e3, l * 1e4, w * 1e4, a * 100, m * 100].map(Math.round)).flat();
  }
  load(list = []) {
    this.clear();
    for (let i = 0; i + 6 < list.length; i += 7) this.add(list[i], list[i + 1] / 1e3, list[i + 2] / 1e3, list[i + 3] / 1e4, list[i + 4] / 1e4, list[i + 5] / 100, list[i + 6] / 100);
  }

  /** True if there is something to draw; a few times a second at most. */
  due(dt) {
    this.since += dt;
    return this.fresh || (this.waiting.length > 0 && this.since > 0.15);
  }

  /** Put the waiting marks on the sheet. */
  draw(renderer) {
    this.since = 0;
    const was = renderer.autoClear;
    renderer.setRenderTarget(this.target);
    if (this.fresh) {
      const c = renderer.getClearColor(new THREE.Color());
      const a = renderer.getClearAlpha();
      renderer.setClearColor(0, 1);
      renderer.clear();
      renderer.setClearColor(c, a);
      this.fresh = false;
    }
    renderer.autoClear = false;
    do {
      const n = Math.min(BATCH, this.waiting.length);
      for (let i = 0; i < n; i++) {
        const [k, x, y, l, w, a, m, r] = this.waiting[i];
        this.at.setXYZW(i, x, y, l, w);
        this.how.setXYZW(i, a, k, m, r);
      }
      this.waiting.splice(0, n);
      this.at.needsUpdate = this.how.needsUpdate = true;
      this.geometry.instanceCount = n;
      renderer.render(this.scene, this.camera);
    } while (this.waiting.length);
    renderer.autoClear = was;
    renderer.setRenderTarget(null);
  }
}
