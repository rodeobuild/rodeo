// SVG export of design layers. Document coordinates are y-up and SVG is y-down,
// so every y is negated. Geometry stays in world millimetres, whatever the document's units.

import { drawsPen, fillPatternBits, mixByBits } from "@rodeo.build/vwx/attrs";
import { childrenByParent, holesOf, isHoleOf } from "@rodeo.build/vwx/holes";
import { textBaselines } from "@rodeo.build/vwx/geometry";
import { arcPoint, findLayer, shownBounds, unionBounds } from "@rodeo.build/vwx/bounds";
import { markerPaths } from "@rodeo.build/vwx/markers";
import { placedPlanLines } from "@rodeo.build/vwx/planLines";
import { applyAffine, composeAffine } from "@rodeo.build/vwx/encode";
import { mapShape, withContainers } from "@rodeo.build/vwx/model";
import { shadowOffset } from "@rodeo.build/vwx/shadow";
import { textFillCorners, textIsFilled } from "@rodeo.build/vwx/vwxTextFill";
import { joinParts } from "@rodeo.build/codecs";
import { hatchStrokes } from "@rodeo.build/vwx/hatchLines";
import type { Affine, Attributes, BBox, ClassInfo, Clip, DropShadow, FillMapping, GradientStop, HatchFill, LayerInfo, LineType, ObjectInfo, Pt, Shape, StyleOverride, VwxDocument } from "@rodeo.build/vwx/types";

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
 * Standalone SVG document of the given layers, in the order given. Each layer is an
 * Inkscape layer group holding one <g data-class> per class. Objects of hidden classes
 * are skipped; grayed classes are drawn at 30% opacity. Dashed line types become explicit
 * dash geometry in document units (see dashPattern), and line markers keep their paper size
 * the same way. Fills are what the canvas paints (a solid fill is the fill background colour, a
 * hatch its ground, a bitmap pattern the mix of its two colours) and a line is as thick as its weight
 * says on paper, in drawing units: both match Export PDF. Objects inside a viewport are cropped to its box with a clipPath; a plan
 * viewport's design layers are carried onto the sheet. Drop shadows are blurred copies of
 * what the export draws (outlines and text), made by a filter on the objects that cast one.
 */
export function exportSvg(doc: VwxDocument, layerIds: string[]): string {
  return exportSvgParts(doc, layerIds).join("");
}

/** The SVG document in pieces, which join to the text exportSvg gives; a big drawing's file is written from these. */
export function exportSvgParts(doc: VwxDocument, layerIds: string[]): string[] {
  const layers = doc.layers();
  const classes = new Map(doc.classes().map((c): [number, ClassInfo] => [c.index, c]));
  const lineTypes = new Map(doc.lineTypes().map((t): [number, LineType] => [t.style, t]));
  const usedIds = new Set<string>();
  const boxes: BBox[] = [];
  const clips = new Map<string, ClipDef>();
  const filters: string[] = [];
  const paints: Paints = {
    ids: new Map(),
    defs: [],
    used: usedIds,
    stops: new Map(doc.resources().flatMap((r): [number, GradientStop[]][] => (r.kind === "gradient" && r.gradient && r.gradient.length > 0 ? [[r.index, r.gradient]] : []))),
  };
  const groups: string[][] = [];

  for (const layerId of layerIds) {
    const layer = findLayer(layers, layerId);
    const id = uniqueId(sanitizeId(layer.name), usedIds);
    const label = layer.title ? `${layer.name} (${layer.title})` : layer.name;
    const body = renderLayer(doc, layer, classes, lineTypes, boxes, clips, filters, usedIds, paints);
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
  doc: VwxDocument,
  layer: LayerInfo,
  classes: Map<number, ClassInfo>,
  lineTypes: Map<number, LineType>,
  boxes: BBox[],
  clips: Map<string, ClipDef>,
  filters: string[],
  usedIds: Set<string>,
  paints: Paints,
): string[] {
  const byClass = new Map<number, { name: string; grayed: boolean; frags: Frag[] }>();
  // sections and details draw from their caches, which their data visualisations can restyle
  const styles = layer.kind === "sheet" ? doc.viewportStyles(layer.id) : null;
  const hatches = hatchesOf(doc);
  const ownObjects = doc.objects(layer.id);
  const ownKids = childrenByParent(ownObjects);
  for (const obj of ownObjects) {
    const shape = obj.shape;
    if (!shape && !obj.planLines) continue;
    const style = styles?.get(obj.id);
    const lineStyle = style?.lineStyle ?? obj.attrs?.lineStyle;
    const cls = classes.get(obj.classIndex);
    if (withContainers(cls?.visibility ?? "visible", obj, (i) => classes.get(i)?.visibility) === "hidden") continue;
    if (!shape) {
      // a mesh, as Top/Plan shows it: its plan lines in its pen
      const pen = lookOf(doc, obj, style, layer.scale, hatches, false, [], (s) => s, (f) => f, null).pen;
      const plan = pen ? planLinesSvg(obj, pen, null) : null;
      if (!plan) continue;
      let group = byClass.get(obj.classIndex);
      if (!group) {
        group = { name: cls?.name ?? obj.className, grayed: cls?.visibility === "grayed", frags: [] };
        byClass.set(obj.classIndex, group);
      }
      boxes.push(plan.box);
      group.frags.push({ svg: obj.clip ? cropped(plan.svg, obj.clip, clips, usedIds) : plan.svg, shadow: undefined, perInch: PAPER_INCH_MM * layer.scale, box: plan.box });
      continue;
    }
    const look = lookOf(doc, obj, style, layer.scale, hatches, obj.parentId !== null && isHoleOf(obj, doc.object(obj.parentId)), holesOf(obj, ownKids.get(obj.id)), (s) => s, (f) => f, paints);
    if (!look.pen && !look.fill && shape.kind !== "text" && shape.kind !== "image") continue;
    const dash = dashPattern(lineStyle, lineTypes, layer.scale);
    const outline = shapeSvg(shape, look, dash, doc.fonts(), paints);
    if (outline === null) continue;
    const frag = outline + (look.pen ? markersSvg(obj, shape, look.pen, layer.scale) : "");
    let group = byClass.get(obj.classIndex);
    if (!group) {
      group = { name: cls?.name ?? obj.className, grayed: cls?.visibility === "grayed", frags: [] };
      byClass.set(obj.classIndex, group);
    }
    const b = shownBounds(shape, obj.clip);
    if (b) boxes.push(b);
    const svg = obj.clip ? cropped(frag, obj.clip, clips, usedIds) : frag;
    group.frags.push({ svg, shadow: obj.shadow, perInch: PAPER_INCH_MM * layer.scale, box: b });
  }
  // plan viewports draw the design layers they list, and design-layer viewports the layers they
  // show, with their own class visibility
  for (const vp of doc.viewports(layer.id)) {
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
      for (const obj of shownObjects) {
        // a data visualisation can change the pen
        const style = vp.styles?.get(obj.id);
        const lineStyle = style?.lineStyle ?? obj.attrs?.lineStyle;
        if (!obj.shape) continue;
        const cls = classes.get(obj.classIndex);
        const own = vpClasses.get(obj.classIndex) ?? cls?.visibility ?? "visible";
        const visibility = withContainers(own, obj, (i) => vpClasses.get(i) ?? classes.get(i)?.visibility);
        if (visibility === "hidden") continue;
        const shape = mapShape(obj.shape, m);
        // a gradient's layout is in the drawing's own coordinates, so a viewport's objects keep the flat colour
        const look = lookOf(doc, obj, style, paper, hatches, obj.parentId !== null && isHoleOf(obj, doc.object(obj.parentId)), holesOf(obj, kids.get(obj.id)), (s) => mapShape(s, m), (f) => mapFill(f, m), null);
        if (!look.pen && !look.fill && shape.kind !== "text" && shape.kind !== "image") continue;
        const outline = shapeSvg(shape, look, dashPattern(lineStyle, lineTypes, paper), doc.fonts(), paints);
        if (outline === null) continue;
        const frag = outline + (look.pen ? markersSvg(obj, shape, look.pen, paper) : "");
        let group = byClass.get(obj.classIndex);
        if (!group) {
          group = { name: cls?.name ?? obj.className, grayed: cls?.visibility === "grayed", frags: [] };
          byClass.set(obj.classIndex, group);
        }
        const grayed = (visibility === "grayed" || shown.visibility === "grayed" || hostVisibility === "grayed") && !group.grayed;
        const faded = grayed ? `<g opacity="${GRAYED_OPACITY}">${frag}</g>` : frag;
        const svg = crop ? cropped(faded, crop, clips, usedIds) : faded;
        const b = shownBounds(shape, crop);
        if (b) boxes.push(b);
        group.frags.push({ svg, shadow: obj.shadow, perInch: PAPER_INCH_MM * paper, box: b });
      }
    }
  }
  const out: string[] = [];
  for (const g of byClass.values()) {
    const opacity = g.grayed ? ` opacity="${GRAYED_OPACITY}"` : "";
    out.push(`<g data-class="${xmlEscape(g.name)}"${opacity}>`);
    for (const piece of shadowed(doc, g.frags, filters, usedIds)) out.push(piece);
    out.push("</g>");
  }
  return out;
}

/**
 * Frags joined, each run of consecutive ones with the same shadow (the parts of one plug-in or
 * group) in a group that casts it once, so overlapping parts don't darken it twice.
 */
function shadowed(doc: VwxDocument, frags: Frag[], filters: string[], usedIds: Set<string>): string[] {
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
    if (shadow && box) out.push(`<g filter="url(#${shadowFilter(doc, shadow, perInch, box, filters, usedIds)})">`);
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
function shadowFilter(doc: VwxDocument, s: DropShadow, perInch: number, box: BBox, filters: string[], usedIds: Set<string>): string {
  const id = uniqueId("shadow", usedIds);
  const v = shadowOffset(s, perInch);
  const sigma = (s.blur * perInch) / 2;
  const reach = Math.hypot(v.x, v.y) + 3 * sigma;
  const region = `x="${num(box.x0 - reach)}" y="${num(-box.y1 - reach)}" width="${num(box.x1 - box.x0 + 2 * reach)}" height="${num(box.y1 - box.y0 + 2 * reach)}"`;
  filters.push(
    `<filter id="${id}" filterUnits="userSpaceOnUse" ${region} color-interpolation-filters="sRGB">` +
      `<feGaussianBlur in="SourceAlpha" stdDeviation="${num(sigma)}"/>` +
      `<feOffset dx="${num(v.x)}" dy="${num(-v.y)}" result="blur"/>` +
      `<feFlood flood-color="${xmlEscape(doc.color(s.color))}" flood-opacity="${num(s.opacity / 100)}"/>` +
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

/** The hatch resources, by resource index: each one's ground colour and its line families. */
function hatchesOf(doc: VwxDocument): Map<number, HatchFill> {
  return new Map(doc.resources().flatMap((r): [number, HatchFill][] => (r.hatch ? [[r.index, r.hatch]] : [])));
}

/** A fill mapping laid by an affine (a viewport's placement): its origin and axis points mapped, the rest kept. */
function mapFill(f: FillMapping, m: Affine): FillMapping {
  return { ...f, origin: applyAffine(m, f.origin), u: applyAffine(m, f.u), v: applyAffine(m, f.v) };
}

/**
 * What `obj` draws with, as the canvas does: a line `lineWeight` mils thick on paper (`scale` times
 * that in the drawing, never thinner than a hairline), and a solid fill in its fill background
 * colour, a hatch in its ground and a bitmap pattern in the mix of its two colours. A data
 * visualisation's `style` changes them; a wireframe solid and a hole of a polyline are not filled.
 */
function lookOf(
  doc: VwxDocument,
  obj: ObjectInfo,
  style: StyleOverride | undefined,
  scale: number,
  hatches: ReadonlyMap<number, HatchFill>,
  hole: boolean,
  holes: readonly ObjectInfo[],
  place: (s: Shape) => Shape,
  placeFill: (f: FillMapping) => FillMapping,
  paints: Paints | null,
): Look {
  const base = obj.attrs;
  const a: Attributes | null = base ? { ...base, fillPattern: obj.wireframe ? 0 : (style?.fillPattern ?? base.fillPattern), lineStyle: style?.lineStyle ?? base.lineStyle } : null;
  const ink = xmlEscape(style?.pen ?? (a ? doc.color(a.penFore) : DEFAULT_STROKE));
  const pen: Pen | null = drawsPen(a)
    ? { color: ink, width: Math.max(a ? a.lineWeight * MM_PER_MIL : 0, MIN_LINE_MM) * scale, opacity: a ? Math.min(1, Math.max(0, a.penOpacity / 100)) : 1 }
    : null;
  let fill: Fill | null = null;
  let hatch = "";
  if (a && a.fillPattern !== 0 && !hole && a.fillOpacity > 0) {
    const lines = a.fillPattern < 0 ? hatches.get(-a.fillPattern) : undefined;
    const ground = lines?.background;
    const bits = a.fillPattern > 1 ? fillPatternBits(a.fillPattern) : null;
    const back = style?.fillBack ?? doc.color(a.fillBack);
    // a picture fill paints its picture's average colour, not the object's own background (which these files leave black)
    const picture = a.fillPattern < 0 && !lines ? doc.pictureFill(-a.fillPattern) : null;
    const color = ground !== undefined ? doc.color(ground) : picture ?? (bits ? mixByBits(style?.fillFore ?? doc.color(a.fillFore), back, bits) : back);
    const open = holes.flatMap((h) => (h.shape && "points" in h.shape ? [place(h.shape).points] : []));
    // a picture fill tiles its picture at the object's fill mapping, and a gradient fill with its layout is the
    // gradient element; a flat colour is the fallback
    const tile = paints && a.fillPattern < 0 && !lines && obj.fillMap ? picturePaint(paints, doc, -a.fillPattern, placeFill(obj.fillMap)) : null;
    const paint = tile ?? (paints && a.fillPattern < 0 && obj.fillMap ? gradientPaint(paints, -a.fillPattern, obj.fillMap) : null);
    fill = { color: xmlEscape(color), opacity: Math.min(1, a.fillOpacity / 100), holes: open, ...(paint ? { paint } : {}) };
    const rings = obj.shape ? fillRings(place(obj.shape), open) : null;
    if (lines && rings) {
      // the hatch's lines, in the object's fill mapping (a viewport's mapped with it) at the layer's scale on a page hatch
      const map = obj.fillMap ? placeFill(obj.fillMap) : undefined;
      const k = lines.page ? scale : (obj.patternScale ?? 1);
      hatch = hatchLinesSvg(doc, lines, rings, map, k, scale, Math.min(1, a.fillOpacity / 100));
    }
  }
  // a text on a layer with a fill is painted over its frame in the fill's back colour, as the canvas paints it
  const text = obj.shape?.kind === "text" && a && a.fillOpacity > 0 && textIsFilled(a.fillPattern, obj.parentId !== null) ? textFillCorners(place(obj.shape)) : null;
  const textFill = a && text ? { corners: text, fill: { color: xmlEscape(style?.fillBack ?? doc.color(a.fillBack)), opacity: Math.min(1, a.fillOpacity / 100), holes: [] } } : null;
  return { pen, fill, ink, hatch, ...(textFill ? { textFill } : {}) };
}

/**
 * The url of the gradient element for a gradient resource laid by `map`, made the first time it is asked
 * for. A linear gradient runs from the map's origin to its u end; a radial one is centred on the origin and
 * reaches u (its v axis is not drawn). Null when the gradient has no stops or no length: the flat colour is used.
 */
/** The colour half way between two #rrggbb colours; a colour that is not one is taken as the first. */
function halfway(a: string, b: string): string {
  if (!/^#[0-9a-f]{6}$/i.test(a) || !/^#[0-9a-f]{6}$/i.test(b)) return a;
  const x = parseInt(a.slice(1), 16);
  const y = parseInt(b.slice(1), 16);
  const ch = (k: number): number => Math.round((((x >> k) & 255) + ((y >> k) & 255)) / 2);
  return `#${((ch(16) << 16) | (ch(8) << 8) | ch(0)).toString(16).padStart(6, "0")}`;
}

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
    const o = map.origin;
    const u = map.u;
    const geometry = linear
      ? `x1="${num(o.x)}" y1="${num(-o.y)}" x2="${num(u.x)}" y2="${num(-u.y)}"`
      : `cx="${num(o.x)}" cy="${num(-o.y)}" r="${num(length)}"`;
    // the stops in order of position, each clamped to 0..1. SVG has no midpoint, so an uneven one is kept as a stop of
    // its own where the half-way blend sits, in the mix of the two colours, as the canvas draws it (app/renderer.ts)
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
    paints.defs.push(`<${tag} id="${id}" gradientUnits="userSpaceOnUse" ${geometry}>${list}</${tag}>`);
  }
  return `url(#${id})`;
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
 * A mesh as Top/Plan draws it: its plan lines (ObjectInfo.planLines, four numbers a line) as one unfilled
 * path in `pen`, a line that starts where the last one ended carrying it on; mapped by `m` (a viewport's
 * placing) when given. Null when it has none. The PDF writer draws the same lines (planItems).
 */
function planLinesSvg(obj: ObjectInfo, pen: Pen, m: Affine | null): { svg: string; box: BBox } | null {
  const lines = placedPlanLines(obj);
  if (!lines || lines.length < 4) return null;
  const at = (x: number, y: number): Pt => (m ? applyAffine(m, { x, y }) : { x, y });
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
    const a = at(lines[i], lines[i + 1]);
    const b = at(lines[i + 2], lines[i + 3]);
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

function shapeSvg(s: Shape, look: Look, dash: number[] | null, fonts: readonly string[] = [], paints?: Paints): string | null {
  switch (s.kind) {
    case "line":
    case "rect":
    case "polygon":
    case "polyline": {
      // the fill under the outline, as the canvas paints them; a polyline with holes fills round them
      const fills = s.kind === "rect" || s.closed || (s.kind !== "line" && s.points.length > 2);
      const filled = (look.fill && fills ? shapeFill(s.points, look.fill) : "") + (fills ? look.hatch : "");
      let outline: string | null = null;
      if (look.pen) {
        if (s.hidden) {
          const d = visiblePathData(s.points, s.hidden, s.closed);
          outline = d === null ? null : `<path d="${d}" ${strokeOf(look.pen)}/>`;
        } else if (dash) outline = dashedSvg(s.points, s.closed, dash, look.pen);
        else {
          const d = pathData(s.points, s.closed);
          outline = d === null ? null : `<path d="${d}" ${strokeOf(look.pen)}/>`;
        }
      }
      return filled + (outline ?? "") || null;
    }
    case "arc":
      return arcSvg(s, look, dash);
    case "text": {
      const under = look.textFill ? shapeFill(look.textFill.corners, look.textFill.fill) : "";
      const chars = textSvg(s, look.ink, fonts);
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
function hatchLinesSvg(
  doc: VwxDocument,
  hatch: HatchFill,
  rings: Pt[][],
  map: FillMapping | undefined,
  k: number,
  scale: number,
  opacity: number,
): string {
  let out = "";
  for (const { family, segments } of hatchStrokes(hatch, map, rings, k)) {
    const d = segments.map(([p, q]) => `M${num(p.x)} ${num(-p.y)}L${num(q.x)} ${num(-q.y)}`).join("");
    const width = Math.max(family.weight * MM_PER_MIL, MIN_LINE_MM) * scale;
    out += `<path d="${d}" fill="none" stroke="${xmlEscape(doc.color(family.color))}" stroke-width="${num(width)}"${opacity < 1 ? ` stroke-opacity="${num(opacity)}"` : ""}/>`;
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
function markersSvg(obj: ObjectInfo, shape: Shape, pen: Pen, scale: number): string {
  if (!obj.markers) return "";
  const at = (p: Pt) => `${num(p.x)} ${num(-p.y)}`;
  return markerPaths(shape, obj.markers, PAPER_INCH_MM * scale)
    .map((m) => {
      if (m.kind === "polygon") return `<path d="M${m.points.map(at).join(" L")} Z" fill="${pen.color}" stroke="none"/>`;
      if (m.kind === "circle") return `<circle cx="${num(m.center.x)}" cy="${num(-m.center.y)}" r="${num(m.r)}" fill="${pen.color}" stroke="none"/>`;
      return `<path d="M${at(m.a)} L${at(m.b)}" ${strokeOf(pen)}/>`;
    })
    .join("");
}

function pathData(points: Pt[], closed: boolean): string | null {
  if (points.length < 2) return null;
  const d = "M" + points.map((p) => `${num(p.x)} ${num(-p.y)}`).join(" L");
  return closed ? `${d} Z` : d;
}

/** Path data for the edges of a polyline that are not hidden, one subpath per run. */
function visiblePathData(points: Pt[], hidden: number[], closed: boolean): string | null {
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
function dashPattern(
  lineStyle: number | undefined,
  lineTypes: Map<number, LineType>,
  scale: number,
): number[] | null {
  if (lineStyle === undefined || lineStyle >= 0) return null;
  const dashes = lineTypes.get(lineStyle)?.dashes ?? [];
  // An odd-length list is repeated, as SVG does, so the dash and gap alternation stays exact.
  const list = dashes.length % 2 === 1 ? [...dashes, ...dashes] : dashes;
  const pattern = list.map((d) => d * PAPER_INCH_MM * scale);
  if (!pattern.every((d) => Number.isFinite(d) && d >= 0) || !pattern.some((d) => d > 0)) return null;
  return pattern;
}

/** Splits an open polyline into the runs drawn by a dash, gap, dash, ... pattern starting on. */
function dashPolyline(pts: Pt[], pattern: number[]): Pt[][] {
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
function dashedSvg(points: Pt[], closed: boolean, pattern: number[], pen: Pen): string | null {
  if (points.length < 2) return null;
  const pts = closed ? [...points, points[0]] : points;
  const d = dashPolyline(pts, pattern)
    .map((run) => pathData(run, false))
    .filter((part): part is string => part !== null)
    .join(" ");
  return d === "" ? null : `<path d="${d}" ${strokeOf(pen)}/>`;
}

/** Points along an arc or full ellipse, at most half a degree apart. */
function arcSamples(c: Pt, rx: number, ry: number, a0: number, sweep: number): Pt[] {
  const n = Math.max(ARC_SAMPLES, Math.ceil(Math.abs(sweep) * 2));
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
function imageSvg(s: Shape, paints?: Paints): string | null {
  const b = s.bbox;
  if (!b || !s.image || s.image.length === 0) return null;
  const mime = xmlEscape(s.imageMime ?? sniffMime(s.image));
  const data = `data:${mime};base64,${toBase64(s.image)}`;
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
function num(v: number): string {
  if (!Number.isFinite(v)) return "0";
  let s = v.toFixed(3);
  if (s.includes(".")) s = s.replace(/0+$/, "").replace(/\.$/, "");
  return s === "-0" ? "0" : s;
}

// XML 1.0 forbids these control characters even as character references.
const INVALID_XML_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g;

function xmlEscape(s: string): string {
  return s
    .replace(INVALID_XML_CHARS, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function sanitizeId(name: string): string {
  return name.replace(/[^A-Za-z0-9_-]/g, "_") || "layer";
}

function uniqueId(base: string, used: Set<string>): string {
  let id = base;
  for (let n = 2; used.has(id); n++) id = `${base}-${n}`;
  used.add(id);
  return id;
}
