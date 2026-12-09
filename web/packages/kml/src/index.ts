// @rodeo.build/kml: reads and writes KML and KMZ (Google Earth's placemark files; a KMZ is a zip holding its doc.kml).
// Read: placemarks, folders and styles as drawing shapes, with their names and descriptions. Write: a drawing's meshes
// as KML placemarks in folders by layer, each object's colour and height. No DOM and no Node APIs in the code. The
// reader is also in Rust (kml.wasm): once a program hands `wasm` the module, the same sets and messages to the bit.

import { decodeText, NO_WASM, type FormatLib, type WriteOptions } from "@rodeo.build/format";
import { expandSets, type Shapefile } from "@rodeo.build/shapefile";
import type { Mesh3D } from "@rodeo.build/vwx/types";
import { kmlSpec } from "./info.ts";
import {
  parseKml as parseKmlTs,
  parseKmzPlacemarks as parseKmzPlacemarksTs,
  readKml as readKmlTs,
  readKmz as readKmzTs,
  type KmlRead,
} from "./read.ts";
import { wasm } from "./wasm.ts";
import { kmlDocument, type KmlOptions } from "./write.ts";

export { kmlSpec } from "./info.ts";
export { wasm } from "./wasm.ts";
export type { KmlRead } from "./read.ts";
export * from "./write.ts";

/** What the KML writer takes: the drawing's names and places (KmlOptions), and the version (only 2.2 is written). */
export interface KmlFileOptions extends KmlOptions, WriteOptions {}

/** A refusal the module reports, as the TypeScript throws it (its message is a value, so a lone surrogate in it survives). */
function refused(r: unknown): r is { fail: string } {
  return typeof r === "object" && r !== null && !Array.isArray(r) && "fail" in r;
}

/** A KML file's text, read in kml.wasm when the program has handed it over, else in read.ts; the same result. */
export function readKml(text: string, name: string): KmlRead {
  const r = wasm.call(0, [text, name]);
  if (r === NO_WASM) return readKmlTs(text, name);
  if (refused(r)) throw new Error(r.fail);
  const read = r as KmlRead;
  expandSets(read.sets);
  return read;
}

/** The Shapefile sets of a KML file, in kml.wasm when the program has handed it over. */
export function parseKml(text: string, name: string): Shapefile[] {
  const r = wasm.call(1, [text, name]);
  if (r === NO_WASM) return parseKmlTs(text, name);
  if (refused(r)) throw new Error(r.fail);
  return expandSets(r);
}

/** A KMZ's KML, read in kml.wasm when the program has handed it over, else in read.ts; the same result. */
export function readKmz(bytes: Uint8Array, name: string): KmlRead {
  const r = wasm.call(2, [bytes, name]);
  if (r === NO_WASM) return readKmzTs(bytes, name);
  if (refused(r)) throw new Error(r.fail);
  const read = r as KmlRead;
  expandSets(read.sets);
  return read;
}

/** The Shapefile sets of a KMZ's KML, in kml.wasm when the program has handed it over. */
export function parseKmzPlacemarks(bytes: Uint8Array, name: string): Shapefile[] {
  const r = wasm.call(3, [bytes, name]);
  if (r === NO_WASM) return parseKmzPlacemarksTs(bytes, name);
  if (refused(r)) throw new Error(r.fail);
  return expandSets(r);
}

/** KML and KMZ: read to their sets (a zip is read as its doc.kml), and written from meshes with the names and places the drawing gives. */
export const kml: FormatLib<KmlRead, readonly Mesh3D[]> = {
  ...kmlSpec,
  read: (bytes, options) => {
    const name = (options?.name ?? "KML").replace(/\.[^.]+$/, "") || "KML";
    return bytes[0] === 0x50 && bytes[1] === 0x4b ? readKmz(bytes, name) : readKml(decodeText(bytes), name);
  },
  write: (meshes, options: KmlFileOptions) => new TextEncoder().encode(kmlDocument(meshes, options)),
};
