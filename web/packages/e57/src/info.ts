// What E57 (ASTM E57, the 3D imaging data format of the ASTM committee E57, a binary file with XML) is, without its reader:
// its extension, its version with how far this package reads it, and how its files are told apart. Rodeo's format table and
// version ledger (web/src/convert/formats.ts, versions.ts) take it from here.

import { head, versionRow, type FormatSpec } from "@rodeo.build/format";

export const e57Spec: FormatSpec = {
  id: "e57",
  name: "E57",
  long: "E57 point cloud",
  extensions: ["e57"],
  mime: "application/octet-stream",
  versions: [
    versionRow("1.0", "E57 1.0", 2011, undefined, "yes", "no", "points, colour and intensity of every scan, placed by its pose; 31 public files match pye57, pictures are not read; the plan keeps at most 100,000 points"),
  ],
  // every E57 file starts with its signature, "ASTM-E57"
  detect: (bytes) => head(bytes, 8) === "ASTM-E57",
};
