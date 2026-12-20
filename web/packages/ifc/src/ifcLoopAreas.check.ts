// Checks the batched space-boundary areas (ifcBoundaries.ts LoopAreas, read through ifc.wasm's ops 22 and 24) against the
// one-call-a-loop reading of the same surfaces with the module off (the TypeScript). Made-up files from a seeded
// generator: curve-bounded planes (outer and inner boundaries, shared loops, open and unreadable curves, arcs) and
// face-based surface models (faces with outer and inner bounds, shared and degenerate loops, coordinates huge and tiny).
// Every surface's result must be the same as the single-call reading, to the bit. Run from web/:
//   npx tsx packages/ifc/src/ifcLoopAreas.check.ts </dev/null

import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { wasm } from "./wasm.ts";
import { LoopAreas, surfaceArea } from "./ifcBoundaries.ts";
import type { CurveReader, CurvePiece } from "./ifcCurves.ts";

type Line = Record<string, unknown>;

/** A seeded generator (mulberry32), one per made-up file, so the TypeScript and the module see the same files. */
function generator(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function coord(rnd: () => number): number {
  const r = rnd();
  if (r < 0.01) return pick(rnd, [Infinity, -Infinity, NaN]);
  if (r < 0.03) return pick(rnd, [1e-9, -1e-7, 0]);
  if (r < 0.05) return pick(rnd, [1e9, -2.5e8]);
  return pick(rnd, [0, 1, 2, -1, 1000, 2000.5, 3.333333, 500]) + rnd() * 0.01;
}

function pick<T>(rnd: () => number, xs: readonly T[]): T {
  return xs[Math.floor(rnd() * xs.length)];
}

/** One made-up file: its surfaces, and the lines and curves they refer to. */
function makeFile(seed: number): { surfaces: number[]; line: (id: number) => Line; className: (id: number) => string; curves: CurveReader; mm: number } {
  const rnd = generator(seed);
  const lines = new Map<number, Line>();
  const classes = new Map<number, string>();
  const curvePoints = new Map<number, number[][] | null>();
  const curvePieces = new Map<number, CurvePiece[] | null>();
  const closedOf = new Map<number, boolean>();
  let next = 10;
  const ref = (id: number) => ({ type: 5, value: id });
  // a curve: a closed or open polyline, or pieces (lines and arcs), or nothing readable
  const curve = (): number => {
    const id = next++;
    const kind = rnd();
    if (kind < 0.1) {
      curvePoints.set(id, null);
      curvePieces.set(id, null);
      return id;
    }
    const n = 3 + Math.floor(rnd() * 6);
    const pts: number[][] = Array.from({ length: n }, () => [coord(rnd), coord(rnd), rnd() < 0.1 ? coord(rnd) : 0]);
    curvePoints.set(id, pts);
    closedOf.set(id, rnd() < 0.5);
    if (kind < 0.6) {
      // closed pieces: a polygon of lines, sometimes with an arc, sometimes left open
      const pieces: CurvePiece[] = [];
      for (let i = 0; i < n; i++) {
        const from = pts[i];
        const to = pts[(i + 1) % n];
        if (rnd() < 0.3) pieces.push({ kind: "arc", from, to, centre: [0, 0, 0], radius: 1 + rnd() * 500, sweep: rnd() * 3, normal: [0, 0, 1] });
        else pieces.push({ kind: "line", from, to });
      }
      if (rnd() < 0.15) pieces.pop();
      curvePieces.set(id, pieces);
    } else curvePieces.set(id, null);
    return id;
  };
  const surfaces: number[] = [];
  const shared: number[] = [];
  for (let s = 0; s < 1 + Math.floor(rnd() * 6); s++) {
    const sid = next++;
    surfaces.push(sid);
    const kindOf = rnd();
    if (kindOf >= 0.4 && kindOf < 0.7) {
      // a surface of linear extrusion: an open profile's curve, its length times a depth (op 23 batches the lengths)
      classes.set(sid, "IFCSURFACEOFLINEAREXTRUSION");
      const profile = next++;
      const profileCurve = curve();
      lines.set(profile, { Curve: ref(profileCurve) });
      classes.set(profile, "IFCARBITRARYOPENPROFILEDEF");
      lines.set(sid, { SweptCurve: ref(profile), Depth: rnd() < 0.1 ? 0 : rnd() * 3000 - 500 });
    } else if (kindOf < 0.4) {
      // a curve-bounded plane: an outer boundary and inner ones, some shared with earlier planes
      classes.set(sid, "IFCCURVEBOUNDEDPLANE");
      const outer = shared.length && rnd() < 0.3 ? pick(rnd, shared) : curve();
      shared.push(outer);
      const inners: { value: number; type: number }[] = [];
      for (let k = 0; k < Math.floor(rnd() * 3); k++) inners.push(ref(curve()));
      lines.set(sid, { OuterBoundary: ref(outer), InnerBoundaries: inners });
    } else {
      // a face-based surface model: sets of faces, each with an outer bound and maybe an inner one
      classes.set(sid, "IFCFACEBASEDSURFACEMODEL");
      const sets: { value: number; type: number }[] = [];
      for (let k = 0; k < 1 + Math.floor(rnd() * 2); k++) {
        const setId = next++;
        const faces: { value: number; type: number }[] = [];
        for (let f = 0; f < 1 + Math.floor(rnd() * 3); f++) {
          const faceId = next++;
          const bounds: { value: number; type: number }[] = [];
          const nb = 1 + Math.floor(rnd() * 2);
          for (let b = 0; b < nb; b++) {
            const bid = next++;
            const loopId = next++;
            const points: { value: number; type: number }[] = [];
            const np = rnd() < 0.05 ? Math.floor(rnd() * 3) : 3 + Math.floor(rnd() * 5);
            for (let p = 0; p < np; p++) {
              const pid = next++;
              lines.set(pid, { Coordinates: [coord(rnd), coord(rnd), coord(rnd)] });
              points.push(ref(pid));
            }
            lines.set(loopId, { Polygon: points });
            classes.set(loopId, "IFCPOLYLOOP");
            lines.set(bid, { Bound: ref(loopId) });
            classes.set(bid, b === 0 ? "IFCFACEOUTERBOUND" : "IFCFACEBOUND");
            bounds.push(ref(bid));
          }
          lines.set(faceId, { Bounds: bounds });
          faces.push(ref(faceId));
        }
        lines.set(setId, { CfsFaces: faces });
        sets.push(ref(setId));
      }
      lines.set(sid, { FbsmFaces: sets });
    }
  }
  const line = (id: number): Line => lines.get(id) ?? {};
  const className = (id: number): string => classes.get(id) ?? "";
  const curves = {
    frame: () => null,
    curves: (id: number) => {
      const pts = curvePoints.get(id);
      return pts ? [{ kind: "poly", points: pts, closed: closedOf.get(id) ?? false }] : [];
    },
    pieces: (id: number) => curvePieces.get(id) ?? null,
    skipped: {},
  } as unknown as CurveReader;
  return { surfaces, line, className, curves, mm: 0.5 + rnd() * 1000 };
}

const FILES = Number(process.env.IFC_LOOP_FILES ?? 1200);
const files = Array.from({ length: FILES }, (_, i) => makeFile(1000 + i));

// reference: the surfaces one at a time, with the module off (the TypeScript body of every loop)
await wasm.use(null);
const reference = files.map((f) => f.surfaces.map((s) => surfaceArea(s, f.line, f.className, f.curves, f.mm)));

// batched: the collecting pass, one batch per kind, then the reading pass, with the module on
await wasm.use(readFileSync(new URL("../ifc.wasm", import.meta.url)));
let diffs = 0;
let first = "";
let surfacesCompared = 0;
for (let i = 0; i < files.length; i++) {
  const f = files[i];
  const la = new LoopAreas();
  for (const s of f.surfaces) surfaceArea(s, f.line, f.className, f.curves, f.mm, la);
  la.measure(f.curves);
  const got = f.surfaces.map((s) => surfaceArea(s, f.line, f.className, f.curves, f.mm, la));
  got.forEach((g, k) => {
    surfacesCompared++;
    if (!isDeepStrictEqual(g, reference[i][k])) {
      diffs++;
      if (!first) first = `file ${i} surface ${k}: ${JSON.stringify(g)} against ${JSON.stringify(reference[i][k])}`;
    }
  });
}
const moduleOn = wasm.inUse();
console.log(`${moduleOn ? "ok  " : "FAIL"} the module is in use for the batches`);
console.log(`${diffs === 0 ? "ok  " : "FAIL"} ${surfacesCompared.toLocaleString("en")} surfaces in ${FILES.toLocaleString("en")} made-up files agree with the single-call reading${first ? `: ${first}` : ""}`);
