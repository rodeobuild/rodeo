// Checks rvt.wasm's building functions (rvtBuilding.ts, in ../rust) against the TypeScript: op 70 (revitBuilding) and op 71
// (revitBuildingVoids) as the program calls them, with the IFC text handed over where the module asks for it (needIfc),
// and probes 72 to 99 (the helpers rvtBuilding.ts exports). The same values to the bit, or the same error; a module that
// hands the call to the TypeScript (NO_WASM) is a failure where the module is called as the program calls it.
// Run from web/:
//   npx tsx packages/rvt/src/rvtBuildingWasm.check.ts </dev/null
// On the public samples under RVT_SAMPLES (default ~/Desktop/openvwx-scratch/version-samples/rvt, recursively): each read
// with rvt-rs (vendor/rvt-rs), its grids and levels read as the app reads them, its IFC text from rvt-rs, and the helpers on
// its entities. On made-up models (seeded: elements of every kind, voids, rooms, property sets, junk IFC text, no grids or
// levels, odd numbers) for RVT_BUILDING_ROUNDS rounds (default 200). RVT_SAMPLE_STRIDE reads every nth sample. The largest
// sample is timed: the module (warm, copies in and out included) against revitBuilding in TypeScript (warm).
// `npx tsx scripts/rust.ts check` makes sure rvt.wasm was built from the Rust as it is.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { readCompoundFile } from "@rodeo.build/codecs";
import { differ, facesOf, flatFaces, IDLE_RENEW_MS } from "@rodeo.build/format";
import { csgLimit } from "@rodeo.build/vwx/csg";
import type { Body, BuildingObject, Category, Slab } from "@rodeo.build/vwx/building";
import { gridsOfFile, type GridFile } from "./rvtRecordGrids.ts";
import { levelsOfFile, type LevelFile } from "./rvtRecordLevels.ts";
import { readWith, type RvtEntity, type RvtExtrusion, type RvtModule, type RvtPropertySet, type RvtRead } from "./rvtModel.ts";
import * as B from "./rvtBuilding.ts";
import { triangulate } from "./rvtOpenings.ts";
import { withPlainWalls } from "./rvtWalls.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
let compared = 0;
let handed = 0;
let waited = 0;
let firstDiff = "";

function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const wasmBytes = readFileSync(new URL("../rvt.wasm", import.meta.url));
await wasm.use(wasmBytes);
check(wasm.inUse(), `rvt.wasm starts (${wasmBytes.length.toLocaleString("en")} bytes)`);

/** A result or an error as a plain value; a trap is its own kind. */
function run(f: () => unknown): { value?: unknown; error?: string; trap?: string } {
  try {
    return { value: f() };
  } catch (e) {
    if (e instanceof WebAssembly.RuntimeError) return { trap: e.message };
    return { error: (e as Error).message };
  }
}


function record(label: string, got: unknown, want: unknown): void {
  compared++;
  const d = differ(got, want);
  if (d) {
    failures++;
    if (!firstDiff) firstDiff = `${label}: ${d}`;
    console.log(`FAIL ${label}: ${d}`);
  }
}

/** A probe: the module's operation against the TypeScript result, from the module straight (both sides as the call gives them). */
function probe(label: string, ts: () => unknown, op: number, input: unknown[]): void {
  const want = run(ts);
  const got = run(() => wasm.strict(op, input));
  record(label, got, want);
}

/** A deep copy the TypeScript may change without touching the input the module is given. */
const copy = <T>(x: T): T => structuredClone(x);

/**
 * Op 70 or 71 as the program's wrapper drives it: the first call tells the module the IFC text is not yet given (null,
 * or "" when there is no ifc function); on needIfc the text comes from ifc() and op 65 finishes the same run with it.
 */
function viaModule(op: 70 | 71, read: RvtRead, name: string, grids: GridFile | undefined, levels: LevelFile | undefined, ifc?: () => string): unknown {
  // the read as the program gives it (revitBuildingInput: the module's input, cut to what it reads), so the check tests that
  const out = wasm.strict(op, [B.revitBuildingInput(read), name, grids ?? null, levels ?? null, ifc ? null : "", csgLimit()]) as { needIfc?: boolean };
  if (!out || !out.needIfc) return out;
  if (!ifc) throw new Error("the module asked for the IFC text when none was given");
  waited++;
  return wasm.strict(65, [ifc()]);
}

// ---- a generated glTF with no nodes (a made-up read's body comes from its extrusions and boxes) and the real ones --------

function emptyGlb(): Uint8Array {
  const json = Buffer.from(JSON.stringify({ asset: { version: "2.0" }, scene: 0, scenes: [{ nodes: [] }], nodes: [] }));
  const pad = (4 - (json.length % 4)) % 4;
  const body = Buffer.concat([json, Buffer.alloc(pad, 0x20)]);
  const out = Buffer.alloc(20 + body.length);
  out.write("glTF", 0, "latin1");
  out.writeUInt32LE(2, 4);
  out.writeUInt32LE(out.length, 8);
  out.writeUInt32LE(body.length, 12);
  out.write("JSON", 16, "latin1");
  body.copy(out, 20);
  return new Uint8Array(out);
}

// ---- seeded made-up inputs ------------------------------------------------------------------------------------------------

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = <T>(r: () => number, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];
const randInt = (r: () => number, lo: number, hi: number): number => lo + Math.floor(r() * (hi - lo + 1));
const coord = (r: () => number, span: number): number => Math.round((r() * 2 - 1) * span * 100) / 100;
const pt = (r: () => number, span: number): [number, number] => [coord(r, span), coord(r, span)];
const polygon = (r: () => number, span: number): [number, number][] => Array.from({ length: randInt(r, 3, 6) }, () => pt(r, span));
const IFC = ["IFCWALL", "IFCWALL", "IFCSLAB", "IFCDOOR", "IFCWINDOW", "IFCSTAIR", "IFCROOF", "IFCCOLUMN", "IFCFURNITURE", "IFCCURTAINWALL", "IFCSPACE", "IFCOPENINGELEMENT", "IFCBUILDINGELEMENTPROXY", "IFCRAILING", "IFCSTAIRFLIGHT"];
const PREDEF = [null, null, "ROOF", "FLOOR", "STANDARD", "SOLIDWALL", "NOTDEFINEDTYPE"];

function madeUpSet(r: () => number): RvtPropertySet {
  const names = ["Number", "Name", "Comments", "Level", "Mark", "Area", "Source", "ElementId", "BoundingBox", "Width"];
  return {
    name: pick(r, ["Dimensions", "Identity Data", "Pset_WallCommon", "Constraints", "Other"]),
    properties: Array.from({ length: randInt(r, 0, 4) }, () => ({
      name: pick(r, names),
      value: pick(r, [
        { kind: "string", value: pick(r, ["101", "Office", "Room 2", "", "Ünïcode", "Bedroom"]) },
        { kind: "number", value: coord(r, 500) },
        { kind: "bool", value: r() < 0.5 },
        { kind: "int", value: randInt(r, -5, 500) },
      ]),
    })) as RvtPropertySet["properties"],
  };
}

function madeUpEntity(r: () => number, n: number): RvtEntity {
  const kind = pick(r, ["BuildingElement", "BuildingElement", "BuildingElement", "VoidOpening", "Room", "ElementPropertySet", "Other"]);
  const host = r() < 0.6 ? randInt(r, -1, n) : null;
  const e: RvtEntity = { kind, name: pick(r, ["Basic Wall: Generic - 200mm", "Door: 0915 x 2134", "Window: Fixed", "RPC Tree: Oak 6m", "RPC: Person Male", "VW Beetle", "Floor: Concrete 150", "Stair 1", "Plant", "Tree"]), tag: pick(r, ["", "tag-" + randInt(r, 1, 99), "x"]) };
  if (kind === "BuildingElement") {
    e.ifc_type = pick(r, IFC);
    e.predefined_type = pick(r, PREDEF);
    e.location_feet = r() < 0.9 ? [coord(r, 60), coord(r, 60), coord(r, 12)] : null;
    e.rotation_radians = r() < 0.7 ? (r() * 2 - 1) * Math.PI : null;
    e.extrusion = r() < 0.85 ? { width_feet: Math.abs(coord(r, 3)) + 0.2, depth_feet: Math.abs(coord(r, 2)) + 0.2, height_feet: Math.abs(coord(r, 12)) + 0.5, profile_override: pick(r, [null, null, { ArbitraryClosed: { points: polygon(r, 4) } }, { Rectangle: { width_feet: 1, depth_feet: 0.5 } }, { Circle: { radius_feet: 1.5 } }]) as RvtExtrusion["profile_override"] } : null;
    e.host_element_index = host;
    e.storey_index = pick(r, [0, 1, 2, null]);
    e.material_index = pick(r, [0, 1, 2, null]);
    e.material_layer_set_index = pick(r, [0, 1, null]);
    e.solid_shape = r() < 0.5 ? { shape: "solid" } : null;
    e.representation_map_index = pick(r, [null, 0]);
    e.type_guid = pick(r, [null, "guid-" + randInt(r, 1, 9)]);
    if (r() < 0.3) e.property_set = madeUpSet(r);
  } else if (kind === "VoidOpening") {
    e.outline_feet = polygon(r, 40);
    e.host = host ?? 0;
  } else if (kind === "Room") {
    e.outline_feet = polygon(r, 40);
    e.location_feet = [coord(r, 40), coord(r, 40), 0];
    e.property_set = madeUpSet(r);
  } else if (kind === "ElementPropertySet") {
    e.element = randInt(r, 0, n);
    e.set = madeUpSet(r);
  }
  return e;
}

/** A made-up read, as readWith gives one (the model, the glTF, the diagnostics) but with entities of every kind. */
function madeUpRead(r: () => number, glb: Uint8Array): RvtRead {
  const n = randInt(r, 3, 60);
  const entities = Array.from({ length: n }, () => madeUpEntity(r, n));
  return {
    model: {
      project_name: pick(r, [null, "Project", "", "Ünïcode project"]),
      entities,
      building_storeys: Array.from({ length: randInt(r, 0, 3) }, (_, i) => ({ name: `Level ${i + 1}`, elevation_feet: coord(r, 30) })),
      materials: Array.from({ length: 3 }, (_, i) => ({ name: `Material ${i}`, color_packed: r() < 0.5 ? randInt(r, 0, 0xffffff) : null, transparency: r() < 0.3 ? r() : null })),
      material_layer_sets: [{ name: "Set", layers: [{ material_index: 0, thickness_feet: 0.5 }, { material_index: 1, thickness_feet: Math.abs(coord(r, 1)) }] }],
    },
    diagnostics: {},
    glb,
  } as unknown as RvtRead;
}

function madeUpGrids(r: () => number): GridFile {
  const lines = Array.from({ length: randInt(r, 0, 5) }, (_, i) => ({
    id: 1000 + i,
    name: pick(r, ["1", "2", "A", "B", "AA"]),
    offset: 0,
    start: pt(r, 50) as [number, number],
    end: pt(r, 50) as [number, number],
    z_feet: [coord(r, 2), coord(r, 20)] as [number, number],
    direction: [1, 0],
  }));
  const ids = lines.map((l) => l.id).concat(r() < 0.3 ? [9999] : []);
  return { ids, lines, complete: ids.length === lines.length } as unknown as GridFile;
}

function madeUpLevels(r: () => number): LevelFile {
  const levels = Array.from({ length: randInt(r, 0, 4) }, (_, i) => ({ id: 2000 + i, name: `Level ${i}`, elevation_feet: r() < 0.3 ? 0 : coord(r, 30), offset: 0, layout: pick(r, ["B", "A", "C", "frame"] as const) }));
  return { records: levels.length + randInt(r, 0, 1), levels };
}

/** Made-up IFC STEP text: junk, cut short or nothing, the parse reads what it can from either side. */
function madeUpIfc(r: () => number): string {
  const base = "ISO-10303-21;\nDATA;\n#1=IFCWALL('a',$,$,$,$,$,$,$);\n#2=IFCDOOR('b',$,$,$,$,$,$,$);\n#3=IFCRELVOIDSELEMENT('c',$,$,$,#1,#2);\nENDSEC;\nEND-ISO-10303-21;\n";
  return pick(r, ["", base, base.slice(0, randInt(r, 0, base.length)), "#9=IFCSLAB((;" + String(randInt(r, 0, 99))]);
}

// ---- samples ----------------------------------------------------------------------------------------------------------------

// rvt-rs is the editor's vendored build (web/vendor/rvt-rs), not part of the package: the check reads it from there, as it
// reads the samples, so the package imports nothing from outside its src/
const RVT_RS = new URL("../../../vendor/rvt-rs/", import.meta.url);
const rvtRs = (await import(new URL("rvt.js", RVT_RS).href)) as unknown as RvtModule & { initSync(a: { module: Uint8Array }): void };
rvtRs.initSync({ module: readFileSync(new URL("rvt_bg.wasm", RVT_RS)) });

const sampleRoot = process.env.RVT_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/rvt");
const stride = Math.max(1, Number(process.env.RVT_SAMPLE_STRIDE ?? 60));
const samples: string[] = [];
function walk(dir: string): void {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.(rvt|rfa)$/i.test(name)) samples.push(p);
  }
}
try {
  walk(sampleRoot);
} catch {
  // no samples here: the made-up rounds still run
}
samples.sort();
const chosen = samples.filter((_, i) => i % stride === 0);
console.log(`samples: ${samples.length} Revit files under the samples folder, reading every ${stride}th (${chosen.length})`);

let sampleReads = 0;

// Each sample: the whole public pipeline, op 70 and op 71 against the TypeScript, the routed public functions, and the probes
// on the sample's own entities.
for (const path of chosen) {
  const bytes = readFileSync(path);
  const name = path.split("/").pop() ?? "";
  let read: RvtRead;
  let grids: GridFile | undefined;
  let levels: LevelFile | undefined;
  try {
    // as revitBuilding hands a read over: its layered walls given back as plain ones
    read = withPlainWalls(readWith(rvtRs, new Uint8Array(bytes)));
  } catch (e) {
    console.log(`skip ${path}: rvt-rs gives no model (${(e as Error).message.slice(0, 80)})`);
    continue;
  }
  try {
    grids = gridsOfFile(rvtRs, new Uint8Array(bytes), readCompoundFile);
  } catch {
    grids = undefined;
  }
  try {
    levels = levelsOfFile(rvtRs, new Uint8Array(bytes), readCompoundFile);
  } catch {
    levels = undefined;
  }
  sampleReads++;
  const text = (): string => rvtRs.modelToIfcStep(read.model);
  const label = path.replace(sampleRoot, "");

  record(`op 70 ${label}`, run(() => viaModule(70, copy(read), name, grids, levels, text)), run(() => B.revitBuildingTs(copy(read), name, grids, levels, text)));
  record(`op 71 ${label}`, run(() => viaModule(71, copy(read), name, grids, levels, text)), run(() => B.revitBuildingVoidsTs(copy(read), name, grids, levels, text)));
  record(`op 70 no ifc ${label}`, run(() => viaModule(70, copy(read), name, grids, levels)), run(() => B.revitBuildingTs(copy(read), name, grids, levels)));

  // the helpers on the sample's own entities
  const ents = read.model.entities.slice(0, 300);
  for (const [i, e] of ents.entries()) {
    probe(`splitName ${label} ${i}`, () => B.splitName(e.name ?? ""), 82, [e.name ?? ""]);
    probe(`elementId ${label} ${i}`, () => B.elementId(e), 83, [e]);
    probe(`componentsOf ${label} ${i}`, () => B.componentsOf(e, read.model.material_layer_sets, e.extrusion?.width_feet ?? 0), 88, [e, read.model.material_layer_sets, e.extrusion?.width_feet ?? 0]);
    probe(`roomNames ${label} ${i}`, () => B.roomNames(e, e.property_set ? [e.property_set] : undefined), 90, [e, e.property_set ? [e.property_set] : undefined]);
    probe(`entourage ${label} ${i}`, () => B.entourage(e.name ?? "", e.extrusion ?? null), 74, [e.name ?? "", e.extrusion ?? null]);
    if (e.extrusion) probe(`profileOutline ${label} ${i}`, () => B.profileOutline(e.extrusion?.profile_override, e.extrusion?.width_feet ?? 0, e.extrusion?.depth_feet ?? 0), 87, [e.extrusion?.profile_override, e.extrusion?.width_feet ?? 0, e.extrusion?.depth_feet ?? 0]);
    for (const p of e.property_set?.properties.slice(0, 3) ?? []) {
      probe(`property ${label} ${i} ${p.name}`, () => B.property(p.name, p.value), 86, [p.name, p.value]);
      probe(`readingNote ${label} ${p.name}`, () => B.readingNote(p.name), 99, [p.name]);
    }
  }
  probe(`imperial ${label}`, () => B.imperial(read.model.entities), 84, [read.model.entities]);
  const levelRows = levels?.levels ?? [];
  probe(`levelsClash ${label}`, () => B.levelsClash(levelRows), 95, [levelRows]);
  probe(`storeysOf ${label}`, () => B.storeysOf(read.model, levels), 73, [read.model, levels]);
  if (grids) {
    const cats: Category[] = [{ name: "Walls" }];
    probe(`gridDrawing ${label}`, () => {
      const c = copy(cats);
      const r = B.gridDrawing(grids as GridFile, c);
      return { ...r, categories: c };
    }, 72, [grids, copy(cats)]);
  }
  for (const e of ents.slice(0, 60)) {
    probe(`title ${label} ${e.ifc_type ?? "x"}`, () => B.title((e.ifc_type ?? "").replace(/^IFC/, "")), 96, [(e.ifc_type ?? "").replace(/^IFC/, "")]);
  }
}
console.log(`${sampleReads} sample reads, ${compared} comparisons so far`);

// ---- made-up models and made-up helper inputs, seeded -------------------------------------------------------------------

const rounds = Number(process.env.RVT_BUILDING_ROUNDS ?? 200);
const r = rng(20261209);
const glb = emptyGlb();
let madeUpRounds = 0;
for (let round = 0; round < rounds; round++) {
  const read = madeUpRead(r, glb);
  const grids = r() < 0.5 ? madeUpGrids(r) : undefined;
  const levels = r() < 0.5 ? madeUpLevels(r) : undefined;
  const text = madeUpIfc(r);
  const name = pick(r, ["made-up.rvt", "Project.rfa", "x.rvt"]);
  madeUpRounds++;
  record(`op 70 made-up ${round}`, run(() => viaModule(70, copy(read), name, grids, levels, () => text)), run(() => B.revitBuildingTs(copy(read), name, grids, levels, () => text)));
  record(`op 71 made-up ${round}`, run(() => viaModule(71, copy(read), name, grids, levels, () => text)), run(() => B.revitBuildingVoidsTs(copy(read), name, grids, levels, () => text)));
  record(`op 70 made-up no ifc ${round}`, run(() => viaModule(70, copy(read), name, grids, levels)), run(() => B.revitBuildingTs(copy(read), name, grids, levels)));

  // probes 75 to 80, 77, 81, 91 to 97 on made-up bodies and rings
  const bodies: Body[] = Array.from({ length: randInt(r, 0, 3) }, () => ({ ...flatFaces(Array.from({ length: randInt(r, 0, 4) }, () => Array.from({ length: 9 }, () => coord(r, 20)))) }));
  const ring = polygon(r, 30).map(([x, y]) => ({ x, y }));
  const ringPairs = ring.map((p) => [p.x, p.y] as [number, number]);
  probe(`voidRays ${round}`, () => B.voidRays(bodies, ring, 0.9), 75, [bodies, ringPairs, 0.9]);
  probe(`prismTriangles ${round}`, () => B.prismTriangles(ring, -5, 9), 77, [ringPairs, -5, 9]);
  const w = Math.abs(coord(r, 4)) + 0.5;
  const d = Math.abs(coord(r, 4)) + 0.5;
  const h = Math.abs(coord(r, 9)) + 0.5;
  probe(`standInPerson ${round}`, () => B.standInPerson(w, d, h), 78, [w, d, h]);
  probe(`standInCar ${round}`, () => B.standInCar(w, d, h), 79, [w, d, h]);
  probe(`standInTree ${round}`, () => B.standInTree(bodies), 80, [bodies]);
  probe(`planBox ${round}`, () => B.planBox(bodies), 89, [bodies]);
  probe(`coveredInPlan ${round}`, () => B.coveredInPlan(triangulate(bodies[0] ? facesOf(bodies[0]) : []), ring[0] ?? { x: 0, y: 0 }), 91, [triangulate(bodies[0] ? facesOf(bodies[0]) : []), ring[0] ?? { x: 0, y: 0 }]);
  probe(`inRing ${round}`, () => B.inRing(ring[0] ?? { x: 0, y: 0 }, ring), 92, [ring[0] ?? { x: 0, y: 0 }, ringPairs]);
  const outer = polygon(r, 60);
  probe(`ringInside ${round}`, () => B.ringInside(ring, outer.map(([x, y]) => ({ x, y }))), 93, [ringPairs, outer]);

  // probe 76: cutVoids on made-up entities, slabs and bodies, the hosts keyed by entity index
  const ents = read.model.entities;
  const slabs = Array.from({ length: randInt(r, 0, 3) }, () => ({ outline: polygon(r, 40).map(([x, y]) => ({ x, y })), bottom: coord(r, 5), thickness: Math.abs(coord(r, 1)) + 0.1 })) as unknown as Slab[];
  const objects = Array.from({ length: randInt(r, 0, 3) }, () => ({ bodies: Array.from({ length: randInt(r, 1, 2) }, () => ({ ...flatFaces(Array.from({ length: randInt(r, 1, 3) }, () => Array.from({ length: 9 }, () => coord(r, 20)))) })) })) as unknown as BuildingObject[];
  // a host's entry names a slab or object that exists (an index past the end is the TypeScript's TypeError, not the module's)
  const keyed = (n: number): Map<number, number> => new Map(n ? Array.from({ length: randInt(r, 0, 4) }, () => [randInt(r, 0, ents.length), randInt(r, 0, n - 1)] as [number, number]) : []);
  const slabOf = keyed(slabs.length);
  const objectOf = keyed(objects.length);
  const wallOf = new Map<number, number>(Array.from({ length: randInt(r, 0, 2) }, () => [randInt(r, 0, ents.length), 0] as [number, number]));
  probe(`cutVoids ${round}`, () => {
    const s = copy(slabs);
    const o = copy(objects);
    const voids = B.cutVoids(ents, s, o, slabOf, objectOf, wallOf);
    return { voids, slabs: s, objects: o };
  }, 76, [ents, slabs, objects, slabOf, objectOf, wallOf, csgLimit()]);
  probe(`prism ${round}`, () => B.prism(ringPairs, -2, 3), 97, [ringPairs, -2, 3]);
  const ex = coord(r, 9);
  const ey = coord(r, 9);
  const rx = Math.abs(coord(r, 5)) + 0.1;
  const ry = Math.abs(coord(r, 5)) + 0.1;
  const seg = randInt(r, 3, 24);
  probe(`ellipse ${round}`, () => B.ellipse(ex, ey, rx, ry, seg), 98, [ex, ey, rx, ry, seg]);
  const colour = randInt(r, 0, 0xffffff);
  probe(`packed ${round}`, () => B.packed(colour), 85, [colour]);
  const host = read.model.entities[0] ?? ({ kind: "Other" } as RvtEntity);
  const hostOutline = polygon(r, 20);
  probe(`voidOutline ${round}`, () => B.voidOutline(host, hostOutline), 94, [host, hostOutline]);
  probe(`storeysOf made-up ${round}`, () => B.storeysOf(read.model, levels), 73, [read.model, levels]);
  probe(`levelsClash made-up ${round}`, () => B.levelsClash((levels?.levels ?? []) as { elevation_feet: number }[]), 95, [levels?.levels ?? []]);
  probe(`title made-up ${round}`, () => B.title("Floor"), 96, ["Floor"]);
  const noteName = pick(r, ["Source", "Stream", "Name", "ElementId", "Join X", "RevitClass", "BoundingBox"]);
  probe(`readingNote made-up ${round}`, () => B.readingNote(noteName), 99, [noteName]);
  if (grids) probe(`gridDrawing made-up ${round}`, () => { const c: Category[] = []; const g = B.gridDrawing(grids, c); return { ...g, categories: c }; }, 72, [grids, []]);
}
console.log(`${madeUpRounds} made-up rounds`);
void firstDiff;

// ---- a run that waits for its IFC text is kept across the glue's idle renewal -------------------------------------------------
// Started afresh first: past 1 GB of memory (HOLD_CAP_BYTES in format's wasm.ts) a module is started again even while it holds
// a run, by design, and the sample reads above take it past that on a full-stride run; the run is kept by a module under the cap.
// Op 70 answers needIfc and keeps its run in the module (WAITING, counted by rodeo_held). The fixture is the public 2025
// dosymep sample, its walls' bodies as rvt-rs gives a wall it left whole. The glue starts a module that holds nothing afresh once
// it has been idle for IDLE_RENEW_MS, so over the wait the module must still hold the run (rodeo_held > 0), no renewal may
// happen, and op 65 must finish the run in the module (not handed to TypeScript), giving revitBuilding's answer.
{
  const fixture = join(sampleRoot, "2025", "dosymep_rac_basic_sample_project.rvt");
  if (!existsSync(fixture)) {
    console.log(`SKIP the waiting-run check: ${fixture} is missing`);
  } else {
    await wasm.use(wasmBytes);
    check(wasm.inUse() && wasm.held() === 0, "a fresh rvt.wasm holds nothing before the waiting run");
    const bytes = readFileSync(fixture);
    const name = "dosymep_rac_basic_sample_project.rvt";
    const read = readWith(rvtRs, new Uint8Array(bytes));
    const grids = (() => {
      try {
        return gridsOfFile(rvtRs, new Uint8Array(bytes), readCompoundFile);
      } catch {
        return undefined;
      }
    })();
    const levels = (() => {
      try {
        return levelsOfFile(rvtRs, new Uint8Array(bytes), readCompoundFile);
      } catch {
        return undefined;
      }
    })();
    // rvt-rs cuts a door's hole out of its wall's body itself, but for a body past its work limit: a glTF made with the doors
    // and windows bound to no wall stands for one it left whole
    const loose = { ...read.model, entities: read.model.entities.map((e) => (e.ifc_type === "IFCDOOR" || e.ifc_type === "IFCWINDOW" ? { ...e, host_element_index: null } : e)) };
    read.glb = rvtRs.modelToGlb(loose);
    const text = rvtRs.modelToIfcStep(read.model);
    const asked = wasm.strict(70, [B.revitBuildingInput(read), name, grids ?? null, levels ?? null, null, csgLimit()]) as { needIfc?: boolean };
    check(asked?.needIfc === true, `op 70 on ${name} answers needIfc: its run waits for the IFC text`);
    const heldAtAsk = wasm.held();
    check(heldAtAsk > 0, `the waiting run is counted as held (rodeo_held ${heldAtAsk}), so the glue does not renew the module while it waits`);
    const renewalsAtAsk = wasm.renewals();
    // past the glue's idle delay, with the run waiting
    await new Promise((r) => setTimeout(r, IDLE_RENEW_MS + 700));
    check(wasm.renewals() === renewalsAtAsk && wasm.held() > 0, "past the idle delay no renewal happened and the module still holds the run");
    let finished: unknown;
    let fail = "";
    try {
      finished = wasm.strict(65, [text]);
    } catch (e) {
      fail = (e as Error).message;
    }
    const expected = B.revitBuildingTs(copy(read), name, grids, levels, () => text);
    check(fail === "" && differ(finished, expected) === "", `op 65 finishes the waiting run in the module (not handed to TypeScript) and gives revitBuilding's answer${fail ? `: ${fail.slice(0, 120)}` : ""}`);
  }
}

// ---- timing: the largest sample, op 70 against revitBuilding in TypeScript (warm) ---------------------------------------------

const clock = (f: () => unknown): number => {
  const t = performance.now();
  f();
  return performance.now() - t;
};
// the largest of every sample, not only those read above
let largestPath = "";
let largestSize = -1;
for (const p of samples) {
  const size = statSync(p).size;
  if (size > largestSize) {
    largestSize = size;
    largestPath = p;
  }
}
if (largestPath) {
  const path = largestPath;
  const bytes = readFileSync(path);
  const name = path.split("/").pop() ?? "";
  const read = withPlainWalls(readWith(rvtRs, new Uint8Array(bytes)));
  const grids = (() => {
    try {
      return gridsOfFile(rvtRs, new Uint8Array(bytes), readCompoundFile);
    } catch {
      return undefined;
    }
  })();
  const levels = (() => {
    try {
      return levelsOfFile(rvtRs, new Uint8Array(bytes), readCompoundFile);
    } catch {
      return undefined;
    }
  })();
  const text = (): string => rvtRs.modelToIfcStep(read.model);
  const ifcText = text();
  const m: number[] = [];
  const t: number[] = [];
  for (let i = 0; i < 3; i++) {
    m.push(clock(() => viaModule(70, read, name, grids, levels, () => ifcText)));
    const c = copy(read);
    t.push(clock(() => B.revitBuildingTs(c, name, grids, levels, () => ifcText)));
  }
  console.log(`timing revitBuilding on ${path.replace(sampleRoot, "")} (${bytes.length.toLocaleString("en")} bytes, ${read.model.entities.length.toLocaleString("en")} entities): module ${m.at(-1)!.toFixed(1)} ms, TypeScript ${t.at(-1)!.toFixed(1)} ms (warm: module runs ${m.map((x) => x.toFixed(1)).join(", ")}; TypeScript ${t.map((x) => x.toFixed(1)).join(", ")})`);
}

console.log(`${compared.toLocaleString("en")} comparisons, ${waited} runs that waited for the IFC text (op 65), ${handed} handed to the TypeScript, ${failures} failures`);
if (firstDiff) console.log(`first difference: ${firstDiff}`);
if (failures) process.exitCode = 1;
