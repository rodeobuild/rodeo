// BINARY: a library part's 3D model kept as binary data in its own file (the .gsm's 3DBN section)
// rather than written out as GDL, as Archicad stores a model converted from another program (the
// Designer Chair parts of the sample projects). The section holds the B-rep GDL's VERT, EDGE and PGON
// statements would make, body by body, in the part's own coordinates:
//   "NBD3" "WW" u16 version, u32 length, u32 1, u32 layout (4012 or 4020), u32 0, u32 bodies,
//   u32 polygons, u32 polygon edges, u32 edges, u32 corners, u32 normals, …
//   then each body's record, then the polygons, the polygon edges (i32, signed, 1-based), the edges,
//   the corners (3 f64) and the normals (3 f64), then the materials.
// A body record holds its box (6 f32) and the 1-based first and last of its polygons, polygon edges,
// edges, corners and normals; within a body every index counts from its own first. A polygon names its
// first and last polygon edge (0-based in the body), a polygon edge an edge (negative: walked backwards),
// an edge its two corners (0-based in the body). The two layouts differ in their record sizes, found by
// taking the sample parts apart: layout 4020 (Designer Chair 13) has 136-byte body records after an
// 84-byte header, 32-byte polygons and 24-byte edges; layout 4012 (Designer Chair 01) has 76-byte body
// records after a 76-byte header, 28-byte polygons and 20-byte edges. Bodies with no polygons are lines,
// which are not drawn. A section that doesn't hold together (an index out of its body, a table running
// past the end) is not read at all.
//
//   BINARY mode [, section [, body]]: draws the part's binary model, all of its bodies or the one
//   numbered (from 1); mode 0 draws it in the current material (the stored materials are not read).

import { brepFaces } from "./primitives.ts";
import { registerCommands, type Command, type Runtime, type Vec3 } from "./runtime.ts";

/** One body of a binary model: its corners, its edges (0-based corners) and its polygons (signed 1-based edges, 0 opening a hole). */
export interface BinaryBody {
  readonly verts: readonly Vec3[];
  readonly edges: readonly { a: number; b: number }[];
  readonly pgons: readonly (readonly number[])[];
}

/** A part's binary model: its bodies in the order the section lists them (a line body has no polygons). */
export interface Binary3d {
  readonly bodies: readonly BinaryBody[];
}

interface Layout {
  readonly header: number;
  readonly bodyRecord: number;
  /** where the five ranges sit in a body record */
  readonly ranges: number;
  readonly pgon: number;
  /** the polygon's first and last polygon edge, as word indices in its record */
  readonly pgonFirst: number;
  readonly edge: number;
  /** the edge's first corner, as a word index in its record (the second corner and the polygons follow) */
  readonly edgeA: number;
}

const LAYOUTS: Readonly<Record<number, Layout>> = {
  4020: { header: 0x54, bodyRecord: 136, ranges: 0x30, pgon: 32, pgonFirst: 4, edge: 24, edgeA: 2 },
  4012: { header: 0x4c, bodyRecord: 76, ranges: 0x24, pgon: 28, pgonFirst: 3, edge: 20, edgeA: 1 },
};

/** Why a section was not read, for the run's warning; null when it was. */
export function binaryLayoutProblem(section: Uint8Array): string | null {
  if (section.length < 0x30) return "too short";
  if (String.fromCharCode(...section.subarray(0, 4)) !== "NBD3") return "not a 3D binary section";
  const layout = new DataView(section.buffer, section.byteOffset, section.byteLength).getUint32(0x10, true);
  return LAYOUTS[layout] ? null : `layout ${layout}`;
}

/** Reads a part's 3DBN section; null when it isn't one of the layouts known or doesn't hold together. */
export function readBinary3d(section: Uint8Array): Binary3d | null {
  if (binaryLayoutProblem(section) !== null) return null;
  const dv = new DataView(section.buffer, section.byteOffset, section.byteLength);
  const u32 = (o: number): number => dv.getUint32(o, true);
  const i32 = (o: number): number => dv.getInt32(o, true);
  const L = LAYOUTS[u32(0x10)];
  const nBodies = u32(0x18), nPgon = u32(0x1c), nPedge = u32(0x20), nEdge = u32(0x24), nVert = u32(0x28), nNorm = u32(0x2c);
  const pgonAt = L.header + nBodies * L.bodyRecord;
  const pedgeAt = pgonAt + nPgon * L.pgon;
  const edgeAt = pedgeAt + nPedge * 4;
  const vertAt = edgeAt + nEdge * L.edge;
  const end = vertAt + nVert * 24 + nNorm * 24;
  if (nBodies > 100_000 || end > section.length) return null;
  const bodies: BinaryBody[] = [];
  for (let b = 0; b < nBodies; b++) {
    const r = L.header + b * L.bodyRecord + L.ranges;
    const range = (k: number): [number, number] => [i32(r + 8 * k), i32(r + 8 * k + 4)];
    const [p0, p1] = range(0), [e0, e1] = range(1), [g0, g1] = range(2), [v0, v1] = range(3);
    // a line body (no polygons) is not drawn
    if (!(p0 >= 1 && p1 >= p0 && p1 <= nPgon)) {
      bodies.push({ verts: [], edges: [], pgons: [] });
      continue;
    }
    if (!(e0 >= 1 && e1 >= e0 - 1 && e1 <= nPedge && g0 >= 1 && g1 >= g0 - 1 && g1 <= nEdge && v0 >= 1 && v1 >= v0 - 1 && v1 <= nVert)) return null;
    const verts: Vec3[] = [];
    for (let k = v0 - 1; k < v1; k++) {
      const o = vertAt + 24 * k;
      verts.push([dv.getFloat64(o, true), dv.getFloat64(o + 8, true), dv.getFloat64(o + 16, true)]);
    }
    const edges: { a: number; b: number }[] = [];
    for (let k = g0 - 1; k < g1; k++) {
      const o = edgeAt + L.edge * k + 4 * L.edgeA;
      const a = i32(o), c = i32(o + 4);
      if (a < 0 || c < 0 || a >= verts.length || c >= verts.length) return null;
      edges.push({ a, b: c });
    }
    const nBodyPedges = e1 - e0 + 1;
    const pgons: number[][] = [];
    for (let k = p0 - 1; k < p1; k++) {
      const o = pgonAt + L.pgon * k + 4 * L.pgonFirst;
      const first = i32(o), last = i32(o + 4);
      if (first < 0 || last < first || last >= nBodyPedges) return null;
      const signed: number[] = [];
      for (let j = first; j <= last; j++) {
        const s = i32(pedgeAt + 4 * (e0 - 1 + j));
        if (Math.abs(s) > edges.length) return null;
        signed.push(s);
      }
      pgons.push(signed);
    }
    bodies.push({ verts, edges, pgons });
  }
  return { bodies };
}

/** The part's binary model as the run was given it: null when it has none (or none that could be read). */
const binaryOf = (rt: Runtime): Binary3d | null => rt.binary?.() ?? null;

const binary: Command = (rt, args) => {
  try {
    const model = binaryOf(rt);
    if (!model) {
      rt.warn("BINARY: no binary 3D data in the part");
      return;
    }
    const v = rt.numbers(args);
    const section = v[1] ?? 1;
    if (section !== 1) {
      rt.warn(`BINARY: section ${section}`);
      return;
    }
    const which = Math.round(v[2] ?? 0);
    const bodies = which > 0 ? model.bodies.slice(which - 1, which) : model.bodies;
    if (which > model.bodies.length) rt.warn(`BINARY: body ${which} of ${model.bodies.length}`);
    for (const b of bodies) {
      if (!b.pgons.length) continue;
      const made = brepFaces(b, rt.state.material);
      if (made.broken) rt.warn(`BINARY: ${made.broken} polygons refer to missing edges or corners`);
      if (made.faces.length) rt.model.body(made.faces, made.closed);
    }
  } catch (err) {
    rt.warn(`BINARY: ${(err as Error).message}`);
  }
};

registerCommands({ BINARY: binary });
