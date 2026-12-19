// Checks agent.wasm (the Rust in ../rust/src/plan.rs, operation 13: hintOf) against plan.ts's hintOfTs: the same hint for
// every class name, on seeded made-up names: the words of each hint in every ASCII case, names that hold a word only
// with an m after dim (dimm, dimmer), dims, non-ASCII letters that look like ASCII ones (long s, dotless i, Kelvin sign),
// empty names, names with no hint, and names the module hands to the TypeScript (a lone surrogate, a missing name).
// Then times the TypeScript against the module on 10,000 names. Run from web/:
//   npx tsx packages/agent/src/planHintWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure agent.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { hintOf, hintOfTs } from "./plan.ts";

let failures = 0;
let cases = 0;
let nonEmpty = 0;
let handed = 0;

function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../agent.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `agent.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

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
const rnd = prng(20261222);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)];

const WORDS = [
  "hatch", "poch", "dim", "dimm", "dimension", "door", "window", "glaz", "wall", "stair", "tread", "grid",
  "furn", "fixture", "fitting", "equip", "applian", "sanitar", "plumb", "casework", "joinery", "Pochette",
  "x", "", " ", "-", "_", "dimmer", "walls", "fixtures", "Door-Swing", "A1 Wall Type", "Window/Glazing",
];
const ODD = ["ſ", "ı", "K", "é", "İ", "ß", " ", "😀", "\uD800"];

function randomCase(s: string): string {
  let out = "";
  for (const ch of s) out += rnd() < 0.5 ? ch.toUpperCase() : ch.toLowerCase();
  return out;
}

function name(): string {
  const parts: string[] = [];
  const n = Math.floor(rnd() * 4);
  for (let i = 0; i < n; i++) {
    const w = pick(WORDS);
    parts.push(rnd() < 0.5 ? randomCase(w) : w);
    if (rnd() < 0.2) parts.push(pick(ODD));
  }
  return parts.join(rnd() < 0.5 ? "" : " ");
}

function compare(cls: string, fill: boolean, label: string): void {
  cases++;
  try {
    wasm.strict(13, [cls, fill]);
  } catch (err) {
    // a lone surrogate cannot be passed to the module (strict mode throws; the wrapper hands it to the TypeScript)
    if (err instanceof HandedToTypeScript || (err instanceof Error && err.message.includes("unpaired surrogate"))) {
      handed++;
      // the wrapper answers with the TypeScript's own hint then
      check(hintOf(cls, fill) === hintOfTs(cls, fill), `${label} handed: ${JSON.stringify(cls)}`);
      return;
    }
    throw err;
  }
  const want = hintOfTs(cls, fill);
  const got = hintOf(cls, fill);
  const d = differ(got, want);
  check(d === "", `${label} ${JSON.stringify(cls)} fill ${fill}: ${d} (module ${got}, TypeScript ${want})`);
  if (want !== "") nonEmpty++;
}

// ---- made-up class names ----------------------------------------------------------------

for (const w of WORDS) {
  for (const fill of [false, true]) compare(w, fill, "word");
}
for (const w of ["HATCH", "Hatch", "POCH", "Poché", "DIM", "Dim", "DIMM", "dimM", "dimmer", "xdimx", "dim dim", "dimdimm"]) {
  for (const fill of [false, true]) compare(w, fill, "case");
}
for (const s of ["ſtair", "wallı", "Kitchen", "dooʀ", "Treadİ", "fixture", "wallé", " door"]) {
  for (const fill of [false, true]) compare(s, fill, "odd letters");
}
// a missing name: the TypeScript's own answer (no hint), reached through the wrapper's hand-off
cases++;
check(hintOf(undefined as unknown as string, false) === hintOfTs(undefined as unknown as string, false), "missing name");
for (let k = 0; k < 4000; k++) {
  compare(name(), rnd() < 0.5, `random ${k}`);
}

// ---- timing -----------------------------------------------------------------------------

function best(fn: () => unknown, runs = 3): number {
  let bestMs = Infinity;
  for (let r = 0; r < runs; r++) {
    const t0 = performance.now();
    fn();
    bestMs = Math.min(bestMs, performance.now() - t0);
  }
  return bestMs;
}
const names = Array.from({ length: 10000 }, () => name());
const tsMs = best(() => names.map((n) => hintOfTs(n, false)));
const modMs = best(() => names.map((n) => hintOf(n, false)));
console.log(`timing, 10,000 class names, best of three: TypeScript ${tsMs.toFixed(3)} ms, module ${modMs.toFixed(3)} ms`);

console.log(`cases ${cases}, non-empty ${nonEmpty}, handed ${handed}, failures ${failures}`);
if (failures > 0) process.exit(1);
