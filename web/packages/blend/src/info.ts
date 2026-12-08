// What a Blender file (.blend, the scene Blender saves: a list of its data blocks, objects, meshes, materials and so on, from
// Blender 2.4x to 5.x) is, without its reader: its extension, its versions with how far this package reads each, and how its
// files are told apart. Rodeo's format table and version ledger (web/src/convert/formats.ts, versions.ts) take it from here.

import { head, versionRow, type FormatSpec, type VersionRow } from "@rodeo.build/format";

const BLENDER: readonly VersionRow[] = [
  versionRow("2.4", "Blender 2.4x", 2005, "BLENDER_v24x", "yes", "no", "a scene's objects are read from its list of bases and their faces from MFace records; a public 2.48 file (4-byte addresses) reads with the objects and faces Blender 4.4 finds in it"),
  versionRow("2.5", "Blender 2.5 to 2.7x", 2011, "BLENDER-v25x to v27x", "yes", "no", "public files from 2.52, 2.56 (big-endian), 2.62, 2.69, 2.71, 2.76, 2.77, 2.78 and 2.79 read with the objects and faces Blender 4.4 finds in them"),
  versionRow("2.8", "Blender 2.8 to 2.9x", 2019, "BLENDER-v28x, v29x", "yes", "no", "files saved by 2.80, 2.82, 2.83, 2.91 and 2.93 read with the objects and faces Blender 4.4 finds in them"),
  versionRow("3", "Blender 3.0 to 3.4", 2021, "BLENDER-v300 to v304", "yes", "no", "zstd-packed from 3.0; public 3.0, 3.2 and 3.3 files read with the objects and faces Blender 4.4 finds in them"),
  versionRow("3.5", "Blender 3.5 and 3.6", 2023, "BLENDER-v305, v306", "yes", "no", "meshes keep their positions and corners as attributes from here; public 3.5 and 3.6 files read with Blender 4.4's counts"),
  versionRow("4", "Blender 4.0 to 4.2", 2023, "BLENDER-v400 to v402", "yes", "no", "public 4.0, 4.1 and 4.2 files read with Blender 4.4's counts and extents"),
  versionRow("4.3", "Blender 4.3", 2024, "BLENDER-v403", "yes", "no", "two public files and the brushes Blender 4.4 ships read with the objects and faces Blender finds in them"),
  versionRow("4.4", "Blender 4.4", 2025, "BLENDER-v404", "yes", "no", "Blender 4.4 saves the check's own files, and they read with its counts"),
  versionRow("4.5", "Blender 4.5", 2025, "BLENDER-v405", "yes", "no", "a public 4.5 file reads with Blender 4.4's counts"),
  versionRow("5", "Blender 5.x", 2025, "BLENDER17-01v05xx", "part", "no", "the longer header, 64-bit addresses and attribute storage are read; public 5.0 to 5.3 files come in with their meshes, not yet compared with Blender 5"),
];

export const blendSpec: FormatSpec = {
  id: "blend",
  name: "Blender",
  long: "Blender file",
  extensions: ["blend"],
  mime: "application/octet-stream",
  versions: BLENDER,
  // a file starts "BLENDER" (Blender 5's longer header starts so too); a compressed one (zstd or gzip) is told by its name
  detect: (bytes) => head(bytes, 7) === "BLENDER",
};
