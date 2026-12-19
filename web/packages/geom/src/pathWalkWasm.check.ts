// Checks geom.wasm's pathWalk operations (../rust/src/app_maths.rs: ops 1251 to 1254) against pathWalk.ts's TypeScript
// bodies: a walk's length (the TypeScript loop of distances), each spot of walk.atMany against walk.at (the TypeScript
// body, which stays TypeScript), and spotsAlong against spotsAlongTs. The same values to the bit, on seeded made-up
// paths: open and closed polylines with repeated points and zero-length pieces, arcs with negative sweeps and
// distances past the end, and spacings by number and by distance. Then times the TypeScript against the module on a
// 3,000-point polyline with 3,000 spots. Run from web/:
//   npx tsx packages/geom/src/pathWalkWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure geom.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import type { Pt } from "@rodeo.build/vwx";
import type { CutPath } from "./cutting.ts";
import { wasm } from "./wasm.ts";
import { dist } from "./geom.ts";
import { walkOf, spotsAlong, spotsAlongTs, type Spacing } from "./pathWalk.ts";

let failures = 0;
let cases = 0;
let nonEmpty = 0;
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

/** Object.is on numbers, the same keys in the same order, recursively. */
function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" || typeof b === "number") return Object.is(a, b);
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) return a.length === (b as unknown[]).length && a.every((v, i) => same(v, (b as unknown[])[i]));
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k, i) => k === kb[i] && same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

function coord(r: () => number): number {
  const k = r();
  if (k < 0.06) return -0;
  if (k < 0.3) return Math.floor(r() * 7) - 3;
  return (r() - 0.5) * 60;
}

function pathPts(r: () => number, n: number): Pt[] {
  const out: Pt[] = [];
  for (let i = 0; i < n; i++) {
    if (out.length > 0 && r() < 0.2) out.push({ ...out[out.length - 1]! });
    else out.push({ x: coord(r), y: coord(r) });
  }
  return out;
}

/** The TypeScript's own length of a walked polyline: the loop of distances, as walkOf makes it. */
function lengthRef(pts: readonly Pt[], closed: boolean): number {
  const walk = closed ? [...pts, pts[0]!] : pts;
  const ends = [0];
  for (let i = 1; i < walk.length; i++) ends.push(ends[i - 1]! + dist(walk[i - 1]!, walk[i]!));
  return ends[ends.length - 1]!;
}

const r = prng(20261220);
const spotCount = { n: 0 };
for (let c = 0; c < 300; c++) {
  cases++;
  let path: CutPath;
  let pts: Pt[] = [];
  let closed = r() < 0.5;
  if (c % 4 === 3) {
    const radius = 1 + r() * 30;
    const sweep = (r() < 0.5 ? -1 : 1) * (10 + r() * 350);
    path = { kind: "arc", centre: { x: coord(r), y: coord(r) }, radius, start: r() * 360 - 180, sweep, closed: r() < 0.3 } as unknown as CutPath;
  } else {
    const n = 2 + Math.floor(r() * 25);
    pts = pathPts(r, n);
    path = { kind: "polyline", pts, closed } as unknown as CutPath;
  }
  const walk = walkOf(path);
  if (path.kind !== "arc") {
    check(same(walk.length, lengthRef(pts, closed)), `walk length ${pts.length} points, closed ${closed}`);
  }
  // spots: distances inside the path, at its end, and past it
  const ds: number[] = [];
  const len = walk.length;
  for (let k = 0; k < 12; k++) ds.push(len * (k / 11) * (r() < 0.8 ? 1 : 1.2) + (r() < 0.1 ? -0 : 0));
  ds.push(NaN);
  if (len > 0) ds.push(len + 1);
  if (path.kind !== "arc" && pts.length < 2) {
    // a path of one point or none has no piece to walk: its spots are the TypeScript body's, errors and all
    continue;
  }
  const many = walk.atMany(ds);
  const one = ds.map((d) => walk.at(d));
  check(same(many, one), `atMany ${path.kind} ${closed} ${ds.length} spots`);
  spotCount.n += many.length;
  if (many.length) nonEmpty++;
}

// spacings: by number (any count, including 0, 1, negative and NaN) and by distance (above 0)
for (let c = 0; c < 400; c++) {
  cases++;
  const length = r() < 0.05 ? 0 : 1 + r() * 200;
  const closed = r() < 0.5;
  const s: Spacing =
    r() < 0.5
      ? { by: "number", value: r() < 0.1 ? NaN : Math.floor(r() * 14) - 2, offset: r() < 0.3 ? 0 : r() * length * 0.5 }
      : { by: "distance", value: 0.5 + r() * 40, offset: r() < 0.3 ? 0 : r() * length * 0.3 };
  const got = spotsAlong(length, closed, s);
  const want = spotsAlongTs(length, closed, s);
  check(same(got, want), `spotsAlong ${s.by} ${s.value} ${length} closed ${closed}`);
  if (want.length) nonEmpty++;
}

// a spacing by distance of 0, below 0 or NaN gives the one spot at the offset on both sides (it used to step for ever)
for (const value of [0, -0, -3, NaN]) {
  for (const closed of [false, true]) {
    cases++;
    const s: Spacing = { by: "distance", value, offset: 2 };
    const want = spotsAlongTs(10, closed, s);
    const strict = wasm.strict(1254, [10, closed, false, value, 2]) as number[];
    check(same(strict, want) && want.length === 1 && want[0] === 2, `spotsAlong distance ${value} closed ${closed}: one spot at 2`);
    nonEmpty++;
  }
}

// the module's own answers, strictly (a module that fails is not hidden by its TypeScript)
const strictWalk = walkOf({ kind: "polyline", pts: [{ x: 0, y: 0 }, { x: 3, y: 4 }, { x: 3, y: 10 }], closed: false } as unknown as CutPath);
check(same(strictWalk.atMany([0, 2.5, 5, 9]), [0, 2.5, 5, 9].map((d) => strictWalk.at(d))), "strict polyline spots");
check(strictWalk.length === 11, `walk length 5 + 6 = 11 (got ${strictWalk.length})`);

// timing: a 3,000-point polyline and 3,000 spots along it, best of three warm calls each side
const big = pathPts(prng(9), 3000);
const bigPath = { kind: "polyline", pts: big, closed: false } as unknown as CutPath;
const bigWalk = walkOf(bigPath);
const bigDs = Array.from({ length: 3000 }, (_, i) => (bigWalk.length * i) / 2999);
const timed = (f: () => unknown): number => {
  let best = Infinity;
  for (let k = 0; k < 3; k++) {
    const t = performance.now();
    f();
    best = Math.min(best, performance.now() - t);
  }
  return best;
};
const tsMs = timed(() => bigDs.map((d) => bigWalk.at(d)));
const wasmMs = timed(() => bigWalk.atMany(bigDs));
console.log(`timing (best of 3, warm): 3,000 spots on a 3,000-point polyline: TypeScript ${tsMs.toFixed(2)} ms, module ${wasmMs.toFixed(2)} ms`);

console.log(`pathWalkWasm.check: ${cases} cases, ${spotCount.n} spots, ${nonEmpty} with a non-empty answer, ${failures} failures`);
if (failures) process.exit(1);
console.log("all checks passed");
