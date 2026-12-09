// Windows enhanced metafile (.emf) import, the reading side: readEmf (no DOM) plays a metafile's GDI
// records into the page Import PDF places (packages/pdf/src/read.ts's PdfPage): its line work and fills as
// paths, its text as texts and its bitmaps as pictures, in points, y up, the origin at the bottom
// left of the picture's frame. Logical coordinates go through the world transform, the mapping mode
// with its window and viewport, and the reference device's pixels to millimetres, as GDI maps them.
// Pens (with their dash lists, caps and joins), brushes and fonts (with their face, weight and italic
// flag) are followed, with SaveDC and RestoreDC, path brackets and the arc direction; curves, ellipses
// and arcs are flattened. Clip rectangles, regions and paths narrow what they cover (emfClip.ts
// cuts the fills and lines, and the bitmaps' boxes and pixels). Bitmaps come from STRETCHDIBITS,
// SETDIBITSTODEVICE, BITBLT and STRETCHBLT (packages/codecs/src/dib.ts). Regions and pattern or hatch fills
// are left out and counted, as are files drawn only in EMF+ records.

import type { Pt } from "@rodeo.build/vwx/types";
import { helveticaWidth } from "@rodeo.build/vwx/helvetica";
import type { PdfColor, PdfPage, PdfPath, PdfPicture, PdfSubpath, PdfText } from "@rodeo.build/pdf/read";
import { type Rgb, type SrcRect, maskAlpha, pngRgb, readDib } from "@rodeo.build/codecs";
import { PlusPlayer, plusOnlyFile } from "./emfPlus.ts";
import { type ClipOp, type Region, clipFill, clipStroke, combine, moveRegion, pathRegion, rectRegion, rectsRegion, regionBox } from "./emfClip.ts";
import { pictureShow } from "@rodeo.build/vwx/pictureFit";
import { type DecodedPicture, drawPicture } from "@rodeo.build/vwx/pictureRaster";

export const PT_PER_MM = 72 / 25.4;
/** straight pieces a Bézier curve becomes */
const BEZIER_STEPS = 12;
/** straight pieces a whole ellipse becomes */
const ELLIPSE_STEPS = 64;
/** The most straight pieces an AngleArc record's sweep may become: 2^22 (65,536 turns), past any drawing a sweep means. */
const MAX_ARC_STEPS = 1 << 22;
/** an em as a share of a font's cell height (a positive LOGFONT height), and its ascent and descent */
const EM_PER_CELL = 1 / 1.15;
export const ASCENT = 0.905;
export const DESCENT = 0.212;

// record types
const HEADER = 1;
const POLYBEZIER = 2;
const POLYGON = 3;
const POLYLINE = 4;
const POLYBEZIERTO = 5;
const POLYLINETO = 6;
const POLYPOLYLINE = 7;
const POLYPOLYGON = 8;
const SETWINDOWEXTEX = 9;
const SETWINDOWORGEX = 10;
const SETVIEWPORTEXTEX = 11;
const SETVIEWPORTORGEX = 12;
const EOF = 14;
const SETMAPMODE = 17;
const SETBKMODE = 18;
const SETPOLYFILLMODE = 19;
const SETTEXTALIGN = 22;
const SETBKCOLOR = 25;
const SETTEXTCOLOR = 24;
const OFFSETCLIPRGN = 26;
const MOVETOEX = 27;
const EXCLUDECLIPRECT = 29;
const INTERSECTCLIPRECT = 30;
const SCALEVIEWPORTEXTEX = 31;
const SCALEWINDOWEXTEX = 32;
const SAVEDC = 33;
const RESTOREDC = 34;
const SETWORLDTRANSFORM = 35;
const MODIFYWORLDTRANSFORM = 36;
const SELECTOBJECT = 37;
const CREATEPEN = 38;
const CREATEBRUSHINDIRECT = 39;
const DELETEOBJECT = 40;
const ANGLEARC = 41;
const ELLIPSE = 42;
const RECTANGLE = 43;
const ROUNDRECT = 44;
const ARC = 45;
const CHORD = 46;
const PIE = 47;
const SETMITERLIMIT = 58;
const LINETO = 54;
const ARCTO = 55;
const POLYDRAW = 56;
const SETARCDIRECTION = 57;
const BEGINPATH = 59;
const ENDPATH = 60;
const CLOSEFIGURE = 61;
const FILLPATH = 62;
const STROKEANDFILLPATH = 63;
const STROKEPATH = 64;
const SELECTCLIPPATH = 67;
const ABORTPATH = 68;
const GDICOMMENT = 70;
const FILLRGN = 71;
const FRAMERGN = 72;
const INVERTRGN = 73;
const PAINTRGN = 74;
const EXTSELECTCLIPRGN = 75;
const BITBLT = 76;
const STRETCHBLT = 77;
const MASKBLT = 78;
const PLGBLT = 79;
const SETDIBITSTODEVICE = 80;
const STRETCHDIBITS = 81;
const EXTCREATEFONTINDIRECTW = 82;
const EXTTEXTOUTA = 83;
const EXTTEXTOUTW = 84;
const POLYBEZIER16 = 85;
const POLYGON16 = 86;
const POLYLINE16 = 87;
const POLYBEZIERTO16 = 88;
const POLYLINETO16 = 89;
const POLYPOLYLINE16 = 90;
const POLYPOLYGON16 = 91;
const POLYDRAW16 = 92;
const CREATEMONOBRUSH = 93;
const CREATEDIBPATTERNBRUSHPT = 94;
const EXTCREATEPEN = 95;
const POLYTEXTOUTA = 96;
const POLYTEXTOUTW = 97;
const GRADIENTFILL = 118;
const SMALLTEXTOUT = 108;
const ALPHABLEND = 114;
const TRANSPARENTBLT = 116;

/** " EMF" in the header, and "EMF+" opening a comment that holds EMF+ records */
const EMF_SIGNATURE = 0x464d4520;
const EMF_PLUS = 0x2b464d45;

// mapping modes; the fixed ones' logical unit in millimetres (their y runs up)
const MM_TEXT = 1;
const MM_ISOTROPIC = 7;
const MM_ANISOTROPIC = 8;
const FIXED_MM: Readonly<Record<number, number>> = { 2: 0.1, 3: 0.01, 4: 0.254, 5: 0.0254, 6: 25.4 / 1440 };

// pens
const PS_NULL = 5;
const PS_USERSTYLE = 7;
const PS_STYLE_MASK = 0xf;
const PS_ENDCAP_MASK = 0xf00;
const PS_ENDCAP_SQUARE = 0x100;
const PS_ENDCAP_FLAT = 0x200;
const PS_JOIN_MASK = 0xf000;
const PS_JOIN_BEVEL = 0x1000;
const PS_JOIN_MITER = 0x2000;
const PS_GEOMETRIC = 0x10000;
const PS_TYPE_MASK = 0xf0000;
/** the dash lists of the predefined pen styles (on and off lengths, in logical units), by style */
const PREDEFINED_DASHES: Readonly<Record<number, readonly number[]>> = {
  1: [18, 6],
  2: [3, 3],
  3: [9, 3, 3, 3],
  4: [9, 3, 3, 3, 3, 3],
  // PS_ALTERNATE: a dot every other pixel
  8: [0, 1],
};
const BS_SOLID = 0;
const BS_NULL = 1;
const BS_HATCHED = 2;
const OPAQUE = 2;
const GRADIENT_RECT_V = 1;
const GRADIENT_TRIANGLE = 2;
/** the hatch styles of a hatched brush: horizontal, vertical, forward and back diagonals, and the two crosses */
const HS_HORIZONTAL = 0;
const HS_VERTICAL = 1;
const HS_FDIAGONAL = 2;
const HS_BDIAGONAL = 3;
const HS_CROSS = 4;
const HS_DIAGCROSS = 5;
/** the hatch lines of each style, as the families they are in: h, v, / (forward) and \ (back) */
const HATCH_FAMILIES: Readonly<Record<number, readonly string[]>> = {
  [HS_HORIZONTAL]: ["h"],
  [HS_VERTICAL]: ["v"],
  [HS_FDIAGONAL]: ["/"],
  [HS_BDIAGONAL]: ["\\"],
  [HS_CROSS]: ["h", "v"],
  [HS_DIAGCROSS]: ["/", "\\"],
};
/** the most lines one hatch family may have on a shape; a denser one is left out and counted */
const MAX_HATCH_LINES = 4000;
/** the straight pieces a gradient's band is drawn in, at most (a gradient rectangle is striped with these bands) */
const MAX_GRADIENT_BANDS = 64;
// text
const TA_UPDATECP = 1;
const TA_HMASK = 6;
const TA_RIGHT = 2;
const TA_CENTER = 6;
const TA_VMASK = 24;
const TA_BOTTOM = 8;
const TA_BASELINE = 24;
const ETO_OPAQUE = 2;
const ETO_CLIPPED = 4;
const ETO_PDY = 0x2000;
const AD_CLOCKWISE = 2;
export const STOCK = 0x80000000;
// raster operations and clip modes
export const SRCCOPY = 0xcc0020;
/** the raster operations that AND a mask into the destination, then OR the picture in over it */
const SRCAND = 0x8800c6;
const SRCPAINT = 0xee0086;
/** the raster operations that fill a rectangle without a bitmap: the current brush (PATCOPY), black and white */
export const PATCOPY = 0xf00021;
export const BLACKNESS = 0x000042;
export const WHITENESS = 0xff0062;
/** a raster operation that copies nothing: a bitmap-less BITBLT with it draws nothing */
export const DSTNOP = 0x00aa0029;
export const RGN_AND = 1;
export const RGN_OR = 2;
export const RGN_XOR = 3;
export const RGN_DIFF = 4;
const RGN_COPY = 5;

/** A text the file draws, with the face and style its font asks for (the reader's own fields; PdfText has the rest). */
export interface EmfText extends PdfText {
  /** the font's face name as the file gives it (Arial, Times New Roman…), '' when there is none */
  readonly face: string;
  readonly bold: boolean;
  readonly italic: boolean;
}

/** The picture an EMF file draws, with its texts' faces and styles. */
export interface EmfPage extends PdfPage {
  readonly texts: EmfText[];
}

export interface Pen {
  /** null for no line */
  readonly color: PdfColor | null;
  /** logical units, or null for a cosmetic pen (the thinnest line) */
  readonly width: number | null;
  /** the dash list in logical units, on and off lengths alternately; empty for a solid line */
  readonly dashes: readonly number[];
  /** PdfPath's line cap (0 butt, 1 round, 2 square) and join (0 mitre, 1 round, 2 bevel) */
  readonly cap: number;
  readonly join: number;
}

export interface Brush {
  /** null for no fill */
  readonly color: PdfColor | null;
  /** a hatch style (HS_HORIZONTAL 0 to HS_DIAGCROSS 5) for a hatched brush; absent for a solid one */
  readonly hatch?: number;
}

export interface Font {
  /** logical units: negative an em, positive a cell */
  readonly height: number;
  /** tenths of a degree, anticlockwise */
  readonly escapement: number;
  readonly face: string;
  /** a weight of 600 or more */
  readonly bold: boolean;
  readonly italic: boolean;
}

export type GdiObject = { readonly pen: Pen } | { readonly brush: Brush } | { readonly font: Font } | { readonly other: true };

/** eM11, eM12, eM21, eM22, eDx, eDy: x' = x·eM11 + y·eM21 + eDx, y' = x·eM12 + y·eM22 + eDy */
type Xform = readonly [number, number, number, number, number, number];
const IDENTITY: Xform = [1, 0, 0, 1, 0, 0];

interface Dc {
  pen: Pen;
  brush: Brush;
  font: Font;
  textColor: PdfColor;
  textAlign: number;
  mapMode: number;
  windowOrg: Pt;
  windowExt: Pt;
  viewportOrg: Pt;
  viewportExt: Pt;
  world: Xform;
  clockwise: boolean;
  /** the current position, logical */
  at: Pt;
  /** the clip in force, in page points; null when nothing clips */
  clip: Region | null;
  /** the mitre limit (SETMITERLIMIT; GDI's default is 10) */
  miter: number;
  /** the background colour (SETBKCOLOR), which opaque text and hatched brushes fill with */
  background: PdfColor;
  /** OPAQUE (true, the default) or TRANSPARENT background mode (SETBKMODE) */
  bkOpaque: boolean;
}

const BLACK: PdfColor = { r: 0, g: 0, b: 0 };
const WHITE: PdfColor = { r: 1, g: 1, b: 1 };
const rgb = (r: number, g: number, b: number): PdfColor => ({ r: r / 255, g: g / 255, b: b / 255 });

/** A font of the stock set, by its face (height an em of 12 units). */
const stockFont = (face: string): Font => ({ height: -12, escapement: 0, face, bold: false, italic: false });
/** A cosmetic pen with round ends and joins, which is what GDI's stock and CreatePen pens draw. */
const plainPen = (color: PdfColor | null, width: number | null = null): Pen => ({ color, width, dashes: [], cap: 1, join: 1 });

/** The stock objects GetStockObject gives, by their index. */
const STOCK_OBJECTS: Readonly<Record<number, GdiObject>> = {
  0: { brush: { color: rgb(255, 255, 255) } },
  1: { brush: { color: rgb(192, 192, 192) } },
  2: { brush: { color: rgb(128, 128, 128) } },
  3: { brush: { color: rgb(64, 64, 64) } },
  4: { brush: { color: BLACK } },
  5: { brush: { color: null } },
  6: { pen: plainPen(rgb(255, 255, 255)) },
  7: { pen: plainPen(BLACK) },
  8: { pen: plainPen(null) },
  // OEM_FIXED_FONT, ANSI_FIXED_FONT, ANSI_VAR_FONT, SYSTEM_FONT, DEVICE_DEFAULT_FONT, SYSTEM_FIXED_FONT, DEFAULT_GUI_FONT
  10: { font: stockFont("Courier New") },
  11: { font: stockFont("Courier New") },
  12: { font: stockFont("Arial") },
  13: { font: stockFont("Arial") },
  14: { font: stockFont("Arial") },
  16: { font: stockFont("Courier New") },
  17: { font: stockFont("Arial") },
  18: { brush: { color: rgb(255, 255, 255) } },
  19: { pen: plainPen(BLACK) },
};

export function colorRef(v: number): PdfColor {
  return rgb(v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff);
}

/** A pen made by CreatePen or CreatePenIndirect: its style, its width (0 is the thinnest line) and its COLORREF. */
export function penOf(style: number, width: number, colour: number): GdiObject {
  const s = style & PS_STYLE_MASK;
  const dashes = s === PS_NULL ? [] : (PREDEFINED_DASHES[s] ?? []);
  return { pen: { color: s === PS_NULL ? null : colorRef(colour), width: width > 0 ? width : null, dashes, cap: 1, join: 1 } };
}

/** A brush made by CreateBrushIndirect: solid, hatched (with its hatch style) or null; other styles are read as null. */
export function brushOf(style: number, colour: number, hatch: number): GdiObject {
  if (style === BS_SOLID) return { brush: { color: colorRef(colour) } };
  if (style === BS_HATCHED) return { brush: { color: colorRef(colour), hatch } };
  return { brush: { color: null } };
}

/** A font made by CreateFontIndirect or ExtCreateFontIndirect: its height, escapement, weight (bold from 600), italic and face. */
export function fontOf(height: number, escapement: number, weight: number, italic: boolean, face: string): GdiObject {
  return { font: { height: height || -12, escapement, face, bold: weight >= 600, italic } };
}

/** The line cap of a pen style, in PdfPath's numbers: round unless the style says flat or square. */
function capOf(style: number): number {
  const c = style & PS_ENDCAP_MASK;
  return c === PS_ENDCAP_FLAT ? 0 : c === PS_ENDCAP_SQUARE ? 2 : 1;
}

/** The line join of a pen style, in PdfPath's numbers: round unless the style says mitre or bevel. */
function joinOf(style: number): number {
  const j = style & PS_JOIN_MASK;
  return j === PS_JOIN_MITER ? 0 : j === PS_JOIN_BEVEL ? 2 : 1;
}

/** A dash list in PdfPath's form (the DXF reader's): a dash positive, a gap negative, a dot 0. An odd list repeats, as a PDF's does. */
function pdfDashes(list: readonly number[]): number[] {
  const arr = list.length % 2 ? [...list, ...list] : [...list];
  if (!arr.some((v) => v > 0)) return [];
  return arr.map((v, i) => {
    const p = Math.abs(v);
    if (i % 2 === 0) return p;
    // a gap of zero would read as a dot, so it is made a sliver of a gap
    return p > 0 ? -p : -1e-6;
  });
}

/** The face name of a LOGFONTW at `o` in the record (UTF-16, up to 32 characters, ending at a zero). */
function faceOf(bytes: Uint8Array, o: number, end: number): string {
  let s = "";
  for (let k = 0; k < 32 && o + k * 2 + 1 < end; k++) {
    const c = bytes[o + k * 2] | (bytes[o + k * 2 + 1] << 8);
    if (c === 0) break;
    s += String.fromCharCode(c);
  }
  return s;
}

function compose(a: Xform, b: Xform): Xform {
  // a then b
  return [
    a[0] * b[0] + a[1] * b[2],
    a[0] * b[1] + a[1] * b[3],
    a[2] * b[0] + a[3] * b[2],
    a[2] * b[1] + a[3] * b[3],
    a[4] * b[0] + a[5] * b[2] + b[4],
    a[4] * b[1] + a[5] * b[3] + b[5],
  ];
}

/** The clip operation a GDI combine mode names (RGN_AND and the rest). */
function opOf(mode: number): ClipOp {
  return mode === RGN_AND ? "and" : mode === RGN_OR ? "or" : mode === RGN_XOR ? "xor" : mode === RGN_DIFF ? "diff" : "copy";
}

/** Whether a region is one axis-aligned rectangle (its outline turns only at right angles). */
function isRectangle(r: Region): boolean {
  if (r.length !== 1 || r[0].length !== 1 || r[0][0].length !== 5) return false;
  const ring = r[0][0];
  for (let k = 0; k < 4; k++) {
    const [a, b] = [ring[k], ring[k + 1]];
    if (Math.abs(a[0] - b[0]) > 1e-9 && Math.abs(a[1] - b[1]) > 1e-9) return false;
  }
  return true;
}

/** Subpaths being built, in page points: open figures and closed ones. */
class Figures {
  readonly done: PdfSubpath[] = [];
  private open: Pt[] | null = null;

  move(p: Pt): void {
    this.end();
    this.open = [p];
  }

  line(p: Pt, from: Pt): void {
    if (!this.open) this.open = [from];
    this.open.push(p);
  }

  close(): void {
    if (this.open && this.open.length > 1) this.done.push({ points: this.open, closed: true });
    this.open = null;
  }

  end(): void {
    if (this.open && this.open.length > 1) this.done.push({ points: this.open, closed: false });
    this.open = null;
  }

  take(): PdfSubpath[] {
    this.end();
    return this.done.splice(0);
  }
}

/** The bitmap a record names: its header and bits in the file, and what to cut from them. */
export interface Dib {
  readonly bmi: number;
  readonly bmiSize: number;
  readonly bits: number;
  readonly bitsSize: number;
}

export class Player {
  readonly paths: PdfPath[] = [];
  readonly texts: EmfText[] = [];
  readonly pictures: PdfPicture[] = [];
  readonly skipped: Record<string, number> = {};
  readonly notes: string[] = [];
  private readonly objects = new Map<number, GdiObject>();
  private readonly saved: Dc[] = [];
  private dc: Dc;
  /** the path bracket's figures (BeginPath to EndPath and its use), null outside one */
  private path: Figures | null = null;
  private inBracket = false;
  /** EMF+ comments seen */
  plus = 0;
  /** a SRCAND bitmap waiting for the SRCPAINT that completes a masked picture */
  private pendingMask: { dest: SrcRect; px: Rgb } | null = null;

  constructor(
    /** device pixel to page millimetre, per axis, and the frame's top-left corner in millimetres */
    private readonly mmPerPx: Pt,
    private readonly frame: Pt,
    private readonly heightMm: number,
  ) {
    this.dc = {
      pen: plainPen(BLACK),
      brush: { color: rgb(255, 255, 255) },
      font: stockFont("Arial"),
      textColor: BLACK,
      textAlign: 0,
      mapMode: MM_TEXT,
      windowOrg: { x: 0, y: 0 },
      windowExt: { x: 1, y: 1 },
      viewportOrg: { x: 0, y: 0 },
      viewportExt: { x: 1, y: 1 },
      world: IDENTITY,
      clockwise: false,
      at: { x: 0, y: 0 },
      clip: null,
      miter: 10,
      background: WHITE,
      bkOpaque: true,
    };
  }

  skip(kind: string, n = 1): void {
    this.skipped[kind] = (this.skipped[kind] ?? 0) + n;
  }

  /** A sentence about the file that the reader reads but does not apply, once. */
  note(text: string): void {
    if (!this.notes.includes(text)) this.notes.push(text);
  }

  // ---- mapping ---------------------------------------------------------------------------

  /** Device pixels per page-space unit along x and y, as the mapping mode has them. */
  private scales(): Pt {
    const dc = this.dc;
    const fixed = FIXED_MM[dc.mapMode];
    if (fixed !== undefined) return { x: fixed / this.mmPerPx.x, y: -fixed / this.mmPerPx.y };
    if (dc.mapMode !== MM_ISOTROPIC && dc.mapMode !== MM_ANISOTROPIC) return { x: 1, y: 1 };
    const sx = dc.windowExt.x ? dc.viewportExt.x / dc.windowExt.x : 1;
    const sy = dc.windowExt.y ? dc.viewportExt.y / dc.windowExt.y : 1;
    if (dc.mapMode === MM_ANISOTROPIC) return { x: sx, y: sy };
    const s = Math.min(Math.abs(sx), Math.abs(sy));
    return { x: Math.sign(sx || 1) * s, y: Math.sign(sy || 1) * s };
  }

  /** The whole logical-to-page-millimetre transform (y down), as an Xform. */
  private toMm(): Xform {
    const dc = this.dc;
    const s = this.scales();
    const sx = s.x * this.mmPerPx.x;
    const sy = s.y * this.mmPerPx.y;
    const page: Xform = [
      sx,
      0,
      0,
      sy,
      (dc.viewportOrg.x - dc.windowOrg.x * s.x) * this.mmPerPx.x - this.frame.x,
      (dc.viewportOrg.y - dc.windowOrg.y * s.y) * this.mmPerPx.y - this.frame.y,
    ];
    return compose(dc.world, page);
  }

  /** A logical point in page points (y up from the frame's bottom). */
  pt(x: number, y: number): Pt {
    const m = this.toMm();
    const mx = x * m[0] + y * m[2] + m[4];
    const my = x * m[1] + y * m[3] + m[5];
    return { x: mx * PT_PER_MM, y: (this.heightMm - my) * PT_PER_MM };
  }

  /** A logical length in points (the transform's mean scale). */
  len(n: number): number {
    const m = this.toMm();
    return Math.abs(n) * Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) * PT_PER_MM;
  }

  /** Whether the logical y axis runs up the page (the transform turns the picture over). */
  private yUp(): boolean {
    const m = this.toMm();
    return m[0] * m[3] - m[1] * m[2] < 0;
  }

  /** Whether the transform keeps the axes square to the page, so a picture's box is its outline. */
  private axisAligned(): boolean {
    const m = this.toMm();
    return Math.abs(m[1]) < 1e-9 && Math.abs(m[2]) < 1e-9;
  }

  /** The corners of a logical rectangle, in page points. */
  rectPoints(l: number, t: number, r: number, b: number): Pt[] {
    return [this.pt(l, t), this.pt(r, t), this.pt(r, b), this.pt(l, b)];
  }

  // ---- state -----------------------------------------------------------------------------

  setMapMode(mode: number): void {
    this.dc.mapMode = mode;
  }

  setWindowOrg(p: Pt): void {
    this.dc.windowOrg = p;
  }

  setWindowExt(p: Pt): void {
    if (this.dc.mapMode === MM_ISOTROPIC || this.dc.mapMode === MM_ANISOTROPIC) this.dc.windowExt = p;
  }

  setViewportOrg(p: Pt): void {
    this.dc.viewportOrg = p;
  }

  setViewportExt(p: Pt): void {
    if (this.dc.mapMode === MM_ISOTROPIC || this.dc.mapMode === MM_ANISOTROPIC) this.dc.viewportExt = p;
  }

  scaleExt(viewport: boolean, xn: number, xd: number, yn: number, yd: number): void {
    if (!xd || !yd) return;
    const e = viewport ? this.dc.viewportExt : this.dc.windowExt;
    const next = { x: (e.x * xn) / xd, y: (e.y * yn) / yd };
    if (viewport) this.setViewportExt(next);
    else this.setWindowExt(next);
  }

  setWorld(x: Xform, mode: number | null): void {
    if (mode === null || mode === 4) this.dc.world = x;
    else if (mode === 1) this.dc.world = IDENTITY;
    else if (mode === 2) this.dc.world = compose(x, this.dc.world);
    else if (mode === 3) this.dc.world = compose(this.dc.world, x);
  }

  setTextColor(c: PdfColor): void {
    this.dc.textColor = c;
  }

  setTextAlign(a: number): void {
    this.dc.textAlign = a;
  }

  setArcDirection(d: number): void {
    this.dc.clockwise = d === AD_CLOCKWISE;
  }

  setMiter(limit: number): void {
    this.dc.miter = limit;
  }

  setBackground(c: PdfColor): void {
    this.dc.background = c;
  }

  setBkMode(opaque: boolean): void {
    this.dc.bkOpaque = opaque;
  }

  save(): void {
    this.saved.push({ ...this.dc });
  }

  restore(n: number): void {
    // a negative count goes back that many saves; a positive one to that save
    const keep = n < 0 ? this.saved.length + n : n - 1;
    if (keep < 0 || keep >= this.saved.length) return;
    this.dc = this.saved[keep];
    this.saved.length = keep;
  }

  create(index: number, o: GdiObject): void {
    this.objects.set(index, o);
  }

  delete(index: number): void {
    this.objects.delete(index);
  }

  select(index: number): void {
    const o = index >= STOCK ? STOCK_OBJECTS[index - STOCK] : this.objects.get(index);
    if (!o) return;
    if ("pen" in o) this.dc.pen = o.pen;
    else if ("brush" in o) this.dc.brush = o.brush;
    else if ("font" in o) this.dc.font = o.font;
  }

  /**
   * An embedded EMF (an EMF+ image's metafile, `sub` as readEmf reads it) drawn into the parallelogram from `tl` to `tr` and
   * `bl` (device pixels of this file): its paths, texts and pictures are mapped from its own frame onto it, and its line
   * widths and sizes scaled by the parallelogram's scale. Pictures that the parallelogram turns or mirrors are left out and
   * counted. The outer clip is not applied to them.
   */
  placeMetafile(sub: EmfPage, tl: Pt, tr: Pt, bl: Pt): void {
    const A = this.pt(tl.x, tl.y);
    const B = this.pt(tr.x, tr.y);
    const C = this.pt(bl.x, bl.y);
    const W = sub.width;
    const H = sub.height;
    if (!(W > 0 && H > 0)) return;
    // a metafile that draws nothing (its records do not walk to the end, or it only holds images) is counted as embedded
    if (sub.paths.length + sub.texts.length + sub.pictures.length === 0) {
      this.skip("embedded metafiles");
      return;
    }
    // the sub-page's point (x, y), y up from its bottom left: its top left is at A, its top right at B, its bottom left at C
    const ax = (B.x - A.x) / W;
    const ay = (B.y - A.y) / W;
    const bx = (C.x - A.x) / H;
    const by = (C.y - A.y) / H;
    const map = (q: Pt): Pt => ({ x: A.x + q.x * ax + (H - q.y) * bx, y: A.y + q.x * ay + (H - q.y) * by });
    const scale = Math.sqrt(Math.abs(ax * by - ay * bx));
    for (const path of sub.paths) {
      this.paths.push({ ...path, subpaths: path.subpaths.map((sp) => ({ ...sp, points: sp.points.map(map) })), width: path.width * scale, dashes: path.dashes.map((d) => d * scale) });
    }
    for (const t of sub.texts) this.texts.push({ ...t, at: map(t.at), size: t.size * scale });
    const upright = Math.abs(ay) < 1e-9 && Math.abs(bx) < 1e-9 && ax > 0 && by < 0;
    for (const pic of sub.pictures) {
      if (!upright) {
        this.skip("rotated pictures");
        continue;
      }
      const p0 = map({ x: pic.x0, y: pic.y0 });
      const p1 = map({ x: pic.x1, y: pic.y1 });
      this.pictures.push({ ...pic, x0: Math.min(p0.x, p1.x), y0: Math.min(p0.y, p1.y), x1: Math.max(p0.x, p1.x), y1: Math.max(p0.y, p1.y), over: this.paths.length });
    }
    for (const [kind, n] of Object.entries(sub.skipped)) this.skip(kind, n);
    for (const note of sub.notes) this.note(note);
  }

  // ---- clipping --------------------------------------------------------------------------

  /** Combines the clip with a region in page points, by GDI's mode for it. */
  clipWith(shape: Region, mode: number): void {
    this.dc.clip = combine(this.dc.clip, opOf(mode), shape);
  }

  /** IntersectClipRect and ExcludeClipRect: the logical rectangle, combined with the clip (AND or DIFF). */
  clipRect(l: number, t: number, r: number, b: number, mode: number): void {
    const shape = rectRegion(this.rectPoints(l, t, r, b));
    this.clipWith(shape, mode);
  }

  /** ExtSelectClipRgn with the rectangles of a region: their union, combined by the mode; no rectangles and RGN_COPY clears the clip. */
  clipRects(rects: readonly (readonly Pt[])[], mode: number): void {
    if (rects.length === 0) {
      if (mode === RGN_COPY) this.dc.clip = null;
      return;
    }
    this.clipWith(rectsRegion(rects), mode);
  }

  /** The clip in force, in page points, for an EMF+ state that saves and restores it (null when nothing clips). */
  getClip(): Region | null {
    return this.dc.clip;
  }

  /** Sets the clip in force (page points, or null for none), as an EMF+ state's restore does. */
  setClip(r: Region | null): void {
    this.dc.clip = r;
  }

  /** OffsetClipRgn: the clip moved by a logical offset. */
  offsetClip(dx: number, dy: number): void {
    if (!this.dc.clip) return;
    const o = this.pt(0, 0);
    const d = this.pt(dx, dy);
    this.dc.clip = moveRegion(this.dc.clip, d.x - o.x, d.y - o.y);
  }

  /** SelectClipPath: the bracket's figures, combined with the clip by the mode. */
  clipPath(mode: number): void {
    const f = this.path;
    this.path = null;
    this.inBracket = false;
    if (!f) return;
    this.clipWith(pathRegion(f.take().map((s) => s.points)), mode);
  }

  /** Whether a text's box can show through the clip (and any rectangle it is clipped to); a crossing one is drawn whole. */
  private textShows(box: readonly Pt[], clipTo: readonly Pt[] | null): boolean {
    const b = bboxOf(box);
    if (clipTo) {
      const c = bboxOf(clipTo);
      if (!overlaps(b, c)) return false;
    }
    if (this.dc.clip) {
      const cb = regionBox(this.dc.clip);
      if (!cb || !overlaps(b, cb)) return false;
      if (b.x0 < cb.x0 || b.y0 < cb.y0 || b.x1 > cb.x1 || b.y1 > cb.y1) {
        this.note("Text that a clip crosses is drawn whole.");
      }
    }
    return true;
  }

  // ---- drawing ---------------------------------------------------------------------------

  /** Figures to add to: the path bracket's, or ones drawn at once. */
  private figures(): Figures {
    return this.inBracket && this.path ? this.path : new Figures();
  }

  /** Draws `f` at once unless a path bracket takes it: filled (and outlined) or only outlined. */
  private draw(f: Figures, filled: boolean): void {
    if (this.inBracket) return;
    this.paint(f.take(), filled, true);
  }

  /**
   * Paints figures with the pen and brush in force, cut to the clip. Without a clip the fill and the
   * outline are one path; with one, the fill is cut to closed rings and the outline to the lines inside.
   */
  private paint(subpaths: PdfSubpath[], fill: boolean, stroke: boolean): void {
    if (subpaths.length === 0) return;
    const pen = stroke ? this.dc.pen : null;
    const brush = this.dc.brush;
    const hatch = fill ? brush.hatch : undefined;
    if (hatch !== undefined && brush.color) this.hatchFill(subpaths, hatch, brush.color);
    const fillColor = fill && hatch === undefined ? brush.color : null;
    const strokeColor = pen?.color ?? null;
    if (!fillColor && !strokeColor) return;
    const width = pen && pen.width !== null ? this.len(pen.width) : 0;
    const outline = {
      width,
      dashes: pen ? pdfDashes(pen.dashes.map((v) => this.len(v))) : [],
      cap: pen?.cap ?? 0,
      join: pen?.join ?? 0,
      miter: this.dc.miter,
    };
    const clip = this.dc.clip;
    if (!clip) {
      this.paths.push({ subpaths: fill ? subpaths.map((s) => ({ points: s.points, closed: true })) : subpaths, stroke: strokeColor, fill: fillColor, ...outline });
      return;
    }
    if (fillColor) {
      const rings = subpaths.flatMap((s) => clipFill(s.points, clip));
      if (rings.length > 0) this.paths.push({ subpaths: rings, stroke: null, fill: fillColor, width: 0, dashes: [], cap: 0, join: 0, miter: 10 });
    }
    if (strokeColor) {
      const lines = subpaths.flatMap((s) => clipStroke(s.points, fill ? true : s.closed, clip));
      if (lines.length > 0) this.paths.push({ subpaths: lines, stroke: strokeColor, fill: null, ...outline });
    }
  }

  /**
   * A hatched brush's fill: the background behind it when the mode is opaque, then the brush's lines
   * (one device pixel wide, eight pixels apart) cut to the shape and the clip. The lines are drawn in
   * page space, as GDI draws hatches in device space.
   */
  private hatchFill(subpaths: PdfSubpath[], style: number, colour: PdfColor): void {
    const shape = pathRegion(subpaths.map((s) => s.points));
    const area = combine(this.dc.clip, "and", shape);
    const box = area ? regionBox(area) : null;
    if (!area || !box) return;
    const families = HATCH_FAMILIES[style];
    if (!families) {
      this.skip("hatched or patterned fills");
      return;
    }
    if (this.dc.bkOpaque) this.pushRegion(area, this.dc.background);
    // one device pixel in points, and the spacing of the lines: eight pixels across
    const px = ((this.mmPerPx.x + this.mmPerPx.y) / 2) * PT_PER_MM;
    const gap = 8 * px;
    const span = { x0: box.x0 - 1, x1: box.x1 + 1, y0: box.y0 - 1, y1: box.y1 + 1 };
    for (const family of families) {
      // the lines are y = c (h), x = c (v), y = x + c (/) and y = c - x (\); across a diagonal the gap is the perpendicular one
      const diagonal = family !== "h" && family !== "v";
      const step = diagonal ? gap * Math.SQRT2 : gap;
      const [lo, hi] =
        family === "h" ? [span.y0, span.y1] : family === "v" ? [span.x0, span.x1] : family === "/" ? [span.y0 - span.x1, span.y1 - span.x0] : [span.y0 + span.x0, span.y1 + span.x1];
      if ((hi - lo) / step > MAX_HATCH_LINES) {
        this.skip("hatch lines too dense");
        continue;
      }
      const lines: PdfSubpath[] = [];
      for (let c = Math.floor(lo / step) * step; c <= hi; c += step) {
        const seg: Pt[] =
          family === "h"
            ? [{ x: span.x0, y: c }, { x: span.x1, y: c }]
            : family === "v"
              ? [{ x: c, y: span.y0 }, { x: c, y: span.y1 }]
              : family === "/"
                ? [{ x: span.x0, y: span.x0 + c }, { x: span.x1, y: span.x1 + c }]
                : [{ x: span.x0, y: c - span.x0 }, { x: span.x1, y: c - span.x1 }];
        lines.push(...clipStroke(seg, false, area));
      }
      if (lines.length > 0) this.paths.push({ subpaths: lines, stroke: colour, fill: null, width: px, dashes: [], cap: 0, join: 0, miter: 10 });
    }
  }

  /** A region filled with a colour, as one path with no outline. */
  private pushRegion(r: Region, colour: PdfColor): void {
    const subs: PdfSubpath[] = r.flatMap((poly) => poly.map((ring) => ({ points: ring.slice(0, -1).map(([x, y]) => ({ x, y })), closed: true })));
    if (subs.length > 0) this.paths.push({ subpaths: subs, stroke: null, fill: colour, width: 0, dashes: [], cap: 0, join: 0, miter: 10 });
  }

  /**
   * GradientFill of a rectangle: striped in bands from the colour at one vertex to the colour at the
   * other, across the rectangle (or down it, when `vertical`). The bands are cut to the clip.
   */
  gradientRect(a: GradientVertex, b: GradientVertex, vertical: boolean): void {
    const extent = vertical ? Math.abs(this.pt(a.x, a.y).y - this.pt(a.x, b.y).y) : Math.abs(this.pt(a.x, a.y).x - this.pt(b.x, a.y).x);
    const bands = Math.max(1, Math.min(MAX_GRADIENT_BANDS, Math.round(extent / 2)));
    for (let k = 0; k < bands; k++) {
      const t0 = k / bands;
      const t1 = (k + 1) / bands;
      const colour = mix(a.c, b.c, (t0 + t1) / 2);
      const rectPts = vertical
        ? this.rectPoints(a.x, a.y + (b.y - a.y) * t0, b.x, a.y + (b.y - a.y) * t1)
        : this.rectPoints(a.x + (b.x - a.x) * t0, a.y, a.x + (b.x - a.x) * t1, b.y);
      this.fillWith(rectPts, colour);
    }
  }

  /** GradientFill of a triangle: one flat fill in its vertices' average colour. */
  gradientTriangle(vs: readonly GradientVertex[]): void {
    const avg = mix(mix(vs[0].c, vs[1].c, 0.5), vs[2].c, 1 / 3);
    this.fillWith(
      vs.map((v) => this.pt(v.x, v.y)),
      avg,
    );
  }

  /** A closed polygon filled with a colour, cut to the clip. */
  private fillWith(points: Pt[], colour: PdfColor): void {
    const subs = this.dc.clip ? clipFill(points, this.dc.clip) : [{ points, closed: true }];
    if (subs.length > 0) this.paths.push({ subpaths: subs, stroke: null, fill: colour, width: 0, dashes: [], cap: 0, join: 0, miter: 10 });
  }

  /** A rectangle filled as a raster operation with no bitmap does: with the brush (PATCOPY), or black or white. */
  fillRop(d: SrcRect, rop: number): void {
    const points = this.rectPoints(d.x, d.y, d.x + d.w, d.y + d.h);
    if (rop === PATCOPY) this.paint([{ points, closed: true }], true, false);
    else this.fillWith(points, rop === BLACKNESS ? BLACK : WHITE);
  }

  /** A filled rectangle of the background colour (opaque text), cut to the clip. */
  fillBox(l: number, t: number, r: number, b: number): void {
    const points = this.rectPoints(l, t, r, b);
    const subs = this.dc.clip ? clipFill(points, this.dc.clip) : [{ points, closed: true }];
    if (subs.length > 0) this.paths.push({ subpaths: subs, stroke: null, fill: this.dc.background, width: 0, dashes: [], cap: 0, join: 0, miter: 10 });
  }

  /** Paints figures with the given brush and pen (an EMF+ object's, not the device context's), cut to the clip. */
  drawWith(subpaths: PdfSubpath[], brush: Brush | null, pen: Pen | null): void {
    const before = { pen: this.dc.pen, brush: this.dc.brush };
    this.dc.pen = pen ?? plainPen(null);
    this.dc.brush = brush ?? { color: null };
    this.paint(subpaths, brush !== null && brush.color !== null, pen !== null && pen.color !== null);
    this.dc.pen = before.pen;
    this.dc.brush = before.brush;
  }

  /**
   * Text in the given colour and font (an EMF+ string), at the point `ref` (in device pixels) as `align` places it:
   * a TA_ horizontal and vertical alignment, as the GDI text records have them.
   */
  textWith(ref: Pt, text: string, colour: PdfColor, font: Font, align = 0): void {
    const before = { font: this.dc.font, colour: this.dc.textColor, align: this.dc.textAlign };
    this.dc.font = font;
    this.dc.textColor = colour;
    this.dc.textAlign = align;
    this.text(ref, text, null, null);
    this.dc.font = before.font;
    this.dc.textColor = before.colour;
    this.dc.textAlign = before.align;
  }

  moveTo(p: Pt): void {
    this.dc.at = p;
    if (this.inBracket) this.path?.move(this.pt(p.x, p.y));
  }

  lineTo(p: Pt): void {
    const f = this.figures();
    f.line(this.pt(p.x, p.y), this.pt(this.dc.at.x, this.dc.at.y));
    this.dc.at = p;
    this.draw(f, false);
  }

  /** Polygon, Polyline, PolyBezier and their -To forms: `closed` ones fill, `to` ones start from the current position. */
  poly(pts: readonly Pt[], opts: { closed: boolean; bezier: boolean; to: boolean }): void {
    if (pts.length === 0) return;
    const f = this.figures();
    const start = opts.to ? this.dc.at : pts[0];
    const rest = opts.to ? pts : pts.slice(1);
    if (opts.to) {
      if (!this.inBracket) f.move(this.pt(start.x, start.y));
    } else f.move(this.pt(start.x, start.y));
    const from = this.pt(start.x, start.y);
    if (opts.bezier) {
      let p0 = start;
      for (let i = 0; i + 2 < rest.length; i += 3) {
        const [c1, c2, p3] = [rest[i], rest[i + 1], rest[i + 2]];
        for (let k = 1; k <= BEZIER_STEPS; k++) {
          const t = k / BEZIER_STEPS;
          const u = 1 - t;
          const x = u * u * u * p0.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * p3.x;
          const y = u * u * u * p0.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * p3.y;
          f.line(this.pt(x, y), from);
        }
        p0 = p3;
      }
    } else {
      for (const p of rest) f.line(this.pt(p.x, p.y), from);
    }
    if (opts.to || this.inBracket) this.dc.at = rest[rest.length - 1] ?? this.dc.at;
    if (opts.closed) f.close();
    this.draw(f, opts.closed);
  }

  /** PolyPolygon and PolyPolyline: each run of points its own figure, one shape. */
  polyPoly(runs: readonly (readonly Pt[])[], closed: boolean): void {
    const f = this.figures();
    for (const run of runs) {
      if (run.length < 2) continue;
      f.move(this.pt(run[0].x, run[0].y));
      const from = this.pt(run[0].x, run[0].y);
      for (const p of run.slice(1)) f.line(this.pt(p.x, p.y), from);
      if (closed) f.close();
      else f.end();
    }
    this.draw(f, closed);
  }

  /** Points round the ellipse in box `b` from angle t0 through `sweep` (radians, logical, y as stored). */
  private ellipsePts(b: { l: number; t: number; r: number; btm: number }, t0: number, sweep: number): Pt[] {
    const cx = (b.l + b.r) / 2;
    const cy = (b.t + b.btm) / 2;
    const rx = Math.abs(b.r - b.l) / 2;
    const ry = Math.abs(b.btm - b.t) / 2;
    const n = Math.max(2, Math.ceil((Math.abs(sweep) / (2 * Math.PI)) * ELLIPSE_STEPS));
    const out: Pt[] = [];
    for (let i = 0; i <= n; i++) {
      const t = t0 + (sweep * i) / n;
      out.push({ x: cx + rx * Math.cos(t), y: cy + ry * Math.sin(t) });
    }
    return out;
  }

  ellipse(b: { l: number; t: number; r: number; btm: number }): void {
    const pts = this.ellipsePts(b, 0, 2 * Math.PI);
    pts.pop();
    this.poly(pts, { closed: true, bezier: false, to: false });
  }

  rectangle(b: { l: number; t: number; r: number; btm: number }): void {
    this.poly(
      [
        { x: b.l, y: b.t },
        { x: b.r, y: b.t },
        { x: b.r, y: b.btm },
        { x: b.l, y: b.btm },
      ],
      { closed: true, bezier: false, to: false },
    );
  }

  roundRect(b: { l: number; t: number; r: number; btm: number }, cw: number, ch: number): void {
    const [l, r] = [Math.min(b.l, b.r), Math.max(b.l, b.r)];
    const [t, btm] = [Math.min(b.t, b.btm), Math.max(b.t, b.btm)];
    const rx = Math.min(Math.abs(cw) / 2, (r - l) / 2);
    const ry = Math.min(Math.abs(ch) / 2, (btm - t) / 2);
    const corner = (cx: number, cy: number, from: number): Pt[] =>
      this.ellipsePts({ l: cx - rx, t: cy - ry, r: cx + rx, btm: cy + ry }, from, Math.PI / 2);
    const pts = [...corner(r - rx, t + ry, -Math.PI / 2), ...corner(r - rx, btm - ry, 0), ...corner(l + rx, btm - ry, Math.PI / 2), ...corner(l + rx, t + ry, Math.PI)];
    this.poly(pts, { closed: true, bezier: false, to: false });
  }

  /**
   * Arc, ArcTo, Chord and Pie: the ellipse in box `b` from the ray through `start` to the ray
   * through `end`, the way the arc direction says as the picture shows it.
   */
  arc(b: { l: number; t: number; r: number; btm: number }, start: Pt, end: Pt, kind: "arc" | "arcto" | "chord" | "pie"): void {
    const cx = (b.l + b.r) / 2;
    const cy = (b.t + b.btm) / 2;
    const rx = Math.abs(b.r - b.l) / 2 || 1;
    const ry = Math.abs(b.btm - b.t) / 2 || 1;
    const a0 = Math.atan2((start.y - cy) / ry, (start.x - cx) / rx);
    let a1 = Math.atan2((end.y - cy) / ry, (end.x - cx) / rx);
    // anticlockwise as shown runs against the logical angle where y runs down the page
    const decreasing = this.dc.clockwise === this.yUp();
    if (decreasing) {
      while (a1 >= a0) a1 -= 2 * Math.PI;
    } else {
      while (a1 <= a0) a1 += 2 * Math.PI;
    }
    const pts = this.ellipsePts(b, a0, a1 - a0);
    if (kind === "pie") pts.push({ x: cx, y: cy });
    if (kind === "arcto") {
      this.poly(pts, { closed: false, bezier: false, to: true });
      return;
    }
    this.poly(pts, { closed: kind !== "arc", bezier: false, to: false });
  }

  angleArc(c: Pt, radius: number, startDeg: number, sweepDeg: number): void {
    const pts: Pt[] = [];
    const n = Math.min(MAX_ARC_STEPS, Math.max(2, Math.ceil((Math.abs(sweepDeg) / 360) * ELLIPSE_STEPS)));
    // its angles run anticlockwise as the picture shows them
    const sign = this.yUp() ? 1 : -1;
    for (let i = 0; i <= n; i++) {
      const a = ((startDeg + (sweepDeg * i) / n) * Math.PI) / 180;
      pts.push({ x: c.x + radius * Math.cos(a), y: c.y + sign * radius * Math.sin(a) });
    }
    this.poly(pts, { closed: false, bezier: false, to: true });
  }

  /** PolyDraw: each point a move, a line, a Bézier's or a figure's close. */
  polyDraw(pts: readonly Pt[], types: readonly number[]): void {
    const f = this.figures();
    let at = this.dc.at;
    for (let i = 0; i < pts.length; i++) {
      const kind = types[i] & 6;
      if (kind === 6) {
        f.move(this.pt(pts[i].x, pts[i].y));
        at = pts[i];
      } else if (kind === 4 && i + 2 < pts.length) {
        const [c1, c2, p3] = [pts[i], pts[i + 1], pts[i + 2]];
        for (let k = 1; k <= BEZIER_STEPS; k++) {
          const t = k / BEZIER_STEPS;
          const u = 1 - t;
          f.line(
            this.pt(
              u * u * u * at.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * p3.x,
              u * u * u * at.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * p3.y,
            ),
            this.pt(at.x, at.y),
          );
        }
        at = p3;
        if (types[i + 2] & 1) f.close();
        i += 2;
      } else {
        f.line(this.pt(pts[i].x, pts[i].y), this.pt(at.x, at.y));
        at = pts[i];
        if (types[i] & 1) f.close();
      }
    }
    this.dc.at = at;
    this.draw(f, false);
  }

  beginPath(): void {
    this.path = new Figures();
    this.inBracket = true;
  }

  endPath(): void {
    this.inBracket = false;
  }

  abortPath(): void {
    this.path = null;
    this.inBracket = false;
  }

  closeFigure(): void {
    if (this.inBracket) this.path?.close();
  }

  /** FillPath, StrokePath, StrokeAndFillPath: the bracket's figures drawn, then gone. */
  usePath(fill: boolean, stroke: boolean): void {
    const f = this.path;
    this.path = null;
    this.inBracket = false;
    if (f) this.paint(f.take(), fill, stroke);
  }

  // ---- pens and fonts -------------------------------------------------------------------

  /** An EXTCREATEPEN's pen: its style, width, brush, colour and (for a user style) its dash entries. */
  extPen(style: number, width: number, brushStyle: number, colour: PdfColor, entries: readonly number[]): GdiObject {
    const none = (style & PS_STYLE_MASK) === PS_NULL || brushStyle === BS_NULL;
    if (!none && brushStyle !== BS_SOLID) this.skip("patterned lines");
    const geometric = (style & PS_TYPE_MASK) === PS_GEOMETRIC;
    const dashes = none ? [] : (style & PS_STYLE_MASK) === PS_USERSTYLE ? entries : (PREDEFINED_DASHES[style & PS_STYLE_MASK] ?? []);
    return { pen: { color: none ? null : colour, width: geometric && width > 0 ? width : null, dashes, cap: capOf(style), join: joinOf(style) } };
  }

  // ---- text and bitmaps -------------------------------------------------------------------

  /** ExtTextOut: `text` at the logical `ref` (or the current position), as the text alignment places it; `clipTo` is the rectangle it is clipped to (ETO_CLIPPED), in page points. */
  text(ref: Pt, text: string, advance: number | null, clipTo: readonly Pt[] | null): void {
    if (!text) return;
    const dc = this.dc;
    const at = dc.textAlign & TA_UPDATECP ? dc.at : ref;
    const h = dc.font.height;
    const em = this.len(h < 0 ? -h : h * EM_PER_CELL) || 12;
    // the baseline's way across the page, from the escapement, the logical y and the world transform
    const e = (dc.font.escapement / 10) * (Math.PI / 180);
    const up = this.yUp();
    const a = this.pt(at.x, at.y);
    const b = this.pt(at.x + Math.cos(e) * 100, at.y + (up ? 1 : -1) * Math.sin(e) * 100);
    const d = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const u = { x: (b.x - a.x) / d, y: (b.y - a.y) / d };
    const n = { x: -u.y, y: u.x };
    const width = advance !== null ? this.len(advance) : helveticaWidth(text, dc.font.bold) * em;
    const h0 = dc.textAlign & TA_HMASK;
    const along = h0 === TA_CENTER ? -width / 2 : h0 === TA_RIGHT ? -width : 0;
    const v0 = dc.textAlign & TA_VMASK;
    const across = v0 === TA_BASELINE ? 0 : v0 === TA_BOTTOM ? DESCENT * em : -ASCENT * em;
    const start = { x: a.x + u.x * along + n.x * across, y: a.y + u.y * along + n.y * across };
    if (dc.textAlign & TA_UPDATECP && advance !== null) dc.at = { x: dc.at.x + advance, y: dc.at.y };
    // the text's box: along the baseline and one em across
    const end = { x: start.x + u.x * width, y: start.y + u.y * width };
    const box = [start, end, { x: end.x + n.x * em, y: end.y + n.y * em }, { x: start.x + n.x * em, y: start.y + n.y * em }];
    if (!this.textShows(box, clipTo)) return;
    this.texts.push({ at: start, angle: (Math.atan2(u.y, u.x) * 180) / Math.PI, size: em, text, color: dc.textColor, face: dc.font.face, bold: dc.font.bold, italic: dc.font.italic });
  }

  /**
   * A picture the file holds already encoded (a PNG or a JPEG, `width` by `height` pixels), drawn into the logical
   * rectangle from (l, t) to (r, b) and placed as placePicture places one. It is cut to the clip only when the clip's box
   * holds it whole; a mirrored one, or one that a clip cuts, is left out and counted.
   */
  placeEncoded(l: number, t: number, r: number, b: number, mime: "image/png" | "image/jpeg", bytes: Uint8Array, width: number, height: number): void {
    if (!this.axisAligned()) {
      this.skip("rotated pictures");
      return;
    }
    if (r < l || b < t) {
      this.skip("mirrored pictures");
      return;
    }
    const a = this.pt(l, t);
    const z = this.pt(r, b);
    const box = { x0: Math.min(a.x, z.x), y0: Math.min(a.y, z.y), x1: Math.max(a.x, z.x), y1: Math.max(a.y, z.y) };
    if (!(box.x1 > box.x0 && box.y1 > box.y0)) return;
    if (this.dc.clip) {
      const cb = regionBox(this.dc.clip);
      if (!cb || cb.x0 > box.x0 || cb.y0 > box.y0 || cb.x1 < box.x1 || cb.y1 < box.y1) {
        this.skip("pictures cut by a clip");
        return;
      }
    }
    this.pictures.push({ x0: box.x0, y0: box.y0, x1: box.x1, y1: box.y1, mime, bytes, width, height, over: this.paths.length });
  }

  /** Whether two logical rectangles are the same box. */
  private static sameBox(a: SrcRect, b: SrcRect): boolean {
    return a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;
  }

  /**
   * A bitmap record that copies its DIB (`dib`, null when the record has none in the file) into `dest`
   * from `src`. A plain copy (SRCCOPY) draws the picture. SRCAND puts its bitmap aside as a mask, and
   * the SRCPAINT that comes next over the same box draws the picture cut by that mask: a logo's mask
   * is dark where the picture shows, so the dark pixels are opaque. Other raster operations are counted.
   */
  bitmap(bytes: Uint8Array, dest: SrcRect, src: SrcRect, dib: Dib | null, rop: number, usage: number): void {
    if (!dib) {
      this.skip("pictures");
      return;
    }
    const px = readDib(bytes, dib.bmi, dib.bmiSize, dib.bits, dib.bitsSize, src, usage);
    if (typeof px === "string") {
      this.pendingMask = null;
      this.skip(`bitmaps not read: ${px}`);
      return;
    }
    const mask = this.pendingMask;
    this.pendingMask = null;
    if (rop === SRCAND) {
      this.pendingMask = { dest, px };
      return;
    }
    if (rop === SRCPAINT) {
      if (mask && Player.sameBox(mask.dest, dest)) this.placePicture(dest, px, maskAlpha(mask.px, px.width, px.height, dark));
      else this.skip("bitmap raster operations");
      return;
    }
    if (rop === SRCCOPY) this.placePicture(dest, px);
    else this.skip("bitmap raster operations");
  }

  /**
   * MaskBlt: the colour bitmap `colour` drawn into `dest` where the monochrome mask `mask` (read from
   * `maskSrc`) is dark, the way a mask's dark pixels make a picture's opaque parts.
   */
  maskedBitmap(bytes: Uint8Array, dest: SrcRect, src: SrcRect, colour: Dib | null, maskSrc: SrcRect, mask: Dib | null, usage: number): void {
    if (!colour) {
      this.skip("pictures");
      return;
    }
    const px = readDib(bytes, colour.bmi, colour.bmiSize, colour.bits, colour.bitsSize, src, usage);
    if (typeof px === "string") {
      this.skip(`bitmaps not read: ${px}`);
      return;
    }
    // a MaskBlt with no mask copies its colour bitmap, as BitBlt does
    if (!mask) {
      this.placePicture(dest, px);
      return;
    }
    const m = readDib(bytes, mask.bmi, mask.bmiSize, mask.bits, mask.bitsSize, maskSrc, 0);
    if (typeof m === "string") {
      this.skip(`bitmaps not read: ${m}`);
      return;
    }
    this.placePicture(dest, px, maskAlpha(m, px.width, px.height, dark));
  }

  /** TransparentBlt: the picture drawn into `dest`, with the pixels of the colour `key` (a COLORREF) see-through. */
  keyedBitmap(bytes: Uint8Array, dest: SrcRect, src: SrcRect, dib: Dib | null, usage: number, key: number): void {
    if (!dib) {
      this.skip("pictures");
      return;
    }
    const px = readDib(bytes, dib.bmi, dib.bmiSize, dib.bits, dib.bitsSize, src, usage);
    if (typeof px === "string") {
      this.skip(`bitmaps not read: ${px}`);
      return;
    }
    const [kr, kg, kb] = [key & 0xff, (key >>> 8) & 0xff, (key >>> 16) & 0xff];
    this.placePicture(dest, px, maskAlpha(px, px.width, px.height, (r, g, b) => r !== kr || g !== kg || b !== kb));
  }

  /** OffsetWindowOrg and OffsetViewportOrg: the origin moved by a logical offset. */
  offsetOrg(viewport: boolean, dx: number, dy: number): void {
    const o = viewport ? this.dc.viewportOrg : this.dc.windowOrg;
    if (viewport) this.dc.viewportOrg = { x: o.x + dx, y: o.y + dy };
    else this.dc.windowOrg = { x: o.x + dx, y: o.y + dy };
  }

  /**
   * A bitmap drawn into the logical rectangle `dest` (a negative width or height mirrors it), from the
   * source rectangle `src` of the DIB `dib` (read as top-down pixels). The picture is placed in page
   * points, cut to the clip, with its pixels turned to match.
   */
  placePicture(dest: SrcRect, px: Rgb, alpha?: Uint8Array): void {
    if (!this.axisAligned()) {
      // under a turned world transform the box is a parallelogram on the page: redrawn at its angle, as a PLGBLT's is
      this.placeTurned({ x: dest.x, y: dest.y }, { x: dest.x + dest.w, y: dest.y }, { x: dest.x, y: dest.y + dest.h }, px, alpha);
      return;
    }
    // the first row and column of the picture start at the corner `a`
    const a = this.pt(dest.x, dest.y);
    const b = this.pt(dest.x + dest.w, dest.y + dest.h);
    const box = { x0: Math.min(a.x, b.x), y0: Math.min(a.y, b.y), x1: Math.max(a.x, b.x), y1: Math.max(a.y, b.y) };
    if (!(box.x1 > box.x0 && box.y1 > box.y0)) return;
    let vis = box;
    if (this.dc.clip) {
      const cb = regionBox(this.dc.clip);
      if (!cb) return;
      vis = { x0: Math.max(box.x0, cb.x0), y0: Math.max(box.y0, cb.y0), x1: Math.min(box.x1, cb.x1), y1: Math.min(box.y1, cb.y1) };
      if (!(vis.x1 > vis.x0 && vis.y1 > vis.y0)) return;
      if (!isRectangle(this.dc.clip)) this.note("A picture under a clip that isn't a rectangle is cut to the clip's box.");
    }
    // the picture's first column is at the left unless `a` is on the right, and its first row at the top unless `a` is below
    const flipX = a.x > b.x;
    const flipY = a.y < b.y;
    const W = box.x1 - box.x0;
    const H = box.y1 - box.y0;
    const c0 = Math.max(0, Math.floor(((vis.x0 - box.x0) / W) * px.width + 1e-6));
    const c1 = Math.min(px.width, Math.ceil(((vis.x1 - box.x0) / W) * px.width - 1e-6));
    const r0 = Math.max(0, Math.floor(((box.y1 - vis.y1) / H) * px.height + 1e-6));
    const r1 = Math.min(px.height, Math.ceil(((box.y1 - vis.y0) / H) * px.height - 1e-6));
    const w = c1 - c0;
    const h = r1 - r0;
    if (w <= 0 || h <= 0) return;
    const out = new Uint8Array(w * h * 3);
    const cut = alpha ? new Uint8Array(w * h) : null;
    for (let r = 0; r < h; r++) {
      const sr = flipY ? px.height - 1 - (r0 + r) : r0 + r;
      for (let c = 0; c < w; c++) {
        const sc = flipX ? px.width - 1 - (c0 + c) : c0 + c;
        const pixel = sr * px.width + sc;
        const to = (r * w + c) * 3;
        out[to] = px.rgb[pixel * 3];
        out[to + 1] = px.rgb[pixel * 3 + 1];
        out[to + 2] = px.rgb[pixel * 3 + 2];
        if (cut && alpha) cut[r * w + c] = alpha[pixel];
      }
    }
    this.pictures.push({
      x0: vis.x0,
      y0: vis.y0,
      x1: vis.x1,
      y1: vis.y1,
      mime: "image/png",
      bytes: pngRgb(w, h, out),
      width: w,
      height: h,
      over: this.paths.length,
      ...(cut ? { alpha: { width: w, height: h, bytes: cut } } : {}),
    });
  }

  /**
   * PlgBlt into a turned parallelogram: the source rectangle `src` of the DIB, its top left, top right and bottom left
   * mapped to the logical points `a`, `b` and `c` (the three points of the record), placed by placeTurned.
   */
  turnedBitmap(bytes: Uint8Array, a: Pt, b: Pt, c: Pt, src: SrcRect, dib: Dib | null, usage: number): void {
    if (!dib) {
      this.skip("pictures");
      return;
    }
    const px = readDib(bytes, dib.bmi, dib.bmiSize, dib.bits, dib.bitsSize, src, usage);
    if (typeof px === "string") {
      this.skip(`bitmaps not read: ${px}`);
      return;
    }
    this.placeTurned(a, b, c, px);
  }

  /**
   * Pixels (`px`, top-down rows, with an optional alpha plane) whose first row runs from the logical point `a` to `b`
   * and whose first column runs from `a` to `c`, on a parallelogram of the page: redrawn as a PNG on the axis box of its
   * corners, cut to the clip's box, by pictureRaster.ts's drawPicture (the way the app redraws a turned DXF picture);
   * what lies outside the parallelogram is see-through.
   */
  placeTurned(a: Pt, b: Pt, c: Pt, px: Rgb, alpha?: Uint8Array): void {
    const pa = this.pt(a.x, a.y);
    const pb = this.pt(b.x, b.y);
    const pc = this.pt(c.x, c.y);
    // the corners in the order pictureFit.ts takes them: the picture's bottom left (its lower left at c), bottom right
    // (the fourth corner of the parallelogram), top right (b) and top left (a)
    const corners: Pt[] = [pc, { x: pb.x + pc.x - pa.x, y: pb.y + pc.y - pa.y }, pb, pa];
    let clip: Pt[] | null = null;
    if (this.dc.clip) {
      const cb = regionBox(this.dc.clip);
      if (!cb) return;
      if (!isRectangle(this.dc.clip)) this.note("A picture under a clip that isn't a rectangle is cut to the clip's box.");
      clip = [
        { x: cb.x0, y: cb.y0 },
        { x: cb.x1, y: cb.y0 },
        { x: cb.x1, y: cb.y1 },
        { x: cb.x0, y: cb.y1 },
      ];
    }
    const shown = pictureShow(corners, clip);
    if (shown === "clipped away") return;
    const decoded: DecodedPicture = { width: px.width, height: px.height, rgba: rgbaOf(px, alpha) };
    const drawn = drawPicture(decoded, corners, clip);
    if (!drawn) return;
    this.pictures.push({
      x0: shown.x0,
      y0: shown.y0,
      x1: shown.x1,
      y1: shown.y1,
      mime: "image/png",
      bytes: drawn.bytes,
      width: drawn.width,
      height: drawn.height,
      over: this.paths.length,
    });
  }
}

/** A DIB's pixels as RGBA (opaque, or see-through where `alpha` says), the input a redrawn picture is drawn from. */
function rgbaOf(px: Rgb, alpha?: Uint8Array): Uint8Array {
  const out = new Uint8Array(px.width * px.height * 4);
  for (let i = 0; i < px.width * px.height; i++) {
    out[4 * i] = px.rgb[3 * i];
    out[4 * i + 1] = px.rgb[3 * i + 1];
    out[4 * i + 2] = px.rgb[3 * i + 2];
    out[4 * i + 3] = alpha ? alpha[i] : 255;
  }
  return out;
}

/** A pixel is dark (opaque in a mask): its channels' mean is under half. */
function dark(r: number, g: number, b: number): boolean {
  return r + g + b < 384;
}

/** A gradient's vertex: a logical point and its colour. */
interface GradientVertex {
  readonly x: number;
  readonly y: number;
  readonly c: PdfColor;
}

/** A colour part way from `a` to `b` (t from 0 to 1). */
function mix(a: PdfColor, b: PdfColor, t: number): PdfColor {
  return { r: a.r + (b.r - a.r) * t, g: a.g + (b.g - a.g) * t, b: a.b + (b.b - a.b) * t };
}

/** The bounding box of points. */
function bboxOf(points: readonly Pt[]): { x0: number; y0: number; x1: number; y1: number } {
  return {
    x0: Math.min(...points.map((p) => p.x)),
    y0: Math.min(...points.map((p) => p.y)),
    x1: Math.max(...points.map((p) => p.x)),
    y1: Math.max(...points.map((p) => p.y)),
  };
}

/** Whether two boxes share any area. */
function overlaps(a: { x0: number; y0: number; x1: number; y1: number }, b: { x0: number; y0: number; x1: number; y1: number }): boolean {
  return a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
}

/**
 * The picture an EMF file draws, read into a page: its size (the header's frame) in points, its
 * paths, texts and pictures, and what was left out by kind. Throws on a file that isn't an EMF.
 */
export function readEmf(bytes: Uint8Array): EmfPage {
  return readFile(bytes, 0);
}

/** How deep embedded metafiles may nest (an EMF+ image holding a metafile that holds another one). */
const MAX_EMBED_DEPTH = 4;

/**
 * Reads a metafile at `depth` (0 for the file itself, more for a metafile embedded in an EMF+ image). A dual file at depth 0
 * draws its GDI records; an embedded dual file draws its GDI records and its EMF+ image draws.
 */
function readFile(bytes: Uint8Array, depth: number): EmfPage {
  const page = readRecords(bytes, plusOnlyFile(bytes), depth);
  // a dual file whose GDI records draw nothing (LibreOffice's DrawString tests carry no fallback text) is drawn from its
  // EMF+ records instead, and the reading says so; a file with GDI drawing is not read twice
  if (page.skipped["EMF+ drawing"] && !plusOnlyFile(bytes)) {
    const plus = readRecords(bytes, true, depth);
    return { ...plus, notes: [...plus.notes, "The GDI records draw nothing; the EMF+ records are drawn instead."] };
  }
  return page;
}

/** Reads a metafile's records: with `plusOnly`, its GDI records are skipped and its EMF+ records are drawn. */
function readRecords(bytes: Uint8Array, plusOnly: boolean, depth = 0): EmfPage {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 88 || v.getUint32(0, true) !== HEADER || v.getUint32(40, true) !== EMF_SIGNATURE) throw new Error("it isn't an enhanced metafile (EMF)");
  const i32 = (o: number): number => v.getInt32(o, true);
  const u32 = (o: number): number => v.getUint32(o, true);
  const headerSize = u32(4);
  // the frame, 0.01 mm, and the reference device: its pixels and its millimetres (or micrometres)
  const frame = { l: i32(24) / 100, t: i32(28) / 100, r: i32(32) / 100, b: i32(36) / 100 };
  const devPx = { x: i32(72), y: i32(76) };
  let devMm = { x: i32(80), y: i32(84) };
  if (headerSize >= 108 && i32(100) > 0 && i32(104) > 0) devMm = { x: i32(100) / 1000, y: i32(104) / 1000 };
  if (!(devPx.x > 0 && devPx.y > 0 && devMm.x > 0 && devMm.y > 0)) throw new Error("its header gives no reference device");
  const mmPerPx = { x: devMm.x / devPx.x, y: devMm.y / devPx.y };
  // a frame that says nothing: the bounds, in device pixels
  if (!(frame.r > frame.l && frame.b > frame.t)) {
    Object.assign(frame, { l: i32(8) * mmPerPx.x, t: i32(12) * mmPerPx.y, r: (i32(16) + 1) * mmPerPx.x, b: (i32(20) + 1) * mmPerPx.y });
  }
  const widthMm = Math.max(frame.r - frame.l, 0.01);
  const heightMm = Math.max(frame.b - frame.t, 0.01);
  const p = new Player(mmPerPx, { x: frame.l, y: frame.t }, heightMm);

  /** The bitmap a record names at these offsets (from the record's start), or null when the record has none in the file. */
  const dibAt = (r: number, offBmi: number, cbBmi: number, offBits: number, cbBits: number): Dib | null => {
    if (cbBmi === 0 || offBmi === 0) return null;
    return { bmi: r + offBmi, bmiSize: cbBmi, bits: r + offBits, bitsSize: cbBits };
  };
  /** A bitmap record: copied from the file's bitmap when its raster operation is a plain copy, and read as pixels. */
  const bitmap = (dest: SrcRect, src: SrcRect, dib: Dib | null, rop: number, usage: number): void => p.bitmap(bytes, dest, src, dib, rop, usage);

  /** A rectangle in a record, `o` bytes from its start. */
  const rectIn = (r: number, o: number): { l: number; t: number; r: number; btm: number } => ({ l: i32(r + o), t: i32(r + o + 4), r: i32(r + o + 8), btm: i32(r + o + 12) });

  /**
   * One string of an ExtTextOut or a PolyTextOut record at `r`: its reference, characters, options,
   * the rectangle at `rectAt` (null when the record has none) and its advances at `offDx` (0 for none).
   */
  const drawText = (r: number, size: number, wide: boolean, t: { x: number; y: number; chars: number; offString: number; options: number; rectAt: number | null; offDx: number }): void => {
    if (t.offString + t.chars * (wide ? 2 : 1) > size) return;
    // the rectangle an opaque or clipped string names
    const rect = t.rectAt !== null && t.options & (ETO_OPAQUE | ETO_CLIPPED) ? rectIn(r, t.rectAt) : null;
    if (rect && t.options & ETO_OPAQUE) p.fillBox(rect.l, rect.t, rect.r, rect.btm);
    let text = "";
    for (let k = 0; k < t.chars; k++) text += String.fromCharCode(wide ? v.getUint16(r + t.offString + k * 2, true) : bytes[r + t.offString + k]);
    // the characters' advances, when the record gives them (pairs, x then y, with ETO_PDY)
    let advance: number | null = null;
    const step = t.options & ETO_PDY ? 8 : 4;
    if (t.offDx > 0 && t.offDx + t.chars * step <= size) {
      advance = 0;
      for (let k = 0; k < t.chars; k++) advance += i32(r + t.offDx + k * step);
    }
    const clipTo = rect && t.options & ETO_CLIPPED ? p.rectPoints(rect.l, rect.t, rect.r, rect.btm) : null;
    p.text({ x: t.x, y: t.y }, text.replace(/\0+$/, ""), advance, clipTo);
  };

  // an EMF+ only file is drawn from its EMF+ records alone; a dual file is drawn from its GDI records
  // an embedded EMF (an EMF+ image's metafile) is read as a file of its own and placed into the image's parallelogram
  const embed = (bytes: Uint8Array, tl: Pt, tr: Pt, bl: Pt): void => {
    if (depth >= MAX_EMBED_DEPTH) {
      p.skip("embedded metafiles");
      return;
    }
    try {
      p.placeMetafile(readFile(bytes, depth + 1), tl, tr, bl);
    } catch {
      p.skip("embedded metafiles");
    }
  };
  // a file's EMF+ records play when it is EMF+ only; an embedded dual file's EMF+ records play for its image draws
  const plus = plusOnly || depth > 0 ? new PlusPlayer(p, (mmPerPx.x + mmPerPx.y) / 2, embed) : null;
  if (plus) plus.imagesOnly = !plusOnly;
  let at = 0;
  while (at + 8 <= bytes.length) {
    const type = u32(at);
    const size = u32(at + 4);
    if (size < 8 || size % 4 !== 0 || at + size > bytes.length) break;
    const r = at;
    at += size;
    if (type === EOF) break;
    if (plusOnly && type !== GDICOMMENT) continue;
    const pts32 = (o: number, n: number): Pt[] => Array.from({ length: n }, (_, k) => ({ x: i32(r + o + k * 8), y: i32(r + o + k * 8 + 4) }));
    const pts16 = (o: number, n: number): Pt[] => Array.from({ length: n }, (_, k) => ({ x: v.getInt16(r + o + k * 4, true), y: v.getInt16(r + o + k * 4 + 2, true) }));
    const box = (o: number): { l: number; t: number; r: number; btm: number } => ({ l: i32(r + o), t: i32(r + o + 4), r: i32(r + o + 8), btm: i32(r + o + 12) });
    const count = (o: number, each: number): number => Math.max(0, Math.min(u32(r + o), Math.floor((size - o - 4) / each)));
    switch (type) {
      case POLYBEZIER:
      case POLYGON:
      case POLYLINE:
      case POLYBEZIERTO:
      case POLYLINETO: {
        const pts = pts32(28, count(24, 8));
        p.poly(pts, { closed: type === POLYGON, bezier: type === POLYBEZIER || type === POLYBEZIERTO, to: type === POLYBEZIERTO || type === POLYLINETO });
        break;
      }
      case POLYBEZIER16:
      case POLYGON16:
      case POLYLINE16:
      case POLYBEZIERTO16:
      case POLYLINETO16: {
        const pts = pts16(28, count(24, 4));
        p.poly(pts, { closed: type === POLYGON16, bezier: type === POLYBEZIER16 || type === POLYBEZIERTO16, to: type === POLYBEZIERTO16 || type === POLYLINETO16 });
        break;
      }
      case POLYPOLYLINE:
      case POLYPOLYGON:
      case POLYPOLYLINE16:
      case POLYPOLYGON16: {
        const wide = type === POLYPOLYLINE || type === POLYPOLYGON;
        const polys = u32(r + 24);
        const total = u32(r + 28);
        const counts = Array.from({ length: Math.min(polys, (size - 32) / 4) }, (_, k) => u32(r + 32 + k * 4));
        const o = 32 + counts.length * 4;
        const all = wide ? pts32(o, Math.min(total, (size - o) / 8)) : pts16(o, Math.min(total, (size - o) / 4));
        const runs: Pt[][] = [];
        let k = 0;
        for (const c of counts) {
          runs.push(all.slice(k, k + c));
          k += c;
        }
        p.polyPoly(runs, type === POLYPOLYGON || type === POLYPOLYGON16);
        break;
      }
      case POLYDRAW:
      case POLYDRAW16: {
        const wide = type === POLYDRAW;
        const n = count(24, wide ? 9 : 5);
        const pts = wide ? pts32(28, n) : pts16(28, n);
        const tOff = r + 28 + n * (wide ? 8 : 4);
        p.polyDraw(pts, Array.from({ length: n }, (_, k) => bytes[tOff + k]));
        break;
      }
      case RECTANGLE:
        p.rectangle(box(8));
        break;
      case ELLIPSE:
        p.ellipse(box(8));
        break;
      case ROUNDRECT:
        p.roundRect(box(8), i32(r + 24), i32(r + 28));
        break;
      case ARC:
      case ARCTO:
      case CHORD:
      case PIE:
        p.arc(box(8), { x: i32(r + 24), y: i32(r + 28) }, { x: i32(r + 32), y: i32(r + 36) }, type === ARC ? "arc" : type === ARCTO ? "arcto" : type === CHORD ? "chord" : "pie");
        break;
      case ANGLEARC:
        p.angleArc({ x: i32(r + 8), y: i32(r + 12) }, u32(r + 16), v.getFloat32(r + 20, true), v.getFloat32(r + 24, true));
        break;
      case MOVETOEX:
        p.moveTo({ x: i32(r + 8), y: i32(r + 12) });
        break;
      case LINETO:
        p.lineTo({ x: i32(r + 8), y: i32(r + 12) });
        break;
      case BEGINPATH:
        p.beginPath();
        break;
      case ENDPATH:
        p.endPath();
        break;
      case ABORTPATH:
        p.abortPath();
        break;
      case CLOSEFIGURE:
        p.closeFigure();
        break;
      case FILLPATH:
        p.usePath(true, false);
        break;
      case STROKEPATH:
        p.usePath(false, true);
        break;
      case STROKEANDFILLPATH:
        p.usePath(true, true);
        break;
      case SELECTCLIPPATH:
        p.clipPath(u32(r + 8));
        break;
      case INTERSECTCLIPRECT:
      case EXCLUDECLIPRECT: {
        const b = box(8);
        p.clipRect(b.l, b.t, b.r, b.btm, type === INTERSECTCLIPRECT ? RGN_AND : RGN_DIFF);
        break;
      }
      case OFFSETCLIPRGN:
        p.offsetClip(i32(r + 8), i32(r + 12));
        break;
      case EXTSELECTCLIPRGN: {
        // RgnData: a RGNDATAHEADER of 32 bytes at 16 (its count at 24), then the RECTLs of the rectangles
        const cb = u32(r + 8);
        const nCount = cb > 0 && size >= 48 ? Math.min(u32(r + 24), Math.floor((size - 48) / 16)) : 0;
        const rects = Array.from({ length: nCount }, (_, k) => {
          const o = 48 + k * 16;
          const [l, t, rr, b] = [i32(r + o), i32(r + o + 4), i32(r + o + 8), i32(r + o + 12)];
          return p.rectPoints(l, t, rr, b);
        });
        if (cb > 0 && nCount === 0) p.skip("regions");
        p.clipRects(rects, u32(r + 12));
        break;
      }
      case SETMAPMODE:
        p.setMapMode(u32(r + 8));
        break;
      case SETWINDOWORGEX:
        p.setWindowOrg({ x: i32(r + 8), y: i32(r + 12) });
        break;
      case SETWINDOWEXTEX:
        p.setWindowExt({ x: i32(r + 8), y: i32(r + 12) });
        break;
      case SETVIEWPORTORGEX:
        p.setViewportOrg({ x: i32(r + 8), y: i32(r + 12) });
        break;
      case SETVIEWPORTEXTEX:
        p.setViewportExt({ x: i32(r + 8), y: i32(r + 12) });
        break;
      case SCALEVIEWPORTEXTEX:
      case SCALEWINDOWEXTEX:
        p.scaleExt(type === SCALEVIEWPORTEXTEX, i32(r + 8), i32(r + 12), i32(r + 16), i32(r + 20));
        break;
      case SETWORLDTRANSFORM:
      case MODIFYWORLDTRANSFORM: {
        const f = (k: number): number => v.getFloat32(r + 8 + k * 4, true);
        const x: Xform = [f(0), f(1), f(2), f(3), f(4), f(5)];
        p.setWorld(x, type === SETWORLDTRANSFORM ? null : u32(r + 32));
        break;
      }
      case SETARCDIRECTION:
        p.setArcDirection(u32(r + 8));
        break;
      case SETMITERLIMIT:
        p.setMiter(v.getFloat32(r + 8, true));
        break;
      case SETBKCOLOR:
        p.setBackground(colorRef(u32(r + 8)));
        break;
      case SETTEXTCOLOR:
        p.setTextColor(colorRef(u32(r + 8)));
        break;
      case SETTEXTALIGN:
        p.setTextAlign(u32(r + 8));
        break;
      case SETPOLYFILLMODE:
        // holes are found by nesting, as Import PDF finds them
        break;
      case SETBKMODE:
        p.setBkMode(u32(r + 8) === OPAQUE);
        break;
      case SAVEDC:
        p.save();
        break;
      case RESTOREDC:
        p.restore(i32(r + 8));
        break;
      case CREATEPEN:
        p.create(u32(r + 8), penOf(u32(r + 12), i32(r + 16), u32(r + 24)));
        break;
      case EXTCREATEPEN: {
        // the EXTLOGPEN at 28: style, width, brush style, colour, hatch, then the style entries
        const entries = Array.from({ length: Math.max(0, Math.min(u32(r + 48), (size - 52) / 4)) }, (_, k) => u32(r + 52 + k * 4));
        p.create(u32(r + 8), p.extPen(u32(r + 28), u32(r + 32), u32(r + 36), colorRef(u32(r + 40)), entries));
        break;
      }
      case CREATEBRUSHINDIRECT: {
        const style = u32(r + 12);
        if (style !== BS_SOLID && style !== BS_HATCHED && style !== BS_NULL) p.skip("hatched or patterned fills");
        p.create(u32(r + 8), brushOf(style, u32(r + 16), u32(r + 20)));
        break;
      }
      case GRADIENTFILL: {
        // TRIVERTEXs of 16 bytes from 36 (x, y, then 16-bit red, green, blue), and the mesh after them
        const nVer = u32(r + 24);
        const nTri = u32(r + 28);
        const mode = u32(r + 32);
        const verts: GradientVertex[] = Array.from({ length: Math.min(nVer, Math.floor((size - 36) / 16)) }, (_, k) => {
          const o = r + 36 + k * 16;
          return { x: i32(o), y: i32(o + 4), c: rgb(v.getUint16(o + 8, true) >> 8, v.getUint16(o + 10, true) >> 8, v.getUint16(o + 12, true) >> 8) };
        });
        const meshAt = r + 36 + nVer * 16;
        if (mode === GRADIENT_TRIANGLE) {
          // each triangle: three vertex indices
          for (let k = 0; k < nTri && meshAt + k * 12 + 12 <= r + size; k++) {
            const idx = [0, 4, 8].map((o) => u32(meshAt + k * 12 + o));
            if (idx.every((i) => i < verts.length)) p.gradientTriangle(idx.map((i) => verts[i]));
          }
          p.note("a triangle gradient is drawn in one colour, the average of its vertices");
        } else {
          // each rectangle: the indices of its upper-left and lower-right vertices
          for (let k = 0; k < nTri && meshAt + k * 8 + 8 <= r + size; k++) {
            const [a, b] = [u32(meshAt + k * 8), u32(meshAt + k * 8 + 4)];
            if (a < verts.length && b < verts.length) p.gradientRect(verts[a], verts[b], mode === GRADIENT_RECT_V);
          }
        }
        break;
      }
      case CREATEMONOBRUSH:
      case CREATEDIBPATTERNBRUSHPT:
        p.skip("hatched or patterned fills");
        p.create(u32(r + 8), { brush: { color: null } });
        break;
      case EXTCREATEFONTINDIRECTW:
        // the LOGFONTW at 12: height, width, escapement (28 weight, 32 italic, 40 the face name)
        p.create(u32(r + 8), fontOf(i32(r + 12), i32(r + 20), i32(r + 28), bytes[r + 32] !== 0, size >= 104 ? faceOf(bytes, r + 40, r + size) : ""));
        break;
      case SELECTOBJECT:
        p.select(u32(r + 8));
        break;
      case DELETEOBJECT:
        p.delete(u32(r + 8));
        break;
      case EXTTEXTOUTW:
      case EXTTEXTOUTA:
        drawText(r, size, type === EXTTEXTOUTW, { x: i32(r + 36), y: i32(r + 40), chars: u32(r + 44), offString: u32(r + 48), options: u32(r + 52), rectAt: size >= 72 ? 56 : null, offDx: u32(r + 72) });
        break;
      case POLYTEXTOUTA:
      case POLYTEXTOUTW: {
        // EMRTEXTs of 40 bytes from 40: a reference, characters, string offset, options, rectangle and advances offset
        const n = Math.min(u32(r + 36), Math.floor((size - 40) / 40));
        for (let k = 0; k < n; k++) {
          const o = 40 + k * 40;
          drawText(r, size, type === POLYTEXTOUTW, { x: i32(r + o), y: i32(r + o + 4), chars: u32(r + o + 8), offString: u32(r + o + 12), options: u32(r + o + 16), rectAt: o + 20, offDx: u32(r + o + 36) });
        }
        break;
      }
      case SMALLTEXTOUT:
        p.skip("unreadable text");
        break;
      case BITBLT: {
        const dest = { x: i32(r + 24), y: i32(r + 28), w: i32(r + 32), h: i32(r + 36) };
        const rop = u32(r + 40);
        const dib = dibAt(r, u32(r + 84), u32(r + 88), u32(r + 92), u32(r + 96));
        if (!dib && (rop === PATCOPY || rop === BLACKNESS || rop === WHITENESS)) p.fillRop(dest, rop);
        else if (!dib && rop === DSTNOP) break;
        else bitmap(dest, { x: i32(r + 44), y: i32(r + 48), w: i32(r + 32), h: i32(r + 36) }, dib, rop, u32(r + 80));
        break;
      }
      case STRETCHBLT:
        bitmap({ x: i32(r + 24), y: i32(r + 28), w: i32(r + 32), h: i32(r + 36) }, { x: i32(r + 44), y: i32(r + 48), w: i32(r + 52), h: i32(r + 56) }, dibAt(r, u32(r + 92), u32(r + 96), u32(r + 100), u32(r + 104)), u32(r + 40), u32(r + 88));
        break;
      case STRETCHDIBITS:
        bitmap({ x: i32(r + 24), y: i32(r + 28), w: i32(r + 72), h: i32(r + 76) }, { x: i32(r + 32), y: i32(r + 36), w: i32(r + 40), h: i32(r + 44) }, dibAt(r, u32(r + 48), u32(r + 52), u32(r + 56), u32(r + 60)), u32(r + 68), u32(r + 64));
        break;
      case SETDIBITSTODEVICE:
        bitmap({ x: i32(r + 24), y: i32(r + 28), w: i32(r + 40), h: i32(r + 44) }, { x: i32(r + 32), y: i32(r + 36), w: i32(r + 40), h: i32(r + 44) }, dibAt(r, u32(r + 48), u32(r + 52), u32(r + 56), u32(r + 60)), SRCCOPY, u32(r + 64));
        break;
      case MASKBLT: {
        // the layout follows BITBLT up to 80: the colour bitmap's usage at 80 and its DIB at 84 to 96 (the
        // source rectangle at 44 and 48, the size of the destination); the mask's position at 100 and 104,
        // its usage at 108 and its DIB at 112 to 124
        const dest = { x: i32(r + 24), y: i32(r + 28), w: i32(r + 32), h: i32(r + 36) };
        p.maskedBitmap(
          bytes,
          dest,
          { x: i32(r + 44), y: i32(r + 48), w: dest.w, h: dest.h },
          dibAt(r, u32(r + 84), u32(r + 88), u32(r + 92), u32(r + 96)),
          { x: i32(r + 100), y: i32(r + 104), w: dest.w, h: dest.h },
          dibAt(r, u32(r + 112), u32(r + 116), u32(r + 120), u32(r + 124)),
          u32(r + 80),
        );
        break;
      }
      case TRANSPARENTBLT: {
        // the layout follows BITBLT, with the key colour (a COLORREF) where BITBLT keeps its raster operation, at
        // 40 (Wine's EMRTRANSPARENTBLT dwRop, which its player passes to GdiTransparentBlt as the colour); 76 is the
        // source's background colour; the usage at 80, the DIB at 84 to 96, the source's width and height at 100 and 104
        const dest = { x: i32(r + 24), y: i32(r + 28), w: i32(r + 32), h: i32(r + 36) };
        p.keyedBitmap(bytes, dest, { x: i32(r + 44), y: i32(r + 48), w: i32(r + 100), h: i32(r + 104) }, dibAt(r, u32(r + 84), u32(r + 88), u32(r + 92), u32(r + 96)), u32(r + 80), u32(r + 40));
        break;
      }
      case PLGBLT:
        // a DIB mapped onto a parallelogram: its first three points are the top left, top right and bottom left of a box.
        // A box is drawn as a bitmap; a turned parallelogram is redrawn at its angle (placeTurned). The layout
        // follows MS-EMF's PLGBLT (Windows' EMRPLGBLT): the destination at 24, the source rectangle at 48, its transform at
        // 64, the usage at 92, the DIB's offsets and sizes at 96 to 112, the mask's after (not read).
        if (size < 140) break;
        if (i32(r + 28) === i32(r + 36) && i32(r + 24) === i32(r + 40)) {
          const left = i32(r + 24);
          const top = i32(r + 28);
          bitmap({ x: left, y: top, w: i32(r + 32) - left, h: i32(r + 44) - top }, { x: i32(r + 48), y: i32(r + 52), w: i32(r + 56), h: i32(r + 60) }, dibAt(r, u32(r + 96), u32(r + 100), u32(r + 104), u32(r + 108)), SRCCOPY, u32(r + 92));
        } else p.turnedBitmap(bytes, { x: i32(r + 24), y: i32(r + 28) }, { x: i32(r + 32), y: i32(r + 36) }, { x: i32(r + 40), y: i32(r + 44) }, { x: i32(r + 48), y: i32(r + 52), w: i32(r + 56), h: i32(r + 60) }, dibAt(r, u32(r + 96), u32(r + 100), u32(r + 104), u32(r + 108)), u32(r + 92));
        break;
      case ALPHABLEND:
        p.skip("pictures");
        break;
      case FILLRGN:
      case FRAMERGN:
      case INVERTRGN:
      case PAINTRGN:
        p.skip("regions");
        break;
      case GDICOMMENT:
        if (size >= 16 && u32(r + 12) === EMF_PLUS) {
          p.plus++;
          // the EMF+ records run from after the identifier to the end of the comment's data
          if (plus) plus.play(bytes, r + 16, Math.min(r + size, r + 12 + u32(r + 8)));
        }
        break;
      default:
        break;
    }
  }
  // a picture drawn only in EMF+ records (no GDI fallback) shows nothing here
  if (p.plus > 0 && p.paths.length === 0 && p.texts.length === 0 && p.pictures.length === 0) p.skip("EMF+ drawing", p.plus);
  return emfPage(p, widthMm, heightMm);
}

/** The page a player drew, `widthMm` by `heightMm` millimetres. */
export function emfPage(p: Player, widthMm: number, heightMm: number): EmfPage {
  return { width: widthMm * PT_PER_MM, height: heightMm * PT_PER_MM, paths: p.paths, texts: p.texts, pictures: p.pictures, skipped: p.skipped, layers: [], notes: p.notes };
}
