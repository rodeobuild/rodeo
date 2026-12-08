// What IFC (Industry Foundation Classes, buildingSMART's BIM schema, written as STEP text, IFC-XML or IFC-JSON) is, without its reader:
// its extensions, its versions with how far this package reads and writes each, and how its files are told apart. Rodeo's format
// table and version ledger (web/src/convert/formats.ts, versions.ts) take it from here.

import { head, versionRow, type FormatSpec } from "@rodeo.build/format";

/** Whether a file's first text is IFC-SPF (STEP Part 21) naming an IFC schema in its header: FILE_SCHEMA('IFC…'). */
export function isIfcStepText(start: string): boolean {
  return /FILE_SCHEMA\s*\(\s*\(\s*'IFC/i.test(start.slice(0, 4096));
}

export const ifcSpec: FormatSpec = {
  id: "ifc",
  name: "IFC",
  long: "IFC (BIM)",
  extensions: ["ifc"],
  mime: "application/x-step",
  writes: "4",
  versions: [
    versionRow("1.5.1", "IFC 1.5.1", 1998, "IFC151", "no", "no"),
    versionRow("2.0", "IFC 2.0", 1999, "IFC20", "no", "no"),
    versionRow("2x", "IFC 2x", 2000, "IFC2X_FINAL", "part", "no", "four public files (ArchiCAD 7, ADT 2005 and 2006, Allplan) open; web-ifc warns on two, and no second reader opens 2x to compare"),
    versionRow("2x2", "IFC 2x2", 2003, "IFC2X2_FINAL", "part", "no", "five public files open (Revit 9, the EDM Revit 17 exporter, ArchiCAD 8.10 and 10, Allplan), read through IFC 2x3 with the header renamed; 2x2-only entities are not read and IFC-JSON and IFC-XML 2x2 are still refused"),
    versionRow("2x3", "IFC 2x3 TC1", 2007, "IFC2X3", "yes", "yes", "meshes go as face-based surface models, which this schema has"),
    versionRow("4rc4", "IFC 4 RC4 (a draft of IFC 4)", 2012, "IFC4RC4", "part", "no", "one public file (IFC Engine DLL 1.03 beta) read as IFC 4 with a note: web-ifc has no draft schema"),
    versionRow("4", "IFC 4 ADD2 TC1", 2017, "IFC4", "yes", "yes", "textures read (in the file, or beside it in an IFC-ZIP) and written as pictures in the file"),
    versionRow("4x1", "IFC 4.1", 2018, "IFC4X1", "part", "no", "withdrawn; 6 public files read through web-ifc; alignments aren't meshed"),
    versionRow("4x2", "IFC 4.2", 2019, "IFC4X2", "part", "no", "withdrawn; 5 of 6 public files read through web-ifc; one web-ifc refuses"),
    versionRow("4x3", "IFC 4.3 ADD2", 2024, "IFC4X3_ADD2", "yes", "yes", "bridges and roads read; alignments and TIN terrain aren't meshed; textures read and written as in IFC 4"),
  ],
  detect: (bytes) => isIfcStepText(head(bytes, 4096)),
};
