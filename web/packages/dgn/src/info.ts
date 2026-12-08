// What MicroStation DGN (the design file of MicroStation, V7 from 1987 and the V8 family, an OLE compound file, from 2004 to CONNECT)
// is, without its reader: its extension, its versions with how far this package reads each, and how its files are told apart.
// Rodeo's format table and version ledger (web/src/convert/formats.ts, versions.ts) take it from here. DGN is read only: no version is written.

import { versionRow, type FormatSpec, type VersionRow } from "@rodeo.build/format";

/** The DGN versions, oldest first: the V7 file and the V8 family (read through cadkit-wasm, see dgnV8.ts). */
const DGN_VERSIONS: VersionRow[] = [
  versionRow("v7", "MicroStation V7", 1987, undefined, "part", "no", "2D and 3D linework, shapes and text; GDAL's sample files and built files"),
  versionRow("v8", "MicroStation V8 2004 Edition", 2004, "revision 5 (Dgn~H byte 280)", "part", "no", "read through cadkit-wasm 0.5.6 and the DXF reader: levels, colours, line styles, text and cells in plan; 3D elements flat, level colours not kept; public files at revision 5 from MicroStation 8.1 and Teigha DGN, none checked against MicroStation"),
  versionRow("v8xm", "MicroStation V8 XM Edition", 2006, "revision 9", "part", "no", "as V8 2004; one public file (MicroStation 8.9.3)"),
  versionRow("v8i", "MicroStation V8i", 2008, "revisions 102 to 104", "part", "no", "as V8 2004; five public files (MicroStation 8.11.5 to 8.11.9), sheets sized by their limits"),
  versionRow("connect", "MicroStation CONNECT Edition", 2015, "revision 202", "part", "no", "as V8 2004; four public files (MicroStation 10.17, OpenBridge and OpenRoads 10.12)"),
];

export const dgnSpec: FormatSpec = {
  id: "dgn",
  name: "DGN",
  long: "MicroStation DGN",
  extensions: ["dgn"],
  mime: "application/octet-stream",
  versions: DGN_VERSIONS,
  /**
   * A V7 file starts with its TCB (type 9) element: the type in the second byte, and a word count that fits the file.
   * A V8 file (an OLE compound file) is not told apart here; its name's extension, or the caller, says it is a DGN.
   */
  detect: (bytes) => bytes.length >= 4 && (bytes[1]! & 0x7f) === 9 && bytes[2]! + 256 * bytes[3]! >= 2 && 4 + 2 * (bytes[2]! + 256 * bytes[3]!) <= bytes.length,
};
