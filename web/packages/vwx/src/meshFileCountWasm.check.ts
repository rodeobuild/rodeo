// Checks meshFile.rs's countOf (op 1409, count_words.rs) against countOfTs, to the bit: every kind in the PLURALS table (read
// from meshFile.ts), the IRREGULAR nouns, made-up kinds with " with ", " of ", double and edge spaces, words ending in s, y,
// x, z, ch, sh and ss, vowels, capitals, digits, and the counts 0, 1, -1, 2, big whole numbers, a fraction, -0, NaN and
// Infinity. A hand-off counts and is not compared. Run from web/:
//   node --expose-gc --import tsx packages/vwx/src/meshFileCountWasm.check.ts </dev/null (COUNT_ROUNDS, default 20,000.)

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { HandedToTypeScript } from "@rodeo.build/format";
import { countOf, countOfTs } from "./meshFile.ts";
import { rng } from "./vwxMarionette.fixtures.ts";
import { wasm } from "./wasm.ts";

await wasm.use(readFileSync(fileURLToPath(new URL("../vwx.wasm", import.meta.url))));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");

const meshFileSource = readFileSync(fileURLToPath(new URL("./meshFile.ts", import.meta.url)), "utf8");
const plurals = meshFileSource.slice(meshFileSource.indexOf("const PLURALS"), meshFileSource.indexOf("};", meshFileSource.indexOf("const PLURALS")));
const pluralKinds = [...plurals.matchAll(/^  "([^"]*)":/gm)].map((m) => m[1] as string);
if (pluralKinds.length !== 48) throw new Error(`expected 48 PLURALS keys, found ${pluralKinds.length}`);

const IRREGULAR_WORDS = ["vertex", "index", "axis", "locus", "matrix", "child"];
const WORDS = ["with", "without", "whose", "of", "on", "in", "not", "that", "lines", "bus", "glass", "fly", "boy", "box", "quiz", "match", "bush", "curve", "Ifc", "3D", "web-ifc", "x", "y", "s", "ss", "a", "Ay", "Zoo", "UV"];
const NASTY = ["constructor", "toString", "__proto__", "valueOf", "hasOwnProperty", "lines constructor", "toLocaleString with", "", " ", "  ", "a  with b", " with x", "with x", "a with", "a with ", "line  of  ", "tab\tthere", "vertex", "axis of vertex", "3D loci", "a\nwith b"];
const COUNTS = [0, 1, -1, 2, 3, 10, 999, 1000, 1234567, 9007199254740992, 9007199254740993, -1234, 1.5, -0, NaN, Infinity, -Infinity, 0.5];

const rnd = rng(1409);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)] as T;
const LETTERS = "abcdefghijklmnopqrstuvwxyzAEIOUYBXZ";

function randomKind(): string {
  const parts = 1 + Math.floor(rnd() * 5);
  let s = "";
  for (let i = 0; i < parts; i++) {
    if (i) s += rnd() < 0.85 ? " " : pick(["  ", " ", "\t"]);
    const r = rnd();
    if (r < 0.5) s += pick(WORDS);
    else {
      const len = 1 + Math.floor(rnd() * 7);
      for (let k = 0; k < len; k++) s += LETTERS[Math.floor(rnd() * LETTERS.length)];
      if (rnd() < 0.3) s += pick(["s", "y", "x", "z", "ss", "ch", "sh", "es", "ay", "3"]);
    }
  }
  if (rnd() < 0.05) s = pick(["é", "naïve", "ß", "x y"]) + s;
  return s;
}

const LONE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;

let compared = 0;
let handedOver = 0;
let nonEmpty = 0;
let failures = 0;
const shown: string[] = [];

function check(kind: string, n: number): void {
  if (LONE.test(kind)) {
    handedOver++;
    return;
  }
  let got: unknown;
  try {
    got = wasm.strict(1409, [kind, n]);
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      handedOver++;
      return;
    }
    throw e;
  }
  compared++;
  const want = countOfTs(kind, n);
  if (typeof got === "string" && got.length > 0) nonEmpty++;
  if (got !== want || countOf(kind, n) !== want) {
    failures++;
    if (shown.length < 12) shown.push(`${JSON.stringify(kind)} ${String(n)}: module ${JSON.stringify(got)} TS ${JSON.stringify(want)}`);
  }
}

for (const k of pluralKinds) for (const n of [0, 1, 2, 17, -3, 1e6, 0.25]) check(k, n);
for (const w of IRREGULAR_WORDS) for (const suffix of ["", " with x", " of y", " in z"]) for (const n of [0, 1, 4]) check(w + suffix, n);
for (const k of NASTY) for (const n of COUNTS) check(k, n);
for (const w of WORDS) for (const n of COUNTS) check(w, n);

const ROUNDS = Number(process.env.COUNT_ROUNDS ?? 20_000);
for (let i = 0; i < ROUNDS; i++) check(randomKind(), pick(COUNTS.concat([Math.floor(rnd() * 5000), Math.floor(rnd() * 3)])));

console.log(`meshFileCountWasm: ${compared} cases compared with the module, ${handedOver} handed over, ${nonEmpty} non-empty`);
for (const s of shown) console.log(`  ${s}`);
if (failures) {
  console.log(`meshFileCountWasm: ${failures} failures`);
  process.exitCode = 1;
} else console.log("meshFileCountWasm: all match");

// timings, warm
{
  for (let i = 0; i < 200; i++) {
    countOfTs("curve or surface", 3);
    wasm.strict(1409, ["curve or surface", 3]);
  }
  const N = 20000;
  let t0 = performance.now();
  for (let i = 0; i < N; i++) countOfTs("shape key with a vertex group", 12);
  const tsUs = ((performance.now() - t0) * 1000) / N;
  t0 = performance.now();
  for (let i = 0; i < N; i++) wasm.strict(1409, ["shape key with a vertex group", 12]);
  const modUs = ((performance.now() - t0) * 1000) / N;
  console.log(`  countOf (one plural): ${tsUs.toFixed(2)} us TS / ${modUs.toFixed(2)} us module, per call`);
}
