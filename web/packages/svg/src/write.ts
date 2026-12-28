// SVG export of design layers. Document coordinates are y-up and SVG is y-down,
// so every y is negated. Geometry stays in world millimetres, whatever the document's units.
//
// The writer works in two steps. gatherSvg reads the document (its layers, objects, viewports, colours, fonts,
// hatches and gradients) into plain data (SvgGather), and svgFromGather writes the file from that data alone. The
// Rust module (rust/src/write.rs) does the second step too, so the module and this file give the same text.

import { drawsPenTs, fillPatternBitsTs, mixByBits } from "@rodeo.build/vwx/attrs";
import { turnedCorners } from "@rodeo.build/vwx/placedPdf";
import { cropFrames, graphicsOf, hasViewportGraphics, withGraphic } from "@rodeo.build/vwx/viewportGraphics";
import { childrenByParent, holesOf, isHoleOf } from "@rodeo.build/vwx/holes";
import { bridgeEdges, type OutlineCurves, outlineCurves, textBaselines } from "@rodeo.build/vwx/geometry";
import { arcPoint, findLayer, shownBounds, unionBounds } from "@rodeo.build/vwx/bounds";
import { markerPaths } from "@rodeo.build/vwx/markers";
import { placedPlanLines } from "@rodeo.build/vwx/planLines";
import { applyAffine, composeAffine } from "@rodeo.build/vwx/encode";
import { mapShape, withContainers } from "@rodeo.build/vwx/model";
import { shadowOffset } from "@rodeo.build/vwx/shadow";
import { cloudsAsPictures } from "@rodeo.build/vwx/cloudPicture";
import { textFillCorners, textIsFilled } from "@rodeo.build/vwx/vwxTextFill";
import { joinParts } from "@rodeo.build/codecs";
import { hatchStrokes } from "@rodeo.build/vwx/hatchLines";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import type { Affine, Attributes, BBox, ClassInfo, Clip, DropShadow, FillMapping, GradientStop, HatchFill, LineMarkers, LineType, ObjectInfo, PictureImage, Pt, Shape, StyleOverride, VwxDocument } from "@rodeo.build/vwx/types";

/** The design layers not hidden, or every design layer when none is shown: what a format draws by default. */
export function designShown(doc: VwxDocument): string[] {
  const design = doc.layers().filter((l) => l.kind === "design");
  const shown = design.filter((l) => l.visibility !== "hidden");
  return (shown.length ? shown : design).map((l) => l.id);
}

const DEFAULT_STROKE = "#1d1d1f";
const GRAYED_OPACITY = "0.3";
/** the thinnest line, paper millimetres: 0.1 pt, as Export PDF draws one */
const MIN_LINE_MM = 0.0353;
/** paper millimetres in a mil (a line weight is in mils, thousandths of an inch) */
const MM_PER_MIL = 0.0254;
const FONT_FAMILY = "Arial, Helvetica, sans-serif";
const ARC_SAMPLES = 64;
const PAPER_INCH_MM = 25.4;

/**
 * One object as the writer draws it: its shape already in the page's coordinates (a viewport's objects are mapped by
 * the viewport), and every document value its look reads, resolved. `scale` is the paper scale it is drawn at: the
 * layer's, or a viewport's paper scale.
 */
export interface SvgEntry {
  /** the object's class index, and the class's name (the object's own when it has no class) */
  classIndex: number;
  className: string;
  /** whether its class is grayed */
  classGrayed: boolean;
  /** the object's shape, in the page's coordinates */
  shape: Shape;
  /** paper millimetres in a drawing millimetre (1 / the layer's scale for a sheet's own objects) */
  scale: number;
  /** the line type index as the object or its style sets it (negative selects a dash style) */
  lineStyle: number | undefined;
  /** the object's attributes; null when it has none */
  attrs: Attributes | null;
  wireframe: boolean;
  /** the viewport's (or section's cache's) style for the object, if any */
  style: StyleOverride | undefined;
  /** a hole of a polyline: its fill is not painted */
  hole: boolean;
  /** the object has a parent (a group or symbol): text is filled only there */
  nested: boolean;
  /** the placed points of each hole of the object that is a polyline-like shape */
  holes: Pt[][];
  /** the object's fill mapping (a gradient's layout) and the same mapping as the hatch lines take it, in the page */
  fillMap: FillMapping | undefined;
  hatchMap: FillMapping | undefined;
  patternScale: number | undefined;
  markers: LineMarkers | undefined;
  /** the crop the object is drawn in (a viewport's box and outline), if any */
  clip: Clip | undefined;
  /** the object's drop shadow: its index in SvgGather.shadows (one index per shadow object, so two objects share one only when they share the shadow) */
  shadow: number | undefined;
  /** a viewport's object grayed by the viewport, the host or the layer it is on */
  fade: boolean;
  /** a sheet's own object (its gradients are written in the defs); a viewport's are flat */
  own: boolean;
}

/** One layer's objects in the order the writer draws them: the layer's own, then those of its viewports. */
export interface SvgLayer {
  name: string;
  title: string;
  entries: SvgEntry[];
  /** the layer's meshes as Top/Plan draws them (planLinesSvg): their lines and pens, drawn by the writer */
  meshes?: SvgMesh[];
}

/** A mesh's plan lines (its lines placed on the layer, four numbers a line) and pen, drawn in its class group. */
export interface SvgMesh {
  classIndex: number;
  className: string;
  classGrayed: boolean;
  lines: Float64Array;
  pen: Pen;
  clip?: Clip;
  scale: number;
}

/** The document's data the writer reads, as plain values. */
export interface SvgGather {
  layers: SvgLayer[];
  /** the drop shadows the entries cast, each object once (an entry's shadow is its index here) */
  shadows: DropShadow[];
  /** the colour of every palette index the writer reads (a colour the table does not have is #000000) */
  colors: { index: number; css: string }[];
  lineTypes: { style: number; dashes: number[] }[];
  fonts: string[];
  hatches: { index: number; hatch: HatchFill }[];
  stops: { index: number; stops: GradientStop[] }[];
  /** each picture fill an entry paints with: its average colour and its image */
  pictures?: { index: number; colour: string | null; image: PictureImage | null }[];
}

/**
 * Reads what the writer draws from the document: each layer's objects with their looks resolved, the colours,
 * fonts, hatches and gradients they use. Objects that draw nothing are left out here only when the document hides
 * them (the writer skips the rest itself, as the look decides).
 */
export function gatherSvg(doc: VwxDocument, layerIds: string[]): SvgGather {
  const layers = doc.layers();
  const classes = new Map(doc.classes().map((c): [number, ClassInfo] => [c.index, c]));
  const colourIndexes = new Set<number>();
  const shadows: DropShadow[] = [];
  const shadowIndex = new Map<DropShadow, number>();
  const shadowRef = (s: DropShadow | undefined): number | undefined => {
    if (!s) return undefined;
    let i = shadowIndex.get(s);
    if (i === undefined) {
      i = shadows.length;
      shadows.push(s);
      shadowIndex.set(s, i);
    }
    return i;
  };
  const hatches = doc.resources().flatMap((r): { index: number; hatch: HatchFill }[] => (r.hatch ? [{ index: r.index, hatch: r.hatch }] : []));
  const stops = doc.resources().flatMap((r): { index: number; stops: GradientStop[] }[] =>
    r.kind === "gradient" && r.gradient && r.gradient.length > 0 ? [{ index: r.index, stops: r.gradient }] : [],
  );
  for (const h of hatches) {
    colourIndexes.add(h.hatch.background);
    for (const line of h.hatch.lines) colourIndexes.add(line.color);
  }
  const out: SvgLayer[] = [];

  for (const layerId of layerIds) {
    const layer = findLayer(layers, layerId);
    const entries: SvgEntry[] = [];
    const add = (e: SvgEntry): void => {
      entries.push(e);
      if (e.attrs) {
        colourIndexes.add(e.attrs.penFore);
        colourIndexes.add(e.attrs.fillBack);
        colourIndexes.add(e.attrs.fillFore);
      }
      if (e.shadow !== undefined) colourIndexes.add(shadows[e.shadow].color);
    };
    // sections and details draw from their caches, which their data visualisations can restyle
    const styles = layer.kind === "sheet" ? doc.viewportStyles(layer.id) : null;
    const ownObjects = doc.objects(layer.id);
    const ownKids = childrenByParent(ownObjects);
    const meshes: SvgMesh[] = [];
    for (const obj of ownObjects) {
      const shape = obj.shape;
      if (!shape && !obj.planLines) continue;
      const style = styles?.get(obj.id);
      const lineStyle = style?.lineStyle ?? obj.attrs?.lineStyle;
      const cls = classes.get(obj.classIndex);
      if (withContainers(cls?.visibility ?? "visible", obj, (i) => classes.get(i)?.visibility) === "hidden") continue;
      if (!shape) {
        // a mesh, as Top/Plan shows it: its plan lines in its pen (drawn by the writer, planLinesSvg)
        const pen = meshPen(doc, obj, style, layer.scale);
        const lines = placedPlanLines(obj);
        if (pen && lines) meshes.push({ classIndex: obj.classIndex, className: cls?.name ?? obj.className, classGrayed: cls?.visibility === "grayed", lines, pen, clip: obj.clip, scale: layer.scale });
        continue;
      }
      const hole = obj.parentId !== null && isHoleOf(obj, doc.object(obj.parentId));
      add({
        classIndex: obj.classIndex,
        className: cls?.name ?? obj.className,
        classGrayed: cls?.visibility === "grayed",
        shape,
        scale: layer.scale,
        lineStyle,
        attrs: obj.attrs,
        wireframe: !!obj.wireframe,
        style,
        hole,
        nested: obj.parentId !== null,
        holes: placedHoles(holesOf(obj, ownKids.get(obj.id)), (s) => s),
        fillMap: obj.fillMap,
        hatchMap: obj.fillMap,
        patternScale: obj.patternScale,
        markers: obj.markers,
        clip: obj.clip,
        shadow: shadowRef(obj.shadow),
        fade: false,
        own: true,
      });
    }
    // plan viewports draw the design layers they list, and design-layer viewports the layers they
    // show, with their own class visibility
    for (const vp of doc.viewports(layer.id)) {
      // a class override sets the colours, weight and opacity the viewport draws its class with
      const graphics = graphicsOf(doc, vp.id);
      const host = vp.uncropped ? doc.object(vp.id) : null;
      const hostVisibility = host ? withContainers(classes.get(host.classIndex)?.visibility ?? "visible", host, (i) => classes.get(i)?.visibility) : "visible";
      if (hostVisibility === "hidden") continue;
      // a plan viewport's shapes land on the sheet, so dashes and markers are paper sized
      const paper = vp.uncropped ? layer.scale : 1;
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
          // a data visualisation can change the pen
          const style = vp.styles?.get(obj.id);
          const lineStyle = style?.lineStyle ?? obj.attrs?.lineStyle;
          if (!obj.shape) continue;
          const cls = classes.get(obj.classIndex);
          const own = vpClasses.get(obj.classIndex) ?? cls?.visibility ?? "visible";
          const visibility = withContainers(own, obj, (i) => vpClasses.get(i) ?? classes.get(i)?.visibility);
          if (visibility === "hidden") continue;
          const place = (s: Shape): Shape => mapShape(s, m);
          const hole = obj.parentId !== null && isHoleOf(obj, doc.object(obj.parentId));
          add({
            classIndex: obj.classIndex,
            className: cls?.name ?? obj.className,
            classGrayed: cls?.visibility === "grayed",
            shape: place(obj.shape),
            scale: paper,
            lineStyle,
            attrs: obj.attrs,
            wireframe: !!obj.wireframe,
            style,
            hole,
            nested: obj.parentId !== null,
            holes: placedHoles(holesOf(obj, kids.get(obj.id)), place),
            fillMap: obj.fillMap,
            hatchMap: obj.fillMap ? mapFill(obj.fillMap, m) : undefined,
            patternScale: obj.patternScale,
            markers: obj.markers,
            clip: crop,
            shadow: shadowRef(obj.shadow),
            fade: visibility === "grayed" || shown.visibility === "grayed" || hostVisibility === "grayed",
            own: false,
          });
        }
      }
    }
    // the crops that are visible draw last, over what their viewports show
    for (const obj of layer.kind === "sheet" ? cropFrames(doc, layer.id) : []) {
      const cls = classes.get(obj.classIndex);
      if (!obj.shape || cls?.visibility === "hidden") continue;
      add({
        classIndex: obj.classIndex,
        className: cls?.name ?? obj.className,
        classGrayed: cls?.visibility === "grayed",
        shape: obj.shape,
        scale: layer.scale,
        lineStyle: obj.attrs?.lineStyle,
        attrs: obj.attrs,
        wireframe: false,
        style: undefined,
        hole: false,
        nested: false,
        holes: [],
        fillMap: undefined,
        hatchMap: undefined,
        patternScale: undefined,
        markers: undefined,
        clip: undefined,
        shadow: undefined,
        fade: false,
        own: true,
      });
    }
    out.push(meshes.length ? { name: layer.name, title: layer.title, entries, meshes } : { name: layer.name, title: layer.title, entries });
  }

  const colors = [...colourIndexes].map((index) => ({ index, css: doc.color(index) }));
  const lineTypes = doc.lineTypes().map((t: LineType) => ({ style: t.style, dashes: [...t.dashes] }));
  // a picture fill: a negative fill pattern that names no hatch and has a picture record (pictureFill)
  const hatched = new Set(hatches.map((h) => h.index));
  const pictures: NonNullable<SvgGather["pictures"]> = [];
  const seenPictures = new Set<number>();
  for (const l of out) {
    for (const e of l.entries) {
      const fp = e.wireframe || !e.attrs ? 0 : (e.style?.fillPattern ?? e.attrs.fillPattern);
      if (fp >= 0 || hatched.has(-fp) || seenPictures.has(-fp)) continue;
      seenPictures.add(-fp);
      const colour = doc.pictureFill(-fp);
      const image = doc.pictureImage(-fp);
      if (colour !== null || image !== null) pictures.push({ index: -fp, colour, image });
    }
  }
  const g: SvgGather = { layers: out, shadows, colors, lineTypes, fonts: [...doc.fonts()], hatches, stops };
  if (pictures.length) g.pictures = pictures;
  return g;
}

/** The placed points of each hole that is a polyline-like shape (an arc is not a hole's fill). */
function placedHoles(holes: readonly ObjectInfo[], place: (s: Shape) => Shape): Pt[][] {
  return holes.flatMap((h) => (h.shape && "points" in h.shape ? [(place(h.shape) as Shape & { points: Pt[] }).points] : []));
}

/** Standalone SVG document of the given layers, in the order given. */
export function exportSvg(doc: VwxDocument, layerIds: string[]): string {
  return exportSvgParts(doc, layerIds).join("");
}

/**
 * The fewest objects a drawing has for svg.wasm (op 40, the flat wire) to write it. Measured in svgExportRoute.check.ts
 * (2026-12-18, solo, fresh processes, ROUTE_FIRSTS=9; the module's first call after warmHere, as the editor has it, and
 * warm): from 7 objects the module wins both (a 7-object drawing 0.30 against 1.17 ms first, 0.23 against 1.04 warm; 43
 * objects 0.60 to 0.72 against 0.68 to 0.87 first, 0.42 to 0.45 against 0.56 to 0.91 warm), and every public sample
 * above it wins (1,242 to 4,924 objects). 0 and 1 objects lose (0.10 to 0.11 against 0.06 to 0.07 ms first), so the gate is 7.
 */
export const MODULE_SVG_MIN_ENTRIES = 7;

/** The objects a gathered drawing draws, every layer's. */
export function svgEntries(g: SvgGather): number {
  let n = 0;
  for (const l of g.layers) n += l.entries.length;
  return n;
}

/**
 * The objects lookOf draws a hatch's lines in: filled (not a wireframe solid, not a hole, opaque at all) with a fill that
 * names a hatch the drawing has. The writer's own reading of an object's fill, counted once over the gathered objects.
 */
export function svgHatched(g: SvgGather): number {
  const have = new Set(g.hatches.map((h) => h.index));
  let n = 0;
  for (const l of g.layers) {
    for (const e of l.entries) {
      const a = e.attrs;
      if (!a || e.wireframe || e.hole || a.fillOpacity <= 0) continue;
      const fill = e.style?.fillPattern ?? a.fillPattern;
      if (fill < 0 && have.has(-fill)) n++;
    }
  }
  return n;
}

/** The route's gate: whether svg.wasm writes this gathered drawing (see MODULE_SVG_MIN_ENTRIES). */
export function moduleWritesSvg(g: SvgGather): boolean {
  // a placed PDF's page may be turned in its box, which only the writer here draws
  if (g.layers.some((l) => l.entries.some((e) => e.shape.page))) return false;
  return svgEntries(g) >= MODULE_SVG_MIN_ENTRIES;
}

/** A mesh's pen as lookOf gives an object's: its line weight on paper times `scale`, never thinner than a hairline. */
function meshPen(doc: VwxDocument, obj: ObjectInfo, style: StyleOverride | undefined, scale: number): Pen | null {
  const a = obj.attrs;
  if (!drawsPenTs(a)) return null;
  const ink = xmlEscape(style?.pen ?? (a ? doc.color(a.penFore) : DEFAULT_STROKE));
  return { color: ink, width: Math.max(a ? a.lineWeight * MM_PER_MIL : 0, MIN_LINE_MM) * scale, opacity: a ? Math.min(1, Math.max(0, a.penOpacity / 100)) : 1 };
}

/**
 * The SVG document in pieces, which join to the text exportSvg gives; a big drawing's file is written from these. A
 * drawing whose module holds it ready is written there whole (exportSvgHeld). Else a drawing moduleWritesSvg takes is
 * written by svg.wasm when the program has handed the slot the module (the same text; a case the module hands back,
 * such as a lone surrogate, is written here).
 */
export function exportSvgParts(drawing: VwxDocument, layerIds: string[]): string[] {
  const doc = cloudsAsPictures(drawing);
  const held = exportSvgHeld(doc, layerIds);
  if (held) return held;
  const g = gatherSvg(doc, layerIds);
  if (wasm.inUse() && moduleWritesSvg(g)) {
    const out = wasm.call(40, flatGather(g));
    if (out !== NO_WASM) return out as string[];
  }
  return svgFromGather(g);
}

/**
 * The flat wire for op 40 (svg_write.rs's flat_entries reads it): each layer's objects as typed rows, the shapes' points
 * as one Float64Array, the class and text strings as a string table. An object a row can't say exactly (a style, clip,
 * holes, fill mapping, markers, a shape kind or key outside the flat kinds (IGNORED_KEYS aside), an attribute or flag of
 * the wrong type) goes whole in `rest`, as Entry::from_value reads it, so the module's Entry is the TypeScript's for
 * every object. Row slots are read by flat_entry in svg_write.rs; keep the two in step.
 */
export const FLAT_W = 40;
const FLAT_KINDS = ["line", "rect", "polygon", "polyline", "locus", "arc", "text"] as const;
const FL_GRAYED = 1;
const FL_WIREFRAME = 2;
const FL_HOLE = 4;
const FL_NESTED = 8;
const FL_FADE = 16;
const FL_OWN = 32;
const FL_LINE_STYLE = 64;
const FL_SHADOW = 128;
const FL_PATTERN_SCALE = 256;
/** the object has a crop: its clip's offset is in row slot 38 of the layer's clips */
const FL_CLIP = 512;
const FL_BBOX = 1024;
const FL_CLOSED = 2048;
const FL_REST = 4096;
const TXF_STYLE = 1;
const TXF_BOLD = 2;
const TXF_BOLD_ON = 4;
const TXF_ITALIC = 8;
const TXF_ITALIC_ON = 16;
const TXF_UNDERLINE = 32;
const TXF_UNDERLINE_ON = 64;
/** the text has a font index (row slot 34); without it the fixed family is drawn */
const TXF_FONT = 128;
const BASE_KEYS = ["kind", "points", "closed", "bbox"];
const ARC_KEYS = ["center", "rx", "ry", "startAngle", "sweepAngle"];
const TEXT_KEYS = ["text", "anchor", "textSize", "textAngle", "hAlign", "vAlign", "fontIndex", "textStyle", "bold", "italic", "underline"];
/**
 * Shape keys the flat wire leaves out: the vertices of a polyline whose are all corners (its points are its outline; one
 * with a bend goes the generic way, vertices and all), a rounded rectangle's roundRect (its points are the rounded outline), a text's lines (the writer lays text out from its text and anchor). An object
 * carrying them is flat all the same, and the writer draws it as it draws the rest (checked on the drawings of
 * svgExportRoute.check.ts). Measured on made-up drawings: without them 43% of the objects went to the generic wire.
 */
const IGNORED_KEYS = ["vertices", "roundRect", "lines"];

const isNum = (v: unknown): v is number => typeof v === "number";
const isBool = (v: unknown): v is boolean => typeof v === "boolean";
const absent = (v: unknown): boolean => v === undefined || v === null;
/**
 * Whether `p` is a point the writer reads: an object whose x and y are numbers. The writer reads no other key of a point,
 * so a point with more keys is drawn the same, and the flat gather need not count a point's keys (a for-in per point).
 */
const isPt = (p: unknown): boolean => {
  if (typeof p !== "object" || p === null) return false;
  const q = p as { x?: unknown; y?: unknown };
  return isNum(q.x) && isNum(q.y);
};

type Pt2 = { x: number; y: number };
const BASE_SHAPE_KEYS: readonly string[] = BASE_KEYS;
const ARC_SHAPE_KEYS: readonly string[] = [...BASE_KEYS, ...ARC_KEYS];
const TEXT_SHAPE_KEYS: readonly string[] = [...BASE_KEYS, ...TEXT_KEYS];

/**
 * The flat kind code of an object's shape (its index in FLAT_KINDS), or -1 when the shape needs the generic wire: a kind
 * outside the flat kinds, a key the writer doesn't have (IGNORED_KEYS aside), or a field of the wrong type. The checks
 * read the shape without making its copy (flatLayer reads the fields it writes).
 */
function flatCode(s: unknown): number {
  if (typeof s !== "object" || s === null) return -1;
  const o = s as Record<string, unknown>;
  const code = FLAT_KINDS.indexOf(o.kind as (typeof FLAT_KINDS)[number]);
  if (code < 0 || !Array.isArray(o.points) || !o.points.every(isPt)) return -1;
  if (!(o.closed === undefined || isBool(o.closed))) return -1;
  const allowed = code === 5 ? ARC_SHAPE_KEYS : code === 6 ? TEXT_SHAPE_KEYS : BASE_SHAPE_KEYS;
  for (const k in o) {
    if (!Object.prototype.hasOwnProperty.call(o, k)) continue;
    if (!allowed.includes(k) && !IGNORED_KEYS.includes(k)) return -1;
  }
  if (Array.isArray(o.vertices) && o.vertices.some((v) => (v as { kind?: unknown } | null)?.kind !== "corner")) return -1;
  if (!absent(o.bbox)) {
    const b = o.bbox as Record<string, unknown>;
    if (typeof b !== "object" || !isNum(b.x0) || !isNum(b.y0) || !isNum(b.x1) || !isNum(b.y1)) return -1;
  }
  if (code === 5) {
    if (!isPt(o.center) || !isNum(o.rx) || !isNum(o.ry) || !isNum(o.startAngle) || !isNum(o.sweepAngle)) return -1;
  } else if (code === 6) {
    if (typeof o.text !== "string" || !isPt(o.anchor)) return -1;
    if (!isNum(o.textSize) || !isNum(o.textAngle) || !isNum(o.hAlign) || !isNum(o.vAlign)) return -1;
    // a text with no font index is drawn in the fixed family (familyOf): the flat row says so with TXF_FONT
    if (!(absent(o.fontIndex) || isNum(o.fontIndex))) return -1;
    if (!(absent(o.textStyle) || isNum(o.textStyle))) return -1;
    if (!(absent(o.bold) || isBool(o.bold)) || !(absent(o.italic) || isBool(o.italic)) || !(absent(o.underline) || isBool(o.underline))) return -1;
  }
  return code;
}

/** A text's optional flag as the row reads it: undefined when absent, else the boolean. */
function optBool(v: unknown): boolean | undefined {
  return absent(v) ? undefined : (v as boolean);
}

/** One layer's objects as the flat wire has them (see flatGather). Plain loops and no per-object copies: the flat gather is the module's whole crossing cost. */
export function flatLayer(l: SvgLayer): { name: string; title: string; rows: Float64Array; pts: Float64Array; clips: Float64Array; strs: string[]; rest: unknown[]; meshes: SvgMesh[] } {
  const entries = l.entries;
  const rows = new Float64Array(entries.length * FLAT_W);
  const pts: number[] = [];
  // each distinct crop once (by its object): x0 y0 x1 y1, then its outline's point count (-1 when it has none) and the points
  const clips: number[] = [];
  const clipAt = new Map<object, number>();
  const strs: string[] = [];
  const strIndex = new Map<string, number>();
  const intern = (s: string): number => {
    let i = strIndex.get(s);
    if (i === undefined) {
      i = strs.length;
      strs.push(s);
      strIndex.set(s, i);
    }
    return i;
  };
  const rest: unknown[] = [];
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i]!;
    const o = i * FLAT_W;
    const code = flatCode(e.shape);
    const a = e.attrs as unknown as Record<string, unknown> | null;
    const flat =
      code >= 0 &&
      isNum(e.classIndex) && isNum(e.scale) && typeof e.className === "string" &&
      isBool(e.classGrayed) && isBool(e.wireframe) && isBool(e.hole) && isBool(e.nested) && isBool(e.fade) && isBool(e.own) &&
      absent(e.style) && (absent(e.clip) || isFlatClip(e.clip)) && absent(e.fillMap) && absent(e.hatchMap) && absent(e.markers) &&
      (absent(e.holes) || (Array.isArray(e.holes) && e.holes.length === 0)) &&
      (absent(e.lineStyle) || isNum(e.lineStyle)) && (absent(e.shadow) || isNum(e.shadow)) && (absent(e.patternScale) || isNum(e.patternScale)) &&
      typeof a === "object" && a !== null &&
      isNum(a.lineStyle) && isNum(a.lineWeight) && isNum(a.penFore) && isNum(a.fillBack) && isNum(a.fillFore) && isNum(a.fillPattern) && isNum(a.fillOpacity) && isNum(a.penOpacity);
    if (!flat) {
      rows[o + 1] = FL_REST;
      rest.push([i, e]);
      continue;
    }
    const s = e.shape as unknown as Record<string, unknown>;
    const pl = s.points as Pt2[];
    const hasBox = !absent(s.bbox);
    let flags = 0;
    if (e.classGrayed) flags |= FL_GRAYED;
    if (e.wireframe) flags |= FL_WIREFRAME;
    if (e.hole) flags |= FL_HOLE;
    if (e.nested) flags |= FL_NESTED;
    if (e.fade) flags |= FL_FADE;
    if (e.own) flags |= FL_OWN;
    if (!absent(e.lineStyle)) flags |= FL_LINE_STYLE;
    if (!absent(e.shadow)) flags |= FL_SHADOW;
    if (!absent(e.patternScale)) flags |= FL_PATTERN_SCALE;
    if (hasBox) flags |= FL_BBOX;
    if (s.closed === true) flags |= FL_CLOSED;
    if (!absent(e.clip)) {
      const c = e.clip as unknown as { x0: number; y0: number; x1: number; y1: number; outline?: readonly Pt2[] | null };
      let at = clipAt.get(c);
      if (at === undefined) {
        at = clips.length;
        clipAt.set(c, at);
        clips.push(c.x0, c.y0, c.x1, c.y1, absent(c.outline) ? -1 : c.outline!.length);
        if (!absent(c.outline)) for (const p of c.outline!) clips.push(p.x, p.y);
      }
      flags |= FL_CLIP;
      rows[o + 38] = at;
    }
    rows[o] = e.classIndex;
    rows[o + 1] = flags;
    rows[o + 2] = e.scale;
    rows[o + 3] = (e.lineStyle as number | undefined) ?? 0;
    rows[o + 4] = (e.shadow as number | undefined) ?? 0;
    rows[o + 5] = (e.patternScale as number | undefined) ?? 0;
    rows[o + 6] = a.lineStyle as number;
    rows[o + 7] = a.lineWeight as number;
    rows[o + 8] = a.penFore as number;
    rows[o + 9] = a.fillBack as number;
    rows[o + 10] = a.fillFore as number;
    rows[o + 11] = a.fillPattern as number;
    rows[o + 12] = a.fillOpacity as number;
    rows[o + 13] = a.penOpacity as number;
    rows[o + 14] = code;
    rows[o + 15] = pts.length / 2;
    rows[o + 16] = pl.length;
    for (let k = 0; k < pl.length; k++) pts.push(pl[k]!.x, pl[k]!.y);
    if (hasBox) {
      const b = s.bbox as { x0: number; y0: number; x1: number; y1: number };
      rows[o + 17] = b.x0;
      rows[o + 18] = b.y0;
      rows[o + 19] = b.x1;
      rows[o + 20] = b.y1;
    }
    rows[o + 21] = intern(e.className);
    if (code === 5) {
      const c = s.center as Pt2;
      rows[o + 22] = c.x;
      rows[o + 23] = c.y;
      rows[o + 24] = s.rx as number;
      rows[o + 25] = s.ry as number;
      rows[o + 26] = s.startAngle as number;
      rows[o + 27] = s.sweepAngle as number;
    } else if (code === 6) {
      const at = s.anchor as Pt2;
      rows[o + 28] = at.x;
      rows[o + 29] = at.y;
      rows[o + 30] = s.textSize as number;
      rows[o + 31] = s.textAngle as number;
      rows[o + 32] = s.hAlign as number;
      rows[o + 33] = s.vAlign as number;
      rows[o + 34] = (s.fontIndex as number | undefined) ?? 0;
      const style = absent(s.textStyle) ? undefined : (s.textStyle as number);
      const bold = optBool(s.bold);
      const italic = optBool(s.italic);
      const underline = optBool(s.underline);
      rows[o + 35] = style ?? 0;
      rows[o + 36] = intern(s.text as string);
      let tf = 0;
      if (!absent(s.fontIndex)) tf |= TXF_FONT;
      if (style !== undefined) tf |= TXF_STYLE;
      if (bold !== undefined) tf |= TXF_BOLD;
      if (bold) tf |= TXF_BOLD_ON;
      if (italic !== undefined) tf |= TXF_ITALIC;
      if (italic) tf |= TXF_ITALIC_ON;
      if (underline !== undefined) tf |= TXF_UNDERLINE;
      if (underline) tf |= TXF_UNDERLINE_ON;
      rows[o + 37] = tf;
    }
  }
  return { name: l.name, title: l.title, rows, pts: Float64Array.from(pts), clips: Float64Array.from(clips), strs, rest, meshes: l.meshes ?? [] };
}

/** A crop the flat row can carry: its four numbers, and an outline (when it has one) of points. */
function isFlatClip(c: unknown): boolean {
  if (typeof c !== "object" || c === null) return false;
  const q = c as Record<string, unknown>;
  if (!(isNum(q.x0) && isNum(q.y0) && isNum(q.x1) && isNum(q.y1))) return false;
  return absent(q.outline) || (Array.isArray(q.outline) && q.outline.every(isPt));
}

/** The gather as op 40 takes it: every layer in the flat wire, the rest of the gather as it is. */
export function flatGather(g: SvgGather): Omit<SvgGather, "layers"> & { layers: ReturnType<typeof flatLayer>[] } {
  return { ...g, layers: g.layers.map(flatLayer) };
}

/**
 * svg.wasm's writer warm-up (format's WasmSlot.warmWith; the editor runs it when File > Export opens, formatWarm.ts's
 * warmExports): one of each flat kind (a rectangle, a line, an arc, a text) written by op 40, so the writer's code and the
 * flat reader are compiled before the first Export SVG. Made up here, from no drawing.
 */
const WARM_ATTRS = { lineStyle: 2, lineWeight: 25, penFore: 0, fillBack: 0, fillFore: 0, fillPattern: 0, fillOpacity: 100, penOpacity: 100 };
const WARM_BOX = { x0: 0, y0: 0, x1: 100, y1: 50 };
const warmEntry = (shape: unknown): SvgEntry => ({
  classIndex: 0,
  className: "Warm",
  classGrayed: false,
  shape: shape as Shape,
  scale: 1,
  lineStyle: undefined,
  attrs: WARM_ATTRS as unknown as Attributes,
  wireframe: false,
  style: undefined,
  hole: false,
  nested: false,
  holes: [],
  fillMap: undefined,
  hatchMap: undefined,
  patternScale: undefined,
  markers: undefined,
  clip: undefined,
  shadow: undefined,
  fade: false,
  own: false,
});
const WARM_GATHER: SvgGather = {
  layers: [
    {
      name: "Warm",
      title: "",
      entries: [
        warmEntry({ kind: "rect", points: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 50 }, { x: 0, y: 50 }], closed: true, bbox: WARM_BOX }),
        warmEntry({ kind: "line", points: [{ x: 0, y: 0 }, { x: 100, y: 50 }], closed: false, bbox: WARM_BOX }),
        warmEntry({ kind: "polygon", points: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 50, y: 40 }], closed: true, bbox: WARM_BOX }),
        warmEntry({ kind: "polyline", points: [{ x: 0, y: 0 }, { x: 30, y: 40 }, { x: 100, y: 10 }], closed: false, bbox: WARM_BOX }),
        warmEntry({ kind: "locus", points: [{ x: 10, y: 10 }], closed: false, bbox: WARM_BOX }),
        warmEntry({ kind: "arc", points: [], closed: false, bbox: WARM_BOX, center: { x: 50, y: 25 }, rx: 25, ry: 25, startAngle: 0, sweepAngle: 360 }),
        warmEntry({ kind: "text", points: [], closed: false, bbox: WARM_BOX, text: "Warm", anchor: { x: 0, y: 0 }, textSize: 2, textAngle: 0, hAlign: 0, vAlign: 0, fontIndex: 0 }),
      ],
    },
  ],
  shadows: [],
  colors: [],
  lineTypes: [],
  fonts: ["Arial"],
  hatches: [],
  stops: [],
};
wasm.warmWith(() => [[40, flatGather(WARM_GATHER)]]);
export { wasm };

/** A document whose module can write the SVG itself (the vwx package's Model). */
interface HoldsSvg {
  exportSvgHeld(layerIds: readonly string[], warmOnly: boolean): string[] | null;
  warmHeldExport(kind: "pdf" | "svg" | "page" | "dxf"): void;
}

/**
 * The fewest objects a drawing has for exportSvgParts to go to its module: any drawing with something in it. Warmed,
 * the module is faster at every size measured (svgHeldExport.check.ts; from 1 object, 0.0025 against 0.0028 ms warm and
 * 0.07 to 0.12 against 0.96 on the first export), so there is no size gate; a drawing with no objects has nothing for it.
 */
export const SVG_HELD_MIN_OBJECTS = 1;

/**
 * Whether `doc` has SVG_HELD_MIN_OBJECTS objects, counted over its layers until it has. At one object a Model answers without
 * building its TypeScript object index (Model.hasObjects: from the layer records, the same drawings), which the held
 * route stays off: on a drawing just opened, reading layers() and objects() here built it, about half of the warm-up
 * (2026-12-14, fresh processes, median of 5: the largest public sample's 151 to 165 ms now 59 to 76, 100,000 made-up
 * objects' 516 to 566 now 212 to 250; vwx's heldGates.check.ts holds the gate to the old one).
 */
function bigEnoughToHold(doc: VwxDocument): boolean {
  if (hasViewportGraphics(doc)) return false;
  const has = (doc as unknown as Partial<{ hasObjects(): boolean }>).hasObjects;
  if (SVG_HELD_MIN_OBJECTS === 1 && typeof has === "function") return has.call(doc);
  let n = 0;
  for (const l of doc.layers()) if ((n += doc.objects(l.id).length) >= SVG_HELD_MIN_OBJECTS) return true;
  return false;
}

/**
 * exportSvgParts made in one call by vwx.wasm from its own copy of the drawing (vwx's rust/src/svg_held.rs, then the
 * writer svg.wasm runs too, svg_write.rs): the same parts, with nothing gathered crossing over. It goes there only when
 * the module has the drawing's object index built, or kept from before an edit and patched (warmExportSvg builds it
 * while the Export SVG dialog is open), and the drawing has SVG_HELD_MIN_OBJECTS objects. `always` sends it whatever
 * the drawing (the checks). Null when the TypeScript writes it: a document that isn't a Model, or anything the module
 * hands over.
 */
export function exportSvgHeld(doc: VwxDocument, layerIds: readonly string[], always = false): string[] | null {
  const holds = doc as unknown as Partial<HoldsSvg>;
  if (typeof holds.exportSvgHeld !== "function") return null;
  if (hasViewportGraphics(doc)) return null;
  if (!always && !bigEnoughToHold(doc)) return null;
  return holds.exportSvgHeld(layerIds, !always);
}

/**
 * Readies the module for exportSvgParts on `doc` while the user chooses (the Export SVG dialog): its copy of the
 * drawing and object index made now, which exportSvgHeld's gate then finds built. Nothing for a drawing exportSvgHeld
 * leaves to the TypeScript anyway (not a Model, under SVG_HELD_MIN_OBJECTS). The index is the one Export PDF uses, kept
 * for the drawing's later exports.
 */
export function warmExportSvg(doc: VwxDocument): void {
  const holds = doc as unknown as Partial<HoldsSvg>;
  if (typeof holds.warmHeldExport !== "function" || !bigEnoughToHold(doc)) return;
  holds.warmHeldExport("svg");
}

/** exportSvgParts in the TypeScript alone, whatever the gate says (the route check compares the two). */
export function exportSvgPartsTs(doc: VwxDocument, layerIds: string[]): string[] {
  return svgFromGather(gatherSvg(doc, layerIds));
}

/** The SVG document in pieces from what gatherSvg read. Each layer is an Inkscape layer group holding one <g data-class> per class. */
export function svgFromGather(g: SvgGather): string[] {
  // with the module in use, the walk's paths are one call (operation 44), not one each; a drawing that holds the
  // placeholder's character itself is written as before (each path a call), so a placeholder is never mistaken for text
  if (!wasm.inUse() || holdsPathMark(g)) return svgFromGatherWalk(g);
  const reqs: PathRequest[] = [];
  deferred = reqs;
  let parts: string[];
  try {
    parts = svgFromGatherWalk(g);
  } finally {
    deferred = null;
  }
  if (reqs.length === 0) return parts;
  const text = pathTexts(reqs);
  return parts.map((part) => (part.includes(PATH_OPEN) ? part.replace(PATH_SLOT, (_, k: string) => text[Number(k)]) : part));
}

/** Whether a gathered drawing holds the placeholder's character anywhere (its strings; typed arrays hold no text). */
function holdsPathMark(v: unknown): boolean {
  if (typeof v === "string") return v.includes(PATH_OPEN);
  if (v === null || typeof v !== "object" || ArrayBuffer.isView(v)) return false;
  if (v instanceof Map) {
    for (const [k, x] of v) if (holdsPathMark(k) || holdsPathMark(x)) return true;
    return false;
  }
  for (const x of Object.values(v)) if (holdsPathMark(x)) return true;
  return false;
}

/** Every deferred path's text, in request order: svg.wasm's operation 44 (or the TypeScript, where it gives no answer). */
function pathTexts(reqs: PathRequest[]): string[] {
  const hdr: number[] = [];
  const flat: number[] = [];
  for (const r of reqs) {
    hdr.push(r.hidden ? 1 : 0, r.closed ? 1 : 0, r.points.length, r.hidden ? r.hidden.length : 0);
    if (r.hidden) for (const h of r.hidden) hdr.push(h);
    for (const p of r.points) flat.push(p.x, p.y);
  }
  pathBatchCalls++;
  pathBatchPaths += reqs.length;
  const got = wasm.call(44, [hdr, flat]);
  return reqs.map((r, k) => {
    if (got !== NO_WASM && Array.isArray(got) && typeof got[k] === "string") return got[k] as string;
    return (r.hidden ? visiblePathDataTs(r.points, r.hidden, r.closed) : pathDataTs(r.points, r.closed)) as string;
  });
}

/** The walk that writes a drawing's file from its gathered data (svgFromGather defers its paths; see there). */
function svgFromGatherWalk(g: SvgGather): string[] {
  const colour = new Map(g.colors.map((c): [number, string] => [c.index, c.css]));
  const cx: Ctx = {
    colour: (i) => colour.get(i) ?? "#000000",
    dashes: new Map(g.lineTypes.map((t): [number, number[]] => [t.style, t.dashes])),
    fonts: g.fonts,
    hatches: new Map(g.hatches.map((h): [number, HatchFill] => [h.index, h.hatch])),
    shadows: g.shadows,
    pictures: new Map((g.pictures ?? []).map((p): [number, { colour: string | null; image: PictureImage | null }] => [p.index, p])),
  };
  const usedIds = new Set<string>();
  const boxes: BBox[] = [];
  const clips = new Map<string, ClipDef>();
  const filters: string[] = [];
  const paints: Paints = {
    ids: new Map(),
    defs: [],
    used: usedIds,
    stops: new Map(g.stops.map((s): [number, GradientStop[]] => [s.index, s.stops])),
  };
  const groups: string[][] = [];

  for (const layer of g.layers) {
    const id = uniqueId(sanitizeId(layer.name), usedIds);
    const label = layer.title ? `${layer.name} (${layer.title})` : layer.name;
    const body = renderLayer(layer.entries, cx, boxes, clips, filters, usedIds, paints, layer.meshes);
    const group = [`<g id="${id}" inkscape:groupmode="layer" inkscape:label="${xmlEscape(label)}">`];
    for (const piece of body) group.push(piece);
    group.push("</g>\n");
    groups.push(group);
  }

  const bounds = unionBounds(boxes) ?? { x0: 0, y0: 0, x1: 1, y1: 1 };
  // the root's size is the viewBox's, which is in world millimetres, so a viewer or a print dialog sees the page's size
  const [, , vbW, vbH] = viewBox(bounds).split(" ").map(Number);
  // the clips come last, once every layer has made them; the pieces are joined into pieces of a few MB
  const out: string[] = [
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
      `<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" ` +
      `xmlns:xlink="http://www.w3.org/1999/xlink" width="${num(vbW)}mm" height="${num(vbH)}mm" ` +
      `viewBox="${viewBox(bounds)}" fill="none">\n`,
  ];
  // a loop, not a spread: a spread argument list is refused past a few hundred thousand pieces
  const pushAll = (pieces: readonly string[]): void => {
    for (const piece of pieces) out.push(piece);
  };
  const defs = clipDefs(clips);
  if (defs) out.push(defs);
  if (filters.length > 0) {
    out.push("<defs>");
    pushAll(filters);
    out.push("</defs>\n");
  }
  if (paints.defs.length > 0) {
    out.push("<defs>");
    pushAll(paints.defs);
    out.push("</defs>\n");
  }
  for (const group of groups) pushAll(group);
  out.push("</svg>\n");
  return joinParts(out, "");
}

/** The writer's document data by name: colours, dash styles, hatches and fonts, as the pure step reads them. */
interface Ctx {
  shadows: readonly DropShadow[];
  colour: (index: number) => string;
  dashes: ReadonlyMap<number, number[]>;
  fonts: readonly string[];
  hatches: ReadonlyMap<number, HatchFill>;
  /** each picture fill's average colour and image, as gathered */
  pictures: ReadonlyMap<number, { colour: string | null; image: PictureImage | null }>;
}

/** One object's drawing in its class group, with the shadow it casts there. */
interface Frag {
  svg: string;
  shadow?: DropShadow;
  /** world millimetres to the paper inch where it is drawn: shadows are paper sized */
  perInch: number;
  box: BBox | null;
}

/** A viewport crop written as a clipPath; objects with the same crop share one. */
interface ClipDef {
  id: string;
  box: Clip;
}

function renderLayer(
  entries: readonly SvgEntry[],
  cx: Ctx,
  boxes: BBox[],
  clips: Map<string, ClipDef>,
  filters: string[],
  usedIds: Set<string>,
  paints: Paints,
  meshes: readonly SvgMesh[] = [],
): string[] {
  const byClass = new Map<number, { name: string; grayed: boolean; frags: Frag[] }>();
  for (const m of meshes) {
    const plan = planLinesSvg(m.lines, m.pen);
    if (!plan) continue;
    let group = byClass.get(m.classIndex);
    if (!group) {
      group = { name: m.className, grayed: m.classGrayed, frags: [] };
      byClass.set(m.classIndex, group);
    }
    boxes.push(plan.box);
    group.frags.push({ svg: m.clip ? cropped(plan.svg, m.clip, clips, usedIds) : plan.svg, shadow: undefined, perInch: PAPER_INCH_MM * m.scale, box: plan.box });
  }
  for (const e of entries) {
    const shape = e.shape;
    const look = lookOf(e, cx, e.own ? paints : null);
    if (!look.pen && !look.fill && shape.kind !== "text" && shape.kind !== "image") continue;
    // per entity: the TypeScript body (dashPattern's module op 43 is kept for its check; a call crosses for ~3 µs)
    const dash = dashPatternTs(e.lineStyle, cx.dashes, e.scale);
    // bends as curves; an outline with holes, a hole and a dashed line keep their points, so what meets them meets them
    const curves = dash || e.hole || e.holes?.length ? null : outlineCurves(shape);
    const drawn = shapeSvg(shape, look, dash, cx, paints, curves);
    if (drawn === null) continue;
    // a placed PDF page shows its object's opacity
    const outline = shape.page && e.attrs && e.attrs.fillOpacity < 100 ? `<g opacity="${num(Math.max(0, e.attrs.fillOpacity / 100))}">${drawn}</g>` : drawn;
    const frag = outline + (look.pen ? markersSvg(e.markers, shape, look.pen, e.scale) : "");
    let group = byClass.get(e.classIndex);
    if (!group) {
      group = { name: e.className, grayed: e.classGrayed, frags: [] };
      byClass.set(e.classIndex, group);
    }
    const grayed = e.fade && !group.grayed;
    const faded = grayed ? `<g opacity="${GRAYED_OPACITY}">${frag}</g>` : frag;
    const svg = e.clip ? cropped(faded, e.clip, clips, usedIds) : faded;
    const b = shownBounds(shape, e.clip);
    if (b) boxes.push(b);
    group.frags.push({ svg, shadow: e.shadow === undefined ? undefined : cx.shadows[e.shadow], perInch: PAPER_INCH_MM * e.scale, box: b });
  }
  const out: string[] = [];
  for (const g of byClass.values()) {
    const opacity = g.grayed ? ` opacity="${GRAYED_OPACITY}"` : "";
    out.push(`<g data-class="${xmlEscape(g.name)}"${opacity}>`);
    for (const piece of shadowed(g.frags, cx, filters, usedIds)) out.push(piece);
    out.push("</g>");
  }
  return out;
}

/**
 * Frags joined, each run of consecutive ones with the same shadow (the parts of one plug-in or
 * group) in a group that casts it once, so overlapping parts don't darken it twice.
 */
function shadowed(frags: Frag[], cx: Ctx, filters: string[], usedIds: Set<string>): string[] {
  const out: string[] = [];
  for (let i = 0; i < frags.length; ) {
    const { shadow, perInch } = frags[i];
    let j = i;
    const boxes: BBox[] = [];
    do {
      const b = frags[j].box;
      if (b) boxes.push(b);
      j++;
    } while (shadow && j < frags.length && frags[j].shadow === shadow && frags[j].perInch === perInch);
    const box = unionBounds(boxes);
    if (shadow && box) out.push(`<g filter="url(#${shadowFilter(cx, shadow, perInch, box, filters, usedIds)})">`);
    for (let k = i; k < j; k++) out.push(frags[k].svg);
    if (shadow && box) out.push("</g>");
    i = j;
  }
  return out;
}

/**
 * Adds a filter that draws a shadow under its source and returns its id. The blur is a
 * Gaussian of half the blur radius, as a canvas draws it, and the filter region is the
 * source's bounds grown by as far as the shadow reaches. Y is negated, as the drawing is.
 */
function shadowFilter(cx: Ctx, s: DropShadow, perInch: number, box: BBox, filters: string[], usedIds: Set<string>): string {
  const id = uniqueId("shadow", usedIds);
  const v = shadowOffset(s, perInch);
  const sigma = (s.blur * perInch) / 2;
  const reach = Math.hypot(v.x, v.y) + 3 * sigma;
  const region = `x="${num(box.x0 - reach)}" y="${num(-box.y1 - reach)}" width="${num(box.x1 - box.x0 + 2 * reach)}" height="${num(box.y1 - box.y0 + 2 * reach)}"`;
  filters.push(
    `<filter id="${id}" filterUnits="userSpaceOnUse" ${region} color-interpolation-filters="sRGB">` +
      `<feGaussianBlur in="SourceAlpha" stdDeviation="${num(sigma)}"/>` +
      `<feOffset dx="${num(v.x)}" dy="${num(-v.y)}" result="blur"/>` +
      `<feFlood flood-color="${xmlEscape(cx.colour(s.color))}" flood-opacity="${num(s.opacity / 100)}"/>` +
      `<feComposite in2="blur" operator="in"/>` +
      `<feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge>` +
      `</filter>`,
  );
  return id;
}

/** A fragment wrapped in a group clipped to a viewport box. */
function cropped(frag: string, box: Clip, clips: Map<string, ClipDef>, usedIds: Set<string>): string {
  const key = [box.x0, box.y0, box.x1, box.y1, ...(box.outline ?? []).flatMap((p) => [p.x, p.y])].join(" ");
  let clip = clips.get(key);
  if (!clip) {
    clip = { id: uniqueId("clip", usedIds), box };
    clips.set(key, clip);
  }
  return `<g clip-path="url(#${clip.id})">${frag}</g>`;
}

/** The clipPath elements, in <defs>, or nothing when no object is cropped. Y is negated, as the drawing is. */
function clipDefs(clips: Map<string, ClipDef>): string {
  if (clips.size === 0) return "";
  const paths = [...clips.values()].map(({ id, box: { x0, y0, x1, y1, outline } }) => {
    const rect = `x="${num(x0)}" y="${num(-y1)}" width="${num(x1 - x0)}" height="${num(y1 - y0)}"`;
    // the box, narrowed to the crop object's outline: a clip-path on the clipPath intersects them
    if (!outline || outline.length < 3) return `<clipPath id="${id}"><rect ${rect}/></clipPath>`;
    const pts = outline.map((p) => `${num(p.x)},${num(-p.y)}`).join(" ");
    return `<clipPath id="${id}-box"><rect ${rect}/></clipPath><clipPath id="${id}" clip-path="url(#${id}-box)"><polygon points="${pts}"/></clipPath>`;
  });
  return `<defs>${paths.join("")}</defs>\n`;
}

/** How a shape's line is drawn: its colour, its thickness in drawing units, its opacity 0..1. */
interface Pen {
  color: string;
  width: number;
  opacity: number;
}

/** How a shape is filled: a colour and an opacity 0..1; `holes` are left open (the fill runs even-odd round them). `paint` is a gradient's url, drawn instead of the colour. */
interface Fill {
  color: string;
  opacity: number;
  holes: Pt[][];
  paint?: string;
}

/** The gradients the drawing's objects use: one gradient element per resource and layout, by its key, and the defs they go in. */
export interface Paints {
  /** key (resource, shape and layout) to the element's id */
  readonly ids: Map<string, string>;
  /** the gradient elements, written in the document's defs */
  readonly defs: string[];
  /** the ids the document has taken, shared with the clips and filters */
  readonly used: Set<string>;
  /** each gradient resource's colour stops, by resource index */
  readonly stops: ReadonlyMap<number, GradientStop[]>;
}

/** What an object draws with: its pen (null when it draws no outline) and its fill (null when it paints none). */
interface Look {
  pen: Pen | null;
  fill: Fill | null;
  /** the colour text and images take: the pen's, drawn or not */
  ink: string;
  /** a named hatch's lines over the fill's ground, as SVG paths clipped to the shape (empty for no hatch) */
  hatch: string;
  /** a filled text's frame (vwxTextFill.ts) and the fill it is painted in under the characters */
  textFill?: { corners: Pt[]; fill: Fill };
}

/**
 * What `e` draws with, as the canvas does: a line `lineWeight` mils thick on paper (`scale` times
 * that in the drawing, never thinner than a hairline), and a solid fill in its fill background
 * colour, a hatch in its ground and a bitmap pattern in the mix of its two colours. A data
 * visualisation's `style` changes them; a wireframe solid and a hole of a polyline are not filled.
 */
function lookOf(e: SvgEntry, cx: Ctx, paints: Paints | null): Look {
  const base = e.attrs;
  const style = e.style;
  const a: Attributes | null = base ? { ...base, fillPattern: e.wireframe ? 0 : (style?.fillPattern ?? base.fillPattern), lineStyle: style?.lineStyle ?? base.lineStyle } : null;
  const ink = xmlEscape(style?.pen ?? (a ? cx.colour(a.penFore) : DEFAULT_STROKE));
  const pen: Pen | null = drawsPenTs(a)
    ? { color: ink, width: Math.max(a ? a.lineWeight * MM_PER_MIL : 0, MIN_LINE_MM) * e.scale, opacity: a ? Math.min(1, Math.max(0, a.penOpacity / 100)) : 1 }
    : null;
  let fill: Fill | null = null;
  let hatch = "";
  if (a && a.fillPattern !== 0 && !e.hole && a.fillOpacity > 0) {
    const lines = a.fillPattern < 0 ? cx.hatches.get(-a.fillPattern) : undefined;
    const ground = lines?.background;
    const bits = a.fillPattern > 1 ? fillPatternBitsTs(a.fillPattern) : null;
    const back = style?.fillBack ?? cx.colour(a.fillBack);
    // a picture fill paints its picture's average colour, not the object's own background (which these files leave black)
    const picture = a.fillPattern < 0 && !lines ? (cx.pictures.get(-a.fillPattern) ?? null) : null;
    const color = ground !== undefined ? cx.colour(ground) : (picture?.colour ?? (bits ? mixByBits(style?.fillFore ?? cx.colour(a.fillFore), back, bits) : back));
    const open = e.holes;
    // a picture fill tiles its picture at the object's fill mapping, and a gradient fill with its layout is the
    // gradient element; a flat colour is the fallback
    const tile = paints && picture?.image && e.hatchMap ? picturePaintOf(paints, picture.image, -a.fillPattern, e.hatchMap) : null;
    const paint = tile ?? (paints && a.fillPattern < 0 && e.fillMap ? gradientPaint(paints, -a.fillPattern, e.fillMap) : null);
    fill = { color: xmlEscape(color), opacity: Math.min(1, a.fillOpacity / 100), holes: open, ...(paint ? { paint } : {}) };
    const rings = fillRings(e.shape, open);
    if (lines && rings) {
      // the hatch's lines, in the object's fill mapping (a viewport's mapped with it) at the layer's scale on a page hatch
      const k = lines.page ? e.scale : (e.patternScale ?? 1);
      hatch = hatchLinesSvg(cx, lines, rings, e.hatchMap, k, e.scale, Math.min(1, a.fillOpacity / 100));
    }
  }
  // a text on a layer with a fill is painted over its frame in the fill's back colour, as the canvas paints it
  const text = e.shape.kind === "text" && a && a.fillOpacity > 0 && textIsFilled(a.fillPattern, e.nested) ? textFillCorners(e.shape) : null;
  const textFill = a && text ? { corners: text, fill: { color: xmlEscape(style?.fillBack ?? cx.colour(a.fillBack)), opacity: Math.min(1, a.fillOpacity / 100), holes: [] } } : null;
  return { pen, fill, ink, hatch, ...(textFill ? { textFill } : {}) };
}

/** A fill mapping laid by an affine (a viewport's placement): its origin and axis points mapped, the rest kept. */
function mapFill(f: FillMapping, m: Affine): FillMapping {
  return { ...f, origin: applyAffine(m, f.origin), u: applyAffine(m, f.u), v: applyAffine(m, f.v) };
}

/** The colour half way between two #rrggbb colours; a colour that is not one is taken as the first. */
function halfway(a: string, b: string): string {
  if (!/^#[0-9a-f]{6}$/i.test(a) || !/^#[0-9a-f]{6}$/i.test(b)) return a;
  const x = parseInt(a.slice(1), 16);
  const y = parseInt(b.slice(1), 16);
  const ch = (k: number): number => Math.round((((x >> k) & 255) + ((y >> k) & 255)) / 2);
  return `#${((ch(16) << 16) | (ch(8) << 8) | ch(0)).toString(16).padStart(6, "0")}`;
}

/**
 * The url of the gradient element for a gradient resource laid by `map`, made the first time it is asked
 * for. A linear gradient runs from the map's origin to its u end; a radial one is centred on the origin and
 * reaches u (its v axis is not drawn). Null when the gradient has no stops or no length: the flat colour is used.
 */
export function gradientPaint(paints: Paints, index: number, map: FillMapping): string | null {
  const stops = paints.stops.get(index);
  const linear = map.shape !== 2;
  const length = Math.hypot(map.u.x - map.origin.x, map.u.y - map.origin.y);
  if (!stops || !(length > 0)) return null;
  const key = [index, linear ? 1 : 2, map.origin.x, map.origin.y, map.u.x, map.u.y].map((v) => num(v)).join("|");
  let id = paints.ids.get(key);
  if (id === undefined) {
    id = uniqueId("gradient", paints.used);
    paints.ids.set(key, id);
    paints.defs.push(gradientElement(id, linear, map.origin, map.u, length, stops));
  }
  return `url(#${id})`;
}

/**
 * The gradient element for a new id (gradientPaint's text), made by svg.wasm's operation 45 (paint.rs) once the module is
 * in use and every stop has finite numbers; otherwise, or if the module hands it back, by gradientElementTs.
 */
export function gradientElement(id: string, linear: boolean, o: Pt, u: Pt, length: number, stops: readonly GradientStop[]): string {
  if (wasm.inUse() && stops.every((st) => Number.isFinite(st.at) && Number.isFinite(st.opacity) && Number.isFinite(st.midpoint))) {
    const r = wasm.call(45, [id, linear, o.x, o.y, u.x, u.y, length, stops.map((st) => [st.at, st.color, st.opacity, st.midpoint])]);
    if (typeof r === "string") return r;
  }
  return gradientElementTs(id, linear, o, u, length, stops);
}

/** gradientElement's TypeScript body: the stops in order of position, each clamped to 0..1, and the uneven midpoints kept as stops. */
export function gradientElementTs(id: string, linear: boolean, o: Pt, u: Pt, length: number, stops: readonly GradientStop[]): string {
  const geometry = linear
    ? `x1="${num(o.x)}" y1="${num(-o.y)}" x2="${num(u.x)}" y2="${num(-u.y)}"`
    : `cx="${num(o.x)}" cy="${num(-o.y)}" r="${num(length)}"`;
  // SVG has no midpoint, so an uneven one is kept as a stop of its own where the half-way blend sits, in the mix of the
  // two colours, as the canvas draws it (app/renderer.ts)
  const sorted = [...stops].sort((a, b) => a.at - b.at);
  const list = sorted
    .flatMap((st, i) => {
      const here = `<stop offset="${num(Math.min(1, Math.max(0, st.at)))}" stop-color="${xmlEscape(st.color)}"${st.opacity < 1 ? ` stop-opacity="${num(Math.max(0, st.opacity))}"` : ""}/>`;
      const next = sorted[i + 1];
      if (!next || Math.abs(st.midpoint - 0.5) <= 0.01 || !(next.at > st.at)) return [here];
      const at = st.at + (next.at - st.at) * Math.min(0.999, Math.max(0.001, st.midpoint));
      const mid = `<stop offset="${num(Math.min(1, Math.max(0, at)))}" stop-color="${xmlEscape(halfway(st.color, next.color))}"${(st.opacity + next.opacity) / 2 < 1 ? ` stop-opacity="${num(Math.max(0, (st.opacity + next.opacity) / 2))}"` : ""}/>`;
      return [here, mid];
    })
    .join("");
  const tag = linear ? "linearGradient" : "radialGradient";
  return `<${tag} id="${id}" gradientUnits="userSpaceOnUse" ${geometry}>${list}</${tag}>`;
}

/**
 * The pattern a picture fill paints: the picture's image, written once in the defs, and a pattern that tiles it at
 * one fill mapping (the same mapping, the same pattern). The mapping's origin is the picture's bottom-left corner,
 * its u end the bottom-right and its v end the top-left, in drawing units with y up, so the pattern's transform
 * takes the image's pixels to the drawing (SVG's y is negated, as the drawing's is). Null when the file holds no
 * picture or the mapping has no size: the flat colour is the fallback.
 */
export function picturePaint(paints: Paints, doc: VwxDocument, index: number, map: FillMapping): string | null {
  const image = doc.pictureImage(index);
  return image ? picturePaintOf(paints, image, index, map) : null;
}

/** picturePaint with the picture's image given. */
function picturePaintOf(paints: Paints, image: PictureImage, index: number, map: FillMapping): string | null {
  const o = map.origin;
  const ux = map.u.x - o.x;
  const uy = map.u.y - o.y;
  const vx = map.v.x - o.x;
  const vy = map.v.y - o.y;
  const finite = [o.x, o.y, ux, uy, vx, vy].every(Number.isFinite);
  if (!image || !finite || !(Math.hypot(ux, uy) > 0) || !(Math.hypot(vx, vy) > 0)) return null;
  const imageKey = `picture-fill|${index}`;
  let imageId = paints.ids.get(imageKey);
  if (imageId === undefined) {
    const mime = xmlEscape(image.mime);
    const data = `data:${mime};base64,${toBase64(image.bytes)}`;
    imageId = uniqueId("picture-fill", paints.used);
    paints.ids.set(imageKey, imageId);
    paints.defs.push(`<image id="${imageId}" x="0" y="0" width="${image.width}" height="${image.height}" preserveAspectRatio="none" xlink:href="${data}"/>`);
  }
  // pixel (px, py) to the drawing: origin + (px / width) u + (1 - py / height) v, then y negated for SVG
  const transform = [ux / image.width, -uy / image.width, -vx / image.height, vy / image.height, o.x + vx, -(o.y + vy)].map(precise).join(" ");
  const key = `pattern|${index}|${transform}`;
  let id = paints.ids.get(key);
  if (id === undefined) {
    id = uniqueId("pattern", paints.used);
    paints.ids.set(key, id);
    paints.defs.push(
      `<pattern id="${id}" patternUnits="userSpaceOnUse" x="0" y="0" width="${image.width}" height="${image.height}" patternTransform="matrix(${transform})">` +
        `<use x="0" y="0" href="#${imageId}" xlink:href="#${imageId}"/></pattern>`,
    );
  }
  return `url(#${id})`;
}

/** A number for a transform: enough digits that a repeat many tiles away stays on its grid. */
function precise(v: number): string {
  return Number.isFinite(v) ? String(+v.toPrecision(12)) : "0";
}

/** The attributes of a line drawn with `pen`. */
/**
 * A mesh as Top/Plan draws it: its plan lines (placed on the layer, four numbers a line) as one unfilled path in `pen`,
 * a line that starts where the last one ended carrying it on. Null when it has fewer than four numbers or no finite box.
 * The PDF writer draws the same lines (planItems); svg.wasm draws them too (plan_lines_svg).
 */
function planLinesSvg(lines: ArrayLike<number>, pen: Pen): { svg: string; box: BBox } | null {
  if (lines.length < 4) return null;
  const at = (x: number, y: number): Pt => ({ x, y });
  const box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  const grow = (p: Pt): void => {
    box.x0 = Math.min(box.x0, p.x);
    box.y0 = Math.min(box.y0, p.y);
    box.x1 = Math.max(box.x1, p.x);
    box.y1 = Math.max(box.y1, p.y);
  };
  const parts: string[] = [];
  let last: Pt | null = null;
  for (let i = 0; i + 3 < lines.length; i += 4) {
    const a = at(lines[i]!, lines[i + 1]!);
    const b = at(lines[i + 2]!, lines[i + 3]!);
    if (!last || last.x !== a.x || last.y !== a.y) parts.push(`M${num(a.x)} ${num(-a.y)}`);
    parts.push(`L${num(b.x)} ${num(-b.y)}`);
    grow(a);
    grow(b);
    last = b;
  }
  if (![box.x0, box.y0, box.x1, box.y1].every(Number.isFinite)) return null;
  return { svg: `<path d="${parts.join("")}" fill="none" ${strokeOf(pen)}/>`, box };
}

function strokeOf(pen: Pen): string {
  return `stroke="${pen.color}" stroke-width="${num(pen.width)}"${pen.opacity < 1 ? ` stroke-opacity="${num(pen.opacity)}"` : ""}`;
}

/** The attributes of a shape filled with `fill`. */
function fillOf(fill: Fill): string {
  return `fill="${fill.paint ?? fill.color}"${fill.opacity < 1 ? ` fill-opacity="${num(fill.opacity)}"` : ""}${fill.holes.length ? ' fill-rule="evenodd"' : ""} stroke="none"`;
}

function shapeSvg(s: Shape, look: Look, dash: number[] | null, cx: Ctx, paints: Paints | null, curves: OutlineCurves | null): string | null {
  switch (s.kind) {
    case "line":
    case "rect":
    case "polygon":
    case "polyline": {
      // the fill under the outline, as the canvas paints them; a polyline with holes fills round them
      const fills = s.kind === "rect" || s.closed || (s.kind !== "line" && s.points.length > 2);
      const filled = (look.fill && fills ? (curves ? `<path d="${curveData(curves, true)}" ${fillOf(look.fill)}/>` : shapeFill(s.points, look.fill)) : "") + (fills ? look.hatch : "");
      let outline: string | null = null;
      if (look.pen) {
        const hidden = s.hidden ?? bridgeEdges(s);
        if (hidden) {
          const d = visiblePathData(s.points, hidden, s.closed);
          outline = d === null ? null : `<path d="${d}" ${strokeOf(look.pen)}/>`;
        } else if (dash) outline = dashedSvg(s.points, s.closed, dash, look.pen);
        else {
          const d = curves ? curveData(curves, s.closed) : pathData(s.points, s.closed);
          outline = d === null ? null : `<path d="${d}" ${strokeOf(look.pen)}/>`;
        }
      }
      return filled + (outline ?? "") || null;
    }
    case "arc":
      return arcSvg(s, look, dash);
    case "text": {
      const under = look.textFill ? shapeFill(look.textFill.corners, look.textFill.fill) : "";
      const chars = textSvg(s, look.ink, cx.fonts);
      return chars === null ? null : under + chars;
    }
    case "image":
      return imageSvg(s, paints);
    default:
      return null;
  }
}

/**
 * The rings a closed shape's fill runs in, which clip its hatch lines: its outline, then its holes (even-odd). Null for a
 * shape that is not filled (an open line or polyline, a shape with fewer than three points, an arc that is not whole).
 */
function fillRings(s: Shape, holes: Pt[][]): Pt[][] | null {
  if (s.kind === "arc") {
    const c = s.center;
    if (!c || s.rx === undefined || s.ry === undefined || Math.abs(s.sweepAngle ?? 0) < 360) return null;
    return [arcSamples(c, Math.abs(s.rx), Math.abs(s.ry), 0, 360), ...holes];
  }
  if (!("points" in s) || s.points.length < 3) return null;
  if (!(s.kind === "rect" || s.closed || (s.kind !== "line" && s.points.length > 2))) return null;
  return [s.points, ...holes];
}

/**
 * A hatch's lines clipped to `rings`, as SVG: one path per line family, in the family's colour, with its weight (as a
 * pen's: never thinner than a hairline, scaled as the object's lines are) and the fill's opacity. Each segment is one
 * move and one line, in the document's y-up coordinates negated as the rest of the file has them.
 */
function hatchLinesSvg(cx: Ctx, hatch: HatchFill, rings: Pt[][], map: FillMapping | undefined, k: number, scale: number, opacity: number): string {
  let out = "";
  for (const { family, segments } of hatchStrokes(hatch, map, rings, k)) {
    const d = segments.map(([p, q]) => `M${num(p.x)} ${num(-p.y)}L${num(q.x)} ${num(-q.y)}`).join("");
    const width = Math.max(family.weight * MM_PER_MIL, MIN_LINE_MM) * scale;
    out += `<path d="${d}" fill="none" stroke="${xmlEscape(cx.colour(family.color))}" stroke-width="${num(width)}"${opacity < 1 ? ` stroke-opacity="${num(opacity)}"` : ""}/>`;
  }
  return out;
}

/** A closed shape's fill, as a path without an outline: its holes cut out of it. */
function shapeFill(points: Pt[], fill: Fill): string {
  const outer = pathData(points, true);
  if (outer === null) return "";
  const cut = fill.holes.map((h) => pathData(h, true)).filter((d): d is string => d !== null);
  return `<path d="${[outer, ...cut].join(" ")}" ${fillOf(fill)}/>`;
}

/**
 * An object's line markers, drawn at the ends of `shape` in the pen colour: arrows and dots
 * filled, slashes stroked. Their sizes are paper inches, `scale` times larger in the drawing.
 */
function markersSvg(markers: LineMarkers | undefined, shape: Shape, pen: Pen, scale: number): string {
  if (!markers) return "";
  const at = (p: Pt) => `${num(p.x)} ${num(-p.y)}`;
  return markerPaths(shape, markers, PAPER_INCH_MM * scale)
    .map((m) => {
      if (m.kind === "polygon") return `<path d="M${m.points.map(at).join(" L")} Z" fill="${pen.color}" stroke="none"/>`;
      if (m.kind === "circle") return `<circle cx="${num(m.center.x)}" cy="${num(-m.center.y)}" r="${num(m.r)}" fill="${pen.color}" stroke="none"/>`;
      return `<path d="M${at(m.a)} L${at(m.b)}" ${strokeOf(pen)}/>`;
    })
    .join("");
}

/**
 * The path requests of a walk that runs with the module in use. svgFromGather defers them: the walk writes a placeholder
 * for each path (PATH_OPEN, the request's number, PATH_SHUT), whether it is null is decided in TypeScript (the same test
 * as pathDataTs and visiblePathDataTs), and one call (svg.wasm's operation 44) gives every path's text at the end.
 */
interface PathRequest {
  closed: boolean;
  points: Pt[];
  /** the hidden segment indexes of a visible-only path, or null for the whole path */
  hidden: number[] | null;
}
let deferred: PathRequest[] | null = null;
const PATH_OPEN = "﷐";
const PATH_SHUT = "﷑";
const PATH_SLOT = new RegExp(`${PATH_OPEN}(\\d+)${PATH_SHUT}`, "g");
let pathBatchCalls = 0;
let pathBatchPaths = 0;

/** The batched path calls made so far, and the paths they carried (for the checks). */
export function pathBatchStats(): { calls: number; paths: number } {
  return { calls: pathBatchCalls, paths: pathBatchPaths };
}

function deferPath(req: PathRequest): string {
  deferred!.push(req);
  return `${PATH_OPEN}${deferred!.length - 1}${PATH_SHUT}`;
}

/** The path of a list of points (svg.wasm's operation 41), or pathDataTs's where no module is in use. */
export function pathData(points: Pt[], closed: boolean): string | null {
  if (deferred) return points.length < 2 ? null : deferPath({ closed, points, hidden: null });
  const got = wasm.call(41, [closed ? 1 : 0, points.flatMap((p) => [p.x, p.y])]);
  return got === NO_WASM ? pathDataTs(points, closed) : (got as string | null);
}

/** Path data for an outline with its bends as curves: Q for a quadratic, A for an arc, one of over half a turn as two. */
function curveData(curves: OutlineCurves, closed: boolean): string {
  const at = (p: Pt) => `${num(p.x)} ${num(-p.y)}`;
  let d = `M${at(curves.from)}`;
  for (const { to, quad, arc } of curves.pieces) {
    if (quad) d += ` Q${at(quad)} ${at(to)}`;
    else if (arc) {
      // negating y mirrors the sense of rotation, as in arcSvg
      const go = `A${num(arc.r)} ${num(arc.r)} 0 0 ${arc.sweep > 0 ? 0 : 1} `;
      const mid = arc.a0 + arc.sweep / 2;
      if (Math.abs(arc.sweep) > Math.PI) d += ` ${go}${at({ x: arc.centre.x + arc.r * Math.cos(mid), y: arc.centre.y + arc.r * Math.sin(mid) })}`;
      d += ` ${go}${at(to)}`;
    } else d += ` L${at(to)}`;
  }
  return closed ? `${d} Z` : d;
}

/** pathData in TypeScript (the module's operation 41 is the same steps, rust/src/path_text.rs). */
export function pathDataTs(points: Pt[], closed: boolean): string | null {
  if (points.length < 2) return null;
  const d = "M" + points.map((p) => `${num(p.x)} ${num(-p.y)}`).join(" L");
  return closed ? `${d} Z` : d;
}

/** Path data for the edges of a polyline that are not hidden, one subpath per run. */
/** The visible segments of a path (svg.wasm's operation 42), or visiblePathDataTs's where no module is in use. */
export function visiblePathData(points: Pt[], hidden: number[], closed: boolean): string | null {
  if (deferred) {
    // null exactly when no segment is drawn (visiblePathDataTs's d is then empty)
    const skip = new Set(hidden);
    const segs = closed ? points.length : points.length - 1;
    let drawn = 0;
    for (let i = 0; i < segs; i++) if (!skip.has(i)) drawn++;
    return drawn === 0 ? null : deferPath({ closed, points, hidden: [...hidden] });
  }
  const got = wasm.call(42, [closed ? 1 : 0, [...hidden], points.flatMap((p) => [p.x, p.y])]);
  return got === NO_WASM ? visiblePathDataTs(points, hidden, closed) : (got as string | null);
}

/** visiblePathData in TypeScript (the module's operation 42 is the same steps, rust/src/path_text.rs). */
export function visiblePathDataTs(points: Pt[], hidden: number[], closed: boolean): string | null {
  const skip = new Set(hidden);
  const n = points.length;
  const segs = closed ? n : n - 1;
  let d = "";
  let open = false;
  for (let i = 0; i < segs; i++) {
    if (skip.has(i)) {
      open = false;
      continue;
    }
    const a = points[i];
    const b = points[(i + 1) % n];
    if (!open) d += `M${num(a.x)} ${num(-a.y)}`;
    d += ` L${num(b.x)} ${num(-b.y)}`;
    open = true;
  }
  return d || null;
}

/**
 * Dash pattern of the object's line type in document units: paper inches times the layer
 * scale (1 paper inch on a 1:50 layer is 1270 mm). Null when the object draws solid.
 * Dashes are written as geometry rather than stroke-dasharray: with vector-effect
 * non-scaling-stroke, Chrome reads the dash array in screen pixels, ignoring the scale.
 */
/** The dash lengths of a line style at a scale (svg.wasm's operation 43), or dashPatternTs's where no module is in use. */
export function dashPattern(lineStyle: number | undefined, dashes: ReadonlyMap<number, number[]>, scale: number): number[] | null {
  const needed = lineStyle !== undefined && !(lineStyle >= 0);
  const list0 = needed ? (dashes.get(lineStyle!) ?? []) : [];
  const got = wasm.call(43, [needed ? 1 : 0, scale, [...list0]]);
  return got === NO_WASM ? dashPatternTs(lineStyle, dashes, scale) : (got as number[] | null);
}

/** dashPattern in TypeScript (the module's operation 43 is the same steps, rust/src/path_text.rs). */
export function dashPatternTs(lineStyle: number | undefined, dashes: ReadonlyMap<number, number[]>, scale: number): number[] | null {
  if (lineStyle === undefined || lineStyle >= 0) return null;
  const list0 = dashes.get(lineStyle) ?? [];
  // An odd-length list is repeated, as SVG does, so the dash and gap alternation stays exact.
  const list = list0.length % 2 === 1 ? [...list0, ...list0] : list0;
  const pattern = list.map((d) => d * PAPER_INCH_MM * scale);
  if (!pattern.every((d) => Number.isFinite(d) && d >= 0) || !pattern.some((d) => d > 0)) return null;
  return pattern;
}

/** The most dash cycles a line is cut into; a longer one (or one of infinite length) is drawn solid, as cutting it would not end. */
const MAX_DASH_CYCLES = 1_000_000;

/** Splits an open polyline into the runs drawn by a dash, gap, dash, ... pattern starting on. */
function dashPolyline(pts: Pt[], pattern: number[]): Pt[][] {
  let total = 0;
  for (let s = 0; s + 1 < pts.length; s++) total += Math.hypot(pts[s + 1].x - pts[s].x, pts[s + 1].y - pts[s].y);
  let cycle = 0;
  for (const d of pattern) cycle += d;
  if (total === Infinity || total / cycle > MAX_DASH_CYCLES) return [pts];
  const runs: Pt[][] = [];
  let run: Pt[] = [pts[0]];
  let on = true;
  let i = 0;
  let left = pattern[0];
  for (let s = 0; s + 1 < pts.length; s++) {
    const a = pts[s];
    const b = pts[s + 1];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    let t = 0;
    while (len - t > left) {
      t += left;
      const p = { x: a.x + ((b.x - a.x) * t) / len, y: a.y + ((b.y - a.y) * t) / len };
      if (on) {
        run.push(p);
        runs.push(run);
        run = [];
      } else {
        run = [p];
      }
      on = !on;
      i = (i + 1) % pattern.length;
      left = pattern[i];
    }
    left -= len - t;
    if (on) run.push(b);
  }
  if (on && run.length > 1) runs.push(run);
  return runs;
}

/** The dash runs of a polyline as one path. A closed shape repeats its first point. */
export function dashedSvg(points: Pt[], closed: boolean, pattern: number[], pen: Pen): string | null {
  if (points.length < 2) return null;
  const pts = closed ? [...points, points[0]] : points;
  const d = dashPolyline(pts, pattern)
    .map((run) => pathData(run, false))
    .filter((part): part is string => part !== null)
    .join(" ");
  return d === "" ? null : `<path d="${d}" ${strokeOf(pen)}/>`;
}

/** The most points an arc is sampled with. */
const MAX_ARC_SAMPLES = 65536;

/** Points along an arc or full ellipse, at most half a degree apart. */
function arcSamples(c: Pt, rx: number, ry: number, a0: number, sweep: number): Pt[] {
  const n0 = Math.max(ARC_SAMPLES, Math.ceil(Math.abs(sweep) * 2));
  // a sweep of more than MAX_ARC_SAMPLES / 2 degrees goes round the same ellipse again and again: it is cut at that
  const n = n0 > MAX_ARC_SAMPLES ? MAX_ARC_SAMPLES : n0;
  const pts: Pt[] = [];
  for (let i = 0; i <= n; i++) pts.push(arcPoint(c, rx, ry, a0 + (sweep * i) / n));
  return pts;
}

function arcSvg(s: Shape, look: Look, dash: number[] | null): string | null {
  const c = s.center;
  if (!c || s.rx === undefined || s.ry === undefined) return null;
  const rx = Math.abs(s.rx);
  const ry = Math.abs(s.ry);
  const a0 = s.startAngle ?? 0;
  const sweep = s.sweepAngle ?? 0;
  const { pen, fill } = look;
  if (Math.abs(sweep) >= 360) {
    // a whole circle or ellipse: filled, and outlined as dashes when the line is dashed
    const ellipse = `cx="${num(c.x)}" cy="${num(-c.y)}" rx="${num(rx)}" ry="${num(ry)}"`;
    const filled = (fill && rx > 0 && ry > 0 ? `<ellipse ${ellipse} ${fillOf(fill)}/>` : "") + look.hatch;
    if (!pen) return filled || null;
    if (dash) return filled + (dashedSvg(arcSamples(c, rx, ry, a0, sweep), false, dash, pen) ?? "");
    return `${filled}<ellipse ${ellipse} ${strokeOf(pen)}/>`;
  }
  if (!pen || sweep === 0) return null;
  if (dash) return dashedSvg(arcSamples(c, rx, ry, a0, sweep), false, dash, pen);
  const start = arcPoint(c, rx, ry, a0);
  const end = arcPoint(c, rx, ry, a0 + sweep);
  // Negating y mirrors the sense of rotation: a positive (counter-clockwise) world sweep
  // is a negative-angle sweep in SVG, hence sweep-flag 0. large-arc = |sweep| > 180.
  const largeArc = Math.abs(sweep) > 180 ? 1 : 0;
  const sweepFlag = sweep > 0 ? 0 : 1;
  const d =
    `M${num(start.x)} ${num(-start.y)} A${num(rx)} ${num(ry)} 0 ${largeArc} ${sweepFlag} ` +
    `${num(end.x)} ${num(-end.y)}`;
  return `<path d="${d}" ${strokeOf(pen)}/>`;
}

/** A text's lines, in its own font (then Arial) and style. */
function textSvg(s: Shape, fill: string, fonts: readonly string[]): string | null {
  const laid = textBaselines(s);
  if (laid) {
    const anchor = laid.hAlign === 2 ? "middle" : laid.hAlign === 3 ? "end" : "start";
    const turn = (p: Pt) => (laid.angle ? ` transform="rotate(${num(-laid.angle)} ${num(p.x)} ${num(-p.y)})"` : "");
    const family = familyOf(s, fonts);
    const style =
      (s.bold ? ` font-weight="bold"` : "") + (s.italic ? ` font-style="italic"` : "") + (s.underline ? ` text-decoration="underline"` : "");
    return laid.lines
      .map(
        ({ text, at }) =>
          `<text x="${num(at.x)}" y="${num(-at.y)}"${turn(at)} font-size="${num(laid.size)}" ` +
          `font-family="${family}"${style} text-anchor="${anchor}" fill="${fill}" stroke="none">${xmlEscape(text)}</text>`,
      )
      .join("");
  }
  const b = s.bbox;
  if (!b) return null;
  const h = (b.y1 - b.y0) || 1;
  const lines = (s.text ?? "").split(/\r\n|\r|\n/);
  const size = (h / Math.max(1, lines.length)) * 0.8;
  const tspans = lines
    .map((line, i) => `<tspan x="${num(b.x0)}" y="${num(-b.y1 + size * (i + 1))}">${xmlEscape(line)}</tspan>`)
    .join("");
  return `<text font-size="${num(size)}" font-family="${familyOf(s, fonts)}" fill="${fill}" stroke="none">${tspans}</text>`;
}

/** The font family of a text: its own font by name, then the fixed family as the fallback. */
function familyOf(s: Shape, fonts: readonly string[]): string {
  const name = s.fontIndex === undefined ? undefined : fonts[s.fontIndex];
  return name ? `'${xmlEscape(name.replace(/'/g, ""))}', ${FONT_FAMILY}` : FONT_FAMILY;
}

/**
 * A picture: its data is written once, in the document's defs, as an `image` the size of its box at the origin, and
 * each place of it is a `use` of that image, with both `href` (SVG 2) and `xlink:href` (SVG 1.1). The same picture
 * at the same size is one element, so a picture placed more than once keeps one copy of its data. Without `paints`
 * (no defs to put it in) the picture is written in place.
 */
function imageSvg(s: Shape, paints: Paints | null): string | null {
  const b = s.bbox;
  if (!b || !s.image || s.image.length === 0) return null;
  const mime = xmlEscape(s.imageMime ?? sniffMime(s.image));
  const data = `data:${mime};base64,${toBase64(s.image)}`;
  const corners = turnedCorners(s);
  if (corners) return turnedImage(corners, data, paints);
  const w = num(b.x1 - b.x0);
  const h = num(b.y1 - b.y0);
  if (!paints) {
    return (
      `<image x="${num(b.x0)}" y="${num(-b.y1)}" width="${w}" height="${h}" ` +
      `preserveAspectRatio="none" href="${data}" xlink:href="${data}"/>`
    );
  }
  const key = `picture|${w}|${h}|${data}`;
  let id = paints.ids.get(key);
  if (id === undefined) {
    id = uniqueId("picture", paints.used);
    paints.ids.set(key, id);
    paints.defs.push(`<image id="${id}" x="0" y="0" width="${w}" height="${h}" preserveAspectRatio="none" xlink:href="${data}"/>`);
  }
  return `<use x="${num(b.x0)}" y="${num(-b.y1)}" href="#${id}" xlink:href="#${id}"/>`;
}

/** A picture turned or mirrored in its box (a placed PDF page): one image a unit square, stretched over its corners. */
function turnedImage([bl, , tr, tl]: readonly Pt[], data: string, paints: Paints | null): string {
  const at = `transform="matrix(${[tr.x - tl.x, tl.y - tr.y, bl.x - tl.x, tl.y - bl.y, tl.x, -tl.y].map(precise).join(" ")})"`;
  const image = (id: string): string => `<image ${id}x="0" y="0" width="1" height="1" preserveAspectRatio="none" xlink:href="${data}"`;
  if (!paints) return `${image("")} href="${data}" ${at}/>`;
  const key = `picture|turned|${data}`;
  let id = paints.ids.get(key);
  if (id === undefined) {
    id = uniqueId("picture", paints.used);
    paints.ids.set(key, id);
    paints.defs.push(`${image(`id="${id}" `)}/>`);
  }
  return `<use ${at} href="#${id}" xlink:href="#${id}"/>`;
}

function sniffMime(b: Uint8Array): string {
  return b[0] === 0xff && b[1] === 0xd8 ? "image/jpeg" : "image/png";
}

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/** Base64 without Buffer or btoa; output is built in chunks to keep string ropes small. */
function toBase64(bytes: Uint8Array): string {
  const parts: string[] = [];
  let chunk = "";
  const full = bytes.length - (bytes.length % 3);
  for (let i = 0; i < full; i += 3) {
    const v = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
    chunk += B64[v >> 18] + B64[(v >> 12) & 63] + B64[(v >> 6) & 63] + B64[v & 63];
    if (chunk.length >= 0x10000) {
      parts.push(chunk);
      chunk = "";
    }
  }
  const rest = bytes.length - full;
  if (rest === 1) {
    const v = bytes[full] << 16;
    chunk += B64[v >> 18] + B64[(v >> 12) & 63] + "==";
  } else if (rest === 2) {
    const v = (bytes[full] << 16) | (bytes[full + 1] << 8);
    chunk += B64[v >> 18] + B64[(v >> 12) & 63] + B64[(v >> 6) & 63] + "=";
  }
  parts.push(chunk);
  return parts.join("");
}

function viewBox(b: BBox): string {
  const w = b.x1 - b.x0;
  const h = b.y1 - b.y0;
  const pad = Math.max(w, h, 1) * 0.02;
  return [b.x0 - pad, -b.y1 - pad, w + 2 * pad, h + 2 * pad].map((v) => num(v)).join(" ");
}

/** Up to 3 decimals, trailing zeros stripped. */
export function num(v: number): string {
  if (!Number.isFinite(v)) return "0";
  let s = v.toFixed(3);
  if (s.includes(".")) s = s.replace(/0+$/, "").replace(/\.$/, "");
  return s === "-0" ? "0" : s;
}

// XML 1.0 forbids these control characters even as character references.
const INVALID_XML_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g;

export function xmlEscape(s: string): string {
  return s
    .replace(INVALID_XML_CHARS, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function sanitizeId(name: string): string {
  return name.replace(/[^A-Za-z0-9_-]/g, "_") || "layer";
}

/**
 * Each used set's next number to try for each base. Ids are never released, so every number below a base's cursor is
 * taken: the cursor saves walking from 2 each time (a thousand clips was a million steps), the same ids in the same order.
 */
const nextIds = new WeakMap<Set<string>, Map<string, number>>();

export function uniqueId(base: string, used: Set<string>): string {
  if (!used.has(base)) {
    used.add(base);
    return base;
  }
  let next = nextIds.get(used);
  if (!next) {
    next = new Map();
    nextIds.set(used, next);
  }
  let n = next.get(base) ?? 2;
  while (used.has(`${base}-${n}`)) n++;
  const id = `${base}-${n}`;
  used.add(id);
  next.set(base, n + 1);
  return id;
}
