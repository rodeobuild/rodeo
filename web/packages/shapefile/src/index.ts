// @rodeo.build/shapefile: reads and writes ESRI Shapefiles (.shp with its .shx index, .dbf attribute table with its
// memos, .prj coordinate system, or a zip of them). Read: points, multipoints, polylines, polygons and MultiPatch
// shapes as geometry in plan (and Z heights), with their attribute table. Write: a set of one kind of shape, zipped with
// its .shx, .dbf, .cpg and (for an EPSG code it knows) .prj. The geometry helpers GeoJSON and KML read with (`geo`) are
// here too. No DOM and no Node APIs in the code.

import { zipFiles } from "@rodeo.build/codecs";
import type { FormatLib } from "@rodeo.build/format";
import { shapefileSpec } from "./info.ts";
import { readShapefiles, type Shapefile } from "./read.ts";
import { shapefileFiles } from "./write.ts";

export { shapefileSpec } from "./info.ts";
export * from "./read.ts";
export * from "./write.ts";
export * from "./geo.ts";

/**
 * ESRI Shapefile: read from its .shp (with the files picked beside it, by name, or a zip of them), and written as a set
 * zipped (the .shp, .shx, .dbf, .cpg and .prj the set makes, named by the shapefile's name).
 */
export const shp: FormatLib<Shapefile[], Shapefile> = {
  ...shapefileSpec,
  read: (bytes, options) => {
    const files = new Map<string, Uint8Array>(options?.files ?? []);
    const name = options?.name ?? "";
    files.set(/\.(shp|zip)$/i.test(name) ? name : "shapes.shp", bytes);
    return readShapefiles(files);
  },
  write: (set) => zipFiles(shapefileFiles(set)),
};
