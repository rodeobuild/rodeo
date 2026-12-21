// Checks geom.wasm (rust/src/vla_mesh.rs, module 65: op 6501 sphereFaces, op 6502 cylinderFaces) against the TypeScript
// bodies in vlaMesh.ts (sphereFacesTs, cylinderFacesTs), which objects.ts's ADDSPHERE, ADDCYLINDER and ADDCONE ported.
// Seeded made-up input: centres anywhere (including the origin and NaN), radii from zero and negative to large, heights
// from zero to negative, cones and cylinders, and LISP unit factors (1, 25.4, 1e-6, 0.001). Every face's every corner is
// compared to the bit (Object.is). The routed calls run strictly, so every case must reach the module. Then times both
// on 2,000 calls of each.
// Run from web/:
//   perl -e 'alarm 600; exec @ARGV' node --expose-gc --import tsx packages/geom/src/vlaMeshWasm.check.ts
// `npx tsx scripts/rust.ts check` makes sure geom.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { cylinderFaces, cylinderFacesTs, sphereFaces, sphereFacesTs } from "./vlaMesh.ts";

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
  if ((op === 6501 || op === 6502) && wasm.inUse()) {
    moduleCalls.set(op, (moduleCalls.get(op) ?? 0) + 1);
    return wasm.strict(op, input);
  }
  return realCall(op, input);
};

let seed = 0x6501;
const rnd = (): number => {
  seed = (seed * 1103515245 + 12345) >>> 0;
  return seed / 4294967296;
};
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)] as T;
const range = (lo: number, hi: number): number => lo + rnd() * (hi - lo);
const coord = (): number => pick([range(-1e4, 1e4), range(-10, 10), 0, -0, range(-1, 1), NaN]);
const radius = (): number => pick([range(0, 1000), 0, -0, range(-50, 50), 1e-9, 3]);
const factor = (): number => pick([1, 25.4, 1e-6, 0.001, range(0.1, 10)]);

function sameFaces(a: number[][], b: number[][]): boolean {
  if (a.length !== b.length) return false;
  return a.every((f, i) => f.length === b[i]!.length && f.every((v, k) => Object.is(v, b[i]![k])));
}

let cases = 0;
for (let i = 0; i < 2000; i++) {
  const c = [coord(), coord(), coord()];
  const r = radius();
  const k = factor();
  check(sameFaces(sphereFaces(c, r, k), sphereFacesTs(c, r, k)), `sphereFaces case ${i}`);
  const h = pick([range(-200, 200), 0, range(0, 500)]);
  const cone = rnd() < 0.5;
  check(sameFaces(cylinderFaces(c, r, h, cone, k), cylinderFacesTs(c, r, h, cone, k)), `cylinderFaces case ${i} (cone ${cone})`);
  cases++;
}

const c0 = [1000, -500, 20];
let t0 = performance.now();
for (let i = 0; i < 2000; i++) sphereFacesTs(c0, 50 + i, 25.4);
const tsSphere = performance.now() - t0;
t0 = performance.now();
for (let i = 0; i < 2000; i++) sphereFaces(c0, 50 + i, 25.4);
const modSphere = performance.now() - t0;
t0 = performance.now();
for (let i = 0; i < 2000; i++) cylinderFacesTs(c0, 50 + i, 300, false, 25.4);
const tsCyl = performance.now() - t0;
t0 = performance.now();
for (let i = 0; i < 2000; i++) cylinderFaces(c0, 50 + i, 300, false, 25.4);
const modCyl = performance.now() - t0;

console.log(`sphereFaces: ${cases} cases compared; TS ${tsSphere.toFixed(2)} ms, module ${modSphere.toFixed(2)} ms (2,000 spheres)`);
console.log(`cylinderFaces: ${cases} cases compared (cones and cylinders); TS ${tsCyl.toFixed(2)} ms, module ${modCyl.toFixed(2)} ms (2,000 cylinders)`);
check((moduleCalls.get(6501) ?? 0) >= cases && (moduleCalls.get(6502) ?? 0) >= cases, "every case reached the module");
console.log(failures ? `${failures} FAILED` : "all cases equal");
process.exit(failures ? 1 : 0);
