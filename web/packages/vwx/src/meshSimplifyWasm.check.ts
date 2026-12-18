// Checks mesh_simplify.rs (op 1300) against meshSimplify.ts's meshTriangleCountTs: seeded meshes of 0 to 12 children, some
// faces (type 41) with corner counts of every kind (0 to 65535, past and short of the field), short and whole data, other
// types, and the edge lengths around the field. Then the time of both sides, warm. Run from web/:
// node --expose-gc --import tsx packages/vwx/src/meshSimplifyWasm.check.ts </dev/null (MESH_ROUNDS, default 20,000.)

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { meshTriangleCountTs } from "./meshSimplify.ts";
import type { Rec } from "./records.ts";
import { rng } from "./vwxMarionette.fixtures.ts";
import { wasm } from "./wasm.ts";

const MODULE_PATH = fileURLToPath(new URL("../vwx.wasm", import.meta.url));
await wasm.use(readFileSync(MODULE_PATH));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");
const ROUNDS = Number(process.env.MESH_ROUNDS ?? 20000);

let failures = 0;
const shown: string[] = [];
const counts = { compared: 0, handedOver: 0, nonEmpty: 0 };

type Child = { type: number; data: Uint8Array };

function compare(children: Child[], label: string): void {
  let got: unknown;
  try {
    got = wasm.strict(1300, [children]);
  } catch (e) {
    if (e instanceof HandedToTypeScript) counts.handedOver++;
    else {
      failures++;
      shown.push(`${label}: the module threw (${(e as Error).message})`);
    }
    return;
  }
  counts.compared++;
  const want = meshTriangleCountTs({ children } as unknown as Rec);
  if (want) counts.nonEmpty++;
  const d = differ(got, want);
  if (d) {
    failures++;
    if (shown.length < 10) shown.push(`${label}: ${d}`);
  }
}

const rnd = rng(1300);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)];

function dataOf(len: number, count: number | null): Uint8Array {
  const d = new Uint8Array(len);
  for (let i = 0; i < len; i++) d[i] = Math.floor(rnd() * 256);
  if (count !== null && len >= 0xce) {
    d[0xcc] = count & 0xff;
    d[0xcd] = (count >>> 8) & 0xff;
  }
  return d;
}

for (let round = 0; round < ROUNDS; round++) {
  const n = Math.floor(rnd() * 13);
  const children: Child[] = [];
  for (let i = 0; i < n; i++) {
    const type = pick([41, 41, 41, 0, 76, 1, 0xd0]);
    const len = pick([0, 1, 0xcc, 0xcd, 0xce, 0xcf, 0xd0, 0x100, Math.floor(rnd() * 400)]);
    const count = pick([null, 0, 1, 2, 3, 4, 5, 65535, 256, Math.floor(rnd() * 65536)]);
    children.push({ type, data: dataOf(len, count) });
  }
  compare(children, `round ${round}`);
}
// fixed cases: no children; one face of each corner count; a face of exactly the field's length
compare([], "empty");
for (const c of [0, 1, 2, 3, 4, 255, 256, 65535]) compare([{ type: 41, data: dataOf(0xce, c) }], `count ${c}`);
compare([{ type: 41, data: dataOf(0xcd, 9) }], "short face");

if (shown.length) console.log(shown.join("\n"));
console.log(
  `meshSimplifyWasm: ${counts.compared} cases compared with the module, ${counts.handedOver} handed over, ${counts.nonEmpty} with a non-empty result`,
);
if (failures) {
  console.log(`meshSimplifyWasm: ${failures} mismatches`);
  process.exit(1);
}
console.log("meshSimplifyWasm: all match");

// timing, warm: 200 faces of 4 corners, 2,000 calls
{
  const children: Child[] = [];
  for (let i = 0; i < 200; i++) children.push({ type: 41, data: dataOf(0xd0, 4) });
  const rec = { children } as unknown as Rec;
  for (let i = 0; i < 50; i++) meshTriangleCountTs(rec);
  for (let i = 0; i < 50; i++) wasm.call(1300, [children]);
  const n = 2000;
  let t0 = performance.now();
  for (let i = 0; i < n; i++) meshTriangleCountTs(rec);
  const ts = (performance.now() - t0) * 1000 / n;
  t0 = performance.now();
  for (let i = 0; i < n; i++) wasm.call(1300, [children]);
  const mod = (performance.now() - t0) * 1000 / n;
  console.log(`  meshTriangleCount (200 faces): ${ts.toFixed(2)} us TS / ${mod.toFixed(2)} us module, per call`);
}
