// What MilkShape 3D is (the model file of MilkShape 3D), without its reader: its extensions, its versions with how far
// this package reads and writes each, and how its files are told apart. Rodeo's format table and version ledger
// (web/src/convert/formats.ts, versions.ts) take it from here.

import { head, versionRow, type FormatSpec } from "@rodeo.build/format";

export const ms3dSpec: FormatSpec = {
  id: "ms3d",
  name: "MilkShape 3D",
  long: "MilkShape 3D model",
  extensions: ["ms3d"],
  mime: "application/octet-stream",
  versions: [
    versionRow("3", "MilkShape 3D version 3", undefined, "MS3D000000, version 3", "untested", "no", "read by the version 4 layout; no public file to test on"),
    versionRow("4", "MilkShape 3D version 4", undefined, "MS3D000000, version 4", "yes", "no", "groups with their materials' colours, transparency and textures beside the file; joints and animation are counted; public test models read"),
  ],
  detect: (bytes) => head(bytes, 10) === "MS3D000000",
};
