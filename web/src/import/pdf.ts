// PDF import, the reading side. openPdf (no DOM) finds a PDF file's pages, and page() draws one
// page's content into its vector paths, its text and its pictures, in page space: points, y up, the
// origin at the bottom left of the page as it is shown (its /Rotate applied). Paths keep the colours
// they print in and their line widths; curves are flattened; Form XObjects are followed. Text is
// read through each font's ToUnicode map or its encoding, and runs on one baseline are joined into
// one string. A picture is read when its edges run along the page's axes and its format is one read
// here: a JPEG as it is, other samples as PNG, an 8-bit soft mask as transparency. Rectangular clips
// cut what they cover; a clip that isn't a rectangle is noted and not applied. Optional content (PDF
// layers) hides its off groups and names what it draws. Dashes, caps, joins and mitres come through as
// line styles. A gradient (axial or radial shading with type 2 functions) comes in as its middle
// colour. Annotations are drawn from their normal appearances. Turned pictures, other formats and
// other shadings are left out (and counted).
//
// Objects are found by scanning the file for "n g obj" and inside object streams, so a damaged
// cross-reference table doesn't matter; the last definition of an object wins, as an incremental
// update's would. Encrypted files are refused. Streams decode with the Flate, LZW, ASCII hex,
// ASCII85 and run-length filters, with PNG and TIFF predictors.

import { crc32, setU32be } from "../core/bytes.ts";
import type { BBox, Pt } from "../core/types.ts";
import { STANDARD_ENCODINGS, STANDARD_WIDTHS } from "./pdfStandard.ts";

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
}

export interface PdfText {
  /** start of the baseline */
  at: Pt;
  /** of the baseline, degrees anticlockwise */
  angle: number;
  /** points */
  size: number;
  text: string;
  color: PdfColor;
  /** the optional content group (PDF layer) the text is drawn in, when the file names one */
  layer?: string;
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
}

export interface PdfPage {
  /** points */
  width: number;
  height: number;
  paths: PdfPath[];
  texts: PdfText[];
  /** in paint order, so the first lies beneath the rest */
  pictures: PdfPicture[];
  /** what was left out, by kind */
  skipped: Record<string, number>;
  /** the names of the optional content groups the paths, texts and pictures are drawn in, in paint order */
  layers: string[];
  /** things the file does that Rodeo reads but does not apply, one sentence each (a non-rectangular clip, say) */
  notes: string[];
}

export interface PdfFile {
  readonly pages: number;
  /** page `n`, 0-based */
  page(n: number): Promise<PdfPage>;
}

/**
 * The most pixels a picture may have: past this no browser canvas holds it to draw it (16,384 px a side,
 * 268 million px in all), so the picture is left out and counted.
 */
const MAX_PICTURE_PIXELS = 16_384 * 16_384;
/** deepest Form XObject nesting that is followed */
const MAX_FORM_DEPTH = 12;
/** a path with more subpaths than this isn't searched for holes: each subpath is its own shape */
export const MAX_NESTED_SUBPATHS = 200;

// ---- objects -------------------------------------------------------------------------------

class Name {
  constructor(readonly v: string) {}
}
class Ref {
  constructor(
    readonly num: number,
    readonly gen: number,
  ) {}
}
class Op {
  constructor(readonly v: string) {}
}
class Stream {
  constructor(
    readonly dict: Dict,
    readonly raw: Uint8Array,
  ) {}
}
type Dict = Map<string, Obj>;
type Obj = null | boolean | number | Name | Uint8Array | Obj[] | Dict | Ref | Stream;

const isDict = (o: unknown): o is Dict => o instanceof Map;
const nameOf = (o: Obj | undefined): string | null => (o instanceof Name ? o.v : null);
const num = (o: Obj | undefined, dflt = 0): number => (typeof o === "number" && Number.isFinite(o) ? o : dflt);

// ---- lexer ---------------------------------------------------------------------------------

const SPACE = new Uint8Array(256);
for (const c of [0, 9, 10, 12, 13, 32]) SPACE[c] = 1;
const DELIM = new Uint8Array(256);
for (const c of "()<>[]{}/%") DELIM[c.charCodeAt(0)] = 1;

const hexValue = (c: number): number => (c >= 48 && c <= 57 ? c - 48 : c >= 65 && c <= 70 ? c - 55 : c >= 97 && c <= 102 ? c - 87 : -1);

class Lexer {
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

function concatBytes(parts: readonly Uint8Array[]): Uint8Array {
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
async function inflate(data: Uint8Array): Promise<Uint8Array> {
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

function lzw(data: Uint8Array, earlyChange: number): Uint8Array {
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

function asciiHex(data: Uint8Array): Uint8Array {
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

function ascii85(data: Uint8Array): Uint8Array {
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

function runLength(data: Uint8Array): Uint8Array {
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

function unpredict(data: Uint8Array, parms: Dict | null): Uint8Array {
  const predictor = num(parms?.get("Predictor"), 1);
  if (predictor < 2) return data;
  const colors = num(parms?.get("Colors"), 1);
  const bpc = num(parms?.get("BitsPerComponent"), 8);
  const columns = num(parms?.get("Columns"), 1);
  const bpp = Math.max(1, Math.ceil((colors * bpc) / 8));
  const row = Math.ceil((columns * colors * bpc) / 8);
  if (predictor === 2) {
    if (bpc !== 8) return data;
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

class UnsupportedFilter extends Error {}

const ascii = (s: string): Uint8Array => Uint8Array.from(s, (c) => c.charCodeAt(0));
const OBJ = ascii("obj");
const TRAILER = ascii("trailer");
const ENDSTREAM = ascii("endstream");
const OBJSTM = ascii("/ObjStm");
const XREF = ascii("/XRef");

/** Where `pat` first occurs in `b` from `from` up to `to`, or −1. */
function indexOf(b: Uint8Array, pat: Uint8Array, from = 0, to = b.length): number {
  const last = Math.min(to, b.length) - pat.length;
  outer: for (let i = Math.max(0, from); i <= last; i++) {
    if (b[i] !== pat[0]) continue;
    for (let k = 1; k < pat.length; k++) if (b[i + k] !== pat[k]) continue outer;
    return i;
  }
  return -1;
}

/** Where `pat` last occurs in `b`, or −1. */
function lastIndexOf(b: Uint8Array, pat: Uint8Array): number {
  outer: for (let i = b.length - pat.length; i >= 0; i--) {
    for (let k = 0; k < pat.length; k++) if (b[i + k] !== pat[k]) continue outer;
    return i;
  }
  return -1;
}

const isDigit = (c: number): boolean => c >= 48 && c <= 57;
const isLetter = (c: number): boolean => (c | 32) >= 97 && (c | 32) <= 122;

/** Each "n g obj" in the file, as [n, where its object starts], in file order. */
function scanObjects(b: Uint8Array): [number, number][] {
  const out: [number, number][] = [];
  for (let i = indexOf(b, OBJ); i >= 0; i = indexOf(b, OBJ, i + 3)) {
    const after = b[i + 3];
    if (after !== undefined && !SPACE[after] && !DELIM[after]) continue;
    // back over: space, the generation's digits, space, the object number's digits
    let j = i - 1;
    if (!SPACE[b[j]]) continue;
    while (j >= 0 && SPACE[b[j]]) j--;
    if (!isDigit(b[j])) continue;
    while (j >= 0 && isDigit(b[j])) j--;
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
    out.push([n, i + 3]);
  }
  return out;
}

// ---- the file ------------------------------------------------------------------------------

class Reader {
  private readonly at = new Map<number, number>();
  private readonly packed = new Map<number, { data: Uint8Array; pos: number }>();
  private readonly cache = new Map<number, Obj>();
  private readonly decoded = new WeakMap<Stream, Promise<Uint8Array>>();

  constructor(readonly bytes: Uint8Array) {}

  /** Indexes every object, finds the catalogue and returns it. */
  async open(): Promise<Dict> {
    const b = this.bytes;
    if (indexOf(b, ascii("%PDF"), 0, 1024) < 0) throw new Error("this isn't a PDF file");
    const streams: number[] = [];
    for (const [n, pos] of scanObjects(b)) {
      this.at.set(n, pos);
      if (indexOf(b, OBJSTM, pos, pos + 400) >= 0) streams.push(n);
    }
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
    if (trailer?.has("Encrypt")) throw new Error("this PDF is encrypted, so it can't be read");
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
    if (!isDict(root)) throw new Error("this PDF has no page catalogue");
    return root;
  }

  /** `o` with references followed. */
  get(o: Obj | undefined): Obj {
    if (o === undefined) return null;
    if (!(o instanceof Ref)) return o;
    const hit = this.cache.get(o.num);
    if (hit !== undefined) return hit;
    this.cache.set(o.num, null);
    let v: Obj = null;
    const pos = this.at.get(o.num);
    if (pos !== undefined) v = this.parseAt(pos);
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

  /** A stream's data with its filters undone; image filters throw UnsupportedFilter, except a JPEG left last. */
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

function glyphChar(name: string): string | null {
  if (name.length === 1) return name;
  const greek = GREEK_NAMES.indexOf(name.toLowerCase());
  if (greek >= 0) return name === name.toLowerCase() ? GREEK_LOWER[greek] : GREEK_UPPER[greek];
  const g = GLYPHS[name];
  if (g) return g;
  const uni = /^uni([0-9A-Fa-f]{4,6})$/.exec(name) ?? /^u([0-9A-Fa-f]{4,6})$/.exec(name);
  if (uni) return String.fromCodePoint(parseInt(uni[1], 16));
  return null;
}

/** A WinAnsi character, the encoding a simple font without its own falls back on here. */
function winAnsi(code: number): string {
  if (code >= 128 && code < 160) return WIN_ANSI_HIGH[code - 128];
  return String.fromCharCode(code);
}

interface Font {
  /** codes are 2 bytes (a composite font) */
  readonly twoByte: boolean;
  /** a code's advance in text space units (1/1000 em scaled by the font matrix) */
  width(code: number): number;
  text(code: number): string;
}

/** A ToUnicode CMap's code-to-text map. */
function readCMap(data: Uint8Array): Map<number, string> {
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
        const z = Math.min(value(hi), a + 0xffff);
        if (dst instanceof Uint8Array) {
          const base = utf16(dst);
          const last = base.charCodeAt(base.length - 1);
          for (let c = a; c <= z; c++) map.set(c, base.slice(0, -1) + String.fromCharCode(last + (c - a)));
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

async function loadFont(r: Reader, font: Dict): Promise<Font> {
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
      twoByte: true,
      width: (code) => widths.get(code) ?? dw,
      // without a character map the codes are glyph numbers, which say nothing
      text: (code) => toUnicode?.get(code) ?? "",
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
  const names = encodingNames(r, r.get(font.get("Encoding")), face?.family ?? null, subtype === "TrueType" ? "WinAnsiEncoding" : "StandardEncoding");
  const chars: string[] = names.map((n) => (n === null ? "" : (WIN_NAME_CHARS.get(n) ?? glyphChar(n) ?? "")));
  const avg = widths.length ? widths.reduce((s, v) => s + v, 0) / widths.length : 500;
  // without /Widths, a standard font takes its Core 14 widths by glyph name (Courier is 600 throughout)
  const table = face && face.family !== "Courier" ? standardWidthTable(face.key) : null;
  const standard = widths.length === 0 ? face : null;
  return {
    twoByte: false,
    width: (code) => {
      if (standard) {
        const v = standard.family === "Courier" ? 600 : (table?.get(names[code] ?? "") ?? 0);
        return v * k;
      }
      const i = code - first;
      const v = i >= 0 && i < widths.length ? widths[i] : missing || avg;
      return v * k;
    },
    text: (code) => toUnicode?.get(code) ?? chars[code] ?? "",
  };
}

/** The Core 14 face a font's BaseFont names, by family and style (a subset tag is ignored); null for any other font. */
function standardFace(base: string | null): { family: string; key: string } | null {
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
function standardWidthTable(key: string): Map<string, number> {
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
function encodingNames(r: Reader, enc: Obj, family: string | null, fallback: BaseEncoding): (string | null)[] {
  const named = (n: string | null): BaseEncoding | null => {
    if (n === "StandardEncoding" || n === "MacExpertEncoding") return "StandardEncoding";
    if (n === "MacRomanEncoding" || n === "WinAnsiEncoding") return n;
    return null;
  };
  let base: BaseEncoding | null = named(nameOf(enc));
  if (!base && isDict(enc)) base = named(nameOf(r.get(enc.get("BaseEncoding"))));
  if (!base) base = family === "Symbol" ? "SymbolEncoding" : family === "ZapfDingbats" ? "ZapfDingbatsEncoding" : fallback;
  const table = STANDARD_ENCODINGS[base].join(" ").split(" ");
  const names: (string | null)[] = Array.from({ length: 256 }, (_, c) => (table[c] === "-" || table[c] === undefined ? null : table[c]));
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

/** WinAnsi's glyph names with their characters, so a name in any standard encoding finds its text. */
const WIN_NAME_CHARS = new Map<string, string>();
STANDARD_ENCODINGS.WinAnsiEncoding.join(" ")
  .split(" ")
  .forEach((n, c) => {
    if (n !== "-") WIN_NAME_CHARS.set(n, winAnsi(c));
  });

// ---- pictures ------------------------------------------------------------------------------

/** an image's pixels, one byte each, such as a soft mask */
interface Plane {
  width: number;
  height: number;
  bytes: Uint8Array;
}

/** an image's colours: 1 or 3 channels a sample, or, when indexed, a palette of `channels` a colour each */
interface ImageSpace {
  channels: 1 | 3;
  lookup: { hival: number; table: Uint8Array } | null;
}

/** An image's colour space as the picture reader takes it; null for one it doesn't (CMYK, Lab, separations, patterns). */
function imageSpace(r: Reader, o: Obj | undefined, res: Dict | null): ImageSpace | null {
  const v = r.get(o);
  const name = nameOf(v);
  if (name === "DeviceGray" || name === "G" || name === "CalGray") return { channels: 1, lookup: null };
  if (name === "DeviceRGB" || name === "RGB" || name === "CalRGB") return { channels: 3, lookup: null };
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
      if (n === 1) return { channels: 1, lookup: null };
      return n === 3 ? { channels: 3, lookup: null } : null;
    }
    case "CalRGB":
      return { channels: 3, lookup: null };
    case "CalGray":
      return { channels: 1, lookup: null };
    case "Indexed":
    case "I": {
      const base = imageSpace(r, v[1], null);
      const table = r.get(v[3]);
      if (!base || base.lookup || !(table instanceof Uint8Array)) return null;
      return { channels: base.channels, lookup: { hival: num(r.get(v[2])), table } };
    }
    default:
      return null;
  }
}

/** Whether a filter's name is the JPEG one. */
const isJpeg = (name: string | undefined): boolean => name === "DCTDecode" || name === "DCT";

const PNG_SIGNATURE = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10);

/** zlib data (RFC 1950) of `data`, by the browser's or Node's deflate stream. */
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
async function pngOf(px: Uint8Array, width: number, height: number, alpha: boolean): Promise<Uint8Array> {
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
function mul(m: M6, n: M6): M6 {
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

interface ColorSpace {
  /** components a colour takes */
  readonly n: number;
  /** the colour it starts with when chosen: black, or full tint */
  readonly initial: readonly number[];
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

// ---- clipping, dashes, colour and layers --------------------------------------------------

const boxMeet = (a: BBox, b: BBox): BBox => ({ x0: Math.max(a.x0, b.x0), y0: Math.max(a.y0, b.y0), x1: Math.min(a.x1, b.x1), y1: Math.min(a.y1, b.y1) });
const boxEmpty = (b: BBox): boolean => !(b.x1 > b.x0 && b.y1 > b.y0);
const inBox = (p: Pt, b: BBox): boolean => p.x >= b.x0 && p.x <= b.x1 && p.y >= b.y0 && p.y <= b.y1;
const sameAt = (a: Pt, b: Pt): boolean => Math.abs(a.x - b.x) < 1e-6 && Math.abs(a.y - b.y) < 1e-6;

/** The points without repeats in a row, and without the closing point that repeats the first. */
function uniquePoints(points: readonly Pt[]): Pt[] {
  const out: Pt[] = [];
  for (const p of points) if (!out.length || !sameAt(out[out.length - 1], p)) out.push(p);
  if (out.length > 1 && sameAt(out[0], out[out.length - 1])) out.pop();
  return out;
}

/** The rectangle a clip path is when it is one axis-aligned rectangle; null for anything else. */
function rectOf(subs: readonly PdfSubpath[]): BBox | null {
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
function cutPolygon(pts: readonly Pt[], r: BBox): Pt[] {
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
function cutSegment(a: Pt, b: Pt, r: BBox): [Pt, Pt] | null {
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
function cutPolyline(pts: readonly Pt[], closed: boolean, r: BBox): Pt[][] {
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
function clipSubpaths(subs: readonly PdfSubpath[], r: BBox, filled: boolean): PdfSubpath[] {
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
 * A PDF dash array (user units, a dash then a gap, repeated when its length is odd) as a line type in
 * points: a dash positive, a gap negative, a dot 0, as the DXF reader gives them. Empty when solid.
 */
function lineDashes(pattern: readonly number[], k: number): number[] {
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
 * CIE L*a*b* to sRGB, 0 to 1. The values are relative to the file's white point and scaled onto
 * D65, the sRGB white, so a file's white comes out white (a von Kries scaling, not a Bradford
 * adaptation of the chromaticities).
 */
function labColor(l: number, a: number, b: number): PdfColor {
  const fy = (l + 16) / 116;
  const fx = fy + a / 500;
  const fz = fy - b / 200;
  const inv = (t: number): number => (t > 6 / 29 ? t * t * t : (108 / 841) * (t - 4 / 29));
  const X = inv(fx) * 0.95047;
  const Y = inv(fy);
  const Z = inv(fz) * 1.08883;
  const gamma = (c: number): number => {
    const v = Math.max(0, Math.min(1, c));
    return v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
  };
  return {
    r: gamma(3.2406 * X - 1.5372 * Y - 0.4986 * Z),
    g: gamma(-0.9689 * X + 1.8758 * Y + 0.0415 * Z),
    b: gamma(0.0557 * X - 0.204 * Y + 1.057 * Z),
  };
}

/** A PDF text string as text: UTF-16BE behind a byte order mark, else Latin-1. */
function textOf(o: Obj | undefined): string | undefined {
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
function refsIn(r: Reader, o: Obj | undefined): number[] {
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
function optionalContent(r: Reader, root: Dict): OptionalContent {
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
interface Clip {
  rect: BBox | null;
  shaped: boolean;
}

interface GState {
  ctm: M6;
  strokeSpace: ColorSpace;
  fillSpace: ColorSpace;
  stroke: PdfColor | null;
  fill: PdfColor | null;
  lineWidth: number;
  /** the dash array in user units (the PDF's `d`), empty when solid */
  dash: readonly number[];
  cap: number;
  join: number;
  miter: number;
  clip: Clip;
  font: Font | null;
  size: number;
  charSpace: number;
  wordSpace: number;
  hScale: number;
  leading: number;
  rise: number;
  render: number;
}

/** The graphics state a page or an annotation starts with, under `ctm`: black, solid and unclipped. */
function startState(ctm: M6): GState {
  return {
    ctm,
    strokeSpace: DEVICE_GRAY,
    fillSpace: DEVICE_GRAY,
    stroke: gray(0),
    fill: gray(0),
    lineWidth: 1,
    dash: [],
    cap: 0,
    join: 0,
    miter: 10,
    clip: { rect: null, shaped: false },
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
}

class Painter {
  readonly paths: PdfPath[] = [];
  readonly texts: PdfText[] = [];
  readonly pictures: PdfPicture[] = [];
  readonly skipped: Record<string, number> = {};
  private readonly fonts = new Map<Dict, Promise<Font>>();
  private run: Run | null = null;
  /** the marked-content entries open now (BMC, BDC, and XObjects with /OC); a hidden one hides what is inside */
  private readonly marks: { hidden: boolean; name?: string }[] = [];
  /** set when a painted thing was under a clip that is not a rectangle, which is not applied */
  shapedClip = false;
  /** how many gradients were painted as their middle colour */
  flatGradients = 0;

  constructor(
    private readonly r: Reader,
    private readonly oc: OptionalContent = NO_CONTENT,
  ) {}

  /** Whether what is drawn now is shown: no open entry hides it. */
  private shown(): boolean {
    return !this.marks.some((m) => m.hidden);
  }

  /** The name of the innermost open group that has one, the PDF layer what is drawn now belongs to. */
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
   * The middle colour of an axial (type 2) or radial (type 3) shading whose function is one or more
   * type 2 (exponential) functions: each function at the middle of its domain. Null for anything else.
   */
  private midColour(sh: Dict, res: Dict | null): PdfColor | null {
    const r = this.r;
    const type = num(r.get(sh.get("ShadingType")));
    if (type !== 2 && type !== 3) return null;
    const fo = r.get(sh.get("Function"));
    const fns: Obj[] = Array.isArray(fo) ? fo : [fo];
    if (fns.length === 0) return null;
    const values: number[] = [];
    for (const raw of fns) {
      const f = r.get(raw);
      if (!isDict(f) || num(r.get(f.get("FunctionType"))) !== 2) return null;
      const domain = r.get(f.get("Domain"));
      const d0 = Array.isArray(domain) ? num(r.get(domain[0]), 0) : 0;
      const d1 = Array.isArray(domain) ? num(r.get(domain[1]), 1) : 1;
      const c0 = r.get(f.get("C0"));
      const c1 = r.get(f.get("C1"));
      const a = Array.isArray(c0) ? c0.map((v) => num(r.get(v))) : [0];
      const b = Array.isArray(c1) ? c1.map((v) => num(r.get(v))) : [1];
      const x = (d0 + d1) / 2;
      const t = Math.pow(x, num(r.get(f.get("N")), 1));
      // one function gives every colour component; several give one each
      const outs = fns.length === 1 ? a.map((v, i) => v + t * ((b[i] ?? 1) - v)) : [a[0] + t * ((b[0] ?? 1) - a[0])];
      values.push(...outs);
    }
    const cs = this.colorSpace(sh.get("ColorSpace") ?? null, res);
    if (values.length !== cs.n) return null;
    return cs.rgb(values);
  }

  skip(kind: string, n = 1): void {
    this.skipped[kind] = (this.skipped[kind] ?? 0) + n;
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
   * An Image XObject painted under `ctm`, kept as a picture when its edges run along the page's
   * axes and it is in a format read here. A mirrored picture's pixels are turned to match, except a
   * JPEG's, which can't be, so it is left out.
   */
  private async picture(s: Stream, ctm: M6, res: Dict | null, clip: Clip): Promise<void> {
    const r = this.r;
    const [a, b, c, d] = ctm;
    if (Math.abs(b) > 1e-6 || Math.abs(c) > 1e-6) {
      this.skip("turned pictures");
      return;
    }
    // a picture with no width or height on the page has nothing to show
    if (Math.abs(a) < 1e-9 || Math.abs(d) < 1e-9) return;
    const width = num(r.get(s.dict.get("Width")));
    const height = num(r.get(s.dict.get("Height")));
    if (!(width >= 1 && height >= 1)) {
      this.skip("unreadable streams");
      return;
    }
    if (width * height > MAX_PICTURE_PIXELS) {
      this.skip("pictures too large");
      return;
    }
    const jpeg = isJpeg(r.filtersOf(s).at(-1));
    const flipX = a < 0;
    const flipY = d < 0;
    if (jpeg && (flipX || flipY)) {
      this.skip("flipped pictures");
      return;
    }
    const bpc = num(r.get(s.dict.get("BitsPerComponent")), 8);
    const space = imageSpace(r, s.dict.get("ColorSpace"), res);
    // the samples are taken as they are, so the Decode array must be the default one
    const dec = r.get(s.dict.get("Decode"));
    const top = space?.lookup ? (1 << bpc) - 1 : 1;
    const plain = !Array.isArray(dec) || dec.every((v, i) => num(r.get(v)) === (i % 2 ? top : 0));
    const mask = r.get(s.dict.get("Mask")) !== null || r.get(s.dict.get("ImageMask")) === true;
    const comps = space ? (space.lookup ? 1 : space.channels) : 0;
    const bitsOk = jpeg ? bpc === 8 && !space?.lookup : comps === 1 ? [1, 2, 4, 8].includes(bpc) : bpc === 8;
    if (!space || mask || !plain || !bitsOk) {
      this.skip("pictures in other formats");
      return;
    }
    // the box it fills: the unit square's corners (0, 0) and (1, 1) on the page
    const p = apply(ctm, 0, 0);
    const q = apply(ctm, 1, 1);
    let box: BBox = { x0: Math.min(p.x, q.x), y0: Math.min(p.y, q.y), x1: Math.max(p.x, q.x), y1: Math.max(p.y, q.y) };
    // the part of the box a clip lets through; a picture the clip hides is not read
    const vis = clip.rect ? boxMeet(box, clip.rect) : box;
    if (boxEmpty(vis)) return;
    const partly = vis.x0 > box.x0 + 1e-6 || vis.y0 > box.y0 + 1e-6 || vis.x1 < box.x1 - 1e-6 || vis.y1 < box.y1 - 1e-6;
    // a JPEG can't be cut here, so a JPEG a clip crosses is left out and counted
    if (partly && jpeg) {
      this.skip("pictures partly clipped");
      return;
    }
    let data: Uint8Array;
    try {
      data = await r.decode(s);
    } catch (err) {
      this.skip(err instanceof UnsupportedFilter ? "pictures in other formats" : "unreadable streams");
      return;
    }
    let alpha: Plane | null = null;
    const sm = r.get(s.dict.get("SMask"));
    if (sm instanceof Stream) {
      alpha = await this.gray(sm);
      if (!alpha) {
        this.skip("pictures in other formats");
        return;
      }
    }
    if (jpeg) {
      if (data[0] !== 0xff || data[1] !== 0xd8) {
        this.skip("unreadable streams");
        return;
      }
      this.pictures.push({ ...box, mime: "image/jpeg", bytes: data, width, height, alpha: alpha ?? undefined, over: this.paths.length, layer: this.layerNow() });
      return;
    }
    const rowBytes = Math.ceil((width * comps * bpc) / 8);
    if (data.length < rowBytes * height) {
      this.skip("unreadable streams");
      return;
    }
    const sample = (row: number, i: number): number => {
      if (bpc === 8) return data[row * rowBytes + i];
      const bit = i * bpc;
      return (data[row * rowBytes + (bit >> 3)] >> (8 - bpc - (bit & 7))) & ((1 << bpc) - 1);
    };
    // the colour of each gray level or palette index, as three bytes
    const levels = 1 << bpc;
    const lut = new Uint8Array(levels * 3);
    for (let v = 0; v < levels; v++) {
      const at = space.lookup ? Math.min(v, space.lookup.hival) * space.channels : 0;
      for (let k = 0; k < 3; k++) {
        lut[v * 3 + k] = space.lookup ? (space.lookup.table[at + (space.channels === 3 ? k : 0)] ?? 0) : Math.round((v * 255) / (levels - 1));
      }
    }
    // RGBA pixels, top row first: a mirrored picture reads its rows and columns backwards
    const px = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) {
      const row = flipY ? height - 1 - y : y;
      for (let x = 0; x < width; x++) {
        const col = flipX ? width - 1 - x : x;
        const o = (y * width + x) * 4;
        if (comps === 3) {
          px[o] = sample(row, col * 3);
          px[o + 1] = sample(row, col * 3 + 1);
          px[o + 2] = sample(row, col * 3 + 2);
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
        } else px[o + 3] = 255;
      }
    }
    // cut to the clip: pixel column j lies at the box's left plus j of its width, row j at its top less j of its height
    let pixels = px;
    let outW = width;
    let outH = height;
    if (partly) {
      const bw = box.x1 - box.x0;
      const bh = box.y1 - box.y0;
      const jx0 = Math.max(0, Math.floor(((vis.x0 - box.x0) / bw) * width + 1e-9));
      const jx1 = Math.min(width, Math.ceil(((vis.x1 - box.x0) / bw) * width - 1e-9));
      const jy0 = Math.max(0, Math.floor(((box.y1 - vis.y1) / bh) * height + 1e-9));
      const jy1 = Math.min(height, Math.ceil(((box.y1 - vis.y0) / bh) * height - 1e-9));
      outW = jx1 - jx0;
      outH = jy1 - jy0;
      if (outW < 1 || outH < 1) return;
      pixels = new Uint8Array(outW * outH * 4);
      for (let y = 0; y < outH; y++) pixels.set(px.subarray(((jy0 + y) * width + jx0) * 4, ((jy0 + y) * width + jx1) * 4), y * outW * 4);
      box = { x0: box.x0 + (jx0 / width) * bw, x1: box.x0 + (jx1 / width) * bw, y1: box.y1 - (jy0 / height) * bh, y0: box.y1 - (jy1 / height) * bh };
    }
    this.pictures.push({ ...box, mime: "image/png", bytes: await pngOf(pixels, outW, outH, alpha !== null), width: outW, height: outH, over: this.paths.length, layer: this.layerNow() });
  }

  /** An 8-bit gray image's pixels, such as a soft mask; null when they can't be read. */
  private async gray(s: Stream): Promise<Plane | null> {
    const r = this.r;
    const width = num(r.get(s.dict.get("Width")));
    const height = num(r.get(s.dict.get("Height")));
    if (!(width >= 1 && height >= 1) || width * height > MAX_PICTURE_PIXELS) return null;
    if (num(r.get(s.dict.get("BitsPerComponent")), 8) !== 8 || isJpeg(r.filtersOf(s).at(-1))) return null;
    try {
      const bytes = await r.decode(s);
      return bytes.length >= width * height ? { width, height, bytes: bytes.subarray(0, width * height) } : null;
    } catch {
      return null;
    }
  }

  private colorSpace(o: Obj, res: Dict | null): ColorSpace {
    const r = this.r;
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
      if (nameOf(v)) return this.colorSpace(v, null);
    }
    if (!Array.isArray(v) || v.length === 0) return DEVICE_GRAY;
    const family = nameOf(r.get(v[0]));
    switch (family) {
      case "ICCBased": {
        const s = r.get(v[1]);
        const comps = s instanceof Stream ? num(r.get(s.dict.get("N")), 3) : 3;
        return comps === 1 ? DEVICE_GRAY : comps === 4 ? DEVICE_CMYK : DEVICE_RGB;
      }
      case "CalRGB":
        return DEVICE_RGB;
      case "Lab": {
        // the components are L* (0 to 100), a* and b* (within /Range, which is [-100 100 -100 100] by default)
        const dict = r.get(v[1]);
        const range = isDict(dict) ? r.get(dict.get("Range")) : null;
        const rg = Array.isArray(range) && range.length === 4 ? range.map((x) => num(r.get(x))) : [-100, 100, -100, 100];
        const clampTo = (x: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, x));
        return {
          n: 3,
          initial: [0, 0, 0],
          rgb: (c) => labColor(clampTo(c[0] ?? 0, 0, 100), clampTo(c[1] ?? 0, rg[0], rg[1]), clampTo(c[2] ?? 0, rg[2], rg[3])),
        };
      }
      case "CalGray":
        return DEVICE_GRAY;
      case "Indexed":
      case "I": {
        const base = this.colorSpace(v[1] ?? null, res);
        const hival = num(r.get(v[2]));
        const lookup = r.get(v[3]);
        const table = lookup instanceof Uint8Array ? lookup : null;
        return {
          n: 1,
          initial: [0],
          rgb: (c) => {
            const i = Math.max(0, Math.min(hival, Math.round(c[0] ?? 0)));
            if (!table) return gray(0);
            return base.rgb(Array.from({ length: base.n }, (_, k) => (table[i * base.n + k] ?? 0) / 255));
          },
        };
      }
      case "Separation":
      case "DeviceN": {
        // the tint transform is a function openvwx doesn't run: full tint prints black
        const names = r.get(v[1]);
        const comps = family === "DeviceN" && Array.isArray(names) ? names.length : 1;
        return { n: comps, initial: Array.from({ length: comps }, () => 1), rgb: (c) => gray(1 - clamp01(Math.max(...c.slice(0, comps), 0))) };
      }
      case "Pattern":
        return PATTERN;
      default:
        return DEVICE_GRAY;
    }
  }

  /**
   * Draws the page's annotations from their normal appearance streams (/AP /N, or the state /AS picks
   * from a dictionary of them). Each appearance's box, under its /Matrix, is fitted to the annotation's
   * /Rect. Hidden annotations (/F bit 2) are skipped, and so are those with no appearance.
   */
  async annotations(list: Obj, base: M6, res: Dict | null): Promise<void> {
    const r = this.r;
    const annots = r.get(list);
    if (!Array.isArray(annots)) return;
    for (const raw of annots) {
      const a = r.get(raw);
      if (!isDict(a) || (num(r.get(a.get("F"))) & 2) !== 0) continue;
      const rect = r.get(a.get("Rect"));
      if (!Array.isArray(rect) || rect.length < 4) continue;
      const [x0, y0, x1, y1] = rect.slice(0, 4).map((v) => num(r.get(v)));
      const ap = r.get(a.get("AP"));
      if (!isDict(ap)) continue;
      let n = r.get(ap.get("N"));
      if (isDict(n)) n = r.get(n.get(nameOf(r.get(a.get("AS"))) ?? ""));
      if (!(n instanceof Stream)) continue;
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
    const paint = (stroke: boolean, fill: boolean, closeFirst: boolean): void => {
      if (closeFirst) close();
      const kept = subpaths.filter((s) => s.points.length >= 2);
      if (kept.length > 0 && (stroke || fill) && this.shown()) {
        const k = Math.sqrt(Math.abs(st.ctm[0] * st.ctm[3] - st.ctm[1] * st.ctm[2]));
        if (st.clip.shaped) this.shapedClip = true;
        const inside = st.clip.rect ? clipSubpaths(kept, st.clip.rect, fill) : kept;
        if (inside.length > 0) {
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
      }
      // a W or W* before this painting operator sets the clip from the path just painted
      if (pendingClip) {
        pendingClip = false;
        const rect = rectOf(kept);
        if (rect) st.clip = { rect: st.clip.rect ? boxMeet(st.clip.rect, rect) : rect, shaped: st.clip.shaped };
        else st.clip = { rect: st.clip.rect, shaped: true };
      }
      subpaths = [];
      cur = null;
    };

    /** Shows a string: its characters as text, its advance moving the text matrix. */
    const show = (s: Uint8Array, out: string[]): void => {
      const f = st.font;
      if (!f) return;
      const step = f.twoByte ? 2 : 1;
      for (let i = 0; i + step <= s.length; i += step) {
        const code = f.twoByte ? (s[i] << 8) | s[i + 1] : s[i];
        const ch = f.text(code);
        out.push(ch);
        const w0 = f.width(code) / 1000;
        const space = !f.twoByte && code === 32 ? st.wordSpace : 0;
        const tx = (w0 * st.size + st.charSpace + space) * (st.hScale / 100);
        tm = mul([1, 0, 0, 1, tx, 0], tm);
      }
    };
    /** Starts a text run where the text matrix is now; `body` shows its strings. */
    const text = (body: (out: string[]) => void): void => {
      const trm = (): M6 => mul(mul([st.size * (st.hScale / 100), 0, 0, st.size, 0, st.rise], tm), st.ctm);
      const m0 = trm();
      const out: string[] = [];
      body(out);
      const m1 = trm();
      // invisible text (OCR layers) and text with no font draw nothing
      if (st.render === 3 || st.render === 7 || !st.font) return;
      const str = out.join("").replace(/[\u0000-\u001f\u007f]/g, "");
      if (!str.trim()) {
        // characters with no text behind them (a font without a character map)
        if (out.length > 0 && out.every((c) => c === "")) this.skip("unreadable text");
        if (this.run) this.run.end = apply(m1, 0, 0);
        return;
      }
      const start = apply(m0, 0, 0);
      const end = apply(m1, 0, 0);
      // text is not cut into glyphs: it is kept when its run starts or ends inside the clip
      if (!this.shown() || (st.clip.rect && !inBox(start, st.clip.rect) && !inBox(end, st.clip.rect))) {
        this.run = null;
        return;
      }
      if (st.clip.shaped) this.shapedClip = true;
      const size = Math.hypot(m0[2], m0[3]);
      const angle = (Math.atan2(m0[1], m0[0]) * 180) / Math.PI;
      const color = (st.render === 1 || st.render === 5 ? st.stroke : st.fill) ?? gray(0);
      const last = this.run;
      if (last && Math.abs(last.text.angle - angle) < 0.5 && Math.abs(last.text.size - size) <= size * 0.02 && sameColor(last.text.color, color)) {
        const u = { x: Math.cos((angle * Math.PI) / 180), y: Math.sin((angle * Math.PI) / 180) };
        const dx = start.x - last.end.x;
        const dy = start.y - last.end.y;
        const along = dx * u.x + dy * u.y;
        const across = -dx * u.y + dy * u.x;
        if (Math.abs(across) < size * 0.2 && along > -size * 0.3 && along < size * 1.5) {
          const gap = along > size * 0.2 && !last.text.text.endsWith(" ") && !str.startsWith(" ");
          last.text.text += (gap ? " " : "") + str;
          last.end = end;
          return;
        }
      }
      const t: PdfText = { at: start, angle, size, text: str, color, layer: this.layerNow() };
      this.texts.push(t);
      this.run = { text: t, end };
    };

    for (;;) {
      const t = lex.object();
      if (t === undefined) break;
      if (!(t instanceof Op)) {
        ops.push(t);
        continue;
      }
      const op = t.v;
      try {
        switch (op) {
          case "q":
            stack.push({ ...st });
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
            if (target !== undefined && target !== null) {
              const s = this.ocState(target);
              this.marks.push({ hidden: !s.on, name: s.name });
            } else this.marks.push({ hidden: false });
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
            paint(true, false, false);
            break;
          case "s":
            paint(true, false, true);
            break;
          case "f":
          case "F":
          case "f*":
            paint(false, true, false);
            break;
          case "B":
          case "B*":
            paint(true, true, false);
            break;
          case "b":
          case "b*":
            paint(true, true, true);
            break;
          case "n":
            paint(false, false, false);
            break;
          case "CS":
            st.strokeSpace = this.colorSpace(ops[0] ?? null, res);
            st.stroke = st.strokeSpace.rgb(st.strokeSpace.initial);
            break;
          case "cs":
            st.fillSpace = this.colorSpace(ops[0] ?? null, res);
            st.fill = st.fillSpace.rgb(st.fillSpace.initial);
            break;
          case "SC":
          case "SCN":
            st.stroke = st.strokeSpace.rgb(ops.filter((o): o is number => typeof o === "number"));
            break;
          case "sc":
          case "scn":
            st.fill = st.fillSpace.rgb(ops.filter((o): o is number => typeof o === "number"));
            break;
          case "G":
            st.strokeSpace = DEVICE_GRAY;
            st.stroke = DEVICE_GRAY.rgb([at(0)]);
            break;
          case "g":
            st.fillSpace = DEVICE_GRAY;
            st.fill = DEVICE_GRAY.rgb([at(0)]);
            break;
          case "RG":
            st.strokeSpace = DEVICE_RGB;
            st.stroke = DEVICE_RGB.rgb([at(0), at(1), at(2)]);
            break;
          case "rg":
            st.fillSpace = DEVICE_RGB;
            st.fill = DEVICE_RGB.rgb([at(0), at(1), at(2)]);
            break;
          case "K":
            st.strokeSpace = DEVICE_CMYK;
            st.stroke = DEVICE_CMYK.rgb([at(0), at(1), at(2), at(3)]);
            break;
          case "k":
            st.fillSpace = DEVICE_CMYK;
            st.fill = DEVICE_CMYK.rgb([at(0), at(1), at(2), at(3)]);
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
              text((out) => show(s, out));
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
            if (s instanceof Uint8Array) text((out) => show(s, out));
            break;
          }
          case "TJ": {
            const arr = ops[0];
            if (!Array.isArray(arr)) break;
            text((out) => {
              for (const e of arr) {
                if (e instanceof Uint8Array) show(e, out);
                else if (typeof e === "number") {
                  const tx = (-e / 1000) * st.size * (st.hScale / 100);
                  tm = mul([1, 0, 0, 1, tx, 0], tm);
                  // a kern of a quarter em or more reads as a space
                  if (e < -250) out.push(" ");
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
              await this.picture(x, st.ctm, res, st.clip).catch(() => this.skip("unreadable streams"));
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
            await this.draw(body, isDict(fr) ? fr : res, { ...st, ctm: mul(m, st.ctm) }, depth + 1);
            this.marks.length = mark;
            this.run = null;
            break;
          }
          case "sh": {
            const shs = res ? r.get(res.get("Shading")) : null;
            const sh = isDict(shs) ? r.get(shs.get(nameOf(ops[0]) ?? "")) : null;
            if (!this.shown()) break;
            // a gradient can't be returned, so it is painted as its middle colour over the clip rectangle
            const mid = isDict(sh) ? this.midColour(sh, res) : null;
            if (!mid || !st.clip.rect || st.clip.shaped) {
              this.skip("shadings");
              break;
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
            break;
          }
          case "BI": {
            // an inline picture: its data runs from ID to EI
            const b = lex.b;
            let i = lex.pos;
            while (i < b.length - 1 && !(b[i] === 73 && b[i + 1] === 68 && SPACE[b[i - 1]] && SPACE[b[i + 2]])) i++;
            i += 3;
            while (i < b.length - 1 && !(b[i] === 69 && b[i + 1] === 73 && SPACE[b[i - 1]] && (i + 2 >= b.length || SPACE[b[i + 2]]))) i++;
            lex.pos = i + 2;
            this.skip("inline pictures");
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

const sameColor = (a: PdfColor, b: PdfColor): boolean => Math.abs(a.r - b.r) < 1e-3 && Math.abs(a.g - b.g) < 1e-3 && Math.abs(a.b - b.b) < 1e-3;

/** The page's box in default user space: the crop box within the media box. */
function pageBox(r: Reader, media: Obj, crop: Obj): BBox {
  const box = (o: Obj): BBox | null => {
    const v = r.get(o);
    if (!Array.isArray(v) || v.length < 4) return null;
    const [a, b, c, d] = v.map((x) => num(r.get(x)));
    return { x0: Math.min(a, c), y0: Math.min(b, d), x1: Math.max(a, c), y1: Math.max(b, d) };
  };
  const m = box(media) ?? { x0: 0, y0: 0, x1: 612, y1: 792 };
  const c = box(crop);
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

/** Opens a PDF file's bytes; throws when it can't be read. */
export async function openPdf(bytes: Uint8Array): Promise<PdfFile> {
  const r = new Reader(bytes);
  const root = await r.open();
  const pages = listPages(r, root);
  if (pages.length === 0) throw new Error("this PDF has no pages");
  const oc = optionalContent(r, root);
  return {
    pages: pages.length,
    page: async (n) => {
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
      const painter = new Painter(r, oc);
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
      await painter.annotations(p.dict.get("Annots") ?? null, base, resources);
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
      if (painter.flatGradients > 0) notes.push(`${painter.flatGradients} gradient${painter.flatGradients === 1 ? " is" : "s are"} drawn as the middle colour of the gradient.`);
      return { width, height, paths, texts, pictures, skipped: painter.skipped, layers, notes };
    },
  };
}
