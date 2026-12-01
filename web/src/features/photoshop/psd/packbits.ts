// Channel unpacking for the PSD reader: PackBits (RLE), zlib (ZIP) and the ZIP predictor that
// stores differences between neighbouring samples. Output is the channel's raw samples, big-endian,
// row by row. No DOM here.

/**
 * PackBits-decodes `src[s..srcEnd)` into `out[o..outEnd)`. A short or over-long run is cut at the
 * row's end rather than failing, so one bad row does not spoil the rest of a picture.
 */
export function unpackBits(src: Uint8Array, s: number, srcEnd: number, out: Uint8Array, o: number, outEnd: number): void {
  let i = s;
  let k = o;
  while (k < outEnd && i < srcEnd) {
    const n = src[i++];
    if (n < 128) {
      const c = Math.min(n + 1, outEnd - k, srcEnd - i);
      out.set(src.subarray(i, i + c), k);
      i += c;
      k += c;
    } else if (n > 128) {
      const c = Math.min(257 - n, outEnd - k);
      if (i >= srcEnd) break;
      out.fill(src[i++], k, k + c);
      k += c;
    }
    // 128 is a no-op
  }
}

/** Inflates zlib data (what Photoshop's ZIP compression stores). */
export async function inflate(bytes: Uint8Array): Promise<Uint8Array> {
  const ds = new DecompressionStream("deflate");
  const writer = ds.writable.getWriter();
  // a copy, so the stream gets a plain ArrayBuffer-backed array
  const writing = writer.write(new Uint8Array(bytes)).then(() => writer.close());
  writing.catch(() => undefined);
  const reader = ds.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.length;
  }
  const out = new Uint8Array(total);
  let o = 0;
  for (const c of chunks) {
    out.set(c, o);
    o += c.length;
  }
  return out;
}

/**
 * Undoes the ZIP-with-prediction differences. 16-bit: each big-endian word is added to the one
 * before it in its row. 32-bit: each byte is added to the one before it in its row, then the
 * bytes are put back in pixel order (the row holds all the first bytes, then all the second...).
 * Other depths are returned as they are.
 */
export function unpredict(raw: Uint8Array, w: number, h: number, rb: number, depth: number): Uint8Array {
  if (depth === 16) {
    for (let y = 0; y < h; y++) {
      const base = y * rb;
      let prev = 0;
      for (let x = 0; x < w; x++) {
        const i = base + 2 * x;
        prev = (prev + ((raw[i] << 8) | raw[i + 1])) & 0xffff;
        raw[i] = prev >> 8;
        raw[i + 1] = prev & 0xff;
      }
    }
    return raw;
  }
  if (depth === 32) {
    const out = new Uint8Array(rb * h);
    const row = new Uint8Array(w * 4);
    for (let y = 0; y < h; y++) {
      row.set(raw.subarray(y * rb, y * rb + w * 4));
      for (let j = 1; j < row.length; j++) row[j] = (row[j] + row[j - 1]) & 0xff;
      const base = y * rb;
      for (let x = 0; x < w; x++) {
        for (let b = 0; b < 4; b++) out[base + x * 4 + b] = row[b * w + x];
      }
    }
    return out;
  }
  return raw;
}

/** Bytes per row of `w` samples at `depth` bits (1-bit rows are padded to whole bytes). */
export function rowBytesOf(w: number, depth: number): number {
  return depth === 1 ? (w + 7) >> 3 : (w * depth) >> 3;
}

/**
 * Decodes one channel's stored bytes (after its compression code) into raw samples: `rb * h` bytes.
 * `big` is PSB, where RLE row counts are 4 bytes.
 */
export async function channelRaw(
  body: Uint8Array,
  comp: number,
  w: number,
  h: number,
  depth: number,
  big: boolean,
): Promise<Uint8Array> {
  const rb = rowBytesOf(w, depth);
  const size = rb * h;
  if (comp === 0) {
    if (body.length < size) throw new Error("the picture data is cut short");
    return body.subarray(0, size);
  }
  if (comp === 1) {
    const cw = big ? 4 : 2;
    const countsLen = h * cw;
    if (body.length < countsLen) throw new Error("the picture data is cut short (RLE rows)");
    const raw = new Uint8Array(size);
    let p = countsLen;
    for (let y = 0; y < h; y++) {
      const o = y * cw;
      let count = 0;
      for (let b = 0; b < cw; b++) count = count * 256 + body[o + b];
      if (p + count > body.length) throw new Error("the picture data is cut short (RLE)");
      unpackBits(body, p, p + count, raw, y * rb, (y + 1) * rb);
      p += count;
    }
    return raw;
  }
  if (comp === 2 || comp === 3) {
    const raw = await inflate(body);
    if (raw.length < size) throw new Error("the picture data is cut short (ZIP)");
    const cut = raw.subarray(0, size);
    return comp === 3 ? unpredict(cut, w, h, rb, depth) : cut;
  }
  throw new Error(`picture compression ${comp} is not known`);
}
