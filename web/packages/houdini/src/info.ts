// What Houdini geometry (.geo JSON text and .bgeo binary JSON, Houdini 13 on) is, without its reader: its extensions, its versions with how far
// this package reads and writes each, and how its files are told apart. Rodeo's format table and version ledger
// (web/src/convert/formats.ts, versions.ts) take it from here.

import { head, versionRow, type FormatSpec } from "@rodeo.build/format";

/** The first 4 KB as Latin-1 text, a UTF-8 byte order mark dropped. */
const text = (bytes: Uint8Array): string => head(bytes, 4096).replace(/^\xEF\xBB\xBF/, "");

export const houdiniSpec: FormatSpec = {
  id: "houdini",
  name: "Houdini",
  long: "Houdini geometry",
  extensions: ["geo", "bgeo"],
  mime: "application/octet-stream",
  versions: [
    versionRow("12", "Houdini 12 and older", undefined, "PGEOMETRY or Bgeo", "no", "no", "the classic form: refused, save from Houdini 13 or later"),
    versionRow("13.0", "Houdini 13.0", undefined, "fileversion 13.0.x", "part", "no", "public text and binary pairs: points, run and Poly polygons, primitive groups, material names and Cd colours; open polygons as 3D polylines; volumes and packed primitives counted"),
    versionRow("14.0", "Houdini 14.0", undefined, "fileversion 14.0.x", "part", "no", "as 13.0"),
    versionRow("15.0", "Houdini 15.0", undefined, "fileversion 15.0.x", "part", "no", "as 13.0"),
    versionRow("15.5", "Houdini 15.5", undefined, "fileversion 15.5.x", "part", "no", "as 13.0"),
    versionRow("16.0", "Houdini 16.0", undefined, "fileversion 16.0.x", "part", "no", "Polygon_run, short token names and paged points in binary"),
    versionRow("16.5", "Houdini 16.5", undefined, "fileversion 16.5.x", "part", "no", "as 16.0"),
    versionRow("17.5", "Houdini 17.5 and 18.0", undefined, "fileversion 17.5.x, 18.0.x", "part", "no", "public text files; no binary file to test"),
    versionRow("19.0", "Houdini 19.0 and 19.5", undefined, "fileversion 19.x", "part", "no", "public text files; no binary file to test"),
    versionRow("20.0", "Houdini 20 to 21", undefined, "fileversion 20.x, 21.x", "untested", "no", "no public file with a licence found"),
    versionRow("22.0", "Houdini 22.0", undefined, "fileversion 22.0.x", "part", "no", "public text files; dictionary and string-array attributes are not read"),
    versionRow("sc", "Blosc-compressed (.bgeo.sc)", undefined, ".sc", "no", "no", "refused: save as .bgeo or .bgeo.gz"),
  ],
  detect: (bytes) => (bytes[0] === 0x7f && /^(?:NSJb|bJSN)$/.test(head(bytes, 4, 1))) || /^(?:PGEOMETRY|Bgeo)/.test(head(bytes, 9)) || /^\s*\[\s*"fileversion"/.test(text(bytes)),
};
