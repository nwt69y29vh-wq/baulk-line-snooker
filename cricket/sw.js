/**
 * sw.js: play without a signal. Asks the site first, so that updates arrive
 * straight away, and falls back on what was stored. Add new files to the list;
 * tests/files.test.mjs checks that none is missing.
 */
const CACHE = "middle-stump-v1";
const FILES = [
  "./",
  "index.html",
  "css/style.css",
  "manifest.webmanifest",
  "fonts/archivo.woff2",
  "vendor/three.min.js",
  "js/config.js",
  "js/main.js",
  "js/audio/claps-data.js",
  "js/audio/sound.js",
  "js/core/store.js",
  "js/core/vec.js",
  "js/game/batting.js",
  "js/game/bowling.js",
  "js/game/fielding.js",
  "js/game/match.js",
  "js/game/shots.js",
  "js/game/teams.js",
  "js/game/umpire.js",
  "js/game/words.js",
  "js/physics/ball.js",
  "js/physics/bat.js",
  "js/render/cast.js",
  "js/render/director.js",
  "js/render/field.js",
  "js/render/people-data.js",
  "js/render/people.js",
  "js/render/rig.js",
  "js/render/sky.js",
  "js/render/stage.js",
  "js/render/stances.js",
  "js/render/textures.js",
  "js/render/venue.js",
  "js/ui/input.js",
  "js/ui/options.js",
  "js/ui/ui.js",
  "img/crowd.webp",
  "img/flags/afg.svg",
  "img/flags/aus.svg",
  "img/flags/ban.svg",
  "img/flags/eng.svg",
  "img/flags/ind.svg",
  "img/flags/ire.svg",
  "img/flags/ned.svg",
  "img/flags/nep.svg",
  "img/flags/nzl.svg",
  "img/flags/pak.svg",
  "img/flags/rsa.svg",
  "img/flags/sco.svg",
  "img/flags/sri.svg",
  "img/flags/uae.svg",
  "img/flags/usa.svg",
  "img/flags/win.svg",
  "img/flags/zim.svg",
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
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("middle-stump-") && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});
self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET" || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(
    (e.request.mode === "navigate" ? fetch(e.request) : fetch(e.request.url, { cache: "no-cache" }))
      .then((r) => {
        if (r.ok) {
          const copy = r.clone();
          caches.open(CACHE).then((c) => c.put(e.request, copy));
        }
        return r;
      })
      .catch(() => caches.open(CACHE).then((c) => c.match(e.request, { ignoreSearch: true })))
  );
});
