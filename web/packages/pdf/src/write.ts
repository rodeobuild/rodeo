// PDF export of layers: one page per layer, drawn as vector graphics. Written by hand, as PDF 1.4 to
// 1.7 (PDF_VERSIONS), with no dependencies: uncompressed content streams and the standard Helvetica font.
// Images (a viewport's cached render among them) are image XObjects, each written once. From PDF 1.5 each
// layer is an optional content group (a PDF layer) named as the layer, and the items drawn on it are marked
// with it, so a reader can switch the layers on and off; PDF 1.4 has no groups, and its file has none.
//
// World coordinates are millimetres with y up, the orientation PDF user space also uses. A page
// shows the layer's drawing bounds at paper scale (world mm / layer scale) plus a margin, so every
// point is a scale and an offset. With a paper size, the drawing is scaled again to fit the paper
// and centred; without one, a sheet layer with a page (Page Setup) is drawn on that page, 1:1
// about its centre. Line weights and dash lengths are paper units and are never scaled. Line markers
// are paper sized too, but drawn as geometry (world mm = paper mm x the layer's scale), so a page
// fitted to paper scales them with the drawing, as it does text. A saved view's page draws the
// layers and classes the view shows, cropped to the area it shows.

import { drawsPenTs, fillPatternBitsTs, mixByBits } from "@rodeo.build/vwx/attrs";
import { isNarrowFont } from "@rodeo.build/vwx/fonts";
import { textBaselines } from "@rodeo.build/vwx/geometry";
import { type MarkerPath, markerPaths } from "@rodeo.build/vwx/markers";
import { applyAffine, composeAffine } from "@rodeo.build/vwx/encode";
import { hiddenEdges, type OutlineCurves, outlineCurves, pieceCubics, edgeRuns } from "@rodeo.build/vwx/geometry";
import { mapShape, withContainers } from "@rodeo.build/vwx/model";
import { callOnce } from "@rodeo.build/vwx/heldModel";
import { cloudsAsPictures } from "@rodeo.build/vwx/cloudPicture";
import { placedPlanLines } from "@rodeo.build/vwx/planLines";
import { shadowOffset } from "@rodeo.build/vwx/shadow";
import { textFillCorners, textIsFilled } from "@rodeo.build/vwx/vwxTextFill";
import type {
  Affine,
  Attributes,
  BBox,
  ClassInfo,
  Clip,
  DropShadow,
  FillMapping,
  GradientStop,
  HatchFill,
  LayerInfo,
  LineType,
  ObjectInfo,
  Pt,
  Shape,
  StyleOverride,
  Visibility,
  VwxDocument,
} from "@rodeo.build/vwx/types";
import { childrenByParent, holesOf, isHoleOf } from "@rodeo.build/vwx/holes";
import { type PdfImage, pdfImage, pictureKindOf } from "./pdfImage.ts";
import { NO_WASM } from "@rodeo.build/format";
import { deflate } from "@rodeo.build/codecs";
import { wasm } from "./wasm.ts";
import { turnedCorners } from "@rodeo.build/vwx/placedPdf";
import { cropFrames, graphicsOf, hasViewportGraphics, withGraphic } from "@rodeo.build/vwx/viewportGraphics";
import { arcPoint, findLayer, shapeBounds, unionBounds } from "@rodeo.build/vwx/bounds";
import { hatchStrokes } from "@rodeo.build/vwx/hatchLines";
import type { ScriptKey } from "./pdfScriptOf.ts";
import type { ScriptFonts } from "./pdfScripts.ts";
import { glyphWidth, infoString, PdfText, utf16, type Face, type FontSpec, type Piece, type TextFonts } from "./pdfText.ts";

const MM_PER_INCH = 25.4;
const PT_PER_MM = 72 / MM_PER_INCH;
/** largest page side most viewers accept, in user units (200 in) */
const MAX_PAGE_PT = 14400;
const PT_PER_INCH = 72;
const PT_PER_MIL = 0.072; // 1 mil = 0.001 in
const MIN_LINE_PT = 0.1;
const MIN_FONT_PT = 0.001;
/** Horizontal scaling (Tz, percent) a narrow font is set at in Helvetica: Arial Narrow's width over Arial's. */
const NARROW_SCALE = 82;
/** Helvetica's underline: its top below the baseline and its thickness, in ems. */
const UNDERLINE_AT = 0.1;
const UNDERLINE_WEIGHT = 0.05;
const MARGIN_MM = 10;
const A4_MM = { w: 210, h: 297 };
const GRAYED_ALPHA = 0.3;
const ARC_MAX_DEG = 90; // each Bezier segment spans at most this many degrees
const TEXT_SIZE = 0.8; // font size as a fraction of one line's share of the text box height
const BLACK = "0 0 0";
/** copies of its casters' outlines a drop shadow's blur is built from */
const SHADOW_LAYERS = 6;

/** A paper size in millimetres. The orientation is set by the drawing when the size is used. */
export interface PaperMm {
  width: number;
  height: number;
}

/** Paper sizes for fitting a page, in millimetres; the export dialog lists them by name. */
export const PAPER_SIZES: readonly (PaperMm & { name: string })[] = [
  { name: "A4", width: 210, height: 297 },
  { name: "A3", width: 297, height: 420 },
  { name: "A1", width: 594, height: 841 },
  { name: "A0", width: 841, height: 1189 },
  { name: "Letter", width: 215.9, height: 279.4 },
  { name: "Tabloid", width: 279.4, height: 431.8 },
];

/** The PDF versions exportPdf writes, oldest first. */
export const PDF_VERSIONS = ["1.4", "1.5", "1.6", "1.7"] as const;
export type PdfVersion = (typeof PDF_VERSIONS)[number];
/** The version written when none is asked for. */
export const PDF_DEFAULT: PdfVersion = "1.6";

/** Options for exportPdf. Every field is optional, and the defaults give the drawing as it has always been exported. */
export interface PdfOptions {
  /** layers to export, in this order (duplicates dropped); without it, every layer that is not hidden */
  layerIds?: string[];
  /** true also draws objects of hidden classes; the default skips them */
  includeHiddenClasses?: boolean;
  /**
   * Fits each page to this paper, centred with a 10 mm margin. The page is portrait only when the drawing
   * is taller than it is wide. Without it, a sheet layer with a page (Page Setup) is drawn on that page,
   * and any other layer's page is its drawing's size at the layer's scale.
   */
  pageSize?: PaperMm;
  /** saved views to draw, a page each after the layers' pages */
  views?: readonly PdfView[];
  /**
   * The PDF version written: 1.4, 1.5, 1.6 (the default) or 1.7. Only 1.6 and later have /UserUnit, so
   * before 1.6 a page larger than 200 inches is scaled down to fit 200 inches and prints smaller.
   */
  version?: PdfVersion;
  /**
   * Plain sentences the writer pushes into when it changes the drawing to write the file, such as a page
   * scaled down for an older version. Left alone when nothing changed.
   */
  notes?: string[];
  /**
   * The document's title (the PDF's /Title), as the editor shows the file's name: the file name without its
   * extension, or nothing. Left out, the file has no title.
   */
  title?: string;
  /** fonts for the scripts the writer's own don't have (pdfScripts.ts): without them those are written as "?" */
  scripts?: ScriptFonts;
}

/** A saved view as a page: the layers it draws, how its classes draw, and the area it shows. */
export interface PdfView {
  /** the layers drawn, bottom first; a ghosted one draws faded, as a grayed layer does */
  layers: readonly { readonly id: string; readonly ghosted: boolean }[];
  /** how each class draws in the view, by index; one left out draws as the drawing has it */
  classes: ReadonlyMap<number, Visibility>;
  /** the area shown, world mm: the page shows it and nothing outside it */
  box: BBox;
  /** the scale (1:n) the page is drawn at without a paper size: the view's active layer's */
  scale: number;
}

/**
 * A shape reduced to what gets drawn, in world coordinates. `fills`: open polygons and polylines fill as if closed.
 * `curves`: a polyline's bends as curves, drawn in place of its points; `hidden`: the points whose edge to the next one the
 * pen leaves out (hiddenEdges).
 */
type Geom =
  | { kind: "path"; pts: Pt[]; closed: boolean; fills: boolean; curves?: OutlineCurves; hidden?: readonly number[] }
  | { kind: "arc"; c: Pt; rx: number; ry: number; a0: number; sweep: number; closed: boolean }
  | {
      kind: "text";
      lines: { x: number; y: number; text: string }[];
      size: number;
      angle: number;
      hAlign: number;
      /** the font's place in the document's font list, and the style */
      fontIndex?: number;
      bold?: boolean;
      italic?: boolean;
      underline?: boolean;
    }
  /** `page`: a placed PDF page's, which may be turned in its box (`corners`: bottom left, bottom right, top right, top left) */
  | { kind: "image"; box: BBox; bytes: Uint8Array; page?: true; corners?: readonly Pt[] };

/** what a placed PDF page left out of a file is called */
const PDF_PAGE = "a PDF page";

type ArcGeom = Extract<Geom, { kind: "arc" }>;
/** geometry drawn as a path */
type Outline = Extract<Geom, { kind: "path" }> | ArcGeom;

interface Item {
  geom: Geom;
  attrs: Attributes | null;
  grayed: boolean;
  /**
   * The id of the layer the item is drawn on: the design layer a plan viewport shows it from, or the page's
   * own layer (a sheet's own items, or a design layer's). It names the PDF layer the item is drawn in.
   */
  layer: string;
  /** viewport crop (world mm) the object is cropped to */
  clip?: Clip;
  /** what the viewport's data visualisations change about how it draws */
  style?: StyleOverride;
  /** what its line markers draw (world mm), when it has any */
  markers?: MarkerPath[];
  /** the drop shadow it casts; consecutive items with the same one cast it together */
  shadow?: DropShadow;
  /** a hole of its parent polyline: drawn as an outline, never filled */
  hole?: true;
  /** a polyline's holes, as drawn: its fill runs round them, even-odd, so they stay open */
  holes?: Outline[];
  /** a filled text's frame (vwxTextFill.ts), painted in the fill's colour under its characters */
  textFill?: Pt[];
  /** the object's fill mapping, in the world coordinates its geometry is in (a viewport's mapped with it) */
  fillMap?: FillMapping;
  /** the scales a named hatch draws at: the page's (a page hatch) and the object's pattern scale */
  scales?: { page: number; pattern: number };
}

/** Maps world coordinates to page points: x_pt = x * k + ox, y_pt = y * k + oy. */
interface Frame {
  k: number;
  ox: number;
  oy: number;
}

/**
 * A Rodeo layer written as a PDF layer (an optional content group, ISO 32000-1 8.11): its key is the
 * name its marks use in a page's content (`/L<n>`), its name is the layer's, and its order is the layer's
 * place in the drawing's layer list, which the file's /Order follows.
 */
interface OcGroup {
  id: string;
  key: string;
  name: string;
  order: number;
}

export interface Page {
  width: number;
  height: number;
  content: string;
  /** ExtGState resources the content uses: name -> dictionary */
  states: Map<string, string>;
  /** shading resources the content paints with (sh): name -> dictionary */
  shadings: Map<string, string>;
  /** image XObjects the content uses, by name */
  images: Set<string>;
  /** extra fonts (pdfText.ts) the content uses, by resource name */
  fonts: ReadonlySet<string>;
  /** the layers (ids) whose items the content draws, each as a PDF layer in /Properties */
  groups: ReadonlySet<string>;
}

/**
 * What the drawing reads from the document, gathered once as plain data (gatherDrawData): the colours the items
 * use, the fonts, the line types, the hatches, the gradients and the layers' groups. The drawing itself reads
 * nothing else from the document, so drawPagesTs gives the same pages from this data as from the document.
 */
export interface DrawData {
  /** the "#rrggbb" of each palette index the drawing uses (every index its items, hatches and shadows name) */
  colors: ReadonlyMap<number, string>;
  /** the document's font names, by index */
  fonts: readonly string[];
  lineTypes: readonly LineType[];
  /** [resource index, ground colour index] for each hatch resource */
  hatchGrounds: readonly (readonly [number, number])[];
  /** [resource index, hatch] for each hatch resource */
  hatches: readonly (readonly [number, HatchFill])[];
  /** [resource index, colour stops] for each gradient resource with stops */
  gradients: readonly (readonly [number, GradientStop[]])[];
  /** every layer's optional content group, in the drawing's layer order */
  groups: readonly OcGroup[];
  /** [picture resource index, its average colour or null] for each picture fill an item paints with */
  pictures?: readonly (readonly [number, string | null])[];
}

/** A page to draw, gathered from the document: a layer's items (with its box), or a saved view's items and area. */
export type PageSpec =
  | { kind: "layer"; layer: LayerInfo; items: Item[]; box: BBox | null }
  | { kind: "view"; box: BBox; scale: number; items: Item[] };

/** What drawPagesTs draws the pages with: the flags a writer of a page sets (drawPdf's, layersPage's). */
export interface DrawOptions {
  shadows: boolean;
  shadingsOk: boolean;
  optionalContent: boolean;
}

/** Caches shared by all pages while drawing. */
interface Ctx {
  /** the palette colour ("#rrggbb") of each index the drawing uses, as DrawData gathered it */
  colors: ReadonlyMap<number, string>;
  /** each picture fill's average colour, as DrawData gathered it */
  pictures: ReadonlyMap<number, string | null>;
  /** the document's font names, by index */
  fonts: readonly string[];
  lineTypes: Map<number, LineType>;
  /** hatch name index -> its ground colour index */
  hatchGrounds: Map<number, number>;
  /** hatch name index -> the hatch: its ground and its line families (hatchLines.ts) */
  hatches: Map<number, HatchFill>;
  /** gradient resource index -> its colour stops */
  gradients: Map<number, GradientStop[]>;
  /** false where the content is read as PostScript (EPS), which has no shadings: gradients stay flat there */
  shadingsOk: boolean;
  /** the shadings the page being drawn paints with (sh), by resource name: each a dictionary */
  shadings: Map<string, string>;
  rgbs: Map<number, string>;
  /** alpha pair -> index; the index names the ExtGState, so names are unique across pages */
  stateIndex: Map<string, number>;
  /** ExtGStates used by the page being drawn */
  states: Map<string, string>;
  /** each image's XObject name by its bytes, or null when it can't be written; names are unique across pages */
  imageNames: Map<Uint8Array, string | null>;
  /** the images seen by content (length and hash), so copies of one picture are written once */
  imageContents: Map<string, { bytes: Uint8Array; name: string | null }[]>;
  /** the images written, in name order (Im1, Im2, …) */
  images: PdfImage[];
  /** images used by the page being drawn */
  pageImages: Set<string>;
  /** the pictures left out, by their bytes, with what each is (pictureKindOf), for the note exportPdf gives */
  picturesLeftOut: Map<Uint8Array, string>;
  /** false leaves drop shadows out (their see-through copies need transparency) */
  shadows: boolean;
  /** the text fonts beyond the base faces, and the characters no font has */
  text: PdfText;
  /** every layer's optional content group, by layer id (the layers of the drawing, in its order) */
  groups: Map<string, OcGroup>;
  /** true writes each run of items on a layer as marked content (/OC /L<n> BDC … EMC); false leaves the marks out */
  optionalContent: boolean;
  /** the layers whose items the page being drawn draws */
  pageGroups: Set<string>;
  /** the layers whose items any page draws, so that their PDF layers are written */
  usedGroups: Set<string>;
}

/**
 * PDF bytes with one page per layer, in the order given. Without layerIds, every layer that is
 * not hidden and has drawable objects is exported, in document order. Objects of hidden classes
 * are skipped unless includeHiddenClasses is set; grayed classes are drawn at 30% opacity. Images
 * are drawn where their format allows (pdfImage.ts); others are left out. A selection with no pages gets one blank page, since a PDF must have at least
 * one: A4, or the paper size when one is given.
 */
export function exportPdf(drawing: VwxDocument, opts: PdfOptions = {}): Uint8Array {
  const doc = cloudsAsPictures(drawing);
  const held = exportPdfHeld(doc, opts);
  if (held) return held;
  const [pages, images, title, version, textFonts, groups] = drawPdf(doc, opts);
  return writePdfTs(pages, images, title, version, textFonts, groups);
}

/**
 * exportPdf with the fonts the drawing's scripts need. It is exported as ever first; only when characters went
 * unwritten is the drawing read for which scripts they are, `load` asked for their fonts, and the file made again.
 * Where `load` gives none (offline), that first file and its note stand.
 */
export async function exportPdfAllScripts(doc: VwxDocument, opts: PdfOptions, load: (keys: ScriptKey[]) => Promise<ScriptFonts | undefined>): Promise<Uint8Array> {
  const notes: string[] = [];
  const first = exportPdf(doc, { ...opts, notes });
  let fonts: ScriptFonts | undefined;
  // exportPdf's note on unwritten characters is the one that names them
  if (notes.some((n) => n.includes(UNWRITTEN))) {
    const needs = new Set<ScriptKey>();
    drawPdf(doc, { ...opts, notes: undefined }, needs);
    if (needs.size > 0) fonts = await load([...needs]);
  }
  if (fonts) return exportPdf(doc, { ...opts, scripts: fonts });
  opts.notes?.push(...notes);
  return first;
}

/** What vwx.wasm gives back for exportPdf made from its copy of the drawing (Model.exportPdfHeld). */
interface HeldPdf {
  bytes: Uint8Array;
  scaled: number;
  unwritten: number;
  leftOut: string[];
}

/** A document whose module can make the PDF itself (the vwx package's Model). */
interface HoldsPdf {
  exportPdfHeld(opts: object): HeldPdf | null;
  warmHeldExport(kind: "pdf" | "svg" | "page", layerIds?: readonly string[]): (() => unknown) | undefined;
}

/**
 * Whether `doc` has HELD_MIN_OBJECTS objects, counted over its layers until it has. At one object a Model answers without
 * building its TypeScript object index (Model.hasObjects: from the layer records, the same drawings), which the held
 * route stays off: on a drawing just opened, reading layers() and objects() here built it, about half of the warm-up
 * (2026-12-14, fresh processes, median of 5: the largest public sample's 151 to 165 ms now 59 to 76, 100,000 made-up
 * objects' 516 to 566 now 212 to 250; vwx's heldGates.check.ts holds the gate to the old one).
 */
function bigEnoughToHold(doc: VwxDocument): boolean {
  if (hasViewportGraphics(doc)) return false;
  const has = (doc as unknown as Partial<{ hasObjects(): boolean }>).hasObjects;
  if (HELD_MIN_OBJECTS === 1 && typeof has === "function") return has.call(doc);
  let n = 0;
  for (const l of doc.layers()) if ((n += doc.objects(l.id).length) >= HELD_MIN_OBJECTS) return true;
  return false;
}

/**
 * Readies the module for exportPdf on `doc` while the user chooses its options (the Export PDF and Print dialogs): its
 * copy of the drawing and object index made now, which exportPdfHeld's gate then finds built. A first export after
 * this goes to the module: 163 to 184 ms against the TypeScript's 186 to 274 on 100,000 made-up objects, where the
 * index built in the export's own call took 430 to 570. Nothing for a drawing exportPdfHeld leaves to the TypeScript
 * anyway (not a Model, under HELD_MIN_OBJECTS). The index is kept for the drawing's later exports, about 170 MB of the
 * module's memory for those 100,000 objects.
 * `layerIds` are the layers the dialog picks (the active layer by default): the warm-up's export is made for them, so
 * the first export of that list is not the module's first call for it (2026-12-15: 9 ms against 0.7 on the Ladybug sample).
 */
export function warmExportPdf(doc: VwxDocument, layerIds?: readonly string[]): (() => unknown) | undefined {
  const holds = doc as unknown as Partial<HoldsPdf>;
  if (typeof holds.warmHeldExport !== "function" || !bigEnoughToHold(doc)) return undefined;
  return holds.warmHeldExport("pdf", layerIds);
}

/**
 * Readies the module for layersPage on `doc` while the Export EPSF dialog asks its version: its copy of the drawing, index,
 * line types, hatches and fonts made now (warmHeldExport's page, which draws every layer and drops the page), so the page
 * that follows goes to the module from its first call. Nothing for a drawing layersPageHeld leaves to the TypeScript.
 */
export function warmLayersPage(doc: VwxDocument): (() => unknown) | undefined {
  const holds = doc as unknown as Partial<HoldsPdf>;
  if (typeof holds.warmHeldExport !== "function" || !bigEnoughToHold(doc)) return undefined;
  return holds.warmHeldExport("page");
}

/**
 * The fewest objects a drawing has for exportPdf and layersPage to go to the module: any drawing with something in it.
 * Warmed (warmExportPdf, warmLayersPage), the module is faster from the first export at every size measured: the
 * public samples of 1 to 137 objects 0.15 to 1.0 ms against the TypeScript's 1.2 to 13.3 on the first export, and
 * 1.4 to 1.6 times faster warm from 54 objects; made-up drawings 1.03 to 2.4 times from 300. A drawing with no
 * objects has nothing for the module to do.
 */
const HELD_MIN_OBJECTS = 1;

/**
 * exportPdf made in one call by vwx.wasm from its own copy of the drawing (rust/src/pdf_write/gather.rs): the same
 * bytes and notes, with nothing gathered crossing over. It goes there only when that is faster: the module has the
 * drawing's object index built, or kept from before an edit and patched where the edit was (model_index.rs), and the
 * drawing has HELD_MIN_OBJECTS objects. Building the index whole costs more than the TypeScript's whole export, whose
 * index the editor keeps, so a drawing whose index the module never built (just opened) stays in TypeScript. `always` sends it
 * whatever the drawing (the checks). Null when the TypeScript makes it: a document that isn't a Model, a version it
 * doesn't write (drawPdf says so), or anything the module hands over.
 */
export function exportPdfHeld(doc: VwxDocument, opts: PdfOptions, always = false): Uint8Array | null {
  const version = opts.version ?? PDF_DEFAULT;
  if (!PDF_VERSIONS.includes(version)) return null;
  const holds = doc as unknown as Partial<HoldsPdf>;
  if (typeof holds.exportPdfHeld !== "function") return null;
  // the module doesn't read class overrides: a drawing with some is written by the TypeScript
  if (hasViewportGraphics(doc)) return null;
  // nor does it embed fonts
  if (opts.scripts) return null;
  if (always || bigEnoughToHold(doc)) {
    // An unknown layer id goes to the module too, which throws drawPdf's error (findLayer's) before reading an object: 0.010
    // ms warm against drawPdf's 0.003 (2026-12-14), given up so that an export the module makes pays for no check of its
    // ids in the TypeScript
    const held = holds.exportPdfHeld({
      ...(always ? {} : { warmOnly: true }),
      version,
      ...(opts.layerIds !== undefined ? { layerIds: opts.layerIds } : {}),
      ...(opts.views ? { views: opts.views } : {}),
      ...(opts.includeHiddenClasses === true ? { includeHiddenClasses: true } : {}),
      ...(opts.pageSize ? { pageSize: opts.pageSize } : {}),
      ...(opts.title !== undefined ? { title: opts.title } : {}),
    });
    if (held) {
      pushNotes(opts, version, held.scaled, held.unwritten, held.leftOut);
      return held.bytes;
    }
    if (always) return null;
  }
  // no copy open (or the module refused the warm one): the one-shot route, no size gate
  const once = exportPdfOnce(doc, opts, version);
  if (once) pushNotes(opts, version, once.scaled, once.unwritten, once.leftOut);
  return once?.bytes ?? null;
}

/** vwx.wasm's one-shot operations (pdf_write/gather.rs export_once_op and layers_page_once_op): no copy of the drawing is kept. */
const EXPORT_ONCE_OP = 1096;
const LAYERS_PAGE_ONCE_OP = 1097;

/**
 * The property the editor's view of a drawing with hidden objects (web/src/app/hiddenObjects.ts) answers with the ids it leaves
 * out, for the one-shot routes, which read the drawing's records themselves and so cannot leave them out of the call otherwise.
 */
const HIDDEN_IDS = "exportHiddenIds";

/**
 * Whether the drawing has a symbol definition or viewport annotations open (Model's openDef and openAnno, private to it):
 * then the module's records are not the drawing the TypeScript writes, so the module's routes leave it to the TypeScript.
 */
function symbolOpen(doc: VwxDocument): boolean {
  const open = doc as unknown as { openDef?: unknown; openAnno?: unknown };
  return (open.openDef ?? null) !== null || (open.openAnno ?? null) !== null;
}

/** The records a Model holds and the units they are in, for the one-shot routes; null when the document has none to send. */
function onceRecords(
  doc: VwxDocument,
  drawn: { layerIds?: readonly string[]; views?: readonly PdfView[] },
): { records: Parameters<typeof callOnce>[0]; units: string; hidden: readonly string[] } | null {
  const units = doc.info.units;
  const all = (doc as unknown as { dataList?: Parameters<typeof callOnce>[0] }).dataList;
  if (typeof units !== "string" || all === undefined || symbolOpen(doc)) return null;
  // the subtrees of the layers the export doesn't draw are left out (Model.recordsForDrawn: nothing they hold is read)
  const model = doc as unknown as { recordsForDrawn?: (ids: readonly string[] | undefined, views: readonly string[]) => Uint8Array[] | null };
  const viewLayers = (drawn.views ?? []).flatMap((v) => v.layers.map((l) => l.id));
  const records = (typeof model.recordsForDrawn === "function" ? model.recordsForDrawn(drawn.layerIds, viewLayers) : null) ?? all;
  const hidden = (doc as unknown as Partial<Record<typeof HIDDEN_IDS, readonly string[]>>)[HIDDEN_IDS] ?? [];
  return { records, units, hidden };
}

/**
 * exportPdf made in one call with no copy of the drawing kept (vwx's operation 1096, export_once_op): the drawing's records go over
 * as they are, the module builds the typed index for this call alone, and both are freed when it answers. Null when the TypeScript
 * makes it: no units, a symbol definition or viewport annotations open, or what the module hands over.
 */
function exportPdfOnce(doc: VwxDocument, opts: PdfOptions, version: PdfVersion): HeldPdf | null {
  const parts = onceRecords(doc, opts);
  if (!parts) return null;
  const out = callOnce(parts.records, EXPORT_ONCE_OP, [parts.units], [
    {
      version,
      ...(opts.layerIds !== undefined ? { layerIds: opts.layerIds } : {}),
      ...(opts.views ? { views: opts.views } : {}),
      ...(opts.includeHiddenClasses === true ? { includeHiddenClasses: true } : {}),
      ...(opts.pageSize ? { pageSize: opts.pageSize } : {}),
      ...(opts.title !== undefined ? { title: opts.title } : {}),
      ...(parts.hidden.length > 0 ? { hidden: [...parts.hidden] } : {}),
    },
  ]);
  return out === NO_WASM ? null : (out as HeldPdf);
}

const UNWRITTEN = "in no font Rodeo writes";

/** drawPdf's notes: pages scaled to fit, characters written as ?, and the pictures left out (the kind of each). */
function pushNotes(opts: PdfOptions, version: PdfVersion, scaled: number, unwritten: number, leftOut: readonly string[]): void {
  if (scaled > 0) {
    opts.notes?.push(
      `${scaled === 1 ? "1 page is" : `${scaled} pages are`} larger than 200 inches, which PDF ${version} can't hold: ${scaled === 1 ? "it is" : "they are"} scaled to fit, so ${scaled === 1 ? "it prints" : "they print"} smaller`,
    );
  }
  if (unwritten > 0) {
    const n = unwritten;
    opts.notes?.push(
      `${n === 1 ? "1 character is" : `${n} characters are`} ${UNWRITTEN}, so ${n === 1 ? "it is" : "they are"} written as ?`,
    );
  }
  if (leftOut.length > 0) {
    const n = leftOut.length;
    const kinds = [...new Set(leftOut)].join(", ");
    opts.notes?.push(`${n === 1 ? "1 picture is" : `${n} pictures are`} left out of the PDF (${kinds})`);
  }
}

/** What exportPdf has drawn, as writePdfTs takes it: the pages, the images, the title, the version, the text fonts, the layers. */
export type PdfParts = [Page[], PdfImage[], string, PdfVersion, TextFonts, OcGroup[]];

/**
 * The gathering step of exportPdf: the document drawn into pages, images and fonts (the drawing's part, in TypeScript),
 * as writePdfTs (or pdf.wasm's writePdf, operation 202, from writePdfData) writes them.
 */
export function drawPdf(doc: VwxDocument, opts: PdfOptions = {}, needs?: Set<ScriptKey>): PdfParts {
  const version = opts.version ?? PDF_DEFAULT;
  if (!PDF_VERSIONS.includes(version)) throw new Error(`Rodeo doesn't write PDF ${version} (it writes ${PDF_VERSIONS.join(", ")})`);
  const classes = new Map(doc.classes().map((c): [number, ClassInfo] => [c.index, c]));
  const specs = gatherPages(doc, opts, classes, opts.includeHiddenClasses === true, opts.layerIds !== undefined);
  const data = gatherDrawData(doc, specs);
  const options: DrawOptions = { shadows: true, shadingsOk: true, optionalContent: hasOptionalContent(version) };
  // a drawing whose text reads as Chinese is drawn again with its Han lines all in CN (PdfText.wantsCn)
  let { ctx, pages } = drawPagesTs(data, specs, opts.pageSize, options, "JP", opts.scripts);
  if (ctx.text.wantsCn) ({ ctx, pages } = drawPagesTs(data, specs, opts.pageSize, options, "CN", opts.scripts));
  for (const key of ctx.text.needs) needs?.add(key);
  if (pages.length === 0) pages.push(blankPage(opts.pageSize));
  const scaled = hasUserUnit(version) ? 0 : pages.filter((p) => Math.max(p.width, p.height) > MAX_PAGE_PT).length;
  pushNotes(opts, version, scaled, ctx.text.unwritten, [...ctx.picturesLeftOut.values()]);
  // the layers the pages draw, as PDF layers in the drawing's layer order
  // (PDF 1.4 has no layers: its file has none, as before layers were written, and says nothing of it)
  const groups = [...ctx.usedGroups].map((id) => ctx.groups.get(id)!).sort((a, b) => a.order - b.order);
  return [pages, ctx.images, opts.title ?? "", version, ctx.text.finish(), hasOptionalContent(version) ? groups : []];
}

/** Whether a PDF version has /UserUnit, which PDF 1.6 added. */
function hasUserUnit(version: PdfVersion): boolean {
  return version === "1.6" || version === "1.7";
}

/** Whether a PDF version has optional content (layers), which PDF 1.5 added: 1.4 files have none. */
function hasOptionalContent(version: PdfVersion): boolean {
  return version !== "1.4";
}

/** A layer's name as its PDF layer is named: the layer's name, else its title, for a sheet with neither a number nor a name. */
function groupName(layer: LayerInfo): string {
  return layer.name || layer.title || "Layer";
}

/**
 * The pages of a drawing, gathered from the document: each layer's items (a layer with nothing to draw is left out,
 * unless its id is asked for), then each saved view's.
 */
function gatherPages(doc: VwxDocument, opts: PdfOptions, classes: Map<number, ClassInfo>, includeHidden: boolean, explicit: boolean): PageSpec[] {
  const specs: PageSpec[] = [];
  for (const layer of pickLayers(doc.layers(), opts.layerIds)) {
    const { items, box } = collect(doc, layer, classes, includeHidden, !opts.pageSize);
    if (items.length === 0 && !explicit) continue;
    specs.push({ kind: "layer", layer, items, box });
  }
  for (const view of opts.views ?? []) specs.push(viewSpec(doc, view, classes, includeHidden));
  return specs;
}

/** What the document gives the drawing, gathered as plain data: the colours and fonts and the rest, DrawData. */
function gatherDrawData(doc: VwxDocument, specs: readonly PageSpec[]): DrawData {
  const resources = doc.resources();
  const hatches = resources.flatMap((r): [number, HatchFill][] => (r.hatch ? [[r.index, r.hatch]] : []));
  // every palette index the drawing can ask for: a hatch's ground and its lines' colours, and each item's pen, fill and shadow
  const colors = new Map<number, string>();
  const use = (index: number): void => {
    if (!colors.has(index)) colors.set(index, doc.color(index));
  };
  const pictures = new Map<number, string | null>();
  for (const [, hatch] of hatches) {
    use(hatch.background);
    for (const line of hatch.lines) use(line.color);
  }
  for (const spec of specs) {
    for (const item of spec.items) {
      if (item.attrs) {
        use(item.attrs.penFore);
        use(item.attrs.fillFore);
        use(item.attrs.fillBack);
      }
      if (item.shadow) use(item.shadow.color);
      if (item.attrs && item.attrs.fillPattern < 0 && !pictures.has(-item.attrs.fillPattern)) pictures.set(-item.attrs.fillPattern, doc.pictureFill(-item.attrs.fillPattern));
    }
  }
  return {
    colors,
    pictures: [...pictures],
    fonts: doc.fonts(),
    lineTypes: doc.lineTypes(),
    hatchGrounds: hatches.map(([index, hatch]): [number, number] => [index, hatch.background]),
    hatches,
    gradients: resources.flatMap((r): [number, GradientStop[]][] => (r.kind === "gradient" && r.gradient && r.gradient.length > 0 ? [[r.index, r.gradient]] : [])),
    groups: doc.layers().map((l, order): OcGroup => ({ id: l.id, key: `L${order + 1}`, name: groupName(l), order })),
  };
}

/** The colour of a palette index the drawing gathered (DrawData.colors); a missing one is a gap in the gathering, not a colour. */
function colorOf(ctx: Ctx, index: number): string {
  const css = ctx.colors.get(index);
  if (css === undefined) throw new Error(`colour ${index} was not gathered for the drawing`);
  return css;
}

/**
 * The pure step: the pages of the gathered specs drawn in one Ctx (with the Han choice `han`), in the order given.
 * It reads the document through nothing but `data`.
 */
function drawPagesTs(data: DrawData, specs: readonly PageSpec[], paper: PaperMm | undefined, options: DrawOptions, han: "JP" | "CN", scripts?: ScriptFonts): { ctx: Ctx; pages: Page[] } {
  const ctx = newCtx(data, options.shadows, options.shadingsOk, options.optionalContent, han, scripts);
  const pages = specs.map((spec): Page => (spec.kind === "layer" ? layerPage(spec.layer, spec.items, spec.box, ctx, paper) : viewPage(spec, ctx, paper)));
  return { ctx, pages };
}

function newCtx(data: DrawData, shadows: boolean, shadingsOk: boolean, optionalContent: boolean, han: "JP" | "CN" = "JP", scripts?: ScriptFonts): Ctx {
  return {
    colors: data.colors,
    pictures: new Map(data.pictures ?? []),
    fonts: data.fonts,
    lineTypes: new Map(data.lineTypes.map((t): [number, LineType] => [t.style, t])),
    hatchGrounds: new Map(data.hatchGrounds),
    hatches: new Map(data.hatches),
    gradients: new Map(data.gradients),
    shadingsOk,
    shadings: new Map(),
    rgbs: new Map(),
    stateIndex: new Map(),
    states: new Map(),
    imageNames: new Map(),
    imageContents: new Map(),
    images: [],
    pageImages: new Set(),
    picturesLeftOut: new Map(),
    shadows,
    text: new PdfText(han, scripts),
    groups: new Map(data.groups.map((g): [string, OcGroup] => [g.id, g])),
    optionalContent,
    pageGroups: new Set(),
    usedGroups: new Set(),
  };
}

/** One page of content operators, for a writer of another format (eps.ts) to translate. */
export interface DrawnPage {
  /** points */
  width: number;
  height: number;
  content: string;
  /** the ExtGState dictionaries the content names (its opacities), by name */
  states: ReadonlyMap<string, string>;
  /** images the content draws (with Do) */
  images: number;
  /** the extra fonts the content sets text in, by resource name (Latin Extended, Greek, Cyrillic, CJK) */
  fonts?: ReadonlyMap<string, FontSpec>;
  /** characters the content sets that no font has, written as ? */
  unwritten?: number;
  /** each image the content draws, by its XObject name (Im1, Im2, …): the picture's own bytes (PNG or JPEG) */
  pictures?: ReadonlyMap<string, Uint8Array>;
}

/**
 * The given layers drawn together on one page, bottom first, at 1:`scale` (the active layer's):
 * the area their drawings cover plus the margin, as Export EPSF takes it. A grayed layer draws
 * faded; objects of hidden classes are left out, as are drop shadows. Null when nothing is drawn.
 */
export function layersPage(drawing: VwxDocument, layerIds: readonly string[], scale: number): DrawnPage | null {
  const doc = cloudsAsPictures(drawing);
  const held = layersPageHeld(doc, layerIds, scale);
  if (held !== undefined) return held;
  const classes = new Map(doc.classes().map((c): [number, ClassInfo] => [c.index, c]));
  const layers = doc.layers();
  const boxes: BBox[] = [];
  const drawn: { id: string; ghosted: boolean }[] = [];
  for (const id of layerIds) {
    const layer = layers.find((l) => l.id === id);
    if (!layer) continue;
    const { items, box } = collect(doc, layer, classes, false);
    if (box && items.length > 0) boxes.push(box);
    drawn.push({ id, ghosted: layer.visibility === "grayed" });
  }
  const box = unionBounds(boxes);
  if (!box) return null;
  const spec = viewSpec(doc, { layers: drawn, classes: new Map(), box, scale }, classes, false);
  const data = gatherDrawData(doc, [spec]);
  const options: DrawOptions = { shadows: false, shadingsOk: false, optionalContent: false };
  let { ctx, pages } = drawPagesTs(data, [spec], undefined, options, "JP");
  if (ctx.text.wantsCn) ({ ctx, pages } = drawPagesTs(data, [spec], undefined, options, "CN"));
  const page = pages[0];
  return {
    width: page.width,
    height: page.height,
    content: page.content,
    states: page.states,
    // a placed PDF page nothing has drawn counts too, so the writer that takes this says it left one out
    images: page.images.size + [...ctx.picturesLeftOut.values()].filter((kind) => kind === PDF_PAGE).length,
    fonts: specsOf(ctx, page.fonts),
    unwritten: ctx.text.unwritten,
    pictures: picturesOf(ctx, page.images),
  };
}

/** A document whose module can draw layersPage's page itself (the vwx package's Model). */
interface HoldsLayersPage {
  layersPageHeld(layerIds: readonly string[], scale: number, warmOnly: boolean): DrawnPage | null | undefined;
}

/**
 * layersPage made in one call by vwx.wasm from its own copy of the drawing (pdf_write/gather.rs, operation 1116): the
 * same page, its pictures and fonts too. It goes there only when that is faster: the module has the drawing's object
 * index built (or kept and patched), and the drawing has HELD_MIN_OBJECTS objects. `always` sends it whatever the
 * drawing (the checks). Undefined when the TypeScript makes the page: a document that isn't a Model, or anything the
 * module hands over; null when nothing is drawn, as layersPage gives.
 */
export function layersPageHeld(doc: VwxDocument, layerIds: readonly string[], scale: number, always = false): DrawnPage | null | undefined {
  const holds = doc as unknown as Partial<HoldsLayersPage>;
  if (typeof holds.layersPageHeld !== "function") return undefined;
  if (hasViewportGraphics(doc)) return undefined;
  if (always || bigEnoughToHold(doc)) {
    const held = holds.layersPageHeld(layerIds, scale, !always);
    if (held !== undefined || always) return held;
  }
  // no copy open (or the module refused the warm one): the one-shot route, no size gate
  return layersPageOnce(doc, layerIds, scale);
}

/**
 * layersPage made in one call with no copy of the drawing kept (vwx's operation 1097, layers_page_once_op): see exportPdfOnce.
 * Undefined when the TypeScript makes the page, null when nothing is drawn, as layersPage gives.
 */
function layersPageOnce(doc: VwxDocument, layerIds: readonly string[], scale: number): DrawnPage | null | undefined {
  const parts = onceRecords(doc, { layerIds });
  if (!parts) return undefined;
  const out = callOnce(parts.records, LAYERS_PAGE_ONCE_OP, [parts.units], [[...layerIds], scale, [...parts.hidden]]);
  return out === NO_WASM ? undefined : (out as DrawnPage | null);
}

/** The specs of the extra fonts a page uses, by resource name (what a writer of another format needs to set them). */
function specsOf(ctx: Ctx, names: ReadonlySet<string>): Map<string, FontSpec> {
  const out = new Map<string, FontSpec>();
  for (const name of names) {
    const spec = ctx.text.spec(name);
    if (spec) out.set(name, spec);
  }
  return out;
}

/** The pictures behind the image names a page draws: the first bytes written under each name. */
function picturesOf(ctx: Ctx, names: ReadonlySet<string>): Map<string, Uint8Array> {
  const out = new Map<string, Uint8Array>();
  for (const [bytes, name] of ctx.imageNames) if (name !== null && names.has(name) && !out.has(name)) out.set(name, bytes);
  return out;
}

/** The requested layers in the requested order (duplicates dropped), or every visible-ish layer. */
function pickLayers(layers: LayerInfo[], ids: string[] | undefined): LayerInfo[] {
  if (!ids) return layers.filter((l) => l.visibility !== "hidden");
  const picked = ids.map((id) => findLayer(layers, id));
  return [...new Map(picked.map((l): [string, LayerInfo] => [l.id, l])).values()];
}

/**
 * The layer's drawable objects and the union of their bounds (world mm), or null when none. On a
 * sheet, plan viewports' design layers come first, carried onto the sheet, so annotations draw over them.
 * `ownPage`: the layer's page is drawn as it is set up, not fitted to other paper or shown in a view.
 */
function collect(
  doc: VwxDocument,
  layer: LayerInfo,
  classes: Map<number, ClassInfo>,
  includeHidden: boolean,
  ownPage = false,
): { items: Item[]; box: BBox | null } {
  const items: Item[] = [];
  const boxes: BBox[] = [];
  // markers are paper sized: world mm per paper inch on this page (plan viewports' drawings are carried onto the sheet first)
  const perInch = MM_PER_INCH * paperScale(layer);
  // a sheet drawn on its own page (sheetPage) leaves out what lies far off the paper: more than half a page past its edges, so
  // that nothing drawn past its object's bounds (a marker, a shadow, a wide text) is lost
  const pageBox: BBox | undefined = ownPage && layer.kind === "sheet" && layer.page ? { x0: -layer.page.width, y0: -layer.page.height, x1: layer.page.width, y1: layer.page.height } : undefined;
  // design-layer viewports draw the layers they show on their design layer the same way, uncropped
  for (const vp of doc.viewports(layer.id)) {
    // a class override sets the colours, weight and opacity the viewport draws its class with
    const graphics = graphicsOf(doc, vp.id);
    const host = vp.uncropped ? doc.object(vp.id) : null;
    const hostVisibility = host ? withContainers(classes.get(host.classIndex)?.visibility ?? "visible", host, (i) => classes.get(i)?.visibility) : "visible";
    if (hostVisibility === "hidden" && !includeHidden) continue;
    const crop = vp.uncropped ? undefined : vp.clip;
    for (const shown of vp.layers) {
      if (shown.visibility === "hidden") continue;
      const vpClasses = shown.via?.classes ?? vp.classes;
      const m = shown.via ? composeAffine(vp.m, shown.via.m) : vp.m;
      const shownObjects = doc.objects(shown.id);
      const kids = childrenByParent(shownObjects);
      for (const raw of shownObjects) {
        const override = graphics.get(raw.classIndex);
        const obj = override ? withGraphic(raw, override) : raw;
        if (!obj.shape && !obj.planLines) continue;
        const own = vpClasses.get(obj.classIndex) ?? classes.get(obj.classIndex)?.visibility ?? "visible";
        const visibility = withContainers(own, obj, (i) => vpClasses.get(i) ?? classes.get(i)?.visibility);
        if (visibility === "hidden" && !includeHidden) continue;
        if (!obj.shape) {
          const grayed = visibility === "grayed" || shown.visibility === "grayed" || hostVisibility === "grayed";
          planItems(obj, m, crop, grayed, shown.id, items, boxes);
          continue;
        }
        const shape = mapShape(obj.shape, m);
        const geom = geometryOf(shape);
        const style = vp.styles?.get(obj.id);
        const box = geom ? reachedBounds(shape, crop ? penReach(drawnAttrs(obj, style)) : 0, crop) : null;
        if (!geom || !box || !isFiniteBox(box)) continue;
        const grayed = visibility === "grayed" || shown.visibility === "grayed" || hostVisibility === "grayed";
        items.push({
          geom,
          attrs: drawnAttrs(obj, style),
          grayed,
          layer: shown.id,
          ...(crop ? { clip: crop } : {}),
          ...(style ? { style } : {}),
          ...(obj.shadow ? { shadow: obj.shadow } : {}),
          ...markersOf(obj, shape, perInch),
          ...holeParts(doc, obj, kids, (s) => mapShape(s, m)),
          ...textFillOf(obj, shape, drawnAttrs(obj, style)),
          ...fillPartsOf(obj, m, vp.uncropped ? paperScaleTs(layer) : 1),
        });
        boxes.push(box);
      }
    }
  }
  // sections and details draw from their caches, which their data visualisations can restyle
  const styles = layer.kind === "sheet" ? doc.viewportStyles(layer.id) : null;
  const kids = childrenByParent(doc.objects(layer.id));
  // the crops that are visible draw last, over what their viewports show
  for (const obj of layer.kind === "sheet" ? [...doc.objects(layer.id), ...cropFrames(doc, layer.id)] : doc.objects(layer.id)) {
    if (!obj.shape && !obj.planLines) continue;
    const visibility = withContainers(classes.get(obj.classIndex)?.visibility ?? "visible", obj, (i) => classes.get(i)?.visibility);
    if (visibility === "hidden" && !includeHidden) continue;
    if (!obj.shape) {
      planItems(obj, null, obj.clip, visibility === "grayed", layer.id, items, boxes);
      continue;
    }
    const geom = geometryOf(obj.shape);
    const style = styles?.get(obj.id);
    const bounds = obj.clip ?? pageBox;
    const box = geom ? reachedBounds(obj.shape, bounds ? penReach(drawnAttrs(obj, style)) : 0, bounds) : null;
    if (!geom || !box || !isFiniteBox(box)) continue;
    items.push({
      geom,
      attrs: drawnAttrs(obj, style),
      grayed: visibility === "grayed",
      layer: layer.id,
      clip: obj.clip,
      ...(style ? { style } : {}),
      ...(obj.shadow ? { shadow: obj.shadow } : {}),
      ...markersOf(obj, obj.shape, perInch),
      ...holeParts(doc, obj, kids, (s) => s),
      ...textFillOf(obj, obj.shape, drawnAttrs(obj, style)),
      ...fillPartsOf(obj, null, paperScaleTs(layer)),
    });
    boxes.push(box);
  }
  return { items, box: unionBounds(boxes) };
}

/**
 * A mesh as Top/Plan draws it: its plan lines (ObjectInfo.planLines, four numbers a line) as open, unfilled
 * paths in its pen, a line that starts where the last one ended carrying it on; mapped by `m` (a viewport's
 * placing) when given, and cropped to `crop`.
 */
function planItems(obj: ObjectInfo, m: Affine | null, crop: Clip | undefined, grayed: boolean, layer: string, items: Item[], boxes: BBox[]): void {
  const lines = placedPlanLines(obj);
  if (!lines) return;
  const at = (x: number, y: number): Pt => (m ? applyAffine(m, { x, y }) : { x, y });
  const attrs = drawnAttrs(obj, undefined);
  let pts: Pt[] = [];
  const flush = (): void => {
    if (pts.length < 2) return;
    // a loop, not Math.min(...), as a long chain would overflow the call's arguments
    const b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
    for (const p of pts) {
      b.x0 = Math.min(b.x0, p.x);
      b.y0 = Math.min(b.y0, p.y);
      b.x1 = Math.max(b.x1, p.x);
      b.y1 = Math.max(b.y1, p.y);
    }
    const box = crop ? { x0: Math.max(b.x0, crop.x0), y0: Math.max(b.y0, crop.y0), x1: Math.min(b.x1, crop.x1), y1: Math.min(b.y1, crop.y1) } : b;
    if (!isFiniteBox(box) || box.x0 > box.x1 || box.y0 > box.y1) return;
    items.push({ geom: { kind: "path", pts, closed: false, fills: false }, attrs, grayed, layer, ...(crop ? { clip: crop } : {}) });
    boxes.push(box);
  };
  for (let i = 0; i + 3 < lines.length; i += 4) {
    const a = at(lines[i], lines[i + 1]);
    const b = at(lines[i + 2], lines[i + 3]);
    const last = pts[pts.length - 1];
    if (last && last.x === a.x && last.y === a.y) pts.push(b);
    else {
      flush();
      pts = [a, b];
    }
  }
  flush();
}

/**
 * The frame a text on a layer is painted over when it has a fill (textIsFilled), as the canvas and Vectorworks' DWG
 * export paint it; nothing for other shapes, a nested text, a clear fill or a text with no frame to place.
 */
function textFillOf(obj: ObjectInfo, shape: Shape, attrs: Attributes | null): { textFill?: Pt[] } {
  if (shape.kind !== "text" || !attrs || !(attrs.fillOpacity > 0) || !textIsFilled(attrs.fillPattern, obj.parentId !== null)) return {};
  const corners = textFillCorners(shape);
  return corners ? { textFill: corners } : {};
}

/**
 * Hole marks for an item: `hole` when the object is a hole of its parent polyline, and `holes` the
 * outlines of a polyline's own holes, mapped as the polyline is drawn (`shapeOf`).
 */
function holeParts(doc: VwxDocument, obj: ObjectInfo, kids: ReadonlyMap<string, ObjectInfo[]>, shapeOf: (s: Shape) => Shape): { hole?: true; holes?: Outline[] } {
  const parts: { hole?: true; holes?: Outline[] } = {};
  if (obj.parentId !== null && isHoleOf(obj, doc.object(obj.parentId))) parts.hole = true;
  const holes: Outline[] = [];
  for (const h of holesOf(obj, kids.get(obj.id))) {
    const g = h.shape ? geometryOf(shapeOf(h.shape)) : null;
    if (g?.kind === "path") holes.push(g);
  }
  if (holes.length > 0) parts.holes = holes;
  return parts;
}

/** Item.markers for an object drawn as `shape`, `perInch` world mm to the paper inch; nothing when it has none. */
function markersOf(obj: ObjectInfo, shape: Shape, perInch: number): { markers?: MarkerPath[] } {
  const markers = obj.markers ? markerPaths(shape, obj.markers, perInch) : [];
  return markers.length > 0 ? { markers } : {};
}

/** Attributes as drawn: a data visualisation's fill and pen, and no fill for part of a 3D solid. */
function drawnAttrs(obj: ObjectInfo, style?: StyleOverride): Attributes | null {
  const a = obj.attrs;
  if (!a || (!style && !obj.wireframe)) return a;
  const fillPattern = obj.wireframe ? 0 : (style?.fillPattern ?? a.fillPattern);
  return { ...a, fillPattern, lineStyle: style?.lineStyle ?? a.lineStyle };
}

/** The scale a layer is drawn at on paper: its own for a design layer, 1 for sheets (drawn 1:1) and bad values. */
/** A layer's paper scale (pdf.wasm's operation 252), or paperScaleTs's where no module is in use. */
export function paperScale(layer: LayerInfo): number {
  const got = wasm.call(252, [layer.kind === "design" ? 1 : 0, layer.scale]);
  return got === NO_WASM ? paperScaleTs(layer) : (got as number);
}

/** paperScale in TypeScript (the module's operation 252 is the same steps, rust/src/small.rs). */
export function paperScaleTs(layer: LayerInfo): number {
  return layer.kind === "design" && layer.scale > 0 && Number.isFinite(layer.scale) ? layer.scale : 1;
}

function layerPage(layer: LayerInfo, items: Item[], box: BBox | null, ctx: Ctx, paper?: PaperMm): Page {
  if (!paper && layer.kind === "sheet" && layer.page) return sheetPage(layer.page, items, ctx);
  if (!box) return blankPage(paper);
  const { width, height, frame } = layout(box, paperScale(layer), paper);
  ctx.states = new Map();
  ctx.shadings = new Map();
  ctx.pageImages = new Set();
  ctx.pageGroups = new Set();
  ctx.text.begin();
  const content = drawItems(items, MM_PER_INCH * paperScale(layer), frame, ctx);
  return { width, height, content, states: ctx.states, shadings: ctx.shadings, images: ctx.pageImages, fonts: ctx.text.used, groups: ctx.pageGroups };
}

/** A sheet layer on its own page (Page Setup): drawn 1:1, its origin at the page's centre, and cropped to the page. */
function sheetPage(page: PaperMm, items: Item[], ctx: Ctx): Page {
  const width = mm(page.width);
  const height = mm(page.height);
  const frame: Frame = { k: PT_PER_MM, ox: width / 2, oy: height / 2 };
  const crop = clipOps({ x0: -page.width / 2, y0: -page.height / 2, x1: page.width / 2, y1: page.height / 2 }, frame).join("\n");
  ctx.states = new Map();
  ctx.shadings = new Map();
  ctx.pageImages = new Set();
  ctx.pageGroups = new Set();
  ctx.text.begin();
  const content = `q\n${crop}\n${drawItems(items, MM_PER_INCH, frame, ctx)}\nQ`;
  return { width, height, content, states: ctx.states, shadings: ctx.shadings, images: ctx.pageImages, fonts: ctx.text.used, groups: ctx.pageGroups };
}

/**
 * A saved view, gathered: its layers' objects as its classes show them (a ghosted layer's grayed), with its area and
 * scale. A view with no area gathers no items, and its page is blank.
 */
function viewSpec(doc: VwxDocument, view: PdfView, classes: Map<number, ClassInfo>, includeHidden: boolean): PageSpec {
  const box = view.box;
  if (!isFiniteBox(box) || !(box.x1 > box.x0 && box.y1 > box.y0)) return { kind: "view", box, scale: view.scale, items: [] };
  const shown = new Map(classes);
  for (const [index, visibility] of view.classes) {
    const c = shown.get(index);
    if (c) shown.set(index, { ...c, visibility });
  }
  const layers = doc.layers();
  const items: Item[] = [];
  for (const { id, ghosted } of view.layers) {
    const layer = layers.find((l) => l.id === id);
    if (!layer) continue;
    for (const item of collect(doc, layer, shown, includeHidden).items) items.push(ghosted ? { ...item, grayed: true } : item);
  }
  return { kind: "view", box, scale: view.scale, items };
}

/** A saved view's page, from its gathered spec: its items cropped to its area. */
function viewPage(spec: Extract<PageSpec, { kind: "view" }>, ctx: Ctx, paper?: PaperMm): Page {
  const { box, items } = spec;
  if (!isFiniteBox(box) || !(box.x1 > box.x0 && box.y1 > box.y0)) return blankPage(paper);
  const scale = spec.scale > 0 && Number.isFinite(spec.scale) ? spec.scale : 1;
  const { width, height, frame } = layout(box, scale, paper);
  ctx.states = new Map();
  ctx.shadings = new Map();
  ctx.pageImages = new Set();
  ctx.pageGroups = new Set();
  ctx.text.begin();
  const crop = clipOps(box, frame).join("\n");
  const content = `q\n${crop}\n${drawItems(items, MM_PER_INCH * scale, frame, ctx)}\nQ`;
  return { width, height, content, states: ctx.states, shadings: ctx.shadings, images: ctx.pageImages, fonts: ctx.text.used, groups: ctx.pageGroups };
}

/**
 * Content operators for `items`, `perInch` world mm to the paper inch. Each run of items drawn on one layer is
 * marked as that layer's optional content (`/OC /L<n> BDC` … `EMC`, the group in the page's /Properties), when the
 * file has layers; the runs are cut where the layer changes, so the drawing order is kept as it is.
 */
function drawItems(items: Item[], perInch: number, frame: Frame, ctx: Ctx): string {
  // each shadow is drawn once, under the first of the items that cast it
  const parts = items.map((item, i) => ({
    layer: item.layer,
    ops: (ctx.shadows && item.shadow && (item.shadow !== items[i - 1]?.shadow || items[i - 1]?.layer !== item.layer) ? `${shadowOps(items, i, perInch, frame, ctx)}\n` : "") + drawItem(item, frame, ctx),
  }));
  // a layer is in the file when something it holds is drawn, even where the file has no layers to mark it in
  const live = parts.filter((p) => p.ops.trim() !== "");
  for (const p of live) {
    ctx.pageGroups.add(p.layer);
    ctx.usedGroups.add(p.layer);
  }
  if (!ctx.optionalContent) return parts.map((p) => p.ops).join("\n");
  const out: string[] = [];
  let run: { layer: string; ops: string[] } | null = null;
  const close = (): void => {
    if (!run) return;
    out.push(`/OC /${ctx.groups.get(run.layer)!.key} BDC\n${run.ops.join("\n")}\nEMC`);
    run = null;
  };
  for (const p of live) {
    if (run && run.layer !== p.layer) close();
    if (!run) run = { layer: p.layer, ops: [] };
    run.ops.push(p.ops);
  }
  close();
  return out.join("\n");
}

/**
 * Page size and frame for a drawing. Without a paper size the page is the drawing at the layer's
 * scale plus the margin. With one, the page is that paper, turned landscape or portrait to suit the
 * drawing, and the drawing is scaled by the largest factor that keeps it inside the margins, then
 * centred. Only geometry and text scale; line weights stay in paper units.
 */
function layout(box: BBox, scale: number, paper: PaperMm | undefined): { width: number; height: number; frame: Frame } {
  const k0 = PT_PER_MM / scale; // world mm to points at the layer's scale
  const margin = mm(MARGIN_MM);
  const drawW = (box.x1 - box.x0) * k0;
  const drawH = (box.y1 - box.y0) * k0;
  if (!paper) {
    return {
      width: drawW + 2 * margin,
      height: drawH + 2 * margin,
      frame: { k: k0, ox: margin - box.x0 * k0, oy: margin - box.y0 * k0 },
    };
  }
  const landscape = box.x1 - box.x0 >= box.y1 - box.y0;
  const long = mm(Math.max(paper.width, paper.height));
  const short = mm(Math.min(paper.width, paper.height));
  const width = landscape ? long : short;
  const height = landscape ? short : long;
  // A zero extent (a straight horizontal line, say) does not limit the factor.
  const fit = Math.min(
    drawW > 0 ? (width - 2 * margin) / drawW : Infinity,
    drawH > 0 ? (height - 2 * margin) / drawH : Infinity,
  );
  const s = Number.isFinite(fit) ? Math.max(fit, 0) : 1;
  const k = k0 * s;
  return {
    width,
    height,
    frame: {
      k,
      ox: (width - (box.x1 - box.x0) * k) / 2 - box.x0 * k,
      oy: (height - (box.y1 - box.y0) * k) / 2 - box.y0 * k,
    },
  };
}

function blankPage(paper?: PaperMm): Page {
  // no drawing to turn for, so a blank page is portrait
  const w = paper ? Math.min(paper.width, paper.height) : A4_MM.w;
  const h = paper ? Math.max(paper.width, paper.height) : A4_MM.h;
  return { width: mm(w), height: mm(h), content: "", states: new Map(), shadings: new Map(), images: new Set(), fonts: new Set(), groups: new Set() };
}

/** Geometry in world coordinates, or null when the shape draws nothing. */
function geometryOf(s: Shape): Geom | null {
  switch (s.kind) {
    case "line":
    case "rect":
    case "polygon":
    case "polyline": {
      if (s.points.length < 2) return null;
      const curves = outlineCurves(s);
      const hidden = hiddenEdges(s);
      return {
        kind: "path",
        pts: s.points,
        closed: s.kind === "rect" || s.closed,
        fills: s.kind === "rect" || s.closed || (s.kind !== "line" && s.points.length > 2),
        ...(curves ? { curves } : {}),
        ...(hidden ? { hidden } : {}),
      };
    }
    case "arc": {
      const c = s.center;
      const sweep = Math.max(-360, Math.min(360, s.sweepAngle ?? 0));
      if (!c || s.rx === undefined || s.ry === undefined) return null;
      if (!(Math.abs(s.rx) > 0 && Math.abs(s.ry) > 0 && Math.abs(sweep) > 0)) return null;
      return {
        kind: "arc",
        c,
        rx: Math.abs(s.rx),
        ry: Math.abs(s.ry),
        a0: s.startAngle ?? 0,
        sweep,
        closed: Math.abs(sweep) >= 360,
      };
    }
    case "image": {
      // a placed PDF page nothing has drawn (withHeldImages, held.ts) goes on as the PDF it is, to be counted as left out
      const bytes = s.image ?? s.page?.file;
      if (!bytes || !s.bbox || !isFiniteBox(s.bbox) || !(s.bbox.x1 > s.bbox.x0) || !(s.bbox.y1 > s.bbox.y0)) return null;
      const corners = turnedCorners(s);
      return { kind: "image", box: s.bbox, bytes, ...(s.page ? { page: true } : {}), ...(corners ? { corners } : {}) };
    }
    case "text": {
      const laid = textBaselines(s);
      if (laid) {
        const out = laid.lines.filter((l) => l.text !== "").map((l) => ({ x: l.at.x, y: l.at.y, text: l.text }));
        if (out.length === 0) return null;
        const { fontIndex, bold, italic, underline } = s;
        return { kind: "text", lines: out, size: laid.size, angle: laid.angle, hAlign: laid.hAlign, fontIndex, bold, italic, underline };
      }
      const b = s.bbox;
      if (!b || !s.text) return null;
      // Same placement as svg.ts: the first baseline sits one size below the top of the box.
      const lines = s.text.split(/\r\n|\r|\n/);
      const size = (((b.y1 - b.y0) || 1) / Math.max(1, lines.length)) * TEXT_SIZE;
      const out: { x: number; y: number; text: string }[] = [];
      lines.forEach((text, i) => {
        if (text !== "") out.push({ x: b.x0, y: b.y1 - size * (i + 1), text });
      });
      return out.length > 0 ? { kind: "text", lines: out, size, angle: 0, hAlign: 1 } : null;
    }
    default:
      return null;
  }
}

/**
 * Operators for one object, wrapped in q/Q so its colour, width, dash and alpha do not leak into
 * the next object. Closed shapes with a solid fill are filled and stroked; the rest are stroked.
 * A shape that draws no outline (drawsPen) is only filled, or paints nothing.
 */
function drawItem(item: Item, f: Frame, ctx: Ctx): string {
  const { geom: g, attrs: a } = item;
  const shade = item.grayed ? GRAYED_ALPHA : 1;
  const penAlpha = opacity(a?.penOpacity) * shade;

  if (g.kind === "image") {
    // the image's unit square stretched over its box; grayed as everything else is
    const name = imageName(g.bytes, ctx);
    if (!name) {
      ctx.picturesLeftOut.set(g.bytes, g.page ? PDF_PAGE : pictureKindOf(g.bytes));
      return "";
    }
    ctx.pageImages.add(name);
    const ops = ["q", ...clipOps(item.clip, f)];
    // a placed PDF page shows its object's opacity
    const alpha = g.page ? shade * opacity(a?.fillOpacity) : shade;
    if (alpha < 1) ops.push(`/${stateName(ctx, alpha, alpha)} gs`);
    const b = g.box;
    if (g.corners) {
      const [o, u, , v] = g.corners;
      ops.push(`${num((u.x - o.x) * f.k)} ${num((u.y - o.y) * f.k)} ${num((v.x - o.x) * f.k)} ${num((v.y - o.y) * f.k)} ${px(f, o.x)} ${py(f, o.y)} cm`, `/${name} Do`, "Q");
    } else ops.push(`${num((b.x1 - b.x0) * f.k)} 0 0 ${num((b.y1 - b.y0) * f.k)} ${px(f, b.x0)} ${py(f, b.y0)} cm`, `/${name} Do`, "Q");
    return ops.join("\n");
  }

  if (g.kind === "text") {
    // Text is drawn in the pen colour, as svg.ts does, over its frame in the fill's colour when it is filled
    const ops = ["q", ...clipOps(item.clip, f)];
    if (item.textFill && a) {
      const fillAlpha = opacity(a.fillOpacity) * shade;
      const colour = item.style?.fillBack ? rgbOperands(item.style.fillBack) : rgb(ctx, a.fillBack);
      ops.push("q");
      if (fillAlpha < 1) ops.push(`/${stateName(ctx, 1, fillAlpha)} gs`);
      ops.push(`${colour} rg`);
      pushAll(ops, pathOps({ kind: "path", pts: item.textFill, closed: true, fills: true }, f));
      ops.push("f", "Q");
    }
    if (penAlpha < 1) ops.push(`/${stateName(ctx, penAlpha, penAlpha)} gs`);
    ops.push(`${item.style?.pen ? rgbOperands(item.style.pen) : a ? rgb(ctx, a.penFore) : BLACK} rg`);
    pushAll(ops, textOps(g, f, ctx, true, item.clip));
    ops.push("Q");
    return ops.join("\n");
  }

  const pen = drawsPenTs(a);
  let paint = pen ? "S" : "n";
  let fillAlpha = 1;
  let fillColour: string | null = null;
  // a gradient is a shading under the outline's stroke; a named hatch is its ground, then its lines over it (hatchOps)
  let under: string[] = [];
  let over: string[] = [];
  if (a && a.fillPattern !== 0 && !item.hole && (g.kind === "path" ? g.fills : g.closed)) {
    fillAlpha = opacity(a.fillOpacity) * shade;
    const gradient = a.fillPattern < 0 && !ctx.hatchGrounds.has(-a.fillPattern) && ctx.shadingsOk ? gradientOps(item, g, ctx, f, fillAlpha, -a.fillPattern) : null;
    if (gradient) {
      under = gradient;
      paint = pen ? "S" : "n";
    } else {
      // solid fills paint the fill background colour (see packages/vwx/src/attrs.ts); a hatch its own ground;
      // a bitmap pattern the mix of its two colours its bits make
      paint = pen ? "B" : "f";
      const ground = ctx.hatchGrounds.get(-a.fillPattern);
      const back = item.style?.fillBack;
      const bits = a.fillPattern > 1 ? fillPatternBitsTs(a.fillPattern) : null;
      // a picture fill paints its picture's average colour, as the editor and the SVG path do
      const picture = a.fillPattern < 0 && ground === undefined ? (ctx.pictures.get(-a.fillPattern) ?? null) : null;
      const colour =
        ground !== undefined
          ? rgb(ctx, ground)
          : picture
            ? rgbOperands(picture)
            : bits
            ? rgbOperands(mixByBits(item.style?.fillFore ?? colorOf(ctx, a.fillFore), back ?? colorOf(ctx, a.fillBack), bits))
            : back
              ? rgbOperands(back)
              : rgb(ctx, a.fillBack);
      fillColour = `${colour} rg`;
      if (a.fillPattern < 0) over = hatchOps(item, g, ctx, f, fillAlpha);
    }
  }
  const width = a ? Math.max(MIN_LINE_PT, a.lineWeight * PT_PER_MIL) : MIN_LINE_PT;
  const dash = a ? dashPattern(a.lineStyle, ctx.lineTypes) : null;
  const penColour = item.style?.pen ? rgbOperands(item.style.pen) : a ? rgb(ctx, a.penFore) : BLACK;

  const ops = ["q", ...clipOps(item.clip, f)];
  if (penAlpha < 1 || fillAlpha < 1) ops.push(`/${stateName(ctx, penAlpha, fillAlpha)} gs`);
  ops.push(`${num(width)} w`, `${penColour} RG`);
  if (fillColour) ops.push(fillColour);
  if (dash) ops.push(`[${dash.map((d) => num(d)).join(" ")}] 0 d`);
  const outline = pathOps(g, f);
  // an outline with hidden edges fills whole and is stroked without them
  const edges = g.kind === "path" && g.hidden ? edgeOps(g.pts, g.hidden, g.closed, f) : outline;
  // a hatch's lines go between its ground and its outline, as the canvas draws them: the outline is then stroked after them
  const strokeLater = pen && over.length > 0;
  if (fillColour && item.holes) {
    // the fill is the outline less its holes (even-odd), so they stay open; the outline is stroked on its own
    pushAll(ops, outline);
    pushAll(ops, item.holes.flatMap((h) => pathOps(h, f)));
    ops.push("f*");
    if (pen && !strokeLater) {
      pushAll(ops, edges);
      ops.push("S");
    }
  } else if (edges !== outline) {
    if (fillColour) {
      pushAll(ops, outline);
      ops.push("f");
    }
    if (pen && !strokeLater) {
      pushAll(ops, edges);
      ops.push("S");
    }
  } else {
    pushAll(ops, outline);
    ops.push(strokeLater ? "f" : paint);
  }
  ops.push("Q");
  const stroke = strokeLater
    ? ["q", ...clipOps(item.clip, f), ...(penAlpha < 1 || fillAlpha < 1 ? [`/${stateName(ctx, penAlpha, fillAlpha)} gs`] : []), `${num(width)} w`, `${penColour} RG`, ...(dash ? [`[${dash.map((d) => num(d)).join(" ")}] 0 d`] : []), ...edges, "S", "Q"].join("\n")
    : null;
  const marks = pen && item.markers ? markerOps(item.markers, item.clip, f, ctx, penColour, width, penAlpha) : [];
  return [...under, ops.join("\n"), ...over, ...(stroke ? [stroke] : []), ...marks].join("\n");
}

/**
 * How far a shape's pen reaches past its outline, on the paper (mm): half the width it is drawn at. An object whose outline
 * lies just outside a viewport still shows when its pen reaches in, so the viewport keeps it (reachedBounds).
 */
function penReach(a: Attributes | null): number {
  return a && drawsPenTs(a) ? Math.max(MIN_LINE_PT, a.lineWeight * PT_PER_MIL) / 2 / PT_PER_MM : 0;
}

/** shownBounds with a pen's reach: the shape's bounds grown by `reach` on every side, cropped to the clip (null when nothing shows). */
function reachedBounds(s: Shape, reach: number, clip: BBox | undefined): BBox | null {
  const b = shapeBounds(s);
  if (!b) return null;
  const grown = { x0: b.x0 - reach, y0: b.y0 - reach, x1: b.x1 + reach, y1: b.y1 + reach };
  if (!clip) return grown;
  const x0 = Math.max(grown.x0, clip.x0);
  const y0 = Math.max(grown.y0, clip.y0);
  const x1 = Math.min(grown.x1, clip.x1);
  const y1 = Math.min(grown.y1, clip.y1);
  return x0 <= x1 && y0 <= y1 ? { x0, y0, x1, y1 } : null;
}

/** A text matrix for a line at (x, y) in points, running along (cos, sin). */
function textMatrix(cos: number, sin: number, x: number, y: number): string {
  return `${num(cos)} ${num(sin)} ${num(-sin)} ${num(cos)} ${num(x)} ${num(y)}`;
}

/** A line of plain ASCII, the characters the Helvetica faces set one byte each (no tab, control or extended character). */
const PLAIN_ASCII = /^[\x20-\x7e]+$/;

/**
 * The runs of a plain ASCII line that the clip lets show, each with its text and the point it starts at in points, or null
 * when the line isn't plain or its characters all lie inside the clip (drawn as one). A character is shown when its box
 * (its advance along the baseline, from a quarter of its size below the line to four fifths above) meets the clip's
 * rectangle; the rest is left out of the file's text, where a viewer would copy it, as it is left out of the picture.
 * `size` is the font's size in points, `wide` its narrowing (1 for none): only the advance is narrowed, not the height.
 */
function visibleRuns(text: string, x: number, y: number, cos: number, sin: number, size: number, wide: number, bold: boolean, clip: Clip, f: Frame): { text: string; x: number; y: number }[] | null {
  if (!PLAIN_ASCII.test(text)) return null;
  const x0 = Math.min(clip.x0 * f.k + f.ox, clip.x1 * f.k + f.ox);
  const x1 = Math.max(clip.x0 * f.k + f.ox, clip.x1 * f.k + f.ox);
  const y0 = Math.min(clip.y0 * f.k + f.oy, clip.y1 * f.k + f.oy);
  const y1 = Math.max(clip.y0 * f.k + f.oy, clip.y1 * f.k + f.oy);
  const shown: boolean[] = [];
  const starts: number[] = [];
  let s = 0;
  for (const ch of text) {
    const w = (glyphWidth(ch.charCodeAt(0), bold) / 1000) * size * wide;
    const ox = x + s * cos;
    const oy = y + s * sin;
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const along of [0, w]) {
      for (const across of [-0.25 * size, 0.8 * size]) {
        const px_ = ox + along * cos - across * sin;
        const py_ = oy + along * sin + across * cos;
        minX = Math.min(minX, px_);
        maxX = Math.max(maxX, px_);
        minY = Math.min(minY, py_);
        maxY = Math.max(maxY, py_);
      }
    }
    shown.push(maxX >= x0 && minX <= x1 && maxY >= y0 && minY <= y1);
    starts.push(s);
    s += w;
  }
  if (shown.every(Boolean)) return null;
  const runs: { text: string; x: number; y: number }[] = [];
  let i = 0;
  const chars = [...text];
  while (i < chars.length) {
    if (!shown[i]) {
      i++;
      continue;
    }
    let j = i;
    while (j < chars.length && shown[j]) j++;
    runs.push({ text: chars.slice(i, j).join(""), x: x + starts[i] * cos, y: y + starts[i] * sin });
    i = j;
  }
  return runs;
}

/**
 * A run of an embedded font (Piece.glyphs): the glyphs as TJ, moved where HarfBuzz puts them (across by TJ's own
 * numbers, up by the text rise), inside a span that says the run's text, for copying and searching.
 */
function glyphOps(p: Piece, fontPt: number): string[] {
  const ops = p.says === undefined ? [] : [`/Span << /ActualText <FEFF${utf16(p.says)}> >> BDC`];
  let tj: string[] = [];
  // the thousandths of an em the pen has still to move before the next glyph
  let move = 0;
  let rise = 0;
  const flush = (): void => {
    if (tj.length > 0) ops.push(`[${tj.join("")}] TJ`);
    tj = [];
  };
  const shift = (): void => {
    if (Math.abs(move) >= 0.001) tj.push(` ${num(-move)} `);
    move = 0;
  };
  for (const g of p.glyphs!) {
    if (g.dy !== rise) {
      flush();
      rise = g.dy;
      ops.push(`${num(rise * fontPt)} Ts`);
    }
    move += g.dx * 1000;
    shift();
    tj.push(`<${g.gid.toString(16).padStart(4, "0")}>`);
    // the viewer has moved on by the glyph's own width: make up what HarfBuzz's advance and offset differ by
    move = (g.adv - g.dx) * 1000 - g.width * 1000;
  }
  shift();
  flush();
  if (rise !== 0) ops.push("0 Ts");
  if (p.says !== undefined) ops.push("EMC");
  return ops;
}

/**
 * A text object for a text geometry, in the current colour and rendering mode: in Helvetica, bold
 * or oblique as the text is, a narrow font (isNarrowFont) set NARROW_SCALE % as wide, and each
 * line underlined (a filled bar, as Helvetica places one) when the text is.
 */
function textOps(g: Extract<Geom, { kind: "text" }>, f: Frame, ctx: Ctx, counted = true, clip?: Clip): string[] {
  const fontPt = Math.max(MIN_FONT_PT, g.size * f.k);
  const face: Face = g.bold ? (g.italic ? "F4" : "F2") : g.italic ? "F3" : "F1";
  const narrow = isNarrowFont(g.fontIndex === undefined ? undefined : ctx.fonts[g.fontIndex]);
  const wide = narrow ? NARROW_SCALE / 100 : 1;
  const ops = ["BT", `/${face} ${num(fontPt)} Tf`, ...(narrow ? [`${NARROW_SCALE} Tz`] : [])];
  let current: string = face;
  const rad = (g.angle * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const share = g.hAlign === 2 ? 0.5 : g.hAlign === 3 ? 1 : 0;
  const bars: string[] = [];
  for (const line of g.lines) {
    // each piece is a run of one font (pdfText.ts); a line's width is the sum of its pieces' widths
    const pieces: Piece[] = ctx.text.pieces(line.text, face, counted);
    // justified lines start back along the baseline by their share of the Helvetica width
    const w = pieces.reduce((sum, p) => sum + p.em, 0) * fontPt * wide;
    const back = share * w;
    const x = line.x * f.k + f.ox - back * cos;
    const y = line.y * f.k + f.oy - back * sin;
    const at = textMatrix(cos, sin, x, y);
    // a shaped line can't be cut into characters: the crop's clip path alone trims it
    const runs = clip && !pieces.some((p) => p.glyphs) ? visibleRuns(line.text, x, y, cos, sin, fontPt, wide, face === "F2" || face === "F4", clip, f) : null;
    if (!runs) {
      ops.push(`${at} Tm`);
      for (const p of pieces) {
        if (p.font !== current) ops.push(`/${p.font} ${num(fontPt)} Tf`);
        current = p.font;
        if (p.glyphs) ops.push(...glyphOps(p, fontPt));
        else ops.push(`${p.bytes} Tj`);
      }
    } else {
      // a character the clip leaves out of the picture is left out of the text too (a word cut by a viewport's edge)
      for (const run of runs) {
        ops.push(`${textMatrix(cos, sin, run.x, run.y)} Tm`);
        for (const p of ctx.text.pieces(run.text, face, false)) {
          if (p.font !== current) ops.push(`/${p.font} ${num(fontPt)} Tf`);
          current = p.font;
          ops.push(`${p.bytes} Tj`);
        }
      }
    }
    if (g.underline) bars.push("q", `${at} cm`, `0 ${num(-UNDERLINE_AT * fontPt)} ${num(w)} ${num(-UNDERLINE_WEIGHT * fontPt)} re f`, "Q");
  }
  ops.push("ET", ...bars);
  return ops;
}

/**
 * The drop shadow that the items from `i` sharing items[i].shadow cast, drawn once under all of
 * them. PDF has no blur, so it is built from SHADOW_LAYERS copies of their outlines, moved by the
 * shadow's offset and each stroked wider, with round joins, out to the blur radius, at an alpha
 * that adds up to the shadow's opacity where they all overlap: solid under the casters, fading
 * over the blur radius beyond them. Filled outlines go in one path per copy, wound the same way,
 * so overlapping casters don't darken it twice; text strokes its glyphs. Sizes are paper inches,
 * `perInch` world mm each, cropped as the first caster is.
 */
function shadowOps(items: readonly Item[], i: number, perInch: number, f: Frame, ctx: Ctx): string {
  const s = items[i].shadow!;
  const run: Item[] = [];
  // the copies are drawn under the first item, so the run stops where the layer changes: a layer's shadow is its own
  for (let j = i; j < items.length && items[j].shadow === s && items[j].layer === items[i].layer; j++) run.push(items[j]);
  const alpha = 1 - Math.pow(1 - s.opacity / 100, 1 / SHADOW_LAYERS);
  if (!(alpha > 0)) return "";
  const v = shadowOffset(s, perInch);
  const reach = s.blur * perInch * f.k;
  const colour = rgbOperands(colorOf(ctx, s.color));
  // by a loop: a run of very many items would overflow the arguments of Math.max(...)
  let pen = MIN_LINE_PT;
  for (const item of run) if (item.attrs && drawsPenTs(item.attrs)) pen = Math.max(pen, item.attrs.lineWeight * PT_PER_MIL);
  const filled: string[] = [];
  const outlined: string[] = [];
  const texts: string[] = [];
  for (const item of run) {
    const g = item.geom;
    if (g.kind === "text") pushAll(texts, textOps(g, f, ctx, false));
    else if (g.kind === "image") pushAll(filled, pathOps(boxOutline(g.box), f));
    else if (item.attrs && item.attrs.fillPattern !== 0 && !item.hole && (g.kind === "path" ? g.fills : g.closed)) pushAll(filled, pathOps(counterClockwise(g), f));
    else if (drawsPenTs(item.attrs)) pushAll(outlined, g.kind === "path" && g.hidden ? edgeOps(g.pts, g.hidden, g.closed, f) : pathOps(g, f));
  }
  const ops = ["q", ...clipOps(items[i].clip, f)];
  ops.push(`1 0 0 1 ${num(v.x * f.k)} ${num(v.y * f.k)} cm`, `/${stateName(ctx, alpha, alpha)} gs`, `${colour} rg`, `${colour} RG`, "1 j", "1 J", "2 Tr");
  for (let k = 1; k <= SHADOW_LAYERS; k++) {
    const spread = (2 * reach * k) / SHADOW_LAYERS;
    if (filled.length) {
      ops.push(`${num(spread)} w`);
      pushAll(ops, filled);
      ops.push("B");
    }
    if (outlined.length) {
      ops.push(`${num(spread + pen)} w`);
      pushAll(ops, outlined);
      ops.push("S");
    }
    if (texts.length) {
      ops.push(`${num(spread)} w`);
      pushAll(ops, texts);
    }
  }
  ops.push("Q");
  return ops.join("\n");
}

/** The outline wound counter-clockwise, so that filled in one path with others it adds to them. */
function counterClockwise(g: Outline): Outline {
  if (g.kind === "arc") return g.sweep < 0 ? { ...g, a0: g.a0 + g.sweep, sweep: -g.sweep } : g;
  let area = 0;
  for (let i = 0; i < g.pts.length; i++) {
    const p = g.pts[i];
    const q = g.pts[(i + 1) % g.pts.length];
    area += p.x * q.y - q.x * p.y;
  }
  return area < 0 ? { kind: "path", pts: [...g.pts].reverse(), closed: g.closed, fills: g.fills } : g;
}

/**
 * Line markers over an object, in their own q/Q: arrows and dots filled, slashes stroked solid,
 * all in the pen colour (`colour`, "r g b") at the pen's width and alpha.
 */
function markerOps(markers: MarkerPath[], clip: Clip | undefined, f: Frame, ctx: Ctx, colour: string, width: number, alpha: number): string[] {
  const ops = ["q", ...clipOps(clip, f)];
  if (alpha < 1) ops.push(`/${stateName(ctx, alpha, alpha)} gs`);
  ops.push(`${num(width)} w`, `${colour} RG`, `${colour} rg`);
  for (const m of markers) {
    if (m.kind === "polygon") {
      pushAll(ops, m.points.map((p, i) => `${px(f, p.x)} ${py(f, p.y)} ${i === 0 ? "m" : "l"}`));
      ops.push("h", "f");
    } else if (m.kind === "circle") {
      ops.push(...arcOps({ kind: "arc", c: m.center, rx: m.r, ry: m.r, a0: 0, sweep: 360, closed: true }, f), "f");
    } else {
      ops.push(`${px(f, m.a.x)} ${py(f, m.a.y)} m`, `${px(f, m.b.x)} ${py(f, m.b.y)} l`, "S");
    }
  }
  ops.push("Q");
  return ops;
}

/**
 * Clip operators for a viewport box: a rectangle in page points, mapped like the drawing, that the
 * operators after it are cropped to. The frame has no flip, so the box's corner and size scale directly.
 */
/** Clips to a viewport's box, then to its crop object's outline when it has one. */
function clipOps(clip: Clip | undefined, f: Frame): string[] {
  if (!clip) return [];
  const w = num((clip.x1 - clip.x0) * f.k);
  const h = num((clip.y1 - clip.y0) * f.k);
  const ops = [`${px(f, clip.x0)} ${py(f, clip.y0)} ${w} ${h} re`, "W n"];
  const pts = clip.outline;
  if (pts && pts.length >= 3) {
    pushAll(ops, pts.map((p, i) => `${px(f, p.x)} ${py(f, p.y)} ${i === 0 ? "m" : "l"}`));
    ops.push("h", "W n");
  }
  return ops;
}

/** Path construction operators in page points. */
/** A box as a closed outline, counter-clockwise. */
function boxOutline(b: BBox): Outline {
  const pts = [{ x: b.x0, y: b.y0 }, { x: b.x1, y: b.y0 }, { x: b.x1, y: b.y1 }, { x: b.x0, y: b.y1 }];
  return { kind: "path", pts, closed: true, fills: true };
}

/** The XObject name of an image, written into ctx.images the first time; null when it can't be written. */
function imageName(bytes: Uint8Array, ctx: Ctx): string | null {
  let name = ctx.imageNames.get(bytes);
  if (name !== undefined) return name;
  // records holding the same picture (a logo on every title block) share one image
  const key = `${bytes.length}:${fnv1a(bytes)}`;
  const same = ctx.imageContents.get(key) ?? [];
  const copy = same.find((s) => s.bytes.every((v, i) => v === bytes[i]));
  if (copy) name = copy.name;
  else {
    const image = pdfImage(bytes);
    name = image ? `Im${ctx.images.push(image)}` : null;
    ctx.imageContents.set(key, [...same, { bytes, name }]);
  }
  ctx.imageNames.set(bytes, name);
  return name;
}

/** 32-bit FNV-1a hash of some bytes. */
function fnv1a(bytes: Uint8Array): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) h = Math.imul(h ^ bytes[i], 0x01000193);
  return h >>> 0;
}

/** A fill mapping carried by a viewport's placement: its origin and axis points mapped, the rest kept. */
function mapFill(f: FillMapping, m: Affine): FillMapping {
  return { ...f, origin: applyAffine(m, f.origin), u: applyAffine(m, f.u), v: applyAffine(m, f.v) };
}

/** An object's fill mapping in the coordinates its geometry is placed in, and the scales its hatch draws at. */
function fillPartsOf(obj: ObjectInfo, m: Affine | null, page: number): { fillMap?: FillMapping; scales: { page: number; pattern: number } } {
  const map = obj.fillMap ? (m ? mapFill(obj.fillMap, m) : obj.fillMap) : undefined;
  return { ...(map ? { fillMap: map } : {}), scales: { page, pattern: obj.patternScale ?? 1 } };
}

/** An outline as a ring of points: a path's own, an arc sampled round (64 steps, as a whole circle is drawn). */
function ringOf(g: Outline): Pt[] {
  if (g.kind === "path") return g.pts;
  return Array.from({ length: 64 }, (_, i) => arcPoint(g.c, Math.abs(g.rx), Math.abs(g.ry), g.a0 + (g.sweep * i) / 64));
}

/**
 * A named hatch's lines over its ground, clipped to the object (hatchLines.ts hatchStrokes: each family's segments inside
 * the outline and outside its holes), each family in its own colour and weight (paper units, as pens are), at the fill's
 * opacity. Nothing for a hatch resource the drawing does not have.
 */
function hatchOps(item: Item, g: Outline, ctx: Ctx, f: Frame, alpha: number): string[] {
  const hatch = item.attrs ? ctx.hatches.get(-item.attrs.fillPattern) : undefined;
  if (!hatch || !item.scales) return [];
  const k = hatch.page ? item.scales.page : item.scales.pattern;
  const families = hatchStrokes(hatch, item.fillMap, [ringOf(g), ...(item.holes ?? []).map(ringOf)], k);
  if (families.length === 0) return [];
  const ops = ["q", ...clipOps(item.clip, f)];
  if (alpha < 1) ops.push(`/${stateName(ctx, alpha, alpha)} gs`);
  ops.push("[] 0 d");
  for (const { family, segments } of families) {
    ops.push(`${rgb(ctx, family.color)} RG`, `${num(Math.max(MIN_LINE_PT, family.weight * PT_PER_MIL))} w`);
    for (const [p, q] of segments) ops.push(`${px(f, p.x)} ${py(f, p.y)} m`, `${px(f, q.x)} ${py(f, q.y)} l`);
    ops.push("S");
  }
  ops.push("Q");
  return ops;
}

/**
 * A gradient fill as a PDF shading, painted through the object's outline (less its holes): a linear one runs from its
 * map's origin to its u end, a radial one is centred on the origin and reaches u, as svg.ts draws them. Null when the
 * gradient has no stops or no length, and the flat colour is used.
 */
function gradientOps(item: Item, g: Outline, ctx: Ctx, f: Frame, alpha: number, index: number): string[] | null {
  const stops = ctx.gradients.get(index);
  const map = item.fillMap;
  if (!stops || stops.length === 0 || !map) return null;
  const o = map.origin;
  const u = map.u;
  const linear = map.shape !== 2;
  const length = Math.hypot(u.x - o.x, u.y - o.y);
  if (!(length > 0)) return null;
  const x0 = px(f, o.x);
  const y0 = py(f, o.y);
  const coords = linear ? `${x0} ${y0} ${px(f, u.x)} ${py(f, u.y)}` : `${x0} ${y0} 0 ${x0} ${y0} ${num(length * f.k)}`;
  const dict = `<< /ShadingType ${linear ? 2 : 3} /ColorSpace /DeviceRGB /Coords [${coords}] /Function ${stitched(shadeStops(stops))} /Extend [true true] >>`;
  const name = `Sh${ctx.shadings.size + 1}`;
  ctx.shadings.set(name, dict);
  const ops = ["q", ...clipOps(item.clip, f)];
  if (alpha < 1) ops.push(`/${stateName(ctx, alpha, alpha)} gs`);
  pushAll(ops, pathOps(g, f));
  pushAll(ops, (item.holes ?? []).flatMap((h) => pathOps(h, f)));
  ops.push(item.holes?.length ? "W* n" : "W n", `/${name} sh`, "Q");
  return ops;
}

/**
 * A gradient's stops in position order, each uneven midpoint a stop of its own where its half-way blend sits, as
 * svg.ts draws it. A stop's opacity is not carried (PDF shadings here have none).
 */
function shadeStops(stops: readonly GradientStop[]): { at: number; css: string }[] {
  const sorted = [...stops].sort((a, b) => a.at - b.at);
  const clampAt = (v: number): number => Math.min(1, Math.max(0, v));
  const out: { at: number; css: string }[] = [];
  sorted.forEach((st, i) => {
    out.push({ at: clampAt(st.at), css: st.color });
    const next = sorted[i + 1];
    if (!next || Math.abs(st.midpoint - 0.5) <= 0.01 || !(next.at > st.at)) return;
    const at = st.at + (next.at - st.at) * Math.min(0.999, Math.max(0.001, st.midpoint));
    out.push({ at: clampAt(at), css: blendCss(st.color, next.color) });
  });
  return out;
}

/**
 * A stitching function (type 3) over the stops on the shading's 0..1 range: one exponential segment (type 2) between each
 * pair, with stops of the ends extended so the range is covered. Stops that share a position keep the first.
 */
function stitched(stops: { at: number; css: string }[]): string {
  const kept: { at: number; css: string }[] = [];
  for (const s of stops) if (kept.length === 0 || s.at > kept[kept.length - 1].at) kept.push(s);
  let pts = kept.length >= 2 ? kept : [{ at: 0, css: kept[0].css }, { at: 1, css: kept[0].css }];
  if (pts[0].at > 0) pts = [{ at: 0, css: pts[0].css }, ...pts];
  if (pts[pts.length - 1].at < 1) pts = [...pts, { at: 1, css: pts[pts.length - 1].css }];
  const fns = pts.slice(1).map((b, i) => `<< /FunctionType 2 /Domain [0 1] /C0 [${rgbOperands(pts[i].css)}] /C1 [${rgbOperands(b.css)}] /N 1 >>`);
  const bounds = pts.slice(1, -1).map((s) => num(s.at));
  return `<< /FunctionType 3 /Domain [0 1] /Functions [${fns.join(" ")}] /Bounds [${bounds.join(" ")}] /Encode [${fns.map(() => "0 1").join(" ")}] >>`;
}

/** The colour half way between two #rrggbb colours; a colour that is not one is taken as the first (as svg.ts). */
function blendCss(a: string, b: string): string {
  if (!/^#[0-9a-f]{6}$/i.test(a) || !/^#[0-9a-f]{6}$/i.test(b)) return a;
  const x = parseInt(a.slice(1), 16);
  const y = parseInt(b.slice(1), 16);
  const ch = (k: number): number => Math.round((((x >> k) & 255) + ((y >> k) & 255)) / 2);
  return `#${((ch(16) << 16) | (ch(8) << 8) | ch(0)).toString(16).padStart(6, "0")}`;
}

/** ops.push(...items) with no limit on how many: a path has one operator a point, and a call's arguments overflow the stack past about 120,000. */
function pushAll(list: string[], items: readonly string[]): void {
  for (const item of items) list.push(item);
}

function pathOps(g: Outline, f: Frame): string[] {
  if (g.kind === "arc") return arcOps(g, f);
  if (g.curves) return curveOps(g.curves, g.closed, f);
  const ops = g.pts.map((p, i) => `${px(f, p.x)} ${py(f, p.y)} ${i === 0 ? "m" : "l"}`);
  if (g.closed) ops.push("h");
  return ops;
}

/** An outline with its bends as Béziers. */
function curveOps(curves: OutlineCurves, closed: boolean, f: Frame): string[] {
  let at = curves.from;
  const ops = [`${px(f, at.x)} ${py(f, at.y)} m`];
  for (const piece of curves.pieces) {
    if (piece.quad || piece.arc) {
      for (const [a, b, e] of pieceCubics(at, piece)) ops.push(`${px(f, a.x)} ${py(f, a.y)} ${px(f, b.x)} ${py(f, b.y)} ${px(f, e.x)} ${py(f, e.y)} c`);
    } else ops.push(`${px(f, piece.to.x)} ${py(f, piece.to.y)} l`);
    at = piece.to;
  }
  if (closed) ops.push("h");
  return ops;
}

/** The edges of an outline that are not hidden, each run of them a path of its own. */
function edgeOps(pts: readonly Pt[], hidden: readonly number[], closed: boolean, f: Frame): string[] {
  const ops: string[] = [];
  for (const run of edgeRuns(pts, hidden, closed)) {
    pushAll(ops, run.points.map((p, i) => `${px(f, p.x)} ${py(f, p.y)} ${i === 0 ? "m" : "l"}`));
    if (run.closed) ops.push("h");
  }
  return ops;
}

/** Cubic Bezier approximation of an elliptical arc, at most ARC_MAX_DEG per segment. */
function arcOps(g: ArcGeom, f: Frame): string[] {
  const { c, rx, ry } = g;
  const n = Math.max(1, Math.ceil(Math.abs(g.sweep) / ARC_MAX_DEG));
  const step = g.sweep / n; // degrees per segment, signed
  // Handle length for a segment of angle `step`: 4/3 tan(step / 4), with step in radians.
  const k = (4 / 3) * Math.tan((step * Math.PI) / 720);
  const ops: string[] = [];
  const start = arcPoint(c, rx, ry, g.a0);
  ops.push(`${px(f, start.x)} ${py(f, start.y)} m`);
  for (let i = 0; i < n; i++) {
    const a = ((g.a0 + step * i) * Math.PI) / 180;
    const b = ((g.a0 + step * (i + 1)) * Math.PI) / 180;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const cb = Math.cos(b);
    const sb = Math.sin(b);
    // The control points lie along the tangents at the two ends of the segment.
    const x1 = c.x + rx * ca - k * rx * sa;
    const y1 = c.y + ry * sa + k * ry * ca;
    const x2 = c.x + rx * cb + k * rx * sb;
    const y2 = c.y + ry * sb - k * ry * cb;
    const x3 = c.x + rx * cb;
    const y3 = c.y + ry * sb;
    ops.push(`${px(f, x1)} ${py(f, y1)} ${px(f, x2)} ${py(f, y2)} ${px(f, x3)} ${py(f, y3)} c`);
  }
  if (g.closed) ops.push("h");
  return ops;
}

/**
 * Dash pattern of a line type in points, or null for a solid line. Dash lengths are paper inches,
 * so they are not scaled by the layer. An odd-length list is repeated, as svg.ts does, so the
 * dash and gap alternation stays exact.
 */
function dashPattern(lineStyle: number, lineTypes: Map<number, LineType>): number[] | null {
  if (lineStyle >= 0) return null;
  const dashes = lineTypes.get(lineStyle)?.dashes ?? [];
  const list = dashes.length % 2 === 1 ? [...dashes, ...dashes] : dashes;
  const pattern = list.map((d) => d * PT_PER_INCH);
  if (!pattern.every((d) => Number.isFinite(d) && d >= 0) || !pattern.some((d) => d > 0)) return null;
  return pattern;
}

/** Opacity from a Vectorworks percentage, as 0..1. */
function opacity(percent: number | undefined): number {
  if (percent === undefined || !Number.isFinite(percent)) return 1;
  return Math.min(1, Math.max(0, percent / 100));
}

/** Name of the ExtGState with these stroke and fill alphas, registered for the page being drawn. */
function stateName(ctx: Ctx, stroke: number, fill: number): string {
  const key = `${num(stroke)} ${num(fill)}`;
  let index = ctx.stateIndex.get(key);
  if (index === undefined) {
    index = ctx.stateIndex.size;
    ctx.stateIndex.set(key, index);
  }
  const name = `GS${index + 1}`;
  ctx.states.set(name, `<< /Type /ExtGState /CA ${num(stroke)} /ca ${num(fill)} >>`);
  return name;
}

/** "r g b" operands in 0..1 for a document colour; cached per palette index. */
function rgb(ctx: Ctx, index: number): string {
  let value = ctx.rgbs.get(index);
  if (value === undefined) {
    value = rgbOperands(colorOf(ctx, index));
    ctx.rgbs.set(index, value);
  }
  return value;
}

/** "r g b" operands in 0..1 for a "#rrggbb" colour; black when malformed. */
function rgbOperands(css: string): string {
  const m = /^#([0-9a-f]{6})$/i.exec(css);
  if (!m) return BLACK;
  const v = parseInt(m[1], 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255].map((c) => num(c / 255)).join(" ");
}

/** writePdf's input for pdf.wasm (operation 202): the pages, images, text fonts and layers as plain data. */
export function writePdfData(pages: readonly Page[], images: readonly PdfImage[], title: string, version: PdfVersion, textFonts: TextFonts, groups: readonly OcGroup[]) {
  return {
    pages: pages.map((p) => ({ width: p.width, height: p.height, content: p.content, states: p.states, shadings: p.shadings, images: [...p.images], fonts: [...p.fonts], groups: [...p.groups] })),
    images: images.map((im) => (im.smask ? { dict: im.dict, data: im.data, smask: im.smask } : { dict: im.dict, data: im.data })),
    title,
    version,
    textFonts: { objects: textFonts.objects, roots: textFonts.roots },
    groups: groups.map((g) => ({ id: g.id, key: g.key, name: g.name })),
  };
}

/** writePdf in TypeScript: the file's objects, cross-reference table and trailer. */
export function writePdfTs(pages: Page[], images: readonly PdfImage[], title: string, version: PdfVersion, textFonts: TextFonts, groups: readonly OcGroup[]): Uint8Array {
  const enc = new TextEncoder();
  // Object numbers: 1 catalog, 2 page tree, 3 font, then page and content for each page, then each
  // image and its soft mask, then the bold, oblique and bold oblique fonts, then the extra text fonts,
  // then one optional content group (layer) each, then info.
  const kids = pages.map((_, i) => `${4 + 2 * i} 0 R`).join(" ");
  const imageIds: number[] = [];
  let nextId = 4 + 2 * pages.length;
  for (const image of images) {
    imageIds.push(nextId);
    nextId += image.smask ? 2 : 1;
  }
  const faces = ["Helvetica-Bold", "Helvetica-Oblique", "Helvetica-BoldOblique"];
  const fonts = `/F1 3 0 R ${faces.map((_, i) => `/F${i + 2} ${nextId + i} 0 R`).join(" ")}`;
  // the extra fonts' objects follow the three bold faces: object k of text.objects is number textBase + k
  const textBase = nextId + faces.length;
  const refs = (s: string): string => s.replace(/%%(\d+)%%/g, (_, k: string) => String(textBase + Number(k)));
  // the optional content groups follow the text fonts: group k is object ocgBase + k
  const ocgBase = textBase + textFonts.objects.length;
  const ocgNumber = new Map(groups.map((g, k): [string, number] => [g.id, ocgBase + k]));
  const ocgRefs = groups.map((g) => `${ocgNumber.get(g.id)} 0 R`).join(" ");
  const oc = groups.length > 0 ? ` /OCProperties << /OCGs [${ocgRefs}] /D << /Order [${ocgRefs}] /ON [${ocgRefs}] >> >>` : "";
  const objects: (string | { data: string } | { dict: string; bytes: Uint8Array })[] = [
    `<< /Type /Catalog /Pages 2 0 R${oc} >>`,
    `<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
  ];
  pages.forEach((page, i) => {
    const states = [...page.states].map(([name, dict]) => `/${name} ${dict}`).join(" ");
    const ext = states ? ` /ExtGState << ${states} >>` : "";
    const shadings = [...page.shadings].map(([name, dict]) => `/${name} ${dict}`).join(" ");
    const sh = shadings ? ` /Shading << ${shadings} >>` : "";
    const xobjects = [...page.images].map((name) => `/${name} ${imageIds[Number(name.slice(2)) - 1]} 0 R`).join(" ");
    const xo = xobjects ? ` /XObject << ${xobjects} >>` : "";
    const extra = [...page.fonts].map((name) => `/${name} ${textBase + (textFonts.roots.get(name) ?? 0)} 0 R`).join(" ");
    // the layers the page's marks name, by the keys the content uses (/L<n>)
    const layers = groups.filter((g) => page.groups.has(g.id)).map((g) => `/${g.key} ${ocgNumber.get(g.id)} 0 R`).join(" ");
    const props = layers ? ` /Properties << ${layers} >>` : "";
    // viewers cap pages at 14,400 units. From PDF 1.6 a larger page uses a whole-number user unit; before
    // it, the page is scaled down to exactly 14,400 units on its longer side, and its content with it, so
    // it looks the same but prints smaller
    const longest = Math.max(page.width, page.height);
    const unit = hasUserUnit(version) ? Math.max(1, Math.ceil(longest / MAX_PAGE_PT)) : Math.max(1, longest / MAX_PAGE_PT);
    const userUnit = unit > 1 && hasUserUnit(version) ? ` /UserUnit ${unit}` : "";
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${num(page.width / unit)} ${num(page.height / unit)}]${userUnit} ` +
        `/Resources << /Font << ${fonts}${extra ? ` ${extra}` : ""} >>${ext}${xo}${sh}${props} >> /Contents ${5 + 2 * i} 0 R >>`,
    );
    // the page's drawing is deflated: a plan of many lines is about a third of its text size (the same as the Rust writer, write.rs)
    const content = unit > 1 ? `q\n${+(1 / unit).toFixed(8)} 0 0 ${+(1 / unit).toFixed(8)} 0 0 cm\n${page.content}\nQ` : page.content;
    objects.push({ dict: "/Filter /FlateDecode", bytes: deflate(enc.encode(content)) });
  });
  images.forEach((image, i) => {
    objects.push({ dict: image.smask ? `${image.dict} /SMask ${imageIds[i] + 1} 0 R` : image.dict, bytes: image.data });
    if (image.smask) objects.push({ dict: image.smask.dict, bytes: image.smask.data });
  });
  for (const face of faces) objects.push(`<< /Type /Font /Subtype /Type1 /BaseFont /${face} /Encoding /WinAnsiEncoding >>`);
  for (const o of textFonts.objects) objects.push(typeof o === "string" ? refs(o) : o);
  for (const g of groups) objects.push(`<< /Type /OCG /Name ${infoString(g.name)} >>`);
  objects.push(`<< /Producer (Rodeo)${title ? ` /Title ${infoString(title)}` : ""} >>`);
  const infoId = objects.length;

  const chunks: Uint8Array[] = [];
  let pos = 0;
  const put = (bytes: Uint8Array): void => {
    chunks.push(bytes);
    pos += bytes.length;
  };
  const text = (s: string): void => put(enc.encode(s));

  text(`%PDF-${version}\n%`);
  put(new Uint8Array([0xe2, 0xe3, 0xcf, 0xd3])); // binary marker: keeps transfer tools from treating the file as text
  text("\n");
  const offsets: number[] = [];
  objects.forEach((obj, i) => {
    offsets.push(pos);
    if (typeof obj === "string") {
      text(`${i + 1} 0 obj\n${obj}\nendobj\n`);
    } else if ("bytes" in obj) {
      text(`${i + 1} 0 obj\n<< ${obj.dict} /Length ${obj.bytes.length} >>\nstream\n`);
      put(obj.bytes);
      text("\nendstream\nendobj\n");
    } else {
      const data = enc.encode(obj.data);
      text(`${i + 1} 0 obj\n<< /Length ${data.length} >>\nstream\n`);
      put(data);
      text("\nendstream\nendobj\n");
    }
  });

  const xref = pos;
  const table = ["xref", `0 ${objects.length + 1}`, "0000000000 65535 f "];
  for (const off of offsets) table.push(`${String(off).padStart(10, "0")} 00000 n `);
  table.push(
    "trailer",
    `<< /Size ${objects.length + 1} /Root 1 0 R /Info ${infoId} 0 R >>`,
    "startxref",
    String(xref),
    "%%EOF",
    "",
  );
  text(table.join("\n"));

  const out = new Uint8Array(pos);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}

function isFiniteBox(b: BBox): boolean {
  return [b.x0, b.y0, b.x1, b.y1].every((v) => Number.isFinite(v));
}

/** Millimetres to points. */
function mm(v: number): number {
  return v * PT_PER_MM;
}

/** Number for PDF syntax: up to 3 decimals, trailing zeros stripped. */
function num(v: number): string {
  if (!Number.isFinite(v)) return "0";
  let s = v.toFixed(3);
  if (s.includes(".")) s = s.replace(/0+$/, "").replace(/\.$/, "");
  return s === "-0" ? "0" : s;
}

function px(f: Frame, x: number): string {
  return num(x * f.k + f.ox);
}

function py(f: Frame, y: number): string {
  return num(y * f.k + f.oy);
}

// ---- the drawing's pure step as plain data (pdf.wasm's operations 210 and 211 take it) ------------------------

/**
 * drawPdf's gathering, as the pure step takes it: the data and the specs it reads from the document, and the flags a
 * drawPdf of this version gives. Nothing here is drawn.
 */
export function gatherDrawing(doc: VwxDocument, opts: PdfOptions = {}): { data: DrawData; specs: PageSpec[]; options: DrawOptions } {
  const version = opts.version ?? PDF_DEFAULT;
  const classes = new Map(doc.classes().map((c): [number, ClassInfo] => [c.index, c]));
  const specs = gatherPages(doc, opts, classes, opts.includeHiddenClasses === true, opts.layerIds !== undefined);
  return { data: gatherDrawData(doc, specs), specs, options: { shadows: true, shadingsOk: true, optionalContent: hasOptionalContent(version) } };
}

/**
 * drawPagesTs's input as plain data, for pdf.wasm's operation 210: the same values, with the two things drawPagesTs
 * tells apart by identity numbered: each picture's bytes (`ref`, the same number for the same Uint8Array) and each drop
 * shadow object (`ref`, the same number for the same object).
 */
export function drawPagesInput(data: DrawData, specs: readonly PageSpec[], paper: PaperMm | undefined, options: DrawOptions, han: "JP" | "CN"): Record<string, unknown> {
  const refs = new Map<object, number>();
  const refOf = (o: object): number => {
    let r = refs.get(o);
    if (r === undefined) {
      r = refs.size + 1;
      refs.set(o, r);
    }
    return r;
  };
  const plainGeom = (g: Geom): unknown => (g.kind === "image" ? { kind: "image", box: g.box, bytes: g.bytes, ref: refOf(g.bytes) } : g);
  // an absent field (undefined or null) is left out: the module reads both alike, and an item has up to 14 keys, most
  // of them empty, which cost the copy into WebAssembly more than the drawing does
  const plainItem = (it: Item): Record<string, unknown> => {
    const o: Record<string, unknown> = { geom: plainGeom(it.geom), grayed: it.grayed, layer: it.layer, hole: it.hole ?? false };
    if (it.attrs) o.attrs = it.attrs;
    if (it.clip) o.clip = it.clip;
    if (it.style) o.style = it.style;
    if (it.markers) o.markers = it.markers;
    if (it.shadow) o.shadow = { ref: refOf(it.shadow), ...it.shadow };
    if (it.holes) o.holes = it.holes.map(plainGeom);
    if (it.textFill) o.textFill = it.textFill;
    if (it.fillMap) o.fillMap = it.fillMap;
    if (it.scales) o.scales = it.scales;
    return o;
  };
  return {
    data: {
      colors: data.colors,
      fonts: data.fonts,
      lineTypes: data.lineTypes,
      hatchGrounds: data.hatchGrounds,
      hatches: data.hatches,
      gradients: data.gradients,
      groups: data.groups,
    },
    specs: specs.map((s) =>
      s.kind === "layer"
        ? { kind: "layer", layer: { kind: s.layer.kind, scale: s.layer.scale, page: s.layer.page ?? null }, items: s.items.map(plainItem), box: s.box ?? null }
        : { kind: "view", box: s.box, scale: s.scale, items: s.items.map(plainItem) },
    ),
    paper: paper ?? null,
    options: { shadows: options.shadows, shadingsOk: options.shadingsOk, optionalContent: options.optionalContent },
    han,
  };
}

/**
 * drawPagesTs's result as pdf.wasm's operation 210 gives it: the pages (their sets as arrays, their maps as Maps), the
 * images, the pictures left out (what each is), the layers used, the unwritten count, wantsCn and the text fonts.
 */
export function drawPagesOutput(data: DrawData, specs: readonly PageSpec[], paper: PaperMm | undefined, options: DrawOptions, han: "JP" | "CN"): Record<string, unknown> {
  const { ctx, pages } = drawPagesTs(data, specs, paper, options, han);
  const fonts = ctx.text.finish();
  return {
    pages: pages.map((p) => ({
      width: p.width,
      height: p.height,
      content: p.content,
      states: p.states,
      shadings: p.shadings,
      images: [...p.images],
      fonts: [...p.fonts],
      groups: [...p.groups],
    })),
    images: ctx.images,
    leftOut: [...ctx.picturesLeftOut.values()],
    usedGroups: [...ctx.usedGroups],
    unwritten: ctx.text.unwritten,
    wantsCn: ctx.text.wantsCn,
    textFonts: { objects: fonts.objects, roots: fonts.roots },
  };
}
