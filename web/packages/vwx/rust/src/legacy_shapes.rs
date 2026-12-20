//! Vectorworks 2013 bodies of drawn objects (lines, rectangles, polygons, text, symbols, groups and the like) as their
//! 2018+ bodies, step for step from ../../src/legacyShapes.ts. Reads and writes are checked (legacy.rs).

use crate::legacy::{f64_at, put, put_f64, put_u16, sub, sub_from, u16_at, zeros, Conv, Js, R};
use rodeo_format::js;

/// Body offset where 2018+ has the u32 material slot that 2013 lacks (2013's record +0x60, body +0x38).
const MATERIAL_AT: usize = 0x38;

/// A 2013 body with the 2018+ material slot (zero) inserted.
fn with_material(body: &[u8]) -> R<Vec<u8>> {
    let mut out = zeros(body.len() as i64 + 4)?;
    put(&mut out, 0, sub(body, 0, MATERIAL_AT))?;
    put(&mut out, MATERIAL_AT + 4, sub_from(body, MATERIAL_AT))?;
    Ok(out)
}

const POINT_MM: f64 = 0.3528;
const TEXT_BOX_LINE: f64 = 1.17;
const CHAR_WIDTH: f64 = 0.61;
const MAX_LINES: usize = 200;

/// Two f64 point sizes for a text of this size (point = size / 0.3528 mm).
fn point_sizes(size: f64) -> R<Vec<u8>> {
    let mut out = zeros(16)?;
    put_f64(&mut out, 0, size / POINT_MM)?;
    put_f64(&mut out, 8, size / POINT_MM)?;
    Ok(out)
}

/// A 2013 text as 2018+ (textBody): the one-line layout when it reads as one, else rebuilt from the box and characters.
fn text_body(body: &[u8]) -> R<Vec<u8>> {
    let n = u16_at(body, 0xca - 0x28)? as i64;
    let lines = u16_at(body, 0xd4 - 0x28)? as i64;
    let end = body.len() as i64 + 0x28;
    let font = 0xdc + 2 * (lines - 1);
    let b = |o: i64| o - 0x28;
    let rem = end - 10 * n - (0xf2 + 2 * (lines - 1));
    let size = if lines >= 1 && lines <= 50 && font + 16 <= end { f64_at(body, b(font + 6) as usize)? } else { f64::NAN };
    let mut ok = n >= 1 && lines >= 1 && lines <= 50 && rem >= 0 && rem % 10 == 0 && size.is_finite() && size.abs() > 1e-3 && size.abs() < 1e4;
    if ok {
        ok = u16_at(body, b(font) as usize)? < 256 && u16_at(body, b(font + 2) as usize)? < 16;
    }
    if ok {
        let at = b(font) as usize;
        let mid = b(0xee + 2 * (lines - 1)) as usize;
        let mut out = Vec::new();
        out.extend_from_slice(sub(body, 0, 0x38));
        out.extend_from_slice(&[0u8; 4]);
        out.extend_from_slice(sub(body, 0x38, at));
        out.extend_from_slice(&point_sizes(size)?);
        out.extend_from_slice(sub(body, at, mid));
        out.extend_from_slice(&[0u8; 4]);
        out.extend_from_slice(sub_from(body, mid));
        return Ok(out);
    }
    rebuilt_text(body, n as usize)
}

/// rebuiltSize: a rebuilt text's size, from its box: a line is 1.17 sizes tall, and a paragraph takes as many lines as
/// wrapping it at the box's width makes; the first count that fits (the nearest when none does).
fn rebuilt_size(h: f64, w: f64, paragraphs: &[usize]) -> f64 {
    let hard = paragraphs.len();
    if !(h > 0.0) || !h.is_finite() {
        return 1.0;
    }
    if !(w > 0.0) || !w.is_finite() {
        return h / (TEXT_BOX_LINE * hard as f64);
    }
    let mut best_lines = hard;
    let mut best_miss = f64::INFINITY;
    for lines in hard..=MAX_LINES {
        let size = h / (TEXT_BOX_LINE * lines as f64);
        let wrapped: f64 = paragraphs.iter().map(|&len| js::max(1.0, ((CHAR_WIDTH * len as f64 * size) / w).ceil())).sum();
        let miss = (wrapped - lines as f64).abs();
        if miss < best_miss {
            best_miss = miss;
            best_lines = lines;
        }
        if miss == 0.0 {
            break;
        }
    }
    h / (TEXT_BOX_LINE * best_lines as f64)
}

/// wrapParagraph: a paragraph broken at its spaces into lines of at most `max_chars` characters (a longer word stays whole).
fn wrap_paragraph(paragraph: &[u16], max_chars: f64) -> Vec<Js> {
    let mut lines: Vec<Js> = Vec::new();
    let mut line: Option<Js> = None;
    for word in paragraph.split(|&c| c == 0x20) {
        match line.take() {
            None => line = Some(word.to_vec()),
            Some(mut l) => {
                if (l.len() as f64) + 1.0 + (word.len() as f64) <= max_chars {
                    l.push(0x20);
                    l.extend_from_slice(word);
                    line = Some(l);
                } else {
                    lines.push(l);
                    line = Some(word.to_vec());
                }
            }
        }
    }
    lines.push(line.unwrap_or_default());
    lines
}

/// A text rebuilt as a one-line text from the 2013 header, box and characters (rebuiltText).
fn rebuilt_text(body: &[u8], n: usize) -> R<Vec<u8>> {
    let top = f64_at(body, 0x18)?;
    let left = f64_at(body, 0x20)?;
    let bottom = f64_at(body, 0x28)?;
    let right = f64_at(body, 0x30)?;
    let w = (right - left).abs();
    let h = (top - bottom).abs();
    let s = f64_at(body, 0x64)?.abs();
    let c = f64_at(body, 0x6c)?.abs();
    let det = c * c - s * s;
    let turned = det.abs() > 0.2;
    let hh = if turned { (h * c - w * s) / det } else if c >= s { h } else { w };
    let ww = if turned { (w * c - h * s) / det } else if c >= s { w } else { h };
    let chars = read_chars(body, n)?;
    let paragraphs: Vec<Js> = chars.split(|&c| c == 0x0d).map(|p| p.to_vec()).collect();
    let lens: Vec<usize> = paragraphs.iter().map(|p| p.len()).collect();
    let size = rebuilt_size(hh, ww, &lens);
    let max_chars = if ww > 0.0 && ww.is_finite() { js::max(1.0, (ww / (CHAR_WIDTH * size)).floor()) } else { f64::INFINITY };
    let mut text: Js = Vec::new();
    let mut first = true;
    for p in &paragraphs {
        for line in wrap_paragraph(p, max_chars) {
            if !first {
                text.push(0x0d);
            }
            first = false;
            text.extend_from_slice(&line);
        }
    }
    // 2018+ fixed part: the 2013 header, box and frame, with the material slot, then the one-line fields
    let mut head = Vec::new();
    head.extend_from_slice(sub(body, 0, 0x38));
    head.extend_from_slice(&[0u8; 4]);
    head.extend_from_slice(sub(body, 0x38, 0xb4));
    let mut out = zeros((0xe2 + 10 * text.len()) as i64)?;
    put(&mut out, 0, &head)?;
    put_u16(&mut out, 0xa6, (text.len() & 0xffff) as u16)?;
    put_u16(&mut out, 0xb0, 1)?;
    put(&mut out, 0xb8, &point_sizes(size)?)?;
    put_f64(&mut out, 0xce, size)?;
    for (i, &ch) in text.iter().enumerate() {
        put_f64(&mut out, 0xe2 + 8 * i, if ch == 0x0d { 0.0 } else { CHAR_WIDTH * size })?;
        put_u16(&mut out, 0xe2 + 8 * text.len() + 2 * i, ch)?;
    }
    Ok(out)
}

/// A 2013 text's n characters: UTF-16 units at the end of its body (empty when they don't fit).
fn read_chars(body: &[u8], n: usize) -> R<Js> {
    if 2 * n > body.len() {
        return Ok(Vec::new());
    }
    let mut s = Vec::with_capacity(n);
    for i in 0..n {
        s.push(u16_at(body, body.len() - 2 * n + 2 * i)?);
    }
    Ok(s)
}

/// A group, plug-in object or container: 2018+ has 12 bytes more before its 3D box.
const CONTAINER_GAP: usize = 12;

fn with_container_gap(body: &[u8]) -> R<Vec<u8>> {
    let mut out = zeros(body.len() as i64 + CONTAINER_GAP as i64)?;
    put(&mut out, 0, sub(body, 0, MATERIAL_AT))?;
    put(&mut out, MATERIAL_AT + CONTAINER_GAP, sub_from(body, MATERIAL_AT))?;
    Ok(out)
}

/// A symbol definition (16): its attributes and plan box; the rest of its 2018+ record is an empty 3D box.
fn symbol_definition_body(body: &[u8]) -> R<Vec<u8>> {
    let mut out = zeros(356)?;
    put(&mut out, 0, sub(body, 0, 0x38))?;
    for (i, sgn) in [-1.0f64, -1.0, -1.0, 1.0, 1.0, 1.0].iter().enumerate() {
        put_f64(&mut out, 0x4c + 8 * i, sgn * f64::MAX)?;
    }
    Ok(out)
}

/// A dimension (63): its attributes and its drawing's box.
fn dimension_body(body: &[u8]) -> R<Vec<u8>> {
    let mut out = zeros(848 - 0x50)?;
    put(&mut out, 0, sub(body, 0, 0x38))?;
    Ok(out)
}

const VIEW_VIEW_13: usize = 0x18c;
const VIEW_GAP: usize = 128;

/// A viewport (122): 2018+ has 128 bytes more between its shift and its view matrix.
fn viewport_body(body: &[u8]) -> R<Vec<u8>> {
    let at = VIEW_VIEW_13 - 0x28;
    let mut out = zeros(body.len() as i64 + 4 + VIEW_GAP as i64)?;
    put(&mut out, 0, sub(body, 0, MATERIAL_AT))?;
    put(&mut out, MATERIAL_AT + 4, sub(body, MATERIAL_AT, at))?;
    put(&mut out, at + 4 + VIEW_GAP, sub_from(body, at))?;
    Ok(out)
}

/// An arc record's body: 0xd2 bytes in all, less the header.
const ARC_BODY: usize = 0xd2 - 0x50;

/// An oval (type 4) as the arc record of the whole ellipse (ovalBody); a turned oval is left out (None).
fn oval_body(body: &[u8]) -> R<Option<Vec<u8>>> {
    let rect = with_material(body)?;
    if f64_at(&rect, 0x9c - 0x50)?.abs() > 1e-9 {
        return Ok(None);
    }
    let mut out = zeros(ARC_BODY as i64)?;
    put(&mut out, 0, sub(&rect, 0, 0x8c - 0x50))?;
    let top = f64_at(&out, 0x18)?;
    let left = f64_at(&out, 0x20)?;
    let bottom = f64_at(&out, 0x28)?;
    let right = f64_at(&out, 0x30)?;
    let cx = (left + right) / 2.0;
    let cy = (top + bottom) / 2.0;
    let rx = (right - left).abs() / 2.0;
    for (at, x) in [(0x90usize, cx + rx), (0xa0, cx + rx), (0xb0, cx)] {
        put_f64(&mut out, at - 0x50, cy)?;
        put_f64(&mut out, at - 0x50 + 8, x)?;
    }
    put_f64(&mut out, 0xc0 - 0x50, 90.0)?;
    put_f64(&mut out, 0xc8 - 0x50, -360.0)?;
    Ok(Some(out))
}

/// The type a converted 2013 record of type `typ` has in 2018+: an oval becomes an arc (shapeType).
pub fn shape_type(typ: u8) -> u8 {
    if typ == 4 {
        6
    } else {
        typ
    }
}

/// The 2018+ body (from +0x50) for a 2013 record of type `typ` whose body (from +0x28) is `body`.
pub fn shape_body(typ: u8, body: &[u8]) -> R<Conv> {
    Ok(match typ {
        2 | 9 | 17 | 125 => Conv::Bytes(body.to_vec()),
        3 | 5 | 6 | 13 | 15 | 21 | 81 => Conv::Bytes(with_material(body)?),
        10 => Conv::Bytes(text_body(body)?),
        11 | 86 => Conv::Bytes(with_container_gap(body)?),
        16 => Conv::Bytes(symbol_definition_body(body)?),
        63 => Conv::Bytes(dimension_body(body)?),
        122 => Conv::Bytes(viewport_body(body)?),
        14 => Conv::Null,
        4 => match oval_body(body)? {
            Some(o) => Conv::Bytes(o),
            None => Conv::Null,
        },
        24 | 34 | 38 | 42 | 84 | 111 | 112 | 113 | 114 => Conv::Null,
        _ => Conv::Undefined,
    })
}
