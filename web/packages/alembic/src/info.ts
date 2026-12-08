// What Alembic (the geometry cache of Sony Pictures Imageworks and Lucasfilm, as Ogawa archives) is, without its reader: its extensions, its versions with how far
// this package reads and writes each, and how its files are told apart. Rodeo's format table and version ledger
// (web/src/convert/formats.ts, versions.ts) take it from here.

import { head, versionRow, type FormatSpec } from "@rodeo.build/format";

export const alembicSpec: FormatSpec = {
  id: "abc",
  name: "Alembic",
  long: "Alembic archive",
  extensions: ["abc"],
  mime: "application/octet-stream",
  versions: [
    versionRow("HDF5", "Alembic 1.0 to 1.1 (HDF5)", 2011, "\\x89HDF magic", "no", "no", "refused: re-export with any Alembic 1.5 or later exporter (Ogawa), then import that"),
    versionRow("Ogawa", "Alembic 1.5 on (Ogawa)", 2013, "Ogawa magic", "part", "no", "public test archives: polygon meshes and subdivision cages placed by their transforms, at the first frame; points, curves, cameras, face sets and materials are counted; UVs, normals and colours are not read"),
  ],
  detect: (bytes) => head(bytes, 5) === "Ogawa",
};
