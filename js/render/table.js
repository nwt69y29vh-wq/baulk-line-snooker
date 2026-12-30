/**
 * table.js: builds the table from the same numbers the physics uses, and says
 * what cloth, timber, leather and brass look like under the lamps.
 */
import * as THREE from "../../vendor/three.min.js";
import { TABLE, POCKET, SPOTS } from "../config.js";
import { POCKETS } from "../physics/geometry.js";
import { FIBRE_TILE, fibreTexture, napTexture, woodTexture, hideTexture, netTexture } from "./textures.js";
import { brass, surface } from "./lighting.js";
import { SHEET } from "./marks.js";

const { HL, HW, cushionDepth: CD, railWidth: RW, railTop: RT, height: H } = TABLE;
const EDGE = CD + 0.0015; // how far the cloth runs under the cushions
const inX = HL + CD; // inner edge of the timber
const inY = HW + CD;
const f = (n) => n.toFixed(5);

/* ------------------------------------------------------------ materials */

/**
 * Baize. From a yard away good cloth is one even, matte green; what tells you it
 * is wool is how it takes the light. Close to, you see the fibres, brushed up
 * the table. Further off, they blur into the faintest streaks. The nap leans
 * one way, so the cloth is paler looked at along it than against it; and
 * fibres standing at the edge of vision catch the light, so that it goes soft
 * and pale toward the horizon, with no shine anywhere.
 */
export const CLOTH_PARS = `
uniform sampler2D uFibre, uNap;
/* The fibres at a place on the cloth: slope, and height in blue. */
vec3 fibres(vec2 q) { return texture2D(uFibre, q * ${f(1 / FIBRE_TILE)}).rgb; }
/* q: position on the cloth in metres, nap running along x; fib: fibres(q). */
vec3 baize(vec3 base, vec3 P, vec3 N, vec3 V, vec3 L, vec2 q, vec3 fib, float along, float SH, float ao) {
  float dist = length(cameraPosition - P);
  float near = 1. - smoothstep(.22, 1.15, dist);
  float mid = 1. - smoothstep(.9, 3.6, dist);
  // The same again, coarser: tufts of fibres, for the middle distance.
  vec3 tuft = texture2D(uFibre, q * vec2(4.1, 5.3) + .37).rgb;
  vec2 nap = texture2D(uNap, q * vec2(.9, 3.6)).rg - .5;
  float streak = nap.x, brush = nap.y;
  float grain = streak * .075 + brush * .1 * mix(.45, 1., mid) + (tuft.b - .44) * mix(.08, .36, mid) + (fib.b - .44) * 1.15 * near;
  vec3 c = base * (1. + grain);
  // Tips are a shade yellower than the roots.
  c += base * vec3(.5, .07, -.1) * ((fib.b - .44) * near + streak * .2);
  vec2 lean = ((fib.xy * 2. - 1.) * near + (tuft.xy * 2. - 1.) * .3 * mid) * .62;
  vec3 n = normalize(N + vec3(lean, 0.));
  float nv = max(dot(n, V), 0.);
  float with = .5 - .5 * along * (1. - V.z);
  c *= mix(.94, 1.05, with);
  vec3 light = direct(n, L) * SH * LAMP + indirect(N, L, .4);
  vec3 col = c * light * ao;
  // Fibre ends lit from above, seen edge on.
  float rim = pow(1. - nv, 3.2);
  col += (base * 1.25 + vec3(.012, .019, .011)) * rim * mix(.45, .8, with) * (.85 + .5 * grain) * (L.z * SH * .75 + .05) * ao;
  // The lamps, spread right out by the fibres.
  vec3 r = reflect(-V, normalize(N + vec3(lean, 0.) * .2));
  col += (base * .8 + vec3(.006, .011, .006)) * glint(P, r, .6) * (.1 + .9 * pow(1. - nv, 2.)) * .36 * SH * ao;
  return col;
}
float stroke(float d, float w) {
  float a = max(fwidth(d), 1e-5);
  float h = max(w, a * .55);
  return (1. - smoothstep(h - a * .5, h + a * .5, abs(d))) * min(1., w / (a * .55));
}
uniform vec3 uPocket[6];
/* Nearest pocket: distance to its rim, and its index. */
vec2 mouth(vec2 p) {
  vec2 best = vec2(9., 0.);
  for (int i = 0; i < 6; i++) {
    float d = length(p - uPocket[i].xy) - uPocket[i].z;
    if (d < best.x) best = vec2(d, float(i));
  }
  return best;
}`;

const BED_SHADE = `
  vec2 p = P.xy;
  float hole = mouth(p).x;
  float e = min(${f(HL)} - abs(p.x), ${f(HW)} - abs(p.y));
  // The cushion shuts out the room and overhangs the bed, except at a pocket.
  float ao = mix(.26, 1., smoothstep(-.016, .022, e)) * mix(.8, 1., smoothstep(.0, .13, e));
  ao = mix(1., ao, smoothstep(.012, .055, hole));
  ao *= mix(.55, 1., smoothstep(-.001, .02, hole));
  vec3 base = TINT;
  vec2 q = p - vec2(${f(TABLE.baulkX)}, 0.);
  float marks = stroke(q.x, .001);
  marks = max(marks, stroke(length(q) - ${f(TABLE.dRadius)}, .001) * step(q.x, .0005));
  float dots = 0.;
  float wear = 0.;
  ${Object.values(SPOTS)
    .map((s) => `{ float d = length(p - vec2(${f(s.x)}, ${f(s.y)})); dots = max(dots, 1. - smoothstep(.0032, .0044, d)); wear = max(wear, 1. - smoothstep(.004, .034, d)); }`)
    .join("\n  ")}
  // Where the pack is set and the white is placed, the nap has been polished.
  wear = max(wear, .35 * (1. - smoothstep(.0, .16, length((p - vec2(${f((SPOTS.pink ?? SPOTS.foot).x + 0.12)}, 0.)) * vec2(1., .9)))));
  wear = max(wear, .3 * (1. - smoothstep(.05, .3, length(q + vec2(.1, 0.)))));
  base = mix(base, base * 1.14 + .004, wear * .6);
  // What play has left: skids and runs polish the nap, dust dulls it, and chalk
  // sits on the tips of the fibres.
  vec3 mk = texture2D(uMarks, p / vec2(${f(2 * SHEET.x)}, ${f(2 * SHEET.y)}) + .5).rgb * uMarked;
  vec3 fib = fibres(p);
  float tips = fib.b;
  base *= 1. - .13 * mk.g;
  base = mix(base, vec3(.13, .23, .2), mk.b * .42);
  base = mix(base, vec3(.36, .5, .58), clamp(mk.r * (.5 + 1.1 * tips), 0., 1.) * .85);
  float grit = texture2D(uNap, p * 7.).g;
  base = mix(base, vec3(.62, .7, .6), marks * (.42 + .5 * grit));
  base = mix(base, vec3(.012), dots * .7);
  col = baize(base, P, N, V, L, p, fib, V.x, SH, ao);`;

const RAIL_CLOTH_SHADE = `
  // Under the nose it is dark; the seam against the timber is a fine shadow.
  float ao = mix(.3, 1., smoothstep(.0, .036, P.z));
  float d = max(abs(P.x) - ${f(HL)}, abs(P.y) - ${f(HW)});
  ao *= mix(.5, 1., smoothstep(.0, .0032, ${f(CD)} - d));
  ao *= mix(.45, 1., smoothstep(-.004, .016, mouth(P.xy).x));
  // Cushions are cut across the roll, so their nap runs along each rail.
  bool end = abs(P.x) - ${f(HL)} > abs(P.y) - ${f(HW)};
  col = baize(TINT, P, N, V, L, UV, fibres(UV), end ? V.y : V.x, SH, ao);`;

/** Mahogany under a dozen coats of polish. */
const WOOD_SHADE = (rail) => `
  vec3 g = texture2D(uWood, UV).rgb;
  vec3 base = mix(vec3(.02, .0038, .0018), vec3(.105, .0195, .0085), smoothstep(.08, .55, g.r));
  base = mix(base, vec3(.25, .062, .022), smoothstep(.5, .95, g.r) * .7);
  // Ribbon figure: bands that brighten and dim as you move past.
  float tilt = dot(V, vec3(.8, .6, 0.));
  base *= .74 + .62 * smoothstep(.25, .75, .5 + (g.g - .5) * 2. * cos(tilt * 3. + g.g * 4.));
  base *= 1. - g.b * .5;
  ${
    rail
      ? `float d = max(abs(P.x) - ${f(inX)}, abs(P.y) - ${f(inY)});
  // A line of boxwood let into the top.
  if (N.z > .8) {
    base = mix(base, vec3(.008, .003, .002), stroke(d - .0775, .0021) * .85);
    base = mix(base, vec3(.46, .31, .13), stroke(d - .0775, .0012));
  }
  float ao = mix(.35, 1., smoothstep(.0, .005, d));`
      : `float ao = mix(.4, 1., smoothstep(-.02, -.12, P.z));`
  }
  vec3 n = normalize(N + (g.r - .5) * .01);
  float F = schlick(dot(n, V), .045);
  vec3 r = reflect(-V, n);
  col = base * (direct(N, L) * SH * LAMP + indirect(N, L, .25) + vec3(.09, .092, .1) * (1. - abs(N.z))) * ao * (1. - F);
  col += F * ao * (glint(P, r, .07) * 3.4 * mix(.35, 1., SH) * LAMP + vec3(.013, .015, .021) * (1. + r.z) + vec3(.03, .034, .045) * smoothstep(-.35, .1, r.z) * (1. - smoothstep(.1, .5, r.z)));`;

/** Cream hide, padded, with a line of stitching round the mouth. */
const LEATHER_SHADE = `
  vec3 h = texture2D(uHide, UV).rgb;
  vec2 lean = (h.xy * 2. - 1.);
  vec3 side = normalize(cross(N, vec3(.37, .21, .9)));
  vec3 up = cross(N, side);
  vec3 n = normalize(N + (side * lean.x + up * lean.y) * .42);
  vec2 m = mouth(P.xy);
  vec3 c = uPocket[int(m.y + .5)];
  vec3 base = TINT * (.86 + .26 * h.b);
  // Handled edges darken and take a shine.
  float worn = 1. - smoothstep(.0, .016, m.x);
  base *= mix(vec3(1.), vec3(.74, .62, .5), worn * .75);
  float ao = 1.;
  if (N.z > .6) {
    float ring = m.x - .0195;
    vec2 q = P.xy - c.xy;
    float seam = 1. - smoothstep(.0006, .0026, abs(ring));
    base *= 1. - .5 * seam;
    float s = fract(atan(q.y, q.x) * (c.z + .0195) / .0068);
    float thread = (1. - smoothstep(.0006, .0011, abs(ring))) * smoothstep(.1, .2, s) * (1. - smoothstep(.8, .9, s));
    base = mix(base, vec3(.78, .66, .46), thread);
  } else ao = mix(.12, 1., smoothstep(-.03, .046, P.z));
  float F = schlick(dot(n, V), .04);
  vec3 r = reflect(-V, n);
  float back = smoothstep(.03, .05, m.x);
  col = base * (direct(n, L) * SH * LAMP + indirect(N, L, .5 - .5 * back) + vec3(.1, .1, .105) * back * (1. - abs(N.z))) * mix(ao, max(ao, .75), back);
  col += F * ao * (glint(P, r, mix(.2, .09, worn)) * 5. * mix(.3, 1., SH) + .012);`;

/* ------------------------------------------------------------- geometry */

const quarter = (sx, sy) => (sx > 0 ? (sy > 0 ? 0 : 3) : sy > 0 ? 1 : 2);

/** Cloth bed: a rectangle with the six holes cut out of its edge. */
export function bedGeometry() {
  const X = HL + EDGE;
  const Y = HW + EDGE;
  const pts = [];
  const arc = (p, a0, a1) => {
    for (let i = 0; i <= 28; i++) {
      const a = a0 + ((a1 - a0) * i) / 28;
      pts.push(new THREE.Vector2(p.x + p.r * Math.cos(a), p.y + p.r * Math.sin(a)));
    }
  };
  // Walk anticlockwise from the middle of the top end.
  const corner = (sx, sy) => {
    const p = POCKETS.find((q) => q.type === "corner" && Math.sign(q.x) === sx && Math.sign(q.y) === sy);
    const onX = Math.atan2(-sy * Math.sqrt(p.r ** 2 - (X - Math.abs(p.x)) ** 2), sx * (X - Math.abs(p.x)));
    const onY = Math.atan2(sy * (Y - Math.abs(p.y)), -sx * Math.sqrt(p.r ** 2 - (Y - Math.abs(p.y)) ** 2));
    const [a0, a1raw] = quarter(sx, sy) % 2 === 0 ? [onX, onY] : [onY, onX];
    let a1 = a1raw;
    while (a1 > a0) a1 -= 2 * Math.PI; // clockwise: bulge toward the table
    while (a1 < a0 - Math.PI) a1 += 2 * Math.PI;
    arc(p, a0, a1);
  };
  const middle = (sy) => {
    const p = POCKETS.find((q) => q.type === "middle" && Math.sign(q.y) === sy);
    const dy = Y - Math.abs(p.y);
    const dx = Math.sqrt(p.r ** 2 - dy * dy);
    const a0 = Math.atan2(sy * dy, sy * dx);
    let a1 = Math.atan2(sy * dy, -sy * dx);
    while (a1 > a0) a1 -= 2 * Math.PI;
    arc(p, a0, a1);
  };
  corner(1, 1);
  middle(1);
  corner(-1, 1);
  corner(-1, -1);
  middle(-1);
  corner(1, -1);
  const g = new THREE.ShapeGeometry(new THREE.Shape(pts), 1);
  const pos = g.attributes.position;
  const uv = g.attributes.uv;
  for (let i = 0; i < pos.count; i++) uv.setXY(i, pos.getX(i), pos.getY(i));
  return g;
}

/** Sweep the rubber's cross-section along one cushion, jaws included. */
function cushionGeometry(path) {
  const profile = [
    [0.017, 0.0],
    [0.0125, 0.012],
    [0.006, 0.025],
    [0.0018, 0.0325],
    [0.0, 0.0368],
    [0.0014, 0.0396],
    [0.0052, 0.0414],
    [0.013, 0.0422],
    [0.031, 0.0427],
    [CD + 0.001, 0.0431],
  ];
  const pos = [];
  const uv = [];
  const idx = [];
  let u = 0;
  path.forEach((p, i) => {
    if (i) u += Math.hypot(p.x - path[i - 1].x, p.y - path[i - 1].y);
    let v = 0;
    profile.forEach(([d, z], k) => {
      if (k) v += Math.hypot(d - profile[k - 1][0], z - profile[k - 1][1]);
      const e = Math.min(d, p.max);
      pos.push(p.x + p.ox * e, p.y + p.oy * e, z);
      uv.push(u, v);
    });
  });
  const n = profile.length;
  for (let i = 0; i < path.length - 1; i++) {
    for (let k = 0; k < n - 1; k++) {
      const a = i * n + k;
      idx.push(a, a + n, a + 1, a + 1, a + n, a + n + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Plan-view nose line. `flip` keeps the winding facing the player. */
function nosePath(ax, ay, bx, by, ox, oy, ja, jb) {
  const len = Math.hypot(bx - ax, by - ay);
  const tx = (bx - ax) / len;
  const ty = (by - ay) / len;
  const out = [];
  const jaw = (x, y, s, j, reverse) => {
    const max = Math.acos(Math.max(0, 1 - CD / j.rho));
    const pts = [];
    for (let i = 0; i <= 18; i++) {
      const a = (max * i) / 18;
      const depth = j.rho * (1 - Math.cos(a));
      pts.push({
        x: x + s * tx * j.rho * Math.sin(a) + ox * depth,
        y: y + s * ty * j.rho * Math.sin(a) + oy * depth,
        ox: ox * Math.cos(a) - s * tx * Math.sin(a),
        oy: oy * Math.cos(a) - s * ty * Math.sin(a),
        max: Math.max(0, (CD - depth) / Math.max(Math.cos(a), 1e-3)),
      });
    }
    if (reverse) pts.reverse();
    out.push(...pts);
  };
  jaw(ax, ay, -1, ja, true);
  for (let i = 1; i < 12; i++) {
    const t = i / 12;
    out.push({ x: ax + (bx - ax) * t, y: ay + (by - ay) * t, ox, oy, max: CD + 0.001 });
  }
  jaw(bx, by, 1, jb, false);
  return out;
}

/** Average the normals of faces that meet at less than `limit` radians. */
export function soften(g, limit = 0.75) {
  g = g.index ? g.toNonIndexed() : g;
  const p = g.attributes.position;
  const n = p.count;
  const face = new Float32Array(n * 3);
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const near = new Map();
  const key = (i) => `${Math.round(p.getX(i) * 2e4)},${Math.round(p.getY(i) * 2e4)},${Math.round(p.getZ(i) * 2e4)}`;
  for (let i = 0; i < n; i += 3) {
    a.fromBufferAttribute(p, i);
    b.fromBufferAttribute(p, i + 1).sub(a);
    c.fromBufferAttribute(p, i + 2).sub(a);
    b.cross(c); // longer for bigger faces, which weights the average
    for (let k = 0; k < 3; k++) {
      face.set([b.x, b.y, b.z], (i + k) * 3);
      const q = key(i + k);
      if (near.has(q)) near.get(q).push(i + k);
      else near.set(q, [i + k]);
    }
  }
  const out = new Float32Array(n * 3);
  const cos = Math.cos(limit);
  for (const list of near.values())
    for (const i of list) {
      a.fromArray(face, i * 3);
      const la = a.length() || 1;
      c.set(0, 0, 0);
      for (const j of list) {
        b.fromArray(face, j * 3);
        if (a.dot(b) >= cos * la * b.length()) c.add(b);
      }
      c.normalize().toArray(out, i * 3);
    }
  g.setAttribute("normal", new THREE.BufferAttribute(out, 3));
  return g;
}

/** Join parts that share a material, so the whole table is a dozen draws. */
export function join(list) {
  const parts = list.map((g) => (g.index ? g.toNonIndexed() : g));
  const count = parts.reduce((s, g) => s + g.attributes.position.count, 0);
  const out = new THREE.BufferGeometry();
  for (const [name, size] of [["position", 3], ["normal", 3], ["uv", 2]]) {
    const data = new Float32Array(count * size);
    let at = 0;
    for (const g of parts) {
      data.set(g.attributes[name].array, at);
      at += g.attributes[name].array.length;
    }
    out.setAttribute(name, new THREE.BufferAttribute(data, size));
  }
  for (const g of list) g.dispose();
  return out;
}

export const extrude = (shape, depth, z, bevel, segments = 4) => {
  const g = new THREE.ExtrudeGeometry(shape, {
    depth: depth - 2 * bevel,
    bevelEnabled: bevel > 0,
    bevelSize: bevel,
    bevelThickness: bevel,
    bevelOffset: -bevel,
    bevelSegments: segments,
    curveSegments: 20,
  });
  g.translate(0, 0, z - depth + bevel);
  return g;
};

/** Cross-section of the top rail: [out from the cushion, height]. A crowned
 *  top, a full round on the outer edge, then an ogee and a bead. */
const RAIL = [
  [0, 0.028],
  [0, 0.0432],
  [0.0006, 0.0438],
  [0.0022, 0.0441],
  [0.009, 0.0442],
  [0.03, 0.0444],
  [0.052, 0.0445],
  [0.072, 0.0441],
  [0.082, 0.0433],
  ...Array.from({ length: 7 }, (_, i) => {
    const a = (Math.PI / 2) * (1 - (i + 1) / 7);
    return [0.082 + 0.0155 * Math.cos(a), 0.0278 + 0.0155 * Math.sin(a)];
  }),
  [0.0975, 0.012],
  [0.0966, 0.0066],
  [0.0938, 0.0028],
  [0.0928, -0.0012],
  [0.0938, -0.0052],
  [0.0966, -0.0078],
  [0.0975, -0.012],
  [0.0966, -0.0162],
  [0.0938, -0.019],
  [0.0885, -0.0205],
  [0.086, -0.026],
  [0.086, -0.036],
];

/** One timber: the cross-section drawn along a straight line. */
function rail(x0, y0, x1, y1, ox, oy, offset) {
  const len = Math.hypot(x1 - x0, y1 - y0);
  const steps = 8;
  const pos = [];
  const uv = [];
  const idx = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    let v = 0;
    RAIL.forEach(([d, z], k) => {
      if (k) v += Math.hypot(d - RAIL[k - 1][0], z - RAIL[k - 1][1]);
      pos.push(x0 + (x1 - x0) * t + ox * d, y0 + (y1 - y0) * t + oy * d, z);
      uv.push(t * len * 0.75 + offset, v * 2.6 + offset * 0.37);
    });
  }
  const n = RAIL.length;
  // Wind so that faces point away from the timber.
  const flip = (x1 - x0) * oy - (y1 - y0) * ox > 0;
  for (let i = 0; i < steps; i++)
    for (let k = 0; k < n - 1; k++) {
      const a = i * n + k;
      const [b, c] = flip ? [a + n, a + 1] : [a + 1, a + n];
      idx.push(a, b, c, c, b, a + n + 1);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Plan of the frame under the rails, cut away where the pockets hang. */
function frameShape(grow) {
  const X = inX + 0.076 + grow;
  const Y = inY + 0.076 + grow;
  const pts = [];
  const bite = (p, r) => {
    // From the end of one side, round the pocket, to the start of the next.
    const px = Math.abs(p.x);
    const py = Math.abs(p.y);
    const a0 = Math.atan2(-Math.sqrt(r * r - (X - px) ** 2), X - px);
    const a1 = Math.atan2(Y - py, -Math.sqrt(r * r - (Y - py) ** 2)) - 2 * Math.PI;
    return Array.from({ length: 21 }, (_, i) => {
      const a = a0 + ((a1 - a0) * i) / 20;
      return [px + r * Math.cos(a), py + r * Math.sin(a)];
    });
  };
  const corner = bite(POCKETS.find((q) => q.type === "corner"), 0.106);
  const m = POCKETS.find((q) => q.type === "middle");
  const mr = 0.088 - grow;
  const mid = Array.from({ length: 17 }, (_, i) => {
    const a = (-Math.PI * i) / 16;
    return [mr * Math.cos(a), Math.abs(m.y) + mr * Math.sin(a)];
  });
  // One quarter at a time, anticlockwise from the +x side.
  pts.push(...corner, [mr, Y], ...mid, [-mr, Y], ...corner.map(([x, y]) => [-x, y]).reverse());
  pts.push(...pts.slice().map(([x, y]) => [-x, -y]));
  return new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x, y)));
}

/** Grain running level round the frame. */
function levelGrain(g) {
  const p = g.attributes.position;
  const n = g.attributes.normal;
  for (let i = 0; i < p.count; i++) {
    const along = Math.abs(n.getX(i)) > Math.abs(n.getY(i)) ? p.getY(i) : p.getX(i);
    g.attributes.uv.setXY(i, along * 0.75, p.getZ(i) * 2.6 + 0.2);
  }
  return g;
}

/** Outline of the leather over one pocket, seen from above. */
function capShape(p) {
  const s = new THREE.Shape();
  const r = p.r + 0.001;
  if (p.type === "corner") {
    const sx = Math.sign(p.x);
    const sy = Math.sign(p.y);
    const ax = Math.abs(p.x);
    const ay = Math.abs(p.y);
    const X = inX + RW;
    const Y = inY + RW;
    const pts = [];
    const a0 = Math.atan2(inY - ay, -Math.sqrt(r * r - (inY - ay) ** 2));
    const a1 = Math.atan2(-Math.sqrt(r * r - (inX - ax) ** 2), inX - ax);
    pts.push([HL - capC, inY]);
    for (let i = 0; i <= 30; i++) {
      const a = a0 + ((a1 - a0) * i) / 30;
      pts.push([ax + r * Math.cos(a), ay + r * Math.sin(a)]);
    }
    pts.push([inX, HW - capC], [X, HW - capC]);
    const cr = 0.075;
    for (let i = 0; i <= 14; i++) {
      const a = (Math.PI / 2) * (i / 14);
      pts.push([X - cr + cr * Math.cos(a), Y - cr + cr * Math.sin(a)]);
    }
    pts.push([HL - capC, Y]);
    s.setFromPoints(pts.map(([x, y]) => new THREE.Vector2(sx * x, sy * y)));
  } else {
    const sy = Math.sign(p.y);
    const ay = Math.abs(p.y);
    const a0 = Math.atan2(inY - ay, -Math.sqrt(r * r - (inY - ay) ** 2));
    const a1 = Math.atan2(inY - ay, Math.sqrt(r * r - (inY - ay) ** 2));
    const pts = [[-capM, inY]];
    const from = a0 < 0 ? a0 + 2 * Math.PI : a0;
    for (let i = 0; i <= 30; i++) {
      const a = from + ((a1 - from) * i) / 30;
      pts.push([p.x + r * Math.cos(a), ay + r * Math.sin(a)]);
    }
    pts.push([capM, inY], [capM, inY + RW], [-capM, inY + RW]);
    s.setFromPoints(pts.map(([x, y]) => new THREE.Vector2(x, sy * y)));
  }
  return s;
}
const capC = 0.032; // leather starts this far short of the corner
const capM = 0.07;

/** @param {Marks} marks  what play leaves on the bed */
export function buildTable(marks) {
  const group = new THREE.Group();
  const nap = { value: napTexture() };
  const fibre = { value: fibreTexture() };
  const pocket = { value: POCKETS.map((p) => new THREE.Vector3(p.x, p.y, p.r)) };
  const wood = { uWood: { value: woodTexture() } };
  const hide = { value: hideTexture() };
  const cloth = { uNap: nap, uFibre: fibre, uPocket: pocket };
  const played = { uMarks: marks.map, uMarked: marks.amount };
  // Linear colours: what the surface returns under full light.
  const lin = (r, g, b) => new THREE.Color().setRGB(r, g, b, THREE.LinearSRGBColorSpace);
  const mats = {
    bed: surface({ key: "bed", color: lin(0.034, 0.158, 0.04), pars: `uniform sampler2D uMarks;\nuniform float uMarked;\n${CLOTH_PARS}`, uniforms: { ...cloth, ...played }, shade: BED_SHADE }),
    cushion: surface({ key: "cushion", color: lin(0.032, 0.148, 0.038), pars: CLOTH_PARS, uniforms: cloth, shade: RAIL_CLOTH_SHADE, side: THREE.DoubleSide }),
    rail: surface({ key: "rail", pars: `uniform sampler2D uWood;\n${CLOTH_PARS}`, uniforms: { ...wood, ...cloth }, shade: WOOD_SHADE(true) }),
    wood: surface({ key: "wood", pars: "uniform sampler2D uWood;", uniforms: wood, shade: WOOD_SHADE(false) }),
    leather: surface({ key: "leather", color: lin(0.5, 0.345, 0.205), pars: `uniform sampler2D uHide;\n${CLOTH_PARS}`, uniforms: { uHide: hide, ...cloth }, shade: LEATHER_SHADE }),
    lining: surface({ key: "lining", side: THREE.DoubleSide, shade: "col = vec3(.05, .026, .014) * (L.z * .5 + .1) * smoothstep(-.14, -.01, P.z);" }),
    net: surface({
      key: "net",
      map: netTexture(),
      alphaTest: 0.4,
      side: THREE.DoubleSide,
      // Lit through the pocket from above, and a little from the side.
      shade: "col = diffuseColor.rgb * diffuseColor.rgb * vec3(.5, .46, .37) * (.12 + .75 * smoothstep(-.17, -.03, P.z)) * (1. + .8 * smoothstep(.55, .85, V.z));",
    }),
    // Seen from straight above, a pocket is a dark bag, not a window on to the
    // carpet. From the side the net stays open.
    bag: surface({ key: "bag", side: THREE.BackSide, shade: "if (V.z < .62) discard;\n  col = vec3(.011, .0085, .006) * (.35 + .65 * smoothstep(-.17, -.03, P.z));" }),
    brass: brass(),
  };
  const bins = {};
  const put = (mat, geo) => (bins[mat] ??= []).push(geo);

  /* ---- cloth ---- */
  put("bed", bedGeometry());
  const { corner: C, middle: M } = POCKET;
  for (const sy of [-1, 1]) {
    for (const sx of [-1, 1]) {
      // Order the ends so triangles face the table.
      const near = [sx * M.a, sy * HW, M];
      const far = [sx * (HL - C.a), sy * HW, C];
      const [a, b] = sx * sy > 0 ? [far, near] : [near, far];
      put("cushion", cushionGeometry(nosePath(a[0], a[1], b[0], b[1], 0, sy, a[2], b[2])));
    }
  }
  for (const sx of [-1, 1]) {
    const e = HW - C.a;
    put("cushion", cushionGeometry(nosePath(sx * HL, -sx * e, sx * HL, sx * e, sx, 0, C, C)));
  }

  /* ---- timber ---- */
  let k = 0;
  for (const sy of [-1, 1]) for (const sx of [-1, 1]) put("rail", rail(sx * (capM - 0.004), sy * inY, sx * (HL - capC + 0.004), sy * inY, 0, sy, ++k * 0.31));
  for (const sx of [-1, 1]) put("rail", rail(sx * inX, -(HW - capC + 0.004), sx * inX, HW - capC + 0.004, sx, 0, ++k * 0.31));
  put("wood", levelGrain(soften(extrude(frameShape(0), 0.168, -0.024, 0.002, 1))));
  put("wood", levelGrain(soften(extrude(frameShape(0.011), 0.026, -0.184, 0.009, 4))));

  /* ---- pockets ---- */
  for (const p of POCKETS) {
    const cap = soften(extrude(capShape(p), 0.09, RT + 0.0068, 0.0125, 6), 1.1);
    const uv = cap.attributes.uv;
    const cp = cap.attributes.position;
    const cn = cap.attributes.normal;
    for (let i = 0; i < uv.count; i++) {
      const flat = Math.abs(cn.getZ(i)) > 0.5;
      // Wrapped round the mouth on the sides, laid flat on top.
      const x = cp.getX(i) - p.x;
      const y = cp.getY(i) - p.y;
      const out = Math.atan2(p.oy, p.ox);
      const turn = Math.atan2(y * Math.cos(out) - x * Math.sin(out), x * Math.cos(out) + y * Math.sin(out));
      uv.setXY(i, (flat ? x : turn * 0.055) * 15, (flat ? y : cp.getZ(i)) * 15);
    }
    put("leather", cap);

    // Cloth turning down over the slate.
    const lipPts = [];
    for (let i = 0; i <= 6; i++) {
      const a = (Math.PI / 2) * (i / 6);
      lipPts.push(new THREE.Vector2(p.r - 0.005 * Math.sin(a) + 0.0002, -0.005 * (1 - Math.cos(a))));
    }
    lipPts.push(new THREE.Vector2(p.r - 0.005, -0.03));
    const lipGeo = new THREE.LatheGeometry(lipPts, 48).rotateX(Math.PI / 2);
    lipGeo.translate(p.x, p.y, 0);
    // Only the slate side has cloth; the back is leather.
    const lp = lipGeo.attributes.position;
    const keep = [];
    const ix = lipGeo.index;
    for (let i = 0; i < ix.count; i += 3) {
      const v = ix.getX(i);
      if (Math.abs(lp.getX(v)) < HL + 0.022 && Math.abs(lp.getY(v)) < HW + 0.036) keep.push(ix.getX(i), ix.getX(i + 1), ix.getX(i + 2));
    }
    lipGeo.setIndex(keep);
    put("lip", lipGeo);

    // The back of the pocket below the leather.
    const well = new THREE.CylinderGeometry(p.r + 0.001, p.r - 0.001, 0.05, 40, 1, true).rotateX(Math.PI / 2);
    well.translate(p.x, p.y, -0.045);
    put("lining", well);

    // Net, brass ring, and the runners the ball rolls out along.
    const prof = [
      [0.0535, -0.03],
      [0.0545, -0.05],
      [0.053, -0.08],
      [0.049, -0.11],
      [0.043, -0.14],
      [0.036, -0.165],
    ].map(([x, y]) => new THREE.Vector2(x, y));
    const ng = new THREE.LatheGeometry(prof, 32).rotateX(Math.PI / 2);
    const nuv = ng.attributes.uv;
    for (let i = 0; i < nuv.count; i++) nuv.setXY(i, nuv.getX(i) * 18, nuv.getY(i) * 7);
    ng.translate(p.x, p.y, 0);
    put("net", ng);
    put("bag", new THREE.LatheGeometry([new THREE.Vector2(0, -0.174), ...prof.toReversed().map((q) => new THREE.Vector2(q.x + 0.003, q.y))], 24).rotateX(Math.PI / 2).translate(p.x, p.y, 0));
    const ring = (r, z, t) => new THREE.TorusGeometry(r, t, 10, 40).translate(p.x, p.y, z);
    put("brass", ring(0.0365, -0.166, 0.0026));
    put("brass", ring(0.0548, -0.044, 0.0022));
    const out = Math.atan2(p.oy, p.ox);
    // Runners follow the side of the table, clear of the frame.
    const run = p.type === "corner" ? new THREE.Vector3(0, -Math.sign(p.y), 0) : new THREE.Vector3(1, 0, 0);
    for (const o of [-0.022, 0, 0.022]) {
      const side = new THREE.Vector3(-run.y, run.x, 0);
      const from = new THREE.Vector3(p.x, p.y, -0.168).addScaledVector(side, o).addScaledVector(run, 0.018);
      const away = new THREE.Vector3(Math.cos(out), Math.sin(out), 0).multiplyScalar(0.03);
      const curve = new THREE.CatmullRomCurve3([
        from,
        from.clone().addScaledVector(run, 0.05).add(away).setZ(-0.215 - (o ? 0 : 0.012)),
        from.clone().addScaledVector(run, 0.16).add(away).setZ(-0.24 - (o ? 0 : 0.012)),
        from.clone().addScaledVector(run, 0.36).add(away).setZ(-0.262 - (o ? 0 : 0.012)),
      ]);
      put("brass", new THREE.TubeGeometry(curve, 18, 0.0026, 7));
    }
  }

  const casts = new Set(["rail", "wood", "leather"]);
  mats.lip = mats.cushion;
  for (const [name, list] of Object.entries(bins)) {
    const m = new THREE.Mesh(list.length > 1 ? join(list) : list[0], mats[name]);
    m.castShadow = casts.has(name);
    m.matrixAutoUpdate = false;
    group.add(m);
  }

  // The slate itself: only there to stop light reaching the floor.
  const slate = new THREE.Mesh(
    new THREE.PlaneGeometry(2 * (HL + CD + 0.02), 2 * (HW + CD + 0.02)).translate(0, 0, -0.04),
    new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, side: THREE.DoubleSide })
  );
  slate.castShadow = true;
  group.add(slate);

  /* ---- legs ---- */
  const turned = [
    [0.074, -0.205], [0.074, -0.262], [0.071, -0.266], [0.058, -0.27], [0.056, -0.278], [0.062, -0.286], [0.066, -0.292], [0.062, -0.299],
    [0.054, -0.305], [0.052, -0.315], [0.058, -0.335], [0.069, -0.37], [0.077, -0.415], [0.079, -0.455], [0.075, -0.505], [0.066, -0.56],
    [0.056, -0.61], [0.049, -0.645], [0.046, -0.662], [0.053, -0.67], [0.058, -0.678], [0.053, -0.687], [0.045, -0.694], [0.043, -0.72],
    [0.045, -0.78], [0.049, -0.812],
  ].map(([x, y]) => new THREE.Vector2(x, y));
  const leg = new THREE.LatheGeometry(turned, 32).rotateX(Math.PI / 2);
  const lu = leg.attributes.uv;
  const lz = leg.attributes.position;
  for (let i = 0; i < lu.count; i++) lu.setXY(i, lz.getZ(i) * 0.9, lu.getX(i) * 1.1);
  const foot = new THREE.CylinderGeometry(0.052, 0.056, 0.05, 28).rotateX(Math.PI / 2).translate(0, 0, -H + 0.025);
  const legs = new THREE.InstancedMesh(leg, mats.wood, 8);
  const feet = new THREE.InstancedMesh(foot, mats.brass, 8);
  const mtx = new THREE.Matrix4();
  let i = 0;
  for (const x of [-(HL - 0.14), -0.56, 0.56, HL - 0.14]) {
    for (const y of [-(HW - 0.02), HW - 0.02]) {
      mtx.makeTranslation(x, y, 0);
      legs.setMatrixAt(i, mtx);
      feet.setMatrixAt(i++, mtx);
    }
  }
  legs.castShadow = true;
  group.add(legs, feet);
  return group;
}
