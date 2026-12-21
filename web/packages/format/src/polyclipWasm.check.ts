// Checks format's Rust ports of JavaScript's sort (js::sort_by, V8's Array.prototype.sort) and polygon-clipping 0.15.7
// (polyclip.rs, splay.rs, robust.rs) against the JavaScript itself. Run from web/:
//   PATH="$HOME/.cargo/bin:$PATH" npx tsx packages/format/src/polyclipWasm.check.ts </dev/null
// It builds the probe crate (../rust/probe) to WebAssembly with rustup's cargo, as wasm.check.ts does, then:
// - sort: arrays of 0 to 3,000 numbers (many under 64; ascending, descending and equal runs; random; many ties) in
//   mode 0 against arr.sort((a, b) => a - b), and in mode 1 against a JavaScript comparator that answers each call
//   from the same stream of values (negative, zero, -0, positive, NaN) and records the pair it was called with: the
//   order and every pair must match;
// - polyclip: union, intersection, xor and difference of one to four geometries, each compared with Object.is,
//   messages with segment ids normalised (`#<digits>`). Fixed edge cases (shared edges, touching vertices, containment,
//   collinear overlaps, ulp and 1e-12 offsets, 1e12 scale, holes, degenerate rings, empty input, NaN and Infinity),
//   then random ones (blobs, rectangles and holes, quantised to a grid so coordinates coincide), and rings of random
//   points in random order whose edges cross (bow ties); a Polygon given
//   unwrapped to polygon-clipping gives the same result as its MultiPolygon; then two timed big cases.

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import { differ, NO_WASM, wasmSlot } from "./wasm.ts";
import polygonClipping from "polygon-clipping";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

// ---- build and start the probe --------------------------------------------------------------------------------

const packages = fileURLToPath(new URL("../../", import.meta.url));
const env = { ...process.env, PATH: `${homedir()}/.cargo/bin:${process.env.PATH}` };
execFileSync("cargo", ["build", "--release", "--target", "wasm32-unknown-unknown", "-p", "rodeo-format-probe", "--quiet"], { cwd: packages, env, stdio: "inherit" });
const bytes = readFileSync(`${packages}target/wasm32-unknown-unknown/release/rodeo_format_probe.wasm`);

const slot = wasmSlot();
check(slot.call(0, 1) === NO_WASM && !slot.inUse(), "with no module, call gives NO_WASM");
await slot.use(bytes);
check(slot.inUse(), `the probe starts (${bytes.length.toLocaleString("en")} bytes)`);
const run = (op: number, input: unknown): unknown => slot.strict(op, input);

// ---- random inputs --------------------------------------------------------------------------------------------

let seed = 20261209;
const rand = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
const int = (n: number): number => Math.floor(rand() * n);
const pick = <T,>(a: readonly T[]): T => a[int(a.length)]!;
const rounds = Number(process.env.WASM_CHECK_ROUNDS ?? 1);

/** compares a batch: on a difference, says which input */
function same(what: string, got: unknown, want: unknown, inputs?: readonly unknown[]): void {
  const d = differ(got, want);
  if (!d) return check(true, what);
  const i = /^\[(\d+)\]/.exec(d)?.[1];
  const input = i !== undefined && inputs ? inputs[Number(i)] : undefined;
  check(false, `${what}: ${d}${input !== undefined ? ` (input ${JSON.stringify(input)})` : ""}`);
}

// ---- sort ------------------------------------------------------------------------------------------------------

const VALUES = [0, -0, 1, -1, 2, -2, 0.5, NaN, Infinity, -Infinity, 1e300, -1e-300];
/** an array of n numbers in one of the shapes the sort meets */
function sortInput(n: number): number[] {
  const shape = int(7);
  const out: number[] = [];
  let x = rand() * 10 - 5;
  for (let i = 0; i < n; i++) {
    switch (shape) {
      case 0: out.push(rand() * 1000 - 500); break; // random
      case 1: out.push(i + (rand() < 0.1 ? -3 : 0)); break; // ascending, a few out of order
      case 2: out.push(n - i); break; // descending
      case 3: out.push(pick([1, 1, 1, 2])); break; // many equal
      case 4: { // runs, ascending or descending by turns
        if (i % (3 + int(20)) === 0) x = rand() * 100 - 50;
        out.push(x + (Math.floor(i / 8) % 2 ? -i : i) * 0.001);
        break;
      }
      case 5: out.push(pick(VALUES)); break; // specials and ties
      default: out.push(int(2) === 0 ? int(5) : rand() * 4 - 2); break;
    }
  }
  return out;
}

const SIZES = [...Array.from({ length: 64 }, (_, i) => i), 64, 65, 100, 127, 128, 129, 255, 256, 257, 500, 1000, 1023, 1024, 1500, 2000, 2999, 3000];
for (let round = 0; round < rounds; round++) {
  const inputs: number[][] = [];
  for (const n of SIZES) for (let k = 0; k < 4; k++) inputs.push(sortInput(n));
  for (let k = 0; k < 40; k++) inputs.push(sortInput(3000 - int(200)));
  // mode 0: a - b
  const want0 = inputs.map((a) => [...a].sort((x, y) => x - y));
  const got0 = inputs.map((a) => run(32, [a, 0, []]));
  same(`sort, mode 0 (a - b), ${inputs.length} arrays of 0 to 3,000`, got0, want0, inputs);

  // mode 1: the comparator's answers come from a stream; each call's pair of indices is recorded
  const streams = inputs.map((a) => Array.from({ length: a.length * 40 + 20 }, () => pick([-1, -0, 0, 1, 2, -2, 0.5, NaN, -0.5, 3, 0, 0])));
  const cases1 = inputs.map((a, i) => [a.length, streams[i]!] as const);
  const got1 = cases1.map(([n, s]) => run(32, [Array.from({ length: n }, () => 0), 1, s]));
  const want1 = cases1.map(([n, s]) => {
    const idx = Array.from({ length: n }, (_, i) => i);
    const pairs: number[] = [];
    let k = 0;
    idx.sort((a, b) => {
      pairs.push(a, b);
      const r = k < s.length ? s[k]! : 0;
      k++;
      return r;
    });
    return [idx, pairs];
  });
  same(`sort, mode 1 (the comparator's own answers, order and pairs), ${cases1.length} arrays`, got1, want1, inputs);
}

// ---- polyclip --------------------------------------------------------------------------------------------------

type P2 = [number, number];
type Ring2 = P2[];
type Poly2 = Ring2[];
type Multi2 = Poly2[];
const OPS = ["union", "intersection", "xor", "difference"] as const;
type OpName = (typeof OPS)[number];

/** segment ids are module-wide counters, so each side's ids differ: messages are compared without them */
const norm = (s: string): string => s.replace(/#\d+/g, "#N");
/** the output's shape as the probe gives it: polygons of rings of flat numbers */
const flatten = (m: Multi2): number[][][] => m.map((poly) => poly.map((ring) => ring.flat()));

/** the JavaScript side: [true, result] or [false, message] */
function jsRun(op: OpName, geoms: readonly unknown[]): [boolean, unknown] {
  try {
    const [first, ...rest] = geoms;
    const res = (polygonClipping[op] as (...g: unknown[]) => Multi2)(first, ...rest);
    return [true, flatten(res)];
  } catch (e) {
    return [false, norm((e as Error).message)];
  }
}

/** the probe side, the same shape */
function rustRun(op: OpName, geoms: readonly Multi2[]): [boolean, unknown] {
  const r = run(33, [op, geoms.map(flatten)]) as [boolean, unknown];
  return r[0] ? r : [false, norm(String(r[1]))];
}

const sq = (x0: number, y0: number, s: number): Multi2 => rect(x0, y0, x0 + s, y0 + s);
/** a MultiPolygon of one square, in the order polygon-clipping takes */
function rect(x0: number, y0: number, x1: number, y1: number): Multi2 {
  return [[[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]]];
}

function blobRing(cx: number, cy: number, r: number, n: number): Ring2 {
  const ring: Ring2 = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * 2 * Math.PI + rand() * 0.2;
    const rr = r * (0.5 + rand() * 0.5);
    ring.push([cx + rr * Math.cos(a), cy + rr * Math.sin(a)]);
  }
  if (rand() < 0.3) ring.push([ring[0]![0], ring[0]![1]]); // closed by repetition, as GeoJSON has it
  return ring;
}

/** a random MultiPolygon: blobs or rectangles, with holes, quantised so coordinates coincide, some scaled */
function randomMulti(): Multi2 {
  const q = pick([1, 0.5, 0.25, 1e-3, 1e-12]);
  const scale = pick([1, 1, 1, 1e12, 1e-6]);
  const f = (v: number): number => Math.round(v / q) * q * scale;
  const polys: Multi2 = [];
  const count = 1 + int(3);
  for (let p = 0; p < count; p++) {
    const cx = rand() * 10;
    const cy = rand() * 10;
    let ring: Ring2;
    if (rand() < 0.4) {
      const x0 = int(8), y0 = int(8);
      ring = [[x0, y0], [x0 + 1 + int(4), y0], [x0 + 1 + int(4), y0 + 1 + int(4)], [x0, y0 + 1 + int(4)]];
    } else {
      ring = blobRing(cx, cy, 0.5 + rand() * 3, 3 + int(12));
    }
    ring = ring.map(([x, y]) => [f(x), f(y)] as P2);
    if (rand() < 0.15) ring[int(ring.length)]![0] += Number.EPSILON * pick([1, -1, 4]);
    const rings: Poly2 = [ring];
    if (rand() < 0.3) {
      const hole = blobRing(cx, cy, 0.2 + rand() * 0.3, 3 + int(6)).map(([x, y]) => [f(x), f(y)] as P2);
      rings.push(hole);
    }
    polys.push(rings);
  }
  return polys;
}

/** two degenerate polygons: a closed two-point ring, and a ring of two points: their rings enclose each other */
const OVERFLOWS: Multi2 = [[[[0, 2], [-1, -3]]], [[[-1, 0], [2, 1], [-1, 0]]]];
const SPECIAL: Multi2[][] = [
  [sq(0, 0, 1), sq(0, 0, 1)],
  [sq(0, 0, 1), sq(1, 0, 1)],
  [sq(0, 0, 1), sq(1, 1, 1)],
  [sq(0, 0, 2), sq(0.5, 0.5, 1)],
  [rect(0, 0.4, 3, 0.6), rect(1.4, -1, 1.6, 2)],
  [rect(0, 0, 2, 1), rect(1, 0, 3, 1)],
  [sq(0, 0, 1), sq(1 + Number.EPSILON, 0, 1)],
  [sq(0, 0, 1), sq(1 + 1e-12, 0, 1)],
  [sq(0, 0, 1e12), sq(5e11, 5e11, 1e12)],
  [[[[[0, 0], [4, 0], [4, 4], [0, 4], [0, 0]], [[1, 1], [1, 3], [3, 3], [3, 1], [1, 1]]]], sq(0.5, 0.5, 1)],
  [[[[[0, 0], [0, 0], [1, 0], [1, 0], [1, 1], [0, 1], [0, 0]]]], sq(0.5, -0.5, 1)],
  [[[[[0, 0], [1, 1], [2, 2], [0, 0]]]], sq(0, 0, 1)], // a ring of collinear points
  [[[[[0, 0], [0, 0], [0, 0]]]], sq(0, 0, 1)], // a degenerate ring
  [[], sq(0, 0, 1)],
  [[], []],
  [[[[[0, 0], [1, 0], [NaN, 1], [0, 0]]]], sq(0, 0, 1)],
  [sq(0, 0, 1), [[[[NaN, 0], [1, 0], [1, 1], [NaN, 1], [NaN, 0]]]]],
  [sq(0, 0, 1), sq(Infinity, 0, 1)],
  [sq(0, 0, 1), sq(0.5, 0.5, Infinity)],
  [[[[[-Infinity, 0], [1, 0], [1, 1], [-Infinity, 1], [-Infinity, 0]]]], sq(0, 0, 1)],
  // two degenerate rings (a closed two-point ring, and a three-point ring of two points): JavaScript's enclosingRing
  // and isExteriorRing call each other around a cycle, so it throws RangeError; Rust must throw the same, not overflow
  [OVERFLOWS, sq(0, 0, 1)],
  [sq(0, 0, 1), OVERFLOWS],
  [OVERFLOWS],
  [OVERFLOWS, [[[[1, 0], [-2, 3]]]]],
];
const FIXED = SPECIAL.filter((g) => g.length >= 1);
const RANDOM = Number(process.env.WASM_CHECK_POLY ?? 1200);
const randomCases: Multi2[][] = Array.from({ length: RANDOM }, () => Array.from({ length: 1 + int(4) }, randomMulti));
/** a ring of random points in random order, so its edges cross (a bow tie at four points), quantised or not */
function crossingMulti(): Multi2 {
  const q = pick([0, 1, 0.5]);
  const f = (v: number): number => (q ? Math.round(v / q) * q : v);
  const ring: Ring2 = Array.from({ length: 3 + int(10) }, () => [f(rand() * 6), f(rand() * 6)] as P2);
  return [[ring]];
}
const BOW_TIES: Multi2[][] = [
  [[[[[0, 0], [2, 2], [2, 0], [0, 2], [0, 0]]]]],
  [[[[[0, 0], [2, 2], [2, 0], [0, 2]]]], sq(0.5, 0.5, 1)],
  [[[[[0, 0], [4, 0], [0, 4], [4, 4]]]], [[[[1, 0], [3, 4], [3, 0], [1, 4]]]]],
];
const CROSSING = Number(process.env.WASM_CHECK_CROSSING ?? 600);
const crossingCases: Multi2[][] = Array.from({ length: CROSSING }, () => Array.from({ length: 1 + int(3) }, () => (rand() < 0.6 ? crossingMulti() : randomMulti())));
/** rings of one to three points, closed by repetition now and then, so the rings are degenerate or nearly so; some
 * polygons run one ring inside another, as the cycle needs */
function degenerateMulti(): Multi2 {
  const polys: Multi2 = [];
  for (let p = 0; p < 1 + int(2); p++) {
    const rings: Poly2 = [];
    for (let r = 0; r < 1 + int(2); r++) {
      const ring: Ring2 = Array.from({ length: 1 + int(3) }, () => [int(7) - 3, int(7) - 3] as P2);
      if (rand() < 0.5) ring.push([ring[0]![0], ring[0]![1]]);
      rings.push(ring);
    }
    polys.push(rings);
  }
  return polys;
}
const DEGENERATE = Number(process.env.WASM_CHECK_DEGENERATE ?? 1500);
const degenerateCases: Multi2[][] = Array.from({ length: DEGENERATE }, () => Array.from({ length: 1 + int(3) }, () => (rand() < 0.7 ? degenerateMulti() : randomMulti())));
const cases: Multi2[][] = [...FIXED, ...BOW_TIES, ...randomCases, ...crossingCases, ...degenerateCases];

for (const op of OPS) {
  const want = cases.map((g) => jsRun(op, g));
  const got = cases.map((g) => rustRun(op, g));
  same(`polyclip ${op}, ${cases.length} cases (${FIXED.length + BOW_TIES.length} fixed, ${RANDOM} random, ${CROSSING} with self-crossing rings, ${DEGENERATE} with degenerate rings) of 1 to 4 geometries`, got, want, cases);
}

// a Polygon (not wrapped in a MultiPolygon) given to polygon-clipping: the same as its MultiPolygon, in JavaScript
// and in Rust
{
  const single = randomCases.filter((g) => g.length === 1 && g[0]!.length === 1).slice(0, 300);
  for (const op of OPS) {
    const want = single.map((g) => jsRun(op, [g[0]![0]!]));
    const got = single.map((g) => rustRun(op, [g[0]!]));
    same(`polyclip ${op}, a Polygon unwrapped (JavaScript) against its MultiPolygon (Rust), ${single.length} cases`, got, want, single);
  }
}

// the timed big cases: the same answers, and how long each side takes (the JavaScript's own time is the comparison)
{
  const many: Multi2[] = Array.from({ length: 2000 }, () => [blobRing(rand() * 200, rand() * 200, 4, 12)].map((r) => [r]) as Multi2);
  let t = performance.now();
  const rustUnion = rustRun("union", [many[0]!, ...many.slice(1)]);
  const rustMs = performance.now() - t;
  t = performance.now();
  const jsUnion = jsRun("union", many);
  const jsMs = performance.now() - t;
  same("union of 2,000 random polygons of 12 points", rustUnion, jsUnion);
  console.log(`     union of 2,000 polygons: Rust ${rustMs.toFixed(0)} ms, JavaScript ${jsMs.toFixed(0)} ms`);

  const big = [blobRing(50, 50, 40, 10000)].map((r) => [r]) as Multi2;
  const grid: Multi2 = [];
  for (let i = 0; i < 100; i++) for (let j = 0; j < 100; j++) grid.push([[[i * 0.8, j * 0.8], [i * 0.8 + 0.9, j * 0.8], [i * 0.8 + 0.9, j * 0.8 + 0.9], [i * 0.8, j * 0.8 + 0.9], [i * 0.8, j * 0.8]]]);
  t = performance.now();
  const rustInter = rustRun("intersection", [big, grid]);
  const rustMs2 = performance.now() - t;
  t = performance.now();
  const jsInter = jsRun("intersection", [big, grid]);
  const jsMs2 = performance.now() - t;
  same("intersection of a 10,000-point polygon with a 100 x 100 grid of squares", rustInter, jsInter);
  console.log(`     intersection, 10,000 points with 10,000 squares: Rust ${rustMs2.toFixed(0)} ms, JavaScript ${jsMs2.toFixed(0)} ms`);
}

// ---- done --------------------------------------------------------------------------------------------------

console.log(failures ? `\n${failures} FAILED` : "\nall passed");
process.exit(failures ? 1 : 0);
