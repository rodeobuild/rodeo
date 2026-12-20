// Checks geom.wasm (rust/src/hidden_dashes.rs, module 18, op 1800) against dashPiecesTs in hiddenDashes.ts on seeded made-up
// polylines: zero-length segments, a period longer than a segment, zero, negative or NaN periods, a dash longer than its period,
// the phase carried across joins and from one polyline to the next, NaN and infinite points, huge lengths (both bodies must
// throw DASH_LIMIT_MESSAGE). Each call runs the routed dashPieces with wasm.strict (op 1800 forced to strict, so a trap or a
// hand-off fails), and every piece must match to the bit. Then it times 10,000 segments of dashes, TypeScript against the
// module (best of three, warm). Run from web/:
//   node --expose-gc --import tsx packages/geom/src/hiddenDashesWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure geom.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import { dashPieces, dashPiecesTs, DASH_LIMIT_MESSAGE } from "./hiddenDashes.ts";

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
  if (op === 1800) {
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

/** Polylines of made-up points: kind picks the trouble (repeated points, NaN, a large scale). */
function polylines(rng: Gen, kind: number): Pt[][] {
  const n = 1 + Math.floor(rng() * 4);
  const out: Pt[][] = [];
  for (let l = 0; l < n; l++) {
    const count = Math.floor(rng() * 7);
    const scale = kind === 3 ? 1e4 : 50;
    let x = (rng() * 2 - 1) * scale;
    let y = (rng() * 2 - 1) * scale;
    const line: Pt[] = [];
    for (let i = 0; i < count; i++) {
      if (!(kind === 1 && rng() < 0.4)) {
        x += (rng() * 2 - 1) * scale * 0.5;
        y += (rng() * 2 - 1) * scale * 0.5;
      }
      let px = x;
      let py = y;
      if (kind === 2 && rng() < 0.08) px = Number.NaN;
      line.push({ x: px, y: py });
    }
    out.push(line);
  }
  return out;
}

/** Dash and period: mostly positive, sometimes a dash longer than its period, a zero, negative or NaN period. */
function pattern(rng: Gen): [number, number] {
  const r = rng();
  if (r < 0.05) return [3, 0];
  if (r < 0.1) return [3, -2];
  if (r < 0.13) return [3, Number.NaN];
  if (r < 0.2) return [6, 2];
  const dash = rng() * 8;
  return [dash, dash + rng() * 6];
}

/** The two bodies' answers: the pieces, or the message they throw. */
function outcome(run: () => ArrayLike<number>): { pieces: number[] } | { error: string } {
  try {
    return { pieces: Array.from(run()) };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

const sameBits = (a: readonly number[], b: readonly number[]): boolean => a.length === b.length && a.every((v, i) => Object.is(v, b[i]));

const CASES = 1200;
let nonEmpty = 0;
let thrown = 0;
for (let c = 0; c < CASES; c++) {
  const rng = prng(0x5eed0000 + c);
  // every 100th case is a huge length: a single segment a trillion units long, which runs into the step limit
  const huge = c % 100 === 99;
  const kind = c % 5;
  const lines = huge ? [[{ x: 0, y: 0 }, { x: 1e12, y: 0 }]] : polylines(rng, kind);
  const [dash, period] = huge ? [2, 3] : pattern(rng);
  // every 97th case is infinite: its step limit is reached, as the huge ones, so keep them few
  const infinite = c % 97 === 96;
  const lines2 = infinite ? [[{ x: 0, y: 0 }, { x: Number.POSITIVE_INFINITY, y: 0 }]] : lines;
  const ts = outcome(() => dashPiecesTs(lines2, dash, period));
  const mod = outcome(() => dashPieces(lines2, dash, period));
  if ("error" in ts || "error" in mod) {
    thrown++;
    check("error" in ts && "error" in mod && ts.error === mod.error, `case ${c}: both bodies throw the same (ts ${"error" in ts ? ts.error : "no throw"}, module ${"error" in mod ? mod.error : "no throw"})`);
    check("error" in ts ? ts.error === DASH_LIMIT_MESSAGE : true, `case ${c}: the only throw is the step limit`);
    continue;
  }
  if (ts.pieces.length > 0) nonEmpty++;
  check(sameBits(ts.pieces, mod.pieces), `case ${c}: pieces differ (kind ${kind}, dash ${dash}, period ${period})`);
}
console.log(`hidden dashes checks: ${CASES} cases, ${nonEmpty} with pieces, ${thrown} throwing the step limit in both bodies, ${moduleCalls} module calls`);
check(moduleCalls >= CASES - thrown, "the module answered every case that did not throw");

// Timing: 100 polylines of 100 points (10,000 segments), each segment about 30 units with a 3 dash on a 4.5 period.
const timeRng = prng(0xbeef);
const big: Pt[][] = [];
for (let l = 0; l < 100; l++) {
  const line: Pt[] = [];
  let x = timeRng() * 1000;
  let y = timeRng() * 1000;
  for (let i = 0; i < 100; i++) {
    line.push({ x, y });
    x += (timeRng() * 2 - 1) * 30;
    y += (timeRng() * 2 - 1) * 30;
  }
  big.push(line);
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
const tsMs = best(() => dashPiecesTs(big, 3, 4.5).length);
const modMs = best(() => dashPieces(big, 3, 4.5).length);
const pieces = dashPiecesTs(big, 3, 4.5).length / 4;
console.log(`timing, 10,000 segments, ${pieces.toLocaleString("en")} pieces (best of three, warm): TypeScript ${tsMs.toFixed(1)} ms, module ${modMs.toFixed(1)} ms`);

if (failures) {
  console.log(`${failures} failures`);
  process.exit(1);
}
console.log("all checks passed");
