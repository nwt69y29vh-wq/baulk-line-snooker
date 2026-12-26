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
import { leather, patch } from "./textures.js";

const PACE = { fast: 6.6, leftfast: 6.4, medium: 5.8, slow: 5.0, offspin: 2.3, legspin: 2.6, leftarm: 2.3 };
/** Ground covered in one turn of the drawn run, and of the drawn walk. */
const STRIDE = 2.79;
const STROLL = 1.51;
/** Seconds before release at which the run-up turns into the leap. */
const LEAP = 0.62;
/** Least width of the ball on the screen, points; a true ball is 9 in play. */
const DOT = 2.6;
/** When a stroke drawn for a low or high ball gives way to the common one. */
const HAND = 0.15;
/** How long the shutter is open: a quick ball draws out by this much. */
const SHUTTER = 1 / 90;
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
    this.glow = this.ball.material.emissiveIntensity;
    this.ball.castShadow = true;
    this.group.add(this.ball);
    this.turned = new THREE.Quaternion();
    this.lastT = 0;
    // the smear of a quick ball while the shutter is open
    const tg = new THREE.BufferGeometry();
    this.tailN = 14;
    tg.setAttribute("position", new THREE.BufferAttribute(new Float32Array(this.tailN * 6), 3));
    tg.setAttribute("fade", new THREE.BufferAttribute(new Float32Array(this.tailN * 2).map((_, i) => 1 - Math.floor(i / 2) / (this.tailN - 1)), 1));
    const ti = [];
    for (let i = 0; i < this.tailN - 1; i++) ti.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
    tg.setIndex(ti);
    this.tail = new THREE.Mesh(tg, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, uniforms: { uC: { value: new THREE.Color({ red: "#8e2320", white: "#eeeae0", pink: "#e0487f" }[ballKind]) }, uK: { value: 0.62 } }, vertexShader: "attribute float fade; varying float vF; void main() { vF = fade; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.); }", fragmentShader: "varying float vF; uniform vec3 uC; uniform float uK; void main() { gl_FragColor = vec4(uC, vF * vF * uK); }" }));
    this.tail.frustumCulled = false;
    // The flight of a ball in the air, drawn on by the broadcaster.
    this.lineN = 40;
    const lg = new THREE.BufferGeometry();
    lg.setAttribute("position", new THREE.BufferAttribute(new Float32Array(this.lineN * 6), 3));
    lg.setAttribute("fade", new THREE.BufferAttribute(new Float32Array(this.lineN * 2).map((_, i) => 1 - Math.floor(i / 2) / (this.lineN - 1)), 1));
    const li = [];
    for (let i = 0; i < this.lineN - 1; i++) li.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
    lg.setIndex(li);
    this.line = new THREE.Mesh(lg, this.tail.material.clone());
    this.line.material.uniforms.uC.value = new THREE.Color("#ffd23d");
    this.line.material.uniforms.uK.value = 0.85;
    this.line.frustumCulled = false;
    this.line.renderOrder = 6;
    this.group.add(this.line);
    // ...and where it came down
    this.spot = new THREE.Mesh(new THREE.RingGeometry(0.86, 1, 48), new THREE.MeshBasicMaterial({ color: "#ffd23d", transparent: true, depthWrite: false, depthTest: false, toneMapped: false, fog: false }));
    this.spot.renderOrder = 7;
    this.group.add(this.spot);
    this.tail.renderOrder = 6;
    this.group.add(this.tail);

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
  /** Who is at the wicket: the same two until one is out. */
  setPair(on, off) {
    const key = `${on}/${off}`;
    if (key === this.pairKey) return;
    this.pairKey = key;
    const colours = (i) => palette(TEAMS[this.batting], this.kit, this.squads[this.batting][i % 11], "batter");
    const c = colours(on);
    this.striker.colours(c);
    this.echo.colours(c);
    this.partner.colours(colours(off));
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
    l.pins = new Set(["b_tap", this.act_, this.gait, "k_squat", "f_run0", "r_run0", "n_wait"].map((n) => NOTES[n].sheet));
    return this.library.need("b_tap", "b_front", this.act_, this.gait, "k_squat", "f_run0", "r_run0", "m_ready", "m_crouch", "n_wait");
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
    if (this.sideOn(play)) l.push(this.sideOn(play));
    const d = play.stroke?.drawing;
    if (d) this.library.sharpen(`s_${d}`, `s_${STROKES[d].then || d}`);
    return this.library.need(...l);
  }
  /** The drawing of a stroke from square of the wicket, if there is one. */
  sideOn(play) {
    const d = play?.stroke?.drawing;
    if (!d) return null;
    const n = `q_${{ cutLow: "cut", pullLow: "pull", punchHi: "punch" }[d] || STROKES[d].then || d}`;
    return NOTES[n] ? n : null;
  }
  /** The shine goes off the ball as the overs go by. */
  age(overs) {
    const k = Math.min(1, overs / 15);
    const m = this.ball.material;
    m.roughness = mix(0.3, 0.72, k);
    m.bumpScale = 1.2 + k;
    m.color.setScalar(1 - 0.22 * k);
  }
  /** A new ball: nobody has moved yet. */
  begin(delivery) {
    this.delivery = delivery;
    const r = delivery.release;
    const m = this.b.left ? -1 : 1;
    this.origin = [r[0] - m * this.hand0[0], r[2] - this.hand0[2]];
    // Which side of the stumps he comes from: the umpire and the other batter
    // give him room on it.
    this.from = Math.sign(this.origin[0]) || 1;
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
    const line = clamp(g.x(back ? 0.05 : 0.75) + (back ? 0.2 : 0.17), -0.46, 0.46);
    // ...made while the feet are off the ground
    const pre = (s) => line * smooth((s - (tc - 0.42)) / 0.22);
    if (stroke) {
      const { t0, hit } = stroke.swing;
      const own = STROKES[stroke.drawing].c;
      const to = clamp(stroke.c[0] - own[0], -0.55, 0.55);
      // What is left to make up he mostly leans for: planted feet stay put.
      const from = pre(t0);
      const more = to - from;
      const lean = clamp(more, -0.17, 0.17);
      const go = smooth((t - t0) / Math.max(0.08, (hit - t0) * 0.92));
      // The lean carries the hands but not the feet; at the height of the ball
      // on the drawing it is worth this much of itself.
      const h = clamp((own[1] * 0.991 - own[2] * 0.132 - 0.05) / 0.9);
      const share = h * h * (3 - 2 * h);
      const x = from + (more - lean * share) * go;
      // and the same up and down, for the height of the ball
      const high = (stroke.c[1] - own[1]) * 0.991 - (stroke.c[2] - own[2]) * 0.132;
      const rise = clamp(high, -0.11, 0.11) * smooth(h / 0.4);
      const after = 1 - smooth((t - hit - 0.1) / 0.35);
      const s = t < hit ? (-0.13 * (hit - t)) / Math.max(0.02, hit - t0) : t - hit;
      // drawn for a low or a high ball: the end of it is the common one
      const then = STROKES[stroke.drawing].then;
      const last = then && s > HAND ? then : stroke.drawing;
      return { name: `s_${last}`, s, x, lean: lean * go * (1 - 0.6 * smooth((t - hit - 0.25) / 0.5)), rise: rise * go * after, from: last === then ? hit + HAND : t0, before: last === then ? { name: `s_${stroke.drawing}`, s } : { name: press, s: clamp(t0 - tc, -0.42, -0.13) } };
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
    const c = camera.position;
    const front = c.z < CREASE - 4 && Math.abs(c.x) < 30;
    const square = !front && q.square && this.sideOn(play);
    const put = (g, name, s, x, { fade = 1, lean = 0, rise = 0 } = {}) => {
      g.at = [-this.side * x, 0, CREASE];
      g.scale = 1;
      g.u.uNear.value = 0.35;
      return g.show(name, s, { flip: this.side, fade, lean: -this.side * lean, rise });
    };
    if (square) {
      // from square of the wicket, for a replay
      const w = this.striking({ ...q, stroke, again: true });
      const { t0, hit } = stroke.swing;
      const s = t < t0 ? -0.13 - (t0 - t) : w.s;
      f.at = [-this.side * w.x, 0, CREASE - (stroke.c[2] - NOTES[square].c[2])];
      f.scale = 1;
      f.u.uNear.value = 0.35;
      f.show(square, Math.min(s, hit + 2), { flip: this.side });
    } else if (ran && t > start) {
      const w = this.striking({ ...q, stroke });
      this.along(f, t - play.t, ran, CREASE, -CREASE, this.side * 1.2, -this.side * w.x, 0.5);
      // out of the end of the stroke and into the first stride
      const since = t - start;
      if (front && stroke && since < 0.14) put(e, w.name, w.s, w.x, { fade: 1 - smooth(since / 0.14), lean: w.lean, rise: w.rise });
    } else if (!front) {
      // seen from elsewhere: the small figure, from the right side
      f.at = [stroke ? -this.side * this.striking({ ...q, stroke }).x : 0, 0, CREASE];
      f.yaw = Math.PI;
      f.scale = 1;
      this.small(f, "r_wait");
    } else {
      const w = this.striking({ ...q, stroke });
      const out = play?.out && t > play.out.t + 0.75 ? t - play.out.t - 0.75 : -1;
      const joy = q.cheer > 0;
      if (joy) put(f, "b_salute", t, 0);
      else if (out >= 0 && NOTES.b_out) {
        put(f, "b_out", out, w.x);
        if (out < 0.16) put(e, w.name, w.s, w.x, { fade: 1 - out / 0.16, lean: w.lean, rise: w.rise });
      } else {
        if (!put(f, w.name, w.s, w.x, w) && w.before) put(f, w.before.name, w.before.s, w.x);
        const since = t - w.from;
        if (w.before && since < (w.before.name[0] === "s" ? 0.09 : 0.05) && !(q.again && w.before.name[0] !== "s") && f.showing?.name === w.name) put(e, w.before.name, w.before.s, w.x, { fade: 1 - since / (w.before.name[0] === "s" ? 0.09 : 0.05), lean: w.lean, rise: w.rise });
      }
    }
    // the other batter backs up as the ball is bowled
    const m = this.from || 1;
    const p = this.partner;
    if (ran && t > start - 0.1) return this.along(p, t - play.t, ran, -CREASE - 0.35 + 2.1 * ramp(play.t + 0.4, -0.35, 1.1), CREASE, -this.side * 1.2, -m * 1.22, 0.4);
    const k = ramp(t, -0.35, 1.1);
    p.at = [-m * 1.22, 0, -CREASE - 0.35 + 2.1 * k];
    p.yaw = 0;
    if (k > 0.01 && k < 0.99) this.runner(p, "walk", (k * 2.1) / STROLL);
    else this.runner(p, "wait", q.idle || 0);
  }
  /** A batter on the move or waiting: large from behind or in front, near the
   *  main camera; otherwise the small figure. */
  runner(f, what, turns) {
    f.scale = 1;
    const { angle } = f.side(this.q.camera);
    const [behind, ahead] = [angle > 2.65, angle < 0.5];
    if ((behind || (ahead && what === "run")) && this.grain(f) > 60) {
      const n = behind ? `n_${what}` : "n_come";
      if (f.show(n, what === "wait" ? turns : turns * NOTES[n].loop)) return;
    }
    if (what === "wait") this.small(f, "r_wait");
    else this.small(f, "r_run", turns * NOTES.r_run0.loop);
  }
  /** Between the wickets: from a standing start wherever he was, across to his
   *  side of the pitch in the first few strides. */
  along(f, since, n, from, to, lane, x0, t0) {
    let leg = 0;
    while (leg < n && since > runTime(leg + 1)) leg++;
    const [a, b] = leg % 2 ? [to, from] : [from, to];
    f.scale = 1;
    if (leg >= n) {
      const e = since - runTime(n);
      const [end, back] = n % 2 ? [to, from] : [from, to];
      const dir = Math.sign(end - back);
      const go = 2.4 * (1 - Math.exp(-e * 1.6));
      f.at = [lane, 0, end + dir * go];
      f.yaw = dir > 0 ? 0 : Math.PI;
      if (e < 1.1) this.runner(f, "run", go / STRIDE);
      else this.runner(f, "wait", e);
      return;
    }
    const set = leg ? runTime(leg + 1) - 2.95 : t0;
    const s = clamp((since - set) / (runTime(leg + 1) - set));
    const e = clamp(s * 1.125 - 0.125 * (1 - Math.exp(-s * 9)));
    f.at = [leg ? lane : mix(x0, lane, smooth((e * Math.abs(b - a)) / 5)), 0, mix(a, b, e)];
    f.yaw = b > a ? 0 : Math.PI;
    this.runner(f, "run", (Math.abs(b - a) * e) / STRIDE);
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
    const far = (s) => {
      let i = 0;
      while (i < n.t.length - 1 && n.t[i + 1] <= s) i++;
      const k = i < n.t.length - 1 ? (s - n.t[i]) / (n.t[i + 1] - n.t[i]) : 0;
      return [mix(n.go[i], n.go[Math.min(i + 1, n.go.length - 1)], k), i, k];
    };
    // off the strip as he slows: he may not run down the middle of it
    const off = (s) => this.from * 0.42 * smooth((s - 0.35) / 1.1);
    const [go, i, k] = far(s);
    f.at = [ox + off(s), 0, oz + go];
    const mv = play ? this.moveOf(play, (x) => x.bowler) : null;
    // He can break off his run-through once he is upright, not before; and at a
    // wicket he stays with it, unless it is his catch.
    const free = Math.max(mv?.[1].t0 ?? 0, 0.46);
    const his = mv && (["catch", "gather", "dive"].includes(mv[1].then) || !play.out || play.out.how === "run out");
    if (his && t > free) return this.act(f, mv[0], { ...mv[1], t0: free, t1: Math.max(mv[1].t1, free + 0.16) }, t, play, [ox + off(free), oz + far(free)[0]]);
    const joy = play?.out ? Math.max(play.out.t + 0.3, 0.8) : Infinity;
    if (t > joy && play.out.how !== "run out") {
      // arms up, and off to his friends
      const e = t - joy;
      f.at = [(ox + off(joy)) * Math.exp(-e * 0.3), 0, oz + far(joy)[0] + 2.6 * (1 - Math.exp(-e * 0.9))];
      if (behind) f.show("w_cheer", e, { flip: m });
      else f.show("m_joy", e, { flip: m }) || this.small(f, "f_cheer", e);
      return;
    }
    if (behind) f.show(this.act_, s, { flip: m });
    else this.small(f, t < 0.3 ? "f_look" : "f_set");
    grip(n, i, Math.min(i + 1, n.t.length - 1), k, oz + go);
  }
  /** Where the bowler has got to, for the cameras. */
  bowlerAt(t, play) {
    const n = NOTES[this.act_];
    const s = clamp(t, n.t[0], n.t[n.t.length - 1]);
    let i = 0;
    while (i < n.t.length - 1 && n.t[i + 1] <= s) i++;
    const m = this.from;
    const joy = play?.out ? Math.max(play.out.t + 0.3, 0.8) : Infinity;
    const e = Math.max(0, t - joy);
    return [(this.origin[0] + m * 0.42 * smooth((s - 0.35) / 1.1)) * Math.exp(-e * 0.3), 0, this.origin[1] + n.go[i] + 2.6 * (1 - Math.exp(-e * 0.9))];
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
      if (t < 0.02) {
        // In with the bowler, a few easy strides, and down as he lets it go.
        const far = m.close ? 0 : 3.2 * (1 - ramp(t, -2.7, -0.42));
        f.at = [m.x - Math.sin(y0) * far, 0, m.z - Math.cos(y0) * far];
        if (far > 0 && far < 3.2) this.small(f, "f_walk", (-far / STROLL) * NOTES.f_walk0.loop + (m.x % 1));
        else this.settle(f, clamp((t + (m.close ? 0.62 : 0.42)) / 0.4), m, q);
      } else if (!play || t < play.t + 0.35) this.settle(f, 1, m, q);
      else if (play.boundary === 6 && t > play.field.t) this.small(f, "f_hips");
      else this.settle(f, 1 - ramp(t, play.t + 0.35, play.t + 0.85), m, q);
    }
  }
  /** Standing (0) to crouched, hands ready (1). */
  settle(f, low, m, q) {
    const { angle, flip } = f.side(q.camera);
    if (angle < 1.1 && this.grain(f) > 100) {
      if (low >= 1 ? f.show("m_ready", (q.idle || 0) + m.x, { flip }) : f.show("m_crouch", low * 0.4, { flip })) return;
    }
    if (low <= 0) this.small(f, "f_look");
    else if (low >= 1) this.small(f, "f_set");
    else this.small(f, "f_crouch", low * 0.4);
  }
  /** Behind the stumps: down, up with the ball, and gather. */
  keep(f, m, mv, t, play) {
    f.at = [m.x, 0, m.z];
    f.yaw = Math.PI;
    const cheer = play?.out && t > play.out.t + (play.out.how === "caught behind" ? 0.5 : 0.25);
    const taking = play && mv && (mv.then === "catch" || mv.then === "gather" || mv.then === "dive");
    if (taking) {
      const [bx, by] = [mv.ball[0] - m.x, mv.ball[1]];
      const wide = Math.abs(bx) > 0.32 && by < 1.2;
      const go = Math.max(play.t + 0.06, Math.min(mv.t0, mv.at - 0.45));
      const k = smooth((t - go) / Math.max(0.1, mv.at - go));
      // he faces us, so his left is on our right: +x of the world is his right
      f.at[0] = m.x + (bx - (wide ? Math.sign(bx) * 0.72 : 0)) * k;
      if (cheer) return void f.show("k_cheer", t - play.out.t);
      f.show(by > 1.05 ? "k_high" : wide ? "k_side" : "k_take", t - mv.at, { flip: wide && bx > 0 ? -1 : 1 }) || f.show("k_rise", 1);
      if (t >= mv.at && !play.field?.throw) this.held = { p: [mix(mv.ball[0], f.at[0], ramp(t, mv.at, mv.at + 0.2)), Math.max(0.6, by * 0.9), m.z - 0.38] };
      return;
    }
    if (mv && t > mv.t0) {
      this.act(f, m, mv, t, play, [m.x, m.z]);
      // where he has got to, if he has stopped
      if (cheer && t > mv.t1 && this.grain(f) > 60) f.show("k_cheer", t - play.out.t);
      return;
    }
    if (cheer) return void f.show("k_cheer", t - play.out.t);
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
        // Launch from where he can get a hand to it; then it goes with the hand.
        // Close to, that is along the picture; from afar, along the ground.
        const l = Math.hypot(ball[0] - x0, ball[2] - z0) || 1;
        const [ux, uz] = close ? [rx * side, rz * side] : [(ball[0] - x0) / l, (ball[2] - z0) / l];
        const n = NOTES.m_dive;
        const hand = (q) => {
          let i = 0;
          while (i < n.t.length - 2 && n.t[i + 1] <= q) i++;
          const k = clamp((q - n.t[i]) / (n.t[i + 1] - n.t[i]));
          return n.hand[i].map((v, c) => mix(v, n.hand[i + 1][c], k));
        };
        const reach = hand(0)[0];
        const k = smooth((s + lead) / lead);
        f.at = [mix(f.at[0], ball[0] - ux * reach, k), 0, mix(f.at[2], ball[2] - uz * reach, k)];
        if (!(close && f.show("m_dive", s, { flip: side }))) f.show("f_dive", s, { flip: side });
        if (this.held) {
          const h = hand(s);
          this.held.p = [f.at[0] + ux * h[0], mix(ball[1], Math.max(BALL.r, h[1]), ramp(s, 0, 0.1)), f.at[2] + uz * h[0]];
        }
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
    a.at = [-0.3 * (this.from || 1), 0, -PITCH.half - 1.5];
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
    if (angle > 2.6 && this.grain(a) > 60 && a.show("u_back", this.q.idle + 1.3)) return;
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
    // Always its own size, against everything round it. Only where that would
    // be less than a dot on the glass is it kept to a dot.
    const away = camera.position.distanceTo(b.position);
    const px = (BALL.r / (away * Math.tan((camera.fov * Math.PI) / 360))) * (this.q.pixels || 700);
    b.scale.setScalar(Math.max(1, DOT / px));
    b.material.emissiveIntensity = this.glow * (px < 4 ? 2.4 : 1);
    this.trail(t, play, camera, speed, p);
    this.flight(t, play, camera);
  }
  /** The broadcaster's drawing: the way it has come through the air, and a ring
   *  where it lands. Nothing for what goes along the ground. */
  flight(t, play, camera) {
    const k = play?.after;
    const first = play?.hit && play.lofted ? k.bounces[0]?.t ?? k.end : 0;
    const down = play?.field?.caught ? play.field.t : Math.min(first, k?.end ?? 0);
    const on = first && t > play.t + 0.25 && t < down + 1.1;
    this.line.visible = !!on;
    this.spot.visible = !!on && t > down && !play.field.caught;
    if (!on) return;
    const head = Math.min(t, down);
    const long = Math.min(0.85, head - play.t - 0.1);
    const pos = this.line.geometry.attributes.position;
    const c = camera.position;
    const px = (2 * Math.tan((camera.fov * Math.PI) / 360)) / (this.q.pixels || 800);
    for (let i = 0; i < this.lineN; i++) {
      const q = k.at(head - (long * i) / (this.lineN - 1));
      const next = k.at(head - (long * (i + 1)) / (this.lineN - 1));
      const x = unit(cross([q[0] - next[0], q[1] - next[1], q[2] - next[2]], [c.x - q[0], c.y - q[1], c.z - q[2]]));
      const w = px * Math.hypot(c.x - q[0], c.y - q[1], c.z - q[2]) * 0.9;
      pos.setXYZ(i * 2, q[0] + x[0] * w, q[1] + x[1] * w, q[2] + x[2] * w);
      pos.setXYZ(i * 2 + 1, q[0] - x[0] * w, q[1] - x[1] * w, q[2] - x[2] * w);
    }
    pos.needsUpdate = true;
    this.line.material.uniforms.uK.value = 0.85 * (1 - ramp(t, down + 0.2, down + 1.1));
    if (this.spot.visible) {
      const e = k.at(down);
      const s = (t - down) / 1.1;
      this.spot.position.set(e[0], Math.max(0.03, e[1]), e[2]);
      if (e[1] < 0.3) this.spot.rotation.set(-Math.PI / 2, 0, 0);
      else this.spot.quaternion.copy(camera.quaternion);
      this.spot.scale.setScalar(0.5 + 1.5 * smooth(s * 2));
      this.spot.material.opacity = 1 - smooth((s - 0.4) / 0.6);
    }
  }
  trail(t, play, camera, speed, p) {
    const on = speed > 6 && t > 0.02;
    this.tail.visible = on;
    if (!on) return;
    const pos = this.tail.geometry.attributes.position;
    const at = (s) => (play ? ballAt(play, Math.max(0, s)) : this.delivery.track.at(Math.max(0, s)));
    const c = camera.position;
    const len_ = SHUTTER * (this.q.rate || 1);
    const w0 = BALL.r * this.ball.scale.x * 0.96;
    let prev = p;
    for (let i = 0; i < this.tailN; i++) {
      const s = t - (len_ * i) / (this.tailN - 1);
      // Never smear back across the moment it was struck.
      const q = play && t > play.t ? at(Math.max(s, play.t)) : at(s);
      const dir = i ? [prev[0] - q[0], prev[1] - q[1], prev[2] - q[2]] : [0, 0, 1];
      const x = unit(cross(Math.hypot(...dir) < 1e-5 ? [0, 0, 1] : dir, [c.x - q[0], c.y - q[1], c.z - q[2]]));
      const w = w0;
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
    this.ball.visible = this.tail.visible = this.line.visible = this.spot.visible = false;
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
  between({ pos: from, look: to, fov }) {
    const wide = Math.tan((fov * Math.PI) / 360) * 0.5;
    const [dx, dz] = [to[0] - from[0], to[2] - from[2]];
    const d = Math.hypot(dx, dz);
    return this.everyone.filter((f) => {
      const [x, z] = [f.at[0] - from[0], f.at[2] - from[2]];
      const along = (x * dx + z * dz) / d;
      return along > -0.5 && along < d - 1.1 && Math.abs(x * dz - z * dx) / d < 0.55 + along * wide;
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
    for (const o of [this.ball, this.tail, this.line, this.spot, this.blobs]) {
      o.geometry.dispose();
      o.material.dispose();
    }
    this.group.removeFromParent();
  }
}
