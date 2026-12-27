// The sections of a solid's body record (type 114), and the body's own wireframe for the Parasolid mesher
// (parasolid.ts): the polylines Vectorworks draws its edges with, which it keeps beside the Parasolid data.
// The mesher takes the course of an edge it can't decode from them, and fills a face it can't lay out from
// the edges round it (web/scripts/cadmpeg-wasm/src/wire.rs).

import { f64, u16, u32 } from "./bytes.ts";

const BODY_SECTIONS = 0x5a;
const BODY_BASE = 0x60;
const BODY_SLOTS = 16;

/**
 * A body record's sections, id to [start, end): +0x5a holds 16 (u16 id, u32 offset) slots, offsets
 * counted from +0x60; slot 0 is (number of sections, end offset), unused slots have id 0xffff.
 * Null when they don't read.
 */
export function bodySections(d: Uint8Array): Map<number, [number, number]> | null {
  if (d.length < BODY_SECTIONS + 6 * BODY_SLOTS) return null;
  const count = u16(d, BODY_SECTIONS);
  const end = BODY_BASE + u32(d, BODY_SECTIONS + 2);
  if (count === 0 || count >= BODY_SLOTS || end > d.length) return null;
  const list: [number, number][] = [];
  for (let i = 1; i <= count; i++) {
    const id = u16(d, BODY_SECTIONS + 6 * i);
    if (id !== 0xffff) list.push([id, BODY_BASE + u32(d, BODY_SECTIONS + 6 * i + 2)]);
  }
  list.sort((a, b) => a[1] - b[1]);
  const out = new Map<number, [number, number]>();
  list.forEach(([id, at], i) => out.set(id, [at, i + 1 < list.length ? list[i + 1][1] : end]));
  return out;
}

/** the body's points, its curved edges and its straight ones: each a u16 count and the u32 index of its first point */
const POINTS = 0;
const RUNS = [13, 14];

/** The polylines of the body record `d` in its own frame, each its count of points and then their x, y, z; null when it has none. */
export function bodyWire(d: Uint8Array): Float64Array | null {
  const secs = bodySections(d);
  const at = secs?.get(POINTS);
  if (!secs || !at) return null;
  const n = Math.floor((at[1] - at[0]) / 24);
  const out: number[] = [];
  for (const id of RUNS) {
    const sec = secs.get(id);
    if (!sec) continue;
    for (let p = sec[0]; p + 6 <= sec[1]; p += 6) {
      const count = u16(d, p);
      const first = u32(d, p + 2);
      if (count < 2 || first + count > n) continue;
      out.push(count);
      for (let k = 0; k < 3 * count; k++) out.push(f64(d, at[0] + 24 * first + 8 * k));
    }
  }
  return out.length ? Float64Array.from(out) : null;
}
