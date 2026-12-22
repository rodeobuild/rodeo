// Times what someone drawing waits for, in a real Chromium: a file opening until it is drawn, and the main thread's work
// a frame while the plan pans, zooms, is hovered over, an object is picked and dragged, and the 3D view turns. flow-bench.ts
// times the converter's flows and edit-bench.ts the edits, both in Node; nothing else measures the editor itself.
//
//   npx tsx scripts/view-bench.ts                  every drawing, a line a step
//   npx tsx scripts/view-bench.ts ifc rhino        the drawings whose name has one of these words
//   npx tsx scripts/view-bench.ts --top 20 ifc     with the functions that took the most time themselves in each step
//
// It serves the editor itself (Vite, with no reloading) and needs Playwright: npm i -g playwright && npx playwright install
// chromium. The samples are flow-bench.ts's, public and outside the repository (SAMPLES). `work` is the main thread's time a
// frame (over 16 ms and frames are dropped), `worst` the longest time between two frames, `js` the part of the work that is
// script. Run it with nothing else running.

import { execSync } from "node:child_process";
import { createReadStream, existsSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { createServer } from "vite";

const DRAWINGS: readonly { readonly name: string; readonly file: string }[] = [
  { name: "vwx plan, symbols", file: "vwx/found-2026-12-21/onokennote-VectorworksTools/コンセントスイッチ照明サンプル.vwx" },
  { name: "vwx house, 3D", file: "vwx/found-2026-12-08/bedlam-floor-plan/floor-plan.vwx" },
  { name: "vwx 2018, many records", file: "vwx/found-2026-12-07/Ladybug-sample_v2018.vwx" },
  { name: "dwg 2018 blocks", file: "dwg/found-2026-12-08/libredwg-2018-Dynblocks.dwg" },
  { name: "ifc4 house", file: "ifc/IFC4/ifc4rac_basic_sample_project.ifc" },
  { name: "ifc2x3 clinic", file: "ifc/IFC2X3/Clinic_A_20110906.ifc" },
];

interface Cdp {
  send(method: string, params?: object): Promise<unknown>;
}
interface Page {
  goto(url: string): Promise<unknown>;
  evaluate<T>(fn: string | ((arg: never) => T | Promise<T>), arg?: unknown): Promise<T>;
  waitForFunction(fn: string, arg?: unknown, o?: object): Promise<unknown>;
  addInitScript(code: string): Promise<void>;
  setDefaultTimeout(ms: number): void;
  on(ev: "pageerror", fn: (e: Error) => void): void;
  context(): { newCDPSession(p: Page): Promise<Cdp> };
  close(): Promise<void>;
  keyboard: { press(key: string): Promise<void>; down(key: string): Promise<void>; up(key: string): Promise<void> };
  mouse: { move(x: number, y: number): Promise<void>; down(o?: object): Promise<void>; up(o?: object): Promise<void>; wheel(dx: number, dy: number): Promise<void> };
}
interface Browser {
  newPage(o: object): Promise<Page>;
  close(): Promise<void>;
}

const args = process.argv.slice(2);
const topAt = args.indexOf("--top");
const top = topAt >= 0 ? Number(args.splice(topAt, 2)[1]) : 0;
const SAMPLES = process.env.SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples");
const wanted = DRAWINGS.filter((d) => !args.length || args.some((a) => d.name.includes(a.toLowerCase())));

function playwright(): { chromium: { launch(o: object): Promise<Browser> } } {
  try {
    return createRequire(join(execSync("npm root -g", { encoding: "utf8" }).trim(), "x.js"))("playwright") as ReturnType<typeof playwright>;
  } catch {
    console.error("Playwright is not installed: npm i -g playwright && npx playwright install chromium");
    process.exit(2);
  }
}

/** The page's frames counted, and the longest wait between two, from `start` to `stop`. */
const RECORDER = `window.__frames = { n: 0, worst: 0, last: 0, on: false };
(() => { const f = window.__frames; const tick = (t) => { if (f.on) { f.n++; if (f.last) f.worst = Math.max(f.worst, t - f.last); f.last = t; } requestAnimationFrame(tick); }; requestAnimationFrame(tick); })();`;

/** The app's modules by the addresses the page loaded them from (another address would be another copy). */
const REACH = `(async () => {
  const at = (name) => performance.getEntriesByType("resource").map((e) => e.name).find((n) => n.includes("/src/" + name + "?") || n.endsWith("/src/" + name));
  window.__app = (await import(at("app/ext.ts"))).appContext();
})()`;

interface Node {
  id: number;
  callFrame: { functionName: string; url: string };
}

async function measure(page: Page, cdp: Cdp, what: string, run: () => Promise<void>): Promise<void> {
  const read = async (): Promise<Map<string, number>> => new Map(((await cdp.send("Performance.getMetrics")) as { metrics: { name: string; value: number }[] }).metrics.map((m) => [m.name, m.value]));
  if (top) await cdp.send("Profiler.start");
  await page.evaluate("Object.assign(window.__frames, { n: 0, worst: 0, last: 0, on: true })");
  const before = await read();
  await run();
  const after = await read();
  const f = await page.evaluate<{ n: number; worst: number }>("(window.__frames.on = false, { n: window.__frames.n, worst: window.__frames.worst })");
  const used = (k: string): number => 1000 * (after.get(k)! - before.get(k)!);
  const per = (ms: number): string => (ms / Math.max(1, f.n)).toFixed(1).padStart(7);
  console.log(`  ${what.padEnd(16)} work ${per(used("TaskDuration"))} ms a frame   js ${per(used("ScriptDuration"))}   worst ${f.worst.toFixed(0).padStart(5)} ms   ${String(f.n).padStart(4)} frames`);
  if (top) await listTop(cdp);
}

/** Stops the profiler and lists the functions with the most time of their own; `idle` adds how long the page waited. */
async function listTop(cdp: Cdp, idle = false): Promise<void> {
  const { profile } = (await cdp.send("Profiler.stop")) as { profile: { nodes: Node[]; samples: number[]; timeDeltas: number[] } };
  const by = new Map(profile.nodes.map((n) => [n.id, `${n.callFrame.functionName || "(anonymous)"} ${n.callFrame.url.replace(/^.*?\/(src|packages|node_modules)\//, "$1/").replace(/\?.*/, "")}`]));
  const self = new Map<string, number>();
  profile.samples.forEach((id, i) => self.set(by.get(id)!, (self.get(by.get(id)!) ?? 0) + profile.timeDeltas[i]! / 1000));
  for (const [name, ms] of [...self].filter(([n]) => !(idle ? /^\(root\)/ : /^\((idle|program|root)\)/).test(n)).sort((a, b) => b[1] - a[1]).slice(0, top)) console.log(`      ${ms.toFixed(1).padStart(8)} ms  ${name}`);
}

const found = wanted.filter((d) => existsSync(join(SAMPLES, d.file)));
const server = await createServer({
  logLevel: "silent",
  server: { port: 5470, hmr: false, watch: null, forwardConsole: false },
  plugins: [
    {
      name: "bench-files",
      configureServer(s) {
        // no server behind it: the editor signed out
        s.middlewares.use("/api/", (_req, res) => {
          res.statusCode = 404;
          res.end();
        });
        s.middlewares.use("/__bench/", (req, res) => {
          const file = join(SAMPLES, found[Number(req.url!.replace(/\D/g, ""))]!.file);
          res.setHeader("content-length", statSync(file).size);
          createReadStream(file).pipe(res);
        });
      },
    },
  ],
});
await server.listen();
const url = server.resolvedUrls!.local[0]!;
const browser = await playwright().chromium.launch({ headless: true, args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] });

const [W, H] = [1440, 900];
for (const [k, d] of found.entries()) {
  const page = await browser.newPage({ viewport: { width: W, height: H } });
  page.setDefaultTimeout(120000);
  page.on("pageerror", (e) => console.log(`  page error: ${e.message}`));
  await page.addInitScript(`performance.setResourceTimingBufferSize(20000); ${RECORDER}`);
  await page.goto(url);
  await page.waitForFunction(`performance.getEntriesByType("resource").some((e) => /\\/src\\/app\\/ext\\.ts(\\?|$)/.test(e.name)) && !!document.querySelector("#welcome-new")`);
  await page.evaluate("new Promise((r) => setTimeout(r, 1500))");
  await page.evaluate(REACH);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Performance.enable");
  if (top) {
    await cdp.send("Profiler.enable");
    await cdp.send("Profiler.setSamplingInterval", { interval: 500 });
  }
  // two frames with nothing more to do: what was asked for is drawn
  const settle = (): Promise<unknown> => page.evaluate("new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 0))))");
  console.log(d.name);
  // the second open has every module of the editor in (the dev server gives them one by one) and the WebAssembly compiled
  for (const what of ["open, drawn", "open again"]) {
    if (top) await cdp.send("Profiler.start");
    const t = await page.evaluate<number>(`(async () => {
    const blob = await (await fetch("/__bench/${k}")).blob();
    const t = performance.now();
    await window.__app.openAnyFile(blob, ${JSON.stringify(basename(d.file))});
    window.__app.fit(false);
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 0))));
    return performance.now() - t;
  })()`);
    console.log(`  ${what.padEnd(16)} ${t.toFixed(0).padStart(6)} ms`);
    if (top) await listTop(cdp, true);
    await page.evaluate("new Promise((r) => setTimeout(r, 1500))");
  }
  await page.evaluate("new Promise((r) => setTimeout(r, 2500))");
  // the drawing written out whole while someone works, as an autosave does: `worst` is the pause they feel
  await measure(page, cdp, "copy out", async () => {
    await page.evaluate("window.__app.documentBytes().then((b) => b.length)");
    await settle();
  });
  // the middle of the plan's canvas, and a sweep round it
  const c = await page.evaluate<{ x: number; y: number }>("(() => { const b = window.__app.canvas.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()");
  const sweep = async (steps: number, r: number): Promise<void> => {
    for (let i = 0; i <= steps; i++) {
      const a = (4 * Math.PI * i) / steps;
      await page.mouse.move(c.x + r * Math.sin(a), c.y + (r / 2) * Math.sin(2 * a));
      await page.evaluate("new Promise((r) => requestAnimationFrame(r))");
    }
  };
  await page.evaluate("window.__app.setTool('select')");
  await page.mouse.move(c.x, c.y);
  await settle();
  await measure(page, cdp, "hover", () => sweep(90, 250));
  await page.mouse.move(c.x, c.y);
  await page.mouse.down({ button: "middle" });
  await page.mouse.move(c.x + 50, c.y);
  const started = await page.evaluate<number>("window.__app.frontDrawing().visibleRect().x0");
  await page.mouse.move(c.x, c.y);
  await measure(page, cdp, "pan", () => sweep(90, 200));
  const panned = await page.evaluate<number>("window.__app.frontDrawing().visibleRect().x0");
  await page.mouse.up({ button: "middle" });
  await measure(page, cdp, "zoom", async () => {
    await page.keyboard.down("Control");
    for (let i = 0; i < 90; i++) {
      await page.mouse.wheel(0, i % 30 < 15 ? -40 : 40);
      await page.evaluate("new Promise((r) => requestAnimationFrame(r))");
    }
    await page.keyboard.up("Control");
  });
  if (panned === started) console.log("  (the plan did not pan)");
  await page.evaluate("window.__app.fit(false)");
  await settle();
  // an object from the middle of the biggest layer's
  const picked = await page.evaluate<string | null>(`(() => {
    const d = window.__app.frontDrawing(); const doc = d.session.doc;
    const layer = doc.layers().map((l) => doc.objects(l.id)).sort((a, b) => b.length - a.length)[0];
    const o = layer && layer.filter((x) => !x.id.includes("/"));
    // the first one from the middle that can be moved (a short wall joined to others may refuse)
    for (let i = 0; o && i < Math.min(o.length, 50); i++) {
      const one = o[(o.length >> 1) + i] ?? o[i];
      try { d.session.moveObjects([one.id], 10, 0); d.session.undo(); } catch { continue; }
      d.setActiveLayer(one.layerId); window.__one = one.id;
      return one.id;
    }
    return null;
  })()`);
  if (picked) {
    // the frames the trial move asked for are not the selection's
    await page.evaluate("new Promise((r) => setTimeout(r, 1500))");
    await measure(page, cdp, "select one", async () => {
      await page.evaluate("window.__app.frontDrawing().setSelection([window.__one])");
      await settle();
    });
    await measure(page, cdp, "select all", async () => {
      await page.evaluate("window.__app.frontDrawing().setSelection(window.__app.frontDrawing().session.doc.objects(window.__app.frontDrawing().activeLayerId()).map((o) => o.id))");
      await settle();
    });
    await page.evaluate("window.__app.frontDrawing().setSelection([window.__one])");
    await settle();
    await measure(page, cdp, "nudge ten times", async () => {
      for (let i = 0; i < 10; i++) {
        await page.evaluate("window.__app.frontDrawing().session.moveObjects([window.__one], 10, 0)");
        await settle();
      }
    });
  }
  const t3 = await page.evaluate<number>("(async () => { const t = performance.now(); await window.__app.show3dAlone(); await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 0)))); return performance.now() - t; })()");
  console.log(`  3D view, drawn   ${t3.toFixed(0).padStart(6)} ms`);
  await page.evaluate("new Promise((r) => setTimeout(r, 2000))");
  await page.mouse.move(c.x, c.y);
  await measure(page, cdp, "3D hover", () => sweep(90, 250));
  await page.mouse.move(c.x, c.y);
  await page.mouse.down({ button: "middle" });
  await measure(page, cdp, "3D turn", () => sweep(90, 200));
  await page.mouse.up({ button: "middle" });
  await page.close();
}
await browser.close();
await server.close();
process.exit(0);
