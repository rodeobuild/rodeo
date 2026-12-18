// Saved selections: the pixel selections kept under names (Select › Save Selection…, Load Selection…),
// in memory for this session. A Channels panel can list them through onSavedSelections. Each is
// a copy, so changing the selection afterwards does not change what was saved.

import { cloneMask } from "@rodeo.build/raster/types";
import type { PixelSelection } from "@rodeo.build/raster/selection";

const saved = new Map<string, PixelSelection>();
const listeners = new Set<() => void>();

function changed(): void {
  for (const fn of listeners) fn();
}

/** The names of the saved selections, in the order they were saved. */
export function savedSelectionNames(): readonly string[] {
  return [...saved.keys()];
}

/** The saved selection called `name`, or null. */
export function savedSelection(name: string): PixelSelection | null {
  const s = saved.get(name);
  return s ? { box: s.box, mask: cloneMask(s.mask) } : null;
}

/** Saves a copy of `sel` as `name`, replacing one of that name. */
export function saveSelection(name: string, sel: PixelSelection): void {
  saved.set(name, { box: sel.box, mask: cloneMask(sel.mask) });
  changed();
}

/** The next free "Alpha n" name: one more than the highest such number saved. */
export function nextAlphaName(): string {
  let n = 0;
  for (const name of saved.keys()) {
    const m = /^Alpha (\d+)$/.exec(name);
    if (m) n = Math.max(n, Number(m[1]));
  }
  return `Alpha ${n + 1}`;
}

/** Calls `fn` whenever a saved selection is added or replaced. Returns what stops the calls. */
export function onSavedSelections(fn: () => void): () => void {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}
