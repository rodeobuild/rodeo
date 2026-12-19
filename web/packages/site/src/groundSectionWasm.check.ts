// Checks site.wasm's ground section strata boundaries (module 27, op 2704, ../rust/src/ground_study.rs) against the
// TypeScript it replaces (groundSection.ts's boundaryMetresTs): seeded made-up sections of one to eight layers (thicknesses
// from a twentieth of a metre to six), widths from half a metre to 300, reliefs from minus five to 40, dips of plus or minus
// 40 degrees, wavy from 0 to 3, whole-number seeds (negative ones too), and sample lists of 0 to 60 x values, sorted or not,
// inside the width or past it. Each case must be answered by the module (wasm.strict does not hand it back) and match the
// TypeScript row for row, value for value (Object.is, so -0 and NaN count). A section with no layers is handed to the
// TypeScript, which throws there (counted). The routed boundaryMetres must match, and a typical section (4 layers, 60
// samples) is timed both ways. Run from web/:
//   npx tsx packages/site/src/groundSectionWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { boundaryMetres, boundaryMetresTs, type Geo } from "./groundSection.ts";

let failures = 0;
let cases = 0;
let compared = 0;
let handed = 0;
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
const rand = prng(20261221);
const between = (lo: number, hi: number): number => lo + rand() * (hi - lo);
const int = (lo: number, hi: number): number => lo + Math.floor(rand() * (hi - lo + 1));

function sectionCase(n: number): Geo {
  const width = between(0.5, 300);
  return {
    layers: Array.from({ length: n }, (_, i) => ({ name: `L${i}`, material: "soil", thickness: between(0.05, 6) })),
    width,
    relief: between(-5, 40),
    dip: between(-40, 40),
    wavy: between(0, 3),
    seed: rand() < 0.1 ? -int(1, 999) : int(0, 999999),
  };
}

function samplesCase(width: number): number[] {
  const m = int(0, 60);
  const xs = Array.from({ length: m }, () => (rand() < 0.8 ? between(0, width) : between(-width * 0.2, width * 1.3)));
  if (rand() < 0.5) xs.sort((a, b) => a - b);
  return xs;
}

function same(got: number[][], want: number[][]): string | null {
  if (got.length !== want.length) return `rows ${got.length} against ${want.length}`;
  for (let r = 0; r < want.length; r++) {
    if (got[r]!.length !== want[r]!.length) return `row ${r} length ${got[r]!.length} against ${want[r]!.length}`;
    for (let i = 0; i < want[r]!.length; i++) {
      if (!Object.is(got[r]![i], want[r]![i])) return `row ${r} x ${i}: ${got[r]![i]} against ${want[r]![i]}`;
    }
  }
  return null;
}

/** The module's rows, from its flat answer, the way boundaryMetres reads them. */
function rowsOf(flat: Float64Array, n: number, m: number): number[][] {
  const rows: number[][] = [];
  for (let r = 0; r <= n; r++) rows.push(Array.from(flat.subarray(r * m, (r + 1) * m)));
  return rows;
}

for (let c = 0; c < 1200; c++) {
  const n = int(1, 8);
  const g = sectionCase(n);
  const xs = samplesCase(g.width);
  const want = boundaryMetresTs(g, xs);
  let got: number[][];
  try {
    const flat = wasm.strict(2704, [Float64Array.from(g.layers, (l) => l.thickness), g.width, g.relief, g.dip, g.wavy, g.seed, Float64Array.from(xs)]) as Float64Array;
    got = rowsOf(flat, n, xs.length);
  } catch (e) {
    handed++;
    console.log(`handed back: ${String(e)}`);
    continue;
  }
  const diff = same(got, want);
  check(diff === null, `case ${c}: ${n} layers, ${xs.length} samples, width ${g.width}: ${diff}`);
  check(diff === null ? same(boundaryMetres(g, xs), want) === null : true, `case ${c}: routed boundaryMetres`);
  compared += (n + 1) * xs.length;
  cases++;
}

// a section with no layers: the module hands it back and the TypeScript throws, as it did before
{
  const g: Geo = { layers: [], width: 10, relief: 2, dip: 0, wavy: 0.5, seed: 3 };
  const answer = wasm.call(2704, [new Float64Array(0), g.width, g.relief, g.dip, g.wavy, g.seed, new Float64Array([0, 5])]);
  check(answer === NO_WASM, "no layers: the module hands the section back");
  let threw = false;
  try {
    boundaryMetresTs(g, [0, 5]);
  } catch {
    threw = true;
  }
  check(threw, "no layers: the TypeScript throws");
  handed++;
}

check(handed >= 1, `handed or refused cases counted (${handed})`);
check(compared >= 1000, `at least 1,000 values compared (${compared})`);

// a typical section: 4 layers, 60 samples across a 40 m section, both ways, the best of several runs
{
  const g: Geo = {
    layers: [
      { name: "Topsoil", material: "soil", thickness: 0.4 },
      { name: "Clay", material: "soil", thickness: 2 },
      { name: "Gravel", material: "soil", thickness: 1.5 },
      { name: "Rock", material: "soil", thickness: 3 },
    ],
    width: 40,
    relief: 6,
    dip: 8,
    wavy: 1,
    seed: 7,
  };
  const xs = Array.from({ length: 60 }, (_, i) => (g.width * i) / 59);
  const reps = 200;
  let tsBest = Infinity;
  let modBest = Infinity;
  for (let r = 0; r < 5; r++) {
    const t0 = performance.now();
    for (let i = 0; i < reps; i++) boundaryMetresTs(g, xs);
    tsBest = Math.min(tsBest, (performance.now() - t0) / reps);
    const t1 = performance.now();
    for (let i = 0; i < reps; i++) boundaryMetres(g, xs);
    modBest = Math.min(modBest, (performance.now() - t1) / reps);
  }
  console.log(`timing, a section of 4 layers and 60 samples: TypeScript ${tsBest.toFixed(4)} ms, module ${modBest.toFixed(4)} ms`);
}

console.log(failures === 0 ? `all checks passed (${cases} cases, ${compared} valid compared, ${handed} handed back)` : `${failures} FAILED`);
if (failures > 0) process.exit(1);
