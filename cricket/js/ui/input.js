/**
 * input.js: reads swipes. A swipe is taken as soon as it is clear, not when the
 * finger lifts, so that timing depends on when you play and not on how long you
 * hold on. It gives the angle of the finger on the screen (0 up, 90 right);
 * main.js knows what that means on the field. Length and speed are power.
 */
import { clamp } from "../core/vec.js";

const REACH = { short: 0.17, normal: 0.24, long: 0.33 };

export class Swipe {
  /**
   * @param {HTMLElement} area   where fingers land
   * @param {HTMLCanvasElement} ink  drawn over the picture
   * @param {object} on  { swipe(az, power), tap(), ready(): boolean, up(power): boolean }
   */
  constructor(area, ink, settings, on) {
    Object.assign(this, { area, ink, settings, on });
    this.g = ink.getContext("2d");
    this.pts = [];
    this.id = null;
    this.ghost = null;
    area.addEventListener("pointerdown", (e) => this.down(e));
    area.addEventListener("pointermove", (e) => this.move(e));
    for (const n of ["pointerup", "pointercancel"]) area.addEventListener(n, (e) => this.up(e));
    // Phones may start scrolling or zooming on a drag otherwise.
    for (const n of ["touchstart", "touchmove"]) area.addEventListener(n, (e) => e.preventDefault(), { passive: false });
  }
  size() {
    const r = this.area.getBoundingClientRect();
    this.w = r.width;
    this.h = r.height;
    this.left = r.left;
    this.top = r.top;
    const d = Math.min(2, devicePixelRatio || 1);
    this.ink.width = r.width * d;
    this.ink.height = r.height * d;
    this.g.setTransform(d, 0, 0, d, 0, 0);
  }
  down(e) {
    if (this.id !== null) return;
    this.id = e.pointerId;
    this.used = false;
    this.pts = [this.point(e)];
    this.area.setPointerCapture?.(e.pointerId);
  }
  point(e) {
    return { x: e.clientX - this.left, y: e.clientY - this.top, t: performance.now() };
  }
  move(e) {
    if (e.pointerId !== this.id) return;
    // Every sample the screen took, not just one a frame.
    const all = e.getCoalescedEvents?.() || [];
    for (const q of all.length ? all : [e]) this.pts.push({ ...this.point(q), t: performance.now() });
    if (this.pts.length > 160) this.pts.splice(1, 40);
    if (!this.used && this.on.ready()) {
      const s = this.read();
      // Clear enough: long, or begun a moment ago and on its way.
      if (s.len > this.full * 1.02 || (s.len > this.h * 0.075 && s.time > 0.15)) this.fire(s);
    }
  }
  up(e) {
    if (e.pointerId !== this.id) return;
    this.id = null;
    if (!this.used) {
      const s = this.read();
      if (s.len > this.h * 0.026) this.on.ready() ? this.fire(s) : this.on.early?.();
      else this.on.tap(e);
    }
    this.pts = [];
  }
  get full() {
    return this.h * (REACH[this.settings.reach] || REACH.normal);
  }
  /** What the swipe says so far. */
  read() {
    const P = this.pts;
    const end = P[P.length - 1];
    // Ignore a finger resting before it moves.
    let i = 0;
    while (i < P.length - 2 && Math.hypot(P[i + 1].x - P[0].x, P[i + 1].y - P[0].y) < 6) i++;
    // Only the last stretch counts: a circle before the swipe is just a wind-up.
    while (i < P.length - 2 && end.t - P[i].t > 420) i++;
    const a = P[i];
    const [dx, dy] = [end.x - a.x, end.y - a.y];
    const len = Math.hypot(dx, dy);
    const time = Math.max(0.03, (end.t - a.t) / 1000);
    const pace = len / time / this.h; // screen heights a second
    const power = clamp(0.62 * Math.min(1.12, len / this.full) + 0.38 * Math.min(1.12, pace / 1.55));
    return { az: (Math.atan2(dx, -dy) * 180) / Math.PI, power, len, time, a, end };
  }
  fire(s) {
    this.used = true;
    this.ghost = { ...s, born: performance.now() };
    this.on.swipe(s.az, s.power);
  }
  clear() {
    this.g.clearRect(0, 0, this.w, this.h);
    this.drawn = false;
  }
  /** The guide: an arrow from where you began, and an arc of power. */
  draw(now) {
    const live = this.id !== null && !this.used && this.pts.length > 1 && this.on.ready();
    const g = this.g;
    const old = this.ghost && now - this.ghost.born < 420;
    if (!this.settings.meter || (!live && !old)) {
      if (this.drawn) this.clear();
      return;
    }
    this.clear();
    this.drawn = true;
    const s = live ? this.read() : this.ghost;
    if (s.len < 10) return;
    const fade = live ? 1 : 1 - (now - this.ghost.born) / 420;
    const css = getComputedStyle(document.documentElement);
    const air = this.on.up(s.power);
    const col = air ? css.getPropertyValue("--trim") : "#ffffff";
    const { a, end } = s;
    const th = Math.atan2(end.y - a.y, end.x - a.x);
    g.globalAlpha = fade;
    g.lineCap = "round";
    g.shadowColor = "#0009";
    g.shadowBlur = 8;
    // trail
    const grd = g.createLinearGradient(a.x, a.y, end.x, end.y);
    grd.addColorStop(0, "#ffffff00");
    grd.addColorStop(1, col);
    g.strokeStyle = grd;
    g.lineWidth = 7;
    g.beginPath();
    g.moveTo(a.x, a.y);
    g.lineTo(end.x, end.y);
    g.stroke();
    g.fillStyle = col;
    g.beginPath();
    g.moveTo(end.x + Math.cos(th) * 20, end.y + Math.sin(th) * 20);
    g.lineTo(end.x + Math.cos(th + 2.4) * 15, end.y + Math.sin(th + 2.4) * 15);
    g.lineTo(end.x + Math.cos(th - 2.4) * 15, end.y + Math.sin(th - 2.4) * 15);
    g.fill();
    // power
    const r = 34;
    g.lineWidth = 7;
    g.strokeStyle = "#ffffff55";
    g.beginPath();
    g.arc(a.x, a.y, r, th + Math.PI * 0.35, th + Math.PI * 1.65);
    g.stroke();
    g.strokeStyle = col;
    g.beginPath();
    g.arc(a.x, a.y, r, th + Math.PI * 0.35, th + Math.PI * (0.35 + 1.3 * s.power));
    g.stroke();
    g.shadowBlur = 5;
    g.fillStyle = "#fff";
    g.font = "800 15px Archivo, sans-serif";
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText(Math.round(s.power * 100), a.x, a.y + 1);
    g.globalAlpha = 1;
    g.shadowBlur = 0;
  }
}
