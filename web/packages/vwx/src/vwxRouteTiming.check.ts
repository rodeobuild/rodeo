// The route's gate table (slice 9l6 step 2): for each drawing, the module's first kept build (the editor's path: HeldMirror.open,
// xtAnswersOf, op 941, decodeValue, keptFromWalk) against the TypeScript's cold kept build (buildModel3d on a newly opened
// drawing), each run on a drawing newly opened, the two alternated in one process. Best of VWX_RUNS (default 5) runs each.
// Run from web/: `npx tsx packages/vwx/src/vwxRouteTiming.check.ts <source> ... </dev/null`. A source is a .vwx path, or
// `made-extrude-N` / `made-sweep-N`, or `made-mix-<extrude|sweep>-T-N[-gG]` (T rectangles, every Nth made 3D, those in
// groups of G: madeMix) (VWX_SCRATCH names the folder of cached made-up drawings, as in vwxKeptTiming.check.ts).
//
// Columns: MB, records, mesh records (countMeshRecords, the route's count, and its cost on the first drawing in ms), meshes
// (TypeScript / module, which must agree), the module's best total with its parts (open = mirror, xt, 941 = the walk and
// the encoding in the module, decode, fill = keptFromWalk), the TypeScript's best, the ratio (TypeScript / module, above 1
// the module wins) and the 1-minute load average before the drawing's runs (the machine is shared). Run under
// `node --expose-gc --import tsx` and each run starts from a collected heap, so neither side pays to collect the other's
// answer (RUST.md, rule 6).

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { loadavg } from "node:os";
import { blankDrawing } from "./blank.ts";
import { openVwx } from "./index.ts";
import { buildModel3d, countMeshRecords, currentTurnSteps, keptFromWalk, newKeptModel, xtAnswersOf } from "./model3d.ts";
import { csgLimit } from "./csg.ts";
import { cancelXt } from "./parasolid.ts";
import { HeldMirror } from "./heldModel.ts";
import type { Model } from "./model.ts";
import { wasm } from "./wasm.ts";

// VWX_WASM names another build of the module; the default is this package's vwx.wasm. VWX_ONE_BUFFER=1 decodes op 941's answer
// with format's oneBuffer option (decodeValue's DecodeOptions).
await wasm.use(readFileSync(process.env.VWX_WASM ?? new URL("../vwx.wasm", import.meta.url)));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");

const BUILD_KEPT = 941;
const gc = (globalThis as { gc?: () => void }).gc ?? (() => {});
const RUNS = Number(process.env.VWX_RUNS ?? 5);

const once = (f: () => unknown): { ms: number; value: unknown } => {
  const t = performance.now();
  const value = f();
  return { ms: performance.now() - t, value };
};

/** A blank drawing with N rectangles on a design layer, each extruded (2 m) or swept (a quarter turn in 15 steps). */
function madeUp(kind: "extrude" | "sweep", n: number): Uint8Array {
  const s = openVwx(blankDrawing("mm"), "made-up.vwx");
  const layer = s.createLayer("Made-up design", "design", 50);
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

/**
 * A blank drawing with T rectangles on a design layer, every Nth of them extruded (2 m) or swept (a quarter turn in 15
 * steps), the rest left flat: the gate's made-up mixes of 2D and 3D. With G > 0, the 3D objects go in groups of G.
 */
function madeMix(kind: "extrude" | "sweep", t: number, every: number, group: number): Uint8Array {
  const s = openVwx(blankDrawing("mm"), "made-up.vwx");
  const layer = s.createLayer("Made-up design", "design", 50);
  const shapes = [];
  for (let i = 0; i < t; i++) {
    const x = (i % 500) * 1500;
    const y = Math.floor(i / 500) * 1500;
    shapes.push({ kind: "rect" as const, x0: x, y0: y, x1: x + 1000, y1: y + 1000 });
  }
  const ids = s.addObjects(layer, shapes);
  const picked = ids.filter((_, i) => i % every === 0);
  const made = kind === "extrude" ? s.extrudeObjects(picked, 2000) : s.sweepObjects(picked, 360, 15);
  if (group > 0) for (let i = 0; i < made.length; i += group) s.groupObjects(made.slice(i, i + group));
  return s.doc.toBytes();
}

function bytesOf(arg: string): { label: string; bytes: Uint8Array; expect: number | null } {
  const made = /^made-(extrude|sweep)-(\d+)$/.exec(arg);
  // made-mix-<extrude|sweep>-T-N[-gG]: see madeMix
  const mix = /^made-mix-(extrude|sweep)-(\d+)-(\d+)(?:-g(\d+))?$/.exec(arg);
  if (!made && !mix) return { label: arg.split("/").slice(-2).join("/"), bytes: readFileSync(arg), expect: null };
  const dir = process.env.VWX_SCRATCH;
  if (!dir) throw new Error("VWX_SCRATCH names a scratch folder for the made-up drawings");
  const cache = `${dir}/${arg}.vwx`;
  const n = made ? Number(made[2]) : null;
  if (existsSync(cache)) return { label: arg, bytes: readFileSync(cache), expect: n };
  const bytes = made ? madeUp(made[1] as "extrude" | "sweep", Number(made[2])) : madeMix(mix![1] as "extrude" | "sweep", Number(mix![2]), Number(mix![3]), Number(mix![4] ?? 0));
  writeFileSync(cache, bytes);
  return { label: arg, bytes, expect: n };
}

/** The module's copy of the records without HeldMirror's cap (op 704 and 701, as heldModel.ts sends them). */
function uncappedOpen(datas: readonly Uint8Array[]): { id: number; close(): void } {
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
  const id = 2_000_000 + uncappedId++;
  wasm.strict(704, [id, lengths, bytes]);
  return { id, close: () => void wasm.strict(701, [id]) };
}
let uncappedId = 0;

const best = (xs: number[]): number => Math.min(...xs);
const f1 = (x: number): string => x.toFixed(1).padStart(8);

let failures = 0;
console.log(`runs ${RUNS} (best of); ms; ratio = TypeScript / module (above 1: the module is faster)`);
for (const arg of process.argv.slice(2)) {
  const { label, bytes, expect } = bytesOf(arg);
  const load = loadavg()[0].toFixed(2);
  const tsMs: number[] = [];
  const modMs: number[] = [];
  const parts = { open: [] as number[], xt: [] as number[], walk: [] as number[], decode: [] as number[], fill: [] as number[] };
  let meshesTs = -1;
  let meshesMod = -1;
  let count = -1;
  let countMs = 0;
  for (let i = 0; i < RUNS; i++) {
    const order = i % 2 === 0 ? ["ts", "mod"] : ["mod", "ts"];
    for (const side of order) {
      if (side === "ts") {
        const doc = openVwx(bytes, label).doc as Model;
        gc();
        const r = once(() => buildModel3d(doc, newKeptModel()));
        tsMs.push(r.ms);
        meshesTs = (r.value as unknown[]).length;
        cancelXt(doc);
        continue;
      }
      const doc = openVwx(bytes, label).doc as Model;
      if (i === 0) {
        const c = once(() => countMeshRecords(doc));
        count = c.value as number;
        countMs = c.ms;
      }
      // the editor's open (HeldMirror.open, which refuses past MIRROR_MAX_BYTES); VWX_UNCAPPED=1 opens the records anyway, as
      // vwxKeptTiming.check.ts does, to time a drawing past the cap (the route would not send it to the module)
      gc();
      const held = once(() => (HeldMirror.open(doc.datas) ?? (process.env.VWX_UNCAPPED ? uncappedOpen(doc.datas) : null)));
      if (!held.value) throw new Error(`${label}: the mirror is not held (over its cap, or the module is not in use)`);
      const mirror = held.value as HeldMirror;
      const xt = once(() => xtAnswersOf(doc));
      // 941's answer is decoded in the call, straight from the module's memory (format's `encoded`), so its "941" time
      // holds the decode; VWX_ONE_BUFFER=0 decodes without oneBuffer (each typed array its own buffer)
      const walk = once(() => wasm.strict(BUILD_KEPT, [mirror.id, csgLimit(), currentTurnSteps(), xt.value], { oneBuffer: process.env.VWX_ONE_BUFFER !== "0" }));
      const dec = { ms: 0, value: walk.value };
      const fill = once(() => keptFromWalk(doc, dec.value as never));
      meshesMod = (fill.value as { meshes: unknown[] }).meshes.length;
      modMs.push(held.ms + xt.ms + walk.ms + dec.ms + fill.ms);
      parts.open.push(held.ms);
      parts.xt.push(xt.ms);
      parts.walk.push(walk.ms);
      parts.decode.push(dec.ms);
      parts.fill.push(fill.ms);
      mirror.close();
      cancelXt(doc);
    }
  }
  const mb = (bytes.length / 1e6).toFixed(1);
  if (meshesTs !== meshesMod) {
    failures++;
    console.log(`FAIL ${label}: the TypeScript gives ${meshesTs} meshes, the module ${meshesMod}`);
  }
  if (expect !== null && (meshesTs !== expect || meshesMod !== expect)) {
    failures++;
    console.log(`FAIL ${label}: expected ${expect} meshes`);
  }
  const ts = best(tsMs);
  const mod = best(modMs);
  const rec = recordsOf(bytes);
  console.log(
    `${label.padEnd(30)} ${mb.padStart(7)} MB  records ${String(rec.records).padStart(8)} (${rec.mb} MB)  mesh records ${String(count).padStart(7)} (${countMs.toFixed(1)} ms)  meshes ${meshesTs}/${meshesMod}  module ${f1(mod)} = open ${best(parts.open).toFixed(1)} + xt ${best(parts.xt).toFixed(1)} + 941 ${best(parts.walk).toFixed(1)} + decode ${best(parts.decode).toFixed(1)} + fill ${best(parts.fill).toFixed(1)}  TypeScript ${f1(ts)}  ratio ${(ts / mod).toFixed(2)}  load ${load}`,
  );
}
if (failures > 0) {
  console.log(`${failures} FAIL`);
  process.exitCode = 1;
}

/** The records' count and their bytes (the mirror's cap is on the bytes): read by a plain open, outside the timings. */
function recordsOf(bytes: Uint8Array): { records: number; mb: string } {
  const datas = (openVwx(bytes, "records").doc as Model).datas;
  let size = 0;
  for (const d of datas) size += d.length;
  return { records: datas.length, mb: (size / 1e6).toFixed(1) };
}
