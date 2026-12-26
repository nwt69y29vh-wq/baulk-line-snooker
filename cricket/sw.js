/**
 * sw.js: play without a signal. Asks the site first, so that updates arrive
 * straight away, and falls back on what was stored. Add new files to the list;
 * tests/files.test.mjs checks that none is missing.
 */
const CACHE = "middle-stump-v2";
const FILES = [
  "./",
  "index.html",
  "css/style.css",
  "manifest.webmanifest",
  "fonts/archivo.woff2",
  "vendor/three.min.js",
  "js/audio/claps-data.js",
  "js/audio/sound.js",
  "js/config.js",
  "js/core/store.js",
  "js/core/vec.js",
  "js/game/batting.js",
  "js/game/bowling.js",
  "js/game/fielding.js",
  "js/game/match.js",
  "js/game/shots.js",
  "js/game/strokes.js",
  "js/game/teams.js",
  "js/game/umpire.js",
  "js/game/words.js",
  "js/main.js",
  "js/physics/ball.js",
  "js/physics/bat.js",
  "js/render/cast.js",
  "js/render/director.js",
  "js/render/field.js",
  "js/render/sky.js",
  "js/render/sprites-data.js",
  "js/render/sprites.js",
  "js/render/stage.js",
  "js/render/textures.js",
  "js/render/venue.js",
  "js/ui/input.js",
  "js/ui/options.js",
  "js/ui/ui.js",
  "icons/icon-180.png",
  "icons/icon-192.png",
  "icons/icon-512.png",
  "icons/icon-maskable-512.png",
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
  "img/flags/usa.svg",
  "img/flags/win.svg",
  "img/flags/zim.svg",
  "img/players/b_leave-id.webp",
  "img/players/b_leave.webp",
  "img/players/b_out-id.webp",
  "img/players/b_out.webp",
  "img/players/b_portrait-id.webp",
  "img/players/b_portrait.webp",
  "img/players/b_salute-id.webp",
  "img/players/b_salute.webp",
  "img/players/calm-id.webp",
  "img/players/calm.webp",
  "img/players/far-id.webp",
  "img/players/far.webp",
  "img/players/keep-id.webp",
  "img/players/keep.webp",
  "img/players/m_catch-id.webp",
  "img/players/m_catch.webp",
  "img/players/m_dive-id.webp",
  "img/players/m_dive.webp",
  "img/players/m_joy-id.webp",
  "img/players/m_joy.webp",
  "img/players/m_low-id.webp",
  "img/players/m_low.webp",
  "img/players/m_ready-id.webp",
  "img/players/m_ready.webp",
  "img/players/m_rue-id.webp",
  "img/players/m_rue.webp",
  "img/players/run-id.webp",
  "img/players/run.webp",
  "img/players/s_blockB-id.webp",
  "img/players/s_blockB.webp",
  "img/players/s_blockF-id.webp",
  "img/players/s_blockF.webp",
  "img/players/s_cover-id.webp",
  "img/players/s_cover.webp",
  "img/players/s_coverUp-id.webp",
  "img/players/s_coverUp.webp",
  "img/players/s_cut-id.webp",
  "img/players/s_cut.webp",
  "img/players/s_cutLow-id.webp",
  "img/players/s_cutLow.webp",
  "img/players/s_flick-id.webp",
  "img/players/s_flick.webp",
  "img/players/s_glance-id.webp",
  "img/players/s_glance.webp",
  "img/players/s_hook-id.webp",
  "img/players/s_hook.webp",
  "img/players/s_latecut-id.webp",
  "img/players/s_latecut.webp",
  "img/players/s_ondrive-id.webp",
  "img/players/s_ondrive.webp",
  "img/players/s_pull-id.webp",
  "img/players/s_pull.webp",
  "img/players/s_pullLow-id.webp",
  "img/players/s_pullLow.webp",
  "img/players/s_punch-id.webp",
  "img/players/s_punch.webp",
  "img/players/s_reverse-id.webp",
  "img/players/s_reverse.webp",
  "img/players/s_scoop-id.webp",
  "img/players/s_scoop.webp",
  "img/players/s_slog-id.webp",
  "img/players/s_slog.webp",
  "img/players/s_slogsweep-id.webp",
  "img/players/s_slogsweep.webp",
  "img/players/s_straight-id.webp",
  "img/players/s_straight.webp",
  "img/players/s_straightUp-id.webp",
  "img/players/s_straightUp.webp",
  "img/players/s_sweep-id.webp",
  "img/players/s_sweep.webp",
  "img/players/s_uppercut-id.webp",
  "img/players/s_uppercut.webp",
  "img/players/ump-id.webp",
  "img/players/ump.webp",
  "img/players/w_cheer-id.webp",
  "img/players/w_cheer.webp",
  "img/players/w_pace-id.webp",
  "img/players/w_pace.webp",
  "img/players/w_run-id.webp",
  "img/players/w_run.webp",
  "img/players/w_spin-id.webp",
  "img/players/w_spin.webp",
  "img/players/w_walk-id.webp",
  "img/players/w_walk.webp",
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
