// Checks maya.wasm's shortName (operation 3) against mayaScene.ts's shortNameTs: 200,000 made-up names from a seeded
// generator (bars, colons, namespaces, paths, empty parts, astral characters), plus the names of a made-up scene, each
// compared as a string. Run from web/:
//   npx tsx packages/maya/src/mayaShortNameWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { shortName, shortNameTs } from "./mayaScene.ts";

await wasm.use(readFileSync(new URL("../maya.wasm", import.meta.url)));

const PIECES = ["|", ":", "::", "pCube1", "grp", "ns:", "a:b", "", " ", "é", "\u{1F600}", "_", "1", "|grp|", "x"];
let seed = 3;
const rand = (): number => {
  seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
  return seed / 4294967296;
};
const int = (n: number): number => Math.floor(rand() * n);
const made = (): string => Array.from({ length: int(8) }, () => PIECES[int(PIECES.length)]).join("");

const cases = ["", "|", "||", ":", "pCube1", "|grp|pCube1", "|grp|:pCube1", ":::a:b", "a|b|::c", "\u{1F600}|:x"];
for (let i = 0; i < 200000; i++) cases.push(made());

let compared = 0;
let handed = 0;
let nonEmpty = 0;
let failures = 0;
for (const name of cases) {
  compared++;
  const ts = shortNameTs(name);
  if (ts.length > 0) nonEmpty++;
  let mod: unknown;
  try {
    mod = wasm.strict(3, name);
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      handed++;
      continue;
    }
    throw e;
  }
  if (mod !== ts || shortName(name) !== ts) {
    failures++;
    if (failures <= 20) console.log(`FAIL ${JSON.stringify(name)}: module ${JSON.stringify(mod)}, TypeScript ${JSON.stringify(ts)}`);
  }
}

console.log(`shortName: ${compared} compared, ${nonEmpty} non-empty, ${handed} handed to the TypeScript`);
if (failures) {
  console.log(`${failures} failures`);
  process.exit(1);
}
console.log("mayaShortNameWasm: all matched");
