// @rodeo.build/shapefile: reads and writes ESRI Shapefiles (.shp with its .shx index, .dbf attribute table with its
// memos, .prj coordinate system, or a zip of them). Read: points, multipoints, polylines, polygons and MultiPatch
// shapes as geometry in plan (and Z heights), with their attribute table. Write: a set of one kind of shape, zipped with
// its .shx, .dbf, .cpg and (for an EPSG code it knows) .prj. The geometry helpers GeoJSON and KML read with (`geo`) are
// here too. No DOM and no Node APIs in the code. The readers are also in Rust (shapefile.wasm): once a program hands
// `wasm` the module they read there, the same sets to the bit (see wasm.ts).

import { zipFiles } from "@rodeo.build/codecs";
import { NO_WASM, type FormatLib } from "@rodeo.build/format";
import { shapefileSpec } from "./info.ts";
import {
  checkIndex as checkIndexTs,
  parseDbf as parseDbfTs,
  parsePrj as parsePrjTs,
  parseShp as parseShpTs,
  readShapefiles as readShapefilesTs,
  type CoordinateSystem,
  type DbfRead,
  type MemoFile,
  type Shapefile,
  type ShpRead,
} from "./read.ts";
import { expandSets, expandShpRead } from "./compact.ts";
import { wasm } from "./wasm.ts";
import { shapefileFiles } from "./write.ts";

export { shapefileSpec } from "./info.ts";
export { wasm } from "./wasm.ts";
/** shapefile.wasm's flat feature form, expanded: for another module that reads through the shapefile module (geojson, kml). */
export { expandSets, expandShpRead } from "./compact.ts";
export * from "./read.ts";
export * from "./write.ts";
export * from "./geo.ts";
export * from "./mergeRings.ts";

/** The sets of the files picked, sorted by name: read.ts's readShapefiles, in Rust when the module is in use (the names are sorted here, by the engine's localeCompare). */
export function readShapefiles(files: ReadonlyMap<string, Uint8Array>): Shapefile[] {
  const sets = wasm.call(0, [files]);
  if (sets === NO_WASM) return readShapefilesTs(files);
  return expandSets(sets).sort((a, b) => a.name.localeCompare(b.name));
}

/** The geometry of a .shp file, a feature per record: read in shapefile.wasm when the program has handed it over. */
export function parseShp(bytes: Uint8Array): ShpRead {
  const r = wasm.call(1, [bytes]);
  return r === NO_WASM ? parseShpTs(bytes) : expandShpRead(r);
}

/** The attribute table of a .dbf: read in shapefile.wasm when the program has handed it over. */
export function parseDbf(bytes: Uint8Array, cpg: string | null, memo: MemoFile | null = null): DbfRead {
  const r = wasm.call(2, [bytes, cpg, memo]);
  return r === NO_WASM ? parseDbfTs(bytes, cpg, memo) : (r as DbfRead);
}

/** The coordinate system a .prj's text names: read in shapefile.wasm when the program has handed it over. */
export function parsePrj(wkt: string): CoordinateSystem {
  const r = wasm.call(3, [wkt]);
  return r === NO_WASM ? parsePrjTs(wkt) : (r as CoordinateSystem);
}

/** What a .shx index says against the records the .shp holds: read in shapefile.wasm when the program has handed it over. */
export function checkIndex(shx: Uint8Array, records: readonly { offset: number; length: number }[]): string[] {
  const r = wasm.call(4, [shx, records]);
  return r === NO_WASM ? checkIndexTs(shx, records) : (r as string[]);
}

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

export { scaleXy } from "./scale.ts";
export { convertAll, mapped, scaledPts } from "./convertAll.ts";
export { arcSamples, distinctPoints, flatOf, pointsOf } from "./feature.ts";
