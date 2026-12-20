// node screens.cjs <device> <screen[,screen]> [outDir]     device: iphoneS | androidS | ipadS | tabletS
// The listing's raw screens: one browser per screen, the real editor at the device's size, saved as
// <outDir>/<screen>.png (default: the repository's desktop/store/raw/<set>).
const fs = require("node:fs");
const path = require("node:path");
const { open, appModule, serveFile, WORK } = require("./lib.cjs");

const STORE = path.resolve(__dirname, "..");
const RAW = { iphoneS: "iphone", androidS: "android", ipadS: "ipad", tabletS: "atablet" };
// the two scenes are built by house.cjs and stage.cjs; the public files are fetched by hand (README.md)
const FILES = {
  house: path.join(WORK, "house", "scene.vwx"),
  stage: path.join(WORK, "stage", "scene.vwx"),
  nyc: path.join(WORK, "models", "NYC_3DModel_MN01.3dm"),
  chess: path.join(WORK, "models", "ABeautifulGame.glb"),
  shuttle: path.join(WORK, "models", "shuttle-discovery.glb"),
};
const madeFile = path.join(WORK, "house", "made.json");
const made = fs.existsSync(madeFile) ? JSON.parse(fs.readFileSync(madeFile, "utf8")) : { openings: [] };

// Runs in the page with the editor's context: `fn(ctx, view, args)`.
const inPage = (h, fn, args) => h.page.evaluate(async ({ ext, src, args }) => {
  const ctx = (await import(ext)).appContext();
  return await new Function("ctx", "view", "args", `return (${src})(ctx, view, args)`)(ctx, ctx.view3d(), args);
}, { ext: h.ext, src: fn.toString(), args });

const look = (h, eye, target, mode = "realistic") => inPage(h, async (ctx, _v, a) => {
  const v = await ctx.show3dAlone();
  ctx.setRenderMode(a.mode);
  v.lookFrom({ x: a.eye[0], y: a.eye[1], z: a.eye[2] }, { x: a.target[0], y: a.target[1], z: a.target[2] });
}, { eye, target, mode });

const housePlan = (h, box) => inPage(h, async (ctx, _v, a) => {
  const d = ctx.frontDrawing();
  const up = d.session.doc.layers().find((l) => l.name === "First Floor");
  if (up) d.session.setLayerVisibility(up.id, "hidden");
  ctx.show2d();
  d.zoomTo(a.box);
}, { box });

async function stageOn(h) {
  for (const [p, call] of [["/src/features/render/darkStage.ts", "setDarkStage(true)"], ["/src/features/theatre/looks/beams3d.ts", "toggleBeams()"]]) {
    const url = await appModule(h.page, p);
    if (!url) throw new Error(`module not loaded: ${p}`);
    await h.page.evaluate(async ({ url, call }) => { const m = await import(url); return new Function("m", `return m.${call}`)(m); }, { url, call });
  }
}

const SCREENS = {
  start: { run: async () => {}, settle: 2500 },
  "house-hero": { file: "house", settle: 6500, run: (h) => h.tall ? look(h, [33500, -20500, 13200], [5200, 2900, 3300]) : look(h, [41600, -24400, 17400], [4200, 2600, 1800]) },
  "house-above": { file: "house", settle: 6500, run: (h) => h.tall ? look(h, [30000, -25000, 40000], [6000, 3000, 2400]) : look(h, [33300, -26900, 44400], [6000, 3000, 1000]) },
  "house-plan": { file: "house", settle: 2500, run: (h) => housePlan(h, h.tall ? { x0: -2600, y0: -6500, x1: 13400, y1: 12500 } : { x0: -3000, y0: -5000, x1: 13300, y1: 9000 }) },
  "house-selected": { file: "house", settle: 6500, run: async (h) => {
    await look(h, [41600, -24400, 17400], [4200, 2600, 1800]);
    await inPage(h, async (ctx, _v, a) => { ctx.frontDrawing().setSelection([a.id]); ctx.palettes.show("objectInfo"); }, { id: (made.openings.find((o) => o.name === "Garden slider") || {}).id });
  } },
  "house-split": { file: "house", settle: 6500, run: async (h) => {
    await look(h, [41600, -24400, 17400], [4200, 2600, 1800]);
    await h.page.evaluate(() => [...document.querySelectorAll("button")].find((x) => x.textContent.trim() === "Split" && x.offsetParent).click());
    await h.page.waitForTimeout(1500);
    await inPage(h, async (ctx, view, a) => { const d = ctx.frontDrawing(); d.zoomTo(a.box); const v = ctx.view3d(); v.lookFrom({ x: a.eye[0], y: a.eye[1], z: a.eye[2] }, { x: a.target[0], y: a.target[1], z: a.target[2] }); }, { box: h.tall ? { x0: -3200, y0: -3400, x1: 13600, y1: 10400 } : { x0: -3000, y0: -5000, x1: 13300, y1: 9000 }, eye: h.tall ? [36000, -23000, 15500] : [41600, -24400, 17400], target: [5200, 2900, 2600] });
  } },
  "stage-hero": { file: "stage", settle: 6000, run: async (h) => { await stageOn(h); if (h.tall) await look(h, [-17500, -23500, 9800], [300, -1500, 2500], "shaded"); else await look(h, [-6000, -30000, 11000], [0, -200, 1400], "shaded"); } },
  "stage-front": { file: "stage", settle: 6000, run: async (h) => { await stageOn(h); const k = h.tall ? 1.3 : 0.95; await look(h, [-2000 * k, -200 - 30500 * k, 1400 + 6500 * k], [0, -200, h.tall ? 3000 : 2200], "shaded"); } },
  "stage-split": { file: "stage", settle: 6000, run: async (h) => {
    await stageOn(h);
    await look(h, [-2000, -30000, 8000], [0, -200, 2200], "shaded");
    await h.page.evaluate(() => [...document.querySelectorAll("button")].find((x) => x.textContent.trim() === "Split" && x.offsetParent).click());
    await h.page.waitForTimeout(1500);
    await inPage(h, async (ctx, _v, a) => { ctx.frontDrawing().zoomTo({ x0: -8600, y0: -7200, x1: 8600, y1: 5200 }); const v = ctx.view3d(); v.lookFrom({ x: a.eye[0], y: a.eye[1], z: a.eye[2] }, { x: a.target[0], y: a.target[1], z: a.target[2] }); }, { eye: h.tall ? [-2000, -27000, 7500] : [-9000, -24000, 8500], target: [0, -200, 2600] });
  } },
  "stage-close": { file: "stage", settle: 6000, run: async (h) => { await stageOn(h); await look(h, [2000, -11000, 3200], [-1200, -3200, 4900], "shaded"); } },
  "stage-plan": { file: "stage", settle: 2500, run: (h) => inPage(h, async (ctx) => { ctx.show2d(); ctx.fit(); }) },
  nyc: { file: "nyc", settle: 15000, run: (h) => inPage(h, async (ctx, _v, a) => {
    const view = await ctx.show3dAlone();
    const s = ctx.frontDrawing().session;
    for (const c of s.doc.classes()) if (/^Community District/.test(c.name) && c.visibility !== "hidden") s.setClassVisibility(c.index, "hidden");
    await new Promise((r) => setTimeout(r, 2500));
    const ids = new Set();
    for (const me of ctx.shownModel().meshes) { const t = me.triangles; if (t.length && me.classIndex >= 15 && me.classIndex <= 17 && t[0] > 298.45e6 && t[1] > 59.35e6) ids.add(me.objectId); }
    const b = view.boundsOf(ids);
    const c = [0, 1, 2].map((k) => (b.min[k] + b.max[k]) / 2);
    const size = Math.max(b.max[0] - b.min[0], b.max[1] - b.min[1]);
    const n = Math.hypot(...a.dir);
    const p = c.map((v, i) => v + (a.dir[i] / n) * size * a.k);
    ctx.setRenderMode("realistic");
    view.lookFrom({ x: p[0], y: p[1], z: p[2] }, { x: c[0], y: c[1], z: c[2] + a.lift * size });
  }, h.tall ? { dir: [-0.75, -1, 0.5], k: 1.2, lift: -0.04 } : { dir: [-0.75, -1, 0.42], k: 0.92, lift: -0.06 }) },
  chess: { file: "chess", settle: 8000, run: (h) => inPage(h, async (ctx, _v, a) => { const v = await ctx.show3dAlone(); ctx.setRenderMode("realistic"); v.frameFrom(a.dir); v.zoomBy(a.zoom); }, h.tall ? { dir: [1, -1.35, 0.75], zoom: 1.25 } : { dir: [1, -1.5, 0.6], zoom: 1.5 }) },
  shuttle: { file: "shuttle", settle: 7000, run: (h) => inPage(h, async (ctx, _v, a) => { const v = await ctx.show3dAlone(); ctx.setRenderMode("realistic"); v.frameFrom(a.dir); v.zoomBy(a.zoom); }, { dir: [1, -1, 0.45], zoom: 1.15 }) },
};

(async () => {
  const [dev, names, outArg] = process.argv.slice(2);
  const outDir = outArg || path.join(STORE, "raw", RAW[dev] || dev);
  fs.mkdirSync(outDir, { recursive: true });
  for (const name of names.split(",")) {
    const sc = SCREENS[name];
    if (!sc) { console.log(`no screen ${name}`); continue; }
    const t0 = Date.now();
    const { browser, page, device, errors } = await open(dev, { theme: "dark" });
    try {
      // the dev server alone serves a sample drawing; the shipped app has none
      await page.route("**/__sample.vwx", (r) => r.fulfill({ status: 404, body: "" }));
      await page.reload({ waitUntil: "load" });
      await page.waitForSelector("#welcome-new", { timeout: 60000 });
      await page.waitForTimeout(1200);
      const h = { page, dev, tall: device.height > device.width, ext: await appModule(page, "/src/app/ext.ts") };
      if (sc.file) {
        const abs = FILES[sc.file];
        const served = await serveFile(abs);
        const ok = await page.evaluate(async ({ ext, src, fname }) => {
          const ctx = (await import(ext)).appContext();
          const blob = await (await fetch(src)).blob();
          return ctx.openAnyFile(blob, fname);
        }, { ext: h.ext, src: served.url, fname: path.basename(abs).replace(/^scene\.vwx$/, sc.file === "house" ? "Hill House.vwx" : "Main Stage.vwx") });
        if (!ok) throw new Error("did not open");
        await page.waitForTimeout(1500);
        // the offer a Vectorworks file brings up ("Used to Vectorworks?"): answered "Not now", as a user would
        await page.evaluate(() => { const b = [...document.querySelectorAll("button")].find((x) => x.textContent.trim() === "Not now" && x.offsetParent); if (b) b.click(); });
      }
      await sc.run(h);
      await page.waitForTimeout(sc.settle || 4000);
      if (await page.evaluate(() => { const b = [...document.querySelectorAll("button")].find((x) => x.textContent.trim() === "Not now" && x.offsetParent); if (b) b.click(); return !!b; })) await page.waitForTimeout(900);
      // "Try sample" is shown by development builds only (welcome.ts, import.meta.env.DEV): as the shipped app has it
      await page.evaluate(() => { document.querySelectorAll(".toast").forEach((e) => e.remove()); const s = document.getElementById("welcome-sample"); if (s) s.hidden = true; });
      await page.screenshot({ path: path.join(outDir, `${name}.png`) });
      console.log(`${dev} ${name} ${((Date.now() - t0) / 1000).toFixed(0)}s${errors.length ? " errors: " + errors.slice(0, 2).join(" | ").slice(0, 200) : ""}`);
    } catch (e) {
      console.log(`${dev} ${name} FAILED ${String(e).slice(0, 300)}`);
    }
    await browser.close();
  }
})();
