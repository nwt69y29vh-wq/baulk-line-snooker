/**
 * main.js: start-up and the frame loop.
 */
import { View } from "./render/scene.js";
import { loadCrowd } from "./render/crowd.js";
import { Sound } from "./audio.js";
import { Game } from "./game.js";
import { UI } from "./ui.js";
import { bindInput } from "./input.js";
import { loadSettings } from "./settings.js";

const boot = document.getElementById("boot");
const menu = document.getElementById("menu");

/** @param {object[]|null} people  the crowd's pictures, unless they are late */
function start(people) {
  const settings = loadSettings();
  const canvas = document.getElementById("table");
  let view;
  try {
    view = new View(canvas, people);
  } catch (err) {
    console.error(err);
    document.getElementById("boot-msg").textContent = "This device could not start 3D graphics. Try another browser.";
    return;
  }
  const sound = new Sound();
  const game = new Game(view, sound, settings);
  const ui = new UI(game, view, sound, settings);
  game.ui = ui;
  view.setQuality(settings.quality);
  game.quit();
  if (!people) crowd.then((p) => view.meet(p));
  bindInput({ canvas, game, view, ui, sound });
  ui.refresh();

  const { rig } = view;
  // Turning the phone also moves the space kept clear for its camera, and that
  // can settle a moment later than the size does.
  const turned = () => {
    for (const ms of [0, 250, 1000]) setTimeout(() => ui.layoutMargins(), ms);
  };
  addEventListener("resize", turned);
  ui.layoutMargins();
  addEventListener("visibilitychange", () => {
    if (document.hidden) game.save();
    last = performance.now();
  });
  canvas.addEventListener("webglcontextlost", (e) => {
    e.preventDefault();
    game.save();
  });
  canvas.addEventListener("webglcontextrestored", () => location.reload());

  let last = performance.now();
  let first = true;
  const loop = (now) => {
    requestAnimationFrame(loop);
    const raw = now - last;
    last = now;
    if (view.fit()) turned();
    // Real time, even on a slow phone: balls must never run in slow motion.
    const dt = Math.min(0.125, Math.max(0, raw / 1000));
    if (game.state === "over") rig.spin = Math.sin(now * 0.00006) * 0.55;
    game.tick(dt);
    // Nothing of the table shows behind the main menu, so nothing is drawn.
    if (first || menu.hidden) {
      const moving = first ? (rig.snap(), true) : rig.update(dt);
      const lively = view.animate(dt);
      if (moving || lively || view.dirty) {
        view.render();
        if (!first) view.watchFrame(raw);
      }
    }
    if (first) {
      first = false;
      boot.classList.add("gone");
      setTimeout(() => boot.remove(), 600);
    }
  };
  requestAnimationFrame(loop);
  // The players come in once everything else is running.
  setTimeout(() => view.invite().catch((e) => console.warn("No players:", e)), 700);

  // For tests and tinkering from the console.
  window.snooker = { game, view, ui, sound };
}

// The boards and screens in the arena are painted with the game's own font, and
// the audience arrives as pictures. Wait a moment for both, but not for ever.
const font = Promise.all(["600", "800"].map((w) => document.fonts?.load?.(`${w} 40px "Barlow Condensed"`)));
const crowd = loadCrowd();
const late = new Promise((r) => setTimeout(r, 3000, null));
Promise.race([Promise.all([crowd, font.catch(() => null)]).then(([p]) => p), late]).then(start);

// Offline support when hosted as an installable app.
if ("serviceWorker" in navigator && window.isSecureContext && window.top === window) {
  navigator.serviceWorker.register("sw.js").catch(() => {});
}
