// Checks archicad.wasm's whole-file path (operation 462, ../rust/src/building_walls.rs) against the TypeScript: the file's
// bytes read by the crate's own readers (objects, attributes, classifications, properties, construction), then the setup, the
// walls stage, the stages after it (slabs, openings, roofs, meshes and morphs), the beams, stairs and railings, and then
// archicadObjects (the curtain walls, doors and windows, skylights, placed objects and the tail: its objects, drawing and
// state), against readArchicad + archicadBuilding's order through archicadObjects on the same bytes, to the bit (differ). The
// TypeScript side runs with no module in use (wasm.use(null)), so its runs are the TypeScript's own, not the module's.
// Each public project is timed both ways, cold (the first call on that project) and warm (best of five). Run from web/:
//   npx tsx packages/archicad/src/archicadBuildingFileWasm.check.ts </dev/null
// The pens' colours are the check palette (SETUP_PALETTE, below), which the module also computes when none is sent.
// A difference, a hand-off to the TypeScript, or a throw is reported and fails the check.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ, NO_WASM } from "@rodeo.build/format";
import type { BuildingObject } from "@rodeo.build/vwx/building";
import { archicadBeamsColumns, archicadMeshesMorphs, archicadObjects, archicadOpenings, archicadRoofs, archicadSetup, archicadShells, archicadSlabs, archicadStairsRailings, archicadWalls, splitMeshSurfaces, type DrawFn } from "./building.ts";
import { ARCHICAD_CLASSES, readArchicad, type ArchicadRead } from "./read.ts";
import { LIBPART_CONTENT_CLASS } from "./libparts.ts";
import { wasm } from "./wasm.ts";

/** The classes the TypeScript's readArchicad gathers (its readObjects set), sent to operation 462 as its `wanted` list. */
const WANTED = [...ARCHICAD_CLASSES, LIBPART_CONTENT_CLASS];

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const wasmBytes = readFileSync(new URL("../archicad.wasm", import.meta.url));
const compiled = await WebAssembly.compile(wasmBytes);
await wasm.use(compiled);
check(wasm.inUse(), `archicad.wasm starts (${wasmBytes.length.toLocaleString("en")} bytes)`);

const SETUP_PALETTE = (c: { r: number; g: number; b: number }): number => (Math.round(c.r) * 3 + Math.round(c.g) * 5 + Math.round(c.b) * 7) % 256;

const setupProjects = (() => {
  const root = `${homedir()}/Desktop/openvwx-scratch/version-samples`;
  const found: string[] = [];
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(pla|pln)$/i.test(name)) found.push(p);
    }
  };
  for (const d of [join(root, "pln"), join(root, "plan")]) if (existsSync(d)) walk(d);
  return found.sort();
})();

/** readArchicad over the file's bytes in memory: the same range reads the editor's import makes. */
function tsRead(bytes: Uint8Array): Promise<ArchicadRead> {
  return readArchicad(async (off: number, len: number) => bytes.subarray(off, off + len), bytes.length);
}

/** The TypeScript's whole walls-to-objects path on a read, in archicadBuilding's order to its archicadObjects call: archicadSetup,
 * archicadWalls, the slabs, the openings, the roofs, the meshes and morphs, the shells, the beams and columns, the stairs and
 * railings, then archicadObjects (what operation 462 answers too). */
function tsWalls(arch: ArchicadRead) {
  const setup = archicadSetup(arch, SETUP_PALETTE);
  const objects: BuildingObject[] = [];
  const stage = archicadWalls(arch, setup, objects);
  const { slabs, slabAt } = archicadSlabs(arch, setup);
  const roofCutters = archicadOpenings(arch, setup, stage.walls, stage.hosts, slabs, slabAt, objects);
  const drawing: unknown[] = [];
  archicadRoofs(arch, setup, objects, roofCutters, (storey, category, shape) => drawing.push({ storey, category, shape, attrs: { fillPattern: 0 } }));
  const meshSurfaces = archicadMeshesMorphs(arch, setup, objects);
  archicadShells(arch, setup, objects);
  // the frame stages after them
  const draw: DrawFn = (storey, category, shape, attrs) => drawing.push({ storey, category, shape, attrs });
  archicadBeamsColumns(arch, setup, objects, draw);
  const { stairsDrawn } = archicadStairsRailings(arch, setup, draw);
  // archicadObjects: the curtain walls, the doors and windows, the skylights, the placed objects and the tail
  archicadObjects(arch, setup, objects, draw, { fillPattern: 0 }, stage.hosts, stage.moduleCopyWalls, stairsDrawn);
  // the meshes' surfaces split, as the module's stages split them with no solid operations (and archicadBuilding before its drafting)
  splitMeshSurfaces(objects, meshSurfaces);
  return { walls: stage.walls, objects, hosts: stage.hosts, moduleCopyWalls: stage.moduleCopyWalls, slabs, slabAt, drawing, setup };
}

function stripAlong(h: any): any {
  const { along: _along, ...rest } = h;
  return rest;
}

/** The first difference between the module's answer and the TypeScript's, or "" when none. */
function firstDifference(mod: any, ts: ReturnType<typeof tsWalls>): string {
  const parts: [string, unknown, unknown][] = [
    ["walls", mod.walls, ts.walls],
    ["objects", mod.objects, ts.objects],
    ["hosts", [...mod.hosts], [...ts.hosts].map(([g, h]) => [g, stripAlong(h)])],
    ["moduleCopyWalls", mod.moduleCopyWalls, [...ts.moduleCopyWalls]],
    ["slabs", mod.slabs, ts.slabs],
    ["slabAt", [...mod.slabAt], [...ts.slabAt]],
    ["drawing", mod.drawing, ts.drawing],
    ["categories", mod.state.categories, ts.setup.categories],
    ["skipped", mod.state.skipped, ts.setup.skipped],
    ["approximated", [...mod.state.approximated], [...ts.setup.approximated]],
    ["lineCounts", mod.state.lineCounts, ts.setup.lineCounts],
    ["symbolBudget", mod.state.symbolBudget, { left: ts.setup.symbolBudget.left }],
  ];
  for (const [name, got, want] of parts) {
    const d = differ(got, want);
    if (d) return `${name}: ${d}`;
  }
  return "";
}

const best = (times: number[]): number => Math.min(...times);
const ms = (t: number): string => `${t.toFixed(1)} ms`;

for (const path of setupProjects) {
  const name = path.split("/").pop() ?? path;
  const bytes = new Uint8Array(readFileSync(path));

  // cold: the first call on this project, each way (the TypeScript with no module in use)
  await wasm.use(null);
  let t = performance.now();
  const arch = await tsRead(bytes);
  const readCold = performance.now() - t;
  t = performance.now();
  const ts = tsWalls(arch);
  const stagesCold = performance.now() - t;
  await wasm.use(compiled);
  t = performance.now();
  const mod = wasm.call(462, { wanted: WANTED, file: bytes }) as any;
  const modCold = performance.now() - t;

  if (mod === NO_WASM) {
    check(false, `${name}: the module hands the file to the TypeScript (operation 462)`);
    continue;
  }
  const diff = firstDifference(mod, ts);
  check(diff === "", `${name}: the file's walls agree with the TypeScript (${ts.walls.length} walls, ${ts.objects.length} bodies, ${ts.hosts.size} hosts)${diff ? ` first difference ${diff}` : ""}`);
  // every class sent (no wanted list) gives the same answer: the list only leaves out what the walls never read
  const all = wasm.call(462, { file: bytes }) as any;
  const diffAll = firstDifference(all, ts);
  check(diffAll === "", `${name}: with every class gathered the walls agree too${diffAll ? ` first difference ${diffAll}` : ""}`);

  // warm: best of five each way
  const readTimes: number[] = [];
  const stageTimes: number[] = [];
  const modTimes: number[] = [];
  for (let i = 0; i < 5; i++) {
    await wasm.use(null);
    const a = performance.now();
    const read = await tsRead(bytes);
    readTimes.push(performance.now() - a);
    const s0 = performance.now();
    tsWalls(read);
    stageTimes.push(performance.now() - s0);
    await wasm.use(compiled);
    const b = performance.now();
    wasm.call(462, { wanted: WANTED, file: bytes });
    modTimes.push(performance.now() - b);
  }
  console.log(`time ${name} (${(bytes.length / 1048576).toFixed(1)} MB): TypeScript read cold ${ms(readCold)}, warm ${ms(best(readTimes))}; setup, walls, the stages, the beams, stairs and archicadObjects cold ${ms(stagesCold)}, warm ${ms(best(stageTimes))}; module operation 462 one call cold ${ms(modCold)}, warm ${ms(best(modTimes))}`);
}

process.exit(failures ? 1 : 0);
