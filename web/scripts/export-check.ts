// Checks that a big export written in a worker (ifcWrite.ts, and the others as they move) gives the same bytes as the same export
// written on the page, in a real Chromium: each public file is opened, changed by one move (so it is written, not handed back as it
// was opened), and its export written twice, once with the worker (exportAside.on) and once on the page. The GUIDs and the date are
// fixed (exportAside.seed reseeds crypto.getRandomValues and Math.random before each write, in the page and in the worker; the
// date is the page's `new Date()`), so the two files are the same bytes if the code is the same.
//
//   npx tsx scripts/export-check.ts                 every format in FORMATS, every sample
//   npx tsx scripts/export-check.ts ifc             the formats with a word in their name
//
// Each line: the file, the format, the size, whether the worker took the export (its module script was fetched), the two
// SHA-256 digests (equal or not) and the worst frame of each route. Exit 1 when any pair differs.
// Samples: the public version samples (SAMPLES below, outside the repository). Run with nothing else heavy.

import { execSync } from "node:child_process";
import { createReadStream, existsSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { join, basename } from "node:path";
import { createServer } from "vite";

const SAMPLES = process.env.SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples");
/** Public files of different formats, opened as the editor opens them. */
const FILES: readonly string[] = [
  "ifc/IFC4/AC20-FZK-Haus.ifc",
  "ifc/IFC4/AC-20-Smiley-West-10-Bldg.ifc",
  "ifc/IFC4/ifc4rac_basic_sample_project.ifc",
  "ifc/IFC2X3/Building-Architecture.ifc",
  "ifc/IFC2X3/AP14-Two-Building.ifc",
  "sh3d/gallery_Loft_Apartment-compressed.sh3d",
  "dxf/AC1012/example_r13.dxf",
  "skp/SU2025/openskp_Untitled.skp",
  "3dm/rhino3dm-tests/sphereDecals.3dm",
  "vwx/found-2026-12-07/Ladybug-sample_v2018.vwx",
  // 31 solids whose faces the page's Parasolid decoder gives
  "vwx/found-2026-12-08/bedlam-bedlam-v2/bedlam-v2.vwx",
];
/** DUMP=<folder>: the two routes' bytes are kept there (small files only: a debugging aid) */
const DUMP = process.env.DUMP;
const dumpBytes = DUMP ? "await (async () => { const u = new Uint8Array(await b.arrayBuffer()); let s = ''; for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192)); return btoa(s); })()" : "null";
/** The formats whose export is checked: each has a worker route. */
const FORMATS: readonly string[] = ["ifc", "3dm", "3mf", "dae", "skp", "dxf", "eps", "obj", "emf", "3ds", "pdf", "step", "iges"];

const args = process.argv.slice(2);
const formats = FORMATS.filter((f) => !args.length || args.some((a) => f.includes(a)));
// ONLY=<text> checks the files whose path has that text (a quick look at one file)
const files = FILES.filter((f) => existsSync(join(SAMPLES, f)) && (!process.env.ONLY || f.includes(process.env.ONLY)));
if (!process.env.ONLY && files.length < 8) {
  console.log(`only ${files.length} of ${FILES.length} sample files are here: ${SAMPLES}`);
  process.exit(2);
}

const req = createRequire(join(execSync("npm root -g", { encoding: "utf8" }).trim(), "x.js"));
let chromium: { launch(o: object): Promise<any> };
try {
  chromium = (req("playwright") as { chromium: typeof chromium }).chromium;
} catch {
  console.error("Playwright is not installed: npm i -g playwright && npx playwright install chromium");
  process.exit(2);
}

/** The frame recorder: the longest time between two frames while the export runs. */
const RECORDER = `window.__frames = { worst: 0, last: 0, on: false };
(() => { const f = window.__frames; const tick = (t) => { if (f.on) { if (f.last) f.worst = Math.max(f.worst, t - f.last); f.last = t; } requestAnimationFrame(tick); }; requestAnimationFrame(tick); })();`;

const server = await createServer({
  logLevel: "silent",
  server: { port: Number(process.env.BENCH_PORT ?? 5497), hmr: false, watch: null, forwardConsole: false },
  plugins: [
    {
      name: "check-files",
      configureServer(s) {
        // no server behind it: the editor signed out
        s.middlewares.use("/api/", (_req, res) => {
          res.statusCode = 404;
          res.end();
        });
        s.middlewares.use("/__sample/", (req, res) => {
          const file = join(SAMPLES, files[Number(req.url!.replace(/\D/g, ""))]!);
          res.setHeader("content-length", statSync(file).size);
          createReadStream(file).pipe(res);
        });
      },
    },
  ],
});
await server.listen();
const url = server.resolvedUrls!.local[0]!;
const browser = await chromium.launch({ headless: true, args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] });

let failures = 0;
let written = 0;
/** solids the page had decoded when a file of them was written */
let solids = 0;
/** files whose worker route ran (a drawing under the module's gate stays on the page, and is compared as such) */
let workerRuns = 0;
console.log(`formats ${formats.join(", ")}; ${files.length} files`);
for (const format of formats) {
  for (const [k, file] of files.entries()) {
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
    await page.evaluate(`(async () => {
      const blob = await (await fetch("/__sample/${k}")).blob();
      await window.__app.openAnyFile(blob, ${JSON.stringify(basename(file))});
      window.__app.fit(false);
    })()`);
    await page.evaluate("new Promise((r) => setTimeout(r, 2000))");
    // what the 3D is made with that isn't in the records goes to the worker too: a resolution that isn't the default, and the
    // Parasolid solids the page has decoded (asked for by its 3D, and waited for)
    await page.evaluate(`(async () => {
      const at = (name) => performance.getEntriesByType("resource").map((e) => e.name).find((n) => n.includes(name));
      (await import(at("/packages/vwx/src/model3d.ts"))).setTurnSteps(20);
      const xt = await import(at("/packages/vwx/src/parasolid.ts"));
      const { decodeWaitingXt } = await import(at("/src/app/parasolidDecode.ts"));
      window.__app.frontDrawing().session.doc.model3d();
      const n = xt.xtAnswered() + xt.waitingXt();
      decodeWaitingXt(() => {});
      const until = performance.now() + 60000;
      while (xt.xtAnswered() < n && performance.now() < until) await new Promise((r) => setTimeout(r, 200));
      window.__solids = xt.xtAnswered();
    })()`);
    // one move, so the drawing is written rather than handed back as it was opened
    await page.evaluate(`(() => { const d = window.__app.frontDrawing(); const doc = d.session.doc; const o = doc.layers().flatMap((l) => doc.objects(l.id)).find((x) => !x.id.includes("/")); if (o) d.session.moveObjects([o.id], 10, 0);
      // and a cylinder, whose sides are as many as the resolution says
      const layer = doc.layers().find((l) => l.kind === "design");
      if (layer) d.session.extrudeObjects([d.session.addObject(layer.id, { kind: "arc", center: { x: 0, y: 0 }, radius: 450, startAngle: 0, sweepAngle: 360 })], 500); })()`);
    solids += (await page.evaluate("window.__solids")) as number;
    const routes: Record<string, { digest: string; size: number; worker: boolean; worst: number; ms: number; bytes?: string | null }> = {};
    // the routes in order: ROUTES=false,false,true (page, page again, worker) checks that a page's writes repeat
    const order = (process.env.ROUTES ?? "true,false").split(",").map((x) => x.trim() === "true");
    for (const aside of order) {
      // the writers' random numbers are fixed (seed 1 before each write, on the page and in the worker alike)
      // the worker route forces the worker for every size (minTriangles 0); the page route switches the workers off
      await page.evaluate(`(window.__aside.exportAside.on = ${aside}, window.__aside.exportAside.minTriangles = ${aside ? 0 : "null"}, window.__aside.exportAside.seed = 1)`);
      const before = await page.evaluate(`performance.getEntriesByType("resource").filter((e) => /(ifcWrite|rhinoWrite|modelWrite|drawingWrite)\\.worker/.test(e.name)).length`);
      await page.evaluate("Object.assign(window.__frames, { worst: 0, last: performance.now(), on: true })");
      const t0 = performance.now();
      const out = await page.evaluate(`(async () => {
        const fmt = window.__fmt.SAVE_FORMATS.find((f) => f.id === ${JSON.stringify(format)});
        try {
          let got = false;
          // PDF, STEP and IGES always ask their options: the first ones, once the dialog is up
          if (["pdf", "step", "iges"].includes(fmt.id)) {
            const press = setInterval(() => {
              const b = [...document.querySelectorAll("button")].find((x) => ["Export", "OK"].includes(x.textContent.trim()) && x.offsetParent);
              if (b) { clearInterval(press); b.click(); }
            }, 20);
          }
          const ok = await window.__app.writeDrawingAs(fmt, async (n, b) => {
            const digest = [...new Uint8Array(await crypto.subtle.digest("SHA-256", await b.arrayBuffer()))].map((x) => x.toString(16).padStart(2, "0")).join("");
            got = { size: b.size, digest, bytes: ${dumpBytes} };
          }, false);
          return ok ? got : false;
        } finally {
          // (the clock and the random numbers stay seeded for the rest of the page, which a check opens afresh)
        }
      })()`);
      const ms = performance.now() - t0;
      const worst = await page.evaluate("(window.__frames.on = false, window.__frames.worst)") as number;
      const after = await page.evaluate(`performance.getEntriesByType("resource").filter((e) => /(ifcWrite|rhinoWrite|modelWrite|drawingWrite)\\.worker/.test(e.name)).length`);
      // a drawing with nothing to write (no 3D objects, say) gives no file on either route: it is left out, and says so
      if (!out) break;
      if (DUMP && out.bytes) writeFileSync(join(DUMP, `${basename(file)}.${aside ? "worker" : "page"}.bin`), Buffer.from(out.bytes, "base64"));
      routes[aside ? "worker" : "page"] = { ...out, worker: after > before, worst, ms };
      if (process.env.ROUTES) console.log(`    ${aside ? "worker" : "page  "} write: ${out.size} bytes ${out.digest.slice(0, 12)} worker-run ${after > before}`);
    }
    if (!routes.worker || !routes.page) {
      console.log(`  ${basename(file).padEnd(34)} ${format}  no file to write: the editor refuses this export for this drawing (left out)`);
      await page.close();
      continue;
    }
    written++;
    const w = routes.worker, p = routes.page;
    const same = w.digest === p.digest && w.size === p.size;
    if (!same) failures++;
    if (w.worker) workerRuns++;
    console.log(
      `  ${basename(file).padEnd(34)} ${format}  ${(p.size / 1e6).toFixed(2).padStart(8)} MB  ${same ? "same" : "DIFFERENT"}  ` +
        `${w.worker ? "worker" : "no worker"} ${w.digest.slice(0, 12)}  worst frame: worker ${w.worst.toFixed(0)} ms, page ${p.worst.toFixed(0)} ms; in all: worker ${w.ms.toFixed(0)} ms, page ${p.ms.toFixed(0)} ms` +
        (errors.length ? `  page errors: ${errors.join("; ")}` : ""),
    );
    await page.close();
  }
}
await browser.close();
await server.close();
if (written < 8) console.log(`only ${written} files gave an export to compare: at least 8 are needed`);
if (workerRuns < 3) console.log(`the worker route ran for ${workerRuns} files: at least 3 are needed for the check to mean anything`);
console.log(failures ? `${failures} failed` : `all ${written} the same; the worker route ran for ${workerRuns}; ${solids} solids decoded on the page`);
process.exit(failures || written < 8 || workerRuns < 3 ? 1 : 0);
