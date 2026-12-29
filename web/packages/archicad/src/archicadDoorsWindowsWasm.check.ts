// archicadDoorsWindows in Rust (operation 338, building_doors.rs) against the TypeScript (archicadDoorsStage, building.ts), on the
// public projects (the files archicadBuildingFileWasm uses) and on made-up doors and windows: a door in no wall, a door in a
// hotlinked module's copy of a wall, a window wider than its wall, a zero and a NaN size, a part with no library file.
// Each answer is the objects after the body cuts, the drawing with the doors' draws, the openings, the boxes, and the setup's
// skips and approximations. Run: npx tsx packages/archicad/src/archicadDoorsWindowsWasm.check.ts (from web/).

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import type { BuildingObject } from "@rodeo.build/vwx/building";
import { archicadBeamsColumns, archicadCurtainWalls, archicadDoorsStage, archicadMeshesMorphs, archicadOpenings, archicadRoofs, archicadSetup, archicadShells, archicadSkylightsStage, archicadSlabs, archicadStairsRailings, archicadWalls, splitMeshSurfaces, type DrawFn } from "./building.ts";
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
  // a project whose renovation filter hides something, for the openings it hides
  if (process.env.ARCHICAD_RENOVATION_SAMPLE) found.push(process.env.ARCHICAD_RENOVATION_SAMPLE);
  return found.sort();
})();

function tsRead(bytes: Uint8Array): Promise<ArchicadRead> {
  return readArchicad(async (off: number, len: number) => bytes.subarray(off, off + len), bytes.length);
}

/**
 * The TypeScript's chain to the doors (as archicadBuilding runs it), then the doors stage on `made` lists when given. With
 * `skylights`, the skylight stage on the same setup after the doors, and `openings` are the doors' and the skylights' (operation 340).
 */
function tsDoors(arch: ArchicadRead, made?: { doors?: any[]; windows?: any[]; skylights?: any[] }, skylights = false) {
  const r: ArchicadRead = made ? { ...arch, libparts: { ...arch.libparts, ...(made.doors ? { doors: made.doors } : {}), ...(made.windows ? { windows: made.windows } : {}), ...(made.skylights ? { skylights: made.skylights } : {}) } } : arch;
  const setup = archicadSetup(r, SETUP_PALETTE);
  const objects: BuildingObject[] = [];
  const stage = archicadWalls(r, setup, objects);
  const { slabs, slabAt } = archicadSlabs(r, setup);
  const roofCutters = archicadOpenings(r, setup, stage.walls, stage.hosts, slabs, slabAt, objects);
  const drawing: unknown[] = [];
  archicadRoofs(r, setup, objects, roofCutters, (storey, category, shape) => drawing.push({ storey, category, shape, attrs: { fillPattern: 0 } }));
  const meshSurfaces = archicadMeshesMorphs(r, setup, objects);
  archicadShells(r, setup, objects);
  const draw: DrawFn = (storey, category, shape, attrs) => drawing.push({ storey, category, shape, attrs });
  archicadBeamsColumns(r, setup, objects, draw);
  archicadStairsRailings(r, setup, draw);
  archicadCurtainWalls(r, setup, objects, new Map(), () => null);
  // the module splits the meshes' surfaces before the doors where no solid operations run (building_doors.rs objects_stages)
  splitMeshSurfaces(objects, meshSurfaces);
  const doors = archicadDoorsStage(r, setup, objects, draw, stage.hosts, stage.moduleCopyWalls);
  const openings = skylights ? [...doors.openings, ...archicadSkylightsStage(r, setup, objects)] : doors.openings;
  return { objects, drawing, openings, boxed: doors.boxed, setup, hosts: stage.hosts, moduleCopyWalls: stage.moduleCopyWalls, panels: r.libparts.objects.some((o) => o.owner?.kind === "curtain wall panel") };
}

/** The first difference between the module's answer and the TypeScript's, or "" when none. */
function firstDifference(mod: any, ts: ReturnType<typeof tsDoors>): string {
  // the TypeScript's chain here draws no curtain wall panel by its library part, which the module's does: in a project with such
  // panels only what the doors stage gives is compared (archicadBuildingFileWasm.check.ts compares the whole model)
  const panels = mod.objects.length !== ts.objects.length && ts.panels;
  const parts: [string, unknown, unknown][] = [
    ["openings", mod.openings, ts.openings],
    ...(panels ? [] : ([["objects", mod.objects, ts.objects], ["drawing", mod.drawing, ts.drawing]] as [string, unknown, unknown][])),
    ["boxed", mod.boxed, ts.boxed],
    ["skipped", mod.state.skipped, ts.setup.skipped],
    ["approximated", [...mod.state.approximated], [...ts.setup.approximated]],
  ];
  for (const [name, got, want] of parts) {
    const d = differ(got, want);
    if (d) return `${name}: ${d}`;
  }
  return "";
}

/** The module's answer on the input (a made-up list in `made`), or null when it hands the file over. */
function modAnswer(bytes: Uint8Array, made?: { doors?: any[]; windows?: any[]; skylights?: any[] }, op = 338): any | null {
  try {
    return wasm.strict(op, { wanted: WANTED, file: bytes, ...(made ?? {}) }) as any;
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      handed++;
      return null;
    }
    throw e;
  }
}

const ms = (t: number): string => `${t.toFixed(1)} ms`;
const cases: [string, (o: any, kind: "door" | "window") => any][] = [
  ["a door in no wall", (o, k) => (k === "door" ? { ...o, wall: "no-such-wall" } : o)],
  ["a window wider than its wall", (o, k) => (k === "window" ? { ...o, width: 100 } : o)],
  ["a door of no width", (o, k) => (k === "door" ? { ...o, width: 0 } : o)],
  ["a window of NaN height", (o, k) => (k === "window" ? { ...o, height: Number.NaN } : o)],
  ["a part with no library file", (o) => ({ ...o, libPart: undefined })],
  ["a part turned to the wall's other side", (o) => ({ ...o, otherSide: !o.otherSide })],
  ["a reveal measured from the wall's other face", (o) => ({ ...o, refSide: !o.refSide })],
  ["a deep reveal, the part mirrored", (o) => ({ ...o, mirrored: !o.mirrored, revealDepthFromSide: 0.123 })],
  ["a frame as thick as the wall", (o) => ({ ...o, refSide: !o.otherSide, params: [...o.params, { name: "GS_frame_wthk", type: "boolean", code: 5, value: true, dims: null, flags: 0 }] })],
  ["a hidden frame thickness", (o) => ({ ...o, refSide: !o.otherSide, params: [...o.params, { name: "gs_frame_thk", type: "length", code: 2, value: 0.07, dims: null, flags: 0x90 }] })],
];

for (const path of projects) {
  const name = path.split("/").pop() ?? path;
  const bytes = new Uint8Array(readFileSync(path));
  const arch = await tsRead(bytes);
  const ts = tsDoors(arch);
  const mod = modAnswer(bytes);
  if (mod === null) {
    // counted, not failed: the module hands over a file whose Model View Options name has a lone surrogate
    console.log(`     ${name}: handed to the TypeScript (operation 338; a lone surrogate in a Model View Options name)`);
    continue;
  }
  const diff = firstDifference(mod, ts);
  check(diff === "", `${name}: the doors and windows agree with the TypeScript (${ts.openings.length} openings, ${ts.boxed} boxed)${diff ? ` first difference ${diff}` : ""}`);

  // made-up cases: the first three doors (or windows) of the project, changed one way at a time
  const doors0 = arch.libparts.doors as any[];
  const windows0 = arch.libparts.windows as any[];
  const caseNames: string[] = [];
  const hiddenLayer = arch.attributes.layers.find((l) => l.renovation)?.index;
  const hiddenWall = arch.construction.walls.find((w) => w.layer === hiddenLayer && ts.hosts.has(w.guid))?.guid;
  const renovated: typeof cases = [];
  if (hiddenLayer !== undefined) renovated.push(["an opening the renovation filter hides", (o) => ({ ...o, layer: hiddenLayer })]);
  if (hiddenWall !== undefined) renovated.push(["an opening in a wall the renovation filter hides", (o) => ({ ...o, wall: hiddenWall })]);
  for (const [label, change] of [...cases, ...renovated]) {
    const made = {
      doors: doors0.map((o, i) => (i < 3 ? change(o, "door") : o)),
      windows: windows0.map((o, i) => (i < 3 ? change(o, "window") : o)),
    };
    const tsMade = tsDoors(arch, made);
    const modMade = modAnswer(bytes, made);
    if (modMade === null) {
      caseNames.push(`${label}: handed over`);
      continue;
    }
    const d = firstDifference(modMade, tsMade);
    caseNames.push(`${label}${d ? ` (first difference ${d})` : ""}`);
    check(d === "", `${name}: made-up, ${label}, agrees${d ? ` first difference ${d}` : ""}`);
  }
  // a door in a hotlinked module's own copy of a wall (the walls the module's copies are, when the project has any)
  const copies = [...ts.moduleCopyWalls];
  if (copies.length) {
    const copy = copies[0];
    const made = { doors: doors0.map((o, i) => (i < 3 ? { ...o, wall: copy } : o)) };
    const d = firstDifference(modAnswer(bytes, made) ?? {}, tsDoors(arch, made));
    check(d === "", `${name}: made-up, a door in a module's copy of a wall, agrees${d ? ` first difference ${d}` : ""}`);
  }
  console.log(`     ${name}: cases ${caseNames.join("; ") || "none"}`);

  // skylights (operation 340, the doors then the skylights on the same setup): the file's own, then made-up ones on the
  // project's first story, changed one way at a time (a made-up one stands in for the file's list)
  const fileSkylights = arch.libparts.skylights as any[];
  const storyFloor = (arch.attributes as any).stories?.[0]?.guid ?? null;
  const template = {
    id: "made-skylight",
    guid: "0123456789abcdef0123456789abcdef",
    floor: storyFloor,
    layer: 1,
    libPart: null,
    params: [],
    roof: null,
    mirrored: false,
    otherSide: false,
    width: 1.2,
    height: 0.8,
    level: 3,
    position: { x: 2, y: 4 },
    azimuth: 0.5,
    pitch: 0.7,
  };
  const skyCases: [string, (s: any) => any][] = [
    ["a skylight of no width", (s) => ({ ...s, width: 0 })],
    ["a skylight of NaN height", (s) => ({ ...s, height: Number.NaN })],
    ["a skylight on an unknown floor", (s) => ({ ...s, floor: "no-such-floor" })],
    ["a skylight on no floor", (s) => ({ ...s, floor: null })],
    ["a skylight at pitch 0", (s) => ({ ...s, pitch: 0 })],
    ["a skylight at pitch 90 degrees", (s) => ({ ...s, pitch: Math.PI / 2 })],
    ["a skylight whose azimuth is past a full turn", (s) => ({ ...s, azimuth: 7 * Math.PI + 0.25 })],
    ["a skylight with a library part and a layer", (s) => ({ ...s, libPart: { name: "  Roof light  " }, layer: 2 })],
    ["a skylight with a NaN level", (s) => ({ ...s, level: Number.NaN })],
    ["a skylight in a roof that isn't there", (s) => ({ ...s, roof: "no-such-roof" })],
  ];
  if (hiddenLayer !== undefined) skyCases.push(["a skylight the renovation filter hides", (s) => ({ ...s, layer: hiddenLayer })]);
  // in the project's first roof, at the middle of its pivot line, its hole's edges each way its part can set them
  const roof = arch.construction.roofs[0];
  if (roof) {
    const { begin: b, end: e } = roof.pivot;
    const inRoof = { roof: roof.guid, floor: roof.floor, position: { x: (b.x + e.x) / 2, y: (b.y + e.y) / 2 }, level: roof.level + roof.thickness / Math.cos(roof.slope), pitch: roof.slope, azimuth: Math.atan2(e.y - b.y, e.x - b.x) + (roof.side === 1 ? 0 : Math.PI) };
    const set = (values: Record<string, unknown>) => Object.entries(values).map(([name, value]) => ({ name, type: "real", code: 3, value, dims: null, flags: 0 }));
    skyCases.push(
      ["a skylight in a roof", (s) => ({ ...s, ...inRoof })],
      ["a skylight with plumb edges", (s) => ({ ...s, ...inRoof, mirrored: true, params: set({ AC_edge_upper_type: 0, AC_edge_lower_type: 0 }) })],
      ["a skylight with level edges", (s) => ({ ...s, ...inRoof, params: set({ AC_edge_upper_type: 2, AC_edge_lower_type: 2 }) })],
      ["a skylight whose edges meet", (s) => ({ ...s, ...inRoof, height: 0.1, params: set({ AC_edge_upper_type: 3, AC_edge_upper_angle: 140, AC_edge_lower_type: 3, AC_edge_lower_angle: 120 }) })],
      ["a skylight with a hole of set depths", (s) => ({ ...s, ...inRoof, params: set({ AC_Custom_3D_Hole: true, gs_hole_outside_depth: 0.02, gs_hole_edge_upper_depth: 0.03, gs_hole_edge_lower_depth: 0.05 }) })],
      ["a skylight drawn by a window's scripts", (s) => ({ ...s, ...inRoof, libPart: windows0[0]?.libPart ?? null, params: windows0[0]?.params ?? [] })]
    );
  }
  const skyNames: string[] = [];
  const fileSky = modAnswer(bytes, undefined, 340);
  if (fileSky === null) {
    skyNames.push("the file's skylights: handed over");
  } else {
    const d = firstDifference(fileSky, tsDoors(arch, undefined, true));
    check(d === "", `${name}: the doors and the file's ${fileSkylights.length} skylights agree with the TypeScript${d ? ` first difference ${d}` : ""}`);
  }
  for (const [label, change] of skyCases) {
    const made = { skylights: [change(template)] };
    const modSky = modAnswer(bytes, made, 340);
    if (modSky === null) {
      skyNames.push(`${label}: handed over`);
      continue;
    }
    const d = firstDifference(modSky, tsDoors(arch, made, true));
    skyNames.push(`${label}${d ? ` (first difference ${d})` : ""}`);
    check(d === "", `${name}: made-up, ${label}, agrees${d ? ` first difference ${d}` : ""}`);
  }
  const three = { skylights: skyCases.map(([, change]) => change(template)) };
  const modThree = modAnswer(bytes, three, 340);
  if (modThree !== null) {
    const d = firstDifference(modThree, tsDoors(arch, three, true));
    check(d === "", `${name}: made-up, every skylight case in one list, agrees${d ? ` first difference ${d}` : ""}`);
    const made3 = modThree.openings.filter((o: any) => o.properties?.["Archicad Skylight"]).length;
    console.log(`     ${name}: the made-up list gives ${modThree.openings.length} openings, ${made3} of them skylights, ${modThree.state.skipped["skylights of no size"] ?? 0} skylights skipped as of no size`);
  }
  console.log(`     ${name}: ${fileSkylights.length} skylights in the file; skylight cases ${skyNames.join("; ")}`);
}

// the time on the largest project, each way (the module's answer and the TypeScript's doors stage on the same read)
const largest = [...projects].sort((a, b) => statSync(b).size - statSync(a).size)[0];
if (largest) {
  const bytes = new Uint8Array(readFileSync(largest));
  const arch = await tsRead(bytes);
  const tsTimes: number[] = [];
  const modTimes: number[] = [];
  for (let i = 0; i < 3; i++) {
    let t = performance.now();
    tsDoors(arch);
    tsTimes.push(performance.now() - t);
    t = performance.now();
    modAnswer(bytes);
    modTimes.push(performance.now() - t);
  }
  console.log(`time ${largest.split("/").pop()} (${(bytes.length / 1048576).toFixed(1)} MB): chain and doors in TypeScript best ${ms(Math.min(...tsTimes))}, module best ${ms(Math.min(...modTimes))}`);
}

console.log(`handed to the TypeScript: ${handed}`);
process.exit(failures ? 1 : 0);
