// PDF import, the reading side. openPdf (no DOM) finds a PDF file's pages, and page() draws one
// page's content into its vector paths, its text and its pictures, in page space: points, y up, the
// origin at the bottom left of the page as it is shown (its /Rotate applied). Paths keep the colours
// they print in and their line widths; curves are flattened; Form XObjects are followed. Text is
// read through each font's ToUnicode map or its encoding, and runs on one baseline are joined into
// one string. A picture is read when its edges run along the page's axes and its format is one read
// here: a JPEG as it is, other samples as PNG, an 8-bit soft mask as transparency. Rectangular clips
// cut what they cover; a clip that isn't a rectangle is noted and not applied. Optional content (PDF
// layers) hides its off groups and names what it draws. Dashes come through as line styles; caps,
// joins and mitre limits are read onto each path and noted when they aren't the defaults, since
// Rodeo's lines have no field for them. A gradient (axial or radial shading with type 2 functions)
// comes in as its middle colour. Annotations are drawn from their normal appearances. Turned
// pictures keep their corners and clip outline (the app redraws them at their angle), and other
// formats and other shadings are left out (and counted).
//
// Objects are found by scanning the file for "n g obj" and inside object streams, so a damaged
// cross-reference table doesn't matter; the last definition of an object wins, as an incremental
// update's would. Files encrypted with the standard security handler are opened with the empty user
// password (pdfCrypt.ts); one that needs a password is refused. Streams decode with the Flate, LZW, ASCII hex,
// ASCII85 and run-length filters, with PNG and TIFF predictors; fax (CCITT) and JBIG2 pictures decode to 1-bit rows.

import { crc32, setU32be } from "@rodeo.build/vwx/bytes";
import type { BBox, Pt } from "@rodeo.build/vwx/types";
import { STANDARD_ENCODINGS, STANDARD_WIDTHS } from "./pdfStandard.ts";
import { aglCodePoint, dingbatCodePoint, parseFontProgram, type FontProgram, type TrueTypeProgram } from "./pdfFont.ts";
import { collectionCharacters, embeddedCMap, predefinedCMap, predefinedCMapText, rawOf, type CMap } from "./pdfCMap.ts";
import { iccColor, iccCmykColor, labToSrgbFrom, type IccColor, type IccCmykColor } from "./pdfIcc.ts";
import { decodeJpegSamples, type JpegSamples } from "@rodeo.build/codecs";
import { splitJpx, splitJpxIndex, type JpxSplit } from "./pdfJpx.ts";
import { ccittFax, faxParms } from "./pdfFax.ts";
import { jbig2Detail } from "./pdfJbig2.ts";
import { decryptWith, openStandard, type CryptMethod, type StandardSecurity } from "./pdfCrypt.ts";
import { axialStrip, bandCount, boxOfPoints, boxesMeet, clipToConvex, discPolygon, FIT_SAMPLES, fitStops, mapPoints, STRIP_REACH, totalVariation } from "./pdfShading.ts";
import { meshPatches, meshTriangles, readMeshPatches, readMeshTriangles, type MeshLayout, type MeshPiece, type RgbOf } from "./pdfMesh.ts";
import { pictureShow } from "@rodeo.build/vwx/pictureFit";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

/** 0 to 1 each */
export interface PdfColor {
  r: number;
  g: number;
  b: number;
}

export interface PdfSubpath {
  points: Pt[];
  closed: boolean;
}

export interface PdfPath {
  subpaths: PdfSubpath[];
  /** null when it isn't stroked */
  stroke: PdfColor | null;
  /** null when it isn't filled */
  fill: PdfColor | null;
  /** stroke width in points (0 is the thinnest line the device draws) */
  width: number;
  /**
   * The dash pattern in points, in the form the DXF reader gives a line type: a dash is positive,
   * a gap negative and a dot 0. Empty when the line is solid. The phase is not kept.
   */
  dashes: readonly number[];
  /** line cap as the PDF's J gives it: 0 butt, 1 round, 2 square */
  cap: number;
  /** line join as the PDF's j gives it: 0 mitre, 1 round, 2 bevel */
  join: number;
  /** mitre limit as the PDF's M gives it */
  miter: number;
  /** the optional content group (PDF layer) the path is drawn in, when the file names one */
  layer?: string;
  /** how opaque the fill is, 0 to 1, when the page's graphics state (ExtGState /ca) makes it see-through; absent when opaque */
  fillOpacity?: number;
  /** how opaque the stroke is, 0 to 1 (ExtGState /CA), absent when opaque */
  strokeOpacity?: number;
  /**
   * A gradient fill for the path, when its shading fits Rodeo's gradient exactly (see PdfGradient). `fill` is then the
   * shading's middle colour, for a reader that paints one colour.
   */
  gradient?: PdfGradient;
}

/**
 * A gradient fill: an axial shading, or a radial one whose circles share a centre and start from radius 0, as Rodeo's
 * gradient maps it. `origin` and `u` are in page points (y up), as are `v` and the points everywhere else: a linear
 * gradient runs from `origin` to `u`, a radial one is centred on `origin` and reaches `u`, and `v` is `u` turned a
 * quarter turn about `origin` (the mapping keeps its three points, as the renderer's gradient does). `shape` is 1 for a
 * linear gradient and 2 for a radial one, as Rodeo's fill mapping numbers them. Each stop is a colour at a place along
 * the gradient, 0 to 1, in sRGB, and a straight blend runs between neighbouring stops (it is within one level of the
 * shading everywhere: see fitStops in pdfShading.ts).
 */
export interface PdfGradient {
  shape: 1 | 2;
  origin: Pt;
  u: Pt;
  v: Pt;
  stops: { at: number; color: PdfColor }[];
}

/** A path's or text's opacity (0 to 1, absent when opaque) as a drawing attribute's percentage. */
/** The opacity as a whole percent (pdf.wasm's operation 251), or opacityPercentTs's where no module is in use. */
export function opacityPercent(opacity: number | undefined): number {
  const got = wasm.call(251, [opacity === undefined ? 0 : 1, opacity ?? 0]);
  return got === NO_WASM ? opacityPercentTs(opacity) : (got as number);
}

/** opacityPercent in TypeScript (the module's operation 251 is the same steps, rust/src/small.rs). */
export function opacityPercentTs(opacity: number | undefined): number {
  return opacity === undefined ? 100 : Math.round(Math.max(0, Math.min(1, opacity)) * 100);
}

/** How a page is read. `gradients` (on by default) brings an axial or concentric radial shading in as one gradient fill; off, it comes in as bands. */
export interface PageOptions {
  gradients?: boolean;
}

export interface PdfText {
  /** start of the baseline */
  at: Pt;
  /** of the baseline, degrees anticlockwise */
  angle: number;
  /** points */
  size: number;
  /** how far the text runs along its baseline, points, by the widths of the font it is set in (none from a reader that doesn't know them) */
  width?: number;
  text: string;
  color: PdfColor;
  /** how opaque the text is, 0 to 1 (the fill's /ca, or the stroke's /CA for outlined text), absent when opaque */
  opacity?: number;
  /** the optional content group (PDF layer) the text is drawn in, when the file names one */
  layer?: string;
  /** the font's face name, and whether it is bold or italic, when the reader knows them (EMF's do); placed texts take them */
  face?: string;
  bold?: boolean;
  italic?: boolean;
}

/** A picture on the page: the box it fills, in page points, and its pixels. */
export interface PdfPicture {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  mime: "image/png" | "image/jpeg";
  bytes: Uint8Array;
  /** pixels */
  width: number;
  height: number;
  /** a JPEG's transparency, one byte a pixel (a PNG keeps its own) */
  alpha?: { width: number; height: number; bytes: Uint8Array };
  /** how many of the page's paths were painted before it: it lies over those and beneath the rest */
  over: number;
  /** the optional content group (PDF layer) the picture is drawn in, when the file names one */
  layer?: string;
  /** how opaque the picture is, 0 to 1, when the graphics state's /ca makes it see-through; absent when opaque */
  opacity?: number;
  /**
   * A JPEG that a rectangular clip crosses: the part of it that shows. The reader can't decode a JPEG,
   * so `box` is then the whole picture's box and the app cuts the picture to these pixels (its
   * columns from `x`, its rows from `y` down from the top) and to `cut.box` on the page. Absent when
   * the whole picture shows; a PNG is cut here and never has this.
   */
  cut?: PictureCut;
  /**
   * A turned picture (its matrix's b or c not zero): its four corners on the page, in the order pictureFit.ts takes
   * them: the picture's bottom left, bottom right, top right and top left (corner 0 is the unit square's (0, 0) under
   * the matrix). `box` is then the axis box of the corners, and the app redraws the picture at its angle (pdfPage.ts).
   * Absent for a picture square to the axes.
   */
  corners?: Pt[];
  /** a turned picture's clip outline on the page, when one clip is in force and it gives one outline (a rectangle, or the one path that isn't) */
  clipOutline?: Pt[];
}

/** The part of a picture a clip lets through: pixels from the top left of the picture, and the box they fill on the page. */
export interface PictureCut {
  x: number;
  y: number;
  width: number;
  height: number;
  box: BBox;
}

/** A transparency group a page declares (its /Group). Read as data: nothing is isolated or knocked out. */
export interface PdfGroup {
  /** the group's colour space's name, when it is a name */
  colorSpace: string | null;
  isolated: boolean;
  knockout: boolean;
}

/** An interactive form's text field and the widget it shows in on this page. */
export interface PdfField {
  /** the field's full name: its /T entries down the /Parent chain, joined with dots */
  name: string;
  /** the field's /V (inherited down the chain) as text, or null when it has no value */
  value: string | null;
  /** the widget's box, in page points */
  box: BBox;
  /** whether the value was drawn as text (the widget had no appearance, or the file asks for appearances to be made) */
  drawn: boolean;
}

export interface PdfPage {
  /** points */
  width: number;
  height: number;
  /**
   * The print boxes the page declares, in the file's default user space (not turned or scaled), or null
   * for each one it doesn't give. They are data: Rodeo draws the page within its crop box, not these.
   */
  printBoxes?: { bleed: BBox | null; trim: BBox | null; art: BBox | null };
  /** the page's /Group, a transparency group, or null (optional: pages from other readers, such as EMF, have none) */
  group?: PdfGroup | null;
  paths: PdfPath[];
  texts: PdfText[];
  /** in paint order, so the first lies beneath the rest */
  pictures: PdfPicture[];
  /** the text fields with a widget on this page (none when the file has no form) */
  fields?: PdfField[];
  /** the form's /NeedAppearances flag: when true, a text field's value is drawn as text instead of its widget's appearance */
  needAppearances?: boolean;
  /** what was left out, by kind */
  skipped: Record<string, number>;
  /** the names of the optional content groups the paths, texts and pictures are drawn in, in paint order */
  layers: string[];
  /** things the file does that Rodeo reads but does not apply, one sentence each (a non-rectangular clip, say) */
  notes: string[];
  /** how many Type 3 glyph procedures were run on the page (their paths and pictures are in the page's own lists) */
  type3Glyphs?: number;
}

/** The document information: the trailer's /Info entries and the XMP title, as text. Data only; the drawing's name is the file's. */
export interface PdfInfo {
  title: string | null;
  author: string | null;
  subject: string | null;
  keywords: string | null;
  creator: string | null;
  producer: string | null;
  creationDate: string | null;
  modDate: string | null;
  /** dc:title from the catalogue's XMP metadata stream (the first language's text), or null */
  xmpTitle: string | null;
}

/** Entries of the document catalogue that Rodeo does not draw, read as data: the outline, the page labels and the embedded files' names. */
export interface PdfCatalogue {
  /** the outline root's /Count made positive (0 when it gives none), or null when there is no outline */
  outlines: number | null;
  /** whether the file has page labels (/PageLabels) */
  pageLabels: boolean;
  /** the names of the files embedded in the document (/Names /EmbeddedFiles), in name-tree order */
  embeddedFiles: string[];
}

export interface PdfFile {
  readonly pages: number;
  /** the document information (all null when the file has none) */
  info: PdfInfo;
  /** the catalogue's entries Rodeo reads as data (empty when the file has no catalogue) */
  catalogue: PdfCatalogue;
  /** the security handler, when the file is encrypted (it was opened with the empty user password); null otherwise */
  encryption: EncryptionInfo | null;
  /** page `n`, 0-based */
  page(n: number, options?: PageOptions): Promise<PdfPage>;
}

/**
 * The most pixels a picture may have: past this no browser canvas holds it to draw it (16,384 px a side,
 * 268 million px in all), so the picture is left out and counted.
 */
const MAX_PICTURE_PIXELS = 16_384 * 16_384;
/** deepest Form XObject nesting that is followed */
const MAX_FORM_DEPTH = 12;

/**
 * How many Type 3 glyph procedures one page runs. A glyph is a small drawing, but a page of a bitmap font can
 * show tens of thousands of characters, so the rest are left out and counted.
 */
export const MAX_TYPE3_GLYPHS = 50_000;

/** The operators that set a colour, which a Type 3 glyph that starts with d1 is not allowed to change. */
const COLOUR_OPS = new Set(["g", "G", "rg", "RG", "k", "K", "cs", "CS", "sc", "SC", "scn", "SCN"]);

/** One character a Type 3 font shows: its glyph procedure's code, and the matrix from its glyph space to the page. */
interface Type3Glyph {
  font: Font;
  code: number;
  ctm: M6;
}

/** What a page's Type 3 glyphs share: how many procedures have run, the fonts running now, and each decoded procedure. */
interface Type3State {
  glyphs: number;
  active: Set<Dict>;
  bodies: Map<Stream, Uint8Array>;
  /** what was left out by the glyph runs, counted here so a glyph run inside a pattern is counted too */
  skipped: Record<string, number>;
  /** set when an ExtGState with a soft mask is applied inside a glyph, whose mask is not read */
  masked: boolean;
}
/** a path with more subpaths than this isn't searched for holes: each subpath is its own shape */
export const MAX_NESTED_SUBPATHS = 200;

// ---- objects -------------------------------------------------------------------------------

export class Name {
  constructor(readonly v: string) {}
}
export class Ref {
  constructor(
    readonly num: number,
    readonly gen: number,
  ) {}
}
export class Op {
  constructor(readonly v: string) {}
}
export class Stream {
  constructor(
    readonly dict: Dict,
    readonly raw: Uint8Array,
  ) {}
}
export type Dict = Map<string, Obj>;
export type Obj = null | boolean | number | Name | Uint8Array | Obj[] | Dict | Ref | Stream;

const isDict = (o: unknown): o is Dict => o instanceof Map;
const nameOf = (o: Obj | undefined): string | null => (o instanceof Name ? o.v : null);
const num = (o: Obj | undefined, dflt = 0): number => (typeof o === "number" && Number.isFinite(o) ? o : dflt);

// ---- lexer ---------------------------------------------------------------------------------

const SPACE = new Uint8Array(256);
for (const c of [0, 9, 10, 12, 13, 32]) SPACE[c] = 1;
const DELIM = new Uint8Array(256);
for (const c of "()<>[]{}/%") DELIM[c.charCodeAt(0)] = 1;

const hexValue = (c: number): number => (c >= 48 && c <= 57 ? c - 48 : c >= 65 && c <= 70 ? c - 55 : c >= 97 && c <= 102 ? c - 87 : -1);

export class Lexer {
  constructor(
    readonly b: Uint8Array,
    public pos = 0,
  ) {}

  skipSpace(): void {
    const b = this.b;
    while (this.pos < b.length) {
      const c = b[this.pos];
      if (SPACE[c]) this.pos++;
      else if (c === 37) {
        while (this.pos < b.length && b[this.pos] !== 10 && b[this.pos] !== 13) this.pos++;
      } else break;
    }
  }

  /** The next token: a number, name, string or keyword (structural marks are keywords too); undefined at the end. */
  token(): number | Name | Uint8Array | Op | undefined {
    this.skipSpace();
    const b = this.b;
    if (this.pos >= b.length) return undefined;
    const c = b[this.pos];
    if (c === 47) return this.name();
    if (c === 40) return this.literal();
    if (c === 60) {
      if (b[this.pos + 1] === 60) {
        this.pos += 2;
        return new Op("<<");
      }
      return this.hex();
    }
    if (c === 62 && b[this.pos + 1] === 62) {
      this.pos += 2;
      return new Op(">>");
    }
    if (c === 91 || c === 93 || c === 123 || c === 125) {
      this.pos++;
      return new Op(String.fromCharCode(c));
    }
    const start = this.pos;
    while (this.pos < b.length && !SPACE[b[this.pos]] && !DELIM[b[this.pos]]) this.pos++;
    if (this.pos === start) {
      // a stray delimiter such as ")" or ">"
      this.pos++;
      return new Op(String.fromCharCode(c));
    }
    let s = "";
    for (let i = start; i < this.pos; i++) s += String.fromCharCode(b[i]);
    if ((c >= 48 && c <= 57) || c === 43 || c === 45 || c === 46) {
      const n = parseFloat(s.replace(/^([+-])+/, "$1").replace(/(\..*)\./g, "$1"));
      return Number.isFinite(n) ? n : 0;
    }
    return new Op(s);
  }

  private name(): Name {
    const b = this.b;
    this.pos++;
    let s = "";
    while (this.pos < b.length && !SPACE[b[this.pos]] && !DELIM[b[this.pos]]) {
      const c = b[this.pos];
      if (c === 35 && hexValue(b[this.pos + 1]) >= 0 && hexValue(b[this.pos + 2]) >= 0) {
        s += String.fromCharCode(hexValue(b[this.pos + 1]) * 16 + hexValue(b[this.pos + 2]));
        this.pos += 3;
      } else {
        s += String.fromCharCode(c);
        this.pos++;
      }
    }
    return new Name(s);
  }

  private literal(): Uint8Array {
    const b = this.b;
    this.pos++;
    const out: number[] = [];
    let depth = 1;
    while (this.pos < b.length) {
      const c = b[this.pos++];
      if (c === 92) {
        const e = b[this.pos++];
        const simple: Record<number, number> = { 110: 10, 114: 13, 116: 9, 98: 8, 102: 12, 40: 40, 41: 41, 92: 92 };
        if (e in simple) out.push(simple[e]);
        else if (e >= 48 && e <= 55) {
          let v = e - 48;
          for (let k = 0; k < 2 && b[this.pos] >= 48 && b[this.pos] <= 55; k++) v = v * 8 + (b[this.pos++] - 48);
          out.push(v & 255);
        } else if (e === 13) {
          if (b[this.pos] === 10) this.pos++;
        } else if (e !== 10) out.push(e);
      } else if (c === 40) {
        depth++;
        out.push(c);
      } else if (c === 41) {
        if (--depth === 0) break;
        out.push(c);
      } else out.push(c);
    }
    return Uint8Array.from(out);
  }

  private hex(): Uint8Array {
    const b = this.b;
    this.pos++;
    const out: number[] = [];
    let hi = -1;
    while (this.pos < b.length && b[this.pos] !== 62) {
      const v = hexValue(b[this.pos++]);
      if (v < 0) continue;
      if (hi < 0) hi = v;
      else {
        out.push(hi * 16 + v);
        hi = -1;
      }
    }
    this.pos++;
    if (hi >= 0) out.push(hi * 16);
    return Uint8Array.from(out);
  }

  /** The next object; keywords other than true, false and null come back as Op. */
  object(): Obj | Op | undefined {
    const t = this.token();
    if (typeof t === "number") {
      // "n g R" is a reference
      const save = this.pos;
      const g = this.token();
      if (typeof g === "number") {
        const r = this.token();
        if (r instanceof Op && r.v === "R") return new Ref(t, g);
      }
      this.pos = save;
      return t;
    }
    if (!(t instanceof Op)) return t;
    switch (t.v) {
      case "[": {
        const arr: Obj[] = [];
        for (;;) {
          const o = this.object();
          if (o === undefined || (o instanceof Op && o.v === "]")) return arr;
          if (!(o instanceof Op)) arr.push(o);
        }
      }
      case "<<": {
        const d: Dict = new Map();
        for (;;) {
          const k = this.object();
          if (k === undefined || (k instanceof Op && k.v === ">>")) return d;
          if (!(k instanceof Name)) continue;
          const v = this.object();
          if (v === undefined) return d;
          if (v instanceof Op) {
            if (v.v === ">>") return d;
            continue;
          }
          d.set(k.v, v);
        }
      }
      case "true":
        return true;
      case "false":
        return false;
      case "null":
        return null;
      default:
        return t;
    }
  }
}

// ---- filters -------------------------------------------------------------------------------

export function concatBytes(parts: readonly Uint8Array[]): Uint8Array {
  let n = 0;
  for (const p of parts) n += p.length;
  const out = new Uint8Array(n);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** Flate: a zlib stream (or a bare deflate one); a damaged one gives what came out before the damage. */
export async function inflate(data: Uint8Array): Promise<Uint8Array> {
  const zlib = data.length >= 2 && (data[0] & 0x0f) === 8 && ((data[0] << 8) | data[1]) % 31 === 0;
  const ds = new DecompressionStream(zlib ? "deflate" : "deflate-raw");
  const writer = ds.writable.getWriter();
  writer.write(data as BufferSource).catch(() => undefined);
  writer.close().catch(() => undefined);
  const reader = ds.readable.getReader();
  const parts: Uint8Array[] = [];
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
    }
  } catch {
    // trailing junk or a truncated stream: keep what was decoded
  }
  return concatBytes(parts);
}

export function lzw(data: Uint8Array, earlyChange: number): Uint8Array {
  const out: number[] = [];
  let table: Uint8Array[] = [];
  const reset = (): void => {
    table = [];
    for (let i = 0; i < 256; i++) table.push(Uint8Array.of(i));
    table.push(new Uint8Array(0), new Uint8Array(0));
  };
  reset();
  let bits = 9;
  let buf = 0;
  let have = 0;
  let prev: Uint8Array | null = null;
  for (let i = 0; i < data.length; i++) {
    buf = (buf << 8) | data[i];
    have += 8;
    while (have >= bits) {
      const code = (buf >> (have - bits)) & ((1 << bits) - 1);
      have -= bits;
      buf &= (1 << have) - 1;
      if (code === 256) {
        reset();
        bits = 9;
        prev = null;
        continue;
      }
      if (code === 257) return Uint8Array.from(out);
      let entry: Uint8Array;
      if (code < table.length) entry = table[code];
      else if (prev) entry = Uint8Array.from([...prev, prev[0]]);
      else return Uint8Array.from(out);
      for (const v of entry) out.push(v);
      if (prev) table.push(Uint8Array.from([...prev, entry[0]]));
      prev = entry;
      const next = table.length + earlyChange;
      if (next >= 1 << bits && bits < 12) bits++;
    }
  }
  return Uint8Array.from(out);
}

export function asciiHex(data: Uint8Array): Uint8Array {
  const out: number[] = [];
  let hi = -1;
  for (const c of data) {
    if (c === 62) break;
    const v = hexValue(c);
    if (v < 0) continue;
    if (hi < 0) hi = v;
    else {
      out.push(hi * 16 + v);
      hi = -1;
    }
  }
  if (hi >= 0) out.push(hi * 16);
  return Uint8Array.from(out);
}

export function ascii85(data: Uint8Array): Uint8Array {
  const out: number[] = [];
  const group: number[] = [];
  let i = 0;
  if (data[0] === 60 && data[1] === 126) i = 2;
  const flush = (n: number): void => {
    let v = 0;
    for (let k = 0; k < 5; k++) v = v * 85 + (k < group.length ? group[k] : 84);
    for (let k = 0; k < n; k++) out.push((v >>> (24 - 8 * k)) & 255);
    group.length = 0;
  };
  for (; i < data.length; i++) {
    const c = data[i];
    if (c === 126) break;
    if (SPACE[c]) continue;
    if (c === 122 && group.length === 0) {
      out.push(0, 0, 0, 0);
      continue;
    }
    if (c < 33 || c > 117) continue;
    group.push(c - 33);
    if (group.length === 5) flush(4);
  }
  if (group.length > 1) flush(group.length - 1);
  return Uint8Array.from(out);
}

export function runLength(data: Uint8Array): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < data.length; ) {
    const n = data[i++];
    if (n === 128) break;
    if (n < 128) {
      for (let k = 0; k <= n && i < data.length; k++) out.push(data[i++]);
    } else {
      const v = data[i++];
      for (let k = 0; k < 257 - n; k++) out.push(v);
    }
  }
  return Uint8Array.from(out);
}

export function unpredict(data: Uint8Array, parms: Dict | null): Uint8Array {
  const predictor = num(parms?.get("Predictor"), 1);
  if (predictor < 2) return data;
  const colors = num(parms?.get("Colors"), 1);
  const bpc = num(parms?.get("BitsPerComponent"), 8);
  const columns = num(parms?.get("Columns"), 1);
  const bpp = Math.max(1, Math.ceil((colors * bpc) / 8));
  const row = Math.ceil((columns * colors * bpc) / 8);
  if (predictor === 2) {
    if (bpc !== 8) return data;
    // a row of no bytes would loop forever (r += row never moves): no picture, no change
    if (row < 1) return data;
    const out = data.slice();
    for (let r = 0; r + row <= out.length; r += row) for (let i = bpp; i < row; i++) out[r + i] = (out[r + i] + out[r + i - bpp]) & 255;
    return out;
  }
  // PNG: each row starts with its filter type
  const rows = Math.floor(data.length / (row + 1));
  const out = new Uint8Array(rows * row);
  for (let r = 0; r < rows; r++) {
    const type = data[r * (row + 1)];
    const src = r * (row + 1) + 1;
    const at = r * row;
    for (let i = 0; i < row; i++) {
      const left = i >= bpp ? out[at + i - bpp] : 0;
      const up = r > 0 ? out[at - row + i] : 0;
      const corner = r > 0 && i >= bpp ? out[at - row + i - bpp] : 0;
      const x = data[src + i];
      let v = x;
      if (type === 1) v = x + left;
      else if (type === 2) v = x + up;
      else if (type === 3) v = x + ((left + up) >> 1);
      else if (type === 4) {
        const p = left + up - corner;
        const pa = Math.abs(p - left);
        const pb = Math.abs(p - up);
        const pc = Math.abs(p - corner);
        v = x + (pa <= pb && pa <= pc ? left : pb <= pc ? up : corner);
      }
      out[at + i] = v & 255;
    }
  }
  return out;
}

export class UnsupportedFilter extends Error {}

const ascii = (s: string): Uint8Array => Uint8Array.from(s, (c) => c.charCodeAt(0));
const OBJ = ascii("obj");
const TRAILER = ascii("trailer");
const ENDSTREAM = ascii("endstream");
const OBJSTM = ascii("/ObjStm");
const XREF = ascii("/XRef");

/** Where `pat` first occurs in `b` from `from` up to `to`, or −1. */
export function indexOf(b: Uint8Array, pat: Uint8Array, from = 0, to = b.length): number {
  const last = Math.min(to, b.length) - pat.length;
  outer: for (let i = Math.max(0, from); i <= last; i++) {
    if (b[i] !== pat[0]) continue;
    for (let k = 1; k < pat.length; k++) if (b[i + k] !== pat[k]) continue outer;
    return i;
  }
  return -1;
}

/** Where `pat` last occurs in `b`, or −1. */
export function lastIndexOf(b: Uint8Array, pat: Uint8Array): number {
  outer: for (let i = b.length - pat.length; i >= 0; i--) {
    for (let k = 0; k < pat.length; k++) if (b[i + k] !== pat[k]) continue outer;
    return i;
  }
  return -1;
}

const isDigit = (c: number): boolean => c >= 48 && c <= 57;
const isLetter = (c: number): boolean => (c | 32) >= 97 && (c | 32) <= 122;

/** Each "n g obj" in the file, as [n, where its object starts, g], in file order. */
export function scanObjects(b: Uint8Array): [number, number, number][] {
  const out: [number, number, number][] = [];
  for (let i = indexOf(b, OBJ); i >= 0; i = indexOf(b, OBJ, i + 3)) {
    const after = b[i + 3];
    if (after !== undefined && !SPACE[after] && !DELIM[after]) continue;
    // back over: space, the generation's digits, space, the object number's digits
    let j = i - 1;
    if (!SPACE[b[j]]) continue;
    while (j >= 0 && SPACE[b[j]]) j--;
    if (!isDigit(b[j])) continue;
    const genEnd = j + 1;
    while (j >= 0 && isDigit(b[j])) j--;
    const genStart = j + 1;
    if (genEnd - genStart > 5) continue;
    let g = 0;
    for (let k = genStart; k < genEnd; k++) g = g * 10 + (b[k] - 48);
    if (!SPACE[b[j]]) continue;
    while (j >= 0 && SPACE[b[j]]) j--;
    const end = j + 1;
    if (!isDigit(b[j])) continue;
    while (j >= 0 && isDigit(b[j])) j--;
    // the number may follow a keyword with no space, as "endobj4 0 obj" does in some writers' linearized files
    if (j >= 0 && !SPACE[b[j]] && !DELIM[b[j]] && !isLetter(b[j])) continue;
    if (end - (j + 1) > 10) continue;
    let n = 0;
    for (let k = j + 1; k < end; k++) n = n * 10 + (b[k] - 48);
    out.push([n, i + 3, g]);
  }
  return out;
}

// ---- the file ------------------------------------------------------------------------------

/** How a file's strings and streams are encrypted, once its standard security handler is open. */
interface CryptState {
  key: Uint8Array;
  /** the method for strings and for streams; null when that is Identity (not encrypted) */
  str: CryptMethod | null;
  stm: CryptMethod | null;
  /** the crypt filters (/CF) by name, for a stream's /Crypt filter */
  filters: Map<string, CryptMethod | null>;
  /** /EncryptMetadata: false leaves the metadata streams as they are */
  metadata: boolean;
  /** the object number of the encryption dictionary, which is never encrypted */
  dictNum: number | null;
}

/** What the file's security handler says, for the reader's result: it is logged, and nothing is kept back. */
export interface EncryptionInfo {
  /** the handler and its cipher, for example "standard, revision 4, AES-128" */
  handler: string;
  /** the operations the file restricts (/P), in words */
  restricted: string[];
}

/** The permission bits of /P that name an operation, and the word for each (ISO 32000-1 Table 22). */
const PERMISSION_BITS: [number, string][] = [
  [4, "printing"],
  [8, "changing the document"],
  [16, "copying"],
  [32, "adding annotations and form fields"],
  [256, "filling form fields"],
  [512, "extracting for accessibility"],
  [1024, "assembling the document"],
  [2048, "printing at high quality"],
];

const bytesOf = (o: Obj | undefined): Uint8Array => (o instanceof Uint8Array ? o : new Uint8Array(0));

export class Reader {
  private readonly at = new Map<number, number>();
  /** the generation number each object is defined with, from its "n g obj" line */
  private readonly gens = new Map<number, number>();
  /** the file's trailer, once it is found */
  trailer: Dict | null = null;
  /** the security handler's state, when the file is encrypted */
  private crypt: CryptState | null = null;
  /** the security handler's description, when the file is encrypted */
  encryption: EncryptionInfo | null = null;
  /** objects an update's cross-reference section frees, by number: the offset of the newest section that frees each */
  private readonly freed = new Map<number, number>();
  private readonly packed = new Map<number, { data: Uint8Array; pos: number }>();
  private readonly cache = new Map<number, Obj>();
  private readonly decoded = new WeakMap<Stream, Promise<Uint8Array>>();
  /** JBIG2 pictures decoded with some of their segments left out (a kind Rodeo doesn't decode, or damaged) */
  readonly partlyDecoded = new WeakSet<Stream>();

  constructor(readonly bytes: Uint8Array) {}

  /** the numbers of every object the file defines, plain or packed in an object stream, in order */
  numbers(): number[] {
    return [...new Set([...this.at.keys(), ...this.packed.keys()])].sort((a, b) => a - b);
  }

  /** Indexes every object, finds the catalogue and returns it; null when the file has none (its pages may still be found by scan). */
  async open(): Promise<Dict | null> {
    const b = this.bytes;
    if (indexOf(b, ascii("%PDF"), 0, 1024) < 0) throw new Error("this isn't a PDF file");
    const streams: number[] = [];
    for (const [n, pos, gen] of scanObjects(b)) {
      this.at.set(n, pos);
      this.gens.set(n, gen);
      if (indexOf(b, OBJSTM, pos, pos + 400) >= 0) streams.push(n);
    }

    // the cross-reference sections, newest first, say which objects were deleted since the file was made
    await this.readFreed();

    let trailer: Dict | null = null;
    const t = lastIndexOf(b, TRAILER);
    if (t >= 0) {
      const d = new Lexer(this.bytes, t + 7).object();
      if (isDict(d) && d.has("Root")) trailer = d;
    }
    if (!trailer) {
      // a cross-reference stream holds the trailer's entries; the last one is the newest
      let best = -1;
      for (const [n, pos] of this.at) {
        if (pos < best || indexOf(b, XREF, pos, pos + 400) < 0) continue;
        const s = this.get(new Ref(n, 0));
        if (s instanceof Stream && s.dict.has("Root")) {
          trailer = s.dict;
          best = pos;
        }
      }
    }
    this.trailer = trailer;
    // the security handler is opened before any object stream is read, since a stream is encrypted too
    if (trailer?.has("Encrypt")) this.unlock(trailer, trailer.get("Encrypt") ?? null);

    // objects packed in object streams; a plain definition of the same number wins
    for (const n of streams) {
      const s = this.get(new Ref(n, 0));
      if (!(s instanceof Stream) || nameOf(s.dict.get("Type")) !== "ObjStm") continue;
      let data: Uint8Array;
      try {
        data = await this.decode(s);
      } catch {
        continue;
      }
      const count = num(this.get(s.dict.get("N")));
      const first = num(this.get(s.dict.get("First")));
      const lex = new Lexer(data);
      for (let i = 0; i < count; i++) {
        const objNum = lex.token();
        const off = lex.token();
        if (typeof objNum !== "number" || typeof off !== "number") break;
        if (!this.at.has(objNum)) this.packed.set(objNum, { data, pos: first + off });
      }
    }

    let root = trailer ? this.get(trailer.get("Root")) : null;
    if (!isDict(root)) {
      for (const n of [...this.at.keys(), ...this.packed.keys()]) {
        const d = this.get(new Ref(n, 0));
        if (isDict(d) && nameOf(d.get("Type")) === "Catalog") {
          root = d;
          break;
        }
      }
    }
    return isDict(root) ? root : null;
  }

  /**
   * Opens the standard security handler the trailer's /Encrypt names, with the empty user password. A
   * file that needs a user password is refused, and so is a handler other than the standard one. The
   * object cache is cleared, so nothing read before this is kept with its strings still encrypted.
   */
  private unlock(trailer: Dict, encRef: Obj): void {
    const enc = this.get(encRef);
    if (!isDict(enc)) throw new Error("this PDF is encrypted, so it can't be read");
    if (nameOf(this.get(enc.get("Filter"))) !== "Standard") throw new Error("this PDF is encrypted with a security handler Rodeo doesn't read");
    const v = num(this.get(enc.get("V")));
    const revision = num(this.get(enc.get("R")));
    if (v < 1 || v > 5 || revision < 2 || revision > 6) throw new Error(`this PDF is encrypted in a way Rodeo doesn't read (V ${v}, R ${revision})`);
    const cfDict = this.get(enc.get("CF"));
    const cf: Dict = isDict(cfDict) ? cfDict : new Map();
    // each named crypt filter's method and key length (in bytes, from its /Length in bits or bytes)
    const named = (name: string): { method: CryptMethod | null; keyBytes: number | null } => {
      if (name === "Identity") return { method: null, keyBytes: null };
      const d = this.get(cf.get(name));
      if (!isDict(d)) throw new Error(`this PDF names a crypt filter (${name}) it doesn't define`);
      const len = num(this.get(d.get("Length")), 0);
      const keyBytes = len === 0 ? null : len >= 40 ? len / 8 : len;
      switch (nameOf(this.get(d.get("CFM")))) {
        case "V2":
          return { method: "rc4", keyBytes };
        case "AESV2":
          return { method: "aesv2", keyBytes: 16 };
        case "AESV3":
          return { method: "aesv3", keyBytes: 32 };
        case "None":
          return { method: null, keyBytes };
        default:
          throw new Error(`this PDF's crypt filter ${name} uses a method Rodeo doesn't read`);
      }
    };
    const filters = new Map<string, CryptMethod | null>();
    for (const k of cf.keys()) filters.set(k, named(k).method);
    let str: CryptMethod | null = "rc4";
    let stm: CryptMethod | null = "rc4";
    let keyBytes = num(this.get(enc.get("Length")), 40) / 8;
    if (v === 1) keyBytes = 5;
    if (v >= 4) {
      const strName = nameOf(this.get(enc.get("StrF"))) ?? "Identity";
      const stmName = nameOf(this.get(enc.get("StmF"))) ?? "Identity";
      const s = named(strName);
      const t = named(stmName);
      str = s.method;
      stm = t.method;
      keyBytes = v === 5 ? 32 : (t.keyBytes ?? s.keyBytes ?? 16);
    }
    const id = this.get(trailer.get("ID"));
    const id0 = Array.isArray(id) ? bytesOf(this.get(id[0])) : new Uint8Array(0);
    const metadata = this.get(enc.get("EncryptMetadata")) !== false;
    const sec: StandardSecurity = {
      revision,
      keyBytes,
      o: bytesOf(this.get(enc.get("O"))),
      u: bytesOf(this.get(enc.get("U"))),
      ue: bytesOf(this.get(enc.get("UE"))),
      p: num(this.get(enc.get("P"))),
      id0,
      encryptMetadata: metadata,
    };
    const key = openStandard(sec);
    if (!key) throw new Error("this PDF is protected with a password, so it can't be read");
    const name = (m: CryptMethod | null): string => (m === "aesv3" ? "AES-256" : m === "aesv2" ? "AES-128" : m === "rc4" ? `RC4 ${keyBytes * 8}-bit` : "no cipher");
    const cipher = str === stm ? name(stm) : `${name(stm)} streams, ${name(str)} strings`;
    this.crypt = { key, str, stm, filters, metadata, dictNum: encRef instanceof Ref ? encRef.num : null };
    const restricted = PERMISSION_BITS.filter(([bit]) => (sec.p & bit) === 0).map(([, word]) => word);
    this.encryption = { handler: `standard, revision ${revision}, ${cipher}`, restricted };
    this.cache.clear();
  }

  /**
   * Undoes the encryption of one object's strings, its stream and the strings inside its dictionary.
   * An object stream's packed objects are not encrypted again, and the encryption dictionary and
   * the cross-reference streams are never encrypted (ISO 32000-1 §7.6.1).
   */
  private decryptObject(num: number, v: Obj): Obj {
    const c = this.crypt;
    if (!c || num === c.dictNum) return v;
    const gen = this.gens.get(num) ?? 0;
    const strings = (x: Obj): Obj => {
      if (x instanceof Uint8Array) return c.str ? decryptWith(c.str, c.key, num, gen, x) : x;
      if (Array.isArray(x)) return x.map(strings);
      if (isDict(x)) {
        const out: Dict = new Map();
        for (const [k, y] of x) out.set(k, strings(y));
        return out;
      }
      return x;
    };
    if (!(v instanceof Stream)) return strings(v);
    const type = nameOf(this.get(v.dict.get("Type")));
    if (type === "XRef" || (type === "Metadata" && !c.metadata)) return v;
    const dict = strings(v.dict) as Dict;
    // a /Crypt filter names the crypt filter for this stream; /Identity leaves it as it is
    let method = c.stm;
    if (this.filtersOf(v)[0] === "Crypt") {
      const parms = this.get(v.dict.get("DecodeParms") ?? v.dict.get("DP"));
      const first = Array.isArray(parms) ? this.get(parms[0]) : parms;
      const name = isDict(first) ? (nameOf(this.get(first.get("Name"))) ?? "Identity") : "Identity";
      method = name === "Identity" ? null : (c.filters.get(name) ?? null);
    }
    if (!method) return new Stream(dict, v.raw);
    return new Stream(dict, decryptWith(method, c.key, num, gen, v.raw));
  }

  /**
   * Follows the /Prev chain of cross-reference sections from the last startxref, a classic table or a
   * cross-reference stream each, and records every object a section frees. Only the newest section
   * that mentions an object counts, and a free entry only deletes an object defined before that
   * section (a later definition brings it back). A damaged chain stops where it breaks.
   */
  private async readFreed(): Promise<void> {
    const b = this.bytes;
    const sx = lastIndexOf(b, ascii("startxref"));
    if (sx < 0) return;
    const start = new Lexer(b, sx + 9).token();
    let at = typeof start === "number" ? start : -1;
    const mentioned = new Set<number>();
    const seen = new Set<number>();
    for (let depth = 0; depth < 1000 && at >= 0 && at < b.length && !seen.has(at); depth++) {
      seen.add(at);
      const section = at;
      let prev: number | null = null;
      const entries: { num: number; free: boolean }[] = [];
      try {
        if (String.fromCharCode(...b.subarray(section, section + 4)) === "xref") {
          const lex = new Lexer(b, section + 4);
          for (;;) {
            const first = lex.token();
            if (typeof first !== "number") break;
            const count = lex.token();
            if (typeof count !== "number") break;
            for (let i = 0; i < count; i++) {
              const off = lex.token();
              const gen = lex.token();
              const kind = lex.token();
              if (typeof off !== "number" || typeof gen !== "number" || !(kind instanceof Op)) break;
              entries.push({ num: first + i, free: kind.v === "f" });
            }
          }
          const trailer = lex.object();
          const pv = isDict(trailer) ? trailer.get("Prev") : undefined;
          if (typeof pv === "number") prev = pv;
        } else {
          const x = this.parseAt(section);
          if (!(x instanceof Stream) || nameOf(x.dict.get("Type")) !== "XRef") break;
          const w = numbersOf(this, x.dict.get("W")) ?? [];
          const index = numbersOf(this, x.dict.get("Index")) ?? [0, num(this.get(x.dict.get("Size")))];
          const data = await this.decode(x);
          const width = w.reduce((a, v) => a + v, 0);
          if (w.length !== 3 || width === 0) break;
          const field = (pos: number, n: number): number => {
            let v = 0;
            for (let k = 0; k < n; k++) v = v * 256 + (data[pos + k] ?? 0);
            return v;
          };
          let row = 0;
          for (let i = 0; i + 1 < index.length; i += 2) {
            for (let k = 0; k < index[i + 1]; k++, row++) {
              const at2 = row * width;
              if (at2 + width > data.length) break;
              const type = w[0] === 0 ? 1 : field(at2, w[0]);
              entries.push({ num: index[i] + k, free: type === 0 });
            }
          }
          const prevNum = num(this.get(x.dict.get("Prev")), -1);
          prev = prevNum >= 0 ? prevNum : null;
        }
      } catch {
        break;
      }
      for (const e of entries) {
        if (mentioned.has(e.num)) continue;
        mentioned.add(e.num);
        if (e.free) this.freed.set(e.num, section);
      }
      if (prev === null) break;
      at = prev;
    }
  }

  /** `o` with references followed. */
  get(o: Obj | undefined): Obj {
    if (o === undefined) return null;
    if (!(o instanceof Ref)) return o;
    const hit = this.cache.get(o.num);
    if (hit !== undefined) return hit;
    this.cache.set(o.num, null);
    let v: Obj = null;
    // a deleted object is no object, even where an older copy of it is still in the file
    const freedAt = this.freed.get(o.num);
    if (freedAt !== undefined) {
      const defAt = this.at.get(o.num);
      if (defAt === undefined || defAt < freedAt) return null;
    }
    const pos = this.at.get(o.num);
    if (pos !== undefined) v = this.decryptObject(o.num, this.parseAt(pos));
    else {
      const p = this.packed.get(o.num);
      if (p) {
        const r = new Lexer(p.data, p.pos).object();
        v = r instanceof Op || r === undefined ? null : r;
      }
    }
    this.cache.set(o.num, v);
    return v;
  }

  private parseAt(pos: number): Obj {
    const lex = new Lexer(this.bytes, pos);
    const o = lex.object();
    if (o === undefined || o instanceof Op) return null;
    if (!isDict(o)) return o;
    const save = lex.pos;
    const k = lex.token();
    if (!(k instanceof Op) || k.v !== "stream") {
      lex.pos = save;
      return o;
    }
    const b = this.bytes;
    let start = lex.pos;
    if (b[start] === 13) start++;
    if (b[start] === 10) start++;
    const len = this.get(o.get("Length"));
    let end = typeof len === "number" ? start + len : -1;
    const fits = (e: number): boolean => {
      if (e < start || e > b.length) return false;
      let i = e;
      while (i < b.length && SPACE[b[i]]) i++;
      return indexOf(b, ENDSTREAM, i, i + 9) === i;
    };
    if (!fits(end)) {
      // a wrong /Length: the data runs to the "endstream" keyword
      const k2 = indexOf(b, ENDSTREAM, start);
      end = k2 < 0 ? b.length : k2;
      if (b[end - 1] === 10) end--;
      if (b[end - 1] === 13) end--;
    }
    return new Stream(o, b.subarray(start, end));
  }

  /** A stream's data with its filters undone; image filters throw UnsupportedFilter, except a JPEG or JPEG 2000 left last (fax and JBIG2 pictures are decoded). */
  decode(s: Stream): Promise<Uint8Array> {
    let p = this.decoded.get(s);
    if (!p) {
      p = this.undo(s);
      this.decoded.set(s, p);
    }
    return p;
  }

  /** The names of a stream's filters, in the order they are undone. */
  filtersOf(s: Stream): string[] {
    const f = this.get(s.dict.get("Filter") ?? s.dict.get("F"));
    return (Array.isArray(f) ? f.map((x) => this.get(x)) : [f]).map(nameOf).filter((x): x is string => x !== null);
  }

  private async undo(s: Stream): Promise<Uint8Array> {
    const filters = this.filtersOf(s);
    const pr = this.get(s.dict.get("DecodeParms") ?? s.dict.get("DP"));
    const parms = Array.isArray(pr) ? pr.map((x) => this.get(x)) : [pr];
    let data = s.raw;
    for (const [i, name] of filters.entries()) {
      const p = parms[i];
      const dp = isDict(p) ? p : null;
      switch (name) {
        case "DCTDecode":
        case "DCT":
          // a JPEG is left as it is for the picture reader, which is the only thing that reads it
          if (i < filters.length - 1) throw new UnsupportedFilter(name);
          break;
        case "FlateDecode":
        case "Fl":
          data = unpredict(await inflate(data), dp);
          break;
        case "LZWDecode":
        case "LZW":
          data = unpredict(lzw(data, num(dp?.get("EarlyChange"), 1)), dp);
          break;
        case "ASCIIHexDecode":
        case "AHx":
          data = asciiHex(data);
          break;
        case "ASCII85Decode":
        case "A85":
          data = ascii85(data);
          break;
        case "RunLengthDecode":
        case "RL":
          data = runLength(data);
          break;
        case "CCITTFaxDecode":
        case "CCF": {
          // a fax picture's samples are packed 1-bit rows, as ccittFax gives them; Columns and Rows default to the
          // stream's Width and Height (faxParms), and the rows must be the picture's width for the picture reader
          const val = (k: string): unknown => (dp ? this.get(dp.get(k)) : undefined);
          const width = num(this.get(s.dict.get("Width")));
          const fp = faxParms({ K: val("K"), Columns: val("Columns"), Rows: val("Rows"), EncodedByteAlign: val("EncodedByteAlign"), EndOfLine: val("EndOfLine"), EndOfBlock: val("EndOfBlock"), BlackIs1: val("BlackIs1"), DamagedRowsBeforeError: val("DamagedRowsBeforeError") }, { width, height: num(this.get(s.dict.get("Height"))) });
          if (fp.Columns !== width) throw new Error("the fax columns are not the picture's width");
          data = ccittFax(data, fp);
          break;
        }
        case "JBIG2Decode": {
          // a JBIG2 picture's page decodes (pdfJbig2.ts) to packed 1-bit rows of the picture's width, as a fax one
          // does; its /JBIG2Globals stream holds the symbols and tables its segments share, decoded through its own filters
          if (i < filters.length - 1) throw new UnsupportedFilter(name);
          const g = dp ? this.get(dp.get("JBIG2Globals")) : undefined;
          const globals = g instanceof Stream ? await this.decode(g) : null;
          const jb = jbig2Detail(data, globals, num(this.get(s.dict.get("Width"))), num(this.get(s.dict.get("Height"))));
          if (jb.damaged > 0 || Object.keys(jb.skipped).length > 0) this.partlyDecoded.add(s);
          data = jb.bits;
          break;
        }
        case "JPXDecode":
          // a JPEG 2000 picture is left as it is for the picture reader, which splits it with splitJpx (pdfJpx.ts)
          if (i < filters.length - 1) throw new UnsupportedFilter(name);
          break;
        case "Crypt":
          // the stream was decrypted when it was read (decryptObject), so this filter is only a name
          break;
        default:
          throw new UnsupportedFilter(name);
      }
    }
    return data;
  }
}

// ---- fonts ---------------------------------------------------------------------------------

/** WinAnsiEncoding's codes 128 to 159; the rest of it is Latin-1 */
const WIN_ANSI_HIGH = "€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ";

/** Glyph names a font's /Differences commonly uses, beyond single letters and "uniXXXX" */
const GLYPHS: Readonly<Record<string, string>> = {
  space: " ", exclam: "!", quotedbl: '"', numbersign: "#", dollar: "$", percent: "%", ampersand: "&",
  quotesingle: "'", quoteright: "’", quoteleft: "‘", parenleft: "(", parenright: ")", asterisk: "*",
  plus: "+", comma: ",", hyphen: "-", minus: "−", period: ".", slash: "/", zero: "0", one: "1", two: "2",
  three: "3", four: "4", five: "5", six: "6", seven: "7", eight: "8", nine: "9", colon: ":",
  semicolon: ";", less: "<", equal: "=", greater: ">", question: "?", at: "@", bracketleft: "[",
  backslash: "\\", bracketright: "]", asciicircum: "^", underscore: "_", grave: "`", braceleft: "{",
  bar: "|", braceright: "}", asciitilde: "~", bullet: "•", endash: "–", emdash: "—",
  quotedblleft: "“", quotedblright: "”", quotesinglbase: "‚", quotedblbase: "„", ellipsis: "…",
  degree: "°", plusminus: "±", multiply: "×", divide: "÷", copyright: "©", registered: "®",
  trademark: "™", section: "§", paragraph: "¶", mu: "µ", fi: "fi", fl: "fl", ff: "ff", ffi: "ffi",
  ffl: "ffl", dagger: "†", daggerdbl: "‡", sterling: "£", Euro: "€", yen: "¥", cent: "¢",
  onehalf: "½", onequarter: "¼", threequarters: "¾", twosuperior: "²", threesuperior: "³",
  nbspace: " ", periodcentered: "·", eacute: "é", egrave: "è", agrave: "à", ccedilla: "ç",
  udieresis: "ü", odieresis: "ö", adieresis: "ä", germandbls: "ß", diameter: "⌀", Omega: "Ω",
};

/** The Greek glyph names of Symbol, in the order of their letters (alpha to omega, 24 each). */
const GREEK_NAMES = ["alpha", "beta", "gamma", "delta", "epsilon", "zeta", "eta", "theta", "iota", "kappa", "lambda", "mu", "nu", "xi", "omicron", "pi", "rho", "sigma", "tau", "upsilon", "phi", "chi", "psi", "omega"];
const GREEK_LOWER = "αβγδεζηθικλμνξοπρστυφχψω";
const GREEK_UPPER = "ΑΒΓΔΕΖΗΘΙΚΛΜΝΞΟΠΡΣΤΥΦΧΨΩ";

export function glyphChar(name: string): string | null {
  if (name.length === 1) return name;
  const greek = GREEK_NAMES.indexOf(name.toLowerCase());
  if (greek >= 0) return name === name.toLowerCase() ? GREEK_LOWER[greek] : GREEK_UPPER[greek];
  // GLYPHS is a plain object: only its own keys name a glyph (an inherited "constructor" is no glyph)
  const g = Object.prototype.hasOwnProperty.call(GLYPHS, name) ? GLYPHS[name] : undefined;
  if (g) return g;
  // the Adobe Glyph List, then ZapfDingbats' a1 to a191 (their names are in no other list)
  const listed = aglCodePoint(name) ?? dingbatCodePoint(name);
  if (listed !== undefined) return String.fromCodePoint(listed);
  const uni = /^uni([0-9A-Fa-f]{4,6})$/.exec(name) ?? /^u([0-9A-Fa-f]{4,6})$/.exec(name);
  // past U+10FFFF there is no character (String.fromCodePoint would throw)
  if (uni) {
    const cp = parseInt(uni[1], 16);
    return cp <= 0x10ffff ? String.fromCodePoint(cp) : null;
  }
  return null;
}

/** The text of a PDF string that is an /ActualText: UTF-8 behind EF BB BF, UTF-16BE behind FE FF, else one byte a character. */
export function actualTextOf(bytes: Uint8Array): string {
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return new TextDecoder("utf-8").decode(bytes.subarray(3));
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes.subarray(2));
  let out = "";
  for (const b of bytes) out += String.fromCharCode(b);
  return out;
}

/** A letter read right to left: Hebrew, Arabic, Syriac, Thaana and NKo, with the presentation forms. */
const RTL_LETTER = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/;
/** A Latin letter (digits are not counted). */
const LATIN_LETTER = /[A-Za-z\u00C0-\u024F]/;
/** A Latin letter or any number, superscript digits too: the pieces that read left to right. */
const LATIN_OR_NUMBER = /[A-Za-z\u00C0-\u024F\p{N}]/u;
/** A letter of a script whose glyph order or shapes differ from its reading: right to left, Indic, Thai, Lao, Tibetan, Myanmar, Khmer. */
const COMPLEX_LETTER = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF\u0900-\u0DFF\u0E00-\u0FFF\u1000-\u109F\u1780-\u17FF]/;
/** A bracket and the one it pairs with, which a stretch read right to left shows the other way round. */
const MIRROR: Readonly<Record<string, string>> = { "(": ")", ")": "(", "[": "]", "]": "[", "{": "}", "}": "{", "<": ">", ">": "<", "\u00ab": "\u00bb", "\u00bb": "\u00ab" };

/** One piece of a line as drawn: its text (a glyph's, or an ActualText whole) and its place along the baseline, left to right. */
export interface LineItem {
  text: string;
  x: number;
}

/**
 * The reading order of a line's items, given in the order they lie on the page (left to right). A line with no right-to-left
 * letter is its items joined, as they are. Otherwise the line is right-to-left when its right-to-left letters are at least as
 * many as its Latin ones (digits do not count): its items are reversed, and each stretch of Latin letters and digits, with the
 * neutral items strictly between two of them, goes back to page order. A left-to-right line only reverses each right-to-left
 * stretch, with the neutrals between its items. A bracket in a reversed item is shown the other way round.
 */
const ARABIC_LETTER = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;
const DIGITS = /^\p{Nd}+$/u;
const NUMBER_ITEM = /^[\p{Nd}/.,:+-]*\p{Nd}[\p{Nd}/.,:+-]*$/u;
/** Whether the separator at item k joins the digits on either side of it, in a right-to-left line: / . , : always (W4 and CS),
 *  - and + only when no Arabic letter comes before them in reading order (after Hebrew, or after no letter: W4 and ES; after
 *  an Arabic letter the digits are Arabic numbers, which an ES does not join). */
function separatorJoins(texts: readonly string[], k: number): boolean {
  const c = texts[k];
  if (c === "/" || c === "." || c === "," || c === ":") return true;
  if (c !== "-" && c !== "+") return false;
  for (let j = k + 1; j < texts.length; j++) {
    for (const ch of texts[j]) if (RTL_LETTER.test(ch)) return !ARABIC_LETTER.test(ch);
  }
  return true;
}
/** The page-order item ranges [a, b] of digit groups in a right-to-left line: a run of digit items, and where a single
 *  separator the rules allow sits between two digit items, the digits on both sides. A space or a letter ends a group. */
function numberGroups(texts: readonly string[]): [number, number][] {
  const out: [number, number][] = [];
  const n = texts.length;
  let i = 0;
  while (i < n) {
    if (!DIGITS.test(texts[i])) {
      i++;
      continue;
    }
    let end = i;
    for (;;) {
      if (end + 1 < n && DIGITS.test(texts[end + 1])) end++;
      else if (end + 2 < n && texts[end + 1].length === 1 && DIGITS.test(texts[end + 2]) && separatorJoins(texts, end + 1)) end += 2;
      else break;
    }
    if (end > i) out.push([i, end]);
    i = end + 1;
  }
  return out;
}

export function readingOrder(items: readonly LineItem[]): string {
  // an item of digits and separators (a whole number written as one piece, "28-12-2026") is split into its characters: a
  // digit group and the separators between them are read by character, whatever the pieces are
  const texts = items.flatMap((i) => (NUMBER_ITEM.test(i.text) ? [...i.text] : [i.text]));
  if (!texts.some((t) => RTL_LETTER.test(t))) return texts.join("");
  let rtl = 0;
  let latin = 0;
  for (const t of texts) {
    for (const ch of t) {
      if (RTL_LETTER.test(ch)) rtl++;
      else if (LATIN_LETTER.test(ch)) latin++;
    }
  }
  // kind: 'R' a right-to-left letter in the item, 'L' a Latin letter or digit, 'N' neutral (spaces, marks, punctuation)
  const kind = (t: string): "R" | "L" | "N" => (RTL_LETTER.test(t) ? "R" : LATIN_OR_NUMBER.test(t) ? "L" : "N");
  const n = texts.length;
  let order: number[] = [];
  let reversed: boolean[] = new Array(n).fill(false);
  if (rtl >= latin) {
    order = Array.from({ length: n }, (_, k) => n - 1 - k);
    reversed = new Array(n).fill(true);
    // each stretch of Latin items (with neutrals strictly between two of them) goes back to page order
    for (let i = 0; i < n; ) {
      if (kind(texts[order[i]]) !== "L") {
        i++;
        continue;
      }
      let end = i;
      for (let k = i + 1; k < n; k++) {
        const kk = kind(texts[order[k]]);
        if (kk === "L") end = k;
        else if (kk === "R") break;
      }
      // a stretch of digits only (no Latin letter) is not one run: its digit groups are restored below, by numberGroups
      if (!order.slice(i, end + 1).some((p) => LATIN_LETTER.test(texts[p]))) {
        i = end + 1;
        continue;
      }
      const stretch = order.slice(i, end + 1).reverse();
      for (let k = i; k <= end; k++) {
        order[k] = stretch[k - i];
        reversed[order[k]] = false;
      }
      i = end + 1;
    }
    // digit groups (a run of digit items, joined by a separator the rules allow) go back to page order
    const pos = new Array<number>(n);
    for (let k = 0; k < n; k++) pos[order[k]] = k;
    for (const [a, b] of numberGroups(texts)) {
      if (!reversed[b] || !reversed[a]) continue;
      // positions of b..a are contiguous and run backwards in order: reverse them to a..b
      const from = pos[b];
      const to = pos[a];
      const seg = order.slice(from, to + 1).reverse();
      for (let k = from; k <= to; k++) {
        order[k] = seg[k - from];
        pos[order[k]] = k;
        reversed[order[k]] = false;
      }
    }
  } else {
    order = Array.from({ length: n }, (_, k) => k);
    // each right-to-left stretch (with neutrals strictly between its items) is reversed
    for (let i = 0; i < n; ) {
      if (kind(texts[i]) !== "R") {
        i++;
        continue;
      }
      let end = i;
      for (let k = i + 1; k < n; k++) {
        const kk = kind(texts[k]);
        if (kk === "R") end = k;
        else if (kk === "L") break;
      }
      for (let k = i; k <= end; k++) reversed[k] = true;
      const stretch = order.slice(i, end + 1).reverse();
      for (let k = i; k <= end; k++) order[k] = stretch[k - i];
      i = end + 1;
    }
  }
  let out = "";
  for (const k of order) {
    const t = texts[k];
    if (!reversed[k]) {
      out += t;
      continue;
    }
    for (const ch of t) out += MIRROR[ch] ?? ch;
  }
  return out;
}

/** The box a text run covers on the page: from its start to its end along the baseline, and one font size up. */
export function runBox(start: Pt, end: Pt, angle: number, size: number): BBox {
  const th = (angle * Math.PI) / 180;
  const up = { x: -Math.sin(th) * size, y: Math.cos(th) * size };
  const pts = [start, end, { x: start.x + up.x, y: start.y + up.y }, { x: end.x + up.x, y: end.y + up.y }];
  return {
    x0: Math.min(...pts.map((p) => p.x)),
    y0: Math.min(...pts.map((p) => p.y)),
    x1: Math.max(...pts.map((p) => p.x)),
    y1: Math.max(...pts.map((p) => p.y)),
  };
}

/** A WinAnsi character, the encoding a simple font without its own falls back on here. */
export function winAnsi(code: number): string {
  if (code >= 128 && code < 160) return WIN_ANSI_HIGH[code - 128];
  return String.fromCharCode(code);
}

interface Font {
  /** codes are 2 bytes (a composite font) */
  readonly twoByte: boolean;
  /** a composite font with a predefined CMap: the keys of a string's codes (see pdfCMap.ts), in place of 1 or 2 bytes each */
  readonly codes?: (s: Uint8Array) => number[];
  /** a code's advance in text space units (1/1000 em scaled by the font matrix) */
  width(code: number): number;
  text(code: number): string;
  /** a Type 3 font's glyph space: its matrix, its own /Resources (null for the page's), and the procedure a code paints with */
  readonly type3?: { dict: Dict; matrix: M6; resources: Dict | null; proc(code: number): Stream | null };
}

/** A ToUnicode CMap's code-to-text map. */
export function readCMap(data: Uint8Array): Map<number, string> {
  const map = new Map<number, string>();
  const lex = new Lexer(data);
  const value = (b: Uint8Array): number => b.reduce((v, x) => v * 256 + x, 0);
  const utf16 = (b: Uint8Array): string => {
    let s = "";
    for (let i = 0; i + 1 < b.length; i += 2) s += String.fromCharCode((b[i] << 8) | b[i + 1]);
    return b.length === 1 ? String.fromCharCode(b[0]) : s;
  };
  for (let t = lex.object(); t !== undefined; t = lex.object()) {
    if (!(t instanceof Op)) continue;
    if (t.v === "beginbfchar") {
      for (;;) {
        const src = lex.object();
        if (!(src instanceof Uint8Array)) break;
        const dst = lex.object();
        if (dst instanceof Uint8Array) map.set(value(src), utf16(dst));
        else if (dst instanceof Name) map.set(value(src), glyphChar(dst.v) ?? "");
      }
    } else if (t.v === "beginbfrange") {
      for (;;) {
        const lo = lex.object();
        if (!(lo instanceof Uint8Array)) break;
        const hi = lex.object();
        const dst = lex.object();
        if (!(hi instanceof Uint8Array)) break;
        const a = value(lo);
        // a code is counted up from the range's start: the 0xffff codes at most (a start too big to step gives one code)
        const z = Math.min(value(hi), a + 0xffff);
        if (dst instanceof Uint8Array) {
          const base = utf16(dst);
          const last = base.charCodeAt(base.length - 1);
          for (let i = 0; i <= z - a; i++) map.set(a + i, base.slice(0, -1) + String.fromCharCode(last + i));
        } else if (Array.isArray(dst)) {
          dst.forEach((d, i) => {
            if (d instanceof Uint8Array && a + i <= z) map.set(a + i, utf16(d));
          });
        }
      }
    }
  }
  return map;
}

export async function loadFont(r: Reader, font: Dict): Promise<Font> {
  const subtype = nameOf(r.get(font.get("Subtype")));
  let toUnicode: Map<number, string> | null = null;
  const tu = r.get(font.get("ToUnicode"));
  if (tu instanceof Stream) {
    try {
      toUnicode = readCMap(await r.decode(tu));
    } catch {
      toUnicode = null;
    }
  }
  if (subtype === "Type0") {
    const kids = r.get(font.get("DescendantFonts"));
    const cid = Array.isArray(kids) ? r.get(kids[0]) : null;
    const dw = isDict(cid) ? num(r.get(cid.get("DW")), 1000) : 1000;
    const widths = new Map<number, number>();
    const w = isDict(cid) ? r.get(cid.get("W")) : null;
    // the descendant's own program: a TrueType's cmap (or an OpenType's) gives the text of a CID with no ToUnicode, and its hmtx the widths of a font with no /W
    const program = isDict(cid) ? await fontProgram(r, cid) : null;
    const tt = program?.kind === "truetype" ? program.font : program?.kind === "cff" ? program.font : null;
    // a CFF program that names its glyphs (not CID-keyed) gives each glyph's name, from the glyph a CID draws
    const glyphNames = program?.kind === "cff" ? program.glyphs : null;
    // a predefined Unicode CMap (UniJIS-UTF16-H, UniGB-UCS2-H and the like) makes each code the character itself
    const encName = nameOf(r.get(font.get("Encoding"))) ?? "";
    const uniCode = /^Uni[A-Za-z0-9]*-(UTF16|UCS2)(-|$)/.test(encName);
    // a predefined CMap (90ms-RKSJ-H, UniJIS-UTF16-H) maps each code to a CID, an embedded CMap stream (/Encoding a stream) its own
    // way; Identity makes the code the CID
    const encRef = r.get(font.get("Encoding"));
    const embedded = encRef instanceof Stream ? await r.decode(encRef).then((d) => embeddedCMap(Array.from(d, (c) => String.fromCharCode(c)).join(""))).catch(() => null) : null;
    const predef: CMap | null = encRef instanceof Stream ? embedded : encName === "" || encName.startsWith("Identity-") ? null : await predefinedCMap(encName);
    const cidOf = (key: number): number => (predef ? predef.cid(key) : key);
    // a font's CIDs have characters through their collection's table (Japan1, GB1), whatever CMap names them
    const info = isDict(cid) ? r.get(cid.get("CIDSystemInfo")) : null;
    const orderingBytes = isDict(info) ? r.get(info.get("Ordering")) : null;
    const ordering = orderingBytes instanceof Uint8Array ? String.fromCharCode(...orderingBytes) : "";
    const japan = await collectionCharacters(ordering);
    // the glyph a CID draws: the CIDToGIDMap (two bytes a CID), or the CID itself under Identity
    const map = isDict(cid) ? r.get(cid.get("CIDToGIDMap")) : null;
    const gidMap = map instanceof Stream ? await r.decode(map).catch(() => null) : null;
    const gidOf = (c: number): number => (gidMap ? (c * 2 + 1 < gidMap.length ? (gidMap[c * 2] << 8) | gidMap[c * 2 + 1] : 0) : c);
    if (Array.isArray(w)) {
      for (let i = 0; i < w.length; ) {
        const first = num(r.get(w[i]));
        const next = r.get(w[i + 1]);
        if (Array.isArray(next)) {
          next.forEach((v, k) => widths.set(first + k, num(r.get(v), dw)));
          i += 2;
        } else {
          const last = num(next);
          const v = num(r.get(w[i + 2]), dw);
          for (let c = first; c <= last && c - first < 0x10000; c++) widths.set(c, v);
          i += 3;
        }
      }
    }
    return {
      twoByte: predef === null,
      codes: predef ? (s) => predef.codes(s) : undefined,
      // a CID font's /W is keyed by CID, so a code takes its width through the CID its CMap gives
      width: (key) => {
        const cid = cidOf(key);
        if (widths.has(cid) || !tt || Array.isArray(w)) return widths.get(cid) ?? dw;
        const adv = tt.advance(gidOf(cid));
        return adv === null ? dw : (adv * 1000) / tt.unitsPerEm;
      },
      // with no ToUnicode, a CID's text is its glyph's character in the font's own Unicode cmap, else the glyph's name (a named CFF)
      text: (key) => {
        const code = rawOf(key);
        if (toUnicode?.has(code)) return toUnicode.get(code) ?? "";
        // a surrogate pair comes as two codes, each half of the character, which join as they are put together
        if (uniCode) return String.fromCharCode(code);
        const cid = cidOf(key);
        // a CID's character from its collection's table
        const char = japan?.get(cid);
        if (char !== undefined) return String.fromCodePoint(char);
        const glyph = gidOf(cid);
        const cp = tt?.hasUnicode ? tt.unicode(glyph) : null;
        if (cp !== null && cp !== undefined) return String.fromCodePoint(cp);
        const name = glyphNames?.[glyph];
        return name ? (glyphChar(name) ?? "") : "";
      },
    };
  }
  // a simple font: one byte a code
  const first = num(r.get(font.get("FirstChar")));
  const ws = r.get(font.get("Widths"));
  const widths = Array.isArray(ws) ? ws.map((v) => num(r.get(v))) : [];
  const desc = r.get(font.get("FontDescriptor"));
  const missing = isDict(desc) ? num(r.get(desc.get("MissingWidth")), 0) : 0;
  const fm = r.get(font.get("FontMatrix"));
  // a Type 3 font's widths are in its own glyph space
  const k = subtype === "Type3" && Array.isArray(fm) ? num(r.get(fm[0]), 0.001) * 1000 : 1;
  // the glyph each code stands for: the base encoding (named, or the font's own), then /Differences
  const face = standardFace(nameOf(r.get(font.get("BaseFont"))));
  // the embedded font program, when there is one: its encoding names the codes of a font with none of its own, and a TrueType's cmap gives the text of a symbolic one
  const program = await fontProgram(r, font);
  const tt = program?.kind === "truetype" ? program.font : null;
  const enc = r.get(font.get("Encoding"));
  const flags = num(r.get(desc && isDict(desc) ? desc.get("Flags") : null));
  const symbolic = (flags & 4) !== 0;
  const names = encodingNames(
    r,
    enc,
    face?.family ?? null,
    subtype === "TrueType" ? "WinAnsiEncoding" : "StandardEncoding",
    program && program.kind !== "truetype" ? program.names : null,
  );
  const chars: string[] = names.map((n) => (n === null ? "" : (WIN_NAME_CHARS.get(n) ?? glyphChar(n) ?? "")));
  // a symbolic TrueType with no encoding of its own is read through its Unicode cmap, not the WinAnsi names
  const byCmap = tt !== null && tt.hasUnicode && symbolic && enc === null;
  const avg = widths.length ? widths.reduce((s, v) => s + v, 0) / widths.length : 500;
  // without /Widths, a standard font takes its Core 14 widths by glyph name (Courier is 600 throughout)
  const table = face && face.family !== "Courier" ? standardWidthTable(face.key) : null;
  const standard = widths.length === 0 ? face : null;
  // a Type 3 font paints each character with its glyph procedure (CharProcs, named by the encoding), in its FontMatrix's space
  let type3: Font["type3"];
  if (subtype === "Type3") {
    const matrix: M6 = Array.isArray(fm) && fm.length === 6 ? (fm.map((v) => num(r.get(v))) as M6) : [0.001, 0, 0, 0.001, 0, 0];
    const procs = r.get(font.get("CharProcs"));
    const own = r.get(font.get("Resources"));
    type3 = {
      dict: font,
      matrix,
      resources: isDict(own) ? own : null,
      proc: (code) => {
        const n = names[code];
        if (!n || !isDict(procs)) return null;
        const s = r.get(procs.get(n));
        return s instanceof Stream ? s : null;
      },
    };
  }
  return {
    twoByte: false,
    type3,
    width: (code) => {
      if (standard) {
        const v = standard.family === "Courier" ? 600 : (table?.get(names[code] ?? "") ?? 0);
        return v * k;
      }
      // with no /Widths, a TrueType's advances from its hmtx table
      if (widths.length === 0 && tt) {
        const adv = tt.advance(tt.glyph(code));
        if (adv !== null) return (adv * 1000 * k) / tt.unitsPerEm;
      }
      const i = code - first;
      const v = i >= 0 && i < widths.length ? widths[i] : missing || avg;
      return v * k;
    },
    text: (code) => toUnicode?.get(code) ?? (byCmap ? cmapText(tt, code) : chars[code]) ?? "",
  };
}

/** The codes of a string of one-byte or two-byte codes. */
export function byteCodes(s: Uint8Array, twoByte: boolean): number[] {
  const out: number[] = [];
  const step = twoByte ? 2 : 1;
  for (let i = 0; i + step <= s.length; i += step) out.push(twoByte ? (s[i] << 8) | s[i + 1] : s[i]);
  return out;
}

/** A character code's text through a TrueType font's Unicode cmap: the character its glyph stands for, "" when none. */
export function cmapText(tt: TrueTypeProgram | null, code: number): string {
  const cp = tt?.unicode(tt.glyph(code)) ?? null;
  return cp === null || cp > 0x10ffff ? "" : String.fromCodePoint(cp);
}

/** The embedded font program of a simple font's FontDescriptor (FontFile, FontFile2 or FontFile3), or null when it has none or it doesn't parse. */
async function fontProgram(r: Reader, font: Dict): Promise<FontProgram | null> {
  const desc = r.get(font.get("FontDescriptor"));
  if (!isDict(desc)) return null;
  for (const key of ["FontFile", "FontFile2", "FontFile3"]) {
    const s = r.get(desc.get(key));
    if (s instanceof Stream) {
      try {
        return parseFontProgram(await r.decode(s));
      } catch {
        return null;
      }
    }
  }
  return null;
}

/** The Core 14 face a font's BaseFont names, by family and style (a subset tag is ignored); null for any other font. */
export function standardFace(base: string | null): { family: string; key: string } | null {
  if (!base) return null;
  const n = base.replace(/^[A-Z]{6}\+/, "").toLowerCase();
  const bold = /bold|black|heavy|demi/.test(n);
  const italic = /italic|oblique/.test(n);
  if (/symbol/.test(n)) return { family: "Symbol", key: "Symbol" };
  if (/zapf|dingbat/.test(n)) return { family: "ZapfDingbats", key: "ZapfDingbats" };
  if (/helvetica|arial/.test(n)) return { family: "Helvetica", key: bold ? "Helvetica-Bold" : "Helvetica" };
  if (/times/.test(n)) {
    const key = bold && italic ? "Times-BoldItalic" : bold ? "Times-Bold" : italic ? "Times-Italic" : "Times-Roman";
    return { family: "Times", key };
  }
  if (/courier/.test(n)) return { family: "Courier", key: "Courier" };
  return null;
}

const widthTables = new Map<string, Map<string, number>>();
/** A Core 14 face's glyph advances by name, parsed once from the table. */
export function standardWidthTable(key: string): Map<string, number> {
  let t = widthTables.get(key);
  if (!t) {
    t = new Map();
    const parts = (STANDARD_WIDTHS[key] ?? []).join(" ").split(" ");
    for (let i = 0; i + 1 < parts.length; i += 2) t.set(parts[i], Number(parts[i + 1]));
    widthTables.set(key, t);
  }
  return t;
}

type BaseEncoding = keyof typeof STANDARD_ENCODINGS;

/**
 * The glyph name each of a simple font's 256 codes stands for (null when none): the encoding it names
 * or inherits (`/Encoding` as a name, or `/BaseEncoding` in a dictionary), else the font's own built-in
 * one for Symbol and ZapfDingbats, else `fallback`; then its /Differences on top.
 */
export function encodingNames(r: Reader, enc: Obj, family: string | null, fallback: BaseEncoding, builtIn: readonly (string | null)[] | null): (string | null)[] {
  const named = (n: string | null): BaseEncoding | null => {
    if (n === "StandardEncoding" || n === "MacExpertEncoding") return "StandardEncoding";
    if (n === "MacRomanEncoding" || n === "WinAnsiEncoding") return n;
    return null;
  };
  let base: BaseEncoding | null = named(nameOf(enc));
  if (!base && isDict(enc)) base = named(nameOf(r.get(enc.get("BaseEncoding"))));
  if (!base && family === "Symbol") base = "SymbolEncoding";
  if (!base && family === "ZapfDingbats") base = "ZapfDingbatsEncoding";
  // with no encoding named, the font program's own encoding (Type 1, CFF) is the base, else the fallback
  let names: (string | null)[];
  if (base) {
    const table = STANDARD_ENCODINGS[base].join(" ").split(" ");
    names = Array.from({ length: 256 }, (_, c) => (table[c] === "-" || table[c] === undefined ? null : table[c]));
  } else if (builtIn) names = builtIn.slice();
  else {
    const table = STANDARD_ENCODINGS[fallback].join(" ").split(" ");
    names = Array.from({ length: 256 }, (_, c) => (table[c] === "-" || table[c] === undefined ? null : table[c]));
  }
  if (isDict(enc)) {
    const diffs = r.get(enc.get("Differences"));
    if (Array.isArray(diffs)) {
      let code = 0;
      for (const d of diffs) {
        const v = r.get(d);
        if (typeof v === "number") code = v;
        else if (v instanceof Name && code < 256) names[code++] = v.v;
      }
    }
  }
  return names;
}

/**
 * WinAnsi's glyph names with their characters, so a name in any standard encoding finds its text. A name the
 * table lists twice (space at 32 and 160, hyphen at 45 and 173) keeps its first code, so space is U+0020. The codes
 * cp1252 leaves undefined (0x7F, 0x81, 0x8D, 0x8F, 0x90, 0x9D) show a bullet but aren't one, so bullet is 0x95's U+2022.
 */
const WIN_UNDEFINED = new Set([0x7f, 0x81, 0x8d, 0x8f, 0x90, 0x9d]);
const WIN_NAME_CHARS = new Map<string, string>();
STANDARD_ENCODINGS.WinAnsiEncoding.join(" ")
  .split(" ")
  .forEach((n, c) => {
    if (n !== "-" && !WIN_UNDEFINED.has(c) && !WIN_NAME_CHARS.has(n)) WIN_NAME_CHARS.set(n, winAnsi(c));
  });


// ---- shadings and tiling patterns, as one colour each ---------------------------------------

/** The two Extend flags of a shading: whether the colour runs on past its start, and past its end. */
function extendsOf(r: Reader, dict: Dict): [boolean, boolean] {
  const e = r.get(dict.get("Extend"));
  return [Array.isArray(e) && r.get(e[0]) === true, Array.isArray(e) && r.get(e[1]) === true];
}

/** Most cells across one axis of a function-based shading; the samples its colour run is measured at. */
const FUNCTION_CELLS = 32;
const FUNCTION_SAMPLES = 32;
/** the samples an axial or radial shading's colour run is measured at */
const SHADING_SAMPLES = 128;

/** The numbers of a PDF array (through references), or null when it isn't an array. */
export function numbersOf(r: Reader, o: Obj | undefined): number[] | null {
  const v = r.get(o);
  return Array.isArray(v) ? v.map((x) => num(r.get(x))) : null;
}

/** Reads `bits` bits at bit position `at` of `b`, first bit most significant; null past the end. */
export function bitsAt(b: Uint8Array, at: number, bits: number): number | null {
  if (at + bits > b.length * 8) return null;
  let v = 0;
  for (let i = 0; i < bits; i++) {
    const p = at + i;
    v = v * 2 + ((b[p >> 3] >> (7 - (p & 7))) & 1);
  }
  return v;
}

/** A PostScript calculator program: numbers, operator names and procedures in braces. */
type PsTok = number | string | PsTok[];

const psCache = new WeakMap<Stream, PsTok[] | null>();

/** A type 4 function's program, parsed once from its stream; null when it doesn't parse. */
export function psProgram(f: Stream, data: Uint8Array): PsTok[] | null {
  const cached = psCache.get(f);
  if (cached !== undefined) return cached;
  let prog: PsTok[] | null = null;
  const toks = String.fromCharCode(...data.subarray(0, 1 << 16)).match(/[{}]|[^\s{}]+/g) ?? [];
  const stack: PsTok[][] = [[]];
  let ok = true;
  for (const t of toks) {
    if (t === "{") stack.push([]);
    else if (t === "}") {
      const body = stack.pop();
      if (!body || stack.length === 0) {
        ok = false;
        break;
      }
      stack[stack.length - 1].push(body);
    } else {
      const n = Number(t);
      stack[stack.length - 1].push(Number.isFinite(n) && /^[-+]?(\d|\.)/.test(t) ? n : t);
    }
  }
  if (ok && stack.length === 1 && stack[0].length === 1 && Array.isArray(stack[0][0])) prog = stack[0][0] as PsTok[];
  psCache.set(f, prog);
  return prog;
}

/**
 * Runs a PostScript calculator program on `inputs`: the operators of the PDF's type 4 functions
 * (arithmetic, relations, booleans and bit shifts, the stack operators, and if and ifelse). The
 * outputs are the `outs` values left on top of the stack, or null when the program fails.
 */
export function runPs(prog: PsTok[], inputs: readonly number[], outs: number): number[] | null {
  type V = number | boolean | PsTok[];
  const st: V[] = [...inputs];
  let steps = 0;
  const pop = (): V | undefined => st.pop();
  const num = (v: V | undefined): number | null => (typeof v === "number" ? v : typeof v === "boolean" ? (v ? 1 : 0) : null);
  // the operand stack holds at most 100 items (the PDF's limit), or the inputs when there are more; nested procedures
  // run at most 1000 deep, so a program that nests on and on stops rather than overflowing the stack
  const cap = Math.max(100, inputs.length);
  const run = (body: PsTok[], depth = 0): boolean => {
    if (depth > 1000) return false;
    for (const t of body) {
      if (++steps > 100_000) return false;
      if (typeof t === "number") {
        st.push(t);
        if (st.length > cap) return false;
        continue;
      }
      if (Array.isArray(t)) {
        st.push(t);
        if (st.length > cap) return false;
        continue;
      }
      const un = (f: (a: number) => number): boolean => {
        const a = num(pop());
        if (a === null) return false;
        st.push(f(a));
        return true;
      };
      const bin = (f: (a: number, b: number) => number | boolean): boolean => {
        const b = num(pop());
        const a = num(pop());
        if (a === null || b === null) return false;
        st.push(f(a, b));
        return true;
      };
      let ok = true;
      switch (t) {
        case "add": ok = bin((a, b) => a + b); break;
        case "sub": ok = bin((a, b) => a - b); break;
        case "mul": ok = bin((a, b) => a * b); break;
        case "div": ok = bin((a, b) => (b === 0 ? 0 : a / b)); break;
        case "idiv": ok = bin((a, b) => (b === 0 ? 0 : Math.trunc(a / b))); break;
        case "mod": ok = bin((a, b) => (b === 0 ? 0 : a % b)); break;
        case "neg": ok = un((a) => -a); break;
        case "abs": ok = un((a) => Math.abs(a)); break;
        case "ceiling": ok = un((a) => Math.ceil(a)); break;
        case "floor": ok = un((a) => Math.floor(a)); break;
        case "round": ok = un((a) => Math.floor(a + 0.5)); break;
        case "truncate": ok = un((a) => Math.trunc(a)); break;
        case "sqrt": ok = un((a) => Math.sqrt(Math.max(0, a))); break;
        case "sin": ok = un((a) => Math.sin((a * Math.PI) / 180)); break;
        case "cos": ok = un((a) => Math.cos((a * Math.PI) / 180)); break;
        case "atan": ok = bin((a, b) => {
          const deg = (Math.atan2(a, b) * 180) / Math.PI;
          return deg < 0 ? deg + 360 : deg;
        }); break;
        case "exp": ok = bin((a, b) => Math.pow(a, b)); break;
        case "ln": ok = un((a) => Math.log(a)); break;
        case "log": ok = un((a) => Math.log10(a)); break;
        case "cvi": ok = un((a) => Math.trunc(a)); break;
        case "cvr": break;
        case "eq": ok = bin((a, b) => a === b); break;
        case "ne": ok = bin((a, b) => a !== b); break;
        case "gt": ok = bin((a, b) => a > b); break;
        case "ge": ok = bin((a, b) => a >= b); break;
        case "lt": ok = bin((a, b) => a < b); break;
        case "le": ok = bin((a, b) => a <= b); break;
        case "and": ok = bin((a, b) => a & b); break;
        case "or": ok = bin((a, b) => a | b); break;
        case "xor": ok = bin((a, b) => a ^ b); break;
        case "not": {
          const v = pop();
          if (typeof v === "boolean") st.push(!v);
          else {
            const a = num(v);
            if (a === null) return false;
            st.push(~a);
          }
          break;
        }
        case "bitshift": ok = bin((a, b) => (b >= 0 ? a << b : a >> -b)); break;
        case "true": st.push(true); break;
        case "false": st.push(false); break;
        case "pop": ok = pop() !== undefined; break;
        case "exch": {
          const b = pop();
          const a = pop();
          if (a === undefined || b === undefined) return false;
          st.push(b, a);
          break;
        }
        case "dup": {
          const a = st[st.length - 1];
          if (a === undefined) return false;
          st.push(a);
          break;
        }
        case "copy": {
          const n = num(pop());
          if (n === null || n < 0 || n > st.length) return false;
          st.push(...st.slice(st.length - n));
          break;
        }
        case "index": {
          const n = num(pop());
          if (n === null || n < 0 || n >= st.length) return false;
          st.push(st[st.length - 1 - n]);
          break;
        }
        case "roll": {
          const j = num(pop());
          const n = num(pop());
          if (n === null || j === null || n < 0 || n > st.length) return false;
          if (n > 0) {
            const top = st.splice(st.length - n, n);
            const k = ((j % n) + n) % n;
            st.push(...top.slice(n - k), ...top.slice(0, n - k));
          }
          break;
        }
        case "if": {
          const proc = pop();
          const c = pop();
          if (!Array.isArray(proc) || typeof c !== "boolean" && num(c) === null) return false;
          if ((typeof c === "boolean" ? c : c !== 0) && !run(proc, depth + 1)) return false;
          break;
        }
        case "ifelse": {
          const f = pop();
          const p = pop();
          const c = pop();
          if (!Array.isArray(p) || !Array.isArray(f) || (typeof c !== "boolean" && num(c) === null)) return false;
          if (!run((typeof c === "boolean" ? c : c !== 0) ? p : f, depth + 1)) return false;
          break;
        }
        default:
          return false;
      }
      if (!ok || st.length > cap) return false;
    }
    return true;
  };
  if (!run(prog) || st.length < outs) return null;
  const result = st.slice(st.length - outs).map((v) => num(v));
  return result.every((v): v is number => v !== null) ? result : null;
}

/** The decoded streams a function reads (a sampled function's samples, a calculator's program), by stream. */
type FunctionStreams = Map<Stream, Uint8Array>;

/**
 * Decodes, into `into`, the streams a function reads: its own, and those of each function a stitching function
 * names. A stream that won't decode is left out, so its function reads as null. Filled ahead of time, so that
 * evaluating the function afterwards is synchronous (see evalFunctionSync).
 */
export async function decodeFunctionStreams(r: Reader, o: Obj, into: FunctionStreams, depth = 0): Promise<void> {
  if (depth > 8) return;
  const f = r.get(o);
  if (Array.isArray(f)) {
    for (const g of f) await decodeFunctionStreams(r, g, into, depth + 1);
    return;
  }
  const dict = f instanceof Stream ? f.dict : f;
  if (!isDict(dict)) return;
  const type = num(r.get(dict.get("FunctionType")), -1);
  if (type === 3) {
    const fns = r.get(dict.get("Functions"));
    if (Array.isArray(fns)) for (const g of fns) await decodeFunctionStreams(r, g, into, depth + 1);
    return;
  }
  if (f instanceof Stream && (type === 0 || type === 4)) {
    try {
      into.set(f, await r.decode(f));
    } catch {
      // a stream that won't decode leaves its function with no value
    }
  }
}

/**
 * A function's value at `x` (one value per input), with its streams already decoded in `streams`: types 0
 * (sampled, one or two inputs), 2 (exponential), 3 (stitching) and 4 (the PostScript calculator). Null for any
 * other type, a damaged function, or one whose stream is missing.
 */
export function evalFunctionSync(r: Reader, o: Obj, x: readonly number[], streams: FunctionStreams, depth = 0): number[] | null {
  if (depth > 8) return null;
  const f = r.get(o);
  const dict = f instanceof Stream ? f.dict : f;
  if (!isDict(dict)) return null;
  const type = num(r.get(dict.get("FunctionType")), -1);
  const domain = numbersOf(r, dict.get("Domain")) ?? [0, 1];
  const range = numbersOf(r, dict.get("Range"));
  const clampOut = (ys: number[]): number[] =>
    range ? ys.map((y, i) => Math.max(range[2 * i] ?? -Infinity, Math.min(range[2 * i + 1] ?? Infinity, y))) : ys;
  if (domain.length < 2 || domain.length % 2 !== 0 || x.length < 1) return null;
  const inputs = domain.length / 2;
  const t0 = Math.max(domain[0], Math.min(domain[1], x[0]));
  if (type === 2) {
    const c0 = numbersOf(r, dict.get("C0")) ?? [0];
    const c1 = numbersOf(r, dict.get("C1")) ?? [1];
    const p = Math.pow(t0, num(r.get(dict.get("N")), 1));
    return clampOut(c0.map((v, i) => v + p * ((c1[i] ?? 1) - v)));
  }
  if (type === 3) {
    const fns = r.get(dict.get("Functions"));
    const bounds = numbersOf(r, dict.get("Bounds")) ?? [];
    const encode = numbersOf(r, dict.get("Encode")) ?? [];
    if (!Array.isArray(fns) || fns.length === 0) return null;
    let i = 0;
    while (i < bounds.length && t0 >= bounds[i]) i++;
    const lo = i === 0 ? domain[0] : bounds[i - 1];
    const hi = i >= bounds.length ? domain[1] : bounds[i];
    const e0 = encode[2 * i] ?? 0;
    const e1 = encode[2 * i + 1] ?? 1;
    const t = hi === lo ? e0 : e0 + ((t0 - lo) * (e1 - e0)) / (hi - lo);
    return evalFunctionSync(r, fns[Math.min(i, fns.length - 1)], [t], streams, depth + 1);
  }
  if (type === 4 && f instanceof Stream && range && range.length % 2 === 0 && x.length >= inputs) {
    // a PostScript calculator: its outputs are the top of the stack, clamped to the range
    const bytes = streams.get(f);
    const prog = bytes ? psProgram(f, bytes) : null;
    const ins = x.slice(0, inputs).map((v, k) => Math.max(domain[2 * k], Math.min(domain[2 * k + 1], v)));
    const outv = prog ? runPs(prog, ins, range.length / 2) : null;
    return outv ? clampOut(outv) : null;
  }
  if (type === 0 && inputs >= 1) {
    // a sampled function: the samples at the corners of the cell around the input, interpolated. A
    // dimension with one sample has nothing to interpolate, so any input (or none) takes that sample.
    const size = numbersOf(r, dict.get("Size")) ?? [];
    const bps = num(r.get(dict.get("BitsPerSample")));
    const outs = range ? range.length / 2 : 0;
    if (!(f instanceof Stream) || !range || range.length % 2 !== 0 || size.length < inputs || outs < 1 || ![1, 2, 4, 8, 12, 16, 24, 32].includes(bps)) return null;
    if (size.slice(0, inputs).some((n) => !(Number.isInteger(n) && n >= 1))) return null;
    // the dimensions with more than one sample; a cell has 2 corners in each, so their number is capped
    const live: number[] = [];
    for (let k = 0; k < inputs; k++) if (size[k] > 1) live.push(k);
    if (live.length > 8) return null;
    const decode = numbersOf(r, dict.get("Decode")) ?? range;
    const encode = numbersOf(r, dict.get("Encode")) ?? size.flatMap((n) => [0, n - 1]);
    const data = streams.get(f);
    if (!data) return null;
    // each sample's place in the data: the first input varies fastest
    const strides: number[] = [];
    let stride = 1;
    for (let k = 0; k < inputs; k++) {
      strides.push(stride);
      stride *= size[k];
    }
    // each input's position in the sample grid, and the samples of the cell's corners
    const lo: number[] = new Array<number>(inputs).fill(0);
    const frac: number[] = new Array<number>(inputs).fill(0);
    for (let k = 0; k < inputs; k++) {
      if (size[k] === 1) continue;
      if (x[k] === undefined) return null;
      const d0 = domain[2 * k];
      const d1 = domain[2 * k + 1];
      const x0 = Math.max(d0, Math.min(d1, x[k]));
      const e = (d1 === d0 ? 0 : (x0 - d0) / (d1 - d0)) * ((encode[2 * k + 1] ?? size[k] - 1) - (encode[2 * k] ?? 0)) + (encode[2 * k] ?? 0);
      const p = Math.max(0, Math.min(size[k] - 1, e));
      lo[k] = Math.min(size[k] - 2, Math.floor(p));
      frac[k] = p - Math.floor(p);
    }
    const out = new Array<number>(outs).fill(0);
    const corners = 1 << live.length;
    for (let c = 0; c < corners; c++) {
      let weight = 1;
      let index = 0;
      live.forEach((k, j) => {
        const up = (c >> j) & 1;
        weight *= up ? frac[k] : 1 - frac[k];
        index += (lo[k] + up) * strides[k];
      });
      if (weight === 0) continue;
      for (let j = 0; j < outs; j++) {
        const raw = bitsAt(data, (index * outs + j) * bps, bps);
        if (raw === null) return null;
        const d = decode[2 * j] ?? 0;
        const e = decode[2 * j + 1] ?? 1;
        out[j] += weight * (d + (raw * (e - d)) / (2 ** bps - 1));
      }
    }
    return clampOut(out);
  }
  return null;
}

/** A function's value at `x`, decoding its streams first. Null as for evalFunctionSync. */
export async function evalFunction(r: Reader, o: Obj, x: readonly number[]): Promise<number[] | null> {
  const streams: FunctionStreams = new Map();
  await decodeFunctionStreams(r, o, streams);
  return evalFunctionSync(r, o, x, streams);
}

/**
 * A function's outputs as a synchronous evaluator: its streams are decoded now, so a colour space (which converts
 * a colour synchronously, through ColorSpace.rgb) can run its tint transform later. An array of functions gives
 * one output each, as for a shading (functionOutputs). Null when the function is missing.
 */
export async function prepareFunctionOutputs(r: Reader, fo: Obj): Promise<((x: readonly number[]) => number[] | null) | null> {
  const v = r.get(fo);
  if (v === null || v === undefined) return null;
  const streams: FunctionStreams = new Map();
  if (Array.isArray(v)) {
    for (const f of v) await decodeFunctionStreams(r, f, streams);
    return (x) => {
      const out: number[] = [];
      for (const f of v) {
        const y = evalFunctionSync(r, f, x, streams);
        if (!y || y.length < 1) return null;
        out.push(y[0]);
      }
      return out;
    };
  }
  await decodeFunctionStreams(r, fo, streams);
  return (x) => evalFunctionSync(r, fo, x, streams);
}

/**
 * A shading's function outputs at `x`. A shading's /Function is one function with every output, or an
 * array of functions with one output each (one a colour component), which is read output by output.
 * Null when any of them fails.
 */
export async function functionOutputs(r: Reader, fo: Obj, x: readonly number[]): Promise<number[] | null> {
  const v = r.get(fo);
  if (!Array.isArray(v)) return evalFunction(r, fo, x);
  const out: number[] = [];
  for (const f of v) {
    const y = await evalFunction(r, f, x);
    if (!y || y.length < 1) return null;
    out.push(y[0]);
  }
  return out;
}

/**
 * The average colour of a mesh shading (types 4 to 7): every vertex's colour, or every patch corner's,
 * averaged over the components of its colour space. A function gives each colour as its output at the
 * vertex's parameter. Vertices are byte-aligned in type 4 and patches in types 6 and 7; a lattice (type 5)
 * is read as it comes. Null when the mesh has no colour to read.
 */
export async function meshAverage(r: Reader, sh: Stream, type: number, cs: ColorSpace, fn: Obj | null): Promise<number[] | null> {
  const d = sh.dict;
  const bpcoord = num(r.get(d.get("BitsPerCoordinate")));
  const bpcomp = num(r.get(d.get("BitsPerComponent")));
  const bpflag = num(r.get(d.get("BitsPerFlag")), 8);
  const decode = numbersOf(r, d.get("Decode")) ?? [];
  if (![1, 2, 4, 8, 12, 16, 24, 32].includes(bpcoord) || ![1, 2, 4, 8, 12, 16].includes(bpcomp) || ![2, 4, 8].includes(bpflag)) return null;
  const n = fn ? 1 : cs.n;
  if (n < 1) return null;
  const data = await r.decode(sh);
  let pos = 0;
  const sum = new Array<number>(cs.n).fill(0);
  let count = 0;
  /** one corner colour: its components, or the function's output at its parameter */
  const corner = async (): Promise<boolean> => {
    const v: number[] = [];
    for (let k = 0; k < n; k++) {
      const raw = bitsAt(data, pos, bpcomp);
      if (raw === null) return false;
      pos += bpcomp;
      const lo = decode[4 + 2 * k] ?? 0;
      const hi = decode[5 + 2 * k] ?? 1;
      v.push(lo + (raw * (hi - lo)) / (2 ** bpcomp - 1));
    }
    const out = fn ? await functionOutputs(r, fn, v) : v;
    if (!out || out.length < cs.n) return true;
    for (let k = 0; k < cs.n; k++) sum[k] += out[k];
    count++;
    return true;
  };
  const skipCoords = (points: number): boolean => {
    pos += points * 2 * bpcoord;
    return pos <= data.length * 8;
  };
  const align = (): void => {
    pos = Math.ceil(pos / 8) * 8;
  };
  // the number of vertices or patches is not known up front: read until the data runs out
  for (let guard = 0; guard < 1_000_000 && pos < data.length * 8; guard++) {
    if (type === 4) {
      if (bitsAt(data, pos, bpflag) === null) break;
      pos += bpflag + 2 * bpcoord;
      if (!(await corner())) break;
      align();
    } else if (type === 5) {
      if (bitsAt(data, pos, 1) === null) break;
      pos += 2 * bpcoord;
      if (!(await corner())) break;
    } else {
      const flag = bitsAt(data, pos, bpflag);
      if (flag === null) break;
      pos += bpflag;
      const points = flag === 0 ? (type === 6 ? 12 : 16) : type === 6 ? 8 : 12;
      if (!skipCoords(points)) break;
      const corners = flag === 0 ? 4 : 2;
      let ok = true;
      for (let c = 0; c < corners && ok; c++) ok = await corner();
      if (!ok) break;
      align();
    }
  }
  return count > 0 ? sum.map((v) => v / count) : null;
}

// ---- pictures ------------------------------------------------------------------------------

/** an image's pixels, one byte each, such as a soft mask */
interface Plane {
  width: number;
  height: number;
  bytes: Uint8Array;
}

/**
 * The paint of a stencil mask's samples, one byte a sample in rows of whole bytes: 255 where the sample is
 * the one that paints (0 under the default Decode, 1 under [1 0]), else 0. Null when the data is too short.
 */
export function stencilPaint(data: Uint8Array, width: number, height: number, paintBit: number): Uint8Array | null {
  const rowBits = Math.ceil(width / 8);
  if (data.length < rowBits * height) return null;
  const out = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const bit = (data[y * rowBits + (x >> 3)] >> (7 - (x & 7))) & 1;
      out[y * width + x] = bit === paintBit ? 255 : 0;
    }
  }
  return out;
}

/** an image's colours: 1 or 3 channels a sample, or, when indexed, a palette of `channels` a colour each */
interface ImageSpace {
  channels: number;
  lookup: { hival: number; table: Uint8Array } | null;
  /** an ICC profile's colours, which the picture's pixels are converted by to sRGB */
  icc?: IccColor;
  /** a Separation or DeviceN space's colour for the tints of a sample, 0 to 1 each; null where the colour is none */
  tint?: (tints: readonly number[]) => [number, number, number] | null;
  /** a space whose colour its own conversion gives (CMYK, a CMYK profile, Lab): a sample's components go through it */
  colour?: ColorSpace;
}

/** An ICC profile's colours, read once per profile stream; null when it isn't one read here. */
const iccCache = new WeakMap<Stream, Promise<IccColor | null>>();
function profileColor(r: Reader, s: Stream): Promise<IccColor | null> {
  let p = iccCache.get(s);
  if (!p) {
    p = r.decode(s).then(iccColor, () => null);
    iccCache.set(s, p);
  }
  return p;
}

/** A CMYK profile's table (A2B0 lut8/lut16), read once per profile stream; null when it isn't one read here. */
const cmykCache = new WeakMap<Stream, Promise<IccCmykColor | null>>();
function profileCmyk(r: Reader, s: Stream): Promise<IccCmykColor | null> {
  let p = cmykCache.get(s);
  if (!p) {
    p = r.decode(s).then(iccCmykColor, () => null);
    cmykCache.set(s, p);
  }
  return p;
}

/** An image's colour space as the picture reader takes it; null for one it doesn't (CMYK, Lab, separations, patterns). */
export async function imageSpace(r: Reader, o: Obj | undefined, res: Dict | null): Promise<ImageSpace | null> {
  const v = r.get(o);
  const name = nameOf(v);
  if (name === "DeviceGray" || name === "G" || name === "CalGray") return { channels: 1, lookup: null };
  if (name === "DeviceRGB" || name === "RGB" || name === "CalRGB") return { channels: 3, lookup: null };
  if (name === "DeviceCMYK" || name === "CMYK") return { channels: 4, lookup: null, colour: DEVICE_CMYK };
  if (name !== null) {
    // a name the resources give the colour space
    const named = res ? r.get(res.get("ColorSpace")) : null;
    const cs = isDict(named) ? named.get(name) : undefined;
    return cs === undefined ? null : imageSpace(r, cs, null);
  }
  if (!Array.isArray(v) || v.length === 0) return null;
  switch (nameOf(r.get(v[0]))) {
    case "ICCBased": {
      const s = r.get(v[1]);
      const n = s instanceof Stream ? num(r.get(s.dict.get("N"))) : 0;
      // a CMYK profile converts through its table where Rodeo reads one, else as the device space does
      if (n === 4) {
        const cmyk = s instanceof Stream ? await profileCmyk(r, s) : null;
        return { channels: 4, lookup: null, colour: cmyk ? cmykIccSpace(cmyk) : DEVICE_CMYK };
      }
      const icc = s instanceof Stream ? await profileColor(r, s) : null;
      // a profile Rodeo reads is converted to sRGB; one it doesn't is taken as its /Alternate space, else as its components say
      if (!icc && s instanceof Stream && s.dict.has("Alternate")) return imageSpace(r, s.dict.get("Alternate"), res);
      if (n === 1) return { channels: 1, lookup: null, icc: icc ?? undefined };
      return n === 3 ? { channels: 3, lookup: null, icc: icc ?? undefined } : null;
    }
    case "CalRGB":
      return { channels: 3, lookup: null };
    case "CalGray":
      return { channels: 1, lookup: null };
    case "Lab":
      return { channels: 3, lookup: null, colour: labSpace(r, v[1]) };
    case "Indexed":
    case "I": {
      const base = await imageSpace(r, v[1], null);
      // the lookup table is a string or a stream of bytes (a stream is decoded here, as the picture needs its bytes)
      const tableObj = r.get(v[3]);
      const table = tableObj instanceof Stream ? await r.decode(tableObj).catch(() => null) : tableObj;
      if (base && base.colour && !base.lookup && table instanceof Uint8Array) {
        // an Indexed space over a converted colour (CMYK, Lab): each entry goes through the base's conversion once,
        // here, into sRGB bytes, so the picture reads it as an RGB palette (Lab's bytes map onto its range)
        const hival = num(r.get(v[2]));
        const n = base.channels;
        const range = base.colour.range ?? null;
        const rgb = new Uint8Array((hival + 1) * 3);
        for (let i = 0; i <= hival; i++) {
          const values: number[] = [];
          for (let k = 0; k < n; k++) {
            const lo = range ? range[2 * k] : 0;
            const hi = range ? range[2 * k + 1] : 1;
            values.push(lo + ((table[i * n + k] ?? 0) * (hi - lo)) / 255);
          }
          const c = base.colour.rgb(values);
          rgb[i * 3] = Math.round(255 * clamp01(c?.r ?? 0));
          rgb[i * 3 + 1] = Math.round(255 * clamp01(c?.g ?? 0));
          rgb[i * 3 + 2] = Math.round(255 * clamp01(c?.b ?? 0));
        }
        return { channels: 3, lookup: { hival, table: rgb } };
      }
      if (!base || base.lookup || base.colour || !(table instanceof Uint8Array)) return null;
      return { channels: base.channels, lookup: { hival: num(r.get(v[2])), table }, icc: base.icc };
    }
    default:
      return null;
  }
}

/** Whether a filter's name is the JPEG one. */
const isJpeg = (name: string | undefined): boolean => name === "DCTDecode" || name === "DCT";

/** The abbreviated keys an inline picture's dictionary may use (ISO 32000-1 Table 93), in full. */
const INLINE_KEYS: Record<string, string> = { W: "Width", H: "Height", BPC: "BitsPerComponent", CS: "ColorSpace", D: "Decode", DP: "DecodeParms", F: "Filter", IM: "ImageMask", I: "Interpolate" };
/** The abbreviated colour space names of an inline picture (Table 94). */
const INLINE_SPACES: Record<string, string> = { G: "DeviceGray", RGB: "DeviceRGB", CMYK: "DeviceCMYK", I: "Indexed" };
/** The abbreviated filter names an inline picture may use (Table 94), in full. */
const INLINE_FILTERS: Record<string, string> = { AHx: "ASCIIHexDecode", A85: "ASCII85Decode", LZW: "LZWDecode", Fl: "FlateDecode", RL: "RunLengthDecode", CCF: "CCITTFaxDecode", DCT: "DCTDecode" };

/**
 * An abbreviation of an inline picture: its full name when the table has the key as its own (`Object.hasOwn`: a name
 * such as `constructor` or `toString` read from the file must not find Object.prototype's members), else the name itself.
 */
const ownAbbrev = (table: Record<string, string>, key: string): string => (Object.hasOwn(table, key) ? table[key] : key);

/** An inline picture's colour space with its abbreviations spelt out, its base space of an Indexed space too. */
function expandInlineSpace(o: Obj): Obj {
  const full = (x: Obj): Obj => (x instanceof Name ? new Name(ownAbbrev(INLINE_SPACES, x.v)) : x);
  if (Array.isArray(o)) return o.map((x, i) => (i <= 1 ? full(x) : x));
  return full(o);
}

/** The filter names of an inline picture's dictionary, abbreviations spelt out (`/F /AHx` or `/F [/A85 /Fl]`). */
function inlineFilterNames(dict: Dict): string[] {
  const f = dict.get("Filter");
  const names = Array.isArray(f) ? f : f === undefined ? [] : [f];
  return names.map((x) => (x instanceof Name ? ownAbbrev(INLINE_FILTERS, x.v) : "")).filter((x) => x !== "");
}

/** The colour channels of a colour space an inline picture names directly, or null when it names a resource. */
function inlineChannels(o: Obj | undefined): number | null {
  const n = o instanceof Name ? ownAbbrev(INLINE_SPACES, o.v) : null;
  if (n === "DeviceGray" || n === "Indexed") return 1;
  if (n === "DeviceRGB") return 3;
  if (n === "DeviceCMYK") return 4;
  return null;
}

/**
 * An inline picture (BI … ID … EI) at `from`, after BI: its dictionary with the full keys, and its data.
 * Unfiltered data has a known length, which is taken when the EI follows it; otherwise the data runs to
 * the first EI that has white space or a delimiter on both sides. Null when the picture is not well formed.
 */
export function inlineImage(b: Uint8Array, from: number): { dict: Dict; data: Uint8Array; end: number } | null {
  const lex = new Lexer(b, from);
  const dict: Dict = new Map();
  for (;;) {
    const k = lex.object();
    if (k instanceof Op) {
      if (k.v !== "ID") return null;
      break;
    }
    if (!(k instanceof Name)) return null;
    const v = lex.object();
    if (v === undefined || v instanceof Op) return null;
    const key = ownAbbrev(INLINE_KEYS, k.v);
    dict.set(key, key === "ColorSpace" ? expandInlineSpace(v) : v);
  }
  let start = lex.pos + 1;
  if (start > b.length || !SPACE[b[lex.pos]]) return null;
  const isEI = (i: number): boolean => b[i] === 69 && b[i + 1] === 73 && (i + 2 >= b.length || SPACE[b[i + 2]] !== 0 || DELIM[b[i + 2]] !== 0);
  const filtered = dict.has("Filter");
  // Some writers put CR LF after ID, so the one white space the spec allows is followed by a second. A JPEG, a hex
  // or an ASCII85 stream ignores white space, so its extra bytes are skipped here; raw and Flate data are not.
  const skipsSpace = inlineFilterNames(dict).some((f) => f === "DCTDecode" || f === "ASCIIHexDecode" || f === "ASCII85Decode");
  if (skipsSpace) while (start < b.length && SPACE[b[start]]) start++;
  const mask = dict.get("ImageMask") === true;
  const ch = mask ? 1 : inlineChannels(dict.get("ColorSpace") ?? undefined);
  const width = num(dict.get("Width"));
  const height = num(dict.get("Height"));
  const bpc = num(dict.get("BitsPerComponent"), mask ? 1 : 8);
  if (!filtered && ch !== null && width >= 1 && height >= 1) {
    const len = Math.ceil((width * ch * bpc) / 8) * height;
    let j = start + len;
    if (j <= b.length && SPACE[b[j]]) j++;
    if (j + 1 < b.length && isEI(j)) return { dict, data: b.subarray(start, start + len), end: j + 2 };
  }
  for (let i = start; i + 1 < b.length; i++) {
    if (isEI(i) && i - 1 >= start && SPACE[b[i - 1]]) return { dict, data: b.subarray(start, i - 1), end: i + 2 };
  }
  // some writers put no white space before EI (a fax-coded glyph picture in a Type 3 font, say): then the first EI
  // that the content stream's own text follows (printable characters, or the stream's end) ends the data
  for (let i = start; i + 1 < b.length; i++) {
    if (isEI(i) && textFollows(b, i + 2)) return { dict, data: b.subarray(start, i), end: i + 2 };
  }
  return null;
}

/** Whether the bytes from `at` are content-stream text (printable ASCII and white space) for a few bytes, or the end. */
function textFollows(b: Uint8Array, at: number): boolean {
  for (let i = at; i < Math.min(b.length, at + 16); i++) {
    const c = b[i];
    if (!(c === 9 || c === 10 || c === 13 || (c >= 32 && c < 127))) return false;
  }
  return true;
}

const PNG_SIGNATURE = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10);

/**
 * zlib data (RFC 1950) of `data`, by the browser's or Node's deflate stream. Its bytes are the engine's own zlib's, so a
 * PNG's bytes differ between engines (its pixels do not); it is kept for speed: on a 23 MB picture it takes 0.64 s where
 * @rodeo.build/codecs' deflate takes 1.1 s in its module and 1.5 s in TypeScript. The module's pngOf (pdf.wasm's probe 75)
 * deflates with codecs' Rust, so pdfColourWasm.check.ts compares the PNGs' chunks with their image data inflated.
 */
async function zlib(data: Uint8Array): Promise<Uint8Array> {
  const cs = new CompressionStream("deflate");
  const writer = cs.writable.getWriter();
  writer.write(data as BufferSource).catch(() => undefined);
  writer.close().catch(() => undefined);
  const reader = cs.readable.getReader();
  const parts: Uint8Array[] = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
  }
  return concatBytes(parts);
}

/** A PNG of `px`, RGBA pixels `width` by `height`; its alpha channel is written only when `alpha` is set. */
export async function pngOf(px: Uint8Array, width: number, height: number, alpha: boolean): Promise<Uint8Array> {
  const ch = alpha ? 4 : 3;
  const row = width * ch + 1;
  // each row starts with its filter type, 0 for none
  const raw = new Uint8Array(row * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const from = (y * width + x) * 4;
      const to = y * row + 1 + x * ch;
      for (let k = 0; k < ch; k++) raw[to + k] = px[from + k];
    }
  }
  const ihdr = new Uint8Array(13);
  setU32be(ihdr, 0, width);
  setU32be(ihdr, 4, height);
  // 8 bits a channel; colour type 6 (RGBA) or 2 (RGB); no interlace
  ihdr[8] = 8;
  ihdr[9] = alpha ? 6 : 2;
  const chunk = (type: string, body: Uint8Array): Uint8Array => {
    const out = new Uint8Array(12 + body.length);
    setU32be(out, 0, body.length);
    for (let k = 0; k < 4; k++) out[4 + k] = type.charCodeAt(k);
    out.set(body, 8);
    setU32be(out, 8 + body.length, crc32(out.subarray(4, 8 + body.length)));
    return out;
  };
  return concatBytes([PNG_SIGNATURE, chunk("IHDR", ihdr), chunk("IDAT", await zlib(raw)), chunk("IEND", new Uint8Array())]);
}

// ---- drawing a page ------------------------------------------------------------------------

/** [a b c d e f]: x' = a·x + c·y + e, y' = b·x + d·y + f */
type M6 = [number, number, number, number, number, number];
const IDENTITY: M6 = [1, 0, 0, 1, 0, 0];

/** `m` then `n` */
export function mul(m: M6, n: M6): M6 {
  return [
    m[0] * n[0] + m[1] * n[2],
    m[0] * n[1] + m[1] * n[3],
    m[2] * n[0] + m[3] * n[2],
    m[2] * n[1] + m[3] * n[3],
    m[4] * n[0] + m[5] * n[2] + n[4],
    m[4] * n[1] + m[5] * n[3] + n[5],
  ];
}

const apply = (m: M6, x: number, y: number): Pt => ({ x: m[0] * x + m[2] * y + m[4], y: m[1] * x + m[3] * y + m[5] });

export interface ColorSpace {
  /** components a colour takes */
  readonly n: number;
  /** the colour it starts with when chosen: black, or full tint */
  readonly initial: readonly number[];
  /** each component's range, low and high, where it isn't 0 to 1 (Lab's L*, a* and b*): an Indexed table's bytes are mapped onto it */
  readonly range?: readonly number[];
  rgb(c: readonly number[]): PdfColor | null;
}

const gray = (v: number): PdfColor => ({ r: v, g: v, b: v });
const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));
const DEVICE_GRAY: ColorSpace = { n: 1, initial: [0], rgb: (c) => gray(clamp01(c[0] ?? 0)) };
const DEVICE_RGB: ColorSpace = { n: 3, initial: [0, 0, 0], rgb: (c) => ({ r: clamp01(c[0] ?? 0), g: clamp01(c[1] ?? 0), b: clamp01(c[2] ?? 0) }) };
const DEVICE_CMYK: ColorSpace = {
  n: 4,
  initial: [0, 0, 0, 1],
  rgb: (c) => {
    const k = clamp01(c[3] ?? 0);
    return { r: (1 - clamp01(c[0] ?? 0)) * (1 - k), g: (1 - clamp01(c[1] ?? 0)) * (1 - k), b: (1 - clamp01(c[2] ?? 0)) * (1 - k) };
  },
};
/** a pattern paints with something openvwx doesn't draw; it's shown mid-grey */
const PATTERN: ColorSpace = { n: 0, initial: [], rgb: () => gray(0.5) };

/** A four-component ICC space whose table the profile converts to sRGB; the same clamping as the device rule. */
function cmykIccSpace(icc: IccCmykColor): ColorSpace {
  return {
    n: 4,
    initial: [0, 0, 0, 1],
    rgb: (c) => {
      const [r, g, b] = icc.rgb(clamp01(c[0] ?? 0), clamp01(c[1] ?? 0), clamp01(c[2] ?? 0), clamp01(c[3] ?? 0));
      return { r, g, b };
    },
  };
}

/** An ICC-based space of `n` components (1 or 3) whose colours the profile converts to sRGB. */
function iccSpace(n: 1 | 3, icc: IccColor): ColorSpace {
  if (n === 1) {
    return {
      n: 1,
      initial: [0],
      rgb: (c) => {
        const v = clamp01(c[0] ?? 0);
        return gray(icc.rgb(v, v, v)[0]);
      },
    };
  }
  return {
    n: 3,
    initial: [0, 0, 0],
    rgb: (c) => {
      const [r, g, b] = icc.rgb(clamp01(c[0] ?? 0), clamp01(c[1] ?? 0), clamp01(c[2] ?? 0));
      return { r, g, b };
    },
  };
}

// ---- clipping, dashes, colour and layers --------------------------------------------------

export const boxMeet = (a: BBox, b: BBox): BBox => ({ x0: Math.max(a.x0, b.x0), y0: Math.max(a.y0, b.y0), x1: Math.min(a.x1, b.x1), y1: Math.min(a.y1, b.y1) });
export const boxEmpty = (b: BBox): boolean => !(b.x1 > b.x0 && b.y1 > b.y0);

/**
 * The pixels of a picture that a clip lets through: `vis` is the visible part of `box`, the box the
 * picture fills, and the result is those pixels (row 0 at the top) and the box they fill once cut.
 */
export function pictureCut(box: BBox, vis: BBox, width: number, height: number): PictureCut {
  const bw = box.x1 - box.x0;
  const bh = box.y1 - box.y0;
  const x = Math.max(0, Math.floor(((vis.x0 - box.x0) / bw) * width + 1e-9));
  const x1 = Math.min(width, Math.ceil(((vis.x1 - box.x0) / bw) * width - 1e-9));
  const y = Math.max(0, Math.floor(((box.y1 - vis.y1) / bh) * height + 1e-9));
  const y1 = Math.min(height, Math.ceil(((box.y1 - vis.y0) / bh) * height - 1e-9));
  return {
    x,
    y,
    width: x1 - x,
    height: y1 - y,
    box: { x0: box.x0 + (x / width) * bw, x1: box.x0 + (x1 / width) * bw, y1: box.y1 - (y / height) * bh, y0: box.y1 - (y1 / height) * bh },
  };
}
const inBox = (p: Pt, b: BBox): boolean => p.x >= b.x0 && p.x <= b.x1 && p.y >= b.y0 && p.y <= b.y1;
const sameAt = (a: Pt, b: Pt): boolean => Math.abs(a.x - b.x) < 1e-6 && Math.abs(a.y - b.y) < 1e-6;

/** The points without repeats in a row, and without the closing point that repeats the first. */
export function uniquePoints(points: readonly Pt[]): Pt[] {
  const out: Pt[] = [];
  for (const p of points) if (!out.length || !sameAt(out[out.length - 1], p)) out.push(p);
  if (out.length > 1 && sameAt(out[0], out[out.length - 1])) out.pop();
  return out;
}

/** The rectangle a clip path is when it is one axis-aligned rectangle; null for anything else. */
export function rectOf(subs: readonly PdfSubpath[]): BBox | null {
  if (subs.length !== 1) return null;
  const pts = uniquePoints(subs[0].points);
  if (pts.length !== 4) return null;
  const x0 = Math.min(...pts.map((p) => p.x));
  const x1 = Math.max(...pts.map((p) => p.x));
  const y0 = Math.min(...pts.map((p) => p.y));
  const y1 = Math.max(...pts.map((p) => p.y));
  if (!(x1 > x0 && y1 > y0)) return null;
  const corner = (p: Pt): boolean => (Math.abs(p.x - x0) < 1e-6 || Math.abs(p.x - x1) < 1e-6) && (Math.abs(p.y - y0) < 1e-6 || Math.abs(p.y - y1) < 1e-6);
  return pts.every(corner) ? { x0, y0, x1, y1 } : null;
}

/** A polygon cut to a rectangle, one edge of the rectangle at a time (Sutherland and Hodgman). */
export function cutPolygon(pts: readonly Pt[], r: BBox): Pt[] {
  const halve = (ps: readonly Pt[], inside: (p: Pt) => boolean, cut: (a: Pt, b: Pt) => Pt): Pt[] => {
    const out: Pt[] = [];
    for (let i = 0; i < ps.length; i++) {
      const cur = ps[i];
      const prev = ps[(i + ps.length - 1) % ps.length];
      const ci = inside(cur);
      const pi = inside(prev);
      if (ci) {
        if (!pi) out.push(cut(prev, cur));
        out.push(cur);
      } else if (pi) out.push(cut(prev, cur));
    }
    return out;
  };
  const atX = (x: number) => (a: Pt, b: Pt): Pt => ({ x, y: a.y + ((x - a.x) / (b.x - a.x)) * (b.y - a.y) });
  const atY = (y: number) => (a: Pt, b: Pt): Pt => ({ x: a.x + ((y - a.y) / (b.y - a.y)) * (b.x - a.x), y });
  let out = halve([...pts], (p) => p.x >= r.x0, atX(r.x0));
  if (out.length) out = halve(out, (p) => p.x <= r.x1, atX(r.x1));
  if (out.length) out = halve(out, (p) => p.y >= r.y0, atY(r.y0));
  if (out.length) out = halve(out, (p) => p.y <= r.y1, atY(r.y1));
  return out;
}

/** The part of the segment a to b inside a rectangle (Liang and Barsky), or null when none is. */
export function cutSegment(a: Pt, b: Pt, r: BBox): [Pt, Pt] | null {
  let t0 = 0;
  let t1 = 1;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  // each edge gives p * t <= q
  const edge = (p: number, q: number): boolean => {
    if (p === 0) return q >= 0;
    const t = q / p;
    if (p < 0) {
      if (t > t1) return false;
      if (t > t0) t0 = t;
    } else {
      if (t < t0) return false;
      if (t < t1) t1 = t;
    }
    return true;
  };
  if (!edge(-dx, a.x - r.x0) || !edge(dx, r.x1 - a.x) || !edge(-dy, a.y - r.y0) || !edge(dy, r.y1 - a.y)) return null;
  return [
    { x: a.x + t0 * dx, y: a.y + t0 * dy },
    { x: a.x + t1 * dx, y: a.y + t1 * dy },
  ];
}

/** The pieces of an open polyline (or a closed one's outline) that lie inside a rectangle. */
export function cutPolyline(pts: readonly Pt[], closed: boolean, r: BBox): Pt[][] {
  const runs: Pt[][] = [];
  let run: Pt[] | null = null;
  const n = pts.length;
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const seg = cutSegment(pts[i], pts[(i + 1) % n], r);
    if (!seg) {
      run = null;
      continue;
    }
    const [a, b] = seg;
    if (!run || !sameAt(run[run.length - 1], a)) {
      run = [a];
      runs.push(run);
    }
    run.push(b);
  }
  return runs.filter((x) => x.length >= 2);
}

/** A painted path's subpaths cut to a clip rectangle: a filled outline as a polygon, a stroke as lines. */
export function clipSubpaths(subs: readonly PdfSubpath[], r: BBox, filled: boolean): PdfSubpath[] {
  const out: PdfSubpath[] = [];
  for (const s of subs) {
    if (s.points.every((p) => inBox(p, r))) {
      out.push(s);
    } else if (s.closed && filled) {
      const pts = cutPolygon(s.points, r);
      if (pts.length >= 3) out.push({ points: pts, closed: true });
    } else {
      for (const pts of cutPolyline(s.points, s.closed, r)) out.push({ points: pts, closed: false });
    }
  }
  return out;
}

/**
 * The outlines a shading covers under a clip: the clip rectangle as one outline, or the one clip path that
 * isn't a rectangle (cut to the rectangle too, when there is one). Null when the clip has no single outline.
 */
export function clipRings(clip: Clip): Pt[][] | null {
  if (clip.shaped) {
    if (!clip.shape) return null;
    const rings = clip.shape.map((q) => (clip.rect ? cutPolygon(q.points, clip.rect) : q.points));
    return rings.filter((q) => q.length >= 3);
  }
  const c = clip.rect;
  if (!c) return null;
  return [[{ x: c.x0, y: c.y0 }, { x: c.x1, y: c.y0 }, { x: c.x1, y: c.y1 }, { x: c.x0, y: c.y1 }]];
}

/**
 * A PDF dash array (user units, a dash then a gap, repeated when its length is odd) as a line type in
 * points: a dash positive, a gap negative, a dot 0, as the DXF reader gives them. Empty when solid.
 */
export function lineDashes(pattern: readonly number[], k: number): number[] {
  const arr = pattern.length % 2 ? [...pattern, ...pattern] : [...pattern];
  if (!arr.some((v) => v > 0)) return [];
  return arr.map((v, i) => {
    const p = Math.abs(v) * k;
    if (i % 2 === 0) return p;
    // a gap of zero would read as a dot, so it is made a sliver of a gap
    return p > 0 ? -p : -1e-6;
  });
}

/**
 * A Lab colour space's colours: L* 0 to 100, and a* and b* within its Range, converted to sRGB through its
 * WhitePoint (D65 when it has none). Its `range` is the Decode array a picture's samples take by default.
 */
function labSpace(r: Reader, o: Obj | undefined): ColorSpace {
  const dict = r.get(o);
  const range = isDict(dict) ? r.get(dict.get("Range")) : null;
  const rg = Array.isArray(range) && range.length === 4 ? range.map((x) => num(r.get(x))) : [-100, 100, -100, 100];
  const white = isDict(dict) ? r.get(dict.get("WhitePoint")) : null;
  const wp = Array.isArray(white) && white.length === 3 ? white.map((x) => num(r.get(x))) : [0.95047, 1, 1.08883];
  const clampTo = (x: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, x));
  return {
    n: 3,
    initial: [0, 0, 0],
    range: [0, 100, rg[0], rg[1], rg[2], rg[3]],
    rgb: (c) => {
      const [R, G, B] = labToSrgbFrom(wp, clampTo(c[0] ?? 0, 0, 100), clampTo(c[1] ?? 0, rg[0], rg[1]), clampTo(c[2] ?? 0, rg[2], rg[3]));
      return { r: R, g: G, b: B };
    },
  };
}

/** A PDF text string as text: UTF-16BE behind a byte order mark, else Latin-1. */
export function textOf(o: Obj | undefined): string | undefined {
  if (!(o instanceof Uint8Array)) return undefined;
  if (o[0] === 0xfe && o[1] === 0xff) {
    let s = "";
    for (let i = 2; i + 1 < o.length; i += 2) s += String.fromCharCode((o[i] << 8) | o[i + 1]);
    return s;
  }
  return Array.from(o, (c) => String.fromCharCode(c)).join("");
}

/** The object number of an indirect reference, else null. */
const refNum = (o: Obj | undefined): number | null => (o instanceof Ref ? o.num : null);

/** The object numbers of the references in an array (or of one reference), resolved through the reader. */
export function refsIn(r: Reader, o: Obj | undefined): number[] {
  const v = r.get(o);
  const list: Obj[] = Array.isArray(v) ? v : o === undefined || o === null ? [] : [o];
  return list.map(refNum).filter((n): n is number => n !== null);
}

/** The file's optional content: each group's name, and the groups the default configuration hides. */
interface OptionalContent {
  readonly names: ReadonlyMap<number, string>;
  readonly off: ReadonlySet<number>;
}

const NO_CONTENT: OptionalContent = { names: new Map(), off: new Set() };

/** Reads /OCProperties: the groups' names, and which are off by the default configuration /D. */
export function optionalContent(r: Reader, root: Dict): OptionalContent {
  const props = r.get(root.get("OCProperties"));
  if (!isDict(props)) return NO_CONTENT;
  const names = new Map<number, string>();
  const all = refsIn(r, props.get("OCGs"));
  const groups = r.get(props.get("OCGs"));
  if (Array.isArray(groups)) {
    for (const g of groups) {
      const n = refNum(g);
      const d = r.get(g);
      const t = isDict(d) ? textOf(r.get(d.get("Name"))) : undefined;
      if (n !== null && t !== undefined) names.set(n, t);
    }
  }
  const d = r.get(props.get("D"));
  const off = new Set<number>();
  if (!isDict(d)) return { names, off };
  const on = new Set(refsIn(r, d.get("ON")));
  if (nameOf(r.get(d.get("BaseState"))) === "OFF") {
    // every group starts off, except those the /ON list turns on
    for (const n of all) if (!on.has(n)) off.add(n);
  } else {
    for (const n of refsIn(r, d.get("OFF"))) off.add(n);
  }
  return { names, off };
}

/**
 * The clip in force: a rectangle in page points (null when nothing clips), and whether a clip that
 * isn't a rectangle has been set (it is noted, not applied).
 */
export interface Clip {
  rect: BBox | null;
  shaped: boolean;
  /** the outline of the one clip that isn't a rectangle, when it is the only one in force (a shading is painted through it) */
  shape?: PdfSubpath[];
}

interface GState {
  ctm: M6;
  strokeSpace: ColorSpace;
  fillSpace: ColorSpace;
  stroke: PdfColor | null;
  fill: PdfColor | null;
  /** the constant alphas the ExtGState sets: /CA for stroking, /ca for everything else (fills, shadings, filled text) */
  strokeAlpha: number;
  fillAlpha: number;
  lineWidth: number;
  /** the dash array in user units (the PDF's `d`), empty when solid */
  dash: readonly number[];
  cap: number;
  join: number;
  miter: number;
  clip: Clip;
  /**
   * The shading a Pattern fill paints with, when its pattern is a shading (type 2): the shading and the
   * matrix from its space to the page. Null for any other fill; `fill` is then the colour that stands in.
   */
  fillShading: { shading: Obj; ctm: M6 } | null;
  /** the default user space of the page or form the state is in: a pattern's space is this, under its matrix */
  base: M6;
  font: Font | null;
  size: number;
  charSpace: number;
  wordSpace: number;
  hScale: number;
  leading: number;
  rise: number;
  render: number;
  /** inside a Type 3 glyph that starts with d1: its colour operators are ignored and it paints in the text's colour */
  uncoloured?: boolean;
}

/** The graphics state a page or an annotation starts with, under `ctm`: black, solid and unclipped. */
export function startState(ctm: M6): GState {
  return {
    ctm,
    strokeSpace: DEVICE_GRAY,
    fillSpace: DEVICE_GRAY,
    stroke: gray(0),
    fill: gray(0),
    strokeAlpha: 1,
    fillAlpha: 1,
    lineWidth: 1,
    dash: [],
    cap: 0,
    join: 0,
    miter: 10,
    clip: { rect: null, shaped: false },
    fillShading: null,
    base: ctm,
    font: null,
    size: 0,
    charSpace: 0,
    wordSpace: 0,
    hScale: 100,
    leading: 0,
    rise: 0,
    render: 0,
  };
}

/** The text run being joined: the last text and where its baseline ended. */
interface Run {
  text: PdfText;
  end: Pt;
  /** the pieces of a run with a right-to-left letter, in page order (its text is their reading order) */
  items?: LineItem[];
  /** spaces followed it, not written yet */
  spaced?: boolean;
}

/** The interactive form's default resources and its NeedAppearances flag, from the catalogue's /AcroForm. */
interface FormInfo {
  dr: Dict | null;
  needAppearances: boolean;
}

/**
 * A widget's text field: its full name, value and default appearance, each inherited down the /Parent chain.
 * Null when the field is not a text field (/FT /Tx).
 */
export function formText(r: Reader, a: Dict): { name: string; value: string | null; da: string | null } | null {
  const up = (key: string): Obj | undefined => {
    let d: Dict | null = a;
    for (let depth = 0; d && depth < 32; depth++) {
      if (d.has(key)) return r.get(d.get(key));
      const parent = r.get(d.get("Parent"));
      d = isDict(parent) ? parent : null;
    }
    return undefined;
  };
  if (nameOf(up("FT")) !== "Tx") return null;
  const names: string[] = [];
  let d: Dict | null = a;
  for (let depth = 0; d && depth < 32; depth++) {
    const t = textString(r.get(d.get("T")));
    if (t !== null) names.unshift(t);
    const parent = r.get(d.get("Parent"));
    d = isDict(parent) ? parent : null;
  }
  const da = up("DA");
  return {
    name: names.join("."),
    value: textString(up("V")),
    da: da instanceof Uint8Array ? Array.from(da, (c) => String.fromCharCode(c)).join("") : null,
  };
}

/**
 * The resources a field's text is drawn with: the form's /DR fonts, and Helvetica under the name the default
 * appearance gives when the form has no such font.
 */
export function formResources(r: Reader, dr: Dict | null, font: string): Dict {
  const fonts: Dict = new Map();
  const listed = dr ? r.get(dr.get("Font")) : null;
  if (isDict(listed)) for (const [k, v] of listed) fonts.set(k, v);
  if (!fonts.has(font)) {
    fonts.set(
      font,
      new Map<string, Obj>([
        ["Type", new Name("Font")],
        ["Subtype", new Name("Type1")],
        ["BaseFont", new Name("Helvetica")],
        ["Encoding", new Name("WinAnsiEncoding")],
      ]),
    );
  }
  return new Map<string, Obj>([["Font", fonts]]);
}

/** The colour space an object names (Painter.colorSpace): device names, a resource name, or an array. */
export async function colorSpaceOf(r: Reader, o: Obj, res: Dict | null): Promise<ColorSpace> {
  let v = r.get(o);
  const n = nameOf(v);
  if (n === "DeviceGray" || n === "G" || n === "CalGray") return DEVICE_GRAY;
  if (n === "DeviceRGB" || n === "RGB" || n === "CalRGB") return DEVICE_RGB;
  if (n === "DeviceCMYK" || n === "CMYK") return DEVICE_CMYK;
  if (n === "Pattern") return PATTERN;
  if (n !== null) {
    const named = res ? r.get(res.get("ColorSpace")) : null;
    v = isDict(named) ? r.get(named.get(n)) : null;
    if (v === null) return DEVICE_GRAY;
    if (nameOf(v)) return colorSpaceOf(r, v, null);
  }
  if (!Array.isArray(v) || v.length === 0) return DEVICE_GRAY;
  const family = nameOf(r.get(v[0]));
  switch (family) {
    case "ICCBased": {
      const s = r.get(v[1]);
      const comps = s instanceof Stream ? num(r.get(s.dict.get("N")), 3) : 3;
      if (comps === 4) {
        // a CMYK profile whose A2B0 table Rodeo reads converts through it; otherwise the device CMYK rule
        const cmyk = s instanceof Stream ? await profileCmyk(r, s) : null;
        return cmyk ? cmykIccSpace(cmyk) : DEVICE_CMYK;
      }
      const icc = s instanceof Stream ? await profileColor(r, s) : null;
      // a profile Rodeo reads gives its own colours, converted to sRGB; one it doesn't takes its /Alternate space, else the device space of its components
      if (!icc && s instanceof Stream && s.dict.has("Alternate")) return colorSpaceOf(r, s.dict.get("Alternate") ?? null, res);
      if (comps === 1) return icc ? iccSpace(1, icc) : DEVICE_GRAY;
      return icc ? iccSpace(3, icc) : DEVICE_RGB;
    }
    case "CalRGB":
      return DEVICE_RGB;
    case "Lab":
      return labSpace(r, v[1]);
    case "CalGray":
      return DEVICE_GRAY;
    case "Indexed":
    case "I": {
      const base = await colorSpaceOf(r, v[1] ?? null, res);
      const hival = num(r.get(v[2]));
      const lookup = r.get(v[3]);
      const table = lookup instanceof Uint8Array ? lookup : null;
      return {
        n: 1,
        initial: [0],
        rgb: (c) => {
          const i = Math.max(0, Math.min(hival, Math.round(c[0] ?? 0)));
          if (!table) return gray(0);
          // a table byte is 0 to 255 across its base component's range (0 to 1 but for Lab: ISO 32000-1, 8.6.6.3)
          return base.rgb(Array.from({ length: base.n }, (_, k) => {
            const lo = base.range?.[2 * k] ?? 0;
            const hi = base.range?.[2 * k + 1] ?? 1;
            return lo + ((table[i * base.n + k] ?? 0) / 255) * (hi - lo);
          }));
        },
      };
    }
    case "Separation":
    case "DeviceN": {
      // the colorants: a Separation names one, a DeviceN names each of its components
      const names = r.get(v[1]);
      const colorants = family === "DeviceN" && Array.isArray(names) ? names.map((x) => nameOf(r.get(x)) ?? "") : [nameOf(names) ?? ""];
      const comps = colorants.length;
      const ones = Array.from({ length: comps }, () => 1);
      // the spec's two special names: None paints nothing, and All is every ink at the tint (black at full tint)
      if (colorants.every((x) => x === "None")) return { n: comps, initial: ones, rgb: () => null };
      if (colorants[0] === "All" && comps === 1) return { n: 1, initial: [1], rgb: (c) => gray(1 - clamp01(c[0] ?? 0)) };
      const alt = await colorSpaceOf(r, v[2] ?? null, res);
      const tint = await prepareFunctionOutputs(r, v[3] ?? null);
      // a tint transform Rodeo can't read leaves the colour as the tint alone: full tint black, a tint t gray at 1 - t
      const fallback = (c: readonly number[]): PdfColor => gray(1 - clamp01(Math.max(...c.slice(0, comps), 0)));
      if (!tint || alt.n === 0) return { n: comps, initial: ones, rgb: fallback };
      // the tint transform runs on each colour, cached by its tints to 1/4096 (a colour is set once per fill, not per pixel)
      const cache = new Map<string, PdfColor | null>();
      return {
        n: comps,
        initial: ones,
        rgb: (c) => {
          const input = Array.from({ length: comps }, (_, k) => clamp01(c[k] ?? 0));
          const key = input.map((x) => Math.round(x * 4096)).join(",");
          const hit = cache.get(key);
          if (hit !== undefined) return hit;
          const out = tint(input);
          const colour = out && out.length >= alt.n ? alt.rgb(out.slice(0, alt.n)) : fallback(input);
          if (cache.size > 65536) cache.clear();
          cache.set(key, colour);
          return colour;
        },
      };
    }
    case "Pattern":
      return PATTERN;
    default:
      return DEVICE_GRAY;
  }
}
export class Painter {
  readonly paths: PdfPath[] = [];
  readonly texts: PdfText[] = [];
  readonly pictures: PdfPicture[] = [];
  /** the text fields with a widget on the page, in the order the annotations list them */
  readonly fields: PdfField[] = [];
  readonly skipped: Record<string, number> = {};
  private readonly fonts = new Map<Dict, Promise<Font>>();
  private run: Run | null = null;
  /** the marked-content entries open now (BMC, BDC, and XObjects with /OC); a hidden one hides what is inside */
  private readonly marks: { hidden: boolean; name?: string; actual?: string; said?: boolean; use?: boolean }[] = [];
  /** set when a painted thing was under a clip that is not a rectangle, which is not applied */
  shapedClip = false;
  /** how many gradients were painted as their middle colour */
  flatGradients = 0;
  /** how many gradients were painted as bands of solid colour, each band its own colour */
  bandedGradients = 0;
  /** how many gradients came in as one shape with a gradient fill (PdfPath.gradient) */
  gradientsFilled = 0;
  /** the Type 3 state this page shares with the patterns it reads (a pattern's cell can show a glyph's font too) */
  private t3: Type3State = { glyphs: 0, active: new Set<Dict>(), bodies: new Map<Stream, Uint8Array>(), skipped: {}, masked: false };
  /** how many Type 3 glyph procedures have been run on this page (at most MAX_TYPE3_GLYPHS) */
  get type3Glyphs(): number {
    return this.t3.glyphs;
  }
  /** what the Type 3 glyph runs left out, by kind (added to the page's skipped list) */
  get type3Skipped(): Record<string, number> {
    return this.t3.skipped;
  }
  private skipType3(kind: string): void {
    this.t3.skipped[kind] = (this.t3.skipped[kind] ?? 0) + 1;
  }

  /** the fitted stops and middle colour of each shading (null when it has none that fit), by its dictionary */
  private readonly stopCache = new Map<Dict, { stops: { at: number; color: PdfColor }[]; mid: PdfColor } | null>();

  constructor(
    private readonly r: Reader,
    private readonly oc: OptionalContent = NO_CONTENT,
    /** whether an axial or concentric radial shading that fits comes in as one gradient fill (else as bands) */
    private readonly asGradients = true,
  ) {}

  /** Whether what is drawn now is shown: no open entry hides it. */
  private shown(): boolean {
    return !this.marks.some((m) => m.hidden);
  }

  /** The name of the innermost open group that has one, the PDF layer what is drawn now belongs to. */
  /** Gives the paths painted from `from` on the graphics state's constant alphas: /ca on their fills, /CA on their strokes. */
  private seeThrough(from: number, st: GState): void {
    if (st.fillAlpha >= 1 && st.strokeAlpha >= 1) return;
    for (let i = from; i < this.paths.length; i++) {
      const p = this.paths[i];
      if (p.fill && st.fillAlpha < 1) p.fillOpacity = st.fillAlpha;
      if (p.stroke && st.strokeAlpha < 1) p.strokeOpacity = st.strokeAlpha;
    }
  }

  /** Gives the pictures drawn from `from` on the graphics state's /ca, which a picture is painted with. */
  private seeThroughPictures(from: number, st: GState): void {
    if (st.fillAlpha < 1) for (let i = from; i < this.pictures.length; i++) this.pictures[i].opacity = st.fillAlpha;
  }

  private layerNow(): string | undefined {
    for (let i = this.marks.length - 1; i >= 0; i--) {
      const n = this.marks[i].name;
      if (n !== undefined) return n;
    }
    return undefined;
  }

  /** Whether an optional content group or membership dictionary (`o`) is on, and the name of the group it shows. */
  private ocState(o: Obj, depth = 0): { on: boolean; name?: string } {
    const r = this.r;
    const d = r.get(o);
    if (!isDict(d)) return { on: true };
    if (nameOf(r.get(d.get("Type"))) === "OCMD" && depth < 8) {
      const raw = d.get("OCGs");
      const v = r.get(raw);
      const list: Obj[] = Array.isArray(v) ? v : raw === undefined ? [] : [raw];
      const states = list.map((m) => this.ocState(m, depth + 1));
      const policy = nameOf(r.get(d.get("P"))) ?? "AnyOn";
      let on: boolean;
      if (states.length === 0) on = true;
      else if (policy === "AllOn") on = states.every((s) => s.on);
      else if (policy === "AnyOff") on = states.some((s) => !s.on);
      else if (policy === "AllOff") on = states.every((s) => !s.on);
      else on = states.some((s) => s.on);
      return { on, name: states[0]?.name };
    }
    const n = refNum(o);
    const name = n !== null ? this.oc.names.get(n) : textOf(r.get(d.get("Name")));
    return { on: n === null || !this.oc.off.has(n), name };
  }

  /**
   * The colour a shading is painted as, one colour for the whole area: a function-based (type 1) or
   * axial or radial (types 2 and 3) shading at the middle of its domain, a mesh (types 4 to 7) at the
   * average of its vertex colours. Null for a shading with no colour to read.
   */
  private async shadingColour(shObj: Obj, res: Dict | null): Promise<PdfColor | null> {
    const r = this.r;
    const sh = r.get(shObj);
    const dict = sh instanceof Stream ? sh.dict : sh;
    if (!isDict(dict)) return null;
    const type = num(r.get(dict.get("ShadingType")));
    const cs = await this.colorSpace(dict.get("ColorSpace") ?? null, res);
    if (cs.n === 0) return null;
    let comps: number[] | null = null;
    if (type === 1) {
      const domain = numbersOf(r, dict.get("Domain")) ?? [0, 1, 0, 1];
      const fo = r.get(dict.get("Function"));
      comps = fo === null ? null : await functionOutputs(r, fo, [(domain[0] + domain[1]) / 2, (domain[2] + domain[3]) / 2]);
    } else if (type === 2 || type === 3) {
      const domain = numbersOf(r, dict.get("Domain")) ?? [0, 1];
      const t = (domain[0] + domain[1]) / 2;
      const fo = r.get(dict.get("Function"));
      comps = fo === null ? null : await functionOutputs(r, fo, [t]);
    } else if (type >= 4 && type <= 7 && sh instanceof Stream) {
      comps = await meshAverage(r, sh, type, cs, r.get(dict.get("Function")));
    }
    if (!comps || comps.length < cs.n) return null;
    return cs.rgb(comps.slice(0, cs.n));
  }

  /**
   * The shading a `scn` names when it names a shading pattern (PatternType 2), with the matrix from the
   * pattern's space to the page (the matrix applied to `base`, the default space the fill is in). Null for any
   * other fill.
   */
  private async shadingPatternFor(space: ColorSpace, ops: readonly unknown[], res: Dict | null, base: M6): Promise<{ shading: Obj; ctm: M6 } | null> {
    if (space !== PATTERN) return null;
    const name = ops.find((o): o is Name => o instanceof Name);
    if (!name) return null;
    const r = this.r;
    const pats = res ? r.get(res.get("Pattern")) : null;
    if (!isDict(pats)) return null;
    const p = r.get(pats.get(name.v));
    const dict = p instanceof Stream ? p.dict : p;
    if (!isDict(dict) || num(r.get(dict.get("PatternType"))) !== 2) return null;
    const shading = dict.get("Shading");
    if (shading === undefined) return null;
    const mx = numbersOf(r, dict.get("Matrix"));
    const pm: M6 = mx && mx.length === 6 ? (mx as M6) : IDENTITY;
    return { shading, ctm: mul(pm, base) };
  }

  /**
   * The gradient an axial (type 2) or radial (type 3) shading comes in as, when Rodeo's gradient is exactly that shading.
   * Rodeo lays a linear gradient from its origin to a point and a radial one round its origin out to a point, both with
   * the colour past either end held: so an axial shading must have both Extends on, and a radial one must be concentric
   * (its two centres equal) and start from radius 0 with its outer Extend on (the start Extend would paint a point).
   * The transform must be a similarity, so the colour lines stay square to the axis and a circle stays a circle. Each
   * region ring must lie near enough its origin for the renderer to lay the gradient from it (its origin within twice the
   * ring's size of the ring, the renderer's own test). The stops are sampled from the function (fitStops), once per
   * shading. Null when any of that fails, which leaves the shading as bands.
   */
  private async shadingGradient(dict: Dict, type: number, cs: ColorSpace, fo: Obj, ctm: M6, region: readonly (readonly Pt[])[]): Promise<{ gradient: PdfGradient; mid: PdfColor } | null> {
    const r = this.r;
    const [a, b, c, d] = ctm;
    const len2 = a * a + b * b;
    // the two axes of the transform are square and the same length: a similarity
    if (!(len2 > 1e-12) || Math.abs(a * c + b * d) > 1e-9 * len2 || Math.abs(c * c + d * d - len2) > 1e-9 * len2) return null;
    const [ext0, ext1] = extendsOf(r, dict);
    const coords = numbersOf(r, dict.get("Coords"));
    let origin: Pt;
    let u: Pt;
    if (type === 2) {
      if (!coords || coords.length < 4 || !ext0 || !ext1) return null;
      const [x0, y0, x1, y1] = coords;
      if (x0 === x1 && y0 === y1) return null;
      origin = apply(ctm, x0, y0);
      u = apply(ctm, x1, y1);
    } else {
      if (!coords || coords.length < 6 || !ext1) return null;
      const [x0, y0, r0, x1, y1, r1] = coords;
      if (r0 !== 0 || x0 !== x1 || y0 !== y1 || !(r1 > 0)) return null;
      origin = apply(ctm, x0, y0);
      u = apply(ctm, x0 + r1, y0);
    }
    // the renderer lays a gradient from its origin only when the origin is near the shape (renderer.ts, mappingFits)
    for (const ring of region) {
      const box = boxOfPoints(ring);
      if (!box) continue;
      const size = Math.max(box.x1 - box.x0, box.y1 - box.y0);
      const gap = Math.max(box.x0 - origin.x, origin.x - box.x1, box.y0 - origin.y, origin.y - box.y1, 0);
      if (!(gap <= 2 * size)) return null;
    }
    let fitted = this.stopCache.get(dict);
    if (fitted === undefined) {
      const domain = numbersOf(r, dict.get("Domain")) ?? [0, 1];
      const t0 = domain[0];
      const t1 = domain[1];
      const samples: number[][] = [];
      let ok = domain.length >= 2;
      for (let i = 0; ok && i <= FIT_SAMPLES; i++) {
        const out = await functionOutputs(r, fo, [t0 + ((t1 - t0) * i) / FIT_SAMPLES]);
        const col = out && out.length >= cs.n ? cs.rgb(out.slice(0, cs.n)) : null;
        if (!col) ok = false;
        else samples.push([col.r, col.g, col.b]);
      }
      const stops = ok ? fitStops(samples) : null;
      fitted = stops ? { stops: stops.map((st) => ({ at: st.at, color: { r: st.rgb[0], g: st.rgb[1], b: st.rgb[2] } })), mid: { r: samples[FIT_SAMPLES / 2][0], g: samples[FIT_SAMPLES / 2][1], b: samples[FIT_SAMPLES / 2][2] } } : null;
      this.stopCache.set(dict, fitted);
    }
    if (!fitted) return null;
    // the mapping's third point: u turned a quarter turn about the origin
    const v: Pt = { x: origin.x - (u.y - origin.y), y: origin.y + (u.x - origin.x) };
    return { gradient: { shape: type === 2 ? 1 : 2, origin, u, v, stops: fitted.stops }, mid: fitted.mid };
  }

  /**
   * A function-based (type 1), axial (type 2) or radial (type 3) shading painted as bands of solid colour over
   * `rings`, the page-space outlines of the region it fills. Its space is the one `ctm` maps to the page. Each band
   * takes its colour at its middle, as many bands as the colour run needs for neighbours to differ by about 2 of 255
   * a channel (see bandCount); a function-based shading is a grid of cells instead. Null for any other shading, or
   * one with no colour to read, which the caller paints as its one flat colour instead. An empty region gives no paths.
   */
  private async shadingPaths(shObj: Obj, res: Dict | null, ctm: M6, rings: readonly (readonly Pt[])[]): Promise<PdfPath[] | null> {
    const r = this.r;
    const sh = r.get(shObj);
    const dict = sh instanceof Stream ? sh.dict : sh;
    if (!isDict(dict)) return null;
    const type = num(r.get(dict.get("ShadingType")));
    if (type < 1 || type > 7) return null;
    const cs = await this.colorSpace(dict.get("ColorSpace") ?? null, res);
    const fo = r.get(dict.get("Function"));
    if (cs.n === 0) return null;
    // the function-based, axial and radial types need a function; a mesh's is optional (its vertices may carry components)
    if (type <= 3 && (fo === null || fo === undefined)) return null;
    const toPage = (x: number, y: number): Pt => apply(ctm, x, y);
    // the shading's /BBox, in its space, limits what it paints
    const bb = numbersOf(r, dict.get("BBox"));
    const limit = bb && bb.length === 4 ? mapPoints([{ x: bb[0], y: bb[1] }, { x: bb[2], y: bb[1] }, { x: bb[2], y: bb[3] }, { x: bb[0], y: bb[3] }], toPage) : null;
    const region = rings.filter((q) => q.length >= 3).map((q) => (limit ? clipToConvex(q, limit) : q)).filter((q) => q.length >= 3);
    const box = boxOfPoints(region.flat());
    if (!box) return [];
    const colourAt = async (xs: number[]): Promise<PdfColor | null> => {
      const out = await functionOutputs(r, fo, xs);
      if (!out || out.length < cs.n) return null;
      return cs.rgb(out.slice(0, cs.n));
    };
    /** a band: its convex outline (minus `inner`, a convex hole, when there is one) cut to each outline of the region */
    const band = (outer: readonly Pt[], inner: readonly Pt[] | null, colour: PdfColor): PdfPath | null => {
      const ob = boxOfPoints(outer);
      if (!ob || !boxesMeet(ob, box)) return null;
      const subpaths: PdfSubpath[] = [];
      for (const ring of region) {
        const o = clipToConvex(ring, outer);
        if (o.length >= 3) subpaths.push({ points: o, closed: true });
        const i = inner ? clipToConvex(ring, inner) : [];
        if (i.length >= 3) subpaths.push({ points: i, closed: true });
      }
      if (subpaths.length === 0) return null;
      return { subpaths, stroke: null, fill: colour, width: 0, dashes: [], cap: 0, join: 0, miter: 10, layer: this.layerNow() };
    };
    const out: PdfPath[] = [];
    const add = (p: PdfPath | null): void => {
      if (p) out.push(p);
    };
    // an axial or concentric radial shading that Rodeo's gradient fits is one shape with a gradient fill, its rings the region
    if ((type === 2 || type === 3) && this.asGradients) {
      const g = await this.shadingGradient(dict, type, cs, fo, ctm, region);
      if (g) {
        this.gradientsFilled++;
        return [{ subpaths: region.map((q) => ({ points: [...q], closed: true })), stroke: null, fill: g.mid, width: 0, dashes: [], cap: 0, join: 0, miter: 10, layer: this.layerNow(), gradient: g.gradient }];
      }
    }
    if (type >= 4) {
      // a mesh is its pieces of solid colour, each cut to the region as a band is; null when it has no mesh Rodeo reads
      const pieces = await this.meshPieces(shObj, type, cs, dict);
      if (!pieces) return null;
      // the pieces are in the shading's space, as the mesh gives them; they go to the page through its matrix
      for (const piece of pieces) add(band(mapPoints(piece.pts, toPage), null, { r: piece.rgb[0], g: piece.rgb[1], b: piece.rgb[2] }));
    } else if (type === 1) {
      const dom = numbersOf(r, dict.get("Domain")) ?? [0, 1, 0, 1];
      if (dom.length < 4) return null;
      const mx = numbersOf(r, dict.get("Matrix"));
      const to = mul(mx && mx.length === 6 ? (mx as M6) : IDENTITY, ctm);
      const [d0, d1, e0, e1] = dom;
      // the cells: across each axis as many as the colour run along it needs, at most FUNCTION_CELLS
      const alongX: number[][] = [];
      const alongY: number[][] = [];
      for (let i = 0; i <= FUNCTION_SAMPLES; i++) {
        const u = i / FUNCTION_SAMPLES;
        const cx = await colourAt([d0 + u * (d1 - d0), (e0 + e1) / 2]);
        const cy = await colourAt([(d0 + d1) / 2, e0 + u * (e1 - e0)]);
        if (!cx || !cy) return null;
        alongX.push([cx.r, cx.g, cx.b]);
        alongY.push([cy.r, cy.g, cy.b]);
      }
      const nx = Math.min(FUNCTION_CELLS, bandCount(totalVariation(alongX)));
      const ny = Math.min(FUNCTION_CELLS, bandCount(totalVariation(alongY)));
      for (let i = 0; i < nx; i++) {
        for (let j = 0; j < ny; j++) {
          const xa = d0 + ((d1 - d0) * i) / nx;
          const xb = d0 + ((d1 - d0) * (i + 1)) / nx;
          const ya = e0 + ((e1 - e0) * j) / ny;
          const yb = e0 + ((e1 - e0) * (j + 1)) / ny;
          // each cell takes the colour at its centre
          const c = await colourAt([(xa + xb) / 2, (ya + yb) / 2]);
          if (!c) return null;
          // each cell runs one cell into its neighbours to the right and above, which are painted after it
          const xe = i < nx - 1 ? xb + (d1 - d0) / nx : xb;
          const ye = j < ny - 1 ? yb + (e1 - e0) / ny : yb;
          add(band(mapPoints([{ x: xa, y: ya }, { x: xe, y: ya }, { x: xe, y: ye }, { x: xa, y: ye }], (x, y) => apply(to, x, y)), null, c));
        }
      }
    } else {
      // the colour at a place along the run (0 to 1 from the first end), through the shading's domain
      const dom = numbersOf(r, dict.get("Domain")) ?? [0, 1];
      if (dom.length < 2) return null;
      const at = (s: number): Promise<PdfColor | null> => colourAt([dom[0] + s * (dom[1] - dom[0])]);
      const [ext0, ext1] = extendsOf(r, dict);
      const first = await at(0);
      const last = await at(1);
      if (!first || !last) return null;
      const c = numbersOf(r, dict.get("Coords"));
      /** the part of the run (lo to hi) that the region reaches: its bands are cut across that part only */
      let lo = 0;
      let hi = 0;
      /** the circle (type 3) at a place along the run, in page space; null where its radius is 0 or less */
      let disc: (s: number) => Pt[] | null = () => null;
      /** the strip (type 2) between two places along the run, in shading space */
      let strip: (sa: number, sb: number) => Pt[] = () => [];
      // type 3: whether the circles grow round the start circle (the end circle holds it), or shrink inside it
      let growing = false;
      let shrinking = false;
      if (type === 2) {
        if (!c || c.length < 4 || (c[0] === c[2] && c[1] === c[3])) return null;
        const [x0, y0, x1, y1] = c;
        // the box's corners project onto the axis, from 0 at its start to 1 at its end
        const pa = toPage(x0, y0);
        const pb = toPage(x1, y1);
        const ux = pb.x - pa.x;
        const uy = pb.y - pa.y;
        const len2 = ux * ux + uy * uy;
        if (!(len2 > 0)) return null;
        const along = [box.x0, box.x1].flatMap((x) => [box.y0, box.y1].map((y) => ((x - pa.x) * ux + (y - pa.y) * uy) / len2));
        lo = Math.max(0, Math.min(...along));
        hi = Math.min(1, Math.max(...along));
        strip = (sa, sb) => axialStrip(x0, y0, x1, y1, sa, sb);
      } else {
        if (!c || c.length < 6 || c[2] < 0 || c[5] < 0) return null;
        const [x0, y0, r0, x1, y1, r1] = c;
        const dr = r1 - r0;
        const nested = dr * dr >= (x1 - x0) ** 2 + (y1 - y0) ** 2;
        growing = nested && dr > 0;
        shrinking = nested && dr < 0;
        disc = (s: number): Pt[] | null => {
          const rad = r0 + s * (r1 - r0);
          return rad > 0 ? mapPoints(discPolygon(x0 + s * (x1 - x0), y0 + s * (y1 - y0), rad), toPage) : null;
        };
        // the circles whose boxes meet the region's box, sampled along the run; the run is cut where they start and stop
        let fi = -1;
        let la = -1;
        for (let i = 0; i <= SHADING_SAMPLES; i++) {
          const d = disc(i / SHADING_SAMPLES);
          const db = d ? boxOfPoints(d) : null;
          if (db && boxesMeet(db, box)) {
            if (fi < 0) fi = i;
            la = i;
          }
        }
        if (fi >= 0) {
          lo = Math.max(0, (fi - 1) / SHADING_SAMPLES);
          hi = Math.min(1, (la + 1) / SHADING_SAMPLES);
        }
      }
      // the bands: as many as the colour run across the reached part needs
      const ramp: number[][] = [];
      const reached = hi > lo;
      for (let i = 0; reached && i <= SHADING_SAMPLES; i++) {
        const cc = await at(lo + ((hi - lo) * i) / SHADING_SAMPLES);
        if (!cc) return null;
        ramp.push([cc.r, cc.g, cc.b]);
      }
      const n = reached ? bandCount(totalVariation(ramp)) : 0;
      if (type === 2) {
        // an extended end is one strip past the axis that takes the colour of its end
        if (ext0) add(band(mapPoints(strip(-STRIP_REACH, 0), toPage), null, first));
        for (let k = 0; k < n; k++) {
          const colour = await at(lo + ((hi - lo) * (k + 0.5)) / n);
          if (!colour) return null;
          // the band runs one band width into the next, which is painted after it, so no seam shows between them
          add(band(mapPoints(strip(lo + ((hi - lo) * k) / n, lo + ((hi - lo) * (k + 1 + (k < n - 1 ? 1 : 0))) / n), toPage), null, colour));
        }
        if (ext1) add(band(mapPoints(strip(1, 1 + STRIP_REACH), toPage), null, last));
      } else {
        // A place takes the colour of the last circle through it. Circles that grow round the start circle pass once
        // through each place, so their discs are painted from the outermost in, each place keeping the smallest disc
        // that holds it; any other run (circles that shrink, or move faster than they grow) is painted from the start
        // on, each disc over the one before. Each disc takes the colour at the middle of its band.
        const whole = [{ x: box.x0, y: box.y0 }, { x: box.x1, y: box.y0 }, { x: box.x1, y: box.y1 }, { x: box.x0, y: box.y1 }];
        const colours: PdfColor[] = [];
        for (let k = 0; k < n; k++) {
          const colour = await at(lo + ((hi - lo) * (k + 0.5)) / n);
          if (!colour) return null;
          colours.push(colour);
        }
        const start = disc(0);
        if (growing) {
          // with no Extend at the start, nothing is painted inside the start circle: each disc has it as a hole
          const hole = ext0 ? null : start;
          if (ext1) add(band(whole, hole, last));
          for (let k = n - 1; k >= 0; k--) {
            const d = disc(lo + ((hi - lo) * (k + 1)) / n);
            if (d) add(band(d, hole, colours[k]));
          }
          if (ext0 && start) add(band(start, null, first));
        } else {
          // shrinking circles extended at the start grow past it, over the whole region
          if (ext0 && shrinking) add(band(whole, null, first));
          for (let k = 0; k < n; k++) {
            const d = disc(lo + ((hi - lo) * k) / n);
            if (d) add(band(d, null, colours[k]));
          }
          const end = disc(1);
          if (ext1 && end) add(band(end, null, last));
        }
      }
    }
    this.bandedGradients++;
    return out;
  }

  /**
   * The pieces of a mesh shading (types 4 to 7) in its own space, each a convex outline and its solid colour: read from
   * the stream, and cut as its type says (see pdfMesh.ts). Its function, when it has one, takes the parameter a vertex
   * or patch corner carries. Null when the stream has no mesh Rodeo reads, or it has more elements than it takes.
   */
  private async meshPieces(shObj: Obj, type: number, cs: ColorSpace, dict: Dict): Promise<MeshPiece[] | null> {
    const r = this.r;
    const sh = r.get(shObj);
    if (!(sh instanceof Stream)) return null;
    const bpcoord = num(r.get(dict.get("BitsPerCoordinate")));
    const bpcomp = num(r.get(dict.get("BitsPerComponent")));
    const bpflag = num(r.get(dict.get("BitsPerFlag")), 8);
    if (![1, 2, 4, 8, 12, 16, 24, 32].includes(bpcoord) || ![1, 2, 4, 8, 12, 16].includes(bpcomp) || ![2, 4, 8].includes(bpflag)) return null;
    const fnObj = r.get(dict.get("Function"));
    const hasFunction = fnObj !== null;
    const tint = hasFunction ? await prepareFunctionOutputs(r, dict.get("Function") as Obj) : null;
    if (hasFunction && !tint) return null;
    const layout: MeshLayout = {
      bpcoord,
      bpcomp,
      bpflag,
      decode: numbersOf(r, dict.get("Decode")) ?? [],
      comps: hasFunction ? 1 : cs.n,
      verticesPerRow: num(r.get(dict.get("VerticesPerRow"))),
    };
    // a colour as RGB: its components through the function (when there is one) and the colour space
    const rgbOf: RgbOf = (c) => {
      const out = tint ? tint(c) : c;
      if (!out || out.length < cs.n) return null;
      const col = cs.rgb(out.slice(0, cs.n));
      return col ? [col.r, col.g, col.b] : null;
    };
    let data: Uint8Array;
    try {
      data = await r.decode(sh);
    } catch {
      return null;
    }
    if (type === 4 || type === 5) {
      const tris = readMeshTriangles(data, type, layout);
      return tris ? meshTriangles(tris, rgbOf) : null;
    }
    const patches = readMeshPatches(data, type === 6 ? 6 : 7, layout);
    return patches ? meshPatches(patches, rgbOf) : null;
  }

  /** The colour of the named pattern a Pattern colour space paints with (`scn` with a name); null for any other space. */
  private async patternFor(space: ColorSpace, ops: readonly unknown[], res: Dict | null, depth: number): Promise<PdfColor | null> {
    if (space !== PATTERN) return null;
    const name = ops.find((o): o is Name => o instanceof Name);
    if (!name) return null;
    const pats = res ? this.r.get(res.get("Pattern")) : null;
    if (!isDict(pats)) return null;
    return (await this.patternColour(pats.get(name.v) ?? null, res, depth)) ?? gray(0.5);
  }

  /**
   * The colour a tiling pattern (type 1) is painted as: its cell's paths, each filled with its own
   * colour and weighted by its box's area (a stroke weighs 1). A shading pattern (type 2) is its
   * shading's colour. Null when neither has a colour to read.
   */
  private async patternColour(pat: Obj, res: Dict | null, depth: number): Promise<PdfColor | null> {
    const r = this.r;
    const p = r.get(pat);
    const dict = p instanceof Stream ? p.dict : p;
    if (!isDict(dict)) return null;
    const type = num(r.get(dict.get("PatternType")));
    if (type === 2) return this.shadingColour(dict.get("Shading") ?? null, res);
    if (type !== 1 || !(p instanceof Stream) || depth >= MAX_FORM_DEPTH) return null;
    const sub = new Painter(r, this.oc);
    sub.t3 = this.t3;
    const own = r.get(dict.get("Resources"));
    await sub.draw(await r.decode(p), isDict(own) ? own : res, startState(IDENTITY), depth + 1);
    let w = 0;
    const acc = [0, 0, 0];
    for (const path of sub.paths) {
      const colour = path.fill ?? path.stroke;
      if (!colour) continue;
      let weight = 1;
      if (path.fill) {
        // the extent by a loop: Math.max(...xs) throws a RangeError past about 100,000 points, which a big cell can have
        const xs = path.subpaths.flatMap((q) => q.points.map((pt) => pt.x));
        const ys = path.subpaths.flatMap((q) => q.points.map((pt) => pt.y));
        const extent = (vs: number[]): number => vs.reduce((hi, v) => Math.max(hi, v), -Infinity) - vs.reduce((lo, v) => Math.min(lo, v), Infinity);
        weight = Math.max(1e-9, extent(xs) * extent(ys));
      }
      acc[0] += colour.r * weight;
      acc[1] += colour.g * weight;
      acc[2] += colour.b * weight;
      w += weight;
    }
    return w > 0 ? { r: acc[0] / w, g: acc[1] / w, b: acc[2] / w } : null;
  }

  skip(kind: string, n = 1): void {
    this.skipped[kind] = (this.skipped[kind] ?? 0) + n;
  }

  /**
   * Runs the glyph procedures of the characters a Type 3 font showed, each under its own matrix. A glyph
   * paints paths and pictures like the page does (a d1 glyph in the text's colour, a d0 glyph in its own).
   * A glyph that shows its own font is stopped, and the page's glyph count is capped. Returns how many were painted (drawn, or empty).
   */
  private async paintType3(glyphs: Type3Glyph[], st: GState, res: Dict | null, depth: number): Promise<number> {
    let ran = 0;
    for (const g of glyphs) {
      const space = g.font.type3;
      if (!space) continue;
      if (this.t3.glyphs >= MAX_TYPE3_GLYPHS) {
        this.skipType3("Type 3 glyphs past the page's cap");
        continue;
      }
      if (this.t3.active.has(space.dict)) {
        this.skipType3("Type 3 glyphs stopped (a glyph shows its own font)");
        continue;
      }
      if (depth >= MAX_FORM_DEPTH) {
        this.skipType3("Type 3 glyphs past the nesting limit");
        continue;
      }
      const proc = space.proc(g.code);
      if (!proc) {
        // a space with no procedure draws nothing, as a viewer draws it (a word space); any other character is counted
        if (/^\s$/.test(g.font.text(g.code))) ran++;
        else this.skipType3("Type 3 characters with no glyph procedure");
        continue;
      }
      let body = this.t3.bodies.get(proc);
      if (!body) {
        try {
          body = await this.r.decode(proc);
        } catch {
          this.skipType3("unreadable streams");
          continue;
        }
        this.t3.bodies.set(proc, body);
      }
      this.t3.glyphs++;
      // the glyph starts from the text's graphics state under its own matrix; a d1 operator then makes its colours the text's
      const gs: GState = { ...st, ctm: g.ctm, base: g.ctm, uncoloured: false };
      const outerMasked = this.t3.masked;
      this.t3.masked = false;
      const paths = this.paths.length;
      const pictures = this.pictures.length;
      const leftOut = Object.values(this.skipped).reduce((a, b) => a + b, 0);
      // the text run being built is kept across the glyph, so the text around it still joins into one run
      const run = this.run;
      this.t3.active.add(space.dict);
      this.run = null;
      try {
        await this.draw(body, space.resources ?? res, gs, depth + 1);
      } finally {
        this.t3.active.delete(space.dict);
        this.run = run;
      }
      // a glyph under a soft mask is taken back out, and its text stays visible, since what the mask would hide is not known
      const hit = this.t3.masked;
      this.t3.masked = outerMasked;
      if (hit) {
        this.paths.length = paths;
        this.pictures.length = pictures;
        this.skipType3("Type 3 glyphs under a soft mask (the mask is not read)");
        continue;
      }
      // a glyph counts as painted when it drew something, or when it is empty (a glyph of a space); one whose
      // drawing was left out (an inline picture, say) leaves its text showing
      const drew = this.paths.length > paths || this.pictures.length > pictures;
      if (drew || Object.values(this.skipped).reduce((a, b) => a + b, 0) === leftOut) ran++;
    }
    return ran;
  }

  private font(d: Dict): Promise<Font> {
    let f = this.fonts.get(d);
    if (!f) {
      f = loadFont(this.r, d);
      this.fonts.set(d, f);
    }
    return f;
  }

  /**
   * An Image XObject painted under `ctm`, kept as a picture in a format read here. A picture whose
   * edges run along the page's axes is placed by its box; a mirrored one's pixels are turned to match,
   * except a JPEG's, which can't be, so it is left out. A turned one (matrix b or c not zero) keeps its
   * four corners and its clip outline, and the app redraws it at its angle (pdfPage.ts).
   */
  private async picture(s: Stream, ctm: M6, res: Dict | null, clip: Clip, fill: PdfColor): Promise<void> {
    const r = this.r;
    const [a, b, c, d] = ctm;
    const turned = Math.abs(b) > 1e-6 || Math.abs(c) > 1e-6;
    // the picture's corners on the page: its bottom left (unit square (0, 0)), bottom right, top right and top left,
    // in the order pictureFit.ts takes them (the picture's first row is the top, at unit y 1)
    const pts: Pt[] = [apply(ctm, 0, 0), apply(ctm, 1, 0), apply(ctm, 1, 1), apply(ctm, 0, 1)];
    // a picture with no width or height on the page has nothing to show
    if (turned ? Math.abs(a * d - b * c) < 1e-9 : Math.abs(a) < 1e-9 || Math.abs(d) < 1e-9) return;
    const width = num(r.get(s.dict.get("Width")));
    const height = num(r.get(s.dict.get("Height")));
    if (!(width >= 1 && height >= 1) || !Number.isInteger(width) || !Number.isInteger(height)) {
      this.skip("unreadable streams");
      return;
    }
    if (width * height > MAX_PICTURE_PIXELS) {
      this.skip("pictures too large");
      return;
    }
    const jpeg = isJpeg(r.filtersOf(s).at(-1));
    // a turned picture's corners already carry its orientation, so its rows and columns are not turned here
    const flipX = !turned && a < 0;
    const flipY = !turned && d < 0;
    // a stencil mask (/ImageMask true) is one bit a sample with no colour space: its painted samples take the fill colour
    const stencil = r.get(s.dict.get("ImageMask")) === true;
    // a JPEG 2000 picture is decoded here (pdfJpx.ts) into 8-bit samples, whatever its own depth; its codestream
    // gives the colour space when the dictionary has none, and its BitsPerComponent and Decode are not used
    const jpxLast = r.filtersOf(s).at(-1) === "JPXDecode";
    if (jpxLast && stencil) {
      this.skip("pictures in other formats");
      return;
    }
    // a 16-bit sample is read as its high byte, so the samples are 8 bits from here on (`top` is their largest value)
    const rawBpc = jpxLast ? 8 : num(r.get(s.dict.get("BitsPerComponent")), stencil ? 1 : 8);
    const sixteen = rawBpc === 16;
    const bpc = sixteen ? 8 : rawBpc;
    let space = stencil ? null : await imageSpace(r, s.dict.get("ColorSpace"), res);
    if (!stencil && !jpeg && !jpxLast && space === null) space = await this.tintSpace(s.dict.get("ColorSpace"), res);
    // an Indexed space takes the codestream's raw values as its indices, in place of the file's own palette
    const jpx = jpxLast ? await this.jpxSplit(s, width, height, !!space?.lookup) : null;
    if (jpxLast && jpx === null) return;
    if (jpx) {
      // the codestream's own colours when the dictionary names no space
      const own: ImageSpace = jpx.colour === "gray" ? { channels: 1, lookup: null } : jpx.colour === "rgb" ? { channels: 3, lookup: null } : { channels: 4, lookup: null, colour: DEVICE_CMYK };
      if (space === null) space = own;
      if ((space.lookup ? 1 : space.channels) !== jpx.channels) {
        this.skip("pictures in other formats");
        return;
      }
    }
    const comps = space ? (space.lookup ? 1 : space.channels) : 0;
    const top = (1 << bpc) - 1;
    // the Decode array as numbers (null when there is none): a direct space takes its range per component, an
    // Indexed one maps its index, and a tint space's samples are read as they are, so its Decode must be the default
    const dec = jpx ? null : r.get(s.dict.get("Decode"));
    const decArr = Array.isArray(dec) ? dec.map((v) => num(r.get(v))) : null;
    const plainDecode = decArr === null || decArr.every((v, i) => v === (i % 2 ? 1 : 0));
    // a stencil mask stream (/Mask as an image mask) paints the picture where it paints; a colour key (/Mask as an
    // array of a min and max per component) makes the samples in its ranges clear. Anything else is left out
    const maskObj = r.get(s.dict.get("Mask"));
    const maskStream = !stencil && maskObj instanceof Stream ? maskObj : null;
    const colourKey = !stencil && maskStream === null && Array.isArray(maskObj) && maskObj.length === 2 * comps ? maskObj.map((v) => num(r.get(v))) : null;
    const mask = !stencil && maskObj !== null && maskStream === null && colourKey === null;
    // a JPEG the app shows as it is: a gray or RGB one with the default Decode, and no colour key
    const passthrough = jpeg && !stencil && rawBpc === 8 && space !== null && !space.lookup && !space.tint && !space.colour && (comps === 1 || comps === 3) && plainDecode && colourKey === null && !mask;
    // any other JPEG (CMYK, an inverted or keyed one) is decoded here, and its samples go through the raw path
    const decoded = jpeg && !passthrough && !stencil && space !== null && !space.lookup && !space.tint && (space.colour === undefined || space.colour.n === 4) && rawBpc === 8;
    const bitsOk = stencil ? rawBpc === 1 : space === null ? false : space.lookup ? [1, 2, 4, 8].includes(rawBpc) : comps === 1 ? [1, 2, 4, 8, 16].includes(rawBpc) : rawBpc === 8 || rawBpc === 16;
    if (stencil ? jpeg || rawBpc !== 1 : !space || mask || !bitsOk || (space.tint && !plainDecode) || (jpeg && !passthrough && !decoded)) {
      this.skip("pictures in other formats");
      return;
    }
    // a stencil's Decode [1 0] paints the samples that are 1; the default paints the 0 samples
    const paintBit = stencil && Array.isArray(dec) && num(r.get(dec[0])) === 1 ? 1 : 0;
    // the box it fills: the unit square's corners (0, 0) and (1, 1) on the page; a turned picture's is the axis box of its corners
    const p = apply(ctm, 0, 0);
    const q = apply(ctm, 1, 1);
    let box: BBox = turned
      ? { x0: Math.min(...pts.map((v) => v.x)), y0: Math.min(...pts.map((v) => v.y)), x1: Math.max(...pts.map((v) => v.x)), y1: Math.max(...pts.map((v) => v.y)) }
      : { x0: Math.min(p.x, q.x), y0: Math.min(p.y, q.y), x1: Math.max(p.x, q.x), y1: Math.max(p.y, q.y) };
    // a turned picture keeps its whole box and is cut by its clip outline at its angle (in the app); one the clip
    // leaves nothing of is not read, as a picture square to the axes is
    let turnedClip: Pt[] | null = null;
    if (turned) {
      const rings = clipRings(clip);
      if (rings !== null && rings.length === 0) return;
      // a clip that is two outlines (two non-rectangular clips in a row) has no single outline here: the picture is left out
      // rather than drawn whole past the clip
      if (rings === null && clip.shaped) {
        this.skip("pictures clipped by more than one outline");
        return;
      }
      // one outline is the clip; several are not applied, as a shape clip is not
      turnedClip = rings !== null && rings.length === 1 ? rings[0] : null;
      if (pictureShow(pts, turnedClip) === "clipped away") return;
    }
    // the part of the box a clip lets through; a picture the clip hides is not read
    const vis = turned ? box : clip.rect ? boxMeet(box, clip.rect) : box;
    if (boxEmpty(vis)) return;
    // a turned picture's corners and clip outline, which the app redraws at its angle
    const turnedPart = turned ? { corners: pts, ...(turnedClip ? { clipOutline: turnedClip } : {}) } : {};
    const partly = vis.x0 > box.x0 + 1e-6 || vis.y0 > box.y0 + 1e-6 || vis.x1 < box.x1 - 1e-6 || vis.y1 < box.y1 - 1e-6;
    // the pixels the clip keeps; a JPEG is cut by the app (the reader can't decode it), a PNG here
    const cut = partly ? pictureCut(box, vis, width, height) : null;
    if (cut && (cut.width < 1 || cut.height < 1)) return;
    let data: Uint8Array;
    try {
      data = await r.decode(s);
    } catch (err) {
      this.skip(err instanceof UnsupportedFilter ? "pictures in other formats" : "unreadable streams");
      return;
    }
    if (r.partlyDecoded.has(s)) this.skip("pictures read in part (JBIG2 parts not decoded)");
    if (jpx) data = jpx.samples;
    let alpha: Plane | null = null;
    const sm = stencil ? null : r.get(s.dict.get("SMask"));
    if (sm instanceof Stream) {
      alpha = await this.gray(sm);
      if (!alpha) {
        this.skip("pictures in other formats");
        return;
      }
    } else if (maskStream !== null) {
      alpha = await this.stencilMask(maskStream);
      if (!alpha) {
        this.skip("pictures in other formats");
        return;
      }
    }
    // a JPEG 2000 opacity channel is the soft mask when SMaskInData says so and the picture has no SMask of its own
    const smaskInData = jpx ? num(r.get(s.dict.get("SMaskInData"))) : 0;
    if (jpx?.alpha && alpha === null && (smaskInData === 1 || smaskInData === 2)) {
      if (smaskInData === 2 || jpx.premultiplied) {
        // colours premultiplied by their opacity are not divided back yet
        this.skip("pictures in other formats");
        return;
      }
      alpha = { width: jpx.width, height: jpx.height, bytes: jpx.alpha };
    }
    if (passthrough) {
      if (flipX || flipY) {
        // a JPEG can't be turned to match a mirrored picture here
        this.skip("flipped pictures");
        return;
      }
      if (data[0] !== 0xff || data[1] !== 0xd8) {
        this.skip("unreadable streams");
        return;
      }
      this.pictures.push({ ...box, mime: "image/jpeg", bytes: data, width, height, alpha: alpha ?? undefined, over: this.paths.length, layer: this.layerNow(), ...(cut ? { cut } : {}), ...turnedPart });
      return;
    }
    if (stencil) {
      // a painted sample is the fill colour at full alpha, the rest clear
      const paint = stencilPaint(data, width, height, paintBit);
      if (!paint) {
        this.skip("unreadable streams");
        return;
      }
      const px = new Uint8Array(width * height * 4);
      const [fr, fg, fb] = [fill.r, fill.g, fill.b].map((v) => Math.round(clamp01(v) * 255));
      for (let y = 0; y < height; y++) {
        const row = flipY ? height - 1 - y : y;
        for (let x = 0; x < width; x++) {
          const col = flipX ? width - 1 - x : x;
          const o = (y * width + x) * 4;
          px[o] = fr;
          px[o + 1] = fg;
          px[o + 2] = fb;
          px[o + 3] = paint[row * width + col];
        }
      }
      // cut to the clip as a picture is, then placed
      let pixels = px;
      let outW = width;
      let outH = height;
      if (cut) {
        outW = cut.width;
        outH = cut.height;
        pixels = new Uint8Array(outW * outH * 4);
        for (let y = 0; y < outH; y++) pixels.set(px.subarray(((cut.y + y) * width + cut.x) * 4, ((cut.y + y) * width + cut.x + outW) * 4), y * outW * 4);
        box = cut.box;
      }
      this.pictures.push({ ...box, mime: "image/png", bytes: await pngOf(pixels, outW, outH, true), width: outW, height: outH, over: this.paths.length, layer: this.layerNow(), ...turnedPart });
      return;
    }
    // only a stencil has no colour space, and it is drawn above
    if (space === null) return;
    // a decoded JPEG's samples are 8 bits, read as they are: poppler gives an Adobe CMYK JPEG's samples the Decode array alone
    if (decoded) {
      let j: JpegSamples;
      try {
        j = decodeJpegSamples(data);
      } catch (err) {
        // a progressive or arithmetic-coded JPEG is another format; a damaged one can't be read
        this.skip(err instanceof Error && err.message.startsWith("only ") ? "pictures in other formats" : "unreadable streams");
        return;
      }
      if (j.width !== width || j.height !== height || j.comps !== comps) {
        this.skip("unreadable streams");
        return;
      }
      data = j.samples;
    }
    const sp: ImageSpace = space;
    const rowBytes = Math.ceil((width * comps * rawBpc) / 8);
    if (data.length < rowBytes * height) {
      this.skip("unreadable streams");
      return;
    }
    const sample = (row: number, i: number): number => {
      if (sixteen) return data[row * rowBytes + 2 * i];
      if (bpc === 8) return data[row * rowBytes + i];
      const bit = i * bpc;
      return (data[row * rowBytes + (bit >> 3)] >> (8 - bpc - (bit & 7))) & ((1 << bpc) - 1);
    };
    // a direct space's Decode range per component: the Decode array when it has the right length, else the
    // colour space's own range (Lab's) or 0 to 1
    const decodeTo: readonly number[] | null = sp.lookup || sp.tint ? null : decArr !== null && decArr.length === 2 * comps ? decArr : sp.colour?.range ?? Array.from({ length: 2 * comps }, (_, i) => (i % 2 ? 1 : 0));
    // an Indexed picture's index: the Decode array's pair when there is one, else 0 to the largest sample
    const indexLo = decArr !== null && decArr.length === 2 ? decArr[0] : 0;
    const indexHi = decArr !== null && decArr.length === 2 ? decArr[1] : top;
    // a direct sample's component value, through its Decode range
    const comp = (k: number, v: number): number => {
      const lo = decodeTo ? decodeTo[2 * k] : 0;
      const hi = decodeTo ? decodeTo[2 * k + 1] : 1;
      return lo + (v * (hi - lo)) / top;
    };
    // a direct sample's 0 to 255 level
    const level = (k: number, v: number): number => Math.round(255 * clamp01(comp(k, v)));
    // the colour of each gray level or palette index, as three bytes
    const levels = 1 << bpc;
    const lut = new Uint8Array(levels * 3);
    for (let v = 0; v < levels; v++) {
      const lk = sp.lookup;
      const idx = lk ? Math.min(lk.hival, Math.max(0, Math.round(indexLo + (v * (indexHi - indexLo)) / top))) : 0;
      const at = idx * sp.channels;
      for (let k = 0; k < 3; k++) {
        lut[v * 3 + k] = lk ? (lk.table[at + (sp.channels === 3 ? k : 0)] ?? 0) : level(0, v);
      }
    }
    // a colour-keyed sample is one whose every component's raw value lies in its range (a 16-bit key is read as its high byte)
    const keyRange = colourKey === null ? null : colourKey.map((v) => (sixteen ? Math.floor(v / 256) : v));
    const keyed = (row: number, col: number): boolean => {
      if (keyRange === null) return false;
      for (let k = 0; k < comps; k++) {
        const v = sample(row, col * comps + k);
        if (v < keyRange[2 * k] || v > keyRange[2 * k + 1]) return false;
      }
      return true;
    };
    // RGBA pixels, top row first: a mirrored picture reads its rows and columns backwards
    const px = new Uint8Array(width * height * 4);
    const tintCache = new Map<number | string, [number, number, number] | null>();
    const colourCache = new Map<number, PdfColor | null>();
    // a sample's tints make one number while they fit a double exactly (48 bits), else a text
    const exactKey = comps * bpc <= 48;
    for (let y = 0; y < height; y++) {
      const row = flipY ? height - 1 - y : y;
      for (let x = 0; x < width; x++) {
        const col = flipX ? width - 1 - x : x;
        const o = (y * width + x) * 4;
        // a Separation or DeviceN sample: its tints through the tint transform, cached by the tints' values
        let none = false;
        if (sp.tint) {
          let key: number | string = exactKey ? 0 : "";
          const tints: number[] = [];
          for (let k = 0; k < comps; k++) {
            const v = sample(row, col * comps + k);
            key = typeof key === "number" ? key * 2 ** bpc + v : `${key},${v}`;
            tints.push(v / (2 ** bpc - 1));
          }
          let rgb = tintCache.get(key);
          if (rgb === undefined) {
            rgb = sp.tint(tints);
            tintCache.set(key, rgb);
          }
          none = rgb === null;
          px[o] = rgb ? Math.round(rgb[0] * 255) : 0;
          px[o + 1] = rgb ? Math.round(rgb[1] * 255) : 0;
          px[o + 2] = rgb ? Math.round(rgb[2] * 255) : 0;
        } else if (sp.colour) {
          // a CMYK or Lab sample: its components through the colour space's own conversion, cached by the samples
          let key = 0;
          const values: number[] = [];
          for (let k = 0; k < comps; k++) {
            const v = sample(row, col * comps + k);
            key = key * 2 ** bpc + v;
            values.push(comp(k, v));
          }
          let colour = colourCache.get(key);
          if (colour === undefined) {
            colour = sp.colour.rgb(values);
            if (colourCache.size > 65536) colourCache.clear();
            colourCache.set(key, colour);
          }
          none = colour === null;
          px[o] = colour ? Math.round(clamp01(colour.r) * 255) : 0;
          px[o + 1] = colour ? Math.round(clamp01(colour.g) * 255) : 0;
          px[o + 2] = colour ? Math.round(clamp01(colour.b) * 255) : 0;
        } else if (comps === 3) {
          px[o] = level(0, sample(row, col * 3));
          px[o + 1] = level(1, sample(row, col * 3 + 1));
          px[o + 2] = level(2, sample(row, col * 3 + 2));
        } else {
          const v = sample(row, col) * 3;
          px[o] = lut[v];
          px[o + 1] = lut[v + 1];
          px[o + 2] = lut[v + 2];
        }
        if (alpha) {
          const ax = Math.min(alpha.width - 1, Math.floor(((col + 0.5) * alpha.width) / width));
          const ay = Math.min(alpha.height - 1, Math.floor(((row + 0.5) * alpha.height) / height));
          px[o + 3] = alpha.bytes[ay * alpha.width + ax];
        } else px[o + 3] = none || keyed(row, col) ? 0 : 255;
      }
    }
    // an ICC profile's colours become sRGB, pixel by pixel (the alpha byte is left as it is)
    if (sp.icc) {
      const icc = sp.icc;
      for (let o = 0; o < px.length; o += 4) {
        const [pr, pg, pb] = icc.rgb(px[o] / 255, px[o + 1] / 255, px[o + 2] / 255);
        px[o] = Math.round(pr * 255);
        px[o + 1] = Math.round(pg * 255);
        px[o + 2] = Math.round(pb * 255);
      }
    }
    // cut to the clip: the pixels it keeps, row by row, and the box they fill
    let pixels = px;
    let outW = width;
    let outH = height;
    if (cut) {
      outW = cut.width;
      outH = cut.height;
      pixels = new Uint8Array(outW * outH * 4);
      for (let y = 0; y < outH; y++) pixels.set(px.subarray(((cut.y + y) * width + cut.x) * 4, ((cut.y + y) * width + cut.x + outW) * 4), y * outW * 4);
      box = cut.box;
    }
    this.pictures.push({ ...box, mime: "image/png", bytes: await pngOf(pixels, outW, outH, alpha !== null || colourKey !== null), width: outW, height: outH, over: this.paths.length, layer: this.layerNow(), ...turnedPart });
  }

  /** A stencil mask stream's paint as an alpha plane (255 where it paints), for a picture it masks; null when it can't be read. */
  private async stencilMask(s: Stream): Promise<Plane | null> {
    const r = this.r;
    const width = num(r.get(s.dict.get("Width")));
    const height = num(r.get(s.dict.get("Height")));
    if (!(width >= 1 && height >= 1) || !Number.isInteger(width) || !Number.isInteger(height) || width * height > MAX_PICTURE_PIXELS) return null;
    if (r.get(s.dict.get("ImageMask")) !== true || isJpeg(r.filtersOf(s).at(-1))) return null;
    const dec = r.get(s.dict.get("Decode"));
    const paintBit = Array.isArray(dec) && num(r.get(dec[0])) === 1 ? 1 : 0;
    try {
      const paint = stencilPaint(await r.decode(s), width, height, paintBit);
      return paint ? { width, height, bytes: paint } : null;
    } catch {
      return null;
    }
  }

  /**
   * A Separation or DeviceN colour space as a picture's: each sample's tints go through the colour space (its tint
   * transform, see colorSpace) to RGB. Null for any other space, or one with more than 8 colorants.
   */
  private async tintSpace(o: Obj | undefined, res: Dict | null): Promise<ImageSpace | null> {
    const r = this.r;
    let v = r.get(o);
    const name = nameOf(v);
    if (name !== null) {
      const named = res ? r.get(res.get("ColorSpace")) : null;
      v = isDict(named) ? r.get(named.get(name)) : null;
    }
    const family = Array.isArray(v) && v.length > 0 ? nameOf(r.get(v[0])) : null;
    if (family !== "Separation" && family !== "DeviceN") return null;
    const cs = await this.colorSpace(v, res);
    if (cs.n < 1 || cs.n > 8) return null;
    return {
      channels: cs.n,
      lookup: null,
      tint: (tints) => {
        const col = cs.rgb(tints);
        return col ? [col.r, col.g, col.b] : null;
      },
    };
  }

  /** An 8-bit gray image's pixels, such as a soft mask, through its Decode range (0 to 1 by default); null when they can't be read. */
  private async gray(s: Stream): Promise<Plane | null> {
    const r = this.r;
    const width = num(r.get(s.dict.get("Width")));
    const height = num(r.get(s.dict.get("Height")));
    if (!(width >= 1 && height >= 1) || !Number.isInteger(width) || !Number.isInteger(height) || width * height > MAX_PICTURE_PIXELS) return null;
    // a JPEG 2000 mask is decoded here too (pdfJpx.ts), to 8 bits whatever its own depth
    const jpxMask = r.filtersOf(s).at(-1) === "JPXDecode";
    if (num(r.get(s.dict.get("BitsPerComponent")), 8) !== 8 && !jpxMask) return null;
    // a gray JPEG mask is decoded here (baseline or progressive, 8 bits); any other JPEG is left out
    const jpegMask = isJpeg(r.filtersOf(s).at(-1));
    // a soft mask's Decode [1 0] turns its samples over, as the picture's Decode does
    const dec = r.get(s.dict.get("Decode"));
    const lo = Array.isArray(dec) && dec.length === 2 ? num(r.get(dec[0])) : 0;
    const hi = Array.isArray(dec) && dec.length === 2 ? num(r.get(dec[1])) : 1;
    try {
      let bytes = await r.decode(s);
      if (jpegMask) {
        const j = decodeJpegSamples(bytes);
        if (j.comps !== 1 || j.width !== width || j.height !== height) return null;
        bytes = j.samples;
      }
      if (jpxMask) {
        const j = splitJpx(bytes);
        if (j.channels !== 1 || j.width !== width || j.height !== height) return null;
        bytes = j.samples;
      }
      if (bytes.length < width * height) return null;
      const out = bytes.slice(0, width * height);
      if (lo !== 0 || hi !== 1) for (let i = 0; i < out.length; i++) out[i] = Math.round(255 * clamp01(lo + (out[i] / 255) * (hi - lo)));
      return { width, height, bytes: out };
    } catch {
      return null;
    }
  }

  /** A JPEG 2000 picture split into colour samples and opacity (pdfJpx.ts), or null when it is left out (counted here). */
  private async jpxSplit(s: Stream, width: number, height: number, index: boolean): Promise<JpxSplit | null> {
    let raw: Uint8Array;
    try {
      raw = await this.r.decode(s);
    } catch (err) {
      this.skip(err instanceof UnsupportedFilter ? "pictures in other formats" : "unreadable streams");
      return null;
    }
    let split: JpxSplit;
    try {
      split = index ? { ...splitJpxIndex(raw), colour: "gray", channels: 1, alpha: null, premultiplied: false } : splitJpx(raw);
    } catch (err) {
      // a part the decoder names as not read, a colour space it does not know, or a wavelet the standard lacks is
      // another format; anything else is a damaged stream
      const other = err instanceof Error && /not read|colour space|not one the standard has/.test(err.message);
      this.skip(other ? "pictures in other formats" : "unreadable streams");
      return null;
    }
    if (split.width !== width || split.height !== height) {
      this.skip("unreadable streams");
      return null;
    }
    return split;
  }

  private colorSpace(o: Obj, res: Dict | null): Promise<ColorSpace> {
    return colorSpaceOf(this.r, o, res);
  }

  /**
   * Draws the page's annotations from their normal appearance streams (/AP /N, or the state /AS picks
   * from a dictionary of them). Each appearance's box, under its /Matrix, is fitted to the annotation's
   * /Rect. Hidden and no-view annotations (/F bits 2 and 6) and pop-up notes are not drawn. An annotation
   * with no appearance is counted by its subtype (a link, a widget) and not drawn.
   */
  async annotations(list: Obj, base: M6, res: Dict | null, form: FormInfo): Promise<void> {
    const r = this.r;
    const annots = r.get(list);
    if (!Array.isArray(annots)) return;
    for (const raw of annots) {
      const a = r.get(raw);
      if (!isDict(a)) continue;
      const subtype = nameOf(r.get(a.get("Subtype"))) ?? "unknown";
      // /F bit 2 (Hidden) and bit 6 (NoView, shown on print only) leave an annotation off the screen; a pop-up is a note's window
      if ((num(r.get(a.get("F"))) & (2 | 32)) !== 0 || subtype === "Popup") continue;
      const rect = r.get(a.get("Rect"));
      if (!Array.isArray(rect) || rect.length < 4) continue;
      const [x0, y0, x1, y1] = rect.slice(0, 4).map((v) => num(r.get(v)));
      const ap = r.get(a.get("AP"));
      let n = isDict(ap) ? r.get(ap.get("N")) : null;
      if (isDict(n)) n = r.get(n.get(nameOf(r.get(a.get("AS"))) ?? ""));
      // a text field's value is drawn as text when the file asks for appearances to be made, or the widget has none
      const text = subtype === "Widget" ? formText(r, a) : null;
      if (text !== null) {
        const lo = apply(base, Math.min(x0, x1), Math.min(y0, y1));
        const hi = apply(base, Math.max(x0, x1), Math.max(y0, y1));
        const box: BBox = { x0: Math.min(lo.x, hi.x), y0: Math.min(lo.y, hi.y), x1: Math.max(lo.x, hi.x), y1: Math.max(lo.y, hi.y) };
        const show = text.value !== null && text.value !== "" && (form.needAppearances || !(n instanceof Stream));
        this.fields.push({ name: text.name, value: text.value, box, drawn: show });
        if (show) {
          await this.fieldText(text.value ?? "", text.da, Math.min(x0, x1), Math.min(y0, y1), Math.abs(y1 - y0), form, base);
          continue;
        }
      }
      if (!(n instanceof Stream)) {
        this.skip(`annotations with no appearance: ${subtype}`);
        continue;
      }
      const bb = r.get(n.dict.get("BBox"));
      if (!Array.isArray(bb) || bb.length < 4) continue;
      const [bx0, by0, bx1, by1] = bb.slice(0, 4).map((v) => num(r.get(v)));
      const mx = r.get(n.dict.get("Matrix"));
      const M: M6 = Array.isArray(mx) && mx.length === 6 ? (mx.map((v) => num(r.get(v))) as M6) : IDENTITY;
      // the appearance's box once its matrix has turned it: the rectangle it must be fitted into
      const corners = [apply(M, bx0, by0), apply(M, bx1, by0), apply(M, bx1, by1), apply(M, bx0, by1)];
      const tx0 = Math.min(...corners.map((c) => c.x));
      const tx1 = Math.max(...corners.map((c) => c.x));
      const ty0 = Math.min(...corners.map((c) => c.y));
      const ty1 = Math.max(...corners.map((c) => c.y));
      if (!(tx1 > tx0 && ty1 > ty0)) continue;
      const sx = (Math.max(x0, x1) - Math.min(x0, x1)) / (tx1 - tx0);
      const sy = (Math.max(y0, y1) - Math.min(y0, y1)) / (ty1 - ty0);
      const fit: M6 = [sx, 0, 0, sy, Math.min(x0, x1) - tx0 * sx, Math.min(y0, y1) - ty0 * sy];
      const body = await r.decode(n).catch(() => null);
      if (!body) {
        this.skip("unreadable streams");
        continue;
      }
      const fr = r.get(n.dict.get("Resources"));
      this.run = null;
      await this.draw(body, isDict(fr) ? fr : res, startState(mul(mul(M, fit), base)), 1);
      this.run = null;
    }
  }

  /**
   * A text field's value drawn as one line in its box: the field's default appearance (its colour and font
   * size, the font from the form's resources or Helvetica), placed at the left of the box and centred up
   * its height. A size of 0 is auto: the line takes 70 per cent of the height.
   */
  private async fieldText(value: string, da: string | null, x0: number, y0: number, h: number, form: FormInfo, base: M6): Promise<void> {
    const m = /\/([^\s/[\]()<>{}%]+)\s+([\d.]+)\s+Tf/.exec(da ?? "");
    const font = m ? m[1] : "Helv";
    const given = m ? Number(m[2]) : 0;
    const size = given > 0 ? given : h * 0.7;
    // the colour and other operators of the default appearance, without its font
    const ops = (da ?? "0 g").replace(/\/[^\s/[\]()<>{}%]+\s+[\d.]+\s+Tf/, "").trim();
    // a PDF text string for a simple font: a character past Latin-1 becomes ?, a line break a space
    const lit = Array.from(value, (c) => {
      const code = c.charCodeAt(0);
      if (code === 9 || code === 10 || code === 13) return " ";
      if (code > 255) return "?";
      return code === 40 || code === 41 || code === 92 ? `\\${c}` : c;
    }).join("");
    const x = x0 + 2;
    const y = y0 + (h - size * 0.75) / 2;
    const content = `q BT ${ops} /${font} ${size.toFixed(2)} Tf ${x.toFixed(2)} ${y.toFixed(2)} Td (${lit}) Tj ET Q`;
    this.run = null;
    await this.draw(Uint8Array.from(content, (c) => c.charCodeAt(0) & 255), formResources(this.r, form.dr, font), startState(base), 1);
    this.run = null;
  }

  /** Draws a content stream (`data`) with its resources; `depth` counts the forms it is inside. */
  async draw(data: Uint8Array, res: Dict | null, gs: GState, depth: number): Promise<void> {
    const r = this.r;
    const lex = new Lexer(data);
    const stack: GState[] = [];
    let st: GState = { ...gs };
    const ops: Obj[] = [];
    /** the path being built: page-space subpaths */
    let subpaths: PdfSubpath[] = [];
    let cur: Pt[] | null = null;
    /** the current point and the subpath's start, in user space */
    let lastUser: Pt = { x: 0, y: 0 };
    let startUser: Pt = { x: 0, y: 0 };
    let tm: M6 = IDENTITY;
    let tlm: M6 = IDENTITY;
    /** a W or W* is pending: the next painting operator sets the clip from its path */
    let pendingClip = false;
    /** the Type 3 characters shown since the text operator began, painted when it has been read */
    let pendingGlyphs: Type3Glyph[] = [];
    /** the pieces shown since the text operator began, each with its place along the body's baseline (for the reading order) */
    let shownItems: LineItem[] = [];
    /** the direction of the body's baseline: a piece's place is its projection on it */
    let bodyDir = { x: 1, y: 0 };
    const placeOf = (): number => {
      const q = apply(mul(mul([st.size * (st.hScale / 100), 0, 0, st.size, 0, st.rise], tm), st.ctm), 0, 0);
      return q.x * bodyDir.x + q.y * bodyDir.y;
    };
    const at = (i: number): number => num(ops[i]);
    const begin = (x: number, y: number): void => {
      cur = [apply(st.ctm, x, y)];
      subpaths.push({ points: cur, closed: false });
      lastUser = { x, y };
      startUser = { x, y };
    };
    const lineTo = (x: number, y: number): void => {
      if (!cur) begin(x, y);
      else cur.push(apply(st.ctm, x, y));
      lastUser = { x, y };
    };
    const curveTo = (x1: number, y1: number, x2: number, y2: number, x3: number, y3: number): void => {
      if (!cur) begin(lastUser.x, lastUser.y);
      const p0 = apply(st.ctm, lastUser.x, lastUser.y);
      const p1 = apply(st.ctm, x1, y1);
      const p2 = apply(st.ctm, x2, y2);
      const p3 = apply(st.ctm, x3, y3);
      const len = Math.hypot(p1.x - p0.x, p1.y - p0.y) + Math.hypot(p2.x - p1.x, p2.y - p1.y) + Math.hypot(p3.x - p2.x, p3.y - p2.y);
      const n = Math.min(32, Math.max(2, Math.ceil(Math.sqrt(len / 0.5))));
      for (let i = 1; i <= n; i++) {
        const t = i / n;
        const u = 1 - t;
        const a = u * u * u;
        const b = 3 * u * u * t;
        const c = 3 * u * t * t;
        const d = t * t * t;
        cur!.push({ x: a * p0.x + b * p1.x + c * p2.x + d * p3.x, y: a * p0.y + b * p1.y + c * p2.y + d * p3.y });
      }
      lastUser = { x: x3, y: y3 };
    };
    const close = (): void => {
      const s = subpaths[subpaths.length - 1];
      if (s && cur) s.closed = true;
      // a path after h goes on from the subpath's start
      cur = null;
      lastUser = startUser;
    };
    const paint = async (stroke: boolean, fill: boolean, closeFirst: boolean): Promise<void> => {
      if (closeFirst) close();
      const kept = subpaths.filter((s) => s.points.length >= 2);
      const from = this.paths.length;
      if (kept.length > 0 && (stroke || fill) && this.shown()) {
        const k = Math.sqrt(Math.abs(st.ctm[0] * st.ctm[3] - st.ctm[1] * st.ctm[2]));
        if (st.clip.shaped) this.shapedClip = true;
        const inside = st.clip.rect ? clipSubpaths(kept, st.clip.rect, fill) : kept;
        // a fill with a shading pattern is painted in bands over the path, cut to the clip rectangle
        const shaded = fill && st.fillShading
          ? await this.shadingPaths(st.fillShading.shading, res, st.fillShading.ctm, kept.map((s) => (st.clip.rect ? cutPolygon(s.points, st.clip.rect) : s.points)))
          : null;
        if (shaded !== null) {
          this.paths.push(...shaded);
          if (stroke && inside.length > 0) {
            this.paths.push({ subpaths: inside, stroke: st.stroke, fill: null, width: st.lineWidth * k, dashes: lineDashes(st.dash, k), cap: st.cap, join: st.join, miter: st.miter, layer: this.layerNow() });
          }
        } else if (inside.length > 0) {
          this.paths.push({
            subpaths: inside,
            stroke: stroke ? st.stroke : null,
            fill: fill ? st.fill : null,
            width: st.lineWidth * k,
            dashes: stroke ? lineDashes(st.dash, k) : [],
            cap: st.cap,
            join: st.join,
            miter: st.miter,
            layer: this.layerNow(),
          });
        }
        this.seeThrough(from, st);
      }
      // a W or W* before this painting operator sets the clip from the path just painted
      if (pendingClip) {
        pendingClip = false;
        const rect = rectOf(kept);
        if (rect) st.clip = { rect: st.clip.rect ? boxMeet(st.clip.rect, rect) : rect, shaped: st.clip.shaped, shape: st.clip.shape };
        // a second clip that isn't a rectangle leaves no single outline to paint through
        else st.clip = { rect: st.clip.rect, shaped: true, shape: st.clip.shaped ? undefined : kept };
      }
      subpaths = [];
      cur = null;
    };

    /** Shows a string: its characters as text, its advance moving the text matrix. */
    const show = (s: Uint8Array, out: string[]): void => {
      const f = st.font;
      if (!f) return;
      // a predefined CMap's codes are read by its code space; otherwise one byte, or two, a code
      const codes = f.codes ? f.codes(s) : byteCodes(s, f.twoByte);
      let span: (typeof this.marks)[number] | undefined;
      for (let k = this.marks.length - 1; k >= 0 && span === undefined; k--) if (this.marks[k].actual !== undefined) span = this.marks[k];
      for (const code of codes) {
        // a noncharacter (U+FFFE, U+FFFF, U+FDD0 to U+FDEF) is no character: a ToUnicode entry naming one is a placeholder, so the glyph has no text
        const ch = f.text(code).replace(NONCHARACTERS, "");
        // a span with /ActualText is decided at its first glyph: its text is used when it holds a letter of a complex script, or
        // when this glyph has no text of its own; otherwise the glyphs are read as they are
        let piece = ch;
        if (span) {
          if (span.use === undefined) span.use = COMPLEX_LETTER.test(span.actual!) || ch === "";
          if (span.use) {
            piece = span.said ? "" : span.actual!;
            span.said = true;
          }
        }
        out.push(piece);
        shownItems.push({ text: piece, x: placeOf() });
        // a Type 3 character's glyph is painted under the text matrix as it is for this character, before the advance moves it
        if (f.type3) pendingGlyphs.push({ font: f, code, ctm: mul(mul(mul(f.type3.matrix, [st.size * (st.hScale / 100), 0, 0, st.size, 0, st.rise]), tm), st.ctm) });
        const w0 = f.width(code) / 1000;
        const space = !f.twoByte && code === 32 ? st.wordSpace : 0;
        const tx = (w0 * st.size + st.charSpace + space) * (st.hScale / 100);
        tm = mul([1, 0, 0, 1, tx, 0], tm);
      }
    };
    /** Starts a text run where the text matrix is now; `body` shows its strings. */
    const text = async (body: (out: string[]) => void): Promise<void> => {
      const trm = (): M6 => mul(mul([st.size * (st.hScale / 100), 0, 0, st.size, 0, st.rise], tm), st.ctm);
      const m0 = trm();
      const out: string[] = [];
      pendingGlyphs = [];
      shownItems = [];
      bodyDir = { x: Math.cos(Math.atan2(m0[1], m0[0])), y: Math.sin(Math.atan2(m0[1], m0[0])) };
      body(out);
      const items = shownItems;
      const m1 = trm();
      const glyphs = pendingGlyphs;
      pendingGlyphs = [];
      // invisible text (OCR layers) and text with no font draw nothing
      if (st.render === 3 || st.render === 7 || !st.font) return;
      // a Type 3 font's characters are painted by their glyph procedures, which run before the text is kept
      const painted = glyphs.length > 0 ? await this.paintType3(glyphs, st, res, depth) : 0;
      const str = out.join("").replace(/[\u0000-\u001f\u007f]/g, "");
      if (!str.trim()) {
        // characters with no text behind them (a font without a character map), unless their glyphs are painted
        if (out.length > 0 && out.every((c) => c === "") && painted === 0) this.skip("unreadable text");
        if (this.run) {
          this.run.end = apply(m1, 0, 0);
          // a space shown on its own (each letter placed by itself) is written once a letter follows it
          if (str) this.run.spaced = true;
        }
        return;
      }
      const start = apply(m0, 0, 0);
      const end = apply(m1, 0, 0);
      const size = Math.hypot(m0[2], m0[3]);
      const angle = (Math.atan2(m0[1], m0[0]) * 180) / Math.PI;
      // text is not cut into glyphs: a run is dropped only when its box, from its start to its end and one em up, misses the clip
      if (!this.shown() || (st.clip.rect && boxEmpty(boxMeet(runBox(start, end, angle, size), st.clip.rect)))) {
        this.run = null;
        return;
      }
      if (st.clip.shaped) this.shapedClip = true;
      const color = (st.render === 1 || st.render === 5 ? st.stroke : st.fill) ?? gray(0);
      const alpha = st.render === 1 || st.render === 5 ? st.strokeAlpha : st.fillAlpha;
      // text that its glyphs paint is kept invisible (opacity 0): it stays searchable and selectable, and the glyphs are what shows
      const opacity = painted > 0 ? 0 : alpha < 1 ? alpha : undefined;
      const last = this.run;
      const u = { x: Math.cos((angle * Math.PI) / 180), y: Math.sin((angle * Math.PI) / 180) };
      const clean = (t: string): string => t.replace(/[\u0000-\u001f\u007f]/g, "");
      const bodyItems: LineItem[] = items.map((it) => ({ text: clean(it.text), x: it.x }));
      const bodyRtl = bodyItems.some((it) => RTL_LETTER.test(it.text));
      const byPlace = (a: LineItem, b: LineItem): number => a.x - b.x;
      const startX = start.x * u.x + start.y * u.y;
      if (last && Math.abs(last.text.angle - angle) < 0.5 && Math.abs(last.text.size - size) <= size * 0.02 && sameColor(last.text.color, color) && last.text.opacity === opacity) {
        const dx = start.x - last.end.x;
        const dy = start.y - last.end.y;
        const along = dx * u.x + dy * u.y;
        const across = -dx * u.y + dy * u.x;
        // a right-to-left line also takes a piece to the left of the run: its glyphs may be drawn in reading order, each to the left
        const atX = last.text.at.x * u.x + last.text.at.y * u.y;
        const alongLeft = atX - (end.x * u.x + end.y * u.y);
        const rightward = along > -size * 0.3 && along < size * 1.5;
        const leftward = (bodyRtl || RTL_LETTER.test(last.text.text) || !!last.items) && alongLeft > -size * 0.3 && alongLeft < size * 1.5;
        if (Math.abs(across) < size * 0.2 && (rightward || leftward)) {
          // the piece furthest right is the run's tail, and the one furthest left its head: a gap goes between a piece and the run
          // when the run has no space there
          const tail = last.items ? last.items.reduce((a, b) => (b.x > a.x ? b : a)).text : last.text.text;
          const head = last.items ? last.items.reduce((a, b) => (b.x < a.x ? b : a)).text : last.text.text;
          const gap = rightward ? (last.spaced || along > size * 0.2) && !tail.endsWith(" ") && !str.startsWith(" ") : (alongLeft > size * 0.2) && !head.startsWith(" ") && !str.endsWith(" ");
          const gapX = rightward ? (last.end.x * u.x + last.end.y * u.y + startX) / 2 : (end.x * u.x + end.y * u.y + atX) / 2;
          if (!last.items && !bodyRtl && !RTL_LETTER.test(last.text.text)) {
            // ordinary text: the strings join, as they always have
            last.text.text += (gap ? " " : "") + str;
            last.end = end;
            last.spaced = false;
            last.text.width = Math.hypot(end.x - last.text.at.x, end.y - last.text.at.y);
            return;
          }
          if (!last.items) {
            // the spaces at the run's end are the gap before this body, a piece of their own (so they read between their words)
            const body0 = last.text.text.replace(/ +$/, "");
            last.items = [{ text: body0, x: last.text.at.x * u.x + last.text.at.y * u.y }];
            if (body0.length < last.text.text.length) last.items.push({ text: last.text.text.slice(body0.length), x: startX - 1e-9 });
          }
          if (gap) last.items.push({ text: " ", x: gapX });
          last.items.push(...bodyItems);
          last.text.text = readingOrder(last.items.slice().sort(byPlace));
          // the run's text starts at its leftmost piece, and ends at its rightmost
          if (startX < last.text.at.x * u.x + last.text.at.y * u.y) last.text.at = start;
          const endX = end.x * u.x + end.y * u.y;
          if (endX > last.end.x * u.x + last.end.y * u.y) last.end = end;
          last.spaced = false;
          last.text.width = Math.hypot(last.end.x - last.text.at.x, last.end.y - last.text.at.y);
          return;
        }
      }
      const t: PdfText = { at: start, angle, size, width: Math.hypot(end.x - start.x, end.y - start.y), text: bodyRtl ? readingOrder(bodyItems.slice().sort(byPlace)) : str, color, ...(opacity !== undefined ? { opacity } : {}), layer: this.layerNow() };
      this.texts.push(t);
      this.run = { text: t, end, ...(bodyRtl ? { items: bodyItems.slice().sort(byPlace) } : {}) };
    };

    for (;;) {
      const t = lex.object();
      if (t === undefined) break;
      if (!(t instanceof Op)) {
        ops.push(t);
        continue;
      }
      const op = t.v;
      // a d1 glyph is painted in the text's colour: its colour operators are left out
      if (st.uncoloured && COLOUR_OPS.has(op)) {
        ops.length = 0;
        continue;
      }
      try {
        switch (op) {
          case "q":
            stack.push({ ...st });
            break;
          case "d0":
            // a d0 glyph sets its own colours, and its advance is not used here
            break;
          case "d1":
            // a d1 glyph's colour is the text's: its stroke is its fill, and later colour operators are ignored
            st.uncoloured = true;
            st.strokeSpace = st.fillSpace;
            st.stroke = st.fill;
            break;
          case "Q":
            if (stack.length) st = stack.pop()!;
            break;
          case "cm":
            st.ctm = mul([at(0), at(1), at(2), at(3), at(4), at(5)], st.ctm);
            break;
          case "w":
            st.lineWidth = Math.abs(at(0));
            break;
          case "gs": {
            const egs = res ? r.get(res.get("ExtGState")) : null;
            const g = isDict(egs) ? r.get(egs.get(nameOf(ops[0]) ?? "")) : null;
            // a soft mask is not read, so a glyph painted under one is left out (see paintType3)
            const smask = isDict(g) ? r.get(g.get("SMask")) : null;
            if (smask !== null && smask !== undefined && nameOf(smask) !== "None" && this.t3.active.size > 0) this.t3.masked = true;
            if (isDict(g) && typeof r.get(g.get("LW")) === "number") st.lineWidth = Math.abs(num(r.get(g.get("LW"))));
            if (isDict(g)) {
              const lc = r.get(g.get("LC"));
              const lj = r.get(g.get("LJ"));
              const ml = r.get(g.get("ML"));
              if (typeof lc === "number") st.cap = lc;
              if (typeof lj === "number") st.join = lj;
              if (typeof ml === "number") st.miter = ml;
              const dash = r.get(g.get("D"));
              if (Array.isArray(dash) && Array.isArray(r.get(dash[0]))) st.dash = (r.get(dash[0]) as Obj[]).map((v) => num(r.get(v)));
              const ca = r.get(g.get("ca"));
              const CA = r.get(g.get("CA"));
              if (typeof ca === "number") st.fillAlpha = Math.max(0, Math.min(1, ca));
              if (typeof CA === "number") st.strokeAlpha = Math.max(0, Math.min(1, CA));
            }
            break;
          }
          case "W":
          case "W*":
            pendingClip = true;
            break;
          case "d": {
            const pattern = Array.isArray(ops[0]) ? ops[0] : [];
            st.dash = pattern.map((v) => num(r.get(v)));
            break;
          }
          case "J":
            st.cap = at(0);
            break;
          case "j":
            st.join = at(0);
            break;
          case "M":
            st.miter = at(0);
            break;
          case "BMC":
            this.marks.push({ hidden: false });
            break;
          case "BDC": {
            // /OC names an optional content group or a membership dictionary, from the resources or inline
            const tag = nameOf(ops[0]);
            const props = ops[1];
            let target: Obj | undefined;
            if (tag === "OC" && props instanceof Name) {
              const pd = res ? r.get(res.get("Properties")) : null;
              target = isDict(pd) ? pd.get(props.v) : undefined;
            } else if (tag === "OC" && props !== undefined) target = props;
            // /ActualText is the text the marked content's glyphs say, in reading order (a writer's note for copying)
            // the property list is inline, or named in the resources' /Properties
            const propList: Obj | undefined = props instanceof Map ? props : props instanceof Name && res ? (() => { const pd = r.get(res.get("Properties")); return isDict(pd) ? r.get(pd.get(props.v)) : undefined; })() : undefined;
            const av = isDict(propList) ? r.get(propList.get("ActualText")) : undefined;
            const actual = av instanceof Uint8Array ? actualTextOf(av) : undefined;
            if (target !== undefined && target !== null) {
              const s = this.ocState(target);
              this.marks.push({ hidden: !s.on, name: s.name, actual });
            } else this.marks.push({ hidden: false, actual });
            break;
          }
          case "EMC":
            this.marks.pop();
            break;
          case "m":
            begin(at(0), at(1));
            break;
          case "l":
            lineTo(at(0), at(1));
            break;
          case "c":
            curveTo(at(0), at(1), at(2), at(3), at(4), at(5));
            break;
          case "v":
            curveTo(lastUser.x, lastUser.y, at(0), at(1), at(2), at(3));
            break;
          case "y":
            curveTo(at(0), at(1), at(2), at(3), at(2), at(3));
            break;
          case "h":
            close();
            break;
          case "re": {
            const [x, y, w, hh] = [at(0), at(1), at(2), at(3)];
            begin(x, y);
            lineTo(x + w, y);
            lineTo(x + w, y + hh);
            lineTo(x, y + hh);
            close();
            lastUser = { x, y };
            break;
          }
          case "S":
            await paint(true, false, false);
            break;
          case "s":
            await paint(true, false, true);
            break;
          case "f":
          case "F":
          case "f*":
            await paint(false, true, false);
            break;
          case "B":
          case "B*":
            await paint(true, true, false);
            break;
          case "b":
          case "b*":
            await paint(true, true, true);
            break;
          case "n":
            await paint(false, false, false);
            break;
          case "CS":
            st.strokeSpace = await this.colorSpace(ops[0] ?? null, res);
            st.stroke = st.strokeSpace.rgb(st.strokeSpace.initial);
            break;
          case "cs":
            st.fillSpace = await this.colorSpace(ops[0] ?? null, res);
            st.fill = st.fillSpace.rgb(st.fillSpace.initial);
            st.fillShading = null;
            break;
          case "SC":
          case "SCN":
            st.stroke = (await this.patternFor(st.strokeSpace, ops, res, depth)) ?? st.strokeSpace.rgb(ops.filter((o): o is number => typeof o === "number"));
            break;
          case "sc":
          case "scn":
            st.fill = (await this.patternFor(st.fillSpace, ops, res, depth)) ?? st.fillSpace.rgb(ops.filter((o): o is number => typeof o === "number"));
            st.fillShading = await this.shadingPatternFor(st.fillSpace, ops, res, st.base);
            break;
          case "G":
            st.strokeSpace = DEVICE_GRAY;
            st.stroke = DEVICE_GRAY.rgb([at(0)]);
            break;
          case "g":
            st.fillSpace = DEVICE_GRAY;
            st.fill = DEVICE_GRAY.rgb([at(0)]);
            st.fillShading = null;
            break;
          case "RG":
            st.strokeSpace = DEVICE_RGB;
            st.stroke = DEVICE_RGB.rgb([at(0), at(1), at(2)]);
            break;
          case "rg":
            st.fillSpace = DEVICE_RGB;
            st.fill = DEVICE_RGB.rgb([at(0), at(1), at(2)]);
            st.fillShading = null;
            break;
          case "K":
            st.strokeSpace = DEVICE_CMYK;
            st.stroke = DEVICE_CMYK.rgb([at(0), at(1), at(2), at(3)]);
            break;
          case "k":
            st.fillSpace = DEVICE_CMYK;
            st.fill = DEVICE_CMYK.rgb([at(0), at(1), at(2), at(3)]);
            st.fillShading = null;
            break;
          case "BT":
            tm = IDENTITY;
            tlm = IDENTITY;
            break;
          case "ET":
            break;
          case "Tc":
            st.charSpace = at(0);
            break;
          case "Tw":
            st.wordSpace = at(0);
            break;
          case "Tz":
            st.hScale = at(0);
            break;
          case "TL":
            st.leading = at(0);
            break;
          case "Ts":
            st.rise = at(0);
            break;
          case "Tr":
            st.render = at(0);
            break;
          case "Tf": {
            const fonts = res ? r.get(res.get("Font")) : null;
            const fd = isDict(fonts) ? r.get(fonts.get(nameOf(ops[0]) ?? "")) : null;
            st.font = isDict(fd) ? await this.font(fd) : null;
            st.size = at(1);
            break;
          }
          case "Td":
            tlm = mul([1, 0, 0, 1, at(0), at(1)], tlm);
            tm = tlm;
            break;
          case "TD":
            st.leading = -at(1);
            tlm = mul([1, 0, 0, 1, at(0), at(1)], tlm);
            tm = tlm;
            break;
          case "Tm":
            tlm = [at(0), at(1), at(2), at(3), at(4), at(5)];
            tm = tlm;
            break;
          case "T*":
            tlm = mul([1, 0, 0, 1, 0, -st.leading], tlm);
            tm = tlm;
            break;
          case "Tj":
            if (ops[0] instanceof Uint8Array) {
              const s = ops[0];
              await text((out) => show(s, out));
            }
            break;
          case "'":
          case '"': {
            if (op === '"') {
              st.wordSpace = at(0);
              st.charSpace = at(1);
            }
            tlm = mul([1, 0, 0, 1, 0, -st.leading], tlm);
            tm = tlm;
            const s = ops[ops.length - 1];
            if (s instanceof Uint8Array) await text((out) => show(s, out));
            break;
          }
          case "TJ": {
            const arr = ops[0];
            if (!Array.isArray(arr)) break;
            await text((out) => {
              for (const e of arr) {
                if (e instanceof Uint8Array) show(e, out);
                else if (typeof e === "number") {
                  const tx = (-e / 1000) * st.size * (st.hScale / 100);
                  tm = mul([1, 0, 0, 1, tx, 0], tm);
                  // a kern of a quarter em or more reads as a space
                  if (e < -250) {
                    out.push(" ");
                    shownItems.push({ text: " ", x: placeOf() });
                  }
                }
              }
            });
            break;
          }
          case "Do": {
            const xo = res ? r.get(res.get("XObject")) : null;
            const x = isDict(xo) ? r.get(xo.get(nameOf(ops[0]) ?? "")) : null;
            if (!(x instanceof Stream)) break;
            // an XObject's own /OC, and the marked content around the call, decide whether it is shown
            const xoc = x.dict.get("OC");
            const own = xoc !== undefined ? this.ocState(xoc) : null;
            if (!this.shown() || (own && !own.on)) break;
            const mark = this.marks.length;
            if (own?.name !== undefined) this.marks.push({ hidden: false, name: own.name });
            const sub = nameOf(r.get(x.dict.get("Subtype")));
            if (sub === "Image") {
              const from = this.pictures.length;
              await this.picture(x, st.ctm, res, st.clip, st.fill ?? gray(0)).catch(() => this.skip("unreadable streams"));
              this.seeThroughPictures(from, st);
              this.marks.length = mark;
              break;
            }
            if (sub !== "Form" || depth >= MAX_FORM_DEPTH) {
              this.marks.length = mark;
              break;
            }
            const fm = r.get(x.dict.get("Matrix"));
            const m: M6 = Array.isArray(fm) && fm.length === 6 ? (fm.map((v) => num(r.get(v))) as M6) : IDENTITY;
            const fr = r.get(x.dict.get("Resources"));
            let body: Uint8Array;
            try {
              body = await r.decode(x);
            } catch {
              this.skip("unreadable streams");
              break;
            }
            this.run = null;
            await this.draw(body, isDict(fr) ? fr : res, { ...st, ctm: mul(m, st.ctm), base: mul(m, st.ctm) }, depth + 1);
            this.marks.length = mark;
            this.run = null;
            break;
          }
          case "sh": {
            const from = this.paths.length;
            shade: {
              const shs = res ? r.get(res.get("Shading")) : null;
              const sh = isDict(shs) ? r.get(shs.get(nameOf(ops[0]) ?? "")) : null;
              if (!this.shown()) break;
              // a shading of types 1 to 3 is painted in bands of solid colour over the clip
              const region = clipRings(st.clip);
              const banded = sh !== null && region !== null ? await this.shadingPaths(sh, res, st.ctm, region) : null;
              if (banded !== null) {
                this.paths.push(...banded);
                break shade;
              }
              // any other shading (a mesh) is painted as its middle colour over the clip rectangle
              const mid = sh !== null ? await this.shadingColour(sh, res) : null;
              if (!mid || (!st.clip.rect && !st.clip.shape)) {
                this.skip("shadings");
                break shade;
              }
              // a clip that isn't a rectangle is painted through: the colour fills its outline, cut to the rectangle clip if there is one
              if (st.clip.shaped && st.clip.shape) {
                const outline = st.clip.shape.map((q) => ({ points: q.points, closed: true }));
                const inside = st.clip.rect ? clipSubpaths(outline, st.clip.rect, true) : outline;
                if (inside.length > 0) {
                  this.paths.push({ subpaths: inside, stroke: null, fill: mid, width: 0, dashes: [], cap: 0, join: 0, miter: 10, layer: this.layerNow() });
                  this.flatGradients++;
                }
                break shade;
              }
              if (st.clip.shaped || !st.clip.rect) {
                this.skip("shadings");
                break shade;
              }
              const c = st.clip.rect;
              this.paths.push({
                subpaths: [{ points: [{ x: c.x0, y: c.y0 }, { x: c.x1, y: c.y0 }, { x: c.x1, y: c.y1 }, { x: c.x0, y: c.y1 }], closed: true }],
                stroke: null,
                fill: mid,
                width: 0,
                dashes: [],
                cap: 0,
                join: 0,
                miter: 10,
                layer: this.layerNow(),
              });
              this.flatGradients++;
            }
            this.seeThrough(from, st);
            break;
          }
          case "BI": {
            // an inline picture: its dictionary, then its data from ID to EI, drawn like a picture XObject
            const img = inlineImage(lex.b, lex.pos);
            if (!img) {
              // one that can't be read is stepped over, its data running from ID to EI, and the page goes on
              const b = lex.b;
              let i = lex.pos;
              while (i < b.length - 1 && !(b[i] === 73 && b[i + 1] === 68 && SPACE[b[i - 1]] && SPACE[b[i + 2]])) i++;
              i += 3;
              while (i < b.length - 1 && !(b[i] === 69 && b[i + 1] === 73 && SPACE[b[i - 1]] && (i + 2 >= b.length || SPACE[b[i + 2]]))) i++;
              lex.pos = i + 2;
              this.skip("inline pictures");
              break;
            }
            lex.pos = img.end;
            const from = this.pictures.length;
            await this.picture(new Stream(img.dict, img.data), st.ctm, res, st.clip, st.fill ?? gray(0)).catch(() => this.skip("unreadable streams"));
            this.seeThroughPictures(from, st);
            break;
          }
          default:
            // marked content, compatibility sections, clipping, line caps, joins and dashes draw nothing here
            break;
        }
      } catch (err) {
        if (err instanceof UnsupportedFilter) this.skip("unreadable streams");
        else throw err;
      }
      ops.length = 0;
    }
  }
}

/** The Unicode noncharacters that a font's ToUnicode map sometimes names for a glyph with no character (see show). */
const NONCHARACTERS = /[\uFDD0-\uFDEF\uFFFE\uFFFF]/g;

const sameColor = (a: PdfColor, b: PdfColor): boolean => Math.abs(a.r - b.r) < 1e-3 && Math.abs(a.g - b.g) < 1e-3 && Math.abs(a.b - b.b) < 1e-3;

/** A box given as four numbers (any corner order), or null when it is not one. */
function boxOf(r: Reader, o: Obj | undefined): BBox | null {
  const v = r.get(o);
  if (!Array.isArray(v) || v.length < 4) return null;
  const [a, b, c, d] = v.map((x) => num(r.get(x)));
  return { x0: Math.min(a, c), y0: Math.min(b, d), x1: Math.max(a, c), y1: Math.max(b, d) };
}

/** The page's box in default user space: the crop box within the media box. */
function pageBox(r: Reader, media: Obj, crop: Obj): BBox {
  const m = boxOf(r, media) ?? { x0: 0, y0: 0, x1: 612, y1: 792 };
  const c = boxOf(r, crop);
  if (!c) return m;
  const out = { x0: Math.max(m.x0, c.x0), y0: Math.max(m.y0, c.y0), x1: Math.min(m.x1, c.x1), y1: Math.min(m.y1, c.y1) };
  return out.x1 > out.x0 && out.y1 > out.y0 ? out : m;
}

interface PageRef {
  dict: Dict;
  resources: Obj;
  media: Obj;
  crop: Obj;
  rotate: number;
}

/** The page tree's leaves in order, each with what it inherits. */
function listPages(r: Reader, root: Dict): PageRef[] {
  const out: PageRef[] = [];
  const seen = new Set<Dict>();
  const walk = (node: Obj, inherited: Omit<PageRef, "dict">): void => {
    const d = r.get(node);
    if (!isDict(d) || seen.has(d) || out.length > 10000) return;
    seen.add(d);
    const here: Omit<PageRef, "dict"> = {
      resources: d.get("Resources") ?? inherited.resources,
      media: d.get("MediaBox") ?? inherited.media,
      crop: d.get("CropBox") ?? inherited.crop,
      rotate: d.has("Rotate") ? num(r.get(d.get("Rotate"))) : inherited.rotate,
    };
    const kids = r.get(d.get("Kids"));
    if (Array.isArray(kids) && nameOf(r.get(d.get("Type"))) !== "Page") {
      for (const k of kids) walk(k, here);
    } else out.push({ dict: d, ...here });
  };
  walk(root.get("Pages") ?? null, { resources: null, media: null, crop: null, rotate: 0 });
  return out;
}

/**
 * The pages a scan of the file finds, for a file whose page tree can't be followed (no catalogue, or a
 * tree with no leaves): every object that is a page (`/Type /Page`), in object-number order, each with what
 * it inherits from its `/Parent` chain. This is how pdf.js rebuilds a page list, so a file with a
 * broken root still shows the pages it holds.
 */
function scanPages(r: Reader): PageRef[] {
  const out: PageRef[] = [];
  for (const n of r.numbers()) {
    const d = r.get(new Ref(n, 0));
    if (!isDict(d) || nameOf(r.get(d.get("Type"))) !== "Page") continue;
    if (out.length >= 10000) break;
    // the nearest ancestor that gives an entry wins, as it does down the page tree
    const inherit = (key: string): Obj => {
      let cur: Dict | null = d;
      for (let depth = 0; cur && depth < 32; depth++) {
        if (cur.has(key)) return cur.get(key) ?? null;
        const up = r.get(cur.get("Parent"));
        cur = isDict(up) ? up : null;
      }
      return null;
    };
    out.push({ dict: d, resources: inherit("Resources"), media: inherit("MediaBox"), crop: inherit("CropBox"), rotate: num(r.get(inherit("Rotate")), 0) });
  }
  return out;
}

/**
 * A PDF text string as text: UTF-16BE behind its byte-order mark, UTF-8 behind its own, and otherwise
 * Latin-1, which is PDFDocEncoding for the characters a title or a name has. Empty text is null.
 */
export function textString(o: Obj | undefined): string | null {
  if (!(o instanceof Uint8Array)) return null;
  let s: string;
  if (o[0] === 0xfe && o[1] === 0xff) {
    s = "";
    for (let i = 2; i + 1 < o.length; i += 2) s += String.fromCharCode((o[i] << 8) | o[i + 1]);
  } else if (o[0] === 0xef && o[1] === 0xbb && o[2] === 0xbf) {
    s = new TextDecoder().decode(o.subarray(3));
  } else {
    s = Array.from(o, (c) => String.fromCharCode(c)).join("");
  }
  return s.length > 0 ? s : null;
}

/** The XML character references and entities of a metadata packet's text, decoded. */
const unescapeXml = (s: string): string =>
  s
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#([0-9]+);/g, (_, d: string) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");

/** The document information: the trailer's /Info entries, and the XMP packet's dc:title (its first language). */
async function docInfo(r: Reader, root: Dict | null): Promise<PdfInfo> {
  const info = r.get(r.trailer?.get("Info"));
  const d: Dict = isDict(info) ? info : new Map();
  const t = (k: string): string | null => textString(r.get(d.get(k)));
  let xmpTitle: string | null = null;
  const meta = root ? r.get(root.get("Metadata")) : null;
  if (meta instanceof Stream) {
    try {
      const xml = new TextDecoder().decode(await r.decode(meta));
      const dc = /<dc:title\b[^>]*>([\s\S]*?)<\/dc:title>/.exec(xml);
      if (dc) {
        const li = /<rdf:li\b[^>]*>([\s\S]*?)<\/rdf:li>/.exec(dc[1]);
        xmpTitle = unescapeXml((li ? li[1] : dc[1]).trim()) || null;
      }
    } catch {
      xmpTitle = null;
    }
  }
  return {
    title: t("Title"),
    author: t("Author"),
    subject: t("Subject"),
    keywords: t("Keywords"),
    creator: t("Creator"),
    producer: t("Producer"),
    creationDate: t("CreationDate"),
    modDate: t("ModDate"),
    xmpTitle,
  };
}

/** The document catalogue's outline, page labels and embedded file names, as data. */
function catalogueOf(r: Reader, root: Dict | null): PdfCatalogue {
  const out: PdfCatalogue = { outlines: null, pageLabels: false, embeddedFiles: [] };
  if (!root) return out;
  const outlines = r.get(root.get("Outlines"));
  if (isDict(outlines)) {
    out.outlines = Math.abs(num(r.get(outlines.get("Count"))));
  }
  out.pageLabels = r.get(root.get("PageLabels")) !== null;
  // the name tree: a node's /Names pairs are a name and a file specification; its /Kids are nodes
  const names = r.get(root.get("Names"));
  const tree = isDict(names) ? r.get(names.get("EmbeddedFiles")) : null;
  const seen = new Set<Dict>();
  const walk = (node: Obj, depth: number): void => {
    const d = r.get(node);
    if (!isDict(d) || seen.has(d) || depth > 32 || out.embeddedFiles.length >= 10000) return;
    seen.add(d);
    const pairs = r.get(d.get("Names"));
    if (Array.isArray(pairs)) for (let i = 0; i + 1 < pairs.length; i += 2) out.embeddedFiles.push(textString(r.get(pairs[i])) ?? "");
    const kids = r.get(d.get("Kids"));
    if (Array.isArray(kids)) for (const k of kids) walk(k, depth + 1);
  };
  if (tree !== null) walk(tree, 0);
  return out;
}

/**
 * Opens a PDF file's bytes; throws when it can't be read. pdf.wasm (../rust) keeps the file open and draws each page asked
 * for, fetching a predefined CMap its fonts name when the page needs it (its text from the CMap source, null for one it
 * can't give). A page the module hands over, or whose file it no longer holds, is read by openPdfTs, which opens the file
 * the first time one is needed. Either way the values are the same.
 */
export async function openPdf(bytes: Uint8Array): Promise<PdfFile> {
  // the module keeps up to four files in its own memory, which never shrinks: a very large file is read by the TypeScript
  if (bytes.length > MODULE_HOLDS) return openPdfTs(bytes);
  // the module's name for this file: a random number, so a module started again never answers for another file
  const id = 1 + Math.floor(Math.random() * 2 ** 52);
  const opened = wasm.call(161, [bytes, null, null, id]);
  if (opened === NO_WASM) return openPdfTs(bytes);
  const { file } = opened as { file: Pick<PdfFile, "pages" | "info" | "catalogue" | "encryption"> };
  const sent = new Map<string, string | null>();
  let ts: Promise<PdfFile> | null = null;
  return {
    pages: file.pages,
    info: file.info,
    catalogue: file.catalogue,
    encryption: file.encryption,
    page: async (n, options) => {
      const got = await pageFromModule(id, n, options, sent);
      if (got !== NO_WASM) return got;
      ts ??= openPdfTs(bytes);
      return (await ts).page(n, options);
    },
  };
}

/** The largest file the module is given to keep open (256 MiB). */
const MODULE_HOLDS = 256 * 2 ** 20;

/**
 * page(n) from the module's open file: the CMap texts it asks for are fetched and given (each name once per file, a null
 * for one the source can't give), and the page is asked again. NO_WASM when the module hands the page over or no longer
 * holds the file.
 */
async function pageFromModule(id: number, n: number, options: PageOptions | undefined, sent: Map<string, string | null>): Promise<PdfPage | typeof NO_WASM> {
  const gradients = options?.gradients ?? true;
  let given = new Map<string, string | null>();
  for (;;) {
    const got = wasm.call(162, [id, n, { gradients }, given]);
    if (got === NO_WASM || typeof got !== "object" || got === null) return NO_WASM;
    if (!("needs" in got)) return got as PdfPage;
    const needs = (got as { needs: string[] }).needs;
    // the module asks again for a CMap it already has: it is out of step with this file, so the TypeScript reads the page
    if (needs.length === 0 || needs.some((name) => sent.has(name))) return NO_WASM;
    given = new Map();
    for (const name of needs) {
      const text = await predefinedCMapText(name);
      sent.set(name, text);
      given.set(name, text);
    }
  }
}

/** Opens a PDF file's bytes in TypeScript, without the module; throws when it can't be read. */
export async function openPdfTs(bytes: Uint8Array): Promise<PdfFile> {
  const r = new Reader(bytes);
  const root = await r.open();
  const info = await docInfo(r, root);
  let pages = root ? listPages(r, root) : [];
  // a page tree that can't be followed (or no catalogue at all) falls back to the page objects a scan finds
  if (pages.length === 0) pages = scanPages(r);
  if (pages.length === 0) throw new Error(root ? "this PDF has no pages" : "this PDF has no page catalogue, and no page objects to read");
  const oc = root ? optionalContent(r, root) : NO_CONTENT;
  // the interactive form's defaults, read once for every page
  const acro = root ? r.get(root.get("AcroForm")) : null;
  const form: FormInfo = {
    dr: isDict(acro) && isDict(r.get(acro.get("DR"))) ? (r.get(acro.get("DR")) as Dict) : null,
    needAppearances: isDict(acro) && r.get(acro.get("NeedAppearances")) === true,
  };
  return {
    pages: pages.length,
    info,
    catalogue: catalogueOf(r, root),
    encryption: r.encryption,
    page: async (n, options) => {
      const p = pages[n];
      if (!p) throw new Error(`no page ${n + 1}`);
      const box = pageBox(r, p.media, p.crop);
      const rot = (((Math.round(p.rotate / 90) * 90) % 360) + 360) % 360;
      // /UserUnit is the size of a user unit in points' worth of 1/72 inch: the page and its matrix scale by it
      const unit = num(r.get(p.dict.get("UserUnit")), 1);
      const scale = unit > 0 ? unit : 1;
      // the page as it is shown, its bottom left at the origin
      const turn: M6 =
        rot === 90
          ? [0, -1, 1, 0, -box.y0, box.x1]
          : rot === 180
            ? [-1, 0, 0, -1, box.x1, box.y1]
            : rot === 270
              ? [0, 1, -1, 0, box.y1, -box.x0]
              : [1, 0, 0, 1, -box.x0, -box.y0];
      const base = turn.map((v) => v * scale) as M6;
      const w = (box.x1 - box.x0) * scale;
      const h = (box.y1 - box.y0) * scale;
      const [width, height] = rot === 90 || rot === 270 ? [h, w] : [w, h];
      const painter = new Painter(r, oc, options?.gradients ?? true);
      const contents = r.get(p.dict.get("Contents"));
      const streams = (Array.isArray(contents) ? contents.map((c) => r.get(c)) : [contents]).filter((s): s is Stream => s instanceof Stream);
      const parts: Uint8Array[] = [];
      for (const s of streams) {
        try {
          parts.push(await r.decode(s), Uint8Array.of(10));
        } catch {
          painter.skip("unreadable streams");
        }
      }
      const res = r.get(p.resources);
      const resources = isDict(res) ? res : null;
      await painter.draw(concatBytes(parts), resources, startState(base), 0);
      // annotations are drawn above the page's own content, each from its normal appearance
      await painter.annotations(p.dict.get("Annots") ?? null, base, resources, form);
      // what lies wholly off the page is clipped away when it prints
      const on = (pts: readonly Pt[]): boolean => {
        let x0 = Infinity;
        let y0 = Infinity;
        let x1 = -Infinity;
        let y1 = -Infinity;
        for (const q of pts) {
          if (q.x < x0) x0 = q.x;
          if (q.y < y0) y0 = q.y;
          if (q.x > x1) x1 = q.x;
          if (q.y > y1) y1 = q.y;
        }
        return x1 >= 0 && y1 >= 0 && x0 <= width && y0 <= height;
      };
      const paths = painter.paths.filter((q) => q.subpaths.some((s) => on(s.points)));
      const texts = painter.texts.filter((t) => on([t.at]));
      const pictures = painter.pictures.filter((p) => on([{ x: p.x0, y: p.y0 }, { x: p.x1, y: p.y1 }]));
      const off = painter.paths.length - paths.length + painter.texts.length - texts.length + painter.pictures.length - pictures.length;
      if (off > 0) painter.skip("off the page", off);
      const layers = [
        ...new Set([...paths, ...texts, ...pictures].map((x) => x.layer).filter((x): x is string => x !== undefined)),
      ];
      const notes: string[] = [];
      if (painter.shapedClip) notes.push("A clip that is not a rectangle was not applied, so what it hides is drawn.");
      // Rodeo's lines have no field for a cap, a join or a mitre limit, so the file's are read and noted, not drawn
      const ends = paths.filter((q) => q.stroke && (q.cap !== 0 || q.join !== 0 || q.miter !== 10)).length;
      if (ends > 0) notes.push(`${ends} line${ends === 1 ? " has" : "s have"} a cap, join or mitre limit other than the default, which Rodeo's lines do not keep, so ${ends === 1 ? "it comes" : "they come"} in with the default ends.`);
      if (painter.gradientsFilled > 0) notes.push(`${painter.gradientsFilled} gradient${painter.gradientsFilled === 1 ? " comes" : "s come"} in as a gradient fill, its colour stops sampled from the shading.`);
      if (painter.bandedGradients > 0) notes.push(`${painter.bandedGradients} gradient${painter.bandedGradients === 1 ? " is" : "s are"} drawn in bands of solid colour, each band its colour where it lies.`);
      if (painter.flatGradients > 0) notes.push(`${painter.flatGradients} gradient${painter.flatGradients === 1 ? " is" : "s are"} drawn as the middle colour of the gradient.`);
      // the print boxes and the transparency group are data: they are read, and not drawn
      const printBoxes = { bleed: boxOf(r, p.dict.get("BleedBox")), trim: boxOf(r, p.dict.get("TrimBox")), art: boxOf(r, p.dict.get("ArtBox")) };
      const grp = r.get(p.dict.get("Group"));
      const group: PdfGroup | null =
        isDict(grp) && nameOf(r.get(grp.get("S"))) === "Transparency"
          ? { colorSpace: nameOf(r.get(grp.get("CS"))), isolated: r.get(grp.get("I")) === true, knockout: r.get(grp.get("K")) === true }
          : null;
      const drawnFields = painter.fields.filter((f) => f.drawn).length;
      if (drawnFields > 0) notes.push(`${drawnFields} form ${drawnFields === 1 ? "field is" : "fields are"} drawn from ${drawnFields === 1 ? "its value" : "their values"}.`);
      const skipped = { ...painter.skipped };
      for (const [kind, n] of Object.entries(painter.type3Skipped)) skipped[kind] = (skipped[kind] ?? 0) + n;
      return { width, height, printBoxes, group, paths, texts, pictures, skipped, layers, notes, fields: painter.fields, needAppearances: form.needAppearances, type3Glyphs: painter.type3Glyphs };
    },
  };
}
