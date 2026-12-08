// The drawing's line style for a file's line type, with its resource-browser previews drawn: the editor's side of
// packages/vwx/src/dashes.ts lineStyleMaker. Shared by the DXF and DWG import and the model imports whose 2D objects carry linetypes.

import type { EditSession } from "@rodeo.build/vwx";
import { lineStyleMaker, type NamedDashes } from "@rodeo.build/vwx/dashes";
import { lineTypePreviews } from "./lineTypeEditor.ts";

export type { NamedDashes };

/** As lineStyleMaker, a new line type with its previews (see packages/vwx/src/dashes.ts). */
export function lineStyles(s: EditSession, mmPerUnit: number, layerScale: number): (lt: NamedDashes | null) => number {
  return lineStyleMaker(s, mmPerUnit, layerScale, (dashes) => lineTypePreviews(s.doc, dashes));
}
