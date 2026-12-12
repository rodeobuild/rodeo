// Times Export IFC with the writer in the TypeScript (writeIfc) and in ifc.wasm (operation 100), on every public
// Vectorworks sample (all design layers, IFC4) and on made-up mesh sets either side of the gate (MODULE_MESH_FLOATS), and
// checks that the route's gate (moduleWritesIfc in write.ts) never sends a drawing to the module that it writes slower.
// Run from web/: node --expose-gc --import tsx packages/ifc/src/ifcExportRoute.check.ts
//
// Both writers take the same gathered input with the same GUID pool, so their text is compared to the bit before it is
// timed; the gather itself is the same on either side, so the gate is judged on the writers alone. The routed export
// (exportIfcParts) is compared to the TypeScript's (exportIfcPartsTs) with the GUIDs masked, as each draws its own.
//
// The made-up sets: a public sample's first meshes up to each size, and a terrain grid of that many numbers split over the
// meshes of a small sample and of the sample with the most objects (shared corners, as a site model has them).

import { readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { HandedToTypeScript } from "@rodeo.build/format";
import { openVwx } from "@rodeo.build/vwx";
import type { VwxDocument } from "@rodeo.build/vwx/types";
import { wasm } from "./wasm.ts";
import { exportIfcParts, exportIfcPartsTs, gatherIfc, guidPoolFor, type IfcInput, ifcLayerObjects, ifcMeshFloats, MODULE_MESH_FLOATS, moduleWritesIfc, writeIfc } from "./write.ts";

const ROOT = process.env.IFC_ROUTE_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/vwx");
// compiled once, each first call on an instance made from it, as the slot renews it
const MODULE = await WebAssembly.compile(readFileSync(new URL("../ifc.wasm", import.meta.url)));
const gc = (globalThis as { gc?: () => void }).gc ?? (() => {
  throw new Error("run with node --expose-gc: a first call must start from a collected heap");
});
/** First calls timed a side; the best is kept (one first call is a single sample). */
const FIRSTS = Number(process.env.ROUTE_FIRSTS ?? 3);
/** The best of FIRSTS first calls of `f`, each after `fresh` (a new instance, for the module) from a collected heap. */
async function firstCall(fresh: () => unknown, f: () => unknown): Promise<number> {
  let best = Infinity;
  for (let k = 0; k < FIRSTS; k++) {
    await fresh();
    gc();
    const s = performance.now();
    f();
    best = Math.min(best, performance.now() - s);
  }
  return best;
}
const NOW = new Date(1700000000000);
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
const masked = (parts: string[]): string => parts.join("").replace(/'[0-9A-Za-z_$]{22}'/g, "'GUID'");

interface Row {
  drawing: string;
  floats: number;
  objects: number;
  tsFirst: number;
  ts: number;
  modFirst: number;
  mod: number;
  routed: boolean;
}
const rows: Row[] = [];

/** The two writers on one input: compared, then timed (a fresh instance's first call, then best of 3). */
async function time(drawing: string, input: IfcInput, floats: number, objects: number): Promise<void> {
  // each first call from a collected heap, neither side's answer held (RUST.md, rule 6)
  const tsFirst = await firstCall(() => undefined, () => writeIfc(input));
  let modFirst: number;
  try {
    modFirst = await firstCall(() => wasm.use(MODULE), () => wasm.strict(100, input));
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      console.log(`     ${drawing}: handed to the TypeScript (${e.message.slice(0, 80)})`);
      return;
    }
    throw e;
  }
  if ((wasm.strict(100, input) as string[]).join("") !== writeIfc(input).join("")) fail(`${drawing}: the module's text differs from the TypeScript's`);
  const ts = best(() => writeIfc(input));
  const mod = best(() => wasm.strict(100, input));
  rows.push({ drawing, floats, objects, tsFirst, ts, modFirst, mod, routed: moduleWritesIfc(floats, objects) });
}

const designOf = (doc: VwxDocument): Set<string> => new Set(doc.layers().filter((l) => l.kind === "design").map((l) => l.id));
const floatsOf = (input: IfcInput): number => input.meshes.reduce((n, m) => n + m.triangles.length, 0);
const objectsOf = (input: IfcInput): number => input.layerObjects.reduce((n, l) => n + l.objects.length, 0);

let biggest: { name: string; input: IfcInput } | null = null;
let smallWithMeshes: { name: string; input: IfcInput } | null = null;
let mostObjects: { name: string; input: IfcInput } | null = null;
for (const path of walk(ROOT)) {
  let doc: VwxDocument;
  try {
    doc = openVwx(readFileSync(path), path.split("/").pop()!).doc;
    doc.layers();
  } catch {
    continue;
  }
  const name = path.slice(ROOT.length + 1);
  const layers = designOf(doc);
  let input: IfcInput;
  try {
    input = gatherIfc(doc, layers, "x.vwx", NOW, "4", null);
  } catch {
    continue;
  }
  input.guidPool = guidPoolFor(input);
  const floats = ifcMeshFloats(doc, layers);
  if (floats !== floatsOf(input)) fail(`${name}: the gate counts ${floats} numbers, the gathered meshes hold ${floatsOf(input)}`);
  const objects = ifcLayerObjects(doc, layers);
  if (objects !== objectsOf(input)) fail(`${name}: the gate counts ${objects} objects, the gathered layers hold ${objectsOf(input)}`);
  await time(name, input, floats, objects);
  if (!biggest || floats > floatsOf(biggest.input)) biggest = { name, input };
  if (input.meshes.length >= 8 && (!smallWithMeshes || input.meshes.length < smallWithMeshes.input.meshes.length)) smallWithMeshes = { name, input };
  if (input.meshes.length >= 8 && (!mostObjects || objects > objectsOf(mostObjects.input))) mostObjects = { name, input };
  // the routed path itself against the TypeScript's, GUIDs masked
  if (moduleWritesIfc(floats, objects)) {
    if (masked(exportIfcParts(doc, layers, "x.vwx", NOW, "4")) !== masked(exportIfcPartsTs(doc, layers, "x.vwx", NOW, "4"))) fail(`${name}: exportIfcParts routed differs from the TypeScript`);
    else routedSame++;
  }
}

const SIZES = [...new Set([2_000, 5_000, 10_000, MODULE_MESH_FLOATS, 50_000, 100_000, 200_000, 250_000, 400_000, 500_000, 600_000, 1_000_000, 2_000_000])].sort((a, b) => a - b);
// a public sample's first meshes up to each size
if (biggest) {
  for (const size of SIZES) {
    const meshes = [];
    let n = 0;
    for (const m of biggest.input.meshes) {
      if (n >= size) break;
      meshes.push(m);
      n += m.triangles.length;
    }
    if (n < size) continue;
    const cut = { ...biggest.input, meshes };
    await time(`${biggest.name}, first meshes`, cut, n, objectsOf(cut));
  }
}

/** `base` with its meshes' triangles replaced by a terrain grid of about `size` numbers in all (shared corners). */
function terrain(base: IfcInput, size: number): IfcInput {
  const per = Math.ceil(size / base.meshes.length / 18) * 18; // whole grid cells: two triangles, 18 numbers
  const side = Math.ceil(Math.sqrt(per / 18));
  const meshes = base.meshes.map((m, k) => {
    const t = new Float32Array(per);
    for (let c = 0, at = 0; at < per; c++, at += 18) {
      const x = (c % side) * 500 + k * side * 500;
      const y = Math.floor(c / side) * 500;
      const z = (dx: number, dy: number): number => Math.round(1000 * Math.sin((x + dx) / 7000) * Math.cos((y + dy) / 9000));
      t.set([x, y, z(0, 0), x + 500, y, z(500, 0), x + 500, y + 500, z(500, 500), x, y, z(0, 0), x + 500, y + 500, z(500, 500), x, y + 500, z(0, 500)], at);
    }
    return { ...m, triangles: t };
  });
  return { ...base, meshes };
}
// a terrain grid of each size over a small sample's meshes (few objects: the meshes decide), and over the public sample
// with the most objects (its objects' copy in decides: the gate's second measure)
for (const base of [smallWithMeshes, mostObjects]) {
  if (!base) continue;
  for (const size of SIZES) {
    const made = terrain(base.input, size);
    await time(`made-up terrain on ${base.name}'s meshes`, made, floatsOf(made), objectsOf(made));
  }
}

const f = (x: number): string => x.toFixed(1);
console.log("| drawing | mesh floats | layer objects | TS writer first / warm | module first / warm | route |");
console.log("|---|---|---|---|---|---|");
for (const r of rows) console.log(`| ${r.drawing} | ${r.floats.toLocaleString("en")} | ${r.objects.toLocaleString("en")} | ${f(r.tsFirst)} / ${f(r.ts)} | ${f(r.modFirst)} / ${f(r.mod)} | ${r.routed ? "module" : "TypeScript"} |`);
// the gate must never route an input the module loses on (warm, and the module's first call against the TypeScript's)
for (const r of rows) {
  if (r.routed && r.mod > r.ts) fail(`${r.drawing} (${r.floats} numbers): routed, but the module takes ${f(r.mod)} ms against the TypeScript's ${f(r.ts)}`);
  if (r.routed && r.modFirst > r.tsFirst) fail(`${r.drawing} (${r.floats} numbers): routed, but the module's first call takes ${f(r.modFirst)} ms against the TypeScript's ${f(r.tsFirst)}`);
}
if (!rows.some((r) => r.routed)) fail("no input reached the gate: the route went untested");
console.log(failures ? `${failures} failures` : `all ifcExportRoute checks pass (${rows.length} inputs timed, ${rows.filter((r) => r.routed).length} routed; ${routedSame} routed exports the same as the TypeScript, GUIDs masked)`);
if (failures) process.exit(1);
