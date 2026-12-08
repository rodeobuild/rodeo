// What AutoCAD DXF (the drawing interchange file, ASCII or binary, of every AutoCAD release from 1.0 to 2018, whose reference
// Autodesk publishes per release) is, without its reader or writer: its extension, its versions with how far this package reads
// and writes each, and how its files are told apart. Rodeo's format table and version ledger (web/src/convert/formats.ts,
// versions.ts) take it from here.

import { head, versionRow, type FormatSpec, type Support, type VersionRow } from "@rodeo.build/format";

/**
 * AutoCAD's releases, oldest first, as DWG and DXF both name them: each with its marker (the $ACADVER in a file's header) and year.
 * `read` and `write` say how far a package reads and writes that marker, and `note` what a version's row says.
 */
export function acadVersions(read: (marker: string) => Support, write: (id: string) => Support, note: (id: string) => string | undefined = () => undefined): VersionRow[] {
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
  return rows.map(([id, name, year, marker]) => versionRow(id, name, year, marker, read(marker), write(id), note(id)));
}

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
/** The DXF versions written, each audited by ezdxf (write.ts DXF_VERSIONS). */
const DXF_WRITE = new Set(["2000", "2004", "2007", "2010", "2013", "2018"]);

/** A binary DXF's first bytes. */
const BINARY_SENTINEL = "AutoCAD Binary DXF\r\n\x1a\0";

/**
 * Whether a file is a DXF by its first bytes: the binary sentinel, or in the first 4 KB a group 0 line followed by SECTION
 * (a byte order mark or a few spaces before the 0 are allowed; the file's first records are its header section).
 */
function isDxf(bytes: Uint8Array): boolean {
  if (head(bytes, BINARY_SENTINEL.length) === BINARY_SENTINEL) return true;
  return /(?:^|\n)[^\n]{0,3}0\r?\n[ \t]*SECTION\r?\n/.test(head(bytes, 4096));
}

export const dxfSpec: FormatSpec = {
  id: "dxf",
  name: "DXF",
  long: "AutoCAD DXF",
  extensions: ["dxf"],
  mime: "application/dxf",
  writes: "r12",
  versions: [
    ...acadVersions((marker) => DXF_READ[marker] ?? "no", (id) => (DXF_WRITE.has(id) ? "yes" : id === "r12" ? "part" : "no"), (id) => DXF_NOTE[id]),
    versionRow("binary", "Binary DXF (Release 10 on)", undefined, "AutoCAD Binary DXF", "yes", "no", "read as its ASCII twin reads; Rodeo writes ASCII"),
  ],
  detect: isDxf,
};
