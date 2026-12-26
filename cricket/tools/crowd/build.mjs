/**
 * build.mjs: draws the spectators into img/crowd.webp: 16 people across, three
 * moods down (sitting, clapping, on their feet). Shirts are left white; the
 * stands colour them. Needs Playwright, and the cricket folder being served.
 *
 *   node tools/crowd/build.mjs http://127.0.0.1:8000/   (writes crowd.png beside it)
 */
import { createRequire } from "node:module";
import { execSync } from "node:child_process";
import { writeFileSync } from "node:fs";
const require = createRequire("/");
let pw;
try { pw = require("playwright"); } catch { pw = require(execSync("npm root -g").toString().trim() + "/playwright"); }
const b = await pw.chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const p = await b.newPage({ viewport: { width: 200, height: 200 } });
p.on("pageerror", (e) => console.log(e.message));
await p.goto(process.argv[2] + "tools/people/viewer.html");
await p.waitForFunction(() => window.ready);
const url = await p.evaluate(async () => {
  const T = window.THREE;
  const S = await import(new URL("../../js/render/stances.js", location.href));
  const [W, H, K] = [64, 128, 4];
  const r = new T.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  r.setSize(W * K, H * K);
  r.setClearColor(0, 0);
  const scene = V.scene;
  scene.background = null;
  scene.children.filter((c) => c.geometry?.type === "PlaneGeometry").forEach((c) => (c.visible = false));
  scene.environmentIntensity = 1.5;
  scene.traverse((o) => o.isDirectionalLight && ((o.intensity = 2.2), o.position.set(1.5, 6, 4), (o.castShadow = false)));
  const cam = new T.OrthographicCamera(-0.33, 0.33, 0.66, -0.66, 0.1, 20);
  const out = document.createElement("canvas");
  out.width = W * 16;
  out.height = H * 3;
  const g = out.getContext("2d");
  g.imageSmoothingQuality = "high";
  const skins = ["#5a3420", "#8f5a38", "#d6a582", "#a8714a", "#c08a62", "#74452a", "#e2b799", "#8f5a38", "#a8714a", "#5a3420", "#d6a582", "#c08a62", "#74452a", "#a8714a", "#e2b799", "#8f5a38"];
  const hairs = ["#17110d", "#1f1610", "#6b4526", "#17110d", "#3a2616", "#17110d", "#a0733f", "#17110d", "#777470", "#17110d", "#5b3b1f", "#1f1610", "#17110d", "#c9c6c0", "#8a6237", "#17110d"];
  const roles = ["bowler", "fielderCap", "bowler", "fielderHat", "bowler", "bowler", "fielderCap", "bowler", "fielderHat", "bowler", "bowler", "fielderCap", "bowler", "bowler", "fielderHat", "bowler"];
  const caps = ["#d8d8d8", "#b02a2a", "#20407a"];
  for (let i = 0; i < 16; i++)
    for (let m = 0; m < 3; m++) {
      const sit = S.setAt(0);
      const turn = ((i * 37) % 7 - 3) * 0.12;
      let q;
      const legs = { hips: [0, 0.5, 0], footL: [0.16, 0, 0.45], footR: [-0.16, 0, 0.45], hip: [0, -0.05, 0], look: [turn * 2, 0.05, 0] };
      const lap = [[0.13, 0.62, 0.3], [0.05, 0.86, 0.3], [0.12, 0.6, 0.36], [0.2, 0.64, 0.28]][i % 4];
      if (m === 0) q = { ...sit, ...legs, back: [turn, 0.12, 0], handL: lap, handR: [-lap[0], lap[1], lap[2]], poleL: [1, -0.4, -0.5], poleR: [-1, -0.4, -0.5] };
      else if (m === 1) q = { ...sit, ...legs, back: [turn, 0.05, 0], handL: [0.05 + (i % 3) * 0.03, 0.98, 0.34], handR: [-0.05 - (i % 3) * 0.03, 0.98, 0.34], poleL: [1, -0.6, -0.2], poleR: [-1, -0.6, -0.2] };
      else {
        q = S.cheerAt(i * 0.7, i);
        const one = i % 3 === 0;
        q.handL = [0.24 + 0.03 * (i % 4), one ? 1.3 : 1.86, 0.16];
        q.handR = [-0.22 - 0.03 * ((i + 2) % 4), 1.88, 0.12];
        q.back = [turn, -0.05, turn * 0.4];
        for (const k of ["hips", "footL", "footR"]) q[k] = [q[k][0], k === "hips" ? 0.95 : 0, q[k][2]];
      }
      const who = V.add(roles[i], q, 0, 0, false, { skin: skins[i], hair: hairs[i], shirt: "#f4f4f4", trim: "#f4f4f4", stripe: "#f4f4f4", trouser: ["#2a3040", "#6d6250", "#3a3a3e"][i % 3], cap: caps[i % 3], hat: "#e9e2cf", band: 0, beard: (i % 3) / 2 });
      const mid = m === 2 ? 1.36 : 0.92;
      cam.position.set(0, mid + 0.9, 6);
      cam.lookAt(0, mid, 0);
      r.render(scene, cam);
      g.drawImage(r.domElement, i * W, m * H, W, H);
      who.dispose();
      V.people.length = 0;
    }
  return out.toDataURL("image/png");
});
writeFileSync("crowd.png", Buffer.from(url.split(",")[1], "base64"));
await b.close();
