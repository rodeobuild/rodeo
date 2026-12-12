//! lineTypes.ts (dashesOfLineType) and symbolLines.ts (symbolStyleOf, symbolUnit, laySymbols, pathOf and their helpers),
//! step for step (../../src/lineTypes.ts, ../../src/symbolLines.ts). A line type arrives as the attribute object the
//! module gives (attributes.rs: name, kind, scaled, period, segments, symbol {items, unread}); a symbol style as
//! symbolStyleOf gives it. Probes 242 (dashesOfLineType), 243 (symbolStyleOf), 244 (symbolUnit), 245 (laySymbols, with
//! its budget's `left` after the call), 246 (pathOf). Probe-only: laySymbols runs per path in the editor.

use rodeo_format::js;
use rodeo_format::{Obj, Value};

/// Most dash (or dot) and gap pairs one line type may hold: dashes.ts keeps five.
const MAX_PAIRS: usize = 5;
/// Lengths below this are the same point (the file's f64 values carry floating point noise).
const EPS: f64 = 1e-9;
/// Archicad's metres to the millimetres a model-scaled line type's lengths are in.
const METRES_TO_MM: f64 = 1000.0;
/// A dot on paper, in millimetres (0.01 inch).
const DOT_MM: f64 = 0.254;
/// Arcs are sampled every this many radians where they are cut at a line's end (2 degrees).
const SAMPLE: f64 = (2.0 * std::f64::consts::PI) / 180.0;

fn num(v: &Value) -> f64 {
    v.as_f64().unwrap_or(f64::NAN)
}

/// A pattern's entries as dashes.ts reads them: it starts on a dash, and a gap where the period ends and the next begins is
/// one gap (dashes.ts turns the pattern to its first dash but does not join two gaps that meet there).
fn start_on_dash(dashes: Vec<f64>) -> Vec<f64> {
    let first = dashes.iter().position(|v| *v >= 0.0);
    let mut out = match first {
        None => return dashes,
        Some(f) => {
            let mut o = dashes[f..].to_vec();
            o.extend_from_slice(&dashes[..f]);
            o
        }
    };
    let n = out.len();
    if n > 1 && out[n - 1] < 0.0 && out[n - 2] < 0.0 {
        out[n - 2] += out[n - 1];
        out.pop();
    }
    out
}

/// The dash pattern of runs (start and length within one period), and how many dash or dot runs it has.
fn pattern_of_runs(runs: &[(f64, f64)], period: f64) -> Option<(Vec<f64>, usize)> {
    if !(period > EPS) {
        return None;
    }
    // a run's start folded into one period, its length clipped to the period; a run that reaches the period's end goes on
    // from its start, so it is cut in two; a negative length is no run
    let mut folded: Vec<(f64, f64)> = Vec::new();
    for &(rs, rl) in runs {
        if !(rs.is_finite() && rl.is_finite() && rl >= 0.0) {
            continue;
        }
        let start = ((rs % period) + period) % period;
        let len = js::min(rl, period);
        if start + len <= period {
            folded.push((start, start + len));
        } else {
            folded.push((start, period));
            folded.push((0.0, start + len - period));
        }
    }
    js::sort_by(&mut folded, |a, b| a.0 - b.0);
    // runs that overlap are one run, and a dot inside a dash is part of it
    let mut merged: Vec<(f64, f64)> = Vec::new();
    for f in folded {
        if let Some(last) = merged.last_mut() {
            if f.0 <= last.1 + EPS {
                last.1 = js::max(last.1, f.1);
                continue;
            }
        }
        merged.push(f);
    }
    // walk the period: a gap before each run that starts after the cursor, then the run (a dot when it has no length)
    let mut dashes: Vec<f64> = Vec::new();
    let mut cursor = 0.0;
    for m in &merged {
        if m.0 > cursor + EPS {
            dashes.push(-(m.0 - cursor));
        }
        let len = m.1 - m.0;
        dashes.push(if len > EPS { len } else { 0.0 });
        cursor = m.1;
    }
    if period - cursor > EPS {
        dashes.push(-(period - cursor));
    }
    Some((start_on_dash(dashes), merged.len()))
}

/// dashesOfLineType: what one line type draws as (see lineTypes.ts). `symbols` says a symbol type's symbols are left out.
pub fn dashes_of_line_type(t: &Value) -> Value {
    let kind = t.get("kind").as_str().unwrap_or("");
    let symbols = kind == "symbol";
    let solid = |because: Option<&str>| {
        Value::from(
            Obj::new()
                .set("line", Value::Null)
                .set("symbols", symbols)
                .set("solidBecause", because.map(|s| Value::Str(s.to_string())).unwrap_or(Value::Null)),
        )
    };
    if kind == "solid" {
        return Value::from(Obj::new().set("line", Value::Null).set("symbols", false).set("solidBecause", Value::Null));
    }
    let scaled = t.get("scaled").as_bool().unwrap_or(false);
    let unit = if scaled { METRES_TO_MM } else { 1.0 };
    let runs: Vec<(f64, f64)> = if kind == "dashed" {
        t.get("segments").as_arr().unwrap_or(&[]).iter().map(|s| (num(s.get("start")) * unit, num(s.get("length")) * unit)).collect()
    } else {
        let items = t.get("symbol").get("items");
        items
            .as_arr()
            .unwrap_or(&[])
            .iter()
            .filter(|i| i.get("kind").as_str() == Some("run"))
            .map(|i| (num(i.get("start")) * unit, num(i.get("length")) * unit))
            .collect()
    };
    if symbols && runs.is_empty() {
        return solid(Some("symbols only"));
    }
    let period = num(t.get("period")) * unit;
    let (dashes, pairs) = match pattern_of_runs(&runs, period) {
        Some(p) => p,
        None => return solid(Some("no dash")),
    };
    if pairs > MAX_PAIRS {
        return solid(Some("too many dashes"));
    }
    // a pattern with no gap is one dash over the whole period: solid
    if !dashes.iter().any(|v| *v < 0.0) {
        return solid(None);
    }
    let name = t.get("name").clone();
    // dots only: a fixed line type's dots take the shared dot length, taken out of the gap so the period stays the same;
    // a scaled one's would need the view scale, so it is solid
    if !dashes.iter().any(|v| *v > 0.0) {
        if scaled {
            return solid(Some("no dash"));
        }
        let dots = dashes.iter().filter(|v| **v == 0.0).count();
        let mut out: Vec<f64> = dashes.iter().map(|&v| if v == 0.0 { DOT_MM } else { v }).collect();
        if let Some(gap) = out.iter().position(|v| *v < 0.0) {
            out[gap] = js::min(-1e-6, out[gap] + dots as f64 * DOT_MM);
        }
        return line_result(name, out, false, symbols);
    }
    line_result(name, dashes, scaled, symbols)
}

fn line_result(name: Value, dashes: Vec<f64>, scaled: bool, symbols: bool) -> Value {
    let line = Obj::new().set("name", name).set("dashes", Value::Nums(dashes)).set("scaled", scaled);
    Value::from(Obj::new().set("line", Value::from(line)).set("symbols", symbols).set("solidBecause", Value::Null))
}

// ---- symbols ------------------------------------------------------------------------------------

/// A symbol's drawn piece in the symbol's own frame (segment, circle or arc).
#[derive(Clone, Copy)]
enum Piece {
    Segment { from: (f64, f64), to: (f64, f64) },
    Circle { centre: (f64, f64), radius: f64 },
    Arc { centre: (f64, f64), radius: f64, from: f64, to: f64 },
}

/// symbolStyleOf's style, read back from its object.
pub struct Style {
    period: f64,
    scaled: bool,
    pieces: Vec<Piece>,
}

fn point_of(v: &Value) -> (f64, f64) {
    (num(v.get("x")), num(v.get("y")))
}

fn piece_of(v: &Value) -> Option<Piece> {
    Some(match v.get("kind").as_str()? {
        "segment" => Piece::Segment { from: point_of(v.get("from")), to: point_of(v.get("to")) },
        "circle" => Piece::Circle { centre: point_of(v.get("centre")), radius: num(v.get("radius")) },
        "arc" => Piece::Arc { centre: point_of(v.get("centre")), radius: num(v.get("radius")), from: num(v.get("from")), to: num(v.get("to")) },
        _ => return None,
    })
}

/// symbolStyleOf: the symbol of a symbol line type, or null for a solid or dashed type (and a symbol type that doesn't read).
pub fn symbol_style_of(t: &Value) -> Value {
    if t.get("kind").as_str() != Some("symbol") || matches!(t.get("symbol"), Value::Null | Value::Undefined) {
        return Value::Null;
    }
    let symbol = t.get("symbol");
    let items = symbol.get("items").as_arr().unwrap_or(&[]);
    let pieces: Vec<Value> = items.iter().filter(|i| i.get("kind").as_str() != Some("run")).cloned().collect();
    let alone = !items.iter().any(|i| i.get("kind").as_str() == Some("run"));
    Value::from(
        Obj::new()
            .set("period", t.get("period").clone())
            .set("scaled", t.get("scaled").clone())
            .set("pieces", Value::Arr(pieces))
            .set("alone", alone)
            .set("unread", symbol.get("unread").clone()),
    )
}

/// symbolUnit: the millimetres a symbol unit is: the plan's scale for a fixed type, 1000 for a scaled one.
pub fn symbol_unit(style: &Value, paper_scale: f64) -> f64 {
    if style.get("scaled").as_bool() == Some(true) {
        1000.0
    } else {
        paper_scale
    }
}

pub fn style_of(v: &Value) -> Style {
    let pieces = v.get("pieces").as_arr().unwrap_or(&[]).iter().filter_map(piece_of).collect();
    Style { period: num(v.get("period")), scaled: v.get("scaled").as_bool() == Some(true), pieces }
}

#[derive(Clone, Copy)]
struct Frame {
    origin: (f64, f64),
    /// the line's unit direction at the period's start
    t: (f64, f64),
    /// model millimetres per symbol unit
    unit: f64,
}

/// A symbol-frame point in model millimetres: x along the line's direction, y to its left.
fn to_model(f: &Frame, p: (f64, f64)) -> (f64, f64) {
    (f.origin.0 + (f.t.0 * p.0 - f.t.1 * p.1) * f.unit, f.origin.1 + (f.t.1 * p.0 + f.t.0 * p.1) * f.unit)
}

fn pt(p: (f64, f64)) -> Value {
    Value::from(Obj::new().set("x", p.0).set("y", p.1))
}

/// A piece moved along the period by `dx` symbol units.
fn shifted(piece: Piece, dx: f64) -> Piece {
    match piece {
        Piece::Segment { from, to } => Piece::Segment { from: (from.0 + dx, from.1), to: (to.0 + dx, to.1) },
        Piece::Circle { centre, radius } => Piece::Circle { centre: (centre.0 + dx, centre.1), radius },
        Piece::Arc { centre, radius, from, to } => Piece::Arc { centre: (centre.0 + dx, centre.1), radius, from, to },
    }
}

/// The counter-clockwise sweep from one angle to another, in radians (0 when they are the same angle).
fn sweep_of(from: f64, to: f64) -> f64 {
    let two_pi = 2.0 * std::f64::consts::PI;
    let d = ((to - from) % two_pi + two_pi) % two_pi;
    if d < EPS {
        0.0
    } else {
        d
    }
}

/// An arc piece as a drawn arc: its start turned with the line, in degrees, and its sweep (counter-clockwise).
fn arc_of(f: &Frame, centre: (f64, f64), radius: f64, from: f64, sweep: f64) -> Value {
    let turn = js::atan2(f.t.1, f.t.0);
    let start = (((from + turn) * 180.0) / std::f64::consts::PI) % 360.0;
    Value::from(
        Obj::new()
            .set("kind", "arc")
            .set("center", pt(to_model(f, centre)))
            .set("radius", radius * f.unit)
            .set("startAngle", if start < 0.0 { start + 360.0 } else { start })
            .set("sweepAngle", (sweep * 180.0) / std::f64::consts::PI),
    )
}

/// The parts of an open path (in symbol units) that lie at x <= remain: each run of inside points, the crossing points
/// added where the path leaves or enters that side.
fn clip_runs(pts: &[(f64, f64)], remain: f64) -> Vec<Vec<(f64, f64)>> {
    // an empty path has no piece to cut (a NaN angle can leave one): none is drawn
    if pts.is_empty() {
        return Vec::new();
    }
    let inside = |p: (f64, f64)| p.0 <= remain + EPS;
    let cross = |q: (f64, f64), p: (f64, f64)| {
        let u = (remain - q.0) / (p.0 - q.0);
        (remain, q.1 + (p.1 - q.1) * u)
    };
    let mut runs: Vec<Vec<(f64, f64)>> = Vec::new();
    let mut cur: Option<Vec<(f64, f64)>> = if inside(pts[0]) { Some(vec![pts[0]]) } else { None };
    for i in 1..pts.len() {
        let q = pts[i - 1];
        let p = pts[i];
        let (qi, pi) = (inside(q), inside(p));
        if qi && pi {
            if let Some(c) = cur.as_mut() {
                c.push(p);
            }
        } else if qi {
            if let Some(c) = cur.as_mut() {
                c.push(cross(q, p));
            }
            if let Some(c) = cur.take() {
                runs.push(c);
            }
        } else if pi {
            cur = Some(vec![cross(q, p), p]);
        }
    }
    if let Some(c) = cur {
        runs.push(c);
    }
    runs
}

/// An arc or circle cut at the line's end: sampled in the symbol's frame, cut there, and drawn as open polygons.
fn sampled_runs(centre: (f64, f64), radius: f64, from: f64, sweep: f64, f: &Frame, remain: f64) -> Vec<Value> {
    let n = js::max(4.0, (sweep / SAMPLE).ceil());
    let mut pts: Vec<(f64, f64)> = Vec::new();
    let mut k = 0.0;
    while k <= n {
        let phi = from + (sweep * k) / n;
        pts.push((centre.0 + radius * js::cos(phi), centre.1 + radius * js::sin(phi)));
        k += 1.0;
    }
    clip_runs(&pts, remain)
        .into_iter()
        .filter(|run| run.len() >= 2)
        .map(|run| {
            let points: Vec<Value> = run.iter().map(|&p| pt(to_model(f, p))).collect();
            Value::from(Obj::new().set("kind", "polygon").set("points", Value::Arr(points)).set("closed", false))
        })
        .collect()
}

/// A piece of one period in model millimetres: a straight piece, an arc or circle, or a polygon where the line's end cuts it.
fn place_piece(piece: Piece, f: &Frame, remain: f64) -> Vec<Value> {
    match piece {
        Piece::Segment { from, to } => clip_runs(&[from, to], remain)
            .into_iter()
            .filter(|run| run.len() == 2)
            .map(|run| Value::from(Obj::new().set("kind", "line").set("a", pt(to_model(f, run[0]))).set("b", pt(to_model(f, run[1])))))
            .collect(),
        Piece::Arc { centre, radius, from, to } => {
            let sweep = sweep_of(from, to);
            if sweep <= 0.0 {
                return Vec::new();
            }
            if centre.0 + radius <= remain + EPS {
                return vec![arc_of(f, centre, radius, from, sweep)];
            }
            sampled_runs(centre, radius, from, sweep, f, remain)
        }
        Piece::Circle { centre, radius } => {
            if centre.0 + radius <= remain + EPS {
                return vec![Value::from(
                    Obj::new().set("kind", "arc").set("center", pt(to_model(f, centre))).set("radius", radius * f.unit).set("startAngle", 0.0).set("sweepAngle", 360.0),
                )];
            }
            sampled_runs(centre, radius, 0.0, 2.0 * std::f64::consts::PI, f, remain)
        }
    }
}

/// laySymbols: the symbols along `path` (model millimetres), one copy of the pieces per period from the path's start.
/// `budget` is the pieces the import may still make: it is taken down by what is made, and a period that would pass it
/// is not made (`over_budget`). Gives the shapes, the periods, and whether the budget ran out.
pub fn lay_symbols(path: &[(f64, f64)], style: &Style, unit: f64, budget: &mut f64) -> (Vec<Value>, usize, bool) {
    let empty = (Vec::new(), 0usize, false);
    if style.pieces.is_empty() || !(style.period > 0.0) || !(unit > 0.0) {
        return empty;
    }
    // the path without repeated points, and its length at each point
    let mut pts: Vec<(f64, f64)> = Vec::new();
    for &p in path {
        let keep = match pts.last() {
            None => true,
            Some(&l) => js::hypot2(p.0 - l.0, p.1 - l.1) > EPS,
        };
        if keep {
            pts.push(p);
        }
    }
    if pts.len() < 2 {
        return empty;
    }
    let mut cum: Vec<f64> = vec![0.0];
    for i in 1..pts.len() {
        let prev = cum[i - 1];
        cum.push(prev + js::hypot2(pts[i].0 - pts[i - 1].0, pts[i].1 - pts[i - 1].1));
    }
    let total = cum[cum.len() - 1];
    let period = style.period * unit;
    // the frame at a distance along the path: the point there and its segment's direction
    let frame_at = |dist: f64| -> Frame {
        let d = js::min(js::max(dist, 0.0), total);
        let mut lo = 0usize;
        let mut hi = cum.len() - 2;
        while lo < hi {
            let mid = (lo + hi + 1) >> 1;
            if cum[mid] <= d {
                lo = mid;
            } else {
                hi = mid - 1;
            }
        }
        let a = pts[lo];
        let b = pts[lo + 1];
        let len = cum[lo + 1] - cum[lo];
        let t = ((b.0 - a.0) / len, (b.1 - a.1) / len);
        Frame { origin: (a.0 + t.0 * (d - cum[lo]), a.1 + t.1 * (d - cum[lo])), t, unit }
    };
    // each piece's middle along the period, in symbol units, and the piece shifted so that its middle is at x 0
    let placed: Vec<(f64, Piece)> = style
        .pieces
        .iter()
        .map(|&piece| {
            let mid = match piece {
                Piece::Segment { from, to } => (from.0 + to.0) / 2.0,
                Piece::Circle { centre, .. } | Piece::Arc { centre, .. } => centre.0,
            };
            (mid, shifted(piece, -mid))
        })
        .collect();
    let mut shapes: Vec<Value> = Vec::new();
    let mut periods = 0usize;
    let mut over = false;
    let mut s = 0.0;
    while s < total - EPS {
        if *budget < style.pieces.len() as f64 {
            over = true;
            break;
        }
        *budget -= style.pieces.len() as f64;
        periods += 1;
        for &(mid, piece) in &placed {
            // a piece whose middle falls past the line's end is placed from the end, moved on by the rest
            let at = s + mid * unit;
            let d = js::min(at, total);
            let on = shifted(piece, (at - d) / unit);
            // the symbol units left between the frame's point and the line's end
            shapes.extend(place_piece(on, &frame_at(d), (total - d) / unit));
        }
        s += period;
    }
    let _ = style.scaled;
    (shapes, periods, over)
}

/// pathOf: the points of a drawn shape as a path along which symbols are laid (a line's two ends, an arc's sampled points,
/// a polygon's points, closed by its first point when closed); null for a shape with no such path.
pub fn path_of(shape: &Value) -> Value {
    match shape.get("kind").as_str() {
        Some("line") => Value::Arr(vec![shape.get("a").clone(), shape.get("b").clone()]),
        Some("polygon") => {
            let points = shape.get("points").as_arr().unwrap_or(&[]);
            if shape.get("closed").as_bool() == Some(true) && !points.is_empty() {
                let mut out = points.to_vec();
                out.push(points[0].clone());
                Value::Arr(out)
            } else {
                Value::Arr(points.to_vec())
            }
        }
        Some("arc") => {
            let ry = match shape.get("radiusY") {
                Value::Null | Value::Undefined => num(shape.get("radius")),
                v => num(v),
            };
            let radius = num(shape.get("radius"));
            let (cx, cy) = point_of(shape.get("center"));
            let sweep_angle = num(shape.get("sweepAngle"));
            let sweep = (sweep_angle * std::f64::consts::PI) / 180.0;
            let from = (num(shape.get("startAngle")) * std::f64::consts::PI) / 180.0;
            let n = js::max(8.0, (sweep_angle.abs() / 2.0).ceil());
            let mut out: Vec<Value> = Vec::new();
            let mut k = 0.0;
            while k <= n {
                let phi = from + (sweep * k) / n;
                out.push(pt((cx + radius * js::cos(phi), cy + ry * js::sin(phi))));
                k += 1.0;
            }
            Value::Arr(out)
        }
        _ => Value::Null,
    }
}

/// The probes (240 to 246 belong to drafting.rs and these): 242 dashesOfLineType(t), 243 symbolStyleOf(t),
/// 244 symbolUnit([style, paperScale]), 245 laySymbols([path, style, unit, budget]) → {shapes, periods, overBudget, left},
/// 246 pathOf(shape).
pub fn probe(op: u32, input: &Value) -> Result<Value, String> {
    Ok(match op {
        242 => dashes_of_line_type(input),
        243 => symbol_style_of(input),
        244 => Value::Num(symbol_unit(input.at(0), num(input.at(1)))),
        245 => {
            let path: Vec<(f64, f64)> = input.at(0).as_arr().unwrap_or(&[]).iter().map(point_of).collect();
            let style = style_of(input.at(1));
            let unit = num(input.at(2));
            let mut left = num(input.at(3).get("left"));
            let (shapes, periods, over) = lay_symbols(&path, &style, unit, &mut left);
            Value::from(Obj::new().set("shapes", Value::Arr(shapes)).set("periods", periods as f64).set("overBudget", over).set("left", left))
        }
        246 => path_of(input),
        _ => return Err(format!("no line type probe {op}")),
    })
}
