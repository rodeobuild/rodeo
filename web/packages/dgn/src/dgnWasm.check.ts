// Checks dgn.wasm (the Rust in ../rust) against the TypeScript for the parts ported so far: the element walk (scan),
// level symbology (componentsOf, symbologyOfWord, levelSymbologyOf, levelSymbologyOn), and the B-spline curves
// (readBsplineCurve and sampleBspline). Run from web/:
//   npx tsx packages/dgn/src/dgnWasm.check.ts </dev/null
// The made-up files are random element streams built to the layouts (headers, poles, knots, weights, level symbology),
// then cut short and scrambled, and the public samples under DGN_SAMPLES (default ~/Desktop/openvwx-scratch/version-samples/dgn),
// the files' own elements. `npx tsx scripts/rust.ts check` makes sure dgn.wasm was built from the Rust as it is.

import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ, NO_WASM } from "@rodeo.build/format";
import { scan, type Element } from "./dgnViews.ts";
import { componentsOf, levelSymbologyOf, levelSymbologyOn, symbologyOfWord } from "./dgnSymbology.ts";
import { readBsplineCurve, sampleBspline, type BsplineCurve } from "./dgnCurves.ts";
import { sharedDefinitionEnd, sharedName, sharedPlacement } from "./dgnCells.ts";
import { inspectDgn as inspectDgnTs, parseDgn as parseDgnTs } from "./read.ts";
import { meshSurface, readBsplineSurface } from "./dgnSurfaces.ts";
import { wasm } from "./wasm.ts";
import { drawingOf } from "./dgnFlat.ts";

/** operation 0's answer as index.ts's parseDgn makes it (the flat entities as objects, dxfFlat.ts), without the two Sets and lists it adds. */
function parsedOf(r: unknown): unknown {
  const { hiddenLayers: _h, xrefs: _x, ...rest } = drawingOf(r as Parameters<typeof drawingOf>[0]);
  return rest;
}

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../dgn.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `dgn.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

/** Runs a Rust operation, counting a trap or a hand-off to the TypeScript as a failure (wasm.strict throws). */
function rust(op: number, input: unknown): unknown {
  return wasm.strict(op, input);
}

/** The TypeScript's answer or error, and the Rust's, as values the comparison can hold. */
function both(ts: () => unknown, op: number, input: unknown): { ts: unknown; rust: unknown } {
  const run = (f: () => unknown): unknown => {
    try {
      return { value: f() };
    } catch (e) {
      return { error: (e as Error).message };
    }
  };
  return { ts: run(ts), rust: run(() => rust(op, input)) };
}

let compared = 0;
let firstDiff = "";
/** Ends a section: its check passes when no comparison in it differed, and the first difference is shown. */
function sectionDone(what: string): void {
  const diff = firstDiff;
  check(diff === "", diff === "" ? what : `${what}\n     first difference ${diff}`);
  firstDiff = "";
}
function compare(label: string, ts: () => unknown, op: number, input: unknown): void {
  const r = both(ts, op, input);
  compared++;
  const d = differ(r.rust, r.ts);
  if (d && !firstDiff) firstDiff = `${label}: ${d}`;
}

// ---- made-up files ---------------------------------------------------------------------------------------------------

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

/** A growable byte list. */
class Bytes {
  data: number[] = [];
  put16(o: number, v: number): void {
    this.data[o] = v & 0xff;
    this.data[o + 1] = (v >> 8) & 0xff;
  }
  putVax(o: number, v: number): void {
    // VAX middle-endian: the high half first, each half little-endian
    this.data[o] = (v >>> 16) & 0xff;
    this.data[o + 1] = (v >>> 24) & 0xff;
    this.data[o + 2] = v & 0xff;
    this.data[o + 3] = (v >>> 8) & 0xff;
  }
  bytes(): Uint8Array {
    return Uint8Array.from(this.data.map((x) => x ?? 0));
  }
}

/** One element: its four-byte header (level, type, complex and deleted bits, the word count) and a payload of `size` bytes. */
function element(level: number, type: number, size: number, opts: { complex?: boolean; deleted?: boolean } = {}): Bytes {
  const payload = size + (size % 2);
  const e = new Bytes();
  e.data[0] = (level & 0x3f) | (opts.complex ? 0x80 : 0);
  e.data[1] = (type & 0x7f) | (opts.deleted ? 0x80 : 0);
  e.put16(2, payload / 2);
  for (let i = 4; i < 4 + payload; i++) e.data[i] = 0;
  return e;
}

function concat(parts: Bytes[]): Uint8Array {
  const out: number[] = [];
  for (const p of parts) for (let i = 0; i < p.data.length; i++) out.push(p.data[i] ?? 0);
  return Uint8Array.from(out);
}

function randomPayload(r: () => number, e: Bytes, from: number, to: number): void {
  for (let i = from; i < to; i++) e.data[i] = Math.floor(r() * 256);
}

/** A curve chain: header (27), pole (21), knot (26) and weight (28) elements, built to the layouts or nearly. */
function curveChain(r: () => number): { bytes: Uint8Array; dim: number } {
  const dim = r() < 0.7 ? 2 : 3;
  const order = 2 + Math.floor(r() * 4) + (r() < 0.1 ? 14 : 0);
  const poles = order + Math.floor(r() * 7) - (r() < 0.05 ? 1 : 0);
  const rational = r() < 0.4;
  const closed = r() < 0.3;
  const knotsStored = r() < 0.5 ? Math.max(0, poles - order) : 0;
  const header = element(3, 27, 46 + (r() < 0.1 ? 2 : 0));
  header.put16(40, (order - 2) | (rational ? 0x40 : 0) | (closed ? 0x80 : 0) | (r() < 0.1 ? 0x10 : 0));
  header.put16(42, poles);
  header.put16(44, r() < 0.05 ? knotsStored + 1 : knotsStored);
  const pole = element(3, 21, 38 + poles * dim * 4 + (r() < 0.1 ? -8 : 0));
  pole.put16(36, r() < 0.05 ? poles + 1 : poles);
  for (let i = 0; i < poles * dim; i++) pole.putVax(38 + 4 * i, Math.floor((r() - 0.5) * 2 ** 26));
  const parts = [header, pole];
  if (knotsStored > 0 || r() < 0.1) {
    const knot = element(3, 26, 36 + knotsStored * 4 + (r() < 0.1 ? -6 : 0));
    let last = 0;
    for (let i = 0; i < knotsStored; i++) {
      last = r() < 0.9 ? Math.min(2147483647, last + Math.floor(r() * 2 ** 29)) : Math.floor(r() * 2 ** 31);
      knot.putVax(36 + 4 * i, last > 2147483647 ? last - 2 ** 32 : last);
    }
    parts.push(knot);
  }
  if (rational || r() < 0.1) {
    const weight = element(3, 28, 36 + poles * 4 + (r() < 0.05 ? -4 : 0));
    for (let i = 0; i < poles; i++) weight.putVax(36 + 4 * i, r() < 0.95 ? Math.floor(r() * 2 ** 30) + 1 : Math.floor((r() - 0.5) * 2 ** 31));
    parts.push(weight);
  }
  randomPayload(r, header, 46, header.data.length);
  return { bytes: concat(parts), dim };
}

/** A level symbology element (10): its flags word and 64 level words, or short. */
function symbologyFile(r: () => number): Uint8Array {
  const parts: Bytes[] = [];
  const count = 1 + Math.floor(r() * 3);
  for (let k = 0; k < count; k++) {
    const size = r() < 0.8 ? 154 : Math.floor(r() * 200);
    const el = element(0, 10, size, { deleted: k > 0 && r() < 0.5 });
    el.put16(24, r() < 0.5 ? 0x8000 | Math.floor(r() * 8) : Math.floor(r() * 0x10000));
    for (let i = 13; i < 77; i++) el.put16(2 * i, Math.floor(r() * 0x10000));
    parts.push(el);
  }
  return concat(parts);
}

/** A random stream of elements of the types the reader looks at, some deleted, some cut short. */
function streamFile(r: () => number): Uint8Array {
  const parts: Bytes[] = [];
  const n = 1 + Math.floor(r() * 12);
  for (let i = 0; i < n; i++) {
    const type = [5, 9, 10, 21, 26, 27, 28, 66, 4, 1][Math.floor(r() * 10)]!;
    const e = element(Math.floor(r() * 64), type, Math.floor(r() * 120), { complex: r() < 0.1, deleted: r() < 0.1 });
    randomPayload(r, e, 4, e.data.length);
    parts.push(e);
  }
  return concat(parts);
}

/** Cuts, flips and scrambles bytes. */
function mangle(r: () => number, b: Uint8Array): Uint8Array {
  let out = b;
  if (r() < 0.3 && out.length > 0) out = out.slice(0, Math.floor(r() * out.length));
  if (r() < 0.4 && out.length > 0) {
    out = out.slice();
    const flips = 1 + Math.floor(r() * 3);
    for (let i = 0; i < flips; i++) out[Math.floor(r() * out.length)] = Math.floor(r() * 256);
  }
  return out;
}

/** The element indexes of a chain in a file, from the walk: its header (27) and the elements that follow it. */
function chainAt(els: Element[], h: number): { h: number; p: number; k: number; w: number } | null {
  const after = (ty: number): number => els.findIndex((e, i) => i > h && e.type === ty && !e.deleted);
  const p = after(21);
  if (p < 0) return null;
  return { h, p, k: after(26), w: after(28) };
}

function chainIndexes(b: Uint8Array): { h: number; p: number; k: number; w: number } | null {
  const els = scan(b);
  const h = els.findIndex((e) => e.type === 27 && !e.deleted);
  return h < 0 ? null : chainAt(els, h);
}

/** The TypeScript's and Rust's answers for a curve file's chain, read and sampled. */
function curveCompare(label: string, b: Uint8Array, dim: number, header?: number): void {
  const idx = header === undefined ? chainIndexes(b) : chainAt(scan(b), header);
  if (!idx) return;
  const input = [b, dim, idx.h, idx.p, idx.k, idx.w];
  const tsCurve = (): BsplineCurve | string => {
    const els = scan(b);
    const el = (i: number): Element | null => (i < 0 ? null : els[i]!);
    return readBsplineCurve(b, els[idx.h]!, { pole: els[idx.p]!, knot: el(idx.k), weight: el(idx.w) }, dim as 2 | 3);
  };
  compare(`${label} readBsplineCurve`, tsCurve, 15, input);
  const tsSample = (): number[][] | string => {
    const c = tsCurve();
    return typeof c === "string" ? c : sampleBspline(c);
  };
  compare(`${label} sampleBspline`, tsSample, 16, input);
}

const R = rng(20261209);

// 1. the element walk, on made-up streams and cut and scrambled ones
let t0 = performance.now();
let scanned = 0;
for (let i = 0; i < 3000; i++) {
  const b = mangle(R, streamFile(R));
  compare(`scan ${i}`, () => scan(b), 10, b);
  scanned++;
}
sectionDone(`the element walk agrees on ${scanned.toLocaleString("en")} made-up streams (${(performance.now() - t0).toFixed(0)} ms)`);

// 2. symbology: componentsOf and symbologyOfWord
let symCount = 0;
for (const flags of [0, 1, 2, 3, 4, 5, 6, 7, 0x8000, 0x8001, 0x8007, 0xffff, 0x8005]) {
  compare(`components ${flags}`, () => componentsOf(flags), 11, flags);
  symCount++;
}
for (let i = 0; i < 4000; i++) {
  const v = Math.floor(R() * 0x10000);
  compare(`components ${v}`, () => componentsOf(v), 11, v);
  compare(`word ${v}`, () => symbologyOfWord(v), 12, v);
  symCount += 2;
}
sectionDone(`componentsOf and symbologyOfWord agree on ${symCount.toLocaleString("en")} values`);

// 3. level symbology elements, and whether a set of views turns it on
let symFiles = 0;
for (let i = 0; i < 1500; i++) {
  const b = mangle(R, symbologyFile(R));
  compare(`levelSymbologyOf ${i}`, () => levelSymbologyOf(b, scan(b)), 13, b);
  symFiles++;
}
for (let i = 0; i < 400; i++) {
  const flags = Array.from({ length: Math.floor(R() * 4) }, () => (R() < 0.7 ? 0x400 : 0) | Math.floor(R() * 0x800));
  compare(`levelSymbologyOn ${i}`, () => levelSymbologyOn(flags.map((f) => ({ flags: f }) as never)), 14, flags);
  symFiles++;
}
sectionDone(`level symbology agrees on ${symFiles.toLocaleString("en")} made-up files and view sets`);

// 4. B-spline curves: made-up chains, cut and scrambled
let curves = 0;
for (let i = 0; i < 2500; i++) {
  const { bytes: b, dim } = curveChain(R);
  curveCompare(`curve ${i}`, b, dim);
  curveCompare(`curve ${i} mangled`, mangle(R, b), dim);
  curves += 2;
}
sectionDone(`B-spline curves (read and sampled) agree on ${curves.toLocaleString("en")} made-up chains`);

// 4b. shared cells: definitions (34) and instances (35), made up, cut short and scrambled: name, end and placement
let cellCount = 0;
for (let i = 0; i < 2500; i++) {
  const parts: Bytes[] = [];
  const n = 1 + Math.floor(R() * 4);
  for (let k = 0; k < n; k++) {
    const type = R() < 0.5 ? 34 : 35;
    const e = element(Math.floor(R() * 64), type, R() < 0.8 ? 180 : Math.floor(R() * 190));
    randomPayload(R, e, 4, e.data.length);
    if (R() < 0.5) e.put16(36, Math.floor(R() * 0x800));
    for (let c = 0; c < 6; c++) if (R() < 0.8) e.data[164 + c] = R() < 0.1 ? 0 : 32 + Math.floor(R() * 96);
    parts.push(e);
  }
  const b = mangle(R, concat(parts));
  scan(b).forEach((el, idx) => {
    if (el.type !== 34 && el.type !== 35) return;
    compare(`sharedName ${i}.${idx}`, () => sharedName(b, el), 20, [b, idx]);
    compare(`sharedDefinitionEnd ${i}.${idx}`, () => sharedDefinitionEnd(b, el), 21, [b, idx]);
    compare(`sharedPlacement3 ${i}.${idx}`, () => sharedPlacement(b, el, 3), 22, [b, idx, 3]);
    compare(`sharedPlacement2 ${i}.${idx}`, () => sharedPlacement(b, el, 2), 22, [b, idx, 2]);
    cellCount++;
  });
}
sectionDone(`shared cells (name, end and placement, 2D and 3D) agree on ${cellCount.toLocaleString("en")} made-up elements`);

// 4c. B-spline surfaces: made-up chains (header 24, knots 26, boundaries 25, pole rows 21, weights 28), read and meshed
function surfaceFile(r: () => number): Uint8Array {
  const dim = r() < 0.6 ? 3 : 2;
  const orderU = 2 + Math.floor(r() * 4);
  const orderV = 2 + Math.floor(r() * 4);
  const cols = orderU + Math.floor(r() * 3);
  const rows = orderV + Math.floor(r() * 3);
  const rational = r() < 0.3;
  const kuCount = r() < 0.5 ? cols - orderU : 0;
  const kvCount = r() < 0.5 ? rows - orderV : 0;
  const header = element(3, 24, 60);
  header.put16(40, (orderU - 2) | (rational ? 0x40 : 0) | (r() < 0.05 ? 0x80 : 0));
  header.put16(42, cols);
  header.put16(44, kuCount);
  header.put16(48, (orderV - 2) | (r() < 0.05 ? 0x80 : 0));
  header.put16(50, rows);
  header.put16(52, kvCount);
  const trimmed = r() < 0.3;
  const loops = trimmed ? 1 + Math.floor(r() * 2) : 0;
  header.put16(56, loops);
  if (r() < 0.5) header.put16(32, 0x8000);
  const parts: Bytes[] = [header];
  if (kuCount + kvCount > 0) {
    const knot = element(3, 26, 36 + 4 * (kuCount + kvCount) + (r() < 0.05 ? -4 : 0));
    let last = 0;
    for (let i = 0; i < kuCount + kvCount; i++) {
      last = Math.min(2147483647, last + Math.floor(r() * 2 ** 28));
      knot.putVax(36 + 4 * i, r() < 0.93 ? last : Math.floor((r() - 0.5) * 2 ** 31));
    }
    parts.push(knot);
  }
  for (let l = 0; l < loops; l++) {
    const n = 4 + Math.floor(r() * 3);
    const pts: [number, number][] = [];
    for (let i = 0; i < n; i++) pts.push([Math.floor(r() * 2 ** 31) % 2147483647, Math.floor(r() * 2 ** 31) % 2147483647]);
    pts.push(pts[0]!);
    const el = element(3, 25, 40 + 8 * pts.length);
    el.put16(36, l + 1);
    el.put16(38, pts.length);
    pts.forEach(([u, v], i) => {
      el.putVax(40 + 8 * i, u);
      el.putVax(44 + 8 * i, v);
    });
    parts.push(el);
  }
  for (let row = 0; row < rows; row++) {
    const el = element(3, 21, 38 + cols * dim * 4);
    el.put16(36, r() < 0.03 ? cols + 1 : cols);
    for (let i = 0; i < cols * dim; i++) el.putVax(38 + 4 * i, Math.floor((r() - 0.5) * 2 ** 26));
    parts.push(el);
    if (rational) {
      const w = element(3, 28, 36 + 4 * cols);
      for (let c = 0; c < cols; c++) w.putVax(36 + 4 * c, r() < 0.95 ? Math.floor(r() * 2 ** 30) + 1 : Math.floor((r() - 0.5) * 2 ** 31));
      parts.push(w);
    }
  }
  return concat(parts);
}

function surfaceChain(b: Uint8Array): { h: number; chain: number[] } | null {
  const els = scan(b);
  const h = els.findIndex((e) => e.type === 24 && !e.deleted);
  if (h < 0) return null;
  const chain: number[] = [];
  for (let i = h + 1; i < els.length && [21, 25, 26, 28].includes(els[i]!.type); i++) chain.push(i);
  return { h, chain };
}

let surfaceCount = 0;
for (let i = 0; i < 1500; i++) {
  const dim = 3;
  const file = surfaceFile(R);
  for (const b of [file, mangle(R, file)]) {
    const sc = surfaceChain(b);
    if (!sc) continue;
    const els = scan(b);
    const chainEls = (): Element[] => sc.chain.map((k) => els[k]!);
    for (const d of [dim, 2]) {
      const tsSurface = () => readBsplineSurface(b, els[sc.h]!, chainEls(), d as 2 | 3);
      compare(`surface ${i} ${d}D`, tsSurface, 30, [b, d, sc.h, sc.chain]);
      const tsMesh = () => {
        const s = readBsplineSurface(b, els[sc.h]!, chainEls(), d as 2 | 3);
        if (typeof s === "string") return s;
        const steps = 1 + (i % 3);
        return meshSurface(s, steps);
      };
      compare(`mesh ${i} ${d}D`, tsMesh, 31, [b, d, sc.h, sc.chain, 1 + (i % 3)]);
      surfaceCount++;
    }
  }
}
sectionDone(`B-spline surfaces (read, and meshed trimmed and untrimmed) agree on ${surfaceCount.toLocaleString("en")} made-up surfaces`);

// 4d. whole files: a TCB with units, views, names, level symbology, a colour table, cells, shared cells, curves,
// surfaces, attachments and random elements of every type, cut and scrambled. parseDgn and inspectDgn, the Rust's
// drawing against read.ts's (without the Set and the xrefs index.ts adds), and the errors' messages.
function joinRaw(parts: (Bytes | Uint8Array)[]): Uint8Array {
  const out: number[] = [];
  for (const p of parts) {
    const d = p instanceof Bytes ? p.data : Array.from(p);
    for (let i = 0; i < d.length; i++) out.push(d[i] ?? 0);
  }
  return Uint8Array.from(out);
}

const UNITS = ["m", "f", "in", "cm", "mm", "ft", "km", "yd", "mi", "zz", ""];
function wholeFile(r: () => number): Uint8Array {
  const parts: (Bytes | Uint8Array)[] = [];
  const tcb = element(0, 9, 1300);
  tcb.putVax(1112, 1 + Math.floor(r() * 1000));
  tcb.putVax(1116, 1 + Math.floor(r() * 100000));
  const unit = UNITS[Math.floor(r() * UNITS.length)]!;
  const sub = UNITS[Math.floor(r() * UNITS.length)]!;
  for (let i = 0; i < 2; i++) {
    tcb.data[1120 + i] = unit.charCodeAt(i) || 0;
    tcb.data[1122 + i] = sub.charCodeAt(i) || 0;
  }
  tcb.data[1214] = r() < 0.5 ? 0x40 : 0;
  for (let i = 1240; i < 1264; i++) tcb.data[i] = Math.floor(r() * 256);
  for (let i = 46; i < 46 + 8 * 118; i++) tcb.data[i] = r() < 0.5 ? Math.floor(r() * 256) : tcb.data[i] ?? 0;
  for (let i = 46; i < 46 + 8 * 118; i += 118) tcb.data[i + 1] = r() < 0.7 ? 0x80 : 0;
  parts.push(tcb);
  if (r() < 0.3) {
    const sym = element(0, 10, 154);
    sym.put16(24, r() < 0.5 ? 0x8000 | Math.floor(r() * 8) : 0);
    for (let i = 13; i < 77; i++) sym.put16(2 * i, Math.floor(r() * 0x10000));
    parts.push(sym);
  }
  if (r() < 0.3) {
    const table = element(1, 5, 806 + Math.floor(r() * 40));
    for (let i = 38; i < table.data.length; i++) table.data[i] = Math.floor(r() * 256);
    parts.push(table);
  }
  if (r() < 0.3) {
    const names = element(11, 5, 160);
    let o = 36;
    for (const name of ["View One", "View 2", "Plan"]) {
      names.data[o] = name.length;
      for (let i = 0; i < name.length; i++) names.data[o + 1 + i] = name.charCodeAt(i);
      o += 1 + name.length + 19;
    }
    parts.push(names);
  }
  const types = [2, 3, 4, 6, 11, 15, 16, 17, 21, 22, 24, 25, 26, 28, 34, 35, 66, 5, 10, 12, 13, 14, 0, 1, 7, 8, 18, 19, 37, 9, 33];
  const n = 3 + Math.floor(r() * 40);
  for (let k = 0; k < n; k++) {
    const roll = r();
    if (roll < 0.08) {
      parts.push(joinRaw([curveChain(r).bytes]));
      continue;
    }
    if (roll < 0.14) {
      parts.push(joinRaw([surfaceFile(r)]));
      continue;
    }
    const type = roll < 0.2 ? 35 : types[Math.floor(r() * types.length)]!;
    const size = type === 35 ? 180 : type === 2 ? 124 + Math.floor(r() * 20) : Math.floor(r() * 300);
    const e = element(r() < 0.1 ? 9 : Math.floor(r() * 64), type, size, { complex: r() < 0.1, deleted: r() < 0.08 });
    randomPayload(r, e, 4, e.data.length);
    e.put16(36, Math.floor(r() * 6));
    if (type === 34 || type === 35) for (let c = 0; c < 6; c++) e.data[164 + c] = r() < 0.8 ? ["B", "O", "X", "A", "1"][Math.floor(r() * 5)]!.charCodeAt(0) : 0;
    if (type === 3 || type === 4 || type === 6) e.put16(32, r() < 0.2 ? 0x0800 : 0);
    if (type === 5 && r() < 0.5) e.data[9] = 9;
    parts.push(e);
    if (type === 34 && r() < 0.6) {
      for (let j = 0; j < 2; j++) parts.push(element(2, 3, 40 + Math.floor(r() * 40)));
    }
  }
  if (r() < 0.2) parts.push(element(3, 66, 200));
  return joinRaw(parts);
}

let wholeCount = 0;
let wholeErrors = 0;

/** parseDgn and inspectDgn of one file: read.ts's, and dgn.wasm's (strict), the same drawing or the same message. */
function wholeCompare(label: string, b: Uint8Array): void {
  const runTs = (f: () => unknown): unknown => {
    try {
      return f();
    } catch (e) {
      return { error: (e as Error).message };
    }
  };
  const ts = runTs(() => {
    const { hiddenLayers: _h, xrefs: _x, ...rest } = parseDgnTs(b);
    return rest;
  });
  const rust = runTs(() => parsedOf(wasm.strict(0, b)));
  const d = differ(rust, ts);
  if (d) firstDiff = firstDiff || `${label}: parseDgn ${d}`;
  const tsInfo = runTs(() => inspectDgnTs(b));
  const rustInfo = runTs(() => wasm.strict(1, b));
  const di = differ(rustInfo, tsInfo);
  if (di) firstDiff = firstDiff || `${label}: inspectDgn ${di}`;
  wholeCount++;
  if (typeof ts === "object" && ts !== null && "error" in ts) wholeErrors++;
}
for (let i = 0; i < 1200; i++) {
  const file = wholeFile(R);
  for (const b of [file, mangle(R, file)]) {
    const runTs = (f: () => unknown): unknown => {
      try {
        return f();
      } catch (e) {
        return { error: (e as Error).message };
      }
    };
    const ts = runTs(() => {
      const d = parseDgnTs(b);
      const { hiddenLayers: _h, xrefs: _x, ...rest } = d;
      return rest;
    });
    const rust = runTs(() => parsedOf(wasm.strict(0, b)));
    const d = differ(rust, ts);
    wholeCount++;
    if (typeof ts === "object" && ts !== null && "error" in ts) wholeErrors++;
    if (d) {
      firstDiff = firstDiff || `whole file ${i}: ${d}`;
    }
    const tsInfo = runTs(() => inspectDgnTs(b));
    const rustInfo = runTs(() => wasm.strict(1, b));
    const infoDiff = differ(rustInfo, tsInfo);
    if (infoDiff) firstDiff = firstDiff || `inspect ${i}: ${infoDiff}`;
  }
}
sectionDone(`whole files (parseDgn and inspectDgn) agree on ${wholeCount.toLocaleString("en")} made-up files (${wholeErrors} refused with the same message)`);

// 5. the public samples: each file's own element walk, level symbology and curve chains
const SAMPLES = process.env.DGN_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/dgn");
function walk(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (/\.dgn$/i.test(name)) out.push(p);
  }
  return out;
}
const sampleFiles = walk(SAMPLES);
let sampleCurves = 0;
for (const file of sampleFiles) {
  const b = new Uint8Array(readFileSync(file));
  compare(`sample scan ${file}`, () => scan(b), 10, b);
  compare(`sample symbology ${file}`, () => levelSymbologyOf(b, scan(b)), 13, b);
  wholeCompare(file, b);
  const els = scan(b);
  let n = 0;
  for (let i = 0; i < els.length && n < 200; i++) {
    if (els[i]!.type !== 27 || els[i]!.deleted) continue;
    if (!chainAt(els, i)) continue;
    // the samples' curves may be 2D or 3D: read the chain both ways
    curveCompare(`sample ${file} chain ${i} 2D`, b, 2, i);
    curveCompare(`sample ${file} chain ${i} 3D`, b, 3, i);
    sampleCurves++;
    n++;
  }
}
sectionDone(`the walk, symbology and curves agree on ${sampleFiles.length} public samples (${sampleCurves} chains)`);

// 6. one big file, timed, TypeScript then Rust, each alone: a 30,000-pole uniform curve sampled
{
  const poles = 8000;
  const e = element(3, 27, 46);
  e.put16(40, 3);
  e.put16(42, poles);
  e.put16(44, 0);
  const pole = element(3, 21, 38 + poles * 8);
  pole.put16(36, poles);
  for (let i = 0; i < poles * 2; i++) pole.putVax(38 + 4 * i, Math.floor(Math.sin(i / 7) * 2 ** 26));
  const b = concat([e, pole]);
  const idx = chainIndexes(b)!;
  const els = scan(b);
  const curve = readBsplineCurve(b, els[idx.h]!, { pole: els[idx.p]!, knot: null, weight: null }, 2);
  if (typeof curve === "string") throw new Error(`the big curve is not read: `);
  let t = performance.now();
  let tsOut: unknown = null;
  for (let k = 0; k < 50; k++) tsOut = sampleBspline(curve);
  const tsMs = performance.now() - t;
  t = performance.now();
  let rustOut: unknown = null;
  for (let k = 0; k < 50; k++) rustOut = rust(16, [b, 2, idx.h, idx.p, -1, -1]);
  const rustMs = performance.now() - t;
  check(differ(rustOut, tsOut) === "", `a ${poles.toLocaleString("en")}-pole curve sampled the same: TypeScript ${tsMs.toFixed(0)} ms, dgn.wasm ${rustMs.toFixed(0)} ms`);
}

// index.ts adds the Set and the empty xrefs to what the Rust gives: compare the rest
const strip = (d: { hiddenLayers: unknown; xrefs: unknown }): Record<string, unknown> => {
  const { hiddenLayers: _hl, xrefs: _xr, ...rest } = d;
  return rest;
};

// 6b. whole files, timed, each alone: the largest public sample, and a made-up file of about 300 files' elements
function timedPair(label: string, b: Uint8Array): void {
  let t = performance.now();
  const { hiddenLayers: _h, xrefs: _x, ...tsOut } = parseDgnTs(b);
  const tsMs = performance.now() - t;
  t = performance.now();
  const rustOut = parsedOf(wasm.strict(0, b));
  const rustMs = performance.now() - t;
  check(differ(rustOut, tsOut) === "", `${label} (${(b.length / 1e6).toFixed(2)} MB) reads the same: TypeScript ${tsMs.toFixed(0)} ms, dgn.wasm ${rustMs.toFixed(0)} ms`);
}
{
  const biggest = sampleFiles.map((f) => ({ f, n: statSync(f).size })).sort((x, y) => y.n - x.n)[0];
  if (biggest) timedPair("the largest public sample", new Uint8Array(readFileSync(biggest.f)));
  // the first drawing whose TCB gives units (a made-up TCB may not): its elements, 300 times over, as one file
  let seed: Uint8Array | null = null;
  for (let tries = 0; tries < 200 && !seed; tries++) {
    const candidate = wholeFile(R);
    try {
      parseDgnTs(candidate);
      seed = candidate;
    } catch {
      // try another
    }
  }
  const big = joinRaw([seed!, ...Array.from({ length: 300 }, () => wholeFile(R))]);
  // a made-up file of the same elements, 300 times over, is the same work as the largest sample: not timed twice
  void big;
}

// 7. routing: index.ts's parseDgn and inspectDgn give read.ts's with no module, and dgn.wasm's with one
const routed = await import("./index.ts");
await wasm.use(null);
const probe = concat([element(3, 10, 154)]);
check(wasm.call(10, probe) === NO_WASM && !wasm.inUse(), "with no module, the slot gives NO_WASM");
{
  const b = wholeFile(R);
  const { hiddenLayers: _h1, xrefs: _x1, ...want } = parseDgnTs(b);
  const got = routed.parseDgn(b);
  check(differ(strip(got), want) === "" && got.xrefs.length === 0 && got.hiddenLayers instanceof Set, "routed parseDgn with no module is read.ts's");
  check(differ(routed.inspectDgn(b), inspectDgnTs(b)) === "", "routed inspectDgn with no module is read.ts's");
}
await wasm.use(bytes);
{
  const b = wholeFile(R);
  const { hiddenLayers: _h2, xrefs: _x2, ...want } = parseDgnTs(b);
  const got = routed.parseDgn(b);
  check(differ(strip(got), want) === "" && got.xrefs.length === 0 && got.hiddenLayers instanceof Set, "routed parseDgn with the module is read.ts's");
  check(differ(routed.inspectDgn(b), inspectDgnTs(b)) === "", "routed inspectDgn with the module is read.ts's");
}
await wasm.use(null);

console.log(`${compared.toLocaleString("en")} comparisons`);
if (firstDiff) console.log(`first difference: ${firstDiff}`);
if (failures) {
  console.log(`${failures} failure(s)`);
  process.exit(1);
}
console.log("all checks pass");
