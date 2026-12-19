//! panelLayoutShapes.ts's panel builders, step for step (the same float operations in the same order as the TypeScript's
//! bodies, which still run without stage.wasm as buildPanelTs, appendConnectorsTs, arrayAlongTs, arrayGridTs, layoutBoxTs and
//! panelMarksTs): module 11, ops 1101 to 1106. The footprint of a connector (its name read by regular expressions) stays in
//! TypeScript: the caller passes each row's or connector's pitch and height. unitsNeeded is folded into buildPanel, and
//! panelSize and panelRoom stay in TypeScript (they are a few lines, and the caller passes their numbers).
//!
//! Any non-finite number is handed back to the TypeScript. An array of more than ARRAY_MAX points is refused in both bodies:
//! it answers the one point at its start (a count that large never finishes in either).

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;

/// a rack unit, mm, and the panel's height short of its units (EIA-310), as panelLayoutShapes.ts has them
const RACK_UNIT: f64 = 44.45;
const SHORT: f64 = 0.79;
const EAR: f64 = 15.875;
/// a rack panel's mounting holes: in from its sides, across, and up from each unit's bottom
const HOLE_IN: f64 = 8.75;
const HOLE_D: f64 = 6.5;
const HOLE_UP: [f64; 2] = [6.35, 38.1];
/// a custom plate's corner holes: in from its corners, across
const PLATE_HOLE_IN: f64 = 6.0;
const PLATE_HOLE_D: f64 = 4.0;
/// the gap between blocks
const BLOCK_GAP: f64 = 6.0;
/// the most points an array may have (both bodies refuse more)
pub const ARRAY_MAX: f64 = 1_000_000.0;

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // buildPanel: (the room x0, x1 (may be Infinity), top; isRack, ru; writing; the rows (qty, arrange, pitch, height) flat; prefixes)
        1 => build_panel(input),
        // appendConnectors: (the room x0, x1, top; the existing (x, y, height, pitch) flat; writing; the new (pitch, height) flat)
        2 => append_connectors(input),
        // arrayAlong: (a x, a y, b x, b y, spacing)
        3 => array_along(input),
        // arrayGrid: (a x, a y, b x, b y, spacing)
        4 => array_grid(input),
        // layoutBox's connectors: (the (x, y, width, height) flat; writing)
        5 => layout_box(input),
        // panelMarks: (w, h, ru, isRack, holes): the marks, five numbers each
        6 => panel_marks(input),
        _ => Err(format!("no operation {own} in panel_layout")),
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

/// panelLayoutShapes.ts's units: a whole count of rack units, at least 1.
fn units(ru: f64) -> f64 {
    let r = if ru.is_finite() { ru } else { 1.0 };
    js::max(1.0, js::round(r))
}

/// The rack units a panel needs for its connectors, given the lowest connector's bottom (unitsNeeded).
fn units_needed(is_rack: bool, ru: f64, lowest_bottoms: &[f64]) -> f64 {
    if !is_rack {
        return units(ru);
    }
    let mut all = vec![0.0];
    all.extend_from_slice(lowest_bottoms);
    let lowest = js::min_of(&all);
    js::max(units(ru), ((-lowest + 2.0 + SHORT) / RACK_UNIT - 1e-9).ceil())
}

/// A Panel Builder row's arrangement: Vertical (1), Square (2), anything else across (0), as TypeScript's branches read it.
fn arrange_code(v: f64) -> u8 {
    if v == 1.0 {
        1
    } else if v == 2.0 {
        2
    } else {
        0
    }
}

/// buildPanel: the Panel Builder's connectors from the top left, row after row (buildPanelTs). Answers the connectors' x, y,
/// their row and their number, flat; their tags; and the rack units the panel needs.
fn build_panel(input: &Value) -> Result<Value, String> {
    let room = input.at(0).nums().ok_or_else(|| hand("the room is numbers"))?;
    let spec = input.at(1).nums().ok_or_else(|| hand("the spec is numbers"))?;
    let writing = num(input.at(2))?;
    let rows = input.at(3).nums().ok_or_else(|| hand("the rows are numbers"))?;
    let prefixes_v = input.at(4).as_arr().ok_or_else(|| hand("the prefixes are a list"))?;
    if room.len() != 3 || spec.len() != 2 || rows.len() % 4 != 0 || prefixes_v.len() != rows.len() / 4 {
        return Err(hand("a room, a spec, rows of four and a prefix for each"));
    }
    if room[0].is_nan() || room[2].is_nan() || !finite(&spec) || !finite(&rows) {
        return Err(hand("finite numbers"));
    }
    let mut prefixes: Vec<&str> = Vec::with_capacity(prefixes_v.len());
    for p in prefixes_v {
        match p {
            Value::Str(s) => prefixes.push(s.as_str()),
            _ => return Err(hand("a prefix that is text")),
        }
    }
    let (x0, x1, top) = (room[0], room[1], room[2]);
    let is_rack = spec[0] != 0.0;
    let ru = spec[1];
    let across = x1 - x0;

    let mut xs: Vec<f64> = Vec::new();
    let mut ys: Vec<f64> = Vec::new();
    let mut row_of: Vec<f64> = Vec::new();
    let mut ns: Vec<f64> = Vec::new();
    let mut tags: Vec<Value> = Vec::new();
    let mut heights: Vec<f64> = Vec::new();
    let mut x = x0;
    let mut y = top;
    let mut band = 0.0;
    let mut n: u64 = 0;
    for (ri, row) in rows.chunks_exact(4).enumerate() {
        let qty = js::max(0.0, js::round(row[0]));
        // a row with no connectors, or an infinite count (which never finishes), is passed over in both bodies
        if qty == 0.0 || qty.is_nan() || qty.is_infinite() {
            continue;
        }
        let arrange = arrange_code(row[1]);
        let (pitch, height) = (row[2], row[3]);
        let cell_w = pitch;
        let cell_h = js::max(pitch, height + writing + 3.0);
        let fit = if across.is_finite() { js::max(1.0, ((across + 1e-6) / cell_w).floor()) } else { qty };
        let cols = match arrange {
            1 => 1.0,
            2 => js::min(fit, qty.sqrt().ceil()),
            _ => js::min(fit, qty),
        };
        let down = (qty / cols).ceil();
        let width = cols * cell_w;
        if x > x0 && x + width > x1 + 1e-6 {
            x = x0;
            y -= band + BLOCK_GAP;
            band = 0.0;
        }
        let count = qty as u64;
        let cols_u = cols as u64;
        let down_u = down as u64;
        for i in 0..count {
            let (col, line) = if arrange == 1 { (i / down_u, i % down_u) } else { (i % cols_u, i / cols_u) };
            let cx = x + (col as f64) * cell_w + cell_w / 2.0;
            let cy = y - (line as f64) * cell_h - writing - height / 2.0 - 1.5;
            n += 1;
            let prefix = prefixes[ri];
            let tag = if prefix.is_empty() { n.to_string() } else { format!("{}{}", prefix, i + 1) };
            xs.push(cx);
            ys.push(cy);
            row_of.push(ri as f64);
            ns.push(n as f64);
            tags.push(Value::Str(tag));
            heights.push(height);
        }
        x = x + (width + BLOCK_GAP);
        band = js::max(band, down * cell_h);
    }
    // the rack units the panel needs (unitsNeeded over the connectors placed): each connector's bottom, its centre less half its height
    let bottoms: Vec<f64> = ys.iter().zip(heights.iter()).map(|(y, h)| y - h / 2.0).collect();
    let ru_out = units_needed(is_rack, ru, &bottoms);

    // per connector: x, y, row, number (flat); the tags; the rack units
    let mut points: Vec<f64> = Vec::with_capacity(4 * xs.len());
    for i in 0..xs.len() {
        points.extend_from_slice(&[xs[i], ys[i], row_of[i], ns[i]]);
    }
    Ok(Value::Arr(vec![Value::F64s(points), Value::Arr(tags), Value::F64s(vec![ru_out])]))
}

/// appendConnectors: new connectors after a layout's last, cell by cell across its panel, and on below its lowest when a
/// line is full (appendConnectorsTs). Answers each new connector's x and y, flat.
fn append_connectors(input: &Value) -> Result<Value, String> {
    let room = input.at(0).nums().ok_or_else(|| hand("the room is numbers"))?;
    let existing = input.at(1).nums().ok_or_else(|| hand("the existing connectors are numbers"))?;
    let writing = num(input.at(2))?;
    let adds = input.at(3).nums().ok_or_else(|| hand("the new connectors are numbers"))?;
    if room.len() != 3 || existing.len() % 4 != 0 || adds.len() % 2 != 0 {
        return Err(hand("a room, existing connectors of four and new ones of two"));
    }
    if room[0].is_nan() || room[2].is_nan() || !finite(&existing) || !finite(&adds) || !writing.is_finite() {
        return Err(hand("finite numbers"));
    }
    let (x0, x1, top) = (room[0], room[1], room[2]);
    // the connectors in the layout so far: each one's bottom (y less half its height), and the last's cell for the next x
    let mut bottoms: Vec<f64> = existing.chunks_exact(4).map(|c| c[1] - c[2] / 2.0).collect();
    let (mut x, mut y): (f64, Option<f64>) = match existing.chunks_exact(4).last() {
        Some(last) => (last[0] + last[3] / 2.0, Some(last[1])),
        None => (x0, None),
    };
    let mut out: Vec<f64> = Vec::with_capacity(adds.len());
    for c in adds.chunks_exact(2) {
        let (pitch, height) = (c[0], c[1]);
        let cell_w = pitch;
        if y.is_none() || x + cell_w > x1 + 1e-6 {
            let mut all = vec![top];
            all.extend_from_slice(&bottoms);
            let bottom = js::min_of(&all);
            let gap3 = if bottoms.is_empty() { 0.0 } else { 3.0 };
            y = Some(bottom - gap3 - writing - height / 2.0 - 1.5);
            x = x0;
        }
        let yy = y.unwrap_or(0.0);
        out.extend_from_slice(&[x + cell_w / 2.0, yy]);
        bottoms.push(yy - height / 2.0);
        x += cell_w;
    }
    Ok(Value::F64s(out))
}

/// Whether an array of this many points is too long to draw (ARRAY_MAX): both bodies answer the one point at its start.
fn too_many(count: f64) -> bool {
    count > ARRAY_MAX
}

/// arrayAlong: the connectors along a line from a toward b, `spacing` apart: as many as fit, one at a at least (arrayAlongTs).
fn array_along(input: &Value) -> Result<Value, String> {
    let a =(num(input.at(0))?, num(input.at(1))?);
    let b = (num(input.at(2))?, num(input.at(3))?);
    let spacing = num(input.at(4))?;
    let d = js::hypot2(b.0 - a.0, b.1 - a.1);
    if d < 1e-9 || spacing <= 0.0 {
        return Ok(Value::F64s(vec![a.0, a.1]));
    }
    let n = (d / spacing + 1e-9).floor() + 1.0;
    if too_many(n) {
        return Ok(Value::F64s(vec![a.0, a.1]));
    }
    let mut out: Vec<f64> = Vec::with_capacity(2 * n as usize);
    let mut i = 0.0;
    while i < n {
        out.push(a.0 + ((b.0 - a.0) / d) * spacing * i);
        out.push(a.1 + ((b.1 - a.1) / d) * spacing * i);
        i += 1.0;
    }
    Ok(Value::F64s(out))
}

/// arrayGrid: the connectors in a grid from a toward b, `spacing` apart both ways, row by row (arrayGridTs).
fn array_grid(input: &Value) -> Result<Value, String> {
    let a = (num(input.at(0))?, num(input.at(1))?);
    let b = (num(input.at(2))?, num(input.at(3))?);
    let spacing = num(input.at(4))?;
    if spacing <= 0.0 {
        return Ok(Value::F64s(vec![a.0, a.1]));
    }
    let cols = (((b.0 - a.0).abs()) / spacing + 1e-9).floor() + 1.0;
    let rows = (((b.1 - a.1).abs()) / spacing + 1e-9).floor() + 1.0;
    if too_many(rows * cols) {
        return Ok(Value::F64s(vec![a.0, a.1]));
    }
    let sx = if b.0 >= a.0 { 1.0 } else { -1.0 };
    let sy = if b.1 >= a.1 { 1.0 } else { -1.0 };
    let total = (rows * cols) as u64;
    let cols_u = cols as u64;
    let mut out: Vec<f64> = Vec::with_capacity(2 * total as usize);
    for i in 0..total {
        out.push(a.0 + sx * spacing * ((i % cols_u) as f64));
        out.push(a.1 + sy * spacing * ((i / cols_u) as f64));
    }
    Ok(Value::F64s(out))
}

/// layoutBox over connectors (layoutBoxTs): the least and greatest of each connector's footprint, its writing counted above.
/// Answers x0, y0, x1, y1, or nothing when there are no connectors.
fn layout_box(input: &Value) -> Result<Value, String> {
    let flat = input.at(0).nums().ok_or_else(|| hand("the connectors are numbers"))?;
    let writing = num(input.at(1))?;
    if flat.len() % 4 != 0 || !finite(&flat) {
        return Err(hand("connectors of four finite numbers"));
    }
    if flat.is_empty() {
        return Ok(Value::F64s(Vec::new()));
    }
    let x0s: Vec<f64> = flat.chunks_exact(4).map(|c| c[0] - c[2] / 2.0).collect();
    let y0s: Vec<f64> = flat.chunks_exact(4).map(|c| c[1] - c[3] / 2.0).collect();
    let x1s: Vec<f64> = flat.chunks_exact(4).map(|c| c[0] + c[2] / 2.0).collect();
    let y1s: Vec<f64> = flat.chunks_exact(4).map(|c| c[1] + c[3] / 2.0 + writing).collect();
    Ok(Value::F64s(vec![js::min_of(&x0s), js::min_of(&y0s), js::max_of(&x1s), js::max_of(&y1s)]))
}

/// panelMarks (panelLayoutShapes.ts): the panel's outline and mounting holes, five numbers a mark: its kind (0 box, 1 outline
/// of two points, 2 ring), then its numbers (box x0, y0, x1, y1; outline x0, y0, x1, y1; ring x, y, r and a 0).
fn panel_marks(input: &Value) -> Result<Value, String> {
    let w = num(input.at(0))?;
    let h = num(input.at(1))?;
    let ru = num(input.at(2))?;
    let is_rack = num(input.at(3))? != 0.0;
    let holes = num(input.at(4))? != 0.0;
    let mut out: Vec<f64> = Vec::new();
    let mut push = |kind: f64, a: f64, b: f64, c: f64, d: f64| out.extend_from_slice(&[kind, a, b, c, d]);
    push(0.0, 0.0, -h, w, 0.0);
    if is_rack {
        push(1.0, EAR, 0.0, EAR, -h);
        push(1.0, w - EAR, 0.0, w - EAR, -h);
        let count = units(ru) as u64;
        for u in 0..count {
            for up in HOLE_UP {
                for x in [HOLE_IN, w - HOLE_IN] {
                    push(2.0, x, -h - SHORT / 2.0 + (u as f64) * RACK_UNIT + up, HOLE_D / 2.0, 0.0);
                }
            }
        }
    } else if holes {
        for x in [PLATE_HOLE_IN, w - PLATE_HOLE_IN] {
            for y in [-PLATE_HOLE_IN, -h + PLATE_HOLE_IN] {
                push(2.0, x, y, PLATE_HOLE_D / 2.0, 0.0);
            }
        }
    }
    Ok(Value::F64s(out))
}
