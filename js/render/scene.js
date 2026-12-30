/**
 * scene.js: renderer, lights, cue, and the glue between table state and
 * what is drawn. Rendering only happens when something has changed.
 */
import * as THREE from "../../vendor/three.min.js";
import { BALL, TABLE, CUE } from "../config.js";
import { POOL } from "../which.js";
import { buildTable as snookerTable } from "./table.js";
import { buildTable as poolTable } from "./table8.js";
import { BallRenderer } from "./balls.js";
import { Guides, setGuidePixel } from "./guides.js";
import { CameraRig } from "./camera.js";
import { Chalk } from "./effects.js";
import { Marks } from "./marks.js";
import { Arena } from "./arena.js";
import { seatPlan } from "./venue.js";
import { Crowd } from "./crowd.js";
import { Arms } from "./arms.js";
import { cueTexture } from "./textures.js";
import { brass as brassSurface, CLOTH_GLOW, setGrade, setRod, surface } from "./lighting.js";

const { R } = BALL;

/** A sheet across the whole picture that shows a small copy of the hall, each
 *  point spread into a disc, as an open lens does. */
function backdrop() {
  const uniforms = { uMap: { value: null }, uStep: { value: new THREE.Vector2(1, 1) } };
  const ring = (n, r, turn) => Array.from({ length: n }, (_, i) => [r * Math.cos((i / n) * 6.2832 + turn), r * Math.sin((i / n) * 6.2832 + turn)]);
  const taps = [[0, 0], ...ring(6, 0.45, 0.2), ...ring(11, 0.95, 0)];
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(2, 2),
    new THREE.ShaderMaterial({
      uniforms,
      depthTest: false,
      depthWrite: false,
      vertexShader: "varying vec2 vU; void main() { vU = position.xy * .5 + .5; gl_Position = vec4(position.xy, 1., 1.); }",
      fragmentShader: `
        precision highp float;
        varying vec2 vU;
        uniform sampler2D uMap;
        uniform vec2 uStep;
        void main() {
          vec3 c = vec3(0.);
          vec2 s = uStep * .0125;
          ${taps.map(([x, y]) => `c += pow(texture2D(uMap, vU + s * vec2(${x.toFixed(3)}, ${y.toFixed(3)})).rgb, vec3(2.2));`).join("\n          ")}
          gl_FragColor = vec4(pow(c / ${taps.length}., vec3(1. / 2.2)), 1.);
        }`,
    })
  );
  mesh.frustumCulled = false;
  mesh.renderOrder = -1000;
  return { mesh, uniforms, map: null, shrink: 4, w: 0, h: 0 };
}

export class View {
  /** @param {THREE.Texture[]|null} people  the crowd's pictures, if they have come */
  constructor(canvas, people = null) {
    this.canvas = canvas;
    const r = (this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" }));
    setGrade(r);
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFShadowMap;
    r.shadowMap.autoUpdate = false;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x03050a);
    this.camera = new THREE.PerspectiveCamera(38, 1, 0.05, 45);
    this.rig = new CameraRig(this.camera);
    this.rig.onCut = () => this.hold();

    this.arena = new Arena();
    this._environment();
    this.scene.add(this.arena.group);
    const seats = seatPlan();
    this.arena.seats(seats);
    this.crowd = new Crowd(seats);
    this.crowd.dress(people);
    this.scene.add(this.crowd.mesh);
    this._lights();
    this.marks = new Marks();
    this.scene.add((POOL ? poolTable : snookerTable)(this.marks));
    this.balls = new BallRenderer();
    this.scene.add(this.balls.group);
    this.guides = new Guides();
    this.scene.add(this.guides.group);
    this.chalk = new Chalk();
    this.scene.add(this.chalk.points);
    this._cue();
    this.arms = new Arms();
    this.scene.add(this.arms.group);

    this.blur = true; // the hall, in close-ups
    this.bright = 1;
    this.player = null; // see invite()
    this.body = null; // how they are standing
    this.company = null; // the two players and the referee
    this.around = null; // what everybody else is looking at; null to hide them

    this.dirty = true;
    this.scale = Math.min(window.devicePixelRatio || 1, 2);
    this.maxScale = this.scale;
    this.slowFrames = 0;
    this.ray = new THREE.Raycaster();
    this.plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), -R);
    this.resize();
    // Only the table and its legs cast shadows on the floor, and they stay put.
    r.shadowMap.needsUpdate = true;
  }

  /** The crowd's pictures came after the game had started. */
  meet(people) {
    this.crowd.dress(people);
    this.dirty = true;
  }

  /** Reflections on brass, leather and the cue come from the arena itself. */
  _environment() {
    const s = new THREE.Scene();
    s.background = new THREE.Color(0x030304);
    s.add(this.arena.shell);
    const bed = new THREE.Mesh(new THREE.PlaneGeometry(2 * TABLE.HL, 2 * TABLE.HW), new THREE.MeshBasicMaterial({ color: CLOTH_GLOW }));
    bed.position.z = -0.35;
    s.add(bed);
    const gen = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = gen.fromScene(s, 0.02, 0.05, 40).texture;
    this.scene.environmentIntensity = 0.8;
    gen.dispose();
    this.arena.group.add(this.arena.shell);
  }

  _lights() {
    this.scene.add(new THREE.HemisphereLight(0xfff6e8, 0x1b1410, 0.5));
    // hemisphere lights default to y-up
    this.scene.children.at(-1).position.set(0, 0, 1);
    const l = (this.key = new THREE.SpotLight(0xfff5e6, 3.1, 0, 0.98, 0.75, 0));
    l.position.set(0, 0, 3.4);
    l.target.position.set(0, 0, 0);
    l.castShadow = true;
    l.shadow.mapSize.set(2048, 2048);
    l.shadow.camera.near = 1.5;
    l.shadow.camera.far = 5;
    l.shadow.bias = -0.0004;
    l.shadow.normalBias = 0.004;
    l.shadow.radius = 6;
    l.shadow.intensity = 0.72;
    this.scene.add(l, l.target);
  }

  /** Hand-spliced ash and ebony cue. The tip is at the origin, the cue runs
   *  along -x. */
  _cue() {
    const g = (this.cue = new THREE.Group());
    const rad = (s) => CUE.tipR + 0.0097 * (s / CUE.length);
    const JOINT = 1.03;
    const add = (geo, mat) => {
      const m = new THREE.Mesh(geo, mat);
      g.add(m);
    };
    /** Turned on a lathe from [distance from the tip, radius] pairs. */
    const turn = (list) => {
      const geo = new THREE.LatheGeometry(list.map(([s, r]) => new THREE.Vector2(r, s)), 28).rotateZ(Math.PI / 2);
      const uv = geo.attributes.uv;
      const p = geo.attributes.position;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, -p.getX(i) / CUE.length, uv.getX(i));
      return geo;
    };
    const shaft = surface({
      key: "cue",
      rods: 0,
      map: cueTexture(JOINT / CUE.length),
      // Oiled ash under a satin polish, lit from the canopy like the table.
      shade: `
        vec3 base = diffuseColor.rgb;
        float F = schlick(dot(N, V), .045);
        vec3 r = reflect(-V, N);
        col = base * (direct(N, L) * mix(.5, 1., SH) * LAMP + indirect(N, L, .8)) * (1. - F);
        col += F * (glint(P, r, .05) * 7. * LAMP + vec3(.014, .016, .022));`,
    });
    const brass = brassSurface();
    const chalk = new THREE.MeshStandardMaterial({ color: 0x2a67a8, roughness: 1 });
    add(turn([[0, 0.0001], [0.0004, rad(0) * 0.55], [0.0012, rad(0) * 0.86], [0.0026, rad(0)], [0.0078, rad(0)]]), chalk);
    add(turn([[0.0078, rad(0) + 0.0001], [0.0085, rad(0.018) + 0.0002], [0.0186, rad(0.019) + 0.0002], [0.019, rad(0.019)]]), brass);
    add(turn(Array.from({ length: 13 }, (_, i) => [0.019 + ((CUE.length - 0.022) * i) / 12, rad(0.019 + ((CUE.length - 0.022) * i) / 12)])), shaft);
    add(turn([[1.09, rad(1.09)], [1.091, rad(1.09) + 0.0004], [1.099, rad(1.1) + 0.0004], [1.1, rad(1.1)]]), brass);
    const rubber = new THREE.MeshStandardMaterial({ color: 0x0c0c0d, roughness: 0.8 });
    const e = CUE.length - 0.004;
    add(turn([[e, rad(e) + 0.0002], [e + 0.012, rad(e) - 0.0008], [e + 0.016, rad(e) * 0.6], [e + 0.0165, 0.0001]]), rubber);
    this.scene.add(g);
    g.visible = false;
  }

  /**
   * Say where the cue is; it is drawn there once the hands have moved.
   * @param {number} pull   distance from the ball surface to the tip, metres
   * @param {number} leave  0..1, being drawn away after a shot
   */
  setCue(ball, angle, strike, pull, visible, leave = 0) {
    if (!!this.stroke !== visible) this.dirty = true;
    this.stroke = visible ? { ball: { x: ball.x, y: ball.y, z: ball.z }, angle, strike, pull, leave } : null;
  }

  /** Somebody to play the shots, seen from outside. Fetched once the game is
   *  up, so that nobody waits for them. */
  async invite() {
    const [{ Player }, { Company, Referee }] = await Promise.all([import("./player.js"), import("./company.js")]);
    const company = new Company(this.scene, this.cue);
    const pause = () => new Promise((r) => setTimeout(r, 30)); // one at a time
    for (const i of [0, 1]) {
      const p = new Player();
      await p.dress();
      p.group.visible = false;
      company.add(p, i);
      // Have the shaders ready before they are needed, without showing anybody.
      if (!i) await this.renderer.compileAsync?.(p.group, this.camera, this.scene).catch(() => {});
      await pause();
    }
    const r = new Referee();
    r.wear({ skin: "fair", shirt: "white", vest: "black", hair: "grey", hand: "right", build: "club" });
    await r.dress();
    r.group.visible = false;
    company.judge(r);
    this.company = company;
    this.player = company.players[0];
  }

  /** Whose turn it is to be `player`. */
  turn(who) {
    if (this.company) this.player = this.company.players[(this.company.active = who)];
    return this.player;
  }

  /** Whoever is at the table has the cue in their hands. */
  _carryCue() {
    const { tip, dir } = this.player.cue;
    const g = this.cue;
    const a = this.player.out(tip);
    const d = this.player.out([tip[0] + dir[0], tip[1] + dir[1], tip[2] + dir[2]]).sub(a).normalize();
    g.position.copy(a);
    g.quaternion.setFromUnitVectors(new THREE.Vector3(1, 0, 0), d);
    g.userData.a = null;
    setRod(0, a, CUE.tipR, a.clone().addScaledVector(d, -CUE.length), 0.0145);
  }

  /** Put the cue where the hands have it. */
  _placeCue() {
    if (!this.stroke) return;
    const { ball, angle, strike, pull } = this.stroke;
    const g = this.cue;
    const { side, height } = strike;
    const { back: held, lift, nose, hold, span } = this.arms.carry;
    const ca = Math.cos(angle);
    const sa = Math.sin(angle);
    const depth = Math.sqrt(Math.max(0, 1 - side * side - height * height));
    // Contact offset uses the same frame as cueImpulse().
    let ce = Math.cos(strike.elev);
    let se = Math.sin(strike.elev);
    let x = ball.x + R * (side * sa + height * ca * se) - R * depth * ca * ce;
    let y = ball.y + R * (-side * ca + height * sa * se) - R * depth * sa * ce;
    let z = ball.z + R * height * ce + R * depth * se;
    // The front hand may pick the cue up a little; it turns about the other.
    const elev = strike.elev - Math.atan2(nose, span);
    z += lift + (nose * hold) / span;
    ce = Math.cos(elev);
    se = Math.sin(elev);
    x -= (pull * ce + held) * ca;
    y -= (pull * ce + held) * sa;
    z += pull * se;
    if (g.position.x !== x || g.position.y !== y || g.position.z !== z || g.userData.a !== angle || g.userData.e !== elev) {
      g.position.set(x, y, z);
      g.rotation.set(0, elev, angle, "ZYX");
      g.userData.a = angle;
      g.userData.e = elev;
      this.dirty = true;
    }
    const L = CUE.length;
    setRod(0, g.position, CUE.tipR, { x: x - ca * ce * L, y: y - sa * ce * L, z: z + se * L }, 0.0145);
  }

  resize() {
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    this.w = w;
    this.h = h;
    this.renderer.setPixelRatio(this.scale);
    this.renderer.setSize(w, h, false);
    this.rig.resize(w, h);
    this.dirty = true;
  }

  /**
   * Keep the picture the shape of the screen. A phone can say "resized" while
   * it is still turning and then say nothing more, so the page is measured
   * before every frame. True if the shape has changed.
   */
  fit() {
    const { clientWidth: w, clientHeight: h } = this.canvas;
    if (!w || !h || (w === this.w && h === this.h)) return false;
    this.resize();
    return true;
  }

  setQuality(q) {
    const dpr = window.devicePixelRatio || 1;
    this.maxScale = Math.min(dpr, q === "high" ? 2.5 : q === "low" ? 1.25 : 2);
    this.scale = this.maxScale;
    this.adaptive = q === "auto";
    this.arena.beams.visible = q !== "low";
    this.marks.detail(q === "low");
    this.resize();
  }

  /** Lower the resolution a notch if the device cannot hold the frame rate. */
  watchFrame(ms) {
    if (!this.adaptive) return;
    if (ms > 24 && ms < 200) this.slowFrames += ms > 40 ? 2 : 1;
    else this.slowFrames = Math.max(0, this.slowFrames - 0.5);
    if (this.slowFrames > 24 && this.scale > 1) {
      this.scale = Math.max(1, this.scale - 0.25);
      this.slowFrames = 0;
      this.resize();
    }
  }

  /** Point on the plane through the ball centres under a screen position. */
  pick(px, py) {
    const v = new THREE.Vector2((px / this.w) * 2 - 1, -(py / this.h) * 2 + 1);
    this.ray.setFromCamera(v, this.camera);
    const p = new THREE.Vector3();
    return this.ray.ray.intersectPlane(this.plane, p) ? { x: p.x, y: p.y } : null;
  }

  /** Screen position of a table point, and pixels per metre there. */
  project(x, y, z = R) {
    const v = new THREE.Vector3(x, y, z).project(this.camera);
    const d = this.camera.position.distanceTo(new THREE.Vector3(x, y, z));
    const ppm = this.h / (2 * Math.tan((this.camera.fov * Math.PI) / 360) * d);
    return { x: ((v.x + 1) / 2) * this.w, y: ((1 - v.y) / 2) * this.h, ppm, front: v.z < 1 };
  }

  /** Take a still of the table into a 2D canvas, for the menu. */
  photograph(canvas, { eye, at, fov }) {
    const cam = new THREE.PerspectiveCamera(fov, canvas.width / canvas.height, 0.05, 45);
    cam.up.set(0, 0, 1);
    cam.position.set(...eye);
    cam.lookAt(...at);
    cam.updateMatrixWorld();
    const r = this.renderer;
    const w = Math.min(canvas.width, r.domElement.width);
    const h = Math.min(canvas.height, r.domElement.height);
    const k = 1 / r.getPixelRatio();
    if (this.marks.due(0)) this.marks.draw(r); // never show a sheet that has not been cleared
    this.arena.update(cam);
    setGuidePixel((2 * Math.tan((fov * Math.PI) / 360)) / h);
    r.setViewport(0, 0, w * k, h * k);
    r.render(this.scene, cam);
    // Copied in the same task, before the browser clears the drawing buffer.
    canvas.getContext("2d").drawImage(r.domElement, 0, r.domElement.height - h, w, h, 0, 0, canvas.width, canvas.height);
    r.setViewport(0, 0, this.w, this.h);
    this.dirty = true;
  }

  /**
   * A portrait of somebody in these clothes, standing with a cue. Drawn with a
   * second figure, so that it never disturbs the one at the table.
   */
  async portrait(canvas, outfit) {
    if (!this.player) return; // the players are not here yet
    const { Player } = await import("./player.js");
    if (!this.sitter) {
      const p = (this.sitter = new Player());
      p.group.visible = false;
      this.scene.add(p.group);
      p.stand = this.cue.clone();
      this.scene.add(p.stand);
    }
    const p = this.sitter;
    p.wear(outfit);
    p.post(-2.4, 0, 0);
    p.update(0.5, { down: 0, pull: 0.05, show: 1, watch: { x: 0.4, y: -0.9 } });
    const tip = p.out(p.cue.tip);
    const d = p.out(p.cue.tip.map((v, i) => v + p.cue.dir[i])).sub(tip).normalize();
    p.stand.position.copy(tip);
    p.stand.quaternion.setFromUnitVectors(new THREE.Vector3(1, 0, 0), d);
    const { scene, renderer: r } = this;
    const kept = scene.children.map((c) => [c, c.visible]);
    for (const [c] of kept) c.visible = !!c.isLight || c === p.group || c === p.stand;
    p.stand.visible = true;
    const [sky, iris] = [scene.background, r.toneMappingExposure];
    scene.background = new THREE.Color(0x0a1326);
    r.toneMappingExposure = 1.25;
    // Nothing shades them here.
    const rods = Array.from({ length: 8 }, (_, i) => i);
    rods.forEach((i) => setRod(i, null));
    const wide = canvas.width / canvas.height;
    this.photograph(canvas, { eye: [0.7, -0.75, 0.72], at: [-2.4, 0.03, wide > 1.1 ? 0.64 : 0.45], fov: wide > 1.1 ? 15.5 : 21 });
    for (const [c, v] of kept) c.visible = v;
    p.group.visible = p.stand.visible = false;
    p.update(0, null);
    scene.background = sky;
    r.toneMappingExposure = iris;
    this.dirty = true;
  }

  /** The camera is about to cut: keep the present picture on top and fade it
   *  out, so that one shot dissolves into the next. */
  hold() {
    const c = (this.mixer ??= document.getElementById("mix"));
    if (!c || !this.drawn) return;
    const k = Math.min(1.5, this.scale);
    const w = Math.round(this.w * k);
    const h = Math.round(this.h * k);
    if (c.width !== w || c.height !== h) (c.width = w), (c.height = h);
    // Drawn again and copied in one task, before the browser clears the buffer.
    this.render();
    c.getContext("2d").drawImage(this.canvas, 0, 0, w, h);
    c.getAnimations?.().forEach((a) => a.cancel());
    c.style.opacity = 0;
    c.animate?.([{ opacity: 1 }, { opacity: 0 }], { duration: 260, easing: "ease-in-out" });
  }

  /** Move everything that lives on its own clock. True if it needs drawing. */
  animate(dt) {
    const crowd = this.crowd.update(dt);
    const { rig, renderer: r } = this;
    // The iris follows the kind of shot: at once on a cut, gently otherwise.
    const iris = rig.exposure * this.bright - r.toneMappingExposure;
    if (Math.abs(iris) > 0.002) {
      r.toneMappingExposure += rig.mode === "main" || this.wasMain ? iris : iris * Math.min(1, dt * 4);
      this.dirty = true;
    }
    this.wasMain = rig.mode === "main";
    const arms = this.arms.update(dt, { position: this.camera.position, ready: rig.addressing, down: rig.mode === "cue" ? 1 - rig.stance : 1, leave: rig.mode === "main" ? 1 : this.stroke?.leave ?? 0 });
    const { company } = this;
    const others = company ? company.update(dt, this.around && { ...this.around, camera: this.camera }) : false;
    const mine = !company || company.at[company.active] === "table";
    const person = mine && !!this.player?.update(dt, this.body);
    const held = mine && !!this.player?.group.visible;
    if (this.cue.visible !== (held || !!this.stroke)) {
      this.cue.visible = !this.cue.visible;
      if (!this.cue.visible) setRod(0, null);
      this.dirty = true;
    }
    if (held) person && this._carryCue();
    else this._placeCue();
    const marked = this.marks.due(dt);
    return this.chalk.update(dt) || crowd || arms || person || others || marked;
  }

  /**
   * A long lens on the player's face leaves the hall out of focus. So the hall
   * is drawn small, copied, and spread across the picture softly, and only the
   * table and the people at it are drawn in full on top. This is also less
   * work than drawing every seat at full size.
   */
  _backdrop() {
    const { renderer: r, scene, arena, crowd } = this;
    const b = (this.back ??= backdrop());
    const w = Math.max(2, Math.round((this.w * this.scale) / b.shrink));
    const h = Math.max(2, Math.round((this.h * this.scale) / b.shrink));
    if (b.w !== w || b.h !== h) {
      b.map?.dispose();
      b.map = new THREE.FramebufferTexture(w, h);
      b.map.minFilter = b.map.magFilter = THREE.LinearFilter;
      Object.assign(b, { w, h });
      b.uniforms.uMap.value = b.map;
      b.uniforms.uStep.value.set(this.h / this.w, 1);
    }
    const hall = [arena.group, crowd.mesh, ...(this.company?.others() ?? [])];
    const rest = scene.children.filter((c) => c.visible && !c.isLight && !hall.includes(c));
    for (const c of rest) c.visible = false;
    const k = 1 / r.getPixelRatio();
    r.setViewport(0, 0, w * k, h * k);
    r.render(scene, this.camera);
    r.copyFramebufferToTexture(b.map, new THREE.Vector2(0, 0));
    r.setViewport(0, 0, this.w, this.h);
    for (const c of rest) c.visible = true;
    const was = hall.map((c) => c.visible);
    for (const c of hall) c.visible = false;
    const sky = scene.background;
    scene.background = null;
    scene.add(b.mesh);
    r.render(scene, this.camera);
    scene.remove(b.mesh);
    scene.background = sky;
    hall.forEach((c, i) => (c.visible = was[i]));
  }

  render() {
    this.chalk.uniforms.uScale.value = (this.h * this.scale) / (2 * Math.tan((this.camera.fov * Math.PI) / 360));
    if (this.marks.due(0)) this.marks.draw(this.renderer);
    this.arena.update(this.camera);
    setGuidePixel((2 * Math.tan((this.camera.fov * Math.PI) / 360)) / this.h);
    if (this.blur && this.rig.mode === "tv" && this.rig.close) this._backdrop();
    else this.renderer.render(this.scene, this.camera);
    this.dirty = false;
    this.drawn = true;
  }
}
