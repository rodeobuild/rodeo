// What an Autodesk Maya scene is (.ma, Maya ASCII text, and .mb, Maya Binary's IFF groups), without its reader: its
// extensions, its forms with how far this package reads each, and how its files are told apart. Rodeo's format table
// and version ledger (web/src/convert/formats.ts, versions.ts) take it from here.

import { head, versionRow, type FormatSpec } from "@rodeo.build/format";

export const mayaSpec: FormatSpec = {
  id: "maya",
  name: "Maya",
  long: "Autodesk Maya scene",
  extensions: ["ma", "mb"],
  mime: "application/octet-stream",
  versions: [
    versionRow("ma", "Maya ASCII (.ma)", undefined, "//Maya ASCII <year> scene", "part", "no", "public files from Maya 2009, 2012, 2015 to 2019 and 2022 to 2024 read: meshes kept as data, polyCube, polySphere, polyCylinder, polyCone, polyPlane and polyTorus with their tweaks, transforms with pivots, rotate order and instances, shading-group colours; meshes made by other modelling history, NURBS, deformers and textures left out and counted"),
    versionRow("mb4", "Maya binary, 32-bit (FOR4, to 2013)", undefined, "FOR4 group of form Maya", "part", "no", "one public Maya 8.0 file read (a polyCube): the same scene model as .ma"),
    versionRow("mb8", "Maya binary, 64-bit (FOR8, 2014 on)", 2014, "FOR8 group of form Maya", "untested", "no", "read on a file the check builds; no public 2014 or later binary file found"),
  ],
  // ASCII begins //Maya ASCII; binary is an IFF group (FOR4 or FOR8) of form Maya
  detect: (bytes) => head(bytes, 12).startsWith("//Maya ASCII") || ((head(bytes, 4) === "FOR4" || head(bytes, 4) === "FOR8") && head(bytes, 4, 8) === "Maya"),
};
