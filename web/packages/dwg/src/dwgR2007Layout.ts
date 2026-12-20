// The bit layout of the R2007 (AC1021) header section, worked out bit by bit: where the data stream's
// variables end, where the string stream starts and how far its texts reach, where the handle stream
// begins, and what follows the handles before the section's end. read.ts's readHeader reads the header
// one way; this file walks the same list in the two streams on its own, so the two can be compared.
//
// The section (its bytes from the sentinel, as read.ts's `sectionsOf` gives them): a 16-byte sentinel, the
// section's size RL (bytes, counted from the data-size RL), the data-size RL (bits, its own 32 bits
// included, so the data stream is [160, 160 + size) and its last bit is the string stream's flag), the data
// items from bit 192, the handle stream after the flag, a 1-bit pad, a tail of 9 or 10 bytes, the CRC-16 of
// bytes 16 up to the content's end, and the end sentinel. See docs/formats/dwg.md for the proof per file.

import { NO_WASM } from "@rodeo.build/format";
import { headerItemsFor, type HeaderItem } from "./dwgHeader.ts";
import { wasm } from "./wasm.ts";

/** AutoCAD's version code for R2007 (AC1021). */
const R2007 = 1021;

/** The data-size RL's own bit: after the 16-byte sentinel and the section's size RL. */
const DATA_SIZE_BIT = (16 + 4) * 8;

/** The first data item's bit: after the data-size RL. */
const DATA_START_BIT = DATA_SIZE_BIT + 32;

/**
 * The four short values at the end of the list. The R2007 data stream does not hold them: their bits are the string
 * stream's first bits (see r2007HeaderMeeting). The walk reads them as data, as readHeader does, so its `dataEnd` is
 * the reader's end, and `dataEndBeforeTrailingShorts` is where the data really ends.
 */
const TRAILING_SHORTS = ["UNKNOWN_BS_1", "UNKNOWN_BS_2", "UNKNOWN_BS_3", "UNKNOWN_BS_4"];

/** Where the R2007 header's streams lie. Every position is a bit in the section. */
export interface R2007HeaderLayout {
  /** the section's size RL: the bytes from the data-size RL to the CRC */
  readonly sizeBytes: number;
  /** the data-size RL, in bits, its own 32 bits included */
  readonly dataSizeBits: number;
  /** the bit of the string stream's flag: the data stream's last bit */
  readonly flag: number;
  /** whether the flag is set, so the string stream is there */
  readonly hasStrings: boolean;
  /** the string stream's size in bits, from the 16-bit (or 32-bit, when the top bit is set) field before the flag */
  readonly stringSize: number;
  /** the bit where the string stream starts: its size field ends where the flag's 16 bits begin */
  readonly stringStart: number;
  /** the bit where the string stream's size field begins (flag - 16 bits, or flag - 32 for a long size) */
  readonly stringEnd: number;
  /** the bit where the handle stream starts: the bit after the flag */
  readonly handlesStart: number;
  /** the bit where the section's content ends: the data-size RL's bit plus 8 times the size */
  readonly contentEnd: number;
  /** the CRC-16 stored after the content (little endian), and the CRC computed over bytes 16 up to the content's end */
  readonly crcStored: number;
  readonly crcComputed: number;
}

/** What the walk of the header's list found: where the data items end, and where the texts end in the string stream. */
export interface R2007HeaderMeeting {
  readonly layout: R2007HeaderLayout;
  /** the bit where the last data item of the list ends, the four trailing shorts included */
  readonly dataEnd: number;
  /** the bit where the data items end when the four trailing shorts are left out: where the string stream begins */
  readonly dataEndBeforeTrailingShorts: number;
  /** the bit where the last text ends in the string stream, when the walk reads every text from its start */
  readonly stringWalkEnd: number;
  /** how many texts the walk read from the string stream */
  readonly textCount: number;
  /** the four trailing shorts' values, as the data stream holds them (empty when the list has none) */
  readonly trailingShorts: readonly number[];
}

/** A bit reader over the section, most significant bit first, as the DWG bit streams are. */
class Cursor {
  constructor(
    private readonly buf: Uint8Array,
    public pos: number,
  ) {}

  bit(): number {
    const p = this.pos++;
    if (p >> 3 >= this.buf.length) throw new Error("the header runs past its section");
    return (this.buf[p >> 3] >> (7 - (p & 7))) & 1;
  }

  bits(n: number): number {
    let v = 0;
    for (let k = 0; k < n; k++) v = v * 2 + this.bit();
    return v;
  }

  /** a raw little-endian unsigned integer of n bytes (RL is four, RS two), each byte eight bits from the cursor */
  le(n: number): number {
    let v = 0;
    for (let k = 0; k < n; k++) v += this.bits(8) * 256 ** k;
    return v;
  }

  /** BS: 00 is a 16-bit short, 01 an unsigned byte, 10 zero and 11 256 */
  bs(): number {
    switch (this.bits(2)) {
      case 0: {
        const v = this.le(2);
        return v >= 0x8000 ? v - 0x10000 : v;
      }
      case 1:
        return this.bits(8);
      case 2:
        return 0;
      default:
        return 256;
    }
  }

  /** BL: 00 is a 32-bit long, 01 an unsigned byte, 10 zero; 11 is not used */
  bl(): number {
    switch (this.bits(2)) {
      case 0:
        return this.le(4);
      case 1:
        return this.bits(8);
      case 2:
        return 0;
      default:
        throw new Error("a bit long with the code 11");
    }
  }

  /** BD: 00 is a raw double, 01 one, 10 zero; 11 is not used */
  bd(): number {
    switch (this.bits(2)) {
      case 0:
        return this.rawDouble();
      case 1:
        return 1;
      case 2:
        return 0;
      default:
        throw new Error("a bit double with the code 11");
    }
  }

  /** a raw double, eight bytes little endian, each byte from the cursor */
  rawDouble(): number {
    const b = new Uint8Array(8);
    for (let k = 0; k < 8; k++) b[k] = this.bits(8);
    return new DataView(b.buffer).getFloat64(0, true);
  }

  /** TU: a BS count of UTF-16 characters (a character is a low byte then a high byte) */
  tu(): string {
    const n = this.bs();
    if (n < 0) throw new Error("a text with a negative count");
    let s = "";
    for (let k = 0; k < n; k++) {
      const lo = this.bits(8);
      s += String.fromCharCode(lo | (this.bits(8) << 8));
    }
    return s;
  }

  /** H: a handle, a form byte (code in the high nibble, byte count in the low) then that many big-endian bytes */
  handle(): number {
    const form = this.bits(8);
    let n = 0;
    for (let k = form & 0x0f; k > 0; k--) n = n * 256 + this.bits(8);
    return n;
  }
}

/** The CRC-16 DWG stores after its sections: reflected polynomial 0xA001, seed 0xC0C1, bytes in order. */
export function dwgCrc16(bytes: Uint8Array, from: number, to: number): number {
  const c = wasm.call(100, [bytes, from, to]);
  return c === NO_WASM ? dwgCrc16Ts(bytes, from, to) : (c as number);
}

/** dwgCrc16 in TypeScript (the module's op 100 gives the same CRC; it is the fallback). */
export function dwgCrc16Ts(bytes: Uint8Array, from: number, to: number): number {
  let c = 0xc0c1;
  for (let i = from; i < to; i++) {
    c ^= bytes[i];
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xa001 : c >>> 1;
  }
  return c;
}

/**
 * The layout of an R2007 header section: the flag at the end of the data stream, the string stream's size and
 * start, the handle stream's start, the content's end and the CRC. Throws when the section is too short to hold
 * them. It reads no variable: its positions come from the size fields alone.
 */
export function r2007HeaderLayout(sec: Uint8Array): R2007HeaderLayout {
  const out = wasm.call(101, [sec]);
  return out === NO_WASM ? r2007HeaderLayoutTs(sec) : (out as R2007HeaderLayout);
}

/** r2007HeaderLayout in TypeScript (the module's op 101 gives the same layout; it is the fallback). */
export function r2007HeaderLayoutTs(sec: Uint8Array): R2007HeaderLayout {
  const sizeBytes = new Cursor(sec, 16 * 8).le(4);
  const dataSizeBits = new Cursor(sec, DATA_SIZE_BIT).le(4);
  const flag = DATA_SIZE_BIT + dataSizeBits - 1;
  const hasStrings = new Cursor(sec, flag).bit() === 1;
  let stringSize = 0;
  let stringEnd = flag;
  if (hasStrings) {
    // the size field is 16 bits ending where the flag begins; a set top bit makes it 32 bits, the second word first
    stringEnd = flag - 16;
    let size = new Cursor(sec, stringEnd).le(2);
    if (size & 0x8000) {
      stringEnd = flag - 32;
      size = (size & 0x7fff) + new Cursor(sec, stringEnd).le(2) * 0x8000;
    }
    stringSize = size;
  }
  const stringStart = hasStrings ? stringEnd - stringSize : flag;
  const contentEnd = DATA_SIZE_BIT + 8 * sizeBytes;
  const crcAt = contentEnd / 8;
  return {
    sizeBytes,
    dataSizeBits,
    flag,
    hasStrings,
    stringSize,
    stringStart,
    stringEnd,
    handlesStart: flag + 1,
    contentEnd,
    crcStored: sec[crcAt] | (sec[crcAt + 1] << 8),
    crcComputed: dwgCrc16(sec, 16, crcAt),
  };
}

/**
 * Walks the header's list the way the R2007 reader does: each data item from bit 192 of the data stream, each
 * text (TV, T, or a colour's name) from the string stream at its start, and each handle other than HANDSEED left to
 * the handle stream. The walk reports where the data items end and how far the texts reach. Its results agree with
 * the reader's when the list is the same. Throws when a read runs past the section.
 */
export function r2007HeaderMeeting(sec: Uint8Array): R2007HeaderMeeting {
  const out = wasm.call(104, [sec]);
  return out === NO_WASM ? r2007HeaderMeetingTs(sec) : (out as R2007HeaderMeeting);
}

/** r2007HeaderMeeting in TypeScript (the module's op 104 gives the same walk; it is the fallback). */
export function r2007HeaderMeetingTs(sec: Uint8Array): R2007HeaderMeeting {
  const layout = r2007HeaderLayout(sec);
  const data = new Cursor(sec, DATA_START_BIT);
  const strings = new Cursor(sec, layout.stringStart);
  const trailing: number[] = [];
  let dataEndBeforeTrailingShorts = -1;
  let textCount = 0;
  const items: readonly HeaderItem[] = headerItemsFor(R2007);
  for (const item of items) {
    if (item.name === TRAILING_SHORTS[0]) dataEndBeforeTrailingShorts = data.pos;
    const text = (): void => {
      strings.tu();
      textCount++;
    };
    if (item.kind === "TV" || item.kind === "T") {
      text();
      continue;
    }
    // the handles other than HANDSEED are in the handle stream, and CPSNID is in it too
    if (item.kind === "H") {
      if (item.name === "HANDSEED") data.handle();
      continue;
    }
    switch (item.kind) {
      case "B":
        data.bit();
        break;
      case "BS":
        {
          const v = data.bs();
          if (TRAILING_SHORTS.includes(item.name)) trailing.push(v);
        }
        break;
      case "BL":
        data.bl();
        break;
      case "BD":
        data.bd();
        break;
      case "RC":
        data.bits(8);
        break;
      case "3BD":
        data.bd();
        data.bd();
        data.bd();
        break;
      case "2RD":
        data.rawDouble();
        data.rawDouble();
        break;
      case "CMC": {
        // a colour: a BS index, a BL value, a flag byte; from that flag a name and a book name, both texts
        data.bs();
        data.bl();
        const named = data.bits(8);
        if (named & 1) text();
        if (named & 2) text();
        break;
      }
      default:
        throw new Error(`the header item ${item.name} has the kind ${item.kind}, which this walk does not read`);
    }
  }
  return {
    layout,
    dataEnd: data.pos,
    dataEndBeforeTrailingShorts: dataEndBeforeTrailingShorts < 0 ? data.pos : dataEndBeforeTrailingShorts,
    stringWalkEnd: strings.pos,
    textCount,
    trailingShorts: trailing,
  };
}
