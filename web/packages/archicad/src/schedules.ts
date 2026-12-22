// The interactive schedules Archicad places on its layouts (docs/formats/pln.md, "Schedule"). A schedule's cells are worked
// out from the elements, by criteria and columns its definition holds; what the file keeps of them is the picture of the
// table as Archicad last drew it, one for each drawing placed on a layout. That picture is read here: its marks (fills, lines,
// arcs and texts, the elements drawn in its cells among them) and the table they make (columns, rows and texts). A schedule
// placed several times has the same picture, to the byte, in each of its drawings, so it is read once. Checked on the 60
// placed schedules of seven public samples, Archicad 27 to 30. A schedule on no layout, or one Archicad hasn't drawn, has none.
//
// The picture's object (class 4a793f7f… or 7cc2b17f…, which a drawing's settings link; placedDrawings.ts), from OBJECT_DATA:
//   03 00 00 04 03, u32 length, 01, a GUID, 01 00 01 00, u32 clips, each 02 01, u32 length and that many bytes; u32 length
//   unpacked, u32 0; then parts, each 01, u32 length and that many bytes of zlib. The first part is the picture; an object
//   with no picture in it starts 03 00 00 01 00.
//
// The picture, unpacked (metres of paper, the table's top left at 0, 0 and y upward, so the table is at negative y):
//   06 02, u32 length, u32 0, u32 sets of attributes (+10), the sets (+14), u32 records, the records, then u32 elements shown:
//   each 98 1c aa d1 d7 8c 60 59, 01 00 01 00, its GUID, u32 boxes, and each box 08 00 and four f64 (the row of its cells, or in a
//   turned table their column, then its pictures); and a list of links, which isn't read.
//   A set: u16, u16 fills, then attributes, each a kind GUID, a u16 version, 05 02, a u32 length, its name (01 00, u32, UTF-16),
//   01 00, a u32 index (its number in this set) and its own data. The pen table is always the last. The first set is the
//   table's own, each other that of an element's picture. From the end of the index: a fill's kind is the u16 at +93 (as
//   attributes.ts's fills) and its share the f64 at +101; a line type's kind is the u16 at +53 (1 solid).
//   A pen: 04 00 98 00 00 00 01 00, u32, u32 number (+12), f64 weight, mm (+28), its colour, each byte twice (+36), its name (+46).
//   A record: a u8 type and a u16 version, then by type (H: 16 bytes, its layer among them; P: 12, u16 pen, fe ff, 01 00, u32
//   line type, u16):
//     0e  begin a group: H, three bytes, u32 clips, each 02 01, u32 length and that many bytes; four f64 box, three f64, 15
//         bytes, the group's set of attributes the u16 at +5 of them. The outermost group is the table, those in it the
//         pictures in its cells, before the table's own marks and in the same coordinates
//     0f  end it: H
//     0c  text: five points (its anchor, then its box's corners from the bottom left, anticlockwise), H, 35 bytes, the text
//         (01 00, u32, UTF-16), u32 paragraphs, each 01 01, u32 length and that many bytes; then 84 bytes, with 8 more in them
//         where the u8 at +12 is 1; version 6 (Archicad 30) has 23 more
//     04  fill: u32 length, then that many bytes: at +8 the length of a block at +12, at +47 its polygon (drafting.ts's
//         polygonAt); after the block H, then at +10 the background pen (geometry.ts's BACK_ constants, or a pen), at +12 its
//         pen, at +16 its background's own colour (each byte twice), at +30 its fill's index in the set
//     12  polylines: u16, u32 points, the points, u16, u32 ends, each the number of a polyline's last point; u16, H, P
//     07  line: four f64, u16, H, P
//     01  arc (centre, radius, begin and end angle), 02 circle (centre, radius), 03 ellipse (centre, radius, that over the
//         second radius, axis angle, begin and end angle): f64s, u8 1 when it runs clockwise, u16, H, P
//   A paragraph: i32 justification (+8), u32 lines (+44) and the number of each one's last letter, u32 runs; a run's u8 at +30
//   is 1 where its font's names come first (three, then six bytes and a u32 count of u32s), then f64 size and u32 pen. Sizes are
//   millimetres in the table's own texts and metres in the pictures', and about the height of the font's capitals.
//
// A schedule too long for its layout is drawn in parts 2 mm apart, each with the title and headings again: one with an element to
// a row in parts beside each other, one with an element to a column (a turned table) in parts below each other. The table read
// here is whole again, as the schedule is.

import { inflate } from "@rodeo.build/codecs";
import { JUSTIFY, polygonAt, View, type Justify, type Polygon } from "./drafting.ts";
import { BACK_NONE, BACK_OWN, BACK_WINDOW } from "./geometry.ts";
import { i32, OBJECT_DATA, u16, u32, utf16At, type ArchicadObject, type ObjectsByClass } from "./objects.ts";
import { DRAWING_PICTURE_CLASSES, type PlacedDrawing } from "./placedDrawings.ts";

export interface ScheduleColor {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

/** A pen of a picture: its colour and its weight, mm. */
export interface SchedulePen {
  readonly color: ScheduleColor;
  readonly weight: number;
}

/** What a picture draws, in the order it is drawn; metres of paper from the table's top left, y up. */
export type ScheduleMark =
  /** an area in one colour, see-through under 100 */
  | { readonly kind: "fill"; readonly shape: Polygon; readonly color: ScheduleColor; readonly opacity: number }
  /** a line through its points (x, y pairs); `line` is its line type's name, null when solid */
  | { readonly kind: "path"; readonly points: Float64Array; readonly pen: SchedulePen; readonly line: string | null }
  /** centre x, y, radius, axis ratio (the second radius over the first), axis angle, begin and end angle (radians; equal angles: all round), run clockwise when `reflected` */
  | { readonly kind: "arc"; readonly arc: Float64Array; readonly reflected: boolean; readonly pen: SchedulePen; readonly line: string | null }
  | ScheduleText;

export interface ScheduleText {
  readonly kind: "text";
  /** its text as typed, and as broken into lines */
  readonly text: string;
  readonly lines: readonly string[];
  readonly justify: Justify;
  /** its box: the corner at the bottom left of the letters, and from there along and up it */
  readonly corner: readonly [number, number];
  readonly along: readonly [number, number];
  readonly up: readonly [number, number];
  /** its font's size, mm of paper */
  readonly size: number;
  readonly color: ScheduleColor;
}

export interface ScheduleCell {
  readonly text: string;
  readonly justify: Justify;
}

/** A schedule's table: its columns' widths and rows' heights (mm of paper), its cells by row, null where there is no text. */
export interface ScheduleTable {
  readonly widths: readonly number[];
  readonly heights: readonly number[];
  readonly rows: readonly (readonly (ScheduleCell | null)[])[];
  /** the cells that span several, 0-based: first row and column, last row and column; the text is in the first */
  readonly merges: readonly (readonly [number, number, number, number])[];
}

export interface ArchicadSchedule {
  /** the object that holds its picture (the first of them, for one placed more than once) */
  readonly guid: string;
  readonly name: string;
  readonly marks: readonly ScheduleMark[];
  /** null when its marks make none (a table drawn without lines between its rows) */
  readonly table: ScheduleTable | null;
}

export interface Schedules {
  readonly schedules: readonly ArchicadSchedule[];
  /** the schedule each placed drawing's picture shows, by the picture's GUID (PlacedDrawing.picture) */
  readonly shownBy: ReadonlyMap<string, string>;
  /** pictures that did not read */
  readonly problems: number;
}

const bytesOf = (guid: string): Uint8Array => Uint8Array.from({ length: 16 }, (_, i) => parseInt(guid.slice(2 * i, 2 * i + 2), 16));
const FILL_BYTES = bytesOf("0f4a4e6b52bc234ab0a211ab07918e26");
const LINE_BYTES = bytesOf("6ee7b99d473f6a4182d9f63a9de807e7");
const PEN_TABLE_BYTES = bytesOf("1abab22742def348ae17b16c0dccab32");
const PEN_START = Uint8Array.of(4, 0, 0x98, 0, 0, 0, 1, 0);
const ELEMENT_BYTES = Uint8Array.of(0x98, 0x1c, 0xaa, 0xd1, 0xd7, 0x8c, 0x60, 0x59);

const BLACK: ScheduleColor = { r: 0, g: 0, b: 0 };
const WHITE: ScheduleColor = { r: 255, g: 255, b: 255 };
const NO_PEN: SchedulePen = { color: BLACK, weight: 0 };

/** A text's size is about its capitals' height; its font's is this many times it (Arial, by the boxes that are as wide as their texts). */
const FONT_SIZE = 1.371;
/** Letters under this size (mm) are left out: the notes of an element drawn thousands of times smaller, a speck on paper. */
const LEAST_TEXT = 0.2;

class Unread extends Error {}
function need(ok: boolean): void {
  if (!ok) throw new Unread("a schedule's picture doesn't read");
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
  readonly pens: Map<number, SchedulePen>;
}

/** The attributes of one kind in d[from, to): each one's index and where its own data starts. */
function* attributesOf(d: Uint8Array, kind: Uint8Array, from: number, to: number): Generator<{ index: number; name: string; at: number }> {
  for (let p = find(d, kind, from, to); p >= 0; p = find(d, kind, p + 16, to)) {
    const name = utf16At(d, p + 24);
    need(name !== null && name.end + 6 <= to);
    yield { index: u32(d, name!.end + 2), name: name!.text, at: name!.end + 6 };
  }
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
  const after = table + 24 + u32(d, table + 20);
  let p = find(d, PEN_START, after, after + 80);
  need(p >= 0);
  const pens = new Map<number, SchedulePen>();
  while (p + 46 <= d.length && holds(d, p, PEN_START)) {
    const name = utf16At(d, p + 46);
    need(name !== null);
    pens.set(u32(d, p + 12), { color: { r: d[p + 37]!, g: d[p + 39]!, b: d[p + 41]! }, weight: w.f(p + 28) });
    p = name!.end;
  }
  return { set: { fills, lines, pens }, end: p };
}

// ---- the records --------------------------------------------------------------------------------

/**
 * What a fill shows, or null for nothing (building.ts's viewFillLook, with the picture's own attributes): its pen's colour by
 * its share, over its background's.
 */
function fillLook(set: AttributeSet, d: Uint8Array, q: number): { color: ScheduleColor; opacity: number } | null {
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

/** A text's record from `p` (after its type and version): the text, null for one that shows nothing, and where it ends. */
function readText(w: View, p: number, version: number, set: AttributeSet, nested: boolean): { text: ScheduleText | null; end: number } {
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
  need(q + 84 <= d.length);
  const end = q + 84 + (d[q + 12] === 1 ? 8 : 0) + (version === 6 ? 23 : 0);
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
  const size = w.f(r) * (nested ? 1000 : 1);
  need(Number.isFinite(size));
  const at = (i: number): [number, number] => [w.c(p + 16 * i), w.c(p + 16 * i + 8)];
  const corner = at(1);
  const right = at(2);
  const top = at(4);
  if (!(size >= LEAST_TEXT)) return { text: null, end };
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
      along: [right[0] - corner[0], right[1] - corner[1]],
      up: [top[0] - corner[0], top[1] - corner[1]],
      size: size * FONT_SIZE,
      color: set.pens.get(u32(d, r + 8))?.color ?? BLACK,
    },
    end,
  };
}

/** A picture's marks, and for each the number of the record it is from (from 1), 0 for one of an element's picture in a cell. */
export interface SchedulePicture {
  readonly marks: readonly ScheduleMark[];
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

/** The picture of a schedule, unpacked. */
export function readSchedulePicture(d: Uint8Array): SchedulePicture {
  need(d.length > 18 && d[0] === 6 && d[1] === 2);
  const w = new View(d);
  const sets: AttributeSet[] = [];
  let p = 14;
  for (let k = u32(d, 10); k > 0; k--) {
    const { set, end } = readSet(w, p);
    sets.push(set);
    p = end;
  }
  need(sets.length > 0);
  const marks: ScheduleMark[] = [];
  const record: number[] = [];
  // the set of each group the records are in, outermost first
  const groups: AttributeSet[] = [];
  const records = u32(d, p);
  p += 4;
  let at = 0;
  const put = (mark: ScheduleMark): void => {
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
    const stroke = (q: number): { pen: SchedulePen; line: string | null } => {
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
      groups.push(sets[u16(d, q + 61)] ?? sets[0]!);
      p = q + 71;
    } else if (type === 0x0f && version === 2) {
      groups.pop();
      p += 16;
    } else if (type === 0x0c && (version === 5 || version === 6)) {
      const { text, end } = readText(w, p, version, set, groups.length > 1);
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
    } else if (version >> 8 === 1) p += 4 + u32(d, p);
    else need(false);
  }
  need(p <= d.length);
  return { marks, record, boxes: elementBoxes(w, p) };
}

// ---- the table ----------------------------------------------------------------------------------

/** Edges closer than this (metres) are one: a hundredth of a millimetre and the file's rounding. */
const SAME_EDGE = 2e-5;
/** A cell's text stands this far in from the cell's sides (metres), its box as wide as what is left… */
const CELL_INSET = 0.001;
/** …to within this; one with neither side there, or only its first (wider than its cell), spans the columns no line parts. */
const INSET_SLACK = 1e-4;
/** Lines drawn in a smaller box than this (metres) are a mark in a cell (a check mark and its box), not the table's. */
const LEAST_RULING = 0.02;
/** The parts of a table too long for its layout stand this far apart (metres), to within INSET_SLACK. */
const PART_GAP = 0.002;

/** The values in order, each once (SAME_EDGE). */
function edges(values: number[]): number[] {
  const sorted = [...values].sort((a, b) => a - b);
  const out: number[] = [];
  for (const v of sorted) if (!out.length || v - out[out.length - 1]! > SAME_EDGE) out.push(v);
  return out;
}

/** The number of the edge nearest `v`. */
function nearest(list: readonly number[], v: number): number {
  let best = 0;
  for (let i = 1; i < list.length; i++) if (Math.abs(list[i]! - v) < Math.abs(list[best]! - v)) best = i;
  return best;
}

/** The space between two edges that `v` is in (the one after an edge it is on), or -1. */
function between(list: readonly number[], v: number): number {
  for (let i = 0; i + 1 < list.length; i++) if (v >= list[i]! && v < list[i + 1]!) return i;
  return -1;
}

/** Marks each place of a grid `across` by `down` whose edge a ruling runs along: `lines` are the edges it can stand on, `spaces` those it runs past. */
function walls(rulings: readonly Ruling[], lines: readonly number[], spaces: readonly number[]): Uint8Array {
  const across = lines.length;
  const out = new Uint8Array(across * Math.max(0, spaces.length - 1));
  for (const r of rulings) {
    const edge = nearest(lines, r.at);
    for (let k = 0; k + 1 < spaces.length; k++) {
      const middle = (spaces[k]! + spaces[k + 1]!) / 2;
      if (middle > r.from && middle < r.to) out[k * across + edge] = 1;
    }
  }
  return out;
}

/** A straight piece of a table's lines: where it stands, and from where to where it runs. */
interface Ruling {
  readonly at: number;
  readonly from: number;
  readonly to: number;
}

/** The table's lines among its own marks, y down, as rows go: the upright ones and the level ones. */
function rulingsOf(marks: readonly ScheduleMark[], record: readonly number[]): { upright: Ruling[]; level: Ruling[] } {
  const upright: Ruling[] = [];
  const level: Ruling[] = [];
  for (let i = 0; i < marks.length; ) {
    // a record's lines together: a check mark's are small, and may be slanted
    const from = i;
    let straight = record[i]! > 0;
    let x0 = Infinity;
    let x1 = -Infinity;
    let y0 = Infinity;
    let y1 = -Infinity;
    for (; i < marks.length && record[i] === record[from]; i++) {
      const mark = marks[i]!;
      if (mark.kind !== "path") {
        straight = false;
        continue;
      }
      const p = mark.points;
      for (let k = 0; k < p.length; k += 2) {
        x0 = Math.min(x0, p[k]!);
        x1 = Math.max(x1, p[k]!);
        y0 = Math.min(y0, p[k + 1]!);
        y1 = Math.max(y1, p[k + 1]!);
        if (k && Math.abs(p[k]! - p[k - 2]!) >= 1e-9 && Math.abs(p[k + 1]! - p[k - 1]!) >= 1e-9) straight = false;
      }
    }
    if (!straight || (x1 - x0 < LEAST_RULING && y1 - y0 < LEAST_RULING)) continue;
    for (let j = from; j < i; j++) {
      const p = (marks[j] as Extract<ScheduleMark, { kind: "path" }>).points;
      for (let k = 2; k < p.length; k += 2) {
        const [ax, ay, bx, by] = [p[k - 2]!, -p[k - 1]!, p[k]!, -p[k + 1]!];
        if (Math.abs(ax - bx) < 1e-9) {
          if (ay !== by) upright.push({ at: ax, from: Math.min(ay, by), to: Math.max(ay, by) });
        } else level.push({ at: ay, from: Math.min(ax, bx), to: Math.max(ax, bx) });
      }
    }
  }
  return { upright, level };
}

/** A text of the table's own, its cell's sides by its box, and the point of it that is in its cell whatever its length; y down. */
interface CellText {
  readonly text: ScheduleText;
  readonly x0: number;
  readonly x1: number;
  readonly x: number;
  readonly y: number;
}

/** The cells of a table, or of one of its parts: its columns' and rows' sizes (metres), its texts, and the cells that span several. */
interface Grid {
  widths: number[];
  heights: number[];
  rows: (ScheduleCell | null)[][];
  merges: [number, number, number, number][];
  /** where each row starts, and each column */
  ys: number[];
  xs: number[];
}

/**
 * The cells the lines make: the rows are between the level ones, and the columns between the upright ones, or, where there are
 * none, between the sides of the texts' boxes. A text's cell is as wide as its box says, and as high as the lines above and below
 * it leave; texts in one cell are one text, a space between them. Null with no lines to tell the rows by.
 */
function gridOf(upright: readonly Ruling[], level: readonly Ruling[], texts: readonly CellText[]): Grid | null {
  const ys = edges(level.map((r) => r.at));
  if (ys.length < 2) return null;
  const ruled = edges(upright.map((r) => r.at));
  let xs = ruled;
  if (ruled.length < 3) {
    // the sides more than one text has, and the ends of the level lines
    const sides = texts.flatMap((t) => [t.x0, t.x1]).sort((a, b) => a - b);
    const shared = sides.filter((v, i) => (i > 0 && v - sides[i - 1]! <= SAME_EDGE) || (i + 1 < sides.length && sides[i + 1]! - v <= SAME_EDGE));
    xs = edges([...ruled, ...shared, level.reduce((v, r) => Math.min(v, r.from), Infinity), level.reduce((v, r) => Math.max(v, r.to), -Infinity)]);
  }
  const cols = xs.length - 1;
  const count = ys.length - 1;
  if (cols < 1) return null;
  const sideWalls = walls(upright, xs, ys);
  const floorWalls = walls(level, ys, xs);
  /** whether a line stands on edge `edge` of the columns beside row `row`, and on edge `edge` of the rows beside column `col` */
  const beside = (edge: number, row: number): boolean => sideWalls[row * xs.length + edge] === 1;
  const under = (edge: number, col: number): boolean => floorWalls[col * ys.length + edge] === 1;
  const rows: (ScheduleCell | null)[][] = Array.from({ length: count }, () => new Array<ScheduleCell | null>(cols).fill(null));
  const merges: [number, number, number, number][] = [];
  const taken = new Uint8Array(cols * count);
  for (const t of texts) {
    const row = between(ys, t.y);
    const col = between(xs, t.x);
    if (row < 0 || col < 0) continue;
    let r0 = row;
    let r1 = row;
    let c0 = nearest(xs, t.x0);
    let c1 = nearest(xs, t.x1) - 1;
    const starts = Math.abs(xs[c0]! - t.x0) <= INSET_SLACK;
    const ends = c1 >= 0 && Math.abs(xs[c1 + 1]! - t.x1) <= INSET_SLACK;
    if (ends && !starts) {
      // indented, or a sum, its box as wide as its letters: its column is the one it ends in
      const at = between(xs, t.x0 + CELL_INSET);
      c0 = at < 0 || at > c1 ? c1 : at;
    } else if (c1 < c0 || !starts || !ends) {
      c0 = c1 = col;
      while (c0 > 0 && !beside(c0, row)) c0--;
      while (c1 + 1 < cols && !beside(c1 + 1, row)) c1++;
    }
    while (r0 > 0 && !under(r0, col)) r0--;
    while (r1 + 1 < count && !under(r1 + 1, col)) r1++;
    const already = rows[r0]![c0];
    if (already) {
      rows[r0]![c0] = { text: `${already.text} ${t.text.text}`, justify: already.justify };
      continue;
    }
    rows[r0]![c0] = { text: t.text.text, justify: t.text.justify };
    if (r0 === r1 && c0 === c1) continue;
    let free = true;
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) if (taken[r * cols + c]) free = false;
    if (!free) continue;
    for (let r = r0; r <= r1; r++) taken.fill(1, r * cols + c0, r * cols + c1 + 1);
    merges.push([r0, c0, r1, c1]);
  }
  const sizes = (list: readonly number[]): number[] => list.slice(1).map((v, i) => v - list[i]!);
  return { widths: sizes(xs), heights: sizes(ys), rows, merges, ys, xs };
}

/** Where a table's parts are along one way, first to last: `along` the lines that run that way, `across` the ones they meet. */
function partsAlong(along: readonly Ruling[], across: readonly Ruling[]): [number, number][] {
  const spans = [...along.map((r): [number, number] => [r.from, r.to]), ...across.map((r): [number, number] => [r.at, r.at])].sort((a, b) => a[0] - b[0]);
  const out: [number, number][] = [];
  for (const [from, to] of spans) {
    const last = out.at(-1);
    if (last && Math.abs(from - last[1] - PART_GAP) > INSET_SLACK) last[1] = Math.max(last[1], to);
    else out.push([from, to]);
  }
  return out;
}

const turned = (g: Grid): Grid => ({ widths: g.heights, heights: g.widths, rows: g.widths.map((_, c) => g.rows.map((r) => r[c]!)), merges: g.merges.map(([r0, c0, r1, c1]) => [c0, r0, c1, r1]), ys: g.xs, xs: g.ys });

/**
 * The parts of a table under each other, as one: a part's first rows are left out where the first part has the same and no
 * element is in them yet (`starts`: where the first element is in each part). Null when their columns aren't as many.
 */
function joined(parts: readonly Grid[], starts: readonly number[]): Grid | null {
  const [first] = parts;
  if (!first || parts.some((g) => g.widths.length !== first.widths.length)) return null;
  const same = (a: readonly (ScheduleCell | null)[], b: readonly (ScheduleCell | null)[]): boolean => a.every((c, i) => c?.text === b[i]?.text);
  const out: Grid = { ...first, widths: [...first.widths], heights: [...first.heights], rows: [...first.rows], merges: first.merges.map((m) => [...m]) };
  parts.forEach((g, i) => {
    if (!i) return;
    let heads = 0;
    while (heads < Math.min(g.rows.length, first.rows.length) && (g.ys[heads]! + g.ys[heads + 1]!) / 2 < starts[i]! && same(g.rows[heads]!, first.rows[heads]!)) heads++;
    const shift = out.rows.length - heads;
    g.widths.forEach((w, c) => (out.widths[c] = Math.max(out.widths[c]!, w)));
    out.heights.push(...g.heights.slice(heads));
    out.rows.push(...g.rows.slice(heads));
    for (const [r0, c0, r1, c1] of g.merges) {
      if (r0 >= heads) out.merges.push([r0 + shift, c0, r1 + shift, c1]);
      else if (r1 >= heads) {
        // a heading that runs on along the rows does so over this part's too
        const whole = out.merges.find((m) => m[0] === r0 && m[1] === c0 && m[3] === c1 && m[2] === heads + shift - 1);
        if (whole) whole[2] = r1 + shift;
      }
    }
  });
  return out;
}

/** The table a picture's own marks make, whole where it is drawn in parts; null when it has no lines to tell its rows by. */
export function tableOf({ marks, record, boxes }: SchedulePicture): ScheduleTable | null {
  const { upright, level } = rulingsOf(marks, record);
  const texts: CellText[] = [];
  marks.forEach((m, i) => {
    if (m.kind !== "text" || !record[i]) return;
    const x = m.corner[0] + m.along[0];
    const [left, right] = [Math.min(m.corner[0], x), Math.max(m.corner[0], x)];
    texts.push({ text: m, x0: left - CELL_INSET, x1: right + CELL_INSET, x: m.justify === "center" ? (left + right) / 2 : m.justify === "right" ? right : left, y: -(m.corner[1] + m.up[1] / 2) });
  });
  const beside = partsAlong(level, upright);
  const below = beside.length > 1 ? [] : partsAlong(upright, level);
  const parts = beside.length > 1 ? beside : below;
  let grid: Grid | null = null;
  if (parts.length > 1) {
    const turn = parts === below;
    const on = (v: number, [from, to]: readonly [number, number]): boolean => v > from - PART_GAP / 2 && v < to + PART_GAP / 2;
    const middle = (r: Ruling): number => (r.from + r.to) / 2;
    const grids = parts.map((part) => {
      const g = turn
        ? gridOf(upright.filter((r) => on(middle(r), part)), level.filter((r) => on(r.at, part)), texts.filter((t) => on(t.y, part)))
        : gridOf(upright.filter((r) => on(r.at, part)), level.filter((r) => on(middle(r), part)), texts.filter((t) => on(t.x, part)));
      return g && turn ? turned(g) : g;
    });
    const starts = parts.map((part) => {
      let at = Infinity;
      for (let k = 0; k < boxes.length; k += 4) {
        const [x, y] = [(boxes[k]! + boxes[k + 2]!) / 2, -(boxes[k + 1]! + boxes[k + 3]!) / 2];
        if (on(turn ? y : x, part)) at = Math.min(at, turn ? Math.min(boxes[k]!, boxes[k + 2]!) : -Math.max(boxes[k + 1]!, boxes[k + 3]!));
      }
      return at === Infinity ? -Infinity : at;
    });
    if (grids.every((g) => g !== null)) grid = joined(grids, starts);
    if (grid && turn) grid = turned(grid);
  }
  grid ??= gridOf(upright, level, texts);
  if (!grid) return null;
  const mm = (list: readonly number[]): number[] => list.map((v) => v * 1000);
  return { widths: mm(grid.widths), heights: mm(grid.heights), rows: grid.rows, merges: grid.merges };
}

// ---- the schedules ------------------------------------------------------------------------------

/** The schedules the drawings `placed` on the layouts show, each once, with their pictures' marks and tables. */
export function readSchedules(objects: ObjectsByClass, placed: readonly PlacedDrawing[]): Schedules {
  const schedules: ArchicadSchedule[] = [];
  const shownBy = new Map<string, string>();
  let problems = 0;
  const wanted = placed.filter((p) => p.view?.kind === "IESV" && p.picture);
  if (!wanted.length) return { schedules, shownBy, problems };
  const pictures = new Map<string, ArchicadObject>();
  for (const cls of DRAWING_PICTURE_CLASSES) for (const o of objects.get(cls) ?? []) pictures.set(o.guid, o);
  // the pictures read, packed, each with its schedule: one placed again has the same bytes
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
      const picture = readSchedulePicture(inflate(packed));
      schedules.push({ guid, name: p.view!.name, marks: picture.marks, table: tableOf(picture) });
      shownBy.set(guid, guid);
      read.push({ packed, guid });
    } catch {
      problems++;
    }
  }
  return { schedules, shownBy, problems };
}
