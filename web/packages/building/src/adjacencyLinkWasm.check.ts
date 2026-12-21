// Checks building.wasm's adjacency op 1504 (rust/src/adjacency.rs, linkEnds for every link) against adjacencyShapes.ts's TypeScript
// body (linkEndsAllTs): the drawn ends of each link to the bit, on seeded made-up plans: rectangles and jittered polygons for the
// spaces' boundaries, centres inside and outside their rings, spaces that overlap (joined centre to centre), links with no rings
// crossing their line, and one-link and many-link batches. The TypeScript side runs with the module handed back (wasm.use(null)),
// so it is the TypeScript alone; the module side is linkEndsAll with the module in use. Then times the two on fifty links.
// Run from web/:
//   npx tsx packages/building/src/adjacencyLinkWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure building.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import { linkEndsAll, linkEndsAllTs, type LinkEnds } from "./adjacencyShapes.ts";

let failures = 0;
let cases = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../building.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `building.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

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

/** Two values the same to the bit (NaN, -0 and Infinity included), arrays and objects with the same keys in order. */
function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number") return Object.is(a, b);
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
  return ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/** The TypeScript body alone: the module handed back for the call, then taken again. */
async function tsOnly<T>(f: () => T): Promise<T> {
  await wasm.use(null);
  try {
    return f();
  } finally {
    await wasm.use(bytes);
  }
}

/** A made-up space's boundary: a rectangle, or a jittered polygon of three to nine corners. */
function ring(r: () => number, cx: number, cy: number): Pt[] {
  const f = (lo: number, hi: number): number => lo + (hi - lo) * r();
  if (r() < 0.5) {
    const w = f(1000, 6000);
    const d = f(1000, 6000);
    return [{ x: cx - w / 2, y: cy - d / 2 }, { x: cx + w / 2, y: cy - d / 2 }, { x: cx + w / 2, y: cy + d / 2 }, { x: cx - w / 2, y: cy + d / 2 }];
  }
  const n = 3 + Math.floor(r() * 7);
  const rad = f(800, 4000);
  return Array.from({ length: n }, (_, i) => {
    const a = (2 * Math.PI * i) / n + f(-0.3, 0.3);
    const rr = rad * f(0.6, 1.2);
    return { x: cx + rr * Math.cos(a), y: cy + rr * Math.sin(a) };
  });
}

function randomLinks(r: () => number, count: number): LinkEnds[] {
  const f = (lo: number, hi: number): number => lo + (hi - lo) * r();
  return Array.from({ length: count }, () => {
    const ax = f(-6000, 6000);
    const ay = f(-6000, 6000);
    const bx = r() < 0.1 ? ax : f(-6000, 6000);
    const by = r() < 0.1 ? ay : f(-6000, 6000);
    return { a: { x: ax, y: ay }, ringA: ring(r, ax, ay), b: { x: bx, y: by }, ringB: ring(r, bx, by) };
  });
}

for (let k = 0; k < 1400; k++) {
  const r = prng(25000 + k);
  const links = randomLinks(r, 1 + Math.floor(r() * 12));
  const ts = await tsOnly(() => linkEndsAllTs(links));
  const mod = linkEndsAll(links);
  cases += links.length;
  check(same(ts, mod), `plan ${k} differs (${links.length} links)`);
}

// the routed function, one link as a plan of its own, is the module's answer
for (let k = 0; k < 200; k++) {
  const links = randomLinks(prng(26000 + k), 1);
  cases++;
  check(same(linkEndsAll(links), await tsOnly(() => linkEndsAllTs(links))), `single link ${k} differs`);
}

// not an empty comparison: a link leaving two boxes, the ends are trimmed to their edges
{
  const box = (cx: number): Pt[] => [{ x: cx - 500, y: -500 }, { x: cx + 500, y: -500 }, { x: cx + 500, y: 500 }, { x: cx - 500, y: 500 }];
  const [[p, q]] = linkEndsAll([{ a: { x: 0, y: 0 }, ringA: box(0), b: { x: 4000, y: 0 }, ringB: box(4000) }]);
  check(Math.abs(p.x - 500) < 1e-9 && Math.abs(q.x - 3500) < 1e-9 && p.y === 0 && q.y === 0, `a link between two boxes is trimmed to their edges (${p.x} to ${q.x})`);
}

// timing: fifty links, TypeScript then module
const timing = randomLinks(prng(27000), 50);
{
  const calls = 200;
  await wasm.use(null);
  let tsBest = Infinity;
  for (let round = 0; round < 3; round++) {
    const t0 = performance.now();
    for (let c = 0; c < calls; c++) linkEndsAllTs(timing);
    tsBest = Math.min(tsBest, (performance.now() - t0) / calls);
  }
  await wasm.use(bytes);
  let modBest = Infinity;
  for (let round = 0; round < 3; round++) {
    const t0 = performance.now();
    for (let c = 0; c < calls; c++) linkEndsAll(timing);
    modBest = Math.min(modBest, (performance.now() - t0) / calls);
  }
  console.log(`timing 50 links: TypeScript ${tsBest.toFixed(3)} ms, module ${modBest.toFixed(3)} ms per plan (best of 3 x ${calls})`);
}

console.log(`adjacencyLinkWasm check: ${cases} links compared, ${failures} failures`);
process.exitCode = failures ? 1 : 0;
