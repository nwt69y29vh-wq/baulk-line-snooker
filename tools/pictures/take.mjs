/**
 * take.mjs: the photographs on the main menu, taken in the game itself with a
 * lens that has a real depth of field: each picture is the average of many,
 * from points spread over the opening of the lens, all aimed at one distance.
 *
 *   node tools/pictures/take.mjs http://localhost:8123/ snooker|pool [names] [samples] [out]
 */
import { createRequire } from "node:module";
import { writeFileSync } from "node:fs";
const { chromium } = createRequire("/")("playwright");
const [, , url, game, names = "", samples = "96", out = "img"] = process.argv;

const R = game === "pool" ? 0.028575 : 0.02625;
/* eye and at: the camera; f: distance in focus; lens: radius of its opening;
   balls: id: [x, y]; cues: tip, and the way each points; lamps: how many. */
const both = {
  resume: { eye: [-0.62, 0.02, 0.13], at: [0, -0.012, -0.05], fov: 31, f: 0.43, lens: 0.008, glow: [0.42, 0.42, 0.62], lamps: 60 },
  two: { eye: [-0.62, 0.0, 0.4], at: [0.06, 0, -0.035], fov: 34, f: 0.7, lens: 0.0075, glow: [0.55, 0.36, 0.6], lamps: 30 },
  game: { eye: [-0.52, 0.02, 0.15], at: [0.06, 0.0, -0.062], fov: 32, f: 0.46, lens: 0.008, glow: [0.5, 0.42, 0.62], lamps: 60 },
};
const crossed = [{ tip: [0.33, 0.5, 0.0062], dir: [0.42, 0.9, -0.0088], dark: 1 }, { tip: [0.36, -0.42, 0.0215], dir: [0.42, -0.9, -0.004] }];
const SHOTS = {
  snooker: {
    resume: { ...both.resume, balls: { 0: [-0.21, 0.033], 21: [0.12, -0.066] }, cues: [{ tip: [-0.2, 0.028, 0.064], dir: [0.12, -0.56, -0.7] }] },
    ai: { eye: [0.3, 0, 0.23], at: [1.12, 0, -0.075], fov: 32, f: 0.68, lens: 0.0065, glow: [0.5, 0.42, 0.62], rack: true, balls: { 20: [0.86, 0], 0: 0, 19: 0, 18: 0, 17: 0, 16: 0, 21: 0 }, lamps: 70 },
    online: { eye: [5.5, 0, 3.95], at: [0.62, 0, -0.75], fov: 38, f: 6.3, lens: 0.012, glow: [0.5, 0.4, 0.8], balls: { 0: [0.35, 0], 1: [-0.95, 0], 2: [-0.62, 0.28], 3: [-0.55, -0.33], 4: [0.62, 0.42], 5: [0.82, -0.42], 6: [-0.2, 0.55], 21: [-1.1, -0.28], 19: [0, 0], 20: [0.1, -0.45], 16: [0.2, 0.48], 17: [0.6, -0.28], 18: [0.72, 0.12] }, lamps: 0, strings: true },
    two: { ...both.two, balls: { 0: [0.34, -0.075], 16: [0.13, -0.115], 19: [-0.13, -0.075] }, cues: crossed },
    practice: { eye: [0.96, -0.0, 0.18], at: [1.53, -0.59, -0.105], fov: 36, f: 0.52, lens: 0.0075, glow: [0.48, 0.42, 0.6], balls: { 0: [1.318, -0.398], 17: [1.372, -0.343] }, cues: [{ tip: [1.291, -0.425, 0.029], dir: [0.7, 0.71, -0.09] }], lamps: 60 },
    game: { ...both.game, balls: { 21: [-0.075, 0.003], 1: [0.1, 0.07], 20: [0.13, -0.075], 19: [0.3, 0.0], 16: [0.3, -0.14], 17: [0.33, 0.15] } },
  },
  pool: {
    resume: { ...both.resume, balls: { 0: [-0.21, 0.035], 8: [0.12, -0.07] }, cues: [{ tip: [-0.2, 0.03, 0.069], dir: [0.12, -0.56, -0.7] }] },
    ai: { eye: [-0.16, 0, 0.245], at: [0.74, 0, -0.085], fov: 32, f: 0.76, lens: 0.0065, glow: [0.5, 0.42, 0.62], rack: true, balls: { 0: [0.36, 0.0] }, lamps: 70 },
    online: { eye: [4.35, 0, 3.15], at: [0.5, 0, -0.62], fov: 36, f: 5.1, lens: 0.01, glow: [0.5, 0.4, 0.8], balls: { 0: [0.3, 0.02], 1: [-0.85, 0.1], 2: [-0.5, 0.3], 3: [-0.4, -0.3], 4: [0.55, 0.35], 6: [0.65, -0.32], 8: [-0.05, 0.12], 9: [-0.7, -0.2], 10: [0.1, -0.42], 12: [0.85, 0.12], 13: [-0.15, 0.42], 15: [0.92, -0.1] }, lamps: 0, strings: true },
    two: { ...both.two, balls: { 0: [0.34, -0.075], 1: [0.13, -0.115], 11: [-0.13, -0.078] }, cues: crossed },
    practice: { eye: [0.45, 0.24, 0.18], at: [1.02, -0.35, -0.105], fov: 36, f: 0.52, lens: 0.0075, glow: [0.48, 0.42, 0.6], balls: { 0: [0.808, -0.158], 14: [0.866, -0.099] }, cues: [{ tip: [0.78, -0.187, 0.031], dir: [0.7, 0.71, -0.09] }], lamps: 60 },
    game: { ...both.game, balls: { 8: [-0.075, 0.003], 9: [0.1, 0.075], 3: [0.13, -0.08], 14: [0.3, 0.0], 1: [0.3, -0.15], 10: [0.33, 0.16] } },
  },
};

const b = await chromium.launch();
const c = await b.newContext({ viewport: { width: 480, height: 800 }, serviceWorkers: "block" });
await c.addInitScript((g) => (globalThis.baulkGame = g), game);
const p = await c.newPage();
p.on("pageerror", (e) => console.log(e.stack));
p.on("console", (m) => m.type() === "error" && !/parallel/.test(m.text()) && console.log(m.text().slice(0, 600)));
await p.goto(url);
await p.waitForFunction('window.snooker?.view.company && !document.getElementById("boot")', null, { timeout: 90000 });
await p.evaluate(() => {
  window.requestAnimationFrame = () => 0;
});
for (const name of names ? names.split(",") : Object.keys(SHOTS[game])) {
  const s = SHOTS[game][name];
  const png = await p.evaluate(
    async ({ s, N, R }) => {
      const T = await import("/vendor/three.min.js");
      const { game, view } = snooker;
      const { renderer: r, scene } = view;
      const [W, H] = [s.w ?? 480, s.h ?? 800];
      game.arrange("full", {});
      for (const q of game.sim.balls) if (!s.rack && !(q.id in s.balls)) q.state = 4;
      for (const [id, at] of Object.entries(s.balls)) at ? game.sim.balls[id].place(at[0], at[1]) : (game.sim.balls[id].state = 4);
      // Pool balls with their numbers to the front, more or less.
      let k = 7;
      const rnd = () => (k = (k * 16807) % 2147483647) / 2147483647;
      if (R > 0.027)
        for (const q of game.sim.balls) {
          const to = new T.Vector3(...s.eye).sub(new T.Vector3(q.x, q.y, 0.028)).normalize();
          const side = new T.Vector3().crossVectors(new T.Vector3(0, 0, 1), to).normalize();
          const m = new T.Matrix4().makeBasis(to, side, new T.Vector3().crossVectors(to, side));
          const lean = new T.Quaternion().setFromEuler(new T.Euler((rnd() - 0.5) * 1.1, (rnd() - 0.5) * 0.7, (rnd() - 0.5) * 0.9));
          view.balls.quats[q.id].setFromRotationMatrix(m).multiply(lean);
        }
      game.sync();
      view.guides.show(null);
      view.guides.setHand(null);
      view.marks.clear();
      view.cue.visible = false;
      const made = [];
      for (const q of s.cues ?? []) {
        const m = view.cue.clone();
        m.visible = true;
        if (q.dark) m.traverse((e) => e.material?.color && ((e.material = e.material.clone()), e.material.color.multiplyScalar(0.3)));
        m.position.set(...q.tip);
        m.quaternion.setFromUnitVectors(new T.Vector3(1, 0, 0), new T.Vector3(...q.dir).normalize());
        scene.add(m);
        made.push(m);
      }
      // Lamps up in the hall, far out of focus.
      const fwd = new T.Vector3(...s.at).sub(new T.Vector3(...s.eye)).setZ(0).normalize();
      for (let i = 0; i < s.lamps; i++) {
        const a = Math.atan2(fwd.y, fwd.x) + (rnd() - 0.5) * 0.66;
        const d = 5 + 7 * rnd();
        const warm = rnd();
        const m = new T.Mesh(new T.SphereGeometry(0.03 + 0.03 * rnd(), 8, 6), new T.MeshBasicMaterial({ color: new T.Color(1, 0.4 + 0.2 * warm, 0.07 + 0.2 * warm).multiplyScalar(1.6 + 7 * rnd() ** 2), toneMapped: false }));
        m.position.set(s.eye[0] + Math.cos(a) * d, s.eye[1] + Math.sin(a) * d, 0.12 + 1.9 * rnd() ** 1.3);
        scene.add(m);
        made.push(m);
      }
      const wide = R > 0.027 ? 0.76 : 1;
      if (s.strings)
        for (const side of [-1, 1])
          for (let i = 0; i < 9; i++) {
            const m = new T.Mesh(new T.SphereGeometry(0.03, 12, 8), new T.MeshBasicMaterial({ color: new T.Color(1, 0.55, 0.18).multiplyScalar(9), toneMapped: false }));
            const u = i / 8;
            m.position.set((-3.4 + 2.5 * u) * wide, side * (0.95 + 0.62 * u) * wide, 0.62 - 0.35 * Math.sin(u * Math.PI) * 0.6 - 0.28 * u);
            scene.add(m);
            made.push(m);
          }
      // The hall is dark but for its lamps.
      const kept = [view.arena.group, view.crowd.mesh, view.arms.group, ...(view.company?.group ? [view.company.group] : [])].map((o) => [o, o.visible]);
      for (const [o] of kept) o.visible = false;
      const sky = scene.background;
      scene.background = new T.Color(0.0035, 0.007, 0.018);
      const opt = { type: T.HalfFloatType, samples: 4, depthBuffer: true };
      const one = new T.WebGLRenderTarget(W, H, opt);
      const sum = new T.WebGLRenderTarget(W, H, { type: T.FloatType, depthBuffer: false });
      const quad = new T.Mesh(new T.PlaneGeometry(2, 2));
      quad.frustumCulled = false;
      const flat = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1);
      const vert = "varying vec2 v; void main(){ v = uv; gl_Position = vec4(position.xy, 0., 1.); }";
      const add = new T.ShaderMaterial({ uniforms: { t: { value: one.texture }, k: { value: 1 / N } }, vertexShader: vert, fragmentShader: "varying vec2 v; uniform sampler2D t; uniform float k; void main(){ gl_FragColor = vec4(min(texture2D(t, v).rgb, vec3(60.)) * k, 1.); }", blending: T.CustomBlending, blendSrc: T.OneFactor, blendDst: T.OneFactor, depthTest: false, depthWrite: false, toneMapped: false });
      const show = new T.ShaderMaterial({ uniforms: { t: { value: sum.texture }, g: { value: new T.Vector4(s.glow[0], 1 - s.glow[1], s.glow[2], H / W) } }, vertexShader: vert, fragmentShader: "varying vec2 v; uniform sampler2D t; uniform vec4 g; void main(){ vec2 q = (v - g.xy) * vec2(1., g.w * .62) / g.z; float k = mix(.12, 1.12, exp(-dot(q, q) * 1.5)); vec3 c = texture2D(t, v).rgb; float lamp = smoothstep(.9, 2., max(c.r, max(c.g, c.b))); gl_FragColor = vec4(c * mix(k, 1., lamp), 1.);\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}", depthTest: false });
      const cam = new T.PerspectiveCamera(s.fov, W / H, 0.03, 45);
      cam.up.set(0, 0, 1);
      cam.position.set(...s.eye);
      cam.lookAt(...s.at);
      cam.updateMatrixWorld();
      const [x, y] = [new T.Vector3().setFromMatrixColumn(cam.matrixWorld, 0), new T.Vector3().setFromMatrixColumn(cam.matrixWorld, 1)];
      cam.updateProjectionMatrix();
      const P = cam.projectionMatrix.clone();
      const eye = cam.position.clone();
      r.autoClear = true;
      r.setRenderTarget(sum);
      r.setClearColor(0, 1);
      r.clear();
      for (let i = 0; i < N; i++) {
        const rad = Math.sqrt((i + 0.5) / N) * s.lens;
        const a = i * 2.399963;
        const [dx, dy] = [rad * Math.cos(a), rad * Math.sin(a)];
        cam.position.copy(eye).addScaledVector(x, dx).addScaledVector(y, dy);
        cam.projectionMatrix.copy(P);
        // A little to and fro as well, which smooths the edges.
        cam.projectionMatrix.elements[8] = (-P.elements[0] * dx) / s.f + (((i * 0.618) % 1) - 0.5) / W;
        cam.projectionMatrix.elements[9] = (-P.elements[5] * dy) / s.f + (((i * 0.7548) % 1) - 0.5) / H;
        cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
        cam.updateMatrixWorld();
        view.arena.update(cam);
        r.setRenderTarget(one);
        r.render(scene, cam);
        quad.material = add;
        r.autoClear = false;
        r.setRenderTarget(sum);
        r.render(quad, flat);
        r.autoClear = true;
        if (i % 8 === 7) await new Promise((ok) => setTimeout(ok));
      }
      r.setRenderTarget(null);
      const ratio = r.getPixelRatio();
      r.setPixelRatio(1);
      r.setSize(W, H, false);
      r.toneMappingExposure = s.light ?? 1.15;
      quad.material = show;
      r.render(quad, flat);
      const o = document.createElement("canvas");
      [o.width, o.height] = [W, H];
      o.getContext("2d").drawImage(r.domElement, 0, 0);
      for (const m of made) scene.remove(m);
      for (const [o, v] of kept) o.visible = v;
      scene.background = sky;
      r.setPixelRatio(ratio);
      return o.toDataURL("image/png").split(",")[1];
    },
    { s, N: Number(samples), R }
  );
  writeFileSync(`${out}/${game}-${name}.png`, Buffer.from(png, "base64"));
  console.log(game, name);
}
await b.close();
