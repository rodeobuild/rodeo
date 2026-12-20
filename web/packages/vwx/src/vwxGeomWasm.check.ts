// Checks vwx.wasm's slice-4 geometry helpers (ops 100 to 159 in ../rust/src/geom.rs) against the TypeScript, to the bit.
// Run from web/:
//   npx tsx packages/vwx/src/vwxGeomWasm.check.ts </dev/null
// Each section runs the module and the TypeScript on seeded made-up inputs (VWX_ROUNDS scales them, default 1), then on
// the real records of the public samples (VWX_SAMPLES, default ~/Desktop/openvwx-scratch/version-samples/vwx, recursively;
// VWX_STRIDE=n takes every n-th file, default 5). A trap or a difference fails; an error must have the same message on
// both sides. A hand-off to the TypeScript (wasm.strict's HandedToTypeScript) is counted, not failed. Ends with timings.
// `npx tsx scripts/rust.ts check` makes sure vwx.wasm was built from the Rust as it is.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { capOf, mapUvs, perimeterDistances, type MapSpec } from "./texcoords.ts";
import { simplifyMeshTs, type MeshData } from "./decimate.ts";
import { closePlanOpening, cutPlanOpening, type PlanChange, type PlanPart } from "./wallCutPlan.ts";
import { cutOpening, fillOpening, lastRefusal, solidEdges, solidVolume, type WallFrame, type WallOpening } from "./wallCut3d.ts";
import {
  addSymbolBreak,
  fallbackBreakSizes,
  moveWallBreak,
  readWallBreaks,
  removeWallBreak,
  solveBreakSizes,
  symbolBlockFromHead,
  symbolBreakFlags,
  wallComponentCount,
  YEAR_BREAK_SIZES,
  type WallBreakList,
  type WallBreakSizes,
} from "./wallBreaks.ts";
import { readContainer } from "./container.ts";
import { buildTree, splitRecords, type Rec } from "./records.ts";
import { fileYear } from "./yearExport.ts";
import { wasm } from "./wasm.ts";

const t0 = performance.now();
await wasm.use(readFileSync(new URL("../vwx.wasm", import.meta.url)));
const ROUNDS = Math.max(1, Number(process.env.VWX_ROUNDS ?? 1));
let failures = 0;
let compared = 0;
let handed = 0;
const shown: string[] = [];
const timing = new Map<string, { module: number; ts: number; calls: number; values: number }>();

function fail(what: string): void {
  failures++;
  if (shown.length < 14) shown.push(what);
}

type Outcome = { v: unknown } | { err: string };

/** The TypeScript's result, or the message of the error it throws. */
function attempt(f: () => unknown): Outcome {
  try {
    return { v: f() };
  } catch (e) {
    return { err: (e as Error).message };
  }
}

/**
 * The module's result for operation `op` against the TypeScript's `ts`, to the bit: the same value, or the same error
 * message from both. A hand-off to the TypeScript is counted and not compared.
 */
function same(op: number, input: unknown[], ts: () => unknown, label: string, group = `op ${op}`): void {
  compared++;
  if (compared % 2000 === 0) console.log(`${compared} comparisons, ${((performance.now() - t0) / 1000).toFixed(1)} s, at ${label}`);
  const a = performance.now();
  let got: Outcome;
  try {
    got = { v: wasm.strict(op, input) };
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      handed++;
      return;
    }
    got = { err: (e as Error).message ?? String(e) };
  }
  const b = performance.now();
  const want = attempt(ts);
  const c = performance.now();
  const t = timing.get(group) ?? { module: 0, ts: 0, calls: 0, values: 0 };
  t.module += b - a;
  t.ts += c - b;
  t.calls++;
  if ("v" in got && got.v !== null && got.v !== undefined) t.values++;
  timing.set(group, t);
  if ("err" in want || "err" in got) {
    if (!("err" in want && "err" in got && want.err === got.err)) {
      fail(`${label}: module ${"err" in got ? `threw "${got.err}"` : "returned a value"}, TypeScript ${"err" in want ? `threw "${want.err}"` : "returned a value"}`);
    }
    return;
  }
  const d = differ(got.v, want.v);
  if (d) fail(`${label}: ${d}`);
}

/** Seeded made-up inputs: mulberry32, so a failure's seed reproduces it. */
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
  range(a: number, b: number): number {
    return a + (b - a) * this.next();
  }
  int(a: number, b: number): number {
    return Math.floor(this.range(a, b + 1));
  }
  pick<T>(xs: readonly T[]): T {
    return xs[this.int(0, xs.length - 1)]!;
  }
  chance(p: number): boolean {
    return this.next() < p;
  }
}

function sectionTime(name: string): void {
  console.log(`${name}: ${compared.toLocaleString("en")} comparisons so far, ${((performance.now() - t0) / 1000).toFixed(1)} s`);
}

// ---- wall breaks (wallBreaks.ts, ops 100 to 108) ------------------------------------------------------------------

/** The sizes of a 2024-like layout, and variants: the table's years, a missing field, NaN, a symbol per 0. */
const SIZE_SETS: WallBreakSizes[] = [
  { cap: 607, half: 599, peak: 599, symbolBase: 611, symbolPer: 88, comp69Base: 82, comp69Stride: 294 },
  { cap: 603, half: 599, peak: 599, symbolBase: 694, symbolPer: 0, comp69Base: 82, comp69Stride: 294, oneComponentSymbols: true },
  { ...YEAR_BREAK_SIZES[2023]! },
  { ...YEAR_BREAK_SIZES[2027]! },
  { cap: 611, half: NaN, peak: NaN, symbolBase: 615, symbolPer: 72, comp69Base: 80, comp69Stride: 290 },
  { cap: 500, half: 400, peak: 450, symbolBase: 520, symbolPer: 30, comp69Base: 0, comp69Stride: 50 },
];

/** One block of kind `kind`, sized by `s` (its u32 at +20 is `len32`, the bytes after its struct are zeros). */
function blockBytes(s: WallBreakSizes, kind: 1 | 2 | 3 | 4, off: number, opts: { n?: number; flags?: number; height?: number; ref?: number; len32?: number } = {}): Uint8Array {
  const n = opts.n ?? 1;
  const base = kind === 4 ? s.cap : kind === 2 ? s.half : kind === 3 ? s.peak : s.symbolBase + s.symbolPer * n;
  const size = base + 4 + (opts.len32 ?? 0);
  const b = new Uint8Array(Math.max(0, size));
  if (b.length < 26) return b;
  const dv = new DataView(b.buffer);
  dv.setFloat64(0, off, true);
  dv.setUint16(8, opts.flags ?? 0, true);
  b[10] = kind;
  dv.setUint32(20, opts.len32 ?? 0, true);
  if (kind === 1) {
    dv.setFloat64(b.length - 20, opts.height ?? 0, true);
    dv.setUint32(b.length - 12, opts.ref ?? 0, true);
  }
  return b;
}

function joinBytes(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** A record: `head` bytes, the count (u16) at `countAt`, then the blocks. */
function recordWith(r: Rng, blocks: Uint8Array[], countAt = r.int(0x112, 0x1a0)): Uint8Array {
  const head = new Uint8Array(countAt);
  for (let i = 0; i < head.length; i++) head[i] = r.chance(0.5) ? 0 : r.int(0, 255);
  const body = joinBytes(blocks);
  const out = new Uint8Array(countAt + 2 + body.length + (r.chance(0.2) ? r.int(1, 9) : 0));
  out.set(head, 0);
  new DataView(out.buffer).setUint16(countAt, blocks.length, true);
  out.set(body, countAt + 2);
  return out;
}

/** A well-formed list of `s`: cap, a few middle blocks sorted by offset, cap. */
function wellFormedBlocks(r: Rng, s: WallBreakSizes, n: number): Uint8Array[] {
  const mids: Uint8Array[] = [];
  const count = r.int(0, 4);
  const offs: number[] = [];
  for (let i = 0; i < count; i++) offs.push(r.range(1, 900));
  offs.sort((a, b) => a - b);
  for (const off of offs) {
    const kind = r.pick([1, 1, 2, 3] as const);
    if (kind === 2 && Number.isNaN(s.half)) continue;
    if (kind === 3 && Number.isNaN(s.peak)) continue;
    if (kind === 1 && Number.isNaN(s.symbolBase)) continue;
    mids.push(blockBytes(s, kind, off, { n, flags: r.int(0, 0xffff), height: r.range(-5, 3000), ref: r.int(0, 1000), len32: r.chance(0.2) ? r.int(0, 40) : 0 }));
  }
  return [blockBytes(s, 4, -1), ...mids, blockBytes(s, 4, 1e91)];
}

/** Breaks the bytes of a record on purpose: cut short, a byte changed, a count changed, an offset moved. */
function mangle(r: Rng, data: Uint8Array): Uint8Array {
  const out = data.slice();
  const k = r.int(0, 5);
  if (k === 0 && out.length > 1) return out.subarray(0, r.int(0, out.length - 1));
  if (k === 1) out[r.int(0, out.length - 1)] = r.int(0, 255);
  if (k === 2) out[r.int(0x112, Math.min(out.length - 1, 0x112 + 40))] = r.int(0, 255);
  if (k === 3 && out.length > 0) out[r.int(0, out.length - 1)] ^= 0x80;
  if (k === 4) return new Uint8Array([...out, r.int(0, 255)]);
  return out;
}

/** Wall records with their type-69 lengths, made up for the sizes `s` (one or more component counts). */
function madeWalls(r: Rng, s: WallBreakSizes): { data: Uint8Array; components69: number | null }[] {
  const out: { data: Uint8Array; components69: number | null }[] = [];
  const count = r.int(1, 4);
  for (let i = 0; i < count; i++) {
    const comps = r.int(0, 4);
    const comp69 = r.chance(0.1) ? null : s.comp69Base + s.comp69Stride * comps;
    let data = recordWith(r, wellFormedBlocks(r, s, comps));
    if (r.chance(0.3)) data = mangle(r, data);
    out.push({ data, components69: comp69 });
  }
  return out;
}

/** Walls that let the solver settle sizes: two-cap walls, one-middle walls of a symbol with two counts, a half, a peak. */
function solvableWalls(r: Rng, s: WallBreakSizes): { data: Uint8Array; components69: number | null }[] {
  const out: { data: Uint8Array; components69: number | null }[] = [];
  const caps = (): Uint8Array[] => [blockBytes(s, 4, -1), blockBytes(s, 4, 1e91)];
  out.push({ data: recordWith(r, caps()), components69: null }, { data: recordWith(r, caps()), components69: null });
  for (const n of [r.int(0, 1), r.int(2, 4)]) {
    if (Number.isNaN(s.symbolBase)) break;
    const sym = blockBytes(s, 1, r.range(1, 900), { n, ref: r.int(0, 999), height: r.range(0, 3000), len32: r.chance(0.3) ? r.int(0, 4) : 0 });
    out.push({ data: recordWith(r, [blockBytes(s, 4, -1), sym, blockBytes(s, 4, 1e91)]), components69: s.comp69Base + s.comp69Stride * n });
  }
  if (!Number.isNaN(s.half) && r.chance(0.5)) out.push({ data: recordWith(r, [blockBytes(s, 4, -1), blockBytes(s, 2, 300), blockBytes(s, 4, 1e91)]), components69: s.comp69Base + s.comp69Stride * 2 });
  if (!Number.isNaN(s.peak) && r.chance(0.5)) out.push({ data: recordWith(r, [blockBytes(s, 4, -1), blockBytes(s, 3, 500), blockBytes(s, 4, 1e91)]), components69: s.comp69Base + s.comp69Stride * 4 });
  return out;
}

/** The module's and the TypeScript's read of `data` under `sizes`, for each component count near the wall's. */
function sameRead(data: Uint8Array, comps: number, sizes: WallBreakSizes, label: string): void {
  same(100, [data, comps, sizes], () => readWallBreaks(data, comps, sizes), label, "readWallBreaks");
}

function wallBreakSection(): void {
  const r = new Rng(0x5eed0100);
  // readWallBreaks: well-formed, cut and changed records, every size set, a few component counts
  for (let round = 0; round < 60 * ROUNDS; round++) {
    const s = r.pick(SIZE_SETS);
    const comps = r.int(0, 4);
    const blocks = wellFormedBlocks(r, s, comps);
    const data = recordWith(r, blocks);
    sameRead(data, comps, s, `wall ${round} of ${comps} components`);
    sameRead(mangle(r, data), comps, s, `wall ${round} mangled`);
    sameRead(data, comps + r.int(1, 2), s, `wall ${round} wrong components`);
    sameRead(data, comps, { ...s, oneComponentSymbols: r.chance(0.5) }, `wall ${round} one-component guard`);
  }
  // hand-made records: a list that doesn't end on the cap, counts of 0, 1 and 400+, random bytes after a valid start
  for (let round = 0; round < 150 * ROUNDS; round++) {
    const s = r.pick(SIZE_SETS);
    const count = r.pick([0, 1, 2, 3, 400, 401, r.int(0, 900)]);
    const junk = new Uint8Array(r.int(0, 3000));
    for (let i = 0; i < junk.length; i++) junk[i] = r.chance(0.2) ? r.pick([1, 2, 3, 4, 0]) : r.int(0, 255);
    const d = new Uint8Array(0x112 + junk.length + 40);
    const dv = new DataView(d.buffer);
    dv.setUint16(0x112, count, true);
    dv.setFloat64(0x114, -1, true);
    d[0x114 + 10] = 4;
    d.set(junk, 0x112 + 2 + r.int(0, 8));
    sameRead(d, r.int(0, 3), s, `junk record ${round}`);
  }
  // the solver: stride from the lengths seen, cap from two-cap walls, symbols from counts, half and peak searched
  for (let round = 0; round < 40 * ROUNDS; round++) {
    const s = r.pick(SIZE_SETS);
    const walls: { data: Uint8Array; components69: number | null }[] = [];
    if (r.chance(0.7)) walls.push(...solvableWalls(r, s));
    walls.push(...madeWalls(r, s));
    walls.push({ data: recordWith(r, wellFormedBlocks(r, s, 0)), components69: null });
    if (r.chance(0.3)) walls.push({ data: new Uint8Array(r.int(0, 2000)), components69: r.chance(0.5) ? null : r.int(0, 3000) });
    if (r.chance(0.2)) walls.reverse();
    same(102, [walls], () => solveBreakSizes(walls), `solve ${round}`, "solveBreakSizes");
    const year = r.pick([2023, 2027, 2022, null, NaN, 2023.5] as const);
    same(103, [year, walls], () => fallbackBreakSizes(year, walls), `fallback ${round}`, "fallbackBreakSizes");
    const ts23 = YEAR_BREAK_SIZES[2023]!;
    const tabled = [
      { data: recordWith(r, [blockBytes(ts23, 4, -1), blockBytes(ts23, 4, 1e91)]), components69: null },
      { data: recordWith(r, [blockBytes(ts23, 4, -1), blockBytes(ts23, 1, r.range(1, 900), { n: 1, ref: r.int(0, 99) }), blockBytes(ts23, 4, 1e91)]), components69: ts23.comp69Base + ts23.comp69Stride },
    ];
    if (r.chance(0.3)) tabled.push({ data: recordWith(r, [blockBytes(ts23, 4, -1), blockBytes(ts23, 4, 1e91)]), components69: ts23.comp69Base + ts23.comp69Stride });
    same(103, [2023, tabled], () => fallbackBreakSizes(2023, tabled), `fallback table ${round}`, "fallbackBreakSizes");
    same(102, [tabled], () => solveBreakSizes(tabled), `solve table ${round}`, "solveBreakSizes");
    const len69 = r.chance(0.2) ? null : r.int(0, 1200);
    same(101, [len69, s], () => wallComponentCount(len69, s), `count ${round}`, "wallComponentCount");
  }
  for (let round = 0; round < 200 * ROUNDS; round++) {
    const len69 = r.chance(0.1) ? null : r.pick([0, 1, 82, 376, 670, 82 + 294 * 2, 82 + 294 * 2 + 1, 10, NaN, Infinity]);
    const s = r.pick(SIZE_SETS);
    same(101, [len69, s], () => wallComponentCount(len69, s), `count ${round} length ${len69}`, "wallComponentCount");
  }
  // the editing functions on lists the TypeScript read, and on refusals
  for (let round = 0; round < 120 * ROUNDS; round++) {
    const s = r.pick(SIZE_SETS.filter((x) => !Number.isNaN(x.symbolBase)));
    const comps = r.int(0, 3);
    const data = recordWith(r, wellFormedBlocks(r, s, comps));
    const list = readWallBreaks(data, comps, s);
    if (!list) continue;
    const n = list.breaks.length;
    const index = r.chance(0.1) ? r.pick([-1, 0.5, n, NaN]) : r.int(0, n - 1);
    const off = r.pick([r.range(0, 1200), -3, 1e91, NaN, Infinity, 0]);
    same(104, [data, list, index, off], () => moveWallBreak(data, list, index, off), `move ${round}`, "moveWallBreak");
    same(105, [data, list, index], () => removeWallBreak(data, list, index), `remove ${round}`, "removeWallBreak");
    const symbols = list.breaks.filter((b) => b.kind === 1);
    if (symbols.length) {
      const sym = symbols[0]!;
      const block = data.slice(sym.at, sym.at + sym.size);
      const flags = r.int(0, 0xffff);
      const addOff = r.pick([r.range(-10, 1200), 0, NaN, 1200]);
      const height = r.range(0, 4000);
      const ref = r.int(0, 100000);
      same(106, [data, list, block, addOff, flags, height, ref], () => addSymbolBreak(data, list, block, addOff, flags, height, ref), `add ${round}`, "addSymbolBreak");
    }
    const other = data.slice(0, 40);
    same(106, [data, list, other, 10, 2, 2, 2], () => addSymbolBreak(data, list, other, 10, 2, 2, 2), `add not a symbol ${round}`, "addSymbolBreak");
    const edge = r.pick([0, n, n - 1, -0]);
    same(105, [data, list, edge], () => removeWallBreak(data, list, edge), `remove edge ${round}`, "removeWallBreak");
  }
  for (let round = 0; round < 60 * ROUNDS; round++) {
    const isPlugin = r.chance(0.5);
    const mirrored = r.chance(0.5);
    const left = r.chance(0.5);
    const keep = r.pick([0, 0x200, 0xffff, -1, NaN, 2 ** 32 + 5, 0x7fffffff, 0x80000000]);
    same(107, [isPlugin, mirrored, left, keep], () => symbolBreakFlags(isPlugin, mirrored, left, keep), `flags ${round}`, "symbolBreakFlags");
  }
  // the no-op: symbolBlockFromHead gives null on any input
  same(108, [new Uint8Array(40), 2, SIZE_SETS[0]], () => symbolBlockFromHead(new Uint8Array(40), 2, SIZE_SETS[0]!), "symbolBlockFromHead", "symbolBlockFromHead");
  sectionTime("wall breaks, made-up");
}

// ---- texture coordinates (texcoords.ts, ops 110 to 112) ----------------------------------------------------------

const MAP_TYPES = ["plane", "autoPlane", "sphere", "cylinder", "perimeter", "surfaceUV", "bogus"] as const;

/** A random triangle set: grid corners (shared edges, degenerate ones), prisms, rings, boxes, NaN corners, empty. */
function randomTris(r: Rng): Float64Array {
  const kind = r.int(0, 7);
  const out: number[] = [];
  const scale = r.pick([1, 10, 250, 1e-3]);
  const grid = (): number => r.int(-3, 3) * scale;
  if (kind === 0) {
    const n = r.int(0, 40);
    for (let i = 0; i < n * 9; i++) out.push(grid());
  } else if (kind === 1 || kind === 2) {
    // a prism over a random outline (kind 2: the outline closed and open)
    const k = r.int(2, 9);
    const pts: [number, number][] = [];
    for (let i = 0; i < k; i++) pts.push([r.range(-200, 200), r.range(-200, 200)]);
    if (kind === 1 && k > 2) pts.push(pts[0]!);
    const h = r.range(-100, 300);
    for (let i = 0; i + 1 < pts.length; i++) {
      const [ax, ay] = pts[i]!;
      const [bx, by] = pts[i + 1]!;
      out.push(ax, ay, 0, bx, by, 0, bx, by, h, ax, ay, 0, bx, by, h, ax, ay, h);
    }
    if (r.chance(0.5)) for (let i = 1; i + 1 < k; i++) out.push(pts[0]![0], pts[0]![1], h, pts[i]![0], pts[i]![1], h, pts[i + 1]![0], pts[i + 1]![1], h);
  } else if (kind === 3) {
    const segs = r.int(3, 40);
    const rad = r.range(10, 400);
    const hh = r.range(10, 800);
    for (let i = 0; i < segs; i++) {
      const a0 = (i / segs) * 2 * Math.PI;
      const a1 = ((i + 1) / segs) * 2 * Math.PI;
      const p = (a: number, z: number): number[] => [Math.cos(a) * rad, Math.sin(a) * rad, z];
      out.push(...p(a0, 0), ...p(a1, 0), ...p(a1, hh), ...p(a0, 0), ...p(a1, hh), ...p(a0, hh));
      if (r.chance(0.3)) out.push(...p(a0, hh), ...p(a1, hh), 0, 0, 0, hh);
    }
  } else if (kind === 4) {
    const w = r.range(1, 500), d = r.range(1, 500), hgt = r.range(1, 500);
    const corners = [[0, 0, 0], [w, 0, 0], [w, d, 0], [0, d, 0], [0, 0, hgt], [w, 0, hgt], [w, d, hgt], [0, d, hgt]];
    const quads = [[0, 1, 2, 3], [4, 7, 6, 5], [0, 4, 5, 1], [1, 5, 6, 2], [2, 6, 7, 3], [3, 7, 4, 0]];
    for (const q of quads) {
      const [a, b, c, dd] = q as [number, number, number, number];
      for (const i of [a, b, c, a, c, dd]) out.push(...corners[i]!);
    }
  } else if (kind === 5) {
    // a sloped face in a box, and a sphere-like pole fan
    for (let i = 0; i < r.int(1, 8); i++) out.push(r.range(-100, 100), r.range(-100, 100), r.range(-100, 100), r.range(-100, 100), r.range(-100, 100), r.range(-100, 100), r.range(-100, 100), r.range(-100, 100), r.range(-100, 100));
    out.push(0, 0, 500, 100, 0, 500, 0, 100, 500);
  } else if (kind === 6) {
    // corners that are not numbers
    const n = r.int(1, 10);
    for (let i = 0; i < n * 9; i++) out.push(r.chance(0.2) ? r.pick([NaN, Infinity, -Infinity]) : grid());
  } else {
    // degenerate: all the same point, or nothing at all
    const n = r.int(0, 3);
    for (let i = 0; i < n * 9; i++) out.push(r.pick([0, -0, 5]));
  }
  if (r.chance(0.1)) out.push(...[1, 2, 3, 4].slice(0, r.int(1, 4))); // a length that is not whole triangles
  return Float64Array.from(out);
}

function randomSpec(r: Rng): Record<string, unknown> {
  const vec = (n: number): number[] => Array.from({ length: n }, () => r.pick([r.range(-1, 1), 0, 1, -1, NaN, Infinity]));
  const spec: Record<string, unknown> = {
    mapType: r.pick(MAP_TYPES),
    offsetU: r.pick([0, 250, -100.5, NaN]),
    offsetV: r.pick([0, 100, Infinity]),
    scale: r.pick([1, 2, 0.5, 0, -1, NaN]),
    rotation: r.pick([0, Math.PI / 2, 0.3, 7, NaN]),
    radius: r.pick([0, -1, 300, NaN, 1e-9]),
    flip: r.chance(0.3),
    longestEdge: r.chance(0.4),
    worldZ: false,
    axes: r.chance(0.6) ? [1, 0, 0, 0, 1, 0, 0, 0, 1] : r.pick([[], vec(5), vec(9), [0, 0, 1, 1, 0, 0, 0, 1, 0]]),
    origin: r.chance(0.6) ? [] : r.pick([[10, 20, 0], vec(3), [NaN, 0, 0], [0, 0]]),
    imageSize: r.pick([1000, 300, 0, NaN]),
    aspect: r.pick([0.5, 1, 0, NaN, 2]),
    outline: r.chance(0.3),
  };
  if (r.chance(0.6)) Object.assign(spec, { imageSize: 300, scale: r.pick([1, 2, 0.5]), aspect: r.pick([0.5, 1, 2]) });
  if (r.chance(0.4)) spec.boxMin = r.pick([[0, 0, 0], vec(3), [100, 200, 50], [NaN, 0, 0]]);
  if (r.chance(0.4)) spec.boxMax = r.pick([[400, 600, 550], vec(3), [Infinity, 0, 0]]);
  return spec;
}

function texcoordSection(): void {
  const r = new Rng(0x5eed0110);
  const count = 900 * ROUNDS;
  let nonzero = 0;
  for (let round = 0; round < count; round++) {
    const tris = randomTris(r);
    const spec = randomSpec(r);
    same(110, [tris, spec], () => mapUvs(tris, spec as unknown as MapSpec), `mapUvs ${round} ${spec.mapType}`, "mapUvs");
    if (mapUvs(tris, spec as unknown as MapSpec).some((v) => v !== 0)) nonzero++;
    const smooth = r.chance(0.5);
    same(111, [tris, smooth], () => perimeterDistances(tris, smooth), `perimeterDistances ${round}`, "perimeterDistances");
    const t = r.pick([0, 1, 2, 0.5, -1, NaN, 3, Math.max(0, Math.floor(tris.length / 9) - 1)]);
    same(112, [tris, t], () => capOf(tris, t), `capOf ${round} ${t}`, "capOf");
  }
  console.log(`texture coordinates: ${count} made-up meshes, ${nonzero} with some nonzero coordinate`);
  sectionTime("texture coordinates, made-up");
}

// ---- simplify mesh (decimate.ts, op 120) -------------------------------------------------------------------------

/** A made-up mesh: a grid or sphere of triangles, some corners duplicated (seams with carried values), some parts. */
function randomMesh(r: Rng, big: boolean): { points: Float64Array; carried?: { values: Float64Array; size: number }; triangles: number[]; parts: number[] } {
  const pts: number[] = [];
  const tris: number[] = [];
  const parts: number[] = [];
  const carry: number[] = [];
  const size = r.pick([0, 1, 2]);
  const addVertex = (x: number, y: number, z: number): number => {
    pts.push(x, y, z);
    for (let k = 0; k < size; k++) carry.push(r.chance(0.2) ? r.pick([0, 0.5, 1]) : r.range(-1, 1));
    return pts.length / 3 - 1;
  };
  if (r.chance(0.5)) {
    const nx = big ? r.int(40, 90) : r.int(2, 9);
    const ny = big ? r.int(40, 90) : r.int(2, 9);
    const jitter = r.pick([0, 1e-6, 0.3]);
    const grid: number[][] = [];
    for (let i = 0; i <= nx; i++) {
      grid.push([]);
      for (let j = 0; j <= ny; j++) grid[i]!.push(addVertex(i * 10 + r.range(-jitter, jitter), j * 10 + r.range(-jitter, jitter), r.chance(0.5) ? 0 : r.range(-3, 3)));
    }
    for (let i = 0; i < nx; i++) {
      for (let j = 0; j < ny; j++) {
        const a = grid[i]![j]!, b = grid[i + 1]![j]!, c = grid[i + 1]![j + 1]!, d = grid[i]![j + 1]!;
        const seam = r.chance(0.1) ? addVertex(pts[3 * a]!, pts[3 * a + 1]!, pts[3 * a + 2]!) : a;
        const p = r.chance(0.5) ? 0 : 1;
        tris.push(seam, b, c, a, c, d);
        parts.push(p, p);
      }
    }
  } else {
    const segs = big ? r.int(60, 120) : r.int(3, 12);
    const rings = big ? r.int(40, 80) : r.int(2, 7);
    const ring: number[][] = [];
    for (let i = 0; i <= rings; i++) {
      ring.push([]);
      for (let j = 0; j <= segs; j++) {
        const th = (j / segs) * 2 * Math.PI;
        const ph = (i / rings) * Math.PI;
        ring[i]!.push(addVertex(Math.cos(th) * Math.sin(ph) * 100, Math.sin(th) * Math.sin(ph) * 100, Math.cos(ph) * 100));
      }
    }
    for (let i = 0; i < rings; i++) for (let j = 0; j < segs; j++) {
      tris.push(ring[i]![j]!, ring[i + 1]![j]!, ring[i + 1]![j + 1]!, ring[i]![j]!, ring[i + 1]![j + 1]!, ring[i]![j + 1]!);
      parts.push(0, 0);
    }
  }
  // a few broken records: a triangle with a repeated corner, a number past the vertices, a short list
  if (r.chance(0.2)) tris.push(0, 0, 1);
  if (r.chance(0.1)) tris.push(1e6, 1, 2);
  if (r.chance(0.1)) tris.push(0, 1);
  const out: { points: Float64Array; carried?: { values: Float64Array; size: number }; triangles: number[]; parts: number[] } = {
    points: Float64Array.from(pts),
    triangles: tris,
    parts,
  };
  if (size > 0) out.carried = { values: Float64Array.from(carry), size };
  return out;
}

function simplifySection(): void {
  const r = new Rng(0x5eed0120);
  const count = 300 * ROUNDS;
  let collapsed = 0;
  for (let round = 0; round < count; round++) {
    const mesh = randomMesh(r, false);
    const keep = r.pick([0, 0.3, 0.5, 0.9, 1, 2, -1, NaN]);
    // the TypeScript returns number arrays; the module's Float64Arrays are compared in their own kind
    const toTs = (): unknown => {
      const res = simplifyMeshTs(mesh as unknown as MeshData, keep);
      return { points: Float64Array.from(res.points), carried: Float64Array.from(res.carried), triangles: Float64Array.from(res.triangles), parts: Float64Array.from(res.parts), given: res.given };
    };
    same(120, [mesh, keep], toTs, `simplifyMesh ${round} keep ${keep}`, "simplifyMesh");
    if (simplifyMeshTs(mesh as unknown as MeshData, keep).triangles.length < mesh.triangles.length) collapsed++;
  }
  // larger meshes, which the timing reads
  for (let round = 0; round < 6 * ROUNDS; round++) {
    const mesh = randomMesh(r, true);
    same(120, [mesh, 0.5], () => {
      const res = simplifyMeshTs(mesh as unknown as MeshData, 0.5);
      return { points: Float64Array.from(res.points), carried: Float64Array.from(res.carried), triangles: Float64Array.from(res.triangles), parts: Float64Array.from(res.parts), given: res.given };
    }, `simplifyMesh big ${round}`, "simplifyMesh");
  }
  console.log(`simplify mesh: ${count} made-up meshes, ${collapsed} with fewer triangles out`);
  sectionTime("simplify mesh, made-up");
}

// ---- wall plan cut and close (wallCutPlan.ts, ops 130 and 131) --------------------------------------------------

type PlanPt = { x: number; y: number };
type PlanPartIn = { id: string; kind: "polygon" | "line"; group: string; points: PlanPt[] };

/** A made-up wall plan: a few boxes and star polygons, lines along their edges and jambs, grouped in two groups. */
function randomPlan(r: Rng): PlanPartIn[] {
  const parts: PlanPartIn[] = [];
  const L = r.range(500, 6000);
  const t = r.range(50, 300);
  const grid = r.chance(0.4);
  const q = (v: number): number => (grid ? Math.round(v / 100) * 100 : v);
  const group = (): string => r.pick(["wall|polygon", "wall|line", "wall|polygon|b", "other"]);
  const comps = r.int(1, 4);
  for (let c = 0; c < comps; c++) {
    const x0 = q(r.range(-200, L / 2)), x1 = q(r.range(L / 2, L + 300));
    const y0 = q(r.range(-t / 2, 0)), y1 = q(r.range(0, t / 2));
    if (r.chance(0.3)) {
      const k = r.int(4, 9);
      const pts: PlanPt[] = [];
      for (let i = 0; i < k; i++) pts.push({ x: q(r.range(x0, x1)), y: q(r.range(y0, y1)) });
      parts.push({ id: `poly${c}`, kind: "polygon", group: group(), points: pts });
    } else {
      parts.push({ id: `poly${c}`, kind: "polygon", group: group(), points: [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }] });
    }
    if (r.chance(0.8)) parts.push({ id: `top${c}`, kind: "line", group: group(), points: [{ x: x0, y: y1 }, { x: x1, y: y1 }] });
    if (r.chance(0.8)) parts.push({ id: `bot${c}`, kind: "line", group: group(), points: [{ x: x0, y: y0 }, { x: x1, y: y0 }] });
    if (r.chance(0.5)) {
      const jx = q(r.range(0, L));
      parts.push({ id: `jamb${c}`, kind: "line", group: group(), points: [{ x: jx, y: y0 }, { x: jx, y: y1 }] });
    }
    if (r.chance(0.2)) parts.push({ id: `diag${c}`, kind: "line", group: group(), points: [{ x: q(r.range(0, L)), y: q(r.range(-t, t)) }, { x: q(r.range(0, L)), y: q(r.range(-t, t)) }] });
    if (r.chance(0.1)) parts.push({ id: `dup${c}`, kind: "line", group: group(), points: [{ x: x0, y: y1 }, { x: x1, y: y1 }] });
  }
  return parts;
}

/** Applies a change list in order (ids for added parts are made up: new-1, new-2, …); a missing part throws. */
function applyChanges(parts: PlanPartIn[], changes: PlanChange[]): PlanPartIn[] {
  let out = parts.map((p) => ({ ...p, points: p.points.map((q) => ({ ...q })) }));
  let added = 0;
  for (const c of changes) {
    if (c.op === "remove") {
      if (!out.some((p) => p.id === c.id)) throw new Error(`remove: no part ${c.id}`);
      out = out.filter((p) => p.id !== c.id);
    } else if (c.op === "set") {
      const at = out.findIndex((p) => p.id === c.id);
      if (at < 0) throw new Error(`set: no part ${c.id}`);
      out[at] = { ...out[at]!, points: c.points.map((q) => ({ ...q })) };
    } else {
      const like = out.find((p) => p.id === c.like);
      if (!like) throw new Error(`add: no part ${c.like}`);
      out.push({ id: `new-${++added}`, kind: c.kind, group: like.group, points: c.points.map((q) => ({ ...q })) });
    }
  }
  return out;
}

function planSection(): void {
  const r = new Rng(0x5eed0130);
  const count = 400 * ROUNDS;
  let changed = 0;
  for (let round = 0; round < count; round++) {
    const parts = randomPlan(r) as unknown as PlanPart[];
    const L = r.range(500, 6000);
    const a0 = r.chance(0.5) ? Math.round(r.range(-200, L) / 100) * 100 : r.range(-200, L);
    const a1 = r.chance(0.2) ? a0 : a0 + r.pick([100, 900, 2000, r.range(50, 2500)]);
    same(130, [parts, a0, a1], () => cutPlanOpening(parts, a0, a1), `cutPlanOpening ${round}`, "cutPlanOpening");
    const cuts = cutPlanOpening(parts, a0, a1);
    if (cuts.length) changed++;
    const trim = r.pick([60, 0, 19]);
    same(131, [parts, a0, a1, trim], () => closePlanOpening(parts, a0, a1, trim), `closePlanOpening ${round}`, "closePlanOpening");
    // closing what was cut, the way the editor does it
    const cutParts = applyChanges(parts as unknown as PlanPartIn[], cuts) as unknown as PlanPart[];
    same(131, [cutParts, a0, a1, 60], () => closePlanOpening(cutParts, a0, a1, 60), `closePlanOpening after cut ${round}`, "closePlanOpening");
  }
  console.log(`wall plans: ${count} made-up walls, ${changed} with a cut`);
  sectionTime("wall plan cut and close, made-up");
}

// ---- wall solid cut and fill (wallCut3d.ts, ops 140 to 144) ------------------------------------------------------

/** A made-up wall solid: a box along the wall, with a sloped top, a bevelled top, or plain, and an opening in it. */
function wallSolid(r: Rng): { tris: Float64Array; frame: WallFrame; o: WallOpening } {
  const th = r.range(0, 2 * Math.PI);
  const frame: WallFrame = { start: { x: r.range(-1000, 1000), y: r.range(-1000, 1000) }, u: { x: Math.cos(th), y: Math.sin(th) } };
  const L = r.range(1200, 5000), t = r.range(100, 400), H = r.range(2200, 3600);
  const c: [number, number, number][] = [
    [0, 0, 0], [L, 0, 0], [L, t, 0], [0, t, 0],
    [0, 0, H], [L, 0, H], [L, t, H], [0, t, H],
  ];
  const kind = r.int(0, 3);
  if (kind === 1) {
    // a top sloping along the wall
    c[5]![2] = H - r.range(0, 500);
    c[6]![2] = H - r.range(0, 500);
  } else if (kind === 2) {
    // a top bevelled across the wall
    c[4]![2] = H - r.range(0, 500);
    c[5]![2] = c[4]![2];
  }
  const nx = -frame.u.y, ny = frame.u.x;
  const world = (p: [number, number, number]): number[] => [frame.start.x + p[0] * frame.u.x + p[1] * nx, frame.start.y + p[0] * frame.u.y + p[1] * ny, p[2]];
  const out: number[] = [];
  for (const [a, b, cc, d] of [[0, 1, 2, 3], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]] as const)
    for (const k of [[a, b, cc], [a, cc, d]]) for (const i of k) out.push(...world(c[i]!));
  const a0 = r.chance(0.12) ? -100 : r.range(0.15 * L, 0.5 * L);
  const a1 = r.chance(0.08) ? L + 100 : a0 + r.range(500, 1400);
  const o: WallOpening = { a0, a1, z0: r.chance(0.3) ? 0 : r.range(100, 700), z1: r.range(1400, H - 100) };
  return { tris: Float64Array.from(out), frame, o };
}

function solidSection(): void {
  const r = new Rng(0x5eed0140);
  const count = 120 * ROUNDS;
  let cuts = 0;
  let lastCut: unknown = null;
  for (let round = 0; round < count; round++) {
    const { tris, frame, o } = wallSolid(r);
    same(140, [tris], () => solidEdges(tris), `solidEdges ${round}`, "solidEdges");
    same(141, [tris], () => solidVolume(tris), `solidVolume ${round}`, "solidVolume");
    same(142, [tris, frame, o], () => (lastCut = cutOpening(tris, frame, o)), `cutOpening ${round}`, "cutOpening");
    same(144, [], () => lastRefusal(), `refusal after cut ${round}`, "lastRefusal");
    if (lastCut) cuts++;
    same(143, [tris, frame, o], () => fillOpening(tris, frame, o), `fillOpening ${round}`, "fillOpening");
    same(144, [], () => lastRefusal(), `refusal after fill ${round}`, "lastRefusal");
  }
  console.log(`wall solids: ${count} made-up walls, ${cuts} cut`);
  sectionTime("wall solid cut and fill, made-up");
}

// the public samples: every wall of every file, read under its own drawing's sizes (solved, else the year's table)

function walkDir(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walkDir(p));
    else if (/\.(vwx|sta)$/i.test(name)) out.push(p);
  }
  return out;
}

const typeCount = new Map<number, number>();

function sampleWalls(): void {
  const dir = process.env.VWX_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/vwx");
  const stride = Math.max(1, Number(process.env.VWX_STRIDE ?? 5));
  const files = walkDir(dir).filter((_, i) => i % stride === 0);
  let walls = 0;
  let solvedFiles = 0;
  let fellBack = 0;
  for (const file of files) {
    const bytes = new Uint8Array(readFileSync(file));
    let recs: Rec[];
    try {
      recs = splitRecords(readContainer(bytes).raw);
    } catch (e) {
      console.log(`not read as a container: ${file.split("/").pop()} (${(e as Error).message})`);
      continue;
    }
    buildTree(recs);
    const found = recs.filter((x) => x.type === 68);
    for (const x of recs) typeCount.set(x.type, (typeCount.get(x.type) ?? 0) + 1);
    if (!found.length) continue;
    const items = found.map((w) => ({ data: w.data, components69: w.children.find((x) => x.type === 69)?.data.length ?? null }));
    const sizes = solveBreakSizes(items) ?? fallbackBreakSizes(fileYear(bytes), items);
    if (sizes) solvedFiles++;
    if (!sizes) continue;
    if (!solveBreakSizes(items)) fellBack++;
    const label = (what: string) => `${file.split("/").pop()} ${what}`;
    same(102, [items], () => solveBreakSizes(items), label("solve"), "solveBreakSizes");
    same(103, [fileYear(bytes), items], () => fallbackBreakSizes(fileYear(bytes), items), label("fallback"), "fallbackBreakSizes");
    for (const item of items) {
      walls++;
      const comps = wallComponentCount(item.components69, sizes);
      if (comps === null) continue;
      same(100, [item.data, comps, sizes], () => readWallBreaks(item.data, comps, sizes), label(`wall ${walls}`), "readWallBreaks");
      const list: WallBreakList | null = readWallBreaks(item.data, comps, sizes);
      if (!list) continue;
      for (let i = 1; i < list.breaks.length - 1; i++) {
        same(104, [item.data, list, i, list.breaks[i]!.off + 1], () => moveWallBreak(item.data, list, i, list.breaks[i]!.off + 1), label(`move ${i}`), "moveWallBreak");
        same(105, [item.data, list, i], () => removeWallBreak(item.data, list, i), label(`remove ${i}`), "removeWallBreak");
      }
      const sym = list.breaks.find((b) => b.kind === 1);
      if (sym) {
        const block = item.data.slice(sym.at, sym.at + sym.size);
        same(106, [item.data, list, block, 42, 0x24, 7, 9], () => addSymbolBreak(item.data, list, block, 42, 0x24, 7, 9), label("add symbol"), "addSymbolBreak");
      }
    }
  }
  console.log(`public samples: ${files.length} files, ${walls} walls, ${solvedFiles} drawings with sizes (${fellBack} from the year's table)`);
  console.log(`record types in the samples, most common: ${[...typeCount].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([t, c]) => `${t}:${c}`).join(" ")}`);
}

wallBreakSection();
texcoordSection();
simplifySection();
planSection();
solidSection();
sampleWalls();

console.log("");
console.log("timings (module vs TypeScript, summed over each operation's comparisons; both run on the same input):");
for (const [name, t] of timing) {
  console.log(`  ${name}: ${t.calls} calls (${t.values} gave a value, not null), module ${t.module.toFixed(1)} ms, TypeScript ${t.ts.toFixed(1)} ms`);
}
console.log(`handed to the TypeScript: ${handed}`);
console.log(`${compared.toLocaleString("en")} comparisons in ${((performance.now() - t0) / 1000).toFixed(1)} s`);
if (shown.length) console.log(shown.join("\n"));
console.log(failures === 0 ? "all ok" : `${failures} failed`);
process.exitCode = failures === 0 ? 0 : 1;
