// Checks nearOrigin (meshFile.ts) with its extent and move from vwx.wasm (op 1427, rust/src/mesh_origin.rs) against
// nearOriginTs, to the bit. nearOrigin moves points in place, so each side gets its own copy of a made-up model. Run from web/:
//   npx tsx packages/vwx/src/meshOriginWasm.check.ts </dev/null
//
// Models are seeded and made up: near and far (past 10 km in the file's units), with and without a tree, instances, lines,
// points and groups, with frames in mm, inches and metres, with NaN coordinates, and with no points at all. Output says
// counts only. A trap or any difference fails. Ends with a timing on a large model, warm, on each side.

import { readFileSync } from "node:fs";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { nearOrigin, nearOriginTs } from "./meshFile.ts";
import { wasm } from "./wasm.ts";

const t0 = performance.now();
await wasm.use(readFileSync(new URL("../vwx.wasm", import.meta.url)));

const ROUNDS = Number(process.env.VWX_ROUNDS ?? 1);

let compared = 0;
let failures = 0;
let moved = 0;
let handed = 0;
const shown: string[] = [];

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

type Model = Record<string, unknown>;

/** A made-up model: the points of its parts, a tree with groups, instances, lines and points, scaled to near or far. */
function randomModel(r: () => number): Model {
  const scale = r() < 0.5 ? 1000 : r() < 0.5 ? 1e7 : 5e9;
  const offset = (r() - 0.5) * 2 * scale;
  const xyz = (n: number): Float64Array => {
    const out = new Float64Array(3 * n);
    for (let i = 0; i < out.length; i++) out[i] = offset + (r() - 0.5) * scale * 0.1;
    if (r() < 0.02 && out.length > 0) out[0] = Number.NaN;
    return out;
  };
  const node = (depth: number): Model => {
    const groups: Model[] = [];
    if (depth < 2) for (let g = 0; g < Math.floor(r() * 3); g++) groups.push(node(depth + 1));
    const instances = Array.from({ length: Math.floor(r() * 3) }, () => ({ matrix: Array.from({ length: 16 }, (_, i) => (i === 9 || i === 10 || i === 11 ? offset + (r() - 0.5) * scale : i % 5 === 0 ? 1 : 0)) }));
    const parts = Array.from({ length: Math.floor(r() * 3) }, () => ({ xyz: xyz(1 + Math.floor(r() * 4)) }));
    const out: Model = { parts, groups, instances };
    if (r() < 0.5) out.lines = [{ points: xyz(1 + Math.floor(r() * 3)) }];
    if (r() < 0.5) out.points = [{ at: xyz(1) }];
    return out;
  };
  const file: Model = { parts: [{ xyz: xyz(1 + Math.floor(r() * 5)) }] };
  if (r() < 0.8) file.frame = { mm: pick(r, [1, 1000, 25.4]) };
  if (r() < 0.7) file.tree = { top: node(0) };
  return file;
}

function pick<T>(r: () => number, xs: readonly T[]): T {
  return xs[Math.floor(r() * xs.length)]!;
}

/** Deep copy with typed arrays kept, so the two sides each move their own points. */
function copy<T>(x: T): T {
  return structuredClone(x);
}

for (let k = 0; k < 700 * ROUNDS; k++) {
  const r = rng(300 + k);
  const model = randomModel(r);
  const want = { value: nearOriginTs(copy(model) as never) };
  let got: { value?: unknown; error?: string };
  try {
    got = { value: nearOrigin(copy(model) as never) };
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      handed++;
      continue;
    }
    got = { error: (e as Error).message };
  }
  compared++;
  if (got.error !== undefined) {
    failures++;
    if (shown.length < 15) shown.push(`model ${k} threw ${got.error}`);
    continue;
  }
  if ((got.value as { moved?: unknown }).moved !== undefined) moved++;
  const d = differ(got.value, want.value);
  if (d) {
    failures++;
    if (shown.length < 15) shown.push(`model ${k}: ${d}`);
  }
}

console.log(`${compared} comparisons: ${failures} failures, ${moved} moved, ${handed} handed to the TypeScript`);
for (const s of shown) console.log(`  ${s}`);

// timing: a large model of 200,000 points in a far place, warm, on each side
{
  const n = 200_000;
  const r = rng(7);
  const big: Model = { frame: { mm: 1000 }, parts: [{ xyz: Float64Array.from({ length: 3 * n }, (_, i) => (i % 3 === 2 ? 5 : 5e6 + r() * 1000)) }] };
  const time = (f: () => unknown, reps: number): number => {
    f();
    const s = performance.now();
    for (let i = 0; i < reps; i++) f();
    return (performance.now() - s) / reps;
  };
  const tsMs = time(() => nearOriginTs(copy(big) as never), 3);
  const modMs = time(() => nearOrigin(copy(big) as never), 3);
  console.log(`timing, warm, ${n} points: TypeScript ${tsMs.toFixed(2)} ms, module-routed ${modMs.toFixed(2)} ms (copies included)`);
}

console.log(`${(performance.now() - t0) / 1000} s`);
if (failures > 0) process.exit(1);
