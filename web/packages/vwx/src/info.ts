// What Vectorworks (.vwx, its stationery .sta, and MiniCAD's .mcd before it) is, without its reader: its extensions,
// every year with how far this package reads and writes each, and how its files are told apart. Rodeo's format
// table and version ledger (web/src/convert/formats.ts, versions.ts) take it from here.

import { head, versionRow as row, type FormatSpec, type Support, type VersionRow } from "@rodeo.build/format";

/** The years exportForYear (yearExport.ts) can write, oldest first. */
export const VWX_EXPORT_YEARS: readonly number[] = [2013, 2016, 2017, 2018, 2019, 2021, 2022, 2023, 2024, 2025, 2026];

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
  row("2010", "Vectorworks 2010", 2009, "VW15", "part", "no", "2D only; one file measured"),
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
