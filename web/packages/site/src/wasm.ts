// The site's Rust (../rust, built to ../site.wasm): each function ported there runs in the module once the program
// hands this slot it, and in TypeScript until then or if it ever traps; the values are the same to the bit.

import { NO_WASM, wasmSlot, type WasmSlot } from "@rodeo.build/format";
import { absAreas, absAreasFlat, bedFace, canopyFaces, perimeter, prismFaces, signedArea, trunkFaces } from "./landmarkShapes.ts";

/**
 * Where site.wasm runs. Hand it the module once, compiled or as its bytes: under Node
 * `await wasm.use(readFileSync(new URL(import.meta.resolve("@rodeo.build/site/site.wasm"))))`, in a browser
 * `await wasm.use(await (await fetch(url)).arrayBuffer())`. `wasm.use(null)` goes back to the TypeScript.
 */
export const wasm: WasmSlot = wasmSlot();

/** One answer buffer kept for the fast lane's answers (read at once by the caller, never held across a call). */
const KEPT: { out: Float64Array } = { out: new Float64Array(256) };

/**
 * A fast-lane call (wasm.fast) whose answer is written into the kept buffer, so no array is made per call: the answer's
 * numbers (a view, valid until the next call), or NO_WASM. The buffer grows, once, to fit a longer answer.
 */
export function fastKept(op: number, input: ArrayLike<number>): Float64Array | typeof NO_WASM {
  let k = wasm.fastInto(op, input, KEPT.out);
  if (k < 0) return NO_WASM;
  if (k > KEPT.out.length) {
    KEPT.out = new Float64Array(k);
    k = wasm.fastInto(op, input, KEPT.out);
  }
  return KEPT.out.subarray(0, k);
}


// The warm-up (WasmSlot.warmWith): one tiny call of each of landmark's operations (601 to 607), so their code is compiled
// before a first real call. The slot holds one warm-up, and this is the site's only one so far.
const tri = Float64Array.of(0, 0, 10, 0, 10, 10);
wasm.warmWith(
  () => [
    [601, [0, 0, 1, 1, 0, 0, 1]],
    [602, [0, 0, 1, 0, 1]],
    [603, [tri, 0, 1]],
    [604, [tri, 0]],
    [605, [tri]],
    [606, [tri]],
    [607, [tri, Float64Array.of(3)]],
  ],
  // on this side (warmHere): the TypeScript wrappers too, on a made-up triangle, so their own first run is not the first
  // user's. absAreas keeps its last read, so the next real read replaces the triangle.
  () => {
    const ring = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 10 },
    ];
    absAreas([ring]);
    absAreasFlat([Float64Array.of(0, 0, 10, 0, 10, 10)]);
    // a made-up outline set the size of a schedule's (10 outlines of 40 corners): its encoding and decoding are not the
    // same path as a triangle's, and their first run costs the most
    const outlines = Array.from({ length: 10 }, (_, k) => Array.from({ length: 40 }, (_, i) => ({ x: Math.cos(i) * (k + 5), y: Math.sin(i) * (k + 5) })));
    absAreas(outlines);
    canopyFaces(ring[0], 1, 1, 0, 0, 1);
    trunkFaces(ring[0], 1, 0, 1);
    prismFaces(ring, 0, 1);
    bedFace(ring, 0);
    signedArea(ring);
    perimeter(ring);
  },
);
