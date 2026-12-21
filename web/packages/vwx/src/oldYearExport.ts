// Saving for any Vectorworks year Rodeo writes, 2013 to 2026. From 2021 on the records are stepped down a year at a
// time (yearExport.ts); for 2019 and before they are first stepped down to the 2021 layout that way, then written in
// the older year's own layout by its writer: write2018.ts (2018 and 2019: uncompressed, 0x48-byte record headers),
// write2017.ts (2017: 8-bit text in slots, dashes in a dash table) and write2016.ts (2016 and 2013). The notes of both
// stages are kept, the first stage's said of the year asked for.

import { VWX_EXPORT_YEARS } from "./info.ts";
import { writeFor2008 } from "./write2008.ts";
import { writeFor2010 } from "./write2010.ts";
import { writeFor2013, writeFor2016 } from "./write2016.ts";
import { writeFor2017 } from "./write2017.ts";
import { writeFor2018or2019 } from "./write2018.ts";
import { exportForYear, fileYear } from "./yearExport.ts";

/** The layout the older years' writers take their records in. */
const MIDDLE = 2021;

/**
 * `bytes` (a .vwx as Rodeo saves it) as Vectorworks saves it for `year`, any year in VWX_EXPORT_YEARS. Throws for
 * other years, and as exportForYear does for a drawing whose own year isn't known or is too new. The notes are plain
 * sentences without a full stop.
 */
export function exportForAnyYear(bytes: Uint8Array, year: number): { bytes: Uint8Array; notes: string[] } {
  if (!VWX_EXPORT_YEARS.includes(year)) throw new Error(`Rodeo doesn't write Vectorworks ${year} files (it writes ${VWX_EXPORT_YEARS.join(", ")})`);
  if (year > MIDDLE) return exportForYear(bytes, year);
  const from = fileYear(bytes);
  const middle = from !== null && from > MIDDLE ? exportForYear(bytes, MIDDLE) : { bytes, notes: [] as string[] };
  if (year === MIDDLE) return middle;
  const said = middle.notes.map((n) => n.replace(`Vectorworks ${MIDDLE} may not read`, `Vectorworks ${year} may not read`));
  const out = year === 2019 || year === 2018 ? writeFor2018or2019(middle.bytes, year) : year === 2017 ? writeFor2017(middle.bytes) : year === 2016 ? writeFor2016(middle.bytes) : year === 2013 ? writeFor2013(middle.bytes) : year === 2010 ? writeFor2010(middle.bytes) : writeFor2008(middle.bytes);
  return { bytes: out.bytes, notes: [...said, ...out.notes] };
}

/**
 * One short line for the person saving, from an export's notes (which name records by type for the converter and
 * the command line): what kind of thing happened, not to which records. Null when there are no notes.
 */
export function noteSummary(notes: readonly string[], year: number): string | null {
  if (notes.length === 0) return null;
  const plain = notes.some((n) => n.includes("written as groups"));
  const left = notes.some((n) => / left out/.test(n));
  const unsure = notes.some((n) => /may not read|not laid out|not checked/.test(n));
  const parts: string[] = [];
  if (plain) parts.push("some objects are plain lines and shapes");
  if (left) parts.push("some parts are left out");
  if (unsure) parts.push(`some parts may not read in Vectorworks ${year}`);
  return parts.length ? `Saved for Vectorworks ${year}: ${parts.join(", ")}` : `Saved for Vectorworks ${year}`;
}
