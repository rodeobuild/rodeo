// Checks archicad.wasm's shells, meshes, bodies, morphs, openings and readConstruction (the Rust in ../rust:
// construction_shells.rs and construction_openings.rs, operations 30 and 160 to 173) against the TypeScript, to the bit
// (differ). Run from web/:
//   npx tsx packages/archicad/src/archicadBodiesWasm.check.ts </dev/null
// Made-up inputs (seeded): bodies laid out as VBElem::BodyData (a cube, a square with a hole, faces with normals and
// without, edge records out of range, polygon edges cut short), morphs with their matrix, revolved profiles with arcs
// past a full circle, loops that follow arcs and don't, openings' outlines with NaN, infinities and degenerate
// polygons, wall footprints, and payloads cut short and with bytes changed. Then the public projects (ARCHICAD_SAMPLES,
// default ~/Desktop/openvwx-scratch/version-samples/pln and plan, recursively; never committed): readConstruction on each
// file, and every shell, mesh, morph and opening of it through its helper. The timings print at the end.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ, NO_WASM } from "@rodeo.build/format";
import { CONSTRUCTION_CLASSES, bodyAt, findBytes, internals, loopFollowsArcs, meshOutline, openingOutline, readBody, readConstruction, readMesh, readMorph, readOpening, readShell, revolvedProfile, wallFootprints, type Opening, type Point2, type Polygon } from "./construction.ts";
import { MESH_CACHE_CLASS } from "./meshCache.ts";
import { objectsInFile, type ArchicadObject, type ObjectsByClass } from "./objects.ts";
import { objectsFor, wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../archicad.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `archicad.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

/** The result, or the error message, so a TypeScript throw and the module's must match. */
function outcome(f: () => unknown): { value: unknown } | { error: string } {
  try {
    return { value: f() };
  } catch (e) {
    if (e instanceof WebAssembly.RuntimeError) return { error: `trap: ${e.message}` };
    return { error: (e as Error).message };
  }
}

let compared = 0;
let handedOver = 0;
let firstDiff = "";
/** Compares the module's result (`rust`, normalised by `norm`) with the TypeScript's (`ts`), a throw on either side included. */
function same(label: string, ts: () => unknown, rust: () => unknown, norm: (v: unknown) => unknown = (v) => v): void {
  compared++;
  let got: { value: unknown } | { error: string };
  try {
    const r = rust();
    if (r === NO_WASM) {
      handedOver++;
      return;
    }
    got = { value: norm(r) };
  } catch (e) {
    if (e instanceof WebAssembly.RuntimeError) got = { error: `trap: ${e.message}` };
    else got = { error: (e as Error).message };
  }
  const want = outcome(() => norm(ts()));
  const d = differ(got, want);
  if (d && !firstDiff) firstDiff = `${label}: ${d} (module ${JSON.stringify(got, (_, v) => (typeof v === "number" && !Number.isFinite(v) ? String(v) : v)).slice(0, 300)}; TypeScript ${JSON.stringify(want).slice(0, 300)})`;
}

/** A Map as its entries, so the TypeScript's Map and the module's compare the same way. */
const entriesOf = (m: unknown): unknown => (m instanceof Map ? [...m.entries()] : m);

// ---- made-up payloads ---------------------------------------------------------------------------------------------------

let seed = 4242;
const rand = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
const int = (n: number): number => Math.floor(rand() * n);
const pick = <T>(a: readonly T[]): T => a[int(a.length)]!;

class W {
  readonly b: number[] = [];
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
    for (const x of new Uint8Array(new Float64Array([v]).buffer)) this.b.push(x);
    return this;
  }
  zeros(n: number): this {
    for (let i = 0; i < n; i++) this.b.push(0);
    return this;
  }
  data(): Uint8Array {
    return Uint8Array.from(this.b);
  }
}

const val = (): number => pick([0, -0, 1, -1, 2.5, 4, 1e-12, 1e300, -1e300, NaN, Infinity, -Infinity, rand() * 10 - 5]);

/** A VBElem::BodyData payload: the vertices, edge records (begin and end vertex), polygon edge lists (signed, 0 closes a loop),
 *  normals and polygon groups; optionally the surfaces. `at` pads the payload so the body starts there. */
function bodyPayload(verts: number[][], edges: [number, number][], pe: number[], normals: number[][], groups: [number, number, number, number][], at = 195, surf = true): Uint8Array {
  const w = new W().zeros(at);
  w.u32(verts.length);
  for (const v of verts) for (const x of v) w.f64(x);
  w.u32(0);
  w.u32(edges.length);
  for (const [a, b] of edges) w.zeros(8).u32(a).u32(b).zeros(8);
  w.u32(pe.length);
  for (const e of pe) w.i32(e);
  w.u32(normals.length);
  for (const n of normals) for (const x of n) w.f64(x);
  w.u32(groups.length);
  for (const [normal, first, last, extra] of groups) w.zeros(20).i32(normal).i32(first).i32(last).i32(extra).zeros(4);
  w.u32(0);
  if (surf) {
    w.u16(1).u32(groups.length).zeros(0);
    for (let k = 0; k < groups.length; k++) w.u8(3).u8(0).u8(0).u16(1).i32(10 + k);
  }
  return w.data();
}

const SQUARE_V = [[0, 0, 0], [4, 0, 0], [4, 4, 0], [0, 4, 0]];
const SQUARE_E: [number, number][] = [[0, 1], [1, 2], [2, 3], [3, 0]];
const cubeLike = (z: number): Uint8Array => bodyPayload(SQUARE_V.map((v) => [v[0], v[1], z]), SQUARE_E, [1, 2, 3, 4], [[0, 0, 0.0001, 0]], [[1, 0, 3, 0]]);

const payloads: Uint8Array[] = [];
for (const at of [195, 60, 100]) payloads.push(bodyPayload(SQUARE_V, SQUARE_E, [1, 2, 3, 4], [[0, 0, 1]], [[1, 0, 3, 0]], at));
payloads.push(cubeLike(1), cubeLike(NaN), bodyPayload(SQUARE_V, SQUARE_E, [1, 2, 3, 4, 0, -1, 2, 3, 4], [[0, 0, 1]], [[1, 0, 3, 0], [-1, 4, 8, 0]]));
payloads.push(bodyPayload(SQUARE_V, [[0, 9]], [1, 0, 1, 1], [], [[0, 0, 3, 0]]), bodyPayload(SQUARE_V, SQUARE_E, [5, 1, 2], [[0, 0, 0]], [[7, 0, 2, 0]]));
for (let t = 0; t < 300; t++) {
  const n = 3 + int(6);
  const verts = Array.from({ length: n }, () => [val(), val(), val()]);
  const edges: [number, number][] = Array.from({ length: int(n + 2) }, () => [int(n + 1), int(n + 1)]);
  const pe = Array.from({ length: int(2 * n + 2) }, () => pick([0, 1, -1, 2, -2, 3, n + 4, -n - 4]));
  const normals = Array.from({ length: int(3) }, () => [val(), val(), val()]);
  const groups = Array.from({ length: 1 + int(3) }, (): [number, number, number, number] => [pick([0, 1, -1, 2, 9]), int(pe.length + 1), int(pe.length + 1), 0]);
  payloads.push(bodyPayload(verts, edges, pe, normals, groups, pick([195, 195, 60, 100])));
}
// cut short and changed
const bodyBase = payloads.slice(0, 40);
for (const p of bodyBase) {
  for (let c = 0; c < 4; c++) payloads.push(p.slice(0, int(p.length + 1)));
  const q = p.slice();
  for (let c = 0; c < 4 && q.length; c++) q[int(q.length)] = int(256);
  payloads.push(q);
}

for (const d of payloads) {
  const at = int(d.length + 1);
  same("bodyAt", () => bodyAt(d, at), () => wasm.strict(165, [d, at]));
  same("bodyAt 195", () => bodyAt(d, 195), () => wasm.strict(165, [d, 195]));
  same("readBody", () => readBody(d), () => wasm.strict(166, [d]));
  const pat = pick([[1, 3, 0x46, 0, 0, 0], [0, 0], [1, 2, 3], [0x3b, 0]]);
  const from = int(d.length + 1);
  const to = d.length + int(3);
  same("findBytes", () => findBytes(d, pat, from, to), () => wasm.strict(168, [d, pat, from, to]));
  same("revolvedProfile", () => revolvedProfile(d, from, to), () => wasm.strict(161, [d, from, to]));
}

// openings' outlines
const pts = (n: number): Point2[] => Array.from({ length: n }, () => ({ x: val(), y: val() }));
for (let t = 0; t < 1200; t++) {
  const poly: Polygon | null = rand() < 0.4 ? { contours: rand() < 0.2 ? [] : [pts(int(4))], arcs: [], vertexIds: [] } : null;
  const op = {
    guid: "00",
    host: null,
    database: null,
    shape: pick([1, 2, 3, 0, 4, NaN]),
    width: pick([0, 1, 2.5, -1, NaN, Infinity, 1e300, rand() * 3]),
    height: pick([0, 1, 2, -2, NaN, -Infinity, rand() * 3]),
    anchor: pick([1, 2, 3, 4, 5, 6, 7, 8, 9, 0, 10, 2.5, NaN, -1, 1e0]),
    origin: { x: val(), y: val(), z: val() },
    axisX: { x: pick([1, 0, -0, NaN]), y: pick([0, 1, 0.5]), z: 0 },
    axisY: { x: pick([0, 1]), y: pick([1, -1, Infinity]), z: 0 },
    extrusion: { x: 0, y: 0, z: 1 },
    polygon: poly,
    version: 29,
    layer: 0,
    story: 0,
    id: "",
    floor: null,
  } as unknown as Opening;
  same("openingOutline", () => openingOutline(op), () => wasm.strict(170, [op]));
}

// loops that follow arcs, and meshOutline with arcs past a full circle
const square: Point2[] = [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 4 }, { x: 0, y: 4 }];
for (let t = 0; t < 600; t++) {
  const arcs = Array.from({ length: int(3) }, () => ({ contour: pick([0, 0, 1]), edge: int(5), angle: pick([Math.PI / 2, -Math.PI / 2, 0, 3 * Math.PI, 2 * Math.PI, 1e6, NaN, 0.3, -7, Math.PI + 1e-12]) }));
  const poly: Polygon = { contours: [square.slice(), pts(int(4))], arcs, vertexIds: [[1, 2, 3, 4], []] };
  const ring = rand() < 0.5 ? square.slice() : pts(int(6));
  same("loopFollowsArcs", () => loopFollowsArcs(ring, poly), () => wasm.strict(163, [ring, poly]));
  const cache = rand() < 0.5 ? null : new Uint8Array(0);
  same("meshOutline", () => meshOutline(poly, cache ? { guid: "00", data: cache } as never : undefined), () => wasm.strict(162, [poly, cache]));
}

// ---- made-up elements, by layout ----------------------------------------------------------------------------------------

class B extends W {
  get length(): number {
    return this.b.length;
  }
  hex(h: string): this {
    for (let i = 0; i < h.length; i += 2) this.b.push(parseInt(h.slice(i, i + 2), 16));
    return this;
  }
  str(s: string): this {
    this.u16(1).u32(s.length);
    for (const c of s) this.u16(c.charCodeAt(0));
    return this;
  }
  attr(v: number): this {
    return this.u16(1).i32(v);
  }
  put(o: B): this {
    for (const x of o.b) this.b.push(x);
    return this;
  }
  patchU32(at: number, v: number): void {
    for (let i = 0; i < 4; i++) this.b[at + i] = (v >>> (8 * i)) & 0xff;
  }
}

const guidOf = (n: number): string => n.toString(16).padStart(2, "0").repeat(16);
const FLOOR_G = guidOf(0xa1);
const BODY_G = guidOf(0xb0);
const { CLASS, LINK } = internals;

/** An element payload (construction.check.ts's framing): class GUID, object header, base-class chain, element header, body(w, E), links. */
function element(cls: string, version: 25 | 27 | 28 | 29, id: string, body: (w: B, E: number) => void, links: [number, string, string[]][] = []): Uint8Array {
  const w = new B().hex(cls);
  w.u8(2).u16(0).u32(7).u32(0).u32(1234).u32(0).u32(0);
  if (version === 25) w.hex("0100010007000400820003000001");
  else w.hex(`010001000900${version === 29 ? "83" : "82"}0003000001`);
  w.hex(cls);
  if (version === 27 || version === 28) w.u16(6).u16(2).u16(version === 28 ? 3 : 2).u16(2).u16(3).u16(2).u16(1);
  else w.u16(2).u16(2).u16(1);
  if (version === 29) w.zeros(16).u32(4).zeros(4).u32(0);
  if (version === 28) w.u32(98).zeros(98);
  w.u8(0).attr(0).u16(0).u16(0);
  if (version === 25) w.u32(0).attr(0);
  w.attr(0).u32(99);
  w.str(id);
  body(w, w.length);
  w.patchU32(35, w.length - 39);
  const L = new B().u16(1);
  for (const [tag, type, targets] of [[0x12, LINK.floor, [FLOOR_G]] as [number, string, string[]], ...links]) {
    L.u8(tag).hex(type);
    if (tag === 0x01 || tag === 0x02) L.u32(targets.length);
    for (const t of targets) L.hex(t);
  }
  L.u8(0);
  return w.u32(L.length).put(L).data();
}

/** A Polygon2D (02 01 + size, construction.check.ts's layout): contours (each closed here), arcs as [contour, edge, angle]. */
function polygonB(contours: readonly (readonly Point2[])[], arcs: readonly [number, number, number][] = []): B {
  const pts: Point2[] = [];
  const ends: number[] = [0];
  const starts: number[] = [];
  for (const c of contours) {
    starts.push(pts.length + 1);
    pts.push(...c, c[0]);
    ends.push(pts.length);
  }
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  const body = new B().u8(1).u16(0x1f).f64(Math.min(...xs)).f64(Math.min(...ys)).f64(Math.max(...xs)).f64(Math.max(...ys));
  body.u32(pts.length).u32(arcs.length).u32(contours.length).zeros(16);
  for (const p of pts) body.f64(p.x).f64(p.y);
  if (arcs.length) {
    body.zeros(16);
    for (const [c, e, a] of arcs) body.u32(starts[c] + e).u32(starts[c] + e + 1).f64(a);
  }
  for (const e of ends) body.u32(e);
  body.u16(1).u32(pts.length + 1).u32(0);
  for (let k = 1; k <= pts.length; k++) body.u32(100 + k);
  body.u16(1).u32(pts.length + 1).u32(0);
  for (let k = 1; k <= pts.length; k++) body.u32(k);
  body.u16(1).u32(contours.length + 1).u32(0);
  for (let k = 1; k <= contours.length; k++) body.u32(k);
  body.hex("010001000000");
  return new B().u16(0x0102).u32(body.length).put(body);
}

const sq = (x: number, y: number, s: number): Point2[] => [
  { x, y },
  { x: x + s, y },
  { x: x + s, y: y + s },
  { x, y: y + s },
];

/** A shell's body: its base (thickness, two surfaces, the roof fields, material, composite), its placement (a point, then the
 *  matrix after 00 01 80 00), and, when `profile`, a revolved profile whose tail gives the turn; `arcAngle` sets an arc on it. */
function shellBody(turn: number, arcAngle: number, profile: boolean): (w: B, E: number) => void {
  return (w) => {
    w.u8(0).f64(0.3);
    w.u16(3).u8(0).u16(1).i32(5);
    w.u16(3).u8(1).u16(1).i32(6);
    w.zeros(14).u16(2).u16(2).u16(2);
    w.attr(7).zeros(6).u16(1).attr(8).zeros(2);
    w.f64(1.5).f64(2.5).f64(3.5);
    w.u8(0).u8(1).u8(0x80).u8(0);
    for (const x of [1, 0, 0, 10, 0, 1, 0, 20, 0, 0, 1, 30]) w.f64(x);
    if (!profile) return;
    // the profile: a unit square's outline on its axis (x along it, y out)
    const pts: Point2[] = [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 1, y: 1 },
      { x: 0, y: 1 },
      { x: 0, y: 0 },
    ];
    const xs = pts.map((p) => p.x);
    const ys = pts.map((p) => p.y);
    const arcs = arcAngle === 0 ? 0 : 1;
    w.u8(2).u8(0).u8(0x3b).u8(0);
    w.f64(Math.min(...xs)).f64(Math.min(...ys)).f64(Math.max(...xs)).f64(Math.max(...ys));
    w.u32(pts.length).u32(arcs).zeros(20);
    for (const p of pts) w.f64(p.x).f64(p.y);
    w.zeros(16);
    if (arcs) w.u32(1).u32(2).f64(arcAngle);
    w.f64(Math.PI / 2).f64(turn).f64(Math.PI / 2).zeros(7).u32(36);
  };
}

/** A mesh's body: its level, surfaces, skirt, the outline polygon at E+0x6a, the level points, ridges and heights. */
function meshBody(outline: B, levels: [number, number, number][], ridges: number[], heights: [number, number][]): (w: B, E: number) => void {
  return (w) => {
    w.f64(0.5).attr(1).attr(2);
    w.zeros(0x37 - 20).f64(0.1);
    w.zeros(0x6a - 0x3f).put(outline);
    w.zeros(12).u16(1).u16(1).u32(levels.length);
    for (const [x, y, z] of levels) w.u16(1).f64(x).f64(y).f64(z).zeros(4);
    w.u16(1).u32(ridges.length);
    for (const r of ridges) w.u32(r);
    w.zeros(6).u16(1).u16(1).u32(heights.length);
    for (const [id, h] of heights) w.u32(id).f64(h);
  };
}

/** An opening's body: the frame (01 01, its size, 01 00 01 00, origin and the three axes), its size block (shape, width,
 *  height, anchor, flags) and its own outline after it. */
function openingBody(shape: number, width: number, height: number, anchor: number, outline: B | null): (w: B, E: number) => void {
  return (w) => {
    w.u8(1).u8(1).u32(0x100).u16(1).u16(1);
    for (const v of [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1]) w.f64(v);
    w.u8(1).u8(3).u8(0x46).u8(0).u8(0).u8(0);
    w.u32(shape).f64(width).f64(height).u32(2).u16(1).u16(1).u16(0).u32(anchor);
    w.f64(0).u32(0).f64(0).f64(0).u32(0).u32(0);
    if (outline) w.put(outline);
  };
}

const madeUpElements: { cls: string; data: Uint8Array }[] = [];
const sqPts = sq(0, 0, 2);
const morphMatrix = [1, 0, 0, 5, 0, 1, 0, 6, 0, 0, 1, 7];
for (const v of [25, 27, 28, 29] as const) {
  // shells: a revolution, one with an arc past a full circle (damaged: its edge stays straight), a full turn, a slanted one, no profile
  for (const [turn, arc] of [
    [Math.PI / 2, 0],
    [2 * Math.PI, 0.5],
    [Math.PI / 2, 3 * Math.PI],
    [1, 1e7],
    [Math.PI / 2, NaN],
    [Math.PI / 3, -2],
  ] as const)
    madeUpElements.push({ cls: CLASS.shell, data: element(CLASS.shell, v, "sh", shellBody(turn, arc, true)) });
  madeUpElements.push({ cls: CLASS.shell, data: element(CLASS.shell, v, "sh0", shellBody(0, 0, false)) });
  // meshes: a square with level points, a ridge and heights; the same outline with an arc past a full circle; an arc with NaN
  const levels: [number, number, number][] = [
    [0, 0, 1],
    [2, 2, 3],
    [1, 1, 2],
  ];
  madeUpElements.push({ cls: CLASS.mesh, data: element(CLASS.mesh, v, "me", meshBody(polygonB([sqPts]), levels, [1, 3], [[1, 2], [2, 0]])) });
  madeUpElements.push({ cls: CLASS.mesh, data: element(CLASS.mesh, v, "me2", meshBody(polygonB([sqPts], [[0, 1, 3 * Math.PI]]), levels, [], [])) });
  madeUpElements.push({ cls: CLASS.mesh, data: element(CLASS.mesh, v, "me3", meshBody(polygonB([sqPts], [[0, 2, 1e7]]), [], [0, 3], [[0, 0]])) });
  madeUpElements.push({ cls: CLASS.mesh, data: element(CLASS.mesh, v, "me4", meshBody(polygonB([sqPts], [[0, 1, NaN]]), levels, [], [[7, 3]])) });
  // morphs: a matrix on a body object
  madeUpElements.push({
    cls: CLASS.morph,
    data: element(
      CLASS.morph,
      v,
      "mo",
      (w) => {
        w.zeros(5);
        for (const x of morphMatrix) w.f64(x);
      },
      [[0x11, LINK.body, [BODY_G]]],
    ),
  });
  // openings: a rectangle and a circle at each anchor, an outline (with and without contours)
  for (const anchor of [1, 2, 5, 9, 0, 10]) {
    madeUpElements.push({ cls: CLASS.opening, data: element(CLASS.opening, v, "op", openingBody(1, 2, 1, anchor, null)) });
    madeUpElements.push({ cls: CLASS.opening, data: element(CLASS.opening, v, "op", openingBody(2, 1.5, 2, anchor, null)) });
  }
  madeUpElements.push({ cls: CLASS.opening, data: element(CLASS.opening, v, "op3", openingBody(3, 0, 0, 3, polygonB([sqPts]))) });
  madeUpElements.push({ cls: CLASS.opening, data: element(CLASS.opening, v, "op4", openingBody(3, 1, 1, 1, polygonB([]))) });
}
const madeUpBody = bodyPayload(SQUARE_V, SQUARE_E, [1, 2, 3, 4], [[0, 0, 1]], [[1, 0, 3, 0]]);

// the made-up elements through their readers, and cut or changed
const madeUpCounts = { shell: 0, mesh: 0, morph: 0, opening: 0 };
const madeUpBodies = new Map<string, ArchicadObject>([[BODY_G, { guid: BODY_G, data: madeUpBody }]]);
const madeUpPairs: [string, Uint8Array][] = [[BODY_G, madeUpBody]];
const OG = guidOf(0x10);
for (const { cls, data } of madeUpElements) {
  const mutants = [data, data.slice(0, int(data.length + 1)), data.slice()];
  const q = data.slice();
  for (let c = 0; c < 3; c++) q[int(q.length)] = int(256);
  mutants.push(q);
  for (const d of mutants) {
    const o: ArchicadObject = { guid: OG, data: d };
    if (cls === CLASS.shell) {
      const t = outcome(() => readShell(o));
      if ("value" in t) madeUpCounts.shell++;
      same("readShell made-up", () => readShell(o), () => wasm.strict(160, [d, OG]));
      const from = int(d.length + 1);
      same("revolvedProfile made-up", () => revolvedProfile(d, from, d.length), () => wasm.strict(161, [d, from, d.length]));
    } else if (cls === CLASS.mesh) {
      const t = outcome(() => readMesh(o, madeUpBodies));
      if ("value" in t) madeUpCounts.mesh++;
      same("readMesh made-up", () => readMesh(o, madeUpBodies), () => wasm.strict(164, [d, OG, madeUpPairs]));
    } else if (cls === CLASS.morph) {
      const t = outcome(() => readMorph(o, madeUpBodies));
      if ("value" in t) madeUpCounts.morph++;
      same("readMorph made-up", () => readMorph(o, madeUpBodies), () => wasm.strict(167, [d, OG, madeUpPairs]));
      same("readBody made-up", () => readBody(madeUpBody), () => wasm.strict(166, [madeUpBody]));
    } else {
      const t = outcome(() => readOpening(o));
      if ("value" in t) madeUpCounts.opening++;
      same("readOpening made-up", () => readOpening(o), () => wasm.strict(169, [d, OG]));
      if ("value" in t) {
        const op = readOpening(o);
        same("openingOutline made-up", () => openingOutline(op), () => wasm.strict(170, [op]));
      }
    }
  }
}
console.log(`     made-up elements read: ${madeUpCounts.shell} shells, ${madeUpCounts.mesh} meshes, ${madeUpCounts.morph} morphs, ${madeUpCounts.opening} openings (of ${madeUpElements.length} payloads and their cuts)`);

// ---- the public projects ------------------------------------------------------------------------------------------------

const SAMPLE_ROOTS = (process.env.ARCHICAD_SAMPLES ?? `${homedir()}/Desktop/openvwx-scratch/version-samples`).split(",");
const SAMPLE_FOLDERS = ["pln", "plan"];
const EXT = /\.(pln|pla|tpl|plan)$/i;

function sampleFiles(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) sampleFiles(p, out);
    else if (EXT.test(name)) out.push(p);
  }
  return out;
}

const files = SAMPLE_ROOTS.flatMap((r) => SAMPLE_FOLDERS.flatMap((f) => sampleFiles(join(r, f)))).sort();
const SHELL_LIKE = [CLASS.shell, CLASS.mesh, CLASS.morph, CLASS.opening];
const wanted = new Set([...CONSTRUCTION_CLASSES]);
let elements = 0;
let tsTime = 0;
let wasmTime = 0;
let largest = { size: 0, file: "", tsMs: 0, wasmMs: 0 };
for (const f of files) {
  const size = statSync(f).size;
  let objects: ObjectsByClass;
  try {
    objects = objectsInFile(readFileSync(f), wanted);
  } catch {
    continue; // not an Archicad 17 file (an older one, or a zip)
  }
  const byGuid = new Map<string, ArchicadObject>();
  for (const cls of [CLASS.body, CLASS.floorIndirection, CLASS.wallProfile, MESH_CACHE_CLASS]) for (const o of objects.get(cls) ?? []) byGuid.set(o.guid, o);
  const pairs = [...byGuid.values()].map((o): [string, Uint8Array] => [o.guid, o.data]);
  // readConstruction whole, the objects as read
  same("readConstruction", () => readConstruction(objects), () => wasm.strict(30, objectsFor(objects, wanted)));
  // each element through its helper
  for (const cls of SHELL_LIKE) {
    for (const o of objects.get(cls) ?? []) {
      elements++;
      const d = o.data;
      if (cls === CLASS.shell) same("readShell", () => readShell(o), () => wasm.strict(160, [d, o.guid]));
      if (cls === CLASS.mesh) same("readMesh", () => readMesh(o, byGuid), () => wasm.strict(164, [d, o.guid, pairs]));
      if (cls === CLASS.morph) same("readMorph", () => readMorph(o, byGuid), () => wasm.strict(167, [d, o.guid, pairs]));
      if (cls === CLASS.opening) {
        same("readOpening", () => readOpening(o), () => wasm.strict(169, [d, o.guid]));
        const op = readOpening(o);
        same("openingOutline project", () => openingOutline(op), () => wasm.strict(170, [op]));
      }
      if (cls === CLASS.shell) {
        const from = int(d.length + 1);
        same("revolvedProfile project", () => revolvedProfile(d, from, d.length), () => wasm.strict(161, [d, from, d.length]));
      }
      if (size < 20 * 1024 * 1024 && rand() < 0.3) {
        const cut = d.slice(0, int(d.length + 1));
        if (cls === CLASS.shell) same("readShell cut", () => readShell({ ...o, data: cut }), () => wasm.strict(160, [cut, o.guid]));
        if (cls === CLASS.opening) same("readOpening cut", () => readOpening({ ...o, data: cut }), () => wasm.strict(169, [cut, o.guid]));
      }
    }
  }
  const footprints = objects.get(CLASS.wallFootprint) ?? [];
  if (footprints.length) same("wallFootprints", () => entriesOf(wallFootprints(footprints)), () => wasm.strict(171, [footprints.map((o) => [o.guid, o.data])]), entriesOf);
  // the bodies of the morphs, read whole
  for (const o of objects.get(CLASS.body) ?? []) same("readBody project", () => readBody(o.data), () => wasm.strict(166, [o.data]));
  // timing and the cut payloads, the largest files
  if (size < 20 * 1024 * 1024) {
    const cutObjects: ObjectsByClass = new Map(
      [...objects].map(([cls, list]) => [cls, list.map((o, i) => (i === 0 && rand() < 0.5 ? { ...o, data: o.data.slice(0, int(o.data.length + 1)) } : o))]),
    );
    same("readConstruction cut", () => readConstruction(cutObjects), () => wasm.strict(30, objectsFor(cutObjects, wanted)));
  }
  if (size > largest.size) largest = { size, file: f, tsMs: 0, wasmMs: 0 };
}

// timing on the largest project, warm (a module's first call runs unoptimised code)
if (largest.file) {
  const objects = objectsInFile(readFileSync(largest.file), wanted);
  for (let i = 0; i < 2; i++) readConstruction(objects);
  for (let i = 0; i < 2; i++) wasm.call(30, objectsFor(objects, wanted));
  const t0 = performance.now();
  for (let i = 0; i < 3; i++) readConstruction(objects);
  tsTime = (performance.now() - t0) / 3;
  const t1 = performance.now();
  for (let i = 0; i < 3; i++) wasm.call(30, objectsFor(objects, wanted));
  wasmTime = (performance.now() - t1) / 3;
  largest.tsMs = tsTime;
  largest.wasmMs = wasmTime;
  // a big made-up mesh body for the timing of the body reader
  const big = Array.from({ length: 2000 }, (_, i) => [Math.cos(i), Math.sin(i), 0]);
  const bigBody = bodyPayload(big, big.map((_, i) => [i, (i + 1) % big.length] as [number, number]), big.map((_, i) => i + 1), [[0, 0, 1]], [[1, 0, big.length - 1, 0]]);
  const tsB = performance.now();
  readBody(bigBody);
  const tsBody = performance.now() - tsB;
  console.log(`     largest project ${largest.file.split("/").pop()} (${(largest.size / 1024 / 1024).toFixed(1)} MB): readConstruction TypeScript ${tsTime.toFixed(1)} ms, archicad.wasm ${wasmTime.toFixed(1)} ms`);
  console.log(`     made-up 2000-vertex body read by TypeScript ${tsBody.toFixed(2)} ms`);
}
console.log(`     ${files.length} project files, ${elements.toLocaleString("en")} elements read through their helpers`);

// ---- report ---------------------------------------------------------------------------------------------------------------

console.log(`     ${compared.toLocaleString("en")} comparisons, ${handedOver} handed to the TypeScript`);
check(firstDiff === "", firstDiff ? `first difference: ${firstDiff}` : "every body, shell, mesh, morph, opening and readConstruction agrees with the TypeScript, to the bit");
if (failures) {
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}
console.log("archicadBodiesWasm.check: all passed");
