// Renovation filters of an Archicad 25-29 project ("00 Show All Elements", "01 Existing Plan", "02 Demolition
// Plan", "03 After Demolition", "04 Change Plan", "05 New Construction", "06 Planned Status" and "All Relevant
// Filters"). Each filter is one object of FILTER_CLASS: its name is a u32 count of characters and UTF-16
// characters, after a block of flags. The MEP Designer sample and Hillside House (AC29) keep all eight; Stacked
// Tower (AC29) keeps seven and Villa Patio (AC29) six (see docs/formats/pln.md for the names per file). The set
// object (SET_CLASS) names the eight by their GUIDs in the MEP Designer sample.
//
// What is not read here: which status an element has. In the MEP Designer sample no wall or other element
// links to a filter's GUID (only the set, the view settings and the filter instances name them), so the
// element-level status is not found yet (see docs/formats/pln.md). The filters' own settings (which statuses
// each shows and hides) are in the object's bytes after the name and are not decoded.

import { NO_WASM } from "@rodeo.build/format";
import { type ArchicadObject, type ObjectsByClass, u32, hex } from "./objects.ts";
import { objectsFor, wasm } from "./wasm.ts";

/** A renovation filter: its object's GUID (hex as stored) and its name. */
export interface RenovationFilter {
  readonly guid: string;
  readonly name: string;
}

/** The renovation filter objects (named by their name text). */
export const FILTER_CLASS = "e2230b3e9b5c974b81c4fe065523ffcd";
/** The set that names every filter (its 16-byte GUIDs sit inside it). */
export const SET_CLASS = "13ed39d61f3d88449e8aca46d074a14d";
export const RENOVATION_CLASSES: readonly string[] = [FILTER_CLASS, SET_CLASS];

/** The first length-prefixed UTF-16 name in an object's data, read as a u32 count and its characters. */
export function nameOf(d: Uint8Array, from = 39, max = 120): string | null {
  for (let p = from; p + 4 <= d.length; p++) {
    const n = u32(d, p);
    if (n < 2 || n > max || p + 4 + 2 * n > d.length) continue;
    let s = "";
    let ok = true;
    for (let i = 0; i < n; i++) {
      const c = d[p + 4 + 2 * i] | (d[p + 5 + 2 * i] << 8);
      if (c < 0x20 || c > 0x7e || d[p + 5 + 2 * i] !== 0) {
        ok = false;
        break;
      }
      s += String.fromCharCode(c);
    }
    if (ok && /[A-Za-z]/.test(s)) return s;
  }
  return null;
}

/** The renovation filters in the file, in the order the file keeps them. */
export function readRenovationFilters(objects: ObjectsByClass): RenovationFilter[] {
  const out = wasm.call(6, objectsFor(objects, RENOVATION_READ));
  return out === NO_WASM ? readRenovationFiltersTs(objects) : (out as RenovationFilter[]);
}

/** The classes the renovation readers read: the filters and the set that names them. */
const RENOVATION_READ: ReadonlySet<string> = new Set(RENOVATION_CLASSES);

/** readRenovationFilters in TypeScript (the module's fallback, and the reference its check compares with). */
export function readRenovationFiltersTs(objects: ObjectsByClass): RenovationFilter[] {
  const out: RenovationFilter[] = [];
  for (const o of objects.get(FILTER_CLASS) ?? []) {
    const name = nameOf(o.data);
    if (name) out.push({ guid: o.guid, name });
  }
  return out;
}

/** The filter GUIDs the set object names, in its order (the 16-byte GUIDs that match a filter's own GUID). */
export function setMembers(objects: ObjectsByClass): string[] {
  const out = wasm.call(7, objectsFor(objects, RENOVATION_READ));
  return out === NO_WASM ? setMembersTs(objects) : (out as string[]);
}

/** setMembers in TypeScript (the module's fallback, and the reference its check compares with). */
export function setMembersTs(objects: ObjectsByClass): string[] {
  const filters = new Set((objects.get(FILTER_CLASS) ?? []).map((o: ArchicadObject) => o.guid));
  const set = objects.get(SET_CLASS) ?? [];
  const out: string[] = [];
  for (const o of set) {
    for (let p = 39; p + 16 <= o.data.length; p++) {
      const g = hex(o.data, p, 16);
      if (filters.has(g) && !out.includes(g)) out.push(g);
    }
  }
  return out;
}
