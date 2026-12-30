/**
 * table8.js: a nine-foot pool table. Blue worsted cloth, cushions cut straight
 * at the pockets, dark walnut rails with mother-of-pearl sights, and corners of
 * brushed metal. Like the snooker table it is built from the numbers that the
 * physics uses, so what you see is what the balls hit.
 */
import * as THREE from "../../vendor/three.min.js";
import { TABLE, POCKET, SPOTS } from "../config.js";
import { POCKETS } from "../physics/geometry.js";
import { fibreTexture, napTexture, woodTexture, hideTexture } from "./textures.js";
import { surface } from "./lighting.js";
import { SHEET } from "./marks.js";
import { CLOTH_PARS, bedGeometry, extrude, join, soften } from "./table.js";
import { LEGS } from "./lie.js";

const { HL, HW, cushionDepth: CD, railWidth: RW, height: H } = TABLE;
const f = (n) => n.toFixed(5);
const [inX, inY] = [HL + CD, HW + CD];
const [outX, outY] = [inX + RW, inY + RW];
const ROUND = 0.062; // corners of the table, seen from above
/** Tops of the timber and of the metal. */
export const WOOD_TOP = 0.0412;
export const METAL_TOP = 0.0432;
/** How far the metal reaches along the rails from a pocket. */
export const CAP = { corner: 0.05, middle: 0.082 };

/* ------------------------------------------------------------ materials */

/**
 * Worsted: fine, flat and tight, with no nap to lean one way. Even from close
 * to there is only a hint of the weave; at a low angle it keeps its colour and
 * takes a soft bloom from the lamps.
 */
const WORSTED = `
vec3 worsted(vec3 base, vec3 P, vec3 N, vec3 V, vec3 L, vec2 q, float SH, float ao) {
  float dist = length(cameraPosition - P);
  float near = 1. - smoothstep(.2, .9, dist);
  float mid = 1. - smoothstep(.7, 3.2, dist);
  // Threads crossing: two fine waves that fade before they can shimmer.
  vec2 w = sin(q * 5200.) * near * near;
  float weave = w.x * w.y * .035;
  vec3 fluff = texture2D(uFibre, q * vec2(6.1, 6.1) + .21).rgb;
  float cloud = texture2D(uNap, q * .8).r - .5;
  vec3 c = base * (1. + weave + (fluff.b - .44) * .17 * mid + cloud * .045);
  vec3 n = normalize(N + vec3((fluff.xy * 2. - 1.) * .12 * mid, 0.));
  float nv = max(dot(n, V), 0.);
  vec3 light = direct(n, L) * SH * LAMP + indirect(N, L, .4);
  vec3 col = c * light * ao;
  float rim = pow(1. - nv, 3.);
  col += (base * .9 + vec3(.01, .014, .02)) * rim * .55 * (L.z * SH * .75 + .05) * ao;
  vec3 r = reflect(-V, normalize(N));
  col += (base * .7 + vec3(.008, .011, .016)) * glint(P, r, .55) * (.14 + .8 * pow(1. - nv, 2.)) * .34 * SH * ao;
  return col;
}`;

/* This file is read for snooker too, which has neither. */
const FOOT = SPOTS.foot?.x ?? 0;
const HEAD = SPOTS.head?.x ?? 0;
const BED = `
  vec2 p = P.xy;
  float hole = mouth(p).x;
  float e = min(${f(HL)} - abs(p.x), ${f(HW)} - abs(p.y));
  float ao = mix(.3, 1., smoothstep(-.016, .022, e)) * mix(.84, 1., smoothstep(.0, .12, e));
  ao = mix(1., ao, smoothstep(.012, .055, hole));
  ao *= mix(.5, 1., smoothstep(-.001, .022, hole));
  vec3 base = TINT;
  // The head string is not drawn on a pool table; the foot spot is.
  float spot = length(p - vec2(${f(FOOT)}, 0.));
  float head = length(p - vec2(${f(HEAD)}, 0.));
  // Where racks are broken the cloth has been burnished.
  float wear = .5 * (1. - smoothstep(.0, .2, length((p - vec2(${f(FOOT + 0.1)}, 0.)) * vec2(1., .9))));
  wear = max(wear, .3 * (1. - smoothstep(.04, .3, head)));
  base = mix(base, base * 1.12 + .004, wear * .6);
  vec3 mk = texture2D(uMarks, p / vec2(${f(2 * SHEET.x)}, ${f(2 * SHEET.y)}) + .5).rgb * uMarked;
  float tips = texture2D(uFibre, p * 9.).b;
  base *= 1. - .1 * mk.g;
  base = mix(base, base * .7 + vec3(.06, .08, .1), mk.b * .35);
  base = mix(base, vec3(.42, .55, .68), clamp(mk.r * (.5 + 1.1 * tips), 0., 1.) * .8);
  // A paper disc on the foot spot.
  base = mix(base, vec3(.02, .022, .028), (1. - smoothstep(.0112, .0122, spot)) * .75);
  col = worsted(base, P, N, V, L, p, SH, ao);`;

const RAIL_CLOTH = `
  float ao = mix(.32, 1., smoothstep(.0, .034, P.z));
  float d = max(abs(P.x) - ${f(HL)}, abs(P.y) - ${f(HW)});
  ao *= mix(.5, 1., smoothstep(.0, .0032, ${f(CD)} - d));
  ao *= mix(.5, 1., smoothstep(-.012, .012, mouth(P.xy).x));
  // Over the nose the cloth is stretched, and takes the light along its edge.
  float nose = 1. - smoothstep(.0, .009, abs(d - .0035));
  ao *= 1. + .2 * nose * step(.03, P.z);
  col = worsted(TINT, P, N, V, L, UV, SH, ao);`;

/** Walnut, stained dark, under a satin lacquer. */
const WOOD = `
  vec3 g = texture2D(uWood, UV).rgb;
  vec3 base = mix(vec3(.0135, .0078, .0052), vec3(.052, .0265, .0145), smoothstep(.08, .6, g.r));
  base = mix(base, vec3(.105, .056, .03), smoothstep(.55, .97, g.r) * .55);
  float tilt = dot(V, vec3(.8, .6, 0.));
  base *= .82 + .4 * smoothstep(.25, .75, .5 + (g.g - .5) * 2. * cos(tilt * 3. + g.g * 4.));
  base *= 1. - g.b * .45;
  float d = max(abs(P.x) - ${f(inX)}, abs(P.y) - ${f(inY)});
  float top = step(.7, N.z);
  float ao = mix(1., mix(.4, 1., smoothstep(.0, .005, d)), top) * mix(mix(.35, 1., smoothstep(-.03, -.12, P.z)), 1., max(top, step(-.02, P.z)));
  vec3 n = normalize(N + (g.r - .5) * .012);
  float F = schlick(dot(n, V), .045);
  vec3 r = reflect(-V, n);
  col = base * (direct(N, L) * SH * LAMP + indirect(N, L, .25) + vec3(.11, .112, .12) * (1. - abs(N.z))) * ao * (1. - F);
  col += F * ao * (glint(P, r, .16) * 3. * mix(.35, 1., SH) * LAMP + vec3(.014, .016, .022) * (1. + r.z) + vec3(.03, .034, .045) * smoothstep(-.35, .1, r.z) * (1. - smoothstep(.1, .5, r.z)));`;

/** Brushed metal, dark, the marks of the brush running along the rail. */
const METAL = `
  float a = texture2D(uNap, vec2(P.x * 1.1 + P.y * 40., P.z * 60. + P.y)).r - .5;
  float b = texture2D(uNap, vec2(P.x * 40., P.y * 1.1)).g - .5;
  float grain = mix(a, b, step(abs(P.y) - ${f(HW)}, abs(P.x) - ${f(HL)}));
  // Down the sides the brush went round the table.
  if (abs(N.z) < .6) grain = (texture2D(uNap, vec2(P.z * 34., .37)).r - .5) * .7;
  vec3 n = normalize(N + vec3(grain, grain, 0.) * .06);
  vec3 r = reflect(-V, n);
  float F = schlick(dot(n, V), .56);
  vec3 tint = vec3(.52, .54, .58) * (.92 + grain * .4);
  float m = mouth(P.xy).x;
  float ao = mix(.45, 1., smoothstep(-.001, .01, m)) * mix(.35, 1., smoothstep(-.05, .02, P.z));
  // The room, as a blurred gradient: dark floor, a pale band of boards, lamps.
  float band = smoothstep(-.25, .12, r.z) * (1. - smoothstep(.12, .55, r.z));
  vec3 room = vec3(.02, .024, .034) + vec3(.05, .07, .12) * band + vec3(.03, .034, .04) * smoothstep(.3, 1., r.z);
  col = tint * F * ao * (room * 1.6 + glint(P, r, .24) * 2.1 * mix(.35, 1., SH) * LAMP);
  col += tint * .06 * (direct(n, L) * SH * LAMP + indirect(N, L, .3)) * ao;`;

/** Mother of pearl, let into the timber: it changes as you walk past. */
const PEARL = `
  float s = texture2D(uNap, P.xy * 9.).r;
  float t = dot(V, vec3(.6, .5, .62)) * 5. + s * 5.;
  vec3 sheen = .5 + .5 * cos(t + vec3(0., 2.1, 4.2));
  vec3 base = vec3(.62, .62, .58) * (.72 + .4 * s) + (sheen - .5) * .14;
  float F = schlick(dot(N, V), .06);
  col = base * (direct(N, L) * SH * LAMP * .82 + indirect(N, L, .4)) + F * glint(P, reflect(-V, N), .1) * 3. * LAMP;`;

const RUBBER = "col = vec3(.011, .011, .013) * (direct(N, L) * SH * LAMP + .3 * L.z + .04) * smoothstep(-.11, .03, P.z) + schlick(max(dot(N, V), 0.), .04) * vec3(.01, .011, .014) * smoothstep(-.05, .02, P.z);";

/* ------------------------------------------------------------- geometry */

/** Cross-section of the rubber: [behind the nose, height]. */
const NOSE = [
  [0.0215, 0],
  [0.016, 0.0115],
  [0.0085, 0.0235],
  [0.0022, 0.0325],
  [0.0, 0.0363],
  [0.0014, 0.0386],
  [0.0052, 0.0399],
  [0.013, 0.0405],
  [0.03, 0.0409],
  [CD + 0.001, 0.0412],
];

/**
 * One cushion: the section swept along the nose and cut off at an angle at each
 * end, where the two facings show it.
 * @param {number[]} a, b  the points, @param {number[]} n  toward the table
 * @param {number} ca, cb  how far each facing turns away
 */
function cushion(a, b, n, ca, cb) {
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const t = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
  const pos = [];
  const uv = [];
  const idx = [];
  /** A place `s` along the nose, `d` behind it, `z` up. */
  const at = (s, d, z) => [a[0] + t[0] * s - n[0] * d, a[1] + t[1] * s - n[1] * d, z];
  const STEPS = 14;
  for (let i = 0; i <= STEPS; i++) {
    let v = 0;
    NOSE.forEach(([d, z], k) => {
      if (k) v += Math.hypot(d - NOSE[k - 1][0], z - NOSE[k - 1][1]);
      const [s0, s1] = [-d / Math.tan(ca), len + d / Math.tan(cb)];
      const s = s0 + ((s1 - s0) * i) / STEPS;
      pos.push(...at(s, d, z));
      uv.push(s, v);
    });
  }
  const m = NOSE.length;
  // Seen from the table: wind the faces toward it.
  const flip = t[0] * n[1] - t[1] * n[0] < 0;
  for (let i = 0; i < STEPS; i++)
    for (let k = 0; k < m - 1; k++) {
      const p = i * m + k;
      const [x, y] = flip ? [p + m, p + 1] : [p + 1, p + m];
      idx.push(p, y, x, x, y, p + m + 1);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  /* the facings */
  const faces = [g.toNonIndexed()];
  for (const end of [0, 1]) {
    const c = end ? cb : ca;
    const q = (d, z) => at(end ? len + d / Math.tan(c) : -d / Math.tan(c), d, z);
    const list = [...NOSE, [CD + 0.001, 0]];
    const p2 = [];
    const u2 = [];
    for (let k = 1; k < list.length - 1; k++) {
      const tri = [list[0], list[k], list[k + 1]];
      if (!!end === flip) tri.reverse();
      for (const [d, z] of tri) {
        p2.push(...q(d, z));
        u2.push(d * 1.3, z);
      }
    }
    const w = new THREE.BufferGeometry();
    w.setAttribute("position", new THREE.Float32BufferAttribute(p2, 3));
    w.setAttribute("uv", new THREE.Float32BufferAttribute(u2, 2));
    w.computeVertexNormals();
    faces.push(w);
  }
  return join(faces);
}

const arcTo = (cx, cy, r, a0, a1, steps = 16) => Array.from({ length: steps + 1 }, (_, i) => [cx + r * Math.cos(a0 + ((a1 - a0) * i) / steps), cy + r * Math.sin(a0 + ((a1 - a0) * i) / steps)]);
const shapeOf = (pts) => new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x, y)));
/** A rectangle with round corners, anticlockwise. */
const plate = (X, Y, r) => [...arcTo(X - r, Y - r, r, 0, Math.PI / 2), ...arcTo(-X + r, Y - r, r, Math.PI / 2, Math.PI), ...arcTo(-X + r, -Y + r, r, Math.PI, 1.5 * Math.PI), ...arcTo(X - r, -Y + r, r, 1.5 * Math.PI, 2 * Math.PI)];

const cornerP = POCKETS.find((p) => p.type === "corner" && p.x > 0 && p.y > 0);
const middleP = POCKETS.find((p) => p.type === "middle" && p.y > 0);
/** Where the circle round a pocket meets the inner edges of the timber. */
function bites(grow) {
  const rc = cornerP.r + grow;
  const rm = middleP.r + grow;
  const dy = inY - cornerP.y;
  const dx = inX - cornerP.x;
  const a0 = Math.atan2(dy, -Math.sqrt(rc * rc - dy * dy)); // on the side rail
  const a1 = Math.atan2(-Math.sqrt(rc * rc - dx * dx), dx); // on the end rail
  const my = inY - middleP.y;
  const m0 = Math.atan2(my, Math.sqrt(rm * rm - my * my));
  const m1 = Math.PI - m0;
  return {
    corner: arcTo(cornerP.x, cornerP.y, rc, a0, a1, 30), // clockwise, round the back
    middle: arcTo(0, middleP.y, rm, m0, m1, 30), // anticlockwise, round the back
  };
}
const flipped = (pts, sx, sy) => {
  const q = pts.map(([x, y]) => [x * sx, y * sy]);
  return sx * sy < 0 ? q.reverse() : q;
};

/** Grain along each rail, on top and down the sides. */
function grain(g) {
  g = g.index ? g.toNonIndexed() : g;
  const p = g.attributes.position;
  const n = g.attributes.normal;
  const uv = g.attributes.uv;
  for (let i = 0; i < p.count; i += 3) {
    const cx = (p.getX(i) + p.getX(i + 1) + p.getX(i + 2)) / 3;
    const cy = (p.getY(i) + p.getY(i + 1) + p.getY(i + 2)) / 3;
    const end = Math.abs(cx) - HL > Math.abs(cy) - HW;
    const piece = (end ? (cx > 0 ? 0.31 : 0.62) : cy > 0 ? (cx > 0 ? 0.1 : 0.45) : cx > 0 ? 0.8 : 0.93) * 3;
    for (let k = i; k < i + 3; k++) {
      const flat = Math.abs(n.getZ(k)) > 0.6;
      const [a, b] = end ? [p.getY(k), p.getX(k)] : [p.getX(k), p.getY(k)];
      uv.setXY(k, a * 0.72 + piece, (flat ? b : p.getZ(k) + (end ? Math.abs(p.getX(k)) : Math.abs(p.getY(k)))) * 2.5 + piece);
    }
  }
  return g;
}

/** @param {Marks} marks  what play leaves on the bed */
export function buildTable(marks) {
  const group = new THREE.Group();
  const nap = { value: napTexture() };
  const fibre = { value: fibreTexture() };
  const pocket = { value: POCKETS.map((p) => new THREE.Vector3(p.x, p.y, p.r)) };
  const wood = { uWood: { value: woodTexture() } };
  const cloth = { uNap: nap, uFibre: fibre, uPocket: pocket };
  const played = { uMarks: marks.map, uMarked: marks.amount };
  const lin = (r, g, b) => new THREE.Color().setRGB(r, g, b, THREE.LinearSRGBColorSpace);
  const mats = {
    bed: surface({ key: "bed8", color: lin(0.0125, 0.105, 0.262), pars: `uniform sampler2D uMarks;\nuniform float uMarked;\n${CLOTH_PARS}\n${WORSTED}`, uniforms: { ...cloth, ...played }, shade: BED }),
    cushion: surface({ key: "cushion8", color: lin(0.0108, 0.089, 0.226), pars: `${CLOTH_PARS}\n${WORSTED}`, uniforms: cloth, shade: RAIL_CLOTH, side: THREE.DoubleSide }),
    wood: surface({ key: "wood8", pars: "uniform sampler2D uWood;", uniforms: wood, shade: WOOD }),
    metal: surface({ key: "metal8", pars: CLOTH_PARS, uniforms: cloth, shade: METAL }),
    pearl: surface({ key: "pearl8", pars: "uniform sampler2D uNap;", uniforms: { uNap: nap }, shade: PEARL }),
    rubber: surface({ key: "rubber8", side: THREE.DoubleSide, shade: RUBBER }),
  };
  mats.lip = mats.cushion;
  const bins = {};
  const put = (mat, geo) => (bins[mat] ??= []).push(geo);

  /* ---- cloth ---- */
  put("bed", bedGeometry());
  const { corner: C, middle: M } = POCKET;
  for (const sy of [-1, 1])
    for (const sx of [-1, 1]) {
      const near = [[sx * M.a, sy * HW], M.cut];
      const far = [[sx * (HL - C.a), sy * HW], C.cut];
      put("cushion", cushion(near[0], far[0], [0, -sy], near[1], far[1]));
    }
  for (const sx of [-1, 1]) put("cushion", cushion([sx * HL, -(HW - C.a)], [sx * HL, HW - C.a], [-sx, 0], C.cut, C.cut));

  /* ---- timber: one frame, with the pockets let into it ---- */
  const bite = bites(0.004);
  const inner = [
    ...bite.middle.toReversed(),
    ...bite.corner,
    ...flipped(bite.corner, 1, -1),
    ...flipped(bite.middle, 1, -1).toReversed(),
    ...flipped(bite.corner, -1, -1),
    ...flipped(bite.corner, -1, 1),
  ];
  const top = shapeOf(plate(outX, outY, ROUND));
  top.holes.push(new THREE.Path(inner.map(([x, y]) => new THREE.Vector2(x, y))));
  put("wood", grain(soften(extrude(top, 0.046, WOOD_TOP, 0.0065, 5), 0.9)));
  // The body under it: a deep, plain apron, set back a little, and its foot.
  const ring = (g, r, depth, z, bevel) => {
    const s = shapeOf(plate(outX - g, outY - g, r));
    s.holes.push(new THREE.Path(inner.map(([x, y]) => new THREE.Vector2(x, y))));
    return extrude(s, depth, z, bevel, 3);
  };
  put("wood", grain(soften(ring(0.016, 0.05, 0.172, -0.003, 0.002), 0.9)));
  put("wood", grain(soften(ring(0.006, 0.058, 0.03, -0.183, 0.006), 0.9)));
  put("metal", soften(ring(0.0135, 0.052, 0.009, -0.175, 0.002), 0.9));

  /* ---- metal round the pockets ---- */
  const mouthC = bites(0.0006);
  {
    // One corner, then its three reflections.
    const k = HL - CAP.corner;
    const j = HW - CAP.corner;
    const [ox, oy] = [outX + 0.0012, outY + 0.0012]; // a hair proud of the timber
    const pts = [[k, inY], ...mouthC.corner, [inX, j], [ox, j], ...arcTo(ox - ROUND, oy - ROUND, ROUND, 0, Math.PI / 2, 14), [k, oy]];
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) put("metal", soften(extrude(shapeOf(flipped(pts.toReversed(), sx, sy)), 0.0495, METAL_TOP, 0.0042, 5), 0.9));
    const m = CAP.middle;
    const mid = [[m, inY], [m, oy], [-m, oy], [-m, inY], ...mouthC.middle.toReversed()];
    for (const sy of [-1, 1]) put("metal", soften(extrude(shapeOf(flipped(mid, 1, sy)), 0.0495, METAL_TOP, 0.0042, 5), 0.9));
  }

  /* ---- the pockets themselves ---- */
  for (const p of POCKETS) {
    // Cloth turned down over the slate.
    const lip = [];
    for (let i = 0; i <= 6; i++) {
      const a = (Math.PI / 2) * (i / 6);
      lip.push(new THREE.Vector2(p.r - 0.005 * Math.sin(a) + 0.0002, -0.005 * (1 - Math.cos(a))));
    }
    lip.push(new THREE.Vector2(p.r - 0.005, -0.026));
    const lg = new THREE.LatheGeometry(lip, 48).rotateX(Math.PI / 2).translate(p.x, p.y, 0);
    const lp = lg.attributes.position;
    const keep = [];
    for (let i = 0; i < lg.index.count; i += 3) {
      const v = lg.index.getX(i);
      if (Math.abs(lp.getX(v)) < HL + 0.03 && Math.abs(lp.getY(v)) < HW + 0.045) keep.push(...[0, 1, 2].map((q) => lg.index.getX(i + q)));
    }
    lg.setIndex(keep);
    put("lip", lg);
    // Black liner: the back of the pocket up to the metal, and the well below.
    const back = Math.atan2(p.oy, p.ox);
    const wide = p.type === "corner" ? 3.95 : 3.5;
    const liner = new THREE.CylinderGeometry(p.r + 0.0008, p.r + 0.0008, 0.066, 40, 1, true, 0, wide).rotateX(Math.PI / 2);
    // CylinderGeometry starts at +z, which rotateX has turned to -y.
    liner.rotateZ(back - wide / 2 + Math.PI / 2).translate(p.x, p.y, 0.005);
    put("rubber", liner);
    put("rubber", new THREE.CylinderGeometry(p.r + 0.0004, p.r - 0.006, 0.14, 36, 1, true).rotateX(Math.PI / 2).translate(p.x, p.y, -0.088));
    put("rubber", new THREE.CircleGeometry(p.r, 28).translate(p.x, p.y, -0.157));
  }

  /* ---- sights: three between each pair of pockets ---- */
  const off = 0.0937; // from the nose, 3 11/16 in
  const diamond = shapeOf([[0.0185, 0], [0, 0.0085], [-0.0185, 0], [0, -0.0085]]);
  const sight = (x, y, turn) => put("pearl", new THREE.ShapeGeometry(diamond).rotateZ(turn).translate(x, y, WOOD_TOP + 0.0003));
  for (const s of [-1, 1]) {
    for (const k of [-3, -2, -1, 1, 2, 3]) sight((k * HL) / 4, s * (HW + off), 0);
    for (const k of [-1, 0, 1]) sight(s * (HL + off), (k * HW) / 2, Math.PI / 2);
  }

  /* ---- legs ---- */
  for (const [x, y] of LEGS) {
    const post = extrude(shapeOf(plate(0.088, 0.088, 0.024)), H - 0.205 - 0.03, -0.205, 0.004, 3);
    // A little slimmer toward the floor.
    const q = post.attributes.position;
    for (let i = 0; i < q.count; i++) {
      const k = 1 - 0.2 * Math.min(1, Math.max(0, (-0.24 - q.getZ(i)) / (H - 0.27)));
      q.setXYZ(i, q.getX(i) * k + x, q.getY(i) * k + y, q.getZ(i));
    }
    const g = soften(post, 0.9);
    const pg = g.attributes.position;
    for (let i = 0; i < pg.count; i++) g.attributes.uv.setXY(i, pg.getZ(i) * 0.9 + x, (pg.getX(i) + pg.getY(i)) * 2.2);
    put("wood", g);
    put("metal", soften(extrude(shapeOf(plate(0.082, 0.082, 0.024)), 0.032, -H + 0.032, 0.005, 3), 0.9).translate(x, y, 0));
  }

  const casts = new Set(["wood", "metal"]);
  for (const [name, list] of Object.entries(bins)) {
    const m = new THREE.Mesh(list.length > 1 ? join(list) : list[0], mats[name]);
    m.castShadow = casts.has(name);
    m.matrixAutoUpdate = false;
    group.add(m);
  }
  // The slate itself: only there to stop light reaching the floor.
  const slate = new THREE.Mesh(new THREE.PlaneGeometry(2 * (inX + 0.02), 2 * (inY + 0.02)).translate(0, 0, -0.04), new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, side: THREE.DoubleSide }));
  slate.castShadow = true;
  group.add(slate);
  return group;
}
