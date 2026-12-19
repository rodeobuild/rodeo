//! rackShapes.ts's loops and drawing plan, step for step (the same float operations in the same order as the TypeScript
//! bodies, which run without stage.wasm as frameFrontTs, firstFreeSlotTs, firstFreeUnitTs, rackDrawingTs, the frame's
//! dividers in dividersTs and leanBackTs): module 6, ops 601 to 606.
//!
//! geom's prism draws every box and profile (the brief keeps that call in TypeScript), so rackDrawing hands back the boxes
//! and the console's profile for the TypeScript to prism, and leanBack leans the faces the TypeScript built. Every count
//! that drives a loop is bounded the same way in both bodies (MAX_PARTS): a bigger one is handed to the TypeScript, which
//! refuses it.
//!
//! Inputs are flat Float64Arrays (see each operation). Any input this module does not know, or a count past the bound, is
//! handed to the TypeScript.

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;
use std::f64::consts::PI;

/// one rack unit, mm (EIA-310: 1.75 in), as rackRulerShapes.ts has it
const RACK_UNIT: f64 = 44.45;
/// the ears beside a frame or equipment's rails, mm (rackShapes.ts's EAR)
const EAR: f64 = 25.0;
/// a frame's walls, mm (FRAME_WALL)
const FRAME_WALL: f64 = 2.0;
const RAIL_WIDTH: f64 = 20.0;
const RAIL_THICK: f64 = 3.0;
const DOOR_THICK: f64 = 15.0;
const PANEL_THICK: f64 = 10.0;
/// the most slots, power supplies, units or dividers a loop may count to; past it the TypeScript refuses
const MAX_PARTS: f64 = 100000.0;

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => frame_front(input),
        2 => first_free_slot(input),
        3 => first_free_unit(input),
        4 => rack_drawing(input),
        5 => frame_dividers(input),
        6 => lean_back(input),
        _ => Err(format!("no operation {own} in rack_shapes")),
    }
}

fn nums(v: &Value) -> Result<Vec<f64>, String> {
    v.nums().ok_or_else(|| to_typescript("an input is not a list of numbers"))
}

fn rad(deg: f64) -> f64 {
    (deg * PI) / 180.0
}

/// frameFront: input [width, height, across, up, psus, psuSide (0 Left, 1 Right), psuSize]. Output: the slot count, then
/// each slot's x0, x1, z0, z1; then the power supply count and each one's four numbers.
fn frame_front(input: &Value) -> Result<Value, String> {
    let a = nums(input.at(0))?;
    if a.len() < 7 {
        return Err(to_typescript("the frame's numbers are short"));
    }
    let (width, height, across, up, psus, left, psu_size) = (a[0], a[1], a[2], a[3], a[4], a[5] == 0.0, a[6]);
    if across > MAX_PARTS || up > MAX_PARTS || psus > MAX_PARTS || across * up > MAX_PARTS {
        return Err(to_typescript("the frame has too many slots or power supplies"));
    }
    let x0 = -width / 2.0 + EAR + FRAME_WALL;
    let x1 = width / 2.0 - EAR - FRAME_WALL;
    let z0 = FRAME_WALL;
    let z1 = height - FRAME_WALL;
    let share = psu_size / 100.0;
    let slot_width = (x1 - x0) / (across + psus * share);
    let psu_width = slot_width * share;
    // Array.from({ length: psus }): the whole part of a positive count, none otherwise
    let count = if psus > 0.0 { psus.floor() } else { 0.0 };
    let mut supplies: Vec<f64> = Vec::new();
    let mut k = 0.0;
    while k < count {
        if left {
            supplies.extend_from_slice(&[x0 + k * psu_width, x0 + (k + 1.0) * psu_width, z0, z1]);
        } else {
            supplies.extend_from_slice(&[x1 - (k + 1.0) * psu_width, x1 - k * psu_width, z0, z1]);
        }
        k += 1.0;
    }
    let left_edge = if left { x0 + psus * psu_width } else { x0 };
    let slot_height = (z1 - z0) / up;
    let mut slots: Vec<f64> = Vec::new();
    let mut r = 0.0;
    while r < up {
        let mut c = 0.0;
        while c < across {
            slots.extend_from_slice(&[left_edge + c * slot_width, left_edge + (c + 1.0) * slot_width, z1 - (r + 1.0) * slot_height, z1 - r * slot_height]);
            c += 1.0;
        }
        r += 1.0;
    }
    let mut out = vec![(slots.len() / 4) as f64];
    out.extend(slots);
    out.push((supplies.len() / 4) as f64);
    out.extend(supplies);
    Ok(Value::from(out))
}

/// The slots a piece `count` slots big takes from slot `start`, or None when it runs off the frame (slotRun).
fn slot_run(across: f64, up: f64, start: f64, count: f64, vertical: bool) -> Option<Vec<f64>> {
    if !(start >= 1.0 && start <= across * up) {
        return None;
    }
    let n = js::max(1.0, js::round(count));
    let column = (start - 1.0) % across;
    let row = ((start - 1.0) / across).floor();
    if !vertical {
        if column + n <= across {
            Some((0..n as usize).map(|k| start + k as f64).collect())
        } else {
            None
        }
    } else if row + n <= up {
        Some((0..n as usize).map(|k| start + k as f64 * across).collect())
    } else {
        None
    }
}

/// firstFreeSlot: input [across, up, count, direction (0 Horizontal, 1 Vertical)], then the taken slots' numbers.
/// Output: the first slot that fits, or 0.
fn first_free_slot(input: &Value) -> Result<Value, String> {
    let a = nums(input.at(0))?;
    let taken = nums(input.at(1))?;
    if a.len() < 4 {
        return Err(to_typescript("the slot's numbers are short"));
    }
    let (across, up, count, vertical) = (a[0], a[1], a[2], a[3] == 1.0);
    if across > MAX_PARTS || up > MAX_PARTS || across * up > MAX_PARTS {
        return Err(to_typescript("the frame has too many slots"));
    }
    let total = across * up;
    let mut start = 1.0;
    while start <= total {
        if let Some(run) = slot_run(across, up, start, count, vertical) {
            if run.iter().all(|n| !taken.contains(n)) {
                return Ok(Value::from(vec![start]));
            }
        }
        start += 1.0;
    }
    Ok(Value::from(vec![0.0]))
}

/// firstFreeUnit: input [rackUnits, units], then the taken pairs (u, units). Output: the highest free unit, or rackUnits + 1.
fn first_free_unit(input: &Value) -> Result<Value, String> {
    let a = nums(input.at(0))?;
    let taken = nums(input.at(1))?;
    if a.len() < 2 {
        return Err(to_typescript("the unit's numbers are short"));
    }
    let (rack_units, units) = (a[0], a[1]);
    if rack_units > MAX_PARTS {
        return Err(to_typescript("the rack has too many units"));
    }
    let need = js::max(1.0, units.ceil());
    let busy = |u: f64| taken.chunks_exact(2).any(|t| t[0] >= 1.0 && u >= t[0] && u < t[0] + js::max(1.0, t[1].ceil()));
    let mut u = rack_units - need + 1.0;
    while u >= 1.0 {
        let mut free = true;
        let mut k = u;
        while k < u + need {
            if busy(k) {
                free = false;
            }
            k += 1.0;
        }
        if free {
            return Ok(Value::from(vec![u]));
        }
        u -= 1.0;
    }
    Ok(Value::from(vec![rack_units + 1.0]))
}

/// A rack as rackOverall and drawing read it.
struct Rack {
    /// 0 four-post, 1 two-post, 2 console, 3 enclosure (RACK_STYLES' order)
    style: u8,
    units: f64,
    enclosure_h: f64,
    opening: f64,
    depth: f64,
    post_width: f64,
    post_depth: f64,
    top: f64,
    base: f64,
    slope: f64,
    panel: f64,
}

/// mountHeight
fn mount_height(k: &Rack) -> f64 {
    if k.style == 3 {
        js::max(0.0, k.enclosure_h - k.top - k.base)
    } else {
        k.units * RACK_UNIT
    }
}

/// rackOverall: height, width, depth.
fn overall(k: &Rack) -> (f64, f64, f64) {
    let mh = mount_height(k);
    let side = if k.style == 2 { k.panel } else { k.post_width };
    let ends = if k.style == 0 {
        2.0 * k.post_depth
    } else if k.style == 3 {
        k.post_depth
    } else {
        0.0
    };
    let height = if k.style == 3 {
        k.enclosure_h
    } else if k.style == 2 {
        k.base + mh * js::cos(rad(k.slope)) + k.top
    } else {
        k.base + mh + k.top
    };
    (height, k.opening + 2.0 * side, k.depth + ends)
}

/// A box's six numbers: x0, x1, y0, y1, z0, z1 (box() in rackShapes.ts).
type BoxN = [f64; 6];

fn bx(x0: f64, x1: f64, y0: f64, y1: f64, z0: f64, z1: f64) -> BoxN {
    [x0, x1, y0, y1, z0, z1]
}

/// pair(): a box and its mirror across x = 0.
fn pair(x0: f64, x1: f64, y0: f64, y1: f64, z0: f64, z1: f64) -> Vec<BoxN> {
    vec![bx(x0, x1, y0, y1, z0, z1), bx(-x1, -x0, y0, y1, z0, z1)]
}

/// rect(): four corners, counter-clockwise from (x0, y0), eight numbers.
fn rect(x0: f64, y0: f64, x1: f64, y1: f64) -> [f64; 8] {
    [x0, y0, x1, y0, x1, y1, x0, y1]
}

/// A solid piece as rackDrawing adds it: boxes for the TypeScript to prism, or the console's profile (zlo, zhi, six corners).
enum Piece {
    Boxes(u8, Vec<BoxN>),
    Profile(u8, f64, f64, Vec<f64>),
}

/// rackDrawing: input [style, units, enclosureHeight, opening, depth, postWidth, postDepth, top, base, slope, panel, rails,
/// sidePanels, frontDoor, rearDoor]. Output, flat: the outline (4 corners), the front (2 corners), the label (x, y); the
/// posts' count and each rectangle (8 numbers); the lines' count and each (4 numbers); the pieces' count, then each piece:
/// its part (0 frame, 1 panel, 2 rail, 3 door), its kind (0 boxes: their count, then 6 numbers each; 1 profile: zlo, zhi,
/// then six corners of x, y).
fn rack_drawing(input: &Value) -> Result<Value, String> {
    let a = nums(input.at(0))?;
    if a.len() < 15 {
        return Err(to_typescript("the rack's numbers are short"));
    }
    let style = a[0];
    if !(style == 0.0 || style == 1.0 || style == 2.0 || style == 3.0) {
        return Err(to_typescript("a rack style not known"));
    }
    let k = Rack {
        style: style as u8,
        units: a[1],
        enclosure_h: a[2],
        opening: a[3],
        depth: a[4],
        post_width: a[5],
        post_depth: a[6],
        top: a[7],
        base: a[8],
        slope: a[9],
        panel: a[10],
    };
    let (rails, side_panels, front_door, rear_door) = (a[11] == 1.0, a[12] == 1.0, a[13] == 1.0, a[14] == 1.0);
    let (h, wide, d) = overall(&k);
    let w = wide / 2.0;
    let o = k.opening / 2.0;
    let z0 = k.base;
    let z1 = h - k.top;
    let mut pieces: Vec<Piece> = Vec::new();
    let mut posts: Vec<[f64; 8]> = Vec::new();
    let mut lines: Vec<[f64; 4]> = Vec::new();
    match k.style {
        0 => {
            let pd = k.post_depth;
            let mut frame = vec![bx(-w, w, 0.0, d, 0.0, k.base), bx(-w, w, 0.0, d, z1, h)];
            frame.extend(pair(o, w, 0.0, pd, z0, z1));
            frame.extend(pair(o, w, d - pd, d, z0, z1));
            pieces.push(Piece::Boxes(0, frame));
            if rails {
                let mut r = pair(o - RAIL_WIDTH, o, pd, pd + RAIL_THICK, z0, z1);
                r.extend(pair(o - RAIL_WIDTH, o, d - pd - RAIL_THICK, d - pd, z0, z1));
                pieces.push(Piece::Boxes(2, r));
            }
            if side_panels {
                pieces.push(Piece::Boxes(1, pair(w - PANEL_THICK, w, pd, d - pd, z0, z1)));
            }
            if front_door {
                pieces.push(Piece::Boxes(3, vec![bx(-o, o, 0.0, DOOR_THICK, z0, z1)]));
            }
            if rear_door {
                pieces.push(Piece::Boxes(3, vec![bx(-o, o, d - DOOR_THICK, d, z0, z1)]));
            }
            posts = vec![rect(o, 0.0, w, pd), rect(-w, 0.0, -o, pd), rect(o, d - pd, w, d), rect(-w, d - pd, -o, d)];
        }
        1 => {
            let y0 = d / 2.0 - k.post_depth / 2.0;
            let y1 = d / 2.0 + k.post_depth / 2.0;
            let mut frame = vec![bx(-w, w, 0.0, d, 0.0, k.base)];
            frame.extend(pair(o, w, y0, y1, z0, z1));
            frame.push(bx(-w, w, y0, y1, z1, h));
            pieces.push(Piece::Boxes(0, frame));
            if rails {
                pieces.push(Piece::Boxes(2, pair(o - RAIL_WIDTH, o, y0 - RAIL_THICK, y0, z0, z1)));
            }
            posts = vec![rect(o, y0, w, y1), rect(-w, y0, -o, y1)];
        }
        2 => {
            let s = rad(k.slope);
            let m = mount_height(&k);
            let y_top = m * js::sin(s);
            let z_face = k.base + m * js::cos(s);
            let profile = vec![0.0, 0.0, d, 0.0, d, h, y_top, h, y_top, z_face, 0.0, k.base];
            pieces.push(Piece::Profile(1, -w, w, profile));
            lines.push([-w, y_top, w, y_top]);
        }
        _ => {
            let t = k.post_width;
            let pd = k.post_depth;
            let mut panel = vec![bx(-w, w, 0.0, d, 0.0, k.base), bx(-w, w, 0.0, d, z1, h)];
            panel.extend(pair(w - t, w, 0.0, d, z0, z1));
            panel.push(bx(-w + t, w - t, d - pd, d, z0, z1));
            pieces.push(Piece::Boxes(1, panel));
            if front_door {
                pieces.push(Piece::Boxes(3, vec![bx(-w + t, w - t, 0.0, DOOR_THICK, z0, z1)]));
            }
            let back = d - pd;
            lines = vec![[-w + t, 0.0, -w + t, back], [-w + t, back, w - t, back], [w - t, back, w - t, 0.0]];
        }
    }
    let mut out: Vec<f64> = Vec::new();
    out.extend(rect(-w, 0.0, w, d));
    out.extend([-w, 0.0, w, 0.0]);
    out.extend([0.0, d / 2.0]);
    out.push(posts.len() as f64);
    for p in &posts {
        out.extend(p);
    }
    out.push(lines.len() as f64);
    for l in &lines {
        out.extend(l);
    }
    out.push(pieces.len() as f64);
    for piece in &pieces {
        match piece {
            Piece::Boxes(part, boxes) => {
                out.extend([*part as f64, 0.0, boxes.len() as f64]);
                for b in boxes {
                    out.extend(b);
                }
            }
            Piece::Profile(part, zlo, zhi, corners) => {
                out.extend([*part as f64, 1.0, *zlo, *zhi]);
                out.extend(corners);
            }
        }
    }
    Ok(Value::from(out))
}

/// Inner edges of a frame's slot run (dividersTs' edges): each value rounded to a hundredth, the distinct ones (first
/// kept, as a Set keeps them), then those strictly inside lo + 1 and hi - 1.
fn edges(values: &[f64], lo: f64, hi: f64) -> Vec<f64> {
    let mut seen: Vec<f64> = Vec::new();
    for &v in values {
        let r = js::round(v * 100.0) / 100.0;
        if !seen.iter().any(|s| *s == r || (s.is_nan() && r.is_nan())) {
            seen.push(r);
        }
    }
    seen.into_iter().filter(|v| *v > lo + 1.0 && *v < hi - 1.0).collect()
}

/// frame dividers: input [width, height], then each slot's x0, x1, z0, z1. Output: the count of x edges and those, then the
/// count of z edges and those.
fn frame_dividers(input: &Value) -> Result<Value, String> {
    let a = nums(input.at(0))?;
    let slots = nums(input.at(1))?;
    if a.len() < 2 || slots.len() % 4 != 0 {
        return Err(to_typescript("the frame's numbers are not a width, a height and four per slot"));
    }
    let (width, height) = (a[0], a[1]);
    let inner = width / 2.0 - EAR;
    let t = FRAME_WALL;
    let xs: Vec<f64> = slots.chunks_exact(4).flat_map(|s| [s[0], s[1]]).collect();
    let zs: Vec<f64> = slots.chunks_exact(4).flat_map(|s| [s[2], s[3]]).collect();
    let x_edges = edges(&xs, -inner + t, inner - t);
    let z_edges = edges(&zs, t, height - t);
    let mut out = vec![x_edges.len() as f64];
    out.extend(x_edges);
    out.push(z_edges.len() as f64);
    out.extend(z_edges);
    Ok(Value::from(out))
}

/// leanBack: input [every face's numbers flat, each face's length, [slope]]. Output: the same numbers, leaned back: each
/// triple's y and z turned about x by the slope (y' = y cos + z sin, z' = -y sin + z cos).
fn lean_back(input: &Value) -> Result<Value, String> {
    let faces = nums(input.at(0))?;
    let lens = nums(input.at(1))?;
    let slope = nums(input.at(2))?;
    let total: f64 = lens.iter().sum();
    if slope.is_empty() || total != faces.len() as f64 || lens.iter().any(|n| n % 3.0 != 0.0) {
        return Err(to_typescript("the faces are not whole triples"));
    }
    let s = rad(slope[0]);
    let (c, sn) = (js::cos(s), js::sin(s));
    let mut out = faces;
    for tri in out.chunks_exact_mut(3) {
        let (y, z) = (tri[1], tri[2]);
        tri[1] = y * c + z * sn;
        tri[2] = (-y) * sn + z * c;
    }
    Ok(Value::from(out))
}
