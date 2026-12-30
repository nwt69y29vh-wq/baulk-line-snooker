/**
 * input.js: touch, mouse and keyboard on the table itself.
 */
import { POOL } from "./which.js";
import { BALL, TABLE } from "./config.js";
import { pocketAt, POCKETS } from "./physics/geometry.js";

const TAP_PX = 9;
const DEG = Math.PI / 180;

export function bindInput({ canvas, game, view, ui, sound }) {
  const { rig } = view;
  const pts = new Map();
  let mode = null; // aim | look | ball | orbit | pinch | wait
  let held = -1;
  let start = null;
  let spread = 0;
  let mid = null;

  /** Nearest ball to a screen position, within a finger's width. */
  const ballAt = (x, y, reach = 30, only = null) => {
    let best = null;
    for (const b of game.sim.balls) {
      if (!b.onTable || (only !== null && b.id !== only)) continue;
      const p = view.project(b.x, b.y);
      if (!p.front) continue;
      const d = Math.hypot(p.x - x, p.y - y) - p.ppm * BALL.R;
      if (d < reach && (!best || d < best.d)) best = { id: b.id, d };
    }
    return best ? best.id : -1;
  };

  /** 8-ball: the pocket under a finger, or -1. */
  const pocketNear = (x, y) => {
    if (!POOL || !game.frame?.mustCall) return -1;
    let best = { id: -1, d: 30 };
    for (const q of POCKETS) {
      const p = view.project(q.x, q.y);
      const d = Math.hypot(p.x - x, p.y - y);
      if (p.front && d < best.d) best = { id: q.id, d };
    }
    return best.id;
  };

  window.addEventListener("pointerdown", () => game.hurry(), true);
  canvas.addEventListener("pointerdown", (e) => {
    sound.unlock();
    canvas.setPointerCapture?.(e.pointerId);
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (game.state === "menu" || game.paused) return;
    if (pts.size === 2) {
      const [a, b] = [...pts.values()];
      spread = Math.hypot(a.x - b.x, a.y - b.y);
      mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      mode = "pinch";
      game.fast = false;
      return;
    }
    if (pts.size > 2) return;
    start = { x: e.clientX, y: e.clientY, t: performance.now(), px: e.clientX, py: e.clientY };
    held = -1;
    if (game.state === "run") {
      mode = "wait";
      game.fast = true;
      return;
    }
    mode = null;
    if (game.state === "aim") {
      if (game.practice?.editing) held = ballAt(e.clientX, e.clientY, 34);
      else if (game.inHand) held = ballAt(e.clientX, e.clientY, 34, 0);
      if (held >= 0) {
        mode = "ball";
        rig.still = true;
      }
    }
  });

  canvas.addEventListener("pointermove", (e) => {
    const p = pts.get(e.pointerId);
    if (!p) return;
    const dx = e.clientX - p.x;
    const dy = e.clientY - p.y;
    p.x = e.clientX;
    p.y = e.clientY;
    if (mode === "pinch" && pts.size === 2) {
      const [a, b] = [...pts.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      if (d > 10 && spread > 10) rig.zoom(spread / d);
      if (rig.view === "free") pan(m.x - mid.x, m.y - mid.y);
      spread = d;
      mid = m;
      return;
    }
    if (!start || pts.size > 1 || mode === "wait") return;
    if (mode === "ball") {
      const q = view.pick(e.clientX, e.clientY);
      if (q) game.moveBall(held, q.x, q.y);
      return;
    }
    if (!mode) {
      const mx = e.clientX - start.x;
      const my = e.clientY - start.y;
      if (Math.hypot(mx, my) < TAP_PX) return;
      if (rig.view === "free") mode = "orbit";
      else if (rig.view === "top") mode = "aim";
      // Lock to one job so that aiming never tilts the camera.
      else mode = Math.abs(mx) > Math.abs(my) * 0.8 ? "aim" : "look";
      return;
    }
    if (mode === "orbit" || mode === "look") rig.drag(dx, dy);
    else if (mode === "aim") aimDrag(e.clientX - dx, e.clientY - dy, e.clientX, e.clientY);
  });

  /** Turn the cue by dragging: round the cue ball from above, or sideways. */
  function aimDrag(x0, y0, x1, y1) {
    let turn;
    if (rig.view === "top") {
      const c = view.project(game.sim.balls[0].x, game.sim.balls[0].y);
      const a = Math.atan2(y0 - c.y, x0 - c.x);
      const b = Math.atan2(y1 - c.y, x1 - c.x);
      // Close to the ball a small move would swing wildly, so soften it.
      const near = Math.min(1, Math.hypot(x1 - c.x, y1 - c.y) / 70);
      turn = -Math.atan2(Math.sin(b - a), Math.cos(b - a)) * near;
    } else {
      const fov = 2 * Math.atan(Math.tan((view.camera.fov * DEG) / 2) * view.camera.aspect);
      turn = ((x1 - x0) / view.w) * fov * 0.9 * (game.settings.invert ? -1 : 1);
    }
    game.turnAim(turn * ui.dragSpeed * game.settings.sensitivity);
  }

  function pan(dx, dy) {
    const o = rig.orbit;
    const k = o.dist * 0.0016;
    const s = Math.sin(o.az);
    const c = Math.cos(o.az);
    o.x += (dx * -s + dy * -c) * -k;
    o.y += (dx * c + dy * -s) * -k;
    o.x = Math.max(-TABLE.HL, Math.min(TABLE.HL, o.x));
    o.y = Math.max(-TABLE.HW, Math.min(TABLE.HW, o.y));
  }

  const finish = (e) => {
    const p = pts.get(e.pointerId);
    pts.delete(e.pointerId);
    game.fast = false;
    if (mode === "ball" && held > 0 && game.practice?.editing) {
      const q = view.pick(e.clientX, e.clientY);
      if (q && (pocketAt(q.x, q.y) || Math.abs(q.x) > TABLE.HL + 0.05 || Math.abs(q.y) > TABLE.HW + 0.05)) game.removeBall(held);
    }
    const tapped = p && start && !mode && e.type === "pointerup" && performance.now() - start.t < 400;
    if (tapped && game.state === "aim" && !game.practice?.editing) {
      const id = ballAt(e.clientX, e.clientY, 22);
      const pocket = pocketNear(e.clientX, e.clientY);
      if (pocket >= 0) game.namePocket(pocket);
      else if (id > 0 && game.settings.tapAim) game.aimAt(game.sim.balls[id].x, game.sim.balls[id].y);
      else if (rig.view === "top" && game.settings.tapAim) {
        const q = view.pick(e.clientX, e.clientY);
        if (q) game.aimAt(q.x, q.y);
      } else if (ui.open) ui.closePanels();
    }
    if (mode === "ball") rig.still = false;
    if (pts.size === 0) {
      mode = null;
      start = null;
      held = -1;
    }
  };
  canvas.addEventListener("pointerup", finish);
  canvas.addEventListener("pointercancel", finish);
  canvas.addEventListener("contextmenu", (e) => e.preventDefault());
  canvas.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      rig.zoom(Math.exp(e.deltaY * 0.0012));
    },
    { passive: false }
  );
  // Stop iOS from zooming or bouncing the page.
  for (const t of ["gesturestart", "dblclick"]) document.addEventListener(t, (e) => e.preventDefault());

  window.addEventListener("keydown", (e) => {
    if (e.target.matches?.("input, #dial, #meter, #tip-ball, #elev-in")) {
      if (e.key !== " " && e.key !== "Escape") return;
    }
    if (e.key === "Escape") {
      for (const id of ["help", "settings"]) {
        const el = document.getElementById(id);
        if (!el.hidden) return void (el.hidden = true);
      }
      return ui.pause(!game.paused);
    }
    if (!game.canAim) return;
    const k = e.key.toLowerCase();
    const a = game.aim;
    const step = e.shiftKey ? 1 : 0.05;
    if (k === "arrowleft") ui.fineTurn(-step);
    else if (k === "arrowright") ui.fineTurn(step);
    else if (k === "arrowup") game.setPower(a.power + (e.shiftKey ? 0.05 : 0.01));
    else if (k === "arrowdown") game.setPower(a.power - (e.shiftKey ? 0.05 : 0.01));
    else if (k === "w") game.setTip(a.side, a.height + 0.05);
    else if (k === "s") game.setTip(a.side, a.height - 0.05);
    else if (k === "a") game.setTip(a.side - 0.05, a.height);
    else if (k === "d") game.setTip(a.side + 0.05, a.height);
    else if (k === "x") game.setTip(0, 0);
    else if (k === "c") ui.nextView();
    else if (k === " " && !e.repeat && !(e.target.closest?.("button") && e.target.id !== "strike")) {
      sound.unlock();
      game.shoot();
    } else return;
    e.preventDefault();
  });
}
