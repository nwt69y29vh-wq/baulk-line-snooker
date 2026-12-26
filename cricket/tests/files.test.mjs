/** Checks that the offline list, the imports and the menus match what exists. */
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { LEVELS, OUTFIELDS, PITCHES, TIMES, WEATHERS } from "../js/config.js";
import { MATCH, PRACTICE, SETTINGS } from "../js/core/store.js";
import { TEAMS } from "../js/game/teams.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const walk = (d) => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [relative(root, join(d, f)).replaceAll("\\", "/")]));
const sw = [...readFileSync(join(root, "sw.js"), "utf8").matchAll(/^ {2}"([^"]+)",$/gm)].map((m) => m[1]);
for (const f of sw) assert.ok(existsSync(join(root, f)), `sw.js lists ${f}, which is not there`);
const need = ["js", "css", "fonts", "img", "icons"].flatMap((d) => walk(join(root, d))).filter((f) => !/\.txt$/.test(f));
for (const f of need) assert.ok(sw.includes(f), `sw.js does not list ${f}`);
console.log(`ok  ${sw.length} files are kept for playing offline`);

for (const f of need.filter((x) => x.endsWith(".js"))) for (const m of readFileSync(join(root, f), "utf8").matchAll(/(?:from|import\()\s*"(\.[^"]+)"/g)) assert.ok(existsSync(resolve(root, dirname(f), m[1])), `${f} imports ${m[1]}`);
console.log("ok  every import leads somewhere");

globalThis.document = undefined;
const { CUSTOM, NETS, SETUP } = await import("../js/ui/options.js");
const known = { pitch: PITCHES, weather: WEATHERS, outfield: OUTFIELDS, time: TIMES, difficulty: LEVELS };
for (const [pages, defaults] of [[CUSTOM, MATCH], [NETS, PRACTICE], [SETUP, SETTINGS]]) {
  const seen = pages.flatMap((p) => p.list);
  for (const o of seen) {
    assert.ok(o.key in defaults, `${o.key} has no default`);
    if (known[o.key]) assert.deepEqual(o.list.map((c) => c.v).sort(), Object.keys(known[o.key]).sort(), o.key);
    if (o.list && !o.hosts) assert.ok(o.list.some((c) => c.v === defaults[o.key]), `the default for ${o.key} is not on its menu`);
  }
}
// Nothing on a menu may be a dead end: each choice is read somewhere in the game.
const code = need.filter((f) => /^js\/(main|audio|game|render|ui\/input)/.test(f) && !/data/.test(f)).map((f) => readFileSync(join(root, f), "utf8")).join("\n") + readFileSync(join(root, "js/ui/ui.js"), "utf8");
for (const k of [...Object.keys(MATCH), ...Object.keys(PRACTICE), ...Object.keys(SETTINGS)]) assert.match(code, new RegExp(`\\b${k}\\b`), `${k} is never used`);
console.log("ok  every option in the menus is known to the game");
for (const k of Object.keys(TEAMS)) assert.ok(existsSync(join(root, `img/flags/${k}.svg`)), `flag for ${k}`);
console.log(`ok  ${Object.keys(TEAMS).length} countries have flags`);
