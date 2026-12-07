// Archicad's mesh triangulation cache (class b898e0c2…, 2026-12-07). Every mesh (class 46ee2f8f…) owns
// one: the mesh links to it by link type f876b988… (tag 11, one target), and the cache links back to
// its mesh. Measured on the 88 meshes of the 10 public samples that have meshes (Archicad 25, 27, 28, 29 and 30):
// all 88 have one, of 756 to 67,956 bytes.
//
// The payload is the class GUID, the 23-byte object header, then the class data from byte 39. A u32
// count of vertices sits at byte 44; the vertices follow at 48, 24 bytes each (x, y, z as f64, the
// heights above the mesh's level, as the mesh's own outline and level points give them). The vertex
// count is the mesh's outline vertices plus its level points in every Archicad 25 to 29 cache (75 of
// the 75 such caches), and the outline vertices come first, in the mesh's order, then the level
// points, in the mesh's order. In the Archicad 30 German demo the count is larger (the cache holds
// vertices beyond the outline and level points, not yet identified) and the outline vertices are all
// in the table but not in order, so they are found by their xy. The triangle list after the vertices
// is not decoded yet (see docs/formats/pln.md, Next), so the import draws no triangles from the cache.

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
