// Checks building.wasm (the Rust in ../rust, module 15: adjacency.rs, ops 1501 matrixDrawing and 1502 stackDrawing) against
// adjacencyShapes.ts's TypeScript bodies (matrixDrawingTs, stackDrawingTs): the same drawing to the bit, in the same order, on
// seeded made-up matrices (1 to 10 spaces, links of strength 1 to 18) and stacks (1 to 5 floors, ties in elevation, spaces with
// areas from none to 300, departments shared and unshared, fills that are objects). The stack's fills are kept on the TypeScript
// side as indexes and mapped back (stackRequest, stackOf). Most inputs are valid; a smaller set is invalid (a name that is not a
// string, a department that is not a string, a strength given as a string). Invalid inputs the module hands over must give the
// TypeScript's answer. Then checks the routed exports and times the TypeScript against the module for a typical drawing. Run
// from web/:
//   npx tsx packages/building/src/adjacencyWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure building.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import {
  matrixDrawing,
  matrixDrawingTs,
  matrixOf,
  stackDrawing,
  stackDrawingTs,
  stackOf,
  stackRequest,
  type MatrixCell,
  type StackOptions,
  type StackRow,
} from "./adjacencyShapes.ts";

let failures = 0;
let valid = 0;
let nonEmpty = 0;
let handed = 0;
let refused = 0;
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

/** The TypeScript's answer, or undefined when it throws. */
function tsOr<T>(f: () => T): T | undefined {
  try {
    return f();
  } catch {
    return undefined;
  }
}

const rand = prng(0xad1a);
const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]!;

const NAMES = ["Kitchen", "Living", "Bed 1", "Bath", "", "Hall way", "Café", "Stair Hall", "W.C.", "Mudroom Storage Area Long"];
const DEPTS = ["", "Ops", "Guest", "Admin", "Support"];
const AREAS = [0, 12, 25.5, 40, 80, 150, 300, 33.3];
const areaText = (a: number): string => `${a.toFixed(1)} m²`;

// ---- matrix

function randomMatrix(): { names: string[]; cells: MatrixCell[] } {
  const n = 1 + Math.floor(rand() * 10);
  const names = Array.from({ length: n }, () => pick(NAMES));
  const cells: MatrixCell[] = [];
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      if (rand() < 0.4) cells.push({ i, j, strength: 1 + Math.floor(rand() * 18) });
    }
  }
  return { names, cells };
}

function checkMatrix(names: unknown[], cells: unknown[], th: number, hs: number, ws: number, isValid: boolean): void {
  const args = [names, cells, th, hs, ws];
  const tsOut = tsOr(() => matrixDrawingTs(names as string[], cells as MatrixCell[], th, hs, ws));
  const raw = strictOr(1501, args);
  const routed = tsOr(() => matrixDrawing(names as string[], cells as MatrixCell[], th, hs, ws));
  if (raw === HANDED) {
    handed++;
    check(same(routed, tsOut), `matrix: handed input gives the TypeScript's answer`);
    return;
  }
  if (isValid) {
    valid++;
    if (tsOut && tsOut.lines.length > 0) nonEmpty++;
  }
  check(tsOut !== undefined, `matrix: the TypeScript answers (valid=${isValid})`);
  if (tsOut === undefined) {
    refused++;
    return;
  }
  check(same(matrixOf(raw as never), tsOut), `matrix: module agrees with matrixDrawingTs`);
  check(same(routed, tsOut), `matrix: routed matrixDrawing agrees with matrixDrawingTs`);
}

for (let i = 0; i < 1200; i++) {
  const m = randomMatrix();
  checkMatrix(m.names, m.cells, pick([1.5, 2, 2.5, 3, 4]), pick([0.8, 1, 1.25]), pick([0.5, 1, 2]), true);
}
for (let i = 0; i < 150; i++) {
  const m = randomMatrix();
  if (i % 2 === 0) checkMatrix([...m.names, 7 as unknown as string], m.cells, 2, 1, 1, false);
  else checkMatrix(m.names, m.cells.map((c, k) => (k === 0 ? { ...c, strength: "5" as unknown as number } : c)), 2, 1, 1, false);
}

// ---- stack

interface Fill {
  readonly id: number;
}

function randomStack(): { rows: StackRow<Fill>[]; options: StackOptions } {
  const floors = 1 + Math.floor(rand() * 5);
  const rows: StackRow<Fill>[] = [];
  let k = 0;
  for (let f = 0; f < floors; f++) {
    const spaces = Array.from({ length: Math.floor(rand() * 7) }, () => ({ name: pick(NAMES), department: pick(DEPTS), area: pick(AREAS), fill: { id: k++ } }));
    rows.push({ name: `Level ${f}`, elevation: Math.floor(rand() * 7) - 2, spaces });
  }
  const options: StackOptions = {
    textHeight: pick([1.5, 2, 2.5, 3, 4, 6]),
    heightScale: pick([0.8, 1, 1.25]),
    widthScale: pick([0.5, 1, 1.5]),
    gapScale: pick([0.5, 1, 2]),
    showTotals: rand() < 0.5,
    areaText,
  };
  return { rows, options };
}

function checkStack(rows: StackRow<Fill>[], options: StackOptions, isValid: boolean): void {
  const tsOut = tsOr(() => stackDrawingTs(rows, options));
  const req = stackRequest(rows, options);
  const raw = strictOr(1502, req.args);
  const routed = tsOr(() => stackDrawing(rows, options));
  if (raw === HANDED) {
    handed++;
    check(same(routed, tsOut), `stack: handed input gives the TypeScript's answer`);
    return;
  }
  if (isValid) {
    valid++;
    if (tsOut && tsOut.segments.length > 0) nonEmpty++;
  }
  check(tsOut !== undefined, `stack: the TypeScript answers (valid=${isValid})`);
  if (tsOut === undefined) {
    refused++;
    return;
  }
  check(same(stackOf(raw as never, req.fills), tsOut), `stack: module agrees with stackDrawingTs (fills mapped back)`);
  check(same(routed, tsOut), `stack: routed stackDrawing agrees with stackDrawingTs`);
}

for (let i = 0; i < 1200; i++) {
  const s = randomStack();
  checkStack(s.rows, s.options, true);
}
for (let i = 0; i < 150; i++) {
  const s = randomStack();
  if (i % 2 === 0 && s.rows[0]) {
    const sp = s.rows[0].spaces[0] ?? { name: "X", department: "", area: 10, fill: { id: -1 } };
    checkStack([{ ...s.rows[0], spaces: [{ ...sp, department: 3 as unknown as string }, ...s.rows[0].spaces.slice(1)] }, ...s.rows.slice(1)], s.options, false);
  } else {
    checkStack([{ ...s.rows[0]!, spaces: [{ name: 9 as unknown as string, department: "Ops", area: 20, fill: { id: -2 } }] }], s.options, false);
  }
}

// the typical drawings: routed equals TypeScript, and timings
const typicalNames = ["Kitchen", "Living", "Bed 1", "Bath", "Hall", "Store"];
const typicalCells: MatrixCell[] = [
  { i: 0, j: 1, strength: 9 },
  { i: 0, j: 2, strength: 3 },
  { i: 1, j: 2, strength: 12 },
  { i: 2, j: 3, strength: 5 },
  { i: 1, j: 4, strength: 7 },
  { i: 4, j: 5, strength: 2 },
];
const typicalStack: StackRow<Fill>[] = [
  { name: "Level 1", elevation: 3, spaces: [{ name: "Ground Floor Office", department: "Ops", area: 40, fill: { id: 1 } }, { name: "Kitchen", department: "Guest", area: 25.5, fill: { id: 2 } }, { name: "Stair", department: "", area: 12, fill: { id: 3 } }] },
  { name: "Level 0", elevation: 0, spaces: [{ name: "Bed", department: "Guest", area: 30, fill: { id: 4 } }, { name: "Bath", department: "Guest", area: 8, fill: { id: 5 } }, { name: "Lobby", department: "Ops", area: 60, fill: { id: 6 } }] },
];
const typicalOptions: StackOptions = { textHeight: 2.5, heightScale: 1, widthScale: 1, gapScale: 1, showTotals: true, areaText };
check(same(matrixDrawing(typicalNames, typicalCells, 2.5, 1, 1), matrixDrawingTs(typicalNames, typicalCells, 2.5, 1, 1)), "typical matrix: routed equals TypeScript");
check(same(stackDrawing(typicalStack, typicalOptions), stackDrawingTs(typicalStack, typicalOptions)), "typical stack: routed equals TypeScript");

function time(label: string, f: () => unknown, n: number): void {
  for (let i = 0; i < 200; i++) f();
  let best = Infinity;
  for (let rep = 0; rep < 3; rep++) {
    const t0 = performance.now();
    for (let i = 0; i < n; i++) f();
    best = Math.min(best, (performance.now() - t0) / n);
  }
  console.log(`time ${label}: ${(best * 1000).toFixed(1)} us`);
}
time("matrix, 6 spaces, TypeScript", () => matrixDrawingTs(typicalNames, typicalCells, 2.5, 1, 1), 5000);
time("matrix, 6 spaces, module (routed)", () => matrixDrawing(typicalNames, typicalCells, 2.5, 1, 1), 5000);
time("stack, 2 floors, TypeScript", () => stackDrawingTs(typicalStack, typicalOptions), 5000);
time("stack, 2 floors, module (routed)", () => stackDrawing(typicalStack, typicalOptions), 5000);

console.log(`adjacency: ${valid} valid compared (${nonEmpty} non-empty), ${handed} handed, ${refused} refused by both, ${failures} failures`);
console.log(failures === 0 ? `adjacency matrix and stack: all ${valid} valid and ${handed} handed inputs agree with the TypeScript` : `adjacency matrix and stack: ${failures} FAILED`);
process.exitCode = failures === 0 ? 0 : 1;
