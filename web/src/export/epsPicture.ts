// Pictures for the EPS writer (eps.ts), as PostScript Level 2 image data. A JPEG goes in as it is
// (DCTDecode, grey or RGB; a CMYK JPEG is left out, as its inverted Adobe colours need a decode
// array the writer doesn't use). A PNG is decoded to 8-bit grey or RGB samples: its palette is
// looked up, 16-bit samples keep the high byte, and an alpha channel is mixed onto white, as the
// PDF writer's EPSF path shows see-through colour on paper. Interlaced PNGs and anything else give
// null. The data is ASCII85 text, which Level 2 reads with currentfile /ASCII85Decode filter, so the
// picture stays inside the text file.

import { inflate } from "./flate.ts";

/** A picture ready for PostScript: its size, its colour components (1 grey, 3 RGB) and its data. */
export interface PsPicture {
  readonly width: number;
  readonly height: number;
  readonly comps: 1 | 3;
  /** JPEG bytes (decoded by DCTDecode in the file) or 8-bit samples, rows top down */
  readonly data: Uint8Array;
  readonly jpeg: boolean;
}

/** Largest picture written, in samples: a bigger one is left out rather than make a file that is too big to print. */
const MAX_SAMPLES = 16 * 1024 * 1024;

/** The PostScript-ready picture for the bytes of a PNG or JPEG, or null when it can't be written. */
export function psPicture(bytes: Uint8Array): PsPicture | null {
  try {
    if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return pngPicture(bytes);
    if (bytes[0] === 0xff && bytes[1] === 0xd8) return jpegPicture(bytes);
  } catch {
    // a damaged picture is left out, as one in an unknown format is
  }
  return null;
}

/** The ASCII85 text of bytes, with the `~>` end mark, in lines of 72 characters. */
export function ascii85(bytes: Uint8Array): string {
  const lines: string[] = [];
  let line = "";
  const put = (group: string): void => {
    line += group;
    if (line.length >= 72) {
      lines.push(line);
      line = "";
    }
  };
  let i = 0;
  for (; i + 4 <= bytes.length; i += 4) {
    let n = ((bytes[i] << 24) | (bytes[i + 1] << 16) | (bytes[i + 2] << 8) | bytes[i + 3]) >>> 0;
    const digits: string[] = [];
    for (let k = 0; k < 5; k++) {
      digits.unshift(String.fromCharCode(33 + (n % 85)));
      n = Math.floor(n / 85);
    }
    put(digits.join(""));
  }
  const rest = bytes.length - i;
  if (rest > 0) {
    // a last group of 1 to 3 bytes is padded with zeros, and only rest + 1 of its five digits are written
    let n = 0;
    for (let k = 0; k < 4; k++) n = n * 256 + (i + k < bytes.length ? bytes[i + k] : 0);
    n = n >>> 0;
    const digits: string[] = [];
    for (let k = 0; k < 5; k++) {
      digits.unshift(String.fromCharCode(33 + (n % 85)));
      n = Math.floor(n / 85);
    }
    put(digits.slice(0, rest + 1).join(""));
  }
  if (line.length > 0) lines.push(line);
  lines.push("~>");
  return lines.join("\n");
}

// ---- JPEG ---------------------------------------------------------------------------------

function jpegPicture(b: Uint8Array): PsPicture | null {
  for (let i = 2; i + 4 <= b.length; ) {
    if (b[i] !== 0xff) return null;
    const marker = b[i + 1];
    if (marker === 0xff) {
      i++;
      continue;
    }
    if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      i += 2;
      continue;
    }
    const len = (b[i + 2] << 8) | b[i + 3];
    // start of frame: baseline (C0) or progressive (C2) with 8-bit samples; the others aren't written
    if (marker === 0xc0 || marker === 0xc2) {
      const bpc = b[i + 4];
      const height = (b[i + 5] << 8) | b[i + 6];
      const width = (b[i + 7] << 8) | b[i + 8];
      const comps = b[i + 9];
      if (bpc !== 8 || width <= 0 || height <= 0 || width * height * (comps === 1 ? 1 : 3) > MAX_SAMPLES) return null;
      if (comps === 1) return { width, height, comps: 1, data: b, jpeg: true };
      if (comps === 3) return { width, height, comps: 3, data: b, jpeg: true };
      return null;
    }
    i += 2 + len;
  }
  return null;
}

// ---- PNG ----------------------------------------------------------------------------------

function pngPicture(b: Uint8Array): PsPicture | null {
  const u32 = (i: number): number => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
  let width = 0;
  let height = 0;
  let depth = 0;
  let colour = 0;
  let interlaced = false;
  let palette: Uint8Array | null = null;
  const idat: Uint8Array[] = [];
  for (let i = 8; i + 8 <= b.length; ) {
    const len = u32(i);
    const type = String.fromCharCode(b[i + 4], b[i + 5], b[i + 6], b[i + 7]);
    const data = b.subarray(i + 8, i + 8 + len);
    if (type === "IHDR") {
      width = u32(i + 8);
      height = u32(i + 12);
      depth = b[i + 16];
      colour = b[i + 17];
      interlaced = b[i + 20] !== 0;
    } else if (type === "PLTE") palette = data;
    else if (type === "IDAT") idat.push(data);
    else if (type === "IEND") break;
    i += 12 + len;
  }
  if (width <= 0 || height <= 0 || interlaced || width * height > MAX_SAMPLES) return null;
  const channels = ([1, 0, 3, 1, 2, 0, 4] as const)[colour] ?? 0;
  if (channels === 0 || ![1, 2, 4, 8, 16].includes(depth) || idat.length === 0) return null;
  if (colour === 3 && !palette) return null;

  const rows = unfilter(inflate(join(idat)), width, height, channels, depth);
  const stride = Math.ceil((width * channels * depth) / 8);
  const grey = colour === 0 || colour === 4;
  const comps = grey ? 1 : 3;
  const out = new Uint8Array(width * height * comps);
  // a sample of depth 1, 2 or 4 scaled to 0-255; 16-bit samples keep their high byte
  const level = (v: number): number => (depth === 16 ? v : depth === 8 ? v : Math.round((v * 255) / ((1 << depth) - 1)));
  for (let y = 0; y < height; y++) {
    const row = rows.subarray(y * stride, (y + 1) * stride);
    for (let x = 0; x < width; x++) {
      const at = (y * width + x) * comps;
      if (colour === 3) {
        const idx = sample(row, x, depth);
        for (let c = 0; c < 3; c++) out[at + c] = palette![3 * idx + c] ?? 0;
        continue;
      }
      // the 8-bit value of each sample, the alpha (when the colour type has one) taken off the colour
      const k = depth === 16 ? 2 : 1;
      const base = x * channels * k;
      const value = (c: number): number => (depth === 16 ? row[base + c * k] : level(sample(row, x * channels + c, depth)));
      const a = colour === 4 || colour === 6 ? value(channels - 1) / 255 : 1;
      for (let c = 0; c < comps; c++) out[at + c] = Math.round(value(c) * a + 255 * (1 - a));
    }
  }
  return { width, height, comps, data: out, jpeg: false };
}

/** Reverses the PNG row filters: the rows' bytes, without their filter bytes. */
function unfilter(raw: Uint8Array, width: number, height: number, channels: number, depth: number): Uint8Array {
  const stride = Math.ceil((width * channels * depth) / 8);
  const bpp = Math.max(1, Math.ceil((channels * depth) / 8));
  if (raw.length < (stride + 1) * height) throw new Error("the PNG's pixels are short");
  const out = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)];
    const src = y * (stride + 1) + 1;
    const at = y * stride;
    for (let x = 0; x < stride; x++) {
      const v = raw[src + x];
      const left = x >= bpp ? out[at + x - bpp] : 0;
      const up = y > 0 ? out[at - stride + x] : 0;
      const corner = x >= bpp && y > 0 ? out[at - stride + x - bpp] : 0;
      out[at + x] = f === 0 ? v : f === 1 ? v + left : f === 2 ? v + up : f === 3 ? v + ((left + up) >> 1) : f === 4 ? v + paeth(left, up, corner) : v;
    }
  }
  return out;
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

/** Sample i of a row of 1-, 2-, 4-, 8- or 16-bit samples (the high byte of 16-bit ones). */
function sample(row: Uint8Array, i: number, depth: number): number {
  if (depth === 8) return row[i];
  if (depth === 16) return row[i * 2];
  const per = 8 / depth;
  const byte = row[Math.floor(i / per)];
  const shift = 8 - depth * ((i % per) + 1);
  return (byte >> shift) & ((1 << depth) - 1);
}

function join(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
