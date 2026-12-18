// Checks simple_stair.rs (ops 1401 and 1402) against simpleStair.ts's ...Ts bodies, to the bit: made-up field lists with the
// names in every order, repeated names, numbers (finite, NaN, infinities, zero, negatives), strings for NumTreads ("16_",
// "12", " 7", "x", "", "2.9"), booleans and missing values; and made-up parameters for the solid with every config, widths
// and treads of 0, negative and NaN, risers from 1 to 20 and fractions. The solid's triangles are compared as numbers.
// A hand-off counts and is not compared; a TypeScript that throws must be matched by a hand-off.
// Run from web/: node --expose-gc --import tsx packages/vwx/src/simpleStairWasm.check.ts </dev/null (STAIR_ROUNDS, default 20,000.)

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { simpleStairParamsTs, simpleStairSolidTs, type SimpleStairParams } from "./simpleStair.ts";
import { rng } from "./vwxMarionette.fixtures.ts";
import { wasm } from "./wasm.ts";

await wasm.use(readFileSync(fileURLToPath(new URL("../vwx.wasm", import.meta.url))));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");
const ROUNDS = Number(process.env.STAIR_ROUNDS ?? 20000);

let failures = 0;
const shown: string[] = [];
const counts = { compared: 0, handedOver: 0, nonEmpty: 0 };
const fail = (what: string): void => {
  failures++;
  if (shown.length < 40) shown.push(what);
};

const rnd = rng(1401);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)];
const NUMS = [0, -0, 1, 900, 2800, 16, 12.5, -4, NaN, Infinity, -Infinity, 1e-9, 175];
const STRS = ["16_", "12", " 7", "x", "", "2.9", "-3", "0x1F", "9 9"];
const NAMES = ["Width", "Flr Flr Height", "Tread", "Max Riser", "Config", "NumTreads", "Other", "Width"];
const CONFIGS = ["Straight", "L", "", "straight", "U"];

/** Runs op through the module against the TypeScript body (a body that throws must hand over). */
function same(label: string, op: number, input: unknown[], ts: () => unknown): void {
  let want: unknown;
  let tsThrew = false;
  try {
    want = ts();
  } catch {
    tsThrew = true;
  }
  let got: unknown;
  try {
    got = wasm.strict(op, input);
  } catch (e) {
    if (e instanceof HandedToTypeScript || tsThrew) counts.handedOver++;
    else fail(`${label}: the module threw (${(e as Error).message})`);
    return;
  }
  if (tsThrew) return fail(`${label}: the TypeScript threw but the module answered`);
  counts.compared++;
  const norm = (v: unknown): unknown => (v instanceof Float32Array ? Array.from(v) : v);
  if (norm(want) !== null) counts.nonEmpty++;
  const d = differ(norm(got), norm(want));
  if (d) fail(`${label}: ${d}`);
}

function randomValue(): unknown {
  const r = rnd();
  if (r < 0.55) return pick(NUMS);
  if (r < 0.85) return pick(STRS);
  if (r < 0.9) return rnd() < 0.5;
  return undefined;
}

for (let i = 0; i < ROUNDS / 2; i++) {
  const fields: { name: string; value: unknown }[] = [];
  const n = Math.floor(rnd() * 9);
  for (let k = 0; k < n; k++) {
    const name = rnd() < 0.85 ? pick(NAMES) : "Config2";
    const value = name === "Config" ? (rnd() < 0.8 ? pick(CONFIGS) : randomValue()) : name === "NumTreads" && rnd() < 0.6 ? pick(STRS) : randomValue();
    fields.push({ name, value });
  }
  same(`params ${i}`, 1401, [fields], () => simpleStairParamsTs(fields as never));
}

// the fields the TypeScript reads for a record of the sample's shape, with the numbers finite
for (let i = 0; i < 50; i++) {
  const fields = [
    { name: "Width", value: 900 },
    { name: "Flr Flr Height", value: 2800 },
    { name: "Tread", value: pick([250, 280.5, 1]) },
    { name: "Max Riser", value: 190 },
    { name: "Config", value: "Straight" },
    { name: "NumTreads", value: pick(["16_", "1", "3"]) },
  ];
  same(`sample params ${i}`, 1401, [fields], () => simpleStairParamsTs(fields as never));
}

const SOLID_CONFIGS = ["Straight", "Straight", "L", ""];
for (let i = 0; i < ROUNDS / 2; i++) {
  const risers = pick([1, 2, 3, 15.5, 16, 20, 2.9, NaN, 0, 7]);
  const p: SimpleStairParams = {
    width: pick([900, 1200.25, 0, -5, NaN, 1]),
    floorHeight: pick([2800, 3000.5, 0, -1, 1e-3]),
    tread: pick([250, 280.5, 0, -3, NaN]),
    risers,
    maxRiser: 190,
    config: rnd() < 0.85 ? pick(SOLID_CONFIGS) : "Other",
  };
  same(`solid ${i}`, 1402, [p], () => simpleStairSolidTs(p));
}

// the time of both sides, warm
const SAMPLE: SimpleStairParams = { width: 900, floorHeight: 2800, tread: 280, risers: 16, maxRiser: 190, config: "Straight" };
const time = (f: () => unknown): number => {
  for (let i = 0; i < 300; i++) f();
  const t0 = performance.now();
  for (let i = 0; i < 20000; i++) f();
  return ((performance.now() - t0) * 1000) / 20000;
};
console.log(`  simpleStairSolid (16 risers): ${time(() => simpleStairSolidTs(SAMPLE)).toFixed(2)} us TS / ${time(() => wasm.strict(1402, [SAMPLE])).toFixed(2)} us module`);

for (const s of shown) console.log(`FAIL ${s}`);
console.log(`simpleStairWasm: compared ${counts.compared} with the module, ${counts.handedOver} handed over, ${counts.nonEmpty} non-empty`);
console.log(failures ? `simpleStairWasm: ${failures} failures` : "simpleStairWasm: all match");
if (failures) process.exit(1);
