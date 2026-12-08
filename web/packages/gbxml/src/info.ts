// What gbXML (the Green Building XML energy model that Revit, Archicad, Vectorworks and OpenStudio write, an XML file
// whose root is gbXML) is, without its reader: its extensions, its versions with how far this package reads each, and
// how its files are told apart. Rodeo's format table and version ledger (web/src/convert/formats.ts, versions.ts)
// take it from here.

import { head, versionRow, type FormatSpec } from "@rodeo.build/format";

/** A gbXML document's root element in the first 4 KB, past any byte order mark, declaration or comment (as the editor's xmlModelFormat finds it). */
const ROOT = /^\s*(?:<\?[\s\S]*?\?>\s*)?(?:<!--[\s\S]*?-->\s*)*<(?:[\w.-]+:)?gbXML[\s/>]/;

export const gbxmlSpec: FormatSpec = {
  id: "gbxml",
  name: "gbXML",
  long: "gbXML energy model",
  extensions: ["gbxml"],
  mime: "application/xml",
  versions: [
    versionRow("pre-0.37", "gbXML before 0.37", undefined, undefined, "part", "no", "spaces' shell surfaces and openings; 5 public files read"),
    versionRow("0.37", "gbXML 0.37", undefined, 'version="0.37"', "part", "no", "surfaces, openings, constructions and window types; 33 public files read"),
    versionRow("5", "gbXML 5.10 to 5.12", undefined, 'version="5.1x"', "untested", "no", "no file found"),
    versionRow("6", "gbXML 6.00 and 6.01", undefined, 'version="6.01"', "part", "no", "6.01: 4 public files read; no 6.00 file found"),
    versionRow("7", "gbXML 7.02 to 7.04", undefined, 'version="7.03"', "part", "no", "7.03: 3 public files read; no 7.02 or 7.04 file found"),
    versionRow("8.01", "gbXML 8.01", undefined, 'version="8.01"', "untested", "no", "no file found"),
   ],
  // a UTF-16 file (Revit writes some) reads through its NULs being dropped, as the editor's sniff does
  detect: (bytes) => ROOT.test(head(bytes, 4096).replace(/\0/g, "").replace(/^[ï»¿ÿþ﻿�]+/, "")),
};
