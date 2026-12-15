// Times exportStep with the file written in the TypeScript (exportStepTs) and routed to step.wasm (operation 50, the gate
// moduleWritesStep in write.ts), on every public STEP sample under ~/Desktop/openvwx-scratch/version-samples/step (read,
// then fanned into triangles, one object a part) and on made-up models either side of the gates, in every version and
// trimmed. The routed call is timed three ways:
// - unwarmed: a fresh process's first call with the module handed over and never warmed, where the gate is
//   MODULE_STEP_FLOATS; an input it routes must win, warm and on that first call against the TypeScript's;
// - warmed: a fresh process's first call after the module's warm-up (wasm.warmHere, as the editor runs it while Export
//   STEP's options are asked, web/src/app/formatWarm.ts), where the gate is MODULE_STEP_WARM_FLOATS; each input it
//   routes must win against the TypeScript's fresh first call, and warm;
// - reused: this process's first call on a fresh instance of a module compiled and run before (as the slot renews one),
//   from a collected heap, the best of FIRSTS; what the gates route must win so too.
// There is no tolerance: a routed input that loses by any margin FAILs. It also FAILs when a routed export or the
// module's own differs from the TypeScript's, and when an input either side of a gate is missing.
// Run from web/: node --expose-gc --import tsx packages/step/src/stepExportRoute.check.ts </dev/null
//
// Each first call is timed in its own fresh process, the median of FIRSTS processes a side: the child is this package
// bundled by esbuild and run by plain node (tsx wraps each closure in a helper, which skews small calls), or under tsx
// where esbuild cannot be loaded. The model comes in as a file and is made before the timing; gc() runs just before the
// call. Warm: the best of three batches, each repeating the call until it has run for 20 ms.

import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { differ, NO_WASM, facesOf } from "@rodeo.build/format";
import { loadOcct } from "@rodeo.build/brep";
import type { MeshFile, MeshTreeNode } from "@rodeo.build/vwx/meshFile";
import type { Model3D } from "@rodeo.build/vwx/scene3d";
import { readStep } from "./read.ts";
import { exportStep, exportStepTs, exportStepWasm, MODULE_STEP_FLOATS, MODULE_STEP_WARM_FLOATS, moduleWritesStep, stepModelSize, type StepExport, type StepVersion } from "./write.ts";
import { wasm } from "./wasm.ts";

const ROOT = process.env.STEP_ROUTE_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/step");
const MODULE_PATH = fileURLToPath(new URL("../step.wasm", import.meta.url));
const MODULE = await WebAssembly.compile(readFileSync(MODULE_PATH));
const gc = (globalThis as { gc?: () => void }).gc ?? (() => {
  throw new Error("run with node --expose-gc: a first call must start from a collected heap");
});
/** First calls: this many fresh processes a side, the median kept. */
const FIRSTS = Number(process.env.ROUTE_FIRSTS ?? 3);
const WHEN = new Date(Date.UTC(2026, 11, 9, 12, 4, 5, 678));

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

/** A model as the child reads it: the writer's options and the model, its triangles as plain numbers. */
interface Spec {
  trimmed: boolean;
  version: StepVersion;
  model: { layers: { id: string; name: string; elevation: number; objects: { id: string; name: string; className: string; pieces: { color: string; opacity: number; triangles: number[] }[] }[] }[] };
}

const SCRATCH = mkdtempSync(join(tmpdir(), "step-route-"));
const HERE = fileURLToPath(new URL(".", import.meta.url));
const CHILD = `
import { readFileSync } from "node:fs";
import { exportStep, exportStepTs, moduleWritesStep, stepModelSize } from ${JSON.stringify(join(HERE, "write.ts"))};
import { wasm } from ${JSON.stringify(join(HERE, "wasm.ts"))};
const [side, file, modulePath] = process.argv.slice(2);
const spec = JSON.parse(readFileSync(file, "utf8"));
for (const l of spec.model.layers) for (const o of l.objects) for (const p of o.pieces) p.triangles = Float32Array.from(p.triangles);
const model = spec.model;
const when = new Date(${WHEN.getTime()});
if (side !== "ts") await wasm.use(readFileSync(modulePath));
if (side === "warmed") wasm.warmHere();
const routed = side !== "ts" && moduleWritesStep(stepModelSize(model).floats);
globalThis.gc();
const s = performance.now();
if (side === "ts") exportStepTs(model, spec.trimmed, "s", when, spec.version);
else exportStep(model, spec.trimmed, "s", when, spec.version);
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

/** The median of FIRSTS first calls, each in a fresh process, and whether the gate routed the model there. */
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

type V3 = [number, number, number];
function box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): number[] {
  const c = (i: number): V3 => [i & 1 ? x1 : x0, i & 2 ? y1 : y0, i & 4 ? z1 : z0];
  const quads = [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]];
  return quads.flatMap(([a, b, d, e]) => [...c(a!), ...c(b!), ...c(d!), ...c(a!), ...c(d!), ...c(e!)]);
}
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
type Plain = Spec["model"];
/** `boxes` boxes in `objects` objects (one piece each), on a grid so the corners weld within an object. */
function made(boxes: number, objects: number): Plain {
  const r = rng(boxes * 31 + objects);
  const objs = [];
  for (let o = 0; o < objects; o++) {
    const tris: number[] = [];
    const n = Math.floor(boxes / objects) + (o < boxes % objects ? 1 : 0);
    for (let i = 0; i < n; i++) {
      const x = (i % 50) * 3;
      const y = Math.floor(i / 50) * 3;
      tris.push(...box(x, y, 0, x + 1 + r(), y + 1 + r(), 1 + r() * 2));
    }
    objs.push({ id: `o${o}`, name: `obj ${o}`, className: "None", pieces: [{ color: o % 2 ? "#ff0000" : "#00ff00", opacity: 1, triangles: tris }] });
  }
  return { layers: [{ id: "L", name: "Made", elevation: 0, objects: objs }] };
}
/** A flat grid of `n` by `n` squares, two triangles each, in one object: one face once merged, the most mesh numbers for the least file (what decides the unwarmed gate). */
function grid(n: number): Plain {
  const tris: number[] = [];
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) tris.push(i * 100, j * 100, 0, i * 100 + 100, j * 100, 0, i * 100 + 100, j * 100 + 100, 0, i * 100, j * 100, 0, i * 100 + 100, j * 100 + 100, 0, i * 100, j * 100 + 100, 0);
  return { layers: [{ id: "L", name: "Made", elevation: 0, objects: [{ id: "o", name: "grid", className: "None", pieces: [{ color: "#ff0000", opacity: 1, triangles: tris }] }] }] };
}
/** `n` lone triangles in one object: open surfaces. */
function sheets(n: number): Plain {
  const tris: number[] = [];
  for (let i = 0; i < n; i++) tris.push(0, 0, i * 10, 1000, 0, i * 10, 0, 1000 * (1 + i), i * 10);
  return { layers: [{ id: "L", name: "Made", elevation: 0, objects: [{ id: "o", name: "sheet", className: "None", pieces: [{ color: "#ff0000", opacity: 1, triangles: tris }] }] }] };
}

function filesUnder(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...filesUnder(p));
    else if ([".stp", ".step", ".p21"].includes(extname(name).toLowerCase())) out.push(p);
  }
  return out;
}

/** A read file as the writers take it: each part's faces, fanned into triangles, one layer, one object a part (as stepWriteWasm.check.ts). */
function modelOfFile(file: MeshFile): Plain {
  const all: { faces: number[][] }[] = [];
  const visit = (n: MeshTreeNode): void => {
    all.push(...n.parts.map((p) => ({ faces: facesOf(p) })));
    for (const g of n.groups) visit(g);
  };
  if (file.tree) visit(file.tree.top);
  if (!all.length) all.push(...file.parts.map((p) => ({ faces: facesOf(p) })));
  const objects = all
    .filter((p) => p.faces.length)
    .map((p, i) => {
      const tris: number[] = [];
      for (const f of p.faces) for (let k = 1; k + 1 < f.length / 3; k++) tris.push(...f.slice(0, 3), ...f.slice(3 * k, 3 * k + 3), ...f.slice(3 * k + 3, 3 * k + 6));
      // as Float32Array holds them
      return { id: `p${i}`, name: `part ${i}`, className: "None", pieces: [{ color: "#808080", opacity: 1, triangles: Array.from(Float32Array.from(tris)) }] };
    });
  return { layers: [{ id: "L", name: "Layer", elevation: 0, objects }] };
}

const inputs: [string, Spec][] = [];
let samples = 0;
for (const path of filesUnder(ROOT)) {
  let m: Plain;
  try {
    m = modelOfFile(await readStep(new Uint8Array(readFileSync(path)), loadOcct));
  } catch {
    continue;
  }
  if (!m.layers[0]!.objects.some((o) => o.pieces[0]!.triangles.length)) continue;
  samples++;
  inputs.push([path.slice(ROOT.length + 1), { trimmed: false, version: "ap214", model: m }]);
}
for (const boxes of [0, 1, 3, 10, 19, 30, 100, 180, 190, 1000, 10_000]) inputs.push([`made-up ${boxes} boxes in one object`, { trimmed: false, version: "ap214", model: made(boxes, 1) }]);
for (const n of [8, 16, 24, 32, 33, 34, 48, 100]) inputs.push([`made-up flat grid of ${n} by ${n}`, { trimmed: false, version: "ap214", model: grid(n) }]);
for (const n of [1, 2, 10]) inputs.push([`made-up ${n} lone triangles`, { trimmed: false, version: "ap214", model: sheets(n) }]);
for (const objects of [100, 1000, 3000]) inputs.push([`made-up 3000 boxes in ${objects} objects`, { trimmed: false, version: "ap214", model: made(3000, objects) }]);
for (const version of ["ap203", "ap242"] as const) for (const boxes of [1, 30, 1000]) inputs.push([`made-up ${boxes} boxes, ${version}`, { trimmed: false, version, model: made(boxes, 1) }]);
for (const boxes of [1, 30, 1000]) inputs.push([`made-up ${boxes} boxes, trimmed`, { trimmed: true, version: "ap214", model: made(boxes, 1) }]);

// ---- timing ------------------------------------------------------------------------------------------------------

interface Row {
  input: string;
  floats: number;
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

const modelOf = (p: Plain): Model3D => ({ layers: p.layers.map((l) => ({ ...l, objects: l.objects.map((o) => ({ ...o, pieces: o.pieces.map((q) => ({ ...q, triangles: Float32Array.from(q.triangles) })) })) })) }) as unknown as Model3D;
const pieces = (e: StepExport): unknown => [e.parts, e.solids, e.surfaces, e.faces];

let fileNo = 0;
for (const [input, spec] of inputs) {
  const m = modelOf(spec.model);
  const { trimmed, version } = spec;
  const expected = exportStepTs(m, trimmed, "s", WHEN, version);
  {
    await wasm.use(MODULE);
    const forced = exportStepWasm(m, trimmed, "s", WHEN, version);
    if (forced === NO_WASM) fail(`${input}: the module handed the model back`);
    else if (differ(pieces(forced), pieces(expected))) fail(`${input}: the module's file differs from the TypeScript's`);
    wasm.warmHere();
    const d = differ(pieces(exportStep(m, trimmed, "s", WHEN, version)), pieces(expected));
    if (d) fail(`${input}: the routed export differs from the TypeScript's (${d})`);
  }
  const file = join(SCRATCH, `model-${fileNo++ % 2}.json`);
  writeFileSync(file, JSON.stringify(spec));
  const tsFirst = freshFirst("ts", file).ms;
  const unwarmed = freshFirst("unwarmed", file);
  const warmed = freshFirst("warmed", file);
  let reusedFirst = Infinity;
  for (let k = 0; k < FIRSTS; k++) {
    await wasm.use(MODULE);
    gc();
    const s = performance.now();
    exportStep(m, trimmed, "s", WHEN, version);
    reusedFirst = Math.min(reusedFirst, performance.now() - s);
  }
  await wasm.use(MODULE);
  wasm.warmHere();
  if (moduleWritesStep(stepModelSize(m).floats) !== warmed.routed) fail(`${input}: routed here and in the child differ`);
  const mod = warm(() => exportStep(m, trimmed, "s", WHEN, version));
  await wasm.use(null);
  const ts = warm(() => exportStepTs(m, trimmed, "s", WHEN, version));
  rows.push({ input, floats: stepModelSize(m).floats, tsFirst, ts, unwarmedFirst: unwarmed.ms, warmedFirst: warmed.ms, reusedFirst, mod, routed: unwarmed.routed, warmRouted: warmed.routed });
}
rmSync(SCRATCH, { recursive: true, force: true });

const f = (x: number): string => x.toFixed(3);
console.log(`gates: ${MODULE_STEP_FLOATS.toLocaleString("en")} mesh numbers unwarmed, ${MODULE_STEP_WARM_FLOATS} warmed; first calls the median of ${FIRSTS} fresh processes (${childArgs.length === 1 ? "esbuild bundle, plain node" : "tsx"})`);
console.log("| input | mesh numbers | TS first / warm (ms) | routed first: unwarmed / warmed / reused (ms) | routed warm | route: unwarmed / warmed |");
console.log("|---|---|---|---|---|---|");
for (const r of rows) console.log(`| ${r.input} | ${r.floats.toLocaleString("en")} | ${f(r.tsFirst)} / ${f(r.ts)} | ${f(r.unwarmedFirst)} / ${f(r.warmedFirst)} / ${f(r.reusedFirst)} | ${f(r.mod)} | ${r.routed ? "module" : "TypeScript"} / ${r.warmRouted ? "module" : "TypeScript"} |`);
for (const r of rows) {
  if (r.routed && !r.warmRouted) fail(`${r.input}: routed unwarmed but not warmed`);
  if (!r.warmRouted) continue;
  // warmed: what the warm gate routes wins, on its first call (and the reused instance's) and warm
  if (r.mod > r.ts) fail(`${r.input}: routed, but the module takes ${f(r.mod)} ms warm against the TypeScript's ${f(r.ts)}`);
  if (r.warmedFirst > r.tsFirst) fail(`${r.input}: warmed, the module's first call takes ${f(r.warmedFirst)} ms against the TypeScript's ${f(r.tsFirst)}`);
  if (r.reusedFirst > r.tsFirst) fail(`${r.input}: routed, but the reused module's first call takes ${f(r.reusedFirst)} ms against the TypeScript's ${f(r.tsFirst)}`);
  // unwarmed: what the size gate routes wins on that first call too
  if (r.routed && r.unwarmedFirst > r.tsFirst) fail(`${r.input}: routed unwarmed, but the module's first call takes ${f(r.unwarmedFirst)} ms against the TypeScript's ${f(r.tsFirst)}`);
}
if (!rows.some((r) => r.routed) || !rows.some((r) => !r.routed)) fail("the unwarmed gate went untested (an input either side of MODULE_STEP_FLOATS)");
if (!rows.some((r) => r.warmRouted && !r.routed) || !rows.some((r) => !r.warmRouted)) fail("the warm gate went untested (an input either side of MODULE_STEP_WARM_FLOATS)");
if (samples === 0) fail("no public STEP sample was read");
console.log(failures ? `${failures} failures` : `all stepExportRoute checks pass (${rows.length} inputs timed, ${samples} public samples, ${rows.filter((r) => r.warmRouted).length} routed warmed, ${rows.filter((r) => r.routed).length} unwarmed)`);
if (failures) process.exit(1);
