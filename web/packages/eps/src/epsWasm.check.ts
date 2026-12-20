// Checks eps.wasm (the Rust in ../rust) against read.ts and epsPicture.ts: the same values, or the same error, to the bit. Run
// from web/:
//   npx tsx packages/eps/src/epsWasm.check.ts </dev/null
// On EPS headers made up here (DSC comments, bounding boxes, DOS headers with PostScript, WMF and TIFF sections, TIFFs with
// SHORT and LONG widths, EPSI previews with CR, LF and CR LF lines), on EPSI previews of many sizes and depths, on PNGs made
// here (every colour type and depth, palettes, Adam7, damaged streams) and JPEG starts, on random bytes for ascii85, on
// each of those cut and scrambled, on the public EPS samples (EPS_SAMPLES: default ~/Desktop/openvwx-scratch/version-samples/eps,
// searched recursively), and on a big picture, timed. Set EPS_WASM_ROUNDS for more made-up inputs (default 1).
// `npx tsx scripts/rust.ts check` makes sure eps.wasm was built from the Rust as it is.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { deflate } from "@rodeo.build/codecs";
import { differ, NO_WASM } from "@rodeo.build/format";
import { readEps as readEpsTs, epsiGrey as epsiGreyTs } from "./read.ts";
import { ascii85Ts, psPictureTs } from "./epsPicture.ts";
import { readEps, epsiGrey } from "./index.ts";
import { ascii85, psPicture } from "./epsPicture.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../eps.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `eps.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

/** the TypeScript's value or message, and eps.wasm's: a trap fails, rather than falling back */
function run(f: () => unknown): unknown {
  try {
    return { value: f() };
  } catch (e) {
    if (e instanceof WebAssembly.RuntimeError) return { trap: e.message };
    return { error: (e as Error).message };
  }
}

let compared = 0;
/** how many inputs gave a value (not null), by kind: so the check shows it reads more than nulls */
const values: Record<string, number> = {};
function valued(kind: string, ts: unknown): void {
  if (typeof ts === "object" && ts !== null && "value" in ts && (ts as { value: unknown }).value !== null) values[kind] = (values[kind] ?? 0) + 1;
}
const firsts: Record<string, string> = {};
function note(kind: string, d: string, where: string): void {
  if (d && !firsts[kind]) firsts[kind] = `${d}\n     in ${where}`;
}
const hexOf = (b: Uint8Array): string => Array.from(b.subarray(0, 48), (x) => x.toString(16).padStart(2, "0")).join(" ");

function compareRead(file: Uint8Array, where: string): void {
  const ts = run(() => readEpsTs(new Uint8Array(file)));
  const rust = run(() => wasm.strict(0, [new Uint8Array(file)]));
  compared++;
  valued("read", ts);
  note("read", differ(rust, ts), `${where} (${hexOf(file)})`);
}
function compareGrey(file: Uint8Array, where: string): void {
  const ts = run(() => epsiGreyTs(new Uint8Array(file)));
  const rust = run(() => wasm.strict(1, [new Uint8Array(file)]));
  compared++;
  valued("grey", ts);
  note("grey", differ(rust, ts), where);
}
function comparePicture(file: Uint8Array, where: string): void {
  const ts = run(() => psPictureTs(new Uint8Array(file)));
  const rust = run(() => wasm.strict(2, [new Uint8Array(file)]));
  compared++;
  valued("picture", ts);
  note("picture", differ(rust, ts), `${where} (${hexOf(file)})`);
}
function compareAscii(file: Uint8Array, where: string): void {
  const ts = run(() => ascii85Ts(new Uint8Array(file)));
  const rust = run(() => wasm.strict(3, [new Uint8Array(file)]));
  compared++;
  note("ascii85", differ(rust, ts), where);
}

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);
const latin = (s: string): Uint8Array => Uint8Array.from(s, (c) => c.charCodeAt(0) & 0xff);

let seed = 4242;
const rand = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
const int = (n: number): number => Math.floor(rand() * n);
const pick = <T>(a: readonly T[]): T => a[int(a.length)]!;
const brk = (): string => pick(["\n", "\n", "\r\n", "\r"]);

// ---- EPS files made up here --------------------------------------------------------------------------------------

const DSC = [
  "%!PS-Adobe-3.0 EPSF-3.0", "%!PS-Adobe-3.0", "%!PostScript", "%!PS-Adobe-2.0 EPSF-1.2 extra", "%!PS-Adobe-", "%!PS-Adobe-3.0 EPSF-",
  "%!PS-Adobe-3.0 EPSF-3.0x", "%!PS-Adobe-3.0\tEPSF-3.0", "%%Creator: Rodeo  ", "%%Creator:",
  "%%BoundingBox: 0 0 612 792", "%%BoundingBox: 0 0 612", "%%BoundingBox: (atend)", "%%BoundingBox: 1 2 3 4.5", "%%BoundingBox: 1 2 x 4",
  "%%BoundingBox: 5 5 6 6", "%%BoundingBox: -1e3 0 1.5e2 9", "%%BoundingBox:",
  "%%HiResBoundingBox: 0.5 0.5 10.25 20", "%%HiResBoundingBox: 1 2 3",
  "%%Title: (A \\(title\\) \\\\ x)", "%%Title: plain title", "%%Title: (unclosed", "%%Title:",
  "%%CreationDate: (2026-12-09)", "%%Pages: 3", "%%Pages: -1", "%%Pages: (atend)", "%%Pages:", "%%Pages: 2.5", "%%Pages:   7  ",
  "%%LanguageLevel: 2", "%%LanguageLevel: x", "%%LanguageLevel:", "%%LanguageLevel: 3.0",
  "%%DocumentNeededResources: font Helvetica Times-Roman", "%%DocumentNeededResources: procset x", "%%DocumentNeededResources:", "%%DocumentNeededResources: font  ",
  "%%EndComments", "%%Trailer", "showpage", "%%BeginPreview: 4 4 8 4", "%%BeginPreview: 0 0 8", "%%BeginPreview: 2 2 x", "%%BeginPreview:", "%%EndPreview",
  "%%Title: after comments",
];

/** a block of EPSI preview lines: width height depth lines, then hex lines starting with % (the file's own breaks) */
function epsiBlock(): string {
  const w = pick([1, 2, 4, 3, 8]);
  const h = pick([1, 2, 4, 3]);
  const depth = pick([8, 8, 8, 1, 4]);
  const n = w * h * 2;
  let hex = "";
  for (let i = 0; i < n; i++) hex += pick(["0", "a", "F", "7", "c", "g", " ", "-", "+"])[0] + "";
  const lines: string[] = [];
  let at = 0;
  while (at < hex.length) {
    const cut = 1 + int(12);
    lines.push("%" + hex.slice(at, at + cut));
    at += cut;
  }
  return `%%BeginPreview: ${w} ${h} ${depth} ${h}${brk()}${lines.join(brk())}${brk()}%%EndPreview${brk()}`;
}

/** a TIFF whose IFD gives a width and height as SHORT or LONG values */
function tiff(width: number, height: number, longW: boolean): Uint8Array {
  const out: number[] = [0x49, 0x49, 42, 0, 8, 0, 0, 0];
  out.push(2, 0);
  const entry = (tag: number, value: number, long: boolean): number[] => {
    const v = [value & 0xff, (value >> 8) & 0xff, (value >> 16) & 0xff, (value >>> 24) & 0xff];
    return [tag & 0xff, tag >> 8, long ? 4 : 3, 0, 1, 0, 0, 0, ...(long ? v : [v[0], v[1], 0, 0])];
  };
  out.push(...entry(256, width, longW), ...entry(257, height, false));
  out.push(0, 0, 0, 0);
  return Uint8Array.from(out);
}

/** a DOS-headed EPS: its PostScript, and a WMF and TIFF section, with offsets and lengths that may run past the file */
function dosEps(body: Uint8Array, tf: Uint8Array = tiff(pick([16, 70000, 3]), pick([16, 2]), rand() < 0.5)): Uint8Array {
  const psOff = 30;
  const psLen = body.length;
  const tiffOff = 30 + psLen;
  const tiffLen = rand() < 0.8 ? tf.length : tf.length + 500;
  const u32 = (n: number): number[] => [n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff, (n >>> 24) & 0xff];
  const head = [0xc5, 0xd0, 0xd3, 0xc6, ...u32(psOff), ...u32(psLen), ...u32(0), ...u32(0), ...u32(tiffOff), ...u32(tiffLen)];
  head.length = 30;
  const all = new Uint8Array(30 + psLen + tf.length);
  all.set(head, 0);
  all.set(body, 30);
  all.set(tf, 30 + psLen);
  return all;
}

function madeUpEps(): Uint8Array {
  const lines: string[] = [];
  const first = pick(DSC.filter((d) => d.startsWith("%!")));
  lines.push(first);
  const n = 2 + int(12);
  for (let i = 0; i < n; i++) {
    if (rand() < 0.15) lines.push(epsiBlock().replace(/\r?\n$/, ""));
    else lines.push(pick(DSC));
  }
  let text = lines.join(brk()) + brk() + "newpath\n0 0 moveto\nshowpage\n";
  let out = latin(text);
  if (rand() < 0.2) out = dosEps(out);
  const r = rand();
  if (r < 0.08) out = out.slice(0, int(out.length + 1));
  else if (r < 0.12) out[int(out.length)] = int(256);
  return out;
}

const FIXED_EPS: Uint8Array[] = [
  enc("%!PS-Adobe-3.0 EPSF-3.0\n%%BoundingBox: 0 0 612 792\n%%Title: (Rodeo \\(test\\))\n%%Pages: 1\n%%EndComments\nshowpage\n"),
  enc("%!PS-Adobe-3.0\r%%BoundingBox: (atend)\r%%Pages: 4\r%%Trailer\r%%BoundingBox: 3 4 5 6\r"),
  enc("%!PS-Adobe-3.0 EPSF-3.0\n%%BoundingBox: (atend)\n%%Trailer\n"),
  enc("%!PS-Adobe-3.0 EPSF-3.0\n%%BeginPreview: 3 2 8 2\n%1f0a\n%2b3c\n%%EndPreview\n%%EndComments\n"),
  enc("%!PS-Adobe-3.0 EPSF-3.0\r%%BeginPreview: 2 2 8 2\r%ffff\r%0000\r%%EndPreview\r"),
  enc("%!PS-Adobe-3.0 EPSF-3.0\r\n%%BeginPreview: 2 1 8 1\r\n%-1+2\r\n%%EndPreview\r\n"),
  enc("%!PS-Adobe-3.0 EPSF-3.0\n%%BeginPreview: 2 1 1 1\n%ff\n%%EndPreview\n"),
  enc("%!PS-Adobe-3.0 EPSF-3.0\n%%BeginPreview: 2 1 8 1\n%ff\n%%EndPreview\n"),
  enc("%!PS-Adobe-3.0 EPSF-3.0\n%%BeginPreview: 2 1 8\n%zz\n%%EndPreview\n"),
  enc("%!PS-Adobe-3.0 EPSF-3.0\n%%BeginPreview: 1 1 8 1\n%a\n%%EndPreview"),
  enc("%!PS-Adobe-3.0 EPSF-3.0\n%%DocumentNeededResources: font A B\n%%DocumentNeededResources: font C\n"),
  enc("%!PS-Adobe-3.0 EPSF-3.0\n%%Title: (unclosed\n%%BoundingBox: 1 1 1 1\n"),
  enc("%!PS-Adobe-3.0 EPSF-3.0\n%%BeginPreview:\n"),
  enc("not an eps file\n"),
  enc(""),
  enc("%!"),
  enc("%!PS-Adobe-3.0 EPSF-3.0\n"),
  dosEps(enc("%!PS-Adobe-3.0 EPSF-3.0\n%%BoundingBox: 0 0 10 10\n%%EndComments\n")),
  dosEps(enc("%!PS-Adobe-3.0 EPSF-3.0\n%%BoundingBox: 0 0 10 10\n")),
  (() => {
    // a DOS header whose PostScript runs past the end: the %! line is found after the header
    const b = dosEps(enc("%!PS-Adobe-3.0 EPSF-3.0\n%%BoundingBox: 0 0 10 10\n"));
    b[4] = 0xff;
    b[5] = 0xff;
    return b;
  })(),
  // a LONG width of 70000 (the entry's type at +2 is LONG, so the value is 32 bits): the TypeScript read it as 4464 before
  dosEps(enc("%!PS-Adobe-3.0 EPSF-3.0\n%%BoundingBox: 0 0 10 10\n"), tiff(70000, 16, true)),
  // a font list too long for a spread (300,000 names passed as arguments threw before)
  enc(`%!PS-Adobe-3.0 EPSF-3.0\n%%DocumentNeededResources: font ${Array.from({ length: 300000 }, (_, i) => `F${i % 10}`).join(" ")}\n%%EndComments\n`),
  // a CR-only EPSI preview (the TypeScript found no line break and gave null before)
  enc("%!PS-Adobe-3.0 EPSF-3.0\r%%BeginPreview: 2 1 8 1\r%ff00\r%%EndPreview\r"),
];
// the TIFF-width fixes: a LONG width of 70000 and a SHORT one of 3 give the sizes the IFD states
for (const [i, t] of FIXED_EPS.entries()) {
  compareRead(t, `fixed ${i}`);
  compareGrey(t, `fixed ${i}`);
}
check(!firsts.read && !firsts.grey, `the check's own EPS files read the same (${FIXED_EPS.length})${firsts.read ? `: ${firsts.read}` : ""}${firsts.grey ? `: ${firsts.grey}` : ""}`);
delete firsts.read;
delete firsts.grey;

const ROUNDS = Number(process.env.EPS_WASM_ROUNDS ?? 1);
for (let k = 0; k < 900 * ROUNDS; k++) {
  const file = madeUpEps();
  compareRead(file, `made-up EPS ${k}`);
  compareGrey(file, `made-up EPS ${k}`);
}
check(!firsts.read, `${(900 * ROUNDS).toLocaleString("en")} made-up EPS files read the same${firsts.read ? `: ${firsts.read}` : ""}`);
check(!firsts.grey, `${(900 * ROUNDS).toLocaleString("en")} made-up EPS files: their EPSI previews read the same${firsts.grey ? `: ${firsts.grey}` : ""}`);
delete firsts.read;
delete firsts.grey;

// ---- PNGs made here --------------------------------------------------------------------------------------------

const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
const DEPTHS_FOR: Record<number, number[]> = { 0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16] };

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  return out;
}

/** the bytes of an Adam7 pass set's raw data (each pass's rows, each with its filter byte) for a picture of w x h */
function adam7Size(w: number, h: number, channels: number, depth: number): number {
  const passes = [
    [0, 0, 8, 8],
    [4, 0, 8, 8],
    [0, 4, 4, 8],
    [2, 0, 4, 4],
    [0, 2, 2, 4],
    [1, 0, 2, 2],
    [0, 1, 1, 2],
  ];
  let total = 0;
  for (const [x0, y0, dx, dy] of passes) {
    const pw = w > x0 ? Math.ceil((w - x0) / dx) : 0;
    const ph = h > y0 ? Math.ceil((h - y0) / dy) : 0;
    if (pw > 0 && ph > 0) total += ph * (1 + Math.ceil((pw * channels * depth) / 8));
  }
  return total;
}

function madeUpPng(): Uint8Array {
  const colour = pick([0, 2, 3, 4, 6, 0, 2, 3, 9]);
  const depth = pick(DEPTHS_FOR[colour] ?? [8, 1]);
  const interlace = rand() < 0.3 ? 1 : 0;
  const w = 1 + int(12);
  const h = 1 + int(10);
  const channels = CHANNELS[colour] ?? 1;
  const stride = Math.ceil((w * channels * depth) / 8);
  let raw: Uint8Array;
  if (interlace) raw = new Uint8Array(adam7Size(w, h, channels, depth)).map(() => int(256));
  else {
    raw = new Uint8Array(h * (1 + stride));
    for (let y = 0; y < h; y++) {
      raw[y * (1 + stride)] = int(5);
      for (let i = 0; i < stride; i++) raw[y * (1 + stride) + 1 + i] = int(256);
    }
  }
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, w);
  dv.setUint32(4, h);
  ihdr[8] = depth;
  ihdr[9] = colour;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = interlace;
  const parts: Uint8Array[] = [
    Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
  ];
  if (colour === 3) parts.push(chunk("PLTE", Uint8Array.from({ length: 3 * (1 << depth) }, () => int(256))));
  if (rand() < 0.5) parts.push(chunk("tEXt", enc("Comment\0x")));
  parts.push(chunk("IDAT", deflate(raw)));
  parts.push(chunk("IEND", new Uint8Array(0)));
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

function madeUpJpeg(): Uint8Array {
  const body = [0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0];
  const sof = [0xff, pick([0xc0, 0xc2, 0xc1]), 0, 11, pick([8, 8, 12]), int(40) >> 8, int(40), 0, pick([1, 2, 3]), 1, 0x11, 0, 2, 0x11, 0, 3, 0x11, 0];
  const rest = Array.from({ length: int(12) }, () => int(256));
  return Uint8Array.from([...body, ...sof, ...rest, 0xff, 0xd9]);
}

const rounds2 = ROUNDS;
for (let k = 0; k < 400 * rounds2; k++) {
  const r = rand();
  let file: Uint8Array;
  if (r < 0.7) file = madeUpPng();
  else if (r < 0.85) file = madeUpJpeg();
  else file = Uint8Array.from({ length: int(40) }, (_, i) => (i < 4 ? pick([0x89, 0xff]) : int(256)));
  if (rand() < 0.1) file = file.slice(0, int(file.length + 1));
  comparePicture(file, `made-up picture ${k}`);
}
check(!firsts.picture, `${(400 * rounds2).toLocaleString("en")} made-up pictures (PNG every colour type and depth, palettes, Adam7, damaged; JPEG starts) read the same${firsts.picture ? `: ${firsts.picture}` : ""}`);
delete firsts.picture;

// ---- ascii85 ---------------------------------------------------------------------------------------------------

for (let k = 0; k < 300 * ROUNDS; k++) {
  const file = Uint8Array.from({ length: int(90) }, () => int(256));
  compareAscii(file, `ascii85 ${k}`);
}
compareAscii(new Uint8Array(0), "ascii85 empty");
compareAscii(Uint8Array.from([0, 0, 0, 0]), "ascii85 zeros");
compareAscii(Uint8Array.from([255, 255, 255, 255, 255]), "ascii85 ff");
check(!firsts.ascii85, `made-up bytes in ascii85 read the same${firsts.ascii85 ? `: ${firsts.ascii85}` : ""}`);
delete firsts.ascii85;

// ---- public samples --------------------------------------------------------------------------------------------

const SAMPLE_FOLDER = process.env.EPS_SAMPLES ?? `${process.env.HOME}/Desktop/openvwx-scratch/version-samples/eps`;
const samples: { name: string; bytes: Uint8Array }[] = [];
if (existsSync(SAMPLE_FOLDER)) {
  for (const f of readdirSync(SAMPLE_FOLDER, { recursive: true }).map(String).sort()) {
    if (/\.(eps|ps|epsf|epsi)$/i.test(f)) samples.push({ name: f, bytes: readFileSync(join(SAMPLE_FOLDER, f)) });
  }
}
for (const s of samples) {
  compareRead(s.bytes, s.name);
  compareGrey(s.bytes, s.name);
  comparePicture(s.bytes, s.name);
  for (let k = 0; k < 20; k++) {
    const b = new Uint8Array(s.bytes);
    if (k % 2) b.set(b.slice(0, int(b.length)), 0);
    else b.fill(0, int(b.length));
    compareRead(b.slice(0, int(b.length) + 1), `${s.name} cut`);
    compareRead(b, `${s.name} scrambled`);
  }
}
check(!firsts.read && !firsts.grey && !firsts.picture, `${samples.length} samples, cut and scrambled, read the same${firsts.read ?? firsts.grey ?? firsts.picture ? `: ${firsts.read ?? firsts.grey ?? firsts.picture}` : ""}`);
if (!samples.length) console.log("no EPS sample folder; samples not compared");
delete firsts.read;
delete firsts.grey;
delete firsts.picture;

// ---- big, timed ------------------------------------------------------------------------------------------------

{
  const w = 1200;
  const h = 1000;
  const raw = new Uint8Array(h * (1 + w * 3));
  for (let y = 0; y < h; y++) for (let x = 0; x < w * 3; x++) raw[y * (1 + w * 3) + 1 + x] = (x * 7 + y * 13) & 0xff;
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, w);
  dv.setUint32(4, h);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const png = new Uint8Array([...[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], ...chunk("IHDR", ihdr), ...chunk("IDAT", deflate(raw)), ...chunk("IEND", new Uint8Array(0))]);
  let t = performance.now();
  const ts = psPictureTs(png);
  const tsMs = performance.now() - t;
  t = performance.now();
  const rust = wasm.strict(2, [png]);
  const rustMs = performance.now() - t;
  check(differ(rust, ts) === "", `a ${w}x${h} RGB PNG (${(png.length / 1e6).toFixed(2)} MB) reads the same: TypeScript ${tsMs.toFixed(0)} ms, eps.wasm ${rustMs.toFixed(0)} ms`);
  const big = Array.from({ length: 6000 }, (_, i) => `%${(i % 60 + 0x41).toString(16)}${"0123456789abcdef".repeat(4)}`).join("\n");
  const eb = enc(`%!PS-Adobe-3.0 EPSF-3.0\n%%BoundingBox: 0 0 1 1\n%%BeginPreview: 512 6000 8 6000\n${big}\n%%EndPreview\n`);
  t = performance.now();
  const tsEps = epsiGreyTs(eb);
  const tsEpsMs = performance.now() - t;
  t = performance.now();
  const rustEps = wasm.strict(1, [eb]);
  const rustEpsMs = performance.now() - t;
  check(differ(rustEps, tsEps) === "", `a 6000-line EPSI preview (${(eb.length / 1e6).toFixed(2)} MB) reads the same: TypeScript ${tsEpsMs.toFixed(0)} ms, eps.wasm ${rustEpsMs.toFixed(0)} ms`);
}

// ---- routing ---------------------------------------------------------------------------------------------------

await wasm.use(null);
const probe = FIXED_EPS[0]!;
check(wasm.call(0, [probe]) === NO_WASM && wasm.call(2, [probe]) === NO_WASM, "with no module, the wrappers give NO_WASM");
check(differ(readEps(probe), readEpsTs(probe)) === "" && differ(epsiGrey(probe), epsiGreyTs(probe)) === "" && differ(psPicture(probe), psPictureTs(probe)) === "" && ascii85(probe) === ascii85Ts(probe), "with no module, the readers and pictures are read.ts's and epsPicture.ts's");

console.log(`\n${compared.toLocaleString("en")} inputs compared; with a value (not null): ${JSON.stringify(values)}`);
console.log(failures ? `${failures} FAILED` : "all passed");
process.exit(failures ? 1 : 0);
