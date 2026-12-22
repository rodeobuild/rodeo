// The picture Archicad keeps of a drawing placed on a layout, as it last drew it (docs/formats/pln.md, "Stored picture of a placed
// drawing"). Rodeo draws the plans, sections, elevations, details and worksheets on a layout from the project's own elements;
// what it can't make from them is read from the picture: a schedule or an index (whose cells are worked out from the project; the
// table its marks make is schedules.ts's), a 3D view, a drawing of a view in another project, and a picture, PDF or DWG file
// placed on a layout. A drawing placed several times has the same picture, to the byte, in each of its places, so it is read
// once. Checked on every such picture of thirteen public samples, Archicad 25 to 30. A drawing Archicad hasn't drawn has none.
//
// The picture's object (class 4a793f7f… or 7cc2b17f…, which a drawing's settings link; placedDrawings.ts), from OBJECT_DATA:
//   03 00 00 04 03, u32 length, 01, a GUID, 01 00 01 00, u32 clips, each 02 01, u32 length and that many bytes; u32 length
//   unpacked, u32 0; then four parts, each 01, u32 length (0 for none) and that many bytes of zlib. The first part is the
//   picture; the third (an APIM view's) and the fourth (a 3D view's) aren't read: the picture is whole without them. An object
//   with no picture in it starts 03 00 00 01 00.
//
// The picture, unpacked (y upward; metres of the view: for a schedule or an index metres of paper, the table's top left at 0, 0, so
// the table is at negative y):
//   06 02, u32 length, u32, u32 sets of attributes (+10), the sets (+14), or in older ones 06 00 or 05 00, u32 0, u32 sets (+6), the
//   sets (+10); then u32 records, the records, then u32 elements shown: each 98 1c aa d1 d7 8c 60 59, 01 00 01 00, its GUID, u32
//   boxes, and each box 08 00 and four f64 (in a schedule the row of its cells, or in a turned table their column, then its
//   pictures); and a list of links, which isn't read.
//   A set: u16, u16 fills, then attributes, each a kind GUID, a u16 version, 05 02, a u32 length, its name (01 00, u32, UTF-16),
//   01 00, a u32 index (its number in this set) and its own data; in 05 00 its name comes after the GUID, 02 00 and 04 00. The pen
//   table is always the last. The first set is the picture's own, each other that of a group in it (an element's picture in a
//   schedule's cell). From the end of the index: a fill's kind is the u16 at +93 (as attributes.ts's fills) and its share the f64
//   at +101; a line type's kind is the u16 at +53 (1 solid).
//   The pens come after the pen table's own data: 01 00, u32 how many, then each 04 00, u32 (not its length), its name (01 00, u32,
//   UTF-16), u32 number, f64 weight, mm (+16 from the name's end), its colour, each byte twice (+24), its description (+34).
//   A record: a u8 type and a u16 version, then by type (H: 16 bytes, its layer among them; P: 12, u16 pen, fe ff, 01 00, u32
//   line type, u16). Those of version 1.x start with their u32 length, and so can be passed over:
//     0e  begin a group: H, three bytes, u32 clips, each 02 01, u32 length and that many bytes; four f64 box, its scale (f64:
//         0.01 for 1:100), 300 and the drawing's magnification by the look of it (f64s), five bytes, u16 the group's set of
//         attributes, its name (01 00, u32, UTF-16) and two bytes. The outermost group is the drawing; those in a schedule's
//         are the pictures in its cells, before the table's own marks and in the same coordinates
//     0f  end it: H
//     0c  text: five points (its anchor, then its box's corners from the bottom left, anticlockwise), H, 35 bytes, the text
//         (01 00, u32, UTF-16), u32 paragraphs, each 01 01, u32 length and that many bytes; then 84 bytes, with 8 more in them
//         where the u16 at +27 isn't 3 (it is at +35 then); version 6 (Archicad 30) has 23 more
//     04  fill: u32 length, then that many bytes: at +8 the length of a block at +12, at +47 its polygon (drafting.ts's
//         polygonAt); after the block H, then at +10 the background pen (geometry.ts's BACK_ constants, or a pen), at +12 its
//         pen, at +16 its background's own colour (each byte twice), at +30 its fill's index in the set
//     12  polylines: u16, u32 points, the points, u16, u32 ends, each the number of a polyline's last point; u16, H, P
//     07  line: four f64, u16, H, P
//     01  arc (centre, radius, begin and end angle), 02 circle (centre, radius), 03 ellipse (centre, radius, that over the
//         second radius, axis angle, begin and end angle): f64s, u8 1 when it runs clockwise, u16, H, P
//     0b  polyline with arcs: ten bytes, four f64 box, its polygon, 12 bytes, u16, H, P
//     06  (2.3) a picture: u32 length, 25 bytes (0 in every sample; by their place a mirror, a point and a turn), f64 width, f64
//         height, eight bytes, u32 length and that many bytes of JPEG, PNG or TIFF; then its MIME type (01 00, u8 length,
//         ASCII), six ff, 07 00, u16 bits to a pixel, u16 its width and u16 its height in pixels, and its name. Its bottom left
//         is at 0, 0. A 3D view is one of these, as Archicad drew it last
//     09  (1.2) a page of a PDF: u32 length, 01, eight bytes, four f64 box, eight bytes, u32 length and that many bytes of PDF, a
//         file of the one page
//   A paragraph: i32 justification (+8), u32 lines (+44) and the number of each one's last letter, u32 runs; a run's u8 at +30
//   is 1 where its font's names come first (three, then six bytes and a u32 count of u32s), then f64 size and u32 pen. The size
//   is about the height of the font's capitals, in the measure of the f64 at +13 of the 84 bytes, which is the width of the text's
//   box: millimetres of paper, or metres in the pictures in a schedule's cells. So the box over that width, both in one unit, is
//   how much larger the text is in the view (100 at 1:100; 5 in a DWG file's picture whose view says 1:1).

import { inflate } from "@rodeo.build/codecs";
import { JUSTIFY, polygonAt, View, type Justify, type Polygon } from "./drafting.ts";
import { BACK_NONE, BACK_OWN, BACK_WINDOW } from "./geometry.ts";
import { i32, OBJECT_DATA, u16, u32, utf16At, type ArchicadObject, type ObjectsByClass } from "./objects.ts";
import { DRAWING_PICTURE_CLASSES, type PlacedDrawing } from "./placedDrawings.ts";
import { tableOf, type ScheduleTable } from "./schedules.ts";

export interface PictureColor {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

/** A pen of a picture: its colour and its weight, mm. */
export interface PicturePen {
  readonly color: PictureColor;
  readonly weight: number;
}

/** What a picture draws, in the order it is drawn; metres of the view (of paper for a schedule or an index), y up. */
export type PictureMark =
  /** an area in one colour, see-through under 100 */
  | { readonly kind: "fill"; readonly shape: Polygon; readonly color: PictureColor; readonly opacity: number }
  /** a line through its points (x, y pairs); `line` is its line type's name, null when solid */
  | { readonly kind: "path"; readonly points: Float64Array; readonly pen: PicturePen; readonly line: string | null }
  /** centre x, y, radius, axis ratio (the second radius over the first), axis angle, begin and end angle (radians; equal angles: all round), run clockwise when `reflected` */
  | { readonly kind: "arc"; readonly arc: Float64Array; readonly reflected: boolean; readonly pen: PicturePen; readonly line: string | null }
  /** a line through a polygon's points and arcs, open */
  | { readonly kind: "curve"; readonly shape: Polygon; readonly pen: PicturePen; readonly line: string | null }
  /** a JPEG, PNG or TIFF picture in its box (x0, y0, x1, y1) */
  | { readonly kind: "image"; readonly box: Float64Array; readonly bytes: Uint8Array; readonly mime: string; readonly width: number; readonly height: number }
  /** a PDF file of one page, in its box */
  | { readonly kind: "pdf"; readonly box: Float64Array; readonly bytes: Uint8Array }
  | PictureText;

export interface PictureText {
  readonly kind: "text";
  /** its text as typed, and as broken into lines */
  readonly text: string;
  readonly lines: readonly string[];
  readonly justify: Justify;
  /** its box: the corner at the bottom left of the letters, and from there along and up it */
  readonly corner: readonly [number, number];
  readonly along: readonly [number, number];
  readonly up: readonly [number, number];
  /** its font's size, mm of the view (of paper for a schedule or an index) */
  readonly size: number;
  readonly color: PictureColor;
}

/** A drawing read from its picture. */
export interface DrawnPicture {
  /** the object that holds the picture (the first of them, for one placed more than once) */
  readonly guid: string;
  /** the name of the view, or of the file, it shows */
  readonly name: string;
  /** its view's four letters (DrawingView.kind); "" for a file */
  readonly kind: string;
  readonly marks: readonly PictureMark[];
  /** a schedule's or an index's table; null for the others, and when the marks make none (a table drawn without lines between its rows) */
  readonly table: ScheduleTable | null;
}

export interface DrawnPictures {
  readonly drawings: readonly DrawnPicture[];
  /** the drawing each placed drawing's picture shows, by the picture's GUID (PlacedDrawing.picture) */
  readonly shownBy: ReadonlyMap<string, string>;
  /** pictures that did not read */
  readonly problems: number;
}

const bytesOf = (guid: string): Uint8Array => Uint8Array.from({ length: 16 }, (_, i) => parseInt(guid.slice(2 * i, 2 * i + 2), 16));
const FILL_BYTES = bytesOf("0f4a4e6b52bc234ab0a211ab07918e26");
const LINE_BYTES = bytesOf("6ee7b99d473f6a4182d9f63a9de807e7");
const PEN_TABLE_BYTES = bytesOf("1abab22742def348ae17b16c0dccab32");
const ELEMENT_BYTES = Uint8Array.of(0x98, 0x1c, 0xaa, 0xd1, 0xd7, 0x8c, 0x60, 0x59);

const BLACK: PictureColor = { r: 0, g: 0, b: 0 };
const WHITE: PictureColor = { r: 255, g: 255, b: 255 };
const NO_PEN: PicturePen = { color: BLACK, weight: 0 };

/** A text's size is about its capitals' height; its font's is this many times it (Arial, by the boxes that are as wide as their texts). */
const FONT_SIZE = 1.371;
/** Letters under this size (mm of paper) are left out: the notes of an element drawn thousands of times smaller, a speck on paper. */
const LEAST_TEXT = 0.2;

class Unread extends Error {}
function need(ok: boolean): void {
  if (!ok) throw new Unread("a drawing's picture doesn't read");
}

const holds = (d: Uint8Array, p: number, bytes: Uint8Array): boolean => {
  for (let i = 0; i < bytes.length; i++) if (d[p + i] !== bytes[i]) return false;
  return true;
};

/** Where `bytes` next are in d[from, to), or -1. */
function find(d: Uint8Array, bytes: Uint8Array, from: number, to: number): number {
  const last = Math.min(to, d.length) - bytes.length;
  for (let p = from; p <= last; p++) if (d[p] === bytes[0] && holds(d, p, bytes)) return p;
  return -1;
}

/** The packed picture a stored picture's object holds, or null for one that holds none. */
export function packedPicture(d: Uint8Array): Uint8Array | null {
  let p = OBJECT_DATA;
  if (p + 34 > d.length || d[p] !== 3 || d[p + 3] !== 4 || d[p + 4] !== 3) return null;
  p += 26;
  if (u32(d, p) !== 0x00010001) return null;
  const clips = u32(d, p + 4);
  p += 8;
  for (let i = 0; i < clips; i++) {
    if (p + 6 > d.length || d[p] !== 2 || d[p + 1] !== 1) return null;
    p += 6 + u32(d, p + 2);
  }
  if (p + 13 > d.length || d[p + 8] !== 1) return null;
  const length = u32(d, p + 9);
  return p + 13 + length <= d.length ? d.subarray(p + 13, p + 13 + length) : null;
}

// ---- the attributes -----------------------------------------------------------------------------

interface AttributeSet {
  /** each fill's share of its pen's colour over its background (1 for all), -1 for a gradient */
  readonly fills: Map<number, number>;
  /** the line types that aren't solid, by name */
  readonly lines: Map<number, string>;
  readonly pens: Map<number, PicturePen>;
}

/** The attributes of one kind in d[from, to): each one's index and where its own data starts. */
function* attributesOf(d: Uint8Array, kind: Uint8Array, from: number, to: number): Generator<{ index: number; name: string; at: number }> {
  for (let p = find(d, kind, from, to); p >= 0; p = find(d, kind, p + 16, to)) {
    const name = utf16At(d, p + (d[p + 18] === 4 ? 20 : 24));
    need(name !== null && name.end + 6 <= to);
    yield { index: u32(d, name!.end + 2), name: name!.text, at: name!.end + 6 };
  }
}

/** The most bytes a pen table has of its own before its pens: its name (a file's, a style's) is in them. */
const PEN_TABLE_HEAD = 4096;

/** Where a pen table's pens start (01 00, how many, and the first's 04 00, a u32 and its name) from `from`, after its GUID. */
function pensAt(d: Uint8Array, from: number): number {
  for (let p = from; p < from + PEN_TABLE_HEAD && p + 20 <= d.length; p++) {
    if (d[p] !== 1 || u16(d, p) !== 1 || u16(d, p + 6) !== 4) continue;
    const pens = u32(d, p + 2);
    if (pens > 0 && pens < 1 << 16 && u16(d, p + 12) === 1 && utf16At(d, p + 12)) return p;
  }
  throw new Unread("a picture's pens aren't found");
}

function readSet(w: View, from: number): { set: AttributeSet; end: number } {
  const d = w.d;
  const table = find(d, PEN_TABLE_BYTES, from, d.length);
  need(table >= 0);
  const fills = new Map<number, number>();
  for (const f of attributesOf(d, FILL_BYTES, from, table)) {
    need(f.at + 109 <= d.length);
    const kind = u16(d, f.at + 93);
    fills.set(f.index, kind === 2 ? w.f(f.at + 101) : kind === 4 || kind === 5 ? -1 : 0);
  }
  const lines = new Map<number, string>();
  for (const l of attributesOf(d, LINE_BYTES, from, table)) if (u16(d, l.at + 53) !== 1) lines.set(l.index, l.name);
  let p = pensAt(d, table + 16);
  const pens = new Map<number, PicturePen>();
  for (let left = u32(d, p + 2), q = (p += 6); left > 0; left--, q = p) {
    need(u16(d, q) === 4);
    const name = utf16At(d, q + 6);
    need(name !== null && name.end + 34 <= d.length);
    const e = name!.end;
    const text = utf16At(d, e + 34);
    need(text !== null);
    pens.set(u32(d, e), { color: { r: d[e + 25]!, g: d[e + 27]!, b: d[e + 29]! }, weight: w.f(e + 16) });
    p = text!.end;
  }
  return { set: { fills, lines, pens }, end: p };
}

// ---- the records --------------------------------------------------------------------------------

/**
 * What a fill shows, or null for nothing (building.ts's viewFillLook, with the picture's own attributes): its pen's colour by
 * its share, over its background's.
 */
function fillLook(set: AttributeSet, d: Uint8Array, q: number): { color: PictureColor; opacity: number } | null {
  const back = u16(d, q + 10);
  const behind = back === BACK_NONE ? undefined : back === BACK_WINDOW ? WHITE : back === BACK_OWN ? { r: d[q + 17]!, g: d[q + 19]!, b: d[q + 21]! } : set.pens.get(back)?.color;
  const ink = set.pens.get(u16(d, q + 12))?.color;
  const kept = set.fills.get(u32(d, q + 30)) ?? 1;
  const share = !ink ? 0 : kept < 0 ? (behind ? 0 : 1) : kept;
  if (ink && share >= 1) return { color: ink, opacity: 100 };
  if (!behind) {
    const opacity = Math.round(100 * share);
    return ink && opacity > 0 ? { color: ink, opacity } : null;
  }
  if (!ink || !(share > 0)) return { color: behind, opacity: 100 };
  const mix = (a: number, b: number): number => Math.round(a * share + b * (1 - share));
  return { color: { r: mix(ink.r, behind.r), g: mix(ink.g, behind.g), b: mix(ink.b, behind.b) }, opacity: 100 };
}

/** A ratio that is a whole number but for the file's rounding, as that number. */
const wholeRatio = (v: number): number => (Math.abs(v - Math.round(v)) < 1e-3 * v ? Math.round(v) : v);

/** A text's record from `p` (after its type and version): the text, null for one that shows nothing, and where it ends. `scale`: the picture's. */
function readText(w: View, p: number, version: number, set: AttributeSet, scale: number): { text: PictureText | null; end: number } {
  const d = w.d;
  const words = utf16At(d, p + 131);
  need(words !== null);
  let q = words!.end;
  const paragraphs = u32(d, q);
  q += 4;
  const first = q + 6;
  for (let i = 0; i < paragraphs; i++) {
    need(q + 6 <= d.length && d[q] === 1 && d[q + 1] === 1);
    q += 6 + u32(d, q + 2);
  }
  need(q + 92 <= d.length);
  const more = u16(d, q + 27) === 3 ? 0 : 8;
  need(u16(d, q + 27 + more) === 3);
  const end = q + 84 + more + (version === 6 ? 23 : 0);
  need(end <= d.length);
  const text = words!.text;
  if (!paragraphs || !text.trim()) return { text: null, end };
  // the first paragraph's lines, and its first run's size and pen
  const count = u32(d, first + 44);
  let r = first + 48 + 4 * count;
  need(count < 1 << 16 && r + 35 <= q && u32(d, r) > 0);
  const breaks: number[] = [];
  for (let i = 0; i < count; i++) breaks.push(u32(d, first + 48 + 4 * i) + 1);
  r += 34;
  if (d[r] === 1) {
    r += 1;
    for (let i = 0; i < 3; i++) {
      const font = utf16At(d, r);
      need(font !== null && font.end <= q);
      r = font!.end;
    }
    r += 10 + 4 * u32(d, r + 6);
  } else r += 1;
  need(r + 12 <= q);
  const at = (i: number): [number, number] => [w.c(p + 16 * i), w.c(p + 16 * i + 8)];
  const corner = at(1);
  const right = at(2);
  const top = at(4);
  const along: [number, number] = [right[0] - corner[0], right[1] - corner[1]];
  // its size and its box's width are in the same measure: millimetres of paper, or metres in a schedule's cell
  const own = w.f(q + 13 + more);
  const size = w.f(r) * (own > 0 ? wholeRatio((Math.hypot(along[0], along[1]) * 1000) / own) : 1);
  need(Number.isFinite(size));
  if (!(size * scale >= LEAST_TEXT)) return { text: null, end };
  const lines: string[] = [];
  let from = 0;
  for (const to of paragraphs === 1 && breaks.length > 1 ? breaks.slice(0, -1) : []) {
    if (to <= from || to >= text.length) continue;
    lines.push(text.slice(from, to).trimEnd());
    from = to;
  }
  lines.push(text.slice(from));
  return {
    text: {
      kind: "text",
      text,
      lines,
      justify: JUSTIFY.get(i32(d, first + 8)) ?? "left",
      corner,
      along,
      up: [top[0] - corner[0], top[1] - corner[1]],
      size: size * FONT_SIZE,
      color: set.pens.get(u32(d, r + 8))?.color ?? BLACK,
    },
    end,
  };
}

/** A picture's marks, and for each the number of the record it is from (from 1), 0 for one of an element's picture in a cell. */
export interface DrawingPicture {
  readonly marks: readonly PictureMark[];
  readonly record: readonly number[];
  /** the boxes of the elements shown: x0, y0, x1, y1 each, metres, y up */
  readonly boxes: Float64Array;
}

/** The boxes of the elements a picture shows, listed at `p`, after its records; as many as read. */
function elementBoxes(w: View, p: number): Float64Array {
  const d = w.d;
  const out: number[] = [];
  let q = p + 4;
  for (let left = p + 4 <= d.length ? u32(d, p) : 0; left > 0 && q + 32 <= d.length && holds(d, q, ELEMENT_BYTES); left--) {
    let boxes = u32(d, q + 28);
    for (q += 32; boxes > 0 && q + 34 <= d.length; boxes--, q += 34) {
      const box = [2, 10, 18, 26].map((k) => w.f(q + k));
      if (box.every(Number.isFinite)) out.push(...box);
    }
  }
  return Float64Array.from(out);
}

/** A picture, unpacked. */
export function readPicture(d: Uint8Array): DrawingPicture {
  need(d.length > 18 && (d[0] === 5 || d[0] === 6) && (d[1] === 0 || d[1] === 2));
  const head = d[1] === 2 ? 10 : 6;
  const w = new View(d);
  const sets: AttributeSet[] = [];
  let p = head + 4;
  for (let k = u32(d, head); k > 0; k--) {
    const { set, end } = readSet(w, p);
    sets.push(set);
    p = end;
  }
  need(sets.length > 0);
  const marks: PictureMark[] = [];
  const record: number[] = [];
  // the set of each group the records are in, outermost first
  const groups: AttributeSet[] = [];
  let scale = 1;
  const records = u32(d, p);
  p += 4;
  let at = 0;
  const put = (mark: PictureMark): void => {
    marks.push(mark);
    record.push(groups.length < 2 ? at : 0);
  };
  while (at < records) {
    at++;
    need(p + 19 <= d.length);
    const type = d[p]!;
    const version = u16(d, p + 1);
    p += 3;
    const set = groups.at(-1) ?? sets[0]!;
    /** the pen and line type at the 12 bytes from `q`, where the record ends */
    const stroke = (q: number): { pen: PicturePen; line: string | null } => {
      need(q + 12 <= d.length);
      p = q + 12;
      return { pen: set.pens.get(u16(d, q)) ?? NO_PEN, line: set.lines.get(u32(d, q + 6)) ?? null };
    };
    const numbers = (n: number): Float64Array => Float64Array.from({ length: n }, (_, k) => w.c(p + 8 * k));
    if (type === 0x0e && version === 5) {
      let q = p + 23;
      for (let k = u32(d, p + 19); k > 0; k--) {
        need(q + 6 <= d.length && d[q] === 2 && d[q + 1] === 1);
        q += 6 + u32(d, q + 2);
      }
      need(q + 71 <= d.length);
      if (!groups.length) scale = w.f(q + 32);
      groups.push(sets[u16(d, q + 61)] ?? sets[0]!);
      const name = utf16At(d, q + 63);
      need(name !== null);
      p = name!.end + 2;
    } else if (type === 0x0f && version === 2) {
      groups.pop();
      p += 16;
    } else if (type === 0x0c && (version === 5 || version === 6)) {
      const { text, end } = readText(w, p, version, set, scale);
      if (text) put(text);
      p = end;
    } else if (type === 0x04 && version === 0x0108) {
      const end = p + 4 + u32(d, p);
      const body = p + 4;
      const q = body + 28 + u32(d, body + 8);
      need(end <= d.length && q + 34 <= end);
      const { shape } = polygonAt(w, body + 47);
      const look = fillLook(set, d, q);
      if (look) put({ kind: "fill", shape, ...look });
      p = end;
    } else if (type === 0x12 && version === 1) {
      const n = u32(d, p + 2);
      const first = p + 6;
      const ends = first + 16 * n;
      need(ends + 6 <= d.length);
      const m = u32(d, ends + 2);
      need(ends + 24 + 4 * m <= d.length);
      const { pen, line } = stroke(ends + 24 + 4 * m);
      let from = 0;
      for (let k = 0; k <= m; k++) {
        const to = k < m ? u32(d, ends + 6 + 4 * k) + 1 : n;
        need(to <= n);
        if (to - from >= 2) put({ kind: "path", points: Float64Array.from({ length: 2 * (to - from) }, (_, j) => w.c(first + 16 * from + 8 * j)), pen, line });
        from = Math.max(from, to);
      }
    } else if (type === 0x07 && version === 1) {
      need(p + 62 <= d.length);
      const points = numbers(4);
      put({ kind: "path", points, ...stroke(p + 50) });
    } else if (type === 0x01 && version === 2) {
      need(p + 71 <= d.length);
      const [x, y, r, begin, end] = numbers(5) as unknown as [number, number, number, number, number];
      put({ kind: "arc", arc: Float64Array.of(x, y, r, 1, 0, begin, end), reflected: d[p + 40] === 1, ...stroke(p + 59) });
    } else if (type === 0x02 && version === 2) {
      need(p + 55 <= d.length);
      const [x, y, r] = numbers(3) as unknown as [number, number, number];
      put({ kind: "arc", arc: Float64Array.of(x, y, r, 1, 0, 0, 0), reflected: false, ...stroke(p + 43) });
    } else if (type === 0x03 && version === 3) {
      need(p + 87 <= d.length);
      const arc = numbers(7);
      arc[3] = 1 / arc[3]!;
      put({ kind: "arc", arc, reflected: d[p + 56] === 1, ...stroke(p + 75) });
    } else if (type === 0x0b && version === 3) {
      need(p + 60 <= d.length);
      const { shape, end } = polygonAt(w, p + 42);
      put({ kind: "curve", shape, ...stroke(end + 30) });
    } else if ((type === 0x06 && version === 0x0203) || (type === 0x09 && version === 0x0102)) {
      const end = p + 4 + u32(d, p);
      const body = p + 4;
      need(end <= d.length && body + 53 <= end);
      const after = body + 53 + u32(d, body + 49);
      need(after <= end);
      const bytes = d.subarray(body + 53, after);
      if (type === 0x09) put({ kind: "pdf", box: Float64Array.from({ length: 4 }, (_, k) => w.c(body + 9 + 8 * k)), bytes });
      // one placed in the picture anywhere but at its start isn't known yet
      else if (d.subarray(body, body + 25).every((b) => b === 0)) {
        const size = after + 3 + d[after + 2]! + 10;
        need(size + 4 <= end && u16(d, after) === 1);
        put({ kind: "image", box: Float64Array.of(0, 0, w.c(body + 25), w.c(body + 33)), bytes, mime: String.fromCharCode(...d.subarray(after + 3, size - 10)), width: u16(d, size), height: u16(d, size + 2) });
      }
      p = end;
    } else if (version >> 8 > 0) p += 4 + u32(d, p);
    else need(false);
  }
  need(p <= d.length);
  return { marks, record, boxes: elementBoxes(w, p) };
}

// ---- the drawings -------------------------------------------------------------------------------

/** The kinds of view whose picture is a table. */
const TABLES: ReadonlySet<string> = new Set(["IESV", "TOCV"]);

/** Whether two marks are one picture, or one PDF page, in one box. */
function sameFile(a: PictureMark, b: PictureMark): boolean {
  if (!("bytes" in a) || !("bytes" in b) || a.kind !== b.kind || a.bytes.length !== b.bytes.length) return false;
  return a.box.every((v, k) => v === b.box[k]) && holds(a.bytes, 0, b.bytes);
}

/** The kinds of view Rodeo draws from the project's own elements, when the project holds the database they show. */
const OWN_KINDS: ReadonlySet<string> = new Set(["STOR", "SECT", "ELEV", "INTE", "DEDR", "DRAF", "DF3D"]);

/**
 * The drawings `placed` on the layouts that only their pictures show, each once, with its picture's marks, and its table where it is a
 * schedule or an index.
 */
export function readDrawingPictures(objects: ObjectsByClass, placed: readonly PlacedDrawing[]): DrawnPictures {
  const drawings: DrawnPicture[] = [];
  const shownBy = new Map<string, string>();
  let problems = 0;
  const wanted = placed.filter((p) => p.picture && !(p.view && OWN_KINDS.has(p.view.kind)));
  if (!wanted.length) return { drawings, shownBy, problems };
  const pictures = new Map<string, ArchicadObject>();
  for (const cls of DRAWING_PICTURE_CLASSES) for (const o of objects.get(cls) ?? []) pictures.set(o.guid, o);
  // the pictures read, packed, each with its drawing: one placed again has the same bytes
  const read: { packed: Uint8Array; guid: string }[] = [];
  for (const p of wanted) {
    const guid = p.picture!;
    const object = pictures.get(guid);
    if (!object || shownBy.has(guid)) continue;
    const packed = packedPicture(object.data);
    if (!packed) continue;
    const same = read.find((r) => r.packed.length === packed.length && holds(r.packed, 0, packed));
    if (same) {
      shownBy.set(guid, same.guid);
      continue;
    }
    try {
      const picture = readPicture(inflate(packed));
      const kind = p.view?.kind ?? "";
      // one file placed twice has two pictures that differ in a number or a name that isn't drawn
      const [alone] = picture.marks.length === 1 ? picture.marks : [];
      const twin = alone && drawings.find((s) => !s.kind && !kind && s.marks.length === 1 && sameFile(s.marks[0]!, alone));
      if (twin) {
        shownBy.set(guid, twin.guid);
        continue;
      }
      drawings.push({ guid, name: p.view?.name || p.name || p.file || "", kind, marks: picture.marks, table: TABLES.has(kind) ? tableOf(picture) : null });
      shownBy.set(guid, guid);
      read.push({ packed, guid });
    } catch {
      problems++;
    }
  }
  return { drawings, shownBy, problems };
}
