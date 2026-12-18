// Checks mcad.wasm's catiaDescriptors (operation 4) against catiaProbe.ts's catiaDescriptorsTs: 30,000 made-up regions from a
// seeded generator, each a directory of descriptors built as the CATIA check builds them (UTF-16 names, the 0x54-byte
// header, 20-byte extents, with the extents that validate and that do not, the trailing words in the zero, ordinal and
// other forms) with random bytes between, and random bases, starts and ends (some past the file's end). Each result is
// compared with differ, and the non-empty results are counted so the descriptors are shown to be reached. Run from web/:
//   npx tsx packages/mcad/src/catiaDescriptorsWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { catiaDescriptors, catiaDescriptorsTs } from "./catiaProbe.ts";

await wasm.use(readFileSync(new URL("../mcad.wasm", import.meta.url)));

let seed = 99;
const rand = (): number => {
  seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
  return seed / 4294967296;
};
const int = (n: number): number => Math.floor(rand() * n);
const be32 = (v: number): number[] => [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
const pairs = (name: string): number[] => name.split("").flatMap((c) => [c.charCodeAt(0), 0]);
const NAMES = ["MainDataStream", "Header", "A", "Stream 1", "CATIA", "x", "été"];

interface Ext {
  phys: number;
  len: number;
  logOff: number;
  logLen: number;
  word: number;
}
function descriptor(name: string, logical: number, extents: Ext[]): number[] {
  const header = new Array<number>(0x54 + 20 * extents.length).fill(0);
  header.splice(0x0c, 4, ...be32(logical));
  header.splice(0x50, 4, ...be32(extents.length));
  extents.forEach((e, i) => header.splice(0x54 + 20 * i, 20, ...be32(e.phys), ...be32(e.len), ...be32(e.logLen), ...be32(e.logOff), ...be32(e.word)));
  return [...pairs(name), 0, 0, 0, ...header];
}
function extentsOf(valid: boolean, n: number, form: number): Ext[] {
  const out: Ext[] = [];
  let logOff = 0;
  for (let i = 0; i < n; i++) {
    const len = 1 + int(64);
    const e: Ext = { phys: valid ? 20 + int(200) : int(5000), len, logOff, logLen: valid ? len : len + int(2), word: form === 0 ? 0 : form === 1 ? i + 1 : int(9) };
    logOff += e.logLen;
    out.push(e);
  }
  return out;
}

let compared = 0;
let nonEmpty = 0;
let handed = 0;
let failures = 0;
for (let trial = 0; trial < 30000; trial++) {
  const bytes: number[] = [];
  const noise = () => Array.from({ length: int(40) }, () => [0, 0, 0, 1, 0x14, 0xff, int(256)][int(7)]!);
  bytes.push(...noise());
  for (let k = 1 + int(4); k > 0; k--) {
    const logical = int(400);
    const ext = extentsOf(rand() < 0.8, 1 + int(4), int(3));
    const sum = ext.reduce((s, e) => s + e.logLen, 0);
    bytes.push(...descriptor(NAMES[int(NAMES.length)]!, rand() < 0.9 ? sum : logical, ext));
    bytes.push(...noise());
  }
  const data = Uint8Array.from(bytes);
  const base = rand() < 0.8 ? 0 : int(64);
  const start = int(Math.max(1, data.length));
  const end = rand() < 0.1 ? data.length + 50 : start + int(Math.max(1, data.length - start + 1));
  compared++;
  const ts = catiaDescriptorsTs(data, base, start, end);
  if (ts.length > 0) nonEmpty++;
  let mod: unknown;
  try {
    mod = wasm.strict(4, [data, base, start, end]);
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      handed++;
      continue;
    }
    throw e;
  }
  const d = differ(mod, ts, `trial ${trial}`);
  if (d) {
    failures++;
    if (failures <= 20) console.log(`FAIL ${d}`);
  }
  if (catiaDescriptors(data, base, start, end).length !== ts.length) {
    failures++;
    console.log(`FAIL routed count, trial ${trial}`);
  }
}

console.log(`catiaDescriptors: ${compared} regions compared, ${nonEmpty} with descriptors, ${handed} handed to the TypeScript`);
if (failures) {
  console.log(`${failures} failures`);
  process.exit(1);
}
console.log("catiaDescriptorsWasm: all matched");
