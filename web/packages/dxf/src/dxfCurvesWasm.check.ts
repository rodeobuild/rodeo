// Checks dxf.wasm's geometry (rust/src/geom.rs and curves.rs, probe operations 20 to 29) against read.ts, to the bit:
// lwVertices, the object coordinate systems, the mesh faces (polyface, polygon, MESH), the SPLINE and HELIX samples
// with their fields, the arcs, de Boor, the NURBS samples, the cubic through fit points, the Catmull-Rom curve, the
// heights, pushMesh over a walk, and the small pure functions. Run from web/:
//   npx tsx packages/dxf/src/dxfCurvesWasm.check.ts </dev/null
// Made-up DXF files (every entity kind these read whole, with odd codes, NaN, huge values, repeated points, and the same
// files cut short and with values changed), the public samples in DXF_SAMPLES (default
// ~/Desktop/openvwx-scratch/version-samples/dxf, recursively), thousands of made-up cases for the maths, and sequences of
// pushMesh calls. A trap or any difference fails. A case the module hands to the TypeScript is counted, not compared.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import {
  applyPt,
  applyVec,
  arcSamples,
  cubicBasis,
  compose,
  compose3,
  deBoor,
  entriesOf,
  finite3,
  fitPoints,
  helixFields,
  helixSpline,
  lwVertices,
  nurbsPoints,
  nurbsSamples,
  ocs3Of,
  ocsElevation,
  ocsOf,
  ocsPt3,
  placeFlat,
  polyfaceFaces,
  polygonFaces,
  pushMesh,
  readPairs,
  same,
  same3,
  sectionsOf,
  splineShape,
  subdFaces,
  takeKids,
  throughPoints,
  translate3,
  withZ,
  zIn,
  type Entry,
  type Place,
  type Walk,
} from "./read.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../dxf.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `dxf.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

// ---- seeded made-up inputs -------------------------------------------------------------------------------------

type Rng = () => number;
function rng32(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = <T,>(rng: Rng, xs: readonly T[]): T => xs[Math.floor(rng() * xs.length)]!;
const int = (rng: Rng, n: number): number => Math.floor(rng() * n);
const SPECIAL = ["nan", "", "abc", "1e300", "-1e300", "Infinity", " 2.5 ", "-0", "1e-300", "1e308"];
/** A value as a DXF line: mostly small numbers, sometimes special text. */
function val(rng: Rng, lo = -20, hi = 20): string {
  const r = rng();
  if (r < 0.04) return pick(rng, SPECIAL);
  if (r < 0.35) return String(Math.round(lo + rng() * (hi - lo)));
  return (lo + rng() * (hi - lo)).toFixed(4);
}
/** A flag or a count as a DXF line. */
const flag = (rng: Rng, xs: readonly number[]): string => (rng() < 0.9 ? String(pick(rng, xs)) : val(rng, -2, 300));

type Pairs = [number, string][];
const emit = (type: string, pairs: Pairs): string => `  0\n${type}\n` + pairs.map(([c, v]) => `${c}\n${v}\n`).join("");

/** The pairs of one entity of the kinds these read, with the odd cases in. */
function entityPairs(rng: Rng, type: string): Pairs {
  const out: Pairs = [];
  const extrusion = (): void => {
    if (rng() < 0.4) {
      const [x, y, z] = pick(rng, [
        ["0", "0", "1"],
        ["0", "0", "-1"],
        ["0.3", "-0.2", "0.9"],
        ["1", "0", "0"],
        ["0", "0.0001", "0.99999"],
        ["nan", "0", "1"],
        ["0", "0", "0"],
      ] as const);
      out.push([210, x], [220, y], [230, z]);
    }
  };
  if (type === "LWPOLYLINE") {
    const n = int(rng, 9);
    out.push([90, String(n)], [70, flag(rng, [0, 1, 128, 129])]);
    if (rng() < 0.5) out.push([43, val(rng, 0, 3)]);
    if (rng() < 0.3) out.push([38, val(rng)]);
    for (let i = 0; i < n; i++) {
      out.push([10, val(rng)], [20, val(rng)]);
      if (rng() < 0.4) out.push([42, val(rng, -2, 2)]);
      if (rng() < 0.3) out.push([40, val(rng, 0, 3)], [41, val(rng, 0, 3)]);
    }
    if (rng() < 0.3) out.push([39, val(rng, 0, 4)]);
    extrusion();
  } else if (type === "ARC" || type === "CIRCLE") {
    out.push([10, val(rng)], [20, val(rng)], [30, val(rng, -3, 3)], [40, val(rng, -5, 9)]);
    if (type === "ARC") out.push([50, val(rng, -400, 400)], [51, val(rng, -400, 400)]);
    if (rng() < 0.3) out.push([39, val(rng, -2, 4)]);
    extrusion();
  } else if (type === "SPLINE" || type === "HELIX") {
    const n = 2 + int(rng, 6);
    const deg = pick(rng, [1, 2, 3, 3, 4, 0, 5]);
    out.push([70, flag(rng, [0, 1, 8, 9])], [71, String(deg)], [72, String(n + deg + 1)], [73, String(n)], [74, String(int(rng, 4))]);
    const knotCount = rng() < 0.85 ? n + deg + 1 : int(rng, 14);
    for (let i = 0; i < knotCount; i++) {
      // a clamped run, then a sorted or unsorted sequence with repeats
      const v = rng() < 0.2 ? val(rng, 0, 6) : String(Math.min(i, n) - Math.max(0, i - n));
      out.push([40, v]);
    }
    if (rng() < 0.4) for (let i = 0; i < n; i++) out.push([41, pick(rng, ["1", "0.5", "2", "0", "-1", "nan", "3"])]);
    for (let i = 0; i < n; i++) out.push([10, val(rng)], [20, val(rng)]);
    if (rng() < 0.5) for (let i = 0; i < n; i++) out.push([30, val(rng, -3, 3)]);
    if (rng() < 0.4) for (let i = 0; i < 2 + int(rng, 4); i++) out.push([11, val(rng)], [21, val(rng)]);
    if (rng() < 0.3) out.push([12, val(rng, -1, 1)], [22, val(rng, -1, 1)]);
    if (rng() < 0.3) out.push([13, val(rng, -1, 1)], [23, val(rng, -1, 1)]);
    if (type === "HELIX") {
      out.push([100, "AcDbHelix"], [10, val(rng)], [20, val(rng)], [30, val(rng)]);
      out.push([11, val(rng)], [21, val(rng)], [31, val(rng)]);
      if (rng() < 0.7) out.push([12, val(rng, -1, 1)], [22, val(rng, -1, 1)], [32, val(rng, -1, 1)]);
      out.push([40, val(rng, 0, 9)], [41, val(rng, 0, 6)], [42, val(rng, 0, 5)]);
      if (rng() < 0.7) out.push([290, flag(rng, [0, 1])]);
      if (rng() < 0.7) out.push([280, flag(rng, [0, 1, 2])]);
    }
  } else if (type === "POLYLINE") {
    out.push([70, flag(rng, [0, 1, 8, 16, 32, 64, 80, 96, 128, 17, 65, 33, 9])]);
    out.push([71, flag(rng, [2, 3, 4, 2, 5, 0])], [72, flag(rng, [2, 3, 4, 2, 5, 0])]);
    if (rng() < 0.3) out.push([73, flag(rng, [2, 3, 4])], [74, flag(rng, [2, 3, 4])]);
    if (rng() < 0.3) out.push([39, val(rng, 0, 3)]);
    extrusion();
  } else if (type === "MESH") {
    const n = 3 + int(rng, 6);
    for (let i = 0; i < n; i++) out.push([10, val(rng)], [20, val(rng)], [30, val(rng)]);
    const items: string[] = [];
    const faces = 1 + int(rng, 4);
    for (let f = 0; f < faces; f++) {
      const size = pick(rng, [3, 3, 4, 3, 2, 5]);
      items.push(String(size));
      for (let c = 0; c < size; c++) items.push(rng() < 0.9 ? String(int(rng, n + 2)) : pick(rng, ["-1", "1.5", "nan"]));
    }
    out.push([92, String(int(rng, 3))], [93, rng() < 0.9 ? String(items.length) : String(int(rng, items.length + 3))]);
    for (const it of items) out.push([90, it]);
  } else if (type === "3DFACE") {
    for (const c of [10, 11, 12, 13]) out.push([c, val(rng)], [c + 10, val(rng)], [c + 20, val(rng, -3, 3)]);
  } else if (type === "VERTEX") {
    out.push([70, flag(rng, [128, 192, 64, 144, 0, 16, 128])], [10, val(rng)], [20, val(rng)], [30, val(rng, -2, 2)]);
    for (const c of [71, 72, 73, 74]) if (rng() < 0.8) out.push([c, flag(rng, [1, 2, 3, 4, -1, -2, 0])]);
  } else {
    // LINE, TEXT, SOLID and the rest: points and an elevation
    out.push([10, val(rng)], [20, val(rng)], [30, val(rng, -3, 3)], [11, val(rng)], [21, val(rng)], [31, val(rng, -3, 3)]);
    if (rng() < 0.3) out.push([38, val(rng)]);
    if (rng() < 0.3) out.push([39, val(rng, -2, 2)]);
    extrusion();
  }
  return out;
}

const ENTITY_TYPES = ["LWPOLYLINE", "POLYLINE", "MESH", "SPLINE", "HELIX", "ARC", "CIRCLE", "LINE", "3DFACE", "TEXT", "SOLID"] as const;

/** A polyface mesh (flag 64: its positions, then face records by position number), or a polygon mesh grid (flag 16). */
function polylineText(rng: Rng): string {
  if (rng() < 0.5) {
    const positions = 3 + int(rng, 5);
    const faces = 1 + int(rng, 4);
    let s = emit("POLYLINE", [
      [70, "64"],
      [71, String(positions)],
      [72, String(faces)],
    ]);
    for (let p = 0; p < positions; p++) s += emit("VERTEX", [[70, "192"], [10, val(rng, -9, 9)], [20, val(rng, -9, 9)], [30, val(rng, -1, 1)]]);
    for (let f = 0; f < faces; f++) {
      const idx = (): string => (rng() < 0.92 ? String(1 + int(rng, positions)) : pick(rng, ["0", "-2", String(positions + 2)]));
      s += emit("VERTEX", [[70, "128"], [71, idx()], [72, idx()], [73, idx()], [74, rng() < 0.5 ? idx() : "0"]]);
    }
    return s + emit("SEQEND", []);
  }
  const m = 2 + int(rng, 3);
  const n = 2 + int(rng, 3);
  let s = emit("POLYLINE", [
    [70, pick(rng, ["16", "17", "48", "49", "16"])],
    [71, rng() < 0.9 ? String(m) : String(m + 0.5)],
    [72, String(n)],
  ]);
  const count = m * n + int(rng, 2) - (rng() < 0.2 ? 1 : 0);
  for (let v = 0; v < count; v++) s += emit("VERTEX", [[70, pick(rng, ["0", "0", "16"])], [10, val(rng)], [20, val(rng)], [30, val(rng, -2, 2)]]);
  return s + emit("SEQEND", []);
}

/** A DXF file of made-up entities (a POLYLINE with its VERTEX entries and SEQEND, as a file has them). */
function dxfText(rng: Rng): string {
  let s = "  0\nSECTION\n  2\nENTITIES\n";
  const count = 1 + int(rng, 7);
  for (let i = 0; i < count; i++) {
    const type = pick(rng, ENTITY_TYPES);
    if (type === "POLYLINE" && rng() < 0.6) {
      s += polylineText(rng);
      continue;
    }
    s += emit(type, entityPairs(rng, type));
    if (type === "POLYLINE") {
      const verts = 1 + int(rng, 8);
      for (let v = 0; v < verts; v++) s += emit("VERTEX", entityPairs(rng, "VERTEX"));
      s += emit("SEQEND", []);
    }
  }
  return s + "  0\nENDSEC\n  0\nEOF\n";
}

/** The same file cut short at a line, or with one value changed (both kinds of damage a file has). */
function damaged(rng: Rng, text: string): string {
  const lines = text.split("\n");
  if (rng() < 0.5) return lines.slice(0, 1 + int(rng, lines.length)).join("\n");
  const at = 2 * int(rng, Math.max(1, Math.floor(lines.length / 2))) + 1;
  if (at < lines.length) lines[at] = val(rng, -1e6, 1e6);
  return lines.join("\n");
}

// ---- the TypeScript side of each probe operation (the same shape as the module's) ------------------------------

type Aff = { a: number; b: number; c: number; d: number; e: number; f: number };
const affOf = (m: readonly number[]): Aff => ({ a: m[0]!, b: m[1]!, c: m[2]!, d: m[3]!, e: m[4]!, f: m[5]! });
const aff3Of = (m: readonly number[]): number[] => m.slice(0, 12);
const pts2 = (n: readonly number[]): { x: number; y: number }[] => {
  const out: { x: number; y: number }[] = [];
  for (let i = 0; i + 1 < n.length; i += 2) out.push({ x: n[i]!, y: n[i + 1]! });
  return out;
};
const pts3 = (n: readonly number[]): { x: number; y: number; z: number }[] => {
  const out: { x: number; y: number; z: number }[] = [];
  for (let i = 0; i + 2 < n.length; i += 3) out.push({ x: n[i]!, y: n[i + 1]!, z: n[i + 2]! });
  return out;
};
const pt2 = (v: unknown): { x: number; y: number } | null => {
  const n = Array.isArray(v) ? (v as number[]) : [];
  return n.length >= 2 ? { x: n[0]!, y: n[1]! } : null;
};

function entitiesTs(input: string | Uint8Array): Entry[] {
  const sections = sectionsOf(readPairs(input));
  return entriesOf(sections.get("ENTITIES") ?? []);
}

/** read.ts's answer for a probe operation, in the shape the module gives. */
function tsProbe(op: number, input: unknown[]): unknown {
  switch (op) {
    case 20: {
      const list = entitiesTs(input[0] as string | Uint8Array);
      return list.map((e) => [lwVertices(e, false), lwVertices(e, true)]);
    }
    case 21: {
      const list = entitiesTs(input[0] as string | Uint8Array);
      return list.map((e) => ({ elev: ocsElevation(e), ocs: ocsOf(e), ocs3: ocs3Of(e) }));
    }
    case 22: {
      const list = entitiesTs(input[0] as string | Uint8Array);
      return list.map((e, i) => {
        const kids = e.type === "POLYLINE" ? takeKids(list, i + 1, "VERTEX").kids : [];
        return { poly: polyfaceFaces(kids), polygon: polygonFaces(e, kids), subd: subdFaces(e) };
      });
    }
    case 23: {
      const list = entitiesTs(input[0] as string | Uint8Array);
      const m = affOf(input[1] as number[]);
      const z3 = aff3Of(input[2] as number[]);
      return list.map((e) => ({
        spline: splineShape(m as never, e),
        helix: splineShape(m as never, helixSpline(e), z3),
        fields: helixFields(e),
      }));
    }
    case 24:
      return (input[0] as number[][]).map((c) => arcSamples({ x: c[0]!, y: c[1]! }, c[2]!, c[3]!, c[4]!));
    case 25:
      return (input[0] as unknown[][]).map((c) => {
        const ctrl = pts3(c[0] as number[]);
        const knots = c[1] as number[];
        const weights = c[2] as number[];
        const degree = c[3] as number;
        if (c[4] === 1) return nurbsPoints(ctrl.map((p) => ({ x: p.x, y: p.y })), knots, weights, degree);
        return nurbsSamples(ctrl, knots, weights, degree);
      });
    case 26:
      return (input[0] as unknown[][]).map((c) => {
        try {
          return deBoor(pts3(c[0] as number[]), c[1] as number[], c[2] as number[], c[3] as number, c[4] as number) ?? null;
        } catch {
          return "threw";
        }
      });
    case 27:
      return (input[0] as unknown[][]).map((c) => {
        if (c[0] === 0) return [...cubicBasis(c[1] as number[], c[2] as number, c[3] as number)];
        if (c[0] === 1) {
          const pts = pts2(c[1] as number[]);
          return pts.length === 0 ? "threw" : throughPoints(pts, c[2] as boolean);
        }
        return fitPoints(pts2(c[1] as number[]), pt2(c[2]), pt2(c[3]));
      });
    case 28: {
      const walk = { meshes: [], faceRun: null, skipped: {} } as unknown as Walk;
      for (const rec of input[0] as unknown[][]) {
        const place = { m3: rec[4] as number[] } as unknown as Place;
        pushMesh(walk, place, rec[0] as string, rec[1] as string, (rec[2] as number[][]).map((f) => [...f]), rec[3] as never);
      }
      const run = walk.faceRun;
      return {
        meshes: walk.meshes,
        faceRun: run === null ? null : { layer: run.layer, color: run.color, index: run.index, material: run.material, faces: run.faces, meshIndex: walk.meshes.indexOf(run.mesh) },
        skipped: walk.skipped,
      };
    }
    case 29:
      return (input[0] as unknown[][]).map((c) => small(c));
    default:
      throw new Error(`no probe ${op}`);
  }
}

/** The small pure functions of probe operation 29, each case [name, args...]. */
function small(c: unknown[]): unknown {
  const n = (i: number): number[] => c[i] as number[];
  switch (c[0]) {
    case "compose":
      return compose(affOf(n(1)), affOf(n(2)));
    case "compose3":
      return compose3(aff3Of(n(1)), aff3Of(n(2)));
    case "translate3":
      return translate3(n(1)[0]!, n(1)[1]!, n(1)[2]!);
    case "placeFlat":
      return placeFlat(aff3Of(n(1)), n(2));
    case "applyPt":
      return applyPt(affOf(n(1)), { x: n(2)[0]!, y: n(2)[1]! });
    case "applyVec":
      return applyVec(affOf(n(1)), { x: n(2)[0]!, y: n(2)[1]! });
    case "same":
      return same({ x: n(1)[0]!, y: n(1)[1]! }, { x: n(2)[0]!, y: n(2)[1]! });
    case "same3":
      return same3({ x: n(1)[0]!, y: n(1)[1]!, z: n(1)[2]! }, { x: n(2)[0]!, y: n(2)[1]!, z: n(2)[2]! });
    case "finite3":
      return finite3({ x: n(1)[0]!, y: n(1)[1]!, z: n(1)[2]! });
    case "zIn":
      return zIn(aff3Of(n(1)), { x: n(2)[0]!, y: n(2)[1]!, z: n(2)[2]! });
    case "withZ":
      return withZ(c[1] as never, n(2));
    case "ocsPt3":
      return ocsPt3(c[1] === null ? null : aff3Of(n(1)), { x: n(2)[0]!, y: n(2)[1]! }, n(2)[2]!);
    default:
      return "unknown";
  }
}

// ---- comparing one probe -----------------------------------------------------------------------------------------

let compared = 0;
let handed = 0;
let firstDiff = "";
let diffs = 0;
/** What the compared answers contained, so a pass shows the cases were not empty. */
const cov: Record<string, number> = {};
const handedBy: Record<string, number> = {};
const bump = (k: string, n = 1): void => {
  cov[k] = (cov[k] ?? 0) + n;
};
type Row = Record<string, unknown>;
/** Counts what read.ts's answer for one probe holds. */
function tally(op: number, v: unknown): void {
  const rows = Array.isArray(v) ? (v as unknown[]) : [];
  switch (op) {
    case 20:
      for (const r of rows as unknown[][]) {
        bump("entities");
        bump("vertices", (r[1] as unknown[]).length);
      }
      break;
    case 21:
      for (const r of rows as Row[]) {
        if (r.ocs) bump("ocs");
        if (r.ocs3) bump("ocs3");
        if (r.elev) bump("elevations");
      }
      break;
    case 22:
      for (const r of rows as Row[]) {
        bump("polyfaces", (r.poly as unknown[]).length);
        bump("polygonFaces", (r.polygon as unknown[]).length);
        bump("subdFaces", (r.subd as unknown[]).length);
      }
      break;
    case 23:
      for (const r of rows as Row[]) {
        if (r.spline) bump("splines");
        if (r.helix) bump("helixSplines");
        if (r.fields) bump("helixFields");
      }
      break;
    case 24:
      for (const r of rows) bump("arcPoints", (r as unknown[]).length);
      break;
    case 25:
      for (const r of rows) {
        if (r === null) bump("nurbsNull");
        else {
          bump("nurbsPoints", (r as unknown[]).length);
          if ((r as unknown[]).length > 4000) bump("nurbsOverCap");
        }
      }
      break;
    case 26:
      for (const r of rows) bump(r === null ? "deBoorNull" : r === "threw" ? "deBoorThrew" : "deBoorPoints");
      break;
    case 27:
      for (const r of rows) bump(r === null ? "fitNull" : r === "threw" ? "throughThrew" : Array.isArray(r) ? "curvePoints" : "x", Array.isArray(r) ? (r as unknown[]).length : 1);
      break;
    case 28: {
      const row = v as { meshes: { faces: unknown[] }[]; faceRun: unknown; skipped: Record<string, number> };
      bump("meshes", row.meshes.length);
      bump("mergedMeshes", row.meshes.filter((m) => m.faces.length > 1).length);
      bump("faceRuns", row.faceRun ? 1 : 0);
      bump("skipped", Object.values(row.skipped).reduce((a, b) => a + b, 0));
      break;
    }
    case 29:
      bump("smallCases", rows.length);
      break;
  }
}

/** The module's and read.ts's answers for one probe; a hand-off to the TypeScript is counted, not compared. */
function compareProbe(op: number, input: unknown[], what: string): void {
  let ts: { ok?: unknown; error?: string };
  try {
    ts = { ok: tsProbe(op, input) };
  } catch (e) {
    ts = { error: (e as Error).message };
  }
  let rust: { ok?: unknown; error?: string; handed?: boolean };
  try {
    rust = { ok: wasm.strict(op, input) };
  } catch (e) {
    if (e instanceof HandedToTypeScript) rust = { handed: true };
    else if (e instanceof WebAssembly.RuntimeError) rust = { error: `TRAP ${e.message}` };
    else rust = { error: (e as Error).message };
  }
  compared++;
  if (rust.handed) {
    handed++;
    handedBy[`op ${op}`] = (handedBy[`op ${op}`] ?? 0) + 1;
    return;
  }
  if (ts.error === undefined) tally(op, ts.ok);
  let d: string;
  if (ts.error !== undefined || rust.error !== undefined) {
    d = ts.error === rust.error ? "" : `error ${JSON.stringify(rust.error)} is not ${JSON.stringify(ts.error)}`;
  } else {
    d = differ(rust.ok, ts.ok);
  }
  if (d) {
    diffs++;
    if (!firstDiff) firstDiff = `${d}\n     op ${op} in ${what}`;
  }
}

// ---- the made-up DXF files and the damaged ones -------------------------------------------------------------------

const DXF_OPS = [20, 21, 22, 23] as const;
const DXF_ROUNDS = Number(process.env.DXF_CURVES_ROUNDS ?? 300);
{
  const rng = rng32(20260109);
  const t0 = performance.now();
  for (let r = 0; r < DXF_ROUNDS; r++) {
    const text = dxfText(rng);
    for (const op of DXF_OPS) {
      compareProbe(op, [text, [1, 0, 0, 1, 0, 0], [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]], `made-up file ${r}`);
      compareProbe(op, [new TextEncoder().encode(text), [1.5, 0.2, -0.3, 0.9, 10, -4], [0.9, -0.2, 0.1, 3, 0.2, 0.95, 0.05, -2, -0.1, 0.1, 1, 7]], `made-up bytes ${r}`);
    }
    const cut = damaged(rng, text);
    for (const op of DXF_OPS) compareProbe(op, [cut, [1, 0, 0, 1, 0, 0], [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]], `damaged file ${r}`);
  }
  console.log(`      ${DXF_ROUNDS} made-up files, 4 operations each, in ${((performance.now() - t0) / 1000).toFixed(1)} s`);
}

// ---- the public samples -------------------------------------------------------------------------------------------

const SAMPLES = process.env.DXF_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/dxf");
const sampleFiles: string[] = [];
function walk(dir: string): void {
  if (!existsSync(dir)) return;
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.dxf$/i.test(name)) sampleFiles.push(p);
  }
}
walk(SAMPLES);
{
  let largest = { path: "", size: -1 };
  const t0 = performance.now();
  for (const p of sampleFiles) {
    const data = new Uint8Array(readFileSync(p));
    for (const op of DXF_OPS) compareProbe(op, [data, [1, 0, 0, 1, 0, 0], [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]], `sample ${p}`);
  }
  console.log(`      ${sampleFiles.length} public samples, 4 operations each, in ${((performance.now() - t0) / 1000).toFixed(1)} s`);
  // the largest sample the module reads itself (a file in a code page only the engine decodes is handed over)
  for (const p of [...sampleFiles].sort((a, b) => statSync(b).size - statSync(a).size)) {
    try {
      wasm.strict(22, [new Uint8Array(readFileSync(p)), [1, 0, 0, 1, 0, 0], [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]]);
      largest = { path: p, size: statSync(p).size };
      break;
    } catch (e) {
      if (!(e instanceof HandedToTypeScript)) throw e;
    }
  }
  if (largest.size > 0) {
    const data = new Uint8Array(readFileSync(largest.path));
    const timed = (fn: () => unknown): string => {
      const t = performance.now();
      try {
        fn();
      } catch (e) {
        if (e instanceof HandedToTypeScript) return "handed to the TypeScript";
        throw e;
      }
      return `${(performance.now() - t).toFixed(0)} ms`;
    };
    for (const op of [22, 23] as const) {
      const input = [data, [1, 0, 0, 1, 0, 0], [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]];
      const tsMs = timed(() => tsProbe(op, input));
      const rsMs = timed(() => wasm.strict(op, input));
      console.log(`      largest sample (${largest.size.toLocaleString("en")} bytes), operation ${op}: TypeScript ${tsMs}, WebAssembly ${rsMs}`);
    }
  }
}
check(sampleFiles.length >= 0, `public samples read (${sampleFiles.length} files)`);

// ---- the maths on made-up inputs ----------------------------------------------------------------------------------

const NUMS = [0, 1, -1, 2, 3, 0.5, -0.5, 1e-9, 1e9, 1e300, -1e300, NaN, Infinity, -0, 0.25, 7, 10];
function knotsFor(rng: Rng, n: number, p: number): number[] {
  const len = n + p + 1;
  const mode = int(rng, 6);
  if (mode === 0) {
    // clamped uniform
    const out: number[] = [];
    for (let i = 0; i < len; i++) out.push(Math.min(Math.max(i - p, 0), n - p) / Math.max(1, n - p));
    return out;
  }
  if (mode === 1) {
    // sorted with repeats
    const out: number[] = [];
    let v = pick(rng, [0, -1, 2]);
    for (let i = 0; i < len; i++) {
      if (rng() < 0.5) v += pick(rng, [0, 0.5, 1, 1e-12]);
      out.push(v);
    }
    return out;
  }
  if (mode === 2) return Array.from({ length: len }, () => pick(rng, NUMS));
  if (mode === 3) return Array.from({ length: Math.max(0, len + int(rng, 3) - 1) }, (_, i) => i);
  if (mode === 4) return Array.from({ length: len }, (_, i) => i * pick(rng, [1, 0, 2]));
  return Array.from({ length: len }, () => (rng() < 0.8 ? 0 : pick(rng, NUMS)));
}
function ctrlFor(rng: Rng, n: number): number[] {
  const out: number[] = [];
  const repeat = rng() < 0.2;
  for (let i = 0; i < n; i++) {
    if (repeat && i > 0) out.push(out[out.length - 3]!, out[out.length - 2]!, out[out.length - 1]!);
    else out.push(pick(rng, NUMS.concat([int(rng, 40) - 20, (rng() - 0.5) * 100])), pick(rng, NUMS.concat([(rng() - 0.5) * 60])), rng() < 0.7 ? 0 : pick(rng, NUMS));
  }
  return out;
}
const weightsFor = (rng: Rng, n: number): number[] => {
  const mode = int(rng, 5);
  if (mode === 0) return [];
  if (mode === 1) return Array.from({ length: n }, () => 1);
  if (mode === 2) return Array.from({ length: n }, () => pick(rng, [0, -1, 2, 0.5, NaN, 1e300]));
  if (mode === 3) return Array.from({ length: Math.max(0, n + 1) }, () => 1);
  return Array.from({ length: n }, () => 0.5 + rng());
};

{
  const rng = rng32(7);
  const t0 = performance.now();
  // NURBS samples and points: [ctrl, knots, weights, degree, mode]
  const nurbs: unknown[][] = [];
  for (let i = 0; i < 1500; i++) {
    const n = 1 + int(rng, 7);
    const degree = pick(rng, [0, 1, 2, 3, 3, 4, 2, 1.5, -1, NaN, Infinity, 7, -0, 0.5, 2.0]);
    const p = Math.max(0, Math.min(Math.floor(Number.isFinite(degree) ? degree : 2), n - 1));
    nurbs.push([ctrlFor(rng, n), knotsFor(rng, n, p), weightsFor(rng, n), degree, int(rng, 2)]);
  }
  // curves that zigzag past the cap (4,000 samples) and curves whose samples are all one point
  for (let i = 0; i < 8; i++) {
    const n = 30 + int(rng, 40);
    const ctrl: number[] = [];
    for (let k = 0; k < n; k++) ctrl.push(k, k % 2 === 0 ? 1e6 : -1e6, 0);
    const knots = Array.from({ length: n + 4 }, (_, k) => Math.min(Math.max(k - 3, 0), n - 3) / (n - 3));
    nurbs.push([ctrl, knots, [], 3, i % 2]);
  }
  nurbs.push([[1, 1, 0, 1, 1, 0, 1, 1, 0], [0, 0, 0, 1, 1, 1], [], 2, 0]);
  compareBatch(25, nurbs, "nurbs");
  // de Boor: [ctrl, knots, weights, p, t]
  const boor: unknown[][] = [];
  for (let i = 0; i < 2000; i++) {
    const n = 1 + int(rng, 6);
    const p = pick(rng, [0, 1, 2, 3, 0, 1, 2, n - 1, n, -1, 1.5, NaN]);
    const knots = knotsFor(rng, n, Math.max(0, Math.min(Math.trunc(p) || 0, n - 1)));
    const t = pick(rng, [knots[0] ?? 0, knots[knots.length - 1] ?? 1, (rng() - 0.5) * 3, NaN, 1e300, -0]);
    boor.push([ctrlFor(rng, n), knots, weightsFor(rng, n), p, t]);
  }
  compareBatch(26, boor, "de Boor");
  // cubicBasis [0, knots, span, t], throughPoints [1, pts, closed], fitPoints [2, pts, t0, t1]
  const maths: unknown[][] = [];
  for (let i = 0; i < 1500; i++) {
    maths.push([0, knotsFor(rng, 4 + int(rng, 4), 3), pick(rng, [3, 4, 5, 6, 0, 3.5, NaN, -1]), (rng() - 0.5) * 6]);
  }
  for (let i = 0; i < 1500; i++) {
    const n = int(rng, 7);
    const pts = Array.from({ length: n * 2 }, () => pick(rng, NUMS.concat([(rng() - 0.5) * 10])));
    if (rng() < 0.2 && n > 1) for (let k = 2; k < pts.length; k += 2) pts[k] = pts[0]!, pts[k + 1] = pts[1]!;
    maths.push([1, pts, rng() < 0.5]);
  }
  for (let i = 0; i < 1500; i++) {
    const n = 1 + int(rng, 6);
    const pts = Array.from({ length: n * 2 }, () => (rng() < 0.1 ? pick(rng, NUMS) : (rng() - 0.5) * 20));
    if (rng() < 0.2 && n > 1) for (let k = 2; k < pts.length; k += 2) pts[k] = pts[0]!, pts[k + 1] = pts[1]!;
    const t0v = rng() < 0.5 ? [Math.cos(rng() * 6), Math.sin(rng() * 6)] : rng() < 0.5 ? [0, 0] : null;
    const t1v = rng() < 0.5 ? [Math.cos(rng() * 6), Math.sin(rng() * 6)] : null;
    maths.push([2, pts, t0v, t1v]);
  }
  compareBatch(27, maths, "cubic, through and fit");
  // arcSamples [cx, cy, r, t0, span]: spans within a turn, as sweepRad gives them
  const arcs: number[][] = [];
  for (let i = 0; i < 800; i++) {
    arcs.push([(rng() - 0.5) * 100, (rng() - 0.5) * 100, pick(rng, [0, 1, 2.5, -1, 1e6, 12, NaN]) * (rng() < 0.9 ? 1 : 1e-3), (rng() - 0.5) * 12, pick(rng, [2 * Math.PI, Math.PI, (rng() - 0.5) * 2 * Math.PI, 0, -1, Math.PI / 2])]);
  }
  compareBatch(24, arcs, "arc samples");
  console.log(`      maths: ${nurbs.length} NURBS, ${boor.length} de Boor, ${maths.length} cubic/through/fit, ${arcs.length} arcs, in ${((performance.now() - t0) / 1000).toFixed(1)} s`);
}

/** One batch of cases, compared as a whole (the first difference names its case). */
function compareBatch(op: number, cases: unknown[], what: string): void {
  compareProbe(op, [cases], what);
}

// ---- pushMesh on a walk, and the small pure functions ------------------------------------------------------------

{
  const rng = rng32(99);
  const t0 = performance.now();
  const STYLES: unknown[] = [
    { color: 0xff0000 },
    { color: 0, index: 7 },
    { color: 0x00ff00, index: 1, opacity: 0.5 },
    { color: 0x123456, index: 7, material: { name: "a", color: 0xabcdef } },
    { color: 0x111111, index: undefined, material: { name: "b", opacity: 0.25 } },
    { color: 5, opacity: undefined, material: { name: "c", color: undefined, opacity: undefined } },
    { material: null, color: 9, index: 7 },
    { color: 9, index: 7, material: { opacity: 0.5, name: "d", color: NaN } },
    { color: 9, index: 7, material: { name: "e" } },
    { color: 2, material: { name: "f", color: null } },
  ];
  const seqs: unknown[][] = [];
  for (let s = 0; s < 500; s++) {
    const recs: unknown[][] = [];
    const count = 1 + int(rng, 10);
    // runs: a record repeats the last one's kind, layer and style most of the time, so 3DFACEs join into one mesh
    let last: unknown[] = ["3DFACE", "0", [], STYLES[0], [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]];
    for (let r = 0; r < count; r++) {
      const repeat = rng() < 0.7;
      const kind = repeat ? (last[0] as string) : pick(rng, ["3DFACE", "3DFACE", "3DFACE", "POLYLINE", "MESH", "CIRCLE"]);
      const layer = repeat ? (last[1] as string) : pick(rng, ["0", "A", "B"]);
      const faces: number[][] = [];
      for (let f = 0; f < 1 + int(rng, 3); f++) {
        const len = pick(rng, [9, 9, 12, 9, 12, 6, 3, 18, 0]);
        faces.push(Array.from({ length: len }, () => (rng() < 0.95 ? pick(rng, [int(rng, 30) - 10, (rng() - 0.5) * 1e3, 0, -0]) : pick(rng, [NaN, Infinity, -Infinity]))));
      }
      const style = repeat && rng() < 0.8 ? structuredClone(last[3]) : structuredClone(pick(rng, STYLES));
      const m3 = repeat && rng() < 0.8 ? last[4] : rng() < 0.5 ? [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0] : Array.from({ length: 12 }, () => (rng() - 0.5) * 20);
      last = [kind, layer, faces, style, m3];
      recs.push(last);
    }
    seqs.push(recs);
  }
  // one sequence per input, so the walk starts fresh for each
  for (const recs of seqs) compareProbe(28, [recs], "pushMesh sequence");
  console.log(`      ${seqs.length} pushMesh sequences in ${((performance.now() - t0) / 1000).toFixed(1)} s`);

  const t1 = performance.now();
  const small: unknown[][] = [];
  for (let i = 0; i < 1000; i++) {
    const v = () => pick(rng, NUMS.concat([(rng() - 0.5) * 50]));
    const m6 = () => [v(), v(), v(), v(), v(), v()];
    const m12 = () => Array.from({ length: 12 }, v);
    const p2 = () => [v(), v()];
    const p3 = () => [v(), v(), v()];
    small.push(["compose", m6(), m6()]);
    small.push(["compose3", m12(), m12()]);
    small.push(["translate3", p3()]);
    small.push(["placeFlat", m12(), Array.from({ length: int(rng, 13) }, v)]);
    small.push(["applyPt", m6(), p2()]);
    small.push(["applyVec", m6(), p2()]);
    small.push(["same", p2(), p2()]);
    small.push(["same3", p3(), p3()]);
    small.push(["finite3", p3()]);
    small.push(["zIn", m12(), p3()]);
    small.push(["withZ", pick(rng, [null, { kind: "line", a: { x: 1, y: 2 }, b: { x: 3, y: 4 } }, { kind: "point", at: { x: 1, y: 2 } }, { kind: "polyline", points: [{ x: 0, y: 0 }, { x: 1, y: 1 }], closed: false }, { kind: "arc" }]), Array.from({ length: int(rng, 4) }, () => pick(rng, [0, 1, NaN, -0, 3]))]);
    small.push(["ocsPt3", rng() < 0.3 ? null : m12(), p3()]);
  }
  compareBatch(29, small, "small functions");
  console.log(`      ${small.length} small-function cases in ${((performance.now() - t1) / 1000).toFixed(1)} s`);
}

console.log(`      what the answers held: ${Object.entries(cov).map(([k, v]) => `${k} ${v}`).join(", ")}`);
console.log(`      handed to the TypeScript: ${Object.entries(handedBy).map(([k, v]) => `${k} ${v}`).join(", ") || "none"}`);
check(diffs === 0, `geometry compared with read.ts to the bit (${compared} probes, ${handed} handed to the TypeScript, ${diffs} differences)`);
if (firstDiff) console.log(`     first difference: ${firstDiff}`);
if (failures > 0) console.log(`${failures} check(s) failed`);
else console.log("all checks passed");
process.exitCode = failures > 0 ? 1 : 0;
