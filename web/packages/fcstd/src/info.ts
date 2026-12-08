// What a FreeCAD document is (a .FCStd), without its reader: its extension, its versions with how far this package
// reads each, and how its files are told apart. Rodeo's format table and version ledger (web/src/convert/versions.ts)
// take it from here. The reader is in read.ts.

import { unzip } from "@rodeo.build/codecs";
import { versionRow, type FormatSpec } from "@rodeo.build/format";

export const fcstdSpec: FormatSpec = {
  id: "fcstd",
  name: "FreeCAD",
  long: "FreeCAD document",
  extensions: ["fcstd"],
  mime: "application/octet-stream",
  versions: [
    versionRow("any", "FreeCAD 0.19 to 1.1", undefined, undefined, "part", "no", "read by Rodeo's own reader (@rodeo.build/fcstd) as FreeCAD shows it: visible objects, their labels, colours, transparency and groups; FreeCAD 1.0's appearances; assemblies posed by their links; schema 4 on FreeCAD's own examples from 0.19 to 1.1. Links to other files, sketches and drawing pages are not drawn"),
  ],
  /** a FreeCAD document is a ZIP that holds a Document.xml */
  detect: (bytes) => {
    if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) return false;
    try {
      return unzip(bytes).has("Document.xml");
    } catch {
      return false;
    }
  },
};
