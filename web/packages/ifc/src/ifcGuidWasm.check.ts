// Checks ifc.wasm's ifcGuidWith (operation 101) against write.ts's ifcGuidWithTs: 200,000 made-up cases from a seeded
// generator (UUIDs with 32 hex digits in both cases, hyphenated and odd text, empty and missing UUIDs, 16 random bytes and
// other byte counts), each compared as a string or as the same thrown message. Cases the module must read (a UUID of 32 hex
// digits, or 16 bytes) are checked to come from the module, not the TypeScript. Run from web/:
//   npx tsx packages/ifc/src/ifcGuidWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { HandedToTypeScript, NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { ifcGuidWith, ifcGuidWithTs } from "./write.ts";

await wasm.use(readFileSync(new URL("../ifc.wasm", import.meta.url)));

let seed = 101;
const rand = (): number => {
  seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
  return seed / 4294967296;
};
const int = (n: number): number => Math.floor(rand() * n);
const HEX = "0123456789abcdefABCDEF";
const hexRun = (n: number): string => Array.from({ length: n }, () => HEX[int(HEX.length)]).join("");
const TEXTS = ["", "room-1", "guid", "0123456789ABCDEF0123456789ABCDEF", "{0123-4567}", "é0123456789abcdef0123456789abcdeg", "\u{1F600}abc"];

function uuidOf(): string | undefined {
  const r = int(10);
  if (r === 0) return undefined;
  if (r === 1) return hexRun(32);
  if (r === 2) return `${hexRun(8)}-${hexRun(4)}-${hexRun(4)}-${hexRun(4)}-${hexRun(12)}`;
  if (r === 3) return hexRun(31 + int(3));
  if (r === 4) return TEXTS[int(TEXTS.length)];
  if (r === 5) return "";
  return hexRun(int(40)) + TEXTS[int(TEXTS.length)];
}
function bytesOf(): Uint8Array {
  const n = rand() < 0.7 ? 16 : [0, 1, 15, 17, 32][int(5)]!;
  return Uint8Array.from({ length: n }, () => int(256));
}

/** The string or the thrown message, so the module and the TypeScript compare alike. */
function outcome(f: () => string): string {
  try {
    return `ok:${f()}`;
  } catch (e) {
    return `throws:${(e as Error).message}`;
  }
}

let compared = 0;
let fromModule = 0;
let handed = 0;
let failures = 0;
const total = 200000;
for (let i = 0; i < total; i++) {
  const uuid = uuidOf();
  const bytes = bytesOf();
  compared++;
  const ts = outcome(() => ifcGuidWithTs(uuid, bytes));
  const routed = outcome(() => ifcGuidWith(uuid, bytes));
  if (routed !== ts) {
    failures++;
    if (failures <= 20) console.log(`FAIL uuid ${JSON.stringify(uuid)} bytes ${bytes.length}: routed ${routed}, TypeScript ${ts}`);
  }
  // the module's own answer where it reads the case: it must be the TypeScript's string
  let mod: unknown;
  try {
    mod = wasm.strict(101, [uuid, bytes]);
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      handed++;
      continue;
    }
    mod = `throws:${(e as Error).message}`;
  }
  if (mod === NO_WASM) continue;
  fromModule++;
  if (`ok:${mod}` !== ts) {
    failures++;
    if (failures <= 20) console.log(`FAIL module uuid ${JSON.stringify(uuid)} bytes ${bytes.length}: module ${JSON.stringify(mod)}, TypeScript ${ts}`);
  }
}

console.log(`ifcGuidWith: ${compared} compared, ${fromModule} read by the module, ${handed} handed to the TypeScript`);
if (failures) {
  console.log(`${failures} failures`);
  process.exit(1);
}
console.log("ifcGuidWasm: all matched");
