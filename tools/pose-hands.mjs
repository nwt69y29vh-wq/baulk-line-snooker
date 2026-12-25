/**
 * pose-hands.mjs: finds the joint angles a snooker player's hands need, on the
 * rigged WebXR generic hand (MIT licence), and writes the rig and the angles
 * for the game. The game moves the joints itself.
 *
 *   node tools/pose-hands.mjs path/to/left.glb
 *
 * Bridge: flat on the cloth, thumb cocked against the first finger. It is
 * posed at several heights; where the cue rests in the V is measured from the
 * mesh. Grip: fingers closed until they just touch the cue.
 *
 * Cue frame for both: x along the cue to the tip, z up, y left, the origin on
 * the cue's axis. The bridge is a left hand, the grip a right hand.
 */
import { readFileSync, writeFileSync } from "node:fs";

/* ----------------------------------------------------- small matrix kit */
const mul = (a, b) => {
  const o = new Array(16).fill(0);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
  return o;
};
const fromTRS = ([x, y, z], [qx, qy, qz, qw]) => [
  1 - 2 * (qy * qy + qz * qz), 2 * (qx * qy + qz * qw), 2 * (qx * qz - qy * qw), 0,
  2 * (qx * qy - qz * qw), 1 - 2 * (qx * qx + qz * qz), 2 * (qy * qz + qx * qw), 0,
  2 * (qx * qz + qy * qw), 2 * (qy * qz - qx * qw), 1 - 2 * (qx * qx + qy * qy), 0,
  x, y, z, 1,
];
const inverse = (m) => {
  // Rigid transforms only.
  const o = [m[0], m[4], m[8], 0, m[1], m[5], m[9], 0, m[2], m[6], m[10], 0, 0, 0, 0, 1];
  for (let r = 0; r < 3; r++) o[12 + r] = -(o[r] * m[12] + o[4 + r] * m[13] + o[8 + r] * m[14]);
  return o;
};
const D = Math.PI / 180;
const rot = (axis, deg) => {
  const h = (deg * D) / 2;
  const q = [0, 0, 0, Math.cos(h)];
  q[axis] = Math.sin(h);
  return fromTRS([0, 0, 0], q);
};
const point = (m, [x, y, z]) => [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]];

/* ---------------------------------------------------------- read the file */
const file = readFileSync(process.argv[2]);
const jl = file.readUInt32LE(12);
const doc = JSON.parse(file.subarray(20, 20 + jl));
const bin = file.subarray(20 + jl + 8);
const read = (i) => {
  const a = doc.accessors[i];
  const v = doc.bufferViews[a.bufferView];
  const n = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }[a.type];
  const C = { 5121: Uint8Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array }[a.componentType];
  const size = n * C.BYTES_PER_ELEMENT;
  const at = (v.byteOffset ?? 0) + (a.byteOffset ?? 0);
  const step = v.byteStride ?? size;
  return Array.from({ length: a.count }, (_, k) => [...new C(new Uint8Array(bin.subarray(at + k * step, at + k * step + size)).buffer)]);
};
const prim = doc.meshes[0].primitives[0];
const skin = doc.skins[0];
const SCALE = 1.05;
const raw = {
  p: read(prim.attributes.POSITION),
  j: read(prim.attributes.JOINTS_0),
  w: read(prim.attributes.WEIGHTS_0),
};
const ibm = read(skin.inverseBindMatrices);
const joints = skin.joints.map((n, i) => ({ name: doc.nodes[n].name, rest: fromTRS(doc.nodes[n].translation, doc.nodes[n].rotation), ibm: ibm[i] }));
const J = Object.fromEntries(joints.map((j, i) => [j.name, i]));

// Weld the vertices that were split for texture seams.
const seen = new Map();
const remap = raw.p.map((p, i) => {
  const k = p.map((v) => Math.round(v * 1e5)).join();
  if (!seen.has(k)) seen.set(k, { id: seen.size, i });
  return seen.get(k).id;
});
const src = [...seen.values()].map((s) => s.i);
const idx = read(prim.indices).flat().map((i) => remap[i]);
const tris = [];
for (let i = 0; i < idx.length; i += 3) if (idx[i] !== idx[i + 1] && idx[i + 1] !== idx[i + 2] && idx[i] !== idx[i + 2]) tris.push(idx.slice(i, i + 3));

/* ----------------------------------------------------------------- posing */
const FINGERS = ["index", "middle", "ring", "pinky"];
const chain = (f) => (f === "thumb" ? ["metacarpal", "phalanx-proximal", "phalanx-distal", "tip"].map((s) => `thumb-${s}`) : ["metacarpal", "phalanx-proximal", "phalanx-intermediate", "phalanx-distal", "tip"].map((s) => `${f}-finger-${s}`));

/**
 * @param {object} bend  { index: [[flex, spread, twist] for each joint], ... }
 * @returns skinned points in the model's own frame, and the joint matrices
 */
function pose(bend) {
  const world = [];
  world[J.wrist] = joints[J.wrist].rest;
  for (const f of ["thumb", ...FINGERS]) {
    let parent = J.wrist;
    chain(f).forEach((name, k) => {
      const j = J[name];
      let m = mul(world[parent], mul(inverse(joints[parent].rest), joints[j].rest));
      const [flex = 0, spread = 0, twist = 0] = bend[f]?.[k] ?? [];
      // Joints look along -z with +y out of the back of the hand.
      m = mul(m, mul(rot(1, spread), mul(rot(0, -flex), rot(2, twist))));
      world[j] = m;
      parent = j;
    });
  }
  const skinM = joints.map((j, i) => mul(world[i], j.ibm));
  const pts = src.map((i) => {
    const o = [0, 0, 0];
    for (let k = 0; k < 4; k++) {
      const w = raw.w[i][k];
      if (!w) continue;
      const q = point(skinM[raw.j[i][k]], raw.p[i]);
      for (let a = 0; a < 3; a++) o[a] += w * q[a];
    }
    return o;
  });
  return { pts, world };
}

/** Where each vertex lies on its finger, for drawing nails and creases:
 *  across (-1..1), along (0 tip, 1 first joint, 2 second, 3 knuckle), and how
 *  far round toward the back of the finger (-1..1); plus how much it is finger. */
function chart() {
  const rest = pose({});
  const inv = joints.map((j) => inverse(j.rest));
  return src.map((i, v) => {
    const p = rest.pts[v];
    // The finger with most say over this vertex.
    const say = {};
    let palm = 0;
    for (let k = 0; k < 4; k++) {
      const n = joints[raw.j[i][k]].name;
      const f = n.split("-")[0];
      if (n === "wrist" || (n.endsWith("metacarpal") && f !== "thumb")) palm += raw.w[i][k];
      else say[f] = (say[f] ?? 0) + raw.w[i][k];
    }
    const f = Object.keys(say).sort((a, b) => say[b] - say[a])[0] ?? "middle";
    const c = chain(f);
    let best = null;
    for (let k = c.length - 1; k > 0; k--) {
      const a = joints[J[c[k]]].rest;
      const b = joints[J[c[k - 1]]].rest;
      const d = [b[12] - a[12], b[13] - a[13], b[14] - a[14]];
      const l2 = d[0] ** 2 + d[1] ** 2 + d[2] ** 2;
      let t = ((p[0] - a[12]) * d[0] + (p[1] - a[13]) * d[1] + (p[2] - a[14]) * d[2]) / l2;
      const lo = k === c.length - 1 ? -1.5 : 0;
      t = Math.max(lo, Math.min(1, t));
      const q = [a[12] + d[0] * t, a[13] + d[1] * t, a[14] + d[2] * t];
      const dist = Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
      if (!best || dist < best.dist) best = { dist, along: c.length - 1 - k + t, j: J[c[k - 1]] };
    }
    const l = point(inv[best.j], p); // x across, y toward the back
    const r = Math.max(0.0055, best.dist);
    return [l[0] / Math.max(r, 0.0075), best.along, l[1] / r, Math.max(0, 1 - palm)];
  });
}

/** Which joint leads each vertex. */
const lead = src.map((i) => {
  let k = 0;
  for (let q = 1; q < 4; q++) if (raw.w[i][q] > raw.w[i][k]) k = q;
  return raw.j[i][k];
});

/** Improve a list of numbers by trying small changes, ever smaller. */
function settle(start, step, cost, rounds = 1400, seed = 7) {
  let s = seed;
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647 - 0.5;
  let x = start.slice();
  let c = cost(x);
  for (let i = 0; i < rounds; i++) {
    const k = 0.04 + 0.96 * (1 - i / rounds) ** 2;
    const y = x.map((v, j) => (rnd() > 0 ? v + rnd() * 2 * step[j] * k : v));
    const d = cost(y);
    if (d < c) (x = y), (c = d);
  }
  return { x, cost: c };
}

/* ---------------------------------------------------------------- bridge */
/** Model frame to cue frame for a left hand lying palm down, then turned. */
const lay = (p, yaw, pitch, roll) => {
  let [x, y, z] = [-p[1] * SCALE, p[2] * SCALE, -p[0] * SCALE];
  const cr = Math.cos(roll * D), sr = Math.sin(roll * D);
  [y, z] = [y * cr - z * sr, y * sr + z * cr];
  const cp = Math.cos(pitch * D), sp = Math.sin(pitch * D);
  [x, z] = [x * cp + z * sp, -x * sp + z * cp];
  const cy = Math.cos(yaw * D), sy = Math.sin(yaw * D);
  return [x * cy - y * sy, x * sy + y * cy, z];
};
const CUE_R = 0.0068;

function bridge(o) {
  const { pts, world } = pose(o.bend);
  const heel = [];
  const tips = [];
  const all = pts.map((p, v) => {
    const q = -p[1];
    if (q < -0.02) heel.push(v);
    if (q > 0.045 && !String(joints[raw.j[src[v]][0]].name).startsWith("thumb")) tips.push(v);
    return p;
  });
  // Tip the hand until fingertips and the heel of the palm both touch down.
  let lo = -40;
  let hi = 60;
  const low = (list, pitch) => Math.min(...list.map((v) => lay(all[v], o.yaw, pitch, o.roll)[2]));
  for (let k = 0; k < 40; k++) {
    const m = (lo + hi) / 2;
    if (low(tips, m) - low(heel, m) > (o.heel ?? 0)) lo = m;
    else hi = m;
  }
  const pitch = (lo + hi) / 2;
  let out = all.map((p) => lay(p, o.yaw, pitch, o.roll));
  const floor = Math.min(...tips.map((v) => out[v][2]));
  out = out.map(([x, y, z]) => [x, y, z - floor]);
  // Rest a cue in the V: the lowest place it can lie between thumb and finger.
  const k = lay([0, 0, 0].map((_, a) => world[J["index-finger-phalanx-proximal"]][12 + a]), o.yaw, pitch, o.roll);
  let best = null;
  for (let y = k[1] - 0.045; y < k[1] + 0.012; y += 0.0004) {
    let top = -1;
    let at = 0;
    for (const p of out) {
      const d = Math.abs(p[1] - y);
      if (d > CUE_R || p[0] < k[0] - 0.05) continue;
      const h = p[2] + Math.sqrt(CUE_R ** 2 - d * d);
      if (h > top) (top = h), (at = p[0]);
    }
    if (top > 0 && (!best || top < best.z)) best = { y, z: top, x: at };
  }
  out = out.map(([x, y, z]) => [x - k[0], y - best.y, z - best.z]);
  const w = lay([0, 1, 2].map((a) => world[J.wrist][12 + a]), o.yaw, pitch, o.roll);
  // The rigid move that takes the model to the cue's frame.
  const root = [[1, 0, 0], [0, 1, 0], [0, 0, 1]].map((e) => lay(e, o.yaw, pitch, o.roll).map((v) => v / SCALE));
  return { pts: out, height: best.z, wrist: [w[0] - k[0], w[1] - best.y, w[2] - floor - best.z], pitch, root, at: [-k[0], -best.y, -floor - best.z] };
}

const finger = (mcp, pip, dip, spread = 0) => [[0, 0], [mcp, spread], [pip], [dip], []];
/** Low, normal and raised. `tip` and `mid` say where the thumb goes, from the
 *  first finger's knuckle; `heel` how far the palm stays off the cloth. */
const BRIDGES = [
  { yaw: -14, roll: 16, tip: [-0.002, -0.05, 0.0], mid: [-0.028, -0.041, -0.009], bend: { index: finger(0, 16, 10, -9), middle: finger(2, 20, 12, 0), ring: finger(6, 24, 14, 9), pinky: finger(8, 28, 16, 20) } },
  { yaw: -14, roll: 7, tip: [0.002, -0.042, 0.008], mid: [-0.022, -0.036, -0.002], bend: { index: finger(14, 26, 14, -9), middle: finger(14, 24, 14, 0), ring: finger(14, 26, 16, 9), pinky: finger(12, 30, 18, 20) } },
  { yaw: -14, roll: 6, heel: -0.05, tip: [0.004, -0.038, 0.012], mid: [-0.02, -0.034, 0.001], bend: { index: finger(48, 34, 16, -9), middle: finger(50, 32, 16, 0), ring: finger(50, 34, 18, 9), pinky: finger(46, 38, 20, 18) } },
];

/* ------------------------------------------------------------------ grip */
const DEG = 180 / Math.PI;
const GRIP_R = 0.0128;
// A right hand hanging down: fingers down, thumb side forward, palm in.
// `lean` raises the thumb side, so the cue runs aslant through the fingers.
const hang = (p, lean = 0) => {
  const [x, y, z] = [-p[2] * SCALE, p[0] * SCALE, p[1] * SCALE];
  const [c, s] = [Math.cos(lean / DEG), Math.sin(lean / DEG)];
  return [x * c - z * s, y, x * s + z * c];
};
const held = (() => {
  const bend = ([m, p, d, , , a, b, c, e, f, i0, i1, r0, r1, l0, l1]) => ({
    thumb: [[a, b, c], [e], [f]],
    index: finger(m + i0, p + i1, d, -2),
    middle: finger(m, p, d, 0),
    ring: finger(m + r0, p + r1, d, 0),
    pinky: finger(m + l0, p + l1, d, -2),
  });
  const parts = [...["index", "middle", "ring"].flatMap((f) => ["intermediate", "distal"].map((q) => J[`${f}-finger-phalanx-${q}`])), J["thumb-phalanx-distal"]];
  const measure = (x) => {
    const { pts, world } = pose(bend(x));
    const out = pts.map((p) => hang(p, x[16]));
    const m = hang([0, 1, 2].map((a) => world[J["middle-finger-phalanx-proximal"]][12 + a]), x[16]);
    const cy = m[1] + x[3] / 1000;
    const cz = m[2] + x[4] / 1000;
    return { out, m, cy, cz, world };
  };
  const cost = (x) => {
    const { out, cy, cz, world } = measure(x);
    const near = {};
    let deep = 0;
    out.forEach((p, v) => {
      const d = (Math.hypot(p[1] - cy, p[2] - cz) - GRIP_R) * 1000;
      if (d < 0) deep += d * d;
      if (near[lead[v]] === undefined || d < near[lead[v]]) near[lead[v]] = d;
    });
    // Every finger touches, nothing sinks in, and no joint is forced.
    let c = deep * 0.6;
    // Fingertips finish underneath, not over the top.
    for (const f of FINGERS) c += Math.max(0, (hang([0, 1, 2].map((a) => world[J[`${f}-finger-tip`]][12 + a]), x[16])[2] - cz) * 1000 + 4) ** 2 * 0.3;
    for (const j of parts) c += Math.max(0, near[j]) ** 2 * 0.8;
    // The little finger may hang a touch looser than the rest.
    c += Math.max(0, near[J["pinky-finger-phalanx-distal"]] - 6) ** 2 * 0.3;
    // The thumb lies down the near side.
    c += Math.max(0, (hang([0, 1, 2].map((a) => world[J["thumb-tip"]][12 + a]), x[16])[2] - cz) * 1000 - 6) ** 2 * 0.3;
    const past = (v, a, b) => (v < a ? a - v : v > b ? v - b : 0) ** 2;
    c += (past(x[0], 0, 60) + past(x[1], 35, 80) + past(x[2], 15, 45)) * 0.4;
    for (let k = 10; k < 16; k++) c += past(x[k], -16, 16) * 0.4 + x[k] ** 2 * 0.004;
    c += past(x[16], 8, 26) * 0.5 + past(x[3], 18, 27) * 3 + past(x[4], -24, -12) * 3;
    c += (x[5] ** 2 + x[6] ** 2 + x[7] ** 2 + x[8] ** 2 + x[9] ** 2) * 0.002 + past(x[8], -5, 45) * 0.3 + past(x[9], -5, 50) * 0.3;
    return c;
  };
  const tries = [7, 101, 2027, 40961, 77777].map((seed) => settle([14, 72, 35, 23, -17, 10, 0, 0, 14, 14, 0, 0, 0, 0, -8, 12, 17], [14, 14, 12, 8, 8, 14, 14, 12, 14, 14, 10, 10, 8, 8, 10, 10, 8], cost, 6000, seed));
  const best = tries.reduce((a, b) => (b.cost < a.cost ? b : a));
  const { out, m, cy, cz, world } = measure(best.x);
  const w = hang([0, 1, 2].map((a) => world[J.wrist][12 + a]), best.x[16]);
  // Turn it round the cue until the wrist hangs almost straight above.
  const now = Math.atan2(w[1] - cy, w[2] - cz);
  const t = now - -0.1;
  const place = ([x, y, z]) => {
    const [a, b] = [y - cy, z - cz];
    return [x - m[0], a * Math.cos(t) - b * Math.sin(t), a * Math.sin(t) + b * Math.cos(t)];
  };
  // As a rotation of the mirrored model: a left hand turned into a right one.
  const o = place(hang([0, 0, 0], best.x[16]));
  const root = [[-1, 0, 0], [0, 1, 0], [0, 0, 1]].map((e) => place(hang(e, best.x[16])).map((v, a) => (v - o[a]) / SCALE));
  return { pts: out.map(place), wrist: place(w), cost: best.cost, x: best.x, bend: bend(best.x), root, at: o };
})();

/* ----------------------------------------------------------------- write */
/** Cock the thumb: tip up and forward beside the first finger's knuckle, so
 *  that the cue has a groove to run in. */
function cock(o) {
  const bend = (x) => ({ ...o.bend, thumb: [[x[0], x[1], x[2]], [x[3]], [x[4]]] });
  const flat = bridge({ ...o, bend: bend([0, 0, 0, 0, 0]) });
  const knuckle = J["index-finger-phalanx-proximal"];
  const cost = (x) => {
    const { world } = pose(bend(x));
    const at = (j) => lay([0, 1, 2].map((a) => world[j][12 + a]), o.yaw, flat.pitch, o.roll);
    const k = at(knuckle);
    const miss = (j, want) => at(j).reduce((s, v, a) => s + ((v - k[a] - want[a]) * 1000) ** 2, 0);
    return miss(J["thumb-tip"], o.tip) + 0.7 * miss(J["thumb-phalanx-distal"], o.mid) + x.reduce((s, v) => s + v * v, 0) * 0.012;
  };
  const { x } = settle([-20, 10, 0, -10, -20], [30, 30, 25, 20, 20], cost);
  return { ...o, bend: bend(x), thumb: x };
}
const ends = BRIDGES.map((o) => {
  const c = cock(o);
  console.log("thumb", c.thumb.map((v) => v.toFixed(0)).join());
  return c;
});
/** Part way from one pose to the next, joint by joint. */
const between = (a, b, k) => {
  const m = (x, y) => (Array.isArray(x) ? x.map((v, i) => m(v, y[i])) : (x ?? 0) * (1 - k) + (y ?? 0) * k);
  return { yaw: m(a.yaw, b.yaw), roll: m(a.roll, b.roll), heel: m(a.heel, b.heel), bend: Object.fromEntries(Object.keys(a.bend).map((f) => [f, m(a.bend[f], b.bend[f])])) };
};
// Enough steps that the cue stays in the groove at every height between them.
const list = [0, 0.5, 1, 1.25, 1.5, 1.75, 2].map((t) => {
  const i = Math.min(1, Math.floor(t));
  const o = between(ends[i], ends[i + 1], t - i);
  return { ...bridge(o), bend: o.bend };
});
console.log("vertices", src.length, "triangles", tris.length);
list.forEach((q) => console.log(`bridge: cue axis ${(q.height * 1000).toFixed(1)} mm up, pitch ${q.pitch.toFixed(1)}, wrist ${q.wrist.map((v) => v.toFixed(3))}`));
console.log(`grip: misfit ${held.cost.toFixed(1)}, angles ${held.x.map((v) => v.toFixed(0))}, wrist ${held.wrist.map((v) => v.toFixed(3))}`);
/** Quaternion of a rotation given as its three columns. */
const quat = ([x, y, z]) => {
  const t = x[0] + y[1] + z[2];
  let q;
  if (t > 0) {
    const k = Math.sqrt(t + 1) * 2;
    q = [(y[2] - z[1]) / k, (z[0] - x[2]) / k, (x[1] - y[0]) / k, k / 4];
  } else if (x[0] > y[1] && x[0] > z[2]) {
    const k = Math.sqrt(1 + x[0] - y[1] - z[2]) * 2;
    q = [k / 4, (y[0] + x[1]) / k, (z[0] + x[2]) / k, (y[2] - z[1]) / k];
  } else if (y[1] > z[2]) {
    const k = Math.sqrt(1 + y[1] - x[0] - z[2]) * 2;
    q = [(y[0] + x[1]) / k, k / 4, (z[1] + y[2]) / k, (z[0] - x[2]) / k];
  } else {
    const k = Math.sqrt(1 + z[2] - x[0] - y[1]) * 2;
    q = [(z[0] + x[2]) / k, (z[1] + y[2]) / k, k / 4, (x[1] - y[0]) / k];
  }
  return q;
};
const cols = (m) => [m.slice(0, 3), m.slice(4, 7), m.slice(8, 11)];
const b64 = (Type, rows, k = 1) => Buffer.from(Type.from(rows.flat().map((v) => Math.round(v * k))).buffer).toString("base64");
const round = (l, n = 5) => l.map((v) => +v.toFixed(n));

// Joints in an order where parents come first.
const order = ["wrist", ...["thumb", ...FINGERS].flatMap(chain)];
const place = Object.fromEntries(order.map((n, i) => [n, i]));
const bones = order.map((name) => {
  const c = ["thumb", ...FINGERS].map(chain).find((l) => l.includes(name));
  const k = c?.indexOf(name) ?? -1;
  const parent = name === "wrist" ? null : k === 0 ? "wrist" : c[k - 1];
  const rest = joints[J[name]].rest;
  const rel = parent ? mul(inverse(joints[J[parent]].rest), rest) : rest;
  const inv = joints[J[name]].ibm;
  return {
    up: parent ? place[parent] : -1,
    q: round(quat(cols(rel))),
    p: round([12, 13, 14].map((i) => rel[i] * SCALE)),
    iq: round(quat(cols(inv))),
    ip: round([12, 13, 14].map((i) => inv[i] * SCALE)),
  };
});
/** Angles of one pose: thumb [flex, spread, twist, flex, flex], then for each
 *  finger [flex, spread, middle joint, end joint]. */
const angles = (b) => [
  round([...b.thumb[0], b.thumb[1][0], b.thumb[2][0]], 1),
  ...FINGERS.map((f) => round([b[f][1][0], b[f][1][1] ?? 0, b[f][2][0], b[f][3][0]], 1)),
];
const UNIT = 100000; // 0.01 mm
const out = `/** The hand's joints, mesh and angles, written by tools/pose-hands.mjs. Hand
 *  model: WebXR generic hand, copyright 2019 Amazon, MIT licence (see
 *  js/render/hands.LICENSE.txt). */
export default ${JSON.stringify(
  {
    unit: 1 / UNIT,
    index: b64(Uint16Array, tris),
    chart: b64(Int16Array, chart().map((r) => r.map((v) => Math.max(-4, Math.min(4, v)))), 8000),
    p: b64(Int16Array, src.map((i) => raw.p[i]), UNIT * SCALE),
    joints: b64(Uint8Array, src.map((i) => raw.j[i].map((j) => place[joints[j].name]))),
    weights: b64(Uint8Array, src.map((i) => raw.w[i]), 255),
    bones,
    bridge: list.map((q) => ({ height: round([q.height])[0], q: round(quat(q.root)), at: round(q.at), bend: angles(q.bend) })),
    grip: { q: round(quat(held.root)), at: round(held.at), bend: angles(held.bend) },
  },
  null,
  1
).replace(/\n\s+(?=[-\d\]])/g, " ")};
`;
writeFileSync(new URL("../js/render/hands-data.js", import.meta.url), out);
console.log("written", out.length, "bytes");
