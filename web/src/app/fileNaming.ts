// The name a drawing opened from a file takes, and the file behind it that Save writes back to. A
// drawing of a format Rodeo writes (saveFormatOf) keeps the file's handle, or the cloud source it came
// from, so File > Save writes back to that file. A drawing of any other format (a DWG, a Revit or
// Archicad project, a picture, a spreadsheet) is named after its file with nothing behind it, so Save
// asks where it goes. No DOM here: app.ts's openNamed and nameFront use these.

import type { DocumentSource } from "./ext.ts";
import { saveFormatOf } from "./saveFormats.ts";

/** A file a drawing of its own is named after, and the file behind it (a handle, or a cloud source) when Rodeo keeps it. */
export interface NamedFile {
  readonly name: string;
  readonly handle: FileSystemFileHandle | null;
  readonly source: DocumentSource | null;
}

/** A file known by its name alone: a drawing made from it has no file behind it. */
export function namedAs(name: string): NamedFile {
  return { name, handle: null, source: null };
}

/** `file` as it is kept: its handle or source stays the save target only when Rodeo writes its format (saveFormatOf). */
export function keptAs(file: NamedFile): NamedFile {
  return saveFormatOf(file.name) ? file : namedAs(file.name);
}

/** Whether a drawing opened as `file` is untitled: with no handle or cloud source behind it, Save asks where it goes. */
export function isUntitledAs(file: NamedFile): boolean {
  return !file.handle && !file.source;
}

/** Whether a file name is a Vectorworks drawing or template (.vwx, .sta), which opens with its handle as it always has. */
export function isVectorworksName(name: string): boolean {
  return /\.(vwx|sta)$/i.test(name);
}
