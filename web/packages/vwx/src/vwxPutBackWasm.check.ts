// Checks the batched put-back of held clipboard records (rust/src/clipboard.rs, op 1431) against edit.ts's TypeScript
// body (putBackTs, one record at a time), to the bit: 1,200 seeded made-up sets of held records, each record's before,
// part and after of seeded lengths (0 to 300 bytes, and up to 3,000 for the part, with byte values of every kind), one
// to nine records a set. The module must answer every set (a hand-off here is a failure, since every set is valid),
// and its texts must equal the TypeScript's text for text. Run from web/:
//   node --expose-gc --import tsx packages/vwx/src/vwxPutBackWasm.check.ts </dev/null
// (PUT_BACK_ROUNDS sets, default 1,200.) The copies of the public samples, held and put back end to end, stay in
// vwxClipboardWasm.check.ts.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { clipboardFlat } from "./edit.ts";
import { rng } from "./vwxMarionette.fixtures.ts";
import { wasm } from "./wasm.ts";

await wasm.use(readFileSync(fileURLToPath(new URL("../vwx.wasm", import.meta.url))));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");
const ROUNDS = Number(process.env.PUT_BACK_ROUNDS ?? 1200);

let failures = 0;
const shown: string[] = [];
const fail = (what: string): void => {
  failures++;
  if (shown.length < 40) shown.push(what);
};

const rnd = rng(1431);
const bytesOf = (n: number, kind: number): Uint8Array => {
  const b = new Uint8Array(n);
  for (let i = 0; i < n; i++) b[i] = kind === 0 ? Math.floor(rnd() * 256) : kind === 1 ? i & 0xff : rnd() < 0.5 ? 0 : 0xff;
  return b;
};

/** A held record as expandWith makes one: its expansion (before, after, size and the entry's length) and the part's bytes. */
function heldRecord(): { x: unknown; bytes: Uint8Array } {
  const before = bytesOf(Math.floor(rnd() * 301), Math.floor(rnd() * 3));
  const bytes = bytesOf(Math.floor(rnd() * 3001), Math.floor(rnd() * 3));
  const after = bytesOf(Math.floor(rnd() * 301), Math.floor(rnd() * 3));
  return { x: { before, after, size: before.length + bytes.length + after.length, entry: { length: bytes.length } }, bytes };
}

let sets = 0;
let records = 0;
for (let i = 0; i < ROUNDS; i++) {
  const n = 1 + Math.floor(rnd() * 9);
  const held = Array.from({ length: n }, heldRecord) as never[];
  sets++;
  records += n;
  const want = clipboardFlat.putBackHere(held);
  let got: unknown;
  try {
    got = clipboardFlat.putBackStrict(held);
  } catch (e) {
    if (e instanceof HandedToTypeScript) fail(`set ${i}: the module handed a valid set over`);
    else fail(`set ${i}: the module threw (${(e as Error).message})`);
    continue;
  }
  const d = differ(got, want);
  if (d) fail(`set ${i}: ${d}`);
}

console.log(`vwxPutBackWasm: ${sets} sets, ${records} records compared with the module strict`);
for (const s of shown) console.log(`FAIL ${s}`);
console.log(failures ? `vwxPutBackWasm: ${failures} failures` : "vwxPutBackWasm: all match");
if (failures) process.exit(1);
