// Times Export KML with the writer in the TypeScript (kmlDocument with the module set aside) and routed to kml.wasm
// (kmlDocument with the module in use, which the gate moduleWritesKml decides), on every public Vectorworks sample
// (its 3D meshes) and on made-up mesh lists either side of the gate (MODULE_MIN_TRIANGLES). The routed call is timed
// three ways:
// - unwarmed: a fresh process's first call with the module handed over and never warmed, where the gate is
//   MODULE_MIN_TRIANGLES; an input it routes must win (RUST.md rule 6: warm, and the first call against the
//   TypeScript's, within 5% where the module's warm win is 20% or more);
// - warmed: a fresh process's first call after the module's warm-up (wasm.warmHere, as the editor's Export KML dialog
//   runs it while asking, web/src/app/formatWarm.ts), where every input is routed (wasm.warm(4)); each must win against
//   the TypeScript's fresh first call, or be level to LEVEL_MS, and warm;
// - reused: this process's first call on a fresh instance of a module compiled and run before (as the slot renews one),
//   from a collected heap, the best of FIRSTS; printed.
// It also FAILs when the routed text differs from the TypeScript's.
// Run from web/: node --expose-gc --import tsx packages/kml/src/kmlExportRoute.check.ts </dev/null
//
// The first call of each side is timed in its own fresh process (a child of this file: node --expose-gc, the module
// instantiated from its bytes before the timing, gc() just before the call), the median of FIRSTS processes. A first call
// in one process is not a fresh program's first call otherwise: V8 keeps a module's lazily compiled code for the same
// bytes, so only the process's first instance pays the compile (about 1.5 ms). Warm: the best batch after 400 ms of calls.
//
// The places are the same on both sides (a made-up projection), and each side's time is the whole kmlDocument call:
// the gather (places, colours, counts) plus the writer. Sub-millisecond inputs are timed in batches of at least 20 ms.

import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { differ, NO_WASM } from "@rodeo.build/format";
import { openVwx } from "@rodeo.build/vwx";
import type { Mesh3D } from "@rodeo.build/vwx/types";
import { kmlDocument, kmlDocumentWasm, moduleWritesKml, MODULE_MIN_TRIANGLES, triangleCount, type KmlOptions } from "./write.ts";
import { wasm } from "./wasm.ts";

const ROOT = process.env.KML_ROUTE_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/vwx");
const MODULE_PATH = fileURLToPath(new URL("../kml.wasm", import.meta.url));
// compiled once, for the warm timings and the comparisons
const MODULE = await WebAssembly.compile(readFileSync(MODULE_PATH));
const gc = (globalThis as { gc?: () => void }).gc ?? (() => {
  throw new Error("run with node --expose-gc: a first call must start from a collected heap");
});
/** A warmed first call (and a warm call) may be this much slower than the TypeScript's, and count as level. */
const LEVEL_MS = 0.05;
/** First calls: this many fresh processes a side, the median kept. */
const FIRSTS = Number(process.env.ROUTE_FIRSTS ?? 3);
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

/** A made-up mesh list of about `triangles` triangles, in a few objects over three layers. */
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

/** A sample's meshes as Export KML gathers them: every layer's meshes with a triangle (stlMeshes' filter). */
function meshesOf(path: string): Mesh3D[] {
  const doc = openVwx(readFileSync(path), path.split("/").pop()!).doc;
  const ids = new Set(doc.layers().map((l) => l.id));
  return doc.model3d().filter((m) => ids.has(m.layerId) && m.triangles.length >= 9);
}

// a child process: one first call, timed. "ts": the TypeScript; "routed": kmlDocument with the module in use (the gate
// decides); "warmed": the same after the module's warm-up; "forced": the module's writer on its own. Prints the time as
// JSON on its last line.
if (process.argv[2] === "--first") {
  const [side, spec] = process.argv.slice(3);
  const input = JSON.parse(spec) as { made?: number; file?: string };
  const meshes = input.file !== undefined ? meshesOf(input.file) : madeUp(input.made!);
  if (side !== "ts") await wasm.use(readFileSync(MODULE_PATH));
  if (side === "warmed") wasm.warmHere();
  gc();
  const o = opts("Route");
  const s = performance.now();
  if (side === "forced") kmlDocumentWasm(meshes, o);
  else kmlDocument(meshes, o);
  console.log(JSON.stringify({ ms: performance.now() - s }));
  process.exit(0);
}

/** The median of FIRSTS first calls, each in a fresh process (the child mode above), for "ts", "routed" or "forced". */
function freshFirst(side: "ts" | "routed" | "warmed" | "forced", input: { made?: number; file?: string }): number {
  const times: number[] = [];
  for (let k = 0; k < FIRSTS; k++) {
    const out = execFileSync(process.execPath, ["--expose-gc", "--import", "tsx", fileURLToPath(import.meta.url), "--first", side, JSON.stringify(input)], {
      encoding: "utf8",
      maxBuffer: 1 << 20,
    });
    times.push((JSON.parse(out.trim().split("\n").pop()!) as { ms: number }).ms);
  }
  times.sort((a, b) => a - b);
  return times[Math.floor(times.length / 2)];
}

interface Row {
  drawing: string;
  triangles: number;
  tsFirst: number;
  ts: number;
  modFirst: number;
  warmedFirst: number;
  reusedFirst: number;
  mod: number;
  forcedFirst: number;
  forced: number;
  routed: boolean;
}
const rows: Row[] = [];

/** The TypeScript and the routed call on one input: compared, then timed (each first call in a fresh process, then warm). */
async function time(drawing: string, meshes: readonly Mesh3D[], input: { made?: number; file?: string }): Promise<void> {
  const o = opts("Route");
  const tsFirst = freshFirst("ts", input);
  const modFirst = freshFirst("routed", input);
  const forcedFirst = freshFirst("forced", input);
  const warmedFirst = freshFirst("warmed", input);
  let reusedFirst = Infinity;
  for (let k = 0; k < FIRSTS; k++) {
    await wasm.use(MODULE);
    gc();
    const s = performance.now();
    kmlDocument(meshes, o);
    reusedFirst = Math.min(reusedFirst, performance.now() - s);
  }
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
  const forced = warm(() => kmlDocumentWasm(meshes, o));
  // the gate's choice on a module nothing has warmed (a fresh instance of a module compiled now, never called)
  await wasm.use(await WebAssembly.compile(readFileSync(MODULE_PATH)));
  const routed = moduleWritesKml(meshes);
  await wasm.use(MODULE);
  if (!moduleWritesKml(meshes)) fail(`${drawing}: a warm module does not write it`);
  const mod = warm(() => kmlDocument(meshes, o));
  rows.push({ drawing, triangles: triangleCount(meshes), tsFirst, ts, modFirst, warmedFirst, reusedFirst, mod, forcedFirst, forced, routed });
}

// the public samples: each one's meshes as Export KML gathers them
for (const path of walk(ROOT)) {
  let meshes: Mesh3D[];
  try {
    meshes = meshesOf(path);
  } catch {
    /* a sample this reader does not open is left out */
    continue;
  }
  if (triangleCount(meshes) > 0) await time(path.slice(ROOT.length + 1), meshes, { file: path });
}

// made-up meshes either side of the gate: a few objects over a run of triangles of each size
const SIZES = [0, 1, 3, 10, 30, 100, 300, 500, 600, 650, 700, 750, 800, 1000, 2000, 3000, 20_000, 100_000, 300_000];
for (const n of SIZES) await time(`made-up ${n} triangles`, madeUp(n), { made: n });

const f = (x: number): string => x.toFixed(3);
console.log("| drawing | triangles | TS first / warm (ms) | routed first: unwarmed / warmed / reused (ms) | routed warm | module writer first / warm (ms) | unwarmed route |");
console.log("|---|---|---|---|---|---|---|");
for (const r of rows) console.log(`| ${r.drawing} | ${r.triangles.toLocaleString("en")} | ${f(r.tsFirst)} / ${f(r.ts)} | ${f(r.modFirst)} / ${f(r.warmedFirst)} / ${f(r.reusedFirst)} | ${f(r.mod)} | ${f(r.forcedFirst)} / ${f(r.forced)} | ${r.routed ? "module" : "TypeScript"} |`);
for (const r of rows) {
  // warmed: every input goes to the module
  if (r.mod > r.ts + LEVEL_MS) fail(`${r.drawing} (${r.triangles} triangles): the module takes ${f(r.mod)} ms warm against the TypeScript's ${f(r.ts)}`);
  if (r.warmedFirst > r.tsFirst + LEVEL_MS) fail(`${r.drawing} (${r.triangles} triangles): warmed, the module's first call takes ${f(r.warmedFirst)} ms against the TypeScript's ${f(r.tsFirst)}`);
  else if (r.warmedFirst > r.tsFirst || r.mod > r.ts) console.log(`     ${r.drawing}: level within ${LEVEL_MS} ms (warmed first ${f(r.warmedFirst)} against ${f(r.tsFirst)}, warm ${f(r.mod)} against ${f(r.ts)})`);
  // unwarmed: what the size gate routes
  if (!r.routed) continue;
  if (r.mod > r.ts) fail(`${r.drawing} (${r.triangles} triangles): routed, but the module takes ${f(r.mod)} ms warm against the TypeScript's ${f(r.ts)}`);
  // the first call: level is enough where the warm win is 20% or more (a single first call is noisy), else it must win
  const slack = r.mod <= 0.8 * r.ts ? 1.05 : 1;
  if (r.modFirst > r.tsFirst * slack) fail(`${r.drawing} (${r.triangles} triangles): routed, but the module's first call takes ${f(r.modFirst)} ms against the TypeScript's ${f(r.tsFirst)}`);
}
if (!rows.some((r) => r.routed)) fail("no input reached the gate: the route went untested");
if (!rows.some((r) => !r.routed)) fail("no input was kept below the gate: the gate went untested");
console.log(failures ? `${failures} failures` : `all kmlExportRoute checks pass (${rows.length} inputs timed, all routed warmed, ${rows.filter((r) => r.routed).length} unwarmed; the unwarmed gate is ${MODULE_MIN_TRIANGLES} triangles)`);
if (failures) process.exit(1);
