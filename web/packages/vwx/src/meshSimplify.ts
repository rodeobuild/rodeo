// Modify > Simplify Mesh on the records: a mesh (40) rebuilt with fewer triangles (decimate.ts) in
// its place, keeping its own record (id, name, class, attributes and where it sits) and its aux
// records (data records, texture). Its vertices and faces are written afresh: each face a
// triangle, drawn as the face it was cut from (its class and attributes), without a face's own
// aux records. Faces drawn alike are simplified as one part, and where parts meet keeps its
// place. A mesh mapped by UV (a TeMe dictionary, FORMAT.md §7.1) keeps its map: every vertex left
// is one it had, with its own normal and (u, v), seams in the map moving only along themselves;
// each face's two values are those of the face it was cut from, and the vertex count the map notes
// (key 6's first value) is the new one. Its other values, two numbers of key 6 Rodeo doesn't know
// among them, stay as they were.
//
// The numbers are Rust's (op 1300 to 1303, vwx/rust/src/mesh_simplify.rs): the triangle count, the
// mesh's read (its points, corners and the UV map's values), the simplified mesh's vertex records
// and bounds, and the rewritten map's normals, (u, v) and per-face values. The records (their
// headers, guids and directories) are built here.

import { ATTR_END, BY_CLASS } from "./attrs.ts";
import { f64, i32, setF64, setU16, setU32, setU64, u16, u32 } from "./bytes.ts";
import { simplifyMesh } from "./decimate.ts";
import { NO_WASM } from "@rodeo.build/format";
import { writeBBox } from "./encode.ts";
import { NEXT_MARK, Rec, setNewGuidBytes } from "./records.ts";
import { wasm } from "./wasm.ts";

const MESH_FACE = 41;
const AUX = 76;
const MESH_COUNT = 0xd0;
const MESH_VERTS = 0xd4;
const MESH_VERT_SIZE = 28;
/** the 4 bytes after each vertex's point, as every vertex of most of the demos' meshes has them */
const MESH_VERT_FLAGS = [0, 1, 0, 0];
const FACE_COUNT = 0xcc;
const FACE_CORNERS = 0xce;
/** 1 in most faces Vectorworks saves, whose plan and 3D boxes are then both left empty */
const FACE_UNBOXED = 0x8d;

// TDMD dictionaries: u16 count at +0x5a, u32 end at +0x5c, then (u16 key, u32 offset) from +0x60
const TDMD_TAG = 0x50;
const TDMD_KIND = 0x56;
const TDMD_COUNT = 0x5a;
const TDMD_END = 0x5c;
const TDMD_BASE = 0x60;
const TD_I32 = 8;
const TD_F64 = 6;
const SIZE: Record<number, number> = { [TD_I32]: 4, [TD_F64]: 8, 1: 1 };
/** a UV map's keys: a normal and a (u, v) per vertex, two values per face, the vertex count first of three */
const K_NORMAL = 1;
const K_UV = 2;
const K_FACE = 3;
const K_COUNTS = 6;

interface Entry {
  readonly key: number;
  readonly type: number;
  readonly count: number;
  /** where the first value starts */
  readonly at: number;
}

interface UvMap {
  readonly rec: Rec;
  readonly entries: readonly Entry[];
  readonly normals: Entry;
  readonly uvs: Entry;
  readonly perFace: Entry | null;
}

/** A mesh's vertices and its faces, as Simplify Mesh reads them; corners of face i are corners[starts[i] .. starts[i + 1]]. */
interface MeshRead {
  readonly points: Float64Array;
  readonly faces: readonly Rec[];
  readonly starts: Uint32Array;
  /** each face's corners, vertex numbers from 0 */
  readonly corners: Uint32Array;
  readonly map: UvMap | null;
  /** (u, v, normal x, y, z) of each vertex, when there is a map */
  readonly carried: Float64Array | null;
}

/** readMesh's numbers (op 1301, or readMeshFlatTs): status 0 whole, 1 unread, 2 a UV map not as known. */
interface MeshFlat {
  readonly status: number;
  readonly points: Float64Array;
  readonly starts: Uint32Array;
  readonly corners: Uint32Array;
  /** four numbers per dictionary entry: key, type, count, where its first value starts */
  readonly entries: Uint32Array;
  readonly carried: Float64Array;
}

const NONE_F64 = new Float64Array(0);
const NONE_U32 = new Uint32Array(0);

/** The UV map's entries from their flat form (readMeshFlatTs's four numbers each). */
function entriesFrom(flat: Uint32Array): Entry[] {
  const out: Entry[] = [];
  for (let i = 0; i + 3 < flat.length; i += 4) out.push({ key: flat[i], type: flat[i + 1], count: flat[i + 2], at: flat[i + 3] });
  return out;
}

function entriesOf(d: Uint8Array): Entry[] | null {
  if (d.length < TDMD_BASE) return null;
  const out: Entry[] = [];
  for (let i = 0, n = u16(d, TDMD_COUNT); i < n; i++) {
    if (TDMD_BASE + 6 * i + 6 > d.length) return null;
    const at = TDMD_BASE + u32(d, TDMD_BASE + 6 * i + 2);
    if (at + 6 > d.length) return null;
    const type = u16(d, at);
    const count = u32(d, at + 2);
    if (!(type in SIZE) || at + 6 + SIZE[type] * count > d.length) return null;
    out.push({ key: u16(d, TDMD_BASE + 6 * i), type, count, at: at + 6 });
  }
  return out;
}

const kindOf = (d: Uint8Array): string => String.fromCharCode(...d.subarray(TDMD_TAG, TDMD_TAG + 4), ...d.subarray(TDMD_KIND, TDMD_KIND + 4));

/**
 * The mesh's read (readMesh's numbers, op 1301; readMeshFlatTs when the module is not in use): the points, the faces'
 * corners and the UV map's values, or the status that says why it can't be read whole.
 */
export function readMeshFlat(d: Uint8Array, faces: readonly Uint8Array[], tdmd: Uint8Array | null): MeshFlat {
  // the faces' records end to end, one Bytes, and where each one begins (n + 1 offsets): one message part, not one per face
  let total = 0;
  for (const f of faces) total += f.length;
  const all = new Uint8Array(total);
  const offsets = new Float64Array(faces.length + 1);
  let at = 0;
  for (let i = 0; i < faces.length; i++) {
    offsets[i] = at;
    all.set(faces[i], at);
    at += faces[i].length;
  }
  offsets[faces.length] = at;
  const out = wasm.call(1301, [d, all, offsets, tdmd]);
  return out === NO_WASM ? readMeshFlatTs(d, faces, tdmd) : (out as MeshFlat);
}

/** readMeshFlat's TypeScript body (the fallback when the module is not in use). */
export function readMeshFlatTs(d: Uint8Array, faces: readonly Uint8Array[], tdmd: Uint8Array | null): MeshFlat {
  const unread = (status: number): MeshFlat => ({ status, points: NONE_F64, starts: NONE_U32, corners: NONE_U32, entries: NONE_U32, carried: NONE_F64 });
  if (d.length < MESH_VERTS) return unread(1);
  const n = u32(d, MESH_COUNT);
  if (MESH_VERTS + MESH_VERT_SIZE * n !== d.length) return unread(1);
  const points = new Float64Array(3 * n);
  for (let v = 0; v < n; v++) for (let k = 0; k < 3; k++) points[3 * v + k] = f64(d, MESH_VERTS + MESH_VERT_SIZE * v + 8 * k);
  const starts = new Uint32Array(faces.length + 1);
  const corners: number[] = [];
  for (let i = 0; i < faces.length; i++) {
    const f = faces[i];
    const k = f.length >= FACE_CORNERS ? u16(f, FACE_COUNT) : 0;
    if (FACE_CORNERS + 4 * k > f.length) return unread(1);
    for (let j = 0; j < k; j++) {
      const v = u32(f, FACE_CORNERS + 4 * j) - 1;
      if (v < 0 || v >= n) return unread(1);
      corners.push(v);
    }
    starts[i + 1] = corners.length;
  }
  if (!tdmd) return { status: 0, points, starts, corners: Uint32Array.from(corners), entries: NONE_U32, carried: NONE_F64 };
  const list = entriesOf(tdmd);
  const get = (key: number): Entry | null => list?.find((e) => e.key === key) ?? null;
  const normals = get(K_NORMAL);
  const uvs = get(K_UV);
  const perFace = get(K_FACE);
  const counts = get(K_COUNTS);
  const fits =
    normals?.type === TD_F64 && normals.count === 3 * n &&
    uvs?.type === TD_F64 && uvs.count === 2 * n &&
    (!perFace || (perFace.type === TD_I32 && perFace.count === 2 * faces.length)) &&
    (!counts || (counts.type === TD_F64 && counts.count >= 1 && f64(tdmd, counts.at) === n));
  if (!list || !normals || !uvs || !fits) return unread(2);
  const carried = new Float64Array(5 * n);
  for (let v = 0; v < n; v++) {
    carried[5 * v] = f64(tdmd, uvs.at + 16 * v);
    carried[5 * v + 1] = f64(tdmd, uvs.at + 16 * v + 8);
    for (let k = 0; k < 3; k++) carried[5 * v + 2 + k] = f64(tdmd, normals.at + 24 * v + 8 * k);
  }
  const entries = new Uint32Array(4 * list.length);
  list.forEach((e, i) => entries.set([e.key, e.type, e.count, e.at], 4 * i));
  return { status: 0, points, starts, corners: Uint32Array.from(corners), entries, carried };
}

function readMesh(r: Rec): MeshRead | "unread" | "uv" {
  const faces = r.children.filter((c) => c.type === MESH_FACE);
  const tdmd = r.children.find((c) => c.type === AUX && kindOf(c.data) === "TDMDeMeT") ?? null;
  const x = readMeshFlat(r.data, faces.map((f) => f.data), tdmd ? tdmd.data : null);
  if (x.status === 1) return "unread";
  if (x.status === 2) return "uv";
  let map: UvMap | null = null;
  if (tdmd) {
    const entries = entriesFrom(x.entries);
    const get = (key: number): Entry => entries.find((e) => e.key === key)!;
    map = { rec: tdmd, entries, normals: get(K_NORMAL), uvs: get(K_UV), perFace: entries.find((e) => e.key === K_FACE) ?? null };
  }
  return { points: x.points, faces, starts: x.starts, corners: x.corners, map, carried: map ? x.carried : null };
}

/** How many triangles a mesh is drawn with: a face of k corners is k − 2. */
export function meshTriangleCount(r: Rec): number {
  const out = wasm.call(1300, [r.children.map((c) => ({ type: c.type, data: c.data }))]);
  return out === NO_WASM ? meshTriangleCountTs(r) : (out as number);
}

export function meshTriangleCountTs(r: Rec): number {
  let n = 0;
  for (const c of r.children) if (c.type === MESH_FACE && c.data.length >= FACE_CORNERS) n += Math.max(0, u16(c.data, FACE_COUNT) - 2);
  return n;
}

/** What Simplify Mesh makes of a mesh. */
export type MeshOutcome =
  | { readonly recs: Uint8Array[]; readonly before: number; readonly after: number }
  /** nothing to take away: as many triangles as it had */
  | { readonly same: number }
  /** a mesh Rodeo can't read whole, or whose UV map isn't as it knows them */
  | { readonly skipped: "unread" | "uv"; readonly triangles: number };

/**
 * Mesh `r` with about `keep` (0–1) of its triangles: its records afresh (the mesh and all it holds,
 * to take the place of its own), or why it stays. With `count`, only the numbers are worked out.
 */
export function simplifiedMesh(r: Rec, keep: number, count = false): MeshOutcome {
  const read = readMesh(r);
  if (typeof read === "string") return { skipped: read, triangles: meshTriangleCount(r) };
  const { points, faces, starts, corners, map, carried } = read;
  const mapData = map?.rec.data;
  // faces drawn alike are one part: a face's look is its class, its attributes and its map's two values, so a face looking
  // like the one before it is that one's part, and only the others are keyed
  const looks = new Map<string, number>();
  const lookFace: number[] = [];
  let before = 0;
  for (let i = 0; i < faces.length; i++) before += Math.max(0, starts[i + 1] - starts[i] - 2);
  const triangles = new Uint32Array(3 * before);
  const parts = new Uint32Array(before);
  let at = 0;
  let prev = -1;
  let prevPart = 0;
  for (let i = 0; i < faces.length; i++) {
    const d = faces[i].data;
    let part = prev >= 0 && alikeLooks(faces[prev].data, prev, d, i, map, mapData) ? prevPart : -1;
    if (part < 0) {
      let key = `${u32(d, 0x20)}/${u16(d, BY_CLASS)}/${d.subarray(0x50, ATTR_END).join(",")}`;
      if (map?.perFace) key += `/${i32(mapData!, map.perFace.at + 8 * i)},${i32(mapData!, map.perFace.at + 8 * i + 4)}`;
      const known = looks.get(key);
      if (known === undefined) {
        part = lookFace.length;
        looks.set(key, part);
        lookFace.push(i);
      } else part = known;
    }
    prev = i;
    prevPart = part;
    // faces are convex: a fan from the first corner
    const s0 = starts[i];
    for (let k = s0 + 1; k + 1 < starts[i + 1]; k++) {
      triangles[at] = corners[s0];
      triangles[at + 1] = corners[k];
      triangles[at + 2] = corners[k + 1];
      parts[at / 3] = part;
      at += 3;
    }
  }
  // (u, v), then the normal: vertices at one place are one only with the same values
  const s = simplifyMesh({ points, triangles, parts, ...(carried ? { carried: { values: carried, size: 5 } } : {}) }, keep);
  const after = s.parts.length;
  if (after >= before || !after) return { same: before };
  if (count) return { recs: [], before, after };

  const m = s.points.length / 3;
  const head = new Uint8Array(MESH_VERTS + MESH_VERT_SIZE * m);
  head.set(r.data.subarray(0, MESH_VERTS));
  setLength(head, 0, head.length);
  setU32(head, MESH_COUNT, m);
  const hv = meshHead(s.points);
  head.set(hv.vertices, MESH_VERTS);
  const [lo0, lo1, lo2, hi0, hi1, hi2] = hv.bounds;
  writeBBox(head, { x0: lo0, y0: lo1, x1: hi0, y1: hi1 });
  [hi0, hi1, hi2, lo0, lo1, lo2].forEach((v, i) => setF64(head, 0x9c + 8 * i, v));

  // the faces' records are views of one buffer (one allocation for the mesh's faces, not one each)
  const faceLen = FACE_CORNERS + 4 * 3;
  const slab = new Uint8Array(faceLen * after);
  const from = new Uint32Array(after);
  const newFaces: Uint8Array[] = [];
  for (let t = 0; t < after; t++) {
    from[t] = lookFace[s.parts[t]];
    const like = faces[from[t]].data;
    const d = slab.subarray(faceLen * t, faceLen * (t + 1));
    d.set(like.subarray(0, FACE_CORNERS));
    setLength(d, 0, d.length);
    setLength(d, 0x08, Number(NEXT_MARK));
    setLength(d, 0x10, 0);
    if (d.subarray(0x38, 0x48).some((b) => b !== 0)) setNewGuidBytes(d);
    d[FACE_UNBOXED] = 1;
    [-Number.MAX_VALUE, Number.MAX_VALUE, Number.MAX_VALUE, -Number.MAX_VALUE].forEach((v, i) => setF64(d, 0x68 + 8 * i, v));
    [-1, -1, -1, 1, 1, 1].forEach((v, i) => setF64(d, 0x9c + 8 * i, v * Number.MAX_VALUE));
    setU16(d, FACE_COUNT, 3);
    for (let k = 0; k < 3; k++) setU32(d, FACE_CORNERS + 4 * k, s.triangles[3 * t + k] + 1);
    newFaces.push(d);
  }

  const out: Uint8Array[] = [head];
  let placed = false;
  for (const c of r.children) {
    if (c.type === MESH_FACE) {
      // not a spread: a big mesh has more faces than a call can take
      if (!placed) for (const f of newFaces) out.push(f);
      placed = true;
      continue;
    }
    if (map && c === map.rec) {
      out.push(rewrittenMap(map, s.carried, m, from));
      continue;
    }
    for (const x of c.walk()) out.push(x.data.slice());
  }
  return { recs: out, before, after };
}

/** A 64-bit little-endian length or mark (below 2^32) written as its two halves: no BigInt per record. */
function setLength(b: Uint8Array, off: number, n: number): void {
  setU32(b, off, n);
  setU32(b, off + 4, 0);
}

/**
 * Whether faces i and j (data d, dj) have one look: the same bytes where a look is kept (the object's class and type at
 * 0x20, its class, its attributes), and the same two map values when there is a per-face one.
 */
function alikeLooks(pd: Uint8Array, p: number, d: Uint8Array, i: number, map: UvMap | null, mapData: Uint8Array | undefined): boolean {
  if (u32(pd, 0x20) !== u32(d, 0x20) || u16(pd, BY_CLASS) !== u16(d, BY_CLASS)) return false;
  // the attributes' bytes, as far as each record has them (the span a subarray gives)
  const n = Math.max(0, Math.min(ATTR_END, pd.length) - 0x50);
  if (n !== Math.max(0, Math.min(ATTR_END, d.length) - 0x50)) return false;
  for (let k = 0; k < n; k++) if (pd[0x50 + k] !== d[0x50 + k]) return false;
  if (!map?.perFace) return true;
  const at = map.perFace.at;
  for (let k = 0; k < 8; k++) if (mapData![at + 8 * p + k] !== mapData![at + 8 * i + k]) return false;
  return true;
}

/** meshHead's numbers (op 1302): a simplified mesh's 28-byte vertex records and its bounds (lower x, y, z, then upper). */
export function meshHead(points: Float64Array): { vertices: Uint8Array; bounds: Float64Array } {
  const out = wasm.call(1302, [points]);
  return out === NO_WASM ? meshHeadTs(points) : (out as { vertices: Uint8Array; bounds: Float64Array });
}

/** meshHead's TypeScript body. */
export function meshHeadTs(points: Float64Array): { vertices: Uint8Array; bounds: Float64Array } {
  const m = points.length / 3;
  const vertices = new Uint8Array(MESH_VERT_SIZE * m);
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (let v = 0; v < m; v++) {
    for (let k = 0; k < 3; k++) {
      const x = points[3 * v + k];
      setF64(vertices, MESH_VERT_SIZE * v + 8 * k, x);
      lo[k] = Math.min(lo[k], x);
      hi[k] = Math.max(hi[k], x);
    }
    vertices.set(MESH_VERT_FLAGS, MESH_VERT_SIZE * v + 24);
  }
  return { vertices, bounds: Float64Array.from([...lo, ...hi]) };
}

/** mapValues' numbers (op 1303): the rewritten map's normals, (u, v) and per-face values (mapValuesTs when the module is not in use). */
function mapValues(carried: Float64Array, vertices: number, from: Uint32Array, old: Uint8Array, perFaceAt: number): { normals: Float64Array; uvs: Float64Array; perFace: Int32Array } {
  const out = wasm.call(1303, [carried, vertices, from, old, perFaceAt]);
  return out === NO_WASM ? mapValuesTs(carried, vertices, from, old, perFaceAt) : (out as { normals: Float64Array; uvs: Float64Array; perFace: Int32Array });
}

/** mapValues' TypeScript body. */
export function mapValuesTs(carried: Float64Array, vertices: number, from: Uint32Array, old: Uint8Array, perFaceAt: number): { normals: Float64Array; uvs: Float64Array; perFace: Int32Array } {
  const normals = new Float64Array(3 * vertices);
  const uvs = new Float64Array(2 * vertices);
  for (let v = 0; v < vertices; v++) {
    const [x, y, z] = [carried[5 * v + 2], carried[5 * v + 3], carried[5 * v + 4]];
    const len = Math.hypot(x, y, z) || 1;
    normals[3 * v] = x / len;
    normals[3 * v + 1] = y / len;
    normals[3 * v + 2] = z / len;
    uvs[2 * v] = carried[5 * v];
    uvs[2 * v + 1] = carried[5 * v + 1];
  }
  const perFace = new Int32Array(perFaceAt < 0 ? 0 : 2 * from.length);
  if (perFaceAt >= 0) from.forEach((f, i) => {
    perFace[2 * i] = i32(old, perFaceAt + 8 * f);
    perFace[2 * i + 1] = i32(old, perFaceAt + 8 * f + 4);
  });
  return { normals, uvs, perFace };
}

/** A value block of a dictionary: its type, its count, then the values of `values` (little-endian, as the records are). */
function block(type: number, count: number, values: ArrayBufferView): Uint8Array {
  const b = new Uint8Array(6 + SIZE[type] * count);
  setU16(b, 0, type);
  setU32(b, 2, count);
  b.set(new Uint8Array(values.buffer, values.byteOffset, values.byteLength), 6);
  return b;
}

/** The UV map for the simplified mesh: `carried` (u, v, normal) per vertex, and each new face's values those of face `from`. */
function rewrittenMap(map: UvMap, carried: Float64Array, vertices: number, from: Uint32Array): Uint8Array {
  const old = map.rec.data;
  const vals = mapValues(carried, vertices, from, old, map.perFace ? map.perFace.at : -1);
  const values = map.entries.map((e): Uint8Array => {
    const raw = old.subarray(e.at - 6, e.at + SIZE[e.type] * e.count);
    if (e === map.normals) return block(e.type, 3 * vertices, vals.normals);
    if (e === map.uvs) return block(e.type, 2 * vertices, vals.uvs);
    if (e === map.perFace) return block(e.type, 2 * from.length, vals.perFace);
    if (e.key === K_COUNTS) {
      const b = raw.slice();
      setF64(b, 6, vertices);
      return b;
    }
    return raw.slice();
  });
  // the directory has a spare zero entry after the last; the values end 6 zero bytes before the record does
  const dir = 6 * (values.length + 1);
  const length = TDMD_BASE + dir + values.reduce((n, b) => n + b.length, 0) + 6;
  const d = new Uint8Array(length);
  d.set(old.subarray(0, TDMD_BASE));
  setU64(d, 0, BigInt(length));
  setU16(d, TDMD_COUNT, values.length);
  let off = dir;
  values.forEach((b, i) => {
    setU16(d, TDMD_BASE + 6 * i, map.entries[i].key);
    setU32(d, TDMD_BASE + 6 * i + 2, off);
    d.set(b, TDMD_BASE + off);
    off += b.length;
  });
  setU32(d, TDMD_END, off);
  return d;
}
