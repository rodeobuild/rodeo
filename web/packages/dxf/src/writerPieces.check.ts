// Checks the DXF Writer's text as pieces (write.ts). The writer used to hold every group code and value as one array element
// each, so a big drawing's file past about 60.5 million pairs (121 million elements) threw "Invalid array length" (the 2007 DXF of a
// private sample, in the TypeScript writer). Here: the pieces join to the text the pairs spell (small, with an append of
// another writer), and 70 million pairs written and appended run through without the length error, the text right at both ends
// and as long as 70 million pairs are. Run from web/:
//   node_modules/.bin/tsx --expose-gc packages/dxf/src/writerPieces.check.ts

import assert from "node:assert/strict";
import { Writer } from "./write.ts";

/** the text the pairs spell, one line per code and per value, a newline after the last */
function spelled(pairs: [number, string][]): string {
  return pairs.map(([c, v]) => `${c}\n${v}\n`).join("");
}

// small: pieces, appends and a value with a newline inside
const a: [number, string][] = [[0, "SECTION"], [2, "ENTITIES"], [1, "two\nlines"]];
const b: [number, string][] = [[0, "LINE"], [8, "0"]];
const wa = new Writer();
for (const [c, v] of a) wa.pair(c, v);
const wb = new Writer();
for (const [c, v] of b) wb.pair(c, v);
wa.append(wb);
wa.pair(0, "EOF");
assert.equal(wa.parts().join(""), spelled([...a, ...b, [0, "EOF"]]));
assert.deepEqual(new Writer().parts(), []);

// big: 70 million pairs in two writers, the second appended to the first (the array of pairs this replaces ran out at about 60.5 million pairs)
const PAIRS = 70_000_000;
const big = new Writer();
const half = PAIRS / 2;
for (let i = 0; i < half; i++) big.pair(62, "7");
const tail = new Writer();
for (let i = half; i < PAIRS; i++) tail.pair(62, "7");
big.append(tail);
const parts = big.parts();
const total = parts.reduce((n, p) => n + p.length, 0);
assert.equal(total, PAIRS * "62\n7\n".length);
assert.equal(parts[0].slice(0, 8), "62\n7\n62\n");
assert.equal(parts[parts.length - 1].slice(-5), "62\n7\n");
console.log(`ok: ${PAIRS} pairs in ${parts.length} pieces, ${total} characters`);
