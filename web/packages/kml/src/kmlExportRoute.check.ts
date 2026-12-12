// Times Export KML with the writer in the TypeScript (kmlDocument with the module set aside) and routed to kml.wasm
// (kmlDocument with the module in use, which the gate moduleWritesKml decides), on every public Vectorworks sample
// (its 3D meshes) and on made-up mesh lists either side of the gate (MODULE_MIN_TRIANGLES). It FAILs when the gate
// routes an input the module writes slower (warm, and the module's first call on a fresh instance against the
// TypeScript's), or when the routed text differs from the TypeScript's.
// Run from web/: node --expose-gc --import tsx packages/kml/src/kmlExportRoute.check.ts </dev/null
//
// The places are the same on both sides (a made-up projection), and each side's time is the whole kmlDocument call:
// the gather (places, colours, counts) plus the writer. Sub-millisecond inputs are timed in batches of at least 20 ms.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ, NO_WASM } from "@rodeo.build/format";
import { openVwx } from "@rodeo.build/vwx";
import type { Mesh3D } from "@rodeo.build/vwx/types";
import { kmlDocument, kmlDocumentWasm, moduleWritesKml, MODULE_MIN_TRIANGLES, triangleCount, type KmlOptions } from "./write.ts";
import { wasm } from "./wasm.ts";

const ROOT = process.env.KML_ROUTE_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/vwx");
// compiled once, each first call on an instance made from it, as the slot renews it
const MODULE = await WebAssembly.compile(readFileSync(new URL("../kml.wasm", import.meta.url)));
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
const walk = (d: string): string[] => readdirSync(d).sort().flatMap((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : /\.vwx$/i.test(n) ? [join(d, n)] : []));

let failures = 0;
const fail = (what: string): void => {
  failures++;
  console.log(`FAIL ${what}`);
};
/** a call's time, warm: best of three batches, each batch repeating the call until it has run for 20 ms */
const warm = (f: () => unknown): number => {
  let best = Infinity;
  for (let round = 0; round < 3; round++) {
    let calls = 0;
    const s = performance.now();
    do {
      f();
      calls++;
    } while (performance.now() - s < 20);
    best = Math.min(best, (performance.now() - s) / calls);
  }
  return best;
};

const place = (p: { x: number; y: number }) => ({ lat: 51 + p.y * 1e-6, lon: -1 + p.x * 1e-6 });
const opts = (name: string): KmlOptions => ({ name, layerName: (id) => `Layer ${id}`, objectName: (id) => `Object ${id}`, place, zOffset: 500 });

interface Row {
  drawing: string;
  triangles: number;
  tsFirst: number;
  ts: number;
  modFirst: number;
  mod: number;
  forcedFirst: number;
  forced: number;
  routed: boolean;
}
const rows: Row[] = [];

/** The TypeScript and the routed call on one input: compared, then timed (the first call on a fresh instance, then warm). */
async function time(drawing: string, meshes: readonly Mesh3D[]): Promise<void> {
  const o = opts("Route");
  // each first call from a collected heap, no answer held (RUST.md, rule 6); the answers compared after
  const tsFirst = await firstCall(() => wasm.use(null), () => kmlDocument(meshes, o));
  const modFirst = await firstCall(() => wasm.use(MODULE), () => kmlDocument(meshes, o));
  // the module's writer on its own, gate or no gate (for the table: where the module would overtake the TypeScript)
  const forcedFirst = await firstCall(() => wasm.use(MODULE), () => kmlDocumentWasm(meshes, o));
  {
    await wasm.use(null);
    const expected = kmlDocument(meshes, o);
    await wasm.use(MODULE);
    const d = differ(kmlDocument(meshes, o), expected);
    if (d) fail(`${drawing}: the routed text differs from the TypeScript's (${d})`);
    const forcedText = kmlDocumentWasm(meshes, o);
    if (forcedText === NO_WASM) fail(`${drawing}: the module handed the writer back (a trap or a fallback)`);
    else if (differ(forcedText, expected)) fail(`${drawing}: the module's text differs from the TypeScript's`);
  }
  await wasm.use(null);
  const ts = warm(() => kmlDocument(meshes, o));
  await wasm.use(MODULE);
  const mod = warm(() => kmlDocument(meshes, o));
  const forced = warm(() => kmlDocumentWasm(meshes, o));
  rows.push({ drawing, triangles: triangleCount(meshes), tsFirst, ts, modFirst, mod, forcedFirst, forced, routed: moduleWritesKml(meshes) });
}

// the public samples: each one's meshes as Export KML gathers them (every layer's meshes with a triangle)
const samples: { name: string; meshes: Mesh3D[] }[] = [];
for (const path of walk(ROOT)) {
  try {
    const doc = openVwx(readFileSync(path), path.split("/").pop()!).doc;
    // every layer's meshes with a triangle, as Export KML gathers them (stlMeshes' filter; no dependency on @rodeo.build/stl)
    const ids = new Set(doc.layers().map((l) => l.id));
    const meshes = doc.model3d().filter((m) => ids.has(m.layerId) && m.triangles.length >= 9);
    if (triangleCount(meshes) > 0) samples.push({ name: path.slice(ROOT.length + 1), meshes });
  } catch {
    /* a sample this reader does not open is left out */
  }
}
// the module is compiled once when a program loads it (V8 keeps the compiled code for the same bytes), so the process's
// first compile is not in any first call timed below; each input's first call is on a fresh instance, as a new export is
await wasm.use(MODULE);
kmlDocumentWasm(madeUp(10), opts("compile"));
for (const s of samples) await time(s.name, s.meshes);

// made-up meshes either side of the gate: a few objects over a run of triangles of each size
function madeUp(triangles: number): Mesh3D[] {
  const meshes: Mesh3D[] = [];
  const objects = Math.max(1, Math.min(8, Math.floor(triangles / 50) || 1));
  for (let o = 0; o < objects; o++) {
    const n = Math.floor(triangles / objects) + (o === 0 ? triangles % objects : 0);
    const t = new Float32Array(9 * n);
    for (let i = 0; i < t.length; i++) t[i] = ((i * 2654435761 + o) % 100000) / 7;
    meshes.push({ objectId: `o${o}`, layerId: `l${o % 3}`, classIndex: 1, triangles: t, edges: new Float32Array(), color: "#80c0ff", opacity: o % 2 ? 1 : 0.5, texture: -1 } as unknown as Mesh3D);
  }
  return meshes;
}
const SIZES = [0, 1, 3, 10, 30, 100, 300, 1000, 2000, 2500, 3000, 4000, 20_000, 100_000, 300_000];
for (const n of SIZES) await time(`made-up ${n} triangles`, madeUp(n));

const f = (x: number): string => x.toFixed(3);
console.log("| drawing | triangles | TS first / warm (ms) | routed first / warm (ms) | module writer first / warm (ms) | route |");
console.log("|---|---|---|---|---|---|");
for (const r of rows) console.log(`| ${r.drawing} | ${r.triangles.toLocaleString("en")} | ${f(r.tsFirst)} / ${f(r.ts)} | ${f(r.modFirst)} / ${f(r.mod)} | ${f(r.forcedFirst)} / ${f(r.forced)} | ${r.routed ? "module" : "TypeScript"} |`);
for (const r of rows) {
  if (!r.routed) continue;
  if (r.mod > r.ts) fail(`${r.drawing} (${r.triangles} triangles): routed, but the module takes ${f(r.mod)} ms warm against the TypeScript's ${f(r.ts)}`);
  if (r.modFirst > r.tsFirst) fail(`${r.drawing} (${r.triangles} triangles): routed, but the module's first call takes ${f(r.modFirst)} ms against the TypeScript's ${f(r.tsFirst)}`);
}
if (!rows.some((r) => r.routed)) fail("no input reached the gate: the route went untested");
if (!rows.some((r) => !r.routed)) fail("no input was kept below the gate: the gate went untested");
console.log(failures ? `${failures} failures` : `all kmlExportRoute checks pass (${rows.length} inputs timed, ${rows.filter((r) => r.routed).length} routed; the gate is ${MODULE_MIN_TRIANGLES} triangles)`);
if (failures) process.exit(1);
