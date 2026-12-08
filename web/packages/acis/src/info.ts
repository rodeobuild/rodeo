// What ACIS (the solid modelling kernel of Spatial, as SAT text and SAB binary, which Autodesk's ShapeManager also
// writes into AutoCAD's 3D solids) is, without its reader: its extensions, its versions with how far this package
// reads each, and how its files are told apart. Rodeo's format table and version ledger (web/src/convert/formats.ts,
// versions.ts) take it from here.

import { head, versionRow, type FormatSpec } from "@rodeo.build/format";

export const satSpec: FormatSpec = {
  id: "sat",
  name: "ACIS",
  long: "ACIS solid (SAT and SAB)",
  extensions: ["sat", "sab"],
  mime: "application/octet-stream",
  versions: [
    versionRow("7", "ACIS 1.6 to 7.0", undefined, "106 to 700", "part", "no", "106 (Release 13 and 14) and 400 (AutoCAD 2000) read from public DWG and DXF files, 105 to 700 from public .sat files (Inventor, ConceptFORGE); spline faces with an approximation read; a .sat or .sab file opens on its own, each body meshed by OpenCascade"),
    versionRow("r8", "ACIS R8 and newer (Spatial)", undefined, "800 and up", "part", "no", "numbered SAT 2000 to 3100 read from public files (adapy, ANSYS, NIST); 800 to 1999 untried; tolerant edges and vertices not read"),
    versionRow("asm", "Autodesk ShapeManager (AutoCAD 2004 and newer)", undefined, "20800 to 22300", "part", "no", "every number AutoCAD writes, from 2004's 20800 to 2018's 22300, read from public DWG and DXF files; a .sat or .sab file opens on its own, each body meshed by OpenCascade"),
  ],
  // a .sab opens with its signature; SAT text is a version number and has none to tell it by, so it is only told by its name
  detect: (bytes) => {
    const signature = head(bytes, 15);
    return signature.startsWith("ACIS BinaryFile") || signature.startsWith("ASM BinaryFile");
  },
};
