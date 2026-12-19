//! rhinoAnnotation.ts in Rust: Rhino's annotation objects as 2D linework and text in plan (displayMmOf, linearShapes,
//! radialShapes, angularShapes, ordinateShapes, leaderShapes), step for step as the TypeScript. The shapes are NewShape
//! objects with their keys in the TypeScript's order; a key the TypeScript sets to undefined (a text's angle) is set to
//! undefined here.

use rodeo_format::{js, Obj, Value};

type V2 = [f64; 2];

/// Millimetres in one display unit, by the length display's index (rhino3dm's LengthDisplay order); None for the model's units.
const DISPLAY_MM: [Option<f64>; 10] = [
    None,
    Some(1.0),
    Some(10.0),
    Some(1000.0),
    Some(1000000.0),
    Some(25.4),
    Some(25.4),
    Some(304.8),
    Some(304.8),
    Some(1609344.0),
];
const DECIMALS: u32 = 2;
const ANGLE_DECIMALS: u32 = 1;
const EPS: f64 = 1e-9;
const ARROW_HALF_WIDTH: f64 = 1.0 / 6.0;
const LEFT: f64 = 1.0;
const CENTRE: f64 = 2.0;
const RIGHT: f64 = 3.0;
const CENTRE_V: f64 = 3.0;
const BASELINE_V: f64 = 4.0;

/// The dimension style's values (the TypeScript's AnnotationStyle).
pub struct Style {
    pub arrow: f64,
    pub extension_offset: f64,
    pub extension_extension: f64,
    pub text_height: f64,
    pub text_gap: f64,
    pub leader_arrow: f64,
    pub landing: f64,
    pub has_landing: bool,
    pub file_mm: f64,
    pub display_mm: Option<f64>,
    pub length_factor: f64,
}

impl Style {
    pub fn of(v: &Value) -> Style {
        let n = |k: &str| v.get(k).as_f64().unwrap_or(f64::NAN);
        Style {
            arrow: n("arrow"),
            extension_offset: n("extensionOffset"),
            extension_extension: n("extensionExtension"),
            text_height: n("textHeight"),
            text_gap: n("textGap"),
            leader_arrow: n("leaderArrow"),
            landing: n("landing"),
            has_landing: matches!(v.get("hasLanding"), Value::Bool(true)),
            file_mm: n("fileMm"),
            display_mm: v.get("displayMm").as_f64(),
            length_factor: n("lengthFactor"),
        }
    }
}

/// Output: the millimetres per file unit, and the shapes so far.
struct Out {
    mm: f64,
    shapes: Vec<Value>,
}

/// A point in the file's units, read from {X, Y} (finite numbers), or None.
fn flat(p: &Value) -> Option<V2> {
    let x = p.get("X").as_f64()?;
    let y = p.get("Y").as_f64()?;
    if x.is_finite() && y.is_finite() {
        Some([x, y])
    } else {
        None
    }
}

fn sub(a: V2, b: V2) -> V2 {
    [a[0] - b[0], a[1] - b[1]]
}
fn add(a: V2, b: V2) -> V2 {
    [a[0] + b[0], a[1] + b[1]]
}
fn mul(a: V2, k: f64) -> V2 {
    [a[0] * k, a[1] * k]
}
fn dot(a: V2, b: V2) -> f64 {
    a[0] * b[0] + a[1] * b[1]
}
fn len(a: V2) -> f64 {
    js::hypot2(a[0], a[1])
}
/// The unit vector along `a`, or [0, 0] when it is too short to have a direction.
fn unit(a: V2) -> V2 {
    let l = len(a);
    if l > EPS {
        [a[0] / l, a[1] / l]
    } else {
        [0.0, 0.0]
    }
}
/// A vector turned a quarter turn counter-clockwise.
fn perp(a: V2) -> V2 {
    [-a[1], a[0]]
}
fn same(a: V2, b: V2) -> bool {
    len(sub(a, b)) <= EPS
}

fn pt(out: &Out, p: V2) -> Value {
    Obj::new().set("x", p[0] * out.mm).set("y", p[1] * out.mm).into()
}

fn line(out: &mut Out, a: V2, b: V2) {
    if same(a, b) {
        return;
    }
    let shape: Value = Obj::new().set("kind", "line").set("a", pt(out, a)).set("b", pt(out, b)).into();
    out.shapes.push(shape);
}

fn polyline(out: &mut Out, points: &[V2]) {
    let mut p: Vec<V2> = Vec::new();
    for (i, &q) in points.iter().enumerate() {
        if i == 0 || !same(q, points[i - 1]) {
            p.push(q);
        }
    }
    if p.len() < 2 {
        return;
    }
    let pts = Value::Arr(p.iter().map(|&q| pt(out, q)).collect());
    out.shapes.push(Obj::new().set("kind", "polyline").set("points", pts).set("closed", false).into());
}

/// A filled arrowhead: its tip on `tip` and its body running from there in direction `into`, `length` long.
fn arrowhead(out: &mut Out, tip: V2, into: V2, length: f64) {
    if length <= EPS || len(into) < EPS {
        return;
    }
    let base = add(tip, mul(into, length));
    let half = mul(perp(into), length * ARROW_HALF_WIDTH);
    let corners = [tip, add(base, half), sub(base, half)];
    let pts = Value::Arr(corners.iter().map(|&q| pt(out, q)).collect());
    out.shapes.push(Obj::new().set("kind", "polygon").set("points", pts).set("closed", true).into());
}

/// A value to fixed decimals, with the sign of zero dropped (-0.00 reads 0.00).
fn fixed(v: f64, decimals: u32) -> String {
    let limit = 0.5 * js::pow(10.0, -(decimals as f64));
    let x = if v.abs() < limit { 0.0 } else { v };
    js::to_fixed(x, decimals)
}

/// The text's measured value, in the length display's units, as written.
fn measured(value: f64, style: &Style) -> String {
    let scaled = (value * style.length_factor * style.file_mm) / style.display_mm.unwrap_or(style.file_mm);
    fixed(scaled, DECIMALS)
}

/// A dimension's text: its own text when the file gives one (with "<>" for the measurement), else the measurement.
fn text_of(own: &str, value: &str, prefix: &str, suffix: &str) -> String {
    if !own.is_empty() {
        if own.contains("<>") {
            own.replace("<>", &format!("{prefix}{value}{suffix}"))
        } else {
            own.to_string()
        }
    } else {
        format!("{prefix}{value}{suffix}")
    }
}

/// A text turned along its line, above it (or below when the line runs the other way, so it reads from the right).
#[allow(clippy::too_many_arguments)]
fn place_text(out: &mut Out, text: &str, at: V2, dir: V2, gap: f64, height: f64, side_up: V2) {
    if text.is_empty() {
        return;
    }
    // a text reads left to right: when its line runs leftwards, it is turned about and sits on the far side
    let flip = dir[0] < -EPS || (dir[0].abs() <= EPS && dir[1] < 0.0);
    let d = if flip { [-dir[0], -dir[1]] } else { dir };
    let angle = (js::atan2(d[1], d[0]) * 180.0) / std::f64::consts::PI;
    let side = if flip { mul(side_up, -1.0) } else { side_up };
    let anchor = add(at, mul(side, gap));
    let angle_v = if angle.abs() < EPS { Value::Undefined } else { Value::Num(angle) };
    let shape: Value = Obj::new()
        .set("kind", "text")
        .set("at", pt(out, anchor))
        .set("text", text)
        .set("height", height * out.mm)
        .set("hAlign", CENTRE)
        .set("vAlign", BASELINE_V)
        .set("angle", angle_v)
        .into();
    out.shapes.push(shape);
}

/// A text that is not turned: its left end (or right when `right`) on `at`, its baseline above `at`.
fn place_label(out: &mut Out, text: &str, at: V2, right: bool, height: f64) {
    if text.is_empty() {
        return;
    }
    let shape: Value = Obj::new()
        .set("kind", "text")
        .set("at", pt(out, at))
        .set("text", text)
        .set("height", height * out.mm)
        .set("hAlign", if right { RIGHT } else { LEFT })
        .set("vAlign", BASELINE_V)
        .into();
    out.shapes.push(shape);
}

/// A linear or aligned dimension (the extension lines, the dimension line with its arrowheads, the measured distance).
pub fn linear_shapes(p: &Value, plane_x: V2, plane_y: V2, style: &Style, mm: f64, own: &str) -> Vec<Value> {
    let mut out = Out { mm, shapes: Vec::new() };
    let (d1, d2) = match (flat(p.get("defpt1")), flat(p.get("defpt2"))) {
        (Some(a), Some(b)) => (a, b),
        _ => return Vec::new(),
    };
    let x = unit(plane_x);
    let y = unit(plane_y);
    if len(x) < EPS || len(y) < EPS {
        return Vec::new();
    }
    let s = (style.arrow, style.extension_offset, style.extension_extension, style.text_height, style.text_gap);
    let ref_pt = flat(p.get("dimline")).or_else(|| flat(p.get("arrowpt1"))).unwrap_or(d1);
    // how far the dimension line is from the measured points, across the dimension
    let off = dot(sub(ref_pt, d1), y);
    if off.abs() > EPS {
        let sg = js::sign(off);
        for d in [d1, d2] {
            line(&mut out, add(d, mul(y, sg * s.1)), add(d, mul(y, off + sg * s.2)));
        }
    }
    let a1 = flat(p.get("arrowpt1")).unwrap_or_else(|| add(d1, mul(y, off)));
    let a2 = flat(p.get("arrowpt2")).unwrap_or_else(|| add(d2, mul(y, off)));
    line(&mut out, a1, a2);
    arrowhead(&mut out, a1, unit(sub(a2, a1)), s.0);
    arrowhead(&mut out, a2, unit(sub(a1, a2)), s.0);
    let text = text_of(own, &measured(dot(sub(d2, d1), x), style), "", "");
    let at = flat(p.get("textpt")).unwrap_or_else(|| mul(add(a1, a2), 0.5));
    place_text(&mut out, &text, at, x, s.4, s.3, y);
    out.shapes
}

/// A radial dimension: the leader from its arc point to the knee, the shelf from the knee to the landing, an arrowhead
/// on the arc point pointing to the centre, and "R" with the radius above the shelf.
pub fn radial_shapes(p: &Value, style: &Style, mm: f64, own: &str) -> Vec<Value> {
    let mut out = Out { mm, shapes: Vec::new() };
    let (c, r) = match (flat(p.get("centerpt")), flat(p.get("radiuspt"))) {
        (Some(c), Some(r)) => (c, r),
        _ => return Vec::new(),
    };
    let s = (style.arrow, style.text_height, style.text_gap);
    let k = flat(p.get("kneept")).unwrap_or(r);
    let dl = flat(p.get("dimlinept")).unwrap_or(k);
    line(&mut out, r, k);
    line(&mut out, k, dl);
    arrowhead(&mut out, r, unit(sub(c, r)), s.0);
    let value = measured(len(sub(r, c)), style);
    let h = unit(sub(dl, k));
    let text = text_of(own, &value, "R", "");
    place_label(&mut out, &text, [dl[0], dl[1] + s.2], h[0] < 0.0, s.1);
    out.shapes
}

/// An angular dimension: the arc between its two arrow points, the extension lines along the two rays, an arrowhead at
/// each end of the arc, and the angle in degrees at its text point.
pub fn angular_shapes(p: &Value, style: &Style, mm: f64, own: &str) -> Vec<Value> {
    let mut out = Out { mm, shapes: Vec::new() };
    let (c, a1, a2) = match (flat(p.get("centerpt")), flat(p.get("arrowpt1")), flat(p.get("arrowpt2"))) {
        (Some(c), Some(a), Some(b)) => (c, a, b),
        _ => return Vec::new(),
    };
    let s = (style.arrow, style.extension_offset, style.extension_extension, style.text_height);
    let dl = flat(p.get("dimlinept"));
    let radius = match dl {
        Some(d) if len(sub(d, c)) > EPS => len(sub(d, c)),
        _ => (len(sub(a1, c)) + len(sub(a2, c))) / 2.0,
    };
    let start = js::atan2(a1[1] - c[1], a1[0] - c[0]);
    let mut sweep = js::atan2(a2[1] - c[1], a2[0] - c[0]) - start;
    // the shorter way round, which is the angle Rhino measures
    while sweep > std::f64::consts::PI {
        sweep -= 2.0 * std::f64::consts::PI;
    }
    while sweep <= -std::f64::consts::PI {
        sweep += 2.0 * std::f64::consts::PI;
    }
    let deg = |r: f64| (r * 180.0) / std::f64::consts::PI;
    if radius > EPS && sweep.abs() > EPS {
        let start_angle = js::rem(js::rem(deg(start), 360.0) + 360.0, 360.0);
        let shape: Value = Obj::new()
            .set("kind", "arc")
            .set("center", pt(&out, c))
            .set("radius", radius * mm)
            .set("startAngle", start_angle)
            .set("sweepAngle", deg(sweep))
            .into();
        out.shapes.push(shape);
    }
    for (d, a) in [(flat(p.get("defpt1")), a1), (flat(p.get("defpt2")), a2)] {
        let u = match d {
            Some(d) if len(sub(d, c)) > EPS => unit(sub(d, c)),
            _ => unit(sub(a, c)),
        };
        if len(u) < EPS {
            continue;
        }
        let from = match d {
            Some(d) => len(sub(d, c)),
            None => 0.0,
        };
        line(&mut out, add(c, mul(u, from + s.1)), add(c, mul(u, radius + s.2)));
    }
    // the arrowheads point along the arc, each into the arc from its end
    let sg = match js::sign(sweep) {
        v if v == 0.0 || v.is_nan() => 1.0,
        v => v,
    };
    arrowhead(&mut out, a1, mul(perp(unit(sub(a1, c))), sg), s.0);
    arrowhead(&mut out, a2, mul(perp(unit(sub(a2, c))), -sg), s.0);
    let angle_text = fixed(deg(sweep).abs(), ANGLE_DECIMALS);
    let angle_text = angle_text.strip_suffix(".0").unwrap_or(&angle_text).to_string();
    let text = text_of(own, &angle_text, "", "°");
    let at = flat(p.get("textpt")).unwrap_or_else(|| add(c, mul(unit(add(unit(sub(a1, c)), unit(sub(a2, c)))), radius)));
    if !text.is_empty() {
        let shape: Value = Obj::new()
            .set("kind", "text")
            .set("at", pt(&out, at))
            .set("text", text.as_str())
            .set("height", s.3 * mm)
            .set("hAlign", CENTRE)
            .set("vAlign", CENTRE_V)
            .into();
        out.shapes.push(shape);
    }
    out.shapes
}

/// An ordinate dimension: its measured point's coordinate from the base point, its extension line, the leader through
/// the kinks, and the landing to the text.
pub fn ordinate_shapes(p: &Value, style: &Style, mm: f64, own: &str) -> Vec<Value> {
    let mut out = Out { mm, shapes: Vec::new() };
    let (b, d) = match (flat(p.get("basept")), flat(p.get("defpt"))) {
        (Some(b), Some(d)) => (b, d),
        _ => return Vec::new(),
    };
    let s = (style.extension_offset, style.text_height, style.text_gap);
    let k1 = flat(p.get("kinkpt1")).unwrap_or(d);
    let k2 = flat(p.get("kinkpt2")).unwrap_or(k1);
    let lp = flat(p.get("leaderpt")).unwrap_or(k2);
    let horizontal = (k1[1] - d[1]).abs() <= EPS * js::max(1.0, d[1].abs());
    let value = if horizontal { d[1] - b[1] } else { d[0] - b[0] };
    let first = unit(sub(k1, d));
    line(&mut out, add(d, mul(first, s.0)), k1);
    line(&mut out, k1, k2);
    line(&mut out, k2, lp);
    let right = lp[0] < k2[0];
    let text = text_of(own, &measured(value, style), "", "");
    place_label(&mut out, &text, [lp[0], lp[1] + s.2], right, s.1);
    out.shapes
}

/// A leader: its points as a polyline from the arrow at its first point through the rest, with a landing when the style
/// has one, and its text above its last point.
pub fn leader_shapes(points: &[Option<V2>], text: &str, style: &Style, mm: f64) -> Vec<Value> {
    let mut out = Out { mm, shapes: Vec::new() };
    let p: Vec<V2> = points.iter().flatten().copied().collect();
    if p.len() < 2 {
        return Vec::new();
    }
    polyline(&mut out, &p);
    let s = (style.text_height, style.text_gap);
    arrowhead(&mut out, p[0], unit(sub(p[1], p[0])), style.leader_arrow);
    let last = p[p.len() - 1];
    let prev = p[p.len() - 2];
    let mut end = last;
    if style.has_landing && style.landing > EPS {
        let h: V2 = if last[0] >= prev[0] { [1.0, 0.0] } else { [-1.0, 0.0] };
        end = add(last, mul(h, style.landing));
        line(&mut out, last, end);
    }
    place_label(&mut out, text, [end[0], end[1] + s.1], end[0] < last[0], s.0);
    out.shapes
}

/// A plan point from the TypeScript's {X, Y} (or None).
pub fn point_of(v: &Value) -> Option<V2> {
    flat(v)
}

/// A pair of numbers (a plane's axis), NaN where short.
pub fn axis_of(v: &Value) -> V2 {
    let c = crate::walk::nums(v);
    [c.first().copied().unwrap_or(f64::NAN), c.get(1).copied().unwrap_or(f64::NAN)]
}

/// The shapes as the TypeScript's NewShape[].
pub fn shapes_value(shapes: Vec<Value>) -> Value {
    Value::Arr(shapes)
}

/// displayMmOf: the millimetres one display unit is for a length display's index, or null.
pub fn display_mm_of(index: f64) -> Value {
    match js::at(&DISPLAY_MM, index) {
        Some(Some(mm)) => Value::Num(mm),
        _ => Value::Null,
    }
}

/// The style of a batched job: its values as Style::of reads them, with displayMm taken from the job's `display`
/// index (displayMmOf, operation 51, folded in so the TypeScript does not look it up per object).
pub fn job_style_of(v: &Value) -> Style {
    let mut style = Style::of(v);
    style.display_mm = js::at(&DISPLAY_MM, v.get("display").as_f64().unwrap_or(f64::NAN)).flatten();
    style
}

/// One annotation job as the batch sends it: [kind, points, plane, style, mm, text], kind 0 linear, 1 radial, 2 angular,
/// 3 ordinate, 4 leader. Its shapes as the TypeScript's per-kind functions give them (annotationJobTs).
pub fn job_shapes(job: &Value) -> Vec<Value> {
    let points = job.at(1);
    let plane = job.at(2);
    let style = job_style_of(job.at(3));
    let mm = job.at(4).as_f64().unwrap_or(f64::NAN);
    let text = job.at(5).as_str().unwrap_or("");
    let kind = job.at(0).as_f64().unwrap_or(f64::NAN);
    if kind == 0.0 {
        linear_shapes(points, axis_of(plane.get("x")), axis_of(plane.get("y")), &style, mm, text)
    } else if kind == 1.0 {
        radial_shapes(points, &style, mm, text)
    } else if kind == 2.0 {
        angular_shapes(points, &style, mm, text)
    } else if kind == 3.0 {
        ordinate_shapes(points, &style, mm, text)
    } else if kind == 4.0 {
        let pts: Vec<Option<V2>> = points.as_arr().unwrap_or(&[]).iter().map(point_of).collect();
        leader_shapes(&pts, text, &style, mm)
    } else {
        Vec::new()
    }
}

/// The batch (operation 68): every job's shapes, in the jobs' order, one list of NewShape[] per job.
pub fn jobs_value(jobs: &Value) -> Value {
    Value::Arr(jobs.as_arr().unwrap_or(&[]).iter().map(|job| shapes_value(job_shapes(job))).collect())
}
