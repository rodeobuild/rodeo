// Checks emf.wasm (the Rust in ../rust) against the TypeScript readers: the same page, or the same error message, to the bit.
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
import { readWmf as readWmfTs } from "./wmfRead.ts";
import { readWmf } from "./index.ts";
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
console.log("all WMF checks passed");
