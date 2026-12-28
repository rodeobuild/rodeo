// What OpenSCAD's .scad is (a script that builds solids), without its reader: its extension and how far this package
// reads it. Rodeo's format table and version ledger (web/src/convert/formats.ts, versions.ts) take it from here.

import { versionRow, type FormatSpec } from "@rodeo.build/format";

export const scadSpec: FormatSpec = {
  id: "scad",
  name: "OpenSCAD",
  long: "OpenSCAD script",
  extensions: ["scad"],
  mime: "application/x-openscad",
  versions: [
    versionRow("scad", "OpenSCAD 2021.01 language", undefined, "none: a text script, known by its name", "yes", "no", "run by the package's own interpreter into one solid per top-level object; text(), import(), surface(), include and use are left out and counted; minkowski only of convex shapes"),
  ],
  // a script has no words of its own at the start: its name says what it is
  detect: () => false,
};
