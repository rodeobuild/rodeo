// Checks building.wasm (the Rust in ../rust, module 1: roof_face.rs, ops 101 to 106) against roofFaceShapes.ts's TypeScript
// bodies (cleanRingTs, splitHolesTs, buildRoofFaceTs, roofFaceProblemTs, pitchThroughTs, sideOfTs): the same values to
// the bit, on seeded made-up roofs: rectangles, L and T shapes, star-shaped rings of up to 200 points, holes, hips and
// gables (every eave and hole cut), mixed pitches, tiny and huge spans, collinear and repeated points, and the
// TypeScript's own refusals. Then times the TypeScript against the module on a 200-point roof outline. Run from web/:
//   npx tsx packages/building/src/roofFaceShapesWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure building.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import type { Pt } from "@rodeo.build/vwx";
import { HandedToTypeScript } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import {
  buildRoofFaceTs,
  cleanRingTs,
  flatPoints,
  pitchThroughTs,
  roofFaceProblemTs,
  sideOfTs,
  specArgs,
  splitHolesTs,
  type EaveCut,
  type HoleCut,
  type RoofFaceSpec,
} from "./roofFaceShapes.ts";

let failures = 0;
let cases = 0;
let nonEmpty = 0;
let refused = 0;
let handed = 0;
let faceCount = 0;
const answers: Record<string, number> = {};
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../building.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `building.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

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

const HANDED: symbol = Symbol("handed");
/** A strict call's answer, or HANDED when the module hands its input to the TypeScript. */
function strictOr(op: number, input: unknown[]): unknown {
  try {
    return wasm.strict(op, input);
  } catch (err) {
    if (err instanceof HandedToTypeScript) return HANDED;
    throw err;
  }
}

/** The TypeScript's answer, or undefined when it throws (the case is then left out). */
function tsOr<T>(f: () => T): T | undefined {
  try {
    return f();
  } catch {
    return undefined;
  }
}

/** A made-up ring of `n` corners round a centre, with radii that wander: a simple polygon, either way round. */
function starRing(rand: () => number, n: number, cx: number, cy: number, r: number): Pt[] {
  const out: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const rr = r * (0.7 + 0.3 * rand());
    out.push({ x: cx + Math.cos(a) * rr, y: cy + Math.sin(a) * rr });
  }
  return rand() < 0.5 ? out.reverse() : out;
}

function rect(x0: number, y0: number, w: number, h: number, ccw = true): Pt[] {
  const r = [
    { x: x0, y: y0 },
    { x: x0 + w, y: y0 },
    { x: x0 + w, y: y0 + h },
    { x: x0, y: y0 + h },
  ];
  return ccw ? r : r.reverse();
}

const LSHAPE: Pt[] = [
  { x: 0, y: 0 },
  { x: 8000, y: 0 },
  { x: 8000, y: 3000 },
  { x: 4000, y: 3000 },
  { x: 4000, y: 9000 },
  { x: 0, y: 9000 },
];
const TSHAPE: Pt[] = [
  { x: 0, y: 0 },
  { x: 9000, y: 0 },
  { x: 9000, y: 2500 },
  { x: 6000, y: 2500 },
  { x: 6000, y: 7000 },
  { x: 3000, y: 7000 },
  { x: 3000, y: 2500 },
  { x: 0, y: 2500 },
];

const EAVES: EaveCut[] = ["vertical", "horizontal", "double", "square"];
const HOLES: HoleCut[] = ["vertical", "splayed", "square"];

/** A spec over `outline`: an axis along one of its edges (or a random line), a side, a pitch, a thickness, the cuts. */
function randomSpec(rand: () => number, outline: Pt[], holes: Pt[][], scale: number): RoofFaceSpec {
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]!;
  let axis: [Pt, Pt];
  const k = Math.floor(rand() * outline.length);
  if (rand() < 0.6) axis = [outline[k]!, outline[(k + 1) % outline.length]!];
  else axis = [{ x: rand() * scale, y: rand() * scale }, { x: rand() * scale, y: rand() * scale }];
  return {
    outline,
    holes,
    axis,
    side: rand() < 0.5 ? 1 : -1,
    pitch: 0.1 + rand() * 1.3,
    axisZ: rand() * 3000,
    thickness: 150 + rand() * 250,
    eave: pick(EAVES),
    vertical: pick([0, 50, 300, 1200, rand() * 500]),
    hole: pick(HOLES),
  };
}

function checkRing(ring: Pt[], tol: number, label: string): void {
  const want = cleanRingTs(ring, tol);
  cases++;
  const got = strictOr(101, [flatPoints(ring), tol]);
  if (got === HANDED) return void handed++;
  check(same(got, want), `cleanRing ${label}`);
  const split = splitHolesTs(ring, tol);
  const gotSplit = strictOr(102, [flatPoints(ring), tol]);
  if (gotSplit === HANDED) return void handed++;
  check(same(gotSplit, split), `splitHoles ${label}`);
}

function checkSpec(s: RoofFaceSpec, label: string): void {
  const want = tsOr(() => buildRoofFaceTs(s));
  const problem = tsOr(() => roofFaceProblemTs(s));
  if (want === undefined || problem === undefined) return;
  cases++;
  const args = specArgs(s);
  const gotProblem = strictOr(104, args);
  if (gotProblem === HANDED) return void handed++;
  check(same(gotProblem, problem), `roofFaceProblem ${label}`);
  if (problem !== null) {
    refused++;
    answers[problem] = (answers[problem] ?? 0) + 1;
    return;
  }
  const got = strictOr(103, args);
  if (got === HANDED) return void handed++;
  check(same(got, want), `buildRoofFace ${label}`);
  if (want) {
    nonEmpty++;
    faceCount += want.faces.length;
  }
}

const rand = prng(0xfacade);
// rings: rectangles, L and T shapes, star-shaped rings, with repeated and collinear points
for (const tol of [1e-6, 1e-3]) {
  checkRing(rect(0, 0, 4000, 3000), tol, "rect");
  checkRing(LSHAPE, tol, "L");
  checkRing(TSHAPE, tol, "T");
  checkRing([...rect(0, 0, 4000, 3000), { x: 0, y: 0 }], tol, "closed rect");
  checkRing([{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 5, y: 0 }, { x: 5, y: 0 }, { x: 5, y: 5 }, { x: 0, y: 5 }], tol, "repeated");
  checkRing([{ x: 0, y: 0 }, { x: 1000, y: 0 }, { x: 2000, y: 0 }, { x: 2000, y: 2000 }, { x: 0, y: 2000 }], tol, "collinear");
}
for (let k = 0; k < 60; k++) {
  const n = 3 + Math.floor(rand() * 197);
  checkRing(starRing(rand, n, 0, 0, 1000 + rand() * 9000), rand() < 0.5 ? 1e-6 : 1e-2, `star ${n} #${k}`);
}

// the holes of a roof: each inside the outline, each a rectangle or a star
for (let k = 0; k < 40; k++) {
  const w = 1000 + rand() * 9000;
  const h = 1000 + rand() * 9000;
  const outline = rect(0, 0, w, h, rand() < 0.5);
  const holes: Pt[][] = [];
  const count = Math.floor(rand() * 3);
  for (let i = 0; i < count; i++) holes.push(rand() < 0.5 ? rect(w * 0.2 + i * 50, h * 0.2, w * 0.2, h * 0.2, rand() < 0.5) : starRing(rand, 3 + Math.floor(rand() * 9), w * 0.5, h * 0.5, Math.min(w, h) * 0.15));
  checkRing(outline, 1e-6, `roof ring ${k}`);
  for (let s = 0; s < 3; s++) checkSpec(randomSpec(rand, outline, holes, Math.max(w, h)), `roof ${k}.${s}`);
}

// the specs: outlines of several kinds, every cut, mixed pitches, tiny and huge spans
const shapes: [string, Pt[]][] = [
  ["rect", rect(0, 0, 6000, 4000)],
  ["L", LSHAPE],
  ["T", TSHAPE],
  ["tiny", rect(0, 0, 40, 30)],
  ["huge", rect(0, 0, 200000, 120000)],
  ["star", starRing(rand, 40, 0, 0, 5000)],
];
for (const [name, outline] of shapes) {
  for (let k = 0; k < 40; k++) {
    const hole = rand() < 0.3 ? [rect(300, 300, 500, 500)] : [];
    checkSpec(randomSpec(rand, outline, hole, 6000), `${name} #${k}`);
  }
}
// fixed specs: a hip roof on a rectangle (double eave, fascia and soffit), a pitch too steep, a thickness of nothing
const rectOutline = rect(0, 0, 6000, 4000);
const hip: RoofFaceSpec = { outline: rectOutline, holes: [], axis: [{ x: 0, y: 2000 }, { x: 6000, y: 2000 }], side: 1, pitch: 0.5, axisZ: 2700, thickness: 200, eave: "double", vertical: 150, hole: "splayed" };
checkSpec(hip, "hip double");
checkSpec({ ...hip, eave: "vertical" }, "hip vertical");
checkSpec({ ...hip, eave: "horizontal", side: -1 }, "hip horizontal low side");
checkSpec({ ...hip, pitch: 1.6 }, "steep");
checkSpec({ ...hip, thickness: 0 }, "no thickness");
checkSpec({ ...hip, eave: "double", vertical: -1 }, "negative vertical");
checkSpec({ ...hip, axis: [{ x: 0, y: 0 }, { x: 0, y: 0 }] }, "no axis");
checkSpec({ ...hip, outline: [{ x: 0, y: 0 }, { x: 1, y: 0 }] }, "two sides");
checkSpec({ ...hip, eave: "double", vertical: 1e9 }, "huge fascia");

// points: pitch and side from clicks, against the TypeScript
for (let k = 0; k < 200; k++) {
  const axis: [Pt, Pt] = [{ x: rand() * 6000, y: rand() * 4000 }, { x: rand() * 6000, y: rand() * 4000 }];
  const at: Pt = { x: rand() * 6000, y: rand() * 4000 };
  const rise = (rand() - 0.5) * 2000;
  cases++;
  const want = tsOr(() => pitchThroughTs(axis, at, rise));
  const got = strictOr(105, [flatPoints(axis), flatPoints([at]), rise]);
  if (got === HANDED) handed++;
  else if (want !== undefined) check(same(got, want), `pitchThrough ${k}`);
  const wantSide = sideOfTs(axis, at);
  const gotSide = strictOr(106, [flatPoints(axis), flatPoints([at])]);
  if (gotSide === HANDED) handed++;
  else check(same(gotSide, wantSide), `sideOf ${k}`);
}

console.log(`roof face: ${cases} cases checked (${nonEmpty} roofs built, ${refused} refused, ${handed} handed to the TypeScript, ${faceCount} faces); refusals ${JSON.stringify(answers)}`);

// Timing: a 200-point roof outline with a hole, buildRoofFace TypeScript against the module, best of five, 20 calls a round.
{
  const outline = starRing(rand, 200, 0, 0, 9000);
  const hole = starRing(rand, 12, 0, 0, 2000);
  const spec: RoofFaceSpec = { outline, holes: [hole], axis: [outline[0]!, outline[1]!], side: 1, pitch: 0.45, axisZ: 2700, thickness: 200, eave: "double", vertical: 150, hole: "splayed" };
  const time = (f: () => unknown): number => {
    let best = Infinity;
    for (let r = 0; r < 5; r++) {
      const t0 = performance.now();
      for (let i = 0; i < 20; i++) f();
      best = Math.min(best, (performance.now() - t0) / 20);
    }
    return best;
  };
  const args = specArgs(spec);
  const tsBuild = time(() => buildRoofFaceTs(spec));
  const wasmBuild = time(() => wasm.strict(103, args));
  const tsClean = time(() => cleanRingTs(outline, 1e-6));
  const wasmClean = time(() => wasm.strict(101, [flatPoints(outline), 1e-6]));
  const tsSplit = time(() => splitHolesTs(outline, 1e-6));
  const wasmSplit = time(() => wasm.strict(102, [flatPoints(outline), 1e-6]));
  console.log(`timing, a 200-point roof outline with a hole: buildRoofFace ${(tsBuild * 1000).toFixed(1)} µs TypeScript against ${(wasmBuild * 1000).toFixed(1)} µs module; cleanRing ${(tsClean * 1000).toFixed(1)} against ${(wasmClean * 1000).toFixed(1)}; splitHoles ${(tsSplit * 1000).toFixed(1)} against ${(wasmSplit * 1000).toFixed(1)}`);
}

console.log(failures ? `${failures} failures` : `roof face: all ${cases} cases agree with the TypeScript`);
process.exit(failures ? 1 : 0);
