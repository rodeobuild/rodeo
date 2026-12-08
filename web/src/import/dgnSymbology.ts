// MicroStation V7 level symbology (type 10), read from the file's bytes (no DOM, so it runs under Node in checks).
// The element holds a range of zeros, whose next-to-last word (word 12) carries the flags: when its high bit is set,
// its low three bits say which components of the level words to use (ISFF "Level Symbology (Type 10)": bit 0
// clear means use the line style, bit 1 set means use the line weight, bit 2 set means use the colour). The level
// words follow at words 14 to 76, one per level 1 to 63 (level n at word 13 + n), each in the form of an element's
// symbology word (colour in the high byte, weight and style in the low byte); word 77 is zero. The layout is read on
// the local tika set (licence unstated, local tests only): the flag word is 0x8005, 0x8006 or 0x8001 there, words 14
// to 76 are set and word 77 is zero in all four files (a file that gives every level one word leaves only word 77
// out), and the one level whose elements carry a colour of their own (level 8, colour 3 on 1,190 of 1,750) has
// colour 3 at word 21. Level 0 is no level, and takes none. A view turns the symbology on with bit 0x0400 of its flags (ISFF "Viewflags",
// lev_symb), and the reader applies it only when every view it keeps has that bit on (see dgn.ts).

import type { DgnView } from "./dgnViews.ts";
import { u16 } from "./dgnViews.ts";
import type { Element } from "./dgnViews.ts";

/** The view flag that turns level symbology on (ISFF "Viewflags", the lev_symb bit). */
export const VIEW_LEVEL_SYMBOLOGY = 0x0400;

/** The flags word and the 64 level words of a file's level symbology element. */
export interface LevelSymbology {
  /** word 12 as stored: 0x8000 for selective components, its low three bits the components to take from a level word */
  readonly flags: number;
  /** one symbology word per level 0 to 63 (level 0's always zero), zero where the file gives none */
  readonly words: readonly number[];
}

/** The components a level word supplies, from the flags word (all three when the high bit is clear). */
export function componentsOf(flags: number): { style: boolean; weight: boolean; colour: boolean } {
  if ((flags & 0x8000) === 0) return { style: true, weight: true, colour: true };
  return { style: (flags & 1) === 0, weight: (flags & 2) !== 0, colour: (flags & 4) !== 0 };
}

/** A symbology word split into its parts: colour index, weight step and line style, as an element's bytes 34 and 35 give them. */
export function symbologyOfWord(word: number): { colour: number; weight: number; style: number } {
  return { colour: (word >> 8) & 0xff, weight: (word >> 3) & 0x1f, style: word & 7 };
}

/**
 * The file's level symbology: its first undeleted type 10 element. Returns null when there is none, or when the
 * element is too short to hold its 64 level words.
 */
export function levelSymbologyOf(b: Uint8Array, elements: readonly Element[]): LevelSymbology | null {
  const el = elements.find((e) => e.type === 10 && !e.deleted);
  // the level words end at word 76, so the element is 77 words (154 bytes) at least
  if (!el || el.end - el.at < 2 * 77) return null;
  const flags = u16(b, el.at + 24);
  const words: number[] = [0];
  for (let level = 1; level < 64; level++) words.push(u16(b, el.at + 2 * (13 + level)));
  return { flags, words };
}

/**
 * Whether the level symbology applies to a drawing whose kept saved views are these: it does only when there is at
 * least one kept view and every one of them has level symbology on, so that the drawn colours are right for each
 * saved view. A drawing with no kept view takes no level symbology.
 */
export function levelSymbologyOn(keptViews: readonly DgnView[]): boolean {
  return keptViews.length > 0 && keptViews.every((v) => (v.flags & VIEW_LEVEL_SYMBOLOGY) !== 0);
}
