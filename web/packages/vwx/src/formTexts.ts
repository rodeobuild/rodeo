// A text's record (type 10) as Vectorworks lays it out, for texts Rodeo made or changed.
//
// After its head, every text of the 2022 to 2027 files here (2,807 of them) has the same parts, each counted in the head:
//
//   +0xa4   u16 tab stops; +0xa6 u16 characters, as at +0xf6
//   +0xa8   its origin, then its baseline's direction (+0xb8), then the box of its writing in its own frame, from that
//           origin: top, left, bottom, right (+0xc8); turned and moved, it is the record's bounds (+0x68)
//   +0x100  u16 lines, +0x102 u16 styles, +0x104 u16 runs
//   +0x108  a u16 for each line after the first: the character it starts at
//           38 bytes a style: its size in points, twice; its font; bold and so on; two flags; its size; its text style; 1.0
//           4 bytes a run: its first character, and its style
//           10 bytes a tab stop: where it is, its kind, and a spare byte
//           the advance of each character, then the characters
//
// Rodeo's own texts said they had a style and a run for every character, and had no box: Vectorworks read the advances as
// styles and drew every letter over the last. They are mended here, as they are saved. A text Vectorworks laid out is left
// as it is until what it says changes.

import { f64, setF64, setU16, setU32, setU64, u16 } from "./bytes.ts";
import { type Form, type FormNode, typeOf } from "./formTree.ts";
import { bboxOfPoints, readTextFrame, TEXT_LINE_HEIGHT, textSizeAt, textTop } from "./geometry.ts";
import { rectOf } from "./formParts.ts";
import type { BBox } from "./types.ts";

const TEXT = 10;
const LAYER = 31;

const TABS = 0xa4;
const CHARS = 0xa6;
const ORIGIN = 0xa8;
const DIRECTION = 0xb8;
const FRAME_BOX = 0xc8;
const LAYOUT_FLAGS = 0xed;
const COUNT = 0xf6;
const LINES = 0x100;
const STYLES = 0x102;
const RUNS = 0x104;
const STARTS = 0x108;

const STYLE = 38;
const RUN = 4;
const TAB = 10;
const PER_CHARACTER = 10;

/** millimetres in a point */
const POINT = 25.4 / 72;
/** a tab stop every 12.5 mm on paper, as a text has until someone sets others */
const TAB_STOP = 12.5;
/** +0xed of a new text that doesn't wrap; 2 more is one that does */
const NEW_TEXT = 0x28;

/** the first year whose texts have their styles in 38 bytes; 2021's and before have them in 26 */
const NEW_STYLES = 2022;

/** What a text's counts leave over for its tab stops. */
const spare = (d: Uint8Array, styles: number, runs: number): number =>
  d.length - STARTS - 2 * (u16(d, LINES) - 1) - STYLE * styles - RUN * runs - PER_CHARACTER * u16(d, COUNT);

/** A style as Vectorworks 2021 and before keep it: its sizes in points are u16s. */
const OLD_STYLE = 26;
/** Whether a text has its styles as 2021 and before keep them. */
const oldStyles = (d: Uint8Array): boolean =>
  d.length >= STARTS && u16(d, COUNT) > 0 && u16(d, STYLES) > 0 && !textFits(d) && spare(d, 0, u16(d, RUNS)) - OLD_STYLE * u16(d, STYLES) === TAB * u16(d, TABS);

/** The record with its styles as 2022 and later keep them. */
function withLaterStyles(d: Uint8Array): Uint8Array {
  const at = STARTS + 2 * (u16(d, LINES) - 1);
  const styles = u16(d, STYLES);
  const out = new Uint8Array(d.length + (STYLE - OLD_STYLE) * styles);
  out.set(d.subarray(0, at));
  for (let i = 0; i < styles; i++) {
    const from = at + OLD_STYLE * i;
    const to = at + STYLE * i;
    setF64(out, to, u16(d, from));
    setF64(out, to + 8, u16(d, from + 2));
    out.set(d.subarray(from + 4, from + OLD_STYLE), to + 16);
  }
  out.set(d.subarray(at + OLD_STYLE * styles), at + STYLE * styles);
  setU64(out, 0, BigInt(out.length));
  return out;
}

/** Whether a text's parts add up to its length. A text of no characters, or of no styles, is laid out some other way. */
export function textFits(d: Uint8Array): boolean {
  if (d.length < STARTS || u16(d, COUNT) === 0 || u16(d, STYLES) === 0) return true;
  const left = spare(d, u16(d, STYLES), u16(d, RUNS));
  return left === TAB * u16(d, TABS) || left === 0;
}

const isBreak = (c: number): boolean => c === 13 || c === 10;
const character = (d: Uint8Array, i: number): number => u16(d, d.length - 2 * u16(d, COUNT) + 2 * i);

/** The characters its lines after the first start at, as typed: after each line break. */
function typedStarts(d: Uint8Array): number[] {
  const out: number[] = [];
  for (let i = 0; i < u16(d, COUNT); i++) if (isBreak(character(d, i))) out.push(i + 1);
  return out;
}

/** Whether the lines it has are lines of what it says: each starts further on, and one starts after each line break. */
function startsHold(d: Uint8Array): boolean {
  const starts = Array.from({ length: u16(d, LINES) - 1 }, (_, i) => u16(d, STARTS + 2 * i));
  const n = u16(d, COUNT);
  return starts.every((s, i) => s <= n && s > (i ? starts[i - 1] : 0)) && typedStarts(d).every((s) => starts.includes(s));
}

/** The record with other lines: `starts` for where each after the first begins. */
function withLines(d: Uint8Array, starts: readonly number[]): Uint8Array {
  const from = STARTS + 2 * (u16(d, LINES) - 1);
  const out = new Uint8Array(STARTS + 2 * starts.length + d.length - from);
  out.set(d.subarray(0, STARTS));
  starts.forEach((s, i) => setU16(out, STARTS + 2 * i, s));
  out.set(d.subarray(from), STARTS + 2 * starts.length);
  setU16(out, LINES, starts.length + 1);
  setU64(out, 0, BigInt(out.length));
  return out;
}

/** The record without the runs that start past its characters, and the styles only those had. */
function withoutLateRuns(d: Uint8Array): Uint8Array {
  const styles = u16(d, STYLES);
  const runs = u16(d, RUNS);
  const at = STARTS + 2 * (u16(d, LINES) - 1);
  const map = at + STYLE * styles;
  let keep = runs;
  while (keep > 1 && u16(d, map + RUN * (keep - 1)) >= u16(d, COUNT)) keep--;
  if (keep === runs) return d;
  let used = 1;
  for (let i = 0; i < keep; i++) used = Math.max(used, u16(d, map + RUN * i + 2) + 1);
  used = Math.min(used, styles);
  const rest = d.subarray(map + RUN * runs);
  const out = new Uint8Array(at + STYLE * used + RUN * keep + rest.length);
  out.set(d.subarray(0, at + STYLE * used));
  out.set(d.subarray(map, map + RUN * keep), at + STYLE * used);
  out.set(rest, at + STYLE * used + RUN * keep);
  setU16(out, STYLES, used);
  setU16(out, RUNS, keep);
  setU64(out, 0, BigInt(out.length));
  return out;
}

/** The box of a text's writing, turned and moved by its frame. */
function boundsOf(d: Uint8Array): BBox | null {
  const [top, left, bottom, right] = [0, 1, 2, 3].map((i) => f64(d, FRAME_BOX + 8 * i));
  const [y, x, sin, cos] = [f64(d, ORIGIN), f64(d, ORIGIN + 8), f64(d, DIRECTION), f64(d, DIRECTION + 8)];
  const at = (s: number, t: number): { x: number; y: number } => ({ x: x + s * cos - t * sin, y: y + s * sin + t * cos });
  return bboxOfPoints([at(left, top), at(right, top), at(right, bottom), at(left, bottom)]);
}

/**
 * Whether a text's writing has the box its bounds and its justification say. One Vectorworks laid out has; one Rodeo gave
 * another size, angle or justification since has the box of before. (Bounds alone may lie elsewhere: a few texts of symbols
 * in genuine files have theirs from before the symbol was made, the right size and off to one side, or with no height.)
 */
function boxHolds(d: Uint8Array): boolean {
  const [left, top, right, bottom] = rectOf(d);
  const made = boundsOf(d);
  if (!made || left > right) return true;
  const wide = right - left;
  const high = top - bottom;
  const near = (a: number, b: number): boolean => Math.abs(a - b) <= 0.02 * Math.max(wide, high);
  if (wide > 0 && high > 0 && !(near(made.x1 - made.x0, wide) && near(made.y1 - made.y0, high))) return false;
  const [t, l, b, r] = [0, 1, 2, 3].map((i) => f64(d, FRAME_BOX + 8 * i));
  if (!(r > l && t > b)) return r === l || t === b;
  const across = [0, 0, 0.5, 1][d[0xe9]] ?? 0;
  const up = [0, 0, null, 0.5, null, 1][d[0xe8]] ?? null;
  return Math.abs(-l / (r - l) - across) < 0.02 && (up === null || Math.abs(t / (t - b) - up) < 0.02);
}

/** The writing's box as Rodeo lays the text out, which is what its bounds are of. */
function writeFrameBox(d: Uint8Array): void {
  const text = String.fromCharCode(...Array.from({ length: u16(d, COUNT) }, (_, i) => character(d, i)));
  const f = readTextFrame(d, text);
  const top = textTop(f);
  const left = -(f.hAlign === 2 ? 0.5 : f.hAlign === 3 ? 1 : 0) * f.w;
  [top, left, top - f.lines * TEXT_LINE_HEIGHT * f.size, left + f.w].forEach((v, i) => setF64(d, FRAME_BOX + 8 * i, v));
}

/** Whether a text is as Rodeo makes one: one style, run and tab stop, whatever its counts say, and no tab stops counted. */
const madeHere = (d: Uint8Array): boolean => u16(d, TABS) === 0 && u16(d, CHARS) === 0 && u16(d, COUNT) > 0 && spare(d, 1, 1) === TAB;

/** Lays out a text Rodeo made, or one of Vectorworks' that it changed, for a drawing of `year`. `scale` is its layer's. */
export function completeText(n: FormNode, scale: number, year: number): void {
  if (year >= NEW_STYLES && oldStyles(n.data)) n.data = withLaterStyles(n.data);
  let d = n.data;
  if (d.length < STARTS + STYLE || u16(d, COUNT) === 0 || u16(d, LINES) === 0) return;
  const made = madeHere(d);
  if (made) {
    d = d.slice();
    setU16(d, TABS, 1);
    setU16(d, CHARS, u16(d, COUNT));
    d[0xea] = 1;
    d[0xeb] = 0;
    if (d[LAYOUT_FLAGS] === 0) d[LAYOUT_FLAGS] = NEW_TEXT;
    setU16(d, STYLES, 1);
    setU16(d, RUNS, 1);
    const at = STARTS + 2 * (u16(d, LINES) - 1);
    const points = f64(d, textSizeAt(d)) / POINT / scale;
    for (const p of [at, at + 8]) if (f64(d, p) === 0) setF64(d, p, points);
    // its characters are of any script, and its style is whole
    if (u16(d, at + 20) === 0) d[at + 20] = d[at + 21] = 1;
    new DataView(d.buffer, d.byteOffset, d.byteLength).setFloat32(at + 34, 1, true);
    setU32(d, at + STYLE, 0);
    const tab = at + STYLE + RUN;
    setF64(d, tab, TAB_STOP * scale);
    d[tab + 8] = 1;
  } else if (u16(d, STYLES) > 0 && !textFits(d)) {
    // the styles and runs of a text that had as many as characters were counted anew with its characters
    const styles = (spare(d, 0, 0) - TAB * u16(d, TABS)) / (STYLE + RUN);
    if (!Number.isInteger(styles) || styles < 1) return;
    d = d.slice();
    setU16(d, STYLES, styles);
    setU16(d, RUNS, styles);
  }
  // what it says has changed since Vectorworks laid it out
  const changed = made || u16(d, CHARS) !== u16(d, COUNT);
  if (changed && u16(d, STYLES) > 0) {
    if (d === n.data) d = d.slice();
    setU16(d, CHARS, u16(d, COUNT));
    if (!startsHold(d)) d = withLines(d, typedStarts(d));
    d = withoutLateRuns(d);
  }
  if (made || changed || !boxHolds(d)) {
    if (d === n.data) d = d.slice();
    writeFrameBox(d);
  }
  n.data = d;
}

/** Lays out every text of the drawing Rodeo made or changed; `scaleOf` says a layer's scale, `scale` is that of what no layer holds. */
export function completeTexts(form: Form, year: number, scale: number, scaleOf: (layer: Uint8Array) => number): void {
  const visit = (nodes: readonly FormNode[], at: number): void => {
    for (const n of nodes) {
      if (typeOf(n.data) === TEXT) completeText(n, at, year);
      if (n.aux.length) visit(n.aux, at);
      if (n.members.length) visit(n.members, at);
    }
  };
  visit(form.document, scale);
  for (const layer of form.layers) visit([layer], typeOf(layer.data) === LAYER ? scaleOf(layer.data) : scale);
}

/** What is wrong with a text's record in a drawing of `year`. */
export function textFaults(d: Uint8Array, year: number): string[] {
  const out: string[] = [];
  if (!textFits(d) && (year >= NEW_STYLES || !oldStyles(d))) out.push(`a text's styles (${u16(d, STYLES)}), runs (${u16(d, RUNS)}) and tab stops (${u16(d, TABS)}) don't fit its length`);
  if (u16(d, COUNT) > 0 && u16(d, CHARS) !== u16(d, COUNT)) out.push("a text's two counts of its characters differ");
  return out;
}
