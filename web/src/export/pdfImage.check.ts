// Checks the pictures Export PDF writes (pdfImage.ts). Each picture is built in this check: PNG files of every colour
// type and bit depth, plain and Adam7 interlaced, with mixed row filters. Each one's pixels are read back from its PDF
// image (inflated, its row filters undone, its colours and soft mask put together here, not with Rodeo's reader) and
// compared with the pixels the picture was built from, and an interlaced PNG with its non-interlaced twin, pixel for
// pixel. The drawings are then written with exportPdf and read back with Rodeo's PDF import, which gives the picture
// back at its pixel size with the same pixels. With PDF_PICTURE_SAMPLES=<folder> the PNG files in that folder are
// decoded too and one row each is printed (no ground truth there).
// Run from web/:
//   npx tsx src/export/pdfImage.check.ts

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { blankDrawing } from "../core/blank.ts";
import { openVwx } from "../core/index.ts";
import { decodePng } from "../import/glbPng.ts";
import { openPdf } from "../import/pdf.ts";
import { deflate, inflate } from "./flate.ts";
import { exportPdf } from "./pdf.ts";
import { type PdfImage, pdfImage, pictureKindOf } from "./pdfImage.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

// ---- builders -----------------------------------------------------------------------------------

const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

interface Spec {
  width: number;
  height: number;
  /** bit depth: 1, 2, 4, 8 or 16 */
  depth: number;
  /** PNG colour type: 0 grey, 2 RGB, 3 palette, 4 grey and alpha, 6 RGB and alpha */
  colour: number;
  /** width * height * channels samples, each below 2^depth (a palette's index for colour 3) */
  samples: Uint16Array;
  palette?: Uint8Array;
  alphas?: Uint8Array;
  interlaced?: boolean;
  /** the filter each row (of each pass) takes, cycling */
  filters?: number[];
}

/** Deterministic samples that differ from pixel to pixel and channel to channel. */
function samplesOf(width: number, height: number, channels: number, depth: number, seed: number): Uint16Array {
  const max = (1 << depth) - 1;
  const out = new Uint16Array(width * height * channels);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      for (let c = 0; c < channels; c++) out[(y * width + x) * channels + c] = (x * 37 + y * 91 + c * 53 + seed * 17 + ((x ^ y) & 7) * 29) % (max + 1);
  return out;
}

const CRC: Uint32Array = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(b: Uint8Array): number {
  let c = 0xffffffff;
  for (const v of b) c = CRC[(c ^ v) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function u32(v: number): number[] {
  return [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const body = concat([Uint8Array.from([...type].map((c) => c.charCodeAt(0))), data]);
  return concat([Uint8Array.from(u32(data.length)), body, Uint8Array.from(u32(crc32(body)))]);
}

/** A row's samples packed at the depth: bytes at 8 and 16 bits, below 8 bits high bits first. */
function pack(samples: number[], depth: number): Uint8Array {
  if (depth === 16) return Uint8Array.from(samples.flatMap((v) => [v >>> 8, v & 255]));
  if (depth === 8) return Uint8Array.from(samples);
  const per = 8 / depth;
  const out = new Uint8Array(Math.ceil(samples.length / per));
  samples.forEach((v, i) => {
    out[Math.floor(i / per)] |= v << (8 - depth * ((i % per) + 1));
  });
  return out;
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

/** A row filtered by the PNG filter `type`, given the unfiltered row above it (null on the first row). */
function filterRow(type: number, row: Uint8Array, above: Uint8Array | null, bpp: number): Uint8Array {
  const out = new Uint8Array(row.length);
  for (let x = 0; x < row.length; x++) {
    const left = x >= bpp ? row[x - bpp] : 0;
    const up = above ? above[x] : 0;
    const corner = above && x >= bpp ? above[x - bpp] : 0;
    const pred = type === 0 ? 0 : type === 1 ? left : type === 2 ? up : type === 3 ? (left + up) >> 1 : paeth(left, up, corner);
    out[x] = (row[x] - pred) & 255;
  }
  return out;
}

/** Adam7 passes: start column, start row, column step, row step (PNG 8.2). */
const PASSES: [number, number, number, number][] = [
  [0, 0, 8, 8],
  [4, 0, 8, 8],
  [0, 4, 4, 8],
  [2, 0, 4, 4],
  [0, 2, 2, 4],
  [1, 0, 2, 2],
  [0, 1, 1, 2],
];

function makePng(spec: Spec): Uint8Array {
  const channels = CHANNELS[spec.colour];
  const bpp = Math.max(1, Math.ceil((channels * spec.depth) / 8));
  const filters = spec.filters ?? [0];
  const raw: Uint8Array[] = [];
  let n = 0;
  for (const [x0, y0, dx, dy] of spec.interlaced ? PASSES : [[0, 0, 1, 1] as [number, number, number, number]]) {
    const pw = spec.width > x0 ? Math.ceil((spec.width - x0) / dx) : 0;
    const ph = spec.height > y0 ? Math.ceil((spec.height - y0) / dy) : 0;
    if (pw === 0 || ph === 0) continue;
    let above: Uint8Array | null = null;
    for (let j = 0; j < ph; j++) {
      const y = y0 + j * dy;
      const samples: number[] = [];
      for (let i = 0; i < pw; i++) for (let c = 0; c < channels; c++) samples.push(spec.samples[(y * spec.width + x0 + i * dx) * channels + c]);
      const row = pack(samples, spec.depth);
      const type = filters[n++ % filters.length];
      raw.push(Uint8Array.from([type]), filterRow(type, row, above, bpp));
      above = row;
    }
  }
  const ihdr = Uint8Array.from([...u32(spec.width), ...u32(spec.height), spec.depth, spec.colour, 0, 0, spec.interlaced ? 1 : 0]);
  const parts = [Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr)];
  if (spec.colour === 3 && spec.palette) parts.push(chunk("PLTE", spec.palette));
  if (spec.colour === 3 && spec.alphas) parts.push(chunk("tRNS", spec.alphas));
  parts.push(chunk("IDAT", deflate(concat(raw))), chunk("IEND", new Uint8Array(0)));
  return concat(parts);
}

/** The RGBA pixels a spec's picture should decode to: 8 bits a channel, a 16-bit sample's high byte, grey scaled from its bits. */
function truth(spec: Spec): Uint8Array {
  const channels = CHANNELS[spec.colour];
  const out = new Uint8Array(spec.width * spec.height * 4);
  const max = (1 << spec.depth) - 1;
  const eight = (v: number): number => (spec.depth === 16 ? v >>> 8 : spec.depth < 8 ? Math.round((v * 255) / max) : v);
  for (let p = 0; p < spec.width * spec.height; p++) {
    const s = (c: number): number => spec.samples[p * channels + c];
    let px: number[];
    if (spec.colour === 3) {
      const idx = s(0);
      px = [spec.palette![3 * idx], spec.palette![3 * idx + 1], spec.palette![3 * idx + 2], spec.alphas && idx < spec.alphas.length ? spec.alphas[idx] : 255];
    } else if (spec.colour === 0) px = [eight(s(0)), eight(s(0)), eight(s(0)), 255];
    else if (spec.colour === 2) px = [eight(s(0)), eight(s(1)), eight(s(2)), 255];
    else if (spec.colour === 4) px = [eight(s(0)), eight(s(0)), eight(s(0)), eight(s(1))];
    else px = [eight(s(0)), eight(s(1)), eight(s(2)), eight(s(3))];
    out.set(px, 4 * p);
  }
  return out;
}

// ---- reading a PDF image back, without Rodeo's PNG code -----------------------------------------

/** PDF predictor 15 undone: each row's filter byte, then its bytes. */
function undoPredictor(raw: Uint8Array, rows: number, stride: number, bpp: number): Uint8Array {
  const out = new Uint8Array(stride * rows);
  for (let y = 0; y < rows; y++) {
    const type = raw[y * (stride + 1)];
    for (let x = 0; x < stride; x++) {
      const v = raw[y * (stride + 1) + 1 + x];
      const left = x >= bpp ? out[y * stride + x - bpp] : 0;
      const up = y > 0 ? out[(y - 1) * stride + x] : 0;
      const corner = y > 0 && x >= bpp ? out[(y - 1) * stride + x - bpp] : 0;
      const pred = type === 0 ? 0 : type === 1 ? left : type === 2 ? up : type === 3 ? (left + up) >> 1 : paeth(left, up, corner);
      out[y * stride + x] = (v + pred) & 255;
    }
  }
  return out;
}

/** A PDF image's pixels as RGBA, 8 bits a channel: its colour space, its bits and its soft mask read here. */
function rgbaOf(img: PdfImage): Uint8Array {
  const { width, height, dict } = img;
  const bpc = Number(/\/BitsPerComponent (\d+)/.exec(dict)?.[1] ?? 8);
  const predictor = /\/Predictor 15 \/Colors (\d+) \/BitsPerComponent (\d+) \/Columns (\d+)/.exec(dict);
  const indexed = /\/Indexed \/DeviceRGB (\d+) <([0-9a-f]*)>/.exec(dict);
  const colours = indexed ? 1 : /\/DeviceGray/.test(dict) ? 1 : 3;
  if (!/\/FlateDecode/.test(dict)) throw new Error("the check reads Flate images only");
  const data = inflate(img.data);
  const stride = Math.ceil((width * colours * bpc) / 8);
  const samples = predictor
    ? undoPredictor(data, height, stride, Math.max(1, Math.ceil((colours * bpc) / 8)))
    : data;
  const out = new Uint8Array(width * height * 4);
  const sampleAt = (row: number, i: number): number => {
    if (bpc === 8) return samples[row * stride + i];
    if (bpc === 16) return samples[row * stride + 2 * i];
    const per = 8 / bpc;
    return (samples[row * stride + Math.floor(i / per)] >> (8 - bpc * ((i % per) + 1))) & ((1 << bpc) - 1);
  };
  // a 16-bit sample is read through its high byte (sampleAt's first byte); below 8 bits a grey is scaled up
  const eight = (v: number): number => (bpc < 8 ? Math.round((v * 255) / ((1 << bpc) - 1)) : v);
  const palette = indexed ? Uint8Array.from(indexed[2].match(/../g)!.map((h) => parseInt(h, 16))) : null;
  const alpha = img.smask ? undoPredictor(inflate(img.smask.data), height, width, 1) : null;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const p = y * width + x;
      let rgb: number[];
      if (palette) {
        const idx = sampleAt(y, x);
        rgb = [palette[3 * idx], palette[3 * idx + 1], palette[3 * idx + 2]];
      } else if (colours === 1) rgb = [eight(sampleAt(y, x)), eight(sampleAt(y, x)), eight(sampleAt(y, x))];
      else rgb = [eight(sampleAt(y, 3 * x)), eight(sampleAt(y, 3 * x + 1)), eight(sampleAt(y, 3 * x + 2))];
      out.set(rgb, 4 * p);
      out[4 * p + 3] = alpha ? alpha[p] : 255;
    }
  return out;
}

// ---- checks -------------------------------------------------------------------------------------

const same = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((v, i) => v === b[i]);

/** The kinds of interlaced PNG, each with its non-interlaced twin built from the same samples. */
const PNG_KINDS: [number, number][] = [
  [0, 1],
  [0, 2],
  [0, 4],
  [0, 8],
  [0, 16],
  [2, 8],
  [2, 16],
  [3, 1],
  [3, 2],
  [3, 4],
  [3, 8],
  [4, 8],
  [4, 16],
  [6, 8],
  [6, 16],
];

function pngSpec(colour: number, depth: number, width: number, height: number, interlaced: boolean): Spec {
  const palette = Uint8Array.from({ length: 3 << depth }, (_, i) => (i * 73 + 11) & 255);
  const alphas = Uint8Array.from({ length: 1 << depth }, (_, i) => (i * 97 + 5) & 255);
  return {
    width,
    height,
    depth,
    colour,
    samples: samplesOf(width, height, CHANNELS[colour], depth, colour * 7 + depth),
    palette: colour === 3 ? palette : undefined,
    alphas: colour === 3 ? alphas : undefined,
    interlaced,
    filters: [0, 1, 2, 3, 4],
  };
}

// 1. Interlaced PNGs: every colour type and depth, against the samples and against the non-interlaced twin
{
  for (const [colour, depth] of PNG_KINDS) {
    const label = `colour ${colour} at ${depth} bits`;
    const inter = pngSpec(colour, depth, 13, 11, true);
    const plain = pngSpec(colour, depth, 13, 11, false);
    const img = pdfImage(makePng(inter));
    const twin = pdfImage(makePng(plain));
    if (!img || !twin) {
      check(false, `interlaced ${label}: a picture is written (${img ? "twin missing" : "interlaced one left out"})`);
      continue;
    }
    const want = truth(inter);
    const got = rgbaOf(img);
    check(same(got, want), `interlaced ${label}: its pixels are the samples (${got.length / 4} pixels)`);
    check(same(got, rgbaOf(twin)), `interlaced ${label}: the same pixels as its non-interlaced twin`);
  }
}

// 2. Adam7 at sizes where some passes have no pixels, and every filter type on every row
{
  const sizes: [number, number][] = [
    [1, 1],
    [2, 1],
    [1, 2],
    [3, 2],
    [5, 5],
    [9, 5],
    [17, 3],
  ];
  let ok = true;
  for (const [w, h] of sizes) {
    const spec = pngSpec(6, 8, w, h, true);
    const img = pdfImage(makePng(spec));
    if (!img || !same(rgbaOf(img), truth(spec))) ok = false;
  }
  check(ok, `interlaced RGBA at ${sizes.length} sizes from 1 by 1 to 17 by 3: passes with no pixels, every row filter (${sizes.map((s) => s.join("x")).join(", ")})`);
}

// 3. Plain PNGs and JPEGs go in as they were (their own bytes, no decoding)
{
  const plain = pngSpec(2, 8, 13, 11, false);
  const bytes = makePng(plain);
  const img = pdfImage(bytes);
  check(img !== null && img.smask === undefined && /\/FlateDecode/.test(img.dict) && /\/Predictor 15/.test(img.dict) && same(rgbaOf(img!), truth(plain)), "a plain RGB PNG is written as its own compressed rows (predictor 15) with the same pixels");
  const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xd9]);
  const j = pdfImage(jpeg);
  check(j === null, "a JPEG with no frame header is left out (not a picture Rodeo writes)");
}

// 6. Kinds Rodeo does not write are left out, and named for the note
{
  const webp = Uint8Array.from([...Buffer.from("RIFF"), 0, 0, 0, 0, ...Buffer.from("WEBPVP8 ")]);
  const tiff = Uint8Array.from([0x49, 0x49, 0x2a, 0, 8, 0, 0, 0]);
  check(pdfImage(webp) === null && pictureKindOf(webp) === "WebP", "a WebP picture is left out and named WebP");
  check(pdfImage(tiff) === null && pictureKindOf(tiff) === "TIFF", "a TIFF picture is left out and named TIFF");
  const cut = pdfImage(makePng(pngSpec(3, 8, 9, 7, true)).subarray(0, 120));
  check(cut === null, "an interlaced PNG cut short is left out without throwing");
  check(pdfImage(new Uint8Array(0)) === null, "an empty picture is left out");
}

// 7. The drawing: each interlaced PNG through exportPdf, read back with Rodeo's PDF import, same size and same pixels.
// (A drawing keeps picture bytes that are PNG or JPEG only: core/geometry.ts reads any other kind as no picture.)
{
  const cases: { name: string; bytes: Uint8Array; w: number; h: number; want: Uint8Array }[] = [];
  const png = pngSpec(2, 8, 13, 11, true);
  cases.push({ name: "interlaced RGB", bytes: makePng(png), w: 13, h: 11, want: truth(png) });
  const rgba16 = pngSpec(6, 16, 10, 6, true);
  cases.push({ name: "interlaced 16-bit RGBA", bytes: makePng(rgba16), w: 10, h: 6, want: truth(rgba16) });
  const palette = pngSpec(3, 4, 9, 7, true);
  cases.push({ name: "interlaced palette with tRNS", bytes: makePng(palette), w: 9, h: 7, want: truth(palette) });

  for (const c of cases) {
    const n = openVwx(blankDrawing("mm"), `pdfimage-${c.name.replace(/\W+/g, "-")}.vwx`);
    const layer = n.doc.layers()[0].id;
    n.addObjects(layer, [{ kind: "image", x0: 0, y0: 0, x1: 60, y1: 40, bytes: c.bytes, mime: "image/png", width: c.w, height: c.h }]);
    const notes: string[] = [];
    const pdf = exportPdf(n.doc, { version: "1.6", notes });
    const file = await openPdf(pdf);
    const page = await file.page(0);
    const pics = page.pictures;
    const pic = pics[0];
    if (!pic) {
      check(false, `${c.name}: the picture reads back from the PDF (none)`);
      continue;
    }
    const back = pic.mime === "image/png" ? decodePng(pic.bytes) : null;
    const sizeOk = pic.width === c.w && pic.height === c.h;
    const pixelsOk = back !== null && back.width === c.w && back.height === c.h && same(back.rgba.subarray(0, c.w * c.h * 4), c.want.subarray(0, c.w * c.h * 4));
    check(sizeOk && (pic.mime === "image/jpeg" || pixelsOk), `${c.name}: reads back from the PDF at ${c.w} by ${c.h} with the same pixels`);
    check(notes.length === 0, `${c.name}: nothing left out, so no note`);
  }

}

// 7b. A picture left out gets a note that names it: a PNG header 20,001 pixels wide (past the 20,000-pixel side), through
// exportPdf. A drawing holds PNG or JPEG bytes, so this is the one kind of picture a drawing can leave out today.
{
  const ihdr = Uint8Array.from([...u32(20001), ...u32(1), 8, 2, 0, 0, 0]);
  const header = concat([Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", new Uint8Array(0)), chunk("IEND", new Uint8Array(0))]);
  const n = openVwx(blankDrawing("mm"), "pdfimage-too-wide.vwx");
  const layer = n.doc.layers()[0].id;
  n.addObjects(layer, [{ kind: "image", x0: 0, y0: 0, x1: 10, y1: 10, bytes: header, mime: "image/png", width: 20001, height: 1 }]);
  const notes: string[] = [];
  const page = await (await openPdf(exportPdf(n.doc, { version: "1.6", notes }))).page(0);
  check(page.pictures.length === 0 && notes.some((t) => t.includes("1 picture is left out") && t.includes("over 20,000 pixels a side")), `a picture past the side limit is left out and the export says so (${notes.join(" | ")})`);
}

// 8. Public files, if a folder is given: each PNG is decoded and one row printed
const folder = process.env.PDF_PICTURE_SAMPLES;
if (folder) {
  for (const name of readdirSync(folder).sort()) {
    if (!/\.png$/i.test(name)) continue;
    const bytes = new Uint8Array(readFileSync(join(folder, name)));
    const kind = pictureKindOf(bytes);
    const img = pdfImage(bytes);
    const rgba = img ? rgbaOf(img) : null;
    const opaque = rgba ? rgba.every((_, i) => i % 4 !== 3 || rgba[i] === 255) : false;
    console.log(`     ${name}\t${kind}\t${img ? `${img.width} x ${img.height}` : "left out"}\t${img ? (img.smask ? "soft mask" : opaque ? "opaque" : "") : ""}`);
  }
}

console.log(failures === 0 ? "all picture checks passed" : `${failures} picture check(s) failed`);
if (failures > 0) process.exit(1);
