// Checks archicad.wasm's drafting loops (operation 350, ../rust/src/building_drafting.rs): operation 462's chain on the file's
// bytes, then the lines, arcs, polylines and splines of archicadDrafting's first part (draftingSinks and draftingLines in
// building.ts) on the file's drafting, or on a drafting the check sends. Compared to the bit (differ) with the TypeScript run
// the same way: archicadSetup and the chain through archicadObjects, then draftingSinks and draftingLines on the same drafting.
// Its answer is the plan's drawing and the views (each item with its drawing order), and the setup's state after the loops.
// The six public projects run on the file's own drafting; made-up drafting (on DEMO and CH03) covers the items the public
// projects may not: an item in a hotlinked module's own copy, in a worksheet, detail, section, elevation and layout, a polyline
// with arcs, an open and a closed spline, NaN coordinates, a zero-length line, and items on no story or with no pen. The
// TypeScript side runs with no module in use (wasm.use(null)). Run from web/:
//   npx tsx packages/archicad/src/archicadDraftingLoopsWasm.check.ts </dev/null
// A difference, a hand-off to the TypeScript, or a mismatch in throwing is reported and fails the check.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ, NO_WASM } from "@rodeo.build/format";
import type { BuildingObject } from "@rodeo.build/vwx/building";
import { drawOrderOf, setDrawOrder, type DrawOrder } from "@rodeo.build/vwx/drawOrder";
import { archicadBeamsColumns, archicadMeshesMorphs, archicadObjects, archicadOpenings, archicadRoofs, archicadSetup, archicadShells, archicadSlabs, archicadStairsRailings, archicadWalls, draftingLines, draftingSinks, type DraftDraw, type DrawFn } from "./building.ts";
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
  archicadMeshesMorphs(arch, setup, objects);
  archicadShells(arch, setup, objects);
  const draw: DrawFn = (storey, category, shape, attrs) => drawing.push({ storey, category, shape, attrs });
  archicadBeamsColumns(arch, setup, objects, draw);
  const { stairsDrawn } = archicadStairsRailings(arch, setup, draw);
  archicadObjects(arch, setup, objects, draw, { fillPattern: 0 }, stage.hosts, stage.moduleCopyWalls, stairsDrawn);
  return setup;
}

/** The TypeScript's drafting loops on the setup, with archicadBuilding's draw (each item takes the drawing order it is given). */
function tsDrafting(setup: ReturnType<typeof archicadSetup>, d: unknown) {
  const order: { pending: DrawOrder | null } = { pending: null };
  const drawing: Record<string, unknown>[] = [];
  const draw: DraftDraw = (storey, category, shape, attrs, gradient, line, symbol) => {
    const item = { storey, category, shape, attrs, ...(gradient ? { gradient } : {}), ...(line ? { lineType: line } : {}), ...(symbol ? { symbol } : {}) };
    drawing.push(item);
    if (order.pending) setDrawOrder(item, order.pending);
  };
  const sinks = draftingSinks(setup, draw, order);
  draftingLines(d as Parameters<typeof draftingLines>[0], setup, sinks.sinkOf, order);
  const withOrder = (it: object) => ({ ...it, order: drawOrderOf(it) ?? null });
  return {
    drawing: drawing.map(withOrder),
    views: [...sinks.views.values()].map((v) => ({ name: v.name, sheet: v.sheet, items: v.items.map(withOrder) })),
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

function madeUp(rnd: () => number) {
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
  return { lines, arcs, polylines, splines };
}

// ---- the public projects, then the made-up drafting --------------------------------------------------------------

const best = (times: number[]): number => Math.min(...times);
const ms = (t: number): string => `${t.toFixed(1)} ms`;

for (const path of projects) {
  const name = path.split("/").pop() ?? path;
  const bytes = new Uint8Array(readFileSync(path));
  await wasm.use(null);
  const arch = await tsRead(bytes);
  const setup = tsChain(arch);
  const ts = tsDrafting(setup, arch.drafting);
  await wasm.use(compiled);
  const mod = wasm.call(350, { wanted: WANTED, file: bytes }) as any;
  if (mod === NO_WASM) {
    check(false, `${name}: the module hands the file to the TypeScript (operation 350)`);
    continue;
  }
  const diff = firstDifference(mod, ts);
  const counts = `${arch.drafting.lines.length} lines, ${arch.drafting.arcs.length} arcs, ${arch.drafting.polylines.length} polylines, ${arch.drafting.splines.length} splines`;
  check(diff === "", `${name}: the drafting loops on the file agree (${counts}; ${ts.drawing.length} plan items, ${ts.views.length} views)${diff ? ` first difference ${diff}` : ""}`);
}

const CASES = Number(process.env.DRAFTING_CASES ?? 120);
let handed = 0;
let bothThrew = 0;
let madeUpItems = 0;
let mismatched = 0;
for (const path of madeUpOn) {
  const name = path.split("/").pop() ?? path;
  const bytes = new Uint8Array(readFileSync(path));
  const arch = await tsRead(bytes);
  const rnd = generator(name.length * 7919 + 17);
  let firstBad = "";
  let cases = 0;
  for (let i = 0; i < CASES; i++) {
    const d = madeUp(rnd);
    let tsOut: ReturnType<typeof tsDrafting> | null = null;
    let tsThrew = false;
    await wasm.use(null);
    try {
      tsOut = tsDrafting(tsChain(arch), d);
    } catch {
      tsThrew = true;
    }
    await wasm.use(compiled);
    let mod: any;
    let modThrew = false;
    try {
      mod = wasm.call(350, { wanted: WANTED, file: bytes, drafting: d });
    } catch {
      modThrew = true;
    }
    cases++;
    if (mod === NO_WASM) {
      handed++;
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
    madeUpItems += tsOut!.drawing.length + tsOut!.views.reduce((n, v) => n + v.items.length, 0);
    const diff = firstDifference(mod, tsOut!);
    if (diff) {
      mismatched++;
      if (!firstBad) firstBad = `case ${i}: ${diff}`;
    }
  }
  check(mismatched === 0, `${name}: ${cases} made-up drafting cases agree with the TypeScript${firstBad ? ` first difference ${firstBad}` : ""}`);
}
check(handed === 0, `made-up cases handed to the TypeScript: ${handed}; both throw: ${bothThrew}; drawn items compared: ${madeUpItems}`);

// ---- timing on the largest public project (the chain and the loops, both ways, best of five) --------------------
const largest = projects.find((p) => /Pavilion_Final\.pla$/.test(p));
if (largest) {
  const bytes = new Uint8Array(readFileSync(largest));
  const tsTimes: number[] = [];
  const modTimes: number[] = [];
  for (let i = 0; i < 5; i++) {
    await wasm.use(null);
    const arch = await tsRead(bytes);
    const a = performance.now();
    tsDrafting(tsChain(arch), arch.drafting);
    tsTimes.push(performance.now() - a);
    await wasm.use(compiled);
    const b = performance.now();
    wasm.call(350, { wanted: WANTED, file: bytes });
    modTimes.push(performance.now() - b);
  }
  console.log(`time Pavilion_Final.pla (${(bytes.length / 1048576).toFixed(1)} MB): TypeScript chain and drafting loops warm ${ms(best(tsTimes))}; module operation 350 warm ${ms(best(modTimes))}`);
}

process.exit(failures ? 1 : 0);
