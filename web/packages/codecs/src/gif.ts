// GIF frames, quantized and LZW-coded, and the GIF89a file they make: gifenc 1.0.3's bytes to the bit (its MIT notice is
// in NOTICES.md). quantize is gifenc's pairwise-merge quantizer on the rgb565 bins with no alpha (the only format the
// editor uses); applyPalette maps each pixel to its 565 key's first nearest colour (ties go to the later palette entry);
// the LZW coder and the container follow gifenc's writeFrame in its auto mode: the header and the global colour table on
// the first frame, a local table on the rest, the graphic control and Netscape loop blocks, and the trailer at the end.
// ../rust/src/gif.rs makes the same bytes; gifWasm.check.ts holds both to gifenc.

/** [r, g, b] entries, 1 to 256 of them */
export type GifPalette = number[][];

/** One frame of a GIF file: its indexed pixels (one palette index per pixel), its size, and its colour table. */
export interface GifFrame {
  index: Uint8Array;
  width: number;
  height: number;
  /** the colour table; the first frame's is the file's global one, the rest carry their own */
  palette?: GifPalette;
  /** milliseconds the frame shows */
  delay?: number;
  /** the disposal method, 0 to 7; -1 (the default) leaves it to the graphic control's own rule */
  dispose?: number;
  transparent?: boolean;
  /** the palette index that is transparent, 0 to 255 */
  transparentIndex?: number;
}

/** A frame quantized from RGBA pixels: its palette index per pixel and the palette. */
export interface GifFrameImage {
  index: Uint8Array;
  palette: GifPalette;
}

const BINCOUNT = 65536;
const HSIZE = 5003;
const BITS = 12;

interface Bin {
  rc: number;
  gc: number;
  bc: number;
  cnt: number;
  nn: number;
  fw: number;
  bk: number;
  tm: number;
  mtm: number;
  err: number;
}

function newBin(): Bin {
  return { rc: 0, gc: 0, bc: 0, cnt: 0, nn: 0, fw: 0, bk: 0, tm: 0, mtm: 0, err: 0 };
}

function sqr(value: number): number {
  return value * value;
}

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

function findNn(bins: Bin[], idx: number): void {
  let nn = 0;
  let err = 1e100;
  const bin1 = bins[idx]!;
  const n1 = bin1.cnt;
  const wr = bin1.rc;
  const wg = bin1.gc;
  const wb = bin1.bc;
  for (let i = bin1.fw; i !== 0; i = bins[i]!.fw) {
    const bin = bins[i]!;
    const n2 = bin.cnt;
    const nerr2 = (n1 * n2) / (n1 + n2);
    if (nerr2 >= err) continue;
    let nerr = 0;
    nerr += nerr2 * sqr(bin.rc - wr);
    if (nerr >= err) continue;
    nerr += nerr2 * sqr(bin.gc - wg);
    if (nerr >= err) continue;
    nerr += nerr2 * sqr(bin.bc - wb);
    if (nerr >= err) continue;
    err = nerr;
    nn = i;
  }
  bin1.err = err;
  bin1.nn = nn;
}

function existsInPalette(palette: GifPalette, color: number[]): boolean {
  for (const p of palette) {
    if (p[0] === color[0] && p[1] === color[1] && p[2] === color[2]) return true;
  }
  return false;
}

/** gifenc's quantize, with its default format (rgb565) and no alpha: up to `maxColors` colours from RGBA pixels. */
export function quantize(rgba: ArrayLike<number>, maxColors: number): GifPalette {
  const size = rgba.length >> 2;
  // the histogram: one bin per rgb565 key, in the order the keys come
  const slots: (Bin | undefined)[] = new Array(BINCOUNT);
  for (let p = 0; p < size; p++) {
    const o = p * 4;
    const r = rgba[o]!;
    const g = rgba[o + 1]!;
    const b = rgba[o + 2]!;
    const index = ((r << 8) & 0xf800) | ((g << 2) & 0x03e0) | (b >> 3);
    let bin = slots[index];
    if (!bin) {
      bin = newBin();
      slots[index] = bin;
    }
    bin.rc += r;
    bin.gc += g;
    bin.bc += b;
    bin.cnt++;
  }
  // cluster the non-empty bins at one end: the means of each bin
  const bins: Bin[] = [];
  for (let k = 0; k < BINCOUNT; k++) {
    const bin = slots[k];
    if (bin) {
      const d = 1.0 / bin.cnt;
      bin.rc *= d;
      bin.gc *= d;
      bin.bc *= d;
      bins.push(bin);
    }
  }
  const maxbins = bins.length;
  const bincountMinusOne = BINCOUNT - 1;
  const heap = new Uint32Array(BINCOUNT + 1);

  let useSqrt = true;
  if (sqr(maxColors) / maxbins < 0.022) useSqrt = false;

  let i = 0;
  for (; i < maxbins - 1; ++i) {
    bins[i]!.fw = i + 1;
    bins[i + 1]!.bk = i;
    if (useSqrt) bins[i]!.cnt = Math.sqrt(bins[i]!.cnt);
  }
  if (useSqrt) bins[i]!.cnt = Math.sqrt(bins[i]!.cnt);

  // the heap of nearest neighbours, least error at the top
  let h: number;
  let l: number;
  let l2: number;
  for (i = 0; i < maxbins; ++i) {
    findNn(bins, i);
    const err = bins[i]!.err;
    for (l = ++heap[0]; l > 1; l = l2!) {
      l2 = l >> 1;
      if (bins[(h = heap[l2]!)]!.err <= err) break;
      heap[l] = h;
    }
    heap[l!] = i;
  }

  // merge the bins that raise the error least, until maxColors are left
  const extbins = maxbins - maxColors;
  for (i = 0; i < extbins; ) {
    let tb: Bin;
    let tbIndex: number;
    for (;;) {
      let b1 = heap[1]!;
      tbIndex = b1;
      tb = bins[b1]!;
      if (tb.tm >= tb.mtm && bins[tb.nn]!.mtm <= tb.tm) break;
      if (tb.mtm === bincountMinusOne) {
        b1 = heap[1] = heap[heap[0]--]!;
      } else {
        findNn(bins, b1);
        tb.tm = i;
      }
      const err = bins[b1]!.err;
      let k: number;
      for (k = 1; (l2 = k + k) <= heap[0]; k = l2) {
        if (l2 < heap[0] && bins[heap[l2]!]!.err > bins[heap[l2 + 1]!]!.err) l2++;
        if (err <= bins[(h = heap[l2]!)]!.err) break;
        heap[k] = h;
      }
      heap[k] = b1;
    }
    const nb = bins[bins[tbIndex]!.nn]!;
    const n1 = tb.cnt;
    const n2 = nb.cnt;
    const d = 1.0 / (n1 + n2);
    tb.rc = d * (n1 * tb.rc + n2 * nb.rc);
    tb.gc = d * (n1 * tb.gc + n2 * nb.gc);
    tb.bc = d * (n1 * tb.bc + n2 * nb.bc);
    tb.cnt += nb.cnt;
    tb.mtm = ++i;

    // unchain the merged bin
    bins[nb.bk]!.fw = nb.fw;
    bins[nb.fw]!.bk = nb.bk;
    nb.mtm = bincountMinusOne;
  }

  // the palette: the bins in chain order, equal colours once
  const palette: GifPalette = [];
  i = 0;
  for (;;) {
    const bin = bins[i]!;
    const r = clamp(Math.round(bin.rc), 0, 0xff);
    const g = clamp(Math.round(bin.gc), 0, 0xff);
    const b = clamp(Math.round(bin.bc), 0, 0xff);
    const color = [r, g, b];
    if (!existsInPalette(palette, color)) palette.push(color);
    i = bin.fw;
    if (i === 0) break;
  }
  return palette;
}

/** gifenc's applyPalette for the rgb565 format: each pixel's index, by its 565 key's first nearest palette colour. */
export function applyPalette(rgba: ArrayLike<number>, palette: GifPalette): Uint8Array {
  if (palette.length > 256) throw new Error("applyPalette() only works with 256 colors or less");
  const length = rgba.length >> 2;
  const index = new Uint8Array(length);
  const cache: (number | undefined)[] = new Array(BINCOUNT);
  for (let p = 0; p < length; p++) {
    const o = p * 4;
    const r = rgba[o]!;
    const g = rgba[o + 1]!;
    const b = rgba[o + 2]!;
    const key = ((r << 8) & 0xf800) | ((g << 2) & 0x03e0) | (b >> 3);
    let idx = cache[key];
    if (idx === undefined) {
      idx = nearestRgb(r, g, b, palette);
      cache[key] = idx;
    }
    index[p] = idx;
  }
  return index;
}

/** The last palette entry at the least squared distance: gifenc's `curdist > mindist` test keeps an equal one. */
function nearestRgb(r: number, g: number, b: number, palette: GifPalette): number {
  let k = 0;
  let mindist = 1e100;
  for (let i = 0; i < palette.length; i++) {
    const px2 = palette[i]!;
    let curdist = sqr(px2[0]! - r);
    if (curdist > mindist) continue;
    curdist += sqr(px2[1]! - g);
    if (curdist > mindist) continue;
    curdist += sqr(px2[2]! - b);
    if (curdist > mindist) continue;
    mindist = curdist;
    k = i;
  }
  return k;
}

/** One RGBA frame, quantized to 256 colours: gifenc's quantize(rgba, 256) and applyPalette on it. */
export function gifFrame(rgba: ArrayLike<number>): GifFrameImage {
  const palette = quantize(rgba, 256);
  return { index: applyPalette(rgba, palette), palette };
}

/** The bytes gifenc's stream grows: a byte array that takes writes at its end. */
class Stream {
  private buf = new Uint8Array(4096);
  private len = 0;

  byte(value: number): void {
    this.ensure(this.len + 1);
    this.buf[this.len++] = value;
  }

  /** `count` bytes of `src` from `from` */
  bytes(src: Uint8Array, from: number, count: number): void {
    this.ensure(this.len + count);
    for (let i = 0; i < count; i++) this.buf[this.len++] = src[from + i]!;
  }

  finish(): Uint8Array {
    return this.buf.slice(0, this.len);
  }

  private ensure(need: number): void {
    if (need <= this.buf.length) return;
    const next = new Uint8Array(Math.max(need, this.buf.length * 2));
    next.set(this.buf.subarray(0, this.len), 0);
    this.buf = next;
  }
}

/** gifenc's LZW coder for 8-bit indexes (its colorDepth is 8 here): the image data sub-blocks and their terminator. */
function lzwEncode(pixels: Uint8Array, out: Stream): void {
  const hsize = HSIZE;
  const initCodeSize = 8;
  const accum = new Uint8Array(256);
  const htab = new Int32Array(HSIZE).fill(-1);
  const codetab = new Int32Array(HSIZE);

  let curAccum = 0;
  let curBits = 0;
  const initBits = initCodeSize + 1;
  const gInitBits = initBits;
  let clearFlg = false;
  let nBits = gInitBits;
  let maxcode = (1 << nBits) - 1;
  const ClearCode = 1 << (initBits - 1);
  const EOFCode = ClearCode + 1;
  let freeEnt = ClearCode + 2;
  let aCount = 0;

  let ent = pixels[0]!;
  let hshift = 0;
  for (let fcode = hsize; fcode < 65536; fcode *= 2) ++hshift;
  hshift = 8 - hshift;

  out.byte(initCodeSize);
  output(ClearCode);

  for (let idx = 1; idx < pixels.length; idx++) {
    const c = pixels[idx]!;
    const fcode = (c << BITS) + ent;
    let i = (c << hshift) ^ ent;
    if (htab[i] === fcode) {
      ent = codetab[i]!;
      continue;
    }
    const disp = i === 0 ? 1 : hsize - i;
    let found = false;
    while (htab[i]! >= 0) {
      i -= disp;
      if (i < 0) i += hsize;
      if (htab[i] === fcode) {
        ent = codetab[i]!;
        found = true;
        break;
      }
    }
    if (found) continue;
    output(ent);
    ent = c;
    if (freeEnt < 1 << BITS) {
      codetab[i] = freeEnt++;
      htab[i] = fcode;
    } else {
      htab.fill(-1);
      freeEnt = ClearCode + 2;
      clearFlg = true;
      output(ClearCode);
    }
  }

  output(ent);
  output(EOFCode);
  out.byte(0);

  function flushPacket(): void {
    out.byte(aCount);
    out.bytes(accum, 0, aCount);
    aCount = 0;
  }

  function output(code: number): void {
    curAccum &= (1 << curBits) - 1;
    if (curBits > 0) curAccum |= code << curBits;
    else curAccum = code;
    curBits += nBits;
    while (curBits >= 8) {
      accum[aCount++] = curAccum & 0xff;
      if (aCount >= 254) flushPacket();
      curAccum >>= 8;
      curBits -= 8;
    }
    if (freeEnt > maxcode || clearFlg) {
      if (clearFlg) {
        nBits = gInitBits;
        maxcode = (1 << nBits) - 1;
        clearFlg = false;
      } else {
        ++nBits;
        maxcode = nBits === BITS ? 1 << nBits : (1 << nBits) - 1;
      }
    }
    if (code === EOFCode) {
      while (curBits > 0) {
        accum[aCount++] = curAccum & 0xff;
        if (aCount >= 254) flushPacket();
        curAccum >>= 8;
        curBits -= 8;
      }
      if (aCount > 0) flushPacket();
    }
  }
}

function colorTableSize(length: number): number {
  return Math.max(Math.ceil(Math.log2(length)), 1);
}

function writeUInt16(out: Stream, value: number): void {
  out.byte(value & 0xff);
  out.byte((value >> 8) & 0xff);
}

/** The writer of gifenc's auto mode: the file's header and first frame, then each frame after it, then the trailer. */
class GifWriter {
  private readonly out = new Stream();
  private hasInit = false;

  writeFrame(index: Uint8Array, width: number, height: number, opts: GifWriteOptions): void {
    const { transparent = false, transparentIndex = 0x00, delay = 0, palette = null, repeat = 0, dispose = -1 } = opts;
    let first = false;
    if (!this.hasInit) {
      first = true;
      for (const ch of "GIF89a") this.out.byte(ch.charCodeAt(0));
      this.hasInit = true;
    }
    width = Math.max(0, Math.floor(width));
    height = Math.max(0, Math.floor(height));
    if (first) {
      if (!palette) throw new Error("First frame must include a { palette } option");
      // logical screen descriptor: a global colour table of 8-bit colours
      const fields = (1 << 7) | (7 << 4) | (0 << 3) | (colorTableSize(palette.length) - 1);
      writeUInt16(this.out, width);
      writeUInt16(this.out, height);
      this.out.byte(fields);
      this.out.byte(0);
      this.out.byte(0);
      this.colorTable(palette);
      if (repeat >= 0) {
        this.out.byte(0x21);
        this.out.byte(0xff);
        this.out.byte(11);
        for (const ch of "NETSCAPE2.0") this.out.byte(ch.charCodeAt(0));
        this.out.byte(3);
        this.out.byte(1);
        writeUInt16(this.out, repeat);
        this.out.byte(0);
      }
    }
    this.graphicControl(dispose, Math.round(delay / 10), transparent, transparentIndex);
    const useLocalColorTable = Boolean(palette) && !first;
    this.out.byte(0x2c);
    writeUInt16(this.out, 0);
    writeUInt16(this.out, 0);
    writeUInt16(this.out, width);
    writeUInt16(this.out, height);
    if (useLocalColorTable) {
      this.out.byte(0x80 | (colorTableSize(palette!.length) - 1));
      this.colorTable(palette!);
    } else {
      this.out.byte(0);
    }
    lzwEncode(index, this.out);
  }

  finish(): Uint8Array {
    this.out.byte(0x3b);
    return this.out.finish();
  }

  private colorTable(palette: GifPalette): void {
    const length = 1 << colorTableSize(palette.length);
    for (let i = 0; i < length; i++) {
      const color = i < palette.length ? palette[i]! : [0, 0, 0];
      this.out.byte(color[0]!);
      this.out.byte(color[1]!);
      this.out.byte(color[2]!);
    }
  }

  private graphicControl(dispose: number, delay: number, transparent: boolean, transparentIndex: number): void {
    this.out.byte(0x21);
    this.out.byte(0xf9);
    this.out.byte(4);
    if (transparentIndex < 0) {
      transparentIndex = 0x00;
      transparent = false;
    }
    let transp: number;
    let disp: number;
    if (!transparent) {
      transp = 0;
      disp = 0;
    } else {
      transp = 1;
      disp = 2;
    }
    if (dispose >= 0) disp = dispose & 7;
    disp <<= 2;
    this.out.byte(0 | disp | 0 | transp);
    writeUInt16(this.out, delay);
    this.out.byte(transparentIndex || 0x00);
    this.out.byte(0);
  }
}

/** The options writeFrame takes (gifenc's), as gifFile passes them. */
interface GifWriteOptions {
  palette?: GifPalette | null;
  delay?: number;
  dispose?: number;
  transparent?: boolean;
  transparentIndex?: number;
  repeat?: number;
}

/**
 * A GIF89a file of the frames, looping `repeat` extra times (0 forever, -1 once). The TypeScript body; index.ts routes
 * it to codecs.wasm when the program has handed it the module.
 */
export function gifFile(frames: readonly GifFrame[], repeat = 0): Uint8Array {
  const writer = new GifWriter();
  for (const f of frames) {
    writer.writeFrame(f.index, f.width, f.height, {
      palette: f.palette,
      delay: f.delay,
      dispose: f.dispose,
      transparent: f.transparent,
      transparentIndex: f.transparentIndex,
      repeat,
    });
  }
  return writer.finish();
}
