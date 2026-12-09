// Windows Metafile (WMF, [MS-WMF]), the 16-bit ancestor of the enhanced metafile: readWmf plays its
// records through the same player as readEmf (read.ts), so pens, brushes, fonts, clipping,
// text and bitmaps come out as they do for an EMF. The records are 16-bit words: a size in words, the
// function number and the parameters, which the file lists last argument first (so a LineTo is y then
// x). A placeable header (key 0x9AC6CDD7, 22 bytes) gives the picture's frame in logical units and
// how many of them make an inch. A plain file has none: its frame is what it draws, at 1440 logical
// units an inch (twips, the usual default for such files). WMF has no path brackets; its objects are
// numbered by the file as they are made, the lowest free number each time, and a stock object is
// selected with the high bit of its index set.

import type { Pt } from "@rodeo.build/vwx/types";
import { dibBitsOffset } from "@rodeo.build/codecs";
import type { Dib } from "./read.ts";
import { DSTNOP, BLACKNESS, PATCOPY, PT_PER_MM, RGN_AND, RGN_DIFF, SRCCOPY, STOCK, WHITENESS, Player, brushOf, colorRef, emfPage, fontOf, penOf, type EmfPage, type GdiObject } from "./read.ts";

/** The placeable header's key, the first four bytes of a placeable WMF */
const PLACEABLE_KEY = 0x9ac6cdd7;
/** logical units an inch in a file with no placeable header */
const DEFAULT_UNITS_PER_INCH = 1440;
/** the plain header is 18 bytes: its type, its size in words (9), its version, its file size, its objects, its largest record and its members */
const HEADER_BYTES = 18;
const PLACEABLE_BYTES = 22;

// record functions ([MS-WMF] 2.3.1.7), by their numbers
const EOF = 0x0000;
const SAVEDC = 0x001e;
const REALIZEPALETTE = 0x0035;
const SETPALENTRIES = 0x0037;
const SETBKMODE = 0x0102;
const SETMAPMODE = 0x0103;
const SETROP2 = 0x0104;
const SETRELABS = 0x0105;
const SETPOLYFILLMODE = 0x0106;
const SETSTRETCHBLTMODE = 0x0107;
const SETTEXTCHAREXTRA = 0x0108;
const RESTOREDC = 0x0127;
const SETTEXTJUSTIFICATION = 0x020a;
const SETBKCOLOR = 0x0201;
const SETTEXTCOLOR = 0x0209;
const SETTEXTALIGN = 0x012e;
const SETWINDOWORG = 0x020b;
const SETWINDOWEXT = 0x020c;
const SETVIEWPORTORG = 0x020d;
const SETVIEWPORTEXT = 0x020e;
const OFFSETWINDOWORG = 0x020f;
const SCALEWINDOWEXT = 0x0410;
const OFFSETVIEWPORTORG = 0x0211;
const SCALEVIEWPORTEXT = 0x0412;
const LINETO = 0x0213;
const MOVETO = 0x0214;
const EXCLUDECLIPRECT = 0x0415;
const INTERSECTCLIPRECT = 0x0416;
const ARC = 0x0817;
const ELLIPSE = 0x0418;
const FLOODFILL = 0x0419;
const PIE = 0x081a;
const RECTANGLE = 0x041b;
const ROUNDRECT = 0x061c;
const PATBLT = 0x061d;
const SETPIXEL = 0x041f;
const OFFSETCLIPRGN = 0x0220;
const SETMAPPERFLAGS = 0x0231;
const TEXTOUT = 0x0521;
const BITBLT = 0x0922;
const STRETCHBLT = 0x0b23;
const POLYGON = 0x0324;
const POLYLINE = 0x0325;
const ESCAPE = 0x0626;
const SELECTCLIPREGION = 0x012c;
const FILLREGION = 0x0228;
const FRAMEREGION = 0x0429;
const INVERTREGION = 0x012a;
const PAINTREGION = 0x012b;
const SELECTPALETTE = 0x0234;
const SETLAYOUT = 0x0149;
const CHORD = 0x0830;
const POLYPOLYGON = 0x0538;
const EXTFLOODFILL = 0x0548;
const SETDIBTODEV = 0x0d33;
const DIBBITBLT = 0x0940;
const DIBSTRETCHBLT = 0x0b41;
const STRETCHDIB = 0x0f43;
const EXTTEXTOUT = 0x0a32;
const CREATEPALETTE = 0x00f7;
const CREATEPATTERNBRUSH = 0x01f9;
const DIBCREATEPATTERNBRUSH = 0x0142;
const ANIMATEPALETTE = 0x0436;
const RESIZEPALETTE = 0x0139;
const CREATEPENINDIRECT = 0x02fa;
const CREATEFONTINDIRECT = 0x02fb;
const CREATEBRUSHINDIRECT = 0x02fc;
const CREATEBITMAPINDIRECT = 0x02fd;
const CREATEBITMAP = 0x06fe;
const CREATEREGION = 0x06ff;
const DELETEOBJECT = 0x01f0;
const SELECTOBJECT = 0x012d;

/** the stock-object bit of a WMF object index */
const STOCK_BIT = 0x8000;
const ETO_OPAQUE = 2;
const ETO_CLIPPED = 4;
const BS_SOLID = 0;
const BS_NULL = 1;
const BS_HATCHED = 2;

/** Reads a Windows metafile (.wmf) into the page Import Metafile places, as readEmf reads an EMF. Throws on a file that isn't a WMF. */
export function readWmf(bytes: Uint8Array): EmfPage {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (o: number): number => v.getUint16(o, true);
  const i16 = (o: number): number => v.getInt16(o, true);
  const u32 = (o: number): number => v.getUint32(o, true);
  let at = 0;
  let placeable: { left: number; top: number; right: number; bottom: number; inch: number } | null = null;
  if (bytes.length >= PLACEABLE_BYTES && u32(0) === PLACEABLE_KEY) {
    placeable = { left: i16(6), top: i16(8), right: i16(10), bottom: i16(12), inch: u16(14) || DEFAULT_UNITS_PER_INCH };
    at = PLACEABLE_BYTES;
  }
  // the plain header: type 1 (in memory) or 2 (on disk), then its size in words, which is 9
  if (at + HEADER_BYTES > bytes.length || !(u16(at) === 1 || u16(at) === 2) || u16(at + 2) !== 9) throw new Error("it isn't a Windows metafile (WMF)");
  at += HEADER_BYTES;

  const unitMm = 25.4 / (placeable ? placeable.inch : DEFAULT_UNITS_PER_INCH);
  const frame = placeable ? { x: Math.min(placeable.left, placeable.right) * unitMm, y: Math.min(placeable.top, placeable.bottom) * unitMm } : { x: 0, y: 0 };
  const widthMm = placeable ? Math.max(Math.abs(placeable.right - placeable.left) * unitMm, 0.01) : 0;
  const heightMm = placeable ? Math.max(Math.abs(placeable.bottom - placeable.top) * unitMm, 0.01) : 0;
  const p = new Player({ x: unitMm, y: unitMm }, frame, heightMm);
  // a plain file names no device, so until it sets a viewport its viewport is the size of its window (the logical units stay 1/1440 inch)
  let viewportSet = false;

  // the object table: the lowest number free at each CreateX, as the file's own handles count
  const used = new Set<number>();
  const create = (o: GdiObject): void => {
    let index = 0;
    while (used.has(index)) index++;
    used.add(index);
    p.create(index, o);
  };

  while (at + 6 <= bytes.length) {
    const words = u32(at);
    const fn = u16(at + 4);
    const size = words * 2;
    if (words < 3 || at + size > bytes.length) break;
    const r = at;
    at += size;
    if (fn === EOF) break;
    const w = (o: number): number => v.getInt16(r + o, true);
    const wu = (o: number): number => v.getUint16(r + o, true);
    const dw = (o: number): number => v.getUint32(r + o, true);
    /** a DIB that starts `off` bytes into the record and runs to its end; null when its header doesn't read */
    const dibAt = (off: number): Dib | null => {
      const bmi = r + off;
      const bits = dibBitsOffset(bytes, bmi);
      return bits < 0 || bmi >= r + size ? null : { bmi, bmiSize: r + size - bmi, bits, bitsSize: 0 };
    };
    /** a string of `n` bytes at `o`, read as Latin-1 (the ANSI code page's bytes; WMF names no code page) */
    const bytesAt = (o: number, n: number): string => {
      let s = "";
      for (let k = 0; k < n; k++) s += String.fromCharCode(bytes[r + o + k]);
      return s;
    };
    /** a WMF word count padded to a whole word */
    const padded = (n: number): number => n + (n & 1);
    /** the rectangle of a record whose four ints are bottom, right, top, left (in that order from `o`) */
    const boxBRTL = (o: number): { l: number; t: number; r: number; btm: number } => ({ l: w(o + 6), t: w(o + 4), r: w(o + 2), btm: w(o) });

    switch (fn) {
      case SETMAPMODE:
        p.setMapMode(wu(6));
        break;
      case SETBKMODE:
        p.setBkMode(wu(6) === 2);
        break;
      case SETBKCOLOR:
        p.setBackground(colorRef(dw(6)));
        break;
      case SETTEXTCOLOR:
        p.setTextColor(colorRef(dw(6)));
        break;
      case SETTEXTALIGN:
        p.setTextAlign(wu(6));
        break;
      case SETWINDOWORG:
        p.setWindowOrg({ x: w(8), y: w(6) });
        break;
      case SETWINDOWEXT:
        p.setWindowExt({ x: w(8), y: w(6) });
        if (!placeable && !viewportSet) p.setViewportExt({ x: w(8), y: w(6) });
        break;
      case SETVIEWPORTORG:
        p.setViewportOrg({ x: w(8), y: w(6) });
        break;
      case SETVIEWPORTEXT:
        viewportSet = true;
        p.setViewportExt({ x: w(8), y: w(6) });
        break;
      case OFFSETWINDOWORG:
        p.offsetOrg(false, w(8), w(6));
        break;
      case OFFSETVIEWPORTORG:
        p.offsetOrg(true, w(8), w(6));
        break;
      case SCALEWINDOWEXT:
        // the parameters are yDenom, yNum, xDenom, xNum from offset 6
        p.scaleExt(false, w(12), w(10), w(8), w(6));
        break;
      case SCALEVIEWPORTEXT:
        p.scaleExt(true, w(12), w(10), w(8), w(6));
        break;
      case SAVEDC:
        p.save();
        break;
      case RESTOREDC:
        p.restore(w(6));
        break;
      case MOVETO:
        p.moveTo({ x: w(8), y: w(6) });
        break;
      case LINETO:
        p.lineTo({ x: w(8), y: w(6) });
        break;
      case INTERSECTCLIPRECT:
      case EXCLUDECLIPRECT: {
        const b = boxBRTL(6);
        p.clipRect(b.l, b.t, b.r, b.btm, fn === INTERSECTCLIPRECT ? RGN_AND : RGN_DIFF);
        break;
      }
      case OFFSETCLIPRGN:
        p.offsetClip(w(8), w(6));
        break;
      case SELECTCLIPREGION:
      case FILLREGION:
      case FRAMEREGION:
      case INVERTREGION:
      case PAINTREGION:
        p.skip("regions");
        break;
      case RECTANGLE:
        p.rectangle(boxBRTL(6));
        break;
      case ELLIPSE:
        p.ellipse(boxBRTL(6));
        break;
      case ROUNDRECT:
        // height, width, then the box
        p.roundRect({ l: w(16), t: w(14), r: w(12), btm: w(10) }, w(8), w(6));
        break;
      case ARC:
      case CHORD:
      case PIE:
        // yEnd, xEnd, yStart, xStart, then the box
        p.arc({ l: w(20), t: w(18), r: w(16), btm: w(14) }, { x: w(12), y: w(10) }, { x: w(8), y: w(6) }, fn === ARC ? "arc" : fn === CHORD ? "chord" : "pie");
        break;
      case PATBLT: {
        // rop, height, width, y, x
        const rop = dw(6);
        if (rop === PATCOPY || rop === BLACKNESS || rop === WHITENESS) p.fillRop({ x: w(16), y: w(14), w: w(12), h: w(10) }, rop);
        else p.skip("bitmap raster operations");
        break;
      }
      case POLYGON:
      case POLYLINE: {
        const n = Math.min(wu(6), Math.floor((size - 8) / 4));
        const pts: Pt[] = Array.from({ length: n }, (_, k) => ({ x: w(8 + k * 4), y: w(10 + k * 4) }));
        p.poly(pts, { closed: fn === POLYGON, bezier: false, to: false });
        break;
      }
      case POLYPOLYGON: {
        // the number of polygons, their point counts, then the points of all of them
        const nPolys = wu(6);
        const counts = Array.from({ length: Math.min(nPolys, Math.floor((size - 8) / 2)) }, (_, k) => wu(8 + k * 2));
        let k = 8 + counts.length * 2;
        const runs: Pt[][] = [];
        for (const c of counts) {
          const run: Pt[] = [];
          for (let j = 0; j < c && k + 4 <= size; j++, k += 4) run.push({ x: w(k), y: w(k + 2) });
          runs.push(run);
        }
        p.polyPoly(runs, true);
        break;
      }
      case TEXTOUT: {
        // the string (its count, then its bytes padded to a word), then y and x
        const n = wu(6);
        const o = 8 + padded(n);
        if (o + 4 > size) break;
        p.text({ x: w(o + 2), y: w(o) }, bytesAt(8, n), null, null);
        break;
      }
      case EXTTEXTOUT: {
        // y, x, the count, the options, a rectangle when the options clip or fill, the string, then the advances
        const n = wu(10);
        const options = wu(12);
        const rectAt = options & (ETO_OPAQUE | ETO_CLIPPED) ? 14 : null;
        const o = rectAt === null ? 14 : 22;
        if (o + padded(n) > size) break;
        // the rectangle is left, top, right, bottom from 14 (not the record's bottom-first order)
        const rect = rectAt === null ? null : { l: w(14), t: w(16), r: w(18), btm: w(20) };
        if (rect && options & ETO_OPAQUE) p.fillBox(rect.l, rect.t, rect.r, rect.btm);
        let advance: number | null = null;
        if (o + padded(n) + n * 2 <= size && n > 0) {
          advance = 0;
          const dxAt = o + padded(n);
          for (let k = 0; k < n; k++) advance += w(dxAt + k * 2);
        }
        const clipTo = rect && options & ETO_CLIPPED ? p.rectPoints(rect.l, rect.t, rect.r, rect.btm) : null;
        p.text({ x: w(8), y: w(6) }, bytesAt(o, n).replace(/\0+$/, ""), advance, clipTo);
        break;
      }
      case STRETCHDIB: {
        // rop, usage, then the source (height, width, y, x), the destination (height, width, y, x), and the DIB
        const dest = { x: w(26), y: w(24), w: w(22), h: w(20) };
        p.bitmap(bytes, dest, { x: w(18), y: w(16), w: w(14), h: w(12) }, dibAt(28), dw(6), wu(10));
        break;
      }
      case DIBSTRETCHBLT: {
        // rop, source (height, width, y, x), destination (height, width, y, x), and the DIB
        const dest = { x: w(24), y: w(22), w: w(20), h: w(18) };
        p.bitmap(bytes, dest, { x: w(16), y: w(14), w: w(12), h: w(10) }, dibAt(26), dw(6), 0);
        break;
      }
      case DIBBITBLT: {
        // rop, source (y, x, height, width), destination (y, x), and an optional DIB
        const dest = { x: w(20), y: w(18), w: w(16), h: w(14) };
        const src = { x: w(12), y: w(10), w: w(16), h: w(14) };
        const rop = dw(6);
        const dib = size > 22 ? dibAt(22) : null;
        if (dib) p.bitmap(bytes, dest, src, dib, rop, 0);
        else if (rop === PATCOPY || rop === BLACKNESS || rop === WHITENESS) p.fillRop(dest, rop);
        else if (rop !== DSTNOP) p.skip("bitmap raster operations");
        break;
      }
      case SETDIBTODEV: {
        // usage, scan count, start scan, source (y, x, height, width), destination (y, x), and the DIB
        const h = w(16);
        const width = w(18);
        p.bitmap(bytes, { x: w(22), y: w(20), w: width, h }, { x: w(14), y: w(12), w: width, h }, dibAt(24), SRCCOPY, wu(6));
        break;
      }
      case BITBLT:
      case STRETCHBLT:
        // a copy from a device-dependent bitmap has no pixels in the file
        p.skip("pictures");
        break;
      case CREATEPENINDIRECT:
        // style, the width (x, then y), and the colour
        create(penOf(wu(6), w(8), dw(12)));
        break;
      case CREATEBRUSHINDIRECT: {
        const style = wu(6);
        if (style !== BS_SOLID && style !== BS_HATCHED && style !== BS_NULL) p.skip("hatched or patterned fills");
        create(brushOf(style, dw(8), wu(12)));
        break;
      }
      case CREATEFONTINDIRECT: {
        // the LOGFONT16: height, width, escapement, orientation, weight, then italic at 16 and the face at 24
        let face = "";
        for (let k = 0; k < 32 && r + 24 + k < r + size; k++) {
          const c = bytes[r + 24 + k];
          if (c === 0) break;
          face += String.fromCharCode(c);
        }
        create(fontOf(w(6), w(10), w(14), bytes[r + 16] !== 0, face));
        break;
      }
      case CREATEPATTERNBRUSH:
      case DIBCREATEPATTERNBRUSH:
        p.skip("hatched or patterned fills");
        create({ brush: { color: null } });
        break;
      case CREATEPALETTE:
      case CREATEBITMAP:
      case CREATEBITMAPINDIRECT:
      case CREATEREGION:
        create({ other: true });
        break;
      case DELETEOBJECT: {
        const index = wu(6);
        used.delete(index);
        p.delete(index);
        break;
      }
      case SELECTOBJECT: {
        const index = wu(6);
        p.select(index & STOCK_BIT ? STOCK + (index & ~STOCK_BIT) : index);
        break;
      }
      // state records that change nothing drawn here, and palette records (colours are read as RGB)
      case SETROP2:
      case SETRELABS:
      case SETPOLYFILLMODE:
      case SETSTRETCHBLTMODE:
      case SETTEXTCHAREXTRA:
      case SETTEXTJUSTIFICATION:
      case SETMAPPERFLAGS:
      case SETLAYOUT:
      case REALIZEPALETTE:
      case SETPALENTRIES:
      case SELECTPALETTE:
      case RESIZEPALETTE:
      case ANIMATEPALETTE:
        break;
      case ESCAPE:
        p.skip("escapes");
        break;
      case FLOODFILL:
      case EXTFLOODFILL:
      case SETPIXEL:
        p.skip("other records");
        break;
      default:
        p.skip("other records");
        break;
    }
  }

  if (placeable) return emfPage(p, widthMm, heightMm);
  // a plain file has no frame: the page is what it draws, moved so its corner is the origin
  const fit = drawnBox(p);
  moveBy(p, -fit.x0, -fit.y0);
  return emfPage(p, fit.w / PT_PER_MM, fit.h / PT_PER_MM);
}

/** The box the player's drawing covers, in page points: its paths' points, its texts' start points and its pictures' boxes. */
function drawnBox(p: Player): { x0: number; y0: number; w: number; h: number } {
  const xs: number[] = [];
  const ys: number[] = [];
  for (const path of p.paths) for (const sub of path.subpaths) for (const q of sub.points) (xs.push(q.x), ys.push(q.y));
  for (const t of p.texts) (xs.push(t.at.x), ys.push(t.at.y));
  for (const pic of p.pictures) (xs.push(pic.x0, pic.x1), ys.push(pic.y0, pic.y1));
  if (xs.length === 0) return { x0: 0, y0: 0, w: PT_PER_MM * 25.4, h: PT_PER_MM * 25.4 };
  // reduce, not a spread: Math.min(...xs) overflows the call stack on a drawing of a hundred thousand points or so
  const x0 = xs.reduce((m, v) => Math.min(m, v));
  const y0 = ys.reduce((m, v) => Math.min(m, v));
  // a drawing of one point has no size: it is given a point each way, so the page is not empty
  return { x0, y0, w: Math.max(xs.reduce((m, v) => Math.max(m, v)) - x0, 1), h: Math.max(ys.reduce((m, v) => Math.max(m, v)) - y0, 1) };
}

/** Moves everything the player drew by (dx, dy) page points. */
function moveBy(p: Player, dx: number, dy: number): void {
  for (const path of p.paths) path.subpaths = path.subpaths.map((sub) => ({ ...sub, points: sub.points.map((q) => ({ x: q.x + dx, y: q.y + dy })) }));
  for (const t of p.texts) t.at = { x: t.at.x + dx, y: t.at.y + dy };
  for (const pic of p.pictures) {
    pic.x0 += dx;
    pic.x1 += dx;
    pic.y0 += dy;
    pic.y1 += dy;
  }
}
