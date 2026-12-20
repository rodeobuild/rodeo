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

/** PackBits-encodes one row of bytes. */
export function packRow(row: Uint8Array): Uint8Array {
  const n = row.length;
  const out = new Uint8Array(n * 2 + 2);
  let o = 0;
  let i = 0;
  while (i < n) {
    let run = 1;
    while (i + run < n && run < 128 && row[i + run] === row[i]) run++;
    if (run >= 2) {
      out[o++] = (257 - run) & 255;
      out[o++] = row[i];
      i += run;
      continue;
    }
    // a literal run: up to 128 bytes, stopping before a pair of equal bytes
    let end = i + 1;
    while (end < n && end - i < 128 && !(end + 1 < n && row[end] === row[end + 1])) end++;
    out[o++] = end - i - 1;
    out.set(row.subarray(i, end), o);
    o += end - i;
    i = end;
  }
  return out.subarray(0, o);
}

/**
 * PackBits: a run of 2 to 128 equal bytes is a header 257 − n (−(n − 1) as a signed byte) and the
 * byte; 1 to 128 other bytes are a header n − 1 and the bytes. A literal stops before a run of
 * three, where a run saves a byte. Returns the bytes written to `out`.
 */
export function packBits(src: Uint8Array, out: Uint8Array): number {
  const n = src.length;
  let i = 0;
  let o = 0;
  while (i < n) {
    if (i + 1 < n && src[i] === src[i + 1]) {
      let run = 2;
      while (i + run < n && run < 128 && src[i + run] === src[i]) run++;
      out[o++] = 257 - run;
      out[o++] = src[i];
      i += run;
      continue;
    }
    const start = i++;
    while (i < n && i - start < 128 && !(i + 2 < n && src[i] === src[i + 1] && src[i] === src[i + 2])) i++;
    out[o++] = i - start - 1;
    for (let k = start; k < i; k++) out[o++] = src[k];
  }
  return o;
}

/** PackBits undone: `length` bytes from `src` at `at` (psd.check.ts reads files back with it). */
export function unpackBitsExact(src: Uint8Array, at: number, end: number, length: number): Uint8Array {
  const out = new Uint8Array(length);
  let o = 0;
  let i = at;
  while (i < end && o < length) {
    const header = src[i++];
    if (header < 128) {
      const n = header + 1;
      out.set(src.subarray(i, i + n), o);
      o += n;
      i += n;
    } else if (header > 128) {
      const n = 257 - header;
      out.fill(src[i++], o, o + n);
      o += n;
    }
  }
  if (o !== length) throw new Error(`a packed row gave ${o} bytes, not ${length}`);
  return out;
}
