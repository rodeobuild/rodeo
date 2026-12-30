// Checks model.ts's helpers in vwx.wasm (slice 11a: rust/src/model_*.rs, probes 780 to 839, see model_probe.rs) against the
// TypeScript, to the bit (differ: numbers by Object.is, keys in order, Maps and typed arrays by value). Run from web/:
//   npx tsx packages/vwx/src/vwxModelWasm.check.ts </dev/null
// Parts: (1) every drawing in the public vwx samples (VWX_SAMPLES, default ~/Desktop/openvwx-scratch/version-samples/vwx,
// recursively): every record of each drawing as the tree ops see it (strided past VWX_MODEL_CASES records), and every
// record's bytes for the data-only readers; (2) made-up records, seeded: cut short, bytes changed past the owner fields,
// synthetic drawings whose records are random (their trees found by buildTree), and made-up arguments; (3) timings:
// shapeOf + placedShape over every drawable record of the largest sample, TypeScript against one module call (warm).
// A trap or any difference fails; a module hand-off is counted.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { readContainer } from "./container.ts";
import * as M from "./model.ts";
import { buildTree, Rec, splitRecords } from "./records.ts";
import { wasm } from "./wasm.ts";

await wasm.use(readFileSync(new URL("../vwx.wasm", import.meta.url)));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");

const sampleDir = process.env.VWX_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/vwx");
const MAX_CASES = Number(process.env.VWX_MODEL_CASES ?? 2500);
const MADE_UP_TREES = Number(process.env.VWX_MODEL_TREES ?? 24);

let failures = 0;
let compared = 0;
let handed = 0;
const shown: string[] = [];
const fail = (what: string, detail: string) => {
  failures++;
  if (shown.length < 40) shown.push(`${what}: ${detail}`);
};

/** The probe's outcome for one case: [true, value] or [false, message], as the TypeScript gives it. */
function wrap(f: () => unknown): [boolean, unknown] {
  try {
    return [true, f()];
  } catch (e) {
    return [false, (e as Error).message];
  }
}

/** Compares one operation's cases with the TypeScript's outcomes. */
function compare(label: string, op: number, input: unknown[], ts: unknown[]): void {
  compared += ts.length;
  let rust: unknown;
  try {
    rust = wasm.strict(op, input);
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      handed++;
      return;
    }
    fail(label, `module: ${(e as Error).message}`);
    return;
  }
  const d = differ(rust, ts);
  if (d) fail(label, d);
}

/** A data-only operation: each case is the function's arguments. */
function dataOnly(op: number, label: string, cases: unknown[][], f: (...args: any[]) => unknown): void {
  compare(label, op, [cases], cases.map((args) => wrap(() => f(...args))));
}

/** A tree operation: records (their bytes), holders, and cases [index, ...args] for the TypeScript's f(record, ...args). */
function treeOp(op: number, label: string, recs: Rec[], cases: [number, ...unknown[]][], f: (r: Rec, ...args: any[]) => unknown): void {
  if (cases.length === 0) return;
  const data = recs.map((r) => r.data);
  const parents = Int32Array.from(recs.map((r) => (r.parent ? r.parent.index : -1)));
  compare(label, op, [data, parents, cases], cases.map(([i, ...args]) => wrap(() => f(recs[i]!, ...args))));
}

/** Every `stride`-th index of n records, at most MAX_CASES of them. */
function indexes(n: number, from = 0): number[] {
  const stride = Math.max(1, Math.ceil(n / MAX_CASES));
  const out: number[] = [];
  for (let i = from; i < n; i += stride) out.push(i);
  return out;
}

/** A seeded generator (mulberry32), so a failure's seed reproduces it. */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SPECIAL = [NaN, Infinity, -Infinity, 0, -0, 1e300, -1e-300, 2.5, -1];
function num(r: () => number, scale = 100): number {
  if (r() < 0.05) return SPECIAL[Math.floor(r() * SPECIAL.length)]!;
  if (r() < 0.3) return Math.floor(r() * 13) - 6;
  return (r() * 2 - 1) * scale;
}
function affine(r: () => number, identity = false) {
  if (identity) return { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
  const turn = r() < 0.5 ? 0 : r() * Math.PI * 2;
  const k = r() < 0.3 ? 1 : 0.1 + r() * 3;
  const c = Math.cos(turn) * k;
  const s = Math.sin(turn) * k;
  return { a: c, b: s, c: -s, d: c, e: num(r), f: num(r) };
}
function box(r: () => number) {
  return { x0: num(r), y0: num(r), x1: num(r), y1: num(r) };
}
function placement(r: () => number, upright: boolean): number[] {
  if (upright) return [1, 0, 0, 0, 1, 0, 0, 0, 1, num(r), num(r), num(r)];
  return Array.from({ length: 12 }, () => (r() < 0.1 ? SPECIAL[Math.floor(r() * SPECIAL.length)]! : num(r, 3)));
}

/** Walks a folder's drawings. */
function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (/\.(vwx|sta)$/i.test(name)) out.push(p);
  }
  return out;
}

/** Shapes the decoder gives for a record (or null), by index. */
function shapesOf(recs: Rec[], idx: number[]) {
  return idx.map((i) => ({ i, s: M.shapeOf(recs[i]!) })).filter((x) => x.s !== null) as { i: number; s: NonNullable<ReturnType<typeof M.shapeOf>> }[];
}

/** Every operation on one drawing's records (and its shapes), at the indexes given. */
function checkDrawing(label: string, recs: Rec[], seed: number): void {
  const n = recs.length;
  const idx = indexes(n);
  const bytes = recs.map((r) => r.data);
  const r = rng(seed);

  // data-only readers, on each record's bytes (every record reads its own kind, name, page and so on)
  const dataCases = idx.map((i) => [bytes[i]]);
  dataOnly(780, `${label} layerShift`, dataCases, M.layerShift);
  dataOnly(781, `${label} layerKindAt`, dataCases, M.layerKindAt);
  dataOnly(782, `${label} layerNameAt`, dataCases, M.layerNameAt);
  dataOnly(783, `${label} layerElevationAt`, dataCases, M.layerElevationAt);
  dataOnly(784, `${label} layerPageAt`, dataCases, M.layerPageAt);
  dataOnly(785, `${label} pageOf`, dataCases, M.pageOf);
  dataOnly(786, `${label} viewOf`, dataCases, M.viewOf);
  dataOnly(789, `${label} layerTexts`, dataCases, M.layerTexts);
  const shifts = [0, 2, 18, 20, 36, 64];
  dataOnly(792, `${label} layerTailFits`, idx.flatMap((i) => shifts.map((s) => [bytes[i], s])), M.layerTailFits);
  dataOnly(793, `${label} layerNameFits`, idx.flatMap((i) => shifts.map((s) => [bytes[i], s])), M.layerNameFits);
  dataOnly(790, `${label} fits`, idx.map((i) => [bytes[i], num(r, 400), num(r, 40)]), M.fits);
  dataOnly(820, `${label} viewportBox`, dataCases, M.viewportBox);
  dataOnly(823, `${label} viewportRotation`, dataCases, M.viewportRotation);
  dataOnly(821, `${label} viewportPlacement`, dataCases, (d: Uint8Array) => M.viewportPlacement({ data: d } as unknown as Rec));
  dataOnly(815, `${label} worksheetOf`, dataCases, (d: Uint8Array) => M.worksheetOf({ data: d } as unknown as Rec));
  dataOnly(798, `${label} instancePlacement3`, dataCases, M.instancePlacement3);
  dataOnly(835, `${label} turnOf`, dataCases, (d: Uint8Array) => M.turnOf({ data: d, type: d[0x19] } as unknown as Rec));
  dataOnly(836, `${label} insertionOf`, idx.map((i) => [bytes[i], affine(r)]), (d: Uint8Array, m: any) => M.insertionOf({ data: d, type: d[0x19] } as unknown as Rec, m));
  dataOnly(794, `${label} placedBounds`, idx.map((i) => [bytes[i], bytes[i]![0x19] ?? 0, affine(r)]), (d: Uint8Array, ty: number, m: any) => M.placedBounds({ data: d, type: ty } as unknown as Rec, m));
  dataOnly(833, `${label} readStr`, idx.map((i) => [bytes[i], Math.floor(r() * 0x80)]), M.readStr);
  dataOnly(834, `${label} fitStr`, idx.map((i) => [bytes[i], Math.floor(r() * 0x80)]), M.fitStr);

  // tree readers, on each record in the drawing
  treeOp(791, `${label} layerElevationOf`, recs, idx.map((i) => [i]), (rec) => M.layerElevationOf(rec));
  treeOp(795, `${label} inSolid`, recs, idx.map((i) => [i]), (rec) => M.inSolid(rec));
  treeOp(796, `${label} guidOf`, recs, idx.map((i) => [i]), (rec) => M.guidOf(rec));
  // (a solid's lines are kept by its body's bytes, so a body asked by itself, which nothing does, would give them)
  treeOp(797, `${label} meshPlan`, recs, idx.filter((i) => recs[i]!.type !== 114).map((i) => [i]), (rec) => M.meshPlan(rec));
  treeOp(802, `${label} meshShowsInPlan`, recs, idx.map((i) => [i]), (rec) => M.meshShowsInPlan(rec));
  treeOp(838, `${label} edgesShowOnLayer`, recs, idx.map((i) => [i]), (rec) => M.edgesShowOnLayer(rec));
  treeOp(803, `${label} drawsPlan`, recs, idx.map((i) => [i]), (rec) => M.drawsPlan(rec));
  treeOp(804, `${label} shapeOf`, recs, idx.map((i) => [i]), (rec) => M.shapeOf(rec));
  treeOp(824, `${label} isDesignLayerViewport`, recs, idx.map((i) => [i]), (rec) => M.isDesignLayerViewport(rec));
  treeOp(825, `${label} dlvpLayerNames`, recs, idx.map((i) => [i]), (rec) => M.dlvpLayerNames(rec));
  treeOp(826, `${label} dlvpList`, recs, idx.map((i) => [i]), (rec) => M.dlvpList(rec));
  treeOp(829, `${label} auxCount`, recs, idx.map((i) => [i]), (rec) => M.auxCount(rec));
  treeOp(830, `${label} objectChildren`, recs, idx.map((i) => [i]), (rec) => M.objectChildren(rec).map((c) => c.index));
  treeOp(831, `${label} objectWalk`, recs, idx.map((i) => [i]), (rec) => [...M.objectWalk(rec)].map((c) => c.index));
  treeOp(832, `${label} subtreeEnd`, recs, idx.map((i) => [i]), (rec) => M.subtreeEnd(rec));
  treeOp(813, `${label} upsideDownText`, recs, idx.map((i) => [i]), (rec) => M.upsideDownText(rec));
  treeOp(802, `${label} meshShowsInPlan (all)`, recs, idx.map((i) => [i]), (rec) => M.meshShowsInPlan(rec));

  // placements of meshes (upright and tilted), and placed shapes
  const meshes = idx.filter((i) => recs[i]!.type === 40);
  const pl = (): number[] => placement(r, r() < 0.5);
  treeOp(800, `${label} placedMeshPlan`, recs, meshes.flatMap((i) => [[i, pl()], [i, placement(r, true)]]), (rec, p) => M.placedMeshPlan(rec, p as any));
  treeOp(801, `${label} meshPlanThrough`, recs, meshes.flatMap((i) => [[i, null], [i, pl()]]), (rec, p) => M.meshPlanThrough(rec, (p ?? undefined) as any));
  const outerInner = idx.slice(0, 200).map(() => [placement(r, r() < 0.5), placement(r, r() < 0.5)]);
  dataOnly(799, `${label} composePlacement3`, outerInner, (o: number[], inn: number[]) => M.composePlacement3(o as any, inn as any));

  treeOp(805, `${label} placedShape`, recs, idx.flatMap((i) => [[i, affine(r), r() < 0.3], [i, affine(r, true), false]]), (rec, m, up) => M.placedShape(rec, m as any, up as any));

  // text in plug-ins, the right way up
  const texts = shapesOf(recs, idx).filter((x) => x.s.kind === "text");
  treeOp(812, `${label} uprightText`, recs, texts.map((x) => [x.i, x.s, affine(r)]), (rec, s, m) => M.uprightText(s as any, rec, m as any));

  // shapes as the decoder gives them: outlines, placed text, mapped shapes, union boxes
  const shapes = shapesOf(recs, idx);
  const shapeCases = shapes.map((x) => [x.s, affine(r), x.s]);
  dataOnly(806, `${label} outlineThrough`, shapeCases.map(([s, m]) => [s, m]), (s: any, m: any) => M.outlineThrough(s, m));
  dataOnly(810, `${label} mapShape`, shapeCases.map(([s, m]) => [s, m]), (s: any, m: any) => M.mapShape(s, m));
  dataOnly(810, `${label} mapShape (identity)`, shapes.map((x) => [x.s, affine(r, true)]), (s: any, m: any) => M.mapShape(s, m));
  dataOnly(811, `${label} placedText`, shapes.map((x) => [x.s, affine(r)]), (s: any, m: any) => M.placedText(s, m));
  dataOnly(814, `${label} unionShapeBox`, shapes.map((x) => [null, x.s]), (b: any, s: any) => M.unionShapeBox(b, s));
  dataOnly(814, `${label} unionShapeBox (box)`, shapes.map((x) => [box(r), x.s]), (b: any, s: any) => M.unionShapeBox(b, s));
  dataOnly(817, `${label} rectShape`, idx.slice(0, 300).map(() => [num(r), num(r), num(r), num(r), affine(r)]), (...a: any[]) => (M.rectShape as any)(...a));
  dataOnly(816, `${label} mapBox`, idx.slice(0, 300).map(() => [affine(r), box(r)]), (m: any, b: any) => M.mapBox(m, b));
  dataOnly(827, `${label} unionBox`, idx.slice(0, 300).map(() => [box(r), box(r)]), (a: any, b: any) => M.unionBox(a, b));
  dataOnly(828, `${label} bothShow`, idx.slice(0, 300).map(() => [["visible", "hidden", "grayed"][Math.floor(r() * 3)], ["visible", "hidden", "grayed"][Math.floor(r() * 3)]]), (a: any, b: any) => M.bothShow(a, b));
  dataOnly(837, `${label} kindOf`, shapes.map((x) => [x.s.kind === "text" ? 10 : Math.floor(r() * 90), x.s.kind]), (t: number, k: string) => M.kindOf(t, { kind: k } as any));
  dataOnly(837, `${label} kindOf (none)`, idx.slice(0, 300).map((i) => [recs[i]!.type, null]), (t: number) => M.kindOf(t, null));
}

// ---- part 1: every drawing in the samples ----------------------------------------------------------------------------

let samplesRead = 0;
let samplesSkipped = 0;
let largest: { path: string; recs: Rec[]; bytes: number } | null = null;
const started = Date.now();
for (const path of walk(sampleDir)) {
  let recs: Rec[];
  try {
    const c = readContainer(readFileSync(path));
    recs = splitRecords(c.raw);
    buildTree(recs);
  } catch {
    samplesSkipped++;
    continue;
  }
  samplesRead++;
  const label = path.slice(sampleDir.length + 1);
  checkDrawing(label, recs, samplesRead);
  if (!largest || recs.length > largest.recs.length) largest = { path, recs, bytes: recs.reduce((s, x) => s + x.size, 0) };
}
console.log(`samples: ${samplesRead} read, ${samplesSkipped} skipped; ${((Date.now() - started) / 1000).toFixed(1)} s`);

// ---- part 2: made-up records ---------------------------------------------------------------------------------------

/** A synthetic record: a valid header (owner, type, next mark) and random bytes past it. */
function syntheticRecord(r: () => number, owner: number, type: number, len: number, hasNext: boolean): Uint8Array {
  const d = new Uint8Array(len);
  for (let i = 0; i < len; i++) d[i] = Math.floor(r() * 256);
  if (r() < 0.6) {
    d[0x19] = type;
  }
  const dv = new DataView(d.buffer);
  dv.setUint32(0x26, owner, true);
  dv.setUint32(0x2a, 0, true);
  dv.setUint32(0x08, hasNext ? 0x05792ca4 : 0, true);
  return d;
}

/** Records with random types, owners and lengths, hung by buildTree (a drawing whose trees are made up). */
function syntheticDrawing(r: () => number, n: number): Rec[] {
  const TYPES = [0, 2, 3, 5, 10, 11, 14, 15, 16, 21, 25, 29, 31, 40, 41, 76, 86, 24];
  const bytes: Uint8Array[] = [];
  for (let i = 0; i < n; i++) {
    const owner = Math.floor(r() * 5);
    const type = r() < 0.5 ? TYPES[Math.floor(r() * TYPES.length)]! : Math.floor(r() * 90);
    const len = r() < 0.2 ? 0x2e + Math.floor(r() * 0x40) : 0x2e + Math.floor(r() * 0x500);
    bytes.push(syntheticRecord(r, owner, type, len, r() < 0.7));
  }
  const recs = bytes.map((b, i) => new Rec(b, i));
  buildTree(recs);
  return recs;
}

for (let k = 0; k < MADE_UP_TREES; k++) {
  const r = rng(1000 + k);
  const recs = syntheticDrawing(r, 60 + Math.floor(r() * 400));
  checkDrawing(`made-up ${k}`, recs, 2000 + k);
}

// cut and changed copies of a real drawing's records: their bytes change past the owner fields (the tree is then found again)
if (largest) {
  const base = largest.recs;
  const r = rng(77);
  for (let k = 0; k < 6; k++) {
    const sample = base.filter((_, i) => i % 7 === k % 7).slice(0, 1500);
    const cut = sample.map((rec) => new Rec(rec.data.slice(0, 0x2e + Math.floor(r() * Math.max(1, rec.size - 0x2e))), 0));
    const changed = sample.map((rec) => {
      const d = rec.data.slice();
      for (let j = 0; j < 6; j++) d[0x2e + Math.floor(r() * Math.max(1, d.length - 0x2e))] = Math.floor(r() * 256);
      if (r() < 0.2) d[0x19] = Math.floor(r() * 90);
      return new Rec(d, 0);
    });
    // the data-only readers take the cut and changed records as they are
    const cutBytes = cut.map((x) => x.data);
    const changedBytes = changed.map((x) => x.data);
    for (const [label, bs] of [["cut", cutBytes], ["changed", changedBytes]] as const) {
      dataOnly(780, `cut ${k} ${label} layerShift`, bs.map((d) => [d]), M.layerShift);
      dataOnly(782, `cut ${k} ${label} layerNameAt`, bs.map((d) => [d]), M.layerNameAt);
      dataOnly(785, `cut ${k} ${label} pageOf`, bs.map((d) => [d]), M.pageOf);
      dataOnly(789, `cut ${k} ${label} layerTexts`, bs.map((d) => [d]), M.layerTexts);
      dataOnly(786, `cut ${k} ${label} viewOf`, bs.map((d) => [d]), M.viewOf);
      dataOnly(820, `cut ${k} ${label} viewportBox`, bs.map((d) => [d]), M.viewportBox);
      dataOnly(823, `cut ${k} ${label} viewportRotation`, bs.map((d) => [d]), M.viewportRotation);
      dataOnly(833, `cut ${k} ${label} readStr`, bs.map((d) => [d, Math.floor(r() * 0x300)]), M.readStr);
      dataOnly(834, `cut ${k} ${label} fitStr`, bs.map((d) => [d, Math.floor(r() * 0x300)]), M.fitStr);
      dataOnly(835, `cut ${k} ${label} turnOf`, bs.map((d) => [d]), (d: Uint8Array) => M.turnOf({ data: d, type: d[0x19] } as unknown as Rec));
      dataOnly(821, `cut ${k} ${label} viewportPlacement`, bs.map((d) => [d]), (d: Uint8Array) => M.viewportPlacement({ data: d } as unknown as Rec));
      dataOnly(815, `cut ${k} ${label} worksheetOf`, bs.map((d) => [d]), (d: Uint8Array) => M.worksheetOf({ data: d } as unknown as Rec));
    }
    // tree readers on the changed records (their holders found again by buildTree)
    const treeRecs = changed.map((x, i) => new Rec(x.data, i));
    buildTree(treeRecs);
    checkDrawing(`changed ${k}`, treeRecs, 3000 + k);
  }
}

// layer build-ups: chained, thick, totals that match, names that are not printable
{
  const r = rng(5);
  const layers = (): unknown[] => {
    const count = 1 + Math.floor(r() * 4);
    let at = 0;
    return Array.from({ length: count }, () => {
      const t = r() < 0.1 ? 0 : 0.05 + r() * 0.3;
      const l = { name: r() < 0.2 ? "café" : r() < 0.2 ? "" : `L${Math.floor(r() * 9)}`, thickness: t, start: at, end: at + t };
      at += r() < 0.1 ? 0.01 : t;
      return l;
    });
  };
  const cases = Array.from({ length: 400 }, () => {
    const ls = layers();
    const total = (ls as { thickness: number }[]).reduce((n, l) => n + l.thickness, 0);
    return [ls, r() < 0.7 ? total : total + r() * 0.1];
  });
  dataOnly(788, "usableLayers", cases, (ls: any, th: number) => M.usableLayers(ls, th));
  dataOnly(788, "usableLayers (null)", [[null, 1], [[], 0]], (ls: any, th: number) => M.usableLayers(ls, th));
  dataOnly(787, "visibility", [-1, 0, 1, 2, 3, NaN, -0, 2.5].map((c) => [c]), (c: number) => M.visibility(c));
}

// with containers, strictest, hold
{
  const vis = ["visible", "hidden", "grayed", undefined];
  const table = [undefined, "hidden", "grayed", "visible", "visible", undefined];
  const r = rng(9);
  const cases = Array.from({ length: 300 }, () => {
    const own = vis[Math.floor(r() * 4)]!;
    const obj = {
      className: r() < 0.3 ? "None" : "Walls",
      ...(r() < 0.8 ? { inClasses: Array.from({ length: Math.floor(r() * 4) }, () => Math.floor(r() * 8) - 1) } : {}),
    };
    return [own, obj, table];
  });
  dataOnly(808, "withContainers", cases, (own: any, obj: any, tab: any[]) => M.withContainers(own, obj, (i: number) => tab[i]));
  dataOnly(809, "strictest", [["visible"], ["grayed", "visible"], ["hidden", "grayed"], [undefined, "visible"], []].map((x) => [x]), (x: any) => M.strictest(x));
  const held = [
    { fill: 1, pen: 1 },
    { fill: 0.5, pen: 1, shadow: { dx: 1, dy: 2 } },
    { fill: 1, pen: 0.25 },
    { fill: 0, pen: 0, shadow: undefined },
  ];
  const infos = [
    { id: "a", attrs: { fillOpacity: 100, penOpacity: 100, lineWeight: 1 } },
    { id: "b", attrs: { fillOpacity: 50, penOpacity: 80 }, shadow: { dx: 0 } },
    { id: "c" },
    { id: "d", attrs: null },
  ];
  dataOnly(807, "hold", infos.flatMap((inf) => held.map((h) => [JSON.parse(JSON.stringify(inf)), h])), (info: any, h: any) => {
    // hold writes into the object it is given: the TypeScript's copy
    const copy = { ...info };
    if (info.attrs) copy.attrs = { ...info.attrs };
    M.hold(copy, h);
    return copy;
  });
}

// ---- part 3: timings ------------------------------------------------------------------------------------------------

if (largest && wasm.inUse()) {
  const recs = largest.recs;
  const drawable = recs.map((_, i) => i).filter((i) => M.shapeOf(recs[i]!) !== null);
  const bytes = recs.map((r) => r.data);
  const parents = Int32Array.from(recs.map((r) => (r.parent ? r.parent.index : -1)));
  // a placement that is not the identity (a turned, scaled, moved copy), so each shape is really placed
  const m = { a: 1.5, b: 0.2, c: -0.2, d: 1.5, e: 10, f: 5 };
  const cases = drawable.map((i) => [i, m, false]);
  const tsRun = () => drawable.map((i) => M.placedShape(recs[i]!, m, false));
  // the module, warm, with the drawing's records copied in (no held drawing in this part)
  const modRun = () => wasm.strict(805, [bytes, parents, cases]);
  tsRun();
  modRun();
  let t0 = performance.now();
  const want = tsRun();
  const tsMs = performance.now() - t0;
  t0 = performance.now();
  const got = modRun();
  const modMs = performance.now() - t0;
  const same = differ((got as [boolean, unknown][]).map((x) => x[1]), want) === "";
  console.log(`timing (${largest.path.slice(sampleDir.length + 1)}, ${recs.length} records, ${drawable.length} drawable): TypeScript ${tsMs.toFixed(1)} ms, module (copy in) ${modMs.toFixed(1)} ms, agree ${same}`);
}

// ---- report -------------------------------------------------------------------------------------------------------------

console.log(`compared ${compared} outcomes; module hand-offs ${handed}`);
if (failures) {
  console.log(`FAIL: ${failures} differences`);
  for (const s of shown) console.log("  " + s);
  process.exit(1);
}
console.log("ok: model helpers agree with the TypeScript");
