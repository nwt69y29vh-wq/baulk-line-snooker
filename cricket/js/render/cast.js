/**
 * cast.js: everybody on the field and the ball. Given a passage of play and a
 * moment on its clock (0 is the ball leaving the bowler's hand), decides which
 * drawing of each player belongs there. What it shows is a function of time
 * alone, so replays and slow motion cost nothing extra.
 */
import * as THREE from "../../vendor/three.min.js";
import { BALL, CREASE, PITCH } from "../config.js";
import { flipP } from "../game/batting.js";
import { runTime } from "../game/fielding.js";
import { STROKES } from "../game/strokes.js";
import { TEAMS } from "../game/teams.js";
import { ballAt } from "../game/umpire.js";
import { clamp, cross, mix, ramp, smooth, unit } from "../core/vec.js";
import { Figure, NOTES, palette } from "./sprites.js";
import { glow, leather, patch } from "./textures.js";

const PACE = { fast: 6.6, leftfast: 6.4, medium: 5.8, slow: 5.0, offspin: 2.3, legspin: 2.6, leftarm: 2.3 };
/** Ground covered in one turn of the drawn run, and of the drawn walk. */
const STRIDE = 2.79;
const STROLL = 1.51;
/** Seconds before release at which the run-up turns into the leap. */
const LEAP = 0.62;
const face = (dx, dz) => Math.atan2(dx, dz);
const near = (a, b) => b + Math.atan2(Math.sin(a - b), Math.cos(a - b));

export class Cast {
  constructor(scene, { batting, bowling, kit, ballKind, squads, side, look, library }) {
    this.group = new THREE.Group();
    scene.add(this.group);
    Object.assign(this, { side, batting, bowling, kit, squads, library, look });
    this.texts = [];
    const [A, B] = [TEAMS[batting], TEAMS[bowling]];
    const add = (team, who, role, o) => new Figure(this.group, library, palette(team, kit, who, role), o);
    const [a, b] = [squads[batting], squads[bowling]];
    this.striker = add(A, a[0], "batter");
    this.echo = add(A, a[0], "batter", { shadow: false }); // the drawing just left, fading
    this.partner = add(A, a[1], "batter");
    this.keeper = add(B, b[1], "keeper");
    this.men = b.slice(2, 11).map((w, i) => add(B, w, i % 3 === 1 ? "white hat" : "fielder"));
    this.bowler = add(B, b[0], "bowler");
    const u = { skin: "#cc9871", hair: "#8a8783" };
    this.umpires = [add(B, u, "umpire"), add(B, { ...u, skin: "#a56c47" }, "umpire")];
    this.everyone = [this.striker, this.partner, this.keeper, ...this.men, this.bowler, ...this.umpires];

    /* the ball */
    const l = leather(ballKind);
    this.texts.push(l.map, l.bump);
    this.ball = new THREE.Mesh(new THREE.SphereGeometry(BALL.r, 28, 20), new THREE.MeshStandardMaterial({ map: l.map, bumpMap: l.bump, bumpScale: 1.2, roughness: ballKind === "red" ? 0.32 : 0.4, emissive: ballKind === "white" ? "#fff" : ballKind === "pink" ? "#ff2f7d" : "#7a0c10", emissiveIntensity: look.night ? 0.12 : 0.05 }));
    this.ball.castShadow = true;
    this.group.add(this.ball);
    this.turned = new THREE.Quaternion();
    this.lastT = 0;
    // a faint tail, as a long lens smears a quick ball
    const tg = new THREE.BufferGeometry();
    this.tailN = 14;
    tg.setAttribute("position", new THREE.BufferAttribute(new Float32Array(this.tailN * 6), 3));
    tg.setAttribute("fade", new THREE.BufferAttribute(new Float32Array(this.tailN * 2).map((_, i) => 1 - Math.floor(i / 2) / (this.tailN - 1)), 1));
    const ti = [];
    for (let i = 0; i < this.tailN - 1; i++) ti.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
    tg.setIndex(ti);
    this.tail = new THREE.Mesh(tg, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, uniforms: { uC: { value: new THREE.Color({ red: "#ff8f7e", white: "#ffffff", pink: "#ff9cc4" }[ballKind]) }, uK: { value: 0.3 } }, vertexShader: "attribute float fade; varying float vF; void main() { vF = fade; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.); }", fragmentShader: "varying float vF; uniform vec3 uC; uniform float uK; void main() { gl_FragColor = vec4(uC, vF * vF * uK); }" }));
    this.tail.frustumCulled = false;
    this.tail.renderOrder = 6;
    this.group.add(this.tail);
    // a bloom round the ball, for finding it against a crowd
    const halo = glow();
    this.texts.push(halo);
    this.halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: halo, transparent: true, depthWrite: false, opacity: 0.55, fog: false, color: "#fff" }));
    this.halo.visible = false;
    this.halo.renderOrder = 6;
    this.group.add(this.halo);

    /* soft shade under everybody's feet, and under the ball */
    const soft = patch();
    this.texts.push(soft);
    this.blobs = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ alphaMap: soft, color: "#000", transparent: true, opacity: 0.5, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -5, polygonOffsetUnits: -5 }), 20);
    this.blobs.frustumCulled = false;
    this.blobs.renderOrder = 2;
    this.blobs.position.y = 0.01;
    this.group.add(this.blobs);
    this.hiding = new Set();
  }
  setHand(side) {
    this.side = side;
  }

  /* ----------------------------------------------------- before the ball */
  /** Get a bowler ready: his run-up is worked out so the hand meets the ball. */
  setBowler(b, key) {
    if (this.bowlerKey !== key) {
      const i = Object.keys(PACE).indexOf(key);
      this.bowler.colours(palette(TEAMS[this.bowling], this.kit, this.squads[this.bowling][[0, 10, 9, 8, 7, 6, 5][i % 7]], "bowler"));
    }
    this.bowlerKey = key;
    this.b = b;
    this.act_ = b.spin ? "w_spin" : "w_pace";
    this.gait = b.spin ? "w_walk" : "w_run";
    const v = PACE[key] || 5.5;
    const long = b.spin ? STROLL : STRIDE;
    const T = [];
    let [s, t] = [0, 0];
    while (s < b.runup && t < 12) {
      const now = v * smooth(0.12 + t / 1.3);
      T.push([s, s / long]);
      s += now / 60;
      t += 1 / 60;
    }
    this.run = { T, time: t, dist: s, turns: s / long };
    const n = NOTES[this.act_];
    const i = n.t.indexOf(0);
    this.hand0 = [n.hand[i][0], n.hand[i][1], n.hand[i][2] + n.go[i]];
  }
  /** Seconds from the start of the run-up to release. */
  get runTime() {
    return this.run.time + LEAP;
  }
  setMen(list) {
    this.field = list;
    this.where = new Map();
    list.filter((m) => !m.keeper && !m.bowler).forEach((m, i) => this.where.set(m, this.men[i]));
    this.where.set(list.find((m) => m.keeper), this.keeper);
  }
  /** Fetch what everybody will need, whatever the shot. */
  core() {
    const l = this.library;
    l.pins = new Set(["b_tap", this.act_, this.gait, "k_squat", "f_run0", "r_run0"].map((n) => NOTES[n].sheet));
    return this.library.need("b_tap", "b_front", this.act_, this.gait, "k_squat", "f_run0", "r_run0", "m_ready");
  }
  /** Fetch the strokes this ball could be met with. */
  ready(strokes) {
    return this.library.need(...strokes.map((n) => `s_${n}`), "b_leave", "b_out");
  }
  /** Fetch what a passage of play is going to need. */
  expect(play) {
    const l = [];
    if (play.out) l.push("m_joy", "u_out", "b_out");
    if (play.boundary || play.extra) l.push("u_stand");
    if (play.field?.caught) l.push("m_catch", "m_low", "m_dive");
    if (play.dropped) l.push("m_rue");
    return this.library.need(...l);
  }
  /** A new ball: nobody has moved yet. */
  begin(delivery) {
    this.delivery = delivery;
    const r = delivery.release;
    const m = this.b.left ? -1 : 1;
    this.origin = [r[0] - m * this.hand0[0], r[2] - this.hand0[2]];
    this.bowler.scale = r[1] / this.hand0[1];
    // When and where a batter would expect to meet it, going forward or back.
    const k = delivery.track;
    const meetAt = (z) => k.when(CREASE - z) ?? 0.6;
    this.guess = { front: meetAt(0.75), back: meetAt(0.05), x: (z) => flipP(k.at(meetAt(z)), this.side)[0] };
  }

  /* -------------------------------------------------------- all at once */
  /**
   * Put everybody where they are.
   * @param {object} q  t: ball clock; play: from umpire.rule, or null while the
   *   ball is on its way; stroke; back: is he going back; idle: seconds since
   *   the last ball; leave: when it was left (ball clock) or null; camera; pixels
   */
  show(q) {
    const { t, play = null, stroke = play?.stroke || null, camera } = q;
    this.q = q;
    this.held = null;
    this.batters(q, stroke);
    this.bowl(t, play);
    this.fielders(t, play, q);
    this.umpire(t, play);
    this.theBall(t, play, camera);
    this.ground();
  }
  /** Pixels a metre takes up where a figure stands. */
  grain(f) {
    const c = this.q.camera;
    const d = Math.hypot(c.position.x - f.at[0], c.position.y - 1, c.position.z - f.at[2]);
    return (this.q.pixels || 800) / (2 * d * Math.tan((c.fov * Math.PI) / 360));
  }
  /** One of the figures drawn from five sides. */
  small(f, base, t = 0, o = {}) {
    const { dir, flip } = f.side(this.q.camera);
    return f.show(`${base}${dir}`, t, { flip, ...o });
  }

  /**
   * What the striker is doing at a moment: which drawing, when in it, and how
   * far he has moved across. Also used to know where his pads are.
   */
  striking({ t, stroke, back = false, leave = null, idle = 0, again = false }) {
    // Seen again, he moves the right way from the start.
    if (again && stroke) back = stroke.shot.foot === "back";
    const g = this.guess;
    const tc = back ? g.back : g.front;
    const press = back ? "b_back" : "b_front";
    // Across to the line of the ball, with the stride.
    const line = clamp(g.x(back ? 0.05 : 0.75) + 0.16, -0.42, 0.42) * 0.8;
    const pre = (s) => line * smooth((s - (tc - 0.4)) / 0.28);
    if (stroke) {
      const { t0, hit } = stroke.swing;
      const own = STROKES[stroke.drawing].c;
      const to = clamp(stroke.c[0] - own[0], -0.55, 0.55);
      const x = mix(pre(t0), to, smooth((t - t0) / Math.max(0.08, hit - t0)));
      const s = t < hit ? (-0.13 * (hit - t)) / Math.max(0.02, hit - t0) : t - hit;
      return { name: `s_${stroke.drawing}`, s, x, from: t0, before: { name: press, s: clamp(t0 - tc, -0.42, -0.13) } };
    }
    if (leave !== null && t > leave) return { name: "b_leave", s: Math.min(t - leave - 0.13, 0.6), x: pre(leave) * (1 - 0.4 * smooth((t - leave) / 0.4)), from: leave, before: { name: press, s: clamp(leave - tc, -0.42, -0.13) } };
    if (t > tc - 0.42) return { name: press, s: Math.min(t - tc, -0.13), x: pre(t), from: tc - 0.42, before: { name: "b_ready", s: tc - 0.42 } };
    if (t > -0.12) return { name: "b_ready", s: t, x: 0, from: -1, before: null };
    if (t > -0.54) return { name: "b_lift", s: t + 0.54, x: 0, from: -1, before: null };
    return { name: "b_tap", s: idle, x: 0, from: -1, before: null };
  }
  /** His pads and thighs at a moment, in the world, for the ball to run into. */
  legs(o) {
    const w = this.striking(o);
    const n = NOTES[w.name];
    if (!n.legs) return [];
    let i = 0;
    const s = n.loop ? (((w.s / n.loop) % 1) + 1) % 1 : w.s;
    while (i < n.t.length - 1 && n.t[i + 1] <= s) i++;
    const P = n.legs[i].map((p) => flipP([p[0] + w.x, p[1], p[2]], this.side));
    const past = (a, k) => k.map((v, c) => v + unit([k[0] - a[0], k[1] - a[1], k[2] - a[2]])[c] * 0.1);
    return [[P[0], past(P[0], P[1]), 0.095], [P[1], P[2], 0.085], [P[3], past(P[3], P[4]), 0.095], [P[4], P[5], 0.085]];
  }

  batters(q, stroke) {
    const { t, play, camera } = q;
    const f = this.striker;
    const e = this.echo;
    e.hide();
    const ran = play?.field?.ran || 0;
    const start = play ? play.t + 0.5 : Infinity;
    const front = camera.position.z < CREASE - 4 && Math.abs(camera.position.x) < 30;
    if (ran && t > start && !(front && camera.fov < 2.4)) {
      const w = this.striking({ ...q, stroke });
      this.along(f, t - play.t, ran, CREASE, -CREASE, this.side * 1.2, -this.side * w.x, 0.5);
      // out of the end of the stroke and into the first stride
      const since = t - start;
      if (front && stroke && since < 0.14) {
        e.at = [-this.side * w.x, 0, CREASE];
        e.scale = 1;
        e.u.uNear.value = 0.35;
        e.show(w.name, w.s, { flip: this.side, fade: 1 - smooth(since / 0.14) });
      }
    }
    else if (!front) {
      // seen from elsewhere: the small figure, from the right side
      f.at = [-this.side * 0.3, 0, CREASE];
      f.yaw = Math.PI;
      f.scale = 1;
      this.small(f, "r_wait");
    } else {
      const w = this.striking({ ...q, stroke });
      const flip = this.side;
      const put = (g, name, s, x, fade = 1) => {
        g.at = [-this.side * x, 0, CREASE];
        g.scale = 1;
        g.u.uNear.value = 0.35;
        return g.show(name, s, { flip, fade });
      };
      const out = play?.out && t > play.out.t + 0.75 ? t - play.out.t - 0.75 : -1;
      const joy = q.cheer > 0;
      if (joy) put(f, "b_salute", t, 0);
      else if (out >= 0 && NOTES.b_out) {
        put(f, "b_out", out, w.x);
        if (out < 0.16) put(e, w.name, w.s, w.x, 1 - out / 0.16);
      } else {
        if (!put(f, w.name, w.s, w.x) && w.before) put(f, w.before.name, w.before.s, w.x);
        const since = t - w.from;
        if (w.before && since < 0.05 && !q.again && f.showing?.name === w.name) put(e, w.before.name, w.before.s, w.x, 1 - since / 0.05);
      }
    }
    // the other batter backs up as the ball is bowled
    const m = this.b?.left ? -1 : 1;
    const p = this.partner;
    if (ran && t > start - 0.1) return this.along(p, t - play.t, ran, -CREASE + 1.75, CREASE, -this.side * 1.2, -m * 1.35, 0.4);
    const k = ramp(t, -0.2, 0.7);
    p.at = [-m * 1.35, 0, -CREASE - 0.35 + 2.1 * k];
    p.yaw = 0;
    if (k > 0.02 && k < 0.98) this.small(p, "r_run", ((k * 2.1) / STRIDE) * NOTES.r_run0.loop);
    else this.small(p, "r_wait");
  }
  /** Between the wickets: from a standing start wherever he was, across to his
   *  side of the pitch in the first few strides. */
  along(f, since, n, from, to, lane, x0, t0) {
    let leg = 0;
    while (leg < n && since > runTime(leg + 1)) leg++;
    const [a, b] = leg % 2 ? [to, from] : [from, to];
    const L = NOTES.r_run0.loop;
    f.scale = 1;
    if (leg >= n) {
      const e = since - runTime(n);
      const [end, back] = n % 2 ? [to, from] : [from, to];
      const dir = Math.sign(end - back);
      const go = 2.4 * (1 - Math.exp(-e * 1.6));
      f.at = [lane, 0, end + dir * go];
      f.yaw = dir > 0 ? 0 : Math.PI;
      if (e < 1.1) this.small(f, "r_run", (go / STRIDE) * L);
      else this.small(f, "r_wait");
      return;
    }
    const set = leg ? runTime(leg + 1) - 2.95 : t0;
    const s = clamp((since - set) / (runTime(leg + 1) - set));
    const e = clamp(s * 1.125 - 0.125 * (1 - Math.exp(-s * 9)));
    f.at = [leg ? lane : mix(x0, lane, smooth((e * Math.abs(b - a)) / 5)), 0, mix(a, b, e)];
    f.yaw = b > a ? 0 : Math.PI;
    this.small(f, "r_run", ((Math.abs(b - a) * e) / STRIDE) * L);
  }

  bowl(t, play) {
    const f = this.bowler;
    const m = this.b.left ? -1 : 1;
    const [ox, oz] = this.origin || [0.7 * m, -CREASE];
    const n = NOTES[this.act_];
    const g = NOTES[this.gait];
    f.yaw = 0;
    this.hand = null;
    const behind = this.q.camera.position.z < f.at[2];
    const grip = (note, i, j, k, z) => {
      const h = note.hand[i].map((v, c) => mix(v, note.hand[j][c], k));
      this.hand = [ox + m * h[0] * f.scale, h[1] * f.scale, z + h[2]];
    };
    if (t < -LEAP) {
      const T = this.run.T;
      const i = Math.floor((this.run.time + (t + LEAP)) * 60);
      const [s, turns] = i <= 0 ? [0, 0] : T[Math.min(i, T.length - 1)];
      const z = oz + n.go[0] - (this.run.dist - s);
      f.at = [ox, 0, z];
      // arrive at the leap on the right foot
      const k = turns - this.run.turns + 0.62;
      f.show(this.gait, k * g.loop, { flip: m });
      const q = ((k % 1) + 1) % 1;
      const h = Math.min(g.t.length - 1, Math.floor(q * g.t.length));
      grip(g, h, (h + 1) % g.t.length, q * g.t.length - h, z);
      return;
    }
    const end = n.t[n.t.length - 1];
    const s = Math.min(t, end);
    let i = 0;
    while (i < n.t.length - 1 && n.t[i + 1] <= s) i++;
    const k = i < n.t.length - 1 ? (s - n.t[i]) / (n.t[i + 1] - n.t[i]) : 0;
    const go = mix(n.go[i], n.go[Math.min(i + 1, n.go.length - 1)], k);
    f.at = [ox, 0, oz + go];
    const mv = play ? this.moveOf(play, (x) => x.bowler) : null;
    if (mv && t > Math.max(mv[1].t0, 0.5)) return this.act(f, mv[0], mv[1], t, play, [ox, oz + n.go[n.go.length - 1]]);
    if (play?.out && t > play.out.t + 0.3 && play.out.how !== "run out") {
      // arms up, and off to his friends
      const e = t - play.out.t - 0.3;
      f.at = [ox * Math.exp(-e * 0.3), 0, oz + n.go[n.go.length - 1] + 2.6 * (1 - Math.exp(-e * 0.9))];
      if (behind) f.show("w_cheer", e, { flip: m });
      else f.show("m_joy", e, { flip: m }) || this.small(f, "f_cheer", e);
      return;
    }
    if (behind) f.show(this.act_, s, { flip: m });
    else this.small(f, t < 0.3 ? "f_look" : "f_set");
    grip(n, i, Math.min(i + 1, n.t.length - 1), k, oz + go);
  }
  moveOf(play, f) {
    for (const e of play.moves) if (f(e[0])) return e;
    return null;
  }

  fielders(t, play, q) {
    for (const [m, f] of this.where) {
      f.scale = 1;
      const mv = play?.moves.get(m);
      if (mv && t > mv.t0 && !m.keeper) {
        this.act(f, m, mv, t, play, [m.x, m.z]);
        continue;
      }
      const aim = play && t > play.t ? ballAt(play, t) : [0, 0, m.z > PITCH.half ? 0 : CREASE];
      if (m.keeper) {
        this.keep(f, m, mv, t, play);
        continue;
      }
      f.at = [m.x, 0, m.z];
      if (play?.out && t > play.out.t + 0.3) {
        this.celebrate(f, m, t, play);
        continue;
      }
      const y0 = face(-m.x, CREASE - m.z);
      const k = play ? ramp(t, play.t + 0.3, play.t + 0.9) : 0;
      f.yaw = y0 + (near(face(aim[0] - m.x, aim[2] - m.z), y0) - y0) * k;
      const { angle, flip } = f.side(q.camera);
      if (k < 0.5) {
        if (angle < 1.1 && this.grain(f) > 130 && f.show("m_ready", (q.idle || 0) + m.x, { flip })) continue;
        this.small(f, "f_set");
      } else this.small(f, play.boundary === 6 && t > play.field.t ? "f_hips" : "f_look");
    }
  }
  /** Behind the stumps: down, up with the ball, and gather. */
  keep(f, m, mv, t, play) {
    f.at = [m.x, 0, m.z];
    f.yaw = Math.PI;
    if (play?.out && t > play.out.t + (play.out.how === "caught behind" ? 0.5 : 0.25)) {
      f.show("k_cheer", t - play.out.t);
      return;
    }
    const taking = play && mv && (mv.then === "catch" || mv.then === "gather" || mv.then === "dive");
    if (taking) {
      const [bx, by] = [mv.ball[0] - m.x, mv.ball[1]];
      const wide = Math.abs(bx) > 0.32 && by < 1.2;
      const k = smooth((t - mv.t0) / Math.max(0.1, mv.t1 - mv.t0));
      // he faces us, so his left is on our right: +x of the world is his right
      f.at[0] = m.x + (bx - (wide ? Math.sign(bx) * 0.72 : 0)) * k;
      f.show(by > 1.05 ? "k_high" : wide ? "k_side" : "k_take", t - mv.at, { flip: wide && bx > 0 ? -1 : 1 }) || f.show("k_rise", 1);
      if (t >= mv.at && !play.field?.throw) this.held = { p: [mix(mv.ball[0], f.at[0], ramp(t, mv.at, mv.at + 0.2)), Math.max(0.6, by * 0.9), m.z - 0.38] };
      return;
    }
    if (mv && t > mv.t0) return this.act(f, m, mv, t, play, [m.x, m.z]);
    if (t < 0.14) f.show("k_squat", this.q.idle || 0);
    else f.show("k_rise", t - 0.14);
  }
  /** In to the middle to share it. */
  celebrate(f, m, t, play) {
    const o = play.out;
    const to = o.how.startsWith("caught") && play.field?.fielded ? [play.field.fielded[0], play.field.fielded[2]] : [0.5, -4];
    const e = Math.max(0, t - o.t - 0.3 - (Math.abs(m.x) % 1) * 0.3);
    const d = Math.hypot(to[0] - m.x, to[1] - m.z);
    const most = Math.max(0, d - 3 - (Math.abs(m.z) % 3));
    const go = Math.min(e * 4.6, most);
    const k = go / (d || 1);
    f.at = [mix(m.x, to[0], k), 0, mix(m.z, to[1], k)];
    f.yaw = face(to[0] - m.x, to[1] - m.z);
    if (go > 0 && go < most) this.small(f, "f_run", (go / STRIDE) * NOTES.f_run0.loop);
    else this.small(f, "f_cheer", e + m.x);
  }
  /** Someone with a job: run there, take it, throw it. */
  act(f, m, mv, t, play, [x0, z0]) {
    const [dx, dz] = [mv.to.x - x0, mv.to.z - z0];
    const d = Math.hypot(dx, dz);
    const T = Math.max(0.05, mv.t1 - mv.t0);
    const u = clamp((t - mv.t0) / T);
    const e = u < 1 ? clamp(u - 0.06 * Math.sin(u * Math.PI * 2)) : 1;
    f.at = [x0 + dx * e, 0, z0 + dz * e];
    const r = play.field;
    const ball = mv.ball || [0, 0, 0];
    const see = () => face(ball[0] - f.at[0], ball[2] - f.at[2]);
    const jobs = ["catch", "gather", "dive"].includes(mv.then);
    const lead = mv.then === "catch" ? 0.5 : mv.dive ? 0.32 : 0.28;
    const moving = d > 0.6 && t < mv.t1 && !(jobs && t > mv.at - lead);
    if (moving) {
      f.yaw = face(dx, dz);
      this.small(f, "f_run", ((d * e) / STRIDE) * NOTES.f_run0.loop);
      return;
    }
    if (jobs) {
      const s = t - mv.at;
      const close = this.grain(f) > 120;
      f.yaw = mv.then === "catch" && !mv.dive ? face(-f.at[0], CREASE - f.at[2]) : see();
      const { flip, angle } = f.side(this.q.camera);
      const w = r?.throw;
      if (s >= 0 && (!w || t < w.t0)) this.held = { p: [f.at[0] + Math.sin(f.yaw) * 0.3, mv.then === "catch" ? mix(ball[1], 1.25, ramp(s, 0, 0.18)) : mix(Math.max(0.1, ball[1]), 0.9, ramp(s, 0.05, 0.4)), f.at[2] + Math.cos(f.yaw) * 0.3] };
      if (mv.dive) {
        // sideways to the ball, whichever way that is on the screen
        const c = this.q.camera;
        const rx = c.matrixWorld.elements[0];
        const rz = c.matrixWorld.elements[2];
        const side = Math.sign((ball[0] - f.at[0]) * rx + (ball[2] - f.at[2]) * rz) || 1;
        if (!(close && f.show("m_dive", s, { flip: side }))) f.show("f_dive", s, { flip: side });
        if (this.held) this.held.p = [ball[0], Math.max(0.12, ball[1] * Math.exp(-s * 4)), ball[2]];
        return;
      }
      if (w && t > w.t0 - 0.3) {
        const end = w.target === "striker" ? PITCH.half : -PITCH.half;
        f.yaw = face(-f.at[0], end - f.at[2]);
        this.small(f, "f_throw", t - w.t0);
        return;
      }
      if (mv.then === "catch") {
        if (close && angle < 1.2 && f.show(ball[1] < 0.95 ? "m_low" : "m_catch", s < 1.08 ? s : 0.52 + ((s - 0.52) % 0.56), { flip })) return;
        if (r?.caught && s > 0.45) return void this.small(f, "f_cheer", s);
        f.show("f_catch", s, { flip }) || this.small(f, "f_look");
        return;
      }
      this.small(f, "f_pick", s);
      return;
    }
    f.yaw = see();
    if (r?.boundary === 0 && play.out && t > play.out.t + 0.3) return void this.small(f, "f_cheer", t);
    this.small(f, mv.then === "chase" ? "f_hips" : "f_look");
  }

  umpire(t, play) {
    const [a, b] = this.umpires;
    a.at = [this.b?.left ? 0.25 : -0.25, 0, -PITCH.half - 1.5];
    a.yaw = 0;
    b.at = [-this.side * 19, 0, CREASE];
    b.yaw = face(this.side * 19, 0);
    this.small(b, "f_look");
    let sign = null;
    let from = 0;
    if (play) {
      if (play.out && play.out.how !== "run out") (sign = "out"), (from = play.out.t + (play.out.how === "lbw" ? 0.9 : 1.2));
      else if (play.boundary) (sign = play.boundary === 6 ? "six" : "four"), (from = play.field.t + 0.5);
      else if (play.extra === "wide") (sign = "wide"), (from = play.t + 0.25);
    }
    const { angle } = a.side(this.q.camera);
    if (angle > 1.1 || this.grain(a) < 60) return void this.small(a, "f_look");
    if (sign && t > from) a.show(`u_${sign}`, t - from) || a.show("u_stand", 0);
    else a.show("u_stand", t) || this.small(a, "f_look");
  }

  /* ---------------------------------------------------------------- ball */
  theBall(t, play, camera) {
    const b = this.ball;
    let p;
    let speed = 0;
    this.heldNow = false;
    if (t < 0) p = this.hand || [0, -5, 0];
    else if (!play) {
      const k = this.delivery.track;
      p = k.at(t);
      speed = Math.hypot(...k.vel(t));
    } else {
      p = ballAt(play, t);
      if (this.held) {
        p = this.held.p;
        this.heldNow = true;
      } else speed = Math.hypot(...(t <= play.before.end ? play.before.vel(t) : play.field?.throw && t > play.field.throw.t0 ? play.field.throw.track.vel(t) : play.after?.vel(t) || [0, 0, 0]));
    }
    b.position.set(...p);
    this.ballNow = p;
    // spin, from the simulation
    const dt = clamp(t - this.lastT, -0.05, 0.05);
    this.lastT = t;
    const track = !play || t <= play.before.end ? this.delivery?.track : play.after;
    if (track && t > 0 && !this.heldNow) {
      const w = track.spin(t);
      const l = Math.hypot(...w);
      if (l > 0.1) this.turned.premultiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(w[0] / l, w[1] / l, w[2] / l), l * dt));
    } else if (t < 0) this.turned.setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 2);
    b.quaternion.copy(this.turned);
    // From the far side of the ground a ball is a pixel or two; let it be seen.
    const away = camera.position.distanceTo(b.position);
    const px = (BALL.r / (away * Math.tan((camera.fov * Math.PI) / 360))) * (this.q.pixels || 700) * 0.5;
    const after = !!play && t > play.t + 0.1;
    b.scale.setScalar(clamp((after ? 4.4 : 5) / px, 1, after ? 5 : 1.6));
    const lost = after && !this.heldNow && px < 3.4;
    this.halo.visible = lost;
    if (lost) {
      this.halo.position.copy(b.position);
      this.halo.scale.setScalar(BALL.r * b.scale.x * 9);
    }
    this.trail(t, play, camera, speed, p);
  }
  trail(t, play, camera, speed, p) {
    const on = speed > 9 && t > 0.02;
    this.tail.visible = on;
    if (!on) return;
    const pos = this.tail.geometry.attributes.position;
    const at = (s) => (play ? ballAt(play, Math.max(0, s)) : this.delivery.track.at(Math.max(0, s)));
    const c = camera.position;
    const len_ = 0.07;
    const w0 = BALL.r * this.ball.scale.x * 0.85;
    let prev = p;
    for (let i = 0; i < this.tailN; i++) {
      const s = t - (len_ * i) / (this.tailN - 1);
      // Never smear back across the moment it was struck.
      const q = play && t > play.t ? at(Math.max(s, play.t)) : at(s);
      const dir = i ? [prev[0] - q[0], prev[1] - q[1], prev[2] - q[2]] : [0, 0, 1];
      const x = unit(cross(Math.hypot(...dir) < 1e-5 ? [0, 0, 1] : dir, [c.x - q[0], c.y - q[1], c.z - q[2]]));
      const w = i ? w0 * (1 - 0.75 * (i / this.tailN)) : 0;
      pos.setXYZ(i * 2, q[0] + x[0] * w, q[1] + x[1] * w, q[2] + x[2] * w);
      pos.setXYZ(i * 2 + 1, q[0] - x[0] * w, q[1] - x[1] * w, q[2] - x[2] * w);
      prev = q;
    }
    pos.needsUpdate = true;
  }
  /** Patches of shade that hold feet, and the ball, to the ground. */
  ground() {
    const m = new THREE.Matrix4();
    let i = 0;
    for (const f of this.everyone) {
      const s = f.body.visible ? 0.95 : 0;
      m.makeScale(s, 1, s * 0.8).setPosition(f.at[0] - (f === this.striker && f.showing?.name[0] !== "r" ? this.side * 0.3 : 0), 0, f.at[2]);
      this.blobs.setMatrixAt(i++, m);
    }
    const [x, y, z] = this.ballNow;
    const s = this.ball.visible && y < 6 && y > 0 ? (0.13 + y * 0.03) * this.ball.scale.x : 0;
    m.makeScale(s, 1, s).setPosition(x, 0, z);
    this.blobs.setMatrixAt(i++, m);
    this.blobs.count = i;
    this.blobs.instanceMatrix.needsUpdate = true;
  }

  /* --------------------------------------------------------------- menus */
  /** The menu's picture: one batter, bat in hand, facing the camera. */
  portrait(time, camera) {
    this.q = { camera, pixels: 800 };
    for (const f of [...this.everyone, this.echo]) f.hide();
    this.ball.visible = this.tail.visible = this.halo.visible = false;
    const f = this.striker;
    f.at = [0, 0, CREASE];
    f.scale = 1;
    f.show("b_portrait", time, { flip: this.side });
    this.ballNow = [0, -5, 0];
    this.ground();
  }
  /** Back to work after a portrait. */
  assemble() {
    this.ball.visible = true;
  }
  /** Whoever stands between a close camera and what it is looking at. */
  between(from, to) {
    const [dx, dz] = [to[0] - from[0], to[2] - from[2]];
    const d = Math.hypot(dx, dz);
    return this.everyone.filter((f) => {
      const [x, z] = [f.at[0] - from[0], f.at[2] - from[2]];
      const along = (x * dx + z * dz) / d;
      return along > -0.5 && along < d - 1.1 && Math.abs(x * dz - z * dx) / d < 0.6 + along * 0.26;
    });
  }
  /** Keep someone out of a shot. */
  without(...list) {
    for (const f of this.hiding) f.hidden = false;
    this.hiding = new Set(list);
    for (const f of this.hiding) f.hidden = true;
  }
  dispose() {
    for (const f of [...this.everyone, this.echo]) f.dispose();
    for (const t of this.texts) t.dispose();
    this.halo.material.dispose();
    for (const o of [this.ball, this.tail, this.blobs]) {
      o.geometry.dispose();
      o.material.dispose();
    }
    this.group.removeFromParent();
  }
}
