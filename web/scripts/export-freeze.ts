// Measures how long a drawing export holds the page: the longest gap between two animation frames while the export runs, the
// total time, and the JS heap's peak, for each format and route (the page, or the worker where the format has one). A dev-server
// run in a real Chromium, on one public file (SAMPLE, default the Sweet Home 3D Loft).
//
//   npx tsx scripts/export-freeze.ts                      every format in FORMATS, page and worker routes
//   FORMATS=skp ROUTES=page npx tsx scripts/export-freeze.ts      (routes: page, worker (forced), auto (the gate))
//   SAMPLE=/path/to/file.vwx npx tsx scripts/export-freeze.ts
//   PROBE=1 ...                                  also the drawing's records: count, bytes, buffers, and a structured clone's time
//
// Each line: the format, the route, the file's size, the total, the worst frame gap and the heap peak.

import { execSync } from "node:child_process";
import { createReadStream, statSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { join, basename } from "node:path";
import { createServer } from "vite";

const SAMPLE = process.env.SAMPLE ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/sh3d/gallery_Loft_Apartment-compressed.sh3d");
const FORMATS = (process.env.FORMATS ?? "skp,dxf,eps,obj,glb,fbx").split(",");
const ROUTES = (process.env.ROUTES ?? "page,worker").split(",");
/** the formats with a worker route (drawingWrite.ts, and the others the route is measured for) */
const WORKER_FORMATS = ["skp", "dxf", "eps", "obj"];
const PORT = Number(process.env.FREEZE_PORT ?? 5495);

const req = createRequire(join(execSync("npm root -g", { encoding: "utf8" }).trim(), "x.js"));
const { chromium } = req("playwright") as { chromium: { launch(o: object): Promise<any> } };

const RECORDER = `window.__frames = { worst: 0, last: 0, on: false };
(() => { const f = window.__frames; const tick = (t) => { if (f.on) { if (f.last) f.worst = Math.max(f.worst, t - f.last); f.last = t; } requestAnimationFrame(tick); }; requestAnimationFrame(tick); })();`;

const server = await createServer({
  logLevel: "silent",
  server: { port: PORT, hmr: false, watch: null, forwardConsole: false },
  plugins: [
    {
      name: "freeze-sample",
      configureServer(s) {
        s.middlewares.use("/api/", (_req, res) => {
          res.statusCode = 404;
          res.end();
        });
        s.middlewares.use("/__sample", (_req, res) => {
          res.setHeader("content-length", statSync(SAMPLE).size);
          createReadStream(SAMPLE).pipe(res);
        });
      },
    },
  ],
});
await server.listen();
const url = server.resolvedUrls!.local[0]!;
const browser = await chromium.launch({ headless: true, args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist", "--enable-precise-memory-info"] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
page.setDefaultTimeout(600000);
const errors: string[] = [];
page.on("pageerror", (e: Error) => errors.push(e.message));
await page.addInitScript(`performance.setResourceTimingBufferSize(20000); ${RECORDER}`);
await page.goto(url);
await page.waitForFunction(`performance.getEntriesByType("resource").some((e) => /\\/src\\/app\\/ext\\.ts(\\?|$)/.test(e.name)) && !!document.querySelector("#welcome-new")`);
await page.evaluate("new Promise((r) => setTimeout(r, 1500))");
await page.evaluate(`(async () => {
  const at = (name) => performance.getEntriesByType("resource").map((e) => e.name).find((n) => n.includes("/src/" + name + "?") || n.endsWith("/src/" + name));
  window.__app = (await import(at("app/ext.ts"))).appContext();
  window.__fmt = await import(at("app/saveFormats.ts"));
  window.__aside = await import(at("app/exportAside.ts"));
})()`);
const t0 = Date.now();
await page.evaluate(`(async () => {
  const blob = await (await fetch("/__sample")).blob();
  await window.__app.openAnyFile(blob, ${JSON.stringify(basename(SAMPLE))});
  window.__app.fit(false);
})()`);
console.log(`opened ${basename(SAMPLE)} in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
await page.evaluate("new Promise((r) => setTimeout(r, 2000))");
const size = statSync(SAMPLE).size;
if (process.env.PROBE) {
  // the drawing's records: how many, how many bytes, and how many buffers they sit in (structured clone copies each buffer once)
  const probe = await page.evaluate(`(() => {
    const doc = window.__app.frontDrawing().session.doc;
    const t = performance.now();
    const d = doc.datas;
    const flatMs = performance.now() - t;
    const bufs = new Map();
    let bytes = 0;
    for (const r of d) { bytes += r.byteLength; bufs.set(r.buffer, (bufs.get(r.buffer) ?? 0) + r.byteLength); }
    let bufBytes = 0; for (const b of bufs.keys()) bufBytes += b.byteLength;
    const t2 = performance.now(); doc.holdsParts(); const holdMs = performance.now() - t2;
    const t3 = performance.now(); const copy = structuredClone(d); const copyMs = performance.now() - t3;
    return { records: d.length, bytes, buffers: bufs.size, bufferBytes: bufBytes, flatMs, holdMs, copyMs, holds: doc.holdsParts() };
  })()`);
  console.log("records", JSON.stringify(probe));
}
console.log(`file ${(size / 1e6).toFixed(1)} MB`);

for (const format of FORMATS) {
  for (const route of ROUTES) {
    // page: the workers off; worker: forced for every size; auto: the gate as a user gets it
    const aside = route !== "page";
    const forced = route === "worker";
    if (aside && !WORKER_FORMATS.includes(format)) continue;
    await page.evaluate(`(window.__aside.exportAside.on = ${aside}, window.__aside.exportAside.minTriangles = ${forced ? 0 : "null"}, window.__aside.exportAside.seed = 1)`);
    // the heap peak, sampled every 10 ms while the export runs
    await page.evaluate(`(window.__peak = 0, window.__sampler = setInterval(() => { window.__peak = Math.max(window.__peak, performance.memory?.usedJSHeapSize ?? 0); }, 10))`);
    await page.evaluate("Object.assign(window.__frames, { worst: 0, last: performance.now(), on: true })");
    const workersBefore = (await page.evaluate(`performance.getEntriesByType("resource").filter((e) => /drawingWrite\\.worker/.test(e.name)).length`)) as number;
    const start = Date.now();
    const out = await page.evaluate(`(async () => {
      const fmt = window.__fmt.SAVE_FORMATS.find((f) => f.id === ${JSON.stringify(format)});
      let got = null;
      const ok = await window.__app.writeDrawingAs(fmt, async (n, b) => { got = { size: b.size, name: n }; }, false);
      return ok ? got : false;
    })()`);
    const total = Date.now() - start;
    const worst = (await page.evaluate("(window.__frames.on = false, window.__frames.worst)")) as number;
    const peak = (await page.evaluate("(clearInterval(window.__sampler), window.__peak)")) as number;
    const workerRan = ((await page.evaluate(`performance.getEntriesByType("resource").filter((e) => /drawingWrite\\.worker/.test(e.name)).length`)) as number) > workersBefore;
    console.log(
      `${format.padEnd(5)} ${route.padEnd(7)} out ${out ? (out.size / 1e6).toFixed(2).padStart(7) + " MB" : "none".padStart(10)}  total ${String(total).padStart(6)} ms  ` +
        `worst frame gap ${worst.toFixed(0).padStart(6)} ms  heap peak ${(peak / 1e6).toFixed(0)} MB` +
        `  worker ran ${workerRan}`,
    );
  }
}
if (errors.length) console.log("page errors:", errors.join("; "));
await browser.close();
await server.close();
