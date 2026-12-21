// Checks site.wasm's slope numbers (module 4, op 458: ../rust/src/grade_shapes.rs, slope_text, written as toFixed writes
// them) against the TypeScript they replace (gradeShapes.ts's slopeTextTs) and against slopeLabel's original text (the
// toFixed calls it had before, copied here as the reference), to the bit: slopes from minus two to plus two, zero, tiny
// and huge values, and exact ties at the last place (0.125 and 0.5 with digits 0 to 2, which toFixed rounds up); each of the
// four modes (percent, permille, angle, ratio); digits from 0 to 12. Each module answer is taken with wasm.strict (a
// handed-back call throws) and compared as strings. slopeLabel is compared for every definition. Refused digit counts
// (101, -1, 1.5) and a non-finite slope are compared through the routed wrapper: the TypeScript's own behaviour, a
// RangeError or the words, must be the same. Run from web/:
//   perl -e 'alarm 600; exec @ARGV' node --expose-gc --import tsx packages/site/src/slopeTextWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { slopeLabel, slopeText, slopeTextTs, GRADE_DEFINITIONS, type GradeDefinition } from "./gradeShapes.ts";

let failures = 0;
let cases = 0;
let texts = 0;
let labels = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../site.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `site.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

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
const rand = prng(20261224);
const between = (lo: number, hi: number): number => lo + rand() * (hi - lo);

/** The slope labels as they were written before (the reference for slopeLabel). */
function slopeLabelRef(slope: number, definition: GradeDefinition, precision: number): string {
  const fixed = (v: number): string => v.toFixed(precision);
  if (definition === "Percent") return `${fixed(slope * 100)}%`;
  if (definition === "Permille") return `${fixed(slope * 1000)}‰`;
  if (definition === "Angle") return `${fixed((Math.atan(slope) * 180) / Math.PI)}°`;
  if (!(slope > 0)) return "Level";
  return definition === "Run/Rise Ratio" ? `${fixed(1 / slope)}:1` : `1:${fixed(1 / slope)}`;
}

/** Runs a function, answering its value or the error it threw (as its name). */
function outcome<T>(fn: () => T): string {
  try {
    return `value ${String(fn())}`;
  } catch (e) {
    return `threw ${(e as Error).name}`;
  }
}

const slopes: number[] = [0, -0, 1e-12, 1e-300, 1e6, 1e15, -1e15, 0.125, 0.5, 0.0125, 1 / 3, 2 / 3, 0.02, 0.005];
for (let i = 0; i < 400; i++) slopes.push(between(-2, 2), between(0, 0.3), between(-0.05, 0.05));
const digitsList = [0, 1, 2, 3, 5, 8, 12];
for (const slope of slopes) {
  for (const mode of [0, 1, 2, 3] as const) {
    for (const digits of digitsList) {
      const want = slopeTextTs(mode, slope, digits);
      const got = wasm.strict(458, [mode, slope, digits]);
      cases++;
      texts++;
      check(got === want, `slope ${slope} mode ${mode} digits ${digits}: ${String(got)} against ${want}`);
      const routed = slopeText(mode, slope, digits);
      check(routed === want, `slopeText routed ${slope} mode ${mode} digits ${digits}`);
    }
  }
  for (const definition of GRADE_DEFINITIONS) {
    for (const precision of [0, 1, 2, 4]) {
      cases++;
      labels++;
      check(slopeLabel(slope, definition, precision) === slopeLabelRef(slope, definition, precision), `slopeLabel ${slope} ${definition} ${precision}`);
    }
  }
}

// exact ties: toFixed rounds them up, the module as well
for (const [slope, digits] of [[0.125, 0], [0.00125, 0], [0.125, 2], [-0.125, 1], [0.5, 0], [0.025, 1], [1.5, 0]] as const) {
  for (const mode of [0, 2, 3] as const) {
    cases++;
    const want = slopeTextTs(mode, slope, digits);
    const got = wasm.strict(458, [mode, slope, digits]);
    check(got === want, `a tie at ${digits} places, mode ${mode}: ${String(got)} against ${want}`);
  }
}

// refused: the routed wrapper answers what the TypeScript does (a RangeError for digits toFixed refuses)
for (const [mode, slope, digits] of [[0, 0.1, 101], [0, 0.1, -1], [1, 0.1, 1.5], [0, Number.NaN, 2], [2, Number.POSITIVE_INFINITY, 1], [3, 0, 2]] as const) {
  cases++;
  const want = outcome(() => slopeTextTs(mode, slope, digits));
  const routed = outcome(() => slopeText(mode, slope, digits));
  check(want === routed, `refused ${mode} ${slope} ${digits}: ${routed} against ${want}`);
}

// timing: 2,000 labels
function timed(label: string, fn: () => unknown, reps: number): number {
  let best = Infinity;
  for (let k = 0; k < reps; k++) {
    const t0 = performance.now();
    fn();
    best = Math.min(best, performance.now() - t0);
  }
  console.log(`${label}: ${best.toFixed(3)} ms`);
  return best;
}
const tsTime = timed("2,000 slope numbers, TypeScript", () => { for (let i = 0; i < 2000; i++) slopeTextTs(0, i / 1000, 2); }, 5);
const modTime = timed("2,000 slope numbers, module", () => { for (let i = 0; i < 2000; i++) wasm.strict(458, [0, i / 1000, 2]); }, 5);
console.log(`times: slope numbers ${(tsTime / modTime).toFixed(2)}x (TypeScript over module)`);

console.log(
  failures === 0
    ? `all checks passed (${cases} cases: ${texts} module numbers, ${labels} labels, refused inputs too)`
    : `${failures} FAILED`,
);
process.exit(failures === 0 ? 0 : 1);
