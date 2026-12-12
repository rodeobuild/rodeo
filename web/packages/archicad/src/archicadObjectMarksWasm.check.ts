// Checks archicad.wasm's plan marks (building_objects.rs, probe operation 434) against building.ts's gridMarkerShapes and
// sectionMarkShapes, to the bit:
//   - every grid line's marker and every section's or elevation's markers of the public projects (under ARCHICAD_SAMPLES,
//     default ~/Desktop/openvwx-scratch/version-samples/pln and plan): the module answers the whole project's list in one
//     call, and it must hand nothing over;
//   - seeded made-up parts, one per call: markers with their parameters' names in either case, values of every type,
//     missing and NaN numbers, a part whose position the TypeScript would throw on. Where the TypeScript throws the module
//     must hand over; where it doesn't, the module's answer must be the TypeScript's, or a hand-over (counted and printed).
// A trap or any difference is a failure. Without ARCHICAD_SAMPLES's projects the check still runs the made-up cases.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ, NO_WASM } from "@rodeo.build/format";
import { archicadSetup, gridMarkerShapes, sectionMarkShapes } from "./building.ts";
import { readArchicad, type ArchicadRead } from "./read.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const wasmBytes = readFileSync(new URL("../archicad.wasm", import.meta.url));
await wasm.use(wasmBytes);
check(wasm.inUse(), "archicad.wasm loads");

/** building.ts's PLAN_SCALE and STORY_MARKER, which the check repeats (they are not exported). */
const PLAN_SCALE = 100;
const GRID_MARKER = "31759AEF-8A25-4BAC-A237-48E1094B43E7";
const STORY_MARKER = "7A407B90";

const SETUP_PALETTE = (c: { r: number; g: number; b: number }): number => (Math.round(c.r) * 3 + Math.round(c.g) * 5 + Math.round(c.b) * 7) % 256;

const SAMPLES = process.env.ARCHICAD_SAMPLES ?? `${homedir()}/Desktop/openvwx-scratch/version-samples`;
const projects = [join(SAMPLES, "pln"), join(SAMPLES, "plan")]
  .filter((d) => existsSync(d))
  .flatMap((d) => {
    const out: string[] = [];
    const walk = (dir: string): void => {
      for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(pla|pln)$/i.test(name)) out.push(p);
      }
    };
    walk(d);
    return out;
  })
  .sort();

function tsRead(bytes: Uint8Array): Promise<ArchicadRead> {
  return readArchicad(async (off: number, len: number) => bytes.subarray(off, off + len), bytes.length);
}

/** The pen table the probe is given: [pen, penOf(pen)] for pen 1 and every number a pen parameter holds. */
function penTable(objects: readonly any[], penOf: (pen: number) => unknown): [number, unknown][] {
  const pens = new Set<number>([1]);
  for (const o of objects) for (const q of o.params ?? []) if (/pen/i.test(String(q?.name)) && typeof q.value === "number" && Number.isFinite(q.value)) pens.add(q.value);
  return [...pens].map((n) => [n, penOf(n)]);
}

/** The marker groups archicadObjects makes: the section segment's markers, by the section's GUID (story markers left out). */
function markerGroups(objects: readonly any[]): any[][] {
  const groups = new Map<string, any[]>();
  for (const o of objects) {
    if (o.owner?.kind !== "section segment") continue;
    if (/story marker/i.test(o.libPart?.name ?? "") || o.libPart?.subtype?.toUpperCase().startsWith(STORY_MARKER) === true) continue;
    (groups.get(o.owner.guid) ?? groups.set(o.owner.guid, []).get(o.owner.guid)!).push(o);
  }
  return [...groups.values()];
}

let handed = 0;
let compared = 0;
const notes: string[] = [];

// ---- the public projects: every marker of each project, one call each way -----------------------------------------------
for (const path of projects) {
  const bytes = readFileSync(path);
  const arch = await tsRead(new Uint8Array(bytes));
  const setup = archicadSetup(arch, SETUP_PALETTE);
  const penOf = setup.penOf as (pen: number) => unknown;
  const lp = arch.libparts;
  const objects = [...lp.objects, ...lp.lamps] as any[];
  const pens = penTable(objects, penOf);
  const name = path.slice(SAMPLES.length + 1);

  const grids = objects.map((o) => gridMarkerShapes(o, PLAN_SCALE, penOf as any));
  const gotGrid = wasm.call(434, { mode: "grid", scale: PLAN_SCALE, objects, pens }) as unknown;
  check(gotGrid !== NO_WASM && !differ(gotGrid, grids), `${name}: grid markers of ${objects.length} parts`);

  const groups = markerGroups(objects);
  const sections = groups.map((g) => sectionMarkShapes(g, PLAN_SCALE, penOf as any));
  const gotSections = wasm.call(434, { mode: "section", scale: PLAN_SCALE, groups, pens }) as unknown;
  check(gotSections !== NO_WASM && !differ(gotSections, sections), `${name}: section and elevation markers of ${groups.length} groups`);
  compared += objects.length + groups.length;
}
if (!projects.length) notes.push(`no public projects under ${SAMPLES}; the made-up cases only`);

// ---- made-up parts, one call each: the TypeScript's answer, or its throw ------------------------------------------------
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rnd = mulberry32(6303);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)];
const number = (): number => pick([0, 1, -1, 0.5, 2.5, 6, 2.5, 100, 1e6 * rnd(), (rnd() - 0.5) * 20, Number.NaN, -0, 1e-9]) ?? 0;
const value = (): unknown => pick<unknown>([number(), number(), number(), true, false, "A1", "", "7.5", null, undefined, Number.NaN, 3]);
// the last ones lower-case differently from the Rust toolchain's own rules only in principle: U+0130 lower-cases to two
// code points, the Kelvin sign to k, and the sigma in a name gets Final_Sigma (jsx::to_lower, as toLowerCase does)
const PARAM_NAMES = ["AC_Length", "ac_length", "AC_Radius", "AC_Angle", "AC_MarkerStart", "AC_MarkerEnd", "AC_MarkerSize", "AC_MarkerText_1", "ac_markertext_1", "AC_TextSize_1", "AC_LinePen", "AC_MarkerPen", "AC_TextPen_1", "AC_StoryVisibility_i", "AC_MarkerStart ", "AC_İLENGTH", "AC_LENGTHİ", "AC_KLength", "AC_ΣΑΣ", "AC_ΑΣ_Σ"];
function madeUpPart(section: boolean): any {
  const libPart = pick<any>([
    null,
    { fileName: section ? "Section Marker.gsm" : "Grid Marker.gsm", subtype: pick<unknown>([undefined, null, "", GRID_MARKER, GRID_MARKER.toLowerCase(), STORY_MARKER]), name: pick<unknown>([section ? "Section 1" : "Grid", "section", "Elevation", "Wall", null, undefined]) },
    { fileName: pick(["grid marker", "GRID MARKER.gsm", "Elev.gsm", "", undefined]), subtype: pick<unknown>([undefined, GRID_MARKER]), name: pick<unknown>(["Elevation Marker", "SECTION", undefined]) },
  ]);
  const params: { name: string; value: unknown }[] = [];
  const n = Math.floor(rnd() * 9);
  for (let i = 0; i < n; i++) params.push({ name: pick(PARAM_NAMES), value: value() });
  return {
    guid: `g${Math.floor(rnd() * 1e6)}`,
    libPart,
    params,
    position: rnd() < 0.02 ? undefined : { x: pick([number(), number(), undefined]), y: pick([number(), number()]), z: number() },
    angle: pick([number(), number(), Math.PI / 2, Number.NaN]),
    mirrored: rnd() < 0.4,
    owner: section ? { kind: "section segment", guid: "s1" } : null,
  };
}

let handedMade = 0;
let differMade = 0;
const seen = new Set<string>();
const cases = 3000;
const sectionCases = 800;
const pensFor = (objects: any[]): [number, unknown][] => penTable(objects, (n) => ({ penFore: (n + 0) * 3, lineWeight: n + 1 }));
for (let i = 0; i < cases; i++) {
  const o = madeUpPart(false);
  let ts: unknown;
  let threw = false;
  try {
    ts = gridMarkerShapes(o, PLAN_SCALE, (n) => ({ penFore: (n + 0) * 3, lineWeight: n + 1 }) as any);
  } catch {
    threw = true;
  }
  const got = wasm.call(434, { mode: "grid", scale: PLAN_SCALE, objects: [o], pens: pensFor([o]) }) as unknown;
  if (threw) {
    if (got !== NO_WASM) {
      differMade++;
      seen.add("the TypeScript threw and the module answered");
    }
    continue;
  }
  if (got === NO_WASM) {
    handedMade++;
    continue;
  }
  compared++;
  const d = differ((got as unknown[])[0], ts);
  if (d) {
    differMade++;
    seen.add(`grid ${i}: ${d}`);
  }
}
for (let i = 0; i < sectionCases; i++) {
  const size = 1 + Math.floor(rnd() * 4);
  const group = Array.from({ length: size }, () => madeUpPart(true));
  let ts: unknown;
  let threw = false;
  try {
    ts = sectionMarkShapes(group, PLAN_SCALE, (n) => ({ penFore: (n + 0) * 3, lineWeight: n + 1 }) as any);
  } catch {
    threw = true;
  }
  const got = wasm.call(434, { mode: "section", scale: PLAN_SCALE, groups: [group], pens: pensFor(group) }) as unknown;
  if (threw) {
    if (got !== NO_WASM) {
      differMade++;
      seen.add("section: the TypeScript threw and the module answered");
    }
    continue;
  }
  if (got === NO_WASM) {
    handedMade++;
    continue;
  }
  compared++;
  const d = differ((got as unknown[])[0], ts);
  if (d) {
    differMade++;
    seen.add(`section ${i}: ${d}`);
  }
}
for (const s of [...seen].slice(0, 20)) notes.push(s);
check(differMade === 0, `made-up parts: ${cases} grid parts and ${sectionCases} marker groups agree with the TypeScript`);
handed += handedMade;

for (const note of notes) console.log(`note: ${note}`);
console.log(`compared ${compared} parts and groups; handed to the TypeScript ${handed} (made-up parts whose pens or fields the module doesn't take)`);
check(failures === 0, "every check passes");
process.exit(failures ? 1 : 0);
