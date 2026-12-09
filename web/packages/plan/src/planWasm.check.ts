// Checks plan.wasm (the Rust in ../rust) against read.ts: chiefPlanSave and chiefPlanRefusal give the same values, to the
// bit, and the same routing. Run from web/:
//   npx tsx packages/plan/src/planWasm.check.ts </dev/null
// On thousands of made-up first bytes (the 01 CA start, PNG signatures at 10, 40 and elsewhere, every save number listed
// and others, short and long files, bytes changed and cut), on names with and without .plan in every case, on the public
// Chief Architect plans (~/Desktop/openvwx-scratch/version-samples/plan, recursively), and on a 20 MB plan timed. Set
// PLAN_WASM_ROUNDS for more made-up files (default 1). `npx tsx scripts/rust.ts check` makes sure plan.wasm was built
// from the Rust as it is.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { differ, NO_WASM } from "@rodeo.build/format";
import { chiefPlanRefusal as chiefPlanRefusalTs, chiefPlanSave as chiefPlanSaveTs } from "./read.ts";
import { chiefPlanRefusal, chiefPlanSave } from "./index.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../plan.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `plan.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

/** read.ts's value or error, and plan.wasm's: a trap fails, rather than falling back */
function run(f: () => unknown): unknown {
  try {
    return { value: f() };
  } catch (e) {
    if (e instanceof WebAssembly.RuntimeError) return { trap: e.message };
    return { error: (e as Error).message };
  }
}

let compared = 0;
let firstDiff = "";
function noteDiff(d: string, what: string): void {
  if (d && !firstDiff) firstDiff = `${d}\n     in ${what}`;
}

function compareSave(file: Uint8Array): void {
  const ts = run(() => chiefPlanSaveTs(file));
  const rust = run(() => wasm.strict(0, [file]));
  compared++;
  noteDiff(differ(rust, ts), `chiefPlanSave of ${file.length} bytes ${JSON.stringify(Array.from(file.slice(0, 48)))}`);
}

function compareRefusal(name: string, file: Uint8Array): void {
  const ts = run(() => chiefPlanRefusalTs(name, file));
  const rust = run(() => wasm.strict(1, [name, file]));
  compared++;
  noteDiff(differ(rust, ts), `chiefPlanRefusal of ${JSON.stringify(name)} with ${file.length} bytes`);
}

/** Both functions on the same input, the routed ones included at the end. */
function compareBoth(name: string, file: Uint8Array): void {
  compareSave(file);
  compareRefusal(name, file);
}

// ---- the check's own files ----------------------------------------------------------------------------------------

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
/** a Chief Architect layout: 01 CA, the save version, a PNG at `at` */
function chief(save: number, at: number, length = 64): Uint8Array {
  const out = new Uint8Array(Math.max(length, at + 8));
  out[0] = 0x01;
  out[1] = 0xca;
  out[2] = save & 0xff;
  out[3] = (save >> 8) & 0xff;
  out.set(PNG, at);
  return out;
}

const FIXED: [string, Uint8Array][] = [
  ["Chic Cottage.plan", chief(2347, 10)],
  ["Gardener House.PLAN", chief(3418, 10)],
  ["Backcountry - Chief Architect.plan", chief(3967, 40)],
  ["unknown.plan", chief(1234, 40)],
  ["unknown.plan", chief(0, 10)],
  ["x.plan", chief(65535, 10)],
  ["x.plan", chief(2347, 10, 17)],
  ["x.plan", chief(2347, 9)],
  ["x.plan", chief(2347, 41)],
  ["x.PlAn", chief(3418, 40)],
  ["x.planx", chief(3418, 10)],
  ["xplan", chief(3418, 10)],
  [".plan", chief(3418, 10)],
  ["x.plan\n", chief(3418, 10)],
  ["日本.plan", chief(3418, 10)],
  ["x.plan", new Uint8Array(0)],
  ["x.plan", new Uint8Array([1])],
  ["x.plan", new Uint8Array([1, 0xca])],
  ["x.plan", new Uint8Array([0x01, 0xca, 0, 0, ...PNG])],
  ["x.plan", new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])],
  ["x.plan", new Uint8Array(40)],
];
for (const [name, file] of FIXED) compareBoth(name, file);
check(!firstDiff, `the check's own ${FIXED.length} inputs read the same${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

// ---- made-up files ------------------------------------------------------------------------------------------------

let seed = 9011;
const rand = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
const int = (n: number): number => Math.floor(rand() * n);
const pick = <T>(a: readonly T[]): T => a[int(a.length)]!;

const SAVES = [2347, 3418, 3967, 0, 1, 255, 256, 2346, 2348, 3419, 65535, 0xca01];
const NAMES = ["a.plan", "a.PLAN", "a.Plan", "a.pLaN", "x.plan", "plan", ".plan", "a.plan.txt", "a.planx", "a.plan\n", "a.plan ", "a.pla", "a.zplan", "ſ.plan", "a.plaN", "", "日本.plan", "a.plan\u0000"];

function madeUpFile(): Uint8Array {
  const length = int(4) === 0 ? int(60) : 18 + int(80);
  const out = new Uint8Array(length);
  for (let i = 0; i < length; i++) out[i] = int(256);
  if (rand() < 0.7 && length >= 2) {
    out[0] = 0x01;
    out[1] = 0xca;
  }
  if (rand() < 0.7 && length >= 4) {
    const save = rand() < 0.6 ? pick(SAVES) : int(65536);
    out[2] = save & 0xff;
    out[3] = (save >> 8) & 0xff;
  }
  if (rand() < 0.8) {
    const at = pick([10, 40, 10, 40, 11, 39, int(60)]);
    if (at + 8 <= length) out.set(PNG, at);
  }
  const r = rand();
  if (r < 0.15) return out.slice(0, int(out.length + 1));
  if (r < 0.25 && out.length) out[int(out.length)] = int(256);
  return out;
}

const rounds = Number(process.env.PLAN_WASM_ROUNDS ?? 1);
for (let k = 0; k < 5000 * rounds; k++) {
  const file = madeUpFile();
  const name = pick(NAMES);
  compareBoth(name, file);
}
check(!firstDiff, `${(5000 * rounds).toLocaleString("en")} made-up files, with names, read the same${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

// every save version and every byte at every position of a real header
for (let save = 0; save < 65536; save++) {
  const file = chief(save, 10, 20);
  compareSave(file);
}
check(!firstDiff, `all 65,536 save versions, with a PNG at byte 10, read the same${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

// ---- public samples -----------------------------------------------------------------------------------------------

function walk(dir: string, out: string[]): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

const folder = process.env.PLAN_SAMPLES ?? `${process.env.HOME}/Desktop/openvwx-scratch/version-samples/plan`;
if (existsSync(folder)) {
  const files = walk(folder, []).filter((p) => /\.plan$/i.test(p));
  for (const p of files) {
    const file = readFileSync(p);
    compareBoth(p.split("/").pop()!, file);
    // and cut short, and with its first bytes changed, as made-up files
    for (const cut of [4, 10, 18, 41, 64]) compareBoth(p.split("/").pop()!, file.slice(0, cut));
  }
  check(!firstDiff, `${files.length} samples, whole and cut short, read the same${firstDiff ? `: ${firstDiff}` : ""}`);
  firstDiff = "";
} else console.log("no plan sample folder; samples not compared");

// ---- big, timed ---------------------------------------------------------------------------------------------------

{
  const big = new Uint8Array(20_000_000);
  big.set(chief(3967, 40).subarray(0, 48));
  big.fill(0x5a, 48);
  let t = performance.now();
  const ts = run(() => chiefPlanRefusalTs("big.plan", big));
  const tsMs = performance.now() - t;
  t = performance.now();
  const rust = run(() => wasm.strict(1, ["big.plan", big]));
  const rustMs = performance.now() - t;
  check(differ(rust, ts) === "", `a 20 MB plan refused the same: TypeScript ${tsMs.toFixed(1)} ms, plan.wasm ${rustMs.toFixed(1)} ms`);
}

// ---- routing ------------------------------------------------------------------------------------------------------

await wasm.use(null);
const routed = FIXED.every(([name, file]) => differ(chiefPlanRefusal(name, file), chiefPlanRefusalTs(name, file)) === "" && differ(chiefPlanSave(file), chiefPlanSaveTs(file)) === "");
check(routed && wasm.call(0, [new Uint8Array(0)]) === NO_WASM, "with no module, the routed functions are read.ts's");

console.log(`\n${compared.toLocaleString("en")} calls compared`);
console.log(failures ? `${failures} FAILED` : "all passed");
process.exit(failures ? 1 : 0);
