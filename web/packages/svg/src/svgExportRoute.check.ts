// Times Export SVG's writer in the TypeScript (svgFromGather) and in svg.wasm (operation 30) on every public Vectorworks
// sample and on made-up drawings of 300 to 100,000 objects of every kind addObjects makes, and checks that the route's gate
// (moduleWritesSvg in write.ts, on the gathered objects' count) never sends a drawing to the module that it writes slower,
// warm or on a fresh instance's first call, and that the routed export is the TypeScript's to the byte.
// Run from web/: node --expose-gc --import tsx packages/svg/src/svgExportRoute.check.ts </dev/null
//
// Both writers take the same gathered input, so their parts are compared before they are timed, and the gather (the same
// on either side) is left out of the timing. Each first call starts from a collected heap with neither side's answer held,
// the module's on an instance made from the module compiled once, as the editor's slot renews it, and is the best of
// ROUTE_FIRSTS fresh starts (default 3; the route checks run with 9, solo, RUST.md rule 6).
//
// The operation 40 first call is timed as the editor has it: after the module's warm-up (write.ts's WARM_GATHER, which
// formatWarm.ts's warmExports runs when File > Export opens), not on a module nothing has run. That is the editor's real
// state, so the criterion is the warmed first call; the op 30 first call is timed unwarmed, as before (op 30 has no warm-up).

import { readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { encodeValue, HandedToTypeScript } from "@rodeo.build/format";
import { openVwx } from "@rodeo.build/vwx";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import type { HatchFill, NewShape, Pt, VwxDocument } from "@rodeo.build/vwx/types";
import { wasm } from "./wasm.ts";
import { designShown, exportSvgParts, exportSvgPartsTs, flatGather, gatherSvg, moduleWritesSvg, svgEntries, svgFromGather, type SvgGather, svgHatched } from "./write.ts";

const ROOT = process.env.SVG_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/vwx");
const MODULE = await WebAssembly.compile(readFileSync(new URL("../svg.wasm", import.meta.url)));
const gc = (globalThis as { gc?: () => void }).gc ?? (() => {
  throw new Error("run with node --expose-gc: a first call must start from a collected heap");
});
const walk = (d: string): string[] => readdirSync(d).sort().flatMap((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : /\.vwx$/i.test(n) ? [join(d, n)] : []));

let failures = 0;
const fail = (what: string): void => {
  failures++;
  console.log(`FAIL ${what}`);
};
const ms = (f: () => unknown): number => {
  const s = performance.now();
  f();
  return performance.now() - s;
};
const best = (f: () => unknown): number => Math.min(ms(f), ms(f), ms(f));
const FIRSTS = Number(process.env.ROUTE_FIRSTS ?? 3);
/** The best of FIRSTS first calls of `f`, each after `fresh` (a new instance, for the module) from a collected heap. */
async function firstCall(fresh: () => unknown, f: () => unknown): Promise<number> {
  let b = Infinity;
  for (let k = 0; k < FIRSTS; k++) {
    await fresh();
    gc();
    b = Math.min(b, ms(f));
  }
  return b;
}

interface Row {
  drawing: string;
  entries: number;
  hatched: number;
  tsFirst: number;
  ts: number;
  modFirst: number;
  mod: number;
  flatFirst: number;
  flat: number;
  encodeUs: number;
  routed: boolean;
}
const rows: Row[] = [];
let routedSame = 0;
/** A public sample's hatch, laid on the made-up drawings' closed shapes. */
let aHatch: HatchFill | null = null;

/** The two writers on one gathered drawing: timed (first calls, then warm), then compared to the byte. */
async function time(drawing: string, g: SvgGather): Promise<void> {
  const tsFirst = await firstCall(() => undefined, () => svgFromGather(g));
  let modFirst: number;
  try {
    modFirst = await firstCall(() => wasm.use(MODULE), () => wasm.strict(30, g));
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      console.log(`     ${drawing}: handed to the TypeScript (${e.message.slice(0, 60)})`);
      return;
    }
    throw e;
  }
  if ((wasm.strict(30, g) as string[]).join("") !== svgFromGather(g).join("")) fail(`${drawing}: the module's text differs from the TypeScript's`);
  const ts = best(() => svgFromGather(g));
  const mod = best(() => wasm.strict(30, g));
  // op 40 (the flat wire): the whole export (the flatten, the encode, the module) first on a fresh instance and warm, its
  // text against the TypeScript's and op 30's, and the encode alone per entry
  const flatWhole = (): unknown => wasm.strict(40, flatGather(g));
  // the editor's state: the writer's warm-up (write.ts, WARM_GATHER, run when File > Export opens) has run on the instance
  const flatFirst = await firstCall(async () => {
    await wasm.use(MODULE);
    wasm.warmHere();
  }, flatWhole);
  if ((wasm.strict(40, flatGather(g)) as string[]).join("") !== svgFromGather(g).join("")) fail(`${drawing}: op 40's text differs from the TypeScript's`);
  if ((wasm.strict(40, flatGather(g)) as string[]).join("") !== (wasm.strict(30, g) as string[]).join("")) fail(`${drawing}: op 40's text differs from op 30's`);
  const flat = best(flatWhole);
  const encodeUs = (best(() => encodeValue(flatGather(g))) * 1000) / Math.max(1, svgEntries(g));
  rows.push({ drawing, entries: svgEntries(g), hatched: svgHatched(g), tsFirst, ts, modFirst, mod, flatFirst, flat, encodeUs, routed: moduleWritesSvg(g) });
}

/** The routed export (whichever side the gate picks) against the TypeScript's, to the byte. */
async function routedExport(drawing: string, doc: VwxDocument, layers: string[]): Promise<void> {
  await wasm.use(MODULE);
  if (exportSvgParts(doc, layers).join("") !== exportSvgPartsTs(doc, layers).join("")) fail(`${drawing}: the routed export differs from the TypeScript's`);
  else routedSame++;
}

for (const path of walk(ROOT)) {
  let doc: VwxDocument;
  try {
    doc = openVwx(readFileSync(path), path.split("/").pop()!).doc;
    doc.layers();
  } catch {
    continue;
  }
  const name = path.slice(ROOT.length + 1);
  const layers = designShown(doc);
  let g: SvgGather;
  try {
    g = gatherSvg(doc, layers);
  } catch {
    continue;
  }
  aHatch ??= g.hatches[0]?.hatch ?? null;
  await time(name, g);
  await routedExport(name, doc, layers);
}

/** A made-up drawing of `n` objects on one design layer, of every kind addObjects makes, in turn. */
function madeUp(n: number): { doc: VwxDocument; layers: string[] } {
  const s = openVwx(blankDrawing("mm"), "made-up.vwx");
  const layer = s.createLayer("Made-up design", "design", 50);
  const shapes: NewShape[] = [];
  const p = (x: number, y: number): Pt => ({ x, y });
  for (let i = 0; i < n; i++) {
    const x = (i % 300) * 1500;
    const y = Math.floor(i / 300) * 1500;
    switch (i % 7) {
      case 0: shapes.push({ kind: "rect", x0: x, y0: y, x1: x + 1000, y1: y + 700 }); break;
      case 1: shapes.push({ kind: "line", a: p(x, y), b: p(x + 900, y + 400) }); break;
      case 2: shapes.push({ kind: "polygon", points: [p(x, y), p(x + 800, y), p(x + 1000, y + 500), p(x + 600, y + 900), p(x + 100, y + 700)], closed: true }); break;
      case 3: shapes.push({ kind: "arc", center: p(x + 500, y + 500), radius: 400, startAngle: 10, sweepAngle: 250 }); break;
      case 4: shapes.push({ kind: "text", at: p(x, y), text: `Label ${i}`, height: 120 }); break;
      case 5: shapes.push({ kind: "roundrect", x0: x, y0: y, x1: x + 1000, y1: y + 600, rx: 80, ry: 80 }); break;
      default: shapes.push({ kind: "polyline", points: [p(x, y), p(x + 300, y + 400), p(x + 700, y + 100), p(x + 1000, y + 600)], closed: false, smooth: i % 2 === 0 });
    }
  }
  s.addObjects(layer, shapes);
  return { doc: s.doc, layers: [layer] };
}
for (const n of [0, 1, 300, 1000, 2000, 3000, 5000, 10_000, 30_000, 100_000]) {
  const { doc, layers } = madeUp(n);
  const name = `made-up ${n.toLocaleString("en")} objects`;
  await time(name, gatherSvg(doc, layers));
  await routedExport(name, doc, layers);
}

// made-up drawings with a share of their closed shapes (rectangles, polygons, rounded rectangles) hatched with a public
// sample's hatch, either side of the gate: the module draws a hatch's lines faster and every other object slower
if (aHatch) {
  for (const n of [1000, 10_000]) {
    for (const share of [0.005, 0.01, 0.02, 0.05, 0.1, 0.3, 1]) {
      const { doc, layers } = madeUp(n);
      const g = gatherSvg(doc, layers);
      g.hatches = [...g.hatches, { index: 9999, hatch: aHatch }];
      const closed = g.layers.flatMap((l) => l.entries).filter((e) => e.attrs && ["rect", "polygon", "roundrect"].includes(e.shape.kind));
      const want = Math.max(1, Math.round(share * n));
      for (let k = 0; k < want && k < closed.length; k++) {
        const e = closed[Math.floor((k * closed.length) / want)];
        e.attrs = { ...e.attrs!, fillPattern: -9999, fillOpacity: 100 };
      }
      await time(`made-up ${n.toLocaleString("en")} objects, ${share * 100}% hatched`, g);
    }
  }
} else console.log("(no public sample has a hatch: the hatched made-up drawings are left out)");

const f = (x: number): string => x.toFixed(2);
console.log("| drawing | entries | hatched | TS writer first / warm | op 30 first / warm | op 40 first / warm | op 40 warm ratio (TS / op 40) | encode us per entry | route |");
console.log("|---|---|---|---|---|---|---|---|---|");
for (const r of rows) {
  console.log(`| ${r.drawing} | ${r.entries.toLocaleString("en")} | ${r.hatched.toLocaleString("en")} | ${f(r.tsFirst)} / ${f(r.ts)} | ${f(r.modFirst)} / ${f(r.mod)} | ${f(r.flatFirst)} / ${f(r.flat)} | ${(r.ts / r.flat).toFixed(2)} | ${r.encodeUs.toFixed(2)} | ${r.routed ? "module" : "TypeScript"} |`);
}
// the gate must never route a drawing the module loses on, warm or on its first call; one tolerance (RUST.md, rule 6): a
// drawing the module wins warm by 20% or more may take up to 5% longer on its first call (printed; it widens no gate)
for (const r of rows) {
  if (!r.routed) continue;
  // the route is op 40: it must win warm, and win its first call or take the one tolerance above
  if (r.flat > r.ts) fail(`${r.drawing}: routed, but op 40 takes ${f(r.flat)} ms warm against the TypeScript's ${f(r.ts)}`);
  if (r.flatFirst <= r.tsFirst) continue;
  if (r.ts >= 1.2 * r.flat && r.flatFirst <= 1.05 * r.tsFirst) console.log(`     ${r.drawing}: routed on the tolerance (op 40's first call ${f(r.flatFirst)} against ${f(r.tsFirst)} ms, warm ${(r.ts / r.flat).toFixed(2)} times faster)`);
  else fail(`${r.drawing}: routed, but op 40's first call takes ${f(r.flatFirst)} ms against the TypeScript's ${f(r.tsFirst)}`);
}
console.log(failures ? `${failures} failures` : `all svgExportRoute checks pass (${rows.length} drawings timed, ${rows.filter((r) => r.routed).length} routed; ${routedSame} routed exports the same as the TypeScript)`);
if (failures) process.exit(1);
