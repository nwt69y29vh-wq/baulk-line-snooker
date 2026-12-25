/**
 * effects.js: a breath of chalk dust when tip meets ball. Purely cosmetic.
 */
import * as THREE from "../../vendor/three.min.js";

const N = 26;

export class Chalk {
  constructor() {
    const g = new THREE.BufferGeometry();
    this.pos = new THREE.BufferAttribute(new Float32Array(N * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.look = new THREE.BufferAttribute(new Float32Array(N * 2), 2).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute("position", this.pos);
    g.setAttribute("aLook", this.look); // size in metres, opacity
    this.uniforms = { uScale: { value: 1000 } };
    this.points = new THREE.Points(
      g,
      new THREE.ShaderMaterial({
        uniforms: this.uniforms,
        transparent: true,
        depthWrite: false,
        vertexShader: `
          attribute vec2 aLook;
          uniform float uScale;
          varying float vA;
          void main() {
            vA = aLook.y;
            vec4 p = viewMatrix * vec4(position, 1.);
            gl_PointSize = aLook.x * uScale / -p.z;
            gl_Position = projectionMatrix * p;
          }`,
        fragmentShader: `
          precision highp float;
          varying float vA;
          void main() {
            float d = length(gl_PointCoord - .5) * 2.;
            gl_FragColor = vec4(.62, .78, .92, vA * pow(max(0., 1. - d), 1.6));
          }`,
      })
    );
    this.points.frustumCulled = false;
    this.points.renderOrder = 6;
    this.points.visible = false;
    this.bits = Array.from({ length: N }, () => ({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, s: 0, a: 0 }));
    this.t = 9;
  }

  /** @param {number} k 0..1, how hard the ball was struck */
  puff(x, y, z, angle, k) {
    if (k < 0.12) return;
    this.t = 0;
    const r = () => Math.random() - 0.5;
    for (const b of this.bits) {
      const v = 0.1 + Math.random() * 0.5 * k;
      Object.assign(b, {
        x: x + r() * 0.014,
        y: y + r() * 0.014,
        z: z + r() * 0.006,
        vx: -Math.cos(angle) * v * 0.6 + r() * 0.35,
        vy: -Math.sin(angle) * v * 0.6 + r() * 0.35,
        vz: 0.05 + Math.random() * 0.22,
        s: 0.008 + Math.random() * 0.012,
        a: (0.05 + Math.random() * 0.13) * (0.35 + 0.65 * k),
      });
    }
  }

  /** @returns {boolean} still visible */
  update(dt) {
    this.t += dt;
    const live = this.t < 0.9;
    if (!live && !this.points.visible) return false;
    this.points.visible = live;
    const drag = Math.exp(-dt * 5);
    this.bits.forEach((b, i) => {
      b.vx *= drag;
      b.vy *= drag;
      b.vz = b.vz * drag - 0.12 * dt;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.z = Math.max(0.003, b.z + b.vz * dt);
      this.pos.setXYZ(i, b.x, b.y, b.z);
      this.look.setXY(i, b.s * (1 + this.t * 3.4), b.a * Math.max(0, 1 - this.t / 0.9));
    });
    this.pos.needsUpdate = this.look.needsUpdate = true;
    return true;
  }
}
