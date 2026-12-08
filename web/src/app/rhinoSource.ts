// The Rhino file each open drawing was opened from, so Export Rhino 3DM (File > Export and the agents' export
// tool) writes the drawing back over it (@rodeo.build/rhino/rhinoTrip): what wasn't changed in Rodeo stays as Rhino saved it.
// The file is kept with the drawing as any other source (drawingSources.ts), with its objects' prints as extras:
// a .rodeo file keeps it, so the drawing still writes back over it after it is saved and opened again.

import type { EditSession, VwxDocument } from "@rodeo.build/vwx";
import type { RhinoOver } from "@rodeo.build/rhino/write";
import type { RhinoPrints } from "@rodeo.build/rhino/rhinoTrip";
import { flatOf } from "@rodeo.build/vwx/scene3d";
import { keepSource, sourcesOf } from "./drawingSources.ts";

/** The extra that holds a Rhino source's prints (@rodeo.build/rhino/rhinoTrip rhinoPrints). */
const PRINTS = "rhino-prints";

/** Notes that `session`'s drawing was opened from the Rhino file `file`, its objects having come in as `prints` say. */
export function keepRhinoSource(session: EditSession, file: Blob, prints: RhinoPrints): void {
  keepSource(session, { name: file instanceof File ? file.name : "drawing.3dm", format: "3dm", role: "opened", blob: file, extras: { [PRINTS]: prints } });
}

/**
 * What export3dm takes to write `doc` (the drawing of `session`, as the export sees it) back over the Rhino file it
 * was opened from, for the design layers `layerIds`; none when it wasn't opened from one, or that file can't be
 * read any more (moved or deleted since), when the export is Rodeo's own.
 */
export async function rhinoOver(session: EditSession, doc: VwxDocument, layerIds: ReadonlySet<string>): Promise<RhinoOver | undefined> {
  const source = sourcesOf(session).find((s) => s.format === "3dm" && s.extras[PRINTS] !== undefined);
  if (!source) return undefined;
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await source.blob.arrayBuffer());
  } catch {
    return undefined;
  }
  return { bytes, prints: source.extras[PRINTS] as RhinoPrints, every: flatOf(doc, layerIds, true) };
}
