// Checks geom.wasm (rust/src/covered_lines.rs, module 19, op 1900) against keptSegmentsTs in coveredLines.ts on 1,200 seeded
// made-up sets of segments: coincident, reversed and overlapping lines, lines that end on another's end, collinear pieces,
// zero-length and tiny segments, NaN coordinates, and sets of 0 to 12 segments. Each call runs the routed keptSegments with
// wasm.strict (op 1900 forced to strict, so a trap or a hand-off fails), and every flag must match. Then it times 200 dimension
// lines, TypeScript against the module (best of three, warm). Run from web/:
//   node --expose-gc --import tsx packages/geom/src/coveredLinesWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure geom.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { keptSegments, keptSegmentsTs } from "./coveredLines.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../geom.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), "geom.wasm starts");
console.log(`geom.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

const callWasm = wasm as unknown as { call: (op: number, input: unknown) => unknown };
const realCall = callWasm.call;
let moduleCalls = 0;
callWasm.call = (op: number, input: unknown): unknown => {
  if (op === 1900) {
    moduleCalls++;
    return wasm.strict(op, input);
  }
  return realCall(op, input);
};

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

type Gen = () => number;

/** Segments on a small grid (so they coincide, overlap and share ends), with some reversed, tiny, zero-length or NaN. */
function segments(rng: Gen, kind: number): number[] {
  const n = Math.floor(rng() * 13);
  const out: number[] = [];
  const pts: number[][] = [];
  for (let i = 0; i < n; i++) {
    let ax = Math.floor(rng() * 7) * 10;
    let ay = Math.floor(rng() * 7) * 10;
    let bx = Math.floor(rng() * 7) * 10;
    let by = Math.floor(rng() * 7) * 10;
    if (kind === 0 && pts.length && rng() < 0.4) {
      // a copy of an earlier segment, reversed or not: coincident lines
      const p = pts[Math.floor(rng() * pts.length)];
      [ax, ay, bx, by] = rng() < 0.5 ? p : [p[2], p[3], p[0], p[1]];
    } else if (kind === 1 && rng() < 0.3) {
      // a zero-length segment, or one of a tiny length
      bx = ax + (rng() < 0.5 ? 0 : 1e-10);
      by = ay;
    } else if (kind === 2 && rng() < 0.2) {
      ax = Number.NaN;
    } else if (kind === 3) {
      // collinear pieces: a long line cut into parts along the grid's x axis
      ay = 0;
      by = 0;
      bx = ax + Math.floor(rng() * 4) * 5;
    }
    pts.push([ax, ay, bx, by]);
    out.push(ax, ay, bx, by);
  }
  return out;
}

const sameFlags = (a: readonly number[], b: readonly number[]): boolean => a.length === b.length && a.every((v, i) => v === b[i]);

const CASES = 1200;
let kept = 0;
let dropped = 0;
for (let c = 0; c < CASES; c++) {
  const rng = prng(0xc0de0000 + c);
  const seg = segments(rng, c % 4);
  const ts = keptSegmentsTs(seg);
  const mod = keptSegments(seg);
  check(sameFlags(ts, mod), `case ${c}: flags differ (kind ${c % 4}, ${seg.length / 4} segments): ts ${ts.join("")} module ${mod.join("")}`);
  for (const f of ts) (f === 1 ? (kept += 1) : (dropped += 1));
}
console.log(`covered lines checks: ${CASES} cases, ${kept} segments kept and ${dropped} dropped, ${moduleCalls} module calls`);
check(moduleCalls === CASES, "the module answered every case");

// Timing: 200 dimension lines, a mix of distinct lines and copies, on a grid.
const timeRng = prng(0xfeed);
const many: number[] = [];
for (let i = 0; i < 200; i++) {
  const ax = Math.floor(timeRng() * 60) * 3;
  const ay = Math.floor(timeRng() * 60) * 3;
  const bx = ax + Math.floor(timeRng() * 40) * 3;
  const by = ay + Math.floor(timeRng() * 40) * 3;
  many.push(ax, ay, bx, by);
}
const best = (run: () => number): number => {
  let b = Number.POSITIVE_INFINITY;
  for (let r = 0; r < 3; r++) {
    const t0 = performance.now();
    run();
    b = Math.min(b, performance.now() - t0);
  }
  return b;
};
const tsMs = best(() => keptSegmentsTs(many).length);
const modMs = best(() => keptSegments(many).length);
console.log(`timing, 200 dimension lines (best of three, warm): TypeScript ${tsMs.toFixed(3)} ms, module ${modMs.toFixed(3)} ms`);

if (failures) {
  console.log(`${failures} failures`);
  process.exit(1);
}
console.log("all checks passed");
