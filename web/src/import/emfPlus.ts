// EMF+ records ([MS-EMFPLUS]) in an EMF's comment records, played into the page emf.ts's Player keeps.
// Only a file that is "EMF+ only" (its EMF+ header has no dual bit) is drawn from these records; a dual
// file is drawn from its GDI records as before, so nothing is drawn twice. This plays the records a
// drawing usually uses: the object table (solid brushes, pens with their colour brush, paths, fonts),
// fills and lines of rectangles, polygons, ellipses, paths and Béziers, text by its font object, the
// world transform (set, multiply, translate, scale, rotate), the page transform's unit and scale, and
// Save and Restore with their containers. Clips, images, curves and the rest are counted as skipped.
// Coordinates are kept in the EMF's device pixels (the reference device's, as import/emf.ts maps them),
// so the player's mapping does the rest; a pen's width and dashes follow its unit, and a dash list is
// in pen widths, as EMF+ gives it.

import type { Pt } from "../core/types.ts";
import { type Brush, type Font, type Pen, Player } from "./emf.ts";
import type { PdfColor, PdfSubpath } from "./pdf.ts";

/** an affine matrix as EMF gives it: eM11, eM12, eM21, eM22, eDx, eDy (x' = x·eM11 + y·eM21 + eDx) */
type Xform = readonly [number, number, number, number, number, number];
const IDENTITY: Xform = [1, 0, 0, 1, 0, 0];

// record types ([MS-EMFPLUS] 2.3), by number
const REC = {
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

// object types
const OBJ_BRUSH = 1;
const OBJ_PEN = 2;
const OBJ_PATH = 3;
const OBJ_FONT = 6;

// units of a page transform or a pen width (the flags' low byte, or the pen's unit field)
const UNIT_WORLD = 0;
const UNIT_MILLIMETRE = 6;

/** A path object's figure: its points in the path's own coordinates, and whether it closes. */
interface Figure {
  readonly points: Pt[];
  readonly closed: boolean;
}

/** A pen object: its colour (null for no line), width and unit, and its dash list in widths (empty for a solid line). */
interface PenSpec {
  readonly colour: PdfColor | null;
  readonly width: number;
  readonly unit: number;
  readonly dashes: readonly number[];
  readonly cap: number;
  readonly join: number;
}

type GdiObject = { readonly brush: Brush } | { readonly pen: PenSpec } | { readonly path: Figure[] } | { readonly font: Font } | { readonly other: true };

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

/** Plays the EMF+ records of a file that is EMF+ only, into a player, one comment record at a time. */
export class PlusPlayer {
  private world: Xform = IDENTITY;
  /** device pixels per unit of the page transform (1 for pixels, the world's own units) */
  private page = 1;
  private readonly objects = new Map<number, GdiObject>();
  private readonly saved = new Map<number, { world: Xform; page: number }>();
  private readonly containers = new Map<number, { world: Xform; page: number }>();

  constructor(
    private readonly p: Player,
    /** millimetres per device pixel of the file's reference device */
    private readonly mmPerPx: number,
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
    const each = compressed ? 4 : 8;
    const out: Pt[] = [];
    for (let k = 0; k < n && o + (k + 1) * each <= v.byteLength; k++) {
      const q = o + k * each;
      out.push(compressed ? { x: v.getInt16(q, true), y: v.getInt16(q + 2, true) } : { x: v.getFloat32(q, true), y: v.getFloat32(q + 4, true) });
    }
    return out;
  }

  /** Reads a rectangle of four floats (or four 16-bit integers): x, y, width, height. */
  private rect(v: DataView, o: number, compressed: boolean): { x: number; y: number; w: number; h: number } {
    if (compressed) return { x: v.getInt16(o, true), y: v.getInt16(o + 2, true), w: v.getInt16(o + 4, true), h: v.getInt16(o + 6, true) };
    return { x: v.getFloat32(o, true), y: v.getFloat32(o + 4, true), w: v.getFloat32(o + 8, true), h: v.getFloat32(o + 12, true) };
  }

  /** The brush a fill record names: a colour (flag 0x8000) or a brush object. */
  private brushOf(flags: number, v: DataView, o: number): Brush | null {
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

  private fill(figs: Figure[], brush: Brush | null): void {
    if (!brush || brush.color === null || figs.length === 0) return;
    this.p.drawWith(
      figs.map((f) => this.figure(f.points, true)),
      brush,
      null,
    );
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
    switch (type) {
      case REC.OBJECT:
        // a multipart object (a continuation flag) is left out, as are objects of a type not read here
        if (flags & 0x8000) {
          this.p.skip("EMF+ multipart objects");
          return;
        }
        this.object(bytes, flags, d, dataSize);
        return;
      case REC.SAVE:
        this.saved.set(u32(d), { world: this.world, page: this.page });
        return;
      case REC.RESTORE: {
        const s = this.saved.get(u32(d));
        if (s) {
          this.world = s.world;
          this.page = s.page;
          this.saved.delete(u32(d));
        }
        return;
      }
      case REC.BEGINCONTAINER: {
        // destination rectangle, source rectangle and a stack index: the container maps the source onto the destination
        const dst = this.rect(v, d, false);
        const src = this.rect(v, d + 16, false);
        this.containers.set(u32(d + 32), { world: this.world, page: this.page });
        if (src.w && src.h) this.world = then(this.world, [dst.w / src.w, 0, 0, dst.h / src.h, dst.x - src.x * (dst.w / src.w), dst.y - src.y * (dst.h / src.h)]);
        return;
      }
      case REC.BEGINCONTAINERNOPARAMS:
        this.containers.set(u32(d), { world: this.world, page: this.page });
        return;
      case REC.ENDCONTAINER: {
        const c = this.containers.get(u32(d));
        if (c) {
          this.world = c.world;
          this.page = c.page;
          this.containers.delete(u32(d));
        }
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
        this.draw([{ points: this.points(v, d + 4, n, compressed), closed: (flags & 0x2000) !== 0 }], this.penOf(flags & 0xff));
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
        if (path && "path" in path) this.draw(path.path, this.penOf(u32(d)));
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
        this.draw([{ points: curve, closed: false }], this.penOf(flags & 0xff));
        return;
      }
      case REC.DRAWSTRING: {
        // a brush, a string format (not read), the string's length, the layout rectangle, then the UTF-16 characters
        const brush = this.objects.get(u32(d));
        const font = this.objects.get(flags & 0xff);
        const n = u32(d + 8);
        const layout = this.rect(v, d + 12, false);
        if (!font || !("font" in font) || !brush || !("brush" in brush)) {
          this.p.skip("EMF+ text");
          return;
        }
        let text = "";
        for (let k = 0; k < n && d + 28 + k * 2 + 2 <= v.byteLength; k++) text += String.fromCharCode(v.getUint16(d + 28 + k * 2, true));
        const ref = this.dev(layout.x, layout.y);
        this.p.textWith(ref, text, brush.brush.color ?? { r: 0, g: 0, b: 0 }, font.font);
        return;
      }
      case REC.COMMENT:
      case REC.EOF:
      case 0x4004:
        return;
      case REC.DRAWIMAGE:
      case REC.DRAWIMAGEPOINTS:
        this.p.skip("pictures");
        return;
      case REC.FILLCLOSEDCURVE:
      case REC.DRAWCLOSEDCURVE:
      case REC.DRAWCURVE:
        this.p.skip("EMF+ curves");
        return;
      default:
        // clips, rendering modes, and the rest of the state records are not applied here
        if (type >= 0x4031 && type <= 0x4035) this.p.skip("clips");
        return;
    }
  }

  /** A transform record: prepend (the default) puts the matrix after the world, append (flag 0x2000) before it. */
  private multiply(m: Xform, flags: number): void {
    this.world = flags & 0x2000 ? then(m, this.world) : then(this.world, m);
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
        // version, type: solid (0) takes a colour; other brush types are not drawn
        if (u32(d + 4) !== 0) {
          this.p.skip("hatched or patterned fills");
          this.objects.set(id, { brush: { color: null } });
          return;
        }
        this.objects.set(id, { brush: { color: argb(u32(d + 8)) } });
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
        const capMap = [0, 2, 1, 2][cap] ?? 0;
        const joinMap = [0, 2, 1, 0][join] ?? 0;
        // the colour: the brush after the pen's data, read like an object's brush
        const colour = o + 8 <= end && u32(o + 4) === 0 ? argb(u32(o + 8)) : null;
        this.objects.set(id, { pen: { colour, width, unit, dashes, cap: capMap, join: joinMap } });
        return;
      }
      case OBJ_PATH: {
        // version, point count, point flags (0x4000 integers, 0x800 relative), the points, then one type per point
        const n = u32(d + 4);
        const pflags = u32(d + 8);
        const compressed = (pflags & 0x4000) !== 0;
        const pts = this.points(v, d + 12, n, compressed);
        const types = bytes.subarray(d + 12 + n * (compressed ? 4 : 8), d + 12 + n * (compressed ? 4 : 8) + n);
        this.objects.set(id, { path: figuresOf(pts, types) });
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
        // the em in device pixels, from the font's own unit
        const em = emSize * this.unitPx(u32(d + 8));
        this.objects.set(id, { font: { height: em ? -em : -12, escapement: 0, face, bold: (style & 1) !== 0, italic: (style & 2) !== 0 } });
        return;
      }
      default:
        this.objects.set(id, { other: true });
        return;
    }
  }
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
