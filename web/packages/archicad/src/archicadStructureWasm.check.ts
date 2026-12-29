// Checks archicad.wasm's structure slices (the Rust in ../rust: structure.rs, structure_curtain.rs, structure_stairs.rs,
// structure_railings.rs, structure_read.rs and junctions.rs: operations 50 (readStructure) and 51 (readJunctions), probes
// 180 to 202) against the TypeScript, to the bit (differ). Run from web/:
//   npx tsx packages/archicad/src/archicadStructureWasm.check.ts </dev/null
// The public projects under ARCHICAD_SAMPLES (default ~/Desktop/openvwx-scratch/version-samples/pln and plan,
// recursively; never committed), read with objectsInFile as they are, and on the projects under 20 MB with a beam or
// a column changed (cut short, a byte flipped) in turn.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ, HandedToTypeScript, NO_WASM } from "@rodeo.build/format";
import { objectsInFile, type ArchicadObject, type ObjectsByClass } from "./objects.ts";
import { internals as construction } from "./construction.ts";
import { JUNCTION_CLASSES, JUNCTION_PAIRS, linksSection, readJunctions, type JunctionKind } from "./junctions.ts";
import {
  alignSteps,
  componentSegments,
  flightOf,
  placementAfter,
  placeAttachedNodes,
  railHeightsOf,
  readRailing,
  readStair,
  readStructure,
  schemePolygons,
  segmentHeightsOf,
  segmentsInOrder,
  STRUCTURE_CLASSES,
  stepLines,
  treadOutlinesOf,
  vertexOf,
  walkOf,
  walkTreads,
  withFlightSteps,
  withRailingNodePoints,
  withWalkSteps,
  type Structure,
  internals as structure,
} from "./structure.ts";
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
/** The TypeScript's result and the module's, to the bit: `pick` takes the fields of a readStructure result that the module gives. */
function sameRead(label: string, objects: ObjectsByClass, op: number, pick: (s: Structure) => unknown, rustPick: (r: Record<string, unknown>) => unknown): void {
  compared++;
  const ts = outcome(() => pick(readStructure(objects)));
  let r: unknown;
  try {
    r = wasm.strict(op, objectsFor(objects, STRUCTURE_CLASSES));
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      handedOver++;
      return;
    }
    r = { error: (e as Error).message };
  }
  if (r === NO_WASM) {
    handedOver++;
    return;
  }
  const d = differ(outcome(() => rustPick(r as Record<string, unknown>)), ts);
  if (d && !firstDiff) firstDiff = `${label}: ${d}`;
}

/** The beams and columns of a read: the TypeScript's against the module's, to the bit. */
function sameBeamsAndColumns(label: string, objects: ObjectsByClass): void {
  sameRead(label, objects, 180, (s) => ({ beams: s.beams, columns: s.columns }), (r) => ({ beams: r.beams, columns: r.columns }));
}

/** The curtain walls of a read, the same way. */
let curtainWallsCompared = 0;
function sameCurtainWalls(label: string, objects: ObjectsByClass): void {
  const before = firstDiff;
  sameRead(label, objects, 181, (s) => s.curtainWalls, (r) => (r as unknown as { curtainWalls: unknown }).curtainWalls);
  curtainWallsCompared += readStructure(objects).curtainWalls.length;
  void before;
}

/** Op 50 (readStructure whole) against the TypeScript's: the same object, the same keys in the same order, the same problems. */
let wholeCompared = 0;
const coverage = { stairs: 0, stairsWithSteps: 0, stairsWithFlight: 0, stairsWithWalk: 0, stairsWithScheme: 0, railings: 0, railingsWithAttached: 0, railingsWithNodeParts: 0, railingsWithSegmentHeights: 0, railingsWithLeadIn: 0 };
function countCoverage(objects: ObjectsByClass): void {
  const read = readStructure(objects);
  for (const s of read.stairs) {
    coverage.stairs++;
    if (s.stepLines.length) coverage.stairsWithSteps++;
    if (s.flight) coverage.stairsWithFlight++;
    if (s.walk) coverage.stairsWithWalk++;
    if (s.treadOutlines) coverage.stairsWithScheme++;
  }
  for (const r of read.railings) {
    coverage.railings++;
    if (r.attached) coverage.railingsWithAttached++;
    if (r.nodeParts) coverage.railingsWithNodeParts++;
    if (r.segmentHeights) coverage.railingsWithSegmentHeights++;
    if (r.leadIn) coverage.railingsWithLeadIn++;
  }
}
function sameWhole(label: string, objects: ObjectsByClass): void {
  wholeCompared++;
  countCoverage(objects);
  sameRead(label, objects, 50, (s) => s, (r) => r);
}

/** Op 51 (readJunctions): the junctions, their groups and the failed counts, against the TypeScript's. */
const JUNCTION_KIND_CLASSES: string[] = Object.entries(JUNCTION_CLASSES)
  .filter(([k]) => k !== "junctionSet" && k !== "nWallGroup")
  .map(([, g]) => g);
const JUNCTION_WANTED: ReadonlySet<string> = new Set([...JUNCTION_KIND_CLASSES, construction.CLASS.wall, construction.CLASS.slab, structure.CLASS.beamSegment, structure.CLASS.columnSegment]);
let junctionsCompared = 0;
let junctionsRead = 0;
function sameJunctions(label: string, objects: ObjectsByClass): void {
  junctionsCompared++;
  const ts = outcome(() => readJunctions(objects));
  if ("value" in ts) junctionsRead += (ts.value as { junctions: unknown[] }).junctions.length;
  let r: unknown;
  try {
    r = wasm.strict(51, objectsFor(objects, JUNCTION_WANTED));
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      handedOver++;
      return;
    }
    r = { error: (e as Error).message };
  }
  if (r === NO_WASM) {
    handedOver++;
    return;
  }
  const d = differ({ value: r }, ts);
  if (d && !firstDiff) firstDiff = `${label}: junctions: ${d}`;
}

/** One probe's result, the module's and the TypeScript's, to the bit (an error must be the same error). */
let probesCompared = 0;
function sameProbe(label: string, op: number, input: unknown, ts: () => unknown): void {
  probesCompared++;
  const want = outcome(ts);
  let got: { value: unknown } | { error: string };
  try {
    const r = wasm.strict(op, input);
    if (r === NO_WASM) {
      handedOver++;
      return;
    }
    got = { value: r };
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      handedOver++;
      return;
    }
    got = { error: (e as Error).message };
  }
  const d = differ(got, want);
  if (d && !firstDiff) firstDiff = `${label} (op ${op}): ${d}`;
}

/** readStructure's byGuid and classOf, built as readStructure builds them. */
function indexOf(objects: ObjectsByClass): { byGuid: Map<string, ArchicadObject>; classOf: Map<string, string> } {
  const byGuid = new Map<string, ArchicadObject>();
  const classOf = new Map<string, string>();
  for (const cls of STRUCTURE_CLASSES) {
    for (const o of objects.get(cls) ?? []) {
      byGuid.set(o.guid, o);
      classOf.set(o.guid, cls);
    }
  }
  return { byGuid, classOf };
}

/** A throwing reader's null, as readStructure's each gives it. */
function tryOr<T>(f: () => T, fallback: T): T {
  try {
    return f();
  } catch {
    return fallback;
  }
}

/** Seeded made-up bytes with line and polygon records planted in them, the values from a palette with NaN and infinities. */
const PALETTE = [0, -0, 1, -1, 0.5, 2.5, 1e7, -1e7, 9.99e6, 1e-9, 3.14159, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 1e5, -2e5];
function f64Bytes(v: number): number[] {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setFloat64(0, v, true);
  return [...b];
}
function u32Bytes(v: number): number[] {
  return [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];
}
function paletteNum(): number {
  return rand() < 0.4 ? PALETTE[int(PALETTE.length)]! : (rand() - 0.5) * 20;
}
function madeBytes(): Uint8Array {
  const out: number[] = [];
  const n = 300 + int(900);
  for (let i = 0; i < n; i++) out.push(int(256));
  const plant = (at: number, bytes: number[]): void => {
    for (let i = 0; i < bytes.length && at + i < out.length; i++) out[at + i] = bytes[i]!;
  };
  if (rand() < 0.4) plantFlight(out);
  if (rand() < 0.4) plantWalk(out);
  for (let k = 0; k < 1 + int(6); k++) {
    const at = int(out.length);
    if (rand() < 0.5) {
      // a line record (03 00 3d 00): its box, the count 2 at +36, then its ends from +64
      const rec: number[] = [3, 0, 0x3d, 0];
      for (let j = 0; j < 4; j++) rec.push(...f64Bytes(paletteNum()));
      rec.push(...u32Bytes(2), ...u32Bytes(0));
      while (rec.length < 64) rec.push(0);
      for (let j = 0; j < 4; j++) rec.push(...f64Bytes(paletteNum()));
      plant(at, rec);
    } else {
      // a polygon record (00 01 1f 00): its box, a count of 3 to 6, then the vertices
      const cnt = 3 + int(4);
      const rec: number[] = [0, 1, 0x1f, 0];
      for (let j = 0; j < 4; j++) rec.push(...f64Bytes(paletteNum()));
      rec.push(...u32Bytes(cnt), ...u32Bytes(0));
      while (rec.length < 64) rec.push(0);
      for (let v = 0; v < cnt; v++) rec.push(...f64Bytes(paletteNum()), ...f64Bytes(paletteNum()));
      plant(at, rec);
    }
  }
  return Uint8Array.from(out);
}

/** A polyline record (03 00 3d 00, its count at +36, its points from +64 as x, y pairs), as walkOf and flightOf read it. */
function polyBytes(pts: [number, number][]): number[] {
  const rec: number[] = [3, 0, 0x3d, 0];
  for (let j = 0; j < 4; j++) rec.push(...f64Bytes(0));
  rec.push(...u32Bytes(pts.length), ...u32Bytes(0));
  while (rec.length < 64) rec.push(0);
  for (const [x, y] of pts) rec.push(...f64Bytes(x), ...f64Bytes(y));
  return rec;
}

/** Plants records each in its own slot after the header's first 39 bytes (so none overlaps another, and each is read), at a seeded place in it. */
function placeApart(out: number[], recs: number[][]): void {
  const span = Math.floor((out.length - 40) / recs.length);
  const longest = Math.max(...recs.map((r) => r.length));
  if (span < longest) return;
  recs.forEach((rec, k) => {
    const at = 40 + k * span + int(span - rec.length + 1);
    for (let i = 0; i < rec.length; i++) out[at + i] = rec[i]!;
  });
}

/** Plants a straight flight (three two-point lines: the walking line and its two sides, mid to mid) into made-up bytes. */
function plantFlight(out: number[]): void {
  const w0 = [rand() * 4, rand() * 4];
  const w1 = [w0[0]! + rand() * 3, w0[1]! + rand() * 3];
  const v = [rand() - 0.5, rand() - 0.5];
  const u = [rand() - 0.5, rand() - 0.5];
  const recs = [
    polyBytes([w0 as [number, number], w1 as [number, number]]),
    polyBytes([[w0[0]! + v[0]!, w0[1]! + v[1]!], [w1[0]! + u[0]!, w1[1]! + u[1]!]]),
    polyBytes([[w0[0]! - v[0]!, w0[1]! - v[1]!], [w1[0]! - u[0]!, w1[1]! - u[1]!]]),
  ];
  placeApart(out, recs);
}

/** Plants a walk (an outline, a walking line inside it, and a back-and-forth record a flight stops at) into made-up bytes. */
function plantWalk(out: number[]): void {
  const recs = [
    polyBytes([[0, 0], [4, 0], [4, 4], [0, 4]]),
    polyBytes([[1, 2], [3, 2]]),
    polyBytes([[4, 1], [2, 1], [2, 1], [4, 1]]),
  ];
  placeApart(out, recs);
}

/** The stair and railing helpers on one object's bytes (as read, or made up). */
function sameHelpers(label: string, o: ArchicadObject): void {
  const d = o.data;
  sameProbe(`${label} stepLines`, 183, d, () => stepLines(o));
  sameProbe(`${label} schemePolygons`, 184, d, () => schemePolygons(d));
  sameProbe(`${label} flightOf`, 186, d, () => flightOf(d));
  sameProbe(`${label} walkOf`, 187, d, () => walkOf(d));
  const steps = alignSteps(stepLines(o));
  sameProbe(`${label} alignSteps`, 189, steps, () => alignSteps(stepLines(o)));
  sameProbe(`${label} treadOutlinesOf`, 185, [d, steps], () => treadOutlinesOf(o, steps));
  const outline = walkOf(d)?.outline ?? [];
  sameProbe(`${label} walkTreads`, 188, [steps, outline], () => walkTreads(steps, outline));
  for (const [from, to, plan] of [
    [0, d.length, false],
    [0, d.length, true],
    [39, Math.max(39, d.length - 96), false],
    [0, Math.min(d.length, 200), true],
  ] as const) {
    sameProbe(`${label} placementAfter ${from}..${to} plan ${plan}`, 182, [d, from, to, plan], () => placementAfter(d, from, to, plan));
  }
  sameProbe(`${label} linksSection`, 202, d, () => tryOr(() => linksSection(d), null));
}

/** Seeded made-up records through the helpers: NaN and infinities, degenerate and closed polygons. */
function sameMadeUp(label: string, count: number): void {
  for (let k = 0; k < count; k++) {
    const d = madeBytes();
    sameHelpers(`${label} made-up ${k}`, { guid: (k + 1).toString(16).padStart(32, "0"), data: d });
  }
}

/** The with-functions and the attachment placement on one read: made-up parts round the stairs' and railings' places. */
function sameWithFunctions(label: string, objects: ObjectsByClass): void {
  const read = readStructure(objects);
  const stairParts: { owner: { kind: string; guid: string } | null; position: { x: number; y: number; z: number } }[] = [];
  for (const s of read.stairs) {
    if (!s.placement) continue;
    const o = s.placement.origin;
    for (const g of [...s.treads, ...s.risers]) {
      stairParts.push({ owner: { kind: "stair part", guid: g }, position: { x: o.x + (rand() - 0.5) * 4, y: o.y + (rand() - 0.5) * 4, z: rand() * 3 } });
      stairParts.push({ owner: { kind: "stair part", guid: g }, position: { x: o.x, y: o.y, z: 0 } });
    }
  }
  sameProbe(`${label} withWalkSteps`, 190, [read, stairParts], () => withWalkSteps(read, stairParts));
  sameProbe(`${label} withFlightSteps`, 191, [read, stairParts], () => withFlightSteps(read, stairParts));
  const railParts: { owner: { kind: string; guid: string } | null; position: { x: number; y: number; z: number } }[] = [];
  for (const r of read.railings) {
    for (const [g, k] of Object.entries(r.nodeParts ?? {})) {
      const at = r.nodes[k] ?? { x: 0, y: 0, z: 0 };
      railParts.push({ owner: { kind: "railing node", guid: g }, position: { x: at.x + (rand() - 0.5) * 0.01, y: at.y + (rand() - 0.5) * 0.01, z: at.z } });
      railParts.push({ owner: { kind: "railing node", guid: g }, position: { x: at.x + (rand() - 0.5) * 2, y: at.y + (rand() - 0.5) * 2, z: at.z } });
    }
  }
  sameProbe(`${label} withRailingNodePoints`, 197, [read, railParts], () => withRailingNodePoints(read, railParts));
  // slabs and walls the attachments name, each on its railing's story, with made-up outlines and ends
  const slabs = new Map<string, { guid: string; story: number; top: number; outline: { contours: { x: number; y: number }[][]; vertexIds: number[][] } }>();
  const walls = new Map<string, { guid: string; story: number; begin: { x: number; y: number }; end: { x: number; y: number }; bottomOffset: number }>();
  for (const r of read.railings) {
    for (const a of r.attached ?? []) {
      if (!a) continue;
      if ("slab" in a && !slabs.has(a.slab)) {
        const pts = [0, 1, 2, 3].map((i) => ({ x: i * 2 + rand(), y: i % 2 ? 0 : 3 }));
        slabs.set(a.slab, { guid: a.slab, story: r.story, top: 2.5 + rand(), outline: { contours: [pts], vertexIds: [[a.vertex, a.vertex + 1, a.vertex + 2, a.vertex + 3]] } });
      }
      if ("wall" in a && !walls.has(a.wall)) walls.set(a.wall, { guid: a.wall, story: r.story, begin: { x: rand() * 5, y: rand() * 5 }, end: { x: rand() * 5, y: rand() * 5 }, bottomOffset: rand() });
    }
  }
  const slabList = [...slabs.values()];
  const wallList = [...walls.values()];
  sameProbe(`${label} placeAttachedNodes`, 198, [read, slabList, wallList], () => placeAttachedNodes(read, slabList, wallList));
}

/** Hand-made structures for the with-functions and the attachment placement, where the real samples have none (no walk, flight or attached railing): walking and flight stairs, railings with node points to place and attachments. */
function sameHandMade(label: string, count: number): void {
  const pt = (x: number, y: number, z = 0) => ({ x, y, z });
  for (let k = 0; k < count; k++) {
    const origin = pt(rand() * 4, rand() * 4, rand());
    const ang = rand() * Math.PI * 2;
    const m = [Math.cos(ang), Math.sin(ang), 0, -Math.sin(ang), Math.cos(ang), 0, 0, 0, 1];
    const walk = {
      outline: [pt(0, 0), pt(4, 0), pt(4, 4), pt(0, 4)],
      line: [pt(1, 2), pt(3, 2)],
      bounds: [
        [pt(0, 0), pt(4, 0)],
        [pt(4, 0), pt(4, 4)],
        [pt(4, 4), pt(0, 4)],
        [pt(0, 4), pt(0, 0)],
        [pt(4, 1), pt(2, 1)],
      ],
    };
    const flight = { a: [pt(0, 0), pt(0, 4)], b: [pt(2, 0), pt(2, 4)] };
    const stairOf = (id: string, extra: Record<string, unknown>) => ({
      guid: id,
      story: 0,
      layer: 0,
      id: "S",
      floor: null,
      topFloor: null,
      treads: [`${id}-t0`, `${id}-t1`, `${id}-t2`],
      risers: [`${id}-r0`],
      stepLines: [],
      outline: [],
      walkingLine: [],
      placement: { origin, matrix: m },
      symbols: [],
      structures: [],
      treadThickness: {},
      riserThickness: {},
      riserSlant: {},
      ...extra,
    });
    const stairs = [stairOf(`w${k}`, { walk }), stairOf(`f${k}`, { flight })];
    const parts: { owner: { kind: string; guid: string } | null; position: { x: number; y: number; z: number } }[] = [];
    for (const s of stairs) {
      for (const g of [...s.treads, ...s.risers]) {
        parts.push({ owner: { kind: "stair part", guid: g }, position: pt(rand() * 5 - 0.5, rand() * 5 - 0.5, rand() * 2) });
        parts.push({ owner: { kind: "stair part", guid: g }, position: pt(rand() * 2, rand() * 4, 0.3) });
      }
    }
    const structure = { beams: [], columns: [], curtainWalls: [], stairs, railings: [], problems: {} } as unknown as Structure;
    sameProbe(`${label} hand-made withWalkSteps ${k}`, 190, [structure, parts], () => withWalkSteps(structure, parts));
    sameProbe(`${label} hand-made withFlightSteps ${k}`, 191, [structure, parts], () => withFlightSteps(structure, parts));
    // railings: node points to place from their parts, and attachments to place on slabs and walls
    const railings = [
      {
        guid: `r${k}`,
        story: 0,
        layer: 0,
        id: "R",
        floor: null,
        placement: null,
        nodes: [null, pt(1, 1), null, null],
        segments: [],
        parts: {},
        componentSegment: {},
        nodeParts: { [`p${k}a`]: 0, [`p${k}b`]: 2, [`p${k}c`]: 1 },
        attached: [{ slab: `S${k}`, vertex: 3 }, null, { wall: `W${k}`, end: 1 }, { along: 0.25 }],
      },
      {
        guid: `q${k}`,
        story: 1,
        layer: 0,
        id: "Q",
        floor: null,
        placement: null,
        nodes: [pt(0, 0, 0), null, pt(4, 0, 0.5), null],
        segments: [],
        parts: {},
        componentSegment: {},
        nodeParts: { [`p${k}d`]: 1, [`p${k}e`]: 3 },
        attached: [null, { along: 0.5 }, null, { slab: `S${k}`, vertex: 0 }],
      },
    ];
    const rstructure = { beams: [], columns: [], curtainWalls: [], stairs: [], railings, problems: {} } as unknown as Structure;
    const rparts: { owner: { kind: string; guid: string } | null; position: { x: number; y: number; z: number } }[] = [];
    for (const r of railings) for (const g of Object.keys(r.nodeParts)) {
      rparts.push({ owner: { kind: "railing node", guid: g }, position: pt(1 + rand() * 0.004, 1 + rand() * 0.004, 0.2) });
      rparts.push({ owner: { kind: "railing node", guid: g }, position: pt(rand() * 6, rand() * 6, 0.1) });
    }
    sameProbe(`${label} hand-made withRailingNodePoints ${k}`, 197, [rstructure, rparts], () => withRailingNodePoints(rstructure, rparts));
    const slabs = [{ guid: `S${k}`, story: 0, top: 2.5 + rand(), outline: { contours: [[pt(0, 0), pt(4, 0), pt(4, 3), pt(0, 3)]], vertexIds: [[0, 1, 2, 3]] } }];
    const walls = [{ guid: `W${k}`, story: 0, begin: pt(0, 0), end: pt(3, 4), bottomOffset: 0.25 }];
    sameProbe(`${label} hand-made placeAttachedNodes ${k}`, 198, [rstructure, slabs, walls], () => placeAttachedNodes(rstructure, slabs, walls));
    sameProbe(`${label} hand-made placeAttachedNodes no walls ${k}`, 198, [rstructure, slabs, []], () => placeAttachedNodes(rstructure, slabs, []));
  }
}

/** The per-object readers, the segment helpers, the vertices and the rail heights of one read. */
function sameReaders(label: string, objects: ObjectsByClass): void {
  const { byGuid, classOf } = indexOf(objects);
  const all = objectsFor(objects, new Set(STRUCTURE_CLASSES));
  sameProbe(`${label} readStairs`, 192, all, () => (objects.get(structure.CLASS.stair) ?? []).map((o) => tryOr(() => readStair(o, byGuid), null)));
  sameProbe(`${label} readRailings`, 193, all, () => (objects.get(structure.CLASS.railing) ?? []).map((o) => tryOr(() => readRailing(o, byGuid, {}, classOf), null)));
  sameProbe(`${label} vertexOf`, 194, all, () => (objects.get(structure.CLASS.railingNode) ?? []).map((o) => tryOr(() => vertexOf(o.guid, byGuid), null)));
  const segs = (objects.get(structure.CLASS.railingSegment) ?? []).map((o) => o.guid);
  const nodes = (objects.get(structure.CLASS.railingNode) ?? []).map((o) => o.guid);
  const subsets: [string[], string[]][] = [
    [segs, nodes],
    [segs.slice(0, 1), nodes.slice(0, 2)],
    [[...segs].reverse(), nodes.slice(1)],
    [segs.slice(0, 3), []],
    [[], nodes],
  ];
  const rails = [...(objects.get(structure.CLASS.rail) ?? []), ...(objects.get(structure.CLASS.handrail) ?? [])].map((o) => o.guid);
  for (const [sg, nd] of subsets) {
    sameProbe(`${label} componentSegments ${sg.length}/${nd.length}`, 195, [sg, nd, all], () => componentSegments(sg, nd, byGuid));
    sameProbe(`${label} segmentsInOrder ${sg.length}/${nd.length}`, 196, [sg, nd, all], () => segmentsInOrder(sg, nd, byGuid) ?? null);
    sameProbe(`${label} segmentHeightsOf ${sg.length}`, 199, [sg, all], () => segmentHeightsOf(sg, byGuid));
  }
  sameProbe(`${label} railHeightsOf`, 200, [rails, all], () => railHeightsOf(rails, byGuid));
  for (const cls of [...JUNCTION_KIND_CLASSES, structure.CLASS.railing, structure.CLASS.stair]) {
    for (const o of objects.get(cls) ?? []) sameProbe(`${label} linksSection`, 202, o.data, () => tryOr(() => linksSection(o.data), null));
  }
}

const roots = process.env.ARCHICAD_SAMPLES
  ? [process.env.ARCHICAD_SAMPLES]
  : [join(homedir(), "Desktop/openvwx-scratch/version-samples/pln"), join(homedir(), "Desktop/openvwx-scratch/version-samples/plan")];

function filesUnder(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...filesUnder(p));
    else if (/\.(pla|pln|tpl)$/i.test(name)) out.push(p);
  }
  return out.sort();
}

let seed = 4141;
const rand = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
const int = (n: number): number => Math.floor(rand() * n);

/** A copy of the objects with one object of a class replaced by `obj`. */
function withObject(objects: ObjectsByClass, cls: string, index: number, obj: ArchicadObject): Map<string, ArchicadObject[]> {
  const out = new Map<string, ArchicadObject[]>();
  for (const [c, list] of objects) out.set(c, c === cls ? list.map((o, i) => (i === index ? obj : o)) : [...list]);
  return out;
}

const projects = roots.flatMap(filesUnder);
let largest = { path: "", size: 0 };
let busiest: { objects: ObjectsByClass; members: number; path: string } = { objects: new Map(), members: -1, path: "" };
const BEAM_CLASS = "85d2c2a57c5a684a95549eda9d4556ca";
const COLUMN_CLASS = "85ebe813335aa347a4d41e05296aec7e";
for (const p of projects) {
  const size = statSync(p).size;
  if (size > largest.size) largest = { path: p, size };
}
const wanted = new Set<string>([...STRUCTURE_CLASSES, ...JUNCTION_WANTED]);
const mutable = [...STRUCTURE_CLASSES, ...JUNCTION_KIND_CLASSES];
for (const [i, path] of projects.entries()) {
  const size = statSync(path).size;
  const objects = objectsInFile(readFileSync(path), wanted);
  sameBeamsAndColumns(`file ${i + 1} as read`, objects);
  sameCurtainWalls(`file ${i + 1} as read`, objects);
  sameWhole(`file ${i + 1} as read`, objects);
  sameJunctions(`file ${i + 1} as read`, objects);
  sameReaders(`file ${i + 1} as read`, objects);
  sameWithFunctions(`file ${i + 1} as read`, objects);
  for (const o of [...(objects.get(structure.CLASS.stair) ?? []), ...(objects.get(structure.CLASS.railing) ?? [])].slice(0, 6)) sameHelpers(`file ${i + 1} ${o.guid}`, o);
  const members = (objects.get(BEAM_CLASS)?.length ?? 0) + (objects.get(COLUMN_CLASS)?.length ?? 0);
  if (members > busiest.members) busiest = { objects, members, path };
  if (size < 20 * 1024 * 1024) {
    // a beam or a column changed in turn: cut short, a byte flipped, the same bytes as read
    for (const cls of mutable) {
      const list = objects.get(cls) ?? [];
      if (list.length === 0) continue;
      const tries = Math.min(list.length, 3);
      for (let t = 0; t < tries; t++) {
        const index = int(list.length);
        const o = list[index]!;
        const cut = o.data.subarray(0, Math.max(0, Math.floor(o.data.length * (0.2 + 0.6 * rand()))));
        sameBeamsAndColumns(`file ${i + 1} ${cls} ${index} cut`, withObject(objects, cls, index, { guid: o.guid, data: cut }));
        sameCurtainWalls(`file ${i + 1} ${cls} ${index} cut`, withObject(objects, cls, index, { guid: o.guid, data: cut }));
        sameWhole(`file ${i + 1} ${cls} ${index} cut`, withObject(objects, cls, index, { guid: o.guid, data: cut }));
        sameJunctions(`file ${i + 1} ${cls} ${index} cut`, withObject(objects, cls, index, { guid: o.guid, data: cut }));
        sameHelpers(`file ${i + 1} ${cls} ${index} cut`, { guid: o.guid, data: cut });
        const flipped = o.data.slice();
        if (flipped.length) flipped[int(flipped.length)] ^= 0x5a;
        sameBeamsAndColumns(`file ${i + 1} ${cls} ${index} flipped`, withObject(objects, cls, index, { guid: o.guid, data: flipped }));
        sameCurtainWalls(`file ${i + 1} ${cls} ${index} flipped`, withObject(objects, cls, index, { guid: o.guid, data: flipped }));
        sameWhole(`file ${i + 1} ${cls} ${index} flipped`, withObject(objects, cls, index, { guid: o.guid, data: flipped }));
        sameJunctions(`file ${i + 1} ${cls} ${index} flipped`, withObject(objects, cls, index, { guid: o.guid, data: flipped }));
        sameHelpers(`file ${i + 1} ${cls} ${index} flipped`, { guid: o.guid, data: flipped });
      }
    }
  }
  if (process.env.ARCHICAD_STRUCTURE_LOG) console.log(`  read ${path}`);
}
// ---- made-up payloads in every layout (21, 25, 27, 28, 29): each structure class and junction kind, linked, with a flight, a walk
// and attached railing nodes planted in the made-up bytes. Per layout: the whole read, the junctions and the helpers, each object
// as made, cut short and with bytes changed. What the TypeScript decodes is counted per layout (matrixCoverage) ----

const STEP_LINK = "4f505257f29fb34bbbd8e819208d5716";
const JUNCTION_SET_LINK = "1e3613fefa07df408f0d9cea82798117";
const JUNCTION_ELEMENT_LINK = "c0ffee00".repeat(4);
const matrixCoverage: Record<string, Record<string, number>> = {};
function cover(v: number, key: string, n = 1): void {
  const row = (matrixCoverage[String(v)] ??= {});
  row[key] = (row[key] ?? 0) + n;
}
let matrixSeq = 0;
const mg = (): string => (0x1000000 + ++matrixSeq).toString(16).padStart(8, "0") + "ab".repeat(12);

/** Bytes built in order. */
class Bw {
  readonly b: number[] = [];
  u8(...v: number[]): this {
    for (const x of v) this.b.push(x & 255);
    return this;
  }
  u16(v: number): this {
    return this.u8(v, v >> 8);
  }
  u32(v: number): this {
    return this.u8(v, v >> 8, v >> 16, v >>> 24);
  }
  guid(h: string): this {
    for (let i = 0; i < 32; i += 2) this.b.push(parseInt(h.slice(i, i + 2), 16));
    return this;
  }
  zeros(n: number): this {
    for (let i = 0; i < n; i++) this.b.push(0);
    return this;
  }
  bytes(x: Iterable<number>): this {
    for (const y of x) this.b.push(y);
    return this;
  }
  str(s: string): this {
    this.u16(1).u32(s.length);
    for (const c of s) this.u16(c.charCodeAt(0));
    return this;
  }
  at(o: number, w: Bw): this {
    for (let i = 0; i < w.b.length; i++) this.b[o + i] = w.b[i]!;
    return this;
  }
}
type MadeLink = [tag: number, type: string, targets: string[]];

const zeroes = (n: number): number[] => new Array<number>(n).fill(0);
const floats = (...xs: number[]): number[] => xs.flatMap((x) => f64Bytes(x));

/** Made-up bytes with a flight (kind 0), a walk (1) or both (2) planted and no scheme records (a flight is read only without one). */
function plainTail(kind: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < 700 + int(300); i++) out.push(int(256));
  if (kind === 0 || kind === 2) plantFlight(out);
  if (kind === 1 || kind === 2 || kind === 3) plantWalk(out);
  return out;
}

/** An Archicad 21 column (structure.check.ts's column21): its header, the fields after its ID (readColumn21), the floor link. */
function column21Made(cls: string, floor: string, x: number, y: number): Uint8Array {
  const o = new Bw().guid(cls).u8(2, 0, 0).u32(1).zeros(4).u32(7).zeros(4).u32(0);
  o.u16(0x010c).u32(0).u8(1, 0, 1, 0, 6, 0, 4, 0, 3, 0, 0);
  o.u8(7).u16(33).u16(0).zeros(8).u8(1, 0).u32(0).u32(99).u8(1, 0).u32(0).u8(1, 0).u32(0);
  o.str(`C-${x}`);
  const body = new Uint8Array(0x100);
  const dv = new DataView(body.buffer);
  const put = (k: number, val: number): void => dv.setFloat64(k, val, true);
  put(0x11, 0.24);
  put(0x19, 0.24);
  put(0x58, -0.2);
  put(0x60, 4.8);
  put(0x68, -1.5);
  put(0x70, 1);
  put(0x80, x);
  put(0x88, y);
  put(0xb3, Math.PI / 2);
  [x - 0.12, y - 0.12, x + 0.12, y + 0.12, -1.5, 3.3].forEach((val, i) => put(0xcc + 8 * i, val));
  o.bytes(body);
  const first = o.b.length;
  o.at(35, new Bw().u32(first - 39));
  o.at(41, new Bw().u32(first - 45));
  const l = new Bw().u16(1).u8(0x12).guid(structure.LINK.floor).guid(floor).u8(0);
  o.u32(l.b.length).bytes(l.b);
  return Uint8Array.from(o.b);
}

/** An element's header as structure.check.ts's element() writes it (21 is read with 25's): the layout's own bytes, the block, the
 * flags, the layer and story, the strings (the ID last), then `post`. */
function elementBytes(v: number, block: number[] | null, strings: string[], layer: number, story: number, post: number[]): number[] {
  const ver = v === 21 ? 25 : v;
  const o = new Bw();
  if (ver === 29) o.zeros(16).u32(4).zeros(4);
  if (ver === 28) o.u32(98).zeros(98);
  if (block) o.u32(block.length).bytes(block);
  if (ver === 29) o.u32(0);
  o.u8(0x0e, 1, 0).u32(layer).u16(story).u16(0);
  if (ver === 25) o.u32(0).u16(1).u32(0);
  o.u16(1).u32(3).u32(5);
  for (const s of strings) o.str(s);
  return [...o.b, ...post];
}

/** An object's data as a layout writes it: the class GUID, the header, the first section's length at 35, the layout's chain
 * (none for a null layout; 21 has the one-tag header of object21), the body, then the links. */
function madeObject(cls: string, v: number | null, body: Iterable<number>, links: MadeLink[] = []): Uint8Array {
  const o = new Bw().guid(cls).u8(2, 0, 0).u32(1).zeros(4).u32(7).zeros(4).u32(0);
  if (v === 21) o.u8(2, 0, 1, 0, 6, 0, 4, 0, 3, 0, 0);
  else if (v !== null) {
    if (v === 25) o.u8(1, 0, 1, 0, 7, 0, 4, 0, 0x82, 0, 3, 0, 0, 1);
    else o.u8(1, 0, 1, 0, 9, 0, v === 29 ? 0x83 : 0x82, 0, 3, 0, 0, 1);
    if (v === 28) o.guid(cls).u16(7).u16(3).u16(10).u16(3).u16(2).u16(3).u16(2).u16(1);
    else o.guid(cls).u16(2).u16(1).u16(1);
  }
  o.bytes(body);
  o.at(35, new Bw().u32(o.b.length - 39));
  const l = new Bw().u16(1);
  for (const [tag, type, targets] of links) {
    l.u8(tag).guid(type);
    if (tag === 1 || tag === 2) l.u32(targets.length);
    for (const t of targets) l.guid(t);
  }
  l.u8(0);
  o.u32(l.b.length).bytes(l.b);
  return Uint8Array.from(o.b);
}

/** One made-up project in a layout: hosts, a beam, a column, a curtain wall, a stair with treads, a railing (nodes, vertices on a
 * slab's edge, a plain one and one at a wall's start, a segment, a rail, a post), and a junction of every kind. */
function matrixProject(v: number, rep: number): Map<string, ArchicadObject[]> {
  const out = new Map<string, ArchicadObject[]>();
  const put = (cls: string, guid: string, data: Uint8Array): void => {
    let list = out.get(cls);
    if (!list) out.set(cls, (list = []));
    list.push({ guid, data });
  };
  const body = (): Uint8Array => madeBytes();
  // an element's body: its header and post bytes as the layout's readers look for them, then made-up bytes (flights and walks planted)
  const dress = (post: number[], strings: string[], layer: number, story: number, block: number[] | null = null, tail: Iterable<number> = madeBytes()): number[] => [...elementBytes(v, block, strings, layer, story, post), ...tail];
  const beamBlock = new Bw().zeros(v === 25 ? 97 : 1).u32(1).zeros(12).u8(0).zeros(40).b;
  const beamPost = [0, ...floats(0, 0.5, 1, 2, 4, 6, 0), 0, 0, 0, 0, ...zeroes(0x61 - 0x3d), ...floats(0.125), ...zeroes(16)];
  const floor = mg();
  const slab = mg();
  const wall = mg();
  put(construction.CLASS.slab, slab, madeObject(construction.CLASS.slab, v, body()));
  put(construction.CLASS.wall, wall, madeObject(construction.CLASS.wall, v, body()));
  const beam = mg();
  const beamSeg = mg();
  put(structure.CLASS.beam, beam, madeObject(structure.CLASS.beam, v, dress(beamPost, ["", "", `B-${v}`], 3, 2, beamBlock), [[0x12, structure.LINK.floor, [floor]], [0x11, structure.LINK.beamSegment, [beamSeg]]]));
  put(structure.CLASS.beamSegment, beamSeg, madeObject(structure.CLASS.beamSegment, v, body(), [[0x12, structure.LINK.beamSegment, [beam]]]));
  const col = mg();
  const colSeg = mg();
  put(structure.CLASS.column, col, v === 21 ? column21Made(structure.CLASS.column, floor, 2 + rep, 3) : madeObject(structure.CLASS.column, v, dress(beamPost, ["", "", `C-${v}`], 4, 0, beamBlock), [[0x12, structure.LINK.floor, [floor]], [0x11, structure.LINK.columnSegment, [colSeg]]]));
  put(structure.CLASS.columnSegment, colSeg, madeObject(structure.CLASS.columnSegment, v, body(), [[0x12, structure.LINK.columnSegment, [col]]]));
  const cw = mg();
  const cwSeg = mg();
  put(structure.CLASS.curtainWall, cw, madeObject(structure.CLASS.curtainWall, v, dress([...zeroes(12), rep % 2, 0, 0, 0], ["CW-1"], 5, 1), [[0x12, structure.LINK.floor, [floor]], [0x01, structure.LINK.cwSegments, [cwSeg]]]));
  put(structure.CLASS.cwSegment, cwSeg, madeObject(structure.CLASS.cwSegment, v, body(), [[0x12, structure.LINK.cwSegments, [cw]]]));
  const stair = mg();
  const treads = [mg(), mg()];
  put(structure.CLASS.stair, stair, madeObject(structure.CLASS.stair, v, dress([...zeroes(40), ...floats(10, 20, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1), ...zeroes(8)], ["S-1"], 6, 0, null, plainTail(rep)), [[0x12, structure.LINK.floor, [floor]], [0x01, STEP_LINK, treads]]));
  for (const t of treads) put(structure.CLASS.tread, t, madeObject(structure.CLASS.tread, v, body(), [[0x12, STEP_LINK, [stair]]]));
  const rail = mg();
  const nodes = [mg(), mg(), mg()];
  const vertices = [mg(), mg(), mg()];
  const seg = mg();
  const railBar = mg();
  const post = mg();
  put(
    structure.CLASS.railing,
    rail,
    madeObject(structure.CLASS.railing, v, dress([0, 1, 0, 4, 0, ...floats(1, 1, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1), ...zeroes(72)], ["R-1"], 7, 0), [
      [0x12, structure.LINK.floor, [floor]],
      [0x11, structure.LINK.railingFirstNode, [nodes[0]!]],
      [0x01, structure.LINK.railingNodes, nodes.slice(1)],
      [0x01, STEP_LINK, [seg, railBar, post]],
    ]),
  );
  nodes.forEach((n, i) => put(structure.CLASS.railingNode, n, madeObject(structure.CLASS.railingNode, v, new Uint8Array(8), [[0x11, structure.LINK.nodeVertex, [vertices[i]!]], [0x12, structure.LINK.railingNodes, [rail]]])));
  // vertex 0 on the slab's edge (the outline's vertex 9 at +30), vertex 1 a plain point, vertex 2 at the wall's start
  put(structure.CLASS.attachedVertex, vertices[0]!, madeObject(structure.CLASS.attachedVertex, null, new Bw().zeros(10).guid(structure.SLAB_EDGE_HOST).zeros(4).u32(9).zeros(1).b, [[0x12, structure.HOST_LINK, [slab]]]));
  put(structure.CLASS.railingVertex, vertices[1]!, madeObject(structure.CLASS.railingVertex, null, new Bw().zeros(10).bytes(f64Bytes(rand() * 4)).bytes(f64Bytes(rand() * 4)).bytes(f64Bytes(0)).b));
  put(structure.CLASS.attachedVertex, vertices[2]!, madeObject(structure.CLASS.attachedVertex, null, new Bw().zeros(10).guid(structure.WALL_HOST).zeros(4).u32(0).u32(0).zeros(1).b, [[0x12, structure.HOST_LINK, [wall]]]));
  put(structure.CLASS.railingSegment, seg, madeObject(structure.CLASS.railingSegment, v, body(), [[0x01, STEP_LINK, [railBar]]]));
  put(structure.CLASS.rail, railBar, madeObject(structure.CLASS.rail, v, body()));
  put(structure.CLASS.railingPost, post, madeObject(structure.CLASS.railingPost, v, body()));
  // a junction of every kind, with its junction set, naming the elements of each kind it joins
  const set = mg();
  put(JUNCTION_CLASSES.junctionSet, set, madeObject(JUNCTION_CLASSES.junctionSet, v, body()));
  const element: Record<string, string> = { wall, slab, beamSegment: beamSeg, columnSegment: colSeg };
  for (const kind of Object.keys(JUNCTION_PAIRS) as JunctionKind[]) {
    const targets = JUNCTION_PAIRS[kind].map((k) => element[k]!);
    const links: MadeLink[] = [[0x12, JUNCTION_SET_LINK, [set]], [kind === "nWall" ? 0x02 : 0x01, JUNCTION_ELEMENT_LINK, targets]];
    put(JUNCTION_CLASSES[kind], mg(), madeObject(JUNCTION_CLASSES[kind], v, body(), links));
  }
  return out;
}

/** What the TypeScript decodes of a made-up project, counted under its layout. */
function coverRead(v: number, objects: ObjectsByClass): void {
  try {
    const s = readStructure(objects);
    cover(v, "beams", s.beams.length);
    cover(v, "columns", s.columns.length);
    cover(v, "curtainWalls", s.curtainWalls.length);
    cover(v, "stairs", s.stairs.length);
    cover(v, "stairsWithFlight", s.stairs.filter((x) => x.flight).length);
    cover(v, "stairsWithWalk", s.stairs.filter((x) => x.walk).length);
    cover(v, "railings", s.railings.length);
    cover(v, "railingsWithAttached", s.railings.filter((r) => (r.attached ?? []).some((a) => a !== null)).length);
  } catch {
    cover(v, "readStructureThrew");
  }
  try {
    const j = readJunctions(objects);
    cover(v, "junctions", j.junctions.length);
    cover(v, "junctionsFailed", Object.values(j.failed).reduce((a, b) => a + b, 0));
  } catch {
    cover(v, "readJunctionsThrew");
  }
}

/** One made-up project in one layout, compared whole: as made, and with each object cut short and with bytes changed. */
function sameLayout(v: number, rep: number): void {
  const label = `layout ${v} made-up ${rep}`;
  const objects = matrixProject(v, rep);
  sameWhole(label, objects);
  sameJunctions(label, objects);
  sameReaders(label, objects);
  sameWithFunctions(label, objects);
  coverRead(v, objects);
  for (const o of [...(objects.get(structure.CLASS.stair) ?? []), ...(objects.get(structure.CLASS.railing) ?? [])]) sameHelpers(label, o);
  for (const [cls, list] of objects) {
    list.forEach((o, index) => {
      const cut = o.data.subarray(0, Math.max(0, Math.floor(o.data.length * (0.25 + 0.5 * rand()))));
      const flipped = o.data.slice();
      for (let k = 0; k < 3 && flipped.length; k++) flipped[int(flipped.length)] ^= 0x5a;
      for (const [what, data] of [["cut", cut], ["flipped", flipped]] as const) {
        const changed = withObject(objects, cls, index, { guid: o.guid, data });
        sameWhole(`${label} ${cls} ${index} ${what}`, changed);
        sameJunctions(`${label} ${cls} ${index} ${what}`, changed);
        sameHelpers(`${label} ${cls} ${index} ${what}`, { guid: o.guid, data });
      }
    });
  }
}
for (const v of [21, 25, 27, 28, 29]) for (let rep = 0; rep < 4; rep++) sameLayout(v, rep);
check(Object.keys(matrixCoverage).length === 5, `made-up projects in all five layouts (21, 25, 27, 28, 29): ${Object.keys(matrixCoverage).join(", ")}`);
console.log(`  layouts (made-up, what the TypeScript decodes): ${JSON.stringify(matrixCoverage)}`);

sameMadeUp("seeded", Number(process.env.ARCHICAD_MADE_UP ?? 300));
sameHandMade("seeded", Number(process.env.ARCHICAD_MADE_UP ?? 300) / 4);
check(compared > 0, `compared ${compared} reads of ${projects.length} projects, with ${curtainWallsCompared} curtain walls among the TypeScript results`);
check(firstDiff === "", firstDiff || "module and TypeScript give the same beams, columns and curtain walls");
check(wholeCompared > 0 && junctionsCompared > 0 && probesCompared > 0, `compared ${wholeCompared} readStructure, ${junctionsCompared} readJunctions (${junctionsRead} junctions read) and ${probesCompared} helper probes`);
check(handedOver === 0, `handed to the TypeScript: ${handedOver}`);
console.log(`  coverage (as read and as cut or flipped): ${JSON.stringify(coverage)}`);

if (busiest.members > 0) {
  const { objects, path } = busiest;
  const inputs = objectsFor(objects, wanted);
  const ms = (f: () => unknown): number => {
    const t0 = performance.now();
    f();
    return performance.now() - t0;
  };
  const runs = 20;
  const best = (f: () => unknown): number => Math.min(...Array.from({ length: 3 }, () => ms(() => { for (let k = 0; k < runs; k++) f(); }))) / runs;
  const tsMs = best(() => readStructure(objects));
  const rustMs = best(() => wasm.strict(180, inputs));
  const tsWhole = best(() => readStructure(objects));
  const rustWhole = best(() => wasm.strict(50, objectsFor(objects, new Set(STRUCTURE_CLASSES))));
  const tsJ = best(() => readJunctions(objects));
  const rustJ = best(() => wasm.strict(51, objectsFor(objects, JUNCTION_WANTED)));
  console.log(`time on ${path.split("/").pop()}: readStructure op 50 ${tsWhole.toFixed(2)} ms TypeScript, ${rustWhole.toFixed(2)} ms module; readJunctions op 51 ${tsJ.toFixed(2)} ms TypeScript, ${rustJ.toFixed(2)} ms module, each warm`);
  console.log(`time on the project with the most beams and columns (${busiest.members} of them, ${path.split("/").pop()}): readStructure (the whole, all classes) ${tsMs.toFixed(2)} ms, module (beams and columns) ${rustMs.toFixed(2)} ms, each warm`);
}

if (largest.path) {
  // the largest public project, read once (readStructure op 50 and readJunctions op 51, each warm, the best of three)
  const big = objectsInFile(readFileSync(largest.path), wanted);
  const runsBig = 20;
  const bestOf = (f: () => unknown): number => Math.min(...Array.from({ length: 3 }, () => { const t0 = performance.now(); for (let k = 0; k < runsBig; k++) f(); return (performance.now() - t0) / runsBig; }));
  const name = largest.path.split("/").pop();
  const tsBig = bestOf(() => readStructure(big));
  const rustBig = bestOf(() => wasm.strict(50, objectsFor(big, new Set(STRUCTURE_CLASSES))));
  const tsJBig = bestOf(() => readJunctions(big));
  const rustJBig = bestOf(() => wasm.strict(51, objectsFor(big, JUNCTION_WANTED)));
  console.log(`time on the largest public project, ${name} (${(largest.size / 1048576).toFixed(1)} MB): readStructure op 50 ${tsBig.toFixed(2)} ms TypeScript, ${rustBig.toFixed(2)} ms module; readJunctions op 51 ${tsJBig.toFixed(2)} ms TypeScript, ${rustJBig.toFixed(2)} ms module (${runsBig} runs each, best of three)`);
}

console.log(failures === 0 ? "archicadStructureWasm: all checks pass" : `archicadStructureWasm: ${failures} failed`);
if (failures) process.exitCode = 1;
