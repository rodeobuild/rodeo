// What LandXML (the survey and road-design exchange format, an XML file whose root is LandXML, versions 1.0 to 2.0)
// is, without its reader: its extensions, its versions with how far this package reads each, and how its files are
// told apart. Rodeo's format table and version ledger (web/src/convert/formats.ts, versions.ts) take it from here.

import { head, versionRow, type FormatSpec } from "@rodeo.build/format";

/** A LandXML document's root element in the first 4 KB, past any byte order mark, declaration or comment (as the editor's xmlModelFormat finds it). */
const ROOT = /^\s*(?:<\?[\s\S]*?\?>\s*)?(?:<!--[\s\S]*?-->\s*)*<(?:[\w.-]+:)?LandXML[\s/>]/;

export const landxmlSpec: FormatSpec = {
  id: "landxml",
  name: "LandXML",
  long: "LandXML (surfaces, alignments, parcels)",
  extensions: ["landxml"],
  mime: "application/xml",
  versions: [
    versionRow("1.0", "LandXML 1.0", 2002, 'version="1.0"', "untested", "no", "read as 1.2 is; no 1.0 file found to try"),
    versionRow("1.1", "LandXML 1.1", 2006, 'version="1.1"', "part", "no", "two public files: surfaces, alignments, parcels; spirals as chords, profiles counted"),
    versionRow("1.2", "LandXML 1.2", 2008, 'version="1.2"', "part", "no", "37 public files: TIN surfaces, points, alignments, parcels, plan features; surveys and cross-sections counted"),
    versionRow("2.0", "LandXML 2.0", undefined, 'version="2.0"', "part", "no", "two public files; surface textures not read"),
   ],
  detect: (bytes) => ROOT.test(head(bytes, 4096).replace(/\0/g, "").replace(/^[ï»¿ÿþ﻿�]+/, "")),
};
