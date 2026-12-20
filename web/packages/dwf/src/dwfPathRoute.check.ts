// Times parsePathData (dwfXps.ts) with its path data routed to dwf.wasm (operation 3, the flat answer rebuilt by
// dwfFlat.ts's pathDataOfFlat) against its TypeScript, at sizes either side of WASM_MIN_PATH_CHARS. A made-up path of N
// commands (L, C, H, V, A, Z and M, with numbers that need their full text), each size timed two ways:
// - first call: a fresh process's first call, the module handed over and never run (the lazy compile of its functions
//   and the instance's memory are in it), the median of FIRSTS processes a side, from a collected heap (gc() just before
//   the call, `node --expose-gc`). The child is this package bundled by esbuild and run by plain node;
// - warm: the best of three batches of the call, each run for 20 ms, in this process.
// Every size at or above WASM_MIN_PATH_CHARS must win both ways, with no tolerance, or the check FAILs; sizes below it
// are reported and not gated (they are TypeScript's). A routed answer that differs from the TypeScript's also FAILs.
// Run from web/: node --expose-gc --import tsx packages/dwf/src/dwfPathRoute.check.ts </dev/null

import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { differ } from "@rodeo.build/format";
import { parsePathData, parsePathDataTs, WASM_MIN_PATH_CHARS } from "./dwfXps.ts";
import { pathDataOfFlat, type FlatPathData } from "./dwfFlat.ts";
import { wasm } from "./wasm.ts";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const MODULE_PATH = fileURLToPath(new URL("../dwf.wasm", import.meta.url));
const FIRSTS = Number(process.env.ROUTE_FIRSTS ?? 3);
const SIZES = [50, 200, 400, 500, 600, 700, 1000, 3000, 10000];
if (!(globalThis as { gc?: () => void }).gc) throw new Error("run with node --expose-gc: a first call must start from a collected heap");

let failures = 0;
const fail = (what: string): void => {
  failures++;
  console.log(`FAIL ${what}`);
};

// the made-up path: the same mix as the check's and bench's (40% L, 30% C, the rest H, V, A and a Z with a new M)
let seed = 7;
const rnd = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
const f = (v: number): string => (Math.round(v * 1000) / 1000).toString();
function pathOf(n: number): string {
  const parts: string[] = [];
  let x = 100;
  let y = 100;
  parts.push(`M ${f(x)},${f(y)}`);
  for (let i = 0; i < n; i++) {
    const r = rnd();
    if (r < 0.4) {
      x += rnd() * 40 - 20;
      y += rnd() * 40 - 20;
      parts.push(`L ${f(x)},${f(y)}`);
    } else if (r < 0.7) {
      const a = x + rnd() * 30;
      const b = y + rnd() * 30;
      x += rnd() * 40 - 20;
      y += rnd() * 40 - 20;
      parts.push(`C ${f(a)},${f(b)} ${f(x - 5)},${f(y - 5)} ${f(x)},${f(y)}`);
    } else if (r < 0.8) {
      x += rnd() * 40;
      parts.push(`H ${f(x)}`);
    } else if (r < 0.9) {
      y += rnd() * 40;
      parts.push(`v ${f(y - 100)}`);
    } else if (r < 0.95) {
      x += 10;
      y += 10;
      parts.push(`A 20 20 0 0 1 ${f(x)} ${f(y)}`);
    } else {
      parts.push("Z");
      parts.push(`M ${f(x + 3)},${f(y + 3)}`);
    }
  }
  parts.push("Z");
  return parts.join(" ");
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

// ---- the child: one first call in a fresh process, bundled -------------------------------------------------------------

const SCRATCH = mkdtempSync(join(tmpdir(), "dwf-path-route-"));
const childSource = join(SCRATCH, "child.ts");
writeFileSync(
  childSource,
  `import { readFileSync } from "node:fs";
import { parsePathDataTs } from ${JSON.stringify(join(HERE, "dwfXps.ts"))};
import { pathDataOfFlat, type FlatPathData } from ${JSON.stringify(join(HERE, "dwfFlat.ts"))};
import { wasm } from ${JSON.stringify(join(HERE, "wasm.ts"))};
const [side, file, modulePath] = process.argv.slice(2);
const data = readFileSync(file, "utf8");
if (side === "wasm") await wasm.use(readFileSync(modulePath));
globalThis.gc();
const s = performance.now();
if (side === "ts") parsePathDataTs(data);
else pathDataOfFlat(wasm.strict(3, [data]) as FlatPathData);
console.log(String(performance.now() - s));
`,
);
const childJs = join(SCRATCH, "child.mjs");
// esbuild as web/ has it (vite's), named at run time: not a dependency of the package
const ESBUILD = "esbuild";
const { build } = (await import(ESBUILD)) as { build(o: object): Promise<unknown> };
await build({ entryPoints: [childSource], bundle: true, platform: "node", format: "esm", outfile: childJs, logLevel: "warning" });

const firstCall = (side: "ts" | "wasm", dataFile: string): number => {
  const ms: number[] = [];
  for (let k = 0; k < FIRSTS; k++) {
    const out = execFileSync(process.execPath, ["--expose-gc", childJs, side, dataFile, MODULE_PATH], { encoding: "utf8" });
    ms.push(Number(out.trim()));
  }
  ms.sort((a, b) => a - b);
  return ms[Math.floor(ms.length / 2)]!;
};

// ---- the sizes --------------------------------------------------------------------------------------------------------

await wasm.use(readFileSync(MODULE_PATH));
console.log(`gate: WASM_MIN_PATH_CHARS ${WASM_MIN_PATH_CHARS.toLocaleString("en")} characters; first calls the median of ${FIRSTS} fresh processes a side, warm the best of 3 batches (ms)`);
console.log("commands  characters  routed  first TS  first wasm  warm TS  warm wasm");
for (const n of SIZES) {
  const data = pathOf(n);
  const dataFile = join(SCRATCH, `path-${n}.txt`);
  writeFileSync(dataFile, data);
  const routed = data.length >= WASM_MIN_PATH_CHARS;
  const ts = parsePathDataTs(data);
  const viaRoute = parsePathData(data);
  const wasmAnswer = pathDataOfFlat(wasm.strict(3, [data]) as FlatPathData);
  if (differ(viaRoute, ts)) fail(`${n} commands: parsePathData gives a different answer from parsePathDataTs (${differ(viaRoute, ts)})`);
  if (differ(wasmAnswer, ts)) fail(`${n} commands: operation 3 gives a different answer from parsePathDataTs (${differ(wasmAnswer, ts)})`);
  const firstTs = firstCall("ts", dataFile);
  const firstWasm = firstCall("wasm", dataFile);
  const warmTs = warm(() => parsePathDataTs(data));
  const warmWasm = warm(() => pathDataOfFlat(wasm.strict(3, [data]) as FlatPathData));
  console.log(
    `${String(n).padStart(8)}  ${data.length.toLocaleString("en").padStart(10)}  ${(routed ? "yes" : "no").padStart(6)}  ${firstTs.toFixed(2).padStart(8)}  ${firstWasm.toFixed(2).padStart(10)}  ${warmTs.toFixed(3).padStart(7)}  ${warmWasm.toFixed(3).padStart(9)}`,
  );
  if (routed) {
    if (!(firstWasm < firstTs)) fail(`${n} commands (${data.length} characters) is routed but its first call loses: ${firstWasm.toFixed(2)} ms against ${firstTs.toFixed(2)}`);
    if (!(warmWasm < warmTs)) fail(`${n} commands (${data.length} characters) is routed but its warm call loses: ${warmWasm.toFixed(3)} ms against ${warmTs.toFixed(3)}`);
  }
}

rmSync(SCRATCH, { recursive: true, force: true });
console.log(failures ? `${failures} FAILED` : "all routed sizes win, first call and warm, and every answer is the same");
process.exit(failures ? 1 : 0);
