// @rodeo.build/geojson: reads GeoJSON (RFC 7946, and the 2008 draft's crs member): a document, text sequences or
// newline-delimited records, each feature's geometry as drawing shapes (points, lines and polygons in plan, with their
// properties as the attribute table). No DOM and no Node APIs in the code. The reader is also in Rust (geojson.wasm):
// once a program hands `wasm` the module, the same sets and messages to the bit (see wasm.ts).

import { decodeText, NO_WASM, type FormatLib } from "@rodeo.build/format";
import { expandSets, type Shapefile } from "@rodeo.build/shapefile";
import { geojsonSpec } from "./info.ts";
import { parseGeoJson as parseGeoJsonTs, readGeoJson as readGeoJsonTs, type GeoJsonRead } from "./read.ts";
import { wasm } from "./wasm.ts";

export { geojsonSpec } from "./info.ts";
export { wasm } from "./wasm.ts";
export type { GeoJsonRead } from "./read.ts";

/** A refusal the module reports, as the TypeScript throws it (its message is a value, so a lone surrogate in it survives). */
function refused(r: unknown): r is { fail: string } {
  return typeof r === "object" && r !== null && !Array.isArray(r) && "fail" in r;
}

// The readers are read.ts's, not routed to geojson.wasm. The module gives the same answer, but it is no faster at any size
// measured (2026-12-13, made-up FeatureCollections, warm: 1,000 features 2.8 ms against 2.8 in read.ts, 10,000 26.9
// against 23.1, 100,000 (19 MB) 319 against 311). JSON.parse alone takes 106 ms of that, V8's own parser, which the
// module's JSON reader (json.rs) matches but cannot beat, so the module has no margin to spend on the features. The module
// is reached through readGeoJsonWasm and parseGeoJsonWasm (for the checks); the ledger (RUST-COVERAGE.md) says why.

/** Reads a GeoJSON file's text (a document, text sequences or newline-delimited records); read.ts's reader. */
export function readGeoJson(text: string, name: string): GeoJsonRead {
  return readGeoJsonTs(text, name);
}

/** The Shapefile sets of a GeoJSON file; read.ts's reader. */
export function parseGeoJson(text: string, name: string): Shapefile[] {
  return parseGeoJsonTs(text, name);
}

/** readGeoJson in geojson.wasm (operation 0), or read.ts when no module is in use: the same answer, for the checks and timings. */
export function readGeoJsonWasm(text: string, name: string): GeoJsonRead {
  const r = wasm.call(0, [text, name]);
  if (r === NO_WASM) return readGeoJsonTs(text, name);
  if (refused(r)) throw new Error(r.fail);
  const read = r as GeoJsonRead;
  expandSets(read.sets);
  return read;
}

/** parseGeoJson in geojson.wasm (operation 1), or read.ts when no module is in use: the same sets, for the checks and timings. */
export function parseGeoJsonWasm(text: string, name: string): Shapefile[] {
  const r = wasm.call(1, [text, name]);
  if (r === NO_WASM) return parseGeoJsonTs(text, name);
  if (refused(r)) throw new Error(r.fail);
  return expandSets(r);
}

/** GeoJSON, read (a GeoJSON file is only read; the editor exports shapefiles and KML). Named by the file's name without its extension. */
export const geojson: FormatLib<GeoJsonRead, never> = {
  ...geojsonSpec,
  read: (bytes, options) => readGeoJson(decodeText(bytes), (options?.name ?? "GeoJSON").replace(/\.[^.]+$/, "") || "GeoJSON"),
};
