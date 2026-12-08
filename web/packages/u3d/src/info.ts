// What a U3D file (Universal 3D, ECMA-363, the 3D model in a 3D PDF) is, without its reader: its extensions, its versions with how
// far this package reads each, and how its files are told apart. Rodeo's format table and version ledger (web/src/convert/formats.ts,
// versions.ts) take it from here. A PDF holding a 3D model is read by the reader too, but a PDF is told apart as a PDF.

import { versionRow, type FormatSpec } from "@rodeo.build/format";

export const u3dSpec: FormatSpec = {
  id: "u3d",
  name: "U3D",
  long: "Universal 3D (U3D) model",
  extensions: ["u3d", "prc"],
  mime: "model/u3d",
  versions: [
    versionRow("u3d", "U3D (ECMA-363)", 2005, "U3D\\0 header block, version 0.0", "part", "no", "base meshes and progressive detail with their materials' colours, placed by their nodes, from a .u3d or a PDF's 3D streams; three public files read whole, a fourth (progressive) stops partway and is left out; lines, points, textures, views and lights are counted"),
    versionRow("prc", "PRC (ISO 14739)", 2014, "PRC magic", "no", "no", "the stream is found in a PDF and refused naming it (no public PRC with tessellation has been found to test on)"),
  ],
  // the U3D header block (U3D, then a zero byte), which a .u3d file opens with
  detect: (bytes) => bytes.length >= 4 && bytes[0] === 0x55 && bytes[1] === 0x33 && bytes[2] === 0x44 && bytes[3] === 0,
};
