//! drawingPictures.ts (../../src/drawingPictures.ts) step for step: the drawings placed on the layouts that only the picture
//! Archicad keeps of them shows (schedules, indexes, 3D views, drawings from files), each with its picture's marks. The
//! TypeScript's header comment has the picture's layout. The drafting stage (building_drafting.rs, draw_placed_pictures) reads
//! them straight from the file's objects.

use crate::drafting::{justify_of, polygon_at, View};
use crate::geometry::{BACK_NONE, BACK_OWN, BACK_WINDOW};
use crate::objects::{self, byte, hex_of, i32, u16, u32, utf16_at, Guid, Object, Objects, OBJECT_DATA};
use crate::placed_drawings::{read_placed_drawings, PlacedDrawing, DRAWING_PICTURE_CLASSES};
use crate::schedules::table_of;
use rodeo_format::{js, Obj, Value};
use std::collections::HashMap;

/// A pen of a picture: its colour and its weight, mm.
#[derive(Clone, Copy)]
pub(crate) struct Pen {
    pub color: [u8; 3],
    pub weight: f64,
}

/// How a line is drawn: its pen, and its line type's name when it isn't solid.
#[derive(Clone)]
pub(crate) struct Stroke {
    pub pen: Pen,
    pub line: Option<Value>,
}

/// PictureMark: what a picture draws, in metres of the view, y up.
pub(crate) enum Mark {
    /// `shape` as the drafting has a fill's (Polygon)
    Fill { shape: Value, color: [u8; 3], opacity: u8 },
    Path { points: Vec<f64>, stroke: Stroke },
    /// centre x, y, radius, axis ratio, axis angle, begin and end angle
    Arc { arc: [f64; 7], reflected: bool, stroke: Stroke },
    Curve { shape: Value, stroke: Stroke },
    /// `bytes`: where its file is in the picture unpacked (DrawnPicture::data)
    Image { corners: [f64; 4], bytes: (usize, usize), mime: String, width: f64, height: f64 },
    Pdf { corners: [f64; 4], bytes: (usize, usize) },
    Text(Text),
}

pub(crate) struct Text {
    pub text: Vec<u16>,
    pub lines: Vec<Vec<u16>>,
    pub justify: &'static str,
    pub corner: [f64; 2],
    pub along: [f64; 2],
    pub up: [f64; 2],
    pub size: f64,
    pub color: [u8; 3],
}

pub(crate) struct DrawnPicture {
    /// the GUID (hex) of the object that holds its picture, the first of them
    pub guid: String,
    pub name: Vec<u16>,
    /// its view's four letters, "" for a file
    pub kind: String,
    pub marks: Vec<Mark>,
    /// the picture unpacked, which its files are in; empty where it has none
    pub data: Vec<u8>,
    /// its table as the model has it (ScheduleTable), None when its marks make none
    pub table: Option<Value>,
}

#[derive(Default)]
pub(crate) struct DrawnPictures {
    pub drawings: Vec<DrawnPicture>,
    /// the drawing each placed drawing's picture shows, by the picture's GUID
    pub shown_by: HashMap<String, String>,
}

const FILL_KIND: Guid = objects::g("0f4a4e6b52bc234ab0a211ab07918e26");
const LINE_KIND: Guid = objects::g("6ee7b99d473f6a4182d9f63a9de807e7");
const PEN_TABLE_KIND: Guid = objects::g("1abab22742def348ae17b16c0dccab32");
const ELEMENT_START: [u8; 8] = [0x98, 0x1c, 0xaa, 0xd1, 0xd7, 0x8c, 0x60, 0x59];

const NO_PEN: Pen = Pen { color: [0; 3], weight: 0.0 };

const FONT_SIZE: f64 = 1.371;
const LEAST_TEXT: f64 = 0.2;

/// A picture that doesn't read: its drawing is left out.
struct Unread;
type R<T> = Result<T, Unread>;

fn need(ok: bool) -> R<()> {
    if ok {
        Ok(())
    } else {
        Err(Unread)
    }
}

impl From<crate::drafting::Fail> for Unread {
    fn from(_: crate::drafting::Fail) -> Unread {
        Unread
    }
}

fn holds(d: &[u8], p: i64, bytes: &[u8]) -> bool {
    p >= 0 && d.get(p as usize..p as usize + bytes.len()) == Some(bytes)
}

/// find: where `bytes` next are in d[from, to).
fn find(d: &[u8], bytes: &[u8], from: i64, to: i64) -> Option<i64> {
    let end = to.min(d.len() as i64);
    if from < 0 || from + bytes.len() as i64 > end {
        return None;
    }
    let part = &d[from as usize..end as usize];
    part.windows(bytes.len()).position(|w| w[0] == bytes[0] && w == bytes).map(|i| from + i as i64)
}

/// packedPicture: the packed picture a stored picture's object holds.
fn packed_picture(d: &[u8]) -> Option<&[u8]> {
    let len = d.len() as i64;
    let mut p = OBJECT_DATA;
    if p + 34 > len || byte(d, p) != 3 || byte(d, p + 3) != 4 || byte(d, p + 4) != 3 {
        return None;
    }
    p += 26;
    if u32(d, p) != 0x0001_0001 {
        return None;
    }
    let clips = u32(d, p + 4);
    p += 8;
    for _ in 0..clips {
        if p + 6 > len || byte(d, p) != 2 || byte(d, p + 1) != 1 {
            return None;
        }
        p += 6 + u32(d, p + 2) as i64;
    }
    if p + 13 > len || byte(d, p + 8) != 1 {
        return None;
    }
    let length = u32(d, p + 9) as i64;
    if p + 13 + length > len {
        return None;
    }
    Some(&d[(p + 13) as usize..(p + 13 + length) as usize])
}

// ---- the attributes -----------------------------------------------------------------------------

struct AttributeSet {
    /// each fill's share of its pen's colour over its background, -1 for a gradient
    fills: HashMap<u32, f64>,
    /// the line types that aren't solid, by name
    lines: HashMap<u32, Value>,
    pens: HashMap<u32, Pen>,
}

/// attributesOf: the attributes of one kind in d[from, to), each one's index, name and where its own data starts.
fn attributes_of(d: &[u8], kind: &Guid, from: i64, to: i64) -> R<Vec<(u32, Vec<u16>, i64)>> {
    let mut out = Vec::new();
    let mut next = find(d, kind, from, to);
    while let Some(p) = next {
        let name = utf16_at(d, p + if byte(d, p + 18) == 4 { 20 } else { 24 }).ok_or(Unread)?;
        need(name.end + 6 <= to)?;
        out.push((u32(d, name.end + 2), name.text, name.end + 6));
        next = find(d, kind, p + 16, to);
    }
    Ok(out)
}

const PEN_TABLE_HEAD: i64 = 4096;

/// pensAt: where a pen table's pens start from `from`, after its GUID.
fn pens_at(d: &[u8], from: i64) -> R<i64> {
    let len = d.len() as i64;
    let mut p = from;
    while p < from + PEN_TABLE_HEAD && p + 20 <= len {
        if byte(d, p) == 1 && u16(d, p) == 1 && u16(d, p + 6) == 4 {
            let pens = u32(d, p + 2);
            if pens > 0 && pens < 1 << 16 && u16(d, p + 12) == 1 && utf16_at(d, p + 12).is_some() {
                return Ok(p);
            }
        }
        p += 1;
    }
    Err(Unread)
}

fn read_set(w: &View, from: i64) -> R<(AttributeSet, i64)> {
    let d = w.d;
    let len = d.len() as i64;
    let table = find(d, &PEN_TABLE_KIND, from, len).ok_or(Unread)?;
    let mut fills = HashMap::new();
    for (index, _, at) in attributes_of(d, &FILL_KIND, from, table)? {
        need(at + 109 <= len)?;
        fills.insert(
            index,
            match u16(d, at + 93) {
                2 => w.f(at + 101)?,
                4 | 5 => -1.0,
                _ => 0.0,
            },
        );
    }
    let mut lines = HashMap::new();
    for (index, name, at) in attributes_of(d, &LINE_KIND, from, table)? {
        if u16(d, at + 53) != 1 {
            lines.insert(index, js::string_from_utf16(&name));
        }
    }
    let mut p = pens_at(d, table + 16)?;
    let mut pens = HashMap::new();
    let count = u32(d, p + 2);
    p += 6;
    for _ in 0..count {
        need(u16(d, p) == 4)?;
        let e = utf16_at(d, p + 6).ok_or(Unread)?.end;
        need(e + 34 <= len)?;
        let text = utf16_at(d, e + 34).ok_or(Unread)?;
        let color = [25, 27, 29].map(|i| byte(d, e + i) as u8);
        pens.insert(u32(d, e), Pen { color, weight: w.f(e + 16)? });
        p = text.end;
    }
    Ok((AttributeSet { fills, lines, pens }, p))
}

// ---- the records --------------------------------------------------------------------------------

/// fillLook: what a fill shows, its colour and opacity, None for nothing.
fn fill_look(set: &AttributeSet, d: &[u8], q: i64) -> Option<([u8; 3], u8)> {
    let color_of = |pen: u32| set.pens.get(&pen).map(|p| p.color);
    let behind = match u16(d, q + 10) as u16 {
        BACK_NONE => None,
        BACK_WINDOW => Some([255; 3]),
        BACK_OWN => Some([17, 19, 21].map(|i| byte(d, q + i) as u8)),
        pen => color_of(pen as u32),
    };
    let ink = color_of(u16(d, q + 12));
    let kept = set.fills.get(&u32(d, q + 30)).copied().unwrap_or(1.0);
    let share = match (ink, behind) {
        (None, _) => 0.0,
        (_, Some(_)) if kept < 0.0 => 0.0,
        (_, None) if kept < 0.0 => 1.0,
        _ => kept,
    };
    match (ink, behind) {
        (Some(ink), _) if share >= 1.0 => Some((ink, 100)),
        (ink, None) => {
            let opacity = js::round(100.0 * share);
            ink.filter(|_| opacity > 0.0).map(|ink| (ink, opacity as u8))
        }
        (Some(ink), Some(behind)) if share > 0.0 => {
            let mix = |i: usize| js::round(ink[i] as f64 * share + behind[i] as f64 * (1.0 - share)) as u8;
            Some(([mix(0), mix(1), mix(2)], 100))
        }
        (_, Some(behind)) => Some((behind, 100)),
    }
}

fn is_space(c: &u16) -> bool {
    char::from_u32(*c as u32).is_some_and(js::is_space)
}

/// wholeRatio: a ratio that is a whole number but for the file's rounding, as that number.
fn whole_ratio(v: f64) -> f64 {
    let whole = js::round(v);
    if (v - whole).abs() < 1e-3 * v {
        whole
    } else {
        v
    }
}

/// readText: a text's record from `p` (after its type and version): the text, None for one that shows nothing, and its end.
fn read_text(w: &View, p: i64, version: u32, set: &AttributeSet, scale: f64) -> R<(Option<Text>, i64)> {
    let d = w.d;
    let len = d.len() as i64;
    let words = utf16_at(d, p + 131).ok_or(Unread)?;
    let mut q = words.end;
    let paragraphs = u32(d, q);
    q += 4;
    let first = q + 6;
    for _ in 0..paragraphs {
        need(q + 6 <= len && byte(d, q) == 1 && byte(d, q + 1) == 1)?;
        q += 6 + u32(d, q + 2) as i64;
    }
    need(q + 92 <= len)?;
    let more = if u16(d, q + 27) == 3 { 0 } else { 8 };
    need(u16(d, q + 27 + more) == 3)?;
    let end = q + 84 + more + if version == 6 { 23 } else { 0 };
    need(end <= len)?;
    let text = words.text;
    if paragraphs == 0 || text.iter().all(is_space) {
        return Ok((None, end));
    }
    // the first paragraph's lines, and its first run's size and pen
    let count = u32(d, first + 44) as i64;
    let mut r = first + 48 + 4 * count;
    need(count < 1 << 16 && r + 35 <= q && u32(d, r) > 0)?;
    let breaks: Vec<i64> = (0..count).map(|i| u32(d, first + 48 + 4 * i) as i64 + 1).collect();
    r += 34;
    if byte(d, r) == 1 {
        r += 1;
        for _ in 0..3 {
            let font = utf16_at(d, r).ok_or(Unread)?;
            need(font.end <= q)?;
            r = font.end;
        }
        r += 10 + 4 * u32(d, r + 6) as i64;
    } else {
        r += 1;
    }
    need(r + 12 <= q)?;
    let at = |i: i64| -> R<[f64; 2]> { Ok([w.c(p + 16 * i)?, w.c(p + 16 * i + 8)?]) };
    let corner = at(1)?;
    let right = at(2)?;
    let top = at(4)?;
    let along = [right[0] - corner[0], right[1] - corner[1]];
    // its size and its box's width are in the same measure: millimetres of paper, or metres in a schedule's cell
    let own = w.f(q + 13 + more)?;
    let size = w.f(r)? * if own > 0.0 { whole_ratio((js::hypot(&[along[0], along[1]]) * 1000.0) / own) } else { 1.0 };
    need(size.is_finite())?;
    if !(size * scale >= LEAST_TEXT) {
        return Ok((None, end));
    }
    let mut lines = Vec::new();
    let mut from = 0usize;
    if paragraphs == 1 && breaks.len() > 1 {
        for &to in &breaks[..breaks.len() - 1] {
            if to <= from as i64 || to >= text.len() as i64 {
                continue;
            }
            let line = &text[from..to as usize];
            lines.push(line[..line.iter().rposition(|c| !is_space(c)).map_or(0, |i| i + 1)].to_vec());
            from = to as usize;
        }
    }
    lines.push(text[from..].to_vec());
    let color = set.pens.get(&u32(d, r + 8)).unwrap_or(&NO_PEN).color;
    Ok((Some(Text { lines, text, justify: justify_of(i32(d, first + 8)), corner, along, up: [top[0] - corner[0], top[1] - corner[1]], size: size * FONT_SIZE, color }), end))
}

/// The pen and line type at the 12 bytes from `q`, where a record ends.
fn stroke_at(set: &AttributeSet, d: &[u8], q: i64) -> R<Stroke> {
    need(q + 12 <= d.len() as i64)?;
    Ok(Stroke { pen: set.pens.get(&u16(d, q)).copied().unwrap_or(NO_PEN), line: set.lines.get(&u32(d, q + 6)).cloned() })
}

fn numbers<const N: usize>(w: &View, p: i64) -> R<[f64; N]> {
    let mut out = [0.0; N];
    for (k, v) in out.iter_mut().enumerate() {
        *v = w.c(p + 8 * k as i64)?;
    }
    Ok(out)
}

/// DrawingPicture: a picture's marks, for each the number of its record (from 1), 0 for one of an element's picture in a cell,
/// and the boxes of the elements shown.
pub(crate) struct Picture {
    pub marks: Vec<Mark>,
    pub record: Vec<u32>,
    pub boxes: Vec<[f64; 4]>,
}

/// elementBoxes: the boxes of the elements a picture shows, listed at `p`, after its records.
fn element_boxes(w: &View, p: i64) -> Vec<[f64; 4]> {
    let d = w.d;
    let len = d.len() as i64;
    let mut out = Vec::new();
    let mut q = p + 4;
    for _ in 0..if p + 4 <= len { u32(d, p) } else { 0 } {
        if q + 32 > len || !holds(d, q, &ELEMENT_START) {
            break;
        }
        let boxes = u32(d, q + 28);
        q += 32;
        for _ in 0..boxes {
            if q + 34 > len {
                break;
            }
            let four = [2, 10, 18, 26].map(|k| w.f(q + k).unwrap_or(f64::NAN));
            if four.iter().all(|v| v.is_finite()) {
                out.push(four);
            }
            q += 34;
        }
    }
    out
}

/// readPicture: a picture, unpacked.
fn read_picture(d: &[u8]) -> R<Picture> {
    let len = d.len() as i64;
    need(len > 18 && matches!(d[0], 5 | 6) && matches!(d[1], 0 | 2))?;
    let head = if d[1] == 2 { 10i64 } else { 6 };
    let w = View { d };
    let mut sets: Vec<AttributeSet> = Vec::new();
    let mut p = head + 4;
    for _ in 0..u32(d, head) {
        let (set, end) = read_set(&w, p)?;
        sets.push(set);
        p = end;
    }
    need(!sets.is_empty())?;
    let mut marks: Vec<Mark> = Vec::new();
    let mut record: Vec<u32> = Vec::new();
    // the set of each group the records are in, outermost first
    let mut groups: Vec<usize> = Vec::new();
    let mut scale = 1.0;
    let records = u32(d, p);
    p += 4;
    for at in 1..=records {
        need(p + 19 <= len)?;
        let kind = byte(d, p);
        let version = u16(d, p + 1);
        p += 3;
        let set = &sets[groups.last().copied().unwrap_or(0)];
        let own = if groups.len() < 2 { at } else { 0 };
        let mut put = |mark: Mark| {
            marks.push(mark);
            record.push(own);
        };
        match (kind, version) {
            (0x0e, 5) => {
                let mut q = p + 23;
                for _ in 0..u32(d, p + 19) {
                    need(q + 6 <= len && byte(d, q) == 2 && byte(d, q + 1) == 1)?;
                    q += 6 + u32(d, q + 2) as i64;
                }
                need(q + 71 <= len)?;
                if groups.is_empty() {
                    scale = w.f(q + 32)?;
                }
                let set = u16(d, q + 61) as usize;
                groups.push(if set < sets.len() { set } else { 0 });
                p = utf16_at(d, q + 63).ok_or(Unread)?.end + 2;
            }
            (0x0f, 2) => {
                groups.pop();
                p += 16;
            }
            (0x0c, 5 | 6) => {
                let (text, end) = read_text(&w, p, version, set, scale)?;
                if let Some(text) = text {
                    put(Mark::Text(text));
                }
                p = end;
            }
            (0x04, 0x0108) => {
                let end = p + 4 + u32(d, p) as i64;
                let body = p + 4;
                let q = body + 28 + u32(d, body + 8) as i64;
                need(end <= len && q + 34 <= end)?;
                let (shape, _) = polygon_at(&w, body + 47)?;
                if let Some((color, opacity)) = fill_look(set, d, q) {
                    put(Mark::Fill { shape: shape.value(), color, opacity });
                }
                p = end;
            }
            (0x12, 1) => {
                let n = u32(d, p + 2) as i64;
                let first = p + 6;
                let ends = first + 16 * n;
                need(ends + 6 <= len)?;
                let m = u32(d, ends + 2) as i64;
                need(ends + 24 + 4 * m <= len)?;
                let stroke = stroke_at(set, d, ends + 24 + 4 * m)?;
                p = ends + 36 + 4 * m;
                let mut from = 0i64;
                for k in 0..=m {
                    let to = if k < m { u32(d, ends + 6 + 4 * k) as i64 + 1 } else { n };
                    need(to <= n)?;
                    if to - from >= 2 {
                        let points = (0..2 * (to - from)).map(|j| w.c(first + 16 * from + 8 * j)).collect::<Result<Vec<f64>, _>>()?;
                        put(Mark::Path { points, stroke: stroke.clone() });
                    }
                    from = from.max(to);
                }
            }
            (0x07, 1) => {
                need(p + 62 <= len)?;
                let points = numbers::<4>(&w, p)?.to_vec();
                put(Mark::Path { points, stroke: stroke_at(set, d, p + 50)? });
                p += 62;
            }
            (0x01, 2) => {
                need(p + 71 <= len)?;
                let [x, y, r, begin, end] = numbers::<5>(&w, p)?;
                put(Mark::Arc { arc: [x, y, r, 1.0, 0.0, begin, end], reflected: byte(d, p + 40) == 1, stroke: stroke_at(set, d, p + 59)? });
                p += 71;
            }
            (0x02, 2) => {
                need(p + 55 <= len)?;
                let [x, y, r] = numbers::<3>(&w, p)?;
                put(Mark::Arc { arc: [x, y, r, 1.0, 0.0, 0.0, 0.0], reflected: false, stroke: stroke_at(set, d, p + 43)? });
                p += 55;
            }
            (0x03, 3) => {
                need(p + 87 <= len)?;
                let mut arc = numbers::<7>(&w, p)?;
                arc[3] = 1.0 / arc[3];
                put(Mark::Arc { arc, reflected: byte(d, p + 56) == 1, stroke: stroke_at(set, d, p + 75)? });
                p += 87;
            }
            (0x0b, 3) => {
                need(p + 60 <= len)?;
                let (shape, end) = polygon_at(&w, p + 42)?;
                put(Mark::Curve { shape: shape.value(), stroke: stroke_at(set, d, end + 30)? });
                p = end + 42;
            }
            (0x06, 0x0203) | (0x09, 0x0102) => {
                let end = p + 4 + u32(d, p) as i64;
                let body = p + 4;
                need(end <= len && body + 53 <= end)?;
                let after = body + 53 + u32(d, body + 49) as i64;
                need(after <= end)?;
                let bytes = (body as usize + 53, after as usize);
                if kind == 0x09 {
                    put(Mark::Pdf { corners: numbers::<4>(&w, body + 9)?, bytes });
                } else if d[body as usize..body as usize + 25].iter().all(|&b| b == 0) {
                    // one placed in the picture anywhere but at its start isn't known yet
                    let size = after + 3 + byte(d, after + 2) as i64 + 10;
                    need(size + 4 <= end && u16(d, after) == 1)?;
                    let mime = d[after as usize + 3..size as usize - 10].iter().map(|&b| b as char).collect();
                    put(Mark::Image { corners: [0.0, 0.0, w.c(body + 25)?, w.c(body + 33)?], bytes, mime, width: u16(d, size) as f64, height: u16(d, size + 2) as f64 });
                }
                p = end;
            }
            _ if version >> 8 > 0 => p += 4 + u32(d, p) as i64,
            _ => return Err(Unread),
        }
    }
    need(p <= len)?;
    Ok(Picture { marks, record, boxes: element_boxes(&w, p) })
}

// ---- the drawings -------------------------------------------------------------------------------

/// OWN_KINDS: the kinds of view drawn from the project's own elements.
const OWN_KINDS: [&str; 7] = ["STOR", "SECT", "ELEV", "INTE", "DEDR", "DRAF", "DF3D"];

/// The one mark of a picture that is a file, a picture (false) or a PDF page (true): its box and its bytes.
fn file_of<'a>(marks: &[Mark], data: &'a [u8]) -> Option<(bool, [f64; 4], &'a [u8])> {
    match marks {
        [Mark::Image { corners, bytes, .. }] => Some((false, *corners, &data[bytes.0..bytes.1])),
        [Mark::Pdf { corners, bytes }] => Some((true, *corners, &data[bytes.0..bytes.1])),
        _ => None,
    }
}

/// readDrawingPictures: the drawings `placed` on the layouts that only their pictures show, each once. (The count of the pictures
/// that did not read is the reader's own; the drafting stage takes none of it.)
pub(crate) fn read_drawing_pictures(objects: &Objects, placed: &[PlacedDrawing]) -> DrawnPictures {
    let mut out = DrawnPictures::default();
    let wanted: Vec<(&Guid, &PlacedDrawing)> = placed.iter().filter(|p| !p.view.as_ref().is_some_and(|v| OWN_KINDS.contains(&v.kind.as_str()))).filter_map(|p| Some((p.picture.as_ref()?, p))).collect();
    if wanted.is_empty() {
        return out;
    }
    let pictures: HashMap<Guid, &Object> = DRAWING_PICTURE_CLASSES.iter().flat_map(|cls| objects.get(cls)).map(|o| (o.guid, o)).collect();
    // the pictures read, packed, each with its drawing: one placed again has the same bytes
    let mut read: Vec<(&[u8], String)> = Vec::new();
    for (picture, p) in wanted {
        let guid = hex_of(picture);
        let Some(object) = pictures.get(picture) else { continue };
        if out.shown_by.contains_key(&guid) {
            continue;
        }
        let Some(packed) = packed_picture(object.data) else { continue };
        if let Some((_, same)) = read.iter().find(|(p, _)| *p == packed) {
            out.shown_by.insert(guid, same.clone());
            continue;
        }
        let Ok(data) = rodeo_codecs::flate::inflate(packed) else { continue };
        let Ok(picture) = read_picture(&data) else { continue };
        let kind = p.view.as_ref().map_or("", |v| v.kind.as_str());
        // one file placed twice has two pictures that differ in a number or a name that isn't drawn
        if let Some(file) = file_of(&picture.marks, &data).filter(|_| kind.is_empty()) {
            if let Some(twin) = out.drawings.iter().find(|s| s.kind.is_empty() && file_of(&s.marks, &s.data).is_some_and(|f| f == file)) {
                out.shown_by.insert(guid, twin.guid.clone());
                continue;
            }
        }
        let table = if matches!(kind, "IESV" | "TOCV") { table_of(&picture) } else { None };
        let name = [p.view.as_ref().map_or(&[][..], |v| &v.name), &p.name, &p.file].into_iter().find(|n| !n.is_empty()).unwrap_or_default().to_vec();
        let files = picture.marks.iter().any(|m| matches!(m, Mark::Image { .. } | Mark::Pdf { .. }));
        out.drawings.push(DrawnPicture { guid: guid.clone(), name, kind: kind.to_string(), marks: picture.marks, data: if files { data } else { Vec::new() }, table });
        out.shown_by.insert(guid.clone(), guid.clone());
        read.push((packed, guid));
    }
    out
}

/// Operation 71, for the checks (src/schedules.check.ts): the placed drawings read and then their
/// pictures, as the TypeScript's readDrawingPictures has them; `shownBy` as pairs, in the order of the pictures' GUIDs.
pub(crate) fn read_drawing_pictures_value(objects: &Objects) -> Value {
    let read = read_drawing_pictures(objects, &read_placed_drawings(objects));
    let color = |c: [u8; 3]| Obj::new().set("r", c[0] as f64).set("g", c[1] as f64).set("b", c[2] as f64);
    let stroked = |mark: Obj, stroke: Stroke| {
        let pen = Obj::new().set("color", color(stroke.pen.color)).set("weight", stroke.pen.weight);
        mark.set("pen", pen).set("line", stroke.line.unwrap_or(Value::Null))
    };
    let two = |p: [f64; 2]| Value::Arr(p.iter().map(|&v| Value::Num(v)).collect());
    let mark = |m: Mark, data: &[u8]| -> Value {
        let file = |(from, to): (usize, usize)| Value::Bytes(data[from..to].to_vec());
        match m {
            Mark::Fill { shape, color: c, opacity } => Obj::new().set("kind", "fill").set("shape", shape).set("color", color(c)).set("opacity", opacity as f64),
            Mark::Path { points, stroke } => stroked(Obj::new().set("kind", "path").set("points", Value::F64s(points)), stroke),
            Mark::Arc { arc, reflected, stroke } => stroked(Obj::new().set("kind", "arc").set("arc", Value::F64s(arc.to_vec())).set("reflected", reflected), stroke),
            Mark::Curve { shape, stroke } => stroked(Obj::new().set("kind", "curve").set("shape", shape), stroke),
            Mark::Image { corners, bytes, mime, width, height } => Obj::new().set("kind", "image").set("box", Value::F64s(corners.to_vec())).set("bytes", file(bytes)).set("mime", mime).set("width", width).set("height", height),
            Mark::Pdf { corners, bytes } => Obj::new().set("kind", "pdf").set("box", Value::F64s(corners.to_vec())).set("bytes", file(bytes)),
            Mark::Text(t) => {
                let lines = Value::Arr(t.lines.iter().map(|l| js::string_from_utf16(l)).collect());
                Obj::new().set("kind", "text").set("text", js::string_from_utf16(&t.text)).set("lines", lines).set("justify", t.justify).set("corner", two(t.corner)).set("along", two(t.along)).set("up", two(t.up)).set("size", t.size).set("color", color(t.color))
            }
        }
        .into()
    };
    let drawing = |s: DrawnPicture| -> Value {
        let DrawnPicture { guid, name, kind, marks, data, table } = s;
        Obj::new().set("guid", guid).set("name", js::string_from_utf16(&name)).set("kind", kind).set("marks", Value::Arr(marks.into_iter().map(|m| mark(m, &data)).collect())).set("table", table.unwrap_or(Value::Null)).into()
    };
    let drawings = read.drawings.into_iter().map(drawing).collect();
    let mut shown: Vec<(String, String)> = read.shown_by.into_iter().collect();
    shown.sort();
    let shown = shown.into_iter().map(|(picture, drawing)| Value::Arr(vec![Value::Str(picture), Value::Str(drawing)])).collect();
    Obj::new().set("drawings", Value::Arr(drawings)).set("shownBy", Value::Arr(shown)).into()
}
