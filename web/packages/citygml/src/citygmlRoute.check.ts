// Checks the routing of parseCityGml (index.ts): its one call, the whole file in citygml.wasm (op 0), against read.ts, to the
// bit, and times it against read.ts's first call and warm call in fresh processes. Run from web/ (the default run fits 120 s):
//   node --expose-gc --import tsx packages/citygml/src/citygmlRoute.check.ts </dev/null
// Correctness: every public sample (CITYGML_SAMPLES, default ~/Desktop/openvwx-scratch/version-samples/citygml) and
// made-up CityGML 2.0 files of 0, 1, 10, 100, 1,000 and 5,000 buildings, read both ways; the same model, or the same error.
// Timing (CITYGML_ROUTE_TIMING=1 adds the table; each sample is timed in its own child process, fresh): the first parse
// of the text and the warm best of five, by read.ts and by the module, the child's module started and not timed.
// The child mode is the same file run with CITYGML_ROUTE_CHILD set to "ts" or "rust" and CITYGML_ROUTE_INPUT to a sample's
// path or to "made:<buildings>".

import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join, relative } from "node:path";
import { differ, type MeshModel } from "@rodeo.build/format";
import { parseCityGml as parseCityGmlTs } from "./read.ts";
import { parseCityGml } from "./index.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const WASM = new URL("../citygml.wasm", import.meta.url);
const samples = process.env.CITYGML_SAMPLES ?? join(homedir(), "Desktop", "openvwx-scratch", "version-samples", "citygml");

/** A made-up CityGML 2.0 file: n buildings, each a box of six polygons in a LOD2 solid, with a name and a function. */
function madeUp(n: number): string {
  const members: string[] = [];
  for (let i = 0; i < n; i++) {
    const x = 458000 + (i % 40) * 14;
    const y = 5438000 + Math.floor(i / 40) * 12;
    const p = [[x, y, 0], [x + 10, y, 0], [x + 10, y + 8, 0], [x, y + 8, 0], [x, y, 6], [x + 10, y, 6], [x + 10, y + 8, 6], [x, y + 8, 6]];
    const faces = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]];
    const polys = faces.map((f) => {
      const ring = [...f, f[0]].map((k) => p[k].join(" ")).join(" ");
      return `<gml:surfaceMember><gml:Polygon><gml:exterior><gml:LinearRing><gml:posList>${ring}</gml:posList></gml:LinearRing></gml:exterior></gml:Polygon></gml:surfaceMember>`;
    }).join("");
    members.push(`<cityObjectMember><bldg:Building gml:id="B${i}"><gml:name>House ${i}</gml:name><bldg:function>1000</bldg:function><bldg:measuredHeight uom="#m">6.0</bldg:measuredHeight><bldg:lod2Solid><gml:Solid><gml:exterior><gml:CompositeSurface>${polys}</gml:CompositeSurface></gml:exterior></gml:Solid></bldg:lod2Solid></bldg:Building></cityObjectMember>`);
  }
  return `<?xml version="1.0" encoding="UTF-8"?>\n<CityModel xmlns="http://www.opengis.net/citygml/2.0" xmlns:bldg="http://www.opengis.net/citygml/building/2.0" xmlns:gml="http://www.opengis.net/gml">${members.join("\n")}</CityModel>`;
}

// ---- child mode: one input, one module, first call then warm --------------------------------------------------------
if (process.env.CITYGML_ROUTE_CHILD) {
  const input = process.env.CITYGML_ROUTE_INPUT ?? "";
  const text = input.startsWith("made:") ? madeUp(Number(input.slice(5))) : new TextDecoder().decode(readFileSync(input));
  if (process.env.CITYGML_ROUTE_CHILD === "rust") await wasm.use(readFileSync(WASM));
  const once = (): unknown => (process.env.CITYGML_ROUTE_CHILD === "rust" ? parseCityGml(text) : parseCityGmlTs(text));
  let first = 0;
  let outcome = "";
  try {
    const t0 = performance.now();
    once();
    first = performance.now() - t0;
    outcome = "ok";
  } catch (e) {
    outcome = (e as Error).message;
  }
  let warm = Infinity;
  for (let i = 0; i < 5 && outcome === "ok"; i++) {
    const t0 = performance.now();
    once();
    warm = Math.min(warm, performance.now() - t0);
  }
  console.log(JSON.stringify({ first, warm, outcome }));
  process.exit(0);
}

// ---- parent mode: correctness, then the timing table ------------------------------------------------------------------
const bytes = readFileSync(WASM);
await wasm.use(bytes);
check(wasm.inUse(), `citygml.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

function both(text: string): { ts: unknown; routed: unknown } {
  const run = (f: () => unknown): unknown => {
    try {
      return { model: f() };
    } catch (e) {
      if (e instanceof WebAssembly.RuntimeError) return { trap: e.message };
      return { error: (e as Error).message };
    }
  };
  return { ts: run(() => parseCityGmlTs(text)), routed: run(() => parseCityGml(text)) };
}

let compared = 0;
let firstDiff = "";
let models = 0;
let parts = 0;
function compare(text: string, label: string): void {
  const { ts, routed } = both(text);
  compared++;
  if ((ts as { model?: MeshModel }).model) models++;
  parts += (ts as { model?: MeshModel }).model?.parts.length ?? 0;
  const d = differ(routed, ts);
  if (d && !firstDiff) firstDiff = `${label}: ${d}`;
}

const sizes = [0, 1, 10, 100, 1000, 5000];
for (const n of sizes) compare(madeUp(n), `made-up ${n} buildings`);

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}
let sampleFiles: string[] = [];
try {
  sampleFiles = walk(samples).sort();
} catch (e) {
  check(false, `the samples folder ${samples} could not be walked: ${(e as Error).message}`);
}
for (const file of sampleFiles) compare(new TextDecoder().decode(readFileSync(file)), relative(samples, file));
check(!firstDiff, `read the same: ${sampleFiles.length} public samples and ${sizes.length} made-up files (${compared} comparisons, ${models} models, ${parts} parts)${firstDiff ? `\n     first difference, ${firstDiff}` : ""}`);

// ---- timing: fresh child processes, read.ts and the module, alternating, best of three --------------------------------
if (process.env.CITYGML_ROUTE_TIMING === "1") {
  const inputs = [...sizes.filter((n) => n > 0).map((n) => `made:${n}`), ...sampleFiles.filter((f) => /\.(gml|xml)$/i.test(f) && statSync(f).size > 50_000)];
  const runChild = (mode: "ts" | "rust", input: string): { first: number; warm: number; outcome: string } =>
    JSON.parse(execFileSync(process.execPath, ["--expose-gc", "--import", "tsx", new URL(import.meta.url).pathname], {
      env: { ...process.env, CITYGML_ROUTE_CHILD: mode, CITYGML_ROUTE_INPUT: input },
      encoding: "utf8",
      stdio: ["ignore", "pipe", "inherit"],
      timeout: 60_000,
    }).trim().split("\n").pop()!);
  console.log("input                        | ts first | rust first | ts warm | rust warm  (ms, best of 3)");
  for (const input of inputs) {
    const label = input.startsWith("made:") ? `made-up ${input.slice(5)} buildings` : relative(samples, input);
    const best = { ts: { first: Infinity, warm: Infinity }, rust: { first: Infinity, warm: Infinity } };
    for (let rep = 0; rep < 3; rep++)
      for (const mode of ["ts", "rust"] as const) {
        const r = runChild(mode, input);
        best[mode].first = Math.min(best[mode].first, r.first);
        best[mode].warm = Math.min(best[mode].warm, r.warm);
      }
    console.log(`${label.padEnd(28)} | ${best.ts.first.toFixed(1).padStart(8)} | ${best.rust.first.toFixed(1).padStart(10)} | ${best.ts.warm.toFixed(1).padStart(7)} | ${best.rust.warm.toFixed(1).padStart(8)}`);
  }
}

console.log(failures ? `${failures} failed` : "all citygml routing checks pass");
process.exit(failures ? 1 : 0);
