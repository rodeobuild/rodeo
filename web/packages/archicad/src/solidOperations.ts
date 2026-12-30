// Archicad's Solid Element Operations, read from the objects ./objects.ts gathers: one element (the target) with
// another (the operator) taken away from it, or only what the two share kept, the operator first swept up or down
// to the end of the model when the operation says so. Walls trimmed under a roof are the target of a subtraction
// with upwards extrusion of the roof; a terrain mesh with a basement cut out of it, of the basement's walls and slabs.
// building.ts makes the cuts (archicadSolidOperations).
//
// The record layout, measured on a private Archicad 23 sample and Graphisoft's 25, 26, 27 and 29 samples (144 bytes in
// every one): the class GUID, the 23-byte object header (its last u32, at byte 35, is the first section's length, 45),
// then the first section:
//
//   39  u16 2, u16 3                    (not read: the same in every record)
//   43  00, u32 a Unix time            when the operation was made, it seems (2023 in the 23 sample; not read)
//   48  u32                            1 to 86, not read (no order of a target's operations: two of one target can share it)
//   52  u32                            1: the operator as it is; 3: swept (by the direction at 76); 0 in two records of
//                                      Graphisoft's m2v (25) sample, not known (counted in `problems`)
//   56  u32                            1: subtract; 2: intersect (keep only what the target shares with the operator)
//   60  16 bytes of 0                   (not read)
//   76  f64                            the sweep's direction: 1 up, -1 down (1, -1 or 0 when not swept, and then not read)
//
// then the links section: a u32 length (56), u16 1, tag 04, the link type 20682368…, a u32 count (2), the target's
// GUID and the operator's, and a 00 byte. A record of another length, link or kind is counted in `problems`.
//
// An element trimmed to a roof (Trim Elements to Roof) is a record of its own, read here too as what cuts it, measured on
// Graphisoft's 26, 27, 28 and 29 samples (124 bytes in every one): the class GUID and the object header (its first
// section 25 bytes long), then
//
//   39  u16 1, u16 1, u16 3, 00         (not read: the same in every record)
//   46  u32                            what is kept of the element: 0 the part under the roof, 2 all of it (a wall that
//                                      stands on the roof). 1 was not seen: the part above it, if the numbers follow
//                                      the API's APITrim_KeepInside, KeepOutside and KeepAll
//   50  u32 2                           the same of the roof, it seems (all of it kept in every record)
//   54  u16 1
//   56  u32, u32                        who made it (0 outside Teamwork) and that user's count (not read)
//
// and the links section at 64, laid out as an operation's: link type 5247399d…, the element's GUID and the roof's. A
// roof joined to a roof is the class c910879173f1ac4aa1d662aa7e7fab80, laid out as a trim is, with link type c1d22f7d…
// and the two roofs' GUIDs (the u32s at 46 and 50 both 1 or both 2, not read). What is trimmed to one of two joined roofs
// is trimmed by the other where the first doesn't reach: a wall can name only one of the
// two, and Archicad's own elevations stop it under both.

import { f64, hex, u32, type ObjectsByClass } from "./objects.ts";

/** The class GUID (hex as stored, the payload's first 16 bytes) of a Solid Element Operation. */
export const SOLID_OPERATION_CLASS = "238ba24755f6fa49b2191511ca52c49a";
/** The link type that names an operation's target and operator. */
const SOLID_OPERATION_LINK = "2068236876e18c4ebe39d5d56a7a71c0";

/** One operation: the target, the operator, and what is done with them. */
export interface SolidOperation {
  readonly guid: string;
  /** the element cut */
  readonly target: string;
  /** the element it is cut by */
  readonly operator: string;
  /** subtract: the operator taken away from the target; intersect: only what the target shares with it kept */
  readonly kind: "subtract" | "intersect";
  /** the operator swept up to the model's top (1) or down to its foot (-1) first, or used as it is (0) */
  readonly sweep: 1 | -1 | 0;
}

/** The class GUID of an element trimmed to a roof. */
export const ROOF_TRIM_CLASS = "67a3ba1d3d55e64c947c8c24a18df8da";
/** The link type that names a trim's element and roof. */
const ROOF_TRIM_LINK = "5247399d89aa96438c3d82238d47921e";

/** An element trimmed to a roof, and what is kept of it: the part under the roof, or all of it. */
export interface RoofTrim {
  readonly guid: string;
  /** the element trimmed */
  readonly target: string;
  readonly roof: string;
  readonly keep: "under" | "all";
}

/** The class GUID of a roof joined to a roof. */
export const ROOF_JOIN_CLASS = "c910879173f1ac4aa1d662aa7e7fab80";
/** The link type that names the two roofs of a join. */
const ROOF_JOIN_LINK = "c1d22f7d93890b4ca924d5ec68ec5248";

/** The file's operations and roof trims, in stored order, and how many records of either couldn't be read. */
export interface SolidOperations {
  readonly operations: readonly SolidOperation[];
  readonly trims: readonly RoofTrim[];
  /** the pairs of roofs joined to each other */
  readonly joins?: readonly (readonly [string, string])[];
  readonly problems: number;
}

/** The Solid Element Operations, roof trims and roof joins of the file's objects (`objects` must hold SOLID_OPERATION_CLASS, ROOF_TRIM_CLASS and ROOF_JOIN_CLASS). */
export function readSolidOperations(objects: ObjectsByClass): SolidOperations {
  const operations: SolidOperation[] = [];
  let problems = 0;
  for (const o of objects.get(SOLID_OPERATION_CLASS) ?? []) {
    const op = operationOf(o.data, o.guid);
    if (op) operations.push(op);
    else problems++;
  }
  const trims: RoofTrim[] = [];
  for (const o of objects.get(ROOF_TRIM_CLASS) ?? []) {
    const trim = trimOf(o.data, o.guid);
    if (trim) trims.push(trim);
    else problems++;
  }
  const joins: [string, string][] = [];
  for (const o of objects.get(ROOF_JOIN_CLASS) ?? []) {
    const join = joinOf(o.data);
    if (join) joins.push(join);
    else problems++;
  }
  return { operations, trims, joins, problems };
}

function joinOf(d: Uint8Array): [string, string] | null {
  const sec = 64;
  if (d.length < sec + 59 || u32(d, sec) < 55 || d[sec + 4] !== 1 || d[sec + 5] !== 0 || d[sec + 6] !== 0x04) return null;
  if (hex(d, sec + 7, 16) !== ROOF_JOIN_LINK || u32(d, sec + 23) !== 2) return null;
  return [hex(d, sec + 27, 16), hex(d, sec + 43, 16)];
}

function trimOf(d: Uint8Array, guid: string): RoofTrim | null {
  if (d.length < 39 || u32(d, 35) !== 25) return null;
  const sec = 64;
  if (sec + 59 > d.length || u32(d, sec) < 55 || d[sec + 4] !== 1 || d[sec + 5] !== 0 || d[sec + 6] !== 0x04) return null;
  if (hex(d, sec + 7, 16) !== ROOF_TRIM_LINK || u32(d, sec + 23) !== 2) return null;
  const keep = u32(d, 46);
  if ((keep !== 0 && keep !== 2) || u32(d, 50) !== 2) return null;
  return { guid, target: hex(d, sec + 27, 16), roof: hex(d, sec + 43, 16), keep: keep === 0 ? "under" : "all" };
}

function operationOf(d: Uint8Array, guid: string): SolidOperation | null {
  if (d.length < 39 || u32(d, 35) !== 45) return null;
  const sec = 84;
  if (sec + 59 > d.length || u32(d, sec) < 55 || d[sec + 4] !== 1 || d[sec + 5] !== 0 || d[sec + 6] !== 0x04) return null;
  if (hex(d, sec + 7, 16) !== SOLID_OPERATION_LINK || u32(d, sec + 23) !== 2) return null;
  const swept = u32(d, 52);
  const kind = u32(d, 56);
  if ((swept !== 1 && swept !== 3) || (kind !== 1 && kind !== 2)) return null;
  const dir = f64(d, 76);
  if (swept === 3 && dir !== 1 && dir !== -1) return null;
  return { guid, target: hex(d, sec + 27, 16), operator: hex(d, sec + 43, 16), kind: kind === 1 ? "subtract" : "intersect", sweep: swept === 3 ? (dir as 1 | -1) : 0 };
}
