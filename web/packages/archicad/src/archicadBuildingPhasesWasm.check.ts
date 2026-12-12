// Times each phase of archicad.wasm's whole-file walls path (operation 462, ../rust/src/building_walls.rs) against the
// TypeScript's matching phase, on the six public projects, warm, best of five. Both gather the same classes (the
// readArchicad set, sent as `wanted`). The module has no clock: operation 463
// (the same calls as 462, stopped after stage k, each answering a count) gives the phase as stop k minus stop k-1; stop 0
// is the copy of the file in. The copy out is operation 462's time less stop 7's (the result built and sent back). The
// TypeScript side times the same phases on readObjects, readAttributes, readConstruction, the classifications and
// properties, the rest of decodeArchicad, archicadSetup and archicadWalls. Each stop is checked against the TypeScript's
// counts (walls, bodies, hosts) so a stop that stops at the wrong place fails. Run from web/:
//   npx tsx packages/archicad/src/archicadBuildingPhasesWasm.check.ts </dev/null
// A count that differs, a hand-off to the TypeScript, or a throw is reported and fails the check.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { NO_WASM } from "@rodeo.build/format";
import type { BuildingObject } from "@rodeo.build/vwx/building";
import { archicadBeamsColumns, archicadCurtainWalls, archicadMeshesMorphs, archicadOpenings, archicadRoofs, archicadSetup, archicadSlabs, archicadStairsRailings, archicadWalls } from "./building.ts";
import { readAttributes } from "./attributes.ts";
import { readClassifications } from "./classifications.ts";
import { readConstruction } from "./construction.ts";
import { ARCHICAD_CLASSES, decodeArchicad, type ArchicadRead } from "./read.ts";
import { readProperties } from "./properties.ts";
import { readObjects, type ObjectsByClass } from "./objects.ts";
import { LIBPART_CONTENT_CLASS } from "./libparts.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const wasmBytes = readFileSync(new URL("../archicad.wasm", import.meta.url));
await wasm.use(wasmBytes);
check(wasm.inUse(), `archicad.wasm starts (${wasmBytes.length.toLocaleString("en")} bytes)`);

const SETUP_PALETTE = (c: { r: number; g: number; b: number }): number => (Math.round(c.r) * 3 + Math.round(c.g) * 5 + Math.round(c.b) * 7) % 256;
const WANTED_ARR = [...ARCHICAD_CLASSES, LIBPART_CONTENT_CLASS];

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

const tsRange = (bytes: Uint8Array) => async (off: number, len: number) => bytes.subarray(off, off + len);

const best = (times: number[]): number => Math.min(...times);
const ms = (t: number): string => `${t.toFixed(1)}`;
const now = (): number => performance.now();

/** One TypeScript pass over the bytes, each phase timed: the objects, the decoders, setup and walls. */
async function tsPass(bytes: Uint8Array): Promise<{ t: Record<string, number>; wallsOnly: [number, number, number]; counts: [number, number, number] }> {
  const t: Record<string, number> = {};
  let a = now();
  const objects: ObjectsByClass = await readObjects(tsRange(bytes), bytes.length, new Set(WANTED_ARR));
  t.objects = now() - a;
  a = now();
  readAttributes(objects);
  t.attributes = now() - a;
  a = now();
  readConstruction(objects);
  t.construction = now() - a;
  a = now();
  readClassifications(objects);
  readProperties(objects);
  t.classProps = now() - a;
  a = now();
  const arch: ArchicadRead = decodeArchicad(objects);
  t.decodeAll = now() - a;
  a = now();
  const setup = archicadSetup(arch, SETUP_PALETTE);
  t.setup = now() - a;
  a = now();
  const out: BuildingObject[] = [];
  const stage = archicadWalls(arch, setup, out);
  t.walls = now() - a;
  const wallsOnly: [number, number, number] = [stage.walls.length, out.length, stage.hosts.size];
  // the stages after the walls (what operation 462 now answers too): their objects are counted with the walls'
  const { slabs, slabAt } = archicadSlabs(arch, setup);
  const roofCutters = archicadOpenings(arch, setup, stage.walls, stage.hosts, slabs, slabAt, out);
  archicadRoofs(arch, setup, out, roofCutters, () => {});
  archicadMeshesMorphs(arch, setup, out);
  // the frame stages after them (beams and columns, stairs and railings, curtain walls), as operation 462 answers them
  archicadBeamsColumns(arch, setup, out, () => {});
  archicadStairsRailings(arch, setup, () => {});
  archicadCurtainWalls(arch, setup, out, new Map(), () => null);
  return { t, wallsOnly, counts: [stage.walls.length, out.length, stage.hosts.size] as [number, number, number] };
}

const STOPS = 9;
const counts = (v: any): [number, number, number] => [v.walls.length, v.objects.length, v.hosts.size];

for (const path of projects) {
  const name = path.split("/").pop() ?? path;
  const bytes = new Uint8Array(readFileSync(path));
  const mb = (bytes.length / 1048576).toFixed(1);

  // the module's answer at each stop, once, against the TypeScript's counts
  const whole = wasm.call(462, { wanted: WANTED_ARR, file: bytes }) as any;
  if (whole === NO_WASM) {
    check(false, `${name}: the module hands the file to the TypeScript (operation 462)`);
    continue;
  }
  const tsOnce = await tsPass(bytes);
  check(JSON.stringify(counts(whole)) === JSON.stringify(tsOnce.counts), `${name}: operation 462 makes the TypeScript's walls, bodies and hosts (${tsOnce.counts.join(", ")})`);
  for (let s = 0; s < STOPS - 1; s++) {
    const v = wasm.call(463, { wanted: WANTED_ARR, file: bytes, stop: s });
    if (v === NO_WASM) {
      check(false, `${name}: stop ${s} hands the file to the TypeScript`);
      break;
    }
    if (s === 7) {
      const want = tsOnce.wallsOnly[0] + tsOnce.wallsOnly[1] + tsOnce.wallsOnly[2];
      check(v === want, `${name}: stop 7 counts the walls, bodies and hosts the TypeScript makes (${want})`);
    }
  }
  const full = wasm.call(463, { wanted: WANTED_ARR, file: bytes, stop: 8 }) as any;
  check(JSON.stringify(counts(full)) === JSON.stringify(tsOnce.counts), `${name}: stop 8 is operation 462's answer`);

  // warm: best of five for every phase, interleaved
  const tsT: Record<string, number[]> = {};
  const modT: number[][] = Array.from({ length: STOPS }, () => []);
  const wholeT: number[] = [];
  for (let i = 0; i < 5; i++) {
    const pass = await tsPass(bytes);
    for (const [k, v] of Object.entries(pass.t)) (tsT[k] ??= []).push(v);
    for (let s = 0; s < STOPS; s++) {
      const a = now();
      wasm.call(463, { wanted: WANTED_ARR, file: bytes, stop: s });
      modT[s].push(now() - a);
    }
    const b = now();
    wasm.call(462, { wanted: WANTED_ARR, file: bytes });
    wholeT.push(now() - b);
  }
  const m = modT.map(best);
  const phase = (k: number) => m[k] - m[k - 1];
  const tsBest = Object.fromEntries(Object.entries(tsT).map(([k, v]) => [k, best(v)]));
  const tsTotal = tsBest.objects + tsBest.attributes + tsBest.construction + tsBest.classProps + (tsBest.decodeAll - tsBest.attributes - tsBest.construction - tsBest.classProps) + tsBest.setup + tsBest.walls;
  const rest = tsBest.decodeAll - tsBest.attributes - tsBest.construction - tsBest.classProps;

  console.log(`phases ${name} (${mb} MB, warm, best of five, ms)`);
  console.log(`  TypeScript: readObjects ${ms(tsBest.objects)}, attributes ${ms(tsBest.attributes)}, construction ${ms(tsBest.construction)}, classifications+properties ${ms(tsBest.classProps)}, other decoders ${ms(rest)}, archicadSetup ${ms(tsBest.setup)}, archicadWalls ${ms(tsBest.walls)}; read+setup+walls ${ms(tsTotal)}`);
  console.log(`  module:     copy in ${ms(m[0])}, objectsInFile ${ms(phase(1))}, attributes ${ms(phase(2))}, classifications+properties ${ms(phase(3))}, construction ${ms(phase(4))}, construction_value ${ms(phase(5))}, Setup ${ms(phase(6))}, walls ${ms(phase(7))}, result built and copied out ${ms(m[8] - m[7])}; whole call (operation 462) ${ms(best(wholeT))}`);
  console.log(`  module stops (cumulative): ${m.map((x) => x.toFixed(1)).join(" / ")}`);
}

process.exit(failures ? 1 : 0);
