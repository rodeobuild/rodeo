// What 3MF (the 3D Manufacturing Format of the 3MF Consortium, a zip of XML parts) is, without its reader: its extensions, its versions with how far
// this package reads and writes each, and how its files are told apart. Rodeo's format table and version ledger
// (web/src/convert/formats.ts, versions.ts) take it from here.

import { head, versionRow, type FormatSpec } from "@rodeo.build/format";

/** Whether a zip archive names a 3MF model part (3D/3dmodel.model) in its first or last 64 KB (its local or central directory). */
function zipWith3mfModel(bytes: Uint8Array): boolean {
  if (head(bytes, 4) !== "PK\x03\x04") return false;
  const near = (at: number): boolean => /3dmodel\.model/i.test(head(bytes, 65536, at));
  return near(0) || (bytes.length > 65536 && near(bytes.length - 65536));
}

export const threemfSpec: FormatSpec = {
  id: "3mf",
  name: "3MF",
  long: "3D Manufacturing Format",
  extensions: ["3mf"],
  mime: "model/3mf",
  writes: "1",
  versions: [versionRow("1", "3MF core 1.x", 2015, undefined, "yes", "yes", "colours, base materials, textures and beam lattices (as struts with sphere or half-sphere caps); sliced objects are drawn from their meshes; all 23 3MF Consortium samples read. Written as core 1.x in millimetres with base-material colours and materials-extension textures; all 23 samples written back read in lib3mf (the consortium's reader) with the same triangles")],
  detect: (bytes) => zipWith3mfModel(bytes),
};
