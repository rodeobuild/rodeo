// The open document: record buffers in stream order plus indices derived from
// them (tree, layers, classes, names, objects). Implements VwxDocument.
//
// Record buffers are treated as immutable once they are part of `datas`:
// edits copy a buffer, change the copy and swap it in (see edit.ts). That
// makes undo a matter of swapping buffer references back, and lets decoded
// shapes, GUIDs and Rec wrappers be cached per buffer.

import { ATTR_END, BY_CLASS, CLASS_TEXT_STYLE, CLASS_TEXTURE, byClassGroups, colorOf, readAttrs, readClassAttrs, readColorNames, readColorTable, readLineTypes, readPalette, resolveAttrs } from "./attrs.ts";
import { f64, i16, i32, readAscii, readUtf16, u16, u32 } from "./bytes.ts";
import { type Container, findUnits, type OpenedContainer, readContainer, type VwxSink, type WriteOptions, type Written, writeContainer, writeVwx } from "./container.ts";
import { madeHeader } from "./yearExport.ts";
import { settleOnOpen } from "./activeLayer.ts";
import { isSavedCamera, restoreCameras } from "./formCameras.ts";
import { isSavedSlab, restoreSlabs } from "./formSlabs.ts";
import { vectorworksForm } from "./vectorworksForm.ts";
import { hasNextOf } from "./nextRec.ts";
import { HeldMirror, splicedFrom } from "./heldModel.ts";
import { countDataFlat, countFlat } from "./listStats.ts";
import { noteRuns } from "./recordRuns.ts";
import { Chunked } from "./chunked.ts";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { anyHeld, drawnPage } from "./held.ts";
import {
  FILL_MAPPING,
  IDENTITY,
  MOVABLE_3D,
  OWN_FRAME,
  PLUGIN,
  PLUGIN_MATRIX,
  SLAB_END,
  SLAB_THICKNESS,
  applyAffine,
  childrenMoveWith,
  isSubtraction,
  planBounds,
  planCut,
  planFrame,
  planSweep,
  points3d,
  composeAffine,
  isIdentity,
  readFillMapping,
  SYMBOL_MATRIX,
  instanceScale,
  readInstanceMatrix,
  readInstancePlacement,
  readPluginMatrix,
  transformRecord,
  writeBBox,
} from "./encode.ts";
import {
  VIEWPORT,
  VIEWPORT_BOX,
  VIEWPORT_ENTRY_NAME,
  VIEWPORT_ENTRY_SIZE,
  VIEWPORT_ENTRY_VISIBILITY,
  VIEWPORT_ROTATION,
  VIEWPORT_SHIFT,
  LIGHT,
  WALL,
  WALL_STYLE,
  WALL_STYLE_RESOURCE,
  bboxOfPoints,
  decodeShape,
  isViewportAnnotations,
  isViewportCrop,
  modelGroupPlan,
  onViewportSheet,
  readTextFrame,
  readWall,
  standsUp,
  textCorners,
  viewportIsPlan,
  viewportDrawOrder,
  viewportDrawsCache,
  cachedTextPlacement,
  viewportGroupDrawn,
  viewportLists,
  viewportScale,
  staleRectBounds,
} from "./geometry.ts";
import { ALL_OBJECTS, type DataViz, MATERIAL, OBJECT_STYLE, type VizStyle, fieldText, readDataViz, viewportDataViz, vizFieldValue, vizMatches } from "./dataviz.ts";
import { FONT_LIST, readFontList } from "./fonts.ts";
import { mirrorMarkers, readMarkers } from "./markers.ts";
import { readLayerView } from "./layerView.ts";
import { DROP_SHADOW, readDropShadow } from "./shadow.ts";
import { planLinesBox } from "./planLines.ts";
import { meshPlanLines } from "./meshPlanLines.ts";
import { isBareSurface, surfaceWire } from "./nurbsMesh.ts";
import { NURBS_SURFACE } from "./nurbsSurface.ts";
import { solidPlanLines, wirePlanLines } from "./solidPlanLines.ts";
import { csgLimit } from "./csg.ts";
import { HEIGHTS_OP, SYMBOL_PLAN_OP, TREE_OP, heightsOfAnswer, planOfAnswer, showsNothing } from "./modelReads.ts";
import { model3dRouted, type WalkAnswer, currentTurnSteps, keptFromWalk, xtAnswersOf } from "./model3d.ts";
import { model3dByRuns, modelTreeByRuns } from "./model3dRuns.ts";
import { buildLights3d, buildModel3d, buildModelTree, buildSymbolModel3d, hasAuxTag, isPathGroup, isProfileGroup, isSelectionGroup, keptAfter, countMeshRecords, newKeptModel, objectTriangles, operandOf, turnStepsGeneration, type KeptModel } from "./model3d.ts";
import { readNameTable } from "./names.ts";
import { type AddObject, classPairs, type Index, type IndexSource, type ModuleLayer, ObjectIndex, renamedBetween, type Within } from "./objectIndex.ts";
import { type FormatDef, RECORD, RECORD_FORMAT, readFormat, readValues, recordFormat } from "./params.ts";
import { pluginLightGeneration, pluginLightNames } from "./lightingDevice.ts";
import { CLOUD_COLOURS, CLOUD_PLUGIN, type CloudColour, isCloudRecord, readCloud } from "./cloudObject.ts";
import { parasolidGeneration, queueXt, xtFaces } from "./parasolid.ts";
import { MOST, RecChange } from "./recChange.ts";
import { joinSpans, type Run, type Span, type Splice } from "./splice.ts";
import { RESOURCE_TYPES, collationRanksOf, pictureColour, pictureImage, PREVIEW_TYPE, readResources, sortResources, withHeldPreviews, withTiles } from "./resources.ts";
import { isStory, readStory } from "./stories.ts";
import { HELIODON, readHeliodonSun } from "./sun.ts";
import { type PlacedPage, type PlacedPdf, isPdfCrop, isPlacedPdf, placedPdfOf } from "./placedPdf.ts";
import { STYLE_LAYERS, readStyleLayers, styleLayersOf, type StyleLayer } from "./styleRecords.ts";
import { Rec, TYPE_NAMES, adoptList, adoptSameLayout, buildTree, filterRecsIf, filterRecsOfType, findRecOfType, joinRecordBytes, joinRecordChunks, rehang, rehangSpliced, splitRecords, type Rehung } from "./records.ts";
import { type AnyDimensionFacts, dimensionFactsOf, dimensionTicks } from "./vwxDimension.ts";
import { NURBS_CURVE } from "./vwxNurbs.ts";
import { OVERALL, OVERRIDE_PARTS, OVERRIDE_TYPES, TAKES_TEXTURE, facePartOf, isTextureDict, partName, readTextureParts, rebuildsExactly, textureDict } from "./texmap.ts";
import { TEXTURE, textureShaderList } from "./textureEdit.ts";
import {
  MM_PER_POINT,
  WORKSHEET,
  WORKSHEET_IMAGE,
  type WorksheetCell,
  type WorksheetGrid,
  readWorksheet,
  readWorksheetContents,
  sheetEntriesFilled,
  readWorksheetImage,
  DATABASE_BLOCK,
  SHEET_COUNTS,
  SHEET_TABLE,
  gridAt,
} from "./worksheet.ts";
import { databaseRowProblem, formulaCheck, readLive, type DatabaseRowSpec, type WorksheetLive } from "./worksheetLive.ts";
import { objectIndex as databaseIndex, type ObjectIndex as DatabaseIndex } from "./formula/database.ts";
import type { ParseContext } from "./formula/text.ts";
import type {
  Affine,
  Attributes,
  BBox,
  BuildLayer,
  CameraInfo,
  ClassInfo,
  Clip,
  ColorInfo,
  Mesh3D,
  ModelTree,
  SymbolMember,
  ObjectRecord,
  ResourceInfo,
  TextureShader,
  DocumentInfo,
  DropShadow,
  LayerInfo,
  LayerView,
  Light3D,
  LineType,
  ObjectInfo,
  PlacedCloud,
  PictureImage,
  Pt,
  Shape,
  StyleOverride,
  SymbolInfo,
  SlabInfo,
  HeliodonSun,
  ViewportInfo,
  WallInfo,
  ViewportLayer,
  ViewportView,
  Visibility,
  VwxDocument,
  WorksheetContents,
  SheetCell,
  RecordField,
  StoryInfo,
  TexturePart,
} from "./types.ts";

export const LAYER_VIS = 0xd8;
/** A layer record's flags, and the bit that marks the layer Vectorworks was showing when it saved (one in every file). */
export const LAYER_FLAGS = 0x1f;
export const LAYER_ACTIVE = 0x01;
/** u16 name index of the story a design layer belongs to (the story's type-76 record), 0 for none */
export const LAYER_STORY = 0xf4;
export const LAYER_SCALE = 0xf8;
export const CLASS_VIS = 0xb6;

// Layer kind (u8: 1 design, 2 sheet, 3 viewport annotations) and the name and
// title strings sit after a block that grew in later versions: by 18 bytes in
// Vectorworks 2025 (VW30) and 16 in 2026 (VW31), 0 before. The shift is found
// per record: the first even offset where the kind byte is valid and the name
// and title strings fit inside the record.
const LAYER_KIND_BASE = 0x23c;
const LAYER_NAME_BASE = 0x292;
const MAX_LAYER_SHIFT = 64;

const layerShiftCache = new WeakMap<Uint8Array, number>();

export function layerTailFits(d: Uint8Array, s: number): boolean {
  const kind = d[LAYER_KIND_BASE + s];
  if (kind < 1 || kind > 3) return false;
  const a = LAYER_NAME_BASE + s;
  if (a + 8 > d.length) return false;
  const n = u32(d, a);
  if (n === 0 || n % 2 !== 0 || a + 8 + n > d.length) return false;
  const t = u32(d, a + 4 + n);
  return t % 2 === 0 && a + 8 + n + t <= d.length;
}

/** Whether the kind byte is valid at shift `s` and a name fits there, its title not needed (a damaged record's title). */
export function layerNameFits(d: Uint8Array, s: number): boolean {
  const kind = d[LAYER_KIND_BASE + s];
  if (kind < 1 || kind > 3) return false;
  const a = LAYER_NAME_BASE + s;
  if (a + 4 > d.length) return false;
  const n = u32(d, a);
  return n > 0 && n % 2 === 0 && a + 4 + n <= d.length;
}

export function layerShift(d: Uint8Array): number {
  let s = layerShiftCache.get(d);
  if (s === undefined) {
    // a record whose name and title fit is read where they fit; one damaged so that none does
    // keeps the first shift where its name still does, else 0
    const fit = (ok: (k: number) => boolean): number | undefined => {
      for (let k = 0; k <= MAX_LAYER_SHIFT; k += 2) if (ok(k)) return k;
      return undefined;
    };
    s = fit((k) => layerTailFits(d, k)) ?? fit((k) => layerNameFits(d, k)) ?? 0;
    layerShiftCache.set(d, s);
  }
  return s;
}

/** Whether a field of `size` bytes at `off` lies inside `d`. */
export function fits(d: Uint8Array, off: number, size: number): boolean {
  return off >= 0 && off + size <= d.length;
}

/** Offset of a layer record's kind byte. */
export function layerKindAt(d: Uint8Array): number {
  return LAYER_KIND_BASE + layerShift(d);
}

/** Offset of a layer record's name string (u32 byte length + UTF-16), followed by its title. */
export function layerNameAt(d: Uint8Array): number {
  return LAYER_NAME_BASE + layerShift(d);
}

/** Design layer elevation (f64, mm) at +0x1fc; 18 bytes later in 2025 and 2026 files, before the kind byte's own shift. */
const LAYER_ELEVATION_BASE = 0x1fc;
const LAYER_ELEVATION_SHIFT = 18;

export function layerElevationAt(d: Uint8Array): number {
  return LAYER_ELEVATION_BASE + (layerShift(d) > 0 ? LAYER_ELEVATION_SHIFT : 0);
}

/**
 * The elevation (mm) of the design layer `r` is, or is on through its groups, which its heights
 * include (FORMAT.md §5); 0 on a sheet layer and in a symbol definition, plug-in object or other
 * frame of its own, whose heights are above that frame. Heights shown and set "above its layer"
 * are the stored ones less this.
 */
export function layerElevationOf(r: Rec): number {
  for (let q: Rec | null = r; q; q = q.parent) {
    if (q.type === LAYER) {
      const z = q.data[layerKindAt(q.data)] === 1 ? f64(q.data, layerElevationAt(q.data)) : 0;
      return Number.isFinite(z) ? z : 0;
    }
    if (q.type === 16 || (q !== r && !childrenMoveWith(q.type))) return 0;
  }
  return 0;
}

/**
 * A sheet layer's page (Page Setup): f64 width, then height, in inches at +0x246, moving with the
 * kind byte. The page is centred on the sheet's origin.
 */
const LAYER_PAGE_BASE = 0x246;
/** inches a page side may span, at most (Vectorworks allows up to 10,000) */
export const MAX_PAGE_INCHES = 10000;

export function layerPageAt(d: Uint8Array): number {
  return LAYER_PAGE_BASE + layerShift(d);
}

export function pageOf(d: Uint8Array): { page?: { width: number; height: number } } {
  const at = layerPageAt(d);
  if (at + 16 > d.length) return {};
  const w = f64(d, at);
  const h = f64(d, at + 8);
  const fits = (v: number) => v > 0 && v <= MAX_PAGE_INCHES;
  return fits(w) && fits(h) ? { page: { width: w * 25.4, height: h * 25.4 } } : {};
}

export const VIS_CODE: Record<Visibility, number> = { visible: 0, hidden: -1, grayed: 2 };

export function viewOf(d: Uint8Array): { view?: LayerView } {
  const view = readLayerView(d);
  return view ? { view } : {};
}

export function visibility(code: number): Visibility {
  return code === -1 ? "hidden" : code === 2 ? "grayed" : "visible";
}

/** Groups (11) and walls (68): their class leaves what is inside them to its own classes (a wall
 *  in a hidden class still draws its components and the doors in it). */
const OPEN_CONTAINERS: ReadonlySet<number> = new Set([11, 68]);

/**
 * Types whose u32 at +0x88 names their material, by the material resource's name index (0 for
 * none): rectangles, arcs, polygons, polylines (a wall's component pieces among them), extrudes,
 * 3D polygons, solids and plug-ins. Lines, text and bodies use the slot for other things.
 */
export const MATERIAL_TYPES: ReadonlySet<number> = new Set([3, 5, 6, 21, 24, 25, 84, 86, 113]);
export const MATERIAL_AT = 0x88;
/** A slab (71): a sloped roof, fascia or ceiling, or a piece of a slab plug-in. */
const SLAB = 71;
/** u32 name index of a slab's style (a type-102 resource), 0 for none */
const SLAB_STYLE_AT = 0x104;
/** a slab style (type 102 resource), named by a slab's SLAB_STYLE_AT */
const SLAB_STYLE_RESOURCE = 102;

/** The layers a build-up's layer records give, when usable: each one thick, each starting where the one before ends, and
 * the total the element's thickness (within 1e-6). Otherwise undefined, so the element is written as it was before layers. */
export function usableLayers(layers: readonly StyleLayer[] | null, thickness: number): BuildLayer[] | undefined {
  if (!layers || layers.length === 0) return undefined;
  const chained = layers.every((l, i) => l.thickness > 0 && (i === 0 || Math.abs(layers[i - 1].end - l.start) < 1e-6));
  const total = layers.reduce((n, l) => n + l.thickness, 0);
  if (!chained || Math.abs(total - thickness) >= 1e-6) return undefined;
  // a name is kept only when it is plain printable text: the name's encoding is not known, and a legacy floor's 69 child
  // holds bytes that read as control characters
  return layers.map((l) => ({ name: /^[ -~]*$/.test(l.name) ? l.name : "", thickness: l.thickness, start: l.start, end: l.end }));
}
/** material resource */
const MATERIAL_RESOURCE = 19;

/** a design or sheet layer */
const LAYER = 31;
/** a resource folder */
const FOLDER = 92;
/** a line type (dash style) */
const LINE_TYPE = 96;
/** a sheet layer's kind byte (layerKindAt) */
const SHEET_KIND = 2;
/** the plug-in (format name of its parameters) Renderworks cameras are */
export const CAMERA_PLUGIN = "RenderWorks Camera";
/** Landmark's plant, whose path shows as its Poly Display says */
const LANDMARK_PLANT = "Plant";
/** the plug-in a Space object is */
const SPACE_PLUGIN = "Space";
/** the plug-in a slab drawn with Vectorworks' Slab tool is (2023 on), its layers in its own type-69 child */
const SLAB_PLUGIN = "Slab";
/**
 * The tags (as stored) of a Space's own data that Vectorworks keeps beside its drawing and doesn't draw: its gross
 * and net boundary polylines (Gbps, Nbps) and the group tagged ghps (building.space.rect's DWG draws only the
 * outline in its 2D graphics group, D2ps, and its label, where Rodeo drew the same outline four times).
 */
const SPACE_DATA = ["Gbps", "Nbps", "ghps"];

/** The class every document has; geometry in it inside a symbol or plug-in takes the container's class. */
const NONE_CLASS = "None";

/** Attributes.lineStyle for a solid pen. */
const SOLID_PEN = 2;

/** 3D solids: extrudes (24), 3D polygons (25), sweeps (34), multiple extrudes (38), meshes (40),
 *  solid additions and subtractions (84) and NURBS surfaces (113). */
const SOLIDS: ReadonlySet<number> = new Set([24, 25, 34, 38, 40, 84, 113]);

const EXTRUDE = 24;
const POLY3D = 25;
const LOCUS3D = 9;
const MESH = 40;
const SOLID_ADDITION = 84;
/** a solid's body record, whose edges plan draws a solid by when it has no outlines of its own (showsEdges) */
const BODY = 114;
const MESH_FACE = 41;
/** a symbol definition, instance and plug-in: what holds its own idea of how it looks in plan */
const SHOWS_ITS_OWN_PLAN: ReadonlySet<number> = new Set([16, 15, 86]);
/** folds sharper than this between a mesh's faces show in Top/Plan: cos 20° */
const MESH_PLAN_CREASE = Math.cos((20 * Math.PI) / 180);

/** planBounds of the meshes, by their bytes (placedBounds) */
const meshBounds = new WeakMap<Uint8Array, BBox | null>();

/** A 3D object's plan bounds, placed by m, for picking and moving it where plan draws little or nothing of it. */
export function placedBounds(r: Rec, m: Affine): { bounds?: BBox } {
  // (a mesh's is the box of its points, read again whenever its group is: kept by its bytes, which never change)
  let b = r.type === MESH ? meshBounds.get(r.data) : undefined;
  if (b === undefined) {
    b = planBounds(r.data, r.type);
    if (r.type === MESH) meshBounds.set(r.data, b);
  }
  if (!b) return {};
  const corners = [
    { x: b.x0, y: b.y0 },
    { x: b.x1, y: b.y0 },
    { x: b.x1, y: b.y1 },
    { x: b.x0, y: b.y1 },
  ].map((q) => applyAffine(m, q));
  return { bounds: bboxOfPoints(corners) ?? { ...b } };
}

/** Part of a 3D solid (an extrude's profile, say), which Top/Plan draws as wireframe. */
export function inSolid(r: Rec): boolean {
  for (let p = r.parent; p; p = p.parent) if (SOLIDS.has(p.type)) return true;
  return false;
}

// ---- per-buffer caches ----------------------------------------------------

// Caches here hold what a record's bytes say. Where a record sits (its Rec: index, parent and
// children) belongs to one Model: see Model.firstRecs.
const guidCache = new WeakMap<Uint8Array, string>();
const shapeCache = new WeakMap<Uint8Array, Shape | null>();

export function guidOf(r: Rec): string {
  let g = guidCache.get(r.data);
  if (g === undefined) {
    g = r.guid;
    guidCache.set(r.data, g);
  }
  return g;
}

const meshPlanCache = new WeakMap<Uint8Array, Float64Array | null>();

/** The bytes a mesh's or a solid's plan lines are read from, which they are kept by: its own, or its body's (a moved solid's body is what changes). */
function planBytes(r: Rec): Uint8Array {
  return (r.type === MESH ? undefined : r.children.find((c) => c.type === BODY)?.data) ?? r.data;
}

/**
 * A mesh as Top/Plan shows it, from above, four numbers a line (ObjectInfo.planLines): its rims, sharp folds and the edges
 * where it turns away. A solid (showsEdges) as Vectorworks shows it there: every edge of its body.
 */
export function meshPlan(r: Rec): Float64Array | null {
  const key = planBytes(r);
  const cached = meshPlanCache.get(key);
  if (cached !== undefined) return cached;
  const lines = meshPlanThrough(r, null);
  meshPlanCache.set(key, lines);
  return lines;
}

/** Whether `r` or something in it has an outline plan draws. */
function hasOutline(r: Rec): boolean {
  return shapeOf(r) !== null || objectChildren(r).some(hasOutline);
}

/** Whether plan draws all of a solid's part by the outlines it is made from: an extrude by its profile, a solid addition or group when all it holds is. */
function drawnByOutlines(r: Rec): boolean {
  if (r.type === NURBS_SURFACE || r.type === MESH || r.type === 15) return false;
  if (r.type !== SOLID_ADDITION && r.type !== 11) return hasOutline(r);
  const kids = objectChildren(r);
  return kids.length > 0 && kids.every(drawnByOutlines);
}

/**
 * Whether Top/Plan shows a solid by its body's edges (solidPlanLines): a NURBS surface (113; by its sides with no body), or
 * an addition or subtraction (84) that isn't drawn whole by the outlines of its parts. Not a part of another solid, whose own edges show it.
 */
function showsEdges(r: Rec): boolean {
  if ((r.type !== NURBS_SURFACE && r.type !== SOLID_ADDITION) || !(r.children.some((c) => c.type === BODY) || isBareSurface(r.type, r.children))) return false;
  return !inSolid(r) && !drawnByOutlines(r);
}

/**
 * Whether a solid shows its edges (showsEdges) as one of its layer's own objects, held by nothing or by groups: one in a wall,
 * a roof, a slab or a plug-in is its 3D part, and what of that shows in plan is the holder's to say.
 */
export function edgesShowOnLayer(r: Rec): boolean {
  if (r.type !== NURBS_SURFACE && r.type !== SOLID_ADDITION) return false;
  let p = r.parent;
  while (p?.type === 11) p = p.parent;
  return (!p || p.type === LAYER) && showsEdges(r);
}

/**
 * A 3D placement, as a symbol instance's matrix holds it: the images of the x, y and z axes, then where the origin
 * goes, 12 numbers (p' = x·r0 + y·r1 + z·r2 + t).
 */
type Placement3 = readonly number[];

const IDENTITY3: Placement3 = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];

/** A symbol instance's 3D placement: its matrix, each axis scaled by the instance's own scale. */
export function instancePlacement3(d: Uint8Array): Placement3 {
  if (d.length < SYMBOL_MATRIX + 96) return IDENTITY3;
  const [sx, sy, sz] = instanceScale(d);
  const k = [sx, sx, sx, sy, sy, sy, sz, sz, sz, 1, 1, 1];
  return Array.from({ length: 12 }, (_, i) => f64(d, SYMBOL_MATRIX + 8 * i) * k[i]);
}

/** `inner` then `outer`: a point placed by inner, then by outer. */
export function composePlacement3(outer: Placement3, inner: Placement3): Placement3 {
  const out: number[] = [];
  // each of inner's rows (its axes, then its origin) carried by outer's axes; the origin also moved by outer's
  for (let row = 0; row < 4; row++) {
    const [x, y, z] = [inner[3 * row], inner[3 * row + 1], inner[3 * row + 2]];
    for (let col = 0; col < 3; col++) out.push(x * outer[col] + y * outer[3 + col] + z * outer[6 + col] + (row === 3 ? outer[9 + col] : 0));
  }
  return out;
}

/**
 * A mesh's plan lines (ObjectInfo.planLines) made the first time they are read, not when the index is built: a big import's
 * index is built at once, and a mesh's lines are read only when the plan draws or picks it. Read as before, the lines
 * are those meshPlan gives; a mesh with none reads as no planLines.
 */
function planLinesWhenRead(info: ObjectInfo, r: Rec): void {
  let made: Float64Array | null | undefined;
  Object.defineProperty(info, "planLines", {
    enumerable: true,
    configurable: true,
    get(): Float64Array | undefined {
      if (made === undefined) {
        const lines = meshPlan(r);
        made = lines?.length ? lines : null;
      }
      return made ?? undefined;
    },
    set(v: Float64Array | undefined) {
      made = v ?? null;
    },
  });
}

const placedMeshPlans = new WeakMap<Uint8Array, Map<string, Float64Array | null>>();

/**
 * A mesh's plan lines (meshPlan) as it shows placed by `p` (a symbol's mesh, placed by its instances): one that keeps
 * z upright (turned about z, moved, scaled or mirrored) is its own plan, in its own frame (`upright`: the plan
 * placement of `p` takes it to its place), shared by every such instance; one tilted is seen from above anew, placed.
 */
export function placedMeshPlan(r: Rec, p: Placement3): { lines: Float64Array; upright: boolean } | null {
  const size = Math.max(Math.hypot(p[0], p[1], p[2]), Math.hypot(p[3], p[4], p[5]), Math.hypot(p[6], p[7], p[8]));
  const tol = 1e-9 * (size || 1);
  if (Math.abs(p[2]) <= tol && Math.abs(p[5]) <= tol && Math.abs(p[6]) <= tol && Math.abs(p[7]) <= tol && Math.abs(p[8]) > tol) {
    const own = meshPlan(r);
    return own ? { lines: own, upright: true } : null;
  }
  const bytes = planBytes(r);
  let byPlace = placedMeshPlans.get(bytes);
  if (!byPlace) placedMeshPlans.set(bytes, (byPlace = new Map()));
  const key = p.join(",");
  let lines = byPlace.get(key);
  if (lines === undefined) byPlace.set(key, (lines = meshPlanThrough(r, p)));
  return lines ? { lines, upright: false } : null;
}

/** meshPlan's lines with the mesh's or solid's points placed by `place` first (none: as stored). */
export function meshPlanThrough(r: Rec, place: Placement3 | null): Float64Array | null {
  if (isBareSurface(r.type, r.children)) return wirePlanLines([surfaceWire(r.data)], place);
  if (r.type !== MESH) return solidPlanLines(r.children.filter((c) => c.type === BODY).map((c) => c.data), place);
  return meshPlanLines(r.data, r.children, place, MESH_PLAN_CREASE);
}

/**
 * Whether what holds a mesh leaves Top/Plan to show it: not a symbol or plug-in, or a group with a plan drawing of its own.
 * `drawn` keeps drawsPlan's answer for each group asked about while the records stay as they are (one walk of the object
 * index): without it, each of a group's meshes read all its members again, so a group of 30,000 meshes took 900 million reads.
 */
export function meshShowsInPlan(r: Rec, drawn?: Map<Rec, boolean>): boolean {
  for (let p = r.parent; p; p = p.parent) {
    if (SHOWS_ITS_OWN_PLAN.has(p.type)) return false;
    if (p.type === 11 && drawsPlan(p, drawn)) return false;
  }
  return true;
}

export const drawsPlan = (group: Rec, drawn?: Map<Rec, boolean>): boolean => {
  let known = drawn?.get(group);
  if (known === undefined) {
    known = group.children.some((c) => (c.type === 11 ? drawsPlan(c, drawn) : !SOLIDS.has(c.type) && shapeOf(c) !== null));
    drawn?.set(group, known);
  }
  return known;
};

export function shapeOf(r: Rec): Shape | null {
  let s = shapeCache.get(r.data);
  if (s === undefined) {
    try {
      s = decodeShape(r);
    } catch {
      s = null;
    }
    shapeCache.set(r.data, s);
  }
  return s;
}

/**
 * Shape of a record placed by `m` (symbol contents). Rectangles and arcs that
 * `m` would skew are traced as polygons.
 */
export function placedShape(r: Rec, m: Affine, upright = false): Shape | null {
  const s = placedWhole(r, m, upright);
  const trim = s && trims.get(m);
  return trim ? trimmedShape(s, trim) : s;
}

/** placedShape, whatever the record is a part of. */
function placedWhole(r: Rec, m: Affine, upright: boolean): Shape | null {
  const s = shapeOf(r);
  if (!s || isIdentity(m)) return s;
  const sweep = r.parent?.type === EXTRUDE && s.kind !== "text" && s.kind !== "locus" ? sweeps.get(m) : undefined;
  if (sweep) return sweptOutline(s, m, sweep);
  if (s.kind === "text") return upright ? uprightText(placedText(s, m), r, m) : placedText(s, m);
  try {
    // A profile's cached box can be stale (rectFrameIn settles it from the extrude it is in). The placed copy
    // is read with no extrude round it, so it is given the right box first, or it is drawn where the old one is.
    let src = r.data;
    const stale = staleRectBounds(r);
    if (stale) writeBBox((src = src.slice()), stale);
    const d = transformRecord(src, r.type, m);
    if (d) return decodeShape(new Rec(d));
  } catch {
    // unknown layout: fall back to mapping the outline
  }
  return outlineThrough(s, m);
}

/** how far an extrude on its side runs, in plan, by the placement frameView gives what it holds */
const sweeps = new WeakMap<Affine, Pt>();

/** What is left of a solid subtraction, in plan (the hull of its own box), and whether a part of it is one taken away. */
interface Trim {
  readonly box: readonly Pt[];
  readonly cutter: boolean;
}

/** what the parts of a subtraction show within, by the placement frameView gives what it and they hold */
const trims = new WeakMap<Affine, Trim>();

/**
 * Where plan puts what an extrude or solid `c` under `m` holds: its own frame (planFrame). An extrude on its side is
 * squashed flat by that, so the length it runs is kept for placedShape to draw; and what a subtraction is cut with can
 * reach far past what is left of it, so that is kept for placedShape to stop at.
 */
function frameView(c: Rec, m: Affine): Affine {
  const f = planFrame(c.data, c.type);
  if (!f) return m;
  const view = composeAffine(m, f);
  const over = trims.get(m);
  const left = planCut(c.data, c.type);
  // + 0: no −0, which the two languages would sort apart
  const box = left && hullOf(left.map((p) => applyAffine(m, p)).map((p) => ({ x: p.x + 0, y: p.y + 0 })));
  const cutter = over !== undefined && (over.cutter || isTakenAway(c));
  if (box && box.length >= 3) trims.set(view, { box: over ? clipToConvex(box, over.box) : box, cutter });
  else if (over) trims.set(view, { box: over.box, cutter });
  const run = planSweep(c.data, c.type);
  if (run) {
    const from = applyAffine(m, { x: 0, y: 0 });
    const to = applyAffine(m, run);
    sweeps.set(view, { x: to.x - from.x, y: to.y - from.y });
  }
  return view;
}

/** Whether a part of a solid is one a subtraction takes away: any but its first. */
function isTakenAway(c: Rec): boolean {
  const p = c.parent;
  return !!p && isSubtraction(p.data, p.type) && objectChildren(p)[0] !== c;
}

/** how far past what is left of a solid a part of it may reach and still be drawn whole, mm */
const TRIM_SLACK = 0.01;

/** The points of a closed outline inside a convex one (anticlockwise), cut along its sides. */
function clipToConvex(points: readonly Pt[], box: readonly Pt[]): Pt[] {
  let out = [...points];
  for (let k = 0; k < box.length && out.length > 0; k++) {
    const a = box[k];
    const b = box[(k + 1) % box.length];
    const side = (p: Pt): number => (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
    const from = out;
    out = [];
    for (let i = 0; i < from.length; i++) {
      const p = from[i];
      const q = from[(i + 1) % from.length];
      const dp = side(p);
      const dq = side(q);
      if (dp >= 0) out.push(p);
      if ((dp >= 0) !== (dq >= 0)) {
        const t = dp / (dp - dq);
        out.push({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t });
      }
    }
  }
  return out;
}

/** Twice the area a closed outline goes round, positive anticlockwise. */
function doubleArea(points: readonly Pt[]): number {
  let sum = 0;
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const q = points[(i + 1) % points.length];
    sum += p.x * q.y - q.x * p.y;
  }
  return sum;
}

/**
 * A part of a subtraction as plan shows it: whole when it stays within what is left of the solid, else cut off there. One
 * taken away that covers all that is left (a block that cut the top off) has no edge to show.
 */
function trimmedShape(s: Shape, trim: Trim): Shape | null {
  const round = s.kind === "arc" && Math.abs(s.sweepAngle ?? 360) >= 360;
  if (!s.closed && !round) return s;
  const { box } = trim;
  if (box.length < 3) return null;
  const points = round ? outlineThrough(s, IDENTITY).points : s.points;
  const inside = box.every((a, k) => {
    const b = box[(k + 1) % box.length];
    const slack = -TRIM_SLACK * Math.hypot(b.x - a.x, b.y - a.y);
    return points.every((p) => (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x) >= slack);
  });
  if (inside) return s;
  const cut = clipToConvex(points, box);
  const area = Math.abs(doubleArea(cut));
  const whole = doubleArea(box);
  if (cut.length < 3 || !(area > 1e-9 * whole) || (trim.cutter && area >= whole * (1 - 1e-6))) return null;
  return { kind: "polygon", points: cut, closed: true, bbox: bboxOfPoints(cut) };
}

/** A profile swept sideways, seen from above: the hull of its outline at both ends (exact for a convex profile). */
function sweptOutline(s: Shape, m: Affine, run: Pt): Shape {
  const near = outlineThrough(s, m).points;
  const points = hullOf([...near, ...near.map((p) => ({ x: p.x + run.x, y: p.y + run.y }))]);
  return { kind: "polygon", points, closed: true, bbox: bboxOfPoints(points) };
}

/** The convex hull of `points`, anticlockwise. */
function hullOf(points: readonly Pt[]): Pt[] {
  const sorted = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  const cross = (o: Pt, a: Pt, b: Pt): number => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const half = (pts: Pt[]): Pt[] => {
    const h: Pt[] = [];
    for (const p of pts) {
      while (h.length >= 2 && cross(h[h.length - 2], h[h.length - 1], p) <= 0) h.pop();
      h.push(p);
    }
    h.pop();
    return h;
  };
  return [...half(sorted), ...half([...sorted].reverse())];
}

/** One of the things a symbol definition draws (Model.symbolDrawables); `pdf` for a placed PDF's outline and page. */
interface SymbolDrawable {
  rec: Rec;
  shape: Shape;
  m: Affine;
  within: number[];
  pdf?: { plugin: Rec; placed: PlacedPdf };
}

/** Where the corners of a placed PDF page's picture are under `m`: bottom left, bottom right, top right, top left. */
function pageCorners(page: PlacedPage, frame: Rec, m: Affine): Pt[] {
  const b = shapeOf(frame)!.bbox!;
  const r = page.region;
  const at = (x: number, y: number): Pt => applyAffine(m, { x: b.x0 + x * (b.x1 - b.x0), y: b.y0 + y * (b.y1 - b.y0) });
  return [at(r.x0, r.y0), at(r.x1, r.y0), at(r.x1, r.y1), at(r.x0, r.y1)];
}

/** A placed PDF's page as an object of its own, from its outline's: a picture with no shadow or fill of its own. */
function pagePart(outline: ObjectInfo, page: PlacedPage, frame: Rec, m: Affine): ObjectInfo {
  const part: ObjectInfo = { ...outline, type: IMAGE, typeName: TYPE_NAMES[IMAGE], kind: "image", shape: pageShape(page, pageCorners(page, frame, m)) };
  delete part.name;
  delete part.shadow;
  delete part.fillMap;
  delete part.markers;
  return part;
}

/** A shape's outline (an arc sampled) carried through m, as a polygon. */
export function outlineThrough(s: Shape, m: Affine): Shape {
  let pts = s.points;
  if (s.kind === "arc" && s.center) {
    const sweep = s.sweepAngle ?? 360;
    pts = [];
    for (let i = 0; i <= 48; i++) {
      const a = (((s.startAngle ?? 0) + (sweep * i) / 48) * Math.PI) / 180;
      pts.push({ x: s.center.x + (s.rx ?? 0) * Math.cos(a), y: s.center.y + (s.ry ?? 0) * Math.sin(a) });
    }
  }
  const points = pts.map((p) => applyAffine(m, p));
  return { kind: "polygon", points, closed: s.closed || s.kind === "rect", bbox: bboxOfPoints(points) };
}

/**
 * How an object shows, from `own` (its class's visibility): a plug-in, symbol or viewport it sits in
 * whose class `vis` hides hides it too, and one it grays grays it. Inside one, an object in the None
 * class goes by the container alone.
 */
/**
 * What the containers an object sits in give it: a drop shadow it casts together with the rest of
 * their drawing, and the share of its fill and pen opacity a plug-in's own opacity leaves (a
 * plug-in at 65 % draws its cached drawing at 65 %, as the published sheets show).
 */
interface Held {
  readonly shadow?: DropShadow;
  readonly fill: number;
  readonly pen: number;
}

const HELD_NONE: Held = { fill: 1, pen: 1 };

export function hold(info: ObjectInfo, held: Held): void {
  if (held.shadow) info.shadow = held.shadow;
  const a = info.attrs;
  if (a && (held.fill < 1 || held.pen < 1)) {
    info.attrs = { ...a, fillOpacity: a.fillOpacity * held.fill, penOpacity: a.penOpacity * held.pen };
  }
}

export function withContainers(own: Visibility, obj: ObjectInfo, vis: (index: number) => Visibility | undefined): Visibility {
  if (!obj.inClasses) return own;
  return strictest([obj.className === NONE_CLASS ? "visible" : own, ...obj.inClasses.map(vis)]);
}

/** Hidden if any is, else grayed if any is, else visible. */
export function strictest(vs: readonly (Visibility | undefined)[]): Visibility {
  return vs.includes("hidden") ? "hidden" : vs.includes("grayed") ? "grayed" : "visible";
}

/**
 * A decoded shape carried through m (a plan viewport's placement, for export). Arcs stay arcs
 * when m turns, scales evenly and keeps their axes upright (or they are circles); otherwise
 * they become polygons.
 */
export function mapShape(s: Shape, m: Affine): Shape {
  if (isIdentity(m)) return s;
  if (s.kind === "text") return placedText(s, m);
  const mapBox = (b: BBox | null) =>
    b && bboxOfPoints([applyAffine(m, { x: b.x0, y: b.y0 }), applyAffine(m, { x: b.x1, y: b.y1 }), applyAffine(m, { x: b.x0, y: b.y1 }), applyAffine(m, { x: b.x1, y: b.y0 })]);
  if (s.kind === "arc" && s.center && s.rx !== undefined) {
    const k = Math.hypot(m.a, m.b);
    const even = m.a * m.d - m.b * m.c > 0 && Math.abs(m.a - m.d) <= 1e-9 * k && Math.abs(m.b + m.c) <= 1e-9 * k;
    const ry = s.ry ?? s.rx;
    if (!even || (Math.abs(m.b) > 1e-9 * k && Math.abs(Math.abs(s.rx) - Math.abs(ry)) > 1e-9 * Math.abs(s.rx))) return outlineThrough(s, m);
    const turn = (Math.atan2(m.b, m.a) * 180) / Math.PI;
    return { ...s, center: applyAffine(m, s.center), rx: s.rx * k, ry: ry * k, startAngle: (s.startAngle ?? 0) + turn, bbox: mapBox(s.bbox) };
  }
  const points = s.points.map((p) => applyAffine(m, p));
  const k = Math.sqrt(Math.abs(m.a * m.d - m.b * m.c));
  const vertices = s.vertices?.map((v) => ({ ...v, p: applyAffine(m, v.p), radius: v.radius * k }));
  if (s.page && s.corners) return pageShape(s.page, s.corners.map((p) => applyAffine(m, p)));
  return { ...s, points, ...(vertices ? { vertices } : {}), bbox: points.length ? bboxOfPoints(points) : mapBox(s.bbox) };
}

/** A placed PDF page as a picture with its corners at `corners`; its PNG is there to read while withHeldImages runs. */
function pageShape(page: PlacedPage, corners: Pt[]): Shape {
  return {
    kind: "image",
    points: [],
    closed: false,
    bbox: bboxOfPoints(corners),
    imageMime: "image/png",
    page,
    corners,
    get image(): Uint8Array | undefined {
      return drawnPage(page);
    },
  };
}

/** A shape's outline and box, for placedPdf.ts: a circle's or an oval's outline sampled. */
function outlineOf(r: Rec): { points: readonly Pt[]; bbox: BBox } | null {
  const s = shapeOf(r);
  if (!s?.bbox) return null;
  return { points: s.kind === "arc" ? outlineThrough(s, IDENTITY).points : s.points, bbox: s.bbox };
}

/**
 * Text placed by `m`: unlike the Scale command, which keeps text sizes, a scaled
 * symbol or a viewport's drawing shows its text scaled with it.
 */
export function placedText(s: Shape, m: Affine): Shape {
  const k = Math.sqrt(Math.abs(m.a * m.d - m.b * m.c));
  const b = s.bbox;
  const corners = b
    ? [
        { x: b.x0, y: b.y0 },
        { x: b.x1, y: b.y0 },
        { x: b.x1, y: b.y1 },
        { x: b.x0, y: b.y1 },
      ].map((p) => applyAffine(m, p))
    : [];
  return {
    ...s,
    anchor: s.anchor && applyAffine(m, s.anchor),
    textSize: s.textSize !== undefined ? s.textSize * k : undefined,
    textAngle: (s.textAngle ?? 0) + (Math.atan2(m.b, m.a) * 180) / Math.PI,
    bbox: corners.length ? bboxOfPoints(corners) : s.bbox,
  };
}

/**
 * Text in a plug-in reads the right way up, as Vectorworks draws it: placed turned past 90° (up to
 * 270°), as a tag on a plug-in turned half a turn is, it turns half a turn about its box's centre.
 */
export function uprightText(t: Shape, r: Rec, m: Affine): Shape {
  const turn = (((t.textAngle ?? 0) % 360) + 360) % 360;
  if (turn <= 90 + 1e-6 || turn > 270 + 1e-6 || !t.anchor) return t;
  const corners = textCorners(readTextFrame(r.data, t.text ?? "")).map((p) => applyAffine(m, p));
  const c = { x: corners.reduce((s, p) => s + p.x, 0) / 4, y: corners.reduce((s, p) => s + p.y, 0) / 4 };
  return { ...t, anchor: { x: 2 * c.x - t.anchor.x, y: 2 * c.y - t.anchor.y }, textAngle: (t.textAngle ?? 0) - 180 };
}

/** The centre of a text's box when, in a plug-in, it would be drawn turned half a turn about it to read the right way up (see uprightText); null otherwise. */
export function upsideDownText(r: Rec): { x: number; y: number } | null {
  const t = r.type === 10 ? shapeOf(r) : null;
  const u = t && uprightText(t, r, IDENTITY);
  if (!t?.anchor || !u?.anchor || u === t) return null;
  return { x: (t.anchor.x + u.anchor.x) / 2, y: (t.anchor.y + u.anchor.y) / 2 };
}

export function unionShapeBox(box: BBox | null, s: Shape): BBox | null {
  const b = s.bbox ?? bboxOfPoints(s.points);
  if (!b) return box;
  if (!box) return { ...b };
  return { x0: Math.min(box.x0, b.x0), y0: Math.min(box.y0, b.y0), x1: Math.max(box.x1, b.x1), y1: Math.max(box.y1, b.y1) };
}

// ---- worksheet images -------------------------------------------------------

/** A worksheet image's ObjectInfo.worksheet, when its record can be read. */
export function worksheetOf(r: Rec): { worksheet?: number } {
  const placed = readWorksheetImage(r.data);
  return placed ? { worksheet: placed.worksheet } : {};
}

/** How a worksheet image's cell fills draw: solid, with no pen. */
export const WORKSHEET_FILL: Attributes = {
  lineStyle: 2,
  lineWeight: 0,
  fillPattern: 1,
  fillFore: 0,
  fillBack: 0,
  penFore: 0,
  penBack: 0,
  fillOpacity: 100,
  penOpacity: 0,
};
/** Palette index of black, which cell texts are drawn in (their own colour isn't decoded). */
const BLACK = 255;
export const WORKSHEET_TEXT: Attributes = { ...WORKSHEET_FILL, fillPattern: 0, penFore: BLACK, penOpacity: 100 };
/** Space between a cell's edge and its text, points. */
const CELL_PAD = 3;
/** Average character width of the worksheet font in ems, for wrapping text to a cell. */
const CHAR_WIDTH = 0.5;

export function mapBox(m: Affine, b: BBox): BBox | null {
  return bboxOfPoints([applyAffine(m, { x: b.x0, y: b.y0 }), applyAffine(m, { x: b.x1, y: b.y1 })]);
}

export function rectShape(x0: number, y0: number, x1: number, y1: number, m: Affine): Shape {
  const points = [
    { x: x0, y: y0 },
    { x: x1, y: y0 },
    { x: x1, y: y1 },
    { x: x0, y: y1 },
  ].map((p) => applyAffine(m, p));
  return { kind: "rect", points, closed: true, bbox: bboxOfPoints(points) };
}

/** Words of `text` in lines of at most `width` characters (a longer word gets a line to itself). */
export function wrapText(text: string, width: number): string[] {
  const out: string[] = [];
  for (const para of text.split(/\r\n|\r|\n/)) {
    let line = "";
    for (const word of para.split(" ")) {
      if (line && line.length + 1 + word.length > width) {
        out.push(line);
        line = word;
      } else line = line ? `${line} ${word}` : word;
    }
    out.push(line);
  }
  return out;
}

/** A cell's text, justified in the cell (x0..x1, y0..y1 on the sheet before `m`) as its format says. */
export function worksheetText(cell: WorksheetCell, x0: number, y0: number, x1: number, y1: number, k: number, m: Affine): Shape {
  const size = cell.size * k;
  const pad = CELL_PAD * k;
  const hAlign = cell.align === "center" ? 2 : cell.align === "right" ? 3 : 1;
  const x = hAlign === 2 ? (x0 + x1) / 2 : hAlign === 3 ? x1 - pad : x0 + pad;
  const lines = cell.wrap ? wrapText(cell.text, Math.max(1, (x1 - x0 - 2 * pad) / (CHAR_WIDTH * size))) : undefined;
  const cellBox = rectShape(x0, y0, x1, y1, m).bbox;
  return {
    kind: "text",
    points: [],
    closed: false,
    bbox: cellBox,
    text: cell.text,
    ...(lines ? { lines } : {}),
    anchor: applyAffine(m, { x, y: (y0 + y1) / 2 }),
    textSize: size * Math.hypot(m.a, m.b),
    textAngle: (Math.atan2(m.b, m.a) * 180) / Math.PI,
    hAlign,
    vAlign: 3,
    ...(cell.bold ? { bold: true } : {}),
    ...(cell.italic ? { italic: true } : {}),
  };
}

// ---- viewports --------------------------------------------------------------
//
// A viewport (122) on a sheet layer caches its drawing as groups of ordinary
// objects in the coordinates of its view (design-layer coordinates for a plan,
// the section plane's for a section or elevation, rotation already applied).
// Its annotations and crop are groups too, in sheet coordinates times the
// scale, with no shift; an aux record in each group says which it is
// (geometry.ts onViewportSheet). The record holds:
//   +0x68  f64 x 4  its box on the sheet: top, left, bottom, right (mm)
//   +0x8c  f64 x 4  rotation of the view (cos, -sin, sin, cos at +0x8c/94/a4/ac)
//   +0xd4  f64 x 2  shift: view point p lands on the sheet at (p + shift) / scale
//   +0x2cc f64      scale (48 for 1:48); +0x2de in 2025 files, +0x2e4 in 2026
// so the objects inside are drawn shifted, at 1/scale, and cropped to the box
// (layout constants in geometry.ts). Moving a viewport moves its box and its
// shift, and its annotations and crop by the move times the scale; the drawing
// inside stays in view coordinates.
//
// A plan viewport (identity view matrix) caches only its annotations: the
// drawing itself is its design layers, drawn live. Near the end of the record
// it lists the layers it shows and the classes whose visibility it sets, by
// name index, with the usual visibility codes (geometry.ts viewportLists). The
// plan can be turned: +0x8c holds a 3x3 2D transform, design -> view, in row
// vectors as symbol matrices are.

/** A viewport's box on the sheet. */
/** model_gather.rs's viewportIds operation (a held drawing's viewport GUIDs, one list per layer id asked for). */
const VIEWPORT_IDS_OP = 1106;
/** model_resources_list.rs's resources (1110), model_gather.rs's lineTypes (1104), model_viewports.rs's viewports (1100)
 * the first build of each cached list, on a held drawing whose tree is built (heldFirst). viewportStyles (1101) answers
 * every sheet of the drawing at its first call (see viewportStyles). */
const RESOURCES_OP = 1110;
/** model_resources_list.rs's resources in record order (1121, sorted here for a non-ASCII name table) and formatDef (1122). */
const RESOURCES_IN_RECORD_ORDER_OP = 1121;
const FORMAT_DEF_OP = 1122;
/** model_resources_list.rs's recordFormats before its sort (1123): the plain record formats of the held drawing, in record order. */
const RECORD_FORMATS_OP = 1123;
const LINE_TYPES_OP = 1104;
/** held_reads.rs: textureUses(index) (1124), stories (1125), symbolDefs sorted as localeCompare sorts printable ASCII names (1126)
 * and in record order for the TypeScript to sort (1127). */
const TEXTURE_USES_OP = 1124;
/** xray.rs's op 1136: File X-ray's analysis of the held drawing (analyse.ts), answered whole */
const XRAY_OP = 1136;
const STORIES_OP = 1125;
const SYMBOL_DEFS_ASCII_OP = 1126;
const SYMBOL_DEFS_OP = 1127;
/** held_reads.rs: lights3d (1128), the plain lights of a drawing with no plug-in light or lighting device holding one. */
const LIGHTS3D_OP = 1128;
/**
 * held_reads.rs: worksheetRows (1129) of a worksheet, read from the held records (worksheet.rs's read_worksheet_flat
 * walk, any worksheet: the module wins first and warm with a database row too). (Its worksheetContents as objects, 1130,
 * is checked and not routed: an object a cell costs more to cross than readWorksheetContents takes here. The flat answer,
 * 1132, is routed: WORKSHEET_CONTENTS_FLAT_OP.)
 */
const WORKSHEET_ROWS_OP = 1129;
/**
 * The filled table entries (worksheet.ts's sheetEntriesFilled) from which worksheetContents is read in the module (op
 * 1132). Timed 2026-12-18 on opt-held-floor, TypeScript / module µs, warm (two runs each, one process per sheet):
 * 36 (Ladybug sample's sheet) 4.2 / 4.0 and 3.6 / 3.8 (a tie), 210 14.1 / 8.9 and 24.2 / 15.4, 240 23.6 / 16.6 and
 * 18.0 / 13.0, 765 74.2 / 34.8 and 63.0 / 30.2, made-up 4 columns of 4 rows (25 entries) 5.2 / 3.8 and 5.1 / 3.7,
 * 8 rows (45) 10.5 / 5.7 and 11.1 / 6.0, 12 rows (65) 14.5 / 6.9 and 17.7 / 8.4. First call after warmHere, fresh
 * processes, TypeScript / module µs: 36 508 to 617 / 72 to 201, 210 660 to 975 / 110 to 160, 240 711 to 770 / 129 to
 * 189, 765 1055 to 1173 / 161 to 243, 25 424 to 520 / 133 to 154, 45 549 to 725 / 84 to 109, 65 620 to 699 / 124 to
 * 149. Below 20 entries the module's fixed cost per call (about 0.45 µs of crossing) is more than the TypeScript walk
 * (10 to 15 entries were 1.1 to 1.9 times slower warm in the earlier runs; not re-timed in this table).
 */
const WORKSHEET_CONTENTS_MIN_ENTRIES = 20;
/** held_reads.rs: the camera records' indexes (1131), for cameras' walk. */
const CAMERA_RECS_OP = 1131;
/**
 * Records from which cameras' walk goes to the module (after the editor's warm-up, first call TypeScript / module: 284
 * records 0.14 / 0.22 ms, 526 records 0.71 / 0.21, 18,240 0.72 / 0.41, 147,423 8.1 / 2.8).
 */
const CAMERA_RECS_MIN_RECORDS = 512;
/** The records from which textureUses, stories and lights3d are read on the module's copy. Below it (the sample Entertainment
 * Modeling, 75 records, and BeamAngles, 87) the call's own cost is more than the TypeScript walk: textureUses 1.15 µs
 * against 0.96 µs warm... measured on the held copy 2026-12-15 (RUST-COVERAGE.md). A drawing's first read is the TypeScript's there. */
const HELD_READS_MIN_RECORDS = 256;
/** resources() goes to the module from this many records. The module's fixed cost per call (about 2 µs for the call and the
 * held read, and about 1 µs per resource to build and decode each answer object, the TypeScript's own cost per resource) is
 * paid in full on the module's path, while the TypeScript's walk costs about 12 ns a record. Measured 2026-12-16 in fresh
 * Node processes, TypeScript against the module path: 284 records and 1 resource 3.4 against 5.0 µs; 718 and 16 resources
 * 14.4 against 26.6; 914 and 16, 15.8 against 26.4; bedlam-v2 (18,240 records, 319 resources) 438 against 465; 26,345
 * records and 45 resources 287 against 70; 35,142 and 147, 473 against 205; 147,423 and 116, 1,759 against 1,079. */
const RESOURCES_HELD_MIN_RECORDS = 2048;
/** formatDef goes to the module from this many records (its table is what the TypeScript builds on the first call):
 * 284 records 1.9 µs against the module's 5.1, 526 records 42 against 11 (fresh Node processes, 2026-12-16). */
const FORMAT_DEF_HELD_MIN_RECORDS = 512;
const VIEWPORTS_OP = 1100;
const VIEWPORT_STYLES_OP = 1101;
/** model_gather.rs's holdsParts (1108): whether any record of a held drawing holds a part still in its file. */
const HOLDS_PARTS_OP = 1108;
/** The records from which holdsParts is read on the module's copy (below it the TypeScript's scan is the faster). */
const HOLDS_PARTS_MIN_RECORDS = 512;
/** A body op 941's walk met undecoded (model3d_walk.rs's queued_value): its record, its Parasolid section's range, box and area. */
interface WalkQueued {
  index: number;
  start: number;
  end: number;
  box: { min: number[]; max: number[] };
  area: number;
}

/**
 * held_reads.rs's op 1132: worksheetContents (op 1130's answer) flat, decoded by contentsOfFlat: one object a cell cost
 * more to cross than readWorksheetContents takes.
 */
export const WORKSHEET_CONTENTS_FLAT_OP = 1132;

/** Op 1132's answer as readWorksheetContents gives it (worksheet.rs's read_worksheet_contents_flat has its layout). */
export function contentsOfFlat(answer: unknown): WorksheetContents | null {
  if (!Array.isArray(answer)) return null;
  const [n, text] = answer as [Float64Array, string];
  let p = n[3]!;
  const name = text.slice(0, p);
  const rows = n[4]!;
  const database: boolean[] = [];
  for (let r = 0; r < rows; r++) database.push(n[5 + r] === 1);
  let k = 5 + rows;
  const count = n[k++]!;
  const cells: SheetCell[] = [];
  for (let i = 0; i < count; i++, k += 6) {
    const len = n[k + 5]!;
    cells.push({ row: n[k]!, col: n[k + 1]!, kind: SHEET_KINDS[n[k + 2]!]!, display: text.slice(p, p + len), value: n[k + 3] ? n[k + 4]! : null });
    p += len;
  }
  return { index: n[0]!, name, cols: n[1]!, rows: n[2]!, database, cells };
}

/**
 * held_reads.rs's op 1133: readWorksheet's grid flat (worksheet.rs's read_worksheet_flat), decoded by gridOfFlat: one object
 * a cell cost more to cross than readWorksheet takes.
 */
export const WORKSHEET_GRID_FLAT_OP = 1133;

/** The aligns by op 1133's align number */
const GRID_ALIGNS = ["left", "center", "right"] as const;

/** Op 1133's answer as readWorksheet's WorksheetGrid (null for null). */
export function gridOfFlat(answer: unknown): WorksheetGrid | null {
  if (!Array.isArray(answer)) return null;
  const [n, text] = answer as [Float64Array, string];
  const cols = n[0]!;
  const rows = n[1]!;
  const colWidths: number[] = [];
  for (let c = 0; c < cols; c++) colWidths.push(n[2 + c]!);
  const rowHeights: number[] = [];
  for (let r = 0; r < rows; r++) rowHeights.push(n[2 + cols + r]!);
  let k = 2 + cols + rows;
  let p = n[k++]!;
  const name = text.slice(0, p);
  const count = n[k++]!;
  const cells: WorksheetCell[] = [];
  for (let i = 0; i < count; i++, k += 9) {
    const len = n[k + 8]!;
    const flags = n[k + 6]!;
    const fill = n[k + 7]!;
    cells.push({
      row: n[k]!,
      col: n[k + 1]!,
      rowSpan: n[k + 2]!,
      colSpan: n[k + 3]!,
      text: text.slice(p, p + len),
      align: GRID_ALIGNS[n[k + 4]!]!,
      size: n[k + 5]!,
      bold: (flags & 1) !== 0,
      italic: (flags & 2) !== 0,
      wrap: (flags & 4) !== 0,
      fill: fill < 0 ? null : fill,
    });
    p += len;
  }
  return { name, colWidths, rowHeights, cells };
}

/**
 * model_resources_list.rs's op 1134: Model.formulaRecords before its sort, flat (formula_records_flat has its layout):
 * the TypeScript walks every record for the record formats on each call.
 */
const FORMULA_RECORDS_OP = 1134;

/** held_reads.rs's op 1135: symbolShapes on the held drawing. */
const SYMBOL_SHAPES_OP = 1135;

/** model_recalc.rs's op 1184: Model.checkWorksheetFormula on the held drawing. */
const CHECK_FORMULA_OP = 1184;

/** Op 1134's answer as formulaRecords' list, in record order. */
function formulaRecordsOfFlat(answer: unknown): { name: string; plugin: boolean; fields: string[] }[] {
  const [n, text] = answer as [Float64Array, string];
  const out: { name: string; plugin: boolean; fields: string[] }[] = [];
  let k = 1;
  let p = 0;
  for (let i = 0; i < n[0]!; i++) {
    const plugin = n[k++] === 1;
    const len = n[k++]!;
    const name = text.slice(p, p + len);
    p += len;
    const count = n[k++]!;
    const fields: string[] = [];
    for (let f = 0; f < count; f++) {
      const fl = n[k++]!;
      fields.push(text.slice(p, p + fl));
      p += fl;
    }
    out.push({ name, plugin, fields });
  }
  return out;
}

/** SheetCell's kinds by op 1132's kind number */
const SHEET_KINDS = ["text", "number", "formula"] as const;

/** A model_reads.rs answer with bodies that wait for their Parasolid faces ({a, q}); without any, the answer comes alone. */
function isWaiting(out: unknown): out is { a: unknown; q: WalkQueued[] } {
  return out !== null && typeof out === "object" && "q" in out;
}

/** model3d_walk.rs's op 941: the design layers' 3D walked in the module, kept by object (model3dInModule) */
const BUILD_KEPT_OP = 941;
/** model_recalc.rs's recalcWorksheets operation (the session's recalculateWorksheets on a held drawing). */
const RECALC_WORKSHEETS_OP = 1093;
const WORKSHEET_LIVE_OP = 1183;
/** pdf_write/gather.rs's exportPdf operation (the pdf package's exportPdf on a held drawing). */
const EXPORT_PDF_OP = 1113;
/** held_doc.rs's writeHeld (707): the .vwx file of a held drawing, written from the module's copy of its records */
const WRITE_HELD_OP = 707;
/** svg_held.rs's exportSvgParts operation (the svg package's exportSvgParts on a held drawing). */
const EXPORT_SVG_OP = 1114;
/** dxf_held.rs's exportDxfParts operation (the dxf package's exportDxfParts on a held drawing, phase 1). */
/** dxf_held.rs's op 1117: op 1115's export, with the bodies its 3D walk met undecoded for the editor to queue */
const EXPORT_DXF_OP = 1117;
/** model_index.rs's op 1092: builds and keeps the object index of every layer of a held drawing, answering its counts */
const INDEX_COUNTS_OP = 1092;
/** model_index.rs's op 1471 (layer_objects): every layer's walk for the object index's whole build, flat, from the held copy */
const LAYER_OBJECTS_OP = 1471;
/** gather.rs's op 1095: builds and keeps the PDF export's index of every layer (exportPdf and layersPage warm this, not 1092) */
const PDF_INDEX_COUNTS_OP = 1095;
/** One step of an export's warm-up, for an idle moment of its own, and the step after it (none when it was the last). */
export type WarmStep = () => WarmStep | undefined;
/** pdf_write/gather.rs's layersPage operation (the pdf package's layersPage, the Export EPSF and metafile page, on a held drawing). */
const LAYERS_PAGE_OP = 1116;

export function viewportBox(d: Uint8Array): BBox | null {
  if (d.length < VIEWPORT_BOX + 32) return null;
  const [top, left, bottom, right] = [0, 8, 16, 24].map((k) => f64(d, VIEWPORT_BOX + k));
  if (![top, left, bottom, right].every(Number.isFinite)) return null;
  return { x0: Math.min(left, right), y0: Math.min(top, bottom), x1: Math.max(left, right), y1: Math.max(top, bottom) };
}

/** How a viewport places its drawing (m) and its annotations and crop (sheet), and its box. */
export function viewportPlacement(r: Rec): { m: Affine; sheet: Affine; clip: BBox } | null {
  const d = r.data;
  const scale = viewportScale(d);
  const clip = viewportBox(d);
  if (scale === null || !clip || d.length < VIEWPORT_SHIFT + 16) return null;
  const sx = f64(d, VIEWPORT_SHIFT);
  const sy = f64(d, VIEWPORT_SHIFT + 8);
  return {
    m: { a: 1 / scale, b: 0, c: 0, d: 1 / scale, e: Number.isFinite(sx) ? sx / scale : 0, f: Number.isFinite(sy) ? sy / scale : 0 },
    sheet: { a: 1 / scale, b: 0, c: 0, d: 1 / scale, e: 0, f: 0 },
    clip,
  };
}

/**
 * What a viewport's drawing is cropped to: the outline of its crop object (placed on the sheet by
 * `sheet`), or its box when it has none. The box takes in the crop and the annotations, so a box
 * smaller than the crop (Rodeo wrote those until 2026-12-21) doesn't cut the crop.
 */
export function viewportCrop(r: Rec, sheet: Affine, box: BBox): Clip {
  for (const g of objectChildren(r)) {
    if (!isViewportCrop(g)) continue;
    for (const c of objectChildren(g)) {
      const outline = placedShape(c, sheet)?.points ?? [];
      const b = outline.length >= 3 ? bboxOfPoints(outline) : null;
      if (!b) continue;
      return { x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1, outline };
    }
  }
  return box;
}

/**
 * A plan viewport's rotation, design -> view coordinates (identity when unreadable). Row vectors,
 * as symbol matrices: x' = x·m00 + y·m10 + m20.
 */
export function viewportRotation(d: Uint8Array): Affine {
  if (VIEWPORT_ROTATION + 72 > d.length) return IDENTITY;
  const at = (row: number, col: number) => f64(d, VIEWPORT_ROTATION + 24 * row + 8 * col);
  const m = { a: at(0, 0), b: at(0, 1), c: at(1, 0), d: at(1, 1), e: at(2, 0), f: at(2, 1) };
  const ok = Object.values(m).every(Number.isFinite) && Math.abs(m.a * m.d - m.b * m.c - 1) < 1e-6;
  return ok ? m : IDENTITY;
}

// ---- design-layer viewports -------------------------------------------------
//
// A design-layer viewport (DLVP) is a plug-in object (86) whose parameters are
// of the format "NNA_DesignLayerViewport": it shows layers on a design layer,
// placed by its matrix (+0xf0, as any plug-in places its drawing, z included).
// The layers are another file's, copied into this one as hidden layers of kind
// 3 named "NNA#<n>_<layer>", or this file's own. After its aux records it holds
// one type-29 record per layer it shows, which names the layer at +0xec (u32
// name index). Its aux record tagged "TVLD" lists the layers and classes it
// sets: u16 layer and class counts at +0x5a and +0x5c, then from +0x72 one
// 8-byte entry each as a plan viewport's list has them (u32 name index, i16
// visibility, u16 flags).

/** a design-layer viewport's entry for one layer it shows */
const DLVP_LAYER = 29;
/** u32 name index of the layer, in a DLVP_LAYER record */
const DLVP_LAYER_NAME = 0xec;
/** the aux record listing a design-layer viewport's layers and classes, by its tag at +0x50 */
const DLVP_LIST_TAG = "TVLD";
const DLVP_LIST_LAYERS = 0x5a;
const DLVP_LIST_CLASSES = 0x5c;
const DLVP_LIST_ENTRIES = 0x72;
/** design-layer viewports showing layers that hold more of them, at most */
const MAX_DLVP_DEPTH = 4;
const AUX = 76;
const GROUP = 11;
const LINE = 2;
const IMAGE = 14;
/** a roof object (its faces are slabs, 71, beneath it) */
const ROOF = 83;
const DIMENSION = 63;

/** Whether `r` is a design-layer viewport: a plug-in object holding layer entries. */
export function isDesignLayerViewport(r: Rec): boolean {
  return r.type === PLUGIN && r.children.some((c) => c.type === DLVP_LAYER);
}

/** The name indexes of the layers a design-layer viewport has entries for. */
export function dlvpLayerNames(r: Rec): number[] {
  return r.children.filter((c) => c.type === DLVP_LAYER && c.data.length >= DLVP_LAYER_NAME + 4).map((c) => u32(c.data, DLVP_LAYER_NAME));
}

/** A design-layer viewport's layer and class list, by name index (raw visibility codes); empty when it has none. */
export function dlvpList(r: Rec): { layers: Map<number, number>; classes: Map<number, number> } {
  const out = { layers: new Map<number, number>(), classes: new Map<number, number>() };
  const d = r.children.find((c) => c.type === AUX && readAscii(c.data, 0x50, 0x54) === DLVP_LIST_TAG)?.data;
  if (!d || d.length < DLVP_LIST_ENTRIES) return out;
  const layers = u16(d, DLVP_LIST_LAYERS);
  const classes = u16(d, DLVP_LIST_CLASSES);
  if (DLVP_LIST_ENTRIES + (layers + classes) * VIEWPORT_ENTRY_SIZE !== d.length) return out;
  for (let i = 0; i < layers + classes; i++) {
    const o = DLVP_LIST_ENTRIES + i * VIEWPORT_ENTRY_SIZE;
    (i < layers ? out.layers : out.classes).set(u32(d, o + VIEWPORT_ENTRY_NAME), i16(d, o + VIEWPORT_ENTRY_VISIBILITY));
  }
  return out;
}

export function unionBox(a: BBox, b: BBox): BBox {
  return { x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) };
}

/** What two viewports, one inside the other, make of a layer they both show. */
export function bothShow(a: Visibility, b: Visibility): Visibility {
  return a === "hidden" || b === "hidden" ? "hidden" : a === "grayed" || b === "grayed" ? "grayed" : "visible";
}

// ---- tree helpers -----------------------------------------------------------

/** Number of leading children that are attached data rather than objects.
 *  A child list is: aux records (the last one has next=0), then objects (all
 *  next != 0), then a terminator (type 0, next=0) for containers. */
export function auxCount(parent: Rec): number {
  const ch = parent.children;
  for (let i = 0; i < ch.length; i++) {
    if (!hasNextOf(ch[i])) return ch[i].type === 0 ? 0 : i + 1;
  }
  return 0;
}

/** Types that are drawn or hold drawn children. Symbol definitions and
 *  plug-in objects keep some of their geometry (groups) in the aux part of
 *  their child list, so these count as objects wherever they appear. */
const DRAWN = new Set([2, 3, 5, 6, 10, 11, 14, 15, 21, 86]);

/** What the object index reads from the records a mesh holds (meshKids). */
interface MeshKids {
  /** its faces' classes, as AddObject takes them */
  readonly faces: Int32Array;
  /** whether its faces are the only objects it holds, so nothing in it is listed */
  readonly onlyFaces: boolean;
  /** its fill mapping record, when it has one */
  readonly fillMapping: Rec | undefined;
  /** whether it has a drop shadow record */
  readonly shadow: boolean;
}

/**
 * What the index reads from a mesh's records, kept while they are the same (a record's list of children is made anew when any
 * of them changes, never changed in place): an edit of one member of a group reads every member again, and an imported
 * model's meshes hold thousands of faces each (moving one of 342 records on a drawing of 1.27 million: 100 ms, 2026-12-22).
 */
const meshKidsKept = new WeakMap<readonly Rec[], MeshKids>();
const NO_PAIRS = new Int32Array(0);

function meshKids(mesh: Rec): MeshKids {
  let got = meshKidsKept.get(mesh.children);
  if (!got) {
    const objects = objectChildren(mesh);
    const faces = objects.filter((f) => f.type === MESH_FACE);
    got = {
      faces: faces.length ? classPairs(faces) : NO_PAIRS,
      onlyFaces: faces.length === objects.length,
      fillMapping: mesh.children.find((c) => c.type === FILL_MAPPING),
      shadow: mesh.children.some((c) => c.type === DROP_SHADOW),
    };
    // (the empty list is one for every record that holds nothing)
    if (mesh.children.length) meshKidsKept.set(mesh.children, got);
  }
  return got;
}

/** Child objects of a record (no aux data, no terminator). */
export function objectChildren(parent: Rec): Rec[] {
  const k = auxCount(parent);
  return parent.children.filter((c, i) => c.type !== 0 && (i >= k || DRAWN.has(c.type)));
}

/**
 * objectChildren(parent) of those at the records [from, to), found by where they are among its children. Null when the
 * child that ends the aux part (auxCount) is not before the record `stable`: an edit from there on could have moved
 * where the aux part ends, and so which of the children outside [from, to) are objects.
 */
export function objectChildrenIn(parent: Rec, from: number, to: number, stable = Infinity): Rec[] | null {
  const ch = parent.children;
  let e = 0;
  while (e < ch.length && ch[e].hasNext) e++;
  if (e >= ch.length || ch[e].index >= stable) return null;
  let i = 0;
  let hi = ch.length;
  while (i < hi) {
    const mid = (i + hi) >>> 1;
    if (ch[mid].index < from) i = mid + 1;
    else hi = mid;
  }
  const out: Rec[] = [];
  if (i >= ch.length || ch[i].index >= to) return out;
  const k = ch[e].type === 0 ? 0 : e + 1;
  for (; i < ch.length && ch[i].index < to; i++) {
    const c = ch[i];
    if (c.type !== 0 && (i >= k || DRAWN.has(c.type))) out.push(c);
  }
  return out;
}

/** The record and its object descendants (skipping aux data and terminators). */
export function* objectWalk(rec: Rec): Generator<Rec> {
  yield rec;
  for (const c of objectChildren(rec)) yield* objectWalk(c);
}

/** Stream index of the last record in `rec`'s subtree. */
export function subtreeEnd(rec: Rec): number {
  let r = rec;
  while (r.children.length) r = r.children[r.children.length - 1];
  return r.index;
}

export function readStr(d: Uint8Array, off: number): [string, number] {
  const n = u32(d, off);
  return [readUtf16(d, off + 4, n), off + 4 + n];
}

/** readStr, or null when the string doesn't fit in the record `d`. */
export function fitStr(d: Uint8Array, off: number): [string, number] | null {
  if (off < 0 || off + 4 > d.length) return null;
  const n = u32(d, off);
  if (off + 4 + n > d.length) return null;
  return [readUtf16(d, off + 4, n), off + 4 + n];
}

/**
 * A layer record's name and title, read without going past the record. A name that doesn't fit is
 * null (the layer is then called "Layer n"); a title that doesn't fit is "". `end` is where the
 * title ends, null when either doesn't fit (a record that can't be rewritten safely).
 */
export function layerTexts(d: Uint8Array): { name: string | null; title: string; end: number | null } {
  const name = fitStr(d, layerNameAt(d));
  // a layer is never called "": an empty name is what zeroed bytes read as
  if (!name || name[0] === "") return { name: null, title: "", end: null };
  const title = fitStr(d, name[1]);
  return { name: name[0], title: title?.[0] ?? "", end: title ? title[1] : null };
}

/** How far a plug-in object is turned, degrees. */
export function turnOf(r: Rec): number {
  const own = r.type === PLUGIN ? readPluginMatrix(r.data) : readInstanceMatrix(r.data);
  return (Math.atan2(own.b, own.a) * 180) / Math.PI;
}

/** Where a symbol instance's or plug-in object's insertion point lies, its matrix's offset placed by `m`. */
export function insertionOf(r: Rec, m: Affine): Pt {
  const own = r.type === PLUGIN ? readPluginMatrix(r.data) : readInstanceMatrix(r.data);
  return applyAffine(m, { x: own.e, y: own.f });
}

export function kindOf(type: number, shape: Shape | null): ObjectInfo["kind"] {
  // a 3D polygon's plan outline isn't a 2D polygon to edit as one, nor a NURBS curve's (111) a polyline
  if (shape && !SOLIDS.has(type) && type !== NURBS_CURVE) return shape.kind;
  if (type === 11) return "group";
  if (type === 15) return "symbol";
  return "other";
}

/** Model.rebuild's stamp, two a rebuild (Rec.mark: placed by it, or one more for children found again) */
let rebuildStamp = 0;
/** The version each rebuild gives its record list (Model.recsVersion): a number no other list has, in any Model. */
let listVersions = 0;

/** A layersPage's page as the module gives it: the pdf package's DrawnPage (its fields and their types), which this package doesn't import. */
export interface LayersPageHeld {
  width: number;
  height: number;
  content: string;
  states: ReadonlyMap<string, string>;
  images: number;
  fonts: ReadonlyMap<string, unknown>;
  unwritten: number;
  pictures: ReadonlyMap<string, Uint8Array>;
}

/** Whether the records either side of each splice, and the first and the last of the `w` records `get` reads, are where `datas` has them. */
function boundariesFit(get: (i: number) => Rec | undefined, w: number, datas: Chunked<Uint8Array>, splices: readonly Splice[]): boolean {
  if (w > 0 && (get(0)!.data !== datas.get(0)! || get(w - 1)!.data !== datas.get(w - 1)!)) return false;
  let net = 0;
  for (const s of splices) {
    const at = s.start + net;
    if ((at > 0 && get(at - 1)!.data !== datas.get(at - 1)!) || (at + s.add < w && get(at + s.add)!.data !== datas.get(at + s.add)!)) return false;
    net += s.add - s.del;
  }
  return true;
}

/** How long the module keeps a copy of a drawing that nothing reads (Model.restMirror). */
const MIRROR_REST_MS = 20_000;
/** The engine's timers, typed here: the package names no DOM or Node types. */
const timers = globalThis as unknown as { setTimeout(run: () => void, ms: number): unknown; clearTimeout(timer: unknown): void };

export class Model implements VwxDocument {
  /** the file header (settings block included): replaced, never changed in place, by patchHeader */
  header: Uint8Array;
  readonly fileName: string;
  private meta: Omit<DocumentInfo, "records" | "fileName">;
  /** the record bytes, in stream order, as the edit path holds them (dataList) */
  private recordBytes: Chunked<Uint8Array> = Chunked.of([]);
  /** a flat copy of recordBytes for a cold reader (datas), and the list it is a copy of: built once per list */
  private flatBytes: Uint8Array[] = [];
  private flatBytesOf: Chunked<Uint8Array> | null = null;
  /**
   * The record bytes in stream order, as a flat array: built once per list for the cold readers (panels, exports, checks).
   * The edit path reads dataList instead, which builds nothing.
   */
  get datas(): readonly Uint8Array[] {
    if (this.flatBytesOf !== this.recordBytes) {
      countDataFlat(this.recordBytes.length);
      this.flatBytes = this.recordBytes.toArray();
      this.flatBytesOf = this.recordBytes;
    }
    return this.flatBytes;
  }
  set datas(v: readonly Uint8Array[]) {
    this.dataList = Chunked.of(v);
  }
  /** the record bytes as a Chunked list; setting it is a change of the records (beforeChange's functions run first) */
  get dataList(): Chunked<Uint8Array> {
    return this.recordBytes;
  }
  set dataList(v: Chunked<Uint8Array>) {
    this.changing();
    this.rev++;
    this.recordBytes = v;
  }
  /** functions to run before the records next change (beforeChange) */
  private beforeChanges: (() => void)[] = [];
  /** the records in order, as a Chunked list (rebuild makes it current with adoptList): what the edit path reads */
  private recList: Chunked<Rec> = Chunked.of([]);
  /** a flat copy of recList for a cold reader (recs), built once per version */
  private flatRecs: Rec[] = [];
  private flatRecsOf = -1;
  /** the version of `recs`, new with each rebuild: what is read from the records is kept against it (a cache keyed on this number) */
  private listVersion = 0;
  get recsVersion(): number {
    return this.listVersion;
  }
  /**
   * The records in order, as a flat array: built once per version for the cold readers (panels, exports, checks). The
   * edit path reads recList (chunk by chunk, or by find, filter and some), which builds nothing.
   */
  get recs(): Rec[] {
    if (this.flatRecsOf !== this.listVersion) {
      countFlat(this.recList.length);
      this.flatRecs = this.recList.toArray();
      this.flatRecsOf = this.listVersion;
    }
    return this.flatRecs;
  }
  /** the records as a Chunked list, for the readers that walk the list by chunk */
  get recChunks(): Chunked<Rec> {
    return this.recList;
  }
  /** the record at `i` (undefined past the end), read without a flat copy */
  recAt(i: number): Rec | undefined {
    return this.recList.get(i);
  }
  /** A reader of the records by index, quickest going up (Chunked.monotone). */
  recReader(): (i: number) => Rec | undefined {
    return this.recList.monotone();
  }
  roots: Rec[] = [];
  /**
   * The Recs a container was split into (the constructor), for the first rebuild to hang; null after it.
   *
   * A Rec is made for its record here and belongs to this drawing alone. Not shared with other
   * Models: the bytes are (a timelapse replays the live drawing's own records into a second Model
   * in the same page), but rebuild writes where each Rec sits in this drawing's tree, and a shared
   * Rec would leave the live drawing reading and editing at the other drawing's positions.
   * A record keeps its Rec while the drawing holds it, moved or not (rebuild finds a moved one among those an edit took
   * out), and gets a new one should an undo bring it back. No map from bytes to Rec is kept: one entry a record cost 0.3 s
   * and 100 MB for the 2.4 million records of a big import, and was filled again at the first edit after opening.
   */
  private firstRecs: readonly Rec[] | null = null;
  layerRecs: Rec[] = [];
  names = new Map<number, string>();
  private lineTypeList: LineType[] | null = null;
  private resourceList: ResourceInfo[] | null = null;
  /** picture fills: the colour each name index paints as (pictureFill), kept until a picture record changes */
  private pictureFills = new Map<number, string | null>();
  /** picture fills: the full-resolution image each name index tiles (pictureImage), cleared with pictureFills */
  private pictureImages = new Map<number, PictureImage | null>();
  /** the symbol definition open for editing (openSymbol), indexed as a layer */
  private openDef: number | null = null;
  /** the viewport whose annotations (or crop, see openCropPart) are open for editing; that group is indexed as a layer */
  private openAnno: string | null = null;
  /** true when the open viewport group is its crop object (openCrop), not its annotations */
  private openCropPart = false;
  /** data visualisations by GUID, read when a viewport first needs them */
  private vizs: Map<string, DataViz> | null = null;
  /** name indexes of the material resources (type 19), read when a visualisation first needs them */
  private materials: Set<number> | null = null;
  /** the drawing's wall styles (type 127) by name index, read when a wall first needs its style */
  private wallStyles: Map<number, Rec> | null = null;
  /** the drawing's slab styles (type 102) by name index, read when a slab first needs its style */
  private slabStyles: Map<number, Rec> | null = null;
  private meshes: Mesh3D[] | null = null;
  /** each object's meshes as model3d() last built them, kept for the objects an edit didn't reach (model3d.ts KeptModel) */
  private meshParts: KeptModel | null = null;
  /** how many records make meshes (meshRecordCount), counted when first asked and kept until the records change */
  private meshRecords: number | null = null;
  /** model3d(): the layers' meshes (`meshes`) with the open definition's after them, while one is open */
  private withOpen: Mesh3D[] | null = null;
  /** the 3D conversion resolution the meshes were built at (turnStepsGeneration) */
  private meshesAt = 0;
  /** the Parasolid generation the meshes were built at (parasolidGeneration) */
  private meshesXt = 0;
  private lights: Light3D[] | null = null;
  /** lights3d() by design layer, kept for the layers an edit didn't reach */
  private layerLights: Map<Rec, Light3D[]> | null = null;
  /** the 3D conversion resolution and Parasolid generation the lights were read at */
  private lightsAt = 0;
  private lightsXt = 0;
  /** the plug-in light generation the lights were read at (pluginLightGeneration) */
  private lightsPlugin = 0;
  /** what layers() reads from a layer's record, by its data */
  private layerReads = new WeakMap<Uint8Array, { id: string; name: string | null; title: string; kind: LayerInfo["kind"]; scale: number; visibility: Visibility; rest: Partial<LayerInfo> }>();
  nameTable: Rec | null = null;
  classList: Rec | null = null;
  classRecs = new Map<number, Rec>();
  symbols = new Map<number, Rec>();
  /** the record formats (type RECORD_FORMAT) by name index, the first of each in record order: what a scan of `recs` finds, kept in step by rebuild as symbols are */
  formatRecs = new Map<number, Rec>();
  /** worksheets (type 18) by name index */
  worksheets = new Map<number, Rec>();
  private liveIndex: { datas: Chunked<Uint8Array>; index: DatabaseIndex } | null = null;
  private palette: string[] = [];
  private colorTable: string[] = [];
  private colorNames: string[] = [];
  private idx: Index | null = null;
  /**
   * The revision (revision()): goes up on every change that can alter what objects() or an object's fields read. Set
   * by invalidate (the index reset), by the records' setter, by patchHeader and by rebuild (through invalidate), so every
   * edit, undo and redo, and every open or close of a symbol or annotations, goes up. Reads never change it.
   */
  private rev = 0;
  /** builds idx, keeping what an edit left alone */
  private readonly objectIndex = new ObjectIndex();
  /** plan viewports by sheet layer id, design-layer viewports by design layer id, read when first drawn */
  private planViews = new Map<string, ViewportView[]>();
  /** the design-layer viewports on each layer (dlvpsOn), found when first asked for */
  private dlvps: Map<Rec, Rec[]> | null = null;
  /** how data visualisations redraw the other viewports' cached drawings, by sheet layer id */
  private cachedViewStyles = new Map<string, ReadonlyMap<string, StyleOverride> | null>();
  /** whether a plug-in or symbol definition has 2D geometry (hasPlanGeometry), by its data */
  private planParts = new WeakMap<Uint8Array, boolean>();
  /** plug-ins that draw in plan besides their selection group (notInPlan) */
  private planBesides = new WeakMap<Uint8Array, boolean>();
  /** record formats by name index: the whole table, read in TypeScript when the module's copy is not built */
  private formatDefs: Map<number, FormatDef> | null = null;
  /** record formats the module's copy answered, by name index (null: no such format); cleared with formatDefs */
  private formatDefKept = new Map<number, FormatDef | null>();
  /** the font list's names, read when first asked for */
  private fontNames: string[] | null = null;
  /** symbolDefs(), stories() and recordFormats(), read when first asked for and kept while an edit leaves their records be */
  private symbolList: SymbolInfo[] | null = null;
  private storyList: StoryInfo[] | null = null;
  private formatList: { format: number; name: string }[] | null = null;
  /** formulaRecords' list, sorted, for the records it was read from */
  private formulaList: { datas: Chunked<Uint8Array>; list: { name: string; plugin: boolean; fields: string[] }[] } | null = null;
  /** the 3D conversion resolution symbolList was read at (a solid's plan shape follows it) */
  private symbolsAt = 0;
  /** the camera plug-ins (cameras()) in record order, found again after an edit only among what it changed */
  private cameraRecs: Rec[] | null = null;
  /** pointClouds' answer, until the records change */
  private cloudList: PlacedCloud[] | null = null;
  /** the module's copy of `datas` (heldModel.ts), opened by heldMirror() and kept in step by rebuild; null when not held */
  private mirror: HeldMirror | null = null;
  /** restMirror's timer, while one runs */
  private mirrorTimer: unknown = null;
  /** the `datas` list a mirror was refused for (too big): not asked again while the records are that list */
  private mirrorRefused: Chunked<Uint8Array> | null = null;
  /** the record list (dataList) the module handed model3d()'s first build back for: built here while the records are that list */
  private model3dRefused: Chunked<Uint8Array> | null = null;
  /**
   * Where the records `to` (this.recs) can differ from `from`, those the object index was last built from: the same
   * records outside [s, eb) of `from` and [s, ea) of `to`, hung where they hung (rehangSpliced). Null when not known.
   */
  private idxSpan: (Span & { from: Chunked<Rec>; to: Chunked<Rec> }) | null = null;
  /** the `datas` list `recs` were last built from (rebuild) */
  private builtFrom: Chunked<Uint8Array> | null = null;
  /** the records the run-by-run meshes (model3dRuns.ts) last had no answer for, and the tree's: not asked again while they are these */
  private meshRunsRefused: Chunked<Uint8Array> | null = null;
  private treeRunsRefused: Chunked<Uint8Array> | null = null;

  /** A drawing from its file's bytes, or from its container already read (readContainer, or readContainerStream's records). */
  constructor(file: Uint8Array | OpenedContainer | Container, fileName: string) {
    const c = file instanceof Uint8Array ? readContainer(file) : file;
    // a drawing Rodeo started before 2026-12-05 gets the Vectorworks 2026 header it should have had (format 0 named no layout)
    this.header = madeHeader(c.header) ?? c.header;
    this.fileName = fileName;
    this.meta = { createdWith: c.createdWith, savedWith: c.savedWith, build: c.build, units: c.units, converted: c.converted };
    if ("raw" in c) {
      // a container read here from the file's bytes is this drawing's alone, so its records are views of its stream
      const views = file instanceof Uint8Array;
      const recs = splitRecords(c.raw, views);
      this.firstRecs = recs;
      this.datas = recs.map((r) => r.data);
      // (cut by their size fields, back to back: one run)
      if (views && recs.length) noteRuns(this.dataList.chunkArrays(), [0]);
    } else {
      this.datas = c.records;
      if (c.runs) noteRuns(this.dataList.chunkArrays(), c.runs);
    }
    settleOnOpen(this.dataList);
    // the slabs and cameras a save made Vectorworks' own (vectorworksForm) are Rodeo's again. A big drawing's records are
    // looked at where they are, and listed in one piece only when it has one
    if (this.dataList.chunkArrays().some((c) => c.some((d) => isSavedSlab(d) || isSavedCamera(d)))) {
      for (const restore of [() => restoreSlabs(this.header, this.datas), () => restoreCameras(this.datas)]) {
        const restored = restore();
        if (!restored) continue;
        this.firstRecs = null;
        this.datas = restored;
      }
    }
    this.rebuild();
  }

  /**
   * Calls `fn` before the records next change, once: the first set of `datas` or the first rebuild, whichever comes
   * first. The records read as they were until then, so a Session can make what an open drawing starts with (the
   * names and addresses it allots, the templates it copies) from them, and leave it undone for a drawing never changed.
   */
  beforeChange(fn: () => void): void {
    this.beforeChanges.push(fn);
  }

  /**
   * The drawing's revision: a number that goes up on every change that can alter what objects() or any object's fields
   * read (an edit, undo, redo, a rebuild, opening or closing a symbol or annotations). It never goes down, and reads
   * never change it, so a cache can keep what it read against it.
   */
  revision(): number {
    return this.rev;
  }

  /** Drops the object index (built again on the next read) and goes up the revision: the one place an index reset passes. */
  private invalidate(): void {
    this.rev++;
    this.idx = null;
  }

  private changing(): void {
    if (this.beforeChanges.length === 0) return;
    const fns = this.beforeChanges;
    this.beforeChanges = [];
    for (const fn of fns) fn();
  }

  /**
   * Re-derive the tree and indices after `datas` changed. `splices` say where, when the caller
   * knows: in order, each start where it is in the records before any applies.
   */
  rebuild(splices?: readonly Splice[]): void {
    this.changing();
    const before = this.recList;
    const roots = this.roots;
    const classKids = this.classList?.children;
    const datas = this.dataList;
    const first = this.firstRecs;
    this.firstRecs = null;
    let stamp = (rebuildStamp += 2);
    // The Recs in order: a record still in its place is kept, one that left it is gone, one that
    // took a place is fresh (a record moved is both). An import commits a thousand times to a
    // drawing of up to a million records, and each commit changes a few places in it (the name
    // table, a layer, the objects added), so the tree and what is read from it are found again
    // only there; past a quarter of the records changed, or should a record come twice, all of it
    // is built again.
    const gone: Rec[] = [];
    const fresh: Rec[] = [];
    let local = before.length > 0;
    let recs: Chunked<Rec> | null = local && splices ? this.splicedRecs(before, splices, gone, fresh, stamp) : null;
    const bySplices = recs !== null;
    // the whole walk's list as a flat array (buildTree takes one)
    let walkedFlat: Rec[] | null = null;
    if (!recs) {
      if (local && splices) {
        // splices that don't fit the records: found again by walking the lists
        gone.length = fresh.length = 0;
        stamp = rebuildStamp += 2;
      }
      // the old list and the new walked in step (mapped, not filled in: a long `new Array(n)` is
      // a slower kind of array)
      countFlat(datas.length);
      const walked: Rec[] = [];
      const keep = (r: Rec): void => {
        if (r.mark >= stamp) local = false;
        r.mark = stamp;
        walked.push(r);
      };
      // the records the lists start with alike, and those they end with alike: all where they were. Cursors walk them forward
      const n = datas.length;
      const m = before.length;
      const least = Math.min(m, n);
      let was = before.monotone();
      let at = datas.monotone();
      let head = 0;
      while (head < least && was(head)!.data === at(head)) head++;
      let tail = 0;
      while (tail < least - head && before.get(m - 1 - tail)!.data === datas.get(n - 1 - tail)) tail++;
      was = before.monotone();
      at = datas.monotone();
      for (let k = 0; k < head; k++) keep(was(k)!);
      // between them, a record that isn't the next old one is found by its bytes among the old ones there
      const byData = m > 0 ? new Map<Uint8Array, Rec>() : null;
      if (byData) {
        const old = before.monotone();
        for (let k = head; k < m - tail; k++) byData.set(old(k)!.data, old(k)!);
      }
      let i = head;
      for (let k = head; k < n - tail; k++) {
        const d = at(k)!;
        let r: Rec | undefined;
        const b = i < m - tail ? was(i) : undefined;
        if (b && b.data === d) {
          r = b;
          i++;
        } else {
          r = byData?.get(d);
          if (!r) {
            r = first && first[k]?.data === d ? first[k]! : new Rec(d);
            byData?.set(d, r);
            fresh.push(r);
          } else if (r.index > i && r.index < m && before.get(r.index) === r && r.mark < stamp) {
            // kept, after records that are gone
            while (i < r.index) gone.push(was(i++)!);
            i++;
          } else fresh.push(r);
        }
        keep(r);
      }
      while (i < m - tail) gone.push(was(i++)!);
      for (; i < m; i++) keep(was(i)!);
      walkedFlat = walked;
      recs = Chunked.of(walked);
    }
    local &&= gone.length + fresh.length <= MOST * Math.max(before.length, recs.length);
    // made while the old records still hang as they did
    const change = local ? new RecChange(before, recs, { gone, fresh }) : new RecChange(before, recs);
    this.recList = recs;
    this.listVersion = ++listVersions;
    // with the splices known, the tree is walked again only where it can have changed. The walks read the old indexes,
    // so the records' chunks take their new starts (adoptList) only after them.
    const rehung = local && bySplices && splices ? rehangSpliced(recs, roots, gone, fresh, stamp, splices) : null;
    this.roots = rehung ? rehung.roots : local ? rehang(recs, gone, fresh, stamp) : buildTree(walkedFlat ?? recs!.toArray());
    // a list the splices kept the length of (a move, a replacement) needs only its new records pointed at their places
    if (!(local && bySplices && splices && adoptSameLayout(recs, before, splices, fresh))) adoptList(recs);
    this.noteIndexSpan(before, recs, rehung);
    this.layerRecs = this.roots.filter((r) => r.type === LAYER);
    // what is read from the top-level records, the class list and the symbols is read again only
    // when they changed (records are never changed in place: the same Rec is the same bytes)
    // the colour table and palette are read from the NDCD record and the palette record only, so a new name table (a name made
    // or changed: each setObjectName) leaves them as they are
    const sameRoots = local && this.roots.length === roots.length && this.roots.every((r, k) => r === roots[k] || (r.type === 55 && roots[k]!.type === 55));
    const nameTable = this.roots.find((r) => r.type === 55) ?? null;
    const namesBefore = this.names;
    if (!local || nameTable !== this.nameTable) this.names = nameTable ? readNameTable(nameTable) : new Map();
    this.nameTable = nameTable;
    const classList = this.roots.find((r) => r.type === 57) ?? null;
    if (!local || classList !== this.classList || classList?.children !== classKids) {
      this.classRecs = new Map();
      for (const c of classList?.children ?? []) {
        if (c.type === 94) this.classRecs.set(c.nameIndex, c);
      }
    }
    this.classList = classList;
    const listed = (r: Rec): boolean => r.type === 16 || r.type === WORKSHEET;
    if (!local || gone.some(listed) || fresh.some(listed)) {
      this.symbols = new Map();
      this.worksheets = new Map();
      for (const r of filterRecsIf(this.recList, (t) => t === 16 || t === WORKSHEET)) {
        if (r.type === 16) this.symbols.set(r.nameIndex, r);
        else this.worksheets.set(r.nameIndex, r);
      }
    }
    // the record formats, found by name: kept while the edit left the formats where they were (as the symbols are)
    const formatted = (r: Rec): boolean => r.type === RECORD_FORMAT;
    if (!local || gone.some(formatted) || fresh.some(formatted)) {
      this.formatRecs = new Map();
      for (const r of filterRecsOfType(this.recList, RECORD_FORMAT)) if (!this.formatRecs.has(r.nameIndex)) this.formatRecs.set(r.nameIndex, r);
    }
    if (!sameRoots) {
      this.palette = readPalette(this.roots.find((r) => r.type === 80));
      this.colorTable = readColorTable(this.roots);
      this.colorNames = readColorNames(this.roots);
    }
    // what was read from records the edit left be is kept (a move on a big drawing changes a handful)
    const names = change.reaches((r) => r.type === 55);
    const formats = change.changes((r) => r.type === RECORD_FORMAT);
    if (names || change.changes((r) => r.type === LINE_TYPE)) this.lineTypeList = null;
    if (names || change.reaches((r) => RESOURCE_TYPES.has(r.type) || r.type === FOLDER)) this.resourceList = null;
    if (names || change.reaches((r) => r.type === PREVIEW_TYPE)) {
      this.pictureFills.clear();
      this.pictureImages.clear();
    }
    // a symbol's plan reads its plug-ins' records (a Landmark plant's Poly Display) through their formats
    if (names || formats || change.reaches((r) => r.type === 16 || r.type === FOLDER)) this.symbolList = null;
    if (names || change.changes((r) => r.type === LAYER || isStory(r))) this.storyList = null;
    if (formats) {
      this.formatDefs = null;
      this.formatDefKept.clear();
    }
    if (names || formats) this.formatList = null;
    this.cameraRecs = names || formats ? null : this.camerasAfter(change);
    // a layer's lights follow what it holds, the symbols it places and the plug-ins it has (a lighting
    // device's parameters, and its body's 3D faces, which can take in class and resource settings), so
    // they are kept only through an edit that stayed inside the layers, for the layers it didn't reach
    const reached = change.reached();
    if (!reached || names || formats || !change.within((r) => r.type === LAYER)) this.layerLights = null;
    else for (const l of reached) this.layerLights?.delete(l);
    this.vizs = null;
    this.materials = null;
    this.wallStyles = null;
    this.slabStyles = null;
    this.meshes = null;
    this.meshRecords = null;
    this.meshParts = keptAfter(this, this.meshParts, change, () => renamedBetween(namesBefore, this.names));
    this.withOpen = null;
    this.lights = null;
    this.cloudList = null;
    this.invalidate();
    this.planViews.clear();
    // the design-layer viewports on each layer are as they were unless the edit changed one (or its layer entries), or a layer's own record
    if (!reached || !change.within((r) => r.type === LAYER) || change.changes((r) => r.type === LAYER || r.type === DLVP_LAYER || isDesignLayerViewport(r))) this.dlvps = null;
    this.cachedViewStyles.clear();
    this.planParts = new WeakMap();
    this.planBesides = new WeakMap();
    this.fontNames = null;
    this.builtFrom = datas;
    // the module's copy follows the records (heldModel.ts); a copy it can't follow is dropped, and a routed call opens it again
    if (this.mirror && !this.mirror.sync(this.dataList, splices)) this.dropMirror();
  }

  /**
   * The module's copy of this drawing's records (heldModel.ts), opened the first time a routed call asks and kept in step
   * with each rebuild; null while the module isn't in use, or the records are too big to hold (MIRROR_MAX_BYTES).
   */
  /** Whether the module's copy of this drawing's records is open now (heldMirror opened it, or the idle steps did): asking opens nothing. */
  mirrorHeld(): boolean {
    return this.mirror !== null;
  }

  heldMirror(): HeldMirror | null {
    if (this.mirror) {
      this.mirror.readAt = Date.now();
      return this.mirror;
    }
    if (this.mirrorRefused === this.dataList) return null;
    this.mirror = HeldMirror.open(this.dataList);
    if (this.mirror) this.restMirror(this.mirror, MIRROR_REST_MS);
    else if (wasm.inUse()) this.mirrorRefused = this.dataList;
    return this.mirror;
  }

  /**
   * Lets go of `m`, a copy a read opened, once nothing has read it for MIRROR_REST_MS: while the module holds it, neither it
   * nor what its reads grew the module by can go back (a 3D build of a 25 MB house left 500 MB). The next heldMirror opens
   * it again, about 1 ms for 2 MB of records. One opened in steps ahead of its reads (heldMirrorInSteps) stays.
   */
  private restMirror(m: HeldMirror, ms: number): void {
    this.mirrorTimer = timers.setTimeout(() => {
      this.mirrorTimer = null;
      if (this.mirror !== m) return;
      const left = m.readAt + MIRROR_REST_MS - Date.now();
      if (left > 0) this.restMirror(m, left);
      else this.dropMirror();
    }, ms);
    // never keeps a Node process alive
    (this.mirrorTimer as { unref?: () => void }).unref?.();
  }

  /**
   * Opens the module's copy of this drawing a piece at a time (HeldMirror.opening, pieces of about `stepBytes`), for idle
   * moments: the editor's warm-up after a drawing is shown, when the drawing has reads that win in the module once it holds
   * it (marionette.ts). Each `step()` sends one piece: undefined while there is more, then true when
   * the copy is open (as heldMirror would have opened it, and kept in step from then on), false when it can't be (the
   * module refused it, or the drawing is past MIRROR_MAX_BYTES). Records changed in between are caught up when the last
   * piece is in. `cancel()` lets go of the pieces sent. Null when there is nothing to do: no module, or the copy was
   * refused for these records before.
   */
  heldMirrorInSteps(stepBytes: number): { step(): boolean | undefined; cancel(): void } | null {
    if (this.mirror) return { step: () => true, cancel: () => undefined };
    if (this.mirrorRefused === this.dataList) return null;
    const datas = this.dataList;
    const opening = HeldMirror.opening(datas, stepBytes);
    if (!opening) return null;
    const step = (): boolean | undefined => {
      if (this.mirror) {
        opening.cancel();
        return true;
      }
      const m = opening.step();
      if (m === undefined) return undefined;
      // the records may have changed while the pieces went over: sync sends the difference (nothing when there is none)
      if (!m?.sync(this.dataList)) {
        m?.close();
        if (wasm.inUse()) this.mirrorRefused = datas;
        return false;
      }
      this.mirror = m;
      return true;
    };
    return { step, cancel: opening.cancel };
  }

  /** The module's copy when it is already open, else null: for reads routed to the module only when it holds the drawing (never opened for them alone). */
  heldMirrorIfOpen(): HeldMirror | null {
    return this.mirror;
  }

  /** Lets go of the module's copy (a routed call found it gone, or a change it couldn't follow); the next heldMirror opens it again. */
  dropMirror(): void {
    const m = this.mirror;
    this.mirror = null;
    if (this.mirrorTimer !== null) timers.clearTimeout(this.mirrorTimer);
    this.mirrorTimer = null;
    m?.close();
  }

  /**
   * The Recs of `datas` after `splices` of the records `before`: those the splices take out are
   * gone, those they put in fresh (marked as rehang wants them). Null should the splices not fit
   * the records, or one they take out be put back twice.
   */
  private splicedRecs(before: Chunked<Rec>, splices: readonly Splice[], gone: Rec[], fresh: Rec[], stamp: number): Chunked<Rec> | null {
    const datas = this.dataList;
    // the records taken out, by their bytes: one put back is moved, and keeps its Rec
    const taken = new Map<Uint8Array, Rec>();
    const n = before.length;
    const was = before.monotone();
    let net = 0;
    let end = 0;
    for (const s of splices) {
      if (s.start < end || s.start + s.del > n) return null;
      end = s.start + s.del;
      for (let k = s.start; k < end; k++) {
        const r = was(k)!;
        r.mark = stamp;
        gone.push(r);
        taken.set(r.data, r);
      }
      net += s.add - s.del;
    }
    if (datas.length !== n + net) return null;
    net = 0;
    for (const s of splices) {
      // the records put in, as they are in the list: read one by one (Chunked.slice walks every chunk before the
      // splice for each call, so a thousand splices on a long list cost a thousand walks of it)
      for (let k = 0; k < s.add; k++) {
        const d = datas.get(s.start + net + k)!;
        let r = taken.size ? taken.get(d) : undefined;
        if (!r) r = new Rec(d);
        else if (r.mark === stamp + 1) return null; // put back twice
        r.mark = stamp + 1;
        fresh.push(r);
      }
      net += s.add - s.del;
    }
    // the records the splices made (noteSpliced, when datas was made from `before` by them): before's list with each
    // splice's records put in, sharing every chunk the splices leave alone
    if (splices.length <= 4096 && this.builtFrom?.length === n && splicedFrom(datas, this.builtFrom, splices)) {
      const runs: Run<Rec>[] = [];
      let f = 0;
      for (const s of splices) {
        runs.push({ start: s.start, del: s.del, add: fresh.slice(f, f + s.add) });
        f += s.add;
      }
      const out = before.spliceRuns(runs);
      return boundariesFit((i) => out.get(i), out.length, datas, splices) ? out : null;
    }
    // a list the splices don't fit (or that wasn't made by them): put together flat, each kept record moved along (and
    // checked against datas as it moves)
    const flat = before.toArray();
    const read = datas.monotone();
    const out: Rec[] = fresh.length ? flat.concat(fresh) : flat.slice();
    let w = 0;
    let i = 0;
    let f = 0;
    for (const s of splices) {
      // the records up to the splice are kept, moved along by what went in or out before them
      if (w === i) w = i = s.start;
      else {
        for (; i < s.start; i++, w++) {
          if (flat[i].data !== read(w)) return null;
          out[w] = flat[i];
        }
      }
      for (let k = 0; k < s.add; k++) out[w++] = fresh[f++];
      i += s.del;
    }
    if (w === i) w = n;
    else {
      for (; i < n; i++, w++) {
        if (flat[i].data !== read(w)) return null;
        out[w] = flat[i];
      }
    }
    out.length = w;
    if (!boundariesFit((k) => out[k], w, datas, splices)) return null;
    countFlat(out.length);
    return Chunked.of(out);
  }

  /**
   * Keeps idxSpan after a rebuild from `before` to `recs`: where rehangSpliced says the tree can have changed, added to
   * what changed since the object index was built (when it isn't built for `before`). Not known after a whole rebuild.
   */
  private noteIndexSpan(before: Chunked<Rec>, recs: Chunked<Rec>, r: Rehung | null): void {
    // what changed from the records the index was built from up to `before` (nothing, when it is built for them)
    const n = before.length;
    const h = this.idx ? { from: before, to: before, s: n, eb: n, ea: n } : this.idxSpan;
    if (!r || !h || h.to !== before) {
      this.idxSpan = null;
      return;
    }
    this.idxSpan = { ...joinSpans(h, { s: r.from, eb: r.was, ea: r.to }), from: h.from, to: recs };
  }

  /** The camera plug-ins after an edit that left the record formats and names be: those it didn't reach, and any it did. */
  private camerasAfter(change: RecChange): Rec[] | null {
    const reached = change.reached();
    if (!this.cameraRecs || !reached) return null;
    const out = this.cameraRecs.filter((r) => !reached.has(r));
    for (const r of reached) if (this.recList.get(r.index) === r && this.pluginName(r) === CAMERA_PLUGIN) out.push(r);
    return out.sort((a, b) => a.index - b.index);
  }

  // ---- VwxDocument --------------------------------------------------------

  get info(): DocumentInfo {
    return { fileName: this.fileName, records: this.dataList.length, ...this.meta };
  }

  layers(): LayerInfo[] {
    const idx = this.index();
    return this.layerRecs.map((r, i) => {
      let read = this.layerReads.get(r.data);
      if (!read) {
        const d = r.data;
        const texts = layerTexts(d);
        const design = d[layerKindAt(d)] !== 2;
        // a record too short for a field reads it as 0 rather than throwing: one damaged layer doesn't stop the drawing
        read = {
          id: guidOf(r),
          name: texts.name,
          title: texts.title,
          kind: design ? "design" : "sheet",
          scale: fits(d, LAYER_SCALE, 8) ? f64(d, LAYER_SCALE) : 0,
          visibility: visibility(fits(d, LAYER_VIS, 2) ? i16(d, LAYER_VIS) : 0),
          rest: {
            ...(design ? { elevation: fits(d, layerElevationAt(d), 8) ? f64(d, layerElevationAt(d)) : 0, story: fits(d, LAYER_STORY, 2) ? u16(d, LAYER_STORY) : 0 } : {}),
            ...(design ? viewOf(d) : pageOf(d)),
          },
        };
        this.layerReads.set(r.data, read);
      }
      const { id, rest } = read;
      return {
        id,
        name: read.name ?? `Layer ${i + 1}`,
        title: read.title,
        kind: read.kind,
        scale: read.scale,
        visibility: read.visibility,
        objectCount: idx.byLayer.get(id)?.length ?? 0,
        ...((r.data[LAYER_FLAGS] & LAYER_ACTIVE) !== 0 ? { active: true } : {}),
        ...rest,
        ...(rest.view ? { view: { ...rest.view } } : rest.page ? { page: { ...rest.page } } : {}),
        // a sheet's record has room for its page (Page Setup can store one there)
        ...(read.kind === "sheet" ? { canHoldPage: layerPageAt(r.data) + 16 <= r.data.length } : {}),
      };
    });
  }

  classes(): ClassInfo[] {
    const idx = this.index();
    return [...this.classRecs.values()].map((r) => ({
      index: r.nameIndex,
      name: this.names.get(r.nameIndex) ?? `#${r.nameIndex}`,
      visibility: visibility(i16(r.data, CLASS_VIS)),
      objectCount: idx.classCounts.get(r.nameIndex) ?? 0,
      attrs: readClassAttrs(r.data),
      texture: r.data.length >= CLASS_TEXTURE + 4 ? Math.max(0, i32(r.data, CLASS_TEXTURE)) : 0,
      textStyle: r.data.length >= CLASS_TEXT_STYLE + 4 ? Math.max(0, i32(r.data, CLASS_TEXT_STYLE)) : 0,
    }));
  }

  objects(layerId: string): ObjectInfo[] {
    return this.index().byLayer.get(layerId) ?? [];
  }

  /**
   * Whether objects(l.id) lists anything for some layer l of layers(), without building the object index when it isn't
   * built: what the held exports' gates ask (the pdf and svg packages' bigEnoughToHold), which on a drawing just opened
   * built the index only to learn this (about 80 ms of the largest public sample's warm-up, 300 of 100,000 made-up
   * objects'). A layer lists an object for each object directly on it that the index lists (indexSource's visitor: all
   * but a design-layer viewport's layer entries and what notInPlan and unlistedPath leave out), whatever that object
   * holds; a layer id two layers share lists the last one's objects, as the index keeps them. Read from the index when it
   * is built, or when an open symbol definition or viewport annotations are indexed beside the layers. heldGates.check.ts
   * holds the answers equal to the old gate's over the public samples and made-up drawings.
   */
  hasObjects(): boolean {
    if (this.openDef !== null || this.openAnno !== null) {
      for (const r of this.layerRecs) if (this.objects(guidOf(r)).length > 0) return true;
      return false;
    }
    // built, the index lists exactly the layers' ids, each with the list objects() gives
    if (this.idx) {
      for (const list of this.idx.byLayer.values()) if (list.length > 0) return true;
      return false;
    }
    return this.layerRecsHoldObjects();
  }

  /**
   * hasObjects without the index: whether a layer record holds an object the index would list. Its own function, so a
   * gate on a built index doesn't compile it on its first call (level with the old gate's 0.024 to 0.034 ms there).
   */
  private layerRecsHoldObjects(): boolean {
    const seen = new Set<string>();
    for (let i = this.layerRecs.length - 1; i >= 0; i--) {
      const layer = this.layerRecs[i];
      const id = guidOf(layer);
      if (seen.has(id)) continue;
      seen.add(id);
      // objectChildren(layer), stopping at the first that is listed
      const kids = layer.children;
      const aux = auxCount(layer);
      for (let k = 0; k < kids.length; k++) {
        const c = kids[k];
        if (c.type === 0 || (k < aux && !DRAWN.has(c.type))) continue;
        if (c.type === DLVP_LAYER || (c.type === MESH_FACE && layer.type === MESH) || this.notInPlan(layer, c) || this.unlistedPath(layer, c)) continue;
        return true;
      }
    }
    return false;
  }

  /** The ids of layers() in its order, read from the layer records alone (layers() builds the object index for its counts). */
  layerIds(): string[] {
    return this.layerRecs.map(guidOf);
  }

  /** The index, name, visibility and attributes of each of classes(), read from the class records alone (classes() builds the object index for its counts). */
  classRefs(): { index: number; name: string; visibility: Visibility; attrs: Attributes | null }[] {
    return [...this.classRecs.values()].map((r) => ({
      index: r.nameIndex,
      name: this.names.get(r.nameIndex) ?? `#${r.nameIndex}`,
      visibility: visibility(i16(r.data, CLASS_VIS)),
      attrs: readClassAttrs(r.data),
    }));
  }

  object(id: string): ObjectInfo | null {
    return this.index().objects.get(id) ?? null;
  }

  color(index: number): string {
    return colorOf(this.colorTable, this.palette, index);
  }

  colors(): ColorInfo[] {
    return this.colorTable.map((css, index) => ({ index, css, name: this.colorNames[index] ?? "" }));
  }

  fonts(): string[] {
    this.fontNames ??= ((r) => (r ? readFontList(r.data) : []))(this.roots.find((r) => r.type === FONT_LIST));
    return this.fontNames;
  }

  lineTypes(): LineType[] {
    // they sit beside the classes (under the type-57 list) in the sample; search everywhere
    this.lineTypeList ??= (this.heldFirst(LINE_TYPES_OP, (id) => [id]) as LineType[] | null) ?? readLineTypes(filterRecsOfType(this.recChunks, LINE_TYPE), this.names);
    return this.lineTypeList.map((t) => ({ ...t, dashes: [...t.dashes] }));
  }

  /**
   * The first build of one of this Model's cached lists (lineTypes, resources, a sheet's viewports and view styles) read
   * by the module when the held copy's tree is built: the list is then cached here as before, so every later call is
   * the TypeScript's. Null when there is no copy, its tree isn't built (the read builds nothing for this alone), or the
   * module hands the read back (a name it doesn't take, a data visualisation it styles through the object index).
   * Measured (RUST-COVERAGE.md, vwx, 2026-12-15: fresh processes, the real Model method): line types 0.12 / 1.1 / 3.9 ms in
   * TypeScript against 0.05 / 0.12 / 0.67 in the module once compiled (small / bedlam-v2 / Ladybug 2018); a sheet's viewports
   * 0.18 / 3.4 / 3.1 against 0.08 / 0.32 / 0.21; viewportStyles 0.25 / 3.4 / 19.0 against 0.03 / 0.74 / 6.1 (all sheets, first
   * call). resources is routed only when the name table is printable ASCII (its own note). The tree itself costs 0.9 / 2.2 /
   * 7.8 ms, which the editor's warm-up pays in an idle moment.
   */
  /**
   * A worksheet read (held_reads.rs's 1129 or 1132) on the module's copy, when it is built from the records as they are now
   * (no edit since its last build); null to read it here. The record's index goes too, where it is the record's place in
   * the list (the module checks the record there is that worksheet, else finds it by name).
   */
  private heldInStep(op: number, index: number, rec: Rec): unknown {
    if (this.builtFrom !== this.dataList) return null;
    const at = this.recList.get(rec.index) === rec ? rec.index : -1;
    return this.heldFirst(op, (id) => [id, index, this.meta.units, at]);
  }

  /**
   * A 3D read of one record (modelReads.ts) on the module's copy, when it is built from the records as they are now and the
   * record is at its place there; undefined to read it here (null is an answer).
   */
  private heldOfRec(op: number, rec: Rec): unknown {
    const held = this.mirror;
    if (!held || !held.built || this.builtFrom !== this.dataList || this.recList.get(rec.index) !== rec) return undefined;
    return this.heldAnswered(op, [held.id, rec.index, csgLimit(), currentTurnSteps()]);
  }

  /**
   * A read of the held copy that walks the 3D model (model_reads.rs's ops), `lead` its numbers, sent packed: its answer, or
   * undefined when the module hands it back. The bodies the walk met without Parasolid faces come back with it; those
   * decoded here go back with their answers (one more call), the rest are queued for the decoder, as the walk here does.
   */
  private heldAnswered(op: number, lead: number[]): unknown {
    const held = this.mirror!;
    let out = held.read(op, lead);
    if (out === NO_WASM) return undefined;
    if (!isWaiting(out)) return out;
    const known: { i: number; f: Float64Array | null }[] = [];
    for (const q of out.q) {
      const f = xtFaces(this.recAt(q.index)!.data);
      if (f !== undefined) known.push({ i: q.index, f });
    }
    if (known.length) {
      out = held.read(op, [...lead, known]);
      if (out === NO_WASM) return undefined;
      if (!isWaiting(out)) return out;
    }
    this.queueWalked(out.q);
    return out.a;
  }


  private heldFirst(op: number, args: (id: number) => unknown[], options?: { oneBuffer?: boolean }): unknown {
    const held = this.mirror;
    if (!held || !held.built) return null;
    const out = held.read(op, args(held.id), options);
    return out === NO_WASM ? null : out;
  }

  toBytes(): Uint8Array {
    if (this.holdsParts()) throw new Error("this drawing is too large to write out at once: parts of it are still in its file");
    // the module's copy of the records writes the file itself when it is in step with them (built from the records as they
    // are: no change since the last rebuild): the records don't cross (held_doc.rs's write_held_op, the same bytes)
    const held = this.mirror;
    if (held && this.builtFrom === this.dataList) {
      const out = wasm.call(WRITE_HELD_OP, [held.id, this.header]);
      if (out !== NO_WASM) return out as Uint8Array;
    }
    return writeContainer(this.header, joinRecordChunks(this.recChunks.chunkArrays()));
  }

  /** The header and records in Vectorworks' own form; the records are the drawing's own list when they are in it already. */
  private vectorworksForm(activeLayer?: string | null, year?: number | null): { header: Uint8Array; records: readonly Uint8Array[]; same: boolean } {
    const records = this.recs.map((r) => r.data);
    const active = activeLayer ? this.layerRecs.find((l) => guidOf(l) === activeLayer) : null;
    let byData: Map<Uint8Array, Rec> | undefined;
    const form = vectorworksForm(this.header, records, active?.data, (d) => {
      byData ??= new Map(this.recs.map((r) => [r.data, r]));
      const r = byData.get(d);
      return r ? operandOf(r, objectTriangles(this, r)) : null;
    }, year);
    return { ...form, same: form.records === records };
  }

  toVectorworksBytes(activeLayer?: string | null, year?: number | null): Uint8Array {
    if (this.holdsParts()) throw new Error("this drawing is too large to write out at once: parts of it are still in its file");
    const form = this.vectorworksForm(activeLayer, year);
    return form.same ? this.toBytes() : writeContainer(form.header, joinRecordBytes(form.records));
  }

  holdsParts(): boolean {
    // on the module's copy when its tree is built (model_gather.rs's op 1108 reads the held records in place: nothing crosses).
    // Read on the module only from HOLDS_PARTS_MIN_RECORDS records up: on the sample Entertainment (small) the module's
    // warm call is slower (0.37 against 0.17 us), while bedlam-v2 (warm 0.050 against 0.116 ms first 0.34 against 2.2 ms)
    // and Ladybug (warm 0.26 against 1.25 ms) gain.
    const held = this.mirror;
    if (held && held.built && this.dataList.length >= HOLDS_PARTS_MIN_RECORDS) {
      const out = held.read(HOLDS_PARTS_OP, [held.id]);
      if (out !== NO_WASM) return out as boolean;
    }
    for (const chunk of this.dataList.chunkArrays()) if (anyHeld(chunk)) return true;
    return false;
  }

  write(sink: VwxSink, options?: WriteOptions & { readonly vectorworks?: boolean; readonly activeLayer?: string | null }): Promise<Written> {
    if (options?.vectorworks) {
      const form = this.vectorworksForm(options.activeLayer);
      return writeVwx(form.header, form.records, sink, options);
    }
    return writeVwx(this.header, this.recs.map((r) => r.data), sink, options);
  }

  /** Sets header bytes [at, at + bytes.length) to `bytes` and re-reads the units; returns what they were. */
  patchHeader(at: number, bytes: Uint8Array): Uint8Array {
    if (at < 0 || at + bytes.length > this.header.length) throw new Error("header patch out of range");
    const before = this.header.slice(at, at + bytes.length);
    const h = this.header.slice();
    h.set(bytes, at);
    this.rev++;
    this.header = h;
    this.meta = { ...this.meta, units: findUnits(h) };
    return before;
  }

  // ---- lookups for the editor ---------------------------------------------

  /** Record behind an object or layer id (not symbol-expanded geometry). */
  rec(id: string): Rec | null {
    return this.index().recs.get(id) ?? null;
  }

  layerRec(id: string): Rec | null {
    return this.layerRecs.find((r) => guidOf(r) === id) ?? null;
  }

  openSymbol(index: number | null): string | null {
    const def = index === null ? undefined : this.symbols.get(index);
    const next = def ? index : null;
    if (next !== this.openDef) {
      this.openDef = next;
      this.invalidate();
      // the 3D model holds the open definition's meshes: the layers' stay as they were built
      this.withOpen = null;
    }
    return def ? guidOf(def) : null;
  }

  /** The open symbol definition (openSymbol) when `id` is its id. */
  openSymbolRec(id: string): Rec | null {
    const def = this.openDef === null ? undefined : this.symbols.get(this.openDef);
    return def && guidOf(def) === id ? def : null;
  }

  openAnnotations(viewportId: string | null): string | null {
    return this.openPart(viewportId, false);
  }

  openCrop(viewportId: string | null): string | null {
    return this.openPart(viewportId, true);
  }

  private openPart(viewportId: string | null, crop: boolean): string | null {
    const group = viewportId === null ? null : this.partOf(viewportId, crop);
    const next = group ? viewportId : null;
    if (next !== this.openAnno || crop !== this.openCropPart) {
      this.openAnno = next;
      this.openCropPart = crop;
      this.invalidate();
    }
    return group ? guidOf(group) : null;
  }

  /** The open viewport group (openAnnotations or openCrop) when `id` is its group's id. */
  openAnnotationsRec(id: string): Rec | null {
    const group = this.openAnno === null ? null : this.partOf(this.openAnno, this.openCropPart);
    return group && guidOf(group) === id ? group : null;
  }

  /** The annotation group (or, with `crop`, the crop object) of sheet viewport `viewportId`, found among the records (the index may hold it as a layer); null when there is none. */
  private partOf(viewportId: string, crop: boolean): Rec | null {
    const vp = findRecOfType(this.recChunks, VIEWPORT, (r) => guidOf(r) === viewportId);
    if (!vp || viewportScale(vp.data) === null) return null;
    const part = crop ? isViewportCrop : isViewportAnnotations;
    return vp.children.find((g) => g.type === 11 && part(g)) ?? null;
  }

  /** The attributes of a sheet viewport's crop object (its line is what Crop Visible draws), or null when it has none. */
  viewportCropAttrs(viewportId: string): Attributes | null {
    const group = this.partOf(viewportId, true);
    const shape = group && objectChildren(group)[0];
    return shape ? this.attrsOf(shape) : null;
  }

  className(index: number): string {
    return this.names.get(index) ?? "";
  }

  classIndexByName(name: string): number | null {
    for (const [i, r] of this.classRecs) if (this.names.get(r.nameIndex) === name) return i;
    return null;
  }

  layerName(r: Rec): string {
    const name = layerTexts(r.data).name;
    return name ?? `Layer ${Math.max(0, this.layerRecs.indexOf(r)) + 1}`;
  }

  // ---- object index ---------------------------------------------------------

  private index(): Index {
    if (this.idx) return this.idx;
    // an open symbol definition is indexed as one more layer; its objects don't count towards classes
    const open = this.openDef === null ? undefined : this.symbols.get(this.openDef);
    const layers = this.layerRecs.map((rec) => ({ rec, id: guidOf(rec), counted: true }));
    if (open) layers.push({ rec: open, id: guidOf(open), counted: false });
    // so are a viewport's open annotations, in their own coordinates (sheet × scale), and left out of their sheet
    const notes = this.openAnno === null ? null : this.partOf(this.openAnno, this.openCropPart);
    if (notes) layers.push({ rec: notes, id: guidOf(notes), counted: true });
    // walked here, not in the module (fromModule): the shapes read stay with their records for the next build and for every other
    // reader, where the module reads them all again and hands them over (docs/port/formats.md, Object index)
    this.idx = this.objectIndex.update({ ...this.indexSource(layers, notes, this.idxSpan), fromModule: null });
    return this.idx;
  }

  /** A symbol definition indexed as a layer on its own (symbolObjects), for the records and generation it was built from. */
  private symbolShapesFor: { datas: Chunked<Uint8Array>; at: number; lists: Map<number, Shape[]> } | null = null;

  private defIdx: { def: Rec; version: number; context: number; id: string; idx: Index } | null = null;

  /** Symbol definition `index` indexed as a layer by itself, as openSymbol indexes it, leaving the drawing's index as it is. */
  private definitionIndex(index: number): { id: string; idx: Index } | null {
    const def = this.symbols.get(index);
    if (!def) return null;
    const context = turnStepsGeneration();
    const known = this.defIdx;
    if (known && known.def === def && known.version === this.listVersion && known.context === context) return known;
    const id = guidOf(def);
    const idx = new ObjectIndex().update(this.indexSource([{ rec: def, id, counted: false }], null));
    this.defIdx = { def, version: this.listVersion, context, id, idx };
    return this.defIdx;
  }

  symbolObjects(index: number): ObjectInfo[] {
    const d = this.definitionIndex(index);
    return d ? [...(d.idx.byLayer.get(d.id) ?? [])] : [];
  }

  instancePlacement(id: string, symbol?: number): Affine | null {
    const r = symbol === undefined ? this.rec(id) : (this.definitionIndex(symbol)?.idx.recs.get(id) ?? null);
    if (!r || r.type !== 15) return null;
    const m = readInstancePlacement(r.data);
    return Object.values(m).every(Number.isFinite) ? m : null;
  }

  /** What the object index is built from: the drawing's records, with `layers` walked as its layers; `notes` (open viewport annotations) are left off their sheet. */
  private indexSource(layers: IndexSource["layers"], notes: Rec | null, changed: IndexSource["changed"] = null): IndexSource {
    const visitor = (layer: Rec, layerId: string, add: AddObject) => {
      // drawsPlan's answers for this walk (meshShowsInPlan)
      const drawn = new Map<Rec, boolean>();
      // m places the objects (viewport contents are drawn at the viewport's scale), clip crops them;
      // a viewport's annotations and crop take `sheet` instead, as they sit on the sheet without its
      // shift, and are cropped to its box only, where its drawing is cropped to its crop object
      // `outer` lists the classes of the containers on the way down that hide what they hold (one in None
      // inside another goes by that one); `upright` is set inside plug-ins, `plan` inside one that has a
      // 2D part, which leaves out its 3D solids; `held` is what the containers on the way down give
      // their drawing (see Held)
      const visit = (
        parent: Rec,
        parentId: string | null,
        inView: Affine,
        crop: Clip | undefined,
        sheet: { m: Affine; clip: Clip } | undefined,
        outer: readonly number[],
        upright: boolean,
        plan: boolean,
        held: Held,
        unlisted: boolean,
        only?: Rec,
        within?: Within,
      ) => {
        // most objects hold nothing: no list of kids (nor the held, class and shadow values only kids read) is made for them
        if (!only && (parent.children.length === 0 || (parent.type === MESH && meshKids(parent).onlyFaces))) return;
        const kids = only ? [only] : within?.through.has(parent) ? objectChildren(parent).filter((c) => within.through.has(c) || within.targets.has(c)) : parent.type === VIEWPORT ? viewportDrawOrder(objectChildren(parent)) : objectChildren(parent);
        const pdf = parent.type === PLUGIN ? placedPdfOf(parent, outlineOf) : null;
        for (const c of kids) {
          // a design-layer viewport's layer entries are data; what it shows is drawn as a viewport (viewports)
          if (c.type === DLVP_LAYER || c === notes) continue;
          // a mesh's faces are its data too: listed, each would be an object nothing draws, picks or snaps to
          if (c.type === MESH_FACE && parent.type === MESH) continue;
          if (this.notInPlan(parent, c)) continue;
          if (plan && !this.isPlanPart(c)) continue;
          // a plug-in's path, and all it holds, is found by its id but not drawn (unlistedPath)
          const hidden = unlisted || this.unlistedPath(parent, c);
          const onSheet = sheet && onViewportSheet(c);
          const cached = cachedTextPlacement(c);
          const m = onSheet ? sheet.m : cached ? composeAffine(inView, cached) : inView;
          const clip = onSheet ? sheet.clip : crop;
          const k = Math.hypot(m.a, m.b);
          const id = guidOf(c);
          // a plug-in's light objects are its 3D part (a Heliodon's sun): only its own drawing shows in plan
          const framed = pdf?.frame === c ? pdf : null;
          const drawnAs = framed?.crop ?? c;
          const shape = upright && c.type === LIGHT ? null : placedShape(drawnAs, m, upright);
          const info = this.info_(c, id, layerId, parentId, shape, m);
          if (framed) info.attrs = this.placedPdfAttrs(parent, framed, true);
          if (isIdentity(m) && (c.type === MESH ? meshShowsInPlan(c, drawn) : edgesShowOnLayer(c))) planLinesWhenRead(info, c);
          if (clip) info.clip = clip;
          if (k !== 1) info.patternScale = k;
          if (outer.length > 0) info.inClasses = outer;
          hold(info, held);
          // a plug-in's opacity fades its whole drawing, which casts its shadow; a group's shadow is cast by its parts
          const fade = c.type === PLUGIN && info.attrs ? { fill: info.attrs.fillOpacity / 100, pen: info.attrs.penOpacity / 100 } : held;
          // what a symbol's, worksheet's or container's parts take from the way down (only those visit or hold); a leaf
          // object takes none, so it is given the ones it has and no new list or object is made for it
          const holds = c.children.length > 0 || c.type === 15 || c.type === WORKSHEET_IMAGE;
          const gives: Held = holds ? { shadow: info.shadow, fill: fade.fill, pen: fade.pen } : held;
          const follows = holds && (OPEN_CONTAINERS.has(c.type) || (outer.length > 0 && this.names.get(c.classIndex) === NONE_CLASS));
          const inner = !holds ? outer : follows ? outer : [...outer, c.classIndex];
          // its faces count in their classes with it (AddObject)
          add(info, c, c.type === MESH ? meshKids(c).faces : undefined, hidden);
          // a linear dimension's two ticks are not stored: they are made from its record (vwxDimension.ts) and
          // listed after it as lines of its own, read-only, in its pen
          if (c.type === DIMENSION) {
            const ticks = dimensionTicks(c.data, objectChildren(c)) ?? [];
            ticks.forEach((t, n) => {
              const points = t.points.map((p) => applyAffine(m, p));
              const tick = { ...t, points, bbox: bboxOfPoints(points) };
              const part: ObjectInfo = { ...info, id: `${id}/tick${n}`, type: LINE, typeName: TYPE_NAMES[LINE], kind: kindOf(LINE, tick), parentId: id, shape: tick };
              delete part.name;
              add(part, null, undefined, hidden);
            });
          }
          // a placed PDF's page is a picture over its frame, listed after it, read-only (placedPdf.ts)
          if (framed?.page) add({ ...pagePart(info, framed.page, c, m), id: `${parentId}/pdf` }, null, undefined, hidden);
          if (c.type === 15 || c.type === WORKSHEET_IMAGE) {
            const parts = c.type === 15 ? this.expandSymbol(c, id, layerId, m) : this.expandWorksheet(c, id, layerId, m);
            for (const s of parts) {
              if (clip && !s.clip) s.clip = clip;
              if (k !== 1) s.patternScale = k;
              // a part of a nested symbol is also in the classes of the instances it is placed through
              s.inClasses = s.inClasses?.length ? [...inner, ...s.inClasses] : inner;
              hold(s, gives);
              add(s, null, undefined, hidden);
            }
          } else if (c.type === VIEWPORT) {
            const vp = viewportPlacement(c);
            const onIt = vp && composeAffine(m, vp.sheet);
            if (vp && onIt) visit(c, id, composeAffine(m, vp.m), viewportCrop(c, onIt, vp.clip), { m: onIt, clip: vp.clip }, inner, upright, plan, held, hidden);
            else visit(c, id, m, clip, undefined, inner, upright, plan, held, hidden);
          } else if (c.type === PLUGIN) {
            // a plug-in object's drawing is in its own coordinates, placed by its matrix
            visit(c, id, composeAffine(m, readPluginMatrix(c.data)), clip, undefined, inner, true, plan || this.hasPlanGeometry(c), gives, hidden);
          } else if (OWN_FRAME.has(c.type)) {
            // an extrude's profile and a solid's operands are in its own frame
            visit(c, id, frameView(c, m), clip, undefined, inner, upright, plan, gives, hidden);
          } else if (parent.type !== VIEWPORT || viewportGroupDrawn(c)) {
            visit(c, id, m, clip, undefined, inner, upright, plan, gives, hidden, undefined, within?.through.has(c) ? within : undefined);
          }
        }
      };
      return (top: Rec, within?: Within) => visit(layer, null, IDENTITY, undefined, undefined, [], false, false, HELD_NONE, false, top, within);
    };
    // a worksheet is read by objects only where an image of one is placed
    const sheetsUnread = !findRecOfType(this.recList, WORKSHEET_IMAGE);
    return { recs: this.recList, header: this.header, context: turnStepsGeneration(), layers, kids: objectChildren, kidsIn: objectChildrenIn, idOf: guidOf, changed, visitor, names: { map: this.names, fixed: this.fixedNames(sheetsUnread) }, sheetsUnread, fromModule: () => this.moduleLayers(layers) };
  }

  /**
   * The layers' walks from the module's copy (op 1471), when that copy is open and the layers are the drawing's own
   * (objectIndex.ts's whole build takes them, and walks the layers here otherwise). Null when there is no copy, no module,
   * or the layers are other than the drawing's (an open symbol definition or viewport annotations).
   */
  private moduleLayers(layers: IndexSource["layers"]): readonly ModuleLayer[] | null {
    const held = this.mirror;
    if (!held || !wasm.inUse() || layers.length !== this.layerRecs.length) return null;
    for (let k = 0; k < layers.length; k++) if (layers[k].id !== guidOf(this.layerRecs[k])) return null;
    const out = held.read(LAYER_OBJECTS_OP, [held.id, this.info.units ?? null]);
    return out === NO_WASM || !Array.isArray(out) ? null : (out as ModuleLayer[]);
  }

  /** the name indexes of the top-level records other than the name table (and the worksheets, when no object reads one), and of the classes: a rename of one of them is built whole (objectIndex's names) */
  private fixedNames(sheetsUnread: boolean): Set<number> {
    const out = new Set<number>();
    for (const r of this.roots) if (r.type !== 55 && !(sheetsUnread && r.type === WORKSHEET)) out.add(r.nameIndex);
    for (const r of this.classRecs.values()) out.add(r.nameIndex);
    return out;
  }

  /** A dimension's facts for the DXF writer's DIMENSION (linear, angular, radius or diameter, by its kind), or null for any other object. */
  dimensionOf(id: string): AnyDimensionFacts | null {
    const r = this.rec(id);
    return r && r.type === DIMENSION ? dimensionFactsOf(r.data, objectChildren(r)) : null;
  }

  /** The heights of a 3D locus's or 3D polygon's points in the model (mm), or null for any other object and for one all at 0. */
  pointHeightsOf(id: string): number[] | null {
    const r = this.rec(id);
    const at = r && (r.type === LOCUS3D || r.type === POLY3D) ? points3d(r.data, r.type) : null;
    if (!at) return null;
    const z = Array.from({ length: at.n }, (_, i) => f64(r!.data, at.at + at.size * i + 16));
    return z.every(Number.isFinite) && z.some((v) => v !== 0) ? z : null;
  }

  /** Attributes as drawn: the groups its BY_CLASS flags name come from its class. */
  attrsOf(r: Rec): Attributes | null {
    const a = readAttrs(r.data);
    return a && resolveAttrs(a, u16(r.data, BY_CLASS), this.classRecs.get(r.classIndex)?.data);
  }

  private info_(r: Rec, id: string, layerId: string, parentId: string | null, shape: Shape | null, m: Affine): ObjectInfo {
    const kids = r.type === MESH ? meshKids(r) : null;
    const map = kids ? kids.fillMapping : r.children.find((c) => c.type === FILL_MAPPING);
    const fill = map && readFillMapping(map.data);
    const marks = readMarkers(r);
    const shadow = kids && !kids.shadow ? null : readDropShadow(r);
    // the keys are set in the order an object literal would list them (an object's keys are read in that order, by
    // the dumps and the checks), without a spread of an empty object for each optional key; shape and attrs follow
    // the name, so they are set after it, and the literal is cast until then
    const info = {
      id,
      type: r.type,
      typeName: r.typeName,
      kind: kindOf(r.type, shape),
      layerId,
      parentId,
      classIndex: r.classIndex,
      className: this.names.get(r.classIndex) ?? "",
    } as ObjectInfo;
    if (r.nameIndex && this.names.get(r.nameIndex)) info.name = this.names.get(r.nameIndex);
    info.shape = shape;
    info.attrs = this.attrsOf(r);
    if (r.data.length >= ATTR_END) info.byClass = byClassGroups(u16(r.data, BY_CLASS));
    if (r.type === 15) info.symbol = u16(r.data, 0x8e);
    if (r.type === 15 || r.type === PLUGIN) {
      info.insertion = insertionOf(r, m);
      info.turned = turnOf(r);
    }
    if (r.type === WORKSHEET_IMAGE) Object.assign(info, worksheetOf(r));
    if (inSolid(r) || r.type === POLY3D || r.type === LOCUS3D) info.wireframe = true;
    if (MOVABLE_3D.has(r.type)) Object.assign(info, placedBounds(r, m));
    // a viewport covers its box, whatever annotations it holds
    if (r.type === VIEWPORT && viewportBox(r.data)) info.bounds = viewportBox(r.data)!;
    if (fill) info.fillMap = { origin: applyAffine(m, fill.points[0]), u: applyAffine(m, fill.points[1]), v: applyAffine(m, fill.points[2]), shape: fill.shape };
    // a mirroring placement (a flipped symbol) turns slashes the other way
    if (marks) info.markers = m.a * m.d - m.b * m.c < 0 ? mirrorMarkers(marks) : marks;
    if (shadow) info.shadow = shadow;
    return info;
  }

  /** Drawables of a symbol definition placed by the instance's matrix.
   *  Ids are "<instance id>/<n>" and read-only. */
  private expandSymbol(inst: Rec, instId: string, layerId: string, outer: Affine = IDENTITY): ObjectInfo[] {
    const sym = this.symbols.get(u16(inst.data, 0x8e));
    if (!sym) return [];
    const out = this.symbolDrawables(sym, composeAffine(outer, readInstancePlacement(inst.data)), 0).map(({ rec, shape, m, within, pdf }, n) => {
      let info = this.info_(rec, `${instId}/${n}`, layerId, instId, shape, m);
      if (pdf) info.attrs = this.placedPdfAttrs(pdf.plugin, pdf.placed, false);
      if (shape.page) info = pagePart(info, shape.page, rec, m);
      if (within.length) info.inClasses = within;
      return info;
    });
    // the meshes and solids of a definition with no 2D drawing show from above, as one on a layer does (meshPlan)
    for (const { rec, place, within } of this.symbolMeshes(sym, instancePlacement3(inst.data), 0)) {
      const plan = placedMeshPlan(rec, place);
      if (!plan?.lines.length) continue;
      const m = composeAffine(outer, { a: place[0], b: place[1], c: place[3], d: place[4], e: place[9], f: place[10] });
      const info = this.info_(rec, `${instId}/${out.length}`, layerId, instId, null, m);
      // upright, the mesh's own lines with the placement to the layer; tilted, its lines seen from above, then outer
      info.planLines = plan.lines;
      const placeTo = plan.upright ? m : outer;
      if (!isIdentity(placeTo)) info.planPlace = placeTo;
      const box = planLinesBox(info);
      if (box) info.bounds = box;
      if (within.length) info.inClasses = within;
      out.push(info);
    }
    return out;
  }

  /**
   * The meshes and solids (showsEdges) a definition shows in Top/Plan, each with its 3D placement (`place`, the instances' matrices it is
   * placed through) and `within` (as symbolDrawables gives it): those of a definition with no 2D drawing of its own
   * (one with a 2D drawing shows only that), in it, its groups and the definitions it places, not those of a plug-in
   * object or a light.
   */
  private symbolMeshes(sym: Rec, place: Placement3, depth: number): Array<{ rec: Rec; place: Placement3; within: number[] }> {
    const found: Array<{ rec: Rec; place: Placement3; within: number[] }> = [];
    if (depth > 8 || this.hasPlanGeometry(sym)) return found;
    const collect = (parent: Rec): void => {
      for (const c of objectChildren(parent)) {
        if (this.notInPlan(parent, c) || this.unlistedPath(parent, c)) continue;
        if (c.type === MESH || showsEdges(c)) found.push({ rec: c, place, within: [] });
        else if (c.type === GROUP) collect(c);
        else if (c.type === 15) {
          const inner = this.symbols.get(u16(c.data, 0x8e));
          if (!inner) continue;
          const own = this.names.get(c.classIndex) === NONE_CLASS ? [] : [c.classIndex];
          for (const s of this.symbolMeshes(inner, composePlacement3(place, instancePlacement3(c.data)), depth + 1)) found.push({ ...s, within: [...own, ...s.within] });
        }
      }
    };
    collect(sym);
    return found;
  }

  /**
   * A worksheet image (type 56) as the cells it shows: a filled rectangle per filled cell and a
   * text per cell with a value, cropped to the image's bounds. Ids are "<image id>/<n>" and
   * read-only.
   */
  private expandWorksheet(img: Rec, imgId: string, layerId: string, m: Affine): ObjectInfo[] {
    const placed = readWorksheetImage(img.data);
    const sheet = placed && this.worksheets.get(placed.worksheet);
    const grid = sheet && readWorksheet(sheet, this.names, this.meta.units);
    if (!placed || !grid) return [];
    const k = MM_PER_POINT * placed.scale;
    const xs = [placed.box.x0];
    for (const w of grid.colWidths) xs.push(xs[xs.length - 1] + w * k);
    const ys = [placed.box.y1];
    for (const h of grid.rowHeights) ys.push(ys[ys.length - 1] - h * k);
    const clip = mapBox(m, placed.bounds);
    const out: ObjectInfo[] = [];
    const add = (shape: Shape, attrs: Attributes) =>
      out.push({ ...this.info_(img, `${imgId}/${out.length}`, layerId, imgId, shape, m), kind: shape.kind, attrs, ...(clip ? { clip } : {}) });
    for (const cell of grid.cells) {
      const x0 = xs[cell.col];
      const x1 = xs[Math.min(cell.col + cell.colSpan, grid.colWidths.length)];
      const y1 = ys[cell.row];
      const y0 = ys[Math.min(cell.row + cell.rowSpan, grid.rowHeights.length)];
      if (cell.fill !== null) {
        const rect = rectShape(x0, y0, x1, y1, m);
        add(rect, { ...WORKSHEET_FILL, fillFore: cell.fill, fillBack: cell.fill });
      }
      if (cell.text) {
        const text = worksheetText(cell, x0, y0, x1, y1, k, m);
        add(text, WORKSHEET_TEXT);
      }
    }
    return out;
  }

  /**
   * Drawables of definition `sym` under `m`, nested instances expanded: each with its own record, so its own
   * attributes, and `within`, the classes of the nested instances it is placed through (outermost first; one in
   * the None class follows its container, as on a layer).
   */
  private symbolDrawables(sym: Rec, m: Affine, depth: number): SymbolDrawable[] {
    const found: SymbolDrawable[] = [];
    if (depth > 8) return found;
    const collect = (parent: Rec, m: Affine, plan: boolean) => {
      const pdf = parent.type === PLUGIN ? placedPdfOf(parent, outlineOf) : null;
      for (const c of objectChildren(parent)) {
        if (this.notInPlan(parent, c) || this.unlistedPath(parent, c)) continue;
        if (plan && !this.isPlanPart(c)) continue;
        // a symbol's light objects are part of its 3D model (a light fixture's): Edit Symbol shows them
        if (c.type === LIGHT) continue;
        if (c.type === 15) {
          const inner = this.symbols.get(u16(c.data, 0x8e));
          if (inner) {
            const own = this.names.get(c.classIndex) === NONE_CLASS ? [] : [c.classIndex];
            for (const s of this.symbolDrawables(inner, composeAffine(m, readInstancePlacement(c.data)), depth + 1)) {
              found.push({ ...s, within: [...own, ...s.within] });
            }
          }
          continue;
        }
        if (pdf?.frame === c) {
          const of = { plugin: parent, placed: pdf };
          const s = placedShape(pdf.crop ?? c, m);
          if (s) found.push({ rec: c, shape: s, m, within: [], pdf: of });
          if (pdf.page) found.push({ rec: c, shape: pageShape(pdf.page, pageCorners(pdf.page, c, m)), m, within: [], pdf: of });
          continue;
        }
        const s = placedShape(c, m);
        if (s) found.push({ rec: c, shape: s, m, within: [] });
        if (c.type === PLUGIN) collect(c, composeAffine(m, readPluginMatrix(c.data)), plan || this.hasPlanGeometry(c));
        else if (OWN_FRAME.has(c.type)) collect(c, frameView(c, m), plan);
        else collect(c, m, plan);
      }
    };
    collect(sym, m, this.hasPlanGeometry(sym));
    return found;
  }

  /**
   * The attributes a placed PDF's outline is drawn with: the object's own (its frame's stored ones are other values, which
   * Vectorworks doesn't draw with), with no line round a crop (Vectorworks's own previews have none, even where the record's
   * Crop Visible is on). `held`: the object's opacity is given to its parts by the walk (Held), so it isn't in these.
   */
  private placedPdfAttrs(plugin: Rec, pdf: PlacedPdf, held: boolean): Attributes | null {
    const own = this.attrsOf(plugin);
    if (!own) return null;
    return { ...own, ...(held ? { fillOpacity: 100, penOpacity: 100 } : {}), ...(pdf.crop ? { lineStyle: 0 } : {}) };
  }

  /**
   * Whether a plug-in or symbol definition has 2D geometry besides its 3D parts. Top/Plan shows only
   * that part of one that has it (a cabinet's footprint, not the profiles of the panels its 3D model
   * is built from, nor a door's 3D hardware symbols).
   */
  private hasPlanGeometry(r: Rec): boolean {
    let has = this.planParts.get(r.data);
    if (has === undefined) {
      // a symbol that holds an instance of itself counts as 3D while it is being looked at
      this.planParts.set(r.data, false);
      // a plug-in's profile group isn't drawn, so 2D in it doesn't count
      has = objectChildren(r).some((c) => !(r.type === PLUGIN && isProfileGroup(c)) && this.isPlanPart(c) && (c.type === 15 || shapeOf(c) !== null || this.hasPlanGeometry(c)));
      this.planParts.set(r.data, has);
    }
    return has;
  }

  /**
   * Whether `c`, a child of `parent`, is something plan leaves out: a roof's own lines (the edges it was
   * made from), or a plug-in's group: its profile group, its selection group when it draws something
   * else in plan (a wall feature draws only that), or a Landmark plant's path (the line its plants are
   * spread along) unless its Poly Display shows it. Other plug-ins' path groups are kept unlisted
   * (unlistedPath).
   */
  private notInPlan(parent: Rec, c: Rec): boolean {
    // Vectorworks' DWG export of both public roofs (two_edges, hip) leaves out the four lines under the
    // roof object, and draws each face's outline
    if (parent.type === ROOF && c.type === LINE) return true;
    if (parent.type !== PLUGIN) return false;
    if (isProfileGroup(c)) return true;
    if (isPathGroup(c) && this.pluginName(parent) === LANDMARK_PLANT) {
      const shown = this.recordsOf(parent).find((r) => r.parametric)?.fields.find((f) => f.name === "poly display")?.value;
      return shown === undefined || shown === "None";
    }
    if (!isSelectionGroup(c)) return false;
    let besides = this.planBesides.get(parent.data);
    if (besides === undefined) {
      besides = objectChildren(parent).some((k) => !isProfileGroup(k) && !isSelectionGroup(k) && this.isPlanPart(k) && (k.type === 15 || shapeOf(k) !== null || this.hasPlanGeometry(k)));
      this.planBesides.set(parent.data, besides);
    }
    return besides;
  }

  /**
   * Whether `c`, a child of `parent`, is a plug-in's data that is indexed unlisted: found by its id, so
   * the plug-in can be reshaped through it (pluginPath, pluginParts), and not drawn, picked or exported,
   * as Vectorworks doesn't draw it. A plug-in's path group (vwx-objects.md 86: Vectorworks' DWG export
   * of a slab, a slab style and a site model leaves it out; a Landmark plant's path is notInPlan's), a
   * Space's kept boundaries and its ghps group (SPACE_DATA), and a placed PDF's crop (its frame is drawn as it).
   */
  private unlistedPath(parent: Rec, c: Rec): boolean {
    if (parent.type !== PLUGIN) return false;
    if (isPathGroup(c)) return this.pluginName(parent) !== LANDMARK_PLANT;
    if (isPdfCrop(c)) return isPlacedPdf(parent);
    return SPACE_DATA.some((t) => hasAuxTag(c, t)) && this.pluginName(parent) === SPACE_PLUGIN;
  }

  /**
   * False for a 3D part of a plug-in or symbol: a solid, a light object, an instance of a symbol that is all 3D,
   * or a 2D object of its 3D model on a vertical plane (standsUp).
   */
  private isPlanPart(c: Rec): boolean {
    if (SOLIDS.has(c.type) || c.type === LIGHT) return false;
    const model = c.parent && c.type !== 15 && c.type !== PLUGIN ? modelGroupPlan(c.parent.data) : null;
    const s = model && shapeOf(c);
    if (s && standsUp(s, model)) return false;
    const def = c.type === 15 ? this.symbols.get(u16(c.data, 0x8e)) : undefined;
    return !def || this.hasPlanGeometry(def);
  }

  // ---- symbol definitions (resources) ---------------------------------------

  symbolDefs(): SymbolInfo[] {
    if (this.symbolsAt !== turnStepsGeneration()) this.symbolList = null;
    this.symbolsAt = turnStepsGeneration();
    if (!this.symbolList) {
      // the module's list on a held drawing (held_reads.rs): sorted there when every name is printable ASCII, else in record
      // order and sorted here with localeCompare, as below
      const ascii = [...this.names.values()].every((s) => /^[\x20-\x7e]*$/.test(s));
      // (a drawing with no symbol definitions has nothing for the module to read: the TypeScript's empty list is as quick)
      const held = this.symbols.size > 0 ? (this.heldFirst(ascii ? SYMBOL_DEFS_ASCII_OP : SYMBOL_DEFS_OP, (id) => [id]) as SymbolInfo[] | null) : null;
      if (held) {
        this.symbolList = ascii ? held : held.sort((a, b) => a.folder.localeCompare(b.folder) || a.name.localeCompare(b.name));
        return this.symbolList.map((d) => ({ ...d, ...(d.folders ? { folders: [...d.folders] } : {}), bbox: d.bbox && { ...d.bbox } }));
      }
      const out: SymbolInfo[] = [];
      for (const [index, r] of this.symbols) {
        let bbox: BBox | null = null;
        for (const { shape } of this.symbolDrawables(r, IDENTITY, 0)) bbox = unionShapeBox(bbox, shape);
        const folder = r.parent?.type === FOLDER ? (this.names.get(r.parent.nameIndex) ?? "") : "";
        const folders: string[] = [];
        for (let p = r.parent; p?.type === FOLDER; p = p.parent) folders.unshift(this.names.get(p.nameIndex) ?? "");
        out.push({ index, name: this.names.get(index) ?? `Symbol ${index}`, folder, folders, bbox });
      }
      this.symbolList = out.sort((a, b) => a.folder.localeCompare(b.folder) || a.name.localeCompare(b.name));
    }
    return this.symbolList.map((d) => ({ ...d, ...(d.folders ? { folders: [...d.folders] } : {}), bbox: d.bbox && { ...d.bbox } }));
  }

  symbolShapes(index: number): Shape[] {
    const r = this.symbols.get(index);
    if (!r) return [];
    // kept per definition for the records and 3D resolution they were read at (as symbolDefs keeps its list), each call
    // a new array of the same shapes: the walk already hands back shapeOf's kept shape for a part at the identity
    if (this.symbolShapesFor?.datas !== this.dataList || this.symbolShapesFor.at !== turnStepsGeneration()) {
      this.symbolShapesFor = { datas: this.dataList, at: turnStepsGeneration(), lists: new Map() };
    }
    let list = this.symbolShapesFor.lists.get(index);
    if (!list) {
      // in the module (held_reads.rs's op 1135, model_index.rs's symbol_drawables), else the walk here
      const held = this.heldFirst(SYMBOL_SHAPES_OP, (id) => [id, index]);
      list = held ? (held as Shape[]) : this.symbolDrawables(r, IDENTITY, 0).map((f) => f.shape);
      this.symbolShapesFor.lists.set(index, list);
    }
    return list.slice();
  }

  /**
   * What a definition with no 2D drawing looks like from above: the faces of its 3D parts as closed triangles in plan (the
   * outline of all of them, when there are very many), in symbol coordinates. Empty when it has no 3D parts either.
   */
  symbolPlan(index: number): Shape[] {
    const r = this.symbols.get(index);
    if (!r) return [];
    const held = this.heldOfRec(SYMBOL_PLAN_OP, r);
    if (held !== undefined) return planOfAnswer(held);
    const flat: number[] = [];
    for (const c of objectChildren(r)) for (const { triangles: t } of objectTriangles(this, c)) for (let i = 0; i + 2 < t.length; i += 3) flat.push(t[i], t[i + 1]);
    const tri = (a: Pt, b: Pt, c: Pt, closed = true): Shape => ({ kind: "polygon", points: [a, b, c], closed, bbox: { x0: Math.min(a.x, b.x, c.x), y0: Math.min(a.y, b.y, c.y), x1: Math.max(a.x, b.x, c.x), y1: Math.max(a.y, b.y, c.y) } });
    const corners: Pt[] = [];
    for (let i = 0; i + 1 < flat.length; i += 2) if (Number.isFinite(flat[i]) && Number.isFinite(flat[i + 1])) corners.push({ x: flat[i], y: flat[i + 1] });
    if (corners.length < 3) return [];
    if (corners.length <= 3 * 3000) {
      const out: Shape[] = [];
      for (let i = 0; i + 2 < corners.length; i += 3) out.push(tri(corners[i], corners[i + 1], corners[i + 2]));
      return out;
    }
    // too many to draw as faces: the convex outline of all their corners
    const hull = hullOf(corners);
    if (hull.length < 3) return [];
    const bbox = hull.reduce((b, p) => ({ x0: Math.min(b.x0, p.x), y0: Math.min(b.y0, p.y), x1: Math.max(b.x1, p.x), y1: Math.max(b.y1, p.y) }), { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity });
    return [{ kind: "polygon", points: hull, closed: true, bbox }];
  }

  /**
   * The records the one-shot exports send (pdf's onceRecords): the drawing's records with the object subtrees of the layers the
   * export does not draw left out, so the module packs and builds its Doc over the drawn objects only. `layerIds` are the layers
   * the export draws by id (undefined: the layers the file doesn't hide, as pickLayers takes them); `viewLayers` are the layers
   * its saved views show. A layer that a drawn layer's viewport shows is drawn too (followed to the end of those links). Kept
   * whole: every layer record with its aux data and terminator, the classes, and every record outside the layers (symbol
   * definitions, worksheets and the other resources the drawn objects refer to lie there). Null when nothing is cut, or when a
   * viewport's list can't be read (then every record goes, as before).
   */
  recordsForDrawn(layerIds: readonly string[] | undefined, viewLayers: readonly string[]): Uint8Array[] | null {
    const recs = this.layerRecs;
    const byId = new Map<string, Rec>();
    const byName = new Map<number, Rec>();
    for (const r of recs) {
      byId.set(guidOf(r), r);
      byName.set(r.nameIndex, r);
    }
    const wanted = layerIds === undefined ? null : new Set(layerIds);
    const keep = new Set<Rec>();
    const pending: Rec[] = [];
    const add = (r: Rec | undefined): void => {
      if (r && !keep.has(r)) {
        keep.add(r);
        pending.push(r);
      }
    };
    for (const r of recs) {
      const shown = wanted ? wanted.has(guidOf(r)) : visibility(fits(r.data, LAYER_VIS, 2) ? i16(r.data, LAYER_VIS) : 0) !== "hidden";
      if (shown) add(r);
    }
    for (const id of viewLayers) add(byId.get(id));
    // every layer drawn: nothing to cut
    if (keep.size === recs.length) return null;
    // a viewport shows the layers its list names (sheetViews' rule; a design-layer viewport, dlvpShows' rule): those are drawn
    // too, and their viewports in turn. Every record of a drawn layer is looked at, aux data included (dlvpsOn finds them there).
    while (pending.length > 0) {
      const stack: Rec[] = [pending.pop()!];
      while (stack.length > 0) {
        const o = stack.pop()!;
        if (o.type === VIEWPORT) {
          const lists = viewportLists(o.data);
          if (!lists) return null;
          for (const e of lists.layers) add(byName.get(e.name));
        } else if (o.type === PLUGIN && isDesignLayerViewport(o)) {
          for (const n of dlvpLayerNames(o)) add(byName.get(n));
        }
        for (const c of o.children) stack.push(c);
      }
    }
    // the layer records' object children, which are not kept: each one's subtree is cut out in one run
    const cut: [number, number][] = [];
    for (const r of recs) {
      if (keep.has(r)) continue;
      const aux = auxCount(r);
      r.children.forEach((c, i) => {
        if (i >= aux && c.type !== 0) cut.push([c.index, subtreeEnd(c)]);
      });
    }
    if (cut.length === 0) return null;
    cut.sort((a, b) => a[0] - b[0]);
    const all = this.dataList;
    const out: Uint8Array[] = [];
    let at = 0;
    for (const [from, to] of cut) {
      for (let i = at; i < from; i++) out.push(all.get(i)!);
      at = to + 1;
    }
    for (let i = at; i < all.length; i++) out.push(all.get(i)!);
    return out;
  }

  viewports(layerId: string): ViewportView[] {
    const cached = this.planViews.get(layerId);
    if (cached) return cached;
    const layer = this.layerRec(layerId);
    // a sheet's viewports need no boxes from the object index (the module needs them for design layers only, which stay here)
    const sheet = !!layer && layer.data[layerKindAt(layer.data)] === SHEET_KIND;
    const held = sheet ? (this.heldFirst(VIEWPORTS_OP, (id) => [id, [layerId], null]) as ViewportView[][] | null) : null;
    const out = held ? held[0] : !layer ? [] : sheet ? this.sheetViews(layer) : this.designViews(layer);
    this.planViews.set(layerId, out);
    return out;
  }

  /** A sheet's plan viewports. */
  private sheetViews(sheet: Rec): ViewportView[] {
    const out: ViewportView[] = [];
    const order = new Map(this.layerRecs.map((r, i) => [r.nameIndex, i] as const));
    for (const r of objectWalk(sheet)) {
      if (r.type !== VIEWPORT || !viewportIsPlan(r.data)) continue;
      // a Hidden Line viewport prints its cached line work, drawn as one of its groups
      if (viewportDrawsCache(r)) continue;
      const place = viewportPlacement(r);
      const lists = viewportLists(r.data);
      const scale = viewportScale(r.data);
      if (!place || !lists || scale === null) continue;
      const shown = lists.layers.filter((e) => order.has(e.name));
      if (shown.length === 0) continue;
      shown.sort((x, y) => order.get(x.name)! - order.get(y.name)!);
      const classes = new Map(lists.classes.map((e) => [e.name, visibility(e.visibility)]));
      const layers = shown.flatMap((e) => this.viewportLayers(this.layerRecs[order.get(e.name)!], visibility(e.visibility), classes, undefined, []));
      const styles = this.vizStyles(viewportDataViz(r), layers.map((l) => l.rec));
      out.push({
        id: guidOf(r),
        m: composeAffine(place.m, viewportRotation(r.data)),
        clip: viewportCrop(r, place.sheet, place.clip),
        scale,
        layers: layers.map((l) => l.entry),
        classes,
        ...(styles ? { styles } : {}),
      });
    }
    return out;
  }

  /** The design-layer viewports on a design layer; their layer's scale sets their dashes and markers. */
  private designViews(layer: Rec): ViewportView[] {
    const out: ViewportView[] = [];
    for (const r of this.dlvpsOn(layer)) {
      const shows = this.dlvpShows(r)!;
      const layers = shows.layers.flatMap((l) => this.viewportLayers(l.rec, l.visibility, shows.classes, undefined, [r]));
      const m = readPluginMatrix(r.data);
      out.push({
        id: guidOf(r),
        m,
        clip: this.drawnBox(m, layers) ?? { x0: m.e, y0: m.f, x1: m.e, y1: m.f },
        uncropped: true,
        scale: f64(layer.data, LAYER_SCALE),
        layers: layers.map((l) => l.entry),
        classes: shows.classes,
      });
    }
    return out;
  }

  /**
   * How a viewport whose class visibility is `classes` draws `layer`: what the design-layer
   * viewports on the layer show (each placed by `via` and its own matrix, its class visibility
   * over `classes`), then the layer itself. `path` is the design-layer viewports it is inside.
   */
  private viewportLayers(
    layer: Rec,
    shown: Visibility,
    classes: ReadonlyMap<number, Visibility>,
    via: ViewportLayer["via"],
    path: readonly Rec[],
  ): { rec: Rec; entry: ViewportLayer }[] {
    const out: { rec: Rec; entry: ViewportLayer }[] = [];
    for (const r of path.length < MAX_DLVP_DEPTH ? this.dlvpsOn(layer) : []) {
      const own = classes.get(r.classIndex) ?? this.classVisibility(r.classIndex);
      if (path.includes(r) || own === "hidden") continue;
      const shows = this.dlvpShows(r)!;
      const m = readPluginMatrix(r.data);
      const inner = { m: via ? composeAffine(via.m, m) : m, classes: new Map([...classes, ...shows.classes]) };
      for (const l of shows.layers) out.push(...this.viewportLayers(l.rec, bothShow(bothShow(shown, own), l.visibility), inner.classes, inner, [...path, r]));
    }
    out.push({ rec: layer, entry: { id: guidOf(layer), visibility: shown, ...(via ? { via } : {}) } });
    return out;
  }

  /** The box round what a viewport placed by m draws of its layers (their objects' bounds), or null when they hold nothing. */
  private drawnBox(m: Affine, layers: readonly { entry: ViewportLayer }[]): BBox | null {
    const idx = this.index();
    let box: BBox | null = null;
    for (const { entry } of layers) {
      let b: BBox | null = null;
      for (const o of idx.byLayer.get(entry.id) ?? []) {
        const ob = o.bounds ?? o.shape?.bbox;
        if (ob && [ob.x0, ob.y0, ob.x1, ob.y1].every(Number.isFinite)) b = b ? unionBox(b, ob) : ob;
      }
      if (!b) continue;
      const placed = entry.via ? composeAffine(m, entry.via.m) : m;
      const corners = bboxOfPoints([{ x: b.x0, y: b.y0 }, { x: b.x1, y: b.y0 }, { x: b.x1, y: b.y1 }, { x: b.x0, y: b.y1 }].map((p) => applyAffine(placed, p)));
      if (corners) box = box ? unionBox(box, corners) : corners;
    }
    return box;
  }

  /** The design-layer viewports on a layer, at its top level or in its groups, in stacking order. */
  private dlvpsOn(layer: Rec): Rec[] {
    if (!this.dlvps) {
      this.dlvps = new Map();
      for (const r of filterRecsOfType(this.recChunks, PLUGIN)) {
        if (!isDesignLayerViewport(r)) continue;
        let p = r.parent;
        while (p && p.type === GROUP) p = p.parent;
        if (p?.type !== LAYER) continue;
        const list = this.dlvps.get(p);
        if (list) list.push(r);
        else this.dlvps.set(p, [r]);
      }
    }
    return this.dlvps.get(layer) ?? [];
  }

  /**
   * What a design-layer viewport shows: the layers it has entries for, in stacking order, with the
   * visibility its list gives them (those it hides left out), and the class visibility it sets.
   * Null when `r` is not one.
   */
  dlvpShows(r: Rec): { layers: { rec: Rec; visibility: Visibility }[]; classes: ReadonlyMap<number, Visibility> } | null {
    if (!isDesignLayerViewport(r)) return null;
    const list = dlvpList(r);
    const order = new Map(this.layerRecs.map((l, i) => [l.nameIndex, i] as const));
    const names = [...new Set(dlvpLayerNames(r))].filter((n) => order.has(n)).sort((x, y) => order.get(x)! - order.get(y)!);
    return {
      layers: names
        .map((n) => ({ rec: this.layerRecs[order.get(n)!], visibility: visibility(list.layers.get(n) ?? 0) }))
        .filter((l) => l.visibility !== "hidden"),
      classes: new Map([...list.classes].map(([n, v]) => [n, visibility(v)])),
    };
  }

  /** A class's own visibility (visible when the drawing has no such class). */
  private classVisibility(index: number): Visibility {
    const c = this.classRecs.get(index);
    return c ? visibility(i16(c.data, CLASS_VIS)) : "visible";
  }

  /**
   * How data visualisations redraw what a sheet's sections, elevations and details draw from the
   * copy they cache, by object id, or null when none of them applies one. Each cached piece is
   * tested on its own class and material (a cut wall's components keep their materials). The cache
   * doesn't say which layer a piece came from, so a test on layer or story never matches it, and
   * the viewport's annotations are left as they are.
   */
  viewportStyles(layerId: string): ReadonlyMap<string, StyleOverride> | null {
    if (this.cachedViewStyles.has(layerId)) return this.cachedViewStyles.get(layerId)!;
    // The first call on a held drawing answers every sheet at once in the module (op 1101: the data visualisations are read
    // once there, and each sheet is walked on the module's copy). A sheet with no section or detail that holds data
    // visualisations is null there, and one that has them is handed over (the TypeScript below styles it). Each layer is
    // cached here as the TypeScript caches it, so a later call is the TypeScript's.
    // Only the sheet asked for is walked in the module (2026-12-15: answering every sheet at once cost 2.7 ms against the
    // TypeScript's 2.0 ms on Ladybug, which has sheets the caller never reads); the others come on their own calls.
    const held = this.layerIds().includes(layerId) ? (this.heldFirst(VIEWPORT_STYLES_OP, (id) => [id, [layerId]]) as (ReadonlyMap<string, StyleOverride> | null)[] | null) : null;
    if (held && held.length === 1) {
      this.cachedViewStyles.set(layerId, held[0]);
      return held[0];
    }
    this.vizs ??= readDataViz(filterRecsOfType(this.recChunks, AUX));
    const idx = this.index();
    const out = new Map<string, StyleOverride>();
    const sheet = this.layerRec(layerId);
    const unknown = { layer: "", story: null };
    for (const r of sheet ? objectWalk(sheet) : []) {
      if (r.type !== VIEWPORT || viewportIsPlan(r.data)) continue;
      const vizs = viewportDataViz(r)
        .map((g) => this.vizs!.get(g))
        .filter((v): v is DataViz => !!v);
      if (vizs.length === 0) continue;
      const visit = (parent: Rec): void => {
        for (const c of objectChildren(parent)) {
          if (onViewportSheet(c)) continue;
          const o = idx.objects.get(guidOf(c));
          const s = o?.shape ? (this.fieldStyle(vizs, o, unknown) ?? this.vizStyle(vizs, o, unknown)) : null;
          if (s) out.set(o!.id, s);
          visit(c);
        }
      };
      visit(r);
    }
    const styles = out.size > 0 ? out : null;
    this.cachedViewStyles.set(layerId, styles);
    return styles;
  }

  worksheetContents(index: number): WorksheetContents | null {
    const rec = this.worksheets.get(index);
    if (!rec) return null;
    // on the module's copy when it is in step and the sheet is big enough to repay the call (op 1132's flat answer)
    if (this.mirror?.built && sheetEntriesFilled(rec.data) >= WORKSHEET_CONTENTS_MIN_ENTRIES) {
      const held = this.heldInStep(WORKSHEET_CONTENTS_FLAT_OP, index, rec);
      if (held !== null) return contentsOfFlat(held);
    }
    return readWorksheetContents(rec, this.names, this.meta.units);
  }

  /** The drawing's objects as database rows search them, read once per state of the drawing. */
  databaseIndex(): DatabaseIndex {
    if (this.liveIndex?.datas !== this.dataList) this.liveIndex = { datas: this.dataList, index: databaseIndex(this) };
    return this.liveIndex.index;
  }

  /** What a typed formula's names mean in this drawing: name-table indices (a layer's own for a layer name) and record formats' fields. */
  formulaContext(): ParseContext {
    const byName = new Map<string, number>();
    for (const l of this.layerRecs) if (l.nameIndex) byName.set(this.layerName(l), l.nameIndex);
    for (const [i, n] of this.names) byName.set(n, i);
    return {
      nameIndex: (name) => byName.get(name) ?? 0,
      field: (rec, field) => {
        const index = byName.get(rec);
        const def = index ? this.formatDef(index) : null;
        const f = def?.fields.find((x) => x.name === field);
        return f ? { type: f.type, offset: f.off } : null;
      },
    };
  }

  /**
   * The session's recalculateWorksheets worked out in the module on its copy of the drawing (op 1093), its context
   * built there from the records: the records it changes (by index, with their new bytes) and the worksheets that
   * changed, in the order they first changed. Null when the TypeScript works it out: no worksheet to work out, no module,
   * no copy, an open
   * symbol definition or viewport annotations (indexed as layers of their own), no units, or anything the module hands
   * over (an object a database row lists without a name index, which the TypeScript allots one).
   */
  recalcWorksheetsHeld(kept: ReadonlyMap<number, ReadonlyMap<string, string>>, only?: readonly number[]): { sets: [number, Uint8Array][]; changed: number[] } | null {
    if (this.openDef !== null || this.openAnno !== null) return null;
    let bytes = 0;
    for (const [index, r] of this.worksheets) if (!only || only.includes(index)) bytes += r.data.length;
    // (the module wins at every size since an edit patches its copy rather than letting it go, held_doc.rs's patch_doc
    // and shift_doc: vwxRecalcWasm.check.ts's timings)
    if (bytes === 0) return null;
    const units = this.info.units;
    if (typeof units !== "string") return null;
    const held = this.heldMirror();
    if (!held) return null;
    const keptIn = [...kept].map(([index, cells]) => [index, [...cells].map(([key, text]) => [...key.split(",").map(Number), text])]);
    const out = held.read(RECALC_WORKSHEETS_OP, [held.id, units, keptIn, only ? [...only] : null] as never);
    return out === NO_WASM ? null : (out as { sets: [number, Uint8Array][]; changed: number[] });
  }

  /**
   * The pdf package's exportPdf made from the module's copy of the drawing (pdf_write/gather.rs): the file, and what its
   * notes are made of (pages scaled, characters written as ?, the kind of each picture left out). Null when the
   * TypeScript makes it: no module or copy, an open symbol definition or viewport annotations (indexed as layers of
   * their own), no units, or anything the module hands over. `opts` are exportPdf's, the version settled.
   */
  exportPdfHeld(opts: {
    version: string;
    layerIds?: readonly string[];
    views?: readonly unknown[];
    includeHiddenClasses?: boolean;
    pageSize?: { width: number; height: number };
    title?: string;
    /** the gate: the module answers only from an object index it has built or can patch (no copy yet means none) */
    warmOnly?: boolean;
    /** the ids hidden in the drawing as the export sees it (hiddenObjects.ts's withoutHidden): left out, with their children */
    hidden?: readonly string[];
  }): { bytes: Uint8Array; scaled: number; unwritten: number; leftOut: string[] } | null {
    if (this.openDef !== null || this.openAnno !== null) return null;
    const units = this.info.units;
    if (typeof units !== "string") return null;
    // A drawing with no copy open has no index in the module, so the gate turns it away: opening the copy (the whole
    // records in) for that cost the unwarmed export 40 to 110% more than the TypeScript's (2026-12-15, the small sheet
    // 12.7 against 9.1 ms, a 1.3 MB sample 156 against 72)
    if (opts.warmOnly === true && !this.mirror) return null;
    const held = this.heldMirror();
    if (!held) return null;
    const out = held.read(EXPORT_PDF_OP, [held.id, units, opts] as never);
    return out === NO_WASM ? null : (out as { bytes: Uint8Array; scaled: number; unwritten: number; leftOut: string[] });
  }

  /**
   * The svg package's exportSvgParts made from the module's copy of the drawing (svg_held.rs, with svg_write.rs, the
   * writer svg.wasm runs): the parts of the file's text for those layers. `warmOnly` leaves a drawing whose object index
   * the module hasn't built (or can't patch) to the TypeScript. Null when the TypeScript makes it: no module or copy, an
   * open symbol definition or viewport annotations, no units, or anything the module hands over.
   */
  exportSvgHeld(layerIds: readonly string[], warmOnly: boolean): string[] | null {
    if (this.openDef !== null || this.openAnno !== null) return null;
    const units = this.info.units;
    if (typeof units !== "string") return null;
    const held = this.heldMirror();
    if (!held) return null;
    const out = held.read(EXPORT_SVG_OP, [held.id, units, [...layerIds], warmOnly] as never);
    return out === NO_WASM ? null : (out as string[]);
  }

  /**
   * The pdf package's layersPage made from the module's copy of the drawing (pdf_write/gather.rs, operation 1116): the
   * page of the layers' drawings at 1:`scale`, its pictures and extra fonts as the TypeScript gives them. `warmOnly`
   * leaves a drawing whose object index the module hasn't built (or can't patch) to the TypeScript. Undefined when the
   * TypeScript makes it (no module or copy, an open symbol definition or viewport annotations, no units, or anything the
   * module hands over); null when nothing is drawn, as layersPage gives.
   */
  layersPageHeld(layerIds: readonly string[], scale: number, warmOnly: boolean, hidden: readonly string[] = []): LayersPageHeld | null | undefined {
    if (this.openDef !== null || this.openAnno !== null) return undefined;
    const units = this.info.units;
    if (typeof units !== "string") return undefined;
    // no copy open, no index in the module for warmOnly to find (see exportPdfHeld): the copy is not opened for it
    if (warmOnly && !this.mirror) return undefined;
    const held = this.heldMirror();
    if (!held) return undefined;
    // `hidden`: the ids hidden in the drawing as the export sees it (hiddenObjects.ts), left out of the page by the module
    const out = held.read(LAYERS_PAGE_OP, [held.id, units, [...layerIds], scale, warmOnly, [...hidden]] as never);
    return out === NO_WASM ? undefined : (out as LayersPageHeld | null);
  }

  /**
   * The dxf package's exportDxfParts made from the module's copy of the drawing (dxf_held.rs, with the writer dxf_write
   * holds, the one dxf.wasm runs): the parts of the file, and the report's counts. `opts` are DxfOptions with the version
   * settled (the default R12 written out). `warmOnly` leaves a drawing whose object index the module hasn't built (or
   * can't patch) to the TypeScript. Null when the TypeScript writes it: no module or copy, an open symbol definition or
   * viewport annotations, no units, or anything the module hands over (symbol definitions, 3D, lights: see dxf_held.rs).
   */
  exportDxfHeld(opts: { version: string; layerIds?: readonly string[]; layersFrom: string; symbols: string }, warmOnly: boolean): { parts: string[]; notes: [string, number][] } | null {
    if (this.openDef !== null || this.openAnno !== null) return null;
    const units = this.info.units;
    if (typeof units !== "string") return null;
    // no copy open, no index in the module for warmOnly to find: the copy is not opened for it (as exportPdfHeld does), so a
    // drawing the export will write in the TypeScript isn't copied into the module first
    if (warmOnly && !this.mirror) return null;
    const held = this.heldMirror();
    if (!held) return null;
    // lightPlugins: the plug-ins whose parameters make a light here (registered by the editor), which the module gates on
    // the 3D model's inputs, as the editor's model3d() reads them: the turn steps, the triangle limit and the Parasolid answers
    // collation: localeCompare's order of the resource names, for the module's resource sort when a name is not ASCII (null when all are)
    const options = { version: opts.version, layerIds: opts.layerIds ? [...opts.layerIds] : null, layersFrom: opts.layersFrom, symbols: opts.symbols, lightPlugins: pluginLightNames(), turnSteps: currentTurnSteps(), csgLimit: csgLimit(), xt: xtAnswersOf(this), collation: collationRanksOf(this.resources()) };
    const out = held.read(EXPORT_DXF_OP, [held.id, units, options, warmOnly] as never);
    if (out === NO_WASM) return null;
    const [parts, notes, queued] = out as [string[], [string, number][], WalkQueued[]];
    this.queueWalked(queued);
    return { parts, notes };
  }

  /** queueXt(data, xt, box, facesArea(tris), owner) for each body a walk in the module met undecoded, in the order it met them. */
  private queueWalked(queued: readonly WalkQueued[]): void {
    for (const q of queued) {
      const data = this.recAt(q.index)!.data;
      queueXt(data, data.subarray(q.start, q.end), { min: [q.box.min[0], q.box.min[1], q.box.min[2]], max: [q.box.max[0], q.box.max[1], q.box.max[2]] }, q.area, this);
    }
  }

  /**
   * Readies exportPdfHeld, exportSvgHeld, layersPageHeld or exportDxfHeld before it is asked: the module's copy of the drawing opened and
   * its index built and kept (the PDF export's index for exportPdf and layersPage, op 1095; the object index for DXF, op 1092), so an
   * export soon after goes to the module whole (its warmOnly gate). Meant
   * for a moment the user is choosing, such as an export dialog: built during the export, the index and V8's collection
   * of the memory it grows cost more than the TypeScript's whole export. For SVG an export of every layer is made there
   * and dropped, which also builds and keeps what a first export would (the line types, hatches and fonts,
   * model_gather.rs's tables; the lookups by id, pdf_write/gather.rs) and grows the module's memory to what the export
   * takes: a first SVG export of a public sample came to 19 ms with it, 49 without (a PDF export made and dropped took 200
   * to 700 ms of the dialog's time on 100,000 objects for a few ms of the export's, so PDF builds the index alone). For the
   * page of Export EPSF (`page`) every layer is drawn there and dropped, which keeps the same tables and lookups for the
   * page's first call (a first call came 0.5 to 1.6 ms slower than a warm one on public samples without them).
   * Nothing when there is no module or copy, or what exportPdfHeld turns away (an open symbol definition or viewport
   * annotations, no units); what the module hands over is dropped too. Edits after it patch the index or let it go.
   * Answers a next step when there is one, for the caller to run in a later idle moment (DXF, below).
   */
  warmHeldExport(kind: "pdf" | "svg" | "page" | "dxf", layerIds?: readonly string[]): WarmStep | undefined {
    if (this.openDef !== null || this.openAnno !== null) return;
    const units = this.info.units;
    if (typeof units !== "string" || !wasm.inUse()) return;
    if (kind === "pdf" || kind === "page") {
      // Three steps, each after a paint (the editor's warmWhileAsking), so the dialog the user is reading paints first: the
      // copy opened, the index built, then one export (or the page) made and dropped. For the PDF the export made is a
      // sample of the drawing (warmSample: the first object of each kind, shape and feature, gather.rs's warm_sample), which
      // reaches the same code as a whole export and so compiles it, at a few ms instead of the whole drawing's 116 to 267 ms
      // at 100,000 to 200,000 objects (2026-12-17). The page is a sample too (warmSample, op 1116's seventh input), for the
      // same reason: the whole drawing's page took 67 to 120 ms at 100,000 objects and 137 to 288 ms at 200,000 (2026-12-17).
      const made = (held: HeldMirror): undefined => {
        if (this.mirror !== held || !wasm.inUse()) return undefined;
        if (kind === "pdf") held.read(EXPORT_PDF_OP, [held.id, units, { version: "1.6", warmSample: true, ...(layerIds ? { layerIds: [...layerIds] } : {}) }] as never);
        else held.read(LAYERS_PAGE_OP, [held.id, units, this.layerIds(), 1, false, [], true] as never);
        return undefined;
      };
      const index = (held: HeldMirror): WarmStep => () => {
        if (this.mirror !== held || !wasm.inUse()) return undefined;
        held.read(PDF_INDEX_COUNTS_OP, [held.id, units] as never);
        return () => made(held);
      };
      return () => {
        const held = this.heldMirror();
        return held ? index(held) : undefined;
      };
    }
    const held = this.heldMirror();
    if (!held) return;
    // DXF: one export made and dropped, which builds the index and what a first export would (the colour and line type
    // tables, the resource and name tables: about 4 ms on a first call of 1 to 300 objects, against 0.2 to 0.8 warm)
    // the resource list (this.resources(), which the collation ranks read) is built here too, so the first export does not build it
    // A drawing with a body the decoder may not have answered (a Parasolid section) is warmed in steps, each no longer than
    // the warm-up was when it handed such a drawing over at its 3D walk: this call ends before the walk (op 1117's stop 1),
    // the next step (a later idle moment) builds the object index (op 1092), which the export's warm gate needs, and the
    // one after walks the layers' 3D (stop 2: ended at the first walk that queues a body, its bodies queued here); the
    // export makes the rest. Bedlam v2: 22, 22 and 88 ms, against 113 when it was handed over (the same run), and 466 with the whole export
    // made in one call. A drawing with a lighting device is handed over at the gate, as before the gate looked under the
    // device (its index alone can take longer than handing over did).
    if (kind === "dxf") {
      const call = (stop: 1 | 2): boolean => {
        if (this.mirror !== held || !wasm.inUse()) return false;
        const out = held.read(EXPORT_DXF_OP, [held.id, units, { version: "r12", layerIds: null, layersFrom: "layers", symbols: "blocks", lightPlugins: pluginLightNames(), turnSteps: currentTurnSteps(), csgLimit: csgLimit(), xt: xtAnswersOf(this), collation: collationRanksOf(this.resources()) }, false, stop] as never);
        if (out === NO_WASM) return false;
        const [parts, , queued] = out as [string[] | null, [string, number][] | null, WalkQueued[]];
        this.queueWalked(queued);
        return parts === null;
      };
      if (!call(1)) return undefined;
      return () => {
        if (this.mirror !== held || !wasm.inUse()) return undefined;
        held.read(INDEX_COUNTS_OP, [held.id, units] as never);
        return () => {
          call(2);
          return undefined;
        };
      };
    }
    if (kind === "svg") held.read(EXPORT_SVG_OP, [held.id, units, this.layerIds(), false] as never);
    return undefined;
  }

  checkWorksheetFormula(text: string, row: number, col: number): { error: string } | { why: string | null } {
    // in the module (model_recalc.rs's op 1184), its parse context read once per state of the drawing (formulaContext
    // here reads every name each call); not inside an open definition or viewport annotations, as the recalculation
    if (this.openDef === null && this.openAnno === null) {
      const held = this.heldFirst(CHECK_FORMULA_OP, (id) => [id, text, row, col]);
      if (held) return held as { error: string } | { why: string | null };
    }
    return formulaCheck(text, this.formulaContext(), { row, col });
  }

  databaseRowProblem(index: number, row: number, spec: DatabaseRowSpec): string | null {
    const rec = this.worksheets.get(index);
    return rec ? databaseRowProblem(rec.data, row, spec, this.formulaContext(), this.databaseIndex()) : "no such worksheet";
  }

  formulaRecords(): { name: string; plugin: boolean; fields: string[] }[] {
    // read once per state of the records (each call a copy): the list sorted is most of a warm call's time
    if (this.formulaList?.datas !== this.dataList) this.formulaList = { datas: this.dataList, list: this.formulaRecordsRead() };
    return this.formulaList.list.map((r) => ({ name: r.name, plugin: r.plugin, fields: r.fields.slice() }));
  }

  private formulaRecordsRead(): { name: string; plugin: boolean; fields: string[] }[] {
    // the module's list in record order (op 1134, flat) is sorted here by localeCompare, as the TypeScript sorts it
    const held = this.heldFirst(FORMULA_RECORDS_OP, (id) => [id]);
    if (held) return formulaRecordsOfFlat(held).sort((a, b) => a.name.localeCompare(b.name));
    const out: { name: string; plugin: boolean; fields: string[] }[] = [];
    for (const r of filterRecsOfType(this.recChunks, RECORD_FORMAT)) {
      if (!r.nameIndex) continue;
      const def = this.formatDef(r.nameIndex);
      const name = this.names.get(r.nameIndex);
      if (def && name !== undefined) out.push({ name, plugin: def.parametric, fields: def.fields.map((f) => f.name) });
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }

  hasLiveWorksheets(): boolean {
    for (const rec of this.worksheets.values()) {
      if (rec.children.some((c) => c.type === DATABASE_BLOCK)) return true;
      if (readWorksheetContents(rec, this.names)?.cells.some((c) => c.kind === "formula")) return true;
    }
    return false;
  }

  worksheetLive(index: number, kept?: ReadonlyMap<string, string>): WorksheetLive | null {
    const rec = this.worksheets.get(index);
    if (!rec) return null;
    // readLive's first step (readSheet's grid, a few bytes read): a worksheet it can't read is null, without a call
    if (!gridAt(rec.data, SHEET_COUNTS, SHEET_TABLE)) return null;
    // in the module (model_recalc.rs's op 1183) on the held copy in step, with recalcWorksheetsHeld's object index (built
    // there only for a worksheet with a database row); not inside an open definition or viewport annotations, whose index
    // is not the layers'
    // (an edit patches the module's copy, held_doc.rs's patch_doc and shift_doc, so the first read after one is not a
    // read of the whole copy again)
    const held = this.mirror;
    const units = this.info.units;
    if (held && this.builtFrom === this.dataList && this.openDef === null && this.openAnno === null && typeof units === "string") {
      const cells = kept ? [...kept].map(([key, text]) => [...key.split(",").map(Number), text]) : [];
      const out = held.read(WORKSHEET_LIVE_OP, [held.id, units, index, cells] as never);
      if (out !== NO_WASM) return out as WorksheetLive | null;
    }
    return readLive(rec, this.databaseIndex(), kept);
  }

  worksheetRows(index: number): string[][] | null {
    const rec = this.worksheets.get(index);
    if (!rec) return null;
    const held = this.heldInStep(WORKSHEET_ROWS_OP, index, rec) as string[][] | null;
    if (held) return held;
    const grid = rec && readWorksheet(rec, this.names, this.meta.units);
    if (!grid) return null;
    const rows = grid.rowHeights.map(() => grid.colWidths.map(() => ""));
    for (const c of grid.cells) if (rows[c.row] && c.col < grid.colWidths.length) rows[c.row][c.col] = c.text;
    return rows;
  }

  worksheetGrid(index: number): WorksheetGrid | null {
    const rec = this.worksheets.get(index);
    if (!rec) return null;
    // on the module's copy when it is in step (op 1133's flat answer)
    const held = this.heldInStep(WORKSHEET_GRID_FLAT_OP, index, rec);
    if (held !== null) return gridOfFlat(held);
    return readWorksheet(rec, this.names, this.meta.units) || null;
  }

  resources(): ResourceInfo[] {
    // The module sorts names by the printable-ASCII table only (localeCompare beyond it is not ported), and hands a drawing
    // with another character back after reading every resource. So a drawing whose name table holds one (Ladybug's and
    // the onoken sample's Japanese names) is read here at once: the module's attempt was 1.6 ms of its own on Ladybug.
    if (!this.resourceList) {
      const ascii = [...this.names.values()].every((s) => /^[\x20-\x7e]*$/.test(s));
      // the module's list in record order (1121) is sorted here, and its tiles completed (withTiles); null when either can't be
      // (below RESOURCES_HELD_MIN_RECORDS the module's fixed cost per call is more than the walk: 0.05 ms against 0.025 on a 526-record drawing)
      // (the answer's typed arrays come in one buffer: one allocation, not one per resource's tile, which was most of the decode)
      // each preview is read here from its record (withHeldPreviews: the answer names the record, it doesn't carry the bytes)
      const heldList = this.dataList.length < RESOURCES_HELD_MIN_RECORDS ? null : ascii
        ? (this.heldFirst(RESOURCES_OP, (id) => [id], { oneBuffer: true }) as ResourceInfo[] | null)
        : (this.heldFirst(RESOURCES_IN_RECORD_ORDER_OP, (id) => [id], { oneBuffer: true }) as ResourceInfo[] | null);
      const held = heldList && withHeldPreviews(heldList, (i) => this.dataList.get(i));
      const list = !held || ascii ? held : withTiles(held, this.recChunks, this.names);
      this.resourceList = list && (ascii ? list : sortResources(list));
      this.resourceList ??= readResources(filterRecsIf(this.recChunks, (t) => RESOURCE_TYPES.has(t)), this.names, (index) => this.formatDef(index));
    }
    return this.resourceList;
  }

  pictureFill(index: number): string | null {
    let colour = this.pictureFills.get(index);
    if (colour === undefined) {
      // a picture fill is a top-level picture record that the fill pattern names; no such record leaves the fill unknown
      const rec = this.recs.find((r) => r.type === PREVIEW_TYPE && r.nameIndex === index);
      colour = rec ? pictureColour(rec) : null;
      this.pictureFills.set(index, colour);
    }
    return colour;
  }

  pictureImage(index: number): PictureImage | null {
    let image = this.pictureImages.get(index);
    if (image === undefined) {
      const rec = this.recs.find((r) => r.type === PREVIEW_TYPE && r.nameIndex === index);
      image = rec ? pictureImage(rec) : null;
      this.pictureImages.set(index, image);
    }
    return image;
  }

  textureShaders(index: number): TextureShader[] {
    const tex = findRecOfType(this.recChunks, TEXTURE, (r) => r.nameIndex === index);
    if (!tex) throw new Error(`no texture #${index}`);
    return textureShaderList(tex, (i) => this.formatDef(i));
  }

  /**
   * File X-ray's analysis (xray/analyse.ts) on the module's copy of this drawing (xray.rs, op 1136), when it is in step with
   * the records and no symbol or annotation is open for editing; null to analyse it in the editor. Input: the file's size,
   * its Snappy chunk count (null when only the size is known), the header's size and the drawing's units.
   */
  heldXray(fileBytes: number, chunks: number | null, headerBytes: number, units: string): unknown {
    const held = this.mirror;
    if (!held || this.builtFrom !== this.dataList || this.openDef !== null || this.openAnno !== null) return null;
    const out = held.read(XRAY_OP, [held.id, fileBytes, chunks, headerBytes, units] as never);
    return out === NO_WASM ? null : out;
  }

  textureUses(index: number): { objects: number; classes: number } {
    const held = this.dataList.length >= HELD_READS_MIN_RECORDS ? (this.heldFirst(TEXTURE_USES_OP, (id) => [id, index]) as { objects: number; classes: number } | null) : null;
    if (held) return held;
    let objects = 0;
    for (const r of this.recChunks) {
      if (isTextureDict(r) && readTextureParts(r.data, r.parent?.type ?? -1).some((p) => p.texture === index)) objects++;
    }
    const classes = [...this.classRecs.values()].filter((c) => c.data.length >= CLASS_TEXTURE + 4 && i32(c.data, CLASS_TEXTURE) === index).length;
    return { objects, classes };
  }

  /**
   * How the data visualisations `guids` (in a viewport's order) redraw the objects of `layers`, or
   * null when none of them changes anything. Each object goes by the first of them that it matches
   * and has a value for. A plug-in or symbol is tested before what it holds, and decides for
   * everything inside it when it matches; what a plug-in draws is never tested on its own. A wall's
   * component pieces are tested one by one, each by its own material.
   */
  private vizStyles(guids: readonly string[], layers: readonly Rec[]): Map<string, StyleOverride> | null {
    this.vizs ??= readDataViz(filterRecsOfType(this.recChunks, AUX));
    const vizs = guids.map((g) => this.vizs!.get(g)).filter((v): v is DataViz => !!v);
    if (vizs.length === 0) return null;
    return this.stylesOf(vizs, layers);
  }

  /**
   * How visualisations the caller made, not read from the file, redraw the objects of one design
   * layer (a Rodeo view setting, such as colouring rooms). A plug-in decides for everything it draws,
   * as on a sheet. Null when none of them changes anything.
   */
  layerVizStyles(layerId: string, vizs: readonly DataViz[]): ReadonlyMap<string, StyleOverride> | null {
    const layer = this.layerRec(layerId);
    if (!layer || vizs.length === 0) return null;
    return this.stylesOf(vizs, [layer]);
  }

  private stylesOf(vizs: readonly DataViz[], layers: readonly Rec[]): Map<string, StyleOverride> | null {
    const idx = this.index();
    const out = new Map<string, StyleOverride>();
    for (const layer of layers) {
      const on = { layer: this.layerName(layer), story: this.names.get(u16(layer.data, LAYER_STORY)) ?? null };
      const own = new Map<string, StyleOverride | null>();
      // what an object decides for what it holds: a group or wall passes on what it was handed
      const handed = (o: ObjectInfo | undefined): StyleOverride | null => {
        if (!o) return null;
        if (!OPEN_CONTAINERS.has(o.type)) return styleOf(o);
        return handed(o.parentId ? idx.objects.get(o.parentId) : undefined);
      };
      const styleOf = (o: ObjectInfo): StyleOverride | null => {
        let s = own.get(o.id);
        if (s !== undefined) return s;
        const parent = o.parentId ? idx.objects.get(o.parentId) : undefined;
        // a by-field visualisation takes the objects that carry its field before what they are handed
        s = this.fieldStyle(vizs, o, on) ?? handed(parent) ?? (parent && this.insidePlugin(parent) ? null : this.vizStyle(vizs, o, on));
        own.set(o.id, s);
        return s;
      };
      for (const o of idx.byLayer.get(guidOf(layer)) ?? []) {
        const s = styleOf(o);
        if (s && o.shape) out.set(o.id, s);
      }
    }
    return out.size > 0 ? out : null;
  }

  /** A plug-in, or anything a plug-in draws. */
  private insidePlugin(o: ObjectInfo): boolean {
    for (let p: ObjectInfo | undefined = o; p; p = p.parentId ? this.index().objects.get(p.parentId) : undefined) {
      if (p.type === PLUGIN) return true;
    }
    return false;
  }

  /** What the first of `vizs` that `o` itself matches does to it; `on` names its layer and story. By-field ones are left to fieldStyle. */
  private vizStyle(vizs: readonly DataViz[], o: ObjectInfo, on: { layer: string; story: string | null }): StyleOverride | null {
    const r = this.index().recs.get(o.id);
    const subject = { plugin: r ? this.pluginName(r) : null, ...on, className: o.className, type: o.type };
    for (const v of vizs) {
      if (v.field || !vizMatches(v.criteria, subject)) continue;
      const key =
        v.by === "C" ? o.className : v.by === OBJECT_STYLE ? r && this.objectStyle(o.id) : v.by === MATERIAL ? r && this.materialOf(r) : ALL_OBJECTS;
      const style = key ? v.values.get(key) : undefined;
      const change = style && this.overrideOf(style, o.attrs?.fillPattern ?? 0);
      // one that changes nothing openvwx draws leaves the object to the next
      if (change && Object.keys(change).length > 0) return change;
    }
    return null;
  }

  /**
   * What the first by-field visualisation in `vizs` does to `o`: it takes the value of its field on
   * the object's own records (its record format's field, as text), and the criteria are tested on the
   * plug-in the object sits in (a Space's finish lines are tested as Space objects). Null when none
   * of them has a value for `o`.
   */
  private fieldStyle(vizs: readonly DataViz[], o: ObjectInfo, on: { layer: string; story: string | null }): StyleOverride | null {
    if (!vizs.some((v) => v.field)) return null;
    const r = this.index().recs.get(o.id);
    if (!r) return null;
    const subject = { plugin: this.pluginAbove(o), ...on, className: o.className, type: o.type, value: (record: string, field: string) => this.fieldTextOf(r, record, field) };
    for (const v of vizs) {
      if (!v.field || !vizMatches(v.criteria, subject)) continue;
      const style = v.values.get(vizFieldValue(v, subject) ?? "");
      const change = style && this.overrideOf(style, o.attrs?.fillPattern ?? 0);
      if (change && Object.keys(change).length > 0) return change;
    }
    return null;
  }

  /** The text of a field of `r`'s attached record of format `record`, or null (no such record, field, or value). */
  private fieldTextOf(r: Rec, record: string, field: string): string | null {
    for (const c of r.children) {
      if (c.type !== RECORD) continue;
      const format = recordFormat(c.data);
      if (this.names.get(format) !== record) continue;
      const fmt = this.formatDef(format);
      const f = fmt && readValues(c.data, fmt)?.find((x) => x.name === field);
      if (f) return fieldText(f.value);
    }
    return null;
  }

  /** The plug-in an object is, or the one it sits in (its name), or null. */
  private pluginAbove(o: ObjectInfo): string | null {
    const idx = this.index();
    for (let p: ObjectInfo | undefined = o; p; p = p.parentId ? idx.objects.get(p.parentId) : undefined) {
      if (p.type === PLUGIN) {
        const r = idx.recs.get(p.id);
        return r ? this.pluginName(r) : null;
      }
    }
    return null;
  }

  /**
   * The material an object is made of: its own, or for a plug-in without one the material all its
   * pieces share (a structural member's 2D fill names it), else null.
   */
  private materialOf(r: Rec): string | null {
    const own = this.ownMaterial(r);
    if (own || r.type !== PLUGIN) return own;
    let shared: string | null = null;
    for (const c of objectWalk(r)) {
      const m = c === r ? null : this.ownMaterial(c);
      if (!m) continue;
      if (shared && m !== shared) return null;
      shared = m;
    }
    return shared;
  }

  /** An object's material: the u32 at +0x88 of the types that have one, a material resource's name index (0 for none). */
  private ownMaterial(r: Rec): string | null {
    if (!MATERIAL_TYPES.has(r.type) || r.data.length < MATERIAL_AT + 4) return null;
    this.materials ??= new Set(filterRecsOfType(this.recChunks, MATERIAL_RESOURCE).map((x) => x.nameIndex));
    const n = u32(r.data, MATERIAL_AT);
    return n !== 0 && this.materials.has(n) ? (this.names.get(n) ?? null) : null;
  }

  /**
   * The style an object follows: a slab's (71) is named at +0x104, a wall's (68) at +0xf7; a
   * plug-in's (a slab plug-in's slab style) by its parameters' Style field.
   */
  private objectStyle(id: string): string | null {
    const r = this.index().recs.get(id);
    if (r?.type === SLAB) return r.data.length >= SLAB_STYLE_AT + 4 ? (this.names.get(u32(r.data, SLAB_STYLE_AT)) ?? null) : null;
    if (r?.type === WALL) return r.data.length >= WALL_STYLE + 4 ? this.wallStyle(r) : null;
    const field = this.records(id)
      .find((r) => r.parametric)
      ?.fields.find((f) => f.name === "Style" && f.kind === "integer");
    return typeof field?.value === "number" ? (this.names.get(field.value) ?? null) : null;
  }

  hasPluginFormat(name: string): boolean {
    for (const [index, n] of this.names) if (n === name && this.formatDef(index)?.parametric) return true;
    return false;
  }

  /** The plug-in an object is (the format name of its parameter record), or null. */
  pluginName(r: Rec): string | null {
    if (r.type !== PLUGIN) return null;
    for (const c of r.children) {
      if (c.type !== RECORD) continue;
      const format = recordFormat(c.data);
      if (this.formatDef(format)?.parametric) return this.names.get(format) ?? null;
    }
    return null;
  }

  /**
   * A visualisation's value as Attributes take it, for an object filled with `fillPattern`; a hatch
   * or line type the file lacks is left as it was. A solid colour given to a tile-filled object is
   * the ground its tile draws on: the published detail sheets show the batt insulation's tile over
   * the visualisation's grey.
   */
  private overrideOf(style: VizStyle, fillPattern: number): StyleOverride {
    const o: StyleOverride = {};
    const f = style.fill;
    if (f?.kind === "none") o.fillPattern = 0;
    else if (f?.kind === "solid" && fillPattern < 0 && this.resources().some((x) => x.kind === "tile" && x.index === -fillPattern)) o.fillBack = f.color;
    else if (f?.kind === "solid") Object.assign(o, { fillPattern: 1, fillBack: f.color });
    else if (f?.kind === "pattern" && f.index > 1) Object.assign(o, { fillPattern: f.index, fillFore: f.fore, fillBack: f.back });
    else if (f?.kind === "hatch") {
      const hatch = this.resources().find((x) => x.kind === "hatch" && x.name === f.name);
      // a hatch draws in its own colours
      if (hatch) o.fillPattern = -hatch.index;
    }
    const p = style.pen;
    if (p?.kind === "none") o.lineStyle = 0;
    else if (p?.kind === "solid") Object.assign(o, { lineStyle: SOLID_PEN, pen: p.color });
    else if (p?.kind === "line-type") {
      const lt = this.lineTypes().find((x) => x.name === p.name);
      if (lt) Object.assign(o, { lineStyle: lt.style, pen: p.color });
    }
    return o;
  }

  viewportIds(layerId: string): string[] {
    // read in the module when it already holds this drawing (model_gather.rs, op 1106: it keeps the drawing's tree between
    // calls, so it beats walking the layer here); never opened for this alone. A module that hands the read back (the
    // drawing closed there) leaves it to the walk below, which gives the same answer.
    const held = this.mirror;
    if (held) {
      const out = held.read(VIEWPORT_IDS_OP, [held.id, [layerId]]);
      if (out !== NO_WASM) return (out as string[][])[0];
    }
    return this.walkViewportIds(layerId);
  }

  /** viewportIds read here: the viewports objectWalk reaches from the layer (what the module's op 1106 is checked against). */
  private walkViewportIds(layerId: string): string[] {
    const sheet = this.layerRec(layerId);
    return sheet ? [...objectWalk(sheet)].filter((r) => r.type === VIEWPORT).map(guidOf) : [];
  }

  wall(id: string): WallInfo | null {
    const r = this.rec(id);
    const w = r?.type === WALL ? readWall(r.data) : null;
    if (!r || !w) return null;
    // its heights as stored less its layer's elevation
    const z = layerElevationOf(r);
    const layers = this.buildUpOf(r, w.thickness, this.wallStyleRec(r));
    return { ...w, bottom: w.bottom - z, top: w.top - z, style: this.wallStyle(r), ...(layers ? { layers } : {}) };
  }

  slab(id: string): SlabInfo | null {
    const r = this.rec(id);
    if (r && this.pluginName(r) === SLAB_PLUGIN) return this.slabPlugin(id, r);
    if (r?.type !== SLAB || r.data.length < SLAB_END) return null;
    const thickness = f64(r.data, SLAB_THICKNESS);
    if (!Number.isFinite(thickness)) return null;
    const layers = this.buildUpOf(r, thickness, this.slabStyleRec(r));
    return { thickness, style: this.objectStyle(id), ...(layers ? { layers } : {}) };
  }

  /**
   * A Slab plug-in's thickness, style and layers: the layers of its own type-69 child (both public Slab plug-ins hold one,
   * 2023 save and 2027 source), its thickness their sum, and its style the one its Style parameter names. Null when it
   * holds no layers, as its thickness is then not read.
   */
  private slabPlugin(id: string, r: Rec): SlabInfo | null {
    const own = r.children.find((c) => c.type === STYLE_LAYERS);
    const read = own ? readStyleLayers(own.data) : null;
    const thickness = read?.reduce((n, l) => n + l.thickness, 0) ?? 0;
    if (!read || !(thickness > 0)) return null;
    const layers = usableLayers(read, thickness);
    return { thickness, style: this.objectStyle(id), ...(layers ? { layers } : {}) };
  }

  /** A wall's or slab's component layers: its own type-69 child, else its style's (`style`, the record it names, or null).
   * Undefined when there are none, or they don't chain and add up to its thickness. */
  private buildUpOf(r: Rec, thickness: number, style: Rec | null): BuildLayer[] | undefined {
    const own = r.children.find((c) => c.type === STYLE_LAYERS);
    return usableLayers(own ? readStyleLayers(own.data) : style ? styleLayersOf(style) : null, thickness);
  }

  heliodon(id: string): HeliodonSun | null {
    const r = this.rec(id);
    if (!r || this.pluginName(r) !== HELIODON) return null;
    const fields = this.records(id).find((x) => x.parametric)?.fields;
    return fields ? readHeliodonSun(new Map(fields.map((f) => [f.name, f.value]))) : null;
  }

  /** The wall style a wall follows, named at +0xf7 when that names one of the drawing's (type 127). */
  private wallStyle(r: Rec): string | null {
    const style = this.wallStyleRec(r);
    return style ? (this.names.get(style.nameIndex) ?? null) : null;
  }

  /** The wall style record (type 127) a wall follows, or null when it names none of the drawing's. */
  private wallStyleRec(r: Rec): Rec | null {
    this.wallStyles ??= new Map(filterRecsOfType(this.recChunks, WALL_STYLE_RESOURCE).map((x) => [x.nameIndex, x]));
    const n = u32(r.data, WALL_STYLE);
    return n !== 0 ? (this.wallStyles.get(n) ?? null) : null;
  }

  /** The slab style record (type 102) a slab follows (+0x104), or null when it names none of the drawing's. */
  private slabStyleRec(r: Rec): Rec | null {
    this.slabStyles ??= new Map(filterRecsOfType(this.recChunks, SLAB_STYLE_RESOURCE).map((x) => [x.nameIndex, x]));
    const n = r.data.length >= SLAB_STYLE_AT + 4 ? u32(r.data, SLAB_STYLE_AT) : 0;
    return n !== 0 ? (this.slabStyles.get(n) ?? null) : null;
  }

  viewport(id: string): ViewportInfo | null {
    const r = this.rec(id);
    const scale = r?.type === VIEWPORT ? viewportScale(r.data) : null;
    if (!r || scale === null) return null;
    const box = viewportBox(r.data);
    if (!box) return null;
    const lists = viewportLists(r.data);
    const listed = new Map(lists?.layers.map((e) => [e.name, visibility(e.visibility)] as const));
    const layers = this.layers();
    const crop = viewportCrop(r, { a: 1 / scale, b: 0, c: 0, d: 1 / scale, e: 0, f: 0 }, box);
    return {
      id,
      name: this.names.get(r.nameIndex) ?? "",
      plan: viewportIsPlan(r.data),
      scale,
      box,
      crop: crop.outline ?? null,
      layers: layers
        .map((l, i) => ({ l, name: this.layerRecs[i].nameIndex }))
        .filter(({ l }) => l.kind === "design")
        .map(({ l, name }) => ({ id: l.id, name: l.name, visibility: listed.get(name) ?? "hidden" })),
      classes: (lists?.classes ?? []).map((e) => ({ index: e.name, visibility: visibility(e.visibility) })),
    };
  }

  objectTextures(id: string): TexturePart[] | null {
    const r = this.rec(id);
    if (!r) return null;
    const dict = textureDict(r);
    if (dict) return readTextureParts(dict.data, r.type);
    return TAKES_TEXTURE.has(r.type) ? [] : null;
  }

  texturePartChoices(id: string): { part: number; name: string }[] {
    const r = this.rec(id);
    const dict = r && OVERRIDE_TYPES.has(r.type) ? textureDict(r) : null;
    if (!r || !dict || !rebuildsExactly(dict.data)) return [];
    const held = readTextureParts(dict.data, r.type);
    if (!held.some((p) => p.part === OVERALL)) return [];
    return OVERRIDE_PARTS.filter((part) => !held.some((p) => p.part === part)).map((part) => ({ part, name: partName(part, r.type) }));
  }

  texturePartOfFace(id: string, normal: readonly [number, number, number]): number {
    const r = this.rec(id);
    return r ? facePartOf(r.type, r.data, normal) : OVERALL;
  }

  records(id: string): ObjectRecord[] {
    const r = this.rec(id);
    return r ? this.recordsOf(r) : [];
  }

  pluginNameOf(id: string): string | null {
    const r = this.rec(id);
    return r ? this.pluginName(r) : null;
  }

  dataVizs(): readonly DataViz[] {
    return [...(this.vizs ??= readDataViz(filterRecsOfType(this.recChunks, AUX))).values()];
  }

  pluginPath(id: string): string | null {
    const r = this.rec(id);
    const group = r?.type === PLUGIN ? objectChildren(r).find(isPathGroup) : undefined;
    const path = group && objectChildren(group).find((c) => c.type === 5 || c.type === 21);
    return path ? guidOf(path) : null;
  }

  pluginParts(id: string, tag: string): string[] {
    const r = this.rec(id);
    return r?.type === PLUGIN ? objectChildren(r).filter((c) => hasAuxTag(c, tag)).map(guidOf) : [];
  }

  heightsOf(id: string): { min: number; max: number } | null {
    const r = this.rec(id);
    if (!r) return null;
    // a record the walk finds nothing in (modelReads.ts showsNothing, model_reads.rs's same test) has no heights
    if (showsNothing(r)) return null;
    const held = this.heldOfRec(HEIGHTS_OP, r);
    if (held !== undefined) return heightsOfAnswer(held);
    let min = Infinity;
    let max = -Infinity;
    for (const { triangles: t } of objectTriangles(this, r)) {
      for (let i = 2; i < t.length; i += 3) {
        if (t[i] < min) min = t[i];
        if (t[i] > max) max = t[i];
      }
    }
    return min <= max ? { min, max } : null;
  }

  /** An extrude's profile, the closed shape it stands on (in its own frame); null for any other object, or one with no profile to read. */
  profileOf(id: string): Shape | null {
    const r = this.rec(id);
    if (!r || r.type !== 24) return null;
    for (const c of objectChildren(r)) {
      const s = c.type === 11 ? null : shapeOf(c);
      if (s) return s;
    }
    return null;
  }

  symbolRecords(index: number): ObjectRecord[] {
    const r = this.symbols.get(index);
    return r ? this.recordsOf(r) : [];
  }

  /** The records attached to a record: an object's, or a symbol definition's (as placed instances start with them). */
  recordsOf(r: Rec): ObjectRecord[] {
    const out: ObjectRecord[] = [];
    for (const c of r.children) {
      if (c.type !== RECORD) continue;
      const format = recordFormat(c.data);
      const fmt = this.formatDef(format);
      const fields = fmt && readValues(c.data, fmt);
      if (fmt && fields) out.push({ format, name: this.names.get(format) ?? `#${format}`, parametric: fmt.parametric, fields });
    }
    return out;
  }

  cameras(): CameraInfo[] {
    const out: CameraInfo[] = [];
    // the records by their chunks in order (the Chunked list's filter costs 8.6 ms on the 147,000-record Ladybug sample, 3.1 on bedlam-v2)
    // on a held copy in step with the records, the module finds them (held_reads.rs, 1131): its Doc has the record formats
    // pluginName needs, which the walk here builds on its first call (8 ms of its 8.3 on Ladybug)
    if (!this.cameraRecs && this.dataList.length >= CAMERA_RECS_MIN_RECORDS && this.builtFrom === this.dataList) {
      const at = this.heldFirst(CAMERA_RECS_OP, (id) => [id]) as Uint32Array | null;
      if (at) this.cameraRecs = Array.from(at, (i) => this.recList.get(i)!);
    }
    this.cameraRecs ??= filterRecsOfType(this.recChunks, PLUGIN, (r) => this.pluginName(r) === CAMERA_PLUGIN);
    for (const r of this.cameraRecs) {
      let layer: Rec | null = null;
      let viewport: Rec | null = null;
      for (let p = r.parent; p && !layer; p = p.parent) {
        if (p.type === VIEWPORT) viewport ??= p;
        else if (p.type === LAYER) layer = p;
      }
      // a camera in a symbol definition isn't placed anywhere
      if (!layer) continue;
      const fields = this.records(guidOf(r)).find((x) => x.parametric)?.fields ?? [];
      const value = (name: string): RecordField["value"] | undefined => fields.find((f) => f.name === name)?.value;
      const num = (name: string): number => {
        const v = value(name);
        return typeof v === "number" && Number.isFinite(v) ? v : NaN;
      };
      const eye = [num("__Point3DCameraX"), num("__Point3DCameraY"), num("__Point3DCameraZ")] as const;
      const target = [num("__Point3DLookToX"), num("__Point3DLookToY"), num("__Point3DLookToZ")] as const;
      const angle = num("ViewAngle");
      if (![...eye, ...target, angle].every(Number.isFinite) || eye.every((v, i) => v === target[i])) continue;
      const name = value("Name");
      const aspect = num("AspectCustom");
      out.push({
        id: guidOf(r),
        name: typeof name === "string" && name ? name : "Camera",
        layerId: guidOf(layer),
        viewportId: viewport ? guidOf(viewport) : undefined,
        eye,
        target,
        viewAngle: angle,
        aspect: aspect > 0 ? aspect : 4 / 3,
        perspective: value("Projection") !== "Orthogonal",
      });
    }
    return out;
  }

  stories(): StoryInfo[] {
    if (!this.storyList) {
      // the module's list on a held drawing (held_reads.rs, 1125): the same list, sorted by elevation there
      const held = this.dataList.length >= HELD_READS_MIN_RECORDS ? (this.heldFirst(STORIES_OP, (id) => [id]) as StoryInfo[] | null) : null;
      if (held) this.storyList = held;
    }
    if (!this.storyList) {
      const out: StoryInfo[] = [];
      for (const r of filterRecsOfType(this.recChunks, AUX, isStory)) {
        const story = readStory(r.data);
        const name = this.names.get(r.nameIndex);
        if (!story || name === undefined) continue;
        out.push({
          index: r.nameIndex,
          name,
          suffix: story.suffix,
          elevation: story.elevation,
          levels: story.levels.map((l) => ({ ...l })),
          layers: this.layerRecs.filter((l) => l.data[layerKindAt(l.data)] !== 2 && u16(l.data, LAYER_STORY) === r.nameIndex).map(guidOf),
        });
      }
      // the top story first, as Vectorworks lists them
      this.storyList = out.sort((a, b) => b.elevation - a.elevation);
    }
    return this.storyList.map((st) => ({ ...st, levels: st.levels.map((l) => ({ ...l })), layers: [...st.layers] }));
  }

  /** The record of the story with name index `index`, or null. */
  storyRec(index: number): Rec | null {
    return findRecOfType(this.recChunks, AUX, (r) => r.nameIndex === index && isStory(r)) ?? null;
  }

  recordFormats(): { format: number; name: string }[] {
    if (!this.formatList) {
      // the module's list in record order (1123) is sorted here by localeCompare, as the TypeScript sorts it
      const held = this.heldFirst(RECORD_FORMATS_OP, (id) => [id]) as { format: number; name: string }[] | null;
      if (held) {
        this.formatList = held.sort((a, b) => a.name.localeCompare(b.name));
      } else {
        const out: { format: number; name: string }[] = [];
        for (const r of filterRecsOfType(this.recChunks, RECORD_FORMAT)) {
          if (!r.nameIndex || this.formatDef(r.nameIndex)?.parametric !== false) continue;
          out.push({ format: r.nameIndex, name: this.names.get(r.nameIndex) ?? `#${r.nameIndex}` });
        }
        this.formatList = out.sort((a, b) => a.name.localeCompare(b.name));
      }
    }
    return this.formatList.map((f) => ({ ...f }));
  }

  recordFormatFields(format: number): RecordField[] | null {
    const fmt = this.formatDef(format);
    if (!fmt || fmt.parametric) return null;
    const defaults = findRecOfType(this.recChunks, RECORD_FORMAT, (r) => r.nameIndex === format)?.children.find((c) => c.type === RECORD);
    return defaults ? readValues(defaults.data, fmt) : null;
  }

  /** Whether a record format has this name index. */
  isFormat(index: number): boolean {
    return this.formatRecs.has(index);
  }

  /** Field layout of the record format with this name index. */
  formatDef(index: number): FormatDef | null {
    if (this.formatDefs) return this.formatDefs.get(index) ?? null;
    // the module's table (1122 looks one format up in the copy of the drawing it built): each format is asked for once and
    // kept; without the copy the whole table is read here, as before
    const kept = this.formatDefKept.get(index);
    if (kept !== undefined) return kept;
    const held = this.dataList.length >= FORMAT_DEF_HELD_MIN_RECORDS ? (this.heldFirst(FORMAT_DEF_OP, (id) => [id, index]) as FormatDef[] | null) : null;
    if (held) {
      const def = held[0] ?? null;
      this.formatDefKept.set(index, def);
      return def;
    }
    this.formatDefs = new Map();
    for (const r of filterRecsOfType(this.recChunks, RECORD_FORMAT)) if (r.nameIndex) this.formatDefs.set(r.nameIndex, readFormat(r.data));
    return this.formatDefs.get(index) ?? null;
  }

  /** The number of records that make meshes (model3d.ts countMeshRecords), kept until the records change: model3dRouted asks it of drawings up to 60,000 records. */
  meshRecordCount(): number {
    return (this.meshRecords ??= countMeshRecords(this));
  }

  model3d(): Mesh3D[] {
    // built again when Preferences change the 3D conversion resolution, or Parasolid faces arrive
    if (this.meshesAt !== turnStepsGeneration() || this.meshesXt !== parasolidGeneration()) this.meshes = this.withOpen = this.meshParts = null;
    this.meshesAt = turnStepsGeneration();
    this.meshesXt = parasolidGeneration();
    if (!this.meshes) {
      this.withOpen = null;
      // a first build (nothing kept) goes to the module where the gate sends it; an edit's build keeps what it can here
      const kept = this.meshParts?.objects.size ? null : this.model3dInModule();
      if (kept) {
        this.meshes = kept.meshes;
        this.meshParts = kept.kept;
      } else {
        // a drawing past MIRROR_MAX_BYTES, which the module can't hold whole, is walked a run at a time (model3dRuns.ts)
        const runs = this.meshParts?.objects.size || this.meshRunsRefused === this.dataList ? null : this.model3dInRuns();
        if (runs) {
          this.meshes = runs.meshes;
          this.meshParts = runs.kept;
        } else this.meshes = buildModel3d(this, (this.meshParts ??= newKeptModel()));
      }
    }
    // the open symbol definition (openSymbol) is drawn too, as the layer it is edited as; opening
    // or leaving one builds only its meshes, not the layers' again
    const open = this.openDef === null ? undefined : this.symbols.get(this.openDef);
    if (!open) return this.meshes;
    this.withOpen ??= [...this.meshes, ...buildSymbolModel3d(this, open, guidOf(open))];
    return this.withOpen;
  }

  /**
   * buildModel3d(this, newKeptModel()) in the module (op 941 on the mirror): the same meshes, and the same KeptModel for the
   * builds after an edit, made from its answer (keptFromWalk), the bodies it met undecoded queued as the walk here queues
   * them. Null leaves the build here: no module, the gate (model3dRouted) says the walk here is as quick, no mirror (past
   * its cap), or the module handed the build back or trapped (then not asked again while the records are these).
   *
   * The answer is decoded straight from the module's memory (the walk sends it already encoded, format's `encoded`), its
   * typed arrays copied out into one new buffer (oneBuffer: GC per buffer made was most of the decode), so nothing
   * decoded is a view into the module's memory, which a later call's growth would detach: nothing transfers a mesh's arrays or reads their buffer whole, and the buffer lives while any mesh kept from
   * this build does.
   */
  /** The 3D meshes of a drawing the module can't hold whole, walked a run at a time (model3dRuns.ts), or null to build them here. */
  private model3dInRuns(): { meshes: Mesh3D[]; kept: KeptModel } | null {
    if (!wasm.inUse() || this.meshRecordCount() === 0) return null;
    const built = model3dByRuns(this);
    if (!built) this.meshRunsRefused = this.dataList;
    return built;
  }

  private model3dInModule(): { meshes: Mesh3D[]; kept: KeptModel } | null {
    if (!wasm.inUse() || this.model3dRefused === this.dataList || !model3dRouted(this)) return null;
    const held = this.heldMirror();
    if (!held) return null;
    const out = wasm.call(BUILD_KEPT_OP, [held.id, csgLimit(), currentTurnSteps(), xtAnswersOf(this)], { oneBuffer: true });
    if (out === NO_WASM) {
      this.model3dRefused = this.dataList;
      return null;
    }
    const walk = out as WalkAnswer & { queued: WalkQueued[] };
    // queueXt as bodyGeometry calls it, in the order the walk met the bodies
    this.queueWalked(walk.queued);
    return keptFromWalk(this, walk);
  }

  model3dTree(): ModelTree {
    // whole in the module (model_reads.rs's op 1182, the walk's memo shared with the 3D build's) on the held copy
    // (whether or not the module's copy is read since the last edit: reading it, 2 to 7 ms on the largest public drawings, is
    // far less than the walk's gain)
    // a copy not open yet is opened where the first 3D build would open it (an imported house: 494 ms here, 131 there)
    const held = this.mirror ?? (wasm.inUse() && model3dRouted(this) ? this.heldMirror() : null);
    if (held && this.builtFrom === this.dataList) {
      const tree = this.heldAnswered(TREE_OP, [held.id, csgLimit(), currentTurnSteps()]);
      if (tree !== undefined) return tree as ModelTree;
    }
    // past MIRROR_MAX_BYTES, run by run (model3dRuns.ts), unless a run has symbols or a run was refused before
    if (!held && this.treeRunsRefused !== this.dataList) {
      const tree = modelTreeByRuns(this);
      if (tree) return tree;
      this.treeRunsRefused = this.dataList;
    }
    return buildModelTree(this);
  }

  symbolModel3d(index: number): { meshes: Mesh3D[]; members: ReadonlyMap<string, SymbolMember> } | null {
    const def = this.symbols.get(index);
    if (!def) return null;
    const members = new Map<string, SymbolMember>();
    const visit = (parent: Rec, parentId: string | null): void => {
      for (const c of objectChildren(parent)) {
        const id = guidOf(c);
        const name = c.nameIndex ? this.names.get(c.nameIndex) : undefined;
        members.set(id, { ...(name ? { name } : {}), typeName: c.typeName, className: this.names.get(c.classIndex) ?? "", parentId });
        if (c.type === GROUP) visit(c, id);
      }
    };
    visit(def, null);
    return { meshes: buildSymbolModel3d(this, def), members };
  }

  pointClouds(): PlacedCloud[] {
    if (this.cloudList) return this.cloudList;
    const out: PlacedCloud[] = [];
    // a drawing without the format has no cloud: no record is looked at
    if (this.hasPluginFormat(CLOUD_PLUGIN)) {
      for (const chunk of this.recChunks.chunkArrays()) {
        for (const r of chunk) {
          if (r.type !== PLUGIN || this.pluginName(r) !== CLOUD_PLUGIN) continue;
          const held = r.children.find((c) => isCloudRecord(c.type, c.data));
          const points = held ? readCloud(held.data) : null;
          if (!points) continue;
          let layer: Rec | null = null;
          let top = r;
          for (let p = r.parent; p && !layer; p = p.parent) {
            if (p.type === LAYER) layer = p;
            else top = p;
          }
          // one in a symbol definition isn't placed anywhere
          if (!layer) continue;
          const fields = this.records(guidOf(r)).find((x) => x.parametric)?.fields ?? [];
          const value = (name: string): RecordField["value"] | undefined => fields.find((f) => f.name === name)?.value;
          const colour = value("Colour");
          const size = value("Point Size");
          out.push({
            objectId: guidOf(top),
            cloudId: guidOf(r),
            layerId: guidOf(layer),
            classIndex: u32(r.data, 0x20),
            matrix: Array.from({ length: 12 }, (_, k) => f64(r.data, PLUGIN_MATRIX + 8 * k)),
            points,
            colour: CLOUD_COLOURS.includes(colour as CloudColour) ? (colour as CloudColour) : points.rgb ? "Scan" : "Height",
            size: typeof size === "number" && Number.isFinite(size) && size > 0 ? Math.min(size, 64) : 2,
            source: typeof value("Source") === "string" ? (value("Source") as string) : "",
          });
        }
      }
    }
    this.cloudList = out;
    return out;
  }

  lights3d(): Light3D[] {
    // a lighting device's lens sits past its body's faces, which follow the 3D conversion resolution and Parasolid faces arriving
    // and a plug-in's own light (a Rodeo Instrument's) follows what its reader reads, the levels shown among them
    if (this.lightsAt !== turnStepsGeneration() || this.lightsXt !== parasolidGeneration() || this.lightsPlugin !== pluginLightGeneration()) {
      this.lights = null;
      this.layerLights = null;
    }
    this.lightsAt = turnStepsGeneration();
    this.lightsXt = parasolidGeneration();
    this.lightsPlugin = pluginLightGeneration();
    if (!this.lights) {
      // the module's lights on a held drawing (held_reads.rs, 1128): the plain ones, in layer order; a drawing with a
      // registered plug-in light or a lighting device with a light is read here, by the editor's own readers
      const held = this.dataList.length >= HELD_READS_MIN_RECORDS ? (this.heldFirst(LIGHTS3D_OP, (id) => [id, pluginLightNames()]) as Light3D[] | null) : null;
      if (held) this.lights = held;
    }
    if (!this.lights) {
      this.layerLights = buildLights3d(this, this.layerLights ?? undefined);
      this.lights = [...this.layerLights.values()].flat();
    }
    return this.lights;
  }
}
