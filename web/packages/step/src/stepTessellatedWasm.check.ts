// Checks step.wasm's isTessellatedBody (operation 56) against stepTessellated.ts's isTessellatedBodyTs: every entity name the
// STEP text side uses, the names near them (case, prefixes, suffixes, spaces), 200,000 made-up names from a seeded
// generator, and the empty string; each compared as a boolean. Text that is not a string is handed over, and the public
// export gives the TypeScript's answer for it. Run from web/:
//   npx tsx packages/step/src/stepTessellatedWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { isTessellatedBody, isTessellatedBodyTs, TESSELLATED_BODY, TESSELLATED_SURFACE } from "./stepTessellated.ts";

await wasm.use(readFileSync(new URL("../step.wasm", import.meta.url)));

const NAMES = [
  ...TESSELLATED_BODY,
  ...TESSELLATED_SURFACE,
  "TESSELLATED_FACE",
  "COMPLEX_TRIANGULATED_FACE",
  "MANIFOLD_SOLID_BREP",
  "tessellated_solid",
  "TESSELLATED_SOLID ",
  " TESSELLATED_SHELL",
  "TESSELLATED_SOLIDS",
  "TESSELLATED_SHEL",
  "",
  "TESSELLATED_",
  "é",
];
const ALPHA = Array.from("ABCDEFGHIJKLMNOPQRSTUVWXYZ_ abcdefgzé\u{1F600}");
let seed = 56;
const rand = (): number => {
  seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
  return seed / 4294967296;
};
const int = (n: number): number => Math.floor(rand() * n);
function made(): string {
  const r = int(4);
  if (r === 0) return NAMES[int(NAMES.length)]!;
  const base = NAMES[int(NAMES.length)]!;
  if (r === 1) return Array.from(base).slice(0, int(base.length + 1)).join("");
  if (r === 2) return base + ALPHA[int(ALPHA.length)];
  return Array.from({ length: int(20) }, () => ALPHA[int(ALPHA.length)]).join("");
}

let compared = 0;
let trues = 0;
let handed = 0;
let failures = 0;
function check(name: string): void {
  compared++;
  const ts = isTessellatedBodyTs(name);
  if (ts) trues++;
  let mod: unknown;
  try {
    mod = wasm.strict(56, name);
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      handed++;
      return;
    }
    throw e;
  }
  if (mod !== ts) {
    failures++;
    if (failures <= 20) console.log(`FAIL ${JSON.stringify(name)}: module ${String(mod)}, TypeScript ${ts}`);
  }
  if (isTessellatedBody(name) !== ts) {
    failures++;
    if (failures <= 20) console.log(`FAIL routed ${JSON.stringify(name)}`);
  }
}

for (const n of NAMES) check(n);
for (let i = 0; i < 200000; i++) check(made());

// text that is not a string goes to the TypeScript, which answers as its Set does
for (const v of [undefined, null, 1, {}]) {
  const ts = isTessellatedBodyTs(v as unknown as string);
  if (isTessellatedBody(v as unknown as string) !== ts) {
    failures++;
    console.log(`FAIL non-string ${String(v)}`);
  }
}

console.log(`isTessellatedBody: ${compared} compared, ${trues} true, ${handed} handed to the TypeScript`);
if (failures) {
  console.log(`${failures} failures`);
  process.exit(1);
}
console.log("stepTessellatedWasm: all matched");
