// Checks archicad.wasm's frame stages (building_frame.rs, probe operation 337) against the TypeScript seams in building.ts:
// archicadBeamsColumns ("beams"), archicadStairsRailings ("stairs") and archicadCurtainWalls ("curtain"), to the bit (differ).
// Each stage runs on a fresh setup (archicadSetup over the read), as the TypeScript's archicadBuilding gives it.
// On the six public projects under ~/Desktop/openvwx-scratch/version-samples (pln and plan, recursively, never committed),
// and on made-up structures over DEMO.pln's and Pavilion_Final.pla's reads: zero-length, slanted, curved, NaN and huge
// coordinates, a profile that doesn't exist, a column on a missing story, zero-width sections, a curtain wall with no frames
// or panels, curtain walls with their frames' and panels' library parts, and beams and columns on each of the nine anchors,
// either side round, cached or not. Run from web/:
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
function modStage(stage: Stage, arch: ArchicadRead, structure: unknown, strict = true, ownParts: readonly PlacedObject[] = []): any {
  const input = { stage, attributes: arch.attributes, classifications: arch.classifications, properties: arch.properties, structure, ownParts: ownParts.map((o) => ({ owner: o.owner, params: o.params.map((p) => ({ name: p.name, value: p.value })) })) };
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

/** The library parts of the curtain walls' frames and panels (as the TypeScript's curtainParts holds them). */
function curtainParts(arch: ArchicadRead): PlacedObject[] {
  return arch.libparts.objects.filter((o) => o.owner?.kind === "curtain wall panel" || o.owner?.kind === "curtain wall frame");
}
const byOwner = (parts: readonly PlacedObject[]): Map<string, PlacedObject> => new Map(parts.map((o) => [o.owner!.guid, o]));

/** Runs one stage on one read through both, the curtain walls with their frames' and panels' parts. */
function compare(label: string, stage: Stage, arch: ArchicadRead, structure: unknown = arch.structure): void {
  const own = stage === "curtain" ? curtainParts(arch) : [];
  const ts = tsStage(stage, arch, byOwner(own));
  const mod = modStage(stage, arch, structure, true, own);
  const d = firstDifference(mod, ts);
  check(d === "", `${label} ${stage}: ${ts.objects.length} objects${own.length ? ` with ${own.length} parts` : ""}, ${ts.drawing.length} drawing items agree${d ? ` first difference ${d}` : ""}`);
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
    ...[0, 1, 2, 3, 4, 5, 6, 7, 8].flatMap((anchor) => [
      { ...beam, axis: null, anchor, mirrored: anchor % 2 === 0, slant: anchor * 0.05, begin: pt(1, 2), end: pt(4, 6 - anchor), segments: [{ ...beam.segments[0], section: rect(0.2, 0.4) }] },
      { ...beam, axis: null, anchor, mirrored: anchor % 2 === 1, begin: pt(1, 2), end: pt(4, 6), arc: anchor * 0.1, segments: [{ ...beam.segments[0], section: { kind: "circular", diameter: 0.25 } }] },
    ]),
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
      ? [false, true].map((mirrored) => ({ ...beam, mirrored, segments: [{ ...beam.segments[0], section: { kind: "profile", profile: demo.attributes.profiles[0].index, parts: [] } }] }))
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
    ...[0, 1, 2, 3, 4, 5, 6, 7, 8].flatMap((anchor) => [
      { ...column, axis: null, anchor, mirrored: anchor % 2 === 0, rotation: anchor * 0.3, origin: pt(3, 4), segments: [{ ...column.segments[0], section: rect(0.3, 0.5) }] },
      { ...column, axis: axis([3.1, 4.1, 0], [3.1, 4.1, 3]), anchor, mirrored: anchor % 2 === 1, rotation: -anchor * 0.3, origin: pt(3, 4), segments: [{ ...column.segments[0], section: rect(0.3, 0.5) }] },
    ]),
    // a profile column, both ways round
    ...(demo.attributes.profiles.length
      ? [false, true].map((mirrored) => ({ ...column, mirrored, rotation: 0.4, segments: [{ ...column.segments[0], section: { kind: "profile", profile: demo.attributes.profiles[0].index, parts: [] } }] }))
      : []),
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

  // the same wall in the other project, with its frames' and panels' library parts: each surface its own or its building material's, frames with
  // neither a part nor a body and panels with no part, and panels' outlines that fit, are a point, or aren't lists of points
  const known = new Set(demo.attributes.surfaces.map((q) => q.index));
  const material = demo.attributes.buildingMaterials.find((b) => known.has(b.surface));
  const other = demo.attributes.surfaces.find((q) => q.index !== material?.surface)?.index ?? -1;
  check(!!material && other >= 0, "the made-up curtain wall has a building material and another surface to show");
  const bm = material?.index ?? -1;
  const partOf = (kind: "curtain wall frame" | "curtain wall panel", guid: string, params: Record<string, unknown>): PlacedObject =>
    ({ ...demo.libparts.objects[0], guid: `${guid}-part`, owner: { kind, guid }, params: Object.entries(params).map(([name, value]) => ({ name, value })) }) as unknown as PlacedObject;
  const seg = { guid: "made-up-seg", begin: pt(1, 1), end: pt(3, 2) };
  const [ux, uy] = [2 / Math.sqrt(5), 1 / Math.sqrt(5)];
  // a panel's corners on that line, w wide and h high, leaning back by `lean`, wound either way
  const corners = (w: number, h: number, lean = 0, back = false) => {
    const up = [-uy * Math.sin(lean) * h, ux * Math.sin(lean) * h, Math.cos(lean) * h];
    const list = [pt(1, 1, 0), pt(1 + ux * w, 1 + uy * w, 0), pt(1 + ux * w + up[0], 1 + uy * w + up[1], up[2]), pt(1 + up[0], 1 + up[1], up[2])];
    return back ? list.reverse() : list;
  };
  const axes = (w: number, h: number) => [0, 0, w, 0, w, h, 0, h, 0, 0];
  const inset = [0.05, 0.05, 1.15, 0.05, 1.15, 0.05, 1.15, 2.95, 0.6, 2.9, 0.05, 2.95, 0.05, 0.05];
  const glass = { bOverrideOutSurf: true, outsideSurface: other, panelBMat: bm, ac_thickness: 0.03, AC_FrameAxisCoords: axes(1.2, 3), AC_PanelCoords: inset };
  const madePanels: [string, ReturnType<typeof corners> | null, Record<string, unknown>][] = [
    ["fits", corners(1.2, 3), glass],
    ["leans", corners(1.2, 3, 0.35), glass],
    ["is wound the other way", corners(1.2, 3, -0.2, true), glass],
    ["outline runs clockwise", corners(1.2, 3), { ...glass, AC_PanelCoords: [0, 0, 0, 3, 1.2, 3, 1.2, 0] }],
    ["shows its building material", corners(1.2, 3), { ...glass, bOverrideOutSurf: false }],
    ["names a surface the project lacks", corners(1.2, 3), { ...glass, outsideSurface: 99999 }],
    ["has a point for an outline", corners(1.2, 3), { ...glass, AC_PanelCoords: [0, 0] }],
    ["isn't its axes' size", corners(1.5, 3), glass],
    ["has no thickness", corners(1.2, 3), { ...glass, ac_thickness: 0 }],
    ["has a thickness that isn't a number", corners(1.2, 3), { ...glass, ac_thickness: "thin" }],
    ["has an odd list", corners(1.2, 3), { ...glass, AC_PanelCoords: [0, 0, 1] }],
    ["has texts for an outline", corners(1.2, 3), { ...glass, AC_PanelCoords: ["a", "b", "c", "d", "e", "f"] }],
    ["has an outline of no area", corners(1.2, 3), { ...glass, AC_PanelCoords: [0, 0, 1, 0, 0.5, 0] }],
    ["is bent", [pt(1, 1, 0), pt(2, 1, 0), pt(2, 2, 3), pt(1, 1, 3)], glass],
    ["lies flat", [pt(0, 0, 3), pt(1.2, 0, 3), pt(1.2, 3, 3), pt(0, 3, 3)], glass],
    ["has only its frames", null, glass],
  ];
  const madeFrames = [
    { ...cw.frames[0], guid: "f-own", segment: seg.guid },
    { ...cw.frames[0], guid: "f-material", segment: seg.guid },
    { ...cw.frames[0], guid: "f-invisible", segment: seg.guid, boundsOfBody: false },
    { ...cw.frames[0], guid: "f-made", segment: seg.guid, boundsOfBody: false },
    { ...cw.frames[0], guid: "f-box", segment: null, section: null },
  ];
  const frameParts = [
    partOf("curtain wall frame", "f-own", { bOverrideSurface: true, matFrame: other, ac_CWFrameBuildMat: bm }),
    partOf("curtain wall frame", "f-material", { bOverrideSurface: false, matFrame: other, ac_CWFrameBuildMat: bm }),
    partOf("curtain wall frame", "f-made", { bOverrideSurface: true, matFrame: 99999 }),
    partOf("curtain wall frame", "f-box", {}),
  ];
  for (const unread of [false, true]) {
    for (const [what, polygon, params] of madePanels) {
      // with every part the empty panel goes; with a body that has none (an Archicad 21 file) it stays
      const frames = unread ? [...madeFrames, { ...cw.frames[0], guid: "f-unread", segment: seg.guid, boundsOfBody: true }] : madeFrames;
      const panels = [
        { ...cw.panels[0], guid: "p-made", segments: [seg.guid], frames: frames.map((f) => f.guid), polygon },
        { ...cw.panels[0], guid: "p-empty", segments: [], frames: [], polygon: corners(1, 1) },
      ];
      const arch = { ...demo, structure: { ...demo.structure, curtainWalls: [{ ...cw, floor: column.floor, story: column.story, segments: [seg], frames, panels }] } } as ArchicadRead;
      const own = [...frameParts, partOf("curtain wall panel", "p-made", params)];
      const ts = tsStage("curtain", arch, byOwner(own));
      const d = firstDifference(modStage("curtain", arch, arch.structure, true, own), ts);
      const made = ts.objects.flatMap((o) => o.bodies);
      check(d === "" && made.length > 0, `made-up curtain wall panel that ${what}${unread ? ", in a file whose parts aren't all read" : ""}: ${made.length} bodies agree${d ? ` first difference ${d}` : ""}`);
    }
  }
}

console.log(failures ? `${failures} FAILED` : "all frame checks agree");
process.exit(failures ? 1 : 0);
