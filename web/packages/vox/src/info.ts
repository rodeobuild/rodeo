// What MagicaVoxel is (the voxel model file of MagicaVoxel), without its reader: its extensions, its versions with how far
// this package reads and writes each, and how its files are told apart. Rodeo's format table and version ledger
// (web/src/convert/formats.ts, versions.ts) take it from here.

import { head, versionRow, type FormatSpec } from "@rodeo.build/format";

export const voxSpec: FormatSpec = {
  id: "vox",
  name: "MagicaVoxel",
  long: "MagicaVoxel voxel model",
  extensions: ["vox"],
  mime: "application/octet-stream",
  versions: [
    versionRow("150", "MagicaVoxel 0.98 to 0.99.6", undefined, "VOX then int32 150", "yes", "no", "models with their palette colours, placed by the scene graph when there is one; hidden objects and layers left out; materials other than diffuse drawn as their colours; public models read"),
    versionRow("200", "MagicaVoxel 0.99.7 on", undefined, "VOX then int32 200", "yes", "no", "as 150; a public 200 file reads"),
  ],
  detect: (bytes) => head(bytes, 4) === "VOX ",
};
