// The History Brush's source: for each picture, the picture as the Paint tool first saw it this
// session (before any of its strokes). Only the last few pictures are kept; the oldest is forgotten
// first. Pictures are copies, so a stroke never changes them.

import { cloneRaster, type Raster } from "@rodeo.build/raster/types";

/** How many pictures keep their history. */
const KEEP = 8;

const seen = new Map<string, Raster>();

/** Remembers `r` as object `id`'s history, unless it has one already this session. */
export function rememberHistory(id: string, r: Raster): void {
  if (seen.has(id)) return;
  seen.set(id, cloneRaster(r));
  while (seen.size > KEEP) seen.delete(seen.keys().next().value!);
}

/** Object `id`'s history picture (the caller checks it is the size it needs), or null when there is none. */
export function historyOf(id: string): Raster | null {
  return seen.get(id) ?? null;
}

/** Drops object `id`'s history (the picture was deleted or replaced). */
export function forgetHistory(id: string): void {
  seen.delete(id);
}
