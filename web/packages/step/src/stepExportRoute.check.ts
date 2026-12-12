// Times exportStep's two writers, the TypeScript (exportStepTs) and step.wasm (op 50, gathering included), on every public
// STEP sample under ~/Desktop/openvwx-scratch/version-samples/step and on made-up models either side of the gate
// (moduleWritesStep in write.ts), and checks that the route never sends the module a model it writes slower (warm, and the
// module's first call on a fresh instance), and that the routed export is the TypeScript's to the bit.
// Run from web/: node --expose-gc --import tsx packages/step/src/stepExportRoute.check.ts

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { extname, join } from "node:path";
import { differ } from "@rodeo.build/format";
import { loadOcct } from "@rodeo.build/brep";
import type { MeshFile, MeshTreeNode } from "@rodeo.build/vwx/meshFile";
import type { Model3D } from "@rodeo.build/vwx/scene3d";
import { gatherModel } from "./bodies.ts";
import { readStep } from "./read.ts";
import { exportStep, exportStepTs, moduleWritesStep, stepModelSize, type StepExport } from "./write.ts";
import { wasm } from "./wasm.ts";

const ROOT = process.env.STEP_ROUTE_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/step");
// compiled once, each first call on an instance made from it, as the slot renews it
const MODULE = await WebAssembly.compile(readFileSync(new URL("../step.wasm", import.meta.url)));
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
const WHEN = new Date(Date.UTC(2026, 11, 9, 12, 4, 5, 678));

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
const best = (f: () => unknown, runs = 3): number => {
  let b = Infinity;
  for (let i = 0; i < runs; i++) b = Math.min(b, ms(f));
  return b;
};

interface Row {
  input: string;
  floats: number;
  objects: number;
  tsFirst: number;
  ts: number;
  modFirst: number;
  mod: number;
  routed: boolean;
}
const rows: Row[] = [];

/** The module's answer as the routed path would give it: the gathering, the call and the file's text. */
function moduleText(m: Model3D): string {
  const out = wasm.strict(50, [gatherModel(m), false, "s", WHEN.getTime(), "ap214"]) as { parts: string[] };
  return out.parts.join("");
}
const tsText = (m: Model3D): string => exportStepTs(m, false, "s", WHEN, "ap214").text;

/** The two writers on one input: compared, then timed (the TypeScript warm; the module's first call on a fresh instance, then warm). */
async function time(input: string, m: Model3D): Promise<void> {
  const { floats, objects } = stepModelSize(m);
  // each first call from a collected heap, neither side's answer held (RUST.md, rule 6)
  const tsFirst = await firstCall(() => undefined, () => tsText(m));
  const modFirst = await firstCall(() => wasm.use(MODULE), () => moduleText(m));
  if (moduleText(m) !== tsText(m)) fail(`${input}: the module's text differs from the TypeScript's`);
  const ts = best(() => tsText(m));
  const mod = best(() => moduleText(m));
  rows.push({ input, floats, objects, tsFirst, ts, modFirst, mod, routed: moduleWritesStep(floats) });
  // the routed export (whichever side the gate picks) against the TypeScript's pieces and counts
  const routed: StepExport = exportStep(m, false, "s", WHEN, "ap214");
  const want = exportStepTs(m, false, "s", WHEN, "ap214");
  const d = differ([routed.parts, routed.solids, routed.surfaces, routed.faces], [want.parts, want.solids, want.surfaces, want.faces]);
  if (d) fail(`${input}: the routed export differs from the TypeScript's: ${d}`);
  else routedSame++;
}

// ---- made-up models ------------------------------------------------------------------------------------------------

type V3 = [number, number, number];
function box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): number[] {
  const c = (i: number): V3 => [i & 1 ? x1 : x0, i & 2 ? y1 : y0, i & 4 ? z1 : z0];
  const quads = [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]];
  return quads.flatMap(([a, b, d, e]) => [...c(a), ...c(b), ...c(d), ...c(a), ...c(d), ...c(e)]);
}
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** `boxes` boxes in `objects` objects (one piece each), on a grid so the corners weld within an object. */
function made(boxes: number, objects: number): Model3D {
  const r = rng(boxes * 31 + objects);
  const objs = [];
  for (let o = 0; o < objects; o++) {
    const tris: number[] = [];
    const n = Math.floor(boxes / objects) + (o < boxes % objects ? 1 : 0);
    for (let i = 0; i < n; i++) {
      const x = (i % 50) * 3;
      const y = Math.floor(i / 50) * 3;
      tris.push(...box(x, y, 0, x + 1 + r(), y + 1 + r(), 1 + r() * 2));
    }
    objs.push({ id: `o${o}`, name: `obj ${o}`, className: "None", pieces: [{ color: o % 2 ? "#ff0000" : "#00ff00", opacity: 1, triangles: new Float32Array(tris) }] });
  }
  return { layers: [{ id: "L", name: "Made", elevation: 0, objects: objs }] } as unknown as Model3D;
}

// ---- public samples ------------------------------------------------------------------------------------------------

function filesUnder(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...filesUnder(p));
    else if ([".stp", ".step", ".p21"].includes(extname(name).toLowerCase())) out.push(p);
  }
  return out;
}

/** A read file as the writers take it: each part's faces, fanned into triangles, one layer, one object a part (as stepWriteWasm.check.ts). */
function modelOfFile(file: MeshFile): Model3D {
  const all: { faces: number[][] }[] = [];
  const visit = (n: MeshTreeNode): void => {
    all.push(...n.parts);
    for (const g of n.groups) visit(g);
  };
  if (file.tree) visit(file.tree.top);
  if (!all.length) all.push(...file.parts);
  const objects = all
    .filter((p) => p.faces.length)
    .map((p, i) => {
      const tris: number[] = [];
      for (const f of p.faces) for (let k = 1; k + 1 < f.length / 3; k++) tris.push(...f.slice(0, 3), ...f.slice(3 * k, 3 * k + 3), ...f.slice(3 * k + 3, 3 * k + 6));
      return { id: `p${i}`, name: `part ${i}`, className: "None", pieces: [{ color: "#808080", opacity: 1, triangles: new Float32Array(tris) }] };
    });
  return { layers: [{ id: "L", name: "Layer", elevation: 0, objects }] } as unknown as Model3D;
}

await wasm.use(MODULE);
let samples = 0;
for (const path of filesUnder(ROOT)) {
  let m: Model3D;
  try {
    const file = await readStep(new Uint8Array(readFileSync(path)), loadOcct);
    m = modelOfFile(file);
  } catch {
    continue;
  }
  if (!stepModelSize(m).floats) continue;
  samples++;
  await time(path.slice(ROOT.length + 1), m);
}

// ---- made-up models either side of the gate: one object of many boxes, and many small objects ------------------

for (const boxes of [1, 3, 10, 30, 100, 300, 1000, 3000, 10000]) await time(`made-up ${boxes} boxes in one object`, made(boxes, 1));
for (const objects of [10, 100, 1000, 3000]) await time(`made-up 3000 boxes in ${objects} objects`, made(3000, objects));
for (const objects of [1000, 3000]) await time(`made-up 1000 boxes in ${objects} objects`, made(1000, objects));

const f = (x: number): string => x.toFixed(2);
console.log("| input | mesh floats | objects | TS writer first / warm | module first / warm | route |");
console.log("|---|---|---|---|---|---|");
for (const r of rows) console.log(`| ${r.input} | ${r.floats.toLocaleString("en")} | ${r.objects.toLocaleString("en")} | ${f(r.tsFirst)} / ${f(r.ts)} | ${f(r.modFirst)} / ${f(r.mod)} | ${r.routed ? "module" : "TypeScript"} |`);
// the gate must never route an input the module loses on (warm, and the module's first call against the TypeScript's)
for (const r of rows) {
  if (r.routed && r.mod > r.ts) fail(`${r.input} (${r.floats} numbers, ${r.objects} objects): routed, but the module takes ${f(r.mod)} ms against the TypeScript's ${f(r.ts)}`);
  if (r.routed && r.modFirst > r.tsFirst) fail(`${r.input} (${r.floats} numbers, ${r.objects} objects): routed, but the module's first call takes ${f(r.modFirst)} ms against the TypeScript's ${f(r.tsFirst)}`);
}
if (!rows.some((r) => r.routed)) fail("no input reached the gate: the route went untested");
if (samples === 0) fail("no public STEP sample was read");
console.log(failures ? `${failures} failures` : `all stepExportRoute checks pass (${rows.length} inputs timed, ${samples} public samples, ${rows.filter((r) => r.routed).length} routed; ${routedSame} routed exports the same as the TypeScript)`);
if (failures) process.exit(1);
