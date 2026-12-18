// Checks las.wasm's LASzip operations (laz.ts: isLaz, laszipOf, laszipInfo, operations 1 to 3 in ../rust/src/laz.rs)
// against laz.ts's TypeScript, to the bit. Run from web/:
//   node --expose-gc --import tsx packages/las/src/lazWasm.check.ts </dev/null
// On the LAZ fixtures (lazFixtures.ts, their LAS twins too), on seeded made-up files (LAS-like headers with and without
// a LASzip record, the point format's compression bit, records of every length, truncations, random bytes), and on one
// big file, timed. A trap counts as a failure; a hand-back to the TypeScript is counted, not a failure.

import { readFileSync } from "node:fs";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { isLaz, isLazTs, laszipInfoTs, laszipOf, laszipOfTs } from "./laz.ts";
import { LAZ_FIXTURES } from "./lazFixtures.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../las.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `las.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

type Run = { value: unknown } | { error: string } | { trap: string } | { handed: string };
function run(f: () => unknown): Run {
  try {
    return { value: f() };
  } catch (e) {
    if (e instanceof WebAssembly.RuntimeError) return { trap: e.message };
    if (e instanceof HandedToTypeScript) return { handed: e.message };
    return { error: (e as Error).message };
  }
}

let compared = 0;
let handed = 0;
let failed = 0;
let firstDiff = "";
/** "" when the module and the TypeScript agree on `f`, else what differs. */
function same(label: string, rust: () => unknown, ts: () => unknown): string {
  const r = run(rust);
  const t = run(ts);
  compared++;
  let d = "";
  if ("trap" in r) d = `trap: ${r.trap}`;
  else if ("handed" in r) {
    handed++;
    return "";
  } else if ("error" in r || "error" in t) {
    d = "error" in r && "error" in t && r.error === t.error ? "" : `rust ${JSON.stringify(r)} vs ts ${JSON.stringify(t)}`;
  } else if ("handed" in t) d = `ts handed back: ${t.handed}`;
  else if ("value" in t) d = differ(r.value, t.value);
  if (d) {
    failed++;
    if (!firstDiff) firstDiff = `${d}\n     in ${label}`;
  }
  return d;
}

/** The three operations on one file: isLaz, laszipOf, and the file's LASzip record through laszipInfo. */
function checkFile(file: Uint8Array, label: string): void {
  same(`isLaz ${label}`, () => wasm.strict(1, [file]), () => isLazTs(file));
  same(`laszipOf ${label}`, () => wasm.strict(2, [file]), () => laszipOfTs(file));
  // the public functions give the same as the TypeScript whatever the module does
  same(`isLaz routed ${label}`, () => isLaz(file), () => isLazTs(file));
  same(`laszipOf routed ${label}`, () => laszipOf(file), () => laszipOfTs(file));
}

// ---- the fixtures ------------------------------------------------------------------------------------------------

for (const f of LAZ_FIXTURES) {
  const laz = new Uint8Array(Buffer.from(f.laz, "base64"));
  const las = new Uint8Array(Buffer.from(f.las, "base64"));
  checkFile(laz, `fixture ${f.name} (LAZ)`);
  checkFile(las, `fixture ${f.name} (LAS twin)`);
  const info = laszipOfTs(laz);
  check(info !== undefined, `fixture ${f.name} has a LASzip record`);
  // laszipInfo on the fixture's bytes as record data (any bytes must read the same way, a record or not)
  if (info) {
    const d = same(`laszipInfo ${f.name}`, () => wasm.strict(3, [laz]), () => laszipInfoTs(laz));
    check(d === "", `laszipInfo on a fixture's bytes agrees (${f.name})`);
  }
}
check(failed === 0, `fixtures: ${compared} comparisons so far, ${failed} differ`);

// ---- seeded made-up files -----------------------------------------------------------------------------------------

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

/** A LAS-like file: a header with its header size, VLR count and point format set, and VLRs (some LASzip), cut or not. */
function madeFile(r: () => number): Uint8Array {
  const pick = (n: number) => Math.floor(r() * n);
  const headerSize = r() < 0.9 ? 227 : pick(400);
  const total = headerSize + pick(300);
  const out = new Uint8Array(Math.max(total, 0) + 800);
  const dv = new DataView(out.buffer);
  for (let i = 0; i < out.length; i++) out[i] = r() < 0.05 ? pick(256) : 0;
  out[25] = pick(5);
  // bit 7 of the point data format byte says the points are compressed
  out[104] = r() < 0.5 ? 0x80 | pick(128) : pick(128);
  dv.setUint16(94, headerSize, true);
  const vlrCount = pick(4);
  dv.setUint32(100, vlrCount, true);
  let at = headerSize;
  for (let i = 0; i < vlrCount; i++) {
    const len = pick(70);
    if (at + 54 + len > out.length) break;
    const user = r() < 0.6 ? "laszip encoded" : "LASF_Spec";
    for (let k = 0; k < 16; k++) out[at + 2 + k] = k < user.length ? user.charCodeAt(k) : 0;
    dv.setUint16(at + 18, r() < 0.7 ? 22204 : pick(65536), true);
    dv.setUint16(at + 20, len, true);
    // the LASzip data: compressor, coder, version, options, chunk size and items as laz.ts reads them
    for (let k = 0; k < len; k++) out[at + 54 + k] = pick(256);
    if (len >= 8) {
      out[at + 54 + 4] = pick(4);
      out[at + 54 + 5] = pick(4);
    }
    if (len >= 34 && r() < 0.5) dv.setUint16(at + 54 + 32, pick(5), true);
    at += 54 + len;
  }
  // cut short now and then, so the TypeScript's own bounds are what decide
  return r() < 0.15 ? out.subarray(0, pick(out.length)) : out.subarray(0, Math.min(out.length, at + pick(20)));
}

const ROUNDS = Number(process.env.LAZ_WASM_ROUNDS ?? 4000);
const r = rng(20261218);
for (let i = 0; i < ROUNDS; i++) checkFile(madeFile(r), `made-up file ${i}`);
check(failed === 0, `${ROUNDS} seeded made-up files: ${compared} comparisons, ${failed} differ`);

// laszipInfo on random record data of every length from 0 to 120 bytes
for (let n = 0; n <= 120; n++) {
  const data = new Uint8Array(n);
  for (let k = 0; k < n; k++) data[k] = (r() * 256) | 0;
  same(`laszipInfo of ${n} random bytes`, () => wasm.strict(3, [data]), () => laszipInfoTs(data));
}
check(failed === 0, `laszipInfo of random record data: ${failed} differ so far`);

// a view with an offset: the module reads the view's own bytes
{
  const big = new Uint8Array(400);
  for (let k = 0; k < big.length; k++) big[k] = (r() * 256) | 0;
  const view = big.subarray(40, 200);
  same("laszipInfo of a subarray view", () => wasm.strict(3, [view]), () => laszipInfoTs(view));
  same("isLaz of a subarray view", () => wasm.strict(1, [view]), () => isLazTs(view));
}

// a file cut below the header: the TypeScript throws its own error and the module hands the call back
{
  const short = new Uint8Array(100);
  const d = same("laszipOf of a 100-byte file", () => wasm.strict(2, [short]), () => laszipOfTs(short));
  check(d === "", "a file shorter than its header: the same error, or handed back");
}

// ---- timing: one big file -------------------------------------------------------------------------------------------

{
  const big = new Uint8Array(8 * 1024 * 1024);
  for (let k = 0; k < big.length; k++) big[k] = (r() * 256) | 0;
  big[104] = 0x7f;
  const timed = (f: () => unknown): number => {
    let best = Infinity;
    for (let k = 0; k < 3; k++) {
      const t0 = performance.now();
      f();
      best = Math.min(best, performance.now() - t0);
    }
    return best;
  };
  const tsMs = timed(() => isLazTs(big));
  const rustMs = timed(() => wasm.strict(1, [big]));
  console.log(`     isLaz of an 8 MB file: TypeScript ${tsMs.toFixed(3)} ms, module ${rustMs.toFixed(3)} ms (best of 3)`);
  check(isLazTs(big) === wasm.strict(1, [big]), "isLaz of an 8 MB file agrees");
}

console.log(`${compared} comparisons (${handed} handed back to the TypeScript)`);
if (firstDiff) console.log(`first difference: ${firstDiff}`);
if (failures) {
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}
console.log("all checks passed");
