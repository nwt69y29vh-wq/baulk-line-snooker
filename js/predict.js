/**
 * predict.js: what the aim guide shows. It plays the current stroke on a copy
 * of the table with the real physics, so squirt, swerve, throw, side, screw
 * and cushions are all in the lines you see.
 *
 * The work is split up. Everything as far as the first contact is done at once
 * (the referee needs to know which ball is being aimed at); the rest runs in
 * short slices so a full-pack smash never holds up a frame.
 */
import { Sim, POTTED, FALLING, REST, BED } from "./physics/engine.js";
import { BALL, BALL_COUNT, TABLE, strokeSpeed } from "./config.js";
import { POCKETS, cushionDistance, pocketAt } from "./physics/geometry.js";

const GAP = 0.022; // metres between recorded points
/**
 * How far each path is followed, in metres. The aim guide shows the white as
 * far as the first contact (or the first cushion, if that comes sooner). From
 * there it shows the object ball until it reaches a pocket, a cushion or
 * another ball, and the white for AFTER metres or until its first cushion or
 * ball. It never shows a rebound. "all" plays the stroke to the end; the
 * cameras and the tests use it.
 */
export const AFTER = 1.7;
const REACH = {
  off: { cue: 0, rails: 1, object: 0, after: 0 },
  line: { cue: 4, rails: 1, object: 0, after: 0 },
  short: { cue: 4, rails: 1, object: 0.42, after: 0.38 },
  both: { cue: 4, rails: 1, object: 9, after: AFTER },
  all: { cue: 9, rails: 3, object: 7, after: 7 },
};
const SETOFF = 0.005; // metres; less than this and the ball has not left yet
const CLUSTER = 0.015; // metres the white goes before a touch counts as a new contact
const MOUTH = 0.17; // a cushion this close to a pocket is one of its jaws

/**
 * Straight on from (x, y): where a ball with nothing to slow it would meet a
 * pocket, a cushion or another ball.
 */
function ahead(balls, id, x, y, ux, uy) {
  const { R } = BALL;
  let most = 5;
  for (const b of balls) {
    if (b.id === id || b.state >= FALLING) continue;
    const dx = b.x - x;
    const dy = b.y - y;
    const along = dx * ux + dy * uy;
    const off2 = dx * dx + dy * dy - along * along;
    if (along > 0 && off2 < 4 * R * R) most = Math.min(most, Math.max(0, along - Math.sqrt(4 * R * R - off2)));
  }
  let t = 0;
  while (t < most) {
    const px = x + ux * t;
    const py = y + uy * t;
    if (pocketAt(px, py)) break;
    const gap = cushionDistance(px, py).d - R;
    if (gap < 1e-4) break;
    // Close to the edge, look often enough not to step over a pocket.
    const edge = Math.min(TABLE.HL - Math.abs(px), TABLE.HW - Math.abs(py));
    t += Math.min(gap, edge < 0.08 ? 0.01 : 0.1);
  }
  t = Math.min(t, most);
  return { x: x + ux * t, y: y + uy * t };
}

class Path {
  constructor(id, b) {
    this.id = id;
    this.points = [{ x: b.x, y: b.y }];
    this.length = 0;
  }
  add(x, y, gap) {
    const p = this.points[this.points.length - 1];
    const d = Math.hypot(x - p.x, y - p.y);
    if (d < gap) return;
    this.points.push({ x, y });
    this.length += d;
  }
}

/** Where a ball was at a moment inside the last step. A step can end a little
 *  after a collision, with the ball already on its way again. */
class Before {
  read(b, time) {
    this.x = b.x;
    this.y = b.y;
    this.vx = b.vx;
    this.vy = b.vy;
    this.time = time;
  }
  at(t) {
    const k = Math.max(0, t - this.time);
    return { x: this.x + this.vx * k, y: this.y + this.vy * k };
  }
}

export class Predictor {
  constructor() {
    this.was = Array.from({ length: BALL_COUNT }, () => new Before());
    this.sim = new Sim();
    this.done = true;
    this.out = null;
  }

  /**
   * Start a new prediction and run it to the first contact.
   * @param {Sim} sim     the real table
   * @param {object} shot { angle, power, side, height, elev } with a resolved cue
   * @param {string} level "off", "line" (white only), "short" (a little beyond the
   *   contact), "both" (as far as the next thing each ball meets) or "all"
   * @returns the live result, which gains detail as run() is called:
   *   cue        points from the cue ball to the first contact
   *   ghost      cue ball centre at that contact
   *   firstHit   id of the ball struck first, or null
   *   object     path of that ball, as far as it will roll before it meets
   *              something; tail: straight on from there, if it stops short;
   *              pot: the pocket it goes into, or null
   *   after      path of the cue ball from the contact
   *   and with "all": others, paths of any other balls set moving; rest, where
   *   the cue ball stops; inOff, if it goes down; potted, [{ id, pocket }]
   */
  start(sim, shot, level) {
    const s = this.sim.copyFrom(sim);
    const c = s.balls[0];
    const reach = REACH[level];
    this.reach = reach;
    s.strike(shot.angle, strokeSpeed(shot.power, shot.height), shot.side, shot.height, shot.elev);
    const line = new Path(0, c);
    const out = (this.out = {
      level,
      cue: line.points,
      ghost: null,
      hit: null,
      firstHit: null,
      object: null,
      tail: null,
      short: false,
      pot: null,
      after: null,
      others: [],
      rest: null,
      inOff: null,
      potted: [],
    });
    this.done = true;
    let drawing = true;
    let ev = 0;
    let rails = 0;
    const was = this.was[0];
    for (let n = 0; n < 6000 && s.moving && !s.cueContact; n++) {
      was.read(c, s.time);
      s.step();
      if (c.state >= FALLING) break;
      for (; ev < s.events.length; ev++) {
        if (s.events[ev].type !== "cushion" || !drawing) continue;
        const q = was.at(s.events[ev].t);
        line.add(q.x, q.y, 1e-4);
        if (++rails >= reach.rails) drawing = false;
      }
      if (drawing && !s.cueContact) line.add(c.x, c.y, 0.03);
      if (line.length > reach.cue) drawing = false;
      if (!drawing && rails > 4) break;
      if (c.state === BED && c.vx === 0 && c.vy === 0) break;
    }
    if (c.state >= FALLING && drawing) out.inOff = c.pocket;
    if (!s.cueContact) {
      if (drawing) line.add(c.x, c.y, 1e-4);
      if (drawing && level === "all" && c.state === REST) out.rest = { x: c.x, y: c.y };
      return out;
    }
    const hit = s.events.find((e) => e.type === "ball" && (e.a === 0 || e.b === 0));
    if (!hit) return out;
    out.firstHit = hit.a === 0 ? hit.b : hit.a;
    if (!drawing || level === "off") return out;

    out.hit = out.firstHit;
    out.ghost = was.at(hit.t);
    line.add(out.ghost.x, out.ghost.y, 1e-5);
    this.object = new Path(out.hit, sim.balls[out.hit]);
    out.object = this.object.points;
    this.paths = [];
    this.paths[out.hit] = this.object;
    if (reach.after) {
      this.paths[0] = new Path(0, out.ghost);
      out.after = this.paths[0].points;
    }
    this.jaw = null; // when the object ball touched a jaw and may yet go in
    this.ev = s.events.length;
    this.done = !reach.object;
    this.steps = 0;
    this.parted = !reach.after || level === "all"; // the white's line is done
    this.finished = false; // nothing more to find out about the object ball
    this.ended = false; // its first leg is over
    this.clean = null; // did it drop without touching anything?
    return out;
  }

  /**
   * Carry on for up to `budget` milliseconds.
   * @returns true if anything was added
   */
  run(budget) {
    if (this.done) return false;
    const { sim: s, out, reach, paths } = this;
    const until = performance.now() + budget;
    const all = out.level === "all";
    for (let n = 0; ; n++) {
      if ((n & 15) === 15 && performance.now() > until) {
        if (!all && !this.finished) this._tail(false);
        return true;
      }
      if (++this.steps > 9000) break;
      for (let i = 0; i < BALL_COUNT; i++) this.was[i].read(s.balls[i], s.time);
      const going = s.step() > 0 && s.moving;
      for (; this.ev < s.events.length; this.ev++) {
        const e = s.events[this.ev];
        // Corners of a path belong exactly where the ball met something.
        if (e.type === "cushion" || e.type === "ball") {
          for (const id of [e.a, e.b]) {
            if (id < 0) continue;
            const at = this.was[id].at(e.t);
            this._mark(id, 1e-3, at);
            if (id === 0 && !this.parted) this._part(e);
            if (!all && id === out.hit) this._met(e, at);
          }
        } else if (all && e.type === "pot") {
          const pocket = s.balls[e.a].pocket;
          out.potted.push({ id: e.a, pocket });
          if (e.a === 0) out.inOff = pocket;
        }
      }
      if (!going) break; // but not before noting what the last step brought
      for (let i = 0; i < BALL_COUNT; i++) {
        const st = s.balls[i].state;
        if (st !== REST && st < POTTED) this._mark(i, GAP);
      }
      if (all) continue;
      const c = s.balls[0];
      if (c.state === REST || c.state >= FALLING || paths[0]?.length >= reach.after - 1e-6) this.parted = true;
      if (!this.finished && this._over(s.balls[out.hit])) {
        this.finished = true;
        this._tail(true);
      }
      if (this.finished && this.parted) break;
    }
    this.done = true;
    if (!all) {
      if (!this.finished) this._tail(true);
      return true;
    }
    for (let i = 0; i < BALL_COUNT; i++) if (paths[i] && s.balls[i].state < POTTED) this._mark(i, 1e-3);
    const c = s.balls[0];
    if (all && c.state === REST) out.rest = { x: c.x, y: c.y };
    return true;
  }

  /** The object ball has touched something: that is where its line ends,
   *  unless it was the jaw of a pocket and the ball still drops. */
  _met(e, at) {
    if (this.ended || this.finished) return;
    if (e.type === "ball") {
      // Brushing a ball it was already touching happens before it has gone
      // anywhere: show where it goes from there.
      if (this.object.length < SETOFF) return;
      // The same if the white catches it up but does not turn it.
      if ((e.a === 0 || e.b === 0) && this._turned(this.out.hit) < 0.1) return;
    }
    this.ended = true;
    const near = e.type === "cushion" && POCKETS.find((p) => Math.hypot(p.x - at.x, p.y - at.y) < MOUTH);
    if (near) this.jaw = { pocket: near, until: this.sim.time + 1.5 };
  }

  /** The white has met something: that is where its line ends. */
  _part(e) {
    if (e.type === "ball") {
      // In a tight cluster several touches make one collision, and following
      // through it may catch the object ball again without being turned.
      if (this.paths[0].length < CLUSTER) return;
      if ((e.a === this.out.hit || e.b === this.out.hit) && this._turned(0) < 0.1) return;
    }
    this.parted = true;
  }

  /** How far the last step turned a ball, in radians. */
  _turned(id) {
    const [w, b] = [this.was[id], this.sim.balls[id]];
    return Math.abs(Math.atan2(w.vx * b.vy - w.vy * b.vx, w.vx * b.vx + w.vy * b.vy));
  }

  /** Is there nothing more to find out about the object ball? */
  _over(b) {
    const { jaw } = this;
    if (b.state >= FALLING) {
      if (!this.ended) this.object.add(b.x, b.y, 1e-4);
      this.clean ??= !this.ended; // or by way of the jaws
      this.ended = true;
      // Over the edge is not down yet: a hard one can still jump out.
      if (b.state === FALLING && b.z > -BALL.R) return false;
      this.out.pot = b.pocket ?? pocketAt(b.x, b.y);
      if (!this.clean && this.out.pot) {
        // In off the jaws: straight to the drop, without the rattle.
        const { x, y, r } = this.out.pot;
        const q = this.object.points[this.object.points.length - 1];
        const d = Math.hypot(x - q.x, y - q.y);
        const k = Math.max(0, d - r * 0.6) / d;
        this.object.add(q.x + (x - q.x) * k, q.y + (y - q.y) * k, 1e-3);
      }
      return true;
    }
    if (b.state === REST) return true;
    if (this.out.level === "short" && this.object.length >= this.reach.object - 1e-6) return true;
    if (!this.ended) return false;
    return !jaw || this.sim.time > jaw.until || Math.hypot(b.x - jaw.pocket.x, b.y - jaw.pocket.y) > MOUTH + 0.03;
  }

  /** Carry the line on to where the ball is heading, if it is not there yet:
   *  because it runs out of pace, or because there is more still to work out. */
  _tail(finished) {
    const { out, object, sim: s } = this;
    out.tail = null;
    out.short = false;
    if (this.ended || out.level === "short") return;
    const pts = object.points;
    const b = s.balls[out.hit];
    if (Math.hypot(b.x - pts[pts.length - 1].x, b.y - pts[pts.length - 1].y) > 1e-3) object.add(b.x, b.y, 1e-3);
    if (pts.length < 2) return;
    const q = pts[pts.length - 1];
    // The way it was going last.
    let i = pts.length - 2;
    while (i > 0 && Math.hypot(q.x - pts[i].x, q.y - pts[i].y) < 0.012) i--;
    const l = Math.hypot(q.x - pts[i].x, q.y - pts[i].y);
    if (l < 1e-4) return;
    const end = ahead(s.balls, out.hit, q.x, q.y, (q.x - pts[i].x) / l, (q.y - pts[i].y) / l);
    if (Math.hypot(end.x - q.x, end.y - q.y) < 2e-3) return;
    out.tail = [q, end];
    out.short = finished;
  }

  _mark(id, gap, at = this.sim.balls[id]) {
    const { sim: s, out, reach } = this;
    if ((this.ended || this.finished) && id === out.hit) return;
    if (id === 0 && this.parted && out.level !== "all") return;
    const b = at;
    let p = this.paths[id];
    if (!p) {
      if (out.level !== "all") return;
      p = this.paths[id] = new Path(id, this.was[id]);
      out.others.push(p);
    }
    const left = (id === 0 && out.hit !== 0 ? reach.after : reach.object) - p.length;
    if (left <= 0) return;
    const q = p.points[p.points.length - 1];
    const d = Math.hypot(b.x - q.x, b.y - q.y);
    const k = d > left ? left / d : 1; // stop exactly at the limit
    // Closer together at first, where screw or follow bends the white's path.
    if (id === 0 && gap === GAP && p.length < 0.25) gap = 0.007;
    p.add(q.x + (b.x - q.x) * k, q.y + (b.y - q.y) * k, k < 1 ? 0 : gap);
  }
}

const shared = new Predictor();
/** One-off prediction, run to the end. */
export function predict(sim, shot, level) {
  const out = shared.start(sim, shot, level);
  shared.run(Infinity);
  return out;
}
