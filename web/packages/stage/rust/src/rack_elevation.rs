//! rackElevationShapes.ts's rackRows, rackElevation and equipmentDetail, step for step (the same float operations in the same
//! order as the TypeScript's bodies, which still run without stage.wasm as rackRowsTs, rackElevationTs and
//! equipmentDetailTs): module 8, ops 801 to 803. rackOverall and mountHeight (rackShapes.ts) are here too, since the
//! elevation needs them; gapBetween is cable_length.rs's.
//!
//! Racks cross flat: 13 numbers each (style code, units, enclosure height, opening, top, base, slope, panel, post width,
//! rails, offset, has a Rack ID, piece count), then their pieces, 7 numbers each (kind, x0, z0, x1, z1, cross, name length).
//! The answer is flat too: rectangles (6 numbers: part code, x0, z0, x1, z1, cross) and writing (5 numbers: x, y, height,
//! kind, reference), with the counts for each rack; the TypeScript rebuilds the strings from its own lists (kind 0 a piece's
//! name, 1 a rack's Rack ID, 2 a unit number, 3 the detail's name). Any non-finite number, and any style or kind not known,
//! is handed to the TypeScript.

use crate::cable_length::gap_between;
use crate::layout_shapes::{corners_of, Pt};
use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;
use std::cmp::Ordering;
use std::f64::consts::PI;

/// one rack unit, mm (EIA-310: 1.75 in), as rackRulerShapes.ts has it
const RACK_UNIT: f64 = 44.45;
/// a rail's width across the rack, mm
const RAIL_WIDTH: f64 = 20.0;
/// writing against the room it has: at most this share of a rectangle's height, and of its width
const TALL: f64 = 0.6;
const WIDE: f64 = 0.9;
/// the Rack ID below the rack, against the names' writing, and its gap
const TITLE: f64 = 1.25;
const TITLE_GAP: f64 = 0.75;
/// the width of one character, against the text height (markerShapes.ts's CHAR_WIDTH)
const CHAR_WIDTH: f64 = 0.6;

/// Rack styles by the code the TypeScript sends (RACK_STYLES' order).
const STYLE_FOUR_POST: u8 = 0;
const STYLE_TWO_POST: u8 = 1;
const STYLE_CONSOLE: u8 = 2;
const STYLE_ENCLOSURE: u8 = 3;

/// Piece kinds by the code (FacePiece's order in PIECE_ORDER): frame, item, ear, psu, slot, module, adapter.
const KIND_FRAME: u8 = 0;
const KIND_EAR: u8 = 2;
const KIND_SLOT: u8 = 4;
/// the elevation part each piece kind draws as (PART in rackElevationShapes.ts)
const PART_OF_KIND: [u8; 7] = [3, 2, 7, 6, 5, 4, 8];

/// Parts by code (ElevationPart's names): frame, rail, item, frame-item, module, slot, psu, ear, adapter.
const PART_RAIL: u8 = 1;
const PART_FRAME: u8 = 0;

/// Writing kinds by code.
const TEXT_PIECE: f64 = 0.0;
const TEXT_RACK_ID: f64 = 1.0;
const TEXT_UNIT: f64 = 2.0;
const TEXT_DETAIL_NAME: f64 = 3.0;

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // rackRows: (the angles, the x and y of each middle flat, the rings flat, near)
        1 => rows(input),
        // rackElevation: (racks flat, pieces flat, side (1 for the rear), text height)
        2 => elevation(input),
        // equipmentDetail: (the name's length, pieces flat, text height)
        3 => detail(input),
        _ => Err(format!("no operation {own} in rack_elevation")),
    }
}

fn hand(why: &str) -> String {
    to_typescript(why)
}

fn num(v: &Value) -> Result<f64, String> {
    v.as_f64().filter(|x| x.is_finite()).ok_or_else(|| hand("a number that is finite"))
}

fn finite(xs: &[f64]) -> bool {
    xs.iter().all(|x| x.is_finite())
}

/// JavaScript's turnOf: a degree turn brought into [-180, 180).
fn turn_of(deg: f64) -> f64 {
    let a = js::rem(deg + 180.0, 360.0);
    let b = js::rem(a + 360.0, 360.0);
    b - 180.0
}

/// The union-find root of `i`, with the path compression rackRows' top does.
fn top(row: &mut [usize], i: usize) -> usize {
    if row[i] == i {
        i
    } else {
        let r = top(row, row[i]);
        row[i] = r;
        r
    }
}

/// rackRows: the racks in rows, each row's racks by offset along it (the first rack's facing).
fn rows(input: &Value) -> Result<Value, String> {
    let angles = input.at(0).nums().ok_or_else(|| hand("the angles are numbers"))?;
    let ats = input.at(1).nums().ok_or_else(|| hand("the middles are numbers"))?;
    let rings_v = input.at(2).as_arr().ok_or_else(|| hand("the rings are a list"))?;
    let near = num(input.at(3))?;
    let n = angles.len();
    if ats.len() != 2 * n || rings_v.len() != n || !finite(&angles) || !finite(&ats) {
        return Err(hand("a middle and a ring for each rack"));
    }
    let mut rings: Vec<Vec<Pt>> = Vec::with_capacity(n);
    for v in rings_v {
        let flat = v.nums().ok_or_else(|| hand("a ring of numbers"))?;
        if !finite(&flat) {
            return Err(hand("a ring of finite numbers"));
        }
        rings.push(corners_of(&flat)?);
    }
    let at = |i: usize| (ats[2 * i], ats[2 * i + 1]);

    let mut root: Vec<usize> = (0..n).collect();
    for i in 0..n {
        for j in (i + 1)..n {
            if turn_of(angles[i] - angles[j]).abs() < 1.0 && gap_between(&rings[i], &rings[j]) <= near {
                let rj = top(&mut root, j);
                let ri = top(&mut root, i);
                root[rj] = ri;
            }
        }
    }
    // the groups in the order their first rack appears, each in rack order
    let mut slot: Vec<usize> = vec![usize::MAX; n];
    let mut groups: Vec<Vec<usize>> = Vec::new();
    for i in 0..n {
        let r = top(&mut root, i);
        if slot[r] == usize::MAX {
            slot[r] = groups.len();
            groups.push(Vec::new());
        }
        groups[slot[r]].push(i);
    }

    let mut counts: Vec<f64> = Vec::with_capacity(groups.len());
    let mut order: Vec<f64> = Vec::with_capacity(n);
    let mut offsets: Vec<f64> = Vec::with_capacity(n);
    for g in &groups {
        let first = g[0];
        let turn = (angles[first] * PI) / 180.0;
        let (x0, y0) = at(first);
        let mut members: Vec<(usize, f64)> = g
            .iter()
            .map(|&i| {
                let (x, y) = at(i);
                (i, (x - x0) * js::cos(turn) + (y - y0) * js::sin(turn))
            })
            .collect();
        members.sort_by(|a, b| a.1.partial_cmp(&b.1).unwrap_or(Ordering::Equal));
        counts.push(members.len() as f64);
        for (i, off) in members {
            order.push(i as f64);
            offsets.push(off);
        }
    }
    Ok(Value::Arr(vec![Value::F64s(counts), Value::F64s(order), Value::F64s(offsets)]))
}

/// A rack's size and what's mounted on it, as the TypeScript sends them.
struct Rack {
    style: u8,
    units: f64,
    enclosure_h: f64,
    opening: f64,
    top: f64,
    base: f64,
    slope: f64,
    panel: f64,
    post_width: f64,
    rails: bool,
    offset: f64,
    has_id: bool,
    pieces: Vec<Piece>,
}

/// A FacePiece as sent: its kind code, its corners, whether it's crossed, and its name's length (0: no name).
#[derive(Clone, Copy)]
struct Piece {
    kind: u8,
    x0: f64,
    z0: f64,
    x1: f64,
    z1: f64,
    cross: bool,
    name_len: usize,
}

/// A rectangle as the elevation has it.
#[derive(Clone, Copy)]
struct Rect {
    part: u8,
    x0: f64,
    z0: f64,
    x1: f64,
    z1: f64,
    cross: bool,
}

/// A piece of writing: its place and height, its kind and its reference (see the TEXT_ constants).
#[derive(Clone, Copy)]
struct Text {
    x: f64,
    y: f64,
    h: f64,
    kind: f64,
    reference: f64,
}

/// How pieces are placed: across a rack seen from the side (flipped for the rear, offset along the row), or as they are
/// (a detail view).
#[derive(Clone, Copy)]
enum Place {
    Across { flip: f64, offset: f64 },
    Identity,
}

impl Place {
    fn across(&self, x: f64) -> f64 {
        match *self {
            Place::Across { flip, offset } => flip * (offset + x),
            Place::Identity => x,
        }
    }

    /// The rectangle from its corners, placed (rackElevationShapes.ts's placed: the two ends sorted left to right).
    fn place(&self, part: u8, x0: f64, z0: f64, x1: f64, z1: f64) -> Rect {
        match *self {
            Place::Across { .. } => {
                let a = self.across(x0);
                let b = self.across(x1);
                Rect { part, x0: js::min(a, b), z0, x1: js::max(a, b), z1, cross: false }
            }
            Place::Identity => Rect { part, x0, z0, x1, z1, cross: false },
        }
    }
}

/// rackShapes.ts's mountHeight.
fn mount_height(k: &Rack) -> f64 {
    if k.style == STYLE_ENCLOSURE {
        js::max(0.0, k.enclosure_h - k.top - k.base)
    } else {
        k.units * RACK_UNIT
    }
}

/// rackShapes.ts's rackOverall: the height and the width (the depth is not needed here).
fn overall(k: &Rack) -> (f64, f64) {
    let mh = mount_height(k);
    let height = if k.style == STYLE_ENCLOSURE {
        k.enclosure_h
    } else if k.style == STYLE_CONSOLE {
        k.base + mh * js::cos((k.slope * PI) / 180.0) + k.top
    } else {
        k.base + mh + k.top
    };
    let side = if k.style == STYLE_CONSOLE { k.panel } else { k.post_width };
    (height, k.opening + 2.0 * side)
}

/// A rack's frame face on, cut just inside its face (rackElevationShapes.ts's frameFace), before placing.
fn frame_face(k: &Rack, rails: bool, rear: bool) -> Vec<Rect> {
    let (h, wide) = overall(k);
    let w = wide / 2.0;
    let o = k.opening / 2.0;
    let rect = |part: u8, x0: f64, z0: f64, x1: f64, z1: f64| Rect { part, x0, z0, x1, z1, cross: false };
    if k.style == STYLE_CONSOLE {
        if rear {
            return vec![rect(PART_FRAME, -w, 0.0, w, h)];
        }
        let z_face = k.base + mount_height(k) * js::cos((k.slope * PI) / 180.0);
        return vec![
            rect(PART_FRAME, -w, 0.0, w, k.base),
            rect(PART_FRAME, -w, k.base, -o, z_face),
            rect(PART_FRAME, o, k.base, w, z_face),
            rect(PART_FRAME, -w, z_face, w, h),
        ];
    }
    let z0 = k.base;
    let z1 = h - k.top;
    let mut out = vec![rect(PART_FRAME, -w, 0.0, w, z0), rect(PART_FRAME, -w, z1, w, h), rect(PART_FRAME, -w, z0, -o, z1), rect(PART_FRAME, o, z0, w, z1)];
    if rails && k.style != STYLE_ENCLOSURE {
        out.push(rect(PART_RAIL, -o, z0, -o + RAIL_WIDTH, z1));
        out.push(rect(PART_RAIL, o - RAIL_WIDTH, z0, o, z1));
    }
    out
}

/// Writing `len` characters across a box (rackElevationShapes.ts's fitted): its centre and height, or None.
fn fitted(len: usize, x0: f64, z0: f64, x1: f64, z1: f64, most: f64) -> Option<(f64, f64, f64)> {
    if len == 0 {
        return None;
    }
    let height = js::min_of(&[most, TALL * (z1 - z0), (WIDE * (x1 - x0)) / (len as f64 * CHAR_WIDTH)]);
    if height > 0.0 {
        Some(((x0 + x1) / 2.0, (z0 + z1) / 2.0, height))
    } else {
        None
    }
}

/// The part a piece kind draws as, and whether its name is written (a slot, an ear and a frame are not).
fn part_of(kind: u8) -> u8 {
    PART_OF_KIND[kind as usize]
}

/// rackElevationShapes.ts's mounted: the pieces drawn (frames first, adapter slots last, a stable sort by kind), each
/// named as high as `text` at most except a slot, an ear and a frame. `base` is the piece index of the first in the list.
fn mounted(pieces: &[Piece], base: usize, place: Place, text: f64, rects: &mut Vec<Rect>, texts: &mut Vec<Text>) {
    let mut order: Vec<usize> = (0..pieces.len()).collect();
    order.sort_by_key(|&i| pieces[i].kind);
    for i in order {
        let p = pieces[i];
        let mut q = place.place(part_of(p.kind), p.x0, p.z0, p.x1, p.z1);
        q.cross = p.cross;
        rects.push(q);
        if p.kind == KIND_SLOT || p.kind == KIND_FRAME || p.kind == KIND_EAR {
            continue;
        }
        if let Some((x, y, h)) = fitted(p.name_len, q.x0, q.z0, q.x1, q.z1, text) {
            texts.push(Text { x, y, h, kind: TEXT_PIECE, reference: (base + i) as f64 });
        }
    }
}

/// The answer: the rectangles and the writing, flat, with each rack's counts, and the box as x0, x1, y0, y1.
fn answer(racks: &[(Vec<Rect>, Vec<Text>)], b: [f64; 4]) -> Value {
    let mut rect_nums: Vec<f64> = Vec::new();
    let mut rect_counts: Vec<f64> = Vec::new();
    let mut text_nums: Vec<f64> = Vec::new();
    let mut text_counts: Vec<f64> = Vec::new();
    for (rects, texts) in racks {
        rect_counts.push(rects.len() as f64);
        for r in rects {
            rect_nums.extend_from_slice(&[r.part as f64, r.x0, r.z0, r.x1, r.z1, if r.cross { 1.0 } else { 0.0 }]);
        }
        text_counts.push(texts.len() as f64);
        for t in texts {
            text_nums.extend_from_slice(&[t.x, t.y, t.h, t.kind, t.reference]);
        }
    }
    Value::Arr(vec![
        Value::F64s(rect_nums),
        Value::F64s(rect_counts),
        Value::F64s(text_nums),
        Value::F64s(text_counts),
        Value::F64s(b.to_vec()),
    ])
}

/// rackElevation: each rack's frame, what's mounted, the unit numbers up its posts and its Rack ID; the box around all.
fn elevation(input: &Value) -> Result<Value, String> {
    let rf = input.at(0).nums().ok_or_else(|| hand("the racks are numbers"))?;
    let pf = input.at(1).nums().ok_or_else(|| hand("the pieces are numbers"))?;
    let side = num(input.at(2))?;
    let text = num(input.at(3))?;
    if rf.len() % 13 != 0 || pf.len() % 7 != 0 || !finite(&rf) || !finite(&pf) {
        return Err(hand("racks in thirteens and pieces in sevens"));
    }
    let rear = side == 1.0;
    let flip = if rear { -1.0 } else { 1.0 };

    // every rack first, so each piece's index is its place in the whole list
    let mut racks: Vec<Rack> = Vec::with_capacity(rf.len() / 13);
    let mut next_piece = 0usize;
    for c in rf.chunks_exact(13) {
        let style = c[0];
        if style.fract() != 0.0 || !(0.0..=3.0).contains(&style) {
            return Err(hand("a rack style the TypeScript knows"));
        }
        let count = c[12];
        if count.fract() != 0.0 || count < 0.0 {
            return Err(hand("a piece count"));
        }
        let count = count as usize;
        let mut pieces = Vec::with_capacity(count);
        for k in 0..count {
            let q = &pf[7 * (next_piece + k)..7 * (next_piece + k) + 7];
            if q[0].fract() != 0.0 || !(0.0..=6.0).contains(&q[0]) || q[6].fract() != 0.0 || q[6] < 0.0 {
                return Err(hand("a piece kind or name the TypeScript knows"));
            }
            pieces.push(Piece { kind: q[0] as u8, x0: q[1], z0: q[2], x1: q[3], z1: q[4], cross: q[5] != 0.0, name_len: q[6] as usize });
        }
        next_piece += count;
        racks.push(Rack {
            style: style as u8,
            units: c[1],
            enclosure_h: c[2],
            opening: c[3],
            top: c[4],
            base: c[5],
            slope: c[6],
            panel: c[7],
            post_width: c[8],
            rails: c[9] != 0.0,
            offset: c[10],
            has_id: c[11] != 0.0,
            pieces,
        });
    }
    if next_piece * 7 != pf.len() {
        return Err(hand("the pieces of every rack"));
    }

    let mut drawn: Vec<(Vec<Rect>, Vec<Text>)> = Vec::with_capacity(racks.len());
    let mut reaches: Vec<[f64; 4]> = Vec::with_capacity(racks.len());
    let mut base_piece = 0usize;
    for (ri, k) in racks.iter().enumerate() {
        let place = Place::Across { flip, offset: k.offset };
        let mut rects: Vec<Rect> = Vec::new();
        let mut texts: Vec<Text> = Vec::new();
        for f in frame_face(k, k.rails, rear) {
            rects.push(place.place(f.part, f.x0, f.z0, f.x1, f.z1));
        }
        mounted(&k.pieces, base_piece, place, text, &mut rects, &mut texts);
        base_piece += k.pieces.len();

        let (h, wide) = overall(k);
        if k.style == STYLE_FOUR_POST || k.style == STYLE_TWO_POST {
            // up the post (and rail) on the left as seen, each unit's number in its middle
            let left = -flip;
            let inner = if k.rails { k.opening / 2.0 - RAIL_WIDTH } else { k.opening / 2.0 };
            let a = place.across((left * wide) / 2.0);
            let b = place.across(left * inner);
            let (x0, x1) = (js::min(a, b), js::max(a, b));
            let mut u = 1.0;
            while u <= k.units {
                let z = k.base + (u - 1.0) * RACK_UNIT;
                let digits = format!("{}", u as u64).len();
                if let Some((x, y, hh)) = fitted(digits, x0, z, x1, z + RACK_UNIT, text) {
                    texts.push(Text { x, y, h: hh, kind: TEXT_UNIT, reference: u });
                }
                u += 1.0;
            }
        }
        let mid = place.across(0.0);
        if k.has_id {
            texts.push(Text {
                x: mid,
                y: -TITLE_GAP * TITLE * text - (TITLE * text) / 2.0,
                h: TITLE * text,
                kind: TEXT_RACK_ID,
                reference: ri as f64,
            });
        }
        // the rack's reach: its frame and what's on it, its middle's width, and its Rack ID below
        let mut xs0: Vec<f64> = rects.iter().map(|q| q.x0).collect();
        xs0.push(mid - wide / 2.0);
        let mut xs1: Vec<f64> = rects.iter().map(|q| q.x1).collect();
        xs1.push(mid + wide / 2.0);
        let mut zs: Vec<f64> = vec![h];
        zs.extend(rects.iter().map(|q| q.z1));
        let reach = [
            js::min_of(&xs0),
            js::max_of(&xs1),
            if k.has_id { -(1.0 + TITLE_GAP) * TITLE * text } else { 0.0 },
            js::max_of(&zs),
        ];
        reaches.push(reach);
        drawn.push((rects, texts));
    }
    // the box around every rack, as x0, x1, y0, y1: the least and greatest of the racks' reaches (a rack's own when it's the
    // only one; the TypeScript orders its keys by how many there are)
    let box4 = match reaches.split_first() {
        None => [0.0, 0.0, 0.0, 0.0],
        Some((first, rest)) => rest.iter().fold(*first, |b, q| [js::min(b[0], q[0]), js::max(b[1], q[1]), js::min(b[2], q[2]), js::max(b[3], q[3])]),
    };
    Ok(answer(&drawn, box4))
}

/// equipmentDetail: one piece on its own face, its pieces placed as they are, its name below.
fn detail(input: &Value) -> Result<Value, String> {
    let name_len = num(input.at(0))?;
    let pf = input.at(1).nums().ok_or_else(|| hand("the pieces are numbers"))?;
    let text = num(input.at(2))?;
    if name_len.fract() != 0.0 || name_len < 0.0 || pf.len() % 7 != 0 || !finite(&pf) {
        return Err(hand("a name length and pieces in sevens"));
    }
    let mut pieces = Vec::with_capacity(pf.len() / 7);
    for q in pf.chunks_exact(7) {
        if q[0].fract() != 0.0 || !(0.0..=6.0).contains(&q[0]) || q[6].fract() != 0.0 || q[6] < 0.0 {
            return Err(hand("a piece kind or name the TypeScript knows"));
        }
        pieces.push(Piece { kind: q[0] as u8, x0: q[1], z0: q[2], x1: q[3], z1: q[4], cross: q[5] != 0.0, name_len: q[6] as usize });
    }
    let mut rects: Vec<Rect> = Vec::new();
    let mut texts: Vec<Text> = Vec::new();
    mounted(&pieces, 0, Place::Identity, text, &mut rects, &mut texts);
    // Math.min(0, ...x0s) and Math.max(0, ...x1s)
    let mut x0s: Vec<f64> = vec![0.0];
    x0s.extend(rects.iter().map(|q| q.x0));
    let mut x1s: Vec<f64> = vec![0.0];
    x1s.extend(rects.iter().map(|q| q.x1));
    let x0 = js::min_of(&x0s);
    let x1 = js::max_of(&x1s);
    if name_len > 0.0 {
        texts.push(Text {
            x: (x0 + x1) / 2.0,
            y: -TITLE_GAP * TITLE * text - (TITLE * text) / 2.0,
            h: TITLE * text,
            kind: TEXT_DETAIL_NAME,
            reference: 0.0,
        });
    }
    let mut zs: Vec<f64> = vec![0.0];
    zs.extend(rects.iter().map(|q| q.z1));
    let box4 = [x0, x1, if name_len > 0.0 { -(1.0 + TITLE_GAP) * TITLE * text } else { 0.0 }, js::max_of(&zs)];
    Ok(answer(&[(rects, texts)], box4))
}
