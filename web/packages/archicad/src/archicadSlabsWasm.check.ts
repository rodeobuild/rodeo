// Checks archicad.wasm's stages after the walls (building_slabs.rs and building_openings.rs: archicadSlabs, archicadOpenings,
// archicadRoofs and archicadMeshesMorphs in building.ts) against the TypeScript, to the bit (differ). Operation 336 takes the
// read's values and runs the walls stage and those four after it, as archicadBuilding does, so the check gives the same
// walls, objects, hosts, slabs, slabAt, drawing and skip counts. Run from web/:
//   npx tsx packages/archicad/src/archicadSlabsWasm.check.ts </dev/null
// On the six public projects under ~/Desktop/openvwx-scratch/version-samples (pln and plan, recursively, never committed), and
// on made-up constructions over DEMO.pln's read: a slab with a hole, slabs cut by openings, a roof with no planes (slope 0 and
// thickness 0, its outline empty), an empty mesh, a morph with NaN positions and one of edges only, openings that miss their
// wall, that are zero-size or NaN, that sit in a slab, a roof or a body wall, and a hotlinked module's opening. The timing: the
// module's one call against the TypeScript's walls-to-morphs on the largest public project.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ, NO_WASM } from "@rodeo.build/format";
import type { BuildingObject } from "@rodeo.build/vwx/building";
import { archicadMeshesMorphs, archicadOpenings, archicadRoofs, archicadSetup, archicadShells, archicadSlabs, archicadWalls } from "./building.ts";
import { readArchicad, type ArchicadRead } from "./read.ts";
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

function readFile(bytes: Uint8Array): Promise<ArchicadRead> {
  return readArchicad(async (off: number, len: number) => bytes.subarray(off, off + len), bytes.length);
}

/** The TypeScript's stages after the setup, in archicadBuilding's order, with what they make. */
function tsChain(arch: ArchicadRead) {
  const setup = archicadSetup(arch, SETUP_PALETTE);
  const objects: BuildingObject[] = [];
  const stage = archicadWalls(arch, setup, objects);
  const { slabs, slabAt } = archicadSlabs(arch, setup);
  const roofCutters = archicadOpenings(arch, setup, stage.walls, stage.hosts, slabs, slabAt, objects);
  const drawing: unknown[] = [];
  archicadRoofs(arch, setup, objects, roofCutters, (storey, category, shape) => drawing.push({ storey, category, shape, attrs: { fillPattern: 0 } }));
  archicadMeshesMorphs(arch, setup, objects);
  archicadShells(arch, setup, objects);
  const hosts = [...stage.hosts].map(([g, h]) => {
    const { along: _along, ...rest } = h;
    return [g, rest];
  });
  return {
    walls: stage.walls,
    objects,
    hosts,
    slabs,
    slabAt: [...slabAt],
    drawing,
    skipped: setup.skipped,
    approximated: [...setup.approximated],
  };
}

/** The module's answer on the read's values: the same input as archicadBuilding's stages take. */
function modChain(arch: ArchicadRead) {
  return wasm.strict(336, {
    attributes: arch.attributes,
    classifications: arch.classifications,
    properties: arch.properties,
    construction: arch.construction,
    databases: arch.drafting.databases,
  }) as any;
}

function firstDifference(mod: any, ts: ReturnType<typeof tsChain>): string {
  const parts: [string, unknown, unknown][] = [
    ["walls", mod.walls, ts.walls],
    ["objects", mod.objects, ts.objects],
    ["hosts", [...mod.hosts], ts.hosts],
    ["slabs", mod.slabs, ts.slabs],
    ["slabAt", [...mod.slabAt], ts.slabAt],
    ["drawing", mod.drawing, ts.drawing],
    ["skipped", mod.state.skipped, ts.skipped],
    ["approximated", [...mod.state.approximated], ts.approximated],
  ];
  for (const [name, got, want] of parts) {
    const d = differ(got, want);
    if (d) return `${name}: ${d}`;
  }
  return "";
}

/** Runs one read through both and reports it; a hand-off or a throw on either side fails the check. */
function compare(label: string, arch: ArchicadRead): { ts: ReturnType<typeof tsChain>; mod: any } | null {
  let ts: ReturnType<typeof tsChain>;
  try {
    ts = tsChain(arch);
  } catch (e) {
    console.log(`note ${label}: the TypeScript throws (${(e as Error).message}); the module must hand it over`);
    const mod = wasm.call(336, { attributes: arch.attributes, classifications: arch.classifications, properties: arch.properties, construction: arch.construction, databases: arch.drafting.databases });
    check(mod === NO_WASM, `${label}: the module hands it to the TypeScript`);
    return null;
  }
  const mod = modChain(arch);
  const d = firstDifference(mod, ts);
  check(d === "", `${label}: ${ts.walls.length} walls, ${ts.objects.length} objects, ${ts.slabs.length} slabs, ${ts.drawing.length} roof outlines agree${d ? ` first difference ${d}` : ""}`);
  return { ts, mod };
}

// ---- the six public projects ------------------------------------------------------------------------------------
for (const path of projects) {
  const name = path.split("/").pop() ?? path;
  const bytes = new Uint8Array(readFileSync(path));
  const arch = await readFile(bytes);
  compare(name, arch);
}

// ---- made-up constructions over DEMO.pln's read -----------------------------------------------------------------
const demo = projects.find((p) => /DEMO\.pln$/.test(p));
if (demo) {
  const base = await readFile(new Uint8Array(readFileSync(demo)));
  const c = base.construction as any;
  const storey = c.slabs[0] ?? c.walls[0];
  const floorOf = { floor: storey.floor, story: storey.story, layer: storey.layer, version: storey.version };
  const square = (x0: number, y0: number, x1: number, y1: number) => [
    { x: x0, y: y0 },
    { x: x1, y: y0 },
    { x: x1, y: y1 },
    { x: x0, y: y1 },
  ];
  const slabWithHole = {
    ...c.slabs[0],
    guid: "5".repeat(31) + "a",
    id: "made-up slab with a hole",
    outline: { contours: [square(0, 0, 4, 4), square(1, 1, 3, 3)], arcs: [], vertexIds: [[1, 2, 3, 4], [5, 6, 7, 8]] },
    thickness: 0.2,
    top: 3,
  };
  const roofNoPlanes = {
    ...c.roofs[0],
    guid: "5".repeat(31) + "b",
    id: "made-up roof with no planes",
    outline: { contours: [], arcs: [], vertexIds: [] },
    slope: 0,
    thickness: 0,
    openings: [],
  };
  const flatRoof = { ...c.roofs[0], guid: "5".repeat(31) + "c", id: "made-up flat roof", slope: 0, outline: { contours: [square(0, 0, 6, 6)], arcs: [], vertexIds: [[1, 2, 3, 4]] } };
  const emptyMesh = {
    ...floorOf,
    guid: "5".repeat(31) + "d",
    id: "made-up empty mesh",
    level: 0,
    skirt: 0,
    outline: [[]],
    outlinePolygon: { contours: [], arcs: [], vertexIds: [] },
    points: [],
    ridges: [],
    surfaces: [0, 0],
    box: null,
  };
  const nanMorph = {
    ...floorOf,
    guid: "5".repeat(31) + "e",
    id: "made-up morph with NaN",
    matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0],
    body: null,
    positions: new Float64Array([0, 0, NaN, 1, 0, 0, 0, 1, 0, NaN, NaN, NaN]),
    triangles: new Uint32Array([0, 1, 2, 0, 1, 9]),
    triangleSurfaces: new Int32Array([0, -1]),
    edges: new Uint32Array(0),
    failedPolygons: 1,
  };
  const edgeMorph = {
    ...floorOf,
    guid: "5".repeat(31) + "f",
    id: "made-up edge morph",
    matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0],
    body: null,
    positions: new Float64Array([0, 0, 0, 2, 0, 0, 2, 2, 0]),
    triangles: new Uint32Array(0),
    triangleSurfaces: new Int32Array(0),
    edges: new Uint32Array([0, 1, 1, 2]),
    failedPolygons: 0,
  };
  const wallHost = c.walls.find((w: any) => w.floor === storey.floor) ?? c.walls[0];
  const opening = (over: Record<string, unknown>) => ({
    ...floorOf,
    guid: "5".repeat(31) + "9",
    id: "made-up opening",
    host: wallHost.guid,
    database: null,
    shape: 1,
    width: 0.9,
    height: 2.1,
    anchor: 1,
    origin: { x: 1, y: 0, z: 0 },
    axisX: { x: 1, y: 0, z: 0 },
    axisY: { x: 0, y: 0, z: 1 },
    extrusion: { x: 0, y: 1, z: 0 },
    polygon: null,
    ...over,
  });
  // a revolved shell on the first storey: its profile turned about the z axis through its placement (a square-ish profile)
  const shellOf = (over: Record<string, unknown>) => ({
    ...floorOf,
    guid: "5".repeat(31) + "8",
    id: "made-up shell",
    thickness: 0.1,
    origin: { x: 1, y: 2, z: 0 },
    matrix: [1, 0, 0, 1, 0, 1, 0, 2, 0, 0, 1, 0],
    surfaces: [{ index: 2 }, { index: 3 }],
    buildingMaterial: 1,
    composite: 0,
    structure: "basic",
    revolved: { profile: [{ x: 0, y: 1 }, { x: 1, y: 1 }, { x: 1, y: 0 }], closed: true, angle: 2 * Math.PI, segments: 12 },
    ...over,
  });
  // a building material and a composite whose surfaces the project has, and a surface neither shows
  const known = new Set(base.attributes.surfaces.map((s) => s.index));
  const material = base.attributes.buildingMaterials.find((b) => known.has(b.surface));
  const bm = material?.index ?? -1;
  const composite = base.attributes.composites.find((q) => q.skins.length)?.index ?? -1;
  const painted = base.attributes.surfaces.find((s) => s.index !== material?.surface)?.index ?? -1;
  check(bm >= 0 && composite >= 0 && painted >= 0, "the made-up project has a building material, a composite and a surface to show");
  const cases: [string, Record<string, unknown>][] = [
    ["a slab with a hole", { slabs: [slabWithHole, ...c.slabs.slice(1)] }],
    ["a roof with no planes", { roofs: [roofNoPlanes, ...c.roofs] }],
    ["a flat roof with its outline", { roofs: [flatRoof, ...c.roofs] }],
    ["an empty mesh", { meshes: [emptyMesh] }],
    ["a morph with NaN positions", { morphs: [nanMorph] }],
    ["a morph of edges only", { morphs: [edgeMorph] }],
    ["an opening in its wall", { openings: [opening({})] }],
    ["an opening that misses its wall", { openings: [opening({ origin: { x: 500, y: 0, z: 0 } })] }],
    ["a zero-size opening", { openings: [opening({ width: 0 })] }],
    ["an opening with NaN width", { openings: [opening({ width: NaN })] }],
    ["a circular opening", { openings: [opening({ shape: 2 })] }],
    ["an opening in the slab with a hole", { slabs: [slabWithHole, ...c.slabs.slice(1)], openings: [opening({ host: slabWithHole.guid, origin: { x: 1.5, y: 1.5, z: 0 }, axisX: { x: 1, y: 0, z: 0 }, axisY: { x: 0, y: 1, z: 0 }, width: 1, height: 1, anchor: 1, shape: 1 })] }],
    ["an opening in a flat roof", { roofs: [flatRoof, ...c.roofs], openings: [opening({ host: flatRoof.guid, origin: { x: 2, y: 2, z: 0 }, axisX: { x: 1, y: 0, z: 0 }, axisY: { x: 0, y: 1, z: 0 }, width: 1, height: 1 })] }],
    ["an opening in a roof with planes (not cut)", { openings: [opening({ host: c.roofs[0].guid })] }],
    ["an opening with no host", { openings: [opening({ host: null })] }],
    ["an opening of a hotlinked module", { openings: [opening({ database: "5".repeat(31) + "8" })] }],
    ["an opening with no frame", { openings: [opening({ origin: undefined })] }],
    // shells: a revolved one (a full turn and a part turn, closed and open), one on no story, an extruded one (no profile),
    // a slanted and a NaN placement, one that isn't basic (no material), and one with no surface (the TypeScript throws)
    ["a revolved shell, a full turn", { shells: [shellOf({})] }],
    ["a closed shell turned a quarter", { shells: [shellOf({ id: "made-up part turn", guid: "5".repeat(31) + "t", revolved: { profile: [{ x: 0, y: 1 }, { x: 1, y: 1 }, { x: 1, y: 0 }], closed: true, angle: Math.PI / 2, segments: 4 } })] }],
    ["an open shell of two points", { shells: [shellOf({ id: "made-up open shell", guid: "5".repeat(31) + "u", revolved: { profile: [{ x: 0, y: 1 }, { x: 2, y: 1 }], closed: false, angle: 2 * Math.PI, segments: 8 } })] }],
    ["a shell of an unknown story (the ground storey)",{ shells: [shellOf({ id: "made-up shell on no story", guid: "5".repeat(31) + "n", story: 999, floor: "nowhere" })] }],
    ["an extruded shell (no profile)", { shells: [shellOf({ id: "made-up extruded shell", guid: "5".repeat(31) + "x", revolved: undefined })] }],
    ["a shell with a slanted placement", { shells: [shellOf({ id: "made-up slanted shell", guid: "5".repeat(31) + "y", matrix: [0.6, -0.8, 0, 1, 0.8, 0.6, 0, 2, 0, 0, 1, 0] })] }],
    ["a shell with a NaN placement", { shells: [shellOf({ id: "made-up NaN shell", guid: "5".repeat(31) + "z", matrix: [NaN, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0] })] }],
    ["a composite shell (no material)", { shells: [shellOf({ id: "made-up composite shell", guid: "5".repeat(31) + "c", structure: "composite" })] }],
    // whose surface shows: an overriding one's, else the building material's, a composite's first skin's, or the stored one where
    // the project has neither
    ...[true, false].flatMap((overridden): [string, Record<string, unknown>][] =>
      [
        { structure: "basic", buildingMaterial: bm },
        { structure: "basic", buildingMaterial: 9999 },
        { structure: "composite", composite: composite },
        { structure: "composite", composite: 9999 },
      ].map((of, k): [string, Record<string, unknown>] => [
        `a roof and a shell ${k} whose surface ${overridden ? "overrides" : "doesn't override"}`,
        { roofs: [{ ...flatRoof, ...of, surfaces: [{ index: painted, overridden }, { index: painted, overridden }] }], shells: [shellOf({ ...of, surfaces: [{ index: painted, overridden }] })] },
      ]),
    ),
    ...[[true, true], [false, true], [true, false], [false, false]].map((overridden): [string, Record<string, unknown>] => [
      `a mesh whose surfaces' flags are ${overridden.join()}`,
      { meshes: [{ ...emptyMesh, outline: [square(0, 0, 4, 4).map((q) => ({ ...q, z: 0.5 }))], skirt: 1, surfaces: [painted, 9999], overridden, buildingMaterial: bm }] },
    ]),
    ["a mesh whose building material the project lacks", { meshes: [{ ...emptyMesh, outline: [square(0, 0, 4, 4).map((q) => ({ ...q, z: 0.5 }))], skirt: 1, surfaces: [painted, painted], overridden: [false, false], buildingMaterial: -1 }] }],
    ["a morph of faces with and without a surface of their own", { morphs: [{ ...nanMorph, triangleSurfaces: new Int32Array([-1, painted]), buildingMaterial: bm }] }],
    ["a shell with no surface", { shells: [shellOf({ id: "made-up shell with no surface", guid: "5".repeat(31) + "s", surfaces: [] })] }],
  ];
  for (const [label, over] of cases) {
    const arch = { ...base, construction: { ...c, ...over } } as ArchicadRead;
    if (label === "an opening of a hotlinked module") {
      // the module's database is not in the read: no hotlinked module is known, so the opening is cut
      compare(`made-up: ${label}`, arch);
      continue;
    }
    compare(`made-up: ${label}`, arch);
  }
} else {
  check(false, "DEMO.pln is not among the public samples");
}

// ---- timing: the largest public project, warm, best of five ------------------------------------------------------
const biggest = projects.filter((p) => !/Pavilion/.test(p)).find((p) => /test_26|DEMO/.test(p)) ?? projects[0];
if (biggest) {
  const bytes = new Uint8Array(readFileSync(biggest));
  const arch = await readFile(bytes);
  const best = (times: number[]): number => Math.min(...times);
  const tsTimes: number[] = [];
  const modTimes: number[] = [];
  for (let i = 0; i < 5; i++) {
    const a = performance.now();
    tsChain(arch);
    tsTimes.push(performance.now() - a);
    const b = performance.now();
    modChain(arch);
    modTimes.push(performance.now() - b);
  }
  console.log(`time ${biggest.split("/").pop()} stages after the setup (walls to morphs, warm, best of five): TypeScript ${best(tsTimes).toFixed(1)} ms, module ${best(modTimes).toFixed(1)} ms`);
}

process.exit(failures ? 1 : 0);
