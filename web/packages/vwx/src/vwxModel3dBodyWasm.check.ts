// Checks vwx.wasm's 3D bodies (ops 600 to 623, ../rust/src/model3d_body.rs and model3d_faces.rs) against model3d.ts, to the
// bit. Run from web/:
//   npx tsx packages/vwx/src/vwxModel3dBodyWasm.check.ts </dev/null
// Made-up inputs (seeded; VWX_ROUNDS scales them, default 1): random matrices and arrays, random wires (planar grids,
// cubes, meridian canopies), body, mesh, polygon and locus records built from them and then cut short and corrupted. Then
// every body (114), mesh (40, with its faces 41), polygon (25), locus (9) and placement (15, 86) record of the public
// samples (VWX_SAMPLES, default ~/Desktop/openvwx-scratch/version-samples/vwx, recursively; VWX_STRIDE=n takes every n-th
// file, default 1). A trap or a difference fails; an error must have the same message on both sides. A hand-off to the
// TypeScript (HandedToTypeScript) is counted. Ends with the timings of bodyGeometry and planarFaces over the largest sample.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import type { Model } from "./model.ts";
import { readContainer } from "./container.ts";
import { buildTree, splitRecords, type Rec } from "./records.ts";
import {
  apply,
  bodyGeometry,
  compose,
  det3,
  edgesCovered,
  facesInPlane,
  interiorPoint,
  instanceXf,
  locus3dGeometry,
  meridianFaces,
  meshGeometry,
  planarFaces,
  type Plane,
  pointInRing,
  pluginXf,
  pointsBox,
  poly3dGeometry,
  readWire,
  readXf,
  rewind,
  ruledFaces,
  sectionOf,
  translated,
  type Wire,
} from "./model3d.ts";
import { outward } from "./csg.ts";
import { wasm } from "./wasm.ts";

const t0 = performance.now();
await wasm.use(readFileSync(new URL("../vwx.wasm", import.meta.url)));
if (!wasm.inUse()) throw new Error("vwx.wasm is not in use");

const ROUNDS = Math.max(1, Number(process.env.VWX_ROUNDS ?? 1));
let failures = 0;
let compared = 0;
let handed = 0;
const shown: string[] = [];

function fail(what: string): void {
  failures++;
  if (shown.length < 20) {
    shown.push(what);
    console.log(`FAIL ${what}`);
  }
}

type Outcome = { v: unknown } | { err: string };

/** What the made-up and sample inputs reached, printed at the end (so a passing run shows it did real work). */
const cover = { bodies: 0, bodiesWithFaces: 0, roundBodies: 0, wideRound: 0, covered: 0, planarTris: 0, meridianOk: 0, meshLooks: 0, polyTris: 0 };

/** The module's result for an op, or "handed" when it handed its input to the TypeScript. */
function runWasm(op: number, input: unknown[]): Outcome | "handed" {
  try {
    return { v: wasm.strict(op, input) };
  } catch (e) {
    if (e instanceof HandedToTypeScript) return "handed";
    return { err: (e as Error).message ?? String(e) };
  }
}

function runTs(f: () => unknown): Outcome {
  try {
    return { v: f() };
  } catch (e) {
    return { err: (e as Error).message };
  }
}

/**
 * The module's result for `op` against the TypeScript's `ts`, to the bit, after `shape` makes the module's value
 * comparable (the TypeScript's own shape). The same error message from both sides is a pass.
 */
// biome-ignore lint/suspicious/noExplicitAny: the module's values are checked by shape
function same(op: number, input: unknown[], ts: () => unknown, label: string, shape: (g: any) => unknown = (g) => g): void {
  compared++;
  const got = runWasm(op, input);
  if (got === "handed") {
    handed++;
    return;
  }
  const want = runTs(ts);
  if ("err" in got || "err" in want) {
    if (!("err" in got && "err" in want && got.err === want.err)) {
      fail(`${label}: module ${"err" in got ? `threw "${got.err}"` : "returned a value"}, TypeScript ${"err" in want ? `threw "${want.err}"` : "returned a value"}`);
    }
    return;
  }
  const d = differ(shape(got.v), want.v);
  if (d) fail(`${label}: ${d}`);
}

/** Seeded made-up inputs: mulberry32, so a failure's seed reproduces it. */
class Rng {
  private s: number;
  constructor(seed: number) {
    this.s = seed >>> 0;
  }
  next(): number {
    this.s = (this.s + 0x6d2b79f5) >>> 0;
    let t = this.s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  range(a: number, b: number): number {
    return a + (b - a) * this.next();
  }
  int(a: number, b: number): number {
    return Math.floor(this.range(a, b + 1));
  }
  pick<T>(xs: readonly T[]): T {
    return xs[this.int(0, xs.length - 1)]!;
  }
  chance(p: number): boolean {
    return this.next() < p;
  }
  bytes(n: number): Uint8Array {
    const b = new Uint8Array(n);
    for (let i = 0; i < n; i++) b[i] = this.int(0, 255);
    return b;
  }
}

// ---- made-up bodies, meshes and wires -----------------------------------------------------------------------------

const BODY_SECTIONS = 0x5a;
const BODY_BASE = 0x60;

/** A body record whose sections hold each polyline as points, with a curve (13) or straight-edge (14) run over them. */
function bodyRecord(runs: { pts: number[][]; kind: 13 | 14 }[]): Uint8Array {
  const points: number[] = [];
  const curves: number[] = [];
  const lines: number[] = [];
  for (const run of runs) {
    const first = points.length / 3;
    for (const p of run.pts) points.push(p[0]!, p[1]!, p[2]!);
    (run.kind === 13 ? curves : lines).push(run.pts.length, first);
  }
  const sections: [number, Uint8Array][] = [];
  const f64s = (xs: number[]): Uint8Array => {
    const b = new Uint8Array(xs.length * 8);
    const v = new DataView(b.buffer);
    xs.forEach((x, i) => v.setFloat64(8 * i, x, true));
    return b;
  };
  const runBytes = (xs: number[]): Uint8Array => {
    const b = new Uint8Array(xs.length / 2 * 6);
    const v = new DataView(b.buffer);
    for (let i = 0; i < xs.length; i += 2) {
      v.setUint16(3 * i, xs[i]!, true);
      v.setUint32(3 * i + 2, xs[i + 1]!, true);
    }
    return b;
  };
  sections.push([0, f64s(points)]);
  if (curves.length) sections.push([13, runBytes(curves)]);
  if (lines.length) sections.push([14, runBytes(lines)]);
  const abs0 = BODY_SECTIONS + 6 * (sections.length + 1);
  const total = sections.reduce((n, [, b]) => n + b.length, abs0);
  const out = new Uint8Array(Math.max(total, BODY_SECTIONS + 6 * 16));
  const v = new DataView(out.buffer);
  v.setUint16(BODY_SECTIONS, sections.length, true);
  v.setUint32(BODY_SECTIONS + 2, total - BODY_BASE, true);
  let at = abs0;
  sections.forEach(([id, b], i) => {
    v.setUint16(BODY_SECTIONS + 6 * (i + 1), id, true);
    v.setUint32(BODY_SECTIONS + 6 * (i + 1) + 2, at - BODY_BASE, true);
    out.set(b, at);
    at += b.length;
  });
  return out;
}

/** A random polyline set on a grid (coplanar runs often, so the planes and faces get something to join). */
function randomRuns(r: Rng): { pts: number[][]; kind: 13 | 14 }[] {
  const grid = r.pick([1, 2, 5, 0.5]);
  const pt = (): number[] => [r.int(-3, 3) * grid, r.int(-3, 3) * grid, r.pick([0, 0, 1, -1]) * grid];
  const runs: { pts: number[][]; kind: 13 | 14 }[] = [];
  const n = r.int(2, 14);
  for (let i = 0; i < n; i++) {
    const k = r.chance(0.7) ? 2 : r.int(3, 6);
    const pts: number[][] = [];
    for (let j = 0; j < k; j++) pts.push(pt());
    runs.push({ pts, kind: k >= 3 && r.chance(0.5) ? 13 : 14 });
  }
  return runs;
}

/** A closed box's twelve edges (two points each, so each edge is a run of its own). */
function boxRuns(r: Rng): { pts: number[][]; kind: 13 | 14 }[] {
  const [x, y, z] = [r.int(1, 4), r.int(1, 4), r.int(1, 4)];
  const c = (i: number): number[] => [(i & 1) * x, ((i >> 1) & 1) * y, ((i >> 2) & 1) * z];
  const runs: { pts: number[][]; kind: 13 | 14 }[] = [];
  for (let i = 0; i < 8; i++) for (const bit of [1, 2, 4]) if (!(i & bit)) runs.push({ pts: [c(i), c(i | bit)], kind: 14 });
  return runs;
}

/** A canopy: two poles, meridians of `m` points between them, and closed rings round them (meridianFaces' case). */
function canopyRuns(r: Rng, wide = false): { pts: number[][]; kind: 13 | 14 }[] {
  const m = wide ? r.int(66, 72) : r.int(3, 5);
  const rings = r.int(1, 3);
  const h = r.range(2, 9);
  const runs: { pts: number[][]; kind: 13 | 14 }[] = [];
  for (let k = 0; k < m; k++) {
    const turn = (2 * Math.PI * k) / m + r.range(-0.1, 0.1);
    const pts: number[][] = [];
    for (let s = 0; s <= 4; s++) {
      const z = (h * s) / 4;
      const rad = s === 0 || s === 4 ? 0 : r.range(1, 3) * Math.sin((Math.PI * s) / 4);
      pts.push([rad * Math.cos(turn), rad * Math.sin(turn), z]);
    }
    runs.push({ pts, kind: 14 });
  }
  for (let q = 1; q <= rings; q++) {
    const z = (h * q) / (rings + 1);
    const ring: number[][] = [];
    for (let k = 0; k < 6; k++) ring.push([2 * Math.cos((2 * Math.PI * k) / 6), 2 * Math.sin((2 * Math.PI * k) / 6), z]);
    ring.push(ring[0]!);
    runs.push({ pts: ring, kind: 13 });
  }
  return runs;
}

/** A hub where 26 to 40 edges meet (a pole with more than 24 edges), with the leaves joined round it. */
function fanRuns(r: Rng): { pts: number[][]; kind: 13 | 14 }[] {
  const runs: { pts: number[][]; kind: 13 | 14 }[] = [];
  const n = r.int(26, 40);
  const hub = [0, 0, 0];
  for (let k = 0; k < n; k++) {
    const a = (2 * Math.PI * k) / n;
    const b = (2 * Math.PI * (k + 1)) / n;
    const z = r.pick([0, 1]);
    runs.push({ pts: [hub, [2 * Math.cos(a), 2 * Math.sin(a), z]], kind: 14 });
    runs.push({ pts: [[2 * Math.cos(a), 2 * Math.sin(a), z], [2 * Math.cos(b), 2 * Math.sin(b), z]], kind: 14 });
  }
  return runs;
}

/** 65 to 75 translated copies of one triangle, each a curve of three points: a group of more than 64 of one count. */
function prismRuns(r: Rng): { pts: number[][]; kind: 13 | 14 }[] {
  const runs: { pts: number[][]; kind: 13 | 14 }[] = [];
  const count = r.int(65, 75);
  const base = [
    [0, 0, 0],
    [1, 0, 0],
    [1, 2, 0],
  ];
  for (let k = 0; k < count; k++) runs.push({ pts: base.map((p) => [p[0]!, p[1]!, p[2]! + 2 * k + 1]), kind: 13 });
  return runs;
}

/** A TDMD aux record (76) with one i32 value under `key`, of kind `kind` (4 characters). */
function tdmdRecord(kind: string, key: number, value: number, type = 8): Uint8Array {
  const b = new Uint8Array(0x60 + 6 + 16);
  const v = new DataView(b.buffer);
  for (let i = 0; i < 4; i++) b[0x50 + i] = "TDMD".charCodeAt(i);
  for (let i = 0; i < 4; i++) b[0x56 + i] = kind.charCodeAt(i);
  v.setUint16(0x5a, 1, true);
  v.setUint16(0x60, key, true);
  v.setUint32(0x62, 6, true);
  const at = 0x60 + 6;
  v.setUint16(at, type, true);
  v.setUint32(at + 2, 1, true);
  v.setInt32(at + 6, value, true);
  return b;
}

/** A mesh (40) of `n` random vertices and faces of random corners (some out of range, some 0), with its class record. */
function meshRecord(r: Rng, n: number, faces: number): { data: Uint8Array; faces: Uint8Array[] } {
  const data = new Uint8Array(0xd4 + 28 * n);
  const v = new DataView(data.buffer);
  v.setUint32(0xd0, n, true);
  for (let i = 0; i < n; i++) {
    const at = 0xd4 + 28 * i;
    v.setFloat64(at, r.int(-2, 2), true);
    v.setFloat64(at + 8, r.int(-2, 2), true);
    v.setFloat64(at + 16, r.int(0, 1) * 0.5, true);
  }
  const out: Uint8Array[] = [];
  for (let f = 0; f < faces; f++) {
    const k = r.chance(0.1) ? r.int(0, 2) : r.int(3, 6);
    const fb = new Uint8Array(0xce + 4 * k + 8);
    const fv = new DataView(fb.buffer);
    fv.setUint16(0xcc, k, true);
    for (let i = 0; i < k; i++) fv.setUint32(0xce + 4 * i, r.chance(0.05) ? 0 : r.int(1, n + (r.chance(0.05) ? 2 : 0)), true);
    for (let i = 0; i < 0x68; i++) if (i >= 0x58 && r.chance(0.3)) fb[i] = r.int(0, 255);
    out.push(fb);
  }
  return { data, faces: out };
}

/** A Rec as the TypeScript reads it: the fields the 3D code touches. */
function rec(type: number, data: Uint8Array, children: Rec[] = [], classIndex = 0): Rec {
  return { type, data, children, classIndex } as unknown as Rec;
}

/** A document whose class records hold the texture index at +0x9e (the one meshGeometry reads for "by class"). */
function docWith(classes: Map<number, Uint8Array>): Model {
  return { classRecs: new Map([...classes].map(([k, d]) => [k, { data: d }])) } as unknown as Model;
}

/** A random wire straight from its parts (the probe takes it whole). */
function randomWire(r: Rng): Wire {
  const nv = r.int(3, 30);
  const pts = new Float64Array(3 * nv);
  const grid = r.pick([1, 2, 5]);
  for (let i = 0; i < pts.length; i++) pts[i] = r.int(-3, 3) * grid + (r.chance(0.05) ? 0.25 : 0);
  const e: number[] = [];
  const ne = r.int(2, 2 * nv);
  for (let k = 0; k < ne; k++) {
    const a = r.int(0, nv - 1);
    const b = r.int(0, nv - 1);
    if (a !== b) e.push(a, b);
  }
  const runsOf = (): Uint32Array[] => {
    const out: Uint32Array[] = [];
    const count = r.int(0, 4);
    for (let i = 0; i < count; i++) {
      const k = r.int(3, 6);
      out.push(Uint32Array.from({ length: k }, () => r.int(0, nv - 1)));
    }
    if (r.chance(0.3) && out.length) out.push(Uint32Array.from([out[0]![0]!, out[0]![1]!, out[0]![0]!]));
    return out;
  };
  return { pts, edges: Uint32Array.from(e), curves: runsOf(), lines: runsOf() };
}

/** Each wire's planes: three of its points' plane (and the edges lying in it), as facesInPlane is asked. */
function planesOf(w: Wire, r: Rng): { n: number[]; d: number; list: number[] }[] {
  const nv = w.pts.length / 3;
  const out: { n: number[]; d: number; list: number[] }[] = [];
  if (nv < 3) return out;
  for (let t = 0; t < 4; t++) {
    const [a, b, c] = [r.int(0, nv - 1), r.int(0, nv - 1), r.int(0, nv - 1)];
    const p = (i: number): number[] => [w.pts[3 * i]!, w.pts[3 * i + 1]!, w.pts[3 * i + 2]!];
    const [pa, pb, pc] = [p(a), p(b), p(c)];
    const u = [pb[0]! - pa[0]!, pb[1]! - pa[1]!, pb[2]! - pa[2]!];
    const v = [pc[0]! - pa[0]!, pc[1]! - pa[1]!, pc[2]! - pa[2]!];
    let n = [u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!];
    const len = Math.hypot(n[0]!, n[1]!, n[2]!);
    if (!(len > 1e-9)) continue;
    n = n.map((x) => x / len);
    const d = n[0]! * pa[0]! + n[1]! * pa[1]! + n[2]! * pa[2]!;
    const list: number[] = [];
    for (let e = 0; e + 1 < w.edges.length; e += 2) {
      const on = (i: number): boolean => Math.abs(n[0]! * w.pts[3 * i]! + n[1]! * w.pts[3 * i + 1]! + n[2]! * w.pts[3 * i + 2]! - d) <= 0.05;
      if (on(w.edges[e]!) && on(w.edges[e + 1]!)) list.push(e / 2);
    }
    list.sort((x, y) => x - y);
    out.push({ n, d, list });
  }
  return out;
}

/** The TypeScript's raw faces of a body, as bodyGeometry makes them before its owner tail. */
function rawOf(w: Wire): { round: boolean; raw: number[] } {
  const raw: number[] = [];
  const round = meridianFaces(w, raw);
  if (!round) {
    planarFaces(w, raw);
    ruledFaces(w, raw);
  }
  return { round, raw };
}

/** bodyGeometry's core and its coverage, from the TypeScript's own functions (no owner tail). */
function bodyFromWire(w: Wire): { triangles: Float64Array; edges: Float64Array; round: boolean; raw: number[]; covered: boolean } {
  const { round, raw } = rawOf(w);
  const edges = new Float64Array(w.edges.length * 3);
  for (let i = 0; i < w.edges.length; i++) {
    const v = w.edges[i]!;
    edges[3 * i] = w.pts[3 * v]!;
    edges[3 * i + 1] = w.pts[3 * v + 1]!;
    edges[3 * i + 2] = w.pts[3 * v + 2]!;
  }
  const triangles = round ? Float64Array.from(raw) : outward(raw, 0.01);
  return { triangles, edges, round, raw, covered: edgesCovered(w, raw) };
}

// ---- the sections ---------------------------------------------------------------------------------------------------

function transforms(r: Rng, rounds: number): void {
  for (let i = 0; i < rounds; i++) {
    const m = Array.from({ length: 12 }, () => r.pick([r.range(-3, 3), 0, 1, -1, 1e-3]));
    const k = Array.from({ length: 12 }, () => r.range(-2, 2));
    same(602, [m, k], () => compose(Float64Array.from(m), Float64Array.from(k)), `compose ${i}`);
    same(603, [m], () => det3(Float64Array.from(m)), `det3 ${i}`);
    const f32 = r.chance(0.5);
    const src = Array.from({ length: r.int(0, 25) }, () => r.range(-4, 4));
    same(605, [m, src, f32], () => {
      const out = f32 ? new Float32Array(src.length) : new Float64Array(src.length);
      apply(Float64Array.from(m), src as unknown as ArrayLike<number>, out);
      return out;
    }, `apply ${i}`);
    const a = Float32Array.from({ length: 3 * r.int(0, 8) }, () => r.range(-5, 5));
    const n = r.pick([3, 2]);
    same(604, [a, n], () => {
      const c = Float32Array.from(a);
      rewind(c, n);
      return c;
    }, `rewind f32 ${i}`);
    const b = Float64Array.from({ length: 3 * r.int(0, 8) }, () => r.range(-5, 5));
    same(604, [b, n], () => {
      const c = Float64Array.from(b);
      rewind(c, n);
      return c;
    }, `rewind f64 ${i}`);
    const bytes = r.bytes(r.int(0, 0x100));
    if (bytes.length >= 0x96 + 72) {
      // a symbol instance's matrix at 0x96 and a plug-in's at 0xf0 for these records
      same(600, [bytes], () => instanceXf(bytes), `instanceXf ${i}`, (g) => g);
    }
    const rows = r.pick([0, 0x96, 0xf0]);
    const offset = r.int(0, 0x120);
    same(606, [bytes, rows, offset], () => readXf(bytes, rows, offset), `readXf ${i}`);
    same(601, [bytes], () => pluginXf(rec(86, bytes)), `pluginXf ${i}`);
    // a bigger record, so the plug-in's matrix at 0xf0 is there to read
    const big = r.bytes(0x200);
    same(601, [big], () => pluginXf(rec(86, big)), `pluginXf big ${i}`);
  }
}

function wires(r: Rng, rounds: number): void {
  for (let i = 0; i < rounds; i++) {
    const w = randomWire(r);
    const label = `random wire ${i}`;
    same(612, [w], () => {
      const out: number[] = [];
      planarFaces(w, out);
      cover.planarTris += out.length / 9;
      return Float64Array.from(out);
    }, `${label} planar`);
    same(613, [w], () => {
      const out: number[] = [];
      ruledFaces(w, out);
      return Float64Array.from(out);
    }, `${label} ruled`);
    same(614, [w], () => {
      const out: number[] = [];
      const ok = meridianFaces(w, out);
      if (ok) cover.meridianOk++;
      return { ok, out: Float64Array.from(out) };
    }, `${label} meridian`);
    for (const p of planesOf(w, r)) {
      same(615, [w, p.n, p.list], () => {
        const out: number[] = [];
        const plane: Plane = { n: [p.n[0]!, p.n[1]!, p.n[2]!], d: p.d, seeds: [] };
        facesInPlane(w, plane, p.list, out);
        return Float64Array.from(out);
      }, `${label} facesInPlane`);
    }
    const { raw } = rawOf(w);
    same(611, [w, raw], () => edgesCovered(w, raw), `${label} covered`);
    same(611, [w, raw.slice(0, Math.max(0, raw.length - 9))], () => edgesCovered(w, raw.slice(0, Math.max(0, raw.length - 9))), `${label} covered cut`);
    const u = Math.min(w.curves.length, w.curves.length);
    for (let c = 0; c + 1 < u; c++) {
      same(618, [w.pts, w.curves[c], w.curves[c + 1]], () => translated(w.pts, w.curves[c]!, w.curves[c + 1]!), `${label} translated`);
    }
    // point in ring: random points against the wire's first ring-ish polygon
    const ring: number[] = [];
    for (let k = 0; k < r.int(3, 9); k++) ring.push(r.range(-3, 3), r.range(-3, 3));
    for (let k = 0; k < 4; k++) {
      const p = [r.range(-3, 3), r.range(-3, 3)];
      same(617, [p, ring], () => pointInRing([p[0]!, p[1]!], ring), `${label} pointInRing`);
    }
    same(616, [ring], () => interiorPointOf(ring), `${label} interiorPoint`);
  }
}

/** interiorPoint as a plain pair, for a ring of flat xy (the TypeScript returns a tuple). */
function interiorPointOf(xy: number[]): number[] {
  return interiorPoint(xy);
}

/** Body records made from random runs, cube and canopy shapes: bodyGeometry's core, its raw faces and coverage. */
function bodies(r: Rng, rounds: number): void {
  const shapes = [randomRuns, boxRuns, canopyRuns, fanRuns, prismRuns, (rr: Rng) => canopyRuns(rr, true)] as const;
  for (let i = 0; i < rounds; i++) {
    const make = shapes[i % shapes.length]!;
    const runs = make(r);
    const data = bodyRecord(runs);
    const label = `made-up body ${i}`;
    bodyCase(data, label, false);
    bodyCase(data, label, true);
    // cut short and corrupted: the same answer (or the same absence) from both
    const cut = data.slice(0, r.int(0, data.length));
    bodyCase(cut, `${label} cut`, false);
    const bad = data.slice();
    for (let k = 0; k < 3; k++) bad[r.int(0, bad.length - 1)] = r.int(0, 255);
    bodyCase(bad, `${label} corrupt`, true);
    const count = data.slice();
    new DataView(count.buffer).setUint16(BODY_SECTIONS, r.int(0, 20), true);
    bodyCase(count, `${label} count`, false);
  }
}

/** bodyGeometry on one body's bytes, against the TypeScript's: the triangles and edges, and with the owner flag, the raw faces. */
function bodyCase(d: Uint8Array, label: string, owner: boolean): void {
  const ts = (): unknown => {
    const w = readWire(d);
    if (!w) return null;
    const b = bodyFromWire(w);
    cover.bodies++;
    if (b.triangles.length) cover.bodiesWithFaces++;
    if (b.round) cover.roundBodies++;
    if (b.round && w.curves.concat(w.lines).filter((run) => run[0] !== run[run.length - 1]).length > 64) cover.wideRound++;
    if (b.covered) cover.covered++;
    // the module gives the coverage only for an owner's flat body, as the owner tail asks for it
    if (!owner) return { triangles: b.triangles, edges: b.edges };
    return { triangles: b.triangles, edges: b.edges, round: b.round, raw: Float64Array.from(b.raw), ...(b.round ? {} : { covered: b.covered }) };
  };
  same(608, [d, owner], () => {
    try {
      return ts();
    } catch {
      return null;
    }
  }, `${label} body owner=${owner}`, (g) => (g === null ? null : owner ? g : { triangles: g.triangles, edges: g.edges }));
  // the module's own readWire, the wire the TypeScript builds
  same(607, [d], () => readWire(d), `${label} readWire`, (g) => g);
  // sections: the points section and the curve section
  same(610, [d, 0], () => sectionOf(d, 0)?.slice() ?? null, `${label} section 0`, (g) => g);
  same(610, [d, 13], () => sectionOf(d, 13)?.slice() ?? null, `${label} section 13`, (g) => g);
  same(609, [d], () => pointsBox(d) ?? null, `${label} pointsBox`, (g) => g);
}

function meshes(r: Rng, rounds: number): void {
  for (let i = 0; i < rounds; i++) {
    const n = r.int(3, 12);
    const { data, faces } = meshRecord(r, n, r.int(1, 8));
    const cls = r.chance(0.5) ? new Uint8Array(0xa2).fill(0) : undefined;
    if (cls) new DataView(cls.buffer).setInt32(0x9e, r.int(0, 3), true);
    // the class records the faces' classIndex (0 or 1) reads: the one above, and an empty one
    const classes = new Map<number, Uint8Array>(cls ? [[0, cls], [1, new Uint8Array(0x20)]] : []);
    const children: Rec[] = faces.map((fd, k) => {
      const kids: Rec[] = r.chance(0.4) ? [rec(76, tdmdRecord("ttwr", 3, r.int(-1, 3)))] : [];
      if (r.chance(0.2)) kids.push(rec(76, tdmdRecord("ttwr", 3, r.int(0, 2), r.pick([6, 8]))));
      return rec(41, fd, kids, k % 2);
    });
    children.push(rec(9, new Uint8Array(4)));
    const mesh = rec(40, data, children, 0);
    const doc = docWith(classes);
    const uvs = r.pick([null, new Float64Array(2 * n).map((_, j) => (j % 5) / 4), new Float64Array(2 * n + 2)]);
    const inherited = r.pick([0, 0, 2, 7]);
    const keep = r.chance(0.5);
    const textures = r.chance(0.5) ? faces.map((_, k) => (k % 3 === 0 ? undefined : { texture: 1 + (k % 2), part: r.pick([3, 4, 5, 6]) })) : undefined;
    const clamp = r.chance(0.5) ? { u: r.chance(0.5), v: r.chance(0.5) } : undefined;
    const label = `made-up mesh ${i}`;
    const childData = children.map((c) => ({
      type: c.type,
      data: c.data,
      children: c.children.map((g) => ({ type: g.type, data: g.data })),
      classData: classes.get(c.classIndex)?.slice(),
    }));
    const meshIn = { data, children: childData };
    same(619, [meshIn, inherited, uvs, keep, textures ?? null, clamp ?? null], () => meshShape(mesh, doc, inherited, uvs, keep, textures, clamp), label, (g) => g);
  }
}

/** meshGeometry as the module's shape: owner's index among the children, then the geometry in TypeScript's order. */
function meshShape(
  mesh: Rec,
  doc: Model,
  inherited: number,
  uvs: Float64Array | null,
  keep: boolean,
  textures: ({ texture: number; part: number } | undefined)[] | undefined,
  clamp: { u: boolean; v: boolean } | undefined,
): unknown[] {
  const map = meshGeometry(doc, mesh, inherited, uvs, keep, textures, clamp);
  const out: unknown[] = [];
  for (const [owner, g] of map) {
    cover.meshLooks++;
    out.push({
      owner: mesh.children.indexOf(owner),
      triangles: g.triangles,
      ...(g.uvs ? { uvs: g.uvs } : {}),
      ...(g.textureClamp ? { textureClamp: { u: g.textureClamp.u, v: g.textureClamp.v } } : {}),
      ...(g.faces ? { faces: g.faces.map((f) => ({ corners: Float64Array.from(f.corners), ...(f.uvs ? { uvs: Float64Array.from(f.uvs) } : {}) })) } : {}),
      ...(g.texture !== undefined ? { texture: g.texture } : {}),
      ...(g.texturePart !== undefined ? { texturePart: g.texturePart } : {}),
    });
  }
  return out;
}

function polysAndLoci(r: Rng, rounds: number): void {
  for (let i = 0; i < rounds; i++) {
    // a polygon (25): u16 count at 0xd0, vertices from 0xd2, closed flag at 0x8d
    const n = r.int(0, 8);
    const pd = new Uint8Array(0xd2 + 24 * n + r.int(0, 4));
    const pv = new DataView(pd.buffer);
    pv.setUint16(0xd0, n, true);
    pd[0x8d] = r.chance(0.6) ? 1 : 0;
    for (let k = 0; k < n; k++) {
      pv.setFloat64(0xd2 + 24 * k, r.int(-3, 3), true);
      pv.setFloat64(0xd2 + 24 * k + 8, r.int(-3, 3) * (r.chance(0.2) ? 0 : 1), true);
      pv.setFloat64(0xd2 + 24 * k + 16, r.int(-1, 1), true);
    }
    same(621, [pd], () => poly3dGeometry(rec(25, pd)) ?? null, `poly ${i}`, (g) => g);
    const ld = r.bytes(r.int(0, 0x100));
    if (r.chance(0.5)) {
      const lv = new DataView(ld.buffer);
      if (ld.length >= 0x7e) {
        lv.setFloat64(0x66, r.int(-5, 5), true);
        lv.setFloat64(0x6e, r.chance(0.1) ? NaN : r.int(-5, 5), true);
        lv.setFloat64(0x76, r.int(-5, 5), true);
      }
    }
    same(620, [ld], () => locus3dGeometry(rec(9, ld)) ?? null, `locus ${i}`, (g) => g);
  }
}

// ---- the public samples ---------------------------------------------------------------------------------------------

function walkDir(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walkDir(p));
    else if (/\.(vwx|sta)$/i.test(name)) out.push(p);
  }
  return out;
}

type Sample = { file: string; recs: Rec[]; doc: Model };

function sampleFiles(): Sample[] {
  const dir = process.env.VWX_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/vwx");
  const stride = Math.max(1, Number(process.env.VWX_STRIDE ?? 1));
  const out: Sample[] = [];
  for (const file of walkDir(dir).filter((_, i) => i % stride === 0)) {
    const bytes = new Uint8Array(readFileSync(file));
    let recs: Rec[];
    try {
      recs = splitRecords(readContainer(bytes).raw);
    } catch {
      continue;
    }
    buildTree(recs);
    // no class records: a sample's faces take their texture from the object (the by-class case is made up above)
    out.push({ file, recs, doc: docWith(new Map()) });
  }
  return out;
}

function everyRec(recs: Rec[], visit: (r: Rec) => void): void {
  for (const r of recs) {
    visit(r);
    everyRec(r.children, visit);
  }
}

function sampleRecords(samples: Sample[]): void {
  let bodies = 0;
  let sampleWide = 0;
  let meshesSeen = 0;
  let polys = 0;
  let loci = 0;
  let placements = 0;
  for (const s of samples) {
    const label = (what: string) => `${s.file.split("/").pop()} ${what}`;
    everyRec(s.recs, (x) => {
      const d = x.data;
      if (x.type === 114) {
        bodies++;
        const wide0 = cover.wideRound;
        bodyCase(d, label(`body ${bodies}`), false);
        sampleWide += cover.wideRound - wide0;
        bodyCase(d, label(`body ${bodies}`), true);
      } else if (x.type === 40) {
        meshesSeen++;
        const kids = x.children.map((c) => ({
          type: c.type,
          data: c.data,
          children: c.children.map((g) => ({ type: g.type, data: g.data })),
          classData: s.doc.classRecs.get(c.classIndex)?.data,
        }));
        const uvs = null;
        for (const [inherited, keep] of [
          [0, false],
          [2, true],
        ] as const) {
          same(619, [{ data: d, children: kids }, inherited, uvs, keep, null, null], () => meshShape(x, s.doc, inherited, null, keep, undefined, undefined), label(`mesh ${meshesSeen} ${inherited}`), (g) => g);
        }
      } else if (x.type === 25) {
        polys++;
        same(621, [d], () => poly3dGeometry(x) ?? null, label(`poly ${polys}`), (g) => g);
      } else if (x.type === 9) {
        loci++;
        same(620, [d], () => locus3dGeometry(x) ?? null, label(`locus ${loci}`), (g) => g);
      } else if (x.type === 15 || x.type === 86) {
        placements++;
        same(600, [d], () => instanceXf(d), label(`instance ${placements}`), (g) => g);
        same(601, [d], () => pluginXf(x), label(`plugin ${placements}`), (g) => g);
      }
    });
  }
  console.log(`samples: ${bodies} bodies, ${sampleWide} of them round with more than 64 meridians, ${meshesSeen} meshes, ${polys} polygons, ${loci} loci, ${placements} placements`);
}

/** Times bodyGeometry (the core) and planarFaces over every body of the largest sample, the TypeScript against the module
 *  list call, warm, with the bytes copied in and out. The TypeScript's fresh copies keep its body cache from answering. */
function timing(samples: Sample[]): void {
  let big: Sample | undefined;
  for (const s of samples) if (!big || statSync(s.file).size > statSync(big.file).size) big = s;
  if (!big) return;
  const datas: Uint8Array[] = [];
  everyRec(big.recs, (x) => {
    if (x.type === 114) datas.push(x.data);
  });
  console.log(`timing on ${big.file.split("/").pop()}: ${datas.length} body records, ${(datas.reduce((n, d) => n + d.length, 0) / 1024).toFixed(0)} KB`);
  const reps = 10;
  const tsTimes: number[] = [];
  const modTimes: number[] = [];
  const tsPlanar: number[] = [];
  const modPlanar: number[] = [];
  for (let rep = 0; rep <= reps; rep++) {
    const copies = datas.map((d) => d.slice());
    const a = performance.now();
    for (const d of copies) bodyGeometry({ data: d } as unknown as Rec, null);
    const b = performance.now();
    const copies2 = datas.map((d) => d.slice());
    for (const d of copies2) {
      const w = readWire(d);
      if (w) planarFaces(w, []);
    }
    const c = performance.now();
    const got = wasm.strict(622, [datas]);
    const d2 = performance.now();
    const got2 = wasm.strict(623, [datas]);
    const e = performance.now();
    if (rep > 0) {
      tsTimes.push(b - a);
      tsPlanar.push(c - b);
      modTimes.push(d2 - c);
      modPlanar.push(e - d2);
    }
    if (rep === 0 && (!Array.isArray(got) || !Array.isArray(got2) || got.length !== datas.length)) fail("timing: list call returned the wrong shape");
  }
  const best = (xs: number[]): number => Math.min(...xs);
  console.log(`bodyGeometry over the bodies: TypeScript ${best(tsTimes).toFixed(0)} ms, module ${best(modTimes).toFixed(0)} ms (best of ${reps})`);
  console.log(`readWire + planarFaces over the bodies: TypeScript ${best(tsPlanar).toFixed(0)} ms, module ${best(modPlanar).toFixed(0)} ms (best of ${reps})`);
}

// ---- run ------------------------------------------------------------------------------------------------------------

const rounds = 40 * ROUNDS;
console.log("made-up transforms");
transforms(new Rng(1), 60 * ROUNDS);
console.log("made-up wires");
wires(new Rng(2), 60 * ROUNDS);
console.log("made-up bodies");
bodies(new Rng(3), 60 * ROUNDS);
console.log("made-up meshes, polygons and loci");
meshes(new Rng(4), rounds);
polysAndLoci(new Rng(5), 60 * ROUNDS);
console.log("public samples");
const samples = sampleFiles();
sampleRecords(samples);
timing(samples);

console.log(
  `coverage: ${cover.bodies} bodies (${cover.bodiesWithFaces} with faces, ${cover.roundBodies} round, ${cover.wideRound} of them with more than 64 meridians, ${cover.covered} covered), ${cover.planarTris} planar triangles, ${cover.meridianOk} meridian sweeps, ${cover.meshLooks} mesh looks`,
);
console.log(`${compared} comparisons, ${handed} handed to the TypeScript, ${failures} failures, ${((performance.now() - t0) / 1000).toFixed(1)} s`);
if (failures) {
  for (const s of shown) console.log(`FAIL ${s}`);
  console.log("FAIL");
  process.exit(1);
}
console.log("ok");
