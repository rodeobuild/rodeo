// What a Tekla Structures model database (.db1) is, without its reader: its extension, its internal formats with how far this
// package reads each, and how its files are told apart by their first bytes. Rodeo's format table and version ledger
// (web/src/convert/formats.ts, versions.ts) take it from here.

import { head, versionRow, type FormatSpec } from "@rodeo.build/format";

/**
 * Whether the bytes are a Tekla database by its "Xsteel" header. A gzip-wrapped database (which readTeklaContainer also takes)
 * is not told by its bytes, since only inflating all of it reaches the header: it is known by its extension.
 */
function teklaDatabase(bytes: Uint8Array): boolean {
  return head(bytes, 6) === "Xsteel";
}

export const teklaSpec: FormatSpec = {
  id: "tekla",
  name: "Tekla",
  long: "Tekla Structures model",
  extensions: ["db1"],
  mime: "application/octet-stream",
  versions: [
    versionRow("7.82", "Tekla Structures 19", 2013, "internal format 7.82 in the database header", "no", "no", "two public models: the container and its tables walk, but no 7.82 schema is known, so the model is refused naming its format (Tekla also saves IFC, which is read)"),
    versionRow("8.95", "Tekla Structures 2020", 2020, "internal format 8.95 in the database header", "part", "no", "one public steel model of 152 parts: beams, columns, braces, angles, channels and tubes swept from their frames with exact standard sections and their start and end offsets, and contour plates at their thickness; concrete, bolts, welds and reinforcement are counted; sections with no table (cold-formed channels) are close, not exact"),
    versionRow("other", "Other Tekla releases", undefined, "other internal formats", "untested", "no", "refused naming their internal format until a public model of that release is read"),
  ],
  detect: teklaDatabase,
};
