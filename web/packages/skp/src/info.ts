// What SketchUp's .skp file is, without its reader or writer: its extensions, its versions with how far this package
// reads and writes each, and how its files are told apart. Rodeo's format table and version ledger
// (web/src/convert/formats.ts, versions.ts) take it from here.

import { head, versionRow, type FormatSpec } from "@rodeo.build/format";

/** The header every SketchUp file starts with: a UTF-16 byte order mark, then the text "SketchUp Model" in UTF-16LE. */
const SKP_HEADER = "\xff\xfe\xff\x0eS\0k\0e\0t\0c\0h\0U\0p\0 \0M\0o\0d\0e\0l\0";

/** SketchUp from 2021 on: one zip format, whose model revision (in the header and meta/meta.dat) is what a SketchUp checks; SketchUp 2027 opens revisions up to 18 and refuses higher ones (github.com/hew3d/skpwright) */
const SKETCHUP = [
  ...([3, 4, 5] as const).map((v) => versionRow(String(v), `SketchUp ${v}`, [2003, 2004, 2005][v - 3], `{${v}.0.x}`, "part", "no", "openskp's own test file reads; a box SketchUp saved in it comes in empty")),
  ...([6, 7, 8] as const).map((v) => versionRow(String(v), `SketchUp ${v}`, [2007, 2008, 2010][v - 6], `{${v}.0.x}`, "yes", "no")),
  ...[2013, 2014, 2015, 2016].map((y) => versionRow(String(y), `SketchUp ${y}`, y, `{${y - 2000}.0.x}`, "yes", "no")),
  versionRow("2017", "SketchUp 2017", 2016, "{17.0.x}", "yes", "part", "written unless another version is asked for: the format of SketchUp 2013 to 2020, which SketchUp 2017 and newer open; checked with Rodeo's reader, not yet in SketchUp"),
  ...[2018, 2019, 2020].map((y) => versionRow(String(y), `SketchUp ${y}`, y - 1, `{${y - 2000}.0.x}`, "yes", "no")),
  versionRow("2021", "SketchUp 2021", 2020, "{21.x.x}, model revision 8 to 11", "yes", "no", "a zip container from this version on; SketchUp's own test files (github.com/SketchUp/testup-2) read"),
  versionRow("2022", "SketchUp 2022", 2021, "{22.x.x}, model revision 13", "part", "no", "one public file read (SketchUp's testup-2 skp-vff-soft-block.skp, {22.0.0}); not compared with SketchUp"),
  versionRow("2023", "SketchUp 2023", 2022, "{23.x.x}", "part", "no", "one public file read (openskp's openskptestcube_1_2023.skp, {23.1.315}); not compared with SketchUp"),
  versionRow("2024", "SketchUp 2024", 2023, "{24.x.x}, model revision 14", "yes", "no"),
  versionRow("2025", "SketchUp 2025", 2024, "{25.x.x}, model revision 17", "yes", "yes", "written as {25.0.571}, revision 17, the revision SketchUp 2026 saves too: skpwright reads back every record and the same faces and edges as Rodeo's reader; not yet opened in SketchUp, and whether SketchUp 2021 to 2024 open it is untested"),
  versionRow("2026", "SketchUp 2026", 2025, "{26.x.x}, model revision 17", "yes", "no"),
  versionRow("2027", "SketchUp 2027", 2026, "{27.x.x}, model revision 18", "yes", "no"),
];

export const skpSpec: FormatSpec = {
  id: "skp",
  name: "SketchUp",
  long: "SketchUp model",
  extensions: ["skp"],
  mime: "application/vnd.sketchup.skp",
  writes: "2017",
  versions: SKETCHUP,
  /** A SketchUp file starts with the UTF-16 header "SketchUp Model" (openskp writes the same header in both of its layouts). */
  detect: (bytes) => head(bytes, SKP_HEADER.length) === SKP_HEADER,
};
