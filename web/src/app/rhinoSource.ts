// The Rhino file each open drawing was opened from, so Export Rhino 3DM (File > Export and the agents' export
// tool) writes the drawing back over it (export/rhinoTrip.ts): what wasn't changed in Rodeo stays as Rhino saved it.
// The file is kept as the browser gave it (a file picked or dropped is read from the disk again, not held in
// memory), with its objects as they came in. Kept while the drawing is open, not saved with it: a drawing saved
// and opened again exports as Rodeo's own.

import type { EditSession, VwxDocument } from "../core/index.ts";
import type { RhinoOver } from "../export/rhino.ts";
import type { RhinoPrints } from "../export/rhinoTrip.ts";
import { flatOf } from "../export/scene3d.ts";

const sources = new WeakMap<EditSession, { readonly file: Blob; readonly prints: RhinoPrints }>();

/** Notes that `session`'s drawing was opened from the Rhino file `file`, its objects having come in as `prints` say. */
export function keepRhinoSource(session: EditSession, file: Blob, prints: RhinoPrints): void {
  sources.set(session, { file, prints });
}

/**
 * What export3dm takes to write `doc` (the drawing of `session`, as the export sees it) back over the Rhino file it
 * was opened from, for the design layers `layerIds`; none when it wasn't opened from one, or that file can't be
 * read any more (moved or deleted since), when the export is Rodeo's own.
 */
export async function rhinoOver(session: EditSession, doc: VwxDocument, layerIds: ReadonlySet<string>): Promise<RhinoOver | undefined> {
  const source = sources.get(session);
  if (!source) return undefined;
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await source.file.arrayBuffer());
  } catch {
    return undefined;
  }
  return { bytes, prints: source.prints, every: flatOf(doc, layerIds, true) };
}
