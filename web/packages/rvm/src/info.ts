// What an AVEVA RVM file (a plant model from PDMS, E3D or Review) is, without its reader: its extension, its versions with how far
// this package reads each, and how its files are told apart. Rodeo's format table and version ledger (web/src/convert/formats.ts,
// versions.ts) take it from here.

import { versionRow, type FormatSpec } from "@rodeo.build/format";

/** The HEAD chunk id, each letter as a big-endian word (three zero bytes, then the letter), which an RVM file opens with. */
const HEAD_ID = [0, 0, 0, 0x48, 0, 0, 0, 0x45, 0, 0, 0, 0x41, 0, 0, 0, 0x44];

export const rvmSpec: FormatSpec = {
  id: "rvm",
  name: "AVEVA RVM",
  long: "AVEVA plant model (PDMS, E3D, Review)",
  extensions: ["rvm"],
  mime: "application/octet-stream",
  versions: [
    versionRow("1", "RVM 1", undefined, "HEAD version 1", "untested", "no", "read by the version 2 layout; no public file"),
    versionRow("2", "RVM 2 (PDMS, E3D, Review)", undefined, "HEAD version 2", "part", "no", "Equinor's two public Huldra files: groups, boxes, pyramids, tori, cylinders, dishes, facet groups (holes too) and lines; a .att beside it gives attributes; colours from rvmparser's material table, not checked against AVEVA's"),
    versionRow("3", "CNTB version 3 and up", undefined, "CNTB version 3", "untested", "no", "a group's transparency byte; no public file"),
    versionRow("text", "Text RVM (Aspose.3D writer)", undefined, "HEAD then text lines", "no", "no", "refused, saying it is a text RVM"),
  ],
  // the HEAD chunk the file opens with
  detect: (bytes) => bytes.length >= HEAD_ID.length && HEAD_ID.every((b, i) => bytes[i] === b),
};
