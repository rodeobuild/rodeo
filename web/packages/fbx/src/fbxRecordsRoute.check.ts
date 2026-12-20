// Times fbxRecords with the file read in read.ts and routed to fbx.wasm (operation 2, the records sent flat; the gate in
// recordsRoute.ts), on every public FBX sample and on made-up files either side of the gate: grids of quads (raw arrays,
// zlib arrays, ASCII), scenes of many small models (the same three ways), embedded pictures (which read.ts only copies)
// and the two together. The routed call's first call is timed two ways, with no warm-up:
// - unwarmed: a fresh process's first call with the module handed over;
// - reused: a fresh process's first call on a fresh instance of a module compiled and run before (as the slot renews
//   one): the child reads the file through the module once, starts a new instance, and times the next call.
// The warm gate (index.ts's warm-up runs operation 2; moduleReadsRecords(bytes, true)) is held to the warm times: what
// it routes must win warm. What the cold gate routes must win warm, and on both first calls against read.ts's fresh first call (RUST.md rule 6: within
// 5% where the warm win is 20% or more). It also FAILs when routed records differ from read.ts's, and when no input
// falls either side of the gate. Run from web/: node --expose-gc --import tsx packages/fbx/src/fbxRecordsRoute.check.ts
// (FBX_ROUTE_ONLY=text times only the inputs whose names hold it).
//
// Each first call is timed in its own fresh process, the median of FIRSTS processes a side: the child is this package
// bundled by esbuild and run by plain node, or under tsx where esbuild cannot be loaded. The file is read before the
// timing; gc() runs just before the call. Warm (in this process, which holds one input at a time): the best of three
// batches, each repeating the call until it has run for 20 ms (or once, for a call of more than 20 ms).

import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { differ } from "@rodeo.build/format";
import { recordsOfFlat, type FlatRecords } from "./fbxFlat.ts";
import { asciiFbx, binaryFbx, embedded, gridScene, manyModels, type MadeNode } from "./fbxMadeUp.check.ts";
import { fbxRecords } from "./index.ts";
import { fbxRecords as fbxRecordsTs } from "./read.ts";
import { ASCII_WARM_WORK_BYTES, ASCII_WORK_BYTES, BINARY_WARM_WORK_BYTES, BINARY_WORK_BYTES, moduleReadsRecords } from "./recordsRoute.ts";
import { wasm } from "./wasm.ts";

const ROOT = process.env.FBX_ROUTE_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/fbx");
const MODULE_PATH = fileURLToPath(new URL("../fbx.wasm", import.meta.url));
const MODULE = await WebAssembly.compile(readFileSync(MODULE_PATH));
/** First calls: this many fresh processes a side, the median kept. */
const FIRSTS = Number(process.env.ROUTE_FIRSTS ?? 3);

let failures = 0;
const fail = (what: string): void => {
  failures++;
  console.log(`FAIL ${what}`);
};
/**
 * Two calls' times warm, measured in turn: batches of 20 ms of each, alternating, five a side, and each side's best
 * kept. Measured one side after the other (three batches each), a spell of load on another process during one side's
 * 60 ms decided a file the module wins by 10 to 15% (a 5.5 KB ASCII sample: 0.044 against 0.051 ms interleaved in
 * process, yet 0.071 against 0.063 in one run of three).
 */
const warmPair = (a: () => unknown, b: () => unknown): [number, number] => {
  let bestA = Infinity;
  let bestB = Infinity;
  const batch = (f: () => unknown): number => {
    let calls = 0;
    const s = performance.now();
    do {
      f();
      calls++;
    } while (performance.now() - s < 20);
    return (performance.now() - s) / calls;
  };
  for (let round = 0; round < 5; round++) {
    bestA = Math.min(bestA, batch(a));
    bestB = Math.min(bestB, batch(b));
  }
  return [bestA, bestB];
};

// ---- the child: one first call, in a fresh process ---------------------------------------------------------------

const SCRATCH = mkdtempSync(join(tmpdir(), "fbx-route-"));
const HERE = fileURLToPath(new URL(".", import.meta.url));
const CHILD = `
import { readFileSync } from "node:fs";
import { fbxRecords, recordsRouted, wasm } from ${JSON.stringify(join(HERE, "index.ts"))};
import { fbxRecords as fbxRecordsTs } from ${JSON.stringify(join(HERE, "read.ts"))};
const [side, file, modulePath] = process.argv.slice(2);
const bytes = new Uint8Array(readFileSync(file));
if (side !== "ts") {
  const module = await WebAssembly.compile(readFileSync(modulePath));
  await wasm.use(module);
  if (side === "reused") {
    fbxRecords(bytes);
    await wasm.use(module);
  }
}
const routed = side !== "ts" && recordsRouted(bytes);
globalThis.gc();
const s = performance.now();
if (side === "ts") fbxRecordsTs(bytes);
else fbxRecords(bytes);
const ms = performance.now() - s;
console.log(JSON.stringify({ ms, routed }));
`;
const childTs = join(SCRATCH, "child.ts");
writeFileSync(childTs, CHILD);
/** The child as plain node runs it (an esbuild bundle), or under tsx where esbuild cannot be loaded. */
const childArgs: string[] = await (async () => {
  try {
    // esbuild as web/ has it (vite's), when there; not a dependency of the package, so named at run time
    const ESBUILD = "esbuild";
    const esbuild = (await import(ESBUILD)) as { buildSync(o: object): unknown };
    const out = join(SCRATCH, "child.mjs");
    esbuild.buildSync({ entryPoints: [childTs], bundle: true, platform: "node", format: "esm", outfile: out, tsconfig: fileURLToPath(new URL("../../../tsconfig.json", import.meta.url)), logLevel: "warning" });
    return [out];
  } catch {
    console.log("(esbuild did not load: the children run under tsx)");
    return ["--import", "tsx", childTs];
  }
})();

/** The median of FIRSTS first calls, each in a fresh process, and whether the gate routed the file there. */
function freshFirst(side: "ts" | "unwarmed" | "reused", file: string): { ms: number; routed: boolean } {
  const times: number[] = [];
  let routed = false;
  for (let k = 0; k < FIRSTS; k++) {
    const out = execFileSync(process.execPath, ["--expose-gc", ...childArgs, side, file, MODULE_PATH], { encoding: "utf8", maxBuffer: 1 << 20 });
    const r = JSON.parse(out.trim().split("\n").pop()!) as { ms: number; routed: boolean };
    times.push(r.ms);
    routed = r.routed;
  }
  times.sort((a, b) => a - b);
  return { ms: times[Math.floor(times.length / 2)]!, routed };
}

// ---- the inputs, each made when it is timed ----------------------------------------------------------------------

const inputs: [string, () => Uint8Array][] = [];
const walk = (d: string): string[] => readdirSync(d).sort().flatMap((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : /\.fbx$/i.test(n) ? [join(d, n)] : []));
try {
  for (const f of walk(ROOT)) inputs.push([f.slice(ROOT.length + 1), () => new Uint8Array(readFileSync(f))]);
} catch {
  console.log(`(no public samples in ${ROOT})`);
}
for (const n of [2, 5, 10, 20, 30, 50, 100, 300]) {
  inputs.push([`made-up ${n} × ${n} grid, raw arrays`, () => binaryFbx(7400, gridScene(7400, n, n))]);
  inputs.push([`made-up ${n} × ${n} grid, zlib arrays`, () => binaryFbx(7500, gridScene(7500, n, n, { zlib: true }))]);
  inputs.push([`made-up ${n} × ${n} grid, ASCII`, () => asciiFbx(7400, gridScene(7400, n, n))]);
}
for (const kb of [16, 64, 256, 1024, 8192]) {
  inputs.push([`made-up embedded picture of ${kb.toLocaleString("en")} KB, binary`, () => binaryFbx(7400, embedded(7400, kb))]);
  inputs.push([`made-up embedded picture of ${kb.toLocaleString("en")} KB, ASCII`, () => asciiFbx(7400, embedded(7400, kb))]);
}
/** a scene of n models with an embedded picture of kb KB */
const both = (version: number, kb: number, n: number, zlib: boolean): MadeNode[] => {
  const scene = manyModels(version, n, { zlib });
  scene[1]!.children!.push(...embedded(version, kb)[1]!.children!.slice(-1));
  return scene;
};
for (const [kb, n] of [[1024, 200], [1024, 1000], [8192, 200], [8192, 1000], [8192, 5000]] as const) {
  for (const zlib of [false, true]) inputs.push([`made-up embedded picture of ${kb.toLocaleString("en")} KB and ${n.toLocaleString("en")} models, binary, ${zlib ? "zlib" : "raw"} arrays`, () => binaryFbx(7500, both(7500, kb, n, zlib))]);
  inputs.push([`made-up embedded picture of ${kb.toLocaleString("en")} KB and ${n.toLocaleString("en")} models, ASCII`, () => asciiFbx(7400, both(7400, kb, n, false))]);
}
for (const n of [2, 5, 10, 20, 50, 200, 1000, 5000]) {
  inputs.push([`made-up ${n.toLocaleString("en")} models, raw arrays`, () => binaryFbx(7400, manyModels(7400, n))]);
  inputs.push([`made-up ${n.toLocaleString("en")} models, zlib arrays`, () => binaryFbx(7500, manyModels(7500, n, { zlib: true }))]);
  inputs.push([`made-up ${n.toLocaleString("en")} models, ASCII`, () => asciiFbx(7400, manyModels(7400, n))]);
}

// ---- timing ------------------------------------------------------------------------------------------------------

interface Row {
  input: string;
  kb: number;
  tsFirst: number;
  ts: number;
  unwarmedFirst: number;
  reusedFirst: number;
  mod: number;
  routed: boolean;
  warmRouted: boolean;
}
const rows: Row[] = [];
const only = process.env.FBX_ROUTE_ONLY;

let fileNo = 0;
for (const [input, make] of inputs) {
  if (only && !input.includes(only)) continue;
  const bytes = make();
  {
    let expected: unknown;
    try {
      expected = fbxRecordsTs(bytes);
    } catch {
      continue; // a file read.ts refuses has no time to compare
    }
    await wasm.use(MODULE);
    const d = differ(recordsOfFlat(wasm.strict(2, [bytes]) as FlatRecords, bytes), expected) || differ(fbxRecords(bytes), expected);
    if (d) fail(`${input}: the routed records differ from read.ts's (${d})`);
  }
  // the cold gate's answer (this process has run the module already, so recordsRouted would give the warm gate's)
  const routed = moduleReadsRecords(bytes);
  const file = join(SCRATCH, `file-${fileNo++ % 2}.fbx`);
  writeFileSync(file, bytes);
  const tsFirst = freshFirst("ts", file).ms;
  const unwarmed = freshFirst("unwarmed", file);
  if (unwarmed.routed !== routed) fail(`${input}: routed here and in the child differ`);
  const reused = routed ? freshFirst("reused", file).ms : NaN;
  // the module's own time warm (with the records made), whether routed or not: what the gate weighs
  await wasm.use(MODULE);
  // (read.ts reads without the module, so both are timed in turn with it in use)
  const [mod, ts] = warmPair(() => recordsOfFlat(wasm.strict(2, [bytes]) as FlatRecords, bytes), () => fbxRecordsTs(bytes));
  await wasm.use(null);
  rows.push({ input, kb: bytes.length / 1024, tsFirst, ts, unwarmedFirst: unwarmed.ms, reusedFirst: reused, mod, routed, warmRouted: moduleReadsRecords(bytes, true) });
}
rmSync(SCRATCH, { recursive: true, force: true });

const f = (x: number): string => x.toFixed(3);
console.log(`gate: binary from ${BINARY_WORK_BYTES.toLocaleString("en")} bytes outside Video records, ASCII from ${ASCII_WORK_BYTES.toLocaleString("en")} outside long words and texts; first calls the median of ${FIRSTS} fresh processes (${childArgs.length === 1 ? "esbuild bundle, plain node" : "tsx"})`);
console.log(`warm gate: binary from ${BINARY_WARM_WORK_BYTES.toLocaleString("en")} bytes, ASCII from ${ASCII_WARM_WORK_BYTES.toLocaleString("en")}`);
console.log("| input | KB | read.ts first / warm (ms) | module first: unwarmed / reused (ms) | module warm | route (cold, warm) |");
console.log("|---|---|---|---|---|---|");
for (const r of rows) console.log(`| ${r.input} | ${r.kb.toFixed(1)} | ${f(r.tsFirst)} / ${f(r.ts)} | ${r.routed ? `${f(r.unwarmedFirst)} / ${f(r.reusedFirst)}` : `(${f(r.unwarmedFirst)} read.ts)`} | ${f(r.mod)} | ${r.routed ? "module" : "read.ts"}, ${r.warmRouted ? "module" : "read.ts"} |`);
for (const r of rows) {
  if (r.warmRouted && r.mod > r.ts) fail(`${r.input}: routed warm, but the module takes ${f(r.mod)} ms warm against read.ts's ${f(r.ts)}`);
  if (r.routed && !r.warmRouted) fail(`${r.input}: routed cold but not warm`);
}
for (const r of rows) {
  if (!r.routed) continue;
  if (r.mod > r.ts) fail(`${r.input}: routed, but the module takes ${f(r.mod)} ms warm against read.ts's ${f(r.ts)}`);
  const slack = r.mod <= 0.8 * r.ts ? 1.05 : 1;
  for (const [how, ms] of [["unwarmed", r.unwarmedFirst], ["reused", r.reusedFirst]] as const) {
    if (ms > r.tsFirst * slack) fail(`${r.input}: routed, but the module's ${how} first call takes ${f(ms)} ms against read.ts's ${f(r.tsFirst)}`);
    else if (ms > r.tsFirst) console.log(`     ${r.input}: routed on the tolerance (${how} first call ${f(ms)} against ${f(r.tsFirst)} ms, warm ${(r.ts / r.mod).toFixed(2)} times faster)`);
  }
}
if (!only && (!rows.some((r) => r.routed) || !rows.some((r) => !r.routed))) fail("the gate went untested (an input either side of it)");
if (!only && (!rows.some((r) => r.warmRouted && !r.routed) || !rows.some((r) => !r.warmRouted))) fail("the warm gate went untested (an input routed only warm, and one left)");
console.log(failures ? `${failures} failures` : `all fbxRecordsRoute checks pass (${rows.length} inputs timed, ${rows.filter((r) => r.routed).length} routed)`);
if (failures) process.exit(1);
