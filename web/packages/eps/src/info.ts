// What Encapsulated PostScript (EPS 3.0, EPSF) is, without its writer or reader: its extension, its version with how far this
// package writes it, and how its files are told apart. Rodeo's format table and version ledger (web/src/convert/formats.ts,
// versions.ts) take it from here.

import { head, versionRow, type FormatSpec } from "@rodeo.build/format";

export const epsSpec: FormatSpec = {
  id: "eps",
  name: "EPS",
  long: "Encapsulated PostScript",
  extensions: ["eps"],
  mime: "application/postscript",
  writes: "3.0",
  versions: [versionRow("3.0", "EPSF 3.0", 1992, "%!PS-Adobe-3.0 EPSF-3.0", "no", "part")],
  // a file whose first line is a PostScript header naming EPSF, or a DOS binary header (C5 D0 D3 C6) that Photoshop and Illustrator write in front
  detect: (bytes) => head(bytes, 4) === "\xC5\xD0\xD3\xC6" || /^%!PS-Adobe-[^\r\n]*EPSF/.test(head(bytes, 256)),
};
