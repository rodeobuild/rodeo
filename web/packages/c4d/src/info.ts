// What a Cinema 4D scene (.c4d, Maxon's HyperFile value stream) is, without its reader: its extension, its releases
// with how far this package reads each, and how its files are told apart. Rodeo's format table and version ledger
// (web/src/convert/formats.ts, versions.ts) take it from here.

import { head, versionRow, type FormatSpec } from "@rodeo.build/format";

export const c4dSpec: FormatSpec = {
  id: "c4d",
  name: "Cinema 4D",
  long: "Cinema 4D scene",
  extensions: ["c4d"],
  mime: "application/octet-stream",
  versions: [
    versionRow("R12", "Cinema 4D R12", 2010, "QC4DC4D6, release 12xxx, level byte 01", "part", "no", "public SDK scenes: polygon objects, and cubes, spheres, cylinders, cones, tori and planes built from their settings"),
    versionRow("R13–R19", "Cinema 4D R13 to R19", 2011, "release 13xxx to 19xxx, level byte 02", "part", "no", "as R12; some R13 and R14 scenes hold array types not decoded yet and are refused naming their release"),
    versionRow("R20–R26", "Cinema 4D R20 to R26 and S22 to S26", 2018, "release 20xxx to 26xxx", "part", "no", "as R12; one R23 scene is refused on an array type not decoded yet"),
    versionRow("2023+", "Cinema 4D 2023 to 2026", 2022, "release year × 1000 + build (2026201)", "part", "no", "a public 2026 scene's polygon objects read (1,536 triangles); 2025 primitives read"),
  ],
  // the first eight bytes: QC4DC4D6 (the variant that starts 6C4DC4D6 is refused, not a Cinema 4D file it can read)
  detect: (bytes) => head(bytes, 8) === "QC4DC4D6",
};
