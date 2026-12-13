// Times parseCityJson's route (index.ts: operation 2 in cityjson.wasm for every text, read.ts for none) on the public
// CityJSON samples and on made-up files of 1,000 to 40,000 buildings. Run from web/:
// node --expose-gc --import tsx packages/cityjson/src/cityjsonRoute.check.ts
//
// For each text: the answer of read.ts and of the module compared to the bit, then the first parse in a fresh Node process
// (best of three a side: read.ts's and the module's, each from a collected heap, the module from its compiled file), then
// warm time (best of five batches). Fails if the module is slower warm or on a first parse in a fresh process.

import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { differ } from "@rodeo.build/format";
import { cityjsonRouted, parseCityJsonWasm, ROUTE_MAX_CHARS, ROUTE_MIN_CHARS } from "./index.ts";
import { parseCityJson as parseCityJsonTs } from "./read.ts";
import { wasm } from "./wasm.ts";

const MODULE = await WebAssembly.compile(readFileSync(new URL("../cityjson.wasm", import.meta.url)));
const ROOT = process.env.CITYJSON_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/citygml");
const walk = (d: string): string[] => readdirSync(d).sort().flatMap((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : /\.(city\.)?jsonl?$/i.test(n) ? [join(d, n)] : []));

/** Made-up buildings in a grid, each a box of six faces with semantics and two attributes (cityjsonWasm.check.ts's big file). */
function madeUp(n: number): string {
  const verts: number[][] = [];
  const co: Record<string, unknown> = {};
  for (let i = 0; i < n; i++) {
    const x = (i % 100) * 12;
    const y = Math.floor(i / 100) * 12;
    const base = verts.length;
    for (const [dx, dy, dz] of [[0, 0, 0], [10, 0, 0], [10, 8, 0], [0, 8, 0], [0, 0, 6], [10, 0, 6], [10, 8, 6], [0, 8, 6]]) verts.push([x + dx, y + dy, dz + (i % 5)]);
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

const ms = (f: () => unknown): number => {
  const s = performance.now();
  f();
  return performance.now() - s;
};
// the first parse of a text in a fresh Node process, in ms: "ts" reads it with read.ts, "mod" with the module (compiled
// from its file, then one parse timed from a collected heap). The text comes in as a file (a pipe of 1 MB+ stalls).
const SRC = new URL(".", import.meta.url).pathname;
const SCRATCH = mkdtempSync(join(tmpdir(), "cityjson-route-"));
const FRESH = `
import { readFileSync } from "node:fs";
const [mode, dir, file] = process.argv.slice(1);
const text = readFileSync(file, "utf8");
const { parseCityJsonWasm } = await import(dir + "index.ts");
const { parseCityJson: parseCityJsonTs } = await import(dir + "read.ts");
const { wasm } = await import(dir + "wasm.ts");
if (mode === "mod") await wasm.use(readFileSync(dir + "../cityjson.wasm"));
globalThis.gc();
const s = performance.now();
if (mode === "mod") parseCityJsonWasm(text);
else parseCityJsonTs(text);
console.log(performance.now() - s);
`;
let scratchFile = 0;
function freshFirst(mode: "ts" | "mod", text: string): number {
  const file = join(SCRATCH, `text-${scratchFile++ % 2}.json`);
  writeFileSync(file, text);
  const r = spawnSync(process.execPath, ["--expose-gc", "--import", "tsx", "--input-type=module", "-e", FRESH, mode, SRC, file], { encoding: "utf8" });
  const ms1 = Number(r.stdout.trim());
  if (r.status !== 0 || !Number.isFinite(ms1)) throw new Error(`the fresh ${mode} parse failed: ${r.stderr.slice(0, 400)}`);
  return ms1;
}

// warm time per call: the best of five batches, each batch run long enough (at least 5 ms) that a text of a few hundred
// bytes isn't lost to the clock's 0.1 ms steps
const best = (f: () => unknown): number => {
  let n = 1;
  while (ms(() => { for (let i = 0; i < n; i++) f(); }) < 5) n *= 2;
  let b = Infinity;
  for (let k = 0; k < 5; k++) b = Math.min(b, ms(() => { for (let i = 0; i < n; i++) f(); }) / n);
  return b;
};

let failures = 0;
const fail = (what: string): void => {
  failures++;
  console.log(`FAIL ${what}`);
};

const texts: [string, string][] = [];
try {
  for (const f of walk(ROOT)) texts.push([f.slice(ROOT.length + 1), readFileSync(f, "utf8")]);
} catch {
  console.log(`(no public samples in ${ROOT})`);
}
for (const n of [700, 1000, 3000, 5000, 5300, 6000, 8000, 15000, 40000]) texts.push([`made-up ${n.toLocaleString("en")} buildings`, madeUp(n)]);

console.log(`best of 5, ms; gate: ${ROUTE_MIN_CHARS.toLocaleString("en")} to ${ROUTE_MAX_CHARS.toLocaleString("en")} characters to the module`);
console.log("| text | MB | read.ts first / warm | module first / warm | ratio warm | route |");
console.log("|---|---|---|---|---|---|");
let routed = 0;
await wasm.use(MODULE);
for (const [name, text] of texts) {
  {
    const d = differ(parseCityJsonWasm(text), parseCityJsonTs(text));
    if (d) fail(`${name}: the module's model differs: ${d}`);
  }
  // the first call, in a fresh process a side (the best of three): a process's first parse of a text is what the editor
  // pays, and an in-process first call of read.ts runs on JIT code warmed by the texts before it
  let tsFirst = Infinity;
  let modFirst = Infinity;
  for (let k = 0; k < 3; k++) {
    tsFirst = Math.min(tsFirst, freshFirst("ts", text));
    modFirst = Math.min(modFirst, freshFirst("mod", text));
  }
  const ts = best(() => parseCityJsonTs(text));
  const mod = best(() => parseCityJsonWasm(text));
  const route = cityjsonRouted(text);
  if (route) {
    routed++;
    if (mod >= ts) fail(`${name}: routed but the module is slower warm (${mod.toFixed(1)} against ${ts.toFixed(1)} ms)`);
    if (modFirst >= tsFirst) fail(`${name}: routed but the module is slower on a fresh instance's first call (${modFirst.toFixed(1)} against ${tsFirst.toFixed(1)} ms)`);
  }
  console.log(`| ${name} | ${(text.length / 1e6).toFixed(1)} | ${tsFirst.toFixed(1)} / ${ts.toFixed(1)} | ${modFirst.toFixed(1)} / ${mod.toFixed(1)} | ${(ts / mod).toFixed(2)} | ${route ? "module" : "read.ts"} |`);
}
if (routed !== texts.length) fail(`every text should route to the module (${routed} of ${texts.length} routed)`);
rmSync(SCRATCH, { recursive: true, force: true });
console.log(failures ? `${failures} failures` : `all cityjsonRoute checks pass (${texts.length} texts timed, ${routed} routed)`);
if (failures) process.exit(1);
