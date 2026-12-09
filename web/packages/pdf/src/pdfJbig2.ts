// JBIG2 decoding for the PDF filter JBIG2Decode (ISO 32000-1 section 7.4.7). A PDF holds the embedded form of
// JBIG2 (ITU-T T.88 Annex D.3): segments with no file header, the page's own segments in the stream, and the
// shared ones (symbol dictionaries, patterns) in the /JBIG2Globals stream, which are read first. The segment
// header, the page information, end-of-stripe and end-of-page segments, the MQ arithmetic decoder (T.88 Annex
// E), the generic region with templates 0 to 3, TPGDON and the adaptive pixels (6.2), the MMR generic region
// (6.2 with MMR set, decoded by pdfFax.ts as T.6), the symbol dictionary and the arithmetic text region with
// the integer decoders of Annex A follow T.88 section by section. The Huffman-coded symbol dictionaries and
// text regions follow Annex B (the standard tables B.1 to B.15 and custom tables from segment 53, B.2), the
// pattern dictionaries and the arithmetic halftone regions follow 6.6 and 6.7 with the skip grid (6.6.5.1).
// pdf.js's src/core/jbig2.js (Apache-2.0) was read for the order of the context bits and the MQ tables; this
// file is written here.
//
// Not decoded yet: the typical prediction in a refinement region (TPGRON, 6.3.5.6; its pixels differ from
// poppler's), Huffman symbol dictionaries that aggregate symbols with refinement (6.5.8.2.2 with SDHUFF), and
// MMR-coded halftone and pattern planes (their lengths come from pdfFax.ts, which does not report bytes used).
// A segment of a type not decoded is skipped by its data length, the page keeps what decoded, and its type is
// returned in `skipped` so the caller can count it. Bad data gives what decoded before it. Only a stream from
// which nothing decoded is an error.

import { NO_WASM } from "@rodeo.build/format";
import { ccittFax, faxParms } from "./pdfFax.ts";
import { BitReader, DataError, HuffTable, parseCustomTable, standardTable, valueTable } from "./pdfJbig2Huffman.ts";
import { wasm } from "./wasm.ts";

/** One pixel per byte, 1 for black (JBIG2's sense). */
export interface Bitmap {
  width: number;
  height: number;
  px: Uint8Array;
}

/** What a JBIG2 stream gave: the packed rows, and the segments that were seen and skipped, by type. */
export interface Jbig2Detail {
  /** the packed 1-bit rows, MSB first, each padded to a byte, in PDF's sense (0 is black, as DeviceGray draws it) */
  bits: Uint8Array;
  /** how many segments of each type were in the stream (both streams) */
  seen: Record<number, number>;
  /** how many segments of each type were skipped (not decoded), by type */
  skipped: Record<number, number>;
  /** how many segments failed on damaged data, after which decoding went on with the next segment */
  damaged: number;
  /** the number of segments decoded (regions and dictionaries) */
  decoded: number;
  /** true when a page's height was unknown (0xffffffff) and the picture's height was used */
  unknownHeight: boolean;
  /** how many end-of-stripe segments the page had */
  endOfStripes: number;
  /** how many generic regions had an unknown data length (the end marker found in the data) */
  unknownLengthRegions: number;
}

/** Thrown for a segment whose data cannot be decoded; the segment is then counted as damaged. */
class Jbig2Error extends DataError {}

const u32 = (d: Uint8Array, p: number): number => ((d[p] << 24) | (d[p + 1] << 16) | (d[p + 2] << 8) | d[p + 3]) >>> 0;
const u16 = (d: Uint8Array, p: number): number => (d[p] << 8) | d[p + 1];

// The MQ arithmetic decoder's probability table (T.88 Table E.1): Qe, the next index on an MPS and on an LPS,
// and whether an LPS switches the sense of the MPS.
export const QE = [
  0x5601, 0x3401, 0x1801, 0x0ac1, 0x0521, 0x0221, 0x5601, 0x5401, 0x4801, 0x3801, 0x3001, 0x2401, 0x1c01, 0x1601, 0x5601,
  0x5401, 0x5101, 0x4801, 0x3801, 0x3401, 0x3001, 0x2801, 0x2401, 0x2201, 0x1c01, 0x1801, 0x1601, 0x1401, 0x1201, 0x1101,
  0x0ac1, 0x09c1, 0x08a1, 0x0521, 0x0441, 0x02a1, 0x0221, 0x0141, 0x0111, 0x0085, 0x0049, 0x0025, 0x0015, 0x0009, 0x0005,
  0x0001, 0x5601,
];
export const NMPS = [
  1, 2, 3, 4, 5, 38, 7, 8, 9, 10, 11, 12, 13, 29, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33,
  34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 45, 46,
];
export const NLPS = [
  1, 6, 9, 12, 29, 33, 6, 14, 14, 14, 17, 18, 20, 21, 14, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29,
  30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 46,
];
export const SWITCH = [
  1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
];

/**
 * The MQ arithmetic decoder (T.88 Annex E.3). A context is one byte: its probability index shifted left by one,
 * with the most probable symbol in the low bit. Bytes past the end of the segment read as 0xFF, which the
 * decoder takes as the end of its data.
 */
export class ArithDecoder {
  private chigh = 0;
  private clow = 0;
  private ct = 0;
  private a = 0;
  private bp: number;

  constructor(private readonly data: Uint8Array, start: number, private readonly end: number) {
    this.bp = start;
    this.chigh = this.byteAt(start);
    this.byteIn();
    this.chigh = ((this.chigh << 7) & 0xffff) | ((this.clow >> 9) & 0x7f);
    this.clow = (this.clow << 7) & 0xffff;
    this.ct -= 7;
    this.a = 0x8000;
  }

  private byteAt(i: number): number {
    return i < this.end ? this.data[i] : 0xff;
  }

  private byteIn(): void {
    let bp = this.bp;
    if (this.byteAt(bp) === 0xff) {
      const b1 = this.byteAt(bp + 1);
      if (b1 > 0x8f) {
        // a marker: the coder reads 1 bits from here on
        this.clow += 0xff00;
        this.ct = 8;
      } else {
        bp++;
        this.clow += b1 << 9;
        this.ct = 7;
        this.bp = bp;
      }
    } else {
      bp++;
      this.clow += bp < this.end ? this.byteAt(bp) << 8 : 0xff00;
      this.ct = 8;
      this.bp = bp;
    }
    if (this.clow > 0xffff) {
      this.chigh += this.clow >> 16;
      this.clow &= 0xffff;
    }
  }

  /** One decision in the context at `cx[pos]`, which is updated (T.88 Figure E.15, DECODE). */
  readBit(cx: Uint8Array, pos: number): number {
    let index = cx[pos] >> 1;
    let mps = cx[pos] & 1;
    const qe = QE[index];
    let d: number;
    let a = this.a - qe;
    if (this.chigh < qe) {
      // the LPS sub-interval
      if (a < qe) {
        a = qe;
        d = mps;
        index = NMPS[index];
      } else {
        a = qe;
        d = 1 - mps;
        if (SWITCH[index] === 1) mps = d;
        index = NLPS[index];
      }
    } else {
      this.chigh -= qe;
      if ((a & 0x8000) !== 0) {
        this.a = a;
        return mps;
      }
      // the MPS sub-interval, which may be the smaller one
      if (a < qe) {
        d = 1 - mps;
        if (SWITCH[index] === 1) mps = d;
        index = NLPS[index];
      } else {
        d = mps;
        index = NMPS[index];
      }
    }
    // renormalise until the interval is at least 0x8000 again
    do {
      if (this.ct === 0) this.byteIn();
      a <<= 1;
      this.chigh = ((this.chigh << 1) & 0xffff) | ((this.clow >> 15) & 1);
      this.clow = (this.clow << 1) & 0xffff;
      this.ct--;
    } while ((a & 0x8000) === 0);
    this.a = a;
    cx[pos] = (index << 1) | mps;
    return d;
  }
}

/** The integer decoders of T.88 Annex A (IAx) and the symbol ID decoder (IAID, A.3), each with its own contexts. */
class IntDecoders {
  private readonly sets = new Map<string, Uint8Array>();

  constructor(private readonly dec: ArithDecoder) {}

  private ctx(name: string, size: number): Uint8Array {
    let c = this.sets.get(name);
    if (!c) {
      c = new Uint8Array(size);
      this.sets.set(name, c);
    }
    return c;
  }

  /** An IAx integer (A.2): the value, or null for the out-of-band value. */
  int(name: string): number | null {
    const cx = this.ctx(name, 512);
    let prev = 1;
    const bit = (): number => {
      const b = this.dec.readBit(cx, prev);
      prev = prev < 256 ? (prev << 1) | b : (((prev << 1) | b) & 511) | 256;
      return b;
    };
    const bits = (n: number): number => {
      let v = 0;
      for (let i = 0; i < n; i++) v = v * 2 + bit();
      return v;
    };
    const s = bit();
    let v: number;
    if (!bit()) v = bits(2);
    else if (!bit()) v = bits(4) + 4;
    else if (!bit()) v = bits(6) + 20;
    else if (!bit()) v = bits(8) + 84;
    else if (!bit()) v = bits(12) + 340;
    else v = bits(32) + 4436;
    if (s === 1 && v === 0) return null;
    return s === 1 ? -v : v;
  }

  /** IAID (A.3): a symbol ID of `len` bits. */
  id(len: number): number {
    const cx = this.ctx(`IAID${len}`, 2 ** (len + 1));
    let prev = 1;
    for (let i = 0; i < len; i++) prev = (prev << 1) | this.dec.readBit(cx, prev);
    return prev - (1 << len);
  }
}

/** A tap of a generic region's context: the pixel at (dx, dy) sets bit `bit` of the context when it is black. */
interface Tap {
  dx: number;
  dy: number;
  bit: number;
}

/** The context's bits for each template (6.2.5.3, Figures 3 to 6), in the order of the standard's numbering. */
function genericTaps(template: number, at: readonly number[]): Tap[] {
  const fixed: Tap[] = (() => {
    switch (template) {
      case 0:
        return [
          [-1, 0, 0], [-2, 0, 1], [-3, 0, 2], [-4, 0, 3], [2, -1, 5], [1, -1, 6], [0, -1, 7], [-1, -1, 8], [-2, -1, 9],
          [1, -2, 12], [0, -2, 13], [-1, -2, 14],
        ].map(([dx, dy, bit]) => ({ dx, dy, bit }));
      case 1:
        return [
          [-1, 0, 0], [-2, 0, 1], [-3, 0, 2], [2, -1, 4], [1, -1, 5], [0, -1, 6], [-1, -1, 7], [-2, -1, 8], [2, -2, 9],
          [1, -2, 10], [0, -2, 11], [-1, -2, 12],
        ].map(([dx, dy, bit]) => ({ dx, dy, bit }));
      case 2:
        return [[-1, 0, 0], [-2, 0, 1], [1, -1, 3], [0, -1, 4], [-1, -1, 5], [-2, -1, 6], [1, -2, 7], [0, -2, 8], [-1, -2, 9]].map(
          ([dx, dy, bit]) => ({ dx, dy, bit }),
        );
      default:
        return [[-1, 0, 0], [-2, 0, 1], [-3, 0, 2], [-4, 0, 3], [1, -1, 5], [0, -1, 6], [-1, -1, 7], [-2, -1, 8], [-3, -1, 9]].map(
          ([dx, dy, bit]) => ({ dx, dy, bit }),
        );
    }
  })();
  // the adaptive pixels: A1 is the first pair of AT values, and each later one has the bit the standard gives it
  const adaptive: number[] = template === 0 ? [4, 10, 11, 15] : template === 1 ? [3] : template === 2 ? [2] : [4];
  const out = [...fixed];
  adaptive.forEach((bit, i) => out.push({ dx: at[2 * i], dy: at[2 * i + 1], bit }));
  return out;
}

/** The context that the TPGDON flag uses, as the standard names it for each template (6.2.5.7, step 2). */
const SLTP_CONTEXT = [0x9b25, 0x0795, 0x00e5, 0x0195];

/**
 * A generic region decoded by the arithmetic coder (6.2.5.7). `cx` holds the contexts, so a symbol dictionary
 * keeps them across its symbols. Pixels outside the region are white.
 */
export function decodeGenericArith(dec: ArithDecoder, cx: Uint8Array, width: number, height: number, template: number, tpgdon: boolean, at: readonly number[], skip?: Uint8Array): Bitmap {
  const px = new Uint8Array(width * height);
  const taps = genericTaps(template, at);
  const n = taps.length;
  const tdx = new Int32Array(n);
  const tdy = new Int32Array(n);
  const tbit = new Int32Array(n);
  taps.forEach((t, k) => {
    tdx[k] = t.dx;
    tdy[k] = t.dy;
    tbit[k] = t.bit;
  });
  // the taps' reach: pixels nearer than these to an edge are checked one by one, the rest are read straight
  let minDx = 0;
  let maxDx = 0;
  let minDy = 0;
  for (let k = 0; k < n; k++) {
    minDx = Math.min(minDx, tdx[k]);
    maxDx = Math.max(maxDx, tdx[k]);
    minDy = Math.min(minDy, tdy[k]);
  }
  const sltp = SLTP_CONTEXT[template];
  let ltp = 0;
  for (let y = 0; y < height; y++) {
    if (tpgdon) {
      // a typical prediction bit: the row is a copy of the row above
      ltp ^= dec.readBit(cx, sltp);
      if (ltp) {
        if (y > 0) px.copyWithin(y * width, (y - 1) * width, y * width);
        continue;
      }
    }
    const inRows = y + minDy >= 0;
    for (let x = 0; x < width; x++) {
      let c = 0;
      if (inRows && x >= -minDx && x < width - maxDx) {
        const base = y * width + x;
        for (let k = 0; k < n; k++) if (px[base + tdy[k] * width + tdx[k]] !== 0) c |= 1 << tbit[k];
      } else {
        for (let k = 0; k < n; k++) {
          const xx = x + tdx[k];
          const yy = y + tdy[k];
          if (xx >= 0 && xx < width && yy >= 0 && yy < height && px[yy * width + xx] !== 0) c |= 1 << tbit[k];
        }
      }
      // a skipped pixel (6.6.5.1, the halftone skip grid) is white and is not decoded
      if (skip && skip[y * width + x]) continue;
      px[y * width + x] = dec.readBit(cx, c);
    }
  }
  return { width, height, px };
}

/** The contexts a generic region needs: 2^16 for template 0 and 2^13, 2^10, 2^10 for the others. */
export function genericContexts(template: number): Uint8Array {
  return new Uint8Array(template === 0 ? 1 << 16 : template === 1 ? 1 << 13 : 1 << 10);
}

/** Combines `src` into `dst` at (x0, y0) with a combination operator (7.4.7.5: 0 OR, 1 AND, 2 XOR, 3 XNOR, 4 REPLACE). */
function compose(dst: Bitmap, src: Bitmap, x0: number, y0: number, op: number): void {
  for (let y = 0; y < src.height; y++) {
    const dy = y0 + y;
    if (dy < 0 || dy >= dst.height) continue;
    for (let x = 0; x < src.width; x++) {
      const dx = x0 + x;
      if (dx < 0 || dx >= dst.width) continue;
      const s = src.px[y * src.width + x];
      const di = dy * dst.width + dx;
      const d = dst.px[di];
      let v: number;
      switch (op) {
        case 0:
          v = d | s;
          break;
        case 1:
          v = d & s;
          break;
        case 2:
          v = d ^ s;
          break;
        case 3:
          v = 1 - (d ^ s);
          break;
        default:
          v = s;
      }
      dst.px[di] = v;
    }
  }
}

/** A bitmap of `width` by `height`, filled with `fill` (0 or 1). */
function filled(width: number, height: number, fill: number): Bitmap {
  return { width, height, px: new Uint8Array(width * height).fill(fill) };
}

/** The largest bitmap a segment may ask for, in pixels: the picture reader's own limit. */
const MAX_PIXELS = 268_435_456;

function checkSize(width: number, height: number): void {
  if (!(width >= 0 && height >= 0) || width * height > MAX_PIXELS) throw new Jbig2Error(`a JBIG2 bitmap of ${width} by ${height} is too large`);
}

/** A segment header (7.2) and where its data is, once the header is read. */
interface Segment {
  number: number;
  type: number;
  refs: number[];
  page: number;
  start: number;
  end: number;
}

/**
 * The segment headers of a stream, in order, with each segment's data. A segment whose data length is unknown
 * (0xFFFFFFFF, only for an immediate generic region) ends at its end marker: 0xFFAC for the arithmetic coder,
 * 0x0000 for MMR, followed by the row count (7.2.7). Returns the segments read before any damage.
 */
function readSegments(d: Uint8Array, stoppedAt: { at: number | null }): Segment[] {
  const out: Segment[] = [];
  let p = 0;
  while (p + 11 <= d.length) {
    const number = u32(d, p);
    const flags = d[p + 4];
    const type = flags & 0x3f;
    const pageSize4 = (flags & 0x40) !== 0;
    let q = p + 5;
    let count = d[q] >> 5;
    if (count === 7) {
      count = u32(d, q) & 0x1fffffff;
      q += 4 + Math.ceil((count + 1) / 8);
    } else {
      q += 1;
    }
    const refSize = number <= 256 ? 1 : number <= 65536 ? 2 : 4;
    const refs: number[] = [];
    for (let i = 0; i < count; i++) {
      // a reference past the data is damage, and the header stops here (the guard below would stop it too); not reading
      // on keeps a header that claims many references from growing the array past what JavaScript allows
      if (q + refSize > d.length) {
        stoppedAt.at = p;
        return out;
      }
      refs.push(refSize === 1 ? d[q] : refSize === 2 ? u16(d, q) : u32(d, q));
      q += refSize;
    }
    if (q + (pageSize4 ? 4 : 1) + 4 > d.length) {
      stoppedAt.at = p;
      break;
    }
    const page = pageSize4 ? u32(d, q) : d[q];
    q += pageSize4 ? 4 : 1;
    const length = u32(d, q);
    q += 4;
    const start = q;
    let end: number;
    if (length === 0xffffffff) {
      // only an immediate generic region may end at a marker
      if (type !== 38 || start + 18 > d.length) {
        stoppedAt.at = p;
        break;
      }
      const marker = findEndMarker(d, start + 18, (d[start + 17] & 1) === 1);
      if (marker < 0) {
        stoppedAt.at = p;
        break;
      }
      end = marker + 6;
    } else {
      end = Math.min(start + length, d.length);
    }
    out.push({ number, type, refs, page, start, end });
    p = end;
    if (type === 51) break;
  }
  return out;
}

/** The position of the end marker of an unknown-length generic region's data, or -1. */
function findEndMarker(d: Uint8Array, from: number, mmr: boolean): number {
  for (let i = from; i + 6 <= d.length; i++) {
    if (mmr ? d[i] === 0 && d[i + 1] === 0 : d[i] === 0xff && d[i + 1] === 0xac) return i;
  }
  return -1;
}

/** The rows of an unknown-length region: the four bytes after its end marker. */
function unknownRows(d: Uint8Array, seg: Segment): number {
  const at = findEndMarker(d, seg.start + 18, (d[seg.start + 17] & 1) === 1);
  return at < 0 ? 0 : u32(d, at + 2);
}

/** A generic region's parameters from its data (7.4.6): the region info, the flags, and the adaptive pixels. */
interface RegionInfo {
  width: number;
  height: number;
  x: number;
  y: number;
  op: number;
}

function regionInfo(d: Uint8Array, p: number): RegionInfo {
  return {
    width: u32(d, p),
    height: u32(d, p + 4),
    x: u32(d, p + 8),
    y: u32(d, p + 12),
    op: d[p + 16] & 7,
  };
}

/** The decoding state of one page: its bitmap, its defaults, and the dictionaries and intermediate regions decoded so far. */
class Page {
  bitmap: Bitmap | null = null;
  defaultPixel = 0;
  /** the first page information segment's page number, or null before one: a stream's later pages are not decoded */
  pageNumber: number | null = null;
  /** the exported symbols of each symbol dictionary, by its segment number */
  symbols = new Map<number, Bitmap[]>();
  /** the intermediate regions (types 4, 36 and 40), by segment number, for a refinement region to refer to */
  intermediate = new Map<number, Bitmap>();
  /** the generic and refinement contexts a symbol dictionary retained (flags bit 9), by its segment number */
  retained = new Map<number, { gb: Uint8Array; gr: Uint8Array }>();
  /** the code tables of the table segments (type 53), by segment number */
  tables = new Map<number, HuffTable>();
  /** the patterns of each pattern dictionary (type 16), by segment number */
  patterns = new Map<number, Bitmap[]>();
}

/** The generic refinement pixels' adaptive positions, as the segment gives them (7.4.7.3); the defaults are (-1, -1) twice. */
const REFINE_DEFAULT_AT = [-1, -1, -1, -1];

/**
 * Decodes the embedded JBIG2 stream of a PDF image into packed 1-bit rows of the picture's size, as the PDF
 * filter gives them (see Jbig2Detail). `globals` is the /JBIG2Globals stream, or null.
 */
export function jbig2DetailTs(data: Uint8Array, globals: Uint8Array | null, width: number, height: number): Jbig2Detail {
  if (!(width >= 1 && height >= 1)) throw new Error("the JBIG2 picture has no size");
  checkSize(width, height);
  const detail: Jbig2Detail = { bits: new Uint8Array(0), seen: {}, skipped: {}, damaged: 0, decoded: 0, unknownHeight: false, endOfStripes: 0, unknownLengthRegions: 0 };
  const page = new Page();
  page.bitmap = filled(width, height, 0);
  const streams = globals ? [globals, data] : [data];
  for (const stream of streams) {
    const stoppedAt = { at: null as number | null };
    const segments = readSegments(stream, stoppedAt);
    for (const seg of segments) {
      detail.seen[seg.type] = (detail.seen[seg.type] ?? 0) + 1;
      try {
        decodeSegment(stream, seg, page, detail, width, height);
      } catch (err) {
        if (!(err instanceof DataError)) throw err;
        detail.damaged++;
      }
    }
    if (stoppedAt.at !== null) detail.damaged++;
  }
  detail.bits = pack(page.bitmap, width, height);
  if (detail.decoded === 0) throw new Error("the JBIG2 stream decodes to no segment");
  return detail;
}

/** The packed rows of a page, a black pixel (1 in JBIG2) as a 0 bit, which is black for DeviceGray at one bit a sample. */
function pack(bm: Bitmap | null, width: number, height: number): Uint8Array {
  const rowBytes = Math.ceil(width / 8);
  const out = new Uint8Array(rowBytes * height).fill(0xff);
  if (!bm) return out;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (bm.px[y * width + x]) out[y * rowBytes + (x >> 3)] &= ~(0x80 >> (x & 7));
    }
  }
  return out;
}

/** Decodes one segment into the page, the dictionaries or the intermediate regions. Segments not decoded are counted as skipped. */
function decodeSegment(data: Uint8Array, seg: Segment, page: Page, detail: Jbig2Detail, pageWidth: number, pageHeight: number): void {
  switch (seg.type) {
    case 0:
      symbolDictionary(data, seg, page, detail);
      return;
    case 4:
    case 6:
    case 7: {
      const r = textRegion(data, seg, page);
      if (r) store(seg, r, page, detail);
      return;
    }
    case 36:
    case 38:
    case 39: {
      const r = genericRegion(data, seg, detail);
      if (r) store(seg, r, page, detail);
      return;
    }
    case 40:
    case 42:
    case 43: {
      const r = refinementRegion(data, seg, page, detail);
      if (r) store(seg, r, page, detail);
      return;
    }
    case 48: {
      // page information (7.4.8): the first page's default pixel; the bitmap keeps the picture's size
      if (page.pageNumber !== null) return;
      page.pageNumber = seg.page;
      const flags = data[seg.start + 16];
      page.defaultPixel = (flags >> 2) & 1;
      if (u32(data, seg.start + 4) === 0xffffffff) detail.unknownHeight = true;
      page.bitmap = filled(pageWidth, pageHeight, page.defaultPixel);
      detail.decoded++;
      return;
    }
    case 16:
      patternDictionary(data, seg, page, detail);
      return;
    case 20:
    case 22:
    case 23: {
      const r = halftoneRegion(data, seg, page, detail);
      if (r) store(seg, r, page, detail);
      return;
    }
    case 49:
    case 51:
      return;
    case 53:
      // a code table (B.2) for a Huffman-coded segment that refers to it
      page.tables.set(seg.number, parseCustomTable(data, seg.start, seg.end));
      return;
    case 50:
      detail.endOfStripes++;
      return;
    case 52:
    case 62:
      // profiles (7.4.12) and extensions (7.4.14, comments and the like) carry no picture data
      return;
    default:
      // the segment types not listed above (reserved ones, and a refinement that is not decoded yet) are skipped
      detail.skipped[seg.type] = (detail.skipped[seg.type] ?? 0) + 1;
  }
}

/**
 * A decoded region is combined onto the page when it is immediate (types 6, 7, 38, 39, 42 and 43), and kept as an
 * intermediate result for a refinement region when it is not (types 4, 36 and 40).
 */
function store(seg: Segment, r: { bitmap: Bitmap; x: number; y: number; op: number }, page: Page, detail: Jbig2Detail): void {
  if (seg.type === 4 || seg.type === 20 || seg.type === 36 || seg.type === 40) {
    page.intermediate.set(seg.number, r.bitmap);
  } else if (page.bitmap) {
    compose(page.bitmap, r.bitmap, r.x, r.y, r.op);
  }
  detail.decoded++;
}

/** The adaptive pixels of a generic region or a symbol dictionary, as the flags say (their count depends on the template). */
function adaptivePixels(data: Uint8Array, p: number, template: number): number[] {
  const n = template === 0 ? 8 : 2;
  const out: number[] = [];
  for (let i = 0; i < n; i++) out.push((data[p + i] << 24) >> 24);
  return out;
}

/** A generic region (7.4.6): decoded by the arithmetic coder or by MMR. Returns its bitmap and where it goes. */
function genericRegion(d: Uint8Array, seg: Segment, detail: Jbig2Detail): { bitmap: Bitmap; x: number; y: number; op: number } {
  const p = seg.start;
  const info = regionInfo(d, p);
  let height = info.height;
  if (height === 0xffffffff) {
    height = unknownRows(d, seg);
    detail.unknownLengthRegions++;
  }
  const flags = d[p + 17];
  const mmr = (flags & 1) === 1;
  const template = (flags >> 1) & 3;
  const tpgdon = ((flags >> 3) & 1) === 1;
  // MMR regions have no adaptive pixels; the arithmetic data starts after the template's AT bytes
  const at = mmr ? [] : adaptivePixels(d, p + 18, template);
  const dataStart = p + 18 + (mmr ? 0 : template === 0 ? 8 : 2);
  checkSize(info.width, height);
  const bitmap = mmr
    ? unpack(ccittFax(d.subarray(dataStart, seg.end), faxParms({ K: -1, Columns: info.width, Rows: height, EncodedByteAlign: false, EndOfBlock: true, BlackIs1: true }, null)), info.width, height)
    : decodeGenericArith(new ArithDecoder(d, dataStart, seg.end), genericContexts(template), info.width, height, template, tpgdon, at);
  return { bitmap, x: info.x, y: info.y, op: info.op };
}

/** Packed rows (MSB first, each row padded to a byte) to one pixel a byte. */
function unpack(bits: Uint8Array, width: number, height: number): Bitmap {
  const rowBytes = Math.ceil(width / 8);
  const px = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) px[y * width + x] = (bits[y * rowBytes + (x >> 3)] >> (7 - (x & 7))) & 1;
  }
  return { width, height, px };
}

/** A generic refinement region (7.4.7): the reference is an intermediate region the segment names, or the page under it. */
function refinementRegion(d: Uint8Array, seg: Segment, page: Page, detail: Jbig2Detail): { bitmap: Bitmap; x: number; y: number; op: number } | null {
  const p = seg.start;
  const info = regionInfo(d, p);
  const flags = d[p + 17];
  const template = flags & 1;
  const tpgron = ((flags >> 1) & 1) === 1;
  const at = template === 0 ? [(d[p + 18] << 24) >> 24, (d[p + 19] << 24) >> 24, (d[p + 20] << 24) >> 24, (d[p + 21] << 24) >> 24] : [];
  const dataStart = p + 18 + (template === 0 ? 4 : 0);
  checkSize(info.width, info.height);
  let ref: Bitmap | undefined;
  for (const r of seg.refs) {
    ref = page.intermediate.get(r);
    if (ref) break;
  }
  if (!ref) ref = cropPage(page.bitmap, info.x, info.y, info.width, info.height);
  if (tpgron) {
    // the typical prediction (TPGRON) decodes different pixels from poppler's, so the region is left out
    detail.skipped[seg.type] = (detail.skipped[seg.type] ?? 0) + 1;
    return null;
  }
  const dec = new ArithDecoder(d, dataStart, seg.end);
  const bitmap = decodeRefinementArith(dec, refinementContexts(template), info.width, info.height, template, ref, 0, 0, false, at.length ? at : REFINE_DEFAULT_AT);
  return { bitmap, x: info.x, y: info.y, op: info.op };
}

/** The page's pixels under a box, as a bitmap of its own (pixels off the page are white). */
function cropPage(bm: Bitmap | null, x0: number, y0: number, width: number, height: number): Bitmap {
  const out = filled(width, height, 0);
  if (!bm) return out;
  for (let y = 0; y < height; y++) {
    const sy = y0 + y;
    if (sy < 0 || sy >= bm.height) continue;
    for (let x = 0; x < width; x++) {
      const sx = x0 + x;
      if (sx >= 0 && sx < bm.width) out.px[y * width + x] = bm.px[sy * bm.width + sx];
    }
  }
  return out;
}

/** The symbol dictionary's refinement contexts for a template (T.88 6.3.5.6): 2^13 for template 0 and 2^10 for template 1. */
function refinementContexts(template: number): Uint8Array {
  return new Uint8Array(template === 0 ? 1 << 13 : 1 << 10);
}

/**
 * A generic refinement region (T.88 6.3.5.6): the pixels are coded against a reference bitmap at an offset
 * (dx, dy). TPGRON skips a pixel whose 3 by 3 reference neighbourhood is all one value.
 */
export function decodeRefinementArith(
  dec: ArithDecoder,
  cx: Uint8Array,
  width: number,
  height: number,
  template: number,
  ref: Bitmap,
  dx: number,
  dy: number,
  tpgron: boolean,
  at: readonly number[],
): Bitmap {
  const px = new Uint8Array(width * height);
  const rw = ref.width;
  const rh = ref.height;
  const R = (x: number, y: number): number => (x >= 0 && x < rw && y >= 0 && y < rh ? ref.px[y * rw + x] : 0);
  const C = (x: number, y: number): number => (x >= 0 && x < width && y >= 0 && y < height ? px[y * width + x] : 0);
  const sltp = template === 0 ? 0x0100 : 0x0040;
  let ltp = 0;
  for (let y = 0; y < height; y++) {
    if (tpgron) ltp ^= dec.readBit(cx, sltp);
    for (let x = 0; x < width; x++) {
      const rx = x - dx;
      const ry = y - dy;
      if (ltp) {
        // typical prediction: a uniform 3 by 3 reference neighbourhood gives the pixel, with no decision coded
        const v = R(rx, ry);
        let uniform = true;
        for (let j = -1; j <= 1 && uniform; j++) {
          for (let i = -1; i <= 1; i++) {
            if (R(rx + i, ry + j) !== v) {
              uniform = false;
              break;
            }
          }
        }
        if (uniform) {
          px[y * width + x] = v;
          continue;
        }
      }
      let c: number;
      if (template === 0) {
        c =
          C(x - 1, y) |
          (C(x + 1, y - 1) << 1) |
          (C(x, y - 1) << 2) |
          (C(x + at[0], y + at[1]) << 3) |
          (R(rx + 1, ry + 1) << 4) |
          (R(rx, ry + 1) << 5) |
          (R(rx - 1, ry + 1) << 6) |
          (R(rx + 1, ry) << 7) |
          (R(rx, ry) << 8) |
          (R(rx - 1, ry) << 9) |
          (R(rx + 1, ry - 1) << 10) |
          (R(rx, ry - 1) << 11) |
          (R(rx + at[2], ry + at[3]) << 12);
      } else {
        c =
          C(x - 1, y) |
          (C(x + 1, y - 1) << 1) |
          (C(x, y - 1) << 2) |
          (C(x - 1, y - 1) << 3) |
          (R(rx + 1, ry + 1) << 4) |
          (R(rx, ry + 1) << 5) |
          (R(rx + 1, ry) << 6) |
          (R(rx, ry) << 7) |
          (R(rx - 1, ry) << 8) |
          (R(rx, ry - 1) << 9);
      }
      px[y * width + x] = dec.readBit(cx, c);
    }
  }
  return { width, height, px };
}

/** A symbol dictionary (7.4.2) with arithmetic coding (6.5.5), refinement and aggregates included. Its exported symbols are kept for text regions. */
function symbolDictionary(d: Uint8Array, seg: Segment, page: Page, detail: Jbig2Detail): void {
  const p = seg.start;
  const flags = u16(d, p);
  const huff = (flags & 1) === 1;
  const refagg = ((flags >> 1) & 1) === 1;
  const template = (flags >> 10) & 3;
  const rtemplate = (flags >> 12) & 1;
  if (huff && refagg) {
    // aggregate symbols in a Huffman dictionary use the Huffman form of the refinement data, not decoded yet
    detail.skipped[seg.type] = (detail.skipped[seg.type] ?? 0) + 1;
    return;
  }
  if (huff) {
    symbolDictionaryHuff(d, seg, page, detail, flags);
    return;
  }
  let q = p + 2;
  const at = adaptivePixels(d, q, template);
  q += template === 0 ? 8 : 2;
  const rat = refagg && rtemplate === 0 ? [(d[q] << 24) >> 24, (d[q + 1] << 24) >> 24, (d[q + 2] << 24) >> 24, (d[q + 3] << 24) >> 24] : [];
  if (refagg && rtemplate === 0) q += 4;
  const numNew = u32(d, q + 4);
  q += 8;
  if (numNew > 1_000_000) throw new Jbig2Error("a symbol dictionary has too many symbols");
  // the input symbols are the exported symbols of the dictionaries it refers to, in order
  const input: Bitmap[] = [];
  for (const r of seg.refs) {
    const syms = page.symbols.get(r);
    if (syms) input.push(...syms);
  }
  const dec = new ArithDecoder(d, q, seg.end);
  const ints = new IntDecoders(dec);
  // flags bit 8 reuses the contexts the last referred dictionary retained (bit 9); otherwise they start afresh
  const reused = ((flags >> 8) & 1) === 1 ? [...seg.refs].reverse().map((r) => page.retained.get(r)).find((x) => x !== undefined) : undefined;
  // a copy, so this dictionary's changes do not reach the ones it reuses from
  const cx = reused ? reused.gb.slice() : genericContexts(template);
  const grCx = reused ? reused.gr.slice() : refinementContexts(rtemplate);
  if (((flags >> 9) & 1) === 1) page.retained.set(seg.number, { gb: cx, gr: grCx });
  const created: Bitmap[] = [];
  const symCodeLen = ceilLog2(input.length + numNew);
  let height = 0;
  while (created.length < numNew) {
    const dh = ints.int("IADH");
    if (dh === null) throw new Jbig2Error("a symbol dictionary's height class is out of band");
    height += dh;
    let width = 0;
    for (;;) {
      const dw = ints.int("IADW");
      if (dw === null) break;
      if (created.length >= numNew) throw new Jbig2Error("a symbol dictionary has more symbols than it says");
      width += dw;
      checkSize(width, height);
      if (!refagg) {
        created.push(decodeGenericArith(dec, cx, width, height, template, false, at));
        continue;
      }
      const all = [...input, ...created];
      const nInst = ints.int("IAAI");
      if (nInst === null) throw new Jbig2Error("a symbol dictionary's aggregate count is out of band");
      if (nInst === 1) {
        const id = ints.id(symCodeLen);
        const rdx = ints.int("IARDX");
        const rdy = ints.int("IARDY");
        const ref = all[id];
        if (!ref || rdx === null || rdy === null) throw new Jbig2Error("a refined symbol names a symbol that is not there");
        created.push(decodeRefinementArith(dec, grCx, width, height, rtemplate, ref, rdx, rdy, false, rat.length ? rat : REFINE_DEFAULT_AT));
      } else {
        const region = filled(width, height, 0);
        const params: TextParams = {
          strips: 1,
          refCorner: 1,
          transposed: false,
          combop: 0,
          dsOffset: 0,
          numInst: nInst,
          symCodeLen,
          refine: true,
          rtemplate,
          rat: rat.length ? rat : REFINE_DEFAULT_AT,
        };
        decodeText(arithTextSource(ints, dec, grCx, params), region, all, params);
        created.push(region);
      }
    }
  }
  // which symbols are exported: runs of not exported and exported, alternating from not exported (6.5.10)
  const all = [...input, ...created];
  const exported: Bitmap[] = [];
  let i = 0;
  let cur = 0;
  while (i < all.length) {
    const run = ints.int("IAEX");
    if (run === null || run < 0) throw new Jbig2Error("a symbol dictionary's export runs are damaged");
    for (let k = 0; k < run && i < all.length; k++, i++) if (cur) exported.push(all[i]);
    cur = 1 - cur;
  }
  page.symbols.set(seg.number, exported);
  detail.decoded++;
}

/** The ceiling of log2 of n, as the symbol ID length in bits (7.4.3.1.7 for arithmetic coding). */
function ceilLog2(n: number): number {
  let len = 0;
  while (1 << len < n) len++;
  return len;
}

/**
 * A pattern dictionary (7.4.4): the patterns are the cells of one collective bitmap of (GRAYMAX + 1) patterns side
 * by side, MMR-coded or arithmetic-coded with a generic region of template HDTEMPLATE.
 */
function patternDictionary(d: Uint8Array, seg: Segment, page: Page, detail: Jbig2Detail): void {
  const p = seg.start;
  const flags = d[p];
  const mmr = (flags & 1) === 1;
  const template = (flags >> 1) & 3;
  const pw = d[p + 1];
  const ph = d[p + 2];
  const grayMax = u32(d, p + 3);
  if (pw === 0 || ph === 0) throw new Jbig2Error("a pattern dictionary has no size");
  if (grayMax > 65535) throw new Jbig2Error("a pattern dictionary has too many patterns");
  const n = grayMax + 1;
  const width = n * pw;
  checkSize(width, ph);
  const start = p + 7;
  let coll: Bitmap;
  if (mmr) {
    const bits = ccittFax(d.subarray(start, seg.end), faxParms({ K: -1, Columns: width, Rows: ph, EncodedByteAlign: false, EndOfBlock: true, BlackIs1: true }, null));
    coll = unpack(bits, width, ph);
  } else {
    // the adaptive pixel A1 is one pattern to the left; the other template's pixels are as in a generic region
    const at = template === 0 ? [-pw, 0, -3, -1, 2, -2, -2, -2] : [-pw, 0];
    coll = decodeGenericArith(new ArithDecoder(d, start, seg.end), genericContexts(template), width, ph, template, false, at);
  }
  const pats: Bitmap[] = [];
  for (let i = 0; i < n; i++) pats.push(cropBitmap(coll, i * pw, pw, ph));
  page.patterns.set(seg.number, pats);
  detail.decoded++;
}

/**
 * A halftone region (7.4.5, decoded as 6.6.5): a grid of cells, each showing the pattern whose number is the cell's
 * grey value. The grey value comes from HBPP bit planes, decoded most significant first and Gray-decoded (Annex C.5).
 * MMR-coded halftones are not decoded yet (the planes' lengths are not known to the reader).
 */
function halftoneRegion(d: Uint8Array, seg: Segment, page: Page, detail: Jbig2Detail): { bitmap: Bitmap; x: number; y: number; op: number } | null {
  const p = seg.start;
  const info = regionInfo(d, p);
  const flags = d[p + 17];
  const mmr = (flags & 1) === 1;
  const template = (flags >> 1) & 3;
  const enableSkip = ((flags >> 3) & 1) === 1;
  const combop = (flags >> 4) & 7;
  const defPixel = (flags >> 7) & 1;
  const gw = u32(d, p + 18);
  const gh = u32(d, p + 22);
  const gx = u32(d, p + 26) | 0;
  const gy = u32(d, p + 30) | 0;
  const rx = u16(d, p + 34);
  const ry = u16(d, p + 36);
  const dict = seg.refs.map((r) => page.patterns.get(r)).find((x) => x !== undefined);
  if (!dict || dict.length === 0) throw new Jbig2Error("a halftone region refers to no pattern dictionary");
  if (mmr) {
    detail.skipped[seg.type] = (detail.skipped[seg.type] ?? 0) + 1;
    return null;
  }
  checkSize(info.width, info.height);
  checkSize(gw, gh);
  const pw = dict[0].width;
  const ph = dict[0].height;
  const region = filled(info.width, info.height, defPixel);
  // the cells that fall wholly outside the region are skipped when the flag says so (6.6.5.1)
  let skip: Uint8Array | undefined;
  if (enableSkip) {
    skip = new Uint8Array(gw * gh);
    for (let mg = 0; mg < gh; mg++) {
      for (let ng = 0; ng < gw; ng++) {
        const x = (gx + mg * ry + ng * rx) >> 8;
        const y = (gy + mg * rx - ng * ry) >> 8;
        if (x + pw <= 0 || x >= info.width || y + ph <= 0 || y >= info.height) skip[mg * gw + ng] = 1;
      }
    }
  }
  const hbpp = ceilLog2(dict.length);
  const dec = new ArithDecoder(d, p + 38, seg.end);
  const cx = genericContexts(template);
  const at = template === 0 ? [3, -1, -3, -1, 2, -2, -2, -2] : template === 1 ? [3, -1] : [2, -1];
  const planes: Uint8Array[] = new Array(hbpp);
  for (let j = hbpp - 1; j >= 0; j--) planes[j] = decodeGenericArith(dec, cx, gw, gh, template, false, at, skip).px;
  // Gray decoding: each plane is XORed with the plane above it, from the top down (C.5)
  for (let j = hbpp - 2; j >= 0; j--) {
    const above = planes[j + 1];
    const here = planes[j];
    for (let i = 0; i < here.length; i++) here[i] ^= above[i];
  }
  const grey = new Uint32Array(gw * gh);
  for (let j = 0; j < hbpp; j++) for (let i = 0; i < grey.length; i++) grey[i] |= planes[j][i] << j;
  for (let mg = 0; mg < gh; mg++) {
    for (let ng = 0; ng < gw; ng++) {
      const x = (gx + mg * ry + ng * rx) >> 8;
      const y = (gy + mg * rx - ng * ry) >> 8;
      const v = Math.min(grey[mg * gw + ng], dict.length - 1);
      compose(region, dict[v], x, y, combop);
    }
  }
  return { bitmap: region, x: info.x, y: info.y, op: info.op };
}

/** The user code tables a segment refers to, in the order it refers to them (7.4.2.1.6 and 7.4.3.1.6). */
function userTablesOf(seg: Segment, page: Page): () => HuffTable {
  const tables: HuffTable[] = [];
  for (const r of seg.refs) {
    const t = page.tables.get(r);
    if (t) tables.push(t);
  }
  let next = 0;
  return () => {
    const t = tables[next++];
    if (!t) throw new Jbig2Error("a Huffman-coded segment asks for a code table that it does not refer to");
    return t;
  };
}

/**
 * The table a selector picks: one of the standard tables listed in `std` (selectors 0 up), or the next user table
 * for the selector `userSel` (3 for a two-bit field, 1 for a one-bit field).
 */
function pickTable(sel: number, std: readonly number[], userSel: number, user: () => HuffTable): HuffTable {
  if (sel < std.length) return standardTable(std[sel]);
  if (sel === userSel) return user();
  throw new Jbig2Error(`a Huffman table selector of ${sel} is not allowed`);
}

/**
 * A symbol dictionary with Huffman coding (6.5.5 and 6.5.9, SDHUFF set, no aggregates): the symbols of each height
 * class are one collective bitmap, stored uncompressed (BMSIZE 0) or MMR-coded, and split into its symbols.
 */
function symbolDictionaryHuff(d: Uint8Array, seg: Segment, page: Page, detail: Jbig2Detail, flags: number): void {
  const user = userTablesOf(seg, page);
  // the user tables are taken in this order: height classes, widths, collective bitmap sizes
  const dhT = pickTable((flags >> 2) & 3, [4, 5], 3, user);
  const dwT = pickTable((flags >> 4) & 3, [2, 3], 3, user);
  const bmT = pickTable((flags >> 6) & 1, [1], 1, user);
  // no AT bytes in Huffman mode; the symbol counts follow the flags
  const q = seg.start + 2;
  const numNew = u32(d, q + 4);
  if (numNew > 1_000_000) throw new Jbig2Error("a symbol dictionary has too many symbols");
  const input: Bitmap[] = [];
  for (const r of seg.refs) {
    const syms = page.symbols.get(r);
    if (syms) input.push(...syms);
  }
  const r = new BitReader(d, q + 8, seg.end);
  const created: Bitmap[] = [];
  let height = 0;
  while (created.length < numNew) {
    const dh = dhT.decode(r);
    if (dh === null) throw new Jbig2Error("a Huffman symbol dictionary's height class is out of band");
    height += dh;
    checkSize(0, height);
    const widths: number[] = [];
    let width = 0;
    for (;;) {
      const dw = dwT.decode(r);
      if (dw === null) break;
      if (created.length + widths.length >= numNew) throw new Jbig2Error("a symbol dictionary has more symbols than it says");
      width += dw;
      checkSize(width, height);
      widths.push(width);
    }
    const total = widths.reduce((a, b) => a + b, 0);
    checkSize(total, height);
    const bmSize = bmT.decode(r);
    if (bmSize === null || bmSize < 0) throw new Jbig2Error("a Huffman symbol dictionary's collective bitmap size is damaged");
    r.align();
    const coll = collectiveBitmap(d, r, seg.end, total, height, bmSize);
    let x0 = 0;
    for (const w of widths) {
      created.push(cropBitmap(coll, x0, w, height));
      x0 += w;
    }
  }
  // the exported symbols, as in the arithmetic form: runs of not exported and exported, from not exported, in table B.1
  const b1 = standardTable(1);
  const all = [...input, ...created];
  const exported: Bitmap[] = [];
  let i = 0;
  let cur = 0;
  while (i < all.length) {
    const run = b1.decode(r);
    if (run === null || run < 0) throw new Jbig2Error("a symbol dictionary's export runs are damaged");
    for (let k = 0; k < run && i < all.length; k++, i++) if (cur) exported.push(all[i]);
    cur = 1 - cur;
  }
  page.symbols.set(seg.number, exported);
  detail.decoded++;
}

/**
 * The collective bitmap of a height class (6.5.9): `size` bytes of MMR data, or, when `size` is 0, rows padded to a
 * byte each. Leaves the reader after its data.
 */
function collectiveBitmap(d: Uint8Array, r: BitReader, segEnd: number, width: number, height: number, size: number): Bitmap {
  const start = r.bytePos();
  if (width === 0 || height === 0) {
    r.seekByte(start + size);
    return filled(width, height, 0);
  }
  if (size === 0) {
    const rowBytes = Math.ceil(width / 8);
    if (start + rowBytes * height > segEnd) throw new DataError("an uncompressed collective bitmap is cut short");
    const bits = d.slice(start, start + rowBytes * height);
    r.seekByte(start + bits.length);
    return unpack(bits, width, height);
  }
  const end = start + size;
  if (end > segEnd) throw new DataError("a collective bitmap runs past its segment");
  const bits = ccittFax(d.subarray(start, end), faxParms({ K: -1, Columns: width, Rows: height, EncodedByteAlign: false, EndOfBlock: true, BlackIs1: true }, null));
  r.seekByte(end);
  return unpack(bits, width, height);
}

/** The part of a bitmap that is `width` by `height` from column `x0`. */
function cropBitmap(bm: Bitmap, x0: number, width: number, height: number): Bitmap {
  const out = filled(width, height, 0);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) out.px[y * width + x] = bm.px[y * bm.width + x0 + x];
  }
  return out;
}

/**
 * A text region (7.4.3). With arithmetic coding (6.4) the symbols are placed in strips by the integer decoders;
 * with Huffman coding the tables its flags pick (7.4.3.1.2) and its symbol ID table (7.4.3.1.7) are read first.
 * Returns the region's bitmap and where it goes.
 */
function textRegion(d: Uint8Array, seg: Segment, page: Page): { bitmap: Bitmap; x: number; y: number; op: number } {
  const p = seg.start;
  const info = regionInfo(d, p);
  const flags = u16(d, p + 17);
  const huff = (flags & 1) === 1;
  const refine = ((flags >> 1) & 1) === 1;
  const logStrips = (flags >> 2) & 3;
  const refCorner = (flags >> 4) & 3;
  const transposed = ((flags >> 6) & 1) === 1;
  const combop = (flags >> 7) & 3;
  const defPixel = (flags >> 9) & 1;
  let dsOffset = (flags >> 10) & 0x1f;
  if (dsOffset > 15) dsOffset -= 32;
  const rtemplate = (flags >> 15) & 1;
  let q = p + 19;
  let hflags = 0;
  if (huff) {
    hflags = u16(d, q);
    q += 2;
  }
  const rat = refine && rtemplate === 0 ? [(d[q] << 24) >> 24, (d[q + 1] << 24) >> 24, (d[q + 2] << 24) >> 24, (d[q + 3] << 24) >> 24] : REFINE_DEFAULT_AT;
  if (refine && rtemplate === 0) q += 4;
  const numInst = u32(d, q);
  q += 4;
  // the symbols: the exported symbols of the dictionaries the segment refers to, in order
  const syms: Bitmap[] = [];
  for (const r of seg.refs) {
    const s = page.symbols.get(r);
    if (s) syms.push(...s);
  }
  checkSize(info.width, info.height);
  const region = filled(info.width, info.height, defPixel);
  const params: TextParams = {
    strips: 1 << logStrips,
    refCorner,
    transposed,
    combop,
    dsOffset,
    numInst,
    symCodeLen: ceilLog2(syms.length),
    refine,
    rtemplate,
    rat,
  };
  if (syms.length > 0) {
    if (huff) {
      const user = userTablesOf(seg, page);
      // the user tables are taken in the order of the flags' fields (7.4.3.1.6)
      const fs = pickTable(hflags & 3, [6, 7], 3, user);
      const ds = pickTable((hflags >> 2) & 3, [8, 9, 10], 3, user);
      const dt = pickTable((hflags >> 4) & 3, [11, 12, 13], 3, user);
      const rdw = pickTable((hflags >> 6) & 3, [14, 15], 3, user);
      const rdh = pickTable((hflags >> 8) & 3, [14, 15], 3, user);
      const rdx = pickTable((hflags >> 10) & 3, [14, 15], 3, user);
      const rdy = pickTable((hflags >> 12) & 3, [14, 15], 3, user);
      const rsize = pickTable((hflags >> 14) & 1, [1], 1, user);
      const r = new BitReader(d, q, seg.end);
      const idTable = symbolIdTable(r, syms.length);
      const tables: HuffTextTables = { fs, ds, dt, rdw, rdh, rdx, rdy, rsize, id: idTable };
      decodeText(huffTextSource(d, seg.end, r, tables, refinementContexts(rtemplate), params), region, syms, params);
    } else {
      const dec = new ArithDecoder(d, q, seg.end);
      const ints = new IntDecoders(dec);
      decodeText(arithTextSource(ints, dec, refinementContexts(rtemplate), params), region, syms, params);
    }
  }
  return { bitmap: region, x: info.x, y: info.y, op: info.op };
}

/**
 * The symbol ID code table of a Huffman text region (7.4.3.1.7): 35 run-code lengths, then the code length of each
 * symbol, read with the run codes (32 repeats the previous length, 33 and 34 repeat zero). Leaves the reader at the
 * next byte boundary.
 */
function symbolIdTable(r: BitReader, n: number): HuffTable {
  const runLens: number[] = [];
  for (let i = 0; i < 35; i++) runLens.push(r.bits(4));
  const runCodes = valueTable(runLens);
  const lens: number[] = [];
  while (lens.length < n) {
    const c = runCodes.decode(r);
    if (c === null) throw new Jbig2Error("a symbol ID run code is out of band");
    if (c < 32) {
      lens.push(c);
    } else {
      let rep: number;
      let value = 0;
      if (c === 32) {
        rep = 3 + r.bits(2);
        value = lens.length > 0 ? lens[lens.length - 1] : 0;
      } else if (c === 33) {
        rep = 3 + r.bits(3);
      } else {
        rep = 11 + r.bits(7);
      }
      for (let k = 0; k < rep; k++) lens.push(value);
    }
    if (lens.length > n) throw new Jbig2Error("a symbol ID run overruns the symbols");
  }
  r.align();
  return valueTable(lens);
}

/** The code tables of a Huffman text region: its strip, instance and refinement tables and the symbol ID table. */
interface HuffTextTables {
  fs: HuffTable;
  ds: HuffTable;
  dt: HuffTable;
  rdw: HuffTable;
  rdh: HuffTable;
  rdx: HuffTable;
  rdy: HuffTable;
  rsize: HuffTable;
  id: HuffTable;
}

interface TextParams {
  strips: number;
  refCorner: number;
  transposed: boolean;
  combop: number;
  dsOffset: number;
  numInst: number;
  symCodeLen: number;
  refine: boolean;
  rtemplate: number;
  rat: readonly number[];
}

/**
 * Where a text region's values come from: the integer decoders of the arithmetic form (6.4, with IADT, IAFS, IAIT,
 * IAID, IARI, IARDW, IARDH, IARDX, IARDY and IADS), or the Huffman tables of the Huffman form (6.4 with SBHUFF).
 */
interface TextSource {
  /** a strip's T value (the first one is the strip's start, the rest are deltas) */
  dt(): number | null;
  /** a first-symbol delta */
  dfs(): number | null;
  /** the T offset inside a strip of `strips` strips */
  curT(strips: number): number;
  /** a symbol ID */
  id(): number;
  /** the refinement flag of an instance */
  ri(): number;
  /** the four refinement offsets: width change, height change, x offset and y offset */
  refineOffsets(): [number, number, number, number];
  /** the refined symbol, from the symbol and the offsets just read */
  refine(sym: Bitmap, offsets: [number, number, number, number]): Bitmap;
  /** a delta between symbols, or null at the end of a strip */
  ids(): number | null;
}

/** The arithmetic form's values: the integer decoders and the arithmetic refinement contexts. */
function arithTextSource(ints: IntDecoders, dec: ArithDecoder, grCx: Uint8Array, t: TextParams): TextSource {
  return {
    dt: () => ints.int("IADT"),
    dfs: () => ints.int("IAFS"),
    curT: () => ints.int("IAIT") ?? 0,
    id: () => ints.id(t.symCodeLen),
    ri: () => ints.int("IARI") ?? 0,
    refineOffsets: () => {
      const rdw = ints.int("IARDW");
      const rdh = ints.int("IARDH");
      const rdx = ints.int("IARDX");
      const rdy = ints.int("IARDY");
      if (rdw === null || rdh === null || rdx === null || rdy === null) throw new Jbig2Error("a refined instance's offsets are out of band");
      return [rdw, rdh, rdx, rdy];
    },
    refine: (sym, [rdw, rdh, rdx, rdy]) => {
      const wo = sym.width + rdw;
      const ho = sym.height + rdh;
      checkSize(wo, ho);
      // the reference lies half the size change in from the symbol's corner (6.4.11.3)
      return decodeRefinementArith(dec, grCx, wo, ho, t.rtemplate, sym, (rdw >> 1) + rdx, (rdh >> 1) + rdy, false, t.rat);
    },
    ids: () => ints.int("IADS"),
  };
}

/**
 * The Huffman form's values, read from the reader in the order of the instances. A refined instance's refinement data
 * is arithmetic, in the RSIZE bytes that follow the byte-aligned size, and the reader moves past them.
 */
function huffTextSource(d: Uint8Array, segEnd: number, r: BitReader, tb: HuffTextTables, grCx: Uint8Array, t: TextParams): TextSource {
  const need = (v: number | null, what: string): number => {
    if (v === null) throw new Jbig2Error(`a Huffman text region's ${what} is out of band`);
    return v;
  };
  return {
    dt: () => tb.dt.decode(r),
    dfs: () => tb.fs.decode(r),
    curT: (strips) => r.bits(Math.round(Math.log2(strips))),
    id: () => need(tb.id.decode(r), "symbol ID"),
    ri: () => r.bits(1),
    refineOffsets: () => [need(tb.rdw.decode(r), "width change"), need(tb.rdh.decode(r), "height change"), need(tb.rdx.decode(r), "x offset"), need(tb.rdy.decode(r), "y offset")],
    refine: (sym, [rdw, rdh, rdx, rdy]) => {
      const size = need(tb.rsize.decode(r), "refinement size");
      r.align();
      const start = r.bytePos();
      if (size < 0 || start + size > segEnd) throw new DataError("a refinement's data runs past its segment");
      const wo = sym.width + rdw;
      const ho = sym.height + rdh;
      checkSize(wo, ho);
      const dec = new ArithDecoder(d, start, start + size);
      const out = decodeRefinementArith(dec, grCx, wo, ho, t.rtemplate, sym, (rdw >> 1) + rdx, (rdh >> 1) + rdy, false, t.rat);
      r.seekByte(start + size);
      return out;
    },
    ids: () => tb.ds.decode(r),
  };
}

/**
 * The strips and instances of a text region (6.4.5), placed into `region`. An instance with RI set is refined from
 * its symbol first (6.4.11): the refined size and the offset come from the four refinement values.
 */
function decodeText(src: TextSource, region: Bitmap, syms: Bitmap[], t: TextParams): void {
  // reference corners: 0 bottom-left, 1 top-left, 2 bottom-right, 3 top-right (7.4.3.1.1)
  const right = t.refCorner === 2 || t.refCorner === 3;
  const bottom = t.refCorner === 0 || t.refCorner === 2;
  const first = src.dt();
  if (first === null) throw new Jbig2Error("a text region's first strip is out of band");
  let stripT = -first * t.strips;
  let firstS = 0;
  let n = 0;
  let guard = 0;
  while (n < t.numInst) {
    if (++guard > t.numInst + 1000) throw new Jbig2Error("a text region's strips do not end");
    const dt = src.dt();
    if (dt === null) throw new Jbig2Error("a text region's strip delta is out of band");
    stripT += dt * t.strips;
    const dfs = src.dfs();
    if (dfs === null) throw new Jbig2Error("a text region's first symbol is out of band");
    firstS += dfs;
    let curS = firstS;
    for (;;) {
      const curT = t.strips === 1 ? 0 : src.curT(t.strips);
      const T = stripT + curT;
      const id = src.id();
      let sym = syms[id];
      if (!sym) throw new Jbig2Error("a text region names a symbol that is not there");
      if (t.refine && src.ri()) sym = src.refine(sym, src.refineOffsets());
      const wi = sym.width;
      const hi = sym.height;
      if (!t.transposed && right) curS += wi - 1;
      if (t.transposed && bottom) curS += hi - 1;
      const S = curS;
      const x = t.transposed ? T : S;
      const y = t.transposed ? S : T;
      const left = right ? x - wi + 1 : x;
      const top = bottom ? y - hi + 1 : y;
      compose(region, sym, left, top, t.combop);
      if (!t.transposed && !right) curS += wi - 1;
      if (t.transposed && !bottom) curS += hi - 1;
      n++;
      const ids = src.ids();
      if (ids === null) break;
      curS += ids + t.dsOffset;
      if (n >= t.numInst) break;
    }
  }
}

/**
 * The packed 1-bit rows of a JBIG2 picture of `width` by `height`, as PDF's JBIG2Decode filter gives them (see
 * jbig2Detail for the sense and the skipped segments).
 */
export function jbig2Ts(data: Uint8Array, globals: Uint8Array | null, width: number, height: number): Uint8Array {
  return jbig2DetailTs(data, globals, width, height).bits;
}

// the routed names: pdf.wasm reads the stream whole (ops 18 and 19); the TypeScript above is the fallback without it
/** The packed rows of a JBIG2 picture (jbig2Ts). */
export function jbig2(data: Uint8Array, globals: Uint8Array | null, width: number, height: number): Uint8Array {
  const bits = wasm.call(18, [data, globals, width, height]);
  return bits === NO_WASM ? jbig2Ts(data, globals, width, height) : (bits as Uint8Array);
}

/** The packed rows and the segment counts of a JBIG2 picture (jbig2DetailTs). */
export function jbig2Detail(data: Uint8Array, globals: Uint8Array | null, width: number, height: number): Jbig2Detail {
  const detail = wasm.call(19, [data, globals, width, height]);
  return detail === NO_WASM ? jbig2DetailTs(data, globals, width, height) : (detail as Jbig2Detail);
}
