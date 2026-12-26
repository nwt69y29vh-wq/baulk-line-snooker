/**
 * sprites.js: draws the players. Every player is a sequence of pictures made
 * beforehand by a path tracer (tools/sprites). A picture does not hold colours
 * but light: how much sun falls on each point in red, how much sky in blue. A
 * second sheet says what the point is: skin, shirt, pad, willow. Here the two
 * are put together with a team's colours and the light of the hour, so one set
 * of drawings serves every country, kit, skin and time of day.
 *
 * A third, small sheet says where each point goes by the next picture and where
 * it was in the one before. Between two pictures both are bent along that way
 * and meet, so he moves at whatever rate the screen shows, in slow motion too.
 * A bat turns too far for that: it is lifted out of both and swung along its arc.
 */
import * as THREE from "../../vendor/three.min.js";
import data from "./sprites-data.js";

const HERE = new URL("../../img/players/", import.meta.url).href;
export const NOTES = data;
const SIZES = Object.fromEntries(Object.values(data).map((n) => [n.sheet, n.size]));

/* ------------------------------------------------------------- the sheets */

const tex = (im, o) => Object.assign(new THREE.Texture(im), { flipY: false, premultiplyAlpha: false, colorSpace: THREE.NoColorSpace, needsUpdate: true, ...o });
const LIGHT = { minFilter: THREE.LinearMipmapLinearFilter, generateMipmaps: true, anisotropy: 2 };

/** Fetches sheets, keeps the ones in use on the graphics chip. */
export class Library {
  constructor(renderer) {
    this.renderer = renderer;
    this.room = 200; // megabytes of pictures to keep ready
    this.fine = 1; // less than 1 on phones that need the memory
    this.loose = 1; // for the strokes that might be played, of which there are many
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
  /** How large to keep a sheet, as a share of how it was drawn. */
  share(name) {
    return name.startsWith("s_") ? this.loose : this.fine;
  }
  async picture(file, size = null, k = 1) {
    const b = await this.blob(file);
    try {
      const o = { premultiplyAlpha: "none", colorSpaceConversion: "none" };
      if (size && k < 1) Object.assign(o, { resizeWidth: Math.round(size[0] * k), resizeHeight: Math.round(size[1] * k), resizeQuality: "high" });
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
      s = { name, ready: false, used: this.clock, light: null, what: null, flow: null, mb: 0 };
      s.done = Promise.all([this.picture(`${name}.webp`, SIZES[name], this.share(name)), this.picture(`${name}-id.webp`), this.picture(`${name}-go.webp`)])
        .then(([a, b, g]) => {
          if (this.sheets.get(name) !== s) return s;
          s.light = tex(a, LIGHT);
          s.what = tex(b, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false, format: THREE.RedFormat, unpackAlignment: 1 });
          s.flow = tex(g, { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false, format: THREE.RGFormat, unpackAlignment: 1 });
          s.small = (b.width * b.height + 2 * g.width * g.height) / 1e6;
          s.mb = (a.width * a.height * 5.4) / 1e6 + s.small;
          // on to the chip now, not in the middle of a shot
          this.renderer.initTexture(s.light);
          this.renderer.initTexture(s.what);
          this.renderer.initTexture(s.flow);
          g.close?.();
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
  /** This one will be seen close up: get it as it was drawn. */
  async sharpen(...sequences) {
    for (const n of sequences) {
      const name = data[n]?.sheet;
      if (!name || this.share(name) >= this.fine) continue;
      const s = await this.want(name).done;
      if (!s?.ready || s.sharp) continue;
      s.sharp = true;
      const a = await this.picture(`${name}.webp`, SIZES[name], this.fine).catch(() => null);
      if (!a || this.sheets.get(name) !== s) continue;
      const light = tex(a, LIGHT);
      s.mb = (a.width * a.height * 5.4) / 1e6 + s.small;
      this.renderer.initTexture(light);
      a.close?.();
      const old = s.light;
      s.light = light;
      requestAnimationFrame(() => old.dispose());
      this.prune();
    }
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
    s.flow?.dispose();
  }
  /** Quietly fetch the rest, so that it is there without a signal later. */
  async stock() {
    for (const f of new Set(Object.values(data).map((n) => n.sheet))) for (const e of ["", "-id", "-go"]) {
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
uniform sampler2D uFlow;
uniform vec4 uR0, uR1; uniform vec2 uO0, uO1; uniform vec2 uSize; uniform float uPpm, uMix, uFlip, uMost, uLean, uRise;
// how a point of a picture moves: part 0. on to the next, .5 back to the last
vec2 flow(vec4 r, vec2 p, float part) {
  vec2 at = (r.xy + clamp(p, vec2(4.), max(r.zw - 4., vec2(4.)))) / uSize;
  vec2 e = (texture2D(uFlow, vec2(at.x, at.y * .5 + part)).rg * 255. - 128.) / 126.;
  return sign(e) * e * e * uMost;
}
vec2 here() {
  // reaching for the ball, he leans, stretches or crouches a little over feet
  // that stay where they are
  vec2 q = vM - vec2(uLean, uRise) * smoothstep(.05, .95, vM.y);
  return vec2(q.x * uFlip, q.y);
}
// from metres round the feet to a place on the sheet, looking for the point
// that will have come here; then 1 inside the picture, and how sure that is
vec4 spot(vec4 r, vec2 o, float k, float part) {
  vec2 q = here();
  vec2 p0 = o + vec2(q.x, -q.y) * uPpm;
  vec2 p = p0;
  float sure = 1.;
  if (k > .01) {
    vec2 f = vec2(0.);
    for (int i = 0; i < 4; i++) { p = p0 - k * f; f = flow(r, p, part); }
    sure = 1. - smoothstep(.02, .06, length(p + k * f - p0) / uPpm);
  }
  float in_ = step(0., p.x) * step(p.x, r.z) * step(0., p.y) * step(p.y, r.w);
  return vec4(r.xy + clamp(p, vec2(.5), r.zw - .5), in_, sure);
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
uniform vec4 uBat, uBatA, uBatB; uniform float uSwings;
#include <fog_pars_fragment>
// the colour at a place on the sheet; bat and hand: how much of it is that
vec4 one(vec3 s, out float bat, out float hand) {
  bat = 0.; hand = 0.;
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
    if (part > 12 && part < 15) bat += w;
    if (part == 9) hand += w;
  }
  vec3 l = pow(L.rgb, vec3(2.2)) * 2.;
  float K = l.r, F = l.b;
  // light bleeds red under skin where the shade begins
  vec3 key = mix(vec3(min(K, 1.)), pow(vec3(min(K, 1.) + .001), vec3(.82, 1.04, 1.12)), skin * .8);
  vec3 c = base * (key * uSun + F * uSky) + max(K - 1., 0.) * .32 * uSun;
  return vec4(c * a, a);
}
// the bat of one picture, turned to where it is between the two
vec4 blade(vec4 was, vec4 r, vec2 o) {
  vec2 m = here() - uBat.xy;
  vec2 x = uBat.zw - uBat.xy, y = was.zw - was.xy;
  float l = max(length(x), .02);
  vec2 ux = x / l, uy = y / max(length(y), .02);
  float s = dot(m, ux) / l, a = dot(m, vec2(-ux.y, ux.x));
  if (s < -.06 || s > 1.08 || abs(a) > .12) return vec4(0.);
  vec2 q = was.xy + y * s + vec2(-uy.y, uy.x) * a;
  vec2 p = o + vec2(q.x, -q.y) * uPpm;
  if (p.x < 0. || p.y < 0. || p.x > r.z || p.y > r.w) return vec4(0.);
  float bat, hand;
  vec4 c = one(vec3(r.xy + clamp(p, vec2(.5), r.zw - .5), 1.), bat, hand);
  return c * smoothstep(.25, .6, bat);
}
void main() {
  float ba, bb, ha, hb;
  // each is bent all the way, and one gives way to the other round the middle
  float e = smoothstep(.2, .8, uMix);
  vec4 sa = spot(uR0, uO0, uMix, 0.);
  vec4 c = one(sa.xyz, ba, ha);
  if (uMix > .01) {
    vec4 sb = spot(uR1, uO1, 1. - uMix, .5);
    vec4 d = one(sb.xyz, bb, hb);
    // what the bat hides in one picture is taken from the other
    float wa = (1. - e) * sa.w, wb = e * sb.w;
    if (uSwings > .5) { wa *= 1.001 - ba; wb *= 1.001 - bb; }
    float w = wa + wb;
    c = w > .002 ? (c * wa + d * wb) / w : (uSwings > .5 ? vec4(0.) : mix(c, d, e));
    if (uSwings > .5) {
      float hands = w > .002 ? (ha * wa + hb * wb) / w * c.a : 0.;
      vec4 b = mix(blade(uBatA, uR0, uO0), blade(uBatB, uR1, uO1), e);
      vec4 over = b + c * (1. - b.a);
      c = mix(over, c + b * (1. - c.a), smoothstep(.3, .7, hands));
    }
  }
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
  vec3 s = spot(uR0, uO0, uMix, 0.).xyz;
  float lod = clamp(1.2 + vM.y * 1.1, 1., 3.2);
  float a = textureLod(uLight, s.xy / uSize, lod).a * s.z;
  float edge = smoothstep(-.03, .05, vM.y);
  gl_FragColor = vec4(0., .004, .012, a * uDark * edge * mix(1., .72, clamp(vM.y * .5, 0., 1.)));
}`,
};
/** A stick between two places: its near end goes straight, the rest turns. */
function turned(p, q, k) {
  const [ax, ay, bx, by] = [p[2] - p[0], p[3] - p[1], q[2] - q[0], q[3] - q[1]];
  const a = Math.atan2(ay, ax);
  const b = a + Math.atan2(ax * by - ay * bx, ax * bx + ay * by) * k;
  const l = Math.hypot(ax, ay) * (1 - k) + Math.hypot(bx, by) * k;
  const [x, y] = [p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k];
  return [x, y, x + Math.cos(b) * l, y + Math.sin(b) * l];
}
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
      uSize: { value: new THREE.Vector2(1, 1) }, uPpm: { value: 1 }, uMix: { value: 0 }, uFlip: { value: 1 }, uFlow: { value: null }, uMost: { value: 1 }, uLean: { value: 0 }, uRise: { value: 0 }, uBat: { value: new THREE.Vector4() }, uBatA: { value: new THREE.Vector4() }, uBatB: { value: new THREE.Vector4() }, uSwings: { value: 0 }, uPal: { value: colours }, uFade: { value: 1 }, uSide: { value: 1 }, ...light,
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
  show(name, t, { flip = 1, fade = 1, lean = 0, rise = 0 } = {}) {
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
    const u = this.u;
    const [a, b] = [n.f[i], n.f[j]];
    u.uLight.value = s.light;
    u.uWhat.value = s.what;
    u.uFlow.value = s.flow;
    u.uMost.value = n.most;
    u.uLean.value = lean;
    u.uRise.value = rise;
    u.uSize.value.set(...n.size);
    u.uPpm.value = n.ppm;
    u.uR0.value.set(...a.slice(0, 4));
    u.uO0.value.set(a[4], a[5]);
    u.uR1.value.set(...b.slice(0, 4));
    u.uO1.value.set(b[4], b[5]);
    u.uMix.value = k;
    u.uSwings.value = n.bat && k > 0.01 ? 1 : 0;
    if (u.uSwings.value) {
      const [p, q] = [n.bat[i], n.bat[j]];
      u.uBatA.value.set(...p);
      u.uBatB.value.set(...q);
      u.uBat.value.set(...turned(p, q, k));
    }
    u.uFlip.value = flip;
    u.uFade.value = fade;
    // a card that covers both, in metres round the feet
    let [x0, x1] = [Math.min(-a[4], -b[4]) / n.ppm, Math.max(a[2] - a[4], b[2] - b[4]) / n.ppm];
    if (flip < 0) [x0, x1] = [-x1, -x0];
    [x0, x1] = [x0 + Math.min(0, lean), x1 + Math.max(0, lean)];
    u.uBox.value.set(x0, Math.min(a[5] - a[3], b[5] - b[3]) / n.ppm, x1, Math.max(a[5], b[5]) / n.ppm + Math.max(0, rise));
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
