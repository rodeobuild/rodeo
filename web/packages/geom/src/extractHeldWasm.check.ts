// Checks the held edge lists of geom.wasm's extract tools (../rust/src/extract.rs, ops 813 to 815) and HeldPieces
// (extractShapes.ts): a picking's edge list kept in the module under a key, and nearestPiece by key, against
// nearestPieceTs on seeded made-up edges (empty lists, one edge, repeated edges, long lists). Covers: 1,000 lists held,
// asked and dropped (the held count back to its base); edges changing (the old holder dropped, a new one for the new
// list); a key dropped by the module (answers -1, and the holder holds again); a key never held; a module started afresh
// between calls; 1,000 holders collected without a drop (the registry drops them; needs --expose-gc); and timings at
// 2,000 edges: x200 nearestPiece by TypeScript, by the copying op, and by key. Run from web/:
//   node --expose-gc --import tsx packages/geom/src/extractHeldWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { newHeldKey } from "./boundsIndex.ts";
import { wasm } from "./wasm.ts";
import { HeldPieces, nearestPiece, nearestPieceTs } from "./extractShapes.ts";
import type { SolidEdge } from "./solidOps.ts";

type V = [number, number, number];

let failures = 0;
let cases = 0;
function check(ok: boolean, what: string): void {
  cases++;
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

function prng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const vec = (rnd: () => number): V => [rnd() * 20 - 10, rnd() * 20 - 10, rnd() * 20 - 10];

/** One made-up edge: endpoints, face normals and directions, convexity. */
function edgeOf(rnd: () => number): SolidEdge {
  return { a: vec(rnd), b: vec(rnd), n1: vec(rnd), n2: vec(rnd), d1: vec(rnd), d2: vec(rnd), convex: rnd() < 0.5 };
}

/** A list of `n` edges; some repeat the one before, some are zero-length. */
function listOf(rnd: () => number, n: number): SolidEdge[] {
  const out: SolidEdge[] = [];
  for (let i = 0; i < n; i++) {
    const r = rnd();
    if (r < 0.08 && out.length) out.push(out[out.length - 1]);
    else if (r < 0.14) {
      const e = edgeOf(rnd);
      out.push({ ...e, b: e.a });
    } else out.push(edgeOf(rnd));
  }
  return out;
}

const pointOf = (rnd: () => number): number[] => vec(rnd);

/** The holder's key (HeldPieces keeps it private; the check reads it to drop or ask it directly). */
const keyOf = (h: HeldPieces): number => (h as unknown as { key: number }).key;

const bytes = readFileSync(new URL("../geom.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `geom.wasm starts (${bytes.length} bytes)`);
const gcNow = (globalThis as { gc?: () => void }).gc;
check(typeof gcNow === "function", "run with --expose-gc (node --expose-gc)");
const base = wasm.held();

// ---- A: 1,000 lists held, asked and dropped ----
{
  const rnd = prng(11);
  for (let i = 0; i < 1000; i++) {
    const edges = listOf(rnd, i % 7 === 0 ? 0 : 1 + Math.floor(rnd() * 60));
    const h = new HeldPieces(edges);
    const before = wasm.held();
    for (let k = 0; k < 3; k++) {
      const p = pointOf(rnd);
      const got = h.nearest(p);
      check(got === nearestPieceTs(edges, p), `A: list ${i}, point ${k}: by key equals TypeScript`);
    }
    check(wasm.held() === before + 1, `A: list ${i} held once (${wasm.held()}, was ${before})`);
    h.drop();
    check(wasm.held() === before, `A: list ${i} dropped (${wasm.held()}, was ${before})`);
    h.drop();
    check(wasm.held() === before, `A: a second drop frees nothing (${wasm.held()})`);
  }
  check(wasm.held() === base, `A: every list dropped (${wasm.held()}, base ${base})`);
}

// ---- B: edges changing: the old list is dropped, a holder for the new list ----
{
  const rnd = prng(12);
  for (let i = 0; i < 200; i++) {
    const e1 = listOf(rnd, 5 + (i % 30));
    const h1 = new HeldPieces(e1);
    const p = pointOf(rnd);
    check(h1.nearest(p) === nearestPieceTs(e1, p), `B: list ${i} before the change`);
    const e2 = [...e1, edgeOf(rnd)];
    h1.drop();
    check(wasm.held() === base, `B: the old list of ${i} is dropped on the change`);
    const h2 = new HeldPieces(e2);
    for (let k = 0; k < 2; k++) {
      const q = pointOf(rnd);
      check(h2.nearest(q) === nearestPieceTs(e2, q), `B: list ${i} after the change, point ${k}`);
    }
    h2.drop();
  }
  check(wasm.held() === base, `B: all changed lists dropped (${wasm.held()})`);
}

// ---- C: a key the module dropped answers -1; the holder holds again and the answer is the same ----
{
  const rnd = prng(13);
  const edges = listOf(rnd, 40);
  const h = new HeldPieces(edges);
  const p = pointOf(rnd);
  check(h.nearest(p) === nearestPieceTs(edges, p), "C: first ask");
  const key = keyOf(h);
  check(key > 0, "C: the holder has a key once asked");
  check(wasm.strict(815, [key]) === 1, "C: the module drops the key");
  check(wasm.strict(814, [key, Float64Array.from(p)]) === -1, "C: a dropped key answers -1");
  check(wasm.strict(815, [key]) === 0, "C: dropping it again frees nothing");
  const q = pointOf(rnd);
  check(h.nearest(q) === nearestPieceTs(edges, q), "C: the holder holds again and answers the same");
  check(wasm.held() === base + 1, `C: held again once (${wasm.held()}, base ${base})`);
  check(keyOf(h) === key, "C: the holder keeps its key when it holds again");
  h.drop();
  check(wasm.held() === base, `C: dropped (${wasm.held()})`);
}

// ---- D: keys never held ----
{
  const never = newHeldKey();
  const p = Float64Array.from([1, 2, 3]);
  check(wasm.strict(814, [never, p]) === -1, "D: a key never held answers -1");
  check(wasm.strict(815, [never]) === 0, "D: dropping a key never held frees nothing");
  check(wasm.held() === base, `D: nothing held by those asks (${wasm.held()})`);
}

// ---- E: a module started afresh between calls loses the lists; the answers stay the same ----
{
  const rnd = prng(14);
  const edges = listOf(rnd, 50);
  const h = new HeldPieces(edges);
  const p = pointOf(rnd);
  check(h.nearest(p) === nearestPieceTs(edges, p), "E: before the restart");
  const key = keyOf(h);
  await wasm.use(null);
  await wasm.use(bytes);
  check(wasm.inUse(), "E: the module starts again");
  check(wasm.strict(814, [key, Float64Array.from(p)]) === -1, "E: the fresh module does not keep the list");
  const q = pointOf(rnd);
  check(h.nearest(q) === nearestPieceTs(edges, q), "E: after the restart the holder answers the same");
  check(wasm.held() === 1, `E: the fresh module keeps one list (${wasm.held()})`);
  h.drop();
  check(wasm.held() === 0, `E: dropped in the fresh module (${wasm.held()})`);
}

// ---- F: holders collected without a drop: the registry drops their lists (needs --expose-gc) ----
if (typeof gcNow === "function") {
  const rnd = prng(15);
  // each holder is made and asked inside a function, so no reference to it outlives the call
  const askOwner = (i: number): void => {
    const edges = listOf(rnd, 3 + (i % 25));
    const h = new HeldPieces(edges);
    const p = pointOf(rnd);
    if (h.nearest(p) !== nearestPieceTs(edges, p)) check(false, `F: owner ${i} by key equals TypeScript`);
  };
  const before = wasm.held();
  for (let i = 0; i < 1000; i++) askOwner(i);
  check(wasm.held() === before + 1000, `F: 1,000 holders held (${wasm.held()}, was ${before})`);
  for (let t = 0; t < 200 && wasm.held() !== before; t++) {
    gcNow();
    await new Promise<void>((done) => setTimeout(done, 0));
  }
  check(wasm.held() === before, `F: the 1,000 collected holders dropped their lists (${wasm.held()}, was ${before})`);
  check(wasm.held() === base, `F: back to the base (${wasm.held()}, base ${base})`);
}

// ---- timings: x200 nearestPiece at 2,000 edges ----
function best(f: () => unknown): number {
  let b = Infinity;
  for (let r = 0; r < 3; r++) {
    const t0 = performance.now();
    f();
    b = Math.min(b, performance.now() - t0);
  }
  return b;
}
const timingRnd = prng(16);
const big = listOf(timingRnd, 2000);
const probes: number[][] = [];
for (let k = 0; k < 200; k++) probes.push(pointOf(timingRnd));
const tsT = best(() => probes.map((p) => nearestPieceTs(big, p)));
const copyT = best(() => probes.map((p) => nearestPiece(big, p)));
const held = new HeldPieces(big);
held.nearest(probes[0]);
const keyT = best(() => probes.map((p) => held.nearest(p)));
held.drop();
check(wasm.held() === base, `timing: the timing holder dropped (${wasm.held()})`);

console.log(`extract held check: ${cases} cases, ${failures} failures`);
console.log(
  `timing (x200 nearestPiece on ${big.length} edges, best of 3): TypeScript ${tsT.toFixed(2)} ms, copying op ${copyT.toFixed(2)} ms, by key ${keyT.toFixed(2)} ms`,
);
if (failures) process.exit(1);
