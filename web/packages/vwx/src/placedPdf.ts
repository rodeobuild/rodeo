// A PDF page placed in a drawing with File > Import PDF: a plug-in object (type 86) of the record format "__PDF". Its
// children hold the page and how much of it shows (docs/formats/vwx-objects.md, "Placed PDF pages"):
//   - an aux record tagged TDMD of kind "_fdp" ("pdf_"): the PDF file itself and which of its pages it is;
//   - a group tagged "rcll" ("llcr"): the crop, a shape in the object's own frame (absent when the whole page shows);
//   - a rectangle: the page's frame, in the object's own frame (LineLength wide, BoxWidth high, square to it).
// The page is drawn by the application (held.ts's setPageDrawer, app/placedPages.ts): this only finds and places it.

import { u16, u32 } from "./bytes.ts";
import type { Rec } from "./records.ts";
import type { BBox, Pt, Shape } from "./types.ts";

const RECT = 3;
const GROUP = 11;
const AUX = 76;
const AUX_TAG = 0x50;
const KIND_AT = 0x56;
const COUNT_AT = 0x5a;
/** the block's (u16 key, u32 offset) entries, whose offsets are counted from here too */
const ENTRIES = 0x60;
const TAG = "TDMD";
const KIND = "_fdp";
const CROP_GROUP = "rcll";
/** the PDF file's bytes, and the number of its page (from 1): Vectorworks stores the one page it placed */
const KEY_FILE = 1;
const KEY_PAGE = 4;
/** a value's type: an array of bytes, and of i32s */
const BYTES = 1;
const INTS = 8;
/** "%PDF" may follow up to this much of something else (a PDF reader allows it) */
const HEADER_WITHIN = 1024;

/** The part of a placed PDF page that shows. Fractions of the page: x from its left, y from its bottom, 0 to 1. */
export class PlacedPage {
  readonly #file: Uint8Array;

  constructor(
    file: Uint8Array,
    /** which page of the file it is, from 1 */
    readonly page: number,
    /** the part of the page the picture is of: all of it, or the box of its crop */
    readonly region: BBox,
    /** the crop's outline when it is not a rectangle square to the page; null when all of `region` shows */
    readonly outline: readonly Pt[] | null,
  ) {
    this.#file = file;
  }

  /** The PDF file, as its record holds it (a view, never a copy). */
  get file(): Uint8Array {
    return this.#file;
  }
}

/** What a placed PDF's object draws: its frame's record, its crop's, and the page (null when the file has none that can be found). */
export interface PlacedPdf {
  readonly frame: Rec;
  readonly crop: Rec | null;
  readonly page: PlacedPage | null;
}

const tagAt = (d: Uint8Array, at: number): string => (at + 4 <= d.length ? String.fromCharCode(d[at], d[at + 1], d[at + 2], d[at + 3]) : "");

function pdfBlock(plugin: Rec): Uint8Array | null {
  for (const c of plugin.children) if (c.type === AUX && tagAt(c.data, AUX_TAG) === TAG && tagAt(c.data, KIND_AT) === KIND) return c.data;
  return null;
}

/** Whether `plugin` (a plug-in object's record) is a placed PDF page. */
export function isPlacedPdf(plugin: Rec): boolean {
  return pdfBlock(plugin) !== null;
}

/** Whether `group`, a child of a placed PDF, is its crop. */
export function isPdfCrop(group: Rec): boolean {
  return group.type === GROUP && group.children.some((c) => c.type === AUX && tagAt(c.data, AUX_TAG) === CROP_GROUP);
}

/** The values the block holds under `key`: the array's bytes, when it is of `type` and lies in the record. */
function valuesOf(d: Uint8Array, key: number, type: number, size: number): Uint8Array | null {
  if (d.length < ENTRIES) return null;
  const n = u16(d, COUNT_AT);
  for (let i = 0; i < n && ENTRIES + 6 * i + 6 <= d.length; i++) {
    if (u16(d, ENTRIES + 6 * i) !== key) continue;
    const at = ENTRIES + u32(d, ENTRIES + 6 * i + 2);
    if (at + 6 > d.length || u16(d, at) !== type) return null;
    const end = at + 6 + u32(d, at + 2) * size;
    return end <= d.length ? d.subarray(at + 6, end) : null;
  }
  return null;
}

/** The PDF file and page number a `_fdp` block holds; null when it holds no PDF. */
export function readPdfBlock(d: Uint8Array): { file: Uint8Array; page: number } | null {
  const file = valuesOf(d, KEY_FILE, BYTES, 1);
  if (!file) return null;
  let found = false;
  for (let i = 0; i + 4 <= file.length && i < HEADER_WITHIN && !found; i++) found = file[i] === 0x25 && file[i + 1] === 0x50 && file[i + 2] === 0x44 && file[i + 3] === 0x46;
  if (!found) return null;
  const page = valuesOf(d, KEY_PAGE, INTS, 4);
  const n = page && page.length >= 4 ? u32(page, 0) : 1;
  return { file, page: n >= 1 && n <= 0x7fffffff ? n : 1 };
}

/** each block's pages by their crop: the same object for the same page as long as its record is in the drawing, which what is drawn of it is kept by */
const pages = new WeakMap<Uint8Array, Map<string, PlacedPage | null>>();

/**
 * What the placed PDF `plugin` draws, null for any other plug-in or one with no frame. `outlineOf` gives a crop's
 * outline and a frame's box in the object's own frame (model.ts's shapeOf, a curve sampled).
 */
export function placedPdfOf(plugin: Rec, outlineOf: (r: Rec) => { points: readonly Pt[]; bbox: BBox } | null): PlacedPdf | null {
  const block = pdfBlock(plugin);
  if (!block) return null;
  let frame: Rec | null = null;
  let crop: Rec | null = null;
  for (const c of plugin.children) {
    if (c.type === RECT) frame = c;
    else if (!crop && isPdfCrop(c)) crop = c.children.find((k) => k.type !== AUX && (outlineOf(k)?.points.length ?? 0) >= 3) ?? null;
  }
  const box = frame && outlineOf(frame)?.bbox;
  if (!frame || !box) return null;
  const w = box.x1 - box.x0;
  const h = box.y1 - box.y0;
  if (!(w > 0 && h > 0)) return { frame, crop, page: null };
  const outline = crop ? outlineOf(crop)!.points.map((p) => ({ x: (p.x - box.x0) / w, y: (p.y - box.y0) / h })) : null;
  let known = pages.get(block);
  if (!known) pages.set(block, (known = new Map()));
  const key = outline ? outline.map((p) => `${p.x},${p.y}`).join(" ") : "";
  let page = known.get(key);
  if (page === undefined) {
    const held = readPdfBlock(block);
    const region = outline ? regionOf(outline) : WHOLE;
    page = held && region ? new PlacedPage(held.file, held.page, region, outline && !isBox(outline, region) ? outline : null) : null;
    known.set(key, page);
  }
  return { frame, crop, page };
}

const WHOLE: BBox = { x0: 0, y0: 0, x1: 1, y1: 1 };
/** a crop this near the page's edge or its box's (in fractions of the page) is on it */
const NEAR = 1e-6;

/** The part of the page an outline's box covers; null when it is off the page. */
function regionOf(outline: readonly Pt[]): BBox | null {
  const b = { x0: 1, y0: 1, x1: 0, y1: 0 };
  for (const p of outline) {
    b.x0 = Math.min(b.x0, p.x);
    b.y0 = Math.min(b.y0, p.y);
    b.x1 = Math.max(b.x1, p.x);
    b.y1 = Math.max(b.y1, p.y);
  }
  const r = { x0: Math.max(0, b.x0), y0: Math.max(0, b.y0), x1: Math.min(1, b.x1), y1: Math.min(1, b.y1) };
  return r.x1 - r.x0 > NEAR && r.y1 - r.y0 > NEAR ? r : null;
}

/** Whether an outline is its box's four corners (cut to the page), so nothing in the box is hidden. */
function isBox(outline: readonly Pt[], r: BBox): boolean {
  const near = (v: number, edge: number, past: boolean): boolean => Math.abs(v - edge) <= NEAR || past;
  if (outline.length < 4 || outline.length > 5) return false;
  const sides = outline.map((p) => [near(p.x, r.x0, p.x < 0), near(p.x, r.x1, p.x > 1), near(p.y, r.y0, p.y < 0), near(p.y, r.y1, p.y > 1)]);
  return sides.every(([l, rt, b, t], i) => {
    const [nl, nr, nb, nt] = sides[(i + 1) % sides.length];
    return (l || rt) && (b || t) && ((l && nl) || (rt && nr) || (b && nb) || (t && nt));
  });
}

/**
 * A placed page's corners when its picture isn't upright in its box (turned or mirrored, by its own placement, a symbol's
 * or a viewport's), so it has to be drawn through them; null when stretching it over the box draws the same.
 */
export function turnedCorners(shape: Pick<Shape, "corners" | "bbox">): readonly Pt[] | null {
  const c = shape.corners;
  const b = shape.bbox;
  if (!c || !b) return null;
  const near = 1e-9 * Math.max(b.x1 - b.x0, b.y1 - b.y0);
  const at = (p: Pt, x: number, y: number): boolean => Math.abs(p.x - x) <= near && Math.abs(p.y - y) <= near;
  return at(c[0], b.x0, b.y0) && at(c[1], b.x1, b.y0) && at(c[2], b.x1, b.y1) && at(c[3], b.x0, b.y1) ? null : c;
}
