// SVG import, the reading side (no DOM, so it runs under Node too). parseSvg reads an SVG document
// into a DxfDrawing, so an SVG draws through the same path as a DXF or a DGN: each fill becomes a
// `fill` entity of its rings, each outline a `polyline` or `arc` in its stroke colour, and each run of
// text a `text` shape. Coordinates are the root's user units (the viewBox, or the width and height
// in px when there is none), with the y axis flipped so the drawing is upright; mmPerUnit gives the
// millimetres per unit. parseSvgReport also returns the notes: what was approximated or not drawn.
//
// Read: the root's width, height, viewBox and preserveAspectRatio (`none` stretches, any other value
// scales uniformly and ignores the alignment); nested svg, g, a, switch (the first child that applies),
// symbol and use (href and xlink:href, with x, y, width and height), defs (not drawn); path (every
// command, arcs converted from endpoint to centre form); rect (rx and ry), circle, ellipse, line,
// polyline, polygon; text with tspan (x, y, dx, dy, rotate, text-anchor, font-size); transform lists
// (matrix, translate, scale, rotate about a centre, skewX, skewY); presentation attributes, the style
// attribute, and <style> sheets. Sheets handle element, .class, #id, attribute and compound selectors
// (tag.class, tag#id) in comma lists, joined by the descendant (a space) or child (>) combinator, matched
// against the element's ancestors in the document with specificity the sum of the parts. Not handled,
// counted in the notes: sibling combinators (+ and ~), pseudo-classes and pseudo-elements, at-rules
// (@media, @import), and `!important` precedence (the declaration is taken as written). Inkscape layers
// name their entities' layer, and the top-level groups of an Illustrator file do too; elsewhere the layer
// is "0".
//
// Gradients: a gradient fill is laid as a Rodeo gradient (`gradient` on its fill entity), a linear one from
// its start to its end and a radial one from its centre to its radius, with the stops' colours and opacities;
// its colour is the middle stop's, the fallback. A gradient on a stroke or text takes the middle stop's colour.
// Approximated: a focal point is not drawn (the centre is used), a spread of reflect or repeat is padded, a
// radial ellipse is drawn as a circle of its x radius; a pattern fill is not drawn; a nonzero fill with holes
// is drawn even-odd; a clip-path is cut to a clipPath of one rect in user units (the box cut), and to any other
// clipPath's region (its shapes' outlines, each by its clip-rule, unioned, with objectBoundingBox units, nested
// clip-paths and transforms), the region cut by emfClip.ts; a clip-path to a text, or a reference that is not a
// clipPath, is drawn unclipped; a picture under a region clip is drawn whole; a mask is ignored (its content is drawn unmasked); a group's opacity
// is carried onto each shape in it (overlapping shapes in a see-through group show through each other);
// text runs with no x are not measured (their position is the last one).
// Pictures: an `image` with a data URL, or with a file name whose picture was given beside the SVG
// (the `images` map, by upper-case base name, as DXF's IMAGE reads them), is a `picture` entity on the
// corners of its placed rectangle after every transform, the way DXF's IMAGE is. preserveAspectRatio
// fits the picture's pixel size (read from its header) into the box; `slice` clips it to the box. A
// picture that is not given is drawn as its outline, its name listed in missingImages, and counted in
// `skipped`. An SVG picture (image/svg+xml) is not a raster, so it is drawn as its outline too.
// Entities the DOCTYPE declares (`<!ENTITY name "value">`) are expanded in the text before it is read,
// so an entity that holds markup adds its elements; external and parameter entities are not read.
//
// Not drawn, counted in `skipped`: foreignObject, and every element this reader does not know.
// A marker, a filter and an animation are not drawn or played.
//
// SVGZ (gzip) is not read here: the planner unpacks it and passes the text. A file whose root is not
// svg is refused with an Error that names what it is.

import type { GradientStop, Pt } from "@rodeo.build/vwx/types";
import type { DxfDrawing, DxfEntity, DxfLineType, DxfShape, DxfStyle } from "@rodeo.build/dxf/read";
import type { DrawnGradient } from "@rodeo.build/vwx/building";
import { type Region, clipStroke, combine, cutFigures, nonzeroRegion, pathRegion, splitAtCrossings } from "@rodeo.build/emf/emfClip";
import { dataUrlBytes, hrefFileName, pictureSize } from "./svgImage.ts";
import { type XmlNode, findAll, parseXml } from "@rodeo.build/codecs";

/** A 2D affine matrix [a, b, c, d, e, f]: x' = a x + c y + e, y' = b x + d y + f. */
export type M = readonly [number, number, number, number, number, number];

const ID: M = [1, 0, 0, 1, 0, 0];
const DEG = Math.PI / 180;
const TWO_PI = 2 * Math.PI;
/** A DXF text height is the cap height, about 0.72 of the em (see packages/dxf/src/read.ts CAP_HEIGHT). */
const CAP_HEIGHT = 0.72;
/** The initial font size, in user units (the CSS `medium`). */
const DEFAULT_FONT = 16;

/**
 * The font size in pixels that em, ex and the other font-relative lengths are taken in: the element being read's, set
 * by `render` as it reads each element (the initial 16 px for the root and before any element).
 */
let emPx = DEFAULT_FONT;

/** Runs f with the element's em size set to `em` (the checks read the Rust reader's units with it; read.ts sets it per element). */
export function withEm<T>(em: number, f: () => T): T {
  const was = emPx;
  emPx = em;
  try {
    return f();
  } finally {
    emPx = was;
  }
}
/** Millimetres per CSS pixel (one user unit when the viewBox is not scaled). */
const MM_PER_PX = 25.4 / 96;
/** Most nested elements read (svg, g, use and switch together); deeper ones are skipped. */
const MAX_DEPTH = 200;
/** Most nested entity references expanded inside one another. */
const MAX_ENTITY_DEPTH = 8;
/** Most text the DOCTYPE's entities may expand to; a file past it is refused rather than read (the billion laughs). */
const MAX_ENTITY_TEXT = 16 * 1024 * 1024;
/** Most link hops a paint server's href chain is followed. */
const MAX_HREF = 8;

/** Elements that draw nothing themselves: definitions, text metadata, and scripts. */
const SILENT = new Set([
  "defs", "style", "title", "desc", "metadata", "script", "symbol", "clipPath", "mask", "marker", "pattern",
  "linearGradient", "radialGradient", "filter", "font", "font-face", "cursor", "view", "color-profile",
]);
/** Animation elements, which are not played. */
const ANIMATION = new Set(["animate", "set", "animateMotion", "animateTransform", "animateColor", "discard"]);
/** Elements this reader draws. Anything else is counted as skipped. */
const RENDERED = new Set(["g", "a", "svg", "switch", "use", "image", "path", "rect", "circle", "ellipse", "line", "polyline", "polygon", "text"]);
/** Presentation attributes: they are read from an element's attributes, below its stylesheet and style. */
const PRESENTATION = [
  "fill", "fill-rule", "fill-opacity", "stroke", "stroke-width", "stroke-opacity", "stroke-dasharray", "stroke-dashoffset",
  "opacity", "visibility", "display", "color", "font-size", "text-anchor", "font-family", "clip-path", "mask", "filter",
  "marker-start", "marker-mid", "marker-end", "stop-color", "stop-opacity", "paint-order", "clip-rule",
];

/** The CSS named colours, 0xRRGGBB, as "name:hex" pairs. */
const NAMED_COLORS = (
  "aliceblue:f0f8ff antiquewhite:faebd7 aqua:00ffff aquamarine:7fffd4 azure:f0ffff beige:f5f5dc bisque:ffe4c4 " +
  "black:000000 blanchedalmond:ffebcd blue:0000ff blueviolet:8a2be2 brown:a52a2a burlywood:deb887 cadetblue:5f9ea0 " +
  "chartreuse:7fff00 chocolate:d2691e coral:ff7f50 cornflowerblue:6495ed cornsilk:fff8dc crimson:dc143c cyan:00ffff " +
  "darkblue:00008b darkcyan:008b8b darkgoldenrod:b8860b darkgray:a9a9a9 darkgreen:006400 darkgrey:a9a9a9 " +
  "darkkhaki:bdb76b darkmagenta:8b008b darkolivegreen:556b2f darkorange:ff8c00 darkorchid:9932cc darkred:8b0000 " +
  "darksalmon:e9967a darkseagreen:8fbc8f darkslateblue:483d8b darkslategray:2f4f4f darkslategrey:2f4f4f " +
  "darkturquoise:00ced1 darkviolet:9400d3 deeppink:ff1493 deepskyblue:00bfff dimgray:696969 dimgrey:696969 " +
  "dodgerblue:1e90ff firebrick:b22222 floralwhite:fffaf0 forestgreen:228b22 fuchsia:ff00ff gainsboro:dcdcdc " +
  "ghostwhite:f8f8ff gold:ffd700 goldenrod:daa520 gray:808080 grey:808080 green:008000 greenyellow:adff2f " +
  "honeydew:f0fff0 hotpink:ff69b4 indianred:cd5c5c indigo:4b0082 ivory:fffff0 khaki:f0e68c lavender:e6e6fa " +
  "lavenderblush:fff0f5 lawngreen:7cfc00 lemonchiffon:fffacd lightblue:add8e6 lightcoral:f08080 lightcyan:e0ffff " +
  "lightgoldenrodyellow:fafad2 lightgray:d3d3d3 lightgreen:90ee90 lightgrey:d3d3d3 lightpink:ffb6c1 " +
  "lightsalmon:ffa07a lightseagreen:20b2aa lightskyblue:87cefa lightslategray:778899 lightslategrey:778899 " +
  "lightsteelblue:b0c4de lightyellow:ffffe0 lime:00ff00 limegreen:32cd32 linen:faf0e6 magenta:ff00ff maroon:800000 " +
  "mediumaquamarine:66cdaa mediumblue:0000cd mediumorchid:ba55d3 mediumpurple:9370db mediumseagreen:3cb371 " +
  "mediumslateblue:7b68ee mediumspringgreen:00fa9a mediumturquoise:48d1cc mediumvioletred:c71585 midnightblue:191970 " +
  "mintcream:f5fffa mistyrose:ffe4e1 moccasin:ffe4b5 navajowhite:ffdead navy:000080 oldlace:fdf5e6 olive:808000 " +
  "olivedrab:6b8e23 orange:ffa500 orangered:ff4500 orchid:da70d6 palegoldenrod:eee8aa palegreen:98fb98 " +
  "paleturquoise:afeeee palevioletred:db7093 papayawhip:ffefd5 peachpuff:ffdab9 peru:cd853f pink:ffc0cb plum:dda0dd " +
  "powderblue:b0e0e6 purple:800080 rebeccapurple:663399 red:ff0000 rosybrown:bc8f8f royalblue:4169e1 " +
  "saddlebrown:8b4513 salmon:fa8072 sandybrown:f4a460 seagreen:2e8b57 seashell:fff5ee sienna:a0522d silver:c0c0c0 " +
  "skyblue:87ceeb slateblue:6a5acd slategray:708090 slategrey:708090 snow:fffafa springgreen:00ff7f steelblue:4682b4 " +
  "tan:d2b48c teal:008080 thistle:d8bfd8 tomato:ff6347 turquoise:40e0d0 violet:ee82ee wheat:f5deb3 white:ffffff " +
  "whitesmoke:f5f5f5 yellow:ffff00 yellowgreen:9acd32"
).split(" ");
export const NAMED = new Map<string, number>(NAMED_COLORS.map((p): [string, number] => {
  const i = p.indexOf(":");
  return [p.slice(0, i), parseInt(p.slice(i + 1), 16)];
}));

/** A subpath: where it starts, its segments, and whether it is closed. */
export interface Sub {
  readonly start: Pt;
  readonly ops: Op[];
  closed: boolean;
}

/** One segment: a line, a cubic curve, or an arc in centre form (parametric angles t1 to t1 + dt). */
export type Op =
  | { readonly k: "L"; readonly p: Pt }
  | { readonly k: "C"; readonly p1: Pt; readonly p2: Pt; readonly p: Pt }
  | { readonly k: "A"; readonly cx: number; readonly cy: number; readonly rx: number; readonly ry: number; readonly phi: number; readonly t1: number; readonly dt: number; readonly p: Pt };

/** A computed style: the inherited properties as written (paint values stay raw until they are drawn) and the element's own opacity. */
interface CStyle {
  readonly fill: string;
  readonly fillRule: string;
  readonly fillOpacity: number;
  readonly stroke: string;
  readonly strokeWidth: string;
  readonly strokeOpacity: number;
  readonly strokeDash: string;
  readonly color: string;
  readonly visible: boolean;
  readonly fontSize: string;
  readonly anchor: string;
  readonly opacity: number;
  /** paint-order as written (inherited): "normal", or the order of fill, stroke and markers */
  readonly paintOrder: string;
}

const INITIAL: CStyle = {
  fill: "black",
  fillRule: "nonzero",
  fillOpacity: 1,
  stroke: "none",
  strokeWidth: "1",
  strokeOpacity: 1,
  strokeDash: "none",
  color: "black",
  visible: true,
  fontSize: String(DEFAULT_FONT),
  anchor: "start",
  opacity: 1,
  paintOrder: "normal",
};

/** A paint-order value: "normal", or fill, stroke and markers each once, in any order; null when it is not one. */
function paintOrderOk(v: string): string | null {
  if (v === "normal") return v;
  const words = v.split(/\s+/);
  const valid = words.every((w) => w === "fill" || w === "stroke" || w === "markers") && new Set(words).size === words.length;
  return valid ? v : null;
}

/** Whether paint-order paints the stroke before the fill (a listed stroke ahead of a listed fill, or a stroke alone). */
function strokeFirst(order: string): boolean {
  const words = order.split(/\s+/);
  const at = (w: string): number => words.indexOf(w);
  return at("stroke") >= 0 && (at("fill") < 0 || at("stroke") < at("fill"));
}

/** A simple selector: an element name, an id, and classes; each part optional. */
interface Simple {
  readonly tag: string | null;
  readonly id: string | null;
  readonly classes: readonly string[];
  /** attribute selectors: `[name]` (value null) or `[name=value]`, each as much as a class */
  readonly attrs: readonly { readonly name: string; readonly value: string | null }[];
  readonly spec: number;
}

/**
 * A complex selector: its compound selectors left to right. Each link after the first says how it joins the one
 * before it: " " for a descendant (any ancestor), ">" for a child (the parent). Its specificity is the sum of
 * its compounds'.
 */
interface Complex {
  readonly links: readonly { readonly simple: Simple; readonly combinator: " " | ">" | "" }[];
  readonly spec: number;
}

/** One stylesheet rule for one selector of a list, in source order. */
interface Rule {
  readonly selector: Complex;
  readonly order: number;
  readonly decls: readonly (readonly [string, string])[];
}

/** A colour as 0xRRGGBB and an alpha in 0..1. */
interface Rgba {
  readonly rgb: number;
  readonly alpha: number;
}

/** A paint: its colour, and whether it is an approximation (a gradient's middle stop). A gradient laid as one carries it in `gradient`, with its colour the middle stop's as the fallback. */
interface Paint extends Rgba {
  readonly approx: boolean;
  readonly gradient?: DrawnGradient;
}

/** The shape a fill is painted on: the element's matrix to the drawing, and its box in its own user space (for objectBoundingBox gradients). */
interface PaintGeo {
  readonly m: M;
  readonly box: { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number } | null;
}

/** A text run to place: its text, position, rotation in degrees and style. */
interface Run {
  readonly text: string;
  readonly x: number;
  readonly y: number;
  readonly rotate: number;
  readonly style: CStyle;
}

/** A parametric arc in centre form. */
export interface ArcC {
  readonly cx: number;
  readonly cy: number;
  readonly rx: number;
  readonly ry: number;
  readonly phi: number;
  readonly t1: number;
  readonly dt: number;
}

/** A viewBox: its origin and size in user units. */
export interface ViewBox {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/** What the reader did and did not draw, for the notes and checks. */
export interface SvgReport {
  readonly drawing: DxfDrawing;
  /** approximations and parts not drawn, counted by a short description */
  readonly notes: Readonly<Record<string, number>>;
}

// ---- matrices --------------------------------------------------------------------------------

/** a · b: b is applied first, then a. */
function mul(a: M, b: M): M {
  return [
    a[0] * b[0] + a[2] * b[1],
    a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3],
    a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4],
    a[1] * b[4] + a[3] * b[5] + a[5],
  ];
}

function applyM(m: M, x: number, y: number): Pt {
  return { x: m[0] * x + m[2] * y + m[4], y: m[1] * x + m[3] * y + m[5] };
}

/** The factor the matrix scales areas by, as a length factor: sqrt of |det|. */
function linScale(m: M): number {
  return Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));
}

/** The box round some rings' points, in their own space; null when there are no points. */
function boxOf(rings: readonly (readonly Pt[])[]): { x0: number; y0: number; x1: number; y1: number } | null {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const r of rings) {
    for (const p of r) {
      if (p.x < x0) x0 = p.x;
      if (p.x > x1) x1 = p.x;
      if (p.y < y0) y0 = p.y;
      if (p.y > y1) y1 = p.y;
    }
  }
  return x0 <= x1 && y0 <= y1 ? { x0, y0, x1, y1 } : null;
}

/**
 * The rings an even-odd fill of one ring is drawn as. A ring that crosses itself (a star) is filled by the even-odd
 * rule, so its region is the one the rule gives: the ring is split at its crossings into simple loops, and the loops
 * are taken together by pathRegion (emfClip.ts), which XORs them. Its rings come out as the holes the crossings cut.
 * A simple ring is drawn as it is.
 */
function evenOddRings(ring: readonly Pt[]): Pt[][] {
  const loops = splitAtCrossings(ring);
  if (loops === null) return [[...ring]];
  const region = pathRegion(loops);
  if (region.length === 0) return [[...ring]];
  return region.flatMap((poly) => poly.map((r) => r.slice(0, -1).map(([x, y]): Pt => ({ x, y }))));
}

/** Whether the matrix keeps a circle a circle (equal, perpendicular axes). */
function keepsCircles(m: M): boolean {
  const n1 = m[0] * m[0] + m[1] * m[1];
  const n2 = m[2] * m[2] + m[3] * m[3];
  const dot = m[0] * m[2] + m[1] * m[3];
  const tol = 1e-9 * (n1 + n2 + 1e-300);
  return Math.abs(n1 - n2) <= tol && Math.abs(dot) <= tol;
}

const translate = (x: number, y: number): M => [1, 0, 0, 1, x, y];

/** The matrix of an SVG transform list ("translate(10) rotate(45 5 5)"); a malformed list is read as far as it goes. */
export function parseTransform(raw: string | undefined): M {
  let m: M = ID;
  if (!raw) return m;
  for (const hit of raw.matchAll(/([a-zA-Z]+)\s*\(([^)]*)\)/g)) {
    const name = hit[1];
    const a = hit[2].split(/[\s,]+/).filter(Boolean).map(Number);
    if (a.some((v) => !Number.isFinite(v))) continue;
    let t: M | null = null;
    if (name === "matrix" && a.length === 6) t = [a[0], a[1], a[2], a[3], a[4], a[5]];
    else if (name === "translate" && a.length >= 1) t = translate(a[0], a[1] ?? 0);
    else if (name === "scale" && a.length >= 1) t = [a[0], 0, 0, a[1] ?? a[0], 0, 0];
    else if (name === "rotate" && a.length >= 1) {
      const r = a[0] * DEG;
      const rot: M = [Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), 0, 0];
      t = a.length >= 3 ? mul(translate(a[1], a[2]), mul(rot, translate(-a[1], -a[2]))) : rot;
    } else if (name === "skewX" && a.length >= 1) t = [1, 0, Math.tan(a[0] * DEG), 1, 0, 0];
    else if (name === "skewY" && a.length >= 1) t = [1, Math.tan(a[0] * DEG), 0, 1, 0, 0];
    if (t) m = mul(m, t);
  }
  return m;
}

/** A viewBox's matrix into a viewport of w by h: `none` stretches, otherwise a uniform fit with the alignment. */
export function viewBoxMatrix(vb: ViewBox, w: number, h: number, par: string): M {
  const parts = par.trim().split(/\s+/);
  const sx = w / vb.w;
  const sy = h / vb.h;
  if (parts[0] === "none") return [sx, 0, 0, sy, -vb.x * sx, -vb.y * sy];
  const s = parts.includes("slice") ? Math.max(sx, sy) : Math.min(sx, sy);
  const align = parts[0] === "defer" ? (parts[1] ?? "xMidYMid") : (parts[0] ?? "xMidYMid");
  const ax = /xMin/.test(align) ? 0 : /xMax/.test(align) ? 1 : 0.5;
  const ay = /YMin/.test(align) ? 0 : /YMax/.test(align) ? 1 : 0.5;
  return [s, 0, 0, s, (w - vb.w * s) * ax - vb.x * s, (h - vb.h * s) * ay - vb.y * s];
}

// ---- lengths, numbers and colours --------------------------------------------------------------

const LENGTH_RE = /^\s*([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)\s*(px|mm|cm|in|pt|pc|em|ex|cap|ch|ic|%)?\s*$/;

/** A length in user units (px); a percentage is of `ref`. Null when it is not a length. */
export function lengthPx(raw: string | undefined, ref: number): number | null {
  if (raw === undefined) return null;
  const m = LENGTH_RE.exec(raw);
  if (!m) return null;
  const v = parseFloat(m[1]);
  switch (m[2]) {
    case "mm": return v * (96 / 25.4);
    case "cm": return v * (96 / 2.54);
    case "in": return v * 96;
    case "pt": return v * (4 / 3);
    case "pc": return v * 16;
    case "em": return v * emPx;
    case "ex": return v * (emPx / 2);
    // the cap height, the width of "0" and the ideographic advance are the font's; without a font they are
    // taken as 0.72, 0.5 and 1 em (the same as the cap height of the DXF text path)
    case "cap": return v * CAP_HEIGHT * emPx;
    case "ch": return v * (emPx / 2);
    case "ic": return v * emPx;
    case "%": return (v * ref) / 100;
    default: return v;
  }
}

/** A length attribute, or `def` when absent or not a length. */
function len(raw: string | undefined, ref: number, def = 0): number {
  return lengthPx(raw, ref) ?? def;
}

/** A plain number, or a percentage read as a fraction (for opacity). Null when it is not one. */
export function fraction(raw: string | undefined): number | null {
  if (raw === undefined) return null;
  const t = raw.trim();
  const v = t.endsWith("%") ? Number(t.slice(0, -1)) / 100 : Number(t);
  if (t === "" || !Number.isFinite(v)) return null;
  return Math.min(1, Math.max(0, v));
}

function hslToRgb(h: number, s: number, l: number): number {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const hp = (((h % 360) + 360) % 360) / 60;
  const x = c * (1 - Math.abs((hp % 2) - 1));
  const m = l - c / 2;
  const sector = Math.floor(hp);
  const [r, g, b] = sector === 0 ? [c, x, 0] : sector === 1 ? [x, c, 0] : sector === 2 ? [0, c, x] : sector === 3 ? [0, x, c] : sector === 4 ? [x, 0, c] : [c, 0, x];
  const to = (v: number): number => Math.round((v + m) * 255);
  return (to(r) << 16) | (to(g) << 8) | to(b);
}

/** A CSS colour: a name, #rgb, #rgba, #rrggbb, #rrggbbaa, rgb(), rgba(), hsl(), hsla(), transparent, or currentColor ("current"). Null when it is none of these. */
export function parseColor(raw: string): Rgba | "current" | null {
  const s = raw.trim().toLowerCase();
  if (s === "currentcolor") return "current";
  if (s === "transparent") return { rgb: 0, alpha: 0 };
  if (s.startsWith("#")) {
    const hex = s.slice(1);
    if (!/^[0-9a-f]+$/.test(hex)) return null;
    if (hex.length === 3 || hex.length === 4) {
      const d = (i: number): number => parseInt(hex[i] + hex[i], 16);
      const rgb = (d(0) << 16) | (d(1) << 8) | d(2);
      return { rgb, alpha: hex.length === 4 ? d(3) / 255 : 1 };
    }
    if (hex.length === 6 || hex.length === 8) {
      const rgb = parseInt(hex.slice(0, 6), 16);
      return { rgb, alpha: hex.length === 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1 };
    }
    return null;
  }
  const fn = /^(rgba?|hsla?)\((.*)\)$/.exec(s);
  if (fn) {
    const a = fn[2].split(/[\s,/]+/).filter(Boolean);
    if (a.length !== 3 && a.length !== 4) return null;
    const alpha = a.length === 4 ? fraction(a[3]) ?? 1 : 1;
    if (fn[1].startsWith("rgb")) {
      const ch = a.slice(0, 3).map((t) => {
        const v = t.endsWith("%") ? (parseFloat(t) * 255) / 100 : parseFloat(t);
        return Math.min(255, Math.max(0, Math.round(v)));
      });
      if (ch.some((v) => Number.isNaN(v))) return null;
      return { rgb: (ch[0] << 16) | (ch[1] << 8) | ch[2], alpha };
    }
    const h = parseFloat(a[0]);
    const sat = Math.min(1, Math.max(0, parseFloat(a[1]) / 100));
    const light = Math.min(1, Math.max(0, parseFloat(a[2]) / 100));
    if ([h, sat, light].some((v) => Number.isNaN(v))) return null;
    return { rgb: hslToRgb(h, sat, light), alpha };
  }
  const named = NAMED.get(s);
  return named === undefined ? null : { rgb: named, alpha: 1 };
}

/** The local part of a name with a prefix ("svg:rect" is "rect"). */
function localOf(name: string): string {
  const i = name.indexOf(":");
  return i < 0 ? name : name.slice(i + 1);
}

/** The first number of a list attribute ("10 20 30" is 10), or undefined. */
function firstOf(raw: string | undefined): string | undefined {
  return raw?.trim().split(/[\s,]+/)[0] || undefined;
}

/** Declarations as name and value pairs, from a style attribute or a rule body. */
export function parseDecls(body: string): [string, string][] {
  const out: [string, string][] = [];
  for (const part of body.split(";")) {
    const i = part.indexOf(":");
    if (i < 0) continue;
    const name = part.slice(0, i).trim().toLowerCase();
    const value = part.slice(i + 1).replace(/!\s*important\s*$/i, "").trim();
    if (name && value) out.push([name, value]);
  }
  return out;
}

/** The simple selector a single selector is, or null when it has a combinator, an attribute or a pseudo. */
export function parseSimple(sel: string): Simple | null {
  // attribute selectors come out first, so the tag, classes and id are what is left
  const attrs: { name: string; value: string | null }[] = [];
  const rest = sel.replace(/\[\s*([A-Za-z_][\w:-]*)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\]\s]+)))?\s*\]/g, (_, name: string, dq?: string, sq?: string, bare?: string) => {
    attrs.push({ name, value: dq ?? sq ?? bare ?? null });
    return "";
  });
  const m = /^(\*|[A-Za-z][\w-]*)?((?:[.#][A-Za-z_][\w-]*)*)$/.exec(rest);
  if (!m || (!m[1] && !m[2] && attrs.length === 0)) return null;
  const ids: string[] = [];
  const classes: string[] = [];
  for (const tok of m[2].match(/[.#][A-Za-z_][\w-]*/g) ?? []) {
    if (tok[0] === "#") ids.push(tok.slice(1));
    else classes.push(tok.slice(1));
  }
  if (ids.length > 1) return null;
  const tag = m[1] && m[1] !== "*" ? m[1] : null;
  const spec = (ids.length ? 100 : 0) + (classes.length + attrs.length) * 10 + (tag ? 1 : 0);
  return { tag, id: ids[0] ?? null, classes, attrs, spec };
}

function matchesSimple(s: Simple, el: XmlNode): boolean {
  if (s.tag && localOf(el.name) !== s.tag) return false;
  if (s.id !== null && el.attrs.id !== s.id) return false;
  if (s.classes.length) {
    const have = (el.attrs.class ?? "").split(/\s+/);
    for (const c of s.classes) if (!have.includes(c)) return false;
  }
  for (const a of s.attrs) {
    // an attribute is the element's own: a name such as constructor is not found on Object.prototype
    const v = Object.hasOwn(el.attrs, a.name) ? el.attrs[a.name] : undefined;
    if (v === undefined || (a.value !== null && v !== a.value)) return false;
  }
  return true;
}

/**
 * A selector with descendant and child combinators, as a list of compound selectors (CSS Selectors 3, 6.5 and
 * 6.6). Spaces and > separate compounds outside brackets and quotes, so an attribute value may hold them. A
 * sibling combinator (+ or ~), a leading or doubled or trailing > , and anything parseSimple refuses give null.
 */
export function parseComplex(sel: string): Complex | null {
  const links: { simple: Simple; combinator: " " | ">" | "" }[] = [];
  let cur = "";
  let pending: " " | ">" | null = null;
  let quote = "";
  let bracket = false;
  let ok = true;
  const close = (): void => {
    if (!cur) return;
    const simple = parseSimple(cur);
    if (!simple) ok = false;
    else {
      links.push({ simple, combinator: links.length ? (pending ?? " ") : "" });
      pending = null;
    }
    cur = "";
  };
  for (const c of sel) {
    if (quote) {
      cur += c;
      if (c === quote) quote = "";
      continue;
    }
    if (bracket) {
      cur += c;
      if (c === '"' || c === "'") quote = c;
      else if (c === "]") bracket = false;
      continue;
    }
    if (c === "[") {
      bracket = true;
      cur += c;
    } else if (c === ">") {
      close();
      if (links.length === 0 || pending !== null) return null;
      pending = ">";
    } else if (c === "+" || c === "~") {
      return null;
    } else if (/\s/.test(c)) {
      close();
    } else {
      cur += c;
    }
    if (!ok) return null;
  }
  close();
  if (!ok || links.length === 0 || pending !== null) return null;
  const spec = links.reduce((sum, l) => sum + l.simple.spec, 0);
  return { links, spec };
}

/** Whether a complex selector matches an element, its ancestors found through `parentOf`. */
export function matchesComplex(c: Complex, el: XmlNode, parentOf: (n: XmlNode) => XmlNode | undefined): boolean {
  const last = c.links.length - 1;
  return matchesSimple(c.links[last].simple, el) && matchesLinks(c.links, last, el, parentOf);
}

/** Whether the links before index i match the ancestors of `el`, which matches link i. */
function matchesLinks(
  links: Complex["links"],
  i: number,
  el: XmlNode,
  parentOf: (n: XmlNode) => XmlNode | undefined,
): boolean {
  if (i === 0) return true;
  const before = links[i - 1].simple;
  if (links[i].combinator === ">") {
    const p = parentOf(el);
    return p !== undefined && matchesSimple(before, p) && matchesLinks(links, i - 1, p, parentOf);
  }
  // a descendant: any ancestor will do, so each is tried in turn (the rest of the selector may fail on one)
  for (let a = parentOf(el); a !== undefined; a = parentOf(a)) {
    if (matchesSimple(before, a) && matchesLinks(links, i - 1, a, parentOf)) return true;
  }
  return false;
}

// ---- path data ---------------------------------------------------------------------------------

const NUM_RE = /[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/y;

/** A cursor over path data, for numbers and the arc flags (which may be written without separators). */
class Scan {
  i = 0;
  constructor(private readonly s: string) {}

  done(): boolean {
    this.skipSep();
    return this.i >= this.s.length;
  }

  skipSep(): void {
    while (this.i < this.s.length && /[\s,]/.test(this.s[this.i])) this.i++;
  }

  num(): number | null {
    this.skipSep();
    NUM_RE.lastIndex = this.i;
    const m = NUM_RE.exec(this.s);
    if (!m) return null;
    this.i = NUM_RE.lastIndex;
    return parseFloat(m[0]);
  }

  nums(k: number): number[] | null {
    const out: number[] = [];
    for (let j = 0; j < k; j++) {
      const v = this.num();
      if (v === null) return null;
      out.push(v);
    }
    return out;
  }

  flag(): number | null {
    this.skipSep();
    const c = this.s[this.i];
    if (c !== "0" && c !== "1") return null;
    this.i++;
    return c === "1" ? 1 : 0;
  }
}

/** The centre form of an arc from its endpoints (SVG 1.1 F.6.5), or null when it is a straight line. */
function arcCenter(p1: Pt, p2: Pt, rxIn: number, ryIn: number, phiDeg: number, fa: number, fs: number): ArcC | null {
  let rx = Math.abs(rxIn);
  let ry = Math.abs(ryIn);
  if (rx === 0 || ry === 0) return null;
  const phi = phiDeg * DEG;
  const c = Math.cos(phi);
  const s = Math.sin(phi);
  const dx = (p1.x - p2.x) / 2;
  const dy = (p1.y - p2.y) / 2;
  const x1p = c * dx + s * dy;
  const y1p = -s * dx + c * dy;
  // radii too small for the chord are scaled up to fit it
  const lam = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (lam > 1) {
    const k = Math.sqrt(lam);
    rx *= k;
    ry *= k;
  }
  const rx2 = rx * rx;
  const ry2 = ry * ry;
  const num = rx2 * ry2 - rx2 * y1p * y1p - ry2 * x1p * x1p;
  const den = rx2 * y1p * y1p + ry2 * x1p * x1p;
  let coef = den === 0 ? 0 : Math.sqrt(Math.max(0, num / den));
  if (fa === fs) coef = -coef;
  const cxp = (coef * rx * y1p) / ry;
  const cyp = (-coef * ry * x1p) / rx;
  const cx = c * cxp - s * cyp + (p1.x + p2.x) / 2;
  const cy = s * cxp + c * cyp + (p1.y + p2.y) / 2;
  const ux = (x1p - cxp) / rx;
  const uy = (y1p - cyp) / ry;
  const vx = (-x1p - cxp) / rx;
  const vy = (-y1p - cyp) / ry;
  const t1 = Math.atan2(uy, ux);
  let dt = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
  if (fs === 0 && dt > 0) dt -= TWO_PI;
  else if (fs === 1 && dt < 0) dt += TWO_PI;
  return { cx, cy, rx, ry, phi, t1, dt };
}

/** A point on an arc at parametric angle t. */
function arcPt(op: Extract<Op, { k: "A" }>, t: number): Pt {
  const c = Math.cos(op.phi);
  const s = Math.sin(op.phi);
  const ct = Math.cos(t);
  const st = Math.sin(t);
  return { x: op.cx + op.rx * c * ct - op.ry * s * st, y: op.cy + op.rx * s * ct + op.ry * c * st };
}

/**
 * The subpaths of path data. Every command is read, absolute and relative; reading stops at the first
 * error and keeps what came before, as SVG does. Arcs are kept in centre form, and an arc of no length is left out.
 */
export function parsePath(d: string): Sub[] {
  const sc = new Scan(d);
  const subs: Sub[] = [];
  let sub = null as Sub | null;
  let cur: Pt = { x: 0, y: 0 };
  let cmd = "";
  let lastCubic: Pt | null = null;
  let lastQuad: Pt | null = null;
  let started = false;
  const ensure = (): Sub => {
    if (!sub || sub.closed) {
      sub = { start: cur, ops: [], closed: false };
      subs.push(sub);
    }
    return sub;
  };
  for (;;) {
    if (sc.done()) break;
    const ch = d[sc.i];
    if (/[A-Za-z]/.test(ch)) {
      if (!"MmLlHhVvCcSsQqTtAaZz".includes(ch)) break;
      cmd = ch;
      sc.i++;
    } else if (!cmd || cmd === "Z" || cmd === "z") break;
    if (!started && cmd !== "M" && cmd !== "m") break;
    started = true;
    const rel = cmd === cmd.toLowerCase();
    const up = cmd.toUpperCase();
    const at = (x: number, y: number): Pt => (rel ? { x: cur.x + x, y: cur.y + y } : { x, y });
    let cubicCtrl: Pt | null = null;
    let quadCtrl: Pt | null = null;
    if (up === "Z") {
      // a Z closes the subpath and the current point goes back to its start
      if (sub) {
        sub.closed = true;
        cur = sub.start;
      }
      sub = null;
    } else if (up === "M") {
      const a = sc.nums(2);
      if (!a) break;
      const p = at(a[0], a[1]);
      sub = { start: p, ops: [], closed: false };
      subs.push(sub);
      cur = p;
      cmd = rel ? "l" : "L";
    } else if (up === "L") {
      const a = sc.nums(2);
      if (!a) break;
      const p = at(a[0], a[1]);
      ensure().ops.push({ k: "L", p });
      cur = p;
    } else if (up === "H") {
      const a = sc.nums(1);
      if (!a) break;
      const p = { x: rel ? cur.x + a[0] : a[0], y: cur.y };
      ensure().ops.push({ k: "L", p });
      cur = p;
    } else if (up === "V") {
      const a = sc.nums(1);
      if (!a) break;
      const p = { x: cur.x, y: rel ? cur.y + a[0] : a[0] };
      ensure().ops.push({ k: "L", p });
      cur = p;
    } else if (up === "C" || up === "S") {
      const a = sc.nums(up === "C" ? 6 : 4);
      if (!a) break;
      const c1 = up === "C" ? at(a[0], a[1]) : lastCubic ? { x: 2 * cur.x - lastCubic.x, y: 2 * cur.y - lastCubic.y } : cur;
      const rest = up === "C" ? 2 : 0;
      const c2 = at(a[rest], a[rest + 1]);
      const p = at(a[rest + 2], a[rest + 3]);
      ensure().ops.push({ k: "C", p1: c1, p2: c2, p });
      cur = p;
      cubicCtrl = c2;
    } else if (up === "Q" || up === "T") {
      const a = sc.nums(up === "Q" ? 4 : 2);
      if (!a) break;
      const q: Pt = up === "Q" ? at(a[0], a[1]) : lastQuad ? { x: 2 * cur.x - lastQuad.x, y: 2 * cur.y - lastQuad.y } : cur;
      const p: Pt = up === "Q" ? at(a[2], a[3]) : at(a[0], a[1]);
      const c1 = { x: cur.x + (2 / 3) * (q.x - cur.x), y: cur.y + (2 / 3) * (q.y - cur.y) };
      const c2 = { x: p.x + (2 / 3) * (q.x - p.x), y: p.y + (2 / 3) * (q.y - p.y) };
      ensure().ops.push({ k: "C", p1: c1, p2: c2, p });
      cur = p;
      quadCtrl = q;
    } else if (up === "A") {
      const rx = sc.num();
      const ry = sc.num();
      const rot = sc.num();
      const fa = sc.flag();
      const fs = sc.flag();
      const x = sc.num();
      const y = sc.num();
      if (rx === null || ry === null || rot === null || fa === null || fs === null || x === null || y === null) break;
      const p = at(x, y);
      if (p.x !== cur.x || p.y !== cur.y) {
        const arc = arcCenter(cur, p, rx, ry, rot, fa, fs);
        const s = ensure();
        if (arc) s.ops.push({ k: "A", cx: arc.cx, cy: arc.cy, rx: arc.rx, ry: arc.ry, phi: arc.phi, t1: arc.t1, dt: arc.dt, p });
        else s.ops.push({ k: "L", p });
        cur = p;
      }
    }
    lastCubic = cubicCtrl;
    lastQuad = quadCtrl;
  }
  return subs.filter((s) => s.ops.length > 0);
}

/** A subpath as points in its own units: its curves sampled, an arc every 5.6 degrees. */
export function flatten(sub: Sub): Pt[] {
  const out: Pt[] = [sub.start];
  let c = sub.start;
  for (const op of sub.ops) {
    if (op.k === "L") out.push(op.p);
    else if (op.k === "C") {
      for (let i = 1; i <= 16; i++) {
        const t = i / 16;
        const u = 1 - t;
        out.push({
          x: u * u * u * c.x + 3 * u * u * t * op.p1.x + 3 * u * t * t * op.p2.x + t * t * t * op.p.x,
          y: u * u * u * c.y + 3 * u * u * t * op.p1.y + 3 * u * t * t * op.p2.y + t * t * t * op.p.y,
        });
      }
    } else {
      const n = Math.max(2, Math.ceil(Math.abs(op.dt) / (Math.PI / 32)));
      for (let i = 1; i <= n; i++) out.push(i === n ? op.p : arcPt(op, op.t1 + (op.dt * i) / n));
    }
    c = op.p;
  }
  return out;
}

/**
 * A subpath that is one whole arc (a circle, or one arc segment) as an arc in the drawing's units
 * (centre, radius, start angle and sweep in degrees, counter-clockwise), when the transform keeps it a
 * circle. Null otherwise, and the subpath is flattened.
 */
export function circleArc(sub: Sub, m: M): { center: Pt; radius: number; start: number; sweep: number } | null {
  if (sub.ops.length !== 1) return null;
  const op = sub.ops[0];
  if (op.k !== "A" || op.dt === 0) return null;
  if (Math.abs(op.rx - op.ry) > 1e-9 * Math.max(op.rx, op.ry) || !keepsCircles(m)) return null;
  const center = applyM(m, op.cx, op.cy);
  const radius = op.rx * Math.hypot(m[0], m[1]);
  const first = arcPt(op, op.t1);
  const p0 = applyM(m, first.x, first.y);
  const start = (Math.atan2(p0.y - center.y, p0.x - center.x) / DEG + 360) % 360;
  const sign = m[0] * m[3] - m[1] * m[2] < 0 ? -1 : 1;
  return { center, radius, start, sweep: (sign * op.dt) / DEG };
}

// ---- the reader --------------------------------------------------------------------------------

/** Counts of what was drawn, approximated or left out; these become the report's notes and the drawing's skipped. */
/** An axis-aligned box in drawing units: left, bottom, right, top. */
type Box = { x0: number; y0: number; x1: number; y1: number };

/** The clipped part of the segment a to b inside the box (Liang-Barsky), or null when none of it is inside. */
function clipSegment(a: Pt, b: Pt, box: Box): [Pt, Pt] | null {
  let t0 = 0;
  let t1 = 1;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const edges: [number, number][] = [
    [-dx, a.x - box.x0],
    [dx, box.x1 - a.x],
    [-dy, a.y - box.y0],
    [dy, box.y1 - a.y],
  ];
  for (const [p, q] of edges) {
    if (p === 0) {
      if (q < 0) return null;
      continue;
    }
    const r = q / p;
    if (p < 0) {
      if (r > t1) return null;
      if (r > t0) t0 = r;
    } else {
      if (r < t0) return null;
      if (r < t1) t1 = r;
    }
  }
  return [
    { x: a.x + t0 * dx, y: a.y + t0 * dy },
    { x: a.x + t1 * dx, y: a.y + t1 * dy },
  ];
}

/** An open polyline (or a closed one, as its outline) cut to the box: each run inside it, in order. */
function clipPolyline(pts: readonly Pt[], closed: boolean, box: Box): Pt[][] {
  const runs: Pt[][] = [];
  let run: Pt[] = [];
  const n = closed ? pts.length : pts.length - 1;
  for (let i = 0; i < n; i++) {
    const seg = clipSegment(pts[i], pts[(i + 1) % pts.length], box);
    if (!seg) {
      if (run.length >= 2) runs.push(run);
      run = [];
      continue;
    }
    const [p, q] = seg;
    if (run.length === 0 || Math.hypot(run[run.length - 1].x - p.x, run[run.length - 1].y - p.y) > 1e-9) {
      if (run.length >= 2) runs.push(run);
      run = [p];
    }
    run.push(q);
  }
  if (run.length >= 2) runs.push(run);
  return runs;
}

/** A closed ring cut to the box (Sutherland-Hodgman against each side); fewer than 3 points when nothing is inside. */
function clipRing(ring: readonly Pt[], box: Box): Pt[] {
  const side = (p: Pt, k: number): number =>
    k === 0 ? p.x - box.x0 : k === 1 ? box.x1 - p.x : k === 2 ? p.y - box.y0 : box.y1 - p.y;
  let out: Pt[] = [...ring];
  for (let k = 0; k < 4 && out.length > 0; k++) {
    const input = out;
    out = [];
    for (let i = 0; i < input.length; i++) {
      const cur = input[i];
      const prev = input[(i + input.length - 1) % input.length];
      const sc = side(cur, k);
      const sp = side(prev, k);
      if (sc >= 0) {
        if (sp < 0) out.push(crossing(prev, cur, sp, sc));
        out.push(cur);
      } else if (sp >= 0) out.push(crossing(prev, cur, sp, sc));
    }
  }
  return out;
}

/** Where the segment from p to q crosses a side, given each end's signed distance from it. */
function crossing(p: Pt, q: Pt, sp: number, sq: number): Pt {
  const t = sp / (sp - sq);
  return { x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t };
}

export class Out {
  readonly entities: DxfEntity[] = [];
  readonly skipped: Record<string, number> = Object.create(null);
  readonly notes: Record<string, number> = Object.create(null);

  skip(what: string): void {
    this.skipped[what] = (this.skipped[what] ?? 0) + 1;
  }

  note(what: string): void {
    this.notes[what] = (this.notes[what] ?? 0) + 1;
  }
}

/** What a clip-path the reader does not cut is noted as. */
const CLIP_NOTE = "clip-path (drawn unclipped)";
/** What a picture under a clip-path region is noted as: a picture is not cut, only the box cut moves its clip. */
const PICTURE_CLIP_NOTE = "picture under a clip-path is not cut (drawn whole)";
/** The shapes a clipPath may hold (SVG 1.1 14.3.5: text too, which the reader does not cut to). */
const CLIP_SHAPES = new Set(["path", "rect", "circle", "ellipse", "line", "polyline", "polygon"]);
/** How deep clipPath references may nest before the reader gives up (a recursive reference is drawn unclipped). */
const MAX_CLIP_DEPTH = 16;

/** The inverse of a matrix, or null when it is singular. */
function invertM(m: M): M | null {
  const det = m[0] * m[3] - m[1] * m[2];
  if (Math.abs(det) < 1e-12) return null;
  const a = m[3] / det;
  const b = -m[1] / det;
  const c = -m[2] / det;
  const d = m[0] / det;
  return [a, b, c, d, -(a * m[4] + c * m[5]), -(b * m[4] + d * m[5])];
}

const EFFECT_NOTES: Readonly<Record<string, string>> = {
  mask: "mask (drawn unmasked)",
  filter: "filter (not applied)",
  "marker-start": "marker (not drawn)",
  "marker-mid": "marker (not drawn)",
  "marker-end": "marker (not drawn)",
};

export class Reader {
  readonly out = new Out();
  readonly ids = new Map<string, XmlNode>();
  /** the pictures given beside the SVG, by upper-case base name */
  readonly images: ReadonlyMap<string, Uint8Array>;
  /** the file names of pictures that were not given, in the order their images met them */
  readonly missing = new Set<string>();
  rules: Rule[] = [];
  /** each element's parent in the document, so a selector's ancestors can be matched */
  parents = new Map<XmlNode, XmlNode>();
  vb: ViewBox = { x: 0, y: 0, w: 300, h: 150 };
  diag = 0;
  mm = MM_PER_PX;

  constructor(images: ReadonlyMap<string, Uint8Array>) {
    this.images = images;
  }

  /** The element's declarations: presentation attributes, then sheet rules in order, then its style attribute. */
  declOf(el: XmlNode): Map<string, string> {
    const m = new Map<string, string>();
    for (const p of PRESENTATION) {
      const v = el.attrs[p];
      if (v !== undefined) m.set(p, v.trim());
    }
    for (const r of this.rules) {
      if (!matchesComplex(r.selector, el, (n) => this.parents.get(n))) continue;
      for (const [k, v] of r.decls) m.set(k, v);
    }
    if (el.attrs.style) for (const [k, v] of parseDecls(el.attrs.style)) m.set(k, v);
    for (const [k, v] of [...m]) if (v === "inherit") m.delete(k);
    return m;
  }

  /** The computed style of an element: its declarations over its parent's inherited values. */
  styleOf(parent: CStyle, decl: Map<string, string>): CStyle {
    const pick = <T>(name: string, ok: (v: string) => T | null, def: T): T => {
      const v = decl.get(name);
      if (v === undefined) return def;
      const r = ok(v);
      return r === null ? def : r;
    };
    const paintOk = (v: string): string | null => (v === "none" || v.startsWith("url(") || parseColor(v) !== null ? v : null);
    const colorOk = (v: string): string | null => (parseColor(v) !== null ? v : null);
    const opacityOk = (v: string): number | null => fraction(v);
    const visibility = decl.get("visibility");
    return {
      fill: pick("fill", paintOk, parent.fill),
      fillRule: pick("fill-rule", (v) => (v === "evenodd" || v === "nonzero" ? v : null), parent.fillRule),
      fillOpacity: pick("fill-opacity", opacityOk, parent.fillOpacity),
      stroke: pick("stroke", paintOk, parent.stroke),
      strokeWidth: pick("stroke-width", (v) => (lengthPx(v, this.diag) !== null ? v : null), parent.strokeWidth),
      strokeOpacity: pick("stroke-opacity", opacityOk, parent.strokeOpacity),
      strokeDash: pick("stroke-dasharray", (v) => v, parent.strokeDash),
      color: pick("color", colorOk, parent.color),
      visible: visibility === undefined ? parent.visible : visibility === "visible" ? true : visibility === "hidden" || visibility === "collapse" ? false : parent.visible,
      fontSize: pick("font-size", (v) => (lengthPx(v, this.diag) !== null ? v : null), parent.fontSize),
      anchor: pick("text-anchor", (v) => (v === "start" || v === "middle" || v === "end" ? v : null), parent.anchor),
      paintOrder: pick("paint-order", paintOrderOk, parent.paintOrder),
      // a group's opacity is carried down onto what it holds (where its shapes overlap they show through each
      // other, which a browser's group compositing would not)
      opacity: pick("opacity", opacityOk, 1) * parent.opacity,
    };
  }

  /**
   * A paint as colour and alpha, or null for none or for a paint that draws nothing here. `geo` is the shape a
   * fill is painted on; a stroke or a text has none, and a gradient on it is its middle stop.
   */
  paintOf(raw: string, colorRaw: string, geo?: PaintGeo): Paint | null {
    const v = raw.trim();
    if (v === "none") return null;
    const u = /^url\(\s*['"]?#([^'")\s]+)['"]?\s*\)\s*(.*)$/i.exec(v);
    if (u) {
      const got = this.paintServer(u[1], geo);
      if (got) return got;
      return u[2] ? this.paintOf(u[2], colorRaw, geo) : null;
    }
    const c = parseColor(v);
    if (c === "current") return this.paintOf(colorRaw, "black", geo);
    if (c) return { rgb: c.rgb, alpha: c.alpha, approx: false };
    return null;
  }

  /**
   * A paint server as a paint: a gradient laid as a Rodeo gradient when `geo` is given and it can be (its colour
   * is then the middle stop, the fallback); otherwise the middle stop's colour, noted. A gradient of one stop is that
   * stop's colour and opacity, as SVG paints it. A pattern is not drawn, and a missing server is not drawn either.
   */
  paintServer(id: string, geo?: PaintGeo): Paint | null {
    const g = this.ids.get(id);
    if (!g) {
      this.out.note("paint server not found (not drawn)");
      return null;
    }
    const name = localOf(g.name);
    if (name === "pattern") {
      this.out.note("pattern fill (not drawn)");
      return null;
    }
    if (name !== "linearGradient" && name !== "radialGradient") {
      this.out.note("paint server not found (not drawn)");
      return null;
    }
    const stops = this.stopsOf(g, 0);
    if (stops.length === 0) return null;
    // one stop paints as a flat fill of its colour and opacity, on a fill, a stroke or text alike (SVG 1.1, 13.2.4)
    if (stops.length === 1) return { rgb: stops[0].rgb, alpha: stops[0].alpha, approx: false };
    let best = stops[0];
    for (const s of stops) if (Math.abs(s.offset - 0.5) < Math.abs(best.offset - 0.5)) best = s;
    const middle: Paint = { rgb: best.rgb, alpha: best.alpha, approx: true };
    if (!geo) {
      this.out.note("gradient on a stroke or text (middle stop)");
      return middle;
    }
    const laid = this.gradientOf(g, name, stops, geo);
    if (laid === "none") return null;
    if (laid === "last") {
      const last = stops[stops.length - 1];
      return { rgb: last.rgb, alpha: last.alpha, approx: false };
    }
    if (laid) {
      this.out.note("gradient fill (laid as a gradient)");
      return { rgb: best.rgb, alpha: 1, approx: false, gradient: laid };
    }
    this.out.note("gradient fill (middle stop)");
    return middle;
  }

  /**
   * An attribute of a gradient, followed through its href chain: the geometry (x1 to y2, cx to fy, r) only through
   * gradients of the same kind, the common ones (units, transform, spread) through any gradient.
   */
  gradientAttr(g: XmlNode, key: string, kind: string | null, depth = 0): string | undefined {
    if (g.attrs[key] !== undefined) return g.attrs[key];
    const href = g.attrs.href ?? g.attrs["xlink:href"];
    const next = href?.startsWith("#") ? this.ids.get(href.slice(1)) : undefined;
    if (!next || depth >= MAX_HREF) return undefined;
    const nextName = localOf(next.name);
    if (nextName !== "linearGradient" && nextName !== "radialGradient") return undefined;
    if (kind !== null && nextName !== kind) return undefined;
    return this.gradientAttr(next, key, kind, depth + 1);
  }

  /**
   * A gradient fill as a Rodeo gradient: its map runs from the start to the end (linear) or from the centre to
   * the farthest point of the radius (radial), in the drawing's frame through the shape's matrix. objectBoundingBox
   * units are the shape's box; userSpaceOnUse ones are the user space. "none" when the gradient draws nothing
   * (no box, or a negative radius), "last" when it has no length (the last stop's colour), null when it can't
   * be laid (the caller keeps the middle colour). Pad is the only spread drawn; the rest is noted.
   */
  gradientOf(g: XmlNode, name: string, stops: { offset: number; rgb: number; alpha: number }[], geo: PaintGeo): DrawnGradient | "none" | "last" | null {
    const bbox = this.gradientAttr(g, "gradientUnits", null) !== "userSpaceOnUse";
    const spread = this.gradientAttr(g, "spreadMethod", null) ?? "pad";
    if (spread !== "pad") this.out.note("gradient spreadMethod reflect or repeat (padded)");
    const box = geo.box;
    if (bbox && (!box || !(box.x1 > box.x0) || !(box.y1 > box.y0))) return "none";
    // the gradient's own coordinates: in its box's fractions (objectBoundingBox) or in user units; gradientTransform first
    const gt = parseTransform(this.gradientAttr(g, "gradientTransform", null));
    const boxM: M = bbox && box ? [box.x1 - box.x0, 0, 0, box.y1 - box.y0, box.x0, box.y0] : ID;
    const toDrawing = mul(geo.m, mul(boxM, gt));
    const at = (x: number, y: number): Pt => applyM(toDrawing, x, y);
    const coord = (raw: string | undefined, axis: "x" | "y" | "d", def: string): number => {
      const r = raw ?? def;
      if (bbox) return fraction(r) ?? (fraction(def) as number);
      return len(r, axis === "x" ? this.vb.w : axis === "y" ? this.vb.h : this.diag);
    };
    if (name === "linearGradient") {
      const x1 = coord(this.gradientAttr(g, "x1", "linearGradient"), "x", "0%");
      const y1 = coord(this.gradientAttr(g, "y1", "linearGradient"), "y", "0%");
      const x2 = coord(this.gradientAttr(g, "x2", "linearGradient"), "x", "100%");
      const y2 = coord(this.gradientAttr(g, "y2", "linearGradient"), "y", "0%");
      const p1 = at(x1, y1);
      const p2 = at(x2, y2);
      const L = Math.hypot(p2.x - p1.x, p2.y - p1.y);
      if (!(L > 0)) return "last";
      return { name: "Linear gradient", stops: this.stopsFor(stops), map: { origin: p1, u: p2, v: { x: p1.x - (p2.y - p1.y), y: p1.y + (p2.x - p1.x) }, shape: 1 } };
    }
    const cx = coord(this.gradientAttr(g, "cx", "radialGradient"), "x", "50%");
    const cy = coord(this.gradientAttr(g, "cy", "radialGradient"), "y", "50%");
    const r = coord(this.gradientAttr(g, "r", "radialGradient"), "d", "50%");
    const fx = this.gradientAttr(g, "fx", "radialGradient");
    const fy = this.gradientAttr(g, "fy", "radialGradient");
    if (r < 0) return "none";
    if (!(r > 0)) return "last";
    if ((fx !== undefined && coord(fx, "x", "50%") !== cx) || (fy !== undefined && coord(fy, "y", "50%") !== cy)) this.out.note("radial gradient focal point (not drawn: its centre is used)");
    const c = at(cx, cy);
    const ex = at(cx + r, cy);
    const ey = at(cx, cy + r);
    const rx = Math.hypot(ex.x - c.x, ex.y - c.y);
    const ry = Math.hypot(ey.x - c.x, ey.y - c.y);
    if (Math.abs(rx - ry) > 1e-9 * Math.max(rx, ry)) this.out.note("elliptical radial gradient (drawn as a circle of its x radius)");
    return { name: "Radial gradient", stops: this.stopsFor(stops), map: { origin: c, u: ex, v: ey, shape: 2 } };
  }

  /** The stops as a Rodeo gradient's: offsets in order (a stop before the last one's offset moves up to it), colour as #rrggbb, opacity as the stop's alpha. */
  stopsFor(stops: { offset: number; rgb: number; alpha: number }[]): GradientStop[] {
    let prev = 0;
    return stops.map((st) => {
      prev = Math.max(prev, st.offset);
      return { at: prev, color: `#${st.rgb.toString(16).padStart(6, "0")}`, opacity: st.alpha, midpoint: 0.5 };
    });
  }

  /** The stops of a gradient, following its href to a gradient that holds them. */
  stopsOf(g: XmlNode, depth: number): { offset: number; rgb: number; alpha: number }[] {
    const own = g.children.filter((c) => localOf(c.name) === "stop");
    if (own.length === 0 && depth < MAX_HREF) {
      const href = g.attrs.href ?? g.attrs["xlink:href"];
      const next = href?.startsWith("#") ? this.ids.get(href.slice(1)) : undefined;
      if (next) return this.stopsOf(next, depth + 1);
    }
    return own.map((s) => {
      const d = this.declOf(s);
      const c = parseColor(d.get("stop-color") ?? "black");
      const rgba: Rgba = c && c !== "current" ? c : { rgb: 0, alpha: 1 };
      return { offset: fraction(s.attrs.offset) ?? 0, rgb: rgba.rgb, alpha: rgba.alpha * (fraction(d.get("stop-opacity")) ?? 1) };
    });
  }

  /** The line type for a stroke's dash list, in the drawing's units; null when solid. */
  dashOf(raw: string, lin: number): DxfLineType | null {
    if (raw === "none" || raw === "") return null;
    const vals = raw.split(/[\s,]+/).filter(Boolean).map((p) => lengthPx(p, this.diag));
    if (vals.some((v) => v === null || v < 0)) return null;
    const nums = vals as number[];
    if (nums.reduce((a, b) => a + b, 0) <= 0) return null;
    const all = nums.length % 2 ? [...nums, ...nums] : nums;
    const dashes: number[] = [];
    for (let i = 0; i < all.length; i += 2) dashes.push(all[i] * lin, -all[i + 1] * lin);
    return { name: "SVG dash", dashes };
  }

  /** Renders one element with its parent's matrix and style, into this reader's entities. */
  render(el: XmlNode, parentM: M, parent: CStyle, layer: string, nest: number, chain: readonly string[]): void {
    if (nest > MAX_DEPTH) return;
    const colon = el.name.indexOf(":");
    if (colon >= 0 && el.name.slice(0, colon) !== "svg") return;
    const name = localOf(el.name);
    if (SILENT.has(name)) return;
    if (ANIMATION.has(name)) {
      this.out.note("animation (not played)");
      return;
    }
    const decl = this.declOf(el);
    if (decl.get("display") === "none") return;
    if (name === "foreignObject") {
      this.out.skip(name);
      return;
    }
    if (!RENDERED.has(name)) {
      this.out.skip(name);
      return;
    }
    const style = this.styleOf(parent, decl);
    // em, ex and the other font lengths of this element's own attributes are in its font size
    emPx = lengthPx(style.fontSize, DEFAULT_FONT) ?? DEFAULT_FONT;
    // transform-origin turns the transform about a point of the viewBox (default 0 0, which is no change)
    const origin = decl.get("transform-origin") !== undefined ? this.originOf(decl.get("transform-origin") ?? "") : null;
    const own = parseTransform(el.attrs.transform);
    const m = origin ? mul(mul(parentM, translate(origin.x, origin.y)), mul(own, translate(-origin.x, -origin.y))) : mul(parentM, own);
    const noted = new Set<string>();
    for (const p of Object.keys(EFFECT_NOTES)) {
      const v = decl.get(p);
      if (v !== undefined && v !== "none" && !noted.has(EFFECT_NOTES[p])) {
        noted.add(EFFECT_NOTES[p]);
        this.out.note(EFFECT_NOTES[p]);
      }
    }
    // the clip property of a viewport (a nested svg or an image, CSS 2.1 11.1.2) is not applied: resvg and rsvg-convert
    // both draw masking_clip/simple-case whole, though its rect(10,10,10,10) is empty, so the reader follows them
    if ((name === "svg" || name === "image") && el.attrs.clip !== undefined && el.attrs.clip.trim() !== "auto") this.out.note("clip property (not applied)");
    // a clip-path that is a clipPath of one user-space rect is cut to the rect (the box cut, clipRectOf); any other
    // is cut to the region of its clipPath after the element is drawn (clipRegionSince)
    const clip = this.clipRectOf(el, decl, m);
    const start = this.out.entities.length;
    this.body(name, el, m, style, layer, nest, chain);
    if (clip === "general") this.clipRegionSince(start, decl, m);
    else if (clip !== null) this.clipSince(start, clip, "text in a clip-path is not cut to it");
  }

  /**
   * The box a clip-path cuts an element to (SVG 1.1, 14.3): the clipPath it names must hold exactly one rect, with
   * no transform on the clipPath, the rect or the element, no clip-path or clip-rule on either, and no rounded corners,
   * and clipPathUnits must be userSpaceOnUse (or left out). The box is the rect in the element's user space `m`,
   * which must be axis-aligned for a box to be one. Null when the element has no clip-path, "general" for every
   * other clip-path (clipRegionSince cuts those to their region, or notes them when they are not one).
   */
  clipRectOf(el: XmlNode, decl: Map<string, string>, m: M): Box | "general" | null {
    const raw = decl.get("clip-path");
    if (raw === undefined || raw.trim() === "none") return null;
    const u = /^url\(\s*['"]?#([^'")\s]+)['"]?\s*\)$/.exec(raw.trim());
    const cp = u ? this.ids.get(u[1]) : undefined;
    if (!cp || localOf(cp.name) !== "clipPath") return "general";
    if (cp.attrs.clipPathUnits !== undefined && cp.attrs.clipPathUnits !== "userSpaceOnUse") return "general";
    const cpDecl = this.declOf(cp);
    if (cp.attrs.transform !== undefined || cpDecl.has("transform")) return "general";
    if ((cpDecl.get("clip-path") ?? "none") !== "none" || cpDecl.has("clip-rule")) return "general";
    if (cp.children.length !== 1 || localOf(cp.children[0].name) !== "rect") return "general";
    const rect = cp.children[0];
    const rectDecl = this.declOf(rect);
    if (rect.attrs.transform !== undefined || rectDecl.has("transform")) return "general";
    if ((rectDecl.get("clip-path") ?? "none") !== "none" || rectDecl.has("clip-rule")) return "general";
    if (rectDecl.has("display") || rectDecl.has("visibility")) return "general";
    if ([rect.attrs.rx, rect.attrs.ry].some((v) => v !== undefined && (lengthPx(v, this.vb.w) ?? 0) > 0)) return "general";
    // the element's own transform is not allowed either: its user space is then its parent's, which is `m`
    if (el.attrs.transform !== undefined || decl.has("transform")) return "general";
    if (Math.abs(m[1]) > 1e-9 || Math.abs(m[2]) > 1e-9) return "general";
    const x = len(rect.attrs.x, this.vb.w);
    const y = len(rect.attrs.y, this.vb.h);
    const w = len(rect.attrs.width, this.vb.w);
    const h = len(rect.attrs.height, this.vb.h);
    if (!(w > 0 && h > 0)) return "general";
    const a = applyM(m, x, y);
    const b = applyM(m, x + w, y + h);
    return { x0: Math.min(a.x, b.x), y0: Math.min(a.y, b.y), x1: Math.max(a.x, b.x), y1: Math.max(a.y, b.y) };
  }

  /**
   * The clipPath a clip-path value names (`url(#id)`), or null when it names none that is a clipPath.
   */
  clipRef(raw: string): XmlNode | null {
    const u = /^url\(\s*['"]?#([^'")\s]+)['"]?\s*\)$/.exec(raw.trim());
    const cp = u ? this.ids.get(u[1]) : undefined;
    return cp && localOf(cp.name) === "clipPath" ? cp : null;
  }

  /**
   * The clip-rule an element's outline is filled by: its own, else the nearest one its ancestors in the document set
   * (clip-rule is inherited), else nonzero.
   */
  clipRuleOf(el: XmlNode): string {
    for (let e: XmlNode | undefined = el; e; e = this.parents.get(e)) {
      const v = this.declOf(e).get("clip-rule");
      if (v !== undefined) return v.trim();
    }
    return "nonzero";
  }

  /**
   * The region of a clipPath in the user space `m` of the element it clips (SVG 1.1, 14.3.5): the union of its
   * children's outlines, each filled by its clip-rule, with the clipPath's transform, the children's transforms, a
   * clip-path on a child (which intersects that child's outline) and a clip-path on the clipPath itself (which
   * intersects the whole) applied. `box` is the clipped element's box in its own user space, for
   * objectBoundingBox units (a clipPath with no box is "unsupported"). Children that are not shapes (a g, an image)
   * are not part of a clip and are skipped; a text child, a reference that is not a clipPath, and a clip nested
   * deeper than MAX_CLIP_DEPTH (a recursive reference) are "unsupported", so the element is drawn unclipped.
   */
  clipPathRegion(cp: XmlNode, m: M, box: () => Box | null, depth: number, chain: readonly XmlNode[] = []): Region | "unsupported" {
    if (depth > MAX_CLIP_DEPTH || localOf(cp.name) !== "clipPath") return "unsupported";
    const path = [...chain, cp];
    const cpDecl = this.declOf(cp);
    let base = mul(m, parseTransform(cp.attrs.transform));
    if (cp.attrs.clipPathUnits === "objectBoundingBox") {
      const b = box();
      if (!b) return "unsupported";
      // the fractions 0 to 1 of the element's box, mapped to its user space
      base = mul(base, [b.x1 - b.x0, 0, 0, b.y1 - b.y0, b.x0, b.y0]);
    }
    let region: Region = [];
    for (const c of cp.children) {
      const name = localOf(c.name);
      if (name === "text") return "unsupported";
      if (!CLIP_SHAPES.has(name) && name !== "use") continue;
      const cdecl = this.declOf(c);
      if (cdecl.get("display") === "none" || cdecl.get("visibility") === "hidden" || cdecl.get("visibility") === "collapse") continue;
      // the outline of the child in its own user space (a use's target, under the use's x and y and the target's transform)
      let target = c;
      let pre: M = ID;
      if (name === "use") {
        const href = c.attrs.href ?? c.attrs["xlink:href"] ?? "";
        const t = href.startsWith("#") ? this.ids.get(href.slice(1)) : undefined;
        if (!t) continue;
        const tn = localOf(t.name);
        if (tn === "text") return "unsupported";
        if (!CLIP_SHAPES.has(tn)) continue;
        target = t;
        pre = mul(translate(len(c.attrs.x, this.vb.w), len(c.attrs.y, this.vb.h)), parseTransform(t.attrs.transform));
      }
      const tdecl = this.declOf(target);
      if (target !== c && (tdecl.get("display") === "none" || tdecl.get("visibility") === "hidden")) continue;
      const subs = this.geometry(localOf(target.name), target);
      const local = subs.map((s) => flatten(s).map((p) => applyM(pre, p.x, p.y)));
      const childM = mul(base, parseTransform(c.attrs.transform));
      const figures = local.map((f) => f.map((p) => applyM(childM, p.x, p.y)));
      const rule = tdecl.get("clip-rule")?.trim() ?? this.clipRuleOf(c);
      let outline: Region = rule === "evenodd" ? pathRegion(figures) : nonzeroRegion(figures);
      const own = cdecl.get("clip-path");
      // a clip-path that names no clipPath, or closes a cycle back to one being read, is ignored (SVG 1.1 14.3.5 calls
      // a recursive reference an error; the reference renderers draw the clip without that link)
      const ref = own !== undefined && own.trim() !== "none" ? this.clipRef(own) : null;
      if (ref && !path.includes(ref)) {
        const inner = this.clipPathRegion(ref, childM, () => boxOf(local), depth + 1, path);
        if (inner === "unsupported") return "unsupported";
        outline = combine(outline, "and", inner) ?? outline;
      }
      region = combine(region, "or", outline) ?? region;
    }
    const self = cpDecl.get("clip-path");
    const selfRef = self !== undefined && self.trim() !== "none" ? this.clipRef(self) : null;
    if (selfRef && !path.includes(selfRef)) {
      const inner = this.clipPathRegion(selfRef, m, box, depth + 1, path);
      if (inner === "unsupported") return "unsupported";
      region = combine(region, "and", inner) ?? region;
    }
    return region;
  }

  /**
   * Cuts what an element drew since entity `start` to the region of its clip-path (clipPathRegion, in the element's
   * user space `m`). The element's box for objectBoundingBox units is the box of what it drew (its fill geometry,
   * no stroke), mapped back into its user space. A clip-path the reader cannot take is noted and the element drawn
   * unclipped.
   */
  clipRegionSince(start: number, decl: Map<string, string>, m: M): void {
    const cp = this.clipRef(decl.get("clip-path") ?? "none");
    const inv = invertM(m);
    const box = (): Box | null => {
      if (!inv) return null;
      const pts: Pt[] = [];
      for (const e of this.out.entities.slice(start)) {
        const s = e.shape;
        if (s.kind === "fill") for (const r of s.rings) pts.push(...r);
        else if (s.kind === "polyline") pts.push(...s.points);
        else if (s.kind === "strokes") for (const [a, b] of s.segments) pts.push(a, b);
        else if (s.kind === "arc") {
          const ry = s.radiusY ?? s.radius;
          pts.push({ x: s.center.x - s.radius, y: s.center.y - ry }, { x: s.center.x + s.radius, y: s.center.y + ry });
        } else if (s.kind === "picture") pts.push(...s.corners);
      }
      return pts.length ? boxOf([pts.map((p) => applyM(inv, p.x, p.y))]) : null;
    };
    const region = cp ? this.clipPathRegion(cp, m, box, 0) : "unsupported";
    if (region === "unsupported") {
      this.out.note(CLIP_NOTE);
      return;
    }
    this.cutRegionSince(start, region);
  }

  /**
   * Cuts what was drawn since entity `start` to a region (drawing coordinates). A fill is cut as its outline's
   * even-odd area, with the region as polygons; a line is cut to the pieces of it inside the region, so a cut
   * stroke never runs along the clip's edge; an arc wholly inside is kept as an arc. A text is not cut (noted), and
   * a picture is kept whole (noted). An empty region draws nothing.
   */
  cutRegionSince(start: number, region: Region): void {
    const drawn = this.out.entities.splice(start);
    for (const e of drawn) {
      const shape = e.shape;
      if (shape.kind === "fill") {
        const cut = cutFigures(shape.rings, region);
        if (cut === null) this.out.entities.push(e);
        else if (cut.length) this.out.entities.push({ ...e, shape: { kind: "fill", rings: cut } });
      } else if (shape.kind === "polyline") {
        for (const run of clipStroke(shape.points, shape.closed, region))
          this.out.entities.push({ ...e, shape: { kind: "polyline", points: run.points, closed: run.closed } });
      } else if (shape.kind === "strokes") {
        for (const [a, b] of shape.segments)
          for (const run of clipStroke([a, b], false, region))
            for (let k = 0; k + 1 < run.points.length; k++)
              this.out.entities.push({ ...e, shape: { kind: "strokes", segments: [[run.points[k], run.points[k + 1]]] } });
      } else if (shape.kind === "arc") {
        // an arc is cut as the polyline it is drawn with, unless it lies wholly inside the region and stays an arc
        const steps = Math.max(8, Math.ceil(Math.abs(shape.sweepAngle) / 5));
        const ry = shape.radiusY ?? shape.radius;
        const pts: Pt[] = [];
        for (let i = 0; i <= steps; i++) {
          const a = ((shape.startAngle + (shape.sweepAngle * i) / steps) * Math.PI) / 180;
          pts.push({ x: shape.center.x + shape.radius * Math.cos(a), y: shape.center.y + ry * Math.sin(a) });
        }
        // a whole circle's last point is its first again: the ring is cut without it
        const closed = Math.abs(shape.sweepAngle) >= 360 - 1e-9;
        const ring = closed ? pts.slice(0, -1) : pts;
        const runs = clipStroke(ring, closed, region);
        if (runs.length === 1 && runs[0].points.length === ring.length) this.out.entities.push(e);
        else for (const run of runs) this.out.entities.push({ ...e, shape: { kind: "polyline", points: run.points, closed: run.closed } });
      } else if (shape.kind === "text") {
        this.out.note("text in a clip-path is not cut to it");
        this.out.entities.push(e);
      } else if (shape.kind === "picture") {
        this.out.note(PICTURE_CLIP_NOTE);
        this.out.entities.push(e);
      } else {
        this.out.entities.push(e);
      }
    }
  }

  /** Draws one element of the kinds render dispatches, in the matrix, style and layer it was given. */
  body(name: string, el: XmlNode, m: M, style: CStyle, layer: string, nest: number, chain: readonly string[]): void {
    if (name === "g" || name === "a") {
      let childLayer = layer;
      if (name === "g" && el.attrs["inkscape:groupmode"] === "layer") childLayer = el.attrs["inkscape:label"] ?? el.attrs.id ?? layer;
      else if (name === "g" && nest === 0 && el.attrs.id) childLayer = el.attrs.id;
      this.children(el, m, style, childLayer, nest + 1, chain);
    } else if (name === "svg") {
      const x = len(el.attrs.x, this.vb.w);
      const y = len(el.attrs.y, this.vb.h);
      const w = len(el.attrs.width, this.vb.w, this.vb.w);
      const h = len(el.attrs.height, this.vb.h, this.vb.h);
      const vb = parseViewBox(el.attrs.viewBox);
      const inner = mul(mul(m, translate(x, y)), vb ? viewBoxMatrix(vb, w, h, el.attrs.preserveAspectRatio ?? "xMidYMid meet") : ID);
      const start = this.out.entities.length;
      this.children(el, inner, style, layer, nest + 1, chain);
      this.clipToViewport(start, el, mul(m, translate(x, y)), w, h);
    } else if (name === "switch") {
      const pick = el.children.find((c) => applies(c));
      if (pick) this.render(pick, m, style, layer, nest + 1, chain);
    } else if (name === "use") {
      this.use(el, m, style, layer, nest, chain);
    } else if (name === "text") {
      this.text(el, m, style, layer);
    } else if (name === "image") {
      this.image(el, m, style, layer);
    } else {
      this.shape(name, el, m, style, layer);
    }
  }

  /**
   * A transform-origin as a point in user units: one or two of left, center, right, top, bottom, a length or a
   * percentage of the viewBox. Null when it is not one (the origin is then left at 0 0).
   */
  originOf(raw: string): Pt | null {
    const words = raw.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0 || words.length > 2) return null;
    const x = words[0];
    const y = words[1] ?? "center";
    const horizontal = (v: string): number | null =>
      v === "left" ? 0 : v === "center" ? this.vb.w / 2 : v === "right" ? this.vb.w : lengthPx(v, this.vb.w);
    const vertical = (v: string): number | null =>
      v === "top" ? 0 : v === "center" ? this.vb.h / 2 : v === "bottom" ? this.vb.h : lengthPx(v, this.vb.h);
    const ox = horizontal(x);
    const oy = vertical(y);
    return ox === null || oy === null ? null : { x: ox, y: oy };
  }

  /**
   * Cuts what a viewport element drew since entity `start` to its box: (0, 0) to (w, h) in the user space `m` it
   * is in. Not cut when the element's overflow is visible, or when the space is rotated or skewed (the box is then
   * not a box in the drawing; noted).
   */
  clipToViewport(start: number, el: XmlNode, m: M, w: number, h: number): void {
    const overflow = this.declOf(el).get("overflow") ?? el.attrs.overflow ?? "hidden";
    if (overflow === "visible" || overflow === "auto") return;
    if (Math.abs(m[1]) > 1e-9 || Math.abs(m[2]) > 1e-9) {
      this.out.note("viewport not cut (rotated or skewed)");
      return;
    }
    const a = applyM(m, 0, 0);
    const b = applyM(m, w, h);
    this.clipSince(start, { x0: Math.min(a.x, b.x), y0: Math.min(a.y, b.y), x1: Math.max(a.x, b.x), y1: Math.max(a.y, b.y) });
  }

  /**
   * Cuts what was drawn since entity `start` to a viewport's box (a nested svg or symbol clips its content, as
   * overflow hidden does by default). A text is not cut (noted); a picture gets the box as its clip.
   */
  clipSince(start: number, box: Box, textNote = "text in a viewport is not cut to it"): void {
    const drawn = this.out.entities.splice(start);
    const inBox = (p: Pt): boolean => p.x >= box.x0 - 1e-9 && p.x <= box.x1 + 1e-9 && p.y >= box.y0 - 1e-9 && p.y <= box.y1 + 1e-9;
    for (const e of drawn) {
      const shape = e.shape;
      // what lies wholly inside the box is kept as it is (an arc stays an arc, a closed outline closed)
      const whole =
        shape.kind === "polyline" ? shape.points.every(inBox)
        : shape.kind === "fill" ? shape.rings.every((r) => r.every(inBox))
        : shape.kind === "strokes" ? shape.segments.every(([a, b]) => inBox(a) && inBox(b))
        : shape.kind === "arc"
          ? inBox({ x: shape.center.x - shape.radius, y: shape.center.y - (shape.radiusY ?? shape.radius) }) &&
            inBox({ x: shape.center.x + shape.radius, y: shape.center.y + (shape.radiusY ?? shape.radius) })
          : shape.kind === "picture" ? shape.corners.every(inBox)
          : false;
      if (whole) {
        this.out.entities.push(e);
        continue;
      }
      if (shape.kind === "polyline") {
        for (const run of clipPolyline(shape.points, shape.closed, box))
          this.out.entities.push({ ...e, shape: { kind: "polyline", points: run, closed: false } });
      } else if (shape.kind === "fill") {
        const rings = shape.rings.map((r) => clipRing(r, box)).filter((r) => r.length >= 3);
        if (rings.length) this.out.entities.push({ ...e, shape: { kind: "fill", rings } });
      } else if (shape.kind === "strokes") {
        const segs = shape.segments.flatMap(([a, b]) => {
          const c = clipSegment(a, b, box);
          return c ? [c] : [];
        });
        if (segs.length) this.out.entities.push({ ...e, shape: { kind: "strokes", segments: segs } });
      } else if (shape.kind === "picture") {
        this.out.entities.push({ ...e, shape: { ...shape, clip: [
          { x: box.x0, y: box.y0 }, { x: box.x1, y: box.y0 }, { x: box.x1, y: box.y1 }, { x: box.x0, y: box.y1 },
        ] } });
      } else if (shape.kind === "arc") {
        // an arc is cut as the polyline it is drawn with
        const steps = Math.max(8, Math.ceil(Math.abs(shape.sweepAngle) / 5));
        const ry = shape.radiusY ?? shape.radius;
        const pts: Pt[] = [];
        for (let i = 0; i <= steps; i++) {
          const a = ((shape.startAngle + (shape.sweepAngle * i) / steps) * Math.PI) / 180;
          pts.push({ x: shape.center.x + shape.radius * Math.cos(a), y: shape.center.y + ry * Math.sin(a) });
        }
        for (const run of clipPolyline(pts, false, box))
          this.out.entities.push({ ...e, shape: { kind: "polyline", points: run, closed: false } });
      } else if (shape.kind === "text") {
        this.out.note(textNote);
        this.out.entities.push(e);
      } else {
        this.out.entities.push(e);
      }
    }
  }

  /** Renders the child elements of a container. */
  children(el: XmlNode, m: M, style: CStyle, layer: string, nest: number, chain: readonly string[]): void {
    for (const c of el.children) this.render(c, m, style, layer, nest, chain);
  }

  /** A use: its target drawn at the use's position, or a symbol drawn into the use's size. */
  use(el: XmlNode, m: M, style: CStyle, layer: string, nest: number, chain: readonly string[]): void {
    const href = el.attrs.href ?? el.attrs["xlink:href"];
    if (!href || !href.startsWith("#")) {
      this.out.note("use of an external file (not followed)");
      return;
    }
    const id = href.slice(1);
    const target = this.ids.get(id);
    if (!target) {
      this.out.note("use target not found (not drawn)");
      return;
    }
    if (chain.includes(id)) {
      this.out.skip("use (cycle)");
      return;
    }
    const mu = mul(m, translate(len(el.attrs.x, this.vb.w), len(el.attrs.y, this.vb.h)));
    const next = [...chain, id];
    if (localOf(target.name) === "symbol") {
      const decl = this.declOf(target);
      if (decl.get("display") === "none") return;
      const w = len(el.attrs.width, this.vb.w, this.vb.w);
      const h = len(el.attrs.height, this.vb.h, this.vb.h);
      const vb = parseViewBox(target.attrs.viewBox);
      const inner = vb ? mul(mu, viewBoxMatrix(vb, w, h, target.attrs.preserveAspectRatio ?? "xMidYMid meet")) : mu;
      const start = this.out.entities.length;
      this.children(target, inner, this.styleOf(style, decl), layer, nest + 1, next);
      this.clipToViewport(start, target, mu, w, h);
      return;
    }
    this.render(target, mu, style, layer, nest + 1, next);
  }

  /**
   * An image element: its picture on its box, fitted by preserveAspectRatio, or its outline when the
   * picture is not given (or is an SVG). Corners go in the order DXF's picture uses: bottom left, bottom
   * right, top right, top left, so a picture that is not mirrored has no flip.
   */
  image(el: XmlNode, m: M, style: CStyle, layer: string): void {
    if (!style.visible) return;
    const href = (el.attrs.href ?? el.attrs["xlink:href"] ?? "").trim();
    let bytes: Uint8Array | null = null;
    let file = "";
    if (href.toLowerCase().startsWith("data:")) {
      const data = dataUrlBytes(href);
      if (!data) {
        this.out.note("image data URL not read");
        this.out.skip("image");
        return;
      }
      if (data.mime !== "image/svg+xml") bytes = data.bytes;
    } else if (href) {
      file = hrefFileName(href);
      bytes = this.images.get(file.toUpperCase()) ?? null;
      if (!bytes) this.missing.add(file);
    }
    const nat = bytes ? pictureSize(bytes) : null;
    // a missing width or height is the picture's own, kept in its proportion when the other is given
    const x = len(el.attrs.x, this.vb.w);
    const y = len(el.attrs.y, this.vb.h);
    let w = lengthPx(el.attrs.width, this.vb.w);
    let h = lengthPx(el.attrs.height, this.vb.h);
    if (nat) {
      if (w === null && h === null) [w, h] = [nat.width, nat.height];
      else if (w === null) w = (h as number) * (nat.width / nat.height);
      else if (h === null) h = w * (nat.height / nat.width);
    }
    if (w === null || h === null || !(w > 0 && h > 0)) {
      this.out.skip("image");
      return;
    }
    // the picture's rectangle inside the box: the viewBox fit of its pixels (none stretches)
    const par = (el.attrs.preserveAspectRatio ?? "xMidYMid meet").trim();
    const fit = nat ? viewBoxMatrix({ x: 0, y: 0, w: nat.width, h: nat.height }, w, h, par) : null;
    const rect = nat && fit ? { x0: x + fit[4], y0: y + fit[5], x1: x + fit[4] + nat.width * fit[0], y1: y + fit[5] + nat.height * fit[3] } : { x0: x, y0: y, x1: x + w, y1: y + h };
    const box = { x0: x, y0: y, x1: x + w, y1: y + h };
    const onDrawing = (r: { x0: number; y0: number; x1: number; y1: number }): [Pt, Pt, Pt, Pt] => {
      const bl = applyM(m, r.x0, r.y1);
      const br = applyM(m, r.x1, r.y1);
      const tr = applyM(m, r.x1, r.y0);
      const tl = applyM(m, r.x0, r.y0);
      return [bl, br, tr, tl];
    };
    if (bytes && nat) {
      // a slice overflows its box, which then cuts the picture
      const clip = /\bslice\b/.test(par) && par.split(/\s+/)[0] !== "none" ? onDrawing(box) : null;
      this.out.entities.push({
        type: "IMAGE",
        layer,
        shape: { kind: "picture", corners: onDrawing(rect), clip, file, bytes },
        style: { color: 0, weight: null, lineType: null },
      });
      return;
    }
    if (bytes) {
      // a picture whose size is not in its header is stretched to its box
      this.out.entities.push({ type: "IMAGE", layer, shape: { kind: "picture", corners: onDrawing(rect), clip: null, file, bytes }, style: { color: 0, weight: null, lineType: null } });
      this.out.note("image size not read (stretched to its box)");
      return;
    }
    // the picture is not given: its outline, in the element's colour
    this.out.skip("image");
    const c = parseColor(style.color);
    const color = c && c !== "current" ? c.rgb : 0;
    const ring = onDrawing(box);
    this.out.entities.push({ type: "IMAGE", layer, shape: { kind: "polyline", points: [...ring, ring[0]], closed: true }, style: { color, weight: null, lineType: null } });
  }

  /** The subpaths of a shape element, in its user units; none when it has no geometry. */
  geometry(name: string, el: XmlNode): Sub[] {
    const a = el.attrs;
    const vw = this.vb.w;
    const vh = this.vb.h;
    if (name === "path") return parsePath(a.d ?? "");
    if (name === "rect") {
      const x = len(a.x, vw);
      const y = len(a.y, vh);
      const w = len(a.width, vw);
      const h = len(a.height, vh);
      if (!(w > 0 && h > 0)) return [];
      let rx = lengthPx(a.rx, vw);
      let ry = lengthPx(a.ry, vh);
      if (rx === null && ry === null) rx = ry = 0;
      else if (rx === null) rx = ry;
      else if (ry === null) ry = rx;
      const cr = Math.min(Math.max(rx ?? 0, 0), w / 2);
      const cs = Math.min(Math.max(ry ?? 0, 0), h / 2);
      if (cr <= 0 || cs <= 0) {
        const p = [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }];
        return [{ start: p[0], ops: [{ k: "L", p: p[1] }, { k: "L", p: p[2] }, { k: "L", p: p[3] }, { k: "L", p: p[0] }], closed: true }];
      }
      const arc = (cx: number, cy: number, t1: number, p: Pt): Op => ({ k: "A", cx, cy, rx: cr, ry: cs, phi: 0, t1, dt: Math.PI / 2, p });
      return [
        {
          start: { x: x + cr, y },
          ops: [
            { k: "L", p: { x: x + w - cr, y } },
            arc(x + w - cr, y + cs, -Math.PI / 2, { x: x + w, y: y + cs }),
            { k: "L", p: { x: x + w, y: y + h - cs } },
            arc(x + w - cr, y + h - cs, 0, { x: x + w - cr, y: y + h }),
            { k: "L", p: { x: x + cr, y: y + h } },
            arc(x + cr, y + h - cs, Math.PI / 2, { x, y: y + h - cs }),
            { k: "L", p: { x, y: y + cs } },
            arc(x + cr, y + cs, Math.PI, { x: x + cr, y }),
          ],
          closed: true,
        },
      ];
    }
    if (name === "circle" || name === "ellipse") {
      let rx: number;
      let ry: number;
      if (name === "circle") rx = ry = len(a.r, this.diag);
      else {
        const ex = lengthPx(a.rx, vw);
        const ey = lengthPx(a.ry, vh);
        rx = ex ?? ey ?? 0;
        ry = ey ?? ex ?? 0;
      }
      if (!(rx > 0 && ry > 0)) return [];
      const cx = len(a.cx, vw);
      const cy = len(a.cy, vh);
      const start = { x: cx + rx, y: cy };
      return [{ start, ops: [{ k: "A", cx, cy, rx, ry, phi: 0, t1: 0, dt: TWO_PI, p: start }], closed: true }];
    }
    if (name === "line") {
      const p = { x: len(a.x1, vw), y: len(a.y1, vh) };
      return [{ start: p, ops: [{ k: "L", p: { x: len(a.x2, vw), y: len(a.y2, vh) } }], closed: false }];
    }
    if (name === "polyline" || name === "polygon") {
      const nums = (a.points ?? "").match(/[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/g)?.map(Number) ?? [];
      const pts: Pt[] = [];
      for (let i = 0; i + 1 < nums.length; i += 2) pts.push({ x: nums[i], y: nums[i + 1] });
      if (pts.length < 2) return [];
      return [{ start: pts[0], ops: pts.slice(1).map((p) => ({ k: "L" as const, p })), closed: name === "polygon" }];
    }
    return [];
  }

  /** A shape's fill and outline. */
  shape(name: string, el: XmlNode, m: M, style: CStyle, layer: string): void {
    if (!style.visible) return;
    const subs = this.geometry(name, el);
    if (subs.length === 0) return;
    const type = name.toUpperCase();
    const lin = linScale(m);

    const fillStart = this.out.entities.length;
    if (name !== "line") {
      const userRings = subs.map((s) => flatten(s));
      const fill = this.paintOf(style.fill, style.color, { m, box: boxOf(userRings) });
      if (fill) {
        let rings = userRings.map((r) => r.map((p) => applyM(m, p.x, p.y))).filter((r) => r.length >= 3);
        // an even-odd fill of one ring that crosses itself is the region the even-odd rule fills (evenOddRings)
        if (style.fillRule === "evenodd" && rings.length === 1) rings = evenOddRings(rings[0]);
        if (rings.length) {
          if (rings.length > 1 && style.fillRule === "nonzero") this.out.note("nonzero fill drawn as even-odd");
          // a laid gradient's stops carry their own opacity, so the fill's alpha is 1 there
          const alpha = fill.gradient ? 1 : fill.alpha;
          this.out.entities.push({
            type,
            layer,
            shape: { kind: "fill", rings },
            style: { color: fill.rgb, weight: null, lineType: null, ...seeThrough(alpha * style.fillOpacity * style.opacity), ...(fill.gradient ? { gradient: fill.gradient } : {}) },
          });
        }
      }
    }

    const stroke = this.paintOf(style.stroke, style.color);
    const width = lengthPx(style.strokeWidth, this.diag) ?? 1;
    if (stroke && width > 0) {
      const weight = width * lin * this.mm;
      const lineType = this.dashOf(style.strokeDash, lin);
      const sty: DxfStyle = { color: stroke.rgb, weight, lineType, ...seeThrough(stroke.alpha * style.strokeOpacity * style.opacity) };
      for (const sub of subs) {
        const arc = circleArc(sub, m);
        if (arc) {
          this.out.entities.push({ type, layer, shape: { kind: "arc", center: arc.center, radius: arc.radius, startAngle: arc.start, sweepAngle: arc.sweep }, style: sty });
          continue;
        }
        const pts = flatten(sub).map((p) => applyM(m, p.x, p.y));
        if (pts.length >= 2) this.out.entities.push({ type, layer, shape: { kind: "polyline", points: pts, closed: sub.closed }, style: sty });
      }
    }
    // paint-order with the stroke first: the fill's entities (drawn before the stroke's) move to after them. Rodeo
    // draws the entities of a file in order, so the stroke is then under the fill's position as the SVG paints it.
    if (strokeFirst(style.paintOrder) && this.out.entities.length > fillStart) {
      const drawn = this.out.entities.splice(fillStart);
      const fills = drawn.filter((e) => e.shape.kind === "fill");
      const rest = drawn.filter((e) => e.shape.kind !== "fill");
      if (fills.length > 0 && rest.length > 0) this.out.note("paint-order: stroke first");
      this.out.entities.push(...rest, ...fills);
    }
  }

  /** The text runs of a text element: its own text, then each tspan or textPath in order. */
  runs(el: XmlNode, style: CStyle): Run[] {
    const out: Run[] = [];
    const cur = { x: len(firstOf(el.attrs.x), this.vb.w), y: len(firstOf(el.attrs.y), this.vb.h), rot: rotateOf(el.attrs.rotate) };
    cur.x += len(firstOf(el.attrs.dx), this.vb.w);
    cur.y += len(firstOf(el.attrs.dy), this.vb.h);
    const walk = (node: XmlNode, st: CStyle, pos: { x: number; y: number; rot: number }): void => {
      const own = node.text.replace(/\s+/g, " ").trim();
      if (own) out.push({ text: own, x: pos.x, y: pos.y, rotate: pos.rot, style: st });
      for (const c of node.children) {
        const cn = localOf(c.name);
        if (cn !== "tspan" && cn !== "textPath" && cn !== "a") continue;
        const cs = this.styleOf(st, this.declOf(c));
        if (cn === "textPath") this.out.note("textPath (drawn flat, at its start)");
        const p = { x: pos.x, y: pos.y, rot: pos.rot };
        if (c.attrs.x !== undefined) p.x = len(firstOf(c.attrs.x), this.vb.w);
        if (c.attrs.y !== undefined) p.y = len(firstOf(c.attrs.y), this.vb.h);
        if (c.attrs.rotate !== undefined) p.rot = rotateOf(c.attrs.rotate);
        p.x += len(firstOf(c.attrs.dx), this.vb.w);
        p.y += len(firstOf(c.attrs.dy), this.vb.h);
        if (c.attrs.x === undefined && c.attrs.y === undefined) this.out.note("text run placed without measuring its advance");
        walk(c, cs, p);
      }
    };
    walk(el, style, cur);
    return out;
  }

  /** A text element: one `text` shape per run with fill, in the drawing's units. */
  text(el: XmlNode, m: M, style: CStyle, layer: string): void {
    if (!style.visible) return;
    const lin = linScale(m);
    for (const run of this.runs(el, style)) {
      if (!run.style.visible) continue;
      const fill = this.paintOf(run.style.fill, run.style.color);
      if (!fill) continue;
      const at = applyM(m, run.x, run.y);
      const r = (run.rotate * Math.PI) / 180;
      const dir = applyM(m, Math.cos(r), Math.sin(r));
      const dirOrigin = applyM(m, 0, 0);
      const rotation = (((Math.atan2(dir.y - dirOrigin.y, dir.x - dirOrigin.x) / DEG) % 360) + 360) % 360;
      const size = lengthPx(run.style.fontSize, this.diag) ?? DEFAULT_FONT;
      const hAlign = run.style.anchor === "middle" ? 2 : run.style.anchor === "end" ? 3 : 1;
      const shape: DxfShape = { kind: "text", at, text: run.text, height: size * lin * CAP_HEIGHT, rotation, hAlign, vAlign: 2 };
      this.out.entities.push({ type: "TEXT", layer, shape, style: { color: fill.rgb, weight: null, lineType: null, ...seeThrough(fill.alpha * run.style.fillOpacity * run.style.opacity) } });
    }
  }
}

/** The first angle of a rotate list, in degrees. */
function rotateOf(raw: string | undefined): number {
  const v = firstOf(raw);
  return v === undefined ? 0 : Number(v) || 0;
}

/** Whether a switch child applies: no required extension, and English (or no) language. */
function applies(el: XmlNode): boolean {
  if (el.attrs.requiredExtensions !== undefined) return false;
  const lang = el.attrs.systemLanguage;
  if (lang === undefined) return true;
  return lang.split(",").some((l) => {
    const t = l.trim().toLowerCase();
    return t === "en" || t.startsWith("en-");
  });
}

function parseViewBox(raw: string | undefined): ViewBox | null {
  if (raw === undefined) return null;
  const n = raw.split(/[\s,]+/).filter(Boolean).map(Number);
  if (n.length !== 4 || n.some((v) => !Number.isFinite(v))) return null;
  if (!(n[2] > 0 && n[3] > 0)) return null;
  return { x: n[0], y: n[1], w: n[2], h: n[3] };
}

/** Parses a stylesheet's rules: element, class, id, attribute and compound selectors, joined by descendant and child combinators, in comma lists; anything else is noted and skipped. */
export function parseSheet(css: string, out: Out): Rule[] {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const rules: Rule[] = [];
  let order = 0;
  let i = 0;
  while (i < text.length) {
    const open = text.indexOf("{", i);
    if (open < 0) break;
    const prelude = text.slice(i, open).trim();
    let depth = 1;
    let j = open + 1;
    while (j < text.length && depth > 0) {
      if (text[j] === "{") depth++;
      else if (text[j] === "}") depth--;
      j++;
    }
    const body = text.slice(open + 1, depth === 0 ? j - 1 : j);
    i = j;
    if (!prelude) continue;
    if (prelude.startsWith("@")) {
      out.note("CSS at-rule not handled");
      continue;
    }
    const decls = parseDecls(body);
    for (const part of prelude.split(",")) {
      const selector = parseComplex(part.trim());
      if (!selector) {
        out.note("CSS selector not handled");
        continue;
      }
      rules.push({ selector, order: order++, decls });
    }
  }
  return rules.sort((a, b) => a.selector.spec - b.selector.spec || a.order - b.order);
}

/**
 * The document text with the entities its DOCTYPE declares expanded in its body (the DOCTYPE itself is left
 * for the XML reader to skip). Internal entities with a value are expanded, and what they hold is read as
 * markup, so an entity can add elements. An external (SYSTEM or PUBLIC) entity and a parameter entity are
 * not read and are noted. An entity name the DOCTYPE does not declare is left as written. Throws when the
 * expansion would pass MAX_ENTITY_TEXT, so a file built to grow is refused rather than read.
 */
export function expandEntities(src: string, out: Out): string {
  const doctype = /<!DOCTYPE[^[>]*\[([\s\S]*?)\]\s*>/.exec(src);
  if (!doctype) return src;
  const subset = doctype[1];
  const decls = new Map<string, string>();
  for (const m of subset.matchAll(/<!ENTITY\s+([^\s%"'<>]+)\s+(?:"([^"]*)"|'([^']*)')\s*>/g)) decls.set(m[1], m[2] ?? m[3] ?? "");
  for (const _ of subset.matchAll(/<!ENTITY\s+[^\s%"'<>]+\s+(?:SYSTEM|PUBLIC)\b/g)) out.note("external entity (not read)");
  for (const _ of subset.matchAll(/<!ENTITY\s+%/g)) out.note("parameter entity (not read)");
  if (decls.size === 0) return src;
  let total = 0;
  const expand = (text: string, depth: number): string => {
    if (!text.includes("&")) return text;
    return text.replace(/&([A-Za-z_][\w.-]*);/g, (whole, name: string) => {
      const v = decls.get(name);
      if (v === undefined) return whole;
      if (depth >= MAX_ENTITY_DEPTH) throw new Error("the SVG's entities nest too deep to read");
      total += v.length;
      if (total > MAX_ENTITY_TEXT) throw new Error("the SVG's entities expand to too much text to read");
      out.note("entity reference expanded");
      return expand(v, depth + 1);
    });
  };
  const end = doctype.index + doctype[0].length;
  return src.slice(0, end) + expand(src.slice(end), 0);
}

/**
 * Reads an SVG document into a drawing and its notes. `images` gives the pictures named beside the SVG, by
 * upper-case base name (see the header). Throws an Error that says it is not an SVG when the text does not
 * read as XML or its root is not svg.
 */
/**
 * The reader with its document read: the entities expanded, the root checked, each id and parent recorded and the
 * style sheets parsed (the setup parseSvgReport starts from). Throws the same errors as parseSvgReport.
 */
export function setUp(text: string, images: ReadonlyMap<string, Uint8Array> = new Map()): { reader: Reader; root: XmlNode } {
  // a fresh read starts at the initial font size: the root's own lengths (its clip-path box) are taken in it, not in
  // the last element of an earlier read
  emPx = DEFAULT_FONT;
  const reader = new Reader(images);
  const src = expandEntities(text.replace(/^\ufeff/, ""), reader.out);
  let root: XmlNode;
  try {
    root = parseXml(src);
  } catch {
    throw new Error("not an SVG file: it does not read as XML");
  }
  const rootName = localOf(root.name);
  if (rootName !== "svg" || (root.name.includes(":") && root.name.slice(0, root.name.indexOf(":")) !== "svg")) {
    throw new Error(`not an SVG file: the root element is <${root.name}>, not <svg>`);
  }

  const stack: XmlNode[] = [root];
  for (let n = stack.pop(); n; n = stack.pop()) {
    const id = n.attrs.id;
    if (id !== undefined && !reader.ids.has(id)) reader.ids.set(id, n);
    for (const c of n.children) reader.parents.set(c, n);
    for (let k = n.children.length - 1; k >= 0; k--) stack.push(n.children[k]);
  }
  const sheets = findAll(root, "style");
  reader.rules = parseSheet(sheets.map((s) => s.text).join("\n"), reader.out);
  return { reader, root };
}

export function parseSvgReport(text: string, images: ReadonlyMap<string, Uint8Array> = new Map()): SvgReport {
  const { reader, root } = setUp(text, images);

  // the root's size and viewBox: the user units are the viewBox's, scaled to the size in millimetres
  const vb = parseViewBox(root.attrs.viewBox);
  const sizeOf = (raw: string | undefined, dim: number | undefined): number => {
    const v = raw === undefined || raw.trim().endsWith("%") ? null : lengthPx(raw, dim ?? 0);
    return v !== null && v > 0 ? v : dim ?? 300;
  };
  const W = sizeOf(root.attrs.width, vb?.w);
  const H = sizeOf(root.attrs.height, vb?.h);
  const view: ViewBox = vb ?? { x: 0, y: 0, w: W, h: H };
  const par = (root.attrs.preserveAspectRatio ?? "xMidYMid meet").trim().split(/\s+/);
  const sx = W / view.w;
  const sy = H / view.h;
  const none = par[0] === "none";
  const s = none ? Math.min(sx, sy) : par.includes("slice") ? Math.max(sx, sy) : Math.min(sx, sy);
  const kx = none ? sx / s : 1;
  const ky = none ? sy / s : 1;
  reader.vb = view;
  reader.diag = Math.sqrt((view.w * view.w + view.h * view.h) / 2);
  reader.mm = s * MM_PER_PX;
  // user (x, y) to drawing units: origin at the viewBox's left, y up from its bottom. A viewBox aligned in a viewport
  // larger than it (the alignment of preserveAspectRatio, not `none`) starts that far in, from the viewport's corner
  let root0: M = [kx, 0, 0, -ky, -view.x * kx, (view.y + view.h) * ky];
  if (!none) {
    const align = par[0] === "defer" ? (par[1] ?? "xMidYMid") : (par[0] ?? "xMidYMid");
    const ax = /xMin/.test(align) ? 0 : /xMax/.test(align) ? 1 : 0.5;
    const ay = /YMin/.test(align) ? 0 : /YMax/.test(align) ? 1 : 0.5;
    const vh = H / s;
    const ox = (W / s - view.w) * ax;
    const oy = (vh - view.h) * ay;
    root0 = [1, 0, 0, -1, ox - view.x, view.y + vh - oy];
  }

  const rootStyle = reader.styleOf(INITIAL, reader.declOf(root));
  const m0 = mul(root0, parseTransform(root.attrs.transform));
  // the root's own clip-path cuts everything drawn in it, in the root's user space (m0), as a group's clip-path cuts
  // its content: the box cut when the clipPath is one rect, else the region cut (see render)
  const rootDecl = reader.declOf(root);
  const rootClip = reader.clipRectOf(root, rootDecl, m0);
  const rootStart = reader.out.entities.length;
  reader.children(root, m0, rootStyle, "0", 0, []);
  if (rootClip === "general") reader.clipRegionSince(rootStart, rootDecl, m0);
  else if (rootClip !== null) reader.clipSince(rootStart, rootClip, "text in a clip-path is not cut to it");

  const drawing: DxfDrawing = {
    entities: reader.out.entities,
    meshes: [],
    solids: [],
    skipped: reader.out.skipped,
    mmPerUnit: reader.mm,
    hiddenLayers: new Set<string>(),
    xrefs: [],
    ...(reader.missing.size > 0 ? { missingImages: [...reader.missing] } : {}),
  };
  return { drawing, notes: reader.out.notes };
}

/**
 * Reads an SVG document (the text of a .svg file) into a drawing in the same form a DXF or DGN reads to.
 * Throws an Error when the text is not an SVG. See parseSvgReport for the notes and for `images`.
 */
export function parseSvg(text: string, images: ReadonlyMap<string, Uint8Array> = new Map()): DxfDrawing {
  return parseSvgReport(text, images).drawing;
}

/** A paint's opacity (its colour's alpha times the opacities over it) as a style field: none when it is opaque. */
function seeThrough(alpha: number): { opacity?: number } {
  return alpha < 0.999 ? { opacity: Math.max(0, alpha) } : {};
}

/** The style table of a document for the checks: every element in document order, its declarations, computed style, fill, stroke and dash. */
export function styleTable(text: string): { rows: unknown[]; notes: Record<string, number> } {
  const { reader, root } = setUp(text);
  const rows: unknown[] = [];
  const paintValue = (p: Paint | null): unknown => (p === null ? null : p.gradient ? { rgb: p.rgb, alpha: p.alpha, approx: p.approx, gradient: p.gradient } : { rgb: p.rgb, alpha: p.alpha, approx: p.approx });
  const row = (el: XmlNode): void => {
    const d = reader.declOf(el);
    const style = reader.styleOf(INITIAL, d);
    const geo: PaintGeo = { m: ID, box: { x0: 0, y0: 0, x1: 10, y1: 5 } };
    const f = d.get("fill");
    const s = d.get("stroke");
    const color = d.get("color") ?? "black";
    rows.push({
      decls: [...d],
      style,
      fill: f === undefined ? null : paintValue(reader.paintOf(f, color, geo)),
      stroke: s === undefined ? null : paintValue(reader.paintOf(s, color)),
      dash: reader.dashOf(d.get("stroke-dasharray") ?? "none", 2) ?? null,
    });
  };
  const walk = (el: XmlNode): void => {
    row(el);
    for (const c of el.children) walk(c);
  };
  walk(root);
  return { rows, notes: reader.out.notes };
}

/**
 * The shapes of a document as the reader draws them, for the checks: every element in document order (a text element
 * gives its runs and not its children), each with the style it cascades to, in a 300 by 150 viewport.
 */
export function shapesTable(text: string): { entities: unknown[]; notes: Record<string, number> } {
  const { reader, root } = setUp(text);
  reader.vb = { x: 0, y: 0, w: 300, h: 150 };
  reader.diag = Math.hypot(300, 150) / Math.SQRT2;
  const walk = (el: XmlNode, parentM: M, parent: CStyle): void => {
    const style = reader.styleOf(parent, reader.declOf(el));
    const m = mul(parentM, parseTransform(el.attrs.transform));
    const name = localOf(el.name);
    if (name === "text") {
      reader.text(el, m, style, "0");
      return;
    }
    reader.shape(name, el, m, style, "0");
    for (const c of el.children) walk(c, m, style);
  };
  walk(root, ID, INITIAL);
  return { entities: reader.out.entities, notes: reader.out.notes };
}
