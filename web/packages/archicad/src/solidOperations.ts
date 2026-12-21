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

/** The file's operations, in stored order, and how many records couldn't be read. */
export interface SolidOperations {
  readonly operations: readonly SolidOperation[];
  readonly problems: number;
}

/** The Solid Element Operations of the file's objects (`objects` must hold SOLID_OPERATION_CLASS). */
export function readSolidOperations(objects: ObjectsByClass): SolidOperations {
  const operations: SolidOperation[] = [];
  let problems = 0;
  for (const o of objects.get(SOLID_OPERATION_CLASS) ?? []) {
    const op = operationOf(o.data, o.guid);
    if (op) operations.push(op);
    else problems++;
  }
  return { operations, problems };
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
