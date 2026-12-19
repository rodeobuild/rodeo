// Checks geom.wasm's surface array pieces (../rust/src/surface.rs, module 9: ops 911 baseSurface, 912 arrayLayout,
// 913 cellLines, 914 rimLines, 915 itemBox) against surfaceArrayShapes.ts's *Ts bodies: the same values to the bit on
// seeded made-up surfaces (heightfields with holes, flat plates, open shells, closed boxes that must refuse, soups,
// degenerate triangles, repeated corners) and seeded array options (count and distance modes, offsets, shifts that
// put items in a line, rotations, edges omitted or kept). Each case compares the module's own answer (wasm.strict)
// with the TypeScript, reasons included, and records a throw on both sides. The Map grid is compared entry by entry.
// Then times the TypeScript against the module on a realistic surface. Run from web/:
//   npx tsx packages/geom/src/surfaceArrayShapesWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import * as S from "./surfaceArrayShapes.ts";

let failures = 0;
let cases = 0;
let bases = 0;
let layouts = 0;
let nonEmpty = 0;
let reasons = 0;
let throwsBoth = 0;
function fail(what: string): void {
  console.log(`FAIL ${what}`);
  failures++;
}

const bytes = readFileSync(new URL("../geom.wasm", import.meta.url));
await wasm.use(bytes);
if (!wasm.inUse()) fail(`geom.wasm starts (${bytes.length} bytes)`);

function prng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** Whether two values agree to the bit: numbers by Object.is, keys in order, a Map's entries in order. */
function same(a: unknown, b: unknown): boolean {
  if (a instanceof Map || b instanceof Map) {
    if (!(a instanceof Map) || !(b instanceof Map)) return false;
    const ea = [...a.entries()];
    const eb = [...b.entries()];
    return ea.length === eb.length && ea.every(([k, v], i) => k === eb[i][0] && same(v, eb[i][1]));
  }
  if (typeof a === "number" || typeof b === "number") return Object.is(a, b);
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((v, i) => same(v, b[i]));
  }
  if (a && b && typeof a === "object" && typeof b === "object") {
    const ka = Object.keys(a);
    if (ka.join() !== Object.keys(b).join()) return false;
    return ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
  }
  return a === b;
}

/** A heightfield of nx by ny cells, two triangles each, some cells left out as holes, some triangles turned over. */
function heightfield(rnd: () => number, nx: number, ny: number, size: number, amp: number, holes: boolean): number[] {
  const z: number[] = [];
  for (let i = 0; i <= nx; i++) for (let j = 0; j <= ny; j++) z.push(amp === 0 ? 0 : (rnd() - 0.5) * amp);
  const at = (i: number, j: number): number[] => [(i * size) / nx, (j * size) / ny, z[i * (ny + 1) + j]];
  const out: number[] = [];
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < ny; j++) {
      if (holes && i > nx / 3 && i < (2 * nx) / 3 && j > ny / 3 && j < (2 * ny) / 3) continue;
      const q = [at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)];
      const tris = [
        [q[0], q[1], q[2]],
        [q[0], q[2], q[3]],
      ];
      for (const t of tris) {
        const v = rnd() < 0.2 ? [t[0], t[2], t[1]] : t;
        for (const p of v) out.push(...p);
      }
    }
  }
  return out;
}

function soup(rnd: () => number, n: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const r = rnd();
    const p = [rnd() * 200, rnd() * 200, rnd() * 20];
    if (r < 0.15) for (let k = 0; k < 9; k++) out.push(p[k % 3]); // a degenerate triangle
    else for (let k = 0; k < 9; k++) out.push(rnd() * 200 + (k % 3 === 2 ? 0 : 0));
  }
  return out;
}

// the options an array takes, seeded
function options(rnd: () => number): S.ArrayOptions {
  const o = S.newArrayOptions();
  const pick = <T,>(xs: T[]): T => xs[Math.floor(rnd() * xs.length)];
  const modes: S.Repeat[] = ["count", "distance"];
  return {
    ...o,
    originX: pick([0, 0.5, -0.5, rnd() - 0.5]),
    originY: pick([0, 0.5, rnd() - 0.5]),
    rotation: pick([0, 15, 30, 45, 90, rnd() * 360]),
    modeX: pick(modes),
    modeY: pick(modes),
    countX: pick([1, 2, 3, 4, 5, 2.5, 6]),
    countY: pick([1, 2, 3, 4, 5, 6]),
    distanceX: pick([40, 80, 250, 700, 3000, rnd() * 300]),
    distanceY: pick([40, 90, 260, 900, rnd() * 300]),
    offsetX: pick([0, 1, 1.5, 0.5, rnd() * 2]),
    offsetY: pick([0, 1, 0.5, rnd() * 2]),
    shiftX: pick([0, 0.5, 1, rnd() - 0.5]),
    shiftY: pick([0, 0.25, 1, rnd() - 0.5]),
    edge: pick(["overlap", "omit", "trim"] as S.EdgeCondition[]),
  };
}

let made = 0;
let tallest: S.BaseSurface | undefined;

// the base: the module's and the TypeScript's, compared; then the layout, lines and box for it
function checkBase(what: string, tris: number[]): S.BaseSurface | undefined {
  cases++;
  let ts: unknown;
  let tsErr: unknown;
  try {
    ts = S.baseSurfaceTs(tris);
  } catch (e) {
    tsErr = e;
  }
  let wa: unknown;
  let waErr: unknown;
  try {
    const out = wasm.strict(911, [Float64Array.from(tris)]);
    wa = typeof out === "string" ? out : S.baseFromWire(out);
  } catch (e) {
    waErr = e;
  }
  if (tsErr !== undefined || waErr !== undefined) {
    if (tsErr !== undefined && waErr !== undefined) throwsBoth++;
    else fail(`${what}: ${tsErr !== undefined ? "the TypeScript" : "the module"} throws alone: ${String(tsErr ?? waErr)}`);
    return undefined;
  }
  if (!same(wa, ts)) fail(`${what}: baseSurface differs`);
  if (!same(S.baseSurface(tris), ts)) fail(`${what}: routed baseSurface differs`);
  if (typeof ts === "string") {
    reasons++;
    return undefined;
  }
  bases++;
  nonEmpty++;
  return ts as S.BaseSurface;
}

function checkLayout(what: string, base: S.BaseSurface, o: S.ArrayOptions): S.ArrayLayout | undefined {
  cases++;
  const ts = S.arrayLayoutTs(base, o);
  let wa: unknown;
  let waErr: unknown;
  try {
    wa = wasm.strict(912, S.layoutWire(base, o));
  } catch (e) {
    waErr = e;
  }
  if (waErr !== undefined) {
    fail(`${what}: the module throws: ${String(waErr)}`);
    return undefined;
  }
  if (!same(wa, ts)) fail(`${what}: arrayLayout differs`);
  if (!same(S.arrayLayout(base, o), ts)) fail(`${what}: routed arrayLayout differs`);
  if (typeof ts === "string") {
    reasons++;
    return undefined;
  }
  layouts++;
  return ts;
}

function checkLines(what: string, base: S.BaseSurface, layout: S.ArrayLayout): void {
  cases++;
  const tsCell = S.cellLinesTs(base, layout);
  const waCell = wasm.strict(913, [...S.baseWire(base), Float64Array.from(layout.cells.flatMap((c) => c.corners.flat()))]);
  if (!same(waCell, tsCell)) fail(`${what}: cellLines differs`);
  if (!same(S.cellLines(base, layout), tsCell)) fail(`${what}: routed cellLines differs`);
  if (tsCell.length) nonEmpty++;
  const tsRim = S.rimLinesTs(base);
  const waRim = wasm.strict(914, S.baseWire(base));
  if (!same(waRim, tsRim)) fail(`${what}: rimLines differs`);
  if (!same(S.rimLines(base), tsRim)) fail(`${what}: routed rimLines differs`);
}

// seeded surfaces with seeded options
for (let seed = 1; seed <= 60; seed++) {
  const rnd = prng(seed * 104729);
  const kind = seed % 4;
  let tris: number[];
  if (kind === 0) tris = heightfield(rnd, 3 + Math.floor(rnd() * 5), 3 + Math.floor(rnd() * 5), 1000, 0, false);
  else if (kind === 1) tris = heightfield(rnd, 4 + Math.floor(rnd() * 4), 4 + Math.floor(rnd() * 4), 900, 300, true);
  else if (kind === 2) tris = heightfield(rnd, 6, 6, 800, 120, seed % 8 === 2);
  else tris = soup(rnd, 4 + Math.floor(rnd() * 12));
  made++;
  const base = checkBase(`seed ${seed}`, tris);
  if (!base) continue;
  if (!tallest || base.triangles.length > tallest.triangles.length) tallest = base;
  for (let k = 0; k < 4; k++) {
    const o = options(rnd);
    const layout = checkLayout(`seed ${seed} options ${k}`, base, o);
    if (layout) checkLines(`seed ${seed} options ${k}`, base, layout);
  }
}

// closed solids and edge cases the TypeScript refuses or answers oddly
{
  const box = heightfield(prng(9), 2, 2, 100, 0, false);
  checkBase("empty", []);
  checkBase("one triangle", [0, 0, 0, 10, 0, 0, 0, 10, 0]);
  checkBase("two triangles, folded", [0, 0, 0, 10, 0, 0, 0, 10, 0, 0, 0, 0, 10, 0, 0, 0, 10, 0]);
  checkBase("heightfield plate", box);
  // a closed box: every face outward
  const cube: number[] = [];
  const v = (i: number): number[] => [i & 1 ? 10 : 0, i & 2 ? 10 : 0, i & 4 ? 10 : 0];
  for (const [a, b, c, d] of [
    [0, 2, 3, 1],
    [4, 5, 7, 6],
    [0, 1, 5, 4],
    [2, 6, 7, 3],
    [0, 4, 6, 2],
    [1, 3, 7, 5],
  ]) {
    for (const t of [[a, b, c], [a, c, d]]) for (const i of t) cube.push(...v(i));
  }
  checkBase("closed box", cube);
  // a flat surface with a hole in the middle, made of an outer and an inner square
  const frame = heightfield(prng(11), 6, 6, 600, 0, true);
  const fb = checkBase("flat frame", frame);
  if (fb) {
    const o = S.newArrayOptions();
    o.modeX = "distance";
    o.modeY = "distance";
    o.distanceX = 120;
    o.distanceY = 120;
    o.edge = "omit";
    const layout = checkLayout("flat frame distance", fb, o);
    if (layout) checkLines("flat frame distance", fb, layout);
  }
  // an array of more than the most items: both sides refuse with the same reason
  const many = heightfield(prng(12), 4, 4, 900, 0, false);
  const mb = checkBase("big flat", many);
  if (mb) {
    const o = S.newArrayOptions();
    o.distanceX = 0.5;
    o.distanceY = 0.5;
    o.modeX = "distance";
    o.modeY = "distance";
    checkLayout("too many items", mb, o);
  }
}

// the item box: the module and the TypeScript on seeded point lists, empty ones and Float32 ones
for (let seed = 1; seed <= 40; seed++) {
  const rnd = prng(seed * 31);
  cases++;
  const lists: ArrayLike<number>[] = [];
  const count = Math.floor(rnd() * 4);
  for (let k = 0; k < count; k++) {
    const n = Math.floor(rnd() * 12);
    const values = Array.from({ length: n }, () => (rnd() - 0.5) * 1000);
    lists.push(seed % 2 ? Float32Array.from(values) : values);
  }
  const ts = S.itemBoxTs(lists);
  const wa = wasm.strict(915, lists.map((l) => Float64Array.from(l)));
  if (!same(wa, ts)) fail(`item box seed ${seed} differs`);
  if (!same(S.itemBox(lists), ts)) fail(`item box seed ${seed}: routed differs`);
  if (ts) nonEmpty++;
}

// timing: a realistic surface of about 7,200 triangles, its array and lines
const bigTris = heightfield(prng(77), 60, 60, 6000, 200, true);
const bigBase = S.baseSurfaceTs(bigTris) as S.BaseSurface;
const bigOptions = S.newArrayOptions();
bigOptions.distanceX = 180;
bigOptions.distanceY = 180;
bigOptions.modeX = "distance";
bigOptions.modeY = "distance";
bigOptions.edge = "omit";
const bigLayout = S.arrayLayoutTs(bigBase, bigOptions) as S.ArrayLayout;

function best(f: () => unknown): number {
  let b = Infinity;
  for (let r = 0; r < 5; r++) {
    const t0 = performance.now();
    for (let k = 0; k < 3; k++) f();
    b = Math.min(b, (performance.now() - t0) / 3);
  }
  return b;
}
const timings = [
  ["baseSurface, 7,200 triangles", () => S.baseSurfaceTs(bigTris), () => wasm.call(911, [Float64Array.from(bigTris)])],
  ["arrayLayout", () => S.arrayLayoutTs(bigBase, bigOptions), () => wasm.call(912, S.layoutWire(bigBase, bigOptions))],
  ["cellLines", () => S.cellLinesTs(bigBase, bigLayout), () => wasm.call(913, [...S.baseWire(bigBase), Float64Array.from(bigLayout.cells.flatMap((c) => c.corners.flat()))])],
] as const;
const lines: string[] = [];
for (const [name, ts, mod] of timings) lines.push(`${name}: TypeScript ${best(ts).toFixed(2)} ms, module ${best(mod).toFixed(2)} ms`);

console.log(`surfaceArray check: ${cases} cases (${made} seeded surfaces), ${bases} bases, ${layouts} layouts, ${nonEmpty} non-empty, ${reasons} reason strings, ${throwsBoth} throws on both sides, ${failures} failures`);
for (const line of lines) console.log(`timing (best of 5, warm): ${line}`);
if (failures) process.exit(1);
