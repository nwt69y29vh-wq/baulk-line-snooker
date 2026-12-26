/** sky.js: the time of day and the weather: where the sun is, what colour the
 *  air is, the clouds, the floodlights and the rain. */
import * as THREE from "../../vendor/three.min.js";
import { clamp, mix } from "../core/vec.js";
import { light } from "./sprites.js";
import { noise } from "./textures.js";

const C = (h) => new THREE.Color(h);
const LOOK = {
  day: { sun: [0.72, 0.9, -0.46], sunCol: "#fff1dc", sunInt: 3.5, top: "#2f6fc0", mid: "#7fb2e2", low: "#cfe2ef", fill: 0.62, exposure: 0.98, crowd: 1.0, lamps: 0 },
  evening: { sun: [0.84, 0.46, -0.4], sunCol: "#ffc48c", sunInt: 5.2, top: "#40629f", mid: "#c99a8e", low: "#ffcb93", fill: 0.95, exposure: 1.16, crowd: 0.95, lamps: 0.35 },
  night: { sun: [0.5, 0.9, -0.42], sunCol: "#eef3ff", sunInt: 3.1, top: "#03060f", mid: "#080f20", low: "#141d33", fill: 0.42, exposure: 1.06, crowd: 0.62, lamps: 1 },
};
const AIR = {
  clear: { cloud: 0.24, dull: 0, haze: 0.25 },
  overcast: { cloud: 0.96, dull: 0.72, haze: 0.6 },
  humid: { cloud: 0.5, dull: 0.25, haze: 1.0 },
  windy: { cloud: 0.45, dull: 0.08, haze: 0.2, fast: 6 },
  rain: { cloud: 1, dull: 0.88, haze: 0.9 },
};

export function lookOf(time, weather, haze) {
  const l = LOOK[time];
  const a = AIR[weather];
  const night = time === "night";
  const grey = night ? C("#0c1017") : time === "evening" ? C("#8d8790") : C("#aeb6bf");
  const low = C(l.low).lerp(C(haze), night ? 0.02 : 0.25);
  return {
    dir: new THREE.Vector3(...l.sun).normalize(),
    sun: C(l.sunCol).lerp(C("#dfe6ee"), night ? 0 : a.dull * 0.7),
    power: l.sunInt * (night ? 1 - a.dull * 0.06 : 1 - a.dull * 0.74),
    top: C(l.top).lerp(grey, a.dull * 0.86),
    mid: C(l.mid).lerp(grey, a.dull * 0.82),
    low: low.lerp(grey.clone().lerp(C("#ffffff"), night ? 0 : 0.25), a.dull * 0.75),
    fill: l.fill * (night ? 1 : 1 + a.dull * 0.75),
    exposure: l.exposure * (night ? 1 : 1 - 0.12 * a.dull),
    crowd: l.crowd * (1 - 0.2 * a.dull),
    lamps: Math.max(l.lamps, a.dull > 0.8 ? 0.45 : 0),
    cloud: a.cloud, haze: a.haze, fast: a.fast || 1, night, dull: a.dull, rain: weather === "rain",
  };
}

const DOME = {
  vertexShader: "varying vec3 vD; void main() { vD = position; vec4 p = projectionMatrix * mat4(mat3(modelViewMatrix)) * vec4(position, 1.); gl_Position = p.xyww; }",
  fragmentShader: `
varying vec3 vD;
uniform vec3 uTop, uMid, uLow, uSun, uDir, uGround;
uniform float uCloud, uTime, uNight, uGlow;
uniform sampler2D uNoise;
void main() {
  vec3 d = normalize(vD);
  float h = max(d.y, 0.);
  vec3 c = mix(uLow, uMid, smoothstep(0., .16, h));
  c = mix(c, uTop, smoothstep(.1, .75, h));
  float s = max(dot(d, uDir), 0.);
  if (uNight < .5) c += uSun * (pow(s, 900.) * 6. + pow(s, 24.) * .16 + pow(s, 5.) * .07) * uGlow;
  if (d.y > .005) {
    vec2 q = d.xz / (d.y + .22);
    float n = texture2D(uNoise, q * .16 + uTime * .0012).r * .62 + texture2D(uNoise, q * .5 - uTime * .0017).r * .28 + texture2D(uNoise, q * 1.7).g * .1;
    float cover = smoothstep(.72 - uCloud * .42, .86 - uCloud * .3, n);
    float body = smoothstep(.4, .75, texture2D(uNoise, q * .16 + uTime * .0012 + uDir.xz * .02).r);
    vec3 cc = mix(vec3(.96), uMid * .72 + .12, body * (.45 + .4 * uCloud)) * mix(1., .09, uNight);
    cc = mix(cc, cc * (uSun * .5 + .6), .6 * (1. - uNight));
    c = mix(c, cc, cover * smoothstep(.0, .16, d.y) * .9);
  }
  if (uNight > .5) {
    vec2 g = floor(d.xz / (d.y + .4) * 190.);
    float r = fract(sin(dot(g, vec2(12.98, 78.2))) * 43758.5);
    c += step(.9975, r) * vec3(.5) * smoothstep(.1, .4, d.y) * (1. - uCloud);
  }
  if (d.y < 0.) c = mix(uLow, uGround, smoothstep(0., -.06, d.y));
  gl_FragColor = vec4(c, 1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`,
};

export class Sky {
  constructor(renderer, scene) {
    this.renderer = renderer;
    this.scene = scene;
    this.mat = new THREE.ShaderMaterial({
      ...DOME, side: THREE.BackSide, depthWrite: false, depthTest: true, fog: false,
      uniforms: { uTop: { value: C("#000") }, uMid: { value: C("#000") }, uLow: { value: C("#000") }, uSun: { value: C("#fff") }, uDir: { value: new THREE.Vector3(0, 1, 0) }, uGround: { value: C("#4c7a38") }, uCloud: { value: 0.3 }, uTime: { value: 0 }, uNight: { value: 0 }, uGlow: { value: 1 }, uNoise: { value: noise() } },
    });
    this.dome = new THREE.Mesh(new THREE.SphereGeometry(1, 40, 24), this.mat);
    this.dome.frustumCulled = false;
    this.dome.renderOrder = -10;
    scene.add(this.dome);
    this.sun = new THREE.DirectionalLight("#fff", 3);
    this.sun.castShadow = true;
    this.sun.shadow.bias = -0.0005;
    this.sun.shadow.normalBias = 0.025;
    scene.add(this.sun, this.sun.target);
    // a cool kick from the far side: other floodlights, or the open sky
    this.kick = new THREE.DirectionalLight("#bcd3ff", 0.5);
    this.kick.position.set(6, 7, -8);
    scene.add(this.kick);
    this.pm = new THREE.PMREMGenerator(renderer);
    this.rain = null;
  }
  set(look, grassColour) {
    this.look = look;
    const u = this.mat.uniforms;
    u.uTop.value.copy(look.top);
    u.uMid.value.copy(look.mid);
    u.uLow.value.copy(look.low);
    u.uSun.value.copy(look.sun);
    u.uDir.value.copy(look.dir);
    u.uCloud.value = look.cloud;
    u.uNight.value = look.night ? 1 : 0;
    u.uGlow.value = 1 - look.dull;
    u.uGround.value.set(grassColour).multiplyScalar(look.night ? 0.12 : 0.55);
    this.sun.color.copy(look.sun);
    this.sun.intensity = look.power;
    this.kick.intensity = look.night ? 1.15 : look.lamps * 0.6 + 0.12;
    this.kick.color.set(look.night ? "#dfe9ff" : "#bcd3ff");
    this.renderer.toneMappingExposure = look.exposure;
    // The same light for the players. Under a strong sun it is the sun that
    // models them; under cloud, or lights from all sides, the sky does.
    light.uSun.value.copy(look.sun).multiplyScalar(look.power / Math.PI);
    const sky = look.mid.clone().lerp(look.low, 0.5);
    const grey = sky.r * 0.3 + sky.g * 0.5 + sky.b * 0.2;
    sky.lerp(new THREE.Color(grey, grey, grey), 0.55).multiplyScalar(0.62 / Math.max(0.05, grey));
    light.uSky.value.copy(sky).multiplyScalar(look.night ? 0.5 : look.fill * (0.62 + 0.45 * look.dull));
    light.uTo.value.copy(look.dir);
    light.uDark.value = look.night ? 0.42 : 0.62 * (1 - look.dull * 0.75);
    // Light from the whole sky, taken from a picture of it.
    const env = new THREE.Scene();
    const m = this.mat.clone();
    m.uniforms.uNoise.value = noise();
    if (look.night) {
      // The bowl of light over a floodlit ground.
      m.uniforms.uTop.value = C("#39425a");
      m.uniforms.uMid.value = C("#5a6580");
      m.uniforms.uLow.value = C("#6d7688");
      m.uniforms.uNight.value = 0;
      m.uniforms.uGlow.value = 0;
      m.uniforms.uCloud.value = 0;
      m.uniforms.uGround.value.set(grassColour).multiplyScalar(0.4);
    }
    else for (const k of ["uTop", "uMid", "uLow"]) {
      // Stands and cloth soften the blue of an open sky.
      const c = (m.uniforms[k].value = m.uniforms[k].value.clone());
      const g = c.r * 0.3 + c.g * 0.5 + c.b * 0.2;
      c.lerp(new THREE.Color(g * 1.03, g, g * 0.98), 0.62);
    }
    const ball = new THREE.Mesh(new THREE.SphereGeometry(10, 24, 16), m);
    m.vertexShader = m.vertexShader.replace("p.xyww", "p");
    env.add(ball);
    const old = this.light;
    const tm = this.renderer.toneMapping;
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.light = this.pm.fromScene(env, 0, 0.1, 50);
    this.scene.environment = this.light.texture;
    this.renderer.toneMapping = tm;
    old?.dispose();
    m.dispose();
    ball.geometry.dispose();
    this.scene.environmentIntensity = look.fill * (look.night ? 1.05 : 0.95);
    const far = mix(1500, 420, look.haze);
    this.scene.fog = new THREE.Fog(look.low.clone().lerp(look.mid, 0.35), 60, far);
    this.wet(look.rain);
  }
  /** Streaks of rain round the camera. */
  wet(on) {
    if (!on) {
      if (this.rain) this.rain.visible = false;
      return;
    }
    if (!this.rain) {
      const n = 900;
      const p = new Float32Array(n * 6);
      const k = new Float32Array(n * 2);
      for (let i = 0; i < n; i++) {
        const [x, y, z] = [Math.random() * 16 - 8, Math.random() * 12, Math.random() * 16 - 8];
        p.set([x, y, z, x, y, z], i * 6);
        k.set([0, 1], i * 2);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.BufferAttribute(p, 3));
      g.setAttribute("end", new THREE.BufferAttribute(k, 1));
      const m = new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, uniforms: { uAt: { value: new THREE.Vector3() }, uTime: { value: 0 }, uCol: { value: new THREE.Color("#c4d0dc") } },
        vertexShader: `attribute float end; uniform vec3 uAt; uniform float uTime; varying float vA;
void main() { vec3 p = position; p.y = mod(p.y - uTime * 11., 12.); p.x += p.y * .06; vec3 o = mod(p - uAt + 8., vec3(16., 12., 16.)) - vec3(8., 0., 8.);
  vec3 w = vec3(uAt.x + o.x, p.y + uAt.y - 5. + end * .34, uAt.z + o.z); w.x += end * .02; vA = (1. - end) * .32; gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.); }`,
        fragmentShader: "uniform vec3 uCol; varying float vA; void main() { gl_FragColor = vec4(uCol, vA); }",
      });
      this.rain = new THREE.LineSegments(g, m);
      this.rain.frustumCulled = false;
      this.scene.add(this.rain);
    }
    this.rain.visible = true;
  }
  /** Follow the camera; keep the sharp shadows where the action is. */
  update(time, camera, focus, reach) {
    this.mat.uniforms.uTime.value = time * this.look.fast;
    const r = clamp(reach, 3, 30);
    const s = this.sun.shadow.camera;
    if (Math.abs(s.right - r) > 0.4) {
      s.left = s.bottom = -r;
      s.right = s.top = r;
      s.near = 1;
      s.far = 90;
      s.updateProjectionMatrix();
    }
    // Move in whole texels, or edges crawl.
    const step = (2 * r) / this.sun.shadow.mapSize.x;
    const q = (v) => Math.round(v / step) * step;
    const f = [q(focus[0]), 0, q(focus[2])];
    this.sun.target.position.set(...f);
    this.sun.position.set(f[0] + this.look.dir.x * 45, this.look.dir.y * 45, f[2] + this.look.dir.z * 45);
    this.sun.target.updateMatrixWorld();
    if (this.rain?.visible) {
      this.rain.material.uniforms.uAt.value.copy(camera.position);
      this.rain.material.uniforms.uTime.value = time;
    }
  }
}
