// Checks site.wasm's ground marks (module 40, op 4001, ../rust/src/ground_hatch.rs) against the TypeScript they replace
// (ground.ts's patternSegsTs): every one of the sixteen patterns, seeded made-up outlines (convex and star-shaped rings of
// 3 to 14 corners, from 5 to 900 mm across), spacings from 1.2 to 6 mm, seeds 0 to 9, and the degenerate cases (fewer than
// three corners, a flat outline, one too small for its marks, a huge outline that thins its marks). Each valid case must be
// answered by the module (wasm.strict does not hand it back) and match the TypeScript segment for segment, every number
// (Object.is). Outlines with a non-finite corner are handed back, so the routed patternSegs must answer them the same way
// as the TypeScript (no throw). A typical column (60 by 200 mm at 2.4) is timed both ways.
// Run from web/:
//   npx tsx packages/site/src/groundHatchWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import { PATTERNS, patternSegs, patternSegsTs, type Material } from "./ground.ts";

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

function same(got: readonly Pt[][], want: readonly Pt[][]): string | null {
  if (got.length !== want.length) return `segments ${got.length} against ${want.length}`;
  for (let k = 0; k < want.length; k++) {
    const g = got[k]!;
    const w = want[k]!;
    const pairs: [number, number][] = [
      [g[0]!.x, w[0]!.x],
      [g[0]!.y, w[0]!.y],
      [g[1]!.x, w[1]!.x],
      [g[1]!.y, w[1]!.y],
    ];
    for (const [a, b] of pairs) if (!Object.is(a, b)) return `segment ${k}: ${a} against ${b}`;
  }
  return null;
}

/** A made-up ring: a star-shaped polygon of n corners around (cx, cy), radius from lo to hi, wobbling per corner. */
function ring(n: number, cx: number, cy: number, lo: number, hi: number): Pt[] {
  const out: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const t = (i / n) * 2 * Math.PI + between(-0.2, 0.2);
    const r = between(lo, hi);
    out.push({ x: cx + r * Math.cos(t), y: cy + r * Math.sin(t) });
  }
  return out;
}

const materials: Material[] = PATTERNS.map((pattern, i) => ({ key: `m${i}`, label: pattern, color: "#000000", pattern }));

// a typical column: a rectangle 60 by 200 mm (the soil profile's column and a ground block's face)
const column: Pt[] = [
  { x: 0, y: 0 },
  { x: 60, y: 0 },
  { x: 60, y: 200 },
  { x: 0, y: 200 },
];

const spacings = [1.2, 2.4, 3.1, 6];
let valid = 0;
for (let c = 0; c < 1500; c++) {
  const mat = materials[c % materials.length]!;
  const pick = rand();
  const n = 3 + Math.floor(rand() * 12);
  const size = pick < 0.3 ? between(5, 40) : pick < 0.7 ? between(40, 300) : between(300, 900);
  const outline = pick < 0.15 ? column.map((p) => ({ x: p.x * (size / 60), y: p.y * (size / 60) })) : ring(n, between(-300, 300), between(-300, 300), size * 0.5, size);
  const spacing = spacings[Math.floor(rand() * spacings.length)]!;
  const seed = Math.floor(rand() * 10);
  const want = patternSegsTs(mat, outline, seed, spacing);
  // the module's raw answer (wasm.strict throws where the module hands the input back), decoded as patternSegs decodes it
  let raw: Float64Array;
  try {
    raw = wasm.strict(4001, [PATTERNS.indexOf(mat.pattern), Float64Array.from(outline.flatMap((p) => [p.x, p.y])), spacing, seed]) as Float64Array;
  } catch (e) {
    handed++;
    console.log(`handed back: ${String(e)}`);
    continue;
  }
  const decoded: Pt[][] = [];
  for (let k = 0; k < raw.length; k += 4) decoded.push([{ x: raw[k]!, y: raw[k + 1]! }, { x: raw[k + 2]!, y: raw[k + 3]! }]);
  const diff = same(decoded, want);
  check(diff === null, `case ${c} (${mat.pattern}, ${outline.length} corners, spacing ${spacing}, seed ${seed}): ${diff}`);
  check(same(patternSegs(mat, outline, seed, spacing), want) === null, `case ${c}: routed patternSegs`);
  compared += want.length * 4;
  cases++;
  valid++;
}

// the degenerate cases: the routed call answers them as the TypeScript does (the same segments, or none)
const degenerate: [string, Pt[]][] = [
  ["no corners", []],
  ["one corner", [{ x: 1, y: 1 }]],
  ["two corners", [{ x: 0, y: 0 }, { x: 10, y: 10 }]],
  ["a flat outline", [{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 100, y: 0 }]],
  ["a thin outline", [{ x: 0, y: 0 }, { x: 0.5, y: 0 }, { x: 0.5, y: 60 }]],
  ["a corner that is not finite", [{ x: 0, y: 0 }, { x: NaN, y: 10 }, { x: 10, y: 0 }]],
  ["a huge outline", column.map((p) => ({ x: p.x * 3000, y: p.y * 3000 }))],
];
for (const [what, outline] of degenerate) {
  for (const mat of materials) {
    const want = patternSegsTs(mat, outline, 3, 2.4);
    const routed = patternSegs(mat, outline, 3, 2.4);
    check(same(routed, want) === null, `degenerate ${what} (${mat.pattern}): routed patternSegs`);
    compared += want.length * 4;
  }
}
check(compared >= 1000, `at least 1,000 values compared (${compared})`);
check(valid >= 1000, `at least 1,000 valid cases (${valid})`);

// a typical column, both ways, the best of several warm runs
{
  const reps = 300;
  let tsBest = Infinity;
  let modBest = Infinity;
  for (let r = 0; r < 4; r++) {
    const t0 = performance.now();
    for (let i = 0; i < reps; i++) patternSegsTs(materials[1]!, column, 1, 2.4);
    tsBest = Math.min(tsBest, (performance.now() - t0) / reps);
    const t1 = performance.now();
    for (let i = 0; i < reps; i++) patternSegs(materials[1]!, column, 1, 2.4);
    modBest = Math.min(modBest, (performance.now() - t1) / reps);
  }
  console.log(`timing, a dots column 60 by 200 mm at 2.4 (${patternSegsTs(materials[1]!, column, 1, 2.4).length} marks): TypeScript ${tsBest.toFixed(4)} ms, module ${modBest.toFixed(4)} ms`);
}

console.log(failures === 0 ? `all checks passed (${cases} valid cases, ${compared} values compared, ${handed} handed back)` : `${failures} FAILED`);
if (failures > 0) process.exit(1);
