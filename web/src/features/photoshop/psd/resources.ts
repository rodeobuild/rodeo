// Image resources that Rodeo keeps beyond the resolution: the grid and guides (1032) and the slices
// (1050). Guides are the one a drawing needs; slices are counted and their boxes kept. No DOM here.

import { Reader, unicodeChars } from "./bytes.ts";

/** A guide line: vertical or horizontal, at a position in pixels from the canvas's left or top. */
export interface PsdGuide {
  readonly vertical: boolean;
  readonly position: number;
}

/**
 * The guides of a 'grid and guides' resource (1032): a version, the grid's spacing, a count, then
 * for each guide a location (in 1/32 pixel) and a direction (0 vertical, 1 horizontal). Unreadable
 * data gives no guides.
 */
export function guidesOf(data: Uint8Array): PsdGuide[] {
  try {
    const r = new Reader(data);
    r.u32("guides version");
    r.u32("grid horizontal");
    r.u32("grid vertical");
    const n = r.u32("guide count");
    const out: PsdGuide[] = [];
    for (let i = 0; i < n; i++) {
      const loc = r.u32("a guide");
      const dir = r.u8("a guide");
      out.push({ vertical: dir === 0, position: loc / 32 });
    }
    return out;
  } catch {
    return [];
  }
}

/** A slice's box on the canvas, in pixels. */
export interface PsdSlice {
  readonly name: string;
  readonly top: number;
  readonly left: number;
  readonly bottom: number;
  readonly right: number;
}

/**
 * The slices of a 'slices' resource (1050). Version 6 is read: a box and name for the whole set,
 * then a count and each slice's id, origin, name, type and box (the rest is URL, text and colour,
 * which Rodeo doesn't keep). Versions 7 and 8 hold a descriptor, so only the version is noted.
 * Unreadable data gives no slices and `version` is the number in the file.
 */
export function slicesOf(data: Uint8Array): { version: number; slices: PsdSlice[] } {
  try {
    const r = new Reader(data);
    const version = r.u32("slices version");
    if (version !== 6) return { version, slices: [] };
    r.skip(16, "slices bounds");
    uni(r);
    const n = r.u32("slice count");
    const slices: PsdSlice[] = [];
    for (let i = 0; i < n; i++) {
      r.u32("slice id");
      r.u32("slice group id");
      const origin = r.u32("slice origin");
      if (origin === 1) r.u32("slice associated id");
      const name = uni(r);
      r.u32("slice type");
      const top = r.u32("slice box");
      const left = r.u32("slice box");
      const bottom = r.u32("slice box");
      const right = r.u32("slice box");
      slices.push({ name, top, left, bottom, right });
      // the URL, target, message and alt tag, the cell text and its flag, the alignment and the colour
      uni(r);
      uni(r);
      uni(r);
      uni(r);
      r.u8("cell flag");
      uni(r);
      r.skip(4 + 4 + 4, "slice alignment and alpha");
    }
    return { version, slices };
  } catch {
    return { version: 6, slices: [] };
  }
}

/** A unicode string: a count of characters, then UTF-16 (trailing NULs dropped). */
function uni(r: Reader): string {
  const n = r.u32("a string");
  return unicodeChars(r, n, "a string").replace(/\0+$/, "");
}
