// Decodes a PNG to 8-bit RGBA, and encodes one from 8-bit RGB or RGBA, with no browser and no dependency, so a picture's pixels can be read where a reader
// runs under Node as well. It inflates the zlib stream itself (stored, fixed and dynamic Huffman blocks, after Mark
// Adler's puff.c, public domain), undoes the five row filters and the Adam7 interlace (pngInterlace.ts, which the PDF
// writer shares), and expands the colour types 0, 2, 3, 4 and 6 at bit depths 1 to 16, with tRNS transparency. Used
// by the converter's turned and clipped pictures (pictureRaster.ts), EMF export's pictures and the checks; the
// browser's own decoder does the glTF textures in the app.

import { crc32 } from "./bytes.ts";
import { deflate } from "./flate.ts";
import { adam7Rows, unfilterRows } from "./pngInterlace.ts";

/** The RGBA pixels of a PNG: `rgba` holds width × height × 4 bytes, top row first, 8 bits to a channel. */
export interface PngImage {
  width: number;
  height: number;
  rgba: Uint8Array;
  /** whether the file has an alpha channel, or a transparency key (tRNS) that makes some pixels see-through */
  hasAlpha: boolean;
}

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
const LENGTH_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LENGTH_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
const CODE_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

/** A Huffman code as puff.c keeps it: how many codes have each length, and the symbols in code order. */
interface Huffman {
  counts: Uint16Array;
  symbols: Uint16Array;
}

function huffman(lengths: readonly number[]): Huffman {
  const counts = new Uint16Array(16);
  for (const l of lengths) counts[l]++;
  const offsets = new Uint16Array(16);
  for (let len = 1; len < 15; len++) offsets[len + 1] = offsets[len] + counts[len];
  const symbols = new Uint16Array(lengths.length);
  lengths.forEach((l, sym) => {
    if (l !== 0) symbols[offsets[l]++] = sym;
  });
  return { counts, symbols };
}

/** A reader of the deflate bit stream: least significant bit first. */
class Bits {
  at: number;
  bit = 0;
  constructor(
    readonly src: Uint8Array,
    at: number,
  ) {
    this.at = at;
  }
  get(n: number): number {
    let v = 0;
    for (let i = 0; i < n; i++) {
      if (this.at >= this.src.length) throw new Error("the PNG's compressed data is cut short");
      v |= ((this.src[this.at] >> this.bit) & 1) << i;
      if (++this.bit === 8) {
        this.bit = 0;
        this.at++;
      }
    }
    return v;
  }
  /** one symbol of a Huffman code, read a bit at a time down the code's lengths */
  decode(code: Huffman): number {
    let c = 0;
    let first = 0;
    let index = 0;
    for (let len = 1; len < 16; len++) {
      c |= this.get(1);
      const count = code.counts[len];
      if (c - count < first) return code.symbols[index + (c - first)];
      index += count;
      first += count;
      first <<= 1;
      c <<= 1;
    }
    throw new Error("the PNG's compressed data has a bad code");
  }
}

/** Inflates a zlib stream (the IDAT data, with its 2-byte header) into bytes. */
export function inflateZlib(src: Uint8Array): Uint8Array {
  if (src.length < 2 || (src[0] & 0x0f) !== 8 || ((src[0] << 8) | src[1]) % 31 !== 0) throw new Error("the PNG's image data is not a zlib stream");
  const bits = new Bits(src, 2);
  let out = new Uint8Array(Math.max(1024, src.length * 4));
  let n = 0;
  const put = (b: number): void => {
    if (n === out.length) {
      const grown = new Uint8Array(out.length * 2);
      grown.set(out);
      out = grown;
    }
    out[n++] = b;
  };
  const fixedLit = huffman([...new Array<number>(144).fill(8), ...new Array<number>(112).fill(9), ...new Array<number>(24).fill(7), ...new Array<number>(8).fill(8)]);
  const fixedDist = huffman(new Array<number>(30).fill(5));
  let last = 0;
  do {
    last = bits.get(1);
    const type = bits.get(2);
    if (type === 0) {
      // a stored block: skip to a byte boundary, then LEN and NLEN and the bytes
      if (bits.bit) {
        bits.bit = 0;
        bits.at++;
      }
      const len = bits.at + 1 < src.length ? src[bits.at] | (src[bits.at + 1] << 8) : 0;
      bits.at += 4;
      if (bits.at + len > src.length) throw new Error("the PNG's compressed data is cut short");
      for (let i = 0; i < len; i++) put(src[bits.at + i]);
      bits.at += len;
    } else if (type === 1 || type === 2) {
      let lit = fixedLit;
      let dist = fixedDist;
      if (type === 2) {
        const nlen = bits.get(5) + 257;
        const ndist = bits.get(5) + 1;
        const ncode = bits.get(4) + 4;
        const lengths = new Array<number>(19).fill(0);
        for (let i = 0; i < ncode; i++) lengths[CODE_ORDER[i]] = bits.get(3);
        const lencode = huffman(lengths);
        const all: number[] = [];
        while (all.length < nlen + ndist) {
          const sym = bits.decode(lencode);
          if (sym < 16) all.push(sym);
          else if (sym === 16) {
            if (!all.length) throw new Error("the PNG's compressed data repeats nothing");
            const prev = all[all.length - 1];
            for (let r = 3 + bits.get(2); r > 0; r--) all.push(prev);
          } else if (sym === 17) for (let r = 3 + bits.get(3); r > 0; r--) all.push(0);
          else for (let r = 11 + bits.get(7); r > 0; r--) all.push(0);
        }
        if (all.length > nlen + ndist) throw new Error("the PNG's code lengths overrun");
        lit = huffman(all.slice(0, nlen));
        dist = huffman(all.slice(nlen));
      }
      for (;;) {
        const sym = bits.decode(lit);
        if (sym < 256) put(sym);
        else if (sym === 256) break;
        else {
          const li = sym - 257;
          if (li >= 29) throw new Error("the PNG's compressed data has a bad length");
          const len = LENGTH_BASE[li] + bits.get(LENGTH_EXTRA[li]);
          const di = bits.decode(dist);
          if (di >= 30) throw new Error("the PNG's compressed data has a bad distance");
          const d = DIST_BASE[di] + bits.get(DIST_EXTRA[di]);
          if (d > n) throw new Error("the PNG's compressed data reaches before its start");
          for (let i = 0; i < len; i++) put(out[n - d]);
        }
      }
    } else throw new Error("the PNG's compressed data has a bad block type");
  } while (!last);
  return out.slice(0, n);
}

const be32 = (b: Uint8Array, at: number): number => ((b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]) >>> 0;

/** Decodes a PNG file to RGBA. Throws an Error naming the problem for a file it does not read. */
export function decodePng(bytes: Uint8Array): PngImage {
  if (bytes.length < 8 || SIGNATURE.some((v, i) => bytes[i] !== v)) throw new Error("it is not a PNG image");
  let at = 8;
  let width = 0;
  let height = 0;
  let depth = 0;
  let type = 0;
  let interlace = 0;
  let palette: Uint8Array | null = null;
  let trns: Uint8Array | null = null;
  const idat: Uint8Array[] = [];
  while (at + 8 <= bytes.length) {
    const len = be32(bytes, at);
    const kind = String.fromCharCode(bytes[at + 4], bytes[at + 5], bytes[at + 6], bytes[at + 7]);
    const body = bytes.subarray(at + 8, at + 8 + len);
    if (body.length !== len) throw new Error("a PNG chunk is cut short");
    if (kind === "IHDR") {
      width = be32(body, 0);
      height = be32(body, 4);
      depth = body[8];
      type = body[9];
      interlace = body[12];
    } else if (kind === "PLTE") palette = body;
    else if (kind === "tRNS") trns = body;
    else if (kind === "IDAT") idat.push(body);
    else if (kind === "IEND") break;
    at += 12 + len;
  }
  if (!width || !height) throw new Error("the PNG has no header");
  if (interlace !== 0 && interlace !== 1) throw new Error(`a PNG with interlace method ${interlace} is not read`);
  const channels = ({ 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 } as Record<number, number>)[type];
  if (!channels) throw new Error(`a PNG of colour type ${type} is not read`);
  if (![1, 2, 4, 8, 16].includes(depth) || (type === 3 && depth === 16) || ((type === 2 || type === 4 || type === 6) && depth < 8)) throw new Error(`a PNG of colour type ${type} at ${depth} bits is not read`);
  if (type === 3 && !palette) throw new Error("the PNG has no palette");

  // the rows' bytes with their filters undone: one image, or (Adam7) seven passes put back in place
  const data = inflateZlib(concat(idat));
  const bitsPerPixel = channels * depth;
  const stride = Math.ceil((width * bitsPerPixel) / 8);
  let raw: Uint8Array;
  if (interlace === 1) raw = adam7Rows(data, width, height, channels, depth);
  else {
    if (data.length < height * (stride + 1)) throw new Error("the PNG's image data is cut short");
    raw = unfilterRows(data, width, height, channels, depth);
  }
  // the samples of each pixel, scaled to 8 bits, and the transparency key
  const rgba = new Uint8Array(width * height * 4);
  const keyRgb = trns && (type === 0 || type === 2) ? readKey(trns, type) : null;
  const hasAlpha = type === 4 || type === 6 || (type === 3 && trns !== null) || keyRgb !== null;
  const sample = (row: number, index: number): number => {
    if (depth === 8) return raw[row + index];
    if (depth === 16) return (raw[row + 2 * index] << 8) | raw[row + 2 * index + 1];
    const bit = index * depth;
    return (raw[row + (bit >> 3)] >> (8 - depth - (bit & 7))) & ((1 << depth) - 1);
  };
  const scale = (v: number): number => (depth === 16 ? v >> 8 : depth === 8 ? v : Math.round((v * 255) / ((1 << depth) - 1)));
  for (let y = 0; y < height; y++) {
    const row = y * stride;
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      const base = x * channels;
      if (type === 3) {
        const idx = sample(row, base);
        rgba[o] = palette![idx * 3];
        rgba[o + 1] = palette![idx * 3 + 1];
        rgba[o + 2] = palette![idx * 3 + 2];
        rgba[o + 3] = trns && idx < trns.length ? trns[idx] : 255;
      } else if (channels === 1) {
        const v = sample(row, base);
        const g = scale(v);
        rgba[o] = rgba[o + 1] = rgba[o + 2] = g;
        rgba[o + 3] = type === 0 && keyRgb && v === keyRgb[0] ? 0 : 255;
      } else if (channels === 2) {
        const g = scale(sample(row, base));
        rgba[o] = rgba[o + 1] = rgba[o + 2] = g;
        rgba[o + 3] = scale(sample(row, base + 1));
      } else {
        const r = sample(row, base);
        const g = sample(row, base + 1);
        const b = sample(row, base + 2);
        rgba[o] = scale(r);
        rgba[o + 1] = scale(g);
        rgba[o + 2] = scale(b);
        rgba[o + 3] = channels === 4 ? scale(sample(row, base + 3)) : keyRgb && r === keyRgb[0] && g === keyRgb[1] && b === keyRgb[2] ? 0 : 255;
      }
    }
  }
  return { width, height, rgba, hasAlpha };
}

/** The tRNS key of a gray or RGB image: the one sample value (or the three) that is see-through. */
function readKey(trns: Uint8Array, type: number): number[] | null {
  const word = (at: number): number => (trns[at] << 8) | trns[at + 1];
  if (type === 0 && trns.length >= 2) return [word(0)];
  if (type === 2 && trns.length >= 6) return [word(0), word(2), word(4)];
  return null;
}

function concat(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** A PNG file of `width` × `height` pixels, `channels` (3 RGB or 4 RGBA) bytes each, rows top down, 8 bits a channel. */
export function encodePng(width: number, height: number, channels: 3 | 4, pixels: Uint8Array): Uint8Array {
  const row = width * channels;
  const raw = new Uint8Array((row + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (row + 1)] = 0; // filter: none
    raw.set(pixels.subarray(y * row, (y + 1) * row), y * (row + 1) + 1);
  }
  const chunk = (type: string, data: Uint8Array): Uint8Array => {
    const out = new Uint8Array(12 + data.length);
    const v = new DataView(out.buffer);
    v.setUint32(0, data.length);
    for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    out.set(data, 8);
    v.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
    return out;
  };
  const header = new Uint8Array(13);
  const hv = new DataView(header.buffer);
  hv.setUint32(0, width);
  hv.setUint32(4, height);
  header[8] = 8; // bit depth
  header[9] = channels === 4 ? 6 : 2; // colour type: RGBA or RGB
  const parts = [
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflate(raw)),
    chunk("IEND", new Uint8Array(0)),
  ];
  const size = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(size);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
