// Paired timing of operation 462 against the TypeScript's whole path (G6c14 step 5): on each public project, the TypeScript
// (readArchicad, archicadSetup, archicadWalls, the stages after them, the frame stages and archicadObjects, no module in
// use) and one module call (operation 462) alternate in the same process, five rounds, and the best of each is reported
// with the ratio module / TypeScript. The structure and library reads are timed the same way: the TypeScript's readStructure
// and readLibParts against operation 463's stops 17 and 18 (the module's pair, per round, then best). The load average is
// printed before and after. The machine is shared: the numbers are for comparison within one run, not for routing.
// Run from web/:  npx tsx packages/archicad/src/archicadPairedTiming.check.ts </dev/null
// Exits 1 when a run hands the file to the TypeScript (counted as a FAIL), else 0.

import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { homedir, loadavg } from "node:os";
import { join } from "node:path";
import { NO_WASM } from "@rodeo.build/format";
import type { BuildingObject } from "@rodeo.build/vwx/building";
import { archicadBeamsColumns, archicadMeshesMorphs, archicadObjects, archicadOpenings, archicadRoofs, archicadSetup, archicadShells, archicadSlabs, archicadStairsRailings, archicadWalls } from "./building.ts";
import { ARCHICAD_CLASSES, readArchicad } from "./read.ts";
import { LIBPART_CONTENT_CLASS, readLibParts } from "./libparts.ts";
import { readStructure } from "./structure.ts";
import { readObjects } from "./objects.ts";
import { wasm } from "./wasm.ts";

const WANTED = [...ARCHICAD_CLASSES, LIBPART_CONTENT_CLASS];
const ROUNDS = 5;
let failures = 0;

const compiled = await WebAssembly.compile(readFileSync(new URL("../archicad.wasm", import.meta.url)));
await wasm.use(compiled);
if (!wasm.inUse()) throw new Error("archicad.wasm does not start");

const SETUP_PALETTE = (c: { r: number; g: number; b: number }): number => (Math.round(c.r) * 3 + Math.round(c.g) * 5 + Math.round(c.b) * 7) % 256;
const projects = (() => {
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

// the six public projects: the Packt, Kuvbur and Graphisoft files (the same six as the phases check)
const SIX = ["CH03_Result.pln", "DEMO.pln", "Pavilion_Final.pla", "test_26.pln", "test_27.pln", "test_28.pln"];

/** The TypeScript's whole path from the bytes, timed: the read, then the stages, then archicadObjects. */
async function tsWhole(bytes: Uint8Array): Promise<number> {
  await wasm.use(null);
  const a = performance.now();
  const arch = await readArchicad(async (off: number, len: number) => bytes.subarray(off, off + len), bytes.length);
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
  archicadObjects(arch, setup, out, () => {}, { fillPattern: 0 }, stage.hosts, stage.moduleCopyWalls, stairsDrawn);
  const t = performance.now() - a;
  await wasm.use(compiled);
  return t;
}

/** The TypeScript's structure and library reads on the same objects, timed (the read of the objects is not included). */
async function tsReads(bytes: Uint8Array): Promise<number> {
  await wasm.use(null);
  const objects = await readObjects(async (off: number, len: number) => bytes.subarray(off, off + len), bytes.length, new Set(WANTED));
  const a = performance.now();
  readStructure(objects);
  readLibParts(objects);
  const t = performance.now() - a;
  await wasm.use(compiled);
  return t;
}

const ms = (t: number): string => t.toFixed(1);
for (const path of projects.filter((p) => SIX.includes(p.split("/").pop() ?? ""))) {
  const name = path.split("/").pop() ?? path;
  const bytes = new Uint8Array(readFileSync(path));
  const load0 = loadavg()[0].toFixed(1);
  const whole = wasm.call(462, { wanted: WANTED, file: bytes });
  if (whole === NO_WASM) {
    console.log(`FAIL ${name}: the module hands the file to the TypeScript`);
    failures++;
    continue;
  }
  const modWhole: number[] = [];
  const tsWholeT: number[] = [];
  const modLib17: number[] = [];
  const modLib18: number[] = [];
  const tsLib: number[] = [];
  for (let r = 0; r < ROUNDS; r++) {
    tsWholeT.push(await tsWhole(bytes));
    let b = performance.now();
    wasm.call(462, { wanted: WANTED, file: bytes });
    modWhole.push(performance.now() - b);
    tsLib.push(await tsReads(bytes));
    b = performance.now();
    wasm.call(463, { wanted: WANTED, file: bytes, stop: 17 });
    const s17 = performance.now() - b;
    modLib17.push(s17);
    b = performance.now();
    wasm.call(463, { wanted: WANTED, file: bytes, stop: 18 });
    modLib18.push(performance.now() - b);
  }
  const best = (xs: number[]) => Math.min(...xs);
  const tw = best(tsWholeT), mw = best(modWhole), tl = best(tsLib), ml = best(modLib18) - best(modLib17);
  console.log(`paired ${name} (${(bytes.length / 1048576).toFixed(1)} MB, ${ROUNDS} rounds, load average ${load0} before, ${loadavg()[0].toFixed(1)} after): whole op 462 module ${ms(mw)} ms, TypeScript ${ms(tw)} ms, ratio ${(mw / tw).toFixed(2)}; structure and library reads module ${ms(ml)} ms (best stop 18 less best stop 17), TypeScript ${ms(tl)} ms, ratio ${(ml / tl).toFixed(2)}`);
  console.log(`  per round, module / TypeScript whole: ${modWhole.map((m, i) => (m / tsWholeT[i]).toFixed(2)).join(" ")}`);
}
process.exit(failures ? 1 : 0);
