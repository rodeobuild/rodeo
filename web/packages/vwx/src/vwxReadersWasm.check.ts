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
import { fieldText, fieldViz, readDataViz, viewportDataViz, vizMatches, type VizCriteria } from "./dataviz.ts";
import { facesArea, fitXt, xtScale } from "./parasolid.ts";
import { embeddedImage, imagePixels, previewSize, readGradient, readHatch, readTextStyle } from "./resources.ts";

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
    if (e instanceof HandedToTypeScript || (e as Error).message === "a string with an unpaired surrogate cannot be passed to WebAssembly") {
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
      if (out.length >= 0x64) out.set(u32le(rng.int(2 ** 32)), 0x5c + 4);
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

/** A layer record's bytes with a random matrix, origin, projection, render mode, eye distance and scale. */
function layerRecord(rng: Rng): Uint8Array {
  const d = randomRecordBytes(rng, 0x1cb + rng.int(24));
  const dv = new DataView(d.buffer);
  for (let k = 0; k < 12; k++) {
    if (0x168 + 8 * k + 8 > d.length) break;
    dv.setFloat64(0x168 + 8 * k, rng.int(5) === 0 ? NaN : rng.next() * 4 - 2, true);
  }
  if (rng.int(3) !== 0) d[0x1c8] = rng.pick([0, 1, 1, 6, 2]);
  if (d.length >= 0x1d4 && rng.int(4) !== 0) dv.setFloat64(0x1cc, rng.pick([0, 247.904, 12395.2, -1, NaN, rng.next() * 5e4]), true);
  if (rng.int(4) !== 0) dv.setFloat64(0xf8, rng.pick([1, 48, 50, 100, 0, NaN]), true);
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

// a stand-in record of the name table type (writeNameTable calls rekey after it replaces the data, as a Rec's must)
const asRec = (data: Uint8Array): Rec => ({ type: NAME_TABLE, data, rekey() {} }) as unknown as Rec;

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
    same(530, [r.data, children], () => linearDimensionFacts(r.data, children), `sample dimension ${dimensionCount} linear`);
    same(531, [r.data, children], () => dimensionTicks(r.data, children), `sample dimension ${dimensionCount} ticks`);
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
    same(530, [d, children], () => linearDimensionFacts(d, children), `made-up dimension ${i} linear`);
    same(531, [d, children], () => dimensionTicks(d, children), `made-up dimension ${i} ticks`);
    same(532, [d], () => dimensionKindOf(d), `made-up dimension ${i} kind`);
    same(533, [d, children], () => angularDimensionFacts(d, children), `made-up dimension ${i} angular`);
    same(534, [d, types], () => radialDimensionFacts(d, types), `made-up dimension ${i} radial`);
    same(535, [d, children], () => dimensionFactsOf(d, children), `made-up dimension ${i} any`);
    if (dimensionTicks(d, children)) madeTicks++;
    if (angularDimensionFacts(d, children)) madeAngular++;
    if (radialDimensionFacts(d, types)) madeRadial++;
    if (linearDimensionFacts(d, children)) madeLinear++;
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

// ---- dataviz.ts: readDataViz, viewportDataViz, fieldViz, fieldText and vizMatches (ops 544-548) ---------------------

const vizU16 = (v: number): number[] => [v & 0xff, (v >>> 8) & 0xff];
/** A string field as the readers take it: FF FE, its UTF-16LE units, 00 00 (units may be lone surrogates). */
const vtext = (s: string): number[] => {
  const out = [0xff, 0xfe];
  for (let i = 0; i < s.length; i++) out.push(s.charCodeAt(i) & 0xff, s.charCodeAt(i) >>> 8);
  out.push(0, 0);
  return out;
};
/** A node as readNode reads it: u16 kind, u32 length from its start, fields (u32 length and bytes) and a u32 0, kids. */
type VizNode = { kind: number; fields: number[][]; kids: VizNode[] };
function encodeVizNode(n: VizNode): number[] {
  const body: number[] = [];
  for (const f of n.fields) body.push(...u32le(f.length), ...f);
  body.push(0, 0, 0, 0);
  for (const k of n.kids) body.push(...encodeVizNode(k));
  return [...vizU16(n.kind), ...u32le(6 + body.length), ...body];
}
/** Random postfix criteria tokens: tests (a field, operator, name index, name), type tests and ORs. */
function criteriaBytes(rng: Rng): number[] {
  const out: number[] = [];
  const n = rng.int(7);
  for (let k = 0; k < n; k++) {
    const t = rng.pick([0x328, 0x305, 0x306, 0x332, 0x327, 0x648, 0, 0x65b]);
    if (t === 0x327) {
      out.push(...vizU16(0x327), ...vizU16(rng.pick([509, 12, 0, 65535])));
    } else if (t === 0x648 || t === 0) {
      if (t === 0) out.push(0, 0, ...vtext("zz").slice(2, 6));
      else out.push(...vizU16(0x648));
    } else {
      out.push(...vizU16(t), ...vizU16(rng.pick([0x65b, 0x2a3])), ...vizU16(rng.int(4)), ...vizU16(0), ...vizU16(0), ...vizU16(0));
      const name = rng.pick(["Slab", "Wall", "C1", "Ground", "", "A\uD800B", "Level 2"]);
      for (let i = 0; i < name.length; i++) out.push(...vizU16(name.charCodeAt(i)));
      out.push(0, 0);
    }
  }
  return out;
}
const VIZ_NAMES = ["Floor finish", "Walls", "", "Zone\uD800", "Space colours", "Edges"];
const VIZ_BY = ["", "C", "MATERIAL", "OSTYLE", "Space_Finish", "Countertop 2D Edge"];
const VIZ_VALUES = ["<All Objects>", "Slab", "C1", "", "Oak", "Level 2", "a\0b", "Zone\uD800"];
const VIZ_COLOURS = ["12,200,7", "12.5,0,255", "300,-4,x", "", "1e2,0x1f,9", "0.5,7", "255,255,255", "9", "-0,1e-7,254.99"];
/** A type-76 "rOSC" record with random visualisations (sometimes short, sometimes not). */
function vizRecord(rng: Rng): Uint8Array {
  const vizNodes: VizNode[] = [];
  const nViz = rng.int(4);
  for (let v = 0; v < nViz; v++) {
    const fields: number[][] = [];
    const set = (i: number, b: number[]): void => {
      while (fields.length < i) fields.push([0]);
      fields[i] = b;
    };
    set(0, vtext(`${rng.int(9)}abc-0000-0000-0000-00000000000${rng.int(9)}`));
    set(1, vtext(rng.pick(VIZ_NAMES)));
    set(2, vtext(rng.pick(VIZ_BY)));
    set(3, vtext(rng.pick(["", "FinishKey", "Edge Type"])));
    if (rng.int(10) > 0) set(14, criteriaBytes(rng));
    const kids: VizNode[] = [];
    const nValues = rng.int(5);
    for (let k = 0; k < nValues; k++) {
      const f: number[][] = [];
      const put = (i: number, b: number[]): void => {
        while (f.length < i) f.push([0]);
        f[i] = b;
      };
      put(1, [rng.int(10) === 0 ? 0 : 1]);
      put(3, vtext(rng.pick(VIZ_VALUES)));
      put(7, [rng.pick([0, 1, 2, 3, 7, 9])]);
      put(8, vtext(rng.pick(VIZ_COLOURS)));
      put(9, vtext(rng.pick(VIZ_COLOURS)));
      put(14, rng.pick([u32le(3), [5, 0], [7]]));
      put(16, [rng.pick([0, 1, 3, 4])]);
      put(17, vtext(rng.pick(VIZ_COLOURS)));
      put(27, vtext(rng.pick(["Hatch A", "", "Diag"])));
      put(28, vtext(rng.pick(["Dashed", "", "Dot\uD800"])));
      if (rng.int(12) > 0) while (f.length < 29) f.push([0]);
      kids.push({ kind: 0, fields: f, kids: [] });
    }
    if (rng.int(12) > 0) while (fields.length < 15) fields.push([0]);
    vizNodes.push({ kind: rng.int(12) === 0 ? 2 : 1, fields, kids });
  }
  const root: VizNode = { kind: 0, fields: [], kids: [{ kind: 0, fields: [], kids: vizNodes }] };
  const head = Array.from({ length: 0x50 }, () => rng.int(256));
  const bytes = [...head, 0x72, 0x4f, 0x53, 0x43, ...encodeVizNode(root)];
  return rng.int(3) === 0 ? damage(rng, new Uint8Array(bytes)) : new Uint8Array(bytes);
}
/** A type-76 record with a TDMD header, a "cSCV" list kind and a list of GUID lists (key 2 holds one), sometimes damaged. */
function viewportRecord(rng: Rng): Uint8Array {
  const count = rng.int(4);
  const head: number[] = new Array(0x60).fill(0);
  head.splice(0x50, 4, 0x54, 0x44, 0x4d, 0x44); // "TDMD"
  head.splice(0x56, 4, 0x63, 0x53, 0x43, 0x56); // "cSCV"
  head.splice(0x5a, 2, ...vizU16(count));
  const entries: number[] = [];
  const lists: number[] = [];
  for (let k = 0; k < count; k++) {
    const key = rng.pick([2, 2, 1]);
    const guids = rng.int(4);
    const at = 6 * count + lists.length; // from 0x60, past the entries
    entries.push(...vizU16(key), ...u32le(at));
    lists.push(0, 0, ...u32le(guids * 16));
    for (let g = 0; g < guids * 16; g++) lists.push(rng.int(256));
  }
  const bytes = [...head, ...entries, ...lists];
  return rng.int(4) === 0 ? damage(rng, new Uint8Array(bytes)) : new Uint8Array(bytes);
}

const AUX_SAMPLE = 76;

// the sample records: every type-76 record of the public samples (walk, as the dimension section does)
let vizRecs = 0;
let vizCriteria: unknown[] = [];
let vizCounts = { dataviz: 0, viewport: 0, values: 0, matches: 0 };
for (const file of samples) {
  let roots: Rec[];
  try {
    roots = buildTree(splitRecords(readContainer(new Uint8Array(readFileSync(file))).raw));
  } catch {
    continue;
  }
  const all = [...walk(roots)];
  const plain = all.map((r) => ({ type: r.type, data: r.data }));
  const vizList = all.filter((r) => r.type === AUX_SAMPLE && r.data.length >= 0x54 && String.fromCharCode(...r.data.subarray(0x50, 0x54)) === "rOSC");
  if (vizList.length) {
    vizRecs += vizList.length;
    vizCounts.dataviz++;
    const viz = readDataViz(all);
    same(544, [plain], () => readDataViz(all), `sample ${file}: readDataViz`);
    for (const v of viz.values()) {
      vizCriteria.push(v.criteria);
    }
  }
  for (const r of all) {
    if (!r.children.length) continue;
    const kids = r.children.map((c) => ({ type: c.type, data: c.data }));
    vizCounts.viewport++;
    same(545, [kids], () => viewportDataViz(r), `sample ${file}: viewportDataViz`);
  }
}
for (const c of vizCriteria) {
  for (const subject of [
    { plugin: "Slab", layer: "Level 2", story: null, className: "Oak", type: 71 },
    { plugin: null, layer: "C1", story: "Ground", className: "", type: 509 },
  ]) {
    vizCounts.matches++;
    same(548, [c, subject], () => vizMatches(c as VizCriteria | null, subject), "sample vizMatches");
  }
}
console.log(`dataviz: ${vizRecs} visualisation records, ${vizCounts.dataviz} files with them, ${vizCounts.viewport} viewport-like records, ${vizCounts.matches} matches`);

// the made-up records: a seeded tree of visualisations, cut short and damaged
const vizMade = { visualisations: 0, values: 0, criteria: 0, fields: 0 };
for (let k = 0; k < 900; k++) {
  const rng = new Rng(0x5a000 + k);
  const recs = [{ type: AUX_SAMPLE, data: vizRecord(rng) }, { type: 7, data: new Uint8Array(rng.int(40)) }];
  const cut = rng.int(3) === 0 ? recs[0].data.subarray(0, rng.int(recs[0].data.length + 1)) : recs[0].data;
  const list = [{ type: AUX_SAMPLE, data: cut }, ...recs.slice(1)];
  same(544, [list], () => readDataViz(list.map((r) => r as unknown as Rec)), `made-up visualisations ${k}`);
  const viz = readDataViz(list.map((r) => r as unknown as Rec));
  for (const v of viz.values()) {
    vizCriteria.push(v.criteria);
    vizMade.visualisations++;
    vizMade.values += v.values.size;
    if (v.criteria) vizMade.criteria++;
    if (v.field) vizMade.fields++;
    if (rng.int(2) === 0) {
      const subj = { plugin: rng.pick(["Slab", null]), layer: rng.pick(VIZ_NAMES), story: rng.pick([null, "Ground"]), className: rng.pick(["Oak", ""]), type: rng.pick([71, 509, -1, 0]) };
      same(548, [v.criteria, subj], () => vizMatches(v.criteria as VizCriteria | null, subj), `made-up matches ${k}`);
    }
  }
}
for (let k = 0; k < 400; k++) {
  const rng = new Rng(0x5b000 + k);
  const bytes = viewportRecord(rng);
  const children = [{ type: AUX_SAMPLE, data: bytes }, { type: 3, data: new Uint8Array(rng.int(12)) }];
  same(545, [children], () => viewportDataViz({ type: 0, data: new Uint8Array(), children } as unknown as Rec), `made-up viewport ${k}`);
}
for (let k = 0; k < 500; k++) {
  const rng = new Rng(0x5c000 + k);
  const name = rng.pick(VIZ_NAMES);
  const plugin = rng.pick(["", "Slab", "Wall", "Zone\uD800"]);
  const record = rng.pick(["Space_Finish", "Countertop 2D Edge", "", "A\uD800"]);
  const field = rng.pick(["FinishKey", "", "Edge Type"]);
  const values: string[] = Array.from({ length: rng.int(9) }, () => rng.pick(["Oak", "", "Maple", "Oak", "\uD800x", "Apple", "Zz", "é"]));
  same(546, [name, plugin, record, field, values], () => fieldViz(name, plugin, record, field, values), `made-up fieldViz ${k}`);
}
const TEXT_VALUES: unknown[] = [0, -0, NaN, 1.5, Infinity, -2e21, 42, true, false, "", "a\0b", "\0", "abc", "x\uD800", null, undefined, { a: 1 }, [1]];
for (const v of TEXT_VALUES) {
  same(547, [v], () => fieldText(v), `fieldText ${String(v)}`);
}
for (let k = 0; k < 300; k++) {
  const rng = new Rng(0x5d000 + k);
  const v = rng.pick(TEXT_VALUES.concat(["Oak\0Maple", "\0Oak", "Oak\0\0"]));
  same(547, [v], () => fieldText(v), `made-up fieldText ${k}`);
}
console.log(`dataviz: made-up records gave ${vizMade.visualisations} visualisations, ${vizMade.values} values, ${vizMade.criteria} with criteria, ${vizMade.fields} by a field`);

// ---- parasolid.ts: xtScale, fitXt and facesArea (ops 552-554) --------------------------------------------------------
// No public sample reaches these: the triangles come from cadmpeg's mesher at run time, so the check uses made-up
// triangles, some scaled and boxed so that fitXt keeps them, and some that it must refuse.

const xtRange = (rng: Rng): number => {
  const r = rng.int(40);
  if (r === 0) return NaN;
  if (r === 1) return Infinity;
  if (r === 2) return -0;
  return (rng.int(20001) - 10000) / 64;
};
function xtTriangles(rng: Rng): Float64Array {
  const count = rng.pick([0, 1, 8, 9, 18, 27, 90, 270, 900]) + (rng.int(4) === 0 ? rng.int(9) : 0);
  const out = new Float64Array(count);
  const scale = rng.pick([1, 1e-3, 1e3, 0.5, 2.5, 3e4, 1e-9]);
  for (let i = 0; i < count; i++) out[i] = xtRange(rng) * scale;
  return out;
}
/** A box of the triangles' bounds, scaled by a power of ten and nudged within or beyond fitXt's tolerance. */
function fittingBox(rng: Rng, tris: Float64Array): { min: [number, number, number]; max: [number, number, number] } {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < tris.length; i++) {
    lo[i % 3] = Math.min(lo[i % 3], tris[i]);
    hi[i % 3] = Math.max(hi[i % 3], tris[i]);
  }
  const p = rng.pick([1, 1e3, 1e-3, 10, 1e6]);
  const nudge = rng.pick([1, 1.0005, 1.02, 0.9]);
  const min = lo.map((v) => v * p * nudge) as [number, number, number];
  const max = hi.map((v) => v * p * nudge) as [number, number, number];
  return { min, max };
}
const randomBox = (rng: Rng) => {
  const v = (): [number, number, number] => [rng.int(2001) - 1000, rng.int(2001) - 1000, rng.int(2001) - 1000].map((x) => x / 4) as [number, number, number];
  return { min: v(), max: v() };
};
let fitted = 0;
for (let k = 0; k < 1200; k++) {
  const rng = new Rng(0x5e000 + k);
  const tris = xtTriangles(rng);
  const box = rng.int(3) === 0 ? randomBox(rng) : fittingBox(rng, tris);
  same(552, [tris, box], () => xtScale(tris, box), `parasolid xtScale ${k}`);
  same(553, [tris, box], () => fitXt(tris, box), `parasolid fitXt ${k}`);
  if (fitXt(tris, box) !== null) fitted++;
  same(554, [tris], () => facesArea(tris), `parasolid facesArea ${k}`);
  same(554, [Array.from(tris)], () => facesArea(Array.from(tris)), `parasolid facesArea of a list ${k}`);
}
console.log(`parasolid: ${fitted} of 1200 made-up bodies kept by fitXt, ${compared} comparisons so far`);

// fitXt and facesArea on a big made-up body: 1,000,000 triangles (one scale, one box that fits)
{
  const rng = new Rng(0x5f000);
  const big = new Float64Array(9_000_000);
  for (let i = 0; i < big.length; i++) big[i] = (rng.int(200001) - 100000) / 1000;
  const bigBox = fittingBox(rng, big);
  timeBoth(
    "fitXt over 1,000,000 triangles",
    () => fitXt(big, bigBox),
    () => wasm.call(553, [big, bigBox]),
    3,
  );
  timeBoth("facesArea over 1,000,000 triangles", () => facesArea(big), () => wasm.call(554, [big]), 3);
}

// ---- resources.ts: readTextStyle, readHatch, previewSize, readGradient, imagePixels and embeddedImage (ops 555-560) --

const beBytes16 = (v: number): number[] => [(v >> 8) & 0xff, v & 0xff];
const be32Bytes = (v: number): number[] => [(v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff];
function withDv(length: number, write: (dv: DataView, d: Uint8Array) => void, rng: Rng): Uint8Array {
  const d = new Uint8Array(length);
  for (let i = 0; i < length; i++) d[i] = rng.int(256);
  write(new DataView(d.buffer), d);
  return d;
}
const pickF64 = (rng: Rng): number => rng.pick([0.5, 0.125, 0.0, -1.0, 100, 99.5, NaN, Infinity, 12, 2.25, 0.5e-3, -0]);
function textStyleBytes(rng: Rng): Uint8Array {
  return withDv(rng.pick([0, 50, 100, 101, 120]), (dv, d) => {
    if (d.length >= 0x60) dv.setFloat64(0x58, pickF64(rng), true);
    if (d.length >= 0x63) {
      d[0x62] = rng.int(7);
      d[0x63] = rng.int(5);
    }
    if (d.length >= 0x54) dv.setUint16(0x52, rng.int(65536), true);
  }, rng);
}
function hatchBytes(rng: Rng): Uint8Array {
  const count = rng.pick([0, 1, 2, 3, 5]);
  const length = 0x58 + 60 * count + rng.pick([0, 0, 0, 7, -40]);
  return withDv(Math.max(0, length), (dv, d) => {
    if (d.length >= 0x58) {
      dv.setUint16(0x56, count, true);
      d[0x51] = rng.int(2) === 0 ? 1 : 0;
      dv.setUint16(0x54, rng.int(65536), true);
    }
    for (let i = 0; i < count; i++) {
      const at = 0x58 + 60 * i;
      if (at + 60 > d.length) break;
      for (let k = 0; k < 7; k++) dv.setFloat64(at + 8 * k, rng.int(2) === 0 ? (rng.int(2000) - 1000) / 64 : pickF64(rng), true);
      dv.setUint16(at + 56, rng.int(300), true);
      d[at + 58] = rng.int(256);
    }
  }, rng);
}
function previewBytes(rng: Rng): Uint8Array {
  const desc = rng.pick([0x56, 0x56, 0x60, 0x40]) + (rng.int(5) === 0 ? 0 : 0);
  const payload = rng.int(40);
  const end = 0x94 + desc + payload;
  const total = Math.max(0xea, end + rng.pick([0, 0, 1, -1, 2]));
  return withDv(total, (dv, d) => {
    dv.setUint32(0x7c, rng.int(4000), true);
    dv.setUint32(0x80, rng.int(4000), true);
    dv.setUint32(0x94, desc, true);
    dv.setUint32(0xc0, payload, true);
    const codec = rng.pick(["png ", "jpeg", "gif ", "png "]);
    for (let k = 0; k < 4; k++) d[0x98 + 3 - k] = codec.charCodeAt(k);
  }, rng);
}
function gradientBytes(rng: Rng): Uint8Array {
  const count = rng.pick([0, 1, 2, 3, 4]);
  const length = 0x54 + 24 * count + rng.pick([0, 0, 0, 9]);
  return withDv(length, (dv, d) => {
    if (d.length >= 0x54) dv.setUint16(0x52, count, true);
    for (let i = 0; i < count; i++) {
      const at = 0x54 + 24 * i;
      if (at + 24 > d.length) break;
      dv.setFloat64(at, rng.int(4) === 0 ? pickF64(rng) : rng.int(1000) / 800 - 0.1, true);
      dv.setFloat64(at + 8, rng.int(3) === 0 ? pickF64(rng) : rng.int(1000) / 1000, true);
      for (const k of [16, 18, 20]) dv.setUint16(at + k, rng.int(rng.int(2) === 0 ? 256 : 70000), true);
      dv.setUint16(at + 22, rng.int(140), true);
    }
  }, rng);
}
function jpegBytes(rng: Rng): Uint8Array {
  const out: number[] = [0xff, 0xd8];
  const n = rng.int(4);
  for (let s = 0; s < n; s++) {
    const body = rng.int(12);
    out.push(0xff, rng.pick([0xe0, 0xc4, 0xc8, 0xcc, 0xdb, 0xfe]), ...beBytes16(2 + body));
    for (let k = 0; k < body; k++) out.push(rng.int(256));
  }
  out.push(0xff, rng.pick([0xc0, 0xc2, 0xcf, 0xc4]), ...beBytes16(8), 8, ...beBytes16(rng.int(3000)), ...beBytes16(rng.int(3000)), 3, 1, 0x22, 0);
  return new Uint8Array(out);
}
function imageBytes(rng: Rng): Uint8Array {
  if (rng.int(2) === 0) {
    return new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, ...be32Bytes(rng.int(9000)), ...be32Bytes(rng.int(9000)), 8, 2, 0, 0, 0]);
  }
  return jpegBytes(rng);
}

// the public sample records: every record's data through each reader, and the images they hold
let resourceRecs = 0;
let resourceImages = 0;
for (const file of samples) {
  let roots: Rec[];
  try {
    roots = buildTree(splitRecords(readContainer(new Uint8Array(readFileSync(file))).raw));
  } catch {
    continue;
  }
  for (const r of walk(roots)) {
    const d = r.data;
    resourceRecs++;
    same(555, [d], () => readTextStyle(d), `sample resource ${resourceRecs} text style`);
    same(556, [d], () => readHatch(d), `sample resource ${resourceRecs} hatch`);
    same(557, [d], () => previewSize(d), `sample resource ${resourceRecs} preview size`);
    same(558, [d], () => readGradient(d), `sample resource ${resourceRecs} gradient`);
    same(560, [d], () => embeddedImage(r), `sample resource ${resourceRecs} image`);
    const img = embeddedImage(r);
    if (img) {
      resourceImages++;
      same(559, [img.bytes, img.mime], () => imagePixels(img.bytes, img.mime), `sample resource ${resourceRecs} image pixels`);
    }
  }
}
console.log(`resources: ${resourceRecs} sample records, ${resourceImages} with an image`);

// made-up records of each layout, cut short, damaged, and with signatures put where the scans look
for (let k = 0; k < 2000; k++) {
  const rng = new Rng(0x60000 + k);
  let d = rng.pick([textStyleBytes, hatchBytes, previewBytes, gradientBytes])(rng);
  if (rng.int(4) === 0) d = damage(rng, d);
  same(555, [d], () => readTextStyle(d), `made-up text style ${k}`);
  same(556, [d], () => readHatch(d), `made-up hatch ${k}`);
  same(557, [d], () => previewSize(d), `made-up preview size ${k}`);
  same(558, [d], () => readGradient(d), `made-up gradient ${k}`);
  const withImage = new Uint8Array(d.length + rng.int(60));
  withImage.set(d);
  const img = imageBytes(rng);
  const at = rng.int(Math.max(1, withImage.length - img.length));
  if (rng.int(2) === 0 && at + img.length <= withImage.length) withImage.set(img, at);
  const rec = { type: 0, data: withImage, children: [] } as unknown as Rec;
  same(560, [withImage], () => embeddedImage(rec), `made-up embedded image ${k}`);
  const pixelsOf = rng.int(2) === 0 ? img : withImage;
  const mime = rng.pick(["image/png", "image/jpeg", "image/gif"]);
  same(559, [pixelsOf, mime], () => imagePixels(pixelsOf, mime), `made-up image pixels ${k}`);
}
console.log(`resources: ${compared} comparisons so far`);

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

// the largest public sample: readDataViz over all of its records, one module call over the whole document
{
  const largest = samples.map((f) => ({ f, n: statSync(f).size })).sort((a, b) => b.n - a.n)[0];
  if (largest) {
    const all = [...walk(buildTree(splitRecords(readContainer(new Uint8Array(readFileSync(largest.f))).raw)))];
    const plain = all.map((r) => ({ type: r.type, data: r.data }));
    timeBoth(`readDataViz over ${all.length} records of the largest sample`, () => readDataViz(all), () => wasm.call(544, [plain]), 5);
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
