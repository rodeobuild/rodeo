// A mesh's plan lines (model.ts's meshPlanThrough), made without a string or an array for each corner and side.
// The object index finds every mesh's plan lines when it is built, so after a big import (600,000 faces) it spent
// 1.4 s here, most of it in the `x,y,z` text keyed for each corner and the `p,q` text for each side.
//
// The same numbers in the same order as before: points at one place (their coordinates times 1,000, rounded, equal
// as the text of those numbers was: -0 as 0, NaN as NaN) are the first of them, met in the faces' order; a face's
// normal is Newell's on those points; the sides are kept in the order first met, each with the corners it was first
// met with, and with the normals of the first two faces that have it and their count. importPlace.check.ts holds
// it to the code it replaced.

import { u16, u32 } from "./bytes.ts";

const MESH_FACE = 41;

/** What meshPlanLines reads of each of the mesh's records. */
interface Child {
  readonly type: number;
  readonly data: Uint8Array;
}

const F64 = new Float64Array(1);
const U32_OF_F64 = new Uint32Array(F64.buffer);

/** A hash of a number, alike for numbers whose text is alike (0 and -0, every NaN). */
function hashOf(v: number, h: number): number {
  if (v !== v) return Math.imul(h ^ 0x7ff80000, 0x85ebca77);
  F64[0] = v + 0;
  return Math.imul(h ^ U32_OF_F64[0] ^ Math.imul(U32_OF_F64[1], 0x27d4eb2d), 0x9e3779b1);
}

/** A face's corner `i`: its vertex's index, from 0 (u32 less 1, so -1 for none). */
function corner(fd: Uint8Array, i: number): number {
  const o = 0xce + 4 * i;
  return (fd[o] | (fd[o + 1] << 8) | (fd[o + 2] << 16)) + fd[o + 3] * 0x1000000 - 1;
}

/** Two numbers whose text is the same: equal, or both NaN. */
function same(a: number, b: number): boolean {
  return a === b || (a !== a && b !== b);
}

/**
 * meshPlanThrough(r, place) for a mesh record `d` and its records `children`: its rims, sharp folds and the edges
 * where it turns away, four numbers a line, with its points placed by `place` first (none: as stored); null when
 * it has no vertices.
 */
export function meshPlanLines(d: Uint8Array, children: readonly Child[], place: readonly number[] | null, crease: number): Float64Array | null {
  const n = d.length >= 0xd4 ? u32(d, 0xd0) : 0;
  if (!(n > 0 && 0xd4 + 28 * n <= d.length)) return null;
  // each vertex placed, as `at` gave it, read when first needed
  const xyz = new Float64Array(3 * n);
  const read = new Uint8Array(n);
  const view = new DataView(d.buffer, d.byteOffset, d.byteLength);
  const at = (i: number): number => {
    if (read[i] === 0) {
      read[i] = 1;
      const o = 0xd4 + 28 * i;
      // f64(d, o), read in place
      const x = view.getFloat64(o, true);
      const y = view.getFloat64(o + 8, true);
      const z = view.getFloat64(o + 16, true);
      if (!place) {
        xyz[3 * i] = x;
        xyz[3 * i + 1] = y;
        xyz[3 * i + 2] = z;
      } else {
        const m = place;
        xyz[3 * i] = x * m[0] + y * m[3] + z * m[6] + m[9];
        xyz[3 * i + 1] = x * m[1] + y * m[4] + z * m[7] + m[10];
        xyz[3 * i + 2] = x * m[2] + y * m[5] + z * m[8] + m[11];
      }
    }
    return 3 * i;
  };

  // points at one place are one point: the first met at each rounded place
  let placeSize = 16;
  while (placeSize < 2 * Math.min(n, 1 << 22)) placeSize *= 2;
  let placeTable = new Int32Array(placeSize);
  // each place's rounded coordinates, and the first vertex met there
  const keys: number[] = [];
  const firsts: number[] = [];
  const merged = new Int32Array(n).fill(-1);
  const keyHash = (rx: number, ry: number, rz: number): number => {
    let h = hashOf(rx, 0x165667b1);
    h = hashOf(ry, h);
    h = hashOf(rz, h);
    return h ^ (h >>> 15);
  };
  const placeOf = (i: number): number => {
    const known = merged[i];
    if (known >= 0) return known;
    const o = at(i);
    const rx = Math.round(xyz[o] * 1000);
    const ry = Math.round(xyz[o + 1] * 1000);
    const rz = Math.round(xyz[o + 2] * 1000);
    const mask = placeTable.length - 1;
    for (let s = keyHash(rx, ry, rz) & mask; ; s = (s + 1) & mask) {
      const e = placeTable[s];
      if (e === 0) {
        const id = firsts.length;
        firsts.push(i);
        keys.push(rx, ry, rz);
        placeTable[s] = id + 1;
        if (2 * (id + 1) > mask) {
          const bigger = new Int32Array(placeTable.length * 2);
          const bm = bigger.length - 1;
          for (let u = 0; u <= id; u++) {
            let t = keyHash(keys[3 * u], keys[3 * u + 1], keys[3 * u + 2]) & bm;
            while (bigger[t] !== 0) t = (t + 1) & bm;
            bigger[t] = u + 1;
          }
          placeTable = bigger;
        }
        merged[i] = i;
        return i;
      }
      const k = 3 * (e - 1);
      if (same(keys[k], rx) && same(keys[k + 1], ry) && same(keys[k + 2], rz)) {
        const first = firsts[e - 1];
        merged[i] = first;
        return first;
      }
    }
  };

  // the sides, in the order first met: their corners then, how many faces have them, and the first two faces' normals
  const sideP: number[] = [];
  const sideQ: number[] = [];
  const sideCount: number[] = [];
  const normals: number[] = [];
  // room for about two sides a face (a mesh's sides are mostly shared by two faces), grown when full
  let sideSize = 16;
  while (sideSize < 4 * Math.min(children.length, 1 << 21)) sideSize *= 2;
  let sideTable = new Int32Array(sideSize);
  const sideHash = (lo: number, hi: number): number => {
    const h = Math.imul(Math.imul(lo, 0x9e3779b1) ^ hi, 0x85ebca77);
    return h ^ (h >>> 15);
  };
  const corners: number[] = [];
  for (const f of children) {
    if (f.type !== MESH_FACE || f.data.length < 0xce) continue;
    const fd = f.data;
    const k = u16(fd, 0xcc);
    if (k < 3 || 0xce + 4 * k > fd.length) continue;
    let ok = true;
    for (let i = 0; i < k; i++) {
      const c = corner(fd, i);
      if (c < 0 || c >= n) {
        ok = false;
        break;
      }
    }
    if (!ok) continue;
    corners.length = k;
    for (let i = 0; i < k; i++) corners[i] = placeOf(corner(fd, i));
    // its normal, by Newell's method
    let nx = 0;
    let ny = 0;
    let nz = 0;
    for (let i = 0; i < k; i++) {
      const a = at(corners[i]);
      const b = at(corners[(i + 1) % k]);
      nx += (xyz[a + 1] - xyz[b + 1]) * (xyz[a + 2] + xyz[b + 2]);
      ny += (xyz[a + 2] - xyz[b + 2]) * (xyz[a] + xyz[b]);
      nz += (xyz[a] - xyz[b]) * (xyz[a + 1] + xyz[b + 1]);
    }
    const size = Math.hypot(nx, ny, nz) || 1;
    const n0 = nx / size;
    const n1 = ny / size;
    const n2 = nz / size;
    for (let i = 0; i < k; i++) {
      const p = corners[i];
      const q = corners[(i + 1) % k];
      if (p === q) continue;
      const lo = p < q ? p : q;
      const hi = p < q ? q : p;
      const mask = sideTable.length - 1;
      let s = sideHash(lo, hi) & mask;
      let side = -1;
      for (; ; s = (s + 1) & mask) {
        const e = sideTable[s];
        if (e === 0) break;
        const t = e - 1;
        if ((sideP[t] < sideQ[t] ? sideP[t] : sideQ[t]) === lo && (sideP[t] < sideQ[t] ? sideQ[t] : sideP[t]) === hi) {
          side = t;
          break;
        }
      }
      if (side >= 0) {
        if (sideCount[side]++ === 1) {
          normals[6 * side + 3] = n0;
          normals[6 * side + 4] = n1;
          normals[6 * side + 5] = n2;
        }
        continue;
      }
      const t = sideP.length;
      sideP.push(p);
      sideQ.push(q);
      sideCount.push(1);
      normals.push(n0, n1, n2, 0, 0, 0);
      sideTable[s] = t + 1;
      if (2 * (t + 1) > mask) {
        const bigger = new Int32Array(sideTable.length * 2);
        const bm = bigger.length - 1;
        for (let u = 0; u <= t; u++) {
          const a = sideP[u] < sideQ[u] ? sideP[u] : sideQ[u];
          const b = sideP[u] < sideQ[u] ? sideQ[u] : sideP[u];
          let w = sideHash(a, b) & bm;
          while (bigger[w] !== 0) w = (w + 1) & bm;
          bigger[w] = u + 1;
        }
        sideTable = bigger;
      }
    }
  }
  const ends: number[] = [];
  for (let t = 0; t < sideP.length; t++) {
    if (sideCount[t] === 2) {
      const o = 6 * t;
      const sharp = Math.abs(normals[o] * normals[o + 3] + normals[o + 1] * normals[o + 4] + normals[o + 2] * normals[o + 5]) < crease;
      if (!sharp && normals[o + 2] * normals[o + 5] > 0) continue;
    }
    const a = at(sideP[t]);
    const b = at(sideQ[t]);
    ends.push(xyz[a], xyz[a + 1], xyz[b], xyz[b + 1]);
  }
  return Float64Array.from(ends);
}
