// Times Export DXF (gatherDxf, then the writer) with the writer in the TypeScript (dxfFromGather) and in dxf.wasm
// (operation 149: the parts and the report's counts), on every public Vectorworks sample in every version written and on
// made-up drawings of 100,000 and 200,000 objects, and prints what the route's gate reads of each gather, so the gate in
// write.ts (moduleWrites) can be fitted and checked. Run from web/: npx tsx packages/dxf/src/dxfExportRoute.check.ts
//
// For each drawing and version: the gather (cold, the first time, and warm), the TypeScript writer (first call, then
// best of 3), the module (a fresh instance's first call, then best of 3), the gate's measures (objects, mesh floats) and
// which way the route goes. Each answer is compared to the TypeScript's (parts and report) before it is timed.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { HandedToTypeScript } from "@rodeo.build/format";
import { openVwx } from "@rodeo.build/vwx";
import type { VwxDocument } from "@rodeo.build/vwx/types";
import { makeGather } from "./dxfFileMade.check.ts";
import { type DxfGather, gatherDxf } from "./dxfGather.ts";
import { wasm } from "./wasm.ts";
import { dxfFromGather, exportDxfParts, exportDxfPartsTs, gateMeasures, moduleWrites } from "./write.ts";

const ROOT = process.env.DXF_FILE_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/vwx");
const MODULE = readFileSync(new URL("../dxf.wasm", import.meta.url));
const walk = (d: string): string[] => readdirSync(d).sort().flatMap((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : /\.vwx$/i.test(n) ? [join(d, n)] : []));

let failures = 0;
let routedSame = 0;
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

interface Row {
  drawing: string;
  version: string;
  objects: number;
  mesh: number;
  gatherCold: number;
  gatherWarm: number;
  tsFirst: number;
  ts: number;
  modFirst: number;
  mod: number;
  routed: boolean;
}
const rows: Row[] = [];

async function time(drawing: string, version: string, gather: () => DxfGather, gatherCold: number): Promise<void> {
  const g = gather();
  const gatherWarm = ms(gather);
  const report: Record<string, number> = {};
  let expected: string[] = [];
  const tsFirst = ms(() => (expected = dxfFromGather(g, report)));
  const ts = best(() => dxfFromGather(g, {}));
  // a fresh instance, as the first export of a session finds it
  await wasm.use(MODULE);
  let got: [string[], [string, number][]];
  let modFirst: number;
  try {
    modFirst = ms(() => (got = wasm.strict(149, [g]) as [string[], [string, number][]]));
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      console.log(`     ${drawing} ${version}: handed to the TypeScript (${e.message.slice(0, 80)})`);
      return;
    }
    throw e;
  }
  const mod = best(() => wasm.strict(149, [g]));
  const same = got![0].join("") === expected.join("") && JSON.stringify(got![1]) === JSON.stringify(Object.entries(report));
  if (!same) fail(`${drawing} ${version}: the module's parts or report differ from the TypeScript's`);
  const m = gateMeasures(g);
  rows.push({ drawing, version, objects: m.objects, mesh: m.mesh, gatherCold, gatherWarm, tsFirst, ts, modFirst, mod, routed: moduleWrites(g) });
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
  for (const version of ["r12", "2018"] as const) {
    let s = performance.now();
    const first = gatherDxf(doc, { version });
    const cold = performance.now() - s;
    await time(name, version, () => gatherDxf(doc, { version }), cold);
    // the routed path itself (exportDxfParts, the report added to a caller's own, a count in it already) against the TypeScript's
    if (moduleWrites(first)) {
      const want: Record<string, number> = { "already there": 1 };
      const have: Record<string, number> = { "already there": 1 };
      const a = exportDxfPartsTs(doc, { version, report: want }).join("");
      const b = exportDxfParts(doc, { version, report: have }).join("");
      if (a !== b || JSON.stringify(Object.entries(want)) !== JSON.stringify(Object.entries(have))) fail(`${name} ${version}: exportDxfParts routed differs from the TypeScript`);
      else routedSame++;
    }
  }
}
for (const size of [100_000, 200_000]) {
  for (const version of ["r12", "2018"] as const) {
    const g = makeGather(99, { version }, size, true);
    await time(`made-up ${size.toLocaleString("en")}`, version, () => g, NaN);
  }
}

const f = (x: number): string => (Number.isNaN(x) ? "—" : x.toFixed(1));
console.log("| drawing | version | objects | mesh floats | floats per object | gather cold / warm | TS writer first / warm | module first / warm | export TS warm | export routed warm | route |");
console.log("|---|---|---|---|---|---|---|---|---|---|---|");
for (const r of rows) {
  const per = r.objects > 0 ? r.mesh / r.objects : 0;
  const routedWarm = r.gatherWarm + (r.routed ? r.mod : r.ts);
  console.log(`| ${r.drawing} | ${r.version} | ${r.objects} | ${r.mesh} | ${per.toFixed(0)} | ${f(r.gatherCold)} / ${f(r.gatherWarm)} | ${f(r.tsFirst)} / ${f(r.ts)} | ${f(r.modFirst)} / ${f(r.mod)} | ${f(r.gatherWarm + r.ts)} | ${f(routedWarm)} | ${r.routed ? "module" : "TypeScript"} |`);
}
// the gate must never route a drawing the module loses on (warm, and the module's first call against the TypeScript's)
for (const r of rows) {
  if (r.routed && r.mod > r.ts) fail(`${r.drawing} ${r.version}: routed, but the module takes ${f(r.mod)} ms against the TypeScript's ${f(r.ts)}`);
  if (r.routed && r.modFirst > r.tsFirst) fail(`${r.drawing} ${r.version}: routed, but the module's first call takes ${f(r.modFirst)} ms against the TypeScript's ${f(r.tsFirst)}`);
}
console.log(failures ? `${failures} failures` : `all dxfExportRoute checks pass (${rows.length} exports timed; ${routedSame} routed exports the same as the TypeScript, report included)`);
if (failures) process.exit(1);
