// The DXF writer's reads of the document, gathered as plain data. gatherDxf(doc, opts) asks the document for
// everything exportDxfParts reads from it (the layers and their objects, the classes, the colour table, the line
// types and resources, the symbol definitions with their objects and placements, the dimensions' facts, the lights,
// the sheets' viewports and the 3D model) and returns it as a DxfGather: arrays and numbers and strings, typed arrays
// where the model has them, no functions and no Maps. dxfFromGather(gathered) writes the file from that alone, through
// a DxfSource that answers the writer's questions from the gathered data (it throws on a question the gather did not
// ask, so a gap shows, never as a wrong file). The writer itself is in write.ts. This split is the seam for the Rust
// writer, which takes the same DxfGather.

import { findLayer } from "@rodeo.build/vwx/bounds";
import { modelOf, type Model3D } from "@rodeo.build/vwx/scene3d";
import type { Affine, Attributes, ClassInfo, LayerInfo, LineType, Light3D, ObjectInfo, ResourceInfo, SymbolInfo, ViewportInfo, ViewportView, VwxDocument } from "@rodeo.build/vwx/types";
import type { DimensionSource, WrittenDimensionFacts } from "./dxfDimension.ts";
import type { DxfView } from "./read.ts";

/** The DXF versions exportDxf writes, oldest first. */
export const DXF_VERSIONS = ["r12", "2000", "2004", "2007", "2010", "2013", "2018"] as const;
export type DxfVersion = (typeof DXF_VERSIONS)[number];
/** The version written when none is asked for. */
export const DXF_DEFAULT: DxfVersion = "r12";

/** The options exportDxf and exportDxfParts take. `report`, when given, counts what the file leaves out or writes in a simpler form. */
export interface DxfOptions {
  layerIds?: string[];
  layersFrom?: "layers" | "classes";
  version?: DxfVersion;
  report?: Record<string, number>;
  /** symbols go out as BLOCKs and INSERTs ("blocks", the default), or flat, each drawable where it sits ("flat") */
  symbols?: "blocks" | "flat";
  /** the named views the file gets in its VIEW table (writeViews.ts), in millimetres: a caller's own, as a drawing holds none */
  views?: readonly DxfView[];
}

/** The DIMENSION type, a Vectorworks dimension's raw object type. */
const DIMENSION_TYPE = 63;
/** The colour indices every file can ask for: the palette, and the two the document names white and black by (256, 257). */
const COLOUR_RANGE = 258;

/** What the writer reads from a document: exactly these answers, and nothing else. */
export interface DxfSource {
  layers(): LayerInfo[];
  classes(): ClassInfo[];
  objects(layerId: string): ObjectInfo[];
  color(index: number): string;
  lineTypes(): LineType[];
  resources(): ResourceInfo[];
  symbolDefs(): SymbolInfo[];
  symbolObjects(index: number): ObjectInfo[];
  /** how many drawables a symbol definition has (the count symbolShapes gives) */
  symbolShapeCount(index: number): number;
  instancePlacement(id: string, symbol?: number): Affine | null;
  lights3d(): Light3D[];
  viewports(layerId: string): ViewportView[];
  viewportIds(layerId: string): string[];
  viewport(id: string): ViewportInfo | null;
  /** the ids of the layers a viewport on any sheet shows (not hidden there), whichever sheets are picked */
  shownInViewport(): readonly string[];
  /** present only when the document gives dimensions' facts (DimensionSource) */
  dimensionOf?(id: string): WrittenDimensionFacts | null;
  /** the points' heights of each 3D locus and 3D polygon that stands off the ground (raisedOf), by id */
  raised(): ReadonlyMap<string, readonly number[]>;
}

/** Anything the DXF writer can ask for a 3D locus's or 3D polygon's heights: a document that gives them (null for any other object). */
export interface HeightSource {
  pointHeightsOf(id: string): number[] | null;
}

/** The object types that keep heights of their own in plan: a 3D locus and a 3D polygon; and a group. */
const LOCUS3D_TYPE = 9;
const POLY3D_TYPE = 25;
const GROUP_TYPE = 11;

/**
 * The gathered reads. `colors` is the colour table for every index the writer can ask for (COLOUR_RANGE, and each
 * index a fill, pen or hatch line names); `objects` and `viewports` are per layer; `symbols` holds each reached
 * definition's objects and drawable count; `placements` each symbol instance's matrix (symbol null for a layer's
 * object, else the definition it is in); `dimensions` the facts of each dimension, when the document gives them.
 */
export interface DxfGather {
  readonly options: { version: DxfVersion; layerIds: string[] | null; layersFrom: "layers" | "classes"; symbols: "blocks" | "flat" };
  readonly layers: LayerInfo[];
  readonly classes: ClassInfo[];
  readonly lineTypes: LineType[];
  readonly resources: ResourceInfo[];
  readonly symbolDefs: SymbolInfo[];
  readonly colors: { index: number; css: string }[];
  readonly objects: { layer: string; list: ObjectInfo[] }[];
  readonly symbols: { index: number; objects: ObjectInfo[]; shapes: number }[];
  readonly placements: { symbol: number | null; id: string; at: Affine | null }[];
  readonly dimensionsKnown: boolean;
  readonly dimensions: { id: string; facts: WrittenDimensionFacts | null }[];
  readonly lights: Light3D[];
  readonly viewports: { layer: string; ids: string[]; views: ViewportView[] }[];
  readonly viewportInfo: { id: string; info: ViewportInfo | null }[];
  /** the ids of the layers a viewport on any sheet shows (shownInViewport), picked or not */
  readonly shownInViewport: string[];
  /** the points' heights of each 3D locus and 3D polygon that stands off the ground (raisedOf) */
  readonly raised: { id: string; z: number[] }[];
  readonly model: Model3D;
}

/** The layers an export takes: the document's, or those of layerIds, each once, in the order given. */
export function pickLayers(all: LayerInfo[], layerIds: string[] | undefined): LayerInfo[] {
  const picked = layerIds ? layerIds.map((id) => findLayer(all, id)) : all;
  return [...new Map(picked.map((l): [string, LayerInfo] => [l.id, l])).values()];
}

/** The colour indices an object or a class names: its pen, and its fill's back and fore colours. */
function coloursOf(a: Attributes | null, into: Set<number>): void {
  if (!a) return;
  into.add(a.penFore);
  into.add(a.fillBack);
  into.add(a.fillFore);
}

/** Ask the document for everything exportDxfParts reads of it, as plain data (see DxfGather). */
export function gatherDxf(doc: VwxDocument, opts: DxfOptions = {}): DxfGather {
  const version = opts.version ?? DXF_DEFAULT;
  if (!DXF_VERSIONS.includes(version)) {
    throw new Error(`Rodeo doesn't write DXF ${version} (it writes ${DXF_VERSIONS.join(", ")})`);
  }
  const layers = doc.layers();
  const picked = pickLayers(layers, opts.layerIds);
  const blockMode = opts.symbols !== "flat";
  const options = { version, layerIds: opts.layerIds ? [...opts.layerIds] : null, layersFrom: opts.layersFrom === "classes" ? ("classes" as const) : ("layers" as const), symbols: blockMode ? ("blocks" as const) : ("flat" as const) };

  const classes = doc.classes();
  const resources = doc.resources();
  const symbolDefs = doc.symbolDefs();
  const colourIndices = new Set<number>();
  for (let i = 0; i < COLOUR_RANGE; i++) colourIndices.add(i);
  for (const c of classes) coloursOf(c.attrs ?? null, colourIndices);
  for (const r of resources) {
    if (!r.hatch) continue;
    colourIndices.add(r.hatch.background);
    for (const l of r.hatch.lines) colourIndices.add(l.color);
  }

  // the objects of every picked layer, and of every symbol definition a picked object places (reached through nesting)
  const objects: DxfGather["objects"] = [];
  const dimSource = doc as Partial<DimensionSource>;
  const dimensionsKnown = typeof dimSource.dimensionOf === "function";
  const dimensionIds = new Set<string>();
  const placementIds: { symbol: number | null; id: string }[] = [];
  const reached = new Set<number>();
  const queue: number[] = [];
  const reach = (index: number): void => {
    if (!reached.has(index)) {
      reached.add(index);
      queue.push(index);
    }
  };
  const visit = (list: ObjectInfo[], symbol: number | null): void => {
    for (const o of list) {
      coloursOf(o.attrs, colourIndices);
      if (o.type === DIMENSION_TYPE) dimensionIds.add(o.id);
      if (o.kind === "symbol" && o.symbol !== undefined) {
        placementIds.push({ symbol, id: o.id });
        reach(o.symbol);
      }
    }
  };
  for (const layer of picked) {
    const list = doc.objects(layer.id);
    objects.push({ layer: layer.id, list });
    visit(list, null);
  }
  const symbolLists: DxfGather["symbols"] = [];
  while (queue.length) {
    const index = queue.shift()!;
    if (!symbolDefs.some((d) => d.index === index)) continue;
    const list = doc.symbolObjects(index);
    symbolLists.push({ index, objects: list, shapes: doc.symbolShapes(index).length });
    visit(list, index);
  }
  // the instance matrices: a layer object's at the top level, a symbol object's in the definition it is in
  const placements: DxfGather["placements"] = placementIds.map(({ symbol, id }) => ({ symbol, id, at: doc.instancePlacement(id, symbol ?? undefined) }));
  // the dimensions' facts, for every dimension a picked layer or a reached definition holds
  const dimensions: DxfGather["dimensions"] = [];
  if (dimSource.dimensionOf) for (const id of dimensionIds) dimensions.push({ id, facts: dimSource.dimensionOf(id) });
  // the viewports of every sheet layer picked
  const viewports: DxfGather["viewports"] = [];
  const viewportInfo: DxfGather["viewportInfo"] = [];
  for (const layer of picked) {
    if (layer.kind !== "sheet") continue;
    const views = doc.viewports(layer.id);
    viewports.push({ layer: layer.id, ids: doc.viewportIds(layer.id), views });
    for (const v of views) viewportInfo.push({ id: v.id, info: doc.viewport(v.id) });
  }
  // the layers a viewport on any sheet shows: a hidden design layer one shows is written on, not frozen
  const shownInViewport = shownInViewportOf(doc);
  // the heights of what stands off the ground on the design layers picked
  const raised = picked.flatMap((layer, i) => (layer.kind === "design" ? raisedOf(doc, objects[i]!.list) : []));
  // the colour table: every index named above (the palette's first 258, and each named pen, fill and hatch colour)
  const colors = [...colourIndices].sort((a, b) => a - b).map((index) => ({ index, css: doc.color(index) }));
  // the 3D model of the picked layers, as the writer's 3D pieces read it
  const model = modelOf(doc, new Set(picked.map((l) => l.id)), blockMode);

  return {
    options,
    layers,
    classes,
    lineTypes: doc.lineTypes(),
    resources,
    symbolDefs,
    colors,
    objects,
    symbols: symbolLists,
    placements,
    dimensionsKnown,
    dimensions,
    lights: doc.lights3d(),
    viewports,
    viewportInfo,
    shownInViewport,
    raised,
    model,
  };
}

/**
 * The heights of a design layer's 3D loci and 3D polygons (a survey's points and contours), for those not all at 0. One in
 * a plug-in object or a symbol is left out: its record is in that object's own frame, so its height is not the drawing's.
 */
export function raisedOf(doc: VwxDocument, list: readonly ObjectInfo[]): DxfGather["raised"] {
  const source = doc as Partial<HeightSource>;
  if (typeof source.pointHeightsOf !== "function") return [];
  const out: DxfGather["raised"] = [];
  let byId: Map<string, ObjectInfo> | null = null;
  for (const o of list) {
    if (o.type !== LOCUS3D_TYPE && o.type !== POLY3D_TYPE) continue;
    let up = o.parentId;
    while (up !== null) {
      const parent: ObjectInfo | undefined = (byId ??= new Map(list.map((x) => [x.id, x]))).get(up);
      if (parent?.type !== GROUP_TYPE) break;
      up = parent.parentId;
    }
    const z = up === null ? source.pointHeightsOf(o.id) : null;
    if (z) out.push({ id: o.id, z });
  }
  return out;
}

/**
 * The ids of the layers a viewport on any sheet shows (its own setting for the layer isn't hidden), in the order first
 * met: a design layer hidden in the drawing is still drawn through each sheet viewport that shows it.
 */
export function shownInViewportOf(doc: Pick<VwxDocument, "layers" | "viewports">): string[] {
  const shown = new Set<string>();
  for (const sheet of doc.layers()) {
    if (sheet.kind !== "sheet") continue;
    for (const v of doc.viewports(sheet.id)) for (const l of v.layers) if (l.visibility !== "hidden") shown.add(l.id);
  }
  return [...shown];
}

/** A DxfSource that answers from gathered data; it throws for a question the gather did not ask (a gap, never a guess). */
export function dxfSourceOf(g: DxfGather): DxfSource {
  const colour = new Map(g.colors.map((c) => [c.index, c.css] as const));
  const objects = new Map(g.objects.map((o) => [o.layer, o.list] as const));
  const symbols = new Map(g.symbols.map((s) => [s.index, s] as const));
  const placements = new Map(g.placements.map((p) => [`${p.symbol ?? ""}\u0000${p.id}`, p.at] as const));
  const dims = new Map(g.dimensions.map((d) => [d.id, d.facts] as const));
  const views = new Map(g.viewports.map((v) => [v.layer, v] as const));
  const infos = new Map(g.viewportInfo.map((v) => [v.id, v.info] as const));
  const raised = new Map(g.raised.map((r) => [r.id, r.z] as const));
  const need = <T>(v: T | undefined, what: string): T => {
    if (v === undefined) throw new Error(`DXF gather has no ${what}`);
    return v;
  };
  const source: DxfSource = {
    layers: () => g.layers,
    classes: () => g.classes,
    objects: (id) => need(objects.get(id), `objects of layer ${id}`),
    color: (index) => need(colour.get(index), `colour ${index}`),
    lineTypes: () => g.lineTypes,
    resources: () => g.resources,
    symbolDefs: () => g.symbolDefs,
    symbolObjects: (index) => need(symbols.get(index), `symbol ${index}`).objects,
    symbolShapeCount: (index) => need(symbols.get(index), `symbol ${index}`).shapes,
    instancePlacement: (id, symbol) => need(placements.get(`${symbol ?? ""}\u0000${id}`), `placement of ${id}`),
    lights3d: () => g.lights,
    viewports: (id) => need(views.get(id), `viewports of ${id}`).views,
    viewportIds: (id) => need(views.get(id), `viewports of ${id}`).ids,
    viewport: (id) => need(infos.get(id), `viewport ${id}`),
    shownInViewport: () => g.shownInViewport,
    raised: () => raised,
  };
  if (g.dimensionsKnown) source.dimensionOf = (id) => need(dims.get(id), `dimension ${id}`);
  return source;
}

/** The DxfSource a live document is: the same questions, asked of it. Used by the check that the gather loses nothing. */
export function dxfSourceOfDocument(doc: VwxDocument): DxfSource {
  const source: DxfSource = {
    layers: () => doc.layers(),
    classes: () => doc.classes(),
    objects: (id) => doc.objects(id),
    color: (index) => doc.color(index),
    lineTypes: () => doc.lineTypes(),
    resources: () => doc.resources(),
    symbolDefs: () => doc.symbolDefs(),
    symbolObjects: (index) => doc.symbolObjects(index),
    symbolShapeCount: (index) => doc.symbolShapes(index).length,
    instancePlacement: (id, symbol) => doc.instancePlacement(id, symbol),
    lights3d: () => doc.lights3d(),
    viewports: (id) => doc.viewports(id),
    viewportIds: (id) => doc.viewportIds(id),
    viewport: (id) => doc.viewport(id),
    shownInViewport: () => shownInViewportOf(doc),
    raised: () => new Map(doc.layers().flatMap((l) => (l.kind === "design" ? raisedOf(doc, doc.objects(l.id)) : [])).map((r) => [r.id, r.z] as const)),
  };
  const dimSource = doc as Partial<DimensionSource>;
  if (typeof dimSource.dimensionOf === "function") source.dimensionOf = (id) => dimSource.dimensionOf!(id);
  return source;
}
