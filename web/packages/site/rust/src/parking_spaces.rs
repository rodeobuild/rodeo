//! parkingShapes.ts's parkingSpaces, step for step (op 1203): the Parking Spaces object's plan in its own coordinates, the
//! header along x from (0, 0), the row below it, and a double bay's upper row mirrored. The float operations are the
//! TypeScript's and in the same order (trigonometry through js::, Math.max and Math.min as the engine's, Math.hypot through
//! js::hypot2), so the same values to the bit.
//!
//! The options cross as one flat list of numbers: style 0 single, 1 double, 2 parallel; aisle side 0 left, 1 right, 2 both;
//! aisle fill 0 none, 1 solid, 2 stripes; flags as 0 or 1. The result is `[1, message]` when the sizes don't work, or
//! `[0, stripes, aisles, hatch, bumpers, symbols, numbers, stalls]`: each of the first five a Lines (a flat list of x, y pairs
//! and the number of points in each polyline), `numbers` a flat list of the places (x, y) of the stall numbers (empty unless
//! numbering), and `stalls` the count. The number texts are the TypeScript's.
//!
//! Bounds, the same in both bodies: the spaces are counted before the row is built (so a count of Infinity or of millions is
//! refused at once, as the TypeScript's pre-check), and aisles whose stripes would take more than MAX_HATCH lines are refused.

use crate::parking_shapes::{error, num};
use crate::polyline::{add, sub, Lines, P};
use rodeo_format::{js, Value};
use std::f64::consts::PI;

/// parkingShapes.ts's MAX_PARKING_STALLS
const MAX_STALLS: f64 = 2000.0;
/// parkingShapes.ts's BUMPER_BACK, BUMPER_LENGTH, BUMPER_THICK and HATCH_STEP
const BUMPER_BACK: f64 = 600.0;
const BUMPER_LENGTH: f64 = 0.7;
const BUMPER_THICK: f64 = 150.0;
const HATCH_STEP: f64 = 500.0;
/// the stripes across all the aisles, in about this many hatch lines
const MAX_HATCH: f64 = 200_000.0;

const MSG_SIZE: &str = "its spaces need a width and a length";
const MSG_SPACE: &str = "it needs a space";
const MSG_ACCESS_WIDTH: &str = "its accessible spaces need a width";
const MSG_AISLE_WIDTH: &str = "its aisles need a width";
const MSG_ANGLE: &str = "its Space Angle must be more than 0° and at most 90°";
const MSG_MANY: &str = "it can draw at most 2000 spaces";
const MSG_HATCH: &str = "The aisles are too long to stripe: set Aisle Fill to Solid, or shorter aisles.";

#[derive(Clone, Copy, PartialEq)]
enum Kind {
    Stall,
    Accessible,
    Aisle,
}

#[derive(Clone, Copy)]
struct Cell {
    kind: Kind,
    /// square to the stall
    width: f64,
    /// along the stall
    depth: f64,
}

struct Place {
    at: P,
    middle: P,
    up: P,
    kind: Kind,
    size: f64,
}

/// parkingShapes.ts's ParkingSpaces, read from the flat list.
struct Opts {
    style: u32,
    count: f64,
    width: f64,
    length: f64,
    angle: f64,
    angled: bool,
    accessible: f64,
    accessible_width: f64,
    accessible_at_end: bool,
    accessible_symbol: bool,
    aisles: bool,
    aisle_width: f64,
    aisle_side: u32,
    aisle_fill: u32,
    header: bool,
    start_stripe: bool,
    end_stripe: bool,
    numbering: bool,
    bumpers: bool,
}

fn flag(input: &Value, i: usize) -> Result<bool, String> {
    Ok(num(input, i)? != 0.0)
}

fn opts(input: &Value) -> Result<Opts, String> {
    Ok(Opts {
        style: num(input, 0)? as u32,
        count: num(input, 1)?,
        width: num(input, 2)?,
        length: num(input, 3)?,
        angle: num(input, 4)?,
        angled: flag(input, 5)?,
        accessible: num(input, 6)?,
        accessible_width: num(input, 7)?,
        accessible_at_end: flag(input, 8)?,
        accessible_symbol: flag(input, 9)?,
        aisles: flag(input, 10)?,
        aisle_width: num(input, 11)?,
        aisle_side: num(input, 12)? as u32,
        aisle_fill: num(input, 13)? as u32,
        header: flag(input, 14)?,
        start_stripe: flag(input, 15)?,
        end_stripe: flag(input, 16)?,
        numbering: flag(input, 17)?,
        bumpers: flag(input, 18)?,
    })
}

/// parkingShapes.ts's rowCells: the stalls and aisles of one row, its beginning first
fn row_cells(o: &Opts, n_std: usize, n_acc: usize) -> Vec<Cell> {
    let parallel = o.style == 2;
    // a parallel space's Length runs along the curb, and its Width (an accessible one's too) out from it
    let cell = |kind: Kind, width: f64| -> Cell {
        if parallel {
            if kind == Kind::Aisle {
                Cell { kind, width, depth: o.width }
            } else {
                Cell { kind, width: o.length, depth: width }
            }
        } else {
            Cell { kind, width, depth: o.length }
        }
    };
    let aisle = || -> Vec<Cell> {
        if o.aisles {
            vec![cell(Kind::Aisle, o.aisle_width)]
        } else {
            Vec::new()
        }
    };
    let mut access: Vec<Cell> = Vec::new();
    for _ in 0..n_acc {
        if o.aisle_side != 1 {
            access.extend(aisle());
        }
        access.push(cell(Kind::Accessible, o.accessible_width));
        if o.aisle_side != 0 {
            access.extend(aisle());
        }
    }
    let standard: Vec<Cell> = (0..n_std).map(|_| cell(Kind::Stall, o.width)).collect();
    if o.accessible_at_end {
        standard.into_iter().chain(access).collect()
    } else {
        access.into_iter().chain(standard).collect()
    }
}

fn flip(p: P) -> P {
    P { x: p.x, y: -p.y }
}

/// parkingShapes.ts's stroke: a polyline's two offsets, one side then the other reversed
fn stroke(path: &[P], w: f64) -> Vec<P> {
    let n = path.len();
    let side = |k: f64| -> Vec<P> {
        (0..n)
            .map(|i| {
                let q = path[i];
                let a = path[i.saturating_sub(1)];
                let b = path[(i + 1).min(n - 1)];
                let len = js::hypot2(b.x - a.x, b.y - a.y);
                let len = if len == 0.0 || len.is_nan() { 1.0 } else { len };
                P { x: q.x - (k * (b.y - a.y) * w) / (2.0 * len), y: q.y + (k * (b.x - a.x) * w) / (2.0 * len) }
            })
            .collect()
    };
    let mut out = side(1.0);
    let mut back = side(-1.0);
    back.reverse();
    out.extend(back);
    out
}

/// parkingShapes.ts's arc: n + 1 points of a circle from `from` to `to` degrees
fn arc(c: P, r: f64, from: f64, to: f64, n: usize) -> Vec<P> {
    (0..=n)
        .map(|i| {
            let a = ((from + ((to - from) * i as f64) / n as f64) * PI) / 180.0;
            P { x: c.x + r * js::cos(a), y: c.y + r * js::sin(a) }
        })
        .collect()
}

/// parkingShapes.ts's accessPieces: the international symbol of access, as filled pieces in a unit square
fn access_pieces() -> Vec<Vec<P>> {
    vec![
        arc(P { x: 0.4, y: 0.88 }, 0.09, 0.0, 345.0, 15),
        stroke(&[P { x: 0.4, y: 0.76 }, P { x: 0.45, y: 0.44 }, P { x: 0.72, y: 0.44 }, P { x: 0.86, y: 0.12 }, P { x: 0.98, y: 0.17 }], 0.085),
        stroke(&[P { x: 0.42, y: 0.63 }, P { x: 0.66, y: 0.63 }], 0.07),
        stroke(&arc(P { x: 0.4, y: 0.32 }, 0.27, 105.0, 345.0, 20), 0.07),
    ]
}

/// `both` in parkingShapes.ts: a double bay's flipped copies first, then the row itself
fn both(rows: Vec<Vec<P>>, double: bool) -> Vec<Vec<P>> {
    if !double {
        return rows;
    }
    let mut out: Vec<Vec<P>> = rows.iter().map(|r| r.iter().map(|p| flip(*p)).collect()).collect();
    out.extend(rows);
    out
}

fn lines_of(rows: &[Vec<P>]) -> Value {
    let mut l = Lines::default();
    for r in rows {
        l.push(r);
    }
    l.value()
}

fn plan(o: &Opts) -> Result<Value, &'static str> {
    if !(o.width > 0.0 && o.length > 0.0) {
        return Err(MSG_SIZE);
    }
    if !(o.count >= 0.0 && o.accessible >= 0.0) || o.count.floor() + o.accessible.floor() < 1.0 {
        return Err(MSG_SPACE);
    }
    if o.accessible > 0.0 && !(o.accessible_width > 0.0) {
        return Err(MSG_ACCESS_WIDTH);
    }
    if o.accessible > 0.0 && o.aisles && !(o.aisle_width > 0.0) {
        return Err(MSG_AISLE_WIDTH);
    }
    let parallel = o.style == 2;
    let double = o.style == 1;
    if !parallel && !(o.angle > 0.0 && o.angle <= 90.0) {
        return Err(MSG_ANGLE);
    }
    let mult = if double { 2.0 } else { 1.0 };
    // counted before the row is built: the row is never built for a count that can't be drawn
    if (o.count.floor() + o.accessible.floor()) * mult > MAX_STALLS {
        return Err(MSG_MANY);
    }
    let cells = row_cells(o, o.count.floor() as usize, o.accessible.floor() as usize);
    if cells.len() as f64 * mult > MAX_STALLS {
        return Err(MSG_MANY);
    }
    let a = if parallel { PI / 2.0 } else { (o.angle * PI) / 180.0 };
    let sin = js::sin(a);
    let cos = if js::cos(a).abs() < 1e-9 { 0.0 } else { js::cos(a) };
    let d = P { x: cos, y: -sin };
    let u = P { x: sin, y: cos };
    let angled = o.angled && !parallel;
    // an angled header's teeth meet the other row's at y = 0, instead of running through them
    let y = if angled && double {
        let widths: Vec<f64> = cells.iter().map(|c| c.width * cos).collect();
        -js::max_of(&widths)
    } else {
        0.0
    };
    let mut x = 0.0;
    let heads: Vec<P> = cells
        .iter()
        .map(|c| {
            let at = P { x, y };
            x += c.width / sin;
            at
        })
        .collect();
    let end = P { x, y };
    // where each stall's head reaches: the next one's divider, where the header's angled, or simply its neighbour
    let corner: Vec<P> = cells
        .iter()
        .enumerate()
        .map(|(i, c)| if angled { add(heads[i], u, c.width) } else { heads.get(i + 1).copied().unwrap_or(end) })
        .collect();
    let header: Vec<P> = if angled {
        let mut h = vec![heads[0]];
        for (i, c) in corner.iter().enumerate() {
            h.push(*c);
            if i + 1 < cells.len() {
                h.push(heads[i + 1]);
            }
        }
        h
    } else {
        vec![heads[0], end]
    };
    // the stripes across each aisle, refused before they are drawn when they would be too many
    if o.aisle_fill == 2 {
        let mut total = 0.0;
        for (i, c) in cells.iter().enumerate() {
            if c.kind == Kind::Aisle {
                let across = sub(corner[i], heads[i]);
                total += (js::hypot2(across.x, across.y) + c.depth) / HATCH_STEP + 1.0;
            }
        }
        if total > MAX_HATCH {
            return Err(MSG_HATCH);
        }
    }
    let mut stripes: Vec<Vec<P>> = Vec::new();
    let mut aisles: Vec<Vec<P>> = Vec::new();
    let mut hatch: Vec<Vec<P>> = Vec::new();
    let mut bumpers: Vec<Vec<P>> = Vec::new();
    let mut places: Vec<Place> = Vec::new();
    for (i, c) in cells.iter().enumerate() {
        let left = heads[i];
        let across = sub(corner[i], left);
        if i == 0 && o.start_stripe {
            stripes.push(vec![left, add(left, d, c.depth)]);
        }
        let last = i == cells.len() - 1;
        if !last {
            stripes.push(vec![corner[i], add(heads[i + 1], d, js::max(c.depth, cells[i + 1].depth))]);
        } else if o.end_stripe {
            stripes.push(vec![corner[i], add(corner[i], d, c.depth)]);
        }
        if c.kind == Kind::Aisle {
            aisles.push(vec![left, corner[i], add(corner[i], d, c.depth), add(left, d, c.depth)]);
            if o.aisle_fill == 2 {
                let w = js::hypot2(across.x, across.y);
                let mut k = HATCH_STEP;
                while k < w + c.depth {
                    let on = |s: f64, t: f64| add(add(left, across, s / w), d, t);
                    let s0 = js::min(k, w);
                    let t1 = js::min(k, c.depth);
                    hatch.push(vec![on(s0, k - s0), on(k - t1, t1)]);
                    k += HATCH_STEP;
                }
            }
            continue;
        }
        let middle = add(left, across, 0.5);
        places.push(Place {
            at: add(middle, d, 0.5 * c.depth),
            middle,
            up: P { x: -d.x, y: -d.y },
            kind: c.kind,
            size: js::min(c.width, c.depth),
        });
        if o.bumpers && !parallel {
            let half = (c.width * BUMPER_LENGTH) / 2.0;
            let thick = js::min(BUMPER_THICK, c.depth / 8.0) / 2.0;
            // clear of a straight header, however the stall leans
            let clear = if angled { 0.0 } else { (half * cos) / sin + thick };
            let back = add(middle, d, js::min(js::max(BUMPER_BACK, clear), c.depth / 2.0));
            let q = |s: f64, t: f64| add(add(back, u, s), d, t);
            bumpers.push(vec![q(-half, -thick), q(half, -thick), q(half, thick), q(-half, thick)]);
        }
    }
    let copies = |s: &Place| Place { at: flip(s.at), middle: flip(s.middle), up: flip(s.up), kind: s.kind, size: s.size };
    let places2: Vec<Place> = if double {
        let mut v: Vec<Place> = places.iter().map(copies).collect();
        v.extend(places);
        v
    } else {
        places
    };
    let mut stripe_out: Vec<Vec<P>> = Vec::new();
    if o.header {
        if angled && double {
            stripe_out.push(header.iter().map(|p| flip(*p)).collect());
        }
        stripe_out.push(header.clone());
    }
    stripe_out.extend(both(stripes, double));
    let mut symbols: Vec<Vec<P>> = Vec::new();
    if o.accessible_symbol {
        let pieces = access_pieces();
        for s in &places2 {
            if s.kind != Kind::Accessible {
                continue;
            }
            let size = 0.6 * s.size;
            let right = P { x: s.up.y, y: -s.up.x };
            for piece in &pieces {
                symbols.push(piece.iter().map(|q| add(add(s.at, right, (q.x - 0.5) * size), s.up, (q.y - 0.5) * size)).collect());
            }
        }
    }
    // a symbol takes a stall's middle, so its number goes further out
    let mut numbers: Vec<f64> = Vec::new();
    if o.numbering {
        for s in &places2 {
            let at = if o.accessible_symbol && s.kind == Kind::Accessible { add(s.at, s.up, -0.35 * s.size) } else { s.at };
            numbers.push(at.x);
            numbers.push(at.y);
        }
    }
    Ok(Value::Arr(vec![
        Value::Num(0.0),
        lines_of(&stripe_out),
        lines_of(&both(aisles, double)),
        lines_of(&both(hatch, double)),
        lines_of(&both(bumpers, double)),
        lines_of(&symbols),
        Value::F64s(numbers),
        Value::Num(places2.len() as f64),
    ]))
}

pub fn call(input: &Value) -> Result<Value, String> {
    let o = opts(input)?;
    Ok(match plan(&o) {
        Ok(v) => v,
        Err(msg) => error(msg),
    })
}
