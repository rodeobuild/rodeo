// Checks stage.wasm's lectern loops (../rust/src/lectern_shapes.rs, module 36: ops 3601 to 3603) against lecternShapes.ts's
// TypeScript bodies (highestAtTs, viewFacesTs, lecternSizeTs): the same values to the bit, on seeded made-up stages and
// lecterns (the five real lecterns, and random parts whose faces have whole-number coordinates too, so depths tie and the
// stable sort is held to), every view, and triangles that are upright, sliver or missing. A call the module hands over
// must be one the TypeScript hands over too. Times the TypeScript against the module for a typical case. Run from web/:
//   npx tsx packages/stage/src/lecternShapesWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure stage.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import type { Pt } from "@rodeo.build/vwx";
import { HandedToTypeScript } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import {
  highestAt,
  highestAtTs,
  LECTERNS,
  lecternSize,
  lecternSizeTs,
  viewFaces,
  viewFacesTs,
  type LecternKind,
  type LecternPart,
  type LecternRole,
  type PreviewView,
} from "./lecternShapes.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../stage.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `stage.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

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
const pick = <T,>(r: () => number, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;

/** Equal to the bit: numbers by Object.is, arrays and objects by their items and keys in order, null by null. */
function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number") return typeof b === "number" && Object.is(a, b);
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((x, i) => same(x, b[i]));
  if (a && typeof a === "object") {
    if (!b || typeof b !== "object") return false;
    const ka = Object.keys(a);
    const kb = Object.keys(b);
    return ka.length === kb.length && ka.every((k, i) => k === kb[i] && same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
  }
  return a === b;
}

/** Whether the module answers a call (it must, for valid inputs). */
function answers(op: number, args: unknown[]): boolean {
  try {
    wasm.strict(op, args);
    return true;
  } catch (err) {
    if (err instanceof HandedToTypeScript) return false;
    throw err;
  }
}

const ROLES: LecternRole[] = ["base", "body", "desk", "trim"];
const VIEWS: PreviewView[] = ["front", "side", "top"];
const VIEW_CODE: Record<PreviewView, number> = { front: 0, side: 1, top: 2 };
const ROLE_CODE: Record<LecternRole, number> = { base: 0, body: 1, desk: 2, trim: 3 };
const CASES = 1200;

/** Random triangles flat, some upright, some slivers, some whole-number; the point and the level `below`. */
function trianglesOf(r: () => number): { tri: number[]; at: Pt; below: number } {
  const n = 1 + Math.floor(r() * 120);
  const whole = r() < 0.3;
  const tri: number[] = [];
  for (let i = 0; i < n * 9; i++) tri.push(whole ? Math.floor(r() * 9) - 4 : (r() - 0.5) * 2000);
  // a flat-on-the-stage triangle so the plumb line finds something
  for (let k = 0; k < 3; k++) tri.push(...[0, 0, 500 + r() * 100, 4000, 0, 500 + r() * 100, 0, 4000, 500 + r() * 100]);
  const at = { x: (r() - 0.5) * 4000, y: (r() - 0.5) * 4000 };
  return { tri, at, below: r() < 0.2 ? 1e6 : r() * 900 };
}

/** A made-up lectern: parts with random faces, roles and a plan. */
function kindOf(r: () => number): LecternKind {
  const whole = r() < 0.4;
  const coord = (): number => (whole ? Math.floor(r() * 5) - 2 : (r() - 0.5) * 1000);
  const parts: LecternPart[] = Array.from({ length: 1 + Math.floor(r() * 5) }, () => {
    const role = pick(r, ROLES);
    const faces = Array.from({ length: 1 + Math.floor(r() * 6) }, () => {
      const m = 3 + Math.floor(r() * 4);
      const f: number[] = [];
      for (let i = 0; i < m; i++) f.push(coord(), coord(), whole ? Math.floor(r() * 4) : r() * 1000);
      return f;
    });
    return { role, plan: null, solid: faces };
  });
  return { name: "made up", fills: { base: "", body: "", desk: "", trim: "" }, pen: "", opacity: 100, parts };
}

// 3601 highestAt
{
  const name = "highestAt";
  const r = prng(3601);
  let compared = 0;
  let found = 0;
  for (let i = 0; i < CASES; i++) {
    const { tri, at, below } = trianglesOf(r);
    const f64 = new Float64Array(tri);
    check(answers(3601, [f64, at.x, at.y, below]), `${name} ${i}: the module answers`);
    const ts = highestAtTs(f64, at, below);
    if (ts !== null) found++;
    check(Object.is(highestAt(f64, at, below), ts), `${name} ${i}: routed against the TypeScript (Float64Array)`);
    check(Object.is(highestAt(tri, at, below), ts), `${name} ${i}: routed against the TypeScript (plain list)`);
    compared++;
  }
  console.log(`${name}: ${compared} valid compared (${found} with a height)`);
}

// 3602 viewFaces, 3603 lecternSize
{
  const name = "viewFaces";
  const r = prng(3602);
  let compared = 0;
  for (let i = 0; i < CASES; i++) {
    const kind = i % 4 === 0 ? LECTERNS[i % LECTERNS.length]! : kindOf(r);
    const view = pick(r, VIEWS);
    check(answers(3602, [VIEW_CODE[view], new Float64Array(kind.parts.flatMap((p) => p.solid.flatMap((f) => f))), kind.parts.flatMap((p) => p.solid.map((f) => f.length / 3)), kind.parts.flatMap((p) => p.solid.map(() => ROLE_CODE[p.role]))]), `${name} ${i}: the module answers`);
    check(same(viewFaces(kind, view), viewFacesTs(kind, view)), `${name} ${i} (${view}): routed against the TypeScript`);
    compared++;
  }
  console.log(`${name}: ${compared} valid compared`);
}
{
  const name = "lecternSize";
  const r = prng(3603);
  let compared = 0;
  for (let i = 0; i < CASES; i++) {
    const kind = i % 4 === 0 ? LECTERNS[i % LECTERNS.length]! : kindOf(r);
    const a = lecternSize(kind);
    const b = lecternSizeTs(kind);
    check(same(a, b), `${name} ${i}: routed against the TypeScript`);
    compared++;
  }
  console.log(`${name}: ${compared} valid compared`);
}

// Timings: a typical case, the TypeScript against the module, best of three, per call.
function best(f: () => unknown, reps: number): number {
  let bestMs = Infinity;
  for (let k = 0; k < 3; k++) {
    const t0 = performance.now();
    for (let j = 0; j < reps; j++) f();
    bestMs = Math.min(bestMs, (performance.now() - t0) / reps);
  }
  return bestMs * 1000;
}
{
  const r = prng(9);
  const { tri, at, below } = trianglesOf(r);
  const f64 = new Float64Array(tri);
  const kind = LECTERNS[0]!;
  await wasm.use(null);
  const tsHighest = best(() => highestAtTs(f64, at, below), 300);
  const tsView = best(() => viewFacesTs(kind, "front"), 300);
  const tsSize = best(() => lecternSizeTs(kind), 300);
  await wasm.use(bytes);
  const modHighest = best(() => highestAt(f64, at, below), 300);
  const modView = best(() => viewFaces(kind, "front"), 300);
  const modSize = best(() => lecternSize(kind), 300);
  console.log(`time highestAt (${tri.length / 9} triangles): TypeScript ${tsHighest.toFixed(2)} us, module ${modHighest.toFixed(2)} us`);
  console.log(`time viewFaces (Classic Wood Lectern, front): TypeScript ${tsView.toFixed(2)} us, module ${modView.toFixed(2)} us`);
  console.log(`time lecternSize (Classic Wood Lectern): TypeScript ${tsSize.toFixed(2)} us, module ${modSize.toFixed(2)} us`);
}

console.log(failures === 0 ? "all checks passed" : `${failures} check(s) failed`);
process.exitCode = failures === 0 ? 0 : 1;
