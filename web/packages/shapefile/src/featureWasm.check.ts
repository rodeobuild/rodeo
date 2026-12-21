// Checks shapefile.wasm's arcSamples (rust/src/feature.rs, operation 14) and distinctPoints (operation 15) against their
// TypeScript bodies (../src/feature.ts) and against the editor's featureOf as it was (the vwx arcPoint loop, and the
// polyline's filter): the same values to the bit, for made-up arcs (whole turns, parts, negative and tiny sweeps, many
// steps, NaN and infinite centres and radii) and polylines (repeats, runs of repeats, -0 against 0, NaN corners, one
// and no points). Then 100,000 arc steps and a 1,000,000-point polyline are timed both ways, warm, best of three. Run
// from web/:
//   node --expose-gc --import tsx packages/shapefile/src/featureWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { NO_WASM } from "@rodeo.build/format";
import { arcPoint } from "@rodeo.build/vwx/bounds";
import { arcSamples, arcSamplesTs, distinctPoints, distinctPointsTs, flatOf, pointsOf } from "./feature.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

await wasm.use(await WebAssembly.compile(readFileSync(new URL("../shapefile.wasm", import.meta.url))));
check(wasm.inUse(), "shapefile.wasm starts");

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The editor's featureOf arc loop as it was (arcPoint from vwx/bounds), for the reference. */
function editorArc(cx: number, cy: number, rx: number, ry: number, start: number, sweep: number, n: number, full: boolean): number[] {
  const pts: number[] = [];
  for (let i = 0; i <= (full ? n - 1 : n); i++) {
    const p = arcPoint({ x: cx, y: cy }, Math.abs(rx), Math.abs(ry), start + (sweep * i) / n);
    pts.push(p.x, p.y);
  }
  return pts;
}

/** The editor's polyline filter as it was. */
function editorDistinct(xy: number[]): number[] {
  const pts = pointsOf(Float64Array.from(xy));
  const kept = pts.filter((p, i, a) => i === 0 || p.x !== a[i - 1]!.x || p.y !== a[i - 1]!.y);
  return kept.flatMap((p) => [p.x, p.y]);
}

function diffs(a: ArrayLike<number>, b: ArrayLike<number>): number {
  if (a.length !== b.length) return Math.max(a.length, b.length);
  let n = 0;
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) n++;
  return n;
}

const edge = [0, -0, NaN, Infinity, -Infinity, 1e300, 5e-324, 1, -1, 360, -360, 720, 0.5];
let arcs = 0;
let arcDiffs = 0;
let arcPoints = 0;
let distinctCases = 0;
let distinctDiffs = 0;
let distinctPts = 0;

for (let seed = 1; seed <= 300; seed++) {
  const rand = rng(seed);
  const pick = (): number => (rand() < 0.15 ? edge[Math.floor(rand() * edge.length)]! : (rand() - 0.5) * 4000);
  const cx = pick();
  const cy = pick();
  const rx = pick();
  const ry = pick();
  const start = rand() < 0.5 ? (rand() - 0.5) * 720 : pick();
  const sweep = rand() < 0.4 ? (rand() < 0.5 ? 360 : -360) * (1 + Math.floor(rand() * 3)) * (rand() < 0.5 ? 1 : 0.5) : pick();
  // featureOf's step count: at least 8, one per 5 degrees of turn
  const n = Math.max(8, Math.ceil((Math.abs(sweep) / 360) * 72));
  const full = Math.abs(sweep) >= 360;
  if (!Number.isFinite(n) || n > 5000) continue;
  arcs++;
  const ref = editorArc(cx, cy, rx, ry, start, sweep, n, full);
  const ts = arcSamplesTs(cx, cy, Math.abs(rx), Math.abs(ry), start, sweep, n, full);
  const raw = wasm.call(14, [Float64Array.of(cx, cy, Math.abs(rx), Math.abs(ry), start, sweep, n, full ? 1 : 0)]);
  if (raw === NO_WASM) {
    check(false, `arc ${seed}: module handed back`);
    continue;
  }
  const got = raw as Float64Array;
  const d = diffs(got, ref) + diffs(ts, ref);
  arcDiffs += d;
  arcPoints += ref.length / 2;
  if (d > 0) check(false, `arc ${seed}: ${d} differences from featureOf`);
}
check(arcDiffs === 0, `${arcs} arcs, ${arcPoints} points against featureOf's loop, ${arcDiffs} differences`);

for (let seed = 1; seed <= 300; seed++) {
  const rand = rng(1000 + seed);
  const n = Math.floor(rand() * 40);
  const xy: number[] = [];
  for (let i = 0; i < n; i++) {
    const roll = rand();
    if (i > 0 && roll < 0.3) xy.push(xy[xy.length - 2]!, xy[xy.length - 1]!);
    else if (roll < 0.36) xy.push(edge[Math.floor(rand() * edge.length)]!, edge[Math.floor(rand() * edge.length)]!);
    else xy.push(Math.round(rand() * 6) * 0.5, Math.round(rand() * 6) * 0.5);
  }
  const flat = Float64Array.from(xy);
  const ref = editorDistinct(xy);
  const ts = distinctPointsTs(flat);
  // operation 1015 directly: the points in a room, the kept ones read back from its start
  const room = wasm.room(flat.length * 8 + 8);
  if (!room) {
    check(false, `polyline ${seed}: no room`);
    continue;
  }
  const base = (8 - (room.at % 8)) % 8;
  new Float64Array(room.view.buffer, room.view.byteOffset + base, flat.length).set(flat);
  const kept = wasm.call(1015, [room.at + base, flat.length]);
  const raw = new Float64Array(room.view.buffer, room.view.byteOffset + base, Number(kept)).slice();
  room.free();
  if (kept === NO_WASM) {
    check(false, `polyline ${seed}: module handed back`);
    continue;
  }
  const d = diffs(raw, ref) + diffs(ts, ref);
  distinctCases++;
  distinctPts += n;
  distinctDiffs += d;
  if (d > 0) check(false, `polyline ${seed}: ${d} differences`);
}
check(distinctDiffs === 0, `${distinctCases} polylines, ${distinctPts} points against featureOf's filter, ${distinctDiffs} differences`);

// the routed exports agree with the references too
{
  const xy = flatOf([{ x: 1, y: 2 }, { x: 1, y: 2 }, { x: 3, y: 4 }]);
  check(diffs(distinctPoints(xy), Float64Array.of(1, 2, 3, 4)) === 0, "distinctPoints (routed) drops the repeat");
  check(diffs(arcSamples(0, 0, 1, 1, 0, 90, 8, false), editorArc(0, 0, 1, 1, 0, 90, 8, false)) === 0, "arcSamples (routed) matches the arc loop");
}

function time(f: () => unknown): number {
  let best = Infinity;
  for (let k = 0; k < 3; k++) {
    const t0 = performance.now();
    f();
    best = Math.min(best, performance.now() - t0);
  }
  return best;
}
const bigArcTs = time(() => arcSamplesTs(1, 2, 3, 4, 10, 360 * 1000, 100_000, false));
const bigArcMod = time(() => arcSamples(1, 2, 3, 4, 10, 360 * 1000, 100_000, false));
console.log(`time 100,000 arc steps: TypeScript ${bigArcTs.toFixed(1)} ms, module (routed) ${bigArcMod.toFixed(1)} ms (warm, best of 3)`);
const bigXy = new Float64Array(2_000_000);
for (let i = 0; i < bigXy.length; i++) bigXy[i] = Math.floor(i / 6) * 0.5;
const polyTs = time(() => distinctPointsTs(bigXy));
const polyMod = time(() => distinctPoints(bigXy));
console.log(`time 1,000,000-point polyline (repeats): TypeScript ${polyTs.toFixed(1)} ms, module (routed) ${polyMod.toFixed(1)} ms (warm, best of 3)`);

if (failures > 0) {
  console.log(`${failures} FAILED`);
  process.exit(1);
}
console.log("all ok");
