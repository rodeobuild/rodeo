// What LightWave is (the object file of LightWave 3D), without its reader: its extensions, its versions with how far
// this package reads and writes each, and how its files are told apart. Rodeo's format table and version ledger
// (web/src/convert/formats.ts, versions.ts) take it from here.

import { head, versionRow, type FormatSpec } from "@rodeo.build/format";

export const lwoSpec: FormatSpec = {
  id: "lwo",
  name: "LightWave",
  long: "LightWave 3D object",
  extensions: ["lwo"],
  mime: "application/octet-stream",
  versions: [
    versionRow("LWOB", "LightWave 5.6 and earlier", undefined, "FORM … LWOB", "part", "no", "public test objects: points, faces and surfaces' colours; detail polygons and textures are not read"),
    versionRow("LWO2", "LightWave 6 to 2015", 2000, "FORM … LWO2", "part", "no", "public test objects: layers, faces (concave ones too), surfaces' colours and transparency, and UV-mapped pictures beside the file; subdivision patches come in as their cage; projected pictures, vertex colours and normals are not read"),
    versionRow("LWO3", "LightWave 2015 on", 2015, "FORM … LWO3", "untested", "no", "read by the LWO2 rules with a warning; no public file to test on"),
  ],
  detect: (bytes) => head(bytes, 4) === "FORM" && /^LWO[B23]$/.test(head(bytes, 4, 8)),
};
