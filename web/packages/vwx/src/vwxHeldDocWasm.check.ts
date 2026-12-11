// Checks the held drawings in vwx.wasm (slice 10: rust/src/held_doc.rs, operations 700 to 703) against the TypeScript, to
// the bit, and that a drawing the module no longer holds falls back. Run from web/:
//   npx tsx packages/vwx/src/vwxHeldDocWasm.check.ts </dev/null
// Parts: (1) every public sample: open it in the module, then its drawable records' shapes, their record indexes and the
// summary, against openVwx and decodeShape in TypeScript; (2) made-up files: cut short and mutated samples, and samples
// whose owners and kinds are rewritten so the trees are new (writeContainer of the rewritten records); (3) a held
// drawing after a renewal of the module (wasm.use with the module again: a new instance, the old table gone), the least
// recently used drawing closed past four, close; (4) timings on the largest sample: the open, and the drawable shapes
// held against TypeScript (open included). VWX_SAMPLES (default ~/Desktop/openvwx-scratch/version-samples/vwx).

import { readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ, HandedToTypeScript, NO_WASM } from "@rodeo.build/format";
import { openVwx } from "./index.ts";
import { readContainer, writeContainer } from "./container.ts";
import { decodeShape } from "./geometry.ts";
import type { Model } from "./model.ts";
import { buildTree, type Rec, splitRecords } from "./records.ts";
import { wasm } from "./wasm.ts";

await wasm.use(readFileSync(new URL("../vwx.wasm", import.meta.url)));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");

const OPEN = 700;
const CLOSE = 701;
const DECODE = 702;
const INDEXES = 703;

/** geometry's drawable types (the list the TypeScript's checks filter by). */
const DRAWABLE = [2, 17, 81, 3, 13, 5, 9, 25, 111, 21, 4, 6, 10, 14];

const sampleDir = process.env.VWX_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/vwx");

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (/\.(vwx|sta)$/i.test(name)) out.push(p);
  }
  return out;
}

let failures = 0;
let handedCount = 0;
const handedWhy = new Map<string, number>();
let compared = 0;
const shown: string[] = [];
const fail = (what: string, detail: string) => {
  failures++;
  if (shown.length < 20) shown.push(`${what}: ${detail}`);
};

/** A call's outcome: its value, the error's message, or "handed" when the module gave the call to the TypeScript. */
type Outcome = { value: unknown } | { error: string } | { handed: string };

function outcome(op: number, input: unknown[]): Outcome {
  try {
    return { value: wasm.strict(op, input) };
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      handedWhy.set(e.message, (handedWhy.get(e.message) ?? 0) + 1);
      return { handed: e.message };
    }
    return { error: (e as Error).message };
  }
}

/** The TypeScript's outcome of the same reads: the summary and the drawable shapes of openVwx's model. */
function tsDrawing(bytes: Uint8Array): { summary: unknown; shapes: unknown; indexes: number[] } | { error: string } {
  try {
    // the Model's records: splitRecords of the container's raw stream, hung by buildTree (model.ts's rebuild)
    const c = readContainer(bytes);
    const recs: Rec[] = splitRecords(c.raw);
    buildTree(recs);
    const idx: number[] = [];
    recs.forEach((r, i) => DRAWABLE.includes(r.type) && idx.push(i));
    const summary = { header: c.header, createdWith: c.createdWith, savedWith: c.savedWith, build: c.build, units: c.units, count: recs.length };
    let shapes: unknown;
    try {
      shapes = idx.map((i) => decodeShape(recs[i]));
    } catch (e) {
      shapes = { error: (e as Error).message };
    }
    return { summary, shapes, indexes: idx };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

/** One drawing through the module against the TypeScript: open, shapes, indexes, close. */
function compareDrawing(bytes: Uint8Array, name: string, id: number): void {
  const ts = tsDrawing(bytes);
  const opened = outcome(OPEN, [bytes, id]);
  if ("handed" in opened) {
    handedCount++;
    return;
  }
  if ("error" in opened) {
    if (!("error" in ts)) return fail(`${name} open`, `module throws ${JSON.stringify(opened.error)}, TypeScript reads it`);
    compared++;
    if (opened.error !== ts.error) fail(`${name} open error`, `${opened.error} vs ${ts.error}`);
    return;
  }
  if ("error" in ts) return fail(`${name} open`, `TypeScript throws ${ts.error}, module reads it`);
  compared++;
  const d1 = differ(opened.value, ts.summary, "summary");
  if (d1) fail(`${name} summary`, d1);
  const shapes = outcome(DECODE, [id]);
  if ("handed" in shapes) return fail(`${name} shapes`, "the drawing was lost in the same turn it was opened");
  const got = "error" in shapes ? { error: shapes.error } : shapes.value;
  const d2 = differ(got, ts.shapes, "shapes");
  if (d2) fail(`${name} shapes`, d2);
  const idx = outcome(INDEXES, [id]);
  if ("handed" in idx || "error" in idx) return fail(`${name} indexes`, JSON.stringify(idx));
  const d3 = differ(idx.value, Uint32Array.from(ts.indexes), "indexes");
  if (d3) fail(`${name} indexes`, d3);
  compared += 3;
  const closed = outcome(CLOSE, [id]);
  if (!("value" in closed)) fail(`${name} close`, JSON.stringify(closed));
}

// ---- (1) every public sample -----------------------------------------------------------------------------------------

const files = walk(sampleDir);
let largest: { file: string; bytes: Uint8Array } | null = null;
let largestSize = 0;
let sampleBytes = 0;
const t0 = performance.now();
for (const file of files) {
  const bytes = new Uint8Array(readFileSync(file));
  sampleBytes += bytes.length;
  if (bytes.length > largestSize) {
    largestSize = bytes.length;
    largest = { file, bytes };
  }
  compareDrawing(bytes, file.split("/").pop() ?? file, 1);
}
console.log(`samples: ${files.length} files, ${(sampleBytes / 1e6).toFixed(1)} MB, ${compared} comparisons, ${handedCount} handed so far`);

// ---- (2) made-up files: cut short, mutated, and trees rewritten ----------------------------------------------------

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const small = files
  .filter((f) => statSync(f).size < 2_000_000)
  .map((f) => new Uint8Array(readFileSync(f)))
  .slice(0, 3);
const rand = mulberry32(20261211);
let variants = 0;
for (const base of small) {
  for (let k = 0; k < 12; k++) {
    const cut = Math.floor(rand() * base.length);
    const v = base.slice(0, cut);
    compareDrawing(v, `cut ${cut} of ${base.length}`, 2);
    variants++;
  }
  for (let k = 0; k < 12; k++) {
    const m = base.slice();
    for (let e = 0; e < 3; e++) m[Math.floor(rand() * m.length)] = Math.floor(rand() * 256);
    compareDrawing(m, `mutated ${k} of ${base.length}`, 2);
    variants++;
  }
}
// new trees: the records of a sample with their owners and kinds rewritten, written back as a container
for (const base of small) {
  const c = readContainer(base);
  if (!("raw" in c)) continue;
  const recs = splitRecords(c.raw);
  for (let k = 0; k < 8; k++) {
    const owners: Array<[number, number]> = [[0, 0]];
    const parts = recs.map((r) => {
      const d = r.data.slice();
      const dv = new DataView(d.buffer);
      const pick = rand();
      if (pick < 0.3) {
        const [lo, hi] = owners[Math.floor(rand() * owners.length)];
        dv.setUint32(0x26, lo, true);
        dv.setUint32(0x2a, hi, true);
      }
      if (rand() < 0.25) d[0x19] = rand() < 0.5 ? 0 : Math.floor(rand() * 8) + 1;
      owners.push([dv.getUint32(0x26, true), dv.getUint32(0x2a, true)]);
      if (owners.length > 40) owners.splice(0, 1);
      return d;
    });
    const raw = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of parts) {
      raw.set(p, at);
      at += p.length;
    }
    const bytes = writeContainer(c.header, raw);
    compareDrawing(bytes, `rewritten trees ${k} of ${base.length}`, 3);
    variants++;
  }
}
console.log(`made-up: ${variants} files, ${compared} comparisons, ${handedCount} handed so far`);

// ---- (3) renewal, lost handles, the least recently used drawing, close ----------------------------------------------

const sample = small[0];
if (!sample) throw new Error("no small public sample to hold");
for (let id = 301; id <= 305; id++) {
  const o = outcome(OPEN, [sample, id]);
  if (!("value" in o)) throw new Error(`open ${id}: ${JSON.stringify(o)}`);
}
const dropped = outcome(DECODE, [301]);
if (!("handed" in dropped)) fail("LRU", `id 301 (the least recently used of five) still answers: ${JSON.stringify(dropped)}`);
for (const id of [302, 303, 304, 305]) {
  const o = outcome(DECODE, [id]);
  if (!("value" in o)) fail("LRU", `id ${id} should be held: ${JSON.stringify(o)}`);
}
outcome(CLOSE, [305]);
if (!("handed" in outcome(DECODE, [305]))) fail("close", "id 305 answers after close");
// a renewal: the module started again from its bytes; its held drawings are gone with the old instance
await wasm.use(readFileSync(new URL("../vwx.wasm", import.meta.url)));
const lost = outcome(DECODE, [302]);
if (!("handed" in lost)) fail("renewal", `id 302 answers after a renewal: ${JSON.stringify(lost)}`);
if (wasm.call(DECODE, [302]) !== NO_WASM) fail("renewal", "a lost id does not give NO_WASM to call");
const reopen = outcome(OPEN, [sample, 302]);
if (!("value" in reopen)) fail("renewal", `reopen after renewal: ${JSON.stringify(reopen)}`);
const again = tsDrawing(sample);
if ("error" in again) fail("renewal", "TypeScript cannot read the sample");
else {
  const d = differ(outcome(DECODE, [302]), { value: again.shapes }, "reopened shapes");
  if (d) fail("renewal", d);
}
outcome(CLOSE, [302]);
console.log(`held: LRU, close and renewal checked (${handedCount} handed so far)`);

// ---- (3b) a held drawing across a turn of the event loop ------------------------------------------------------------
// wasm.ts renews the module in the background once its memory passes 64 MB, after the call that grew it: the new
// instance takes over at the next turn, and the held drawings with it. Measured, not assumed: open each sample, let a
// turn pass, then ask for its shapes.

const turn = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
let survived = 0;
const lostBig: string[] = [];
const sameError: string[] = [];
for (const file of files) {
  const bytes = new Uint8Array(readFileSync(file));
  const name = file.split("/").pop() ?? file;
  const o = outcome(OPEN, [bytes, 501]);
  if (!("value" in o)) continue;
  await turn();
  // "handed" is the one answer that means the drawing is gone (closed, or lost with a renewed module); an error the
  // module gives is a still-held drawing whose decode fails, which is checked against TypeScript's own error
  const s = outcome(DECODE, [501]);
  if (!("handed" in s)) survived++;
  else if (bytes.length > 1_000_000) lostBig.push(`${name} (${(bytes.length / 1e6).toFixed(1)} MB)`);
  if ("error" in s) {
    const ts = tsDrawing(bytes);
    const tsShapes = "error" in ts ? null : ts.shapes;
    const tsMsg = tsShapes && typeof tsShapes === "object" && "error" in tsShapes ? (tsShapes as { error: string }).error : null;
    if (tsMsg === s.error) sameError.push(name);
    else fail("held across a turn", `${name}: module error ${JSON.stringify(s.error)}, TypeScript ${JSON.stringify(tsMsg)}`);
  }
  outcome(CLOSE, [501]);
}
console.log(`held across a turn: ${survived} of ${files.length} samples still held after one turn; lost: ${lostBig.join(", ") || "none over 1 MB"}`);
console.log(`  decode fails the same way in TypeScript (still held): ${sameError.join(", ") || "none"}`);

// ---- (4) timings on the largest sample ------------------------------------------------------------------------------

if (largest) {
  const { bytes, file } = largest;
  const name = file.split("/").pop() ?? file;
  const reps = 3;
  let tsOpen = Infinity;
  let tsAll = Infinity;
  let modOpen = Infinity;
  let modAll = Infinity;
  let heldShapes = 0;
  for (let i = 0; i < reps; i++) {
    let a = performance.now();
    const doc = openVwx(bytes, name).doc as Model;
    tsOpen = Math.min(tsOpen, performance.now() - a);
    const recs: Rec[] = (doc as unknown as { recs: Rec[] }).recs;
    const t = performance.now();
    const list = recs.filter((r) => DRAWABLE.includes(r.type)).map((r) => decodeShape(r));
    tsAll = Math.min(tsAll, performance.now() - t);
    heldShapes = list.length;
    // the open of the module on the same id, then the shapes it holds (warm, no yield in between)
    a = performance.now();
    const o = outcome(OPEN, [bytes, 401]);
    modOpen = Math.min(modOpen, performance.now() - a);
    if (!("value" in o)) throw new Error(`timing open: ${JSON.stringify(o)}`);
    const u = performance.now();
    const s = outcome(DECODE, [401]);
    modAll = Math.min(modAll, performance.now() - u);
    if (!("value" in s)) throw new Error(`timing decode: ${JSON.stringify(s)}`);
    outcome(CLOSE, [401]);
  }
  console.log(`timings ${name} (${(bytes.length / 1e6).toFixed(1)} MB, ${heldShapes} drawable records), best of ${reps}:`);
  console.log(`  TypeScript open (openVwx): ${tsOpen.toFixed(1)} ms`);
  console.log(`  module open (700): ${modOpen.toFixed(1)} ms`);
  console.log(`  TypeScript shapes of the drawables (decodeShape over the open model): ${tsAll.toFixed(1)} ms`);
  console.log(`  module shapes of the held drawables (702): ${modAll.toFixed(1)} ms`);
  console.log(`  TypeScript open plus shapes: ${(tsOpen + tsAll).toFixed(1)} ms; module open plus shapes: ${(modOpen + modAll).toFixed(1)} ms`);
}

console.log(`${compared} comparisons, ${handedCount} handed to the TypeScript, ${((performance.now() - t0) / 1000).toFixed(1)} s in all`);
for (const [why, n] of handedWhy) console.log(`handed ${n}: ${why}`);
for (const s of shown) console.log(`FAIL ${s}`);
console.log(`${failures === 0 ? "ok" : "FAIL"}: ${failures} failures`);
if (failures) process.exit(1);
