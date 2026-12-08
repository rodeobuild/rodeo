// What STL is (the triangle file of 3D printing, binary or ASCII), without its reader: its extensions, its versions
// with how far this package reads and writes each, and how its files are told apart. Rodeo's format table and version
// ledger (web/src/convert/formats.ts, versions.ts) take it from here.

import { head, versionRow, type FormatSpec } from "@rodeo.build/format";

/** A binary STL: an 80-byte header, then a triangle count that fits the length (50 bytes a triangle). */
function binaryStl(bytes: Uint8Array): boolean {
  if (bytes.length < 84) return false;
  const count = (bytes[80]! | (bytes[81]! << 8) | (bytes[82]! << 16) | (bytes[83]! << 24)) >>> 0;
  return bytes.length === 84 + 50 * count;
}

export const stlSpec: FormatSpec = {
  id: "stl",
  name: "STL",
  long: "STL (3D printing)",
  extensions: ["stl"],
  mime: "model/stl",
  versions: [
    versionRow("ascii", "STL text", 1987, "solid", "yes", "yes", "several solids in one file; 8 of 8 public assimp files read"),
    versionRow("binary", "STL binary", 1987, undefined, "yes", "yes", "VisCAM and SolidView face colours and the Materialise COLOR= header are read; damaged and NaN facets are counted"),
  ],
  writes: "binary",
  detect: (bytes) => binaryStl(bytes) || (/^\s*solid\b/i.test(head(bytes, 512)) && /\bfacet\b|\bendsolid\b/i.test(head(bytes, 4096))),
};
