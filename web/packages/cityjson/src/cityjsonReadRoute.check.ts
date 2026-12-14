// Times readCityJson (the mesh and the counts) with the file read in read.ts and routed to cityjson.wasm (operation 4, the flat lists with the stats, readCityJsonFlat; the gates
// in index.ts's readCityJsonRouted), on every public CityJSON sample and on made-up files of 1 to 40,000 buildings. The routed
// call is timed three ways:
// - unwarmed: a fresh process's first call with the module handed over and never warmed, where the gate is
//   MODULE_MIN_CHARS;
// - warmed: a fresh process's first call after the module's warm-up (wasm.warmHere, as the editor runs it while its
//   import picker is open, web/src/app/formatWarm.ts), where the gate is MODULE_WARM_MIN_CHARS;
// - reused: this process's first call on a fresh instance of a module compiled and run before (as the slot renews one),
//   from a collected heap, the best of FIRSTS.
// What a gate routes must win against read.ts's fresh first call each way it is timed, and warm (RUST.md rule 6: within
// 5% on a first call where the module's warm win is 20% or more). It also FAILs when a routed answer differs from
// read.ts's, and when an input either side of a gate is missing (a gate of 0 routes every text: nothing lies below it).
// Run from web/: node --expose-gc --import tsx packages/cityjson/src/cityjsonReadRoute.check.ts </dev/null
//
// Each first call is timed in its own fresh process, the median of FIRSTS processes a side: the child is this package
// bundled by esbuild and run by plain node (tsx wraps each closure in a helper, which skews the timing), or under tsx
// where esbuild cannot be loaded. The text comes in as a file and is read before the timing; gc() runs just before the
// call. Warm: the best of three batches, each repeating the call until it has run for 20 ms.

import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { differ } from "@rodeo.build/format";
import { readCityJsonRouted, MODULE_MIN_CHARS, MODULE_WARM_MIN_CHARS, readCityJson } from "./index.ts";
import { readCityJson as readCityJsonTs } from "./read.ts";
import { wasm } from "./wasm.ts";

const ROOT = process.env.CITYJSON_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/citygml");
const MODULE_PATH = fileURLToPath(new URL("../cityjson.wasm", import.meta.url));
const MODULE = await WebAssembly.compile(readFileSync(MODULE_PATH));
const gc = (globalThis as { gc?: () => void }).gc ?? (() => {
  throw new Error("run with node --expose-gc: a first call must start from a collected heap");
});
/** A warmed first call (and a warm call) may be this much slower than read.ts's, and count as level. */
const LEVEL_MS = 0.05;
/** First calls: this many fresh processes a side, the median kept. */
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

const SCRATCH = mkdtempSync(join(tmpdir(), "cityjson-route-"));
const HERE = fileURLToPath(new URL(".", import.meta.url));
const CHILD = `
import { readFileSync } from "node:fs";
import { readCityJson, readCityJsonRouted, wasm } from ${JSON.stringify(join(HERE, "index.ts"))};
import { readCityJson as readCityJsonTs } from ${JSON.stringify(join(HERE, "read.ts"))};
const [side, file, modulePath] = process.argv.slice(2);
const text = readFileSync(file, "utf8");
if (side !== "ts") await wasm.use(readFileSync(modulePath));
if (side === "warmed") wasm.warmHere();
const routed = side !== "ts" && readCityJsonRouted(text);
globalThis.gc();
const s = performance.now();
if (side === "ts") readCityJsonTs(text);
else readCityJson(text);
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

/** The median of FIRSTS first calls, each in a fresh process, and whether the gate routed the text there. */
function freshFirst(side: "ts" | "unwarmed" | "warmed", file: string): { ms: number; routed: boolean } {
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

/** Made-up buildings in a grid, each a box of six faces with semantics and two attributes (cityjsonWasm.check.ts's big file). */
function madeUp(n: number): string {
  const verts: number[][] = [];
  const co: Record<string, unknown> = {};
  for (let i = 0; i < n; i++) {
    const x = (i % 100) * 12;
    const y = Math.floor(i / 100) * 12;
    const base = verts.length;
    for (const [dx, dy, dz] of [[0, 0, 0], [10, 0, 0], [10, 8, 0], [0, 8, 0], [0, 0, 6], [10, 0, 6], [10, 8, 6], [0, 8, 6]]) verts.push([x + dx!, y + dy!, dz! + (i % 5)]);
    const v = (k: number): number => base + k;
    const faces = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]].map((f) => [f.map(v)]);
    co[`B${i}`] = {
      type: "Building",
      attributes: { name: `Block ${i}`, measuredHeight: 6 + (i % 5) },
      geometry: [{ type: "MultiSurface", lod: 2, boundaries: faces, semantics: { surfaces: [{ type: "GroundSurface" }, { type: "RoofSurface" }, { type: "WallSurface" }, { type: "WallSurface" }, { type: "WallSurface" }, { type: "WallSurface" }], values: [0, 1, 2, 3, 4, 5] } }],
    };
  }
  return JSON.stringify({ type: "CityJSON", version: "2.0", transform: { scale: [0.001, 0.001, 0.001], translate: [500000, 5400000, 0] }, metadata: { referenceSystem: "urn:ogc:def:crs:EPSG::25832" }, CityObjects: co, vertices: verts.map((p) => p.map((c) => Math.round(c * 1000))) });
}

const inputs: [string, string][] = [];
const walk = (d: string): string[] => readdirSync(d).sort().flatMap((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : /\.(city\.)?jsonl?$/i.test(n) ? [join(d, n)] : []));
try {
  for (const f of walk(ROOT)) inputs.push([f.slice(ROOT.length + 1), readFileSync(f, "utf8")]);
} catch {
  console.log(`(no public samples in ${ROOT})`);
}
for (const n of [1, 10, 100, 1000, 3000, 8000, 15000, 40000]) inputs.push([`made-up ${n.toLocaleString("en")} buildings`, madeUp(n)]);

// ---- timing ------------------------------------------------------------------------------------------------------

interface Row {
  input: string;
  mb: number;
  tsFirst: number;
  ts: number;
  unwarmedFirst: number;
  warmedFirst: number;
  reusedFirst: number;
  mod: number;
  routed: boolean;
  warmRouted: boolean;
}
const rows: Row[] = [];

let fileNo = 0;
for (const [input, text] of inputs) {
  let expected: unknown;
  try {
    expected = readCityJsonTs(text);
  } catch {
    continue; // a file read.ts refuses has no time to compare
  }
  {
    await wasm.use(MODULE);
    wasm.warmHere();
    const d = differ(readCityJson(text), expected);
    if (d) fail(`${input}: the routed answer differs from read.ts's (${d})`);
  }
  const file = join(SCRATCH, `text-${fileNo++ % 2}.json`);
  writeFileSync(file, text);
  const tsFirst = freshFirst("ts", file).ms;
  const unwarmed = freshFirst("unwarmed", file);
  const warmed = freshFirst("warmed", file);
  let reusedFirst = Infinity;
  for (let k = 0; k < FIRSTS; k++) {
    await wasm.use(MODULE);
    gc();
    const s = performance.now();
    readCityJson(text);
    reusedFirst = Math.min(reusedFirst, performance.now() - s);
  }
  await wasm.use(MODULE);
  wasm.warmHere();
  if (readCityJsonRouted(text) !== warmed.routed) fail(`${input}: routed here and in the child differ`);
  const mod = warm(() => readCityJson(text));
  await wasm.use(null);
  const ts = warm(() => readCityJsonTs(text));
  rows.push({ input, mb: text.length / 1e6, tsFirst, ts, unwarmedFirst: unwarmed.ms, warmedFirst: warmed.ms, reusedFirst, mod, routed: unwarmed.routed, warmRouted: warmed.routed });
}
rmSync(SCRATCH, { recursive: true, force: true });

const f = (x: number): string => (x < 10 ? x.toFixed(3) : x.toFixed(1));
console.log(`gates: ${MODULE_MIN_CHARS.toLocaleString("en")} characters unwarmed, ${MODULE_WARM_MIN_CHARS.toLocaleString("en")} warmed; first calls the median of ${FIRSTS} fresh processes (${childArgs.length === 1 ? "esbuild bundle, plain node" : "tsx"})`);
console.log("| input | MB | read.ts first / warm (ms) | routed first: unwarmed / warmed / reused (ms) | routed warm | route: unwarmed / warmed |");
console.log("|---|---|---|---|---|---|");
for (const r of rows) console.log(`| ${r.input} | ${r.mb.toFixed(2)} | ${f(r.tsFirst)} / ${f(r.ts)} | ${f(r.unwarmedFirst)} / ${f(r.warmedFirst)} / ${f(r.reusedFirst)} | ${f(r.mod)} | ${r.routed ? "module" : "read.ts"} / ${r.warmRouted ? "module" : "read.ts"} |`);
for (const r of rows) {
  if (r.routed && !r.warmRouted) fail(`${r.input}: routed unwarmed but not warmed`);
  if (!r.warmRouted) continue;
  // what a gate routes wins warm and on its first calls (RUST.md rule 6's tolerance where the warm win is 20% or more)
  if (r.mod > r.ts + LEVEL_MS) fail(`${r.input}: the module takes ${f(r.mod)} ms warm against read.ts's ${f(r.ts)}`);
  const slack = r.mod <= 0.8 * r.ts ? 1.05 : 1;
  const firsts: [string, number][] = [["warmed", r.warmedFirst]];
  if (r.routed) firsts.push(["unwarmed", r.unwarmedFirst], ["reused", r.reusedFirst]);
  for (const [how, ms] of firsts) {
    if (ms > r.tsFirst * slack + LEVEL_MS) fail(`${r.input}: routed, but the module's ${how} first call takes ${f(ms)} ms against read.ts's ${f(r.tsFirst)}`);
    else if (ms > r.tsFirst) console.log(`     ${r.input}: routed on the tolerance (${how} first call ${f(ms)} against ${f(r.tsFirst)} ms, warm ${(r.ts / r.mod).toFixed(2)} times faster)`);
  }
}
const below = (gate: number): boolean => gate === 0 || rows.some((r) => r.mb * 1e6 < gate);
if (!rows.some((r) => r.routed) || !below(MODULE_MIN_CHARS)) fail("the unwarmed gate went untested (an input either side of MODULE_MIN_CHARS)");
if (!rows.some((r) => r.warmRouted) || !below(MODULE_WARM_MIN_CHARS)) fail("the warm gate went untested (an input either side of MODULE_WARM_MIN_CHARS)");
console.log(failures ? `${failures} failures` : `all cityjsonReadRoute checks pass (${rows.length} inputs timed, ${rows.filter((r) => r.warmRouted).length} routed warmed, ${rows.filter((r) => r.routed).length} unwarmed)`);
if (failures) process.exit(1);
