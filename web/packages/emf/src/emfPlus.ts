// EMF+ records ([MS-EMFPLUS]) in an EMF's comment records, played into the page read.ts's Player keeps.
// Only a file that is "EMF+ only" (its EMF+ header has no dual bit) is drawn from these records; a dual
// file is drawn from its GDI records as before, so nothing is drawn twice. This plays the records a
// drawing usually uses: the object table (solid brushes, pens with their colour brush, paths, fonts),
// fills and lines of rectangles, polygons, ellipses, paths and Béziers, text by its font object, the
// world transform (set, multiply, translate, scale, rotate), the page transform's unit and scale, and
// Save and Restore with their containers. Clips, images, curves and the rest are counted as skipped.
// Coordinates are kept in the EMF's device pixels (the reference device's, as read.ts maps them),
// so the player's mapping does the rest; a pen's width and dashes follow its unit, and a dash list is
// in pen widths, as EMF+ gives it.

import type { Pt } from "@rodeo.build/vwx/types";
import { ASCENT, DESCENT, type Brush, type Pen, Player, RGN_DIFF, RGN_OR, RGN_XOR } from "./read.ts";
import type { Rgb } from "@rodeo.build/codecs";
import { type EncodedImage, encodedImage, rawRgb } from "./emfImage.ts";
import { decodePicture } from "@rodeo.build/vwx/pictureRaster";
import { type Region, combine, pathRegion } from "./emfClip.ts";
import type { PdfColor, PdfSubpath } from "@rodeo.build/pdf/read";

/** an affine matrix as EMF gives it: eM11, eM12, eM21, eM22, eDx, eDy (x' = x·eM11 + y·eM21 + eDx) */
type Xform = readonly [number, number, number, number, number, number];
const IDENTITY: Xform = [1, 0, 0, 1, 0, 0];

// record types ([MS-EMFPLUS] 2.3), by number
const REC = {
  RESETCLIP: 0x4031,
  SETCLIPRECT: 0x4032,
  SETCLIPPATH: 0x4033,
  SETCLIPREGION: 0x4034,
  OFFSETCLIP: 0x4035,
  EOF: 0x4002,
  COMMENT: 0x4003,
  OBJECT: 0x4008,
  FILLRECTS: 0x400a,
  DRAWRECTS: 0x400b,
  FILLPOLYGON: 0x400c,
  DRAWLINES: 0x400d,
  FILLELLIPSE: 0x400e,
  DRAWELLIPSE: 0x400f,
  FILLPATH: 0x4014,
  DRAWPATH: 0x4015,
  FILLCLOSEDCURVE: 0x4016,
  DRAWCLOSEDCURVE: 0x4017,
  DRAWCURVE: 0x4018,
  DRAWBEZIERS: 0x4019,
  DRAWIMAGE: 0x401a,
  DRAWIMAGEPOINTS: 0x401b,
  DRAWSTRING: 0x401c,
  SAVE: 0x4025,
  RESTORE: 0x4026,
  BEGINCONTAINER: 0x4027,
  BEGINCONTAINERNOPARAMS: 0x4028,
  ENDCONTAINER: 0x4029,
  SETWORLDTRANSFORM: 0x402a,
  RESETWORLDTRANSFORM: 0x402b,
  MULTIPLYWORLDTRANSFORM: 0x402c,
  TRANSLATEWORLDTRANSFORM: 0x402d,
  SCALEWORLDTRANSFORM: 0x402e,
  ROTATEWORLDTRANSFORM: 0x402f,
  SETPAGETRANSFORM: 0x4030,
} as const;

/** The records an embedded dual metafile's EMF+ records play when only its images are drawn: objects, state and image draws. */
const IMAGES_ONLY = new Set<number>([
  REC.OBJECT,
  REC.SAVE,
  REC.RESTORE,
  REC.BEGINCONTAINER,
  REC.BEGINCONTAINERNOPARAMS,
  REC.ENDCONTAINER,
  REC.SETWORLDTRANSFORM,
  REC.RESETWORLDTRANSFORM,
  REC.MULTIPLYWORLDTRANSFORM,
  REC.TRANSLATEWORLDTRANSFORM,
  REC.SCALEWORLDTRANSFORM,
  REC.ROTATEWORLDTRANSFORM,
  REC.SETPAGETRANSFORM,
  REC.DRAWIMAGE,
  REC.DRAWIMAGEPOINTS,
]);

// object types
const OBJ_BRUSH = 1;
const OBJ_PEN = 2;
const OBJ_PATH = 3;
const OBJ_REGION = 4;
const OBJ_FONT = 6;
const OBJ_STRINGFORMAT = 7;
const OBJ_IMAGE = 5;
const RGN_AND = 1;

// units of a page transform or a pen width (the flags' low byte, or the pen's unit field)
const UNIT_WORLD = 0;
const UNIT_MILLIMETRE = 6;

/** A path object's figure: its points in the path's own coordinates, and whether it closes. */
interface Figure {
  readonly points: Pt[];
  readonly closed: boolean;
}

/** The state a Save or a BeginContainer keeps: the world and page transforms and the clip in force. */
interface Saved {
  readonly world: Xform;
  readonly page: number;
  readonly clip: Region | null;
}

/** A pen object: its colour (null for no line), width and unit, and its dash list in widths (empty for a solid line). */
interface PenSpec {
  readonly colour: PdfColor | null;
  readonly width: number;
  readonly unit: number;
  readonly dashes: readonly number[];
  readonly cap: number;
  readonly join: number;
  /** custom line caps at the start and the end (null for the line's own cap) */
  readonly startCap: CapSpec | null;
  readonly endCap: CapSpec | null;
}

/** A font object as EMF+ gives it: its em in its own unit (scaled by the world transform when the unit is world), its face and style. */
interface FontSpec {
  readonly emSize: number;
  readonly unit: number;
  readonly face: string;
  readonly bold: boolean;
  readonly italic: boolean;
}

/** A string format object's alignment: 0 near (left or top), 1 centre, 2 far (right or bottom). */
interface FormatSpec {
  readonly h: number;
  readonly v: number;
}

/**
 * An image object: a PNG or JPEG as the file holds it ("encoded"), raw pixels ("raw", with the GDI+ pixel format and
 * the row stride), or a metafile (its bytes are not read here).
 */
interface ImageSpec {
  readonly kind: "encoded" | "raw" | "metafile";
  readonly width: number;
  readonly height: number;
  readonly stride: number;
  readonly format: number;
  /** for a metafile: its MetafileType (1 WMF, 2 placeable WMF, 3 EMF, 4 EMF+ dual, 5 EMF+ only), else 0 */
  readonly metafileType: number;
  readonly mime: EncodedImage["mime"] | null;
  readonly bytes: Uint8Array;
}

/** A custom line cap's shape: its fill and outline figures in the cap's own units (null when absent), and the scale the pen width multiplies them by. */
interface CapSpec {
  readonly fill: Figure[] | null;
  readonly line: Figure[] | null;
  readonly scale: number;
}

/** A region as a binary tree: an operator on two children, a rectangle, a path, the empty region, or the whole plane. */
type RegionNode =
  | { readonly op: "and" | "or" | "xor" | "exclude" | "complement"; readonly left: RegionNode; readonly right: RegionNode }
  | { readonly op: "rect"; readonly x: number; readonly y: number; readonly w: number; readonly h: number }
  | { readonly op: "path"; readonly figs: Figure[] }
  | { readonly op: "empty" }
  | { readonly op: "infinite" };

/** A gradient brush: a path gradient runs from its centre point out to the outline, a linear one across its rectangle. */
type Gradient = { readonly kind: "path"; readonly centre: Pt; readonly inner: PdfColor; readonly outer: PdfColor; readonly boundary: Figure[]; readonly wrap: number } | { readonly kind: "linear"; readonly from: Pt; readonly to: Pt; readonly a: PdfColor; readonly b: PdfColor };
type PathGradient = Extract<Gradient, { kind: "path" }>;
type LinearGradient = Extract<Gradient, { kind: "linear" }>;

/** A brush as a fill takes it: its colour (the mean of a gradient's colours) and the gradient itself, when it has one. */
interface FillSpec extends Brush {
  readonly grad?: Gradient;
}

type GdiObject = { readonly brush: FillSpec } | { readonly region: RegionNode } | { readonly pen: PenSpec } | { readonly path: Figure[] } | { readonly font: FontSpec } | { readonly format: FormatSpec } | { readonly image: ImageSpec } | { readonly other: true };

/** The mean colour of a list of colours (their channels averaged). */
const mixOf = (cs: readonly PdfColor[]): PdfColor => ({
  r: cs.reduce((s, c) => s + c.r, 0) / cs.length,
  g: cs.reduce((s, c) => s + c.g, 0) / cs.length,
  b: cs.reduce((s, c) => s + c.b, 0) / cs.length,
});

/** The colour a fraction t of the way from `a` (at 0) to `b` (at 1). */
const lerpColour = (a: PdfColor, b: PdfColor, t: number): PdfColor => ({ r: a.r + (b.r - a.r) * t, g: a.g + (b.g - a.g) * t, b: a.b + (b.b - a.b) * t });

/** The most tiles of a tiling path gradient drawn over one fill; past it, only the brush's own box is drawn. */
const MAX_GRADIENT_TILES = 64;

/** The region of the whole plane, as a box far larger than any page (in page points). */
const WHOLE_PLANE_PT = 1e7;

const argb = (v: number): PdfColor | null => {
  if (v >>> 24 === 0) return null;
  return { r: ((v >>> 16) & 0xff) / 255, g: ((v >>> 8) & 0xff) / 255, b: (v & 0xff) / 255 };
};

/** the matrix a then b: a point goes through a first (the order of EMF+'s transform records) */
function then(a: Xform, b: Xform): Xform {
  return [a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3], a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3], a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5]];
}

function apply(m: Xform, x: number, y: number): Pt {
  return { x: x * m[0] + y * m[2] + m[4], y: x * m[1] + y * m[3] + m[5] };
}

/** The millimetres one unit of an EMF+ unit type is, or null for world and display units (which are pixels here). */
function unitMm(unit: number): number | null {
  switch (unit) {
    case 2:
      return null;
    case 3:
      return 25.4 / 72;
    case 4:
      return 25.4;
    case 5:
      return 25.4 / 300;
    case UNIT_MILLIMETRE:
      return 1;
    default:
      return null;
  }
}

/**
 * The least and the greatest of a list (Math.min and Math.max of its items, Infinity or -Infinity for none): a loop, since a
 * spread of a whole path's points into Math.min throws once the list is past the engine's argument limit.
 */
const minOf = (vs: readonly number[]): number => {
  let m = Infinity;
  for (const v of vs) m = Math.min(m, v);
  return m;
};
const maxOf = (vs: readonly number[]): number => {
  let m = -Infinity;
  for (const v of vs) m = Math.max(m, v);
  return m;
};

/** A little-endian 32-bit word at `at` of `bytes`. */
function u32le(bytes: Uint8Array, at: number): number {
  return (bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16) | (bytes[at + 3] << 24)) >>> 0;
}

/** Plays the EMF+ records of a file that is EMF+ only, into a player, one comment record at a time. */
export class PlusPlayer {
  private world: Xform = IDENTITY;
  /** device pixels per unit of the page transform (1 for pixels, the world's own units) */
  private page = 1;
  private readonly objects = new Map<number, GdiObject>();
  private readonly saved = new Map<number, Saved>();
  private readonly containers = new Map<number, Saved>();
  /**
   * Set for an embedded dual metafile: its GDI records are drawn by the GDI player, and its EMF+ records play only the
   * state and the image draws, since a picture drawn in EMF+ alone has no GDI record to stand for it.
   */
  imagesOnly = false;
  /** a multipart object being gathered: its first record's flags and the chunks so far (a big image comes in several) */
  private pending: { flags: number; total: number; parts: Uint8Array[]; size: number } | null = null;

  constructor(
    private readonly p: Player,
    /** millimetres per device pixel of the file's reference device */
    private readonly mmPerPx: number,
    /** draws an embedded EMF (its bytes) into the parallelogram from the top left, top right and bottom left (device pixels) */
    private readonly embed: ((bytes: Uint8Array, tl: Pt, tr: Pt, bl: Pt) => void) | null = null,
  ) {}

  /** Plays the records of one EMF+ comment: bytes from `start` (after the 'EMF+' identifier) to `end`. */
  play(bytes: Uint8Array, start: number, end: number): void {
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let at = start;
    while (at + 12 <= end) {
      const type = v.getUint16(at, true);
      const flags = v.getUint16(at + 2, true);
      const size = v.getUint32(at + 4, true);
      const dataSize = v.getUint32(at + 8, true);
      if (size < 12 || at + size > end || dataSize > size - 12) break;
      const d = at + 12;
      this.record(bytes, v, type, flags, d, dataSize);
      at += size;
    }
  }

  /** The unit's device pixels: a unit of millimetres over the pixel's, or the pixel itself. */
  private unitPx(unit: number): number {
    const mm = unitMm(unit);
    return mm === null ? 1 : mm / this.mmPerPx;
  }

  /** The device pixels a world unit is: the world transform's scale times the page transform's. */
  private worldScale(): number {
    return Math.sqrt(Math.abs(this.world[0] * this.world[3] - this.world[1] * this.world[2])) * this.page;
  }

  /** A device point for an EMF+ point, through the world transform and the page transform. */
  private dev(x: number, y: number): Pt {
    const q = apply(this.world, x, y);
    return { x: q.x * this.page, y: q.y * this.page };
  }

  /** Page points (the player's) of a figure in EMF+ coordinates. */
  private figure(points: readonly Pt[], closed: boolean): PdfSubpath {
    return { points: points.map((q) => {
      const d = this.dev(q.x, q.y);
      return this.p.pt(d.x, d.y);
    }), closed };
  }

  /** Reads `n` EMF+ points from `o`: floats, or 16-bit integers when the record says so (flag 0x4000). */
  private points(v: DataView, o: number, n: number, compressed: boolean): Pt[] {
    return pointsAt(v, o, n, compressed);
  }

  /** Reads a rectangle of four floats (or four 16-bit integers): x, y, width, height. */
  private rect(v: DataView, o: number, compressed: boolean): { x: number; y: number; w: number; h: number } {
    if (compressed) return { x: v.getInt16(o, true), y: v.getInt16(o + 2, true), w: v.getInt16(o + 4, true), h: v.getInt16(o + 6, true) };
    return { x: v.getFloat32(o, true), y: v.getFloat32(o + 4, true), w: v.getFloat32(o + 8, true), h: v.getFloat32(o + 12, true) };
  }

  /** The brush a fill record names: a colour (flag 0x8000) or a brush object. */
  private brushOf(flags: number, v: DataView, o: number): FillSpec | null {
    if (flags & 0x8000) return { color: argb(v.getUint32(o, true)) };
    const obj = this.objects.get(v.getUint32(o, true) & 0xff);
    return obj && "brush" in obj ? obj.brush : null;
  }

  /** The pen a draw record names by its low flag byte, as a player pen (widths and dashes in device pixels). */
  private penOf(index: number): Pen | null {
    const obj = this.objects.get(index);
    if (!obj || !("pen" in obj)) return null;
    const spec = obj.pen;
    if (spec.colour === null) return null;
    // a width in world units follows the world transform's scale; other units are their own pixels
    const scale = spec.unit === UNIT_WORLD ? Math.sqrt(Math.abs(this.world[0] * this.world[3] - this.world[1] * this.world[2])) * this.page : this.unitPx(spec.unit);
    const width = spec.width * scale;
    return {
      color: spec.colour,
      width: width > 0 ? width : null,
      dashes: spec.dashes.map((d) => d * width),
      cap: spec.cap,
      join: spec.join,
    };
  }

  private fill(figs: Figure[], brush: FillSpec | null): void {
    if (!brush || figs.length === 0) return;
    if (brush.grad?.kind === "path") {
      this.fillPathGradient(figs, brush.grad);
      return;
    }
    if (brush.grad?.kind === "linear") {
      this.fillLinearGradient(figs, brush.grad);
      return;
    }
    if (brush.color === null) return;
    this.p.drawWith(
      figs.map((f) => this.figure(f.points, true)),
      brush,
      null,
    );
  }

  /**
   * A path gradient, drawn in the GDI gradient's form: the brush's boundary again and again, each copy shrunk toward the
   * centre point, from the boundary inward, in the colour its distance from the centre gives, all cut to the figures filled
   * (the boundary, not the figure, shapes the gradient; a brush with no boundary read uses the figures). Outside its
   * boundary the brush paints nothing, unless its wrap mode tiles it (0 tile, 1 flip x, 2 flip y, 3 flip both; 4 clamp):
   * then the boundary's box repeats over the figures, mirrored in alternate columns or rows as the mode says. Blend factors
   * are not read, so the colour runs straight from the centre colour to the surround's mean.
   */
  private fillPathGradient(figs: Figure[], g: PathGradient): void {
    const layers = 12;
    const outline = g.boundary.length ? g.boundary : figs;
    const base = this.p.getClip();
    if (g.boundary.length) this.p.clipWith(pathRegion(figs.map((f) => this.figure(f.points, true).points)), RGN_AND);
    // the tiles of the boundary's box that the figures' box meets (one, the box itself, when the brush does not tile)
    const box = (fs: Figure[]): { x0: number; y0: number; x1: number; y1: number } => {
      const xs = fs.flatMap((f) => f.points.map((q) => q.x));
      const ys = fs.flatMap((f) => f.points.map((q) => q.y));
      return { x0: minOf(xs), y0: minOf(ys), x1: maxOf(xs), y1: maxOf(ys) };
    };
    const tile = box(outline);
    const w = tile.x1 - tile.x0;
    const h = tile.y1 - tile.y0;
    const tiles: { i: number; j: number }[] = [];
    if (g.boundary.length && g.wrap <= 3 && w > 0 && h > 0) {
      const f = box(figs);
      const i0 = Math.floor((f.x0 - tile.x0) / w);
      const i1 = Math.floor((f.x1 - tile.x0) / w);
      const j0 = Math.floor((f.y0 - tile.y0) / h);
      const j1 = Math.floor((f.y1 - tile.y0) / h);
      if ((i1 - i0 + 1) * (j1 - j0 + 1) <= MAX_GRADIENT_TILES) for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) tiles.push({ i, j });
    }
    if (tiles.length === 0) tiles.push({ i: 0, j: 0 });
    const flipX = g.wrap === 1 || g.wrap === 3;
    const flipY = g.wrap === 2 || g.wrap === 3;
    for (const { i, j } of tiles) {
      const at = (q: Pt): Pt => ({
        x: (flipX && i % 2 !== 0 ? tile.x0 + tile.x1 - q.x : q.x) + i * w,
        y: (flipY && j % 2 !== 0 ? tile.y0 + tile.y1 - q.y : q.y) + j * h,
      });
      const c = at(g.centre);
      for (let k = 0; k < layers; k++) {
        const t = 1 - k / layers;
        const shrunk = outline.map((f) => this.figure(f.points.map((q0) => {
          const q = at(q0);
          return { x: c.x + (q.x - c.x) * t, y: c.y + (q.y - c.y) * t };
        }), true));
        this.p.drawWith(shrunk, { color: lerpColour(g.inner, g.outer, t) }, null);
      }
    }
    this.p.setClip(base);
    this.p.note(tiles.length > 1 ? "A path gradient brush is drawn in nested layers from its surround colour toward its centre colour, tiled as its wrap mode says." : "A path gradient brush is drawn in nested layers from its surround colour toward its centre colour.");
  }

  /**
   * A linear gradient, drawn in bands across its rectangle as the GDI GradientFill is: each band is cut to the figures
   * and to the clip, and takes the colour its place between the two ends gives. The direction is across the rectangle
   * (its angle is not read).
   */
  private fillLinearGradient(figs: Figure[], g: LinearGradient): void {
    const xs = figs.flatMap((f) => f.points.map((q) => q.x));
    const ys = figs.flatMap((f) => f.points.map((q) => q.y));
    if (xs.length === 0) return;
    const shape = pathRegion(figs.map((f) => this.figure(f.points, true).points));
    const x0 = minOf(xs);
    const x1 = maxOf(xs);
    const y0 = minOf(ys);
    const y1 = maxOf(ys);
    const span = g.to.x - g.from.x;
    const bands = span === 0 ? 1 : 32;
    const base = this.p.getClip();
    for (let k = 0; k < bands; k++) {
      const xa = x0 + ((x1 - x0) * k) / bands;
      const xb = x0 + ((x1 - x0) * (k + 1)) / bands;
      const t = span === 0 ? 0.5 : Math.min(1, Math.max(0, ((xa + xb) / 2 - g.from.x) / span));
      const corners = [{ x: xa, y: y0 }, { x: xb, y: y0 }, { x: xb, y: y1 }, { x: xa, y: y1 }].map((q) => {
        const d = this.dev(q.x, q.y);
        return this.p.pt(d.x, d.y);
      });
      this.p.setClip(base);
      this.p.clipWith(shape, RGN_AND);
      this.p.clipWith(pathRegion([corners]), RGN_AND);
      this.p.drawWith([{ points: corners, closed: true }], { color: lerpColour(g.a, g.b, t) }, null);
    }
    this.p.setClip(base);
    this.p.note("A linear gradient brush is drawn in bands across its rectangle, in its two colours.");
  }

  /** Draws figures with a pen (by its object index), then its custom line caps at each open end. */
  private stroke(figs: Figure[], index: number): void {
    this.draw(figs, this.penOf(index));
    const obj = this.objects.get(index);
    if (!obj || !("pen" in obj)) return;
    const spec = obj.pen;
    const colour = spec.colour;
    const pen = this.penOf(index);
    if (!colour || !pen || (!spec.startCap && !spec.endCap)) return;
    for (const f of figs) {
      const n = f.points.length;
      if (f.closed || n < 2) continue;
      const fills: Pt[][] = [];
      const lines: { points: Pt[]; closed: boolean }[] = [];
      if (spec.startCap) capAt(spec.startCap, spec.width, f.points[0], f.points[1], fills, lines);
      if (spec.endCap) capAt(spec.endCap, spec.width, f.points[n - 1], f.points[n - 2], fills, lines);
      if (fills.length) this.p.drawWith(fills.map((pts) => this.figure(pts, true)), { color: colour }, null);
      if (lines.length) this.p.drawWith(lines.map((l) => this.figure(l.points, l.closed)), null, pen);
    }
  }

  private draw(figs: Figure[], pen: Pen | null): void {
    if (!pen || figs.length === 0) return;
    this.p.drawWith(
      figs.map((f) => this.figure(f.points, f.closed)),
      null,
      pen,
    );
  }

  private record(bytes: Uint8Array, v: DataView, type: number, flags: number, d: number, dataSize: number): void {
    const f32 = (o: number): number => v.getFloat32(o, true);
    const u32 = (o: number): number => v.getUint32(o, true);
    const compressed = (flags & 0x4000) !== 0;
    if (this.imagesOnly && !IMAGES_ONLY.has(type)) return;
    switch (type) {
      case REC.OBJECT:
        this.objectRecord(bytes, flags, d, dataSize);
        return;
      case REC.SAVE:
        this.saved.set(u32(d), this.snapshot());
        return;
      case REC.RESTORE: {
        const s = this.saved.get(u32(d));
        if (s) {
          this.restore(s);
          this.saved.delete(u32(d));
        }
        return;
      }
      case REC.BEGINCONTAINER: {
        // destination rectangle, source rectangle and a stack index: the container maps the source onto the destination
        const dst = this.rect(v, d, false);
        const src = this.rect(v, d + 16, false);
        this.containers.set(u32(d + 32), this.snapshot());
        if (src.w && src.h) this.world = then(this.world, [dst.w / src.w, 0, 0, dst.h / src.h, dst.x - src.x * (dst.w / src.w), dst.y - src.y * (dst.h / src.h)]);
        return;
      }
      case REC.BEGINCONTAINERNOPARAMS:
        this.containers.set(u32(d), this.snapshot());
        return;
      case REC.ENDCONTAINER: {
        const c = this.containers.get(u32(d));
        if (c) {
          this.restore(c);
          this.containers.delete(u32(d));
        }
        return;
      }
      case REC.RESETCLIP:
        this.p.setClip(null);
        return;
      case REC.SETCLIPRECT: {
        // a combine mode in the flags (0 replace, 1 intersect, 2 union, 3 xor, 4 exclude), then the rectangle
        const corners = [{ x: f32(d), y: f32(d + 4) }, { x: f32(d) + f32(d + 8), y: f32(d + 4) }, { x: f32(d) + f32(d + 8), y: f32(d + 4) + f32(d + 12) }, { x: f32(d), y: f32(d + 4) + f32(d + 12) }];
        this.clipTo([corners.map((q) => this.dev(q.x, q.y))], (flags >> 8) & 0xf);
        return;
      }
      case REC.SETCLIPPATH: {
        const path = this.objects.get(flags & 0xff);
        if (path && "path" in path) this.clipTo(path.path.map((f) => f.points.map((q) => this.dev(q.x, q.y))), (flags >> 8) & 0xf);
        else this.p.skip("clips");
        return;
      }
      case REC.OFFSETCLIP: {
        // the offset is in world units: its device move is the world and page transforms' linear part on it
        const dx = f32(d);
        const dy = f32(d + 4);
        this.p.offsetClip(this.page * (this.world[0] * dx + this.world[2] * dy), this.page * (this.world[1] * dx + this.world[3] * dy));
        return;
      }
      case REC.SETWORLDTRANSFORM:
        this.world = [f32(d), f32(d + 4), f32(d + 8), f32(d + 12), f32(d + 16), f32(d + 20)];
        return;
      case REC.RESETWORLDTRANSFORM:
        this.world = IDENTITY;
        return;
      case REC.MULTIPLYWORLDTRANSFORM:
        this.multiply([f32(d), f32(d + 4), f32(d + 8), f32(d + 12), f32(d + 16), f32(d + 20)], flags);
        return;
      case REC.TRANSLATEWORLDTRANSFORM:
        this.multiply([1, 0, 0, 1, f32(d), f32(d + 4)], flags);
        return;
      case REC.SCALEWORLDTRANSFORM:
        this.multiply([f32(d), 0, 0, f32(d + 4), 0, 0], flags);
        return;
      case REC.ROTATEWORLDTRANSFORM: {
        const a = (f32(d) * Math.PI) / 180;
        this.multiply([Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), 0, 0], flags);
        return;
      }
      case REC.SETPAGETRANSFORM:
        this.page = f32(d) * this.unitPx(flags & 0xff);
        return;
      case REC.FILLRECTS:
      case REC.DRAWRECTS: {
        // a fill has its brush first; then a count and the rectangles (their pen is the draw's)
        const fill = type === REC.FILLRECTS;
        const brush = fill ? this.brushOf(flags, v, d) : null;
        const o = d + (fill ? 8 : 4);
        const n = Math.max(0, Math.min(u32(d + (fill ? 4 : 0)), Math.floor((dataSize - (o - d)) / (compressed ? 8 : 16))));
        for (let k = 0; k < n; k++) {
          const r = this.rect(v, o + k * (compressed ? 8 : 16), compressed);
          const figs: Figure[] = [{ points: [{ x: r.x, y: r.y }, { x: r.x + r.w, y: r.y }, { x: r.x + r.w, y: r.y + r.h }, { x: r.x, y: r.y + r.h }], closed: true }];
          if (fill) this.fill(figs, brush);
          else this.draw(figs, this.penOf(flags & 0xff));
        }
        return;
      }
      case REC.FILLPOLYGON: {
        const brush = this.brushOf(flags, v, d);
        const n = u32(d + 4);
        this.fill([{ points: this.points(v, d + 8, n, compressed), closed: true }], brush);
        return;
      }
      case REC.DRAWLINES: {
        const n = u32(d);
        this.stroke([{ points: this.points(v, d + 4, n, compressed), closed: (flags & 0x2000) !== 0 }], flags & 0xff);
        return;
      }
      case REC.FILLELLIPSE:
      case REC.DRAWELLIPSE: {
        const fill = type === REC.FILLELLIPSE;
        const brush = fill ? this.brushOf(flags, v, d) : null;
        const r = this.rect(v, d + (fill ? 4 : 0), compressed);
        const figs: Figure[] = [{ points: ellipse(r.x + r.w / 2, r.y + r.h / 2, r.w / 2, r.h / 2), closed: true }];
        if (fill) this.fill(figs, brush);
        else this.draw(figs, this.penOf(flags & 0xff));
        return;
      }
      case REC.FILLPATH: {
        const brush = this.brushOf(flags, v, d);
        const path = this.objects.get(flags & 0xff);
        if (path && "path" in path) this.fill(path.path, brush);
        return;
      }
      case REC.DRAWPATH: {
        const path = this.objects.get(flags & 0xff);
        if (path && "path" in path) this.stroke(path.path, u32(d));
        return;
      }
      case REC.DRAWBEZIERS: {
        // a count, then a start and groups of three (two controls and an end)
        const n = u32(d);
        const pts = this.points(v, d + 4, n, compressed);
        const curve: Pt[] = pts.slice(0, 1);
        for (let k = 1; k + 2 < pts.length; k += 3) {
          const p0 = curve[curve.length - 1];
          for (let s = 1; s <= 12; s++) {
            const t = s / 12;
            const u = 1 - t;
            curve.push({
              x: u * u * u * p0.x + 3 * u * u * t * pts[k].x + 3 * u * t * t * pts[k + 1].x + t * t * t * pts[k + 2].x,
              y: u * u * u * p0.y + 3 * u * u * t * pts[k].y + 3 * u * t * t * pts[k + 1].y + t * t * t * pts[k + 2].y,
            });
          }
        }
        this.stroke([{ points: curve, closed: false }], flags & 0xff);
        return;
      }
      case REC.DRAWSTRING: {
        // a brush (an ARGB colour when flag 0x8000 is set, else a brush object), a string format object, the
        // string's length, the layout rectangle (four floats), then the UTF-16 characters; the font is the flags' low byte
        const font = this.objects.get(flags & 0xff);
        if (!font || !("font" in font) || dataSize < 28) {
          this.p.skip("EMF+ text");
          return;
        }
        let colour: PdfColor | null;
        if (flags & 0x8000) colour = argb(u32(d));
        else {
          const brush = this.objects.get(u32(d));
          if (!brush || !("brush" in brush)) {
            this.p.skip("EMF+ text");
            return;
          }
          colour = brush.brush.color;
        }
        // a string format sets the alignment; without one the text is near (left and top)
        const format = this.objects.get(u32(d + 4));
        const fmt = format && "format" in format ? format.format : { h: 0, v: 0 };
        const n = Math.min(u32(d + 8), Math.floor((dataSize - 28) / 2));
        const layout = this.rect(v, d + 12, false);
        let text = "";
        for (let k = 0; k < n; k++) text += String.fromCharCode(v.getUint16(d + 28 + k * 2, true));
        if (colour === null || !text) return;
        // the em in device pixels. A font's size in world or pixel units follows the world and page transforms: the GDI
        // fallback of lo-TestDrawString has a 120 pixel font under a 0.1333 page scale drawn at 16 pixels
        const spec = font.font;
        const s = this.worldScale();
        const em = unitMm(spec.unit) === null ? spec.emSize * s : spec.emSize * this.unitPx(spec.unit);
        // the line's height in world units, to centre or end the block in the layout rectangle
        const lineWorld = ((ASCENT + DESCENT) * em) / (s || 1);
        // the anchor is a point on the layout's top edge (or its bottom, for a far vertical alignment), placed by the
        // text's own alignment: TA_LEFT, CENTER or RIGHT along the text, and TA_TOP, BASELINE or BOTTOM across it
        const x = fmt.h === 1 ? layout.x + layout.w / 2 : fmt.h === 2 ? layout.x + layout.w : layout.x;
        let y = layout.y;
        let vAlign = 0;
        if (fmt.v === 1) y = layout.y + (layout.h - lineWorld) / 2;
        else if (fmt.v === 2) {
          y = layout.y + layout.h;
          vAlign = 8;
        }
        const hAlign = fmt.h === 1 ? 6 : fmt.h === 2 ? 2 : 0;
        // the baseline's angle from the world transform, as the text's escapement (tenths of a degree, anticlockwise)
        const escapement = -Math.round((Math.atan2(this.world[1], this.world[0]) * 1800) / Math.PI);
        const ref = this.dev(x, y);
        this.p.textWith(ref, text, colour, { height: -em, escapement, face: spec.face, bold: spec.bold, italic: spec.italic }, hAlign | vAlign);
        return;
      }
      case REC.COMMENT:
      case REC.EOF:
      case 0x4004:
        return;
      case REC.DRAWIMAGEPOINTS: {
        // an image attributes id, the source unit, the source rectangle (floats), a count and the destination's points:
        // top left, top right and bottom left of a box, or a parallelogram that is turned
        const image = this.objects.get(flags & 0xff);
        if (!image || !("image" in image) || dataSize < 28) {
          this.p.skip("EMF+ images");
          return;
        }
        const src = this.rect(v, d + 8, false);
        const pts = this.points(v, d + 28, Math.min(u32(d + 24), 3), compressed);
        if (pts.length < 3) {
          this.p.skip("EMF+ images");
          return;
        }
        if (image.image.kind === "metafile") {
          // a metafile is drawn into the parallelogram its three corners give, whatever its shape
          const corners = pts.map((q) => this.dev(q.x, q.y));
          if (!this.embed || image.image.metafileType < 3 || image.image.metafileType > 5) this.p.skip("embedded metafiles");
          else this.embed(image.image.bytes, corners[0], corners[1], corners[2]);
          return;
        }
        // a box has its top right point level with the top left, and its bottom left point under the top left
        if (Math.abs(pts[0].y - pts[1].y) > 1e-6 || Math.abs(pts[0].x - pts[2].x) > 1e-6) {
          // a turned or slanted parallelogram: the picture's pixels are redrawn at its angle, as a turned PLGBLT's are
          this.drawTurnedImage(image.image, src, [this.dev(pts[0].x, pts[0].y), this.dev(pts[1].x, pts[1].y), this.dev(pts[2].x, pts[2].y)]);
          return;
        }
        this.drawImage(image.image, src, this.dev(pts[0].x, pts[0].y), this.dev(pts[1].x, pts[2].y));
        return;
      }
      case REC.SETCLIPREGION: {
        // a region object (the flags' low byte is its id, bits 8 to 11 its combine mode), built in the current transforms
        const region = this.objects.get(flags & 0xff);
        if (region && "region" in region) this.applyClip(this.regionOf(region.region), (flags >> 8) & 0xf);
        else this.p.skip("clips");
        return;
      }
      case REC.DRAWIMAGE:
        // a DrawImage record is not read here (no sample in the public set has one), so it is counted
        this.p.skip("EMF+ images");
        return;
      case REC.DRAWCURVE: {
        // a tension (float), the offset of the first point, the number of segments drawn and the count, then the points
        const tension = v.getFloat32(d, true);
        const from = v.getInt32(d + 4, true);
        const segments = v.getInt32(d + 8, true);
        const pts = this.points(v, d + 16, u32(d + 12), compressed);
        if (pts.length < 2) return;
        const from0 = Math.min(Math.max(from, 0), pts.length - 1);
        this.stroke([{ points: cardinal(pts, tension, false, from0, Math.max(0, Math.min(segments, pts.length - 1 - from0))), closed: false }], flags & 0xff);
        return;
      }
      case REC.DRAWCLOSEDCURVE: {
        // a tension (float), the count, then the points; the curve closes through them all
        const tension = v.getFloat32(d, true);
        const pts = this.points(v, d + 8, u32(d + 4), compressed);
        if (pts.length < 2) return;
        this.draw([{ points: cardinal(pts, tension, true, 0, pts.length), closed: true }], this.penOf(flags & 0xff));
        return;
      }
      case REC.FILLCLOSEDCURVE: {
        // a brush (a colour when flag 0x8000 is set), a tension (float), the count, then the points
        const brush = this.brushOf(flags, v, d);
        const tension = v.getFloat32(d + 4, true);
        const pts = this.points(v, d + 12, u32(d + 8), compressed);
        if (pts.length < 2) return;
        this.fill([{ points: cardinal(pts, tension, true, 0, pts.length), closed: true }], brush);
        return;
      }
      default:
        // rendering modes and the rest of the state records are not applied here
        return;
    }
  }

  /**
   * An image drawn into a turned or slanted parallelogram, its corners (device pixels) top left, top right and bottom left.
   * Its pixels are a PNG or JPEG decoded, or a raw bitmap read as drawImage reads it; the source rectangle must hold the
   * whole image, as for a box. A metafile is not drawn here.
   */
  private drawTurnedImage(image: ImageSpec, src: { x: number; y: number; w: number; h: number }, corners: Pt[]): void {
    if (image.kind === "metafile") {
      this.p.skip("embedded metafiles");
      return;
    }
    if (!(src.w > 0 && src.h > 0)) {
      this.p.skip("EMF+ images");
      return;
    }
    if (src.x > 0 || src.y > 0 || src.x + src.w < image.width || src.y + src.h < image.height) {
      this.p.skip("pictures cut by a source rectangle");
      return;
    }
    let px: Rgb;
    let alpha: Uint8Array | undefined;
    if (image.kind === "encoded") {
      const decoded = decodePicture(image.bytes);
      if (typeof decoded === "string") {
        this.p.skip("EMF+ images");
        return;
      }
      const n = decoded.width * decoded.height;
      const rgb = new Uint8Array(n * 3);
      const a = new Uint8Array(n);
      let opaque = true;
      for (let i = 0; i < n; i++) {
        rgb[3 * i] = decoded.rgba[4 * i];
        rgb[3 * i + 1] = decoded.rgba[4 * i + 1];
        rgb[3 * i + 2] = decoded.rgba[4 * i + 2];
        a[i] = decoded.rgba[4 * i + 3];
        if (a[i] !== 255) opaque = false;
      }
      px = { width: decoded.width, height: decoded.height, rgb };
      alpha = opaque ? undefined : a;
    } else {
      const raw = rawRgb(image.bytes, image.width, image.height, image.stride, image.format);
      if (typeof raw === "string") {
        this.p.skip(raw);
        return;
      }
      px = raw;
    }
    this.p.placeTurned(corners[0], corners[1], corners[2], px, alpha);
  }

  /**
   * An image drawn into the device box from `tl` (the source rectangle's top left) to `br`. The source rectangle is in the
   * image's pixels and must hold the whole image: a picture the source cuts is counted and left out. A metafile image is
   * counted, since its records are not played inside another picture here.
   */
  private drawImage(image: ImageSpec, src: { x: number; y: number; w: number; h: number }, tl: Pt, br: Pt): void {
    if (image.kind === "metafile" || !(src.w > 0 && src.h > 0)) {
      this.p.skip(image.kind === "metafile" ? "embedded metafiles" : "EMF+ images");
      return;
    }
    if (src.x > 0 || src.y > 0 || src.x + src.w < image.width || src.y + src.h < image.height) {
      this.p.skip("pictures cut by a source rectangle");
      return;
    }
    // the source rectangle maps onto the box; the image sits in the part of it that its own pixels cover
    const sx = (br.x - tl.x) / src.w;
    const sy = (br.y - tl.y) / src.h;
    const l = tl.x - src.x * sx;
    const t = tl.y - src.y * sy;
    const r = l + image.width * sx;
    const b = t + image.height * sy;
    if (image.kind === "encoded" && image.mime) {
      this.p.placeEncoded(l, t, r, b, image.mime, image.bytes, image.width, image.height);
      return;
    }
    const px = rawRgb(image.bytes, image.width, image.height, image.stride, image.format);
    if (typeof px === "string") {
      this.p.skip(px);
      return;
    }
    this.p.placePicture({ x: l, y: t, w: r - l, h: b - t }, px);
  }

  /** The state a Save or a container keeps. */
  private snapshot(): Saved {
    return { world: this.world, page: this.page, clip: this.p.getClip() };
  }

  /** Puts back a state kept by a Save or a container: the transforms and the clip. */
  private restore(s: Saved): void {
    this.world = s.world;
    this.page = s.page;
    this.p.setClip(s.clip);
  }

  /**
   * Combines the clip with figures in device pixels, by an EMF+ combine mode (replace 0, intersect 1, union 2, xor 3,
   * exclude 4, complement 5: the shape with the clip taken away from it, which is nothing where there was no clip).
   */
  private clipTo(figures: Pt[][], mode: number): void {
    this.applyClip(pathRegion(figures.map((f) => f.map((q) => this.p.pt(q.x, q.y)))), mode);
  }

  /**
   * Combines the clip with a shape in page points, by an EMF+ combine mode (replace 0, intersect 1, union 2, xor 3,
   * exclude 4, complement 5: the shape with the clip taken away from it, which is nothing where there was no clip).
   */
  private applyClip(shape: Region, mode: number): void {
    if (mode === 0) {
      this.p.setClip(shape);
      return;
    }
    if (mode === 5) {
      const old = this.p.getClip();
      this.p.setClip(shape);
      if (old) this.p.clipWith(old, RGN_DIFF);
      else this.p.setClip([]);
      return;
    }
    const op = [0, RGN_AND, RGN_OR, RGN_XOR, RGN_DIFF][mode];
    if (op === undefined) {
      this.p.skip("clips");
      return;
    }
    this.p.clipWith(shape, op);
  }

  /** The shape a region tree gives, in page points: its rectangles and paths mapped through the transforms, combined by each operator. */
  private regionOf(n: RegionNode): Region {
    const pagePts = (pts: readonly Pt[]): Pt[] =>
      pts.map((q) => {
        const d = this.dev(q.x, q.y);
        return this.p.pt(d.x, d.y);
      });
    switch (n.op) {
      case "rect":
        return pathRegion([pagePts([{ x: n.x, y: n.y }, { x: n.x + n.w, y: n.y }, { x: n.x + n.w, y: n.y + n.h }, { x: n.x, y: n.y + n.h }])]);
      case "path":
        return pathRegion(n.figs.map((f) => pagePts(f.points)));
      case "empty":
        return [];
      case "infinite": {
        const b = WHOLE_PLANE_PT;
        return pathRegion([[{ x: -b, y: -b }, { x: b, y: -b }, { x: b, y: b }, { x: -b, y: b }]]);
      }
      default: {
        const a = this.regionOf(n.left);
        const b = this.regionOf(n.right);
        if (n.op === "complement") return combine(b, "diff", a) ?? [];
        const op = n.op === "and" ? "and" : n.op === "or" ? "or" : n.op === "xor" ? "xor" : "diff";
        return combine(a, op, b) ?? [];
      }
    }
  }

  /** A transform record: prepend (the default) puts the matrix after the world, append (flag 0x2000) before it. */
  private multiply(m: Xform, flags: number): void {
    this.world = flags & 0x2000 ? then(m, this.world) : then(this.world, m);
  }

  /**
   * An object record, or one chunk of a multipart object. A record with the continuation flag (0x8000) begins with the
   * object's TotalObjectSize ([MS-EMFPLUS] 2.3.5.1: the field is there whenever the flag is set), which is not object
   * data. The spec says the flag is never set in an object's last record, but lo-TestEmfPlusDrawImagePointsWithMetafile's
   * 250,388-byte image comes in four chunks, all four flagged and each starting with 250388; as the spec also says, the
   * object ends once TotalObjectSize bytes are read. The chunks are gathered until they hold the total, or until a record
   * without the flag, and the whole object is then read.
   */
  private objectRecord(bytes: Uint8Array, flags: number, d: number, dataSize: number): void {
    const MAX_OBJECT = 64 * 1024 * 1024;
    if (!this.pending) {
      if (!(flags & 0x8000)) {
        this.object(bytes, flags, d, dataSize);
        return;
      }
      if (dataSize < 4) return;
      this.pending = { flags, total: u32le(bytes, d), parts: [], size: 0 };
      this.addChunk(bytes.subarray(d + 4, d + dataSize));
    } else {
      this.addChunk(bytes.subarray(flags & 0x8000 && dataSize >= 4 ? d + 4 : d, d + dataSize));
    }
    const pending = this.pending;
    if (!pending) return;
    if (pending.size > MAX_OBJECT) {
      this.p.skip("EMF+ multipart objects");
      this.pending = null;
      return;
    }
    // the object is whole once its chunks hold TotalObjectSize bytes; the last chunk can still carry the continuation
    // bit (lo-TestEmfPlusDrawImagePointsWithMetafile's chunks all do), so the size, not the bit, ends it. A record without
    // the bit ends it too, however short.
    if (pending.size < pending.total && (flags & 0x8000) !== 0) return;
    const whole = new Uint8Array(pending.size);
    let at = 0;
    for (const part of pending.parts) {
      whole.set(part, at);
      at += part.length;
    }
    this.pending = null;
    this.object(whole, pending.flags, 0, whole.length);
  }

  /** Adds one chunk's object data to the object being gathered. */
  private addChunk(chunk: Uint8Array): void {
    if (!this.pending) return;
    this.pending.parts.push(chunk);
    this.pending.size += chunk.length;
  }

  /** An object record: a brush, a pen, a path or a font is kept under its id (the low byte of the flags). */
  private object(bytes: Uint8Array, flags: number, d: number, dataSize: number): void {
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const id = flags & 0xff;
    const kind = (flags >> 8) & 0x7f;
    const end = d + dataSize;
    const u32 = (o: number): number => v.getUint32(o, true);
    switch (kind) {
      case OBJ_BRUSH: {
        // version, type: solid (0) takes a colour; a linear gradient (4) is drawn as the mean of its two colours, which sit
        // after its flags, wrap mode and rectangle; other brush types are not drawn
        const type = u32(d + 4);
        if (type === 0) {
          this.objects.set(id, { brush: { color: argb(u32(d + 8)) } });
          return;
        }
        if (type === 4 && dataSize >= 40) {
          // the rectangle (floats at 16) runs the gradient from its left edge to its right; the two colours at 32 and 36
          const a = argb(u32(d + 32));
          const b = argb(u32(d + 36));
          const mean = a && b ? mixOf([a, b]) : (a ?? b);
          const x = v.getFloat32(d + 16, true);
          const y = v.getFloat32(d + 20, true);
          const grad: Gradient | undefined = a && b ? { kind: "linear", from: { x, y }, to: { x: x + v.getFloat32(d + 24, true), y }, a, b } : undefined;
          this.objects.set(id, { brush: { color: mean, grad } });
          return;
        }
        if (type === 3 && dataSize >= 32) {
          // a path gradient: the centre colour at 16, the centre point at 20, the count of surround colours at 28 and the colours from 32
          const centre = argb(u32(d + 16));
          const count = Math.min(u32(d + 28), Math.floor((dataSize - 32) / 4));
          const surround = Array.from({ length: count }, (_, k) => argb(u32(d + 32 + k * 4))).filter((c): c is PdfColor => c !== null);
          const outer = surround.length ? mixOf(surround) : null;
          const mean = centre && outer ? mixOf([centre, outer]) : (centre ?? outer);
          // then the boundary the gradient runs out to: a path (its size, then an EMF+ path) when the brush's flags say so (0x1),
          // else a count of points and the points
          const bflags = u32(d + 8);
          const after = d + 32 + u32(d + 28) * 4;
          let boundary: Figure[] = [];
          if (after + 4 <= end) {
            if (bflags & 0x1) boundary = pathFigures(bytes, v, after + 4, Math.min(end, after + 4 + u32(after)));
            else {
              const pts = pointsAt(v, after + 4, Math.min(u32(after), Math.floor((end - after - 4) / 8)), false);
              if (pts.length >= 3) boundary = [{ points: pts, closed: true }];
            }
          }
          const grad: Gradient | undefined = centre && outer ? { kind: "path", centre: { x: v.getFloat32(d + 20, true), y: v.getFloat32(d + 24, true) }, inner: centre, outer, boundary, wrap: u32(d + 12) } : undefined;
          this.objects.set(id, { brush: { color: mean, grad } });
          return;
        }
        this.p.skip("hatched or patterned fills");
        this.objects.set(id, { other: true });
        return;
      }
      case OBJ_PEN: {
        // version, pen type, data flags, unit, width (float), then the flagged fields, then the brush that colours the pen
        const dflags = u32(d + 8);
        const unit = u32(d + 12);
        const width = v.getFloat32(d + 16, true);
        let o = d + 20;
        if (dflags & 0x1) o += 24;
        // the start cap (flag 0x2) names the line's ends; the end cap (0x4) is read and not used
        let cap = 0;
        if (dflags & 0x2) {
          cap = u32(o);
          o += 4;
        }
        if (dflags & 0x4) o += 4;
        let join = 0;
        if (dflags & 0x8) {
          join = u32(o);
          o += 4;
        }
        if (dflags & 0x10) o += 4;
        let style = 0;
        if (dflags & 0x20) {
          style = u32(o);
          o += 4;
        }
        if (dflags & 0x40) o += 4;
        if (dflags & 0x80) o += 4;
        let dashes: number[] = [];
        if (dflags & 0x100) {
          const n = u32(o);
          o += 4;
          dashes = Array.from({ length: Math.max(0, Math.min(n, Math.floor((end - o) / 4))) }, (_, k) => v.getFloat32(o + k * 4, true));
          o += dashes.length * 4;
        } else if (style !== 0) {
          // the predefined line styles: dash, dot, dash-dot and dash-dot-dot in pen widths
          dashes = [[3, 1], [1, 1], [3, 1, 1, 1], [3, 1, 1, 1, 1, 1]][style - 1] ?? [];
        }
        if (dflags & 0x200) o += 4;
        // a compound line (0x400) is read past and not drawn
        if (dflags & 0x400) o += 4 + u32(o) * 4;
        // custom line caps: a size, then the cap object of that size, at the start (0x800) and then the end (0x1000)
        let startCap: CapSpec | null = null;
        let endCap: CapSpec | null = null;
        if (dflags & 0x800) {
          const size = u32(o);
          startCap = parseCap(bytes, v, o + 4, Math.min(end, o + 4 + size));
          o += 4 + size;
        }
        if (dflags & 0x1000) {
          const size = u32(o);
          endCap = parseCap(bytes, v, o + 4, Math.min(end, o + 4 + size));
          o += 4 + size;
        }
        const capMap = [0, 2, 1, 2][cap] ?? 0;
        const joinMap = [0, 2, 1, 0][join] ?? 0;
        // the colour: the brush after the pen's data, read like an object's brush
        const colour = o + 8 <= end && u32(o + 4) === 0 ? argb(u32(o + 8)) : null;
        this.objects.set(id, { pen: { colour, width, unit, dashes, cap: capMap, join: joinMap, startCap, endCap } });
        return;
      }
      case OBJ_PATH: {
        // version, point count, point flags (0x4000 integers, 0x800 relative), the points, then one type per point
        this.objects.set(id, { path: pathFigures(bytes, v, d, end) });
        return;
      }
      case OBJ_FONT: {
        // version, em size (float), size unit, style flags (bold 1, italic 2), reserved, name length, then the name in UTF-16
        const emSize = v.getFloat32(d + 4, true);
        const style = u32(d + 12);
        let face = "";
        const len = Math.max(0, Math.min(u32(d + 20), Math.floor((end - d - 24) / 2)));
        for (let k = 0; k < len; k++) {
          const c = v.getUint16(d + 24 + k * 2, true);
          if (c === 0) break;
          face += String.fromCharCode(c);
        }
        this.objects.set(id, { font: { emSize: emSize || 12, unit: u32(d + 8), face, bold: (style & 1) !== 0, italic: (style & 2) !== 0 } });
        return;
      }
      case OBJ_STRINGFORMAT: {
        // version, format flags, language, then the horizontal and the vertical alignment (0 near, 1 centre, 2 far)
        if (dataSize < 20) return;
        this.objects.set(id, { format: { h: u32(d + 12), v: u32(d + 16) } });
        return;
      }
      case OBJ_IMAGE: {
        // version, type: a bitmap (1) with its size, stride, pixel format and data type (0 raw pixels, 1 encoded), or a metafile (2)
        const type = u32(d + 4);
        if (type === 1 && dataSize >= 28) {
          const width = u32(d + 8);
          const height = u32(d + 12);
          const stride = u32(d + 16);
          const format = u32(d + 20);
          const data = bytes.slice(d + 28, end);
          if (u32(d + 24) === 1) {
            const enc = encodedImage(data);
            this.objects.set(id, enc ? { image: { kind: "encoded", width: enc.width, height: enc.height, stride: 0, format: 0, metafileType: 0, mime: enc.mime, bytes: data } } : { other: true });
          } else this.objects.set(id, { image: { kind: "raw", width, height, stride, format, metafileType: 0, mime: null, bytes: data } });
          return;
        }
        if (type === 2 && dataSize >= 16) {
          // a metafile: its MetafileType and size, then the file's bytes
          const metafileType = u32(d + 8);
          const size = u32(d + 12);
          const data = bytes.slice(d + 16, Math.min(end, d + 16 + size));
          this.objects.set(id, { image: { kind: "metafile", width: 0, height: 0, stride: 0, format: 0, metafileType, mime: null, bytes: data } });
          return;
        }
        this.objects.set(id, { other: true });
        return;
      }
      case OBJ_REGION: {
        // version, a node count, then the root node and its children in order
        const root = parseRegionNode(bytes, v, d + 8, end, 0);
        this.objects.set(id, root ? { region: root.node } : { other: true });
        return;
      }
      default:
        this.objects.set(id, { other: true });
        return;
    }
  }
}

/** The points of an EMF+ list at `o`: floats, or 16-bit integers when `compressed` (flag 0x4000). */
function pointsAt(v: DataView, o: number, n: number, compressed: boolean): Pt[] {
  const each = compressed ? 4 : 8;
  const out: Pt[] = [];
  for (let k = 0; k < n && o + (k + 1) * each <= v.byteLength; k++) {
    const q = o + k * each;
    out.push(compressed ? { x: v.getInt16(q, true), y: v.getInt16(q + 2, true) } : { x: v.getFloat32(q, true), y: v.getFloat32(q + 4, true) });
  }
  return out;
}

/** The figures of an EMF+ path object at `o` (version, point count, point flags, the points, then one type a point), read within `end`. */
function pathFigures(bytes: Uint8Array, v: DataView, o: number, end: number): Figure[] {
  if (o + 12 > end) return [];
  const pflags = v.getUint32(o + 8, true);
  const compressed = (pflags & 0x4000) !== 0;
  const each = compressed ? 4 : 8;
  const n = Math.min(v.getUint32(o + 4, true), Math.max(0, Math.floor((end - o - 12) / (each + 1))));
  const pts = pointsAt(v, o + 12, n, compressed);
  const types = bytes.subarray(o + 12 + n * each, o + 12 + n * each + n);
  return figuresOf(pts, types);
}

/**
 * A custom line cap object at `o` (a version, a type, then its data), read within `end`. The default type (0) has its own
 * fill and outline paths; an adjustable arrow (1) is drawn as a triangle with its tip on the line's end. Other types are
 * not read (null).
 */
function parseCap(bytes: Uint8Array, v: DataView, o: number, end: number): CapSpec | null {
  if (o + 8 > end) return null;
  const type = v.getInt32(o + 4, true);
  if (type === 0) {
    // CustomLineCapData: flags (at 8), base cap, base inset, stroke start and end caps, join, miter limit, width scale (36), hot spots (40, 48)
    if (o + 56 > end) return null;
    const flags = v.getUint32(o + 8, true);
    const scale = v.getFloat32(o + 36, true);
    let p = o + 56;
    let fill: Figure[] | null = null;
    let line: Figure[] | null = null;
    if (flags & 0x1) {
      if (p + 4 > end) return null;
      const len = v.getUint32(p, true);
      fill = pathFigures(bytes, v, p + 4, Math.min(end, p + 4 + len));
      p += 4 + len;
    }
    if (flags & 0x2) {
      if (p + 4 > end) return null;
      const len = v.getUint32(p, true);
      line = pathFigures(bytes, v, p + 4, Math.min(end, p + 4 + len));
    }
    return { fill, line, scale };
  }
  if (type === 1 && o + 60 <= end) {
    // CustomLineCapArrowData: width (at 8), height (12), middle inset (16), fill state (20), then the rest, hot spots last
    const w = v.getFloat32(o + 8, true);
    const h = v.getFloat32(o + 12, true);
    // its tip on the line's end and its base back along the line (y outward, as a custom cap's path is drawn)
    const tri: Pt[] = [{ x: 0, y: 0 }, { x: w / 2, y: -h }, { x: -w / 2, y: -h }];
    const figs: Figure[] = [{ points: tri, closed: true }];
    return { fill: v.getUint32(o + 20, true) !== 0 ? figs : null, line: figs, scale: 1 };
  }
  return null;
}

/**
 * The shapes of a custom line cap at an open end: `at` is the line's end and `next` the point before it on the line. The
 * cap's y axis points out from the line's end, away from the line (GDI+ draws a cap's path so: a path with its tip at +y is
 * an arrowhead pointing out), and its x axis across it, both scaled by the pen width times the cap's scale. Its fill points
 * are added to `fills` (closed) and its outline to `lines`.
 */
function capAt(cap: CapSpec, width: number, at: Pt, next: Pt, fills: Pt[][], lines: { points: Pt[]; closed: boolean }[]): void {
  const dx = next.x - at.x;
  const dy = next.y - at.y;
  const len = Math.hypot(dx, dy);
  if (!len) return;
  // y runs out of the line, from `next` through `at`
  const yx = -dx / len;
  const yy = -dy / len;
  const xx = -yy;
  const xy = yx;
  const k = width * cap.scale;
  const map = (q: Pt): Pt => ({ x: at.x + k * (q.x * xx + q.y * yx), y: at.y + k * (q.x * xy + q.y * yy) });
  for (const f of cap.fill ?? []) fills.push(f.points.map(map));
  for (const f of cap.line ?? []) lines.push({ points: f.points.map(map), closed: f.closed });
}

/**
 * A region node at `o`, and the node after it: an operator node (1 and, 2 or, 3 xor, 4 exclude, 5 complement) has its left
 * and right children after it; a rectangle node is a RectF; a path node is its length and an EMF+ path; the empty and
 * infinite nodes are only their type. Null for a type it does not know, or a node that runs past `end`.
 */
function parseRegionNode(bytes: Uint8Array, v: DataView, o: number, end: number, depth: number): { node: RegionNode; next: number } | null {
  if (depth > 32 || o + 4 > end) return null;
  const type = v.getUint32(o, true);
  if (type >= 1 && type <= 5) {
    // RegionNodeDataType: And 1, Or 2, Xor 3, Exclude 4, Complement 5 (MS-EMFPLUS; LibreOffice's emfpregion.hxx agrees)
    const ops = ["and", "or", "xor", "exclude", "complement"] as const;
    const left = parseRegionNode(bytes, v, o + 4, end, depth + 1);
    if (!left) return null;
    const right = parseRegionNode(bytes, v, left.next, end, depth + 1);
    if (!right) return null;
    return { node: { op: ops[type - 1]!, left: left.node, right: right.node }, next: right.next };
  }
  if (type === 0x10000000) {
    if (o + 20 > end) return null;
    return { node: { op: "rect", x: v.getFloat32(o + 4, true), y: v.getFloat32(o + 8, true), w: v.getFloat32(o + 12, true), h: v.getFloat32(o + 16, true) }, next: o + 20 };
  }
  if (type === 0x10000001) {
    if (o + 8 > end) return null;
    const len = v.getInt32(o + 4, true);
    if (len < 0 || o + 8 + len > end) return null;
    return { node: { op: "path", figs: pathFigures(bytes, v, o + 8, o + 8 + len) }, next: o + 8 + len };
  }
  if (type === 0x10000002) return { node: { op: "empty" }, next: o + 4 };
  if (type === 0x10000003) return { node: { op: "infinite" }, next: o + 4 };
  return null;
}

/** The figures of a path object's points: a start (type 0) opens one, a line (1) runs on, a Bézier (3) takes its two controls and end, and the close flag (0x80) ends one. */
function figuresOf(pts: readonly Pt[], types: Uint8Array): Figure[] {
  const out: Figure[] = [];
  let cur: Pt[] = [];
  let closed = false;
  const flush = (): void => {
    if (cur.length > 1) out.push({ points: cur, closed });
    cur = [];
    closed = false;
  };
  for (let k = 0; k < pts.length; k++) {
    const t = types[k] ?? 0;
    const kind = t & 0x7;
    if (kind === 0) {
      flush();
      cur = [pts[k]];
    } else if (kind === 1) {
      if (cur.length === 0) cur = [pts[k]];
      else cur.push(pts[k]);
    } else if (kind === 3 && k + 2 < pts.length) {
      if (cur.length === 0) cur = [pts[k]];
      const p0 = cur[cur.length - 1];
      for (let s = 1; s <= 12; s++) {
        const tt = s / 12;
        const u = 1 - tt;
        const [c1, c2, e] = [pts[k], pts[k + 1], pts[k + 2]];
        cur.push({
          x: u * u * u * p0.x + 3 * u * u * tt * c1.x + 3 * u * tt * tt * c2.x + tt * tt * tt * e.x,
          y: u * u * u * p0.y + 3 * u * u * tt * c1.y + 3 * u * tt * tt * c2.y + tt * tt * tt * e.y,
        });
      }
      k += 2;
    }
    if (t & 0x80) {
      closed = true;
      flush();
    }
  }
  flush();
  return out;
}

/**
 * The cardinal spline through `pts` as GDI+ draws it, flattened: for each segment from point i to i + 1 the Bézier controls
 * sit a third of the tangent along, and a tangent is `tension` times the step from the point before to the one after
 * (0.5 is the Catmull-Rom spline). An open curve meets its ends with the end point repeated; a closed one wraps round.
 * Draws `segments` segments from point `from`.
 */
function cardinal(pts: readonly Pt[], tension: number, closed: boolean, from: number, segments: number): Pt[] {
  const n = pts.length;
  const at = (i: number): Pt => (closed ? pts[((i % n) + n) % n] : pts[Math.min(Math.max(i, 0), n - 1)]);
  const tangent = (i: number): Pt => ({ x: (tension * (at(i + 1).x - at(i - 1).x)) / 3, y: (tension * (at(i + 1).y - at(i - 1).y)) / 3 });
  const out: Pt[] = [at(from)];
  for (let s = 0; s < segments; s++) {
    const i = from + s;
    const p0 = at(i);
    const p1 = at(i + 1);
    const a = tangent(i);
    const b = tangent(i + 1);
    const c1 = { x: p0.x + a.x, y: p0.y + a.y };
    const c2 = { x: p1.x - b.x, y: p1.y - b.y };
    for (let k = 1; k <= 12; k++) {
      const t = k / 12;
      const u = 1 - t;
      out.push({
        x: u * u * u * p0.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * p1.x,
        y: u * u * u * p0.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * p1.y,
      });
    }
  }
  return out;
}

/** A closed ellipse of 64 straight pieces, centred at (cx, cy). */
function ellipse(cx: number, cy: number, rx: number, ry: number): Pt[] {
  return Array.from({ length: 64 }, (_, k) => ({ x: cx + rx * Math.cos((k * 2 * Math.PI) / 64), y: cy + ry * Math.sin((k * 2 * Math.PI) / 64) }));
}

/**
 * Whether an EMF is "EMF+ only": its first EMF+ header has the dual bit off, so its GDI records are
 * the fallback of nothing and are not drawn. Looks at the first EMF+ comment only; a file whose EMF+
 * header is missing counts as dual (drawn from its GDI records, as before).
 */
export function plusOnlyFile(bytes: Uint8Array): boolean {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = 0;
  while (at + 8 <= bytes.length) {
    const type = v.getUint32(at, true);
    const size = v.getUint32(at + 4, true);
    if (size < 8 || size % 4 !== 0 || at + size > bytes.length) return false;
    // EMR_COMMENT is GDI record 70; its data starts with the 'EMF+' identifier
    if (type === 70 && size >= 20 && v.getUint32(at + 12, true) === 0x2b464d45) {
      // the first record of an EMF+ comment is its header, when the file has one
      if (v.getUint16(at + 16, true) !== 0x4001) return false;
      return (v.getUint16(at + 18, true) & 1) === 0;
    }
    if (type === 14) return false;
    at += size;
  }
  return false;
}
