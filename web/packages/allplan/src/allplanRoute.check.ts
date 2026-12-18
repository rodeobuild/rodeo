// Checks the routing of parseAllplan (index.ts): its one call, the whole drawing in allplan.wasm (op 0), against read.ts, to the
// bit, and times it against read.ts in fresh processes. Run from web/ (the default run fits 120 s):
//   node --expose-gc --import tsx packages/allplan/src/allplanRoute.check.ts </dev/null
// Correctness: every drawing file of the public samples (ALLPLAN_SAMPLES, default ~/Desktop/openvwx-scratch/version-samples/allplan),
// each with its project's animation.cfg where it has one, and made-up drawings of 0, 1, 10, 100 and 1,000 prisms (2026 layout):
// the same model, or the same error. Timing (CITYGML_ROUTE_TIMING=1 style, ALLPLAN_ROUTE_TIMING=1 here): each input in its own child
// process, read.ts and the module, first parse then warm best of five, best of three. The child is this file run with
// ALLPLAN_ROUTE_CHILD set to "ts" or "rust" and ALLPLAN_ROUTE_INPUT to a made-up size ("made:<prisms>") or a sample's path.

import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { differ } from "@rodeo.build/format";
import * as T from "./read.ts";
import { readColourTable as colourTs } from "./allplanColours.ts";
import { parseAllplan } from "./index.ts";
import { madeDrawing as drawing } from "./warm.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const WASM = new URL("../allplan.wasm", import.meta.url);
const SAMPLES = process.env.ALLPLAN_SAMPLES ?? join(process.env.HOME ?? "", "Desktop/openvwx-scratch/version-samples/allplan");

// ---- child mode: one input, one module, first parse then warm --------------------------------------------------------
const colourOf = (file: string): ReturnType<typeof colourTs> | undefined => {
  const cfg = join(dirname(file), "animation.cfg");
  return existsSync(cfg) ? colourTs(new Uint8Array(readFileSync(cfg))) : undefined;
};
if (process.env.ALLPLAN_ROUTE_CHILD) {
  const input = process.env.ALLPLAN_ROUTE_INPUT ?? "";
  const bytes = input.startsWith("made:") ? drawing(Number(input.slice(5))) : new Uint8Array(readFileSync(input));
  const colours = input.startsWith("made:") ? undefined : colourOf(input);
  const mode = process.env.ALLPLAN_ROUTE_CHILD;
  if (mode !== "ts") await wasm.use(readFileSync(WASM));
  // "rustwarm": the module's warm-up (warm.ts, index.ts's warmWith) runs first, as the editor runs it while a picker is open
  if (mode === "rustwarm") wasm.warmHere();
  const once = (): unknown => (mode === "ts" ? T.parseAllplan(bytes, colours) : parseAllplan(bytes, colours));
  let first = 0;
  let outcome = "ok";
  try {
    const t0 = performance.now();
    once();
    first = performance.now() - t0;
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

// ---- parent mode: correctness, then the timing table -----------------------------------------------------------------
const bytesWasm = readFileSync(WASM);
await wasm.use(bytesWasm);
check(wasm.inUse(), `allplan.wasm starts (${bytesWasm.length.toLocaleString("en")} bytes)`);

function listNdw(dir: string, out: string[]): string[] {
  if (!existsSync(dir)) return out;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) listNdw(p, out);
    else if (/\.ndw$/i.test(e.name)) out.push(p);
  }
  return out;
}
const sampleFiles = listNdw(SAMPLES, []).sort();

const run = (f: () => unknown): unknown => {
  try {
    return { model: f() };
  } catch (e) {
    if (e instanceof WebAssembly.RuntimeError) return { trap: e.message };
    return { error: (e as Error).message };
  }
};
let compared = 0;
let models = 0;
let firstDiff = "";
const modelFiles: string[] = [];
function compare(bytes: Uint8Array, colours: ReturnType<typeof colourTs> | undefined, label: string): void {
  const ts = run(() => T.parseAllplan(bytes, colours));
  const routed = run(() => parseAllplan(bytes, colours));
  compared++;
  if ((ts as { model?: unknown }).model) {
    models++;
    modelFiles.push(label);
  }
  const d = differ(routed, ts);
  if (d && !firstDiff) firstDiff = `${label}: ${d}`;
}
const sizes = [0, 1, 10, 100, 1000];
for (const n of sizes) compare(drawing(n), undefined, `made-up ${n} prisms`);
for (const p of sampleFiles) compare(new Uint8Array(readFileSync(p)), colourOf(p), relative(SAMPLES, p));
check(!firstDiff, `read the same: ${sampleFiles.length} public drawing files and ${sizes.length} made-up drawings (${compared} comparisons, ${models} models)${firstDiff ? `\n     first difference, ${firstDiff}` : ""}`);

// ---- timing: fresh child processes, alternating, best of three -------------------------------------------------------
if (process.env.ALLPLAN_ROUTE_TIMING === "1") {
  const readable = sampleFiles.filter((p) => modelFiles.includes(relative(SAMPLES, p)));
  const bySize = readable.map((p) => ({ p, size: statSync(p).size })).sort((a, b) => b.size - a.size).slice(0, 2).map((x) => x.p);
  const inputs = [...[1, 10, 100, 1000, 30000].map((n) => `made:${n}`), ...bySize];
  const runChild = (mode: "ts" | "rust" | "rustwarm", input: string): { first: number; warm: number; outcome: string } =>
    JSON.parse(execFileSync(process.execPath, ["--expose-gc", "--import", "tsx", new URL(import.meta.url).pathname], {
      env: { ...process.env, ALLPLAN_ROUTE_CHILD: mode, ALLPLAN_ROUTE_INPUT: input },
      encoding: "utf8",
      stdio: ["ignore", "pipe", "inherit"],
      timeout: 60_000,
    }).trim().split("\n").pop()!);
  console.log("input                        | ts first | rust first | rust first, warmed | ts warm | rust warm  (ms, best of 3)");
  for (const input of inputs) {
    const label = input.startsWith("made:") ? `made-up ${input.slice(5)} prisms` : relative(SAMPLES, input);
    const best = { ts: { first: Infinity, warm: Infinity }, rust: { first: Infinity, warm: Infinity }, rustwarm: { first: Infinity, warm: Infinity } };
    for (let rep = 0; rep < 3; rep++)
      for (const mode of ["ts", "rust", "rustwarm"] as const) {
        const r = runChild(mode, input);
        best[mode].first = Math.min(best[mode].first, r.first);
        best[mode].warm = Math.min(best[mode].warm, r.warm);
      }
    console.log(`${label.padEnd(28)} | ${best.ts.first.toFixed(1).padStart(8)} | ${best.rust.first.toFixed(1).padStart(10)} | ${best.rustwarm.first.toFixed(1).padStart(14)} | ${best.ts.warm.toFixed(1).padStart(7)} | ${best.rust.warm.toFixed(1).padStart(8)}`);
  }
}

console.log(failures ? `${failures} failed` : "all allplan routing checks pass");
process.exit(failures ? 1 : 0);
