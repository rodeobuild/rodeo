// Checks column2.rs (ops 1403 and 1404) against column2.ts's ...Ts bodies, to the bit: made-up field lists with the names in
// every order, repeated names, flags that are true, 1, "true" or missing, shaft and block types ("Rectangular", "Square",
// "Round", ""), sizes that are finite, NaN, zero or negative, and missing; and made-up column parameters with and without
// base and capital, sizes of 0, negative and NaN, and heights that do or do not leave a shaft. The solid's triangles are
// compared as numbers. A hand-off counts and is not compared; a TypeScript that throws must be matched by a hand-off.
// Run from web/: node --expose-gc --import tsx packages/vwx/src/column2Wasm.check.ts </dev/null (COLUMN_ROUNDS, default 20,000.)

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { column2ParamsTs, column2SolidTs, type Column2Params } from "./column2.ts";
import { rng } from "./vwxMarionette.fixtures.ts";
import { wasm } from "./wasm.ts";

await wasm.use(readFileSync(fileURLToPath(new URL("../vwx.wasm", import.meta.url))));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");
const ROUNDS = Number(process.env.COLUMN_ROUNDS ?? 20000);

let failures = 0;
const shown: string[] = [];
const counts = { compared: 0, handedOver: 0, nonEmpty: 0 };
const fail = (what: string): void => {
  failures++;
  if (shown.length < 40) shown.push(what);
};

const rnd = rng(1403);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)];
const NUMS = [0, 1, 300, 2800, 450.5, -2, NaN, Infinity, 12];
const SHAPES = ["Rectangular", "Square", "Round", ""];
const NAMES = ["OA Height", "Shaft Width", "Shaft Depth", "ShaftType", "Use Base", "Base Width", "Base Depth", "Base Height", "BaseType", "Use Capital", "Capital Width", "Capital Depth", "Capital Height", "CapitalType"];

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

function randomValue(name: string): unknown {
  const r = rnd();
  if (name === "ShaftType" || name.endsWith("Type")) return r < 0.85 ? pick(SHAPES) : pick([undefined, 1, true]);
  if (name.startsWith("Use ")) return r < 0.7 ? true : pick([false, 1, "true", undefined]);
  if (r < 0.8) return pick(NUMS);
  if (r < 0.9) return undefined;
  return pick(["12", true]);
}

for (let i = 0; i < ROUNDS / 2; i++) {
  const fields: { name: string; value: unknown }[] = [];
  const n = Math.floor(rnd() * 16);
  for (let k = 0; k < n; k++) {
    const name = rnd() < 0.9 ? pick(NAMES) : "Extra";
    fields.push({ name, value: randomValue(name) });
  }
  // a column's usual shape more often, so the blocks are read
  if (rnd() < 0.5) {
    fields.push({ name: "OA Height", value: 2800 }, { name: "Shaft Width", value: 400 }, { name: "Shaft Depth", value: 400 }, { name: "ShaftType", value: "Square" });
  }
  same(`params ${i}`, 1403, [fields], () => column2ParamsTs(fields as never));
}

const BLOCK_VALUES = [0, 100, 250.5, -20, NaN, 1];
const block = (): { width: number; depth: number; height: number } | null => {
  const r = rnd();
  if (r < 0.3) return null;
  return { width: pick(BLOCK_VALUES), depth: pick(BLOCK_VALUES), height: pick(BLOCK_VALUES) };
};
for (let i = 0; i < ROUNDS / 2; i++) {
  const p: Column2Params = {
    overallHeight: pick([2800, 0, -5, 300, NaN, 100]),
    shaftWidth: pick([400, 0, -1, NaN, 250]),
    shaftDepth: pick([400, 0, 12, NaN]),
    base: block(),
    capital: block(),
  };
  same(`solid ${i}`, 1404, [p], () => column2SolidTs(p));
}

// the time of both sides, warm
const SAMPLE: Column2Params = {
  overallHeight: 2800,
  shaftWidth: 400,
  shaftDepth: 400,
  base: { width: 600, depth: 600, height: 150 },
  capital: { width: 560, depth: 560, height: 120 },
};
const time = (f: () => unknown): number => {
  for (let i = 0; i < 300; i++) f();
  const t0 = performance.now();
  for (let i = 0; i < 20000; i++) f();
  return ((performance.now() - t0) * 1000) / 20000;
};
console.log(`  column2Solid (base, shaft, capital): ${time(() => column2SolidTs(SAMPLE)).toFixed(2)} us TS / ${time(() => wasm.strict(1404, [SAMPLE])).toFixed(2)} us module`);

for (const s of shown) console.log(`FAIL ${s}`);
console.log(`column2Wasm: compared ${counts.compared} with the module, ${counts.handedOver} handed over, ${counts.nonEmpty} non-empty`);
console.log(failures ? `column2Wasm: ${failures} failures` : "column2Wasm: all match");
if (failures) process.exit(1);
