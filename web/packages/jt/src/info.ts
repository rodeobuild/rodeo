// What a Siemens JT file is, without its reader: its extension, its versions with how far this package reads each, and how its
// files are told apart. Rodeo's format table and version ledger (web/src/convert/formats.ts, versions.ts) take it from here.

import { head, versionRow, type FormatSpec } from "@rodeo.build/format";

export const jtSpec: FormatSpec = {
  id: "jt",
  name: "JT",
  long: "Siemens JT",
  extensions: ["jt"],
  mime: "application/octet-stream",
  versions: [
    versionRow("8", "JT 8", undefined, "Version 8.0 / 8.1 in the 80-byte header", "part", "no", "three public 8.0 and 8.1 files read: the scene graph with its transforms, names, colours and units, and tri-strip shapes plain or packed (bitlength, Huffman, arithmetic); B-rep, PMI and line sets left out"),
    versionRow("9", "JT 9", undefined, "Version 9.5 in the 80-byte header", "part", "no", "the scene graph reads and the tri-strip shapes of the topologically compressed rep decode to positions and faces: example_block matches the 8.1 block (12 triangles, same box); the plate's parts are closed with the 8.0 boxes; normals, colours and texture coordinates are not read. JT 9 files are not exported"),
    versionRow("10", "JT 10", undefined, "Version 10.x in the 80-byte header", "part", "no", "segments in XZ (LZMA2) read, the scene graph reads, and the tri-strip shapes of the topologically compressed rep decode to positions and faces: the public example block gives the 8.1 block's 12 triangles and box; normals, colours and texture coordinates are not read; a segment of an unknown type is skipped. JT 10 files are not exported"),
  ],
  // the "Version m.n" line the first 80 bytes open with, which the reader's header reads
  detect: (bytes) => /^Version \d+\.\d+/.test(head(bytes, 80)),
};
