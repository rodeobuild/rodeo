// Checks objectIndex.ts's whole build filled from the module's walk (op 1471, model_index.rs's layer_objects) to the bit
// against the TypeScript whole build (fromModule off): every layer's list, the lookups by id in their order, the records,
// the class counts and byLayer. Parts: (1) the public vwx samples (VWX_SAMPLES, default
// ~/Desktop/openvwx-scratch/version-samples/vwx, recursively), each opened with its mirror held; (2) blank drawings in mm
// and feet and inches; (3) seeded edits on blank drawings, each followed by a whole build (the mirror follows the edits).
// A layer the module hands back (handOver) is counted, not compared; a module that answers nothing where the mirror is
// held is a failure. Timings: the TypeScript whole build against the module-filled one, best of three, on the largest sample.
//   npx tsx packages/vwx/src/objectIndexBuildWasm.check.ts </dev/null   (from web/)

import { readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ } from "@rodeo.build/format";
import { blankDrawing } from "./blank.ts";
import { openVwx } from "./index.ts";
import { type Model, guidOf } from "./model.ts";
import { type Index, type IndexSource, ObjectIndex } from "./objectIndex.ts";
import type { Rec } from "./records.ts";
import { wasm } from "./wasm.ts";

await wasm.use(readFileSync(new URL("../vwx.wasm", import.meta.url)));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");

const sampleDir = process.env.VWX_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/vwx");
const MAX_SAMPLES = Number(process.env.VWX_BUILD_SAMPLES ?? 100000);
const EDIT_RUNS = Number(process.env.VWX_EDIT_RUNS ?? 4);
const EDIT_STEPS = Number(process.env.VWX_EDIT_STEPS ?? 25);

let failures = 0;
let compared = 0;
let handed = 0;
let skipped = 0;
let objectsCompared = 0;
const shown: string[] = [];
const fail = (what: string, detail: string) => {
  failures++;
  if (shown.length < 40) shown.push(`${what}: ${detail}`);
};

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (/\.(vwx|sta)$/i.test(name)) out.push(p);
  }
  return out;
}

/** The structures of an index as plain values: entries in their insertion order, records by their index. */
function snapshot(idx: Index): unknown {
  return {
    byLayer: [...idx.byLayer],
    objects: [...idx.objects],
    recs: [...idx.recs].map(([k, r]) => [k, (r as Rec).index]),
    classCounts: [...idx.classCounts],
  };
}

/** The whole build's source for a model's drawing layers, as Model.index() gives it (no open definition or annotations). */
function sourceOf(model: Model): IndexSource {
  const m = model as unknown as {
    layerRecs: Rec[];
    indexSource(layers: { rec: Rec; id: string; counted: boolean }[], notes: null, changed: null): IndexSource;
  };
  return m.indexSource(m.layerRecs.map((rec) => ({ rec, id: guidOf(rec), counted: true })), null, null);
}

/** Compares the module-filled whole build of `model` with the TypeScript's; counts what the module answered. */
function compareModel(model: Model, tag: string): void {
  compared++;
  if (!model.heldMirror()) {
    skipped++;
    return;
  }
  const src = sourceOf(model);
  const mod = src.fromModule?.() ?? null;
  if (!mod) {
    fail(tag, "the module gave no layers while the mirror is held");
    return;
  }
  if (mod.some((l) => l.handOver)) {
    handed++;
    return;
  }
  const ts = new ObjectIndex().update({ ...src, fromModule: null });
  const filled = new ObjectIndex().update(src);
  const d = differ(snapshot(filled), snapshot(ts));
  if (d) fail(tag, d);
  for (const l of ts.byLayer.values()) objectsCompared += l.length;
}

// (1) the public samples, as opened
const samplePaths = walk(sampleDir).slice(0, MAX_SAMPLES);
let largest = { path: "", size: -1 };
for (const p of samplePaths) {
  let model: Model;
  try {
    model = openVwx(new Uint8Array(readFileSync(p)), p.split("/").pop()!).doc as Model;
  } catch {
    continue;
  }
  const size = statSync(p).size;
  if (size > largest.size) largest = { path: p, size };
  compareModel(model, p.split("/").pop()!);
}

// (2) blank drawings
for (const units of ["mm", "ftin"] as const) {
  compareModel(openVwx(blankDrawing(units), `blank-${units}.vwx`).doc as Model, `blank ${units}`);
}

// (3) seeded edits on blank drawings
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
let edits = 0;
for (let run = 0; run < EDIT_RUNS; run++) {
  const r = rng(0x9a10 + run);
  const s = openVwx(blankDrawing("mm"), `build-edit-${run}.vwx`);
  const model = s.doc as Model;
  model.heldMirror();
  for (let step = 0; step < EDIT_STEPS; step++) {
    const designs = model.layers().filter((l) => l.kind === "design");
    if (designs.length === 0) break;
    const layer = designs[Math.floor(r() * designs.length)]!.id;
    const own = model.objects(layer).map((o) => o.id).filter((id) => !id.includes("/"));
    const x = Math.floor(r() * 20000);
    const y = Math.floor(r() * 20000);
    const k = Math.floor(r() * 6);
    const defs = model.symbolDefs();
    try {
      if (k <= 1 || own.length === 0) s.addObject(layer, { kind: "rect", x0: x, y0: y, x1: x + 800 + Math.floor(r() * 3000), y1: y + 500 + Math.floor(r() * 2000) }, undefined, { penFore: Math.floor(r() * 8) });
      else if (k === 2) s.deleteObjects([own[Math.floor(r() * own.length)]!]);
      else if (k === 3) s.moveObjects([own[Math.floor(r() * own.length)]!], Math.floor(r() * 400) - 200, Math.floor(r() * 400) - 200);
      else if (k === 4) s.setAttributes([own[Math.floor(r() * own.length)]!], { penFore: Math.floor(r() * 8) });
      else if (defs.length > 0) s.insertSymbol(layer, defs[Math.floor(r() * defs.length)]!.index, { x, y });
      else s.addObject(layer, { kind: "line", a: { x, y }, b: { x: x + 900, y: y + 300 } });
      edits++;
    } catch {
      // a refused edit: the builds must still agree
    }
    compareModel(model, `edit ${run}.${step}`);
  }
}

// timings: the largest sample, warm, best of three
let timing = "";
if (largest.path) {
  const model = openVwx(new Uint8Array(readFileSync(largest.path)), largest.path.split("/").pop()!).doc as Model;
  model.heldMirror();
  const src = sourceOf(model);
  const best = (f: () => unknown) => {
    let b = Infinity;
    for (let i = 0; i < 3; i++) {
      const t0 = performance.now();
      f();
      b = Math.min(b, performance.now() - t0);
    }
    return b;
  };
  const tsMs = best(() => new ObjectIndex().update({ ...src, fromModule: null }));
  const callMs = best(() => src.fromModule?.());
  const modMs = best(() => new ObjectIndex().update(src));
  timing = `largest sample ${largest.path.split("/").pop()}: whole build TypeScript ${tsMs.toFixed(1)} ms, module-filled ${modMs.toFixed(1)} ms (the module's walk alone ${callMs.toFixed(1)} ms)`;
}

console.log(`samples: ${samplePaths.length} listed; ${compared} whole builds compared, ${objectsCompared} objects in the TypeScript lists`);
console.log(`blank and edited drawings: ${EDIT_RUNS} runs x ${EDIT_STEPS} steps, ${edits} edits applied`);
console.log(`handed back by the module: ${handed}; not held (skipped): ${skipped}`);
if (timing) console.log(timing);
if (failures) {
  for (const line of shown) console.log(line);
  console.log(`objectIndexBuildWasm: FAIL (${failures} differences)`);
  process.exit(1);
}
console.log("objectIndexBuildWasm: ok");
