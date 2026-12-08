// What 3DS (3D Studio, Autodesk's mesh format of the 1990s, still written by many tools) is, without its reader or
// writer: its extension, its versions with how far this package reads and writes each, and how its files are told
// apart. Rodeo's format table and version ledger (web/src/convert/formats.ts, versions.ts) take it from here.

import { head, versionRow, type FormatSpec } from "@rodeo.build/format";

export const threedsSpec: FormatSpec = {
  id: "3ds",
  name: "3DS",
  long: "3D Studio",
  extensions: ["3ds"],
  mime: "application/x-3ds",
  writes: "3",
  versions: [versionRow("3", "3DS (mesh version 3)", 1994, "M3D version 3", "yes", "part", "materials' colours, transparency and pictures (picked or dropped with the file); the master scale is reported, not applied; 9 of 9 public assimp files read")],
  // a file starts with its MAIN3DS chunk, id 0x4D4D, little-endian: the bytes 4D 4D
  detect: (bytes) => bytes.length >= 6 && head(bytes, 2) === "MM",
};
