// What MVR (My Virtual Rig, DIN SPEC 15801) is, without its reader: its extension, its versions with how far this package
// reads each, and how its files are told apart. Rodeo's format table and version ledger (web/src/convert/formats.ts,
// versions.ts) take it from here. A .mvr is a zip whose GeneralSceneDescription.xml is the scene; its other members are
// the GDTF fixture files and the 3DS or glTF meshes the scene names.

import { head, versionRow, type FormatSpec } from "@rodeo.build/format";

/** Whether a zip archive names a GeneralSceneDescription.xml in its first or last 64 KB (its local or central directory). */
function zipWithScene(bytes: Uint8Array): boolean {
  if (head(bytes, 4) !== "PK\x03\x04") return false;
  // no check after the name: the bytes that follow it in the local header are the file's compressed data, which may begin with a letter
  const near = (at: number): boolean => /(^|[^\w.])GeneralSceneDescription\.xml/i.test(head(bytes, 65536, at));
  return near(0) || (bytes.length > 65536 && near(bytes.length - 65536));
}

export const mvrSpec: FormatSpec = {
  id: "mvr",
  name: "MVR",
  long: "My Virtual Rig (lighting rig scene)",
  extensions: ["mvr"],
  mime: "application/zip",
  versions: [
    versionRow("1.4", "MVR 1.4", undefined, 'verMajor="1" verMinor="4"', "part", "no", "two public files, 80 instruments: hanging point, unit, type, address, layer, and from the GDTF files inside each instrument's mode footprint, power, weight and beam"),
    versionRow("1.5", "MVR 1.5", undefined, 'verMajor="1" verMinor="5"', "part", "no", "the rig's layers, fixtures, trusses, supports, scene objects and groups, with their placements, the GDTF files inside, and each scene object's 3DS or glTF mesh; two public files with 73 instruments and 100 meshes read"),
    versionRow("1.6", "MVR 1.6", 2023, 'verMajor="1" verMinor="6"', "untested", "no", "no 1.6 file tried; read the way 1.5 is"),
  ],
  detect: (bytes) => zipWithScene(bytes),
};
