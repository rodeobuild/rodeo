// MicroStation V8 meshes: a mesh header (type 105) whose components are matrix headers (type 101), each followed
// by its matrix data element, of integers (102) or of doubles (103). cadkit keeps them as unknown records. Their
// layout is measured on the public file v8_meshdata.dgn (flywave/go-dgn's test data, 9 meshes), not taken from
// a specification:
//
// - The mesh header's u32 at byte 104 counts its component elements (12: six matrix headers and their data) and
//   the u32 at byte 108 is its style: 1, indexed face loops, the only one seen. Its components come in pairs, a
//   matrix header and then its list.
// - A matrix header's five u32s from byte 108 are the values per item (3 for x, y, z; 2 for u, v; 1 for an
//   index), 1, the tag (what the list holds), -1 for an index list and 0 for a data list, and the tag of the
//   index list that indexes a data list (0 for an index list). The tags seen: 2 vertex coordinates (indexed by
//   1, face loops to vertices), 4 normals (indexed by 3), 6 u, v parameters (indexed by 5).
// - A matrix data element is a 120-byte header, the values, then 4 spare bytes; the u32 at byte 104 counts the
//   values. Vertex coordinates are in UORs.
// - A face loop list is a run of 1-based vertex numbers, each face ended by a 0; a negative number marks the
//   edge from that vertex as not drawn, and still names the vertex.
//
// A mesh is drawn from its vertex coordinates (tag 2) and its face loops (tag 1). Its normals and parameters are
// read past (Rodeo's meshes keep no normals or texture coordinates from a DGN).

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

/** One matrix data element, as cadkit keeps it, with the tag its matrix header gives it. */
export interface V8MatrixList {
  /** what the list holds, from its matrix header (2 vertex coordinates, 1 face loops to vertices, ...); null when it had no header */
  readonly tag: number | null;
  readonly type: 102 | 103;
  readonly bytes: Uint8Array;
}

/** One mesh: its style from its mesh header (null when it had none) and its lists in file order. */
export interface V8MeshElement {
  readonly style: number | null;
  readonly lists: readonly V8MatrixList[];
}

/** One surface read: the mesh it came from, and its faces. */
export interface V8Surface {
  /** the index, in the meshes given, of the mesh */
  readonly mesh: number;
  /** every face a flat x, y, z list of its corners, in master units */
  readonly faces: readonly (readonly number[])[];
}

/** What the meshes of a model make: the surfaces read, and what was left out. */
export interface V8MeshRead {
  readonly surfaces: readonly V8Surface[];
  /** faces naming a vertex the mesh does not hold or of fewer than three corners, and meshes that could not be read whole, left out */
  readonly skipped: number;
}

/** The mesh header's style for indexed face loops, the one read. */
export const STYLE_FACE_LOOPS = 1;
/** The matrix header's tag for vertex coordinates. */
export const TAG_VERTICES = 2;
/** The matrix header's tag for face loops to vertex numbers. */
export const TAG_FACE_LOOPS = 1;

/** Where a matrix data element's values start; the u32 at byte 104 counts them. */
const PAYLOAD_AT = 120;
const COUNT_AT = 104;
/** The spare bytes after the values. */
const TRAILER = 4;

/** A mesh header's style (the u32 at byte 108), or null when the record is too short. */
export function meshStyleOf(bytes: Uint8Array): number | null {
  if (bytes.length < 112) return null;
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(108, true);
}

/** A matrix header's tag (the u32 at byte 116), or null when the record is too short. */
export function matrixTagOf(bytes: Uint8Array): number | null {
  if (bytes.length < 120) return null;
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(116, true);
}

/** A matrix data element's values, or null when its size does not match its count. */
export function valuesOf(list: V8MatrixList): number[] | null {
  const width = list.type === 103 ? 8 : 4;
  const b = list.bytes;
  if (b.length < PAYLOAD_AT + TRAILER) return null;
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const size = b.length - PAYLOAD_AT - TRAILER;
  const count = view.getUint32(COUNT_AT, true);
  if (size % width !== 0 || size / width !== count) return null;
  const out: number[] = [];
  for (let i = 0; i < count; i++) out.push(width === 8 ? view.getFloat64(PAYLOAD_AT + i * 8, true) : view.getInt32(PAYLOAD_AT + i * 4, true));
  return out;
}

/**
 * The faces of a face loop list over vertex coordinates `coords` (x, y, z in UORs): each face a flat x, y, z list
 * in master units. A face naming a vertex the list does not hold, or of fewer than three corners, is left out and
 * counted in `bad`.
 */
export function facesOf(loops: readonly number[], coords: readonly number[], uorPerMaster: number): { faces: number[][]; bad: number } {
  const vertices = coords.length / 3;
  const faces: number[][] = [];
  let bad = 0;
  let run: number[] = [];
  let broken = false;
  const close = (): void => {
    if (run.length === 0 && !broken) return;
    if (run.length >= 3 && !broken) faces.push(run.flatMap((v) => [coords[(v - 1) * 3] / uorPerMaster, coords[(v - 1) * 3 + 1] / uorPerMaster, coords[(v - 1) * 3 + 2] / uorPerMaster]));
    else bad++;
    run = [];
    broken = false;
  };
  for (const raw of loops) {
    if (raw === 0) {
      close();
      continue;
    }
    const v = Math.abs(raw);
    if (v > vertices) broken = true;
    run.push(v);
  }
  // a face not ended by its 0 at the list's end is still read as a face
  close();
  return { faces, bad };
}

/**
 * The surfaces of a model's meshes, in master units (`uorPerMaster` UORs to one). A mesh of indexed face loops
 * gives one surface from its vertex coordinates (tag 2) and its face loops (tag 1). A mesh of another style, one
 * missing either list, or one whose list sizes don't match their counts, is counted as skipped. Never throws.
 */
export function readV8MeshSurfaces(meshes: readonly V8MeshElement[], uorPerMaster: number): V8MeshRead {
  const surfaces: V8Surface[] = [];
  let skipped = 0;
  if (!(uorPerMaster > 0) || !Number.isFinite(uorPerMaster)) return { surfaces, skipped: meshes.length };
  meshes.forEach((mesh, index) => {
    const vertexList = mesh.lists.find((l) => l.tag === TAG_VERTICES && l.type === 103);
    const loopList = mesh.lists.find((l) => l.tag === TAG_FACE_LOOPS && l.type === 102);
    const coords = vertexList ? valuesOf(vertexList) : null;
    const loops = loopList ? valuesOf(loopList) : null;
    if (mesh.style !== STYLE_FACE_LOOPS || !coords || !loops || coords.length % 3 !== 0 || !coords.every(Number.isFinite)) {
      skipped++;
      return;
    }
    const { faces, bad } = facesOf(loops, coords, uorPerMaster);
    skipped += bad;
    if (faces.length > 0) surfaces.push({ mesh: index, faces });
  });
  return { surfaces, skipped };
}

/**
 * The lists' bytes a mesh read takes, the size dgn.wasm's operation 41 is routed from (MODULE_MIN_BYTES; below it the
 * TypeScript reads the mesh, which is faster on a few small meshes, as dgnV8MeshRoute.check.ts measures).
 */
export function listBytesOf(meshes: readonly V8MeshElement[]): number {
  let n = 0;
  for (const m of meshes) for (const l of m.lists) n += l.bytes.length;
  return n;
}

/**
 * The smallest list size (bytes) the module reads a mesh at: a start-up gate. The module's first call carries about 1.9 ms
 * of fixed cost, its code compiled on first use: a 4 x 4 mesh's first call takes 1.92 ms, the same call warm 0.005 ms, and
 * an empty call 0.9 µs warm, so the warm per-call cost is not what the gate weighs. The gate is the fresh-process first
 * call, best of three each side (2026-12-16): module against TypeScript at 31,000 bytes (24 x 24) 2.45 against 0.96 ms,
 * 70,552 bytes (36 x 36) 3.07 against 2.47, 96,376 (42 x 42) 3.47 against 3.26 (6% slower, so below the gate), 126,232
 * (48 x 48) 4.05 against 3.95 (within 5%, the smallest size taken), 172,312 (56 x 56) 4.83 against 5.11. Warm the module
 * wins at every size measured (4 x 4 0.86 of TypeScript's time, 8 x 8 0.37, 24 x 24 0.25).
 *
 * 2026-12-19 (the flat answer, rebuilt in TypeScript by v8MeshReadOf): fresh processes, median of nine, TypeScript against the
 * module's first call: 42,392 bytes (28 x 28) 1.77 against 2.09, 48,760 (30 x 30) 2.11 against 2.17 (a tie, below the gate),
 * 55,576 (32 x 32) 2.52 against 2.28, 62,840 (34 x 34) 2.66 against 2.30, 70,552 (36 x 36) 2.89 against 2.42, 87,320 (40 x 40)
 * 3.30 against 2.78, 105,880 (44 x 44) 3.65 against 3.12, 126,232 (48 x 48) 4.13 against 3.77. The gate is 55,000: 32 x 32 and up.
 */
export const MODULE_MIN_BYTES = 55_000;

/**
 * Rebuilds a V8MeshRead from operation 41's flat answer (dgn/rust/src/v8.rs flat_answer): five values, the mesh index of each
 * surface, its face count, each face's corner count, every corner's x, y, z, and skipped. The objects are the TypeScript's:
 * the same keys in the same order, each face a plain array of its numbers (the bits of each number as the module wrote them).
 */
export function v8MeshReadOf(answer: unknown): V8MeshRead {
  const [meshes, faceCounts, corners, xyz, skipped] = answer as [Uint32Array, Uint32Array, Uint32Array, Float64Array, number];
  const surfaces: V8Surface[] = [];
  let face = 0;
  let at = 0;
  for (let s = 0; s < meshes.length; s++) {
    const faces: number[][] = [];
    for (let f = 0; f < faceCounts[s]; f++, face++) {
      const n = 3 * corners[face];
      const corner: number[] = [];
      for (let j = 0; j < n; j++) corner.push(xyz[at + j]);
      faces.push(corner);
      at += n;
    }
    surfaces.push({ mesh: meshes[s], faces });
  }
  return { surfaces, skipped };
}

/** readV8MeshSurfaces, read by dgn.wasm's operation 41 for a mesh of MODULE_MIN_BYTES or more (the same surfaces to the bit). */
export function readV8MeshSurfacesRouted(meshes: readonly V8MeshElement[], uorPerMaster: number): V8MeshRead {
  if (wasm.inUse() && listBytesOf(meshes) >= MODULE_MIN_BYTES) {
    const read = wasm.call(41, [meshes, uorPerMaster]);
    if (read !== NO_WASM) return v8MeshReadOf(read);
  }
  return readV8MeshSurfaces(meshes, uorPerMaster);
}
