// A baseline JPEG decoder for the EMF writer, which has to put a JPEG picture in its records as pixels (a screen
// draws a JPEG-compressed DIB only through a printer). It reads the sequential Huffman JPEGs (SOF0 and SOF1, 8 bits a
// sample) with one, three or four components, restart intervals and Adobe's colour-transform flag. The EMF writer
// gets RGB from decodeJpeg, which still refuses CMYK; the PDF reader gets the samples as they are from
// decodeJpegSamples (CMYK included, with YCCK turned to CMYK). Progressive (SOF2) and arithmetic-coded files are
// refused with a message, so a caller can count them and move on.
// Chroma is upsampled by replication, not libjpeg's fancy upsampling, so a chroma edge can differ by a pixel from
// another decoder. Nothing is written to disk.

/** Decoded pixels: top-down RGB, three bytes a pixel. */
export interface JpegPixels {
  readonly width: number;
  readonly height: number;
  readonly rgb: Uint8Array;
}

/**
 * Decoded samples: top-down, `comps` bytes a pixel, as the file stores them. One component is gray, three are RGB
 * (YCbCr turned to RGB), four are CMYK (YCCK turned to CMYK, else as stored). Adobe's APP14 marker is not used:
 * a PDF's Decode array says what the samples mean.
 */
export interface JpegSamples {
  readonly width: number;
  readonly height: number;
  readonly comps: 1 | 3 | 4;
  readonly samples: Uint8Array;
}

/** The natural (row by row) index of each of a block's 64 coefficients, in the zigzag order the file codes them. */
const ZIGZAG = new Int32Array([0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28, 35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63]);

/** A Huffman table as Annex C builds its canonical codes: per code length, the first code, the last code (-1 for none) and the index of the first symbol. */
interface Huffman {
  readonly minCode: Int32Array;
  readonly maxCode: Int32Array;
  readonly valPtr: Int32Array;
  readonly symbols: Uint8Array;
}

interface Component {
  readonly id: number;
  readonly h: number;
  readonly v: number;
  readonly tq: number;
  dc: Huffman | null;
  ac: Huffman | null;
  /** the coefficients in natural order, 64 a block, blocks row by row over the whole MCU grid */
  readonly coef: Int16Array;
  readonly blocksPerLine: number;
  readonly blocksPerColumn: number;
  pred: number;
}

interface Frame {
  readonly width: number;
  readonly height: number;
  readonly comps: Component[];
  readonly hmax: number;
  readonly vmax: number;
}

function buildHuffman(counts: Uint8Array, symbols: Uint8Array): Huffman {
  const minCode = new Int32Array(17);
  const maxCode = new Int32Array(17).fill(-1);
  const valPtr = new Int32Array(17);
  let code = 0;
  let k = 0;
  for (let len = 1; len <= 16; len++) {
    const n = counts[len - 1];
    valPtr[len] = k;
    minCode[len] = code;
    code += n;
    k += n;
    if (n) maxCode[len] = code - 1;
    code <<= 1;
  }
  return { minCode, maxCode, valPtr, symbols };
}

/** Decodes a baseline JPEG into top-down RGB pixels. Throws an Error with a message for a file it cannot read, and for CMYK. */
export function decodeJpeg(bytes: Uint8Array): JpegPixels {
  const { frame, quant, adobeTransform } = readJpeg(bytes);
  if (frame.comps.length === 4) throw new Error("only one- and three-component JPEGs are read (this one has a different component count)");
  const samples = toSamples(frame, quant, adobeTransform);
  if (frame.comps.length === 3) return { width: frame.width, height: frame.height, rgb: samples };
  const rgb = new Uint8Array(frame.width * frame.height * 3);
  for (let i = 0; i < samples.length; i++) rgb.fill(samples[i], 3 * i, 3 * i + 3);
  return { width: frame.width, height: frame.height, rgb };
}

/** Decodes a baseline JPEG to its samples: gray, RGB or CMYK (see JpegSamples). Throws an Error with a message for a file it cannot read. */
export function decodeJpegSamples(bytes: Uint8Array): JpegSamples {
  const { frame, quant, adobeTransform } = readJpeg(bytes);
  const comps = frame.comps.length as 1 | 3 | 4;
  return { width: frame.width, height: frame.height, comps, samples: toSamples(frame, quant, adobeTransform) };
}

/** Reads a baseline JPEG's markers and entropy-coded data into its frame and tables. Throws an Error with a message for a file it cannot read. */
function readJpeg(bytes: Uint8Array): { frame: Frame; quant: Int32Array[]; adobeTransform: number } {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) throw new Error("it isn't a JPEG");
  const quant: Int32Array[] = [];
  const dcTables: (Huffman | null)[] = [null, null, null, null];
  const acTables: (Huffman | null)[] = [null, null, null, null];
  let frame: Frame | null = null;
  let restartInterval = 0;
  let adobeTransform = -1;
  let p = 2;
  const u16 = (o: number): number => (bytes[o] << 8) | bytes[o + 1];
  while (p < bytes.length) {
    if (bytes[p] !== 0xff) throw new Error("the JPEG's markers are out of step");
    const marker = bytes[p + 1];
    if (marker === 0xff) {
      p++;
      continue;
    }
    if (marker === 0xd9) break;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      p += 2;
      continue;
    }
    if (p + 4 > bytes.length) throw new Error("the JPEG is cut off in a marker");
    const len = u16(p + 2);
    const seg = p + 4;
    const end = p + 2 + len;
    if (len < 2 || end > bytes.length) throw new Error("the JPEG is cut off in a segment");
    switch (marker) {
      case 0xdb: {
        // quantisation tables: a precision and an id in one byte, then 64 values (bytes, or 16-bit at precision 1)
        let q = seg;
        while (q < end) {
          const pq = bytes[q] >> 4;
          const tq = bytes[q] & 3;
          const table = new Int32Array(64);
          for (let k = 0; k < 64; k++) table[ZIGZAG[k]] = pq ? u16(q + 1 + 2 * k) : bytes[q + 1 + k];
          quant[tq] = table;
          q += 1 + (pq ? 128 : 64);
        }
        break;
      }
      case 0xc4: {
        // Huffman tables: a class (0 DC, 1 AC) and an id, the 16 counts of each code length, then the symbols
        let q = seg;
        while (q < end) {
          const cls = bytes[q] >> 4;
          const id = bytes[q] & 3;
          const counts = bytes.subarray(q + 1, q + 17);
          const total = counts.reduce((s, n) => s + n, 0);
          const symbols = bytes.slice(q + 17, q + 17 + total);
          if (symbols.length < total) throw new Error("a Huffman table is cut off");
          (cls ? acTables : dcTables)[id] = buildHuffman(counts, symbols);
          q += 17 + total;
        }
        break;
      }
      case 0xc0:
      case 0xc1: {
        if (bytes[seg] !== 8) throw new Error("only 8-bit JPEG samples are read");
        const height = u16(seg + 1);
        const width = u16(seg + 3);
        const n = bytes[seg + 5];
        if (!(width > 0 && height > 0) || !(n === 1 || n === 3 || n === 4)) throw new Error("only one-, three- and four-component JPEGs are read (this one has a different component count)");
        const parts: { id: number; h: number; v: number; tq: number }[] = [];
        for (let c = 0; c < n; c++) {
          const o = seg + 6 + 3 * c;
          parts.push({ id: bytes[o], h: bytes[o + 1] >> 4 || 1, v: bytes[o + 1] & 15 || 1, tq: bytes[o + 2] & 3 });
        }
        const hmax = Math.max(...parts.map((c) => c.h));
        const vmax = Math.max(...parts.map((c) => c.v));
        const mcusX = Math.ceil(width / (8 * hmax));
        const mcusY = Math.ceil(height / (8 * vmax));
        const comps = parts.map((c) => {
          const blocksPerLine = mcusX * c.h;
          const blocksPerColumn = mcusY * c.v;
          return { ...c, dc: null, ac: null, coef: new Int16Array(blocksPerLine * blocksPerColumn * 64), blocksPerLine, blocksPerColumn, pred: 0 };
        });
        frame = { width, height, comps, hmax, vmax };
        break;
      }
      case 0xc2:
      case 0xc3:
      case 0xc5:
      case 0xc6:
      case 0xc7:
      case 0xc9:
      case 0xca:
      case 0xcb:
      case 0xcd:
      case 0xce:
      case 0xcf:
        throw new Error("only baseline JPEGs are read (this one is progressive, lossless or arithmetic coded)");
      case 0xdd:
        restartInterval = u16(seg);
        break;
      case 0xee:
        // Adobe: the transform flag is the twelfth byte of the segment (0 for RGB, 1 for YCbCr)
        if (len >= 14 && bytes[seg] === 0x41 && bytes[seg + 1] === 0x64 && bytes[seg + 2] === 0x6f) adobeTransform = bytes[seg + 11];
        break;
      case 0xda: {
        if (!frame) throw new Error("a JPEG's scan comes before its frame");
        const ns = bytes[seg];
        const scan: Component[] = [];
        for (let s = 0; s < ns; s++) {
          const cid = bytes[seg + 1 + 2 * s];
          const tables = bytes[seg + 2 + 2 * s];
          const comp = frame.comps.find((c) => c.id === cid);
          if (!comp) throw new Error("a scan names a component the frame lacks");
          comp.dc = dcTables[tables >> 4] ?? null;
          comp.ac = acTables[tables & 15] ?? null;
          scan.push(comp);
        }
        p = decodeScan(bytes, end, scan, frame, restartInterval);
        continue;
      }
      default:
        break;
    }
    p = end;
  }
  if (!frame) throw new Error("the JPEG has no frame");
  return { frame, quant, adobeTransform };
}

/** Reads the entropy-coded data of one scan into its components' coefficients; returns the offset of the next marker. */
function decodeScan(bytes: Uint8Array, start: number, scan: Component[], frame: Frame, restartInterval: number): number {
  let pos = start;
  let buf = 0;
  let bits = 0;
  let atMarker = false;
  const readBit = (): number => {
    if (bits === 0) {
      let byte = 0;
      if (!atMarker && pos < bytes.length) {
        if (bytes[pos] === 0xff) {
          if (bytes[pos + 1] === 0) {
            byte = 0xff;
            pos += 2;
          } else atMarker = true;
        } else {
          byte = bytes[pos];
          pos++;
        }
      }
      buf = byte;
      bits = 8;
    }
    bits--;
    return (buf >> bits) & 1;
  };
  const receive = (n: number): number => {
    let v = 0;
    for (let k = 0; k < n; k++) v = (v << 1) | readBit();
    return v;
  };
  const symbol = (t: Huffman | null): number => {
    if (!t) throw new Error("a JPEG scan uses a Huffman table it does not have");
    let code = 0;
    for (let len = 1; len <= 16; len++) {
      code = (code << 1) | readBit();
      if (t.maxCode[len] >= 0 && code <= t.maxCode[len]) return t.symbols[t.valPtr[len] + code - t.minCode[len]];
    }
    throw new Error("a Huffman code in the JPEG is not in its table");
  };
  const block = (c: Component, base: number): void => {
    const t = symbol(c.dc);
    c.pred += t ? extend(receive(t), t) : 0;
    c.coef[base] = c.pred;
    for (let k = 1; k < 64; ) {
      const rs = symbol(c.ac);
      const r = rs >> 4;
      const s = rs & 15;
      if (s === 0) {
        if (r !== 15) break;
        k += 16;
        continue;
      }
      k += r;
      if (k > 63) break;
      c.coef[base + ZIGZAG[k]] = extend(receive(s), s);
      k++;
    }
  };
  const { width, height, hmax, vmax } = frame;
  // a scan of one component walks that component's own blocks (its share of the image); an interleaved scan walks the MCUs
  const single = scan.length === 1 ? scan[0] : null;
  const cols = single ? Math.ceil(Math.ceil((width * single.h) / hmax) / 8) : Math.ceil(width / (8 * hmax));
  const rows = single ? Math.ceil(Math.ceil((height * single.v) / vmax) / 8) : Math.ceil(height / (8 * vmax));
  for (const c of scan) c.pred = 0;
  for (let m = 0; m < cols * rows; m++) {
    if (restartInterval && m > 0 && m % restartInterval === 0) {
      // a restart: the bits left over are dropped, the predictors reset, and the marker (RST0 to RST7) is passed
      bits = 0;
      atMarker = false;
      while (pos + 1 < bytes.length && !(bytes[pos] === 0xff && bytes[pos + 1] >= 0xd0 && bytes[pos + 1] <= 0xd7)) pos++;
      pos += 2;
      for (const c of scan) c.pred = 0;
    }
    const my = Math.floor(m / cols);
    const mx = m % cols;
    if (single) block(single, (my * single.blocksPerLine + mx) * 64);
    else
      for (const c of scan) {
        for (let v = 0; v < c.v; v++) {
          for (let h = 0; h < c.h; h++) block(c, ((my * c.v + v) * c.blocksPerLine + mx * c.h + h) * 64);
        }
      }
  }
  // the scan ends at the next marker that is neither a stuffed byte nor a restart
  while (pos + 1 < bytes.length && !(bytes[pos] === 0xff && bytes[pos + 1] !== 0 && !(bytes[pos + 1] >= 0xd0 && bytes[pos + 1] <= 0xd7))) pos++;
  return pos;
}

/** The magnitude of a received value of `n` bits, with its sign (JPEG's EXTEND). */
function extend(v: number, n: number): number {
  return n === 0 ? 0 : v < 1 << (n - 1) ? v - (1 << n) + 1 : v;
}

/** cos((2x + 1) u π / 16) with the 1/√2 of the first frequency, halved: the 8-point inverse DCT's basis. */
const BASIS = (() => {
  const out = new Float64Array(64);
  for (let x = 0; x < 8; x++) {
    for (let u = 0; u < 8; u++) out[x * 8 + u] = ((u === 0 ? Math.SQRT1_2 : 1) * Math.cos(((2 * x + 1) * u * Math.PI) / 16)) / 2;
  }
  return out;
})();

/** One block's dequantised coefficients (natural order) to 64 samples, level-shifted and clamped to 0..255. */
function idct(coef: Int16Array, base: number, q: Int32Array, out: Uint8Array, outBase: number, stride: number): void {
  const tmp = new Float64Array(64);
  for (let y = 0; y < 8; y++) {
    for (let u = 0; u < 8; u++) {
      let s = 0;
      for (let v = 0; v < 8; v++) s += BASIS[y * 8 + v] * coef[base + v * 8 + u] * q[v * 8 + u];
      tmp[y * 8 + u] = s;
    }
  }
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      let s = 0;
      for (let u = 0; u < 8; u++) s += BASIS[x * 8 + u] * tmp[y * 8 + u];
      const value = Math.round(s + 128);
      out[outBase + y * stride + x] = value < 0 ? 0 : value > 255 ? 255 : value;
    }
  }
}

/** The samples of every component, upsampled to the image's size, colour-converted: gray, RGB or CMYK, interleaved. */
function toSamples(frame: Frame, quant: Int32Array[], adobeTransform: number): Uint8Array {
  const { width, height, comps, hmax, vmax } = frame;
  if (comps.length !== 1 && comps.length !== 3 && comps.length !== 4) throw new Error("only one-, three- and four-component JPEGs are read");
  const planes = comps.map((c) => {
    const q = quant[c.tq];
    if (!q) throw new Error("a JPEG component uses a quantisation table it does not have");
    const pw = c.blocksPerLine * 8;
    const ph = c.blocksPerColumn * 8;
    const plane = new Uint8Array(pw * ph);
    for (let by = 0; by < c.blocksPerColumn; by++) {
      for (let bx = 0; bx < c.blocksPerLine; bx++) idct(c.coef, (by * c.blocksPerLine + bx) * 64, q, plane, by * 8 * pw + bx * 8, pw);
    }
    return { plane, pw, sx: c.h / hmax, sy: c.v / vmax };
  });
  const n = planes.length;
  const out = new Uint8Array(width * height * n);
  // three components are YCbCr unless Adobe's flag says RGB (0); four are YCCK when Adobe's flag says 2, else CMYK as stored
  const ycc = n === 3 && adobeTransform !== 0;
  const ycck = n === 4 && adobeTransform === 2;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = (k: number): number => {
        const pl = planes[k];
        return pl.plane[Math.floor(y * pl.sy) * pl.pw + Math.floor(x * pl.sx)];
      };
      const o = (y * width + x) * n;
      if (n === 1) {
        out[o] = at(0);
      } else if (ycc) {
        const Y = at(0);
        const cb = at(1) - 128;
        const cr = at(2) - 128;
        out[o] = clamp(Y + 1.402 * cr);
        out[o + 1] = clamp(Y - 0.344136 * cb - 0.714136 * cr);
        out[o + 2] = clamp(Y + 1.772 * cb);
      } else if (ycck) {
        // the YCC part turns to RGB, and its inverse is the cyan, magenta and yellow (the black stays as it is)
        const Y = at(0);
        const cb = at(1) - 128;
        const cr = at(2) - 128;
        out[o] = 255 - clamp(Y + 1.402 * cr);
        out[o + 1] = 255 - clamp(Y - 0.344136 * cb - 0.714136 * cr);
        out[o + 2] = 255 - clamp(Y + 1.772 * cb);
        out[o + 3] = at(3);
      } else {
        for (let k = 0; k < n; k++) out[o + k] = at(k);
      }
    }
  }
  return out;
}

function clamp(v: number): number {
  const r = Math.round(v);
  return r < 0 ? 0 : r > 255 ? 255 : r;
}
