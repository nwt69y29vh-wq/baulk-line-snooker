/**
 * sprites.js: draws the players. Every player is a sequence of pictures made
 * beforehand by a path tracer (tools/sprites). A picture does not hold colours
 * but light: how much sun falls on each point in red, how much sky in blue. A
 * second sheet says what the point is: skin, shirt, pad, willow. Here the two
 * are put together with a team's colours and the light of the hour, so one set
 * of drawings serves every country, kit, skin and time of day.
 */
import * as THREE from "../../vendor/three.min.js";
import data from "./sprites-data.js";

const HERE = new URL("../../img/players/", import.meta.url).href;
export const NOTES = data;
const SIZES = Object.fromEntries(Object.values(data).map((n) => [n.sheet, n.size]));

/* ------------------------------------------------------------- the sheets */

/** Fetches sheets, keeps the ones in use on the graphics chip. */
export class Library {
  constructor(renderer) {
    this.renderer = renderer;
    this.room = 200; // megabytes of pictures to keep ready
    this.fine = 1; // less than 1 on phones that need the memory
    this.pins = new Set(); // sheets that must not go
    this.sheets = new Map();
    this.blobs = new Map();
    this.clock = 0;
  }
  blob(file) {
    if (!this.blobs.has(file)) {
      const p = fetch(HERE + file).then((r) => {
        if (!r.ok) throw new Error(`${file}: ${r.status}`);
        return r.blob();
      });
      p.catch(() => this.blobs.delete(file)); // a lost connection may come back
      this.blobs.set(file, p);
    }
    return this.blobs.get(file);
  }
  async picture(file, size = null) {
    const b = await this.blob(file);
    try {
      const o = { premultiplyAlpha: "none", colorSpaceConversion: "none" };
      if (size) Object.assign(o, { resizeWidth: Math.round(size[0] * this.fine), resizeHeight: Math.round(size[1] * this.fine), resizeQuality: "high" });
      return await createImageBitmap(b, o);
    } catch {
      const i = new Image();
      i.src = URL.createObjectURL(b);
      await i.decode();
      return i;
    }
  }
  /** Ask for a sheet; it is there when `ready` turns true. */
  want(name) {
    let s = this.sheets.get(name);
    if (!s) {
      s = { name, ready: false, used: this.clock, light: null, what: null, mb: 0 };
      s.done = Promise.all([this.picture(`${name}.webp`, this.fine < 1 ? SIZES[name] : null), this.picture(`${name}-id.webp`)])
        .then(([a, b]) => {
          if (this.sheets.get(name) !== s) return s;
          const tex = (im, o) => Object.assign(new THREE.Texture(im), { flipY: false, premultiplyAlpha: false, colorSpace: THREE.NoColorSpace, needsUpdate: true, ...o });
          s.light = tex(a, { minFilter: THREE.LinearMipmapLinearFilter, generateMipmaps: true, anisotropy: 2 });
          s.what = tex(b, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false, format: THREE.RedFormat, unpackAlignment: 1 });
          s.mb = (a.width * a.height * 5.4) / 1e6 + (b.width * b.height) / 1e6;
          // on to the chip now, not in the middle of a shot
          this.renderer.initTexture(s.light);
          this.renderer.initTexture(s.what);
          a.close?.();
          b.close?.();
          s.ready = true;
          this.prune();
          return s;
        })
        .catch((e) => {
          console.warn("sheet", name, e.message);
          this.sheets.delete(name);
          return s;
        });
      this.sheets.set(name, s);
    }
    s.used = this.clock;
    return s;
  }
  /** Ask for the sheets that some sequences are on. */
  need(...sequences) {
    for (const n of sequences) if (data[n]) this.want(data[n].sheet).used = this.clock + 200; // for the ball to come
    return Promise.all(sequences.filter((n) => data[n]).map((n) => this.want(data[n].sheet).done));
  }
  /** Once a picture, so that "lately" means something. */
  tick() {
    this.clock++;
  }
  prune() {
    const l = [...this.sheets.values()].filter((s) => s.ready && !this.pins.has(s.name)).sort((a, b) => a.used - b.used);
    let sum = l.reduce((t, s) => t + s.mb, 0);
    for (const s of l) {
      if (sum <= this.room) break;
      if (this.clock - s.used < 90) continue;
      sum -= s.mb;
      this.drop(s);
    }
  }
  drop(s) {
    this.sheets.delete(s.name);
    s.ready = false;
    s.light?.dispose();
    s.what?.dispose();
  }
  /** Quietly fetch the rest, so that it is there without a signal later. */
  async stock() {
    for (const f of new Set(Object.values(data).map((n) => n.sheet))) for (const e of ["", "-id"]) {
      await this.blob(`${f}${e}.webp`).catch(() => {});
      await new Promise((r) => setTimeout(r, 60));
    }
  }
}

/* ------------------------------------------------------------- the colours */

const C = (h) => new THREE.Color(h);
/** Colours for one player: 16 stuffs, then the second colour of each. */
export function palette(team, kit, who, role) {
  const k = team.kit;
  const w = kit === "whites";
  let c = { skin: who.skin, hair: who.hair, shoe: "#ecebe7", glove: "#eeece6", shell: k.shell, cap: k.shell, wood: "#dfb97f", sticker: team.accent, badge: k.trim };
  if (w) c = { ...c, shirt: "#eeebe2", trouser: "#e9e5d9", trim: "#eeebe2", pad: "#ebe7db", mitt: "#e4dfd1", mark: "#c9ccd2", side: "#e9e5d9", second: k.shirt };
  else c = { ...c, shirt: k.shirt, trouser: k.trouser, trim: k.trim, pad: k.shell, mitt: k.trim, mark: k.stripe, side: k.stripe, second: k.stripe };
  if (role === "umpire") c = { ...c, shirt: w ? "#f2f0ea" : "#c23a3f", trouser: "#1d2026", trim: w ? "#f2f0ea" : "#1d2026", cap: "#f1eee4", shoe: "#24262c", mark: w ? "#f2f0ea" : "#c23a3f", side: "#1d2026", second: "#24262c" };
  if (role === "white hat") c.cap = w ? "#f1eee4" : k.shell;
  const a = [c.skin, c.shirt, c.trouser, c.shoe, "#8f9096", c.hair, "#f2efea", c.trim, c.pad, c.glove, c.shell, "#b4b8be", c.cap, "#23262e", c.wood, c.mitt];
  const b = [c.hair, c.mark, c.side, c.second, "#8f9096", c.hair, "#1b0f0a", c.trim, c.pad, c.second, c.badge, "#b4b8be", c.cap, "#23262e", c.sticker, c.second];
  return [...a, ...b].map(C);
}

/* ------------------------------------------------------------- the drawing */

const SHAPE = `
uniform vec4 uBox; uniform vec3 uAt; uniform float uScale;
varying vec2 vM;`;
const PICK = `
varying vec2 vM;
uniform sampler2D uLight;
uniform vec4 uR0, uR1; uniform vec2 uO0, uO1; uniform vec2 uSize; uniform float uPpm, uMix, uFlip;
// from metres round the feet to a place on the sheet; w is 1 inside the picture
vec3 spot(vec4 r, vec2 o) {
  vec2 p = o + vec2(vM.x * uFlip, -vM.y) * uPpm;
  float in_ = step(0., p.x) * step(p.x, r.z) * step(0., p.y) * step(p.y, r.w);
  return vec3(r.xy + clamp(p, vec2(.5), r.zw - .5), in_);
}`;
const BODY = {
  vertexShader: `${SHAPE}
uniform float uNear;
#include <fog_pars_vertex>
void main() {
  vec2 q = position.xy + .5;
  vM = vec2(mix(uBox.x, uBox.z, q.x), mix(uBox.y, uBox.w, q.y));
  vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  vec4 mvPosition = viewMatrix * vec4(uAt + (right * vM.x + up * vM.y) * uScale, 1.);
  gl_Position = projectionMatrix * mvPosition;
  // as deep as somebody standing on the spot, not as a leaning card; what is
  // drawn below the spot is a foot on the ground nearer to us
  vec3 back = vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]);
  vec3 step_ = normalize(vec3(back.x, 0., back.z)) * max(0., -vM.y) / max(back.y, .06);
  vec4 d = projectionMatrix * (viewMatrix * vec4(uAt + (right * vM.x + step_ + vec3(0., max(vM.y, .03), 0.)) * uScale, 1.) + vec4(0., 0., uNear, 0.));
  gl_Position.z = d.z / d.w * gl_Position.w;
  #include <fog_vertex>
}`,
  fragmentShader: `${PICK}
uniform sampler2D uWhat; uniform vec3 uPal[32]; uniform vec3 uSun, uSky; uniform float uFade;
#include <fog_pars_fragment>
vec4 one(vec3 s) {
  vec4 L = texture2D(uLight, s.xy / uSize);
  float a = L.a * s.z;
  if (a < .012) return vec4(0.);
  // colour, blended between the four nearest points of the half-size sheet
  ivec2 top = textureSize(uWhat, 0) - 1;
  vec2 h = s.xy / uSize * vec2(top + 1) - .5; ivec2 i = ivec2(floor(h)); vec2 f = h - vec2(i);
  vec3 base = vec3(0.); float skin = 0.;
  for (int k = 0; k < 4; k++) {
    ivec2 o = ivec2(k & 1, k >> 1);
    int id = int(texelFetch(uWhat, clamp(i + o, ivec2(0), top), 0).r * 255. + .5);
    float w = (o.x == 1 ? f.x : 1. - f.x) * (o.y == 1 ? f.y : 1. - f.y);
    int part = id & 15;
    base += w * mix(uPal[part], uPal[part + 16], float(id >> 4) / 15.);
    if (part == 0) skin += w;
  }
  vec3 l = pow(L.rgb, vec3(2.2)) * 2.;
  float K = l.r, F = l.b;
  // light bleeds red under skin where the shade begins
  vec3 key = mix(vec3(min(K, 1.)), pow(vec3(min(K, 1.) + .001), vec3(.82, 1.04, 1.12)), skin * .8);
  vec3 c = base * (key * uSun + F * uSky) + max(K - 1., 0.) * .32 * uSun;
  return vec4(c * a, a);
}
void main() {
  vec4 c = one(spot(uR0, uO0));
  if (uMix > .004) c = mix(c, one(spot(uR1, uO1)), uMix);
  if (c.a < .02) discard;
  gl_FragColor = vec4(c.rgb / c.a, c.a * uFade);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}`,
};
/** The same silhouette laid along the ground, softer the further it falls. */
const SHADE = {
  vertexShader: `${SHAPE}
uniform vec3 uTo; uniform float uSide;
void main() {
  vec2 q = position.xy + .5;
  vM = vec2(mix(uBox.x, uBox.z, q.x), mix(uBox.y, uBox.w, q.y));
  vec2 h = normalize(uTo.xz);
  vec3 across = vec3(h.y, 0., -h.x) * uSide;
  float far = max(vM.y, -.06) / max(uTo.y / length(uTo.xz), .18);
  vec3 p = uAt * vec3(1., 0., 1.) + (across * vM.x - vec3(h.x, 0., h.y) * far) * uScale;
  p.y = .011;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.);
}`,
  fragmentShader: `${PICK}
uniform float uDark;
void main() {
  vec3 s = spot(uR0, uO0);
  float lod = clamp(1.2 + vM.y * 1.1, 1., 3.2);
  float a = textureLod(uLight, s.xy / uSize, lod).a * s.z;
  float edge = smoothstep(-.03, .05, vM.y);
  gl_FragColor = vec4(0., .004, .012, a * uDark * edge * mix(1., .72, clamp(vM.y * .5, 0., 1.)));
}`,
};
const QUAD = new THREE.PlaneGeometry(1, 1);

/** Light for the sprites, shared by all of them. */
export const light = { uSun: { value: C("#fff") }, uSky: { value: C("#888") }, uTo: { value: new THREE.Vector3(0.5, 0.8, -0.4) }, uDark: { value: 0.5 } };

/** One player: a place, a palette, and whichever picture is showing. */
export class Figure {
  constructor(parent, library, colours, { shadow = true } = {}) {
    this.library = library;
    this.at = [0, 0, 0];
    this.yaw = 0;
    this.scale = 1;
    const u = (this.u = {
      ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
      uBox: { value: new THREE.Vector4() }, uAt: { value: new THREE.Vector3() }, uScale: { value: 1 }, uNear: { value: 0.35 },
      uLight: { value: null }, uWhat: { value: null }, uR0: { value: new THREE.Vector4() }, uR1: { value: new THREE.Vector4() }, uO0: { value: new THREE.Vector2() }, uO1: { value: new THREE.Vector2() },
      uSize: { value: new THREE.Vector2(1, 1) }, uPpm: { value: 1 }, uMix: { value: 0 }, uFlip: { value: 1 }, uPal: { value: colours }, uFade: { value: 1 }, uSide: { value: 1 }, ...light,
    });
    this.body = new THREE.Mesh(QUAD, new THREE.ShaderMaterial({ ...BODY, uniforms: u, transparent: true, fog: true }));
    this.shade = shadow ? new THREE.Mesh(QUAD, new THREE.ShaderMaterial({ ...SHADE, uniforms: u, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6 })) : null;
    for (const m of [this.body, this.shade]) {
      if (!m) continue;
      m.frustumCulled = false;
      m.visible = false;
      parent.add(m);
    }
    if (this.shade) this.shade.renderOrder = 3;
    this.body.renderOrder = 5;
    this.showing = null;
    this.hidden = false;
  }
  /**
   * Show a sequence at a moment.
   * @param {string} name  a key of NOTES   @param t  seconds (or, for loops, seconds round)
   * @returns false if its sheet has not arrived
   */
  show(name, t, { flip = 1, fade = 1, blend = true } = {}) {
    const n = data[name];
    const s = n && this.library.want(n.sheet);
    if (!s?.ready || this.hidden) {
      this.body.visible = false;
      if (this.shade) this.shade.visible = false;
      this.showing = null;
      return !!s?.ready;
    }
    const T = n.t;
    let i = 0;
    let j = 0;
    let k = 0;
    if (n.loop) {
      const q = (((t / n.loop) % 1) + 1) % 1;
      while (i < T.length - 1 && T[i + 1] <= q) i++;
      j = (i + 1) % T.length;
      k = (q - T[i]) / ((j ? T[j] : 1) - T[i]);
    } else {
      while (i < T.length - 1 && T[i + 1] <= t) i++;
      j = Math.min(T.length - 1, i + 1);
      k = j > i ? Math.min(1, Math.max(0, (t - T[i]) / (T[j] - T[i]))) : 0;
    }
    if (!blend) k = k > 0.5 ? 1 : 0;
    const u = this.u;
    const [a, b] = [n.f[i], n.f[j]];
    u.uLight.value = s.light;
    u.uWhat.value = s.what;
    u.uSize.value.set(...n.size);
    u.uPpm.value = n.ppm;
    u.uR0.value.set(...a.slice(0, 4));
    u.uO0.value.set(a[4], a[5]);
    u.uR1.value.set(...b.slice(0, 4));
    u.uO1.value.set(b[4], b[5]);
    // mostly one picture or the other: two at once is only for the change
    const e = Math.min(1, Math.max(0, (k - 0.5) * 4 + 0.5));
    u.uMix.value = e;
    u.uFlip.value = flip;
    u.uFade.value = fade;
    // a card that covers both, in metres round the feet
    let [x0, x1] = [Math.min(-a[4], -b[4]) / n.ppm, Math.max(a[2] - a[4], b[2] - b[4]) / n.ppm];
    if (flip < 0) [x0, x1] = [-x1, -x0];
    u.uBox.value.set(x0, Math.min(a[5] - a[3], b[5] - b[3]) / n.ppm, x1, Math.max(a[5], b[5]) / n.ppm);
    u.uAt.value.set(...this.at);
    u.uScale.value = this.scale;
    this.body.position.set(...this.at); // for drawing the far ones first
    this.body.visible = fade > 0.01;
    if (this.shade) this.shade.visible = fade > 0.5;
    this.showing = { name, i: k > 0.5 ? j : i, note: n };
    return true;
  }
  hide() {
    this.body.visible = false;
    if (this.shade) this.shade.visible = false;
    this.showing = null;
  }
  /** Which of the five drawn sides faces the camera, and is it mirrored? */
  side(camera) {
    const [dx, dz] = [camera.position.x - this.at[0], camera.position.z - this.at[2]];
    const [s, c] = [Math.sin(this.yaw), Math.cos(this.yaw)];
    // camera in the figure's own terms: ahead, and to its left
    const a = Math.atan2(dx * c - dz * s, dx * s + dz * c);
    return { dir: Math.min(180, Math.round(Math.abs(a) / (Math.PI / 4)) * 45), flip: a < -0.02 ? -1 : 1, angle: Math.abs(a) };
  }
  colours(p) {
    this.u.uPal.value = p;
  }
  dispose() {
    for (const m of [this.body, this.shade]) {
      if (!m) continue;
      m.material.dispose();
      m.removeFromParent();
    }
  }
}
