// What Rhino's .3dm file (McNeel's openNURBS archive, read and written through rhino3dm) is, without its reader: its
// extensions, its versions with how far this package reads and writes each, and how its files are told apart. Rodeo's
// format table and version ledger (web/src/convert/formats.ts, versions.ts) take it from here.

import { head, versionRow, type FormatSpec } from "@rodeo.build/format";

export const rhinoSpec: FormatSpec = {
  id: "3dm",
  name: "Rhino",
  long: "Rhino 3DM",
  extensions: ["3dm"],
  mime: "model/vnd.3dm",
  writes: "8",
  versions: [
    versionRow("1", "Rhino 1", 1998, "archive 1", "yes", "no", "openNURBS no longer writes it"),
    versionRow("2", "Rhino 2", 2000, "archive 2", "yes", "yes", "extruded solids go as meshes"),
    versionRow("3", "Rhino 3", 2002, "archive 3", "yes", "yes", "extruded solids go as meshes; 3 files checked (a light bulb, a head, a patch: breps with no render mesh, meshed by OpenCascade), each extent matching its surfaces to the sampling grid"),
    versionRow("4", "Rhino 4", 2007, "archive 4", "yes", "yes", "extruded solids go as meshes"),
    versionRow("5", "Rhino 5", 2012, "archive 50", "yes", "yes", "3 files checked (a disk brake, a teapot, a clip: breps and meshes, the clip in inches), triangles and extents matching what Rodeo drew from the render meshes or OpenCascade's meshing of breps with none; no archive 5 file found"),
    versionRow("6", "Rhino 6", 2018, "archive 60", "yes", "yes"),
    versionRow("7", "Rhino 7", 2020, "archive 70", "yes", "yes", "3 files checked (a Rhino logo of breps, a mesh, a brep and extrusion file), triangles and extents matching the render meshes (OpenCascade meshed one brep face with none)"),
    versionRow("8", "Rhino 8", 2023, "archive 80", "yes", "yes"),
  ],
  /** A Rhino file starts with the 24 bytes "3D Geometry File Format " and its archive version (openNURBS' start section). */
  detect: (bytes) => head(bytes, 24) === "3D Geometry File Format ",
};
