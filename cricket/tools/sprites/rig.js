/**
 * rig.js: turns a pose, given as a handful of plain numbers, into the position
 * and rotation of 19 bones. Legs and arms are solved from where the feet and
 * hands are, so feet stay planted and hands stay on the bat.
 *
 * Body frame: x to the person's left, y up, z the way the group faces, origin
 * on the ground. A pose is an object of numbers and small arrays:
 *
 *   hips   [x, y, z]            the hip joint's height is about 0.98 standing
 *   hip    [yaw, bow, lean]     how the pelvis faces, radians
 *   back   [yaw, bow, lean]     how the chest faces
 *   look   [yaw, bow, lean]     how the head faces
 *   footL, footR  [x, y, z]     ankle's place on the ground (y = lift)
 *   toeL, toeR    [yaw, heel]   where the toes point; heel up (+) or down (-)
 *   handL, handR  [x, y, z]     wrists, or grips when gripL / gripR are given
 *   poleL, poleR  [x, y, z]     which way the elbows stick out
 *   kneeL, kneeR  yaw           which way the knees point (default: the toes)
 *   gripL, gripR  [axis, palm]  a held handle: along it, and out of the palm
 */
import { add, basis, between, clamp, columns, cross, dot, facing, flatten, len, lerp3, mix, sub, timesT, turn, unit } from "../../js/core/vec.js";
import data from "./skeleton.js";

const at = data.at;
export const BONES = data.bones;
const N = Object.fromEntries(BONES.map((b, i) => [b, i]));
const gap = (a, b) => len(sub(at[a], at[b]));
export const SIZE = { upper: gap("foreL", "armL"), fore: gap("handL", "foreL"), thigh: gap("shinL", "thighL"), shin: gap("footL", "shinL"), hip: at.hips[1], ankle: at.footL[1] };
export const REACH = SIZE.upper + SIZE.fore;

/** Rest bases: the bone's own direction first, then the plane it bends in. */
const REST = {};
for (const s of "LR") {
  const hinge = cross(sub(at["fore" + s], at["arm" + s]), sub(at["hand" + s], at["fore" + s]));
  REST["arm" + s] = basis(sub(at["fore" + s], at["arm" + s]), hinge);
  REST["fore" + s] = basis(sub(at["hand" + s], at["fore" + s]), hinge);
  REST["collar" + s] = basis(sub(at["arm" + s], at["collar" + s]), [0, 1, 0]);
  REST["thigh" + s] = basis(sub(at["shin" + s], at["thigh" + s]), [0, 0, 1]);
  REST["shin" + s] = basis(sub(at["foot" + s], at["shin" + s]), [0, 0, 1]);
  REST["foot" + s] = basis(sub(at["toe" + s], at["foot" + s]), [0, 1, 0]);
  REST["grip" + s] = basis(sub(at["gripaxis" + s], at["grip" + s]), sub(at["grippalm" + s], at["grip" + s]));
  REST["held" + s] = sub(at["grip" + s], at["hand" + s]);
}
REST.neck = basis(sub(at.head, at.neck), [0, 0, 1]);

/** Middle joint of a two-part limb. */
function bend(a, b, l1, l2, pole) {
  const d = sub(b, a);
  const l = clamp(len(d), Math.abs(l1 - l2) + 0.01, (l1 + l2) * 0.9995);
  const u = unit(d);
  const x = (l1 * l1 - l2 * l2 + l * l) / (2 * l);
  const h = Math.sqrt(Math.max(0, l1 * l1 - x * x));
  let p = flatten(pole, u);
  p = len(p) < 1e-3 ? flatten([0.1, 0.2, 1], u) : p;
  return add(add(a, u, x), unit(p), h);
}

export const newBones = () => BONES.map(() => ({ p: [0, 0, 0], m: [1, 0, 0, 0, 1, 0, 0, 0, 1] }));

/** Wrist that puts a held handle at `grip`. */
export function wristFor(side, grip, axis, palm) {
  const R = timesT(basis(axis, palm), REST["grip" + side]);
  return { R, wrist: sub(grip, turn(R, REST["held" + side])) };
}

/**
 * Solve a pose. Fills `out` and returns joints that others want to know.
 */
export function solve(pose, out) {
  const Rh = facing(...pose.hip);
  const Rc = facing(...pose.back);
  const Rk = facing(...(pose.look || pose.back));
  const Rw = between(Rh, Rc, 0.5);
  const put = (name, p, m) => {
    const b = out[N[name]];
    b.p = p;
    b.m = m;
  };
  const seen = {};
  const hips = pose.hips;
  const waist = add(hips, turn(Rh, sub(at.waist, at.hips)));
  const chest = add(waist, turn(Rw, sub(at.chest, at.waist)));
  const on = (p) => add(chest, turn(Rc, sub(p, at.chest)));
  put("hips", hips, Rh);
  put("waist", waist, Rw);
  put("chest", chest, Rc);
  const neck = on(at.neck);
  const Rn = between(Rc, Rk, 0.5);
  const head = add(neck, turn(Rn, sub(at.head, at.neck)));
  put("neck", neck, Rn);
  put("head", head, Rk);
  seen.head = head;
  seen.eyes = add(head, turn(Rk, sub([0, data.eye[1], data.eye[2]], at.head)));
  seen.chest = chest;
  const upc = turn(Rc, [0, 1, 0]);

  for (const s of "LR") {
    const sg = s === "L" ? 1 : -1;
    /* the arm */
    let wrist = pose["hand" + s];
    let Rg = null;
    if (pose["grip" + s]) ({ R: Rg, wrist } = wristFor(s, wrist, ...pose["grip" + s]));
    const collar = on(at["collar" + s]);
    let shoulder = on(at["arm" + s]);
    const v = sub(wrist, shoulder);
    // The shoulder blade gives, up and toward whatever the hand reaches for.
    const short = len(v) - REACH * 0.97;
    shoulder = add(shoulder, unit(v), clamp(short, 0, 0.09));
    const raise = clamp(dot(unit(v), upc) + 0.3, 0, 1);
    shoulder = add(shoulder, upc, 0.05 * raise * raise);
    const cl = gap("arm" + s, "collar" + s);
    shoulder = add(collar, unit(sub(shoulder, collar)), clamp(len(sub(shoulder, collar)), cl * 0.92, cl * 1.14));
    const pole = pose["pole" + s] || add(turn(Rc, [sg * 0.5, -0.8, -0.55]), [0, 0, 0]);
    const elbow = bend(shoulder, wrist, SIZE.upper, SIZE.fore, pole);
    const [up, low] = [sub(elbow, shoulder), sub(wrist, elbow)];
    let hinge = cross(up, low);
    const flat = len(hinge) / (len(up) * len(low) || 1);
    const soft = unit(cross(pole, sub(wrist, shoulder)));
    hinge = lerp3(soft, unit(hinge), clamp((flat - 0.05) / 0.2));
    put("collar" + s, collar, timesT(basis(sub(shoulder, collar), upc), REST["collar" + s]));
    put("arm" + s, shoulder, timesT(basis(up, hinge), REST["arm" + s]));
    const Rf = timesT(basis(low, hinge), REST["fore" + s]);
    if (Rg) {
      // Half of the hand's twist is taken along the forearm.
      const ax = unit(low);
      const a = flatten(turn(Rf, [0, 1, 0]), ax);
      const b = flatten(turn(Rg, [0, 1, 0]), ax);
      const ang = Math.atan2(dot(cross(unit(a), unit(b)), ax), dot(unit(a), unit(b)));
      const t = clamp(ang, -1.9, 1.9) * 0.55 * clamp(len(a) * len(b) * 4);
      const [c, sn] = [Math.cos(t), Math.sin(t)];
      const h1 = unit(flatten(hinge, ax));
      const h2 = cross(ax, h1);
      put("fore" + s, elbow, timesT(columns(ax, add([h1[0] * c, h1[1] * c, h1[2] * c], h2, sn), cross(ax, add([h1[0] * c, h1[1] * c, h1[2] * c], h2, sn))), REST["fore" + s]));
      put("hand" + s, add(elbow, unit(low), SIZE.fore), Rg);
      if (len(low) > SIZE.fore + 0.002) out[N["hand" + s]].p = add(elbow, unit(low), SIZE.fore);
    } else {
      put("fore" + s, elbow, Rf);
      put("hand" + s, add(elbow, unit(low), SIZE.fore), pose["palm" + s] ? timesT(basis(low, pose["palm" + s]), basis(sub(at["hand" + s], at["fore" + s]), sub(at["grippalm" + s], at["grip" + s]))) : Rf);
    }
    seen["shoulder" + s] = shoulder;
    seen["elbow" + s] = elbow;
    seen["wrist" + s] = wrist;
    seen["short" + s] = len(sub(wrist, shoulder)) - REACH;

    /* the leg */
    const hip = add(hips, turn(Rh, sub(at["thigh" + s], at.hips)));
    const [yaw, pitch0 = 0] = pose["toe" + s];
    let pitch = pitch0;
    const ahead = [Math.sin(yaw), 0, Math.cos(yaw)];
    const place = pose["foot" + s];
    const free = pose["ankle" + s]; // recorded movement says where the ankle is
    // The foot rolls on its ball (heel up) or on its heel (toes up).
    const ankleAt = (q) => {
      const b = q > 0 ? 0.135 : -0.05;
      const h = SIZE.ankle;
      const [cp, sp] = [Math.cos(q), Math.sin(q)];
      return add(add([place[0], place[1], place[2]], ahead, b - b * cp + h * sp), [0, 1, 0], b * sp + h * cp);
    };
    let ankle = free ? free.slice() : ankleAt(pitch);
    const reach = (SIZE.thigh + SIZE.shin) * 0.997;
    // Too far for a flat foot: come up on the toes.
    for (let i = 0; !free && i < 6 && len(sub(ankle, hip)) > reach && pitch < 1.0 && place[1] < 0.02; i++) ankle = ankleAt((pitch = Math.max(pitch, 0) + 0.16));
    if (len(sub(ankle, hip)) > reach) ankle = add(hip, unit(sub(ankle, hip)), reach);
    const ky = pose["knee" + s] ?? yaw;
    const toward = [Math.sin(ky), 0, Math.cos(ky)];
    const knee = bend(hip, ankle, SIZE.thigh, SIZE.shin, pose["kneepole" + s] || add(toward, [0, 1, 0], 0.15));
    put("thigh" + s, hip, timesT(basis(sub(knee, hip), toward), REST["thigh" + s]));
    // Shin: its front follows the knee, turning toward the toes lower down.
    put("shin" + s, knee, timesT(basis(sub(ankle, knee), unit(lerp3(toward, ahead, 0.35))), REST["shin" + s]));
    const rest = sub(at["toe" + s], at["foot" + s]);
    const l = Math.hypot(rest[0], rest[2]);
    const [cp, sp] = [Math.cos(pitch), Math.sin(pitch)];
    const dir = add([ahead[0] * (l * cp + rest[1] * sp), 0, ahead[2] * (l * cp + rest[1] * sp)], [0, 1, 0], rest[1] * cp - l * sp);
    put("foot" + s, ankle, timesT(basis(dir, [0, 1, 0]), REST["foot" + s]));
    seen["hip" + s] = hip;
    seen["knee" + s] = knee;
    seen["ankle" + s] = ankle;
  }
  return seen;
}

/** Blend two poses, number by number. Grips are blended as directions. */
export function blendPose(a, b, k) {
  if (k <= 0) return a;
  if (k >= 1) return b;
  const o = {};
  for (const key in a) {
    const [p, q] = [a[key], b[key]];
    if (q === undefined) o[key] = p;
    else if (typeof p === "number") o[key] = mix(p, q, k);
    else if (Array.isArray(p[0])) o[key] = p.map((v, i) => unit(lerp3(v, q[i], k)));
    else o[key] = p.map((v, i) => mix(v, q[i] ?? v, k));
  }
  for (const key in b) if (!(key in o) && k > 0.5) o[key] = b[key];
  return o;
}

/** Standing at ease; everything else starts from a copy of this. */
export const STAND = {
  hips: [0, 0.965, 0],
  hip: [0, 0.02, 0],
  back: [0, 0.03, 0],
  look: [0, 0.03, 0],
  footL: [0.14, 0, 0.02],
  footR: [-0.14, 0, -0.02],
  toeL: [0.22, 0],
  toeR: [-0.22, 0],
  handL: [0.3, 0.9, 0.1],
  handR: [-0.3, 0.9, 0.1],
  poleL: [0.35, -0.2, -0.9],
  poleR: [-0.35, -0.2, -0.9],
};
export const pose = (over) => ({ ...STAND, ...over });
