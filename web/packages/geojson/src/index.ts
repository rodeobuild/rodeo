// @rodeo.build/geojson: reads GeoJSON (RFC 7946, and the 2008 draft's crs member): a document, text sequences or
// newline-delimited records, each feature's geometry as drawing shapes (points, lines and polygons in plan, with their
// properties as the attribute table). No DOM and no Node APIs in the code.

import type { FormatLib } from "@rodeo.build/format";
import { decodeText } from "@rodeo.build/format";
import { geojsonSpec } from "./info.ts";
import { readGeoJson, type GeoJsonRead } from "./read.ts";

export { geojsonSpec } from "./info.ts";
export { readGeoJson, parseGeoJson, type GeoJsonRead } from "./read.ts";

/** GeoJSON, read (a GeoJSON file is only read; the editor exports shapefiles and KML). Named by the file's name without its extension. */
export const geojson: FormatLib<GeoJsonRead, never> = {
  ...geojsonSpec,
  read: (bytes, options) => readGeoJson(decodeText(bytes), (options?.name ?? "GeoJSON").replace(/\.[^.]+$/, "") || "GeoJSON"),
};
