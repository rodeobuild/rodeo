// What AC3D is (the model file of Inivis AC3D and FlightGear), without its reader: its extensions, its versions with how far
// this package reads and writes each, and how its files are told apart. Rodeo's format table and version ledger
// (web/src/convert/formats.ts, versions.ts) take it from here.

import { head, versionRow, type FormatSpec } from "@rodeo.build/format";

export const ac3dSpec: FormatSpec = {
  id: "ac",
  name: "AC3D",
  long: "AC3D model",
  extensions: ["ac",  "acc"],
  mime: "application/octet-stream",
  versions: [
    versionRow("AC3Db", "AC3D (AC3Db)", undefined, "AC3Db", "yes", "no", "objects with their placing, surfaces with their materials' colours and transparency, and textures beside the file; lines and lights are counted; UTF-8 and UTF-16 files too; assimp's public test files read"),
    versionRow("AC3Dc+", "AC3D (AC3Dc and later)", undefined, "AC3Dc, AC3Dd …", "no", "no", "refused naming the version; no public file to test on"),
  ],
  detect: (bytes) => head(bytes, 4) === "AC3D",
};
