// Checks geom.wasm's unseen parts (module 20, op 2001, rust/src/unseen_parts.rs) against unseenParts.ts's TypeScript body
// (unseenPartsTs), the same values to the bit, and against make2d.ts's maths as main has them (unseenPartsMain.ref.ts). Made-up
// polylines on a coarse grid (so visible and hidden lines lie along each other, which is the case the pass is for) and on
// a fine one, with random polylines, degenerate input (no lines, one point, repeated points, zero-length segments), tiny
// and huge coordinates and tolerances, and non-finite numbers or a tolerance of zero (handed back to the TypeScript). Every
// finite case must be answered by the module. Then times the TypeScript against the module on a large drawing. Run from web/:
//   npx tsx packages/geom/src/unseenPartsWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import type { Pt } from "@rodeo.build/vwx";
import { differ, NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { unseenPartsTs } from "./unseenParts.ts";
import { unseenPartsMain } from "./unseenPartsMain.ref.ts";

let failures = 0;
let cases = 0;
let answered = 0;
let handed = 0;
let linesOut = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../geom.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `geom.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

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

function outcome<T>(f: () => T): { ok: true; value: T } | { ok: false; error: string } {
  try {
    return { ok: true, value: f() };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

const finitePts = (lines: readonly Pt[][]): boolean => lines.every((l) => l.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y)));

/** One case: the TypeScript body and main agree, and the module (when it answers) equals the TypeScript body. */
function agree(what: string, hidden: Pt[][], visible: Pt[][], tol: number): void {
  cases++;
  const ts = outcome(() => unseenPartsTs(hidden, visible, tol));
  const main = outcome(() => unseenPartsMain(hidden, visible, tol));
  check(ts.ok === main.ok && (!ts.ok || main.ok === false || same(ts.value, main.value)), `${what}: TypeScript and main agree (${ts.ok ? differ(ts.value, main.ok ? main.value : []) || "same" : ts.error})`);
  const mod = outcome(() => wasm.strict(2001, [hidden.map(flat), visible.map(flat), tol]));
  if (!mod.ok) {
    handed++;
    check(!(finitePts(hidden) && finitePts(visible) && tol > 0 && Number.isFinite(tol)) || !ts.ok, `${what}: finite input the module hands back, with a TypeScript answer`);
    return;
  }
  answered++;
  check(ts.ok, `${what}: the module answers where the TypeScript throws`);
  if (!ts.ok) return;
  const got = mod.value as Float64Array[];
  const back = got.map((f) => {
    const line: Pt[] = [];
    for (let i = 0; i < f.length; i += 2) line.push({ x: f[i], y: f[i + 1] });
    return line;
  });
  linesOut += back.length;
  check(same(back, ts.value), `${what}: module and TypeScript agree (${differ(back, ts.value) || "same"})`);
  check(NO_WASM !== (mod.value as unknown), `${what}: module answered`);
}

function flat(l: readonly Pt[]): Float64Array {
  const f = new Float64Array(l.length * 2);
  l.forEach((p, i) => {
    f[2 * i] = p.x;
    f[2 * i + 1] = p.y;
  });
  return f;
}

const rand = prng(20261222);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)];

/** A polyline of k points on a grid of `step`, or free. */
function polyline(k: number, step: number | null, scale: number): Pt[] {
  const out: Pt[] = [];
  for (let i = 0; i < k; i++) {
    if (step !== null) out.push({ x: Math.round((rand() * scale) / step) * step, y: Math.round((rand() * scale) / step) * step });
    else out.push({ x: (rand() - 0.5) * scale, y: (rand() - 0.5) * scale });
  }
  return out;
}

const N = 800;
for (let c = 0; c < N; c++) {
  const grid = rand() < 0.6 ? pick([5, 50, 1]) : null;
  const scale = pick([100, 1000, 10000]);
  const tol = pick([0.1, 0.5, 1e-3, 2, 1e-9 * scale]);
  const nv = Math.floor(rand() * 7);
  const nh = Math.floor(rand() * 7);
  const visible = Array.from({ length: nv }, () => polyline(1 + Math.floor(rand() * 5), grid, scale));
  // hidden lines often lie along visible ones (their back rims), with a shift of a fraction of the tolerance
  const hidden = Array.from({ length: nh }, () => {
    if (visible.length && rand() < 0.5) {
      const v = pick(visible);
      const shift = (rand() - 0.5) * tol * 1.5;
      return v.map((p) => ({ x: p.x + shift, y: p.y + (rand() < 0.5 ? 0 : shift) }));
    }
    return polyline(1 + Math.floor(rand() * 5), grid, scale);
  });
  agree(`seeded ${c}`, hidden, visible, tol);
}

// degenerate and edge inputs
const seg = (a: Pt, b: Pt): Pt[] => [a, b];
agree("no lines", [], [], 0.1);
agree("hidden only", [seg({ x: 0, y: 0 }, { x: 10, y: 0 })], [], 0.1);
agree("visible only", [], [seg({ x: 0, y: 0 }, { x: 10, y: 0 })], 0.1);
agree("one point lines", [[{ x: 1, y: 1 }]], [[{ x: 1, y: 1 }]], 0.1);
agree("hidden lies along visible", [seg({ x: 0, y: 0 }, { x: 100, y: 0 })], [seg({ x: 0, y: 0 }, { x: 100, y: 0 })], 0.1);
agree("partly along", [seg({ x: 0, y: 0 }, { x: 100, y: 0 })], [seg({ x: 30, y: 0 }, { x: 60, y: 0 })], 0.1);
agree("two visible overlapping", [seg({ x: 0, y: 0 }, { x: 100, y: 0 })], [seg({ x: 10, y: 0 }, { x: 40, y: 0 }), seg({ x: 30, y: 0 }, { x: 80, y: 0 })], 0.1);
agree("zero-length visible", [seg({ x: 0, y: 0 }, { x: 100, y: 0 })], [seg({ x: 5, y: 0 }, { x: 5, y: 0 })], 0.1);
agree("zero-length hidden", [seg({ x: 3, y: 3 }, { x: 3, y: 3 })], [seg({ x: 0, y: 0 }, { x: 9, y: 9 })], 0.1);
agree("coincident hidden lines", [seg({ x: 0, y: 0 }, { x: 100, y: 0 }), seg({ x: 0, y: 0 }, { x: 100, y: 0 })], [], 0.1);
agree("square drawing", [[{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }, { x: 0, y: 0 }]], [seg({ x: 0, y: 0 }, { x: 100, y: 0 })], 0.1);
agree("tiny coordinates", [seg({ x: 0, y: 0 }, { x: 1e-6, y: 0 })], [seg({ x: 0, y: 1e-7 }, { x: 1e-6, y: 1e-7 })], 1e-9);
agree("huge coordinates", [seg({ x: 0, y: 0 }, { x: 1e9, y: 3e8 })], [seg({ x: 1e8, y: 0 }, { x: 5e8, y: 1.5e8 })], 1e6);
agree("nan point", [seg({ x: NaN, y: 0 }, { x: 10, y: 0 })], [], 0.1);
agree("infinite point", [], [seg({ x: 0, y: 0 }, { x: Infinity, y: 0 })], 0.1);
agree("zero tolerance", [seg({ x: 0, y: 0 }, { x: 10, y: 0 })], [seg({ x: 0, y: 0 }, { x: 5, y: 0 })], 0);
agree("nan tolerance", [seg({ x: 0, y: 0 }, { x: 10, y: 0 })], [], NaN);

// timing: a large drawing, a grid of short lines and their overlaps
const hugeHidden: Pt[][] = [];
const hugeVisible: Pt[][] = [];
for (let i = 0; i < 1500; i++) {
  const x = Math.floor(rand() * 200) * 10;
  const y = Math.floor(rand() * 200) * 10;
  hugeVisible.push(seg({ x, y }, { x: x + 10 * (1 + Math.floor(rand() * 4)), y }));
  hugeHidden.push(seg({ x: x + 2, y }, { x: x + 60, y: y + (rand() < 0.5 ? 0 : 10) }));
}
const hugeArgs = [hugeHidden.map(flat), hugeVisible.map(flat), 0.1] as const;
check(same(wasm.strict(2001, [...hugeArgs]) && (wasm.strict(2001, [...hugeArgs]) as Float64Array[]).map((f) => Array.from(f)), unseenPartsTs(hugeHidden, hugeVisible, 0.1).map((l) => l.flatMap((p) => [p.x, p.y]))), "large drawing: module and TypeScript agree");

function bestOf(f: () => unknown, times = 3, reps = 5): number {
  let best = Infinity;
  for (let t = 0; t < times; t++) {
    const t0 = performance.now();
    for (let r = 0; r < reps; r++) f();
    best = Math.min(best, (performance.now() - t0) / reps);
  }
  return best;
}
const tsMs = bestOf(() => unseenPartsTs(hugeHidden, hugeVisible, 0.1));
const wasmMs = bestOf(() => wasm.strict(2001, [...hugeArgs]));
console.log(`timing (ms per call, warm, best of 3 x 5): 1,500 visible segments and 1,500 hidden lines TypeScript ${tsMs.toFixed(3)}, module ${wasmMs.toFixed(3)}`);
console.log(`unseen parts checks: ${cases} cases, ${answered} answered by the module, ${handed} handed back to the TypeScript, ${linesOut} lines out, ${failures} failures`);
if (failures > 0) process.exitCode = 1;
