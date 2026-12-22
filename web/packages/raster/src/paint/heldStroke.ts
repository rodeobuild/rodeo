// A held stroke: one stroke's working picture and cover kept in the module between its moves (rust/src/paint_stroke.rs,
// module 39, ops 3907 hold, 3908 drop, 3911 brush and 3912 pencil). A move then sends only its dabs and its mode's numbers,
// and gets back each dab's own box of pixels and cover, which this writes into the stroke's picture and cover in dab order.
// The TypeScript's picture and cover stay the truth: every answer is written into them, so a held stroke the module lost
// (-1) is held again from them. A stroke opens once its window traffic has cut as many bytes as the picture (so a click, one
// short move, keeps the window path) and drops at the release (mode.end) or when the picture is collected.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "../wasm.ts";
import { heldStartAgain, heldStartKey } from "./heldStart.ts";
import { coverOfS, forgetWindowCut, markDirtyRect, windowCutOf, type PaintStroke } from "./paintBatch.ts";

export const BRUSH_OP = 3911;
export const PENCIL_OP = 3912;
const HOLD_OP = 3907;
const DROP_OP = 3908;
/** the module does not hold the stroke (or its start picture): hold again and ask once more */
const MISS = -1;

let nextKey = 1;
/** the key each stroke is held under, while it is held */
const keyOf = new WeakMap<PaintStroke, number>();

/** Drops a collected stroke's copy in the module (a key dropped twice does nothing). */
const registry = new FinalizationRegistry<number>((key) => {
  wasm.call(DROP_OP, [key]);
});

/** Holds the stroke's picture, cover and selection in the module (after its start picture is held). */
function open(s: PaintStroke): boolean {
  if (typeof heldStartKey(s.before, s.raster.data.length) !== "number") return false;
  const d = s.raster.data;
  const key = nextKey++;
  const mask = s.mask ? s.mask.data : new Uint8Array(0);
  const r = wasm.call(HOLD_OP, [key, s.raster.width, s.raster.height, new Uint8Array(d.buffer, d.byteOffset, d.byteLength), coverOfS(s), mask, s.mask ? 1 : 0]);
  if (r !== 1) return false;
  keyOf.set(s, key);
  registry.register(s, key);
  return true;
}

/** Lets the stroke's copy in the module go (the stroke's window path, if it goes on, writes the picture itself). */
function close(s: PaintStroke): void {
  const key = keyOf.get(s);
  if (key === undefined) return;
  keyOf.delete(s);
  wasm.call(DROP_OP, [key]);
}

/** The release: the stroke's copy in the module goes, and its window traffic count with it. */
export function heldStrokeEnd(s: PaintStroke): void {
  close(s);
  forgetWindowCut(s);
}

/** One move's call: the key, the start picture's key, the dabs and the numbers. MISS when the start picture is not held. */
function move(op: number, s: PaintStroke, key: number, pts: Float64Array, numbers: readonly number[]): unknown {
  const before = heldStartKey(s.before, 0);
  if (typeof before !== "number") return MISS;
  return wasm.call(op, [key, before, pts, ...numbers]);
}

/**
 * The dabs of a brush or pencil move on a held stroke, written into the stroke's picture and cover. `numbers` are the mode's
 * numbers as the module reads them (brush: size, hardness, opacity, flow, blend, r, g, b; pencil: size, opacity, blend, r, g, b).
 * False when the stroke is not held (and not worth holding yet): the window path does the move, and the stroke's cut counts.
 */
export function heldStrokeDabs(op: number, s: PaintStroke, pts: Float64Array, numbers: readonly number[]): boolean {
  if (!wasm.inUse()) return false;
  if (!keyOf.has(s)) {
    if (windowCutOf(s) < s.raster.data.length || !open(s)) return false;
  }
  const done = run(op, s, pts, numbers);
  if (!done) close(s);
  return done;
}

function run(op: number, s: PaintStroke, pts: Float64Array, numbers: readonly number[]): boolean {
  let out = move(op, s, keyOf.get(s)!, pts, numbers);
  if (out === MISS) {
    // the module lost the stroke (or its start picture, which is held again first): hold it from the picture and ask once more
    heldStartAgain(s.before);
    close(s);
    if (!open(s)) return false;
    out = move(op, s, keyOf.get(s)!, pts, numbers);
  }
  if (out === NO_WASM || out === MISS || typeof out !== "object" || out === null) return false;
  const ans = out as { raster: Uint8Array; cover: Float32Array; boxes: ArrayLike<number> };
  // Whole pixels, not bytes: a row is then one loop over Uint32 (and Float32) elements, with no view made per row.
  const d = s.raster.data;
  const px = new Uint32Array(d.buffer, d.byteOffset, d.byteLength >> 2);
  const src = new Uint32Array(ans.raster.buffer, ans.raster.byteOffset, ans.raster.byteLength >> 2);
  const cov = coverOfS(s);
  const W = s.raster.width;
  const bx = ans.boxes;
  let ro = 0;
  let co = 0;
  for (let k = 0; k + 3 < bx.length; k += 4) {
    const x = bx[k];
    const y = bx[k + 1];
    const w = bx[k + 2];
    const h = bx[k + 3];
    for (let r = 0; r < h; r++) {
      const p = (y + r) * W + x;
      for (let c = 0; c < w; c++) {
        px[p + c] = src[ro + c];
        cov[p + c] = ans.cover[co + c];
      }
      ro += w;
      co += w;
    }
    markDirtyRect(s, { x, y, w, h });
  }
  return true;
}

/** Lets a stroke's copy in the module go before its picture is written in TypeScript (a fallback that bypasses the module). */
export function closeHeldStroke(s: PaintStroke): void {
  close(s);
}
