// Checks usd.wasm's usdIdent (operation 4) against write.ts's usdIdentTs: every ASCII character alone and in pairs, 200,000
// made-up ASCII names from a seeded generator (every ASCII character, runs of symbols, leading digits, empty names), and
// names with characters NFKD changes, which the module hands over and the public export gives the TypeScript's answer for.
// Each module answer is compared as a string. Run from web/:
//   npx tsx packages/usd/src/usdIdentWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { usdIdent, usdIdentTs } from "./write.ts";

await wasm.use(readFileSync(new URL("../usd.wasm", import.meta.url)));

const ASCII: string[] = [];
for (let c = 0; c < 128; c++) ASCII.push(String.fromCharCode(c));
let seed = 17;
const rand = (): number => {
  seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
  return seed / 4294967296;
};
const int = (n: number): number => Math.floor(rand() * n);
const EXTRA = ["", "_", "__", "9lives", "0", "a b", "Wall 2", "-x-", "x.y/z", "\t\n", "A_-_B", "_-_"];

const names: string[] = [...ASCII, ...EXTRA];
for (const a of ASCII) for (const b of ASCII) names.push(a + b);
for (let i = 0; i < 200000; i++) {
  const n = int(12);
  names.push(Array.from({ length: n }, () => ASCII[int(128)]).join(""));
}
const NON_ASCII = ["é", "café bar", "ﬁle", "½", "① one", "\u{1F600}", "Wall two", "xé"];

let compared = 0;
let fromModule = 0;
let handed = 0;
let nonEmpty = 0;
let failures = 0;
function check(name: string): void {
  compared++;
  const ts = usdIdentTs(name);
  if (ts !== "_") nonEmpty++;
  const routed = usdIdent(name);
  if (routed !== ts) {
    failures++;
    if (failures <= 20) console.log(`FAIL routed ${JSON.stringify(name)}: ${routed} vs ${ts}`);
  }
  let mod: unknown;
  try {
    mod = wasm.strict(4, name);
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      handed++;
      return;
    }
    throw e;
  }
  fromModule++;
  if (mod !== ts) {
    failures++;
    if (failures <= 20) console.log(`FAIL ${JSON.stringify(name)}: module ${JSON.stringify(mod)}, TypeScript ${ts}`);
  }
}

for (const n of names) check(n);
for (const n of NON_ASCII) check(n);

console.log(`usdIdent: ${compared} compared, ${fromModule} read by the module, ${handed} handed to the TypeScript, ${nonEmpty} non-placeholder`);
if (failures) {
  console.log(`${failures} failures`);
  process.exit(1);
}
console.log("usdIdentWasm: all matched");
