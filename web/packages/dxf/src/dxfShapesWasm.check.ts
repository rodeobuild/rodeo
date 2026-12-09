// Checks dxf.wasm's hatches, polylines, rays and curves (rust/src/hatch.rs and shapes.rs, probe operations 40 to 49) against
// read.ts, to the bit: hatchOf, what a HATCH draws (solid, patterned and gradient; every loop kind, islands and the
// gradient's colours and map), the gradient colours, tinted, chain and edgeArc, patternStrokes, lineShape, polylineParts and
// pushPolyline (widths, tapers, bulges, closed; LWPOLYLINE and POLYLINE), bandOutline, taperOutline, polylineShape,
// curveOn and curveShape, extentsOf, clipLine and drawRays (RAY and XLINE), unitMm, tracePoints, bulgeTo and paperDashes.
// Run from web/:
//   npx tsx packages/dxf/src/dxfShapesWasm.check.ts </dev/null
// Made-up DXF files (every group code these read, with odd and special values, and the same files cut short and with one
// value changed), thousands of made-up cases for the maths, and the public samples in DXF_SAMPLES (default
// ~/Desktop/openvwx-scratch/version-samples/dxf, recursively). A trap or any difference fails. A case the module hands to
// the TypeScript is counted, not compared.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import {
  bandOutline,
  bulgeTo,
  chain,
  clipLine,
  curveOn,
  curveShape,
  drawRays,
  edgeArc,
  entriesOf,
  extentsOf,
  gradientColorAt,
  hatch,
  hatchGradient,
  hatchOf,
  hasCode,
  lineShape,
  lwVertices,
  numOf,
  paperDashes,
  patternStrokes,
  pointOf,
  polylineParts,
  polylineShape,
  pushPolyline,
  readPairs,
  sectionsOf,
  takeKids,
  taperOutline,
  tinted,
  tracePoints,
  unitMm,
  type DxfShape,
  type DxfEntity,
  type Entry,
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

// ---- seeded generators ----------------------------------------------------------------------------------------------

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
  if (r < 0.03) return pick(rng, SPECIAL);
  if (r < 0.35) return String(Math.round(lo + rng() * (hi - lo)));
  return (lo + rng() * (hi - lo)).toFixed(4);
}
/** A value that is always a finite, modest number (for the patterns, whose line count grows with 1 / spacing). */
const safe = (rng: Rng, xs: readonly number[]): string => String(pick(rng, xs));
/** A flag or a count as a DXF line. */
const flag = (rng: Rng, xs: readonly number[]): string => (rng() < 0.92 ? String(pick(rng, xs)) : val(rng, -2, 300));

type Pairs = [number, string][];
const emit = (type: string, pairs: Pairs): string => `  0\n${type}\n` + pairs.map(([c, v]) => `${c}\n${v}\n`).join("");

/** The pairs of a HATCH: loops (polyline or edges), the pattern or the gradient, and the odd values. */
function hatchPairs(rng: Rng): Pairs {
  const out: Pairs = [];
  out.push([10, val(rng)], [20, val(rng)], [30, "0"]);
  const solid = rng() < 0.35;
  out.push([2, solid ? "SOLID" : "ANSI31"], [70, solid ? "1" : flag(rng, [0, 0, 1])], [71, "0"]);
  const loops = 1 + int(rng, 3);
  out.push([91, String(loops)]);
  for (let k = 0; k < loops; k++) {
    if (rng() < 0.45) {
      // a polyline loop, its bulges and closed flag
      const n = 2 + int(rng, 5);
      const bulged = rng() < 0.4;
      out.push([92, flag(rng, [2, 3, 7])], [72, bulged ? "1" : "0"], [73, flag(rng, [1, 0])], [93, String(n)]);
      for (let j = 0; j < n; j++) {
        out.push([10, val(rng, -8, 8)], [20, val(rng, -8, 8)]);
        if (bulged) out.push([42, rng() < 0.2 ? val(rng, -2, 2) : safe(rng, [0, 0.5, -0.5, 1, -1, 0.25])]);
      }
    } else {
      // a chain of edges: lines, circular and elliptical arcs, splines (and an odd kind now and then)
      const n = 1 + int(rng, 4);
      out.push([92, flag(rng, [0, 1, 16, 17])], [93, String(n)]);
      for (let j = 0; j < n; j++) {
        const kind = pick(rng, ["1", "1", "2", "2", "3", "3", "4", "4", "4", "5"]);
        out.push([72, kind]);
        if (kind === "1") {
          out.push([10, val(rng, -8, 8)], [20, val(rng, -8, 8)], [11, val(rng, -8, 8)], [21, val(rng, -8, 8)]);
        } else if (kind === "2") {
          out.push([10, val(rng, -8, 8)], [20, val(rng, -8, 8)], [40, rng() < 0.9 ? safe(rng, [1, 2, 3, 0.5, 5]) : val(rng, 0, 5)]);
          out.push([50, rng() < 0.9 ? safe(rng, [0, 90, 180, 270, 45, 30, 200]) : val(rng, -400, 400)]);
          out.push([51, rng() < 0.9 ? safe(rng, [90, 180, 360, 270, 300, 45, 10]) : val(rng, -400, 400)]);
          if (rng() < 0.7) out.push([73, flag(rng, [1, 0])]);
        } else if (kind === "3") {
          out.push([10, val(rng, -8, 8)], [20, val(rng, -8, 8)], [11, safe(rng, [3, -3, 4, 2, 0, 1])], [21, safe(rng, [1, 2, -2, 0, 3])]);
          out.push([40, safe(rng, [0.5, 1, 0.25, 0.7, 1])], [50, safe(rng, [0, 90, 180, 270, 30])], [51, safe(rng, [90, 180, 360, 270, 300])]);
          if (rng() < 0.7) out.push([73, flag(rng, [1, 0])]);
        } else if (kind === "4") {
          const degree = pick(rng, ["3", "2", "1", "4", "0", "-1", "2.5", "9"]);
          out.push([94, degree]);
          if (rng() < 0.4) out.push([73, flag(rng, [0, 1])]);
          out.push([74, flag(rng, [0, 1])]);
          const nk = int(rng, 9);
          const nc = int(rng, 6);
          out.push([95, rng() < 0.85 ? String(nk) : val(rng, 0, 9)], [96, rng() < 0.85 ? String(nc) : val(rng, 0, 6)]);
          for (let q = 0; q < nk; q++) out.push([40, rng() < 0.9 ? safe(rng, [0, 0, 1, 2, 3, 4, 5, 6, 7]) : val(rng, -2, 9)]);
          const rational = rng() < 0.3;
          for (let q = 0; q < nc; q++) {
            out.push([10, val(rng, -8, 8)], [20, val(rng, -8, 8)]);
            if (rational) out.push([42, rng() < 0.9 ? safe(rng, [1, 0.5, 2, 1]) : val(rng, -1, 3)]);
          }
          if (rng() < 0.5) {
            const nf = int(rng, 5);
            out.push([97, String(nf)]);
            for (let q = 0; q < nf; q++) out.push([11, val(rng, -8, 8)], [21, val(rng, -8, 8)]);
            if (rng() < 0.3) out.push([12, val(rng, -2, 2)], [22, val(rng, -2, 2)]);
            if (rng() < 0.3) out.push([13, val(rng, -2, 2)], [23, val(rng, -2, 2)]);
          }
        } else {
          out.push([10, val(rng)], [20, val(rng)]);
        }
      }
    }
    // the objects the loop was made from
    if (rng() < 0.5) {
      const s = int(rng, 3);
      out.push([97, String(s)]);
      for (let q = 0; q < s; q++) out.push([330, "1F" + q]);
    }
  }
  // a pattern (when not solid) and its lines, or a gradient
  if (rng() < 0.4) out.push([75, flag(rng, [0, 1])], [76, flag(rng, [1, 0])]);
  if (!solid && rng() < 0.9) {
    out.push([52, safe(rng, [0, 45, 90, 30])], [41, safe(rng, [1, 2, 0.5, 3])], [77, flag(rng, [0, 1])]);
    const count = int(rng, 4);
    out.push([78, String(count)]);
    for (let f = 0; f < count; f++) {
      out.push([53, safe(rng, [0, 45, 90, 30, 60, -45, 135, 22.5])]);
      out.push([43, safe(rng, [0, 0.5, -1, 2, 1])], [44, safe(rng, [0, 1, -2, 0.5])]);
      out.push([45, safe(rng, [0.5, 1, 2, -1, 0.25, 3, 0.75])], [46, safe(rng, [0, 0.5, 1, -0.5, 2])]);
      const nd = int(rng, 4);
      out.push([79, String(nd)]);
      for (let d = 0; d < nd; d++) out.push([49, safe(rng, [0, 0.5, -0.25, 1, -1, 2, 0.1, -0.5])]);
    }
  }
  if (rng() < 0.45) {
    out.push([450, "1"], [452, rng() < 0.5 ? "1" : "0"], [462, safe(rng, [0, 0.5, 1, 0.25])], [460, safe(rng, [0, 0.7, 1.5, 3, -1])], [461, "0"]);
    out.push([470, pick(rng, ["LINEAR", "CYLINDER", "INVCYLINDER", "SPHERICAL", "INVSPHERICAL", "HEMISPHERICAL", "INVHEMISPHERICAL", "CURVED", "linear", "", "NOPE"])]);
    for (let c = 0; c < 2; c++) {
      out.push([463, String(c)]);
      if (rng() < 0.6) out.push([421, String(rng() < 0.1 ? val(rng, -5, 20) : Math.floor(rng() * 0xffffff))]);
      else out.push([63, String(rng() < 0.1 ? val(rng, 0, 300) : int(rng, 256))]);
    }
  } else if (rng() < 0.2) {
    out.push([63, String(int(rng, 256))], [62, String(int(rng, 256))]);
  }
  if (rng() < 0.3) out.push([370, String(pick(rng, [-1, 0, 13, 25, 50]))]);
  if (rng() < 0.2) out.push([39, val(rng, -2, 2)]);
  return out;
}

/** The pairs of a polyline-type entity: LWPOLYLINE, or the POLYLINE header (its VERTEX entries follow it). */
function polyPairs(rng: Rng, type: string): Pairs {
  const out: Pairs = [];
  if (type === "LWPOLYLINE") {
    const n = int(rng, 8);
    out.push([90, String(n)], [70, flag(rng, [0, 1, 128, 129])]);
    if (rng() < 0.5) out.push([43, pick(rng, ["0", "0.5", "2", "0.25", "3", "0"])]);
    if (rng() < 0.3) out.push([38, val(rng)]);
    for (let i = 0; i < n; i++) {
      out.push([10, val(rng, -10, 10)], [20, val(rng, -10, 10)]);
      if (rng() < 0.4) out.push([42, rng() < 0.9 ? safe(rng, [0, 0.5, -0.5, 1, -1, 0.3, 2]) : val(rng, -2, 2)]);
      if (rng() < 0.4) out.push([40, safe(rng, [0, 0.1, 0.5, 1, 2, 0.25])], [41, safe(rng, [0, 0.1, 0.5, 1, 2, 0.25])]);
    }
  } else {
    out.push([70, flag(rng, [0, 1, 8, 9, 16])]);
    if (rng() < 0.5) out.push([40, safe(rng, [0, 0.5, 1, 0.25])]);
    if (rng() < 0.5) out.push([41, safe(rng, [0, 0.5, 1, 2])]);
  }
  if (rng() < 0.4) out.push([370, String(pick(rng, [-1, 13, 0, 50]))]);
  return out;
}

/** A DXF file of made-up entities of the kinds these read, the odd cases in. */
function dxfText(rng: Rng): string {
  let s = "  0\nSECTION\n  2\nENTITIES\n";
  const count = 1 + int(rng, 6);
  for (let i = 0; i < count; i++) {
    const type = pick(rng, ["HATCH", "HATCH", "HATCH", "LWPOLYLINE", "POLYLINE", "LINE", "RAY", "XLINE", "LINE"] as const);
    if (type === "HATCH") s += emit("HATCH", hatchPairs(rng));
    else if (type === "POLYLINE") {
      s += emit("POLYLINE", polyPairs(rng, "POLYLINE"));
      const verts = int(rng, 7);
      for (let v = 0; v < verts; v++) {
        const vp: Pairs = [[10, val(rng, -10, 10)], [20, val(rng, -10, 10)]];
        if (rng() < 0.4) vp.push([42, safe(rng, [0, 0.5, -1, 1, 0.3])]);
        if (rng() < 0.4) vp.push([40, safe(rng, [0, 0.5, 1, 2])], [41, safe(rng, [0, 0.5, 1, 2])]);
        if (rng() < 0.2) vp.push([70, pick(rng, ["0", "16"])]);
        s += emit("VERTEX", vp);
      }
      s += emit("SEQEND", []);
    } else if (type === "LWPOLYLINE") s += emit("LWPOLYLINE", polyPairs(rng, "LWPOLYLINE"));
    else if (type === "LINE") s += emit("LINE", [[10, val(rng, -8, 8)], [20, val(rng, -8, 8)], [11, val(rng, -8, 8)], [21, val(rng, -8, 8)]]);
    else s += emit(type, [[10, val(rng, -8, 8)], [20, val(rng, -8, 8)], [11, safe(rng, [1, -1, 0.5, 0, 2, 3])], [21, safe(rng, [0, 1, -1, 2])]]);
  }
  return s + "  0\nENDSEC\n  0\nEOF\n";
}

/** The same file cut short at a line, or with one value changed (both kinds of damage a file has). */
function damaged(rng: Rng, text: string): string {
  const lines = text.split("\n");
  if (rng() < 0.5) return lines.slice(0, 1 + int(rng, lines.length)).join("\n");
  const at = 2 * int(rng, Math.max(1, Math.floor(lines.length / 2))) + 1;
  if (at < lines.length) lines[at] = val(rng, -30, 30);
  return lines.join("\n");
}

// ---- the made-up cases for the maths ---------------------------------------------------------------------------------

/** Finite coordinates and the odd zeros; NaN now and then (the functions must give the same NaN). */
const COORDS = [0, 1, -1, 2, -2, 0.5, -0.5, 3, -3, 10, -10, 0.25, 1e-3, -0, 7.5, 100, -45, 360, 720];
const coord = (rng: Rng): number => (rng() < 0.02 ? NaN : pick(rng, COORDS) + (rng() < 0.3 ? rng() : 0));
const pt = (rng: Rng): { x: number; y: number } => ({ x: coord(rng), y: coord(rng) });
const pts = (rng: Rng, lo: number, hi: number): { x: number; y: number }[] => Array.from({ length: lo + int(rng, hi - lo + 1) }, () => pt(rng));
/** A plan transform: the identity, a flip, a scale and a shift (never a singular one, so the points stay apart). */
const affine = (rng: Rng): { a: number; b: number; c: number; d: number; e: number; f: number } =>
  pick(rng, [
    { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 },
    { a: 0, b: 1, c: 1, d: 0, e: 2, f: -1 },
    { a: 0.5, b: -0.25, c: 1.5, d: 2, e: 10, f: -3 },
    { a: -2, b: 0, c: 0, d: 2, e: 0.5, f: 0.5 },
  ]);
/** A centre-line's bulge, mostly small. */
const bulge = (rng: Rng): number => (rng() < 0.3 ? 0 : pick(rng, [0.5, -0.5, 1, -1, 0.25, -2, 2, 0.1, 5]));
/** A width, mostly zero, sometimes constant, sometimes tapering. */
const width = (rng: Rng): number | undefined => (rng() < 0.4 ? undefined : pick(rng, [0, 0.25, 0.5, 1, 2, 4, 8, 14]));

// ---- the TypeScript side of each probe operation (the same shape the module gives) -----------------------------------

const M = { a: 0.5, b: -0.25, c: 1.5, d: 2, e: 10, f: -3 };
/** The colour a HATCH entity is given (its index in the file, varied). */
const ownColour = (i: number): number => (i * 7919 + 0x1234) & 0xffffff;
/** A marker line type, so a cleared one (null) is seen. */
const MARK = { name: "mark" } as unknown as never;

/** A walk with nothing in it, as the entities the functions push go into. */
function newWalk(): Walk {
  return { entities: [], skipped: {}, current: null, rays: [] } as unknown as Walk;
}

function entitiesTs(input: string | Uint8Array): Entry[] {
  const sections = sectionsOf(readPairs(input));
  return entriesOf(sections.get("ENTITIES") ?? []);
}

/** A HATCH's TypeScript result (hatchOf, or its error message), per entity. */
function ts40(input: unknown[]): unknown[] {
  return entitiesTs(input[0] as string | Uint8Array)
    .filter((e) => e.type === "HATCH")
    .map((e) => {
      try {
        const h = hatchOf(e);
        return { rings: h.rings, lines: h.lines.map((l) => ({ angle: l.angle, base: l.base, offset: l.offset, dashes: l.dashes })) };
      } catch (err) {
        return (err as Error).message;
      }
    });
}

/** What hatch draws, per HATCH, read back from the walk it pushes into. */
function ts41(input: unknown[]): unknown[] {
  const out: unknown[] = [];
  entitiesTs(input[0] as string | Uint8Array)
    .filter((e) => e.type === "HATCH")
    .forEach((e, i) => {
      const own = ownColour(i);
      const w = newWalk();
      hatch(w, M, e, "0", { color: own, weight: null, lineType: MARK, opacity: undefined } as never);
      if (w.entities.length === 0) {
        out.push({ kind: "skip" });
        return;
      }
      const ent = w.entities[0]!;
      if (ent.style.lineType !== null) {
        out.push({ kind: "lineType is not cleared" });
        return;
      }
      if (ent.shape.kind === "fill") {
        const g = ent.style.gradient;
        out.push({ kind: "fill", rings: ent.shape.rings, color: ent.style.color, ...(g ? { gradient: g } : {}) });
      } else if (ent.shape.kind === "strokes") {
        out.push({ kind: "pattern", shape: ent.shape });
      } else {
        out.push({ kind: "other", shape: ent.shape });
      }
    });
  return out;
}

/** The gradient colours and hatchGradient, per HATCH (the loops as hatch passes them). */
function ts42(input: unknown[]): unknown[] {
  return entitiesTs(input[0] as string | Uint8Array)
    .filter((e) => e.type === "HATCH")
    .map((e, i) => {
      try {
        const h = hatchOf(e);
        const rings = h.rings.filter((r) => r.length >= 3);
        const g = hatchGradient(e, rings, M, ownColour(i));
        return { c0: gradientColorAt(e, 0) ?? null, c1: gradientColorAt(e, 1) ?? null, gradient: g ?? null };
      } catch (err) {
        return (err as Error).message;
      }
    });
}

/** The pushes of pushPolyline for an entity's parts and width, read back from the walk (the derived weight when none is pushed). */
function pushesTs(e: { type: string; pairs: unknown[] }, parts: DxfShape[], width: number | undefined): unknown[] {
  const w = newWalk();
  pushPolyline(w, e as unknown as Entry, "0", { parts, width }, { color: 0, weight: null, lineType: MARK, opacity: undefined } as never);
  if (w.entities.length === 0) {
    return [{ shape: null, weight: width !== undefined && numOf(e as unknown as Entry, 370, -1) < 0 ? width : null, clear: false }];
  }
  return w.entities.map((en) => ({ shape: en.shape, weight: en.style.weight, clear: en.style.lineType === null }));
}

/** The polylines of the file: LWPOLYLINE, and POLYLINE (not 3D) with the VERTEX entries that follow it. */
function ts45(input: unknown[]): unknown[] {
  const list = entitiesTs(input[0] as string | Uint8Array);
  const out: unknown[] = [];
  list.forEach((e, i) => {
    if (e.type !== "LWPOLYLINE" && e.type !== "POLYLINE") return;
    if (e.type === "POLYLINE" && (numOf(e, 70) & 8) !== 0) return;
    let closed: boolean;
    let verts: { p: { x: number; y: number }; bulge: number; start?: number; end?: number }[];
    if (e.type === "LWPOLYLINE") {
      closed = (numOf(e, 70) & 1) === 1;
      verts = lwVertices(e, true);
    } else {
      closed = (numOf(e, 70) & 1) === 1;
      verts = [];
      for (const v of takeKids(list, i + 1, "VERTEX").kids) {
        if ((numOf(v, 70) & 16) !== 0) continue;
        const p = pointOf(v, 10);
        if (!p) continue;
        verts.push({ p, bulge: numOf(v, 42), start: hasCode(v, 40) ? numOf(v, 40) : numOf(e, 40), end: hasCode(v, 41) ? numOf(v, 41) : numOf(e, 41) });
      }
    }
    const unit = unitMm({ insunits: ((i % 17) + 1) } as never);
    const banded = numOf(e, 370, -1) < 0;
    const pl = polylineParts(M, verts as never, closed, unit, banded);
    const width = pl.width;
    out.push({ parts: pl.parts, width: width ?? null, pushes: pushesTs(e as never, pl.parts, width) });
  });
  return out;
}

/** Rays and construction lines drawn to the lines of the file: each one's segment, or null where it misses them. */
function ts46(input: unknown[]): unknown[] {
  const list = entitiesTs(input[0] as string | Uint8Array);
  const lines: DxfEntity[] = [];
  const rays: { type: string; layer: string; style: unknown; a: { x: number; y: number }; d: { x: number; y: number } }[] = [];
  for (const e of list) {
    if (e.type === "LINE") {
      const a = pointOf(e, 10);
      const b = pointOf(e, 11);
      if (a && b) lines.push({ type: "LINE", layer: "0", shape: { kind: "line", a, b }, style: {} } as never);
    } else if (e.type === "RAY" || e.type === "XLINE") {
      const a = pointOf(e, 10);
      const d = pointOf(e, 11);
      if (a && d) rays.push({ type: e.type, layer: "0", style: {}, a, d });
    }
  }
  return rays.map((r) => {
    const w = newWalk();
    w.entities.push(...lines);
    w.rays.push(r as never);
    drawRays(w);
    const got = w.entities.slice(lines.length);
    if (got.length === 0) return null;
    const s = got[0]!.shape as { kind: "line"; a: { x: number; y: number }; b: { x: number; y: number } };
    return [s.a, s.b];
  });
}

/** The small functions on cases: tinted, chain and edgeArc. */
function ts43(input: unknown[]): unknown[] {
  return (input[0] as Record<string, unknown>[]).map((c) => {
    switch (c.fn) {
      case "tinted":
        return tinted(c.c as number, c.tint as number);
      case "chain":
        return chain(c.pieces as never);
      default:
        return edgeArc(c.c as never, c.u as never, c.v as never, c.from as number, c.to as number, c.ccw as boolean);
    }
  });
}

/** patternStrokes on cases. */
function ts44(input: unknown[]): unknown[] {
  return (input[0] as { rings: never; lines: never }[]).map((c) => {
    const segs = patternStrokes(c.rings, c.lines);
    return segs === null ? null : segs.map(([a, b]) => [a, b]);
  });
}

/** extentsOf and clipLine on cases. */
function ts47(input: unknown[]): unknown[] {
  return (input[0] as Record<string, unknown>[]).map((c) => {
    if (c.fn === "extents") return extentsOf((c.shapes as DxfShape[]).map((shape) => ({ shape }) as never)) ?? null;
    const got = clipLine(c.a as never, c.d as never, c.box as never, c.ray as boolean);
    return got ?? null;
  });
}

/** The small shape functions on cases. */
function ts48(input: unknown[]): unknown[] {
  return (input[0] as Record<string, any>[]).map((c) => {
    switch (c.fn) {
      case "lineShape":
        return lineShape(c.m, c.a, c.b) ?? null;
      case "polylineShape":
        return polylineShape(c.m, c.pts, c.closed) ?? null;
      case "curveOn":
        return curveOn(c.m, c.c, c.u, c.v, c.t0, c.span) ?? null;
      case "curveShape":
        return curveShape(c.c, c.u, c.v, c.t0, c.span) ?? null;
      case "unitMm":
        return unitMm({ insunits: c.insunits } as never);
      case "bandOutline":
        return bandOutline(c.m, c.pts, c.closed, c.half) ?? null;
      case "taperOutline":
        return taperOutline(c.m, c.pts, c.start, c.end) ?? null;
      case "tracePoints":
        return tracePoints(c.verts, c.closed);
      case "bulgeTo": {
        const out: { x: number; y: number }[] = [];
        bulgeTo(out, c.a, c.b, c.bulge);
        return out;
      }
      default: {
        const got = paperDashes(c.pattern, c.k);
        return got ?? null;
      }
    }
  });
}

/** polylineParts on cases, and pushPolyline's pushes on the same parts and a width. */
function ts49(input: unknown[]): unknown[] {
  return (input[0] as Record<string, any>[]).map((c) => {
    if (c.fn === "parts") {
      const pl = polylineParts(c.m, c.verts, c.closed, c.unit, c.banded);
      const width = pl.width;
      const e = { type: "LWPOLYLINE", pairs: c.n370 === undefined || c.n370 === null ? [] : [{ code: 370, value: String(c.n370) }] };
      return { parts: pl.parts, width: width ?? null, pushes: pushesTs(e as never, pl.parts, width) };
    }
    const e = { type: "LWPOLYLINE", pairs: c.n370 === undefined || c.n370 === null ? [] : [{ code: 370, value: String(c.n370) }] };
    return {
      parts: c.parts,
      width: c.width ?? null,
      pushes: pushesTs(e as never, c.parts, c.width),
    };
  });
}

// ---- comparison ------------------------------------------------------------------------------------------------------

let compared = 0;
let handed = 0;
let diffs = 0;
let firstDiff = "";
const counts: Record<string, number> = {};
const handedBy: Record<string, number> = {};

/** Compares the module's operation with the TypeScript answer on one input. */
function compareOp(op: number, input: unknown[], tsAnswer: (input: unknown[]) => unknown, what: string): void {
  let ts: { ok?: unknown; error?: string };
  try {
    ts = { ok: tsAnswer(input) };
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
  counts[`op ${op}`] = (counts[`op ${op}`] ?? 0) + 1;
  if (rust.handed) {
    handed++;
    handedBy[`op ${op}`] = (handedBy[`op ${op}`] ?? 0) + 1;
    return;
  }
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

// ---- the made-up files -----------------------------------------------------------------------------------------------

const ROUNDS = Number(process.env.DXF_SHAPES_ROUNDS ?? 300);
{
  const rng = rng32(4040);
  const t0 = performance.now();
  for (let r = 0; r < ROUNDS; r++) {
    const text = dxfText(rng);
    for (const op of [40, 41, 42, 45, 46] as const) compareOp(op, [text], op === 40 ? ts40 : op === 41 ? ts41 : op === 42 ? ts42 : op === 45 ? ts45 : ts46, `file ${r}`);
    const cut = damaged(rng, text);
    for (const op of [40, 41, 42, 45, 46] as const) compareOp(op, [cut], op === 40 ? ts40 : op === 41 ? ts41 : op === 42 ? ts42 : op === 45 ? ts45 : ts46, `damaged file ${r}`);
  }
  console.log(`      ${ROUNDS} made-up files (x2 with damage), 5 operations each, in ${((performance.now() - t0) / 1000).toFixed(1)} s`);
}

// ---- the made-up cases ---------------------------------------------------------------------------------------------

{
  const rng = rng32(4141);
  const t0 = performance.now();
  // 43: tinted, chain, edgeArc
  const c43: unknown[] = [];
  for (let i = 0; i < 4000; i++) {
    const k = int(rng, 3);
    if (k === 0) c43.push({ fn: "tinted", c: pick(rng, [0, 0xffffff, 0x123456, 0xff0000, 0x00ff80, 5, 0xabcdef, -0, 1.5]), tint: pick(rng, [0, 1, 0.5, 0.25, -1, 2, NaN, 0.333]) });
    else if (k === 1) {
      const pieces: unknown[] = [];
      const np = 1 + int(rng, 4);
      for (let p = 0; p < np; p++) pieces.push(pts(rng, 2, 4));
      c43.push({ fn: "chain", pieces });
    } else {
      c43.push({
        fn: "edgeArc",
        c: pt(rng),
        u: pick(rng, [{ x: 2, y: 0 }, { x: 0, y: 3 }, { x: -1, y: 1 }, pt(rng)]),
        v: pick(rng, [{ x: 0, y: 2 }, { x: 1, y: 0 }, { x: 0.5, y: -0.5 }, pt(rng)]),
        from: pick(rng, [0, 30, 90, 180, 270, -45, 360, 720, 400, -400]),
        to: pick(rng, [45, 90, 0, 180, 360, -90, 300, 2, 1000]),
        ccw: rng() < 0.7,
      });
    }
  }
  compareOp(43, [c43], ts43, "cases 43");
  // 44: patternStrokes
  const c44: unknown[] = [];
  for (let i = 0; i < 2000; i++) {
    const rings: unknown[] = [];
    const nr = 1 + int(rng, 3);
    // loops a few tens of units across, as hatches are against their pattern's spacing; one case in 400 is 50 times
    // bigger, so a fine pattern over it runs past MAX_PATTERN_WORK and is not drawn (each of those costs the whole cap)
    const size = rng() < 0.0025 ? 2 : 0.04;
    for (let r = 0; r < nr; r++) rings.push(pts(rng, 3, 6).map((p) => ({ x: p.x * size, y: p.y * size })));
    const lines: unknown[] = [];
    const nl = int(rng, 4);
    for (let l = 0; l < nl; l++) {
      const nd = int(rng, 5);
      lines.push({
        angle: pick(rng, [0, 30, 45, 90, -60, 135, 22.5, 1e-9, 400]),
        base: pt(rng),
        offset: pick(rng, [
          { x: 0, y: 0.5 },
          { x: 0.5, y: 0 },
          { x: 0.25, y: 1 },
          { x: 1, y: 1 },
          { x: 0, y: 0 },
          { x: 2, y: -1 },
          { x: NaN, y: 1 },
          { x: 3, y: 3 },
        ]),
        dashes: Array.from({ length: nd }, () => pick(rng, [0, 0.5, -0.5, 1, -0.25, 2, 0.1, -1, 0.3])),
      });
    }
    c44.push({ rings, lines });
  }
  compareOp(44, [c44], ts44, "cases 44");
  const over = ts44([c44]).filter((r) => r === null).length;
  console.log(`      ${over} of the patterns are past MAX_PATTERN_WORK or draw nothing`);
  // 47: extentsOf and clipLine
  const c47: unknown[] = [];
  for (let i = 0; i < 2000; i++) {
    if (rng() < 0.5) {
      const shapes: unknown[] = [];
      const ns = int(rng, 6);
      for (let s = 0; s < ns; s++) {
        const k = int(rng, 8);
        if (k === 0) shapes.push({ kind: "point", at: pt(rng) });
        else if (k === 1) shapes.push({ kind: "text", at: pt(rng), text: "t", height: 1, rotation: 0, hAlign: 1, vAlign: 1 });
        else if (k === 2) shapes.push({ kind: "line", a: pt(rng), b: pt(rng) });
        else if (k === 3) shapes.push({ kind: "polyline", points: pts(rng, 0, 4), closed: rng() < 0.5 });
        else if (k === 4) shapes.push({ kind: "arc", center: pt(rng), radius: pick(rng, [1, 2, 0.5, 0]), ...(rng() < 0.5 ? { radiusY: pick(rng, [3, 0.25]) } : {}), startAngle: 0, sweepAngle: 90 });
        else if (k === 5) shapes.push({ kind: "fill", rings: [pts(rng, 0, 4)] });
        else if (k === 6) shapes.push({ kind: "strokes", segments: [[pt(rng), pt(rng)]] });
        else shapes.push({ kind: "picture", corners: pts(rng, 4, 4).slice(0, 4), clip: null, file: "a.png", bytes: new Uint8Array(0) });
      }
      c47.push({ fn: "extents", shapes });
    } else {
      const box = pick(rng, [
        { x0: -5, y0: -5, x1: 5, y1: 5 },
        { x0: 0, y0: 0, x1: 10, y1: 2 },
        { x0: 3, y0: -2, x1: -1, y1: 4 },
        { x0: NaN, y0: 0, x1: 1, y1: 1 },
      ]);
      c47.push({
        fn: "clip",
        a: pt(rng),
        d: pick(rng, [{ x: 1, y: 0 }, { x: 0, y: 1 }, { x: 0.6, y: 0.8 }, { x: 0, y: 0 }, pt(rng)]),
        box: { x0: box.x0, y0: box.y0, x1: box.x1, y1: box.y1 },
        ray: rng() < 0.5,
      });
    }
  }
  compareOp(47, [c47], ts47, "cases 47");
  // 48: the small shape functions
  const c48: unknown[] = [];
  for (let i = 0; i < 4000; i++) {
    const k = int(rng, 10);
    const m = affine(rng);
    if (k === 0) c48.push({ fn: "lineShape", m, a: pt(rng), b: pick(rng, [pt(rng), { x: 0, y: 0 }]) });
    else if (k === 1) c48.push({ fn: "polylineShape", m, pts: pts(rng, 0, 4), closed: rng() < 0.5 });
    else if (k === 2) c48.push({ fn: "curveOn", m, c: pt(rng), u: pick(rng, [{ x: 2, y: 0 }, { x: 0, y: 2 }, { x: 1, y: 1 }, pt(rng)]), v: pick(rng, [{ x: 0, y: 1 }, { x: -1, y: 0 }, { x: 0.5, y: 0.5 }, pt(rng)]), t0: pick(rng, [0, 0.5, 3, -1, 6]), span: pick(rng, [Math.PI / 2, Math.PI, 2 * Math.PI, 0.1, 6.28, 1e-9]) });
    else if (k === 3) c48.push({ fn: "curveShape", c: pt(rng), u: pick(rng, [{ x: 2, y: 0 }, { x: 0, y: 2 }, { x: 1, y: 1 }, pt(rng), { x: 3, y: 0.5 }]), v: pick(rng, [{ x: 0, y: 1 }, { x: -1, y: 0 }, { x: 0.5, y: 0.5 }, pt(rng), { x: 0, y: 3 }]), t0: pick(rng, [0, 0.5, 3, -1]), span: pick(rng, [Math.PI / 2, Math.PI, 2 * Math.PI, 0.1, 6.28, 1e-9, 2 * Math.PI - 1e-7]) });
    else if (k === 4) c48.push({ fn: "unitMm", insunits: pick(rng, [0, 1, 2, 4, 6, 10, 17, 18, 1.5, NaN, -1, 9]) });
    else if (k === 5) c48.push({ fn: "bandOutline", m, pts: pts(rng, 0, 5), closed: rng() < 0.5, half: pick(rng, [0.5, 1, 2, 0.25, 3]) });
    else if (k === 6) c48.push({ fn: "taperOutline", m, pts: pts(rng, 0, 5), start: pick(rng, [0, 1, 2, 0.5]), end: pick(rng, [0, 3, 1, 0.25]) });
    else if (k === 7) {
      const verts: unknown[] = [];
      const nv = int(rng, 6);
      for (let v = 0; v < nv; v++) verts.push({ p: pt(rng), bulge: bulge(rng), ...(rng() < 0.5 ? {} : { start: width(rng) ?? 0, end: width(rng) ?? 0 }) });
      c48.push({ fn: "tracePoints", verts, closed: rng() < 0.5 });
    } else if (k === 8) c48.push({ fn: "bulgeTo", a: pt(rng), b: pt(rng), bulge: bulge(rng) });
    else c48.push({ fn: "paperDashes", pattern: Array.from({ length: int(rng, 9) }, () => pick(rng, [0, 0.5, -0.5, 1, -0.25, 2, -1, 0.1, -0.1, 3])), k: pick(rng, [1, 0.01, 0.5, 2, 1 / 25.4, NaN]) });
  }
  compareOp(48, [c48], ts48, "cases 48");
  // 49: polylineParts on made-up verts, and pushPolyline on their parts
  const c49: unknown[] = [];
  for (let i = 0; i < 1500; i++) {
    const m = affine(rng);
    const nv = int(rng, 6);
    const verts: unknown[] = [];
    const tapered = rng() < 0.5;
    const w0 = width(rng) ?? 0;
    for (let v = 0; v < nv; v++) {
      const vert: Record<string, unknown> = { p: pt(rng), bulge: bulge(rng) };
      if (tapered) {
        const s = rng() < 0.4 ? w0 : pick(rng, [0, 0.25, 1, 2, 0.5, 3, 12]);
        vert.start = s;
        vert.end = rng() < 0.6 ? s : pick(rng, [0, 0.25, 1, 2, 0.5]);
      } else if (rng() < 0.2) {
        vert.start = pick(rng, [0, 0.5]);
        vert.end = pick(rng, [0, 0.5]);
      }
      verts.push(vert);
    }
    c49.push({
      fn: "parts",
      m,
      verts,
      closed: rng() < 0.5,
      unit: unitMm({ insunits: pick(rng, [1, 4, 6, 9, 17]) } as never),
      banded: rng() < 0.6,
      ...(rng() < 0.6 ? { n370: pick(rng, [-1, 0, 13, 50]) } : {}),
    });
  }
  for (let i = 0; i < 600; i++) {
    const parts: unknown[] = [];
    const np = int(rng, 3);
    for (let p = 0; p < np; p++) {
      const k = int(rng, 3);
      if (k === 0) parts.push({ kind: "polyline", points: pts(rng, 2, 4), closed: rng() < 0.5 });
      else if (k === 1) parts.push({ kind: "fill", rings: [pts(rng, 3, 5)] });
      else parts.push({ kind: "line", a: pt(rng), b: pt(rng) });
    }
    c49.push({ fn: "pushes", parts, ...(rng() < 0.5 ? { width: width(rng) ?? 0.5 } : {}), ...(rng() < 0.5 ? { n370: pick(rng, [-1, 0, 13]) } : {}) });
  }
  compareOp(49, [c49], ts49, "cases 49");
  console.log(`      cases: 4,000 small (43), 2,000 patterns (44), 2,000 extents (47), 4,000 shape functions (48), 2,100 polylines (49), in ${((performance.now() - t0) / 1000).toFixed(1)} s`);
}

// ---- the public samples ----------------------------------------------------------------------------------------------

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
  const t0 = performance.now();
  const FILE_OPS = [40, 41, 42, 45, 46] as const;
  const tsFor = (op: number) => (op === 40 ? ts40 : op === 41 ? ts41 : op === 42 ? ts42 : op === 45 ? ts45 : ts46);
  for (const p of sampleFiles) {
    const data = new Uint8Array(readFileSync(p));
    for (const op of FILE_OPS) compareOp(op, [data], tsFor(op), `sample ${p}`);
  }
  console.log(`      ${sampleFiles.length} public samples, 5 operations each, in ${((performance.now() - t0) / 1000).toFixed(1)} s`);
  // the largest sample: the module's time and the TypeScript's, for the same answer (a trap above leaves the module
  // restarting in the background, so load it again first)
  await wasm.use(bytes);
  const largest = [...sampleFiles].sort((a, b) => statSync(b).size - statSync(a).size)[0];
  if (largest) {
    const data = new Uint8Array(readFileSync(largest));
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
    for (const op of FILE_OPS) {
      const tsMs = timed(() => tsFor(op)([data]));
      const rsMs = timed(() => wasm.strict(op, [data]));
      console.log(`      largest sample (${statSync(largest).size.toLocaleString("en")} bytes), operation ${op}: TypeScript ${tsMs}, WebAssembly ${rsMs}`);
    }
  }
}

// ---- the result ----------------------------------------------------------------------------------------------------------

console.log(`      ${compared.toLocaleString("en")} compared (${Object.entries(counts).map(([k, v]) => `${k}: ${v.toLocaleString("en")}`).join(", ")})`);
if (handed > 0) console.log(`      ${handed} handed to the TypeScript (${Object.entries(handedBy).map(([k, v]) => `${k}: ${v}`).join(", ")})`);
check(diffs === 0, `every operation agrees with read.ts to the bit${diffs ? `: ${diffs} differ, first: ${firstDiff}` : ""}`);
check(wasm.inUse(), "the module is still in use after the cases");
if (failures > 0) {
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}
console.log("dxfShapesWasm: ok");
