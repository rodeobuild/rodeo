// Checks archicad.wasm's drafting loops (operation 350, ../rust/src/building_drafting.rs): operation 462's chain on the file's
// bytes, then the lines, arcs, polylines and splines of archicadDrafting's first part (draftingSinks and draftingLines in
// building.ts), then its fills, texts, dimensions, level dimensions and hotspots (draftingMarks), on the file's drafting, or on a
// drafting the check sends. Compared to the bit (differ) with the TypeScript run the same way: archicadSetup and the chain through
// archicadObjects, then draftingSinks, draftingLines and draftingMarks on the same drafting. Its answer is the plan's drawing and
// the views (each item with its drawing order), and the setup's state after the loops. The image pictures' palette colours go in
// as `imageFills` ({ key, fill }, fill = the palette's colour of the picture's average colour).
// Since slice G6d4 the answer also holds archicadDrafting's zones, objects in views, cameras, textures and materials (each
// material's texture set), and the views are those archicadDrafting returns (items sorted by drawing order, empty ones left out).
// The TypeScript side is archicadDrafting itself; made-up zones, cameras and surfaces (textures of pictures that may be missing,
// shared, zero width) go in with the drafting, the surfaces as the input's `surfaces` (operation 350 only).
// The six public projects run on the file's own drafting (and every picture of the file's image fills); made-up drafting (on
// DEMO and CH03) covers the items the public projects may not: an item in a hotlinked module's own copy, in a worksheet, detail,
// section, elevation and layout, a polyline with arcs, an open and a closed spline, NaN coordinates, a zero-length line, items on
// no story or with no pen; fills of each kind the file defines (solid, empty, vectorial, symbol, gradients, image) and one it
// does not, with holes, with no area, with a picture missing; texts with several lines, none, or a run of no size; dimensions
// (and a symbol fill over a 1,000 m square with 160 edges: its cells under MAX_SYMBOL_CELLS, its work past MAX_SYMBOL_WORK, drawn by neither)
// with points on the line, shared points, no direction and a witness; level dimensions with and without a level; hotspots.
// Made-up title blocks (a layout and its master) fill from the file's own Project Info, whose fields hold no values: keys with nothing
// to print, a custom field's, ones it does not hold and near misses, and texts left empty, which go.
// The TypeScript side runs with no module in use (wasm.use(null)). Run from web/:
//   npx tsx packages/archicad/src/archicadDraftingLoopsWasm.check.ts </dev/null
// A difference, a hand-off to the TypeScript, or a mismatch in throwing is reported and fails the check.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ, HandedToTypeScript, NO_WASM } from "@rodeo.build/format";
import type { BuildingObject } from "@rodeo.build/vwx/building";
import { drawOrderOf, setDrawOrder, type DrawOrder } from "@rodeo.build/vwx/drawOrder";
import { archicadBeamsColumns, archicadMeshesMorphs, archicadObjects, archicadOpenings, archicadRoofs, archicadSetup, archicadShells, archicadSlabs, archicadStairsRailings, archicadWalls, archicadDrafting, splitMeshSurfaces, type DraftDraw, type DrawFn } from "./building.ts";
import { imageFileKey } from "./imageColors.ts";
import { ARCHICAD_CLASSES, readArchicad, type ArchicadRead } from "./read.ts";
import { LIBPART_CONTENT_CLASS } from "./libparts.ts";
import { wasm } from "./wasm.ts";

/** The classes the TypeScript's readArchicad gathers (its readObjects set), sent to operation 350 as its `wanted` list. */
const WANTED = [...ARCHICAD_CLASSES, LIBPART_CONTENT_CLASS];

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const wasmBytes = readFileSync(new URL("../archicad.wasm", import.meta.url));
const compiled = await WebAssembly.compile(wasmBytes);
await wasm.use(compiled);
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
  walk(join(root, "pln"));
  return found.sort();
})();
const madeUpOn = projects.filter((p) => /DEMO\.pln$|CH03_Result\.pln$/.test(p));

/** readArchicad over the file's bytes in memory: the same range reads the editor's import makes. */
function tsRead(bytes: Uint8Array): Promise<ArchicadRead> {
  return readArchicad(async (off: number, len: number) => bytes.subarray(off, off + len), bytes.length);
}

/** The TypeScript's setup and chain through archicadObjects (archicadBuilding's order, as archicadBuildingFileWasm.check.ts runs it). */
function tsChain(arch: ArchicadRead) {
  const setup = archicadSetup(arch, SETUP_PALETTE);
  const objects: BuildingObject[] = [];
  const stage = archicadWalls(arch, setup, objects);
  const { slabs, slabAt } = archicadSlabs(arch, setup);
  const roofCutters = archicadOpenings(arch, setup, stage.walls, stage.hosts, slabs, slabAt, objects);
  const drawing: unknown[] = [];
  archicadRoofs(arch, setup, objects, roofCutters, (storey, category, shape) => drawing.push({ storey, category, shape, attrs: { fillPattern: 0 } }));
  const meshSurfaces = archicadMeshesMorphs(arch, setup, objects);
  archicadShells(arch, setup, objects);
  const draw: DrawFn = (storey, category, shape, attrs) => drawing.push({ storey, category, shape, attrs });
  archicadBeamsColumns(arch, setup, objects, draw);
  const { stairsDrawn } = archicadStairsRailings(arch, setup, draw);
  const { openings, inViews, stamps, runOf, objectFrame, planLook, gridMarker } = archicadObjects(arch, setup, objects, draw, { fillPattern: 0 }, stage.hosts, stage.moduleCopyWalls, stairsDrawn);
  // the meshes' surfaces split, as archicadBuilding splits them before the drafting
  splitMeshSurfaces(objects, meshSurfaces);
  return { setup, walls: stage.walls, slabs, objects, stage: { openings, inViews, stamps, runOf, objectFrame, planLook, gridMarker } };
}

/** archicadDrafting (building.ts) on the chain's setup, with archicadBuilding's draw (each item takes the drawing order it is given). */
function tsDrafting(chain: ReturnType<typeof tsChain>, arch: ArchicadRead, d: unknown, imageColors: ReadonlyMap<string, unknown>, textureImages: ReadonlyMap<string, unknown>) {
  const order: { pending: DrawOrder | null } = { pending: null };
  const drawing: Record<string, unknown>[] = [];
  const draw: DraftDraw = (storey, category, shape, attrs, gradient, line, symbol) => {
    const item = { storey, category, shape, attrs, ...(gradient ? { gradient } : {}), ...(line ? { lineType: line } : {}), ...(symbol ? { symbol } : {}) };
    drawing.push(item);
    if (order.pending) setDrawOrder(item, order.pending);
  };
  const { setup, walls, slabs, objects, stage } = chain;
  // a made-up drafting read holds no layout sheet records and no views' names: none, as the module reads a missing list
  const r = { ...arch, drafting: { sheets: new Map(), databases: new Map(), databaseNames: new Map(), labels: [], ...(d as object) } } as unknown as ArchicadRead;
  const out = archicadDrafting(r, setup, { walls, slabs, objects }, stage as any, draw, order, { fillPattern: 0 }, SETUP_PALETTE, imageColors as any, textureImages as any);
  const withOrder = (it: object) => ({ ...it, order: drawOrderOf(it) ?? null });
  return {
    drawing: drawing.map(withOrder),
    views: out.views.map((v) => ({ ...v, items: v.items.map(withOrder) })),
    cameras: out.cameras,
    textures: out.textures,
    textured: out.textured,
    materials: setup.materials,
    state: {
      categories: setup.categories,
      skipped: setup.skipped,
      approximated: [...setup.approximated],
      lineCounts: setup.lineCounts,
      symbolBudget: { left: setup.symbolBudget.left },
    },
  };
}

/** The first difference between the module's answer and the TypeScript's drafting, or "" when none. */
function firstDifference(mod: any, ts: ReturnType<typeof tsDrafting>): string {
  const parts: [string, unknown, unknown][] = [
    ["drawing", mod.drafting.drawing, ts.drawing],
    ["views", mod.drafting.views, ts.views],
    ["cameras", mod.drafting.cameras, ts.cameras],
    ["textures", mod.drafting.textures, ts.textures],
    ["textured", mod.drafting.textured, ts.textured],
    ["materials", mod.drafting.materials, ts.materials],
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

// ---- made-up drafting ---------------------------------------------------------------------------------------------

/** A seeded generator (mulberry32): the same cases on every run. */
function generator(seed: number): () => number {
  let t = seed >>> 0;
  return () => {
    t = (t + 0x6d2b79f5) >>> 0;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

const GUIDS = ["0A1B2C3D4E5F60718293A4B5C6D7E8F9", "1B2C3D4E5F60718293A4B5C6D7E8F90A", "2C3D4E5F60718293A4B5C6D7E8F90A1B", "3D4E5F60718293A4B5C6D7E8F90A1B2C", "4E5F60718293A4B5C6D7E8F90A1B2C3D"];
const OWNER_KINDS: (string | null)[] = ["floorPlan", "section", "elevation", "interiorElevation", "iesCommon", "detail", "worksheet", "layout", "masterLayout", "document3d", "hotlinkModule", "floorPlan", null, "unknown"];

/** The file's fill indexes and image pictures (by imageFileKey): the made-up fills point at them. */
interface Pools {
  readonly fills: readonly number[];
  readonly images: readonly string[];
  /** the file's stamps' GUIDs: a made-up zone names one of them */
  readonly stamps: readonly string[];
}

function madeUp(rnd: () => number, pools: Pools) {
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)];
  const int = (n: number): number => Math.floor(rnd() * n);
  const coord = (): number => {
    const u = rnd();
    if (u < 0.04) return NaN;
    if (u < 0.08) return 0;
    if (u < 0.1) return 1e6;
    return rnd() * 60 - 20;
  };
  const place = () => {
    const kind = pick(OWNER_KINDS);
    return {
      guid: pick(GUIDS),
      story: pick([null, 0, 1, 2, 3, 9]),
      layer: int(5),
      order: pick([null, 1, 5, 14]),
      sequence: pick([null, 3, 7, 9]),
      owner: kind === null || rnd() < 0.15 ? null : pick(GUIDS),
      ownerKind: kind,
      floor: null,
      group: null,
    };
  };
  const pen = () => pick([0, 1, 2, 3, 7, 20, 99]);
  const lineType = () => pick([0, 0, 1, 2, 3, 40]);
  const lines = Array.from({ length: int(6) }, () => ({ ...place(), pen: pen(), lineType: lineType(), begin: { x: coord(), y: coord() }, end: rnd() < 0.1 ? null : { x: coord(), y: coord() } }))
    .map((l) => (l.end === null ? { ...l, end: l.begin } : l));
  const arcs = Array.from({ length: int(4) }, () => ({
    ...place(),
    pen: pen(),
    lineType: lineType(),
    center: { x: coord(), y: coord() },
    radius: pick([0, 1, 3, 20, 500]),
    axisAngle: rnd() * 6.3,
    ratio: pick([1, 0.5, 1.2]),
    beginAngle: rnd() * 6.3,
    endAngle: rnd() * 6.3,
    reflected: rnd() < 0.2,
    whole: rnd() < 0.3,
  }));
  const polylines = Array.from({ length: int(4) }, () => {
    const n = 2 + int(5);
    const points = Float64Array.from({ length: 2 * n }, () => coord());
    const holes = rnd() < 0.3 && n >= 4 ? [2, n] : [n];
    const arcTriples: number[] = [];
    if (rnd() < 0.5) for (let k = 0; k < 2; k++) arcTriples.push(int(n), int(n), rnd() * 3 - 1.5);
    return { ...place(), pen: pen(), lineType: lineType(), shape: { points, ends: Uint32Array.from(holes), arcs: Float64Array.from(arcTriples) }, closed: rnd() < 0.5 };
  });
  const splines = Array.from({ length: int(4) }, () => {
    const k = 1 + int(5);
    const points = Float64Array.from({ length: 2 * k }, () => coord());
    const handles = Float64Array.from({ length: 3 * k }, () => (rnd() < 0.05 ? NaN : rnd() * 4));
    return { ...place(), pen: pen(), lineType: lineType(), points, handles };
  });
  const pt2 = () => ({ x: coord(), y: coord() });
  const fills = Array.from({ length: int(6) }, () => {
    const n = 2 + int(7);
    const points = Float64Array.from({ length: 2 * n }, () => coord());
    if (rnd() < 0.08) points.fill(0);
    const ends = rnd() < 0.3 && n >= 6 ? [3, n] : [n];
    const arcTriples: number[] = [];
    if (rnd() < 0.2) arcTriples.push(int(n), int(n), rnd() * 3 - 1.5);
    return {
      ...place(),
      id: pick(GUIDS),
      shape: { points, ends: Uint32Array.from(ends), arcs: Float64Array.from(arcTriples) },
      // a fill the file does not define is one in 16
      fill: rnd() < 0.06 ? 999 : pick(pools.fills),
      pen: pen(),
      backgroundPen: pick([-1, pen(), pen()]),
      contourPen: pen(),
      contourLineType: lineType(),
      contourShown: rnd() < 0.6,
      orientation: pick([0, 1, 2, 3]),
      origin: pt2(),
      matrix: pick([[1, 0, 0, 1], [0, 0, 0, 0], [rnd() * 2 - 1, rnd(), rnd(), rnd() * 2 - 1]] as [number, number, number, number][]),
      areaText: null,
    };
  });
  const texts = Array.from({ length: int(4) }, () => {
    const content = pick(["", "   ", "One line", "Two\rlines here", "A\rB\rC", "tail \r"]);
    const runs = rnd() < 0.2 ? [] : [{ from: 0, count: content.length, font: "Arial", size: pick([2.5, 0, 4, NaN, undefined]), pen: pen(), style: 0 }];
    const paragraphs = rnd() < 0.1 ? [] : [{ from: 0, count: content.length, justify: pick(["left", "center", "right", "full"]), spacing: -1 }];
    return { ...place(), content, paragraphs, runs, point: rnd() < 0.2 ? { x: 0, y: 0 } : pt2(), anchorSide: int(3), anchorHeight: int(3), onPaper: rnd() < 0.7, angle: pick([0, 0.5, 1.6, 3.2, -2, 7, NaN]), width: pick([0, 1, 3.7, 0.0123]), height: 1 };
  });
  const shared = pt2();
  const dimensions = Array.from({ length: int(3) }, () => {
    const k = int(5);
    const dimPoints = Array.from({ length: k }, () => ({
      guid: pick(GUIDS),
      point: rnd() < 0.5 ? { x: 0, y: 0 } : pt2(),
      onLine: rnd() < 0.2 ? null : rnd() < 0.3 ? shared : pt2(),
      element: rnd() < 0.3 ? pick(GUIDS) : null,
    }));
    return { ...place(), linePoint: pt2(), direction: pick([{ x: 1, y: 0 }, { x: 0, y: 0 }, { x: 0.6, y: 0.8 }, { x: NaN, y: 1 }, pt2()]), points: dimPoints };
  });
  const levelDimensions = Array.from({ length: int(3) }, () => ({ ...place(), point: pt2(), level: pick([null, 0, -0, 1.5, -2.345, 12.5, NaN]), levelFloor: pick([null, GUIDS[0]]), element: null }));
  const hotspots = Array.from({ length: int(3) }, () => ({ ...place(), point: { x: coord(), y: coord(), z: rnd() * 3 }, pen: pen() }));
  const pt3 = () => ({ x: coord(), y: coord(), z: rnd() * 3 });
  const zones = Array.from({ length: int(4) }, () => {
    const n = 3 + int(4);
    const points = Float64Array.from({ length: 2 * n }, () => coord());
    if (rnd() < 0.1) points.fill(0);
    const ends = rnd() < 0.3 && n >= 6 ? [3, n] : [n];
    return {
      ...place(),
      shape: { points, ends: Uint32Array.from(ends), arcs: Float64Array.from([]) },
      name: pick(["Lobby", "", "  Kitchen  ", "Two\rLines"]),
      number: pick(["1", "", "A 2", " "]),
      stamp: pick([null, null, ...pools.stamps, "unknown-stamp"]),
    };
  });
  const cameras = Array.from({ length: int(3) }, () => ({ ...place(), name: pick(["Cam 1", "", "  view  "]), eye: pt3(), target: pt3(), viewCone: pick([0, 90, 180, 45, 179.5, NaN, 200]) }));
  // labels' texts: some of the texts belong to a label, drawn where it is
  const labels = Array.from({ length: int(3) }, () => ({ ...place(), text: pick(GUIDS), element: null }));
  return { lines, arcs, polylines, splines, fills, texts, labels, dimensions, levelDimensions, hotspots, zones, cameras };
}

/** The image pictures a file's fills show (by imageFileKey), each with a made-up average colour, as the picture reader would give. */
function pictures(fills: ReadonlyArray<{ kind: string; image: string | null }>, rnd: () => number): Map<string, { r: number; g: number; b: number }> {
  const out = new Map<string, { r: number; g: number; b: number }>();
  for (const f of fills) if (f.kind === "image" && f.image) out.set(imageFileKey(f.image), { r: Math.floor(rnd() * 256), g: Math.floor(rnd() * 256), b: Math.floor(rnd() * 256) });
  return out;
}

/** The pictures a file's surfaces name (by imageFileKey), each once: the public projects' textures. */
function texturePictures(surfaces: readonly any[]): Map<string, unknown> {
  const out = new Map<string, unknown>();
  for (const s of surfaces) {
    const name = s?.texture?.name;
    if (typeof name === "string") out.set(imageFileKey(name), { name, width: 4, height: 4, pixels: [1, 2, 3] });
  }
  return out;
}

/** The textureImages the module takes: each picture's key and its image (the same object the TypeScript gets). */
const texturesInput = (pics: ReadonlyMap<string, unknown>) => [...pics].map(([key, image]) => ({ key, image }));

/** Made-up surfaces: half keep their texture, the rest name a picture (one that may be missing), with a width of 2.5, 0, 1.2 or NaN. */
const TEXTURE_NAMES = ["brick.jpg", "wood.png", "missing.tif"];
function madeSurfaces(surfaces: readonly any[], rnd: () => number): any[] {
  return surfaces.map((s) => {
    if (rnd() < 0.5) return s;
    const name = TEXTURE_NAMES[Math.floor(rnd() * TEXTURE_NAMES.length)];
    const width = [2.5, 0, 1.2, NaN][Math.floor(rnd() * 4)];
    return { ...s, texture: { name, width, height: 1.5, rotation: 0.3 } };
  });
}

// ---- the public projects, then the made-up drafting --------------------------------------------------------------

const best = (times: number[]): number => Math.min(...times);
const ms = (t: number): string => `${t.toFixed(1)} ms`;

/** The `imageFills` the module takes: each picture's key and its palette colour. */
const imageFillsOf = (pics: ReadonlyMap<string, { r: number; g: number; b: number }>) => [...pics].map(([key, c]) => ({ key, fill: SETUP_PALETTE(c) }));

for (const path of projects) {
  const name = path.split("/").pop() ?? path;
  const bytes = new Uint8Array(readFileSync(path));
  await wasm.use(null);
  const arch = await tsRead(bytes);
  const pics = pictures(arch.attributes.fills, generator(name.length * 104729 + 3));
  const texPics = texturePictures(arch.attributes.surfaces as any[]);
  const chain = tsChain(arch);
  const ts = tsDrafting(chain, arch, arch.drafting, pics, texPics);
  await wasm.use(compiled);
  const mod = wasm.call(350, { wanted: WANTED, file: bytes, imageFills: imageFillsOf(pics), textureImages: texturesInput(texPics) }) as any;
  if (mod === NO_WASM) {
    check(false, `${name}: the module hands the file to the TypeScript (operation 350)`);
    continue;
  }
  const diff = firstDifference(mod, ts);
  const counts = `${arch.drafting.lines.length} lines, ${arch.drafting.arcs.length} arcs, ${arch.drafting.polylines.length} polylines, ${arch.drafting.splines.length} splines`;
  const more = `${arch.drafting.zones.length} zones, ${chain.stage.inViews.length} objects in views, ${arch.drafting.cameras.length} cameras, ${ts.textures.length} textures`;
  check(diff === "", `${name}: the drafting agrees (${counts}; ${more}; ${ts.drawing.length} plan items, ${ts.views.length} views)${diff ? ` first difference ${diff}` : ""}`);
}

const CASES = Number(process.env.DRAFTING_CASES ?? 120);
let handed = 0;
let traps = 0;
const reasons = new Map<string, number>();
let bothThrew = 0;
let madeUpItems = 0;
let mismatched = 0;
for (const path of madeUpOn) {
  const name = path.split("/").pop() ?? path;
  const bytes = new Uint8Array(readFileSync(path));
  const arch0 = await tsRead(bytes);
  const rnd = generator(name.length * 7919 + 17);
  const allPics = pictures(arch0.attributes.fills, rnd);
  const stampGuids = [...tsChain(arch0).stage.stamps.keys()].filter((k): k is string => typeof k === "string");
  let firstBad = "";
  let cases = 0;
  for (let i = 0; i < CASES; i++) {
    const d = madeUp(rnd, { fills: arch0.attributes.fills.map((f) => f.index), images: [...allPics.keys()], stamps: stampGuids });
    // each picture is in the list for about three cases in five, so a fill whose picture is missing runs too
    const pics = new Map([...allPics].filter(() => rnd() < 0.6));
    // made-up surfaces, and the pictures they name (two of the three names are given, some of the time)
    const surfaces = madeSurfaces(arch0.attributes.surfaces as any[], rnd);
    const arch = { ...arch0, attributes: { ...arch0.attributes, surfaces } } as unknown as ArchicadRead;
    const madePictures = new Map<string, unknown>(TEXTURE_NAMES.slice(0, 2).filter(() => rnd() < 0.7).map((n) => [imageFileKey(n), { name: n, width: 4, height: 4, pixels: [1, 2, 3] }]));
    let tsOut: ReturnType<typeof tsDrafting> | null = null;
    let tsThrew = false;
    await wasm.use(null);
    try {
      tsOut = tsDrafting(tsChain(arch), arch, d, pics, madePictures);
    } catch {
      tsThrew = true;
    }
    await wasm.use(compiled);
    let mod: any;
    let modThrew = false;
    let trap = "";
    let handedNow = false;
    let handReason = "";
    try {
      // strict: a trap (the module's instance is spent, and the next case starts a new one) and a hand-off are told apart
      mod = wasm.strict(350, { wanted: WANTED, file: bytes, drafting: d, imageFills: imageFillsOf(pics), surfaces, textureImages: texturesInput(madePictures) });
    } catch (err) {
      if (err instanceof HandedToTypeScript) {
        handedNow = true;
        handReason = err.message;
      }
      else if (err instanceof WebAssembly.RuntimeError || err instanceof RangeError) trap = String(err);
      else modThrew = true;
    }
    cases++;
    if (handedNow) {
      handed++;
      reasons.set(handReason, (reasons.get(handReason) ?? 0) + 1);
      continue;
    }
    if (trap) {
      traps++;
      mismatched++;
      if (!firstBad) firstBad = `case ${i}: the module traps (${trap})`;
      continue;
    }
    if (tsThrew || modThrew) {
      if (tsThrew && modThrew) bothThrew++;
      else {
        mismatched++;
        if (!firstBad) firstBad = `case ${i}: ${tsThrew ? "the TypeScript throws, the module does not" : "the module throws, the TypeScript does not"}`;
      }
      continue;
    }
    madeUpItems += tsOut!.drawing.length + tsOut!.views.reduce((n, v) => n + v.items.length, 0) + tsOut!.textures.length + tsOut!.cameras.length;
    const diff = firstDifference(mod, tsOut!);
    if (diff) {
      mismatched++;
      if (!firstBad) firstBad = `case ${i}: ${diff}`;
    }
  }
  check(mismatched === 0, `${name}: ${cases} made-up drafting cases agree with the TypeScript${firstBad ? ` first difference ${firstBad}` : ""}`);
}
console.log(`handed to the TypeScript, by the module's reason: ${JSON.stringify([...reasons])}`);
check(handed === 0 && traps === 0, `made-up cases handed to the TypeScript: ${handed}; traps: ${traps}; both throw: ${bothThrew}; drawn items compared: ${madeUpItems}`);

// ---- a symbol fill over a huge outline: 1,000 m square with 40 points a side, so its cells are few enough (MAX_SYMBOL_CELLS)
// but each cell runs the motif and every edge of the outline (MAX_SYMBOL_WORK): both sides draw nothing for it, quickly
for (const path of madeUpOn) {
  const name = path.split("/").pop() ?? path;
  const bytes = new Uint8Array(readFileSync(path));
  const arch = await tsRead(bytes);
  const symbolFill = arch.attributes.fills.find((f) => f.kind === "symbol" && f.symbol);
  if (!symbolFill) {
    check(false, `${name}: the file defines a symbol fill for the huge outline`);
    continue;
  }
  const K = 40;
  const pts: number[] = [];
  for (const [ax, ay, bx, by] of [[0, 0, 1000, 0], [1000, 0, 1000, 1000], [1000, 1000, 0, 1000], [0, 1000, 0, 0]]) {
    for (let k = 0; k < K; k++) pts.push(ax + ((bx - ax) * k) / K, ay + ((by - ay) * k) / K);
  }
  const huge = {
    guid: GUIDS[0], story: 0, layer: 0, order: null, sequence: null, owner: null, ownerKind: "floorPlan", floor: null, group: null,
    id: GUIDS[1],
    shape: { points: Float64Array.from(pts), ends: Uint32Array.from([pts.length / 2]), arcs: Float64Array.from([]) },
    fill: symbolFill.index, pen: 1, backgroundPen: -1, contourPen: 1, contourLineType: 0, contourShown: false, orientation: 0,
    origin: { x: 0, y: 0 }, matrix: [12, 0, 0, 12] as [number, number, number, number], areaText: null,
  };
  const d = { lines: [], arcs: [], polylines: [], splines: [], fills: [huge], texts: [], labels: [], dimensions: [], levelDimensions: [], hotspots: [], zones: [], cameras: [] };
  await wasm.use(null);
  const tsStart = performance.now();
  const tsOut = tsDrafting(tsChain(arch), arch, d, new Map(), new Map());
  // the file's own in-view items (the same drafting without the fill) are drawn whatever the fill does: the fill's are the difference
  const tsBase = tsDrafting(tsChain(arch), arch, { ...d, fills: [] }, new Map(), new Map());
  const tsMs = performance.now() - tsStart;
  await wasm.use(compiled);
  const modStart = performance.now();
  const mod = wasm.call(350, { wanted: WANTED, file: bytes, drafting: d, imageFills: [] }) as any;
  const modMs = performance.now() - modStart;
  if (mod === NO_WASM) {
    check(false, `${name}: the module hands the huge symbol fill to the TypeScript`);
    continue;
  }
  const count = (o: typeof tsOut) => o.drawing.length + o.views.reduce((n, v) => n + v.items.length, 0);
  const drawn = count(tsOut) - count(tsBase);
  const diff = firstDifference(mod, tsOut);
  check(drawn === 0 && diff === "", `${name}: a symbol fill over a 1,000 m square with 160 edges is drawn by neither (${drawn} TypeScript items${diff ? `; first difference ${diff}` : ""}; TypeScript ${ms(tsMs)}, module ${ms(modMs)})`);
}

// ---- title blocks: a layout and its master, their autotexts filled from the file's Project Info (its fields are all empty in both)
for (const path of madeUpOn) {
  const name = path.split("/").pop() ?? path;
  const bytes = new Uint8Array(readFileSync(path));
  const arch = await tsRead(bytes);
  const [layout, master] = GUIDS as [string, string];
  const contents = ["<PROJECTNAME>", "Notes: <NOTES>", "<autotext-SITE-1>", "Plot <autotext-SITE-1>, <autotext-SITE-2>", "<autotext-> <autotext-SITE_1> <autotext-SITE-1", "<LAYOUTID> <LAYOUTNAME>", "<NOTES>\r<KEYWORDS>", "<NOTONE>", "<PROPERTY-0A-1B><PROJECT_ID>"];
  const texts = contents.flatMap((content, i) =>
    [layout, master].map((owner) => ({
      guid: GUIDS[2], story: null, layer: 0, order: null, sequence: i, owner, ownerKind: owner === layout ? "layout" : "masterLayout", floor: null, group: null,
      content, paragraphs: [], runs: [], point: { x: i, y: 0 }, angle: 0, width: 1, height: 1,
    })),
  );
  const d = {
    lines: [], arcs: [], polylines: [], splines: [], fills: [], texts, dimensions: [], levelDimensions: [], hotspots: [], zones: [], cameras: [],
    databases: new Map([[layout, "layout"], [master, "masterLayout"]]),
    databaseNames: new Map([[layout, "A.01 Plan"], [master, "A3"]]),
    sheets: new Map([[layout, { number: "A.01", name: "Plan", master }]]),
  };
  await wasm.use(null);
  const tsOut = tsDrafting(tsChain(arch), arch, d, new Map(), new Map());
  await wasm.use(compiled);
  const mod = wasm.strict(350, { wanted: WANTED, file: bytes, drafting: d, imageFills: [] }) as any;
  const diff = firstDifference(mod, tsOut);
  const words = (sheet: string): string[] => (tsOut.views.find((v) => v.name === sheet)?.items ?? []).flatMap((it: any) => (it.shape.kind === "text" ? [it.shape.text as string] : []));
  const [onLayout, onMaster] = [words("A.01 Plan"), words("A3")];
  const wanted = ["Notes: ", "Plot , <autotext-SITE-2>", "<autotext-> <autotext-SITE_1> <autotext-SITE-1", "\r", "<NOTONE>", "<PROPERTY-0A-1B>"];
  const right = onLayout.length === 14 && onMaster.length === 7 && wanted.every((t) => onLayout.includes(t) && onMaster.includes(t)) && onLayout.includes("A.01 Plan") && onMaster.includes("<LAYOUTID> <LAYOUTNAME>");
  check(right && diff === "", `${name}: made-up title blocks fill the same, texts left empty gone (${onLayout.length} texts on the layout, ${onMaster.length} on its master${diff ? `; first difference ${diff}` : ""})`);
}

// ---- timing on the largest public project (the chain and the loops, both ways, best of five) --------------------
const largest = projects.find((p) => /Pavilion_Final\.pla$/.test(p));
if (largest) {
  const bytes = new Uint8Array(readFileSync(largest));
  const tsTimes: number[] = [];
  const modTimes: number[] = [];
  for (let i = 0; i < 5; i++) {
    await wasm.use(null);
    const arch = await tsRead(bytes);
    const pics = pictures(arch.attributes.fills, generator(7));
    const a = performance.now();
    tsDrafting(tsChain(arch), arch, arch.drafting, pics, new Map());
    tsTimes.push(performance.now() - a);
    await wasm.use(compiled);
    const b = performance.now();
    wasm.call(350, { wanted: WANTED, file: bytes, imageFills: imageFillsOf(pics) });
    modTimes.push(performance.now() - b);
  }
  console.log(`time Pavilion_Final.pla (${(bytes.length / 1048576).toFixed(1)} MB): TypeScript chain and drafting loops warm ${ms(best(tsTimes))}; module operation 350 warm ${ms(best(modTimes))}`);
}

process.exit(failures ? 1 : 0);
