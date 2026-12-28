// What Autodesk FBX (the exchange format Blender, 3ds Max, Maya, Revit, SketchUp, Unity and Unreal all speak: a tree of named
// records with typed properties, in binary or as ASCII) is, without its reader or writer: its extensions, its versions with how
// far this package reads and writes each, and how its files are told apart. Rodeo's format table and version ledger
// (web/src/convert/formats.ts, versions.ts) take it from here.

import { head, versionRow, type FormatSpec, type VersionRow } from "@rodeo.build/format";

const FBX: readonly VersionRow[] = [
  versionRow("5.8", "FBX 5.8 and older (to 2008)", 2001, "3000 to 5800", "yes", "no", "meshes, their models' places, material colours and lights; no pictures; taken as centimetres, as they name no units"),
  versionRow("6.1", "FBX 6.1 (2006 to 2010)", 2006, "6100", "yes", "no", "the mesh sits in its Model; units and axes as the file gives them"),
  versionRow("7.1", "FBX 7.1 (2011)", 2010, "7100", "yes", "no"),
  versionRow("7.2", "FBX 7.2 (2012)", 2011, "7200", "yes", "yes", "Blender 4.4 imports Rodeo's file with each object where it should be"),
  versionRow("7.3", "FBX 7.3 (2013)", 2012, "7300", "yes", "yes", "as 7.2"),
  versionRow("7.4", "FBX 7.4 (2014 and 2015)", 2013, "7400", "yes", "yes", "as 7.2"),
  versionRow("7.5", "FBX 7.5 (2016 to 2019)", 2015, "7500", "yes", "yes", "64-bit record offsets from this version on; Blender 4.4 imports Rodeo's file"),
  versionRow("7.7", "FBX 7.7 (2020)", 2019, "7700", "yes", "yes", "as 7.2"),
  versionRow("ascii", "ASCII FBX 7.x", undefined, "; FBX 7.x", "yes", "no"),
];

export const fbxSpec: FormatSpec = {
  id: "fbx",
  name: "FBX",
  long: "Autodesk FBX",
  extensions: ["fbx"],
  mime: "application/octet-stream",
  writes: "7.4",
  versions: FBX,
  // a binary file starts "Kaydara FBX Binary" and two spaces; an ASCII one has a "; FBX" comment near its start, or
  // goes straight into its header record
  detect: (bytes) => head(bytes, 20) === "Kaydara FBX Binary  " || /^\s*;[^\n]*FBX|^\s*(;[^\n]*\n\s*)*FBXHeaderExtension\s*:/.test(head(bytes, 512)),
};
