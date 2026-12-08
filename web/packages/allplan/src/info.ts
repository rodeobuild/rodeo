// What an Allplan drawing file (.ndw, the German "Teilbild") is, without its reader: its extension, its versions with how far
// this package reads each, and how its files are told apart by their first bytes. Rodeo's format table and version ledger
// (web/src/convert/formats.ts, versions.ts) take it from here.

import { versionRow, type FormatSpec, type VersionRow } from "@rodeo.build/format";

/**
 * Allplan drawing files (.ndw) by their layout: the one the Open BIM Suite's specification describes
 * (pages of 32,760 bytes, 40-byte record headers), and Allplan 2027's (pages of 65,528 bytes, an id in
 * every record header). Which Allplan releases wrote the first isn't known.
 */
const ALLPLAN: readonly VersionRow[] = [
  versionRow("2", "Allplan drawing file, format 2", undefined, "52 02 02 00", "untested", "no", "3D bodies, macros and 2D lines; read as the Open BIM Suite's specification describes, checked only on files built from it"),
  versionRow("2027", "Allplan 2027", 2026, "52 02 03 00", "part", "no", "3D bodies, macros, 2D lines, arcs and texts; hatchings, colours and layouts are left out; checked on Allplan's public 2027 template project (all 448 drawings read, 52 with something to draw)"),
];

/**
 * Whether the bytes start as a drawing file the reader takes: 52 02, the page layout's u16 at 2 and at 4 (the specification's
 * version 2 with 32,760-byte pages, or Allplan 2027's version 3 with 65,528-byte pages), and 8 and 8 at 10 and 11.
 */
function allplanDrawing(bytes: Uint8Array): boolean {
  if (bytes.length < 12 || bytes[0] !== 0x52 || bytes[1] !== 0x02 || bytes[10] !== 8 || bytes[11] !== 8) return false;
  const u16 = (at: number): number => bytes[at]! | (bytes[at + 1]! << 8);
  return (u16(2) === 2 && u16(4) === 0x7ff8) || (u16(2) === 3 && u16(4) === 0xfff8);
}

export const allplanSpec: FormatSpec = {
  id: "ndw",
  name: "Allplan",
  long: "Allplan drawing file",
  extensions: ["ndw"],
  mime: "application/octet-stream",
  versions: ALLPLAN,
  detect: allplanDrawing,
};
