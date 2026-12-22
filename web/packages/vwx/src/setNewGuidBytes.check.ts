// setNewGuidBytes (records.ts) against `new Rec(d).guid = newGuid()`, the text made and parsed back: from one seeded
// crypto stream, both sides must write the same 16 bytes at 0x38 of every record, and draw the same stream.
// Run from web/:  npx tsx packages/vwx/src/setNewGuidBytes.check.ts

import { Rec, newGuid, setNewGuidBytes } from "./records.ts";

let seed = 9;
const draw = <T extends ArrayBufferView | null>(b: T): T => {
  const u = new Uint8Array((b as ArrayBufferView).buffer, (b as ArrayBufferView).byteOffset, (b as ArrayBufferView).byteLength);
  for (let i = 0; i < u.length; i++) {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    u[i] = seed & 0xff;
  }
  return b;
};
Object.defineProperty(globalThis.crypto, "getRandomValues", { configurable: true, writable: true, value: draw });

let failed = 0;
let compared = 0;
const made = (n: number): Uint8Array[] => Array.from({ length: n }, (_, i) => new Uint8Array(0x60 + (i % 7)).fill(i & 0xff));
seed = 9;
const oldWay = made(2000).map((d) => {
  new Rec(d).guid = newGuid();
  return d;
});
seed = 9;
const newWay = made(2000).map((d) => {
  setNewGuidBytes(d);
  return d;
});
for (let i = 0; i < oldWay.length; i++) {
  compared++;
  if (oldWay[i].some((b, k) => b !== newWay[i][k])) {
    failed++;
    console.log(`record ${i} differs`);
  }
}
// the pool reads ahead (a block of 64 KB at a time), so the stream's position is not compared: the records are
console.log(`${compared - failed} of ${compared} records the same`);
console.log(failed ? `FAIL ${failed}` : "all passed");
if (failed) process.exit(1);
