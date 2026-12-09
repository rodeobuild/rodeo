//! wmfRead.ts in Rust, step for step: the 16-bit Windows metafile's records, played through the same player as the EMF.

use crate::player::{brush_of, font_of, pen_of, Dib, Gdi, Player, Rect, BLACKNESS, DSTNOP, PATCOPY, SRCCOPY, STOCK, WHITENESS};
use crate::types::{EmfPage, P};
use rodeo_codecs::dib::dib_bits_offset;
use rodeo_format::js;
use std::collections::HashSet;

const PLACEABLE_KEY: u32 = 0x9ac6_cdd7;
const DEFAULT_UNITS_PER_INCH: f64 = 1440.0;
const HEADER_BYTES: usize = 18;
const PLACEABLE_BYTES: usize = 22;
const PT_PER_MM: f64 = 72.0 / 25.4;

const EOF: u32 = 0x0000;
const SAVEDC: u32 = 0x001e;
const REALIZEPALETTE: u32 = 0x0035;
const SETPALENTRIES: u32 = 0x0037;
const SETBKMODE: u32 = 0x0102;
const SETMAPMODE: u32 = 0x0103;
const SETROP2: u32 = 0x0104;
const SETRELABS: u32 = 0x0105;
const SETPOLYFILLMODE: u32 = 0x0106;
const SETSTRETCHBLTMODE: u32 = 0x0107;
const SETTEXTCHAREXTRA: u32 = 0x0108;
const RESTOREDC: u32 = 0x0127;
const SETTEXTJUSTIFICATION: u32 = 0x020a;
const SETBKCOLOR: u32 = 0x0201;
const SETTEXTCOLOR: u32 = 0x0209;
const SETTEXTALIGN: u32 = 0x012e;
const SETWINDOWORG: u32 = 0x020b;
const SETWINDOWEXT: u32 = 0x020c;
const SETVIEWPORTORG: u32 = 0x020d;
const SETVIEWPORTEXT: u32 = 0x020e;
const OFFSETWINDOWORG: u32 = 0x020f;
const SCALEWINDOWEXT: u32 = 0x0410;
const OFFSETVIEWPORTORG: u32 = 0x0211;
const SCALEVIEWPORTEXT: u32 = 0x0412;
const LINETO: u32 = 0x0213;
const MOVETO: u32 = 0x0214;
const EXCLUDECLIPRECT: u32 = 0x0415;
const INTERSECTCLIPRECT: u32 = 0x0416;
const ARC: u32 = 0x0817;
const ELLIPSE: u32 = 0x0418;
const FLOODFILL: u32 = 0x0419;
const PIE: u32 = 0x081a;
const RECTANGLE: u32 = 0x041b;
const ROUNDRECT: u32 = 0x061c;
const PATBLT: u32 = 0x061d;
const SETPIXEL: u32 = 0x041f;
const OFFSETCLIPRGN: u32 = 0x0220;
const SETMAPPERFLAGS: u32 = 0x0231;
const TEXTOUT: u32 = 0x0521;
const BITBLT: u32 = 0x0922;
const STRETCHBLT: u32 = 0x0b23;
const POLYGON: u32 = 0x0324;
const POLYLINE: u32 = 0x0325;
const ESCAPE: u32 = 0x0626;
const SELECTCLIPREGION: u32 = 0x012c;
const FILLREGION: u32 = 0x0228;
const FRAMEREGION: u32 = 0x0429;
const INVERTREGION: u32 = 0x012a;
const PAINTREGION: u32 = 0x012b;
const SELECTPALETTE: u32 = 0x0234;
const SETLAYOUT: u32 = 0x0149;
const CHORD: u32 = 0x0830;
const POLYPOLYGON: u32 = 0x0538;
const EXTFLOODFILL: u32 = 0x0548;
const SETDIBTODEV: u32 = 0x0d33;
const DIBBITBLT: u32 = 0x0940;
const DIBSTRETCHBLT: u32 = 0x0b41;
const STRETCHDIB: u32 = 0x0f43;
const EXTTEXTOUT: u32 = 0x0a32;
const CREATEPALETTE: u32 = 0x00f7;
const CREATEPATTERNBRUSH: u32 = 0x01f9;
const DIBCREATEPATTERNBRUSH: u32 = 0x0142;
const ANIMATEPALETTE: u32 = 0x0436;
const RESIZEPALETTE: u32 = 0x0139;
const CREATEPENINDIRECT: u32 = 0x02fa;
const CREATEFONTINDIRECT: u32 = 0x02fb;
const CREATEBRUSHINDIRECT: u32 = 0x02fc;
const CREATEBITMAPINDIRECT: u32 = 0x02fd;
const CREATEBITMAP: u32 = 0x06fe;
const CREATEREGION: u32 = 0x06ff;
const DELETEOBJECT: u32 = 0x01f0;
const SELECTOBJECT: u32 = 0x012d;

const STOCK_BIT: u32 = 0x8000;
const ETO_OPAQUE: u32 = 2;
const ETO_CLIPPED: u32 = 4;
const BS_SOLID: u32 = 0;
const BS_NULL: u32 = 1;
const BS_HATCHED: u32 = 2;

/// A little-endian read at `at` of `n` bytes (the DataView's RangeError past the end).
fn rd_u16(b: &[u8], at: usize) -> Result<u16, String> {
    js::dataview_u16(b, at as f64)
}

fn rd_u32(b: &[u8], at: usize) -> Result<u32, String> {
    js::dataview_u32(b, at as f64)
}

fn rd_i16(b: &[u8], at: usize) -> Result<i16, String> {
    Ok(rd_u16(b, at)? as i16)
}

/// The byte at `i`, or None past the file's end (a JavaScript read of an array index past its end).
fn byte_at(b: &[u8], i: usize) -> Option<u8> {
    b.get(i).copied()
}

/// Reads a Windows metafile (.wmf) into the page Import Metafile places (wmfRead.ts's readWmf). Errors are the
/// TypeScript's messages.
pub fn read_wmf(bytes: &[u8]) -> Result<EmfPage, String> {
    let mut at: usize = 0;
    // (left, top, right, bottom, inch)
    let mut placeable: Option<(f64, f64, f64, f64, f64)> = None;
    if bytes.len() >= PLACEABLE_BYTES && rd_u32(bytes, 0)? == PLACEABLE_KEY {
        let left = rd_i16(bytes, 6)? as f64;
        let top = rd_i16(bytes, 8)? as f64;
        let right = rd_i16(bytes, 10)? as f64;
        let bottom = rd_i16(bytes, 12)? as f64;
        let inch0 = rd_u16(bytes, 14)? as f64;
        let inch = if inch0 == 0.0 { DEFAULT_UNITS_PER_INCH } else { inch0 };
        placeable = Some((left, top, right, bottom, inch));
        at = PLACEABLE_BYTES;
    }
    // the plain header: type 1 (in memory) or 2 (on disk), then its size in words, which is 9
    if at + HEADER_BYTES > bytes.len() || !(rd_u16(bytes, at)? == 1 || rd_u16(bytes, at)? == 2) || rd_u16(bytes, at + 2)? != 9 {
        return Err("it isn't a Windows metafile (WMF)".to_string());
    }
    at += HEADER_BYTES;

    let unit_mm = 25.4 / placeable.map_or(DEFAULT_UNITS_PER_INCH, |p| p.4);
    let frame = match placeable {
        Some((l, t, r, b, _)) => P { x: js::min(l, r) * unit_mm, y: js::min(t, b) * unit_mm },
        None => P { x: 0.0, y: 0.0 },
    };
    let width_mm = match placeable {
        Some((l, _, r, _, _)) => js::max(((r - l).abs()) * unit_mm, 0.01),
        None => 0.0,
    };
    let height_mm = match placeable {
        Some((_, t, _, b, _)) => js::max(((b - t).abs()) * unit_mm, 0.01),
        None => 0.0,
    };
    let mut p = Player::new(P { x: unit_mm, y: unit_mm }, frame, height_mm);
    // a plain file names no device, so until it sets a viewport its viewport is the size of its window
    let mut viewport_set = false;

    // the object table: the lowest number free at each CreateX, as the file's own handles count
    let mut used: HashSet<u64> = HashSet::new();
    let create = |used: &mut HashSet<u64>, p: &mut Player, o: Gdi| {
        let mut index: u64 = 0;
        while used.contains(&index) {
            index += 1;
        }
        used.insert(index);
        p.create(index, o);
    };

    while at + 6 <= bytes.len() {
        let words = rd_u32(bytes, at)? as u64;
        let fun = rd_u16(bytes, at + 4)? as u32;
        let size = words * 2;
        if words < 3 || at as u64 + size > bytes.len() as u64 {
            break;
        }
        let size = size as usize;
        let r = at;
        at += size;
        if fun == EOF {
            break;
        }
        // reads of the record, at offsets from its start (a DataView's read past the file's end throws)
        let w = |o: usize| rd_i16(bytes, r + o);
        let wu = |o: usize| rd_u16(bytes, r + o).map(|v| v as u32);
        let dw = |o: usize| rd_u32(bytes, r + o);
        // a DIB that starts `off` bytes into the record and runs to its end; None when its header doesn't read
        let dib_at = |off: usize| -> Result<Option<Dib>, String> {
            let bmi = r + off;
            let bits = dib_bits_offset(bytes, bmi as i64);
            if bits < 0 || bmi >= r + size {
                return Ok(None);
            }
            Ok(Some(Dib { bmi: bmi as f64, bmi_size: (r + size - bmi) as f64, bits: bits as f64, bits_size: 0.0 }))
        };
        // a string of `n` bytes at `o`, read as Latin-1 (the code page's bytes): a byte past the end is 0
        let bytes_at = |o: usize, n: usize| -> Vec<u16> { (0..n).map(|k| byte_at(bytes, r + o + k).unwrap_or(0) as u16).collect() };
        // a WMF word count padded to a whole word
        let padded = |n: usize| n + (n & 1);
        // the rectangle of a record whose four ints are bottom, right, top, left (in that order from `o`)
        let box_brtl = |o: usize| -> Result<(f64, f64, f64, f64), String> {
            Ok((w(o + 6)? as f64, w(o + 4)? as f64, w(o + 2)? as f64, w(o)? as f64))
        };

        match fun {
            SETMAPMODE => p.set_map_mode(wu(6)?),
            SETBKMODE => p.set_bk_mode(wu(6)? == 2),
            SETBKCOLOR => p.set_background(crate::player::color_ref(dw(6)?)),
            SETTEXTCOLOR => p.set_text_color(crate::player::color_ref(dw(6)?)),
            SETTEXTALIGN => p.set_text_align(wu(6)?),
            SETWINDOWORG => {
                let (x, y) = (w(8)? as f64, w(6)? as f64);
                p.set_window_org(P { x, y });
            }
            SETWINDOWEXT => {
                let (x, y) = (w(8)? as f64, w(6)? as f64);
                p.set_window_ext(P { x, y });
                if placeable.is_none() && !viewport_set {
                    p.set_viewport_ext(P { x, y });
                }
            }
            SETVIEWPORTORG => {
                let (x, y) = (w(8)? as f64, w(6)? as f64);
                p.set_viewport_org(P { x, y });
            }
            SETVIEWPORTEXT => {
                viewport_set = true;
                let (x, y) = (w(8)? as f64, w(6)? as f64);
                p.set_viewport_ext(P { x, y });
            }
            OFFSETWINDOWORG => {
                let (dx, dy) = (w(8)? as f64, w(6)? as f64);
                p.offset_org(false, dx, dy);
            }
            OFFSETVIEWPORTORG => {
                let (dx, dy) = (w(8)? as f64, w(6)? as f64);
                p.offset_org(true, dx, dy);
            }
            SCALEWINDOWEXT | SCALEVIEWPORTEXT => {
                // the parameters are yDenom, yNum, xDenom, xNum from offset 6
                let (a, b, c, d) = (w(12)? as f64, w(10)? as f64, w(8)? as f64, w(6)? as f64);
                p.scale_ext(fun == SCALEVIEWPORTEXT, a, b, c, d);
            }
            SAVEDC => p.save(),
            RESTOREDC => p.restore(w(6)? as i64),
            MOVETO => {
                let (x, y) = (w(8)? as f64, w(6)? as f64);
                p.move_to(P { x, y });
            }
            LINETO => {
                let (x, y) = (w(8)? as f64, w(6)? as f64);
                p.line_to(P { x, y });
            }
            INTERSECTCLIPRECT | EXCLUDECLIPRECT => {
                let (l, t, rr, b) = box_brtl(6)?;
                p.clip_rect(l, t, rr, b, if fun == INTERSECTCLIPRECT { crate::player::RGN_AND } else { crate::player::RGN_DIFF });
            }
            OFFSETCLIPRGN => {
                let (dx, dy) = (w(8)? as f64, w(6)? as f64);
                p.offset_clip(dx, dy);
            }
            SELECTCLIPREGION | FILLREGION | FRAMEREGION | INVERTREGION | PAINTREGION => p.skip("regions"),
            RECTANGLE => {
                let (l, t, rr, b) = box_brtl(6)?;
                p.rectangle(crate::player::Lrtb { l, t, r: rr, btm: b });
            }
            ELLIPSE => {
                let (l, t, rr, b) = box_brtl(6)?;
                p.ellipse(crate::player::Lrtb { l, t, r: rr, btm: b });
            }
            ROUNDRECT => {
                // height, width, then the box
                let b = crate::player::Lrtb { l: w(16)? as f64, t: w(14)? as f64, r: w(12)? as f64, btm: w(10)? as f64 };
                let (cw, ch) = (w(8)? as f64, w(6)? as f64);
                p.round_rect(b, cw, ch);
            }
            ARC | CHORD | PIE => {
                // yEnd, xEnd, yStart, xStart, then the box (the TS passes the start at w(12), w(10) and the end at w(8), w(6))
                let b = crate::player::Lrtb { l: w(20)? as f64, t: w(18)? as f64, r: w(16)? as f64, btm: w(14)? as f64 };
                let start = P { x: w(12)? as f64, y: w(10)? as f64 };
                let end = P { x: w(8)? as f64, y: w(6)? as f64 };
                let kind = if fun == ARC {
                    crate::player::ArcKind::Arc
                } else if fun == CHORD {
                    crate::player::ArcKind::Chord
                } else {
                    crate::player::ArcKind::Pie
                };
                p.arc(b, start, end, kind);
            }
            PATBLT => {
                // rop, height, width, y, x
                let rop = dw(6)?;
                if rop == PATCOPY || rop == BLACKNESS || rop == WHITENESS {
                    let d = Rect { x: w(16)? as f64, y: w(14)? as f64, w: w(12)? as f64, h: w(10)? as f64 };
                    p.fill_rop(d, rop);
                } else {
                    p.skip("bitmap raster operations");
                }
            }
            POLYGON | POLYLINE => {
                // n = min(count, floor((size - 8) / 4)); a negative bound makes no points
                let n = js::min(wu(6)? as f64, (((size as f64) - 8.0) / 4.0).floor());
                let n = if n > 0.0 { n as usize } else { 0 };
                let mut pts = Vec::new();
                for k in 0..n {
                    pts.push(P { x: w(8 + k * 4)? as f64, y: w(10 + k * 4)? as f64 });
                }
                p.poly(&pts, fun == POLYGON, false, false);
            }
            POLYPOLYGON => {
                // the number of polygons, their point counts, then the points of all of them
                let n_polys = wu(6)? as usize;
                let count_max = (size.saturating_sub(8)) / 2;
                let mut counts: Vec<usize> = Vec::new();
                for k in 0..n_polys.min(count_max) {
                    counts.push(wu(8 + k * 2)? as usize);
                }
                let mut k = 8 + counts.len() * 2;
                let mut runs: Vec<Vec<P>> = Vec::new();
                for &c in &counts {
                    let mut run = Vec::new();
                    let mut j = 0;
                    while j < c && k + 4 <= size {
                        run.push(P { x: w(k)? as f64, y: w(k + 2)? as f64 });
                        j += 1;
                        k += 4;
                    }
                    runs.push(run);
                }
                p.poly_poly(&runs, true);
            }
            TEXTOUT => {
                // the string (its count, then its bytes padded to a word), then y and x
                let n = wu(6)? as usize;
                let o = 8 + padded(n);
                if o + 4 > size {
                    // a short record: nothing drawn
                } else {
                    let (x, y) = (w(o + 2)? as f64, w(o)? as f64);
                    let text = bytes_at(8, n);
                    p.text(P { x, y }, &text, None, None);
                }
            }
            EXTTEXTOUT => {
                // y, x, the count, the options, a rectangle when the options clip or fill, the string, then the advances
                let n = wu(10)? as usize;
                let options = wu(12)?;
                let has_rect = options & (ETO_OPAQUE | ETO_CLIPPED) != 0;
                let o = if has_rect { 22 } else { 14 };
                if o + padded(n) <= size {
                    // the rectangle is left, top, right, bottom from 14 (not the record's bottom-first order)
                    let rect = if has_rect { Some((w(14)? as f64, w(16)? as f64, w(18)? as f64, w(20)? as f64)) } else { None };
                    if let Some((l, t, rr, b)) = rect {
                        if options & ETO_OPAQUE != 0 {
                            p.fill_box(l, t, rr, b);
                        }
                    }
                    let mut advance: Option<f64> = None;
                    if o + padded(n) + n * 2 <= size && n > 0 {
                        let mut total = 0.0;
                        let dx_at = o + padded(n);
                        for k in 0..n {
                            total += w(dx_at + k * 2)? as f64;
                        }
                        advance = Some(total);
                    }
                    let clip_to = match rect {
                        Some((l, t, rr, b)) if options & ETO_CLIPPED != 0 => Some(p.rect_points(l, t, rr, b)),
                        _ => None,
                    };
                    let mut text = bytes_at(o, n);
                    while text.last() == Some(&0) {
                        text.pop();
                    }
                    let (x, y) = (w(8)? as f64, w(6)? as f64);
                    p.text(P { x, y }, &text, advance, clip_to);
                }
            }
            STRETCHDIB => {
                // rop, usage, then the source (height, width, y, x), the destination (height, width, y, x), and the DIB
                let dest = Rect { x: w(26)? as f64, y: w(24)? as f64, w: w(22)? as f64, h: w(20)? as f64 };
                let src = Rect { x: w(18)? as f64, y: w(16)? as f64, w: w(14)? as f64, h: w(12)? as f64 };
                let dib = dib_at(28)?;
                let rop = dw(6)?;
                let usage = wu(10)?;
                p.bitmap(bytes, dest, src, dib, rop, usage);
            }
            DIBSTRETCHBLT => {
                // rop, source (height, width, y, x), destination (height, width, y, x), and the DIB
                let dest = Rect { x: w(24)? as f64, y: w(22)? as f64, w: w(20)? as f64, h: w(18)? as f64 };
                let src = Rect { x: w(16)? as f64, y: w(14)? as f64, w: w(12)? as f64, h: w(10)? as f64 };
                let dib = dib_at(26)?;
                let rop = dw(6)?;
                p.bitmap(bytes, dest, src, dib, rop, 0);
            }
            DIBBITBLT => {
                // rop, source (y, x, height, width), destination (y, x), and an optional DIB
                let dest = Rect { x: w(20)? as f64, y: w(18)? as f64, w: w(16)? as f64, h: w(14)? as f64 };
                let src = Rect { x: w(12)? as f64, y: w(10)? as f64, w: w(16)? as f64, h: w(14)? as f64 };
                let rop = dw(6)?;
                let dib = if size > 22 { dib_at(22)? } else { None };
                if dib.is_some() {
                    p.bitmap(bytes, dest, src, dib, rop, 0);
                } else if rop == PATCOPY || rop == BLACKNESS || rop == WHITENESS {
                    p.fill_rop(dest, rop);
                } else if rop != DSTNOP {
                    p.skip("bitmap raster operations");
                }
            }
            SETDIBTODEV => {
                // usage, scan count, start scan, source (y, x, height, width), destination (y, x), and the DIB
                let h = w(16)? as f64;
                let width = w(18)? as f64;
                let dest = Rect { x: w(22)? as f64, y: w(20)? as f64, w: width, h };
                let src = Rect { x: w(14)? as f64, y: w(12)? as f64, w: width, h };
                let dib = dib_at(24)?;
                let usage = wu(6)?;
                p.bitmap(bytes, dest, src, dib, SRCCOPY, usage);
            }
            BITBLT | STRETCHBLT => {
                // a copy from a device-dependent bitmap has no pixels in the file
                p.skip("pictures");
            }
            CREATEPENINDIRECT => {
                // style, the width (x, then y), and the colour
                let style = wu(6)?;
                let width = w(8)? as f64;
                let colour = dw(12)?;
                create(&mut used, &mut p, pen_of(style, width, colour));
            }
            CREATEBRUSHINDIRECT => {
                let style = wu(6)?;
                if style != BS_SOLID && style != BS_HATCHED && style != BS_NULL {
                    p.skip("hatched or patterned fills");
                }
                let colour = dw(8)?;
                let hatch = wu(12)? as f64;
                create(&mut used, &mut p, brush_of(style, colour, hatch));
            }
            CREATEFONTINDIRECT => {
                // the LOGFONT16: height, width, escapement, orientation, weight, then italic at 16 and the face at 24
                let mut face: Vec<u16> = Vec::new();
                let mut k = 0;
                while k < 32 && r + 24 + k < r + size {
                    let c = byte_at(bytes, r + 24 + k).unwrap_or(0);
                    if c == 0 {
                        break;
                    }
                    face.push(c as u16);
                    k += 1;
                }
                let height = w(6)? as f64;
                let escapement = w(10)? as f64;
                let weight = w(14)? as f64;
                // a byte past the file's end is undefined, which is not 0
                let italic = byte_at(bytes, r + 16) != Some(0);
                create(&mut used, &mut p, font_of(height, escapement, weight, italic, face));
            }
            CREATEPATTERNBRUSH | DIBCREATEPATTERNBRUSH => {
                p.skip("hatched or patterned fills");
                create(&mut used, &mut p, Gdi::Brush(crate::player::Brush { color: None, hatch: None }));
            }
            CREATEPALETTE | CREATEBITMAP | CREATEBITMAPINDIRECT | CREATEREGION => {
                create(&mut used, &mut p, Gdi::Other);
            }
            DELETEOBJECT => {
                let index = wu(6)? as u64;
                used.remove(&index);
                p.delete(index);
            }
            SELECTOBJECT => {
                let index = wu(6)?;
                let i = if index & STOCK_BIT != 0 { STOCK + (index & !STOCK_BIT & 0xffff) as u64 } else { index as u64 };
                p.select(i);
            }
            // state records that change nothing drawn here, and palette records (colours are read as RGB)
            SETROP2 | SETRELABS | SETPOLYFILLMODE | SETSTRETCHBLTMODE | SETTEXTCHAREXTRA | SETTEXTJUSTIFICATION | SETMAPPERFLAGS | SETLAYOUT | REALIZEPALETTE
            | SETPALENTRIES | SELECTPALETTE | RESIZEPALETTE | ANIMATEPALETTE => {}
            ESCAPE => p.skip("escapes"),
            FLOODFILL | EXTFLOODFILL | SETPIXEL => p.skip("other records"),
            _ => p.skip("other records"),
        }
    }

    if placeable.is_some() {
        return Ok(p.into_page(width_mm, height_mm));
    }
    // a plain file has no frame: the page is what it draws, moved so its corner is the origin
    let fit = drawn_box(&p);
    p.move_by(-fit.x0, -fit.y0);
    Ok(p.into_page(fit.w / PT_PER_MM, fit.h / PT_PER_MM))
}

/// The box the player's drawing covers, in page points.
struct Fit {
    x0: f64,
    y0: f64,
    w: f64,
    h: f64,
}

fn drawn_box(p: &Player) -> Fit {
    let mut xs: Vec<f64> = Vec::new();
    let mut ys: Vec<f64> = Vec::new();
    for path in &p.paths {
        for sub in &path.subpaths {
            for q in &sub.points {
                xs.push(q.x);
                ys.push(q.y);
            }
        }
    }
    for t in &p.texts {
        xs.push(t.at.x);
        ys.push(t.at.y);
    }
    for pic in &p.pictures {
        xs.push(pic.x0);
        xs.push(pic.x1);
        ys.push(pic.y0);
        ys.push(pic.y1);
    }
    if xs.is_empty() {
        return Fit { x0: 0.0, y0: 0.0, w: PT_PER_MM * 25.4, h: PT_PER_MM * 25.4 };
    }
    let x0 = js::min_of(&xs);
    let y0 = js::min_of(&ys);
    // a drawing of one point has no size: it is given a point each way, so the page is not empty
    Fit { x0, y0, w: js::max(js::max_of(&xs) - x0, 1.0), h: js::max(js::max_of(&ys) - y0, 1.0) }
}
