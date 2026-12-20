// Checks vwx.wasm's legacyRead (op 1423, rust/src/legacy_read.rs) against the TypeScript (legacyReadTs, legacy.ts), to
// the bit: the records, the kind and the runs. Run from web/:
//   npx tsx packages/vwx/src/legacyReadWasm.check.ts </dev/null
//
// Inputs: every legacy body under VWX_SAMPLES (default ~/Desktop/openvwx-scratch, recursively), both layouts, cut short at
// several lengths; and seeded made-up bodies of many lengths (random bytes, and bytes with small counts set so the readers
// get past their first check), in both layouts. Output says counts only. A hand-off to the TypeScript (HandedToTypeScript)
// is counted, not failed. A trap or any difference fails. Ends with timings: the TypeScript against the module, warm, on
// the largest legacy body found.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { readHead } from "./container.ts";
import { legacyReadOf, legacyReadTs, legacyStart, type LegacyLayout, type LegacyRead } from "./legacy.ts";
import { wasm } from "./wasm.ts";

const t0 = performance.now();
await wasm.use(readFileSync(new URL("../vwx.wasm", import.meta.url)));

const ROUNDS = Number(process.env.VWX_ROUNDS ?? 1);
const ROOT = process.env.VWX_SAMPLES ?? join(homedir(), "Desktop", "openvwx-scratch");

let compared = 0;
let failures = 0;
let handed = 0;
let found = 0;
let nulls = 0;
let runsChecked = 0;
const shown: string[] = [];

function fail(what: string): void {
  failures++;
  if (shown.length < 15) shown.push(what);
}

/** The module's read of (layout, body) against the TypeScript's, to the bit. */
function same(layout: LegacyLayout, body: Uint8Array, label: string): void {
  compared++;
  let want: { value?: unknown; error?: string };
  try {
    want = { value: legacyReadTs(layout, body) };
  } catch (e) {
    want = { error: (e as Error).message };
  }
  let got: { value?: unknown; error?: string };
  try {
    got = { value: legacyReadOf(wasm.strict(1423, [layout, body]), body) };
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      handed++;
      return;
    }
    got = { error: (e as Error).message };
  }
  if (want.error !== undefined || got.error !== undefined) {
    // a converter error is handed to the TypeScript, so the module never throws one of its own
    fail(`${label}: the module ${got.error === undefined ? "returned" : `threw ${got.error}`}, the TypeScript ${want.error === undefined ? "returned" : `threw ${want.error}`}`);
    return;
  }
  if (want.value === null) nulls++;
  const d = differ(got.value, want.value);
  if (d) fail(`${label}: ${d}`);
  // the runs' contract (recordRuns.ts), which HeldMirror.open relies on: a run's records lie back to back in one buffer
  for (const [who, v] of [["module", got.value], ["TypeScript", want.value]] as const) {
    const r = runsBroken(v as LegacyRead | null);
    if (r) fail(`${label}: the ${who}'s ${r}`);
  }
}

/** Where a read breaks its runs' contract, or null: each record after a run's first follows the one before in its buffer. */
function runsBroken(read: LegacyRead | null): string | null {
  if (!read) return null;
  runsChecked++;
  const starts = new Set(read.runs);
  for (let i = 1; i < read.records.length; i++) {
    if (starts.has(i)) continue;
    const a = read.records[i - 1]!;
    const b = read.records[i]!;
    if (b.buffer !== a.buffer || b.byteOffset !== a.byteOffset + a.length) return `record ${i} does not follow record ${i - 1} in one buffer inside a run`;
  }
  return null;
}

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function bytesOf(r: () => number, n: number): Uint8Array {
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = Math.floor(r() * 256);
  return out;
}

/** Random bytes with small u16 and u32 counts set now and then, so the structured readers get past their first check. */
function structured(r: () => number, n: number): Uint8Array {
  const out = bytesOf(r, n);
  for (let at = 0; at + 4 <= n; at += 2 + Math.floor(r() * 24)) {
    const v = Math.floor(r() * 12);
    out[at] = v & 0xff;
    out[at + 1] = (v >> 8) & 0xff;
  }
  return out;
}

const LENGTHS = [0, 1, 2, 4, 8, 16, 40, 55, 64, 76, 94, 118, 124, 128, 200, 256, 272, 300, 324, 524, 764, 1024, 4096];

function vwxFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) vwxFiles(p, out);
    else if (name.endsWith(".vwx")) out.push(p);
  }
  return out;
}

const bodies: { body: Uint8Array; layout: LegacyLayout }[] = [];
let paths: string[] = [];
try {
  paths = vwxFiles(ROOT);
} catch {
  console.log(`no samples under ${ROOT}`);
}
for (const p of paths) {
  const bytes = new Uint8Array(readFileSync(p));
  let at: number;
  try {
    at = readHead(bytes, bytes.length).body;
  } catch {
    continue;
  }
  const layout = legacyStart(bytes.subarray(at, Math.min(at + 16, bytes.length)));
  if (!layout) continue;
  found++;
  const rest = bytes.subarray(at);
  bodies.push({ body: rest, layout });
  for (const cut of [1000, 5000, 40_000]) {
    if (cut < rest.length) bodies.push({ body: rest.subarray(0, cut), layout });
  }
}

for (const { body, layout } of bodies) {
  for (const l of ["narrow", "long"] as LegacyLayout[]) same(l, body, `sample ${layout}/${l} ${body.length}`);
}

for (let seed = 1; seed <= 20 * ROUNDS; seed++) {
  const r = rng(seed);
  for (const n of LENGTHS) {
    for (const l of ["narrow", "long"] as LegacyLayout[]) {
      same(l, bytesOf(r, n), `made-up bytes ${seed}/${n}/${l}`);
      same(l, structured(r, n), `made-up structured ${seed}/${n}/${l}`);
    }
  }
}

/**
 * A made-up body of older records: `count` records of `head` bytes or more, then a terminator, with sizes that land on
 * the next record and next marks that pass (legacyStop). Narrow records have u32 sizes; long ones u64 sizes, the
 * terminator's body one u64 longer than the header, so longHead reads the header length.
 */
function recordsBody(r: () => number, layout: LegacyLayout, count: number, head: number): Uint8Array {
  const parts: Uint8Array[] = [];
  for (let i = 0; i <= count; i++) {
    const term = i === count;
    const len = layout === "narrow" || !term ? head + (term ? 0 : Math.floor(r() * 180)) : head + 8;
    const rec = structured(r, len);
    const dv = new DataView(rec.buffer);
    const mark = r() < 0.8 ? 0x05792ca4 : 0;
    if (layout === "narrow") {
      dv.setUint32(0, len, true);
      dv.setUint32(4, mark, true);
      rec[0x0d] = term ? 0 : 1 + Math.floor(r() * 130);
      dv.setUint32(0x1a, Math.floor(r() * 4), true);
    } else {
      dv.setUint32(0, len, true);
      dv.setUint32(4, 0, true);
      dv.setUint32(8, mark, true);
      dv.setUint32(12, 0, true);
      rec[0x19] = term ? 0 : 1 + Math.floor(r() * 130);
      dv.setUint32(0x26, Math.floor(r() * 4), true);
      dv.setUint32(0x2a, 0, true);
    }
    parts.push(rec);
  }
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

let converted = 0;

/** Whether the TypeScript reads (layout, body) to records (it throws on a record it cannot convert). */
function readsOk(layout: LegacyLayout, body: Uint8Array): boolean {
  try {
    return legacyReadTs(layout, body) !== null;
  } catch {
    return false;
  }
}
for (let seed = 1; seed <= 40 * ROUNDS; seed++) {
  const r = rng(900 + seed);
  const count = 1 + Math.floor(r() * 14);
  const narrow = recordsBody(r, "narrow", count, 0x28);
  same("narrow", narrow, `made-up older records narrow ${seed}`);
  for (const head of [0x38, 0x48, 0x50]) {
    const body = recordsBody(r, "long", count, head);
    same("long", body, `made-up older records long ${head} ${seed}`);
    if (readsOk("long", body)) converted++;
  }
  if (readsOk("narrow", narrow)) converted++;
}

const compare = `${compared} comparisons`;
console.log(`${compare}: ${failures} failures, runs' contract checked on ${runsChecked} reads, ${handed} handed to the TypeScript, ${nulls} null answers, ${found} legacy samples, ${converted} made-up bodies converted`);
for (const s of shown) console.log(`  ${s}`);

// timing: the largest legacy body found (a made-up one of 20,000 records when no sample is), warm, on each side
// (2018 records: they are read as they are, so the timing is of the copy, not of a converter that may throw on made-up types)
bodies.push({ body: recordsBody(rng(3), "long", 20_000, 0x50), layout: "long" });
const big = bodies.reduce<{ body: Uint8Array; layout: LegacyLayout } | null>((m, b) => (!m || b.body.length > m.body.length ? b : m), null);
if (big && readsOk(big.layout, big.body)) {
  const time = (f: () => unknown, n: number): number => {
    f();
    const s = performance.now();
    for (let i = 0; i < n; i++) f();
    return (performance.now() - s) / n;
  };
  const tsMs = time(() => legacyReadTs(big.layout, big.body), 3);
  const modMs = time(() => legacyReadOf(wasm.strict(1423, [big.layout, big.body]), big.body), 3);
  console.log(`timing, warm, ${big.body.length} bytes: TypeScript ${tsMs.toFixed(2)} ms, module ${modMs.toFixed(2)} ms`);
}

console.log(`${(performance.now() - t0) / 1000} s`);
if (failures > 0) process.exit(1);
