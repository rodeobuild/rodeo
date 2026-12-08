// A smaller PNG for a picture with clear parts, which a JPEG can't hold (Tools > Compress Images…):
// its colours are cut down to a palette of at most 256 (median cut, clear pixels kept as one clear
// entry) and written as an indexed PNG. Pure code, no canvas, so a check can run it in Node.

import { crc32 } from "@rodeo.build/vwx/bytes";

/** A picture as a palette and one palette index a pixel. `palette` is red, green, blue, alpha a colour. */
export interface Indexed {
  readonly palette: Uint8Array;
  readonly indices: Uint8Array;
}

/** What a colour is told apart by: 5 bits each of red, green and blue, 4 of alpha (nonzero alpha never reads as 0). */
function keyOf(r: number, g: number, b: number, a: number): number {
  if (a === 0) return 0;
  return ((r >> 3) << 14) | ((g >> 3) << 9) | ((b >> 3) << 4) | Math.max(1, a >> 4);
}

/** The picture's colours cut down to at most `max` (2 to 256) with median cut, fully clear pixels staying one exact clear colour. */
export function quantise(rgba: Uint8Array | Uint8ClampedArray, width: number, height: number, max = 256): Indexed {
  const n = width * height;
  // one entry for each distinct key, with the sum of its colours so the palette gets true averages
  const entryOf = new Map<number, number>();
  const count: number[] = [];
  const sum: number[][] = [[], [], [], []];
  const pixelEntry = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    const a = rgba[o + 3];
    const k = keyOf(rgba[o], rgba[o + 1], rgba[o + 2], a);
    let e = entryOf.get(k);
    if (e === undefined) {
      e = count.length;
      entryOf.set(k, e);
      count.push(0);
      for (const s of sum) s.push(0);
    }
    count[e]++;
    if (a !== 0) {
      sum[0][e] += rgba[o];
      sum[1][e] += rgba[o + 1];
      sum[2][e] += rgba[o + 2];
      sum[3][e] += a;
    }
    pixelEntry[i] = e;
  }
  const clearEntry = entryOf.get(0);
  const mean = (e: number, c: number): number => Math.round(sum[c][e] / count[e]);
  // boxes of entries; the clear colour stays out of them, with a palette place of its own
  let boxes: number[][] = [[]];
  for (let e = 0; e < count.length; e++) if (e !== clearEntry) boxes[0].push(e);
  const room = Math.max(1, max - (clearEntry === undefined ? 0 : 1));
  const spread = (box: readonly number[]): { channel: number; range: number } => {
    let best = { channel: 0, range: -1 };
    for (let c = 0; c < 4; c++) {
      let lo = 255;
      let hi = 0;
      for (const e of box) {
        const v = mean(e, c);
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
      if (hi - lo > best.range) best = { channel: c, range: hi - lo };
    }
    return best;
  };
  while (boxes.length < room) {
    // the box that is most spread out, which has two entries or more to part
    let pick = -1;
    let pickRange = 0;
    let pickChannel = 0;
    for (let b = 0; b < boxes.length; b++) {
      if (boxes[b].length < 2) continue;
      const s = spread(boxes[b]);
      if (s.range > pickRange) {
        pick = b;
        pickRange = s.range;
        pickChannel = s.channel;
      }
    }
    if (pick < 0) break;
    const box = boxes[pick].slice().sort((p, q) => mean(p, pickChannel) - mean(q, pickChannel));
    // part it where half of its pixels lie on each side
    let total = 0;
    for (const e of box) total += count[e];
    let run = 0;
    let at = 1;
    for (let i = 0; i < box.length - 1; i++) {
      run += count[box[i]];
      at = i + 1;
      if (run * 2 >= total) break;
    }
    boxes = [...boxes.slice(0, pick), box.slice(0, at), box.slice(at), ...boxes.slice(pick + 1)];
  }
  boxes = boxes.filter((b) => b.length > 0);
  const first = clearEntry === undefined ? 0 : 1;
  const palette = new Uint8Array((first + boxes.length) * 4);
  const paletteOf = new Int32Array(count.length);
  if (clearEntry !== undefined) paletteOf[clearEntry] = 0;
  boxes.forEach((box, bi) => {
    let pop = 0;
    const s = [0, 0, 0, 0];
    for (const e of box) {
      pop += count[e];
      for (let c = 0; c < 4; c++) s[c] += sum[c][e];
      paletteOf[e] = first + bi;
    }
    for (let c = 0; c < 4; c++) palette[(first + bi) * 4 + c] = Math.round(s[c] / pop);
  });
  const indices = new Uint8Array(n);
  for (let i = 0; i < n; i++) indices[i] = paletteOf[pixelEntry[i]];
  return { palette, indices };
}

/** zlib-compressed `raw`, by the browser's (or Node's) own deflate. */
async function zlib(raw: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([raw as BlobPart]).stream().pipeThrough(new CompressionStream("deflate"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** An indexed PNG of `picture`: the palette, a tRNS chunk for its clear and part-clear colours, rows filtered with Up (type 2) or none. */
export async function indexedPng(picture: Indexed, width: number, height: number): Promise<Uint8Array> {
  const { palette, indices } = picture;
  const colours = palette.length / 4;
  const raw = new Uint8Array((width + 1) * height);
  for (let y = 0; y < height; y++) {
    const row = y * (width + 1);
    const plain = indices.subarray(y * width, (y + 1) * width);
    // Up filtering only when it leaves smaller numbers than the row itself, which deflate packs tighter
    let up = 0;
    let none = 0;
    if (y > 0) {
      const above = indices.subarray((y - 1) * width, y * width);
      for (let x = 0; x < width; x++) {
        up += (plain[x] - above[x] + 256) & 255 ? 1 : 0;
        none += plain[x] ? 1 : 0;
      }
    }
    if (y > 0 && up < none) {
      const above = indices.subarray((y - 1) * width, y * width);
      raw[row] = 2;
      for (let x = 0; x < width; x++) raw[row + 1 + x] = (plain[x] - above[x]) & 255;
    } else {
      raw.set(plain, row + 1);
    }
  }
  const chunk = (type: string, data: Uint8Array): Uint8Array => {
    const out = new Uint8Array(12 + data.length);
    const dv = new DataView(out.buffer);
    dv.setUint32(0, data.length);
    for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    out.set(data, 8);
    dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
    return out;
  };
  const head = new Uint8Array(13);
  const hv = new DataView(head.buffer);
  hv.setUint32(0, width);
  hv.setUint32(4, height);
  head[8] = 8;
  head[9] = 3; // indexed colour
  const plte = new Uint8Array(colours * 3);
  const alpha = new Uint8Array(colours);
  let lastPart = -1;
  for (let c = 0; c < colours; c++) {
    plte.set(palette.subarray(c * 4, c * 4 + 3), c * 3);
    alpha[c] = palette[c * 4 + 3];
    if (alpha[c] !== 255) lastPart = c;
  }
  const parts = [Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a), chunk("IHDR", head), chunk("PLTE", plte)];
  if (lastPart >= 0) parts.push(chunk("tRNS", alpha.subarray(0, lastPart + 1)));
  parts.push(chunk("IDAT", await zlib(raw)), chunk("IEND", new Uint8Array(0)));
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** `rgba` pixels as an indexed PNG with at most 256 colours. */
export async function pngPalette(rgba: Uint8Array | Uint8ClampedArray, width: number, height: number): Promise<Uint8Array> {
  return indexedPng(quantise(rgba, width, height), width, height);
}

/** Of two compression results (a picture, or a string for "stays as it is"), the picture with fewer bytes; a string only when both are strings. Never a bigger picture than either. */
export function smallest<T extends { readonly bytes: Uint8Array } | string>(a: T, b: T): T {
  if (typeof a === "string") return b;
  if (typeof b === "string") return a;
  return b.bytes.length < a.bytes.length ? b : a;
}
