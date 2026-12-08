// Builds the PNG files the PNG checks read: every colour type and bit depth, plain or Adam7 interlaced, with mixed row
// filters and, for grey and RGB, a colour key (tRNS). makePng writes the file from a Spec of samples; truth gives the RGBA
// pixels that file should decode to, computed from the samples without Rodeo's reader. pdfImage.check.ts and
// gltfPng.check.ts share these, so an interlaced PNG is built one way for both. Nothing runs when this file is imported.

import { deflate } from "@rodeo.build/codecs";

export const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

export interface Spec {
  width: number;
  height: number;
  /** bit depth: 1, 2, 4, 8 or 16 */
  depth: number;
  /** PNG colour type: 0 grey, 2 RGB, 3 palette, 4 grey and alpha, 6 RGB and alpha */
  colour: number;
  /** width * height * channels samples, each below 2^depth (a palette's index for colour 3) */
  samples: Uint16Array;
  palette?: Uint8Array;
  alphas?: Uint8Array;
  interlaced?: boolean;
  /** a colour key (tRNS) on grey (one sample value) or RGB (three): the samples that are see-through */
  key?: number[];
  /** the filter each row (of each pass) takes, cycling */
  filters?: number[];
}

/** Deterministic samples that differ from pixel to pixel and channel to channel. */
export function samplesOf(width: number, height: number, channels: number, depth: number, seed: number): Uint16Array {
  const max = (1 << depth) - 1;
  const out = new Uint16Array(width * height * channels);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      for (let c = 0; c < channels; c++) out[(y * width + x) * channels + c] = (x * 37 + y * 91 + c * 53 + seed * 17 + ((x ^ y) & 7) * 29) % (max + 1);
  return out;
}

export const CRC: Uint32Array = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(b: Uint8Array): number {
  let c = 0xffffffff;
  for (const v of b) c = CRC[(c ^ v) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export function u32(v: number): number[] {
  return [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
}

export function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

export function chunk(type: string, data: Uint8Array): Uint8Array {
  const body = concat([Uint8Array.from([...type].map((c) => c.charCodeAt(0))), data]);
  return concat([Uint8Array.from(u32(data.length)), body, Uint8Array.from(u32(crc32(body)))]);
}

/** A row's samples packed at the depth: bytes at 8 and 16 bits, below 8 bits high bits first. */
export function pack(samples: number[], depth: number): Uint8Array {
  if (depth === 16) return Uint8Array.from(samples.flatMap((v) => [v >>> 8, v & 255]));
  if (depth === 8) return Uint8Array.from(samples);
  const per = 8 / depth;
  const out = new Uint8Array(Math.ceil(samples.length / per));
  samples.forEach((v, i) => {
    out[Math.floor(i / per)] |= v << (8 - depth * ((i % per) + 1));
  });
  return out;
}

export function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

/** A row filtered by the PNG filter `type`, given the unfiltered row above it (null on the first row). */
export function filterRow(type: number, row: Uint8Array, above: Uint8Array | null, bpp: number): Uint8Array {
  const out = new Uint8Array(row.length);
  for (let x = 0; x < row.length; x++) {
    const left = x >= bpp ? row[x - bpp] : 0;
    const up = above ? above[x] : 0;
    const corner = above && x >= bpp ? above[x - bpp] : 0;
    const pred = type === 0 ? 0 : type === 1 ? left : type === 2 ? up : type === 3 ? (left + up) >> 1 : paeth(left, up, corner);
    out[x] = (row[x] - pred) & 255;
  }
  return out;
}

/** Adam7 passes: start column, start row, column step, row step (PNG 8.2). */
export const PASSES: [number, number, number, number][] = [
  [0, 0, 8, 8],
  [4, 0, 8, 8],
  [0, 4, 4, 8],
  [2, 0, 4, 4],
  [0, 2, 2, 4],
  [1, 0, 2, 2],
  [0, 1, 1, 2],
];

export function makePng(spec: Spec): Uint8Array {
  const channels = CHANNELS[spec.colour];
  const bpp = Math.max(1, Math.ceil((channels * spec.depth) / 8));
  const filters = spec.filters ?? [0];
  const raw: Uint8Array[] = [];
  let n = 0;
  for (const [x0, y0, dx, dy] of spec.interlaced ? PASSES : [[0, 0, 1, 1] as [number, number, number, number]]) {
    const pw = spec.width > x0 ? Math.ceil((spec.width - x0) / dx) : 0;
    const ph = spec.height > y0 ? Math.ceil((spec.height - y0) / dy) : 0;
    if (pw === 0 || ph === 0) continue;
    let above: Uint8Array | null = null;
    for (let j = 0; j < ph; j++) {
      const y = y0 + j * dy;
      const samples: number[] = [];
      for (let i = 0; i < pw; i++) for (let c = 0; c < channels; c++) samples.push(spec.samples[(y * spec.width + x0 + i * dx) * channels + c]);
      const row = pack(samples, spec.depth);
      const type = filters[n++ % filters.length];
      raw.push(Uint8Array.from([type]), filterRow(type, row, above, bpp));
      above = row;
    }
  }
  const ihdr = Uint8Array.from([...u32(spec.width), ...u32(spec.height), spec.depth, spec.colour, 0, 0, spec.interlaced ? 1 : 0]);
  const parts = [Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr)];
  if (spec.colour === 3 && spec.palette) parts.push(chunk("PLTE", spec.palette));
  if (spec.colour === 3 && spec.alphas) parts.push(chunk("tRNS", spec.alphas));
  if ((spec.colour === 0 || spec.colour === 2) && spec.key) parts.push(chunk("tRNS", Uint8Array.from(spec.key.flatMap((v) => [v >>> 8, v & 255]))));
  parts.push(chunk("IDAT", deflate(concat(raw))), chunk("IEND", new Uint8Array(0)));
  return concat(parts);
}

/** The RGBA pixels a spec's picture should decode to: 8 bits a channel, a 16-bit sample's high byte, grey scaled from its bits. */
export function truth(spec: Spec): Uint8Array {
  const channels = CHANNELS[spec.colour];
  const out = new Uint8Array(spec.width * spec.height * 4);
  const max = (1 << spec.depth) - 1;
  const eight = (v: number): number => (spec.depth === 16 ? v >>> 8 : spec.depth < 8 ? Math.round((v * 255) / max) : v);
  for (let p = 0; p < spec.width * spec.height; p++) {
    const s = (c: number): number => spec.samples[p * channels + c];
    let px: number[];
    if (spec.colour === 3) {
      const idx = s(0);
      px = [spec.palette![3 * idx], spec.palette![3 * idx + 1], spec.palette![3 * idx + 2], spec.alphas && idx < spec.alphas.length ? spec.alphas[idx] : 255];
    } else if (spec.colour === 0) px = [eight(s(0)), eight(s(0)), eight(s(0)), spec.key && s(0) === spec.key[0] ? 0 : 255];
    else if (spec.colour === 2) px = [eight(s(0)), eight(s(1)), eight(s(2)), spec.key && s(0) === spec.key[0] && s(1) === spec.key[1] && s(2) === spec.key[2] ? 0 : 255];
    else if (spec.colour === 4) px = [eight(s(0)), eight(s(0)), eight(s(0)), eight(s(1))];
    else px = [eight(s(0)), eight(s(1)), eight(s(2)), eight(s(3))];
    out.set(px, 4 * p);
  }
  return out;
}

export const same = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((v, i) => v === b[i]);

/** The kinds of interlaced PNG, each with its non-interlaced twin built from the same samples. */
export const PNG_KINDS: [number, number][] = [
  [0, 1],
  [0, 2],
  [0, 4],
  [0, 8],
  [0, 16],
  [2, 8],
  [2, 16],
  [3, 1],
  [3, 2],
  [3, 4],
  [3, 8],
  [4, 8],
  [4, 16],
  [6, 8],
  [6, 16],
];

export function pngSpec(colour: number, depth: number, width: number, height: number, interlaced: boolean): Spec {
  const palette = Uint8Array.from({ length: 3 << depth }, (_, i) => (i * 73 + 11) & 255);
  const alphas = Uint8Array.from({ length: 1 << depth }, (_, i) => (i * 97 + 5) & 255);
  return {
    width,
    height,
    depth,
    colour,
    samples: samplesOf(width, height, CHANNELS[colour], depth, colour * 7 + depth),
    palette: colour === 3 ? palette : undefined,
    alphas: colour === 3 ? alphas : undefined,
    interlaced,
    filters: [0, 1, 2, 3, 4],
  };
}

/**
 * A grey or RGB spec with a colour key: its key is the samples of pixel 3, and every fourth pixel is set to the key's
 * values, so some pixels are see-through and their neighbours are not.
 */
export function keyedSpec(colour: number, depth: number, width: number, height: number, interlaced: boolean): Spec {
  const spec = pngSpec(colour, depth, width, height, interlaced);
  const channels = CHANNELS[colour];
  const key = Array.from({ length: channels }, (_, c) => spec.samples[3 * channels + c]);
  for (let p = 0; p < width * height; p += 4) for (let c = 0; c < channels; c++) spec.samples[p * channels + c] = key[c];
  return { ...spec, key };
}
