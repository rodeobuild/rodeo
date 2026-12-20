// A JPEG 2000 decoder for the PDF reader's JPXDecode pictures. It reads a raw codestream (FF 4F FF 51 ...) or a JP2
// file (the `jP  ` signature, then jp2h with ihdr, colr, pclr, cmap and cdef, and jp2c), and returns the picture as
// 8-bit samples, one interleaved row a pixel, the way decodeJpegSamples does for a JPEG: the caller's colour space,
// Decode array and SMask then take it as they take any other picture.
//
// The decoding follows ITU-T T.800 (ISO/IEC 15444-1): the main and tile-part headers (SIZ, COD, COC, QCD, QCC, SOT,
// SOD, EOC, and the marker segments that are skipped: TLM, PLM, PLT, CRG, COM); tier-2 packet headers with tag trees,
// inclusion, zero bit-planes, pass counts and the length codewords (Lblock), for the five progression orders with
// precincts and code-blocks, with SOP and EPH; tier-1 EBCOT with the MQ decoder and all three coding passes, with
// the code-block style flags (selective arithmetic-coding bypass, context reset, termination of each pass,
// vertically causal contexts, predictable termination, segmentation symbols); dequantization (no quantization,
// scalar derived and scalar expounded); the inverse 5/3 and 9/7 lifting wavelets with symmetric extension; the
// reversible and irreversible component transforms; the DC level shift; tiles and their offsets; and in a JP2 file,
// the palette (pclr with cmap) and the opacity channel (cdef).
// Refused with a message naming the part: region of interest shifts (RGN), progression order changes (POC), packed
// packet headers (PPM and PPT), and components subsampled against each other. The bit-planes are 32-bit integers and
// the samples are stored as 32-bit floats; the wavelet lifting runs in doubles. A reversible file decodes exactly
// (the public and generated lossless files all do), and an irreversible one matches OpenJPEG to within 1 for 8 bits
// and within 2 for 16 bits.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

/** The decoded picture: `planes` hold each output channel as unsigned integers of `bits[c]` bits, interleaved on request. */
export interface JpxPlanes {
  readonly width: number;
  readonly height: number;
  readonly bits: number[];
  readonly planes: Int32Array[];
  readonly colour: JpxColour;
  /** the output channel that is opacity (from cdef's type 1 or 2), or null */
  readonly alpha: number | null;
  /** whether the opacity channel is premultiplied (cdef type 2) */
  readonly premultiplied: boolean;
}

/** The picture as 8-bit samples: `samples` is interleaved, `components` a pixel's channels (alpha included). */
export interface JpxImage {
  readonly width: number;
  readonly height: number;
  readonly components: number;
  readonly bits: number[];
  readonly samples: Uint8Array;
  readonly colour: JpxColour;
  readonly alpha: number | null;
  readonly premultiplied: boolean;
}

/** What the JP2 colour box says the colour channels are; "unknown" when the file says nothing usable. */
export type JpxColour = "gray" | "rgb" | "cmyk" | "sycc" | "unknown";

/** Samples larger than this are refused (the wavelet buffers are a few bytes per sample). */
const MAX_SAMPLES = 1 << 26;

// ---- bytes ---------------------------------------------------------------------------------

function u8(b: Uint8Array, i: number): number {
  if (i < 0 || i >= b.length) throw new Error("JPEG 2000: the file ends early");
  return b[i];
}

function u16(b: Uint8Array, i: number): number {
  return (u8(b, i) << 8) | u8(b, i + 1);
}

function u32(b: Uint8Array, i: number): number {
  return u16(b, i) * 65536 + u16(b, i + 2);
}

const ceilDiv = (a: number, d: number): number => Math.ceil(a / d);

/** The bit reader of a packet header or a raw pass: bits from the top of each byte, a byte after 0xFF has seven. */
class BitReader {
  private cur = 0;
  private left = 0;
  private prevFF = false;

  constructor(
    private readonly b: Uint8Array,
    public p: number,
  ) {}

  bit(): number {
    if (this.left === 0) {
      const byte = this.p < this.b.length ? this.b[this.p] : 0;
      this.p++;
      this.cur = byte;
      this.left = this.prevFF ? 7 : 8;
      this.prevFF = byte === 0xff;
    }
    this.left--;
    return (this.cur >> this.left) & 1;
  }

  bits(n: number): number {
    let v = 0;
    for (let i = 0; i < n; i++) v = v * 2 + this.bit();
    return v;
  }

  /** Whether every bit from here on reads as 0 (the reader is past the end of its bytes). */
  zeroTail(): boolean {
    return this.p > this.b.length || (this.left === 0 && this.p >= this.b.length);
  }

  /** Skips k bits that are all zero (only when zeroTail): the state bit() would leave after reading them. */
  skipZeros(k: number): void {
    if (k <= this.left) {
      this.left -= k;
      return;
    }
    k -= this.left;
    this.left = 0;
    // the first byte fetched: seven bits after a 0xFF, else eight; a zero byte is never 0xFF
    const first = this.prevFF ? 7 : 8;
    this.prevFF = false;
    this.cur = 0;
    if (k <= first) {
      this.p++;
      this.left = first - k;
      return;
    }
    k -= first;
    this.p++;
    const bytes = Math.ceil(k / 8);
    this.p += bytes;
    this.left = bytes * 8 - k;
  }

  /** The position after the bits read, skipping the stuffed byte a 0xFF at the end leaves. */
  align(): number {
    this.left = 0;
    if (this.prevFF) {
      this.p++;
      this.prevFF = false;
    }
    return this.p;
  }
}

// ---- tier-1: the MQ decoder (T.800 Annex C) ------------------------------------------------

const QE = new Uint32Array([
  0x5601, 0x3401, 0x1801, 0x0ac1, 0x0521, 0x0221, 0x5601, 0x5401, 0x4801, 0x3801, 0x3001, 0x2401, 0x1c01, 0x1601,
  0x5601, 0x5401, 0x5101, 0x4801, 0x3801, 0x3401, 0x3001, 0x2801, 0x2401, 0x2201, 0x1c01, 0x1801, 0x1601, 0x1401,
  0x1201, 0x1101, 0x0ac1, 0x09c1, 0x08a1, 0x0521, 0x0441, 0x02a1, 0x0221, 0x0141, 0x0111, 0x0085, 0x0049, 0x0025,
  0x0015, 0x0009, 0x0005, 0x0001, 0x5601,
]);
const NMPS = new Uint8Array([
  1, 2, 3, 4, 5, 38, 7, 8, 9, 10, 11, 12, 13, 29, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31,
  32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 45, 46,
]);
const NLPS = new Uint8Array([
  1, 6, 9, 12, 29, 33, 6, 14, 14, 14, 17, 18, 20, 21, 14, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28,
  29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 46,
]);
const SWITCH = new Uint8Array(47);
SWITCH[0] = 1;
SWITCH[6] = 1;
SWITCH[14] = 1;

/** The context numbers: 0 to 8 zero coding, 9 to 13 sign, 14 to 16 refinement, 17 run length, 18 uniform. */
const CX_RUN = 17;
const CX_UNI = 18;
const NUM_CX = 19;

/** A fresh set of contexts (state << 1 | mps): all at state 0, zero coding context 0 at 4, run length at 3, uniform at 46. */
function freshContexts(): Uint8Array {
  const cx = new Uint8Array(NUM_CX);
  cx[0] = 4 << 1;
  cx[CX_RUN] = 3 << 1;
  cx[CX_UNI] = 46 << 1;
  return cx;
}

class MQDecoder {
  private readonly end: number;
  private bp = 0;
  private chigh: number;
  private clow = 0;
  private ct = 0;
  private a = 0x8000;

  constructor(private readonly data: Uint8Array) {
    this.end = data.length;
    this.chigh = this.byteAt(0);
    this.byteIn();
    this.chigh = ((this.chigh << 7) & 0xffff) | ((this.clow >> 9) & 0x7f);
    this.clow = (this.clow << 7) & 0xffff;
    this.ct -= 7;
    this.a = 0x8000;
  }

  /** A byte of the segment; past its end the marker 0xFF reads, as an exhausted MQ coder sees it. */
  private byteAt(i: number): number {
    return i < this.end ? this.data[i] : 0xff;
  }

  private byteIn(): void {
    if (this.byteAt(this.bp) === 0xff) {
      if (this.byteAt(this.bp + 1) > 0x8f) {
        this.clow += 0xff00;
        this.ct = 8;
      } else {
        this.bp++;
        this.clow += this.byteAt(this.bp) << 9;
        this.ct = 7;
      }
    } else {
      this.bp++;
      this.clow += this.byteAt(this.bp) << 8;
      this.ct = 8;
    }
    if (this.clow > 0xffff) {
      this.chigh += this.clow >> 16;
      this.clow &= 0xffff;
    }
  }

  /** One decision with the context `cx` of `ctx`, which it updates. */
  decode(ctx: Uint8Array, cx: number): number {
    const st = ctx[cx];
    let index = st >> 1;
    let mps = st & 1;
    const qe = QE[index];
    let a = this.a - qe;
    let d: number;
    if (this.chigh < qe) {
      if (a < qe) {
        a = qe;
        d = mps;
        index = NMPS[index];
      } else {
        a = qe;
        d = 1 - mps;
        if (SWITCH[index]) mps = 1 - mps;
        index = NLPS[index];
      }
    } else {
      this.chigh -= qe;
      if ((a & 0x8000) !== 0) {
        this.a = a;
        return mps;
      }
      if (a < qe) {
        d = 1 - mps;
        if (SWITCH[index]) mps = 1 - mps;
        index = NLPS[index];
      } else {
        d = mps;
        index = NMPS[index];
      }
    }
    ctx[cx] = (index << 1) | mps;
    do {
      if (this.ct === 0) this.byteIn();
      a <<= 1;
      this.chigh = ((this.chigh << 1) & 0xffff) | ((this.clow >> 15) & 1);
      this.clow = (this.clow << 1) & 0xffff;
      this.ct--;
    } while ((a & 0x8000) === 0);
    this.a = a;
    return d;
  }
}

// ---- tier-1: the code-block (T.800 Annex D) ------------------------------------------------

const SIG = 1;
const VIS = 2;
const REFINED = 4;
const NEG = 8;

/** Zero coding context from the significant neighbours: h horizontal, v vertical, d diagonal (0 to 4, 0 to 2, 0 to 4). */
function zeroContext(orient: number, h: number, v: number, d: number): number {
  if (orient === 2) {
    const hv = h + v;
    if (d >= 3) return 8;
    if (d === 2) return hv >= 1 ? 7 : 6;
    if (d === 1) return hv >= 2 ? 5 : hv === 1 ? 4 : 3;
    return hv >= 2 ? 2 : hv === 1 ? 1 : 0;
  }
  // LL and LH (orient 0) look at horizontal neighbours first, HL (orient 1) at vertical ones
  const p = orient === 1 ? v : h;
  const s = orient === 1 ? h : v;
  if (p === 2) return 8;
  if (p === 1) return s >= 1 ? 7 : d >= 1 ? 6 : 5;
  if (s === 2) return 4;
  if (s === 1) return 3;
  return d >= 2 ? 2 : d === 1 ? 1 : 0;
}

/** The sign of a significant sample's flags: +1 or -1, 0 when it is not significant. */
function signOf(f: number): number {
  return f & SIG ? (f & NEG ? -1 : 1) : 0;
}

/**
 * The significant neighbours of padded index i, as the zero coding and sign contexts count them: h and v hold the
 * horizontal and vertical counts, d the diagonal count; hs and vs sum the neighbours' signs (+1 or -1). When
 * `below` is set (a vertically causal sample on a stripe's last row) the row under i is not counted.
 */
function neighbours(flags: Uint8Array, W: number, i: number, below: boolean): number {
  // plain reads, not closures: this runs for every coefficient, and a function made per call costs more than its reads
  const h = (flags[i - 1] & SIG) + (flags[i + 1] & SIG);
  const v = (flags[i - W] & SIG) + (below ? 0 : flags[i + W] & SIG);
  const d = (flags[i - W - 1] & SIG) + (flags[i - W + 1] & SIG) + (below ? 0 : (flags[i + W - 1] & SIG) + (flags[i + W + 1] & SIG));
  const hs = signOf(flags[i - 1]) + signOf(flags[i + 1]);
  const vs = signOf(flags[i - W]) + (below ? 0 : signOf(flags[i + W]));
  // packed: counts in bits 0-7 (h), 8-15 (v), 16-23 (d); sign sums clamped to -1..1 in 24-31 (H) and 32-39 (V)
  return h | (v << 8) | (d << 16) | ((Math.max(-1, Math.min(1, hs)) + 1) << 24) | ((Math.max(-1, Math.min(1, vs)) + 1) << 28);
}

/** Sign context and XOR bit, indexed by (H + 1) * 3 + (V + 1) with H and V clamped to -1..1. */
const SIGN_CTX: readonly (readonly [number, number])[] = [
  [13, 1],
  [12, 1],
  [11, 1],
  [10, 1],
  [9, 0],
  [10, 0],
  [11, 0],
  [12, 0],
  [13, 0],
];

/** Which pass a coding pass is: 0 significance propagation, 1 magnitude refinement, 2 cleanup. */
const passKind = (p: number): number => (p === 0 ? 2 : (p - 1) % 3);

/** The segment (codeword) a coding pass is in: every pass with termination, else the bypass groups, else one segment. */
function segmentOf(p: number, style: number): number {
  if (style & 4) return p;
  if (!(style & 1) || p < 10) return 0;
  const q = p - 10;
  return 1 + Math.floor(q / 3) * 2 + (q % 3 === 2 ? 1 : 0);
}

/** Whether a pass is raw (bypass: the significance and refinement passes after the first four bit-planes). */
const isRawPass = (p: number, style: number): boolean => (style & 1) !== 0 && p >= 10 && (p - 10) % 3 !== 2;

/** The bytes of a segment: its chunks from the packets that carried it, joined. */
function joinChunks(list: Uint8Array[] | undefined): Uint8Array {
  if (!list || list.length === 0) return new Uint8Array(0);
  if (list.length === 1) return list[0];
  let n = 0;
  for (const c of list) n += c.length;
  const out = new Uint8Array(n);
  let o = 0;
  for (const c of list) {
    out.set(c, o);
    o += c.length;
  }
  return out;
}

interface CodeBlock {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  included: boolean;
  zbp: number;
  lblock: number;
  passes: number;
  /** the bytes of each segment, by its number */
  segs: Map<number, Uint8Array[]>;
}

/**
 * Decodes one code-block's passes into `out` (the band's samples, `stride` a row), as signed values: the magnitude
 * of each sample with the midpoint of its last decoded bit-plane, times the step `delta` when the file is
 * irreversible. A block whose planes are all missing is left at zero.
 */
function decodeCodeBlock(cb: CodeBlock, kind: number, style: number, mb: number, delta: number, reversible: boolean, out: Float32Array, stride: number, ox: number, oy: number): void {
  const w = cb.x1 - cb.x0;
  const h = cb.y1 - cb.y0;
  if (w <= 0 || h <= 0) return;
  const pTop = mb - 1 - cb.zbp;
  const npass = Math.min(cb.passes, pTop >= 0 ? 3 * (pTop + 1) - 2 : 0);
  if (npass <= 0) return;
  const W = w + 2;
  const flags = new Uint8Array(W * (h + 2));
  const mag = new Int32Array(w * h);
  // the last bit-plane each sample was decoded in (significance or refinement), so a truncated block's midpoint is per sample
  const touch = new Int8Array(w * h).fill(-1);
  const cx = freshContexts();
  const orient = kind === 1 ? 1 : kind === 3 ? 2 : 0;
  const causal = (style & 8) !== 0;
  let mq: MQDecoder | null = null;
  let raw: BitReader | null = null;
  let seg = -1;

  for (let p = 0; p < npass; p++) {
    const sid = segmentOf(p, style);
    if (sid !== seg) {
      seg = sid;
      const bytes = joinChunks(cb.segs.get(sid));
      if (isRawPass(p, style) && passKind(p) !== 2) {
        raw = new BitReader(bytes, 0);
        mq = null;
      } else {
        mq = new MQDecoder(bytes);
        raw = null;
      }
    }
    if (style & 2) {
      const fresh = freshContexts();
      cx.set(fresh);
    }
    const plane = pTop - Math.floor((p + 2) / 3);
    const type = passKind(p);
    const bitOf = (c: number): number => (raw ? raw.bit() : mq!.decode(cx, c));

    // the zero coding context of padded index i on row y (below-stripe neighbours ignored when causal)
    const zcOf = (i: number, y: number): number => {
      const n = neighbours(flags, W, i, causal && (y & 3) === 3);
      return zeroContext(orient, n & 255, (n >> 8) & 255, (n >> 16) & 255);
    };
    const decodeSign = (i: number, y: number): number => {
      const n = neighbours(flags, W, i, causal && (y & 3) === 3);
      const [c, xr] = SIGN_CTX[(((n >> 24) & 15) * 3) + ((n >> 28) & 15)];
      if (raw) return raw.bit();
      return mq!.decode(cx, c) ^ xr;
    };
    const setSignificant = (i: number, idx: number, y: number): void => {
      const neg = decodeSign(i, y);
      flags[i] |= SIG | (neg ? NEG : 0);
      mag[idx] |= 1 << plane;
      touch[idx] = plane;
    };

    if (type === 0) {
      // significance propagation: samples with a significant neighbour that are not yet significant
      for (let y0 = 0; y0 < h; y0 += 4) {
        for (let x = 0; x < w; x++) {
          for (let y = y0; y < Math.min(y0 + 4, h); y++) {
            const i = (y + 1) * W + x + 1;
            if (flags[i] & SIG) continue;
            const zc = zcOf(i, y);
            if (zc === 0) continue;
            flags[i] |= VIS;
            if (bitOf(zc)) setSignificant(i, y * w + x, y);
          }
        }
      }
    } else if (type === 1) {
      // magnitude refinement: significant samples not coded in this plane's significance pass
      for (let y0 = 0; y0 < h; y0 += 4) {
        for (let x = 0; x < w; x++) {
          for (let y = y0; y < Math.min(y0 + 4, h); y++) {
            const i = (y + 1) * W + x + 1;
            if (!(flags[i] & SIG) || flags[i] & VIS) continue;
            let c: number;
            if (flags[i] & REFINED) c = 16;
            else {
              const n = neighbours(flags, W, i, causal && (y & 3) === 3);
              c = (n & 0xffffff) !== 0 ? 15 : 14;
            }
            if (bitOf(c)) mag[y * w + x] |= 1 << plane;
            touch[y * w + x] = plane;
            flags[i] |= REFINED;
          }
        }
      }
    } else {
      // cleanup: the rest of the samples, with run-length coding of a column of four that stays zero
      for (let y0 = 0; y0 < h; y0 += 4) {
        const ymax = Math.min(y0 + 4, h);
        for (let x = 0; x < w; x++) {
          let y = y0;
          if (ymax - y0 === 4) {
            let allZero = true;
            for (let k = 0; k < 4 && allZero; k++) {
              const i = (y0 + k + 1) * W + x + 1;
              if (flags[i] & (SIG | VIS) || zcOf(i, y0 + k) !== 0) allZero = false;
            }
            if (allZero) {
              if (!mq!.decode(cx, CX_RUN)) continue;
              const r = (mq!.decode(cx, CX_UNI) << 1) | mq!.decode(cx, CX_UNI);
              y = y0 + r;
              const i = (y + 1) * W + x + 1;
              setSignificant(i, y * w + x, y);
              y++;
            }
          }
          for (; y < ymax; y++) {
            const i = (y + 1) * W + x + 1;
            if (flags[i] & (SIG | VIS)) continue;
            const zc = zcOf(i, y);
            if (bitOf(zc)) setSignificant(i, y * w + x, y);
          }
        }
      }
      for (let i = 0; i < flags.length; i++) flags[i] &= ~VIS;
      if (style & 0x20) {
        // segmentation symbols: four uniform decisions at the end of each cleanup pass, not used here
        for (let k = 0; k < 4; k++) bitOf(CX_UNI);
      }
    }
  }

  // the reconstruction point is the midpoint of the interval the decoded bits leave: half of the last plane the
  // sample was decoded in (zero for a reversible sample decoded to plane 0, half a step for an irreversible one)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y + 1) * W + x + 1;
      if (!(flags[i] & SIG)) continue;
      const k = y * w + x;
      const last = touch[k];
      const m = mag[k];
      const v = reversible ? m + (last > 0 ? 1 << (last - 1) : 0) : (m + (last > 0 ? 1 << (last - 1) : 0.5)) * delta;
      out[(oy + y) * stride + ox + x] = flags[i] & NEG ? -v : v;
    }
  }
}

// ---- tier-2: tag trees and packet headers (T.800 B.10) -------------------------------------

/** A tag tree: each node holds a value once it is known, and the lower bound known so far. */
class TagTree {
  private readonly levels: { w: number; low: Int32Array; val: Int32Array }[] = [];

  constructor(w: number, h: number) {
    let lw = w;
    let lh = h;
    for (;;) {
      const n = lw * lh;
      this.levels.push({ w: lw, low: new Int32Array(n), val: new Int32Array(n).fill(0x7fffffff) });
      if (lw <= 1 && lh <= 1) break;
      lw = Math.ceil(lw / 2);
      lh = Math.ceil(lh / 2);
    }
  }

  /** Reads the path to leaf (x, y) up to `threshold`; returns whether the leaf's value is below it. */
  decode(x: number, y: number, threshold: number, br: BitReader): boolean {
    let low = 0;
    for (let l = this.levels.length - 1; l >= 0; l--) {
      const lv = this.levels[l];
      const i = (y >> l) * lv.w + (x >> l);
      if (low > lv.low[i]) lv.low[i] = low;
      else low = lv.low[i];
      while (low < threshold && low < lv.val[i]) {
        if (br.zeroTail()) {
          // every bit from here reads 0, so each one only raises low: the same state, in one step
          const target = Math.min(threshold, lv.val[i]);
          br.skipZeros(target - low);
          low = target;
          break;
        }
        if (br.bit()) lv.val[i] = low;
        else low++;
      }
      lv.low[i] = low;
    }
    return this.levels[0].val[y * this.levels[0].w + x] < threshold;
  }

  value(x: number, y: number): number {
    return this.levels[0].val[y * this.levels[0].w + x];
  }
}

/** The most bits a code-block segment's length may take: a segment's bytes fit well inside 2^40 (no file is that big). */
const MAX_LENGTH_BITS = 40;

/** The number of coding passes a packet header codes (B.10.6). */
function passCount(br: BitReader): number {
  if (!br.bit()) return 1;
  if (!br.bit()) return 2;
  const v = br.bits(2);
  if (v < 3) return 3 + v;
  const w = br.bits(5);
  if (w < 31) return 6 + w;
  return 37 + br.bits(7);
}

interface PrecBand {
  readonly cols: number;
  readonly rows: number;
  readonly cbs: CodeBlock[];
  readonly incl: TagTree;
  readonly zero: TagTree;
  readonly band: Band;
}

interface Precinct {
  readonly bands: PrecBand[];
}

/** The lengths a packet adds to one code-block: the segment, and the bytes. */
interface Added {
  cb: CodeBlock;
  sid: number;
  len: number;
}

/** Reads one packet's header and body at `pos`; returns the position after its body. */
function readPacket(data: Uint8Array, pos: number, cod: CodingParams, layer: number, pr: Precinct): number {
  if (cod.sop && data[pos] === 0xff && data[pos + 1] === 0x91) pos += 6;
  const br = new BitReader(data, pos);
  const added: Added[] = [];
  if (br.bit()) {
    for (const pb of pr.bands) {
      for (let k = 0; k < pb.cbs.length; k++) {
        const cb = pb.cbs[k];
        const cx = k % pb.cols;
        const cy = Math.floor(k / pb.cols);
        const inc = cb.included ? br.bit() === 1 : pb.incl.decode(cx, cy, layer + 1, br);
        if (!inc) continue;
        if (!cb.included) {
          cb.included = true;
          let t = 1;
          while (!pb.zero.decode(cx, cy, t, br)) {
            t++;
            if (t > 64) throw new Error("JPEG 2000: a packet header has no zero bit-plane count");
          }
          cb.zbp = pb.zero.value(cx, cy);
          cb.lblock = 3;
        }
        const np = passCount(br);
        while (br.bit()) cb.lblock++;
        let p = cb.passes;
        const end = cb.passes + np;
        while (p < end) {
          const sid = segmentOf(p, cod.style);
          let q = p;
          while (q < end && segmentOf(q, cod.style) === sid) q++;
          const n = q - p;
          const bits = cb.lblock + (31 - Math.clz32(n));
          if (bits > MAX_LENGTH_BITS) throw new Error("JPEG 2000: a code-block segment is longer than the decoder reads");
          const len = br.bits(bits);
          added.push({ cb, sid, len });
          p = q;
        }
        cb.passes = end;
      }
    }
  }
  pos = br.align();
  if (cod.eph && data[pos] === 0xff && data[pos + 1] === 0x92) pos += 2;
  for (const a of added) {
    const end = Math.min(pos + a.len, data.length);
    const list = a.cb.segs.get(a.sid) ?? [];
    list.push(data.subarray(pos, end));
    a.cb.segs.set(a.sid, list);
    pos += a.len;
  }
  return pos;
}

// ---- the codestream (T.800 Annex A) --------------------------------------------------------

interface Siz {
  readonly xsiz: number;
  readonly ysiz: number;
  readonly xosiz: number;
  readonly yosiz: number;
  readonly xtsiz: number;
  readonly ytsiz: number;
  readonly xtosiz: number;
  readonly ytosiz: number;
  readonly comps: { prec: number; signed: boolean; dx: number; dy: number }[];
}

/** The coding style of one component (SPcod or SPcoc). */
interface SpCod {
  readonly levels: number;
  readonly xcb: number;
  readonly ycb: number;
  readonly style: number;
  readonly reversible: boolean;
  readonly ppx: number[];
  readonly ppy: number[];
}

/** The quantization of a component (Sqcd or Sqcc): style 0 none, 1 scalar derived, 2 scalar expounded. */
interface Quant {
  readonly style: number;
  readonly guard: number;
  readonly eps: number[];
  readonly mu: number[];
}

/** The COD values that apply to every component of a tile. */
interface CodingParams {
  readonly progression: number;
  readonly layers: number;
  readonly mct: number;
  readonly sop: boolean;
  readonly eph: boolean;
  readonly style: number;
}

interface CodHeader {
  readonly progression: number;
  readonly layers: number;
  readonly mct: number;
  readonly sop: boolean;
  readonly eph: boolean;
  readonly sp: SpCod;
}

interface Headers {
  siz: Siz | null;
  cod: CodHeader | null;
  cocs: Map<number, SpCod>;
  qcd: Quant | null;
  qccs: Map<number, Quant>;
}

function parseSp(b: Uint8Array, s: number, precincts: boolean): { sp: SpCod; next: number } {
  const levels = u8(b, s);
  const xcb = (u8(b, s + 1) & 15) + 2;
  const ycb = (u8(b, s + 2) & 15) + 2;
  const style = u8(b, s + 3);
  const tr = u8(b, s + 4);
  if (tr !== 0 && tr !== 1) throw new Error(`JPEG 2000: the wavelet transform ${tr} is not one the standard has`);
  if (levels > 32) throw new Error("JPEG 2000: too many decomposition levels");
  if (xcb > 10 || ycb > 10 || xcb + ycb > 12) throw new Error("JPEG 2000: the code-block size is out of range");
  const ppx: number[] = [];
  const ppy: number[] = [];
  let p = s + 5;
  for (let r = 0; r <= levels; r++) {
    if (precincts) {
      const v = u8(b, p++);
      ppx.push(v & 15);
      ppy.push(v >> 4);
    } else {
      ppx.push(15);
      ppy.push(15);
    }
  }
  return { sp: { levels, xcb, ycb, style, reversible: tr === 1, ppx, ppy }, next: p };
}

function parseQuant(b: Uint8Array, s: number, e: number): Quant {
  const sq = u8(b, s);
  const style = sq & 31;
  const guard = sq >> 5;
  const eps: number[] = [];
  const mu: number[] = [];
  if (style === 0) {
    for (let p = s + 1; p < e; p++) {
      eps.push(u8(b, p) >> 3);
      mu.push(0);
    }
  } else if (style === 1 || style === 2) {
    for (let p = s + 1; p + 1 < e; p += 2) {
      const v = u16(b, p);
      eps.push(v >> 11);
      mu.push(v & 0x7ff);
    }
  } else {
    throw new Error(`JPEG 2000: the quantization style ${style} is not one the standard has`);
  }
  return { style, guard, eps, mu };
}

/** Reads the marker segments of a main header or a tile-part header into `h`, up to the end `e`. */
function readMarkers(b: Uint8Array, s: number, e: number, h: Headers, isMain: boolean): void {
  let p = s;
  while (p < e) {
    const m = u16(b, p);
    if (m === 0xff90 || m === 0xffd9 || m === 0xff93) break;
    const len = u16(b, p + 2);
    const body = p + 4;
    const end = p + 2 + len;
    if (end > b.length) throw new Error("JPEG 2000: a marker segment runs past the end");
    switch (m) {
      case 0xff51: {
        const xsiz = u32(b, body + 2);
        const ysiz = u32(b, body + 6);
        const csiz = u16(b, body + 34);
        const comps: Siz["comps"] = [];
        for (let c = 0; c < csiz; c++) {
          const ssiz = u8(b, body + 36 + 3 * c);
          comps.push({ prec: (ssiz & 0x7f) + 1, signed: (ssiz & 0x80) !== 0, dx: u8(b, body + 37 + 3 * c), dy: u8(b, body + 38 + 3 * c) });
        }
        h.siz = { xsiz, ysiz, xosiz: u32(b, body + 10), yosiz: u32(b, body + 14), xtsiz: u32(b, body + 18), ytsiz: u32(b, body + 22), xtosiz: u32(b, body + 26), ytosiz: u32(b, body + 30), comps };
        break;
      }
      case 0xff52: {
        const scod = u8(b, body);
        const { sp } = parseSp(b, body + 5, (scod & 1) !== 0);
        h.cod = { progression: u8(b, body + 1), layers: u16(b, body + 2), mct: u8(b, body + 4), sop: (scod & 2) !== 0, eph: (scod & 4) !== 0, sp };
        break;
      }
      case 0xff53: {
        const csiz = h.siz?.comps.length ?? 0;
        const c = csiz < 257 ? u8(b, body) : u16(b, body);
        const q = body + (csiz < 257 ? 1 : 2);
        const scoc = u8(b, q);
        h.cocs.set(c, parseSp(b, q + 1, (scoc & 1) !== 0).sp);
        break;
      }
      case 0xff5c:
        h.qcd = parseQuant(b, body, end);
        break;
      case 0xff5d: {
        const csiz = h.siz?.comps.length ?? 0;
        const c = csiz < 257 ? u8(b, body) : u16(b, body);
        const q = body + (csiz < 257 ? 1 : 2);
        h.qccs.set(c, parseQuant(b, q, end));
        break;
      }
      case 0xff5e:
        throw new Error("JPEG 2000: a region of interest shift (RGN) is not read");
      case 0xff5f:
        throw new Error("JPEG 2000: a progression order change (POC) is not read");
      case 0xff60:
        throw new Error("JPEG 2000: packed packet headers in the main header (PPM) are not read");
      case 0xff61:
        throw new Error("JPEG 2000: packed packet headers in a tile-part (PPT) are not read");
      default:
        // TLM, PLM, PLT, CRG, COM and any other segment: its length is enough to skip it
        break;
    }
    if (isMain && m === 0xff93) throw new Error("JPEG 2000: a start of data marker comes before the first tile-part");
    p = end;
  }
}

// ---- tiles -----------------------------------------------------------------------------------

interface TileHeader extends Headers {
  readonly chunks: Uint8Array[];
}

/** One sub-band of a resolution: its rectangle in band coordinates and the samples decoded into it. */
interface Band {
  /** 0 LL, 1 HL, 2 LH, 3 HH */
  readonly kind: number;
  readonly x0: number;
  readonly x1: number;
  readonly y0: number;
  readonly y1: number;
  readonly mb: number;
  readonly delta: number;
  readonly data: Float32Array;
}

interface Level {
  readonly x0: number;
  readonly x1: number;
  readonly y0: number;
  readonly y1: number;
  /** precinct size exponents of this resolution (PPx, PPy) */
  readonly ppx: number;
  readonly ppy: number;
  /** the precinct grid's first column and row, in resolution coordinates divided by the precinct size */
  readonly gx0: number;
  readonly gy0: number;
  readonly npx: number;
  readonly npy: number;
  readonly bands: Band[];
  readonly precincts: Precinct[];
}

interface TileComp {
  readonly x0: number;
  readonly x1: number;
  readonly y0: number;
  readonly y1: number;
  readonly sp: SpCod;
  readonly levels: Level[];
}

/** The quantization exponent and mantissa of one band (E.1), with the derived form worked out from the LL band's. */
function bandStep(q: Quant, sp: SpCod, r: number, kind: number): { eps: number; mu: number } {
  if (q.style === 1) {
    const nl = sp.levels;
    const nb = r === 0 ? nl : nl - r + 1;
    return { eps: q.eps[0] - nl + nb, mu: q.mu[0] };
  }
  const idx = r === 0 ? 0 : 3 * (r - 1) + kind;
  const eps = q.eps[idx];
  if (eps === undefined) throw new Error("JPEG 2000: the quantization has too few sub-bands");
  return { eps, mu: q.mu[idx] ?? 0 };
}

function buildTileComp(x0: number, x1: number, y0: number, y1: number, sp: SpCod, q: Quant, prec: number): TileComp {
  const nl = sp.levels;
  const levels: Level[] = [];
  for (let r = 0; r <= nl; r++) {
    const s = 2 ** (nl - r);
    const rx0 = ceilDiv(x0, s);
    const rx1 = ceilDiv(x1, s);
    const ry0 = ceilDiv(y0, s);
    const ry1 = ceilDiv(y1, s);
    const ppx = sp.ppx[r];
    const ppy = sp.ppy[r];
    if (r > 0 && (ppx < 1 || ppy < 1)) throw new Error("JPEG 2000: a precinct of a resolution above the lowest is smaller than 2");
    const gx0 = Math.floor(rx0 / 2 ** ppx);
    const gy0 = Math.floor(ry0 / 2 ** ppy);
    const npx = rx1 > rx0 ? ceilDiv(rx1, 2 ** ppx) - gx0 : 0;
    const npy = ry1 > ry0 ? ceilDiv(ry1, 2 ** ppy) - gy0 : 0;
    const kinds = r === 0 ? [0] : [1, 2, 3];
    const bands: Band[] = [];
    for (const kind of kinds) {
      let bx0 = rx0;
      let bx1 = rx1;
      let by0 = ry0;
      let by1 = ry1;
      const gain = kind === 0 ? 0 : kind === 3 ? 2 : 1;
      if (r > 0) {
        const nb = nl - r + 1;
        const xob = kind === 1 || kind === 3 ? 1 : 0;
        const yob = kind === 2 || kind === 3 ? 1 : 0;
        const d = 2 ** nb;
        bx0 = ceilDiv(x0 - xob * 2 ** (nb - 1), d);
        bx1 = ceilDiv(x1 - xob * 2 ** (nb - 1), d);
        by0 = ceilDiv(y0 - yob * 2 ** (nb - 1), d);
        by1 = ceilDiv(y1 - yob * 2 ** (nb - 1), d);
      }
      const w = Math.max(0, bx1 - bx0);
      const h = Math.max(0, by1 - by0);
      const { eps, mu } = bandStep(q, sp, r, kind);
      const mb = q.guard + eps - 1;
      if (mb > 30) throw new Error("JPEG 2000: the bit-planes of a band are more than the decoder keeps");
      const delta = sp.reversible ? 1 : 2 ** (prec + gain - eps) * (1 + mu / 2048);
      bands.push({ kind, x0: bx0, x1: bx1, y0: by0, y1: by1, mb, delta, data: new Float32Array(w * h) });
    }
    const precincts: Precinct[] = [];
    for (let j = 0; j < npy; j++) {
      for (let i = 0; i < npx; i++) {
        const bandsP: PrecBand[] = [];
        for (const band of bands) {
          const pwx = 2 ** (r === 0 ? ppx : ppx - 1);
          const pwy = 2 ** (r === 0 ? ppy : ppy - 1);
          const xcb = Math.min(sp.xcb, r === 0 ? ppx : ppx - 1);
          const ycb = Math.min(sp.ycb, r === 0 ? ppy : ppy - 1);
          const cbw = 2 ** xcb;
          const cbh = 2 ** ycb;
          const X0 = Math.max(band.x0, (gx0 + i) * pwx);
          const X1 = Math.min(band.x1, (gx0 + i + 1) * pwx);
          const Y0 = Math.max(band.y0, (gy0 + j) * pwy);
          const Y1 = Math.min(band.y1, (gy0 + j + 1) * pwy);
          const cbs: CodeBlock[] = [];
          let cols = 0;
          let rows = 0;
          if (X1 > X0 && Y1 > Y0) {
            const cx0 = Math.floor(X0 / cbw);
            const cx1 = ceilDiv(X1, cbw);
            const cy0 = Math.floor(Y0 / cbh);
            const cy1 = ceilDiv(Y1, cbh);
            cols = cx1 - cx0;
            rows = cy1 - cy0;
            for (let cy = cy0; cy < cy1; cy++) {
              for (let cx = cx0; cx < cx1; cx++) {
                cbs.push({
                  x0: Math.max(X0, cx * cbw),
                  x1: Math.min(X1, (cx + 1) * cbw),
                  y0: Math.max(Y0, cy * cbh),
                  y1: Math.min(Y1, (cy + 1) * cbh),
                  included: false,
                  zbp: 0,
                  lblock: 3,
                  passes: 0,
                  segs: new Map(),
                });
              }
            }
          }
          bandsP.push({ cols, rows, cbs, incl: new TagTree(cols, rows), zero: new TagTree(cols, rows), band });
        }
        precincts.push({ bands: bandsP });
      }
    }
    levels.push({ x0: rx0, x1: rx1, y0: ry0, y1: ry1, ppx, ppy, gx0, gy0, npx, npy, bands, precincts });
  }
  return { x0, x1, y0, y1, sp, levels };
}

/** One inverse lifting pass over a line of `n` samples whose first sample has absolute index `start`. */
function inverseLine(x: Float64Array, start: number, rev: boolean): void {
  const n = x.length;
  if (n === 1) {
    if (start & 1) x[0] = rev ? Math.trunc(x[0] / 2) : x[0] / 2;
    return;
  }
  const period = 2 * (n - 1);
  // symmetric extension about the first and last samples, as T.800 F.3.7 gives it
  const at = (k: number): number => {
    let j = ((k % period) + period) % period;
    if (j >= n) j = period - j;
    return x[j];
  };
  const even = (k: number): boolean => ((start + k) & 1) === 0;
  if (rev) {
    for (let k = 0; k < n; k++) if (even(k)) x[k] -= Math.floor((at(k - 1) + at(k + 1) + 2) / 4);
    for (let k = 0; k < n; k++) if (!even(k)) x[k] += Math.floor((at(k - 1) + at(k + 1)) / 2);
    return;
  }
  const ALPHA = -1.586134342059924;
  const BETA = -0.052980118572961;
  const GAMMA = 0.882911075530934;
  const DELTA = 0.443506852043971;
  const K = 1.230174104914001;
  for (let k = 0; k < n; k++) x[k] *= even(k) ? K : 1 / K;
  for (let k = 0; k < n; k++) if (even(k)) x[k] -= DELTA * (at(k - 1) + at(k + 1));
  for (let k = 0; k < n; k++) if (!even(k)) x[k] -= GAMMA * (at(k - 1) + at(k + 1));
  for (let k = 0; k < n; k++) if (even(k)) x[k] -= BETA * (at(k - 1) + at(k + 1));
  for (let k = 0; k < n; k++) if (!even(k)) x[k] -= ALPHA * (at(k - 1) + at(k + 1));
}

/** The samples of a tile component, from its resolution levels: each level interleaves its bands and inverts them. */
function reconstruct(tc: TileComp): Float32Array {
  const rev = tc.sp.reversible;
  const first = tc.levels[0];
  let prev = first.bands[0].data;
  let prevW = first.bands[0].x1 - first.bands[0].x0;
  for (let r = 1; r < tc.levels.length; r++) {
    const lev = tc.levels[r];
    const w = lev.x1 - lev.x0;
    const h = lev.y1 - lev.y0;
    const A = new Float32Array(Math.max(0, w * h));
    // the low-low band is the previous level's output, at even positions of this level
    const llX0 = ceilDiv(lev.x0, 2);
    const llY0 = ceilDiv(lev.y0, 2);
    const llH = tc.levels[r - 1].y1 - tc.levels[r - 1].y0;
    for (let j = 0; j < llH; j++) {
      for (let i = 0; i < prevW; i++) {
        const x = 2 * (llX0 + i);
        const y = 2 * (llY0 + j);
        A[(y - lev.y0) * w + (x - lev.x0)] = prev[j * prevW + i];
      }
    }
    for (const band of lev.bands) {
      const xob = band.kind === 1 || band.kind === 3 ? 1 : 0;
      const yob = band.kind === 2 || band.kind === 3 ? 1 : 0;
      const bw = band.x1 - band.x0;
      for (let j = 0; j < band.y1 - band.y0; j++) {
        for (let i = 0; i < bw; i++) {
          const x = 2 * (band.x0 + i) + xob;
          const y = 2 * (band.y0 + j) + yob;
          A[(y - lev.y0) * w + (x - lev.x0)] = band.data[j * bw + i];
        }
      }
    }
    const line = new Float64Array(Math.max(w, h));
    for (let j = 0; j < h; j++) {
      const row = line.subarray(0, w);
      for (let i = 0; i < w; i++) row[i] = A[j * w + i];
      inverseLine(row, lev.x0, rev);
      for (let i = 0; i < w; i++) A[j * w + i] = row[i];
    }
    for (let i = 0; i < w; i++) {
      const col = line.subarray(0, h);
      for (let j = 0; j < h; j++) col[j] = A[j * w + i];
      inverseLine(col, lev.y0, rev);
      for (let j = 0; j < h; j++) A[j * w + i] = col[j];
    }
    prev = A;
    prevW = w;
  }
  return prev;
}

/** A precinct of a tile: its component and resolution, its index, and its origin on the reference grid. */
interface PrecinctRef {
  readonly c: number;
  readonly r: number;
  readonly pi: number;
  readonly x: number;
  readonly y: number;
}

/** A packet of a tile: its layer and its precinct. */
interface PacketRef extends PrecinctRef {
  readonly l: number;
}

/**
 * Tile packet order: the packets of a tile in the order its progression gives (B.12), one at a time. The precincts
 * sort by the progression's key without the layer, and the layers run inside them (or outside, for the orders that
 * put the layer first). Each precinct's full key is unique, so this is the order the full keys sort to. It is built
 * lazily: a packet takes at least one byte, so a reader stops once the data is spent and a corrupt layer count builds
 * nothing past it.
 */
function* packetOrder(progression: number, layers: number, comps: TileComp[], tx0: number, ty0: number): Generator<PacketRef> {
  const entries: PrecinctRef[] = [];
  comps.forEach((tc, c) => {
    tc.levels.forEach((lev, r) => {
      const s = tc.sp.levels - r;
      for (let j = 0; j < lev.npy; j++) {
        for (let i = 0; i < lev.npx; i++) {
          // the precinct's origin on the reference grid, the first precinct clipped to the tile's start
          const x = Math.max(tx0, (lev.gx0 + i) * 2 ** (lev.ppx + s));
          const y = Math.max(ty0, (lev.gy0 + j) * 2 ** (lev.ppy + s));
          entries.push({ c, r, pi: j * lev.npx + i, x, y });
        }
      }
    });
  });
  if (layers <= 0 || entries.length === 0) return;
  // the progression key of each order without its layer, most significant first (B.12)
  let byKey: (a: PrecinctRef, b: PrecinctRef) => number;
  switch (progression) {
    case 0:
    case 1:
      byKey = (a, b) => a.r - b.r || a.c - b.c || a.pi - b.pi;
      break;
    case 2:
      byKey = (a, b) => a.r - b.r || a.y - b.y || a.x - b.x || a.c - b.c;
      break;
    case 3:
      byKey = (a, b) => a.y - b.y || a.x - b.x || a.c - b.c || a.r - b.r;
      break;
    case 4:
      byKey = (a, b) => a.c - b.c || a.y - b.y || a.x - b.x || a.r - b.r;
      break;
    default:
      throw new Error(`JPEG 2000: the progression order ${progression} is not one the standard has`);
  }
  entries.sort(byKey);
  const n = entries.length;
  const packet = (l: number, e: PrecinctRef): PacketRef => ({ l, r: e.r, c: e.c, pi: e.pi, x: e.x, y: e.y });
  if (progression === 0) {
    for (let l = 0; l < layers; l++) for (const e of entries) yield packet(l, e);
  } else if (progression === 1) {
    for (let s = 0; s < n; ) {
      const r = entries[s].r;
      let t = s;
      while (t < n && entries[t].r === r) t++;
      for (let l = 0; l < layers; l++) for (let k = s; k < t; k++) yield packet(l, entries[k]);
      s = t;
    }
  } else {
    for (const e of entries) for (let l = 0; l < layers; l++) yield packet(l, e);
  }
}

/** A decoded codestream: the picture's size and its components as unsigned integers of their precision. */
interface Decoded {
  readonly width: number;
  readonly height: number;
  readonly bits: number[];
  readonly planes: Int32Array[];
}

function decodeCodestream(b: Uint8Array): Decoded {
  if (u16(b, 0) !== 0xff4f || u16(b, 2) !== 0xff51) throw new Error("JPEG 2000: the codestream does not start with SOC and SIZ");
  const main: Headers = { siz: null, cod: null, cocs: new Map(), qcd: null, qccs: new Map() };
  // the main header runs from SIZ to the first SOT
  let p = 2;
  while (u16(b, p) !== 0xff90) {
    const m = u16(b, p);
    if (m === 0xffd9) throw new Error("JPEG 2000: the codestream has no tiles");
    const len = u16(b, p + 2);
    readMarkers(b, p, p + 2 + len, main, true);
    p += 2 + len;
  }
  const siz = main.siz;
  if (!siz || !main.cod) throw new Error("JPEG 2000: the main header lacks SIZ or COD");
  if (!main.qcd) throw new Error("JPEG 2000: the main header lacks QCD");
  const nc = siz.comps.length;
  if (nc < 1 || nc > 16384) throw new Error("JPEG 2000: the component count is out of range");
  for (const c of siz.comps) {
    if (c.dx !== 1 || c.dy !== 1 || siz.comps[0].dx !== c.dx || siz.comps[0].dy !== c.dy) throw new Error("JPEG 2000: components subsampled against each other are not read");
    if (c.prec > 38) throw new Error("JPEG 2000: a sample of more than 38 bits");
  }
  const width = siz.xsiz - siz.xosiz;
  const height = siz.ysiz - siz.yosiz;
  if (width < 1 || height < 1 || width * height * nc > MAX_SAMPLES) throw new Error("JPEG 2000: the picture is too large for the decoder");
  const ntx = ceilDiv(siz.xsiz - siz.xtosiz, siz.xtsiz);
  const nty = ceilDiv(siz.ysiz - siz.ytosiz, siz.ytsiz);
  if (ntx < 1 || nty < 1 || ntx * nty > 65535) throw new Error("JPEG 2000: the tile count is out of range");

  // the tile-parts: each carries its tile's header markers and a piece of its data
  const tiles = new Map<number, TileHeader>();
  while (p + 1 < b.length && u16(b, p) === 0xff90) {
    const lsot = u16(b, p + 2);
    if (lsot !== 10) throw new Error("JPEG 2000: a tile-part's SOT has the wrong length");
    const isot = u16(b, p + 4);
    const psot = u32(b, p + 6);
    if (isot >= ntx * nty) throw new Error("JPEG 2000: a tile-part names a tile that is not in the picture");
    const partEnd = psot > 0 ? p + psot : b.length;
    let q = p + 12;
    let th = tiles.get(isot);
    if (!th) {
      th = { siz, cod: null, cocs: new Map(), qcd: null, qccs: new Map(), chunks: [] };
      tiles.set(isot, th);
    }
    // the tile-part header runs to SOD
    while (q < partEnd && u16(b, q) !== 0xff93) {
      const len = u16(b, q + 2);
      readMarkers(b, q, q + 2 + len, th, false);
      q += 2 + len;
    }
    const bodyStart = q + 2;
    let bodyEnd = Math.min(partEnd, b.length);
    if (psot === 0 && bodyEnd >= 2 && b[bodyEnd - 2] === 0xff && b[bodyEnd - 1] === 0xd9) bodyEnd -= 2;
    if (bodyStart <= bodyEnd) th.chunks.push(b.subarray(bodyStart, bodyEnd));
    p = psot > 0 ? p + psot : b.length;
  }

  const outPlanes = nc;
  const images: Float32Array[] = siz.comps.map(() => new Float32Array(width * height));
  for (let t = 0; t < ntx * nty; t++) {
    const th = tiles.get(t);
    if (!th) continue;
    const tp = t % ntx;
    const tq = Math.floor(t / ntx);
    const tx0 = Math.max(siz.xtosiz + tp * siz.xtsiz, siz.xosiz);
    const tx1 = Math.min(siz.xtosiz + (tp + 1) * siz.xtsiz, siz.xsiz);
    const ty0 = Math.max(siz.ytosiz + tq * siz.ytsiz, siz.yosiz);
    const ty1 = Math.min(siz.ytosiz + (tq + 1) * siz.ytsiz, siz.ysiz);
    const cod = th.cod ?? main.cod;
    const qcdOf = (c: number): Quant => th.qccs.get(c) ?? th.qcd ?? main.qccs.get(c) ?? main.qcd!;
    const spOf = (c: number): SpCod => th.cocs.get(c) ?? th.cod?.sp ?? main.cocs.get(c) ?? main.cod!.sp;
    const comps: TileComp[] = siz.comps.map((_, c) => buildTileComp(tx0, tx1, ty0, ty1, spOf(c), qcdOf(c), siz.comps[c].prec));
    const params: CodingParams = { progression: cod!.progression, layers: cod!.layers, mct: cod!.mct, sop: cod!.sop, eph: cod!.eph, style: 0 };
    const total = th.chunks.reduce((n, c) => n + c.length, 0);
    const data = new Uint8Array(total);
    let o = 0;
    for (const c of th.chunks) {
      data.set(c, o);
      o += c.length;
    }
    // packets, each read with its component's code-block style
    let pos = 0;
    for (const ref of packetOrder(params.progression, params.layers, comps, tx0, ty0)) {
      if (pos >= data.length) break;
      const tc = comps[ref.c];
      const pr = tc.levels[ref.r].precincts[ref.pi];
      pos = readPacket(data, pos, { ...params, style: tc.sp.style }, ref.l, pr);
    }
    // tier-1 for every code-block, then the wavelet of each component
    const planes: Float32Array[] = [];
    comps.forEach((tc) => {
      for (const lev of tc.levels) {
        for (const pr of lev.precincts) {
          for (const pb of pr.bands) {
            const band = pb.band;
            const bw = band.x1 - band.x0;
            for (const cb of pb.cbs) {
              decodeCodeBlock(cb, band.kind, tc.sp.style, band.mb, band.delta, tc.sp.reversible, band.data, bw, cb.x0 - band.x0, cb.y0 - band.y0);
            }
          }
        }
      }
      planes.push(reconstruct(tc));
    });
    // the component transform, then the DC level shift
    const tw = tx1 - tx0;
    const th2 = ty1 - ty0;
    if (params.mct === 1 && nc >= 3) {
      const [y, u, v] = planes;
      const rev = comps[0].sp.reversible;
      for (let i = 0; i < tw * th2; i++) {
        if (rev) {
          const g = y[i] - Math.floor((u[i] + v[i]) / 4);
          const r = v[i] + g;
          const bb = u[i] + g;
          y[i] = r;
          u[i] = g;
          v[i] = bb;
        } else {
          const yy = y[i];
          const cb = u[i];
          const cr = v[i];
          y[i] = yy + 1.402 * cr;
          u[i] = yy - 0.34413 * cb - 0.71414 * cr;
          v[i] = yy + 1.772 * cb;
        }
      }
    }
    for (let c = 0; c < nc; c++) {
      const prec = siz.comps[c].prec;
      const shift = siz.comps[c].signed ? 0 : 2 ** (prec - 1);
      const src = planes[c];
      const dst = images[c];
      const ox = tx0 - siz.xosiz;
      const oy = ty0 - siz.yosiz;
      for (let y = 0; y < th2; y++) {
        for (let x = 0; x < tw; x++) dst[(oy + y) * width + ox + x] = src[y * tw + x] + shift;
      }
    }
  }
  // unsigned integers of each component's precision (a signed one is offset up by half its range)
  const bits = siz.comps.map((c) => c.prec);
  const out: Int32Array[] = [];
  for (let c = 0; c < outPlanes; c++) {
    const max = 2 ** bits[c] - 1;
    const off = siz.comps[c].signed ? 2 ** (bits[c] - 1) : 0;
    const src = images[c];
    const dst = new Int32Array(src.length);
    for (let i = 0; i < src.length; i++) {
      const v = Math.round(src[i]) + off;
      dst[i] = v < 0 ? 0 : v > max ? max : v;
    }
    out.push(dst);
  }
  return { width, height, bits, planes: out };
}

// ---- the JP2 file (ITU-T T.800 Annex I) ----------------------------------------------------

interface Box {
  readonly type: string;
  readonly start: number;
  readonly end: number;
}

function boxes(b: Uint8Array, start: number, end: number): Box[] {
  const out: Box[] = [];
  let p = start;
  while (p + 8 <= end) {
    let len = u32(b, p);
    const type = String.fromCharCode(b[p + 4], b[p + 5], b[p + 6], b[p + 7]);
    let hdr = 8;
    if (len === 1) {
      len = u32(b, p + 8) * 4294967296 + u32(b, p + 12);
      hdr = 16;
    } else if (len === 0) {
      len = end - p;
    }
    if (len < hdr || p + len > end) throw new Error("JPEG 2000: a JP2 box runs past its container");
    out.push({ type, start: p + hdr, end: p + len });
    p += len;
  }
  return out;
}

const COLOUR_BY_ENUM: Record<number, JpxColour> = { 12: "cmyk", 16: "rgb", 17: "gray", 18: "sycc" };

interface Jp2 {
  /** the colour box's meaning, or null when the file has no enumerated colour space */
  colour: JpxColour | null;
  /** palette entries: NE rows of NPC values (bit depth of each column in `palBits`) */
  palette: { rows: number; cols: number; values: Uint32Array; palBits: number[] } | null;
  /** cmap: per output channel, the codestream component and the palette column (or -1 for direct) */
  cmap: { comp: number; column: number }[] | null;
  /** cdef: per output channel, its type (0 colour, 1 opacity, 2 premultiplied opacity) */
  cdef: Map<number, number>;
  codestream: Uint8Array;
}

function readJp2(b: Uint8Array): Jp2 {
  const top = boxes(b, 0, b.length);
  const jp2h = top.find((x) => x.type === "jp2h");
  const jp2c = top.find((x) => x.type === "jp2c");
  if (!jp2c) throw new Error("JPEG 2000: the JP2 file has no codestream box");
  const out: Jp2 = { colour: null, palette: null, cmap: null, cdef: new Map(), codestream: b.subarray(jp2c.start, jp2c.end) };
  if (!jp2h) return out;
  const sub = boxes(b, jp2h.start, jp2h.end);
  for (const x of sub) {
    const s = x.start;
    switch (x.type) {
      case "colr": {
        if (u8(b, s) === 1) out.colour = COLOUR_BY_ENUM[u32(b, s + 3)] ?? "unknown";
        break;
      }
      case "pclr": {
        const rows = u16(b, s);
        const cols = u8(b, s + 2);
        const palBits: number[] = [];
        for (let j = 0; j < cols; j++) palBits.push((u8(b, s + 3 + j) & 0x7f) + 1);
        let p = s + 3 + cols;
        const values = new Uint32Array(rows * cols);
        const bytesOf = palBits.map((n) => Math.ceil(n / 8));
        for (let e = 0; e < rows; e++) {
          for (let j = 0; j < cols; j++) {
            let v = 0;
            for (let k = 0; k < bytesOf[j]; k++) v = v * 256 + u8(b, p++);
            values[e * cols + j] = v;
          }
        }
        out.palette = { rows, cols, values, palBits };
        break;
      }
      case "cmap": {
        const n = (x.end - x.start) / 4;
        const map: { comp: number; column: number }[] = [];
        for (let k = 0; k < n; k++) {
          const q = s + 4 * k;
          const mtyp = u8(b, q + 2);
          map.push({ comp: u16(b, q), column: mtyp === 1 ? u8(b, q + 3) : -1 });
        }
        out.cmap = map;
        break;
      }
      case "cdef": {
        const n = u16(b, s);
        for (let k = 0; k < n; k++) {
          const q = s + 2 + 6 * k;
          out.cdef.set(u16(b, q), u16(b, q + 2));
        }
        break;
      }
      default:
        break;
    }
  }
  return out;
}

// ---- the picture -----------------------------------------------------------------------------

/**
 * Decodes a JPEG 2000 picture into integer planes, one per output channel: the palette and the component map of
 * a JP2 file applied (unless `palette` is false, which leaves each palette channel's raw index), the opacity
 * channel named. Throws an Error naming the part when it is not read.
 */
export function decodeJpxPlanesTs(data: Uint8Array, palette = true): JpxPlanes {
  let cs: Uint8Array;
  let jp2: Jp2 | null = null;
  if (data.length >= 2 && data[0] === 0xff && data[1] === 0x4f) cs = data;
  else if (data.length >= 12 && u32(data, 0) === 12 && u32(data, 4) === 0x6a502020) {
    jp2 = readJp2(data);
    cs = jp2.codestream;
  } else throw new Error("JPEG 2000: neither a codestream nor a JP2 file");
  const dec = decodeCodestream(cs);
  const n = dec.planes.length;
  let planes: Int32Array[] = dec.planes;
  let bits = dec.bits;
  if (jp2?.palette && !palette) {
    // the raw indices: one plane per codestream component the component map names, once each
    if (!jp2.cmap) throw new Error("JPEG 2000: a palette without a component map (cmap) is not read");
    const comps = [...new Set(jp2.cmap.map((m) => m.comp))];
    if (comps.some((c) => c >= n)) throw new Error("JPEG 2000: the component map names a component the codestream lacks");
    planes = comps.map((c) => dec.planes[c]);
    bits = comps.map((c) => dec.bits[c]);
    return { width: dec.width, height: dec.height, bits, planes, colour: "unknown", alpha: null, premultiplied: false };
  }
  if (jp2?.palette) {
    if (!jp2.cmap) throw new Error("JPEG 2000: a palette without a component map (cmap) is not read");
    const pal = jp2.palette;
    planes = jp2.cmap.map((m) => {
      if (m.comp >= n) throw new Error("JPEG 2000: the component map names a component the codestream lacks");
      if (m.column < 0) return dec.planes[m.comp];
      if (m.column >= pal.cols) throw new Error("JPEG 2000: the component map names a palette column the palette lacks");
      const src = dec.planes[m.comp];
      const out = new Int32Array(src.length);
      for (let i = 0; i < src.length; i++) {
        const e = Math.min(pal.rows - 1, Math.max(0, src[i]));
        out[i] = pal.values[e * pal.cols + m.column];
      }
      return out;
    });
    bits = jp2.cmap.map((m) => (m.column < 0 ? dec.bits[m.comp] : pal.palBits[m.column]));
  } else if (jp2?.cmap) {
    planes = jp2.cmap.map((m) => {
      if (m.comp >= n) throw new Error("JPEG 2000: the component map names a component the codestream lacks");
      return dec.planes[m.comp];
    });
    bits = jp2.cmap.map((m) => dec.bits[m.comp]);
  }
  let alpha: number | null = null;
  let premultiplied = false;
  if (jp2) {
    for (const [channel, type] of jp2.cdef) {
      if ((type === 1 || type === 2) && channel < planes.length) {
        alpha = channel;
        premultiplied = type === 2;
      }
    }
  }
  const colourChannels = planes.length - (alpha === null ? 0 : 1);
  // without an enumerated colour space, one channel is gray and three are taken as RGB
  let colour: JpxColour = jp2?.colour ?? (n === 1 ? "gray" : n === 3 ? "rgb" : "unknown");
  if (colour === "gray" && colourChannels !== 1) colour = "unknown";
  if (colour === "rgb" && colourChannels !== 3) colour = "unknown";
  if (colour === "cmyk" && colourChannels !== 4) colour = "unknown";
  if (colour === "sycc" && colourChannels !== 3) colour = "unknown";
  return { width: dec.width, height: dec.height, bits, planes, colour, alpha, premultiplied };
}

/** One value as an 8-bit sample: rounded down from `bits` bits, or scaled up from fewer. */
function toByte(v: number, bits: number): number {
  if (bits === 8) return v;
  if (bits > 8) {
    const x = (v + (1 << (bits - 9))) >> (bits - 8);
    return x > 255 ? 255 : x;
  }
  return Math.round((v * 255) / ((1 << bits) - 1));
}

/**
 * Decodes a JPEG 2000 picture to 8-bit samples, interleaved, for the PDF reader: the same colour-space and SMask
 * path a DCT picture takes. A signed component is offset to unsigned before scaling.
 */
export function decodeJpxTs(data: Uint8Array): JpxImage {
  const p = decodeJpxPlanesTs(data);
  const n = p.planes.length;
  const size = p.width * p.height;
  const samples = new Uint8Array(size * n);
  for (let c = 0; c < n; c++) {
    const src = p.planes[c];
    const bits = p.bits[c];
    for (let i = 0; i < size; i++) samples[i * n + c] = toByte(src[i], bits);
  }
  return { width: p.width, height: p.height, components: n, bits: p.bits, samples, colour: p.colour, alpha: p.alpha, premultiplied: p.premultiplied };
}

/**
 * A JPEG 2000 picture split the way a PDF picture takes it: the colour channels as 8-bit samples (sYCC turned to RGB
 * with the chroma centred on 128, as T.800 Annex G and the sYCC colour space give it) and the opacity channel, if
 * any, as one 8-bit value a pixel. A picture whose colour is not known is refused, so the caller can count it.
 */
export interface JpxSplit {
  readonly width: number;
  readonly height: number;
  readonly colour: "gray" | "rgb" | "cmyk";
  readonly channels: 1 | 3 | 4;
  readonly samples: Uint8Array;
  readonly alpha: Uint8Array | null;
  readonly premultiplied: boolean;
}

/**
 * A one-component JPEG 2000 picture's samples as palette indices for a PDF Indexed colour space, which takes the
 * place of the file's own palette (pclr): each raw value as it is (not scaled to 8 bits), clamped to 0 to 255.
 */
export function splitJpxIndexTs(data: Uint8Array): { readonly width: number; readonly height: number; readonly samples: Uint8Array } {
  const p = decodeJpxPlanesTs(data, false);
  if (p.planes.length !== 1) throw new Error("JPEG 2000: an Indexed picture with more than one component is not read");
  const src = p.planes[0];
  const samples = new Uint8Array(src.length);
  for (let i = 0; i < src.length; i++) samples[i] = src[i] < 0 ? 0 : src[i] > 255 ? 255 : src[i];
  return { width: p.width, height: p.height, samples };
}

export function splitJpxTs(data: Uint8Array): JpxSplit {
  const img = decodeJpxTs(data);
  const n = img.components;
  const colourIdx: number[] = [];
  for (let c = 0; c < n; c++) if (c !== img.alpha) colourIdx.push(c);
  const nc = colourIdx.length;
  const want = img.colour === "sycc" ? "rgb" : img.colour;
  if (want === "unknown" || (want === "gray" && nc !== 1) || (want === "rgb" && nc !== 3) || (want === "cmyk" && nc !== 4)) {
    throw new Error("JPEG 2000: the colour channels have no colour space this reader knows");
  }
  const size = img.width * img.height;
  const samples = new Uint8Array(size * nc);
  for (let i = 0; i < size; i++) {
    for (let k = 0; k < nc; k++) samples[i * nc + k] = img.samples[i * n + colourIdx[k]];
  }
  if (img.colour === "sycc") {
    // sYCC: Y, then Cb and Cr centred on 128; RGB is Y + 1.402 Cr', Y - 0.344136 Cb' - 0.714136 Cr', Y + 1.772 Cb'
    const clamp = (v: number): number => (v < 0 ? 0 : v > 255 ? 255 : Math.round(v));
    for (let i = 0; i < size; i++) {
      const y = samples[i * 3];
      const cb = samples[i * 3 + 1] - 128;
      const cr = samples[i * 3 + 2] - 128;
      samples[i * 3] = clamp(y + 1.402 * cr);
      samples[i * 3 + 1] = clamp(y - 0.344136 * cb - 0.714136 * cr);
      samples[i * 3 + 2] = clamp(y + 1.772 * cb);
    }
  }
  let alpha: Uint8Array | null = null;
  if (img.alpha !== null) {
    alpha = new Uint8Array(size);
    for (let i = 0; i < size; i++) alpha[i] = img.samples[i * n + img.alpha];
  }
  return { width: img.width, height: img.height, colour: want, channels: nc as 1 | 3 | 4, samples, alpha, premultiplied: img.premultiplied };
}

// the routed names: pdf.wasm decodes the picture whole (ops 20 to 23, pdf/rust/src/jpx); the TypeScript above is the
// fallback without it, or once the module has trapped
/** The integer planes of a JPEG 2000 picture (decodeJpxPlanesTs). */
export function decodeJpxPlanes(data: Uint8Array, palette = true): JpxPlanes {
  const planes = wasm.call(20, [data, palette]);
  return planes === NO_WASM ? decodeJpxPlanesTs(data, palette) : (planes as JpxPlanes);
}

/** A JPEG 2000 picture as 8-bit samples (decodeJpxTs). */
export function decodeJpx(data: Uint8Array): JpxImage {
  const img = wasm.call(21, [data]);
  return img === NO_WASM ? decodeJpxTs(data) : (img as JpxImage);
}

/** A one-component picture's raw palette indices (splitJpxIndexTs). */
export function splitJpxIndex(data: Uint8Array): { readonly width: number; readonly height: number; readonly samples: Uint8Array } {
  const idx = wasm.call(22, [data]);
  return idx === NO_WASM ? splitJpxIndexTs(data) : (idx as { width: number; height: number; samples: Uint8Array });
}

/** A picture split as a PDF takes it (splitJpxTs). */
export function splitJpx(data: Uint8Array): JpxSplit {
  const split = wasm.call(23, [data]);
  return split === NO_WASM ? splitJpxTs(data) : (split as JpxSplit);
}
