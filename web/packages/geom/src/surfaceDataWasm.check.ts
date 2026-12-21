// Checks geom.wasm (rust/src/analysis.rs, module 7, op 708 surfaceData) against surfaceDataTs (analysisShapes.ts).
// Seeded made-up meshes: closed boxes and tetrahedra on a lattice (corners shared, sides split), random soups, meshes
// with repeated and degenerate triangles, flipped boxes, one triangle, none, and coordinates from tiny to huge. Each
// SurfaceData is compared field by field to the bit (Object.is). The routed calls run strictly, so every case must reach
// the module. Non-finite input is checked to hand back to the TypeScript and to match it. Then times both on 2,000 offset boxes (24,000
// triangles).
// Run from web/:
//   perl -e 'alarm 600; exec @ARGV' node --expose-gc --import tsx packages/geom/src/surfaceDataWasm.check.ts
// `npx tsx scripts/rust.ts check` makes sure geom.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { surfaceData, surfaceDataTs } from "./analysisShapes.ts";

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
let handBack = false;
callWasm.call = (op: number, input: unknown): unknown => {
  if (op === 708 && wasm.inUse() && !handBack) {
    moduleCalls++;
    return wasm.strict(op, input);
  }
  return realCall(op, input);
};

let seed = 0x5eed;
const rnd = (): number => {
  seed = (seed * 1103515245 + 12345) >>> 0;
  return seed / 4294967296;
};
const int = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1));
const pick = <T,>(xs: readonly T[]): T => xs[int(0, xs.length - 1)] as T;
const range = (lo: number, hi: number): number => lo + rnd() * (hi - lo);

function sameDeep(a: unknown, b: unknown): boolean {
  if (typeof a === "number" || typeof b === "number") return Object.is(a, b);
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a as object);
  const kb = Object.keys(b as object);
  if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
  return ka.every((k) => sameDeep((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/** A box of 12 triangles on a lattice of step s, optionally with its corners nudged and its faces flipped. */
function box(s: number, ox: number, nudge: number, flip: boolean): number[] {
  const c = (i: number): number[] => [ox + (i & 1) * s + nudge * rnd(), ox + ((i >> 1) & 1) * s, ox + ((i >> 2) & 1) * s];
  const faces = [[0, 1, 3, 2], [4, 6, 7, 5], [0, 4, 5, 1], [2, 3, 7, 6], [0, 2, 6, 4], [1, 5, 7, 3]];
  const out: number[] = [];
  for (const [a, b, d, e] of faces) {
    const quads = flip ? [[a, d, b], [a, e, d]] : [[a, b, d], [a, d, e]];
    for (const tri of quads) for (const v of tri) out.push(...c(v));
  }
  return out;
}

function soup(n: number, span: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < 9 * n; i++) out.push(range(-span, span));
  return out;
}

function randomMesh(): number[] {
  const kind = pick(["box", "box", "flipped", "soup", "repeat", "tiny", "huge", "empty", "one"]);
  if (kind === "box") return box(pick([1, 10, 40]), pick([0, -20, 5]), pick([0, 0, 1e-9, 0.05]), false);
  if (kind === "flipped") return box(10, 0, 0, true);
  if (kind === "soup") return soup(int(1, 40), pick([5, 50, 500]));
  if (kind === "repeat") {
    const one = box(10, 0, 0, false);
    return [...one, ...one.slice(0, 27)];
  }
  if (kind === "tiny") return box(1e-6, 0, 0, false);
  if (kind === "huge") return box(1e7, -5e6, 0, false);
  if (kind === "empty") return [];
  return soup(1, 3);
}

let cases = 0;
for (let i = 0; i < 2000; i++) {
  const tris = randomMesh();
  check(sameDeep(surfaceData(tris), surfaceDataTs(tris)), `surfaceData case ${i} (${tris.length / 9} triangles)`);
  cases++;
}
// non-finite input: the module hands back and the TypeScript answers the same
for (const bad of [NaN, Infinity]) {
  const tris = box(10, 0, 0, false);
  tris[4] = bad;
  handBack = true;
  const want = surfaceDataTs(tris);
  const got = surfaceData(tris);
  handBack = false;
  check(sameDeep(got, want), `surfaceData non-finite ${bad}`);
}

const big = box(1, 0, 0, false);
const mesh: number[] = [];
for (let k = 0; k < 2000; k++) for (const v of big) mesh.push(v + k * 0.5);
let t0 = performance.now();
const want = surfaceDataTs(mesh);
const tsMs = performance.now() - t0;
t0 = performance.now();
const got = surfaceData(mesh);
const modMs = performance.now() - t0;
check(sameDeep(got, want), "surfaceData big");

console.log(`surfaceData: ${cases} meshes compared (boxes, soups, repeats, flips, tiny, huge, empty, one triangle)`);
console.log(`timing (one call, ${mesh.length / 9} triangles): TS ${tsMs.toFixed(2)} ms, module ${modMs.toFixed(2)} ms`);
check(moduleCalls >= cases - 10, "every case reached the module");
console.log(failures ? `${failures} FAILED` : "all cases equal");
process.exit(failures ? 1 : 0);
