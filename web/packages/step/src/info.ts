// What STEP, IGES and OpenCascade BREP are, without their readers and writers: their extensions, their versions with how far
// this package reads and writes each, and how their files are told apart. Rodeo's format table and version ledger
// (web/src/convert/formats.ts, versions.ts) take them from here. One package, three formats: they share OpenCascade's
// mesher (@rodeo.build/brep) and the reader's tree.

import { head, versionRow, type FormatSpec } from "@rodeo.build/format";

/** The first 4 KB as Latin-1 text, a UTF-8 byte order mark dropped. */
const text = (bytes: Uint8Array): string => head(bytes, 4096).replace(/^\xEF\xBB\xBF/, "");

export const stepSpec: FormatSpec = {
  id: "step",
  name: "STEP",
  long: "STEP",
  extensions: ["stp", "step"],
  mime: "model/step",
  writes: "ap214",
  versions: [
    versionRow("ap203", "AP203 (configuration controlled design)", 1994, "CONFIG_CONTROL_DESIGN", "yes", "yes", "the CAx-IF's AS1 assembly in AP203 edition 2 reads; written as edition 1, which has no colours or layers, so they are left out"),
    versionRow("ap214", "AP214 (automotive design)", 2001, "AUTOMOTIVE_DESIGN", "yes", "yes", "the CAx-IF's AS1 assembly and an Inventor assembly read"),
    versionRow("ap242", "AP242 edition 1 (managed model-based 3D engineering)", 2014, "AP242_MANAGED_MODEL_BASED_3D_ENGINEERING_MIM_LF", "part", "yes", "Rodeo's own AP242 files read back; the one outside file tried held no shapes"),
  ],
  /** a STEP file is ISO-10303-21 text (its first line, after any blank space) */
  detect: (bytes) => /^\s*ISO-10303-21;/.test(text(bytes)),
};

export const igesSpec: FormatSpec = {
  id: "iges",
  name: "IGES",
  long: "IGES",
  extensions: ["igs", "iges"],
  mime: "model/iges",
  writes: "5.3",
  versions: [
    versionRow("4.0", "IGES 4.0", 1988, "version flag 6", "part", "no", "two public files (in metres and in inches) read at their own size; a CSG-only file is refused; not compared with another reader"),
    versionRow("5.1", "IGES 5.1", 1991, "version flag 9", "part", "no", "three public files read: two by OpenCascade, a wireframe one by Rodeo's own reader; not compared with another reader"),
    versionRow("5.2", "IGES 5.2", 1993, "version flag 10", "part", "no", "one public file Rhino wrote reads at its own size (its header's miscounted string made OpenCascade take inches); not compared with another reader"),
    versionRow("5.3", "IGES 5.3", 1996, "version flag 11", "yes", "part", "Inventor 2019's 10 mm cube reads; the files written are read back by OpenCascade only"),
  ],
  /** an IGES file's first line is a Start section line: a line of 80 columns with S in column 73 and sequence 1 */
  detect: (bytes) => /^.{72}S\s*1\s*$/m.test(text(bytes).split(/\r?\n/, 1)[0] ?? ""),
};

export const brepSpec: FormatSpec = {
  id: "brep",
  name: "BREP",
  long: "OpenCascade BREP",
  extensions: ["brep", "brp"],
  mime: "application/octet-stream",
  versions: [
    versionRow("V1", "CASCADE Topology V1", undefined, "CASCADE Topology V1, (c) Matra-Datavision", "yes", "no", "OpenCascade's public sample shapes and FreeCAD's parts: faces meshed by OpenCascade, taken as millimetres; a shape with no faces is refused"),
    versionRow("V2", "CASCADE Topology V2", undefined, "CASCADE Topology V2", "untested", "no", "the same reader (adds triangulation normals); no public file written by OpenCascade found"),
    versionRow("V3", "CASCADE Topology V3", undefined, "CASCADE Topology V3", "yes", "no", "public test shapes (a box, a cone, a torus) read"),
    versionRow("binary", "BinTools binary BREP", undefined, "Open CASCADE Topology V1 (binary)", "no", "no", "refused: write it as text BREP or export STEP"),
  ],
  /** a text BREP starts with its CASCADE Topology line (the binary one is refused, so it is not told here) */
  detect: (bytes) => /^\s*(?:DBRep_DrawableShape\s+)?CASCADE Topology V\d+/.test(text(bytes)),
};
