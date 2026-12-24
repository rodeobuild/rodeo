// A TIFF picture as a PNG, for the pictures a drawing can't keep as they are (it holds PNG and JPEG) and most browsers
// can't open: the first image of the file, in strips or tiles of 8-bit grey, RGB or RGBA (or a palette), packed with
// nothing, LZW, PackBits or Deflate, with or without the horizontal predictor. Anything else (CMYK, a JPEG inside, 16 bits,
// planes) is null, and the caller counts it as left out.

import { encodePng, inflate } from "@rodeo.build/codecs";

/** The most pixels decoded: past it a picture is left out, for the memory it would take. */
const MAX_PIXELS = 100_000_000;

function unPackBits(d: Uint8Array, size: number): Uint8Array {
  const out = new Uint8Array(size);
  for (let p = 0, n = 0; p < d.length && n < size; ) {
    const c = d[p++]!;
    if (c < 128) {
      const run = d.subarray(p, p + Math.min(c + 1, size - n));
      out.set(run, n);
      n += c + 1;
      p += c + 1;
    } else if (c > 128) {
      out.fill(d[p++]!, n, n + 257 - c);
      n += 257 - c;
    }
  }
  return out;
}

/** The PNG of a TIFF's first image, with its size, or null when it is of a kind not read. */
export async function tiffPng(b: Uint8Array): Promise<{ bytes: Uint8Array; width: number; height: number } | null> {
  const v = new DataView(b.buffer, b.byteOffset, b.length);
  const little = b[0] === 0x49 && b[1] === 0x49;
  if (b.length < 8 || (!little && !(b[0] === 0x4d && b[1] === 0x4d)) || v.getUint16(2, little) !== 42) return null;
  try {
    const dir = v.getUint32(4, little);
    const tags = new Map<number, number[]>();
    for (let i = 0, q = dir + 2; i < v.getUint16(dir, little); i++, q += 12) {
      const type = v.getUint16(q + 2, little);
      const size = type === 3 ? 2 : type === 4 ? 4 : type === 1 ? 1 : 0;
      if (!size) continue;
      const count = v.getUint32(q + 4, little);
      const from = count * size > 4 ? v.getUint32(q + 8, little) : q + 8;
      if (from + count * size > b.length) return null;
      tags.set(v.getUint16(q, little), Array.from({ length: count }, (_, k) => (size === 2 ? v.getUint16(from + 2 * k, little) : size === 4 ? v.getUint32(from + 4 * k, little) : b[from + k]!)));
    }
    const one = (tag: number, or: number): number => tags.get(tag)?.[0] ?? or;
    const [width, height, packing, color] = [one(256, 0), one(257, 0), one(259, 1), one(262, 1)];
    const samples = one(277, 1);
    const predictor = one(317, 1);
    const palette = tags.get(320);
    if (!width || !height || width * height > MAX_PIXELS || (tags.get(258) ?? [1]).some((n) => n !== 8) || (samples > 1 && one(284, 1) !== 1) || predictor > 2) return null;
    if (color === 2 ? samples < 3 : color === 3 ? samples !== 1 || palette?.length !== 768 : color > 1) return null;
    // TIFF's LZW is PDF's
    const lzw = packing === 5 ? (await import("@rodeo.build/pdf/read")).lzw : null;
    const unpack = (d: Uint8Array, size: number): Uint8Array | null => (packing === 1 ? d : lzw ? lzw(d, 1) : packing === 32773 ? unPackBits(d, size) : packing === 8 || packing === 32946 ? inflate(d) : null);
    // strips are tiles as wide as the picture
    const tiled = tags.has(322);
    const [tw, th] = tiled ? [one(322, 0), one(323, 0)] : [width, Math.min(one(278, height), height)];
    const offsets = tags.get(tiled ? 324 : 273) ?? [];
    const lengths = tags.get(tiled ? 325 : 279) ?? [];
    const across = Math.ceil(width / tw);
    if (!tw || !th || offsets.length < across * Math.ceil(height / th) || lengths.length < offsets.length) return null;
    // an extra sample is opacity only when the file says so
    const alpha = color === 2 && samples > 3 && one(338, 0) > 0;
    const channels = alpha ? 4 : 3;
    const pixels = new Uint8Array(width * height * channels);
    for (let i = 0; i < across * Math.ceil(height / th); i++) {
      const [x0, y0] = [(i % across) * tw, Math.floor(i / across) * th];
      const rows = tiled ? th : Math.min(th, height - y0);
      const d = unpack(b.subarray(offsets[i]!, offsets[i]! + lengths[i]!), tw * rows * samples);
      if (!d) return null;
      // unpacked in place where it is the file's own bytes: those aren't changed
      const t = predictor === 2 && packing === 1 ? d.slice() : d;
      if (predictor === 2) for (let y = 0; y < rows; y++) for (let k = y * tw * samples + samples, end = (y + 1) * tw * samples; k < end; k++) t[k] = t[k]! + t[k - samples]!;
      for (let y = 0; y < Math.min(rows, height - y0); y++) {
        for (let x = 0; x < Math.min(tw, width - x0); x++) {
          const from = (y * tw + x) * samples;
          const to = ((y0 + y) * width + x0 + x) * channels;
          const s = t[from]!;
          for (let c = 0; c < 3; c++) pixels[to + c] = color === 2 ? t[from + c]! : color === 3 ? palette![256 * c + s]! >> 8 : color === 0 ? 255 - s : s;
          if (alpha) pixels[to + 3] = t[from + 3]!;
        }
      }
    }
    return { bytes: encodePng(width, height, channels, pixels), width, height };
  } catch {
    return null;
  }
}
