/**
 * stage.js: owns the renderer and the scene, builds a ground for a match, and
 * draws a frame. Quality adapts to the phone.
 */
import * as THREE from "../../vendor/three.min.js";
import { PITCHES, WEATHERS } from "../config.js";
import { TEAMS, squad } from "../game/teams.js";
import { seeded } from "../core/vec.js";
import { Cast } from "./cast.js";
import { Field, RANGE } from "./field.js";
import { Sky, lookOf } from "./sky.js";
import { Venue } from "./venue.js";
import { steady } from "./director.js";
import { Library } from "./sprites.js";

const TIERS = {
  low: { dpr: 1.25, shadow: 512, big: false, density: 0.5, room: 60, fine: 0.6, loose: 0.42 },
  medium: { dpr: 1.8, shadow: 1024, big: false, density: 1, room: 110, fine: 0.85, loose: 0.55 },
  high: { dpr: 2.5, shadow: 1024, big: true, density: 1, room: 170, fine: 1, loose: 0.7 },
};
function guess() {
  const mem = navigator.deviceMemory || 4;
  const cores = navigator.hardwareConcurrency || 4;
  const phone = matchMedia("(pointer: coarse)").matches;
  if (phone && (mem <= 3 || cores <= 4)) return "low";
  if (phone && mem <= 6 && !/iPhone|iPad/.test(navigator.userAgent)) return "medium";
  return "high";
}

export class Stage {
  constructor(canvas) {
    this.canvas = canvas;
    const r = (this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance", stencil: false }));
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFShadowMap;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.info.autoReset = true;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(30, 0.5, 0.5, 1400);
    this.sky = new Sky(r, this.scene);
    this.library = new Library(r);
    this.quality("auto");
    this.scale = 1;
    this.times = [];
    this.shake = 0;
    this.lost = false;
    canvas.addEventListener("webglcontextlost", (e) => (e.preventDefault(), (this.lost = true)));
    canvas.addEventListener("webglcontextrestored", () => (this.lost = false));
  }
  quality(q) {
    this.auto = q === "auto";
    this.tierName = this.auto ? guess() : q;
    this.tier = TIERS[this.tierName];
    this.library.room = this.tier.room;
    if (this.library.fine !== this.tier.fine || this.library.loose !== this.tier.loose) {
      this.library.fine = this.tier.fine;
      this.library.loose = this.tier.loose;
      for (const s of [...this.library.sheets.values()]) this.library.drop(s);
    }
    const m = this.sky.sun.shadow;
    if (m.mapSize.x !== this.tier.shadow) {
      m.mapSize.set(this.tier.shadow, this.tier.shadow);
      m.map?.dispose();
      m.map = null;
    }
    this.scale = 1;
    this.resize();
  }
  resize() {
    const w = this.canvas.clientWidth || innerWidth;
    const h = this.canvas.clientHeight || innerHeight;
    const dpr = Math.min(devicePixelRatio || 1, this.tier.dpr) * (this.scale || 1);
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h, false);
    this.pixels = h;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }
  /** Give up some sharpness if frames come late; take it back if they do not. */
  pace(dt) {
    if (!this.auto || dt > 0.2) return;
    this.times.push(dt);
    if (this.times.length < 50) return;
    const s = this.times.sort((a, b) => a - b);
    const typical = s[Math.floor(s.length * 0.7)];
    this.times = [];
    const old = this.scale;
    if (typical > 1 / 40) this.scale = Math.max(0.55, this.scale * 0.88);
    else if (typical < 1 / 57 && this.scale < 1) this.scale = Math.min(1, this.scale * 1.06);
    if (this.scale !== old) this.resize();
  }

  /**
   * Build the ground and the people for a match, or only what has changed.
   * @param {object} m  { o: options, batting, bowling, side }
   */
  build({ o, batting, bowling, side }) {
    const host = hostOf(o);
    const kind = ballKind(o);
    const where = [host.code, o.pitch, o.weather, o.time, o.boundary, kind === "white", this.tierName].join();
    if (where !== this.where) {
      this.clear();
      this.where = where;
      const venue = (this.venueInfo = host.ground);
      const look = (this.look = lookOf(o.time, o.weather, venue.haze));
      const seed = host.code.charCodeAt(0) * 7 + host.code.charCodeAt(1);
      this.ground = RANGE[o.boundary] || RANGE.normal;
      this.sky.set(look, venue.grass);
      this.venue = new Venue({ venue, look, ground: this.ground, colours: { a: host.kit.shirt, b: host.kit.trim }, seed, density: this.tier.density });
      this.field = new Field({ venue, pitch: PITCHES[o.pitch], look, ground: this.ground, big: this.tier.big, accent: host.code === "NZL" ? "#2f3a48" : host.kit.shirt, seed, kitBall: kind, city: venue.city });
      this.scene.add(this.venue.group, this.field.group);
      this.wind = WEATHERS[o.weather].wind;
      this.host = host;
    }
    const who = [batting, bowling, o.kit, kind, o.time, this.tierName].join();
    if (who !== this.who || !this.cast) {
      this.cast?.dispose();
      this.who = who;
      const luck = seeded(batting.charCodeAt(0) + bowling.charCodeAt(1) * 5);
      const squads = { [batting]: squad(batting, luck), [bowling]: squad(bowling, luck) };
      this.cast = new Cast(this.scene, { batting, bowling, kit: o.kit, ballKind: kind, squads, side, look: this.look, library: this.library });
    } else this.cast.setHand(side);
    this.names(`${TEAMS[batting].code} v ${TEAMS[bowling].code}`);
    this.score(TEAMS[batting].code, TEAMS[bowling].code, "", this.host.ground.city, TEAMS[batting].kit.shirt);
  }
  names(v) {
    this.boardText = [v, this.host.ground.city.toUpperCase(), "MIDDLE STUMP"];
    this.field.boards.say(this.boardText);
  }
  /** Boards round the ground: a word for a big moment, or the usual. */
  shout(word) {
    if (word) this.field.boards.say([word], true);
    else this.field.boards.say(this.boardText);
  }
  score(a, b, big, small, accent) {
    this.venue.screen.show({ a, b, big, small, accent });
  }
  clear() {
    this.cast?.dispose();
    this.field?.dispose();
    this.venue?.dispose();
    this.cast = this.field = this.venue = null;
    this.where = this.who = null;
  }
  /** Compile shaders and upload textures now rather than on the first ball. */
  warm() {
    this.renderer.compile(this.scene, this.camera);
  }
  look3(v) {
    steady(v);
    const c = this.camera;
    c.position.set(...v.pos);
    if (this.shake > 0.001) {
      const s = this.shake * 0.05;
      const n = performance.now() * 0.06;
      c.position.x += Math.sin(n * 1.3) * s;
      c.position.y += Math.sin(n * 1.7 + 2) * s;
    }
    c.lookAt(...v.look);
    // Tall windows see more height for the same width; keep the framing.
    const fov = this.fit(v.fov);
    const close = v.near || 0.5;
    if (Math.abs(c.fov - fov) > 1e-5 || c.near !== close) {
      c.fov = fov;
      c.near = close;
      c.updateProjectionMatrix();
    }
  }
  /** Angles are chosen for a 9:19 screen; squarer ones need less height. */
  fit(fov) {
    const a = this.camera.aspect;
    const ref = 0.474;
    if (a >= ref) return fov;
    return (Math.atan((Math.tan((fov * Math.PI) / 360) * ref) / a) * 360) / Math.PI;
  }
  draw(time, dt, focus, reach) {
    if (this.lost) return;
    this.library.tick();
    this.shake *= Math.exp(-dt * 7);
    this.sky.update(time, this.camera, focus, reach);
    this.field?.update(time);
    this.venue?.update(time, dt, this.wind);
    this.renderer.render(this.scene, this.camera);
  }
}

export const hostOf = (o) => TEAMS[o.home === "opponent" ? o.opponent : o.home === "team" ? o.team : o.home] || TEAMS[o.team];
export function ballKind(o) {
  if (o.ball && o.ball !== "auto") return o.ball;
  if (o.kit !== "whites") return "white";
  return o.time === "day" ? "red" : "pink";
}
