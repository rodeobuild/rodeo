// archicadPlacedObjects in Rust (operation 341, building_placed.rs, after the doors and skylights as operation 340 gives them)
// against the TypeScript seam (building.ts), on the public projects (the files archicadBuildingFileWasm uses) and on made-up
// objects and lamps: no library file, a script that fails, zero and NaN sizes, an unknown floor, a mirrored part, a grid marker
// shown on all stories, a lamp, a part in a view's database, a stamped zone's stamp, a drawing title, a railing post at the
// project's origin, a stair tread whose macro is missing. Each answer is the objects, the drawing (the doors' and the placed
// draws), the openings, the doors' boxes, the placed stage's owned, markers, inViews, stamps, stairPartsDrawn and boxes, and the
// setup's skips and approximations. Run: npx tsx packages/archicad/src/archicadPlacedObjectsWasm.check.ts (from web/).

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ, HandedToTypeScript, facesOf } from "@rodeo.build/format";
import {
  archicadBeamsColumns,
  archicadCurtainWalls,
  archicadDoorsWindows,
  archicadMeshesMorphs,
  splitMeshSurfaces,
  archicadOpenings,
  archicadPlacedObjects,
  archicadRoofs,
  archicadSetup,
  archicadShells,
  archicadSlabs,
  archicadStairsRailings,
  archicadWalls,
  gdlProperty,
  gridMarkerShapes,
  runOfMaker,
  cutSkylightRoofs,
  skylightOpenings,
  type DrawFn,
  objectFrame,
} from "./building.ts";
import { FONT_SIZE } from "./geometry.ts";
import { LIBPART_CONTENT_CLASS } from "./libparts.ts";
import { ARCHICAD_CLASSES, readArchicad, type ArchicadRead } from "./read.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
let handed = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const wasmBytes = readFileSync(new URL("../archicad.wasm", import.meta.url));
await wasm.use(wasmBytes);
check(wasm.inUse(), `archicad.wasm starts (${wasmBytes.length.toLocaleString("en")} bytes)`);

const WANTED = [...ARCHICAD_CLASSES, LIBPART_CONTENT_CLASS];
const SETUP_PALETTE = (c: { r: number; g: number; b: number }): number => (Math.round(c.r) * 3 + Math.round(c.g) * 5 + Math.round(c.b) * 7) % 256;
const PLAN_SCALE = 100;
const GRID_MARKER = "31759AEF-8A25-4BAC-A237-48E1094B43E7";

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

function tsRead(bytes: Uint8Array): Promise<ArchicadRead> {
  return readArchicad(async (off: number, len: number) => bytes.subarray(off, off + len), bytes.length);
}

/** archicadObjects' closures (look, planLook, gdlSet, objectFrame, gridMarker) over a setup, as archicadObjects makes them. */
function closuresOf(r: ArchicadRead, setup: ReturnType<typeof archicadSetup>) {
  const { materials, materialOfSurface, penOf, colorOfPen } = setup;
  const look = (material: number): any => {
    const i = materialOfSurface(material);
    if (i === undefined) return {};
    const m = materials[i];
    return { color: m.color, material: i, ...(m.transparency ? { opacity: Math.round(100 * (1 - m.transparency)) } : {}) };
  };
  const fillKinds = new Map(r.attributes.fills.map((f) => [f.index, f.kind]));
  const planLook: any = {
    pen: penOf,
    fill: (pattern: number, pen: number, background: number) => {
      const kind = fillKinds.get(pattern) ?? "solid";
      const c = kind === "solid" ? colorOfPen(pen) : background >= 0 ? colorOfPen(background) : undefined;
      return c === undefined ? null : { fillPattern: 1, fillFore: c, fillBack: c };
    },
    textHeight: 2 * PLAN_SCALE * FONT_SIZE,
  };
  const gridMarker = (o: any, scale: number) => gridMarkerShapes(o, scale, penOf);
  const gdlSet = (name: string | undefined, params: readonly any[]) => {
    const props = params.map(gdlProperty).filter((p) => p !== null);
    return props.length ? { [`${name?.trim() || "Library Part"}`]: props } : {};
  };
  return { look, planLook, gridMarker, objectFrame, gdlSet };
}

/**
 * The TypeScript's chain to the placed stage (as archicadObjects runs it): the walls and the stages after them, the frame
 * stages, the doors and windows, the skylights, then archicadPlacedObjects. `made` replaces the file's library part lists.
 */
function tsPlaced(arch: ArchicadRead, made?: { objects?: any[]; lamps?: any[] }) {
  const r: ArchicadRead = made ? { ...arch, libparts: { ...arch.libparts, ...(made.objects ? { objects: made.objects } : {}), ...(made.lamps ? { lamps: made.lamps } : {}) } } : arch;
  const setup = archicadSetup(r, SETUP_PALETTE);
  const objects: any[] = [];
  const stage = archicadWalls(r, setup, objects);
  const { slabs, slabAt } = archicadSlabs(r, setup);
  const roofCutters = archicadOpenings(r, setup, stage.walls, stage.hosts, slabs, slabAt, objects);
  const drawing: any[] = [];
  archicadRoofs(r, setup, objects, roofCutters, (storey, category, shape) => drawing.push({ storey, category, shape, attrs: { fillPattern: 0 } }));
  const meshSurfaces = archicadMeshesMorphs(r, setup, objects);
  archicadShells(r, setup, objects);
  const draw: DrawFn = (storey, category, shape, attrs) => drawing.push({ storey, category, shape, attrs });
  archicadBeamsColumns(r, setup, objects, draw);
  archicadStairsRailings(r, setup, draw);
  const panelPartsDrawn = archicadCurtainWalls(r, setup, objects, new Map(), () => null);
  // the meshes' surfaces split where the module's stages split them with no solid operations (the probe passes none): after
  // the curtain walls, before the doors (building_doors.rs objects_stages)
  splitMeshSurfaces(objects, meshSurfaces);
  const runOf = runOfMaker(r, null);
  const c = closuresOf(r, setup);
  const outlineAttrs = { fillPattern: 0 };
  const openings: any[] = [];
  const boxedDoors = archicadDoorsWindows(r, setup, objects, draw, outlineAttrs, stage.hosts, stage.moduleCopyWalls, runOf, c.look, c.planLook, c.gdlSet, openings);
  cutSkylightRoofs(r, setup, objects);
  skylightOpenings(setup, r.libparts.skylights, c.gdlSet, openings, runOf, c.look);
  const lights: any[] = [];
  const placed = archicadPlacedObjects(r, setup, objects, draw, outlineAttrs, runOf, c.look, c.planLook, c.gdlSet, c.objectFrame, c.gridMarker, panelPartsDrawn, lights);
  return { objects, drawing, openings, boxed: boxedDoors, placed, setup, lights };
}

/** Maps as their entries, so a Map from either side compares as its pairs. */
const entriesOf = (x: unknown): unknown => (x instanceof Map ? [...x.entries()] : x);

/** The first difference between the module's answer and the TypeScript's, or "" when none. */
function firstDifference(mod: any, ts: ReturnType<typeof tsPlaced>): string {
  const parts: [string, unknown, unknown][] = [
    ["objects", mod.objects, ts.objects],
    ["drawing", mod.drawing, ts.drawing],
    ["openings", mod.openings, ts.openings],
    ["boxed", mod.boxed, ts.boxed],
    ["placedBoxed", mod.placedBoxed, ts.placed.boxed],
    ["owned", entriesOf(mod.placed.owned), entriesOf(ts.placed.owned)],
    ["markers", entriesOf(mod.placed.markers), entriesOf(ts.placed.markers)],
    ["inViews", mod.placed.inViews, ts.placed.inViews],
    ["stamps", entriesOf(mod.placed.stamps), entriesOf(ts.placed.stamps)],
    ["stairPartsDrawn", mod.placed.stairPartsDrawn, ts.placed.stairPartsDrawn],
    ["lights", mod.placed.lights, ts.lights],
    ["skipped", mod.state.skipped, ts.setup.skipped],
    ["approximated", [...mod.state.approximated], [...ts.setup.approximated]],
  ];
  for (const [name, got, want] of parts) {
    const d = differ(got, want);
    if (d) return `${name}: ${d}`;
  }
  return "";
}

/** The module's answer on the input (made-up lists in `made`), or null when it hands the file over. */
function modAnswer(bytes: Uint8Array, made?: { objects?: any[]; lamps?: any[] }): any | null {
  try {
    return wasm.strict(341, { wanted: WANTED, file: bytes, ...(made ?? {}) }) as any;
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      handed++;
      return null;
    }
    throw e;
  }
}

const ms = (t: number): string => `${t.toFixed(1)} ms`;

let largest: { path: string; bytes: Uint8Array; arch: ArchicadRead; size: number } | null = null;

for (const path of projects) {
  const name = path.split("/").pop() ?? path;
  const bytes = new Uint8Array(readFileSync(path));
  const arch = await tsRead(bytes);
  if (!largest || bytes.length > largest.size) largest = { path, bytes, arch, size: bytes.length };
  const ts = tsPlaced(arch);
  const mod = modAnswer(bytes);
  if (mod === null) {
    console.log(`     ${name}: handed to the TypeScript (operation 341)`);
    continue;
  }
  const diff = firstDifference(mod, ts);
  check(diff === "", `${name}: the placed objects agree with the TypeScript (${ts.objects.length} objects, ${ts.placed.boxed} boxed, ${ts.drawing.length} draws)${diff ? ` first difference ${diff}` : ""}`);

  // made-up cases: the first three library parts (or lamps) of the project, changed one way at a time
  const objs = arch.libparts.objects as any[];
  const lamps = arch.libparts.lamps as any[];
  const change = (f: (o: any, i: number) => any) => ({ objects: objs.map((o, i) => (i < 3 ? f(o, i) : o)) });
  const cases: [string, { objects?: any[]; lamps?: any[] } | null][] = [
    ["no library file", change((o) => ({ ...o, libPart: undefined }))],
    ["a script that fails", change((o) => (o.libPart ? { ...o, libPart: { ...o.libPart, fileName: "no-such-part.gsm" } } : o))],
    ["zero and NaN sizes", change((o, i) => ({ ...o, a: i === 0 ? 0 : Number.NaN, b: i === 1 ? 0 : Number.NaN }))],
    ["an unknown floor", change((o) => ({ ...o, floor: "no-such-floor" }))],
    ["a mirrored part", change((o) => ({ ...o, mirrored: true }))],
    [
      "a grid marker on all stories",
      change((o) => ({
        ...o,
        libPart: { fileName: "Grid marker", subtype: GRID_MARKER, name: "Grid marker" },
        params: [
          { name: "AC_Length", value: 5 },
          { name: "AC_StoryVisibility_i", value: 1 },
          { name: "AC_MarkerStart", value: 1 },
          { name: "AC_MarkerEnd", value: 1 },
          { name: "AC_MarkerText_1", value: "A" },
        ],
      })),
    ],
    ["a lamp", lamps.length ? { lamps: lamps.map((l, i) => (i < 3 ? { ...l, on: true } : l)) } : change((o) => ({ ...o, on: true }))],
  ];
  // a part in a view's database (a section's or worksheet's) and a stamped zone's stamp, from the file's own drafting
  const view = [...arch.drafting.databases.entries()].find(([, k]) => k !== "floorPlan" && k !== "hotlinkModule");
  if (view) cases.push(["a part in a view's database", change((o) => ({ ...o, database: view[0] }))]);
  const stamp = arch.drafting.zones.find((z) => z.stamp)?.stamp;
  if (stamp) cases.push(["a stamped zone's stamp", { objects: objs.map((o, i) => (i === 0 ? { ...o, guid: stamp } : o)) }]);
  cases.push(["a drawing title", change((o) => (o.libPart ? { ...o, libPart: { ...o.libPart, subtype: "E861C53A-0000-4000-8000-000000000000" } } : o))]);
  // a section's marker: /story marker/i (ASCII case folding, so the Kelvin sign is not a k) against toLowerCase (it is one)
  cases.push(["a section marker named with a Kelvin sign", { objects: [...objs, { ...objs[0], owner: { kind: "section segment", guid: "SECT-KELVIN" }, position: { x: 0, y: 0, z: 0 }, libPart: { fileName: "Section Marker.gsm", name: "Story MarKer", subtype: "" } }] }]);
  cases.push(["a section marker named in capitals", { objects: [...objs, { ...objs[0], owner: { kind: "section segment", guid: "SECT-CAPS" }, position: { x: 0, y: 0, z: 0 }, libPart: { fileName: "Section Marker.gsm", name: "STORY MARKER", subtype: "" } }] }]);
  cases.push(["a section marker whose name has a dotless i", { objects: [...objs, { ...objs[0], owner: { kind: "section segment", guid: "SECT-DOTLESS" }, position: { x: 0, y: 0, z: 0 }, libPart: { fileName: "Section Marker.gsm", name: "Story Marıker", subtype: "" } }] }]);
  const rail = arch.structure.railings.find((rl) => Object.keys(rl.componentSegment ?? {}).length > 0);
  if (rail && objs.length) {
    const g = Object.keys(rail.componentSegment)[0];
    cases.push(["a railing post at the project's origin", { objects: [...objs, { ...objs[0], owner: { kind: "railing post", guid: g }, position: { x: 0, y: 0, z: 0 }, libPart: { fileName: "Railing Post.gsm", name: "Post", subtype: "F938E33A-329D-4A36-BE3E-85E126820996" } }] }]);
  }
  const tread = arch.structure.stairs.flatMap((s) => s.treads ?? [])[0];
  if (tread && objs.length) {
    cases.push(["a stair tread whose macro is missing", { objects: [...objs, { ...objs[0], owner: { kind: "stair tread", guid: tread }, position: { x: 0, y: 0, z: 0 }, libPart: { fileName: "No Such Tread.gsm", name: "Tread", subtype: "67D5BED0-B0D1-4A6B-8B1A-F96539D4715D" } }] }]);
  }

  // two parts alike in all but their turn and mirror share a run, and each is turned its own way
  const one = objs.find((o) => !o.owner && (ts.setup.made.get(o.guid) ?? []).some((i: number) => ts.objects[i].placement));
  if (one) {
    const twin = { ...one, guid: "a turned copy", angle: one.angle + Math.PI / 2 };
    const mirror = { ...one, guid: "a mirrored copy", mirrored: !one.mirrored };
    const made = { objects: [...objs, twin, mirror] };
    const again = tsPlaced(arch, made);
    const points = (guid: string): number[][] => {
      const out: number[][] = [];
      for (const i of again.setup.made.get(guid)!) for (const b of again.objects[i].bodies) for (const f of facesOf(b)) for (let k = 0; k < f.length; k += 3) out.push([f[k]! - one.position.x * 1000, f[k + 1]! - one.position.y * 1000]);
      return out;
    };
    const [p, q, m] = [points(one.guid), points(twin.guid), points(mirror.guid)];
    // (a mirrored face lists its corners the other way round, so the corners are looked up, not compared one by one)
    const has = (list: number[][], x: number, y: number): boolean => list.some((c) => Math.hypot(c[0]! - x, c[1]! - y) < 0.05);
    // the copy a quarter turn on: (x, y) goes to (-y, x); the mirrored one: its own x the other way
    const turned = p.length === q.length && p.every(([x, y]) => has(q, -y!, x!));
    const [c, d] = [Math.cos(one.angle), Math.sin(one.angle)];
    const mirrored = p.length === m.length && p.every(([x, y]) => has(m, x! - 2 * (x! * c + y! * d) * c, y! - 2 * (x! * c + y! * d) * d));
    check(p.length > 0 && turned && mirrored, `${name}: copies of a part, one turned and one mirrored, each stand their own way (${one.libPart?.name}, ${p.length} corners)`);
    cases.push(["copies of a part turned and mirrored", made]);
  }

  const caseNames: string[] = [];
  for (const [label, made] of cases) {
    if (!made) continue;
    const tsMade = tsPlaced(arch, made);
    const modMade = modAnswer(bytes, made);
    if (modMade === null) {
      caseNames.push(`${label}: handed over`);
      continue;
    }
    const d = firstDifference(modMade, tsMade);
    caseNames.push(`${label}${d ? ` (first difference ${d})` : ""}`);
    check(d === "", `${name}: made-up, ${label}, agrees${d ? ` first difference ${d}` : ""}`);
  }
  console.log(`     ${name}: made-up cases ${caseNames.join("; ")}`);
}

// the time on the largest public project and on a made-up file with the same objects repeated
if (largest) {
  const tsStart = performance.now();
  const ts = tsPlaced(largest.arch);
  const tsTime = performance.now() - tsStart;
  const modStart = performance.now();
  const mod = modAnswer(largest.bytes);
  const modTime = performance.now() - modStart;
  console.log(`     timing on ${largest.path.split("/").pop()} (${largest.size.toLocaleString("en")} bytes): TypeScript ${ms(tsTime)} (${ts.objects.length} objects), module ${ms(modTime)}${mod ? "" : " (handed over)"}`);
}

console.log(failures === 0 ? `all checks pass (${handed} handed to the TypeScript)` : `${failures} FAILED`);
if (failures > 0) process.exit(1);
