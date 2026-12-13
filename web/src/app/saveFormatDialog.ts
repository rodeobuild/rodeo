// The Save As choice of file name and format where the browser has no save picker (a download): a
// small dialog with the name and a Format list, the first format (the drawing's own) picked.

import { nameIn, type SaveFormat } from "./saveFormats.ts";
import { toolPrefs } from "./toolPrefs.ts";

/** The file name and format a person chose in the save dialog. */
export interface SaveChoice {
  readonly name: string;
  readonly format: SaveFormat;
}

/**
 * Asks the file name and the format to save in, the formats in the order given (the first is the
 * default). Resolves with the choice, the name given the format's extension; null when cancelled.
 */
export async function askSaveFormat(title: string, suggestedName: string, formats: readonly SaveFormat[]): Promise<SaveChoice | null> {
  const picked = await toolPrefs(title, [
    { kind: "text", key: "name", label: "File name", value: suggestedName },
    { kind: "choice", key: "format", label: "Format", wide: true, value: "0", options: formats.map((f, i) => ({ value: String(i), label: f.label })) },
  ]);
  if (!picked) return null;
  const format = formats[Number(picked.choice("format"))] ?? formats[0];
  return { name: nameIn(picked.choice("name") || suggestedName, format), format };
}

/**
 * Asks which format to write a file already picked as `name`, when the name tells none: it has no
 * extension (a save dialog lets it be typed away) or one Rodeo doesn't write. The picker has made
 * the file by then, so it gets the drawing under the name it has. Resolves null when cancelled.
 */
export async function askFormatFor(name: string, formats: readonly SaveFormat[]): Promise<SaveFormat | null> {
  const picked = await toolPrefs(`Save ${name} as`, [
    { kind: "choice", key: "format", label: "Format", wide: true, value: "0", options: formats.map((f, i) => ({ value: String(i), label: f.label })) },
  ]);
  if (!picked) return null;
  return formats[Number(picked.choice("format"))] ?? formats[0];
}
