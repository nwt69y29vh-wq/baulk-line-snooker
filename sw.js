/**
 * sw.js: offline support. Serves from the network when it can, so updates
 * arrive straight away, and from the cache when it cannot.
 */
const CACHE = "baulk-line-v11";
const FILES = [
  "./",
  "index.html",
  "css/style.css",
  "manifest.webmanifest",
  "vendor/three.min.js",
  "js/main.js",
  "js/which.js",
  "js/config.js",
  "js/settings.js",
  "js/game.js",
  "js/replay.js",
  "js/cast.js",
  "js/lobby.js",
  "js/net/online.js",
  "js/net/link.js",
  "js/net/mqtt.js",
  "js/stroke.js",
  "js/rules.js",
  "js/rules8.js",
  "js/ai.js",
  "js/ai8.js",
  "js/pool.js",
  "js/predict.js",
  "js/input.js",
  "js/ui.js",
  "js/ui8.js",
  "js/audio.js",
  "js/acoustics.js",
  "js/sounds-data.js",
  "js/options.js",
  "js/wear.js",
  "js/physics/engine.js",
  "js/physics/geometry.js",
  "js/physics/rack.js",
  "js/physics/cue.js",
  "js/render/scene.js",
  "js/render/arms.js",
  "js/render/hands.js",
  "js/render/hands-data.js",
  "js/render/player.js",
  "js/render/player-data.js",
  "js/render/stance.js",
  "js/render/walk.js",
  "js/render/hair.js",
  "js/render/locks.js",
  "js/render/lie.js",
  "js/render/company.js",
  "js/render/rest.js",
  "js/render/marks.js",
  "js/render/venue.js",
  "js/render/boards.js",
  "js/render/arena.js",
  "js/render/crowd.js",
  "js/render/lighting.js",
  "js/render/effects.js",
  "js/render/table.js",
  "js/render/table8.js",
  "js/render/balls.js",
  "js/render/guides.js",
  "js/render/camera.js",
  "js/render/textures.js",
  "fonts/barlow-latin-400-normal.woff2",
  "fonts/barlow-latin-500-normal.woff2",
  "fonts/barlow-condensed-latin-500-normal.woff2",
  "fonts/barlow-condensed-latin-600-normal.woff2",
  "fonts/barlow-condensed-latin-700-normal.woff2",
  "fonts/barlow-condensed-latin-800-normal.woff2",
  "fonts/barlow-condensed-latin-800-italic.woff2",
  "fonts/open-sans-latin-600-normal.woff2",
  "fonts/open-sans-latin-700-normal.woff2",
  "img/crowd.webp",
  "img/crowd-light.webp",
  "img/face-young.webp",
  "img/face-middle.webp",
  "img/face-old.webp",
  "img/hall.webp",
  "img/snooker-resume.webp",
  "img/snooker-ai.webp",
  "img/snooker-online.webp",
  "img/snooker-two.webp",
  "img/snooker-practice.webp",
  "img/snooker-game.webp",
  "img/pool-resume.webp",
  "img/pool-ai.webp",
  "img/pool-online.webp",
  "img/pool-two.webp",
  "img/pool-practice.webp",
  "img/pool-game.webp",
  "icons/icon-180.png",
  "icons/icon-192.png",
  "icons/icon-512.png",
  "icons/icon-maskable-512.png",
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: "reload" })))).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("baulk-line-") && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET" || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(
    // Ask the site itself, not the browser's own store, so that an update
    // arrives whole rather than some files now and some later.
    (e.request.mode === "navigate" ? fetch(e.request) : fetch(e.request.url, { cache: "no-cache" }))
      .then((r) => {
        if (r.ok) {
          const copy = r.clone();
          caches.open(CACHE).then((c) => c.put(e.request, copy));
        }
        return r;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: true }))
  );
});
