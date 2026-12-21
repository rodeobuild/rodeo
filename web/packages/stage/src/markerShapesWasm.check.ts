// Checks stage.wasm (the Rust in ../rust/src/marker_shapes.rs, module 65, ops 6501 to 6518) against markerShapes.ts's
// xxxTs bodies, on seeded made-up markers: every kind (section, section line, elevation, interior elevation, detail,
// drawing label, reference marker with its leaders, benchmark, north arrow, scale bar and its step, data tag, legend,
// symmetry label, centre mark, slope dimension, bubble arrow), with degenerate ones too (zero and negative radii, the
// level and upright slopes, short axes, empty words). Compares each routed function with its TypeScript body to the bit
// (numbers by Object.is, the words and the keys too), counts the module's answers and its hand-offs (through wasm.call),
// and times the TypeScript against the module for the section and slope markers.
// Run from web/:
//   npx tsx packages/stage/src/markerShapesWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure stage.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import * as M from "./markerShapes.ts";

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

const moduleCalls = new Map<number, number>();
let handed = 0;
const realCall = wasm.call.bind(wasm);
(wasm as unknown as { call: unknown }).call = (op: number, args: unknown[]) => {
  moduleCalls.set(op, (moduleCalls.get(op) ?? 0) + 1);
  const out = realCall(op, args as never);
  if (out === NO_WASM) handed++;
  return out;
};
// the two drawings the module answers on the fast lane (sectionMarker, slopeDimension) are counted through fastInto
const realFastInto = wasm.fastInto.bind(wasm);
(wasm as unknown as { fastInto: unknown }).fastInto = (op: number, input: ArrayLike<number>, out: Float64Array, strict?: boolean) => {
  moduleCalls.set(op, (moduleCalls.get(op) ?? 0) + 1);
  const k = realFastInto(op, input, out, strict);
  if (k < 0) handed++;
  return k;
};

/** Equal to the bit: numbers by Object.is, and the same keys and words throughout. */
function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number") return Object.is(a, b);
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a as object).sort();
  const kb = Object.keys(b as object).sort();
  if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
  return ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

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

const WORDS = ["", "A", "12", "S3", "FOH", "Stage Left", "1:20", "é", "Section 4/B", "x"];
const TARGET = 300;
let cases = 0;

type Rnd = () => number;
const pick = <T,>(rnd: Rnd, xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)];
const num = (rnd: Rnd, span = 60): number => (rnd() - 0.5) * span;
const pt = (rnd: Rnd) => ({ x: num(rnd), y: num(rnd) });
const radius = (rnd: Rnd): number => (rnd() < 0.08 ? pick(rnd, [0, -1, NaN]) : 0.2 + rnd() * 5);

/** runs a routed function and its TypeScript body on the same inputs and counts the case */
function both<T>(label: string, op: number, routed: () => T, ts: () => T): void {
  cases++;
  const before = moduleCalls.get(op) ?? 0;
  const want = ts();
  const got = routed();
  check(same(got, want), `${label}: ${JSON.stringify(got)} against ${JSON.stringify(want)}`);
  check((moduleCalls.get(op) ?? 0) === before + 1, `${label} went to the module`);
}

for (let seed = 1; seed <= TARGET; seed++) {
  const rnd = prng(seed + 6500);
  const r = radius(rnd);
  const a = pt(rnd);
  const b = rnd() < 0.1 ? { ...a } : pt(rnd);
  const look = rnd() < 0.5 ? "left" : "right";
  const word = () => pick(rnd, WORDS);

  const number = word();
  const sheet = word();
  both("sectionMarker", 6502, () => M.sectionMarker(a, b, look, r, number, sheet), () => M.sectionMarkerTs(a, b, look, r, number, sheet));

  const pts = Array.from({ length: 2 + Math.floor(rnd() * 4) }, () => pt(rnd));
  if (rnd() < 0.2 && pts.length > 1) pts[1] = { ...pts[0] };
  const config = pick(rnd, ["section", "partial", "elevation"] as const);
  const gap = rnd() < 0.4 ? null : rnd() * 20;
  const line = { config, look, gap } as const;
  both("sectionLine", 6503, () => M.sectionLine(pts, line, r, number, sheet), () => M.sectionLineTs(pts, line, r, number, sheet));

  both("elevationMarker", 6504, () => M.elevationMarker(a, b, r, number, sheet), () => M.elevationMarkerTs(a, b, r, number, sheet));

  const numbers = [word(), word(), word(), word()];
  const angle = rnd() * 6.3;
  both("interiorElevation", 6505, () => M.interiorElevation(a, angle, r, numbers, sheet), () => M.interiorElevationTs(a, angle, r, numbers, sheet));

  both("detailCallout", 6506, () => M.detailCallout(a, b, r, number, sheet), () => M.detailCalloutTs(a, b, r, number, sheet));

  const u = { x: Math.cos(rnd() * 6.3), y: Math.sin(rnd() * 6.3) };
  both("detailLeader", 6507, () => M.detailLeader(a, u, r, number, sheet), () => M.detailLeaderTs(a, u, r, number, sheet));

  const title = word();
  const scale = word();
  const minLine = rnd() * 30;
  both("drawingLabel", 6508, () => M.drawingLabel(a, r, number, sheet, title, scale, minLine), () => M.drawingLabelTs(a, r, number, sheet, title, scale, minLine));

  const arrow = rnd() < 0.5 ? null : rnd() * 6.3;
  const note = word();
  const leader = rnd() < 0.4 ? null : { target: pt(rnd), kind: pick(rnd, ["line", "arc", "bezier"] as const), radius: rnd() * 30, shoulder: rnd() < 0.2 ? 0 : rnd() * 10, angle: rnd() * 3, side: pick(rnd, [-1, 0, 1] as const), arrowLength: rnd() * 4, arrowWidth: rnd() * 3 };
  both("referenceMarker", 6509, () => M.referenceMarker(a, r, number, sheet, note, arrow, leader), () => M.referenceMarkerTs(a, r, number, sheet, note, arrow, leader));

  both("elevationBenchmark", 6510, () => M.elevationBenchmark(a, r, number, sheet), () => M.elevationBenchmarkTs(a, r, number, sheet));

  const north = rnd() * 6.3;
  both("northArrow", 6511, () => M.northArrow(a, north, r), () => M.northArrowTs(a, north, r));

  const least = rnd() < 0.1 ? 0 : rnd() * 2_000_000;
  const imperial = rnd() < 0.5;
  both("scaleBarStep", 6512, () => M.scaleBarStep(least, imperial), () => M.scaleBarStepTs(least, imperial));

  const labels = Array.from({ length: Math.floor(rnd() * 6) }, () => word());
  const step = rnd() < 0.1 ? 0 : rnd() * 20;
  const height = rnd() < 0.1 ? -1 : rnd() * 3;
  both("scaleBar", 6513, () => M.scaleBar(a, step, height, labels), () => M.scaleBarTs(a, step, height, labels));

  const tagText = word();
  const tagHeight = rnd() < 0.1 ? 0 : rnd() * 3;
  both("dataTag", 6514, () => M.dataTag(a, b, tagText, tagHeight), () => M.dataTagTs(a, b, tagText, tagHeight));

  const names = Array.from({ length: Math.floor(rnd() * 5) }, () => word());
  const size = rnd() * 4;
  both("legendLayout", 6515, () => M.legendLayout(a, title, names, size), () => M.legendLayoutTs(a, title, names, size));

  const bar = rnd() < 0.1 ? 0 : rnd() * 12;
  both("symmetryLabel", 6516, () => M.symmetryLabel(a, b, bar), () => M.symmetryLabelTs(a, b, bar));

  const halfU = rnd() * 8;
  const halfV = rnd() * 8;
  const beyond = rnd() * 3;
  both("centreMark", 6517, () => M.centreMark(a, u, halfU, halfV, beyond), () => M.centreMarkTs(a, u, halfU, halfV, beyond));

  const slope = {
    style: pick(rnd, ["riserun", "ratio", "percent", "degrees"] as const),
    base: rnd() < 0.1 ? 0 : 1 + rnd() * 12,
    run: rnd() < 0.1 ? -1 : 1 + rnd() * 6,
    text: rnd() < 0.1 ? 0 : 0.5 + rnd() * 2,
  } as const;
  const sa = pt(rnd);
  const sb = rnd() < 0.15 ? { x: sa.x + 5, y: sa.y } : rnd() < 0.1 ? { x: sa.x, y: sa.y + 5 } : pt(rnd);
  both("slopeDimension", 6518, () => M.slopeDimension(sa, sb, slope), () => M.slopeDimensionTs(sa, sb, slope));

  const sharedArrowAngle = rnd() * 6.3;
  both("bubbleArrow", 6501, () => M.bubbleArrow(a, r, sharedArrowAngle), () => M.bubbleArrowTs(a, r, sharedArrowAngle));
}

check(handed === 0, `the module handed back ${handed} calls it should have answered`);

// Timing: a section marker and a slope dimension, the two most used
function timeOf(f: () => unknown): number {
  f();
  const reps = 20000;
  const t0 = performance.now();
  for (let i = 0; i < reps; i++) f();
  return ((performance.now() - t0) / reps) * 1000;
}
const ta = { x: 0, y: 0 };
const tb = { x: 12, y: 3 };
const slope = { style: "riserun", base: 12, run: 6, text: 1 } as const;
const secTs = timeOf(() => M.sectionMarkerTs(ta, tb, "left", 1, "3", "A1"));
const secRouted = timeOf(() => M.sectionMarker(ta, tb, "left", 1, "3", "A1"));
const slopeTs = timeOf(() => M.slopeDimensionTs(ta, tb, slope));
const slopeRouted = timeOf(() => M.slopeDimension(ta, tb, slope));
console.log(`timing, sectionMarker: ${secTs.toFixed(2)} µs TypeScript, ${secRouted.toFixed(2)} µs module (routed)`);
console.log(`timing, slopeDimension (rise over run): ${slopeTs.toFixed(2)} µs TypeScript, ${slopeRouted.toFixed(2)} µs module (routed)`);

const perOp = [...moduleCalls.entries()].sort((x, y) => x[0] - y[0]).map(([op, n]) => `${op}:${n}`).join(" ");
console.log(`cases ${cases} across 18 kinds; module calls by op ${perOp}; module handed ${handed} of ${[...moduleCalls.values()].reduce((s, n) => s + n, 0)} calls`);
console.log(failures === 0 ? "all checks passed" : `${failures} checks failed`);
process.exitCode = failures === 0 ? 0 : 1;
