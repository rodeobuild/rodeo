// Checks draw_order.rs (op 1350) against drawOrder.ts's sortByDrawOrderTs: seeded lists of items with and without drawing
// orders, orders with repeats, negative and fractional levels and sequences, all-keyed, none-keyed and empty lists. The
// module's slots and from, applied to a copy, must give the TypeScript's order of the same items. Then the time of both
// sides, warm. Run from web/: node --expose-gc --import tsx packages/vwx/src/drawOrderWasm.check.ts </dev/null (ORDER_ROUNDS, default 20,000.)

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { drawOrderOf, type DrawOrder, setDrawOrder, sortByDrawOrderTs } from "./drawOrder.ts";
import { rng } from "./vwxMarionette.fixtures.ts";
import { wasm } from "./wasm.ts";

const MODULE_PATH = fileURLToPath(new URL("../vwx.wasm", import.meta.url));
await wasm.use(readFileSync(MODULE_PATH));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");
const ROUNDS = Number(process.env.ORDER_ROUNDS ?? 20000);

let failures = 0;
const shown: string[] = [];
const counts = { compared: 0, handedOver: 0, nonEmpty: 0 };

type Item = { id: number };

const rnd = rng(1350);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)];

function oneCase(n: number, keyedShare: number, levels: number[], label: string): void {
  const items: Item[] = [];
  for (let i = 0; i < n; i++) {
    const item: Item = { id: i };
    items.push(item);
    if (rnd() < keyedShare) {
      const key: DrawOrder = [pick(levels), pick([0, 1, 2, -1, 0.5, 7, 7])];
      setDrawOrder(item, key);
    }
  }
  // the module's permutation, applied to a copy the way sortByDrawOrder applies it
  const keyList = items.map((item) => drawOrderOf(item) ?? null);
  let got: Item[] | null = null;
  try {
    const out = wasm.strict(1350, [keyList]) as { slots: number[]; from: number[] };
    const orig = items.slice();
    const copy = items.slice();
    out.slots.forEach((slot, j) => (copy[slot] = orig[out.from[j]]));
    got = copy;
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      counts.handedOver++;
      return;
    }
    failures++;
    shown.push(`${label}: the module threw (${(e as Error).message})`);
    return;
  }
  counts.compared++;
  const want = items.slice();
  sortByDrawOrderTs(want);
  if (keyList.some((k) => k !== null)) counts.nonEmpty++;
  const d = differ(got.map((x) => x.id), want.map((x) => x.id));
  if (d) {
    failures++;
    if (shown.length < 10) shown.push(`${label}: ${d}`);
  }
}

for (let round = 0; round < ROUNDS; round++) {
  const n = Math.floor(rnd() * 12);
  const levels = pick([[0], [0, 1], [-2, 0, 3], [1, 1, 1, 2], [0.5, -0.5, 0], [1e9, -1e9, 0]]);
  oneCase(n, pick([0, 0.3, 0.7, 1]), levels, `round ${round}`);
}
oneCase(0, 1, [0], "empty");
oneCase(5, 0, [0], "none keyed");
oneCase(5, 1, [0], "all one key");

console.log(
  `drawOrderWasm: ${counts.compared} cases compared with the module, ${counts.handedOver} handed over, ${counts.nonEmpty} with a drawing order`,
);
if (shown.length) console.log(shown.join("\n"));
if (failures) {
  console.log(`drawOrderWasm: ${failures} mismatches`);
  process.exit(1);
}
console.log("drawOrderWasm: all match");

{
  const n = 20000;
  const items: Item[] = [];
  for (let i = 0; i < 200; i++) {
    const item: Item = { id: i };
    setDrawOrder(item, [Math.floor(rnd() * 5), Math.floor(rnd() * 9)]);
    items.push(item);
  }
  const time = (f: () => unknown): number => {
    for (let i = 0; i < 200; i++) f();
    const t0 = performance.now();
    for (let i = 0; i < n; i++) f();
    return ((performance.now() - t0) * 1000) / n;
  };
  const ts = time(() => sortByDrawOrderTs(items.slice()));
  const mod = time(() => wasm.call(1350, [items.map((item) => drawOrderOf(item) ?? null)]));
  console.log(`  sortByDrawOrder (200 keyed items): ${ts.toFixed(2)} us TS / ${mod.toFixed(2)} us module (permutation only), per call`);
}
