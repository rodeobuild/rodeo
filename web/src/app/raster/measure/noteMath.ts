// The Note Tool's maths: where a note's icon sits and which one a point is on, the order the Notes
// panel steps through the notes in, and the notes as they are kept in the "Photoshop Notes" record
// (noteData.ts). Pure: no DOM and no drawing, so noteMath.check.ts can run it on its own.

import type { Pt } from "../../../core/index.ts";

/** The note icon's side on screen, in CSS pixels, whatever the zoom. */
export const NOTE_ICON_PX = 16;

/** Photoshop's default note colour, a yellow. */
export const DEFAULT_NOTE_COLOR = "#ffd400";

/** One note: its icon's top-left corner in canvas pixels, and what it says. */
export interface Note {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly author: string;
  /** "#rrggbb" */
  readonly color: string;
  readonly text: string;
  /** when it was made, in milliseconds since 1970 */
  readonly time: number;
}

/**
 * CSS pixels per canvas pixel: the view's zoom (CSS pixels per drawing unit) times the picture's
 * width in drawing units per pixel.
 */
export function cssPerPixel(viewScale: number, boxWidth: number, pixelWidth: number): number {
  return (viewScale * boxWidth) / pixelWidth;
}

/** The icon's side in canvas pixels at a zoom where `cssPerPixel` CSS pixels make one canvas pixel. */
export function iconSidePixels(cssPerPixelValue: number): number {
  return NOTE_ICON_PX / cssPerPixelValue;
}

/** True when canvas pixel `p` lies on a picture `w` × `h` pixels. */
export function insidePicture(p: Pt, w: number, h: number): boolean {
  return p.x >= 0 && p.y >= 0 && p.x < w && p.y < h;
}

/**
 * The index of the note whose icon holds canvas pixel `p`, or -1. The icon is a square from the
 * note's corner, as big as NOTE_ICON_PX on screen. Where two overlap, the one made last is on top.
 */
export function noteAt(notes: readonly Note[], p: Pt, cssPerPixelValue: number): number {
  const side = iconSidePixels(cssPerPixelValue);
  for (let i = notes.length - 1; i >= 0; i--) {
    const n = notes[i];
    if (p.x >= n.x && p.x <= n.x + side && p.y >= n.y && p.y <= n.y + side) return i;
  }
  return -1;
}

/** The index of a note by its id, or -1. */
export function indexOfNote(notes: readonly Note[], id: string | null): number {
  if (id === null) return -1;
  return notes.findIndex((n) => n.id === id);
}

/** The note after `current` in the panel's order, wrapping from the last to the first. -1 when there are none; the first when `current` is -1. */
export function nextIndex(count: number, current: number): number {
  if (count <= 0) return -1;
  if (current < 0 || current >= count - 1) return 0;
  return current + 1;
}

/** The note before `current`, wrapping from the first to the last. -1 when there are none; the last when `current` is -1. */
export function previousIndex(count: number, current: number): number {
  if (count <= 0) return -1;
  if (current <= 0) return count - 1;
  return current - 1;
}

/**
 * Which note is shown once note `removed` (its index before) has gone, given how many are left:
 * the one before it, else the first, else -1 when none are left.
 */
export function neighbourAfterDelete(removed: number, countAfter: number): number {
  if (countAfter <= 0) return -1;
  if (removed <= 0) return 0;
  return Math.min(removed - 1, countAfter - 1);
}

/** A "#rrggbb" colour, or the default when `value` is not one. */
export function colorOrDefault(value: unknown): string {
  return typeof value === "string" && /^#[0-9a-fA-F]{6}$/.test(value) ? value.toLowerCase() : DEFAULT_NOTE_COLOR;
}

/** The notes as the "Notes" field keeps them: a JSON array. */
export function serializeNotes(notes: readonly Note[]): string {
  return JSON.stringify(
    notes.map((n) => ({ id: n.id, x: n.x, y: n.y, author: n.author, color: n.color, text: n.text, time: n.time })),
  );
}

/**
 * The notes a "Notes" field holds. Anything that is not a note is left out (a note with no
 * position or id is not one), and a missing or odd colour gets the default.
 */
export function parseNotes(raw: unknown): Note[] {
  if (typeof raw !== "string") return [];
  let list: unknown;
  try {
    list = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(list)) return [];
  const notes: Note[] = [];
  for (const item of list as unknown[]) {
    if (!item || typeof item !== "object") continue;
    const o = item as Record<string, unknown>;
    if (typeof o.id !== "string" || !finite(o.x) || !finite(o.y)) continue;
    notes.push({
      id: o.id,
      x: o.x,
      y: o.y,
      author: typeof o.author === "string" ? o.author : "",
      color: colorOrDefault(o.color),
      text: typeof o.text === "string" ? o.text : "",
      time: finite(o.time) ? o.time : 0,
    });
  }
  return notes;
}

function finite(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}
