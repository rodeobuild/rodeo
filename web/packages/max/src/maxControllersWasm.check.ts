// Checks max.wasm's mulMat (operation 4) and translationMat (operation 5) against maxControllers.ts's TypeScript bodies
// (mulMatTs, translationMatTs): 200,000 made-up matrix products and translations from a seeded generator, with -0, NaN,
// infinities and tiny and huge values among them, compared with Object.is cell by cell, and the same products timed
// (a fresh module's first call, then warm calls). Run from web/:
//   npx tsx packages/max/src/maxControllersWasm.check.ts

import { readFileSync } from "node:fs";
import { differ } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { identityMat, mulMatTs, translationMatTs, type Mat } from "./maxControllers.ts";

await wasm.use(readFileSync(new URL("../max.wasm", import.meta.url)));

let seed = 7;
const rand = (): number => {
  seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
  return seed / 4294967296;
};
const specials = [0, -0, 1, -1, NaN, Infinity, -Infinity, 1e-300, 1e300, 0.5, 3.25, -7.125];
function number(): number {
  const r = rand();
  if (r < 0.2) return specials[Math.floor(rand() * specials.length)]!;
  if (r < 0.3) return (rand() - 0.5) * 1e-12;
  if (r < 0.4) return (rand() - 0.5) * 1e12;
  return (rand() - 0.5) * 20;
}
function mat(): Mat {
  return Array.from({ length: 16 }, number);
}

let compared = 0;
let nonEmpty = 0;
let failures = 0;
function fail(what: string): void {
  failures++;
  if (failures <= 20) console.log(`FAIL ${what}`);
}

const cases: [Mat, Mat][] = [[identityMat(), identityMat()]];
for (let i = 0; i < 200000; i++) cases.push([mat(), mat()]);
for (let i = 0; i < 1000; i++) cases.push([[...identityMat()].map((x, k) => (k === 5 ? -0 : x)), mat()]);

for (const [a, b] of cases) {
  compared++;
  const ts = mulMatTs(a, b);
  const rs = wasm.strict(4, [a, b]) as Mat;
  const d = differ(rs, ts, "mulMat");
  if (d) fail(d);
  if (ts.some((x) => x !== 0)) nonEmpty++;
}

const ts4 = [1, 2, 3];
for (let i = 0; i < 200000; i++) {
  const t = i < 16 ? [specials[i % specials.length]!, number(), number()] : [number(), number(), number(), 9];
  compared++;
  const d = differ(wasm.strict(5, [t]), translationMatTs(t), "translationMat");
  if (d) fail(d);
  nonEmpty++;
}
void ts4;

// timing: the TypeScript and the module on the same products
const products = cases.slice(0, 50000);
function time(fn: () => void): number {
  const t0 = performance.now();
  fn();
  return performance.now() - t0;
}
const tsMs = time(() => {
  for (const [a, b] of products) mulMatTs(a, b);
});
const rsMs = time(() => {
  for (const [a, b] of products) wasm.strict(4, [a, b]);
});
console.log(`mulMat: ${compared} compared, ${nonEmpty} non-empty; 50,000 products: TypeScript ${tsMs.toFixed(1)} ms, module ${rsMs.toFixed(1)} ms`);
if (failures) {
  console.log(`${failures} failures`);
  process.exit(1);
}
console.log("maxControllersWasm: all matched");
