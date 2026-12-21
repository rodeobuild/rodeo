// Checks codecs.wasm's TGA, picture and PNG (../rust/src/tga.rs, picture.rs, png.rs and png_interlace.rs) against
// tga.ts, picture.ts and png.ts: the same pixels, the same PNG bytes, and the same error message, to the bit. Run from web/:
//   npx tsx packages/codecs/src/pictureWasm.check.ts </dev/null
// Made-up inputs: TGAs of every image type the reader takes (colour-mapped, true colour, grey; RLE or not; 8, 15, 16, 24
// and 32 bits; both origins; image IDs; sizes 1 x 1 to 300 x 200), some with headers changed, then cut short and with
// bytes changed; PNGs of every colour type and bit depth, palettes with tRNS, interlaced and not, every filter type
// (and a bad one), several IDAT chunks, Node's zlib at odd settings, then cut short and scrambled; encodePng and pngOf
// on random pixels; imageMime and pictureOf on the first bytes of each picture type; every .png and .tga under
// ~/Desktop/openvwx-scratch/version-samples; one 2048 x 2048 picture each way, timed; and index.ts's routing with and
// without the module. `npx tsx scripts/rust.ts check` makes sure codecs.wasm was built from the Rust as it is.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { constants, deflateSync } from "node:zlib";
import { differ } from "@rodeo.build/format";
import { crc32 } from "./bytes.ts";
import * as routed from "./index.ts";
import { adam7Rows, unfilterRows } from "./pngInterlace.ts";
import { decodePng, encodePng, inflateZlib } from "./png.ts";
import { imageMimeTs, pictureOf } from "./picture.ts";
import { pngOf, readTga, tgaPng } from "./tga.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const WASM = new URL("../codecs.wasm", import.meta.url);
await wasm.use(readFileSync(WASM));
check(wasm.inUse(), `codecs.wasm starts (${readFileSync(WASM).length.toLocaleString("en")} bytes)`);

// ---- helpers -----------------------------------------------------------------------------------------------------

/** a seeded generator (mulberry32), so every run checks the same inputs */
function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rnd = prng(1209);
const int = (n: number): number => Math.floor(rnd() * n);
const pick = <T>(a: readonly T[]): T => a[int(a.length)]!;

type Outcome = { value: unknown } | { error: string } | { trap: string };

/** what the call gives: its value, the error it throws, or the trap of WebAssembly (which fails a check) */
function run(f: () => unknown): Outcome {
  try {
    return { value: f() };
  } catch (e) {
    if (e instanceof WebAssembly.RuntimeError) return { trap: e.message };
    return { error: e instanceof Error ? e.message : String(e) };
  }
}
const show = (o: Outcome): string => ("value" in o ? "gives a value" : "error" in o ? `throws "${o.error}"` : `traps: ${o.trap}`);

const stats = new Map<string, { n: number; bad: number; first: string; values: number }>();
/** Compares codecs.wasm (`rust`, strict, so NO_WASM is a failure) with the TypeScript (`ts`), by value or by error. */
function cmp(section: string, rust: () => unknown, ts: () => unknown, what: () => string): void {
  const s = stats.get(section) ?? { n: 0, bad: 0, first: "", values: 0 };
  stats.set(section, s);
  s.n++;
  const r = run(rust);
  const t = run(ts);
  if ("value" in t) s.values++;
  let d = "";
  if ("trap" in r) d = `codecs.wasm ${show(r)}`;
  else if ("value" in r && "value" in t) d = differ(r.value, t.value);
  else if ("error" in r && "error" in t && r.error === t.error) d = "";
  else d = `codecs.wasm ${show(r)} but the TypeScript ${show(t)}`;
  if (d) {
    s.bad++;
    if (!s.first) s.first = `${d}\n     in ${what()}`;
  }
}
function report(section: string, label: string): void {
  const s = stats.get(section) ?? { n: 0, bad: 0, first: "", values: 0 };
  const split = `, ${s.values.toLocaleString("en")} gave a value and ${(s.n - s.values).toLocaleString("en")} an error`;
  check(s.bad === 0, `${label}: ${s.n.toLocaleString("en")} compared${split}${s.bad ? `, ${s.bad} differ: ${s.first}` : ", the same"}`);
}

function randBytes(n: number): Uint8Array {
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = int(256);
  return out;
}
/** a short pattern repeated, with the odd byte changed: deflate finds long matches in it */
function repBytes(n: number): Uint8Array {
  const pat = randBytes(1 + int(40));
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = rnd() < 0.01 ? int(256) : pat[i % pat.length]!;
  return out;
}
/** a few symbols only: long runs and short codes */
function smallAlphabet(n: number): Uint8Array {
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = int(4) * 37;
  return out;
}
const bytesOf = (n: number): Uint8Array => pick([randBytes, repBytes, smallAlphabet])(n);

/** the same bytes with a few changed, and cut short at a random point */
function damaged(b: Uint8Array): Uint8Array[] {
  const out: Uint8Array[] = [];
  out.push(b.subarray(0, int(b.length + 1)));
  const changed = b.slice();
  for (let k = 0, n = 1 + int(4); k < n && changed.length; k++) changed[int(changed.length)] = int(256);
  out.push(changed);
  return out;
}

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);
function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
function le16(v: number): Uint8Array {
  return Uint8Array.of(v & 255, (v >> 8) & 255);
}

// ---- TGA made in code -------------------------------------------------------------------------------------------

interface TgaSpec {
  type: number;
  depth: number;
  width: number;
  height: number;
  topOrigin: boolean;
  idLength: number;
  /** a colour map of this many entries, each mapDepth bits deep, or none */
  map?: { first: number; length: number; depth: number; mapType: number };
  rle: boolean;
  interleave: number;
}

/** A TGA with random pixels (colour-mapped ones take random indices), as the spec says. */
function makeTga(spec: TgaSpec): Uint8Array {
  const kind = spec.type % 8;
  const mapped = spec.map !== undefined;
  const mapEntry = !spec.map ? 0 : spec.map.depth === 15 || spec.map.depth === 16 ? 2 : spec.map.depth === 24 ? 3 : spec.map.depth === 32 ? 4 : 0;
  const pixelSize = kind === 1 ? 1 : spec.depth === 8 ? 1 : spec.depth === 15 || spec.depth === 16 ? 2 : spec.depth === 24 ? 3 : spec.depth === 32 ? 4 : 1;
  const n = spec.width * spec.height;
  const header = new Uint8Array(18);
  header[0] = spec.idLength;
  header[1] = spec.map ? spec.map.mapType : 0;
  header[2] = spec.type;
  header.set(le16(spec.map?.first ?? 0), 3);
  header.set(le16(spec.map?.length ?? 0), 5);
  header[7] = spec.map?.depth ?? 0;
  header.set(le16(spec.width), 12);
  header.set(le16(spec.height), 14);
  header[16] = spec.depth;
  header[17] = (spec.topOrigin ? 0x20 : 0) | (spec.interleave << 6) | int(16);
  // the pixels, one value of pixelSize bytes each (a mapped picture's are indices)
  const px: Uint8Array[] = [];
  const alphabet = Array.from({ length: 3 }, () => randBytes(pixelSize));
  for (let i = 0; i < n; i++) px.push(rnd() < 0.5 ? pick(alphabet) : randBytes(mapped ? 1 : pixelSize));
  let body: Uint8Array[];
  if (spec.rle) {
    body = [];
    let i = 0;
    while (i < n) {
      let run = 1;
      while (i + run < n && run < 128 && px[i + run]!.every((v, k) => v === px[i]![k])) run++;
      if (run >= 2 && rnd() < 0.7) {
        body.push(Uint8Array.of(0x80 | (run - 1)), px[i]!);
        i += run;
      } else {
        const count = Math.min(128, n - i);
        const k = 1 + int(count);
        body.push(Uint8Array.of(k - 1));
        for (let j = 0; j < k; j++) body.push(px[i + j]!);
        i += k;
      }
    }
  } else {
    body = px;
  }
  const map = spec.map ? Array.from({ length: spec.map.length }, () => randBytes(mapEntry)) : [];
  return concat([header, randBytes(spec.idLength), ...map, ...body]);
}

// the valid TGA shapes, then headers with bad fields (which the reader must refuse with the same words)
function randomTgaSpec(): TgaSpec {
  const width = 1 + int(300);
  const height = 1 + int(200);
  const base = { width, height, topOrigin: rnd() < 0.5, idLength: rnd() < 0.3 ? int(30) : 0, rle: rnd() < 0.4, interleave: 0 };
  const shape = int(10);
  if (shape < 3) {
    return { ...base, type: 1, depth: 8, map: { first: int(4), length: 1 + int(256), depth: pick([15, 16, 24, 32]), mapType: 1 } };
  }
  if (shape < 6) return { ...base, type: pick([2, 10]), depth: pick([15, 16, 24, 32]) };
  if (shape < 8) return { ...base, type: pick([3, 11]), depth: 8 };
  if (shape < 9) return { ...base, type: pick([2, 10]), depth: 8, map: { first: 0, length: 4, depth: 24, mapType: 1 } };
  // bad fields: an odd type, depth, map or interleave
  return {
    ...base,
    type: pick([0, 1, 2, 3, 4, 8, 9, 10, 11, 12]),
    depth: pick([1, 4, 8, 15, 16, 24, 32, 0]),
    map: pick([undefined, { first: 0, length: 3, depth: pick([8, 15, 24, 0]), mapType: pick([0, 1, 2]) }]),
    interleave: int(4),
  };
}

// ---- PNG made in code -------------------------------------------------------------------------------------------

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const v = new DataView(out.buffer);
  v.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  v.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
const ADAM7 = [
  [0, 0, 8, 8],
  [4, 0, 8, 8],
  [0, 4, 4, 8],
  [2, 0, 4, 4],
  [0, 2, 2, 4],
  [1, 0, 2, 2],
  [0, 1, 1, 2],
];

/** rows of random filtered data: each row a filter byte (0 to 4, or rarely a bad one) and its bytes */
function filteredRows(rows: number, stride: number, badRate: number): Uint8Array {
  const out = new Uint8Array(rows * (stride + 1));
  const data = bytesOf(rows * stride);
  for (let y = 0; y < rows; y++) {
    out[y * (stride + 1)] = rnd() < badRate ? 5 + int(4) : int(5);
    out.set(data.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  }
  return out;
}

interface PngSpec {
  width: number;
  height: number;
  depth: number;
  type: number;
  interlace: number;
  palette?: Uint8Array;
  trns?: Uint8Array;
  zlib: { level: number; strategy: number; memLevel: number; windowBits: number };
  splits: number;
  badRate: number;
  extraChunk: boolean;
}

function makePng(spec: PngSpec): Uint8Array {
  const channels = CHANNELS[spec.type] ?? 1;
  const bits = channels * spec.depth;
  let raw: Uint8Array;
  if (spec.interlace === 1) {
    const passes: Uint8Array[] = [];
    for (const [x0, y0, dx, dy] of ADAM7) {
      const pw = spec.width > x0! ? Math.ceil((spec.width - x0!) / dx!) : 0;
      const ph = spec.height > y0! ? Math.ceil((spec.height - y0!) / dy!) : 0;
      if (pw === 0 || ph === 0) continue;
      passes.push(filteredRows(ph, Math.ceil((pw * bits) / 8), spec.badRate));
    }
    raw = concat(passes);
  } else {
    raw = filteredRows(spec.height, Math.ceil((spec.width * bits) / 8), spec.badRate);
  }
  const z = new Uint8Array(deflateSync(raw, { level: spec.zlib.level, strategy: spec.zlib.strategy, memLevel: spec.zlib.memLevel, windowBits: spec.zlib.windowBits }));
  // several IDAT chunks, cut at random points of the zlib stream
  const cuts = [0];
  for (let k = 1; k < spec.splits; k++) cuts.push(int(z.length));
  cuts.push(z.length);
  cuts.sort((a, b) => a - b);
  const idat: Uint8Array[] = [];
  for (let k = 0; k + 1 < cuts.length; k++) idat.push(pngChunk("IDAT", z.subarray(cuts[k]!, cuts[k + 1]!)));
  const head = new Uint8Array(13);
  const hv = new DataView(head.buffer);
  hv.setUint32(0, spec.width);
  hv.setUint32(4, spec.height);
  head[8] = spec.depth;
  head[9] = spec.type;
  head[12] = spec.interlace;
  const parts = [Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10), pngChunk("IHDR", head)];
  if (spec.palette) parts.push(pngChunk("PLTE", spec.palette));
  if (spec.trns) parts.push(pngChunk("tRNS", spec.trns));
  if (spec.extraChunk) parts.push(pngChunk("tEXt", enc("Comment\0made in code")));
  parts.push(...idat, pngChunk("IEND", new Uint8Array(0)));
  return concat(parts);
}

function randomPngSpec(): PngSpec {
  const shape = pick([[0, [1, 2, 4, 8, 16]], [2, [8, 16]], [3, [1, 2, 4, 8]], [4, [8, 16]], [6, [8, 16]]] as const);
  const type = shape[0];
  const depth = pick(shape[1]);
  const bad = rnd() < 0.05;
  const spec: PngSpec = {
    width: 1 + int(40),
    height: 1 + int(40),
    depth,
    type,
    interlace: rnd() < 0.5 ? 1 : 0,
    zlib: { level: int(10), strategy: pick([constants.Z_DEFAULT_STRATEGY, constants.Z_FILTERED, constants.Z_HUFFMAN_ONLY, constants.Z_RLE, constants.Z_FIXED]), memLevel: 1 + int(9), windowBits: 9 + int(7) },
    splits: 1 + int(4),
    badRate: 0.02,
    extraChunk: rnd() < 0.2,
  };
  if (type === 3) {
    const entries = 1 + int(1 << depth);
    spec.palette = randBytes(3 * entries + (rnd() < 0.2 ? int(4) : 0));
    if (rnd() < 0.6) spec.trns = randBytes(int((1 << depth) + 2));
  } else if (type === 0 && rnd() < 0.4) {
    spec.trns = randBytes(2);
  } else if (type === 2 && rnd() < 0.4) {
    spec.trns = randBytes(pick([6, 6, 2, 7]));
  } else if (rnd() < 0.05) {
    spec.palette = randBytes(6);
  }
  if (bad) spec.type = pick([1, 5, 7]);
  return spec;
}

// ---- TGA: made in code, cut short and changed --------------------------------------------------------------------

{
  const SEC = "tga";
  const cases: Uint8Array[] = [];
  // every image type and depth, both origins, IDs, RLE or not, colour maps
  for (let i = 0; i < 700; i++) {
    const spec = randomTgaSpec();
    const tga = makeTga(spec);
    cases.push(tga);
    if (i % 5 === 0) cases.push(...damaged(tga));
  }
  // every size from 1 x 1 up, uncompressed true colour
  for (const [w, h] of [
    [1, 1],
    [2, 1],
    [1, 2],
    [300, 200],
  ] as const) {
    for (const depth of [8, 16, 24, 32]) {
      const t = makeTga({ type: 2, depth, width: w, height: h, topOrigin: false, idLength: 0, rle: false, interleave: 0 });
      cases.push(t, makeTga({ type: 10, depth, width: w, height: h, topOrigin: true, idLength: 3, rle: true, interleave: 0 }));
    }
  }
  for (const c of cases) {
    cmp(SEC, () => wasm.strict(700, [c]), () => readTga(c), () => `a ${c.length}-byte TGA, first bytes ${Array.from(c.subarray(0, 18)).join(" ")}`);
    cmp(SEC, () => wasm.strict(702, [c]), () => tgaPng(c), () => `tgaPng of a ${c.length}-byte TGA`);
  }
  report(SEC, "TGAs (readTga and tgaPng): every type, depth, origin, ID, RLE and colour map; cut short and changed");
}

// ---- PNG: made in code, cut short and changed --------------------------------------------------------------------

{
  const SEC = "png";
  const cases: Uint8Array[] = [];
  for (let i = 0; i < 1400; i++) {
    const spec = randomPngSpec();
    const png = makePng(spec);
    cases.push(png);
    if (i % 4 === 0) cases.push(...damaged(png));
  }
  // Node's zlib at every level and strategy, on text and on noise
  for (let level = 0; level <= 9; level++) {
    for (const strategy of [constants.Z_DEFAULT_STRATEGY, constants.Z_FILTERED, constants.Z_HUFFMAN_ONLY, constants.Z_RLE, constants.Z_FIXED]) {
      const spec: PngSpec = { width: 37, height: 23, depth: 8, type: 6, interlace: 0, zlib: { level, strategy, memLevel: 8, windowBits: 15 }, splits: 2, badRate: 0, extraChunk: false };
      cases.push(makePng(spec));
    }
  }
  for (const c of cases) {
    cmp(SEC, () => wasm.strict(900, [c]), () => decodePng(c), () => `a ${c.length}-byte PNG, first bytes ${Array.from(c.subarray(0, 33)).join(" ")}`);
  }
  // inflateZlib on the IDAT streams of Node's zlib, and damaged
  for (let i = 0; i < 300; i++) {
    const raw = bytesOf(1 + int(3000));
    const z = new Uint8Array(deflateSync(raw, { level: int(10), strategy: constants.Z_DEFAULT_STRATEGY, windowBits: 9 + int(7) }));
    cases.length = 0;
    cases.push(z, ...damaged(z));
    for (const c of cases) cmp(SEC, () => wasm.strict(902, [c]), () => inflateZlib(c), () => `inflateZlib of ${c.length} bytes`);
  }
  // headers and chunks made wrong on purpose: short IHDR bodies (their missing bytes read as undefined in the TypeScript),
  // no header, no palette, a bad zlib header, a chunk longer than the file
  const sig = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10);
  const head = (w: number, h: number, depth: number, type: number, interlace: number): Uint8Array => {
    const out = new Uint8Array(13);
    const v = new DataView(out.buffer);
    v.setUint32(0, w);
    v.setUint32(4, h);
    out[8] = depth;
    out[9] = type;
    out[12] = interlace;
    return out;
  };
  const z = new Uint8Array(deflateSync(new Uint8Array(12)));
  const hand: Uint8Array[] = [
    sig,
    concat([sig, pngChunk("IHDR", new Uint8Array(4))]),
    concat([sig, pngChunk("IHDR", new Uint8Array(9))]),
    concat([sig, pngChunk("IHDR", new Uint8Array(10))]),
    concat([sig, pngChunk("IHDR", new Uint8Array(13))]),
    concat([sig, pngChunk("IHDR", head(0, 3, 8, 2, 0)), pngChunk("IDAT", z), pngChunk("IEND", new Uint8Array(0))]),
    concat([sig, pngChunk("IEND", new Uint8Array(0))]),
    concat([sig, pngChunk("IHDR", head(2, 2, 8, 3, 0)), pngChunk("IDAT", z)]),
    concat([sig, pngChunk("IHDR", head(2, 2, 16, 3, 0)), pngChunk("PLTE", new Uint8Array(6)), pngChunk("IDAT", z)]),
    concat([sig, pngChunk("IHDR", head(2, 2, 4, 2, 0)), pngChunk("IDAT", z)]),
    concat([sig, pngChunk("IHDR", head(2, 2, 8, 6, 2)), pngChunk("IDAT", z)]),
    concat([sig, pngChunk("IHDR", head(2, 2, 8, 6, 0)), pngChunk("IDAT", Uint8Array.of(0x78, 0x00, 1, 2))]),
    concat([sig, pngChunk("IHDR", head(2, 2, 8, 6, 0)), pngChunk("IDAT", z), Uint8Array.of(0, 0, 1, 0, 73, 68, 65, 84, 1, 2)]),
    concat([sig, pngChunk("IHDR", head(2, 2, 8, 6, 0)), pngChunk("IDAT", z), Uint8Array.of(0, 0, 0, 0)]),
    concat([sig, pngChunk("IHDR", head(1, 1, 8, 6, 0)), pngChunk("IDAT", Uint8Array.of(0x78, 0x9c, 0x03, 0x00, 0x00, 0x00, 0x00, 0x01))]),
    concat([sig, pngChunk("IHDR", head(2, 2, 8, 0, 0)), pngChunk("IDAT", z), pngChunk("tRNS", new Uint8Array(1))]),
  ];
  for (const c of hand) {
    cmp(SEC, () => wasm.strict(900, [c]), () => decodePng(c), () => `a hand-made ${c.length}-byte PNG`);
  }
  report(SEC, `PNGs (decodePng and inflateZlib): every colour type and depth, palettes with tRNS, interlaced and not, every filter, several IDATs, cut short and changed, and ${hand.length} made wrong on purpose`);
}

// ---- unfilterRows and adam7Rows (png's operations 903 and 904) ------------------------------------------------------

{
  const SEC = "interlace";
  for (let i = 0; i < 1500; i++) {
    const w = 1 + int(40);
    const h = 1 + int(40);
    const channels = 1 + int(4);
    const depth = pick([1, 2, 4, 8, 16]);
    const bits = channels * depth;
    const stride = Math.ceil((w * bits) / 8);
    // the rows exactly as the picture needs them, sometimes short or long
    const len = (stride + 1) * h + pick([0, 0, 0, -1, 1]);
    const raw = filteredRows(h, stride, 0.02).subarray(0, Math.max(0, len));
    cmp(SEC, () => wasm.strict(903, [raw, w, h, channels, depth]), () => unfilterRows(raw, w, h, channels, depth), () => `unfilterRows ${w} x ${h}, ${channels} channels, ${depth} bits`);
    const passes = concat(
      ADAM7.flatMap(([x0, y0, dx, dy]) => {
        const pw = w > x0! ? Math.ceil((w - x0!) / dx!) : 0;
        const ph = h > y0! ? Math.ceil((h - y0!) / dy!) : 0;
        return pw === 0 || ph === 0 ? [] : [filteredRows(ph, Math.ceil((pw * bits) / 8), 0.02)];
      }),
    ).subarray(0, Math.max(0, passesLength(w, h, bits) + pick([0, 0, -1, 1])));
    cmp(SEC, () => wasm.strict(904, [passes, w, h, channels, depth]), () => adam7Rows(passes, w, h, channels, depth), () => `adam7Rows ${w} x ${h}, ${channels} channels, ${depth} bits`);
  }
  report(SEC, "unfilterRows and adam7Rows (png's operations 903 and 904), exact, short and long rows");
}

/** the bytes of a picture's seven Adam7 passes, one filter byte to each row */
function passesLength(w: number, h: number, bits: number): number {
  let n = 0;
  for (const [x0, y0, dx, dy] of ADAM7) {
    const pw = w > x0! ? Math.ceil((w - x0!) / dx!) : 0;
    const ph = h > y0! ? Math.ceil((h - y0!) / dy!) : 0;
    if (pw && ph) n += (Math.ceil((pw * bits) / 8) + 1) * ph;
  }
  return n;
}

// ---- encodePng and pngOf on random pixels ---------------------------------------------------------------------------

{
  const SEC = "encode";
  for (let i = 0; i < 160; i++) {
    const w = i < 20 ? 1 + int(8) : 1 + int(512);
    const h = i < 20 ? 1 + int(8) : 1 + int(i < 100 ? 64 : 512);
    const channels = pick([3, 4] as const);
    const px = bytesOf(w * h * channels);
    cmp(SEC, () => wasm.strict(901, [w, h, channels, px]), () => encodePng(w, h, channels, px), () => `encodePng ${w} x ${h}, ${channels} channels`);
    const rgba = bytesOf(w * h * 4);
    cmp(SEC, () => wasm.strict(701, [w, h, rgba]), () => pngOf(w, h, rgba), () => `pngOf ${w} x ${h}`);
  }
  report(SEC, "encodePng (3 and 4 channels) and pngOf on random pixels, 1 x 1 to 512 x 512: byte for byte");
}

// ---- imageMime and pictureOf ----------------------------------------------------------------------------------------

{
  const SEC = "picture";
  const heads: Uint8Array[] = [
    Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a),
    Uint8Array.of(0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46),
    enc("GIF89a"),
    enc("RIFF\0\0\0\0WEBPVP8 "),
    enc("RIFF\0\0\0\0WAVE"),
    enc("BM\0\0\0\0"),
    Uint8Array.of(0, 0, 2, 0, 0, 0, 0, 0),
    enc("DDS |"),
    Uint8Array.of(0x49, 0x49, 0x2a, 0),
    enc("MM\0*"),
    Uint8Array.of(0, 0),
    new Uint8Array(0),
  ];
  const names = ["a.tga", "A.TGA", "b.Tga", "c.png", "d.tgax", "tga", ".tga", "e.TGA ", "f.tgA", "g.jpg", ""];
  for (const h of heads) {
    const tail = randBytes(int(60));
    const bytes = concat([h, tail]);
    cmp(SEC, () => wasm.strict(800, [bytes]), () => imageMimeTs(bytes), () => `imageMime of ${Array.from(bytes.subarray(0, 12)).join(" ")}`);
    for (const name of names) {
      cmp(SEC, () => wasm.strict(801, [bytes, name]), () => pictureOf(bytes, name), () => `pictureOf "${name}" of ${Array.from(bytes.subarray(0, 12)).join(" ")}`);
    }
  }
  for (let i = 0; i < 400; i++) {
    const bytes = randBytes(int(40));
    cmp(SEC, () => wasm.strict(800, [bytes]), () => imageMimeTs(bytes), () => `imageMime of random bytes`);
    const name = pick(names);
    cmp(SEC, () => wasm.strict(801, [bytes, name]), () => pictureOf(bytes, name), () => `pictureOf "${name}" of random bytes`);
  }
  // a real TGA and a damaged one, named .tga (decoded), and as another name (not)
  for (let i = 0; i < 120; i++) {
    const tga = makeTga(randomTgaSpec());
    for (const b of [tga, ...damaged(tga)]) {
      for (const name of ["x.tga", "x.png"]) {
        cmp(SEC, () => wasm.strict(801, [b, name]), () => pictureOf(b, name), () => `pictureOf "${name}" of a ${b.length}-byte TGA`);
      }
    }
  }
  report(SEC, "imageMime and pictureOf: PNG, JPEG, GIF, WebP, BMP, TGA, DDS, TIFF and random bytes, with TGA names");
}

// ---- every sample under ~/Desktop/openvwx-scratch/version-samples -------------------------------------------------

{
  const SEC = "samples";
  const root = join(homedir(), "Desktop/openvwx-scratch/version-samples");
  let files: string[] = [];
  try {
    files = readdirSync(root, { recursive: true }).map(String).filter((f) => /\.(png|tga)$/i.test(f));
  } catch {
    console.log(`     no sample folder at ${root}`);
  }
  let seen = 0;
  for (const f of files) {
    const path = join(root, f);
    if (statSync(path).size > 50 * 1024 * 1024) continue;
    seen++;
    const bytes = new Uint8Array(readFileSync(path));
    if (/\.png$/i.test(f)) {
      cmp(SEC, () => wasm.strict(900, [bytes]), () => decodePng(bytes), () => `sample ${f}`);
    } else {
      cmp(SEC, () => wasm.strict(700, [bytes]), () => readTga(bytes), () => `sample ${f}`);
      cmp(SEC, () => wasm.strict(702, [bytes]), () => tgaPng(bytes), () => `sample ${f} as PNG`);
    }
  }
  report(SEC, `every .png and .tga under the samples folder (${seen} files, over 50 MB skipped)`);
}

// ---- one 2048 x 2048 picture each way, timed ------------------------------------------------------------------------

function best(f: () => unknown, n: number): number {
  let b = Infinity;
  for (let i = 0; i < n; i++) {
    const t = performance.now();
    f();
    b = Math.min(b, performance.now() - t);
  }
  return b;
}

{
  const W = 2048;
  const H = 2048;
  const px = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const at = 4 * (y * W + x);
      px[at] = (x * 3 + y * 5) & 255;
      px[at + 1] = ((x * y) >> 4) & 255;
      px[at + 2] = (x ^ y) & 255;
      px[at + 3] = 255;
    }
  // the picture as a PNG (TypeScript, once), then decoded both ways, and encoded both ways
  const png = encodePng(W, H, 4, px);
  const dts = best(() => decodePng(png), 2);
  const dw = best(() => wasm.strict(900, [png]), 2);
  const eq1 = differ(wasm.strict(900, [png]), decodePng(png)) === "";
  check(eq1, `decodePng of a ${W} x ${H} PNG (${png.length.toLocaleString("en")} bytes) is the same both ways`);
  console.log(`     decodePng ${W} x ${H}: ${dts.toFixed(0)} ms TypeScript, ${dw.toFixed(0)} ms codecs.wasm`);
  const ets = best(() => encodePng(W, H, 4, px), 2);
  const ew = best(() => wasm.strict(901, [W, H, 4, px]), 2);
  const eq2 = differ(wasm.strict(901, [W, H, 4, px]), encodePng(W, H, 4, px)) === "";
  check(eq2, `encodePng ${W} x ${H} gives the same bytes both ways`);
  console.log(`     encodePng ${W} x ${H}: ${ets.toFixed(0)} ms TypeScript, ${ew.toFixed(0)} ms codecs.wasm`);
  // a TGA of the same pixels, 32 bits, uncompressed, and run-length packed
  const tgaHead = (type: number): Uint8Array => {
    const h = new Uint8Array(18);
    h[2] = type;
    h.set(le16(W), 12);
    h.set(le16(H), 14);
    h[16] = 32;
    h[17] = 8;
    return h;
  };
  const bgra = new Uint8Array(px.length);
  for (let i = 0; i < px.length; i += 4) {
    bgra[i] = px[i + 2]!;
    bgra[i + 1] = px[i + 1]!;
    bgra[i + 2] = px[i]!;
    bgra[i + 3] = px[i + 3]!;
  }
  const tga = concat([tgaHead(2), bgra]);
  const tts = best(() => tgaPng(tga), 2);
  const tw = best(() => wasm.strict(702, [tga]), 2);
  const eq3 = differ(wasm.strict(702, [tga]), tgaPng(tga)) === "";
  check(eq3, `tgaPng of a ${W} x ${H} 32-bit TGA gives the same PNG both ways`);
  console.log(`     tgaPng ${W} x ${H}: ${tts.toFixed(0)} ms TypeScript, ${tw.toFixed(0)} ms codecs.wasm`);
  const rle = concat([tgaHead(10), Uint8Array.from({ length: 0 }), ...rleOf(bgra)]);
  check(differ(wasm.strict(702, [rle]), tgaPng(rle)) === "", `tgaPng of the same picture run-length packed gives the same PNG both ways`);
  const rts = best(() => tgaPng(rle), 2);
  const rw = best(() => wasm.strict(702, [rle]), 2);
  console.log(`     tgaPng ${W} x ${H}, run-length packed: ${rts.toFixed(0)} ms TypeScript, ${rw.toFixed(0)} ms codecs.wasm`);
}

/** the pixels of a 32-bit picture packed as TGA run-length packets (runs of up to 128 of one pixel, or of its own) */
function rleOf(bgra: Uint8Array): Uint8Array[] {
  const n = bgra.length / 4;
  const out: Uint8Array[] = [];
  let i = 0;
  const same = (a: number, b: number): boolean => bgra[4 * a]! === bgra[4 * b]! && bgra[4 * a + 1]! === bgra[4 * b + 1]! && bgra[4 * a + 2]! === bgra[4 * b + 2]! && bgra[4 * a + 3]! === bgra[4 * b + 3]!;
  while (i < n) {
    let run = 1;
    while (i + run < n && run < 128 && same(i, i + run)) run++;
    if (run >= 2) {
      out.push(Uint8Array.of(0x80 | (run - 1)), bgra.subarray(4 * i, 4 * i + 4));
      i += run;
    } else {
      const count = Math.min(128, n - i);
      out.push(Uint8Array.of(count - 1), bgra.subarray(4 * i, 4 * (i + count)));
      i += count;
    }
  }
  return out;
}

// ---- routing: index.ts through the module, then with no module ----------------------------------------------------

{
  const img = randomTgaSpec();
  // 64 x 48 at 32 bits: above readTga's threshold, so the module reads it
  const tga = makeTga({ ...img, type: 10, depth: 32, width: 64, height: 48, map: undefined, rle: true, interleave: 0 });
  const png = makePng({ width: 9, height: 7, depth: 8, type: 6, interlace: 1, zlib: { level: 6, strategy: 0, memLevel: 8, windowBits: 15 }, splits: 2, badRate: 0, extraChunk: true });
  const rgba = bytesOf(5 * 6 * 4);
  const same = (a: unknown, b: unknown): boolean => differ(a, b) === "";
  check(
    same(routed.readTga(tga), readTga(tga)) &&
      same(routed.tgaPng(tga), tgaPng(tga)) &&
      same(routed.decodePng(png), decodePng(png)) &&
      same(routed.pngOf(5, 6, rgba), pngOf(5, 6, rgba)) &&
      same(routed.encodePng(5, 6, 4, rgba), encodePng(5, 6, 4, rgba)) &&
      same(routed.inflateZlib(new Uint8Array(deflateSync(rgba))), rgba) &&
      same(routed.imageMime(png), imageMimeTs(png)) &&
      same(routed.pictureOf(tga, "x.tga"), pictureOf(tga, "x.tga")),
    "index.ts with the module gives the TypeScript's values for TGA, PNG and picture",
  );
}

await wasm.use(null);
check(!wasm.inUse(), "with wasm.use(null), no module is in use");
{
  const tga = makeTga({ type: 10, depth: 24, width: 30, height: 20, topOrigin: true, idLength: 4, rle: true, interleave: 0, map: undefined });
  const png = makePng({ width: 30, height: 20, depth: 16, type: 2, interlace: 0, zlib: { level: 9, strategy: 0, memLevel: 8, windowBits: 15 }, splits: 3, badRate: 0, extraChunk: false });
  const rgba = bytesOf(30 * 20 * 4);
  const same = (a: unknown, b: unknown): boolean => differ(a, b) === "";
  let ok = same(routed.readTga(tga), readTga(tga)) && same(routed.tgaPng(tga), tgaPng(tga));
  ok = ok && same(routed.decodePng(png), decodePng(png)) && same(routed.pngOf(30, 20, rgba), pngOf(30, 20, rgba));
  ok = ok && same(routed.encodePng(30, 20, 3, rgba.subarray(0, 30 * 20 * 3)), encodePng(30, 20, 3, rgba.subarray(0, 30 * 20 * 3)));
  ok = ok && same(routed.imageMime(png), imageMimeTs(png)) && same(routed.pictureOf(tga, "x.TGA"), pictureOf(tga, "x.TGA"));
  check(ok, "with wasm.use(null), index.ts's TGA, PNG and picture functions give the TypeScript's values");
  const broke = run(() => routed.decodePng(new Uint8Array([1, 2, 3])));
  const want = run(() => decodePng(new Uint8Array([1, 2, 3])));
  check("error" in broke && "error" in want && broke.error === want.error, `with no module, a bad PNG throws the same error: "${"error" in broke ? broke.error : ""}"`);
}

console.log(`\n${failures ? `${failures} FAILED` : "all passed"}`);
process.exit(failures ? 1 : 0);
