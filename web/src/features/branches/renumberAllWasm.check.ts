// Checks units.ts's renumberNamesAll (vwx op 1472, packages/vwx/rust/src/branch_merge.rs renumber_all) against the
// TypeScript renumberNames applied record by record, to the bit, in node:
//
//   cd web && perl -e 'alarm 900; exec @ARGV' node --expose-gc --import tsx src/features/branches/renumberAllWasm.check.ts
//
// Made-up records, seeded: every record type the renumber names (2, 3, 10, 15, 31, 48, 68, 71, 94 and the attribute and
// material types), lengths from 0 up past every offset it reads, bytes random with name indices drawn from the map's
// keys, and maps with zero, one and many pairs, values at 0, 65535 and past it. Each batch is compared with the
// per-record TypeScript loop: the same bytes, and the same exception where the TypeScript throws. Then timings for
// 20,000 records, module against TypeScript. Prints counts and timings only.

import { readFileSync } from "node:fs";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "@rodeo.build/vwx/wasm";
import { renumberNames, renumberNamesAll } from "./units.ts";

const compiled = await WebAssembly.compile(readFileSync(new URL("../../../packages/vwx/vwx.wasm", import.meta.url)));
await wasm.use(compiled);
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");

let seed = 0x5eed1234;
const rnd = (): number => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 4294967296;
};
const pick = <T>(list: readonly T[]): T => list[Math.floor(rnd() * list.length)]!;
const TYPES = [2, 3, 5, 6, 10, 11, 13, 14, 15, 21, 24, 25, 31, 38, 48, 68, 71, 84, 86, 94, 113, 1, 7];
const KEYS = [0, 1, 2, 3, 5, 8, 13, 21, 34, 55, 60, 200, 65535, 40000];

/** A made-up record: the type byte at 0x19 and random bytes, with name indices in it the map may rewrite. */
function record(): Uint8Array {
  const len = pick([0, 1, 0x19, 0x1a, 0x24, 0x50, 0x52, 0x64, 0x66, 0x88, 0x8e, 0x9e, 0xb8, 0xf4, 0xf7, 0x104, 0x110, 0x140, Math.floor(rnd() * 0x200)]);
  const d = new Uint8Array(len);
  for (let i = 0; i < len; i++) d[i] = Math.floor(rnd() * 256);
  if (len > 0x19) d[0x19] = rnd() < 0.8 ? pick(TYPES) : Math.floor(rnd() * 256);
  // name indices at the places the renumber reads, drawn from the keys so the map applies
  for (const at of [0x1a, 0x20, 0x50, 0x64, 0x88, 0x8e, 0x9e, 0xb8, 0xf4, 0xf7, 0x104]) {
    if (at + 4 <= len && rnd() < 0.5) {
      const v = pick(KEYS);
      d[at] = v & 255;
      d[at + 1] = (v >> 8) & 255;
      d[at + 2] = 0;
      d[at + 3] = 0;
      if (rnd() < 0.3) for (let i = 0; i < 4; i++) d[at + i] = 0xff - d[at + i]; // negative in the i16 and i32 places
    }
  }
  return d;
}

function map(): Map<number, number> {
  const m = new Map<number, number>();
  const n = pick([0, 1, 2, 5, 12, KEYS.length]);
  const keys = [...KEYS].sort(() => rnd() - 0.5).slice(0, n);
  for (const k of keys) m.set(k, pick([0, 1, 2, 7, 65535, 70000, 9, 40000, Math.floor(rnd() * 300)]));
  return m;
}

/** The outcome of renumbering copies: the bytes, or the exception text. */
type Outcome = { bytes: number[][] } | { threw: string };

function run(recs: Uint8Array[], m: Map<number, number>, batch: boolean): Outcome {
  const copies = recs.map((r) => r.slice());
  try {
    if (batch) renumberNamesAll(copies, m);
    else for (const c of copies) renumberNames(c, m);
    return { bytes: copies.map((c) => Array.from(c)) };
  } catch (e) {
    return { threw: (e as Error).message };
  }
}

let compared = 0;
let differences = 0;
let threwBoth = 0;
let withRenumber = 0;
const shown: string[] = [];
for (let round = 0; round < 2000; round++) {
  const recs: Uint8Array[] = [];
  const n = pick([0, 1, 2, 5, 17, 60]);
  for (let i = 0; i < n; i++) recs.push(record());
  const m = map();
  // the module on, then the TypeScript loop over the same copies (module off: renumberNamesAll runs its loop)
  await wasm.use(compiled);
  const got = run(recs, m, true);
  await wasm.use(null);
  const want = run(recs, m, false);
  await wasm.use(compiled);
  compared++;
  if ("threw" in want) threwBoth += "threw" in got ? 1 : 0;
  if (JSON.stringify(got) !== JSON.stringify(want)) {
    differences++;
    if (shown.length < 10) shown.push(`round ${round}: batch ${JSON.stringify(got).slice(0, 120)} vs TypeScript ${JSON.stringify(want).slice(0, 120)}`);
  } else if (m.size && "bytes" in want && want.bytes.some((b, i) => b.join() !== Array.from(recs[i]).join())) withRenumber++;
}

// The module answers the batch (not the TypeScript loop): a probe that must not come back handed over.
await wasm.use(compiled);
{
  const room = wasm.room(3);
  if (!room) throw new Error("the module made no room");
  room.view.set([1, 2, 3]);
  const got = wasm.call(1472, [room.at, 3, new Float64Array([3]), new Float64Array([1, 2])]);
  room.free();
  if (got === NO_WASM) throw new Error("the module handed the probe over");
}

if (shown.length) console.log(shown.join("\n"));
console.log(
  `renumberAllWasm: ${compared} batches of made-up records compared with the TypeScript loop, ${differences} differences, ` +
    `${withRenumber} with a rewritten name, ${threwBoth} where both threw, probe passed`,
);
if (differences) process.exitCode = 1;

// Timings: 20,000 records of 0x140 bytes, a map of 40 names, module against the TypeScript loop, best of three.
{
  const recs: Uint8Array[] = [];
  for (let i = 0; i < 20000; i++) {
    const d = new Uint8Array(0x140);
    for (let j = 0; j < d.length; j++) d[j] = Math.floor(rnd() * 256);
    d[0x19] = pick([2, 3, 10, 15, 31, 68]);
    recs.push(d);
  }
  const m = new Map<number, number>();
  for (let k = 1; k <= 40; k++) m.set(k, k + 100);
  const best = (f: () => void): number => {
    let b = Infinity;
    for (let r = 0; r < 3; r++) {
      const t0 = performance.now();
      f();
      b = Math.min(b, performance.now() - t0);
    }
    return b;
  };
  const tsMs = best(() => {
    for (const r of recs) renumberNames(r.slice(), m);
  });
  await wasm.use(compiled);
  const modMs = best(() => renumberNamesAll(recs.map((r) => r.slice()), m));
  console.log(`  20,000 records (0x140 bytes), TypeScript loop ${tsMs.toFixed(1)} ms, module batch ${modMs.toFixed(1)} ms (best of three, copies included on both)`);
}
