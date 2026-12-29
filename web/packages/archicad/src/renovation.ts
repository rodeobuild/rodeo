// Renovation in an Archicad 23-30 project: its filters, the status of each element and the filter the project is shown with.
//
// A filter ("00 Show All Elements", "01 Existing Plan", "02 Demolition Plan", "03 After Demolition", "04 Change Plan", "05 New
// Construction", "06 Planned Status" and "All Relevant Filters", which stands for an element tied to no filter of its own) is one
// object of FILTER_CLASS: its name (01 00, a u32 count, UTF-16) 23 bytes into its data, then a u32 3 and a byte for each status, in the
// order Existing, New, To be demolished: 0 shows its elements, 1 shows them in the filter's own way, 2 hides them. The
// set object (SET_CLASS) names the filters by their GUIDs.
//
// An element's status: one object of STATUS_CLASS for each, its key 20 bytes into its data (STATUS_KEYS), links the elements that
// have it (K_MEMBER, a list). An Existing element is in none: the project's default isn't stored. A fourth key holds the
// elements that have no status (grid lines, markers).
//
// The filter in use: each item of the navigator's project map has the settings it was last shown with, an object its node owns
// (K_NODE_SETTINGS) and that a FILTER_USE_CLASS object, linking a filter too, belongs to. All of a project's stories name one filter.
//
// Checked on the drawings Archicad keeps of each element in each section, elevation and 3D document (geometry.ts), which say
// when the view doesn't show it: in Jooste House and a course's Archicad 25 project all 86 drawings of elements to be demolished are
// hidden, as their views' filters have it, and the two views of Jooste House last drawn with "01 Existing Plan" hide each of
// their 1,801 new elements and show the existing ones; no view shows an element its filter hides.

import { NO_WASM } from "@rodeo.build/format";
import type { ArchicadLayer } from "./attributes.ts";
import { linksOf } from "./construction.ts";
import { type ArchicadObject, type ObjectsByClass, OBJECT_DATA, u32, hex, utf16At } from "./objects.ts";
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

// ---- what the filter in use hides ----------------------------------------------------------------

/** One object for each status, linking the elements that have it. */
export const STATUS_CLASS = "bc5a56da9f4c044bac591c7ebac80cc9";
/** The filter that a view's settings use. */
export const FILTER_USE_CLASS = "d929163d0460a243ac6f13fc633bd933";
const STORY_ITEM_CLASS = "e49c0035c5183347a0163315aaa3ea70";
const NAVIGATOR_NODE_CLASS = "918a8d050b97e54eb8082c7aaae75328";

/** The classes readRenovation reads. */
export const RENOVATION_USE_CLASSES: readonly string[] = [FILTER_CLASS, STATUS_CLASS, FILTER_USE_CLASS, STORY_ITEM_CLASS, NAVIGATOR_NODE_CLASS];

const K_MEMBER = "afa867f322cd41499dc271def6f2d0a9";
const K_ITEM_NODE = "b49a2580d8ba1e468ade1da4d0109d58";
const K_NODE_SETTINGS = "23e52b0ea0d0b64a8ff40a6ba7f0a15b";
const K_USE_SETTINGS = "b10b3ace4812124b99f4e78c83913fef";
const K_USE_FILTER = "2affd886e577284ea86aecf47f325bdd";

/** The statuses in a filter's order, by the key of the object that lists their elements (Existing's stays empty), and their names. */
const STATUS_KEYS: readonly string[] = ["c44660b10acfaf4cadfc5735dc11300b", "83fa8b04bab36b4fa6fbe61fea6b4fd8", "0216b41a8ab4134cada588efe20187e2"];
const NO_STATUS_KEY = "7365d4657e20c148a6bd9150f5a3302a";
const STATUS_NAMES: readonly string[] = ["Existing", "New", "To Be Demolished"];
const EXISTING = 0;
const HIDES = 2;

/** What the project's renovation filter hides. */
export interface Renovation {
  /** the statuses it hides (0 Existing, 1 New, 2 To be demolished) */
  readonly hides: readonly number[];
  /** each element's status, -1 for one that has none; an Existing element isn't listed */
  readonly statuses: ReadonlyMap<string, number>;
}

const linked = (d: Uint8Array, type: string): string | undefined => linksOf(d).find((l) => l.type === type)?.targets[0];

/** The renovation filter the project's stories are shown with, when it hides elements the project has; none otherwise. */
export function readRenovation(objects: ObjectsByClass): Renovation | undefined {
  const nodes = new Map((objects.get(NAVIGATOR_NODE_CLASS) ?? []).map((o) => [o.guid, o.data]));
  const filters = new Map((objects.get(FILTER_CLASS) ?? []).map((o) => [o.guid, o.data]));
  const uses = new Map<string, string>();
  for (const o of objects.get(FILTER_USE_CLASS) ?? []) {
    const settings = linked(o.data, K_USE_SETTINGS);
    const filter = linked(o.data, K_USE_FILTER);
    if (settings && filter) uses.set(settings, filter);
  }
  let filter: Uint8Array | undefined;
  for (const item of objects.get(STORY_ITEM_CLASS) ?? []) {
    const node = nodes.get(linked(item.data, K_ITEM_NODE) ?? "");
    filter = node && filters.get(uses.get(linked(node, K_NODE_SETTINGS) ?? "") ?? "");
    if (filter) break;
  }
  const name = filter && utf16At(filter, OBJECT_DATA + 23);
  if (!filter || !name || name.end + 7 > filter.length || u32(filter, name.end) !== STATUS_KEYS.length) return undefined;
  const hidden = STATUS_KEYS.flatMap((_, i) => (filter[name.end + 4 + i] === HIDES ? [i] : []));
  if (!hidden.length) return undefined;
  const statuses = new Map<string, number>();
  for (const o of objects.get(STATUS_CLASS) ?? []) {
    if (o.data.length < OBJECT_DATA + 36) continue;
    const key = hex(o.data, OBJECT_DATA + 20, 16);
    const status = STATUS_KEYS.indexOf(key);
    if (status < 0 && key !== NO_STATUS_KEY) continue;
    for (const l of linksOf(o.data)) if (l.type === K_MEMBER) for (const guid of l.targets) statuses.set(guid, status);
  }
  const has = new Set(statuses.values());
  const hides = hidden.filter((s) => s === EXISTING || has.has(s));
  return hides.length ? { hides, statuses } : undefined;
}

type Layers = { readonly layers: readonly ArchicadLayer[] };

/** The first index past the file's layers: the layers of what the filter hides follow it. */
const layersFrom = (a: Layers): number => a.layers.reduce((n, l) => Math.max(n, l.index), 0) + 1;

/** The attributes with a hidden layer more for each status the filter hides, which its elements are put on (onRenovationLayers). */
export function withRenovationLayers<T extends Layers>(a: T, renovation: Renovation | undefined): T {
  if (!renovation) return a;
  const from = layersFrom(a);
  const added = renovation.hides.map((s, i) => ({ guid: "", index: from + i, name: `Renovation-${STATUS_NAMES[s]}`, hidden: true, locked: false, wireframe: false, intersectionGroup: 0, renovation: true }));
  return { ...a, layers: [...a.layers, ...added] };
}

/** The layer of an element the filter hides, by its GUID; undefined for one it shows. `a` is the file's attributes, before withRenovationLayers. */
export function renovationLayerOf(a: Layers, renovation: Renovation | undefined): ((guid: string) => number | undefined) | undefined {
  if (!renovation) return undefined;
  const from = layersFrom(a);
  return (guid) => {
    const at = renovation.hides.indexOf(renovation.statuses.get(guid) ?? EXISTING);
    return at < 0 ? undefined : from + at;
  };
}

/** A decoder's reading with the elements the filter hides on their status's layer, in each of its lists whose items have a layer. */
export function onRenovationLayers<T extends object>(read: T, layerOf: ((guid: string) => number | undefined) | undefined): T {
  if (!layerOf) return read;
  const out = { ...read } as Record<string, unknown>;
  for (const [key, list] of Object.entries(read)) {
    if (!Array.isArray(list)) continue;
    out[key] = list.map((e: { guid?: unknown; layer?: unknown }) => {
      const layer = typeof e?.guid === "string" && "layer" in e ? layerOf(e.guid) : undefined;
      return layer === undefined ? e : { ...e, layer };
    });
  }
  return out as T;
}

/** The three steps on their own, for the module's check (operation 43): what a file's records leave of its layers and of one decoder's reading. */
export function renovationStepsTs<T extends Layers, U extends object>(objects: ObjectsByClass, attributes: T, read: U): { attributes: T; read: U } {
  const renovation = readRenovation(objects);
  return { attributes: withRenovationLayers(attributes, renovation), read: onRenovationLayers(read, renovationLayerOf(attributes, renovation)) };
}
