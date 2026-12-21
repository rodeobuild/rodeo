// Checks geom.wasm's dropRepeats (../rust/src/outline_points.rs, module 67, op 6701) against outlinePoints.ts's
// dropRepeatsTs: the same points to the bit on seeded made-up outlines (runs of repeats, repeats within 1e-7, a last
// point equal to the first, all points alike, one point, none, negative zero, NaN, infinities). Each case compares the
// module's own answer (wasm.strict, so a module that is not in use fails here) and the routed dropRepeats with the
// TypeScript. Then times the TypeScript against the module on a long outline. Run from web/:
//   npx tsx packages/geom/src/outlinePointsWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import * as O from "./outlinePoints.ts";

let failures = 0;
let cases = 0;
let points = 0;
let dropped = 0;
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

/** Whether two point lists agree to the bit, point by point (Object.is on x and y). */
function same(a: O.XY[], b: ArrayLike<number>): boolean {
  if (b.length !== a.length * 2) return false;
  return a.every((p, i) => Object.is(p.x, b[2 * i]) && Object.is(p.y, b[2 * i + 1]));
}

/** The module's answer for the points, as the routed call sends them. */
function moduleAnswer(pts: O.XY[]): ArrayLike<number> {
  const flat = new Float64Array(pts.length * 2);
  pts.forEach((p, i) => {
    flat[2 * i] = p.x;
    flat[2 * i + 1] = p.y;
  });
  // the routed path: the fast lane (wasm.fastInto, 2026-12-21), run strictly so a hand-off throws
  const out = new Float64Array(flat.length);
  const k = wasm.fastInto(6701, flat, out, true);
  return out.subarray(0, k);
}

function checkDrop(what: string, pts: O.XY[]): void {
  cases++;
  points += pts.length;
  const ts = O.dropRepeatsTs(pts);
  dropped += pts.length - ts.length;
  let wa: ArrayLike<number>;
  try {
    wa = moduleAnswer(pts);
  } catch (e) {
    fail(`${what}: the module throws: ${String(e)}`);
    return;
  }
  if (!same(ts, wa)) fail(`${what}: module differs`);
  const routed = O.dropRepeats(pts);
  if (routed.length !== ts.length || !ts.every((p, i) => Object.is(p.x, routed[i].x) && Object.is(p.y, routed[i].y))) fail(`${what}: routed dropRepeats differs`);
}

// the edge cases first
checkDrop("none", []);
checkDrop("one point", [{ x: 1, y: 2 }]);
checkDrop("two alike", [{ x: 1, y: 2 }, { x: 1, y: 2 }]);
checkDrop("all alike", Array.from({ length: 9 }, () => ({ x: 3, y: -4 })));
checkDrop("last repeats first", [{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 5, y: 5 }, { x: 0, y: 0 }]);
checkDrop("within EPS", [{ x: 0, y: 0 }, { x: 1e-8, y: -1e-8 }, { x: 2, y: 2 }, { x: 2 + 9e-8, y: 2 }]);
checkDrop("EPS edge", [{ x: 0, y: 0 }, { x: 1e-7, y: 0 }, { x: 0, y: 1e-7 }, { x: 4, y: 4 }]);
checkDrop("negative zero", [{ x: -0, y: 0 }, { x: 0, y: -0 }, { x: 1, y: 1 }]);
checkDrop("NaN", [{ x: NaN, y: 0 }, { x: NaN, y: 0 }, { x: 1, y: 1 }, { x: NaN, y: 0 }]);
checkDrop("infinities", [{ x: Infinity, y: 0 }, { x: Infinity, y: 0 }, { x: -Infinity, y: 1 }]);

// seeded outlines: runs of repeats, near repeats, and closing repeats
for (let seed = 1; seed <= 400; seed++) {
  const rnd = prng(seed);
  const n = Math.floor(rnd() * 60);
  const pts: O.XY[] = [];
  for (let i = 0; i < n; i++) {
    const r = rnd();
    if (pts.length && r < 0.25) {
      const last = pts[pts.length - 1];
      pts.push({ x: last.x + (rnd() < 0.5 ? 0 : (rnd() - 0.5) * 3e-7), y: last.y });
    } else if (r < 0.3 && pts.length) {
      pts.push({ ...pts[0] });
    } else {
      pts.push({ x: Math.round(rnd() * 20) / 2, y: Math.round(rnd() * 20) / 2 });
    }
  }
  if (seed % 7 === 0 && pts.length) pts.push({ ...pts[0] });
  checkDrop(`seed ${seed}`, pts);
}

// Text Along Path's placement (op 6702, placeAlongPath) for every glyph at once: the module against placeAlongPathTs and
// the routed call, to the bit, on seeded glyph spots, polylines of 0 to 40 points and scales and drops of both signs.
let placeCases = 0;
let placedPoints = 0;
for (let seed = 1; seed <= 300; seed++) {
  const rnd = prng(seed + 1000);
  const glyphCount = 1 + Math.floor(rnd() * 12);
  const glyphs: number[] = [];
  for (let g = 0; g < glyphCount; g++) glyphs.push((rnd() - 0.5) * 900, (rnd() - 0.5) * 900, Math.cos(rnd() * 6.3), Math.sin(rnd() * 6.3), rnd() * 9);
  const runs: number[] = [];
  const pts: number[] = [];
  const polylines = Math.floor(rnd() * 10);
  for (let p = 0; p < polylines; p++) {
    const n = rnd() < 0.1 ? 0 : Math.floor(rnd() * 40);
    runs.push(Math.floor(rnd() * glyphCount), n);
    for (let k = 0; k < n; k++) pts.push((rnd() - 0.5) * 30, (rnd() - 0.5) * 30);
  }
  const params = [rnd() < 0.3 ? 1 : rnd() * 3 - 1, rnd() < 0.3 ? 1 : rnd() * 3 - 1, rnd() < 0.5 ? 0 : -(rnd() * 20)];
  placeCases++;
  placedPoints += pts.length / 2;
  const ts = O.placeAlongPathTs(params, glyphs, runs, pts);
  let wa: ArrayLike<number>;
  try {
    wa = wasm.strict(6702, [Float64Array.from(params), Float64Array.from(glyphs), Float64Array.from(runs), Float64Array.from(pts)]) as ArrayLike<number>;
  } catch (e) {
    fail(`place seed ${seed}: the module throws: ${String(e)}`);
    continue;
  }
  const routed = O.placeAlongPath(params, glyphs, runs, pts);
  const eq = (b: ArrayLike<number>): boolean => b.length === ts.length && ts.every((v, i) => Object.is(v, b[i]));
  if (!eq(wa)) fail(`place seed ${seed}: module differs`);
  if (!eq(routed)) fail(`place seed ${seed}: routed placeAlongPath differs`);
}
console.log(`place along path: ${placeCases} cases, ${placedPoints} points placed`);

// timing: a long outline with repeats every few points
const longPts: O.XY[] = [];
{
  const rnd = prng(99);
  for (let i = 0; i < 20000; i++) {
    const p = { x: Math.round(rnd() * 4000) / 3, y: Math.round(rnd() * 4000) / 7 };
    longPts.push(p, { ...p });
  }
}

function best(f: () => unknown): number {
  let m = Infinity;
  for (let r = 0; r < 5; r++) {
    const t = performance.now();
    f();
    m = Math.min(m, performance.now() - t);
  }
  return m;
}
const tsMs = best(() => O.dropRepeatsTs(longPts));
const modMs = best(() => O.dropRepeats(longPts));
console.log(`outline points check: ${cases} cases, ${points} points in, ${dropped} dropped, ${failures} failures`);
console.log(`timing (best of 5, warm): ${longPts.length} points: TypeScript ${tsMs.toFixed(3)} ms, module ${modMs.toFixed(3)} ms`);
if (failures) process.exit(1);
