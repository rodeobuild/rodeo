// Checks units.ts's hashSpan in Rust (packages/vwx/rust/src/branch_merge.rs, op 1469, hashSpans) against the TypeScript,
// to the bit, in node:
//
//   cd web && perl -e 'alarm 600; exec @ARGV' node --expose-gc --import tsx src/features/branches/hashSpansWasm.check.ts
//
// Parts: (1) every public vwx sample (VWX_SAMPLES, default ~/Desktop/openvwx-scratch/version-samples/vwx, recursively):
// readUnits with the module (every unit's fingerprint comes from op 1469) against readUnits with the module off (the
// TypeScript's own loop), unit by unit: key, parent, start, end, type, split and hash; (2) made-up spans over each
// sample's records, seeded: from = to, from > to (empty), spans reaching the last record, and random spans, hashSpans
// against hashSpan; (3) timings, best of three, readUnits on the largest sample, TypeScript against the module.
// Prints counts and timings only, never a sample's name or content.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { HandedToTypeScript } from "@rodeo.build/format";
import { wasm } from "@rodeo.build/vwx/wasm";
import { hashSpan, hashSpans, readUnits, type Units } from "./units.ts";

const compiled = await WebAssembly.compile(readFileSync(new URL("../../../packages/vwx/vwx.wasm", import.meta.url)));
await wasm.use(compiled);
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");

const sampleDir = process.env.VWX_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/vwx");

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (/\.(vwx|sta)$/i.test(name)) out.push(p);
  }
  return out;
}

/** readUnits with the module on or off; null when the reader refuses the bytes (the same refusal either way is a pass). */
async function unitsWith(bytes: Uint8Array, on: boolean): Promise<Units | { error: string } | { handed: string }> {
  await wasm.use(on ? compiled : null);
  try {
    return readUnits(bytes);
  } catch (e) {
    if (e instanceof HandedToTypeScript) return { handed: (e as Error).message };
    return { error: (e as Error).message };
  } finally {
    await wasm.use(compiled);
  }
}

const files = walk(sampleDir);
let samples = 0;
let refused = 0;
let unitsCompared = 0;
let unitDiffs = 0;
let recsSeen = 0;
let largest: { bytes: Uint8Array; recs: number } | null = null;

for (const f of files) {
  const bytes = new Uint8Array(readFileSync(f));
  const viaModule = await unitsWith(bytes, true);
  const viaTs = await unitsWith(bytes, false);
  if ("error" in viaTs || "handed" in viaTs || "error" in viaModule || "handed" in viaModule) {
    refused++;
    if (JSON.stringify(viaModule) !== JSON.stringify(viaTs)) unitDiffs++;
    continue;
  }
  samples++;
  recsSeen += viaTs.recs.length;
  if (!largest || viaTs.recs.length > largest.recs) largest = { bytes, recs: viaTs.recs.length };
  const a = viaModule.units;
  const b = viaTs.units;
  if (a.size !== b.size) unitDiffs++;
  for (const [key, u] of b) {
    unitsCompared++;
    const v = a.get(key);
    if (!v || v.hash !== u.hash || v.parent !== u.parent || v.start !== u.start || v.end !== u.end || v.type !== u.type || v.split !== u.split) unitDiffs++;
  }
}
console.log(`readUnits: ${samples} sample(s) read, ${refused} refused by both; ${recsSeen} records; ${unitsCompared} units compared, ${unitDiffs} differences`);

// (2) made-up spans over the records of each sample
let seed = 0x2f6b1d;
const rnd = (n: number): number => {
  seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
  return seed % n;
};
let spansCompared = 0;
let spanDiffs = 0;
for (const f of files.slice(0, 40)) {
  const bytes = new Uint8Array(readFileSync(f));
  const u = await unitsWith(bytes, false);
  if ("error" in u || "handed" in u || u.recs.length === 0) continue;
  const n = u.recs.length;
  const spans: [number, number][] = [];
  for (let i = 0; i < 64; i++) {
    const from = rnd(n);
    spans.push([from, from]);
    spans.push([from, Math.min(n - 1, from + rnd(40))]);
    spans.push([Math.min(n - 1, from + 1), from]);
  }
  spans.push([0, n - 1], [n - 1, n - 1], [0, 0]);
  const got = hashSpans(u.recs, spans);
  spans.forEach(([from, to], i) => {
    spansCompared++;
    if (got[i] !== hashSpan(u.recs, from, to)) spanDiffs++;
  });
}
// a span past the records is refused by the module (the TypeScript then throws its own error): the same error either way
console.log(`hashSpans: ${spansCompared} made-up spans compared, ${spanDiffs} differences`);

// (3) timings on the largest sample, warm, best of three
if (largest) {
  const best = async (f: () => Promise<unknown>): Promise<number> => {
    let t = Infinity;
    for (let k = 0; k < 3; k++) {
      const t0 = performance.now();
      await f();
      t = Math.min(t, performance.now() - t0);
    }
    return t;
  };
  const tsMs = await best(() => unitsWith(largest!.bytes, false));
  const rustMs = await best(() => unitsWith(largest!.bytes, true));
  console.log(`timing readUnits, largest sample (${largest.recs} records): TypeScript ${tsMs.toFixed(1)} ms, module ${rustMs.toFixed(1)} ms`);
}
if (unitDiffs > 0 || spanDiffs > 0) throw new Error(`hashSpans differs: ${unitDiffs} unit(s), ${spanDiffs} span(s)`);
console.log("hashSpansWasm: ok");
