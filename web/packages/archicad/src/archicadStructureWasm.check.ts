// Checks archicad.wasm's structure slice (the Rust in ../rust: structure.rs, probe 180 so far: beams and columns with
// their segments; the curtain walls, stairs, railings and junctions come next) against the TypeScript, to the bit
// (differ). Run from web/:
//   npx tsx packages/archicad/src/archicadStructureWasm.check.ts </dev/null
// The public projects under ARCHICAD_SAMPLES (default ~/Desktop/openvwx-scratch/version-samples/pln and plan,
// recursively; never committed), read with objectsInFile as they are, and on the projects under 20 MB with a beam or
// a column changed (cut short, a byte flipped) in turn.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ, HandedToTypeScript, NO_WASM } from "@rodeo.build/format";
import { objectsInFile, type ArchicadObject, type ObjectsByClass } from "./objects.ts";
import { readStructure, STRUCTURE_CLASSES, type Structure } from "./structure.ts";
import { objectsFor, wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../archicad.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `archicad.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

/** The result, or the error message, so a TypeScript throw and the module's must match. */
function outcome(f: () => unknown): { value: unknown } | { error: string } {
  try {
    return { value: f() };
  } catch (e) {
    if (e instanceof WebAssembly.RuntimeError) return { error: `trap: ${e.message}` };
    return { error: (e as Error).message };
  }
}

let compared = 0;
let handedOver = 0;
let firstDiff = "";
/** The TypeScript's result and the module's, to the bit: `pick` takes the fields of a readStructure result that the module gives. */
function sameRead(label: string, objects: ObjectsByClass, op: number, pick: (s: Structure) => unknown, rustPick: (r: Record<string, unknown>) => unknown): void {
  compared++;
  const ts = outcome(() => pick(readStructure(objects)));
  let r: unknown;
  try {
    r = wasm.strict(op, objectsFor(objects, STRUCTURE_CLASSES));
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      handedOver++;
      return;
    }
    r = { error: (e as Error).message };
  }
  if (r === NO_WASM) {
    handedOver++;
    return;
  }
  const d = differ(outcome(() => rustPick(r as Record<string, unknown>)), ts);
  if (d && !firstDiff) firstDiff = `${label}: ${d}`;
}

/** The beams and columns of a read: the TypeScript's against the module's, to the bit. */
function sameBeamsAndColumns(label: string, objects: ObjectsByClass): void {
  sameRead(label, objects, 180, (s) => ({ beams: s.beams, columns: s.columns }), (r) => ({ beams: r.beams, columns: r.columns }));
}

/** The curtain walls of a read, the same way. */
let curtainWallsCompared = 0;
function sameCurtainWalls(label: string, objects: ObjectsByClass): void {
  const before = firstDiff;
  sameRead(label, objects, 181, (s) => s.curtainWalls, (r) => (r as unknown as { curtainWalls: unknown }).curtainWalls);
  curtainWallsCompared += readStructure(objects).curtainWalls.length;
  void before;
}

const roots = process.env.ARCHICAD_SAMPLES
  ? [process.env.ARCHICAD_SAMPLES]
  : [join(homedir(), "Desktop/openvwx-scratch/version-samples/pln"), join(homedir(), "Desktop/openvwx-scratch/version-samples/plan")];

function filesUnder(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...filesUnder(p));
    else if (/\.(pla|pln|tpl)$/i.test(name)) out.push(p);
  }
  return out.sort();
}

let seed = 4141;
const rand = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
const int = (n: number): number => Math.floor(rand() * n);

/** A copy of the objects with one object of a class replaced by `obj`. */
function withObject(objects: ObjectsByClass, cls: string, index: number, obj: ArchicadObject): Map<string, ArchicadObject[]> {
  const out = new Map<string, ArchicadObject[]>();
  for (const [c, list] of objects) out.set(c, c === cls ? list.map((o, i) => (i === index ? obj : o)) : [...list]);
  return out;
}

const projects = roots.flatMap(filesUnder);
let largest = { path: "", size: 0 };
let busiest: { objects: ObjectsByClass; members: number; path: string } = { objects: new Map(), members: -1, path: "" };
const BEAM_CLASS = "85d2c2a57c5a684a95549eda9d4556ca";
const COLUMN_CLASS = "85ebe813335aa347a4d41e05296aec7e";
for (const p of projects) {
  const size = statSync(p).size;
  if (size > largest.size) largest = { path: p, size };
}
const wanted = new Set<string>(STRUCTURE_CLASSES);
for (const [i, path] of projects.entries()) {
  const size = statSync(path).size;
  const objects = objectsInFile(readFileSync(path), wanted);
  sameBeamsAndColumns(`file ${i + 1} as read`, objects);
  sameCurtainWalls(`file ${i + 1} as read`, objects);
  const members = (objects.get(BEAM_CLASS)?.length ?? 0) + (objects.get(COLUMN_CLASS)?.length ?? 0);
  if (members > busiest.members) busiest = { objects, members, path };
  if (size < 20 * 1024 * 1024) {
    // a beam or a column changed in turn: cut short, a byte flipped, the same bytes as read
    for (const cls of [...wanted]) {
      const list = objects.get(cls) ?? [];
      if (list.length === 0) continue;
      const tries = Math.min(list.length, 3);
      for (let t = 0; t < tries; t++) {
        const index = int(list.length);
        const o = list[index]!;
        const cut = o.data.subarray(0, Math.max(0, Math.floor(o.data.length * (0.2 + 0.6 * rand()))));
        sameBeamsAndColumns(`file ${i + 1} ${cls} ${index} cut`, withObject(objects, cls, index, { guid: o.guid, data: cut }));
        sameCurtainWalls(`file ${i + 1} ${cls} ${index} cut`, withObject(objects, cls, index, { guid: o.guid, data: cut }));
        const flipped = o.data.slice();
        if (flipped.length) flipped[int(flipped.length)] ^= 0x5a;
        sameBeamsAndColumns(`file ${i + 1} ${cls} ${index} flipped`, withObject(objects, cls, index, { guid: o.guid, data: flipped }));
        sameCurtainWalls(`file ${i + 1} ${cls} ${index} flipped`, withObject(objects, cls, index, { guid: o.guid, data: flipped }));
      }
    }
  }
  if (process.env.ARCHICAD_STRUCTURE_LOG) console.log(`  read ${path}`);
}
check(compared > 0, `compared ${compared} reads of ${projects.length} projects, with ${curtainWallsCompared} curtain walls among the TypeScript results`);
check(firstDiff === "", firstDiff || "module and TypeScript give the same beams, columns and curtain walls");
check(handedOver === 0, `handed to the TypeScript: ${handedOver}`);

if (busiest.members > 0) {
  const { objects, path } = busiest;
  const inputs = objectsFor(objects, wanted);
  const ms = (f: () => unknown): number => {
    const t0 = performance.now();
    f();
    return performance.now() - t0;
  };
  const runs = 20;
  const best = (f: () => unknown): number => Math.min(...Array.from({ length: 3 }, () => ms(() => { for (let k = 0; k < runs; k++) f(); }))) / runs;
  const tsMs = best(() => readStructure(objects));
  const rustMs = best(() => wasm.strict(180, inputs));
  console.log(`time on the project with the most beams and columns (${busiest.members} of them, ${path.split("/").pop()}): readStructure (the whole, all classes) ${tsMs.toFixed(2)} ms, module (beams and columns) ${rustMs.toFixed(2)} ms, each warm`);
}

console.log(failures === 0 ? "archicadStructureWasm: all checks pass" : `archicadStructureWasm: ${failures} failed`);
if (failures) process.exitCode = 1;
