//! schedules.ts (../../src/schedules.ts) step for step: the interactive schedules placed on the layouts, each the picture of its
//! table as Archicad last drew it (its marks) and the table they make. The TypeScript's header comment has the picture's layout.
//! The drafting stage (building_drafting.rs, draw_schedules) reads them straight from the file's objects.

use crate::drafting::{justify_of, polygon_at, View};
use crate::geometry::{BACK_NONE, BACK_OWN, BACK_WINDOW};
use crate::objects::{self, byte, hex_of, i32, u16, u32, utf16_at, Guid, Object, Objects, OBJECT_DATA};
use crate::placed_drawings::{read_placed_drawings, PlacedDrawing, DRAWING_PICTURE_CLASSES};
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

/// ScheduleMark: what a picture draws, in metres of paper from the table's top left, y up.
pub(crate) enum Mark {
    /// `shape` as the drafting has a fill's (Polygon)
    Fill { shape: Value, color: [u8; 3], opacity: u8 },
    Path { points: Vec<f64>, stroke: Stroke },
    /// centre x, y, radius, axis ratio, axis angle, begin and end angle
    Arc { arc: [f64; 7], reflected: bool, stroke: Stroke },
    Text(Text),
}

pub(crate) struct Text {
    text: Vec<u16>,
    pub lines: Vec<Vec<u16>>,
    pub justify: &'static str,
    pub corner: [f64; 2],
    pub along: [f64; 2],
    pub up: [f64; 2],
    pub size: f64,
    pub color: [u8; 3],
}

pub(crate) struct Schedule {
    /// the GUID (hex) of the object that holds its picture, the first of them
    pub guid: String,
    pub name: Vec<u16>,
    pub marks: Vec<Mark>,
    /// its table as the model has it (ScheduleTable), None when its marks make none
    pub table: Option<Value>,
}

#[derive(Default)]
pub(crate) struct Schedules {
    pub schedules: Vec<Schedule>,
    /// the schedule each placed drawing's picture shows, by the picture's GUID
    pub shown_by: HashMap<String, String>,
}

const FILL_KIND: Guid = objects::g("0f4a4e6b52bc234ab0a211ab07918e26");
const LINE_KIND: Guid = objects::g("6ee7b99d473f6a4182d9f63a9de807e7");
const PEN_TABLE_KIND: Guid = objects::g("1abab22742def348ae17b16c0dccab32");
const PEN_START: [u8; 8] = [4, 0, 0x98, 0, 0, 0, 1, 0];
const ELEMENT_START: [u8; 8] = [0x98, 0x1c, 0xaa, 0xd1, 0xd7, 0x8c, 0x60, 0x59];

const NO_PEN: Pen = Pen { color: [0; 3], weight: 0.0 };

const FONT_SIZE: f64 = 1.371;
const LEAST_TEXT: f64 = 0.2;

/// A picture that doesn't read: its schedule is left out.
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
        let name = utf16_at(d, p + 24).ok_or(Unread)?;
        need(name.end + 6 <= to)?;
        out.push((u32(d, name.end + 2), name.text, name.end + 6));
        next = find(d, kind, p + 16, to);
    }
    Ok(out)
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
    let after = table + 24 + u32(d, table + 20) as i64;
    let mut p = find(d, &PEN_START, after, after + 80).ok_or(Unread)?;
    let mut pens = HashMap::new();
    while p + 46 <= len && holds(d, p, &PEN_START) {
        let name = utf16_at(d, p + 46).ok_or(Unread)?;
        let color = [37, 39, 41].map(|i| byte(d, p + i) as u8);
        pens.insert(u32(d, p + 12), Pen { color, weight: w.f(p + 28)? });
        p = name.end;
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

/// readText: a text's record from `p` (after its type and version): the text, None for one that shows nothing, and its end.
fn read_text(w: &View, p: i64, version: u32, set: &AttributeSet, nested: bool) -> R<(Option<Text>, i64)> {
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
    need(q + 84 <= len)?;
    let end = q + 84 + if byte(d, q + 12) == 1 { 8 } else { 0 } + if version == 6 { 23 } else { 0 };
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
    let size = w.f(r)? * if nested { 1000.0 } else { 1.0 };
    need(size.is_finite())?;
    let at = |i: i64| -> R<[f64; 2]> { Ok([w.c(p + 16 * i)?, w.c(p + 16 * i + 8)?]) };
    let corner = at(1)?;
    let right = at(2)?;
    let top = at(4)?;
    if !(size >= LEAST_TEXT) {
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
    let from_corner = |p: [f64; 2]| [p[0] - corner[0], p[1] - corner[1]];
    Ok((Some(Text { lines, text, justify: justify_of(i32(d, first + 8)), corner, along: from_corner(right), up: from_corner(top), size: size * FONT_SIZE, color }), end))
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

/// SchedulePicture: a picture's marks, for each the number of its record (from 1), 0 for one of an element's picture in a cell,
/// and the boxes of the elements shown.
struct Picture {
    marks: Vec<Mark>,
    record: Vec<u32>,
    boxes: Vec<[f64; 4]>,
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

/// readSchedulePicture: the picture of a schedule, unpacked.
fn read_schedule_picture(d: &[u8]) -> R<Picture> {
    let len = d.len() as i64;
    need(len > 18 && d[0] == 6 && d[1] == 2)?;
    let w = View { d };
    let mut sets: Vec<AttributeSet> = Vec::new();
    let mut p = 14i64;
    for _ in 0..u32(d, 10) {
        let (set, end) = read_set(&w, p)?;
        sets.push(set);
        p = end;
    }
    need(!sets.is_empty())?;
    let mut marks: Vec<Mark> = Vec::new();
    let mut record: Vec<u32> = Vec::new();
    // the set of each group the records are in, outermost first
    let mut groups: Vec<usize> = Vec::new();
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
                let set = u16(d, q + 61) as usize;
                groups.push(if set < sets.len() { set } else { 0 });
                p = q + 71;
            }
            (0x0f, 2) => {
                groups.pop();
                p += 16;
            }
            (0x0c, 5 | 6) => {
                let (text, end) = read_text(&w, p, version, set, groups.len() > 1)?;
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
            _ if version >> 8 == 1 => p += 4 + u32(d, p) as i64,
            _ => return Err(Unread),
        }
    }
    need(p <= len)?;
    Ok(Picture { marks, record, boxes: element_boxes(&w, p) })
}

// ---- the table ----------------------------------------------------------------------------------

const SAME_EDGE: f64 = 2e-5;
const CELL_INSET: f64 = 0.001;
const INSET_SLACK: f64 = 1e-4;
const LEAST_RULING: f64 = 0.02;
const PART_GAP: f64 = 0.002;

fn sorted(mut values: Vec<f64>) -> Vec<f64> {
    js::sort_by(&mut values, |a, b| a - b);
    values
}

/// edges: the values in order, each once (SAME_EDGE).
fn edges(values: Vec<f64>) -> Vec<f64> {
    let mut out: Vec<f64> = Vec::new();
    for v in sorted(values) {
        if out.last().is_none_or(|last| v - last > SAME_EDGE) {
            out.push(v);
        }
    }
    out
}

/// nearest: the number of the edge nearest `v`, the first of equals.
fn nearest(list: &[f64], v: f64) -> usize {
    let mut best = 0;
    for i in 1..list.len() {
        if (list[i] - v).abs() < (list[best] - v).abs() {
            best = i;
        }
    }
    best
}

/// between: the space between two edges that `v` is in.
fn between(list: &[f64], v: f64) -> Option<usize> {
    list.windows(2).position(|e| v >= e[0] && v < e[1])
}

/// A straight piece of a table's lines: where it stands, and from where to where it runs.
#[derive(Clone, Copy)]
struct Ruling {
    at: f64,
    from: f64,
    to: f64,
}

/// walls: each place of a grid of `lines` by `spaces` whose edge a ruling runs along.
fn walls(rulings: &[Ruling], lines: &[f64], spaces: &[f64]) -> Vec<bool> {
    let across = lines.len();
    let mut out = vec![false; across * spaces.len().saturating_sub(1)];
    for r in rulings {
        let edge = nearest(lines, r.at);
        for (k, s) in spaces.windows(2).enumerate() {
            let middle = (s[0] + s[1]) / 2.0;
            if middle > r.from && middle < r.to {
                out[k * across + edge] = true;
            }
        }
    }
    out
}

/// rulingsOf: the table's lines among its own marks, y down, as rows go: the upright ones and the level ones.
fn rulings_of(marks: &[Mark], record: &[u32]) -> (Vec<Ruling>, Vec<Ruling>) {
    let mut upright = Vec::new();
    let mut level = Vec::new();
    let mut from = 0;
    for run in record.chunk_by(|a, b| a == b) {
        // a record's lines together: a check mark's are small, and may be slanted
        let own = &marks[from..from + run.len()];
        from += run.len();
        let mut straight = run[0] > 0;
        let (mut x0, mut x1, mut y0, mut y1) = (f64::INFINITY, f64::NEG_INFINITY, f64::INFINITY, f64::NEG_INFINITY);
        for mark in own {
            let Mark::Path { points: p, .. } = mark else {
                straight = false;
                continue;
            };
            for q in p.chunks_exact(2) {
                x0 = x0.min(q[0]);
                x1 = x1.max(q[0]);
                y0 = y0.min(q[1]);
                y1 = y1.max(q[1]);
            }
            if p.windows(4).step_by(2).any(|s| (s[2] - s[0]).abs() >= 1e-9 && (s[3] - s[1]).abs() >= 1e-9) {
                straight = false;
            }
        }
        if !straight || (x1 - x0 < LEAST_RULING && y1 - y0 < LEAST_RULING) {
            continue;
        }
        for mark in own {
            let Mark::Path { points: p, .. } = mark else { continue };
            for s in p.windows(4).step_by(2) {
                let (ax, ay, bx, by) = (s[0], -s[1], s[2], -s[3]);
                if (ax - bx).abs() < 1e-9 {
                    if ay != by {
                        upright.push(Ruling { at: ax, from: ay.min(by), to: ay.max(by) });
                    }
                } else {
                    level.push(Ruling { at: ay, from: ax.min(bx), to: ax.max(bx) });
                }
            }
        }
    }
    (upright, level)
}

/// CellText: a text of the table's own, its cell's sides by its box, and the point of it that is in its cell whatever its length;
/// y down.
#[derive(Clone, Copy)]
struct CellText<'a> {
    text: &'a Text,
    x0: f64,
    x1: f64,
    x: f64,
    y: f64,
}

/// A cell's text and its side.
type Cell = Option<(Vec<u16>, &'static str)>;

/// The cells of a table, or of one of its parts (schedules.ts's Grid).
#[derive(Clone)]
struct Grid {
    widths: Vec<f64>,
    heights: Vec<f64>,
    rows: Vec<Vec<Cell>>,
    merges: Vec<[usize; 4]>,
    ys: Vec<f64>,
    xs: Vec<f64>,
}

/// gridOf: the cells the lines make.
fn grid_of(upright: &[Ruling], level: &[Ruling], texts: &[CellText]) -> Option<Grid> {
    let ys = edges(level.iter().map(|r| r.at).collect());
    if ys.len() < 2 {
        return None;
    }
    let mut xs = edges(upright.iter().map(|r| r.at).collect());
    if xs.len() < 3 {
        // the sides more than one text has, and the ends of the level lines
        let sides = sorted(texts.iter().flat_map(|t| [t.x0, t.x1]).collect());
        let shared = sides.iter().enumerate().filter(|&(i, v)| (i > 0 && v - sides[i - 1] <= SAME_EDGE) || (i + 1 < sides.len() && sides[i + 1] - v <= SAME_EDGE)).map(|(_, v)| *v);
        let ends = [level.iter().fold(f64::INFINITY, |v, r| v.min(r.from)), level.iter().fold(f64::NEG_INFINITY, |v, r| v.max(r.to))];
        xs = edges(xs.iter().copied().chain(shared).chain(ends).collect());
    }
    if xs.len() < 2 {
        return None;
    }
    let cols = xs.len() - 1;
    let count = ys.len() - 1;
    let side_walls = walls(upright, &xs, &ys);
    let floor_walls = walls(level, &ys, &xs);
    // whether a line stands on edge `edge` of the columns beside row `row`, and on edge `edge` of the rows beside column `col`
    let beside = |edge: usize, row: usize| side_walls[row * xs.len() + edge];
    let under = |edge: usize, col: usize| floor_walls[col * ys.len() + edge];
    let mut rows: Vec<Vec<Cell>> = vec![vec![None; cols]; count];
    let mut merges: Vec<[usize; 4]> = Vec::new();
    let mut taken = vec![false; cols * count];
    for t in texts {
        let (Some(row), Some(col)) = (between(&ys, t.y), between(&xs, t.x)) else { continue };
        let (mut r0, mut r1) = (row, row);
        let mut c0 = nearest(&xs, t.x0);
        let side = nearest(&xs, t.x1);
        let mut c1 = side.wrapping_sub(1);
        let starts = (xs[c0] - t.x0).abs() <= INSET_SLACK;
        let ends = side > 0 && (xs[side] - t.x1).abs() <= INSET_SLACK;
        if ends && !starts {
            // indented, or a sum, its box as wide as its letters: its column is the one it ends in
            c0 = between(&xs, t.x0 + CELL_INSET).filter(|&at| at <= c1).unwrap_or(c1);
        } else if side <= c0 || !starts || !ends {
            c0 = col;
            c1 = col;
            while c0 > 0 && !beside(c0, row) {
                c0 -= 1;
            }
            while c1 + 1 < cols && !beside(c1 + 1, row) {
                c1 += 1;
            }
        }
        while r0 > 0 && !under(r0, col) {
            r0 -= 1;
        }
        while r1 + 1 < count && !under(r1 + 1, col) {
            r1 += 1;
        }
        if let Some((already, _)) = &mut rows[r0][c0] {
            already.push(b' ' as u16);
            already.extend_from_slice(&t.text.text);
            continue;
        }
        rows[r0][c0] = Some((t.text.text.clone(), t.text.justify));
        if (r0 == r1 && c0 == c1) || (r0..=r1).any(|r| (c0..=c1).any(|c| taken[r * cols + c])) {
            continue;
        }
        for r in r0..=r1 {
            taken[r * cols + c0..=r * cols + c1].fill(true);
        }
        merges.push([r0, c0, r1, c1]);
    }
    let sizes = |list: &[f64]| list.windows(2).map(|e| e[1] - e[0]).collect();
    Some(Grid { widths: sizes(&xs), heights: sizes(&ys), rows, merges, ys, xs })
}

/// partsAlong: where a table's parts are along one way: `along` the lines that run that way, `across` the ones they meet.
fn parts_along(along: &[Ruling], across: &[Ruling]) -> Vec<[f64; 2]> {
    let mut spans: Vec<[f64; 2]> = along.iter().map(|r| [r.from, r.to]).chain(across.iter().map(|r| [r.at, r.at])).collect();
    js::sort_by(&mut spans, |a, b| a[0] - b[0]);
    let mut out: Vec<[f64; 2]> = Vec::new();
    for [from, to] in spans {
        match out.last_mut() {
            Some(last) if (from - last[1] - PART_GAP).abs() > INSET_SLACK => last[1] = last[1].max(to),
            _ => out.push([from, to]),
        }
    }
    out
}

fn turned(g: Grid) -> Grid {
    let rows = (0..g.widths.len()).map(|c| g.rows.iter().map(|r| r[c].clone()).collect()).collect();
    Grid { widths: g.heights, heights: g.widths, rows, merges: g.merges.into_iter().map(|[r0, c0, r1, c1]| [c0, r0, c1, r1]).collect(), ys: g.xs, xs: g.ys }
}

/// joined: the parts of a table under each other, as one, their headings once.
fn joined(parts: &[Grid], starts: &[f64]) -> Option<Grid> {
    let first = parts.first()?;
    if parts.iter().any(|g| g.widths.len() != first.widths.len()) {
        return None;
    }
    let same = |a: &[Cell], b: &[Cell]| a.iter().zip(b).all(|(a, b)| a.as_ref().map(|c| &c.0) == b.as_ref().map(|c| &c.0));
    let mut out = first.clone();
    for (g, &start) in parts.iter().zip(starts).skip(1) {
        let mut heads = 0;
        while heads < g.rows.len().min(first.rows.len()) && (g.ys[heads] + g.ys[heads + 1]) / 2.0 < start && same(&g.rows[heads], &first.rows[heads]) {
            heads += 1;
        }
        let shift = out.rows.len() - heads;
        for (have, &w) in out.widths.iter_mut().zip(&g.widths) {
            *have = have.max(w);
        }
        out.heights.extend_from_slice(&g.heights[heads..]);
        out.rows.extend_from_slice(&g.rows[heads..]);
        for &[r0, c0, r1, c1] in &g.merges {
            if r0 >= heads {
                out.merges.push([r0 + shift, c0, r1 + shift, c1]);
            } else if r1 >= heads {
                // a heading that runs on along the rows does so over this part's too
                if let Some(whole) = out.merges.iter_mut().find(|m| m[0] == r0 && m[1] == c0 && m[3] == c1 && m[2] + 1 == heads + shift) {
                    whole[2] = r1 + shift;
                }
            }
        }
    }
    Some(out)
}

/// The table in the parts it is drawn in, joined; None where it is drawn whole.
fn grid_of_parts(upright: &[Ruling], level: &[Ruling], texts: &[CellText], boxes: &[[f64; 4]]) -> Option<Grid> {
    let beside = parts_along(level, upright);
    let turn = beside.len() < 2;
    let parts = if turn { parts_along(upright, level) } else { beside };
    if parts.len() < 2 {
        return None;
    }
    let on = |v: f64, part: &[f64; 2]| v > part[0] - PART_GAP / 2.0 && v < part[1] + PART_GAP / 2.0;
    let middle = |r: &Ruling| (r.from + r.to) / 2.0;
    let mut grids = Vec::new();
    let mut starts = Vec::new();
    for part in &parts {
        let upright: Vec<Ruling> = upright.iter().filter(|r| on(if turn { middle(r) } else { r.at }, part)).copied().collect();
        let level: Vec<Ruling> = level.iter().filter(|r| on(if turn { r.at } else { middle(r) }, part)).copied().collect();
        let texts: Vec<CellText> = texts.iter().filter(|t| on(if turn { t.y } else { t.x }, part)).copied().collect();
        let grid = grid_of(&upright, &level, &texts)?;
        grids.push(if turn { turned(grid) } else { grid });
        let mut at = f64::INFINITY;
        for b in boxes {
            let (x, y) = ((b[0] + b[2]) / 2.0, -(b[1] + b[3]) / 2.0);
            if on(if turn { y } else { x }, part) {
                at = at.min(if turn { b[0].min(b[2]) } else { -b[1].max(b[3]) });
            }
        }
        starts.push(if at == f64::INFINITY { f64::NEG_INFINITY } else { at });
    }
    let grid = joined(&grids, &starts)?;
    Some(if turn { turned(grid) } else { grid })
}

/// tableOf: the table a picture's own marks make, whole where it is drawn in parts, as the model has it.
fn table_of(picture: &Picture) -> Option<Value> {
    let (upright, level) = rulings_of(&picture.marks, &picture.record);
    let texts: Vec<CellText> = picture
        .marks
        .iter()
        .zip(&picture.record)
        .filter_map(|(m, &own)| match m {
            Mark::Text(t) if own > 0 => {
                let x = t.corner[0] + t.along[0];
                let (left, right) = (t.corner[0].min(x), t.corner[0].max(x));
                let x = match t.justify {
                    "center" => (left + right) / 2.0,
                    "right" => right,
                    _ => left,
                };
                Some(CellText { text: t, x0: left - CELL_INSET, x1: right + CELL_INSET, x, y: -(t.corner[1] + t.up[1] / 2.0) })
            }
            _ => None,
        })
        .collect();
    let grid = match grid_of_parts(&upright, &level, &texts, &picture.boxes) {
        Some(grid) => grid,
        None => grid_of(&upright, &level, &texts)?,
    };
    let mm = |list: Vec<f64>| Value::Arr(list.into_iter().map(|v| Value::Num(v * 1000.0)).collect());
    let cell = |c: Cell| c.map_or(Value::Null, |(text, justify)| Value::from(Obj::new().set("text", js::string_from_utf16(&text)).set("justify", justify)));
    let rows = Value::Arr(grid.rows.into_iter().map(|r| Value::Arr(r.into_iter().map(cell).collect())).collect());
    let merges = Value::Arr(grid.merges.into_iter().map(|m| Value::Arr(m.iter().map(|&i| Value::Num(i as f64)).collect())).collect());
    Some(Value::from(Obj::new().set("widths", mm(grid.widths)).set("heights", mm(grid.heights)).set("rows", rows).set("merges", merges)))
}

// ---- the schedules ------------------------------------------------------------------------------

/// readSchedules: the schedules the drawings `placed` on the layouts show, each once. (The count of the pictures that did not
/// read is the reader's own; the drafting stage takes none of it.)
pub(crate) fn read_schedules(objects: &Objects, placed: &[PlacedDrawing]) -> Schedules {
    let mut out = Schedules::default();
    let wanted: Vec<(&Guid, &[u16])> = placed.iter().filter_map(|p| Some((p.picture.as_ref()?, p.view.as_ref().filter(|v| v.kind == "IESV")?.name.as_slice()))).collect();
    if wanted.is_empty() {
        return out;
    }
    let pictures: HashMap<Guid, &Object> = DRAWING_PICTURE_CLASSES.iter().flat_map(|cls| objects.get(cls)).map(|o| (o.guid, o)).collect();
    // the pictures read, packed, each with its schedule: one placed again has the same bytes
    let mut read: Vec<(&[u8], String)> = Vec::new();
    for (picture, name) in wanted {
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
        let Ok(unpacked) = rodeo_codecs::flate::inflate(packed) else { continue };
        let Ok(picture) = read_schedule_picture(&unpacked) else { continue };
        let table = table_of(&picture);
        out.schedules.push(Schedule { guid: guid.clone(), name: name.to_vec(), marks: picture.marks, table });
        out.shown_by.insert(guid.clone(), guid.clone());
        read.push((packed, guid));
    }
    out
}

/// Operation 71, for the check (src/schedules.check.ts): the placed drawings read and then their schedules, as the TypeScript's
/// readSchedules has them; `shownBy` as pairs, in the order of the pictures' GUIDs.
pub(crate) fn read_schedules_value(objects: &Objects) -> Value {
    let read = read_schedules(objects, &read_placed_drawings(objects));
    let color = |c: [u8; 3]| Obj::new().set("r", c[0] as f64).set("g", c[1] as f64).set("b", c[2] as f64);
    let stroked = |mark: Obj, stroke: Stroke| {
        let pen = Obj::new().set("color", color(stroke.pen.color)).set("weight", stroke.pen.weight);
        mark.set("pen", pen).set("line", stroke.line.unwrap_or(Value::Null))
    };
    let two = |p: [f64; 2]| Value::Arr(p.iter().map(|&v| Value::Num(v)).collect());
    let mark = |m: Mark| -> Value {
        match m {
            Mark::Fill { shape, color: c, opacity } => Obj::new().set("kind", "fill").set("shape", shape).set("color", color(c)).set("opacity", opacity as f64),
            Mark::Path { points, stroke } => stroked(Obj::new().set("kind", "path").set("points", Value::F64s(points)), stroke),
            Mark::Arc { arc, reflected, stroke } => stroked(Obj::new().set("kind", "arc").set("arc", Value::F64s(arc.to_vec())).set("reflected", reflected), stroke),
            Mark::Text(t) => {
                let lines = Value::Arr(t.lines.iter().map(|l| js::string_from_utf16(l)).collect());
                Obj::new().set("kind", "text").set("text", js::string_from_utf16(&t.text)).set("lines", lines).set("justify", t.justify).set("corner", two(t.corner)).set("along", two(t.along)).set("up", two(t.up)).set("size", t.size).set("color", color(t.color))
            }
        }
        .into()
    };
    let schedules = read.schedules.into_iter().map(|s| Obj::new().set("guid", s.guid).set("name", js::string_from_utf16(&s.name)).set("marks", Value::Arr(s.marks.into_iter().map(mark).collect())).set("table", s.table.unwrap_or(Value::Null)).into()).collect();
    let mut shown: Vec<(String, String)> = read.shown_by.into_iter().collect();
    shown.sort();
    let shown = shown.into_iter().map(|(picture, schedule)| Value::Arr(vec![Value::Str(picture), Value::Str(schedule)])).collect();
    Obj::new().set("schedules", Value::Arr(schedules)).set("shownBy", Value::Arr(shown)).into()
}
