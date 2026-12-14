// Times the glTF writer's two paths, glbBytes (TypeScript) and gltf.wasm's operation 5, on every public Vectorworks sample
// (all layers) and on made-up scenes either side of the gate (MODULE_GLB_FLOATS_PER_MESH), and checks that the gate
// (moduleWritesGlb) never sends a scene to the module that the module writes slower: on a module nothing has warmed
// (its first call compiles its code; RUST.md rule 6), and once warmed (wasm.warmHere first, as the editor runs it while
// Export glTF asks, web/src/app/formatWarm.ts; the warm gate has no 20,000-number floor, and a scene it routes must win
// or be level to LEVEL_MS, first call and warm). Run from web/:
//   node --expose-gc --import tsx packages/gltf/src/gltfExportRoute.check.ts
//
// Both writers take the same gathered scene, so their bytes are compared to the bit before they are timed. The routed
// export (exportGlb) is compared to the TypeScript's on the drawings.
//
// The first call of each side is timed in its own fresh process (a child of this file: node --expose-gc, the module
// instantiated from its bytes before the timing, gc() just before the call), the median of FIRSTS processes. A first call
// in one process is not a fresh program's first call otherwise: V8 keeps a module's lazily compiled code for the same
// bytes, so only the process's first instance pays the compile (about 1.5 to 2 ms). Warm: 400 ms of calls first, then the
// best of 8 batches. Each child rebuilds its scene from its input (a made-up size, or a sample's path), so it is cheap.

import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { HandedToTypeScript } from "@rodeo.build/format";
import { openVwx } from "@rodeo.build/vwx";
import type { VwxDocument } from "@rodeo.build/vwx/types";
import { wasm } from "./wasm.ts";
import { exportGlb, gatherGlb, glbBytes, glbSceneSize, moduleWritesGlb, type GlbScene } from "./write.ts";

const ROOT = process.env.GLTF_ROUTE_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/vwx");
const MODULE_PATH = fileURLToPath(new URL("../gltf.wasm", import.meta.url));
// compiled once, for the warm timings and the comparisons
const MODULE = await WebAssembly.compile(readFileSync(MODULE_PATH));
/** A warmed first call (and a warm call) may be this much slower than the TypeScript's, and count as level. */
const LEVEL_MS = 0.05;
const gc = (globalThis as { gc?: () => void }).gc ?? (() => {
  throw new Error("run with node --expose-gc: a first call must start from a collected heap");
});
/** First calls: this many fresh processes a side, the median kept. */
const FIRSTS = Number(process.env.ROUTE_FIRSTS ?? 3);
const walk = (d: string): string[] => readdirSync(d).sort().flatMap((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : /\.vwx$/i.test(n) ? [join(d, n)] : []));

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
/** Warm: 400 ms of calls first (so V8 has tiered the module up from Liftoff), then the best of 8 batches, per call. */
const best = (f: () => unknown): number => {
  const end = performance.now() + 400;
  let calls = 0;
  while (performance.now() < end || calls < 50) {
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

/** A made-up scene of `meshes` meshes of about `perMesh` numbers each (whole triangles, finite, shared corners). */
function madeUp(meshes: number, perMesh: number): GlbScene {
  let seed = 7;
  const r = (): number => {
    seed = (seed * 1103515245 + 12345) >>> 0;
    return seed / 4294967296;
  };
  const tris = Math.max(1, Math.round(perMesh / 9));
  return {
    groups: [
      {
        name: "Made up",
        meshes: Array.from({ length: meshes }, (_, k) => ({
          name: `Part ${k}`,
          color: "#c08040",
          opacity: 1,
          triangles: Float32Array.from({ length: tris * 9 }, (_, i) => (i % 9 < 3 ? Math.round((r() * 2 - 1) * 4000) : Math.round((r() * 2 - 1) * 4000) / 4)),
        })),
      },
    ],
  };
}

/** A sample's scene as the export gathers it: every layer of the drawing. */
function sampleScene(path: string): { doc: VwxDocument; scene: GlbScene } {
  const doc = openVwx(new Uint8Array(readFileSync(path)), path.split("/").pop()!).doc;
  return { doc, scene: gatherGlb(doc, new Set(doc.layers().map((l) => l.id))) };
}

// a child process: one first call, timed. "ts": glbBytes; "module": gltf.wasm's operation 5 on a fresh instance; "warmed":
// the same after the module's warm-up. The input is
// a made-up size ({ meshes, perMesh }) or a sample's path ({ file }). Prints { ms } or { handed } as JSON on its last line.
if (process.argv[2] === "--first") {
  const [side, spec] = process.argv.slice(3);
  const input = JSON.parse(spec!) as { meshes?: number; perMesh?: number; file?: string };
  const scene = input.file !== undefined ? sampleScene(input.file).scene : madeUp(input.meshes!, input.perMesh!);
  if (side !== "ts") await wasm.use(readFileSync(MODULE_PATH));
  if (side === "warmed") wasm.warmHere();
  gc();
  const s = performance.now();
  try {
    if (side !== "ts") wasm.strict(5, scene);
    else glbBytes(scene);
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      console.log(JSON.stringify({ handed: e.message.slice(0, 60) }));
      process.exit(0);
    }
    throw e;
  }
  console.log(JSON.stringify({ ms: performance.now() - s }));
  process.exit(0);
}

/**
 * The median of FIRSTS first calls, each in a fresh process (the child mode above), or null when the module hands the
 * scene back to the TypeScript (the route then never sends it there, so there is no first call to judge).
 */
function freshFirst(side: "ts" | "module" | "warmed", input: { meshes?: number; perMesh?: number; file?: string }): number | null {
  const times: number[] = [];
  for (let k = 0; k < FIRSTS; k++) {
    const out = execFileSync(process.execPath, ["--expose-gc", "--import", "tsx", fileURLToPath(import.meta.url), "--first", side, JSON.stringify(input)], {
      encoding: "utf8",
      maxBuffer: 1 << 20,
    });
    const r = JSON.parse(out.trim().split("\n").pop()!) as { ms?: number; handed?: string };
    if (r.handed !== undefined) return null;
    times.push(r.ms!);
  }
  times.sort((a, b) => a - b);
  return times[Math.floor(times.length / 2)]!;
}

interface Row {
  drawing: string;
  floats: number;
  meshes: number;
  tsFirst: number;
  ts: number;
  modFirst: number;
  warmedFirst: number;
  mod: number;
  routed: boolean;
  warmRouted: boolean;
}
const rows: Row[] = [];

/** The two writers on one scene: compared, then timed (each first call in a fresh process, then warm). */
async function time(drawing: string, scene: GlbScene, input: { meshes?: number; perMesh?: number; file?: string }): Promise<void> {
  const { floats, meshes } = glbSceneSize(scene);
  const tsFirst = freshFirst("ts", input);
  const modFirst = freshFirst("module", input);
  if (tsFirst === null) fail(`${drawing}: the TypeScript writer handed the scene back`);
  if (modFirst === null) {
    console.log(`     ${drawing}: handed to the TypeScript by the module`);
    return;
  }
  await wasm.use(MODULE);
  if (!same(wasm.strict(5, scene) as Uint8Array, glbBytes(scene))) fail(`${drawing}: the module's bytes differ from the TypeScript's`);
  await wasm.use(null);
  const ts = best(() => glbBytes(scene));
  await wasm.use(MODULE);
  const mod = best(() => wasm.strict(5, scene));
  const warmRouted = moduleWritesGlb(floats, meshes, true);
  const warmedFirst = warmRouted ? (freshFirst("warmed", input) ?? modFirst) : NaN;
  rows.push({ drawing, floats, meshes, tsFirst: tsFirst!, ts, modFirst, warmedFirst, mod, routed: moduleWritesGlb(floats, meshes, false), warmRouted });
}

// public samples: every layer of each drawing that reads
for (const path of walk(ROOT)) {
  let name: string;
  let doc: VwxDocument;
  try {
    ({ doc } = sampleScene(path));
    name = path.slice(ROOT.length + 1);
  } catch {
    // not a drawing this package reads
    continue;
  }
  const layers = new Set(doc.layers().map((l) => l.id));
  const scene = gatherGlb(doc, layers);
  await time(name, scene, { file: path });
  // the routed export against the TypeScript's
  await wasm.use(MODULE);
  const routed = exportGlb(doc, layers);
  if (!same(routed, glbBytes(scene))) fail(`${name}: exportGlb routed differs from the TypeScript`);
}

// made-up scenes over the gate's window: 512 to 8,192 numbers a mesh, over 1 to 1,000 meshes (the gate decides which
// of them the module writes; every one is timed, so the gate's edges are the measurements' edges)
for (const meshes of [1, 3, 10, 30, 100, 300, 1000]) {
  for (const perMesh of [512, 1024, 2048, 4096, 8192]) {
    await time(`made-up ${meshes} meshes of ${perMesh} numbers`, madeUp(meshes, perMesh), { meshes, perMesh });
  }
}

const f = (x: number): string => x.toFixed(2);
console.log("| drawing | meshes | numbers | numbers a mesh | TS writer first / warm | module first: unwarmed / warmed | module warm | route: unwarmed / warm |");
console.log("|---|---|---|---|---|---|---|---|");
for (const r of rows) {
  console.log(`| ${r.drawing} | ${r.meshes.toLocaleString("en")} | ${r.floats.toLocaleString("en")} | ${Math.round(r.floats / Math.max(1, r.meshes)).toLocaleString("en")} | ${f(r.tsFirst)} / ${f(r.ts)} | ${f(r.modFirst)} / ${r.warmRouted ? f(r.warmedFirst) : "-"} | ${f(r.mod)} | ${r.routed ? "module" : "TypeScript"} / ${r.warmRouted ? "module" : "TypeScript"} |`);
}
// the warm gate: what it routes must win, or be level to LEVEL_MS, on a warmed module's first call and warm
for (const r of rows) {
  if (r.routed && !r.warmRouted) fail(`${r.drawing}: routed unwarmed but not warm`);
  if (!r.warmRouted) continue;
  if (r.mod > r.ts + LEVEL_MS) fail(`${r.drawing}: routed warm, but the module takes ${f(r.mod)} ms warm against the TypeScript's ${f(r.ts)}`);
  if (r.warmedFirst > r.tsFirst + LEVEL_MS) fail(`${r.drawing}: warmed, the module's first call takes ${f(r.warmedFirst)} ms against the TypeScript's ${f(r.tsFirst)}`);
  else if (r.warmedFirst > r.tsFirst || r.mod > r.ts) console.log(`     ${r.drawing}: level within ${LEVEL_MS} ms (warmed first ${f(r.warmedFirst)} against ${f(r.tsFirst)}, warm ${f(r.mod)} against ${f(r.ts)})`);
}
// the gate must never route a scene the module writes slower: warm must win, and the first call on a fresh instance must
// win, or be at most 5% slower where the warm win is 20% or more (RUST.md, rule 6)
for (const r of rows) {
  if (!r.routed) continue;
  if (!(r.mod < r.ts)) fail(`${r.drawing}: routed, but the module takes ${f(r.mod)} ms warm against the TypeScript's ${f(r.ts)}`);
  const tolerance = r.mod <= 0.8 * r.ts ? 1.05 : 1;
  if (r.modFirst > r.tsFirst * tolerance) fail(`${r.drawing}: routed, but the module's first call takes ${f(r.modFirst)} ms against the TypeScript's ${f(r.tsFirst)}`);
}
if (!rows.some((r) => r.routed)) fail("no scene reached the gate: the route went untested");
console.log(failures ? `${failures} failures` : `all gltfExportRoute checks pass (${rows.length} scenes timed, ${rows.filter((r) => r.warmRouted).length} routed warmed, ${rows.filter((r) => r.routed).length} unwarmed)`);
if (failures) process.exit(1);
