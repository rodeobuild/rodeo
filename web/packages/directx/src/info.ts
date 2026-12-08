// What DirectX is (the .x mesh file of Direct3D retained mode, text and binary), without its reader: its extensions, its versions with how far
// this package reads and writes each, and how its files are told apart. Rodeo's format table and version ledger
// (web/src/convert/formats.ts, versions.ts) take it from here.

import { head, versionRow, type FormatSpec } from "@rodeo.build/format";

export const directxSpec: FormatSpec = {
  id: "x",
  name: "DirectX",
  long: "DirectX .x mesh",
  extensions: ["x"],
  mime: "application/octet-stream",
  versions: [
    versionRow("0302", "DirectX .x 0302", undefined, "xof 0302txt / bin", "part", "no", "text and binary: frames with their matrices, meshes, material colours and textures beside the file; animation and skinning are counted; compressed files (tzip, bzip) are refused"),
    versionRow("0303", "DirectX .x 0303", undefined, "xof 0303txt / bin", "part", "no", "as 0302; assimp's public test files read"),
  ],
  detect: (bytes) => head(bytes, 4) === "xof ",
};
