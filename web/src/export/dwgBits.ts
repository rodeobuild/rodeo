// The bit writer for the DWG R2000 streams: the inverse of the bit reader (class Bits in import/dwg.ts),
// one method per coded type the spec names. Bits go out most significant first, as the reader takes them.
// A raw byte (RC) or a raw number (RS, RL, RD) is written at whatever bit the stream is on; the stream is
// padded with zero bits to a byte only when the object or section ends (align).

/** A point's three coordinates, as the bit-coded 3BD and BE types take them. */
export interface Vec3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/** The scratch for the raw double and the default-relative doubles: a double's eight little-endian bytes. */
const scratch = new DataView(new ArrayBuffer(8));

/** The eight little-endian bytes of a double. */
function doubleBytes(v: number): number[] {
  scratch.setFloat64(0, v, true);
  return Array.from({ length: 8 }, (_, k) => scratch.getUint8(k));
}

/**
 * A handle reference's code (the high nibble of its form byte), in the names of the Open Design Specification:
 * 2 soft owner, 3 hard owner, 4 soft pointer and 5 hard pointer (DXF's group codes 350, 360, 330 and 340). The reader takes codes 2 to 5 as absolute handles, so the code only matters to AutoCAD.
 */
export const HANDLE = {
  softOwner: 2,
  hardOwner: 3,
  softPointer: 4,
  hardPointer: 5,
} as const;

/** The bit stream being written: bytes filled from the top bit down, with the count of bits written. */
export class BitWriter {
  private bytes: number[] = [];
  private count = 0;

  /** The number of bits written so far. */
  get length(): number {
    return this.count;
  }

  /** One bit, 1 for true or a non-zero number. */
  bit(v: number | boolean): void {
    const on = v === true || (typeof v === "number" && v !== 0);
    const p = this.count++;
    if ((p & 7) === 0) this.bytes.push(0);
    if (on) this.bytes[p >> 3] |= 0x80 >> (p & 7);
  }

  /** Two bits, BB: the value's high bit first. */
  bb(v: number): void {
    if (v < 0 || v > 3 || !Number.isInteger(v)) throw new Error(`a two-bit code cannot hold ${v}`);
    this.bit(v & 2);
    this.bit(v & 1);
  }

  /** Eight bits as a raw byte (RC), at any bit position. */
  rc(v: number): void {
    const b = v & 0xff;
    for (let k = 7; k >= 0; k--) this.bit((b >> k) & 1);
  }

  /** A 16-bit little-endian value (RS), signed or not. */
  rs(v: number): void {
    const u = v & 0xffff;
    this.rc(u & 0xff);
    this.rc(u >> 8);
  }

  /** A 32-bit little-endian value (RL), signed or not. */
  rl(v: number): void {
    const u = v >>> 0;
    this.rc(u & 0xff);
    this.rc((u >> 8) & 0xff);
    this.rc((u >> 16) & 0xff);
    this.rc(u >>> 24);
  }

  /** A raw little-endian double (RD). */
  rd(v: number): void {
    for (const b of doubleBytes(v)) this.rc(b);
  }

  /** BS: a bit short, coded 00 (a 16-bit value), 01 (one byte), 10 (zero) or 11 (256). */
  bs(v: number): void {
    if (v === 0) this.bb(2);
    else if (v === 256) this.bb(3);
    else if (v > 0 && v < 256) {
      this.bb(1);
      this.rc(v);
    } else {
      this.bb(0);
      this.rs(v);
    }
  }

  /** BL: a bit long, coded 00 (a 32-bit value), 01 (one byte), 10 (zero). */
  bl(v: number): void {
    if (v === 0) this.bb(2);
    else if (v > 0 && v < 256) {
      this.bb(1);
      this.rc(v);
    } else {
      this.bb(0);
      this.rl(v);
    }
  }

  /** BD: a bit double, coded 00 (a raw double), 01 (1.0) or 10 (0.0). */
  bd(v: number): void {
    if (v === 1) this.bb(1);
    else if (v === 0) this.bb(2);
    else {
      this.bb(0);
      this.rd(v);
    }
  }

  /**
   * DD: a double given as a change to a default. 00 is the default itself; 01 replaces its first four bytes;
   * 10 replaces bytes four and five, then the first four; 11 is a raw double. The shortest form that gives the
   * value is written, as the reader takes it.
   */
  dd(v: number, def: number): void {
    if (Object.is(v, def)) {
      this.bb(0);
      return;
    }
    const vb = doubleBytes(v);
    const db = doubleBytes(def);
    if (vb.slice(4, 8).every((b, k) => b === db[4 + k])) {
      this.bb(1);
      for (let k = 0; k < 4; k++) this.rc(vb[k]);
    } else if (vb[6] === db[6] && vb[7] === db[7]) {
      this.bb(2);
      this.rc(vb[4]);
      this.rc(vb[5]);
      for (let k = 0; k < 4; k++) this.rc(vb[k]);
    } else {
      this.bb(3);
      this.rd(v);
    }
  }

  /** 2RD: a point of two raw doubles. */
  rd2(x: number, y: number): void {
    this.rd(x);
    this.rd(y);
  }

  /** 3BD: a point of three bit doubles. */
  bd3(p: Vec3): void {
    this.bd(p.x);
    this.bd(p.y);
    this.bd(p.z);
  }

  /** BT: a thickness, one bit for zero, else a bit double. */
  bt(v: number): void {
    if (v === 0) this.bit(1);
    else {
      this.bit(0);
      this.bd(v);
    }
  }

  /** BE: an extrusion, one bit for the normal (0, 0, 1), else three bit doubles. */
  be(n: Vec3): void {
    if (n.x === 0 && n.y === 0 && n.z === 1) this.bit(1);
    else {
      this.bit(0);
      this.bd3(n);
    }
  }

  /** MC: an unsigned modular char, seven bits a byte with the high bit to say more follow. */
  mc(v: number): void {
    if (!Number.isInteger(v) || v < 0) throw new Error(`a modular char cannot hold ${v}`);
    let rest = v;
    const groups: number[] = [];
    do {
      groups.push(rest % 128);
      rest = Math.floor(rest / 128);
    } while (rest > 0);
    groups.forEach((g, k) => this.rc(k < groups.length - 1 ? g | 0x80 : g));
  }

  /**
   * H: a handle reference. The form byte holds the reference code in its high nibble and the number of value
   * bytes in its low nibble; the value follows big-endian with no leading zero bytes (none for the null handle).
   */
  h(code: number, handle: number): void {
    if (!Number.isInteger(handle) || handle < 0) throw new Error(`a handle cannot be ${handle}`);
    const bytes: number[] = [];
    for (let rest = handle; rest > 0; rest = Math.floor(rest / 256)) bytes.unshift(rest % 256);
    if (bytes.length > 15) throw new Error(`handle ${handle} is too large`);
    this.rc((code << 4) | bytes.length);
    for (const b of bytes) this.rc(b);
  }

  /**
   * TV: a text, a 16-bit count and that many bytes of the drawing's code page. Characters above 255 cannot be
   * written in a code page and are written as "?".
   */
  tv(s: string): void {
    const bytes = Array.from(s, (ch) => (ch.charCodeAt(0) <= 0xff ? ch.charCodeAt(0) : 0x3f));
    if (bytes.length > 0x7fff) throw new Error("a text is too long for a DWG text field");
    this.bs(bytes.length);
    for (const b of bytes) this.rc(b);
  }

  /** Writes a whole byte stream in, from the bit the stream is on (used for the raw bytes of a section). */
  raw(bytes: Uint8Array): void {
    for (const b of bytes) this.rc(b);
  }

  /** Pads with zero bits to the next byte boundary. */
  align(): void {
    while (this.count % 8 !== 0) this.bit(0);
  }

  /** Appends another stream's bits in order. */
  append(other: BitWriter): void {
    for (let p = 0; p < other.count; p++) this.bit((other.bytes[p >> 3] >> (7 - (p & 7))) & 1);
  }

  /** The bytes written, padded with zero bits to a whole byte. */
  finish(): Uint8Array {
    const out = new Uint8Array(Math.ceil(this.count / 8));
    out.set(this.bytes.slice(0, out.length));
    return out;
  }
}

/**
 * The CRC-16 the DWG sections, headers and objects carry: the reflected polynomial 0xA001 with the seed
 * 0xC0C1 for R2000 (the value is stored little-endian after the bytes it covers).
 */
export function crc16(bytes: Uint8Array, seed = 0xc0c1): number {
  let c = seed;
  for (const x of bytes) {
    let t = (c ^ x) & 0xff;
    for (let k = 0; k < 8; k++) t = t & 1 ? (t >>> 1) ^ 0xa001 : t >>> 1;
    c = ((c >>> 8) ^ t) & 0xffff;
  }
  return c;
}

/** The 16-byte sentinels that bracket the R2000 sections and the file's header (their bytes as the files give them). */
export const SENTINEL = {
  headerStart: [0xcf, 0x7b, 0x1f, 0x23, 0xfd, 0xde, 0x38, 0xa9, 0x5f, 0x7c, 0x68, 0xb8, 0x4e, 0x6d, 0x33, 0x5f],
  headerEnd: [0x30, 0x84, 0xe0, 0xdc, 0x02, 0x21, 0xc7, 0x56, 0xa0, 0x83, 0x97, 0x47, 0xb1, 0x92, 0xcc, 0xa0],
  classesStart: [0x8d, 0xa1, 0xc4, 0xb8, 0xc4, 0xa9, 0xf8, 0xc5, 0xc0, 0xdc, 0xf4, 0x5f, 0xe7, 0xcf, 0xb6, 0x8a],
  classesEnd: [0x72, 0x5e, 0x3b, 0x47, 0x3b, 0x56, 0x07, 0x3a, 0x3f, 0x23, 0x0b, 0xa0, 0x18, 0x30, 0x49, 0x75],
  fileHeaderEnd: [0x95, 0xa0, 0x4e, 0x28, 0x99, 0x82, 0x1a, 0xe5, 0x5e, 0x41, 0xe0, 0x5f, 0x9d, 0x3a, 0x4d, 0x00],
  imageStart: [0x1f, 0x25, 0x6d, 0x07, 0xd4, 0x36, 0x28, 0x28, 0x9d, 0x57, 0xca, 0x3f, 0x9d, 0x44, 0x10, 0x2b],
} as const;
