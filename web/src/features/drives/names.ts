// File names for drawings kept in a drive: the name a save dialog gives a file, and the message when
// Rodeo can't open or can't save a file of that name.

import { extensionOf, rodeoOpens, saveFormatOf, type SaveFormat } from "../../app/saveFormats.ts";

/** A file name and the format it is saved in, from what the person typed. */
export interface SavePick {
  readonly name: string;
  readonly format: SaveFormat;
}

/**
 * The file name and format for what the person typed in a save dialog. An extension Rodeo writes picks
 * that format; one of a format Rodeo opens but doesn't write (.dwg) is refused; with any other ending
 * ("plan", "my.house") the `fallback` format's extension is added.
 */
export function drawingName(typed: string, fallback: SaveFormat): SavePick | { readonly error: string } {
  const base = typed.trim().replace(/\.+$/, "");
  if (base === "") return { error: "Enter a file name." };
  if (/[\\/:*?"<>|]/.test(base)) return { error: 'A file name cannot contain \\ / : * ? " < > |' };
  const format = saveFormatOf(base);
  if (format) return { name: base, format };
  if (rodeoOpens(base)) return { error: `Rodeo doesn't save .${extensionOf(base)} files.` };
  return { name: `${base}.${fallback.ext[0]}`, format: fallback };
}

/** The message for a file Rodeo doesn't open, named so the person can see which one it is. */
export function notOpened(name: string): string {
  return `Rodeo doesn't open ${name}.`;
}
