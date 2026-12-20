// MicroStation V7 views and reference attachments (no DOM, so it runs under Node in checks). A V7 design
// file keeps three things beside its drawing that the element reader does not draw: the eight view
// records of its terminal control block (the windows the file was last open in), the names of those
// views (a type 5 element on level 11), and the reference file attachments (a type 5 element on level 9,
// or a type 66 element on level 5 from the 33rd attachment on). The byte layouts are the ISFF spec's
// "Viewinfo" and "Reference file attachment element" (ISFF is public; facts only), and GDAL's DGN driver
// reads the TCB view records at the same offsets (dgnread.cpp, MIT/X). The level 3 named view is decoded by
// namedViewsOf, but not offered as a saved view yet (see docs/formats/dgn.md). This module also holds the V7 element walk and the VAX number
// readers that dgn.ts uses, so the two files share one reading of the bytes.

import { NO_WASM, type MeshView } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

/** A three-part point or vector. */
export type Pt3 = [number, number, number];

/** A byte, 0 past the end (the bit operations read the missing byte as 0). */
export function byte(b: Uint8Array, o: number): number {
  return b[o] ?? 0;
}

/** A 16-bit little-endian word. */
export function u16(b: Uint8Array, o: number): number {
  return b[o] | (b[o + 1] << 8);
}

/** A VAX middle-endian 32-bit integer: the high 16 bits come first, each 16-bit half little-endian. */
export function vax32(b: Uint8Array, o: number): number {
  return ((b[o] << 16) | (b[o + 1] << 24) | b[o + 2] | (b[o + 3] << 8)) | 0;
}

/**
 * A VAX D-float: sign and an 8-bit exponent (bias 128) over a 55-bit fraction with a hidden leading
 * half, its four 16-bit words in order, each little-endian. 1.0 is the bytes 80 40 00 00 00 00 00 00.
 */
export function vaxDouble(b: Uint8Array, o: number): number {
  const exponent = ((b[o + 1] & 0x7f) << 1) | (b[o] >> 7);
  if (exponent === 0) return 0;
  const sign = b[o + 1] & 0x80 ? -1 : 1;
  const fraction = (b[o] & 0x7f) * 2 ** 48 + u16(b, o + 2) * 2 ** 32 + u16(b, o + 4) * 2 ** 16 + u16(b, o + 6);
  return sign * (0.5 + fraction / 2 ** 56) * 2 ** (exponent - 128);
}

/** One element of the stream: its place in the file and the bits its header carries. */
export interface Element {
  /** byte offset of the element's first byte */
  readonly at: number;
  /** byte offset just past its last byte */
  readonly end: number;
  readonly type: number;
  readonly level: number;
  readonly complex: boolean;
  readonly deleted: boolean;
}

/** Walks the element headers in file order. A last element cut short by the end of the file is left out. */
export function scan(b: Uint8Array): Element[] {
  const out: Element[] = [];
  let at = 0;
  while (at + 4 <= b.length) {
    if (b[at] === 0xff && b[at + 1] === 0xff) break;
    const end = at + 4 + 2 * u16(b, at + 2);
    if (end > b.length) break;
    out.push({
      at,
      end,
      type: b[at + 1] & 0x7f,
      level: b[at] & 0x3f,
      complex: (b[at] & 0x80) !== 0,
      deleted: (b[at + 1] & 0x80) !== 0,
    });
    at = end;
  }
  return out;
}

// ---- the TCB's view records ----------------------------------------------------------------------

/** Where the TCB's first view record starts, and how many bytes each record takes (ISFF "Viewinfo", GDAL). */
const TCB_VIEWS_AT = 46;
const TCB_VIEW_BYTES = 118;

/** The TCB's view count: eight windows. */
const VIEW_COUNT = 8;

/** The units and global origin a view needs from the TCB (see dgn.ts readTcb). */
export interface ViewFrame {
  readonly dimension: 2 | 3;
  readonly uorPerMaster: number;
  /** the global origin in master units, which every point of the drawing has taken off */
  readonly origin: readonly [number, number, number];
}

/**
 * One of the TCB's eight view records, in the drawing's frame (master units, the global origin taken off,
 * as the element reader places points). The view's `origin` is its lower left corner and `delta` runs to
 * the far corner, both along the view's own axes: `matrix` is the rotation whose rows are the view's right,
 * up and toward-the-eye axes in design coordinates, as the ISFF text's transformation matrix is read here.
 */
export interface DgnView {
  /** the view's place in the TCB, 0 to 7 */
  readonly index: number;
  /** the name the level 11 element gives it ("View One" for view 0), or "View n" when the file gives none */
  readonly name: string;
  /** whether the view is on (bit 0x80 of its flags, ISFF's on_off): a view that is off is never shown */
  readonly on: boolean;
  /** the view flags word as stored (ISFF "Viewflags", read by its bit order on Intel and VAX) */
  readonly flags: number;
  /** the four 16-bit words of the active level array as stored */
  readonly levelWords: readonly number[];
  /**
   * The levels the view has on, 1 to 63. The array is 64 bits, read least significant bit first across the four
   * words, and bit n − 1 is level n (settled 2026-12-08 on the local tika set: the cell headers' level bits fit
   * that order on 44,935 of 45,490 components, where bit n fits 2,123; see docs/formats/dgn.md). Level 0 has no bit,
   * so the view cannot hide it.
   */
  readonly levels: readonly number[];
  readonly origin: Pt3;
  readonly delta: Pt3;
  /** nine numbers, row by row, the view's right, up and toward-the-eye axes (a 2D view's are 1 0 0, 0 1 0, 0 0 1) */
  readonly matrix: readonly number[];
  /** the conversion from the digitizer to UORs (ISFF), kept as stored */
  readonly conversion: number;
  /** the view's active z (ISFF), kept as stored */
  readonly activeZ: number;
}

/**
 * The eight view records of the TCB, in the drawing's frame. `names` is the level 11 element's names (from
 * viewNamesOf), taken by index. Views are returned whether or not they are on; meshViewsOf keeps the ones that show.
 */
export function tcbViewsOf(b: Uint8Array, tcbEl: Element, frame: ViewFrame, names: readonly string[]): DgnView[] {
  const out: DgnView[] = [];
  const per = frame.uorPerMaster;
  for (let index = 0; index < VIEW_COUNT; index++) {
    const o = tcbEl.at + TCB_VIEWS_AT + TCB_VIEW_BYTES * index;
    if (o + TCB_VIEW_BYTES > tcbEl.end) break;
    const flags = u16(b, o);
    const levelWords = [0, 1, 2, 3].map((i) => u16(b, o + 2 + 2 * i));
    // bit n − 1 is level n, so bit 0 is level 1 and bit 62 is level 63; bit 63 would be level 64, which a
    // six-bit level field cannot hold
    const levels: number[] = [];
    for (let n = 0; n < 63; n++) if ((levelWords[n >> 4] >> (n & 15)) & 1) levels.push(n + 1);
    const raw = [0, 1, 2].map((i) => vax32(b, o + 10 + 4 * i));
    const extent = [0, 1, 2].map((i) => vax32(b, o + 22 + 4 * i) >>> 0);
    // a 2D file's z values are not used: MicroStation leaves them unset (-2^31)
    const twoD = frame.dimension === 2;
    const origin: Pt3 = twoD
      ? [raw[0] / per - frame.origin[0], raw[1] / per - frame.origin[1], 0]
      : [raw[0] / per - frame.origin[0], raw[1] / per - frame.origin[1], raw[2] / per - frame.origin[2]];
    const delta: Pt3 = twoD ? [extent[0] / per, extent[1] / per, 0] : [extent[0] / per, extent[1] / per, extent[2] / per];
    const stored = Array.from({ length: 9 }, (_, i) => vaxDouble(b, o + 34 + 8 * i));
    const matrix = twoD
      ? [stored[0], stored[1], 0, stored[2], stored[3], 0, 0, 0, 1]
      : stored;
    out.push({
      index,
      name: names[index] ?? `View ${index + 1}`,
      on: (flags & 0x80) !== 0,
      flags,
      levelWords,
      levels,
      origin,
      delta,
      matrix,
      conversion: vaxDouble(b, o + 106),
      activeZ: vax32(b, o + 114) >>> 0,
    });
  }
  return out;
}

/** Whether a view has a box and axes that make a camera: a positive extent and a rotation's rows. */
export function showableView(v: DgnView): boolean {
  const finite = [...v.origin, ...v.delta, ...v.matrix].every((x) => Number.isFinite(x));
  if (!finite || !(v.delta[0] > 0) || !(v.delta[1] > 0)) return false;
  // the rows are unit vectors and at right angles to one another
  const m = v.matrix;
  const row = (r: number): Pt3 => [m[3 * r], m[3 * r + 1], m[3 * r + 2]];
  const dot = (a: Pt3, c: Pt3): number => a[0] * c[0] + a[1] * c[1] + a[2] * c[2];
  const rows = [row(0), row(1), row(2)];
  for (const r of rows) if (Math.abs(dot(r, r) - 1) > 1e-3) return false;
  if (Math.abs(dot(rows[0], rows[1])) > 1e-3 || Math.abs(dot(rows[0], rows[2])) > 1e-3 || Math.abs(dot(rows[1], rows[2])) > 1e-3) return false;
  // a mirror (left-handed rows) is not a camera: right x up must point along the eye axis
  const cross: Pt3 = [rows[0][1] * rows[1][2] - rows[0][2] * rows[1][1], rows[0][2] * rows[1][0] - rows[0][0] * rows[1][2], rows[0][0] * rows[1][1] - rows[0][1] * rows[1][0]];
  return dot(cross, rows[2]) > 0;
}

/**
 * A view's level mask as the classes a saved view sets: each level the file uses (usedLevels, as dgn.ts counts
 * them) is "Level n" (the layer name the element reader gives it), shown when the view has it on and hidden
 * when it does not. Level 0 has no bit in the mask and is left out, as the view cannot hide it.
 */
export function levelClassesOf(view: DgnView, usedLevels: ReadonlySet<number>): Record<string, "visible" | "hidden"> {
  const on = new Set(view.levels);
  const out: Record<string, "visible" | "hidden"> = {};
  for (const level of [...usedLevels].sort((a, b) => a - b)) {
    if (level < 1 || level > 63) continue;
    out[`Level ${level}`] = on.has(level) ? "visible" : "hidden";
  }
  return out;
}

/**
 * The views that show, as the importer's saved views: each on view with a box and axes (showableView), in
 * millimetres and z up. The view's frustum is its box about its centre, a parallel projection, looking along
 * the view's toward-the-eye axis reversed. With usedLevels, each view also carries its level mask as classes
 * (levelClassesOf), the field a STEP view uses for its own classes.
 */
export function meshViewsOf(views: readonly DgnView[], mmPerMaster: number, usedLevels?: ReadonlySet<number>): MeshView[] {
  const out: MeshView[] = [];
  for (const v of views) {
    if (!v.on || !showableView(v)) continue;
    const classes = usedLevels ? levelClassesOf(v, usedLevels) : undefined;
    const m = v.matrix;
    const right = [m[0], m[1], m[2]] as Pt3;
    const up = [m[3], m[4], m[5]] as Pt3;
    const eye = [m[6], m[7], m[8]] as Pt3;
    const half: Pt3 = [v.delta[0] / 2, v.delta[1] / 2, v.delta[2] / 2];
    // the centre of the box, in design coordinates: origin + transpose(matrix) × half
    const target: Pt3 = [0, 1, 2].map(
      (i) => v.origin[i] + half[0] * m[i] + half[1] * m[3 + i] + half[2] * m[6 + i],
    ) as Pt3;
    // the eye sits beyond the box along the eye axis, so the whole box lies in front of it
    const far = Math.max(v.delta[0], v.delta[1], v.delta[2]);
    const location: Pt3 = [0, 1, 2].map((i) => (target[i] + eye[i] * far) * mmPerMaster) as Pt3;
    out.push({
      name: v.name,
      projection: "parallel",
      location,
      direction: [-eye[0], -eye[1], -eye[2]],
      up,
      right,
      frustum: {
        left: -half[0] * mmPerMaster,
        right: half[0] * mmPerMaster,
        bottom: -half[1] * mmPerMaster,
        top: half[1] * mmPerMaster,
        near: 0,
      },
      target: target.map((x) => x * mmPerMaster) as Pt3,
      ...(classes ? { classes } : {}),
    });
  }
  return out;
}

// ---- the view names ------------------------------------------------------------------------------

/**
 * The names of the TCB's views, from the type 5 element on level 11: one record per view, a length byte, the
 * name's characters, then 19 bytes of numbers (its screen window, by its values). The first record is found
 * by its length byte followed by "View ", and each record after it is read at the record's length. Returns
 * the names in file order, at most eight.
 */
export function viewNamesOf(b: Uint8Array, elements: readonly Element[]): string[] {
  const el = elements.find((e) => e.type === 5 && e.level === 11 && !e.deleted);
  if (!el) return [];
  const printable = (o: number, n: number): boolean => {
    for (let i = 0; i < n; i++) {
      const c = b[o + i];
      if (!(c === 0x20 || (c >= 0x30 && c <= 0x39) || (c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a))) return false;
    }
    return true;
  };
  const isName = (o: number): boolean => {
    // a length byte past the data is not a name: undefined compares false with every bound, so it used to pass
    // here and name the view "" (a fix: see the ledger)
    const n = b[o];
    if (n === undefined || n < 1 || n > 40 || o + 1 + n > el.end) return false;
    return printable(o + 1, n);
  };
  const names: string[] = [];
  // the first record: its length byte is followed by the text "View "
  let at = -1;
  for (let o = el.at + 36; o + 6 < el.end; o++) {
    if (b[o] >= 6 && isName(o) && String.fromCharCode(...b.slice(o + 1, o + 6)) === "View ") {
      at = o;
      break;
    }
  }
  while (at >= 0 && names.length < VIEW_COUNT && isName(at)) {
    const n = b[at];
    names.push(String.fromCharCode(...b.slice(at + 1, at + 1 + n)));
    at = at + 1 + n + 19;
  }
  return names;
}

// ---- named views (type 5, level 3) ---------------------------------------------------------------

/** The fewest bytes a named view element must hold for its view record: flags through the active z (ends at byte 174). */
const NAMED_VIEW_MIN_BYTES = 174;

/**
 * A named view: a type 5 element on level 3, which SAVE VIEW writes (ISFF "Named view element"). Its first view record
 * sits at element byte 56, 20 bytes after the header's 36, and has the TCB view record's fields in the same order:
 * flags (u16 at 56), the level words (4 u16 at 58), origin (3 longs at 66) and delta (3 longs at 78), the matrix
 * (9 VAX doubles at 90), the conversion (double at 162) and the active z (long at 170). The longs of a named view are
 * little-endian, where a TCB view's are VAX: read so, one of samp4.dgn's equals its TCB window 1 in five of six
 * numbers and another window 3 in three, and tag.dgn's origin z is the TCB's, so the offsets are settled; the
 * origin's corner and samp4's one delta x that differs are not (see docs/formats/dgn.md). The
 * description ISFF gives (18 characters) is not at its place in the public files, so no name is read.
 */
export interface NamedView {
  /** the view's place among the file's named views, in file order, 0 for the first */
  readonly index: number;
  /** the view flags word as stored; bit 0x80 is on_off */
  readonly flags: number;
  readonly on: boolean;
  /** the four level words as stored (the 64-bit array, bit n − 1 is level n) */
  readonly levelWords: readonly number[];
  /** the levels the view has on, 1 to 63 (the same reading as tcbViewsOf) */
  readonly levels: readonly number[];
  /** the origin in master units with the global origin taken off, as tcbViewsOf gives a TCB view's */
  readonly origin: Pt3;
  /** the delta to the far corner, in master units */
  readonly delta: Pt3;
  /** nine numbers, row by row (a 2D view's rows are 1 0 0, 0 1 0, 0 0 1 as stored, with z zero) */
  readonly matrix: readonly number[];
  /** the conversion from the digitizer to UORs, kept as stored (not checked) */
  readonly conversion: number;
  /** the view's active z, kept as stored (not checked) */
  readonly activeZ: number;
}

/**
 * The named views of the file, in file order, read with the TCB frame (the same units and global origin as
 * tcbViewsOf). An element too short to hold its view record is counted as damaged. Deleted elements are left out.
 */
export function namedViewsOf(
  b: Uint8Array,
  elements: readonly Element[],
  frame: ViewFrame,
): { views: NamedView[]; damaged: number } {
  const r = wasm.call(60, [b, flatElements(elements), [frame.dimension, frame.uorPerMaster, frame.origin[0], frame.origin[1], frame.origin[2]]]);
  return r === NO_WASM ? namedViewsOfTs(b, elements, frame) : (r as { views: NamedView[]; damaged: number });
}

/** The elements as dgn.wasm reads them: six numbers each (at, end, type, level, complex, deleted). */
function flatElements(elements: readonly Element[]): number[] {
  const flat: number[] = [];
  for (const e of elements) flat.push(e.at, e.end, e.type, e.level, e.complex ? 1 : 0, e.deleted ? 1 : 0);
  return flat;
}

/** namedViewsOf in the TypeScript (what dgn.wasm's operation 60 gives, to the bit). */
export function namedViewsOfTs(
  b: Uint8Array,
  elements: readonly Element[],
  frame: ViewFrame,
): { views: NamedView[]; damaged: number } {
  const views: NamedView[] = [];
  let damaged = 0;
  const per = frame.uorPerMaster;
  const twoD = frame.dimension === 2;
  for (const el of elements) {
    if (el.type !== 5 || el.level !== 3 || el.deleted) continue;
    if (el.end - el.at < NAMED_VIEW_MIN_BYTES) {
      damaged++;
      continue;
    }
    const o = el.at + 56;
    const flags = u16(b, o);
    const levelWords = [0, 1, 2, 3].map((i) => u16(b, o + 2 + 2 * i));
    const levels: number[] = [];
    for (let n = 0; n < 63; n++) if ((levelWords[n >> 4] >> (n & 15)) & 1) levels.push(n + 1);
    const le = (q: number): number => b[q] | (b[q + 1] << 8) | (b[q + 2] << 16) | (b[q + 3] << 24);
    const raw = [0, 1, 2].map((i) => le(o + 10 + 4 * i));
    const extent = [0, 1, 2].map((i) => le(o + 22 + 4 * i) >>> 0);
    const stored = Array.from({ length: 9 }, (_, i) => vaxDouble(b, o + 34 + 8 * i));
    const origin: Pt3 = twoD
      ? [raw[0] / per - frame.origin[0], raw[1] / per - frame.origin[1], 0]
      : [raw[0] / per - frame.origin[0], raw[1] / per - frame.origin[1], raw[2] / per - frame.origin[2]];
    const delta: Pt3 = twoD ? [extent[0] / per, extent[1] / per, 0] : [extent[0] / per, extent[1] / per, extent[2] / per];
    views.push({
      index: views.length,
      flags,
      on: (flags & 0x80) !== 0,
      levelWords,
      levels,
      origin,
      delta,
      matrix: twoD ? [stored[0], stored[1], 0, stored[2], stored[3], 0, 0, 0, 1] : stored,
      conversion: vaxDouble(b, o + 106),
      activeZ: vax32(b, o + 114) >>> 0,
    });
  }
  return { views, damaged };
}

// ---- reference file attachments ------------------------------------------------------------------

/** The clip rectangle MicroStation writes for an attachment that is not clipped: the whole range of 32-bit coordinates. */
const FULL_RANGE = 2147483647;

/**
 * A reference file attachment (ISFF "Reference file attachment element", type 5 level 9; a type 66 element on
 * level 5 has the same layout). The file name, logical name and description are as the drawing gives them;
 * the origins are the same point in the reference file's and the master file's UORs, not in master units;
 * the matrix is row by row, and a 2D attachment's is 1 0 0, 0 1 0, 0 0 1 when unrotated. The clip is the
 * polygon in the reference file's UORs, and `clipped` is false when it is the whole range.
 */
export interface DgnAttachment {
  /** the file name as the drawing gives it: a path may be a Windows path */
  readonly file: string;
  /** the logical name (the name the attachment is known by in the master file), or "" */
  readonly logicalName: string;
  readonly description: string;
  /** the attachment's file number: 1 for the first; a type 66 element carries the numbers from 33 on */
  readonly number: number;
  /** which element it came from: 5 (type 5 level 9) or 66 (type 66 level 5) */
  readonly elementType: 5 | 66;
  /** the conversion factor from the reference file's units to the master file's, as stored (1 on every public file) */
  readonly conversion: number;
  readonly refOrigin: Pt3;
  readonly masterOrigin: Pt3;
  readonly matrix: readonly number[];
  readonly twoD: boolean;
  readonly clip: readonly (readonly [number, number])[];
  readonly clipped: boolean;
  /**
   * The file builder options (ISFF Fb_opts) as stored, a 16-bit mask. Bit 1 is one-to-one mapping, bit 2 slot in use,
   * bit 4 database differs from the master file, bit 5 snap lock, bit 6 locate lock. 0x0076 on 1,494 of 1,623 local
   * attachments (the bit meanings are ISFF's; the file builder's own use of them is not checked).
   */
  readonly fileBuilderOptions: number;
  /**
   * The file displayer options (ISFF Fd_opts) as stored, a 16-bit mask: bit 0 view override, bit 1 display, bit 2 lines
   * with width. Bit 1 is set on 1,490 of 1,623 local attachments and clear on 133; bit 7 (0x80) is set on 62 and is not
   * in ISFF's list (see docs/formats/dgn.md).
   */
  readonly fileDisplayOptions: number;
  /** whether the attachment is displayed (bit 1 of fileDisplayOptions) */
  readonly displayed: boolean;
  /**
   * The eight display words (ISFF disp_flags, 16 bytes), read as eight little-endian words in file order. Each word is
   * shaped like a view's flags word (in five local files, 1,232 words, the low byte's 0x80 is set on 465 and the word
   * equals the TCB view's flags on 88): what each word belongs to is not settled, so these are kept as stored.
   */
  readonly displayWords: readonly number[];
  /**
   * The eight level groups (ISFF lev_flags, 8 by 4 shorts), each a 64-bit level mask with bit n − 1 for level n, as
   * stored. Which view a group belongs to is not settled: no group equals the TCB view it might match on most
   * attachments (75 of 1,232 groups equal their view's mask), and no group is all zero on the local sample.
   */
  readonly levelGroups: readonly (readonly number[])[];
  /** the level symbology enable mask (ISFF lev_sym_mask) as stored; non-zero on 63 of 1,623 local attachments */
  readonly levelSymbologyMask: number;
}

/** The fixed part of an attachment's data, from the start of its data (byte 36 of the element). */
const ATTACHMENT_FIXED_BYTES = 458;

/**
 * Every reference file attachment in the file, in element order, and how many were too short to read.
 * An attachment is the type 5 element on level 9 or the type 66 element on level 5; a deleted one is left out.
 */
export function attachmentsOf(b: Uint8Array, elements: readonly Element[]): { attachments: DgnAttachment[]; damaged: number } {
  const r = wasm.call(61, [b, flatElements(elements)]);
  return r === NO_WASM ? attachmentsOfTs(b, elements) : (r as { attachments: DgnAttachment[]; damaged: number });
}

/** attachmentsOf in the TypeScript (what dgn.wasm's operation 61 gives, to the bit). */
export function attachmentsOfTs(b: Uint8Array, elements: readonly Element[]): { attachments: DgnAttachment[]; damaged: number } {
  const attachments: DgnAttachment[] = [];
  let damaged = 0;
  for (const el of elements) {
    if (el.deleted) continue;
    const elementType = el.type === 5 && el.level === 9 ? 5 : el.type === 66 && el.level === 5 ? 66 : null;
    if (elementType === null) continue;
    const o = el.at + 36;
    if (el.end < o + ATTACHMENT_FIXED_BYTES) {
      damaged++;
      continue;
    }
    const fileChars = Math.min(u16(b, o), 65);
    const file = latin1(b, o + 2, fileChars);
    const number = b[o + 67];
    const logicalChars = Math.min(u16(b, o + 256), 22);
    const descChars = Math.min(u16(b, o + 280), 42);
    const zDelta = vax32(b, o + 452);
    const twoD = zDelta === FULL_RANGE;
    const stored = Array.from({ length: 9 }, (_, i) => vaxDouble(b, o + 164 + 8 * i));
    const matrix = twoD ? [stored[0], stored[1], 0, stored[2], stored[3], 0, 0, 0, 1] : stored;
    // the clip polygon: a count at 456 and its points (two VAX integers each) from 458, as far as the element runs
    const clipCount = Math.min(u16(b, o + 456), Math.floor((el.end - (o + ATTACHMENT_FIXED_BYTES)) / 8));
    const clip: [number, number][] = [];
    for (let i = 0; i < clipCount; i++) {
      clip.push([vax32(b, o + 458 + 8 * i), vax32(b, o + 458 + 8 * i + 4)]);
    }
    const fileDisplayOptions = u16(b, o + 70);
    attachments.push({
      file,
      logicalName: latin1(b, o + 258, logicalChars),
      description: latin1(b, o + 282, descChars),
      number,
      elementType,
      conversion: vaxDouble(b, o + 236),
      refOrigin: [0, 1, 2].map((i) => vax32(b, o + 152 + 4 * i)) as Pt3,
      masterOrigin: [0, 1, 2].map((i) => vax32(b, o + 244 + 4 * i)) as Pt3,
      matrix,
      twoD,
      clip,
      clipped: !isFullRangeClip(clip),
      fileBuilderOptions: u16(b, o + 68),
      fileDisplayOptions,
      displayed: (fileDisplayOptions & 0x2) !== 0,
      displayWords: Array.from({ length: 8 }, (_, g) => u16(b, o + 72 + 2 * g)),
      levelGroups: Array.from({ length: 8 }, (_, g) => [0, 1, 2, 3].map((i) => u16(b, o + 88 + 8 * g + 2 * i))),
      levelSymbologyMask: u16(b, o + 324),
    });
  }
  return { attachments, damaged };
}

/** Whether a clip polygon is the whole range (the rectangle MicroStation writes when nothing is clipped). */
function isFullRangeClip(clip: readonly (readonly [number, number])[]): boolean {
  if (clip.length === 0) return true;
  return clip.every(([x, y]) => Math.abs(x) === FULL_RANGE && Math.abs(y) === FULL_RANGE);
}

/** Characters from a byte run, cut at the first NUL. */
function latin1(b: Uint8Array, o: number, n: number): string {
  let s = "";
  for (let i = 0; i < n && o + i < b.length; i++) {
    const c = b[o + i];
    if (c === 0) break;
    s += String.fromCharCode(c);
  }
  return s;
}
