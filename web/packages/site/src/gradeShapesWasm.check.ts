// Checks site.wasm (the Rust in ../rust/src/grade_shapes.rs, module 4, ops 451 to 455) against gradeShapes.ts's TypeScript
// bodies (the *Ts exports): the same values to the bit, on seeded made-up grades: every pair of grade parameters, figures
// of every shape (zero and negative lengths included), and grade sets whose ends share places on a small grid, with
// repeated ids, detached grades, and every combination of checks. Every case must be answered by the module (wasm.strict
// does not hand it back) and must match. Then times the TypeScript against the module on a long grade set. Run from web/:
//   npx tsx packages/site/src/gradeShapesWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import {
  criticalGrades,
  criticalGradesTs,
  endsAt,
  endsAtTs,
  GRADE_PARAMETERS,
  gradeFigures,
  gradeFiguresTs,
  networkOf,
  networkOfTs,
  solveGrade,
  solveGradeTs,
  type GradeChecks,
  type GradeLine,
} from "./gradeShapes.ts";

let failures = 0;
let cases = 0;
let nonEmpty = 0;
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

/** Whether the module answers this raw input (wasm.strict throws where it hands the input back). */
function answers(op: number, input: unknown[]): boolean {
  try {
    wasm.strict(op, input);
    return true;
  } catch {
    return false;
  }
}

function size(x: unknown): number {
  if (Array.isArray(x)) return x.length;
  if (x instanceof Set) return x.size;
  if (typeof x === "number") return x !== 0 ? 1 : 0;
  return x === null || x === undefined ? 0 : 1;
}

function agree<T>(what: string, op: number, raw: unknown[], run: () => T, ts: () => T): T {
  cases++;
  check(answers(op, raw), `${what}: site.wasm answers (not handed back)`);
  const a = run();
  const b = ts();
  check(same(a, b), `${what}: module and TypeScript agree`);
  if (size(b) > 0) nonEmpty++;
  return b;
}

/** The grades as the module takes them (see grade_shapes.rs): the id's code, a, b, e1, e2 and detached, eight to a grade. */
function rawLines(lines: readonly GradeLine[]): Float64Array {
  const codes = new Map<string, number>();
  for (const g of lines) if (!codes.has(g.id)) codes.set(g.id, codes.size);
  const f = new Float64Array(lines.length * 8);
  lines.forEach((g, i) => f.set([codes.get(g.id) ?? -1, g.a.x, g.a.y, g.b.x, g.b.y, g.e1, g.e2, g.detached ? 1 : 0], i * 8));
  return f;
}
function rawChecks(c: GradeChecks): number[] {
  return [c.slope ? 1 : 0, c.slope?.min ?? 0, c.slope?.max ?? 0, c.elevation ? 1 : 0, c.elevation?.min ?? 0, c.elevation?.max ?? 0, c.intersections ? 1 : 0];
}
function codeOf(lines: readonly GradeLine[], id: string): number {
  const seen: string[] = [];
  for (const g of lines) if (!seen.includes(g.id)) seen.push(g.id);
  return seen.indexOf(id);
}

// solveGrade: every pair of parameters (the same one included), three sets of figures each, zero and negative lengths
for (let i = 0; i < GRADE_PARAMETERS.length; i++) {
  for (let j = 0; j < GRADE_PARAMETERS.length; j++) {
    for (let k = 0; k < 3; k++) {
      const rand = prng(7000 + i * 100 + j * 10 + k);
      const fv = (rand() - 0.5) * 40;
      const sv = (rand() - 0.5) * 40;
      const length = k === 0 ? 0 : (rand() - 0.2) * 200;
      const [p, q] = [GRADE_PARAMETERS[i], GRADE_PARAMETERS[j]];
      agree(`solveGrade ${p} ${q} (${k})`, 451, [i, fv, j, sv, length], () => solveGrade(p, fv, q, sv, length), () => solveGradeTs(p, fv, q, sv, length));
    }
  }
}

// gradeFigures: made-up rises, runs and lengths of every kind
for (let c = 0; c < 60; c++) {
  const rand = prng(8000 + c);
  const e1 = (rand() - 0.5) * 60;
  const e2 = c % 5 === 0 ? e1 : (rand() - 0.5) * 60;
  const length = c % 7 === 0 ? 0 : c % 11 === 0 ? -(rand() * 50) : rand() * 300;
  agree(`gradeFigures ${c}`, 452, [e1, e2, length], () => gradeFigures(e1, e2, length), () => gradeFiguresTs(e1, e2, length));
}

/** A made-up grade set: ends on a small grid so that ends share places, repeated ids, detached grades. */
function gradesOf(rand: () => number, n: number, idPool: number, scale: number): GradeLine[] {
  const out: GradeLine[] = [];
  for (let i = 0; i < n; i++) {
    const a = { x: Math.floor(rand() * 6) * scale, y: Math.floor(rand() * 6) * scale };
    const b = { x: Math.floor(rand() * 6) * scale, y: Math.floor(rand() * 6) * scale };
    const e1 = (rand() - 0.3) * 30;
    const e2 = (rand() - 0.3) * 30;
    out.push({ id: `g${Math.floor(rand() * idPool)}`, a, b, e1, e2, detached: rand() < 0.1 ? true : undefined });
  }
  return out;
}

const CHECKS: GradeChecks[] = [
  { slope: null, elevation: null, intersections: false },
  { slope: { min: 0, max: 8 }, elevation: null, intersections: false },
  { slope: null, elevation: { min: 0, max: 20 }, intersections: true },
  { slope: { min: 1, max: 4 }, elevation: { min: -2, max: 12 }, intersections: true },
];

// criticalGrades: sets of 0 to 25 grades, checks of every combination
for (let c = 0; c < 48; c++) {
  const rand = prng(9000 + c);
  const lines = gradesOf(rand, Math.floor(rand() * 26), c % 3 === 0 ? 4 : 30, c % 4 === 0 ? 1e-3 : c % 4 === 1 ? 1e3 : 10);
  const checks = CHECKS[c % CHECKS.length];
  const label = `criticalGrades ${c} (${lines.length} grades, check ${c % CHECKS.length})`;
  agree(label, 453, [rawLines(lines), rawChecks(checks)], () => [...criticalGrades(lines, checks)], () => [...criticalGradesTs(lines, checks)]);
}

// networkOf and endsAt: each grade's network, a missing id, and the ends in a place
for (let c = 0; c < 40; c++) {
  const rand = prng(12000 + c);
  const lines = gradesOf(rand, 2 + Math.floor(rand() * 30), c % 2 === 0 ? 8 : 25, 10);
  const id = c % 9 === 8 ? "missing" : lines[Math.floor(rand() * lines.length)].id;
  agree(`networkOf ${c} (${id})`, 454, [rawLines(lines), codeOf(lines, id)], () => networkOf(lines, id).map((g) => g.id), () => networkOfTs(lines, id).map((g) => g.id));
  const at: Pt = { x: Math.floor(rand() * 6) * 10, y: Math.floor(rand() * 6) * 10 };
  const except = c % 7 === 6 ? "missing" : lines[Math.floor(rand() * lines.length)].id;
  agree(`endsAt ${c} (${except})`, 455, [rawLines(lines), Float64Array.of(at.x, at.y), codeOf(lines, except)], () => endsAt(lines, at, except), () => endsAtTs(lines, at, except));
}

// The timing: a long set of grades (300, with every check on) and a long chain of grades (3,000 joined ends).
function timed(f: () => unknown, times = 5): number {
  f();
  const t0 = performance.now();
  for (let i = 0; i < times; i++) f();
  return (performance.now() - t0) / times;
}
const rand = prng(31);
const many = gradesOf(rand, 300, 300, 1);
const everything: GradeChecks = { slope: { min: 0, max: 5 }, elevation: { min: 0, max: 20 }, intersections: true };
const tsCritical = timed(() => criticalGradesTs(many, everything));
const wasmCritical = timed(() => criticalGrades(many, everything));
const chain: GradeLine[] = Array.from({ length: 3000 }, (_, i) => ({ id: `c${i}`, a: { x: i, y: 0 }, b: { x: i + 1, y: 0 }, e1: 0, e2: 1 }));
const tsNet = timed(() => networkOfTs(chain, "c0"), 3);
const wasmNet = timed(() => networkOf(chain, "c0"), 3);
check([...criticalGradesTs(many, everything)].join() === [...criticalGrades(many, everything)].join(), "the long set's critical grades agree");
check(networkOfTs(chain, "c0").length === networkOf(chain, "c0").length, "the chain's network agrees");

console.log(`site grade checks: ${cases} cases, ${nonEmpty} non-empty, ${failures} failures`);
console.log(`timing (ms per call): criticalGrades (300 grades, all checks) TypeScript ${tsCritical.toFixed(3)}, module ${wasmCritical.toFixed(3)}; networkOf (3,000 chained) TypeScript ${tsNet.toFixed(3)}, module ${wasmNet.toFixed(3)}`);
if (failures > 0) process.exit(1);
