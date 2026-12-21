// Checks that build.ts's FLAT_VOCAB and walls.rs's VOCAB are the same strings in the same order: a flat answer names a
// common string by its index in that list, so the two must never drift. The answer checks (buildWasm.check.ts) only see
// the strings their cases happen to use; this compares every entry. Run from web/:
//   npx tsx packages/agent/src/flatVocab.check.ts </dev/null

import { readFileSync } from "node:fs";
import { FLAT_VOCAB } from "./build.ts";

const rust = readFileSync(new URL("../rust/src/walls.rs", import.meta.url), "utf8");
const start = rust.indexOf("pub(crate) const VOCAB: [&str;");
if (start < 0) throw new Error("walls.rs has no VOCAB");
const body = rust.slice(rust.indexOf("[", rust.indexOf("=", start)) + 1, rust.indexOf("];", start));
const declared = Number(/VOCAB: \[&str; (\d+)\]/.exec(rust.slice(start))?.[1]);
const strings = [...body.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => JSON.parse(`"${m[1]}"`) as string);
let failures = 0;
const fail = (what: string): void => {
  failures++;
  console.log(`FAIL ${what}`);
};
if (strings.length !== declared) fail(`walls.rs VOCAB declares ${declared} strings and lists ${strings.length}`);
if (strings.length !== FLAT_VOCAB.length) fail(`walls.rs VOCAB has ${strings.length} strings, build.ts FLAT_VOCAB ${FLAT_VOCAB.length}`);
for (let i = 0; i < Math.max(strings.length, FLAT_VOCAB.length); i++) {
  if (strings[i] !== FLAT_VOCAB[i]) fail(`entry ${i}: walls.rs ${JSON.stringify(strings[i])}, build.ts ${JSON.stringify(FLAT_VOCAB[i])}`);
}
if (new Set(FLAT_VOCAB).size !== FLAT_VOCAB.length) fail("FLAT_VOCAB repeats a string");
console.log(failures ? `${failures} failure(s)` : `FLAT_VOCAB and walls.rs VOCAB: ${FLAT_VOCAB.length} strings, the same in the same order`);
process.exit(failures ? 1 : 0);
