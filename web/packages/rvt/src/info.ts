// What a Revit file is (.rvt projects, .rfa families, .rte and .rft templates), without its reader: its extensions, its
// versions with how far this package reads each, and how its files are told apart. Rodeo's format table and version ledger
// (web/src/convert/formats.ts, versions.ts) take it from here.

import { versionRow, type FormatSpec } from "@rodeo.build/format";

/** The compound file signature every OLE2 file starts with (the Revit file is one). */
const COMPOUND_SIGNATURE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];

/** "BasicFileInfo" in UTF-16LE, the name of the stream every Revit file has in its directory. */
const BASIC_FILE_INFO = [..."BasicFileInfo"].flatMap((c) => [c.charCodeAt(0), 0]);

/**
 * Whether `bytes` is a Revit file: an OLE compound file that has the BasicFileInfo stream (its name is in the directory).
 * Probe-only: rvt.wasm's op 64 (rust/src/detect.rs) gives the same answers, but is slower near the start and on non-OLE
 * bytes (the module copies the whole buffer in: 200 MB, 16 ms vs 0 ms, and 13 ms vs 0 ms on zeros), and faster only on a
 * name near the end or absent (128 ms vs 294 ms at 200 MB), so no size gate wins every case; see rvtIsRevitBytesWasm.check.ts.
 */
export function isRevitBytes(bytes: Uint8Array): boolean {
  if (bytes.length < 512 || !COMPOUND_SIGNATURE.every((b, i) => bytes[i] === b)) return false;
  const first = BASIC_FILE_INFO[0]!;
  search: for (let i = 512; i + BASIC_FILE_INFO.length <= bytes.length; i++) {
    if (bytes[i] !== first) continue;
    for (let j = 1; j < BASIC_FILE_INFO.length; j++) if (bytes[i + j] !== BASIC_FILE_INFO[j]) continue search;
    return true;
  }
  return false;
}

const REVIT_YEARS = [2015, 2016, 2017, 2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025, 2026, 2027] as const;

export const rvtSpec: FormatSpec = {
  id: "rvt",
  name: "Revit",
  long: "Revit project",
  extensions: ["rvt", "rfa"],
  mime: "application/octet-stream",
  versions: [
    versionRow("2010", "Revit 2010", 2009, undefined, "part", "no", "thirteen public 2010 projects from an Autodesk content set open: walls, and the other elements as see-through boxes; one holding only details opens empty"),
    versionRow("2011", "Revit 2011", 2010, undefined, "part", "no", "one public 2011 project opens: 315 elements, all see-through boxes; 2011 families show their release only"),
    versionRow("2012", "Revit 2012", 2011, undefined, "part", "no", "two public 2012 projects open, their elements as see-through boxes; 2012 families show their categories and types"),
    versionRow("2013", "Revit 2013", 2012, undefined, "no", "no", "no 2013 project is public; 2013 families show their category and types"),
    versionRow("2014", "Revit 2014", 2013, undefined, "part", "no", "Autodesk's public 2014 sample projects open: 811 and 249 objects, 351 of the first drawn as see-through boxes"),
    ...REVIT_YEARS.map((y) => versionRow(String(y), `Revit ${y}`, y - 1, undefined, "yes", "no")),
  ],
  detect: isRevitBytes,
};
