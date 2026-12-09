// The bit level of a U3D file (ECMA-363 clause 10, the bit encoding algorithm), the reading side. Bits are taken
// least significant first from each byte, as a little-endian bit stream is. A compressed value is read by the
// arithmetic decoder below, which keeps a histogram per compression context: static contexts are a uniform range
// of R symbols (R from the context number), dynamic ones count the symbols written to them, and symbol 0 is the
// escape that says the value follows uncompressed. The decoder follows ralovich/u3d's compression.rs (MIT; see
// web/public/licences/u3d-ralovich.txt), checked against the spec's clause 10.4 by hand. Reads past the end of the
// data give zeros inside the arithmetic decoder's look-ahead, and throw everywhere else.

/** Context numbers: 0 is the 8-bit static context, below STATIC_FULL the dynamic ones, from STATIC_FULL + R the static range R. */
export const CONTEXT8 = 0;
export const STATIC_FULL = 0x0400;
export const MAX_RANGE = STATIC_FULL + 0x3fff;
/** the dynamic context of a mesh's shading IDs (U3dContextKind::cShading in ralovich/u3d) */
export const C_SHADING = 10;

const f32View = new DataView(new ArrayBuffer(4));

/** A cursor over a block's bytes, in bits. */
export class U3dBits {
  /** the position, in bits from the start of the data */
  pos = 0;

  constructor(readonly data: Uint8Array) {}

  get endBits(): number {
    return this.data.length * 8;
  }

  /** one bit at a bit position, 0 past the end */
  bitAt(at: number): number {
    const i = at >>> 3;
    return i < this.data.length ? (this.data[i] >>> (at & 7)) & 1 : 0;
  }

  /** `n` bits, least significant first, as an unsigned number */
  bits(n: number): number {
    if (this.pos + n > this.endBits) throw new Error("the U3D block ends early");
    let v = 0;
    for (let i = 0; i < n; i++) v += this.bitAt(this.pos + i) * 2 ** i;
    this.pos += n;
    return v;
  }

  u8(): number {
    return this.bits(8);
  }

  u16(): number {
    const lo = this.u8();
    return lo | (this.u8() << 8);
  }

  u32(): number {
    const lo = this.u16();
    return lo + this.u16() * 0x10000;
  }

  i16(): number {
    const v = this.u16();
    return v >= 0x8000 ? v - 0x10000 : v;
  }

  f32(): number {
    f32View.setUint32(0, this.u32(), true);
    return f32View.getFloat32(0, true);
  }

  f64(): number {
    const lo = this.u32();
    const hi = this.u32();
    const view = new DataView(new ArrayBuffer(8));
    view.setUint32(0, lo, true);
    view.setUint32(4, hi, true);
    return view.getFloat64(0, true);
  }

  /** a U3D string: a U16 byte count, then UTF-8 */
  str(): string {
    const n = this.u16();
    if (this.pos % 8 !== 0) throw new Error("a U3D string is not byte aligned");
    const start = this.pos >>> 3;
    if (start + n > this.data.length) throw new Error("the U3D block ends early");
    this.pos += n * 8;
    return new TextDecoder().decode(this.data.subarray(start, start + n));
  }

  /** skip to a 32-bit boundary of the data, as the modifier chain's padding does */
  align4(): void {
    while (((this.pos >>> 3) & 3) !== 0) this.pos += 8;
  }
}

const SWAP8 = [0, 8, 4, 12, 2, 10, 6, 14, 1, 9, 5, 13, 3, 11, 7, 15];

/** a byte's bits in reverse order (the uncompressed U8 is sent this way) */
function swapBits8(v: number): number {
  return (SWAP8[v & 0xf] << 4) | SWAP8[v >>> 4];
}

const HALF = 0x8000;
const NOT_HALF = 0x7fff;
const QUARTER = 0x4000;
const NOT_THREE_QUARTER = 0x3fff;
const READ_COUNT = [4, 3, 2, 2, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0];
const FAST_NOT_MASK = [0xffff, 0x7fff, 0x3fff, 0x1fff, 0x0fff];
const ELEPHANT = 0x1fff;
const MAX_SYMBOL = 0xffff;

/** a dynamic histogram: symbol 0 is the escape, counted from 1 */
class Histogram {
  readonly counts = new Map<number, number>([[0, 1]]);

  total(): number {
    let t = 0;
    for (const c of this.counts.values()) t += c;
    return t;
  }

  /** the symbols in order, with each one's cumulative frequency below it */
  ordered(): { sym: number; cum: number; freq: number }[] {
    const keys = [...this.counts.keys()].sort((a, b) => a - b);
    let cum = 0;
    return keys.map((sym) => {
      const freq = this.counts.get(sym) ?? 0;
      const row = { sym, cum, freq };
      cum += freq;
      return row;
    });
  }

  add(sym: number): void {
    if (this.total() >= ELEPHANT) {
      for (const [k, c] of this.counts) this.counts.set(k, c >>> 1);
      this.counts.set(0, (this.counts.get(0) ?? 0) + 1);
    }
    this.counts.set(sym, (this.counts.get(sym) ?? 0) + 1);
  }
}

/** The arithmetic decoder and the histograms of one U3D file, with the state of the block being read. */
export class U3dDecoder {
  private low = 0;
  private high = 0xffff;
  private under = 0;
  private readonly hists = new Map<number, Histogram>();
  /** no_compression: the file's profile says its values are not compressed */
  noCompression = false;

  /** a fresh arithmetic state for the next block, as the spec's initialisation (10.4.3) */
  resetState(): void {
    this.low = 0;
    this.high = 0xffff;
    this.under = 0;
  }

  /** a fresh coding state for a block: the arithmetic state and every histogram (each block is its own stream) */
  reset(): void {
    this.resetState();
    this.hists.clear();
  }

  /** a context's histograms are dropped after the block that used them (ralovich/u3d releases the shading one) */
  release(ctx: number): void {
    this.hists.delete(ctx);
  }

  private static isDynamic(ctx: number): boolean {
    return ctx < STATIC_FULL && ctx !== CONTEXT8;
  }

  /** whether a value in this context is arithmetic coded (the static range above 0x3FFE is written uncompressed) */
  static isCompressed(ctx: number): boolean {
    return ctx < MAX_RANGE && ctx !== CONTEXT8;
  }

  private total(ctx: number): number {
    if (U3dDecoder.isDynamic(ctx)) return this.hists.get(ctx)?.total() ?? 1;
    if (ctx === CONTEXT8) return 256;
    return ctx - STATIC_FULL;
  }

  private symbolFor(ctx: number, f: number, total: number): number {
    if (U3dDecoder.isDynamic(ctx)) {
      const h = this.hists.get(ctx);
      if (!h) return 0;
      if (f > 0 && total >= f) {
        let value = 0;
        for (const row of h.ordered()) {
          if (row.cum <= f) value = row.sym;
          else break;
        }
        return value;
      }
      return 0;
    }
    return f + 1;
  }

  /** the arithmetic symbol at a position: 0 is the escape, anything else is the symbol (value + 1) */
  readSymbol(b: U3dBits, ctx: number): number {
    const pos = b.pos;
    // a symbol that starts past the block's last bit is the data running out: the look-ahead reads zeros, but a corrupt
    // count could keep asking for symbols that never end, so stop here (no valid block starts a symbol past its end)
    if (pos > b.endBits) throw new Error("the U3D block ends early");
    // the 16-bit code: its top bit is the bit at the position, the rest the 15 bits after the pending underflow bits
    let rest = 0;
    const at = pos + 1 + this.under;
    for (let i = 0; i < 15; i++) rest = rest * 2 + b.bitAt(at + i);
    const code = (b.bitAt(pos) << 15) | rest;
    if (U3dDecoder.isDynamic(ctx) && !this.hists.has(ctx)) this.hists.set(ctx, new Histogram());

    const total = this.total(ctx);
    if (total < 1) throw new Error("the U3D histogram is empty");
    if (this.low > this.high) throw new Error("the U3D arithmetic range is inverted");
    const range = this.high + 1 - this.low;
    if (range <= 0) throw new Error("the U3D arithmetic range is empty");
    if (this.low > code) throw new Error("the U3D arithmetic state is out of step");

    const codeCum = Math.floor((total * (1 + code - this.low) - 1) / range);
    const value = this.symbolFor(ctx, codeCum, total);

    let valueCum: number;
    let valueFreq: number;
    if (U3dDecoder.isDynamic(ctx)) {
      const row = this.hists.get(ctx)?.ordered().find((r) => r.sym === value);
      valueCum = row?.cum ?? 0;
      valueFreq = row?.freq ?? 0;
    } else {
      valueCum = value - 1;
      valueFreq = 1;
    }

    let low = this.low;
    let high = (low - 1 + Math.floor((range * (valueCum + valueFreq)) / total)) >>> 0;
    low += Math.floor((range * valueCum) / total);

    if (U3dDecoder.isDynamic(ctx) && value < MAX_SYMBOL) this.addSymbol(ctx, value);

    let bitCount = READ_COUNT[((low >>> 12) ^ (high >>> 12)) & 0xf];
    low &= FAST_NOT_MASK[bitCount];
    high &= FAST_NOT_MASK[bitCount];
    high = (high << bitCount) | ((1 << bitCount) - 1);
    low = low << bitCount;

    let maskedLow = HALF & low;
    let maskedHigh = HALF & high;
    while ((maskedLow | maskedHigh) === 0 || (maskedLow === HALF && maskedHigh === HALF)) {
      low = (NOT_HALF & low) * 2;
      high = (NOT_HALF & high) * 2 + 1;
      maskedLow = HALF & low;
      maskedHigh = HALF & high;
      bitCount += 1;
    }
    const savedLow = maskedLow;
    const savedHigh = maskedHigh;
    if (bitCount > 0) {
      bitCount += this.under;
      this.under = 0;
    }

    maskedLow = QUARTER & low;
    maskedHigh = QUARTER & high;
    let underflow = 0;
    while (maskedLow === QUARTER && maskedHigh === 0) {
      low &= NOT_THREE_QUARTER;
      high &= NOT_THREE_QUARTER;
      low = low * 2;
      high = high * 2 + 1;
      maskedLow = QUARTER & low;
      maskedHigh = QUARTER & high;
      underflow += 1;
    }

    this.under += underflow;
    low |= savedLow;
    high |= savedHigh;
    this.low = low >>> 0;
    this.high = high >>> 0;
    b.pos = pos + (bitCount & 0xff);
    return value;
  }

  private addSymbol(ctx: number, symbol: number): void {
    let h = this.hists.get(ctx);
    if (!h) {
      h = new Histogram();
      this.hists.set(ctx, h);
    }
    h.add(symbol);
  }

  /** an uncompressed U8, as the spec's escape writes it: its bits reversed, sent as a symbol of the 8-bit context */
  private readU8(b: U3dBits): number {
    if (this.noCompression) return b.u8();
    const v = this.readSymbol(b, CONTEXT8) - 1;
    return swapBits8(v);
  }

  private readU16(b: U3dBits): number {
    const lo = this.readU8(b);
    return lo | (this.readU8(b) << 8);
  }

  private readU32(b: U3dBits): number {
    const lo = this.readU16(b);
    return lo + this.readU16(b) * 0x10000;
  }

  /** a compressed U8 in a context, the escape case read as an uncompressed U8 */
  readCompressedU8(b: U3dBits, ctx: number): number {
    if (!this.noCompression && U3dDecoder.isCompressed(ctx)) {
      const sym = this.readSymbol(b, ctx);
      if (sym !== 0) return sym - 1;
      const v = this.readU8(b);
      if (U3dDecoder.isDynamic(ctx) && v + 1 < MAX_SYMBOL) this.addSymbol(ctx, v + 1);
      return v;
    }
    return b.u8();
  }

  /** a compressed U16 in a context, the escape case read as an uncompressed U16 */
  readCompressedU16(b: U3dBits, ctx: number): number {
    if (!this.noCompression && U3dDecoder.isCompressed(ctx)) {
      const sym = this.readSymbol(b, ctx);
      if (sym !== 0) return sym - 1;
      const v = this.readU16(b);
      if (U3dDecoder.isDynamic(ctx) && v + 1 < MAX_SYMBOL) this.addSymbol(ctx, v + 1);
      return v;
    }
    return b.u16();
  }

  /** a compressed U32 in a context, the escape case read as an uncompressed U32 */
  readCompressedU32(b: U3dBits, ctx: number): number {
    if (!this.noCompression && U3dDecoder.isCompressed(ctx)) {
      const sym = this.readSymbol(b, ctx);
      if (sym !== 0) return sym - 1;
      const v = this.readU32(b);
      if (U3dDecoder.isDynamic(ctx) && v + 1 < MAX_SYMBOL) this.addSymbol(ctx, v + 1);
      return v;
    }
    return b.u32();
  }
}
