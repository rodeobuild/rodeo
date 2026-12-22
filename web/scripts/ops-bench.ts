// Times the editor's everyday commands in a real Chromium, from the call to the frame that shows it: moves, colours, deletes,
// undo, groups, classes, layers, paste and new objects on big drawings. view-bench.ts times the views, edit-bench.ts the edits without an editor.
//
//   npx tsx scripts/ops-bench.ts                every drawing, a line a command
//   npx tsx scripts/ops-bench.ts dwg ifc        the drawings whose name has one of these words
//   npx tsx scripts/ops-bench.ts --top 12 --op "delete one" dwg     with the functions that took the most time in that command
//   npx tsx scripts/ops-bench.ts --3d           each command with the drawing in 3D, to the frame after its model is made again
//   npx tsx scripts/ops-bench.ts --more sh3d    the commands used less often
//   (--op <command> times one, --after <command> once that one has run, --top <n> profiles it)
//   npx tsx scripts/ops-bench.ts --same sh3d    each command in 3D: the view, which carries over what an edit left alone, against
//                                               one made from nothing: its picture, what is picked where, boxes and geometry count
//                                               (MODES=shaded,textured,dashed; pictures that differ go to the folder OUT)
//
// Each command runs three times (after one to warm up): the line gives the median, then the three. It needs Playwright and the
// public samples, as view-bench.ts does, and a machine with nothing else running. BENCH_PORT sets the port (5480 by default).

import { execSync } from "node:child_process";
import { createReadStream, existsSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { createServer } from "vite";

const DRAWINGS: readonly { readonly name: string; readonly file: string }[] = [
  { name: "vwx 2018, many records", file: "vwx/found-2026-12-07/Ladybug-sample_v2018.vwx" },
  { name: "dwg 2018 blocks", file: "dwg/found-2026-12-08/libredwg-2018-Dynblocks.dwg" },
  { name: "ifc4 house", file: "ifc/IFC4/ifc4rac_basic_sample_project.ifc" },
  { name: "dxf blocks, 2D", file: "dwg/found-2026-12-08/libredwg-2018-Dynblocks.dxf" },
  { name: "dgn plan, 2D", file: "dgn/V7/tika-dgn7/1264t.dgn" },
  { name: "dgn water mains, 2D", file: "dgn/V8/Water_distribution_mains.dgn" },
  { name: "sh3d home", file: "sh3d/gallery_Loft_Apartment-compressed.sh3d" },
  { name: "rvt omar", file: "rvt/found-2026-12-07b/omar-studio-34.rvt" },
  { name: "rvt 2022 basic, middling", file: "rvt/2022/rst_basic_2022.rvt" },
  { name: "jt 9.5 coffee maker", file: "jt/9.5/CoffeeMaker.jt" },
  { name: "glb avocado, large", file: "gltf/2.0/Avocado-glTF-Binary.glb" },
  { name: "nwc navisworks cache", file: "nwd/lichunk-008/rme_basic_sample_project.nwc" },
  { name: "fcstd core operations", file: "fcstd/freecad-1.1.1/core_operations.FCStd" },
  { name: "vwx bedlam floor plan, textures", file: "vwx/found-2026-12-08/bedlam-floor-plan/floor-plan.vwx" },
];
const SAMPLES = process.env.SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples");

/** Each command, run in the page: `s` the session, `ids` the layer's objects not in groups of the file's own making, `n` which run it is. */
const OPS: readonly [string, string][] = [
  ["select one", "d.setSelection([ids[(n * 37) % ids.length]])"],
  ["select 200", "d.setSelection(ids.slice(n, n + 200))"],
  ["move one", "s.moveObjects([ids[ids.length >> 1]], 10, 0)"],
  ["move 200", "s.moveObjects(ids.slice(0, 200), 10, 0)"],
  ["colour one", "s.setAttributes([ids[ids.length >> 1]], { penFore: 5 + n })"],
  ["class one", "s.setObjectClass([ids[ids.length >> 1]], n % 2 ? doc.classes()[0].index : doc.classes().at(-1).index)"],
  ["duplicate one", "s.duplicateObjects([ids[ids.length >> 1]], 50, 50)"],
  ["delete one", "s.deleteObjects([ids[(ids.length >> 1) + 5 + n]])"],
  ["undo", "s.undo()"],
  ["redo", "s.redo()"],
  ["draw a line", "s.addObjects(layer, [{ kind: 'line', a: { x: 0, y: 0 }, b: { x: 1000, y: 500 + n } }])"],
  ["group 20", "s.groupObjects(ids.slice(20 * n, 20 * n + 20))"],
  ["new class", "s.createClass('Bench ' + n)"],
  ["hide a class", "s.setClassVisibility(doc.classes()[0].index, n % 2 ? 'visible' : 'hidden')"],
  ["hide a layer", "s.setLayerVisibility(layer, n % 2 ? 'visible' : 'hidden')"],
  ["turn one", "s.transformObjects([ids[ids.length >> 1]], { a: 0, b: 1, c: -1, d: 0, e: 0, f: 0 })"],
  ["shadow one", "s.setDropShadow([ids[ids.length >> 1]], { offset: 0.1, angle: 315, blur: 0.05, opacity: 50, color: 0 })"],
  ["to the front", "s.arrangeObjects([ids[(ids.length >> 1) + n]], 'front')"],
  ["name one", "s.setObjectName(ids[ids.length >> 1], 'Bench name ' + n)"],
  ["copy 20", "window.__copied = s.copyObjects(ids.slice(0, 20))"],
  ["paste 20", "s.pasteObjects(layer, window.__copied, 100 * n, 100)"],
  ["to a layer", "s.setObjectLayer([ids[20 + n]], (doc.layers().find((l) => l.id !== layer) ?? { id: s.createLayer('Bench other', 'design', 50) }).id)"],
  ["new layer", "s.createLayer('Bench layer ' + n, 'design', 50)"],
  ["rename a class", "s.renameClass(doc.classes().at(-1).index, 'Bench renamed ' + n)"],
  ["make a symbol", "s.createSymbol([ids[40 + n]], 'Bench symbol ' + n)"],
  // the menu commands that act on the selection (Modify, View, Layers), called as the menus call them
  ["align 20", "window.__cmd.setSelection(ids.slice(20 * n, 20 * n + 20)); window.__cmd.alignSelection(window.__app.scene, 'left')"],
  ["distribute 20", "window.__cmd.setSelection(ids.slice(20 * n, 20 * n + 20)); window.__cmd.distributeSelection(window.__app.scene, 'horizontal')"],
  ["rotate 20", "window.__cmd.setSelection(ids.slice(20 * n, 20 * n + 20)); window.__cmd.rotateBy(window.__app.scene, 90)"],
  ["rotate each 20", "window.__cmd.setSelection(ids.slice(20 * n, 20 * n + 20)); window.__cmd.rotateEachBy(window.__app.scene, 90)"],
  ["mirror 20", "window.__cmd.setSelection(ids.slice(20 * n, 20 * n + 20)); window.__cmd.flipSelection(window.__app.scene, 'vertical')"],
  ["scale 20", "window.__cmd.setSelection(ids.slice(20 * n, 20 * n + 20)); window.__cmd.scaleBy(window.__app.scene, 1.1)"],
  ["align to grid 20", "window.__cmd.setSelection(ids.slice(20 * n, 20 * n + 20)); window.__cmd.alignToGrid(window.__app.scene, window.__app.view)"],
  ["select similar", "window.__cmd.setSelection([ids[(ids.length >> 1) + n]]); window.__sel.selectSimilar()"],
  ["zoom to 200", "window.__cmd.setSelection(ids.slice(0, 200)); window.__cmd.zoomToSelection(window.__app.scene, window.__app.view)"],
  ["isolate 200", "window.__cmd.setSelection(ids.slice(0, 200)); window.__vis.showSelectedObjectsOnly(window.__app.scene)"],
  ["unhide all", "window.__vis.unhideObjects()"],
  ["switch layer", "window.__cmd.setActiveLayer(doc.layers().find((l) => l.id !== layer && l.kind === 'design')?.id ?? layer)"],
  ["bytes to save", "doc.toBytes()"],
];

/** Commands used less often (--more), timed in place of OPS. */
const RARER: readonly [string, string][] = [
  ["turn 200", "s.transformObjects(ids.slice(0, 200), { a: 0, b: 1, c: -1, d: 0, e: 0, f: 0 })"],
  ["resize one", "s.transformObjects([ids[ids.length >> 1]], { a: 1.1, b: 0, c: 0, d: 1.1, e: 0, f: 0 })"],
  ["resize 200", "s.transformObjects(ids.slice(0, 200), { a: 1.1, b: 0, c: 0, d: 1.1, e: 0, f: 0 })"],
  ["raise one", "s.moveObjects3D([ids[ids.length >> 1]], 0, 0, 100)"],
  ["turn one in 3D", "s.rotateObjects3D([ids[ids.length >> 1]], [1, 0, 0], 15, [0, 0, 0])"],
  ["duplicate 200", "s.duplicateObjects(ids.slice(0, 200), 50, 50)"],
  ["delete 100", "s.deleteObjects(ids.slice(100 * n, 100 * n + 100))"],
  ["undo it", "s.undo()"],
  ["new worksheet", "s.createWorksheet({ name: 'Bench sheet ' + n, widths: [72], rowHeight: 14, rows: [[{ value: 'a' }]] })"],
  ["colour 200", "s.setAttributes(ids.slice(0, 200), { penFore: 5 + n })"],
  ["class of 200", "s.setObjectClass(ids.slice(0, 200), n % 2 ? doc.classes()[0].index : doc.classes().at(-1).index)"],
  ["group, ungroup", "s.ungroupObjects([].concat(s.groupObjects(ids.slice(20 * n, 20 * n + 20)) ?? []))"],
  ["class attributes", "s.setClassAttributes(doc.classes().at(-1).index, { penFore: 3 + n })"],
  ["duplicate a layer", "window.__layer = s.duplicateLayer(layer, 'Bench copy ' + n)"],
  ["delete a layer", "s.deleteLayer(doc.layers().filter((l) => l.kind === 'design' && l.id !== layer).at(-1).id)"],
  ["rename a layer", "s.renameLayer(layer, 'Bench ' + n)"],
  ["layer elevation", "s.setLayerElevation(layer, 100 * n)"],
  ["layer scale", "s.setLayerScale(layer, n % 2 ? 50 : 100)"],
  // (only objects without a name take one: each run names the next hundred; 0 ms where an import named them all)
  ["name 100", "s.setObjectNames(ids.slice(100 * n, 100 * n + 100).map((id, i) => ({ id, name: 'Bench ' + n + ' ' + i })))"],
  ["what to purge", "s.purgeable()"],
];

/** After those, what else can change what the 3D view shows (--same). */
const MORE: readonly [string, string][] = [
  ["undo two", "s.undo(); s.undo()"],
  ["redo one", "s.redo()"],
  ["select 40", "d.setSelection(ids.slice(0, 40))"],
  ["move them", "s.moveObjects(ids.slice(0, 40), 300, 0)"],
  ["show every class", "for (const c of doc.classes()) if (c.visibility !== 'visible') s.setClassVisibility(c.index, 'visible')"],
  ["hide the class of most", "const by = new Map(); for (const m of doc.model3d()) by.set(m.classIndex, (by.get(m.classIndex) ?? 0) + 1); s.setClassVisibility([...by].sort((a, b) => b[1] - a[1])[0][0], 'hidden')"],
  ["undo that", "s.undo()"],
  ["hide every layer", "for (const l of doc.layers()) s.setLayerVisibility(l.id, 'hidden')"],
  ["undo one layer", "s.undo()"],
  ["delete 30", "s.deleteObjects(ids.slice(0, 30))"],
  ["undo the delete", "s.undo()"],
  ["make a worksheet", "s.createWorksheet({ name: 'Bench sheet ' + n, widths: [72], rowHeight: 14, rows: [[{ value: 'a' }]] })"],
  ["delete all", "s.deleteObjects(ids)"],
  ["undo all", "s.undo()"],
];

/** Compares the 3D view after each command with one made from nothing. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function sameAsWhole(page: any): Promise<void> {
  const picture = async (): Promise<Buffer> => {
    await page.evaluate("window.__idle()");
    const view = page.locator("#view3d-host canvas").first();
    let last: Buffer = await view.screenshot();
    for (let k = 0; k < 14; k++) {
      await page.waitForTimeout(150);
      const next: Buffer = await view.screenshot();
      if (next.equals(last)) break;
      last = next;
    }
    return last;
  };
  // private fields and all: it is a dev server's page
  const facts = (): Promise<{ text: string; geometries: number; carried: readonly [number, number] | null }> =>
    page.evaluate(`(() => {
      const v = window.__app.view3d(), doc = window.__app.frontDrawing().session.doc;
      const r = document.querySelector("#view3d-host canvas").getBoundingClientRect();
      const hits = [];
      for (let y = 1; y < 24; y++) for (let x = 1; x < 32; x++) {
        const h = v.faceAt({ clientX: r.left + (r.width * x) / 32, clientY: r.top + (r.height * y) / 24 });
        hits.push(h ? h.objectId + h.point.map((n) => n.toFixed(3)) : "");
      }
      const boxes = [...v.boundsEach(new Set(doc.model3d().map((m) => m.objectId)))].map(([id, b]) => id + b.min + b.max).sort();
      const layers = [...v.layerBoxes].map(([l, b]) => l + b.min.toArray() + b.max.toArray()).sort();
      const runs = [...v.faces, ...v.edges].map((g) => g.merged.key + (g.mesh ?? g.lines).geometry.drawRange.count + (g.mesh ?? g.lines).geometry.boundingSphere.radius + g.runs.map((q) => v.objectIds[q.obj] + (v.partIds[q.part] ?? "")));
      return { text: JSON.stringify([hits, boxes, layers, runs]), geometries: v.renderer.info.memory.geometries, carried: window.__carried ?? null };
    })()`);
  await page.evaluate(`(() => {
    const v = window.__app.view3d(), had = v.merge;
    v.merge = function (m, f, e) { const all = [...f.values(), ...e.values()]; window.__carried = [all.filter((b) => b.kept).length, all.length]; return had.call(this, m, f, e); };
  })()`);
  // the import's message is over the view until then
  await page.waitForTimeout(9000);
  let steps = 0;
  let differ = 0;
  let changed = 0;
  const carried = [0, 0];
  for (const mode of (process.env.MODES ?? "shaded").split(",")) {
    await page.evaluate(`window.__app.view3d().setMode(${JSON.stringify(mode)})`);
    let before: Buffer = Buffer.alloc(0);
    for (const [op, text] of [...OPS.filter(([o]) => !/copy|paste|bytes|name|new class/.test(o)), ...MORE]) {
      const got = await page.evaluate(`window.__op(${JSON.stringify(text)}, 0).catch((e) => String(e))`);
      if (typeof got === "string" && got !== "no 3D model was made") {
        console.log(`  skipped ${op}: ${got.slice(0, 90)}`);
        continue;
      }
      const kept = await picture();
      const a = await facts();
      await page.evaluate(`(() => {
        const app = window.__app, v = app.view3d(), m = app.shownModel();
        v.clearModel(); v.setModel(m.meshes, app.frontDrawing().session.doc.resources(), []);
        v.visibleLayers = null; v.setVisibleLayers(m.layers);
      })()`);
      const whole = await picture();
      const b = await facts();
      steps++;
      if (!before.equals(kept)) changed++;
      before = kept;
      if (a.carried) a.carried.forEach((n, i) => (carried[i] += n));
      // a carried group drawn before it was hidden still has its buffers on the card, so there may be as many more as there are hidden
      const wrong = [...(kept.equals(whole) ? [] : ["picture"]), ...(a.text === b.text ? [] : ["picks, boxes or groups"]), ...(a.geometries < b.geometries || a.geometries > b.geometries + (a.carried?.[0] ?? 0) ? ["geometry count"] : [])];
      if (!wrong.length) continue;
      differ++;
      console.log(`  DIFFERENT ${mode}, ${op}: ${wrong.join(", ")}`);
      if (process.env.OUT && !kept.equals(whole)) for (const [k, png] of [["kept", kept], ["whole", whole]] as const) writeFileSync(join(process.env.OUT, `${mode}-${op.replaceAll(" ", "-")}-${k}.png`), png);
    }
  }
  console.log(`  ${steps} steps, ${differ} differ from a view made from nothing; the picture changed at ${changed}, ${carried[0]} of ${carried[1]} groups carried over`);
  if (differ) process.exitCode = 1;
}

const args = process.argv.slice(2);
const take = (flag: string): string | null => {
  const i = args.indexOf(flag);
  return i < 0 ? null : args.splice(i, 2)[1]!;
};
const top = Number(take("--top") ?? 0);
const only = take("--op");
const after = take("--after");
const flag = (name: string): boolean => args.includes(name) && args.splice(args.indexOf(name), 1).length > 0;
const same = flag("--same");
const more = flag("--more");
const in3d = flag("--3d") || same;
const req = createRequire(join(execSync("npm root -g", { encoding: "utf8" }).trim(), "x.js"));
const { chromium } = req("playwright");
const server = await createServer({
  logLevel: "silent",
  root: process.cwd(),
  server: { port: Number(process.env.BENCH_PORT ?? 5480), hmr: false, watch: null, forwardConsole: false },
  plugins: [
    {
      name: "bench-files",
      configureServer(s) {
        s.middlewares.use("/api/", (_q, res) => {
          res.statusCode = 404;
          res.end();
        });
        s.middlewares.use("/__bench/", (q, res) => {
          const f = join(SAMPLES, DRAWINGS[Number(q.url!.slice(1))]!.file);
          res.setHeader("content-length", statSync(f).size);
          createReadStream(f).pipe(res);
        });
      },
    },
  ],
});
await server.listen();
const url = server.resolvedUrls!.local[0]!;
const browser = await chromium.launch({ headless: true, args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] });

for (const [k, { name, file }] of DRAWINGS.entries()) {
  if (args.length && !args.some((w) => name.includes(w))) continue;
  if (!existsSync(join(SAMPLES, file))) continue;
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(600000);
  page.on("pageerror", (e: Error) => console.log(`  page error: ${e.message}`));
  await page.goto(url);
  await page.waitForFunction(`performance.getEntriesByType("resource").some((e) => /\\/src\\/app\\/ext\\.ts(\\?|$)/.test(e.name)) && !!document.querySelector("#welcome-new")`);
  const listed = await page.evaluate(`(async () => {
    const at = performance.getEntriesByType("resource").map((e) => e.name).find((n) => /\\/src\\/app\\/ext\\.ts(\\?|$)/.test(n));
    const app = (window.__app = (await import(at)).appContext());
    await app.openAnyFile(await (await fetch("/__bench/${k}")).blob(), ${JSON.stringify(basename(file))});
    app.fit(false);
    await new Promise((r) => setTimeout(r, 3000));
    if (${in3d}) await app.show3dAlone();
    const modAt = (name) => performance.getEntriesByType("resource").map((e) => e.name).find((n) => n.includes("/src/" + name + "?") || n.endsWith("/src/" + name));
    window.__cmd = await import(modAt("app/commands.ts"));
    // not every module is loaded yet: the page's own address for it, from the dev server, is the same module
    window.__sel = await import(modAt("app/selectSimilar.ts") ?? "/src/app/selectSimilar.ts");
    window.__vis = await import(modAt("app/objectVisibility.ts") ?? "/src/app/objectVisibility.ts");
    window.__idle = () => new Promise((r) => requestIdleCallback(() => setTimeout(r, 60), { timeout: 4000 }));
    window.__op = async (body, n) => {
      const d = app.frontDrawing(), s = d.session, doc = s.doc;
      const layer = doc.layers().map((l) => [l.id, doc.objects(l.id)]).sort((a, b) => b[1].length - a[1].length)[0][0];
      const all = doc.objects(layer).filter((o) => !o.id.includes("/"));
      const ids = all.filter((o) => o.type !== 11).map((o) => o.id);
      const f = new Function("d", "s", "doc", "layer", "ids", "n", body);
      // the menus' selection commands work on the active layer's objects: it is the layer the ids come from (not timed)
      if (body.indexOf("__cmd.") >= 0 && !/switch layer/.test(body)) window.__cmd.setActiveLayer(layer);
      const t = performance.now();
      f(d, s, doc, layer, ids, n);
      const js = performance.now() - t;
      if (${in3d}) {
        // the model is made a moment after the edit: until it has been (setModel), or none was asked for in half a second
        const v = app.view3d(), had = v.setModel;
        const made = await new Promise((r) => {
          v.setModel = (...a) => { delete v.setModel; const t1 = performance.now(); had.apply(v, a); window.__set = performance.now() - t1; r(true); };
          setTimeout(() => r(false), ${same ? 900 : 3000});
        });
        delete v.setModel;
        if (!made) return 'no 3D model was made';
      }
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 0))));
      return [js, performance.now() - t];
    };
    const doc = app.frontDrawing().session.doc;
    return doc.layers().reduce((n, l) => n + doc.objects(l.id).length, 0);
  })()`);
  console.log(`\n${name}: ${listed} objects`);
  if (same) {
    await sameAsWhole(page);
    await page.close();
    continue;
  }
  const cdp = await page.context().newCDPSession(page);
  if (top) {
    await cdp.send("Profiler.enable");
    await cdp.send("Profiler.setSamplingInterval", { interval: 200 });
  }
  for (const [op, body] of more ? RARER : OPS) {
    // what draws nothing in 3D
    if (in3d && /^(select|copy|paste|bytes|name|new class|switch layer|zoom)/.test(op)) continue;
    if (only && op !== only && op !== after && op !== "delete one" && !(only === "paste 20" && op === "copy 20")) continue;
    const profiled = top > 0 && (!only || op === only);
    const self = new Map<string, number>();
    const incl = new Map<string, number>();
    const times: [number, number][] = [];
    let failed = "";
    for (let n = 0; n < 4 && !failed; n++) {
      if (profiled && n) await cdp.send("Profiler.start");
      const got = await page.evaluate(`window.__op(${JSON.stringify(body)}, ${n}).catch((e) => String(e))`);
      if (profiled && n) {
        const { profile } = (await cdp.send("Profiler.stop")) as { profile: { nodes: any[]; samples: number[]; timeDeltas: number[] } };
        const by = new Map<number, string>();
        const up = new Map<number, number>();
        for (const x of profile.nodes) {
          for (const c of x.children ?? []) up.set(c, x.id);
          by.set(x.id, `${x.callFrame.functionName || "(anon)"} ${x.callFrame.url.replace(/^.*?\/(src|packages|node_modules)\//, "$1/").replace(/\?.*/, "")}:${x.callFrame.lineNumber + 1}`);
        }
        profile.samples.forEach((id, i) => {
          const ms = profile.timeDeltas[i]! / 3000;
          self.set(by.get(id)!, (self.get(by.get(id)!) ?? 0) + ms);
          const seen = new Set<string>();
          for (let at: number | undefined = id; at !== undefined; at = up.get(at)) seen.add(by.get(at)!);
          for (const f of seen) incl.set(f, (incl.get(f) ?? 0) + ms);
        });
      }
      if (typeof got === "string") failed = got;
      else if (n) times.push(got as [number, number]);
      await page.evaluate("window.__idle()");
    }
    const mid = (i: 0 | 1): string => times.map((t) => t[i]).sort((a, b) => a - b)[1]!.toFixed(1).padStart(7);
    console.log(failed ? `  ${op.padEnd(14)} ${failed.slice(0, 110)}` : `  ${op.padEnd(14)} ${mid(1)} ms shown, ${mid(0)} in the call   (${times.map((t) => t[1].toFixed(0)).join(", ")})`);
    if (profiled) {
      const most = (m: Map<string, number>): [string, number][] => [...m].filter(([f]) => !/^\((program|idle|root)\)/.test(f)).sort((a, b) => b[1] - a[1]).slice(0, top);
      console.log("    itself:");
      for (const [f, ms] of most(self)) console.log(`    ${ms.toFixed(2).padStart(8)}  ${f}`);
      console.log("    with what it calls:");
      for (const [f, ms] of most(incl)) console.log(`    ${ms.toFixed(2).padStart(8)}  ${f}`);
    }
  }
  await page.close();
}
await browser.close();
await server.close();
process.exit(0);
