// Checks vwx.wasm's encode.rs (ops 420 to 467, rust/src/encode_probe.rs) against encode.ts, to the bit. Run from web/:
//   npx tsx packages/vwx/src/vwxEncodeWasm.check.ts </dev/null
// The box, affine and matrix helpers, lift, reheight, translate, the 3D turns, scales and plan boxes, the text and shape
// writers and transformRecord on seeded made-up records (every type they know, sizes and counts that run past the data,
// NaN, infinite, huge and -0 values) with seeded affines and offsets; on corrupt counts (a point, mesh, section or text
// count past its bytes, or one that would run long); and on the records of every VWX_STRIDE-th public sample (default 5;
// VWX_SAMPLES, default ~/Desktop/openvwx-scratch/version-samples/vwx; VWX_STRIDE=1 takes every file, about a minute).
// A mutating operation is compared on its written bytes and its result; an error compares by message. A trap or any
// difference fails (VWX_SHOW=n lists n failures, default 12). Ends with the list forms' timings on the largest public
// sample. `npx tsx scripts/rust.ts check` makes sure vwx.wasm was built from the Rust as it is.

import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import {
  encodeText,
  encodeTextStyle,
  readText,
  writeGeometry,
  transformRecord,
  bareFrame,
  transformBareSolid,
  bodyPlanBox,
  keepsFrame,
  turnInstance3DTs,
  turnPoints3DTs,
  bodySections,
  composeAffine,
  instanceScale,
  isIdentity,
  isSimilarity,
  liftRecord,
  readBBox,
  readFillMapping,
  readInstanceMatrix,
  readInstancePlacement,
  readPluginMatrix,
  reheightRecord,
  transformFillMapping,
  translateRecord,
  writeBBox,
  writeFillMapping,
  writeInstanceMatrix,
  writePlacement,
  planFrame,
  unturnFrame,
  unturnInstance,
  turnFrame3DTs,
  turnBodyPoints,
  turnPoint3D,
  reshapeRecord,
  fitPlanBoxes,
  extrudeScale,
  placeScaledExtrude,
  placeScaledSweep,
  planBounds,
  writeRectFrame,
  moveBodyPoints,
  childrenMoveWith,
  applyAffine,
  MOVABLE,
  MOVABLE_3D,
  TRANSLATABLE,
  TURNABLE,
  BODY_IN_PARENT,
  OWN_FRAME,
  type Turn3D,
} from "./encode.ts";
import type { Affine, BBox, NewShape, Pt } from "./types.ts";
import { readContainer } from "./container.ts";
import { decodeShape, type RectFrame } from "./geometry.ts";
import { buildTree, splitRecords } from "./records.ts";
import { wasm } from "./wasm.ts";

const t0 = performance.now();
await wasm.use(readFileSync(new URL("../vwx.wasm", import.meta.url)));
let failures = 0;
let compared = 0;
let handed = 0;
const shown: string[] = [];

function fail(what: string): void {
  failures++;
  if (shown.length < Number(process.env.VWX_SHOW ?? 12)) shown.push(what);
}

/**
 * The module's result against the TypeScript's, to the bit: a value (or the written bytes and value, {d, r}) by `differ`,
 * an error by its message. `ts` may throw; the module must then throw the same message.
 */
function both(op: number, input: unknown[], ts: () => unknown, label: string, post: (v: unknown) => unknown = (v) => v): void {
  compared++;
  if (compared % 2000 === 0) console.log(`${compared} comparisons, ${((performance.now() - t0) / 1000).toFixed(1)} s, at ${label}`);
  let want: unknown;
  let wantErr: string | undefined;
  try {
    want = ts();
  } catch (e) {
    wantErr = (e as Error).message;
  }
  let rust: unknown;
  let rustErr: string | undefined;
  try {
    rust = wasm.strict(op, input);
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      handed++;
      return;
    }
    rustErr = (e as Error).message;
  }
  if (wantErr !== undefined || rustErr !== undefined) {
    if (wantErr !== rustErr) fail(`${label}: the TypeScript ${wantErr === undefined ? "gave a value" : `threw "${wantErr}"`}, the module ${rustErr === undefined ? "gave a value" : `threw "${rustErr}"`}`);
    return;
  }
  const d = jointDiff(post(rust), want);
  if (d) fail(`${label}: ${d}`);
}

/**
 * Where each 8-byte window of a record is a NaN (at every byte offset: a record's doubles are not all 8-aligned, the 3D
 * box sits at 4 mod 8). A window is a NaN when its exponent is all ones and its mantissa is not zero.
 */
function nanWindows(bytes: Uint8Array): Uint8Array {
  const n = bytes.length;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, n);
  const nan = new Uint8Array(n);
  for (let p = 7; p < n; p++) {
    // the high byte of an f64 with an all-ones exponent: 0x7f or 0xff, then 0xf_ for the exponent's low bits
    if ((bytes[p] & 0x7f) !== 0x7f || (bytes[p - 1] & 0xf0) !== 0xf0) continue;
    const i = p - 7;
    const hi = dv.getUint32(i + 4, true);
    const lo = dv.getUint32(i, true);
    if ((hi & 0x7ff00000) === 0x7ff00000 && ((hi & 0xfffff) !== 0 || lo !== 0)) nan[i] = 1;
  }
  return nan;
}

/**
 * Two records' bytes, both from the same inputs. JavaScript sees every NaN alike, but a NaN's bits come out of an
 * engine's arithmetic its own way (a NaN operand's payload is kept by one engine and not the other, and V8's operand
 * order differs from WebAssembly's), so a NaN's eight bytes are not compared, where both sides have a NaN at that offset.
 * A window that is a NaN on one side only is a difference unless it overlaps a NaN window (either side) at another
 * offset: a NaN's payload changes the bytes it shares with its neighbours, so their NaN-ness can differ with it. Every
 * other byte must match. Returns the first difference, or null.
 */
function jointBytes(a: Uint8Array, b: Uint8Array): string | null {
  if (a.length !== b.length) return `length ${a.length} is not ${b.length}`;
  const n = a.length;
  const na = nanWindows(a);
  const nb = nanWindows(b);
  const cover = new Uint8Array(n);
  for (let i = 0; i < n; i++) if (na[i] || nb[i]) cover.fill(1, i, i + 8);
  for (let i = 0; i + 8 <= n; i++) {
    if (na[i] === nb[i]) continue;
    let explained = false;
    for (let j = Math.max(0, i - 7); j <= Math.min(n - 8, i + 7) && !explained; j++) if (j !== i && (na[j] || nb[j])) explained = true;
    if (!explained) return `a NaN at ${i} on one side only`;
  }
  for (let i = 0; i < n; i++) if (!cover[i] && a[i] !== b[i]) return `d[${i}]: ${a[i]} is not ${b[i]}`;
  return null;
}

/** A value's difference from another's, the records' bytes compared by jointBytes and everything else by `differ`; null when equal. */
function jointDiff(a: unknown, b: unknown, path = ""): string | null {
  if (a instanceof Uint8Array && b instanceof Uint8Array) {
    const d = jointBytes(a, b);
    return d ? `${path}${d}` : null;
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return `${path}: length ${a.length} is not ${b.length}`;
    for (let i = 0; i < a.length; i++) {
      const d = jointDiff(a[i], b[i], `${path}[${i}]`);
      if (d) return d;
    }
    return null;
  }
  if (a !== null && b !== null && typeof a === "object" && typeof b === "object" && !ArrayBuffer.isView(a) && !ArrayBuffer.isView(b)) {
    const ka = Object.keys(a);
    const kb = Object.keys(b);
    if (ka.join(",") !== kb.join(",")) return `${path}: keys ${ka.join(",")} are not ${kb.join(",")}`;
    for (const k of ka) {
      const d = jointDiff((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], `${path}.${k}`);
      if (d) return d;
    }
    return null;
  }
  const d = differ(a, b);
  return d ? `${path}: ${d}` : null;
}

/** A mutating function: the TypeScript on a copy of `d`, the module on `d`; both must give the same written bytes and result. */
function mutates(op: number, input: unknown[], run: (d: Uint8Array) => unknown, label: string): void {
  const bytes = input[0] as Uint8Array;
  both(op, input, () => {
    const d = bytes.slice();
    const r = run(d);
    return { d, r };
  }, label);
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

const SPECIAL = [NaN, Infinity, -Infinity, 0, -0, 1e300, -1e300, 1e-300, 2e300];

/** A coordinate: mostly ordinary, sometimes NaN, infinite, zero, -0, huge or tiny. */
function coord(r: Rng, scale = 100): number {
  if (r.chance(0.05)) return r.pick(SPECIAL);
  if (r.chance(0.3)) return r.int(-6, 6);
  return r.range(-scale, scale);
}

/** A seeded affine: identity, translations, rotations, mirrors, non-uniform scales, huge and NaN entries, general ones. */
function affine(r: Rng): Affine {
  const kind = r.int(0, 9);
  if (kind === 0) return { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
  if (kind === 1) return { a: 1, b: 0, c: 0, d: 1, e: coord(r, 500), f: coord(r, 500) };
  if (kind === 2) {
    const t = r.range(0, 2 * Math.PI);
    return { a: Math.cos(t), b: Math.sin(t), c: -Math.sin(t), d: Math.cos(t), e: coord(r), f: coord(r) };
  }
  if (kind === 3) {
    const t = r.range(0, 2 * Math.PI);
    return { a: Math.cos(t), b: Math.sin(t), c: Math.sin(t), d: -Math.cos(t), e: 0, f: 0 };
  }
  if (kind === 4) return { a: r.range(0.1, 4), b: 0, c: 0, d: r.range(0.1, 4), e: coord(r), f: coord(r) };
  if (kind === 5) return { a: r.pick([1e200, -1e200, 3]), b: 0, c: 0, d: r.range(-2, 2), e: coord(r, 1e6), f: coord(r) };
  if (kind === 6) return { a: 1, b: 0, c: 0, d: 1, e: r.pick([NaN, Infinity]), f: coord(r) };
  if (kind === 7) return { a: 0, b: 0, c: 0, d: 0, e: 0, f: 0 };
  return { a: coord(r, 3), b: coord(r, 3), c: coord(r, 3), d: coord(r, 3), e: coord(r), f: coord(r) };
}

const TYPES = [2, 3, 4, 5, 6, 9, 10, 11, 13, 14, 15, 17, 21, 24, 25, 34, 38, 40, 56, 63, 68, 71, 81, 84, 86, 114, 121, 122, 0, 1, 99, 255];

/** A made-up record of `type`: random bytes, planted counts and coordinates the functions read. */
function record(r: Rng, type: number): Uint8Array {
  const size = r.pick([0, 0x20, 0x50, 0x68, 0x78, 0x8e, 0x90, 0xa4, 0xc0, 0xd0, 0xf8, 0x100, 0x126, 0x140, 0x190, 0x200, r.int(0, 700)]);
  const d = new Uint8Array(size);
  for (let i = 0; i < size; i++) d[i] = r.int(0, 255);
  if (size > 0x19) d[0x19] = r.chance(0.5) ? type : d[0x19];
  // counts a record reads: small, zero, past the data
  for (const at of [0x8e, 0xd0, 0xf6]) {
    if (at + 4 <= size && r.chance(0.5)) new DataView(d.buffer).setUint16(at, r.pick([0, 1, 2, 3, 5, 40, 400, 65535]), true);
  }
  if (size >= 0x5a + 96 && r.chance(0.5)) {
    // body sections: count, end offset and (id, offset) slots
    const dv = new DataView(d.buffer);
    dv.setUint16(0x5a, r.int(0, 15), true);
    dv.setUint32(0x5c, r.pick([0, 4, 0x40, 0x100]), true);
    for (let i = 1; i <= 15; i++) {
      dv.setUint16(0x5a + 6 * i, r.pick([0, 1, 0xffff, 2]), true);
      dv.setUint32(0x5a + 6 * i + 2, r.pick([0, 0x10, 0x40, 0x90]), true);
    }
  }
  // planted f64 values at 8-byte steps, most of them coordinates
  const dv = new DataView(d.buffer);
  const planted = r.int(0, 24);
  for (let i = 0; i < planted && size >= 8; i++) {
    const at = r.int(0, size - 8);
    dv.setFloat64(at, r.chance(0.2) ? r.pick(SPECIAL) : coord(r, 300), true);
  }
  // the 3D box and the frame's rows are often the identity or a turn
  if (size >= 0x114 + 24 && r.chance(0.5)) {
    const rows = [1, 0, 0, 0, 1, 0, 0, 0, 1];
    rows.forEach((v, i) => dv.setFloat64(0xcc + 8 * i, v, true));
  }
  return d;
}


/** The lifts, reheights and translations for one record of `type`. */
function moveRecord(d: Uint8Array, type: number, r: Rng, label: string): void {
  mutates(423, [d, type, 12.5, false], (x) => void liftRecord(x, type, 12.5), `${label} lift`);
  mutates(423, [d, type, -3, true], (x) => void liftRecord(x, type, -3, true), `${label} lift bare`);
  const z = r.pick([0, 1]);
  const c = coord(r), b = coord(r), k = r.pick([1, 0.5, -2, 1e-3]);
  if (z === 0) {
    mutates(424, [d, type, [0]], (x) => reheightRecord(x, type, (v) => v), `${label} reheight identity`);
  } else {
    mutates(424, [d, type, [1, c, b, k]], (x) => reheightRecord(x, type, (v) => c + (v - b) * k), `${label} reheight linear`);
  }
  const dx = coord(r), dy = coord(r);
  mutates(425, [d, type, dx, dy], (x) => translateRecord(x, type, dx, dy), `${label} translate`);
}

// ---- the records --------------------------------------------------------------------------------------------------

// a symbol instance's scale by its kind: none, symmetric (the first factor for every axis, whatever the
// other two say), asymmetric (each its own)
for (const [kind, want] of [[0, [1, 1, 1]], [1, [1, 1, 1]], [2, [0.0254, 0.0254, 0.0254]], [3, [0.0254, 1, 2]]] as const) {
  const d = new Uint8Array(0x120);
  const dv = new DataView(d.buffer);
  dv.setUint16(0xfe, kind, true);
  [0.0254, 1, 2].forEach((v, i) => dv.setFloat64(0x100 + 8 * i, v, true));
  assert.deepEqual(instanceScale(d), want, `scale kind ${kind}`);
  both(427, [d], () => instanceScale(d), `scale kind ${kind}`);
}

const made = new Rng(1);
const MADE = Math.max(50, Math.round(1500 * Number(process.env.VWX_ROUNDS ?? 1)));
for (let n = 0; n < MADE; n++) {
  const type = made.chance(0.8) ? made.pick(TYPES) : made.int(0, 130);
  const d = record(made, type);
  const label = `made-up type ${type} #${n}`;
  // readBBox, both offsets
  both(420, [d], () => readBBox(d), `${label} readBBox`);
  both(420, [d, 0x8c], () => readBBox(d, 0x8c), `${label} readBBox at 0x8c`);
  // writeBBox
  const b: BBox = { x0: coord(made), y0: coord(made), x1: coord(made), y1: coord(made) };
  mutates(421, [d, b], (x) => writeBBox(x, b), `${label} writeBBox`);
  // planFrame for the types that have a frame
  both(422, [d, type], () => planFrame(d, type), `${label} planFrame`);
  // the matrices
  both(426, [d], () => readInstanceMatrix(d), `${label} readInstanceMatrix`);
  both(427, [d], () => instanceScale(d), `${label} instanceScale`);
  both(428, [d], () => readInstancePlacement(d), `${label} readInstancePlacement`);
  both(429, [d], () => readPluginMatrix(d), `${label} readPluginMatrix`);
  const m = affine(made);
  mutates(430, [d, m], (x) => writeInstanceMatrix(x, m), `${label} writeInstanceMatrix`);
  const at: Pt = { x: coord(made), y: coord(made) };
  mutates(431, [d, at], (x) => writePlacement(x, at), `${label} writePlacement`);
  both(432, [m], () => isSimilarity(m), `${label} isSimilarity`);
  both(433, [d], () => readFillMapping(d), `${label} readFillMapping`);
  const pts: Pt[] = [0, 1, 2].map(() => ({ x: coord(made), y: coord(made) }));
  const shape = made.chance(0.5) ? made.int(0, 65535) : undefined;
  mutates(434, [d, pts, shape], (x) => writeFillMapping(x, pts, shape), `${label} writeFillMapping`);
  mutates(435, [d, m], (x) => transformFillMapping(x, m), `${label} transformFillMapping`);
  both(436, [m], () => isIdentity(m), `${label} isIdentity`);
  // moves: the record through a seeded move
  moveRecord(d, type, made, label);
}

// the matrices' compositions and the affine helpers on seeded pairs (affine.rs; ops 4 and 5 are vwx's own)
const pairs = new Rng(2);
for (let n = 0; n < 200; n++) {
  const m = affine(pairs);
  const q = affine(pairs);
  both(5, [m, q], () => composeAffine(m, q), `compose #${n}`);
}

// ---- the public samples -------------------------------------------------------------------------------------------

function walkDir(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walkDir(p));
    else if (/\.(vwx|sta)$/i.test(name)) out.push(p);
  }
  return out;
}

const dir = process.env.VWX_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/vwx");
const stride = Math.max(1, Number(process.env.VWX_STRIDE ?? 5));
const files = walkDir(dir).filter((_, i) => i % stride === 0);
let sampleRecords = 0;
for (const file of files) {
  const bytes = new Uint8Array(readFileSync(file));
  let recs;
  try {
    recs = splitRecords(readContainer(bytes).raw);
  } catch {
    continue;
  }
  buildTree(recs);
  // every record's own box, frame and matrices, and a seeded move of each
  const sr = new Rng(recs.length + 7);
  for (const rec of recs) {
    sampleRecords++;
    const label = `${file.split("/").pop()} record ${rec.index} type ${rec.type}`;
    const d = rec.data;
    both(420, [d], () => readBBox(d), `${label} readBBox`);
    both(422, [d, rec.type], () => planFrame(d, rec.type), `${label} planFrame`);
    both(426, [d], () => readInstanceMatrix(d), `${label} readInstanceMatrix`);
    both(429, [d], () => readPluginMatrix(d), `${label} readPluginMatrix`);
    both(433, [d], () => readFillMapping(d), `${label} readFillMapping`);
    if (sr.chance(0.5)) moveRecord(d, rec.type, sr, label);
    const m = affine(sr);
    mutates(425, [d, rec.type, 3.5, -7.25], (x) => translateRecord(x, rec.type, 3.5, -7.25), `${label} translate fixed`);
    void m;
  }
  void bodySections;
  void isIdentity;
}
console.log(`public samples: ${files.length} files, ${sampleRecords} records`);


// ---- text and shapes: encodeText, encodeTextStyle, readText, writeGeometry (ops 440 to 443) -----------------------

/** A string's UTF-16 units as bytes (the probe takes the text this way: a string may hold a lone surrogate). */
function utf16Bytes(text: string): Uint8Array {
  const out = new Uint8Array(text.length * 2);
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    out[2 * i] = c & 0xff;
    out[2 * i + 1] = c >>> 8;
  }
  return out;
}

/** Like `both`, with NaN payloads canonicalised on both sides (for the bytes of a written text or shape). */
function bytesBoth(op: number, input: unknown[], ts: () => Uint8Array, label: string): void {
  both(op, input, ts, label);
}

const TEXT_PARTS = [
  "", "A", "Cable Count: 1", "line one\r\nline two\nline three\rfour", "\n", "\r\n\r\n", " \t", "ÀÉÎõü", "Ωμέγα", "Привет",
  "שלום", "مرحبا", "नमस्ते", "こんにちは", "カタカナ", "漢字テキスト", "한국어", "ｈａｌｆ ｗｉｄｔｈ", "emoji 😀🎉", "\uD800lone", "tail\uDC00",
  "iiiii lllll WWWWW @@@", "(-[1.0]/`'|)", "a".repeat(300), "b\r".repeat(40),
];

function randomText(r: Rng): string {
  if (r.chance(0.5)) return r.pick(TEXT_PARTS);
  let s = "";
  const n = r.int(0, 12);
  for (let i = 0; i < n; i++) s += r.pick(TEXT_PARTS).slice(0, r.int(0, 6));
  return s;
}

/** A made-up text style, with the optional fields set or left out. */
function textStyle(r: Rng): Parameters<typeof encodeTextStyle>[1] {
  const opt = <T,>(v: T, p = 0.5): T | undefined => (r.chance(p) ? v : undefined);
  return {
    size: opt(r.pick([0, -1, NaN, 0.5, 2, 12, 1e6, Infinity, 3.7])),
    hAlign: opt(r.pick([1, 2, 3, 0, 4, 2.5])),
    vAlign: opt(r.pick([1, 2, 3, 4, 5, 6])),
    angle: opt(r.pick([0, 45, -90, 360, NaN, 1e6, 12.5])),
    textStyle: opt(r.pick([0, 3, -2, -1, 1.5, NaN, 7])),
    bold: opt(r.chance(0.5)),
    italic: opt(r.chance(0.5)),
    underline: opt(r.chance(0.5)),
  } as Parameters<typeof encodeTextStyle>[1];
}

/** A made-up new shape of every kind, with the values the TypeScript checks (finite, counts, kinds, optional fields). */
function newShape(r: Rng): NewShape {
  const pt = (): Pt => ({ x: coord(r), y: coord(r) });
  const kinds = ["line", "rect", "roundrect", "polygon", "polyline", "arc", "text", "locus", "light", "image"] as const;
  const kind = r.pick(kinds);
  const sel = <T,>(v: T, p = 0.5): T | undefined => (r.chance(p) ? v : undefined);
  switch (kind) {
    case "line":
      return { kind, a: pt(), b: pt() };
    case "rect":
      return { kind, x0: coord(r), y0: coord(r), x1: coord(r), y1: coord(r) };
    case "roundrect":
      return { kind, x0: coord(r), y0: coord(r), x1: coord(r), y1: coord(r), rx: coord(r, 20), ry: coord(r, 20) };
    case "polygon": {
      const n = r.pick([0, 1, 2, 3, 3, 4, 7]);
      return { kind, points: Array.from({ length: n }, pt), closed: r.chance(0.5) };
    }
    case "polyline": {
      const n = r.pick([0, 1, 2, 3, 4, 6]);
      const vocab = ["corner", "bezier", "cubic", "arc", "through", "zzz"] as const;
      return {
        kind,
        points: Array.from({ length: n }, pt),
        closed: r.chance(0.4),
        smooth: sel(r.chance(0.3)),
        vertices: sel(Array.from({ length: n }, () => r.pick(vocab) as never), 0.5),
        radii: sel(Array.from({ length: n }, () => r.pick([0, 1, 2.5, -3, NaN])), 0.4),
        hidden: sel(Array.from({ length: r.int(0, 3) }, () => r.pick([0, 1, 2, 9, 1.5])), 0.4),
      };
    }
    case "arc":
      return {
        kind,
        center: pt(),
        radius: r.pick([3, 10, -4, 0, NaN, 1e-3, 40]),
        radiusY: sel(r.pick([2, 7, -1, 0, NaN])),
        startAngle: r.pick([0, 45, 90, -30, 720, NaN, 179.5]),
        sweepAngle: r.pick([90, 360, -360, 400, -800, 0, 33.3]),
      };
    case "text":
      return {
        kind,
        at: pt(),
        text: randomText(r),
        height: r.pick([12, 3.5, 0, -2, NaN, 1]),
        hAlign: sel(r.pick([1, 2, 3, 4])),
        vAlign: sel(r.pick([1, 3, 5, 6])),
        angle: sel(r.pick([0, 30, -45, NaN, 90])),
      };
    case "locus":
      return { kind, at: pt() };
    case "light":
      return {
        kind,
        at: pt(),
        z: r.pick([0, 3000, -12.5, NaN, 500]),
        light: r.pick(["point", "spot", "directional", "lamp"]) as never,
        direction: sel(r.pick([[0, 0, -1], [1, 2, 3], [0, 0, 0], [NaN, 0, 0], [-1, 0, 1]] as [number, number, number][]), 0.5),
      };
    case "image": {
      const n = r.pick([0, 1, 7, 64, 1001]);
      const bytes = new Uint8Array(n);
      for (let i = 0; i < n; i++) bytes[i] = r.int(0, 255);
      return {
        kind,
        x0: coord(r),
        y0: coord(r),
        x1: coord(r),
        y1: coord(r),
        bytes,
        mime: r.pick(["image/png", "image/jpeg"]),
        width: r.pick([1, 1.5, 640, 0, NaN, 1e10, 0.4]),
        height: r.pick([480, 2.5, 0, NaN, 1]),
      };
    }
  }
}

/** The shape as the probe takes it: a text's string as its UTF-16 bytes. */
function forWasm(s: NewShape): unknown {
  return s.kind === "text" ? { ...s, text: utf16Bytes(s.text) } : s;
}

const TEXT_RECORDS = new Rng(9);
const TEXT_ROUNDS = Math.max(50, Math.round(600 * Number(process.env.VWX_ROUNDS ?? 1)));
for (let n = 0; n < TEXT_ROUNDS; n++) {
  // a template: a made-up text record (type 10 most often), or any record
  const template = record(TEXT_RECORDS, TEXT_RECORDS.chance(0.6) ? 10 : TEXT_RECORDS.pick(TYPES));
  const label = `text #${n}`;
  const text = randomText(TEXT_RECORDS);
  const at: Pt = { x: coord(TEXT_RECORDS), y: coord(TEXT_RECORDS) };
  const size = TEXT_RECORDS.chance(0.5) ? TEXT_RECORDS.pick([12, 0, -3, NaN, 2.5]) : undefined;
  // the same arguments to both: one draw for the origin
  const atArg = TEXT_RECORDS.chance(0.7) ? at : undefined;
  bytesBoth(440, [template, utf16Bytes(text), atArg, size], () => encodeText(template, text, atArg, size), `${label} encodeText`);
  both(443, [template], () => readText(template), `${label} readText`);
  const style = textStyle(TEXT_RECORDS);
  const face = TEXT_RECORDS.chance(0.4) ? { index: TEXT_RECORDS.int(0, 9), narrow: TEXT_RECORDS.chance(0.3), wasNarrow: TEXT_RECORDS.chance(0.3) } : undefined;
  bytesBoth(441, [template, style, face], () => encodeTextStyle(template, style, face), `${label} encodeTextStyle`);
}

const SHAPES = new Rng(11);
const SHAPE_ROUNDS = Math.max(50, Math.round(800 * Number(process.env.VWX_ROUNDS ?? 1)));
for (let n = 0; n < SHAPE_ROUNDS; n++) {
  const shape = newShape(SHAPES);
  const template = record(SHAPES, SHAPES.pick(TYPES));
  bytesBoth(442, [template, forWasm(shape)], () => writeGeometry(template, shape), `shape #${n} ${shape.kind}`);
}

/** The record's decoded shape; undefined when decodeShape throws (a record too short for its own fields: none to write). */
function shapeOf(rec: { data: Uint8Array; type: number; index: number }): ReturnType<typeof decodeShape> {
  try {
    return decodeShape(rec as never);
  } catch {
    return null;
  }
}

/** The shape writeGeometry takes back for a decoded shape (a line, polygon, polyline, arc or text), or undefined for the rest. */
function newShapeOf(shape: NonNullable<ReturnType<typeof decodeShape>>): NewShape | undefined {
  if (shape.kind === "line" && shape.points.length >= 2) return { kind: "line", a: shape.points[0], b: shape.points[1] };
  if (shape.kind === "polygon") return { kind: "polygon", points: shape.points, closed: shape.closed };
  if (shape.kind === "polyline")
    return {
      kind: "polyline",
      points: shape.points,
      closed: shape.closed,
      vertices: shape.vertices?.map((v) => v.kind),
      radii: shape.vertices?.map((v) => v.radius),
      hidden: shape.hidden,
    };
  if (shape.kind === "arc" && shape.center && shape.rx !== undefined && shape.startAngle !== undefined && shape.sweepAngle !== undefined)
    return { kind: "arc", center: shape.center, radius: shape.rx, radiusY: shape.ry, startAngle: shape.startAngle, sweepAngle: shape.sweepAngle };
  if (shape.kind === "text" && shape.anchor && shape.text !== undefined)
    return { kind: "text", at: shape.anchor, text: shape.text, height: shape.textSize ?? 1, hAlign: shape.hAlign, vAlign: shape.vAlign, angle: shape.textAngle };
  return undefined;
}

// the public samples' text records (new text and styles) and their shapes (writeGeometry on what decodeShape reads)
let sampleTexts = 0;
let sampleShapes = 0;
for (const file of files) {
  const bytes = new Uint8Array(readFileSync(file));
  let recs;
  try {
    recs = splitRecords(readContainer(bytes).raw);
  } catch {
    continue;
  }
  buildTree(recs);
  const sr = new Rng(recs.length + 3);
  for (const rec of recs) {
    const label = `${file.split("/").pop()} record ${rec.index} type ${rec.type}`;
    const d = rec.data;
    both(443, [d], () => readText(d), `${label} readText`);
    if (rec.type === 10) {
      sampleTexts++;
      const text = randomText(sr);
      const size = sr.chance(0.5) ? sr.pick([12, 3, 0]) : undefined;
      const atArg = sr.chance(0.5) ? { x: coord(sr), y: coord(sr) } : undefined;
      bytesBoth(440, [d, utf16Bytes(text), atArg, size], () => encodeText(d, text, atArg, size), `${label} encodeText`);
      const style = textStyle(sr);
      bytesBoth(441, [d, style, undefined], () => encodeTextStyle(d, style), `${label} encodeTextStyle`);
    }
    const shape = shapeOf(rec);
    if (!shape) continue;
    const next = newShapeOf(shape);
    if (next) {
      sampleShapes++;
      const shapeNow = next;
      bytesBoth(442, [d, forWasm(shapeNow)], () => writeGeometry(d, shapeNow), `${label} writeGeometry ${shapeNow.kind}`);
    }
  }
}
console.log(`public samples' texts: ${sampleTexts}, shapes written: ${sampleShapes}`);

// ---- transforms: transformRecord, bareFrame, transformBareSolid, bodyPlanBox, keepsFrame, turnInstance3DTs, turnPoints3DTs (ops 444 to 450)

/** A turn (or a mirror, or a skew, for the refusals) as the probe takes it: rows and a centre. */
function turn3d(r: Rng): { rows: number[][]; centre: number[] } {
  const k = r.pick([0, 1, 2, 3]);
  const th = r.pick([0, Math.PI / 2, Math.PI, 0.3, -1.1, 2.7]);
  const c = Math.cos(th);
  const s = Math.sin(th);
  let rows: number[][] = [
    [c, -s, 0],
    [s, c, 0],
    [0, 0, 1],
  ];
  if (k === 1) rows = [[c, s, 0], [-s, c, 0], [0, 0, 1]];
  if (k === 2) rows = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  if (k === 3) rows = [[1, 0, 0], [0, -1, 0], [0, 0, 1]];
  return { rows, centre: [coord(r), coord(r), coord(r)] };
}

const XFORM = new Rng(21);
const XFORM_ROUNDS = Math.max(50, Math.round(500 * Number(process.env.VWX_ROUNDS ?? 1)));
for (let n = 0; n < XFORM_ROUNDS; n++) {
  const type = XFORM.pick(TYPES);
  const d = record(XFORM, type);
  const m = XFORM.chance(0.2) ? { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 } : affine(XFORM);
  const label = `xform #${n} type ${type}`;
  // transformRecord throws the same message as the TypeScript for flattening and unknown types
  both(444, [d, type, m], () => nullableBytes(transformRecord(d, type, m)), label, (v) => nullableBytes(v as Uint8Array | null));
  both(445, [d], () => bareFrame(d), `${label} bareFrame`);
  both(446, [d, m], () => nullableBytes(transformBareSolid(d, m)), `${label} transformBareSolid`, (v) => nullableBytes(v as Uint8Array | null));
  both(447, [d], () => bodyPlanBox(d), `${label} bodyPlanBox`);
  both(448, [m], () => keepsFrame(m), `${label} keepsFrame`);
  const t = turn3d(XFORM);
  mutates(449, [d, t], (x) => turnInstance3DTs(x, t), `${label} turnInstance3DTs`);
  mutates(450, [d, type, t], (x) => turnPoints3DTs(x, type, t), `${label} turnPoints3DTs`);
}

/** A record result or null, its bytes canonicalised (the TypeScript side; the module's side goes through the same). */
function nullableBytes(v: Uint8Array | null): Uint8Array | null {
  return v;
}

// the public samples through every kind of transform: the identity, moves, turns, mirrors, scales and skews
const SAMPLE_XFORM = new Rng(31);
let sampleTransforms = 0;
for (const file of files) {
  const bytes = new Uint8Array(readFileSync(file));
  let recs;
  try {
    recs = splitRecords(readContainer(bytes).raw);
  } catch {
    continue;
  }
  buildTree(recs);
  for (const rec of recs) {
    const label = `${file.split("/").pop()} record ${rec.index} type ${rec.type}`;
    const d = rec.data;
    for (const m of [
      { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 },
      { a: 1, b: 0, c: 0, d: 1, e: coord(SAMPLE_XFORM, 1000), f: coord(SAMPLE_XFORM, 1000) },
      { a: 0, b: 1, c: 1, d: 0, e: 0, f: 0 },
      { a: -1, b: 0, c: 0, d: 1, e: 0, f: 0 },
      affine(SAMPLE_XFORM),
    ]) {
      sampleTransforms++;
      both(444, [d, rec.type, m], () => nullableBytes(transformRecord(d, rec.type, m)), `${label} transformRecord`, (v) => nullableBytes(v as Uint8Array | null));
    }
    both(447, [d], () => bodyPlanBox(d), `${label} bodyPlanBox`);
  }
}
console.log(`public samples' transforms: ${sampleTransforms}`);


// ---- the 3D turns, scales, plan boxes and type sets (ops 451 to 465) -------------------------------------------------

/** A made-up point list in 3D (x, y, z) as the probe takes it. */
function pts3(r: Rng): number[][] {
  return Array.from({ length: r.int(0, 4) }, () => [coord(r), coord(r), coord(r)]);
}

/** A made-up point map for reshapeRecord, of the kinds its callers pass: the identity, an affine, a mitre's cut. */
type MapSpec = { kind: 0 } | { kind: 1; m: Affine } | { kind: 2; s: Pt; u: Pt; length: number; end: boolean; k: number };

function mapSpec(r: Rng): MapSpec {
  const kind = r.int(0, 2);
  if (kind === 0) return { kind: 0 };
  if (kind === 1) return { kind: 1, m: affine(r) };
  const t = r.range(0, 2 * Math.PI);
  const u = r.chance(0.8) ? { x: Math.cos(t), y: Math.sin(t) } : { x: coord(r, 2), y: coord(r, 2) };
  return { kind: 2, s: { x: coord(r), y: coord(r) }, u, length: coord(r, 300), end: r.chance(0.5), k: r.pick([0, 0.5, -1, 2, 1e-3, NaN]) };
}

/** The TypeScript's point map for a spec: edit.ts's identity, probe and cut callbacks, written out as the probe does them. */
function mapFn(spec: MapSpec): (q: Pt) => Pt {
  if (spec.kind === 0) return (q) => q;
  if (spec.kind === 1) return (q) => applyAffine(spec.m, q);
  const { s, u, length, end, k } = spec;
  return (q) => {
    const along = (q.x - s.x) * u.x + (q.y - s.y) * u.y;
    if (end !== along > length / 2) return q;
    const shift = k * ((q.y - s.y) * u.x - (q.x - s.x) * u.y);
    return { x: q.x + u.x * shift, y: q.y + u.y * shift };
  };
}

/** unturnFrame's or turnFrame3DTs's move, or a turn, applied to a body's points (mode 0 a turn, 1 unturnFrame, 2 turnFrame3DTs), as edit.ts does. */
function bodyTurn(d: Uint8Array, mode: number, t: Turn3D, frame: Uint8Array): void {
  if (mode === 0) {
    turnBodyPoints(d, (p) => turnPoint3D(t, p));
    return;
  }
  const f = mode === 1 ? unturnFrame(frame.slice()) : turnFrame3DTs(frame.slice(), t);
  if (f) turnBodyPoints(d, f);
}

/** bodySections as the probe gives it: [id, start, end] in the Map's order, or null. */
function sectionList(d: Uint8Array): number[][] | null {
  const m = bodySections(d);
  return m === null ? null : [...m].map(([id, [s, e]]) => [id, s, e]);
}

/** Every probe of this part on one record of `type`, with arguments drawn from r. */
function turnsOn(d: Uint8Array, type: number, r: Rng, label: string): void {
  const pts = pts3(r);
  mutates(451, [d, pts], (x) => {
    const f = unturnFrame(x);
    return f ? pts.map((p) => f(p)) : null;
  }, `${label} unturnFrame`);
  mutates(452, [d], (x) => unturnInstance(x), `${label} unturnInstance`);
  const t = turn3d(r);
  mutates(453, [d, t, pts], (x) => {
    const f = turnFrame3DTs(x, t);
    return f ? pts.map((p) => f(p)) : null;
  }, `${label} turnFrame3DTs`);
  const mode = r.int(0, 2);
  mutates(454, [d, mode, t, d], (x) => bodyTurn(x, mode, t, d), `${label} turnBodyPoints mode ${mode}`);
  const map = mapSpec(r);
  both(455, [d, type, map], () => nullableBytes(reshapeRecord(d, type, mapFn(map))), `${label} reshapeRecord ${map.kind}`, (v) => nullableBytes(v as Uint8Array | null));
  const b: BBox = { x0: coord(r), y0: coord(r), x1: coord(r), y1: coord(r) };
  mutates(456, [d, b], (x) => fitPlanBoxes(x, b), `${label} fitPlanBoxes`);
  const m = affine(r);
  both(457, [d, m], () => extrudeScale(d, m), `${label} extrudeScale`);
  const profile: BBox = { x0: coord(r), y0: coord(r), x1: coord(r), y1: coord(r) };
  const h = coord(r);
  mutates(458, [d, m, profile, h], (x) => placeScaledExtrude(x, m, profile, h), `${label} placeScaledExtrude`);
  const across = coord(r);
  const along = coord(r);
  mutates(459, [d, m, across, along], (x) => placeScaledSweep(x, m, across, along), `${label} placeScaledSweep`);
  both(460, [d, type], () => planBounds(d, type), `${label} planBounds`);
  const frame: RectFrame = { o: { x: coord(r), y: coord(r) }, u: { x: coord(r), y: coord(r) }, w: coord(r), h: coord(r) };
  mutates(461, [d, frame], (x) => writeRectFrame(x, frame), `${label} writeRectFrame`);
  both(462, [d], () => sectionList(d), `${label} bodySections`);
  const dz = r.chance(0.5) ? 0 : coord(r);
  mutates(463, [d, m, dz], (x) => moveBodyPoints(x, m, dz), `${label} moveBodyPoints`);
}

// the made-up records through every probe of this part
const TURNS = new Rng(41);
for (const type of TYPES) {
  for (let n = 0; n < 6; n++) turnsOn(record(TURNS, type), type, TURNS, `turns type ${type} #${n}`);
}

// the public samples through them too (each record's own frame, body and plan box, with the turns drawn for it)
const SAMPLE_TURNS = new Rng(43);
let sampleTurns = 0;
for (const file of files) {
  const bytes = new Uint8Array(readFileSync(file));
  let recs;
  try {
    recs = splitRecords(readContainer(bytes).raw);
  } catch {
    continue;
  }
  buildTree(recs);
  for (const rec of recs) {
    sampleTurns++;
    turnsOn(rec.data, rec.type, SAMPLE_TURNS, `${file.split("/").pop()} record ${rec.index} type ${rec.type} turns`);
  }
}
console.log(`public samples' 3D turns: ${sampleTurns} records`);

// the type sets, whole, and childrenMoveWith on every type number
const SETS: [string, ReadonlySet<number>][] = [
  ["OWN_FRAME", OWN_FRAME],
  ["MOVABLE_3D", MOVABLE_3D],
  ["MOVABLE", MOVABLE],
  ["TRANSLATABLE", TRANSLATABLE],
  ["TURNABLE", TURNABLE],
  ["BODY_IN_PARENT", BODY_IN_PARENT],
];
for (const [name, set] of SETS) both(464, [name], () => [...set].sort((a, b) => a - b), `type set ${name}`);
for (let t = 0; t <= 300; t++) both(465, [t], () => childrenMoveWith(t), `childrenMoveWith ${t}`);

// ---- corrupt counts (rule 8): records whose counts run past their bytes, or would run long, in both languages --------

/** A record of `len` seeded bytes with its type at 0x19, and `set` applied to its DataView. */
function sized(len: number, type: number, seed: number, set: (dv: DataView) => void = () => {}): Uint8Array {
  const r = new Rng(seed);
  const d = new Uint8Array(len);
  for (let i = 0; i < len; i++) d[i] = r.int(0, 255);
  if (len > 0x19) d[0x19] = type;
  set(new DataView(d.buffer));
  return d;
}

const CORRUPT: [string, number, Uint8Array][] = [
  // a 3D polygon's count (u16 at 0xd0) past its bytes, and at the most its bytes can hold
  ["poly count 65535 in 256 bytes", 25, sized(0x100, 25, 1, (dv) => dv.setUint16(0xd0, 0xffff, true))],
  ["poly count 60000 in 1.4 MB", 25, sized(0xd2 + 24 * 60000, 25, 2, (dv) => dv.setUint16(0xd0, 60000, true))],
  ["poly count 65535 with 65535 points", 25, sized(0xd2 + 24 * 65535, 25, 3, (dv) => dv.setUint16(0xd0, 65535, true))],
  ["poly count 65535, one point short", 25, sized(0xd2 + 24 * 65535 - 24, 25, 4, (dv) => dv.setUint16(0xd0, 65535, true))],
  // a mesh's count (u32 at 0xd0): 4 billion, 268 million, and 3000 that fit
  ["mesh count 4294967295 in 512 bytes", 40, sized(0x200, 40, 5, (dv) => dv.setUint32(0xd0, 0xffffffff, true))],
  ["mesh count 268435455 in 512 bytes", 40, sized(0x200, 40, 6, (dv) => dv.setUint32(0xd0, 0x0fffffff, true))],
  ["mesh count 3000 with its points", 40, sized(0xd4 + 28 * 3000, 40, 7, (dv) => dv.setUint32(0xd0, 3000, true))],
  // a body's sections: a section starting past the record, one whose range runs off the end, an end past the record, and
  // a section starting far out with the next one far out too
  ["body section past the record", 114, sized(0x400, 114, 8, (dv) => {
    dv.setUint16(0x5a, 2, true);
    dv.setUint32(0x5c, 0x3a0, true);
    dv.setUint16(0x60, 0, true);
    dv.setUint32(0x62, 0x7fff0000, true);
    dv.setUint16(0x68, 1, true);
    dv.setUint32(0x6a, 0x10, true);
  })],
  ["body points run off the end", 114, sized(0x400, 114, 9, (dv) => {
    dv.setUint16(0x5a, 2, true);
    dv.setUint32(0x5c, 0x3a0, true);
    dv.setUint16(0x60, 0, true);
    dv.setUint32(0x62, 0x20, true);
    dv.setUint16(0x68, 1, true);
    dv.setUint32(0x6a, 0x7ff00000, true);
  })],
  ["body end past the record", 114, sized(0x400, 114, 10, (dv) => {
    dv.setUint16(0x5a, 1, true);
    dv.setUint32(0x5c, 0x7fffffff, true);
    dv.setUint16(0x60, 0, true);
    dv.setUint32(0x62, 0x20, true);
  })],
  ["body with 15 sections, all far out", 114, sized(0x400, 114, 11, (dv) => {
    dv.setUint16(0x5a, 15, true);
    dv.setUint32(0x5c, 0x3c0, true);
    for (let i = 1; i <= 15; i++) {
      dv.setUint16(0x5a + 6 * i, i, true);
      dv.setUint32(0x5a + 6 * i + 2, 0x7ff00000 + 0x100 * i, true);
    }
  })],
  // reshape's entry count (u16 at 0x8e): 65535 entries of 16 bytes that are all there (a legitimate read), and a short record
  ["reshape 5 count 65535 in 512 bytes", 5, sized(0x200, 5, 12, (dv) => dv.setUint16(0x8e, 65535, true))],
  ["reshape 5 count 65535, all there", 5, sized(0x90 + 16 * 65535, 5, 13, (dv) => dv.setUint16(0x8e, 65535, true))],
  ["reshape 21 count 65535 in 512 bytes", 21, sized(0x200, 21, 14, (dv) => dv.setUint16(0x8e, 65535, true))],
  // the text count (u16 at 0xf6) past the record, at its edge and within it
  ["text count 65535 in 256 bytes", 10, sized(0x100, 10, 15, (dv) => dv.setUint16(0xf6, 0xffff, true))],
  ["text count 129 in 256 bytes", 10, sized(0x100, 10, 16, (dv) => dv.setUint16(0xf6, 129, true))],
  ["text count 128 in 256 bytes", 10, sized(0x100, 10, 17, (dv) => dv.setUint16(0xf6, 128, true))],
  ["text count 0 in 256 bytes", 10, sized(0x100, 10, 18, (dv) => dv.setUint16(0xf6, 0, true))],
  // a record too short to hold its count: the u16 read at 0xf6 runs past it first (both sides throw)
  ["text in 14 bytes", 10, sized(0x0e, 10, 19)],
];
for (const [label, type, d] of CORRUPT) {
  const r = new Rng(d.length + type);
  both(443, [d], () => readText(d), `${label} readText`);
  turnsOn(d, type, r, `${label}`);
  both(444, [d, type, { a: 1, b: 0, c: 0, d: 1, e: 3, f: -2 }], () => nullableBytes(transformRecord(d, type, { a: 1, b: 0, c: 0, d: 1, e: 3, f: -2 })), `${label} transformRecord`, (v) => nullableBytes(v as Uint8Array | null));
  both(447, [d], () => bodyPlanBox(d), `${label} bodyPlanBox`);
}
console.log(`corrupt counts: ${CORRUPT.length} records`);

// ---- the list forms, timed (ops 466 and 467): every record of the largest public sample in one module call each -------

/** The best of `n` runs of `fn` in milliseconds, after one warm-up run. */
function bestMs(n: number, fn: () => unknown): number {
  fn();
  let best = Infinity;
  for (let i = 0; i < n; i++) {
    const t = performance.now();
    fn();
    best = Math.min(best, performance.now() - t);
  }
  return best;
}

const biggest = walkDir(dir)
  .map((f) => ({ f, size: statSync(f).size }))
  .sort((a, b) => b.size - a.size)[0];
const bigRecs = splitRecords(readContainer(new Uint8Array(readFileSync(biggest.f))).raw);
buildTree(bigRecs);

// writeGeometry on the shape decodeShape gives each record (those the TypeScript writes)
const writeIn: { d: Uint8Array; shape: NewShape }[] = [];
for (const rec of bigRecs) {
  const shape = shapeOf(rec);
  const next = shape ? newShapeOf(shape) : undefined;
  if (!next) continue;
  try {
    writeGeometry(rec.data, next);
  } catch {
    continue;
  }
  writeIn.push({ d: rec.data, shape: next });
}
const wd = writeIn.map((x) => x.d);
const ws = writeIn.map((x) => forWasm(x.shape));
const writeWant = writeIn.map((x) => writeGeometry(x.d, x.shape));
const writeGot = wasm.strict(466, [wd, ws]);
const dWrite = jointDiff(writeGot, writeWant);
if (dWrite) fail(`writeGeometry list: ${dWrite}`);
compared += writeIn.length;
const tsWrite = bestMs(3, () => writeIn.map((x) => writeGeometry(x.d, x.shape)));
const modWrite = bestMs(3, () => wasm.strict(466, [wd, ws]));

// transformRecord on every record the TypeScript transforms, through one turn-and-move (one module call for the list)
const tm: Affine = { a: 0.6, b: 0.8, c: -0.8, d: 0.6, e: 1500.5, f: -420.25 };
const xIn: { d: Uint8Array; type: number }[] = [];
for (const rec of bigRecs) {
  try {
    transformRecord(rec.data, rec.type, tm);
  } catch {
    continue;
  }
  xIn.push({ d: rec.data, type: rec.type });
}
const xd = xIn.map((x) => x.d);
const xt = xIn.map((x) => x.type);
const xWant = xIn.map((x) => nullableBytes(transformRecord(x.d, x.type, tm)));
const xGot = wasm.strict(467, [xd, xt, tm]);
const dXform = jointDiff(xGot, xWant);
if (dXform) fail(`transformRecord list: ${dXform}`);
compared += xIn.length;
const tsXform = bestMs(3, () => xIn.map((x) => transformRecord(x.d, x.type, tm)));
const modXform = bestMs(3, () => wasm.strict(467, [xd, xt, tm]));

console.log(`largest public sample ${biggest.f.split("/").pop()}: ${biggest.size} bytes, ${bigRecs.length} records`);
console.log(`  writeGeometry over ${writeIn.length} shapes: TypeScript ${tsWrite.toFixed(1)} ms, one module call ${modWrite.toFixed(1)} ms`);
console.log(`  transformRecord over ${xIn.length} records: TypeScript ${tsXform.toFixed(1)} ms, one module call ${modXform.toFixed(1)} ms`);

// ---- the result --------------------------------------------------------------------------------------------------------

const elapsed = ((performance.now() - t0) / 1000).toFixed(1);
console.log(`${compared} comparisons, ${handed} handed to the TypeScript, ${failures} failures, ${elapsed} s`);
for (const s of shown) console.log(`  FAIL ${s}`);
if (failures) {
  console.log("FAIL vwxEncodeWasm");
  process.exit(1);
}
console.log("ok vwxEncodeWasm");
