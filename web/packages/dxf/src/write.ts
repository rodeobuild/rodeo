// ASCII DXF. The default is AutoCAD R12 (AC1009): world coordinates are written unchanged (y-up), and they
// are millimetres whatever the document's units, so the file is always declared in millimetres.
//
// The versions after R12 (AC1015 to AC1032, R2000 to R2018) are written as the same drawing, but as the
// files those versions need: every object has a handle and an owner, the HEADER has $HANDSEED, and the
// file has CLASSES, the symbol tables, BLOCKS and OBJECTS sections (dxfModern.ts holds the helpers they
// share). Entities use the newer types where those exist: LWPOLYLINE for polylines and ELLIPSE for elliptical
// arcs, where R12 uses POLYLINE with VERTEX and a 64-segment approximation. Layer names keep their
// characters up to 255, and before 2007 text is written as ASCII, with \U+XXXX for each other character.
// From 2007 the file is UTF-8 and text is written as it is. Each object's pen colour is written (62 as the
// nearest AutoCAD index colour in every version, 420 the exact colour from 2000 on) and so is its line weight
// (370, hundredths of a millimetre, from 2000 on; R12 has no weight). A layer takes its class's colour and
// weight when the file is written by class; a layer of the drawing has none of its own, so it is colour 7.
//
// A symbol placed on a design layer is written as a BLOCK, once per definition, and each placement as an INSERT
// (dxfBlocks.ts places it). The block holds the definition's drawables in its own coordinates: on the layer the
// INSERT is on in a file by layer (their layer is 0, which takes the INSERT's), and on their class's layer in a file
// by class. A nested symbol is an INSERT inside its outer block. A placement that is skewed, and a symbol whose drawables
// the block can't hold one for one, are written flat as before; a symbol on a sheet is an INSERT in its paper block from 2000
// on (flat in R12). A symbol's 3D parts are a block of their own (the definition's meshes, in its own frame, written once), and each
// placement is a 3D INSERT of it on its "-3D" layer, where a placement that is skewed is written as meshes in place.
//
// From 2000 on, each sheet layer is a layout (dxfLayouts.ts gives its viewports): its objects are in a paper space of its
// own (*Paper_Space for the first sheet, *Paper_Space0, *Paper_Space1 ... after), each entity owned by that block record and
// flagged as paper space (67), the first sheet's in the ENTITIES section as AutoCAD writes the active layout and the others
// in their blocks, and a LAYOUT object in ACAD_LAYOUT names it with its paper size and tab order. Its plan
// viewports are VIEWPORT entities there, after the paper's own viewport (id 1). Model space holds the design layers only.
// R12 has no layouts: a sheet's objects go into model space as they always did.

import { CLOUDS_LEFT_OUT } from "./leftOut.ts";
import { aciColor } from "./read.ts";
import { edgeRuns, hiddenEdges, textBaselines } from "@rodeo.build/vwx/geometry";
import type { Attributes, BBox, Light3D, LayerInfo, LineType, ObjectInfo, Pt, Shape, VwxDocument } from "@rodeo.build/vwx/types";
// insertOf runs its TypeScript body per instance (the module's op 152 is kept for its check; a call crosses for ~3 µs).
// insertOf3d stays routed: its TypeScript measured no faster.
import { type Insert3D, type InsertAt, insertOf3d, insertOfTs as insertOf, preciseNum } from "./dxfBlocks.ts";
import { arcPoint, shapeBounds, unionBounds } from "@rodeo.build/vwx/bounds";
import { Handles, MARKERS, encodeChar, ellipseFrame, escapesText, fitText, modernName } from "./dxfModern.ts";
import { type DxfGradient, type Loop, type PatternLineDxf, bentLoop, dxfGradientOf, fillLoops, patternLineOf, roundRectLoop, smoothSpline, solidFill } from "./dxfHatch.ts";
import { hatchFamilies } from "@rodeo.build/vwx/hatchLines";
import { textFillCorners, textIsFilled } from "@rodeo.build/vwx/vwxTextFill";
import { type PolyMesh, polyMeshOf, rgbOf, xyBoundsOf } from "./dxf3d.ts";
import { type Model3D, type ModelObject, modelOf } from "@rodeo.build/vwx/scene3d";
import { NO_WASM } from "@rodeo.build/format";
import { addWarmUp, wasm } from "./wasm.ts";
import { withNamedViews } from "./writeViews.ts";
import { type DxfGather, type DxfOptions, type DxfSource, type DxfVersion, DXF_DEFAULT, DXF_VERSIONS, dxfSourceOf, dxfSourceOfDocument, gatherDxf, pickLayers } from "./dxfGather.ts";
import { flatDxfGather } from "./dxfGatherFlat.ts";
import { warmDxfGather } from "./warmWrite.ts";
export { DXF_DEFAULT, DXF_VERSIONS, type DxfOptions, type DxfVersion } from "./dxfGather.ts";
import { IDENTITY_PLACEMENT, type Leaf, leavesOf } from "./dxfSymbols3d.ts";
import { type AnyDimensionLayout, type DimensionSource, type WrittenDimensionFacts, anyDimensionLayout, dimensionPairs } from "./dxfDimension.ts";
import { type PaperViewport, paperViewportsOf } from "./dxfLayouts.ts";
import { LIGHT_NOT_PLACED, LIGHT_TOO_OLD, dxfLightOf, lightPairs } from "./dxfLights.ts";

const MAX_LAYER_NAME = 31; // R12 symbol-table name limit
const MAX_TEXT = 255; // R12 limit for group 1 strings
const ELLIPSE_SEGMENTS = 64;
const MM_PER_INCH = 25.4;
const NONE_CLASS = "None"; // the class new objects take; it draws on DXF layer "0"
const DIMENSION_TYPE = 63; // a Vectorworks dimension's raw object type
/** The line weights DXF has, in hundredths of a millimetre; a weight is written as the nearest of them. */
const LINE_WEIGHTS = [0, 5, 9, 13, 15, 18, 20, 25, 30, 35, 40, 50, 53, 60, 70, 80, 90, 100, 106, 120, 140, 158, 200, 211];
const MILS_TO_HUNDREDTHS = 2.54; // a mil is 0.0254 mm
/** A sheet with no page set is written on A4 landscape, as the layouts the reader makes of no size are. */
const DEFAULT_PAGE = { width: 297, height: 210 };

/**
 * A pen as DXF writes it: its colour (0xRRGGBB), its weight in mils (1/1000 inch), when it has one, and its opacity in
 * percent, for an object's own pen (opaque when absent).
 */
export interface Ink {
  readonly rgb: number;
  readonly mils: number | null;
  readonly opacity?: number;
}

/**
 * What a file of a version after R12 needs as well: the version, the handle counter, and the handle of
 * the *Model_Space block record, which owns every entity.
 */
export interface Ctx {
  readonly version: Exclude<DxfVersion, "r12">;
  readonly handles: Handles;
  readonly owner: string;
  /** a layer of the file may be see-through, so an opaque object says that it is (see transparencyPair) */
  readonly clearLayers: boolean;
}

/** The drawing as DXF text, joined into one string; a big drawing's file is written with exportDxfParts. */
export function exportDxf(doc: VwxDocument, opts: DxfOptions = {}): string {
  return exportDxfParts(doc, opts).join("");
}

/**
 * The drawing as DXF text in pieces, which join to the same text. `layersFrom` "classes" puts each object
 * on a DXF layer named for its class (the class None on "0"), so a DWG or DXF read back keeps the AutoCAD
 * layers its classes came from; the default "layers" puts each object on the DXF layer named for its
 * layer. `version` picks the DXF version written, R12 by default.
 */
export function exportDxfParts(doc: VwxDocument, opts: DxfOptions = {}): string[] {
  const parts = drawingParts(doc, opts);
  if (opts.report) {
    const written = new Set(pickLayers(doc.layers(), opts.layerIds).map((l) => l.id));
    const clouds = doc.pointClouds().filter((c) => written.has(c.layerId)).length;
    if (clouds > 0) opts.report[CLOUDS_LEFT_OUT] = clouds;
  }
  return opts.views?.length ? withNamedViews(parts, opts.views, opts.version ?? DXF_DEFAULT) : parts;
}

/** The file's parts from the drawing alone: written by the module that holds it, by dxf.wasm, or here. */
function drawingParts(doc: VwxDocument, opts: DxfOptions): string[] {
  // the module's own copy of the drawing first (vwx's dxf_held.rs): it writes the file whole, building the object index in
  // the call when the dialog's warm-up hasn't (measured cheaper than the TypeScript gather on every public sample it was
  // timed on, 2026-12-22), and what it hands over (the reasons dxf_held.rs gives) is written here, once
  const held = exportDxfHeld(doc, opts, true);
  if (held) {
    if (opts.report) for (const [why, n] of held.notes) opts.report[why] = (opts.report[why] ?? 0) + n;
    return held.parts;
  }
  const g = gatherDxf(doc, opts);
  if (moduleWrites(g)) {
    // dxf.wasm writes the same parts and counts the same report (operation 151, the flat gather); without it, the TypeScript
    const got = wasm.call(151, [flatDxfGather(g)]);
    if (got !== NO_WASM) {
      const [parts, notes] = got as [string[], [string, number][]];
      if (opts.report) for (const [why, n] of notes) opts.report[why] = (opts.report[why] ?? 0) + n;
      return parts;
    }
  }
  return dxfFromGather(g, opts.report);
}

/**
 * The gate's measure: a drawing whose 3D mesh has at least this many floats per object (on its layers and in its symbols)
 * is written in dxf.wasm. Below it the gather crossing into the module costs more than the module saves: a drawing of
 * many plain objects is written in the TypeScript, unchanged. Fitted 2026-12-12 on dxfExportRoute.check.ts's timings of
 * the public samples: the module wins from 260 floats per object (Entertainment_CatProps, 2.6 ms against 5.5; bedlam-v2
 * at 469, 311 against 916) and loses at 21 (bedlam's floor-plan, 22 against 18) and on drawings with no mesh (the made-up
 * 200,000 objects, 1,052 against 598). 100 sits between the two with room either side; refit it there when the writer
 * or the crossing changes.
 *
 * 2026-12-18 (opt-dxf-writer-speed): the module's writer is faster (the toPrecision fast path, one-pass text and no
 * string per entity header) and its first call too, so the gate comes down to 20. dxfExportRoute.check.ts (solo): the
 * floor plan (21 floats per object) wins warm 9.7 against 14.9 (2018) and 10.9 against 17.3 (r12), first call 11.1
 * against 16.2 and 12.4 against 17.0. Ladybug's sample (0.4 per object) still loses (15.8 against 8.2) and onoken loses
 * (13.1 against 8.4 in r12), so they stay in the TypeScript; the made-up 30,000 objects with no mesh win in r12 (95
 * against 158) but tie in 2018 (66 against 67) and have no mesh to gate on, so they stay too.
 */
export const MODULE_MESH_PER_OBJECT = 20;

/**
 * And at least this many 3D mesh floats in all. 2026-12-18 (opt-wire-raw: the string table as one list, wire tag 23; op
 * 151 warmed when File > Export opens, warmWrite.ts), in Chromium as the editor has it (Playwright, a fresh page a run,
 * nine a side, medians, ms, TypeScript against op 151 after formatWarm's warm-up, first / warm): Entertainment_Modeling
 * (1 object, 1,548 floats) wins its first call 4.1 / 0.33 against 1.2 / 0.51 but loses warm, so it stays in the
 * TypeScript; Entertainment_CatProps (82 objects, 21,348 floats) r12 9.8 / 2.7 against 5.9 / 1.6, 2018 8.2 / 2.3
 * against 4.7 / 1.2; bedlam's floor plan (65,556) r12 22.4 / 11.5 against 21.8 / 8.4, 2018 21.8 / 9.0 against 20.4 /
 * 7.2; bedlam-v2 2018 386 / 356 against 169 / 130. The drawings with no mesh lose there as in Node, first and warm:
 * onoken r12 14.4 / 4.7 against 17.6 / 5.9, 2018 16.7 / 5.9 against 18.2 / 7.1; Ladybug 2018 r12 12.2 / 3.8 against
 * 18.8 / 7.4, 2018 15.3 / 4.5 against 20.6 / 7.2 (the TypeScript writer is about twice as fast warm in Chromium as in
 * Node), so MODULE_MESH_PER_OBJECT stays: nothing measured between 0 and 21 floats an object, and the made-up drawings
 * of plain objects that win in Node are not the public ones that lose. The floor sits between the 1,548 that lost warm
 * and the 21,348 that won.
 */
export const MODULE_MIN_MESH = 20_000;

/** What the route's gate reads of a gather: its objects (on its layers and in its symbols) and its 3D mesh's floats. */
export function gateMeasures(g: DxfGather): { objects: number; mesh: number } {
  let objects = 0;
  for (const l of g.objects) objects += l.list.length;
  for (const s of g.symbols) objects += s.objects.length;
  let mesh = 0;
  const add = (list: readonly ModelObject[]): void => {
    for (const o of list) for (const p of o.pieces) mesh += p.triangles.length;
  };
  for (const l of g.model.layers) add(l.objects);
  for (const s of g.model.symbols ?? []) add(s.objects);
  return { objects, mesh };
}

// the writer's warm-up (warmWrite.ts's made-up gather in R12 and 2018, operation 151): the editor runs it when File > Export
// opens (formatWarm.ts's warmExports, as "dxfWrite"), so a DXF export the held route does not take finds the writer and
// flatDxfGather compiled; here, by flatDxfGather and the call as exportDxfParts makes them
addWarmUp(
  "write",
  () => [
    [151, [flatDxfGather(warmDxfGather("r12"))]],
    [151, [flatDxfGather(warmDxfGather("2018"))]],
  ],
  () => {
    for (const v of ["r12", "2018"] as const) wasm.call(151, [flatDxfGather(warmDxfGather(v))]);
  },
);

/** Whether exportDxfParts writes this gather in dxf.wasm (see MODULE_MESH_PER_OBJECT and MODULE_MIN_MESH). */
export function moduleWrites(g: DxfGather): boolean {
  const m = gateMeasures(g);
  return m.mesh >= MODULE_MESH_PER_OBJECT * Math.max(1, m.objects) && m.mesh >= MODULE_MIN_MESH;
}

/** exportDxfParts by way of the gather: what the document gives (gatherDxf), then the file written from that alone (dxfFromGather). */
export function exportDxfPartsTs(doc: VwxDocument, opts: DxfOptions = {}): string[] {
  return dxfFromGather(gatherDxf(doc, opts), opts.report);
}

/** A document whose module can write the DXF itself (the vwx package's Model). */
interface HoldsDxf {
  exportDxfHeld(opts: { version: string; layerIds?: readonly string[]; layersFrom: string; symbols: string }, warmOnly: boolean): { parts: string[]; notes: [string, number][] } | null;
  warmHeldExport(kind: "pdf" | "svg" | "dxf"): WarmStep | undefined;
}

/**
 * exportDxfParts made in one call by vwx.wasm from its own copy of the drawing (vwx's dxf_held.rs, then the writer
 * dxf_write, the one dxf.wasm runs): the same parts and report. `always` sends it whatever the object index's state
 * (exportDxfParts asks so, and the checks); without it only a drawing whose index is built or patchable goes there (the
 * dialog's warm-up's gate), and the copy isn't opened for one that isn't. Null when the TypeScript writes it: a document
 * that isn't a Model, a version the writer doesn't write (gatherDxf throws), or anything the module hands over (the
 * reasons dxf_held.rs gives: a lighting device or light plug-in, a Parasolid body the editor hasn't answered, a name
 * whose lower case the module can't give, an object it hands over).
 */
export function exportDxfHeld(doc: VwxDocument, opts: DxfOptions = {}, always = false): { parts: string[]; notes: [string, number][] } | null {
  const holds = doc as unknown as Partial<HoldsDxf>;
  if (typeof holds.exportDxfHeld !== "function") return null;
  const version = opts.version ?? DXF_DEFAULT;
  if (!DXF_VERSIONS.includes(version)) return null;
  return holds.exportDxfHeld({ version, layerIds: opts.layerIds, layersFrom: opts.layersFrom === "classes" ? "classes" : "layers", symbols: opts.symbols === "flat" ? "flat" : "blocks" }, !always);
}

/** One step of the warm-up, for an idle moment of its own, and the step after it (none when it was the last; Model's WarmStep). */
export type WarmStep = () => WarmStep | undefined;

/**
 * Readies the module for exportDxfParts on `doc` while the user chooses (the Export DXF and Export DWG dialogs): the
 * drawing's copy and object index made now, which exportDxfHeld's warm gate then finds built. Nothing when `doc` isn't a Model.
 * For a drawing with Parasolid bodies the decoder may not have answered, the warm-up is steps: each answers the next, for
 * the caller to run in a later idle moment (each no longer than the warm-up was when it handed such a drawing over).
 */
export function warmExportDxf(doc: VwxDocument): WarmStep | undefined {
  const holds = doc as unknown as Partial<HoldsDxf>;
  return typeof holds.warmHeldExport === "function" ? (holds.warmHeldExport("dxf") ?? undefined) : undefined;
}

/** The file written from a gather (dxfGather.ts): the writer's answers come from the gathered data alone. */
export function dxfFromGather(g: DxfGather, report?: Record<string, number>): string[] {
  const o = g.options;
  return writeDxfParts(dxfSourceOf(g), g.model, { version: o.version, layerIds: o.layerIds ?? undefined, layersFrom: o.layersFrom, symbols: o.symbols, report });
}

/**
 * The same file as exportDxfParts, with the writer asking the live document itself rather than a gather. Only the check
 * uses it, to prove the gather loses nothing; the model is built as the gather builds it.
 */
export function exportDxfPartsDirect(doc: VwxDocument, opts: DxfOptions = {}): string[] {
  const version = opts.version ?? DXF_DEFAULT;
  if (!DXF_VERSIONS.includes(version)) throw new Error(`Rodeo doesn't write DXF ${version} (it writes ${DXF_VERSIONS.join(", ")})`);
  const model = modelOf(doc, new Set(pickLayers(doc.layers(), opts.layerIds).map((l) => l.id)), opts.symbols !== "flat");
  return writeDxfParts(dxfSourceOfDocument(doc), model, { ...opts, version });
}

/** The file's parts, written from what the writer asks of `doc` and the 3D model of its picked layers. */
function writeDxfParts(doc: DxfSource, model: Model3D, opts: DxfOptions & { version: DxfVersion }): string[] {
  const version = opts.version;
  const r12 = version === "r12";
  const byClass = opts.layersFrom === "classes";
  const clearLayers = byClass && Number(version) >= 2004 && doc.classes().some((c) => c.name !== NONE_CLASS && seeThrough(c.attrs?.penOpacity));
  const ctx = modernCtx(version, clearLayers);
  const allLayers = doc.layers();
  const layers = pickLayers(allLayers, opts.layerIds);
  // A design layer hidden in the drawing is still drawn through each sheet viewport that shows it (the viewport's own
  // setting decides), so it is not frozen: a frozen layer draws in no viewport, so its sheet would show nothing of it.
  const shownInViewport = new Set(doc.shownInViewport());
  const frozenIn = (layer: LayerInfo): boolean => layer.visibility === "hidden" && !shownInViewport.has(layer.id);
  const blockMode = opts.symbols !== "flat";
  // a pen's colour as 0xRRGGBB, looked up once per palette index
  const rgbs = new Map<number, number>();
  const inkOf = (a: Attributes): Ink => {
    let rgb = rgbs.get(a.penFore);
    if (rgb === undefined) {
      const m = /^#([0-9a-fA-F]{6})$/.exec(doc.color(a.penFore));
      rgb = m ? parseInt(m[1], 16) : 0;
      rgbs.set(a.penFore, rgb);
    }
    return { rgb, mils: a.lineWeight, opacity: a.penOpacity };
  };

  // "0" is the DXF default layer and is reserved; names compare case-insensitively.
  const taken = new Set<string>(["0"]);
  const dxfNames = new Map<string, string>();
  if (!byClass) for (const layer of layers) dxfNames.set(layer.id, symbolName(layer.name, taken, ctx));
  // by class: the DXF layer of each class an object is in, in the order they are first used
  const classLayers = new Map<string, { name: string; hidden: boolean; ink?: Ink }>();
  const classLayer = (className: string): string => {
    if (className === NONE_CLASS) return "0";
    let found = classLayers.get(className);
    if (!found) {
      const cls = doc.classes().find((c) => c.name === className);
      found = { name: symbolName(className, taken, ctx), hidden: cls?.visibility === "hidden", ...(cls?.attrs ? { ink: inkOf(cls.attrs) } : {}) };
      classLayers.set(className, found);
    }
    return found.name;
  };

  // the hatch and gradient resources by their index (a fill pattern of -n names resource n)
  const fills = new Map(doc.resources().flatMap((r) => (r.hatch || r.gradient ? [[r.index, r] as const] : [])));
  const entities = new Writer(ctx, false, r12);
  const ltypes = new LineTypes(doc, ctx);
  const boxes: BBox[] = [];
  const note = (reason: string): void => {
    if (opts.report) opts.report[reason] = (opts.report[reason] ?? 0) + 1;
  };
  for (const layer of layers) if (layer.visibility === "hidden" && shownInViewport.has(layer.id)) note("hidden design layer written on (a sheet viewport shows it)");
  // the 3D pieces go on a layer of their own beside each plan layer, "<layer>-3D", made as it is first used. It is
  // frozen when its plan layer has 2D drawn on it (so the plan reads as it did, and the 3D is there to thaw) or is
  // itself frozen; a layer of 3D alone stays on, so a model with no plan drawing does not open blank
  const drawnOn = new Set<string>();
  const layers3d = new Map<string, { name: string; hidden: boolean; ink?: Ink }>();
  const layer3d = (planLayer: string, planHidden: boolean): string => {
    let found = layers3d.get(planLayer);
    if (!found) {
      found = { name: symbolName(`${planLayer === "0" ? "Model" : planLayer}-3D`, taken, ctx), hidden: planHidden || drawnOn.has(planLayer) };
      layers3d.set(planLayer, found);
    }
    return found.name;
  };
  // A file after R12 names each layer record by its handle, and a viewport's frozen layers name them before the table is
  // written, so a layer's handle is made the first time it is needed (the table takes the same one).
  const layerHandles = new Map<string, string>();
  const layerHandleOf = (name: string): string => {
    if (!ctx) return "";
    let h = layerHandles.get(name);
    if (h === undefined) {
      h = ctx.handles.next();
      layerHandles.set(name, h);
    }
    return h;
  };
  // the paper space blocks of the sheets, one per layout, in tab order after Model
  const paperBlocks: BlockDef[] = [];
  const layoutNames = new Set<string>(["model"]);
  // a sheet layer as a layout: its paper space block (named as AutoCAD names them) with its paper viewport, id 1, which
  // AutoCAD expects first; the sheet's coordinates are centred on 0, 0, so its limits are its edges, from minus half to half
  const newSheet = (layer: LayerInfo, c: Ctx): BlockDef => {
    const i = paperBlocks.length;
    const page = layer.page ?? DEFAULT_PAGE;
    const layout: LayoutDef = { handle: c.handles.next(), name: modernName(layer.name, layoutNames, c.version), tab: i + 1, width: page.width, height: page.height };
    const record = c.handles.next();
    const body = new Writer({ ...c, owner: record }, true, r12);
    viewportEntity(body, { id: 1, centre: { x: 0, y: 0 }, width: page.width, height: page.height, at: { x: 0, y: 0 }, twist: 0, viewHeight: page.height, frozen: [] });
    const block: BlockDef = { name: i === 0 ? "*Paper_Space" : `*Paper_Space${i - 1}`, record, body, pieces: 0, layers: new Set(), layout };
    paperBlocks.push(block);
    return block;
  };
  // the layers a viewport hides, as the file names them: by class the classes it sets hidden; by layer the design layers it
  // does not show (a layer it does not list is hidden in it)
  const frozenLayers = (v: PaperViewport): string[] => {
    const names = new Set<string>();
    if (byClass) {
      for (const [index, vis] of v.classes) {
        const cls = doc.classes().find((c) => c.index === index);
        if (vis === "hidden" && cls) names.add(classLayer(cls.name));
      }
    } else {
      for (const d of layers) {
        if (d.kind !== "design") continue;
        const shown = v.layers.find((l) => l.id === d.id);
        if (!shown || shown.visibility === "hidden") names.add(dxfNames.get(d.id) ?? "0");
      }
    }
    return [...names].map(layerHandleOf);
  };
  // a sheet's plan viewports as VIEWPORT entities on its paper: the box on the sheet, the model point it looks at, its view
  // height (its box's height times its scale, in model millimetres) and the layers it hides
  const addViewports = (sheet: BlockDef, layer: LayerInfo): void => {
    const pv = paperViewportsOf(doc, layer.id);
    if (pv.notPlans) note("viewport that is not a plan (left out)");
    pv.plans.forEach((v, i) => {
      // a cropped viewport's outline is a closed polyline on the paper, written first so the viewport can name its handle
      let clip: string | undefined;
      if (v.ring && !sheet.body.ctx) note("viewport cropped to a shape (drawn as its box)");
      if (v.ring && sheet.body.ctx) {
        sheet.body.pen = null;
        polyline(sheet.body, v.ring, true, "0", null);
        clip = sheet.body.ctx.handles.lastHandle();
      }
      const width = v.box.x1 - v.box.x0;
      const height = v.box.y1 - v.box.y0;
      viewportEntity(sheet.body, {
        clip,
        id: i + 2,
        centre: { x: (v.box.x0 + v.box.x1) / 2, y: (v.box.y0 + v.box.y1) / 2 },
        width,
        height,
        at: v.viewCentre,
        twist: v.twist,
        viewHeight: height * v.scale,
        frozen: frozenLayers(v),
      });
    });
  };

  // a named hatch (a hatch resource) is its ground in a solid HATCH under its lines, then one HATCH per line family, each
  // with that family's pattern (AutoCAD's lines, drawn at the fill mapping's place). A white ground is not written:
  // Vectorworks' own DWG writes none for it. A gradient is one HATCH with its gradient, from 2004 on. Outline only where
  // the version has no HATCH, and a fill with no loops (an open line) gets none, as the canvas paints none.
  const namedFill = (w: Writer, obj: ObjectInfo, shape: Shape, layerName: string, scale: number): void => {
    const a = obj.attrs;
    const res = a ? fills.get(-a.fillPattern) : undefined;
    if (!a || !res) {
      note("named hatch or gradient fill with no resource (outline only)");
      return;
    }
    const loops = fillLoops(shape);
    if (!loops) return;
    const b = shapeBounds(shape);
    const opacity = obj.attrs?.fillOpacity;
    if (res.hatch) {
      if (!ctx) {
        note("named hatch (outline only: R12 has no HATCH)");
        return;
      }
      const ground = doc.color(res.hatch.background);
      if (ground.toLowerCase() !== "#ffffff") {
        w.pen = { rgb: rgbOf(ground), mils: null, opacity };
        hatch(w, loops, layerName);
      }
      if (!b) return;
      // a page hatch keeps its size on the sheet, so the layer's scale enlarges it; any other the object's pattern scale
      const k = res.hatch.page ? scale : (obj.patternScale ?? 1);
      hatchFamilies(res.hatch, obj.fillMap, b, k).forEach((fam, i) => {
        w.pen = { rgb: rgbOf(doc.color(fam.color)), mils: fam.weight, opacity };
        patternHatch(w, loops, layerName, patternName(res.name, i), patternLineOf(fam));
      });
      return;
    }
    if (res.gradient) {
      if (!ctx || Number(ctx.version) < 2004) {
        note("gradient fill before 2004 (outline only)");
        return;
      }
      const g = b ? dxfGradientOf(res.gradient, obj.fillMap, b) : null;
      if (!g) {
        note("gradient fill with no stops (outline only)");
        return;
      }
      if (g.dropped > 0) note("gradient middle stops left out (DXF gradients have two colours)");
      w.pen = { rgb: rgbOf(g.colour1.color), mils: null, opacity };
      gradientHatch(w, loops, layerName, g);
    }
  };

  // The drawing's lights by the object that holds them, made the first time a light is written. Only a light the drawing
  // places (on a design layer, not in a symbol or a plug-in) has one; the others are counted where they are drawn.
  let lightsByObject: Map<string, Light3D> | null = null;
  const lightOf = (id: string): Light3D | undefined => {
    if (!lightsByObject) lightsByObject = new Map(doc.lights3d().filter((l) => l.placedBy === "drawing").map((l): [string, Light3D] => [l.objectId, l]));
    return lightsByObject.get(id);
  };
  // A light object as a LIGHT entity (AutoCAD 2007 on): its kind, name, on or off, position and direction (a target
  // that far along it), colour, brightness and a spot's cone, as lightPairs writes them. Before 2007 there is no LIGHT,
  // and a light the drawing doesn't place can't be one, so each is counted and left out, never dropped silently.
  const lightEntity = (w: Writer, obj: ObjectInfo, layerName: string): boolean => {
    if (!ctx || Number(ctx.version) < 2007) {
      note(LIGHT_TOO_OLD);
      return false;
    }
    const l = lightOf(obj.id);
    if (!l) {
      note(LIGHT_NOT_PLACED);
      return false;
    }
    const f = dxfLightOf(l);
    for (const n of f.notes) note(n);
    w.pen = null;
    start(w, "LIGHT", layerName, null, "AcDbLight");
    for (const [code, value] of lightPairs(f, aciOf(f.rgb))) w.pair(code, value);
    return true;
  };

  // the heights of the 3D loci and 3D polygons that stand off the ground
  const raised = doc.raised();
  // one object's entities into a writer: its fill (a HATCH under its outline) and its outline. False when nothing was written.
  const drawObject = (w: Writer, obj: ObjectInfo, shape: Shape, layerName: string, scale: number): boolean => {
    if (shape.kind === "light") return lightEntity(w, obj, layerName);
    const ltype = ltypes.nameFor(obj.attrs?.lineStyle ?? 0, scale);
    const pen = obj.attrs ? inkOf(obj.attrs) : null;
    // a solid fill is a HATCH under its outline, so the outline draws on top; R12 has no HATCH. A text on a layer
    // with a fill is painted over its frame in the fill's back colour, as the canvas paints it (vwxTextFill.ts;
    // Vectorworks' own DWG export writes a WIPEOUT there); a nested text's fill is not drawn
    const text = shape.kind === "text";
    if (obj.attrs && !text && obj.attrs.fillPattern < 0) {
      // a named hatch or a gradient: its ground and its lines, or its gradient (namedFill)
      if (!obj.wireframe && obj.attrs.fillOpacity > 0) namedFill(w, obj, shape, layerName, scale);
    } else if (obj.attrs && !obj.wireframe && obj.attrs.fillPattern !== 0 && obj.attrs.fillOpacity > 0 && (!text || textIsFilled(obj.attrs.fillPattern, obj.parentId !== null))) {
      const fill = text ? { css: doc.color(obj.attrs.fillBack), pattern: false } : solidFill(doc, obj.attrs);
      const frame = text ? textFillCorners(shape) : null;
      const loops = text ? (frame ? [{ points: frame, bulges: frame.map(() => 0), outer: true }] : null) : fill ? fillLoops(shape) : null;
      if (fill && loops && !ctx) note("solid fill in R12 (outline only: R12 has no HATCH)");
      else if (fill && loops && ctx) {
        if (fill.pattern) note("hatch pattern fill (written solid in its mix colour)");
        w.pen = { rgb: rgbOf(fill.css), mils: null, opacity: obj.attrs.fillOpacity };
        hatch(w, loops, layerName);
      }
    }
    w.pen = pen;
    const heights = raised.get(obj.id);
    if (heights && heights.length === shape.points.length) return raisedEntity(w, shape, heights, layerName, ltype);
    return emit(w, shape, layerName, ltype);
  };

  // Linear, three-point angular, radius, diameter and ordinate dimensions go out as DIMENSION entities when the document
  // gives their facts (DimensionSource); a document that does not gives none, and its dimensions are drawn as their
  // lines and text, as before. The anonymous blocks (*D1, *D2 ...) are numbered across the file, in the order written.
  const dimSource = typeof doc.dimensionOf === "function" ? (doc as DxfSource & DimensionSource) : null;
  let dimCount = 0;

  // Symbols as BLOCKs. A definition is opened as a layer to read its own objects (in symbol coordinates, a nested
  // instance as a row of its own), and written once per scale of its layer; a symbol whose block would not hold
  // every drawable the definition has (the count symbolShapes gives) is not a block, and its instances stay flat.
  const defNames = new Map(doc.symbolDefs().map((d): [number, string] => [d.index, d.name]));
  const blocks: BlockDef[] = [];
  const blockCache = new Map<string, BlockDef | null>();
  const blockNames = new Set<string>();
  // the layer scale each symbol was first written at: its block takes the symbol's own name, another scale's adds " 1-<scale>"
  const firstScale = new Map<number, number>();
  const blockOf = (symbol: number, scale: number, depth: number): BlockDef | null => {
    const key = `${symbol}@${scale}`;
    const known = blockCache.get(key);
    if (known !== undefined) return known;
    const raw = defNames.get(symbol);
    if (raw === undefined || depth > MAX_NESTED) return null;
    blockCache.set(key, null); // until it is written, a definition that places itself is not a block
    // read without opening the definition, which would index the whole drawing again
    const objs: ObjectInfo[] = doc.symbolObjects(symbol);
    const rows = new Map<string, { symbol: number; at: InsertAt | null }>();
    for (const o of objs) {
      if (o.kind !== "symbol" || o.shape || o.symbol === undefined) continue;
      const own = doc.instancePlacement(o.id, symbol);
      rows.set(o.id, { symbol: o.symbol, at: own ? insertOf(own, o.insertion) : null });
    }
    // a nested instance that is a block of its own is an INSERT inside this block; any other is written flat
    const nested = new Map<string, { at: InsertAt; block: BlockDef }>();
    for (const [rowId, row] of rows) {
      if (!row.at) continue;
      const block = blockOf(row.symbol, scale, depth + 1);
      if (block) nested.set(rowId, { at: row.at, block });
    }
    const plain = raw || `Symbol ${symbol}`;
    if (!firstScale.has(symbol)) firstScale.set(symbol, scale);
    const name = symbolName(firstScale.get(symbol) === scale ? plain : `${plain} 1-${scale}`, blockNames, ctx);
    const record = ctx ? ctx.handles.next() : "";
    const body = new Writer(ctx ? { ...ctx, owner: record } : null, false, r12);
    // the layers its entities are on, by class (a file by layer draws them on the INSERT's layer, through layer 0)
    const layers = new Set<string>();
    let pieces = 0;
    // a dimension in the definition goes out as a DIMENSION naming its own anonymous block, which holds the drawables it
    // is drawn with, as a dimension on a layer does, when the document gives its facts; those drawables are not drawn flat
    const dimBlocks: BlockDef[] = [];
    const dimOf = new Map<string, { block: string; layout: AnyDimensionLayout; layerName: string }>();
    const inDim = new Set<string>();
    if (dimSource) {
      const byId = new Map(objs.map((o): [string, ObjectInfo] => [o.id, o]));
      const facts = new Map<string, WrittenDimensionFacts>();
      for (const o of objs) {
        if (o.type !== DIMENSION_TYPE || (o.parentId !== null && nested.has(o.parentId))) continue;
        const f = dimSource.dimensionOf(o.id);
        if (f) facts.set(o.id, f);
      }
      const kidsOf = new Map<string, ObjectInfo[]>();
      for (const o of objs) {
        let up = o.parentId;
        for (let depth = 0; up !== null && depth < MAX_ANCESTORS; depth++) {
          if (facts.has(up)) {
            const kids = kidsOf.get(up);
            if (kids) kids.push(o);
            else kidsOf.set(up, [o]);
            break;
          }
          up = byId.get(up)?.parentId ?? null;
        }
      }
      for (const [dimId, f] of facts) {
        const dim = byId.get(dimId);
        if (!dim) continue;
        const kids = kidsOf.get(dimId) ?? [];
        const text = kids.find((o) => o.shape?.kind === "text");
        const textBox = text?.shape ? shapeBounds(text.shape) : null;
        const layout = anyDimensionLayout(f, textBox ? { x: (textBox.x0 + textBox.x1) / 2, y: (textBox.y0 + textBox.y1) / 2 } : null);
        const dimRecord = ctx ? ctx.handles.next() : "";
        const dimBody = new Writer(ctx ? { ...ctx, owner: dimRecord } : null, false, r12);
        let drawn = 0;
        for (const kid of kids) {
          const shape = kid.shape;
          if (!shape || shape.kind === "image") continue;
          const kidLayer = byClass ? classLayer(kid.className) : "0";
          if (drawObject(dimBody, kid, shape, kidLayer, scale)) {
            drawn++;
            if (byClass) layers.add(kidLayer);
          }
        }
        // a dimension with nothing to draw in its block stays flat, as it was
        if (drawn === 0) continue;
        const dimName = `*D${++dimCount}`;
        dimBlocks.push({ name: dimName, record: dimRecord, body: dimBody, pieces: drawn, layers: new Set(), anonymous: true });
        dimOf.set(dimId, { block: dimName, layout, layerName: byClass ? classLayer(dim.className) : "0" });
        for (const kid of kids) inDim.add(kid.id);
      }
    }
    for (const o of objs) {
      if (o.parentId !== null && nested.has(o.parentId)) continue; // drawn by its nested block
      const n = nested.get(o.id);
      if (n) {
        body.pen = null;
        insert(body, n.block.name, "0", n.at);
        pieces += n.block.pieces;
        for (const l of n.block.layers) layers.add(l);
        continue;
      }
      const shape = o.shape;
      const dim = dimOf.get(o.id);
      if (dim) {
        // the dimension's own drawables, if it has any, count as pieces as they do when drawn flat
        if (shape) pieces++;
        body.pen = null;
        dimensionEntity(body, dim.layerName, dim.block, dim.layout);
        if (byClass) layers.add(dim.layerName);
        continue;
      }
      if (inDim.has(o.id)) {
        // drawn by its dimension's block; it counts as a piece, as a flat one does
        if (shape) pieces++;
        continue;
      }
      if (!shape) continue;
      pieces++;
      if (shape.kind === "image") continue; // a picture is left out, as it is on a layer
      const layerName = byClass ? classLayer(o.className) : "0";
      if (drawObject(body, o, shape, layerName, scale) && byClass) layers.add(layerName);
    }
    if (pieces !== doc.symbolShapeCount(symbol)) return null;
    for (const d of dimBlocks) blocks.push(d);
    const block: BlockDef = { name, record, body, pieces, layers };
    blocks.push(block);
    blockCache.set(key, block);
    return block;
  };

  for (const layer of layers) {
    const dxfLayer = dxfNames.get(layer.id) ?? "0";
    const scale = layer.kind === "design" ? layer.scale : 1;
    const objs = doc.objects(layer.id);
    // a sheet layer of a file after R12 is a layout: its objects go in its paper space block, and model space holds the rest
    const sheet = ctx && layer.kind === "sheet" ? newSheet(layer, ctx) : null;
    // R12 has no layouts, so a sheet's viewports (through which its design shows) are not written; say so
    if (!ctx && layer.kind === "sheet") for (let i = doc.viewports(layer.id).length; i > 0; i--) note("sheet viewport left out (R12 has no layouts; AutoCAD 2000 or later keeps it)");
    const target = sheet ? sheet.body : entities;
    const inModel = sheet === null;
    // the symbol instances on this layer that go out as INSERTs: on a design layer, and on a sheet in a file after R12
    // (a sheet's drawing is seen through its viewports, but its title block and notes are symbols too)
    const inserts = new Map<string, { block: BlockDef; at: InsertAt }>();
    if (blockMode && (layer.kind === "design" || sheet !== null)) {
      for (const obj of objs) {
        if (obj.kind !== "symbol" || obj.shape || obj.symbol === undefined) continue;
        const own = doc.instancePlacement(obj.id);
        const at = own ? insertOf(own, obj.insertion) : null;
        const block = at ? blockOf(obj.symbol, scale, 0) : null;
        if (at && block) inserts.set(obj.id, { block, at });
      }
    }
    // the dimensions of a design layer that go out as DIMENSIONs, and the objects each one is drawn with (its children,
    // groups included): those are written in the dimension's anonymous block, not on the layer
    const dims = new Map<string, { block: string; layout: AnyDimensionLayout; layerName: string }>();
    const within = new Map<string, string>();
    if (dimSource && layer.kind === "design") {
      const byId = new Map(objs.map((o): [string, ObjectInfo] => [o.id, o]));
      const facts = new Map<string, WrittenDimensionFacts>();
      for (const o of objs) {
        if (o.type !== DIMENSION_TYPE || (o.parentId !== null && inserts.has(o.parentId))) continue;
        const f = dimSource.dimensionOf(o.id);
        if (f) facts.set(o.id, f);
      }
      const kidsOf = new Map<string, ObjectInfo[]>();
      for (const o of objs) {
        let up = o.parentId;
        for (let depth = 0; up !== null && depth < MAX_ANCESTORS; depth++) {
          if (facts.has(up)) {
            within.set(o.id, up);
            const kids = kidsOf.get(up);
            if (kids) kids.push(o);
            else kidsOf.set(up, [o]);
            break;
          }
          up = byId.get(up)?.parentId ?? null;
        }
      }
      for (const [dimId, f] of facts) {
        const dim = byId.get(dimId);
        if (!dim) continue;
        const kids = kidsOf.get(dimId) ?? [];
        const text = kids.find((o) => o.shape?.kind === "text");
        const textBox = text?.shape ? shapeBounds(text.shape) : null;
        const layout = anyDimensionLayout(f, textBox ? { x: (textBox.x0 + textBox.x1) / 2, y: (textBox.y0 + textBox.y1) / 2 } : null);
        const record = ctx ? ctx.handles.next() : "";
        const body = new Writer(ctx ? { ...ctx, owner: record } : null, false, r12);
        let pieces = 0;
        for (const kid of kids) {
          const shape = kid.shape;
          if (!shape || shape.kind === "image") continue;
          const kidLayer = byClass ? classLayer(kid.className) : dxfLayer;
          if (!drawObject(body, kid, shape, kidLayer, scale)) continue;
          pieces++;
          drawnOn.add(kidLayer);
        }
        // a dimension with nothing to draw in its block is left out, as its drawables were before
        if (pieces === 0) continue;
        const name = `*D${++dimCount}`;
        blocks.push({ name, record, body, pieces, layers: new Set(), anonymous: true });
        dims.set(dimId, { block: name, layout, layerName: byClass ? classLayer(dim.className) : dxfLayer });
      }
    }

    for (const obj of objs) {
      const placed = inserts.get(obj.id);
      if (placed) {
        // a file by class puts its entities on their own class layers, so the INSERT goes on layer 0 (a 0 entity takes the INSERT's layer)
        target.pen = null;
        insert(target, placed.block.name, byClass ? "0" : dxfLayer, placed.at);
        if (byClass) for (const l of placed.block.layers) drawnOn.add(l);
        else drawnOn.add(dxfLayer);
        continue;
      }
      const dim = dims.get(obj.id);
      if (dim) {
        target.pen = null;
        dimensionEntity(target, dim.layerName, dim.block, dim.layout);
        drawnOn.add(dim.layerName);
        continue;
      }
      if (within.has(obj.id)) {
        // drawn by its DIMENSION's block: only its bounds count towards the drawing's extent
        const b = obj.shape && shapeBounds(obj.shape);
        if (b && inModel) boxes.push(b);
        continue;
      }
      const shape = obj.shape;
      if (obj.parentId !== null && inserts.has(obj.parentId)) {
        // drawn by its INSERT: only its bounds count towards the drawing's extent
        const b = shape && shapeBounds(shape);
        if (b && inModel) boxes.push(b);
        continue;
      }
      if (!shape) continue;
      if (shape.kind === "image") {
        note("picture left out (IMAGE needs its picture file beside the DXF)");
        continue;
      }
      const layerName = byClass ? classLayer(obj.className) : dxfLayer;
      if (!drawObject(target, obj, shape, layerName, scale)) continue;
      drawnOn.add(layerName);
      const b = shapeBounds(shape);
      if (b && inModel) boxes.push(b);
    }
    // a sheet's plan viewports go on its paper, after the objects
    if (sheet) addViewports(sheet, layer);
  }
  // the 3D pieces of the objects: a MESH from 2010 and a polyface mesh before, each in its own colour, on the 3D layer
  // beside the object's plan layer. A symbol with 3D parts is a block of its own, the definition's 3D once (block3d), and
  // each placement an INSERT of it on that 3D layer, as a 2D symbol's INSERT is on its plan layer (by class: on 0, its
  // pieces on their class layers); a placement whose matrix is skewed is written flat, counted.
  const blocks3d = new Map<number, string>();
  // the block of a symbol's 3D (an index into model.symbols), made the first time it is placed; nested placements are
  // symbols before it, so a block is only ever made from blocks already made
  const block3d = (k: number): string => {
    const known = blocks3d.get(k);
    if (known !== undefined) return known;
    const sym = model.symbols?.[k];
    if (!sym) throw new Error(`no 3D symbol ${k}`);
    const name = symbolName(`${sym.name}-3D`, blockNames, ctx);
    blocks3d.set(k, name);
    const record = ctx ? ctx.handles.next() : "";
    const body = new Writer(ctx ? { ...ctx, owner: record } : null, false, r12);
    let pieces = 0;
    for (const obj of sym.objects) {
      const at = obj.instance ? insertOf3d(obj.instance.matrix) : null;
      if (obj.instance && at) {
        body.pen = null;
        insert3(body, block3d(obj.instance.symbol), "0", at);
        pieces++;
        continue;
      }
      if (obj.instance) note("3D symbol placed flat inside a 3D block (skewed)");
      for (const leaf of leavesOf(model, [obj], IDENTITY_PLACEMENT)) {
        const layer = byClass ? layer3d(classLayer(leaf.className), classLayers.get(leaf.className)?.hidden ?? false) : "0";
        mesh3d(body, leaf, layer);
        pieces++;
      }
    }
    blocks.push({ name, record, body, pieces, layers: new Set() });
    return name;
  };
  for (const ml of model.layers) {
    for (const obj of ml.objects) {
      const plan = byClass ? classLayer(obj.className) : dxfNames.get(ml.id) ?? "0";
      const planRecord = layers.find((l) => l.id === ml.id);
      const planHidden = byClass ? classLayers.get(obj.className)?.hidden : planRecord !== undefined && frozenIn(planRecord);
      if (obj.instance) {
        const at = insertOf3d(obj.instance.matrix);
        if (at) {
          // the bounds of the placed pieces count towards the drawing's extent, as the flat pieces do
          for (const leaf of leavesOf(model, [obj], IDENTITY_PLACEMENT)) {
            const b = xyBoundsOf(leaf.triangles);
            if (b) boxes.push(b);
          }
          insert3(entities, block3d(obj.instance.symbol), byClass ? "0" : layer3d(plan, planHidden ?? false), at);
          continue;
        }
        note("3D symbol placed flat (skewed)");
      }
      // the pieces written flat: a symbol's skewed placement (each piece on its own class's or the object's layer)
      for (const leaf of leavesOf(model, [obj], IDENTITY_PLACEMENT)) {
        const leafPlan = byClass ? classLayer(leaf.className) : plan;
        const leafHidden = byClass ? classLayers.get(leaf.className)?.hidden : planHidden;
        mesh3d(entities, leaf, layer3d(leafPlan, leafHidden ?? false));
        const b = xyBoundsOf(leaf.triangles);
        if (b) boxes.push(b);
      }
    }
  }
  entities.pen = null;
  const ext = unionBounds(boxes) ?? { x0: 0, y0: 0, x1: 1, y1: 1 };

  // the file's current layer: the drawing's active design layer when it is written and not frozen, else layer 0
  // (a class-named file has no layer per design layer to make current)
  const active = layers.find((l) => l.active && l.kind === "design");
  const currentLayer = !byClass && active && !frozenIn(active) ? dxfNames.get(active.id) ?? "0" : "0";
  const tableLayers: { name: string; hidden: boolean; ink?: Ink }[] = [
    ...(byClass ? [...classLayers.values()] : layers.map((layer) => ({ name: dxfNames.get(layer.id) ?? "0", hidden: frozenIn(layer) }))),
    ...layers3d.values(),
  ];
  if (ctx) return modernFile(ctx, entities, ltypes, tableLayers, ext, blocks, paperBlocks, layerHandleOf, currentLayer);

  const header = new Writer(null, false, r12)
    .pair(0, "SECTION").pair(2, "HEADER")
    .pair(9, "$ACADVER").pair(1, "AC1009")
    .pair(9, "$INSBASE").pair(10, "0").pair(20, "0").pair(30, "0")
    .pair(9, "$EXTMIN").pair(10, num(ext.x0)).pair(20, num(ext.y0)).pair(30, "0")
    .pair(9, "$EXTMAX").pair(10, num(ext.x1)).pair(20, num(ext.y1)).pair(30, "0")
    .pair(9, "$MEASUREMENT").pair(70, "1")
    .pair(9, "$INSUNITS").pair(70, "4")
    .pair(9, "$CLAYER").pair(8, currentLayer)
    .pair(9, "$TEXTSTYLE").pair(7, "STANDARD")
    .pair(9, "$LTSCALE").pair(40, "1")
    .pair(0, "ENDSEC");

  const tables = new Writer(null, false, r12).pair(0, "SECTION").pair(2, "TABLES");
  ltypes.write(tables);
  tables
    .pair(0, "TABLE").pair(2, "LAYER").pair(70, String(tableLayers.length + 1))
    .pair(0, "LAYER").pair(2, "0").pair(70, "0").pair(62, "7").pair(6, "CONTINUOUS");
  for (const layer of tableLayers) {
    const entry = tables
      .pair(0, "LAYER")
      .pair(2, layer.name)
      .pair(70, layer.hidden ? "1" : "0"); // frozen
    layerInk(entry, layer.ink).pair(6, "CONTINUOUS");
  }
  tables
    .pair(0, "ENDTAB")
    .pair(0, "TABLE").pair(2, "STYLE").pair(70, "1")
    .pair(0, "STYLE").pair(2, "STANDARD").pair(70, "0").pair(40, "0").pair(41, "1")
    .pair(50, "0").pair(71, "0").pair(42, "0.2").pair(3, "txt")
    .pair(0, "ENDTAB")
    .pair(0, "ENDSEC");

  const blockSection = new Writer(null, false, r12).pair(0, "SECTION").pair(2, "BLOCKS");
  for (const b of blocks) writeBlock(blockSection, b, null);
  blockSection.pair(0, "ENDSEC");

  return [
    ...header.parts(),
    ...tables.parts(),
    ...blockSection.parts(),
    ...new Writer(null, false, r12).pair(0, "SECTION").pair(2, "ENTITIES").parts(),
    ...entities.parts(),
    ...new Writer(null, false, r12).pair(0, "ENDSEC").pair(0, "EOF").parts(),
  ];
}

/** A symbol definition written as a BLOCK: its name, its record (from R2000 on), its entities and what they are on. */
interface BlockDef {
  name: string;
  record: string;
  body: Writer;
  /** the drawables the definition has, counted as symbolShapes counts them (a nested block's included) */
  pieces: number;
  /** by class: the DXF layers its entities are on (0 included); by layer: none, its entities are on the INSERT's layer */
  layers: Set<string>;
  /** a dimension's own block (*D1, *D2 ...), which AutoCAD flags as anonymous; a symbol's block is not */
  anonymous?: boolean;
  /** a layout's paper space block: the layout it is, whose LAYOUT object names this block record */
  layout?: LayoutDef;
}

/** A layout (a sheet layer) as its LAYOUT object gives it: its handle, name, tab order and paper in millimetres. */
interface LayoutDef {
  handle: string;
  name: string;
  tab: number;
  width: number;
  height: number;
}

/** How deep symbols may nest as blocks, as symbolShapes goes. */
const MAX_NESTED = 8;
/** How many parents up a dimension's drawables are looked for under it (a group inside a group, at most). */
const MAX_ANCESTORS = 16;

/** An INSERT of a block on a layer: the layer's name, the block's name and where it sits. */
export function insert(w: Writer, name: string, layer: string, at: InsertAt): void {
  start(w, "INSERT", layer, null, "AcDbBlockReference")
    .pair(2, name).pair(10, preciseNum(at.x)).pair(20, preciseNum(at.y)).pair(30, "0")
    .pair(41, preciseNum(at.sx)).pair(42, preciseNum(at.sy)).pair(43, "1").pair(50, preciseNum(at.rot));
}

/**
 * A 3D INSERT of a block: its insertion point in its object coordinate system (group 10 is in the extrusion's system, so
 * the point is the world point taken into it), its three scales, its turn about the extrusion and the extrusion (210 to
 * 230). The 2D INSERT leaves the extrusion out, which is the z axis.
 */
export function insert3(w: Writer, name: string, layer: string, at: Insert3D): void {
  w.pen = null;
  start(w, "INSERT", layer, null, "AcDbBlockReference")
    .pair(2, name).pair(10, preciseNum(at.at.x)).pair(20, preciseNum(at.at.y)).pair(30, preciseNum(at.at.z))
    .pair(41, preciseNum(at.sx)).pair(42, preciseNum(at.sy)).pair(43, preciseNum(at.sz)).pair(50, preciseNum(at.rot))
    .pair(210, preciseNum(at.ext.x)).pair(220, preciseNum(at.ext.y)).pair(230, preciseNum(at.ext.z));
}

/** A 3D piece of a leaf as a MESH or polyface mesh on a layer, in its colour and opacity. */
export function mesh3d(w: Writer, leaf: Leaf, layer: string): void {
  w.pen = { rgb: rgbOf(leaf.color), mils: null, opacity: leaf.opacity * 100 };
  meshEntity(w, polyMeshOf(leaf.triangles), layer);
  w.pen = null;
}

/** The fields a VIEWPORT entity on a layout's paper is written from. */
export interface ViewportSpec {
  /** 1 for the paper's own viewport, then 2, 3 ... for the sheet's plan viewports */
  id: number;
  /** its centre and size on the sheet, in millimetres from the sheet's centre */
  centre: Pt;
  width: number;
  height: number;
  /** the model point it looks at, in millimetres, on the view's own axes: turned by the twist (the view centre, with the target at 0, 0) */
  at: Pt;
  /** how far the drawing is turned on the sheet, in degrees anticlockwise */
  twist: number;
  /** the model millimetres across its height: its box's height times its drawing scale */
  viewHeight: number;
  /** the handles of the layer records it hides (frozen in it) */
  frozen: string[];
  /** the handle of its clip outline on the paper (340), when it is cropped to a shape that isn't its box */
  clip?: string;
}

/**
 * A VIEWPORT entity on a layout's paper. It looks from above (direction 0, 0, 1), so a plan viewport is a plan: its view
 * height sets the scale, its twist (51) turns the drawing, and its centre (12, 22) is the model point it looks at.
 */
export function viewportEntity(w: Writer, v: ViewportSpec): void {
  w.pen = null; // a viewport has no pen of its own: it must not take the colour and weight of the object before it
  start(w, "VIEWPORT", "0", null, "AcDbViewport");
  w.pair(10, num(v.centre.x)).pair(20, num(v.centre.y)).pair(30, "0")
    .pair(40, num(v.width)).pair(41, num(v.height))
    .pair(68, "1").pair(69, String(v.id))
    .pair(12, num(v.at.x)).pair(22, num(v.at.y))
    .pair(16, "0").pair(26, "0").pair(36, "1")
    .pair(17, "0").pair(27, "0").pair(37, "0")
    .pair(42, "0").pair(43, "0").pair(44, "0")
    .pair(45, num(v.viewHeight)).pair(50, "0").pair(51, num(v.twist));
  for (const h of v.frozen) w.pair(331, h);
  // a clipped viewport: its outline is the entity 340 names, and 90 has the non-rectangular clip flag (0x10000)
  if (v.clip) w.pair(90, "65536").pair(340, v.clip);
}

/**
 * A LAYOUT object: its plot settings (the paper in millimetres, not turned, no margins), then its layout part, its name,
 * tab order, the limits (the sheet's edges, from minus half its size to half, so the paper's 0, 0 is the sheet's centre)
 * and the paper space block that holds its entities (330).
 */
function layoutObject(w: Writer, l: LayoutDef, owner: string, block: string): void {
  const edge = { x: l.width / 2, y: l.height / 2 };
  w.pair(0, "LAYOUT").pair(5, l.handle).pair(330, owner)
    .pair(100, "AcDbPlotSettings").pair(1, "").pair(2, "none_device").pair(4, "").pair(6, "")
    .pair(40, "0").pair(41, "0").pair(42, "0").pair(43, "0")
    .pair(44, num(l.width)).pair(45, num(l.height))
    .pair(46, "0").pair(47, "0").pair(48, "0").pair(49, "0")
    .pair(140, "0").pair(141, "0").pair(142, "1").pair(143, "1")
    .pair(70, "0").pair(72, "1").pair(73, "0").pair(74, "5")
    .pair(7, "").pair(75, "16").pair(147, "1").pair(148, "0").pair(149, "0")
    .pair(100, "AcDbLayout").pair(1, l.name).pair(70, "1").pair(71, String(l.tab))
    .pair(10, num(-edge.x)).pair(20, num(-edge.y)).pair(11, num(edge.x)).pair(21, num(edge.y))
    .pair(12, "0").pair(22, "0").pair(32, "0")
    .pair(14, "0").pair(24, "0").pair(34, "0").pair(15, "0").pair(25, "0").pair(35, "0")
    .pair(146, "0").pair(13, "0").pair(23, "0").pair(33, "0")
    .pair(16, "1").pair(26, "0").pair(36, "0").pair(17, "0").pair(27, "1").pair(37, "0")
    .pair(76, "0").pair(330, block);
}

/** A dimension's DIMENSION entity on a layer, naming its anonymous block: the entity's own groups, then dimensionPairs. */
export function dimensionEntity(w: Writer, layer: string, block: string, layout: AnyDimensionLayout): void {
  start(w, "DIMENSION", layer, null);
  for (const [code, value] of dimensionPairs(layout, block, w.ctx !== null)) w.pair(code, value);
}

/**
 * A BLOCK and its ENDBLK around its entities. R12 has no handles; from 2000 on the BLOCK and ENDBLK have handles and
 * the block record as their owner (330), as the file's own entities do.
 */
function writeBlock(w: Writer, b: BlockDef, ctx: Ctx | null): void {
  const flag = b.anonymous ? "1" : "0";
  if (ctx) {
    w.pair(0, "BLOCK").pair(5, ctx.handles.next()).pair(330, b.record).pair(100, "AcDbEntity").pair(8, "0")
      .pair(100, "AcDbBlockBegin").pair(2, b.name).pair(70, flag).pair(10, "0").pair(20, "0").pair(30, "0").pair(3, b.name);
    w.append(b.body);
    w.pair(0, "ENDBLK").pair(5, ctx.handles.next()).pair(330, b.record).pair(100, "AcDbEntity").pair(8, "0")
      .pair(100, "AcDbBlockEnd");
    return;
  }
  w.pair(0, "BLOCK").pair(8, "0").pair(2, b.name).pair(70, flag).pair(10, "0").pair(20, "0").pair(30, "0").pair(3, b.name);
  w.append(b.body);
  w.pair(0, "ENDBLK").pair(8, "0");
}

/** The state a file of a version after R12 needs, or null for R12. */
function modernCtx(version: DxfVersion, clearLayers: boolean): Ctx | null {
  if (version === "r12") return null;
  const handles = new Handles();
  // the first handle is the *Model_Space block record, which owns every entity
  return { version, handles, owner: handles.next(), clearLayers };
}

/** A symbol-table name: R12's rule, or the version's rule for a file after R12. */
export function symbolName(raw: string, taken: Set<string>, ctx: Ctx | null): string {
  return ctx ? modernName(raw, taken, ctx.version) : uniqueName(raw, taken);
}

/**
 * A file of a version after R12: the header with $HANDSEED, an empty CLASSES section, the symbol tables,
 * the two paper and model blocks, the entities and the root OBJECTS dictionary. Its handles are numbered
 * as they are used, so $HANDSEED is taken last.
 */
function modernFile(
  ctx: Ctx,
  entities: Writer,
  ltypes: LineTypes,
  tableLayers: { name: string; hidden: boolean; ink?: Ink }[],
  ext: BBox,
  blockDefs: BlockDef[],
  sheetBlocks: BlockDef[],
  layerHandle: (name: string) => string,
  currentLayer: string,
): string[] {
  const { handles, owner: modelRecord } = ctx;
  const modelLayout = handles.next();
  // the paper space blocks: one per sheet (layout), or one empty *Paper_Space when there are no sheets, as a file has one
  const paperBlocks: BlockDef[] = sheetBlocks.length
    ? sheetBlocks
    : [{ name: "*Paper_Space", record: handles.next(), body: new Writer(ctx, true), pieces: 0, layers: new Set() }];
  const tables = new Writer(ctx).pair(0, "SECTION").pair(2, "TABLES");

  const vport = handles.next();
  openTable(tables, "VPORT", vport, 1);
  tableEntry(tables, "VPORT", handles.next(), vport, "AcDbViewportTableRecord", "*Active")
    .pair(70, "0").pair(10, "0").pair(20, "0").pair(11, "1").pair(21, "1")
    .pair(12, "0").pair(22, "0").pair(13, "0").pair(23, "0").pair(14, "0.5").pair(24, "0.5")
    .pair(15, "1").pair(25, "1").pair(16, "0").pair(26, "0").pair(36, "1")
    .pair(17, "0").pair(27, "0").pair(37, "0").pair(40, "100").pair(41, "1")
    .pair(42, "50").pair(43, "0").pair(44, "0").pair(50, "0").pair(51, "0")
    .pair(71, "0").pair(72, "100").pair(73, "1").pair(74, "3").pair(75, "1")
    .pair(76, "0").pair(77, "0").pair(78, "0");
  endTable(tables);

  const ltypeTable = handles.next();
  const defs = ltypes.definitions();
  openTable(tables, "LTYPE", ltypeTable, defs.length + 3);
  ltypeEntry(tables, handles.next(), ltypeTable, "ByBlock", "", []);
  ltypeEntry(tables, handles.next(), ltypeTable, "ByLayer", "", []);
  ltypeEntry(tables, handles.next(), ltypeTable, "Continuous", "Solid line", []);
  for (const d of defs) ltypeEntry(tables, handles.next(), ltypeTable, d.name, tables.str(d.label), d.dashes);
  endTable(tables);

  const layerTable = handles.next();
  openTable(tables, "LAYER", layerTable, tableLayers.length + 1);
  tableEntry(tables, "LAYER", layerHandle("0"), layerTable, "AcDbLayerTableRecord", "0")
    .pair(70, "0").pair(62, "7").pair(6, "CONTINUOUS");
  for (const layer of tableLayers) {
    const entry = tableEntry(tables, "LAYER", layerHandle(layer.name), layerTable, "AcDbLayerTableRecord", layer.name)
      .pair(70, layer.hidden ? "1" : "0"); // frozen
    layerInk(entry, layer.ink).pair(6, "CONTINUOUS");
    layerTransparency(entry, layer.ink?.opacity);
  }
  endTable(tables);

  const styleTable = handles.next();
  openTable(tables, "STYLE", styleTable, 1);
  tableEntry(tables, "STYLE", handles.next(), styleTable, "AcDbTextStyleTableRecord", "Standard")
    .pair(70, "0").pair(40, "0").pair(41, "1").pair(50, "0").pair(71, "0").pair(42, "0.2").pair(3, "txt");
  endTable(tables);

  const viewTable = handles.next();
  openTable(tables, "VIEW", viewTable, 0);
  endTable(tables);

  const ucsTable = handles.next();
  openTable(tables, "UCS", ucsTable, 0);
  endTable(tables);

  // the applications the file names: ACAD, and AcCmTransparency when a layer is see-through (from 2004 on)
  const appNames = ["ACAD", ...(Number(ctx.version) >= 2004 && tableLayers.some((l) => seeThrough(l.ink?.opacity)) ? ["AcCmTransparency"] : [])];
  const appTable = handles.next();
  openTable(tables, "APPID", appTable, appNames.length);
  for (const app of appNames) tableEntry(tables, "APPID", handles.next(), appTable, "AcDbRegAppTableRecord", app).pair(70, "0");
  endTable(tables);

  const dimTable = handles.next();
  openTable(tables, "DIMSTYLE", dimTable, 1, "AcDbDimStyleTable");
  // a dimension style's handle is group 105, not 5
  tables.pair(0, "DIMSTYLE").pair(105, handles.next()).pair(330, dimTable)
    .pair(100, "AcDbSymbolTableRecord").pair(100, "AcDbDimStyleTableRecord")
    .pair(2, "Standard").pair(70, "0");
  endTable(tables);

  const blockTable = handles.next();
  openTable(tables, "BLOCK_RECORD", blockTable, 1 + paperBlocks.length + blockDefs.length);
  tableEntry(tables, "BLOCK_RECORD", modelRecord, blockTable, "AcDbBlockTableRecord", "*Model_Space").pair(70, "0").pair(340, modelLayout);
  for (const p of paperBlocks) {
    const entry = tableEntry(tables, "BLOCK_RECORD", p.record, blockTable, "AcDbBlockTableRecord", p.name).pair(70, "0");
    if (p.layout) entry.pair(340, p.layout.handle);
  }
  for (const b of blockDefs) tableEntry(tables, "BLOCK_RECORD", b.record, blockTable, "AcDbBlockTableRecord", b.name).pair(70, b.anonymous ? "1" : "0");
  endTable(tables);
  tables.pair(0, "ENDSEC");

  const blocks = new Writer(ctx).pair(0, "SECTION").pair(2, "BLOCKS");
  blocks.pair(0, "BLOCK").pair(5, handles.next()).pair(330, modelRecord).pair(100, "AcDbEntity").pair(8, "0")
    .pair(100, "AcDbBlockBegin").pair(2, "*Model_Space").pair(70, "0");
  blocks.pair(0, "ENDBLK").pair(5, handles.next()).pair(330, modelRecord).pair(100, "AcDbEntity").pair(8, "0")
    .pair(100, "AcDbBlockEnd");
  // the first layout's paper entities go in the ENTITIES section, flagged paper space (67) and owned by *Paper_Space's
  // record, with its BLOCK left empty, as AutoCAD writes the active layout; the other layouts' entities are in their blocks
  const activePaper = paperBlocks[0].layout ? paperBlocks[0].body : null;
  paperBlocks.forEach((p, i) => writeBlock(blocks, i === 0 && activePaper ? { ...p, body: new Writer(ctx, true) } : p, ctx));
  for (const b of blockDefs) writeBlock(blocks, b, ctx);
  blocks.pair(0, "ENDSEC");

  // the layouts: Model first, then each sheet in tab order, each with its LAYOUT object in the ACAD_LAYOUT dictionary
  const rootDict = handles.next();
  const groupDict = handles.next();
  const layoutDict = handles.next();
  const layouts: { layout: LayoutDef; block: string }[] = [
    { layout: { handle: modelLayout, name: "Model", tab: 0, width: 0, height: 0 }, block: modelRecord },
    ...paperBlocks.flatMap((p) => (p.layout ? [{ layout: p.layout, block: p.record }] : [])),
  ];
  const objects = new Writer(ctx).pair(0, "SECTION").pair(2, "OBJECTS")
    .pair(0, "DICTIONARY").pair(5, rootDict).pair(330, "0").pair(100, "AcDbDictionary")
    .pair(3, "ACAD_GROUP").pair(350, groupDict)
    .pair(3, "ACAD_LAYOUT").pair(350, layoutDict)
    .pair(0, "DICTIONARY").pair(5, groupDict).pair(330, rootDict).pair(100, "AcDbDictionary")
    .pair(0, "DICTIONARY").pair(5, layoutDict).pair(330, rootDict).pair(100, "AcDbDictionary");
  for (const { layout } of layouts) objects.pair(3, layout.name).pair(350, layout.handle);
  for (const { layout, block } of layouts) layoutObject(objects, layout, layoutDict, block);
  objects.pair(0, "ENDSEC");

  // $HANDSEED comes last: every handle is taken by now
  const header = new Writer(ctx)
    .pair(0, "SECTION").pair(2, "HEADER")
    .pair(9, "$ACADVER").pair(1, MARKERS[ctx.version])
    .pair(9, "$HANDSEED").pair(5, handles.seed())
    .pair(9, "$INSBASE").pair(10, "0").pair(20, "0").pair(30, "0")
    .pair(9, "$EXTMIN").pair(10, num(ext.x0)).pair(20, num(ext.y0)).pair(30, "0")
    .pair(9, "$EXTMAX").pair(10, num(ext.x1)).pair(20, num(ext.y1)).pair(30, "0")
    .pair(9, "$DWGCODEPAGE").pair(3, "ANSI_1252")
    .pair(9, "$MEASUREMENT").pair(70, "1")
    .pair(9, "$INSUNITS").pair(70, "4")
    .pair(9, "$CLAYER").pair(8, currentLayer)
    .pair(9, "$TEXTSTYLE").pair(7, "Standard")
    .pair(9, "$DIMSTYLE").pair(2, "Standard")
    .pair(9, "$LTSCALE").pair(40, "1")
    .pair(0, "ENDSEC");

  return [
    ...header.parts(),
    ...new Writer(ctx).pair(0, "SECTION").pair(2, "CLASSES").pair(0, "ENDSEC").parts(),
    ...tables.parts(),
    ...blocks.parts(),
    ...new Writer(ctx).pair(0, "SECTION").pair(2, "ENTITIES").parts(),
    ...entities.parts(),
    ...(activePaper ? activePaper.parts() : []),
    ...new Writer(ctx).pair(0, "ENDSEC").parts(),
    ...objects.parts(),
    ...new Writer().pair(0, "EOF").parts(),
  ];
}

/**
 * A layer's colour and weight: colour 7 when it has none. A file after R12 also has the exact colour (420)
 * and the weight (370) when the pen has one.
 */
export function layerInk(w: Writer, ink?: Ink): Writer {
  return ink ? inkPairs(w, ink) : w.pair(62, "7");
}

/**
 * An entity's or layer's colour and weight. 62 is the nearest AutoCAD index colour in every version;
 * from 2000 on 420 gives the exact colour and 370 the weight, in hundredths of a millimetre.
 */
export function inkPairs(w: Writer, ink: Ink): Writer {
  w.pair(62, String(aciOf(ink.rgb)));
  if (w.ctx) {
    w.pair(420, String(ink.rgb));
    if (ink.mils !== null) w.pair(370, String(weightOf(ink.mils)));
  }
  return w;
}

/** The least alpha a transparency is written with: AutoCAD's most is 90%. */
const LEAST_ALPHA = 25;

/**
 * An entity's transparency (440, from 2004 on: 0x02000000 with the alpha in its low byte, cut to a whole number as AutoCAD
 * does), when it is not opaque. In a file with a see-through layer an opaque one is written too (255), or it would take its
 * layer's. A layer's is extended data, so layerInk leaves its pen's out.
 */
function transparencyPair(w: Writer, opacity: number | undefined): void {
  if (!w.ctx || Number(w.ctx.version) < 2004) return;
  if (opacity !== undefined && opacity < 100) w.pair(440, String(0x02000000 + Math.max(LEAST_ALPHA, Math.floor((255 * opacity) / 100))));
  else if (w.ctx.clearLayers) w.pair(440, String(0x020000ff));
}

/** Whether a layer is see-through: its opacity under 100 (none is opaque). */
function seeThrough(opacity: number | undefined): boolean {
  return opacity !== undefined && opacity < 100;
}

/**
 * A layer's transparency from 2004 on, as AutoCAD writes it: the layer's AcCmTransparency extended data, 1071 with the
 * alpha the way an object's 440 has it. The application is named in the APPID table (see modernFile). Opaque layers get none.
 */
function layerTransparency(w: Writer, opacity: number | undefined): void {
  if (!seeThrough(opacity) || !w.ctx || Number(w.ctx.version) < 2004) return;
  w.pair(1001, "AcCmTransparency").pair(1071, String(0x02000000 + Math.max(LEAST_ALPHA, Math.floor((255 * (opacity ?? 100)) / 100))));
}

/** A line weight in mils as DXF's weight (370): the nearest weight DXF has, in hundredths of a millimetre. */
export function weightOf(mils: number): number {
  const want = mils * MILS_TO_HUNDREDTHS;
  return LINE_WEIGHTS.reduce((best, w) => (Math.abs(w - want) < Math.abs(best - want) ? w : best));
}

const aciCache = new Map<number, number>();

/**
 * The AutoCAD index colour nearest a colour. Index 7 is the colour of paper, black or white by the
 * background, so black and white both take 7 and no other index is picked for them.
 */
export function aciOf(rgb: number): number {
  if (rgb === 0 || rgb === 0xffffff) return 7;
  const hit = aciCache.get(rgb);
  if (hit !== undefined) return hit;
  const r = (rgb >> 16) & 0xff;
  const g = (rgb >> 8) & 0xff;
  const b = rgb & 0xff;
  let best = 1;
  let bestDistance = Infinity;
  for (let i = 1; i <= 255; i++) {
    if (i === 7) continue;
    const c = aciColor(i);
    const d = (((c >> 16) & 0xff) - r) ** 2 + (((c >> 8) & 0xff) - g) ** 2 + ((c & 0xff) - b) ** 2;
    if (d < bestDistance) {
      best = i;
      bestDistance = d;
    }
  }
  aciCache.set(rgb, best);
  return best;
}

/** Opens a symbol table with its own handle; a dimension style table adds its subclass marker. */
function openTable(w: Writer, name: string, handle: string, count: number, extraSub?: string): void {
  w.pair(0, "TABLE").pair(2, name).pair(5, handle).pair(330, "0")
    .pair(100, "AcDbSymbolTable").pair(70, String(count));
  if (extraSub) w.pair(100, extraSub);
}

/** Starts a record of a symbol table: its type, handle, owning table and name. */
function tableEntry(w: Writer, type: string, handle: string, owner: string, sub: string, name: string): Writer {
  return w.pair(0, type).pair(5, handle).pair(330, owner)
    .pair(100, "AcDbSymbolTableRecord").pair(100, sub).pair(2, name);
}

function endTable(w: Writer): void {
  w.pair(0, "ENDTAB");
}

/** A linetype record: its name, description, total length and dashes (positive) and gaps (negative). */
function ltypeEntry(w: Writer, handle: string, owner: string, name: string, desc: string, dashes: number[]): void {
  const total = dashes.reduce((a, b) => a + b, 0);
  tableEntry(w, "LTYPE", handle, owner, "AcDbLinetypeTableRecord", name)
    .pair(70, "0").pair(3, desc).pair(72, "65").pair(73, String(dashes.length)).pair(40, num(total));
  dashes.forEach((v, i) => w.pair(49, num(i % 2 === 0 ? v : -v)).pair(74, "0"));
}

/** The text of a Writer's piece, about this long (the pairs are added whole, so a piece runs over by one pair). */
const PIECE_CHARS = 1 << 20;

/** Accumulates DXF group code / value pairs. A file after R12 is given its context. */
export class Writer {
  /** the file's text in pieces of about PIECE_CHARS, in order (a file is never an array of its pairs, nor one long string) */
  private readonly pieces: string[] = [];
  /** the pairs since the last piece, each one's text, and their length */
  private buf: string[] = [];
  private chars = 0;

  /** the pen of the object being written, set before each object is emitted; null when it has none */
  pen: Ink | null = null;

  /** `paper` marks what it writes as paper space (group 67), for the entities of a layout's paper block. `r12` is set
   * for an R12 file, which has no context: its text is escaped as the file stores it (str). */
  constructor(readonly ctx: Ctx | null = null, readonly paper = false, readonly r12 = false) {}

  pair(code: number, value: string): this {
    const text = code + "\n" + value + "\n";
    this.buf.push(text);
    this.chars += text.length;
    if (this.chars >= PIECE_CHARS) this.seal();
    return this;
  }

  /** Adds another writer's pairs after these, as they are (its handles and owners are already its own). */
  append(other: Writer): this {
    this.seal();
    other.seal();
    // its pieces as they are: no spread of its lines, which overflows the call stack, and no array of its pairs, which for a
    // big drawing's file is past the longest array a JS engine makes (the 2007 DXF of a private sample: "Invalid array length")
    for (const piece of other.pieces) this.pieces.push(piece);
    return this;
  }

  /** The pairs so far, joined, go into `pieces`. */
  private seal(): void {
    if (this.buf.length === 0) return;
    this.pieces.push(this.buf.join(""));
    this.buf = [];
    this.chars = 0;
  }

  /** Group 1 text as this file stores it. */
  str(s: string): string {
    if (this.ctx) return fitText(s, this.ctx.version);
    return this.r12 ? fitText(s, "r12") : dxfString(s);
  }

  /** The pairs as text, one line each and a newline after the last; in pieces, so a big file is never one string. */
  parts(): string[] {
    return this.buf.length === 0 ? [...this.pieces] : [...this.pieces, this.buf.join("")];
  }
}

/**
 * LTYPE entries for the dash styles in use. R12 has no per-entity linetype
 * scale, so each style gets one entry per layer scale, with its dashes in
 * world millimetres (VW stores them in paper inches).
 */
class LineTypes {
  private readonly styles: Map<number, LineType>;
  private readonly defs = new Map<string, { name: string; label: string; dashes: number[] }>();
  private readonly taken = new Set<string>(["continuous", "bylayer", "byblock"]);

  constructor(doc: Pick<DxfSource, "lineTypes">, private readonly ctx: Ctx | null) {
    this.styles = new Map(doc.lineTypes().map((t): [number, LineType] => [t.style, t]));
  }

  /** LTYPE name for an object's line style on a layer at 1:scale; null for solid lines. */
  nameFor(lineStyle: number, scale: number): string | null {
    const t = lineStyle < 0 ? this.styles.get(lineStyle) : undefined;
    if (!t || t.dashes.length === 0) return null;
    const key = `${lineStyle}@${scale}`;
    let def = this.defs.get(key);
    if (!def) {
      def = {
        name: symbolName(`${t.name} 1-${scale}`, this.taken, this.ctx),
        label: `${t.name} at 1:${scale}`,
        dashes: t.dashes.map((v) => v * MM_PER_INCH * scale),
      };
      this.defs.set(key, def);
    }
    return def.name;
  }

  /** The dash styles in use, in the order they were first named. */
  definitions(): { name: string; label: string; dashes: number[] }[] {
    return [...this.defs.values()];
  }

  write(w: Writer): void {
    w.pair(0, "TABLE").pair(2, "LTYPE").pair(70, String(this.defs.size + 1))
      .pair(0, "LTYPE").pair(2, "CONTINUOUS").pair(70, "0").pair(3, "Solid line")
      .pair(72, "65").pair(73, "0").pair(40, "0");
    for (const d of this.defs.values()) {
      const total = d.dashes.reduce((a, b) => a + b, 0);
      w.pair(0, "LTYPE").pair(2, d.name).pair(70, "0").pair(3, w.r12 ? fitText(d.label, "r12") : dxfString(d.label))
        .pair(72, "65").pair(73, String(d.dashes.length)).pair(40, num(total));
      // dashes are positive, gaps negative
      d.dashes.forEach((v, i) => w.pair(49, num(i % 2 === 0 ? v : -v)));
    }
    w.pair(0, "ENDTAB");
  }
}

/**
 * Starts an entity: its type, then for a file after R12 its handle, owner and subclass, then its layer, its
 * line type for dashed objects, and its colour and weight when the object has a pen (`pen`).
 */
export function start(w: Writer, type: string, layer: string, ltype: string | null, subclass?: string): Writer {
  w.pair(0, type);
  if (w.ctx) {
    w.pair(5, w.ctx.handles.next()).pair(330, w.ctx.owner).pair(100, "AcDbEntity");
    if (w.paper) w.pair(67, "1");
  }
  w.pair(8, layer);
  if (ltype) w.pair(6, ltype);
  if (w.pen) {
    inkPairs(w, w.pen);
    transparencyPair(w, w.pen.opacity);
  }
  if (subclass) sub(w, subclass);
  return w;
}

/** A subclass marker (group 100), which only a file after R12 has. */
export function sub(w: Writer, name: string): void {
  if (w.ctx) w.pair(100, name);
}

/** Writes one entity for a shape. Returns false when nothing was written. */
export function emit(w: Writer, s: Shape, layer: string, ltype: string | null): boolean {
  switch (s.kind) {
    case "locus": {
      const p = s.points[0];
      if (!p) return false;
      start(w, "POINT", layer, null, "AcDbPoint").pair(10, num(p.x)).pair(20, num(p.y)).pair(30, "0");
      return true;
    }
    case "line": {
      if (s.points.length < 2) return false;
      return line(w, s.points[0], s.points[1], layer, ltype);
    }
    case "rect":
      return outline(w, s, layer, ltype);
    case "polygon": {
      // a rounded rectangle is its outline with a quarter-turn bulge at each corner, where its corners are round
      const rr = s.roundRect ? roundRectLoop(s.roundRect.corners, s.roundRect.rx, s.roundRect.ry) : null;
      if (rr) return polyline(w, rr.points, true, layer, ltype, rr.bulges);
      return outline(w, s, layer, ltype);
    }
    case "polyline": {
      // a smooth open polyline is one spline from 2000 on; R12 and the curves a spline can't say are bulges
      const sp = w.ctx && !s.hidden ? smoothSpline(s) : null;
      if (sp) return spline(w, sp, layer, ltype);
      return outline(w, s, layer, ltype);
    }
    case "arc":
      return arc(w, s, layer, ltype);
    case "text":
      return text(w, s, layer);
    default:
      return false;
  }
}

function line(w: Writer, a: Pt, b: Pt, layer: string, ltype: string | null): boolean {
  start(w, "LINE", layer, ltype, "AcDbLine")
    .pair(10, num(a.x)).pair(20, num(a.y)).pair(30, "0")
    .pair(11, num(b.x)).pair(21, num(b.y)).pair(31, "0");
  return true;
}

/**
 * An outline as the pen draws it, its bends as bulges. Where some edges are not drawn (the joins between a hatch's strokes, the
 * edge that joins a hole to its outline), each run between them is an entity of its own; with none drawn there is nothing to
 * write, which leaves nothing out.
 */
function outline(w: Writer, s: Shape, layer: string, ltype: string | null): boolean {
  const hidden = hiddenEdges(s);
  if (hidden) {
    for (const run of edgeRuns(s.points, hidden, s.closed)) {
      if (run.points.length === 2) line(w, run.points[0], run.points[1], layer, ltype);
      else polyline(w, run.points, run.closed, layer, ltype);
    }
    return true;
  }
  const bent = s.kind === "polyline" ? bentLoop(s) : null;
  return bent ? polyline(w, bent.points, s.closed, layer, ltype, bent.bulges) : polyline(w, s.points, s.closed, layer, ltype);
}

/**
 * A polyline. `bulges`, when given, is the arc on each edge leaving a vertex (0 for a straight edge): LWPOLYLINE's
 * 42, or a VERTEX's 42 in R12.
 */
export function polyline(w: Writer, pts: readonly Pt[], closed: boolean, layer: string, ltype: string | null, bulges?: readonly number[]): boolean {
  if (pts.length < 2) return false;
  if (w.ctx) {
    // a file after R12 has LWPOLYLINE: its vertex count, its flags, then one 10/20 pair per vertex (and its bulge)
    start(w, "LWPOLYLINE", layer, ltype, "AcDbPolyline").pair(90, String(pts.length)).pair(70, closed ? "1" : "0");
    pts.forEach((p, i) => {
      w.pair(10, num(p.x)).pair(20, num(p.y));
      if (bulges?.[i]) w.pair(42, num(bulges[i]));
    });
    return true;
  }
  start(w, "POLYLINE", layer, ltype).pair(66, "1")
    .pair(10, "0").pair(20, "0").pair(30, "0")
    .pair(70, closed ? "1" : "0");
  pts.forEach((p, i) => {
    w.pair(0, "VERTEX").pair(8, layer).pair(10, num(p.x)).pair(20, num(p.y)).pair(30, "0");
    if (bulges?.[i]) w.pair(42, num(bulges[i]));
  });
  w.pair(0, "SEQEND").pair(8, layer);
  return true;
}

/**
 * A 3D locus or 3D polygon at its points' heights: a POINT, or a 3D POLYLINE (flag 8) with a VERTEX (flag 32) for each point.
 * A line that ends where it starts is a closed one (a contour, which is no face), without its last point.
 */
export function raisedEntity(w: Writer, s: Shape, z: readonly number[], layer: string, ltype: string | null): boolean {
  if (s.kind === "locus") {
    start(w, "POINT", layer, null, "AcDbPoint").pair(10, num(s.points[0]!.x)).pair(20, num(s.points[0]!.y)).pair(30, num(z[0]!));
    return true;
  }
  if (s.points.length < 2) return false;
  const last = s.points.length - 1;
  const ring = !s.closed && last > 2 && s.points[0]!.x === s.points[last]!.x && s.points[0]!.y === s.points[last]!.y && z[0] === z[last];
  start(w, "POLYLINE", layer, ltype, "AcDb3dPolyline").pair(66, "1")
    .pair(10, "0").pair(20, "0").pair(30, "0")
    .pair(70, s.closed || ring ? "9" : "8");
  s.points.slice(0, ring ? last : undefined).forEach((p, i) => {
    start(w, "VERTEX", layer, null, "AcDbVertex");
    sub(w, "AcDb3dPolylineVertex");
    w.pair(10, num(p.x)).pair(20, num(p.y)).pair(30, num(z[i]!)).pair(70, "32");
  });
  start(w, "SEQEND", layer, null);
  return true;
}

/**
 * A HATCH with a solid fill (from 2000 on), its boundary loops as polyline paths with their bulges. The loop with
 * the outermost flag (92 bit 16) is the outline; the others are holes. The writer puts it before the outline.
 */
export function hatch(w: Writer, loops: readonly Loop[], layer: string): void {
  start(w, "HATCH", layer, null, "AcDbHatch")
    .pair(10, "0").pair(20, "0").pair(30, "0")
    .pair(210, "0").pair(220, "0").pair(230, "1")
    .pair(2, "SOLID").pair(70, "1").pair(71, "0");
  boundary(w, loops);
  // no pattern (75 normal style), a predefined pattern (76 1, which SOLID is), and no seed points
  w.pair(75, "0").pair(76, "1").pair(98, "0");
}

/** A HATCH's boundary loops (91 and each loop), shared by the solid, pattern and gradient HATCHes. */
export function boundary(w: Writer, loops: readonly Loop[]): void {
  w.pair(91, String(loops.length));
  for (const loop of loops) {
    // a polyline path (92 bit 2) that is external (bit 1), outermost (bit 16) for the outline; 72 says it has bulges
    w.pair(92, loop.outer ? "19" : "3").pair(72, "1").pair(73, "1").pair(93, String(loop.points.length));
    loop.points.forEach((p, i) => w.pair(10, num(p.x)).pair(20, num(p.y)).pair(42, num(loop.bulges[i] ?? 0)));
  }
}

/**
 * A HATCH drawn with one line family of a named hatch (from 2000 on): a user-defined pattern (76 0), so its line is in
 * the entity at scale 1 and angle 0, in the drawing's own coordinates. Its boundary is the object's loops. `name` is the
 * hatch's name, which AutoCAD does not look up for a user-defined pattern.
 */
export function patternHatch(w: Writer, loops: readonly Loop[], layer: string, name: string, line: PatternLineDxf): void {
  start(w, "HATCH", layer, null, "AcDbHatch")
    .pair(10, "0").pair(20, "0").pair(30, "0")
    .pair(210, "0").pair(220, "0").pair(230, "1")
    .pair(2, name).pair(70, "0").pair(71, "0");
  boundary(w, loops);
  w.pair(75, "0").pair(76, "0").pair(52, "0").pair(41, "1").pair(77, "0").pair(78, "1");
  w.pair(53, preciseNum(line.angle)).pair(43, preciseNum(line.base.x)).pair(44, preciseNum(line.base.y)).pair(45, preciseNum(line.offset.x)).pair(46, preciseNum(line.offset.y));
  w.pair(79, String(line.dashes.length));
  for (const d of line.dashes) w.pair(49, preciseNum(d));
  w.pair(98, "0");
}

/**
 * A HATCH with a gradient (from 2004 on): 450 1 for a gradient, 452 0 for its two colours (453 2), each colour at 463 0
 * or 1 with its index (63) and its exact colour (421), its angle in radians (460), and its name (470). The boundary is
 * the object's loops, as the solid HATCH has them; the gradient's groups follow the seed points, where ezdxf and AutoCAD read them.
 */
export function gradientHatch(w: Writer, loops: readonly Loop[], layer: string, g: DxfGradient): void {
  const rgb1 = rgbOf(g.colour1.color);
  const rgb2 = rgbOf(g.colour2.color);
  start(w, "HATCH", layer, null, "AcDbHatch")
    .pair(10, "0").pair(20, "0").pair(30, "0")
    .pair(210, "0").pair(220, "0").pair(230, "1")
    .pair(2, "SOLID").pair(70, "1").pair(71, "0");
  boundary(w, loops);
  w.pair(75, "0").pair(76, "1").pair(98, "0");
  // the gradient's groups come last in the entity, after the seed points, as AutoCAD writes them
  w.pair(450, "1").pair(451, "0").pair(460, preciseNum(g.angle)).pair(461, "0").pair(452, "0").pair(453, "2");
  w.pair(463, "0").pair(63, String(aciOf(rgb1))).pair(421, String(rgb1));
  w.pair(463, "1").pair(63, String(aciOf(rgb2))).pair(421, String(rgb2));
  w.pair(470, g.name);
}

/** A hatch's name in the file: its resource's name with letters, digits and "_$-" (AutoCAD's), and "-n" for its nth family. */
export function patternName(raw: string, n: number): string {
  const base = raw.replace(/[^A-Za-z0-9_$-]/g, "_").slice(0, 200) || "HATCH";
  return n === 0 ? base : `${base}-${n}`;
}

/**
 * A 3D piece as a MESH (from 2010: its shared corners and faces, in a subdivision cage of level 0), or before that
 * as a polyface mesh: a POLYLINE with flag 64, a VERTEX per corner (flags 192) and a face record per triangle
 * (flags 128, with 1-based corner numbers).
 */
export function meshEntity(w: Writer, m: PolyMesh, layer: string): void {
  const count = m.xyz.length / 3;
  if (w.ctx && Number(w.ctx.version) >= 2010) {
    start(w, "MESH", layer, null, "AcDbSubDMesh").pair(71, "2").pair(72, "0").pair(91, "0").pair(92, String(count));
    for (let i = 0; i < m.xyz.length; i += 3) w.pair(10, num(m.xyz[i])).pair(20, num(m.xyz[i + 1])).pair(30, num(m.xyz[i + 2]));
    // the face list: each face as its size (3) and its corners, the whole list's length first
    w.pair(93, String(4 * m.faces.length));
    for (const [a, b, c] of m.faces) w.pair(90, "3").pair(90, String(a)).pair(90, String(b)).pair(90, String(c));
    // no edges and no creases are listed: their counts (94, 95) are 0
    w.pair(94, "0").pair(95, "0");
    return;
  }
  start(w, "POLYLINE", layer, null, w.ctx ? "AcDbPolyFaceMesh" : undefined).pair(66, "1")
    .pair(10, "0").pair(20, "0").pair(30, "0")
    .pair(70, "64").pair(71, String(count)).pair(72, String(m.faces.length));
  for (let i = 0; i < m.xyz.length; i += 3) {
    start(w, "VERTEX", layer, null, "AcDbVertex");
    sub(w, "AcDbPolyFaceMeshVertex");
    w.pair(10, num(m.xyz[i])).pair(20, num(m.xyz[i + 1])).pair(30, num(m.xyz[i + 2])).pair(70, "192");
  }
  for (const [a, b, c] of m.faces) {
    start(w, "VERTEX", layer, null, "AcDbFaceRecord");
    w.pair(10, "0").pair(20, "0").pair(30, "0").pair(70, "128")
      .pair(71, String(a + 1)).pair(72, String(b + 1)).pair(73, String(c + 1));
  }
  start(w, "SEQEND", layer, null);
}

/**
 * A smooth open polyline as a SPLINE (from 2000 on): its degree, its knots and its control points, as Rodeo draws
 * the curve (see smoothSpline). A planar spline (70 bit 3 is 8) with no weights.
 */
export function spline(w: Writer, sp: { control: readonly Pt[]; degree: number; knots: readonly number[] }, layer: string, ltype: string | null): boolean {
  start(w, "SPLINE", layer, ltype, "AcDbSpline")
    .pair(210, "0").pair(220, "0").pair(230, "1")
    .pair(70, "8").pair(71, String(sp.degree)).pair(72, String(sp.knots.length)).pair(73, String(sp.control.length)).pair(74, "0");
  for (const k of sp.knots) w.pair(40, num(k));
  for (const p of sp.control) w.pair(10, num(p.x)).pair(20, num(p.y)).pair(30, "0");
  return true;
}

export function arc(w: Writer, s: Shape, layer: string, ltype: string | null): boolean {
  const c = s.center;
  if (!c || s.rx === undefined || s.ry === undefined) return false;
  const rx = Math.abs(s.rx);
  const ry = Math.abs(s.ry);
  const a0 = s.startAngle ?? 0;
  const sweep = s.sweepAngle ?? 0;
  if (sweep === 0) return false;
  const full = Math.abs(sweep) >= 360;
  const circular = Math.abs(rx - ry) <= 1e-6 * Math.max(rx, ry, 1);

  if (circular && full) {
    start(w, "CIRCLE", layer, ltype, "AcDbCircle").pair(10, num(c.x)).pair(20, num(c.y)).pair(30, "0")
      .pair(40, num(rx));
    return true;
  }
  if (circular) {
    // DXF ARCs run counter-clockwise from start to end, so a negative sweep is written reversed.
    const lo = sweep > 0 ? a0 : a0 + sweep;
    const hi = lo + Math.abs(sweep);
    start(w, "ARC", layer, ltype, "AcDbCircle").pair(10, num(c.x)).pair(20, num(c.y)).pair(30, "0")
      .pair(40, num(rx));
    sub(w, "AcDbArc");
    w.pair(50, num(normDeg(lo))).pair(51, num(normDeg(hi)));
    return true;
  }
  if (w.ctx && Math.min(rx, ry) > 0) {
    // a file after R12 has ELLIPSE, which takes the major axis, the ratio and the parameters in radians
    const f = ellipseFrame(rx, ry, a0, sweep, full);
    start(w, "ELLIPSE", layer, ltype, "AcDbEllipse").pair(10, num(c.x)).pair(20, num(c.y)).pair(30, "0")
      .pair(11, num(f.major.x)).pair(21, num(f.major.y)).pair(31, "0")
      .pair(40, num(f.ratio)).pair(41, num(f.start)).pair(42, num(f.end));
    return true;
  }
  // R12 has no elliptical arc: approximate it with a polyline (closed when the ellipse is complete).
  const total = full ? Math.sign(sweep) * 360 : sweep;
  const count = full ? ELLIPSE_SEGMENTS : ELLIPSE_SEGMENTS + 1;
  const pts: Pt[] = [];
  for (let i = 0; i < count; i++) {
    pts.push(arcPoint(c, rx, ry, a0 + (total * i) / ELLIPSE_SEGMENTS));
  }
  return polyline(w, pts, full, layer, ltype);
}

export function text(w: Writer, s: Shape, layer: string): boolean {
  const laid = textBaselines(s);
  if (laid) {
    // a text with several lines is one MTEXT from 2000 on
    if (w.ctx && laid.lines.length > 1 && s.anchor) return mtext(w, s, laid, layer);
    // R12 TEXT: height is the cap height (about 0.72 of the em); a justified
    // line is placed by its alignment point (11/21) with 72 = 1 centre, 2 right.
    // Rodeo lays each line out from its own baseline, so its vertical alignment (73) is the baseline's, 0.
    const just = laid.hAlign === 2 ? 1 : laid.hAlign === 3 ? 2 : 0;
    let emitted = false;
    for (const { text: raw, at } of laid.lines) {
      const value = w.str(raw);
      if (value === "") continue;
      textEntity(w, layer, at, laid.size * 0.72, value, laid.angle, just);
      emitted = true;
    }
    return emitted;
  }
  const b = s.bbox;
  if (!b || !s.text) return false;
  const h = (b.y1 - b.y0) || 1;
  const lines = s.text.split(/\r\n|\r|\n/);
  const size = (h / Math.max(1, lines.length)) * 0.8;
  let emitted = false;
  // First line sits at the top of the box, as in svg.py; later lines step down by one size.
  for (const [i, raw] of lines.entries()) {
    const value = w.str(raw);
    if (value === "") continue;
    textEntity(w, layer, { x: b.x0, y: b.y1 - size * (i + 1) }, size, value, 0, 0);
    emitted = true;
  }
  return emitted;
}

/**
 * A several-line text as one MTEXT (from 2000 on): its lines joined by \P, its attachment point (71: 1 to 9, top,
 * middle or bottom row by left, centre or right column) at the anchor, its height (40) as the TEXT's, and its
 * direction (11, 21) from the angle. Its text goes in pieces of 250 characters (groups 3, then 1 for the last).
 */
export function mtext(w: Writer, s: Shape, laid: NonNullable<ReturnType<typeof textBaselines>>, layer: string): boolean {
  const at = s.anchor;
  if (!at || !laid.lines.some((l) => l.text !== "")) return false;
  const version = w.ctx!.version;
  // a top, middle or bottom row (1 to 3) by the vertical alignment; Rodeo's 1 and 2 are the top
  const vAlign = s.vAlign ?? 1;
  const row = vAlign === 3 ? 2 : vAlign >= 4 ? 3 : 1;
  const column = laid.hAlign === 2 ? 2 : laid.hAlign === 3 ? 3 : 1;
  const body = laid.lines.map((l) => mtextText(l.text, version)).join("\\P");
  const pieces: string[] = [];
  for (let i = 0; i < body.length; i += 250) pieces.push(body.slice(i, i + 250));
  start(w, "MTEXT", layer, null, "AcDbMText")
    .pair(10, num(at.x)).pair(20, num(at.y)).pair(30, "0")
    .pair(40, num(laid.size * 0.72)).pair(41, "0").pair(71, String((row - 1) * 3 + column)).pair(72, "1");
  pieces.slice(0, -1).forEach((p) => w.pair(3, p));
  w.pair(1, pieces[pieces.length - 1]);
  const rad = (laid.angle * Math.PI) / 180;
  w.pair(11, num(Math.cos(rad))).pair(21, num(Math.sin(rad))).pair(31, "0");
  return true;
}

/**
 * MTEXT's text as the version stores it: a brace is written with its backslash (\{ and \}), a backslash as \\ (or
 * \U+005C before 2007, where it is escaped with the rest), and any other character as the version's own form.
 */
export function mtextText(s: string, version: DxfVersion): string {
  let out = "";
  for (const ch of s) {
    if (ch === "{" || ch === "}") out += `\\${ch}`;
    else if (ch === "\\") out += escapesText(version) ? "\\U+005C" : "\\\\";
    else out += encodeChar(ch, version);
  }
  return out;
}

/** One TEXT entity. A file after R12 always gives the alignment point and repeats the subclass marker after it. */
export function textEntity(w: Writer, layer: string, at: Pt, size: number, value: string, angle: number, just: number): void {
  start(w, "TEXT", layer, null, "AcDbText")
    .pair(10, num(at.x)).pair(20, num(at.y)).pair(30, "0")
    .pair(40, num(size)).pair(1, value);
  if (angle) w.pair(50, num(angle));
  if (just) w.pair(72, String(just));
  if (just || w.ctx) w.pair(11, num(at.x)).pair(21, num(at.y)).pair(31, "0");
  sub(w, "AcDbText");
}

/** Layer or line type name for DXF: sanitized, capped, and unique (case-insensitively) within the file. */
export function uniqueName(raw: string, taken: Set<string>): string {
  const base = raw.replace(/[^A-Za-z0-9_-]/g, "_") || "LAYER";
  let name = base.slice(0, MAX_LAYER_NAME);
  for (let n = 2; taken.has(name.toLowerCase()); n++) {
    const suffix = `_${n}`;
    name = base.slice(0, MAX_LAYER_NAME - suffix.length) + suffix;
  }
  taken.add(name.toLowerCase());
  return name;
}

/** Group 1 text: no control characters or line breaks, capped at the R12 length. */
export function dxfString(s: string): string {
  return s.replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, MAX_TEXT);
}

export function normDeg(d: number): number {
  return ((d % 360) + 360) % 360;
}

/** Up to 6 decimals, trailing zeros stripped. */
export function num(v: number): string {
  if (!Number.isFinite(v)) return "0";
  let s = v.toFixed(6);
  if (s.includes(".")) s = s.replace(/0+$/, "").replace(/\.$/, "");
  return s === "-0" ? "0" : s;
}

// the slot, for a program that loads only the writer (formatWarm.ts's "dxfWrite" warms the module through it)
export { wasm };
