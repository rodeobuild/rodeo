// Checks geom.wasm (rust/src/chain.rs, module 9, ops 904 chainSections, 905 ribTriangles, 906 liftedFaces) against the
// TypeScript bodies (chainExtrudeShapes.ts: chainSectionsTs, ribTrianglesTs, liftedFacesTs). Seeded made-up input: profiles
// with 0 to 6 continuous points and 0 to 4 repeating shapes of 0 to 6 points, a locus or none, top and bottom datums, NaN
// and infinities; ribs at made-up places with thicknesses and elevations from zero to negative, sections of 0 to 6 points;
// triangle lists of 0 to 60 numbers (partial triangles too), bases of zero and negative. Every result is compared to the
// bit (Object.is, -0 and NaN included). The routed calls run strictly, so every case must reach the module. Then times the
// TypeScript and the module on a 2,000-point profile and 2,000 faces.
// Run from web/:
//   perl -e 'alarm 600; exec @ARGV' node --expose-gc --import tsx packages/geom/src/chainSectionsWasm.check.ts
// `npx tsx scripts/rust.ts check` makes sure geom.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import {
  chainSections,
  chainSectionsTs,
  liftedFaces,
  liftedFacesTs,
  ribTriangles,
  ribTrianglesTs,
  type ChainDatum,
  type ChainProfile,
  type ChainRib,
} from "./chainExtrudeShapes.ts";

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
  if ((op === 904 || op === 905 || op === 906) && wasm.inUse()) {
    moduleCalls.set(op, (moduleCalls.get(op) ?? 0) + 1);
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
const rnd = prng(20261221);
const int = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1));
const pick = <T,>(xs: readonly T[]): T => xs[int(0, xs.length - 1)] as T;
const range = (lo: number, hi: number): number => lo + rnd() * (hi - lo);
const num = (): number => pick([range(-80, 80), range(-80, 80), 0, -0, 1e-9, NaN, Infinity, -Infinity, 3, 40]);

function sameValue(a: unknown, b: unknown): boolean {
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return Object.is(a, b);
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a as object);
  const kb = Object.keys(b as object);
  if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
  return ka.every((k) => sameValue((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

function shape(maxN: number): Pt[] {
  const n = int(0, maxN);
  const out: Pt[] = [];
  for (let i = 0; i < n; i++) out.push({ x: num(), y: num() });
  return out;
}

function randomProfile(): ChainProfile {
  const reps = pick([0, 1, 2, 4]);
  const repeating: Pt[][] = [];
  for (let i = 0; i < reps; i++) repeating.push(shape(6));
  return { continuous: shape(6), repeating, locus: pick([null, null, { x: num(), y: num() }]) };
}

let sectionCases = 0;
for (let i = 0; i < 3000; i++) {
  const profile = randomProfile();
  const datum: ChainDatum = pick(["top", "bottom"]);
  check(sameValue(chainSections(profile, datum), chainSectionsTs(profile, datum)), `chainSections case ${i}`);
  sectionCases++;
}
const big: ChainProfile = {
  continuous: Array.from({ length: 2000 }, (_, i) => ({ x: Math.sin(i), y: Math.cos(i) })),
  repeating: [Array.from({ length: 3 }, (_, i) => ({ x: i, y: 1 }))],
  locus: null,
};
check(sameValue(chainSections(big, "top"), chainSectionsTs(big, "top")), "chainSections big");
let t0 = performance.now();
for (let k = 0; k < 200; k++) chainSectionsTs(big, "top");
const tsSections = (performance.now() - t0) / 200;
t0 = performance.now();
for (let k = 0; k < 200; k++) chainSections(big, "top");
const modSections = (performance.now() - t0) / 200;

let ribCases = 0;
for (let i = 0; i < 3000; i++) {
  const rib: ChainRib = { at: { x: num(), y: num() }, out: { x: num(), y: num() }, across: { x: num(), y: num() } };
  const section = shape(6);
  const o = { flip: false, centerRibs: false, cornerRibs: false, datum: "top" as const, thickness: pick([num(), 2, 0.5]), spacing: 1, elevation: pick([num(), 0, 300]) };
  check(sameValue(ribTriangles(rib, section, o), ribTrianglesTs(rib, section, o)), `ribTriangles case ${i}`);
  ribCases++;
}

let faceCases = 0;
for (let i = 0; i < 3000; i++) {
  const n = int(0, 60);
  const tris: number[] = [];
  for (let k = 0; k < n; k++) tris.push(num());
  const base = pick([0, -0, 12.5, -3, NaN, num()]);
  check(sameValue(liftedFaces(tris, base), liftedFacesTs(tris, base)), `liftedFaces case ${i}`);
  faceCases++;
}
const faces = Array.from({ length: 2000 * 9 }, (_, i) => Math.sin(i));
t0 = performance.now();
for (let k = 0; k < 200; k++) liftedFacesTs(faces, 7.5);
const tsFaces = (performance.now() - t0) / 200;
t0 = performance.now();
for (let k = 0; k < 200; k++) liftedFaces(faces, 7.5);
const modFaces = (performance.now() - t0) / 200;

console.log(`chainSections: ${sectionCases} profiles compared; TS ${tsSections.toFixed(3)} ms, module ${modSections.toFixed(3)} ms (2,000 points)`);
console.log(`ribTriangles: ${ribCases} ribs compared`);
console.log(`liftedFaces: ${faceCases} lists compared; TS ${tsFaces.toFixed(3)} ms, module ${modFaces.toFixed(3)} ms (2,000 faces)`);
console.log(`module calls: 904 ${moduleCalls.get(904) ?? 0}, 905 ${moduleCalls.get(905) ?? 0}, 906 ${moduleCalls.get(906) ?? 0}`);
check((moduleCalls.get(904) ?? 0) > 0 && (moduleCalls.get(905) ?? 0) > 0 && (moduleCalls.get(906) ?? 0) > 0, "every case reached the module");
console.log(failures ? `${failures} FAILED` : "all cases equal");
process.exit(failures ? 1 : 0);
