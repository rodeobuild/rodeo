// Big-endian reading over a byte array for the PSD reader. Every read checks the bounds and names
// what was cut short, so a damaged file fails with a plain reason. No DOM here.

/** A cursor over bytes: reads move `pos` forward and stop at `end`. */
export class Reader {
  readonly bytes: Uint8Array;
  private readonly view: DataView;
  pos: number;
  readonly end: number;

  constructor(bytes: Uint8Array, pos = 0, end = bytes.length) {
    this.bytes = bytes;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    this.pos = pos;
    this.end = end;
  }

  /** bytes left before `end` */
  left(): number {
    return this.end - this.pos;
  }

  /** Throws unless `n` more bytes are there. */
  need(n: number, what: string): void {
    if (n < 0 || this.pos + n > this.end) throw new Error(`the file is cut short (${what})`);
  }

  u8(what = "a number"): number {
    this.need(1, what);
    return this.bytes[this.pos++];
  }

  u16(what = "a number"): number {
    this.need(2, what);
    const v = this.view.getUint16(this.pos);
    this.pos += 2;
    return v;
  }

  i16(what = "a number"): number {
    this.need(2, what);
    const v = this.view.getInt16(this.pos);
    this.pos += 2;
    return v;
  }

  u32(what = "a number"): number {
    this.need(4, what);
    const v = this.view.getUint32(this.pos);
    this.pos += 4;
    return v;
  }

  i32(what = "a number"): number {
    this.need(4, what);
    const v = this.view.getInt32(this.pos);
    this.pos += 4;
    return v;
  }

  f32(what = "a number"): number {
    this.need(4, what);
    const v = this.view.getFloat32(this.pos);
    this.pos += 4;
    return v;
  }

  f64(what = "a number"): number {
    this.need(8, what);
    const v = this.view.getFloat64(this.pos);
    this.pos += 8;
    return v;
  }

  u64(what = "a length"): number {
    const hi = this.u32(what);
    const lo = this.u32(what);
    const v = hi * 4294967296 + lo;
    if (v > Number.MAX_SAFE_INTEGER) throw new Error(`a length is too large to read (${what})`);
    return v;
  }

  /** A length: 4 bytes in a PSD, 8 in a PSB (when `big`). */
  len(big: boolean, what = "a length"): number {
    return big ? this.u64(what) : this.u32(what);
  }

  /** Four ASCII letters ("8BIM", "lsct"). */
  sig(what = "a tag"): string {
    this.need(4, what);
    const s = String.fromCharCode(this.bytes[this.pos], this.bytes[this.pos + 1], this.bytes[this.pos + 2], this.bytes[this.pos + 3]);
    this.pos += 4;
    return s;
  }

  skip(n: number, what = "data"): void {
    this.need(n, what);
    this.pos += n;
  }

  /** The next n bytes, without a copy. */
  take(n: number, what = "data"): Uint8Array {
    this.need(n, what);
    const s = this.bytes.subarray(this.pos, this.pos + n);
    this.pos += n;
    return s;
  }

  /** A reader over the next n bytes; this reader moves past them. */
  sub(n: number, what = "data"): Reader {
    const start = this.pos;
    this.skip(n, what);
    return new Reader(this.bytes, start, start + n);
  }

  /**
   * A Pascal string: a length byte, the bytes, then zeros so the whole field (length byte
   * included) is a multiple of `pad` bytes. Read as Latin-1.
   */
  pascal(pad: number, what = "a name"): string {
    const n = this.u8(what);
    const bytes = this.take(n, what);
    let s = "";
    for (let i = 0; i < n; i++) s += String.fromCharCode(bytes[i]);
    const rem = (1 + n) % pad;
    if (rem !== 0) this.skip(pad - rem, what);
    return s;
  }
}

/** Keys whose additional-information length is 8 bytes in a PSB. */
export const LONG_KEYS: ReadonlySet<string> = new Set([
  "LMsk", "Lr16", "Lr32", "Layr", "Mt16", "Mt32", "Mtrn", "Alph", "FMsk", "lnk2", "FEid", "FXid", "PxSD",
]);

/** A UTF-16 big-endian string of `count` characters. */
export function unicodeChars(r: Reader, count: number, what = "a name"): string {
  const bytes = r.take(count * 2, what);
  return new TextDecoder("utf-16be").decode(bytes);
}
