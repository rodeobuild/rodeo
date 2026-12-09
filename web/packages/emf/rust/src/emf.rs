//! read.ts's readEmf, readFile and readRecords in Rust, step for step: an enhanced metafile's GDI records, played through the
//! same player as the WMF (player.rs), and its EMF+ records through the EMF+ player (plus.rs), for a plus-only file, an
//! embedded dual file's images, and a dual file whose GDI records draw nothing.

use crate::plus::PlusPlayer;
use crate::player::{brush_of, color_ref, font_of, pen_of, rgb, ArcKind, Dib, Gdi, GradVertex, Lrtb, Player, Rect, Xform, BLACKNESS, DSTNOP, PATCOPY, SRCCOPY, WHITENESS};
use crate::types::{EmfPage, P};
use rodeo_format::js;

const HEADER: u32 = 1;
const POLYBEZIER: u32 = 2;
const POLYGON: u32 = 3;
const POLYLINE: u32 = 4;
const POLYBEZIERTO: u32 = 5;
const POLYLINETO: u32 = 6;
const POLYPOLYLINE: u32 = 7;
const POLYPOLYGON: u32 = 8;
const SETWINDOWEXTEX: u32 = 9;
const SETWINDOWORGEX: u32 = 10;
const SETVIEWPORTEXTEX: u32 = 11;
const SETVIEWPORTORGEX: u32 = 12;
const EOF: u32 = 14;
const SETMAPMODE: u32 = 17;
const SETBKMODE: u32 = 18;
const SETPOLYFILLMODE: u32 = 19;
const SETTEXTALIGN: u32 = 22;
const SETBKCOLOR: u32 = 25;
const SETTEXTCOLOR: u32 = 24;
const OFFSETCLIPRGN: u32 = 26;
const MOVETOEX: u32 = 27;
const EXCLUDECLIPRECT: u32 = 29;
const INTERSECTCLIPRECT: u32 = 30;
const SCALEVIEWPORTEXTEX: u32 = 31;
const SCALEWINDOWEXTEX: u32 = 32;
const SAVEDC: u32 = 33;
const RESTOREDC: u32 = 34;
const SETWORLDTRANSFORM: u32 = 35;
const MODIFYWORLDTRANSFORM: u32 = 36;
const SELECTOBJECT: u32 = 37;
const CREATEPEN: u32 = 38;
const CREATEBRUSHINDIRECT: u32 = 39;
const DELETEOBJECT: u32 = 40;
const ANGLEARC: u32 = 41;
const ELLIPSE: u32 = 42;
const RECTANGLE: u32 = 43;
const ROUNDRECT: u32 = 44;
const ARC: u32 = 45;
const CHORD: u32 = 46;
const PIE: u32 = 47;
const SETMITERLIMIT: u32 = 58;
const LINETO: u32 = 54;
const ARCTO: u32 = 55;
const POLYDRAW: u32 = 56;
const SETARCDIRECTION: u32 = 57;
const BEGINPATH: u32 = 59;
const ENDPATH: u32 = 60;
const CLOSEFIGURE: u32 = 61;
const FILLPATH: u32 = 62;
const STROKEANDFILLPATH: u32 = 63;
const STROKEPATH: u32 = 64;
const SELECTCLIPPATH: u32 = 67;
const ABORTPATH: u32 = 68;
const GDICOMMENT: u32 = 70;
const FILLRGN: u32 = 71;
const FRAMERGN: u32 = 72;
const INVERTRGN: u32 = 73;
const PAINTRGN: u32 = 74;
const EXTSELECTCLIPRGN: u32 = 75;
const BITBLT: u32 = 76;
const STRETCHBLT: u32 = 77;
const MASKBLT: u32 = 78;
const PLGBLT: u32 = 79;
const SETDIBITSTODEVICE: u32 = 80;
const STRETCHDIBITS: u32 = 81;
const EXTCREATEFONTINDIRECTW: u32 = 82;
const EXTTEXTOUTA: u32 = 83;
const EXTTEXTOUTW: u32 = 84;
const POLYBEZIER16: u32 = 85;
const POLYGON16: u32 = 86;
const POLYLINE16: u32 = 87;
const POLYBEZIERTO16: u32 = 88;
const POLYLINETO16: u32 = 89;
const POLYPOLYLINE16: u32 = 90;
const POLYPOLYGON16: u32 = 91;
const POLYDRAW16: u32 = 92;
const CREATEMONOBRUSH: u32 = 93;
const CREATEDIBPATTERNBRUSHPT: u32 = 94;
const EXTCREATEPEN: u32 = 95;
const POLYTEXTOUTA: u32 = 96;
const POLYTEXTOUTW: u32 = 97;
const GRADIENTFILL: u32 = 118;
const SMALLTEXTOUT: u32 = 108;
const ALPHABLEND: u32 = 114;
const TRANSPARENTBLT: u32 = 116;

const EMF_SIGNATURE: u32 = 0x464d_4520;
const EMF_PLUS: u32 = 0x2b46_4d45;

const BS_SOLID: u32 = 0;
const BS_NULL: u32 = 1;
const BS_HATCHED: u32 = 2;
const OPAQUE: u32 = 2;
const GRADIENT_RECT_V: u32 = 1;
const GRADIENT_TRIANGLE: u32 = 2;
const ETO_OPAQUE: u32 = 2;
const ETO_CLIPPED: u32 = 4;
const ETO_PDY: u32 = 0x2000;
const RGN_AND: u32 = 1;
const RGN_DIFF: u32 = 4;

/// A little-endian read at an absolute position of the file (a DataView's RangeError past its end).
fn u32_at(b: &[u8], o: f64) -> Result<u32, String> {
    js::dataview_u32(b, o)
}

fn i32_at(b: &[u8], o: f64) -> Result<i32, String> {
    js::dataview_u32(b, o).map(|v| v as i32)
}

fn f32_at(b: &[u8], o: f64) -> Result<f64, String> {
    js::dataview_u32(b, o).map(|v| f32::from_bits(v) as f64)
}

fn u16_at(b: &[u8], o: f64) -> Result<u32, String> {
    js::dataview_u16(b, o).map(|v| v as u32)
}

fn i16_at(b: &[u8], o: f64) -> Result<f64, String> {
    js::dataview_u16(b, o).map(|v| v as i16 as f64)
}

/// `Array.from({ length: n })` for a count: a fraction floors, a negative or NaN count is none.
fn len_of(n: f64) -> usize {
    if n.is_nan() || n <= 0.0 {
        0
    } else {
        n.floor() as usize
    }
}

/// `Math.min(a, b)` for the counts read from a record (never NaN here).
fn min_f(a: f64, b: f64) -> f64 {
    js::min(a, b)
}

/// The points of `n` 8-byte (32-bit) pairs at the absolute position `base`.
fn pts32(b: &[u8], base: f64, n: usize) -> Result<Vec<P>, String> {
    let mut out = Vec::new();
    for k in 0..n {
        let o = base + k as f64 * 8.0;
        out.push(P { x: i32_at(b, o)? as f64, y: i32_at(b, o + 4.0)? as f64 });
    }
    Ok(out)
}

/// The points of `n` 4-byte (16-bit) pairs at the absolute position `base`.
fn pts16(b: &[u8], base: f64, n: usize) -> Result<Vec<P>, String> {
    let mut out = Vec::new();
    for k in 0..n {
        let o = base + k as f64 * 4.0;
        out.push(P { x: i16_at(b, o)?, y: i16_at(b, o + 2.0)? });
    }
    Ok(out)
}

/// A rectangle (left, top, right, bottom) at the absolute position `o`.
fn rect_at(b: &[u8], o: f64) -> Result<Lrtb, String> {
    Ok(Lrtb { l: i32_at(b, o)? as f64, t: i32_at(b, o + 4.0)? as f64, r: i32_at(b, o + 8.0)? as f64, btm: i32_at(b, o + 12.0)? as f64 })
}

/// The fields of a text record's string (EMRTEXT, or the ExtTextOut record itself), with the positions of its parts
/// relative to the record.
struct TextAt {
    x: f64,
    y: f64,
    chars: f64,
    off_string: f64,
    options: u32,
    rect_at: Option<f64>,
    off_dx: f64,
}

/// One string of an ExtTextOut or a PolyTextOut record at `r` (read.ts's drawText).
fn draw_text(p: &mut Player, b: &[u8], r: f64, size: f64, wide: bool, t: &TextAt) -> Result<(), String> {
    let unit = if wide { 2.0 } else { 1.0 };
    if t.off_string + t.chars * unit > size {
        return Ok(());
    }
    // the rectangle an opaque or clipped string names
    let rect = match t.rect_at {
        Some(ra) if t.options & (ETO_OPAQUE | ETO_CLIPPED) != 0 => Some(rect_at(b, r + ra)?),
        _ => None,
    };
    if let Some(rc) = &rect {
        if t.options & ETO_OPAQUE != 0 {
            p.fill_box(rc.l, rc.t, rc.r, rc.btm);
        }
    }
    let mut units: Vec<u16> = Vec::new();
    let mut k = 0.0;
    while k < t.chars {
        let unit_value = if wide { u16_at(b, r + t.off_string + k * 2.0)? as u16 } else { js::at(b, r + t.off_string + k).unwrap_or(0) as u16 };
        units.push(unit_value);
        k += 1.0;
    }
    // the characters' advances, when the record gives them (pairs, x then y, with ETO_PDY)
    let step = if t.options & ETO_PDY != 0 { 8.0 } else { 4.0 };
    let mut advance: Option<f64> = None;
    if t.off_dx > 0.0 && t.off_dx + t.chars * step <= size {
        let mut sum = 0.0;
        let mut k = 0.0;
        while k < t.chars {
            sum += i32_at(b, r + t.off_dx + k * step)? as f64;
            k += 1.0;
        }
        advance = Some(sum);
    }
    let clip_to = match &rect {
        Some(rc) if t.options & ETO_CLIPPED != 0 => Some(p.rect_points(rc.l, rc.t, rc.r, rc.btm)),
        _ => None,
    };
    // text.replace(/\0+$/, "")
    while units.last() == Some(&0) {
        units.pop();
    }
    p.text(P { x: t.x, y: t.y }, &units, advance, clip_to);
    Ok(())
}

/// The bitmap a record names at these offsets (from the record's start), or None when the record has none in the file.
fn dib_at(r: f64, off_bmi: f64, cb_bmi: f64, off_bits: f64, cb_bits: f64) -> Option<Dib> {
    if cb_bmi == 0.0 || off_bmi == 0.0 {
        return None;
    }
    Some(Dib { bmi: r + off_bmi, bmi_size: cb_bmi, bits: r + off_bits, bits_size: cb_bits })
}

/// Reads an enhanced metafile (readEmf).
pub fn read_emf(bytes: &[u8]) -> Result<EmfPage, String> {
    read_file(bytes, 0)
}

/// Reads a metafile at `depth` (readFile: 0 for the file itself, more for one embedded in an EMF+ image). A dual file whose
/// GDI records draw nothing is drawn from its EMF+ records instead, and the reading says so.
pub fn read_file(bytes: &[u8], depth: u32) -> Result<EmfPage, String> {
    let only = plus_only_file(bytes);
    let page = read_records(bytes, only, depth)?;
    if !only && page.skipped.iter().any(|(k, n)| k == "EMF+ drawing" && *n != 0.0) {
        let mut plus = read_records(bytes, true, depth)?;
        plus.notes.push("The GDI records draw nothing; the EMF+ records are drawn instead.".to_string());
        return Ok(plus);
    }
    Ok(page)
}

/// Reads a metafile's records (readRecords): with `plus_only`, its GDI records are skipped and its EMF+ records are drawn.
fn read_records(bytes: &[u8], plus_only: bool, depth: u32) -> Result<EmfPage, String> {
    let b = bytes;
    if bytes.len() < 88 || u32_at(b, 0.0)? != HEADER || u32_at(b, 40.0)? != EMF_SIGNATURE {
        return Err("it isn't an enhanced metafile (EMF)".to_string());
    }
    let header_size = u32_at(b, 4.0)?;
    // the frame, 0.01 mm, and the reference device: its pixels and its millimetres (or micrometres)
    let mut frame = (i32_at(b, 24.0)? as f64 / 100.0, i32_at(b, 28.0)? as f64 / 100.0, i32_at(b, 32.0)? as f64 / 100.0, i32_at(b, 36.0)? as f64 / 100.0);
    let dev_px = (i32_at(b, 72.0)? as f64, i32_at(b, 76.0)? as f64);
    let mut dev_mm = (i32_at(b, 80.0)? as f64, i32_at(b, 84.0)? as f64);
    if header_size >= 108 && i32_at(b, 100.0)? > 0 && i32_at(b, 104.0)? > 0 {
        dev_mm = (i32_at(b, 100.0)? as f64 / 1000.0, i32_at(b, 104.0)? as f64 / 1000.0);
    }
    if !(dev_px.0 > 0.0 && dev_px.1 > 0.0 && dev_mm.0 > 0.0 && dev_mm.1 > 0.0) {
        return Err("its header gives no reference device".to_string());
    }
    let mm_per_px = (dev_mm.0 / dev_px.0, dev_mm.1 / dev_px.1);
    // a frame that says nothing: the bounds, in device pixels
    if !(frame.2 > frame.0 && frame.3 > frame.1) {
        frame = (
            i32_at(b, 8.0)? as f64 * mm_per_px.0,
            i32_at(b, 12.0)? as f64 * mm_per_px.1,
            (i32_at(b, 16.0)? as f64 + 1.0) * mm_per_px.0,
            (i32_at(b, 20.0)? as f64 + 1.0) * mm_per_px.1,
        );
    }
    let width_mm = js::max(frame.2 - frame.0, 0.01);
    let height_mm = js::max(frame.3 - frame.1, 0.01);
    let mut p = Player::new(P { x: mm_per_px.0, y: mm_per_px.1 }, P { x: frame.0, y: frame.1 }, height_mm);
    // a file's EMF+ records play when it is EMF+ only; an embedded dual file's EMF+ records play for its image draws
    let mut plus = if plus_only || depth > 0 { Some(PlusPlayer::new((mm_per_px.0 + mm_per_px.1) / 2.0, depth)) } else { None };
    if let Some(pl) = plus.as_mut() {
        pl.images_only = !plus_only;
    }

    let mut at: f64 = 0.0;
    while at + 8.0 <= bytes.len() as f64 {
        let ty = u32_at(b, at)?;
        let size = u32_at(b, at + 4.0)? as f64;
        if size < 8.0 || (size as u64) % 4 != 0 || at + size > bytes.len() as f64 {
            break;
        }
        let r = at;
        at += size;
        if ty == EOF {
            break;
        }
        if plus_only && ty != GDICOMMENT {
            continue;
        }
        // reads of the record at offsets from its start (a DataView's read past the file's end throws)
        let ru = |o: f64| u32_at(b, r + o);
        let ri = |o: f64| i32_at(b, r + o);
        let rf = |o: f64| f32_at(b, r + o);
        let box_at = |o: f64| rect_at(b, r + o);
        let pts32_at = |o: f64, n: usize| pts32(b, r + o, n);
        let pts16_at = |o: f64, n: usize| pts16(b, r + o, n);
        // a count of records of `each` bytes after the first `o` bytes: the count read, at most what the record holds
        let count = |o: f64, each: f64| -> Result<f64, String> { Ok(js::max(0.0, min_f(u32_at(b, r + o)? as f64, ((size - o - 4.0) / each).floor()))) };
        let point_at = |o: f64| -> Result<P, String> { Ok(P { x: ri(o)? as f64, y: ri(o + 4.0)? as f64 }) };

        match ty {
            POLYBEZIER | POLYGON | POLYLINE | POLYBEZIERTO | POLYLINETO => {
                let n = count(24.0, 8.0)?;
                let pts = pts32_at(28.0, len_of(n))?;
                p.poly(&pts, ty == POLYGON, ty == POLYBEZIER || ty == POLYBEZIERTO, ty == POLYBEZIERTO || ty == POLYLINETO);
            }
            POLYBEZIER16 | POLYGON16 | POLYLINE16 | POLYBEZIERTO16 | POLYLINETO16 => {
                let n = count(24.0, 4.0)?;
                let pts = pts16_at(28.0, len_of(n))?;
                p.poly(&pts, ty == POLYGON16, ty == POLYBEZIER16 || ty == POLYBEZIERTO16, ty == POLYBEZIERTO16 || ty == POLYLINETO16);
            }
            POLYPOLYLINE | POLYPOLYGON | POLYPOLYLINE16 | POLYPOLYGON16 => {
                let wide = ty == POLYPOLYLINE || ty == POLYPOLYGON;
                let polys = ru(24.0)? as f64;
                let total = ru(28.0)? as f64;
                let n_counts = len_of(min_f(polys, (size - 32.0) / 4.0));
                let mut counts: Vec<f64> = Vec::new();
                for k in 0..n_counts {
                    counts.push(ru(32.0 + k as f64 * 4.0)? as f64);
                }
                let o = 32.0 + counts.len() as f64 * 4.0;
                let all = if wide {
                    pts32_at(o, len_of(min_f(total, (size - o) / 8.0)))?
                } else {
                    pts16_at(o, len_of(min_f(total, (size - o) / 4.0)))?
                };
                let mut runs: Vec<Vec<P>> = Vec::new();
                let mut k = 0.0;
                for c in counts {
                    runs.push(js::slice(&all, k, k + c));
                    k += c;
                }
                p.poly_poly(&runs, ty == POLYPOLYGON || ty == POLYPOLYGON16);
            }
            POLYDRAW | POLYDRAW16 => {
                let wide = ty == POLYDRAW;
                let n = count(24.0, if wide { 9.0 } else { 5.0 })?;
                let n = len_of(n);
                let pts = if wide { pts32_at(28.0, n)? } else { pts16_at(28.0, n)? };
                let t_off = r + 28.0 + n as f64 * (if wide { 8.0 } else { 4.0 });
                let mut types: Vec<u8> = Vec::new();
                for k in 0..n {
                    types.push(js::at(b, t_off + k as f64).unwrap_or(0));
                }
                p.poly_draw(&pts, &types);
            }
            RECTANGLE => p.rectangle(box_at(8.0)?),
            ELLIPSE => p.ellipse(box_at(8.0)?),
            ROUNDRECT => {
                let bx = box_at(8.0)?;
                p.round_rect(bx, ri(24.0)? as f64, ri(28.0)? as f64);
            }
            ARC | ARCTO | CHORD | PIE => {
                let bx = box_at(8.0)?;
                let start = point_at(24.0)?;
                let end = point_at(32.0)?;
                let kind = match ty {
                    ARC => ArcKind::Arc,
                    ARCTO => ArcKind::ArcTo,
                    CHORD => ArcKind::Chord,
                    _ => ArcKind::Pie,
                };
                p.arc(bx, start, end, kind);
            }
            ANGLEARC => {
                let c = P { x: ri(8.0)? as f64, y: ri(12.0)? as f64 };
                let radius = ru(16.0)? as f64;
                let start = rf(20.0)?;
                let sweep = rf(24.0)?;
                p.angle_arc(c, radius, start, sweep);
            }
            MOVETOEX => p.move_to(point_at(8.0)?),
            LINETO => p.line_to(point_at(8.0)?),
            BEGINPATH => p.begin_path(),
            ENDPATH => p.end_path(),
            ABORTPATH => p.abort_path(),
            CLOSEFIGURE => p.close_figure(),
            FILLPATH => p.use_path(true, false),
            STROKEPATH => p.use_path(false, true),
            STROKEANDFILLPATH => p.use_path(true, true),
            SELECTCLIPPATH => p.clip_path(ru(8.0)?),
            INTERSECTCLIPRECT | EXCLUDECLIPRECT => {
                let bx = box_at(8.0)?;
                p.clip_rect(bx.l, bx.t, bx.r, bx.btm, if ty == INTERSECTCLIPRECT { RGN_AND } else { RGN_DIFF });
            }
            OFFSETCLIPRGN => {
                let dx = ri(8.0)? as f64;
                let dy = ri(12.0)? as f64;
                p.offset_clip(dx, dy);
            }
            EXTSELECTCLIPRGN => {
                // RgnData: a RGNDATAHEADER of 32 bytes at 16 (its count at 24), then the RECTLs of the rectangles
                let cb = ru(8.0)?;
                let n_count = if cb > 0 && size >= 48.0 { min_f(ru(24.0)? as f64, ((size - 48.0) / 16.0).floor()) } else { 0.0 };
                let mut rects: Vec<Vec<P>> = Vec::new();
                for k in 0..len_of(n_count) {
                    let o = 48.0 + k as f64 * 16.0;
                    let (l, t, rr, bt) = (ri(o)? as f64, ri(o + 4.0)? as f64, ri(o + 8.0)? as f64, ri(o + 12.0)? as f64);
                    rects.push(p.rect_points(l, t, rr, bt));
                }
                if cb > 0 && n_count == 0.0 {
                    p.skip("regions");
                }
                let mode = ru(12.0)?;
                p.clip_rects(&rects, mode);
            }
            SETMAPMODE => p.set_map_mode(ru(8.0)?),
            SETWINDOWORGEX => p.set_window_org(point_at(8.0)?),
            SETWINDOWEXTEX => p.set_window_ext(point_at(8.0)?),
            SETVIEWPORTORGEX => p.set_viewport_org(point_at(8.0)?),
            SETVIEWPORTEXTEX => p.set_viewport_ext(point_at(8.0)?),
            SCALEVIEWPORTEXTEX | SCALEWINDOWEXTEX => {
                let xn = ri(8.0)? as f64;
                let xd = ri(12.0)? as f64;
                let yn = ri(16.0)? as f64;
                let yd = ri(20.0)? as f64;
                p.scale_ext(ty == SCALEVIEWPORTEXTEX, xn, xd, yn, yd);
            }
            SETWORLDTRANSFORM | MODIFYWORLDTRANSFORM => {
                let mut x: Xform = [0.0; 6];
                for (k, slot) in x.iter_mut().enumerate() {
                    *slot = rf(8.0 + k as f64 * 4.0)?;
                }
                let mode = if ty == SETWORLDTRANSFORM { None } else { Some(ru(32.0)?) };
                p.set_world(x, mode);
            }
            SETARCDIRECTION => p.set_arc_direction(ru(8.0)?),
            SETMITERLIMIT => p.set_miter(rf(8.0)?),
            SETBKCOLOR => p.set_background(color_ref(ru(8.0)?)),
            SETTEXTCOLOR => p.set_text_color(color_ref(ru(8.0)?)),
            SETTEXTALIGN => p.set_text_align(ru(8.0)?),
            // holes are found by nesting, as Import PDF finds them
            SETPOLYFILLMODE => {}
            SETBKMODE => p.set_bk_mode(ru(8.0)? == OPAQUE),
            SAVEDC => p.save(),
            RESTOREDC => p.restore(ri(8.0)? as i64),
            CREATEPEN => {
                let index = ru(8.0)? as u64;
                let style = ru(12.0)?;
                let width = ri(16.0)? as f64;
                let colour = ru(24.0)?;
                p.create(index, pen_of(style, width, colour));
            }
            EXTCREATEPEN => {
                // the EXTLOGPEN at 28: style, width, brush style, colour, hatch, then the style entries
                let index = ru(8.0)? as u64;
                let n_entries = js::max(0.0, min_f(ru(48.0)? as f64, (size - 52.0) / 4.0));
                let mut entries: Vec<f64> = Vec::new();
                for k in 0..len_of(n_entries) {
                    entries.push(ru(52.0 + k as f64 * 4.0)? as f64);
                }
                let style = ru(28.0)?;
                let width = ru(32.0)?;
                let brush_style = ru(36.0)?;
                let colour = color_ref(ru(40.0)?);
                let pen = p.ext_pen(style, width as f64, brush_style, colour, &entries);
                p.create(index, pen);
            }
            CREATEBRUSHINDIRECT => {
                let style = ru(12.0)?;
                if style != BS_SOLID && style != BS_HATCHED && style != BS_NULL {
                    p.skip("hatched or patterned fills");
                }
                let index = ru(8.0)? as u64;
                let colour = ru(16.0)?;
                let hatch = ru(20.0)? as f64;
                p.create(index, brush_of(style, colour, hatch));
            }
            GRADIENTFILL => {
                // TRIVERTEXs of 16 bytes from 36 (x, y, then 16-bit red, green, blue), and the mesh after them
                let n_ver = ru(24.0)? as f64;
                let n_tri = ru(28.0)? as f64;
                let mode = ru(32.0)?;
                let mut verts: Vec<GradVertex> = Vec::new();
                for k in 0..len_of(min_f(n_ver, (size - 36.0) / 16.0)) {
                    let o = r + 36.0 + k as f64 * 16.0;
                    let x = i32_at(b, o)? as f64;
                    let y = i32_at(b, o + 4.0)? as f64;
                    let c = rgb(
                        (u16_at(b, o + 8.0)? >> 8) as f64,
                        (u16_at(b, o + 10.0)? >> 8) as f64,
                        (u16_at(b, o + 12.0)? >> 8) as f64,
                    );
                    verts.push(GradVertex { x, y, c });
                }
                let mesh_at = r + 36.0 + n_ver * 16.0;
                let nv = verts.len() as f64;
                if mode == GRADIENT_TRIANGLE {
                    // each triangle: three vertex indices
                    let mut k = 0.0;
                    while k < n_tri && mesh_at + k * 12.0 + 12.0 <= r + size {
                        let mut idx = [0.0f64; 3];
                        for (j, o) in [0.0, 4.0, 8.0].iter().enumerate() {
                            idx[j] = u32_at(b, mesh_at + k * 12.0 + o)? as f64;
                        }
                        if idx.iter().all(|&i| i < nv) {
                            p.gradient_triangle(&[verts[idx[0] as usize], verts[idx[1] as usize], verts[idx[2] as usize]]);
                        }
                        k += 1.0;
                    }
                    p.note("a triangle gradient is drawn in one colour, the average of its vertices");
                } else {
                    // each rectangle: the indices of its upper-left and lower-right vertices
                    let mut k = 0.0;
                    while k < n_tri && mesh_at + k * 8.0 + 8.0 <= r + size {
                        let a = u32_at(b, mesh_at + k * 8.0)? as f64;
                        let c = u32_at(b, mesh_at + k * 8.0 + 4.0)? as f64;
                        if a < nv && c < nv {
                            p.gradient_rect(verts[a as usize], verts[c as usize], mode == GRADIENT_RECT_V);
                        }
                        k += 1.0;
                    }
                }
            }
            CREATEMONOBRUSH | CREATEDIBPATTERNBRUSHPT => {
                p.skip("hatched or patterned fills");
                let index = ru(8.0)? as u64;
                p.create(index, Gdi::Brush(crate::player::Brush { color: None, hatch: None }));
            }
            EXTCREATEFONTINDIRECTW => {
                // the LOGFONTW at 12: height, width, escapement (28 weight, 32 italic, 40 the face name)
                let index = ru(8.0)? as u64;
                let height = ri(12.0)? as f64;
                let escapement = ri(20.0)? as f64;
                let weight = ri(28.0)? as f64;
                let italic = js::at(b, r + 32.0) != Some(0);
                let face = if size >= 104.0 { face_of(b, r + 40.0, r + size)? } else { Vec::new() };
                p.create(index, font_of(height, escapement, weight, italic, face));
            }
            SELECTOBJECT => p.select(ru(8.0)? as u64),
            DELETEOBJECT => p.delete(ru(8.0)? as u64),
            EXTTEXTOUTW | EXTTEXTOUTA => {
                let t = TextAt {
                    x: ri(36.0)? as f64,
                    y: ri(40.0)? as f64,
                    chars: ru(44.0)? as f64,
                    off_string: ru(48.0)? as f64,
                    options: ru(52.0)?,
                    rect_at: if size >= 72.0 { Some(56.0) } else { None },
                    off_dx: ru(72.0)? as f64,
                };
                draw_text(&mut p, b, r, size, ty == EXTTEXTOUTW, &t)?;
            }
            POLYTEXTOUTA | POLYTEXTOUTW => {
                // EMRTEXTs of 40 bytes from 40: a reference, characters, string offset, options, rectangle and advances offset
                let n = js::min(ru(36.0)? as f64, ((size - 40.0) / 40.0).floor());
                let mut k = 0.0;
                while k < n {
                    let o = 40.0 + k * 40.0;
                    let t = TextAt {
                        x: ri(o)? as f64,
                        y: ri(o + 4.0)? as f64,
                        chars: ru(o + 8.0)? as f64,
                        off_string: ru(o + 12.0)? as f64,
                        options: ru(o + 16.0)?,
                        rect_at: Some(o + 20.0),
                        off_dx: ru(o + 36.0)? as f64,
                    };
                    draw_text(&mut p, b, r, size, ty == POLYTEXTOUTW, &t)?;
                    k += 1.0;
                }
            }
            SMALLTEXTOUT => p.skip("unreadable text"),
            BITBLT => {
                let dest = Rect { x: ri(24.0)? as f64, y: ri(28.0)? as f64, w: ri(32.0)? as f64, h: ri(36.0)? as f64 };
                let rop = ru(40.0)?;
                let dib = dib_at(r, ru(84.0)? as f64, ru(88.0)? as f64, ru(92.0)? as f64, ru(96.0)? as f64);
                if dib.is_none() && (rop == PATCOPY || rop == BLACKNESS || rop == WHITENESS) {
                    p.fill_rop(dest, rop);
                } else if dib.is_none() && rop == DSTNOP {
                } else {
                    let src = Rect { x: ri(44.0)? as f64, y: ri(48.0)? as f64, w: dest.w, h: dest.h };
                    let usage = ru(80.0)?;
                    p.bitmap(b, dest, src, dib, rop, usage);
                }
            }
            STRETCHBLT => {
                let dest = Rect { x: ri(24.0)? as f64, y: ri(28.0)? as f64, w: ri(32.0)? as f64, h: ri(36.0)? as f64 };
                let src = Rect { x: ri(44.0)? as f64, y: ri(48.0)? as f64, w: ri(52.0)? as f64, h: ri(56.0)? as f64 };
                let dib = dib_at(r, ru(92.0)? as f64, ru(96.0)? as f64, ru(100.0)? as f64, ru(104.0)? as f64);
                let rop = ru(40.0)?;
                let usage = ru(88.0)?;
                p.bitmap(b, dest, src, dib, rop, usage);
            }
            STRETCHDIBITS => {
                let dest = Rect { x: ri(24.0)? as f64, y: ri(28.0)? as f64, w: ri(72.0)? as f64, h: ri(76.0)? as f64 };
                let src = Rect { x: ri(32.0)? as f64, y: ri(36.0)? as f64, w: ri(40.0)? as f64, h: ri(44.0)? as f64 };
                let dib = dib_at(r, ru(48.0)? as f64, ru(52.0)? as f64, ru(56.0)? as f64, ru(60.0)? as f64);
                let rop = ru(68.0)?;
                let usage = ru(64.0)?;
                p.bitmap(b, dest, src, dib, rop, usage);
            }
            SETDIBITSTODEVICE => {
                let dest = Rect { x: ri(24.0)? as f64, y: ri(28.0)? as f64, w: ri(40.0)? as f64, h: ri(44.0)? as f64 };
                let src = Rect { x: ri(32.0)? as f64, y: ri(36.0)? as f64, w: ri(40.0)? as f64, h: ri(44.0)? as f64 };
                let dib = dib_at(r, ru(48.0)? as f64, ru(52.0)? as f64, ru(56.0)? as f64, ru(60.0)? as f64);
                let usage = ru(64.0)?;
                p.bitmap(b, dest, src, dib, SRCCOPY, usage);
            }
            MASKBLT => {
                // the layout follows BITBLT up to 80: the colour bitmap's usage at 80 and its DIB at 84 to 96 (the
                // source rectangle at 44 and 48, the size of the destination); the mask's position at 100 and 104,
                // its usage at 108 and its DIB at 112 to 124
                let dest = Rect { x: ri(24.0)? as f64, y: ri(28.0)? as f64, w: ri(32.0)? as f64, h: ri(36.0)? as f64 };
                let src = Rect { x: ri(44.0)? as f64, y: ri(48.0)? as f64, w: dest.w, h: dest.h };
                let colour = dib_at(r, ru(84.0)? as f64, ru(88.0)? as f64, ru(92.0)? as f64, ru(96.0)? as f64);
                let mask_src = Rect { x: ri(100.0)? as f64, y: ri(104.0)? as f64, w: dest.w, h: dest.h };
                let mask = dib_at(r, ru(112.0)? as f64, ru(116.0)? as f64, ru(120.0)? as f64, ru(124.0)? as f64);
                let usage = ru(80.0)?;
                p.masked_bitmap(b, dest, src, colour, mask_src, mask, usage);
            }
            TRANSPARENTBLT => {
                // the layout follows BITBLT, with the key colour (a COLORREF) where BITBLT keeps its raster operation, at
                // 40 (Wine's EMRTRANSPARENTBLT dwRop, which its player passes to GdiTransparentBlt as the colour); 76 is the
                // source's background colour; the usage at 80, the DIB at 84 to 96, the source's width and height at 100 and 104
                let dest = Rect { x: ri(24.0)? as f64, y: ri(28.0)? as f64, w: ri(32.0)? as f64, h: ri(36.0)? as f64 };
                let src = Rect { x: ri(44.0)? as f64, y: ri(48.0)? as f64, w: ri(100.0)? as f64, h: ri(104.0)? as f64 };
                let dib = dib_at(r, ru(84.0)? as f64, ru(88.0)? as f64, ru(92.0)? as f64, ru(96.0)? as f64);
                let usage = ru(80.0)?;
                let key = ru(40.0)?;
                p.keyed_bitmap(b, dest, src, dib, usage, key);
            }
            PLGBLT => {
                // a DIB mapped onto a parallelogram: its first three points are the top left, top right and bottom left of a box.
                // A box is drawn as a bitmap; a turned parallelogram is redrawn at its angle (placeTurned). The layout
                // follows MS-EMF's PLGBLT (Windows' EMRPLGBLT): the destination at 24, the source rectangle at 48, its transform at
                // 64, the usage at 92, the DIB's offsets and sizes at 96 to 112, the mask's after (not read).
                if size < 140.0 {
                    continue;
                }
                if ri(28.0)? == ri(36.0)? && ri(24.0)? == ri(40.0)? {
                    let left = ri(24.0)? as f64;
                    let top = ri(28.0)? as f64;
                    let dest = Rect { x: left, y: top, w: ri(32.0)? as f64 - left, h: ri(44.0)? as f64 - top };
                    let src = Rect { x: ri(48.0)? as f64, y: ri(52.0)? as f64, w: ri(56.0)? as f64, h: ri(60.0)? as f64 };
                    let dib = dib_at(r, ru(96.0)? as f64, ru(100.0)? as f64, ru(104.0)? as f64, ru(108.0)? as f64);
                    let usage = ru(92.0)?;
                    p.bitmap(b, dest, src, dib, SRCCOPY, usage);
                } else {
                    let a = P { x: ri(24.0)? as f64, y: ri(28.0)? as f64 };
                    let bb = P { x: ri(32.0)? as f64, y: ri(36.0)? as f64 };
                    let c = P { x: ri(40.0)? as f64, y: ri(44.0)? as f64 };
                    let src = Rect { x: ri(48.0)? as f64, y: ri(52.0)? as f64, w: ri(56.0)? as f64, h: ri(60.0)? as f64 };
                    let dib = dib_at(r, ru(96.0)? as f64, ru(100.0)? as f64, ru(104.0)? as f64, ru(108.0)? as f64);
                    let usage = ru(92.0)?;
                    p.turned_bitmap(b, a, bb, c, src, dib, usage);
                }
            }
            ALPHABLEND => p.skip("pictures"),
            FILLRGN | FRAMERGN | INVERTRGN | PAINTRGN => p.skip("regions"),
            GDICOMMENT => {
                // an EMF+ comment: counted here; its records are the EMF+ player's, which a dual file reads only when its GDI
                // records draw nothing (read_emf hands that file over)
                if size >= 16.0 && ru(12.0)? == EMF_PLUS {
                    p.plus += 1.0;
                    // the EMF+ records run from after the identifier to the end of the comment's data
                    if let Some(pl) = plus.as_mut() {
                        let end = js::min(r + size, r + 12.0 + ru(8.0)? as f64);
                        pl.play(&mut p, b, r + 16.0, end)?;
                    }
                }
            }
            _ => {}
        }
    }
    // a picture drawn only in EMF+ records (no GDI fallback) shows nothing here
    if p.plus > 0.0 && p.paths.is_empty() && p.texts.is_empty() && p.pictures.is_empty() {
        let n = p.plus;
        p.skip_n("EMF+ drawing", n);
    }
    Ok(p.into_page(width_mm, height_mm))
}

/// The face name of a LOGFONTW at the absolute position `o` (UTF-16, up to 32 characters, ending at a zero): read.ts's faceOf.
fn face_of(b: &[u8], o: f64, end: f64) -> Result<Vec<u16>, String> {
    let mut out: Vec<u16> = Vec::new();
    let mut k = 0.0;
    while k < 32.0 && o + k * 2.0 + 1.0 < end {
        let lo = js::at(b, o + k * 2.0).unwrap_or(0) as u16;
        let hi = js::at(b, o + k * 2.0 + 1.0).unwrap_or(0) as u16;
        let c = lo | (hi << 8);
        if c == 0 {
            break;
        }
        out.push(c);
        k += 1.0;
    }
    Ok(out)
}

/// Whether a metafile is EMF+ only (plusOnlyFile): its first GDI comment is an EMF+ header that is not dual (emfPlus.ts).
pub fn plus_only_file(bytes: &[u8]) -> bool {
    let b = bytes;
    let mut at: f64 = 0.0;
    while at + 8.0 <= bytes.len() as f64 {
        let ty = u32_at(b, at).unwrap_or(0);
        let size = u32_at(b, at + 4.0).unwrap_or(0) as f64;
        if size < 8.0 || (size as u64) % 4 != 0 || at + size > bytes.len() as f64 {
            return false;
        }
        // EMR_COMMENT is GDI record 70; its data starts with the 'EMF+' identifier
        if ty == GDICOMMENT && size >= 20.0 && u32_at(b, at + 12.0).unwrap_or(0) == EMF_PLUS {
            // the first record of an EMF+ comment is its header, when the file has one
            if js::dataview_u16(b, at + 16.0).unwrap_or(0) != 0x4001 {
                return false;
            }
            return (js::dataview_u16(b, at + 18.0).unwrap_or(0) & 1) == 0;
        }
        if ty == EOF {
            return false;
        }
        at += size;
    }
    false
}
