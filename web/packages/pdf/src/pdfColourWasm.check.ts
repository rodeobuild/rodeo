// Checks the PDF colour spaces, picture decoders and inline pictures in Rust (rust/src/colour.rs, image.rs, and the
// probes of slice_probes.rs, operations 71 to 76) against read.ts and pdfImage.ts, to the bit. Run from web/:
//   npx tsx packages/pdf/src/pdfColourWasm.check.ts
// Made-up input: colour space objects of every family (device, Indexed with byte tables and streams, Separation and
// DeviceN with type 2 and 4 tint transforms, Lab with its ranges, ICCBased of 1, 3 and 4 components over made-up and
// real profiles, CalRGB, Pattern, unknown families, names through a resource dictionary), each at colours with NaN and
// infinities; inline pictures (abbreviations, filters, lengths right and wrong, EI in the data); PNGs of every colour
// type, depth, palette, colour key and interlace, cut short or with bytes changed; stencil masks; pngOf pixels.
// Public samples under ~/Desktop/openvwx-scratch/version-samples/pdf (every PDF_SAMPLE_STRIDE-th file, 10 by default):
// every colour space object and every image's colour space, and the JPEG pictures of each file. A trap or a difference
// is a failure; a hand-off to the TypeScript is counted, not failed. Timed: imageSpace with image decoding on the largest
// sample's pictures, module against TypeScript.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { inflateSync } from "node:zlib";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { colorSpaceOf, imageSpace, inlineImage, pngOf, Name, Ref, Reader, stencilPaint, Stream, type Dict } from "./read.ts";
import { pdfImage } from "./pdfImage.ts";

const MODULE = await WebAssembly.compile(readFileSync(new URL("../pdf.wasm", import.meta.url)));
await wasm.use(MODULE);

// ---- helpers ----------------------------------------------------------------------------------------------

type Outcome = { ok: true; value: unknown } | { ok: false; error: string };
let cases = 0;
let compared = 0;
let failures = 0;
let handed = 0;
let traps = 0;
let answered = 0;
const handedWhy = new Map<string, number>();
const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

async function tsOutcome(f: () => Promise<unknown>): Promise<Outcome> {
  try {
    return { ok: true, value: await f() };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

/** The module's outcome, or null when it handed the input to the TypeScript (counted). A trap restarts in the background. */
async function rustOutcome(op: number, input: unknown): Promise<Outcome | null> {
  try {
    return { ok: true, value: wasm.strict(op, input) };
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      handed++;
      handedWhy.set(e.message, (handedWhy.get(e.message) ?? 0) + 1);
      return null;
    }
    if (e instanceof WebAssembly.RuntimeError) {
      traps++;
      failures++;
      console.log(`FAIL trap in op ${op}: ${(e as Error).message}`);
      while (!wasm.inUse()) await sleep(2);
      return null;
    }
    return { ok: false, error: (e as Error).message };
  }
}

function compare(what: string, ts: Outcome, rs: Outcome | null): void {
  if (rs === null) return;
  compared++;
  if (ts.ok && ts.value !== null) answered++;
  const fail = (diff: string): void => {
    failures++;
    if (failures <= 40) console.log(`FAIL ${what}: ${diff}`);
  };
  if (ts.ok !== rs.ok) fail(`${ts.ok ? "value" : `error ${ts.error}`} is not ${rs.ok ? "value" : `error ${rs.error}`}`);
  else if (ts.ok && rs.ok) {
    const d = differ(ts.value, rs.value);
    if (d) fail(d);
  } else if (!ts.ok && !rs.ok && ts.error !== rs.error) fail(`error ${ts.error} is not ${rs.error}`);
}

async function check(what: string, ts: () => Promise<unknown>, op: number, input: unknown, norm?: (v: unknown) => unknown): Promise<void> {
  cases++;
  const t = await tsOutcome(ts);
  const r = await rustOutcome(op, input);
  // a value both sides give in different forms (a PNG deflated by different zlibs) is compared in one form
  if (norm && t.ok) t.value = norm(t.value);
  if (norm && r?.ok) r.value = norm(r.value);
  compare(what, t, r);
}

/**
 * A PNG's chunks with its image data inflated: read.ts deflates with the engine's CompressionStream and the module with
 * codecs' Rust deflate, so their PNGs hold the same chunks and image data but not the same bytes.
 */
function pngChunks(v: unknown): unknown {
  if (!(v instanceof Uint8Array)) return v;
  const dv = new DataView(v.buffer, v.byteOffset, v.byteLength);
  const out: unknown[] = [v.subarray(0, 8)];
  const idat: Uint8Array[] = [];
  for (let p = 8; p + 12 <= v.length; ) {
    const n = dv.getUint32(p);
    const type = String.fromCharCode(...v.subarray(p + 4, p + 8));
    const data = v.subarray(p + 8, p + 8 + n);
    if (type === "IDAT") idat.push(data);
    else out.push([type, data]);
    p += 12 + n;
  }
  const joined = new Uint8Array(idat.reduce((k, d) => k + d.length, 0));
  idat.reduce((k, d) => (joined.set(d, k), k + d.length), 0);
  out.push(["IDAT inflated", new Uint8Array(inflateSync(joined))]);
  return out;
}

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

const pick = <T,>(r: () => number, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];
const text = (s: string): Uint8Array => Uint8Array.from(s, (c) => c.charCodeAt(0) & 255);
const hex = (b: readonly number[]): string => b.map((x) => x.toString(16).padStart(2, "0")).join("");
const bytesOf = (r: () => number, n: number): number[] => Array.from({ length: n }, () => Math.floor(r() * 256));

/** A PDF file holding the given objects; a stream's body is its data (its /Length is set here). */
type Def = { num: number; dict: string; stream?: Uint8Array; raw?: string };
function pdfFile(defs: Def[]): Uint8Array {
  const parts: Uint8Array[] = [text("%PDF-1.4\n")];
  for (const d of defs) {
    if (d.raw !== undefined) parts.push(text(`${d.num} 0 obj\n${d.raw}\nendobj\n`));
    else if (d.stream) parts.push(text(`${d.num} 0 obj\n<< ${d.dict} /Length ${d.stream.length} >>\nstream\n`), d.stream, text("\nendstream\nendobj\n"));
    else parts.push(text(`${d.num} 0 obj\n<< ${d.dict} >>\nendobj\n`));
  }
  parts.push(text(`trailer\n<< /Size ${defs.length + 1} >>\n%%EOF\n`));
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** The wire form of a read.ts value (what probes.rs's dict_value gives): a Name is {name}, a Ref {num, gen}. */
function wire(v: unknown): unknown {
  if (v instanceof Name) return { name: v.v };
  if (v instanceof Ref) return { num: v.num, gen: v.gen };
  if (Array.isArray(v)) return v.map(wire);
  if (v instanceof Map) return [...v].map(([k, x]) => [k, wire(x)]);
  return v;
}

const EDGE = [0, 1, -1, 0.5, 0.25, 2, -0.5, 1.5, 0.999, 1e-9, 255, NaN, Infinity, -Infinity];
/** a colour's components: ordinary values, sometimes edges, sometimes a short or long list */
function colours(r: () => number, n: number): number[][] {
  return Array.from({ length: n }, () => {
    const len = r() < 0.1 ? Math.floor(r() * 6) : 1 + Math.floor(r() * 4);
    return Array.from({ length: len }, () => (r() < 0.2 ? pick(r, EDGE) : Math.round((r() * 1.6 - 0.3) * 1000) / 1000));
  });
}

// ---- colour spaces -------------------------------------------------------------------------------------

/** Each colour space's object as the PDF writes it, with the objects it names (numbers 2 and up). */
function madeUpSpace(r: () => number): { defs: Def[]; resource: boolean } {
  const fn1 = `<< /FunctionType 2 /Domain [0 1] /C0 [${bytesOf(r, 3).map((x) => (x / 255).toFixed(3)).join(" ")}] /C1 [${bytesOf(r, 3).map((x) => (x / 255).toFixed(3)).join(" ")}] /N 1 >>`;
  const fn4 = `<< /FunctionType 4 /Domain [0 1 0 1 0 1 0 1] /Range [0 1 0 1 0 1 0 1 0 1 0 1] >>`;
  const defs: Def[] = [];
  defs.push({ num: 2, dict: "", raw: fn1 });
  defs.push({ num: 3, dict: "", raw: fn4 });
  defs.push({ num: 4, dict: "/FunctionType 4 /Domain [0 1 0 1 0 1 0 1] /Range [0 1 0 1 0 1 0 1 0 1 0 1]", stream: text(pick(r, ["{ 0.5 mul }", "{ dup 0.2 mul exch 0.3 mul }", "{ pop 1 0 0 }", "{ 1 exch sub 0 0 }"])) });
  const table = bytesOf(r, 3 * (1 + Math.floor(r() * 8)));
  defs.push({ num: 5, dict: "", stream: Uint8Array.from(table) });
  defs.push({ num: 6, dict: `/N ${pick(r, [1, 3, 4])}`, stream: Uint8Array.from(bytesOf(r, 40 + Math.floor(r() * 200))) });
  const hival = Math.floor(r() * 8);
  const forms = [
    "/DeviceGray",
    "/DeviceRGB",
    "/DeviceCMYK",
    "/Pattern",
    "/CalRGB",
    "/CalGray",
    `[/Indexed /DeviceRGB ${hival} <${hex(bytesOf(r, 3 * (hival + 1)))}>]`,
    `[/Indexed /DeviceRGB ${hival} 5 0 R]`,
    `[/Indexed /DeviceCMYK ${hival} <${hex(bytesOf(r, 4 * (hival + 1)))}>]`,
    `[/Indexed /Lab ${hival} <${hex(bytesOf(r, 3 * (hival + 1)))}>]`,
    `[/Indexed /DeviceGray 255 <${hex(bytesOf(r, 256))}>]`,
    `[/I /RGB 1 <${hex(bytesOf(r, 6))}>]`,
    `[/Indexed [/ICCBased 6 0 R] ${hival} <${hex(bytesOf(r, 4 * (hival + 1)))}>]`,
    `[/Indexed /DeviceRGB -2 <00>]`,
    `[/Indexed /DeviceCMYK 2.5 <${hex(bytesOf(r, 12))}>]`,
    `[/Lab << /WhitePoint [0.9505 1 1.089] /Range [-100 100 -100 100] >>]`,
    `[/Lab << /WhitePoint [0.9642 1 0.8249] /Range [-${1 + Math.floor(r() * 120)} 90 -20 ${1 + Math.floor(r() * 99)}] >>]`,
    `[/Lab << >>]`,
    `[/Lab 7]`,
    `[/ICCBased 6 0 R]`,
    `[/ICCBased 6 0 R]`,
    `[/ICCBased 4 0 R]`,
    `[/ICCBased 7 0 R]`,
    `[/CalRGB << /WhitePoint [1 1 1] >>]`,
    `[/Separation /Ink /DeviceRGB 2 0 R]`,
    `[/Separation /Ink /DeviceCMYK 3 0 R]`,
    `[/Separation /Ink /DeviceGray 4 0 R]`,
    `[/Separation /None /DeviceGray 2 0 R]`,
    `[/Separation /All /DeviceCMYK 3 0 R]`,
    `[/Separation /All /DeviceGray 2 0 R]`,
    `[/Separation /Ink /Pattern 2 0 R]`,
    `[/Separation /Ink /DeviceGray]`,
    `[/DeviceN [/A /B] /DeviceCMYK 3 0 R]`,
    `[/DeviceN [/A /None /B] /DeviceRGB 2 0 R]`,
    `[/DeviceN [/A /B] /DeviceGray 9 0 R]`,
    `[/DeviceN [/All] /Lab 3 0 R]`,
    `[/DeviceN [/A /B /C /D] /DeviceCMYK 4 0 R]`,
    `[/DeviceN [] /DeviceRGB 2 0 R]`,
    `[/Foo /Bar]`,
    `[]`,
    `[/Lab]`,
    `[/Separation /Ink /DeviceRGB]`,
    "/CS0",
    "/Unknown",
    "7",
    "[/Indexed /DeviceRGB 4 0 R]",
  ];
  const form = pick(r, forms);
  defs.push({ num: 1, dict: "", raw: form });
  return { defs, resource: form === "/CS0" };
}

/** Colour space probes: a made-up file, its colour space object 1, the colours; the module's and TypeScript's results. */
async function colourSpaceCases(seed: number, n: number): Promise<void> {
  const r = rng(seed);
  for (let i = 0; i < n; i++) {
    const { defs, resource } = madeUpSpace(r);
    const resNum = resource ? 20 : null;
    const allDefs = resource ? [...defs, { num: 20, dict: "/ColorSpace << /CS0 << /Separation /Ink /DeviceRGB 2 0 R >> >>" }, { num: 21, dict: "/ColorSpace << /CS0 [/Indexed /DeviceRGB 1 <00ff00>] >>" }] : defs;
    const bytes = pdfFile(allDefs);
    const cs = colours(r, 6);
    const variants: Uint8Array[] = [bytes, bytes.subarray(0, Math.floor(bytes.length * (0.6 + r() * 0.4)))];
    for (const b of variants) {
      const res = resNum;
      await check(`colour space ${i}`, async () => {
        const rd = new Reader(b);
        await rd.open();
        const sp = await colorSpaceOf(rd, new Ref(1, 0), res === null ? null : (rd.get(new Ref(res, 0)) as Dict | null));
        return { n: sp.n, initial: [...sp.initial], range: sp.range ?? null, rgb: cs.map((c) => { const x = sp.rgb(c); return x ? [x.r, x.g, x.b] : null; }) };
      }, 71, [b, 1, cs, resNum]);
    }
  }
}

/** Colour spaces of the public samples: every colour space object, each probed at some colours. */
async function sampleSpaceCases(bytes: Uint8Array, rd: Reader, nums: number[], tag: string): Promise<void> {
  const r = rng(nums.length * 31 + bytes.length);
  const cs = colours(r, 4);
  for (const n of nums) {
    await check(`${tag} colour space ${n}`, async () => {
      const sp = await colorSpaceOf(rd, new Ref(n, 0), null);
      return { n: sp.n, initial: [...sp.initial], range: sp.range ?? null, rgb: cs.map((c) => { const x = sp.rgb(c); return x ? [x.r, x.g, x.b] : null; }) };
    }, 71, [bytes, n, cs, null]);
  }
}

// ---- pictures: image spaces, inline pictures, PNG and JPEG -------------------------------------------

/** An image's colour space: its object is an ICC profile, a palette, a name or an array; probed through imageSpace. */
async function imageSpaceCases(seed: number, n: number): Promise<void> {
  const r = rng(seed);
  for (let i = 0; i < n; i++) {
    const { defs } = madeUpSpace(r);
    const bytes = pdfFile(defs);
    const cs = colours(r, 4).map((c) => [c[0] ?? 0, c[1] ?? 0, c[2] ?? 0, c[3] ?? 0]);
    await check(`image space ${i}`, async () => {
      const rd = new Reader(bytes);
      await rd.open();
      const sp = await imageSpace(rd, new Ref(1, 0), null);
      return imageSpaceValue(sp, cs);
    }, 72, [bytes, 1, null, cs]);
  }
}

/** imageSpace's result in the probe's form: the channels, the palette's bytes, the ICC's colours, the space's colours. */
function imageSpaceValue(sp: Awaited<ReturnType<typeof imageSpace>>, cs: number[][]): unknown {
  if (sp === null) return null;
  const colour = sp.colour;
  return {
    channels: sp.channels,
    lookup: sp.lookup ? { hival: sp.lookup.hival, table: sp.lookup.table } : null,
    icc: sp.icc ? cs.map((c) => sp.icc!.rgb(c[0], c[1], c[2])) : null,
    colour: colour ? { n: colour.n, initial: [...colour.initial], range: colour.range ?? null, rgb: cs.map((c) => { const x = colour.rgb(c); return x ? [x.r, x.g, x.b] : null; }) } : null,
  };
}

/** Inline pictures: BI, the dictionary with abbreviations, ID, the data, EI, then content text; made up and cut. */
async function inlineCases(seed: number, n: number): Promise<void> {
  const r = rng(seed);
  const specs = ["/W 4 /H 3 /BPC 8 /CS /RGB", "/W 3 /H 2 /BPC 1 /CS /G", "/W 5 /H 2 /BPC 4 /CS /I /DP << /K -1 >>", "/W 2 /H 2 /IM true", "/W 4 /H 4 /BPC 8 /CS /CMYK /F /AHx", "/W 3 /H 3 /BPC 8 /F [/A85 /Fl]", "/W 2 /H 2 /F /DCT /CS /RGB", "/W 3 /H 1 /CS [/Indexed /RGB 1 <00ff00ff0000>]", "/constructor /toString /W 1 /H 1 /CS /toString /F /constructor", "/W 6 /H 2 /BPC 16 /CS /RGB /F /LZW", "/W 4 /H 4 /F /Fl /CS /G /DP << /Predictor 12 /Columns 4 >>"];
  for (let i = 0; i < n; i++) {
    const spec = pick(r, specs);
    const len = 1 + Math.floor(r() * 80);
    const data = bytesOf(r, len);
    const eiPlace = r();
    let body: number[];
    if (eiPlace < 0.7) body = [...data, 32, 69, 73, 10];
    else if (eiPlace < 0.85) body = [...data, 69, 73, 32, 65, 66];
    else body = [...data.slice(0, Math.floor(len / 2)), 10, 69, 73, 13, 10, 81, 32, 81];
    const pad = r() < 0.4 ? [13, 10] : r() < 0.5 ? [10] : [];
    const content = Uint8Array.from([...text(`q BI ${spec} ID`), ...pad, ...body, ...text(" Q\nBT /F1 12 Tf ET\n")]);
    const from = Math.floor(r() * 2);
    await check(`inline picture ${i} (${spec})`, async () => {
      const found = inlineImage(content, from + 1);
      return found === null ? null : { dict: wire(found.dict), data: found.data, end: found.end };
    }, 73, [content, from + 1]);
  }
}

/** A PNG file: its chunks and pixel data (sometimes short, sometimes with a bad filter), made up. */
function madeUpPng(r: () => number): Uint8Array {
  const w = 1 + Math.floor(r() * 12);
  const h = 1 + Math.floor(r() * 9);
  const depth = pick(r, [1, 2, 4, 8, 8, 8, 16]);
  const colour = pick(r, [0, 2, 3, 4, 6, 0, 2]);
  const channels = [1, 0, 3, 1, 2, 0, 4][colour];
  const interlace = r() < 0.2 ? 1 : 0;
  const stride = Math.ceil((w * channels * depth) / 8);
  const rawLen = interlace ? Math.ceil(stride * h * 1.6) + 64 : (stride + 1) * h;
  const raw = Uint8Array.from({ length: rawLen }, (_, k) => {
    if (!interlace && k % (stride + 1) === 0 && r() < 0.8) return Math.floor(r() * 5);
    return Math.floor(r() * 256);
  });
  const chunks: Uint8Array[] = [];
  const u32 = (v: number): Uint8Array => Uint8Array.of((v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255);
  const chunk = (type: string, body: Uint8Array): Uint8Array => Uint8Array.from([...u32(body.length), ...text(type), ...body, 0, 0, 0, 0]);
  const ihdr = Uint8Array.from([...u32(w), ...u32(h), depth, colour, 0, 0, interlace]);
  chunks.push(chunk("IHDR", ihdr));
  if (colour === 3 || r() < 0.2) {
    const n = 1 + Math.floor(r() * 256);
    chunks.push(chunk("PLTE", Uint8Array.from(bytesOf(r, 3 * (r() < 0.9 ? Math.min(n, 256) : 2)))));
  }
  if (r() < 0.5) chunks.push(chunk("tRNS", Uint8Array.from(bytesOf(r, colour === 3 ? 1 + Math.floor(r() * 8) : pick(r, [2, 6, 1])))));
  const z = Uint8Array.from(zlibOf(raw));
  const cut = r() < 0.1 ? Math.floor(z.length * r()) : z.length;
  chunks.push(chunk("IDAT", z.subarray(0, cut)));
  chunks.push(chunk("IEND", new Uint8Array(0)));
  const sig = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10);
  const parts = [sig, ...chunks];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

import { deflateSync } from "node:zlib";
const zlibOf = (raw: Uint8Array): Uint8Array => deflateSync(raw);

async function pictureCases(seed: number, n: number): Promise<void> {
  const r = rng(seed);
  for (let i = 0; i < n; i++) {
    const png = madeUpPng(r);
    const variants = [png, png.subarray(0, Math.floor(png.length * (0.5 + r() * 0.5)))];
    for (const b of variants) {
      await check(`picture ${i}`, async () => pictureOrNull(pdfImage(b)), 74, [b]);
    }
    const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, ...text("JFIF\0"), 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xee, 0, 14, ...text("Adobe"), 0, 100, 0, 0, 0, 0, 0xff, 0xc0, 0, 17, 8, 0, 3, 0, 2, 3, 1, 0x22, 0, 2, 0, 3, 0, 4, 0, 0xff, 0xd9]);
    await check(`jpeg picture ${i}`, async () => pictureOrNull(pdfImage(jpeg)), 74, [jpeg]);
  }
}

function pictureOrNull(x: ReturnType<typeof pdfImage>): unknown {
  return x ? pictureValue(x) : null;
}

function pictureValue(x: NonNullable<ReturnType<typeof pdfImage>>): unknown {
  return x.smask ? { width: x.width, height: x.height, dict: x.dict, data: x.data, smask: { dict: x.smask.dict, data: x.smask.data } } : { width: x.width, height: x.height, dict: x.dict, data: x.data };
}

async function pngOfCases(seed: number, n: number): Promise<void> {
  const r = rng(seed);
  for (let i = 0; i < n; i++) {
    const w = Math.floor(r() * 9);
    const h = Math.floor(r() * 7);
    const alpha = r() < 0.5;
    const px = Uint8Array.from(bytesOf(r, w * h * 4));
    await check(`pngOf ${i}`, () => pngOf(px, w, h, alpha), 75, [px, w, h, alpha], pngChunks);
  }
  for (let i = 0; i < n; i++) {
    const w = 1 + Math.floor(r() * 20);
    const h = 1 + Math.floor(r() * 20);
    const bits = Uint8Array.from(bytesOf(r, Math.ceil(w / 8) * h + (r() < 0.2 ? -3 : 0)).map((x) => (r() < 0.5 ? x : 0)));
    const bit = r() < 0.5 ? 0 : 1;
    await check(`stencil ${i}`, async () => stencilPaint(bits, w, h, bit), 76, [bits, w, h, bit]);
  }
}

// ---- public samples -------------------------------------------------------------------------------------

const SAMPLES = join(homedir(), "Desktop", "openvwx-scratch", "version-samples", "pdf");
const STRIDE = Number(process.env.PDF_SAMPLE_STRIDE ?? 10);

function samplePaths(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) samplePaths(p, out);
    else if (/\.pdf$/i.test(name)) out.push(p);
  }
  return out;
}

/** The colour space objects of a file, and the colour space each image names (a reference), by the TypeScript. */
async function sampleFile(path: string): Promise<{ bytes: Uint8Array; spaces: number[]; images: { num: number; cs: number }[]; jpegs: number[] }> {
  const bytes = new Uint8Array(readFileSync(path));
  const rd = new Reader(bytes);
  try {
    await rd.open();
  } catch {
    return { bytes, spaces: [], images: [], jpegs: [] };
  }
  const spaces: number[] = [];
  const images: { num: number; cs: number }[] = [];
  const jpegs: number[] = [];
  for (const n of rd.numbers()) {
    const o = rd.get(new Ref(n, 0));
    if (Array.isArray(o) && o.length > 0 && o[0] instanceof Name && ["ICCBased", "Indexed", "I", "Separation", "DeviceN", "Lab", "CalRGB", "CalGray"].includes(o[0].v)) spaces.push(n);
    const dict = o instanceof Stream ? o.dict : o instanceof Map ? o : null;
    if (dict && dict.get("Subtype") instanceof Name && (dict.get("Subtype") as Name).v === "Image") {
      const cs = dict.get("ColorSpace");
      if (cs instanceof Ref) images.push({ num: n, cs: cs.num });
      const f = dict.get("Filter");
      if (o instanceof Stream && f instanceof Name && (f.v === "DCTDecode" || f.v === "DCT")) jpegs.push(n);
    }
  }
  return { bytes, spaces, images, jpegs };
}

async function sampleCases(): Promise<{ bytes: Uint8Array; spaces: number[]; images: { num: number; cs: number }[] } | null> {
  let paths: string[];
  try {
    paths = samplePaths(SAMPLES).filter((_, i) => i % STRIDE === 0);
  } catch {
    console.log(`no samples at ${SAMPLES}`);
    return null;
  }
  let largest: { bytes: Uint8Array; spaces: number[]; images: { num: number; cs: number }[] } | null = null;
  let files = 0;
  for (const p of paths) {
    const f = await sampleFile(p);
    if (f.spaces.length === 0 && f.images.length === 0 && f.jpegs.length === 0) continue;
    files++;
    const rd = new Reader(f.bytes);
    await rd.open();
    await sampleSpaceCases(f.bytes, rd, f.spaces, `sample ${p}`);
    for (const im of f.images) {
      const cs = im.cs;
      const pts = [[0.1, 0.2, 0.3, 0.4], [1, 0, 0.5, 0.25], [0, 0, 0, 0]];
      await check(`sample ${p} image space ${im.num}`, async () => imageSpaceValue(await imageSpace(rd, new Ref(cs, 0), null), pts), 72, [f.bytes, cs, null, pts]);
    }
    for (const jn of f.jpegs) {
      const s = rd.get(new Ref(jn, 0));
      if (s instanceof Stream) {
        const data = await rd.decode(s).catch(() => null);
        if (data) await check(`sample ${p} picture ${jn}`, async () => pictureOrNull(pdfImage(data)), 74, [data]);
      }
    }
    const usable = f.spaces.length + f.images.length > 0;
    if (usable && (!largest || f.bytes.length > largest.bytes.length)) largest = { bytes: f.bytes, spaces: f.spaces, images: f.images };
  }
  console.log(`${paths.length} sample files (every ${STRIDE}th), ${files} with colour spaces or pictures`);
  return largest;
}

/** Timed: imageSpace with the picture decoding of the largest sample's JPEG pictures and Indexed images, module against TypeScript. */
type SampleFile = { bytes: Uint8Array; spaces: number[]; images: { num: number; cs: number }[] };

/**
 * Timed, the same work on both sides: pdfImage of a 900 by 700 RGBA picture with alpha (the PNG made by pngOf, so both
 * decode the same bytes), and imageSpace of the largest sample's colour spaces, 20 passes, each pass opening the file.
 */
async function timing(largest: SampleFile | null): Promise<void> {
  const r = rng(7);
  const w = 900;
  const h = 700;
  const px = Uint8Array.from({ length: w * h * 4 }, (_, k) => (k % 4 === 3 ? (r() < 0.3 ? 0 : 255) : Math.floor(r() * 256)));
  const png = await pngOf(px, w, h, true);
  const t0 = performance.now();
  const ts = pdfImage(png);
  const tsMs = performance.now() - t0;
  const t1 = performance.now();
  const rs = await rustOutcome(74, [png]);
  const rsMs = performance.now() - t1;
  console.log(`pdfImage of a 900 by 700 PNG with alpha: TypeScript ${tsMs.toFixed(1)} ms, module ${rsMs.toFixed(1)} ms`);
  compare("timed picture", { ok: true, value: pictureOrNull(ts) }, rs && rs.ok ? { ok: true, value: rs.value } : rs);
  if (!largest) return;
  const cs = [...largest.images.map((x) => x.cs), ...largest.spaces];
  const pts = [[0.1, 0.2, 0.3, 0.4], [0.5, 0.5, 0.5, 0.5], [1, 0, 0.25, 0.75]];
  let tsLast: unknown = null;
  const t2 = performance.now();
  for (let k = 0; k < 20; k++) {
    const rd = new Reader(largest.bytes);
    await rd.open();
    const vals: unknown[] = [];
    for (const n of cs) vals.push(imageSpaceValue(await imageSpace(rd, new Ref(n, 0), null), pts));
    tsLast = vals;
  }
  const tsSpaceMs = performance.now() - t2;
  let rsLast: Outcome | null = null;
  const t3 = performance.now();
  for (let k = 0; k < 20; k++) rsLast = await rustOutcome(72, [largest.bytes, cs, null, pts]);
  const rsSpaceMs = performance.now() - t3;
  console.log(`imageSpace of ${cs.length} colour spaces of the largest sample, 20 passes (each opens the file): TypeScript ${tsSpaceMs.toFixed(0)} ms, module ${rsSpaceMs.toFixed(0)} ms`);
  compare("timed colour spaces", { ok: true, value: tsLast }, rsLast);
}

// ---- run ------------------------------------------------------------------------------------------------------

await colourSpaceCases(1, 600);
await imageSpaceCases(2, 300);
await inlineCases(3, 1200);
await pictureCases(4, 150);
await pngOfCases(5, 300);
// ---- shadings and meshes (ops 77 to 82) -------------------------------------------------------------

import type { Pt } from "@rodeo.build/vwx/types";
import { meshPatches, meshTriangles, readMeshPatches, readMeshTriangles, type MeshPiece } from "./pdfMesh.ts";
import { axialStrip, bandCount, boxesMeet, boxOfPoints, clipToConvex, discPolygon, fitStops, totalVariation } from "./pdfShading.ts";
import { meshAverage } from "./read.ts";

/** The mesh colour both sides use (the probes' test_rgb): null for none, else the first three components clamped to 0 to 1. */
const testRgb = (c: readonly number[]): [number, number, number] | null => {
  if (c.length === 0 || c[0] > 0.97) return null;
  const clamp = (x: number): number => Math.min(1, Math.max(0, x));
  return [clamp(c[0]), clamp(c[1] ?? c[0]), clamp(c[2] ?? c[0])];
};

const pieceWire = (p: MeshPiece): unknown => ({ pts: p.pts.flatMap((q) => [q.x, q.y]), rgb: [...p.rgb] });
const flatOf = (pts: readonly Pt[]): number[] => pts.flatMap((q) => [q.x, q.y]);
const ptsOf = (flat: readonly number[]): Pt[] => Array.from({ length: flat.length / 2 }, (_, i) => ({ x: flat[2 * i], y: flat[2 * i + 1] }));

/** A mesh layout as the probes take it: [bpcoord, bpcomp, bpflag, decode, comps, verticesPerRow]. */
type LayoutCase = [number, number, number, number[], number, number];

function layoutCase(r: () => number, comps: number): LayoutCase {
  const decode = [0, 1, 0, 1, ...Array.from({ length: 2 * comps }, (_, k) => (k % 2 ? 1 : 0))];
  if (r() < 0.2) decode[0] = pick(r, EDGE);
  return [pick(r, [1, 2, 4, 8, 12, 16, 24, 32]), pick(r, [1, 2, 4, 8, 12, 16]), pick(r, [2, 4, 8]), decode, comps, pick(r, [2, 3, 4, 5, 2, 3, 0, 1, NaN, 2.5])];
}

/** The TypeScript's triangles or patches as the probes give them (null where the reader gives up). */
function trianglesTs(data: Uint8Array, typ: 4 | 5, lay: LayoutCase): unknown {
  const layout = layoutOf(lay);
  const tris = readMeshTriangles(data, typ, layout);
  return tris ? meshTriangles(tris, testRgb).map(pieceWire) : null;
}

function patchesTs(data: Uint8Array, typ: 6 | 7, lay: LayoutCase): unknown {
  const layout = layoutOf(lay);
  const patches = readMeshPatches(data, typ, layout);
  return patches ? meshPatches(patches, testRgb).map(pieceWire) : null;
}

function layoutOf(lay: LayoutCase): Parameters<typeof readMeshTriangles>[2] {
  const [bpcoord, bpcomp, bpflag, decode, comps, verticesPerRow] = lay;
  return { bpcoord, bpcomp, bpflag, decode, comps, verticesPerRow };
}

async function meshCases(seed: number, n: number): Promise<void> {
  const r = rng(seed);
  for (let k = 0; k < n; k++) {
    const comps = pick(r, [1, 3, 4]);
    const lay = layoutCase(r, comps);
    const data = Uint8Array.from(bytesOf(r, Math.floor(r() * 400)));
    const tri = pick(r, [4, 5] as const);
    await check(`mesh triangles ${k}`, async () => trianglesTs(data, tri, lay), 77, [data, tri, lay]);
    const pat = pick(r, [6, 7] as const);
    await check(`mesh patches ${k}`, async () => patchesTs(data, pat, lay), 78, [data, pat, lay]);
  }
}

async function shadingCases(seed: number, n: number): Promise<void> {
  const r = rng(seed);
  const cloud = (count: number): number[] => Array.from({ length: 2 * count }, () => (r() < 0.1 ? pick(r, EDGE) : r() * 4 - 2));
  for (let k = 0; k < n; k++) {
    const subject = cloud(3 + Math.floor(r() * 6));
    const convex = cloud(3 + Math.floor(r() * 4));
    await check(`clipToConvex ${k}`, async () => flatOf(clipToConvex(ptsOf(subject), ptsOf(convex))), 79, [subject, convex]);
    // fitted stops, total variation and the band count of a colour run
    const channels = pick(r, [1, 3]);
    const count = Math.floor(r() * 40);
    const samples: number[][] = [];
    let walk = Array.from({ length: channels }, () => r());
    for (let i = 0; i < count; i++) {
      walk = walk.map((v) => v + (r() - 0.5) * 0.3);
      samples.push(walk.map((v) => (r() < 0.02 ? pick(r, EDGE) : v)));
    }
    await check(`fitStops ${k}`, async () => {
      const tv = totalVariation(samples);
      const stops = fitStops(samples);
      return { stops: stops ? stops.map((s) => ({ at: s.at, rgb: [...s.rgb] })) : null, tv, bands: bandCount(tv) };
    }, 80, [samples]);
    // axial strips, discs, boxes and box meetings
    const kind = k % 4;
    const nums = Array.from({ length: 8 }, () => (r() < 0.1 ? pick(r, EDGE) : r() * 4 - 2));
    if (kind === 0) await check(`axialStrip ${k}`, async () => flatOf(axialStrip(nums[0], nums[1], nums[2], nums[3], nums[4], nums[5])), 81, [0, nums.slice(0, 6)]);
    if (kind === 1) await check(`discPolygon ${k}`, async () => flatOf(discPolygon(nums[0], nums[1], nums[2])), 81, [1, nums.slice(0, 3)]);
    if (kind === 2) {
      const pts = cloud(Math.floor(r() * 6));
      await check(`boxOfPoints ${k}`, async () => {
        const b = boxOfPoints(ptsOf(pts));
        return b ? [b.x0, b.y0, b.x1, b.y1] : null;
      }, 81, [2, pts]);
    }
    if (kind === 3) {
      await check(`boxesMeet ${k}`, async () => {
        const a = { x0: nums[0], y0: nums[1], x1: nums[2], y1: nums[3] };
        const b = { x0: nums[4], y0: nums[5], x1: nums[6], y1: nums[7] };
        return boxesMeet(a, b);
      }, 81, [3, nums]);
    }
  }
}

/** A mesh shading's average colour: a stream of random bytes in a PDF, with a colour space and (sometimes) a function. */
async function meanCases(seed: number, n: number): Promise<void> {
  const r = rng(seed);
  for (let k = 0; k < n; k++) {
    const typ = pick(r, [4, 5, 6, 7]);
    const space = pick(r, ["DeviceRGB", "DeviceGray", "DeviceCMYK"]);
    const withFn = r() < 0.5;
    const bpc = pick(r, [1, 2, 4, 8, 12, 16]);
    const dict = `/ShadingType ${typ} /BitsPerCoordinate ${pick(r, [8, 16, 32])} /BitsPerComponent ${bpc} /BitsPerFlag ${pick(r, [2, 4, 8])} /Decode [0 1 0 1 0 1 0 1 0 1 0 1]${withFn ? " /Function 3 0 R" : ""}`;
    const stream = Uint8Array.from(bytesOf(r, Math.floor(r() * 300)));
    const bytes = pdfFile([
      { num: 1, dict, stream },
      { num: 2, dict: "", raw: `/${space}` },
      { num: 3, dict: "", raw: "<< /FunctionType 2 /Domain [0 1] /C0 [0 0 0] /C1 [1 1 1] /N 1 >>" },
    ]);
    const fnNum = withFn ? 3 : null;
    await check(`meshAverage ${k}`, async () => {
      const rd = new Reader(bytes);
      await rd.open();
      const sh = rd.get(new Ref(1, 0)) as Stream;
      const cs = await colorSpaceOf(rd, new Ref(2, 0), null);
      const fn = fnNum === null ? null : rd.get(new Ref(fnNum, 0));
      return meshAverage(rd, sh, typ, cs, fn as Parameters<typeof meshAverage>[4]);
    }, 82, [bytes, 1, typ, 2, fnNum]);
  }
}

/** Timed: meshTriangles of 8,000 triangles (a type 4 stream of 192 KB), 5 passes, each side reading the same bytes. */
async function meshTiming(): Promise<void> {
  const r = rng(9);
  const tris = 8000;
  const out: number[] = [];
  for (let t = 0; t < tris * 3; t++) {
    const x = Math.floor(r() * 65536);
    const y = Math.floor(r() * 65536);
    out.push(0, x >> 8, x & 255, y >> 8, y & 255, Math.floor(r() * 256), Math.floor(r() * 256), Math.floor(r() * 256));
  }
  const data = Uint8Array.from(out);
  const lay: LayoutCase = [16, 8, 8, [0, 1000, 0, 1000, 0, 1, 0, 1, 0, 1], 3, 0];
  const t0 = performance.now();
  let ts: unknown = null;
  for (let k = 0; k < 5; k++) ts = trianglesTs(data, 4, lay);
  const tsMs = performance.now() - t0;
  const t1 = performance.now();
  let rs: Outcome | null = null;
  for (let k = 0; k < 5; k++) rs = await rustOutcome(77, [data, 4, lay]);
  const rsMs = performance.now() - t1;
  console.log(`meshTriangles of ${tris} triangles, 5 passes: TypeScript ${tsMs.toFixed(0)} ms, module ${rsMs.toFixed(0)} ms`);
  compare("timed mesh", { ok: true, value: ts }, rs);
}

await meshCases(6, 400);
await shadingCases(7, 400);
await meanCases(8, 200);
await meshTiming();

// ---- page operators and the page clip (ops 83 to 90) -------------------------------------------------

import type { NewShape } from "@rodeo.build/vwx/types";
import { arrayNumbers, onWhite, stateAlpha, stringText, tokens, type Token } from "./pageOps.ts";
import { clipShapeTs as clipShape, isConvexRingTs as isConvexRing, ringContainsTs as ringContains } from "./pageClip.ts";

const tokenWire = (t: Token): unknown => {
  if (t.kind === "num") return { kind: "num", v: t.v, raw: t.raw };
  if (t.kind === "name" || t.kind === "op") return { kind: t.kind, v: t.v };
  return { kind: t.kind, raw: t.raw };
};

/** A shape as the probes take it: ["line", ax, ay, bx, by], ["polygon", closed, flat], ["text", x, y], ["image", x0, y0, x1, y1], or [kind] for the rest. */
function shapeWire(s: NewShape): unknown {
  if (s.kind === "line") return ["line", s.a.x, s.a.y, s.b.x, s.b.y];
  if (s.kind === "polygon") return ["polygon", s.closed, flatOf(s.points)];
  if (s.kind === "text") return ["text", s.at.x, s.at.y];
  if (s.kind === "image") return ["image", s.x0, s.y0, s.x1, s.y1];
  return [s.kind];
}

const FRAGMENTS = ["1", "-2.5", ".5", "1e3", "0x1F", "+3", "abc", "3.1.4", "/Foo", "/A#B", "/", "(hi)", "(a\\)b(c\\101\\n)", "(", ")", "[1 2 3]", "[1 2", "<< /A 1 >>", "<<", ">>", "re", "q", "Tf", "% note\n", "%", "<", ">", "]", " ", " ", "BT", "0b11", "Infinity", "-", "."];
const SEPARATORS = [" ", "\n", "", "\t"];

function contentText(r: () => number): string {
  const n = Math.floor(r() * 20);
  let s = "";
  for (let i = 0; i < n; i++) s += pick(r, FRAGMENTS) + pick(r, SEPARATORS);
  return s;
}

async function pageOpsCases(seed: number, n: number): Promise<void> {
  const r = rng(seed);
  for (let k = 0; k < n; k++) {
    const content = contentText(r);
    await check(`tokens ${k}`, async () => tokens(content).map(tokenWire), 83, [content]);
    const raw = pick(r, ["[1 2 3]", "[ .5 -2 0x10 abc 1e2 ]", "[]", "[1 2", "[", "[ 1  2]"]) + (r() < 0.2 ? contentText(r) : "");
    await check(`arrayNumbers ${k}`, async () => arrayNumbers(raw), 84, [raw]);
    const str = `(${contentText(r)})`;
    await check(`stringText ${k}`, async () => stringText(str), 85, [str]);
    const dict = pick(r, ["/ca 0.5", "/CA  1.5 /ca .", "/ca 1.2.3", "/ca\n0.25", "/cab 0.3", "/CA 0.4 /ca 0.9", "", "/ca", "/ca 1e2", "<< /ca -2 >>"]);
    await check(`stateAlpha ${k}`, async () => stateAlpha(dict), 86, [dict]);
    const rgb = Array.from({ length: Math.floor(r() * 5) }, () => (r() < 0.1 ? pick(r, EDGE) : r()));
    const alpha = r() < 0.1 ? pick(r, EDGE) : r();
    await check(`onWhite ${k}`, async () => onWhite(rgb, alpha), 87, [rgb, alpha]);
  }
}

/** A ring of 3 to 7 corners, sometimes regular, sometimes random, and the test shapes that cross it. */
async function clipCases(seed: number, n: number): Promise<void> {
  const r = rng(seed);
  const rand = (): number => (r() < 0.05 ? pick(r, EDGE) : r() * 4 - 2);
  const cloud = (count: number): number[] => Array.from({ length: 2 * count }, rand);
  for (let k = 0; k < n; k++) {
    const corners = 3 + Math.floor(r() * 5);
    const ring = r() < 0.4
      ? Array.from({ length: corners }, (_, i) => [Math.cos((2 * Math.PI * i) / corners) * 1.5, Math.sin((2 * Math.PI * i) / corners) * 1.5]).flat()
      : cloud(corners);
    const convex = isConvexRing(ptsOf(ring));
    const flagged = r() < 0.2 ? !convex : convex;
    const shapes: NewShape[] = [
      { kind: "line", a: { x: rand(), y: rand() }, b: { x: rand(), y: rand() } },
      { kind: "polygon", points: ptsOf(cloud(2 + Math.floor(r() * 4))), closed: r() < 0.5 },
      { kind: "polygon", points: ptsOf(cloud(3 + Math.floor(r() * 4))), closed: true },
      { kind: "text", at: { x: rand(), y: rand() }, text: "t", height: 1 },
      { kind: "image", x0: -1, y0: -1, x1: rand(), y1: rand(), bytes: new Uint8Array(0), mime: "image/png", width: 1, height: 1 },
      { kind: "rect", x0: 0, y0: 0, x1: 1, y1: 1 },
    ];
    const shape = shapes[k % shapes.length];
    await check(`clipShape ${k}`, async () => {
      const res = clipShape(shape, ptsOf(ring), flagged);
      return { parts: res.parts.map(shapeWire), outcome: res.outcome };
    }, 88, [shapeWire(shape), ring, flagged]);
    const point = [rand(), rand()];
    await check(`ringContains ${k}`, async () => ringContains(ptsOf(ring), { x: point[0], y: point[1] }), 89, [ring, point]);
    await check(`isConvexRing ${k}`, async () => isConvexRing(ptsOf(ring)), 90, [ring]);
  }
}

await pageOpsCases(10, 600);
await clipCases(11, 400);

// ---- page-level readers (ops 91 to 96) -----------------------------------------------------------------

import { formResources, formText, optionalContent, refsIn, textOf, textString } from "./read.ts";

/** A text string object, raw: hex of random bytes, sometimes behind a UTF-16 or UTF-8 byte order mark. */
function textObject(r: () => number): string {
  const kind = pick(r, ["utf16", "utf8", "latin", "empty"]);
  const body = bytesOf(r, Math.floor(r() * 10));
  const bytes = kind === "utf16" ? [0xfe, 0xff, ...body] : kind === "utf8" ? [0xef, 0xbb, 0xbf, ...body] : kind === "empty" ? [] : body;
  return `<${hex(bytes)}>`;
}

async function openReader(bytes: Uint8Array): Promise<Reader> {
  const rd = new Reader(bytes);
  await rd.open();
  return rd;
}

async function pageCases(seed: number, n: number): Promise<void> {
  const r = rng(seed);
  const objs = [1, 2, 3, 11, 12, 13, 20, 21, 22, 23, 30, 31, 40, 41, 42, 50, 51, 52, 99];
  for (let k = 0; k < n; k++) {
    const ocs = pick(r, ["[11 0 R 12 0 R 13 0 R]", "[11 0 R 12 0 R]", "[]", "[11 0 R 12 0 R 13 0 R 99 0 R]"]);
    const base = pick(r, ["/OFF", "/ON", ""]);
    const dOn = pick(r, ["[11 0 R]", "[13 0 R]", "", "13 0 R"]);
    const dOff = pick(r, ["[12 0 R 99 0 R]", "12 0 R", ""]);
    const defs: Def[] = [
      { num: 1, dict: "", raw: `<< /OCProperties 2 0 R ${pick(r, ["", "/Other 5 0 R"])} >>` },
      { num: 2, dict: "", raw: `<< /OCGs ${ocs} /D 3 0 R >>` },
      { num: 3, dict: "", raw: `<< /ON ${dOn} /OFF ${dOff} ${base ? `/BaseState ${base}` : ""} >>` },
      { num: 11, dict: "", raw: `<< /Name ${textObject(r)} >>` },
      { num: 12, dict: "", raw: `<< /Name ${textObject(r)} >>` },
      { num: 13, dict: "", raw: r() < 0.7 ? `<< /Name ${textObject(r)} >>` : "<< >>" },
      { num: 20, dict: "", raw: `<< ${pick(r, ["/FT /Tx", "/FT /Btn", ""])} /T (outer) /DA (/Helv 0 Tf) ${pick(r, ["", "/V (root value)"])} >>` },
      { num: 21, dict: "", raw: `<< /Parent 20 0 R ${pick(r, ["", `/T ${textObject(r)}`])} ${pick(r, ["", "/FT /Tx", `/V ${textObject(r)}`])} >>` },
      { num: 22, dict: "", raw: `<< /Parent 21 0 R ${pick(r, ["", `/T ${textObject(r)}`])} ${pick(r, ["", `/DA ${textObject(r)}`])} >>` },
      { num: 23, dict: "", raw: `<< /FT /Tx /T ${textObject(r)} >>` },
      { num: 30, dict: "", raw: `<< ${pick(r, ["/Font 31 0 R", "/Font << /F1 32 0 R >>", ""])} >>` },
      { num: 31, dict: "", raw: "<< /F1 32 0 R /Helv 33 0 R >>" },
      { num: 32, dict: "", raw: "<< /Type /Font >>" },
      { num: 33, dict: "", raw: "<< /Type /Font /Subtype /Type1 >>" },
      { num: 40, dict: "", raw: "[41 0 R 5 0 R 42 0 R]" },
      { num: 41, dict: "", raw: "<< >>" },
      { num: 42, dict: "", raw: "<< /X 1 >>" },
      { num: 50, dict: "", raw: textObject(r) },
      { num: 51, dict: "", raw: textObject(r) },
      { num: 52, dict: "", raw: textObject(r) },
    ];
    const bytes = pdfFile(defs);
    const objNum = pick(r, objs);
    const refNum = r() < 0.1 ? null : objNum;
    await check(`refsIn ${k}`, async () => {
      const rd = await openReader(bytes);
      return refsIn(rd, refNum === null ? undefined : new Ref(refNum, 0));
    }, 91, [bytes, refNum]);
    await check(`textOf ${k}`, async () => {
      const rd = await openReader(bytes);
      return textOf(rd.get(new Ref(objNum, 0))) ?? null;
    }, 92, [bytes, objNum]);
    await check(`optionalContent ${k}`, async () => {
      const rd = await openReader(bytes);
      const oc = optionalContent(rd, rd.get(new Ref(1, 0)) as Dict);
      return { names: [...oc.names].map(([num, s]) => [num, s]), off: [...oc.off] };
    }, 93, [bytes, 1]);
    await check(`formText ${k}`, async () => {
      const rd = await openReader(bytes);
      const a = rd.get(new Ref(objNum, 0));
      if (!(a instanceof Map)) return "not a dictionary";
      return formText(rd, a as Dict);
    }, 94, [bytes, objNum]);
    const drNum = pick(r, [30, null] as const);
    const font = pick(r, ["F1", "Helv", "Missing"]);
    await check(`formResources ${k}`, async () => {
      const rd = await openReader(bytes);
      const dr = drNum === null ? null : (rd.get(new Ref(drNum, 0)) as Dict);
      return wire(formResources(rd, dr, font));
    }, 95, [bytes, drNum, font]);
    await check(`textString ${k}`, async () => {
      const rd = await openReader(bytes);
      return textString(rd.get(new Ref(objNum, 0))) ?? null;
    }, 96, [bytes, objNum]);
  }
}

await pageCases(12, 300);

const largest = await sampleCases();
await timing(largest);
for (const [why, count] of [...handedWhy].sort((a, b) => b[1] - a[1])) console.log(`  handed (${count}): ${why}`);
console.log(`${answered} compared outcomes gave a value, of ${compared} compared`);
console.log(`${cases} cases (${compared} compared), ${handed} handed to the TypeScript, ${traps} traps, ${failures} failures`);
if (failures > 0) process.exit(1);
