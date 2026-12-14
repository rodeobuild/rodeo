// Times the glTF writer's two paths, glbBytes (TypeScript) and gltf.wasm's operation 5, on every public Vectorworks sample
// (all layers) and on made-up scenes either side of the gate (MODULE_GLB_FLOATS_PER_MESH), and checks that the gate
// (moduleWritesGlb) never sends a scene to the module that the module writes slower. Run from web/:
//   node --expose-gc --import tsx packages/gltf/src/gltfExportRoute.check.ts
//
// Both writers take the same gathered scene, so their bytes are compared to the bit before they are timed. The routed
// export (exportGlb) is compared to the TypeScript's on the drawings. Timed: the TypeScript warm (best of 3), the module
// warm (best of 3), and the first call of each on a fresh module instance (the module's first call on a fresh instance is
// judged too, as the route sends a fresh program's first export to it).

import { readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { HandedToTypeScript } from "@rodeo.build/format";
import { openVwx } from "@rodeo.build/vwx";
import type { VwxDocument } from "@rodeo.build/vwx/types";
import { wasm } from "./wasm.ts";
import { exportGlb, gatherGlb, glbBytes, glbSceneSize, moduleWritesGlb, type GlbScene } from "./write.ts";

const ROOT = process.env.GLTF_ROUTE_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/vwx");
// compiled once, each first call on an instance made from it, as the slot renews it
const MODULE = await WebAssembly.compile(readFileSync(new URL("../gltf.wasm", import.meta.url)));
const gc = (globalThis as { gc?: () => void }).gc ?? (() => {
  throw new Error("run with node --expose-gc: a first call must start from a collected heap");
});
/** First calls timed a side; the best is kept (one first call is a single sample). */
const FIRSTS = Number(process.env.ROUTE_FIRSTS ?? 3);
/** The best of FIRSTS first calls of `f`, each after `fresh` (a new instance, for the module) from a collected heap. */
async function firstCall(fresh: () => unknown, f: () => unknown): Promise<number> {
  let best = Infinity;
  for (let k = 0; k < FIRSTS; k++) {
    await fresh();
    gc();
    const s = performance.now();
    f();
    best = Math.min(best, performance.now() - s);
  }
  return best;
}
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

interface Row {
  drawing: string;
  floats: number;
  meshes: number;
  tsFirst: number;
  ts: number;
  modFirst: number;
  mod: number;
  routed: boolean;
}
const rows: Row[] = [];

/** The two writers on one scene: compared, then timed (a fresh instance's first call, then best of 3). */
async function time(drawing: string, scene: GlbScene): Promise<void> {
  const { floats, meshes } = glbSceneSize(scene);
  // each first call from a collected heap, neither side's answer held (RUST.md, rule 6)
  const tsFirst = await firstCall(() => undefined, () => glbBytes(scene));
  let modFirst: number;
  try {
    modFirst = await firstCall(() => wasm.use(MODULE), () => wasm.strict(5, scene));
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      console.log(`     ${drawing}: handed to the TypeScript (${e.message.slice(0, 60)})`);
      return;
    }
    throw e;
  }
  if (!same(wasm.strict(5, scene) as Uint8Array, glbBytes(scene))) fail(`${drawing}: the module's bytes differ from the TypeScript's`);
  const ts = best(() => glbBytes(scene));
  const mod = best(() => wasm.strict(5, scene));
  rows.push({ drawing, floats, meshes, tsFirst, ts, modFirst, mod, routed: moduleWritesGlb(floats, meshes) });
}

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

// public samples: every layer of each drawing that reads
const samples: { name: string; doc: VwxDocument }[] = [];
for (const path of walk(ROOT)) {
  try {
    const doc = openVwx(new Uint8Array(readFileSync(path)), path.split("/").pop()!).doc;
    doc.layers();
    samples.push({ name: path.slice(ROOT.length + 1), doc });
  } catch {
    // not a drawing this package reads
  }
}
let routedSame = 0;
for (const { name, doc } of samples) {
  const layers = new Set(doc.layers().map((l) => l.id));
  const scene = gatherGlb(doc, layers);
  await time(name, scene);
  // the routed export against the TypeScript's
  await wasm.use(MODULE);
  const routed = exportGlb(doc, layers);
  if (!same(routed, glbBytes(scene))) fail(`${name}: exportGlb routed differs from the TypeScript`);
  else routedSame++;
}

// made-up scenes over the gate's window: 512 to 8,192 numbers a mesh, over 1 to 1,000 meshes (the gate decides which
// of them the module writes; every one is timed, so the gate's edges are the measurements' edges)
for (const meshes of [1, 3, 10, 30, 100, 300, 1000]) {
  for (const perMesh of [512, 1024, 2048, 4096, 8192]) {
    await time(`made-up ${meshes} meshes of ${perMesh} numbers`, madeUp(meshes, perMesh));
  }
}

const f = (x: number): string => x.toFixed(2);
console.log("| drawing | meshes | numbers | numbers a mesh | TS writer first / warm | module first / warm | route |");
console.log("|---|---|---|---|---|---|---|");
for (const r of rows) {
  console.log(`| ${r.drawing} | ${r.meshes.toLocaleString("en")} | ${r.floats.toLocaleString("en")} | ${Math.round(r.floats / Math.max(1, r.meshes)).toLocaleString("en")} | ${f(r.tsFirst)} / ${f(r.ts)} | ${f(r.modFirst)} / ${f(r.mod)} | ${r.routed ? "module" : "TypeScript"} |`);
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
console.log(failures ? `${failures} failures` : `all gltfExportRoute checks pass (${rows.length} scenes timed, ${rows.filter((r) => r.routed).length} routed; ${routedSame} routed drawings the same as the TypeScript)`);
if (failures) process.exit(1);
