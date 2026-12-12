// Times parseCityJson's route (index.ts: operation 2 in cityjson.wasm for a text of ROUTE_MIN_CHARS to ROUTE_MAX_CHARS characters,
// read.ts past it) on the public CityJSON samples and on made-up files of 1,000 to 40,000 buildings, so the gate can be
// fitted and held. Run from web/: node --expose-gc --import tsx packages/cityjson/src/cityjsonRoute.check.ts
//
// For each text: read.ts (first call, then best of 5) and the module (a fresh instance's first call, from the module
// compiled once as the editor's slot renews it, then best of 5), each answer compared with read.ts's before it is timed
// and let go. Every first call starts from a collected heap (--expose-gc): a first call timed while an earlier answer
// was still held paid for collecting it (27.6 MB: 1,206 ms, against 730 from a collected heap). Fails if a routed text
// reads slower in the module, warm or on a fresh instance's first call.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ } from "@rodeo.build/format";
import { cityjsonRouted, parseCityJsonWasm, ROUTE_MAX_CHARS, ROUTE_MIN_CHARS } from "./index.ts";
import { parseCityJson as parseCityJsonTs } from "./read.ts";
import { wasm } from "./wasm.ts";

const MODULE = await WebAssembly.compile(readFileSync(new URL("../cityjson.wasm", import.meta.url)));
const gc = (globalThis as { gc?: () => void }).gc ?? (() => {
  throw new Error("run with node --expose-gc: a first call must start from a collected heap");
});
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
const best = (f: () => unknown): number => Math.min(ms(f), ms(f), ms(f), ms(f), ms(f));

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
  // the best of three first calls a side, each from a collected heap (the module's on a fresh instance)
  let tsFirst = Infinity;
  let modFirst = Infinity;
  for (let k = 0; k < 3; k++) {
    gc();
    tsFirst = Math.min(tsFirst, ms(() => parseCityJsonTs(text)));
    await wasm.use(MODULE);
    gc();
    modFirst = Math.min(modFirst, ms(() => parseCityJsonWasm(text)));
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
if (ROUTE_MAX_CHARS > 0 && (routed === 0 || routed === texts.length)) fail(`the texts should take both ways (${routed} of ${texts.length} routed)`);
console.log(failures ? `${failures} failures` : `all cityjsonRoute checks pass (${texts.length} texts timed, ${routed} routed)`);
if (failures) process.exit(1);
