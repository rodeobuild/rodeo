// A stroke's start picture held in the module between calls (rust/src/held_start.rs, module 39, ops 3905 and 3906): the
// picture the stroke began on, cloned once per stroke and only read, is kept under a key, so each dab call sends the key
// and its window, not the picture's bytes. Holding is lazy: it starts once the stroke's calls have cut a picture's bytes of
// windows (heldStartKey), so a short stroke never pays for the copy. A key is
// never reused, so a module that lost a picture can only answer -1 (the caller holds it again and asks once more). The key
// is dropped when the picture is collected (FinalizationRegistry). With no module in use the TypeScript reads the bytes.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "../wasm.ts";
import type { Raster } from "../types.ts";

const HOLD_OP = 3905;
const DROP_OP = 3906;

let nextKey = 1;

/** The key each start picture was given, while it is held. */
const keyOf = new WeakMap<Raster, number>();

/** Drops a collected start picture's copy in the module (a key dropped twice does nothing). */
const registry = new FinalizationRegistry<number>((key) => {
  wasm.call(DROP_OP, [key]);
});

/** Sends a start picture's bytes under `key` (holding it, or holding it again); true when the module kept them. */
function holdUnder(key: number, before: Raster): boolean {
  const d = before.data;
  return wasm.call(HOLD_OP, [key, before.width, before.height, new Uint8Array(d.buffer, d.byteOffset, d.byteLength)]) === 1;
}

/** The window bytes each start picture's calls have cut so far, while it is not yet held. */
const cutSoFar = new WeakMap<Raster, number>();

/**
 * The key of a start picture the module holds. Holding copies the whole picture, so it starts once the windows the stroke
 * has cut so far (`windowBytes` for this call included) add up to a picture's bytes: a short stroke, whose windows are small,
 * never pays for it. Until then (null) the caller cuts the window's bytes, as before. NO_WASM when the module cannot hold it.
 */
export function heldStartKey(before: Raster, windowBytes: number): number | typeof NO_WASM | null {
  const have = keyOf.get(before);
  if (have !== undefined) return have;
  const sofar = (cutSoFar.get(before) ?? 0) + windowBytes;
  if (sofar < before.data.length) {
    cutSoFar.set(before, sofar);
    return null;
  }
  const key = nextKey++;
  if (!holdUnder(key, before)) return NO_WASM;
  cutSoFar.delete(before);
  keyOf.set(before, key);
  registry.register(before, key);
  return key;
}

/** Holds a start picture again under its own key (the module lost it); false when it cannot. */
export function heldStartAgain(before: Raster): boolean {
  const key = keyOf.get(before);
  return key !== undefined && holdUnder(key, before);
}
