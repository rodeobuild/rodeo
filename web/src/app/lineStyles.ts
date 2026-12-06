// The drawing's line style for a file's line type: one the drawing has with the same dashes, or a new one named
// after the file's. Shared by the DXF and DWG import and the model imports whose 2D objects carry linetypes.

import type { EditSession } from "../core/index.ts";
import { paperDashes } from "../import/dashes.ts";
import { lineTypePreviews } from "./lineTypeEditor.ts";

/** A file's line type: its name, and its pattern in file units (dashes positive, gaps negative, dots 0), as DXF writes one. */
export interface NamedDashes {
  readonly name: string;
  readonly dashes: readonly number[];
}

/**
 * The line style each line type of a file (a DXF's, a Rhino file's) draws with: one of the drawing's line types with the same
 * dashes, or a new one named after it. Rodeo makes a line type by copying one, so in a drawing
 * that has none (a new one) the lines are solid. `mmPerUnit` and `layerScale` turn the file's
 * dashes into paper inches.
 */
export function lineStyles(s: EditSession, mmPerUnit: number, layerScale: number): (lt: NamedDashes | null) => number {
  const made = new Map<string, number>();
  return (lt) => {
    const dashes = lt ? paperDashes(lt.dashes, mmPerUnit / 25.4 / (layerScale > 0 ? layerScale : 1)) : null;
    if (!lt || !dashes) return 2;
    const key = `${lt.name}|${dashes.join(",")}`;
    const known = made.get(key);
    if (known !== undefined) return known;
    const types = s.doc.lineTypes();
    const same = types.find((t) => t.dashes.length === dashes.length && t.dashes.every((v, i) => Math.abs(v - dashes[i]) <= 1e-6 * Math.max(1, v)));
    let style = same?.style ?? 2;
    if (!same && types.length > 0) {
      const taken = (n: string): boolean =>
        s.doc.classes().some((c) => c.name === n) || s.doc.layers().some((l) => l.name === n) || s.doc.resources().some((r) => r.name === n);
      const name = [lt.name, ...[2, 3, 4, 5, 6, 7, 8, 9].map((k) => `${lt.name} ${k}`)].find((n) => !taken(n));
      try {
        if (name) style = -s.createLineType(name, dashes, lineTypePreviews(s.doc, dashes));
      } catch {
        // a line type that cannot be made draws solid
      }
    }
    made.set(key, style);
    return style;
  };
}
