// Times readV8MeshSurfaces (a V8 model's mesh faces) in TypeScript and in dgn.wasm's operation 41, on grids of 8 to
// 178,802 triangles, and checks the routed reader (readV8MeshSurfacesRouted, routed from MODULE_MIN_BYTES) against the
// TypeScript. Each first call is the median of FIRSTS fresh processes: a child built from this file by esbuild and run
// by plain node, the module handed over and not warmed, the call timed from a collected heap. Warm is the best of three
// batches in this process. The routed size must win on both; the check fails when the module loses there.
// Run from web/: node --expose-gc --import tsx packages/dgn/src/dgnV8MeshRoute.check.ts </dev/null

import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { differ, NO_WASM } from "@rodeo.build/format";
import { listBytesOf, MODULE_MIN_BYTES, readV8MeshSurfaces, readV8MeshSurfacesRouted, v8MeshReadOf, type V8MeshElement } from "./dgnV8Mesh.ts";
import { wasm } from "./wasm.ts";

const MODULE_PATH = fileURLToPath(new URL("../dgn.wasm", import.meta.url));
const SELF = fileURLToPath(import.meta.url);
/** a grid of side x side vertices: 2 (side - 1)^2 triangles */
const SIDES = [3, 6, 12, 24, 48, 96, 200, 300];
/** first calls: this many fresh processes a side, the median kept */
const FIRSTS = Number(process.env.ROUTE_FIRSTS ?? 3);
/** a warm or first call within this many ms of the TypeScript's counts as level */
const LEVEL_MS = 0.05;

/** A matrix data element as the reader takes it: a 120-byte header (the count at 104), the values, 4 spare bytes. */
function matrixData(type: number, values: readonly number[]): Uint8Array {
  const width = type === 103 ? 8 : 4;
  const out = new Uint8Array(120 + values.length * width + 4);
  const v = new DataView(out.buffer);
  v.setUint32(104, values.length, true);
  values.forEach((x, i) => (width === 8 ? v.setFloat64(120 + i * 8, x, true) : v.setInt32(120 + i * 4, x, true)));
  return out;
}

/** A side x side grid of vertices (in UORs) with its face loops: one mesh element, as v8MeshesOf makes them. */
function gridMesh(side: number): V8MeshElement[] {
  const coords: number[] = [];
  for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) coords.push(x * 1000, y * 1000, Math.sin(x * 0.1) * 500);
  const loops: number[] = [];
  const vertex = (x: number, y: number): number => y * side + x + 1;
  for (let y = 0; y < side - 1; y++)
    for (let x = 0; x < side - 1; x++) {
      loops.push(vertex(x, y), vertex(x + 1, y), vertex(x + 1, y + 1), 0);
      loops.push(vertex(x, y), vertex(x + 1, y + 1), vertex(x, y + 1), 0);
    }
  return [
    {
      style: 1,
      lists: [
        { tag: 2, type: 103, bytes: matrixData(103, coords) },
        { tag: 1, type: 102, bytes: matrixData(102, loops) },
      ],
    } as V8MeshElement,
  ];
}

// ---- the child: one first call, in a fresh process ------------------------------------------------------------------

if (process.argv[2] === "child") {
  const [side, mode, modulePath] = process.argv.slice(3);
  const meshes = gridMesh(Number(side));
  if (mode === "module") await wasm.use(readFileSync(modulePath!));
  (globalThis as { gc?: () => void }).gc?.();
  const s = performance.now();
  if (mode === "ts") readV8MeshSurfaces(meshes, 1000);
  else {
    const answer = wasm.call(41, [meshes, 1000]);
    if (answer === NO_WASM) throw new Error("the module handed the mesh to the TypeScript");
    v8MeshReadOf(answer);
  }
  console.log(JSON.stringify({ ms: performance.now() - s }));
} else {
  await parent();
}

async function parent(): Promise<void> {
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

  // the child, bundled by esbuild (as the route checks of the other packages run theirs)
  const scratch = mkdtempSync(join(tmpdir(), "dgn-mesh-route-"));
  const child = join(scratch, "child.mjs");
  // esbuild as web/ has it (vite's), named at run time: it is not a dependency of the package
  const ESBUILD = "esbuild";
  const esbuild = (await import(ESBUILD)) as { buildSync(o: object): unknown };
  esbuild.buildSync({ entryPoints: [SELF], bundle: true, platform: "node", format: "esm", outfile: child, tsconfig: fileURLToPath(new URL("../../../tsconfig.json", import.meta.url)), logLevel: "warning" });

  /** The median of FIRSTS first calls, each in a fresh process. */
  const freshFirst = (mode: "ts" | "module", side: number): number => {
    const times: number[] = [];
    for (let k = 0; k < FIRSTS; k++) {
      const out = execFileSync(process.execPath, ["--expose-gc", child, "child", String(side), mode, MODULE_PATH], { encoding: "utf8", maxBuffer: 1 << 20 });
      times.push((JSON.parse(out.trim().split("\n").pop()!) as { ms: number }).ms);
    }
    times.sort((a, b) => a - b);
    return times[Math.floor(times.length / 2)]!;
  };

  await wasm.use(readFileSync(MODULE_PATH));
  const rows: { side: number; tris: number; bytes: number; tsFirst: number; modFirst: number; ts: number; mod: number; routed: boolean }[] = [];
  for (const side of SIDES) {
    const meshes = gridMesh(side);
    const expected = readV8MeshSurfaces(meshes, 1000);
    const d = differ(readV8MeshSurfacesRouted(meshes, 1000), expected);
    if (d) fail(`side ${side}: the routed reader differs from the TypeScript (${d})`);
    const direct = v8MeshReadOf(wasm.strict(41, [meshes, 1000]));
    const d2 = differ(direct, expected);
    if (d2) fail(`side ${side}: operation 41 differs from the TypeScript (${d2})`);
    const bytes = listBytesOf(meshes);
    const ts = warm(() => readV8MeshSurfaces(meshes, 1000));
    const mod = warm(() => v8MeshReadOf(wasm.strict(41, [meshes, 1000])));
    rows.push({ side, tris: (side - 1) ** 2 * 2, bytes, tsFirst: freshFirst("ts", side), modFirst: freshFirst("module", side), ts, mod, routed: bytes >= MODULE_MIN_BYTES });
  }
  rmSync(scratch, { recursive: true, force: true });

  const f = (x: number): string => (x < 10 ? x.toFixed(3) : x.toFixed(1));
  console.log(`MODULE_MIN_BYTES ${MODULE_MIN_BYTES.toLocaleString("en")}; first calls the median of ${FIRSTS} fresh plain-node processes`);
  console.log("| side | triangles | list bytes | TypeScript first / warm (ms) | module first / warm (ms) | routed |");
  console.log("|---|---|---|---|---|---|");
  for (const r of rows) console.log(`| ${r.side} | ${r.tris.toLocaleString("en")} | ${r.bytes.toLocaleString("en")} | ${f(r.tsFirst)} / ${f(r.ts)} | ${f(r.modFirst)} / ${f(r.mod)} | ${r.routed ? "module" : "TypeScript"} |`);
  for (const r of rows) {
    if (!r.routed) continue;
    if (r.mod > r.ts + LEVEL_MS) fail(`side ${r.side}: the module takes ${f(r.mod)} ms warm against ${f(r.ts)}`);
    if (r.modFirst > r.tsFirst + LEVEL_MS) fail(`side ${r.side}: the module's first call takes ${f(r.modFirst)} ms against ${f(r.tsFirst)}`);
  }
  if (!rows.some((r) => r.routed) || !rows.some((r) => !r.routed)) fail("the gate went untested (sizes on both sides of MODULE_MIN_BYTES)");
  console.log(failures ? `${failures} failures` : "all dgnV8MeshRoute checks pass");
  if (failures) process.exit(1);
}
