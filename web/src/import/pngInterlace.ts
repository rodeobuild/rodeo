// The scanline rules every PNG reader here shares: the five row filters (PNG 9.2 to 9.4) undone, and the Adam7
// interlace (PNG 8.2), whose seven passes are each filtered rows of their own and go back to their places in the
// picture. decodePng (glbPng.ts, for textures, the converter's pictures and EMF export) and the PDF writer's PNG
// path (pdfImage.ts) both use these, so an interlaced PNG is read by one routine in both places.

/** The starting column, starting row, column step and row step of each of a PNG's seven Adam7 passes (PNG 8.2). */
export const ADAM7: readonly [number, number, number, number][] = [
  [0, 0, 8, 8],
  [4, 0, 8, 8],
  [0, 4, 4, 8],
  [2, 0, 4, 4],
  [0, 2, 2, 4],
  [1, 0, 2, 2],
  [0, 1, 1, 2],
];

/** The Paeth predictor (PNG 9.4): the one of a, b and c nearest to a + b - c, ties in that order. */
export function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

/**
 * The bytes of a non-interlaced image's rows, with each row's filter undone. `raw` holds, for each row, its filter
 * byte and then its bytes; the result is the rows' bytes alone, `stride` to a row. Throws for a filter byte it does not know.
 */
export function unfilterRows(raw: Uint8Array, width: number, height: number, channels: number, depth: number): Uint8Array {
  const stride = Math.ceil((width * channels * depth) / 8);
  const bpp = Math.max(1, Math.ceil((channels * depth) / 8));
  if (raw.length < (stride + 1) * height) throw new Error("the PNG's pixels are short");
  const out = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)];
    if (f > 4) throw new Error("a PNG row has a bad filter");
    const src = y * (stride + 1) + 1;
    const at = y * stride;
    for (let x = 0; x < stride; x++) {
      const v = raw[src + x];
      const left = x >= bpp ? out[at + x - bpp] : 0;
      const up = y > 0 ? out[at - stride + x] : 0;
      const corner = x >= bpp && y > 0 ? out[at - stride + x - bpp] : 0;
      out[at + x] = f === 0 ? v : f === 1 ? v + left : f === 2 ? v + up : f === 3 ? v + ((left + up) >> 1) : v + paeth(left, up, corner);
    }
  }
  return out;
}

/**
 * The rows of an Adam7 interlaced image, as the rows of a whole image: each pass is its own filtered rows (a pass with
 * no pixels has none, and is skipped), and each pixel goes back to its place in the picture. The result has the layout
 * unfilterRows gives a whole image: `stride` bytes to a row, with the samples packed as the PNG packs them.
 */
export function adam7Rows(raw: Uint8Array, width: number, height: number, channels: number, depth: number): Uint8Array {
  const bits = channels * depth;
  const stride = Math.ceil((width * bits) / 8);
  const out = new Uint8Array(stride * height);
  let at = 0;
  for (const [x0, y0, dx, dy] of ADAM7) {
    const pw = width > x0 ? Math.ceil((width - x0) / dx) : 0;
    const ph = height > y0 ? Math.ceil((height - y0) / dy) : 0;
    if (pw === 0 || ph === 0) continue;
    const pstride = Math.ceil((pw * bits) / 8);
    const need = (pstride + 1) * ph;
    if (at + need > raw.length) throw new Error("the PNG's pixels are short");
    const rows = unfilterRows(raw.subarray(at, at + need), pw, ph, channels, depth);
    at += need;
    for (let j = 0; j < ph; j++) {
      const line = rows.subarray(j * pstride, (j + 1) * pstride);
      const y = y0 + j * dy;
      for (let i = 0; i < pw; i++) {
        const x = x0 + i * dx;
        if (depth < 8) {
          // a sample below 8 bits: its bits go to their place in the row, high bits first
          const per = 8 / depth;
          const v = (line[Math.floor(i / per)] >> (8 - depth * ((i % per) + 1))) & ((1 << depth) - 1);
          out[y * stride + Math.floor(x / per)] |= v << (8 - depth * ((x % per) + 1));
        } else {
          const bytes = bits / 8;
          out.set(line.subarray(i * bytes, (i + 1) * bytes), y * stride + x * bytes);
        }
      }
    }
  }
  return out;
}
