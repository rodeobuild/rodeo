// Checks emf.wasm (the Rust in ../rust) against the TypeScript readers: the same page, or the same error message, to the bit.
// The WMF sections read WMF files; the EMF block reads EMF files (its builders are emf.check.ts's) and checks plusOnlyFile too.
// EMF+ files (plus-only, dual with no GDI drawing, embedded metafiles) are drawn by emf.wasm's EMF+ player too; a read a
// DataView would throw on is handed to the TypeScript and counted (it throws the same RangeError there).
// Run from web/:
//   npx tsx packages/emf/src/emfWasm.check.ts </dev/null
// On WMF files built here (the wmf.check.ts builders: placeable and plain headers, pens, brushes, fonts, the stock objects,
// paths, texts, DIBs, masks, clips and the rest of the records the reader handles), on thousands of made-up ones (random
// records, odd sizes and counts, and the same files cut short and with bytes changed), on every public WMF sample
// (EMF_SAMPLES, default ~/Desktop/openvwx-scratch/version-samples/wmf, recursively), and on one big file, timed both ways.
// Set EMF_WASM_ROUNDS for more made-up files (default 1). `npx tsx scripts/rust.ts check` makes sure emf.wasm was built
// from the Rust as it is.

import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { differ, HandedToTypeScript, NO_WASM } from "@rodeo.build/format";
import { encodePng } from "@rodeo.build/codecs";
import { readWmf as readWmfTs } from "./wmfRead.ts";
import { readEmf as readEmfTs } from "./read.ts";
import { plusOnlyFile as plusOnlyFileTs } from "./emfPlus.ts";
import { plusOnlyFile, readEmf, readWmf } from "./index.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../emf.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `emf.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

let compared = 0;
let handed = 0;
let firstDiff = "";

/** The TypeScript reader's page or error, and emf.wasm's: a trap fails, rather than falling back. */
function both(file: Uint8Array, ts: (b: Uint8Array) => unknown, rust: (b: Uint8Array) => unknown): { ts: unknown; rust: unknown } | null {
  const run = (f: () => unknown): unknown => {
    try {
      return { page: f() };
    } catch (e) {
      if (e instanceof WebAssembly.RuntimeError) return { trap: e.message };
      if (e instanceof HandedToTypeScript) return { handed: e.message };
      return { error: (e as Error).message };
    }
  };
  const t = run(() => ts(file));
  const r = run(() => rust(file));
  if (typeof r === "object" && r && "handed" in r) {
    handed++;
    return null;
  }
  return { ts: t, rust: r };
}

function compare(file: Uint8Array, what: string): void {
  const pair = both(file, (b) => readWmfTs(b), (b) => wasm.strict(1, [b]));
  if (!pair) return;
  compared++;
  const d = differ(pair.rust, pair.ts);
  if (d && !firstDiff) {
    firstDiff = `${what}: ${d}`;
    if (process.env.EMF_DEBUG_DIR) writeFileSync(join(process.env.EMF_DEBUG_DIR, "first-diff.bin"), file);
  }
}

// ---- WMF files built in code ------------------------------------------------------------------------------------

const le32 = (v: number): number[] => [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff];
const le16 = (v: number): number[] => [v & 0xff, (v >>> 8) & 0xff];
/** a record: its size in words (a 32-bit count), its function, and its parameters (padded to a word) */
const rec = (fn: number, params: number[]): number[] => {
  const body = params.length % 2 ? [...params, 0] : params;
  return [...le32((6 + body.length) / 2), ...le16(fn), ...body];
};
const zeros = (n: number): number[] => new Array(n).fill(0);
const s16 = (v: number): number[] => le16(v & 0xffff);

/** A WMF: the placeable header (when `frame` is given: left, top, right, bottom, units an inch) and a plain header, then the records. */
function wmf(records: number[][], frame: [number, number, number, number, number] | null = [0, 0, 1440, 720, 1440]): Uint8Array {
  const placeable = frame
    ? [...le32(0x9ac6cdd7), ...le16(0), ...s16(frame[0]), ...s16(frame[1]), ...s16(frame[2]), ...s16(frame[3]), ...le16(frame[4]), ...le32(0), ...le16(0)]
    : [];
  const header = [...le16(1), ...le16(9), ...le16(0x300), ...le32(0), ...le16(0), ...le32(0), ...le16(0)];
  const body = records.flat();
  const bytesOut = [...placeable, ...header, ...body, ...rec(0, [])];
  const at = placeable.length;
  const words = bytesOut.length / 2;
  bytesOut[at + 6] = words & 0xff;
  bytesOut[at + 7] = (words >>> 8) & 0xff;
  bytesOut[at + 8] = (words >>> 16) & 0xff;
  bytesOut[at + 9] = (words >>> 24) & 0xff;
  return new Uint8Array(bytesOut);
}

const moveTo = (x: number, y: number): number[] => rec(0x0214, [...s16(y), ...s16(x)]);
const lineTo = (x: number, y: number): number[] => rec(0x0213, [...s16(y), ...s16(x)]);
const rectangle = (l: number, t: number, r: number, b: number): number[] => rec(0x041b, [...s16(b), ...s16(r), ...s16(t), ...s16(l)]);
const polygon = (pts: [number, number][]): number[] => rec(0x0324, [...le16(pts.length), ...pts.flatMap(([x, y]) => [...s16(x), ...s16(y)])]);
const createPen = (style: number, width: number, colour: number): number[] => rec(0x02fa, [...le16(style), ...s16(width), ...s16(0), ...le32(colour)]);
const createBrush = (style: number, colour: number, hatch = 0): number[] => rec(0x02fc, [...le16(style), ...le32(colour), ...le16(hatch)]);
const selectObject = (i: number): number[] => rec(0x012d, le16(i));
const deleteObject = (i: number): number[] => rec(0x01f0, le16(i));
const setTextColor = (c: number): number[] => rec(0x0209, le32(c));
const bytesOf = (s: string): number[] => [...s].map((c) => c.charCodeAt(0) & 0xff);
const createFont = (height: number, weight: number, italic: boolean, face: string): number[] => {
  const name = [...bytesOf(face), ...zeros(32 - face.length)].slice(0, 32);
  return rec(0x02fb, [...s16(height), ...s16(0), ...s16(0), ...s16(0), ...s16(weight), italic ? 1 : 0, 0, 0, 0, 0, 0, 0, 0, ...name]);
};
const textOut = (x: number, y: number, text: string): number[] => {
  const b = bytesOf(text);
  const padded = b.length % 2 ? [...b, 0] : b;
  return rec(0x0521, [...le16(b.length), ...padded, ...s16(y), ...s16(x)]);
};
const extTextOut = (x: number, y: number, text: string, options: number, rect: [number, number, number, number]): number[] => {
  const b = bytesOf(text);
  const padded = b.length % 2 ? [...b, 0] : b;
  return rec(0x0a32, [...s16(y), ...s16(x), ...le16(b.length), ...le16(options), ...rect.flatMap((v) => s16(v)), ...padded]);
};
/** A DIB (BITMAPINFOHEADER, then 24-bit bits, bottom up); `px` gives each pixel's RGB. */
function dib24(w: number, h: number, px: (x: number, y: number) => [number, number, number]): number[] {
  const head = [...le32(40), ...le32(w), ...le32(h), ...le16(1), ...le16(24), ...le32(0), ...le32(0), ...le32(0), ...le32(0), ...le32(0), ...le32(0)];
  const stride = Math.ceil((w * 3) / 4) * 4;
  const bits: number[] = [];
  for (let file = 0; file < h; file++) {
    const y = h - 1 - file;
    const row: number[] = [];
    for (let x = 0; x < w; x++) row.push(...[...px(x, y)].reverse());
    while (row.length < stride) row.push(0);
    bits.push(...row);
  }
  return [...head, ...bits];
}
function stretchDib(dest: [number, number, number, number], src: [number, number, number, number], d: number[], rop = 0xcc0020): number[] {
  const [sx, sy, sw, sh] = src;
  const [dx, dy, dw, dh] = dest;
  return rec(0x0f43, [...le32(rop), ...le16(0), ...s16(sh), ...s16(sw), ...s16(sy), ...s16(sx), ...s16(dh), ...s16(dw), ...s16(dy), ...s16(dx), ...d]);
}
const RED = 0x0000ff;
const BLUE = 0xff0000;
const WHITE = 0xffffff;

const built: { what: string; file: Uint8Array }[] = [
  { what: "a placeable rectangle, red pen, blue brush", file: wmf([createPen(0, 20, RED), createBrush(0, BLUE), selectObject(0), selectObject(1), rectangle(0, 0, 400, 300)]) },
  { what: "a plain rectangle with a stock null pen and null brush", file: wmf([selectObject(0x8008), selectObject(0x8005), rectangle(10, 10, 50, 50)], null) },
  { what: "deleted slots reused", file: wmf([createPen(0, 1, RED), deleteObject(0), createPen(0, 3, WHITE), selectObject(0), rectangle(0, 0, 100, 100)]) },
  { what: "text in the default font", file: wmf([textOut(10, 20, "Hello")]) },
  { what: "a bold italic font", file: wmf([createFont(-24, 700, true, "Times New Roman"), selectObject(0), textOut(10, 20, "Bold")]) },
  { what: "text colour", file: wmf([setTextColor(RED), textOut(5, 5, "Red text")]) },
  { what: "ExtTextOut opaque and clipped", file: wmf([setTextColor(BLUE), extTextOut(10, 10, "Opaque", 2 | 4, [0, 0, 100, 50]), extTextOut(10, 60, "Clipped", 4, [0, 40, 60, 80])]) },
  { what: "a polygon", file: wmf([createBrush(0, BLUE), selectObject(0), polygon([[0, 0], [100, 0], [50, 80]])]) },
  { what: "polyline", file: wmf([createPen(0, 2, RED), selectObject(0), rec(0x0325, [...le16(3), ...s16(0), ...s16(0), ...s16(10), ...s16(10), ...s16(20), ...s16(0)])]) },
  { what: "a StretchDIB", file: wmf([stretchDib([0, 0, 40, 40], [0, 0, 2, 2], dib24(2, 2, (x) => (x ? [255, 0, 0] : [0, 0, 255])))]) },
  { what: "a masked picture", file: wmf([stretchDib([0, 0, 2, 2], [0, 0, 2, 2], dib24(2, 2, (x) => (x ? [0, 0, 0] : [255, 255, 255])), 0x8800c6), stretchDib([0, 0, 2, 2], [0, 0, 2, 2], dib24(2, 2, () => [255, 0, 0]), 0xee0086)]) },
  { what: "a plain file with a moved drawing", file: wmf([rectangle(500, 500, 600, 700)], null) },
  { what: "an arc, chord and pie", file: wmf([rec(0x0817, [...s16(0), ...s16(0), ...s16(0), ...s16(0), ...s16(90), ...s16(90), ...s16(10), ...s16(10)]), rec(0x0830, [...s16(0), ...s16(0), ...s16(0), ...s16(0), ...s16(90), ...s16(90), ...s16(10), ...s16(10)]), rec(0x081a, [...s16(0), ...s16(0), ...s16(0), ...s16(0), ...s16(90), ...s16(90), ...s16(10), ...s16(10)])]) },
  { what: "a clip and a rectangle in it", file: wmf([rec(0x0416, [...s16(0), ...s16(0), ...s16(100), ...s16(50)]), createBrush(0, BLUE), selectObject(0), rectangle(-10, -10, 200, 200)]) },
  { what: "a region-less empty file", file: wmf([]) },
  { what: "a bad header", file: new Uint8Array([9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9]) },
  { what: "a file of 4 bytes", file: new Uint8Array([1, 0, 9, 0]) },
];
for (const b of built) compare(b.file, b.what);
check(!firstDiff, `the built WMF files read the same (${built.length})${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

// ---- made-up files: random records, cut short and with bytes changed ----------------------------------------------

let seed = 9154;
const rand = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
const int = (lo: number, hi: number): number => lo + Math.floor(rand() * (hi - lo + 1));
const pick = <T>(a: readonly T[]): T => a[Math.floor(rand() * a.length)]!;
const word = (): number => {
  const r = rand();
  if (r < 0.45) return int(-40, 300) & 0xffff;
  if (r < 0.55) return 0;
  if (r < 0.62) return 0xffff;
  if (r < 0.75) return int(0, 8);
  return Math.floor(rand() * 65536);
};
const FUNCS = [
  0x0103, 0x0102, 0x0201, 0x0209, 0x012e, 0x020b, 0x020c, 0x020d, 0x020e, 0x020f, 0x0211, 0x0410, 0x0412, 0x001e, 0x0127, 0x0214, 0x0213, 0x0416, 0x0415, 0x0220,
  0x041b, 0x0418, 0x061c, 0x0817, 0x0830, 0x081a, 0x061d, 0x0324, 0x0325, 0x0538, 0x0521, 0x0a32, 0x0f43, 0x0b41, 0x0940, 0x0d33, 0x0922, 0x0b23, 0x02fa, 0x02fc,
  0x02fb, 0x06fe, 0x00f7, 0x01f9, 0x0142, 0x01f0, 0x012d, 0x0104, 0x0626, 0x012c, 0x0228, 0x0429, 0x0149, 0x0234, 0x0139, 0x0436, 0x0548, 0x0419, 0x041f, 0x012a,
  0x012b, 0x0106, 0x0107, 0x0108, 0x020a, 0x0231, 0x0105, 0x02fd, 0x06ff, 0x0037, 0x0035, 0x0000,
];
/** a random record: its function, its parameters mostly small words (so objects and clips get used), sometimes a DIB */
function randomRecord(): number[] {
  const fn = rand() < 0.85 ? pick(FUNCS) : int(0, 0x0fff);
  if (rand() < 0.05) {
    // a bogus size: too small, or past the file's end
    return [...le32(pick([0, 1, 2, 3, 4000])), ...le16(fn), ...zeros(4)];
  }
  if (fn === 0x0f43 || fn === 0x0b41 || fn === 0x0940 || fn === 0x0d33) {
    const d = dib24(int(1, 3), int(1, 3), () => [int(0, 255), int(0, 255), int(0, 255)]);
    return rec(fn, [...Array.from({ length: int(4, 12) }, () => word()), ...(rand() < 0.8 ? d : d.slice(0, int(0, d.length)))]);
  }
  const n = int(0, 14);
  const params: number[] = [];
  for (let k = 0; k < n; k++) params.push(...le16(word()));
  if (fn === 0x02fb && rand() < 0.5) return createFont(int(-30, 30), pick([0, 400, 700]), rand() < 0.5, pick(["Arial", "Courier New", "", "X"]));
  return rec(fn, params);
}
function madeUp(): Uint8Array {
  const frame: [number, number, number, number, number] | null = rand() < 0.6 ? [int(-200, 200), int(-200, 200), int(-200, 2000), int(-200, 2000), pick([1440, 720, 0, 100])] : null;
  const recs: number[][] = [];
  const count = int(0, 40);
  for (let k = 0; k < count; k++) recs.push(randomRecord());
  const file = wmf(recs, frame);
  const r = rand();
  if (r < 0.1) return file.slice(0, int(0, file.length));
  if (r < 0.2) {
    const copy = new Uint8Array(file);
    for (let k = 0; k < 1 + int(0, 4); k++) copy[int(0, copy.length - 1)] = int(0, 255);
    return copy;
  }
  return file;
}

const rounds = Number(process.env.EMF_WASM_ROUNDS ?? 1);
const madeUpCount = 3000 * rounds;
for (let k = 0; k < madeUpCount; k++) compare(madeUp(), `made-up file ${k}`);
check(!firstDiff, `${madeUpCount.toLocaleString("en")} made-up WMF files read the same, cut and scrambled too (${handed} handed to TypeScript)${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

// ---- public samples ------------------------------------------------------------------------------------------------

const sampleRoot = process.env.EMF_SAMPLES ?? `${process.env.HOME}/Desktop/openvwx-scratch/version-samples`;
const wmfFolder = join(sampleRoot, "wmf");
if (existsSync(wmfFolder)) {
  const files: string[] = [];
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.wmf$/i.test(name)) files.push(p);
    }
  };
  walk(wmfFolder);
  let sampleFirst = "";
  for (const f of files.sort()) {
    const b = new Uint8Array(readFileSync(f));
    const pair = both(b, (x) => readWmfTs(x), (x) => wasm.strict(1, [x]));
    if (!pair) continue;
    compared++;
    const d = differ(pair.rust, pair.ts);
    if (d && !sampleFirst) sampleFirst = `${f.slice(wmfFolder.length + 1)}: ${d}`;
  }
  check(!sampleFirst, `${files.length} public WMF samples read the same${sampleFirst ? `: ${sampleFirst}` : ""}`);
} else {
  console.log(`skip: no WMF samples at ${wmfFolder}`);
}

// ---- one big file, timed both ways (each run alone) ----------------------------------------------------------------

{
  const recs: number[][] = [];
  for (let k = 0; k < 50_000; k++) {
    const r = k % 7;
    if (r === 0) recs.push(rectangle(int(0, 2000), int(0, 2000), int(0, 2000), int(0, 2000)));
    else if (r === 1) recs.push(lineTo(int(0, 2000), int(0, 2000)));
    else if (r === 2) recs.push(moveTo(int(0, 2000), int(0, 2000)));
    else if (r === 3) recs.push(textOut(int(0, 2000), int(0, 2000), "Text " + k));
    else if (r === 4) recs.push(polygon([[int(0, 900), int(0, 900)], [int(0, 900), int(0, 900)], [int(0, 900), int(0, 900)]]));
    else if (r === 5) recs.push(selectObject(int(0, 2)));
    else recs.push(createPen(0, int(0, 4), int(0, 0xffffff)));
  }
  const big = wmf(recs);
  const t0 = performance.now();
  const tsPage = readWmfTs(big);
  const tsMs = performance.now() - t0;
  const t1 = performance.now();
  const rustPage = wasm.strict(1, [big]);
  const rustMs = performance.now() - t1;
  console.log(`big WMF file (${recs.length.toLocaleString("en")} records, ${big.length.toLocaleString("en")} bytes): TypeScript ${tsMs.toFixed(0)} ms, emf.wasm ${rustMs.toFixed(0)} ms`);
  const d = differ(rustPage, tsPage);
  check(!d, `the big WMF file reads the same${d ? `: ${d}` : ""}`);
}

// ---- EMF files built in code: the builders of emf.check.ts, and records placed at the offsets MS-EMF gives ---------------
// (the block keeps these helpers apart from the WMF ones above)

{
  let handedEmf = 0;
  let handedPlusOnly = 0;
  let comparedEmf = 0;
  let firstEmfDiff = "";
  const emfCheck = (ok: boolean, what: string): void => check(ok, what);
  /** The TypeScript's page or error and emf.wasm's for an EMF file; a hand-over is counted, not compared. */
  const compareEmf = (file: Uint8Array, what: string): void => {
    const pair = both(file, (b) => readEmfTs(b), (b) => wasm.strict(0, [b]));
    if (!pair) {
      handedEmf++;
      if (plusOnlyFileTs(file)) handedPlusOnly++;
      return;
    }
    comparedEmf++;
    const d = differ(pair.rust, pair.ts);
    if (d && !firstEmfDiff) {
      firstEmfDiff = `${what}: ${d}`;
      if (process.env.EMF_DEBUG_DIR) writeFileSync(join(process.env.EMF_DEBUG_DIR, "first-emf-diff.bin"), file);
    }
  };
  /** plusOnlyFile, as emfPlus.ts gives it and as emf.wasm does: the same boolean. */
  let plusFirst = "";
  const comparePlus = (file: Uint8Array, what: string): void => {
    const ts = plusOnlyFileTs(file);
    const rust = wasm.strict(2, [file]);
    if (rust !== ts && !plusFirst) plusFirst = `${what}: TypeScript ${ts}, emf.wasm ${String(rust)}`;
  };

// ---- building records ------------------------------------------------------------------------

const le32 = (v: number): number[] => [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff];
const le16 = (v: number): number[] => [v & 0xff, (v >>> 8) & 0xff];
const f32 = (v: number): number[] => {
  const b = new DataView(new ArrayBuffer(4));
  b.setFloat32(0, v, true);
  return [...new Uint8Array(b.buffer)];
};
const utf16 = (s: string): number[] => {
  const out: number[] = [];
  for (const ch of s) out.push(...le16(ch.charCodeAt(0)));
  return out;
};
/** pads to a multiple of four bytes */
const pad4 = (a: number[]): number[] => (a.length % 4 ? [...a, ...new Array(4 - (a.length % 4)).fill(0)] : a);
/** a record: its type and size, then the body (which starts at record offset 8) */
const rec = (type: number, body: number[]): number[] => {
  const b = pad4(body);
  return [...le32(type), ...le32(8 + b.length), ...b];
};
const zeros = (n: number): number[] => new Array(n).fill(0);
const RED = 0x0000ff;
const BLUE = 0xff0000;

/** An EMF file of records: a header for a device of `px` pixels that is `mm` millimetres, and a frame in 0.01 mm. */
function emf(records: number[][], px = 1000, mm = 254, frame = [0, 0, 25400, 25400]): Uint8Array {
  const hdr = [
    ...le32(1),
    ...le32(108),
    ...zeros(16),
    ...le32(frame[0]),
    ...le32(frame[1]),
    ...le32(frame[2]),
    ...le32(frame[3]),
    ...le32(0x464d4520),
    ...le32(0x10000),
    ...le32(0),
    ...le32(0),
    ...le16(1),
    ...le16(0),
    ...le32(0),
    ...le32(0),
    ...le32(0),
    ...le32(px),
    ...le32(px),
    ...le32(mm),
    ...le32(mm),
    ...le32(0),
    ...le32(0),
    ...le32(0),
    ...le32(mm * 1000),
    ...le32(mm * 1000),
  ];
  const body = records.flat();
  const eof = rec(14, [...le32(0), ...le32(0), ...le32(16)]);
  const all = [...hdr, ...body, ...eof];
  const n = records.length + 2;
  const out = new Uint8Array(all);
  const dv = new DataView(out.buffer);
  dv.setUint32(48, all.length, true);
  dv.setUint32(52, n, true);
  return out;
}

const moveTo = (x: number, y: number): number[] => rec(27, [...le32(x), ...le32(y)]);
const lineTo = (x: number, y: number): number[] => rec(54, [...le32(x), ...le32(y)]);
const rect = (l: number, t: number, r: number, b: number): number[] => rec(43, [...le32(l), ...le32(t), ...le32(r), ...le32(b)]);
const clipRect = (l: number, t: number, r: number, b: number): number[] => rec(30, [...le32(l), ...le32(t), ...le32(r), ...le32(b)]);
const select = (i: number): number[] => rec(37, le32(i));
const setMiter = (v: number): number[] => rec(58, f32(v));
const setBk = (c: number): number[] => rec(25, le32(c));
const setBkMode = (m: number): number[] => rec(18, le32(m));
const beginPath = (): number[] => rec(59, []);
const endPath = (): number[] => rec(60, []);
const selectClipPath = (mode: number): number[] => rec(67, le32(mode));

/** CREATEBRUSHINDIRECT: a solid brush of a COLORREF. */
const brush = (i: number, colour: number): number[] => rec(39, [...le32(i), ...le32(0), ...le32(colour), ...le32(0)]);
/** CREATEBRUSHINDIRECT: a hatched brush (style 2) with one of the six hatch styles. */
const hatchBrush = (i: number, colour: number, hatch: number): number[] => rec(39, [...le32(i), ...le32(2), ...le32(colour), ...le32(hatch)]);
/** CREATEPEN: a cosmetic pen of a style, width and COLORREF. */
const pen = (i: number, style: number, width: number, colour: number): number[] => rec(38, [...le32(i), ...le32(style), ...le32(width), ...le32(0), ...le32(colour)]);
/** EXTCREATEPEN: a geometric (or cosmetic) pen with style entries (for PS_USERSTYLE). */
const extPen = (i: number, style: number, width: number, colour: number, entries: number[]): number[] =>
  rec(95, [...le32(i), ...zeros(16), ...le32(style), ...le32(width), ...le32(0), ...le32(colour), ...le32(0), ...le32(entries.length), ...entries.flatMap(le32)]);
/** EXTCREATEFONTINDIRECTW: a font by its LOGFONTW (height, weight, italic and face). */
const font = (i: number, height: number, weight: number, italic: boolean, face: string): number[] =>
  rec(82, [
    ...le32(i),
    ...le32(height),
    ...le32(0),
    ...le32(0),
    ...le32(0),
    ...le32(weight),
    italic ? 1 : 0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    ...pad4(utf16(face)).concat(zeros(64)).slice(0, 64),
  ]);
/** EXTTEXTOUTW: `text` at (x, y), with its options and bounds rectangle. */
const textOut = (x: number, y: number, text: string, options = 0, bounds = [0, 0, 0, 0]): number[] => {
  const s = pad4(utf16(text));
  return rec(84, [
    ...zeros(16),
    ...le32(1),
    ...le32(0),
    ...le32(0),
    ...le32(x),
    ...le32(y),
    ...le32(text.length),
    ...le32(76),
    ...le32(options),
    ...bounds.flatMap(le32),
    ...le32(0),
    ...s,
  ]);
};

/**
 * A DIB: a BITMAPINFOHEADER, its colour table, and its bits, bottom row first (`bottomUp`) or top
 * row first. `px(x, y)` gives a pixel's colour as three bytes (24-bit) or its palette index (8-bit).
 */
function dib(w: number, h: number, bpp: 8 | 24, px: (x: number, y: number) => number | number[], palette: number[][] = [], bottomUp = true): { head: number[]; bits: number[] } {
  const head = [...le32(40), ...le32(w), ...le32(bottomUp ? h : -h), ...le16(1), ...le16(bpp), ...le32(0), ...le32(0), ...le32(0), ...le32(0), ...le32(palette.length), ...le32(0)];
  for (const c of palette) head.push(c[2], c[1], c[0], 0);
  const stride = Math.ceil((w * (bpp === 24 ? 3 : 1)) / 4) * 4;
  const bits: number[] = [];
  for (let file = 0; file < h; file++) {
    const y = bottomUp ? h - 1 - file : file;
    const row: number[] = [];
    for (let x = 0; x < w; x++) {
      const p = px(x, y);
      if (bpp === 24) row.push(...(p as number[]).slice().reverse());
      else row.push(p as number);
    }
    while (row.length < stride) row.push(0);
    bits.push(...row);
  }
  return { head, bits };
}

/** STRETCHDIBITS: the bitmap drawn into `dest`, from `src`, with a raster operation. */
function stretchDibits(dest: [number, number, number, number], src: [number, number, number, number], d: { head: number[]; bits: number[] }, rop = 0xcc0020): number[] {
  const offBmi = 80;
  const offBits = offBmi + d.head.length;
  return rec(81, [
    ...zeros(16),
    ...le32(dest[0]),
    ...le32(dest[1]),
    ...le32(src[0]),
    ...le32(src[1]),
    ...le32(src[2]),
    ...le32(src[3]),
    ...le32(offBmi),
    ...le32(d.head.length),
    ...le32(offBits),
    ...le32(d.bits.length),
    ...le32(0),
    ...le32(rop),
    ...le32(dest[2]),
    ...le32(dest[3]),
    ...d.head,
    ...d.bits,
  ]);
}

/** BITBLT with an inline bitmap (a copy of its source rectangle at the same size). */
function bitBlt(dest: [number, number, number, number], src: [number, number], d: { head: number[]; bits: number[] }, rop = 0xcc0020): number[] {
  const offBmi = 100;
  const offBits = offBmi + d.head.length;
  return rec(76, [
    ...zeros(16),
    ...le32(dest[0]),
    ...le32(dest[1]),
    ...le32(dest[2]),
    ...le32(dest[3]),
    ...le32(rop),
    ...le32(src[0]),
    ...le32(src[1]),
    ...zeros(24),
    ...le32(0),
    ...le32(0),
    ...le32(offBmi),
    ...le32(d.head.length),
    ...le32(offBits),
    ...le32(d.bits.length),
    ...d.head,
    ...d.bits,
  ]);
}

/** SETDIBITSTODEVICE: a source rectangle of a bitmap drawn at a point, unscaled. */
function setDibits(x: number, y: number, src: [number, number, number, number], d: { head: number[]; bits: number[] }): number[] {
  const offBmi = 76;
  const offBits = offBmi + d.head.length;
  return rec(80, [
    ...zeros(16),
    ...le32(x),
    ...le32(y),
    ...le32(src[0]),
    ...le32(src[1]),
    ...le32(src[2]),
    ...le32(src[3]),
    ...le32(offBmi),
    ...le32(d.head.length),
    ...le32(offBits),
    ...le32(d.bits.length),
    ...le32(0),
    ...le32(0),
    ...le32(src[3]),
    ...d.head,
    ...d.bits,
  ]);
}

/** A DIB from a header and palette (as bytes) and its bits, for the depths the helper above doesn't make. */

function maskBlt(dest: [number, number, number, number], src: [number, number], colour: { head: number[]; bits: number[] }, maskSrc: [number, number], mask: { head: number[]; bits: number[] }): number[] {
  const cOff = 128;
  const cBits = cOff + colour.head.length;
  const mOff = cBits + colour.bits.length;
  const mBits = mOff + mask.head.length;
  return rec(78, [
    ...zeros(16),
    ...le32(dest[0]),
    ...le32(dest[1]),
    ...le32(dest[2]),
    ...le32(dest[3]),
    ...le32(0xcc0020),
    ...le32(src[0]),
    ...le32(src[1]),
    ...zeros(24),
    ...le32(0),
    ...le32(0),
    ...le32(cOff),
    ...le32(colour.head.length),
    ...le32(cBits),
    ...le32(colour.bits.length),
    ...le32(maskSrc[0]),
    ...le32(maskSrc[1]),
    ...le32(0),
    ...le32(mOff),
    ...le32(mask.head.length),
    ...le32(mBits),
    ...le32(mask.bits.length),
    ...colour.head,
    ...colour.bits,
    ...mask.head,
    ...mask.bits,
  ]);
}

// TRANSPARENTBLT: the key colour (a COLORREF) at 40, where BITBLT keeps its raster operation; a background colour
// at 76 (set to the key's opposite here, so reading the wrong field fails), the usage at 80, the DIB at 84 to 96,
// the source rectangle's width and height at 100 and 104; the bitmap follows at 108.
function transparentBlt(dest: [number, number, number, number], src: [number, number], d: { head: number[]; bits: number[] }, key: number): number[] {
  const off = 108;
  return rec(116, [
    ...zeros(16),
    ...le32(dest[0]),
    ...le32(dest[1]),
    ...le32(dest[2]),
    ...le32(dest[3]),
    ...le32(key),
    ...le32(src[0]),
    ...le32(src[1]),
    ...zeros(24),
    ...le32(~key & 0xffffff),
    ...le32(0),
    ...le32(off),
    ...le32(d.head.length),
    ...le32(off + d.head.length),
    ...le32(d.bits.length),
    ...le32(dest[2]),
    ...le32(dest[3]),
    ...d.head,
    ...d.bits,
  ]);
}
// An EMF+ header record: its dual bit is the low bit of its flags (0 means EMF+ only).
const plusHeader = (flags: number): number[] => [...le16(0x4001), ...le16(flags), ...le32(20), ...le32(8), ...le32(0xdbc0), ...le32(0)];
// EMF+ FillRects with an inline ARGB colour (flag 0x8000): one red rectangle, 50 by 50 at the origin.
const plusFill: number[] = [...le16(0x400a), ...le16(0x8000), ...le32(36), ...le32(24), ...le32(0xffff0000), ...le32(1), ...f32(0), ...f32(0), ...f32(50), ...f32(50)];
// The EMF+ records in a GDI comment: its data is the 'EMF+' identifier, then the records.
const plusComment = (records: number[]): number[] => rec(70, [...le32(4 + records.length), 0x45, 0x4d, 0x46, 0x2b, ...records]);


  // ---- the records, each placed at its offsets ------------------------------------------------------------------------

  /** A record of `type` and `size` bytes: its le32 words at their offsets, and its blobs (bytes) at theirs; the rest zero. */
  const fields = (type: number, size: number, words: [number, number][], blobs: [number, number[]][] = []): number[] => {
    const out: number[] = new Array(size).fill(0);
    const put = (at: number, bytes: number[]): void => {
      for (let k = 0; k < bytes.length; k++) if (at + k >= 0 && at + k < size) out[at + k] = bytes[k]!;
    };
    put(0, le32(type));
    put(4, le32(size));
    for (const [o, v] of words) put(o, le32(v));
    for (const [o, bs] of blobs) put(o, bs);
    return out;
  };
  type Pt2 = [number, number];
  /** a POLYGON-family record (32-bit points, or 16-bit when `wide` is false) */
  const polyRec = (type: number, pts: Pt2[], wide: boolean): number[] => {
    const body = pad4(wide ? pts.flatMap(([x, y]) => [...le32(x), ...le32(y)]) : pts.flatMap(([x, y]) => [...le16(x & 0xffff), ...le16(y & 0xffff)]));
    return fields(type, 28 + body.length, [[24, pts.length]], [[28, body]]);
  };
  /** POLYPOLYGON and POLYPOLYLINE: the counts of each run, then the points of all of them */
  const polyPolyRec = (type: number, runs: Pt2[][], wide: boolean): number[] => {
    const all = runs.flat();
    const pts = wide ? all.flatMap(([x, y]) => [...le32(x), ...le32(y)]) : all.flatMap(([x, y]) => [...le16(x & 0xffff), ...le16(y & 0xffff)]);
    const body = pad4([...runs.map((r) => r.length).flatMap(le32), ...pts]);
    return fields(type, 32 + body.length, [[24, runs.length], [28, all.length]], [[32, body]]);
  };
  /** POLYDRAW: points, then one type byte each */
  const polyDrawRec = (type: number, pts: Pt2[], types: number[], wide: boolean): number[] => {
    const body = pad4([...(wide ? pts.flatMap(([x, y]) => [...le32(x), ...le32(y)]) : pts.flatMap(([x, y]) => [...le16(x & 0xffff), ...le16(y & 0xffff)])), ...types]);
    return fields(type, 28 + body.length, [[24, pts.length]], [[28, body]]);
  };
  /** A string in an ExtTextOut-style record: its bytes (UTF-16 or one byte a character) */
  const strBytes = (s: string, wide: boolean): number[] => (wide ? utf16(s) : [...s].map((c) => c.charCodeAt(0) & 0xff));
  /** POLYTEXTOUTA/W: its EMRTEXTs of 40 bytes from 40, then their strings (and advances) */
  const polyTextRec = (type: number, items: { x: number; y: number; text: string; options: number; bounds: number[]; dx: number[] }[], wide: boolean): number[] => {
    let at = 40 + items.length * 40;
    const words: [number, number][] = [[36, items.length]];
    const blobs: [number, number[]][] = [];
    items.forEach((it, k) => {
      const o = 40 + k * 40;
      const s = pad4(strBytes(it.text, wide));
      const strAt = at;
      at += s.length;
      const dxAt = it.dx.length ? at : 0;
      if (it.dx.length) {
        blobs.push([dxAt, it.dx.flatMap((v) => [...le32(v), ...le32(0)])]);
        at += it.dx.length * 8;
      }
      blobs.push([strAt, s]);
      words.push([o, it.x], [o + 4, it.y], [o + 8, it.text.length], [o + 12, strAt], [o + 16, it.options], [o + 36, dxAt]);
      it.bounds.forEach((v, j) => words.push([o + 20 + j * 4, v]));
    });
    return fields(type, at, words, blobs);
  };
  /** EXTTEXTOUTA: one byte a character, its string at 76 */
  const extTextOutA = (x: number, y: number, text: string, options = 0, bounds = [0, 0, 0, 0]): number[] => {
    const s = pad4(strBytes(text, false));
    return fields(83, 76 + s.length, [[36, x], [40, y], [44, text.length], [48, 76], [52, options], [56, bounds[0]!], [60, bounds[1]!], [64, bounds[2]!], [68, bounds[3]!], [72, 0]], [[76, s]]);
  };
  /** GRADIENTFILL: TRIVERTEXs (x, y, 16-bit red, green, blue) then the mesh's words */
  const gradientRec = (verts: { x: number; y: number; r: number; g: number; b: number }[], mesh: number[], mode: number, nTri: number): number[] => {
    const vb = verts.flatMap((v) => [...le32(v.x), ...le32(v.y), ...le16(v.r), ...le16(v.g), ...le16(v.b), ...le16(0)]);
    const body = [...vb, ...mesh.flatMap(le32)];
    return fields(118, 36 + body.length, [[24, verts.length], [28, nTri], [32, mode]], [[36, body]]);
  };
  /** EXTSELECTCLIPRGN: a RGNDATAHEADER of 32 bytes at 16, then the RECTLs at 48 */
  const extClip = (rects: number[][], mode: number): number[] => {
    const rb = rects.flatMap((r) => r.flatMap(le32));
    return fields(75, 48 + rb.length, [[8, 32 + rb.length], [12, mode], [24, rects.length]], [[48, rb]]);
  };
  /** STRETCHBLT: its destination and source rectangles, the raster operation at 40, the usage at 88, its DIB at 108 */
  const stretchBltRec = (dest: number[], src: number[], rop: number, usage: number, d: { head: number[]; bits: number[] }): number[] => {
    const bits = [...d.head, ...d.bits];
    return fields(
      77,
      108 + bits.length,
      [[24, dest[0]!], [28, dest[1]!], [32, dest[2]!], [36, dest[3]!], [40, rop], [44, src[0]!], [48, src[1]!], [52, src[2]!], [56, src[3]!], [88, usage], [92, 108], [96, d.head.length], [100, 108 + d.head.length], [104, d.bits.length]],
      [[108, bits]],
    );
  };
  /** PLGBLT: its three points (a box's top left, top right and bottom left, or any parallelogram), the source, and a DIB at 140 */
  const plgRec = (a: Pt2, b: Pt2, c: Pt2, src: number[], usage: number, d: { head: number[]; bits: number[] }): number[] => {
    const bits = [...d.head, ...d.bits];
    return fields(
      79,
      140 + bits.length,
      [[24, a[0]], [28, a[1]], [32, b[0]], [36, b[1]], [40, c[0]], [44, c[1]], [48, src[0]!], [52, src[1]!], [56, src[2]!], [60, src[3]!], [92, usage], [96, 140], [100, d.head.length], [104, 140 + d.head.length], [108, d.bits.length]],
      [[140, bits]],
    );
  };
  /** a record with the given words of its body only (its type, size and words; nothing else) */
  const withWords = (type: number, words: number[]): number[] => rec(type, words.flatMap(le32));
  /** a WMF-era pattern: a tiny raster-less record, typed `type`, of `size` bytes */
  const bare = (type: number, size: number): number[] => fields(type, size, []);
  const boxOf = (l: number, t: number, r: number, b: number): number[] => [...le32(l), ...le32(t), ...le32(r), ...le32(b)];

  // the DIBs the built files use: a 2 by 2 bitmap (24-bit, bottom row first) and an 8-bit one with a palette
  const d24 = dib(2, 2, 24, (x, y) => (x === y ? [255, 0, 0] : [0, 0, 255]));
  const d8 = dib(3, 2, 8, (x, y) => (x + y) % 2, [
    [0, 0, 0],
    [255, 255, 255],
  ]);
  const dsmall = dib(1, 1, 24, () => [0, 255, 0]);

  // a path: its bracket, figures and what the path draws
  const path = (): number[][] => [beginPath(), moveTo(0, 0), lineTo(200, 0), lineTo(100, 150), rec(61, []), endPath()];

  // EMF+ comments: a header (dual or EMF+ only) and fill records; the plus-only and dual files draw them or not
  const plusEmf = (flags: number): Uint8Array => emf([plusComment([...plusHeader(flags), ...plusFill])]);

  // ---- the built files --------------------------------------------------------------------------------------------------

  const built: { what: string; file: Uint8Array }[] = [
    { what: "a header and EOF only", file: emf([]) },
    { what: "a pen and brush rectangle", file: emf([pen(0, 0, 20, RED), brush(1, BLUE), select(0), select(1), rect(0, 0, 2000, 1000)]) },
    { what: "a dashed geometric pen", file: emf([extPen(2, 0x10000 | 7 | 0x100 | 0x2000, 3, RED, [4, 2, 1, 2]), select(2), moveTo(0, 0), lineTo(500, 500)]) },
    { what: "a round join pen with a mitre", file: emf([setMiter(4), extPen(3, 0x10000 | 0 | 0x1000, 4, BLUE, []), select(3), moveTo(1, 2), lineTo(30, 40), lineTo(60, 2)]) },
    { what: "a hatched brush", file: emf([hatchBrush(4, RED, 4), select(4), rect(0, 0, 300, 300)]) },
    { what: "two fonts and text", file: emf([font(1, -20, 700, true, "Times New Roman"), select(1), textOut(0, 0, "Hi"), font(2, -20, 400, false, "Arial"), select(2), textOut(0, 50, "Lo")]) },
    { what: "a stock font", file: emf([select(0x80000000 | 11), textOut(0, 0, "Y")]) },
    { what: "ExtTextOut opaque and clipped", file: emf([textOut(10, 10, "Opaque", 2 | 4, [0, 0, 500, 200]), textOut(10, 60, "Clipped", 4, [0, 40, 600, 100])]) },
    { what: "ExtTextOutA with advances", file: emf([extTextOutA(5, 5, "Ab", 0), extTextOutA(5, 40, "Cd", 2, [0, 0, 100, 50])]) },
    { what: "PolyTextOutW and A", file: emf([polyTextRec(97, [{ x: 0, y: 0, text: "A", options: 0, bounds: [0, 0, 0, 0], dx: [] }, { x: 20, y: 0, text: "BC", options: 2, bounds: [0, 0, 80, 40], dx: [5, 6] }], true), polyTextRec(96, [{ x: 0, y: 60, text: "xy", options: 4, bounds: [0, 0, 50, 50], dx: [3, 4] }], false)]) },
    { what: "SmallTextOut and an alpha blend", file: emf([bare(108, 40), bare(114, 108)]) },
    { what: "polygon and polyline, 32 and 16 bits", file: emf([polyRec(3, [[0, 0], [100, 0], [50, 80]], true), polyRec(4, [[0, 0], [10, 10], [20, 0]], true), polyRec(86, [[0, 0], [30, 0], [15, 40]], false), polyRec(87, [[1, 1], [9, 9]], false)]) },
    { what: "Bezier curves and their lines, both sizes", file: emf([polyRec(2, [[0, 0], [10, 50], [40, 50], [50, 0]], true), polyRec(5, [[50, 0], [60, 50], [90, 50]], true), polyRec(6, [[90, 0], [95, 40]], true), polyRec(85, [[0, 9], [9, 0], [9, 9], [0, 0]], false), polyRec(88, [[0, 0], [5, 5], [6, 6]], false), polyRec(89, [[0, 0], [7, 7]], false)]) },
    { what: "polypolygons and polypolylines", file: emf([polyPolyRec(8, [[[0, 0], [10, 0], [5, 9]], [[20, 20], [30, 20], [25, 29]]], true), polyPolyRec(7, [[[0, 0], [9, 9]], [[4, 4]]], true), polyPolyRec(91, [[[0, 0], [9, 0], [9, 9]]], false), polyPolyRec(90, [[[1, 1], [8, 1]]], false)]) },
    { what: "PolyDraw, both sizes", file: emf([polyDrawRec(56, [[0, 0], [10, 10], [20, 0]], [2, 3, 6], true), polyDrawRec(92, [[0, 0], [10, 10]], [2, 1], false)]) },
    { what: "arcs, chords, pies, arc-to, angle arcs, an ellipse and a round rectangle", file: emf([withWords(45, [...boxOf(0, 0, 100, 100), 50, 0, 0, 50]), withWords(46, [...boxOf(0, 0, 100, 100), 50, 0, 0, 50]), withWords(47, [...boxOf(0, 0, 100, 100), 50, 0, 0, 50]), withWords(55, [...boxOf(0, 0, 100, 100), 50, 0, 0, 50]), rec(41, [...le32(50), ...le32(50), ...le32(40), ...f32(0), ...f32(90)]), rec(42, boxOf(0, 0, 200, 100)), rec(43, boxOf(0, 0, 200, 100)), rec(44, [...boxOf(0, 0, 200, 100), ...le32(20), ...le32(20)])]) },
    { what: "paths drawn and used as clips", file: emf([...path(), rec(63, []), ...path(), rec(64, []), ...path(), rec(62, []), ...path(), rec(68, []), ...path(), selectClipPath(5), selectClipPath(1), selectClipPath(4)]) },
    { what: "clips: rectangle, exclude, offset and regions", file: emf([clipRect(0, 0, 100, 100), rec(29, boxOf(10, 10, 20, 20)), rec(26, [...le32(5), ...le32(-5)]), extClip([[0, 0, 50, 50], [60, 60, 90, 90]], 1), extClip([[10, 10, 20, 20]], 2), extClip([[0, 0, 5, 5]], 3), extClip([[0, 0, 9, 9]], 4), extClip([[1, 1, 2, 2]], 5), extClip([], 1), rect(0, 0, 200, 200)]) },
    { what: "mapping modes and viewports", file: emf([...[1, 2, 3, 4, 5, 6, 7, 8].map((m) => rec(17, le32(m))), rec(10, [...le32(5), ...le32(6)]), rec(9, [...le32(300), ...le32(200)]), rec(12, [...le32(7), ...le32(8)]), rec(11, [...le32(400), ...le32(100)]), rec(31, [...le32(2), ...le32(1), ...le32(3), ...le32(4)]), rec(32, [...le32(1), ...le32(2), ...le32(3), ...le32(4)]), rect(0, 0, 50, 50)]) },
    { what: "world transforms and saved state", file: emf([rec(33, []), rec(35, [...f32(2), ...f32(0), ...f32(0), ...f32(3), ...f32(10), ...f32(20)]), rect(0, 0, 10, 10), rec(36, [...f32(1), ...f32(0), ...f32(0), ...f32(1), ...f32(5), ...f32(5), ...le32(1)]), rec(36, [...f32(1), ...f32(0), ...f32(0), ...f32(1), ...f32(5), ...f32(5), ...le32(2)]), rec(36, [...f32(1), ...f32(0), ...f32(0), ...f32(1), ...f32(5), ...f32(5), ...le32(3)]), rec(34, le32(-1)), rec(34, le32(1)), rec(34, le32(2))]) },
    { what: "gradients: a rectangle and a triangle, vertical and across", file: emf([gradientRec([{ x: 0, y: 0, r: 0, g: 0, b: 65535 }, { x: 100, y: 50, r: 65535, g: 0, b: 0 }], [0, 1], 1, 1), gradientRec([{ x: 0, y: 0, r: 0, g: 65535, b: 0 }, { x: 100, y: 0, r: 65535, g: 0, b: 0 }, { x: 50, y: 80, r: 0, g: 0, b: 65535 }], [0, 1, 2], 2, 1), gradientRec([{ x: 0, y: 0, r: 65535, g: 65535, b: 65535 }], [0, 0], 0, 1)]) },
    { what: "bitmaps: BitBlt (a copy, a fill, a skip), StretchBlt, StretchDIBits, SetDIBitsToDevice", file: emf([bitBlt([0, 0, 2, 2], [0, 0], d24, 0xcc0020), fields(76, 100, [[24, 5], [28, 5], [32, 40], [36, 40], [40, 0xf00021]]), fields(76, 100, [[24, 0], [28, 0], [32, 4], [36, 4], [40, 0x00aa0029]]), fields(76, 100, [[24, 0], [28, 0], [32, 4], [36, 4], [40, 0x42]]), stretchBltRec([0, 0, 40, 40], [0, 0, 2, 2], 0xcc0020, 0, d8), stretchDibits([0, 0, 40, 40], [0, 0, 2, 2], d24), stretchDibits([0, 0, 30, 30], [0, 0, 3, 2], d8, 0xee0086), setDibits(5, 5, [0, 0, 1, 1], dsmall)]) },
    { what: "masked bitmaps: MaskBlt, TransparentBlt, PlgBlt as a box and turned", file: emf([maskBlt([0, 0, 2, 2], [0, 0], d24, [0, 0], d8), transparentBlt([0, 0, 2, 2], [0, 0], d24, 0x0000ff), plgRec([0, 0], [20, 0], [0, 20], [0, 0, 2, 2], 0, d24), plgRec([0, 0], [20, 5], [3, 30], [0, 0, 2, 2], 0, d24)]) },
    { what: "regions the reader leaves out, and an alpha record", file: emf([bare(71, 28), bare(72, 28), bare(73, 28), bare(74, 28), bare(82, 104)]) },
    { what: "state records: colours, alignment, bk mode, fill mode, mitre, arc direction", file: emf([setBk(0xff00), rec(24, le32(RED)), rec(22, le32(6)), setBkMode(2), rec(19, le32(1)), rec(57, le32(1)), rec(57, le32(2)), setMiter(2)]) },
    { what: "stray and unknown records, a delete, a stock pen and a deleted slot", file: emf([rec(0x1234, [...le32(1), ...le32(2)]), rec(0, []), rec(40, le32(7)), pen(5, 0, 1, RED), select(0x80000007), rec(38, [...le32(9), ...le32(0), ...le32(3), ...le32(0), ...le32(0xff)]), rec(40, le32(9)), rec(37, le32(9)), rec(93, [...le32(1), ...le32(0)]), rec(94, [...le32(1), ...le32(0)])]) },
    { what: "GDI comments, one not EMF+", file: emf([rec(70, [...le32(4), 0x41, 0x42, 0x43, 0x44]), rec(70, [...le32(8), 0x45, 0x4d, 0x46, 0x2b, 1, 2, 3, 4])]) },
    { what: "EMF+ dual with a fill and no GDI drawing (read again as EMF+)", file: emf([plusComment([...plusHeader(1), ...plusFill])]) },
    { what: "EMF+ dual with a fill and a GDI rectangle", file: emf([plusComment([...plusHeader(1), ...plusFill]), pen(0, 0, 2, RED), select(0), rect(0, 0, 50, 50)]) },
    { what: "EMF+ only (plus-only file)", file: plusEmf(0) },
    { what: "a dual EMF+ header", file: plusEmf(1) },
    { what: "a plain frame of zero size (the device's frame)", file: emf([rect(0, 0, 10, 10)], 1000, 254, [0, 0, 0, 0]) },
    { what: "a header with no reference device", file: emf([rect(0, 0, 1, 1)], 0, 254) },
    { what: "a header of 88 bytes (no device micrometres)", file: (() => { const f = emf([rect(0, 0, 9, 9)]); const dv = new DataView(f.buffer); dv.setUint32(4, 88, true); return f; })() },
    { what: "a header of 108 bytes cut at 90", file: emf([]).slice(0, 90) },
    { what: "a file of 20 bytes", file: new Uint8Array(20) },
    { what: "an AngleArc of a billion degrees (capped at 2^22 pieces)", file: emf([rec(41, [...le32(50), ...le32(50), ...le32(40), ...f32(0), ...f32(1e9)])]) },
    { what: "an AngleArc with a NaN sweep", file: emf([rec(41, [...le32(50), ...le32(50), ...le32(40), ...f32(0), ...f32(NaN)])]) },
    { what: "a bad signature", file: (() => { const f = emf([rect(0, 0, 9, 9)]); f[40] = 1; return f; })() },
  ];
  for (const b of built) {
    compareEmf(b.file, b.what);
    comparePlus(b.file, b.what);
  }
  emfCheck(!firstEmfDiff, `the built EMF files read the same (${built.length})${firstEmfDiff ? `: ${firstEmfDiff}` : ""}`);
  emfCheck(!plusFirst, `plusOnlyFile gives the same for the built files${plusFirst ? `: ${plusFirst}` : ""}`);
  console.log(`  built EMF files: ${comparedEmf} compared, ${handedEmf} handed to TypeScript (${handedPlusOnly} plus-only, the rest dual with EMF+ records and no GDI drawing)`);
  firstEmfDiff = "";
  plusFirst = "";

  // ---- made-up files: records of every kind, their counts and sizes sometimes sensible, sometimes not -------------------

  let eseed = 4421;
  const erand = (): number => (eseed = (Math.imul(eseed, 1103515245) + 12345) >>> 0) / 4294967296;
  const eint = (lo: number, hi: number): number => lo + Math.floor(erand() * (hi - lo + 1));
  const epick = <T,>(a: readonly T[]): T => a[Math.floor(erand() * a.length)]!;
  const eword = (): number => {
    const r = erand();
    if (r < 0.45) return eint(-40, 300) & 0xffff;
    if (r < 0.55) return 0;
    if (r < 0.62) return 0xffff;
    if (r < 0.75) return eint(0, 8);
    return Math.floor(erand() * 4294967296);
  };
  const MADE_TYPES = [
    1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 14, 17, 18, 19, 22, 24, 25, 26, 27, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 54,
    55, 56, 57, 58, 59, 60, 61, 62, 63, 64, 67, 68, 70, 71, 72, 73, 74, 75, 76, 77, 78, 79, 80, 81, 82, 83, 84, 85, 86, 87, 88, 89, 90, 91, 92, 93, 94, 95,
    96, 97, 108, 114, 116, 118,
  ];
  const f32Bits = (v: number): number => {
    const dv = new DataView(new ArrayBuffer(4));
    dv.setFloat32(0, v, true);
    return dv.getUint32(0, true);
  };
  const ROPS = [0xcc0020, 0xf00021, 0x42, 0x62, 0xaa0029, 0x123];
  /** a random record: its type and words mostly small, the counts and offsets of its type sometimes sensible, a DIB sometimes */
  function randomEmfRecord(): number[] {
    const type = erand() < 0.92 ? epick(MADE_TYPES) : eint(0, 130);
    if (erand() < 0.04) return fields(type, epick([0, 4, 8, 12, 16]), []);
    if (type === 76 || type === 77 || type === 80 || type === 81 || type === 114 || type === 116 || type === 78 || type === 79) {
      if (erand() < 0.6) {
        const bpp = epick([8, 24] as const);
        const d = dib(eint(1, 3), eint(1, 3), bpp, bpp === 24 ? () => [eint(0, 255), eint(0, 255), eint(0, 255)] : () => eint(0, 1), [
          [0, 0, 0],
          [255, 255, 255],
        ]);
        if (type === 76) return bitBlt([eint(-4, 40), eint(-4, 40), eint(0, 40), eint(0, 40)], [eint(0, 3), eint(0, 3)], d, epick(ROPS));
        if (type === 80) return setDibits(eint(0, 40), eint(0, 40), [eint(0, 3), eint(0, 3), eint(0, 3), eint(0, 3)], d);
        if (type === 81) return stretchDibits([eint(0, 40), eint(0, 40), eint(0, 40), eint(0, 40)], [eint(0, 3), eint(0, 3), eint(0, 3), eint(0, 3)], d, epick(ROPS));
        if (type === 77) return stretchBltRec([eint(0, 40), eint(0, 40), eint(0, 40), eint(0, 40)], [eint(0, 3), eint(0, 3), eint(0, 3), eint(0, 3)], epick(ROPS), eint(0, 2), d);
      }
    }
    const size = erand() < 0.03 ? 4000 : 8 + 4 * eint(0, 40);
    const words: [number, number][] = [];
    for (let o = 8; o + 4 <= size; o += 4) if (erand() < 0.6) words.push([o, eword()]);
    const blobs: [number, number[]][] = [];
    const put = (o: number, v: number): void => {
      words.push([o, v]);
    };
    if (erand() < 0.6) {
      if (type === 3 || type === 4 || type === 5 || type === 6 || type === 2 || type === 85 || type === 86 || type === 87 || type === 88 || type === 89) put(24, eint(0, 6));
      if (type === 56 || type === 92) put(24, eint(0, 5));
      if (type === 7 || type === 8 || type === 90 || type === 91) {
        put(24, eint(0, 3));
        put(28, eint(0, 8));
        for (let k = 0; k < 4; k++) put(32 + k * 4, eint(0, 4));
      }
      if (type === 83 || type === 84) {
        put(36, eint(0, 60));
        put(44, eint(0, 8));
        put(48, epick([76, 76, eint(0, 120)]));
        put(52, epick([0, 2, 4, 6, 0x2000, 0x2006]));
        put(72, epick([0, 80, 40]));
        blobs.push([76, [...Array.from({ length: 16 }, () => eint(32, 120))]]);
      }
      if (type === 96 || type === 97) put(36, eint(0, 3));
      if (type === 118) {
        put(24, eint(0, 4));
        put(28, eint(0, 4));
        put(32, epick([0, 1, 2, 3]));
      }
      if (type === 75) {
        put(8, eint(0, 64));
        put(24, eint(0, 3));
      }
      if (type === 95) put(48, eint(0, 3));
      if (type === 41) {
        put(20, f32Bits(epick([0, 45, 90, 360, -720, 1000, 3.5])));
        put(24, f32Bits(epick([0, 45, -90, 360, 720, 1000])));
      }
      if (type === 82) {
        put(12, eint(-30, 30));
        put(28, epick([0, 400, 700]));
        put(32, eint(0, 1));
      }
      if (type === 70) {
        if (erand() < 0.5) {
          const plus = [...plusHeader(eint(0, 1)), ...plusFill];
          return plusComment(plus);
        }
        put(8, eint(4, 12));
        put(12, 0x464d4520);
      }
    }
    return fields(type, size, words, blobs);
  }
  /** an EMF file of random records, with a header that is sometimes odd */
  function madeUpEmf(): Uint8Array {
    const px = epick([1000, 1000, 1000, 0, 500, 3]);
    const mm = epick([254, 254, 100, 0]);
    const frame = erand() < 0.6 ? [eint(-200, 200) * 100, eint(-200, 200) * 100, eint(-200, 2000) * 100, eint(-200, 2000) * 100] : [0, 0, 0, 0];
    const recs: number[][] = [];
    const count = eint(0, 40);
    for (let k = 0; k < count; k++) recs.push(randomEmfRecord());
    const file = emf(recs, px, mm, frame);
    if (erand() < 0.05) new DataView(file.buffer).setUint32(4, epick([88, 100, 104, 107, 108, 112]), true);
    const r = erand();
    if (r < 0.1) return file.slice(0, eint(0, file.length));
    if (r < 0.2) {
      const copy = new Uint8Array(file);
      for (let k = 0; k < 1 + eint(0, 4); k++) copy[eint(0, copy.length - 1)] = eint(0, 255);
      return copy;
    }
    return file;
  }

  const rounds = Number(process.env.EMF_WASM_ROUNDS ?? 1);
  const madeUpCount = 3000 * rounds;
  let madeHanded = handedEmf;
  for (let k = 0; k < madeUpCount; k++) {
    const f = madeUpEmf();
    compareEmf(f, `made-up EMF file ${k}`);
  }
  emfCheck(!firstEmfDiff, `${madeUpCount.toLocaleString("en")} made-up EMF files read the same, cut and scrambled too (${handedEmf - madeHanded} handed to TypeScript: ${handedPlusOnly} plus-only, the rest dual with EMF+ records and no GDI drawing)${firstEmfDiff ? `: ${firstEmfDiff}` : ""}`);
  firstEmfDiff = "";
  madeHanded = handedEmf;
  // plusOnlyFile on made-up files: the EMF+ comments decide it
  let plusMade = 0;
  for (let k = 0; k < 1000 * rounds; k++) {
    const f = madeUpEmf();
    comparePlus(f, `made-up plus ${k}`);
    plusMade++;
  }
  emfCheck(!plusFirst, `${plusMade} made-up files: plusOnlyFile gives the same${plusFirst ? `: ${plusFirst}` : ""}`);
  plusFirst = "";

  // ---- EMF+ made-up files: every record, object and image kind the EMF+ player reads ----------------------------------

  // a seeded generator of EMF+ records: each builder returns the record's bytes (type, flags, size, data size, data)
  let pseed = 20261209;
  const prnd = (): number => (pseed = (Math.imul(pseed, 1103515245) + 12345) >>> 0) / 4294967296;
  const pint = (lo: number, hi: number): number => lo + Math.floor(prnd() * (hi - lo + 1));
  const ppick = <T,>(a: readonly T[]): T => a[Math.floor(prnd() * a.length)]!;
  const pfloat = (lo: number, hi: number): number => (prnd() < 0.02 ? ppick([NaN, Infinity, -0, 0, 1e30]) : lo + prnd() * (hi - lo));
  const pargb = (): number => (prnd() < 0.15 ? 0 : ((pint(0, 1) ? 0xff000000 : 0) | pint(0, 0xffffff)) >>> 0);
  const prec = (type: number, flags: number, data: number[]): number[] => [...le16(type), ...le16(flags), ...le32(12 + data.length), ...le32(data.length), ...data];
  const pfl = (lo: number, hi: number, n: number): number[] => new Array(n).fill(0).flatMap(() => f32(pfloat(lo, hi)));
  /** points: floats, or 16-bit integers when compressed */
  const ppts = (n: number, compressed: boolean): number[] => new Array(n).fill(0).flatMap(() => (compressed ? [...le16(pint(-100, 600) & 0xffff), ...le16(pint(-100, 600) & 0xffff)] : [...f32(pfloat(-50, 500)), ...f32(pfloat(-50, 500))]));
  /** a count that is usually small, sometimes huge (bad sizes) */
  const pcount = (): number => (prnd() < 0.03 ? ppick([0xffffffff, 0x7fffffff, 4096]) : pint(0, 6));
  /** an object id: usually one that exists, sometimes past the table */
  const pid = (): number => (prnd() < 0.05 ? pint(256, 300) : pint(0, 7));
  /** an EMF+ path object's data: version, count, point flags, the points, then one type a point */
  const ppathData = (n: number, compressed: boolean): number[] => {
    const types = new Array(n).fill(0).map(() => ppick([0, 1, 1, 3, 0x80, 0x81, 0x83, 7]));
    return [...le32(0x1000), ...le32(n), ...le32(compressed ? 0x4000 : 0), ...ppts(n, compressed), ...types];
  };
  /** an object record, or several when split: each chunk carries the TotalObjectSize and the continuation flag (the last may not) */
  const pobject = (kind: number, objId: number, data: number[], split = 0): number[] => {
    if (!split || data.length <= split) return prec(0x4008, (kind << 8) | objId, data);
    const out: number[] = [];
    for (let at = 0; at < data.length; at += split) {
      const last = at + split >= data.length;
      out.push(...prec(0x4008, (kind << 8) | objId | (last && prnd() < 0.5 ? 0 : 0x8000), [...le32(data.length), ...data.slice(at, at + split)]));
    }
    return out;
  };
  /** a custom line cap object: custom (type 0, with its fill and line paths) or an arrow (type 1) */
  const pcap = (): number[] => {
    if (prnd() < 0.3) return [...le32(0x1000), ...le32(1), ...f32(pfloat(1, 9)), ...f32(pfloat(1, 9)), ...f32(0.5), ...le32(pint(0, 1)), ...zeros(36)];
    const flags = pint(0, 3);
    const head = [...le32(0x1000), ...le32(0), ...le32(flags), ...le32(pint(0, 3)), ...f32(0), ...le32(0), ...le32(0), ...le32(0), ...f32(3), ...f32(ppick([1, 2, 0.5])), ...zeros(16)];
    const sub = (): number[] => {
      const data = ppathData(pint(2, 5), prnd() < 0.3);
      return [...le32(data.length), ...data];
    };
    return [...head, ...(flags & 1 ? sub() : []), ...(flags & 2 ? sub() : [])];
  };
  /** an image object's data: a raw bitmap (32 and 24-bit formats, or one left out), a PNG, a JPEG's header, an embedded metafile */
  const pimage = (): { kind: number; data: number[] } => {
    const r = prnd();
    if (r < 0.35) {
      const format = ppick([0x22009, 0x26200a, 0xe200b, 0x21808, 0x1]);
      const w = pint(1, 9);
      const h = pint(1, 9);
      const bpp = format === 0x21808 ? 3 : 4;
      const stride = prnd() < 0.1 ? pint(1, 40) : Math.ceil((w * bpp) / 4) * 4;
      const px = new Array(Math.max(0, stride * h + (prnd() < 0.1 ? -pint(1, 9) : 0))).fill(0).map(() => pint(0, 255));
      return { kind: 5, data: [...le32(0x1000), ...le32(1), ...le32(w), ...le32(h), ...le32(stride), ...le32(format), ...le32(0), ...px] };
    }
    if (r < 0.6) {
      const w = pint(1, 9);
      const h = pint(1, 9);
      const png = encodePng(w, h, 4, new Uint8Array(w * h * 4).map(() => pint(0, 255)));
      return { kind: 5, data: [...le32(0x1000), ...le32(1), ...le32(0), ...le32(0), ...le32(0), ...le32(0), ...le32(1), ...Array.from(png)] };
    }
    if (r < 0.75) {
      const w = pint(1, 900);
      const h = pint(1, 900);
      const jpeg = [0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xc0, 0, 17, 8, h >> 8, h & 0xff, w >> 8, w & 0xff, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1, 0xff, 0xd9];
      return { kind: 5, data: [...le32(0x1000), ...le32(1), ...le32(0), ...le32(0), ...le32(0), ...le32(0), ...le32(1), ...jpeg] };
    }
    if (r < 0.9) {
      const inner = emf([plusComment([...plusHeader(pint(0, 1)), ...plusFill])]);
      return { kind: 5, data: [...le32(0x1000), ...le32(2), ...le32(ppick([1, 2, 3, 4, 5, 6])), ...le32(inner.length), ...Array.from(inner)] };
    }
    return { kind: 5, data: [...le32(0x1000), ...le32(9), ...le32(0), ...le32(0), ...le32(0), ...le32(0), ...zeros(8)] };
  };
  /** a region tree: operators (1 and to 5) on two children, rectangles, paths, the empty and the infinite region */
  const pregion = (depth: number): number[] => {
    const r = prnd();
    if (depth < 3 && r < 0.4) return [...le32(pint(1, 5)), ...pregion(depth + 1), ...pregion(depth + 1)];
    if (r < 0.65) return [...le32(0x10000000), ...pfl(-20, 300, 4)];
    if (r < 0.8) {
      const pd = ppathData(pint(2, 4), false);
      return [...le32(0x10000001), ...le32(pd.length), ...pd];
    }
    return [...le32(ppick([0x10000002, 0x10000003, 9]))];
  };
  /** the object records for one object id: solid and gradient brushes, pens with their caps and dashes, paths, fonts, string formats, images, regions */
  const pobjects = (): number[][] => {
    const objId = pid();
    const r = prnd();
    if (r < 0.14) return [pobject(1, objId, [...le32(0x1000), ...le32(0), ...le32(pargb())])];
    if (r < 0.22) return [pobject(1, objId, [...le32(0x1000), ...le32(4), ...le32(0), ...le32(pint(0, 5)), ...pfl(-10, 200, 4), ...le32(pargb()), ...le32(prnd() < 0.2 ? 0 : pargb())])];
    if (r < 0.3) {
      const surround = new Array(pint(0, 3)).fill(0).map(() => pargb());
      const pathBytes = ppathData(pint(2, 4), false);
      const boundary = prnd() < 0.5 ? [...le32(pathBytes.length), ...pathBytes] : [...le32(3), ...ppts(3, false)];
      return [pobject(1, objId, [...le32(0x1000), ...le32(3), ...le32(prnd() < 0.5 ? 1 : 0), ...le32(pint(0, 5)), ...le32(pargb()), ...f32(pfloat(0, 200)), ...f32(pfloat(0, 200)), ...le32(surround.length), ...surround.flatMap(le32), ...boundary], prnd() < 0.3 ? 24 : 0)];
    }
    if (r < 0.36) return [pobject(1, objId, [...le32(0x1000), ...le32(2), ...zeros(16)])];
    if (r < 0.48) {
      // a pen: its flags pick the fields, in the order the reader reads them, then its brush
      let dflags = 0;
      for (const bit of [0x1, 0x2, 0x4, 0x8, 0x10, 0x20, 0x40, 0x80, 0x100, 0x200, 0x400, 0x800, 0x1000]) if (prnd() < 0.35) dflags |= bit;
      const body: number[] = [...le32(0x1000), ...le32(2), ...le32(dflags), ...le32(ppick([0, 2, 3, 4, 5, 6])), ...f32(pfloat(0, 6))];
      if (dflags & 0x1) body.push(...pfl(-2, 2, 6));
      if (dflags & 0x2) body.push(...le32(pint(0, 3)));
      if (dflags & 0x4) body.push(...le32(0));
      if (dflags & 0x8) body.push(...le32(pint(0, 2)));
      if (dflags & 0x10) body.push(...le32(0));
      if (dflags & 0x20) body.push(...le32(pint(0, 6)));
      if (dflags & 0x40) body.push(...le32(0));
      if (dflags & 0x80) body.push(...le32(0));
      if (dflags & 0x100) {
        const n = pint(0, 5);
        body.push(...le32(prnd() < 0.05 ? 0xffffff : n), ...pfl(0, 4, n));
      }
      if (dflags & 0x200) body.push(...le32(0));
      if (dflags & 0x400) body.push(...le32(1), ...zeros(4));
      if (dflags & 0x800) {
        const cap = pcap();
        body.push(...le32(cap.length), ...cap);
      }
      if (dflags & 0x1000) {
        const cap = pcap();
        body.push(...le32(prnd() < 0.05 ? cap.length + 8 : cap.length), ...cap);
      }
      body.push(...le32(0x1000), ...le32(0), ...le32(pargb()));
      return [pobject(2, objId, body)];
    }
    if (r < 0.58) return [pobject(3, objId, ppathData(pint(2, 7), prnd() < 0.3), prnd() < 0.2 ? 40 : 0)];
    if (r < 0.66) {
      const name = ppick(["Arial", "Times New Roman", "", "Ümlaut"]);
      return [pobject(6, objId, [...le32(0x1000), ...f32(pfloat(0, 60)), ...le32(ppick([0, 2, 3, 4, 6])), ...le32(pint(0, 3)), ...le32(0), ...le32(prnd() < 0.05 ? 99 : name.length), ...utf16(name)])];
    }
    if (r < 0.7) return [pobject(7, objId, [...le32(0x1000), ...le32(0), ...le32(0), ...le32(pint(0, 2)), ...le32(pint(0, 2))])];
    if (r < 0.8) {
      const img = pimage();
      return [pobject(5, objId, img.data, img.data.length > 200 && prnd() < 0.6 ? 96 : 0)];
    }
    if (r < 0.88) return [pobject(4, objId, [...le32(0x1000), ...le32(0), ...pregion(0)])];
    return [pobject(ppick([0, 8, 9, 15]), objId, [...le32(0x1000), ...le32(0), ...zeros(12)])];
  };
  /** the state, transform and clip records (containers and saves, world and page transforms, clip modes) */
  const pstate = (): number[][] => {
    const r = prnd();
    const oid = pid();
    const mode = (): number => pint(0, 6);
    if (r < 0.04) return [prec(0x4025, 0, le32(oid))];
    if (r < 0.08) return [prec(0x4026, 0, le32(oid))];
    if (r < 0.1) return [prec(0x4027, 0, [...pfl(-10, 300, 8), ...le32(oid)])];
    if (r < 0.12) return [prec(0x4028, 0, le32(oid))];
    if (r < 0.14) return [prec(0x4029, 0, le32(oid))];
    if (r < 0.2) return [prec(0x402a, 0, pfl(-3, 3, 6))];
    if (r < 0.22) return [prec(0x402b, 0, [])];
    if (r < 0.26) return [prec(0x402c, prnd() < 0.5 ? 0x2000 : 0, pfl(-3, 3, 6))];
    if (r < 0.3) return [prec(0x402d, 0, pfl(-100, 100, 2))];
    if (r < 0.33) return [prec(0x402e, 0, pfl(-3, 3, 2))];
    if (r < 0.35) return [prec(0x402f, 0, pfl(-400, 400, 1))];
    if (r < 0.37) return [prec(0x4030, ppick([0, 2, 3, 4, 5, 6]), pfl(0.1, 2, 1))];
    if (r < 0.39) return [prec(0x4031, 0, [])];
    if (r < 0.45) return [prec(0x4032, mode() << 8, pfl(-20, 400, 4))];
    if (r < 0.49) return [prec(0x4033, (mode() << 8) | oid, [])];
    if (r < 0.52) return [prec(0x4034, (mode() << 8) | oid, [])];
    if (r < 0.55) return [prec(0x4035, 0, pfl(-30, 30, 2))];
    return [prec(ppick([0x4003, 0x4004, 0x4002, 0x4099]), 0, pint(0, 1) ? [0, 0, 0, 0] : [])];
  };
  /** the drawing records: fills, lines, shapes, paths, curves, images and text, in compressed or 32-bit points */
  const pdraw = (): number[][] => {
    const r = prnd();
    const oid = pid();
    const compressed = prnd() < 0.2;
    const colourBrush = prnd() < 0.5;
    const brush = colourBrush ? { flags: 0x8000, body: le32(pargb()) } : { flags: 0, body: le32(oid) };
    const count = pcount();
    const shown = Math.min(count, 12);
    const cflag = compressed ? 0x4000 : 0;
    if (r < 0.1) {
      const rects = new Array(Math.min(count, 6)).fill(0).flatMap(() => (compressed ? [...le16(pint(-5, 300) & 0xffff), ...le16(pint(-5, 300) & 0xffff), ...le16(pint(0, 90)), ...le16(pint(0, 90))] : pfl(-5, 300, 4)));
      return [prec(0x400a, brush.flags | cflag, [...brush.body, ...le32(count), ...rects])];
    }
    if (r < 0.16) return [prec(0x400b, oid | cflag, [...le32(count), ...new Array(Math.min(count, 6)).fill(0).flatMap(() => (compressed ? [...le16(pint(0, 200)), ...le16(pint(0, 200)), ...le16(pint(0, 90)), ...le16(pint(0, 90))] : pfl(0, 200, 4)))])];
    if (r < 0.22) return [prec(0x400c, brush.flags | cflag, [...brush.body, ...le32(count), ...ppts(shown, compressed)])];
    if (r < 0.28) return [prec(0x400d, oid | (prnd() < 0.5 ? 0x2000 : 0) | cflag, [...le32(count), ...ppts(shown, compressed)])];
    if (r < 0.32) return [prec(0x400e, brush.flags | cflag, [...brush.body, ...(compressed ? [...le16(10), ...le16(10), ...le16(40), ...le16(30)] : pfl(0, 200, 4))])];
    if (r < 0.36) return [prec(0x400f, oid | cflag, compressed ? [...le16(10), ...le16(10), ...le16(40), ...le16(30)] : pfl(0, 200, 4))];
    if (r < 0.4) return [prec(0x4014, oid, [...brush.body])];
    if (r < 0.43) return [prec(0x4015, oid, le32(oid))];
    if (r < 0.46) return [prec(0x4016, brush.flags | cflag, [...brush.body, ...f32(pfloat(0, 1)), ...le32(count), ...ppts(Math.min(count, 8), compressed)])];
    if (r < 0.49) return [prec(0x4017, oid | cflag, [...f32(pfloat(0, 1)), ...le32(count), ...ppts(Math.min(count, 8), compressed)])];
    if (r < 0.52) return [prec(0x4018, oid | cflag, [...f32(pfloat(0, 1)), ...le32(pint(-1, 4)), ...le32(pint(-1, 4)), ...le32(count), ...ppts(Math.min(count, 8), compressed)])];
    if (r < 0.55) return [prec(0x4019, oid | cflag, [...le32(count), ...ppts(Math.min(count, 10), compressed)])];
    if (r < 0.58) return [prec(0x401a, oid, zeros(16))];
    if (r < 0.66) {
      const img = pint(0, 4) === 0 ? pint(256, 300) : oid;
      return [prec(0x401b, img, [...le32(0), ...le32(ppick([1, 2])), ...pfl(0, 9, 4), ...le32(prnd() < 0.1 ? 4 : 3), ...ppts(3, prnd() < 0.2)])];
    }
    // a string: its font by the flags' low byte (a missing font draws nothing), its brush or colour, its format and its characters
    const text = ppick(["Hi", "lo", "", "Rodeo 3D", "aé€"]);
    const solid = prnd() < 0.5;
    const body = [...(solid ? le32(pargb()) : le32(pint(0, 300))), ...le32(pint(0, 4)), ...le32(prnd() < 0.05 ? 99 : text.length), ...pfl(-5, 200, 4), ...utf16(text)];
    return [prec(0x401c, (solid ? 0x8000 : 0) | oid, body)];
  };
  /** one EMF+ file: its header, then its records in one comment or one each, and sometimes GDI records before them */
  const plusMadeFile = (): Uint8Array => {
    const only = prnd() < 0.5;
    const recs: number[][] = [plusHeader(only ? 0 : 1)];
    const n = pint(1, 60);
    for (let k = 0; k < n; k++) {
      const s = prnd();
      if (s < 0.3) recs.push(...pobjects());
      else if (s < 0.5) recs.push(...pstate());
      else recs.push(...pdraw());
    }
    if (prnd() < 0.1) recs.push(prec(0x4002, 0, []));
    const comments: number[][] = [];
    if (prnd() < 0.5) comments.push(plusComment(recs.flat()));
    else for (const r of recs) comments.push(plusComment(r));
    const gdi: number[][] = [];
    if (!only && prnd() < 0.5) gdi.push(rect(0, 0, 20, 20));
    if (!only && prnd() < 0.3) gdi.push(textOut(0, 0, "text"));
    return emf([...gdi, ...comments]);
  };
  const plusMadeCount = Number(process.env.EMF_PLUS_FILES ?? 600) * rounds;
  let plusReach = 0;
  let plusDrew = 0;
  let plusThrew = 0;
  const plusComparedBefore = comparedEmf;
  const plusHandedBefore = handedEmf;
  for (let k = 0; k < plusMadeCount; k++) {
    const file = plusMadeFile();
    const page = (() => {
      try {
        return readEmfTs(file);
      } catch {
        return null;
      }
    })();
    if (!page) plusThrew++;
    else {
      if (plusOnlyFileTs(file) || page.notes.some((n) => n.startsWith("The GDI records draw nothing"))) plusReach++;
      if (page.paths.length + page.texts.length + page.pictures.length > 0) plusDrew++;
    }
    compareEmf(file, `EMF+ made-up file ${k}`);
    compareEmf(file.slice(0, pint(0, file.length)), `EMF+ made-up file ${k} cut short`);
    const changed = new Uint8Array(file);
    for (let j = 0; j < 1 + pint(0, 6); j++) changed[pint(0, changed.length - 1)] = pint(0, 255);
    compareEmf(changed, `EMF+ made-up file ${k} with bytes changed`);
  }
  emfCheck(!firstEmfDiff, `${plusMadeCount.toLocaleString("en")} made-up EMF+ files read the same, cut short and changed too (${comparedEmf - plusComparedBefore} compared, ${handedEmf - plusHandedBefore} handed to TypeScript)${firstEmfDiff ? `: ${firstEmfDiff}` : ""}`);
  console.log(`  EMF+ made-up files reaching the EMF+ player (plus-only, or dual with no GDI drawing): ${plusReach.toLocaleString("en")} of ${plusMadeCount.toLocaleString("en")}; ${plusDrew.toLocaleString("en")} drew paths, texts or pictures; ${plusThrew.toLocaleString("en")} made the TypeScript throw (read the same error)`);

  // a big EMF+ file, timed both ways
  {
    const recs: number[][] = [plusHeader(0)];
    for (let k = 0; k < 30000; k++) {
      if (k % 50 === 0) recs.push(...pobjects());
      if (prnd() < 0.5) recs.push(...pdraw());
      else recs.push(...pstate());
    }
    const big = emf([plusComment(recs.flat())]);
    const t0 = performance.now();
    const tsPage = readEmfTs(big);
    const tsMs = performance.now() - t0;
    const t1 = performance.now();
    const rustPage = wasm.strict(0, [big]);
    const rustMs = performance.now() - t1;
    emfCheck(!differ(rustPage, tsPage), `the big EMF+ file (${recs.length.toLocaleString("en")} records, ${big.length.toLocaleString("en")} bytes) reads the same`);
    console.log(`big EMF+ file (${recs.length.toLocaleString("en")} records, ${big.length.toLocaleString("en")} bytes): TypeScript ${tsMs.toFixed(0)} ms, emf.wasm ${rustMs.toFixed(0)} ms`);
  }

  // ---- public samples -------------------------------------------------------------------------------------------------

  const sampleRoot = process.env.EMF_SAMPLES ?? `${process.env.HOME}/Desktop/openvwx-scratch/version-samples`;
  const emfFolder = join(sampleRoot, "emf");
  if (existsSync(emfFolder)) {
    const files: string[] = [];
    const walk = (dir: string): void => {
      for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.emf$/i.test(name)) files.push(p);
      }
    };
    walk(emfFolder);
    let sampleFirst = "";
    const before = handedEmf;
    const comparedBefore = comparedEmf;
    for (const f of files.sort()) {
      const b = new Uint8Array(readFileSync(f));
      const pair = both(b, (x) => readEmfTs(x), (x) => wasm.strict(0, [x]));
      if (!pair) {
        handedEmf++;
        if (plusOnlyFileTs(b)) handedPlusOnly++;
        continue;
      }
      comparedEmf++;
      const d = differ(pair.rust, pair.ts);
      if (d && !sampleFirst) sampleFirst = `${f.slice(emfFolder.length + 1)}: ${d}`;
      comparePlus(b, f.slice(emfFolder.length + 1));
    }
    emfCheck(!sampleFirst && !plusFirst, `${files.length} public EMF samples read the same (${comparedEmf - comparedBefore} compared, ${handedEmf - before} handed to TypeScript, EMF+ records)${sampleFirst ? `: ${sampleFirst}` : ""}${plusFirst ? `; plusOnlyFile ${plusFirst}` : ""}`);
    firstEmfDiff = "";
    plusFirst = "";
  } else {
    console.log(`skip: no EMF samples at ${emfFolder}`);
  }

  // ---- one big file, timed both ways (each run alone) -----------------------------------------------------------------

  {
    const recs: number[][] = [];
    for (let k = 0; k < 50_000; k++) {
      const r = k % 8;
      if (r === 0) recs.push(rect(eint(0, 2000), eint(0, 2000), eint(0, 2000), eint(0, 2000)));
      else if (r === 1) recs.push(lineTo(eint(0, 2000), eint(0, 2000)));
      else if (r === 2) recs.push(moveTo(eint(0, 2000), eint(0, 2000)));
      else if (r === 3) recs.push(textOut(eint(0, 2000), eint(0, 2000), "Text " + k));
      else if (r === 4) recs.push(polyRec(3, [[eint(0, 900), eint(0, 900)], [eint(0, 900), eint(0, 900)], [eint(0, 900), eint(0, 900)]], true));
      else if (r === 5) recs.push(select(eint(0, 2)));
      else if (r === 6) recs.push(pen(eint(0, 2), 0, eint(0, 4), eint(0, 0xffffff)));
      else recs.push(extTextOutA(eint(0, 2000), eint(0, 2000), "ab", 0));
    }
    const big = emf(recs, 1000, 254, [0, 0, 25400, 25400]);
    const t0 = performance.now();
    const tsPage = readEmfTs(big);
    const tsMs = performance.now() - t0;
    const t1 = performance.now();
    const rustPage = wasm.strict(0, [big]);
    const rustMs = performance.now() - t1;
    console.log(`big EMF file (${recs.length.toLocaleString("en")} records, ${big.length.toLocaleString("en")} bytes): TypeScript ${tsMs.toFixed(0)} ms, emf.wasm ${rustMs.toFixed(0)} ms`);
    const d = differ(rustPage, tsPage);
    emfCheck(!d, `the big EMF file reads the same${d ? `: ${d}` : ""}`);
  }

  // ---- routing: index.ts's readEmf and plusOnlyFile give read.ts's and emfPlus.ts's results without the module -----------

  {
    const sample = built[1]!.file;
    const plusSample = plusEmf(0);
    await wasm.use(null);
    emfCheck(!wasm.inUse(), "the module is taken away (EMF)");
    emfCheck(!differ(readEmf(sample), readEmfTs(sample)), "index.ts's readEmf gives read.ts's page without the module");
    emfCheck(plusOnlyFile(plusSample) === plusOnlyFileTs(plusSample), "index.ts's plusOnlyFile gives emfPlus.ts's answer without the module");
    await wasm.use(bytes);
    emfCheck(wasm.inUse() && wasm.call(0, [sample]) !== NO_WASM, "with the module back, the routed readEmf runs in emf.wasm");
    emfCheck(wasm.call(2, [plusSample]) === plusOnlyFileTs(plusSample), "with the module back, plusOnlyFile gives emfPlus.ts's answer");
  }

  console.log(`EMF: ${comparedEmf.toLocaleString("en")} files compared, ${handedEmf.toLocaleString("en")} handed to TypeScript (EMF+ records and their embedded metafiles)`);
}

// ---- routing: index.ts's readWmf gives the TypeScript's page once the module is taken away ---------------------------

{
  const sample = built[0]!.file;
  await wasm.use(null);
  check(!wasm.inUse(), "the module is taken away");
  const routed = readWmf(sample);
  check(!differ(routed, readWmfTs(sample)), "index.ts's readWmf gives read.ts's page without the module");
  await wasm.use(bytes);
  check(wasm.inUse() && wasm.call(1, [sample]) !== NO_WASM, "with the module back, the routed readWmf runs in emf.wasm");
}

console.log(`${compared.toLocaleString("en")} files compared, ${handed} handed to TypeScript`);
if (failures > 0) {
  console.log(`${failures} failed`);
  process.exit(1);
}
console.log("all EMF and WMF checks passed");
