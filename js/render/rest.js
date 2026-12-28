/**
 * rest.js: the rests that players use when the white is out of reach. Each is
 * as big as the real thing, always; what changes is which one is taken and
 * where it is put.
 *
 *   cross   the ordinary one; its head lies flat, or on its side for more height
 *   spider  an arch that stands over a ball in the way
 *   swan    a spider with a neck, for when there is no room to stand it nearby
 *
 * A rest's own frame: x from the butt toward the head, z up, the cloth at 0.
 */
import * as THREE from "../../vendor/three.min.js";
import { brass, surface } from "./lighting.js";

/** Metres. `cue`: height of the cue's middle when it lies in the head; `neck`:
 *  how far that is in front of the stick; `at`: middle of the head; `join`:
 *  where the stick meets it, lower, so that the cue runs clear above; `foot`:
 *  half the width it stands on. */
export const RESTS = {
  cross: { cue: 0.0288, neck: 0, at: 0.0184, join: 0.0118, foot: 0.034 },
  high: { cue: 0.0553, neck: 0, at: 0.0341, join: 0.019, foot: 0.018 },
  spider: { cue: 0.0885, neck: 0, at: 0.03, join: 0.03, foot: 0.068 },
  swan: { cue: 0.106, neck: 0.17, at: 0.03, join: 0.03, foot: 0.068 },
};
/** Sticks, from the head to the end of the butt, and what goes on the back of
 *  the cue with them: nothing, an extension, or the half-butt's length. */
export const SETS = [
  { stick: 1.42, more: 0 },
  { stick: 1.95, more: 0.45 },
  { stick: 2.5, more: 1 },
];

const [NEAR, FAR] = [0.19, 0.46]; // where a rest can stand behind the white
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

/**
 * Which rest, and where. In the frame of the shot: x along it, y to the side.
 * @param {(s: number) => number} height  of the cue's middle, s behind the tip
 * @param {number[][]} balls  the other balls, [x, y]
 * @param {number} ce  cosine of the cue's slope
 * @param {(x: number, y: number) => number} top  how high the table is there
 * @returns {{kind, s, dir, base, lift}} s: how far behind the tip; dir: from
 *   the head toward the butt; base: where it stands; lift: what is left over, a
 *   few millimetres
 */
export function chooseRest(height, balls, ce, top = () => 0) {
  let best = null;
  for (const [kind, r] of Object.entries(RESTS)) {
    // Slide it along the cue to where the cue is as high as its head.
    let s = 0.3;
    let off = 9;
    for (let t = NEAR; t <= FAR + 1e-6; t += 0.01) {
      const d = Math.abs(height(t) - r.cue) + Math.abs(t - 0.3) * 0.004;
      if (d < off) (off = d), (s = t);
    }
    const lift = height(s) - r.cue;
    for (const a of [0.2, 0.28, 0.13, 0.36, 0.5, -0.16, -0.26, -0.4]) {
      const dir = [-Math.cos(a), Math.sin(a), 0];
      const base = [-s * ce + dir[0] * r.neck, dir[1] * r.neck, 0];
      let cost = Math.abs(lift) * 60 + Math.abs(a - 0.2) * 0.4 + (a < 0 ? 0.3 : 0) + (kind === "swan" ? 0.25 : kind === "spider" ? 0.12 : kind === "high" ? 0.1 : 0);
      // It stands on the cloth, all of it.
      for (const [u, v] of [[0.012, 0], [0, r.foot], [0, -r.foot], [-0.045, 0], [-0.12, 0]]) if (top(base[0] - dir[0] * u - dir[1] * v, base[1] - dir[1] * u + dir[0] * v) !== 0) cost += 1.5;
      for (const b of balls) {
        const v = [b[0] - base[0], b[1] - base[1]];
        const along = v[0] * dir[0] + v[1] * dir[1];
        const side = Math.abs(v[0] * dir[1] - v[1] * dir[0]);
        if (along > 0 && along < 1 && side < 0.048) cost += 1; // under the stick
        if (Math.abs(along) < 0.034 && side < r.foot + 0.03) cost += 1.2; // under its feet
        if (Math.hypot(v[0] - dir[0] * 0.9, v[1] - dir[1] * 0.9) < 0.13) cost += 0.8; // under the hand
      }
      if (!best || cost < best.cost) best = { cost, kind, s, dir, base, lift: clamp(lift, -0.009, 0.012) };
    }
  }
  return best;
}

const bar = (r, a, b, m) => {
  const [p, q] = [new THREE.Vector3(...a), new THREE.Vector3(...b)];
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(r, r, p.distanceTo(q), 10), m);
  mesh.position.copy(p).add(q).multiplyScalar(0.5);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), q.sub(p).normalize());
  return mesh;
};
const bead = (r, at, m) => {
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(r, 10, 8), m);
  mesh.position.set(...at);
  return mesh;
};
const tube = (r, pts, m) => new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p))), 28, r, 9), m);

export class Rest {
  constructor() {
    const metal = brass();
    const wood = surface({ key: "stick", rods: 1, shade: `float F = schlick(dot(N, V), .045); col = vec3(.21, .115, .05) * (direct(N, L) * LAMP * mix(.5, 1., SH) + indirect(N, L, .8)) + F * glint(P, reflect(-V, N), .06) * 5. * LAMP;` });
    this.group = new THREE.Group();
    this.group.visible = false;
    this.heads = {};
    for (const [kind, r] of Object.entries(RESTS)) {
      const g = (this.heads[kind] = new THREE.Group());
      if (kind === "cross" || kind === "high") {
        const t = ((kind === "cross" ? 26 : 64) * Math.PI) / 180;
        for (const s of [1, -1]) {
          const [y, z] = [Math.cos(t) * 0.034, Math.sin(t) * 0.034 * s];
          g.add(bar(0.0035, [0, -y, r.at - z], [0, y, r.at + z], metal), bead(0.0046, [0, -y, r.at - z], metal), bead(0.0046, [0, y, r.at + z], metal));
        }
        g.add(bead(0.0068, [0, 0, r.at], metal), bar(0.0055, [-0.05, 0, r.join], [-0.012, 0, r.join], metal), bar(0.005, [-0.014, 0, r.join], [0, 0, r.at], metal));
      } else {
        const top = 0.079;
        g.add(tube(0.004, [[0, -0.068, 0.003], [0, -0.06, 0.03], [0, -0.044, 0.066], [0, -0.03, top], [0, 0, top + 0.001], [0, 0.03, top], [0, 0.044, 0.066], [0, 0.06, 0.03], [0, 0.068, 0.003]], metal));
        for (const s of [1, -1]) g.add(bead(0.0062, [0, 0.068 * s, 0.0055], metal), bar(0.003, [0, 0.057 * s, 0.036], [0, 0, r.at], metal));
        g.add(bar(0.0062, [-0.045, 0, r.at], [0.004, 0, r.at], metal), bar(0.0035, [0, 0, r.at], [0, 0, top], metal));
        if (kind === "spider") for (const y of [-0.034, -0.0115, 0.0115, 0.034]) g.add(bar(0.0028, [0, y, top], [0, y * 1.06, top + 0.018], metal), bead(0.0036, [0, y * 1.06, top + 0.018], metal));
        else {
          g.add(tube(0.004, [[0, 0, top], [0.03, 0, top + 0.016], [0.08, 0, top + 0.022], [0.13, 0, top + 0.019], [0.17, 0, top + 0.0165]], metal));
          for (const s of [1, -1]) g.add(bar(0.003, [0.17, 0, top + 0.0165], [0.17, 0.0125 * s, top + 0.024], metal), bar(0.003, [0.17, 0.0125 * s, top + 0.024], [0.17, 0.0145 * s, top + 0.039], metal), bead(0.0036, [0.17, 0.0145 * s, top + 0.039], metal));
        }
      }
      g.visible = false;
      this.group.add(g);
    }
    // One metre of stick, thicker toward the butt.
    this.stick = new THREE.Mesh(new THREE.CylinderGeometry(0.0066, 0.0128, 1, 14).translate(0, -0.5, 0).rotateZ(-Math.PI / 2), wood);
    this.cap = new THREE.Mesh(new THREE.CylinderGeometry(0.0134, 0.0134, 0.02, 14).rotateZ(-Math.PI / 2), surface({ key: "cap", rods: 0, shade: "col = vec3(.012) * (direct(N, L) * LAMP + indirect(N, L, .8)) + schlick(dot(N, V), .04) * glint(P, reflect(-V, N), .3) * LAMP;" }));
    this.group.add(this.stick, this.cap);
    this.m = new THREE.Matrix4();
  }

  /**
   * Put it somewhere.
   * @param {string} kind
   * @param {THREE.Vector3} joint  where the stick meets the head
   * @param {THREE.Vector3} way    unit vector from the butt to the head
   * @param {number} length        of the stick
   */
  lay(kind, joint, way, length) {
    for (const k in this.heads) this.heads[k].visible = k === kind;
    const flat = new THREE.Vector3(way.x, way.y, 0);
    // The arch stands upright as long as the stick is near level.
    const tilt = Math.min(1, Math.max(0, (Math.abs(way.z) - 0.2) / 0.3));
    const X = (flat.lengthSq() < 1e-6 ? way.clone() : flat.normalize().lerp(way, tilt)).normalize();
    const Y = new THREE.Vector3(0, 0, 1).cross(X);
    if (Y.lengthSq() < 1e-6) Y.set(0, 1, 0);
    Y.normalize();
    const Z = new THREE.Vector3().crossVectors(X, Y);
    const head = this.heads[kind];
    head.quaternion.setFromRotationMatrix(this.m.makeBasis(X, Y, Z));
    head.position.copy(joint).addScaledVector(Z, -RESTS[kind].join);
    this.stick.position.copy(joint).addScaledVector(way, -0.03);
    this.stick.quaternion.setFromUnitVectors(new THREE.Vector3(1, 0, 0), way);
    this.stick.scale.set(length - 0.03, 1, 1);
    this.cap.position.copy(joint).addScaledVector(way, -length);
    this.cap.quaternion.copy(this.stick.quaternion);
  }
}
