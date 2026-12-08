// Checks the EMF reader under Node. Run from web/:
//   npx tsx packages/emf/src/emf.check.ts
// Every file here is built in code, record by record, to the offsets MS-EMF gives: the font's weight,
// italic and face; a dashed pen with its caps, joins and mitre limit; bitmaps (24-bit bottom-up, 8-bit
// with a palette, a mirrored box, a raster operation that is left out); clips (a rectangle, a stroke
// cut to one, RESTOREDC, a path, a region, ETO_OPAQUE); a stock font. Pictures are decoded back with
// codecs' decodePng, so the stored PNG and the pixels are checked together.
// EMF_SAMPLES=<folder> also walks a folder of public EMF files, one row per file: the frame, paths,
// texts (with their bold and italic faces), pictures (each decoded), and what was left out.
// EMF_PNG_OUT=<folder> keeps each picture as a PNG there, for an outside reader to open.

import { readdirSync, readFileSync, statSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { readEmf } from "./read.ts";
import { decodePng } from "@rodeo.build/codecs";
import { encodePng } from "@rodeo.build/codecs";
import type { PdfPath } from "@rodeo.build/pdf/read";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const near = (a: number, b: number, tol = 1e-3): boolean => Math.abs(a - b) <= tol;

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
const saveDc = (): number[] => rec(33, []);
const restoreDc = (n: number): number[] => rec(34, le32(n));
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
function dibFrom(head: number[], palette: number[][], bits: number[]): { head: number[]; bits: number[] } {
  const table = palette.flatMap((c) => [c[2], c[1], c[0], 0]);
  return { head: [...head, ...table], bits };
}

/** The page the picture's corners are on, in points (the file's frame is 254 mm high, 1 pixel is 0.72 pt). */
const TOP = 720;

function decoded(bytes: Uint8Array): { width: number; height: number; rgba: Uint8Array } {
  return decodePng(bytes);
}
const pixel = (img: { width: number; rgba: Uint8Array }, x: number, y: number): number[] => {
  const o = (y * img.width + x) * 4;
  return [img.rgba[o], img.rgba[o + 1], img.rgba[o + 2]];
};

// ---- the built checks -----------------------------------------------------------------------

{
  // fonts: weight, italic and face name come through, and the text takes them
  const page = readEmf(emf([font(1, -20, 700, true, "Times New Roman"), select(1), textOut(0, 0, "Hi"), font(2, -20, 400, false, "Arial"), select(2), textOut(0, 50, "Lo")]));
  check(page.texts.length === 2, "two texts read");
  const [a, b] = page.texts;
  check(a?.text === "Hi" && a.bold && a.italic && a.face === "Times New Roman", "a 700 italic face: bold, italic, its name");
  check(b?.text === "Lo" && !b.bold && !b.italic && b.face === "Arial", "a 400 upright face: regular, its name");
  const bolder = readEmf(emf([font(1, -20, 600, false, "Arial"), select(1), textOut(0, 0, "W")]));
  check(bolder.texts[0]?.bold === true, "a weight of 600 is bold (GDI's semibold is bold for this purpose)");
  const stock = readEmf(emf([select(0x80000000 | 11), textOut(0, 0, "Y")]));
  check(stock.texts[0]?.face === "Courier New", "stock font 11 (ANSI fixed) takes its face");
}

{
  // a dashed pen with flat caps and mitre joins, and a mitre limit set before its stroke
  const page = readEmf(
    emf([extPen(2, 0x10000 | 7 | 0x200 | 0x2000, 2, RED, [10, 4, 0, 4]), select(2), setMiter(4), moveTo(0, 0), lineTo(100, 0)]),
  );
  const p = page.paths[0] as PdfPath | undefined;
  check(!!p && p.stroke !== null && p.stroke.r === 1 && p.stroke.g === 0, "the dashed pen strokes in red");
  check(!!p && near(p.width, 1.44), `its width is 2 px, 1.44 pt (got ${p?.width})`);
  check(!!p && p.dashes.length === 4 && near(p.dashes[0], 7.2) && near(p.dashes[1], -2.88) && p.dashes[2] === 0 && near(p.dashes[3], -2.88), `dashes on 7.2, off 2.88, dot, off 2.88 (got ${p?.dashes.join(",")})`);
  check(!!p && p.cap === 0 && p.join === 0, "flat caps and mitre joins read from the pen style");
  check(!!p && p.miter === 4, "SETMITERLIMIT sets the stroke's mitre limit");
  const round = readEmf(emf([extPen(2, 0x10000 | 0, 2, RED, []), select(2), moveTo(0, 0), lineTo(100, 0)]));
  check(round.paths[0]?.cap === 1 && round.paths[0]?.join === 1 && round.paths[0]?.dashes.length === 0, "a solid pen with no end or join style is round and solid");
  const predefined = readEmf(emf([pen(3, 2, 1, 0), select(3), moveTo(0, 0), lineTo(100, 0)]));
  check(predefined.paths[0]?.dashes.length === 2 && near(predefined.paths[0].dashes[0], 2.16) && near(predefined.paths[0].dashes[1], -2.16), `PS_DOT is 3 px on and 3 off (got ${predefined.paths[0]?.dashes.join(",")})`);
}

{
  // a 24-bit bottom-up bitmap: the first row of the file is the bottom row of the picture
  const d = dib(2, 2, 24, (x, y) => (y === 0 ? (x === 0 ? [0, 0, 255] : [255, 255, 255]) : x === 0 ? [255, 0, 0] : [0, 255, 0]));
  const page = readEmf(emf([stretchDibits([0, 0, 100, 100], [0, 0, 2, 2], d)]));
  check(page.pictures.length === 1 && page.pictures[0].mime === "image/png", "a STRETCHDIBITS picture is read as a PNG");
  const pic = page.pictures[0];
  check(!!pic && near(pic.x0, 0) && near(pic.x1, 72) && near(pic.y0, TOP - 72) && near(pic.y1, TOP), `its box is the destination, 72 pt square (got ${pic && [pic.x0, pic.y0, pic.x1, pic.y1].join(",")})`);
  const img = decoded(pic.bytes);
  check(img.width === 2 && img.height === 2, "the PNG is 2 by 2");
  check(pixel(img, 0, 0).join() === "0,0,255" && pixel(img, 1, 0).join() === "255,255,255", "the top row is blue, white (the file's last row)");
  check(pixel(img, 0, 1).join() === "255,0,0" && pixel(img, 1, 1).join() === "0,255,0", "the bottom row is red, green");
  // the same bitmap with a negative height: the box turns over
  const flipped = readEmf(emf([stretchDibits([0, 0, 100, -100], [0, 0, 2, 2], d)]));
  const fImg = decoded(flipped.pictures[0].bytes);
  check(pixel(fImg, 0, 0).join() === "255,0,0", "a mirrored box puts the bottom row on top");
}

{
  // an 8-bit bitmap with a palette, drawn unscaled by SETDIBITSTODEVICE at a point
  const d = dib(2, 1, 8, (x) => x, [[0, 255, 0], [255, 255, 0]]);
  const page = readEmf(emf([setDibits(200, 0, [0, 0, 2, 1], d)]));
  check(page.pictures.length === 1, "an 8-bit bitmap with a palette is read");
  const pic = page.pictures[0];
  check(!!pic && near(pic.x1 - pic.x0, 1.44) && near(pic.y1 - pic.y0, 0.72), "SETDIBITSTODEVICE draws the source size, unscaled");
  const img = decoded(pic.bytes);
  check(pixel(img, 0, 0).join() === "0,255,0" && pixel(img, 1, 0).join() === "255,255,0", "palette indices give the palette's colours");
}

{
  // BITBLT: a copy is drawn; another raster operation is left out and counted
  const d = dib(1, 1, 24, () => [10, 20, 30]);
  const copy = readEmf(emf([bitBlt([0, 0, 1, 1], [0, 0], d)]));
  check(copy.pictures.length === 1, "a BITBLT copy of an inline bitmap is drawn");
  const other = readEmf(emf([bitBlt([0, 0, 1, 1], [0, 0], d, 0x42)]));
  check(other.pictures.length === 0 && other.skipped["bitmap raster operations"] === 1, "a BITBLT with another raster operation is left out and counted");
}

{
  // clips: a rectangle fill is cut to the clip rectangle; RESTOREDC puts the clip back
  const cut = readEmf(emf([clipRect(0, 0, 50, 50), pen(4, 5, 1, 0), brush(5, RED), select(4), select(5), rect(0, 0, 100, 100)]));
  const fill = cut.paths.find((q) => q.fill !== null);
  const xs = fill?.subpaths.flatMap((s) => s.points.map((q) => q.x)) ?? [];
  const ys = fill?.subpaths.flatMap((s) => s.points.map((q) => q.y)) ?? [];
  check(!!fill && near(Math.min(...xs), 0) && near(Math.max(...xs), 36) && near(Math.min(...ys), TOP - 36) && near(Math.max(...ys), TOP), "a rectangle fill is cut to a clip rectangle of 50 px");
  const stroked = readEmf(emf([clipRect(0, 0, 50, 50), pen(6, 0, 1, 0), select(6), moveTo(-100, 25), lineTo(100, 25)]));
  const line = stroked.paths.find((q) => q.stroke !== null);
  const sp = line?.subpaths[0]?.points ?? [];
  check(sp.length === 2 && near(sp[0].x, 0) && near(sp[1].x, 36) && near(sp[0].y, TOP - 18), "a stroke is cut to the pieces inside the clip");
  const restored = readEmf(emf([saveDc(), clipRect(0, 0, 50, 50), restoreDc(-1), brush(7, RED), pen(8, 5, 1, 0), select(7), select(8), rect(0, 0, 100, 100)]));
  const back = restored.paths.find((q) => q.fill !== null);
  const bx = back?.subpaths.flatMap((s) => s.points.map((q) => q.x)) ?? [];
  check(!!back && near(Math.max(...bx), 72), "RESTOREDC puts back the clip that SaveDC kept");
  const path = readEmf(emf([beginPath(), rect(0, 0, 30, 30), endPath(), selectClipPath(1), brush(9, RED), pen(10, 5, 1, 0), select(9), select(10), rect(0, 0, 100, 100)]));
  const pf = path.paths.find((q) => q.fill !== null);
  const px = pf?.subpaths.flatMap((s) => s.points.map((q) => q.x)) ?? [];
  check(!!pf && near(Math.max(...px), 21.6), "a SelectClipPath rectangle clips what follows");
  const region = readEmf(emf([rec(75, [...le32(48), ...le32(5), ...le32(32), ...le32(1), ...le32(1), ...le32(16), ...le32(0), ...le32(0), ...le32(40), ...le32(40), ...le32(0), ...le32(0), ...le32(40), ...le32(40)]), brush(11, RED), pen(12, 5, 1, 0), select(11), select(12), rect(0, 0, 100, 100)]));
  const rf = region.paths.find((q) => q.fill !== null);
  const rx = rf?.subpaths.flatMap((s) => s.points.map((q) => q.x)) ?? [];
  check(!!rf && near(Math.max(...rx), 28.8), "a region of one rectangle (RGN_COPY) clips what follows");
  const opaque = readEmf(emf([setBk(BLUE), textOut(0, 0, "X", 2, [0, 0, 40, 20]), textOut(100, 100, "Z", 0)]));
  const bg = opaque.paths.find((q) => q.fill !== null && q.fill.b === 1 && q.fill.r === 0);
  check(!!bg && opaque.texts.length === 2, "ETO_OPAQUE fills its rectangle with the background colour");
}

{
  // a file that is not EMF is refused
  let refused = false;
  try {
    readEmf(new Uint8Array(200));
  } catch (e) {
    refused = e instanceof Error && e.message.includes("isn't an enhanced metafile");
  }
  check(refused, "a file that isn't EMF is refused");
}

{
  // hatched brushes: lines a device pixel wide, eight pixels apart, over an opaque background; a transparent mode leaves the background out
  const horizontal = readEmf(emf([hatchBrush(20, RED, 0), select(20), rect(0, 0, 100, 100)]));
  const bg = horizontal.paths.find((q) => q.fill !== null && q.stroke === null);
  const hl = horizontal.paths.find((q) => q.stroke !== null && q.fill === null);
  check(!!bg && bg.fill?.r === 1 && bg.fill?.g === 1, "a hatched brush over an opaque background fills it with the background first");
  check(!!hl && hl.stroke?.r === 1 && hl.stroke?.g === 0 && near(hl.width, 0.72), "its lines are the brush colour, one device pixel wide");
  check(!!hl && hl.subpaths.length >= 12 && hl.subpaths.length <= 15, `horizontal lines eight pixels apart across 72 pt (got ${hl?.subpaths.length})`);
  const transparent = readEmf(emf([setBkMode(1), hatchBrush(21, RED, 0), select(21), rect(0, 0, 100, 100)]));
  check(!transparent.paths.some((q) => q.fill !== null && q.stroke === null), "a transparent background mode leaves the background out");
  const cross = readEmf(emf([setBkMode(1), hatchBrush(22, RED, 4), select(22), rect(0, 0, 100, 100)]));
  // the rectangle's own black outline is a stroke too, so only the red lines count
  check(cross.paths.filter((q) => q.stroke?.r === 1 && q.stroke?.g === 0).length === 2, "a cross hatch is two families of lines");
  const diag = readEmf(emf([setBkMode(1), hatchBrush(23, RED, 2), select(23), rect(0, 0, 100, 100)]));
  const dl = diag.paths.find((q) => q.stroke !== null);
  const dx = dl?.subpaths.flatMap((s) => s.points.map((q) => q.x)) ?? [];
  check(!!dl && near(Math.min(...dx), 0, 1e-3) && near(Math.max(...dx), 72, 1e-3), "forward diagonal lines are cut to the rectangle");
  const cut = readEmf(emf([setBkMode(1), clipRect(0, 0, 50, 50), hatchBrush(24, RED, 0), select(24), rect(0, 0, 100, 100)]));
  const cl = cut.paths.find((q) => q.stroke !== null);
  const cy = cl?.subpaths.flatMap((s) => s.points.map((q) => q.y)) ?? [];
  check(!!cl && Math.min(...cy) >= TOP - 36 - 1e-6, "hatch lines are cut to the clip too");
}

{
  // GradientFill: a rectangle in bands from one vertex's colour to the other's; a triangle in its average colour
  const black = [0, 0, 0, 0];
  const redv = [0, 0, 0xff00 & 0xff, 0xff00 >> 8];
  const vert = (x: number, y: number, r: number, g: number, b: number): number[] => [...le32(x), ...le32(y), ...le16(r), ...le16(g), ...le16(b), ...le16(0)];
  const body = (nVer: number, nTri: number, mode: number, verts: number[], mesh: number[]): number[] => [...zeros(16), ...le32(nVer), ...le32(nTri), ...le32(mode), ...verts, ...mesh];
  void black;
  void redv;
  const rectGrad = readEmf(emf([rec(118, body(2, 1, 0, [...vert(0, 0, 0, 0, 0), ...vert(100, 100, 0xff00, 0, 0)], [...le32(0), ...le32(1)]))]));
  const bands = rectGrad.paths.filter((q) => q.fill !== null);
  check(bands.length === 36, `a rectangle 72 pt across is 36 bands (got ${bands.length})`);
  check(bands.length > 1 && bands[0].fill!.r < 0.05 && bands[bands.length - 1].fill!.r > 0.95, "the bands run from the first vertex's colour to the second's");
  const tri = readEmf(emf([rec(118, body(3, 1, 2, [...vert(0, 0, 0, 0, 0), ...vert(100, 0, 0xff00, 0, 0), ...vert(0, 100, 0, 0, 0xff00)], [...le32(0), ...le32(1), ...le32(2)]))]));
  const tf = tri.paths.find((q) => q.fill !== null);
  check(!!tf && near(tf.fill!.r, 1 / 3, 0.01) && near(tf.fill!.b, 1 / 3, 0.01) && near(tf.fill!.g, 0, 0.01), "a triangle gradient is one fill in the average of its vertices");
}

{
  // POLYTEXTOUTW: each EMRTEXT is a string of its own
  const strings = [
    [...le32(0), ...le32(0), ...le32(1), ...le32(120), ...le32(0), ...zeros(16), ...le32(0)],
    [...le32(0), ...le32(20), ...le32(1), ...le32(124), ...le32(0), ...zeros(16), ...le32(0)],
  ];
  const body = [...zeros(16), ...le32(1), ...le32(0), ...le32(0), ...le32(2), ...strings.flat(), ...pad4(utf16("A")), ...pad4(utf16("B"))];
  const page = readEmf(emf([rec(97, body)]));
  check(page.texts.length === 2 && page.texts[0].text === "A" && page.texts[1].text === "B" && near(page.texts[1].at.y, TOP - 14.4 - 0.905 * 8.64), "PolyTextOutW reads each string at its reference (top aligned: the baseline one ascent down)");
}

{
  // bitmaps of 1, 4 and 16 bits: a palette index's bit, a nibble, and 565 bit masks
  const head = (w: number, bpp: number, comp: number, used: number): number[] => [...le32(40), ...le32(w), ...le32(-1), ...le16(1), ...le16(bpp), ...le32(comp), ...le32(0), ...le32(0), ...le32(0), ...le32(used), ...le32(0)];
  const bits1 = dibFrom(head(3, 1, 0, 2), [[0, 0, 0], [255, 255, 255]], [0xa0, 0, 0, 0]);
  const one = readEmf(emf([stretchDibits([0, 0, 30, 10], [0, 0, 3, 1], bits1)]));
  const i1 = decoded(one.pictures[0].bytes);
  check(pixel(i1, 0, 0).join() === "255,255,255" && pixel(i1, 1, 0).join() === "0,0,0" && pixel(i1, 2, 0).join() === "255,255,255", "a 1-bit bitmap gives each pixel its palette colour");
  const bits4 = dibFrom(head(2, 4, 0, 2), [[255, 0, 0], [0, 255, 0]], [0x10, 0, 0, 0]);
  const four = readEmf(emf([stretchDibits([0, 0, 20, 20], [0, 0, 2, 1], bits4)]));
  const i4 = decoded(four.pictures[0].bytes);
  check(pixel(i4, 0, 0).join() === "0,255,0" && pixel(i4, 1, 0).join() === "255,0,0", "a 4-bit bitmap takes its high nibble first");
  const masks = [...le32(0xf800), ...le32(0x07e0), ...le32(0x001f)];
  const h16 = [...head(2, 16, 3, 0), ...masks];
  const bits16 = dibFrom(h16, [], [0x00, 0xf8, 0x1f, 0x00]);
  const six = readEmf(emf([stretchDibits([0, 0, 20, 20], [0, 0, 2, 1], bits16)]));
  const i16 = decoded(six.pictures[0].bytes);
  check(pixel(i16, 0, 0).join() === "255,0,0" && pixel(i16, 1, 0).join() === "0,0,255", "a 16-bit bitmap with 565 masks reads its channels");
}

// MASKBLT: the colour bitmap as BITBLT lays it out (usage at 80, its DIB at 84 to 96), then the mask's
// position at 100 and 104, its usage at 108 and its DIB at 112 to 124. Its bitmaps follow the record head.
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

{
  // MASKBLT: a 2 by 2 red picture, opaque in the column where the mask is dark
  const mask = dib(2, 2, 24, (x) => (x === 0 ? [0, 0, 0] : [255, 255, 255]));
  const colour = dib(2, 2, 24, () => [255, 0, 0]);
  const masked = readEmf(emf([maskBlt([0, 0, 2, 2], [0, 0], colour, [0, 0], mask)]));
  check(masked.pictures.length === 1, "a MASKBLT picture is read");
  const a = masked.pictures[0]?.alpha;
  check(!!a && a.width === 2 && a.height === 2 && a.bytes.join() === "255,0,255,0", `a MASKBLT mask's dark column is opaque, the light one see-through (got ${a?.bytes.join()})`);
}

{
  // TRANSPARENTBLT: the key colour (red as a COLORREF is 0x0000ff) is see-through, the green column is not
  const d = dib(2, 2, 24, (x) => (x === 0 ? [255, 0, 0] : [0, 255, 0]));
  const keyed = readEmf(emf([transparentBlt([0, 0, 2, 2], [0, 0], d, 0x0000ff)]));
  check(keyed.pictures.length === 1, "a TRANSPARENTBLT picture is read");
  const pic = keyed.pictures[0];
  check(!!pic && near(pic.x1 - pic.x0, 1.44), `TRANSPARENTBLT draws its 2 by 2 destination (got ${pic && pic.x1 - pic.x0} pt wide)`);
  check(pic?.alpha?.bytes.join() === "0,255,0,255", `the key colour is see-through, the rest opaque (got ${pic?.alpha?.bytes.join()})`);
}

{
  // SRCAND then SRCPAINT over the same box: the logo's dark mask pixels are the opaque ones
  const mask = dib(2, 2, 24, (x) => (x === 0 ? [0, 0, 0] : [255, 255, 255]));
  const colour = dib(2, 2, 24, () => [255, 0, 0]);
  const pair = readEmf(emf([bitBlt([0, 0, 2, 2], [0, 0], mask, 0x8800c6), bitBlt([0, 0, 2, 2], [0, 0], colour, 0xee0086)]));
  check(pair.pictures.length === 1, "an SRCAND and SRCPAINT pair over one box draws one picture");
  check(pair.pictures[0]?.alpha?.bytes.join() === "255,0,255,0", `the pair's mask makes the dark column opaque (got ${pair.pictures[0]?.alpha?.bytes.join()})`);
  const lone = readEmf(emf([bitBlt([0, 0, 2, 2], [0, 0], mask, 0x8800c6)]));
  check(lone.pictures.length === 0, "an SRCAND with no SRCPAINT after it draws nothing");
}

{
  // EMF+ only (the header's dual bit is off): the GDI records are left out and the EMF+ fill is drawn
  const page = readEmf(emf([plusComment([...plusHeader(0), ...plusFill])]));
  const p = page.paths[0];
  check(page.paths.length === 1 && p?.fill?.r === 1 && p?.fill?.g === 0, `an EMF+ only file draws its EMF+ fill in red (got ${page.paths.length} paths)`);
}

{
  // dual (the header's dual bit is on): the EMF+ records are ignored and the GDI fallback is drawn
  const gdi = [brush(1, BLUE), select(1), rect(0, 0, 50, 50)];
  const page = readEmf(emf([plusComment([...plusHeader(1), ...plusFill]), ...gdi]));
  const p = page.paths[0];
  check(page.paths.length === 1 && p?.fill?.b === 1 && p?.fill?.r === 0, `a dual file draws its GDI blue rectangle, not the EMF+ red one (got ${page.paths.length} paths)`);
}

{
  // a SelectClipPath of a pentagram (a figure that crosses itself, 100 logical units, centre 50 50): the clip is the even-odd
  // area the bracket's figure gives, its five tips, so the centre is out of the clip and a rectangle filled under it has
  // five pieces with the centre open. The reader ignores SETPOLYFILLMODE, so this is the even-odd rule whatever the mode
  const star: number[][] = [];
  for (let k = 0; k < 5; k++) {
    const a = -Math.PI / 2 + ((2 * Math.PI) / 5) * ((2 * k) % 5);
    star.push([50 + 45 * Math.cos(a), 50 + 45 * Math.sin(a)]);
  }
  const pentagram = [beginPath(), moveTo(star[0][0], star[0][1]), ...star.slice(1).map(([x, y]) => lineTo(x, y)), rec(61, []), endPath(), selectClipPath(1)];
  const starClip = readEmf(emf([...pentagram, brush(13, RED), pen(14, 5, 1, 0), select(13), select(14), rect(0, 0, 100, 100)]));
  const sf = starClip.paths.find((q) => q.fill !== null);
  const rings = sf?.subpaths.map((s) => s.points) ?? [];
  const inside = (ring: { x: number; y: number }[], x: number, y: number): boolean => {
    let hit = false;
    for (let k = 0, j = ring.length - 1; k < ring.length; j = k++) {
      const a = ring[k];
      const b = ring[j];
      if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) hit = !hit;
    }
    return hit;
  };
  // page points: 50 logical units are 36 pt, and y runs up from TOP; the centre is (36, TOP - 36)
  const centreOut = !rings.some((r) => inside(r, 36, TOP - 36));
  const tipIn = rings.some((r) => inside(r, 36, TOP - 10.8));
  check(rings.length === 5 && centreOut && tipIn, `a SelectClipPath of a self-crossing pentagram clips a fill to its five tips, the centre open (${rings.length} pieces, centre out ${centreOut}, tip in ${tipIn})`);
}

/** PLGBLT: the DIB's source rectangle drawn into the parallelogram of three logical points (upper left, upper right, lower left). Its fields follow EMRPLGBLT: the points at 24, the source at 48, an identity transform at 64, the DIB's offsets and sizes at 96 to 108, its head at 140. */
function plgBlt(points: [number, number][], src: [number, number, number, number], d: { head: number[]; bits: number[] }): number[] {
  return rec(79, [
    ...zeros(16),
    ...points.flatMap(([x, y]) => [...le32(x), ...le32(y)]),
    ...src.flatMap((v) => le32(v)),
    ...f32(1),
    ...f32(0),
    ...f32(0),
    ...f32(1),
    ...f32(0),
    ...f32(0),
    ...le32(0),
    ...le32(0),
    ...le32(140),
    ...le32(d.head.length),
    ...le32(140 + d.head.length),
    ...le32(d.bits.length),
    ...zeros(28),
    ...d.head,
    ...d.bits,
  ]);
}

{
  // a PLGBLT into a turned parallelogram is drawn at its angle, not counted: a 40 by 40 DIB of four quadrants (red, green
  // over blue, white) fills the parallelogram with its top left at the upper left point a, top right at b, bottom left at c
  const quad = dib(40, 40, 24, (x, y) => (y < 20 ? (x < 20 ? [255, 0, 0] : [0, 255, 0]) : x < 20 ? [0, 0, 255] : [255, 255, 255]));
  const a: [number, number] = [100, 100];
  const b: [number, number] = [300, 100];
  const c: [number, number] = [160, 300];
  // a logical unit is 0.72 point and the page's top is 720 points (the frame is 254 mm, 1000 pixels)
  const page = readEmf(emf([plgBlt([a, b, c], [0, 0, 40, 40], quad)]));
  const p = page.pictures[0];
  check(page.pictures.length === 1 && !page.skipped["rotated pictures"], `a turned PLGBLT is drawn, not counted (${page.pictures.length} pictures, skipped ${JSON.stringify(page.skipped)})`);
  // the parallelogram's fourth corner is b + c - a, at (360, 300): the box is 72 to 259.2 across and 504 to 648 up the page
  check(!!p && near(p.x0, 72) && near(p.x1, 259.2) && near(p.y0, 504) && near(p.y1, 648), `it fills the axis box of the parallelogram (got ${p ? [p.x0, p.y0, p.x1, p.y1].map((v) => v.toFixed(2)).join(" ") : "none"})`);
  const img = p ? decodePng(p.bytes) : null;
  // the redrawn pixel at a logical point: its place in the box as a fraction across and down, read off the picture's grid
  const sample = (lx: number, ly: number): number[] => {
    if (!p || !img) return [];
    const fx = (lx * 0.72 - p.x0) / (p.x1 - p.x0);
    const fy = (p.y1 - (720 - ly * 0.72)) / (p.y1 - p.y0);
    const x = Math.min(img.width - 1, Math.max(0, Math.floor(fx * img.width)));
    const y = Math.min(img.height - 1, Math.max(0, Math.floor(fy * img.height)));
    return Array.from(img.rgba.subarray(4 * (y * img.width + x), 4 * (y * img.width + x) + 4));
  };
  // a point s of the way along a to b and t of the way down to c: a + s (b - a) + t (c - a)
  const inside = (s: number, t: number): number[] => sample(a[0] + s * (b[0] - a[0]) + t * (c[0] - a[0]), a[1] + s * (b[1] - a[1]) + t * (c[1] - a[1]));
  const near8 = (q: number[], rgb: number[]): boolean => q.length === 4 && q[3] === 255 && q.slice(0, 3).every((v, i) => Math.abs(v - rgb[i]) <= 8);
  check(near8(inside(0.25, 0.25), [255, 0, 0]) && near8(inside(0.75, 0.25), [0, 255, 0]) && near8(inside(0.25, 0.75), [0, 0, 255]) && near8(inside(0.75, 0.75), [255, 255, 255]), `the quadrants land where the parallelogram puts them: red top left, green top right, blue bottom left, white bottom right (${inside(0.25, 0.25).join(",")} ${inside(0.75, 0.25).join(",")} ${inside(0.25, 0.75).join(",")} ${inside(0.75, 0.75).join(",")})`);
  // the box's corners at (100, 300) and (360, 100) lie outside the parallelogram, so their pixels are see-through
  check(sample(100, 300)[3] === 0 && sample(360, 100)[3] === 0, `the box corners outside the parallelogram are see-through (alpha ${sample(100, 300)[3]}, ${sample(360, 100)[3]})`);
  // a clip cuts the drawn box to its own, as a picture square to the axes is
  const clipped = readEmf(emf([clipRect(0, 0, 200, 1000), plgBlt([a, b, c], [0, 0, 40, 40], quad)]));
  const q = clipped.pictures[0];
  check(!!q && near(q.x0, 72) && near(q.x1, 144) && near(q.y0, 504) && near(q.y1, 648), `a clip cuts the turned picture's box (got ${q ? [q.x0, q.x1].map((v) => v.toFixed(2)).join(" ") : "none"})`);
  // an axis-aligned PLGBLT is still a box picture: its box is 72 to 216 across, 504 to 648 up
  const boxed = readEmf(emf([plgBlt([[100, 100], [300, 100], [100, 300]], [0, 0, 40, 40], quad)]));
  const r = boxed.pictures[0];
  check(boxed.pictures.length === 1 && !!r && near(r.x0, 72) && near(r.x1, 216) && near(r.y0, 504) && near(r.y1, 648), `an axis-aligned PLGBLT is drawn as its box (got ${r ? [r.x0, r.y0, r.x1, r.y1].map((v) => v.toFixed(2)).join(" ") : "none"})`);
  // a STRETCHDIBITS under a world transform that turns a quarter (SETWORLDTRANSFORM: x' = -y + 400, y' = x + 100) is
  // redrawn at its angle, not counted: its box (0, 0) to (200, 200) has its top left at device (400, 100), its first row
  // running down to (400, 300) and its first column left to (200, 100), so the page box is 144 to 288 across, 504 to 648 up
  const turnedWorld = readEmf(emf([rec(35, [...f32(0), ...f32(1), ...f32(-1), ...f32(0), ...f32(400), ...f32(100)]), stretchDibits([0, 0, 200, 200], [0, 0, 40, 40], quad)]));
  const tw = turnedWorld.pictures[0];
  check(turnedWorld.pictures.length === 1 && !turnedWorld.skipped["rotated pictures"] && !!tw && near(tw.x0, 144) && near(tw.x1, 288) && near(tw.y0, 504) && near(tw.y1, 648), `a bitmap under a turned world transform is drawn on its turned box (got ${tw ? [tw.x0, tw.y0, tw.x1, tw.y1].map((v) => v.toFixed(2)).join(" ") : "none"}, skipped ${JSON.stringify(turnedWorld.skipped)})`);
  const twImg = tw ? decodePng(tw.bytes) : null;
  // the redrawn pixel at a device point, and a point s of the way along the first row and t down the first column
  const atDevice = (dx: number, dy: number): number[] => {
    if (!tw || !twImg) return [];
    const x = Math.min(twImg.width - 1, Math.max(0, Math.floor(((dx * 0.72 - tw.x0) / (tw.x1 - tw.x0)) * twImg.width)));
    const y = Math.min(twImg.height - 1, Math.max(0, Math.floor(((tw.y1 - (720 - dy * 0.72)) / (tw.y1 - tw.y0)) * twImg.height)));
    return Array.from(twImg.rgba.subarray(4 * (y * twImg.width + x), 4 * (y * twImg.width + x) + 4));
  };
  const inTurned = (s: number, t: number): number[] => atDevice(400 - t * 200, 100 + s * 200);
  check(near8(inTurned(0.25, 0.25), [255, 0, 0]) && near8(inTurned(0.75, 0.25), [0, 255, 0]) && near8(inTurned(0.25, 0.75), [0, 0, 255]) && near8(inTurned(0.75, 0.75), [255, 255, 255]), `its quadrants turn with the world: red top left, green top right, blue bottom left, white bottom right of the picture (${inTurned(0.25, 0.25).join(",")} ${inTurned(0.75, 0.25).join(",")} ${inTurned(0.25, 0.75).join(",")} ${inTurned(0.75, 0.75).join(",")})`);
}

// ---- public files (EMF_SAMPLES) ---------------------------------------------------------------

const samples = process.env.EMF_SAMPLES;
if (samples) {
  const pngOut = process.env.EMF_PNG_OUT;
  if (pngOut) mkdirSync(pngOut, { recursive: true });
  const files: string[] = [];
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.emf$/i.test(name)) files.push(p);
    }
  };
  walk(samples);
  console.log(`${files.length} EMF files in ${samples}`);
  for (const f of files.sort()) {
    const name = f.slice(samples.length + 1);
    try {
      const page = readEmf(new Uint8Array(readFileSync(f)));
      const bold = page.texts.filter((t) => t.bold).length;
      const italic = page.texts.filter((t) => t.italic).length;
      const pics = page.pictures.map((pic, k) => {
        // a PNG is decoded to check it; a JPEG is passed on as its bytes, with the size its header gives
        const size = pic.mime === "image/png" ? decodePng(pic.bytes) : { width: pic.width, height: pic.height };
        if (pngOut) writeFileSync(join(pngOut, `${name.replace(/[\\/]/g, "_")}-${k}.${pic.mime === "image/png" ? "png" : "jpg"}`), pic.bytes);
        return `${pic.mime === "image/png" ? "" : "jpeg "}${size.width}x${size.height}`;
      });
      const skipped = Object.entries(page.skipped).map(([k, v]) => `${k}:${v}`).join(" ");
      console.log(
        `ok   ${name}\t${page.width.toFixed(1)}x${page.height.toFixed(1)} pt\tpaths ${page.paths.length}\ttexts ${page.texts.length} (bold ${bold}, italic ${italic})\tpictures ${pics.length}${pics.length ? ` [${pics.join(", ")}]` : ""}\tskipped ${skipped || "-"}\tnotes ${page.notes.length}`,
      );
    } catch (e) {
      console.log(`FAIL ${name}: ${e instanceof Error ? e.message : String(e)}`);
      failures++;
    }
  }
}

// ---- EMF+ records built here (the public files prove the same records on real pictures; these prove the rules) --

/** An EMF+ record: its type, flags and data (padded to four bytes), with the size and data size the header gives. */
const prec = (type: number, flags: number, data: number[]): number[] => {
  const d = pad4(data);
  return [...le16(type), ...le16(flags), ...le32(12 + d.length), ...le32(d.length), ...d];
};
/** An EMF+ object record: its id and kind in the flags (kind 1 brush, 5 image, 6 font, 7 string format). */
const pobject = (kind: number, id: number, data: number[]): number[] => prec(0x4008, (kind << 8) | id, data);
const plusFontObject = (id: number, em: number, unit: number, face: string): number[] =>
  pobject(6, id, [...le32(0xdbc00001), ...f32(em), ...le32(unit), ...le32(0), ...le32(0), ...le32(face.length), ...utf16(face)]);
const plusFormatObject = (id: number, h: number, v: number): number[] => pobject(7, id, [...le32(0xdbc00001), ...le32(0), ...le32(0), ...le32(h), ...le32(v), ...zeros(40)]);
const plusLinearBrush = (id: number, a: number, b: number): number[] =>
  pobject(1, id, [...le32(0xdbc00001), ...le32(4), ...le32(0), ...le32(0), ...f32(0), ...f32(0), ...f32(10), ...f32(10), ...le32(a), ...le32(b)]);
/** a 2 by 2 PNG: red, green over blue, see-through (the public EMF writer test's picture) */
const mm = 254 / 1000;
const PNG_2X2 = "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFElEQVR4nGP4z8DwHwwZGP6DCAYAP9IF+9wCo9QAAAAASUVORK5CYII=";

{
  // DrawString: "AB" in a 20 pixel Arial, centred in a 100 by 20 layout at the origin, in red (an ARGB colour with flag 0x8000)
  const str = [...le32(0xffff0000), ...le32(2), ...le32(2), ...f32(0), ...f32(0), ...f32(100), ...f32(20), ...utf16("AB")];
  const page = readEmf(emf([plusComment([...plusHeader(0), ...plusFontObject(1, 20, 2, "Arial"), ...plusFormatObject(2, 1, 0), ...prec(0x401c, 0x8000 | 1, str)])]));
  const t = page.texts[0];
  check(page.texts.length === 1 && t?.text === "AB" && t.face === "Arial", `an EMF+ DrawString reads as a text "AB" in Arial (got ${page.texts.length} texts)`);
  check(!!t && near(t.size, 20 * mm * 72 / 25.4, 0.05), `its size is the 20 pixel em (got ${t?.size.toFixed(2)} pt)`);
  check(!!t && t.color.r === 1 && t.color.g === 0, "its colour is the ARGB red of its flag 0x8000");
  // centred on x 50 pixels (36 points), so the text starts half its width to the left of that
  check(!!t && Math.abs(t.at.x - (50 * mm * 72 / 25.4 - (t.size * 1.334) / 2)) < 0.6, `a centre-aligned string starts half its width left of the centre (got ${t?.at.x.toFixed(2)})`);
}

{
  // DrawImagePoints: a 2 by 2 PNG in the box from (0, 0) to (100, 50) pixels, its three corner points given
  const png = Uint8Array.from(Buffer.from(PNG_2X2, "base64"));
  const object = pobject(5, 0, [...le32(0xdbc00001), ...le32(1), ...le32(0), ...le32(0), ...le32(0), ...le32(0), ...le32(1), ...Array.from(png)]);
  const draw = prec(0x401b, 0, [...le32(0xffffffff), ...le32(2), ...f32(0), ...f32(0), ...f32(2), ...f32(2), ...le32(3), ...f32(0), ...f32(0), ...f32(100), ...f32(0), ...f32(0), ...f32(50)]);
  const page = readEmf(emf([plusComment([...plusHeader(0), ...object, ...draw])]));
  const pic = page.pictures[0];
  check(page.pictures.length === 1 && pic?.mime === "image/png", `an EMF+ DrawImagePoints of a PNG draws it as a picture (got ${page.pictures.length})`);
  check(!!pic && near(pic.x1 - pic.x0, 100 * mm * 72 / 25.4, 0.05) && near(pic.y1 - pic.y0, 50 * mm * 72 / 25.4, 0.05), "its box is the 100 by 50 pixel destination");
}

{
  // a linear gradient brush (red to blue) fills a rectangle in bands across it: the first band red, the last blue (the fill runs past the brush's 10 units, so the far half is blue), band 8 purple
  const fill = prec(0x400a, 1, [...le32(1), ...le32(1), ...f32(0), ...f32(0), ...f32(20), ...f32(20)]);
  const page = readEmf(emf([plusComment([...plusHeader(0), ...plusLinearBrush(1, 0xffff0000, 0xff0000ff), ...fill])]));
  const first = page.paths[0]?.fill;
  const last = page.paths[page.paths.length - 1]?.fill;
  // the brush's rectangle is 10 wide and the fill 20: band 8 sits at 5 of 10, the middle of the brush
  const mid = page.paths[8]?.fill;
  check(page.paths.length === 32 && !!first && first.r > 0.9 && first.b < 0.1, `a gradient brush fills in bands from its first colour (got ${page.paths.length} bands)`);
  check(!!last && last.r < 0.1 && last.b > 0.9, `its last band is its second colour`);
  check(!!mid && mid.r > 0.3 && mid.r < 0.7 && mid.b > 0.3 && mid.b < 0.7, `band 8, at the brush's middle, is between the two (got ${mid?.r.toFixed(2)}, ${mid?.b.toFixed(2)})`);
}

{
  // a clip rectangle (replace) cuts the fill that follows it to the 50 pixel square; restored by the save, it does not
  const clip = prec(0x4032, 0x0000, [...f32(0), ...f32(0), ...f32(50), ...f32(50)]);
  const big = prec(0x400a, 0x8000, [...le32(0xffff0000), ...le32(1), ...f32(0), ...f32(0), ...f32(100), ...f32(100)]);
  const maxX = (p: ReturnType<typeof readEmf>): number => Math.max(...(p.paths[0]?.subpaths.flatMap((sp) => sp.points.map((q) => q.x)) ?? [0]));
  const inside = readEmf(emf([plusComment([...plusHeader(0), ...clip, ...big])]));
  check(inside.paths.length === 1 && maxX(inside) < 50 * mm * 72 / 25.4 + 0.1, `a clip rectangle cuts the fill to its 50 pixel square (max x ${maxX(inside).toFixed(2)} pt)`);
  const saved = readEmf(emf([plusComment([...plusHeader(0), ...prec(0x4025, 0, [...le32(7)]), ...clip, ...prec(0x4026, 0, [...le32(7)]), ...big])]));
  check(saved.paths.length === 1 && maxX(saved) > 50 * mm * 72 / 25.4 + 1, `a Restore puts the clip back out: the fill is whole (max x ${maxX(saved).toFixed(2)} pt)`);
}

{
  // a region object (a rectangle, 50 by 50 pixels) set as the clip (replace): a 100 pixel fill is cut to its 50 pixel square
  const region = pobject(4, 3, [...le32(0xdbc01002), ...le32(0), ...le32(0x10000000), ...f32(0), ...f32(0), ...f32(50), ...f32(50)]);
  const setRegion = prec(0x4034, 3, []);
  const big = prec(0x400a, 0x8000, [...le32(0xffff0000), ...le32(1), ...f32(0), ...f32(0), ...f32(100), ...f32(100)]);
  const maxX = (p: ReturnType<typeof readEmf>): number => Math.max(...(p.paths[0]?.subpaths.flatMap((sp) => sp.points.map((q) => q.x)) ?? [0]));
  const page = readEmf(emf([plusComment([...plusHeader(0), ...region, ...setRegion, ...big])]));
  check(page.paths.length === 1 && maxX(page) < 50 * mm * 72 / 25.4 + 0.1, `SETCLIPREGION with a rectangle region cuts the fill to it (max x ${maxX(page).toFixed(2)} pt)`);
  check(!(page.skipped.clips), "a region clip is applied, not counted as skipped");
}

{
  // a region made of two rectangles, combined by exclude (A minus B): a 100 pixel square minus its right half leaves the left half
  const rectNode = (x: number, y: number, w: number, h: number): number[] => [...le32(0x10000000), ...f32(x), ...f32(y), ...f32(w), ...f32(h)];
  // RegionNodeDataType: And 1, Or 2, Xor 3, Exclude 4, Complement 5
  const tree = [...le32(4), ...rectNode(0, 0, 100, 100), ...rectNode(50, 0, 100, 100)];
  const region = pobject(4, 4, [...le32(0xdbc01002), ...le32(0), ...tree]);
  const setRegion = prec(0x4034, 4, []);
  const big = prec(0x400a, 0x8000, [...le32(0xffff0000), ...le32(1), ...f32(0), ...f32(0), ...f32(100), ...f32(100)]);
  const page = readEmf(emf([plusComment([...plusHeader(0), ...region, ...setRegion, ...big])]));
  const pts = page.paths[0]?.subpaths.flatMap((sp) => sp.points) ?? [];
  const maxX = Math.max(...pts.map((q) => q.x));
  check(page.paths.length === 1 && maxX < 50 * mm * 72 / 25.4 + 0.5, `an exclude node leaves the left half of a square (max x ${maxX.toFixed(2)} pt)`);
}

{
  // the same two rectangles the other way round, combined by complement (the right child less the left): the left half again;
  // and by and (node 1): the right half of the square, from 50 to 100 pixels
  const rectNode = (x: number, y: number, w: number, h: number): number[] => [...le32(0x10000000), ...f32(x), ...f32(y), ...f32(w), ...f32(h)];
  const big = prec(0x400a, 0x8000, [...le32(0xffff0000), ...le32(1), ...f32(0), ...f32(0), ...f32(100), ...f32(100)]);
  const xsOf = (tree: number[]): number[] => {
    const region = pobject(4, 4, [...le32(0xdbc01002), ...le32(0), ...tree]);
    const page = readEmf(emf([plusComment([...plusHeader(0), ...region, ...prec(0x4034, 4, []), ...big])]));
    return page.paths[0]?.subpaths.flatMap((sp) => sp.points.map((q) => q.x)) ?? [];
  };
  const half = 50 * mm * 72 / 25.4;
  const comp = xsOf([...le32(5), ...rectNode(50, 0, 100, 100), ...rectNode(0, 0, 100, 100)]);
  check(comp.length > 0 && Math.max(...comp) < half + 0.5 && Math.min(...comp) < 0.5, `a complement node is its right child less its left: the left half (x ${Math.min(...comp).toFixed(2)} to ${Math.max(...comp).toFixed(2)} pt)`);
  const and = xsOf([...le32(1), ...rectNode(0, 0, 100, 100), ...rectNode(50, 0, 100, 100)]);
  check(and.length > 0 && Math.min(...and) > half - 0.5 && Math.max(...and) < 2 * half + 0.5, `an and node is the overlap: the right half (x ${Math.min(...and).toFixed(2)} to ${Math.max(...and).toFixed(2)} pt)`);
}

{
  // a pen with a custom end cap (an adjustable arrow 10 by 10, filled): a line 50 pixels long gets the arrow's fill and outline at its end
  const arrow = [...le32(0xdbc01002), ...le32(1), ...f32(10), ...f32(10), ...f32(0), ...le32(1), ...le32(0), ...le32(0), ...le32(0), ...f32(10), ...f32(1), ...zeros(16)];
  const cap = [...le32(arrow.length), ...arrow];
  const brushData = [...le32(0xdbc01002), ...le32(0), ...le32(0xffff0000)];
  const penData = [...le32(0xdbc01002), ...le32(1), ...le32(0x1000), ...le32(0), ...f32(4), ...cap, ...brushData];
  const penObj = pobject(2, 5, penData);
  const line = prec(0x400d, 5, [...le32(2), ...f32(0), ...f32(0), ...f32(50), ...f32(0)]);
  const page = readEmf(emf([plusComment([...plusHeader(0), ...penObj, ...line])]));
  const fillOne = page.paths.find((p) => !!p.fill);
  const tipX = Math.max(...(fillOne?.subpaths.flatMap((sp) => sp.points.map((q) => q.x)) ?? [0]));
  check(page.paths.length === 3 && !!fillOne && near(tipX, 50 * mm * 72 / 25.4, 0.5), `a custom arrow end cap adds its fill at the line's end (paths ${page.paths.length}, tip ${tipX.toFixed(2)} pt)`);
}

{
  // a path gradient brush whose boundary (a 10 pixel square at 1000, 1000) is far from the 20 pixel square it fills: tiled
  // (wrap 0) its layers repeat over the square and stay inside it; clamped (wrap 4) it paints nothing there
  const boundary = [...le32(0xdbc01002), ...le32(4), ...le32(0), ...f32(1000), ...f32(1000), ...f32(1010), ...f32(1000), ...f32(1010), ...f32(1010), ...f32(1000), ...f32(1010), 0x00, 0x01, 0x01, 0x81];
  const brushOf = (wrap: number): number[] => [...le32(0xdbc01002), ...le32(3), ...le32(1), ...le32(wrap), ...le32(0xffff0000), ...f32(1005), ...f32(1005), ...le32(1), ...le32(0xff0000ff), ...le32(boundary.length), ...boundary];
  const fill = prec(0x400a, 0, [...le32(7), ...le32(1), ...f32(0), ...f32(0), ...f32(20), ...f32(20)]);
  const tiled = readEmf(emf([plusComment([...plusHeader(0), ...pobject(1, 7, brushOf(0)), ...fill])]));
  const xs = tiled.paths.flatMap((q) => q.subpaths.flatMap((sp) => sp.points.map((pt) => pt.x)));
  const edge = 20 * mm * 72 / 25.4;
  check(tiled.paths.length > 12 && xs.every((x) => x > -0.01 && x < edge + 0.01), `a tiling path gradient repeats its layers over the square, inside it (${tiled.paths.length} layers, x ${Math.min(...xs).toFixed(2)} to ${Math.max(...xs).toFixed(2)} pt)`);
  const clamped = readEmf(emf([plusComment([...plusHeader(0), ...pobject(1, 7, brushOf(4)), ...fill])]));
  check(clamped.paths.length === 0, `a clamped path gradient paints nothing outside its boundary (${clamped.paths.length} paths)`);
}

{
  // a pen with a custom end cap drawn from its own fill path (type 0): a triangle with its tip at +y, 3 pen widths out; GDI+
  // draws a cap's +y out of the line, so on a 50 pixel line with a pen 4 wide the tip is at 62 pixels, past the line's end
  const capPath = [...le32(0xdbc01002), ...le32(3), ...le32(0), ...f32(-2), ...f32(0), ...f32(2), ...f32(0), ...f32(0), ...f32(3), 0x00, 0x01, 0x81, 0x00];
  const capData = [...le32(0xdbc01002), ...le32(0), ...le32(1), ...le32(0), ...f32(0), ...le32(0), ...le32(0), ...le32(0), ...f32(10), ...f32(1), ...zeros(16), ...le32(capPath.length), ...capPath];
  const brushData = [...le32(0xdbc01002), ...le32(0), ...le32(0xff0000ff)];
  const penData = [...le32(0xdbc01002), ...le32(1), ...le32(0x1000), ...le32(0), ...f32(4), ...le32(capData.length), ...capData, ...brushData];
  const line = prec(0x400d, 6, [...le32(2), ...f32(0), ...f32(0), ...f32(50), ...f32(0)]);
  const page = readEmf(emf([plusComment([...plusHeader(0), ...pobject(2, 6, penData), ...line])]));
  const capFill = page.paths.find((p) => !!p.fill);
  const xs = capFill?.subpaths.flatMap((sp) => sp.points.map((q) => q.x)) ?? [0];
  check(!!capFill && near(Math.max(...xs), 62 * mm * 72 / 25.4, 0.5) && near(Math.min(...xs), 50 * mm * 72 / 25.4, 0.5), `a custom cap's own path is drawn with +y out of the line: base on the end, tip past it (x ${Math.min(...xs).toFixed(2)} to ${Math.max(...xs).toFixed(2)} pt)`);
}

{
  // an EMF+ DrawImagePoints of an embedded EMF (a 100 by 100 pixel rectangle) into a 100 by 50 pixel box: the rectangle comes in at a fifth of the box's scale
  const inner = emf([brush(1, RED), select(1), rect(0, 0, 100, 100)]);
  const object = pobject(5, 0, [...le32(0xdbc01002), ...le32(2), ...le32(3), ...le32(inner.length), ...Array.from(inner)]);
  const draw = prec(0x401b, 0, [...le32(0xffffffff), ...le32(2), ...f32(0), ...f32(0), ...f32(100), ...f32(100), ...le32(3), ...f32(0), ...f32(0), ...f32(100), ...f32(0), ...f32(0), ...f32(50)]);
  const page = readEmf(emf([plusComment([...plusHeader(0), ...object, ...draw])]));
  const fillOne = page.paths.find((p) => !!p.fill);
  const w = Math.max(...(fillOne?.subpaths.flatMap((sp) => sp.points.map((q) => q.x)) ?? [0]));
  check(page.paths.length >= 1 && !!fillOne && w > 0 && w < 100 * mm * 72 / 25.4, `an embedded EMF is placed into the image's box (got fill reaching ${w.toFixed(2)} pt)`);
  check(!page.skipped["embedded metafiles"], "a placed embedded EMF is not counted as skipped");
}

{
  // a 40 by 40 PNG of four quadrants (red, green over blue, white), drawn by DrawImagePoints into the parallelogram of the
  // PLGBLT check above: its corners a (upper left), b (upper right) and c (lower left), in pixels, which are the same
  // logical points at this device's 0.72 point a pixel. Its box is 72 to 259.2 across and 504 to 648 up.
  const quadPx = new Uint8Array(40 * 40 * 3);
  for (let y = 0; y < 40; y++)
    for (let x = 0; x < 40; x++) {
      const c = y < 20 ? (x < 20 ? [255, 0, 0] : [0, 255, 0]) : x < 20 ? [0, 0, 255] : [255, 255, 255];
      quadPx.set(c, (y * 40 + x) * 3);
    }
  const quadPng = encodePng(40, 40, 3, quadPx);
  const quadObject = pobject(5, 0, [...le32(0xdbc00001), ...le32(1), ...le32(0), ...le32(0), ...le32(0), ...le32(0), ...le32(1), ...Array.from(quadPng)]);
  const turnedDraw = prec(0x401b, 0, [...le32(0xffffffff), ...le32(2), ...f32(0), ...f32(0), ...f32(40), ...f32(40), ...le32(3), ...f32(100), ...f32(100), ...f32(300), ...f32(100), ...f32(160), ...f32(300)]);
  const turned = readEmf(emf([plusComment([...plusHeader(0), ...quadObject, ...turnedDraw])]));
  const tp = turned.pictures[0];
  check(turned.pictures.length === 1 && !turned.skipped["rotated pictures"] && !!tp && tp.mime === "image/png", `an EMF+ DrawImagePoints of a PNG into a turned parallelogram is drawn, not counted (${turned.pictures.length} pictures, skipped ${JSON.stringify(turned.skipped)})`);
  check(!!tp && near(tp.x0, 72) && near(tp.x1, 259.2) && near(tp.y0, 504) && near(tp.y1, 648), `it fills the axis box of the parallelogram (got ${tp ? [tp.x0, tp.y0, tp.x1, tp.y1].map((v) => v.toFixed(2)).join(" ") : "none"})`);
  const tImg = tp ? decodePng(tp.bytes) : null;
  // a logical point maps to the redrawn picture's grid as in the PLGBLT check
  const tSample = (lx: number, ly: number): number[] => {
    if (!tp || !tImg) return [];
    const fx = (lx * 0.72 - tp.x0) / (tp.x1 - tp.x0);
    const fy = (tp.y1 - (720 - ly * 0.72)) / (tp.y1 - tp.y0);
    const x = Math.min(tImg.width - 1, Math.max(0, Math.floor(fx * tImg.width)));
    const y = Math.min(tImg.height - 1, Math.max(0, Math.floor(fy * tImg.height)));
    return Array.from(tImg.rgba.subarray(4 * (y * tImg.width + x), 4 * (y * tImg.width + x) + 4));
  };
  const tInside = (s: number, t: number): number[] => tSample(100 + s * 200 + t * 60, 100 + t * 200);
  const near8b = (q: number[], rgb: number[]): boolean => q.length === 4 && q[3] === 255 && q.slice(0, 3).every((v, i) => Math.abs(v - rgb[i]) <= 8);
  check(near8b(tInside(0.25, 0.25), [255, 0, 0]) && near8b(tInside(0.75, 0.25), [0, 255, 0]) && near8b(tInside(0.25, 0.75), [0, 0, 255]) && near8b(tInside(0.75, 0.75), [255, 255, 255]), `the quadrants land where the three points put them: red top left, green top right, blue bottom left, white bottom right (${tInside(0.25, 0.25).join(",")} ${tInside(0.75, 0.25).join(",")} ${tInside(0.25, 0.75).join(",")} ${tInside(0.75, 0.75).join(",")})`);
  check(tSample(100, 300)[3] === 0 && tSample(360, 100)[3] === 0, `the box corners outside the parallelogram are see-through (alpha ${tSample(100, 300)[3]}, ${tSample(360, 100)[3]})`);
}

{
  // an image object's data in three chunks (EMF+ Object records with the continuation bit, 0x8000): each chunk begins with
  // the object's TotalObjectSize, and the last chunk carries the bit too, as lo-TestEmfPlusDrawImagePointsWithMetafile's do.
  // Read whole, the object is the 2 by 2 PNG; its size is the sum of the chunks' payloads.
  const png = Uint8Array.from(Buffer.from(PNG_2X2, "base64"));
  const body = [...le32(0xdbc00001), ...le32(1), ...le32(0), ...le32(0), ...le32(0), ...le32(0), ...le32(1), ...Array.from(png)];
  const total = body.length;
  const cut1 = 32;
  const cut2 = 48;
  const chunk = (from: number, to: number): number[] => prec(0x4008, 0x8500, [...le32(total), ...body.slice(from, to)]);
  const chunked = [...chunk(0, cut1), ...chunk(cut1, cut2), ...chunk(cut2, body.length)];
  const draw = prec(0x401b, 0, [...le32(0xffffffff), ...le32(2), ...f32(0), ...f32(0), ...f32(2), ...f32(2), ...le32(3), ...f32(0), ...f32(0), ...f32(100), ...f32(0), ...f32(0), ...f32(50)]);
  const page = readEmf(emf([plusComment([...plusHeader(0), ...chunked, ...draw])]));
  const pic = page.pictures[0];
  check(page.pictures.length === 1 && pic?.mime === "image/png" && near(pic.x1 - pic.x0, 100 * mm * 72 / 25.4, 0.05), `three continued chunks, each with TotalObjectSize, are read as one PNG (got ${page.pictures.length} pictures, skipped ${JSON.stringify(page.skipped)})`);
  // the form [MS-EMFPLUS] also allows: the last chunk without the bit, and so without TotalObjectSize
  const last = prec(0x4008, 0x0500, body.slice(cut2));
  const plain = readEmf(emf([plusComment([...plusHeader(0), ...chunk(0, cut1), ...chunk(cut1, cut2), ...last, ...draw])]));
  check(plain.pictures.length === 1 && plain.pictures[0].mime === "image/png", `a last chunk without the continuation bit carries no TotalObjectSize and ends the object (got ${plain.pictures.length} pictures, skipped ${JSON.stringify(plain.skipped)})`);
}

{
  // an EMF+ image holding a dual metafile: the metafile's GDI rectangle is drawn, and its own EMF+ DrawImagePoints draws the
  // PNG it holds (not drawn twice: the outer file is EMF+ only, so only the embedded one's GDI and image records play)
  const png = Uint8Array.from(Buffer.from(PNG_2X2, "base64"));
  const innerObject = pobject(5, 0, [...le32(0xdbc00001), ...le32(1), ...le32(0), ...le32(0), ...le32(0), ...le32(0), ...le32(1), ...Array.from(png)]);
  const innerDraw = prec(0x401b, 0, [...le32(0xffffffff), ...le32(2), ...f32(0), ...f32(0), ...f32(2), ...f32(2), ...le32(3), ...f32(0), ...f32(0), ...f32(100), ...f32(0), ...f32(0), ...f32(50)]);
  const innerRect = rec(43, [...le32(0), ...le32(0), ...le32(1000), ...le32(1000)]);
  const inner = emf([innerRect, plusComment([...plusHeader(1), ...innerObject, ...innerDraw])]);
  const outerObject = pobject(5, 0, [...le32(0xdbc00001), ...le32(2), ...le32(4), ...le32(inner.length), ...Array.from(inner)]);
  const outerDraw = prec(0x401b, 0, [...le32(0xffffffff), ...le32(2), ...f32(0), ...f32(0), ...f32(1000), ...f32(1000), ...le32(3), ...f32(0), ...f32(0), ...f32(100), ...f32(0), ...f32(0), ...f32(100)]);
  const outer = readEmf(emf([plusComment([...plusHeader(0), ...outerObject, ...outerDraw])]));
  check(outer.paths.length >= 1 && outer.pictures.length === 1 && !outer.skipped["embedded metafiles"], `an embedded dual metafile draws its GDI rectangle and its EMF+ image (${outer.paths.length} paths, ${outer.pictures.length} pictures, skipped ${JSON.stringify(outer.skipped)})`);
}

if (failures > 0) {
  console.log(`${failures} failed`);
  process.exit(1);
}
console.log("all built checks passed");
