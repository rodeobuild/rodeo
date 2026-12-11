//! encode.ts's text writers, step for step: readText, writeTextFrame, encodeText and encodeTextStyle, with the Arial
//! advance table (ARIAL), the wide ranges of charWidth and Arial Bold's and Narrow's advances (BOLD_WIDTH, NARROW_WIDTH).
//! A text is read and written as UTF-16 units (a JavaScript string's own), so a lone surrogate is kept as it is.

use crate::dview::{self, u16 as ru16};
use crate::encode::{clean, f, sf, write_bbox, write_pt, R};
use crate::geometry::{read_text_frame, text_face_at, text_size_at, text_style_at, TEXT_BOLD, TEXT_ITALIC, TEXT_UNDERLINE};
use crate::text_lines::{text_corners, text_top, TextFrame, TextTopIn, TEXT_LINE_HEIGHT};
use crate::types::Pt;
use crate::jsx;
use rodeo_format::js;
use rodeo_format::js::DATAVIEW_OUTSIDE;

/// encode.ts's TEXT_COUNT: the u16 character count at +0xf6.
pub const TEXT_COUNT_OFF: usize = 0xf6;
/// geometry.ts's TEXT_STYLE_BY_CLASS: the text style of the class.
const TEXT_STYLE_BY_CLASS: f64 = -2.0;

/// readText: the record's characters, decoded as TextDecoder("utf-16le", { ignoreBOM: true }) gives them. A count that
/// runs past the record is refused, as encode.ts's readText now refuses it.
pub fn read_text(d: &[u8]) -> R<String> {
    let n = ru16(d, TEXT_COUNT_OFF)? as usize;
    if 2 * n > d.len() {
        return Err(DATAVIEW_OUTSIDE.into());
    }
    Ok(js::decode_utf16_keep_bom(&d[d.len() - 2 * n..], false))
}

/// The offset of the i-th entry of the record's tail of n 10-byte entries (`d.length - 10 * n + 8 * i`): negative, a
/// DataView can't read it.
fn tail_off(len: usize, n: usize, i: usize) -> R<usize> {
    let off = len as i64 - 10 * n as i64 + 8 * i as i64;
    if off < 0 {
        return Err(DATAVIEW_OUTSIDE.into());
    }
    Ok(off as usize)
}

/// ToUint8 (`Uint8Array` assignment) of a number.
fn to_u8(v: f64) -> u8 {
    (js::to_uint32(v) & 0xff) as u8
}

/// ToUint16 (setUint16) of a number.
fn to_u16(v: f64) -> u16 {
    (js::to_uint32(v) & 0xffff) as u16
}

/// writeTextFrame: a text frame's origin, direction, alignment and size, and its bounds.
pub fn write_text_frame(d: &mut [u8], fr: &TextFrame) -> R<()> {
    write_pt(d, 0xa8, fr.o)?;
    sf(d, 0xb8, fr.u.y)?;
    sf(d, 0xc0, fr.u.x)?;
    // a Uint8Array store past the end does nothing
    if let Some(b) = d.get_mut(0xe8) {
        *b = to_u8(fr.v_align);
    }
    if let Some(b) = d.get_mut(0xe9) {
        *b = to_u8(fr.h_align);
    }
    let at = text_size_at(d)?;
    sf(d, at, fr.size)?;
    if let Some(b) = crate::bounds::bbox_of_points(&text_corners(fr)) {
        write_bbox(d, b, 0x68)?;
    }
    Ok(())
}

/// textTop of a frame (encode.ts passes the frame to geometry's textTop).
fn top_of(fr: &TextFrame) -> f64 {
    text_top(TextTopIn { v_align: fr.v_align, size: fr.size, lines: fr.lines, h: fr.h })
}

/// The Arial advance of an ASCII character, as a fraction of the text size (encode.ts's ARIAL table).
fn arial(c: char) -> Option<f64> {
    Some(match c {
        'a' | 'b' | 'd' | 'e' | 'g' | 'h' | 'n' | 'o' | 'p' | 'q' | 'u' => 0.56,
        'c' | 'k' | 's' | 'v' | 'x' | 'y' | 'z' | 'J' => 0.5,
        'f' | 'j' | 't' => 0.28,
        'i' | 'l' => 0.22,
        'r' => 0.33,
        'm' => 0.83,
        'w' => 0.72,
        'A' | 'B' | 'E' | 'K' | 'P' | 'S' | 'V' | 'X' | 'Y' => 0.67,
        'C' | 'D' | 'H' | 'N' | 'R' | 'U' => 0.72,
        'G' | 'O' | 'Q' => 0.78,
        'F' | 'T' | 'Z' => 0.61,
        'L' => 0.56,
        'I' => 0.28,
        'M' => 0.83,
        'W' => 0.94,
        '0'..='9' => 0.56,
        ' ' | '.' | ',' | ':' | ';' | '!' | '/' => 0.28,
        '|' | '\'' | '`' => 0.26,
        '(' | ')' | '[' | ']' | '-' => 0.33,
        '@' => 1.02,
        _ => return None,
    })
}

/// charWidth of one character given as its UTF-16 units (one unit, or a surrogate pair): a full em for the East Asian
/// wide ranges, half for the halfwidth forms, else the Arial advance (0.56 when the table has none).
pub fn char_width(units: &[u16]) -> f64 {
    if units.len() == 1 && units[0] == 0x0d {
        return 0.0;
    }
    let u = units[0] as u32;
    if (0xff61..=0xffdc).contains(&u) {
        return 0.5;
    }
    let wide = (0x1100..=0x115f).contains(&u)
        || (0x2e80..=0x303e).contains(&u)
        || (0x3041..=0x33ff).contains(&u)
        || (0x3400..=0x4dbf).contains(&u)
        || (0x4e00..=0x9fff).contains(&u)
        || (0xa000..=0xa4cf).contains(&u)
        || (0xac00..=0xd7a3).contains(&u)
        || (0xf900..=0xfaff).contains(&u)
        || (0xfe30..=0xfe4f).contains(&u)
        || (0xff00..=0xff60).contains(&u)
        || (0xffe0..=0xffe6).contains(&u);
    if wide {
        return 1.0;
    }
    // ARIAL[ch] ?? 0.56: only a one-unit ASCII character is in the table
    if units.len() == 1 && units[0] < 0x80 {
        if let Some(w) = arial(units[0] as u8 as char) {
            return w;
        }
    }
    0.56
}

/// charWidth of a code point (a JavaScript string's `[...s]` element).
fn char_width_of(c: char) -> f64 {
    let mut buf = [0u16; 2];
    char_width(c.encode_utf16(&mut buf))
}

/// encodeText: rebuilds a text record with new characters (and optionally a new origin and size). `text` is UTF-16 units.
pub fn encode_text(d: &[u8], text: &[u16], at: Option<Pt>, size: Option<f64>) -> R<Vec<u8>> {
    // text.replace(/\r\n|\n/g, "\r")
    let mut t: Vec<u16> = Vec::with_capacity(text.len());
    let mut i = 0;
    while i < text.len() {
        let u = text[i];
        if u == 0x0d && i + 1 < text.len() && text[i + 1] == 0x0a {
            t.push(0x0d);
            i += 2;
        } else {
            t.push(if u == 0x0a { 0x0d } else { u });
            i += 1;
        }
    }
    if t.is_empty() {
        return Err("text cannot be empty".into());
    }
    if t.len() > 0xffff {
        return Err("text is too long".into());
    }
    let n_old = ru16(d, TEXT_COUNT_OFF)? as usize;
    if 10 * n_old > d.len() {
        return Err(DATAVIEW_OUTSIDE.into());
    }
    let old_text = read_text(d)?;
    let frame = read_text_frame(d, &old_text)?;
    let mut old_advance = 0.0;
    for i in 0..n_old {
        old_advance += f(d, tail_off(d.len(), n_old, i)?)?;
    }

    let old_size = frame.size;
    let fs = match size {
        Some(s) if s > 0.0 => s,
        _ => {
            if old_size > 0.0 {
                old_size
            } else {
                1.0
            }
        }
    };

    // calibrate the width table against the template's own advances (its font)
    let mut k = 1.0;
    let mut est_sum = 0.0;
    for c in old_text.chars() {
        est_sum += char_width_of(c);
    }
    let est = est_sum * old_size;
    if old_advance > 0.0 && est > 0.0 {
        k = jsx::min(2.0, jsx::max(0.5, old_advance / est));
    }

    let mut adv = vec![0u8; 8 * t.len()];
    let mut widths: Vec<f64> = vec![0.0];
    for i in 0..t.len() {
        let w = k * fs * char_width(&t[i..i + 1]);
        dview::set_f64(&mut adv, 8 * i, w)?;
        if t[i] == 0x0d {
            widths.push(0.0);
        } else {
            let last = widths.len() - 1;
            widths[last] += w;
        }
    }
    let mut head = d[..d.len() - 10 * n_old].to_vec();
    let laid = TextFrame {
        o: at.unwrap_or(frame.o),
        size: fs,
        lines: widths.len() as f64,
        w: js::max_of(&widths),
        h: widths.len() as f64 * TEXT_LINE_HEIGHT * fs,
        ..frame
    };
    write_text_frame(&mut head, &laid)?;

    dview::set_u16(&mut head, TEXT_COUNT_OFF, t.len() as u16)?;
    // +0x100 is the number of laid-out lines, which the size's place follows: it stays as it is
    if n_old > 1 {
        for off in [0xea, 0x102, 0x104] {
            if ru16(&head, off)? as usize == n_old {
                dview::set_u16(&mut head, off, t.len() as u16)?;
            }
        }
    }
    let mut out = Vec::with_capacity(head.len() + adv.len() + 2 * t.len());
    out.extend_from_slice(&head);
    out.extend_from_slice(&adv);
    for u in &t {
        out.extend_from_slice(&u.to_le_bytes());
    }
    let len = out.len() as u64;
    dview::set_u64(&mut out, 0, len)?;
    Ok(out)
}

/// A text's face as encodeTextStyle sets it.
#[derive(Clone, Copy, Debug)]
pub struct TextFace {
    pub index: f64,
    pub narrow: bool,
    pub was_narrow: bool,
}

/// A text style's changes (encode.ts's TextStyle); an absent field is None.
#[derive(Clone, Copy, Debug, Default)]
pub struct TextStyle {
    pub size: Option<f64>,
    pub h_align: Option<f64>,
    pub v_align: Option<f64>,
    pub angle: Option<f64>,
    pub text_style: Option<f64>,
    pub bold: Option<bool>,
    pub italic: Option<bool>,
    pub underline: Option<bool>,
}

/// Arial Bold's advance over Arial's for a character (BOLD_WIDTH), if the table has it.
fn bold_width(c: u16) -> Option<f64> {
    Some(match c as u8 as char {
        _ if c >= 0x80 => return None,
        'b' | 'd' | 'g' | 'h' | 'n' | 'o' | 'p' | 'q' | 'u' => 611.0 / 556.0,
        'c' | 'k' | 'v' | 'x' | 'y' | 's' => 556.0 / 500.0,
        'f' | 't' => 333.0 / 278.0,
        'i' | 'j' | 'l' => 278.0 / 222.0,
        'r' => 389.0 / 333.0,
        'm' => 889.0 / 833.0,
        'w' => 778.0 / 722.0,
        'A' | 'B' | 'K' => 722.0 / 667.0,
        'L' => 611.0 / 556.0,
        _ => return None,
    })
}

/// faceWidth: a character's advance in a face, as a share of its advance in Arial. `ch` is one UTF-16 unit.
fn face_width(ch: u16, narrow: bool, bold: bool) -> f64 {
    // digits, spaces and most punctuation keep their width in bold; other letters widen a little
    let base = if narrow { 0.82 } else { 1.0 };
    if !bold {
        return base * 1.0;
    }
    let bw = match bold_width(ch) {
        Some(w) => w,
        None => {
            // /[\s\d.,:;'"\-]/ on the unit (a surrogate matches none)
            let plain = char::from_u32(ch as u32)
                .is_some_and(|c| c.is_ascii_digit() || matches!(c, '.' | ',' | ':' | ';' | '\'' | '"' | '-') || js::is_space(c));
            if plain {
                1.0
            } else {
                1.04
            }
        }
    };
    base * bw
}

/// encodeTextStyle: changes a text's size, justification, angle, font or style. The origin stays put for a new size,
/// angle or face; a new justification moves the origin instead. A new font or bold changes the advances.
pub fn encode_text_style(src: &[u8], style: &TextStyle, face: Option<&TextFace>) -> R<Vec<u8>> {
    let mut d = src.to_vec();
    let n = ru16(&d, TEXT_COUNT_OFF)? as usize;
    let text = read_text(&d)?;
    let text_units: Vec<u16> = text.encode_utf16().collect();
    let mut fr = read_text_frame(&d, &text)?;
    let at = text_face_at(&d)?;
    let bits = ru16(&d, at + 2)?;
    if let Some(size) = style.size {
        if !(size > 0.0 && size.is_finite()) {
            return Err("text size must be a positive number".into());
        }
        let k = if fr.size > 0.0 { size / fr.size } else { 1.0 };
        for i in 0..n {
            let off = tail_off(d.len(), n, i)?;
            let v = f(&d, off)? * k;
            sf(&mut d, off, v)?;
        }
        // the point sizes before the face follow (their ratio to the size is the layer scale)
        for off in [at - 16, at - 8] {
            let v = f(&d, off)? * k;
            sf(&mut d, off, v)?;
        }
        fr = TextFrame { size, w: fr.w * k, h: fr.lines * TEXT_LINE_HEIGHT * size, ..fr };
    }
    let bold = style.bold.unwrap_or(bits & TEXT_BOLD != 0);
    let flag = |on: Option<bool>, bit: u16, now: u16| -> u16 {
        match on {
            None => now,
            Some(true) => now | bit,
            Some(false) => now & !bit,
        }
    };
    let next = flag(style.underline, TEXT_UNDERLINE, flag(style.italic, TEXT_ITALIC, flag(style.bold, TEXT_BOLD, bits)));
    if next != bits {
        dview::set_u16(&mut d, at + 2, next)?;
    }
    if let Some(face) = face {
        dview::set_u16(&mut d, at, to_u16(face.index))?;
    }
    if let Some(ts) = style.text_style {
        if !(ts.is_finite() && ts.trunc() == ts && (ts >= 0.0 || ts == TEXT_STYLE_BY_CLASS)) {
            return Err("unknown text style".into());
        }
        let off = text_style_at(&d)?;
        dview::set_i32(&mut d, off, js::to_int32(ts))?;
    }
    let narrow_from = face.is_some_and(|x| x.was_narrow);
    let narrow_to = face.map_or(narrow_from, |x| x.narrow);
    let bold_from = bits & TEXT_BOLD != 0;
    if narrow_from != narrow_to || bold_from != bold {
        // the advances of the face it gets, from those of the face it had
        let mut before = 0.0;
        let mut after = 0.0;
        for i in 0..n {
            let off = tail_off(d.len(), n, i)?;
            let a = f(&d, off)?;
            let ch = text_units[i];
            let k = face_width(ch, narrow_to, bold) / face_width(ch, narrow_from, bold_from);
            sf(&mut d, off, a * k)?;
            before += a;
            after += a * k;
        }
        if before > 0.0 {
            fr = TextFrame { w: (fr.w * after) / before, ..fr };
        }
    }
    if style.h_align.is_some() || style.v_align.is_some() {
        let h = style.h_align.unwrap_or(fr.h_align);
        let v = style.v_align.unwrap_or(fr.v_align);
        if ![1.0, 2.0, 3.0].contains(&h) || ![1.0, 2.0, 3.0, 4.0, 5.0].contains(&v) {
            return Err("unknown text alignment".into());
        }
        let fx = |a: f64| {
            if a == 2.0 {
                0.5
            } else if a == 3.0 {
                1.0
            } else {
                0.0
            }
        };
        let next_fr = TextFrame { h_align: h, v_align: v, ..fr };
        let ds = (fx(h) - fx(fr.h_align)) * fr.w;
        let dt = top_of(&fr) - top_of(&next_fr);
        let up = Pt { x: -fr.u.y, y: fr.u.x };
        let o = Pt { x: fr.o.x + ds * fr.u.x + dt * up.x, y: fr.o.y + ds * fr.u.y + dt * up.y };
        fr = TextFrame { o, ..next_fr };
    }
    if let Some(angle) = style.angle {
        if !angle.is_finite() {
            return Err("angle must be a number".into());
        }
        let rad = (angle * std::f64::consts::PI) / 180.0;
        fr = TextFrame { u: Pt { x: clean(js::cos(rad)), y: clean(js::sin(rad)) }, ..fr };
    }
    write_text_frame(&mut d, &fr)?;
    Ok(d)
}
