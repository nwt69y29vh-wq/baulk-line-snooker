/** icons.mjs: the badge from the menu as icons for a Home Screen.
 *  node tools/pictures/icons.mjs icons */
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
const { chromium } = createRequire("/")("playwright");
const out = process.argv[2] ?? "icons";
const page = readFileSync("index.html", "utf8");
const svg = page.slice(page.indexOf('<svg class="defs"'), page.indexOf("</svg>\n\n", page.indexOf('<svg class="defs"')) + 6);
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 512, height: 512 } });
for (const [name, size, share] of [["icon-180", 180, 0.78], ["icon-192", 192, 0.78], ["icon-512", 512, 0.78], ["icon-maskable-512", 512, 0.62]]) {
  await p.setViewportSize({ width: size, height: size });
  await p.setContent(`<style>body{margin:0;height:100vh;display:grid;place-items:center;background:radial-gradient(circle at 50% 30%,#1c3263,#0a1530 58%,#050a17)}.defs{position:absolute;width:0;height:0}.logo{width:${share * 100}vw;height:${share * 100}vw;filter:drop-shadow(0 ${size * 0.012}px ${size * 0.03}px rgba(0,0,0,.6))}</style>${svg}<svg class="logo"><use href="#logo"/><use href="#logo-white"/></svg>`);
  await p.screenshot({ path: `${out}/${name}.png` });
}
await b.close();
