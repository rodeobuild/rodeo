// Timing of a whole-model build of ObjectInfo (model.ts info_): every layer's objects read from a public sample, plus
// a digest of every field of every ObjectInfo (JSON, sorted keys), so a change to info_ can be compared by digest.
// Run from web/ (the sample is read from the public version samples folder, VWX_SAMPLE overrides it):
//   npx tsx packages/vwx/src/objectInfo.speed.ts </dev/null
// Prints the objects, the digest, and the best of three builds on a fresh copy of the drawing each time.

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { openVwx } from "./index.ts";
import { wasm } from "./wasm.ts";
import type { EditSession } from "./types.ts";

await wasm.use(readFileSync(new URL("../vwx.wasm", import.meta.url)));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");

const file =
  process.env.VWX_SAMPLE ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/vwx/found-2026-12-21/onokennote-VectorworksTools/コンセントスイッチ照明サンプル.vwx");
const bytes = new Uint8Array(readFileSync(file));

/** Every layer's objects: the whole build. */
function build(s: EditSession): unknown[] {
  return s.doc.layers().map((l) => s.doc.objects(l.id));
}

const sorted = (v: unknown): unknown =>
  Array.isArray(v) ? v.map(sorted) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted((v as Record<string, unknown>)[k])])) : typeof v === "bigint" ? `${v}n` : v === undefined ? "undefined" : v;

const digest = (all: unknown[]): string => {
  const h = createHash("sha256");
  for (const list of all) h.update(JSON.stringify(sorted(list), (_, x) => (typeof x === "number" && !Number.isFinite(x) ? `#${x}` : x)));
  return h.digest("hex");
};

let best = Infinity;
let count = 0;
let hash = "";
for (let k = 0; k < 3; k++) {
  const s = openVwx(bytes, "sample.vwx");
  const t = performance.now();
  const all = build(s);
  best = Math.min(best, performance.now() - t);
  if (k === 0) {
    count = all.reduce((n: number, l) => n + (l as unknown[]).length, 0);
    hash = digest(all);
  }
}
console.log(`whole build: ${count} objects in ${(bytes.length / 1e6).toFixed(1)} MB, best of 3 ${best.toFixed(1)} ms; digest ${hash}`);
