// @rodeo.build/kml: reads and writes KML and KMZ (Google Earth's placemark files; a KMZ is a zip holding its doc.kml).
// Read: placemarks, folders and styles as drawing shapes, with their names and descriptions. Write: a drawing's meshes
// as KML placemarks in folders by layer, each object's colour and height. No DOM and no Node APIs in the code.

import type { FormatLib, WriteOptions } from "@rodeo.build/format";
import { decodeText } from "@rodeo.build/format";
import type { Mesh3D } from "@rodeo.build/vwx/types";
import { kmlSpec } from "./info.ts";
import { readKml, readKmz, type KmlRead } from "./read.ts";
import { kmlDocument, type KmlOptions } from "./write.ts";

export { kmlSpec } from "./info.ts";
export * from "./read.ts";
export * from "./write.ts";

/** What the KML writer takes: the drawing's names and places (KmlOptions), and the version (only 2.2 is written). */
export interface KmlFileOptions extends KmlOptions, WriteOptions {}

/** KML and KMZ: read to their sets (a zip is read as its doc.kml), and written from meshes with the names and places the drawing gives. */
export const kml: FormatLib<KmlRead, readonly Mesh3D[]> = {
  ...kmlSpec,
  read: (bytes, options) => {
    const name = (options?.name ?? "KML").replace(/\.[^.]+$/, "") || "KML";
    return bytes[0] === 0x50 && bytes[1] === 0x4b ? readKmz(bytes, name) : readKml(decodeText(bytes), name);
  },
  write: (meshes, options: KmlFileOptions) => new TextEncoder().encode(kmlDocument(meshes, options)),
};
