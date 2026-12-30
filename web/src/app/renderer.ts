// Canvas 2D renderer. World is y-up; the context transform maps it to device
// pixels. Stroke width is one CSS pixel (hairline) for objects, two for the
// selection. Handles and the tool overlay are drawn in CSS-pixel space.
// Objects off screen, and those too small to see at this zoom, are skipped
// before any drawing work (see scene.cullIndex()).

import { drawExtensionOverlays } from "./ext.ts";
import {
  type Affine,
  type BBox,
  type Clip,
  type DropShadow,
  type FillMapping,
  type GradientStop,
  type HatchFill,
  type LineMarkers,
  type ObjectInfo,
  type PageSize,
  type Pt,
  type Shape,
  type TileFill,
  type StyleOverride,
  type ViewportView,
  // drawsPenTs and fillPatternBitsTs answer for an object only when a layer pass has no batch answer
  // (penFlags, op 1247, is one call per pass: the flags are read per object from its byte).
  drawsPenTs,
  fillPatternBitsTs,
  PATTERN_BITS,
  PEN_PLAN,
  PEN_ROW,
  PEN_SHAPE,
  penFlags,
  writePenRow,
  markerBatch,
  markerPaths,
  markerPathsAt,
  type MarkerBatch,
  shadowOffset,
  withContainers,
} from "@rodeo.build/vwx";
import { prefs } from "./prefs.ts";
import { drawCloud } from "./planClouds.ts";
import { cropFrames, graphicsOf, type Graphics, withGraphic } from "./viewportOverrides.ts";
import { selectedCropGrips } from "./viewportGrips.ts";
import { store } from "./state.ts";
import { hiddenVersion } from "./hiddenObjects.ts";
import { lockedVersion } from "./lockedObjects.ts";
import type { PlanSelected, Scene, Selected } from "./scene.ts";
import type { View } from "./view.ts";
import type { CropPreview, FillPreview, MoveDelta, Painter, ToolOverlay } from "./tools.ts";
import { gridStep } from "./snap.ts";
import { bboxOfPoints, unionBBox } from "@rodeo.build/geom/geom";
import { touchMask } from "@rodeo.build/geom/boundsIndex";
import { buildGeom, type Geom } from "./shapePaths.ts";

/**
 * A hatch tile's motif strokes, by motif. The motifs are the same shapes on every redraw (shapes are replaced, not edited,
 * when they change, as scene.geometry relies on), so the stroke is built once per shape. The points, hidden edges, closed
 * flag and vertices it reads are kept with it, and a stroke is made again when any of them is another object.
 */
const motifStrokes = new WeakMap<Shape, { points: Shape["points"]; hidden: Shape["hidden"]; closed: boolean; vertices: Shape["vertices"]; stroke: Path2D | null }>();

function motifStroke(m: Shape): Path2D | null {
  const hit = motifStrokes.get(m);
  if (hit && hit.points === m.points && hit.hidden === m.hidden && hit.closed === m.closed && hit.vertices === m.vertices) return hit.stroke;
  const stroke = buildGeom(m).stroke;
  motifStrokes.set(m, { points: m.points, hidden: m.hidden, closed: m.closed, vertices: m.vertices, stroke });
  return stroke;
}
import { fillsShape, outlineOf } from "@rodeo.build/geom/appShapes";
import { MAX_HATCH_SEGMENTS, packHatchFamilies, tileCellOrigins, visibleHatchLines } from "@rodeo.build/geom/hatchLines";
import { fillFrames, OUT as FRAME_OUT } from "@rodeo.build/geom/fillFrames";
import { shadowFrame } from "@rodeo.build/geom/shadowFrame";
import { FONT, paintText } from "./textPaint.ts";
import { textFillCorners, textIsFilled } from "@rodeo.build/vwx/vwxTextFill";
import { t } from "./i18n.ts";
import { lookCanvas, onLookCanvas } from "./looks/canvasLook.ts";
import { liveSource, liveVersion, onLiveChange } from "./raster/live.ts";
import { layerPropsOf } from "./raster/layerProps.ts";
import { onPage } from "./placedPages.ts";
import type { PlacedPage } from "@rodeo.build/vwx/placedPdf";
import { blendInfo } from "@rodeo.build/raster/blend";

/**
 * The selection's colour, its handles' and the tools' previews; with PRESELECT and SNAP_COLOR set by
 * Preferences > Appearance (appearance.ts). Live bindings: the tools read whatever is set now.
 */
export let ACCENT = "#2f6fdb";
/** the pre-selection highlight's colour */
let PRESELECT = ACCENT;
/** snap markers' colour (tools.ts) */
export let SNAP_COLOR = ACCENT;

/** Sets the interactive colours (Preferences > Appearance); the next frame draws with them. */
export function setInteractiveColors(c: { readonly selection: string; readonly preselect: string; readonly snap: string }): void {
  ACCENT = c.selection;
  PRESELECT = c.preselect;
  SNAP_COLOR = c.snap;
}
/** The area an object fills, and how: its outline, or its outline with holes (even-odd). */
type FillArea = { readonly path: Path2D; readonly rule: CanvasFillRule };
/** A fill's hatch and tile frames, worked out for a layer pass in one call (fillFrames.ts): one answer each. */
/** An object's line markers, worked out for its layer pass in one call (markerBatch): its row of the batch. */
type MarkerAnswer = { readonly batch: MarkerBatch; readonly index: number };
type FrameAnswer = { readonly hatch?: Float64Array; readonly tile?: Float64Array; readonly markers?: MarkerAnswer };

const PEN_DEFAULT = "#1d1d1f";
// the pen of a locked object in plan (View > Lock Selection): grey, as Rhino draws locked objects
const LOCKED_PEN = "#9b9b9b";
const PAPER = "#fcfcfb";
/** what the drawing is drawn on: Rodeo's paper, or the colour a look (View › Work Like) gives it */
let paper = PAPER;

/** Sets the colour the 2D drawing is drawn on (null: Rodeo's paper); the next frame shows it. */
export function setPaper(color: string | null): void {
  paper = color ?? PAPER;
}

/** The colour the 2D drawing is drawn on now (Rodeo's paper unless a look set one). */
export function currentPaper(): string {
  return paper;
}
const GRID_MINOR = "rgba(60, 70, 90, 0.08)";
const GRID_MAJOR = "rgba(60, 70, 90, 0.18)";
const GRID_AXIS = "rgba(60, 70, 90, 0.32)";
/** SketchUp's red and green drawing axes on the plan, the colours its 3D view draws them in (view3d.ts) */
const SKETCHUP_X_AXIS = "#e5484d";
const SKETCHUP_Y_AXIS = "#30a46c";
/** a sheet layer's page boundary */
const PAGE_EDGE = "rgba(60, 70, 90, 0.45)";
/** the page boundary of a look with an artboard (Illustrator), drawn over its dark surround */
const ARTBOARD_EDGE = "rgba(0, 0, 0, 0.6)";
/** minor steps per major line */
const GRID_MAJOR_EVERY = 5;
/** grid lines closer than this (CSS px) are not drawn */
const GRID_MIN_PX = 6;
const GRID_MAX_LINES = 4000;
const GHOST_ALPHA = 0.3;
/** how strongly the pre-selected object is outlined, against the selection's full accent */
const PRESELECT_ALPHA = 0.45;
/** a viewport with no class overrides */
const NO_GRAPHICS: Graphics = new Map();
/** grips are bigger under a finger (coarse pointers); read once, when the module loads */
const COARSE_POINTER = typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;
export const HANDLE_PX = COARSE_POINTER ? 12 : 7;
/** line markers are sized in paper inches; world units are mm */
const MM_PER_INCH = 25.4;
/** dash patterns shorter than this on screen are drawn solid */
const MIN_DASH_PERIOD_PX = 3;
/** objects whose bounds are under this many CSS px in both directions are not drawn */
const MIN_OBJECT_PX = 0.5;
/** text under this many CSS px tall is not drawn */
const MIN_TEXT_PX = 2;
/** a locus's cross reaches this many CSS px each way from its point */
const LOCUS_ARM_PX = 6;
/** a light object's ring, CSS px in radius, and how far a point light's rays and a spot's or directional light's aim reach */
export const LIGHT_RING_PX = 4;
const LIGHT_RAY_PX = [6, 9];
const LIGHT_AIM_PX = 14;
/** how much of its colour a light object that is off keeps */
const LIGHT_OFF_ALPHA = 0.45;
/**
 * a light object's mark is amber, whatever its pen (the fixtures' lights have white pens): it shows on
 * a white or a black background, apart from the drawing
 */
const LIGHT_INK = "#c47f00";
/** hatch lines packed closer than this (CSS px) are left out; the ground colour reads as the fill */
const MIN_HATCH_GAP_PX = 2;
/** tiles whose repeat is under this many CSS px on screen, in either direction, are not drawn */
const MIN_TILE_PX = 3;
/** a picture fill whose repeat is under this many CSS px on screen is its average colour, as pattern noise is slower and uglier */
const MIN_PICTURE_PX = 2;
/** bounds this far (CSS px) outside the canvas still count as visible, so a thick stroke at the edge does not pop in */
const CULL_MARGIN_PX = 24;
/** room around a shadow group's drawing for its line widths and antialiasing, device px */
const SHADOW_PAD_PX = 4;
/** a shadow group larger than this on the canvas (device px a side) casts none */
const SHADOW_MAX_PX = 8192;
const DRAW_START = "openvwx:draw:start";
const DRAW_MEASURE = "openvwx:draw";
/** a document pass slower than this (ms) is kept, and reused while only the view or the overlays change */
const KEEP_MS = 30;
/**
 * A page (the paper, grid, document and the selection's outlines) that took this long to draw (ms) is copied once a second
 * frame is asked for with nothing changed and the view at rest: the frames a moving pointer asks for (snaps, highlights)
 * then draw the copy, not every object again.
 */
const REST_MS = 1.5;
/** how long (ms) the view rests before a moved or scaled kept picture is drawn afresh */
const SETTLE_MS = 200;
/** a kept picture is drawn afresh once the view zooms this far from it, either way */
const KEEP_MAX_ZOOM = 2;
/** ... or pans this fraction of the canvas away from it */
const KEEP_MAX_PAN = 0.5;

/** True when the box at boxes[k..k+3] (x0, y0, x1, y1), moved by (dx, dy), touches r. */
/** CSS colour for #rrggbb at an opacity from 0 to 1. */
function rgba(hex: string, opacity: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${opacity})`;
}

/** The colour half way between two #rrggbb colours. */
function mixHex(a: string, b: string): string {
  const x = parseInt(a.slice(1), 16);
  const y = parseInt(b.slice(1), 16);
  const ch = (k: number) => Math.round((((x >> k) & 255) + ((y >> k) & 255)) / 2);
  return `#${((ch(16) << 16) | (ch(8) << 8) | ch(0)).toString(16).padStart(6, "0")}`;
}

/** FillMapping.shape of a radial gradient */
const RADIAL_GRADIENT = 2;

/** Puts a gradient resource's stops on a canvas gradient, an uneven midpoint as a stop of its own. */
export function addGradientStops(ramp: CanvasGradient, stops: readonly GradientStop[]): void {
  stops.forEach((stop, i) => {
    // canvas throws on an offset outside 0..1 or not a number, which would stop the frame
    if (!Number.isFinite(stop.at)) return;
    ramp.addColorStop(Math.min(1, Math.max(0, stop.at)), rgba(stop.color, stop.opacity));
    // an uneven midpoint: the half-way blend sits off centre in the gap
    const next = stops[i + 1];
    if (next && Math.abs(stop.midpoint - 0.5) > 0.01 && next.at > stop.at) {
      const at = stop.at + (next.at - stop.at) * Math.min(0.999, Math.max(0.001, stop.midpoint));
      ramp.addColorStop(at, rgba(mixHex(stop.color, next.color), (stop.opacity + next.opacity) / 2));
    }
  });
}

/**
 * Whether a fill mapping belongs where the shape is: its ramp has a length and starts within a few
 * shape sizes of it. Some files keep mappings left behind elsewhere, which would paint one colour.
 */
export function mappingFits(map: FillMapping, b: BBox): boolean {
  const size = Math.max(b.x1 - b.x0, b.y1 - b.y0);
  const len = Math.hypot(map.u.x - map.origin.x, map.u.y - map.origin.y);
  const gap = Math.max(b.x0 - map.origin.x, map.origin.x - b.x1, b.y0 - map.origin.y, map.origin.y - b.y1, 0);
  return len > 0 && Number.isFinite(len) && gap <= 2 * size;
}

/** The numbers drawShadow's shadow box takes (shadowFrame.ts): the canvas transform, the offset, blur, canvas, pad, max and move, then the bounds. */
function shadowFrameInput(
  t: DOMMatrix,
  v: { x: number; y: number },
  blur: number,
  W: number,
  H: number,
  pad: number,
  maxPx: number,
  dx: number,
  dy: number,
  bounds: readonly number[],
): Float64Array {
  return Float64Array.from([t.a, t.b, t.c, t.d, t.e, t.f, v.x, v.y, blur, W, H, pad, maxPx, dx, dy, ...bounds]);
}

function boxTouches(boxes: Float64Array, k: number, dx: number, dy: number, r: BBox): boolean {
  return boxes[k + 2] + dx >= r.x0 && boxes[k] + dx <= r.x1 && boxes[k + 3] + dy >= r.y0 && boxes[k + 1] + dy <= r.y1;
}

/** True when b, moved by (dx, dy), touches r. */
function touches(b: BBox, dx: number, dy: number, r: BBox): boolean {
  return b.x1 + dx >= r.x0 && b.x0 + dx <= r.x1 && b.y1 + dy >= r.y0 && b.y0 + dy <= r.y1;
}

/** True when an object drawn w x h CSS px is too small to see; text goes by its glyph height at px per unit. */
function tooSmall(shape: Shape, w: number, h: number, px: number): boolean {
  // a locus or light object is a point, drawn at a fixed screen size
  if (shape.kind === "locus" || shape.kind === "light") return false;
  if (w < MIN_OBJECT_PX && h < MIN_OBJECT_PX) return true;
  if (shape.kind !== "text") return false;
  // drawText sets the font size from textSize when the text is anchored; otherwise the bounds are the text
  const size = shape.textSize ?? 0;
  return (shape.anchor && size > 0 ? size * px : h) < MIN_TEXT_PX;
}

/** How a crop is drawn while it is edited: its line alone. */
const CROP_STYLE: StyleOverride = { fillPattern: 0 };

/** Narrows the clip to a viewport's crop: its box, then its crop object's outline when it has one. */
function clipTo(ctx: CanvasRenderingContext2D, clip: Clip): void {
  ctx.beginPath();
  ctx.rect(clip.x0, clip.y0, clip.x1 - clip.x0, clip.y1 - clip.y0);
  ctx.clip();
  const pts = clip.outline;
  if (!pts || pts.length < 3) return;
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
  ctx.closePath();
  ctx.clip();
}

/**
 * Where a hatch lies: hatch coordinates to the shape's, from the fill mapping's origin and the
 * directions of its axes (their length is not the hatch's size), `k` shape units per hatch unit.
 */
export function hatchFrame(map: FillMapping | undefined, k: number): Affine {
  if (map) {
    const ux = map.u.x - map.origin.x;
    const uy = map.u.y - map.origin.y;
    const vx = map.v.x - map.origin.x;
    const vy = map.v.y - map.origin.y;
    const lu = Math.hypot(ux, uy);
    const lv = Math.hypot(vx, vy);
    if (lu > 0 && lv > 0 && Math.abs(ux * vy - uy * vx) > 1e-6 * lu * lv) {
      return { a: (k * ux) / lu, b: (k * uy) / lu, c: (k * vx) / lv, d: (k * vy) / lv, e: map.origin.x, f: map.origin.y };
    }
  }
  return { a: k, b: 0, c: 0, d: k, e: 0, f: 0 };
}

/**
 * Where a tile lies: tile coordinates to the shape's. A fill mapping lays one repeat cell, the one
 * centred on the tile's origin, on the parallelogram from its origin along its two axes, the first
 * taking the tile's more nearly horizontal repeat. So, unlike a hatch's, its axes set the tile's
 * size: a batt's mapping spans the insulation's depth, and the published sections fit one loop
 * across it. Without one the tile lies from the origin at `k` shape units per tile unit.
 */
function tileFrame(map: FillMapping | undefined, tile: TileFill, k: number): Affine {
  if (map) {
    const [rx, ry] = Math.abs(tile.u.x) >= Math.abs(tile.v.x) ? [tile.u, tile.v] : [tile.v, tile.u];
    const U = { x: map.u.x - map.origin.x, y: map.u.y - map.origin.y };
    const V = { x: map.v.x - map.origin.x, y: map.v.y - map.origin.y };
    const det = rx.x * ry.y - ry.x * rx.y;
    const span = U.x * V.y - V.x * U.y;
    if (Math.abs(det) > 0 && Math.abs(span) > 1e-6 * Math.hypot(U.x, U.y) * Math.hypot(V.x, V.y)) {
      // the linear part takes rx to U and ry to V; the cell's corner, -(rx + ry) / 2, lands on the origin
      const a = (U.x * ry.y - V.x * rx.y) / det;
      const c = (V.x * rx.x - U.x * ry.x) / det;
      const b = (U.y * ry.y - V.y * rx.y) / det;
      const d = (V.y * rx.x - U.y * ry.x) / det;
      const hx = (rx.x + ry.x) / 2;
      const hy = (rx.y + ry.y) / 2;
      return { a, b, c, d, e: map.origin.x + a * hx + c * hy, f: map.origin.y + b * hx + d * hy };
    }
  }
  return { a: k, b: 0, c: 0, d: k, e: 0, f: 0 };
}

/** The bounds, in m's source coordinates, of what m maps into b; null when m is singular. */
function sourceBox(m: Affine, b: BBox): BBox | null {
  const det = m.a * m.d - m.b * m.c;
  if (!(Math.abs(det) > 0)) return null;
  const out: BBox = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (const [x, y] of [[b.x0, b.y0], [b.x1, b.y0], [b.x1, b.y1], [b.x0, b.y1]]) {
    const u = x - m.e;
    const v = y - m.f;
    const sx = (m.d * u - m.c * v) / det;
    const sy = (m.a * v - m.b * u) / det;
    out.x0 = Math.min(out.x0, sx);
    out.y0 = Math.min(out.y0, sy);
    out.x1 = Math.max(out.x1, sx);
    out.y1 = Math.max(out.y1, sy);
  }
  return out;
}

/** A fill's frame and visible box as its frames answer (fillFrames.ts) gives them; the box is null when it draws nothing. */
function affineOf(a: Float64Array): Affine {
  return { a: a[1], b: a[2], c: a[3], d: a[4], e: a[5], f: a[6] };
}
function boxOf(a: Float64Array): BBox | null {
  return a[0] === 1 ? { x0: a[7], y0: a[8], x1: a[9], y1: a[10] } : null;
}

/**
 * A slow drawing's last document pass, drawn on its own canvas (device px, clear where nothing is
 * drawn), with the view it was drawn at and the key of everything else it was drawn from.
 */
interface Kept {
  readonly ctx: CanvasRenderingContext2D;
  readonly key: readonly unknown[];
  readonly cx: number;
  readonly cy: number;
  readonly scale: number;
}

function sameKey(a: readonly unknown[], b: readonly unknown[]): boolean {
  return a.length === b.length && a.every((v, i) => Object.is(v, b[i]));
}

/** An object that is moving, with what the document pass worked out for drawing it; or a viewport that is. */
type Mover =
  | { readonly vp: ViewportView; readonly alpha: number }
  | {
      readonly obj: ObjectInfo;
      readonly shape: Shape;
      /** its layer's cull index, and where it is in it */
      readonly objects: readonly ObjectInfo[];
      readonly boxes: Float64Array;
      readonly i: number;
      readonly alpha: number;
      readonly layerScale: number;
      readonly styles?: ReadonlyMap<string, StyleOverride>;
    };

/**
 * While a slow drawing's selection is dragged: its still objects, drawn once on two canvases of their
 * own, those below the first moving object and those above it, and the moving objects, which each
 * frame draws between the two where the drag has taken them.
 */
interface Still {
  readonly below: Kept;
  readonly above: Kept;
  readonly movers: readonly Mover[];
}

/** How the document pass draws while a slow drawing's selection is dragged (see Still). */
interface Split {
  readonly above: CanvasRenderingContext2D;
  /** what the drag moves, as Scene.expand finds it: such objects are taken off screen as well */
  readonly moving: ReadonlySet<ObjectInfo>;
  readonly movers: Mover[];
}

export class Renderer {
  /** the canvas drawn on; a shadow group swaps in its offscreen one while it draws the group */
  private ctx: CanvasRenderingContext2D;
  private dpr = 1;
  private frame = 0;
  private drawMs = 0;
  /** CSS px per unit of what is being drawn: the zoom, times the viewport's scale inside one */
  private px = 1;
  /** each picture's pattern, made once per decoded bitmap (picturePattern) */
  private readonly picturePatterns = new WeakMap<ImageBitmap, CanvasPattern>();
  /** the offscreen canvas shadows are drawn from */
  private shade: CanvasRenderingContext2D | null = null;
  /** the visible rectangle grown by the cull margin, in the coordinates of what is being drawn */
  private cull: BBox = { x0: 0, y0: 0, x1: 0, y1: 0 };
  /** the fill mapping a tool is dragging this frame */
  private fillDrag: FillPreview | null = null;
  /** a viewport's crop being dragged, which the viewport is drawn cropped to (not on a slow drawing, whose drag shows the outline alone) */
  private cropDrag: CropPreview | null = null;
  /** 8 x 8 tiles of the bitmap fill patterns in use, by bits and colours */
  private readonly bitmaps = new Map<string, HTMLCanvasElement>();
  /** milliseconds the last document pass took */
  private docMs = 0;
  /** the last document pass of a slow drawing (KEEP_MS) */
  private kept: Kept | null = null;
  /** a slow drawing's still objects while its selection is dragged */
  private still: Still | null = null;
  /** the page as last drawn at rest: from what, how long it took (ms), and whether `restCanvas` holds a copy of it */
  private rest: { readonly key: readonly unknown[]; readonly ms: number; copied: boolean } | null = null;
  private restCanvas: CanvasRenderingContext2D | null = null;
  /** counts the fonts that arrived: text drawn before one did is drawn again */
  private fonts = 0;
  /** the selection's drawable objects with their geometry and boxes (drawHandles), while neither it nor the drawing changes */
  private expanded: { readonly ids: ReadonlySet<string>; readonly revision: number; readonly selected: readonly Selected[]; readonly plan: readonly PlanSelected[]; geoms: readonly (Geom | null)[] | null; boxes: ReadonlyMap<string, BBox> | null } | null = null;
  /** the view of the last frame, to tell a moving view from one at rest */
  private shown = { cx: 0, cy: 0, scale: 0 };
  private settle = 0;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly view: View,
    private readonly scene: Scene,
    private readonly overlay: ToolOverlay,
  ) {
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("openvwx: 2D canvas is not available");
    this.ctx = ctx;
    this.resize();
    // a look's grid colours or axes changed (View › Work Like): draw the grid again
    onLookCanvas(() => this.requestDraw());
    // a picture being painted or previewed (raster/live.ts) draws from its live canvas
    onLiveChange(() => this.requestDraw());
    document.fonts?.addEventListener("loadingdone", () => {
      this.fonts++;
      this.requestDraw();
    });
  }

  /** Re-reads the canvas size (CSS pixels) and backing store size (device pixels). */
  resize(): void {
    this.dpr = window.devicePixelRatio || 1;
    const w = this.canvas.clientWidth || 1;
    const h = this.canvas.clientHeight || 1;
    this.canvas.width = Math.round(w * this.dpr);
    this.canvas.height = Math.round(h * this.dpr);
    this.view.setSize(w, h);
    this.requestDraw();
  }

  /**
   * Draws the scene onto the canvas now, `width` x `height` CSS px at `dpr` device px per CSS px,
   * without the editor's extension overlays. The timelapse export draws its frames this way, from
   * outside the editor's own frames; the scene and store are read as the editor reads them.
   */
  renderNow(width: number, height: number, dpr: number): void {
    this.dpr = dpr;
    this.canvas.width = Math.round(width * dpr);
    this.canvas.height = Math.round(height * dpr);
    this.view.setSize(width, height);
    this.paint(false, false);
  }

  /**
   * Set by the editor: whether the plan is out of sight, the 3D view shown alone covering it. While
   * it is, a draw asked for is not made (on a big drawing each one takes a good part of a frame
   * or several, after every edit made in 3D); the editor asks again when the plan shows.
   */
  covered: (() => boolean) | null = null;

  requestDraw(): void {
    if (this.frame !== 0) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      if (this.covered?.()) return;
      this.draw();
    });
  }

  /** Milliseconds the last frame took to draw, for checking speed on big drawings. */
  get lastDrawMs(): number {
    return this.drawMs;
  }

  private draw(): void {
    const t0 = performance.now();
    if (import.meta.env.DEV) performance.mark(DRAW_START);
    this.paint(true, true);
    this.drawMs = performance.now() - t0;
    if (import.meta.env.DEV) {
      // shows in DevTools' timeline; cleared at once so a long session does not grow the buffer
      performance.measure(DRAW_MEASURE, DRAW_START);
      performance.clearMarks(DRAW_START);
      performance.clearMeasures(DRAW_MEASURE);
    }
  }

  /** The visible world rectangle, grown by the cull margin. */
  private cullRect(): BBox {
    const r = this.view.visibleRect();
    const pad = CULL_MARGIN_PX / this.view.scale;
    return { x0: r.x0 - pad, y0: r.y0 - pad, x1: r.x1 + pad, y1: r.y1 + pad };
  }

  /**
   * `overlays` false leaves out the extension overlays (see renderNow); `keep` lets a slow
   * drawing's document pass be kept and reused (see documentPass).
   */
  private paint(overlays: boolean, keep: boolean): void {
    const { ctx, view, scene, dpr } = this;
    const W = view.width;
    const H = view.height;
    const move = this.overlay.moveDelta();
    this.fillDrag = this.overlay.fillPreview();
    this.cropDrag = this.docMs < KEEP_MS ? (this.overlay.cropPreview?.() ?? null) : null;
    const s = view.scale;
    if (!scene.document) {
      this.rest = this.restCanvas = this.expanded = null;
    }
    const selected = this.selectedNow();
    const key = keep && scene.document && !move && !this.fillDrag && !this.cropDrag ? this.restKey() : null;
    const same = key !== null && this.rest !== null && sameKey(this.rest.key, key);
    if (same && this.rest!.copied && this.restCanvas) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = 1;
      ctx.drawImage(this.restCanvas.canvas, 0, 0);
      this.px = s;
      this.cull = this.cullRect();
    } else {
      const t0 = performance.now();
      if (!this.drawPageUnder(selected, move, keep)) return;
      const ms = performance.now() - t0;
      if (key) this.rest = { key, ms, copied: same && ms >= REST_MS && this.copyPage() };
      else this.rest = null;
    }

    // document (x right, y up) -> device pixels (y down)
    this.toDocument(ctx);
    ctx.globalAlpha = 1;
    // what a click of the Selection tool would select, fainter (Preferences > Interactive)
    const pre = store.preselect;
    if (pre && store.tool === "select" && !store.selection.has(pre)) {
      this.drawSelection(scene.expand(new Set([pre])), null, PRESELECT_ALPHA, PRESELECT);
      this.drawPlanSelection(scene.planLinesIn([pre]), null, PRESELECT_ALPHA, PRESELECT);
      this.drawCloudSelection(new Set([pre]), null, PRESELECT_ALPHA, PRESELECT);
      ctx.globalAlpha = 1;
    }

    // screen-space pass: handles and the tool overlay
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.lineWidth = 1;
    const group = store.editGroupId;
    if (group) this.drawGroupFrame(group);
    this.drawHandles(selected, move);
    const painter: Painter = {
      ctx,
      width: W,
      height: H,
      scale: s,
      toScreen: (p) => view.toScreen(p),
    };
    this.overlay.drawOverlay(painter);
    if (overlays) drawExtensionOverlays(painter);
  }

  /** The paper, grid, document and the selection's outlines: all that lies under the tools' overlays. False with no document. */
  private drawPageUnder(selected: readonly Selected[], move: MoveDelta | null, keep: boolean): boolean {
    const { ctx, view, scene, dpr } = this;
    const W = view.width;
    const H = view.height;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalAlpha = 1;
    // a look with an artboard (Illustrator) shows a sheet's page on a surround of its own colour, on
    // the screen only: exports and the pictures of other canvases keep the paper
    const page = this.onScreen() ? this.activePage() : null;
    const surround = page ? lookCanvas()?.artboard : undefined;
    ctx.fillStyle = surround ?? paper;
    ctx.fillRect(0, 0, W, H);
    if (!scene.document) {
      this.kept = null;
      return false;
    }
    if (page && surround) {
      // the whole visible canvas is the surround, so the page is the only part to fill, in its own
      // document coordinates; the grid is drawn after, so it shows over the page
      ctx.setTransform(...view.matrix(dpr));
      ctx.fillStyle = paper;
      ctx.fillRect(-page.width / 2, -page.height / 2, page.width, page.height);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    this.drawGrid();
    this.drawLookAxes();

    this.px = view.scale;
    this.cull = this.cullRect();
    this.documentPass(move, keep);

    this.toDocument(ctx);
    ctx.globalAlpha = 1;
    this.drawSelection(selected, move);
    this.drawPlanSelection(this.planSelected(selected), move);
    this.drawCloudSelection(store.selection, move);
    this.drawViewportOutlines(store.selection, move);
    return true;
  }

  /** Everything drawPageUnder reads, the view included. */
  private restKey(): unknown[] {
    const { view } = this;
    return [...this.keptKey(null), store.selection, ACCENT, paper, lookCanvas(), store.showGrid, store.showGrid && gridStep(view.scale), view.cx, view.cy, view.scale, view.width, view.height, view.pivot.x, view.pivot.y];
  }

  /** Copies the canvas, just drawn up to the selection's outlines, for the frames after it. False when no canvas can be had. */
  private copyPage(): boolean {
    const to = this.restCanvas ?? document.createElement("canvas").getContext("2d");
    if (!to) return false;
    const { width, height } = this.canvas;
    if (to.canvas.width !== width) to.canvas.width = width;
    if (to.canvas.height !== height) to.canvas.height = height;
    to.globalCompositeOperation = "copy";
    to.drawImage(this.canvas, 0, 0);
    this.restCanvas = to;
    return true;
  }

  /** The drawable objects of the selection (Scene.expand), found again only when the selection or the drawing changed. */
  private selectedNow(): readonly Selected[] {
    const { scene } = this;
    const was = this.expanded;
    if (was && was.ids === store.selection && was.revision === scene.revision) return was.selected;
    const selected = scene.expand(store.selection);
    this.expanded = { ids: store.selection, revision: scene.revision, selected, plan: scene.planLinesIn(store.selection), geoms: null, boxes: null };
    return selected;
  }

  /**
   * Everything the document pass reads besides the view; a kept pass is reused only while it is the
   * same. `move` is the move drawn, or while a drag draws the still objects apart, what it moves.
   */
  private keptKey(move: MoveDelta | ReadonlySet<string> | null): unknown[] {
    return [
      this.scene.revision,
      store.activeLayerId,
      store.activeClassIndex,
      store.editGroupId,
      store.symbolEdit,
      store.layerMode,
      store.classMode,
      hiddenVersion(),
      lockedVersion(),
      store.zoomLineThickness,
      prefs().showOthersEditing,
      move,
      this.fillDrag,
      this.cropDrag,
      this.canvas.width,
      this.canvas.height,
      this.dpr,
      this.view.rotation,
      lookCanvas()?.artboard,
      liveVersion(),
      this.fonts,
    ];
  }

  /**
   * The document pass, which on a big drawing is most of a frame. A slow one (KEEP_MS) is drawn on
   * a canvas of its own and kept: while nothing it was drawn from changes, a frame for the tools'
   * overlays draws the kept picture instead, and while the view zooms or pans, so does each frame,
   * moved and scaled to the new view, until the view rests (SETTLE_MS) or goes too far from it.
   */
  private documentPass(move: MoveDelta | null, keep: boolean): void {
    const { view } = this;
    if (keep && move && this.docMs >= KEEP_MS) {
      this.dragPass(move);
      return;
    }
    // no drag: its pictures of the still objects go
    if (!move) this.still = null;
    const kept = this.kept;
    const key = this.keptKey(move);
    const same = keep && kept !== null && sameKey(kept.key, key);
    const moving = this.shown.cx !== view.cx || this.shown.cy !== view.cy || this.shown.scale !== view.scale;
    if (keep) this.shown = { cx: view.cx, cy: view.cy, scale: view.scale };
    if (same && kept.cx === view.cx && kept.cy === view.cy && kept.scale === view.scale) {
      this.drawKept(kept);
      return;
    }
    if (same && moving && this.near(kept)) {
      this.drawKept(kept);
      clearTimeout(this.settle);
      this.settle = window.setTimeout(() => {
        this.settle = 0;
        this.requestDraw();
      }, SETTLE_MS);
      return;
    }

    const t0 = performance.now();
    if (!keep || this.docMs < KEEP_MS) {
      this.kept = null;
      this.drawDocument(move);
    } else {
      const ctx = kept?.ctx ?? document.createElement("canvas").getContext("2d");
      if (!ctx) {
        this.drawDocument(move);
        return;
      }
      if (ctx.canvas.width !== this.canvas.width) ctx.canvas.width = this.canvas.width;
      if (ctx.canvas.height !== this.canvas.height) ctx.canvas.height = this.canvas.height;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
      const main = this.ctx;
      this.ctx = ctx;
      try {
        this.drawDocument(move);
      } finally {
        this.ctx = main;
      }
      this.kept = { ctx, key, cx: view.cx, cy: view.cy, scale: view.scale };
      this.drawKept(this.kept);
    }
    this.docMs = performance.now() - t0;
  }

  /**
   * A frame of a slow drawing's drag: the still objects as drawn when it started (or last changed),
   * and the moving ones between them, where the drag has taken them.
   */
  private dragPass(move: MoveDelta): void {
    const { view } = this;
    this.shown = { cx: view.cx, cy: view.cy, scale: view.scale };
    const key = this.keptKey(move.ids);
    const at = (k: Kept) => sameKey(k.key, key) && k.cx === view.cx && k.cy === view.cy && k.scale === view.scale;
    if (!this.still || !at(this.still.below)) this.still = this.drawStill(move, key);
    const still = this.still;
    if (!still) {
      this.drawDocument(move);
      return;
    }
    this.drawKept(still.below);
    this.drawMovers(still.movers, move);
    this.drawKept(still.above);
  }

  /** Draws the still objects of a drag apart (see Still); null when no canvas can be had for them. */
  private drawStill(move: MoveDelta, key: readonly unknown[]): Still | null {
    const { view } = this;
    const fresh = (): CanvasRenderingContext2D | null => document.createElement("canvas").getContext("2d");
    const below = this.still?.below.ctx ?? fresh();
    const above = this.still?.above.ctx ?? fresh();
    if (!below || !above) return null;
    for (const ctx of [below, above]) {
      if (ctx.canvas.width !== this.canvas.width) ctx.canvas.width = this.canvas.width;
      if (ctx.canvas.height !== this.canvas.height) ctx.canvas.height = this.canvas.height;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    }
    const split: Split = { above, moving: new Set(this.scene.expand(move.ids).map((s) => s.obj)), movers: [] };
    const main = this.ctx;
    this.ctx = below;
    try {
      this.drawDocument(move, split);
    } finally {
      this.ctx = main;
    }
    const pictured = { key, cx: view.cx, cy: view.cy, scale: view.scale };
    return { below: { ctx: below, ...pictured }, above: { ctx: above, ...pictured }, movers: split.movers };
  }

  /** Draws the moving objects of a drag (see Still) where it has taken them, as the document pass would. */
  private drawMovers(movers: readonly Mover[], move: MoveDelta): void {
    const { ctx } = this;
    this.toDocument(ctx);
    let clip: Clip | undefined;
    const setClip = (next: Clip | undefined): void => {
      if (next === clip) return;
      if (clip) ctx.restore();
      clip = next;
      if (!clip) return;
      ctx.save();
      clipTo(ctx, clip);
    };
    const shadows = new Set<DropShadow>();
    for (const m of movers) {
      if ("vp" in m) {
        setClip(undefined);
        this.drawViewport(m.vp, m.alpha, move);
        continue;
      }
      if (!boxTouches(m.boxes, 4 * m.i, move.dx, move.dy, this.cull)) continue;
      setClip(m.obj.clip);
      ctx.globalAlpha = m.alpha;
      if (m.obj.shadow && !shadows.has(m.obj.shadow)) {
        shadows.add(m.obj.shadow);
        this.drawShadow(m.objects, m.i, move, m.layerScale, m.styles);
      }
      this.drawObject(m.obj, m.shape, move, m.layerScale, m.styles?.get(m.obj.id));
    }
    setClip(undefined);
    ctx.globalAlpha = 1;
  }

  /** Sets `ctx` to draw in document coordinates (x right, y up) in the current view, with hairline strokes. */
  private toDocument(ctx: CanvasRenderingContext2D): void {
    const { view, dpr } = this;
    const s = view.scale;
    ctx.setTransform(...view.matrix(dpr));
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.lineWidth = 1 / s;
  }

  /** Whether the view is still near enough the kept picture's for the picture to stand in for it. */
  private near(kept: Kept): boolean {
    const { view } = this;
    const k = view.scale / kept.scale;
    if (k > KEEP_MAX_ZOOM || k < 1 / KEEP_MAX_ZOOM) return false;
    // how far the kept picture's centre has moved on screen
    const d = view.screenDelta(kept.cx - view.cx, kept.cy - view.cy);
    return Math.abs(d.x) <= view.width * KEEP_MAX_PAN && Math.abs(d.y) <= view.height * KEEP_MAX_PAN;
  }

  /** Draws the kept picture where its contents fall in the current view. */
  private drawKept(kept: Kept): void {
    const { ctx, view, dpr } = this;
    const k = view.scale / kept.scale;
    const d = view.screenDelta(kept.cx - view.cx, kept.cy - view.cy);
    const ex = dpr * ((view.width / 2) * (1 - k) + d.x);
    const ey = dpr * ((view.height / 2) * (1 - k) + d.y);
    ctx.setTransform(k, 0, 0, k, ex, ey);
    ctx.globalAlpha = 1;
    ctx.drawImage(kept.ctx.canvas, 0, 0);
  }

  /**
   * Draws the visible objects of the drawn layers, in the document's order. With `split` it draws
   * the still ones only, those after the first moving one on `split.above`, and lists the moving ones.
   */
  private drawDocument(move: MoveDelta | null, split?: Split): void {
    const { view, scene } = this;
    const active = store.activeLayerId;
    const s = view.scale;
    // document (x right, y up) -> device pixels (y down)
    this.toDocument(this.ctx);

    // while editing inside a group, everything outside it is drawn grayed, or not at all
    const group = store.editGroupId;
    const othersHidden = group !== null && !prefs().showOthersEditing;
    const groupIds: ReadonlySet<string> = new Set(group ? [group] : []);
    const sheetCull = this.cull;
    // a moved object can sit this far from its stored bounds, so the first, cheap test allows for it
    const reach = move ? Math.max(Math.abs(move.dx), Math.abs(move.dy)) : 0;
    const growBy = (c: BBox, r: number): BBox => ({ x0: c.x0 - r, y0: c.y0 - r, x1: c.x1 + r, y1: c.y1 + r });
    // the culling box and the pixels per unit a layer is drawn with: the view's, or a layer laid out by page's own (below)
    let cull = sheetCull;
    let grown = growBy(cull, reach);
    let vs = s;
    // viewport contents are cropped to the viewport's crop; consecutive objects share one clip
    let clip: Clip | undefined;
    const setClip = (next: Clip | undefined): void => {
      if (next === clip) return;
      if (clip) this.ctx.restore();
      clip = next;
      if (!clip) return;
      this.ctx.save();
      clipTo(this.ctx, clip);
    };
    // a moving object goes on the list, and the still ones after the first go above it
    const moves = (m: Mover): void => {
      if (!split) return;
      split.movers.push(m);
      if (this.ctx === split.above) return;
      setClip(undefined);
      this.ctx = split.above;
      this.toDocument(this.ctx);
    };
    // each shadow is drawn once, before the first of the objects that cast it
    const shadows = new Set<DropShadow>();
    const layers = scene.drawnLayers(active);
    const sheet = layers.find((l) => l.id === active);
    if (sheet?.kind === "sheet" && sheet.page) this.drawPage(sheet.page);
    // a viewport's annotations being edited: what the viewport shows, under them
    const annotating = store.symbolEdit;
    const cropping = annotating?.part === "crop";
    if (annotating?.viewport) this.drawAnnotated(annotating.viewport, annotating.from.layerId, annotating.layer.scale, cropping);
    for (const layer of layers) {
      const layerAlpha = scene.layerOpacity(layer, active);
      const layerScale = layer.kind === "design" ? layer.scale : 1;
      // a layer laid out by page at another scale (see pageCompose.ts) is drawn at its factor f about the
      // origin: the view's pixels per unit and culling box are then the layer's own, in its units, and
      // nothing of it is moved, so the move is left to the layers at the active scale
      const f = scene.pageFactor(layer, active);
      const laid = f !== 1;
      const lmove = laid ? null : move;
      // a clip is set inside the layer before it, so it is undone before the layer's own save
      setClip(undefined);
      if (laid) {
        this.ctx.save();
        this.ctx.scale(f, f);
        this.px = s * f;
        this.cull = { x0: sheetCull.x0 / f, y0: sheetCull.y0 / f, x1: sheetCull.x1 / f, y1: sheetCull.y1 / f };
        cull = this.cull;
        grown = growBy(cull, reach / f);
        vs = s * f;
      }
      // a sheet's plan viewports and a design layer's design-layer viewports draw the layers they
      // show under the layer's own objects
      setClip(undefined);
      for (const vp of othersHidden ? [] : scene.viewports(layer.id)) {
        const obj = split && lmove && scene.document?.object(vp.id);
        if (obj && scene.within(obj, lmove.ids)) moves({ vp, alpha: layerAlpha });
        else this.drawViewport(vp, layerAlpha, lmove);
      }
      // what the other viewports draw from their caches is restyled by their data visualisations
      // a design layer's objects take the Colour Spaces view setting, if it is on
      const styles = layer.kind === "sheet" ? (scene.viewportStyles(layer.id) ?? undefined) : layer.kind === "design" ? (scene.designLayerStyles(layer.id) ?? undefined) : undefined;
      const { objects, boxes, key } = scene.cullIndex(layer.id);
      const touching = touchMask(boxes, grown, key);
      const frames = this.frameAnswers(objects, touching, split?.moving, lmove, layerScale, styles);
      this.markerAnswers(objects, touching, split?.moving, layerScale, frames);
      const pens = this.penFlagsOf(objects, styles);
      for (let i = 0; i < objects.length; i++) {
        const k = 4 * i;
        const obj = objects[i];
        // a drag lists every object it moves, which it can take anywhere
        if (!touching[i] && !split?.moving.has(obj)) continue;
        const shape = obj.shape;
        if (!shape) {
          const cloud = obj.planLines ? undefined : scene.cloudOf(obj);
          if (obj.planLines || cloud) {
            const cls = scene.objectVisibility(obj);
            const outside = group !== null && !scene.within(obj, groupIds);
            const off = lmove && scene.within(obj, lmove.ids) ? lmove : null;
            if (cls !== "hidden" && !(outside && othersHidden) && !(split && off) && boxTouches(boxes, k, off?.dx ?? 0, off?.dy ?? 0, cull)) {
              setClip(obj.clip);
              this.ctx.globalAlpha = layerAlpha * (cls === "grayed" ? GHOST_ALPHA : 1) * (outside ? GHOST_ALPHA : 1);
              if (obj.planLines) this.drawPlanLines(obj, obj.planLines, off, layerScale, pens[i]);
              // a scan's points, a device pixel or two square each, as its Point Size says
              else if (cloud) drawCloud(this.ctx, cloud, off?.dx ?? 0, off?.dy ?? 0, Math.max(1, Math.round((cloud.cloud.size * this.dpr) / 2)));
            }
          }
          continue;
        }
        // too small to see at this zoom; judged on the stored bounds, which a move does not change
        if (tooSmall(shape, (boxes[k + 2] - boxes[k]) * vs, (boxes[k + 3] - boxes[k + 1]) * vs, vs)) continue;
        const cls = scene.objectVisibility(obj);
        if (cls === "hidden") continue;
        const outside = group !== null && !scene.within(obj, groupIds);
        if (outside && othersHidden) continue;
        const off = lmove && scene.within(obj, lmove.ids) ? lmove : null;
        if (split && off) {
          const alpha = layerAlpha * (cls === "grayed" ? GHOST_ALPHA : 1) * (outside ? GHOST_ALPHA : 1);
          moves({ obj, shape, objects, boxes, i, alpha, layerScale, styles });
          continue;
        }
        if (!boxTouches(boxes, k, off?.dx ?? 0, off?.dy ?? 0, cull)) continue;
        setClip(obj.clip);
        this.ctx.globalAlpha = layerAlpha * (cls === "grayed" ? GHOST_ALPHA : 1) * (outside ? GHOST_ALPHA : 1);
        if (obj.shadow && !shadows.has(obj.shadow)) {
          shadows.add(obj.shadow);
          this.drawShadow(objects, i, off, layerScale, styles);
        }
        // a crop's fill never shows, so the drawing it crops isn't hidden while it is edited
        this.drawObject(obj, shape, off, layerScale, cropping && layer.id === active ? CROP_STYLE : styles?.get(obj.id), frames, pens[i]);
      }
      // the crops that are visible, over what their viewports show
      for (const frame of layer.kind === "sheet" && !othersHidden && scene.document ? cropFrames(scene.document, layer.id) : []) {
        const vp = scene.document?.object(frame.id.slice(0, -":crop".length));
        if (!frame.shape || !vp || this.cropDrag?.id === vp.id || scene.objectVisibility(vp) === "hidden") continue;
        const off = lmove && scene.within(vp, lmove.ids) ? lmove : null;
        if (split && off) continue;
        setClip(undefined);
        this.ctx.globalAlpha = layerAlpha * (scene.objectVisibility(vp) === "grayed" ? GHOST_ALPHA : 1);
        this.drawObject(frame, frame.shape, off, layerScale);
      }
      if (laid) {
        setClip(undefined);
        this.ctx.restore();
        this.px = s;
        this.cull = sheetCull;
        cull = sheetCull;
        grown = growBy(cull, reach);
        vs = s;
      }
    }
    setClip(undefined);
    this.ctx.globalAlpha = 1;
  }

  /**
   * The hatch and tile frames of the filled objects a layer pass draws, worked out in one call (fillFrames.ts) before
   * the first object draws: each object's numbers go into one batch, and drawObject reads its answer where it paints
   * the fill. Only what the pass can draw is in it (the objects it touches, and the moving ones); an object without an
   * answer works its frames out as it always did. `move` is the move the layer's objects are drawn with.
   */
  private frameAnswers(
    objects: readonly ObjectInfo[],
    touching: ArrayLike<number>,
    moving: ReadonlySet<ObjectInfo> | undefined,
    move: MoveDelta | null,
    layerScale: number,
    styles: ReadonlyMap<string, StyleOverride> | null | undefined,
  ): Map<ObjectInfo, FrameAnswer> {
    const owners: { obj: ObjectInfo; hatch: boolean; tile: boolean }[] = [];
    const rows: number[] = [];
    const cull = this.cull;
    for (let i = 0; i < objects.length; i++) {
      const obj = objects[i];
      if (!touching[i] && !moving?.has(obj)) continue;
      const shape = obj.shape;
      if (!shape || shape.kind === "text" || shape.kind === "image" || shape.kind === "locus" || shape.kind === "light") continue;
      const style = styles?.get(obj.id);
      const attrs = obj.attrs && style ? { ...obj.attrs, fillPattern: style.fillPattern ?? obj.attrs.fillPattern } : obj.attrs;
      if (!attrs || attrs.fillPattern === 0 || !(attrs.fillOpacity > 0) || obj.wireframe || !fillsShape(shape)) continue;
      const hatch = this.scene.hatch(attrs.fillPattern);
      const tile = this.scene.tile(attrs.fillPattern);
      if (!hatch && !tile) continue;
      const geom = this.scene.geometry(obj);
      if (!geom?.path || !geom.bbox) continue;
      const b = geom.bbox;
      const fillMap = this.fillDrag?.id === obj.id ? this.fillDrag.map : obj.fillMap;
      const map = fillMap && mappingFits(fillMap, b) ? fillMap : undefined;
      const off = move && this.scene.within(obj, move.ids) ? move : null;
      const dx = off?.dx ?? 0;
      const dy = off?.dy ?? 0;
      const k = obj.patternScale ?? 1;
      const origin = map?.origin ?? { x: 0, y: 0 };
      const mu = map?.u ?? { x: 0, y: 0 };
      const mv = map?.v ?? { x: 0, y: 0 };
      const zero = { x: 0, y: 0 };
      const push = (isTile: number, kk: number, tu: Pt, tv: Pt): void => {
        rows.push(
          isTile, map ? 1 : 0, kk, origin.x, origin.y, mu.x, mu.y, mv.x, mv.y, tu.x, tu.y, tv.x, tv.y,
          b.x0, b.y0, b.x1, b.y1, cull.x0, cull.y0, cull.x1, cull.y1, dx, dy,
        );
      };
      if (hatch) push(0, hatch.page ? layerScale : k, zero, zero);
      if (tile) push(1, k, tile.u, tile.v);
      owners.push({ obj, hatch: !!hatch, tile: !!tile });
    }
    const found = new Map<ObjectInfo, FrameAnswer>();
    if (rows.length === 0) return found;
    const out = fillFrames(Float64Array.from(rows));
    let at = 0;
    for (const o of owners) {
      const hatch = o.hatch ? out.subarray(FRAME_OUT * at, FRAME_OUT * (at + 1)) : undefined;
      if (o.hatch) at++;
      const tile = o.tile ? out.subarray(FRAME_OUT * at, FRAME_OUT * (at + 1)) : undefined;
      if (o.tile) at++;
      found.set(o.obj, { hatch, tile });
    }
    return found;
  }

  /**
   * The line markers of a layer pass's objects, worked out in one call (markerBatch) before the first object draws: each
   * object's answer is its row of the batch, and drawMarkers reads its paths out of it. An object without one works its
   * markers out as it always did.
   */
  private markerAnswers(
    objects: readonly ObjectInfo[],
    touching: ArrayLike<number>,
    moving: ReadonlySet<ObjectInfo> | undefined,
    layerScale: number,
    frames: Map<ObjectInfo, FrameAnswer>,
  ): void {
    const owners: ObjectInfo[] = [];
    const items: { shape: Shape; markers: LineMarkers }[] = [];
    for (let i = 0; i < objects.length; i++) {
      const obj = objects[i];
      if (!touching[i] && !moving?.has(obj)) continue;
      if (!obj.shape || !obj.markers) continue;
      owners.push(obj);
      items.push({ shape: obj.shape, markers: obj.markers });
    }
    if (items.length === 0) return;
    const batch = markerBatch(items, MM_PER_INCH * layerScale);
    owners.forEach((obj, index) => frames.set(obj, { ...frames.get(obj), markers: { batch, index } }));
  }

  /**
   * The pen and pattern bits of every object of a layer pass, worked out in one call (penFlags) before the first object
   * draws. Each object's row holds the attributes it draws with (its class and the style applied) and its own; drawObject
   * and drawPlanLines read their bit from the byte.
   */
  private penFlagsOf(objects: readonly ObjectInfo[], styles: ReadonlyMap<string, StyleOverride> | null | undefined): Uint8Array {
    const rows = new Float64Array(objects.length * PEN_ROW);
    for (let i = 0; i < objects.length; i++) {
      const obj = objects[i];
      const raw = obj.attrs;
      const style = styles?.get(obj.id);
      const eff = raw && style ? { ...raw, fillPattern: style.fillPattern ?? raw.fillPattern, lineStyle: style.lineStyle ?? raw.lineStyle } : raw;
      writePenRow(rows, i, eff, raw);
    }
    return penFlags(rows);
  }

  /** The lines Top/Plan draws of a mesh, which has no shape, in its pen. `flags` is its penFlags byte, when a pass has one. */
  private drawPlanLines(obj: ObjectInfo, lines: Float64Array, off: MoveDelta | null, layerScale: number, flags?: number): void {
    const { ctx } = this;
    const attrs = obj.attrs;
    if (flags === undefined ? !drawsPenTs(attrs) : !(flags & PEN_PLAN)) return;
    const alpha = ctx.globalAlpha;
    if (attrs) ctx.globalAlpha = alpha * Math.min(1, attrs.penOpacity / 100);
    ctx.strokeStyle = this.scene.isLocked(obj) ? LOCKED_PEN : attrs ? this.scene.color(attrs.penFore) : PEN_DEFAULT;
    const weightPx = attrs ? Math.max(1, attrs.lineWeight * 0.072) : 1;
    ctx.lineWidth = attrs && store.zoomLineThickness ? Math.max(1 / this.px, attrs.lineWeight * 0.0254 * layerScale) : weightPx / this.px;
    this.strokePlanLines(obj, lines, off?.dx ?? 0, off?.dy ?? 0);
    ctx.lineWidth = 1 / this.px;
    ctx.globalAlpha = alpha;
  }

  /** Strokes an object's plan lines, moved by (dx, dy), with the pen as it is set. */
  private strokePlanLines(obj: ObjectInfo, lines: Float64Array, dx: number, dy: number): void {
    const { ctx } = this;
    // a symbol's mesh's lines are its own, placed by the instance (planPlace)
    const m = obj.planPlace;
    ctx.beginPath();
    for (let i = 0; i + 3 < lines.length; i += 4) {
      if (m) {
        const [ax, ay, bx, by] = [lines[i], lines[i + 1], lines[i + 2], lines[i + 3]];
        ctx.moveTo(m.a * ax + m.c * ay + m.e + dx, m.b * ax + m.d * ay + m.f + dy);
        ctx.lineTo(m.a * bx + m.c * by + m.e + dx, m.b * bx + m.d * by + m.f + dy);
      } else {
        ctx.moveTo(lines[i] + dx, lines[i + 1] + dy);
        ctx.lineTo(lines[i + 2] + dx, lines[i + 3] + dy);
      }
    }
    ctx.stroke();
  }

  /** `style` is what a viewport's data visualisations change about how the object draws. */
  private drawObject(obj: ObjectInfo, shape: Shape, off: MoveDelta | null, layerScale: number, style?: StyleOverride, frames?: ReadonlyMap<ObjectInfo, FrameAnswer>, flags?: number): void {
    const { ctx } = this;
    const geom = this.scene.geometry(obj);
    if (!geom) return;
    const dx = off?.dx ?? 0;
    const dy = off?.dy ?? 0;
    const moved = dx !== 0 || dy !== 0;
    if (moved) {
      ctx.save();
      ctx.translate(dx, dy);
    }
    const attrs =
      obj.attrs && style
        ? { ...obj.attrs, fillPattern: style.fillPattern ?? obj.attrs.fillPattern, lineStyle: style.lineStyle ?? obj.attrs.lineStyle }
        : obj.attrs;
    // a locked object draws its pen grey in plan (its lines, text and marks; its fills keep their colours)
    const pen = this.scene.isLocked(obj) ? LOCKED_PEN : (style?.pen ?? (attrs ? this.scene.color(attrs.penFore) : PEN_DEFAULT));
    if (shape.kind === "text") {
      // a text on a layer with a fill is painted over its frame in the fill's back colour first (the DWG's WIPEOUT)
      const box = attrs && attrs.fillOpacity > 0 && textIsFilled(attrs.fillPattern, !!obj.parentId) ? textFillCorners(shape) : null;
      if (attrs && box) {
        const alpha = ctx.globalAlpha;
        ctx.globalAlpha = alpha * Math.min(1, attrs.fillOpacity / 100);
        ctx.fillStyle = style?.fillBack ?? this.scene.color(attrs.fillBack);
        ctx.beginPath();
        box.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
        ctx.closePath();
        ctx.fill();
        ctx.globalAlpha = alpha;
      }
      this.drawText(shape, geom, pen);
    } else if (shape.kind === "image") {
      this.drawImage(obj, shape, geom);
    } else if (shape.kind === "locus") {
      this.drawLocus(shape.points[0], pen);
    } else if (shape.kind === "light") {
      this.drawLight(shape);
    } else if (geom.path) {
      // opacities multiply into whatever alpha the layer/class already set (grayed)
      const alpha = ctx.globalAlpha;
      // a hole is drawn as its outline only: its parent's fill leaves it open
      const hole = this.scene.isHole(obj);
      if (!hole && attrs && attrs.fillPattern !== 0 && fillsShape(shape) && !obj.wireframe && attrs.fillOpacity > 0) {
        // solid fills paint the fill background colour and tiles draw over it; hatches paint
        // their own ground and lines, and gradients replace the fill with a colour ramp
        ctx.globalAlpha = alpha * Math.min(1, attrs.fillOpacity / 100);
        const hatch = this.scene.hatch(attrs.fillPattern);
        const fillMap = this.fillDrag?.id === obj.id ? this.fillDrag.map : obj.fillMap;
        const back = style?.fillBack ?? this.scene.color(attrs.fillBack);
        const bits = attrs.fillPattern > 1 && (flags === undefined || (flags & PATTERN_BITS) !== 0) ? fillPatternBitsTs(attrs.fillPattern) : null;
        // a picture fill paints its picture's average colour, as the SVG path does
        const picture = this.scene.pictureColour(attrs.fillPattern);
        // a picture fill tiles its picture at its mapping; the average colour is drawn until it is decoded
        const gradient = this.gradientFill(geom, attrs.fillPattern, fillMap);
        const tiled = gradient === null && !hatch ? this.picturePattern(attrs.fillPattern, fillMap, geom.bbox) : null;
        ctx.fillStyle =
          gradient ??
          (hatch
            ? this.scene.color(hatch.background)
            : tiled
              ? tiled
              : picture
                ? picture
                : bits
                  ? this.bitmapFill(bits, style?.fillFore ?? this.scene.color(attrs.fillFore), back)
                  : back);
        // a bitmap's pixels stay crisp
        ctx.imageSmoothingEnabled = !bits;
        // a polyline with holes fills its outline less them (even-odd), so they stay open
        const holed = this.scene.holedFill(obj);
        const area: FillArea = holed ? { path: holed, rule: "evenodd" } : { path: geom.path, rule: "nonzero" };
        ctx.fill(area.path, area.rule);
        ctx.imageSmoothingEnabled = true;
        // world-sized patterns shrink with whatever placed the object (a viewport's drawing does);
        // a page-sized hatch keeps its size on the sheet, so the layer's scale enlarges it
        const k = obj.patternScale ?? 1;
        const answer = frames?.get(obj);
        if (hatch) this.drawHatch(geom, area, hatch, fillMap, dx, dy, hatch.page ? layerScale : k, answer?.hatch);
        const tile = this.scene.tile(attrs.fillPattern);
        if (tile) this.drawTile(geom, area, tile, fillMap, pen, dx, dy, k, answer?.tile);
      }
      if (attrs) ctx.globalAlpha = alpha * Math.min(1, attrs.penOpacity / 100);
      ctx.strokeStyle = pen;
      // line weight as paper size: mils x 0.0254 mm x 72 px/in / 25.4 mm/in = CSS px at 72 dpi,
      // whatever the zoom; with Zoom Line Thickness, mils x 0.0254 mm on paper, so the layer's (or
      // viewport's) scale makes it drawing units and zoom thickens it. Thinner than a hairline draws as one.
      const weightPx = attrs ? Math.max(1, attrs.lineWeight * 0.072) : 1;
      ctx.lineWidth = attrs && store.zoomLineThickness ? Math.max(1 / this.px, attrs.lineWeight * 0.0254 * layerScale) : weightPx / this.px;
      const dash = attrs ? this.visibleDash(attrs.lineStyle, layerScale) : null;
      if (dash) ctx.setLineDash(dash);
      const outlined = flags === undefined ? drawsPenTs(attrs) : (flags & PEN_SHAPE) !== 0;
      if (geom.stroke && outlined) ctx.stroke(geom.stroke);
      if (dash) ctx.setLineDash([]);
      if (obj.markers && outlined) this.drawMarkers(shape, obj.markers, pen, layerScale, frames?.get(obj)?.markers);
      ctx.lineWidth = 1 / this.px;
      ctx.globalAlpha = alpha;
    }
    if (moved) ctx.restore();
  }

  /**
   * The shadow of the objects that cast `objects[i].shadow` (a container's drawing shares its
   * container's), drawn once under all of them so overlapping parts don't darken it twice. They
   * are drawn into an offscreen canvas, and that canvas is drawn far off the visible one with its
   * canvas shadow moved back on, so only the blurred shadow lands. Canvas shadows are measured in
   * device pixels whatever the transform, so the paper-sized offset and blur go through the
   * current one (a viewport's too).
   */
  private drawShadow(
    objects: readonly ObjectInfo[],
    i: number,
    off: MoveDelta | null,
    layerScale: number,
    styles?: ReadonlyMap<string, StyleOverride>,
  ): void {
    const s = objects[i].shadow;
    if (!s) return;
    let first = i;
    while (first > 0 && objects[first - 1].shadow === s) first--;
    let end = i + 1;
    while (end < objects.length && objects[end].shadow === s) end++;
    const main = this.ctx;
    const t = main.getTransform();
    const k = MM_PER_INCH * layerScale;
    const v = shadowOffset(s, k);
    const ox = t.a * v.x + t.c * v.y;
    const oy = t.b * v.x + t.d * v.y;
    const blur = s.blur * k * Math.hypot(t.a, t.b);
    // the members' bounds on the canvas, as far beyond its edges as a shadow could reach into it (shadowFrame.ts)
    const dx = off?.dx ?? 0;
    const dy = off?.dy ?? 0;
    const W = main.canvas.width;
    const H = main.canvas.height;
    const bounds: number[] = [];
    for (let j = first; j < end; j++) {
      const b = this.scene.geometry(objects[j])?.bbox;
      if (b) bounds.push(b.x0, b.y0, b.x1, b.y1);
    }
    const frame = shadowFrame(shadowFrameInput(t, v, blur, W, H, SHADOW_PAD_PX, SHADOW_MAX_PX, dx, dy, bounds));
    if (frame[0] !== 1) return;
    const [x0, y0, w, h] = [frame[1], frame[2], frame[5], frame[6]];
    const shade = this.shadowCanvas();
    if (!shade) return;
    if (shade.canvas.width < w) shade.canvas.width = w;
    if (shade.canvas.height < h) shade.canvas.height = h;
    shade.setTransform(1, 0, 0, 1, 0, 0);
    shade.clearRect(0, 0, w, h);
    shade.setTransform(t.a, t.b, t.c, t.d, t.e - x0, t.f - y0);
    shade.lineJoin = "round";
    shade.lineCap = "round";
    shade.globalAlpha = 1;
    this.ctx = shade;
    try {
      for (let j = first; j < end; j++) {
        const o = objects[j];
        if (o.shape) this.drawObject(o, o.shape, off, layerScale, styles?.get(o.id));
      }
    } finally {
      this.ctx = main;
    }
    // drawn this far to the right, the members' copy misses the canvas; its shadow comes back
    const away = W + w + SHADOW_PAD_PX;
    main.save();
    main.setTransform(1, 0, 0, 1, 0, 0);
    main.shadowColor = rgba(this.scene.color(s.color), s.opacity / 100);
    main.shadowBlur = blur;
    main.shadowOffsetX = ox - away;
    main.shadowOffsetY = oy;
    main.drawImage(shade.canvas, 0, 0, w, h, x0 + away, y0, w, h);
    main.restore();
  }

  private shadowCanvas(): CanvasRenderingContext2D | null {
    if (!this.shade) this.shade = document.createElement("canvas").getContext("2d");
    return this.shade;
  }

  /**
   * An object's line markers in its pen colour, at the alpha and line width its outline was just
   * stroked with: arrows and dots filled, slashes stroked solid. They are paper sized, so the
   * layer's scale (a plan viewport's, inside one) sets their size, as it does dash lengths.
   */
  private drawMarkers(shape: Shape, markers: LineMarkers, pen: string, layerScale: number, answer?: MarkerAnswer): void {
    const paths = answer ? markerPathsAt(answer.batch, answer.index) : markerPaths(shape, markers, MM_PER_INCH * layerScale);
    if (paths.length === 0) return;
    const fills = new Path2D();
    const strokes = new Path2D();
    for (const p of paths) {
      if (p.kind === "polygon") {
        p.points.forEach((q, i) => (i === 0 ? fills.moveTo(q.x, q.y) : fills.lineTo(q.x, q.y)));
        fills.closePath();
      } else if (p.kind === "circle") {
        fills.moveTo(p.center.x + p.r, p.center.y);
        fills.arc(p.center.x, p.center.y, p.r, 0, 2 * Math.PI);
      } else {
        strokes.moveTo(p.a.x, p.a.y);
        strokes.lineTo(p.b.x, p.b.y);
      }
    }
    const { ctx } = this;
    ctx.fillStyle = pen;
    ctx.fill(fills);
    ctx.stroke(strokes);
  }

  /**
   * Under a viewport's open annotations, in their coordinates (the sheet's times the viewport's
   * scale `k`): what the viewport shows, its plan drawing live and what it caches, cropped as on
   * the sheet; and the rest of the sheet grayed when other objects show in editing modes. None of
   * it is picked or edited. While its crop is edited (`cropping`) all the viewport can show is drawn,
   * faint outside the crop, so the crop can be taken further out as well as in.
   */
  private drawAnnotated(viewportId: string, sheetId: string | null, k: number, cropping = false): void {
    const { ctx, scene } = this;
    if (!sheetId || !(k > 0)) return;
    const scaled = (b: Clip): Clip => ({
      x0: b.x0 * k,
      y0: b.y0 * k,
      x1: b.x1 * k,
      y1: b.y1 * k,
      ...(b.outline ? { outline: b.outline.map((p) => ({ x: p.x * k, y: p.y * k })) } : {}),
    });
    const live = scene.viewports(sheetId).find((v) => v.id === viewportId);
    if (live) {
      const { a, b, c, d, e, f } = live.m;
      const drag = this.cropDrag?.id === viewportId ? this.cropDrag.clip : null;
      const placed = { ...live, m: { a: a * k, b: b * k, c: c * k, d: d * k, e: e * k, f: f * k }, clip: scaled(drag ?? live.clip) };
      if (cropping) this.drawViewport({ ...placed, clip: this.cull }, GHOST_ALPHA, null);
      this.drawViewport(placed, 1, null);
    }
    // the sheet's objects, placed by k: the viewport's cached drawing, and the rest when it shows
    const others = prefs().showOthersEditing;
    const outer = { px: this.px, cull: this.cull };
    const cull: BBox = { x0: outer.cull.x0 / k, y0: outer.cull.y0 / k, x1: outer.cull.x1 / k, y1: outer.cull.y1 / k };
    const px = outer.px * k;
    this.px = px;
    this.cull = cull;
    ctx.save();
    ctx.scale(k, k);
    let clip: Clip | undefined;
    const setClip = (next: Clip | undefined): void => {
      if (next === clip) return;
      if (clip) ctx.restore();
      clip = next;
      if (!clip) return;
      ctx.save();
      clipTo(ctx, clip);
    };
    const own = new Set([viewportId]);
    if (cropping) {
      // what the viewport caches (a section's or elevation's drawing), faint, before it draws cropped below
      for (const o of scene.index(sheetId).objects) {
        if (!o.shape || !o.clip?.outline || !scene.within(o, own) || scene.objectVisibility(o) === "hidden") continue;
        const b = scene.geometry(o)?.bbox;
        if (b && !touches(b, 0, 0, cull)) continue;
        ctx.globalAlpha = GHOST_ALPHA;
        this.drawObject(o, o.shape, null, 1, undefined);
      }
    }
    const { objects, boxes, key } = scene.cullIndex(sheetId);
    const touching = touchMask(boxes, cull, key);
    for (let i = 0; i < objects.length; i++) {
      const o = objects[i];
      const shape = o.shape;
      const k4 = 4 * i;
      if (!shape || o.id === viewportId || !touching[i]) continue;
      const mine = scene.within(o, own);
      if (!mine && !others) continue;
      if (tooSmall(shape, (boxes[k4 + 2] - boxes[k4]) * px, (boxes[k4 + 3] - boxes[k4 + 1]) * px, px)) continue;
      const cls = scene.objectVisibility(o);
      if (cls === "hidden") continue;
      setClip(o.clip);
      ctx.globalAlpha = (cls === "grayed" ? GHOST_ALPHA : 1) * (mine ? 1 : GHOST_ALPHA);
      this.drawObject(o, shape, null, 1, undefined);
    }
    setClip(undefined);
    ctx.restore();
    this.px = outer.px;
    this.cull = outer.cull;
  }

  /**
   * What a plan viewport shows of its design layers, drawn live through its placement, cropped to
   * its box, with the class visibility it sets. Its annotations are sheet objects and draw with the
   * rest of the sheet. A design-layer viewport draws the same way, uncropped, unless its own class
   * hides it. `alpha` is the layer's; a viewport being moved takes its drawing along.
   */
  private drawViewport(vp: ViewportView, alpha: number, move: MoveDelta | null): void {
    const { ctx, scene } = this;
    if (this.cropDrag?.id === vp.id && !store.symbolEdit) vp = { ...vp, clip: this.cropDrag.clip };
    const obj = scene.document?.object(vp.id);
    const own = vp.uncropped && obj ? scene.objectVisibility(obj) : "visible";
    if (own === "hidden") return;
    const off = move && obj && scene.within(obj, move.ids) ? move : null;
    const dx = off?.dx ?? 0;
    const dy = off?.dy ?? 0;
    // the part of the box on screen, on the sheet before the move, then in design-layer coordinates
    const sheet = this.cull;
    const box = vp.uncropped ? sheet : vp.clip;
    const shown: BBox = {
      x0: Math.max(box.x0, sheet.x0 - dx),
      y0: Math.max(box.y0, sheet.y0 - dy),
      x1: Math.min(box.x1, sheet.x1 - dx),
      y1: Math.min(box.y1, sheet.y1 - dy),
    };
    if (shown.x0 >= shown.x1 || shown.y0 >= shown.y1) return;
    const cull = sourceBox(vp.m, shown);
    if (!cull) return;
    const px = this.px * Math.hypot(vp.m.a, vp.m.b);
    const outer = { px: this.px, cull: this.cull };
    ctx.save();
    ctx.translate(dx, dy);
    if (!vp.uncropped) clipTo(ctx, vp.clip);
    ctx.transform(vp.m.a, vp.m.b, vp.m.c, vp.m.d, vp.m.e, vp.m.f);
    const shadows = new Set<DropShadow>();
    const graphics: Graphics = scene.document ? graphicsOf(scene.document, vp.id) : NO_GRAPHICS;
    for (const layer of vp.layers) {
      if (layer.visibility === "hidden") continue;
      const layerAlpha = alpha * (layer.visibility === "grayed" || own === "grayed" ? GHOST_ALPHA : 1);
      // a layer a design-layer viewport on one of the viewport's layers shows: placed by it, in its classes
      const via = layer.via;
      const classes = via?.classes ?? vp.classes;
      const lcull = via ? sourceBox(via.m, cull) : cull;
      if (!lcull) continue;
      const lpx = via ? px * Math.hypot(via.m.a, via.m.b) : px;
      if (via) {
        ctx.save();
        ctx.transform(via.m.a, via.m.b, via.m.c, via.m.d, via.m.e, via.m.f);
      }
      this.px = lpx;
      this.cull = lcull;
      const { objects, boxes, key } = scene.cullIndex(layer.id);
      const touching = touchMask(boxes, lcull, key);
      for (let i = 0; i < objects.length; i++) {
        const k = 4 * i;
        if (!touching[i]) continue;
        const o = objects[i];
        const shape = o.shape;
        // a mesh shows in a plan viewport as it does in Top/Plan: as its plan lines
        if (!shape && o.planLines && !scene.isHidden(o)) {
          const own = classes.get(o.classIndex) ?? scene.classVisibility(o.classIndex);
          const cls = withContainers(own, o, (i) => classes.get(i) ?? scene.ownClassVisibility(i));
          if (cls === "hidden") continue;
          ctx.globalAlpha = layerAlpha * (cls === "grayed" ? GHOST_ALPHA : 1);
          this.drawPlanLines(o, o.planLines, null, vp.scale);
          continue;
        }
        // loci are construction points and light objects are lit, not drawn: viewports don't show them,
        // nor hidden objects
        if (!shape || shape.kind === "locus" || shape.kind === "light" || scene.isHidden(o)) continue;
        if (tooSmall(shape, (boxes[k + 2] - boxes[k]) * lpx, (boxes[k + 3] - boxes[k + 1]) * lpx, lpx)) continue;
        const own = classes.get(o.classIndex) ?? scene.classVisibility(o.classIndex);
        const cls = withContainers(own, o, (i) => classes.get(i) ?? scene.ownClassVisibility(i));
        if (cls === "hidden") continue;
        ctx.globalAlpha = layerAlpha * (cls === "grayed" ? GHOST_ALPHA : 1);
        if (o.shadow && !shadows.has(o.shadow)) {
          shadows.add(o.shadow);
          this.drawShadow(objects, i, null, vp.scale, vp.styles);
        }
        // the viewport's scale sets line-type dash lengths, as a design layer's own scale does; a class override
        // sets the colours, weight and opacity the viewport draws it with
        const override = graphics.get(o.classIndex);
        this.drawObject(override ? withGraphic(o, override) : o, shape, null, vp.scale, vp.styles?.get(o.id));
      }
      if (via) ctx.restore();
    }
    this.px = outer.px;
    this.cull = outer.cull;
    ctx.restore();
  }

  /**
   * A bitmap fill pattern in its two colours, one bit to a CSS pixel at any zoom, as Vectorworks
   * draws them on screen.
   */
  private bitmapFill(bits: readonly number[], fore: string, back: string): CanvasPattern | string {
    const key = `${bits.join(",")} ${fore} ${back}`;
    let tile = this.bitmaps.get(key);
    if (!tile) {
      tile = document.createElement("canvas");
      tile.width = tile.height = 8;
      const t = tile.getContext("2d");
      if (!t) return back;
      t.fillStyle = back;
      t.fillRect(0, 0, 8, 8);
      t.fillStyle = fore;
      for (let row = 0; row < 8; row++) {
        for (let col = 0; col < 8; col++) if ((bits[row] >> (7 - col)) & 1) t.fillRect(col, row, 1, 1);
      }
      this.bitmaps.set(key, tile);
    }
    const pattern = this.ctx.createPattern(tile, "repeat");
    if (!pattern) return back;
    // undo the drawing's transform, then one bit to a CSS pixel
    pattern.setTransform(this.ctx.getTransform().inverse().scale(this.dpr));
    return pattern;
  }

  /**
   * A hatch's lines over a filled shape, clipped to it, each family in its own colour. The hatch
   * is laid from the object's fill mapping (its origin and the directions of its axes) at `k`
   * times its own size. Only the part of the shape on screen gets lines, and families packed
   * closer than a few pixels at this zoom are left out, as their ground colour already reads as
   * the fill. `dx`, `dy` is the move the object is drawn with.
   */
  private drawHatch(geom: Geom, area: FillArea, hatch: HatchFill, map: FillMapping | undefined, dx: number, dy: number, k: number, answer?: Float64Array): void {
    const b = geom.bbox;
    if (!b) return;
    let frame: Affine;
    let box: BBox | null;
    if (answer) {
      // the frame and the visible box, worked out with the layer's pass (fillFrames.ts)
      frame = affineOf(answer);
      box = boxOf(answer);
    } else {
      // the visible part of the shape, in the shape's own coordinates, then in the hatch's
      const view = this.cull;
      const visible: BBox = {
        x0: Math.max(b.x0, view.x0 - dx),
        y0: Math.max(b.y0, view.y0 - dy),
        x1: Math.min(b.x1, view.x1 - dx),
        y1: Math.min(b.y1, view.y1 - dy),
      };
      if (visible.x0 >= visible.x1 || visible.y0 >= visible.y1) return;
      frame = hatchFrame(map && mappingFits(map, b) ? map : undefined, k);
      box = sourceBox(frame, visible);
    }
    if (!box) return;
    // CSS px per hatch unit
    const s = this.px * k;
    // the segments, family by family (geom's visibleHatchLines): each family's ends, and its count (-1: left out)
    const hatched = visibleHatchLines(box, packHatchFamilies(hatch.lines), s, MIN_HATCH_GAP_PX, MAX_HATCH_SEGMENTS);
    const paths = new Map<number, Path2D>();
    let segs = 0;
    hatch.lines.forEach((h, f) => {
      const count = hatched.counts[f];
      if (count < 0) return;
      let path = paths.get(h.color);
      if (!path) paths.set(h.color, (path = new Path2D()));
      for (let q = 0; q < count; q++) {
        const o = 4 * (segs + q);
        path.moveTo(hatched.ends[o], hatched.ends[o + 1]);
        path.lineTo(hatched.ends[o + 2], hatched.ends[o + 3]);
      }
      segs += count;
    });
    if (segs === 0) return;
    const { ctx } = this;
    ctx.save();
    ctx.clip(area.path, area.rule);
    ctx.transform(frame.a, frame.b, frame.c, frame.d, frame.e, frame.f);
    ctx.lineWidth = 1 / s;
    // a stipple's dashes are specks a fraction of a pixel long; round caps would blot each into a dot
    ctx.lineCap = "butt";
    for (const [color, path] of paths) {
      ctx.strokeStyle = this.scene.color(color);
      ctx.stroke(path);
    }
    ctx.restore();
  }

  /**
   * Colour ramp for a gradient fill, laid as the object's mapping says: from its origin to its
   * u point, or around the origin out to u for a radial one. Without a usable mapping the stops
   * run left to right across the shape's bounds at mid height. Null when the pattern is not a
   * gradient with stops, so the ground colour shows.
   */
  /**
   * A picture fill's pattern: the picture tiled at the object's fill mapping, where one repeat is the picture's width
   * and height from the mapping's origin (its bottom-left corner), so the tiles stay fixed to the drawing as it is
   * panned and zoomed. Null, so the average colour is drawn, while the picture decodes (its redraw follows), when
   * the mapping does not belong to the shape or a repeat is under MIN_PICTURE_PX on screen.
   */
  private picturePattern(fillPattern: number, map: FillMapping | undefined, b: BBox | null): CanvasPattern | null {
    if (fillPattern >= 0 || !map || !b || !mappingFits(map, b)) return null;
    const ux = map.u.x - map.origin.x;
    const uy = map.u.y - map.origin.y;
    const vx = map.v.x - map.origin.x;
    const vy = map.v.y - map.origin.y;
    if (Math.min(Math.hypot(ux, uy), Math.hypot(vx, vy)) * this.px < MIN_PICTURE_PX) return null;
    const bitmap = this.scene.picture(fillPattern, () => this.requestDraw());
    if (!bitmap) return null;
    let pattern = this.picturePatterns.get(bitmap);
    if (!pattern) {
      pattern = this.ctx.createPattern(bitmap, "repeat") ?? undefined;
      if (!pattern) return null;
      this.picturePatterns.set(bitmap, pattern);
    }
    // the bitmap's pixels to the object's coordinates: x along u, and the top row a v away from the origin, as
    // drawImage puts an image's top row at the top (y up). A canvas pattern's transform is applied on top of the
    // transform the drawing has when it fills, which is the one the object's own coordinates are drawn with.
    const W = bitmap.width;
    const H = bitmap.height;
    pattern.setTransform({ a: ux / W, b: uy / W, c: -vx / H, d: -vy / H, e: map.origin.x + vx, f: map.origin.y + vy });
    return pattern;
  }

  private gradientFill(geom: Geom, fillPattern: number, map: FillMapping | undefined): CanvasGradient | null {
    const stops = this.scene.gradient(fillPattern);
    const b = geom.bbox;
    if (!stops || stops.length === 0 || !b) return null;
    let ramp: CanvasGradient;
    if (map && mappingFits(map, b)) {
      const { origin: o, u } = map;
      ramp =
        map.shape === RADIAL_GRADIENT
          ? this.ctx.createRadialGradient(o.x, o.y, 0, o.x, o.y, Math.hypot(u.x - o.x, u.y - o.y))
          : this.ctx.createLinearGradient(o.x, o.y, u.x, u.y);
    } else {
      const y = (b.y0 + b.y1) / 2;
      ramp = this.ctx.createLinearGradient(b.x0, y, b.x1, y);
    }
    addGradientStops(ramp, stops);
    return ramp;
  }

  /**
   * Tile motif over a filled shape, clipped to it and stroked in the pen colour at hairline width.
   * Every repeat i·u + j·v that overlaps the visible part of the shape gets a copy of the motif,
   * laid where the fill mapping puts the tile (tileFrame). `dx`, `dy` is the move the object is
   * drawn with, and `k` the scale the tile is drawn at without a mapping. Repeats too small to
   * read at this zoom are left out, and the number of repeats is capped as hatch segments are.
   */
  private drawTile(geom: Geom, area: FillArea, tile: TileFill, map: FillMapping | undefined, color: string, dx: number, dy: number, k: number, answer?: Float64Array): void {
    const b = geom.bbox;
    if (!b || tile.shapes.length === 0) return;
    const { u, v } = tile;
    const frame = answer ? affineOf(answer) : tileFrame(map && mappingFits(map, b) ? map : undefined, tile, k);
    // the repeats on screen, in CSS px
    const onScreen = (r: Pt) => Math.hypot(frame.a * r.x + frame.c * r.y, frame.b * r.x + frame.d * r.y) * this.px;
    if (onScreen(u) < MIN_TILE_PX || onScreen(v) < MIN_TILE_PX) return;
    // parallel repeats leave gaps in the plane that no cell can reach
    const det = u.x * v.y - v.x * u.y;
    if (!(Math.abs(det) > 0)) return;
    let box: BBox | null;
    if (answer) {
      box = boxOf(answer);
    } else {
      // the visible part of the shape, in the shape's own coordinates, then in the tile's
      const view = this.cull;
      const visible: BBox = {
        x0: Math.max(b.x0, view.x0 - dx),
        y0: Math.max(b.y0, view.y0 - dy),
        x1: Math.min(b.x1, view.x1 - dx),
        y1: Math.min(b.y1, view.y1 - dy),
      };
      if (visible.x0 >= visible.x1 || visible.y0 >= visible.y1) return;
      box = sourceBox(frame, visible);
    }
    if (!box) return;
    // each motif's outline as drawn, in its own coordinates (hidden polyline edges left out)
    const motifs: Path2D[] = [];
    for (const m of tile.shapes) {
      const outline = motifStroke(m);
      if (outline) motifs.push(outline);
    }
    if (motifs.length === 0) return;
    // the origins of the repeats that cover the visible part, one cell more each way for motifs that overhang
    // their repeat (geom's tileCellOrigins: the cell indices of the box's corners, capped at its MAX_TILE_CELLS)
    const origins = tileCellOrigins(box, u, v, frame);
    if (origins.length === 0) return;
    const path = new Path2D();
    // the frame moved to the current repeat, reused for every cell; the path is in shape
    // coordinates so the hairline stays one pixel however the frame stretches
    const place = { ...frame };
    for (let q = 0; q < origins.length; q += 2) {
      place.e = origins[q];
      place.f = origins[q + 1];
      for (const outline of motifs) path.addPath(outline, place);
    }
    const { ctx } = this;
    ctx.save();
    ctx.clip(area.path, area.rule);
    ctx.strokeStyle = color;
    ctx.lineWidth = 1 / this.px;
    ctx.stroke(path);
    ctx.restore();
  }

  /** The dash pattern for a line style, or null when it is solid or too fine to see at this zoom. */
  private visibleDash(lineStyle: number, layerScale: number): readonly number[] | null {
    const dash = this.scene.dashPattern(lineStyle, layerScale);
    if (!dash) return null;
    let period = 0;
    for (const v of dash) period += v;
    return period * this.px >= MIN_DASH_PERIOD_PX ? dash : null;
  }

  private drawText(shape: Shape, geom: Geom, color: string): void {
    const b = geom.bbox;
    if (!b || !shape.text) return;
    const { ctx } = this;
    ctx.save();
    ctx.fillStyle = color;
    paintText(ctx, shape, b, this.scene.fontName(shape.fontIndex));
    ctx.restore();
  }

  /**
   * A light object, a hairline mark at a fixed screen size: a ring with rays round it (a point
   * light), or with its aim seen from above (a spot's beam opening out, a directional light's arrow),
   * longer the flatter it shines and a dot inside when it shines straight down. Faint while it is off.
   */
  private drawLight(shape: Shape): void {
    const p = shape.points[0];
    const l = shape.light;
    if (!p || !l) return;
    const { ctx } = this;
    const u = 1 / this.px;
    const r = LIGHT_RING_PX * u;
    const flat = Math.hypot(l.aim.x, l.aim.y);
    const dir = flat > 0.05 ? { x: l.aim.x / flat, y: l.aim.y / flat } : null;
    ctx.save();
    if (!l.on) ctx.globalAlpha *= LIGHT_OFF_ALPHA;
    ctx.strokeStyle = LIGHT_INK;
    ctx.fillStyle = LIGHT_INK;
    ctx.lineWidth = u;
    ctx.beginPath();
    ctx.moveTo(p.x + r, p.y);
    ctx.arc(p.x, p.y, r, 0, 2 * Math.PI);
    if (l.kind === "point") {
      const [from, to] = LIGHT_RAY_PX;
      for (let k = 0; k < 8; k++) {
        const c = Math.cos((k * Math.PI) / 4);
        const s = Math.sin((k * Math.PI) / 4);
        ctx.moveTo(p.x + c * from * u, p.y + s * from * u);
        ctx.lineTo(p.x + c * to * u, p.y + s * to * u);
      }
    } else if (dir) {
      const reach = r + (LIGHT_AIM_PX - LIGHT_RING_PX) * flat * u;
      const tip = { x: p.x + dir.x * reach, y: p.y + dir.y * reach };
      const side = { x: -dir.y * r, y: dir.x * r };
      if (l.kind === "spot") {
        // the cone from the ring's sides, a bar across its mouth
        ctx.moveTo(p.x + side.x, p.y + side.y);
        ctx.lineTo(tip.x + 1.5 * side.x, tip.y + 1.5 * side.y);
        ctx.lineTo(tip.x - 1.5 * side.x, tip.y - 1.5 * side.y);
        ctx.lineTo(p.x - side.x, p.y - side.y);
      } else {
        ctx.moveTo(p.x + dir.x * r, p.y + dir.y * r);
        ctx.lineTo(tip.x, tip.y);
        ctx.moveTo(tip.x - dir.x * r + side.x, tip.y - dir.y * r + side.y);
        ctx.lineTo(tip.x, tip.y);
        ctx.lineTo(tip.x - dir.x * r - side.x, tip.y - dir.y * r - side.y);
      }
    }
    ctx.stroke();
    if (l.kind !== "point" && !dir) {
      ctx.beginPath();
      ctx.arc(p.x, p.y, r / 3, 0, 2 * Math.PI);
      ctx.fill();
    }
    ctx.restore();
  }

  /** A locus: a cross LOCUS_ARM_PX long each way from its point, a hairline whatever the zoom. */
  private drawLocus(p: Pt | undefined, color: string): void {
    if (!p) return;
    const { ctx } = this;
    const r = LOCUS_ARM_PX / this.px;
    ctx.beginPath();
    ctx.moveTo(p.x - r, p.y);
    ctx.lineTo(p.x + r, p.y);
    ctx.moveTo(p.x, p.y - r);
    ctx.lineTo(p.x, p.y + r);
    ctx.strokeStyle = color;
    ctx.lineWidth = 1 / this.px;
    ctx.stroke();
  }

  /**
   * An image object's picture, upright in its box: its live canvas while it is being painted or
   * previewed (raster/live.ts), else its decoded picture; at its Photoshop layer opacity and fill,
   * in its blending mode where the canvas has one (raster/layerProps.ts).
   */
  private drawImage(obj: ObjectInfo, shape: Shape, geom: Geom): void {
    if (shape.page && shape.corners) return this.drawPlacedPage(shape.page, shape.corners, obj.attrs?.fillOpacity ?? 100);
    const b = geom.bbox;
    if (!b) return;
    const bmp = this.scene.bitmap(obj, shape, () => this.requestDraw());
    const src = liveSource(obj.id, bmp !== null) ?? bmp;
    if (!src) return;
    const { ctx } = this;
    const doc = this.scene.document;
    const props = doc ? layerPropsOf(doc, obj, this.scene.revision) : null;
    ctx.save();
    if (props) {
      ctx.globalAlpha *= (props.opacity / 100) * (props.fill / 100);
      if (props.blend !== "normal") ctx.globalCompositeOperation = blendInfo(props.blend).canvas ?? "source-over";
    }
    ctx.translate(b.x0, b.y1);
    ctx.scale(1, -1);
    ctx.drawImage(src, 0, 0, b.x1 - b.x0, b.y1 - b.y0);
    ctx.restore();
  }

  /** A placed PDF page's picture through its corners (bottom left, bottom right, top right, top left), at its object's opacity, as sharp as it shows. */
  private drawPlacedPage(page: PlacedPage, corners: readonly Pt[], opacity: number): void {
    const { ctx } = this;
    const t = ctx.getTransform();
    const px = corners.map((p) => ({ x: t.a * p.x + t.c * p.y + t.e, y: t.b * p.x + t.d * p.y + t.f }));
    const from = onPage(page, px);
    if (!from) return;
    const { width: W, height: H } = ctx.canvas;
    const seen = bboxOfPoints([from({ x: 0, y: 0 }), from({ x: W, y: 0 }), from({ x: W, y: H }), from({ x: 0, y: H })]);
    const side = (a: Pt, b: Pt): number => Math.hypot(b.x - a.x, b.y - a.y);
    const pic = this.scene.pagePictures.get(page, side(px[0], px[1]), side(px[0], px[3]), seen, () => this.requestDraw());
    if (!pic) return;
    const [o, u, , v] = corners;
    const r = page.region;
    const at = (x: number, y: number): Pt => {
      const a = (x - r.x0) / (r.x1 - r.x0);
      const b = (y - r.y0) / (r.y1 - r.y0);
      return { x: o.x + a * (u.x - o.x) + b * (v.x - o.x), y: o.y + a * (u.y - o.y) + b * (v.y - o.y) };
    };
    const bl = at(pic.region.x0, pic.region.y0);
    const tl = at(pic.region.x0, pic.region.y1);
    const tr = at(pic.region.x1, pic.region.y1);
    ctx.save();
    ctx.globalAlpha *= Math.min(1, opacity / 100);
    ctx.imageSmoothingQuality = "high";
    // the bitmap a unit square, down from its top left corner
    ctx.transform(tr.x - tl.x, tr.y - tl.y, bl.x - tl.x, bl.y - tl.y, tl.x, tl.y);
    ctx.drawImage(pic.bitmap, 0, 0, 1, 1);
    ctx.restore();
  }

  private drawSelection(selected: readonly { obj: ObjectInfo; top: string }[], move: MoveDelta | null, alpha = 1, color = ACCENT): void {
    if (selected.length === 0) return;
    const { ctx, view, scene } = this;
    const cull = this.cullRect();
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = color;
    ctx.lineWidth = 2 / view.scale;
    // the selection's geometry is looked up once while neither changes
    const own = this.expanded?.selected === selected ? this.expanded : null;
    const geoms = own?.geoms ?? selected.map((s) => scene.geometry(s.obj));
    if (own) own.geoms = geoms;
    for (let i = 0; i < selected.length; i++) {
      const { top } = selected[i];
      const geom = geoms[i];
      if (!geom) continue;
      const dx = move && move.ids.has(top) ? move.dx : 0;
      const dy = move && move.ids.has(top) ? move.dy : 0;
      // off screen: nothing to outline
      if (geom.bbox && !touches(geom.bbox, dx, dy, cull)) continue;
      const moved = dx !== 0 || dy !== 0;
      if (moved) {
        ctx.save();
        ctx.translate(dx, dy);
      }
      if (geom.path) {
        // the edges as drawn: a hatch's hidden runs between its strokes stay unlit
        ctx.stroke(geom.stroke ?? geom.path);
      } else if (geom.bbox && view.rotation !== 0) {
        // a text level in a rotated plan, not the box round it along the drawing's axes
        ctx.beginPath();
        for (const p of outlineOf(geom.source, geom.bbox)) ctx.lineTo(p.x, p.y);
        ctx.closePath();
        ctx.stroke();
      } else if (geom.bbox) {
        const b = geom.bbox;
        ctx.strokeRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0);
      }
      if (moved) ctx.restore();
    }
  }

  /** What of the selection draws as plan lines (Scene.planLinesIn), found once with `selected`. */
  private planSelected(selected: readonly Selected[]): readonly PlanSelected[] {
    return this.expanded?.selected === selected ? this.expanded.plan : this.scene.planLinesIn(store.selection);
  }

  /** The plan lines of each selected mesh or solid, in the selection colour. */
  private drawPlanSelection(plan: readonly PlanSelected[], move: MoveDelta | null, alpha = 1, color = ACCENT): void {
    if (!plan.length) return;
    const { ctx, view } = this;
    const cull = this.cullRect();
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = color;
    ctx.lineWidth = 2 / view.scale;
    for (const { obj, lines, box, top } of plan) {
      const dx = move && move.ids.has(top) ? move.dx : 0;
      const dy = move && move.ids.has(top) ? move.dy : 0;
      if (touches(box, dx, dy, cull)) this.strokePlanLines(obj, lines, dx, dy);
    }
    ctx.globalAlpha = 1;
  }

  /** The box round each selected point cloud, in the selection colour: its points are too many to outline. */
  private drawCloudSelection(ids: ReadonlySet<string>, move: MoveDelta | null, alpha = 1, color = ACCENT): void {
    const clouds = this.scene.cloudsIn(ids);
    if (!clouds.length) return;
    const { ctx, view } = this;
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = color;
    ctx.lineWidth = 2 / view.scale;
    for (const { cloud, top } of clouds) {
      const b = cloud.box;
      const dx = move && move.ids.has(top) ? move.dx : 0;
      const dy = move && move.ids.has(top) ? move.dy : 0;
      ctx.strokeRect(b.x0 + dx, b.y0 + dy, b.x1 - b.x0, b.y1 - b.y0);
    }
    ctx.globalAlpha = 1;
  }

  /**
   * A selected sheet viewport's outline in the selection colour: its crop on the sheet, or its box when it
   * has none. A viewport has no shape of its own, so drawSelection finds only what it holds (its annotations).
   */
  private drawViewportOutlines(ids: ReadonlySet<string>, move: MoveDelta | null): void {
    const doc = this.scene.document;
    if (!doc || ids.size === 0) return;
    const { ctx, view } = this;
    const cull = this.cullRect();
    ctx.save();
    ctx.globalAlpha = 1;
    ctx.strokeStyle = ACCENT;
    ctx.lineWidth = 2 / view.scale;
    for (const id of ids) {
      const obj = doc.object(id);
      if (!obj || obj.shape) continue;
      const vp = doc.viewport(id);
      if (!vp || this.cropDrag?.id === id) continue;
      const dx = move && move.ids.has(id) ? move.dx : 0;
      const dy = move && move.ids.has(id) ? move.dy : 0;
      if (!touches(vp.box, dx, dy, cull)) continue;
      const pts = vp.crop ?? [
        { x: vp.box.x0, y: vp.box.y0 },
        { x: vp.box.x1, y: vp.box.y0 },
        { x: vp.box.x1, y: vp.box.y1 },
        { x: vp.box.x0, y: vp.box.y1 },
      ];
      ctx.save();
      ctx.translate(dx, dy);
      ctx.beginPath();
      pts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      ctx.closePath();
      ctx.stroke();
      ctx.restore();
    }
    ctx.restore();
  }

  /** The box of each selected top-level object, over its drawable ones: along the plan when it is rotated. */
  private selectedBoxes(selected: readonly Selected[]): ReadonlyMap<string, BBox> {
    const { view, scene } = this;
    // (a rotated plan's boxes move with its pivot: not kept)
    const own = this.expanded?.selected === selected && view.rotation === 0 ? this.expanded : null;
    if (own?.boxes) return own.boxes;
    const boxes = new Map<string, BBox>();
    for (const { obj, top } of selected) {
      const geom = scene.geometry(obj);
      // in a rotated plan the bounds lie along the plan (toPlan and fromPlan do nothing unrotated)
      const b = view.rotation === 0 ? geom?.bbox : geom && bboxOfPoints(outlineOf(geom.source, geom.bbox).map((p) => view.toPlan(p)));
      if (!b) continue;
      const cur = boxes.get(top);
      boxes.set(top, cur ? unionBBox(cur, b)! : b);
    }
    for (const { box: q, top } of this.planSelected(selected)) {
      const corners = [{ x: q.x0, y: q.y0 }, { x: q.x1, y: q.y0 }, { x: q.x1, y: q.y1 }, { x: q.x0, y: q.y1 }];
      const b = view.rotation === 0 ? q : bboxOfPoints(corners.map((p) => view.toPlan(p)));
      const cur = boxes.get(top);
      if (b) boxes.set(top, cur ? unionBBox(cur, b)! : b);
    }
    if (own) own.boxes = boxes;
    return boxes;
  }

  /**
   * Grips. A single selected shape shows its reshape grips (white squares);
   * otherwise each selected object shows the corners of its bounds (solid,
   * not draggable).
   */
  private drawHandles(selected: readonly { obj: ObjectInfo; top: string }[], move: MoveDelta | null): void {
    const { ctx, view, scene } = this;
    const offset = (top: string) => (move && move.ids.has(top) ? move : { dx: 0, dy: 0 });
    const square = (p: { x: number; y: number }, dx: number, dy: number, size: number, hollow: boolean) => {
      const s = view.toScreen({ x: p.x + dx, y: p.y + dy });
      const half = size / 2;
      if (hollow) {
        ctx.fillRect(s.x - half, s.y - half, size, size);
        ctx.strokeRect(s.x - half + 0.5, s.y - half + 0.5, size - 1, size - 1);
      } else {
        ctx.fillRect(s.x - half, s.y - half, size, size);
      }
    };

    // a selected sheet viewport: the grips that crop it (viewportGrips.ts)
    const grips = selectedCropGrips(scene, view.scale);
    if (grips) {
      const { dx, dy } = offset(grips.id);
      ctx.fillStyle = "#ffffff";
      ctx.strokeStyle = ACCENT;
      for (const g of grips.list) {
        ctx.globalAlpha = g.kind === "edge" ? 0.6 : 1;
        ctx.lineWidth = g.kind === "edge" ? 1 : 1.5;
        square(g.at, dx, dy, g.kind === "edge" ? HANDLE_PX - 2 : HANDLE_PX, true);
      }
      ctx.globalAlpha = 1;
      return;
    }

    if (selected.length === 0 && this.planSelected(selected).length === 0) return;
    const only = selected.length === 1 && store.selection.size === 1 ? selected[0] : null;
    if (only && only.obj.id === only.top) {
      const geom = scene.geometry(only.obj);
      if (geom && geom.handles.length > 0) {
        const { dx, dy } = offset(only.top);
        ctx.fillStyle = "#ffffff";
        ctx.strokeStyle = ACCENT;
        ctx.lineWidth = 1.5;
        for (const p of geom.handles) square(p, dx, dy, HANDLE_PX, true);
        // the vertex Object Info is editing, filled
        const vertex = store.editVertex?.id === only.obj.id ? geom.handles[store.editVertex.index] : undefined;
        if (vertex) {
          ctx.fillStyle = ACCENT;
          square(vertex, dx, dy, HANDLE_PX + 2, false);
          ctx.fillStyle = "#ffffff";
        }
        // edge midpoints: smaller and fainter, drag one to add a vertex
        ctx.globalAlpha = 0.6;
        ctx.lineWidth = 1;
        for (const p of geom.edges) square(p, dx, dy, HANDLE_PX - 2, true);
        ctx.globalAlpha = 1;
        return;
      }
    }

    const boxes = this.selectedBoxes(selected);
    ctx.fillStyle = ACCENT;
    for (const [top, b] of boxes) {
      const { dx, dy } = offset(top);
      for (const p of [
        { x: b.x0, y: b.y0 },
        { x: b.x1, y: b.y0 },
        { x: b.x1, y: b.y1 },
        { x: b.x0, y: b.y1 },
      ]) {
        square(view.fromPlan(p), dx, dy, HANDLE_PX - 2, false);
      }
    }
  }

  /** Dashed frame around the group being edited and a label saying how to leave it. */
  private drawGroupFrame(id: string): void {
    const { ctx, view, scene } = this;
    const b = scene.expand([id]).reduce<BBox | null>((acc, s) => unionBBox(acc, scene.geometry(s.obj)?.bbox ?? null), null);
    ctx.save();
    if (b) {
      const a = view.toScreen({ x: b.x0, y: b.y1 });
      const c = view.toScreen({ x: b.x1, y: b.y0 });
      const pad = 6;
      ctx.strokeStyle = ACCENT;
      ctx.setLineDash([6, 4]);
      if (view.rotation === 0) ctx.strokeRect(Math.round(a.x) - pad + 0.5, Math.round(a.y) - pad + 0.5, c.x - a.x + 2 * pad, c.y - a.y + 2 * pad);
      else {
        // its box turns with a rotated plan
        const k = view.toScreen({ x: b.x1, y: b.y1 });
        const d = view.toScreen({ x: b.x0, y: b.y0 });
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(k.x, k.y);
        ctx.lineTo(c.x, c.y);
        ctx.lineTo(d.x, d.y);
        ctx.closePath();
        ctx.stroke();
      }
      ctx.setLineDash([]);
    }
    const label = t("Editing group · Esc to leave");
    ctx.font = `12px ${FONT}`;
    const w = ctx.measureText(label).width + 20;
    const x = Math.round(view.width / 2 - w / 2);
    ctx.fillStyle = ACCENT;
    ctx.beginPath();
    ctx.roundRect(x, 10, w, 24, 12);
    ctx.fill();
    ctx.fillStyle = "#ffffff";
    ctx.textBaseline = "middle";
    ctx.fillText(label, x + 10, 22);
    ctx.restore();
  }

  /** The active layer's page (Page Setup) when it is a sheet layer with one; null otherwise. */
  private activePage(): PageSize | null {
    const layer = store.activeLayerId ? this.scene.layer(store.activeLayerId) : undefined;
    return layer?.kind === "sheet" && layer.page ? layer.page : null;
  }

  /** Whether this renderer's canvas is shown on the screen, as the editor's own and its panes are. */
  private onScreen(): boolean {
    return this.canvas.isConnected;
  }

  /** A sheet layer's page (Page Setup), centred on its origin: a 1 px outline under its drawing. */
  private drawPage(page: PageSize): void {
    const { ctx } = this;
    ctx.save();
    ctx.globalAlpha = 1;
    ctx.setLineDash([]);
    ctx.strokeStyle = lookCanvas()?.artboard ? ARTBOARD_EDGE : PAGE_EDGE;
    ctx.lineWidth = 1 / this.view.scale;
    ctx.strokeRect(-page.width / 2, -page.height / 2, page.width, page.height);
    ctx.restore();
  }

  /**
   * SketchUp's drawing axes on the plan (View › Work Like): the red X and the green Y through the
   * origin, solid along their positive halves and dotted along their negative ones, whether or not
   * the grid shows, as SketchUp shows them in its Top view.
   */
  private drawLookAxes(): void {
    if (lookCanvas()?.axes3d !== "sketchup") return;
    const { ctx, view } = this;
    const o = view.toScreen({ x: 0, y: 0 });
    // past every corner of the view, whichever way a rotated plan turns the axes
    const far = 2 * (view.width + view.height + Math.abs(o.x) + Math.abs(o.y));
    const axis = (to: Pt, colour: string): void => {
      const dx = to.x - o.x;
      const dy = to.y - o.y;
      const len = Math.hypot(dx, dy) || 1;
      const ux = (dx / len) * far;
      const uy = (dy / len) * far;
      ctx.strokeStyle = colour;
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.moveTo(o.x, o.y);
      ctx.lineTo(o.x + ux, o.y + uy);
      ctx.stroke();
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(o.x, o.y);
      ctx.lineTo(o.x - ux, o.y - uy);
      ctx.stroke();
    };
    ctx.save();
    ctx.lineWidth = 1;
    axis(view.toScreen({ x: 1, y: 0 }), SKETCHUP_X_AXIS);
    axis(view.toScreen({ x: 0, y: 1 }), SKETCHUP_Y_AXIS);
    ctx.restore();
  }

  /**
   * Grid lines at the snap spacing, drawn whenever showGrid is on (snapping
   * does not matter). Every GRID_MAJOR_EVERY-th line is stronger, and the
   * world axes are strongest. Lines are 1 CSS px, offset by 0.5 to stay crisp.
   */
  private drawGrid(): void {
    if (!store.showGrid) return;
    const { ctx, view } = this;
    const g = gridStep(view.scale);
    const minorPx = g * view.scale;
    // when minor lines are too dense, only the major lines are drawn
    const stride = minorPx >= GRID_MIN_PX ? 1 : GRID_MAJOR_EVERY;
    if (minorPx * stride < GRID_MIN_PX) return;
    const step = g * stride;
    const W = view.width;
    const H = view.height;
    // a rotated plan's grid lies along the screen, from its pivot
    const o = view.rotation === 0 ? null : view.toScreen(view.pivot);
    const px = step * view.scale;
    const r = view.visibleRect();
    const kx0 = o ? Math.ceil(-o.x / px) : Math.ceil(r.x0 / step);
    const kx1 = o ? Math.floor((W - o.x) / px) : Math.floor(r.x1 / step);
    const ky0 = o ? Math.ceil((o.y - H) / px) : Math.ceil(r.y0 / step);
    const ky1 = o ? Math.floor(o.y / px) : Math.floor(r.y1 / step);
    if (kx1 - kx0 > GRID_MAX_LINES || ky1 - ky0 > GRID_MAX_LINES) return;

    // a look may colour the grid (View › Work Like): minor and major lines, and the X and Y axes
    const look = lookCanvas()?.gridColors;
    // with an axis colour the two axes are stroked apart; otherwise both share one path, as before
    const split = look?.xAxis !== undefined || look?.yAxis !== undefined;
    const minor = new Path2D();
    const major = new Path2D();
    const axes = new Path2D();
    const xAxis = split ? new Path2D() : axes; // y = 0, drawn across
    const yAxis = split ? new Path2D() : axes; // x = 0, drawn up
    const pick = (k: number, axis: Path2D): Path2D => {
      if (k === 0) return axis;
      return (k * stride) % GRID_MAJOR_EVERY === 0 ? major : minor;
    };
    for (let k = kx0; k <= kx1; k++) {
      const x = Math.floor(o ? o.x + k * px : (k * step - view.cx) * view.scale + W / 2) + 0.5;
      pick(k, yAxis).moveTo(x, 0);
      pick(k, yAxis).lineTo(x, H);
    }
    for (let k = ky0; k <= ky1; k++) {
      const y = Math.floor(o ? o.y - k * px : H / 2 - (k * step - view.cy) * view.scale) + 0.5;
      pick(k, xAxis).moveTo(0, y);
      pick(k, xAxis).lineTo(W, y);
    }

    ctx.lineWidth = 1;
    ctx.strokeStyle = look?.minor ?? GRID_MINOR;
    ctx.stroke(minor);
    ctx.strokeStyle = look?.major ?? GRID_MAJOR;
    ctx.stroke(major);
    if (split) {
      ctx.strokeStyle = look?.xAxis ?? GRID_AXIS;
      ctx.stroke(xAxis);
      ctx.strokeStyle = look?.yAxis ?? GRID_AXIS;
      ctx.stroke(yAxis);
    } else {
      ctx.strokeStyle = GRID_AXIS;
      ctx.stroke(axes);
    }
  }
}
