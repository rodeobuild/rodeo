// Checks geom.wasm (rust/src/script_offset.rs, module 46, ops 4601 and 4602) against the TypeScript bodies of the Python
// script's 2D offset and area (scriptOffset.ts: offsetPathTs, areaTs). Seeded made-up paths: open and closed, zero to
// forty points, repeats in a row, near-repeats (1e-10 apart), a closing point that repeats the first, collinear runs,
// reversed winding, sharp and right-angle corners, NaN in a point; offset distances of ± a few mm, zero, tiny, huge and
// NaN, smooth joins on and off. The offsets are compared number by number (Object.is) and the thrown errors by message;
// each call reaches the module (run strictly). Then times the TypeScript and the module on a 5,000-point closed outline.
// Run from web/:
//   perl -e 'alarm 600; exec @ARGV' node --expose-gc --import tsx packages/geom/src/scriptOffsetWasm.check.ts
// `npx tsx scripts/rust.ts check` makes sure geom.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import { areaOf, areaTs, offsetPath, offsetPathTs } from "./scriptOffset.ts";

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
const moduleCalls = new Map<number, number>();
callWasm.call = (op: number, input: unknown): unknown => {
  if (op >= 4601 && op <= 4602 && wasm.inUse()) {
    moduleCalls.set(op, (moduleCalls.get(op) ?? 0) + 1);
    return wasm.strict(op, input);
  }
  return realCall(op, input);
};
const calls = (op: number): number => moduleCalls.get(op) ?? 0;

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
const rnd = prng(20261224);
const int = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1));
const pick = <T,>(xs: readonly T[]): T => xs[int(0, xs.length - 1)];
const range = (lo: number, hi: number): number => lo + rnd() * (hi - lo);

function randomPath(): { pts: Pt[]; closed: boolean } {
  const n = pick([0, 1, 2, 2, 3, 3, 4, 5, 8, 12, 40]);
  const kind = pick(["random", "random", "square", "collinear", "repeats", "nan", "near"]);
  const pts: Pt[] = [];
  for (let i = 0; i < n; i++) {
    if (kind === "square") pts.push(pick([{ x: 0, y: 0 }, { x: 60, y: 0 }, { x: 60, y: 40 }, { x: 0, y: 40 }]));
    else if (kind === "collinear") pts.push({ x: i * 7, y: 3 });
    else if (kind === "repeats") pts.push(pts.length && rnd() < 0.4 ? { ...pts[pts.length - 1] as Pt } : { x: range(-50, 50), y: range(-50, 50) });
    else if (kind === "nan") pts.push({ x: i === 2 ? NaN : range(-50, 50), y: range(-50, 50) });
    else if (kind === "near") pts.push({ x: i * 10 + (i % 2) * 1e-10, y: (i % 3) * 5 });
    else pts.push({ x: range(-50, 50), y: range(-50, 50) });
  }
  const closed = rnd() < 0.5;
  if (closed && pts.length > 1 && rnd() < 0.3) pts.push({ ...pts[0] as Pt });
  return { pts, closed };
}

function sameList(a: readonly Pt[], b: readonly Pt[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (!Object.is(a[i]!.x, b[i]!.x) || !Object.is(a[i]!.y, b[i]!.y)) return false;
  }
  return true;
}

function outcome(f: () => Pt[]): { pts: Pt[] } | { error: string } {
  try {
    return { pts: f() };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

let cases = 0;
let thrown = 0;
let points = 0;
for (let c = 0; c < 8000; c++) {
  const { pts, closed } = randomPath();
  const d = pick([range(-12, 12), range(-12, 12), 3, -3, 0, 1e-6, 1e5, NaN, range(-1, 1)]);
  const smooth = rnd() < 0.5;
  const before = calls(4601);
  const got = outcome(() => offsetPath(pts, closed, d, smooth));
  const want = outcome(() => offsetPathTs(pts, closed, d, smooth));
  check(calls(4601) === before + 1, `offset case ${c} reaches the module`);
  if ("error" in want) {
    thrown++;
    check("error" in got && got.error === want.error, `offset case ${c}: module ${JSON.stringify(got)}, TypeScript error ${want.error}`);
  } else {
    check("pts" in got && sameList(got.pts, want.pts), `offset case ${c} (closed ${closed}, smooth ${smooth}, d ${d}): differs`);
    points += want.pts.length;
  }
  const beforeArea = calls(4602);
  const ga = areaOf(pts);
  const wa = areaTs(pts);
  check(calls(4602) === beforeArea + 1, `area case ${c} reaches the module`);
  check(Object.is(ga, wa), `area case ${c}: module ${ga}, TypeScript ${wa}`);
  cases++;
}
console.log(`offset: ${cases} paths compared (${thrown} refused with the same error), ${points.toLocaleString("en")} offset points, and their areas`);

// timing: a 5,000-point closed outline (a wobbly ring) and its offset
const ring: Pt[] = [];
for (let i = 0; i < 5000; i++) {
  const t = (i / 5000) * 2 * Math.PI;
  const r = 100 + 5 * Math.sin(7 * t);
  ring.push({ x: r * Math.cos(t), y: r * Math.sin(t) });
}
function time(f: () => unknown): number {
  for (let i = 0; i < 10; i++) f();
  const runs: number[] = [];
  for (let r = 0; r < 5; r++) {
    const t0 = performance.now();
    for (let i = 0; i < 10; i++) f();
    runs.push((performance.now() - t0) / 10);
  }
  return Math.min(...runs);
}
console.log(
  `timing, warm, best of five (ms): offset 5,000-point ring TS ${time(() => offsetPathTs(ring, true, 4, true)).toFixed(3)}, module ${time(() => offsetPath(ring, true, 4, true)).toFixed(3)}; area TS ${time(() => areaTs(ring)).toFixed(4)}, module ${time(() => areaOf(ring)).toFixed(4)}`,
);

check(failures === 0, "script offset: no differences");
console.log(failures === 0 ? "scriptOffsetWasm: 0 differences" : `scriptOffsetWasm: ${failures} differences`);
if (failures > 0) process.exitCode = 1;
