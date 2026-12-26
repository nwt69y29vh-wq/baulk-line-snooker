/**
 * cast.js: everybody on the field, the bat and the ball. Given a passage of
 * play and a moment on its clock (0 is the ball leaving the bowler's hand),
 * puts everyone where they are at that moment. Because it is a function of time
 * alone, replays and slow motion cost nothing extra.
 */
import * as THREE from "../../vendor/three.min.js";
import { BALL, BAT, CREASE, PITCH } from "../config.js";
import { runTime } from "../game/fielding.js";
import { ballAt } from "../game/umpire.js";
import { TEAMS } from "../game/teams.js";
import { add, clamp, cross, lerp3, mix, ramp, seeded, smooth, unit } from "../core/vec.js";
import { Person } from "./people.js";
import { STAND, blendPose, newBones, solve } from "./rig.js";
import * as S from "./stances.js";
import { badge, glow, leather, patch, willow } from "./textures.js";

const RUNS = { fast: 6.4, leftfast: 6.2, medium: 5.6, slow: 4.8, offspin: 2.5, legspin: 2.9, leftarm: 2.5 };
const shifted = (p, dx, dz) => {
  const o = { ...p };
  for (const k of ["hips", "footL", "footR", "handL", "handR"]) o[k] = [p[k][0] + dx, p[k][1], p[k][2] + dz];
  return o;
};
const face = (dx, dz) => Math.atan2(dx, dz);

/** Colours for one player. */
export function colours(teamKey, kit, who, role) {
  const t = TEAMS[teamKey];
  const k = t.kit;
  const w = kit === "whites";
  const base = { skin: who.skin, hair: who.hair, beard: who.beard, shell: k.shell, cap: k.shell, badge2: k.trim, hat: "#eeebe1", stripe: w ? k.shirt : k.stripe, band: w ? 0 : 1, shoe: "#ecebe7" };
  if (role === "umpire") return { ...base, shirt: w ? "#f0efe9" : "#c23a3f", trouser: "#1c1e24", trim: w ? "#f0efe9" : "#1c1e24", stripe: "#1c1e24", band: 0, hat: "#f1efe6", shoe: "#22242a" };
  if (w) return { ...base, shirt: "#efede6", trouser: "#eae7dd", trim: "#efede6", pad: "#ece9df", glove: "#eeece6", mitt: "#e6e2d6" };
  return { ...base, shirt: k.shirt, trouser: k.trouser, trim: k.trim, pad: k.shell, glove: "#eeece6", mitt: k.trim, hat: k.shell };
}

function batMesh(accent) {
  // handle, shoulders and blade as one body of revolution-less rings
  const ring = [];
  const N = 16;
  const sec = (s, half, front, back, spine, round) => {
    const o = [];
    for (let i = 0; i < N; i++) {
      const a = (i / N) * Math.PI * 2;
      const c = Math.cos(a);
      const n = Math.sin(a);
      const sq = (v) => Math.sign(v) * Math.pow(Math.abs(v), round);
      let f = n > 0 ? sq(n) * front : sq(n) * back;
      if (n < 0) f -= spine * Math.pow(1 - Math.abs(c), 1.4); // the swell behind
      o.push([s, sq(c) * half, f]);
    }
    ring.push(o);
  };
  const H = BAT.half;
  sec(BAT.butt - 0.002, 0.004, 0.004, 0.004, 0, 1);
  sec(BAT.butt, 0.0185, 0.0185, 0.0185, 0, 1);
  sec(BAT.butt + 0.02, 0.0175, 0.0175, 0.0175, 0, 1);
  sec(BAT.blade - 0.03, 0.0165, 0.016, 0.0165, 0, 1);
  sec(BAT.blade - 0.012, 0.019, 0.0165, 0.018, 0, 0.95);
  sec(BAT.blade + 0.012, 0.036, 0.017, 0.016, 0.006, 0.7);
  sec(BAT.blade + 0.045, H - 0.003, 0.019, 0.014, 0.012, 0.5);
  sec(BAT.blade + 0.1, H, 0.021, 0.014, 0.018, 0.42);
  sec(BAT.sweet - 0.12, H, 0.022, 0.018, 0.026, 0.42);
  sec(BAT.sweet, H, 0.022, 0.02, 0.031, 0.42);
  sec(BAT.toe - 0.05, H, 0.021, 0.016, 0.02, 0.42);
  sec(BAT.toe - 0.008, H - 0.004, 0.018, 0.012, 0.01, 0.45);
  sec(BAT.toe, H - 0.014, 0.01, 0.006, 0.002, 0.5);
  const pos = [];
  const uv = [];
  const idx = [];
  const col = [];
  ring.forEach((r, j) => r.forEach((p) => {
    // blade along -y so that the texture's top is at the shoulders
    pos.push(p[1], -p[0], p[2]);
    const v = clamp((p[0] - BAT.blade) / (BAT.toe - BAT.blade));
    uv.push(p[1] / (2 * H) + 0.5, 1 - v);
    const grip = j < 4;
    col.push(...(grip ? [0.05, 0.055, 0.065] : j === 4 ? [0.5, 0.42, 0.3] : [1, 1, 1]));
  }));
  for (let j = 0; j < ring.length - 1; j++) for (let i = 0; i < N; i++) {
    const [a, b, c, d] = [j * N + i, j * N + ((i + 1) % N), (j + 1) * N + i, (j + 1) * N + ((i + 1) % N)];
    idx.push(a, b, c, b, d, c);
  }
  const last = (ring.length - 1) * N;
  for (let i = 1; i < N - 1; i++) idx.push(last, last + i, last + i + 1), idx.push(0, i + 1, i);
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  // Only the face wears the sticker: the back samples plain wood lower down.
  const nr = g.attributes.normal;
  const u2 = g.attributes.uv;
  for (let i = 0; i < nr.count; i++) if (nr.getZ(i) < 0.2) u2.setY(i, 0.05 + u2.getY(i) * 0.38);
  const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ map: willow(accent, "TIMBER"), vertexColors: true, roughness: 0.52, side: THREE.DoubleSide }));
  m.castShadow = true;
  m.receiveShadow = true;
  m.matrixAutoUpdate = false;
  return m;
}
/** Lay the bat's mesh along a bat (see physics/bat.js). */
function layBat(mesh, b, flip = 1) {
  // mesh x across the blade, y against it, z out of the face; `flip` undoes a
  // left-hander's mirror so that the lettering still reads
  const x = cross(b.n, b.d).map((v) => v * flip);
  mesh.matrix.set(x[0], -b.d[0], b.n[0], b.o[0], x[1], -b.d[1], b.n[1], b.o[1], x[2], -b.d[2], b.n[2], b.o[2], 0, 0, 0, 1);
  mesh.matrixWorldNeedsUpdate = true;
}

export class Cast {
  constructor(scene, { batting, bowling, kit, ballKind, squads, side, lite, look }) {
    this.scene = scene;
    this.group = new THREE.Group();
    scene.add(this.group);
    this.kit = kit;
    this.side = side;
    this.batting = batting;
    this.bowling = bowling;
    this.squads = squads;
    this.texts = [];
    this.lite = lite;
    const person = (role, team, who, opt, print) => {
      const c = colours(team, kit, who, role === "umpire" ? "umpire" : role);
      if (print) {
        const t = TEAMS[team];
        c.badge = badge({ name: t.name, code: t.code, number: who.number, ink: t.kit.ink, whites: kit === "whites", accent: kit === "whites" ? t.kit.shirt : t.kit.trim });
        this.texts.push(c.badge);
      }
      const p = new Person(role, c, opt);
      p.mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 1, 0), 2.4);
      p.mesh.frustumCulled = true;
      this.group.add(p.group);
      return p;
    };
    const [A, B] = [squads[batting], squads[bowling]];
    this.striker = person("batter", batting, A[0], {}, true);
    this.partner = person("batter", batting, A[1], { lite: true }, true);
    this.bat = batMesh(TEAMS[batting].accent);
    this.striker.group.add(this.bat);
    this.bat2 = batMesh(TEAMS[batting].accent);
    this.partner.group.add(this.bat2);
    this.bowlers = new Map();
    this.person = person;
    this.keeper = person("keeper", bowling, B[1], { lite }, true);
    this.men = [];
    for (let i = 0; i < 9; i++) this.men.push(person(i % 3 === 1 ? "fielderHat" : "fielderCap", bowling, B[2 + i], { lite: true }, i < 9));
    const u = { skin: "#c08a62", hair: "#8a8783", beard: 0 };
    this.umpires = [person("umpire", bowling, u, { lite: true }), person("umpire", bowling, { ...u, skin: "#8f5a38" }, { lite: true })];

    /* the ball */
    const l = leather(ballKind);
    this.texts.push(l.map, l.bump);
    this.ball = new THREE.Mesh(new THREE.SphereGeometry(BALL.r, 28, 20), new THREE.MeshStandardMaterial({ map: l.map, bumpMap: l.bump, bumpScale: 1.2, roughness: ballKind === "red" ? 0.32 : 0.4, emissive: ballKind === "white" ? "#fff" : ballKind === "pink" ? "#ff2f7d" : "#000", emissiveIntensity: look.night ? 0.12 : 0.03 }));
    this.ball.castShadow = true;
    this.group.add(this.ball);
    this.turned = new THREE.Quaternion();
    this.lastT = 0;
    // a faint tail, as a long lens smears a quick ball
    const tg = new THREE.BufferGeometry();
    this.tailN = 14;
    tg.setAttribute("position", new THREE.BufferAttribute(new Float32Array(this.tailN * 6), 3));
    const ta = new Float32Array(this.tailN * 2).map((_, i) => 1 - Math.floor(i / 2) / (this.tailN - 1));
    tg.setAttribute("fade", new THREE.BufferAttribute(ta, 1));
    const ti = [];
    for (let i = 0; i < this.tailN - 1; i++) ti.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
    tg.setIndex(ti);
    this.tail = new THREE.Mesh(tg, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, uniforms: { uC: { value: new THREE.Color({ red: "#ff8f7e", white: "#ffffff", pink: "#ff9cc4" }[ballKind]) }, uK: { value: 0.3 } }, vertexShader: "attribute float fade; varying float vF; void main() { vF = fade; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.); }", fragmentShader: "varying float vF; uniform vec3 uC; uniform float uK; void main() { gl_FragColor = vec4(uC, vF * vF * uK); }" }));
    this.tail.frustumCulled = false;
    this.group.add(this.tail);

    // a bloom round the ball, for finding it against a crowd
    const halo = glow();
    this.texts.push(halo);
    this.halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: halo, transparent: true, depthWrite: false, opacity: 0.55, fog: false, color: "#fff" }));
    this.halo.visible = false;
    this.group.add(this.halo);

    /* soft dark patches under everybody's feet */
    const soft = patch();
    this.texts.push(soft);
    this.blobs = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ alphaMap: soft, color: "#000", transparent: true, opacity: 0.42, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -5, polygonOffsetUnits: -5 }), 18);
    this.blobs.frustumCulled = false;
    this.blobs.renderOrder = 3;
    this.blobs.position.y = 0.012;
    this.group.add(this.blobs);
    this.bones = newBones();
    this.luck = seeded(31);
    this.hide = new Set();
    this.setHand(side);
  }
  setHand(side) {
    this.side = side;
    this.striker.mirror(side < 0);
    this.partner.mirror(false);
  }
  get everyone() {
    return [this.striker, this.partner, this.bowler, this.keeper, ...this.men, ...this.umpires].filter(Boolean);
  }
  /** Get a bowler ready: his run-up is worked out so the hand meets the ball. */
  setBowler(b, key) {
    if (!this.bowlers.has(key)) {
      const who = this.squads[this.bowling][[0, 10, 9, 8, 7, 6, 5][this.bowlers.size % 7]];
      this.bowlers.set(key, this.person("bowler", this.bowling, who, { lite: this.lite }, true));
    }
    for (const [k, p] of this.bowlers) p.group.visible = k === key;
    this.bowler = this.bowlers.get(key);
    this.bowler.mirror(!!b.left);
    this.b = b;
    this.kind = b.spin ? "spin" : "pace";
    // Table of the run-up: distance and stride at each moment, from the start.
    const v = RUNS[key] || 5.5;
    const T = [];
    let [s, ph, t] = [0, 0, 0];
    while (s < b.runup && t < 12) {
      const now = v * smooth(0.12 + t / 1.3);
      T.push([s, ph, now]);
      s += now / 60;
      ph += S.cadence(now) / 60;
      t += 1 / 60;
    }
    this.run = { T, time: t, dist: s, phase: ph, v };
    // Hand at release, in the action's own frame.
    const p = S.actionAt(0, this.kind);
    const j = solve(p, this.bones);
    const d = unit([j.wristR[0] - j.elbowR[0], j.wristR[1] - j.elbowR[1], j.wristR[2] - j.elbowR[2]]);
    this.hand0 = add(j.wristR, d, 0.1);
  }
  /** Seconds from the start of the run-up to release. */
  get runTime() {
    return this.run.time + S.LEAP;
  }
  setMen(list) {
    this.field = list;
    this.where = new Map();
    list.filter((m) => !m.keeper && !m.bowler).forEach((m, i) => this.where.set(m, this.men[i]));
    this.where.set(list.find((m) => m.keeper), this.keeper);
  }

  /** A new ball: nobody has moved yet. */
  begin(delivery) {
    this.delivery = delivery;
    const r = delivery.release;
    const m = this.b.left ? -1 : 1;
    this.origin = [r[0] - m * this.hand0[0], r[2] - this.hand0[2]];
    this.rise = r[1] / this.hand0[1];
    this.bowler.group.scale.set(m, this.rise, 1);
  }

  /**
   * Put everybody where they are.
   * @param {object} q  t: ball clock; play: from umpire.rule, or null while the
   *   ball is on its way; stroke; lean; idle: seconds since the last ball;
   *   leave; camera
   */
  show(q) {
    const { t, play = null, stroke = play?.stroke || null, camera } = q;
    this.q = q;
    this.batters(q, stroke);
    this.bowl(t, play);
    this.fielders(t, play, q);
    this.umpire(t, play);
    this.theBall(t, play, camera);
    this.ground();
  }

  batters({ t, play, lean = 0, idle = 0, leave = 0, cheer = 0 }, stroke) {
    const g = this.striker.group;
    const ran = play?.field?.ran || 0;
    const start = play ? play.t + 0.5 : Infinity;
    const away = [this.side * 1.2, -this.side * 1.2];
    if (ran && t > start) {
      this.along(this.striker, this.bat, t - play.t, ran, CREASE, -CREASE, away[0]);
    } else {
      g.position.set(0, 0, CREASE);
      g.rotation.y = Math.PI;
      const lift = stroke ? 1 : ramp(t, -0.55, -0.12);
      const { pose, bat } = S.batterAt({ t, stroke, lean, lift, leave, tap: idle });
      let p = pose;
      let b = bat;
      const gone = play?.out && t > play.out.t + 0.55 ? smooth((t - play.out.t - 0.55) / 0.9) : 0;
      if (gone) p = S.dejected(p);
      if (cheer > 0) {
        const s = S.salute(t);
        p = { ...s, hips: [0.3, 0.965, 0], footL: [0.44, 0, 0.02], footR: [0.16, 0, 0] };
        p.handR = add(s.handR, [0.3, 0, 0]);
        p.handL = add(s.handL, [0.3, 0, 0]);
        b = { o: p.handR, d: unit([-0.1, 1, 0.15]), n: unit([0, -0.15, 1]) };
        delete p.gripL;
      }
      this.seen = this.striker.set(p);
      layBat(this.bat, b, this.side);
    }
    const m = this.b?.left ? -1 : 1;
    const x = -m * 1.35;
    if (ran && t > start - 0.1) this.along(this.partner, this.bat2, t - play.t, ran, -CREASE + 1.2, CREASE, away[1]);
    else {
      // Backing up as the ball is bowled.
      const k = ramp(t, -0.2, 0.7);
      const z = -CREASE - 0.35 + 2.1 * k;
      this.partner.group.position.set(x, 0, z);
      this.partner.group.rotation.y = m * 0.25 * (1 - k);
      const walking = k > 0 && k < 1;
      const p = walking ? S.runAt((k * 2.1) / 1.4, 1.8, { carry: S.withBat }) : { ...STAND, back: [0, 0.16, 0], hips: [0, 0.95, 0], handR: [-0.26, 0.84, 0.16], gripR: [unit([-0.06, -1, 0.3]), unit([0.95, 0, 0.1])], handL: [0.28, 0.92, 0.12], look: [0, 0.04, 0] };
      this.partner.set(p);
      layBat(this.bat2, { o: p.handR, d: p.gripR[0], n: unit(cross(p.gripR[0], p.gripR[1])) });
    }
  }
  /** Between the wickets. */
  along(who, bat, since, n, from, to, lane) {
    let leg = 0;
    while (leg < n && since > runTime(leg + 1)) leg++;
    const g = who.group;
    const a = leg % 2 ? to : from;
    const b = leg % 2 ? from : to;
    let k;
    let v = 6;
    if (leg >= n) {
      const e = since - runTime(n);
      const [end, back] = n % 2 ? [to, from] : [from, to];
      const dir = Math.sign(end - back);
      g.position.set(lane, 0, end + dir * 2.4 * (1 - Math.exp(-e * 1.6)));
      g.rotation.y = dir > 0 ? 0 : Math.PI;
      v = 3.6 * Math.exp(-e * 1.6);
      k = e;
    } else {
      const s = clamp((since - (runTime(leg + 1) - 2.95)) / 2.95);
      const e = clamp(s * 1.12 - 0.06 * (1 - Math.exp(-s * 12)) * 2 + 0);
      g.position.set(lane, 0, mix(a, b, clamp(e)));
      g.rotation.y = b > a ? 0 : Math.PI;
      v = 6.4 * smooth(s * 5 + 0.2);
      k = since;
    }
    if (who === this.striker) g.scale.x = 1;
    const p = v > 0.7 ? S.runAt(k * S.cadence(Math.max(1.5, v)), v, { carry: S.withBat }) : { ...STAND, handR: [-0.27, 0.86, 0.14], gripR: [unit([-0.06, -1, 0.3]), unit([0.95, 0, 0.1])] };
    this.seen = who.set(p);
    layBat(bat, { o: p.handR, d: p.gripR[0], n: unit(cross(p.gripR[0], p.gripR[1])) });
  }

  bowl(t, play) {
    const g = this.bowler.group;
    const m = this.b.left ? -1 : 1;
    const [ox, oz] = this.origin || [0.7 * m, -CREASE];
    const join = -S.LEAP;
    let p;
    if (t < join) {
      const T = this.run.T;
      const i = Math.floor((this.run.time + (t - join)) * 60);
      if (i <= 0) {
        g.position.set(ox, 0, oz + S.joinOf(this.kind) - this.run.dist);
        g.rotation.y = 0;
        const wait = this.q.idle || 0;
        this.bowler.set({ ...STAND, back: [0, 0.12 + 0.02 * Math.sin(wait * 2), 0], handR: [-0.12, 1.12, 0.3], handL: [0.1, 1.12, 0.3], look: [0, 0.06, 0] });
        return;
      }
      const [s, ph, v] = T[Math.min(i, T.length - 1)];
      p = S.runAt(ph - this.run.phase + 0.86, v);
      p.handR = add(p.handR, [0.05, 0.05, 0.04]);
      const near = ramp(t, join - 0.14, join);
      const dz = S.joinOf(this.kind) - (this.run.dist - s);
      p = shifted(p, 0, dz);
      if (near) p = blendPose(p, S.actionAt(join, this.kind), near);
    } else {
      const end = this.kind === "pace" ? 0.46 : 0.5;
      p = S.actionAt(Math.min(t, end), this.kind);
      if (t > end) {
        const mv = play ? this.moveOf(play, (x) => x.bowler) : null;
        const e = t - end;
        const v = this.kind === "pace" ? 3.4 * Math.exp(-e * 2.6) : 0;
        const dz = this.kind === "pace" ? (3.4 / 2.6) * (1 - Math.exp(-e * 2.6)) : 0;
        if (mv && t > mv[1].t0) return this.act(this.bowler, mv[0], mv[1], t, play, [ox, oz + p.hips[2] + dz], m);
        const q = v > 0.5 ? S.runAt(0.2 + e * 1.6, Math.max(1, v)) : S.setAt(0.45);
        q.hips = q.hips.slice();
        p = blendPose(p, shifted(q, 0, p.hips[2] + dz), smooth(e / 0.3));
        if (play?.out && t > play.out.t + 0.25 && play.out.how !== "run out") {
          const c = S.cheerAt(t);
          p = blendPose(p, shifted(c, 0, p.hips[2]), smooth((t - play.out.t - 0.25) / 0.3));
        }
      }
    }
    const dz = p.hips[2];
    g.position.set(ox, 0, oz + dz);
    g.rotation.y = 0;
    g.scale.set(m, this.rise || 1, 1);
    this.bowlerSeen = this.bowler.set(shifted(p, 0, -dz));
  }
  moveOf(play, f) {
    for (const e of play.moves) if (f(e[0])) return e;
    return null;
  }

  fielders(t, play, q) {
    for (const [m, who] of this.where) {
      const mv = play?.moves.get(m);
      if (mv && t > mv.t0) {
        this.act(who, m, mv, t, play, [m.x, m.z], 1);
        continue;
      }
      const g = who.group;
      const aim = play && t > play.t ? ballAt(play, t) : [0, 0, m.z > PITCH.half ? 0 : CREASE];
      if (m.keeper) {
        const rise = ramp(t, 0.12, 0.42);
        g.position.set(m.x, 0, m.z);
        g.rotation.y = Math.PI;
        who.set(S.squatAt(rise));
        if (play && t > play.t + 0.5) this.idle(who, m, t, play, aim);
        continue;
      }
      if (play && t > play.t + 0.35) {
        this.idle(who, m, t, play, aim);
        continue;
      }
      const yaw = face(-m.x, CREASE - m.z);
      const walk = m.close ? 0 : clamp(-t / 2.2);
      const back = walk * 2.6;
      g.position.set(m.x - Math.sin(yaw) * back, 0, m.z - Math.cos(yaw) * back);
      g.rotation.y = yaw;
      const low = m.close ? 0.85 : ramp(t, -0.5, 0.05);
      if (!m.close && walk > 0.05 && t > -2.2) who.set(blendPose(S.runAt((2.6 - back) / 1.44 + m.x, 1.2), S.setAt(1), ramp(t, -0.6, -0.1)));
      else who.set(S.setAt(low * 0.95, Math.sin((q.idle || 0) * 1.3 + m.x)));
    }
  }
  /** Someone with nothing to do turns to look, or celebrates. */
  idle(who, m, t, play, aim) {
    const g = who.group;
    const o = play.out;
    if (o && t > o.t + 0.3) {
      // In to the middle to share it.
      const e = t - o.t - 0.3 - (Math.abs(m.x) % 1) * 0.3;
      const to = [play.field?.fielded && o.how === "caught" ? play.field.fielded[0] : 0, play.field?.fielded && o.how === "caught" ? play.field.fielded[2] : 0];
      const d = Math.hypot(to[0] - m.x, to[1] - m.z);
      const go = clamp(e * 4.5, 0, Math.max(0, d - 3 - (Math.abs(m.z) % 3)));
      const k = go / (d || 1);
      g.position.set(mix(m.x, to[0], k), 0, mix(m.z, to[1], k));
      g.rotation.y = face(to[0] - m.x, to[1] - m.z);
      const c = S.cheerAt(t, m.x);
      const r = go > 0 && go < d - 6 ? S.runAt(e * S.cadence(4.5), 4.5) : c;
      if (r !== c) {
        r.handL = c.handL;
        r.handR = c.handR;
        r.poleL = c.poleL;
        r.poleR = c.poleR;
      }
      who.set(r);
      return;
    }
    const k = ramp(t, play.t + 0.35, play.t + 0.9);
    const y0 = m.keeper ? Math.PI : face(-m.x, CREASE - m.z);
    let dy = face(aim[0] - m.x, aim[2] - m.z) - y0;
    dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    g.position.set(m.x, 0, m.z);
    g.rotation.y = y0 + dy * k;
    const six = play.boundary === 6 && t > play.field.t;
    who.set(blendPose(m.keeper ? S.squatAt(1) : S.setAt(0.8), six ? S.hipsAt() : S.setAt(0.12), k));
  }
  /** Someone with a job: run there, take it, throw it. */
  act(who, m, mv, t, play, from, mirror) {
    const g = who.group;
    const [x0, z0] = from;
    const [dx, dz] = [mv.to.x - x0, mv.to.z - z0];
    const d = Math.hypot(dx, dz);
    const T = Math.max(0.05, mv.t1 - mv.t0);
    const u = clamp((t - mv.t0) / T);
    // quick off the mark, then steady
    const e = u < 1 ? clamp(u + 0.06 * Math.sin(u * Math.PI * 2) * -1) : 1;
    const v = d / T;
    let yaw = d > 0.6 ? face(dx, dz) : face((mv.ball?.[0] ?? 0) - x0, (mv.ball?.[2] ?? CREASE) - z0);
    const pos = [x0 + dx * e, z0 + dz * e];
    let p;
    const done = t - mv.t1;
    const r = play.field;
    const inHand = mv.at !== undefined && t >= mv.at - 0.001;
    if (done < 0 && d > 0.6) {
      p = S.runAt((d * e) / (v / S.cadence(v)), v);
      if (mv.then === "catch" && mv.ball && done > -0.5) {
        // round to face it, hands up
        const w = face(mv.ball[0] - mv.to.x, mv.ball[2] - mv.to.z);
        yaw += Math.atan2(Math.sin(w - yaw), Math.cos(w - yaw)) * ramp(done, -0.5, -0.1);
        p = blendPose(p, this.reach(mv.ball, [mv.to.x, mv.to.z], w, S.setAt(0.2)), ramp(done, -0.45, 0));
      }
    } else {
      const own = mv.ball;
      if (mv.then === "catch" || mv.then === "gather" || mv.then === "dive") {
        const s = t - mv.at;
        const toBall = face(own[0] - pos[0], own[2] - pos[1]);
        if (d <= 0.6 || !mv.dive) yaw = mix(yaw, yaw + Math.atan2(Math.sin(toBall - yaw), Math.cos(toBall - yaw)), 1);
        if (mv.dive) {
          // sideways to the ball
          const sg = Math.sign(Math.sin(toBall - face(-pos[0], CREASE - pos[1]))) || 1;
          const y = toBall - (sg * Math.PI) / 2;
          yaw = y;
          const l = Math.hypot(own[0] - pos[0], own[2] - pos[1]);
          const k = clamp((t - (mv.at - 0.32)) / 0.7);
          p = S.diveAt(k, sg, [sg * mix(0.7, Math.max(1.1, l), smooth(k * 2)), mix(1, Math.max(0.12, own[1] * (s > 0 ? Math.exp(-s * 4) : 1)), smooth(k * 2)), 0.05]);
          if (s > 0.75) p = blendPose(p, S.setAt(0.3), smooth((s - 0.75) / 0.5));
        } else {
          p = this.reach(own, pos, yaw, mv.then === "catch" ? S.setAt(0.25) : S.setAt(0.6));
          if (m.keeper) p = S.squatAt(own[1] > 0.6 ? 1 : 0.4, this.local(own, pos, yaw));
          if (s < 0) p = blendPose(m.keeper ? S.squatAt(1) : S.setAt(0.6), p, ramp(s, -0.3, -0.02));
          else if (s > 0.12) p = blendPose(p, S.setAt(0), smooth((s - 0.12) / 0.35));
        }
        if (r?.caught && s > 0.45) p = blendPose(p, S.cheerAt(t, 1), smooth((s - 0.45) / 0.35));
        else if (r?.throw && s > 0) {
          const w = r.throw;
          const k = (t - (w.t0 - 0.44)) / 0.8;
          if (k > 0) {
            const e2 = w.target === "striker" ? PITCH.half : -PITCH.half;
            const ty = face(0 - pos[0], e2 - pos[1]);
            yaw = yaw + Math.atan2(Math.sin(ty - yaw), Math.cos(ty - yaw)) * smooth(k * 4);
            p = blendPose(p, S.throwAt(clamp(k)), smooth(k * 5));
          }
        }
      } else if (mv.then === "take") {
        const w = r?.throw;
        yaw = face(own[0] - pos[0], own[2] - pos[1]);
        p = S.setAt(0.35);
        if (w && t > w.t1 - 0.5 && (w.target === "striker") === !!m.keeper) {
          const at = w.track.at(w.t1);
          p = blendPose(p, this.reach([at[0], 0.95, at[2]], pos, yaw, p), ramp(t, w.t1 - 0.5, w.t1));
        }
      } else p = mv.then === "chase" ? S.hipsAt() : S.setAt(0.1);
      if (done < 0.25 && d > 0.6 && mv.then !== "dive") p = blendPose(S.runAt((d * e) / (v / S.cadence(v)), v * 0.6), p, smooth(done / 0.25));
    }
    const since = t - mv.t0;
    if (since < 0.22 && d > 0.6) {
      const y0 = m.keeper ? Math.PI : m.bowler ? 0 : face(-m.x, CREASE - m.z);
      yaw = y0 + Math.atan2(Math.sin(yaw - y0), Math.cos(yaw - y0)) * smooth(since / 0.22);
      p = blendPose(m.keeper ? S.squatAt(0.8) : S.setAt(0.9), p, smooth(since / 0.22));
    }
    g.position.set(pos[0], 0, pos[1]);
    g.rotation.y = yaw;
    if (mirror < 0) g.scale.x = -1;
    const j = who.set(p);
    if (inHand && (!r?.throw || t < r.throw.t0)) {
      // the ball stays in his hands
      const h = lerp3(j.wristL, j.wristR, mv.dive && t < mv.at + 0.8 ? 0.5 : 0.92);
      const c = Math.cos(yaw);
      const s = Math.sin(yaw);
      const hx = h[0] * (mirror < 0 ? -1 : 1);
      this.held = { t, p: [pos[0] + hx * c + h[2] * s, h[1] + 0.02, pos[1] - hx * s + h[2] * c] };
    }
  }
  local(p, pos, yaw) {
    const [dx, dz] = [p[0] - pos[0], p[2] - pos[1]];
    const [c, s] = [Math.cos(yaw), Math.sin(yaw)];
    return [dx * c - dz * s, p[1], Math.max(0.2, dx * s + dz * c)];
  }
  reach(p, pos, yaw, base) {
    const q = this.local(p, pos, yaw);
    q[0] = clamp(q[0], -0.7, 0.7);
    q[2] = clamp(q[2], 0.2, 0.75);
    return S.reachFor(base, q);
  }

  umpire(t, play) {
    const [a, b] = this.umpires;
    a.group.position.set(this.b?.left ? 0.25 : -0.25, 0, -PITCH.half - 1.5);
    b.group.position.set(-this.side * 19, 0, CREASE);
    b.group.rotation.y = face(this.side * 19, 0);
    b.set(S.umpireAt(null, 0));
    let sign = null;
    let from = 0;
    if (play) {
      if (play.out && play.out.how !== "run out") {
        const obvious = play.out.how === "bowled" || play.out.how === "caught";
        sign = "out";
        from = play.out.t + (obvious ? 1.2 : 0.9);
      } else if (play.boundary) (sign = play.boundary === 6 ? "six" : "four"), (from = play.field.t + 0.5);
      else if (play.extra === "wide") (sign = "wide"), (from = play.t + 0.25);
    }
    a.set(S.umpireAt(sign && t > from ? sign : null, t - from));
  }

  theBall(t, play, camera) {
    const b = this.ball;
    let p;
    let speed = 0;
    this.heldNow = false;
    if (t < 0) {
      // in the bowler's hand
      const j = this.bowlerSeen || this.bowler.joints;
      if (j) {
        const g = this.bowler.group;
        const d = unit([j.wristR[0] - j.elbowR[0], j.wristR[1] - j.elbowR[1], j.wristR[2] - j.elbowR[2]]);
        const h = add(j.wristR, d, 0.1);
        p = [g.position.x + h[0] * g.scale.x, h[1] * g.scale.y, g.position.z + h[2]];
      } else p = [0, -5, 0];
    } else if (!play) {
      const k = this.delivery.track;
      p = k.at(t);
      speed = Math.hypot(...k.vel(t));
    } else {
      p = ballAt(play, t);
      if (this.held && Math.abs(this.held.t - t) < 1e-6) {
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
      if (l > 0.1) {
        const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(w[0] / l, w[1] / l, w[2] / l), l * dt);
        this.turned.premultiply(q);
      }
    } else if (t < 0) this.turned.setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 2);
    b.quaternion.copy(this.turned);
    // A ball 25 m away is three pixels wide; let it be seen.
    if (camera) {
      const d = camera.position.distanceTo(b.position);
      const px = (BALL.r / (d * Math.tan((camera.fov * Math.PI) / 360))) * (this.q.pixels || 700) * 0.5;
      b.scale.setScalar(clamp((play && t > play.t + 0.1 ? 4.4 : 3.4) / px, 1, play && t > play.t + 0.1 ? 5 : 3.2));
    }
    const lost = !!play && t > play.t + 0.12 && !this.heldNow && camera && camera.position.distanceTo(b.position) > 22;
    this.halo.visible = lost;
    if (lost) {
      this.halo.position.copy(b.position);
      this.halo.scale.setScalar(BALL.r * b.scale.x * 9);
    }
    this.trail(t, play, camera, speed, p);
  }
  trail(t, play, camera, speed, p) {
    const on = speed > 9 && t > 0.02 && camera;
    this.tail.visible = !!on;
    if (!on) return;
    const pos = this.tail.geometry.attributes.position;
    const at = (s) => (play ? ballAt(play, Math.max(0, s)) : this.delivery.track.at(Math.max(0, s)));
    const c = camera.position;
    const len_ = 0.075;
    const w0 = BALL.r * this.ball.scale.x * 0.85;
    let prev = p;
    for (let i = 0; i < this.tailN; i++) {
      const s = t - (len_ * i) / (this.tailN - 1);
      // Never smear back across the moment it was struck.
      const q = play && t > play.t ? at(Math.max(s, play.t)) : at(s);
      const dir = i ? [prev[0] - q[0], prev[1] - q[1], prev[2] - q[2]] : [0, 0, 1];
      const see = [c.x - q[0], c.y - q[1], c.z - q[2]];
      const x = unit(cross(Math.hypot(...dir) < 1e-5 ? [0, 0, 1] : dir, see));
      const w = w0 * (1 - 0.75 * (i / this.tailN));
      if (i === 0) pos.setXYZ(0, ...q), pos.setXYZ(1, ...q);
      else {
        pos.setXYZ(i * 2, q[0] + x[0] * w, q[1] + x[1] * w, q[2] + x[2] * w);
        pos.setXYZ(i * 2 + 1, q[0] - x[0] * w, q[1] - x[1] * w, q[2] - x[2] * w);
      }
      prev = q;
    }
    pos.needsUpdate = true;
  }
  /** Patches of shade that hold feet to the ground. */
  ground() {
    const m = new THREE.Matrix4();
    let i = 0;
    for (const p of this.everyone) {
      const g = p.group.position;
      const c = p.joints ? p.joints.hipL : [0, 1, 0];
      const c2 = p.joints ? p.joints.hipR : [0, 1, 0];
      const yaw = p.group.rotation.y;
      const [hx, hz] = [((c[0] + c2[0]) / 2) * p.group.scale.x, (c[2] + c2[2]) / 2];
      const [cs, sn] = [Math.cos(yaw), Math.sin(yaw)];
      const s = p.group.visible && !this.hide.has(p) ? 1.15 : 0;
      m.makeScale(s, 1, s).setPosition(g.x + hx * cs + hz * sn, 0, g.z - hx * sn + hz * cs);
      this.blobs.setMatrixAt(i++, m);
    }
    this.blobs.count = i;
    this.blobs.instanceMatrix.needsUpdate = true;
  }
  /** The menu's picture: one batter, bat in hand, facing the camera. */
  portrait(time) {
    for (const p of this.everyone) p.group.visible = p === this.striker;
    this.ball.visible = this.tail.visible = this.halo.visible = false;
    const g = this.striker.group;
    g.position.set(0, 0, 3);
    g.rotation.y = 0;
    const b = Math.sin(time * 1.1);
    const w = Math.sin(time * 0.31);
    const m = this.side;
    this.striker.mirror(m < 0);
    const p = { ...STAND, hips: [0.012 * w, 0.962 + 0.002 * b, 0], hip: [0.03 * w, 0.02, 0.012 * w], back: [0.05 * w, 0.03 + 0.006 * b, -0.015 * w], look: [0.16 * Math.sin(time * 0.43), 0.03, 0], footL: [0.17, 0, 0.03], footR: [-0.17, 0, -0.01], toeL: [0.24, 0], toeR: [-0.24, 0], handL: [0.31, 0.86 + 0.003 * b, 0.1], handR: [-0.33, 0.8 + 0.003 * b, 0.12], gripR: [unit([-0.1, -1, 0.12]), unit([0.95, 0, 0.1])], palmL: [-1, 0, 0] };
    this.striker.set(p);
    layBat(this.bat, { o: p.handR, d: p.gripR[0], n: unit(cross(p.gripR[0], p.gripR[1])) }, m);
    this.ground();
  }
  /** Back to work after a portrait. */
  assemble() {
    for (const p of this.everyone) p.group.visible = true;
    this.ball.visible = true;
  }
  /** Keep someone out of a shot (the keeper, when he would block the view). */
  without(...list) {
    for (const p of this.hide) p.group.visible = true;
    this.hide = new Set(list);
    for (const p of this.hide) p.group.visible = false;
  }
  /** Who stands in the way of the light only where it can be seen. */
  shadows(focus, reach) {
    for (const p of this.everyone) p.mesh.castShadow = Math.hypot(p.group.position.x - focus[0], p.group.position.z - focus[2]) < reach * 1.5 + 3;
  }
  /** Where a man in the field is now, for the cameras. */
  place(man) {
    const p = man.bowler ? this.bowler : this.where.get(man);
    return p ? p.group.position : null;
  }
  dispose() {
    for (const p of [this.striker, this.partner, ...this.bowlers.values(), this.keeper, ...this.men, ...this.umpires]) p.dispose();
    for (const t of this.texts) t.dispose();
    this.halo.material.dispose();
    for (const o of [this.bat, this.bat2, this.ball, this.tail, this.blobs]) {
      o.geometry.dispose();
      o.material.map?.dispose();
      o.material.dispose();
    }
    this.group.removeFromParent();
  }
}
