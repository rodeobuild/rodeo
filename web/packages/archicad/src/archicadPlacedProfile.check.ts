// Profiles the TypeScript's whole-file path for the placed objects (G6c14 step 1): reads one public project with no module in
// use, then runs the walls, the stages after them, the frame stages and archicadObjects N times (a fresh setup each time, as
// operation 462 does), timing each call of archicadObjects. Run it under the V8 sampler to see where the placed stage's time
// goes (the profile is written by node, not by this file):
//   cd web && node --cpu-prof --cpu-prof-dir=<scratch dir> --import tsx packages/archicad/src/archicadPlacedProfile.check.ts <file> [N]
// It prints the mean and best archicadObjects time, and the lib-object and run counts, so the sampler's totals can be read
// against the same work. It has no pass/fail: it is a measuring probe, and it exits 0 when the file reads.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { objectRunKey, archicadBeamsColumns, archicadMeshesMorphs, archicadObjects, archicadOpenings, archicadRoofs, archicadSetup, archicadShells, archicadSlabs, archicadStairsRailings, archicadWalls } from "./building.ts";
import { decodeArchicad, type ArchicadRead } from "./read.ts";
import { readObjects } from "./objects.ts";
import { ARCHICAD_CLASSES } from "./read.ts";
import { LIBPART_CONTENT_CLASS } from "./libparts.ts";
import { wasm } from "./wasm.ts";
import type { BuildingObject } from "@rodeo.build/vwx/building";

await wasm.use(null);
// with no file named, the public test_26.pln if it is among the local samples (a sweep of every check runs it so)
const defaultPath = (): string | null => {
  const root = `${homedir()}/Desktop/openvwx-scratch/version-samples`;
  const walk = (dir: string): string | null => {
    if (!existsSync(dir)) return null;
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) { const f = walk(p); if (f) return f; }
      else if (name === "test_26.pln") return p;
    }
    return null;
  };
  return walk(root);
};
const path = process.argv[2] ?? defaultPath();
const N = Number(process.argv[3] ?? 20);
if (!path) {
  console.log("archicadPlacedProfile: skipped (no file named and test_26.pln is not among the local samples)");
  process.exit(0);
}
const bytes = new Uint8Array(readFileSync(path));
const SETUP_PALETTE = (c: { r: number; g: number; b: number }): number => (Math.round(c.r) * 3 + Math.round(c.g) * 5 + Math.round(c.b) * 7) % 256;
const WANTED = new Set([...ARCHICAD_CLASSES, LIBPART_CONTENT_CLASS]);
const range = async (off: number, len: number) => bytes.subarray(off, off + len);

const objects = await readObjects(range, bytes.length, WANTED);
const arch: ArchicadRead = decodeArchicad(objects);
const libObjects = arch.libparts?.objects?.length ?? 0;
const libLamps = arch.libparts?.lamps?.length ?? 0;
console.log(`file ${path.split("/").pop()}: library objects ${libObjects}, lamps ${libLamps}, library ${arch.library ? "present" : "absent"}`);

const times: number[] = [];
for (let i = 0; i < N; i++) {
  const setup = archicadSetup(arch, SETUP_PALETTE);
  const out: BuildingObject[] = [];
  const stage = archicadWalls(arch, setup, out);
  const { slabs, slabAt } = archicadSlabs(arch, setup);
  const cutters = archicadOpenings(arch, setup, stage.walls, stage.hosts, slabs, slabAt, out);
  archicadRoofs(arch, setup, out, cutters, () => {});
  archicadMeshesMorphs(arch, setup, out);
  archicadShells(arch, setup, out);
  archicadBeamsColumns(arch, setup, out, () => {});
  const { stairsDrawn } = archicadStairsRailings(arch, setup, () => {});
  const a = performance.now();
  archicadObjects(arch, setup, out, () => {}, { fillPattern: 0 }, stage.hosts, stage.moduleCopyWalls, stairsDrawn);
  times.push(performance.now() - a);
}
// the module's whole call (operation 462) N times on the same bytes, when the fourth argument is "module" (the sampler then
// shows the wasm functions; the module's own phases come from operation 463 in archicadBuildingPhasesWasm.check.ts)
if (process.argv[4] === "module") {
  const compiled = await WebAssembly.compile(readFileSync(new URL("../archicad.wasm", import.meta.url)));
  await wasm.use(compiled);
  const WANTED_ARR = [...WANTED];
  const mt: number[] = [];
  for (let i = 0; i < N; i++) {
    const a = performance.now();
    wasm.call(process.argv[5] === "placed" ? 463 : 462, process.argv[5] === "placed" ? { wanted: WANTED_ARR, file: bytes, stop: 15 } : { wanted: WANTED_ARR, file: bytes });
    mt.push(performance.now() - a);
  }
  console.log(`module ${process.argv[5] === "placed" ? "stop 15" : "operation 462"} over ${N} calls: best ${Math.min(...mt).toFixed(2)} ms`);
  process.exit(0);
}
// what the placed stage pays for each object's run key before any library is read: objectRunKey (JSON.stringify of its params)
const placedObjects = [...arch.libparts.objects, ...arch.libparts.lamps];
const withPart = placedObjects.filter((o) => o.libPart).length;
const keyTimes: number[] = [];
for (let i = 0; i < N; i++) {
  const a = performance.now();
  for (const o of placedObjects) objectRunKey(o);
  keyTimes.push(performance.now() - a);
}
console.log(`placed objects and lamps ${placedObjects.length} (with a library part ${withPart}); objectRunKey over all of them: best ${Math.min(...keyTimes).toFixed(3)} ms`);
const best = Math.min(...times);
const mean = times.reduce((s, x) => s + x, 0) / times.length;
console.log(`archicadObjects over ${N} calls: best ${best.toFixed(2)} ms, mean ${mean.toFixed(2)} ms`);
