// What LAS (the ASPRS point cloud format, version 1.0 to 1.4) and LAZ (its LASzip compressed form, and COPC, a LAZ file
// with an octree index) are, without their reader: their extensions, their versions with how far this package reads each,
// and how its files are told apart. Rodeo's format table and version ledger (web/src/convert/formats.ts, versions.ts)
// take it from here.

import { head, versionRow, type FormatSpec } from "@rodeo.build/format";

export const lasSpec: FormatSpec = {
  id: "las",
  name: "LAS",
  long: "LAS point cloud",
  extensions: ["las", "laz"],
  mime: "application/vnd.las",
  writes: "1.2",
  versions: [
    versionRow("1.0", "LAS 1.0", 2003, "LASF 1.0", "yes", "no", "every public file matches laspy"),
    versionRow("1.1", "LAS 1.1", 2005, "LASF 1.1", "yes", "no", "every public file matches laspy"),
    versionRow("1.2", "LAS 1.2", 2008, "LASF 1.2", "yes", "yes", "colour formats 2 and 3 too; every public file matches laspy; written as format 2 (colour) or 0"),
    versionRow("1.3", "LAS 1.3", 2010, "LASF 1.3", "yes", "no", "waveform packets are not read; checked on laspy-made files"),
    versionRow("1.4", "LAS 1.4", 2011, "LASF 1.4", "yes", "no", "formats 6 to 10 and extra bytes"),
    versionRow("laz", "LAZ (LASzip) and COPC", 2011, "point format with bit 7 set, a LASzip record", "part", "no", "point formats 0 to 3 and 6 to 8, chunked and COPC, decoded with laz-perf and checked point for point against laspy on 16 of 18 public files; waveform formats and LASzip 1.x refused"),
  ],
  // every LAS file, compressed or not, starts with the LASF signature
  detect: (bytes) => head(bytes, 4) === "LASF",
};
