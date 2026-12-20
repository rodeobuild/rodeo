// Checks site.wasm's irrigation builders (the Rust in ../rust/src/irrigation_shapes.rs, module 11, ops 1101 to 1108) against
// the TypeScript they replace (irrigationShapes.ts's *Ts bodies), the same values to the bit: outlets of every type, arc
// and rotation, coverage on and off, with sizes of zero and negative; outlets along a path and in an area under every
// spacing mode, with values of zero, negative, tiny, fractional and huge; the pipe with and without its flow arrow and
// its diameter label; the valve, point of connection and controller symbols; and drip rows over made-up outlines. Each
// case must be answered by the module (wasm.strict does not hand it back) and must match the TypeScript, messages
// included. The labels are the TypeScript's: the pipe's label place and angle are checked against its text. Then times
// the TypeScript against the module on typical objects. Run from web/:
//   npx tsx packages/site/src/irrigationShapesWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import { flatPts2 } from "./siteModelShapes.ts";
import {
  controller,
  controllerTs,
  dripRows,
  dripRowsTs,
  drawingOf,
  irrigationPipe,
  irrigationPipeTs,
  outletOpts,
  outlets,
  outletsAlong,
  outletsAlongTs,
  outletsArray,
  outletsArrayTs,
  outletsOf,
  outletsTs,
  outletProblem,
  pointOfConnection,
  pointOfConnectionTs,
  spacingOpts,
  spacingProblem,
  valve,
  valveTs,
  type Outlet,
  type OutletAt,
  type OutletType,
  type Spacing,
  type SpacingMode,
  type SymbolRotation,
} from "./irrigationShapes.ts";
import { polylinesOf } from "./curbShapes.ts";

let failures = 0;
let cases = 0;
let nonEmpty = 0;
let handed = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../site.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `site.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Two values the same to the bit (NaN and -0 included), arrays and objects with the same keys in order. */
function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number") return Object.is(a, b);
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
  return ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

const TYPES: OutletType[] = ["spray", "rotor", "emitter"];
const ROTATIONS: SymbolRotation[] = ["none", "coverage"];
const MODES: SpacingMode[] = ["overlap", "fixed", "fitDistance", "fitOverlap", "count"];

const BASE_OUTLET: Outlet = { type: "spray", radius: 6, arc: 180, coverage: true, rotation: "coverage" };

/** Made-up sizes: mostly ordinary, sometimes zero, negative, tiny or large. */
function size(r: () => number, lo: number, hi: number): number {
  const pick = r();
  if (pick < 0.05) return 0;
  if (pick < 0.1) return -(lo + r() * hi);
  if (pick < 0.13) return 1e-9 + r() * 1e-7;
  if (pick < 0.16) return 1e6 * (1 + r());
  return lo + r() * (hi - lo);
}

function randomPath(r: () => number, maxN = 8): Pt[] {
  const n = Math.floor(r() * (maxN + 1));
  const scale = r() < 0.1 ? 1e-6 : r() < 0.1 ? 1e4 : 5 + r() * 60;
  const pts: Pt[] = [];
  for (let i = 0; i < n; i++) {
    if (r() < 0.1 && i > 0) pts.push({ ...pts[i - 1]! });
    else pts.push({ x: (r() - 0.4) * scale, y: (r() - 0.5) * scale });
  }
  return pts;
}

/** Outlet options made up: every type, arcs from none to a whole turn, zero and negative radii. */
function randomOutlet(r: () => number): Outlet {
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
  return {
    type: pick(TYPES),
    radius: size(r, 1, 12),
    arc: r() < 0.2 ? 360 : r() < 0.1 ? -20 : size(r, 1, 359),
    coverage: r() < 0.7,
    rotation: pick(ROTATIONS),
  };
}

function randomSpacing(r: () => number): Spacing {
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
  const mode = pick(MODES);
  const value = mode === "count" ? (r() < 0.2 ? 1 : Math.floor(r() * 12) + (r() < 0.1 ? 0 : 1)) : size(r, 0.5, 80);
  return { mode, value, offset: r() < 0.5 ? 0 : size(r, -3, 6) };
}

/** A made-up outline: a rectangle, a triangle, a random polygon, or a degenerate one. */
function randomOutline(r: () => number): Pt[] {
  const kind = Math.floor(r() * 5);
  const w = size(r, 5, 60);
  const h = size(r, 5, 40);
  if (kind === 0) return [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }];
  if (kind === 1) return [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w / 3, y: h }];
  if (kind === 2) return [{ x: 0, y: 0 }, { x: w, y: 0 }];
  if (kind === 3) return randomPath(r, 7);
  return [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: 0 }];
}

// outlets (the whole list at once, the module's answer against the TypeScript)
function runOutlets(list: OutletAt[], o: Outlet, sz: number, what: string): void {
  cases++;
  const ts = outletsTs(list, o, sz);
  check(same(outlets(list, o, sz), ts), `${what}: outlets() matches outletsTs`);
  const flat = new Float64Array(list.length * 3);
  list.forEach(({ at: c, dir }, i) => {
    flat[3 * i] = c.x;
    flat[3 * i + 1] = c.y;
    flat[3 * i + 2] = dir;
  });
  let raw: unknown;
  try {
    raw = wasm.strict(1101, [flat, outletOpts(o), sz]);
  } catch {
    handed++;
    return;
  }
  check(same(drawingOf(raw), ts), `${what}: module matches outletsTs`);
  if (ts.outlines.length || ts.lines.length || ts.circles.length || ts.filled.length) nonEmpty++;
}

for (const type of TYPES)
  for (const rotation of ROTATIONS)
    for (const arc of [360, 180, 90, 1e-3, 0])
      for (const coverage of [false, true])
        for (const sz of [0, 1, 3.5, -2]) {
          const list: OutletAt[] = [
            { at: { x: 0, y: 0 }, dir: 0 },
            { at: { x: 12.5, y: -3 }, dir: Math.PI / 2 },
            { at: { x: -4, y: 7 }, dir: -2.1 },
          ];
          runOutlets(list, { ...BASE_OUTLET, type, rotation, arc, coverage, radius: 6 }, sz, `outlets ${type}/${rotation}/${arc}/${coverage}/${sz}`);
        }
for (let seed = 1; seed <= 600; seed++) {
  const r = prng(seed * 911);
  const n = Math.floor(r() * 7);
  const list: OutletAt[] = Array.from({ length: n }, () => ({ at: { x: (r() - 0.5) * 80, y: (r() - 0.5) * 80 }, dir: r() * 6.3 - 3 }));
  runOutlets(list, randomOutlet(r), size(r, 0, 4), `outlets random seed ${seed}`);
}
runOutlets([], BASE_OUTLET, 2, "outlets none");

// outletsAlong: a path under every spacing mode, the module's answer against the TypeScript (or the message)
function runAlong(path: Pt[], o: Outlet, s: Spacing, what: string): void {
  cases++;
  const problem = outletProblem(o) ?? spacingProblem(s, o.radius);
  const ts = outletsAlongTs(path, o, s);
  check(same(outletsAlong(path, o, s), ts), `${what}: outletsAlong() matches outletsAlongTs`);
  if (problem) {
    check(same(ts, problem), `${what}: the problem message`);
    return;
  }
  let raw: unknown;
  try {
    raw = wasm.strict(1102, [flatPts2(path), outletOpts(o), spacingOpts(s)]);
  } catch {
    handed++;
    return;
  }
  check(same(outletsOf(raw), ts), `${what}: module matches outletsAlongTs`);
  if (typeof ts !== "string") nonEmpty++;
}

const ALONG_PATHS: Pt[][] = [
  [],
  [{ x: 0, y: 0 }],
  [{ x: 0, y: 0 }, { x: 0, y: 0 }],
  [{ x: 0, y: 0 }, { x: 40, y: 0 }],
  [{ x: 0, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 25 }],
  [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 9 }, { x: 2, y: 9 }],
];
for (const path of ALONG_PATHS)
  for (const mode of MODES)
    for (const value of [0, 0.5, 2, 3, 1, 50, 1e6, -1]) {
      runAlong(path, BASE_OUTLET, { mode, value, offset: 1.5 }, `along ${path.length}/${mode}/${value}`);
    }
for (let seed = 1; seed <= 900; seed++) {
  const r = prng(seed * 1543);
  runAlong(randomPath(r, 9), randomOutlet(r), randomSpacing(r), `along random seed ${seed}`);
}

// outletsArray: an area under every spacing mode, square and triangular rows
function runArray(outline: Pt[], o: Outlet, s: Spacing, tri: boolean, what: string): void {
  cases++;
  const problem = outletProblem(o) ?? spacingProblem(s, o.radius);
  const ts = outletsArrayTs(outline, o, s, tri);
  check(same(outletsArray(outline, o, s, tri), ts), `${what}: outletsArray() matches outletsArrayTs`);
  if (problem) {
    check(same(ts, problem), `${what}: the problem message`);
    return;
  }
  let raw: unknown;
  try {
    raw = wasm.strict(1103, [flatPts2(outline), outletOpts(o), spacingOpts(s), tri ? 1 : 0]);
  } catch {
    handed++;
    return;
  }
  check(same(outletsOf(raw), ts), `${what}: module matches outletsArrayTs`);
  if (typeof ts !== "string") nonEmpty++;
}

const AREAS: Pt[][] = [
  [{ x: 0, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 20 }, { x: 0, y: 20 }],
  [{ x: 0, y: 0 }, { x: 30, y: 0 }, { x: 10, y: 25 }],
  [{ x: 0, y: 0 }, { x: 4, y: 0 }],
  [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 12, y: 0 }, { x: 12, y: 0 }],
  [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }],
];
for (const area of AREAS)
  for (const mode of MODES)
    for (const value of [0, 1, 2.5, 8, 60, 1e6, -2])
      for (const tri of [false, true])
        runArray(area, BASE_OUTLET, { mode, value, offset: 0 }, tri, `area ${area.length}/${mode}/${value}/${tri}`);
for (let seed = 1; seed <= 900; seed++) {
  const r = prng(seed * 2221);
  runArray(randomOutline(r), randomOutlet(r), randomSpacing(r), r() < 0.5, `area random seed ${seed}`);
}

// irrigationPipe: the pipe's line and arrow, and its label's place and angle (the text itself is TypeScript's)
const PIPE_PATHS: Pt[][] = [
  [],
  [{ x: 0, y: 0 }],
  [{ x: 3, y: 3 }, { x: 3, y: 3 }],
  [{ x: 0, y: 0 }, { x: 10, y: 0 }],
  [{ x: 0, y: 0 }, { x: -10, y: 2 }, { x: -10, y: -8 }],
  [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 4, y: -6 }, { x: -2, y: -9 }],
];
for (const path of PIPE_PATHS)
  for (const flow of [false, true])
    for (const sz of [0, 2, 150, -1])
      for (const diameter of ["", "  ", " DN50 "]) {
        cases++;
        const p = { kind: "main" as const, flowDirection: flow, diameter };
        const ts = irrigationPipeTs(path, p, sz);
        check(same(irrigationPipe(path, p, sz), ts), `pipe ${path.length}/${flow}/${sz}/${diameter}: irrigationPipe() matches irrigationPipeTs`);
        let raw: unknown;
        try {
          raw = wasm.strict(1104, [flatPts2(path), flow ? 1 : 0, sz]);
        } catch {
          handed++;
          continue;
        }
        const v = raw as [number, unknown, number[]];
        const tsNoLabel = irrigationPipeTs(path, { kind: "main", flowDirection: flow, diameter: "" }, sz);
        if (typeof tsNoLabel === "string") {
          check(v[0] === 1 && v[1] === tsNoLabel, `pipe ${path.length}/${flow}/${sz}: the message`);
          continue;
        }
        check(v[0] === 0 && same(drawingOf(v[1]), tsNoLabel), `pipe ${path.length}/${flow}/${sz}/${JSON.stringify(diameter)}: module matches irrigationPipeTs`);
        if (typeof ts !== "string" && ts.texts.length === 1) {
          const t = ts.texts[0]!;
          check(same(t.at, { x: v[2]![0], y: v[2]![1] }) && same(t.angle, v[2]![2]), `pipe ${path.length}/${flow}/${sz}/${JSON.stringify(diameter)}: the label's place and angle`);
        }
        if (typeof ts !== "string") nonEmpty++;
      }

// the valve, point of connection and controller symbols, the module's answer against the TypeScript
for (const sz of [0, 1, 4.5, -3, 1e4]) {
  for (const [name, routed, tsBody, op] of [
    ["valve", valve, valveTs, 1105],
    ["pointOfConnection", pointOfConnection, pointOfConnectionTs, 1106],
    ["controller", controller, controllerTs, 1107],
  ] as const) {
    for (const label of ["", " A1 "]) {
      cases++;
      const ts = tsBody(sz, label);
      check(same(routed(sz, label), ts), `${name} ${sz} ${JSON.stringify(label)}: routed matches its TypeScript`);
      let raw: unknown;
      try {
        raw = wasm.strict(op, [sz]);
      } catch {
        handed++;
        continue;
      }
      const bare = tsBody(sz, "");
      check(same(drawingOf(raw), bare), `${name} ${sz}: module matches its TypeScript`);
      nonEmpty++;
    }
  }
}

// dripRows: made-up outlines under a range of row spacings
for (let seed = 1; seed <= 900; seed++) {
  const r = prng(seed * 3067);
  const outline = seed <= 12 ? AREAS[seed % AREAS.length]! : randomOutline(r);
  const spacing = seed % 7 === 0 ? 0 : seed % 11 === 0 ? -1 : seed % 13 === 0 ? 1e-9 : size(r, 0.3, 4);
  cases++;
  const ts = dripRowsTs(outline, spacing);
  check(same(dripRows(outline, spacing), ts), `drip rows seed ${seed}: dripRows() matches dripRowsTs`);
  let raw: unknown;
  try {
    raw = wasm.strict(1108, [flatPts2(outline), spacing]);
  } catch {
    handed++;
    continue;
  }
  const v = raw as [number, string | [ArrayLike<number>, ArrayLike<number>]];
  if (typeof ts === "string") check(v[0] === 1 && v[1] === ts, `drip rows seed ${seed}: the message`);
  else {
    const l = v[1] as [ArrayLike<number>, ArrayLike<number>];
    check(v[0] === 0 && same(polylinesOf(l[0], l[1]), ts), `drip rows seed ${seed}: module matches dripRowsTs`);
    nonEmpty++;
  }
}

console.log(`irrigation module cases: ${cases}, non-empty: ${nonEmpty}, handed back: ${handed}`);
check(handed === 0, "no case handed back to TypeScript");

// timing: typical objects, TypeScript and module (a 40 by 25 m area of outlets at 100% overlap, a 40 by 25 m drip area at
// 0.5 m rows, and a 60 m pipe with flow)
const area: Pt[] = [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 25 }, { x: 0, y: 25 }];
const spr: Outlet = { type: "spray", radius: 6, arc: 180, coverage: true, rotation: "coverage" };
const sp: Spacing = { mode: "overlap", value: 100, offset: 0 };
function time(run: () => unknown): number {
  for (let i = 0; i < 20; i++) run();
  const reps = 200;
  const t0 = performance.now();
  for (let i = 0; i < reps; i++) run();
  return (performance.now() - t0) / reps;
}
const aTs = time(() => outletsArrayTs(area, spr, sp, false));
const aMod = time(() => outletsArray(area, spr, sp, false));
console.log(`timing outletsArray (ms per call, 40 by 25 m, spray at 100% overlap): TypeScript ${aTs.toFixed(3)}, module ${aMod.toFixed(3)}`);
const dTs = time(() => dripRowsTs(area, 0.5));
const dMod = time(() => dripRows(area, 0.5));
console.log(`timing dripRows (ms per call, 40 by 25 m, 0.5 m rows): TypeScript ${dTs.toFixed(3)}, module ${dMod.toFixed(3)}`);
const pipePath: Pt[] = [{ x: 0, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 30 }];
const pTs = time(() => irrigationPipeTs(pipePath, { kind: "main", flowDirection: true, diameter: "DN50" }, 150));
const pMod = time(() => irrigationPipe(pipePath, { kind: "main", flowDirection: true, diameter: "DN50" }, 150));
console.log(`timing irrigationPipe (ms per call, 60 m pipe with flow and label): TypeScript ${pTs.toFixed(4)}, module ${pMod.toFixed(4)}`);

if (failures) {
  console.log(`${failures} failure(s)`);
  process.exit(1);
}
console.log("irrigationShapes wasm ok");
