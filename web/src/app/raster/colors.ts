// The foreground and background colours the bitmap tools paint with (Photoshop's two squares at the
// toolbox's foot): the brush paints the foreground, the eraser on a locked background and Delete
// fill with the background, gradients run from one to the other. D puts back black over white, X
// swaps them. Kept in this browser between sessions.

import { hexOf, rgbOf, type Rgb } from "@rodeo.build/raster/types";

const KEY = "openvwx.raster.colors";
const BLACK: Rgb = { r: 0, g: 0, b: 0 };
const WHITE: Rgb = { r: 255, g: 255, b: 255 };

let fg: Rgb = BLACK;
let bg: Rgb = WHITE;
const listeners = new Set<() => void>();

try {
  const raw = JSON.parse(localStorage.getItem(KEY) ?? "null") as { fg?: string; bg?: string } | null;
  if (raw?.fg) fg = rgbOf(raw.fg);
  if (raw?.bg) bg = rgbOf(raw.bg);
} catch {
  // no storage (a private window): black over white
}

function changed(): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ fg: hexOf(fg), bg: hexOf(bg) }));
  } catch {
    // kept for this session only
  }
  for (const fn of listeners) fn();
}

/** The foreground colour. */
export function foreground(): Rgb {
  return fg;
}

/** The background colour. */
export function background(): Rgb {
  return bg;
}

export function setForeground(c: Rgb): void {
  fg = c;
  changed();
}

export function setBackground(c: Rgb): void {
  bg = c;
  changed();
}

/** X: the two swap. */
export function swapColors(): void {
  [fg, bg] = [bg, fg];
  changed();
}

/** D: black over white. */
export function defaultColors(): void {
  fg = BLACK;
  bg = WHITE;
  changed();
}

/** Calls `fn` whenever either colour changes. */
export function onColors(fn: () => void): () => void {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}
