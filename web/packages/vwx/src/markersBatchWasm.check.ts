// Checks markerBatch (vwx.wasm op 1098, rust/src/markers.rs marker_paths_batch) against markerPathsTs per object, to the
// bit. Run from web/:
//   npx tsx packages/vwx/src/markersBatchWasm.check.ts </dev/null
// Made-up objects (every shape kind, arcs with and without their centre, rx, ry, start and sweep, zero and full sweeps,
// lines with one, two and many points, repeated and NaN points, every marker style, hidden and zero-size markers, angles
// at the edges, several scales) run in batches of 500, and the shapes and markers of every VWX_STRIDE-th public sample
// (default 5, under VWX_SAMPLES, default ~/Desktop/openvwx-scratch/version-samples/vwx). A trap or a difference fails.
// Ends with timings for 20,000 lines: markerPathsTs per object, the batch (flat answer), the batch read out per object,
// and the per-object routed call (markerPaths).

import { readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ } from "@rodeo.build/format";
import { markerBatch, markerPaths, markerPathsAt, markerPathsTs } from "./markers.ts";
import { openVwx } from "./index.ts";
import type { LineMarker, LineMarkers, MarkerStyle, Pt, Shape } from "./types.ts";
import { wasm } from "./wasm.ts";

const t0 = performance.now();
await wasm.use(readFileSync(new URL("../vwx.wasm", import.meta.url)));
let failures = 0;
let compared = 0;
let withMarkers = 0;
const shown: string[] = [];

function fail(what: string): void {
  failures++;
  if (shown.length < 12) shown.push(what);
}

class Rng {
  private s: number;
  constructor(seed: number) {
    this.s = seed >>> 0;
  }
  next(): number {
    this.s = (this.s + 0x6d2b79f5) >>> 0;
    let t = this.s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  pick<T>(xs: readonly T[]): T {
    return xs[Math.floor(this.next() * xs.length)]!;
  }
  num(): number {
    const r = this.next();
    if (r < 0.04) return Number.NaN;
    if (r < 0.06) return Number.POSITIVE_INFINITY;
    if (r < 0.2) return this.pick([0, -0, 1, -1, 360, -360, 90, 180, 1e9, -1e-9]);
    return (this.next() - 0.5) * 2000;
  }
}

const STYLES: readonly MarkerStyle[] = ["arrow", "dot", "slash"];
const SIZES = [0, 1e-9, 1 / 16384, 0.05, 0.125, 2, 3.5, 1000, Number.NaN];
const ANGLES = [0, 1, 15, 45, 89, 90, 135, -5, 255];
const SCALES = [2.5, 1, 0, -1, Number.NaN, Number.POSITIVE_INFINITY, 0.001, 25.4 * 1.7];

function markerOf(r: Rng): LineMarker | undefined {
  if (r.next() < 0.25) return undefined;
  return { style: r.pick(STYLES), size: r.pick(SIZES), angle: r.pick(ANGLES), width: 0 };
}

function markersOf(r: Rng): LineMarkers {
  const start = markerOf(r);
  const end = markerOf(r);
  return { ...(start ? { start } : {}), ...(end ? { end } : {}) };
}

function shapeOf(r: Rng): Shape {
  const kind = r.pick(["line", "line", "polyline", "polygon", "polygon", "arc", "arc", "text", "locus", "rect"] as const);
  if (kind === "arc") {
    const a: Record<string, unknown> = { kind: "arc", points: [], center: r.next() < 0.1 ? undefined : { x: r.num(), y: r.num() } };
    if (r.next() > 0.1) a.rx = r.pick([r.num(), 10, -10, 0]);
    if (r.next() > 0.3) a.ry = r.pick([r.num(), 5, -5, undefined]);
    if (r.next() > 0.3) a.startAngle = r.pick([0, 30, -45, 359, r.num()]);
    if (r.next() > 0.3) a.sweepAngle = r.pick([90, -90, 360, 0, 720, 180, r.num(), 1e-7]);
    return a as unknown as Shape;
  }
  const n = r.pick([0, 1, 2, 2, 3, 3, 4, 6, 20]);
  const points: Pt[] = [];
  for (let i = 0; i < n; i++) {
    if (points.length && r.next() < 0.15) points.push({ ...points[points.length - 1]! });
    else points.push({ x: r.num(), y: r.num() });
  }
  return { kind, points } as unknown as Shape;
}

/** One batch at one scale: each object's paths read out of the batch, against markerPathsTs, to the bit. */
function compareBatch(items: { shape: Shape; markers: LineMarkers }[], k: number, label: string): void {
  const batch = markerBatch(items, k);
  for (let i = 0; i < items.length; i++) {
    const want = markerPathsTs(items[i]!.shape, items[i]!.markers, k);
    compared++;
    const d = differ(markerPathsAt(batch, i), want);
    if (d) fail(`${label} object ${i} (k ${k}): ${d}`);
  }
}

// ---- the module answers at all ---------------------------------------------------------------------------------------

{
  // one horizontal line with an arrow at its end: row = kind 0, 2 points, k 1, start none, end an arrow 1 unit at 15 degrees
  const row = Float64Array.of(0, 2, 1, -1, 0, 0, 0, 1, 15, 0, 0, 10, 0);
  const flat = wasm.strict(1098, [row]) as Float64Array;
  const want = markerPathsTs({ kind: "line", points: [{ x: 0, y: 0 }, { x: 10, y: 0 }] } as unknown as Shape, { end: { style: "arrow", size: 1, angle: 15, width: 0 } }, 1);
  if (flat.length !== 9 || flat[0] !== 1 || flat[1] !== 0 || flat[2] !== 3) fail(`the module's flat answer is ${Array.from(flat).join(", ")}, expected one polygon of three points`);
  else if (want.length !== 1 || want[0]!.kind !== "polygon") fail("the TypeScript body's arrow is not a polygon");
  else if (flat[3] !== want[0]!.points[0]!.x || flat[4] !== want[0]!.points[0]!.y) fail("the module's arrow does not start with its tip");
  else if (markerPathsAt(markerBatch([{ shape: { kind: "line", points: [{ x: 0, y: 0 }, { x: 10, y: 0 }] } as unknown as Shape, markers: { end: { style: "arrow", size: 1, angle: 15, width: 0 } } }], 1), 0).length !== 1) fail("markerBatch does not read the module's arrow back");
}

// ---- made-up objects -------------------------------------------------------------------------------------------------

{
  const r = new Rng(20261221);
  let batches = 0;
  for (let round = 0; round < 24; round++) {
    for (const k of SCALES) {
      const items: { shape: Shape; markers: LineMarkers }[] = [];
      for (let i = 0; i < 500; i++) {
        const markers = markersOf(r);
        if (markers.start || markers.end) withMarkers++;
        items.push({ shape: shapeOf(r), markers });
      }
      compareBatch(items, k, `made-up batch ${batches}`);
      batches++;
    }
  }
  console.log(`made-up: ${batches} batches of 500 objects, ${compared.toLocaleString("en")} objects compared, ${withMarkers.toLocaleString("en")} with markers`);
}

// ---- public samples --------------------------------------------------------------------------------------------------

const sampleDir = process.env.VWX_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/vwx");
const stride = Math.max(1, Number(process.env.VWX_STRIDE ?? 5));

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (/\.(vwx|sta)$/i.test(name)) out.push(p);
  }
  return out;
}

let samplesRead = 0;
let sampleMarked = 0;
for (const file of walk(sampleDir).filter((_, i) => i % stride === 0)) {
  let doc;
  try {
    doc = openVwx(new Uint8Array(readFileSync(file)), file.split("/").pop()).doc;
  } catch (e) {
    console.log(`skip ${file.split("/").pop()}: it does not open (${(e as Error).message})`);
    continue;
  }
  samplesRead++;
  const items: { shape: Shape; markers: LineMarkers }[] = [];
  for (const layer of doc.layers()) {
    for (const o of doc.objects(layer.id)) {
      if (o.shape && o.markers) items.push({ shape: o.shape, markers: o.markers });
    }
  }
  sampleMarked += items.length;
  for (const k of [2.5, 1]) {
    for (let i = 0; i < items.length; i += 500) compareBatch(items.slice(i, i + 500), k, `${file.split("/").pop()} markers`);
  }
}
console.log(`samples: ${samplesRead} read, ${sampleMarked} marked objects compared at two scales`);

// ---- timings ---------------------------------------------------------------------------------------------------------

function best(runs: number, f: () => unknown): number {
  let b = Number.POSITIVE_INFINITY;
  for (let i = 0; i < runs; i++) {
    const a = performance.now();
    f();
    b = Math.min(b, performance.now() - a);
  }
  return b;
}

/** 20,000 lines of 300 by 120 units, each with the given markers (as a drawing has them). */
function linesWith(markers: LineMarkers): { shape: Shape; markers: LineMarkers }[] {
  const items: { shape: Shape; markers: LineMarkers }[] = [];
  for (let i = 0; i < 20000; i++) items.push({ shape: { kind: "line", points: [{ x: i, y: 0 }, { x: i + 300, y: 120 }] } as unknown as Shape, markers });
  return items;
}

for (const [label, markers] of [
  ["an arrow at the end", { end: { style: "arrow", size: 3, angle: 15, width: 0 } }],
  ["an arrow and a dot", { start: { style: "arrow", size: 3, angle: 15, width: 0 }, end: { style: "dot", size: 2, angle: 0, width: 2 } }],
] as const) {
  const items = linesWith(markers as LineMarkers);
  markerBatch(items, 2.5);
  const ts = best(5, () => items.map((it) => markerPathsTs(it.shape, it.markers, 2.5)));
  const batch = best(5, () => markerBatch(items, 2.5));
  const batchRead = best(5, () => {
    const b = markerBatch(items, 2.5);
    for (let i = 0; i < items.length; i++) markerPathsAt(b, i);
  });
  const perObject = best(1, () => items.map((it) => markerPaths(it.shape, it.markers, 2.5)));
  const b = markerBatch(items, 2.5);
  const same = differ(items.map((_, i) => markerPathsAt(b, i)), items.map((it) => markerPathsTs(it.shape, it.markers, 2.5)));
  if (same) fail(`timing set (${label}): ${same}`);
  console.log(
    `time 20,000 lines with ${label} (warm, best of 5): TypeScript per object ${ts.toFixed(2)} ms, batch ${batch.toFixed(2)} ms, batch read out per object ${batchRead.toFixed(2)} ms, per-object routed ${perObject.toFixed(1)} ms`,
  );
}

console.log(`${failures === 0 ? "ok  " : "FAIL"} markerBatch agrees with markerPathsTs to the bit: ${failures} difference(s) in ${((performance.now() - t0) / 1000).toFixed(1)} s${shown.length ? `\n  ${shown.join("\n  ")}` : ""}`);
if (failures) process.exit(1);
