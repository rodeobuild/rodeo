// Checks the mesh triangulation cache reader (./meshCache.ts) and what the mesh reader takes from it
// (construction.ts). Run from web/:
//   npx tsx packages/archicad/src/meshCache.check.ts
// Made-up objects built here, laid out as Archicad lays them out, read back: a cache payload's vertex
// table; a wrong class and a count past the end (both refused); a mesh (27 framing, a square outline
// whose heights list gives 0 for the second vertex, and its cache, which holds that vertex's height)
// read with the cache, and without it (the vertex stays 0).
// With PLN_SAMPLES set to a folder of .pln/.pla files it prints one row per mesh: file, the mesh's ID,
// the polygon's points and arc edges, the outline it is drawn with (from the polygon, from the cache's
// arc loop, or with the arcs flattened), level points, cache vertices, how many outline vertices the
// cache finds by xy, and the top surface's triangles and area before (the polygon's chord points at the
// cache's heights, earcut) and after, and whether the cached box agrees with the heights before and after.
// Where the cache's triangles tile the outline, the top surface is Archicad's own triangles, and the row
// says so; the rest keep Rodeo's triangulation.
// Built here too: a cache's edge records grouped into two triangles of a square (the layout of the
// Villa Patio 27 caches), refused when an edge is missing or a triangle's index is past the table; a
// kind-4 diagonal, which groups as a kind-2 one does; the outline loop of a cache (kind-12 edges); and
// a mesh whose outline is a circle drawn with arc edges, taken from a cache's loop of eight points on
// the circle, flattened without a cache, and refused when the loop does not follow the arcs.
//   PLN_SAMPLES=~/samples npx tsx packages/archicad/src/meshCache.check.ts

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { CONSTRUCTION_CLASSES, internals, readConstruction, type Mesh } from "./construction.ts";
import { terrainFaces, type Vec } from "./bodies.ts";
import { MESH_CACHE_CLASS, MESH_CACHE_LINK, cacheHeightAt, readMeshCacheEdges, readMeshCacheOutline, readMeshCacheTriangles, readMeshCacheVertices, trianglesCoverOutline, type CacheVertex } from "./meshCache.ts";
import { hex, objectsInFile, type ArchicadObject } from "./objects.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const near = (a: number, b: number, eps = 1e-9): boolean => Math.abs(a - b) <= eps;

// ---- writing made-up objects --------------------------------------------------------------------

class Bytes {
  readonly b: number[] = [];
  get length(): number {
    return this.b.length;
  }
  u8(v: number): this {
    this.b.push(v & 0xff);
    return this;
  }
  u16(v: number): this {
    return this.u8(v).u8(v >> 8);
  }
  u32(v: number): this {
    return this.u16(v & 0xffff).u16(v >>> 16);
  }
  i32(v: number): this {
    return this.u32(v >>> 0);
  }
  f64(v: number): this {
    const a = new Uint8Array(new Float64Array([v]).buffer);
    for (const x of a) this.b.push(x);
    return this;
  }
  hex(h: string): this {
    for (let i = 0; i < h.length; i += 2) this.b.push(parseInt(h.slice(i, i + 2), 16));
    return this;
  }
  zeros(n: number): this {
    for (let i = 0; i < n; i++) this.b.push(0);
    return this;
  }
  /** pad with zeros up to base + off */
  to(base: number, off: number): this {
    if (this.length > base + off) throw new Error(`layout overrun at +${off.toString(16)}`);
    return this.zeros(base + off - this.length);
  }
  attr(v: number): this {
    return this.u16(1).i32(v);
  }
  /** a UTF-16 string: 01 00, a u32 count of code units, the units */
  str(s: string): this {
    this.u16(1).u32(s.length);
    for (const c of s) this.u16(c.charCodeAt(0));
    return this;
  }
  put(o: Bytes | number[]): this {
    for (const x of o instanceof Bytes ? o.b : o) this.b.push(x);
    return this;
  }
  patchU32(at: number, v: number): void {
    for (let i = 0; i < 4; i++) this.b[at + i] = (v >>> (8 * i)) & 0xff;
  }
  data(): Uint8Array {
    return Uint8Array.from(this.b);
  }
}

const { CLASS, LINK } = internals;
const GUID = (n: number): string => n.toString(16).padStart(2, "0").repeat(16);
const FLOOR = GUID(0xa1);
const CACHE = GUID(0xc7);

/** A cache payload: the class GUID, the object header, 5 bytes of class data, the count at 44, then the vertices. */
function cachePayload(cls: string, vertices: readonly CacheVertex[]): Uint8Array {
  const w = new Bytes().hex(cls);
  w.u8(2).u16(0).u32(7).u32(0).u32(1234).u32(0).u32(0);
  w.zeros(5).u32(vertices.length);
  for (const v of vertices) w.f64(v.x).f64(v.y).f64(v.z);
  return w.data();
}

/** An element payload (27 framing): class GUID, object header, base-class chain, element header, body, links. */
function element(cls: string, o: { layer: number; story: number; id: string; links: readonly [number, string, readonly string[]][] }, body: (w: Bytes) => void): Uint8Array {
  const w = new Bytes().hex(cls);
  w.u8(2).u16(0).u32(7).u32(0).u32(1234).u32(0).u32(0);
  w.hex("010001000900820003000001");
  w.hex(cls);
  w.u16(6).u16(2).u16(2).u16(2).u16(3).u16(2).u16(1);
  w.u8(0).attr(o.layer).u16(o.story & 0xffff).u16(0);
  w.attr(0).u32(99);
  w.str(o.id);
  body(w);
  w.patchU32(35, w.length - 39);
  const links = new Bytes().u16(1);
  for (const [tag, type, targets] of [[0x12, LINK.floor, [FLOOR]] as const, ...o.links]) {
    links.u8(tag).hex(type);
    if (tag === 0x01 || tag === 0x02) links.u32(targets.length);
    for (const t of targets) links.hex(t);
  }
  links.u8(0);
  return w.u32(links.length).put(links).data();
}

/**
 * A mesh (27 framing) on the square of side 10 at the origin: its outline ids 101 to 104 and heights
 * `heights` (id, height), no level points, a skirt of 0.5 and the given cache link.
 */
function mesh(heights: readonly [number, number][], cache: string | null, outline: Bytes = polygon([squareAt(0, 0, 10)])): Uint8Array {
  return element(CLASS.mesh, { layer: 4, story: 0, id: "M-1", links: cache ? [[0x11, LINK.meshCache, [cache]]] : [] }, (w) => {
    const E = w.length;
    w.f64(-1).attr(81).attr(82).to(E, 0x37).f64(0.5).to(E, 0x6a);
    w.put(outline);
    w.u32(4).u32(4).u32(1);
    w.u16(1).u16(1).u32(0);
    w.u16(1).u32(0).u32(0).u16(0x49);
    w.u16(1).u16(1).u32(heights.length);
    for (const [id, h] of heights) w.u32(id).f64(h);
    w.u8(1).u32(0x14).u32(0x20).zeros(96).zeros(40);
    w.f64(0).f64(0).f64(10).f64(10).f64(-1.5).f64(2).u8(1);
  });
}

/** A Polygon2D: contours (each closed here), the same layout the construction check writes. */
function polygon(contours: readonly (readonly { x: number; y: number }[])[]): Bytes {
  const pts: { x: number; y: number }[] = [];
  const ends: number[] = [0];
  for (const c of contours) {
    pts.push(...c, c[0]);
    ends.push(pts.length);
  }
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  const body = new Bytes().u8(1).u16(0x1f).f64(Math.min(...xs)).f64(Math.min(...ys)).f64(Math.max(...xs)).f64(Math.max(...ys));
  body.u32(pts.length).u32(0).u32(contours.length).zeros(16);
  for (const p of pts) body.f64(p.x).f64(p.y);
  for (const e of ends) body.u32(e);
  body.u16(1).u32(pts.length + 1).u32(0);
  for (let k = 1; k <= pts.length; k++) body.u32(100 + k);
  body.u16(1).u32(pts.length + 1).u32(0);
  for (let k = 1; k <= pts.length; k++) body.u32(k);
  body.u16(1).u32(contours.length + 1).u32(0);
  for (let k = 1; k <= contours.length; k++) body.u32(k);
  body.hex("010001000000");
  return new Bytes().u16(0x0102).u32(body.length).put(body);
}

const squareAt = (x: number, y: number, s: number): { x: number; y: number }[] => [
  { x, y },
  { x: x + s, y },
  { x: x + s, y: y + s },
  { x, y: y + s },
];

const obj = (guid: string, data: Uint8Array): ArchicadObject => ({ guid, data });

// ---- the cache's vertex table -------------------------------------------------------------------

{
  const verts: CacheVertex[] = [
    { x: 0, y: 0, z: 0.25 },
    { x: 10, y: 0, z: 0.5 },
    { x: 10, y: 10, z: 0.75 },
    { x: 0, y: 10, z: 1 },
  ];
  const payload = cachePayload(MESH_CACHE_CLASS, verts);
  const read = readMeshCacheVertices(payload);
  check(read !== null && read.length === 4 && read.every((v, k) => v.x === verts[k].x && v.y === verts[k].y && v.z === verts[k].z), "cache: the vertex table reads back (count at 44, xyz from 48)");
  check(read !== null && cacheHeightAt(read, 10, 0) === 0.5 && cacheHeightAt(read, 5, 5) === undefined, "cache: a vertex is found by its xy, and a position with none is not");
  check(readMeshCacheVertices(cachePayload(GUID(0x33), verts)) === null, "cache: a payload of another class is refused");
  const short = payload.slice(0, payload.length - 8);
  check(readMeshCacheVertices(short) === null, "cache: a count past the end of the payload is refused");
}

// ---- a mesh read with its cache, and without ---------------------------------------------------

{
  // the list gives 0 for the second vertex (102) and omits none; a 0 is the list's gap
  const heights: [number, number][] = [
    [101, 0.25],
    [102, 0],
    [103, 0.75],
    [104, 1],
  ];
  const cache = cachePayload(MESH_CACHE_CLASS, [
    { x: 0, y: 0, z: 0.25 },
    { x: 10, y: 0, z: 0.5 },
    { x: 10, y: 10, z: 0.75 },
    { x: 0, y: 10, z: 1 },
  ]);
  const withCache = readConstruction(
    new Map<string, ArchicadObject[]>([
      [CLASS.mesh, [obj(GUID(0x04), mesh(heights, CACHE))]],
      [CLASS.meshCache, [obj(CACHE, cache)]],
    ]),
  );
  const m = withCache.meshes[0];
  check(withCache.meshes.length === 1 && Object.keys(withCache.problems).length === 0, "mesh with cache: decodes");
  check(m !== undefined && m.outline[0].map((p) => p.z).join(",") === "0.25,0.5,0.75,1", "mesh with cache: a vertex the list gives 0 takes the cache's height (0.5), the others keep the list's");

  const without = readConstruction(new Map<string, ArchicadObject[]>([[CLASS.mesh, [obj(GUID(0x04), mesh(heights, CACHE))]]]));
  const n = without.meshes[0];
  check(n !== undefined && n.outline[0].map((p) => p.z).join(",") === "0.25,0,0.75,1", "mesh without its cache object: the vertex the list gives 0 stays 0");

  const other = readConstruction(new Map<string, ArchicadObject[]>([[CLASS.mesh, [obj(GUID(0x04), mesh(heights, CACHE))]], [CLASS.meshCache, [obj(CACHE, cachePayload(GUID(0x33), []))]]]));
  check(other.meshes[0]?.outline[0][1].z === 0, "mesh with a cache of another layout: the fallback to 0 stands");
}

// ---- the sample folder -------------------------------------------------------------------------

// ---- the triangles of a cache: a built square and its edge records ------------------------------

/** One 32-byte edge record as the cache lays it out: kind, the two sides' triangle ids, the two vertex indices, -1, -1, 1. */
function edge(kind: number, a: number, b: number, from: number, to: number): number[] {
  return new Bytes().u32(kind).i32(a).i32(b).i32(from).i32(to).i32(-1).i32(-1).i32(1).b;
}

{
  // the Villa Patio 27 layout: the outline's four edges (kind 12, one side each) and the diagonal
  // (kind 2, both sides); triangle 1 is 0-2-3 and triangle 4 is 0-1-2
  const verts: CacheVertex[] = [
    { x: 0, y: 0, z: 0 },
    { x: 10, y: 0, z: 0 },
    { x: 10, y: 10, z: 0 },
    { x: 0, y: 10, z: 0 },
  ];
  const records = [edge(12, -1, 1, 0, 3), edge(12, 4, -1, 0, 1), edge(2, 1, 4, 0, 2), edge(12, 4, -1, 1, 2), edge(12, 1, -1, 2, 3)];
  const withEdges = (rs: number[][]): Uint8Array => Uint8Array.from([...cachePayload(MESH_CACHE_CLASS, verts), ...rs.flat(), ...new Array<number>(40).fill(0)]);
  const square = withEdges(records);
  const tris = readMeshCacheTriangles(square);
  const sorted = (t: readonly number[][] | null): string => (t ?? []).map((x) => x.join("")).sort().join(" ");
  check(readMeshCacheEdges(square, 4).length === 5, "cache edges: five edge records read (the square's four edges and its diagonal)");
  check(tris !== null && sorted(tris) === "012 023", "cache triangles: 0-2-3 and 0-1-2, the two triangles the edge sides name");
  check(tris !== null && trianglesCoverOutline(tris, verts, [[{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }]]), "cache triangles: their 100 m2 is the outline's, within 1e-6");
  check(trianglesCoverOutline([[0, 1, 2]], verts, [[{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }]]) === false, "cache triangles: one triangle of two does not tile the outline, and is refused");
  check(trianglesCoverOutline([[0, 1, 9]], verts, [[{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }]]) === false, "cache triangles: an index past the table is refused");
  const missing = withEdges(records.slice(1));
  check(readMeshCacheTriangles(missing) === null, "cache triangles: an edge missing leaves a triangle with fewer than three edges, and the cache is refused (null)");
}

// ---- Archicad's triangles on a mesh, and their heights ----------------------------------------

{
  // the mesh from the earlier block with its cache holding the square's edges: the cache triangles
  // come through, and the vertex the list gives 0 (102, at (10, 0)) takes the cache's 0.5
  const heights: [number, number][] = [
    [101, 0.25],
    [102, 0],
    [103, 0.75],
    [104, 1],
  ];
  const cacheVerts: CacheVertex[] = [
    { x: 0, y: 0, z: 0.25 },
    { x: 10, y: 0, z: 0.5 },
    { x: 10, y: 10, z: 0.75 },
    { x: 0, y: 10, z: 1 },
  ];
  const cacheRecords = [[12, -1, 1, 0, 3], [12, 4, -1, 0, 1], [2, 1, 4, 0, 2], [12, 4, -1, 1, 2], [12, 1, -1, 2, 3]].map((r) => edge(r[0], r[1], r[2], r[3], r[4]));
  const cacheBytes = Uint8Array.from([...cachePayload(MESH_CACHE_CLASS, cacheVerts), ...cacheRecords.flat(), ...new Array<number>(40).fill(0)]);
  const built = readConstruction(
    new Map<string, ArchicadObject[]>([
      [CLASS.mesh, [obj(GUID(0x04), mesh(heights, CACHE))]],
      [CLASS.meshCache, [obj(CACHE, cacheBytes)]],
    ]),
  );
  const bm = built.meshes[0];
  check(bm?.cacheTriangles?.length === 2, "mesh with a cache of triangles: the two triangles come through as the mesh's cacheTriangles");
  const zAt = (x: number, y: number): number | undefined => bm?.cacheTriangles?.flat().find((p) => near(p.x, x) && near(p.y, y))?.z;
  check(zAt(10, 0) === 0.5 && zAt(0, 0) === 0.25 && zAt(10, 10) === 0.75 && zAt(0, 10) === 1, "mesh with a cache of triangles: each vertex keeps the height the mesh's outline gives it (the cache's 0.5 where the list gives 0)");
  const plain = readConstruction(new Map<string, ArchicadObject[]>([[CLASS.mesh, [obj(GUID(0x04), mesh(heights, CACHE))]]]));
  check(plain.meshes[0]?.cacheTriangles === undefined, "mesh without a cache object: no cacheTriangles, Rodeo triangulates the top");
}

/** The top surface of a mesh: its triangles (not the underside or the sides) and their area in metres. With `own`, Archicad's triangles where the mesh has them. */
function topOf(m: Mesh, own: boolean): { triangles: number; area: number; own: boolean } {
  const floor = m.level - m.skirt;
  const outline = m.outline.map((ring) => ring.map((p): readonly [number, number, number] => [p.x, p.y, m.level + p.z]));
  const inner = m.points.map((p): readonly [number, number, number] => [p.x, p.y, m.level + p.z]);
  const cache = own && m.cacheTriangles ? m.cacheTriangles.map((t) => t.map((p): Vec => [p.x, p.y, m.level + p.z]) as [Vec, Vec, Vec]) : undefined;
  const faces = terrainFaces(outline, inner, floor, cache);
  let triangles = 0;
  let area = 0;
  for (const f of faces) {
    if (f.length !== 9) continue;
    const z = [f[2], f[5], f[8]];
    if (z.every((v) => near(v, floor, 1e-9))) continue;
    triangles++;
    const [a, b, c] = [0, 3, 6].map((i) => [f[i], f[i + 1], f[i + 2]]);
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const cr = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    area += Math.hypot(cr[0], cr[1], cr[2]) / 2;
  }
  return { triangles, area, own: cache !== undefined };
}

/** Whether the cached box agrees with the mesh's heights: its height is the highest point plus the skirt. */
function boxAgrees(m: Mesh): boolean {
  if (!m.box) return false;
  const top = Math.max(...m.outline.flat().map((p) => p.z), ...m.points.map((p) => p.z));
  return near(m.box.max.z - m.box.min.z, top + m.skirt, 1e-3);
}

// ---- a kind-4 edge, the outline loop, and a polygon with arc edges ------------------------------

{
  // a kind-4 edge is the square's diagonal: its two ids after its ends are 0 and 1, not -1, -1, and
  // the triangles it names group as with a kind-2 diagonal
  const verts: CacheVertex[] = [
    { x: 0, y: 0, z: 0 },
    { x: 10, y: 0, z: 0 },
    { x: 10, y: 10, z: 0 },
    { x: 0, y: 10, z: 0 },
  ];
  const kind4 = (a: number, b: number, f: number, t: number, x: number, y: number): number[] => new Bytes().u32(4).i32(a).i32(b).i32(f).i32(t).i32(x).i32(y).b;
  const records = [edge(12, -1, 1, 0, 3), edge(12, 4, -1, 0, 1), kind4(1, 4, 0, 2, 0, 1), edge(12, 4, -1, 1, 2), edge(12, 1, -1, 2, 3)];
  const bytes = Uint8Array.from([...cachePayload(MESH_CACHE_CLASS, verts), ...records.flat(), ...new Array<number>(40).fill(0)]);
  const tris = readMeshCacheTriangles(bytes);
  const sorted = (t: readonly number[][] | null): string => (t ?? []).map((x) => x.join("")).sort().join(" ");
  check(readMeshCacheEdges(bytes, 4).length === 5 && tris !== null && sorted(tris) === "012 023", "cache kind 4: a diagonal with ids 0 and 1 after its ends groups the two triangles, as a kind-2 diagonal does");
  const noSides = Uint8Array.from([...cachePayload(MESH_CACHE_CLASS, verts), ...[edge(12, -1, 1, 0, 3), edge(12, 4, -1, 0, 1), kind4(-1, 4, 0, 2, 0, 1), edge(12, 4, -1, 1, 2), edge(12, 1, -1, 2, 3)].flat(), ...new Array<number>(40).fill(0)]);
  check(readMeshCacheEdges(noSides, 4).length === 4, "cache kind 4: a kind-4 edge with no triangle on one side is not read");
}

{
  // the outline loop: a square's four outline edges (kind 12) join into one loop, in order
  const verts: CacheVertex[] = [
    { x: 0, y: 0, z: 0 },
    { x: 10, y: 0, z: 0 },
    { x: 10, y: 10, z: 0 },
    { x: 0, y: 10, z: 0 },
  ];
  const outlineOnly = (ids: readonly [number, number][]): Uint8Array => Uint8Array.from([...cachePayload(MESH_CACHE_CLASS, verts), ...ids.flatMap(([f, t]) => edge(12, 1, -1, f, t)), ...new Array<number>(40).fill(0)]);
  const loop = readMeshCacheOutline(outlineOnly([[0, 1], [1, 2], [2, 3], [3, 0]]));
  check(loop !== null && loop.join("") === "0123", "cache outline: four outline edges form the square's loop, in order");
  check(readMeshCacheOutline(outlineOnly([[0, 1], [1, 2], [2, 3]])) === null, "cache outline: three outline edges for four vertices make no loop (null)");
  check(readMeshCacheOutline(outlineOnly([[0, 1], [1, 2], [2, 0], [3, 3]])) === null, "cache outline: a second loop with a vertex off it is refused (null)");
}

// A polygon whose contour is `chord` (closed by its first point) with arc edges: each arc is [begin
// index, angle] as Archicad stores it, the begin index counting the contour's points from 1 after the
// lead point (the first point after the (0, 0) lead is index 1).
function arcPolygon(chord: readonly { x: number; y: number }[], arcs: readonly [number, number][]): Bytes {
  const pts = [...chord, chord[0]];
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  const body = new Bytes().u8(1).u16(0x1f).f64(Math.min(...xs)).f64(Math.min(...ys)).f64(Math.max(...xs)).f64(Math.max(...ys));
  body.u32(pts.length).u32(arcs.length).u32(1).zeros(16);
  for (const p of pts) body.f64(p.x).f64(p.y);
  body.zeros(16);
  for (const [begin, angle] of arcs) body.u32(begin).u32(0).f64(angle);
  body.u32(0).u32(pts.length);
  return new Bytes().u16(0x0102).u32(body.length).put(body);
}

{
  // a circle of radius 5 on (5, 0) through (0, 0) and (10, 0): its outline is the two half-circle arcs
  // (each pi), and the cache holds an eight-point loop on the circle, with a fan of six triangles
  const cx = 5;
  const r = 5;
  const ring = Array.from({ length: 8 }, (_, k) => {
    const t = Math.PI + (k * Math.PI) / 4;
    return { x: cx + r * Math.cos(t), y: r * Math.sin(t) };
  });
  const verts: CacheVertex[] = ring.map((p) => ({ x: p.x, y: p.y, z: 0 }));
  const outline = arcPolygon([{ x: 0, y: 0 }, { x: 10, y: 0 }], [[1, Math.PI], [2, Math.PI]]);
  // the fan from vertex 0: triangle k is (0, k, k + 1) for k = 1..6; an outline edge (k, k + 1) names
  // the triangle that holds it (edge 0-1 is in triangle 1, edge 7-0 in triangle 6), and the diagonal
  // (0, j) for j = 2..6 names the triangles either side of it, j - 1 and j
  const outlineEdges: number[][] = [];
  for (let k = 0; k < 8; k++) {
    const tri = k === 0 ? 1 : k === 7 ? 6 : k;
    outlineEdges.push(edge(12, tri, -1, k, (k + 1) % 8));
  }
  const diagonals: number[][] = [];
  for (let j = 2; j <= 6; j++) diagonals.push(edge(2, j - 1, j, 0, j));
  const cache = Uint8Array.from([...cachePayload(MESH_CACHE_CLASS, verts), ...[...outlineEdges, ...diagonals].flat(), ...new Array<number>(40).fill(0)]);
  const withCache = readConstruction(
    new Map<string, ArchicadObject[]>([
      [CLASS.mesh, [obj(GUID(0x04), mesh([], CACHE, outline))]],
      [CLASS.meshCache, [obj(CACHE, cache)]],
    ]),
  );
  const cm = withCache.meshes[0];
  check(cm !== undefined && cm.outline[0].length === 8, "arc outline with its cache loop: the outline is the cache's eight-point loop, not the two arc ends");
  check(cm?.cacheTriangles?.length === 6, "arc outline with its cache loop: the cache's six triangles tile that loop and are used");
  const noCache = readConstruction(new Map<string, ArchicadObject[]>([[CLASS.mesh, [obj(GUID(0x04), mesh([], null, outline))]]]));
  const flat = noCache.meshes[0];
  const area = flat ? Math.abs(flat.outline[0].reduce((s, p, i, a) => s + (p.x * a[(i + 1) % a.length].y - a[(i + 1) % a.length].x * p.y), 0)) / 2 : 0;
  check(flat !== undefined && flat.outline[0].length > 2 && Math.abs(area - Math.PI * r * r) < 0.03 * Math.PI * r * r, "arc outline without a cache: the arcs are flattened, and the flat outline's area is the circle's within 3%");
  const square = Array.from({ length: 4 }, (_, k) => ({ x: [0, 10, 10, 0][k], y: [0, 0, 10, 10][k], z: 0 }));
  const notLoop = Uint8Array.from([...cachePayload(MESH_CACHE_CLASS, square), ...[[0, 1], [1, 2], [2, 3], [3, 0]].flatMap(([f, t]) => edge(12, 1, -1, f, t)), ...new Array<number>(40).fill(0)]);
  const wrong = readConstruction(new Map<string, ArchicadObject[]>([[CLASS.mesh, [obj(GUID(0x04), mesh([], CACHE, outline))]], [CLASS.meshCache, [obj(CACHE, notLoop)]]]));
  check(wrong.meshes[0] !== undefined && wrong.meshes[0].outline[0].length > 4 && wrong.meshes[0].cacheTriangles === undefined, "arc outline with a cache loop that does not follow the arcs: the loop is refused and the arcs are flattened");
}

const folder = process.env.PLN_SAMPLES?.replace(/^~/, process.env.HOME ?? "~");
if (folder) {
  const files = readdirSync(folder)
    .filter((f) => /\.(pln|pla)$/i.test(f))
    .sort();
  let meshesTotal = 0;
  let hadCache = 0;
  let ownMeshes = 0;
  let ownUsed = 0;
  let boxBefore = 0;
  let boxAfter = 0;
  let boxN = 0;
  for (const file of files) {
    const objects = objectsInFile(new Uint8Array(readFileSync(join(folder, file))), CONSTRUCTION_CLASSES);
    const after = readConstruction(objects);
    const withoutCache = new Map(objects);
    withoutCache.delete(CLASS.meshCache);
    const before = readConstruction(withoutCache);
    const caches = new Map((objects.get(CLASS.meshCache) ?? []).map((o) => [o.guid, o]));
    const meshData = new Map((objects.get(CLASS.mesh) ?? []).map((o) => [o.guid, o.data]));
    for (const m of after.meshes) {
      const b = before.meshes.find((x) => x.guid === m.guid);
      const d = meshData.get(m.guid);
      const link = d ? cacheLinkOf(d) : null;
      const cache = link ? caches.get(link) : undefined;
      const cacheVerts = cache ? readMeshCacheVertices(cache.data) : null;
      meshesTotal++;
      if (cacheVerts) hadCache++;
      const outlineXY = m.outline.flat();
      const found = cacheVerts ? outlineXY.filter((p) => cacheHeightAt(cacheVerts, p.x, p.y) !== undefined).length : 0;
      // before: the polygon's own points as the reader took them (arc ends only, no triangles), at the cache's heights
      const chords = m.outlinePolygon.contours.map((c) => c.map((p) => ({ x: p.x, y: p.y, z: (cacheVerts ? cacheHeightAt(cacheVerts, p.x, p.y) : undefined) ?? 0 })));
      const tb = topOf({ ...m, outline: chords, cacheTriangles: undefined }, false);
      const ta = topOf(m, true);
      const arcs = m.outlinePolygon.arcs.length;
      const chordPoints = m.outlinePolygon.contours.reduce((s, c) => s + c.length, 0);
      const source = arcs === 0 ? "polygon" : cacheVerts && outlineXY.length === cacheVerts.length ? "arc loop from cache" : "arcs flattened";
      if (ta.own) ownUsed++;
      if (m.cacheTriangles) ownMeshes++;
      if (m.box) {
        boxN++;
        if (b && boxAgrees(b)) boxBefore++;
        if (boxAgrees(m)) boxAfter++;
      }
      console.log(
        `${file} mesh ${m.id} polygon points ${chordPoints} arcs ${arcs} outline ${chords.flat().length} -> ${outlineXY.length} (${source}) level points ${m.points.length} cache ${cacheVerts ? cacheVerts.length : "none"} outline found in cache ${found} top triangles ${tb.triangles} -> ${ta.triangles} top area ${tb.area.toFixed(3)} -> ${ta.area.toFixed(3)} m2 ${ta.own ? "archicad triangles" : "rodeo triangles"}`,
      );
    }
  }
  console.log(`meshes ${meshesTotal}, with a cache ${hadCache}, cache triangles that tile the outline ${ownMeshes} (used ${ownUsed}), cached boxes agreeing with heights ${boxBefore} before, ${boxAfter} after, of ${boxN}`);
  check(meshesTotal === 0 || hadCache === meshesTotal, `sample meshes: every one has a readable cache ${hadCache}/${meshesTotal}`);
}

/** The cache a mesh's payload links to (tag 11, the link type of meshCache.ts), read from its links section. */
function cacheLinkOf(d: Uint8Array): string | null {
  const u32 = (o: number): number => (d[o] | (d[o + 1] << 8) | (d[o + 2] << 16) | (d[o + 3] << 24)) >>> 0;
  let p = 39 + u32(35);
  if (p + 6 > d.length) return null;
  const end = p + 4 + u32(p);
  p += 6;
  while (p < end && p < d.length) {
    const tag = d[p++];
    if (tag === 0 || p + 16 > end) break;
    const type = hex(d, p, 16);
    p += 16;
    let n = 1;
    if (tag === 0x01 || tag === 0x02) {
      n = u32(p);
      p += 4;
    } else if (tag !== 0x11 && tag !== 0x12) break;
    if (tag === 0x11 && type === MESH_CACHE_LINK) return hex(d, p, 16);
    p += 16 * n;
  }
  return null;
}

console.log(failures ? `${failures} failed` : "all ok");
process.exit(failures ? 1 : 0);

