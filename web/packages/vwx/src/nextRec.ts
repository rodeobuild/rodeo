// Rec.hasNext without a BigInt. The getter reads the u64 at +0x08 and compares it with 0n, which makes a BigInt for each
// read: an object's walk and its aux scans read it for every child, a mesh's thousands of faces included. The u64 is 0
// exactly when its eight bytes are, so a Rec's bytes are read instead. Anything else (a checks' made-up record, whose
// hasNext is a plain value) gives its hasNext as it always did.
import { Rec } from "./records.ts";

/** Rec.hasNext: whether the record has a next sibling marker (+0x08 is not zero). */
export function hasNextOf(r: Rec): boolean {
  if (!(r instanceof Rec)) return (r as unknown as { hasNext: boolean }).hasNext;
  const d = r.data;
  // a record too short for the marker gives what the getter does
  if (d.length < 0x10) return r.hasNext;
  return (d[8] | d[9] | d[10] | d[11] | d[12] | d[13] | d[14] | d[15]) !== 0;
}
