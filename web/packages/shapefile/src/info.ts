// What the ESRI Shapefile is (the .shp set of geometry, index, attribute table and coordinate system), without its
// reader or writer: its extension, its one version with how far this package reads and writes it, and how its files
// are told apart. Rodeo's version ledger (web/src/convert/versions.ts) takes it from here.

import { versionRow, type FormatSpec } from "@rodeo.build/format";

export const shapefileSpec: FormatSpec = {
  id: "shp",
  name: "ESRI Shapefile",
  long: "ESRI Shapefile",
  extensions: ["shp"],
  mime: "application/x-shapefile",
  writes: "shp",
  versions: [
    versionRow("shp", "Shapefile", 1998, undefined, "yes", "part", "the format has one version; Z, M and MultiPatch shapes are read (MultiPatch as meshes, Z shapes flat), and an export georeferenced in UTM or Pseudo-Mercator writes its .prj"),
  ],
  // the .shp header: file code 9994 as a big-endian number, then 20 zero bytes, in a file of at least 100 bytes
  detect: (bytes) => bytes.length >= 100 && bytes[0] === 0 && bytes[1] === 0 && bytes[2] === 0x27 && bytes[3] === 0x0a,
};
