// Times Export IFC (exportIfcParts: the gate moduleWritesIfc, the gather, and the writer in ifc.wasm's operation 100 or
// in the TypeScript) against the TypeScript alone (exportIfcPartsTs), on every public Vectorworks sample under
// ~/Desktop/openvwx-scratch/version-samples/vwx (all design layers, IFC4) and on made-up terrain over some of them,
// either side of both gates. The routed call is timed three ways:
// - unwarmed: a fresh process's first call with the module handed over and never warmed (the gate MODULE_MESH_FLOATS and
//   MODULE_FLOATS_PER_OBJECT); an input it routes must win on that first call against the TypeScript's;
// - warmed: a fresh process's first call after the module's warm-up (wasm.warmHere, as the editor runs it while Export
//   IFC's version is asked, web/src/app/formatWarm.ts), the gate MODULE_WARM_FLOATS and MODULE_WARM_FLOATS_PER_OBJECT;
//   each input it routes must win against the TypeScript's fresh first call, and warm;
// - reused: this process's first call on a fresh instance of a module compiled and run before (as the slot renews one),
//   from a collected heap, the best of FIRSTS; what the gates route must win so too.
// There is no tolerance: a routed input that loses by any margin FAILs. It also FAILs when the module's text differs
// from the TypeScript's on the same gathered input and GUID pool, when a routed export differs from the TypeScript's
// (GUIDs masked: each draws its own), and when an input either side of a gate is missing.
// Run from web/: node --expose-gc --max-old-space-size=8000 --import tsx packages/ifc/src/ifcExportRoute.check.ts </dev/null
//
// Each first call is timed in its own fresh process, the median of FIRSTS processes a side: the child is this package
// bundled by esbuild and run by plain node (tsx wraps each closure in a helper, which skews small calls), or under tsx
// where esbuild cannot be loaded. The child opens the drawing and reads its meshes and objects (as the editor has them
// when it exports) before the timing; gc() runs just before the call. Warm: the best of three batches, each repeating the
// call until it has run for 20 ms.

import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { HandedToTypeScript } from "@rodeo.build/format";
import { openVwx } from "@rodeo.build/vwx";
import type { VwxDocument } from "@rodeo.build/vwx/types";
import { wasm } from "./wasm.ts";
import {
  exportIfcParts,
  exportIfcPartsTs,
  gatherIfc,
  guidPoolFor,
  ifcLayerObjects,
  ifcMeshFloats,
  MODULE_FLOATS_PER_OBJECT,
  MODULE_MESH_FLOATS,
  MODULE_WARM_FLOATS,
  MODULE_WARM_FLOATS_PER_OBJECT,
  moduleWritesIfc,
  writeIfc,
} from "./write.ts";

const ROOT = process.env.IFC_ROUTE_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/vwx");
const MODULE_PATH = fileURLToPath(new URL("../ifc.wasm", import.meta.url));
const MODULE = await WebAssembly.compile(readFileSync(MODULE_PATH));
const gc = (globalThis as { gc?: () => void }).gc ?? (() => {
  throw new Error("run with node --expose-gc: a first call must start from a collected heap");
});
/** First calls: this many fresh processes a side, the median kept. */
const FIRSTS = Number(process.env.ROUTE_FIRSTS ?? 3);
const NOW = 1700000000000;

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
const masked = (parts: string[]): string => parts.join("").replace(/'[0-9A-Za-z_$]{22}'/g, "'GUID'");

// ---- the drawing: a sample, its meshes replaced by made-up terrain when asked (here and in the child) ----------------

/**
 * The sample at `path`, with its meshes' triangles replaced by a terrain grid of about `terrain` numbers in all, shared
 * corners as a site model has them (none: the sample as it is). A sample with no meshes gets one, on its first top-level
 * object on a design layer. The design layers are the ones written.
 */
const DRAWING = `
function drawing(openVwx, bytes, name, terrain) {
  const base = openVwx(bytes, name).doc;
  const layers = new Set(base.layers().filter((l) => l.kind === "design").map((l) => l.id));
  let doc = base;
  if (terrain > 0) {
    let ms = base.model3d().filter((m) => layers.has(m.layerId));
    if (ms.length === 0) {
      const l = base.layers().find((x) => x.kind === "design" && base.objects(x.id).some((o) => !o.parentId));
      const o = base.objects(l.id).find((x) => !x.parentId);
      ms = [{ objectId: o.id, layerId: l.id, classIndex: o.classIndex ?? 0, triangles: new Float32Array(0), edges: new Float32Array(0), color: "#808080", opacity: 1, texture: -1 }];
    }
    const per = Math.ceil(terrain / ms.length / 18) * 18;
    const side = Math.ceil(Math.sqrt(per / 18));
    const meshes = ms.map((m, k) => {
      const t = new Float32Array(per);
      for (let c = 0, at = 0; at < per; c++, at += 18) {
        const x = (c % side) * 500 + k * side * 500;
        const y = Math.floor(c / side) * 500;
        const z = (dx, dy) => Math.round(1000 * Math.sin((x + dx) / 7000) * Math.cos((y + dy) / 9000));
        t.set([x, y, z(0, 0), x + 500, y, z(500, 0), x + 500, y + 500, z(500, 500), x, y, z(0, 0), x + 500, y + 500, z(500, 500), x, y + 500, z(0, 500)], at);
      }
      return { ...m, triangles: t };
    });
    doc = Object.create(base);
    doc.model3d = () => meshes;
  }
  // what the editor has read when it exports
  doc.model3d();
  for (const id of layers) doc.objects(id);
  return { doc, layers };
}
`;
const drawing = new Function("openVwx", "bytes", "name", "terrain", `${DRAWING}; return drawing(openVwx, bytes, name, terrain);`) as (
  open: typeof openVwx,
  bytes: Uint8Array,
  name: string,
  terrain: number,
) => { doc: VwxDocument; layers: Set<string> };

// ---- the child: one first call, in a fresh process ---------------------------------------------------------------

const SCRATCH = mkdtempSync(join(tmpdir(), "ifc-route-"));
const HERE = fileURLToPath(new URL(".", import.meta.url));
const CHILD = `
import { readFileSync } from "node:fs";
import { openVwx } from ${JSON.stringify(join(HERE, "../../vwx/src/index.ts"))};
import { exportIfcParts, exportIfcPartsTs, ifcLayerObjects, ifcMeshFloats, moduleWritesIfc } from ${JSON.stringify(join(HERE, "write.ts"))};
import { wasm } from ${JSON.stringify(join(HERE, "wasm.ts"))};
${DRAWING}
const [side, path, terrain, modulePath] = process.argv.slice(2);
const { doc, layers } = drawing(openVwx, readFileSync(path), path.split("/").pop(), Number(terrain));
const now = new Date(${NOW});
if (side !== "ts") await wasm.use(readFileSync(modulePath));
if (side === "warmed") wasm.warmHere();
const routed = side !== "ts" && moduleWritesIfc(ifcMeshFloats(doc, layers), ifcLayerObjects(doc, layers));
globalThis.gc();
const s = performance.now();
if (side === "ts") exportIfcPartsTs(doc, layers, "x.vwx", now, "4");
else exportIfcParts(doc, layers, "x.vwx", now, "4");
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

/** The median of FIRSTS first calls, each in a fresh process, and whether the gate routed the drawing there. */
function freshFirst(side: "ts" | "unwarmed" | "warmed", path: string, terrain: number): { ms: number; routed: boolean } {
  const times: number[] = [];
  let routed = false;
  for (let k = 0; k < FIRSTS; k++) {
    const out = execFileSync(process.execPath, ["--expose-gc", "--max-old-space-size=8000", ...childArgs, side, path, String(terrain), MODULE_PATH], { encoding: "utf8", maxBuffer: 1 << 24 });
    const r = JSON.parse(out.trim().split("\n").pop()!) as { ms: number; routed: boolean };
    times.push(r.ms);
    routed = r.routed;
  }
  times.sort((a, b) => a - b);
  return { ms: times[Math.floor(times.length / 2)]!, routed };
}

// ---- the inputs ------------------------------------------------------------------------------------------------

const walk = (d: string): string[] => readdirSync(d).sort().flatMap((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : /\.vwx$/i.test(n) ? [join(d, n)] : []));
const paths = walk(ROOT);
const named = (end: string): string | undefined => paths.find((p) => p.endsWith(end));
const inputs: [path: string, terrain: number][] = paths.map((p) => [p, 0]);
// one solid (the meshes decide), either side of the warm floor and of the cold one
const one = named("2018/Entertainment_Modeling.vwx");
if (one) for (const t of [100, 300, 1000, 2000, 5000, 10_000, 20_000]) inputs.push([one, t]);
// objects with long records and no meshes of their own (the warm gate's per-object measure)
for (const few of [named("2022/Ladybug-Install_windows_vw2022.vwx"), named("vw-2018/ladybug_install_mac_2018.vwx")]) {
  if (few) for (const t of [2000, 3000, 4000, 5000, 20_000]) inputs.push([few, t]);
}
// thousands of objects (both gates' per-object measure)
const many = named("bedlam-floor-plan/floor-plan.vwx");
if (many) for (const t of [30_000, 130_000, 200_000]) inputs.push([many, t]);
const most = named("Ladybug-sample_v2018.vwx");
if (most) for (const t of [320_000, 640_000, 1_000_000]) inputs.push([most, t]);

// ---- timing ------------------------------------------------------------------------------------------------------

interface Row {
  input: string;
  floats: number;
  objects: number;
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
let samples = 0;
let handed = 0;

for (const [path, terrain] of inputs) {
  const name = path.slice(ROOT.length + 1);
  const input = terrain ? `made-up terrain of ${terrain.toLocaleString("en")} numbers on ${name}` : name;
  let doc: VwxDocument;
  let layers: Set<string>;
  try {
    ({ doc, layers } = drawing(openVwx, readFileSync(path), path.split("/").pop()!, terrain));
  } catch {
    continue;
  }
  if (!terrain) samples++;
  const floats = ifcMeshFloats(doc, layers);
  const objects = ifcLayerObjects(doc, layers);
  const now = new Date(NOW);
  // the module's text, on the same gathered input and GUID pool as the TypeScript's
  const gathered = gatherIfc(doc, layers, "x.vwx", now, "4", null);
  gathered.guidPool = guidPoolFor(gathered);
  await wasm.use(MODULE);
  try {
    if ((wasm.strict(100, gathered) as string[]).join("") !== writeIfc(gathered).join("")) fail(`${input}: the module's text differs from the TypeScript's`);
  } catch (e) {
    if (!(e instanceof HandedToTypeScript)) throw e;
    handed++;
  }
  wasm.warmHere();
  if (masked(exportIfcParts(doc, layers, "x.vwx", now, "4")) !== masked(exportIfcPartsTs(doc, layers, "x.vwx", now, "4"))) fail(`${input}: the routed export differs from the TypeScript's`);
  const tsFirst = freshFirst("ts", path, terrain).ms;
  const unwarmed = freshFirst("unwarmed", path, terrain);
  const warmed = freshFirst("warmed", path, terrain);
  let reusedFirst = Infinity;
  for (let k = 0; k < FIRSTS; k++) {
    await wasm.use(MODULE);
    gc();
    const s = performance.now();
    exportIfcParts(doc, layers, "x.vwx", now, "4");
    reusedFirst = Math.min(reusedFirst, performance.now() - s);
  }
  await wasm.use(MODULE);
  wasm.warmHere();
  if (moduleWritesIfc(floats, objects) !== warmed.routed) fail(`${input}: routed here and in the child differ`);
  const mod = warm(() => exportIfcParts(doc, layers, "x.vwx", now, "4"));
  await wasm.use(null);
  const ts = warm(() => exportIfcPartsTs(doc, layers, "x.vwx", now, "4"));
  rows.push({ input, floats, objects, tsFirst, ts, unwarmedFirst: unwarmed.ms, warmedFirst: warmed.ms, reusedFirst, mod, routed: unwarmed.routed, warmRouted: warmed.routed });
}
rmSync(SCRATCH, { recursive: true, force: true });

const f = (x: number): string => x.toFixed(3);
console.log(
  `gates: unwarmed ${MODULE_MESH_FLOATS.toLocaleString("en")} mesh numbers and ${MODULE_FLOATS_PER_OBJECT} an object, warmed ${MODULE_WARM_FLOATS.toLocaleString("en")} and ${MODULE_WARM_FLOATS_PER_OBJECT} an object; first calls the median of ${FIRSTS} fresh processes (${childArgs.length === 1 ? "esbuild bundle, plain node" : "tsx"})`,
);
console.log("| input | mesh numbers | layer objects | TS first / warm (ms) | routed first: unwarmed / warmed / reused (ms) | routed warm | route: unwarmed / warmed |");
console.log("|---|---|---|---|---|---|---|");
for (const r of rows) console.log(`| ${r.input} | ${r.floats.toLocaleString("en")} | ${r.objects.toLocaleString("en")} | ${f(r.tsFirst)} / ${f(r.ts)} | ${f(r.unwarmedFirst)} / ${f(r.warmedFirst)} / ${f(r.reusedFirst)} | ${f(r.mod)} | ${r.routed ? "module" : "TypeScript"} / ${r.warmRouted ? "module" : "TypeScript"} |`);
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
if (!rows.some((r) => r.routed) || !rows.some((r) => !r.routed)) fail("the unwarmed gate went untested (an input either side of it)");
if (!rows.some((r) => r.warmRouted && !r.routed) || !rows.some((r) => !r.warmRouted)) fail("the warm gate went untested (an input either side of it)");
if (samples === 0) fail("no public Vectorworks sample was read");
console.log(
  failures
    ? `${failures} failures`
    : `all ifcExportRoute checks pass (${rows.length} inputs timed, ${samples} public samples, ${rows.filter((r) => r.warmRouted).length} routed warmed, ${rows.filter((r) => r.routed).length} unwarmed; ${handed} handed to the TypeScript)`,
);
if (failures) process.exit(1);
