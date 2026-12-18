// Checks header_probe.rs (op 1408) against vwxHeaderProbe.ts's fileWordsTs, to the bit: made-up files from empty to a few
// hundred bytes, random bytes and bytes that make the big-endian words top out (0xff everywhere, so the words come out as
// unsigned values above 2^31), files cut short before the offsets they read, and the first bytes of a made-up header.
// A hand-off counts and is not compared; the TypeScript's own answer is compared key by key in order.
// Run from web/: node --expose-gc --import tsx packages/vwx/src/vwxHeaderProbeWasm.check.ts </dev/null (PROBE_ROUNDS, default 20,000.)

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { fileWordsTs } from "./vwxHeaderProbe.ts";
import { rng } from "./vwxMarionette.fixtures.ts";
import { wasm } from "./wasm.ts";

await wasm.use(readFileSync(fileURLToPath(new URL("../vwx.wasm", import.meta.url))));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");
const ROUNDS = Number(process.env.PROBE_ROUNDS ?? 20000);

const rnd = rng(1408);
const fileOf = (n: number, fill: (i: number) => number): Uint8Array => {
  const f = new Uint8Array(n);
  for (let i = 0; i < n; i++) f[i] = fill(i);
  return f;
};

const cases: Uint8Array[] = [new Uint8Array(0), fileOf(1, () => 0xff), fileOf(0x60, () => 0xff), fileOf(0x90, () => 0xab)];
for (let n = 0; n < 0x96; n += 7) cases.push(fileOf(n, () => Math.floor(rnd() * 256)));
for (let i = 0; i < ROUNDS; i++) {
  const n = Math.floor(rnd() * 0x120);
  const mode = rnd();
  if (mode < 0.5) cases.push(fileOf(n, () => Math.floor(rnd() * 256)));
  else if (mode < 0.8) cases.push(fileOf(n, () => (rnd() < 0.5 ? 0xff : Math.floor(rnd() * 256))));
  else cases.push(fileOf(n, (i2) => (i2 < 0x10 ? 0 : Math.floor(rnd() * 3) * 0x55)));
}

let failures = 0;
const shown: string[] = [];
const counts = { compared: 0, handedOver: 0, nonEmpty: 0 };

for (const file of cases) {
  let got: unknown;
  try {
    got = wasm.strict(1408, [file]);
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      counts.handedOver++;
      continue;
    }
    failures++;
    if (shown.length < 10) shown.push(`${file.length} bytes: the module threw (${(e as Error).message})`);
    continue;
  }
  counts.compared++;
  const want = fileWordsTs(file);
  if (want.format !== 0 || want.b8f !== 0 || want.length54 !== 0 || want.w58 !== 0 || want.w5c !== 0) counts.nonEmpty++;
  const d = differ(got, want);
  if (d) {
    failures++;
    if (shown.length < 10) shown.push(`${file.length} bytes: ${d}`);
  }
}

console.log(`vwxHeaderProbeWasm: ${counts.compared} cases compared with the module, ${counts.handedOver} handed over, ${counts.nonEmpty} non-zero`);
for (const s of shown) console.log(`  ${s}`);
if (failures) {
  console.log(`vwxHeaderProbeWasm: ${failures} failures`);
  process.exitCode = 1;
} else console.log("vwxHeaderProbeWasm: all match");

// timings, warm
{
  const file = fileOf(0x1000, () => Math.floor(rnd() * 256));
  for (let i = 0; i < 200; i++) {
    fileWordsTs(file);
    wasm.strict(1408, [file]);
  }
  const N = 20000;
  let t0 = performance.now();
  for (let i = 0; i < N; i++) fileWordsTs(file);
  const tsUs = ((performance.now() - t0) * 1000) / N;
  t0 = performance.now();
  for (let i = 0; i < N; i++) wasm.strict(1408, [file]);
  const modUs = ((performance.now() - t0) * 1000) / N;
  console.log(`  fileWords (4 KB file): ${tsUs.toFixed(2)} us TS / ${modUs.toFixed(2)} us module, per call`);
}
