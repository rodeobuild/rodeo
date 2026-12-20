// A new drawing: one design layer, "Design Layer-1", with no objects, in the chosen units. The
// page is A3 landscape for millimetres and 17 by 11 inches for feet and inches.
//
// It starts from a blank drawing Vectorworks saved itself (blankTemplate.ts: Vectorworks Rosetta's
// blank millimetre drawing, stepped down to the Vectorworks 2026 layout as Export Vectorworks 2026 writes
// it), so it has every record a Vectorworks 2026 file has, and its header says it is one (format 228,
// "VectorWorks 228"). Rodeo writes its own units (Document Settings > Units' writer), page, layer scale
// and fresh record GUIDs over it; nothing else is changed. blank.check.ts checks its header and record
// types against Vectorworks' own 2026 files. Whether Vectorworks 2026 opens it is not confirmed.

import { BLANK_2026_BASE64 } from "./blankTemplate.ts";
import { type Container, findUnits, readContainer, writeContainer } from "./container.ts";
import { joinRecords, newGuid, splitRecords } from "./records.ts";
import { unitsPatch } from "./settings.ts";
import { setF64 } from "./bytes.ts";

/** where the header keeps the page's width and height, in inches (f64) */
const PAGE_WIDTH = 0x190;
const PAGE_HEIGHT = 0x198;
/** where a layer record keeps its scale (f64, 100 for 1:100) */
const LAYER_SCALE = 0xf8;
const LAYER = 31;

let template: Container | null = null;

/** The template as read (its header and record stream), once. */
function blank(): Container {
  template ??= readContainer(Uint8Array.from(atob(BLANK_2026_BASE64), (ch) => ch.charCodeAt(0)));
  return template;
}

/**
 * The blank template as read, its header in the given units (as blankDrawing's), its records as the template has them
 * (their GUIDs not made new, the layer's scale not set): for a drawing made in place and never saved or put beside another
 * (vwx's warm-up, warm.ts), without blankDrawing's write and the read of it again.
 */
export function blankTemplate(units: "mm" | "ftin"): Container {
  const h = header(units === "mm");
  return { ...blank(), header: h, units: findUnits(h) };
}

/** Container header: the template's, with the units and page written over it. */
function header(mm: boolean): Uint8Array {
  const h = blank().header.slice();
  const units = unitsPatch(h, mm ? "Millimeters" : "Feet & Inches");
  h.set(units.bytes, units.at);
  // page size in inches: width, then height
  setF64(h, PAGE_WIDTH, mm ? 420 / 25.4 : 17);
  setF64(h, PAGE_HEIGHT, mm ? 297 / 25.4 : 11);
  return h;
}

/** The container header of a new drawing in the given units (legacy.ts writes a legacy drawing's units over it). */
export function blankHeader(units: "mm" | "ftin"): Uint8Array {
  return header(units === "mm");
}

/** A new drawing in the given units: one design layer, no objects. */
export function blankDrawing(units: "mm" | "ftin"): Uint8Array {
  const mm = units === "mm";
  const recs = splitRecords(blank().raw);
  for (const r of recs) {
    // each drawing's records are its own: no record refers to another by its GUID
    if (r.data.subarray(0x38, 0x48).some((b) => b !== 0)) r.guid = newGuid();
    if (r.data[0x19] === LAYER) setF64(r.data, LAYER_SCALE, mm ? 100 : 48);
  }
  return writeContainer(header(mm), joinRecords(recs));
}
