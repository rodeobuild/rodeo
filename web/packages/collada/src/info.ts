// What Collada (the Khronos interchange format for 3D scenes, an XML file, .dae; a .zae is a zip of one, and a Google
// Earth .kmz a zip of a KML file with one) is, without its reader or writer: its extensions, its versions with how far
// this package reads and writes each, and how its files are told apart. Rodeo's format table and version ledger
// (web/src/convert/formats.ts, versions.ts) take it from here.

import { head, versionRow, type FormatSpec, type VersionRow } from "@rodeo.build/format";

const COLLADA: readonly VersionRow[] = [
  versionRow("1.4.0", "Collada 1.4.0", 2006, 'version="1.4.0"', "part", "no", "assimp's three 1.4.0 files read with their own triangle counts; two of them write decimal commas, read as points"),
  versionRow("1.4.1", "Collada 1.4.1", 2006, 'version="1.4.1"', "yes", "part", "SketchUp and Blender read it; names with spaces or symbols break this schema's rule for names"),
  versionRow("1.5.0", "Collada 1.5.0", 2008, 'version="1.5.0"', "part", "yes", "Rodeo's own 1.5.0 files read back; the outside files tried held no scene"),
];

export const colladaSpec: FormatSpec = {
  id: "dae",
  name: "Collada",
  long: "Collada",
  extensions: ["dae", "zae", "kmz"],
  mime: "model/vnd.collada+xml",
  writes: "1.4.1",
  versions: COLLADA,
  // a .dae is XML whose root is COLLADA, within its first 4 KB (a byte order mark or an XML declaration may come first)
  detect: (bytes) => head(bytes, 4096).includes("<COLLADA"),
};
