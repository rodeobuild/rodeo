//! irrigationShapes.ts's drawing builders, step for step (the same float operations in the same order, trigonometry and
//! Math.round, Math.min and Math.max through js::, so the same values to the bit): op 1101 outlets, 1102 outletsAlong,
//! 1103 outletsArray, 1104 irrigationPipe, 1105 valve, 1106 pointOfConnection, 1107 controller, 1108 dripRows. Points cross
//! as flat lists (x, y pairs, or x, y, dir triples for outlets); the outlet's and the spacing's options as flat number
//! lists in the order irrigationShapes.ts writes them (enums as indices). The point-in-outline and distance helpers are
//! geom's, copied (geom.rs), as polyline.rs copies its own.
//!
//! The results: a drawing is `[outlines, lines, circles, filled]` (lists as `[flat, counts]`, circles as a flat list of
//! cx, cy, radius); the outlet lists and the pipe's arrow come back as flat triples or pairs; a message comes back as
//! `[1, message]` where the TypeScript returns one. The labels (texts) are added in TypeScript.

use crate::polyline::{dist, P};
use rodeo_format::{js, Value};

/// irrigationShapes.ts's MAX_OUTLETS: most outlets placed at once
const MAX_OUTLETS: f64 = 5000.0;
/// points round a full circle
const CIRCLE_STEPS: f64 = 48.0;
/// most drip rows in an area
const MAX_ROWS: f64 = 2000.0;

const TOO_MANY: &str = "Too many outlets to place: set a wider spacing.";

fn at(x: f64, y: f64) -> P {
    P { x, y }
}

/// Math.PI / 4 etc. are the constants as the engine has them
const PI: f64 = std::f64::consts::PI;

/// A list of polylines, kept as one flat list of x, y pairs and the number of points in each.
#[derive(Default)]
struct Lines {
    flat: Vec<f64>,
    counts: Vec<f64>,
}

impl Lines {
    fn push(&mut self, pts: &[P]) {
        for p in pts {
            self.flat.push(p.x);
            self.flat.push(p.y);
        }
        self.counts.push(pts.len() as f64);
    }

    fn value(&self) -> Value {
        Value::Arr(vec![Value::F64s(self.flat.clone()), Value::Nums(self.counts.clone())])
    }
}

/// A MarkerDrawing's geometry without its texts: outlines, lines, circles (a flat list of cx, cy, radius), filled.
#[derive(Default)]
struct Draft {
    outlines: Lines,
    lines: Lines,
    circles: Vec<f64>,
    filled: Lines,
}

impl Draft {
    fn circle(&mut self, c: P, r: f64) {
        self.circles.push(c.x);
        self.circles.push(c.y);
        self.circles.push(r);
    }

    fn value(&self) -> Value {
        Value::Arr(vec![self.outlines.value(), self.lines.value(), Value::F64s(self.circles.clone()), self.filled.value()])
    }
}

fn error(msg: &str) -> Value {
    Value::Arr(vec![Value::Num(1.0), Value::Str(msg.to_string())])
}

/// An outlet's options: type (0 spray, 1 rotor, 2 emitter), radius, arc, coverage, rotation (1 when it turns to coverage).
struct Outlet {
    kind: u32,
    radius: f64,
    arc: f64,
    coverage: bool,
    turns: bool,
}

fn outlet_of(n: &[f64]) -> Result<Outlet, String> {
    if n.len() != 5 {
        return Err("an outlet's options come as 5 numbers".into());
    }
    Ok(Outlet { kind: n[0] as u32, radius: n[1], arc: n[2], coverage: n[3] != 0.0, turns: n[4] != 0.0 })
}

/// A spacing's options: mode (0 overlap, 1 fixed, 2 fitDistance, 3 fitOverlap, 4 count), value and offset.
struct Spacing {
    mode: u32,
    value: f64,
    offset: f64,
}

fn spacing_of(n: &[f64]) -> Result<Spacing, String> {
    if n.len() != 3 {
        return Err("a spacing's options come as 3 numbers".into());
    }
    Ok(Spacing { mode: n[0] as u32, value: n[1], offset: n[2] })
}

/// spacingsOf overlapSpacing: the spacing an overlap % of the throw radius gives.
fn overlap_spacing(radius: f64, pct: f64) -> f64 {
    radius * (2.0 - pct / 100.0)
}

/// outlets(list, o, size): each outlet's symbol and, shown, its coverage.
fn outlets(list: &[(P, f64)], o: &Outlet, size: f64) -> Draft {
    let mut d = Draft::default();
    let full = o.arc >= 360.0;
    for &(c, dir) in list {
        let h = size / 2.0;
        if o.kind == 0 {
            let turn = if o.turns && !full { dir - PI / 4.0 } else { 0.0 };
            let mut sq = Vec::with_capacity(4);
            for i in 0..4 {
                let a = turn + PI / 4.0 + (i as f64 * PI) / 2.0;
                sq.push(at(c.x + h * std::f64::consts::SQRT_2 * js::cos(a), c.y + h * std::f64::consts::SQRT_2 * js::sin(a)));
            }
            d.outlines.push(&sq);
        } else if o.kind == 1 {
            d.circle(c, h);
        } else {
            let mut dot = Vec::with_capacity(12);
            for i in 0..12 {
                let a = (i as f64 * PI) / 6.0;
                dot.push(at(c.x + (h / 2.0) * js::cos(a), c.y + (h / 2.0) * js::sin(a)));
            }
            d.filled.push(&dot);
        }
        if !o.coverage || o.kind == 2 {
            continue;
        }
        if full {
            d.circle(c, o.radius);
        } else {
            let half = (o.arc * PI) / 360.0;
            let steps = js::max(2.0, ((o.arc / 360.0) * CIRCLE_STEPS).ceil());
            let n = steps as usize;
            let mut rim = vec![c];
            for i in 0..=n {
                let a = dir - half + (2.0 * half * i as f64) / steps;
                rim.push(at(c.x + o.radius * js::cos(a), c.y + o.radius * js::sin(a)));
            }
            d.outlines.push(&rim);
        }
    }
    d
}

/// stations(length, s, radius): where along a run outlets go, or a message.
fn stations(length: f64, s: &Spacing, radius: f64) -> Result<Vec<f64>, &'static str> {
    let gaps: f64;
    if s.mode == 0 || s.mode == 1 {
        let step = if s.mode == 1 { s.value } else { overlap_spacing(radius, s.value) };
        if length / step > MAX_OUTLETS {
            return Err(TOO_MANY);
        }
        let count = (length / step + 1e-9).floor() as usize + 1;
        return Ok((0..count).map(|i| i as f64 * step).collect());
    }
    if s.mode == 4 {
        if s.value == 1.0 {
            return Ok(vec![length / 2.0]);
        }
        gaps = s.value - 1.0;
    } else if s.mode == 2 {
        gaps = js::max(1.0, (length / s.value + 1e-9).floor());
    } else {
        gaps = js::max(1.0, (length / overlap_spacing(radius, s.value) - 1e-9).ceil());
    }
    if gaps + 1.0 > MAX_OUTLETS {
        return Err(TOO_MANY);
    }
    let n = gaps as usize + 1;
    Ok((0..n).map(|i| (length * i as f64) / gaps).collect())
}

/// outletsAlong(path, o, s): outlets along a path, each as (its place, its direction). Err: the message.
fn outlets_along(path: &[P], s: &Spacing, radius: f64) -> Result<Vec<(P, f64)>, &'static str> {
    let lens: Vec<f64> = (1..path.len()).map(|i| dist(path[i - 1], path[i])).collect();
    let mut total = 0.0;
    for &l in &lens {
        total += l;
    }
    if !(total > 0.0) {
        return Err("Click a longer path.");
    }
    let at0 = stations(total, s, radius)?;
    Ok(at0
        .into_iter()
        .map(|station| {
            let mut left = station;
            let mut i = 0usize;
            while i + 1 < lens.len() && left > lens[i] {
                left -= lens[i];
                i += 1;
            }
            let a = path[i];
            let b = path[i + 1];
            let u = if lens[i] > 0.0 { at((b.x - a.x) / lens[i], (b.y - a.y) / lens[i]) } else { at(1.0, 0.0) };
            let k = if lens[i] > 0.0 { js::min(left, lens[i]) } else { 0.0 };
            let dir = js::atan2(u.x, -u.y);
            (at(a.x + u.x * k - u.y * s.offset, a.y + u.y * k + u.x * s.offset), dir)
        })
        .collect())
}

/// outletsArray(outline, o, s, triangular): outlets in rows over the area an outline encloses.
fn outlets_array(outline: &[P], o: &Outlet, s: &Spacing, triangular: bool) -> Result<Vec<(P, f64)>, &'static str> {
    if outline.len() < 3 {
        return Err("Click at least three corners round the area.");
    }
    let xs: Vec<f64> = outline.iter().map(|p| p.x).collect();
    let ys: Vec<f64> = outline.iter().map(|p| p.y).collect();
    let x0 = js::min_of(&xs);
    let y0 = js::min_of(&ys);
    let w = js::max_of(&xs) - x0;
    let h = js::max_of(&ys) - y0;
    if !(w > 0.0 && h > 0.0) {
        return Err("Click corners round an area.");
    }
    let row = if triangular { 3f64.sqrt() / 2.0 } else { 1.0 };
    let sx: f64;
    let sy: f64;
    if s.mode == 0 || s.mode == 1 {
        sx = if s.mode == 1 { s.value } else { overlap_spacing(o.radius, s.value) };
        sy = sx * row;
    } else {
        let n = if s.mode == 4 {
            js::max(1.0, s.value - 1.0)
        } else if s.mode == 2 {
            js::max(1.0, (w / s.value + 1e-9).floor())
        } else {
            js::max(1.0, (w / overlap_spacing(o.radius, s.value) - 1e-9).ceil())
        };
        sx = w / n;
        sy = h / js::max(1.0, js::round(h / (sx * row)));
    }
    if (w / sx + 2.0) * (h / sy + 2.0) > MAX_OUTLETS * 4.0 {
        return Err(TOO_MANY);
    }
    let tol = js::min(sx, sy) * 1e-6;
    let mut list: Vec<(P, f64)> = Vec::new();
    let mut j = 0usize;
    while y0 + (j as f64) * sy <= y0 + h + tol {
        let shift = if triangular && j % 2 == 1 { sx / 2.0 } else { 0.0 };
        let mut i = 0usize;
        while x0 + shift + (i as f64) * sx <= x0 + w + tol {
            let p = at(x0 + shift + (i as f64) * sx, y0 + (j as f64) * sy);
            if point_in_polygon(p, outline) || dist_to_polyline(p, outline, true) <= tol * 1e3 {
                list.push((p, PI / 2.0));
            }
            if list.len() as f64 > MAX_OUTLETS {
                return Err(TOO_MANY);
            }
            i += 1;
        }
        j += 1;
    }
    if list.is_empty() {
        return Err("No outlets fit inside the area at this spacing.");
    }
    Ok(list)
}

/// irrigationPipe(path, p, size): the pipe's line, the flow arrow and where its label sits and its angle, or a message.
fn irrigation_pipe(path: &[P], flow: bool, size: f64) -> Result<(Draft, (P, f64)), &'static str> {
    if path.len() < 2 {
        return Err("Click at least two points for the pipe.");
    }
    let lens: Vec<f64> = (1..path.len()).map(|i| dist(path[i - 1], path[i])).collect();
    let mut total = 0.0;
    for &l in &lens {
        total += l;
    }
    if !(total > 0.0) {
        return Err("Click points apart for the pipe.");
    }
    let mut d = Draft::default();
    d.lines.push(path);
    let mut left = total / 2.0;
    let mut i = 0usize;
    while i + 1 < lens.len() && left > lens[i] {
        left -= lens[i];
        i += 1;
    }
    let u = if lens[i] > 0.0 { at((path[i + 1].x - path[i].x) / lens[i], (path[i + 1].y - path[i].y) / lens[i]) } else { at(1.0, 0.0) };
    let mid = at(path[i].x + u.x * left, path[i].y + u.y * left);
    if flow {
        let h = size;
        d.filled.push(&[
            at(mid.x + u.x * h, mid.y + u.y * h),
            at(mid.x - u.x * h - u.y * h * 0.5, mid.y - u.y * h + u.x * h * 0.5),
            at(mid.x - u.x * h + u.y * h * 0.5, mid.y - u.y * h - u.x * h * 0.5),
        ]);
    }
    // above the pipe, reading along it (left to right or upward): the label's place and angle (its text is TypeScript's)
    let mut angle = (js::atan2(u.y, u.x) * 180.0) / PI;
    if angle > 90.0 {
        angle -= 180.0;
    } else if angle <= -90.0 {
        angle += 180.0;
    }
    let up = at(-js::sin((angle * PI) / 180.0), js::cos((angle * PI) / 180.0));
    let along = at(js::cos((angle * PI) / 180.0), js::sin((angle * PI) / 180.0));
    let c = at(mid.x + up.x * size * 0.9 + along.x * size * 2.0, mid.y + up.y * size * 0.9 + along.y * size * 2.0);
    Ok((d, (c, angle)))
}

/// valve / pointOfConnection / controller: a symbol `size` across on the origin (the label is TypeScript's).
fn valve(size: f64) -> Draft {
    let mut d = Draft::default();
    let r = size / 2.0;
    d.circle(at(0.0, 0.0), r);
    d.lines.push(&[at(-1.6 * r, 0.0), at(1.6 * r, 0.0)]);
    d.lines.push(&[at(0.0, -r), at(0.0, r)]);
    let quarter = |from: f64| -> Vec<P> {
        let mut v = vec![at(0.0, 0.0)];
        for i in 0..7 {
            let a = ((from + 15.0 * i as f64) * PI) / 180.0;
            v.push(at(r * js::cos(a), r * js::sin(a)));
        }
        v
    };
    d.filled.push(&quarter(90.0));
    d.filled.push(&quarter(270.0));
    d
}

fn point_of_connection(size: f64) -> Draft {
    let mut d = Draft::default();
    let h = size / 2.0;
    d.lines.push(&[at(-h, 0.0), at(h, 0.0)]);
    for x in [-h / 4.0, h / 4.0] {
        d.outlines.push(&[at(x - h / 10.0, -h * 0.7), at(x + h / 10.0, -h * 0.7), at(x + h / 10.0, h * 0.7), at(x - h / 10.0, h * 0.7)]);
    }
    d
}

fn controller(size: f64) -> Draft {
    let mut d = Draft::default();
    let h = size / 2.0;
    d.filled.push(&[at(-h, h), at(h, h), at(0.0, 0.0)]);
    d.filled.push(&[at(0.0, 0.0), at(h, -h), at(-h, -h)]);
    d
}

/// dripRows(outline, spacing): the rows of drip line, or a message.
fn drip_rows(outline: &[P], spacing: f64) -> Result<Vec<Vec<P>>, &'static str> {
    if outline.len() < 3 {
        return Err("Click at least three corners round the drip area.");
    }
    if !(spacing > 0.0) {
        return Err("Set a Row Spacing over 0.");
    }
    let o = outline[0];
    let len = dist(o, outline[1]);
    if !(len > 0.0) {
        return Err("Click the drip area's first two corners apart.");
    }
    let u = at((outline[1].x - o.x) / len, (outline[1].y - o.y) / len);
    let n = at(-u.y, u.x);
    let along = |p: P| (p.x - o.x) * u.x + (p.y - o.y) * u.y;
    let vs: Vec<f64> = outline.iter().map(|p| (p.x - o.x) * n.x + (p.y - o.y) * n.y).collect();
    let lo = js::min_of(&vs);
    let hi = js::max_of(&vs);
    if !(hi - lo > 0.0) {
        return Err("Click corners round an area.");
    }
    if (hi - lo) / spacing > MAX_ROWS {
        return Err("Too many drip rows: set a wider Row Spacing.");
    }
    let point = |t: f64, v: f64| at(o.x + u.x * t + n.x * v, o.y + u.y * t + n.y * v);
    let count = js::max(1.0, ((hi - lo) / spacing + 1e-9).floor());
    let mut rows: Vec<Vec<P>> = Vec::new();
    let mut r = 0.0;
    while r < count {
        let v = lo + (hi - lo - (count - 1.0) * spacing) / 2.0 + r * spacing;
        // where the row's line crosses the outline, paired in order
        let mut ts: Vec<f64> = Vec::new();
        for i in 0..outline.len() {
            let k = (i + 1) % outline.len();
            if (vs[i] <= v) == (vs[k] <= v) {
                continue;
            }
            let f = (v - vs[i]) / (vs[k] - vs[i]);
            ts.push(along(outline[i]) + (along(outline[k]) - along(outline[i])) * f);
        }
        js::sort_by(&mut ts, |a, b| a - b);
        let mut i = 0;
        while i + 1 < ts.len() {
            if ts[i + 1] > ts[i] {
                rows.push(vec![point(ts[i], v), point(ts[i + 1], v)]);
            }
            i += 2;
        }
        r += 1.0;
    }
    if rows.is_empty() {
        return Err("No drip rows fit inside the area at this spacing.");
    }
    Ok(rows)
}

/// A flat list of x, y pairs as points.
fn pairs(v: &Value, what: &str) -> Result<Vec<P>, String> {
    let f = match v {
        Value::F64s(f) => f,
        _ => return Err(format!("{what} must be a Float64Array")),
    };
    if f.len() % 2 != 0 {
        return Err(format!("{what} come in pairs"));
    }
    if f.iter().any(|x| !x.is_finite()) {
        return Err(format!("{what} are not finite"));
    }
    Ok(f.chunks_exact(2).map(|c| at(c[0], c[1])).collect())
}

/// A flat list of x, y, dir triples as outlets.
fn triples(v: &Value) -> Result<Vec<(P, f64)>, String> {
    let f = match v {
        Value::F64s(f) => f,
        _ => return Err("the outlets must be a Float64Array".into()),
    };
    if f.len() % 3 != 0 {
        return Err("the outlets come in threes".into());
    }
    if f.iter().any(|x| !x.is_finite()) {
        return Err("an outlet is not finite".into());
    }
    Ok(f.chunks_exact(3).map(|c| (at(c[0], c[1]), c[2])).collect())
}

/// A flat list of numbers as the TypeScript passes an options list.
fn nums(v: &Value, what: &str) -> Result<Vec<f64>, String> {
    let n = v.nums().ok_or_else(|| format!("{what} is a number list"))?;
    if !n.iter().all(|x| x.is_finite()) {
        return Err(format!("{what} has a number that is not finite"));
    }
    Ok(n)
}

fn num(input: &Value, i: usize) -> Result<f64, String> {
    input.at(i).as_f64().ok_or_else(|| format!("argument {i} is a number"))
}

/// geom's clamp
fn clamp(v: f64, lo: f64, hi: f64) -> f64 {
    if v < lo {
        lo
    } else if v > hi {
        hi
    } else {
        v
    }
}

/// geom's distToSegment
fn dist_to_segment(p: P, a: P, b: P) -> f64 {
    let vx = b.x - a.x;
    let vy = b.y - a.y;
    let len2 = vx * vx + vy * vy;
    let t = if len2 > 0.0 { clamp(((p.x - a.x) * vx + (p.y - a.y) * vy) / len2, 0.0, 1.0) } else { 0.0 };
    js::hypot(&[a.x + vx * t - p.x, a.y + vy * t - p.y])
}

/// geom's distToPolyline: `closed` adds the segment back to the first point
fn dist_to_polyline(p: P, pts: &[P], closed: bool) -> f64 {
    if pts.is_empty() {
        return f64::INFINITY;
    }
    if pts.len() == 1 {
        return dist(p, pts[0]);
    }
    let mut best = f64::INFINITY;
    let last = pts.len() - 1;
    for i in 0..last {
        best = js::min(best, dist_to_segment(p, pts[i], pts[i + 1]));
    }
    if closed {
        best = js::min(best, dist_to_segment(p, pts[last], pts[0]));
    }
    best
}

/// geom's pointInPolygon: whether p is inside a ring
fn point_in_polygon(p: P, pts: &[P]) -> bool {
    let mut inside = false;
    let n = pts.len();
    let mut j = n.wrapping_sub(1);
    for i in 0..n {
        let a = pts[i];
        let b = pts[j];
        if (a.y > p.y) != (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x {
            inside = !inside;
        }
        j = i;
    }
    inside
}

/// A list of outlets (x, y, dir) as a flat list.
fn flat_outlets(list: &[(P, f64)]) -> Value {
    Value::F64s(list.iter().flat_map(|(p, d)| [p.x, p.y, *d]).collect())
}

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => {
            let list = triples(input.at(0))?;
            let o = outlet_of(&nums(input.at(1), "the outlet's options")?)?;
            let size = num(input, 2)?;
            Ok(outlets(&list, &o, size).value())
        }
        2 => {
            let path = pairs(input.at(0), "the path")?;
            let o = outlet_of(&nums(input.at(1), "the outlet's options")?)?;
            let s = spacing_of(&nums(input.at(2), "the spacing's options")?)?;
            Ok(match outlets_along(&path, &s, o.radius) {
                Ok(list) => Value::Arr(vec![Value::Num(0.0), flat_outlets(&list)]),
                Err(msg) => error(msg),
            })
        }
        3 => {
            let outline = pairs(input.at(0), "the outline")?;
            let o = outlet_of(&nums(input.at(1), "the outlet's options")?)?;
            let s = spacing_of(&nums(input.at(2), "the spacing's options")?)?;
            let triangular = num(input, 3)? != 0.0;
            Ok(match outlets_array(&outline, &o, &s, triangular) {
                Ok(list) => Value::Arr(vec![Value::Num(0.0), flat_outlets(&list)]),
                Err(msg) => error(msg),
            })
        }
        4 => {
            let path = pairs(input.at(0), "the path")?;
            let flow = num(input, 1)? != 0.0;
            let size = num(input, 2)?;
            Ok(match irrigation_pipe(&path, flow, size) {
                Ok((d, (c, angle))) => Value::Arr(vec![Value::Num(0.0), d.value(), Value::F64s(vec![c.x, c.y, angle])]),
                Err(msg) => error(msg),
            })
        }
        5 => Ok(valve(num(input, 0)?).value()),
        6 => Ok(point_of_connection(num(input, 0)?).value()),
        7 => Ok(controller(num(input, 0)?).value()),
        8 => {
            let outline = pairs(input.at(0), "the outline")?;
            let spacing = num(input, 1)?;
            Ok(match drip_rows(&outline, spacing) {
                Ok(rows) => {
                    let mut lines = Lines::default();
                    for r in &rows {
                        lines.push(r);
                    }
                    Value::Arr(vec![Value::Num(0.0), lines.value()])
                }
                Err(msg) => error(msg),
            })
        }
        _ => Err(format!("no irrigation operation {own}")),
    }
}
