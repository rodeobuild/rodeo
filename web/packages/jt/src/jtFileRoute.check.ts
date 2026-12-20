// Times readJtFile with the file read in read.ts and routed to jt.wasm (operation 4, the flat reading, made into the
// JtFile by jtFileFlat.ts; the gate is jtFileRoute.ts's jtFileRouted), on every public JT sample and on made-up files of
// every compression either side of the gate (jtMadeUp.check.ts). The routed call is timed two ways:
// - unwarmed: a fresh process's first call with the module handed over (not warmed), where an input the gate routes must win (RUST.md rule 6: warm, and the first call
//   against read.ts's, within 5% where the module's warm win is 20% or more);
// - warm (index.ts routes every file once operation 4 has run: its warm-up, warm.ts, or a file read before): every
//   input must win warm, with the same answer;
// - reused: this process's first call on a fresh instance of a module compiled and run before (as the slot renews one),
//   from a collected heap, the best of FIRSTS; what the gate routes must win so (or take the tolerance above).
// It also FAILs when a routed answer differs from read.ts's, and when no input lies either side of the gate.
// Run from web/: node --expose-gc --import tsx packages/jt/src/jtFileRoute.check.ts </dev/null
//
// Each first call is timed in its own fresh process, the median of FIRSTS processes a side: the child is this package
// bundled by esbuild and run by plain node, or under tsx where esbuild cannot be loaded. The file is read before the
// timing; gc() runs just before the call. Warm: the best of three batches, each repeating the call until it has run
// for 20 ms.

import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { differ } from "@rodeo.build/format";
import { jtFileRouted, MODULE_MIN_BYTES, MODULE_MIN_XZ_BYTES, MODULE_MIN_ZLIB_BYTES, readJtFile } from "./index.ts";
import { packedBytes } from "./jtFileRoute.ts";
import { madeUpJt, type MadeUp } from "./jtMadeUp.check.ts";
import { jtFileOfFlat, type JtFileFlat } from "./jtFileFlat.ts";
import { readJtFile as readJtFileTs } from "./read.ts";
import { WARM_JT_PLAIN, WARM_JT_XZ, WARM_JT_ZLIB } from "./warm.ts";
import { wasm } from "./wasm.ts";

const ROOT = process.env.JT_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/jt");
const MODULE_PATH = fileURLToPath(new URL("../jt.wasm", import.meta.url));
const MODULE = await WebAssembly.compile(readFileSync(MODULE_PATH));
const gc = (globalThis as { gc?: () => void }).gc ?? (() => {
  throw new Error("run with node --expose-gc: a first call must start from a collected heap");
});
const FIRSTS = Number(process.env.ROUTE_FIRSTS ?? 3);

let failures = 0;
const fail = (what: string): void => {
  failures++;
  console.log(`FAIL ${what}`);
};
const warm = (f: () => unknown): number => {
  let best = Infinity;
  for (let round = 0; round < 3; round++) {
    let calls = 0;
    const s = performance.now();
    do {
      f();
      calls++;
    } while (performance.now() - s < 20);
    best = Math.min(best, (performance.now() - s) / calls);
  }
  return best;
};

// ---- the child: one first call, in a fresh process ---------------------------------------------------------------

const SCRATCH = mkdtempSync(join(tmpdir(), "jt-route-"));
const HERE = fileURLToPath(new URL(".", import.meta.url));
const CHILD = `
import { readFileSync } from "node:fs";
import { readJtFile, jtFileRouted, wasm } from ${JSON.stringify(join(HERE, "index.ts"))};
import { readJtFile as readJtFileTs } from ${JSON.stringify(join(HERE, "read.ts"))};
const [side, file, modulePath] = process.argv.slice(2);
const bytes = new Uint8Array(readFileSync(file));
if (side !== "ts") await wasm.use(readFileSync(modulePath));
const routed = side !== "ts" && jtFileRouted(bytes);
globalThis.gc();
const s = performance.now();
if (side === "ts") readJtFileTs(bytes);
else readJtFile(bytes);
const ms = performance.now() - s;
console.log(JSON.stringify({ ms, routed }));
`;
const childTs = join(SCRATCH, "child.ts");
writeFileSync(childTs, CHILD);
const childArgs: string[] = await (async () => {
  try {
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

function freshFirst(side: "ts" | "unwarmed", file: string): { ms: number; routed: boolean } {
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

// ---- the inputs ------------------------------------------------------------------------------------------------

const inputs: [string, Uint8Array][] = [];
const walk = (d: string): string[] => (existsSync(d) ? readdirSync(d).sort().flatMap((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : /\.jt$/i.test(n) ? [join(d, n)] : [])) : []);
walk(ROOT).forEach((f, i) => inputs.push([`public sample ${i + 1}`, new Uint8Array(readFileSync(f))]));
if (!inputs.length) console.log(`(no public samples in ${ROOT})`);
const made = (what: string, m: Omit<MadeUp, "seed" | "propertyNodes" | "dataBytes">, propertyNodes = 0, dataBytes = 120): void => {
  inputs.push([what, madeUpJt({ ...m, propertyNodes, dataBytes, seed: 7 })]);
};
for (const [segments, elements] of [[1, 2], [2, 10], [3, 15], [5, 20], [7, 25], [8, 30], [12, 40], [20, 50], [30, 60], [40, 100], [100, 200], [300, 400]] as const) {
  made(`made-up JT 9.5, zlib, ${segments} × ${elements} elements`, { major: 9, minor: 5, segments, elements, compression: "zlib" }, elements);
  made(`made-up JT 8.1, plain, ${segments} × ${elements} elements`, { major: 8, minor: 1, segments, elements, compression: "none" }, elements);
  made(`made-up JT 10.5, XZ, ${segments} × ${elements} elements`, { major: 10, minor: 5, segments, elements, compression: "lzma" }, elements);
}

// ---- timing ------------------------------------------------------------------------------------------------------

interface Row {
  input: string;
  kb: number;
  zlibKb: number;
  xzKb: number;
  tsFirst: number;
  ts: number;
  unwarmedFirst: number;
  reusedFirst: number;
  mod: number;
  routed: boolean;
}
const rows: Row[] = [];
let fileNo = 0;
for (const [input, bytes] of inputs) {
  let expected: unknown;
  try {
    expected = readJtFileTs(bytes);
  } catch {
    continue;
  }
  await wasm.use(MODULE);
  {
    const d = differ(readJtFile(bytes), expected);
    if (d) fail(`${input}: the routed answer differs from read.ts's (${d})`);
  }
  const file = join(SCRATCH, `file-${fileNo++ % 2}.jt`);
  writeFileSync(file, bytes);
  const tsFirst = freshFirst("ts", file).ms;
  const unwarmed = freshFirst("unwarmed", file);
  if (jtFileRouted(bytes) !== unwarmed.routed) fail(`${input}: routed here and in the child differ`);
  let reusedFirst = Infinity;
  for (let k = 0; k < FIRSTS; k++) {
    await wasm.use(MODULE);
    gc();
    const s = performance.now();
    readJtFile(bytes);
    reusedFirst = Math.min(reusedFirst, performance.now() - s);
  }
  await wasm.use(MODULE);
  const mod = warm(() => readJtFile(bytes));
  if (!wasm.warm(4)) fail(`${input}: operation 4 is not warm after it ran`);
  {
    const d = differ(readJtFile(bytes), expected);
    if (d) fail(`${input}: the warm routed answer differs from read.ts's (${d})`);
  }
  await wasm.use(null);
  const ts = warm(() => readJtFileTs(bytes));
  const packed = packedBytes(bytes);
  rows.push({ input, kb: bytes.length / 1024, zlibKb: packed.zlib / 1024, xzKb: packed.xz / 1024, tsFirst, ts, unwarmedFirst: unwarmed.ms, reusedFirst, mod, routed: unwarmed.routed });
}
rmSync(SCRATCH, { recursive: true, force: true });

const f = (x: number): string => x.toFixed(3);
console.log(`gates: ${MODULE_MIN_ZLIB_BYTES.toLocaleString("en")} bytes of zlib segments, ${MODULE_MIN_XZ_BYTES.toLocaleString("en")} of XZ, or ${MODULE_MIN_BYTES.toLocaleString("en")} in all; first calls the median of ${FIRSTS} fresh processes (${childArgs.length === 1 ? "esbuild bundle, plain node" : "tsx"})`);
console.log("| input | KB (zlib / XZ) | read.ts first / warm (ms) | routed first: unwarmed / reused (ms) | routed warm | route |");
console.log("|---|---|---|---|---|---|");
for (const r of rows) console.log(`| ${r.input} | ${r.kb.toFixed(1)} (${r.zlibKb.toFixed(1)} / ${r.xzKb.toFixed(1)}) | ${f(r.tsFirst)} / ${f(r.ts)} | ${f(r.unwarmedFirst)} / ${f(r.reusedFirst)} | ${f(r.mod)} | ${r.routed ? "module" : "read.ts"} |`);
for (const r of rows) {
  if (r.mod > r.ts) fail(`${r.input}: routed once warm, but the module takes ${f(r.mod)} ms warm against read.ts's ${f(r.ts)}`);
  if (!r.routed) continue;
  const slack = r.mod <= 0.8 * r.ts ? 1.05 : 1;
  for (const [how, ms] of [["unwarmed", r.unwarmedFirst], ["reused", r.reusedFirst]] as const) {
    if (ms > r.tsFirst * slack) fail(`${r.input}: routed, but the module's ${how} first call takes ${f(ms)} ms against read.ts's ${f(r.tsFirst)}`);
    else if (ms > r.tsFirst) console.log(`     ${r.input}: routed on the tolerance (${how} first call ${f(ms)} against ${f(r.tsFirst)} ms, warm ${(r.ts / r.mod).toFixed(2)} times faster)`);
  }
}
if (!rows.some((r) => r.routed) || !rows.some((r) => !r.routed)) fail("the gate went untested (an input either side of it)");
// the warm-up's files (warm.ts): read the same by the module and by read.ts
await wasm.use(MODULE);
for (const [name, b] of [["XZ", WARM_JT_XZ], ["zlib", WARM_JT_ZLIB], ["plain", WARM_JT_PLAIN]] as const) {
  const d = differ(jtFileOfFlat(b, wasm.strict(4, [b]) as JtFileFlat), readJtFileTs(b));
  if (d) fail(`the ${name} warm-up file: the module's answer differs from read.ts's (${d})`);
}
console.log(failures ? `${failures} failures` : `all jtFileRoute checks pass (${rows.length} inputs timed, ${rows.filter((r) => r.routed).length} routed)`);
if (failures) process.exit(1);
