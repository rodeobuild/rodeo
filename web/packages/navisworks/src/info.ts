// What a Navisworks file is, without its reader: its extensions (a cache of one model, .nwc or .nwd, or a .nwf federation of models),
// its versions with how far this package reads each, and how its files are told apart. Rodeo's format table and version ledger
// (web/src/convert/formats.ts, versions.ts) take it from here.

import { versionRow, head, type FormatSpec } from "@rodeo.build/format";

export const navisworksSpec: FormatSpec = {
  id: "nwd",
  name: "Navisworks",
  long: "Navisworks cache or document",
  extensions: ["nwd", "nwc", "nwf"],
  mime: "application/octet-stream",
  versions: [
    versionRow("any", "Navisworks", undefined, "#LcUStream header, navisworks 448 (lichunk-008)", "part", "no", "NWC and NWD geometry (triangle strips), the model tree as groups and names, colours and property tabs as records; Revit-made files in feet, others taken as metres; polylines, points, text and parametric records left out and counted; a .nwf is refused with the models it names. Two public Revit NWC files (842,079 and 2,437,670 triangles) read"),
  ],
  // the #LcUStream section header a Navisworks file opens with (a federation too)
  detect: (bytes) => head(bytes, 10).startsWith("#LcUStream"),
};
