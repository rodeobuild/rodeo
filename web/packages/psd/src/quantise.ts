// A picture's colours cut down to a palette of at most 256 by median cut, for an indexed PNG (Tools > Compress Images…):
// fully clear pixels stay one exact clear entry. Pure, no DOM. quantise runs in psd.wasm (rust/src/quantise.rs, op 12) once a
// program has started the module, and in TypeScript (quantiseTs, the body below) until then; the palette and indices are the
// same either way.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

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
  const out = wasm.call(12, {
    rgba: new Uint8Array(rgba.buffer, rgba.byteOffset, rgba.byteLength),
    w: width,
    h: height,
    max,
  });
  if (out === NO_WASM) return quantiseTs(rgba, width, height, max);
  return out as Indexed;
}

/** quantise in TypeScript: the body psd.wasm runs in its place. */
export function quantiseTs(rgba: Uint8Array | Uint8ClampedArray, width: number, height: number, max = 256): Indexed {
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
