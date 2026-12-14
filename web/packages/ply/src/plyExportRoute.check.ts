// Times the PLY writer's two paths, exportPly's TypeScript and ply.wasm's operation 2 (the model sent flat, plyFlat), as
// text and as binary, on made-up models of 1 to 333,334 triangles in pieces of 1 triangle to one piece, and checks that the
// gate (moduleWritesPly) never sends a model to the module that the module writes slower, in each of the states the gate
// tells apart (RUST.md rule 6), with no tolerance:
// - unwarmed: a fresh process's first call, the module handed over and never run (its first call compiles its code);
//   held to moduleWritesPly(…, false, false);
// - compiled: a fresh process's first call after the module's warm-up ran once here (warmHere): its code compiled, as
//   after any earlier export; held to the warm gate (moduleWritesPly(…, true, false));
// - reused: a fresh process's first call on a fresh instance of a module compiled and run on the model before (as the
//   slot renews one past 64 MB); held to the warm gate too;
// - warmed: a fresh process's first call after the editor's warming (web/src/app/formatWarm.ts): the warm-up calls run
//   over and over for WARM_HOT_MS on another instance (format's warmModule, which the editor runs on a worker), then
//   markWarm(module, true) and warmHere; held to the hot gate.
// Each routed state's first call must beat the TypeScript's fresh first call, and the module's warm call the
// TypeScript's warm call. The bytes are compared to the bit first, the module's and exportPly's (the routed export) in
// every state. Run from web/:
//   node --expose-gc --import tsx packages/ply/src/plyExportRoute.check.ts
// (PLY_ROUTE_ONLY=text times only the cases whose names hold it).
//
// Each first call is timed in its own fresh process, the median of FIRSTS processes a side: the child (below), bundled by
// esbuild and run by plain node, or under tsx where esbuild cannot be loaded. The model is made before the timing; gc()
// runs just before the call. Warm: 400 ms of calls first (so V8 has optimised both sides), then the best of 8 batches of
// at least 2 ms.

import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { differ, warmModule, type Model3D } from "@rodeo.build/format";
import { madeUpPly, type PlySpec } from "./plyMadeUp.check.ts";
import { wasm } from "./wasm.ts";
import { exportPly, MODULE_ASCII_MIN_NUMBERS, MODULE_ASCII_NUMBERS_PER_PIECE, MODULE_ASCII_WARM_MIN_NUMBERS, MODULE_BINARY_MIN_NUMBERS, MODULE_BINARY_WARM_MIN_NUMBERS, moduleWritesPly, plyFlat, type PlyVersion } from "./write.ts";

const MODULE_PATH = fileURLToPath(new URL("../ply.wasm", import.meta.url));
// compiled once, for the warm timings and the comparisons
const MODULE = await WebAssembly.compile(readFileSync(MODULE_PATH));
/** First calls: this many fresh processes a side, the median kept. */
const FIRSTS = Number(process.env.ROUTE_FIRSTS ?? 3);
const ONLY = process.env.PLY_ROUTE_ONLY;

let failures = 0;
const fail = (what: string): void => {
  failures++;
  console.log(`FAIL ${what}`);
};
const ms = (f: () => unknown): number => {
  const s = performance.now();
  f();
  return performance.now() - s;
};
/** Warm: 400 ms of calls first (so V8 has optimised the code), then the best of 8 batches, per call. */
const best = (f: () => unknown): number => {
  const end = performance.now() + 400;
  let calls = 0;
  while (performance.now() < end || calls < 3) {
    f();
    calls++;
  }
  let k = 1;
  while (ms(() => { for (let i = 0; i < k; i++) f(); }) < 2) k *= 2;
  let low = Infinity;
  for (let i = 0; i < 8; i++) low = Math.min(low, ms(() => { for (let j = 0; j < k; j++) f(); }) / k);
  return low;
};

const piecesOf = (m: Model3D) => m.layers.flatMap((layer) => layer.objects.flatMap((obj) => obj.pieces));
/** The module's path as exportPly takes it once the gate says so: the flat model, operation 2. */
const moduleWrite = (m: Model3D, version: PlyVersion): Uint8Array => wasm.strict(2, [...plyFlat(piecesOf(m)), version]) as Uint8Array;

// ---- the child: one first call, in a fresh process ---------------------------------------------------------------

const SCRATCH = mkdtempSync(join(tmpdir(), "ply-route-"));
const HERE = fileURLToPath(new URL(".", import.meta.url));
const CHILD = `
import { readFileSync } from "node:fs";
import { warmModule } from "@rodeo.build/format";
import { madeUpPly } from ${JSON.stringify(join(HERE, "plyMadeUp.check.ts"))};
import { wasm } from ${JSON.stringify(join(HERE, "wasm.ts"))};
import { exportPly, plyFlat } from ${JSON.stringify(join(HERE, "write.ts"))};
const [side, spec, version, modulePath] = process.argv.slice(2);
const model = madeUpPly(JSON.parse(spec));
const pieces = model.layers.flatMap((layer) => layer.objects.flatMap((obj) => obj.pieces));
const write = () => wasm.strict(2, [...plyFlat(pieces), version]);
if (side !== "ts") {
  const module = await WebAssembly.compile(readFileSync(modulePath));
  await wasm.use(module);
  if (side === "compiled") wasm.warmHere();
  if (side === "warmed") {
    await warmModule(module, wasm.warmCalls());
    wasm.markWarm(module, true);
    await new Promise((r) => setTimeout(r, 0));
    wasm.warmHere();
  }
  if (side === "reused") {
    write();
    await wasm.use(module);
  }
}
globalThis.gc();
const s = performance.now();
if (side === "ts") exportPly(model, version);
else write();
console.log(JSON.stringify({ ms: performance.now() - s }));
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

type Side = "ts" | "unwarmed" | "compiled" | "reused" | "warmed";

/** The median of FIRSTS first calls, each in a fresh process. */
function freshFirst(side: Side, spec: PlySpec, version: PlyVersion): number {
  const times: number[] = [];
  for (let k = 0; k < FIRSTS; k++) {
    const out = execFileSync(process.execPath, ["--expose-gc", ...childArgs, side, JSON.stringify(spec), version, MODULE_PATH], { encoding: "utf8", maxBuffer: 1 << 20 });
    times.push((JSON.parse(out.trim().split("\n").pop()!) as { ms: number }).ms);
  }
  times.sort((a, b) => a - b);
  return times[Math.floor(times.length / 2)]!;
}

interface Row {
  name: string;
  numbers: number;
  pieces: number;
  tsFirst: number;
  ts: number;
  first: Record<Exclude<Side, "ts">, number>;
  mod: number;
  routed: { unwarmed: boolean; warm: boolean; hot: boolean };
}
const rows: Row[] = [];

/** The two writers on one model in one form: compared, then timed (each first call in fresh processes, then warm). */
async function time(spec: PlySpec, version: PlyVersion): Promise<void> {
  const name = `${version} ${spec.tris.toLocaleString("en")} triangles, ${spec.per === 0 ? "one piece" : `pieces of ${spec.per}`}, ${spec.pos}`;
  if (ONLY && !name.includes(ONLY)) return;
  const model = madeUpPly(spec);
  const pieces = piecesOf(model);
  const numbers = pieces.reduce((n, p) => n + p.triangles.length, 0);
  await wasm.use(null);
  const expected = exportPly(model, version);
  await wasm.use(MODULE);
  const d = differ(moduleWrite(model, version), expected);
  if (d) fail(`${name}: the module's bytes differ from the TypeScript's (${d})`);
  // exportPly, the routed export, in each state the gate tells apart (each on a module compiled for it)
  for (const [how, set] of [["unwarmed", async () => {}], ["warm", async () => wasm.warmHere()], ["hot", async (m: WebAssembly.Module) => { await warmModule(m, wasm.warmCalls(), 1); wasm.markWarm(m, true); }]] as const) {
    const m = await WebAssembly.compile(readFileSync(MODULE_PATH));
    await wasm.use(m);
    await set(m);
    const e = differ(exportPly(model, version), expected);
    if (e) fail(`${name}: exportPly (${how}) differs from the TypeScript (${e})`);
  }
  const tsFirst = freshFirst("ts", spec, version);
  const first = { unwarmed: freshFirst("unwarmed", spec, version), compiled: freshFirst("compiled", spec, version), reused: freshFirst("reused", spec, version), warmed: freshFirst("warmed", spec, version) };
  await wasm.use(null);
  const ts = best(() => exportPly(model, version));
  await wasm.use(MODULE);
  const mod = best(() => moduleWrite(model, version));
  const ascii = version === "ascii";
  rows.push({ name, numbers, pieces: pieces.length, tsFirst, ts, first, mod, routed: { unwarmed: moduleWritesPly(numbers, pieces.length, ascii, false, false), warm: moduleWritesPly(numbers, pieces.length, ascii, true, false), hot: moduleWritesPly(numbers, pieces.length, ascii, true, true) } });
}

// either side of each floor: one, two and three triangles, pieces of 1, 2 and 4 triangles, 10,000 and 20,000 numbers, and up
const SPECS: PlySpec[] = [
  { tris: 1, per: 0, pos: "mm" },
  { tris: 2, per: 0, pos: "mm" },
  { tris: 3, per: 0, pos: "float" },
  { tris: 3, per: 1, pos: "mm" },
  { tris: 10, per: 0, pos: "mm" },
  { tris: 20, per: 0, pos: "mm" },
  { tris: 10, per: 1, pos: "mm" },
  { tris: 10, per: 4, pos: "float" },
  { tris: 30, per: 2, pos: "mm" },
  { tris: 100, per: 1, pos: "mm" },
  { tris: 100, per: 4, pos: "mm" },
  { tris: 300, per: 4, pos: "float" },
  { tris: 900, per: 2, pos: "mm" },
  { tris: 1000, per: 4, pos: "float" },
  { tris: 1112, per: 0, pos: "mm" },
  { tris: 2223, per: 0, pos: "mm" },
  { tris: 1112, per: 1, pos: "mm" },
  { tris: 2223, per: 1, pos: "mm" },
  { tris: 3334, per: 4, pos: "mm" },
  { tris: 3334, per: 64, pos: "float" },
  { tris: 11_112, per: 1, pos: "mm" },
  { tris: 11_112, per: 4, pos: "mm" },
  { tris: 11_112, per: 0, pos: "float" },
  { tris: 111_112, per: 64, pos: "mm" },
  { tris: 333_334, per: 0, pos: "float" },
];
for (const version of ["binary", "ascii"] as const) for (const spec of SPECS) await time(spec, version);
rmSync(SCRATCH, { recursive: true, force: true });

const f = (x: number): string => x.toFixed(2);
const r3 = (x: number): string => (x < 0.1 ? x.toFixed(4) : x.toFixed(2));
console.log(`gate: binary from ${MODULE_BINARY_MIN_NUMBERS.toLocaleString("en")} numbers unwarmed, ${MODULE_BINARY_WARM_MIN_NUMBERS} warm or hot; text from ${MODULE_ASCII_MIN_NUMBERS.toLocaleString("en")} unwarmed, ${MODULE_ASCII_WARM_MIN_NUMBERS} warm or hot, pieces of ${MODULE_ASCII_NUMBERS_PER_PIECE} numbers or more on average; first calls the median of ${FIRSTS} fresh processes (${childArgs.length === 1 ? "esbuild bundle, plain node" : "tsx"})`);
console.log("| model | pieces | numbers | TS first / warm (ms) | module first: unwarmed / compiled / reused / warmed (ms) | module warm (ms) | route: unwarmed / warm / hot |");
console.log("|---|---|---|---|---|---|---|");
const on = (b: boolean): string => (b ? "module" : "TS");
for (const r of rows) {
  console.log(`| ${r.name} | ${r.pieces.toLocaleString("en")} | ${r.numbers.toLocaleString("en")} | ${f(r.tsFirst)} / ${r3(r.ts)} | ${f(r.first.unwarmed)} / ${f(r.first.compiled)} / ${f(r.first.reused)} / ${f(r.first.warmed)} | ${r3(r.mod)} | ${on(r.routed.unwarmed)} / ${on(r.routed.warm)} / ${on(r.routed.hot)} |`);
}
// a routed model must win, warm and on the first call of each state that routes it: no tolerance
for (const r of rows) {
  const states: [string, boolean, number][] = [
    ["unwarmed", r.routed.unwarmed, r.first.unwarmed],
    ["compiled", r.routed.warm, r.first.compiled],
    ["reused", r.routed.warm, r.first.reused],
    ["warmed", r.routed.hot, r.first.warmed],
  ];
  if (states.some(([, routed]) => routed) && !(r.mod < r.ts)) fail(`${r.name}: routed, but the module takes ${r3(r.mod)} ms warm against the TypeScript's ${r3(r.ts)}`);
  for (const [how, routed, first] of states) {
    if (routed && !(first < r.tsFirst)) fail(`${r.name}: routed ${how}, but the module's first call takes ${f(first)} ms against the TypeScript's ${f(r.tsFirst)}`);
  }
  if (r.routed.unwarmed && !r.routed.warm) fail(`${r.name}: routed unwarmed but not warm`);
  if (r.routed.warm && !r.routed.hot) fail(`${r.name}: routed warm but not hot`);
}
for (const version of ["binary", "ascii"]) {
  const mine = rows.filter((r) => r.name.startsWith(version));
  if (ONLY || mine.length === 0) continue;
  if (!mine.some((r) => r.routed.unwarmed)) fail(`${version}: no model reached the unwarmed gate: the route went untested`);
  if (!mine.some((r) => !r.routed.hot)) fail(`${version}: no model was kept below the warm gate: the gate went untested`);
}
console.log(failures ? `${failures} failures` : `all plyExportRoute checks pass (${rows.length} models timed: ${rows.filter((r) => r.routed.unwarmed).length} routed unwarmed, ${rows.filter((r) => r.routed.warm).length} warm, ${rows.filter((r) => r.routed.hot).length} hot)`);
if (failures) process.exit(1);
