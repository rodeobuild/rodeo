// Times the first kept build (op 941, model3d_walk.rs) in its parts, and the TypeScript's cold kept build, on the drawings
// given as arguments. Run from web/ (`npx tsx packages/vwx/src/vwxKeptTiming.check.ts <source> ... </dev/null`). A source is
// a path to a .vwx, or a made-up drawing: `made-extrude-N` or `made-sweep-N` (N objects, each a rectangle on a design
// layer of a blank drawing, extruded or swept by the package's own writer, so the TypeScript's kept build makes one mesh
// each; the drawing is written in memory, saved with toBytes, and reopened the way a file is).
//
// For each drawing, best of five cold runs, each on a drawing newly opened (for the module, its mirror opened and timed
// first, then the walk (942) or the whole build (941), which alternate from run to run):
//   mirror open   the module's copy of the records (op 704, as heldModel.ts's HeldMirror.open sends it; the cap is not applied)
//   walk          op 942: the walk alone, its counts out (no encoding, no copy into JavaScript)
//   whole         op 941: the walk, the answer encoded in the module and decoded in JavaScript (wasm.strict's time)
//   decode        decodeValue of the same answer's bytes (the JavaScript half of the copy out)
//   encode        whole - walk - decode (the module's half of the answer)
//   fill          keptFromWalk on the decoded answer
//   TypeScript    buildModel3d(doc, newKeptModel()) on a newly opened drawing
// Every made-up drawing is checked first: the TypeScript and the module must each give N meshes, or the run fails.

import { readFileSync } from "node:fs";
import { decodeValue, encodeValue } from "@rodeo.build/format";
import { blankDrawing } from "./blank.ts";
import { openVwx } from "./index.ts";
import { buildModel3d, currentTurnSteps, keptFromWalk, newKeptModel, xtAnswersOf, type WalkAnswer } from "./model3d.ts";
import { csgLimit } from "./csg.ts";
import { cancelXt } from "./parasolid.ts";
import type { Model } from "./model.ts";
import { wasm } from "./wasm.ts";

// VWX_MEASURE=1 (slice 9l2): one cold walk (942) per argument, no TypeScript side and no fill. It prints the walk's time,
// the module's wasm memory (the instance is caught as it starts), the Node process's resident size and the swap used,
// so each argument should run in a process of its own.
const MEASURE = process.env.VWX_MEASURE === "1";
const started: { instance: WebAssembly.Instance | null } = { instance: null };
if (MEASURE) {
  const real = WebAssembly.instantiate;
  WebAssembly.instantiate = (async (source: WebAssembly.Module, imports?: WebAssembly.Imports) => {
    const instance = await real(source, imports);
    started.instance = instance;
    return instance;
  }) as typeof WebAssembly.instantiate;
}

// VWX_WASM names another build of the module (the base commit's, to compare); the default is this package's vwx.wasm
await wasm.use(readFileSync(process.env.VWX_WASM ?? new URL("../vwx.wasm", import.meta.url)));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");

const OPEN_RECORDS = 704;
const CLOSE = 701;
const BUILD_KEPT = 941;
const BUILD_WALK = 942;
const RUNS = 5;

let heldId = 1_000_000;

const once = (f: () => unknown): { ms: number; value: unknown } => {
  const t = performance.now();
  const value = f();
  return { ms: performance.now() - t, value };
};

/** Holds the records in the module as HeldMirror.open sends them (heldModel.ts), without its cap. */
function openMirror(datas: readonly Uint8Array[], id: number): void {
  let size = 0;
  for (const d of datas) size += d.length;
  const lengths = new Uint32Array(datas.length);
  const bytes = new Uint8Array(size);
  let at = 0;
  for (let i = 0; i < datas.length; i++) {
    lengths[i] = datas[i].length;
    bytes.set(datas[i], at);
    at += datas[i].length;
  }
  wasm.strict(OPEN_RECORDS, [id, lengths, bytes]);
}

/** A blank drawing with N rectangles on a design layer, each extruded (2 m) or swept (a quarter turn in 15 steps). */
function madeUp(kind: "extrude" | "sweep", n: number): Uint8Array {
  const s = openVwx(blankDrawing("mm"), "made-up.vwx");
  const layer = s.createLayer("Made-up design", "design", 50);
  // one change for all of them: a call per object rebuilds the drawing each time, which takes hours at 200,000
  const shapes = [];
  for (let i = 0; i < n; i++) {
    const x = (i % 500) * 1500;
    const y = Math.floor(i / 500) * 1500;
    shapes.push({ kind: "rect" as const, x0: x, y0: y, x1: x + 1000, y1: y + 1000 });
  }
  const ids = s.addObjects(layer, shapes);
  if (kind === "extrude") s.extrudeObjects(ids, 2000);
  else s.sweepObjects(ids, 360, 15);
  return s.doc.toBytes();
}

const best = (xs: number[]): number => Math.min(...xs);

interface Source {
  label: string;
  bytes: Uint8Array;
  /** the meshes a made-up drawing must give on both sides, or null for a file */
  expect: number | null;
}

function sourceOf(arg: string): Source {
  const made = /^made-(extrude|sweep)-(\d+)$/.exec(arg);
  if (made) {
    const n = Number(made[2]);
    const t = performance.now();
    const bytes = madeUp(made[1] as "extrude" | "sweep", n);
    console.log(`made ${made[1]} x${n}: ${(bytes.length / 1e6).toFixed(1)} MB written in ${((performance.now() - t) / 1000).toFixed(1)} s`);
    return { label: arg, bytes, expect: n };
  }
  return { label: arg.split("/").slice(-2).join("/"), bytes: readFileSync(arg), expect: null };
}

const args = process.argv.slice(2);
let failures = 0;

for (const arg of args) {
  const src = sourceOf(arg);
  const { bytes, label } = src;
  if (MEASURE) {
    const mb = (x: number): string => (x / 2 ** 20).toFixed(0).padStart(6);
    const memory = (): number => (started.instance!.exports.memory as WebAssembly.Memory).buffer.byteLength;
    const mDoc = openVwx(bytes, label).doc as Model;
    const id = heldId++;
    const opened = once(() => openMirror(mDoc.datas, id)).ms;
    const before = memory();
    const xt = xtAnswersOf(mDoc);
    const r = once(() => wasm.strict(BUILD_WALK, [id, csgLimit(), currentTurnSteps(), xt]));
    const shape = Object.entries(r.value as Record<string, unknown>)
      .map(([k, v]) => `${k}:${Array.isArray(v) || ArrayBuffer.isView(v) ? (v as ArrayLike<unknown>).length : typeof v}`)
      .join(" ");
    console.log(
      `${label.padEnd(16)} mirror open ${opened.toFixed(0).padStart(8)} ms  walk ${r.ms.toFixed(0).padStart(9)} ms  wasm memory before ${mb(before)} MB after ${mb(memory())} MB  rss ${mb(process.memoryUsage().rss)} MB  ${shape}`,
    );
    wasm.strict(CLOSE, [id]);
    cancelXt(mDoc);
    continue;
  }
  const size = bytes.length;
  const openMs: number[] = [];
  const walkMs: number[] = [];
  const wholeMs: number[] = [];
  const decodeMs: number[] = [];
  const fillMs: number[] = [];
  const againMs: number[] = [];
  const tsMs: number[] = [];
  let counts = "";
  let tsMeshes = -1;
  for (let i = 0; i < RUNS; i++) {
    // the TypeScript, cold: a drawing newly opened
    const tsDoc = openVwx(bytes, label).doc as Model;
    const ts = once(() => buildModel3d(tsDoc, newKeptModel()));
    tsMs.push(ts.ms);
    tsMeshes = (ts.value as unknown[]).length;
    cancelXt(tsDoc);
    const limit = csgLimit();
    const steps = currentTurnSteps();
    const order = i % 2 === 0 ? [BUILD_WALK, BUILD_KEPT] : [BUILD_KEPT, BUILD_WALK];
    for (const op of order) {
      // the module, cold: a drawing newly opened for it, its mirror opened (timed) before the walk or the build
      const mDoc = openVwx(bytes, label).doc as Model;
      const id = heldId++;
      openMs.push(once(() => openMirror(mDoc.datas, id)).ms);
      const xt = xtAnswersOf(mDoc);
      const r = once(() => wasm.strict(op, [id, limit, steps, xt]));
      if (op === BUILD_WALK) walkMs.push(r.ms);
      else {
        wholeMs.push(r.ms);
        const got = r.value as WalkAnswer;
        const encoded = encodeValue(got);
        decodeMs.push(once(() => decodeValue(encoded)).ms);
        fillMs.push(once(() => keptFromWalk(mDoc, got)).ms);
        // the same build again on the same held drawing (unchanged records: its Doc and memos are kept)
        const again = once(() => wasm.strict(BUILD_KEPT, [id, limit, steps, xt])).ms;
        againMs.push(again);
        if (i === 1) {
          const meshes = got.meshes.length;
          counts = `module: ${got.index.length} objects, ${meshes} meshes, ${got.placements.length} placed definitions`;
          if (src.expect !== null && meshes !== src.expect) {
            failures++;
            console.log(`FAIL ${label}: the module gives ${meshes} meshes, not ${src.expect}`);
          }
        }
      }
      wasm.strict(CLOSE, [id]);
      cancelXt(mDoc);
    }
  }
  counts += `; TypeScript: ${tsMeshes} meshes`;
  if (src.expect !== null && tsMeshes !== src.expect) {
    failures++;
    console.log(`FAIL ${label}: the TypeScript gives ${tsMeshes} meshes, not ${src.expect}`);
  }
  const b = {
    open: best(openMs),
    walk: best(walkMs),
    whole: best(wholeMs),
    decode: best(decodeMs),
    fill: best(fillMs),
    again: best(againMs),
    ts: best(tsMs),
  };
  const f = (x: number): string => x.toFixed(1).padStart(9);
  console.log(
    `${(size / 1e6).toFixed(1).padStart(7)} MB  mirror open ${f(b.open)}  walk ${f(b.walk)}  whole ${f(b.whole)}  encode ${f(b.whole - b.walk - b.decode)}  decode ${f(b.decode)}  fill ${f(b.fill)}  again ${f(b.again)}  TypeScript cold kept ${f(b.ts)} ms  ${label}`,
  );
  console.log(`   ${counts}`);
}
if (failures > 0) {
  console.log(`${failures} FAIL`);
  process.exitCode = 1;
}
