// The version ledger: every version of every file format Rodeo reads or writes, or means to, and
// how far each is supported. It is the one source for the versions an export offers (the editor's
// version picker, the command line's --as), and for docs/VERSIONS.md, which scripts/versions.ts
// writes from it. To add support for a version: make the reader or writer handle it, add a check,
// then change its row here and run `npx tsx scripts/versions.ts write`. No DOM.

import { VWX_EXPORT_YEARS } from "../core/yearExport.ts";

/**
 * How far a version is supported in one direction:
 *   yes       it works, and was checked with a real file of that version (reading) or by a reader
 *             that is not Rodeo's own (writing)
 *   part      it works with known gaps, or was checked only against Rodeo's own reader
 *   untested  it should work as its neighbours do, but no file of that version has been tried
 *   no        not supported yet
 */
export type Support = "yes" | "part" | "untested" | "no";

/** One version of a format. */
export interface VersionRow {
  /** what --as takes and the picker stores: "2000", "ap214", "2x3"; unique within its format */
  readonly id: string;
  /** as people call it: "AutoCAD 2000 to 2002" */
  readonly name: string;
  /** what the file itself says, where a reader can tell: "AC1015", "IFC2X3", "7400" */
  readonly marker?: string;
  /** the year it came out */
  readonly year?: number;
  readonly read: Support;
  readonly write: Support;
  /** what is missing, or how it was checked; a plain sentence without a full stop */
  readonly note?: string;
}

/** A format and its versions, oldest first. */
export interface FormatVersions {
  /** the converter's format id (formats.ts) where it has one, else the format's usual extension */
  readonly format: string;
  /** "AutoCAD DWG" */
  readonly name: string;
  /** file extensions, without the dot */
  readonly extensions: readonly string[];
  /** which table of the ledger it is listed in */
  readonly group: "app" | "exchange" | "model" | "page";
  /** the id written when no version is asked for; absent when Rodeo doesn't write the format */
  readonly writes?: string;
  /** how to check a file of this format without the program that owns it */
  readonly check?: string;
  readonly versions: readonly VersionRow[];
}

const row = (id: string, name: string, year: number | undefined, marker: string | undefined, read: Support, write: Support, note?: string): VersionRow => ({
  id,
  name,
  ...(year === undefined ? {} : { year }),
  ...(marker === undefined ? {} : { marker }),
  read,
  write,
  ...(note === undefined ? {} : { note }),
});

/** What every Vectorworks year Rodeo writes is checked by, and not checked by. */
const VW_WRITTEN = "matches Vectorworks' own save for this year record for record, but for walls, which keep the newer layout (the export says so); materials take the older layout by a rule checked on one material; not yet opened in Vectorworks itself";

/** A Vectorworks year from 2018 on: written when yearExport.ts writes it. */
const vw = (year: number, released: number, marker: string, read: Support, note?: string): VersionRow => {
  const written = VWX_EXPORT_YEARS.includes(year);
  return row(String(year), `Vectorworks ${year}`, released, marker, read, written ? "part" : "no", written ? VW_WRITTEN : note);
};

/** Vectorworks by year: the file-format number an exported file carries ("VectorWorks 228") where one has been seen. */
const VWX: readonly VersionRow[] = [
  row("minicad7", "MiniCAD 7 (.mcd)", 1997, "PRONOM 2082, then 0", "part", "no", "the 2082 signature and the record stream are read (mcd.ts): each layer at its scale, lines, rectangles, ovals, polygons, texts, symbol definitions placed by their instances; arcs, polylines, rounded-rectangle radii and text sizes are not read"),
  row("8", "VectorWorks 8 (.mcd)", 1999, undefined, "no", "no"),
  row("9", "VectorWorks 9 (.mcd)", 2001, undefined, "no", "no"),
  row("10", "VectorWorks 10 (.mcd)", 2002, undefined, "no", "no"),
  row("11", "VectorWorks 11 (.mcd)", 2004, undefined, "no", "no"),
  row("12", "VectorWorks 12 and 12.5 (.mcd)", 2005, undefined, "no", "no"),
  row("2008", "Vectorworks 2008", 2007, "VW13", "no", "no", "the first .vwx"),
  row("2009", "Vectorworks 2009", 2008, "VW14", "no", "no"),
  row("2010", "Vectorworks 2010", 2009, "VW15", "no", "no"),
  row("2011", "Vectorworks 2011", 2010, "VW16", "no", "no"),
  row("2012", "Vectorworks 2012", 2011, "VW17", "no", "no"),
  row("2013", "Vectorworks 2013", 2012, "VW18, format 175", "part", "no", "2D only; one file measured"),
  row("2014", "Vectorworks 2014", 2013, "VW19", "untested", "no", "no file seen; opens if it reads as 2013's or 2016's layout"),
  row("2015", "Vectorworks 2015", 2014, "VW20", "untested", "no", "no file seen"),
  row("2016", "Vectorworks 2016", 2015, "VW21, format 186", "part", "no", "2D, extrudes and sweeps"),
  row("2017", "Vectorworks 2017", 2016, "VW22, format 191", "part", "no", "reads; record data, images, worksheets and textures are left out"),
  vw(2018, 2017, "VW23, format 195", "yes", "public files Vectorworks exported for 2018 read; three files saved by 2018 (VW23.0.2) read as well, 2026-12-08"),
  vw(2019, 2018, "VW24, format 199", "yes", "a public file saved by Vectorworks 2019 reads"),
  vw(2020, 2019, "VW25", "untested", "no file seen"),
  vw(2021, 2020, "VW26, format 210", "yes", "a public file saved by Vectorworks 2021 reads"),
  vw(2022, 2021, "VW27, format 214", "yes"),
  vw(2023, 2022, "VW28, format 217", "yes"),
  vw(2024, 2023, "VW29, format 220", "yes"),
  vw(2025, 2024, "VW30, format 223", "yes"),
  vw(2026, 2025, "VW31, format 228", "yes"),
  vw(2027, 2026, "VW32, format 232", "yes"),
];

/** DWG and DXF share AutoCAD's version codes; `write` is DXF's (Rodeo writes no DWG). */
const acad = (read: (code: string) => Support, write: (id: string) => Support, note: (id: string) => string | undefined = () => undefined): VersionRow[] => {
  const rows: [string, string, number, string][] = [
    ["r1.0", "AutoCAD 1.0", 1982, "MC0.0"],
    ["r1.2", "AutoCAD 1.2", 1983, "AC1.2"],
    ["r1.4", "AutoCAD 1.4", 1983, "AC1.40"],
    ["r2.0", "AutoCAD 2.0", 1984, "AC1.50"],
    ["r2.10", "AutoCAD 2.10", 1985, "AC2.10"],
    ["r2.5", "AutoCAD 2.5", 1986, "AC1002"],
    ["r2.6", "AutoCAD 2.6", 1987, "AC1003"],
    ["r9", "AutoCAD Release 9", 1987, "AC1004"],
    ["r10", "AutoCAD Release 10", 1988, "AC1006"],
    ["r12", "AutoCAD Release 11 and 12", 1990, "AC1009"],
    ["r13", "AutoCAD Release 13", 1994, "AC1012"],
    ["r14", "AutoCAD Release 14", 1997, "AC1014"],
    ["2000", "AutoCAD 2000 to 2002", 1999, "AC1015"],
    ["2004", "AutoCAD 2004 to 2006", 2003, "AC1018"],
    ["2007", "AutoCAD 2007 to 2009", 2006, "AC1021"],
    ["2010", "AutoCAD 2010 to 2012", 2009, "AC1024"],
    ["2013", "AutoCAD 2013 to 2017", 2012, "AC1027"],
    ["2018", "AutoCAD 2018 and newer", 2017, "AC1032"],
  ];
  return rows.map(([id, name, year, marker]) => row(id, name, year, marker, read(marker), write(id), note(id)));
};

/** The DWG versions the reader takes: Release 13 on. Each read its sample files (LibreDWG's test data). */
const DWG_READ = new Set(["AC1012", "AC1014", "AC1015", "AC1018", "AC1021", "AC1024", "AC1027", "AC1032"]);
/** The releases before R13 the reader takes (dwgOld.ts), each checked against LibreDWG's sample files and their DXF twins. */
const DWG_OLD = new Set(["AC1.40", "AC2.10", "AC1002", "AC1003", "AC1004", "AC1006", "AC1009"]);
const DWG_OLD_NOTE: Record<string, string> = {
  "r1.4": "matches its LibreDWG text dump by type, order and coordinates; layers, header variables and one FFFF record not read",
  "r2.10": "matches its DXF twins; REPEAT arrays not expanded, and the 130-byte text style's font not checked",
  "r2.5": "read as 2.6 is; no public file seen, so only a file built in the check",
  "r2.6": "matches its DXF twin; dimensions other than aligned are not read",
  r9: "entities.dwg matches its DXF twin in full (its JUMP record is the second polyline's header); text styles read; dimensions read as 2.6's are; views and most header variables not read",
  r10: "entities.dwg matches its DXF twin in full (its JUMP record is the second polyline's header); text styles read; dimensions read as 2.6's are; views and most header variables not read",
  r12: "matches its DXF twin object for object; text styles read; dimensions read as 2.6's are; views and most header variables not read",
};
/**
 * How the ASCII DXF versions read, by marker (dwg.check.ts, LibreDWG's sample files): from 2.6 on as
 * they should; 2.10's file in part; 1.4's file isn't in group codes; 2.0 and 2.5 have no file to try.
 * The reader never looks at the marker: a file of any release is read by the same rules.
 */
const DXF_READ: Record<string, Support> = { "AC1.50": "untested", "AC2.10": "part", AC1002: "untested", AC1003: "yes", AC1004: "yes", AC1006: "yes", AC1009: "yes", AC1012: "yes", AC1014: "yes", AC1015: "yes", AC1018: "yes", AC1021: "yes", AC1024: "yes", AC1027: "yes", AC1032: "yes" };
/** What a DXF version's note says. */
const DXF_NOTE: Record<string, string> = {
  "r1.4": "the one file tried isn't in group codes, the layout every later DXF has",
  "r2.0": "no file seen",
  "r2.10": "its REPEAT arrays come in as their first item",
  "r2.5": "no file seen",
  r12: "text beyond ASCII is written as UTF-8, which Release 12 readers show wrongly",
};
/** The DXF versions written, each audited by ezdxf (dxf.ts DXF_VERSIONS). */
const DXF_WRITE = new Set(["2000", "2004", "2007", "2010", "2013", "2018"]);

const REVIT: readonly VersionRow[] = [
  row("2010", "Revit 2010", 2009, undefined, "part", "no", "thirteen public 2010 projects from an Autodesk content set open: walls, and the other elements as see-through boxes; one holding only details opens empty"),
  row("2011", "Revit 2011", 2010, undefined, "part", "no", "one public 2011 project opens: 315 elements, all see-through boxes; 2011 families show their release only"),
  row("2012", "Revit 2012", 2011, undefined, "part", "no", "two public 2012 projects open, their elements as see-through boxes; 2012 families show their categories and types"),
  row("2013", "Revit 2013", 2012, undefined, "no", "no", "no 2013 project is public; 2013 families show their category and types"),
  row("2014", "Revit 2014", 2013, undefined, "part", "no", "Autodesk's public 2014 sample projects open: 811 and 249 objects, 351 of the first drawn as see-through boxes"),
  ...[2015, 2016, 2017, 2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025, 2026, 2027].map((y) => row(String(y), `Revit ${y}`, y - 1, undefined, "yes", "no")),
];

const ARCHICAD: readonly VersionRow[] = [
  ...[8, 9, 10, 11, 12, 13, 14, 15, 16].map((v) => row(String(v), `Archicad ${v}`, 1994 + v, undefined, "no", "no")),
  ...[17, 18, 19, 20].map((v) => row(String(v), `Archicad ${v}`, 1996 + v, undefined, "untested", "no")),
  row("21", "Archicad 21", 2017, undefined, "part", "no", "one public file tried: its stories, layers, walls, slabs, columns, objects (33 placed with their library parts, and its 20 stair treads and risers placed as a flight, though not drawn) and two doors come in; its two doors' width and height agree with their own parameters (0.9 and 2.1 m); its four curtain walls come in with their frames, panels and segments (2026-12-08: 92 of the file's 104 frames belong to them, and their boxes lie on the walls' reference lines), drawn as frames and glass; its mesh, roofs and windows are not read yet, its stair is not drawn, and its parameter lists now read with their own layout"),
  ...[22, 23, 24].map((v) => row(String(v), `Archicad ${v}`, 1996 + v, undefined, "untested", "no")),
  row("25", "Archicad 25", 2021, undefined, "yes", "no"),
  row("26", "Archicad 26", 2022, undefined, "yes", "no", "two public projects saved by 26 open whole (the walls, slabs, doors and windows, texts, dimensions, lines and polylines of the DEMO project of Packt's Archicad book); they hold no arcs, splines or fills, which are read as 26's lines are"),
  row("27", "Archicad 27", 2023, undefined, "yes", "no"),
  row("28", "Archicad 28", 2024, undefined, "yes", "no", "Graphisoft Japan's public 28 sample opens whole: every wall, slab, roof, beam, column, stair, railing and zone"),
  row("29", "Archicad 29", 2025, undefined, "yes", "no"),
  row("30", "Archicad 30", 2026, undefined, "part", "no", "Graphisoft's Austrian and German demo projects read whole under Node (the Austrian one: 256 walls, 93 slabs, 58 roofs, 12 meshes, 45 morphs). Their walls keep no footprint of their own: 73 Austrian walls keep it in a separate object, which is read; the others are drawn from their reference lines. Both close the test browser's page while opening, as the 301 MB Japanese 28 sample does"),
];

/** SketchUp from 2021 on: one zip format, whose model revision (in the header and meta/meta.dat) is what a SketchUp checks; SketchUp 2027 opens revisions up to 18 and refuses higher ones (github.com/hew3d/skpwright) */
const SKETCHUP: readonly VersionRow[] = [
  ...([3, 4, 5] as const).map((v) => row(String(v), `SketchUp ${v}`, [2003, 2004, 2005][v - 3], `{${v}.0.x}`, "part", "no", "openskp's own test file reads; a box SketchUp saved in it comes in empty")),
  ...([6, 7, 8] as const).map((v) => row(String(v), `SketchUp ${v}`, [2007, 2008, 2010][v - 6], `{${v}.0.x}`, "yes", "no")),
  ...[2013, 2014, 2015, 2016].map((y) => row(String(y), `SketchUp ${y}`, y, `{${y - 2000}.0.x}`, "yes", "no")),
  row("2017", "SketchUp 2017", 2016, "{17.0.x}", "yes", "part", "written unless another version is asked for: the format of SketchUp 2013 to 2020, which SketchUp 2017 and newer open; checked with Rodeo's reader, not yet in SketchUp"),
  ...[2018, 2019, 2020].map((y) => row(String(y), `SketchUp ${y}`, y - 1, `{${y - 2000}.0.x}`, "yes", "no")),
  row("2021", "SketchUp 2021", 2020, "{21.x.x}, model revision 8 to 11", "yes", "no", "a zip container from this version on; SketchUp's own test files (github.com/SketchUp/testup-2) read"),
  row("2022", "SketchUp 2022", 2021, "{22.x.x}, model revision 13", "part", "no", "one public file read (SketchUp's testup-2 skp-vff-soft-block.skp, {22.0.0}); not compared with SketchUp"),
  row("2023", "SketchUp 2023", 2022, "{23.x.x}", "part", "no", "one public file read (openskp's openskptestcube_1_2023.skp, {23.1.315}); not compared with SketchUp"),
  row("2024", "SketchUp 2024", 2023, "{24.x.x}, model revision 14", "yes", "no"),
  row("2025", "SketchUp 2025", 2024, "{25.x.x}, model revision 17", "yes", "yes", "written as {25.0.571}, revision 17, the revision SketchUp 2026 saves too: skpwright reads back every record and the same faces and edges as Rodeo's reader; not yet opened in SketchUp, and whether SketchUp 2021 to 2024 open it is untested"),
  row("2026", "SketchUp 2026", 2025, "{26.x.x}, model revision 17", "yes", "no"),
  row("2027", "SketchUp 2027", 2026, "{27.x.x}, model revision 18", "yes", "no"),
];

const RHINO: readonly VersionRow[] = [
  row("1", "Rhino 1", 1998, "archive 1", "yes", "no", "openNURBS no longer writes it"),
  row("2", "Rhino 2", 2000, "archive 2", "yes", "yes", "extruded solids go as meshes"),
  row("3", "Rhino 3", 2002, "archive 3", "yes", "yes", "extruded solids go as meshes; 3 files checked (a light bulb, a head, a patch: breps with no render mesh, meshed by OpenCascade), each extent matching its surfaces to the sampling grid"),
  row("4", "Rhino 4", 2007, "archive 4", "yes", "yes", "extruded solids go as meshes"),
  row("5", "Rhino 5", 2012, "archive 50", "yes", "yes", "3 files checked (a disk brake, a teapot, a clip: breps and meshes, the clip in inches), triangles and extents matching what Rodeo drew from the render meshes or OpenCascade's meshing of breps with none; no archive 5 file found"),
  row("6", "Rhino 6", 2018, "archive 60", "yes", "yes"),
  row("7", "Rhino 7", 2020, "archive 70", "yes", "yes", "3 files checked (a Rhino logo of breps, a mesh, a brep and extrusion file), triangles and extents matching the render meshes (OpenCascade meshed one brep face with none)"),
  row("8", "Rhino 8", 2023, "archive 80", "yes", "yes"),
];

const BLENDER: readonly VersionRow[] = [
  row("2.4", "Blender 2.4x", 2005, "BLENDER_v24x", "yes", "no", "a scene's objects are read from its list of bases and their faces from MFace records; a public 2.48 file (4-byte addresses) reads with the objects and faces Blender 4.4 finds in it"),
  row("2.5", "Blender 2.5 to 2.7x", 2011, "BLENDER-v25x to v27x", "yes", "no", "public files from 2.52, 2.56 (big-endian), 2.62, 2.69, 2.71, 2.76, 2.77, 2.78 and 2.79 read with the objects and faces Blender 4.4 finds in them"),
  row("2.8", "Blender 2.8 to 2.9x", 2019, "BLENDER-v28x, v29x", "yes", "no", "files saved by 2.80, 2.82, 2.83, 2.91 and 2.93 read with the objects and faces Blender 4.4 finds in them"),
  row("3", "Blender 3.0 to 3.4", 2021, "BLENDER-v300 to v304", "yes", "no", "zstd-packed from 3.0; public 3.0, 3.2 and 3.3 files read with the objects and faces Blender 4.4 finds in them"),
  row("3.5", "Blender 3.5 and 3.6", 2023, "BLENDER-v305, v306", "yes", "no", "meshes keep their positions and corners as attributes from here; public 3.5 and 3.6 files read with Blender 4.4's counts"),
  row("4", "Blender 4.0 to 4.2", 2023, "BLENDER-v400 to v402", "yes", "no", "public 4.0, 4.1 and 4.2 files read with Blender 4.4's counts and extents"),
  row("4.3", "Blender 4.3", 2024, "BLENDER-v403", "yes", "no", "two public files and the brushes Blender 4.4 ships read with the objects and faces Blender finds in them"),
  row("4.4", "Blender 4.4", 2025, "BLENDER-v404", "yes", "no", "Blender 4.4 saves the check's own files, and they read with its counts"),
  row("4.5", "Blender 4.5", 2025, "BLENDER-v405", "yes", "no", "a public 4.5 file reads with Blender 4.4's counts"),
  row("5", "Blender 5.x", 2025, "BLENDER17-01v05xx", "part", "no", "the longer header, 64-bit addresses and attribute storage are read; public 5.0 to 5.3 files come in with their meshes, not yet compared with Blender 5"),
];

const IFC: readonly VersionRow[] = [
  row("1.5.1", "IFC 1.5.1", 1998, "IFC151", "no", "no"),
  row("2.0", "IFC 2.0", 1999, "IFC20", "no", "no"),
  row("2x", "IFC 2x", 2000, "IFC2X_FINAL", "part", "no", "four public files (ArchiCAD 7, ADT 2005 and 2006, Allplan) open; web-ifc warns on two, and no second reader opens 2x to compare"),
  row("2x2", "IFC 2x2", 2003, "IFC2X2_FINAL", "part", "no", "five public files open (Revit 9, the EDM Revit 17 exporter, ArchiCAD 8.10 and 10, Allplan), read through IFC 2x3 with the header renamed; 2x2-only entities are not read and IFC-JSON and IFC-XML 2x2 are still refused"),
  row("2x3", "IFC 2x3 TC1", 2007, "IFC2X3", "yes", "yes", "meshes go as face-based surface models, which this schema has"),
  row("4rc4", "IFC 4 RC4 (a draft of IFC 4)", 2012, "IFC4RC4", "part", "no", "one public file (IFC Engine DLL 1.03 beta) read as IFC 4 with a note: web-ifc has no draft schema"),
  row("4", "IFC 4 ADD2 TC1", 2017, "IFC4", "yes", "yes", "textures read (in the file, or beside it in an IFC-ZIP) and written as pictures in the file"),
  row("4x1", "IFC 4.1", 2018, "IFC4X1", "part", "no", "withdrawn; 6 public files read through web-ifc; alignments aren't meshed"),
  row("4x2", "IFC 4.2", 2019, "IFC4X2", "part", "no", "withdrawn; 5 of 6 public files read through web-ifc; one web-ifc refuses"),
  row("4x3", "IFC 4.3 ADD2", 2024, "IFC4X3_ADD2", "yes", "yes", "bridges and roads read; alignments and TIN terrain aren't meshed; textures read and written as in IFC 4"),
];

const STEP: readonly VersionRow[] = [
  row("ap203", "AP203 (configuration controlled design)", 1994, "CONFIG_CONTROL_DESIGN", "yes", "yes", "the CAx-IF's AS1 assembly in AP203 edition 2 reads; written as edition 1, which has no colours or layers, so they are left out"),
  row("ap214", "AP214 (automotive design)", 2001, "AUTOMOTIVE_DESIGN", "yes", "yes", "the CAx-IF's AS1 assembly and an Inventor assembly read"),
  row("ap242", "AP242 edition 1 (managed model-based 3D engineering)", 2014, "AP242_MANAGED_MODEL_BASED_3D_ENGINEERING_MIM_LF", "part", "yes", "Rodeo's own AP242 files read back; the one outside file tried held no shapes"),
];

const IGES: readonly VersionRow[] = [
  row("4.0", "IGES 4.0", 1988, "version flag 6", "part", "no", "two public files (in metres and in inches) read at their own size; a CSG-only file is refused; not compared with another reader"),
  row("5.1", "IGES 5.1", 1991, "version flag 9", "part", "no", "three public files read: two by OpenCascade, a wireframe one by Rodeo's own reader; not compared with another reader"),
  row("5.2", "IGES 5.2", 1993, "version flag 10", "part", "no", "one public file Rhino wrote reads at its own size (its header's miscounted string made OpenCascade take inches); not compared with another reader"),
  row("5.3", "IGES 5.3", 1996, "version flag 11", "yes", "part", "Inventor 2019's 10 mm cube reads; the files written are read back by OpenCascade only"),
];

const FBX: readonly VersionRow[] = [
  row("6.1", "FBX 6.1 (2006 to 2010)", 2006, "6100", "yes", "no", "the mesh sits in its Model; three public files read (binary and text); taken as centimetres, as it names no units"),
  row("7.1", "FBX 7.1 (2011)", 2010, "7100", "yes", "no"),
  row("7.2", "FBX 7.2 (2012)", 2011, "7200", "yes", "yes", "Blender 4.4 imports Rodeo's file with each object where it should be"),
  row("7.3", "FBX 7.3 (2013)", 2012, "7300", "yes", "yes", "as 7.2"),
  row("7.4", "FBX 7.4 (2014 and 2015)", 2013, "7400", "yes", "yes", "as 7.2"),
  row("7.5", "FBX 7.5 (2016 to 2019)", 2015, "7500", "yes", "yes", "64-bit record offsets from this version on; Blender 4.4 imports Rodeo's file"),
  row("7.7", "FBX 7.7 (2020)", 2019, "7700", "yes", "yes", "as 7.2"),
  row("ascii", "ASCII FBX 7.x", undefined, "; FBX 7.x", "yes", "no"),
];

const PDF: readonly VersionRow[] = [
  row("1.3", "PDF 1.3 (Acrobat 4)", 2000, "%PDF-1.3", "untested", "no", "the one public sample is a fragment with no root object, rightly refused; writing it would drop opacity"),
  row("1.4", "PDF 1.4 (Acrobat 5)", 2001, "%PDF-1.4", "yes", "yes", "a page over 200 inches is scaled to fit"),
  row("1.5", "PDF 1.5 (Acrobat 6)", 2003, "%PDF-1.5", "yes", "yes", "a page over 200 inches is scaled to fit"),
  row("1.6", "PDF 1.6 (Acrobat 7)", 2004, "%PDF-1.6", "yes", "yes"),
  row("a-1b", "PDF/A-1b", 2005, "pdfaid:part 1", "untested", "no"),
  row("1.7", "PDF 1.7 (ISO 32000-1)", 2008, "%PDF-1.7", "yes", "yes"),
  row("x-4", "PDF/X-4", 2008, "GTS_PDFXVersion", "untested", "no"),
  row("a-2b", "PDF/A-2b", 2011, "pdfaid:part 2", "untested", "no"),
  row("2.0", "PDF 2.0 (ISO 32000-2)", 2017, "%PDF-2.0", "yes", "no"),
];

const COLLADA: readonly VersionRow[] = [
  row("1.4.0", "Collada 1.4.0", 2006, 'version="1.4.0"', "part", "no", "assimp's three 1.4.0 files read with their own triangle counts; two of them write decimal commas, read as points"),
  row("1.4.1", "Collada 1.4.1", 2006, 'version="1.4.1"', "yes", "part", "SketchUp and Blender read it; names with spaces or symbols break this schema's rule for names"),
  row("1.5.0", "Collada 1.5.0", 2008, 'version="1.5.0"', "part", "yes", "Rodeo's own 1.5.0 files read back; the outside files tried held no scene"),
];

/**
 * Allplan drawing files (.ndw) by their layout: the one the Open BIM Suite's specification describes
 * (pages of 32,760 bytes, 40-byte record headers), and Allplan 2027's (pages of 65,528 bytes, an id in
 * every record header). Which Allplan releases wrote the first isn't known.
 */
const ALLPLAN: readonly VersionRow[] = [
  row("2", "Allplan drawing file, format 2", undefined, "52 02 02 00", "untested", "no", "3D bodies, macros and 2D lines; read as the Open BIM Suite's specification describes, checked only on files built from it"),
  row("2027", "Allplan 2027", 2026, "52 02 03 00", "part", "no", "3D bodies, macros, 2D lines, arcs and texts; hatchings, colours and layouts are left out; checked on Allplan's public 2027 template project (all 448 drawings read, 52 with something to draw)"),
];

/** A format with one version that matters: a single row. */
const single = (id: string, name: string, year: number | undefined, marker: string | undefined, read: Support, write: Support, note?: string): VersionRow[] => [row(id, name, year, marker, read, write, note)];

/** Every format in the ledger, in the order the document lists them. */
export const LEDGER: readonly FormatVersions[] = [
  // programs' own files
  { format: "rodeo", name: "Rodeo file (.rodeo)", extensions: ["rodeo"], group: "app", writes: "1", check: "unzip -t and Python's zipfile test the archive; rodeo.json is plain JSON (docs/RODEO-FORMAT.md)", versions: [row("1", "Rodeo file 1", 2026, '"version": 1', "yes", "yes", "the first version: the drawing and every file it came from, kept as they were")] },
  { format: "vwx", name: "Vectorworks", extensions: ["vwx", "mcd"], group: "app", check: "pair a file with Vectorworks' own save of it for another year (github.com/lkraider/vwx-rosetta) and compare records", versions: VWX },
  { format: "dwg", name: "AutoCAD DWG", extensions: ["dwg"], group: "app", check: "LibreDWG's dwgread, ODA File Converter", versions: acad((code) => (DWG_READ.has(code) ? "yes" : DWG_OLD.has(code) ? "part" : "no"), () => "no", (id) => DWG_OLD_NOTE[id]) },
  { format: "rvt", name: "Revit", extensions: ["rvt", "rfa"], group: "app", versions: REVIT },
  { format: "pln", name: "Archicad", extensions: ["pln", "pla", "tpl"], group: "app", versions: ARCHICAD },
  { format: "skp", name: "SketchUp", extensions: ["skp"], group: "app", writes: "2017", check: "skpwright's verify (github.com/hew3d/skpwright) reads a 2021-on file record by record and writes it back byte for byte; its mesh command lists the faces and edges", versions: SKETCHUP },
  { format: "3dm", name: "Rhino", extensions: ["3dm"], group: "app", writes: "8", check: "rhino3dm (McNeel's openNURBS) writes each version itself, and reads the file back with its archive number", versions: RHINO },
  { format: "blend", name: "Blender", extensions: ["blend"], group: "app", check: "Blender itself, from the command line", versions: BLENDER },
  { format: "sldprt", name: "SolidWorks part", extensions: ["sldprt"], group: "app", versions: single("any", "SolidWorks 2015 and newer", undefined, undefined, "part", "no", "the Parasolid body inside is read; which years is not measured") },
  { format: "ipt", name: "Inventor part", extensions: ["ipt"], group: "app", versions: single("any", "Inventor", undefined, undefined, "part", "no", "which years is not measured") },
  { format: "f3d", name: "Fusion", extensions: ["f3d"], group: "app", versions: single("any", "Fusion 360", undefined, undefined, "part", "no") },
  { format: "prt", name: "NX and Creo parts", extensions: ["prt"], group: "app", versions: single("any", "NX, Creo", undefined, undefined, "part", "no", "which releases is not measured") },
  { format: "fcstd", name: "FreeCAD", extensions: ["fcstd"], group: "app", versions: single("any", "FreeCAD 0.19 to 1.1", undefined, undefined, "part", "no", "read by Rodeo's own reader (fcstd.ts) as FreeCAD shows it: visible objects, their labels, colours, transparency and groups; FreeCAD 1.0's appearances; assemblies posed by their links; schema 4 on FreeCAD's own examples from 0.19 to 1.1. Links to other files, sketches and drawing pages are not drawn") },
  { format: "dgn", name: "MicroStation", extensions: ["dgn"], group: "app", versions: [row("v7", "MicroStation V7", 1987, undefined, "part", "no", "2D and 3D linework, shapes and text; GDAL's sample files and built files"), row("v8", "MicroStation V8 2004 Edition", 2004, "revision 5 (Dgn~H byte 280)", "part", "no", "read through cadkit-wasm 0.5.6 and the DXF reader: levels, colours, line styles, text and cells in plan; 3D elements flat, level colours not kept; public files at revision 5 from MicroStation 8.1 and Teigha DGN, none checked against MicroStation"), row("v8xm", "MicroStation V8 XM Edition", 2006, "revision 9", "part", "no", "as V8 2004; one public file (MicroStation 8.9.3)"), row("v8i", "MicroStation V8i", 2008, "revisions 102 to 104", "part", "no", "as V8 2004; five public files (MicroStation 8.11.5 to 8.11.9), sheets sized by their limits"), row("connect", "MicroStation CONNECT Edition", 2015, "revision 202", "part", "no", "as V8 2004; four public files (MicroStation 10.17, OpenBridge and OpenRoads 10.12)")] },
  { format: "max", name: "3ds Max", extensions: ["max"], group: "app", versions: [
    row("9", "3ds Max 9", 2006, "3ds max Version: 9.0 in the document summary", "part", "no", "one public file read: its Line splines as polylines through their knots, placed by their nodes; Plane primitives, Bevel and Extrude left out and counted"),
    row("2012", "3ds Max 2012", 2011, "3ds Max Version: 14.00", "part", "no", "one public file read: a Text spline's outline; its Bevel left out and counted"),
    row("2013", "3ds Max 2013 to 2021", 2012, "Version 15.00 to 23.00", "untested", "no", "no public file of these years tried"),
    row("2022", "3ds Max 2022", 2021, "3ds Max Version: 24.00", "part", "no", "one public file read: 43 Editable Poly objects placed by their Position/Rotation/Scale controllers, matching the author's render; Physical materials, modifiers, lights and cameras left out"),
    row("2023", "3ds Max 2023 and newer", 2022, "Version 25.00 and up", "untested", "no", "no public file tried"),
  ] },
  { format: "catpart", name: "CATIA", extensions: ["catpart", "catproduct", "model"], group: "app", versions: [row("v4", "CATIA V4 (.model)", 1993, undefined, "no", "no"), row("v5", "CATIA V5", 1998, "V5_CFV2", "part", "no", "a .CATPart is read through cadmpeg at its level 3: 14 public NIST parts, 11 saved by V5-6R2019 (release 29) and 3 by V5-6R2021 (release 31); one R2019 part comes in with 4 triangles and 693 warnings; .CATProduct assemblies are not read"), row("v6", "CATIA V6 and 3DEXPERIENCE", 2008, undefined, "no", "no")] },
  { format: "par", name: "Solid Edge", extensions: ["par", "asm", "psm"], group: "app", versions: [
    row("ST5", "Solid Edge ST5", 2013, "DocVersion2 release 105, Parasolid 25 partition (PARASOLID/STREAM0.P_B)", "part", "no", "one public part (Heart Ring, CC0) read through cadmpeg at its level 2, to its 25.5 mm size; other ST releases not tried; assemblies (.asm) are refused"),
    row("2025", "Solid Edge 2025", 2025, "DocVersion2 release 225, Parasolid 37 partition (PARASOLID/STREAM0.P_B)", "part", "no", "nine public files (MIT): the six parts and two sheet metal parts read through cadmpeg at its level 2; the assembly is refused"),
    row("2026", "Solid Edge 2026", 2026, "DocVersion2 release 226, Parasolid 38 transmit file (PARASOLID/STREAM0.X_B)", "part", "no", "29 public parts, one author's exercises: cadmpeg reads no solid from their transmit stream, so Rodeo's own Parasolid mesher meshes it (shape only, no colours or names); assemblies (.asm) are refused"),
  ] },
  { format: "alibre", name: "Alibre Design", extensions: ["ad_prt", "ad_smp", "ad_asm"], group: "app", versions: single("28", "Alibre Design 28", undefined, undefined, "part", "no", "the 18 public 28.1.1 parts and sheet-metal parts read through cadmpeg, at its level 4; assemblies (.AD_ASM) are refused; other releases not tried") },
  { format: "ironcad", name: "IronCAD", extensions: ["ics"], group: "app", versions: single("2025", "IronCAD 2025", 2025, undefined, "part", "no", "the 11 public 2025 PU1 SP2 files read through cadmpeg (parts and assemblies, Parasolid and ACIS bodies), at its level 3; other releases not tried") },
  { format: "edrawings", name: "eDrawings", extensions: ["eprt", "easm", "edrw"], group: "app", versions: single("any", "eDrawings", undefined, undefined, "untested", "no", "parts (.eprt) are read through cadmpeg, but no public file has been tried; assemblies and drawings are not read") },
  { format: "pvz", name: "Creo View", extensions: ["pvz"], group: "app", versions: single("any", "Creo View", undefined, undefined, "untested", "no", "read through cadmpeg, but no public file has been tried") },
  { format: "ndw", name: "Allplan", extensions: ["ndw"], group: "app", check: "the Open BIM Suite's Allplan reader (OpenAEC Foundation), which Rodeo's is ported from", versions: ALLPLAN },
  { format: "plan", name: "Chief Architect", extensions: ["plan"], group: "app", versions: [
    row("x7", "Chief Architect X7", 2015, "save 2347 at bytes 2 and 3 (0x092B), PNG preview at byte 10", "no", "no", "refused by name with its version (import/planSniff.ts); the model is not read; header read from the Chic Cottage sample"),
    row("x14", "Chief Architect X14", 2022, "save 3418 at bytes 2 and 3 (0x0D5A), PNG preview at byte 10", "no", "no", "refused by name with its version; the model is not read; header read from the Gardener House sample"),
    row("x17", "Chief Architect X17", 2025, "save 3967 at bytes 2 and 3 (0x0F7F), PNG preview at byte 40", "no", "no", "refused by name with its version; the model is not read; header read from the Backcountry sample, and from the Austin and Tucson samples"),
  ] },
  { format: "nwd", name: "Navisworks", extensions: ["nwd", "nwc", "nwf"], group: "app", versions: single("any", "Navisworks", undefined, "#LcUStream header, navisworks 448 (lichunk-008)", "part", "no", "NWC and NWD geometry (triangle strips), the model tree as groups and names, colours and property tabs as records; Revit-made files in feet, others taken as metres; polylines, points, text and parametric records left out and counted; a .nwf is refused with the models it names. Two public Revit NWC files (842,079 and 2,437,670 triangles) read") },
  { format: "3dtiles", name: "3D Tiles", extensions: ["b3dm", "i3dm", "pnts", "cmpt"], group: "model", versions: [
    row("1.0", "3D Tiles 1.0", 2019, "b3dm, i3dm, pnts and cmpt tiles (version 1) under a tileset.json with asset.version 1.0", "part", "no", "Cesium's public sample tilesets: batched models, instanced models (one copy per instance), point clouds and composites, placed by each tile's transform and turned from earth-centred to east-north-up; Draco-compressed glTF, batch tables and point colours are not read"),
    row("1.1", "3D Tiles 1.1", 2022, "glTF (.glb) content under a tileset.json with asset.version 1.1", "part", "no", "Cesium's public 1.1 samples: glTF content and multiple contents read; implicit tiling and metadata are not"),
  ] },
  { format: "i3s", name: "I3S scene layer package", extensions: ["slpk"], group: "model", versions: [
    row("1.6", "I3S 1.6", undefined, "store.version 1.6, per-node index documents", "part", "no", "a public integrated mesh (WGS 84) reads as triangles in a local east-north-up frame; textures are not applied"),
    row("1.7", "I3S 1.7", undefined, "store.version 1.7, node pages and geometryDefinitions", "part", "no", "a public 3D object layer (1,041,800 triangles) reads from its uncompressed buffers; Draco buffers and textures are not read"),
    row("1.8", "I3S 1.8", undefined, "store.version 1.8", "part", "no", "a public Web Mercator layer reads, scaled to true metres; leaves stored only as Draco are counted and left out"),
    row("1.9+", "I3S 1.9 and 1.10", undefined, "store.version 1.9 or 1.10", "untested", "no", "no public file read yet"),
    row("2.0", "I3S 2.0 point cloud", undefined, "layerType PointCloud, lepcc-xyz", "no", "no", "LEPCC-compressed points are not decoded: refused"),
  ] },
  { format: "abc", name: "Alembic", extensions: ["abc"], group: "model", versions: [
    row("HDF5", "Alembic 1.0 to 1.1 (HDF5)", 2011, "\\x89HDF magic", "no", "no", "refused: re-export with any Alembic 1.5 or later exporter (Ogawa), then import that"),
    row("Ogawa", "Alembic 1.5 on (Ogawa)", 2013, "Ogawa magic", "part", "no", "public test archives: polygon meshes and subdivision cages placed by their transforms, at the first frame; points, curves, cameras, face sets and materials are counted; UVs, normals and colours are not read"),
  ] },
  { format: "off", name: "OFF", extensions: ["off"], group: "model", versions: [
    row("OFF", "OFF, COFF, NOFF, STOFF, 4OFF", undefined, "OFF header word, with C, N, ST or 4 before it", "yes", "no", "positions and faces (concave ones too), face colours; normals and texture coordinates are passed over; public test files read"),
    row("nOFF", "n-dimensional OFF", undefined, "nOFF header word", "no", "no", "refused: only three-dimensional OFF is read"),
  ] },
  { format: "ac", name: "AC3D", extensions: ["ac", "acc"], group: "model", versions: [
    row("AC3Db", "AC3D (AC3Db)", undefined, "AC3Db", "yes", "no", "objects with their placing, surfaces with their materials' colours and transparency, and textures beside the file; lines and lights are counted; UTF-8 and UTF-16 files too; assimp's public test files read"),
    row("AC3Dc+", "AC3D (AC3Dc and later)", undefined, "AC3Dc, AC3Dd …", "no", "no", "refused naming the version; no public file to test on"),
  ] },
  { format: "x", name: "DirectX", extensions: ["x"], group: "model", versions: [
    row("0302", "DirectX .x 0302", undefined, "xof 0302txt / bin", "part", "no", "text and binary: frames with their matrices, meshes, material colours and textures beside the file; animation and skinning are counted; compressed files (tzip, bzip) are refused"),
    row("0303", "DirectX .x 0303", undefined, "xof 0303txt / bin", "part", "no", "as 0302; assimp's public test files read"),
  ] },
  { format: "ms3d", name: "MilkShape 3D", extensions: ["ms3d"], group: "model", versions: [
    row("3", "MilkShape 3D version 3", undefined, "MS3D000000, version 3", "untested", "no", "read by the version 4 layout; no public file to test on"),
    row("4", "MilkShape 3D version 4", undefined, "MS3D000000, version 4", "yes", "no", "groups with their materials' colours, transparency and textures beside the file; joints and animation are counted; public test models read"),
  ] },
  { format: "vox", name: "MagicaVoxel", extensions: ["vox"], group: "model", versions: [
    row("150", "MagicaVoxel 0.98 to 0.99.6", undefined, "VOX then int32 150", "yes", "no", "models with their palette colours, placed by the scene graph when there is one; hidden objects and layers left out; materials other than diffuse drawn as their colours; public models read"),
    row("200", "MagicaVoxel 0.99.7 on", undefined, "VOX then int32 200", "yes", "no", "as 150; a public 200 file reads"),
  ] },
  { format: "lwo", name: "LightWave 3D", extensions: ["lwo"], group: "model", versions: [
    row("LWOB", "LightWave 5.6 and earlier", undefined, "FORM … LWOB", "part", "no", "public test objects: points, faces and surfaces' colours; detail polygons and textures are not read"),
    row("LWO2", "LightWave 6 to 2015", 2000, "FORM … LWO2", "part", "no", "public test objects: layers, faces (concave ones too), surfaces' colours and transparency, and UV-mapped pictures beside the file; subdivision patches come in as their cage; projected pictures, vertex colours and normals are not read"),
    row("LWO3", "LightWave 2015 on", 2015, "FORM … LWO3", "untested", "no", "read by the LWO2 rules with a warning; no public file to test on"),
  ] },
  { format: "houdini", name: "Houdini", extensions: ["geo", "bgeo"], group: "model", versions: [
    row("12", "Houdini 12 and older", undefined, "PGEOMETRY or Bgeo", "no", "no", "the classic form: refused, save from Houdini 13 or later"),
    row("13.0", "Houdini 13.0", undefined, "fileversion 13.0.x", "part", "no", "public text and binary pairs: points, run and Poly polygons, primitive groups, material names and Cd colours; open polygons as 3D polylines; volumes and packed primitives counted"),
    row("14.0", "Houdini 14.0", undefined, "fileversion 14.0.x", "part", "no", "as 13.0"),
    row("15.0", "Houdini 15.0", undefined, "fileversion 15.0.x", "part", "no", "as 13.0"),
    row("15.5", "Houdini 15.5", undefined, "fileversion 15.5.x", "part", "no", "as 13.0"),
    row("16.0", "Houdini 16.0", undefined, "fileversion 16.0.x", "part", "no", "Polygon_run, short token names and paged points in binary"),
    row("16.5", "Houdini 16.5", undefined, "fileversion 16.5.x", "part", "no", "as 16.0"),
    row("17.5", "Houdini 17.5 and 18.0", undefined, "fileversion 17.5.x, 18.0.x", "part", "no", "public text files; no binary file to test"),
    row("19.0", "Houdini 19.0 and 19.5", undefined, "fileversion 19.x", "part", "no", "public text files; no binary file to test"),
    row("20.0", "Houdini 20 to 21", undefined, "fileversion 20.x, 21.x", "untested", "no", "no public file with a licence found"),
    row("22.0", "Houdini 22.0", undefined, "fileversion 22.0.x", "part", "no", "public text files; dictionary and string-array attributes are not read"),
    row("sc", "Blosc-compressed (.bgeo.sc)", undefined, ".sc", "no", "no", "refused: save as .bgeo or .bgeo.gz"),
  ] },
  { format: "rvm", name: "AVEVA RVM", extensions: ["rvm"], group: "model", versions: [
    row("1", "RVM 1", undefined, "HEAD version 1", "untested", "no", "read by the version 2 layout; no public file"),
    row("2", "RVM 2 (PDMS, E3D, Review)", undefined, "HEAD version 2", "part", "no", "Equinor's two public Huldra files: groups, boxes, pyramids, tori, cylinders, dishes, facet groups (holes too) and lines; a .att beside it gives attributes; colours from rvmparser's material table, not checked against AVEVA's"),
    row("3", "CNTB version 3 and up", undefined, "CNTB version 3", "untested", "no", "a group's transparency byte; no public file"),
    row("text", "Text RVM (Aspose.3D writer)", undefined, "HEAD then text lines", "no", "no", "refused, saying it is a text RVM"),
  ] },
  { format: "sh3d", name: "Sweet Home 3D", extensions: ["sh3d"], group: "app", versions: [
    row("pre-5.3", "Sweet Home 3D before 5.3", undefined, "no Home.xml entry (only the serialized Home)", "no", "no", "refused: open it in a current Sweet Home 3D, save it, then import that"),
    row("5300", "Sweet Home 3D 5.3 to 6.x", 2016, "<home version='5300'> in Home.xml", "part", "no", "six public example homes: walls, rooms with their floors and ceilings, levels, and furniture, doors, windows and lights with their models; dimensions, labels and polylines are counted"),
    row("7400", "Sweet Home 3D 7.x", undefined, "<home version='7400'> in Home.xml", "part", "no", "six public gallery homes: as 5.3, plus pieces' pitch, roll and colours; baseboards are counted"),
  ] },
  { format: "tekla", name: "Tekla Structures", extensions: ["db1"], group: "app", versions: [
    row("7.82", "Tekla Structures 19", 2013, "internal format 7.82 in the database header", "no", "no", "two public models: the container and its tables walk, but no 7.82 schema is known, so the model is refused naming its format (Tekla also saves IFC, which is read)"),
    row("8.95", "Tekla Structures 2020", 2020, "internal format 8.95 in the database header", "part", "no", "one public steel model of 152 parts: beams, columns, braces, angles, channels and tubes swept from their frames with exact standard sections and their start and end offsets, and contour plates at their thickness; concrete, bolts, welds and reinforcement are counted; sections with no table (cold-formed channels) are close, not exact"),
    row("other", "Other Tekla releases", undefined, "other internal formats", "untested", "no", "refused naming their internal format until a public model of that release is read"),
  ] },
  { format: "c4d", name: "Cinema 4D", extensions: ["c4d"], group: "app", versions: [
    row("R12", "Cinema 4D R12", 2010, "QC4DC4D6, release 12xxx, level byte 01", "part", "no", "public SDK scenes: polygon objects, and cubes, spheres, cylinders, cones, tori and planes built from their settings"),
    row("R13–R19", "Cinema 4D R13 to R19", 2011, "release 13xxx to 19xxx, level byte 02", "part", "no", "as R12; some R13 and R14 scenes hold array types not decoded yet and are refused naming their release"),
    row("R20–R26", "Cinema 4D R20 to R26 and S22 to S26", 2018, "release 20xxx to 26xxx", "part", "no", "as R12; one R23 scene is refused on an array type not decoded yet"),
    row("2023+", "Cinema 4D 2023 to 2026", 2022, "release year × 1000 + build (2026201)", "part", "no", "a public 2026 scene's polygon objects read (1,536 triangles); 2025 primitives read"),
  ] },
  { format: "maya", name: "Maya", extensions: ["ma", "mb"], group: "app", versions: [
    row("ma", "Maya ASCII (.ma)", undefined, "//Maya ASCII <year> scene", "part", "no", "public files from Maya 2009, 2012, 2015 to 2019 and 2022 to 2024 read: meshes kept as data, polyCube, polySphere, polyCylinder, polyCone, polyPlane and polyTorus with their tweaks, transforms with pivots, rotate order and instances, shading-group colours; meshes made by other modelling history, NURBS, deformers and textures left out and counted"),
    row("mb4", "Maya binary, 32-bit (FOR4, to 2013)", undefined, "FOR4 group of form Maya", "part", "no", "one public Maya 8.0 file read (a polyCube): the same scene model as .ma"),
    row("mb8", "Maya binary, 64-bit (FOR8, 2014 on)", 2014, "FOR8 group of form Maya", "untested", "no", "read on a file the check builds; no public 2014 or later binary file found"),
  ] },
  // exchange formats
  { format: "dxf", name: "AutoCAD DXF", extensions: ["dxf"], group: "exchange", writes: "r12", check: "ezdxf's audit, LibreDWG, GDAL's ogrinfo", versions: [
      ...acad((code) => DXF_READ[code] ?? "no", (id) => (DXF_WRITE.has(id) ? "yes" : id === "r12" ? "part" : "no"), (id) => DXF_NOTE[id]),
      row("binary", "Binary DXF (Release 10 on)", undefined, "AutoCAD Binary DXF", "yes", "no", "read as its ASCII twin reads; Rodeo writes ASCII"),
    ],
  },
  { format: "ifc", name: "IFC", extensions: ["ifc"], group: "exchange", writes: "4", check: "IfcOpenShell's validate; the buildingSMART validation service", versions: IFC },
  { format: "step", name: "STEP", extensions: ["stp", "step"], group: "exchange", writes: "ap214", check: "OpenCascade reads it back (occt-import-js, and the OCP Python package), and each entity is checked against the schema's EXPRESS", versions: STEP },
  { format: "brep", name: "OpenCascade BREP", extensions: ["brep", "brp"], group: "exchange", versions: [
    row("V1", "CASCADE Topology V1", undefined, "CASCADE Topology V1, (c) Matra-Datavision", "yes", "no", "OpenCascade's public sample shapes and FreeCAD's parts: faces meshed by OpenCascade, taken as millimetres; a shape with no faces is refused"),
    row("V2", "CASCADE Topology V2", undefined, "CASCADE Topology V2", "untested", "no", "the same reader (adds triangulation normals); no public file written by OpenCascade found"),
    row("V3", "CASCADE Topology V3", undefined, "CASCADE Topology V3", "yes", "no", "public test shapes (a box, a cone, a torus) read"),
    row("binary", "BinTools binary BREP", undefined, "Open CASCADE Topology V1 (binary)", "no", "no", "refused: write it as text BREP or export STEP"),
  ] },
  { format: "iges", name: "IGES", extensions: ["igs", "iges"], group: "exchange", writes: "5.3", check: "OpenCascade reads it back", versions: IGES },
  { format: "x_t", name: "Parasolid", extensions: ["x_t", "x_b"], group: "exchange", versions: single("any", "Parasolid text and binary", undefined, undefined, "part", "no", "the bodies inside Vectorworks, SolidWorks and NX files are read; a .x_t file on its own isn't opened yet") },
  { format: "sat", name: "ACIS", extensions: ["sat", "sab"], group: "exchange", versions: [
      row("7", "ACIS 1.6 to 7.0", undefined, "106 to 700", "part", "no", "106 (Release 13 and 14) and 400 (AutoCAD 2000) read from public DWG and DXF files, 105 to 700 from public .sat files (Inventor, ConceptFORGE); spline faces with an approximation read; a .sat or .sab file opens on its own, each body meshed by OpenCascade"),
      row("r8", "ACIS R8 and newer (Spatial)", undefined, "800 and up", "part", "no", "numbered SAT 2000 to 3100 read from public files (adapy, ANSYS, NIST); 800 to 1999 untried; tolerant edges and vertices not read"),
      row("asm", "Autodesk ShapeManager (AutoCAD 2004 and newer)", undefined, "20800 to 22300", "part", "no", "every number AutoCAD writes, from 2004's 20800 to 2018's 22300, read from public DWG and DXF files; a .sat or .sab file opens on its own, each body meshed by OpenCascade"),
    ],
  },
  { format: "jt", name: "JT", extensions: ["jt"], group: "exchange", versions: [
    row("8", "JT 8", undefined, "Version 8.0 / 8.1 in the 80-byte header", "part", "no", "three public 8.0 and 8.1 files read: the scene graph with its transforms, names, colours and units, and tri-strip shapes plain or packed (bitlength, Huffman, arithmetic); B-rep, PMI and line sets left out"),
    row("9", "JT 9", undefined, "Version 9.5 in the 80-byte header", "part", "no", "the scene graph reads and the tri-strip shapes of the topologically compressed rep decode to positions and faces: example_block matches the 8.1 block (12 triangles, same box); the plate's parts are closed with the 8.0 boxes; normals, colours and texture coordinates are not read. JT 9 files are not exported"),
    row("10", "JT 10", undefined, "Version 10.x in the 80-byte header", "part", "no", "segments in XZ (LZMA2) read, the scene graph reads, and the tri-strip shapes of the topologically compressed rep decode to positions and faces: the public example block gives the 8.1 block's 12 triangles and box; normals, colours and texture coordinates are not read; a segment of an unknown type is skipped. JT 10 files are not exported"),
  ] },
  { format: "mvr", name: "My Virtual Rig", extensions: ["mvr"], group: "exchange", writes: "1.5", check: "mvr.xsd and gdtf.xsd (github.com/mvrdevelopment/tools) validate the scene and its GDTFs; pymvr and pygdtf (open-stage) read them", versions: [
      row("1.4", "MVR 1.4", undefined, 'verMajor="1" verMinor="4"', "part", "no", "two public files, 80 instruments: hanging point, unit, type, address, layer, and from the GDTF files inside each instrument's mode footprint, power, weight and beam"),
      row("1.5", "MVR 1.5", undefined, 'verMajor="1" verMinor="5"', "part", "part", "Stage's Import and Export MVR: each instrument's hanging point, unit, type, address and layer, with its mode footprint, power and beam from the GDTF files inside; export writes a GDTF per instrument type and passes the MVR and GDTF schemas and pymvr; its aim, trusses and other scene objects are left out; two public files read"),
      row("1.6", "MVR 1.6", 2023, 'verMajor="1" verMinor="6"', "untested", "no", "no 1.6 file tried"),
    ],
  },
  { format: "bcf", name: "BCF", extensions: ["bcf", "bcfzip"], group: "exchange", check: "bcf.check reads buildingSMART's 72 public test files; their own snapshots are the ground truth for the cameras", versions: [
      row("1.0", "BCF 1.0", undefined, undefined, "untested", "no", "no 1.0 file found"),
      row("2.0", "BCF 2.0", undefined, 'VersionId="2.0"', "part", "no", "33 public files: topics, comments and cameras as saved views and a worksheet; components' selection, visibility and colours counted"),
      row("2.1", "BCF 2.1", undefined, 'VersionId="2.1"', "part", "no", "20 public files, as 2.0"),
      row("3.0", "BCF 3.0", undefined, 'VersionId="3.0"', "part", "no", "19 public files, as 2.0, with the aspect ratio; a perspective view matches its snapshot on the test model"),
    ],
  },
  { format: "gdtf", name: "GDTF", extensions: ["gdtf"], group: "exchange", check: "gdtf.xsd (github.com/mvrdevelopment/tools) validates description.xml; pygdtf (open-stage) reads the file", versions: [
      row("1.0", "GDTF 1.0", undefined, 'DataVersion="1.0"', "part", "no", "the fixture's 3D look from its 3DS and glTF models, scaled to the sizes the description gives; 3 public files read, one stored with bzip2 is refused"),
      row("1.1", "GDTF 1.1", undefined, 'DataVersion="1.1"', "part", "no", "the 3D look, modes, footprints, beams, power and weight; 8 public files read"),
      row("1.2", "GDTF 1.2", 2022, 'DataVersion="1.2"', "part", "no", "as 1.1; 2 public files read. Not saved on its own; written only inside an MVR export, one generic file per instrument type (one mode, a primitive body, beam, power and weight), valid against gdtf.xsd and read by pygdtf"),
    ],
  },
  { format: "shp", name: "ESRI Shapefile", extensions: ["shp"], group: "exchange", writes: "shp", check: "pyshp (MIT) reads a written set back, its record counts and bounds; GDAL's ogrinfo does the same where it runs", versions: single("shp", "Shapefile", 1998, undefined, "yes", "part", "the format has one version; Z, M and MultiPatch shapes are read (MultiPatch as meshes, Z shapes flat), and an export georeferenced in UTM or Pseudo-Mercator writes its .prj") },
  { format: "geojson", name: "GeoJSON", extensions: ["geojson"], group: "exchange", versions: [row("2008", "GeoJSON 2008", 2008, '"crs" member', "part", "no", "named CRS84, EPSG:4326 and metre systems are used; a linked crs is not followed"), row("rfc7946", "GeoJSON (RFC 7946)", 2016, undefined, "part", "no", "every geometry type, properties and text sequences; the antimeridian is not cut")] },
  { format: "landxml", name: "LandXML", extensions: ["xml", "landxml"], group: "exchange", versions: [row("1.0", "LandXML 1.0", 2002, 'version="1.0"', "untested", "no", "read as 1.2 is; no 1.0 file found to try"), row("1.1", "LandXML 1.1", 2006, 'version="1.1"', "part", "no", "two public files: surfaces, alignments, parcels; spirals as chords, profiles counted"), row("1.2", "LandXML 1.2", 2008, 'version="1.2"', "part", "no", "37 public files: TIN surfaces, points, alignments, parcels, plan features; surveys and cross-sections counted"), row("2.0", "LandXML 2.0", undefined, 'version="2.0"', "part", "no", "two public files; surface textures not read")] },
  { format: "citygml", name: "CityGML", extensions: ["gml"], group: "exchange", versions: [row("1.0", "CityGML 1.0", 2008, "citygml/1.0", "part", "no", "four public files: buildings LoD1 and LoD2, relief; textures counted"), row("2.0", "CityGML 2.0", 2012, "citygml/2.0", "part", "no", "six public files, LoD2 to LoD4 and an ADE; library implicit geometry counted"), row("3.0", "CityGML 3.0", 2021, "citygml/3.0", "part", "no", "five public files; classes past buildings unchecked")] },
  { format: "cityjson", name: "CityJSON", extensions: ["json", "city.json", "city.jsonl"], group: "exchange", versions: [row("1.0", "CityJSON 1.0", 2019, '"version": "1.0"', "part", "no", "13 public files; each object's highest LoD, textures counted"), row("1.1", "CityJSON 1.1", 2021, '"version": "1.1"', "part", "no", "14 public files, counts equal cjio's; textures counted"), row("2.0", "CityJSON 2.0", 2023, '"version": "2.0"', "part", "no", "4 public files and a CityJSONSeq; textures counted")] },
  { format: "gbxml", name: "gbXML", extensions: ["gbxml"], group: "exchange", versions: [row("pre-0.37", "gbXML before 0.37", undefined, undefined, "part", "no", "spaces' shell surfaces and openings; 5 public files read"), row("0.37", "gbXML 0.37", undefined, 'version="0.37"', "part", "no", "surfaces, openings, constructions and window types; 33 public files read"), row("5", "gbXML 5.10 to 5.12", undefined, 'version="5.1x"', "untested", "no", "no file found"), row("6", "gbXML 6.00 and 6.01", undefined, 'version="6.01"', "part", "no", "6.01: 4 public files read; no 6.00 file found"), row("7", "gbXML 7.02 to 7.04", undefined, 'version="7.03"', "part", "no", "7.03: 3 public files read; no 7.02 or 7.04 file found"), row("8.01", "gbXML 8.01", undefined, 'version="8.01"', "untested", "no", "no file found")] },
  { format: "dwf", name: "DWF", extensions: ["dwf", "dwfx"], group: "exchange", versions: [row("dwf", "DWF 6", 2004, "(DWF V06.00) then a ZIP package", "part", "no", "each 2D sheet (ePlot section, W2D stream) as a sheet layer: lines, polylines, circles, ellipses, fills, text, colours and layers; 6.00 and 6.20 files read; 3D sections (W3D, HSF), compressed W2D blocks and indexed colour maps not read; DWF 5.5 and older (text DWF) refused by version"), row("dwfx", "DWFx", 2007, "OPC ZIP with XPS FixedPages", "part", "no", "each sheet's XPS paths, glyphs and canvases as a sheet layer; embedded fonts drawn in the default font, image brushes and gradients left out; a 3D-only DWFx refused")] },
  // models
  { format: "fbx", name: "Autodesk FBX", extensions: ["fbx"], group: "model", writes: "7.4", check: "Blender imports it from the command line", versions: FBX },
  { format: "dae", name: "Collada", extensions: ["dae", "zae", "kmz"], group: "model", writes: "1.4.1", check: "xmllint against the Khronos schema; Blender", versions: COLLADA },
  { format: "glb", name: "glTF", extensions: ["glb", "gltf"], group: "model", writes: "2.0", check: "the Khronos glTF validator", versions: [row("1.0", "glTF 1.0", 2015, '"version": "1.0"', "no", "no", "retired"), row("2.0", "glTF 2.0", 2017, '"version": "2.0"', "yes", "part")] },
  { format: "usdz", name: "USD", extensions: ["usdz", "usd", "usda", "usdc"], group: "model", writes: "usdz", check: "usdchecker", versions: [row("usda", "USD text (usda 1.0)", 2016, "#usda 1.0", "yes", "no"), row("usdc", "USD binary (crate 0.4 to 0.16)", 2016, "PXR-USDC", "yes", "no", "USD 25.02 and 26.11 write a file in each crate version from 0.4.0 to 0.16.0, and each reads"), row("usdz", "USDZ package", 2018, undefined, "yes", "part")] },
  { format: "obj", name: "Wavefront OBJ", extensions: ["obj"], group: "model", writes: "obj", check: "Blender imports the zip with its material, picture and UVs", versions: single("obj", "OBJ", 1990, undefined, "yes", "part", "the format has one version; a textured drawing exports as a zip of the .obj, its .mtl and pictures, which Blender and Rodeo read back with the textures") },
  { format: "stl", name: "STL", extensions: ["stl"], group: "model", writes: "binary", check: "Blender imports it from the command line", versions: [row("ascii", "STL text", 1987, "solid", "yes", "yes", "several solids in one file; 8 of 8 public assimp files read"), row("binary", "STL binary", 1987, undefined, "yes", "yes", "VisCAM and SolidView face colours and the Materialise COLOR= header are read; damaged and NaN facets are counted")] },
  { format: "ply", name: "PLY", extensions: ["ply"], group: "model", writes: "binary", check: "Blender imports it from the command line", versions: [row("ascii", "PLY 1.0 text", 1994, "format ascii 1.0", "yes", "yes"), row("binary", "PLY 1.0 binary", 1994, "format binary_little_endian 1.0", "yes", "yes")] },
  { format: "3ds", name: "3D Studio", extensions: ["3ds"], group: "model", writes: "3", versions: single("3", "3DS (mesh version 3)", 1994, "M3D version 3", "yes", "part", "materials' colours, transparency and pictures (picked or dropped with the file); the master scale is reported, not applied; 9 of 9 public assimp files read") },
  { format: "3mf", name: "3MF", extensions: ["3mf"], group: "model", writes: "1", check: "lib3mf (the 3MF Consortium's reader) reads it in strict mode", versions: single("1", "3MF core 1.x", 2015, undefined, "yes", "yes", "colours, base materials, textures and beam lattices (as struts with sphere or half-sphere caps); sliced objects are drawn from their meshes; all 23 3MF Consortium samples read. Written as core 1.x in millimetres with base-material colours and materials-extension textures; all 23 samples written back read in lib3mf (the consortium's reader) with the same triangles") },
  { format: "wrl", name: "VRML and X3D", extensions: ["wrl", "wrz", "x3d", "x3dv", "x3dz"], group: "model", versions: [row("vrml1", "VRML 1.0", 1994, "#VRML V1.0", "part", "no", "12 of 13 public scenes draw (faces, lines or points); an Inline reads the file picked with it; text left out"), row("vrml97", "VRML 97 (2.0)", 1997, "#VRML V2.0", "part", "no", "3 of 3 public scenes; PROTO bodies expanded; textures and Inline files read when picked with the scene; ROUTEs left out"), row("x3d3", "X3D 3.x", 2004, 'version="3.x"', "part", "no", "19 of 23 public files draw, XML and classic (3 have no geometry); X3D binary refused"), row("x3d4", "X3D 4.0", 2023, 'version="4.0"', "part", "no", "3 public solids read once their lower-case tags are capitalised (refused as written); no 4.0-only node seen")] },
  { format: "amf", name: "AMF", extensions: ["amf"], group: "model", versions: single("1.1", "AMF 1.1", 2013, "<amf", "part", "no", "11 assimp files and Slic3r's read, zipped or plain; textures and curved triangles left out") },
  { format: "u3d", name: "3D PDF", extensions: ["u3d", "prc"], group: "model", versions: [
    row("u3d", "U3D (ECMA-363)", 2005, "U3D\\0 header block, version 0.0", "part", "no", "base meshes and progressive detail with their materials' colours, placed by their nodes, from a .u3d or a PDF's 3D streams; three public files read whole, a fourth (progressive) stops partway and is left out; lines, points, textures, views and lights are counted"),
    row("prc", "PRC (ISO 14739)", 2014, "PRC magic", "no", "no", "the stream is found in a PDF and refused naming it (no public PRC with tessellation has been found to test on)"),
  ] },
  { format: "e57", name: "E57 point cloud", extensions: ["e57"], group: "model", versions: single("1.0", "E57 1.0", 2011, undefined, "yes", "no", "points, colour and intensity of every scan, placed by its pose; 31 public files match pye57, pictures are not read; the plan keeps at most 100,000 points") },
  { format: "las", name: "LAS point cloud", extensions: ["las", "laz"], group: "model", versions: [row("1.0", "LAS 1.0", 2003, "LASF 1.0", "yes", "no", "every public file matches laspy"), row("1.1", "LAS 1.1", 2005, "LASF 1.1", "yes", "no", "every public file matches laspy"), row("1.2", "LAS 1.2", 2008, "LASF 1.2", "yes", "no", "colour formats 2 and 3 too; every public file matches laspy"), row("1.3", "LAS 1.3", 2010, "LASF 1.3", "yes", "no", "waveform packets are not read; checked on laspy-made files"), row("1.4", "LAS 1.4", 2011, "LASF 1.4", "yes", "no", "formats 6 to 10 and extra bytes"), row("laz", "LAZ (LASzip) and COPC", 2011, "point format with bit 7 set, a LASzip record", "part", "no", "point formats 0 to 3 and 6 to 8, chunked and COPC, decoded with laz-perf and checked point for point against laspy on 16 of 18 public files; waveform formats and LASzip 1.x refused")] },
  // pages
  { format: "pdf", name: "PDF", extensions: ["pdf"], group: "page", writes: "1.6", check: "qpdf's check (through pikepdf), pdfinfo, and pdfium drawing each version's pages the same", versions: PDF },
  { format: "svg", name: "SVG", extensions: ["svg", "svgz"], group: "page", writes: "1.1", versions: [row("1.1", "SVG 1.1", 2003, 'version="1.1"', "part", "part", "shapes, paths, text, use and symbols, style sheets and Inkscape or Illustrator layers; pictures are read when embedded or given beside the file, and the DOCTYPE's internal entities are expanded; a gradient is its middle colour; clips, masks and markers are not drawn"), row("2", "SVG 2", 2018, undefined, "part", "no", "href is read, and written beside xlink:href; mesh gradients, paint-order and transform-origin are not")] },
  { format: "eps", name: "Encapsulated PostScript", extensions: ["eps"], group: "page", writes: "3.0", check: "Ghostscript", versions: single("3.0", "EPSF 3.0", 1992, "%!PS-Adobe-3.0 EPSF-3.0", "no", "part") },
  { format: "wmf", name: "Windows metafile (16-bit)", extensions: ["wmf"], group: "page", versions: [row("wmf", "WMF", 1990, undefined, "part", "no", "26 of 27 public files read through the EMF player (placeable and bare headers); the 27th is not a WMF")] },
  { format: "emf", name: "Windows metafile", extensions: ["emf"], group: "page", writes: "emf", versions: [row("emf", "EMF", 1993, undefined, "yes", "part"), row("emf+", "EMF+", 2001, undefined, "part", "no", "an EMF+ only file plays its EMF+ records: fills, lines, paths, curves, text, PNG and JPEG pictures, clips and saved states; a dual file draws its GDI records, or its EMF+ ones when the GDI records draw nothing; gradient brushes are drawn in their mean colour, and an embedded metafile and custom line caps are left out; 86 public files read")] },
  { format: "hpgl", name: "HPGL plot file", extensions: ["plt", "hpgl", "hpg", "hgl"], group: "page", versions: [row("hpgl", "HP-GL", 1977, "IN;", "part", "no", "pen moves, PE encoded polylines, circles, arcs, labels and fills (solid), each pen a class; 23 public files read"), row("hpgl2", "HP-GL/2", 1990, "ESC%-1B or BP", "part", "no", "the HP-GL/2 part of a PCL file too; pen widths and colours; hatch fills are drawn solid; 11 public files read")] },
  { format: "kml", name: "KML", extensions: ["kml", "kmz"], group: "exchange", writes: "2.2", versions: [row("2.2", "KML 2.2", 2008, "kml/2.2", "part", "part", "placemarks, folders and styles' colours; ground overlays and network links are not read"), row("2.3", "KML 2.3", 2015, "kml/2.3", "part", "no", "Google's gx: tracks read; no 2.3 file tried")] },
];

/** The ledger's entry for a format id, or undefined. */
export function versionsOf(format: string): FormatVersions | undefined {
  return LEDGER.find((f) => f.format === format);
}

/** The versions of a format that Rodeo writes, newest first; empty when it writes none. */
export function writeVersions(format: string): VersionRow[] {
  const entry = versionsOf(format);
  return entry ? entry.versions.filter((v) => v.write !== "no").reverse() : [];
}

/** The id of the version written when none is asked for, or undefined when the format isn't written. */
export function defaultWrite(format: string): string | undefined {
  return versionsOf(format)?.writes;
}

/**
 * The id of the version `asked` names for writing `format`: its id or its marker, in any case
 * ("2000", "AC1015", "ifc2x3"). Undefined when nothing was asked. Throws for a version Rodeo
 * doesn't write, naming the ones it does.
 */
export function writeVersion(format: string, asked: string | undefined): string | undefined {
  if (asked === undefined || asked.trim() === "") return undefined;
  const want = asked.trim().toLowerCase();
  const offered = writeVersions(format);
  const hit = offered.find((v) => v.id.toLowerCase() === want) ?? offered.find((v) => v.marker?.toLowerCase() === want);
  if (hit) return hit.id;
  const name = versionsOf(format)?.name ?? format;
  if (offered.length === 0) throw new Error(`Rodeo doesn't write ${name}`);
  throw new Error(`Rodeo doesn't write ${name} version ${asked} (it writes ${offered.map((v) => v.id).reverse().join(", ")})`);
}
