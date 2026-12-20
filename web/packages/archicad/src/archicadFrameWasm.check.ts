// Checks archicad.wasm's frame stages (building_frame.rs, probe operation 337) against the TypeScript seams in building.ts:
// archicadBeamsColumns ("beams"), archicadStairsRailings ("stairs") and archicadCurtainWalls ("curtain"), to the bit (differ).
// Each stage runs on a fresh setup (archicadSetup over the read), as the TypeScript's archicadBuilding gives it.
// On the six public projects under ~/Desktop/openvwx-scratch/version-samples (pln and plan, recursively, never committed),
// and on made-up structures over DEMO.pln's and Pavilion_Final.pla's reads: zero-length, slanted, curved, NaN and huge
// coordinates, a profile that doesn't exist, a column on a missing story, zero-width sections, a curtain wall with no frames
// or panels, a curtain panel made by its own library part (handed to the TypeScript). A curtain panel with its own library part
// in a public project is handed over too (it runs GDL, which is G6c's). Run from web/:
//   npx tsx packages/archicad/src/archicadFrameWasm.check.ts </dev/null

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ, NO_WASM } from "@rodeo.build/format";
import type { BuildingObject } from "@rodeo.build/vwx/building";
import { archicadBeamsColumns, archicadCurtainWalls, archicadSetup, archicadStairsRailings, type DrawFn } from "./building.ts";
import type { PlacedObject } from "./libparts.ts";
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

async function readFile(path: string): Promise<ArchicadRead> {
  const bytes = new Uint8Array(readFileSync(path));
  return readArchicad(async (off: number, len: number) => bytes.subarray(off, off + len), bytes.length);
}

type Stage = "beams" | "stairs" | "curtain";

/** The TypeScript seam's answer on a read: a fresh setup, the stage, and the setup's state after it. */
function tsStage(stage: Stage, arch: ArchicadRead, ownParts: ReadonlyMap<string, PlacedObject> = new Map<string, PlacedObject>()) {
  const setup = archicadSetup(arch, SETUP_PALETTE);
  const objects: BuildingObject[] = [];
  const drawing: unknown[] = [];
  const draw: DrawFn = (storey, category, shape, attrs) => drawing.push({ storey, category, shape, attrs });
  let stairsDrawn: number | undefined;
  if (stage === "beams") archicadBeamsColumns(arch, setup, objects, draw);
  else if (stage === "stairs") stairsDrawn = archicadStairsRailings(arch, setup, draw).stairsDrawn;
  else archicadCurtainWalls(arch, setup, objects, ownParts, () => null);
  return { objects, drawing, stairsDrawn, state: { categories: setup.categories, skipped: setup.skipped, approximated: [...setup.approximated], lineCounts: setup.lineCounts, symbolBudget: { left: setup.symbolBudget.left } } };
}

/** The module's answer on a read's structure (its attributes, classifications and properties as the setup takes them). */
function modStage(stage: Stage, arch: ArchicadRead, structure: unknown, strict = true, ownPanels: unknown[] = []): any {
  const input = { stage, attributes: arch.attributes, classifications: arch.classifications, properties: arch.properties, structure, ownPanels };
  return strict ? (wasm.strict(337, input) as any) : (wasm.call(337, input) as any);
}

function firstDifference(mod: any, ts: ReturnType<typeof tsStage>): string {
  const parts: [string, unknown, unknown][] = [
    ["objects", mod.objects, ts.objects],
    ["drawing", mod.drawing, ts.drawing],
    ["stairsDrawn", mod.stairsDrawn, ts.stairsDrawn],
    ["categories", mod.state.categories, ts.state.categories],
    ["skipped", mod.state.skipped, ts.state.skipped],
    ["approximated", [...mod.state.approximated], ts.state.approximated],
    ["lineCounts", mod.state.lineCounts, ts.state.lineCounts],
    ["symbolBudget", mod.state.symbolBudget, ts.state.symbolBudget],
  ];
  for (const [name, got, want] of parts) {
    const d = differ(got, want);
    if (d) return `${name}: ${d}`;
  }
  return "";
}

/** The curtain walls' panels made by their own library parts (the guids the TypeScript's panelPart map holds). */
function ownPanelGuids(arch: ArchicadRead): string[] {
  return arch.libparts.objects.filter((o) => o.owner?.kind === "curtain wall panel").map((o) => o.owner!.guid);
}

/** Runs one stage on one read through both; a hand-off on the module's side counts only where the TypeScript has its own panel. */
function compare(label: string, stage: Stage, arch: ArchicadRead, structure: unknown = arch.structure): void {
  const own = ownPanelGuids(arch);
  if (stage === "curtain" && own.length) {
    const mod = modStage(stage, arch, structure, false, own);
    check(mod === NO_WASM, `${label}: the curtain walls with ${own.length} panels of their own library parts are handed to the TypeScript`);
    return;
  }
  const ts = tsStage(stage, arch);
  const mod = modStage(stage, arch, structure);
  const d = firstDifference(mod, ts);
  check(d === "", `${label} ${stage}: ${ts.objects.length} objects, ${ts.drawing.length} drawing items agree${d ? ` first difference ${d}` : ""}`);
}

// ---- the six public projects ------------------------------------------------------------------------------------------
const reads = new Map<string, ArchicadRead>();
for (const path of projects) {
  const name = path.split("/").pop() ?? path;
  const arch = await readFile(path);
  reads.set(name, arch);
  for (const stage of ["beams", "stairs", "curtain"] as Stage[]) compare(name, stage, arch);
}

// ---- made-up structures ------------------------------------------------------------------------------------------------
const demo = reads.get("DEMO.pln");
const pavilion = reads.get("Pavilion_Final.pla");
if (demo && pavilion) {
  const s = demo.structure as any;
  const beam = s.beams[0];
  const column = s.columns[0];
  const stair = s.stairs[0];
  const railing = s.railings[0];
  const cw = (pavilion.structure as any).curtainWalls[0];
  const pt = (x: number, y: number, z = 0) => ({ x, y, z });
  const axis = (b: [number, number, number], e: [number, number, number]) => ({ begin: pt(...b), end: pt(...e) });
  const rect = (w: number, h: number) => ({ kind: "rectangular", width: w, height: h, profile: null, parts: [] });

  const beams = [
    { ...beam, axis: axis([0, 0, 3], [0, 0, 3]) },
    { ...beam, axis: null, begin: { x: 2, y: 2 }, end: { x: 2, y: 2 } },
    { ...beam, axis: null, slant: 0.6 },
    { ...beam, arc: 1.2 },
    { ...beam, arc: -2.5, axis: axis([0, 0, 0], [4000, 0, 0]) },
    { ...beam, axis: { begin: pt(NaN, 0, 0), end: pt(5000, 5000, 0) } },
    { ...beam, axis: { begin: pt(1e12, -1e12, 0), end: pt(-1e12, 1e12, 3) } },
    { ...beam, segments: [{ ...beam.segments[0], section: { kind: "profile", profile: 999, parts: [] } }] },
    { ...beam, segments: [{ ...beam.segments[0], section: { kind: "profile", profile: 999, parts: [] }, bounds: { minX: 0, minY: 0, maxX: 300, maxY: 500 } }] },
    { ...beam, segments: [] },
    { ...beam, segments: [{ ...beam.segments[0], section: rect(0, 300) }] },
    { ...beam, axis: null, anchor: 0, segments: [{ ...beam.segments[0], section: rect(200, 400) }] },
    { ...beam, axis: null, anchor: 6, segments: [{ ...beam.segments[0], section: { kind: "circular", diameter: 250 } }] },
    { ...beam, floor: 987654, story: 987654 },
    // a profile of its own parts (two parts, one with an arc and a hole's contour), and the project's first profile by index
    {
      ...beam,
      segments: [
        {
          ...beam.segments[0],
          section: {
            kind: "profile",
            profile: null,
            parts: [
              { buildingMaterial: 1, contours: [{ points: [pt(0, 0), pt(0.3, 0), pt(0.3, 0.5), pt(0, 0.5)], arcs: [{ from: 1, angle: 0.5 }] }] },
              { buildingMaterial: 2, contours: [{ points: [pt(0.1, 0.1), pt(0.2, 0.1), pt(0.2, 0.2)], arcs: [] }] },
            ],
          },
        },
      ],
    },
    ...(demo.attributes.profiles.length
      ? [{ ...beam, segments: [{ ...beam.segments[0], section: { kind: "profile", profile: demo.attributes.profiles[0].index, parts: [] } }] }]
      : []),
  ];
  const columns = [
    { ...column, height: 0 },
    { ...column, height: null, topFloor: column.floor, topOffset: 2500, bottomOffset: 100 },
    { ...column, axis: axis([1000, 0, 0], [1200, 400, 3000]), rotation: 0.4 },
    { ...column, axis: axis([0, 0, 0], [0, 0, 0]) },
    { ...column, axis: null, slant: 0.3 },
    { ...column, origin: { x: NaN, y: 0 } },
    { ...column, origin: { x: 1e12, y: -1e12 } },
    { ...column, segments: [{ ...column.segments[0], section: { kind: "profile", profile: 555, parts: [] } }] },
    { ...column, segments: [{ ...column.segments[0], section: { kind: "circular", diameter: 400 } }] },
    { ...column, floor: 987654, story: 987654 },
    { ...column, segments: [{ ...column.segments[0], section: rect(0, 0) }] },
  ];
  const stairs = [
    { ...stair, placement: null },
    { ...stair, stepLines: [] },
    { ...stair, outline: stair.outline.slice(0, 2) },
    { ...stair, placement: { ...stair.placement, matrix: [NaN, 0, 0, 0, 1, 0] } },
    { ...stair, walkingLine: [] },
  ];
  const railings = [
    { ...railing, nodes: [railing.nodes.find((p: unknown) => p !== null)] },
    { ...railing, nodes: [null, ...railing.nodes] },
    { ...railing, placement: null },
  ];
  const curtains = [
    { ...cw, frames: [], panels: [] },
    { ...cw, panels: [], frames: cw.frames.map((f: any) => ({ ...f, section: { ...f.section, width: 0 } })) },
    { ...cw, frames: cw.frames.map((f: any) => ({ ...f, boundsOfBody: true, bounds: { min: pt(0, 0, 0), max: pt(1000, 0, 3000) } })), panels: [] },
    { ...cw, frames: cw.frames.map((f: any) => ({ ...f, axis: null })), panels: [] },
    { ...cw, panels: [{ ...cw.panels[0], polygon: [pt(0, 0, 0), pt(1000, 0, 0), pt(1000, 0, 2000)] }], frames: [] },
    { ...cw, panels: [{ ...cw.panels[0], polygon: null, frames: [] }], frames: [] },
    // a scheme of zero spacing: its frames' depths are nothing (no box), its panels as they are
    { ...cw, frames: cw.frames.map((f: any) => ({ ...f, section: { ...f.section, depthTo: f.section?.depthFrom } })) },
    // a curved base line: the segments carry an arc, which the stage does not read (its frames run straight between their axes)
    { ...cw, segments: cw.segments.map((s: any) => ({ ...s, arcAngle: 0.7, centre: pt(0, 0) })) },
  ];
  const stageCases: [string, Stage, unknown[], ArchicadRead][] = [];
  for (const b of beams) stageCases.push(["made-up beam", "beams", b, demo]);
  for (const c of columns) stageCases.push(["made-up column", "beams", c, demo]);
  for (const st of stairs) stageCases.push(["made-up stair", "stairs", st, demo]);
  for (const rl of railings) stageCases.push(["made-up railing", "stairs", rl, demo]);
  for (const c of curtains) stageCases.push(["made-up curtain wall", "curtain", c, pavilion]);

  for (const [label, stage, item, base] of stageCases) {
    // one element of the list in the structure's own list, the rest of the read as it is
    const key = stage === "curtain" ? "curtainWalls" : stage === "stairs" ? (label.includes("stair") ? "stairs" : "railings") : label.includes("column") ? "columns" : "beams";
    const structure = { ...base.structure, [key]: [item] };
    const arch = { ...base, structure } as ArchicadRead;
    let ts;
    try {
      ts = tsStage(stage, arch);
    } catch (e) {
      console.log(`note ${label}: the TypeScript throws (${(e as Error).message}); the module must hand it over`);
      const mod = modStage(stage, arch, structure, false);
      check(mod === NO_WASM, `${label}: the module hands it to the TypeScript`);
      continue;
    }
    const mod = modStage(stage, arch, structure, true);
    const d = firstDifference(mod, ts);
    check(d === "", `${label} (${stage}): ${ts.objects.length} objects, ${ts.drawing.length} drawing items agree${d ? ` first difference ${d}` : ""}`);
  }

  // a curtain wall panel of the library's own part, in the structure: the module hands the file over
  const own = { ...pavilion, structure: { ...pavilion.structure, curtainWalls: [cw] } } as ArchicadRead;
  const mod = modStage("curtain", own, own.structure, false, [cw.panels[0].guid]);
  check(mod === NO_WASM, `a curtain wall whose panel has its own library part is handed to the TypeScript`);
}

console.log(failures ? `${failures} FAILED` : "all frame checks agree");
process.exit(failures ? 1 : 0);
