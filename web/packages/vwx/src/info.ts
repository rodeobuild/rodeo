// What Vectorworks (.vwx, its stationery .sta, and MiniCAD's .mcd before it) is, without its reader: its extensions,
// every year with how far this package reads and writes each, and how its files are told apart. Rodeo's format
// table and version ledger (web/src/convert/formats.ts, versions.ts) take it from here.

import { head, versionRow as row, type FormatSpec, type Support, type VersionRow } from "@rodeo.build/format";

/** The years exportForYear (yearExport.ts) can write, oldest first. */
export const VWX_EXPORT_YEARS: readonly number[] = [2008, 2010, 2013, 2016, 2017, 2018, 2019, 2021, 2022, 2023, 2024, 2025, 2026];

/** What every Vectorworks year Rodeo writes is checked by. */
const VW_WRITTEN = "matches Vectorworks' own save for this year record for record, but for walls, which keep the newer layout (the export says so); materials take the older layout by a rule checked on one material";

/** How far a written year has been tried in Vectorworks itself; a year not listed here has not been opened there. */
const VW_OPENED: Readonly<Record<number, string>> = {
  2026: "a Vectorworks 2026 user reported on 2026-12-18 that drawings saved by Vectorworks 2027 and exported for 2026 open there (what they held is not known); not opened in Vectorworks by Rodeo's own checks",
};

/** What each year below 2023 that Rodeo writes is checked by, and what it leaves out (oldYearExport.ts). */
const OLD_WRITTEN: Readonly<Record<number, string>> = {
  2022: "stepped down from 2023 by rules checked against Vectorworks' own 2022 saves: components and the default wall, slab and roof styles; other styles, symbol definitions, plug-in objects, materials and walls keep the 2023 layout (the export says so); not yet opened in Vectorworks",
  2021: "stepped down from 2022: symbol definitions and plug-in objects by rules checked against Vectorworks' own export of one drawing, the default wall style; slab and roof styles, view settings, walls and materials keep the 2022 layout (the export says so); not yet opened in Vectorworks",
  2019: "the 2021 layout written uncompressed with 2019's record headers (write2018.ts); every record of six public 2018 and 2019 saves comes back byte for byte, and all 187 rosetta drawings open again with their objects; styles and their components left out, as Vectorworks' own 2018 export leaves them; not yet opened in Vectorworks",
  2018: "as 2019, with line types in a dash table; checked on three files saved by 2018 and against Vectorworks' own 2018 export of one drawing; not yet opened in Vectorworks",
  2017: "2018+ bodies without the material slot, 8-bit names (write2017.ts): 40,628 of 41,855 records match Vectorworks' own 2017 export of the same drawing byte for byte; 176 of 187 rosetta drawings open again with every object (roof faces, images and worksheets don't); not yet opened in Vectorworks",
  2016: "2D, extrudes and sweeps in 2016's layout (write2016.ts); walls, dimensions, roofs and plug-in objects written as groups of their lines and shapes; line types, viewports, 3D bodies, images and worksheets left out; not yet opened in Vectorworks",
  2013: "as 2016 in 2013's narrow layout; not yet opened in Vectorworks",
  2008: "2010's layout with 2008's 628-byte layers, every line solid (2008's dash table isn't understood) (write2008.ts); the eleven public 2008 saves read, write back and open again with the same layers, classes and objects; not yet opened in Vectorworks",
  2010: "2013's narrow layout with 2010's shorter attribute block, layers and classes (write2010.ts), the inverse of the 2010 reader; checked on made-up 2010 records and the rosetta drawings, as no public 2010 file has been found; not yet opened in Vectorworks",
};

/** The write column and note of a year Rodeo writes, or null when it doesn't. */
function written(year: number): { write: Support; note: string } | null {
  if (!VWX_EXPORT_YEARS.includes(year)) return null;
  return { write: "part", note: OLD_WRITTEN[year] ?? `${VW_WRITTEN}; ${VW_OPENED[year] ?? "not yet opened in Vectorworks itself"}` };
}

/** A Vectorworks year from 2018 on: written when VWX_EXPORT_YEARS has it. */
const vw = (year: number, released: number, marker: string, read: Support, note?: string): VersionRow => {
  const w = written(year);
  return row(String(year), `Vectorworks ${year}`, released, marker, read, w ? w.write : "no", w ? w.note : note);
};

/** A Vectorworks year before 2018: its read note, and the write note when it is written. */
const old = (year: number, released: number, marker: string, read: Support, note: string): VersionRow => {
  const w = written(year);
  return row(String(year), `Vectorworks ${year}`, released, marker, read, w ? w.write : "no", w ? `reads: ${note}; writes: ${w.note}` : note);
};

/** Vectorworks by year: the file-format number an exported file carries ("VectorWorks 228") where one has been seen. */
const VWX: readonly VersionRow[] = [
  row("minicad7", "MiniCAD 7 (.mcd)", 1997, "PRONOM 2082, then 0", "part", "no", "the 2082 signature and the record stream are read (mcd.ts): each layer at its scale, lines, rectangles, ovals, polygons, texts, symbol definitions placed by their instances; arcs, polylines, rounded-rectangle radii and text sizes are not read"),
  row("8", "VectorWorks 8 (.mcd)", 1999, undefined, "no", "no"),
  row("9", "VectorWorks 9 (.mcd)", 2001, undefined, "no", "no"),
  row("10", "VectorWorks 10 (.mcd)", 2002, undefined, "no", "no"),
  row("11", "VectorWorks 11 (.mcd)", 2004, undefined, "no", "no"),
  row("12", "VectorWorks 12 and 12.5 (.mcd)", 2005, undefined, "no", "no"),
  old(2008, 2007, "VW13, format 146", "part", "2D only, from the 2010 layout with a 628-byte layer; symbol definitions and plug-in objects are left out; 11 public files read"),
  row("2009", "Vectorworks 2009", 2008, "VW14", "no", "no"),
  old(2010, 2009, "VW15, format 153", "part", "2D only; one file measured"),
  row("2011", "Vectorworks 2011", 2010, "VW16", "no", "no"),
  row("2012", "Vectorworks 2012", 2011, "VW17", "no", "no"),
  old(2013, 2012, "VW18, format 175", "part", "2D only; one file measured"),
  row("2014", "Vectorworks 2014", 2013, "VW19", "untested", "no", "no file seen; opens if it reads as 2013's or 2016's layout"),
  row("2015", "Vectorworks 2015", 2014, "VW20", "untested", "no", "no file seen"),
  old(2016, 2015, "VW21, format 186", "part", "2D, extrudes and sweeps"),
  old(2017, 2016, "VW22, format 191", "part", "record data, images, worksheets and textures are left out"),
  vw(2018, 2017, "VW23, format 195", "yes", "public files Vectorworks exported for 2018 read; three files saved by 2018 (VW23.0.2) read as well, 2026-12-08"),
  vw(2019, 2018, "VW24, format 199", "yes", "a public file saved by Vectorworks 2019 reads"),
  vw(2020, 2019, "VW25, format 203", "yes", "a public file saved by Vectorworks 2020 reads, converted to 2021's records as it opens; not written: its settings block is 4 bytes shorter than 2021's and where is not measured"),
  vw(2021, 2020, "VW26, format 210", "yes", "a public file saved by Vectorworks 2021 reads"),
  vw(2022, 2021, "VW27, format 214", "yes"),
  vw(2023, 2022, "VW28, format 217", "yes"),
  vw(2024, 2023, "VW29, format 220", "yes"),
  vw(2025, 2024, "VW30, format 223", "yes"),
  vw(2026, 2025, "VW31, format 228", "yes"),
  vw(2027, 2026, "VW32, format 232", "yes"),
];

/** Vectorworks' signature, "VectorWorks" between bytes 0x30 and 0x50, or MiniCAD 7's (u32 2082 then 0). */
function isVectorworks(bytes: Uint8Array): boolean {
  if (head(bytes, 0x20, 0x30).includes("VectorWorks")) return true;
  return bytes.length >= 8 && bytes[0] === 0 && bytes[1] === 0 && bytes[2] === 0x08 && bytes[3] === 0x22 && bytes[4] === 0 && bytes[5] === 0 && bytes[6] === 0 && bytes[7] === 0;
}

export const vwxSpec: FormatSpec = {
  id: "vwx",
  name: "Vectorworks",
  long: "Vectorworks drawing",
  extensions: ["vwx", "sta", "mcd"],
  mime: "application/octet-stream",
  writes: "2026",
  versions: VWX,
  detect: isVectorworks,
};
