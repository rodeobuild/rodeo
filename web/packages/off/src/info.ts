// What OFF is (the polygon mesh file of Geomview and the Princeton shape benchmarks), without its reader: its extensions, its versions with how far
// this package reads and writes each, and how its files are told apart. Rodeo's format table and version ledger
// (web/src/convert/formats.ts, versions.ts) take it from here.

import { head, versionRow, type FormatSpec } from "@rodeo.build/format";

/** An OFF file's keyword: OFF with any of 4, ST, C and N before it, or an n-dimensional nOFF (which the reader refuses). */
const KEYWORD = /^(?:(?:\d+|n)OFF|4?(?:ST)?C?N?OFF)$/;

/** The first word of the first line that isn't blank or a comment. */
function firstWord(text: string): string {
  for (const line of text.split(/\r\n|\r|\n/)) {
    const t = line.replace(/#.*$/, "").trim();
    if (t) return t.split(/\s+/)[0] ?? "";
  }
  return "";
}

export const offSpec: FormatSpec = {
  id: "off",
  name: "OFF",
  long: "Object File Format (Geomview, Princeton)",
  extensions: ["off"],
  mime: "application/octet-stream",
  versions: [
    versionRow("OFF", "OFF, COFF, NOFF, STOFF, 4OFF", undefined, "OFF header word, with C, N, ST or 4 before it", "yes", "no", "positions and faces (concave ones too), face colours; normals and texture coordinates are passed over; public test files read"),
    versionRow("nOFF", "n-dimensional OFF", undefined, "nOFF header word", "no", "no", "refused: only three-dimensional OFF is read"),
  ],
  detect: (bytes) => KEYWORD.test(firstWord(head(bytes, 512))),
};
