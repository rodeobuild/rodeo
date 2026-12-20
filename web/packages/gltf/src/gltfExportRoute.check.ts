// Times the glTF writer's two paths, glbBytes (TypeScript) and gltf.wasm's operation 6 (the scene sent flat, glbFlat), on
// every public Vectorworks sample (all layers) and on made-up scenes of 1 to 10,000 small meshes and a few big ones, and
// checks that the gate (moduleWritesGlb) never sends a scene to the module that the module writes slower, in each of the
// states the gate tells apart (RUST.md rule 6), with no tolerance:
// - unwarmed: a fresh process's first call, the module handed over and never run (its first call compiles its code);
//   held to moduleWritesGlb(floats, meshes, false, false);
// - compiled: a fresh process's first call after the module's warm-up ran once here (warmHere): its code compiled, as
//   after any earlier export; held to the warm gate (moduleWritesGlb(…, true, false));
// - reused: a fresh process's first call on a fresh instance of a module compiled and run on the scene before (as the
//   slot renews one past 64 MB); held to the warm gate too;
// - warmed: a fresh process's first call after the editor's warming (web/src/app/formatWarm.ts): the warm-up calls run
//   over and over for WARM_HOT_MS on another instance (format's warmModule, which the editor runs on a worker), then
//   markWarm(module, true) and warmHere; held to the hot gate (every scene).
// Each routed state's first call must beat the TypeScript's fresh first call, and the module's warm call the
// TypeScript's warm call. Both writers take the same gathered scene, so their bytes are compared to the bit first, and
// writeGlb's (the routed export) in every state. Run from web/:
//   node --expose-gc --import tsx packages/gltf/src/gltfExportRoute.check.ts
// (GLTF_ROUTE_ONLY=text times only the scenes whose names hold it).
//
// Each first call is timed in its own fresh process, the median of FIRSTS processes a side: the child is
// gltfRouteChild (below), bundled by esbuild and run by plain node, or under tsx where esbuild cannot be loaded. The scene
// is made before the timing; gc() runs just before the call. Warm: 400 ms of calls first (so V8 has optimised both
// sides), then the best of 8 batches of at least 2 ms.

import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { warmModule } from "@rodeo.build/format";
import { sceneOf, type SceneSpec } from "./gltfMadeUp.check.ts";
import { wasm } from "./wasm.ts";
import { glbBytes, glbFlat, glbSceneSize, MODULE_GLB_MIN_FLOATS, MODULE_GLB_MIN_MESHES, moduleWritesGlb, writeGlb, type GlbScene } from "./write.ts";

const ROOT = process.env.GLTF_ROUTE_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/vwx");
const MODULE_PATH = fileURLToPath(new URL("../gltf.wasm", import.meta.url));
// compiled once, for the warm timings and the comparisons
const MODULE = await WebAssembly.compile(readFileSync(MODULE_PATH));
/** First calls: this many fresh processes a side, the median kept. */
const FIRSTS = Number(process.env.ROUTE_FIRSTS ?? 3);
const ONLY = process.env.GLTF_ROUTE_ONLY;
// the default run keeps to 120 s on a busy machine: every fourth public sample and the made-up scenes marked in MADE;
// GLTF_ROUTE_FULL=1 runs every sample and every scene
const FULL = process.env.GLTF_ROUTE_FULL === "1";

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
const same = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((x, i) => x === b[i]);

/** The module's path as writeGlb takes it once the gate says so: the size pass, the flat scene, operation 6. */
const moduleWrite = (scene: GlbScene): Uint8Array => {
  glbSceneSize(scene);
  return wasm.strict(6, glbFlat(scene)) as Uint8Array;
};

// ---- the child: one first call, in a fresh process ---------------------------------------------------------------

const SCRATCH = mkdtempSync(join(tmpdir(), "gltf-route-"));
const HERE = fileURLToPath(new URL(".", import.meta.url));
const CHILD = `
import { readFileSync } from "node:fs";
import { HandedToTypeScript, warmModule } from "@rodeo.build/format";
import { sceneOf } from ${JSON.stringify(join(HERE, "gltfMadeUp.check.ts"))};
import { wasm } from ${JSON.stringify(join(HERE, "wasm.ts"))};
import { glbBytes, glbFlat, glbSceneSize } from ${JSON.stringify(join(HERE, "write.ts"))};
const [side, spec, modulePath] = process.argv.slice(2);
const scene = sceneOf(JSON.parse(spec));
const write = () => (glbSceneSize(scene), wasm.strict(6, glbFlat(scene)));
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
try {
  if (side === "ts") glbBytes(scene);
  else write();
} catch (e) {
  if (!(e instanceof HandedToTypeScript)) throw e;
  console.log(JSON.stringify({ handed: e.message.slice(0, 60) }));
  process.exit(0);
}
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

/** The median of FIRSTS first calls, each in a fresh process, or null when the module hands the scene back to the TypeScript. */
function freshFirst(side: Side, spec: SceneSpec): number | null {
  const times: number[] = [];
  for (let k = 0; k < FIRSTS; k++) {
    const out = execFileSync(process.execPath, ["--expose-gc", ...childArgs, side, JSON.stringify(spec), MODULE_PATH], { encoding: "utf8", maxBuffer: 1 << 20 });
    const r = JSON.parse(out.trim().split("\n").pop()!) as { ms?: number; handed?: string };
    if (r.handed !== undefined) return null;
    times.push(r.ms!);
  }
  times.sort((a, b) => a - b);
  return times[Math.floor(times.length / 2)]!;
}

interface Row {
  scene: string;
  floats: number;
  meshes: number;
  tsFirst: number;
  ts: number;
  first: Record<Exclude<Side, "ts">, number>;
  mod: number;
  /** the gate in each state: unwarmed, warm (compiled or reused), hot (warmed) */
  routed: { unwarmed: boolean; warm: boolean; hot: boolean };
}
const rows: Row[] = [];

/** The two writers on one scene: compared, then timed (each first call in fresh processes, then warm). */
async function time(name: string, spec: SceneSpec): Promise<void> {
  if (ONLY && !name.includes(ONLY)) return;
  const scene = sceneOf(spec);
  const { floats, meshes } = glbSceneSize(scene);
  const expected = glbBytes(scene);
  await wasm.use(MODULE);
  try {
    if (!same(moduleWrite(scene), expected)) fail(`${name}: the module's bytes differ from the TypeScript's`);
  } catch (e) {
    console.log(`     ${name}: handed to the TypeScript by the module (${String(e).slice(0, 80)})`);
    return;
  }
  // writeGlb, the routed export, in each state the gate tells apart
  // (each on a module compiled for it: what has run on a compiled module is kept with it)
  for (const [how, set] of [["unwarmed", async () => {}], ["warm", async () => wasm.warmHere()], ["hot", async (m: WebAssembly.Module) => { await warmModule(m, wasm.warmCalls(), 1); wasm.markWarm(m, true); }]] as const) {
    const m = await WebAssembly.compile(readFileSync(MODULE_PATH));
    await wasm.use(m);
    await set(m);
    if (!same(writeGlb(scene), expected)) fail(`${name}: writeGlb (${how}) differs from the TypeScript`);
  }
  const tsFirst = freshFirst("ts", spec)!;
  const first = { unwarmed: freshFirst("unwarmed", spec)!, compiled: freshFirst("compiled", spec)!, reused: freshFirst("reused", spec)!, warmed: freshFirst("warmed", spec)! };
  await wasm.use(null);
  const ts = best(() => glbBytes(scene));
  await wasm.use(MODULE);
  const mod = best(() => moduleWrite(scene));
  rows.push({ scene: name, floats, meshes, tsFirst, ts, first, mod, routed: { unwarmed: moduleWritesGlb(floats, meshes, false, false), warm: moduleWritesGlb(floats, meshes, true, false), hot: moduleWritesGlb(floats, meshes, true, true) } });
}

// public samples: every layer of each drawing that reads
const walk = (d: string): string[] => readdirSync(d).sort().flatMap((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : /\.vwx$/i.test(n) ? [join(d, n)] : []));
let samples: string[] = [];
try {
  samples = walk(ROOT).filter((_, i) => FULL || i % 4 === 0);
} catch {
  console.log(`(no public samples in ${ROOT})`);
}
for (const file of samples) {
  try {
    sceneOf({ file });
  } catch {
    // not a drawing this package reads
    continue;
  }
  await time(file.slice(ROOT.length + 1), { file });
}

// made-up scenes: 1 to 10,000 small meshes (a triangle, four), meshes of 1,024 to 8,192 numbers (among them the shapes
// that lose the unwarmed first call in Chromium: 10 of 2,048 and 4,096, 100 of 1,024 and 3,000), and a few big scenes
const MADE_ALL: [number, number][] = [
  [1, 9], [10, 9], [100, 9], [300, 9], [500, 9], [1000, 9], [10_000, 9],
  [1, 36], [10, 36], [100, 36], [500, 36], [10_000, 36],
  [1, 1024], [3, 1024], [10, 1024], [100, 1024],
  [1, 2048], [10, 2048], [300, 2048], [1000, 2048],
  [10, 4096], [100, 3000], [100, 4096], [1, 409_600],
  [3, 8192], [100, 8192], [1000, 4096],
  [2, 500_000], [10, 300_000], [4, 2_500_000],
];
// the default run's scenes: the first call's edges (one mesh, 1,000 of 9 numbers, the shapes that lose unwarmed and the
// ones that win), the rest with GLTF_ROUTE_FULL=1
const MADE_DEFAULT = new Set(["1,9", "1000,9", "10,1024", "10,2048", "10,4096", "100,3000", "1,409600", "10,300000", "3,8192"]);
const MADE = FULL ? MADE_ALL : MADE_ALL.filter(([m, p]) => MADE_DEFAULT.has(`${m},${p}`));
for (const [meshes, perMesh] of MADE) await time(`made-up ${meshes.toLocaleString("en")} meshes of ${perMesh.toLocaleString("en")} numbers`, { meshes, perMesh });
rmSync(SCRATCH, { recursive: true, force: true });

const f = (x: number): string => x.toFixed(2);
const r3 = (x: number): string => (x < 0.1 ? x.toFixed(4) : x.toFixed(2));
console.log(`gate: unwarmed from ${MODULE_GLB_MIN_FLOATS.toLocaleString("en")} numbers or ${MODULE_GLB_MIN_MESHES.toLocaleString("en")} meshes (warm and hot: every scene with a mesh); first calls the median of ${FIRSTS} fresh processes (${childArgs.length === 1 ? "esbuild bundle, plain node" : "tsx"})`);
console.log("| scene | meshes | numbers | TS first / warm (ms) | module first: unwarmed / compiled / reused / warmed (ms) | module warm (ms) | route: unwarmed / warm / hot |");
console.log("|---|---|---|---|---|---|---|");
const on = (b: boolean): string => (b ? "module" : "TS");
for (const r of rows) {
  console.log(`| ${r.scene} | ${r.meshes.toLocaleString("en")} | ${r.floats.toLocaleString("en")} | ${f(r.tsFirst)} / ${r3(r.ts)} | ${f(r.first.unwarmed)} / ${f(r.first.compiled)} / ${f(r.first.reused)} / ${f(r.first.warmed)} | ${r3(r.mod)} | ${on(r.routed.unwarmed)} / ${on(r.routed.warm)} / ${on(r.routed.hot)} |`);
}
// a routed scene must win, warm and on the first call of each state that routes it: no tolerance
for (const r of rows) {
  const states: [string, boolean, number][] = [
    ["unwarmed", r.routed.unwarmed, r.first.unwarmed],
    ["compiled", r.routed.warm, r.first.compiled],
    ["reused", r.routed.warm, r.first.reused],
    ["warmed", r.routed.hot, r.first.warmed],
  ];
  if (states.some(([, routed]) => routed) && !(r.mod < r.ts)) fail(`${r.scene}: routed, but the module takes ${r3(r.mod)} ms warm against the TypeScript's ${r3(r.ts)}`);
  for (const [how, routed, first] of states) {
    if (routed && !(first < r.tsFirst)) fail(`${r.scene}: routed ${how}, but the module's first call takes ${f(first)} ms against the TypeScript's ${f(r.tsFirst)}`);
  }
  if (r.routed.unwarmed && !r.routed.warm) fail(`${r.scene}: routed unwarmed but not warm`);
  if (r.routed.warm && !r.routed.hot) fail(`${r.scene}: routed warm but not hot`);
}
if (!ONLY && !rows.some((r) => r.routed.unwarmed)) fail("no scene reached the unwarmed gate: the route went untested");
if (!ONLY && !rows.some((r) => !r.routed.unwarmed)) fail("no scene was kept below the unwarmed gate: the gate went untested");
console.log(failures ? `${failures} failures` : `all gltfExportRoute checks pass (${rows.length} scenes timed: ${rows.filter((r) => r.routed.unwarmed).length} routed unwarmed, ${rows.filter((r) => r.routed.warm).length} warm, ${rows.filter((r) => r.routed.hot).length} hot)`);
if (failures) process.exit(1);
