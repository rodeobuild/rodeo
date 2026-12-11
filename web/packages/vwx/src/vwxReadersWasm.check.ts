// Checks vwx.wasm's readers of slice 8 (rust/src/readers.rs, operations 500-599) against the TypeScript, to the bit.
// Run from web/:
//   npx tsx packages/vwx/src/vwxReadersWasm.check.ts </dev/null
// Each probe runs on the records of every VWX_STRIDE-th public sample (default 5; VWX_STRIDE=1 takes all; the folder is
// VWX_SAMPLES, default ~/Desktop/openvwx-scratch/version-samples/vwx, recursively) and on seeded made-up records: cut
// short, with counts and lengths that run past the end, and with bytes changed. A trap or a difference fails, and an
// error must have the TypeScript's message. A hand-off to the TypeScript (a read past the record) is counted, not
// failed. Ends with the count of comparisons and handed-over inputs.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { readContainer } from "./container.ts";
import { readFormat, type FormatDef } from "./params.ts";
import { readShaderRecord } from "./textureShaders.ts";
import { newStory, readStory, storyRoundTrips, writeStory, type StoryChange } from "./stories.ts";
import { angularDimensionFacts, dimensionFactsOf, dimensionKindOf, dimensionTicks, linearDimensionFacts, radialDimensionFacts } from "./vwxDimension.ts";
import { readNameTable, writeNameTable } from "./names.ts";
import { readLayerView, writeLayerView } from "./layerView.ts";
import { layersChain, readStyleLayers, stackThickness, styleLayout, type StyleLayer } from "./styleRecords.ts";
import { buildTree, splitRecords, type Rec } from "./records.ts";
import type { LayerView } from "./types.ts";
import { wasm } from "./wasm.ts";

const t0 = performance.now();
await wasm.use(readFileSync(new URL("../vwx.wasm", import.meta.url)));

let failures = 0;
let compared = 0;
let handed = 0;
const handedBy = new Map<number, number>();
const shown: string[] = [];
const fail = (what: string): void => {
  failures++;
  if (shown.length < 12) shown.push(what);
};

/** The module's result (or its error message) against the TypeScript's, to the bit. */
function same(op: number, input: unknown[], ts: () => unknown, label: string): void {
  compared++;
  if (compared % 2000 === 0) console.log(`${compared} comparisons, ${((performance.now() - t0) / 1000).toFixed(1)} s, at ${label}`);
  let rust: unknown;
  let rustErr: string | null = null;
  try {
    rust = wasm.strict(op, input);
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      handed++;
      handedBy.set(op, (handedBy.get(op) ?? 0) + 1);
      return;
    }
    rustErr = (e as Error).message;
  }
  let want: unknown;
  let tsErr: string | null = null;
  try {
    want = ts();
  } catch (e) {
    tsErr = (e as Error).message;
  }
  if (tsErr !== null || rustErr !== null) {
    if (tsErr !== rustErr) fail(`${label}: the TypeScript ${tsErr === null ? "gave a value" : `threw ${tsErr}`}, the module ${rustErr === null ? "gave a value" : `threw ${rustErr}`}`);
    return;
  }
  const d = differ(rust, want);
  if (d) fail(`${label}: ${d}`);
}

// ---- seeded made-up inputs ----------------------------------------------------------------------------------------

/** mulberry32: a seeded generator, so a failure's seed reproduces it. */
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
  int(n: number): number {
    return Math.floor(this.next() * n);
  }
  pick<T>(a: readonly T[]): T {
    return a[this.int(a.length)];
  }
}

const u32le = (v: number): number[] => [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff];

/** A name table record's bytes from made-up entries, with random bytes before the table. */
function nameRecord(rng: Rng): Uint8Array {
  const head = Array.from({ length: 0x58 }, () => rng.int(256));
  const count = rng.int(6);
  const body: number[] = [];
  const units = [0x41, 0x20, 0xd83d, 0xde00, 0xd800, 0x00e9, 0xfeff, 0x4e2d];
  for (let k = 0; k < count; k++) {
    const index = rng.int(4) === 0 ? rng.int(2 ** 32) : rng.int(40);
    const n = rng.int(7);
    const name: number[] = [];
    for (let i = 0; i < n; i++) name.push(rng.pick(units) & 0xff, rng.pick(units) >>> 8);
    const byteLen = rng.int(10) === 0 ? rng.int(3) : name.length;
    body.push(...u32le(index), ...u32le(byteLen), ...name.slice(0, byteLen + (rng.int(4) === 0 ? 1 : 0)));
  }
  const bytes = [...head, ...u32le(count), ...body];
  return damage(rng, new Uint8Array(bytes));
}

/** Cut short, a count or length that runs past the end, or a byte changed. */
function damage(rng: Rng, d: Uint8Array): Uint8Array {
  const out = d.slice();
  switch (rng.int(8)) {
    case 0:
      return out.slice(0, rng.int(out.length + 1));
    case 1:
      if (out.length >= 0x5c) out.set(u32le(0xffffffff), 0x58);
      return out;
    case 2:
      if (out.length >= 0x60) out.set(u32le(rng.int(2 ** 32)), 0x5c + 4);
      return out;
    case 3:
      if (out.length > 0) out[rng.int(out.length)] = rng.int(256);
      return out;
    default:
      return out;
  }
}

/** A names Map for the writer: integer keys (some past 2^32, some negative) and strings with no lone surrogate. */
function namesMap(rng: Rng): Map<number, string> {
  const m = new Map<number, string>();
  const n = rng.int(6);
  const pool = ["Layer", "Ünïcode", "a😀b", "", "Class 1", "中文名", "x".repeat(rng.int(40))];
  for (let k = 0; k < n; k++) {
    const key = rng.int(5) === 0 ? rng.pick([-1, 2 ** 32 + 3, 2 ** 33, 1.5, 0]) : rng.int(50);
    m.set(key, rng.pick(pool));
  }
  return m;
}

function randomRecordBytes(rng: Rng, length: number): Uint8Array {
  return Uint8Array.from({ length }, () => rng.int(256));
}

/** A rotation's columns: a unit, right-angled set of axes, from three angles. */
function rotationAxes(rng: Rng): [[number, number, number], [number, number, number], [number, number, number]] {
  const a = rng.next() * 6.3;
  const b = rng.next() * 6.3;
  const c = rng.next() * 6.3;
  const rx = [
    [1, 0, 0],
    [0, Math.cos(a), -Math.sin(a)],
    [0, Math.sin(a), Math.cos(a)],
  ];
  const ry = [
    [Math.cos(b), 0, Math.sin(b)],
    [0, 1, 0],
    [-Math.sin(b), 0, Math.cos(b)],
  ];
  const rz = [
    [Math.cos(c), -Math.sin(c), 0],
    [Math.sin(c), Math.cos(c), 0],
    [0, 0, 1],
  ];
  const mul = (p: number[][], q: number[][]) => p.map((row) => [0, 1, 2].map((j) => row[0] * q[0][j] + row[1] * q[1][j] + row[2] * q[2][j]));
  const r = mul(mul(rz, ry), rx);
  const col = (j: number): [number, number, number] => [r[0][j], r[1][j], r[2][j]];
  return [col(0), col(1), col(2)];
}

/** A view object as the writer takes it: a random projection, render mode, axes and eye, some of them wrong. */
function viewFor(rng: Rng): LayerView {
  const [right, up, toward] = rotationAxes(rng);
  const projection = rng.pick(["plan", "orthogonal", "perspective", "perspective", "orthogonal", "other"] as const);
  let renderMode = rng.pick([0, 11, 255, 0, 3]);
  if (rng.int(12) === 0) renderMode = rng.pick([256, -1, 1.5, NaN]);
  const at: [number, number, number] = [rng.next() * 2e4 - 1e4, rng.next() * 2e4 - 1e4, rng.next() * 3e3];
  if (rng.int(15) === 0) at[1] = NaN;
  let axes: [number, number, number][] = [right, up, toward];
  if (rng.int(10) === 0) axes = [right, right, toward];
  return { projection, renderMode, right: axes[0], up: axes[1], toward: axes[2], at } as LayerView;
}

/** A layer record's bytes with a random matrix, origin, projection and render mode. */
function layerRecord(rng: Rng): Uint8Array {
  const d = randomRecordBytes(rng, 0x1cb + rng.int(12));
  const dv = new DataView(d.buffer);
  for (let k = 0; k < 12; k++) {
    if (0x168 + 8 * k + 8 > d.length) break;
    dv.setFloat64(0x168 + 8 * k, rng.int(5) === 0 ? NaN : rng.next() * 4 - 2, true);
  }
  if (rng.int(3) === 0) d[0x1c8] = rng.pick([0, 1, 6, 2]);
  return d;
}

// ---- the sample records --------------------------------------------------------------------------------------------

const STRIDE = Number(process.env.VWX_STRIDE ?? 5);
const ROOT = process.env.VWX_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/vwx");

function sampleFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) sampleFiles(p, out);
    else if (/\.(vwx|sta)$/i.test(name)) out.push(p);
  }
  return out;
}

const NAME_TABLE = 55;
const LAYER = 31;
const STYLE_LAYERS = 69;
const samples = sampleFiles(ROOT).filter((_, i) => i % STRIDE === 0);
const sampleRecords: { type: number; data: Uint8Array }[] = [];
let sampleBytes = 0;
for (const file of samples) {
  let recs: Rec[];
  try {
    const bytes = readFileSync(file);
    sampleBytes += bytes.length;
    recs = splitRecords(readContainer(new Uint8Array(bytes)).raw);
  } catch {
    continue;
  }
  for (const r of recs) {
    if (r.type === NAME_TABLE || r.type === LAYER || r.type === STYLE_LAYERS) sampleRecords.push({ type: r.type, data: r.data });
  }
}
console.log(`${samples.length} sample files, ${sampleRecords.length} name and layer records`);

// ---- names.ts -------------------------------------------------------------------------------------------------------

const asRec = (data: Uint8Array): Rec => ({ type: NAME_TABLE, data }) as unknown as Rec;

for (const [i, r] of sampleRecords.filter((r) => r.type === NAME_TABLE).entries()) {
  const label = `sample name table ${i}`;
  same(500, [r.data], () => readNameTable(asRec(r.data)), label);
  const names = readNameTable(asRec(r.data));
  same(501, [r.data, names], () => {
    const rec = asRec(r.data.slice());
    writeNameTable(rec, names);
    return rec.data;
  }, `${label} write`);
}

{
  const rng = new Rng(0x5e1);
  for (let i = 0; i < 1500; i++) {
    const d = nameRecord(rng);
    const label = `made-up name table ${i}`;
    same(500, [d], () => readNameTable(asRec(d)), label);
    const m = namesMap(rng);
    const dd = rng.int(4) === 0 ? randomRecordBytes(rng, rng.int(12)) : d;
    same(501, [dd, m], () => {
      const rec = asRec(dd.slice());
      writeNameTable(rec, m);
      return rec.data;
    }, `${label} write`);
  }
}

// ---- layerView.ts --------------------------------------------------------------------------------------------------

for (const [i, r] of sampleRecords.filter((r) => r.type === LAYER).entries()) {
  const label = `sample layer ${i}`;
  same(510, [r.data], () => readLayerView(r.data), label);
  const view = readLayerView(r.data);
  if (view) {
    same(511, [r.data, view], () => writeLayerView(r.data.slice(), view), `${label} write`);
  }
}

{
  const rng = new Rng(0x1a7e);
  for (let i = 0; i < 1500; i++) {
    const d = layerRecord(rng);
    same(510, [d], () => readLayerView(d), `made-up layer ${i}`);
    const v = viewFor(rng);
    const base = rng.int(5) === 0 ? randomRecordBytes(rng, rng.int(470)) : d;
    same(511, [base, v], () => writeLayerView(base.slice(), v), `made-up layer write ${i}`);
  }
}

// ---- styleRecords.ts ----------------------------------------------------------------------------------------------

for (const [i, r] of sampleRecords.filter((r) => r.type === STYLE_LAYERS).entries()) {
  const label = `sample style layers ${i}`;
  same(520, [r.data], () => readStyleLayers(r.data), label);
  const layers = readStyleLayers(r.data);
  if (layers) {
    // the names may hold a lone surrogate, which the module's input can't carry: the chain and the sum read the edges only
    same(522, [layers.map((l) => ({ start: l.start, end: l.end }))], () => layersChain(layers), `${label} chain`);
    same(523, [layers.map((l) => ({ thickness: l.thickness }))], () => stackThickness(layers), `${label} thickness`);
  }
}

{
  const rng = new Rng(0x57c);
  const layouts = [
    [0x52, 0x11c],
    [0x52, 0x126],
    [0x54, 0x128],
  ];
  for (let i = 0; i < 1500; i++) {
    // a child of a known layout's length for a random count, a length none has, or a random record
    const layout = rng.pick(layouts);
    const count = rng.int(5);
    const len = rng.int(9) === 0 ? rng.int(0x400) : layout[0] + count * layout[1];
    const d = randomRecordBytes(rng, len);
    const dv = new DataView(d.buffer);
    if (len >= 0x52) dv.setUint16(0x50, rng.int(8) === 0 ? rng.int(65536) : count, true);
    for (let k = 0; k < count; k++) {
      // edges that read as numbers, mostly, and some NaN
      const at = layout[0] + k * layout[1];
      if (at + 0xa0 + 8 <= len) dv.setFloat64(at + 0x98, rng.int(6) === 0 ? NaN : rng.next() * 100 - 50, true);
      if (at + 0xa0 + 8 <= len) dv.setFloat64(at + 0xa0, rng.int(6) === 0 ? NaN : rng.next() * 100 - 50, true);
    }
    same(520, [d], () => readStyleLayers(d), `made-up style layers ${i}`);
    const length = rng.int(3) === 0 ? len : rng.pick([0x52, 0x54, 0x52 + 2 * 0x11c, 0x54 + 0x128 * 3]);
    const n = rng.int(4);
    same(521, [length, n], () => styleLayout(length, n), `made-up layout ${i}`);
    const made: StyleLayer[] = Array.from({ length: rng.int(5) }, (_, k) => {
      const start = rng.int(4) === 0 ? NaN : rng.int(9) * 25 - 100;
      return { name: "", number: null, start, end: k === 0 ? rng.int(3) : rng.int(5) * 25 - 100, thickness: 0, fills: null };
    });
    same(522, [made], () => layersChain(made), `made-up chain ${i}`);
    const ts = made.map((l, k) => ({ ...l, thickness: rng.int(3) === 0 ? k * 0.1 : k - 0.3 }));
    same(523, [ts], () => stackThickness(ts), `made-up thickness ${i}`);
  }
}

// ---- textureShaders.ts: readShaderRecord, through each format of the sample files -----------------------------------

const RECORD_FORMAT = 47;
const RECORD = 48;
const KINDS = ["integer", "boolean", "number", "text", "dimension", "choice", "class", "layer", "angle", "area", "volume", "color", "other"] as const;
let shaderCount = 0;
let shaderValues = 0;
for (const file of samples) {
  let recs: Rec[];
  try {
    recs = splitRecords(readContainer(new Uint8Array(readFileSync(file))).raw);
  } catch {
    continue;
  }
  const formats: FormatDef[] = [];
  for (const r of recs) {
    if (r.type !== RECORD_FORMAT) continue;
    try {
      formats.push(readFormat(r.data));
    } catch {
      // a format record that does not read is no format
    }
  }
  for (const r of recs) {
    if (r.type !== RECORD) continue;
    for (const fmt of formats) {
      same(524, [r.data, fmt], () => readShaderRecord(r.data, fmt), `sample shader ${file} ${shaderCount}`);
      shaderCount++;
      if (readShaderRecord(r.data, fmt)) shaderValues++;
    }
  }
}

{
  const rng = new Rng(0x7e5);
  for (let i = 0; i < 1500; i++) {
    const n = rng.int(6);
    const fields = Array.from({ length: n }, (_, k) => ({
      name: `f${k}`,
      type: 1 + rng.int(12),
      kind: k < 3 && rng.int(4) > 0 ? "integer" : rng.pick(KINDS),
      off: rng.int(20) * 2,
    }));
    const fmt = { parametric: rng.int(2) === 0, fields: fields as FormatDef["fields"] } as FormatDef;
    const d = randomRecordBytes(rng, 0x56 + n + rng.int(60));
    d[0x54] = n;
    d[0x55] = 0;
    same(524, [d, fmt], () => readShaderRecord(d, fmt), `made-up shader ${i}`);
    shaderCount++;
  }
}

console.log(`${shaderCount} shader reads through the sample formats (${shaderValues} gave a shader)`);

// ---- vwxDimension.ts: the facts of each dimension record, from its children ---------------------------------------

const DIMENSION = 63;
const plainChildren = (cs: { type: number; data: Uint8Array }[]) => cs.map((c) => ({ type: c.type, data: c.data }));

/** Every record of a drawing tree, parents before children. */
function* walk(recs: readonly Rec[]): Generator<Rec> {
  for (const r of recs) {
    yield r;
    yield* walk(r.children);
  }
}

let dimensionCount = 0;
let dimensionKinds = new Map<string, number>();
for (const file of samples) {
  let roots: Rec[];
  try {
    roots = buildTree(splitRecords(readContainer(new Uint8Array(readFileSync(file))).raw));
  } catch {
    continue;
  }
  for (const r of walk(roots)) {
    if (r.type !== DIMENSION) continue;
    const children = plainChildren(r.children.map((c) => ({ type: c.type, data: c.data })));
    const types = children.map((c) => c.type);
    dimensionCount++;
    const kind = String(dimensionKindOf(r.data));
    dimensionKinds.set(kind, (dimensionKinds.get(kind) ?? 0) + 1);
    same(530, [r.data, types], () => linearDimensionFacts(r.data, types), `sample dimension ${dimensionCount} linear`);
    same(531, [r.data, types], () => dimensionTicks(r.data, types), `sample dimension ${dimensionCount} ticks`);
    same(532, [r.data], () => dimensionKindOf(r.data), `sample dimension ${dimensionCount} kind`);
    same(533, [r.data, children], () => angularDimensionFacts(r.data, children), `sample dimension ${dimensionCount} angular`);
    same(534, [r.data, types], () => radialDimensionFacts(r.data, types), `sample dimension ${dimensionCount} radial`);
    same(535, [r.data, children], () => dimensionFactsOf(r.data, children), `sample dimension ${dimensionCount} any`);
  }
}

{
  const rng = new Rng(0xd1a);
  const kinds = [0, 0, 3, 4, 5, 7];
  let madeTicks = 0;
  let madeAngular = 0;
  let madeRadial = 0;
  let madeLinear = 0;
  for (let i = 0; i < 1500; i++) {
    const d = randomRecordBytes(rng, rng.int(12) === 0 ? rng.int(900) : 848);
    const dv = new DataView(d.buffer);
    if (d.length >= 0x100) {
      const ang = rng.next() * 6.3;
      // a unit direction most of the time, stored (y, x), and the points and offset near it
      const set = (at: number, x: number, y: number) => {
        if (at + 16 <= d.length) {
          dv.setFloat64(at, y, true);
          dv.setFloat64(at + 8, x, true);
        }
      };
      set(0xc6, Math.cos(ang), Math.sin(ang));
      if (rng.int(6) === 0) set(0xc6, 3, 4);
      const ax = rng.next() * 2000 - 1000;
      const ay = rng.next() * 2000 - 1000;
      set(0x9e, ax, ay);
      // the second point most of the time along the direction, so the linear and tick paths are read
      if (rng.int(4) > 0) {
        const t = 1 + rng.next() * 500;
        set(0xae, ax + t * Math.cos(ang), ay + t * Math.sin(ang));
      } else set(0xae, rng.next() * 2000 - 1000, rng.next() * 2000 - 1000);
      if (rng.int(8) === 0) set(0x9e, NaN, 0);
      if (d.length >= 0xc6) dv.setFloat64(0xbe, rng.next() * 200 - 100, true);
      dv.setFloat64(0xe6, rng.int(5) === 0 ? -1 : 1 + rng.next() * 9, true);
      dv.setUint16(0x9c, rng.pick(kinds), true);
    }
    const types = Array.from({ length: rng.int(5) }, () => rng.pick([2, 2, 2, 6, 3]));
    const children = types.map((t) => {
      const data = t === 6 ? randomRecordBytes(rng, 0xc0 + rng.int(40)) : randomRecordBytes(rng, rng.int(30));
      if (data.length >= 0xb8) {
        const cdv = new DataView(data.buffer);
        cdv.setFloat64(0xb0, 10 + rng.int(2) * 0.5, true);
        cdv.setFloat64(0xb8, 20, true);
      }
      return { type: t, data };
    });
    same(530, [d, types], () => linearDimensionFacts(d, types), `made-up dimension ${i} linear`);
    same(531, [d, types], () => dimensionTicks(d, types), `made-up dimension ${i} ticks`);
    same(532, [d], () => dimensionKindOf(d), `made-up dimension ${i} kind`);
    same(533, [d, children], () => angularDimensionFacts(d, children), `made-up dimension ${i} angular`);
    same(534, [d, types], () => radialDimensionFacts(d, types), `made-up dimension ${i} radial`);
    same(535, [d, children], () => dimensionFactsOf(d, children), `made-up dimension ${i} any`);
    if (dimensionTicks(d, types)) madeTicks++;
    if (angularDimensionFacts(d, children)) madeAngular++;
    if (radialDimensionFacts(d, types)) madeRadial++;
    if (linearDimensionFacts(d, types)) madeLinear++;
  }
  console.log(`made-up dimensions that read: ${madeLinear} linear, ${madeTicks} with ticks, ${madeAngular} angular, ${madeRadial} radial`);
}
console.log(`dimension records by kind: ${[...dimensionKinds].map(([k, n]) => `${k}: ${n}`).join(", ") || "none"}`);

// ---- stories.ts: readStory, storyRoundTrips, writeStory and newStory ---------------------------------------------

const STORY = 76;
const isStoryRec = (r: Rec): boolean => r.type === STORY && String.fromCharCode(...r.data.subarray(0x50, 0x54)) === "YRTS";
let storyCount = 0;
let storyValues = 0;
const timedStories: Uint8Array[] = [];

/** The change that renames every layer and gives the levels back in order, with one new level added. */
function storyChangeFor(s: ReturnType<typeof readStory>, rng: Rng): StoryChange {
  const levels = (s?.levels ?? []).map((l, from) => ({ from, type: l.type, elevation: l.elevation + (rng.int(3) === 0 ? 1 : 0), layer: rng.int(2) ? l.layer : "Renamed" }));
  if (rng.int(2)) levels.reverse();
  if (rng.int(3) === 0) levels.push({ type: "Finish Floor", elevation: rng.next() * 100, layer: rng.pick(["", "L1", "Ünïcode"]), from: undefined as unknown as number });
  const layers = new Map<string, string>([
    ["Renamed", "Back"],
    ["L1", "Front"],
  ]);
  return {
    suffix: rng.int(2) ? "Ground" : undefined,
    elevation: rng.int(2) ? rng.next() * 1e4 : undefined,
    layers: rng.int(2) ? layers : undefined,
    levels: rng.int(5) === 0 ? [] : levels.map((l) => (l.from === undefined ? { type: l.type, elevation: l.elevation, layer: l.layer } : l)),
  } as StoryChange;
}

for (const file of samples) {
  let recs: Rec[];
  try {
    recs = splitRecords(readContainer(new Uint8Array(readFileSync(file))).raw);
  } catch {
    continue;
  }
  for (const r of recs) {
    if (!isStoryRec(r)) continue;
    storyCount++;
    const d = r.data;
    timedStories.push(d);
    const label = `sample story ${storyCount}`;
    same(540, [d], () => readStory(d), label);
    same(542, [d], () => storyRoundTrips(d), `${label} round trip`);
    const s = readStory(d);
    if (s) storyValues++;
    const change = storyChangeFor(s, new Rng(storyCount));
    same(541, [d, change], () => writeStory(d, change), `${label} write`);
    same(543, [d, s?.suffix ?? "x", 1234.5], () => newStory(d, s?.suffix ?? "x", 1234.5), `${label} new`);
  }
}

{
  const rng = new Rng(0x570);
  for (let i = 0; i < 1500; i++) {
    // a story made by the TypeScript from a sample-like header, then given levels, then sometimes damaged
    const header = randomRecordBytes(rng, rng.int(8) === 0 ? rng.int(120) : 0x50 + rng.int(20));
    let d = newStory(header, rng.pick(["Level", "", "Ünï"]), rng.next() * 3000 - 100);
    if (rng.int(2)) {
      const change = storyChangeFor(readStory(d), rng);
      try {
        d = writeStory(d, change);
      } catch {
        // a change the TypeScript refuses is checked below, through its message
      }
    }
    if (rng.int(3) === 0 && d.length > 0) {
      d = d.slice(0, rng.int(d.length));
    } else if (rng.int(4) === 0 && d.length > 0) {
      d = d.slice();
      d[rng.int(d.length)] = rng.int(256);
    }
    same(540, [d], () => readStory(d), `made-up story ${i}`);
    same(542, [d], () => storyRoundTrips(d), `made-up story ${i} round trip`);
    if (readStory(d)) storyValues++;
    const change = storyChangeFor(readStory(d), rng);
    same(541, [d, change], () => writeStory(d, change), `made-up story ${i} write`);
    same(543, [header, "Ünï", 5], () => newStory(header, "Ünï", 5), `made-up story ${i} new`);
    storyCount++;
  }
}
console.log(`stories: ${storyCount} tested, ${storyValues} read as stories`);

// ---- timings: the TypeScript against one module call, warm (copy in and out included) -----------------------------

function timeBoth(label: string, ts: () => void, rust: () => void, n: number): void {
  for (let i = 0; i < 2; i++) {
    ts();
    rust();
  }
  let a = performance.now();
  for (let i = 0; i < n; i++) ts();
  const tsMs = performance.now() - a;
  a = performance.now();
  for (let i = 0; i < n; i++) rust();
  const rustMs = performance.now() - a;
  console.log(`time ${label}: TypeScript ${(tsMs / n).toFixed(3)} ms, module ${(rustMs / n).toFixed(3)} ms per pass of ${n}`);
}

{
  const nameData = sampleRecords.filter((r) => r.type === NAME_TABLE).map((r) => r.data);
  if (nameData.length) {
    timeBoth(`readNameTable over ${nameData.length} name tables`, () => nameData.forEach((d) => readNameTable(asRec(d))), () => nameData.forEach((d) => wasm.call(500, [d])), 50);
  }
  const storyData = timedStories;
  if (storyData.length) {
    timeBoth(`readStory over ${storyData.length} stories`, () => storyData.forEach((d) => readStory(d)), () => storyData.forEach((d) => wasm.call(540, [d])), 50);
  }
  const layerData = sampleRecords.filter((r) => r.type === LAYER).map((r) => r.data);
  if (layerData.length) {
    timeBoth(`readLayerView over ${layerData.length} layers`, () => layerData.forEach((d) => readLayerView(d)), () => layerData.forEach((d) => wasm.call(510, [d])), 50);
  }
}

console.log(`${compared} comparisons, ${handed} inputs handed to the TypeScript (${[...handedBy].map(([op, n]) => `${op}: ${n}`).join(", ")})`);
const secs = ((performance.now() - t0) / 1000).toFixed(1);
if (failures) {
  for (const s of shown) console.log(`FAIL ${s}`);
  console.log(`FAIL ${failures} differences in ${secs} s`);
  process.exit(1);
}
console.log(`ok   every reader agrees with the TypeScript (${secs} s)`);
