// A flat-faced body as Vectorworks keeps one: a type-114 record whose section 0 is its points, section
// 13 its edges (two points each) and section 19 the Parasolid part, a binary XT transmit file (FORMAT.md
// §4, 114). Every body Vectorworks 2022 to 2027 saves for a wall, a solid or an extrude has the Parasolid
// part; Rodeo's own bodies had only the points and edges.
//
// The XT is written node by node as Parasolid 38 writes a wall's bodies in the public vwx-rosetta files
// (schema SCH_3801180_38101_13006, its node layouts named in the file where they differ from schema 13006's):
// a body, its regions, shells, faces, loops, fins, edges and vertices, with a plane under each face, a line
// under each edge and a point under each vertex. Lengths are in units of 10 metres (1 mm is 1e-4).

import { f64, setF64, setU16, setU32, setU64, u16, u32 } from "./bytes.ts";

/** A flat face: its outline, then its holes, each a ring of point indices, anticlockwise seen from the side it faces (holes clockwise). */
export type FlatFace = readonly (readonly number[])[];

export interface FlatBody {
  /** x, y, z of each point, mm */
  readonly points: readonly number[];
  readonly faces: readonly FlatFace[];
  /** a closed body, its faces turned outward; else one face standing alone (a sheet) */
  readonly solid: boolean;
}

const BODY = 114;
const HEAD = 0x50;
const DIRECTORY = 0x5a;
const SLOTS = 14;
const FIRST_SECTION = 0xba;
/** set at +0x51 of a closed body, not of a sheet */
const SOLID_BIT = 0x08;
const SEC_POINTS = 0;
const SEC_EDGES = 13;
const SEC_LINES = 14;
const SEC_XT = 19;

/** mm to the XT's lengths */
const XT_SCALE = 1e-4;
/** the XT's "no value" */
const XT_NULL = -31415800000000;
/** indices above this are written another way, which no file here shows */
const MAX_NODES = 32000;

const bytesOf = (h: string): Uint8Array => Uint8Array.from(h.match(/../g) ?? [], (b) => parseInt(b, 16));
/** "PS", the modeller's version, the schema and its counts, up to the first node */
const XT_HEAD = bytesOf(
  "5053000000333a205452414e534d49542046494c452063726561746564206279206d6f64656c6c65722076657273696f6e2033383031313830" +
    "000000175343485f333830313138305f33383130315f313330303600f900000000",
);
const SAME = bytesOf("ff");
/** each node type's layout as its first node carries it: ff for schema 13006's own, else the fields copied, put in and added */
const LAYOUT: Readonly<Record<number, Uint8Array>> = {
  12: bytesOf(
    "2443434349076c61747469636500de000143434349046d65736803ee00014908706f6c796c696e6503f00001434343434343434449056f776e65720410" +
      "00014343434910626f756e646172795f6c61747469636500de0001434343490d626f756e646172795f6d65736803ee00014911626f756e646172795f" +
      "706f6c796c696e6503f000014343434110696e6465785f6d61705f6f66667365740000000101644109696e6465785f6d61700052000141116e6f6465" +
      "5f69645f696e6465785f6d6170005200014114736368656d615f656d62656464696e675f6d61700052000141056368696c64000c0001410e6c6f7765" +
      "73745f6e6f64655f696400000001016441106d6573685f6f66667365745f6461746100ce00015a",
  ),
  19: bytesOf("0943434343434349056672616d6500e600014341056f776e6572000c00015a"),
};

type Vec = readonly [number, number, number];
const minus = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const length = (a: Vec): number => Math.hypot(a[0], a[1], a[2]);
const unit = (a: Vec): Vec | null => {
  const l = length(a);
  return l > 0 ? [a[0] / l, a[1] / l, a[2] / l] : null;
};

/** A ring's normal by its area (Newell's), not of length 1. */
function ringNormal(points: readonly number[], ring: readonly number[]): Vec {
  const n = [0, 0, 0];
  for (let i = 0; i < ring.length; i++) {
    const a = 3 * ring[i];
    const b = 3 * ring[(i + 1) % ring.length];
    n[0] += (points[a + 1] - points[b + 1]) * (points[a + 2] + points[b + 2]);
    n[1] += (points[a + 2] - points[b + 2]) * (points[a] + points[b]);
    n[2] += (points[a] - points[b]) * (points[a + 1] + points[b + 1]);
  }
  return [n[0], n[1], n[2]];
}

/** The bytes of an XT being written, numbers big-endian. */
class XtWriter {
  private out = new Uint8Array(4096);
  private view = new DataView(this.out.buffer);
  private n = 0;
  private seen = new Set<number>();

  private room(more: number): void {
    if (this.n + more <= this.out.length) return;
    const wider = new Uint8Array(Math.max(this.out.length * 2, this.n + more));
    wider.set(this.out);
    this.out = wider;
    this.view = new DataView(wider.buffer);
  }
  raw(b: Uint8Array): void {
    this.room(b.length);
    this.out.set(b, this.n);
    this.n += b.length;
  }
  u8(...values: number[]): void {
    this.room(values.length);
    for (const v of values) this.out[this.n++] = v;
  }
  i32(v: number): void {
    this.room(4);
    this.view.setInt32(this.n, v);
    this.n += 4;
  }
  /** a node's index, or 1 for none */
  ptr(...values: number[]): void {
    this.room(2 * values.length);
    for (const v of values) {
      this.view.setInt16(this.n, v);
      this.n += 2;
    }
  }
  f64(...values: number[]): void {
    this.room(8 * values.length);
    for (const v of values) {
      this.view.setFloat64(this.n, v);
      this.n += 8;
    }
  }
  /** starts a node: its type, its layout the first time, its index */
  node(type: number, index: number): void {
    this.ptr(type);
    if (!this.seen.has(type)) {
      this.seen.add(type);
      this.raw(LAYOUT[type] ?? SAME);
    }
    this.ptr(index);
  }
  done(): Uint8Array {
    return this.out.slice(0, this.n);
  }
}

const NONE = 1;
const PLUS = 0x2b;
const MINUS = 0x2d;
const VOID_REGION = 0x56;
const SOLID_REGION = 0x53;

interface Fin {
  loop: number;
  edge: number;
  /** the vertex it runs to */
  vertex: number;
  plus: boolean;
  forward: number;
  backward: number;
}

/**
 * The Parasolid part of a flat-faced body, or null when it isn't one Parasolid would take: a solid whose edges
 * don't each join two faces, a hollow or inside-out one, a face with no area, a sheet of more than one face, or
 * more nodes than the short indices hold.
 */
export function xtOfBody(body: FlatBody): Uint8Array | null {
  const { points, faces, solid } = body;
  if (!faces.length || (!solid && faces.length !== 1)) return null;
  const at = (v: number): Vec => [points[3 * v], points[3 * v + 1], points[3 * v + 2]];
  // vertices as the faces use them, and one edge for each pair two of them share
  const vertexOf = new Map<number, number>();
  const vertices: number[] = [];
  const vertex = (p: number): number => {
    let v = vertexOf.get(p);
    if (v === undefined) {
      v = vertices.length;
      vertexOf.set(p, v);
      vertices.push(p);
    }
    return v;
  };
  const edges: { from: number; to: number; fins: [number, number] }[] = [];
  const edgeOf = new Map<number, number>();
  const fins: Fin[] = [];
  const loops: { face: number; fin: number; next: number }[] = [];
  const planes: { origin: Vec; normal: Vec; along: Vec }[] = [];
  const firstLoop: number[] = [];
  const count = points.length / 3;
  for (let f = 0; f < faces.length; f++) {
    const rings = faces[f];
    if (!rings.length || rings.some((r) => r.length < 3)) return null;
    const normal = unit(ringNormal(points, rings[0]));
    if (!normal) return null;
    const origin = at(rings[0][0]);
    // the plane's own x: along the ring's longest side, square to the normal
    let along: Vec | null = null;
    let longest = 0;
    rings[0].forEach((p, i) => {
      const side = minus(at(rings[0][(i + 1) % rings[0].length]), at(p));
      if (length(side) > longest) {
        longest = length(side);
        along = side;
      }
    });
    if (!along) return null;
    const across = unit(cross(normal, along));
    const x = across && unit(cross(across, normal));
    if (!x) return null;
    planes.push({ origin, normal, along: x });
    firstLoop.push(loops.length);
    rings.forEach((ring, r) => {
      const loop = loops.length;
      loops.push({ face: f, fin: fins.length, next: r + 1 < rings.length ? loop + 1 : -1 });
      const base = fins.length;
      for (let i = 0; i < ring.length; i++) {
        const from = vertex(ring[i]);
        const to = vertex(ring[(i + 1) % ring.length]);
        fins.push({ loop, edge: -1, vertex: to, plus: true, forward: base + ((i + 1) % ring.length), backward: base + ((i + ring.length - 1) % ring.length) });
        const key = Math.min(from, to) * count + Math.max(from, to);
        const had = edgeOf.get(key);
        const me = fins.length - 1;
        if (had === undefined) {
          edgeOf.set(key, edges.length);
          fins[me].edge = edges.length;
          edges.push({ from, to, fins: [me, -1] });
        } else {
          const e = edges[had];
          // a second side runs the other way; a third face, or two running alike, isn't a solid's edge
          if (e.fins[1] >= 0 || e.from !== to || from === to) return null;
          e.fins[1] = me;
          fins[me].edge = had;
          fins[me].plus = false;
        }
      }
    });
  }
  if (edges.some((e) => e.from === e.to || (solid ? e.fins[1] < 0 : e.fins[1] >= 0))) return null;
  if (!solid) {
    // the far side of a sheet's edge: a fin with no loop
    edges.forEach((e, i) => {
      fins.push({ loop: -1, edge: i, vertex: e.from, plus: false, forward: -1, backward: -1 });
      e.fins[1] = fins.length - 1;
    });
  }

  // the faces joined to one another make one lump; each must enclose its space from outside
  const lumpOf = new Int32Array(faces.length).fill(-1);
  const lumps: number[][] = [];
  if (solid) {
    const finsOf: number[][] = faces.map(() => []);
    fins.forEach((fin, i) => finsOf[loops[fin.loop].face].push(i));
    for (let f = 0; f < faces.length; f++) {
      if (lumpOf[f] >= 0) continue;
      const mine: number[] = [];
      const todo = [f];
      lumpOf[f] = lumps.length;
      while (todo.length) {
        const g = todo.pop()!;
        mine.push(g);
        for (const i of finsOf[g]) {
          const e = edges[fins[i].edge];
          const other = loops[fins[e.fins[0] === i ? e.fins[1] : e.fins[0]].loop].face;
          if (lumpOf[other] < 0) {
            lumpOf[other] = lumps.length;
            todo.push(other);
          }
        }
      }
      let volume = 0;
      const o = at(faces[f][0][0]);
      for (const g of mine) {
        for (const ring of faces[g]) {
          const a = minus(at(ring[0]), o);
          for (let i = 1; i + 1 < ring.length; i++) {
            const c = cross(minus(at(ring[i]), o), minus(at(ring[i + 1]), o));
            volume += a[0] * c[0] + a[1] * c[1] + a[2] * c[2];
          }
        }
      }
      if (!(volume > 0)) return null;
      lumps.push(mine.sort((a, b) => a - b));
    }
  } else {
    lumpOf[0] = 0;
    lumps.push([0]);
  }

  // indices: the body is 2 (1 is "none"), then each kind of node in a run of its own
  let next = 3;
  const run = (n: number): ((i: number) => number) => {
    const first = next;
    next += n;
    return (i) => (i < 0 ? NONE : first + i);
  };
  // a solid has the void round it and a region for each lump, each lump a shell on either side; a sheet has the void alone
  const regionAt = run(1 + (solid ? lumps.length : 0));
  const shellAt = run(solid ? 2 * lumps.length : 1);
  const faceAt = run(faces.length);
  const loopAt = run(loops.length);
  const finAt = run(fins.length);
  const edgeAt = run(edges.length);
  const vertexAt = run(vertices.length);
  const planeAt = run(faces.length);
  const lineAt = run(edges.length);
  const pointAt = run(vertices.length);
  if (next > MAX_NODES) return null;
  const outer = (lump: number): number => shellAt(solid ? lumps.length + lump : 0);
  const inner = (lump: number): number => shellAt(lump);
  let id = 0;
  const w = new XtWriter();
  w.raw(XT_HEAD);
  const prev = (at_: (i: number) => number, i: number): number => (i > 0 ? at_(i - 1) : NONE);
  const following = (at_: (i: number) => number, i: number, n: number): number => (i + 1 < n ? at_(i + 1) : NONE);

  const ids = next;
  w.node(12, 2);
  w.i32(ids);
  w.ptr(NONE, NONE, NONE, NONE, NONE, NONE, NONE, NONE, NONE);
  w.f64(1000.0000000000001, 1e-8);
  w.ptr(NONE, NONE, NONE);
  w.u8(1);
  w.ptr(NONE);
  w.u8(solid ? 1 : 3, 1);
  w.ptr(solid ? inner(0) : outer(0), NONE, planeAt(0), lineAt(0), pointAt(0), NONE, NONE, regionAt(0), edgeAt(0), vertexAt(0));
  w.i32(0);
  w.ptr(NONE, NONE, NONE, NONE);
  w.i32(0);
  w.ptr(NONE);

  const region = (i: number, shell: number, type: number, n: number): void => {
    w.node(19, regionAt(i));
    w.i32(++id);
    w.ptr(NONE, 2, following(regionAt, i, n), prev(regionAt, i), shell, NONE);
    w.u8(type);
    w.ptr(NONE);
  };
  const shell = (index: number, nextShell: number, backFace: number, regionIndex: number, frontFace: number, ofBody: number): void => {
    w.node(13, index);
    w.i32(++id);
    w.ptr(NONE, ofBody, nextShell, backFace, NONE, NONE, regionIndex, frontFace);
  };
  if (solid) {
    region(0, outer(0), VOID_REGION, 1 + lumps.length);
    lumps.forEach((faces_, k) => {
      region(1 + k, inner(k), SOLID_REGION, 1 + lumps.length);
      shell(inner(k), k + 1 < lumps.length ? inner(k + 1) : NONE, faceAt(faces_[0]), regionAt(1 + k), NONE, 2);
      shell(outer(k), k + 1 < lumps.length ? outer(k + 1) : NONE, NONE, regionAt(0), faceAt(faces_[0]), NONE);
    });
  } else {
    region(0, outer(0), VOID_REGION, 1);
    shell(outer(0), NONE, faceAt(0), regionAt(0), faceAt(0), 2);
  }

  lumps.forEach((mine, k) => {
    mine.forEach((f, i) => {
      const before = i > 0 ? faceAt(mine[i - 1]) : NONE;
      const after = i + 1 < mine.length ? faceAt(mine[i + 1]) : NONE;
      const back = solid ? inner(k) : outer(0);
      w.node(14, faceAt(f));
      w.i32(++id);
      w.ptr(NONE);
      w.f64(XT_NULL);
      w.ptr(after, before, loopAt(firstLoop[f]), back, planeAt(f));
      w.u8(PLUS);
      w.ptr(NONE, NONE, after, before, outer(k));
      const p = planes[f];
      w.node(50, planeAt(f));
      w.i32(++id);
      w.ptr(NONE, faceAt(f), following(planeAt, f, faces.length), prev(planeAt, f), NONE);
      w.u8(PLUS);
      w.f64(...p.origin.map((v) => v * XT_SCALE), ...p.normal, ...p.along);
    });
  });
  loops.forEach((l, i) => {
    w.node(15, loopAt(i));
    w.i32(++id);
    w.ptr(NONE, finAt(l.fin), faceAt(l.face), loopAt(l.next));
  });
  // the fins that run to one vertex, chained from it
  const chain = new Int32Array(fins.length).fill(-1);
  const head = new Int32Array(vertices.length).fill(-1);
  for (let i = fins.length - 1; i >= 0; i--) {
    chain[i] = head[fins[i].vertex];
    head[fins[i].vertex] = i;
  }
  fins.forEach((fin, i) => {
    const e = edges[fin.edge];
    w.node(17, finAt(i));
    w.ptr(NONE, loopAt(fin.loop), finAt(fin.forward), finAt(fin.backward), vertexAt(fin.vertex), finAt(e.fins[0] === i ? e.fins[1] : e.fins[0]), edgeAt(fin.edge), NONE, finAt(chain[i]));
    w.u8(fin.plus ? PLUS : MINUS);
  });
  edges.forEach((e, i) => {
    const from = at(vertices[e.from]);
    const direction = unit(minus(at(vertices[e.to]), from)) ?? [1, 0, 0];
    w.node(16, edgeAt(i));
    w.i32(++id);
    w.ptr(NONE);
    w.f64(XT_NULL);
    w.ptr(finAt(e.fins[0]), prev(edgeAt, i), following(edgeAt, i, edges.length), lineAt(i), NONE, NONE, 2);
    w.node(30, lineAt(i));
    w.i32(++id);
    w.ptr(NONE, edgeAt(i), following(lineAt, i, edges.length), prev(lineAt, i), NONE);
    w.u8(PLUS);
    w.f64(...from.map((v) => v * XT_SCALE), ...direction);
  });
  vertices.forEach((p, i) => {
    w.node(18, vertexAt(i));
    w.i32(++id);
    w.ptr(NONE, finAt(head[i]), prev(vertexAt, i), following(vertexAt, i, vertices.length), pointAt(i));
    w.f64(XT_NULL);
    w.ptr(2);
    w.node(29, pointAt(i));
    w.i32(++id);
    w.ptr(NONE, vertexAt(i), following(pointAt, i, vertices.length), prev(pointAt, i));
    w.f64(...at(p).map((v) => v * XT_SCALE));
  });
  w.ptr(NONE, NONE);
  return w.done();
}

/** Every edge of a body's faces once, as pairs of point indices. */
function edgesOf(body: FlatBody): [number, number][] {
  const seen = new Set<number>();
  const out: [number, number][] = [];
  const n = body.points.length / 3;
  for (const face of body.faces) {
    for (const ring of face) {
      ring.forEach((a, i) => {
        const b = ring[(i + 1) % ring.length];
        const key = Math.min(a, b) * n + Math.max(a, b);
        if (seen.has(key)) return;
        seen.add(key);
        out.push([a, b]);
      });
    }
  }
  return out;
}

/** The bytes of a type-114 record's section `id`, or null without it. */
function sectionOf(d: Uint8Array, id: number): Uint8Array | null {
  const slots = d.length > DIRECTORY + 6 ? u16(d, DIRECTORY) : 0;
  const from = DIRECTORY + 6;
  for (let i = 0; i < slots && from + 6 * i + 6 <= d.length; i++) {
    if (u16(d, from + 6 * i) !== id) continue;
    const at = from + u32(d, from + 6 * i + 2);
    let end = from + u32(d, DIRECTORY + 2);
    for (let k = 0; k < slots && from + 6 * k + 6 <= d.length; k++) {
      const other = from + u32(d, from + 6 * k + 2);
      if (other > at && other < end) end = other;
    }
    return end <= d.length && end > at ? d.subarray(at, end) : null;
  }
  return null;
}

/** Whether a type-114 record has a Parasolid part. */
export function hasPart(d: Uint8Array): boolean {
  const slots = d.length > DIRECTORY + 6 ? u16(d, DIRECTORY) : 0;
  for (let i = 0; i < slots && DIRECTORY + 12 + 6 * i <= d.length; i++) if (u16(d, DIRECTORY + 6 + 6 * i) === SEC_XT) return true;
  return false;
}

/** The length in bytes of a type-114 record's Parasolid part, 0 without one. */
export const partLength = (d: Uint8Array): number => sectionOf(d, SEC_XT)?.length ?? 0;

/** Whether a type-114 record's edges are all straight, each with two points of its own, as flatBodyRecord writes them. */
export function straightEdged(d: Uint8Array): boolean {
  const runs = sectionOf(d, SEC_EDGES);
  if (!runs || sectionOf(d, SEC_LINES)) return false;
  for (let i = 0; 6 * i + 6 <= runs.length; i++) if (u16(runs, 6 * i) !== 2 || u32(runs, 6 * i + 2) !== 2 * i) return false;
  return true;
}

/** The one flat face of a type-114 record that is a sheet, by its edges, or null when they don't make rings in a plane. */
export function sheetOf(d: Uint8Array): FlatBody | null {
  if (d.length <= DIRECTORY || (d[HEAD + 1] & SOLID_BIT) !== 0 || !straightEdged(d)) return null;
  const ends = straightEdges(d);
  const points: number[] = [];
  const rings: number[][] = [];
  const same = (i: number, j: number): boolean => Math.hypot(ends[i] - ends[j], ends[i + 1] - ends[j + 1], ends[i + 2] - ends[j + 2]) <= WELD;
  // each ring's edges come one after another, each from where the last one ended
  for (let i = 0; i < ends.length; ) {
    const ring: number[] = [];
    const first = i;
    for (;;) {
      ring.push(points.length / 3);
      points.push(ends[i], ends[i + 1], ends[i + 2]);
      const to = i + 3;
      i += 6;
      if (same(to, first)) break;
      if (i >= ends.length || !same(to, i)) return null;
    }
    if (ring.length < 3) return null;
    rings.push(ring);
  }
  const normal = rings.length ? unit(ringNormal(points, rings[0])) : null;
  if (!normal) return null;
  for (let i = 0; i < points.length; i += 3) {
    if (Math.abs((points[i] - points[0]) * normal[0] + (points[i + 1] - points[1]) * normal[1] + (points[i + 2] - points[2]) * normal[2]) > FLAT_OFF) return null;
  }
  return { points, faces: [rings], solid: false };
}

/** The ends of a type-114 record's straight edges, two points each (x, y, z). */
function straightEdges(d: Uint8Array): number[] {
  const points = sectionOf(d, SEC_POINTS);
  const out: number[] = [];
  for (const id of [SEC_EDGES, SEC_LINES]) {
    const runs = points && sectionOf(d, id);
    if (!runs) continue;
    for (let at = 0; at + 6 <= runs.length; at += 6) {
      const first = 24 * u32(runs, at + 2);
      if (u16(runs, at) !== 2 || first + 48 > points.length) continue;
      for (let k = 0; k < 6; k++) out.push(f64(points, first + 8 * k));
    }
  }
  return out;
}

/** how near a point of the XT is to an edge's end for the two to be one, in the XT's lengths: 0.01 mm */
const SAME_POINT = 1e-6;

/**
 * Whether a type-114 record's Parasolid part is of the body its edges draw: each end of a straight edge is a point in it. An
 * edit here moves a body's edges and leaves the part as it was, so a moved or stretched body's says where it used to be. A
 * genuine body with round faces fails this too: the straight edges drawn on those are not edges of its part.
 */
export function partFits(d: Uint8Array): boolean {
  const xt = sectionOf(d, SEC_XT);
  const ends = xt ? straightEdges(d) : [];
  if (!xt || !ends.length) return true;
  const wanted = new Map<number, number[]>();
  const cell = (x: number): number => Math.round(x / (2 * SAME_POINT));
  for (let i = 0; i < ends.length; i += 3) {
    const at = [ends[i] * XT_SCALE, ends[i + 1] * XT_SCALE, ends[i + 2] * XT_SCALE];
    const list = wanted.get(cell(at[0]));
    if (!list) wanted.set(cell(at[0]), at);
    else if (!list.some((v, k) => k % 3 === 0 && v === at[0] && list[k + 1] === at[1] && list[k + 2] === at[2])) list.push(...at);
  }
  // the part's points are big-endian f64s at any place in it
  const v = new DataView(xt.buffer, xt.byteOffset, xt.length);
  for (let p = 0; p + 24 <= xt.length && wanted.size; p++) {
    const x = v.getFloat64(p);
    if (!(Math.abs(x) < 1e6)) continue;
    const c = cell(x);
    for (let k = c - 1; k <= c + 1; k++) {
      const list = wanted.get(k);
      if (!list) continue;
      for (let i = 0; i < list.length; i += 3) {
        if (Math.abs(list[i] - x) > SAME_POINT || Math.abs(list[i + 1] - v.getFloat64(p + 8)) > SAME_POINT || Math.abs(list[i + 2] - v.getFloat64(p + 16)) > SAME_POINT) continue;
        list.splice(i, 3);
        i -= 3;
      }
      if (!list.length) wanted.delete(k);
    }
  }
  return wanted.size === 0;
}

/** The type-114 record of a flat-faced body, or null when its Parasolid part can't be written (xtOfBody). */
export function flatBodyRecord(body: FlatBody): Uint8Array | null {
  const xt = xtOfBody(body);
  if (!xt) return null;
  const edges = edgesOf(body);
  const curvesAt = FIRST_SECTION + 48 * edges.length;
  const xtAt = curvesAt + 6 * edges.length;
  const end = xtAt + xt.length;
  // six bytes nothing counts end the record, as they do in Vectorworks' own
  const d = new Uint8Array(end + 6);
  setU64(d, 0, BigInt(d.length));
  d[0x19] = BODY;
  d[0x1f] = 0x40;
  d[0x38] = 1;
  d[HEAD] = 2;
  d[HEAD + 1] = body.solid ? 0x05 | SOLID_BIT : 0x05;
  const from = DIRECTORY + 6;
  setU16(d, DIRECTORY, SLOTS);
  setU32(d, DIRECTORY + 2, end - from);
  const sections = [[SEC_POINTS, FIRST_SECTION], [SEC_EDGES, curvesAt], [SEC_XT, xtAt]];
  for (let i = 0; i < SLOTS; i++) {
    const [section, at] = sections[i] ?? [0xffff, end];
    setU16(d, from + 6 * i, section);
    setU32(d, from + 6 * i + 2, at - from);
  }
  edges.forEach((edge, i) => {
    edge.forEach((p, k) => {
      for (let c = 0; c < 3; c++) setF64(d, FIRST_SECTION + 48 * i + 24 * k + 8 * c, body.points[3 * p + c]);
    });
    setU16(d, curvesAt + 6 * i, 2);
    setU32(d, curvesAt + 6 * i + 2, 2 * i);
  });
  d.set(xt, xtAt);
  return d;
}

/** How near two corners of triangles are one point, mm. */
const WELD = 1e-3;
/** How far a face's normals may turn and stay one plane (the sine), and how far its points may lie off it, mm. */
const FLAT_SINE = 1e-6;
const FLAT_OFF = 1e-2;

/**
 * The flat faces a closed mesh of triangles is made of, their winding kept: triangles that share a side and lie in
 * one plane become one face with its holes. Null when the triangles aren't closed, or a face's sides don't make rings.
 */
export function flatFacesOf(triangles: ArrayLike<number>): FlatBody | null {
  const points: number[] = [];
  const cells = new Map<string, number>();
  const weld = (x: number, y: number, z: number): number => {
    const c = [Math.round(x / WELD), Math.round(y / WELD), Math.round(z / WELD)];
    // a point by a cell's edge may have been put in the next one
    for (let k = 0; k < 27; k++) {
      const had = cells.get(`${c[0] + (k % 3) - 1},${c[1] + (Math.floor(k / 3) % 3) - 1},${c[2] + Math.floor(k / 9) - 1}`);
      if (had !== undefined && Math.hypot(points[3 * had] - x, points[3 * had + 1] - y, points[3 * had + 2] - z) <= WELD) return had;
    }
    const v = points.length / 3;
    points.push(x, y, z);
    cells.set(c.join(","), v);
    return v;
  };
  const at = (v: number): Vec => [points[3 * v], points[3 * v + 1], points[3 * v + 2]];
  let tris: { v: [number, number, number]; n: Vec }[] = [];
  for (let i = 0; i + 8 < triangles.length; i += 9) {
    const v = [0, 3, 6].map((k) => weld(triangles[i + k], triangles[i + k + 1], triangles[i + k + 2])) as [number, number, number];
    if (v[0] === v[1] || v[1] === v[2] || v[2] === v[0]) continue;
    const n = unit(cross(minus(at(v[1]), at(v[0])), minus(at(v[2]), at(v[0]))));
    if (n) tris.push({ v, n });
  }
  if (tris.length < 4) return null;
  const total = points.length / 3;
  const side = (a: number, b: number): number => a * total + b;
  // a corner that lies along another triangle's side splits that triangle there, so sides meet whole
  for (let pass = 0; ; pass++) {
    const sides = new Set<number>();
    for (const t of tris) t.v.forEach((a, i) => sides.add(side(a, t.v[(i + 1) % 3])));
    const open = tris.flatMap((t) => t.v.map((a, i) => [a, t.v[(i + 1) % 3]] as const)).filter(([a, b]) => !sides.has(side(b, a)));
    if (!open.length) break;
    if (pass > 40 || open.length > 4000) return null;
    const corners = [...new Set(open.flat())];
    let split = false;
    const out: typeof tris = [];
    for (const t of tris) {
      let cut = false;
      for (let i = 0; i < 3 && !cut; i++) {
        const [a, b, c] = [t.v[i], t.v[(i + 1) % 3], t.v[(i + 2) % 3]];
        if (sides.has(side(b, a))) continue;
        const [pa, pb] = [at(a), at(b)];
        const run = minus(pb, pa);
        const l = length(run);
        for (const m of corners) {
          if (m === a || m === b || m === c) continue;
          const to = minus(at(m), pa);
          const s = (to[0] * run[0] + to[1] * run[1] + to[2] * run[2]) / (l * l);
          if (s * l < WELD || (1 - s) * l < WELD || length(cross(to, run)) / l > 2 * WELD) continue;
          out.push({ v: [a, m, c], n: t.n }, { v: [m, b, c], n: t.n });
          cut = split = true;
          break;
        }
      }
      if (!cut) out.push(t);
    }
    if (!split) return null;
    tris = out;
  }
  const bySide = new Map<number, number>();
  for (let t = 0; t < tris.length; t++) {
    for (let i = 0; i < 3; i++) {
      const key = side(tris[t].v[i], tris[t].v[(i + 1) % 3]);
      if (bySide.has(key)) return null;
      bySide.set(key, t);
    }
  }
  // grow each face from its largest triangle, so a sliver's rough normal never leads
  const area = (t: { v: [number, number, number] }): number => length(cross(minus(at(t.v[1]), at(t.v[0])), minus(at(t.v[2]), at(t.v[0]))));
  const order = tris.map((t, i) => [area(t), i] as const).sort((a, b) => b[0] - a[0]);
  const faceOf = new Int32Array(tris.length).fill(-1);
  const faces: number[][][] = [];
  for (const [, first] of order) {
    if (faceOf[first] >= 0) continue;
    const f = faces.length;
    const { n, v } = tris[first];
    const o = at(v[0]);
    const inPlane = (t: number): boolean =>
      tris[t].v.every((p) => Math.abs((points[3 * p] - o[0]) * n[0] + (points[3 * p + 1] - o[1]) * n[1] + (points[3 * p + 2] - o[2]) * n[2]) <= FLAT_OFF) &&
      (length(cross(tris[t].n, n)) <= FLAT_SINE || area(tris[t]) < 1) &&
      tris[t].n[0] * n[0] + tris[t].n[1] * n[1] + tris[t].n[2] * n[2] > 0;
    const todo = [first];
    faceOf[first] = f;
    const next = new Map<number, number[]>();
    const mine: number[] = [];
    while (todo.length) {
      const t = todo.pop()!;
      mine.push(t);
      for (let i = 0; i < 3; i++) {
        const other = bySide.get(side(tris[t].v[(i + 1) % 3], tris[t].v[i]));
        if (other !== undefined && faceOf[other] < 0 && inPlane(other)) {
          faceOf[other] = f;
          todo.push(other);
        }
      }
    }
    for (const t of mine) {
      for (let i = 0; i < 3; i++) {
        const [a, b] = [tris[t].v[i], tris[t].v[(i + 1) % 3]];
        const other = bySide.get(side(b, a));
        if (other !== undefined && faceOf[other] === f) continue;
        const had = next.get(a);
        if (had) had.push(b);
        else next.set(a, [b]);
      }
    }
    const rings: number[][] = [];
    while (next.size) {
      const start = next.keys().next().value as number;
      const ring: number[] = [];
      let p = start;
      do {
        const to = next.get(p);
        if (!to || ring.length > points.length) return null;
        ring.push(p);
        const q = to.pop()!;
        if (!to.length) next.delete(p);
        p = q;
      } while (p !== start);
      // a ring through one point twice (two holes that touch) is no loop of a Parasolid face
      if (ring.length < 3 || new Set(ring).size !== ring.length) return null;
      rings.push(ring);
    }
    // the outline is the ring whose area turns as the face does; the rest are holes
    const turn = rings.map((r) => {
      const a = ringNormal(points, r);
      return a[0] * n[0] + a[1] * n[1] + a[2] * n[2];
    });
    const outline = turn.indexOf(Math.max(...turn));
    if (!(turn[outline] > 0) || turn.some((a, i) => i !== outline && a >= 0)) return null;
    faces.push([rings[outline], ...rings.filter((_, i) => i !== outline)]);
  }
  return { points, faces, solid: true };
}
