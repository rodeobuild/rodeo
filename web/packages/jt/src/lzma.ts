// LZMA decoder (the plain LZMA stream, not XZ), reading side only, no DOM. It follows Igor Pavlov's LZMA SDK
// decoder LzmaDec.c, which the SDK publishes as public domain (its header says "Public domain", 2018-02-28): the
// range decoder, the literal, match and repeat-match states, and the length and distance trees are the same steps,
// written here for a whole input buffer rather than the SDK's streaming buffers. Nothing is copied line for line.
//
// Two stream forms are read: the ".lzma" form (FORMAT_ALONE in Python's lzma module): 5 property bytes, a 32-bit
// dictionary size, a 64-bit uncompressed size (all ones when unknown), then the coded data; and a raw stream whose
// properties (lc, lp, pb) and uncompressed size the caller supplies (JT's LZMA segments, see jt.ts).

/** The LZMA properties: literal context bits, literal position bits, position bits. */
export interface LzmaProps {
  lc: number;
  lp: number;
  pb: number;
}

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

const PROB_INIT = 1024;
const TOP = 0x1000000;

/** Reads the properties byte, (pb * 5 + lp) * 9 + lc, as the SDK's LzmaProps_Decode does; in jt.wasm (operation 7) when `wasm` has the module. */
export function lzmaPropsFromByte(b: number): LzmaProps {
  const p = wasm.call(7, b);
  return p === NO_WASM ? lzmaPropsFromByteTs(b) : (p as LzmaProps);
}

/** lzmaPropsFromByte in TypeScript (the reference the module is checked against). */
export function lzmaPropsFromByteTs(b: number): LzmaProps {
  if (b >= 9 * 5 * 5) throw new Error("an LZMA properties byte out of range");
  const lc = b % 9;
  const rest = Math.floor(b / 9);
  const lp = rest % 5;
  const pb = Math.floor(rest / 5);
  return { lc, lp, pb };
}

class RangeDecoder {
  private range = 0xffffffff;
  private code = 0;
  private pos: number;
  constructor(private readonly buf: Uint8Array, start: number, private readonly end: number) {
    if (end - start < 5) throw new Error("an LZMA stream too short for its range coder");
    if (buf[start] !== 0) throw new Error("an LZMA stream whose first byte is not zero");
    this.pos = start + 1;
    for (let i = 0; i < 4; i++) this.code = ((this.code << 8) | buf[this.pos++]) >>> 0;
    if (this.code === this.range) throw new Error("an LZMA stream with a bad range coder start");
  }

  private next(): number {
    if (this.pos >= this.end) throw new Error("the LZMA stream ends early");
    return this.buf[this.pos++];
  }

  /** The input position after the bytes this decoder has taken. */
  endPosition(): number {
    return this.pos;
  }

  /** One adaptive bit, its probability kept in probs[i]. */
  bit(probs: Uint16Array, i: number): number {
    const p = probs[i];
    const bound = (this.range >>> 11) * p;
    let b: number;
    if (this.code < bound) {
      this.range = bound;
      probs[i] = p + ((2048 - p) >>> 5);
      b = 0;
    } else {
      this.range -= bound;
      this.code -= bound;
      probs[i] = p - (p >>> 5);
      b = 1;
    }
    if (this.range < TOP) {
      this.range = (this.range << 8) >>> 0;
      this.code = ((this.code << 8) | this.next()) >>> 0;
    }
    return b;
  }

  /** `n` bits with a fixed probability of one half, most significant first. */
  direct(n: number): number {
    let res = 0;
    for (let i = 0; i < n; i++) {
      this.range >>>= 1;
      let t = 0;
      if (this.code >= this.range) {
        this.code -= this.range;
        t = 1;
      }
      res = res * 2 + t;
      if (this.range < TOP) {
        this.range = (this.range << 8) >>> 0;
        this.code = ((this.code << 8) | this.next()) >>> 0;
      }
    }
    return res;
  }

  /** A bit tree of `n` bits, most significant first, its probabilities from base + 1. */
  tree(probs: Uint16Array, base: number, n: number): number {
    let m = 1;
    for (let i = 0; i < n; i++) m = (m << 1) + this.bit(probs, base + m);
    return m - (1 << n);
  }

  /** A bit tree of `n` bits, least significant first. */
  reverseTree(probs: Uint16Array, base: number, n: number): number {
    let m = 1;
    let sym = 0;
    for (let i = 0; i < n; i++) {
      const b = this.bit(probs, base + m);
      m = (m << 1) + b;
      sym |= b << i;
    }
    return sym;
  }
}

interface LenCoder {
  choice: Uint16Array;
  low: Uint16Array;
  mid: Uint16Array;
  high: Uint16Array;
}

function newLenCoder(): LenCoder {
  return {
    choice: new Uint16Array(2).fill(PROB_INIT),
    low: new Uint16Array(16 << 3).fill(PROB_INIT),
    mid: new Uint16Array(16 << 3).fill(PROB_INIT),
    high: new Uint16Array(256).fill(PROB_INIT),
  };
}

function lenDecode(rc: RangeDecoder, l: LenCoder, posState: number): number {
  if (rc.bit(l.choice, 0) === 0) return rc.tree(l.low, posState << 3, 3);
  if (rc.bit(l.choice, 1) === 0) return 8 + rc.tree(l.mid, posState << 3, 3);
  return 16 + rc.tree(l.high, 0, 8);
}

/**
 * The decoder's state: its output (the dictionary is kept whole, so no distance can point before it), its
 * probabilities, and the state and the four repeat distances. LZMA2 keeps this state across its chunks.
 */
class LzmaDecoderState {
  out: Uint8Array;
  pos = 0;
  /** where the current dictionary starts: after an LZMA2 dictionary reset, nothing before it can be copied */
  dictStart = 0;
  private props: LzmaProps = { lc: 0, lp: 0, pb: 0 };
  private probs!: LzmaProbs;
  private state = 0;
  private rep0 = 0;
  private rep1 = 0;
  private rep2 = 0;
  private rep3 = 0;

  constructor(capacity: number) {
    // the preallocation only: the output grows as it is written, so a size the file declares cannot ask for the whole
    // of it up front (a RangeError on a corrupt header); the bytes written are the same either way
    this.out = new Uint8Array(Math.min(Math.max(16, capacity), 1 << 24));
  }

  /** Sets new properties, which resets the probabilities and the state. */
  setProps(props: LzmaProps): void {
    if (props.lc > 8 || props.lp > 4 || props.pb > 4) throw new Error("an LZMA stream with properties out of range");
    if (props.lc + props.lp > 12) throw new Error("an LZMA stream with too many literal bits");
    this.props = props;
    this.resetState();
  }

  /** Starts the probabilities and the state again, keeping the output. */
  resetState(): void {
    const { lc, lp } = this.props;
    this.probs = newProbs(lc, lp);
    this.state = 0;
    this.rep0 = 0;
    this.rep1 = 0;
    this.rep2 = 0;
    this.rep3 = 0;
  }

  /** Makes the output room for `n` more bytes past the position. */
  ensure(n: number): void {
    const need = this.pos + n;
    if (need <= this.out.length) return;
    const next = new Uint8Array(Math.max(need, this.out.length * 2));
    next.set(this.out.subarray(0, this.pos));
    this.out = next;
  }

  /**
   * Decodes one range-coded run from input[start, end) until the output reaches `limit` bytes (or, when `limit`
   * is -1, until the end marker). Returns the position in the input after the run's last byte.
   */
  decode(input: Uint8Array, start: number, end: number, limit: number): number {
    const { lc, lp, pb } = this.props;
    const pbMask = (1 << pb) - 1;
    const lpMask = (1 << lp) - 1;
    const p = this.probs;
    const rc = new RangeDecoder(input, start, end);
    let state = this.state;
    let rep0 = this.rep0;
    let rep1 = this.rep1;
    let rep2 = this.rep2;
    let rep3 = this.rep3;

    while (limit < 0 || this.pos < limit) {
      this.ensure(1);
      const out = this.out;
      const pos = this.pos;
      const posState = pos & pbMask;
      if (rc.bit(p.isMatch, (state << 4) + posState) === 0) {
        // A literal: its byte coded from the previous byte's high bits, or, after a match, against the byte at rep0.
        const prev = pos > this.dictStart ? out[pos - 1] : 0;
        const base = 0x300 * (((pos & lpMask) << lc) + (prev >> (8 - lc)));
        let symbol = 1;
        if (state < 7) {
          while (symbol < 0x100) symbol = (symbol << 1) | rc.bit(p.literal, base + symbol);
        } else {
          if (rep0 >= pos - this.dictStart) throw new Error("an LZMA match before the start of its output");
          let matchByte = out[pos - rep0 - 1];
          while (symbol < 0x100) {
            const matchBit = (matchByte >> 7) & 1;
            matchByte <<= 1;
            const b = rc.bit(p.literal, base + ((1 + matchBit) << 8) + symbol);
            symbol = (symbol << 1) | b;
            if (matchBit !== b) break;
          }
          while (symbol < 0x100) symbol = (symbol << 1) | rc.bit(p.literal, base + symbol);
        }
        out[pos] = symbol & 0xff;
        this.pos = pos + 1;
        state = state < 4 ? 0 : state < 10 ? state - 3 : state - 6;
        continue;
      }

      let len: number;
      if (rc.bit(p.isRep, state) === 0) {
        // A new match: its length, then its distance, which becomes rep0.
        len = lenDecode(rc, p.lenCoder, posState);
        state = state < 7 ? 7 : 10;
        const lenState = Math.min(len, 3);
        const slot = rc.tree(p.posSlot, lenState << 6, 6);
        let dist: number;
        if (slot < 4) {
          dist = slot;
        } else {
          const numDirect = (slot >> 1) - 1;
          dist = (2 + (slot & 1)) * 2 ** numDirect;
          if (slot < 14) {
            dist += rc.reverseTree(p.specPos, dist - slot, numDirect);
          } else {
            dist += rc.direct(numDirect - 4) * 16;
            dist += rc.reverseTree(p.align, 0, 4);
          }
        }
        if (dist === 0xffffffff) {
          if (limit >= 0) throw new Error("an LZMA end marker before the stated size");
          break;
        }
        rep3 = rep2;
        rep2 = rep1;
        rep1 = rep0;
        rep0 = dist;
      } else {
        // A repeat of an earlier distance (rep0 to rep3), or a single byte at rep0.
        if (rc.bit(p.isRepG0, state) === 0) {
          if (rc.bit(p.isRep0Long, (state << 4) + posState) === 0) {
            if (rep0 >= pos - this.dictStart) throw new Error("an LZMA repeat before the start of its output");
            state = state < 7 ? 9 : 11;
            out[pos] = out[pos - rep0 - 1];
            this.pos = pos + 1;
            continue;
          }
        } else {
          let dist: number;
          if (rc.bit(p.isRepG1, state) === 0) {
            dist = rep1;
          } else {
            if (rc.bit(p.isRepG2, state) === 0) {
              dist = rep2;
            } else {
              dist = rep3;
              rep3 = rep2;
            }
            rep2 = rep1;
          }
          rep1 = rep0;
          rep0 = dist;
        }
        len = lenDecode(rc, p.repLenCoder, posState);
        state = state < 7 ? 8 : 11;
      }

      // A match copies len + 2 bytes from rep0 + 1 back; a match past the stated limit is cut at it.
      len += 2;
      if (rep0 >= this.pos - this.dictStart) throw new Error("an LZMA distance before the start of its output");
      if (limit >= 0 && this.pos + len > limit) len = limit - this.pos;
      this.ensure(len);
      const buf = this.out;
      let q = this.pos;
      for (let i = 0; i < len; i++, q++) buf[q] = buf[q - rep0 - 1];
      this.pos = q;
    }

    this.state = state;
    this.rep0 = rep0;
    this.rep1 = rep1;
    this.rep2 = rep2;
    this.rep3 = rep3;
    return rc.endPosition();
  }

  result(): Uint8Array {
    return this.out.slice(0, this.pos);
  }
}

interface LzmaProbs {
  isMatch: Uint16Array;
  isRep: Uint16Array;
  isRepG0: Uint16Array;
  isRepG1: Uint16Array;
  isRepG2: Uint16Array;
  isRep0Long: Uint16Array;
  posSlot: Uint16Array;
  specPos: Uint16Array;
  align: Uint16Array;
  lenCoder: LenCoder;
  repLenCoder: LenCoder;
  literal: Uint16Array;
}

function newProbs(lc: number, lp: number): LzmaProbs {
  return {
    isMatch: new Uint16Array(12 << 4).fill(PROB_INIT),
    isRep: new Uint16Array(12).fill(PROB_INIT),
    isRepG0: new Uint16Array(12).fill(PROB_INIT),
    isRepG1: new Uint16Array(12).fill(PROB_INIT),
    isRepG2: new Uint16Array(12).fill(PROB_INIT),
    isRep0Long: new Uint16Array(12 << 4).fill(PROB_INIT),
    posSlot: new Uint16Array(4 << 6).fill(PROB_INIT),
    specPos: new Uint16Array(115).fill(PROB_INIT),
    align: new Uint16Array(16).fill(PROB_INIT),
    lenCoder: newLenCoder(),
    repLenCoder: newLenCoder(),
    literal: new Uint16Array(0x300 << (lc + lp)).fill(PROB_INIT),
  };
}

/**
 * Decodes a raw LZMA stream. `outSize` is the uncompressed size, or -1 when the stream ends with an end marker. A
 * match running past a stated size is cut at it; a distance before the start of the output is an error.
 */
export function decodeLzmaRaw(props: LzmaProps, input: Uint8Array, outSize: number): Uint8Array {
  const st = new LzmaDecoderState(outSize >= 0 ? outSize : Math.max(1024, input.length * 4));
  st.setProps(props);
  st.decode(input, 0, input.length, outSize);
  return st.result();
}

/**
 * Decodes a ".lzma" stream (the 13-byte header, then the coded data) into its bytes. The uncompressed size in the
 * header is used when it is stated; all ones means the stream ends with its end marker.
 */
export function decodeLzmaAlone(bytes: Uint8Array): Uint8Array {
  if (bytes.length < 13) throw new Error("an LZMA stream shorter than its header");
  const props = lzmaPropsFromByte(bytes[0]);
  let size = 0;
  let unknown = true;
  for (let i = 7; i >= 0; i--) {
    if (bytes[5 + i] !== 0xff) unknown = false;
    size = size * 256 + bytes[5 + i];
  }
  return decodeLzmaRaw(props, bytes.subarray(13), unknown ? -1 : size);
}

/**
 * Decodes an LZMA2 stream: chunks, each either stored (control 1 with a dictionary reset, 2 without) or LZMA coded
 * (control 0x80 and up: bits 5 and 6 say what to reset, the low five bits are the high bits of the unpacked size).
 * The stream ends with a zero control byte. Its output is what the chunks give.
 */
export function decodeLzma2(input: Uint8Array): Uint8Array {
  const st = new LzmaDecoderState(Math.max(1024, input.length * 4));
  let p = 0;
  let needProps = true;
  const u8 = (): number => {
    if (p >= input.length) throw new Error("the LZMA2 stream ends early");
    return input[p++];
  };
  for (;;) {
    const control = u8();
    if (control === 0) break;
    if (control === 1 || control === 2) {
      const size = ((u8() << 8) | u8()) + 1;
      if (control === 1) st.dictStart = st.pos;
      if (p + size > input.length) throw new Error("an LZMA2 stored chunk runs past its stream");
      st.ensure(size);
      st.out.set(input.subarray(p, p + size), st.pos);
      st.pos += size;
      p += size;
      continue;
    }
    if (control < 0x80) throw new Error(`an LZMA2 control byte of ${control}`);
    const unpacked = ((control & 0x1f) << 16) + ((u8() << 8) | u8()) + 1;
    const packed = ((u8() << 8) | u8()) + 1;
    const reset = (control >> 5) & 3;
    if (reset === 3) st.dictStart = st.pos;
    if (reset >= 2) {
      st.setProps(lzmaPropsFromByte(u8()));
      needProps = false;
    } else if (needProps) {
      throw new Error("an LZMA2 chunk before its properties");
    } else if (reset === 1) {
      st.resetState();
    }
    if (p + packed > input.length) throw new Error("an LZMA2 chunk runs past its stream");
    const target = st.pos + unpacked;
    st.decode(input, p, p + packed, target);
    if (st.pos !== target) throw new Error("an LZMA2 chunk that gives a different size from its header");
    p += packed;
  }
  return st.result();
}

/**
 * Decodes a JT 10 LZMA segment's data: an XZ container (its 12-byte stream header, a block header whose filter is
 * LZMA2, the LZMA2 chunks). Its check and index are not read: the output is what the chunks give.
 */
export function decodeXz(bytes: Uint8Array): Uint8Array {
  const magic = [0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00];
  if (bytes.length < 24 || magic.some((b, i) => bytes[i] !== b)) throw new Error("an LZMA segment without an XZ stream header");
  const blockHeaderSize = (bytes[12] + 1) * 4;
  const flags = bytes[13];
  if (blockHeaderSize < 8 || 12 + blockHeaderSize > bytes.length) throw new Error("an XZ block header that runs past its stream");
  if ((flags & 0x03) !== 0) throw new Error("an XZ block with more than one filter");
  if (bytes[14] !== 0x21) throw new Error(`an XZ filter other than LZMA2 (id ${bytes[14]})`);
  return decodeLzma2(bytes.subarray(12 + blockHeaderSize));
}
