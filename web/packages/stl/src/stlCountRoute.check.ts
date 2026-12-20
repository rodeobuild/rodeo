// Times stlTriangleCount (write.ts) on made-up meshes of N triangles, its TypeScript (stlTriangleCountTs) against the
// module (stl.wasm operation 3, through stlTriangleCount's gate STL_COUNT_MIN_NUMBERS). Each size is timed two ways:
// - first call: a fresh process's first call with the module handed over and never run, the median of FIRSTS
//   processes a side, from a collected heap (`node --expose-gc`). The child is this package bundled by esbuild and run
//   by plain node;
// - warm: the best of three batches, each run for 20 ms, in this process.
// Every size the gate routes must win both ways, with no tolerance, or the check FAILs; sizes below it are reported
// only. A routed count that differs from the TypeScript's also FAILs.
// Two states, as the editor has them: "cold" (the module handed over and never run: the gate STL_COUNT_MIN_NUMBERS) and
// "editor" (the module warmed as formatWarm.ts warms it: warmModule hot, markWarm, warmHere; the gate
// STL_COUNT_WARM_MIN_NUMBERS). The warm columns are taken in the editor's state.
// Run from web/: node --expose-gc --import tsx packages/stl/src/stlCountRoute.check.ts </dev/null

import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Mesh3D } from "@rodeo.build/vwx/types";
import { WARM_HOT_MS, warmModule } from "@rodeo.build/format";
import { STL_COUNT_MIN_NUMBERS, STL_COUNT_WARM_MIN_NUMBERS, stlTriangleCount, stlTriangleCountTs } from "./write.ts";
import { wasm } from "./wasm.ts";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const MODULE_PATH = fileURLToPath(new URL("../stl.wasm", import.meta.url));
const FIRSTS = Number(process.env.ROUTE_FIRSTS ?? 3);
const SIZES = [30, 300, 600, 1000, 3000, 4000, 4500, 5000, 6000, 10000, 100000, 1000000];
if (!(globalThis as { gc?: () => void }).gc) throw new Error("run with node --expose-gc: a first call must start from a collected heap");

let failures = 0;
const fail = (what: string): void => {
  failures++;
  console.log(`FAIL ${what}`);
};

/** A made-up mesh of n triangles in 4 meshes: random corners, some degenerate ones, the rest unit-ish. */
let seed = 11;
const rnd = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
function meshesOf(n: number): Mesh3D[] {
  const out: Mesh3D[] = [];
  for (let m = 0; m < 4; m++) {
    const count = Math.floor(n / 4) + (m === 0 ? n % 4 : 0);
    const t = new Float32Array(count * 9);
    for (let k = 0; k < t.length; k++) t[k] = (rnd() - 0.5) * 2000;
    for (let k = 0; k < count; k += 7) for (let c = 0; c < 3; c++) t[k * 9 + 3 + c] = t[k * 9 + c];
    out.push({ triangles: t } as unknown as Mesh3D);
  }
  return out;
}

const warm = (fn: () => unknown): number => {
  let best = Infinity;
  for (let round = 0; round < 3; round++) {
    let calls = 0;
    const s = performance.now();
    do {
      fn();
      calls++;
    } while (performance.now() - s < 20);
    best = Math.min(best, (performance.now() - s) / calls);
  }
  return best;
};

// ---- the child: one first call in a fresh process, bundled --------------------------------------------------------------

const SCRATCH = mkdtempSync(join(tmpdir(), "stl-count-route-"));
const childSource = join(SCRATCH, "child.ts");
writeFileSync(
  childSource,
  `import { readFileSync } from "node:fs";
import { warmModule, WARM_HOT_MS } from ${JSON.stringify(join(HERE, "../../format/src/index.ts"))};
import { stlTriangleCount, stlTriangleCountTs } from ${JSON.stringify(join(HERE, "write.ts"))};
import { wasm } from ${JSON.stringify(join(HERE, "wasm.ts"))};
const [side, file, modulePath] = process.argv.slice(2);
const lists = JSON.parse(readFileSync(file, "utf8"));
const meshes = lists.map((l) => ({ triangles: new Float32Array(l) }));
if (side === "wasm") await wasm.use(readFileSync(modulePath));
if (side === "editor") {
  // the editor's state (formatWarm.ts): warmModule hot on a compiled copy, markWarm hot, warmHere
  const mod = await WebAssembly.compile(readFileSync(modulePath));
  await warmModule(mod, wasm.warmCalls(), WARM_HOT_MS);
  await wasm.use(mod);
  wasm.markWarm(mod, true);
  wasm.warmHere();
}
globalThis.gc();
const s = performance.now();
if (side === "ts") stlTriangleCountTs(meshes);
else stlTriangleCount(meshes);
console.log(String(performance.now() - s));
`,
);
const childJs = join(SCRATCH, "child.mjs");
// esbuild as web/ has it (vite's), named at run time: not a dependency of the package
const ESBUILD = "esbuild";
const { build } = (await import(ESBUILD)) as { build(o: object): Promise<unknown> };
await build({ entryPoints: [childSource], bundle: true, platform: "node", format: "esm", outfile: childJs, logLevel: "warning" });

const firstCall = (side: "ts" | "wasm" | "editor", dataFile: string): number => {
  const ms: number[] = [];
  for (let k = 0; k < FIRSTS; k++) {
    const out = execFileSync(process.execPath, ["--expose-gc", childJs, side, dataFile, MODULE_PATH], { encoding: "utf8" });
    ms.push(Number(out.trim()));
  }
  ms.sort((a, b) => a - b);
  return ms[Math.floor(ms.length / 2)]!;
};

// ---- the sizes ---------------------------------------------------------------------------------------------------------

// the parent is in the editor's state too: its warm columns are what a warmed editor gets
{
  const mod = await WebAssembly.compile(readFileSync(MODULE_PATH));
  await warmModule(mod, wasm.warmCalls(), WARM_HOT_MS);
  await wasm.use(mod);
  wasm.markWarm(mod, true);
  wasm.warmHere();
}
console.log(`gates: STL_COUNT_MIN_NUMBERS ${STL_COUNT_MIN_NUMBERS.toLocaleString("en")} corner numbers cold, STL_COUNT_WARM_MIN_NUMBERS ${STL_COUNT_WARM_MIN_NUMBERS.toLocaleString("en")} warmed; first calls the median of ${FIRSTS} fresh processes a side, warm the best of 3 batches (ms)`);
console.log("triangles  numbers  cold  first TS  first wasm  warmed  first editor  warm TS  warm editor");
for (const n of SIZES) {
  const meshes = meshesOf(n);
  const numbers = meshes.reduce((a, m) => a + m.triangles.length, 0);
  const routed = numbers >= STL_COUNT_MIN_NUMBERS;
  const routedWarm = numbers >= STL_COUNT_WARM_MIN_NUMBERS;
  const dataFile = join(SCRATCH, `lists-${n}.json`);
  writeFileSync(dataFile, JSON.stringify(meshes.map((m) => Array.from(m.triangles))));
  const ts = stlTriangleCountTs(meshes);
  const routedCount = stlTriangleCount(meshes);
  const moduleCount = wasm.strict(3, [meshes.map((m) => m.triangles)]);
  if (routedCount !== ts || moduleCount !== ts) fail(`${n} triangles: the counts differ (TypeScript ${ts}, routed ${routedCount}, module ${String(moduleCount)})`);
  const firstTs = firstCall("ts", dataFile);
  const firstWasm = firstCall("wasm", dataFile);
  const firstEditor = firstCall("editor", dataFile);
  const warmTs = warm(() => stlTriangleCountTs(meshes));
  const warmEditor = warm(() => stlTriangleCount(meshes));
  console.log(
    `${String(n).padStart(9)}  ${numbers.toLocaleString("en").padStart(7)}  ${(routed ? "yes" : "no").padStart(4)}  ${firstTs.toFixed(3).padStart(8)}  ${firstWasm.toFixed(3).padStart(10)}  ${(routedWarm ? "yes" : "no").padStart(6)}  ${firstEditor.toFixed(3).padStart(12)}  ${warmTs.toFixed(4).padStart(7)}  ${warmEditor.toFixed(4).padStart(11)}`,
  );
  if (routed) {
    if (!(firstWasm < firstTs)) fail(`${n} triangles is routed but its first call loses: ${firstWasm.toFixed(3)} ms against ${firstTs.toFixed(3)}`);
  }
  if (routedWarm) {
    if (!(firstEditor < firstTs)) fail(`${n} triangles is routed once warmed but its first call loses: ${firstEditor.toFixed(3)} ms against ${firstTs.toFixed(3)}`);
    if (!(warmEditor < warmTs)) fail(`${n} triangles is routed once warmed but its warm call loses: ${warmEditor.toFixed(4)} ms against ${warmTs.toFixed(4)}`);
  }
}

rmSync(SCRATCH, { recursive: true, force: true });
console.log(failures ? `${failures} FAILED` : "every routed size wins, first call and warm, and every count is the same");
process.exit(failures ? 1 : 0);
