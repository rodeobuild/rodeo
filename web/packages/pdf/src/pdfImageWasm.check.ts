// Checks pdfImage and pictureKindOf (pdfImage.ts) against the module's operations 207 and 208 (vwx/rust/src/pdf_write/write_image.rs),
// to the bit. Run from web/:
//   npx tsx packages/pdf/src/pdfImageWasm.check.ts
// Made-up pictures (seeded): PNGs of every colour type and bit depth, interlaced or not, with palettes, transparency
// and colour keys, split IDATs, corrupt and cut-short streams, and JPEGs with every frame kind, component count, Adobe
// marks and odd lengths; then pictures of other formats and headers. Then the PNG and JPEG pictures under
// ~/Desktop/openvwx-scratch (every PICTURE_STRIDE-th, default 40). A trap or a difference is a failure; a hand-off to the
// TypeScript is counted, and the TypeScript answers it. The largest picture is timed warm, both ways.

import { lstatSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { deflate } from "@rodeo.build/codecs";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { pdfImage, pictureKindOf } from "./pdfImage.ts";
import { wasm } from "./wasm.ts";

const MODULE = await WebAssembly.compile(readFileSync(new URL("../pdf.wasm", import.meta.url)));
await wasm.use(MODULE);

let failures = 0;
let compared = 0;
let handed = 0;
let pictures_ok = 0;
let masks = 0;
const fail = (what: string): void => {
  failures++;
  console.log(`FAIL ${what}`);
};

/** mulberry32: a seeded generator, so a failing case can be run again. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const bytesOf = (...parts: (number | string | ArrayLike<number>)[]): Uint8Array => {
  const out: number[] = [];
  for (const p of parts) {
    if (typeof p === "number") out.push(p & 0xff);
    else if (typeof p === "string") for (const c of p) out.push(c.charCodeAt(0));
    else for (let i = 0; i < p.length; i++) out.push(p[i]!);
  }
  return Uint8Array.from(out);
};
const be32 = (n: number): number[] => [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];

function chunk(type: string, data: ArrayLike<number>): Uint8Array {
  return bytesOf(be32(data.length), type, data, [0, 0, 0, 0]);
}

/** A PNG: its header, optional palette and transparency, its IDAT (split or not) and whatever else the case adds. */
function makePng(r: () => number): Uint8Array {
  const pick = <T,>(a: readonly T[]): T => a[Math.floor(r() * a.length)]!;
  const colour = pick([0, 2, 3, 4, 6, 0, 2, 3, 1, 5]);
  const depth = pick([1, 2, 4, 8, 8, 16, 16, 3]);
  const channels = [1, 0, 3, 1, 2, 0, 4][colour] ?? 0;
  const w = 1 + Math.floor(r() * 13);
  const h = 1 + Math.floor(r() * 9);
  const interlaced = r() < 0.2;
  const rowBytes = Math.ceil((w * channels * depth) / 8);
  const raw: number[] = [];
  const rows = interlaced ? h * 2 + 3 : h;
  for (let y = 0; y < rows; y++) {
    raw.push(Math.floor(r() * 5) % 256);
    for (let x = 0; x < (interlaced ? rowBytes + 2 : rowBytes); x++) raw.push(Math.floor(r() * 256));
  }
  const chunks: Uint8Array[] = [];
  chunks.push(chunk("IHDR", bytesOf(be32(w), be32(h), depth, colour, 0, 0, interlaced ? 1 : 0)));
  if (colour === 3 || (r() < 0.2 && colour !== 1)) {
    const n = 1 + Math.floor(r() * (colour === 3 ? 40 : 10));
    chunks.push(chunk("PLTE", Uint8Array.from({ length: 3 * n + (r() < 0.1 ? 1 : 0) }, () => Math.floor(r() * 256))));
  }
  if (r() < 0.5) {
    const len = Math.floor(r() * (colour === 3 ? 30 : 8));
    const alphas = Uint8Array.from({ length: len }, () => (r() < 0.3 ? 255 : Math.floor(r() * 256)));
    if (colour === 2 && r() < 0.5) {
      const key = [0, 1, 2].map(() => (r() < 0.5 ? 0 : Math.floor(r() * 256)));
      chunks.push(chunk("tRNS", bytesOf(0, key[0]!, 0, key[1]!, 0, key[2]!)));
    } else if (colour === 0 && r() < 0.5) {
      chunks.push(chunk("tRNS", bytesOf(0, Math.floor(r() * 256))));
    } else chunks.push(chunk("tRNS", alphas));
  }
  if (r() < 0.2) chunks.push(chunk("gAMA", bytesOf(be32(45455))));
  const z = r() < 0.04 ? Uint8Array.from({ length: 1 + Math.floor(r() * 30) }, () => Math.floor(r() * 256)) : deflate(Uint8Array.from(raw));
  if (r() < 0.3 && z.length > 2) {
    const cut = 1 + Math.floor(r() * (z.length - 1));
    chunks.push(chunk("IDAT", z.subarray(0, cut)), chunk("IDAT", z.subarray(cut)));
  } else chunks.push(chunk("IDAT", z));
  chunks.push(chunk("IEND", new Uint8Array(0)));
  const png = bytesOf([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const all = [png, ...chunks];
  const total = all.reduce((n, c) => n + c.length, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of all) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

/** A JPEG: some segments, then a frame (or none), with odd sizes, component counts and bit depths. */
function makeJpeg(r: () => number): Uint8Array {
  const pick = <T,>(a: readonly T[]): T => a[Math.floor(r() * a.length)]!;
  const parts: number[] = [0xff, 0xd8];
  const seg = (marker: number, data: number[]): void => {
    parts.push(0xff, marker, ((data.length + 2) >> 8) & 0xff, (data.length + 2) & 0xff, ...data);
  };
  if (r() < 0.5) seg(0xee, [...Array.from("Adobe", (c) => c.charCodeAt(0)), 0, 100, 0, 0, 0, 0, 0]);
  if (r() < 0.3) parts.push(0xff, 0xff, 0xff, 0x01);
  if (r() < 0.3) seg(0xe0, [1, 2, 3]);
  if (r() < 0.3) seg(0xc4, [0, 1, 2, 3]);
  if (r() < 0.2) parts.push(0xff, 0xd0);
  if (r() < 0.9) {
    const comps = pick([1, 3, 4, 3, 3, 2]);
    const bpc = pick([8, 8, 8, 12, 16]);
    const h = pick([1, 2, 16, 33, 0, 30000, 20001]);
    const w = pick([1, 3, 20, 64, 0, 25000]);
    const data = [bpc, (h >> 8) & 0xff, h & 0xff, (w >> 8) & 0xff, w & 0xff, comps, ...Array.from({ length: comps * 3 }, () => 1)];
    const marker = pick([0xc0, 0xc0, 0xc1, 0xc2, 0xc4, 0xc8, 0xcc, 0xc3]);
    seg(marker, data);
  }
  for (let k = 0; k < Math.floor(r() * 30); k++) parts.push(Math.floor(r() * 256));
  if (r() < 0.2) parts.splice(Math.floor(r() * parts.length), 0, 0xff, 0x00);
  return Uint8Array.from(parts);
}

/** Pictures of other formats, and the odd headers pictureKindOf reads. */
function makeOther(r: () => number): Uint8Array {
  const pick = <T,>(a: readonly T[]): T => a[Math.floor(r() * a.length)]!;
  const head = pick(["GIF89a", "BM", "RIFF", "II*\u0000", "MM\u0000*", "\u0000\u0000\u0000\u0018ftypheic", "\u0089PNG\r\n\u001a\n", "\u0089PNG", "ÿØ", "", "ÿ"]);
  const sizes = [0, 1, 2, 4, 9, 16, 20, 24, 28, 40];
  const big = r() < 0.3 ? [0, 0, 0x4e, 0x20 + 1, 0, 0, 0x4e, 0x20 + 1] : [];
  const out = bytesOf(head, "WEBP", ...big);
  const len = pick(sizes);
  const extra = Uint8Array.from({ length: len }, () => Math.floor(r() * 256));
  return bytesOf(out, extra);
}

const cases: { name: string; bytes: Uint8Array }[] = [];
const r = rng(20261211);
for (let k = 0; k < 1500; k++) {
  const bytes = makePng(r);
  cases.push({ name: `png ${k}`, bytes });
  if (r() < 0.25) cases.push({ name: `png cut ${k}`, bytes: bytes.subarray(0, Math.floor(r() * bytes.length)) });
  if (r() < 0.25) {
    const b = Uint8Array.from(bytes);
    for (let j = 0; j < 1 + Math.floor(r() * 4); j++) b[Math.floor(r() * b.length)] = Math.floor(r() * 256);
    cases.push({ name: `png scrambled ${k}`, bytes: b });
  }
}
for (let k = 0; k < 1000; k++) {
  const bytes = makeJpeg(r);
  cases.push({ name: `jpeg ${k}`, bytes });
  if (r() < 0.2) cases.push({ name: `jpeg cut ${k}`, bytes: bytes.subarray(0, Math.floor(r() * bytes.length)) });
}
for (let k = 0; k < 500; k++) cases.push({ name: `other ${k}`, bytes: makeOther(r) });
for (let k = 0; k < 200; k++) cases.push({ name: `random ${k}`, bytes: Uint8Array.from({ length: Math.floor(r() * 64) }, () => Math.floor(r() * 256)) });
cases.push({ name: "empty", bytes: new Uint8Array(0) });
// a PNG header over 20,000 pixels a side, and a header cut short
cases.push({ name: "png too big", bytes: bytesOf([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], be32(13), "IHDR", be32(50000), be32(3), [8, 2, 0, 0, 0], [0, 0, 0, 0]) });
cases.push({ name: "png header cut", bytes: bytesOf([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], be32(13), "IHDR", be32(5)) });

/** Compares one picture: pdfImage (or pictureKindOf) in TypeScript and in the module. */
function samePicture(name: string, bytes: Uint8Array): void {
  compared++;
  const want = pdfImage(bytes);
  let got: unknown;
  try {
    got = wasm.strict(207, bytes);
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      handed++;
      return;
    }
    fail(`${name}: pdfImage threw in the module: ${(e as Error).message}`);
    return;
  }
  if (want) pictures_ok++;
  if (want?.smask) masks++;
  const d = differ(want, got, "pdfImage");
  if (d) fail(`${name}: ${d}`);
  const kind = pictureKindOf(bytes);
  const k2 = wasm.strict(208, bytes);
  if (kind !== k2) fail(`${name}: pictureKindOf ${JSON.stringify(kind)} is not ${JSON.stringify(k2)}`);
}

let before = failures;
for (const c of cases) samePicture(c.name, c.bytes);
console.log(`${failures === before ? "ok  " : "FAIL"} ${cases.length} made-up pictures (${handed} handed over so far): pdfImage and pictureKindOf the same`);

// ---- the public pictures ----------------------------------------------------------------------------

const ROOT = join("/Users/cal", "Desktop", "openvwx-scratch");
const STRIDE = Math.max(1, Number(process.env.PICTURE_STRIDE ?? 40));
function walk(dir: string, out: string[]): void {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    let st;
    try {
      st = lstatSync(path);
    } catch {
      continue;
    }
    if (st.isSymbolicLink()) continue;
    if (st.isDirectory()) walk(path, out);
    else if (/\.(png|jpe?g)$/i.test(name) && st.size < 4_000_000) out.push(path);
  }
}
const pictures: string[] = [];
try {
  walk(ROOT, pictures);
} catch (e) {
  // no scratch folder on this machine: only the made-up pictures are checked
  console.log(`no public pictures read: ${(e as Error).message}`);
}
pictures.sort();
before = failures;
let public_ = 0;
let largest: { path: string; bytes: Uint8Array } | null = null;
for (let i = 0; i < pictures.length; i += STRIDE) {
  const bytes = new Uint8Array(readFileSync(pictures[i]!));
  samePicture(pictures[i]!, bytes);
  public_++;
  if (!largest || bytes.length > largest.bytes.length) largest = { path: pictures[i]!, bytes };
}
console.log(`${failures === before ? "ok  " : "FAIL"} ${public_} public pictures (stride ${STRIDE} of ${pictures.length}): pdfImage and pictureKindOf the same`);

// ---- timing ---------------------------------------------------------------------------------------

function time(fn: () => unknown, runs: number): number {
  fn();
  let best = Infinity;
  for (let k = 0; k < runs; k++) {
    const t = performance.now();
    fn();
    best = Math.min(best, performance.now() - t);
  }
  return best;
}
if (largest) {
  const b = largest.bytes;
  const t = { module: time(() => wasm.call(207, b), 5), ts: time(() => pdfImage(b), 5) };
  console.log(`time largest public picture (${b.length} bytes): pdfImage module ${t.module.toFixed(2)} ms, TypeScript ${t.ts.toFixed(2)} ms`);
}
{
  // a 4000 by 4000 RGBA PNG, decoded, with an alpha mask: the decoded path's cost
  const side = 4000;
  const raw = new Uint8Array((side * 4 + 1) * side);
  for (let i = 0; i < raw.length; i++) raw[i] = (i * 31) & 0xff;
  for (let y = 0; y < side; y++) raw[y * (side * 4 + 1)] = 0;
  const z = deflate(raw);
  const big = bytesOf([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], chunk("IHDR", bytesOf(be32(side), be32(side), 8, 6, 0, 0, 0)), chunk("IDAT", Uint8Array.from(z)), chunk("IEND", new Uint8Array(0)));
  const t = { module: time(() => wasm.call(207, big), 3), ts: time(() => pdfImage(big), 3) };
  console.log(`time 4000 x 4000 RGBA PNG (decoded, with a soft mask): pdfImage module ${t.module.toFixed(2)} ms, TypeScript ${t.ts.toFixed(2)} ms`);
}

console.log(`${pictures_ok} pictures written (${masks} with a soft mask)`);
console.log(`${failures === 0 ? "ok" : "FAIL"}: ${compared} comparisons, ${handed} handed to the TypeScript, ${failures} failure${failures === 1 ? "" : "s"}`);
if (failures > 0) process.exit(1);
