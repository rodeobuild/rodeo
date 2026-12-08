// What PLY is (the polygon file of Stanford, 3D scanners, Blender, MeshLab and CloudCompare), without its reader: its extensions, its versions with how far
// this package reads and writes each, and how its files are told apart. Rodeo's format table and version ledger
// (web/src/convert/formats.ts, versions.ts) take it from here.

import { head, versionRow, type FormatSpec } from "@rodeo.build/format";

export const plySpec: FormatSpec = {
  id: "ply",
  name: "PLY",
  long: "PLY polygon file",
  extensions: ["ply"],
  mime: "application/octet-stream",
  writes: "binary",
  versions: [versionRow("ascii", "PLY 1.0 text", 1994, "format ascii 1.0", "yes", "yes"), versionRow("binary", "PLY 1.0 binary", 1994, "format binary_little_endian 1.0", "yes", "yes")],
  detect: (bytes) => /^ply\r?\n/.test(head(bytes, 5)),
};
