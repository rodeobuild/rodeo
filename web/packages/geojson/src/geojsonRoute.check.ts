// Times readGeoJson with the file read in read.ts and routed to geojson.wasm (operation 2, the flat reading; the gates in
// index.ts's geojsonRouted), on every public GeoJSON sample and on made-up FeatureCollections either side of the gates.
// The routed call is timed three ways:
// - unwarmed: a fresh process's first call with the module handed over and never warmed, where the gate is
//   MODULE_MIN_CHARS; an input it routes must win (RUST.md rule 6: warm, and the first call against read.ts's, within 5%
//   where the module's warm win is 20% or more);
// - warmed: a fresh process's first call after the module's warm-up (wasm.warmHere, as the editor runs it while its
//   import picker is open, web/src/app/formatWarm.ts), where the gate is MODULE_WARM_MIN_CHARS; each input it routes
//   must win against read.ts's fresh first call, or be level to LEVEL_MS, and warm likewise;
// - reused: this process's first call on a fresh instance of a module compiled and run before (as the slot renews one),
//   from a collected heap, the best of FIRSTS; what the size gate routes must win so (or take the tolerance above).
// It also FAILs when a routed answer differs from read.ts's, and when an input either side of a gate is missing.
// Run from web/: node --expose-gc --import tsx packages/geojson/src/geojsonRoute.check.ts </dev/null
//
// Each first call is timed in its own fresh process, the median of FIRSTS processes a side: the child is this package
// bundled by esbuild and run by plain node (tsx wraps each closure in a helper, which skews small calls), or under tsx
// where esbuild cannot be loaded. The text comes in as a file and is read before the timing; gc() runs just before the
// call. Warm: the best of three batches, each repeating the call until it has run for 20 ms.

import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { differ } from "@rodeo.build/format";
import { geojsonRouted, MODULE_MIN_CHARS, MODULE_WARM_MIN_CHARS, readGeoJson } from "./index.ts";
import { readGeoJson as readGeoJsonTs } from "./read.ts";
import { wasm } from "./wasm.ts";

const ROOT = process.env.GEOJSON_ROUTE_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/geojson");
const MODULE_PATH = fileURLToPath(new URL("../geojson.wasm", import.meta.url));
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

const SCRATCH = mkdtempSync(join(tmpdir(), "geojson-route-"));
const HERE = fileURLToPath(new URL(".", import.meta.url));
const CHILD = `
import { readFileSync } from "node:fs";
import { readGeoJson, readGeoJsonFlat, geojsonRouted, wasm } from ${JSON.stringify(join(HERE, "index.ts"))};
import { readGeoJson as readGeoJsonTs } from ${JSON.stringify(join(HERE, "read.ts"))};
const [side, file, modulePath] = process.argv.slice(2);
const text = readFileSync(file, "utf8");
if (side !== "ts") await wasm.use(readFileSync(modulePath));
if (side === "warmed") wasm.warmHere();
const routed = side !== "ts" && geojsonRouted(text);
globalThis.gc();
const s = performance.now();
if (side === "ts") readGeoJsonTs(text, "route");
else readGeoJson(text, "route");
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

/** A made-up FeatureCollection of `n` features: points, lines of 8 positions and polygons of 12, in turn or one kind, with six attributes. */
function madeUp(n: number, kind: "mixed" | "points" | "polygons"): string {
  let seed = 7;
  const r = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
  const features: unknown[] = [];
  for (let i = 0; i < n; i++) {
    const properties = { id: i, name: `Feature ${i}`, area: Math.round(r() * 1e6) / 100, ok: i % 3 === 0, kind: ["road", "house", "park"][i % 3], note: i % 7 ? null : "x" };
    const k = kind === "mixed" ? i % 3 : kind === "points" ? 0 : 2;
    const x0 = r() * 10 - 5;
    const y0 = 50 + r() * 2;
    let geometry: unknown;
    if (k === 0) geometry = { type: "Point", coordinates: [x0, y0] };
    else if (k === 1) geometry = { type: "LineString", coordinates: Array.from({ length: 8 }, (_, j) => [x0 + j * 0.001 + r() * 1e-4, y0 + r() * 1e-3]) };
    else {
      const ring = Array.from({ length: 12 }, (_, j) => [x0 + 0.001 * Math.cos((Math.PI * j) / 6), y0 + 0.001 * Math.sin((Math.PI * j) / 6)]);
      ring.push(ring[0]!);
      geometry = { type: "Polygon", coordinates: [ring] };
    }
    features.push({ type: "Feature", properties, geometry });
  }
  return JSON.stringify({ type: "FeatureCollection", features });
}

const inputs: [string, string][] = [];
const walk = (d: string): string[] => readdirSync(d).sort().flatMap((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : /\.(geojson|json)$/i.test(n) ? [join(d, n)] : []));
try {
  for (const f of walk(ROOT)) inputs.push([f.slice(ROOT.length + 1), readFileSync(f, "utf8")]);
} catch {
  console.log(`(no public samples in ${ROOT})`);
}
for (const n of [1, 3, 5, 10, 30, 100, 300, 1000, 1200, 1500, 3000, 10_000, 100_000]) inputs.push([`made-up ${n.toLocaleString("en")} features`, madeUp(n, "mixed")]);
for (const n of [1, 10, 1000, 2400, 2700, 3000, 10_000]) inputs.push([`made-up ${n.toLocaleString("en")} points`, madeUp(n, "points")]);
for (const n of [1, 10, 700, 800, 1000, 3000]) inputs.push([`made-up ${n.toLocaleString("en")} polygons`, madeUp(n, "polygons")]);

// ---- timing ------------------------------------------------------------------------------------------------------

interface Row {
  input: string;
  kb: number;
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
    expected = readGeoJsonTs(text, "route");
  } catch {
    continue; // a file read.ts refuses has no time to compare
  }
  {
    await wasm.use(MODULE);
    wasm.warmHere();
    const d = differ(readGeoJson(text, "route"), expected);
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
    readGeoJson(text, "route");
    reusedFirst = Math.min(reusedFirst, performance.now() - s);
  }
  await wasm.use(MODULE);
  wasm.warmHere();
  if (geojsonRouted(text) !== warmed.routed) fail(`${input}: routed here and in the child differ`);
  const mod = warm(() => readGeoJson(text, "route"));
  await wasm.use(null);
  const ts = warm(() => readGeoJsonTs(text, "route"));
  rows.push({ input, kb: text.length / 1024, tsFirst, ts, unwarmedFirst: unwarmed.ms, warmedFirst: warmed.ms, reusedFirst, mod, routed: unwarmed.routed, warmRouted: warmed.routed });
}
rmSync(SCRATCH, { recursive: true, force: true });

const f = (x: number): string => x.toFixed(3);
console.log(`gates: ${MODULE_MIN_CHARS.toLocaleString("en")} characters unwarmed, ${MODULE_WARM_MIN_CHARS.toLocaleString("en")} warmed; first calls the median of ${FIRSTS} fresh processes (${childArgs.length === 1 ? "esbuild bundle, plain node" : "tsx"})`);
console.log("| input | KB | read.ts first / warm (ms) | routed first: unwarmed / warmed / reused (ms) | routed warm | route: unwarmed / warmed |");
console.log("|---|---|---|---|---|---|");
for (const r of rows) console.log(`| ${r.input} | ${r.kb.toFixed(1)} | ${f(r.tsFirst)} / ${f(r.ts)} | ${f(r.unwarmedFirst)} / ${f(r.warmedFirst)} / ${f(r.reusedFirst)} | ${f(r.mod)} | ${r.routed ? "module" : "read.ts"} / ${r.warmRouted ? "module" : "read.ts"} |`);
for (const r of rows) {
  if (r.routed && !r.warmRouted) fail(`${r.input}: routed unwarmed but not warmed`);
  if (!r.warmRouted) continue;
  // warmed: what the warm gate routes wins or is level, on its first call and warm
  if (r.mod > r.ts + LEVEL_MS) fail(`${r.input}: the module takes ${f(r.mod)} ms warm against read.ts's ${f(r.ts)}`);
  if (r.warmedFirst > r.tsFirst + LEVEL_MS) fail(`${r.input}: warmed, the module's first call takes ${f(r.warmedFirst)} ms against read.ts's ${f(r.tsFirst)}`);
  else if (r.warmedFirst > r.tsFirst || r.mod > r.ts) console.log(`     ${r.input}: level within ${LEVEL_MS} ms (warmed first ${f(r.warmedFirst)} against ${f(r.tsFirst)}, warm ${f(r.mod)} against ${f(r.ts)})`);
  if (!r.routed) continue;
  // unwarmed and reused: what the size gate routes wins (RUST.md rule 6's tolerance where the warm win is 20% or more)
  if (r.mod > r.ts) fail(`${r.input}: routed, but the module takes ${f(r.mod)} ms warm against read.ts's ${f(r.ts)}`);
  const slack = r.mod <= 0.8 * r.ts ? 1.05 : 1;
  for (const [how, ms] of [["unwarmed", r.unwarmedFirst], ["reused", r.reusedFirst]] as const) {
    if (ms > r.tsFirst * slack) fail(`${r.input}: routed, but the module's ${how} first call takes ${f(ms)} ms against read.ts's ${f(r.tsFirst)}`);
    else if (ms > r.tsFirst) console.log(`     ${r.input}: routed on the tolerance (${how} first call ${f(ms)} against ${f(r.tsFirst)} ms, warm ${(r.ts / r.mod).toFixed(2)} times faster)`);
  }
}
if (!rows.some((r) => r.routed) || !rows.some((r) => !r.routed)) fail("the unwarmed gate went untested (an input either side of MODULE_MIN_CHARS)");
if (!rows.some((r) => r.warmRouted && !r.routed) || !rows.some((r) => !r.warmRouted)) fail("the warm gate went untested (an input either side of MODULE_WARM_MIN_CHARS)");
console.log(failures ? `${failures} failures` : `all geojsonRoute checks pass (${rows.length} inputs timed, ${rows.filter((r) => r.warmRouted).length} routed warmed, ${rows.filter((r) => r.routed).length} unwarmed)`);
if (failures) process.exit(1);
