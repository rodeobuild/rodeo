// Archicad's mesh triangulation cache (class b898e0c2…, 2026-12-07). Every mesh (class 46ee2f8f…) owns
// one: the mesh links to it by link type f876b988… (tag 11, one target), and the cache links back to
// its mesh. Measured on the 88 meshes of the 10 public samples that have meshes (Archicad 25, 27, 28, 29 and 30):
// all 88 have one, of 756 to 67,956 bytes.
//
// The payload is the class GUID, the 23-byte object header, then the class data from byte 39. A u32
// count of vertices sits at byte 44; the vertices follow at 48, 24 bytes each (x, y, z as f64, the
// heights above the mesh's level, as the mesh's own outline and level points give them). In Archicad
// 25 to 29 the count is the mesh's outline vertices plus its level points (75 of the 75 such caches), the
// outline vertices first, in the mesh's order, then the level points. In the German Archicad 30 demo the
// table is the whole outline loop (its kind-12 edges pass through every vertex, see the triangles below),
// and the outline vertices are not in the outline order, so they are found by their xy.
// After the table come the edge records, and from them the triangles (readMeshCacheTriangles): the
// triangles of the cache tile the outline, and readMesh uses them where they tile the mesh's own
// outline (trianglesCoverOutline). The 12-byte lists of signed edge ids before the edges are not read.

import { f64, hex, u32 } from "./objects.ts";

/** The class GUID of a mesh triangulation cache (hex as stored). */
export const MESH_CACHE_CLASS = "b898e0c2e9a8bb4696c57200ead406f5";

/** The link type from a mesh to its cache (tag 11, one target). */
export const MESH_CACHE_LINK = "f876b988fd101e41891a5ecca8c7b2a7";

/** Byte offset of the vertex count (u32) in a cache payload. */
const COUNT_AT = 44;
/** Byte offset of the first vertex (x, y, z as f64). */
const FIRST_VERTEX = 48;
/** Bytes per vertex. */
const VERTEX_BYTES = 24;

/** A vertex of a mesh cache: its plan position and its height (metres, as the mesh's own heights). */
export interface CacheVertex {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/**
 * The vertex table of a mesh triangulation cache payload (the class GUID first), or null when the
 * payload is not a cache of this layout or its count runs past the end of the payload.
 */
export function readMeshCacheVertices(d: Uint8Array): CacheVertex[] | null {
  if (d.length < FIRST_VERTEX || hex(d, 0, 16) !== MESH_CACHE_CLASS) return null;
  const n = u32(d, COUNT_AT);
  if (n === 0 || FIRST_VERTEX + VERTEX_BYTES * n > d.length) return null;
  const out: CacheVertex[] = [];
  for (let k = 0; k < n; k++) {
    const o = FIRST_VERTEX + VERTEX_BYTES * k;
    out.push({ x: f64(d, o), y: f64(d, o + 8), z: f64(d, o + 16) });
  }
  return out;
}

/**
 * The height the cache gives the vertex at plan position (x, y), or undefined when the table has no
 * vertex there. Positions are matched exactly: the cache stores the mesh's own outline coordinates.
 */
export function cacheHeightAt(vertices: readonly CacheVertex[], x: number, y: number): number | undefined {
  const v = vertices.find((p) => Math.abs(p.x - x) < 1e-9 && Math.abs(p.y - y) < 1e-9);
  return v?.z;
}

// ---- the triangles ------------------------------------------------------------------------------
//
// After the vertex table comes a run of edge records, each seven i32 words [kind, sideA, sideB, from,
// to, -1, -1] and sometimes an eighth word, 1 (some records are followed straight by the next one).
// The kind is 12 on the outline and 0 or
// 2 inside (a diagonal); sideA and sideB are the ids of the triangles on each side of the edge, -1
// where there is none (an outline edge has one triangle). The vertex indices `from` and `to` index
// the vertex table. Each triangle has an id, and its three edges are the edges that name it; the
// three vertices are the ends of those edges. The records are found by scanning the words for the
// -1, -1 pair and a kind of 0, 2 or 12, and every triangle must be named by exactly three edges and
// have three vertices, or the cache is not read (null). The link block at the end of the payload
// (36 bytes, its length a u32 at length - 40) is left out of the scan.
//
// A kind-4 record is an interior edge too (both sides are triangles), but its two words after the
// ends are not -1, -1: they hold two small ids (seen as 0 and 1, 1 and 2, 2 and 3, 5 and 6, 7 and 8,
// 9 and 10). Without it the triangles on its two sides are named by only two edges, so four caches
// do not group: the Archicad 25 15-vertex terrain (m2v, 3 kind-4 edges), the Archicad 29 39-vertex
// terrain (MEP Designer, 9), the Archicad 28 8-vertex terrain and the Archicad 30 10-vertex terrain
// (one each). The reader takes a kind-4 record only where both its sides are triangle ids and it does
// not start inside a record already read, which is how a kind-4 record's own words are kept from
// reading as a record one word on. Of the 79 meshes of the samples, the 14 kind-4 edges are read in
// these four caches only, and all 79 caches group.

/** An edge record of a mesh triangulation cache. */
export interface CacheEdge {
  readonly kind: number;
  /** the triangle ids on each side (-1 for none) */
  readonly sideA: number;
  readonly sideB: number;
  /** the two vertex indices (into the vertex table) */
  readonly from: number;
  readonly to: number;
}

/** The edge records of a cache payload with `n` vertices, in file order. */
export function readMeshCacheEdges(d: Uint8Array, n: number): CacheEdge[] {
  const out: CacheEdge[] = [];
  const dv = new DataView(d.buffer, d.byteOffset, d.byteLength);
  const end = d.length - 40;
  // the end of the last record read: a window inside it is part of that record, not a record (a kind-4
  // record's own words can read as a kind-4 record one word on)
  let next = FIRST_VERTEX + VERTEX_BYTES * n;
  for (let o = next; o + 28 <= end; o += 4) {
    if (o < next) continue;
    const kind = dv.getInt32(o, true);
    if (kind !== 0 && kind !== 2 && kind !== 4 && kind !== 12) continue;
    const sideA = dv.getInt32(o + 4, true);
    const sideB = dv.getInt32(o + 8, true);
    const from = dv.getInt32(o + 12, true);
    const to = dv.getInt32(o + 16, true);
    if (kind === 4) {
      // an interior edge of two triangles, with two ids after its ends (see above)
      if (sideA < 0 || sideB < 0) continue;
    } else if (dv.getInt32(o + 20, true) !== -1 || dv.getInt32(o + 24, true) !== -1) continue;
    if (from < 0 || from >= n || to < 0 || to >= n || from === to || sideA === sideB) continue;
    out.push({ kind, sideA, sideB, from, to });
    next = o + 28;
  }
  return out;
}

/**
 * The triangles of a mesh triangulation cache, as vertex-index triples, or null when the edge records
 * do not group into triangles (every triangle id named by three edges, with three vertices).
 */
export function readMeshCacheTriangles(d: Uint8Array): number[][] | null {
  const verts = readMeshCacheVertices(d);
  if (!verts) return null;
  const edges = readMeshCacheEdges(d, verts.length);
  const byId = new Map<number, CacheEdge[]>();
  for (const e of edges)
    for (const id of [e.sideA, e.sideB]) {
      if (id === -1) continue;
      byId.set(id, [...(byId.get(id) ?? []), e]);
    }
  const out: number[][] = [];
  for (const es of byId.values()) {
    if (es.length !== 3) return null;
    const vs = [...new Set(es.flatMap((e) => [e.from, e.to]))].sort((p, q) => p - q);
    if (vs.length !== 3) return null;
    out.push(vs);
  }
  return out;
}

/**
 * The outline loop of a mesh triangulation cache: its kind-12 edges (the outline, one triangle on one
 * side) joined end to end into one closed loop through every vertex of the table, as vertex indices in
 * loop order. Null when the outline edges do not make such a loop (fewer than three vertices, a vertex
 * not on exactly two outline edges, or a second loop). In the German Archicad 30 demo, where a terrain's
 * outline has arc edges, the loop is Archicad's own tessellation of those arcs.
 */
export function readMeshCacheOutline(d: Uint8Array): number[] | null {
  const verts = readMeshCacheVertices(d);
  if (!verts || verts.length < 3) return null;
  const n = verts.length;
  const outline = readMeshCacheEdges(d, n).filter((e) => e.kind === 12);
  if (outline.length !== n) return null;
  const nbrs = new Map<number, number[]>();
  for (const e of outline) {
    nbrs.set(e.from, [...(nbrs.get(e.from) ?? []), e.to]);
    nbrs.set(e.to, [...(nbrs.get(e.to) ?? []), e.from]);
  }
  if (nbrs.size !== n || [...nbrs.values()].some((v) => v.length !== 2)) return null;
  const loop = [0];
  let prev = -1;
  let cur = 0;
  for (;;) {
    const [a, b] = nbrs.get(cur)!;
    const next = a !== prev ? a : b;
    if (next === 0) break;
    loop.push(next);
    prev = cur;
    cur = next;
    if (loop.length > n) return null;
  }
  return loop.length === n ? loop : null;
}

/**
 * Whether the cache's triangles tile the outline: every vertex index is in the table, and their plan
 * areas add up to the outline's area less its holes (the first contour less the others), within 1e-6
 * of it. A cache whose triangles do not add up is not used; the mesh is triangulated by Rodeo instead.
 */
export function trianglesCoverOutline(triangles: readonly (readonly number[])[], verts: readonly CacheVertex[], contours: readonly (readonly { readonly x: number; readonly y: number }[])[]): boolean {
  if (contours.length === 0) return false;
  const area = (c: readonly { readonly x: number; readonly y: number }[]): number => {
    let s = 0;
    for (let i = 0; i < c.length; i++) {
      const a = c[i];
      const b = c[(i + 1) % c.length];
      s += a.x * b.y - b.x * a.y;
    }
    return Math.abs(s) / 2;
  };
  const want = area(contours[0]) - contours.slice(1).reduce((s, c) => s + area(c), 0);
  if (!(want > 0)) return false;
  let got = 0;
  for (const t of triangles) {
    if (t.length !== 3 || t.some((i) => !Number.isInteger(i) || i < 0 || i >= verts.length)) return false;
    got += area([verts[t[0]], verts[t[1]], verts[t[2]]]);
  }
  return Math.abs(got - want) <= 1e-6 * want;
}
