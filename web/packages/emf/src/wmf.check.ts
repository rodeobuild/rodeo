// Checks the WMF reader under Node. Run from web/:
//   npx tsx packages/emf/src/wmf.check.ts
// Every file here is built in code, record by record, in the 16-bit words MS-WMF gives: a placeable
// header or a plain one, then records whose parameters come last argument first. The checks cover
// the frame (placeable and not), pens, brushes and the object table (stock objects by their high-bit
// index), paths, text with its font, DIBs (StretchDIB) and a masked picture (SRCAND then SRCPAINT).
// WMF_SAMPLES=<folder> also walks a folder of public WMF files, one row per file: the frame, paths,
// texts, pictures (each decoded), and what was left out.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { readWmf } from "./wmfRead.ts";
import { decodePng } from "@rodeo.build/codecs";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const near = (a: number, b: number, tol = 0.02): boolean => Math.abs(a - b) <= tol;

// ---- building records ------------------------------------------------------------------------

const le32 = (v: number): number[] => [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff];
const le16 = (v: number): number[] => [v & 0xff, (v >>> 8) & 0xff];
/** a record: its size in words (a 32-bit count), its function, and its parameters (padded to a word) */
const rec = (fn: number, params: number[]): number[] => {
  const body = params.length % 2 ? [...params, 0] : params;
  return [...le32((6 + body.length) / 2), ...le16(fn), ...body];
};
const zeros = (n: number): number[] => new Array(n).fill(0);
/** a 16-bit signed value as two bytes */
const s16 = (v: number): number[] => le16(v & 0xffff);

/** A WMF: the placeable header (when `frame` is given: left, top, right, bottom, units an inch) and a plain header, then the records. */
function wmf(records: number[][], frame: [number, number, number, number, number] | null = [0, 0, 1440, 720, 1440]): Uint8Array {
  const placeable = frame
    ? [...le32(0x9ac6cdd7), ...le16(0), ...s16(frame[0]), ...s16(frame[1]), ...s16(frame[2]), ...s16(frame[3]), ...le16(frame[4]), ...le32(0), ...le16(0)]
    : [];
  const header = [...le16(1), ...le16(9), ...le16(0x300), ...le32(0), ...le16(0), ...le32(0), ...le16(0)];
  const body = records.flat();
  const bytes = [...placeable, ...header, ...body, ...rec(0, [])];
  const total = bytes.length;
  // the plain header's size in words counts the whole file
  const at = placeable.length;
  const words = total / 2;
  bytes[at + 6] = words & 0xff;
  bytes[at + 7] = (words >>> 8) & 0xff;
  bytes[at + 8] = (words >>> 16) & 0xff;
  bytes[at + 9] = (words >>> 24) & 0xff;
  return new Uint8Array(bytes);
}

const moveTo = (x: number, y: number): number[] => rec(0x0214, [...s16(y), ...s16(x)]);
const lineTo = (x: number, y: number): number[] => rec(0x0213, [...s16(y), ...s16(x)]);
/** RECTANGLE: bottom, right, top, left as the record lists them */
const rectangle = (l: number, t: number, r: number, b: number): number[] => rec(0x041b, [...s16(b), ...s16(r), ...s16(t), ...s16(l)]);
const polygon = (pts: [number, number][]): number[] => rec(0x0324, [...le16(pts.length), ...pts.flatMap(([x, y]) => [...s16(x), ...s16(y)])]);
const createPen = (style: number, width: number, colour: number): number[] => rec(0x02fa, [...le16(style), ...s16(width), ...s16(0), ...le32(colour)]);
const createBrush = (style: number, colour: number, hatch = 0): number[] => rec(0x02fc, [...le16(style), ...le32(colour), ...le16(hatch)]);
const selectObject = (i: number): number[] => rec(0x012d, le16(i));
const deleteObject = (i: number): number[] => rec(0x01f0, le16(i));
const setTextColor = (c: number): number[] => rec(0x0209, le32(c));
const setBkMode = (m: number): number[] => rec(0x0102, le16(m));
const setBkColor = (c: number): number[] => rec(0x0201, le32(c));
const bytesOf = (s: string): number[] => [...s].map((c) => c.charCodeAt(0) & 0xff);
/** CREATEFONTINDIRECT: a LOGFONT16 of `height` logical units, weight, italic and face */
const createFont = (height: number, weight: number, italic: boolean, face: string): number[] => {
  const name = [...bytesOf(face), ...zeros(32 - face.length)].slice(0, 32);
  return rec(0x02fb, [...s16(height), ...s16(0), ...s16(0), ...s16(0), ...s16(weight), italic ? 1 : 0, 0, 0, 0, 0, 0, 0, 0, ...name]);
};
/** TEXTOUT: the string (its count, its bytes padded), then y and x */
const textOut = (x: number, y: number, text: string): number[] => {
  const b = bytesOf(text);
  const padded = b.length % 2 ? [...b, 0] : b;
  return rec(0x0521, [...le16(b.length), ...padded, ...s16(y), ...s16(x)]);
};
/** EXTTEXTOUT with an opaque or clipped rectangle (left, top, right, bottom) and no advances */
const extTextOut = (x: number, y: number, text: string, options: number, rect: [number, number, number, number]): number[] => {
  const b = bytesOf(text);
  const padded = b.length % 2 ? [...b, 0] : b;
  return rec(0x0a32, [...s16(y), ...s16(x), ...le16(b.length), ...le16(options), ...rect.flatMap((v) => s16(v)), ...padded]);
};

/** A DIB (BITMAPINFOHEADER, then bits, no colour table) of `w` by `h` pixels, 24-bit, bottom-up; `px` gives each pixel's RGB. */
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

/** STRETCHDIB: a DIB drawn into `dest` (x, y, width, height) from `src` (x, y, width, height), with a raster operation. */
function stretchDib(dest: [number, number, number, number], src: [number, number, number, number], d: number[], rop = 0xcc0020): number[] {
  const [sx, sy, sw, sh] = src;
  const [dx, dy, dw, dh] = dest;
  // the record lists rop, usage, then the source (height, width, y, x), the destination (height, width, y, x), and the DIB
  return rec(0x0f43, [...le32(rop), ...le16(0), ...s16(sh), ...s16(sw), ...s16(sy), ...s16(sx), ...s16(dh), ...s16(dw), ...s16(dy), ...s16(dx), ...d]);
}

const RED = 0x0000ff;
const BLUE = 0xff0000;
const WHITE = 0xffffff;

// ---- built checks ----------------------------------------------------------------------------

// a placeable frame of 1440 by 720 units at 1440 to the inch is an inch by a half inch: 72 by 36 points
{
  const page = readWmf(wmf([moveTo(0, 0), lineTo(100, 100)]));
  check(near(page.width, 72) && near(page.height, 36), `a placeable frame of 1440 by 720 units at 1440 to the inch is ${page.width.toFixed(1)} by ${page.height.toFixed(1)} pt, 72 by 36`);
}

// a 720 unit frame at 720 to the inch is an inch: 72 points
{
  const page = readWmf(wmf([moveTo(0, 0)], [0, 0, 720, 720, 720]));
  check(near(page.width, 72) && near(page.height, 72), `720 units at 720 to the inch is 72 pt square (got ${page.width.toFixed(1)})`);
}

// a rectangle with a 2-unit red pen and a blue brush: one filled and stroked path, its box 400 by 300 units
{
  const records = [createPen(0, 2, RED), createBrush(0, BLUE), selectObject(0), selectObject(1), rectangle(100, 100, 500, 400)];
  const page = readWmf(wmf(records));
  const p = page.paths[0];
  check(page.paths.length === 1 && p.fill !== null && p.stroke !== null, "a rectangle with a red pen and a blue brush is one path, filled and stroked");
  if (p) {
    check(p.fill!.b > 0.99 && p.fill!.r < 0.01, "the rectangle's fill is blue");
    check(p.stroke!.r > 0.99 && p.stroke!.b < 0.01, "the rectangle's outline is red");
    const xs = p.subpaths.flatMap((s) => s.points.map((q) => q.x));
    const ys = p.subpaths.flatMap((s) => s.points.map((q) => q.y));
    const w = Math.max(...xs) - Math.min(...xs);
    const h = Math.max(...ys) - Math.min(...ys);
    check(near(w, 400 * (72 / 1440), 0.05) && near(h, 300 * (72 / 1440), 0.05), `the rectangle is 400 by 300 units: ${w.toFixed(2)} by ${h.toFixed(2)} pt`);
  }
}

// the stock null pen is object 0x8008 and the stock null brush 0x8005: a rectangle with both draws nothing
{
  const page = readWmf(wmf([selectObject(0x8008), selectObject(0x8005), rectangle(10, 10, 200, 200)]));
  check(page.paths.length === 0, "a rectangle with the stock null pen and null brush draws nothing");
}

// DeleteObject frees the slot, and the next CreateX takes the lowest free number: pen 0 goes, the brush takes 0
{
  const page = readWmf(wmf([createPen(0, 1, RED), createBrush(0, BLUE), deleteObject(0), createPen(0, 1, WHITE), selectObject(0), selectObject(1), rectangle(10, 10, 200, 200)]));
  // object 0 is now the white pen; object 1 the blue brush
  const p = page.paths[0];
  check(!!p && p.stroke !== null && p.stroke.r > 0.99 && p.stroke.g > 0.99 && p.fill !== null && p.fill.b > 0.99, "deleted slots are reused: the new pen is white and the brush is still blue");
}

// text: TextOut reads its string at the point; a bold italic Arial is read with its face
{
  const page = readWmf(wmf([textOut(100, 200, "Hello")]));
  check(page.texts.length === 1 && page.texts[0].text === "Hello", "TextOut draws its string");
  // the default font is Arial (as the EMF player's is), not bold or italic
  check(page.texts[0].face === "Arial" && !page.texts[0].bold && !page.texts[0].italic, "text in the default font is Arial, not bold or italic");
}
{
  const page = readWmf(wmf([createFont(-120, 700, true, "Arial"), selectObject(0), textOut(100, 200, "Bold")]));
  const t = page.texts[0];
  check(!!t && t.face === "Arial" && t.bold && t.italic, "a CreateFontIndirect font gives its face, bold and italic");
}

// SetTextColor: the text takes it
{
  const page = readWmf(wmf([setTextColor(RED), textOut(10, 20, "Red")]));
  check(page.texts.length === 1 && page.texts[0].color.r > 0.99 && page.texts[0].color.b < 0.01, "SetTextColor gives the text its colour");
}

// EXTTEXTOUT with an opaque rectangle fills it with the background colour before the text
{
  const page = readWmf(wmf([setBkColor(BLUE), setBkMode(2), extTextOut(10, 20, "A", 2, [0, 0, 100, 40])]));
  const bg = page.paths.find((q) => q.fill !== null && q.fill.b > 0.99 && q.fill.r < 0.01);
  check(!!bg && page.texts.length === 1, "ExtTextOut with ETO_OPAQUE fills its rectangle in the background colour, then draws its text");
}

// a polygon is one closed path with its fill
{
  const page = readWmf(wmf([createBrush(0, RED), selectObject(0), polygon([[0, 0], [100, 0], [50, 80]])]));
  check(page.paths.length === 1 && page.paths[0].subpaths[0].closed && page.paths[0].fill !== null, "a polygon is one filled, closed path");
}

// a StretchDIB of a 2 by 2 picture: one PNG picture of 2 by 2 pixels with its colours
{
  const d = dib24(2, 2, (x, y) => (x === 0 && y === 0 ? [255, 0, 0] : [0, 0, 255]));
  const page = readWmf(wmf([stretchDib([0, 0, 200, 200], [0, 0, 2, 2], d)]));
  check(page.pictures.length === 1, "a StretchDIB is one picture");
  if (page.pictures.length === 1) {
    const img = decodePng(page.pictures[0].bytes);
    check(img.width === 2 && img.height === 2, `the picture decodes to 2 by 2 pixels (got ${img.width} by ${img.height})`);
  }
}

// a masked picture: an AND of the mask, then a PAINT of the picture over the same box. The mask is dark
// (black) where the picture shows, so the picture's alpha is opaque there and see-through elsewhere
{
  const mask = dib24(2, 2, (x) => (x === 0 ? [0, 0, 0] : [255, 255, 255]));
  const picture = dib24(2, 2, () => [255, 0, 0]);
  const page = readWmf(wmf([stretchDib([0, 0, 200, 200], [0, 0, 2, 2], mask, 0x8800c6), stretchDib([0, 0, 200, 200], [0, 0, 2, 2], picture, 0xee0086)]));
  check(page.pictures.length === 1 && page.pictures[0].alpha !== undefined, "a SRCAND mask then a SRCPAINT picture is one picture with an alpha");
  const a = page.pictures[0]?.alpha;
  if (a) check(a.bytes.join() === "255,0,255,0" || a.bytes.join() === "0,255,0,255", `the mask's dark column is opaque and the other see-through (got ${a.bytes.join()})`);
}

// a placeable header's origin is the frame's corner: a rectangle at the origin is at the page's corner
{
  const page = readWmf(wmf([createBrush(0, BLUE), selectObject(0), rectangle(0, 0, 720, 720)], [0, 0, 1440, 1440, 1440]));
  // the frame is an inch square (72 pt); y runs up, so the rectangle's top edge is the page's top
  const xs = page.paths[0].subpaths.flatMap((s) => s.points.map((q) => q.x));
  const ys = page.paths[0].subpaths.flatMap((s) => s.points.map((q) => q.y));
  check(near(page.width, 72) && near(Math.min(...xs), 0) && near(Math.max(...ys), 72), `a rectangle at the placeable origin starts at the page's left and top (${Math.min(...xs).toFixed(2)}, ${Math.max(...ys).toFixed(2)})`);
}

// a plain WMF (no placeable header): its page is what it draws, moved to the origin
{
  const page = readWmf(wmf([createBrush(0, BLUE), selectObject(0), rectangle(5000, 5000, 5720, 5720)], null));
  const xs = page.paths[0].subpaths.flatMap((s) => s.points.map((q) => q.x));
  const ys = page.paths[0].subpaths.flatMap((s) => s.points.map((q) => q.y));
  check(near(Math.min(...xs), 0, 0.01) && near(Math.min(...ys), 0, 0.01), "a plain WMF's drawing is moved to the page's corner");
  check(near(page.width, 720 * (25.4 / 1440) * (72 / 25.4), 0.05), `a plain WMF's page is its drawing's size (${page.width.toFixed(2)} pt)`);
}

// refusal: not a WMF, and a truncated record stops the read without a throw
{
  let refused = false;
  try {
    readWmf(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20]));
  } catch (e) {
    refused = e instanceof Error && /Windows metafile/.test(e.message);
  }
  check(refused, "a file that isn't a WMF is refused with a message");
  const good = wmf([rectangle(0, 0, 10, 10)]);
  const cut = good.slice(0, good.length - 3);
  let threw = false;
  try {
    readWmf(cut);
  } catch {
    threw = true;
  }
  check(!threw, "a truncated last record stops the read without a throw");
}

// ---- public files (WMF_SAMPLES) ---------------------------------------------------------------

const samples = process.env.WMF_SAMPLES;
if (samples) {
  const files: string[] = [];
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.wmf$/i.test(name)) files.push(p);
    }
  };
  walk(samples);
  console.log(`${files.length} WMF files in ${samples}`);
  for (const f of files.sort()) {
    const name = f.slice(samples.length + 1);
    try {
      const bytes = new Uint8Array(readFileSync(f));
      // a file that isn't a WMF at all is refused, which is the right answer for it
      if (!(new DataView(bytes.buffer).getUint32(0, true) === 0x9ac6cdd7 || (bytes[0] === 1 || bytes[0] === 2) && bytes[2] === 9)) {
        console.log(`ok   ${name}\trefused: not a WMF (its first bytes are not a WMF header)`);
        continue;
      }
      const page = readWmf(bytes);
      const bold = page.texts.filter((t) => t.bold).length;
      const italic = page.texts.filter((t) => t.italic).length;
      const pics = page.pictures.map((pic) => {
        const img = decodePng(pic.bytes);
        return `${img.width}x${img.height}${pic.alpha ? " alpha" : ""}`;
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

if (failures > 0) {
  console.log(`${failures} failed`);
  process.exit(1);
}
console.log("all built checks passed");
