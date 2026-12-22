// Times what someone drawing waits for, in a real Chromium: a file opening until it is drawn, and the main thread's work
// a frame while the plan pans, zooms, is hovered over, an object is picked and dragged, and the 3D view turns. flow-bench.ts
// times the converter's flows and edit-bench.ts the edits, both in Node; nothing else measures the editor itself.
//
//   npx tsx scripts/view-bench.ts                  every drawing, a line a step
//   npx tsx scripts/view-bench.ts ifc rhino        the drawings whose name has one of these words
//   npx tsx scripts/view-bench.ts --top 20 ifc     with the functions that took the most time themselves in each step
//
// Every step runs once to warm up and then three times; the line shows the median `worst` and `work` of the three, and
// their `worst` in turn so a noisy run shows. BENCH_PORT sets the port (5470 by default).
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
  // the editor's own commands (what its menus and keys call), the symbol editor and the save formats
  window.__cmd = await import(at("app/commands.ts"));
  window.__sym = await import(at("app/symbolEdit.ts"));
  window.__fmt = await import(at("app/saveFormats.ts"));
})()`;

interface Profile {
  nodes: Node[];
  samples: number[];
  timeDeltas: number[];
}
interface Node {
  id: number;
  callFrame: { functionName: string; url: string };
  children?: number[];
}

interface Edit {
  /** before each run, not measured */
  readonly setup?: () => Promise<unknown>;
  /** after each run, not measured: puts the drawing back */
  readonly teardown?: () => Promise<unknown>;
}

/** The profiles of the timed runs of the step being measured (--top). */
const profiles: Profile[] = [];

/** One run, timed: the frames and the work the main thread did while `run` ran. */
async function timed(page: Page, cdp: Cdp, run: () => Promise<unknown>): Promise<{ n: number; worst: number; work: number; js: number; ret: unknown }> {
  const read = async (): Promise<Map<string, number>> => new Map(((await cdp.send("Performance.getMetrics")) as { metrics: { name: string; value: number }[] }).metrics.map((m) => [m.name, m.value]));
  // the gap counts from the start of the run to the first frame, and from the last frame to the end (a run with no frame in it
  // is one stall, not nothing)
  await page.evaluate("Object.assign(window.__frames, { n: 0, worst: 0, last: performance.now(), on: true })");
  const before = await read();
  // with --top, the profile covers this run alone (not the set-up or the undo around it)
  if (top) await cdp.send("Profiler.start");
  const ret = await run();
  if (top) profiles.push(((await cdp.send("Profiler.stop")) as { profile: Profile }).profile);
  const after = await read();
  const f = await page.evaluate<{ n: number; worst: number }>("(window.__frames.on = false, { n: window.__frames.n, worst: Math.max(window.__frames.worst, performance.now() - window.__frames.last) })");
  const used = (k: string): number => 1000 * (after.get(k)! - before.get(k)!);
  return { n: f.n, worst: f.worst, work: used("TaskDuration"), js: used("ScriptDuration"), ret };
}

const median = (xs: readonly number[]): number => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;

/** One line for a step: the median of three runs after one warm-up. */
async function measure(page: Page, cdp: Cdp, what: string, run: () => Promise<unknown>, edit: Edit = {}): Promise<void> {
  if (edit.setup) await edit.setup();
  await run();
  if (edit.teardown) await edit.teardown();
  profiles.length = 0;
  const runs: Awaited<ReturnType<typeof timed>>[] = [];
  for (let i = 0; i < 3; i++) {
    if (edit.setup) await edit.setup();
    runs.push(await timed(page, cdp, run));
    if (edit.teardown) await edit.teardown();
  }
  const work = median(runs.map((r) => r.work)), js = median(runs.map((r) => r.js)), worst = median(runs.map((r) => r.worst)), n = median(runs.map((r) => r.n));
  const per = (ms: number): string => (ms / Math.max(1, n)).toFixed(1).padStart(7);
  const ret = runs[0]!.ret === undefined ? "" : `   -> ${JSON.stringify(runs[0]!.ret)}`;
  console.log(`  ${what.padEnd(22)} work ${per(work)} ms a frame   js ${per(js)}   worst ${worst.toFixed(0).padStart(5)} ms   ${String(n).padStart(4)} frames   runs ${runs.map((r) => r.worst.toFixed(0)).join(" ")}${ret}`);
  if (top) listTop(profiles);
}

/** Stops the profiler and lists the functions with the most time of their own; `idle` adds how long the page waited. */
function listTop(runs: readonly Profile[], idle = false): void {
  const by = new Map<number, string>();
  const self = new Map<string, number>();
  const total = new Map<string, number>();
  for (const profile of runs) {
    by.clear();
    for (const n of profile.nodes) by.set(n.id, `${n.callFrame.functionName || "(anonymous)"} ${n.callFrame.url.replace(/^.*?\/(src|packages|node_modules)\//, "$1/").replace(/\?.*/, "")}`);
    profile.samples.forEach((id, i) => self.set(by.get(id)!, (self.get(by.get(id)!) ?? 0) + profile.timeDeltas[i]! / 1000));
    // BENCH_INCLUSIVE=1: the functions on the stacks of the samples, with their callers' time too (each counted once a sample)
    if (process.env.BENCH_INCLUSIVE) {
      const parent = new Map<number, number>();
      for (const n of profile.nodes) for (const c of n.children ?? []) parent.set(c, n.id);
      profile.samples.forEach((id, i) => {
        const seen = new Set<string>();
        for (let at: number | undefined = id; at !== undefined; at = parent.get(at)) {
          const name = by.get(at)!;
          if (!seen.has(name)) (seen.add(name), total.set(name, (total.get(name) ?? 0) + profile.timeDeltas[i]! / 1000));
        }
      });
    }
  }
  const per = (ms: number): number => ms / Math.max(1, runs.length);
  for (const [name, ms] of [...self].filter(([n]) => !(idle ? /^\(root\)/ : /^\((idle|program|root)\)/).test(n)).sort((a, b) => b[1] - a[1]).slice(0, top)) console.log(`      ${per(ms).toFixed(1).padStart(8)} ms  ${name}`);
  for (const [name, ms] of [...total].filter(([n]) => !/^\((idle|program|root)\)/.test(n)).sort((a, b) => b[1] - a[1]).slice(0, top)) console.log(`      ${per(ms).toFixed(1).padStart(8)} ms  total  ${name}`);
}

const found = wanted.filter((d) => existsSync(join(SAMPLES, d.file)));
const server = await createServer({
  logLevel: "silent",
  server: { port: Number(process.env.BENCH_PORT ?? 5470), hmr: false, watch: null, forwardConsole: false },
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
    if (top) listTop([((await cdp.send("Profiler.stop")) as { profile: Profile }).profile], true);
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
  if (picked) {
    // the edits below act on the biggest layer's first 1,000 objects (fewer when it has fewer), through the editor's own
    // commands; each one is put back by an undo outside the measured run
    const info = await page.evaluate<{ count: number; other: boolean; cls: number; sym: number | null; symId: string | null }>(`(() => {
      const doc = window.__app.frontDrawing().session.doc;
      const layers = doc.layers().map((l) => ({ id: l.id, objs: doc.objects(l.id).filter((x) => !x.id.includes("/")) })).filter((l) => l.objs.length).sort((a, b) => b.objs.length - a.objs.length);
      window.__layer = layers[0].id; window.__other = layers[1] ? layers[1].id : null;
      window.__many = layers[0].objs.slice(0, 1000).map((x) => x.id);
      const sym = layers.flatMap((l) => l.objs).find((x) => x.kind === "symbol" && x.symbol !== undefined) ?? null;
      return { count: window.__many.length, other: !!window.__other, cls: doc.object(window.__many[0]).classIndex, sym: sym ? sym.symbol : null, symId: sym ? sym.id : null };
    })()`);
    console.log(`  (${info.count} objects in the first 1,000 of the biggest layer)`);
    const select = (ids: string): Promise<unknown> => page.evaluate(`window.__app.frontDrawing().setSelection(${ids})`);
    const undo = (times: number): Promise<unknown> => page.evaluate(`(() => { for (let i = 0; i < ${times}; i++) window.__cmd.undo(); })()`);
    await measure(page, cdp, "undo + redo, 1 move", async () => {
      await page.evaluate("window.__cmd.undo()");
      await settle();
      await page.evaluate("window.__cmd.redo()");
      await settle();
    }, { setup: () => page.evaluate("window.__cmd.moveObjects([window.__one], 10, 0)") });
    await measure(page, cdp, "undo + redo, 1000 moves", async () => {
      await page.evaluate("window.__cmd.undo()");
      await settle();
      await page.evaluate("window.__cmd.redo()");
      await settle();
    }, { setup: () => page.evaluate("window.__cmd.moveObjects(window.__many, 10, 0)") });
    await measure(page, cdp, "copy + paste 1000", async () => {
      await page.evaluate("window.__cmd.copySelection()");
      await page.evaluate("window.__cmd.paste(window.__app.view)");
      await settle();
    }, { setup: () => select("window.__many"), teardown: () => undo(1) });
    await measure(page, cdp, "duplicate 1000", async () => {
      await page.evaluate("window.__cmd.duplicateObjects(window.__many, 0)");
      await settle();
    }, { setup: () => select("window.__many"), teardown: () => undo(1) });
    await measure(page, cdp, "delete 1000", async () => {
      await page.evaluate("window.__cmd.deleteObjects(window.__many)");
      await settle();
    }, { setup: () => select("window.__many"), teardown: () => undo(1) });
    if (info.other) await measure(page, cdp, "change active layer", async () => {
      await page.evaluate("window.__cmd.setActiveLayer(window.__other)");
      await settle();
      await page.evaluate("window.__cmd.setActiveLayer(window.__layer)");
      await settle();
    });
    await measure(page, cdp, "hide + show layer", async () => {
      await page.evaluate("window.__app.frontDrawing().session.setLayerVisibility(window.__layer, 'hidden')");
      await settle();
      await page.evaluate("window.__app.frontDrawing().session.setLayerVisibility(window.__layer, 'visible')");
      await settle();
    });
    await measure(page, cdp, "hide + show class", async () => {
      await page.evaluate(`window.__app.frontDrawing().session.setClassVisibility(${info.cls}, 'hidden')`);
      await settle();
      await page.evaluate(`window.__app.frontDrawing().session.setClassVisibility(${info.cls}, 'visible')`);
      await settle();
    });
    await measure(page, cdp, "all selected, panels", async () => {
      await page.evaluate("window.__cmd.selectAll(window.__app.scene)");
      await page.evaluate("window.__app.palettes.show('resources')");
      await settle();
    }, { teardown: () => page.evaluate("window.__cmd.setSelection([window.__one])") });
    await measure(page, cdp, "group 1000", async () => {
      await page.evaluate("window.__cmd.groupSelection()");
      await settle();
    }, { setup: () => select("window.__many"), teardown: () => undo(1) });
    await measure(page, cdp, "ungroup 1000", async () => {
      await page.evaluate("window.__cmd.ungroupSelection()");
      await settle();
    }, { setup: async () => { await select("window.__many"); await page.evaluate("window.__cmd.groupSelection()"); await settle(); }, teardown: () => undo(2) });
    if (info.sym !== null) await measure(page, cdp, "edit symbol, leave", async () => {
      await page.evaluate(`window.__sym.editSymbol(${info.sym})`);
      await settle();
      await page.evaluate("window.__sym.exitSymbol()");
      await settle();
    }, { setup: () => select(`[${JSON.stringify(info.symId)}]`) });
    await measure(page, cdp, "save .rodeo", () => page.evaluate(`(async () => {
      const ok = await window.__app.writeDrawingAs(window.__fmt.RODEO_FORMAT, async (n, b) => { window.__out = b.size; }, false);
      return ok ? window.__out : false;
    })()`));
    // the exports as File > Export runs them, with the dialog's default choices; the PDF's dialog is pressed for it
    for (const [id, label] of [["dxf", "DXF"], ["pdf", "PDF"], ["ifc", "IFC"], ["3dm", "3DM"], ["obj", "OBJ"]] as const) {
      await measure(page, cdp, `export ${label}`, () => page.evaluate(`(async () => {
        const fmt = window.__fmt.SAVE_FORMATS.find((f) => f.id === "${id}");
        const done = window.__app.writeDrawingAs(fmt, async (n, b) => { window.__out = [n, b.size]; }, false);
        if ("${id}" === "pdf") for (let i = 0; i < 400; i++) {
          await new Promise((r) => setTimeout(r, 25));
          const b = [...document.querySelectorAll("button")].find((x) => x.textContent.trim() === "Export");
          if (b) { b.click(); break; }
        }
        return (await done) ? window.__out : false;
      })()`));
    }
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
