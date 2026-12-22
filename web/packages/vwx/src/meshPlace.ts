// An imported mesh part's records, made quickly: what meshBlock gives for a part without a texture (meshPieces
// for each face, then meshRecords), to the byte, without a string, an array or a copy for each corner. Placing a
// model of 600,000 faces spent most of its time there: a key `x,y,z` for each corner to number the vertices by,
// slices and spreads of each face, and a copy of every record made (instantiate's), 2.6 s of the 3.7 meshBlock
// took. importPlace.check.ts holds it to meshPieces and meshRecords on made-up faces of every kind.
//
// A face is as meshPieces cuts it, with the same arithmetic in the same order: a convex face (the usual triangle
// or quad) is itself, or fans of MAX_FACE_CORNERS corners, and is read in place; any other (no area, not convex,
// or holding something that isn't a finite number) goes to meshPieces itself. Vertices are numbered as
// meshRecords numbers them, by the text of their numbers: two corners are one vertex when their numbers are equal
// (`===`, so 0 and -0 are one, as String gives "0" for both) or both NaN, and the vertex keeps the first corner's
// numbers.

import { ATTR_END, BY_CLASS } from "./attrs.ts";
import { setF64, setU16, setU32, u16 } from "./bytes.ts";
import { NO_WASM, type FlatFaces, type FlatUvs } from "@rodeo.build/format";
import { writeBBox } from "./encode.ts";
import { NEXT_MARK } from "./records.ts";
import type { Template } from "./builtins.ts";
import { wasm } from "./wasm.ts";

const MESH_COUNT = 0xd0;
const MESH_VERTS = 0xd4;
const MESH_VERT_SIZE = 28;
const FACE_COUNT = 0xcc;
const FACE_CORNERS = 0xce;
const FACE_UNBOXED = 0x8d;
const MAX_FACE_CORNERS = 10;
/** The edge lengths of the face being read (meshPlace's convexity test), kept from face to face. */
let edges = new Float64Array(16);

/**
 * Math.hypot(x, y, z) as V8 computes it (max-normalised, Kahan-summed, then sqrt times the max), without the array V8
 * makes for each call of Math.hypot: a face's convexity test made some 10 million of them, a garbage array apiece. Equal
 * to Math.hypot on 5 million random triples of every magnitude and on 9,261 with 0, -0, NaN, infinities and subnormals
 * (2026-12-22, Node).
 */
function hypot3(x: number, y: number, z: number): number {
  if (x !== x || y !== y || z !== z) return Math.abs(x) === Infinity || Math.abs(y) === Infinity || Math.abs(z) === Infinity ? Infinity : NaN;
  const ax = Math.abs(x);
  const ay = Math.abs(y);
  const az = Math.abs(z);
  let max = ax;
  if (ay > max) max = ay;
  if (az > max) max = az;
  if (max === Infinity) return Infinity;
  if (max === 0) return 0;
  let sum = 0;
  let comp = 0;
  let n = ax / max;
  let s = n * n - comp;
  let p = sum + s;
  comp = p - sum - s;
  sum = p;
  n = ay / max;
  s = n * n - comp;
  p = sum + s;
  comp = p - sum - s;
  sum = p;
  n = az / max;
  s = n * n - comp;
  p = sum + s;
  comp = p - sum - s;
  sum = p;
  return Math.sqrt(sum) * max;
}
/** liftRecord leaves a 3D box this far out as it is (encode.ts's NO_BOUNDS) */
const NO_BOUNDS = 1e300;

/**
 * Whether a part given one array a face is one the flat form holds as it is: every face an array of numbers with no
 * hole (flat faces have no holes and no other values, so a part that fails this keeps its arrays and the nested path).
 */
export function plainFacesOk(faces: readonly (readonly number[])[]): boolean {
  const out = wasm.call(1281, [faces]);
  return out === NO_WASM ? plainFacesOkTs(faces) : (out as boolean);
}

export function plainFacesOkTs(faces: readonly (readonly number[])[]): boolean {
  for (const f of faces) {
    if (!Array.isArray(f)) return false;
    for (let i = 0; i < f.length; i++) if (typeof f[i] !== "number") return false;
  }
  return true;
}

/** A mesh of the drawing's to make new ones like: its record up to the vertices, a face's up to its corners, and its terminator. */
export interface MeshShellBytes {
  readonly head: Uint8Array;
  readonly face: Uint8Array;
  readonly term: Uint8Array;
}

// numbers written as their eight bytes, little-endian as setF64 writes them
const F64 = new Float64Array(1);
const F64_BYTES = new Uint8Array(F64.buffer);
const U32_OF_F64 = new Uint32Array(F64.buffer);
const LITTLE = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;

function putF64(d: Uint8Array, off: number, v: number): void {
  if (!LITTLE) return setF64(d, off, v);
  F64[0] = v;
  d[off] = F64_BYTES[0];
  d[off + 1] = F64_BYTES[1];
  d[off + 2] = F64_BYTES[2];
  d[off + 3] = F64_BYTES[3];
  d[off + 4] = F64_BYTES[4];
  d[off + 5] = F64_BYTES[5];
  d[off + 6] = F64_BYTES[6];
  d[off + 7] = F64_BYTES[7];
}

function putU32(d: Uint8Array, off: number, v: number): void {
  d[off] = v & 0xff;
  d[off + 1] = (v >>> 8) & 0xff;
  d[off + 2] = (v >>> 16) & 0xff;
  d[off + 3] = (v >>> 24) & 0xff;
}

/** A record's length, its first u64, as meshRecords's look writes it (a length below 2^32). */
function putLength(d: Uint8Array): void {
  putU32(d, 0, d.length);
  d[4] = d[5] = d[6] = d[7] = 0;
}

/** meshRecords's look: the record's length, no aux list, no name, class `cls` and `from`'s attributes. */
function look(d: Uint8Array, from: Uint8Array, cls: number): void {
  putLength(d);
  for (let i = 0x10; i < 0x18; i++) d[i] = 0;
  setU16(d, 0x1a, 0);
  setU32(d, 0x20, cls);
  if (from.length >= ATTR_END) {
    setU16(d, BY_CLASS, u16(from, BY_CLASS));
    d.set(from.subarray(0x50, ATTR_END), 0x50);
  }
}

/** Two numbers whose text is the same (meshRecords's key): equal, or both NaN. */
function same(a: number, b: number): boolean {
  return a === b || (a !== a && b !== b);
}

/** The vertices of one mesh, numbered from 1 in the order first met; numbers whose text is the same are one vertex. */
class Vertices {
  pts: Float64Array;
  count = 0;
  private table: Int32Array;
  private mask: number;

  constructor(corners: number) {
    // room for a few thousand vertices to start, and the table doubles as they come (rehash): a mesh has about a fifth
    // as many vertices as corners, so sizing both for the corners made them four times too big for a big mesh
    this.pts = new Float64Array(3 * Math.max(16, Math.min(corners, 1 << 12)));
    let size = 64;
    while (size < 2 * Math.min(corners, 1 << 13)) size *= 2;
    this.table = new Int32Array(size);
    this.mask = size - 1;
  }

  /**
   * The number (from 1) of the vertex at src[o], src[o + 1], src[o + 2], made when it is new. The corner is read here, not
   * passed as three numbers: a call that takes three doubles boxes each one (a heap number apiece, 7 million corners).
   */
  numberAt(src: ArrayLike<number>, o: number): number {
    const x = src[o];
    const y = src[o + 1];
    const z = src[o + 2];
    // -0 + 0 is 0: 0 and -0, one vertex, hash alike, as every NaN does
    F64[0] = x === x ? x + 0 : NaN;
    let h = Math.imul(U32_OF_F64[0] ^ Math.imul(U32_OF_F64[1], 0x27d4eb2d), 0x9e3779b1);
    F64[0] = y === y ? y + 0 : NaN;
    h = Math.imul(h ^ U32_OF_F64[0] ^ Math.imul(U32_OF_F64[1], 0x165667b1), 0x85ebca77);
    F64[0] = z === z ? z + 0 : NaN;
    h = Math.imul(h ^ U32_OF_F64[0] ^ Math.imul(U32_OF_F64[1], 0xc2b2ae3d), 0x27d4eb2f);
    h ^= h >>> 15;
    const pts = this.pts;
    for (let i = h & this.mask; ; i = (i + 1) & this.mask) {
      const v = this.table[i];
      if (v === 0) {
        const n = ++this.count;
        this.table[i] = n;
        if (3 * n > pts.length) this.grow();
        const at = 3 * (n - 1);
        this.pts[at] = x;
        this.pts[at + 1] = y;
        this.pts[at + 2] = z;
        if (2 * n > this.mask) this.rehash();
        return n;
      }
      const at = 3 * (v - 1);
      if (same(pts[at], x) && same(pts[at + 1], y) && same(pts[at + 2], z)) return v;
    }
  }

  private grow(): void {
    const more = new Float64Array(this.pts.length * 2);
    more.set(this.pts);
    this.pts = more;
  }

  private rehash(): void {
    const size = (this.mask + 1) * 2;
    const table = new Int32Array(size);
    const mask = size - 1;
    const pts = this.pts;
    for (let v = 1; v <= this.count; v++) {
      const at = 3 * (v - 1);
      F64[0] = pts[at] === pts[at] ? pts[at] + 0 : NaN;
      let h = Math.imul(U32_OF_F64[0] ^ Math.imul(U32_OF_F64[1], 0x27d4eb2d), 0x9e3779b1);
      F64[0] = pts[at + 1] === pts[at + 1] ? pts[at + 1] + 0 : NaN;
      h = Math.imul(h ^ U32_OF_F64[0] ^ Math.imul(U32_OF_F64[1], 0x165667b1), 0x85ebca77);
      F64[0] = pts[at + 2] === pts[at + 2] ? pts[at + 2] + 0 : NaN;
      h = Math.imul(h ^ U32_OF_F64[0] ^ Math.imul(U32_OF_F64[1], 0xc2b2ae3d), 0x27d4eb2f);
      h ^= h >>> 15;
      let i = h & mask;
      while (table[i] !== 0) i = (i + 1) & mask;
      table[i] = v;
    }
    this.table = table;
    this.mask = mask;
  }
}

/** toFixed(6) of a normal's number as a whole one: the same for two numbers when, and only when, their text is. */
export function sixPlaces(x: number): number {
  if (x !== x) return 0x7fffffff;
  const m = Math.abs(x) * 1e6;
  let n = Math.floor(m);
  const rest = m - n;
  // toFixed rounds the exact number, m is a rounded one: near a half only the text itself says which way
  if (Math.abs(rest - 0.5) < 1e-6) n = Math.round(Number(Math.abs(x).toFixed(6)) * 1e6);
  else if (rest > 0.5) n++;
  // "-0.000000" and "0.000000" are two texts, and -0 is written as 0
  return x < 0 ? -n - 1 : n;
}

/**
 * The vertices of a mesh with a texture, numbered from 1 in the order first met: two corners are one when the text of
 * their numbers is (as in Vertices), of their (u, v), and of their face's normal to six places (meshRecords's key).
 */
class MappedVertices {
  pts = new Float64Array(3 * 256);
  uvs = new Float64Array(2 * 256);
  normals = new Float64Array(3 * 256);
  count = 0;
  /** each vertex's normal to six places */
  private places = new Int32Array(3 * 256);
  private hashes = new Int32Array(256);
  private table = new Int32Array(1024);
  private mask = 1023;
  // the normal of the face being read, and to six places
  private readonly normal = new Float64Array(3);
  private n0 = 0;
  private n1 = 0;
  private n2 = 0;

  face(x: number, y: number, z: number): void {
    this.normal[0] = x;
    this.normal[1] = y;
    this.normal[2] = z;
    this.n0 = sixPlaces(x);
    this.n1 = sixPlaces(y);
    this.n2 = sixPlaces(z);
  }

  /** The number of the vertex at src[o..o + 3) with its (u, v) at uv[k], uv[k + 1] (k -1: none, so 0, 0). */
  numberAt(src: ArrayLike<number>, o: number, uv: ArrayLike<number>, k: number): number {
    const x = src[o]!;
    const y = src[o + 1]!;
    const z = src[o + 2]!;
    const u = k < 0 ? 0 : uv[k]!;
    const v = k < 0 ? 0 : uv[k + 1]!;
    let h = 0;
    F64[0] = x + 0;
    h = Math.imul(U32_OF_F64[0]! ^ Math.imul(U32_OF_F64[1]!, 0x27d4eb2d), 0x9e3779b1);
    F64[0] = y + 0;
    h = Math.imul(h ^ (h >>> 13) ^ U32_OF_F64[0]! ^ Math.imul(U32_OF_F64[1]!, 0x165667b1), 0x85ebca77);
    F64[0] = z + 0;
    h = Math.imul(h ^ (h >>> 13) ^ U32_OF_F64[0]! ^ Math.imul(U32_OF_F64[1]!, 0xc2b2ae3d), 0x27d4eb2f);
    F64[0] = u + 0;
    h = Math.imul(h ^ (h >>> 13) ^ U32_OF_F64[0]! ^ Math.imul(U32_OF_F64[1]!, 0x27d4eb2d), 0x9e3779b1);
    F64[0] = v + 0;
    h = Math.imul(h ^ (h >>> 13) ^ U32_OF_F64[0]! ^ Math.imul(U32_OF_F64[1]!, 0x165667b1), 0x85ebca77);
    h = Math.imul(h ^ (h >>> 13) ^ this.n0 ^ Math.imul(this.n1, 0x165667b1) ^ Math.imul(this.n2, 0xc2b2ae3d), 0x27d4eb2f);
    h ^= h >>> 15;
    for (let i = h & this.mask; ; i = (i + 1) & this.mask) {
      const at = this.table[i]!;
      if (at === 0) {
        const n = this.count++;
        if (this.count > this.hashes.length) this.grow();
        this.table[i] = this.count;
        this.hashes[n] = h;
        this.pts[3 * n] = x;
        this.pts[3 * n + 1] = y;
        this.pts[3 * n + 2] = z;
        this.uvs[2 * n] = u;
        this.uvs[2 * n + 1] = v;
        this.normals[3 * n] = this.normal[0]!;
        this.normals[3 * n + 1] = this.normal[1]!;
        this.normals[3 * n + 2] = this.normal[2]!;
        this.places[3 * n] = this.n0;
        this.places[3 * n + 1] = this.n1;
        this.places[3 * n + 2] = this.n2;
        if (2 * this.count > this.mask) this.rehash();
        return n + 1;
      }
      const w = at - 1;
      if (
        this.hashes[w] === h &&
        this.pts[3 * w] === x &&
        this.pts[3 * w + 1] === y &&
        this.pts[3 * w + 2] === z &&
        this.uvs[2 * w] === u &&
        this.uvs[2 * w + 1] === v &&
        this.places[3 * w] === this.n0 &&
        this.places[3 * w + 1] === this.n1 &&
        this.places[3 * w + 2] === this.n2
      )
        return at;
    }
  }

  private grow(): void {
    const twice = <T extends Float64Array | Int32Array>(a: T): T => {
      const more = new (a.constructor as new (n: number) => T)(2 * a.length);
      more.set(a);
      return more;
    };
    this.pts = twice(this.pts);
    this.uvs = twice(this.uvs);
    this.normals = twice(this.normals);
    this.places = twice(this.places);
    this.hashes = twice(this.hashes);
  }

  private rehash(): void {
    const size = (this.mask + 1) * 2;
    this.mask = size - 1;
    this.table = new Int32Array(size);
    for (let v = 0; v < this.count; v++) {
      let i = this.hashes[v]! & this.mask;
      while (this.table[i] !== 0) i = (i + 1) & this.mask;
      this.table[i] = v + 1;
    }
  }
}

/** A part's texture: each face's (u, v) at its corners, and what makes the mesh's aux records of its vertices' normals and (u, v). */
export interface PartMap extends FlatUvs {
  readonly aux: (normals: Float64Array, uvs: Float64Array, faces: number) => readonly Uint8Array[];
}

/**
 * The records meshRecords(shell, cls, like, pieces) gives, where pieces are meshPieces's of each face of `faces` (a
 * part held flat, as FlatFaces) that is whole (its length a multiple of 3, every number finite), in order; null when
 * no face gives a piece. `pieces` is meshPieces, for the faces read here no other way. The mesh is raised by `dz` as
 * liftRecord(mesh, MESH, dz) raises it. The template's records are its own (its terminator a copy of the shell's), so
 * instantiate need not copy them. With `map`, a part showing a texture: the records meshRecords gives it with its `map`,
 * each piece's (u, v) as cornerUvs finds them.
 */
export function plainMeshRecords(
  shell: MeshShellBytes,
  cls: number,
  like: Uint8Array,
  faces: FlatFaces,
  pieces: (face: number[]) => number[][],
  dz: number,
  map?: PartMap,
): Template | null {
  // every face's record up to its corners, as meshRecords starts each (its length aside)
  const head = new Uint8Array(FACE_CORNERS);
  head.set(shell.face);
  look(head, like, cls);
  // setNext(d, true)
  setU64Mark(head);
  head[FACE_UNBOXED] = 1;
  putF64(head, 0x68, -Number.MAX_VALUE);
  putF64(head, 0x70, Number.MAX_VALUE);
  putF64(head, 0x78, Number.MAX_VALUE);
  putF64(head, 0x80, -Number.MAX_VALUE);
  putF64(head, 0x9c, -1 * Number.MAX_VALUE);
  putF64(head, 0xa4, -1 * Number.MAX_VALUE);
  putF64(head, 0xac, -1 * Number.MAX_VALUE);
  putF64(head, 0xb4, 1 * Number.MAX_VALUE);
  putF64(head, 0xbc, 1 * Number.MAX_VALUE);
  putF64(head, 0xc4, 1 * Number.MAX_VALUE);

  const xyz = faces.xyz;
  const starts = faces.starts;
  const nFaces = starts.length - 1;
  let corners = 0;
  for (let fi = 0; fi < nFaces; fi++) corners += ((starts[fi + 1] - starts[fi]) / 3) | 0;
  const verts = map ? null : new Vertices(corners);
  const mapped = map ? new MappedVertices() : null;
  // the face being read: where its corners and (u, v) start (uvAt -1: none that go with its corners), and its size
  let faceAt = 0;
  let faceLen = 0;
  let uvAt = -1;
  const room = new RecordRoom(nFaces * FACE_CORNERS + 4 * corners);
  const recs: Uint8Array[] = [new Uint8Array(0)];

  /**
   * A face's record of `n` corners: `src`'s corners `first`, then `from` to `from + n - 2` (a piece: 0, then 1 on), where
   * `src`'s numbers start at `at` (a face of the part: its start in xyz; a piece: 0).
   */
  const face = (src: ArrayLike<number>, at: number, n: number, first: number, from: number): void => {
    const d = room.take(FACE_CORNERS + 4 * n);
    d.set(head);
    putLength(d);
    setU16(d, FACE_COUNT, n);
    if (verts) {
      let o = at + 3 * first;
      putU32(d, FACE_CORNERS, verts.numberAt(src, o));
      for (let i = 1; i < n; i++) {
        o = at + 3 * (from + i - 1);
        putU32(d, FACE_CORNERS + 4 * i, verts.numberAt(src, o));
      }
    } else {
      // the piece's own normal (faceNormal)
      let n0 = 0;
      let n1 = 0;
      let n2 = 0;
      for (let i = 0; i < n; i++) {
        const a = at + 3 * (i === 0 ? first : from + i - 1);
        const b = at + 3 * (i === n - 1 ? first : from + i);
        n0 += (src[a + 1]! - src[b + 1]!) * (src[a + 2]! + src[b + 2]!);
        n1 += (src[a + 2]! - src[b + 2]!) * (src[a]! + src[b]!);
        n2 += (src[a]! - src[b]!) * (src[a + 1]! + src[b + 1]!);
      }
      const len = hypot3(n0, n1, n2);
      if (len > 0) mapped!.face(n0 / len, n1 / len, n2 / len);
      else mapped!.face(0, 0, 1);
      for (let i = 0; i < n; i++) {
        const o = at + 3 * (i === 0 ? first : from + i - 1);
        // cornerUvs: the (u, v) of the face's first corner at this place
        let k = -1;
        if (uvAt >= 0) {
          let c = 0;
          while (c < faceLen && (xyz[faceAt + c] !== src[o] || xyz[faceAt + c + 1] !== src[o + 1] || xyz[faceAt + c + 2] !== src[o + 2])) c += 3;
          if (c < faceLen) k = uvAt + (2 * c) / 3;
        }
        putU32(d, FACE_CORNERS + 4 * i, mapped!.numberAt(src, o, map!.uvs, k));
      }
    }
    recs.push(d);
  };

  for (let fi = 0; fi < nFaces; fi++) {
    // the face's corners are xyz[at ..at + len): read in place, the arithmetic in the order the array form had
    const at = starts[fi];
    const len = starts[fi + 1] - at;
    if (len % 3 !== 0) continue;
    let whole = true;
    for (let i = 0; i < len; i++) {
      if (!Number.isFinite(xyz[at + i])) {
        whole = false;
        break;
      }
    }
    // a face with a number that is not finite is left out (the array form's every(Number.isFinite) is false for it)
    if (!whole) continue;
    const n = len / 3;
    if (n < 3) continue;
    if (map) {
      faceAt = at;
      faceLen = len;
      uvAt = map.uvStarts ? map.uvStarts[fi]! : (2 * at) / 3;
      const uvEnd = map.uvStarts ? map.uvStarts[fi + 1]! : uvAt + 2 * n;
      if (uvEnd - uvAt !== 2 * n) uvAt = -1;
      for (let i = uvAt; uvAt >= 0 && i < uvEnd; i++) if (!Number.isFinite(map.uvs[i])) uvAt = -1;
    }
    // the face's normal (Newell's method), as meshPieces finds it
    let n0 = 0;
    let n1 = 0;
    let n2 = 0;
    for (let i = 0; i < n; i++) {
      const a = at + 3 * i;
      const b = at + 3 * ((i + 1) % n);
      n0 += (xyz[a + 1] - xyz[b + 1]) * (xyz[a + 2] + xyz[b + 2]);
      n1 += (xyz[a + 2] - xyz[b + 2]) * (xyz[a] + xyz[b]);
      n2 += (xyz[a] - xyz[b]) * (xyz[a + 1] + xyz[b + 1]);
    }
    const size = hypot3(n0, n1, n2);
    let convex = size > 0;
    // each edge's length, found once (the test of a corner reads its edge and the next one): the same numbers the
    // edge's own arithmetic gives, so the same lengths as finding each again for each corner
    if (edges.length < n) edges = new Float64Array(2 * n);
    for (let k = 0; k < n && convex; k++) {
      const a = at + 3 * k;
      const b = at + 3 * ((k + 1) % n);
      edges[k] = hypot3(xyz[b] - xyz[a], xyz[b + 1] - xyz[a + 1], xyz[b + 2] - xyz[a + 2]);
    }
    for (let i = 0; i < n && convex; i++) {
      const a = at + 3 * (i % n);
      const b = at + 3 * ((i + 1) % n);
      const c = at + 3 * ((i + 2) % n);
      const u0 = xyz[b] - xyz[a];
      const u1 = xyz[b + 1] - xyz[a + 1];
      const u2 = xyz[b + 2] - xyz[a + 2];
      const v0 = xyz[c] - xyz[b];
      const v1 = xyz[c + 1] - xyz[b + 1];
      const v2 = xyz[c + 2] - xyz[b + 2];
      const t = (u1 * v2 - u2 * v1) * n0 + (u2 * v0 - u0 * v2) * n1 + (u0 * v1 - u1 * v0) * n2;
      convex = t / (size * Math.max(edges[i] * edges[(i + 1) % n], 1e-300)) >= -1e-9;
    }
    if (!convex) {
      // no area, or not convex: meshPieces's own cutting
      for (const piece of pieces(Array.from(xyz.subarray(at, at + len)))) face(Float64Array.from(piece), 0, piece.length / 3, 0, 1);
      continue;
    }
    // itself, or fans from its first corner
    for (let s = 1; s < n - 1; ) {
      const e = Math.min(s + MAX_FACE_CORNERS - 2, n - 1);
      face(xyz, at, e - s + 2, 0, s);
      s = e;
    }
  }
  if (recs.length === 1) return null;

  const nv = (verts ?? mapped)!.count;
  const pts = (verts ?? mapped)!.pts;
  const m = new Uint8Array(MESH_VERTS + MESH_VERT_SIZE * nv);
  m.set(shell.head);
  look(m, like, cls);
  setU32(m, MESH_COUNT, nv);
  let lo0 = Infinity;
  let lo1 = Infinity;
  let lo2 = Infinity;
  let hi0 = -Infinity;
  let hi1 = -Infinity;
  let hi2 = -Infinity;
  for (let i = 0; i < nv; i++) {
    const o = MESH_VERTS + MESH_VERT_SIZE * i;
    const x = pts[3 * i];
    const y = pts[3 * i + 1];
    const z = pts[3 * i + 2];
    putF64(m, o, x);
    lo0 = Math.min(lo0, x);
    hi0 = Math.max(hi0, x);
    putF64(m, o + 8, y);
    lo1 = Math.min(lo1, y);
    hi1 = Math.max(hi1, y);
    // liftRecord(m, MESH, dz): each point raised
    putF64(m, o + 16, z + dz);
    lo2 = Math.min(lo2, z);
    hi2 = Math.max(hi2, z);
    // MESH_VERT_FLAGS
    m[o + 24] = 0;
    m[o + 25] = 1;
    m[o + 26] = 0;
    m[o + 27] = 0;
  }
  writeBBox(m, { x0: lo0, y0: lo1, x1: hi0, y1: hi1 });
  putF64(m, 0x9c, hi0);
  putF64(m, 0xa4, hi1);
  // liftRecord's 3D box, raised unless it is no box
  const lift = !(Math.abs(hi2) >= NO_BOUNDS);
  putF64(m, 0xac, lift ? hi2 + dz : hi2);
  putF64(m, 0xb4, lo0);
  putF64(m, 0xbc, lo1);
  putF64(m, 0xc4, lift ? lo2 + dz : lo2);
  recs[0] = m;
  if (map) {
    // its aux records come first in its list
    const aux = map.aux(mapped!.normals.subarray(0, 3 * nv), mapped!.uvs.subarray(0, 2 * nv), recs.length - 1);
    m[0x10] = 1;
    recs.splice(1, 0, ...aux);
  }
  recs.push(shell.term.slice());
  const parent = new Array<number>(recs.length).fill(0);
  parent[0] = -1;
  return { recs, parent };
}

/** Face records are cut from chunks of this many bytes at most, one buffer for many records, not one buffer each. */
const RECORD_CHUNK = 1 << 20;

/**
 * The room the face records of one part are cut from: each take is a zeroed view on the current chunk (a new chunk when
 * the next record does not fit). A record is then a view, not a buffer of its own: no array buffer and no backing store
 * is made for each of the 2.4 million triangles of a big mesh. The bytes are the same.
 */
class RecordRoom {
  private buf = new Uint8Array(0);
  private at = 0;
  /** the bytes the part's records are thought to need yet: a small part's chunk is no bigger, as there can be thousands */
  private left: number;

  constructor(bytes: number) {
    this.left = bytes;
  }

  take(len: number): Uint8Array {
    if (this.at + len > this.buf.length) {
      // (faces cut into pieces need more than was thought: a few kilobytes at a time then)
      this.buf = new Uint8Array(Math.max(Math.min(RECORD_CHUNK, this.left > 0 ? this.left : 1 << 12), len));
      this.left -= this.buf.length;
      this.at = 0;
    }
    const view = this.buf.subarray(this.at, this.at + len);
    this.at += len;
    return view;
  }
}

/** setNext(d, true): NEXT_MARK at 0x08. */
function setU64Mark(d: Uint8Array): void {
  const v = Number(NEXT_MARK);
  putU32(d, 0x08, v >>> 0);
  putU32(d, 0x0c, Math.floor(v / 2 ** 32));
}

// ---- a whole call's plain parts in one op (vwx.wasm's 925) ---------------------------------------------------------

/** The op that makes a call's plain parts: plainMeshRecords for every part of a call (edit_stand.rs's plain_mesh_records). */
export const PLAIN_CALL_OP = 925;

/**
 * One part of a call: its class, its `like` (the shell's head with the part's attributes), and its faces held flat as a
 * MeshPart holds them (flatFaces.ts: `xyz` each face's corners as x, y, z, one face after another; `starts` where each
 * face begins in `xyz`, one more at the end). A reader's part is sent as it is; no array a face is made for it.
 */
export interface PlainPart {
  readonly cls: number;
  readonly like: Uint8Array;
  readonly xyz: Float64Array;
  readonly starts: Uint32Array;
  /**
   * the texture the part shows, and its (u, v): plainMeshRecords's `map`. Its two aux records come after its mesh with their
   * first 0x50 bytes 0, for the caller to write.
   */
  readonly map?: FlatUvs & { readonly texture: number };
}

/**
 * A call's parts in the flat shape the op reads: `likes` (each part's like, the head's length each), `classes`, `counts`
 * (each part's faces), `starts` (each part's faces' places in its corners: counts + 1 numbers a part, from its first
 * corner, one part after another) and `corners` (each part's corners' numbers, one part after another).
 */
export interface FlatParts {
  readonly likes: Uint8Array;
  readonly classes: Float64Array;
  readonly counts: Uint32Array;
  readonly starts: Uint32Array;
  readonly corners: Float64Array;
}

/** The parts as FlatParts, each like `headLength` bytes long: the parts' own flat faces, copied in one run each. */
export function flattenParts(parts: readonly PlainPart[], headLength: number): FlatParts {
  const out = wasm.call(1280, [parts, headLength]);
  return out === NO_WASM ? flattenPartsTs(parts, headLength) : (out as FlatParts);
}

export function flattenPartsTs(parts: readonly PlainPart[], headLength: number): FlatParts {
  let startCount = 0;
  let numberCount = 0;
  for (const p of parts) {
    startCount += p.starts.length;
    numberCount += p.xyz.length;
  }
  const likes = new Uint8Array(headLength * parts.length);
  const classes = new Float64Array(parts.length);
  const counts = new Uint32Array(parts.length);
  const starts = new Uint32Array(startCount);
  const corners = new Float64Array(numberCount);
  let si = 0;
  let ci = 0;
  parts.forEach((p, k) => {
    likes.set(p.like, k * headLength);
    classes[k] = p.cls;
    counts[k] = p.starts.length - 1;
    starts.set(p.starts, si);
    si += p.starts.length;
    corners.set(p.xyz, ci);
    ci += p.xyz.length;
  });
  return { likes, classes, counts, starts, corners };
}

/** The op's input for a call's parts, as plainMeshRecordsCall sends it (also the warm-up's). */
export function plainCallInput(shell: MeshShellBytes, parts: readonly PlainPart[], dz: number): unknown[] {
  const { likes, classes, counts, starts, corners } = flattenParts(parts, shell.head.length);
  const input: unknown[] = [shell.head, shell.face, shell.term, likes, classes, dz, counts, starts, corners];
  if (parts.some((p) => p.map)) {
    let numbers = 0;
    let places = 0;
    for (const { map, starts: st } of parts) {
      if (!map) continue;
      numbers += map.uvs.length;
      places += st.length;
    }
    const textures = new Float64Array(parts.length);
    const uvs = new Float64Array(numbers);
    const uvStarts = new Uint32Array(places);
    let u = 0;
    let s = 0;
    parts.forEach(({ map, starts: st }, k) => {
      if (!map) return;
      textures[k] = map.texture;
      uvs.set(map.uvs, u);
      u += map.uvs.length;
      if (map.uvStarts) uvStarts.set(map.uvStarts, s);
      else for (let i = 0; i < st.length; i++) uvStarts[s + i] = (st[i]! / 3) * 2;
      s += st.length;
    });
    input.push(textures, uvs, uvStarts);
  }
  return input;
}

/** Whether a part's (u, v) can go to the op: each face's within them, in order (every reader's and flatUvs's are). */
export function mapFits(map: FlatUvs, starts: Uint32Array): boolean {
  const n = starts.length;
  if (starts[0] !== 0) return false;
  const st = map.uvStarts;
  if (st) return st.length === n && st[0] === 0 && st[n - 1] === map.uvs.length;
  for (let i = 0; i < n; i++) if (starts[i]! % 3 !== 0) return false;
  return (starts[n - 1]! / 3) * 2 === map.uvs.length;
}

/**
 * plainMeshRecords for every part of one call, in one vwx op: each entry the part's Template (null when it makes no
 * records), the same records to the byte. Null when vwx.wasm is not in use (the caller makes them one by one).
 */
export function plainMeshRecordsCall(shell: MeshShellBytes, parts: readonly PlainPart[], dz: number): (Template | null)[] | null {
  const out = wasm.call(PLAIN_CALL_OP, plainCallInput(shell, parts, dz), { oneBuffer: true });
  if (out === NO_WASM) return null;
  const made = out as { bytes: Uint8Array; ends: Uint32Array; counts: Uint32Array };
  const res: (Template | null)[] = [];
  let rec = 0;
  let start = 0;
  for (let k = 0; k < parts.length; k++) {
    const n = made.counts[k];
    if (!n) {
      res.push(null);
      continue;
    }
    const recs: Uint8Array[] = [];
    for (let j = 0; j < n; j++) {
      const end = made.ends[rec++];
      recs.push(made.bytes.subarray(start, end));
      start = end;
    }
    const parent = new Array<number>(n).fill(0);
    parent[0] = -1;
    res.push({ recs, parent });
  }
  return res;
}
