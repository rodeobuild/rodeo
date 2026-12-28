//! The placement and layout helpers of dxf's TypeScript: insertOf and insertOf3d (dxfBlocks.ts), designPoint (dxfLayouts.ts),
//! the four dimension layouts (dxfDimension.ts: dimensionLayout, angularLayout, radialLayout, ordinateLayout) and the
//! symbol-table names of dxfModern.ts (encodedPrefix, modernName), step for step as the TypeScript does them, so the same
//! values to the bit. The inputs are flattened by the TypeScript wrappers: each call's arguments are numbers (a `1` or `0`
//! for an optional point or a flag), or strings where the TypeScript takes strings.
//!
//! Operations (see lib.rs):
//!   152 insertOf(a, b, c, d, e, f, hasAt, atX, atY)        InsertAt or null
//!   153 insertOf3d(twelve numbers)                         Insert3D or null
//!   154 designPoint(a, b, c, d, e, f, x, y)                {x, y}
//!   155 dimensionLayout(a, b, u, offset, hasText, tx, ty)  DimensionLayout (linear)
//!   156 angularLayout(a, b, vertex, arc, hasText, tx, ty)  AngularLayout
//!   157 radialLayout(diameter, a, b, hasText, tx, ty)      RadialLayout
//!   158 ordinateLayout(origin, feature, leader, xType, measurement, hasText, tx, ty)  OrdinateLayout
//!   159 encodedPrefix(s, version, max)                     string
//!   160 modernName(raw, taken, version)                    string

use rodeo_format::js;
use rodeo_format::{Obj, Value};

/// The argument at i as a number (NaN when there is none, as `undefined` reads).
fn n(input: &Value, i: usize) -> f64 {
    input.at(i).as_f64().unwrap_or(f64::NAN)
}

/// An optional point at i (a flag, then its x and y): None when the flag is 0.
fn point_at(input: &Value, i: usize) -> Option<(f64, f64)> {
    if n(input, i) == 1.0 {
        Some((n(input, i + 1), n(input, i + 2)))
    } else {
        None
    }
}

fn pt(x: f64, y: f64) -> Value {
    Value::from(Obj::new().set("x", x).set("y", y))
}

/// dxfBlocks.ts's norm: a turn in degrees brought into [0, 360).
fn norm(deg: f64) -> f64 {
    js::rem(js::rem(deg, 360.0) + 360.0, 360.0)
}

/// dxfBlocks.ts's insertOf: the INSERT of a 2D placement, or None (the TypeScript's null).
fn insert_of(input: &Value) -> Value {
    let (a, b, c, d, e, f) = (n(input, 0), n(input, 1), n(input, 2), n(input, 3), n(input, 4), n(input, 5));
    let at = match point_at(input, 6) {
        Some(p) => p,
        None => return Value::Null,
    };
    let s = js::hypot2(a, b);
    let det = a * d - b * c;
    if !(s > 1e-9) || !(det.abs() > 1e-12) {
        return Value::Null;
    }
    // the insertion point is the placement's own origin, so the drawing must report it there (no frame above it)
    if (e - at.0).abs() > 1e-6 * js::max(1.0, at.0.abs()) || (f - at.1).abs() > 1e-6 * js::max(1.0, at.1.abs()) {
        return Value::Null;
    }
    let phi = js::atan2(b, a);
    let t = det / s;
    let (x, y, sx, sy, rot) = if det > 0.0 {
        (e, f, s, t, norm((phi * 180.0) / std::f64::consts::PI))
    } else {
        (e, f, -s, -t, norm(((phi + std::f64::consts::PI) * 180.0) / std::f64::consts::PI))
    };
    // rebuild the matrix from the INSERT (turn, then scales) and compare: this is what makes a skewed one refused
    let r = (rot * std::f64::consts::PI) / 180.0;
    let cos = js::cos(r);
    let sin = js::sin(r);
    let tol = 1e-9 * js::max(1.0, s);
    let rebuilt = [cos * sx, sin * sx, -sin * sy, cos * sy];
    let want = [a, b, c, d];
    if rebuilt.iter().zip(want.iter()).any(|(v, w)| (v - w).abs() > tol) {
        return Value::Null;
    }
    Value::from(Obj::new().set("x", x).set("y", y).set("sx", sx).set("sy", sy).set("rot", rot))
}

#[derive(Clone, Copy)]
struct P3 {
    x: f64,
    y: f64,
    z: f64,
}

fn p3(x: f64, y: f64, z: f64) -> P3 {
    P3 { x, y, z }
}

fn dot3(a: P3, b: P3) -> f64 {
    a.x * b.x + a.y * b.y + a.z * b.z
}

fn cross3(a: P3, b: P3) -> P3 {
    p3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x)
}

fn add3(a: P3, b: P3) -> P3 {
    p3(a.x + b.x, a.y + b.y, a.z + b.z)
}

fn scale3(a: P3, k: f64) -> P3 {
    p3(a.x * k, a.y * k, a.z * k)
}

fn len3(a: P3) -> f64 {
    js::hypot3(a.x, a.y, a.z)
}

fn unit3(a: P3) -> P3 {
    let l = len3(a);
    if l > 0.0 {
        scale3(a, 1.0 / l)
    } else {
        a
    }
}

/// dxfBlocks.ts's insertOf3d: the 3D INSERT of a placement of 12 numbers, or None.
fn insert_of3d(input: &Value) -> Value {
    let m: Vec<f64> = (0..12).map(|i| n(input, i)).collect();
    let axis = |i: usize| p3(m[3 * i], m[3 * i + 1], m[3 * i + 2]);
    let images = [axis(0), axis(1), axis(2)];
    let s: Vec<f64> = images.iter().map(|&v| len3(v)).collect();
    if !s.iter().all(|&v| v > 1e-9 && v.is_finite()) {
        return Value::Null;
    }
    let mut u: Vec<P3> = images.iter().enumerate().map(|(i, &v)| scale3(v, 1.0 / s[i])).collect();
    // a mirror has a negative determinant: its sign goes into the x scale, so the extrusion stays the z axis
    let det = dot3(u[0], cross3(u[1], u[2]));
    let mut sx = s[0];
    if det < 0.0 {
        u[0] = scale3(u[0], -1.0);
        sx = -s[0];
    }
    let nrm = u[2];
    // AutoCAD's arbitrary axis rule: the x axis of an extrusion near the z axis is y crossed with it, else z crossed with it
    let w = if nrm.x.abs() < 1.0 / 64.0 && nrm.y.abs() < 1.0 / 64.0 { p3(0.0, 1.0, 0.0) } else { p3(0.0, 0.0, 1.0) };
    let ax = unit3(cross3(w, nrm));
    let ay = cross3(nrm, ax);
    let turn = js::atan2(dot3(ay, u[0]), dot3(ax, u[0]));
    let cs = js::cos(turn);
    let sn = js::sin(turn);
    // rebuild the placement from the INSERT (turn, then the scales, then the extrusion) and compare: this refuses a skewed one
    let tol = 1e-9 * js::max_of(&[1.0, s[0], s[1], s[2]]);
    let scales = [sx, s[1], s[2]];
    let local = [p3(cs, sn, 0.0), p3(-sn, cs, 0.0), p3(0.0, 0.0, 1.0)];
    for i in 0..3 {
        let l = scale3(local[i], scales[i]);
        let world = add3(add3(scale3(ax, l.x), scale3(ay, l.y)), scale3(nrm, l.z));
        if len3(p3(world.x - images[i].x, world.y - images[i].y, world.z - images[i].z)) > tol {
            return Value::Null;
        }
    }
    let t = p3(m[9], m[10], m[11]);
    let at = Value::from(Obj::new().set("x", dot3(ax, t)).set("y", dot3(ay, t)).set("z", dot3(nrm, t)));
    let ext = Value::from(Obj::new().set("x", nrm.x).set("y", nrm.y).set("z", nrm.z));
    Value::from(
        Obj::new()
            .set("at", at)
            .set("ext", ext)
            .set("sx", sx)
            .set("sy", s[1])
            .set("sz", s[2])
            .set("rot", norm((turn * 180.0) / std::f64::consts::PI)),
    )
}

/// dxfLayouts.ts's designPoint: a point taken back through the placement m (of six numbers).
fn design_point(input: &Value) -> Value {
    let (a, b, c, d, e, f) = (n(input, 0), n(input, 1), n(input, 2), n(input, 3), n(input, 4), n(input, 5));
    let (px, py) = (n(input, 6), n(input, 7));
    let det = a * d - b * c;
    if !det.is_finite() || det == 0.0 {
        return pt(0.0, 0.0);
    }
    let x = px - e;
    let y = py - f;
    pt((d * x - c * y) / det, (-b * x + a * y) / det)
}

/// dxfDimension.ts's dimensionLayout (a linear dimension).
fn dimension_layout(input: &Value) -> Value {
    let (ax, ay, bx, by, ux, uy, offset) = (n(input, 0), n(input, 1), n(input, 2), n(input, 3), n(input, 4), n(input, 5), n(input, 6));
    let text = point_at(input, 7);
    let nx = -uy;
    let ny = ux;
    let line = (ax + nx * offset, ay + ny * offset);
    let dx = bx - ax;
    let dy = by - ay;
    // a linear dimension measures along its own direction: the points' distance along `u`
    let length = dx * ux + dy * uy;
    let span = js::hypot2(dx, dy);
    // the points run along the line when the cross product of the line's direction and the points' is nil
    let aligned = (ux * dy - uy * dx).abs() <= 1e-9 * js::max(1.0, span);
    let angle = norm((js::atan2(uy, ux) * 180.0) / std::f64::consts::PI);
    let mid = (line.0 + (ux * length) / 2.0, line.1 + (uy * length) / 2.0);
    let text = text.unwrap_or(mid);
    Value::from(
        Obj::new()
            .set("kind", "linear")
            .set("a", pt(ax, ay))
            .set("b", pt(bx, by))
            .set("line", pt(line.0, line.1))
            .set("text", pt(text.0, text.1))
            .set("length", length)
            .set("aligned", aligned)
            .set("angle", angle),
    )
}

/// dxfDimension.ts's angularLayout.
fn angular_layout(input: &Value) -> Value {
    let (ax, ay, bx, by, vx, vy, arcx, arcy) = (n(input, 0), n(input, 1), n(input, 2), n(input, 3), n(input, 4), n(input, 5), n(input, 6), n(input, 7));
    let text = point_at(input, 8);
    let p = (ax - vx, ay - vy);
    let q = (bx - vx, by - vy);
    let cos = (p.0 * q.0 + p.1 * q.1) / (js::hypot2(p.0, p.1) * js::hypot2(q.0, q.1));
    let angle = (js::acos(js::max(-1.0, js::min(1.0, cos))) * 180.0) / std::f64::consts::PI;
    let mid = ((arcx + vx) / 2.0, (arcy + vy) / 2.0);
    let text = text.unwrap_or(mid);
    Value::from(
        Obj::new()
            .set("kind", "angular")
            .set("a", pt(ax, ay))
            .set("b", pt(bx, by))
            .set("vertex", pt(vx, vy))
            .set("arc", pt(arcx, arcy))
            .set("text", pt(text.0, text.1))
            .set("angle", angle),
    )
}

/// dxfDimension.ts's radialLayout.
fn radial_layout(input: &Value) -> Value {
    let diameter = n(input, 0) == 1.0;
    let (ax, ay, bx, by) = (n(input, 1), n(input, 2), n(input, 3), n(input, 4));
    let text = point_at(input, 5);
    let length = js::hypot2(bx - ax, by - ay);
    let mid = ((ax + bx) / 2.0, (ay + by) / 2.0);
    let text = text.unwrap_or(mid);
    Value::from(
        Obj::new()
            .set("kind", "radial")
            .set("diameter", diameter)
            .set("a", pt(ax, ay))
            .set("b", pt(bx, by))
            .set("text", pt(text.0, text.1))
            .set("length", length),
    )
}

/// dxfDimension.ts's ordinateLayout.
fn ordinate_layout(input: &Value) -> Value {
    let (ox, oy, fx, fy, lx, ly) = (n(input, 0), n(input, 1), n(input, 2), n(input, 3), n(input, 4), n(input, 5));
    let x_type = n(input, 6) == 1.0;
    let measurement = n(input, 7);
    let text = point_at(input, 8);
    let mid = ((fx + lx) / 2.0, (fy + ly) / 2.0);
    let text = text.unwrap_or(mid);
    Value::from(
        Obj::new()
            .set("kind", "ordinate")
            .set("origin", pt(ox, oy))
            .set("feature", pt(fx, fy))
            .set("leader", pt(lx, ly))
            .set("text", pt(text.0, text.1))
            .set("xType", x_type)
            .set("measurement", measurement),
    )
}

/// dxfModern.ts's encodeChar and encodedPrefix: the longest prefix of s whose stored form is at most max UTF-16 units
/// long, never cut inside an escape. Before 2007 (escapesText: 2000 and 2004) a character past 7-bit ASCII is written
/// as \U+XXXX, and so is a backslash.
fn encoded_prefix(s: &str, escapes: bool, max: f64) -> String {
    let mut out = String::new();
    let mut out_len: usize = 0;
    for ch in s.chars() {
        let piece = encode_char(ch, escapes);
        let piece_len = js::utf16_len(&piece);
        if (out_len + piece_len) as f64 > max {
            break;
        }
        out.push_str(&piece);
        out_len += piece_len;
    }
    out
}

fn encode_char(ch: char, escapes: bool) -> String {
    if !escapes {
        return ch.to_string();
    }
    if ch == '\\' {
        return "\\U+005C".to_string();
    }
    let cp = ch as u32;
    if cp < 128 {
        return ch.to_string();
    }
    // an escape is four digits, so a character above FFFF is its two UTF-16 units
    ch.encode_utf16(&mut [0; 2]).iter().map(|unit| format!("\\U+{unit:04X}")).collect()
}

/// dxfModern.ts's escapesText.
fn escapes_text(version: &str) -> bool {
    version == "r12" || version == "2000" || version == "2004"
}

/// dxfModern.ts's modernName: forbidden characters become underscores, the name is capped at 255 characters as the
/// version stores it, and it is unique (case-insensitively) among the names in `taken` (lower-cased names). The caller
/// adds the returned name to the set.
fn modern_name(input: &Value) -> Result<String, String> {
    let raw = input.at(0).as_str().unwrap_or("");
    let version = input.at(2).as_str().unwrap_or("");
    let escapes = escapes_text(version);
    let taken: Vec<&str> = match input.at(1) {
        Value::Arr(items) => items.iter().filter_map(|v| v.as_str()).collect(),
        _ => Vec::new(),
    };
    // FORBIDDEN_NAME: < > / \ " : ; ? * | = ` and the control characters
    let forbidden = |c: char| matches!(c, '<' | '>' | '/' | '\\' | '"' | ':' | ';' | '?' | '*' | '|' | '=' | '`') || (c as u32) <= 0x1f || c as u32 == 0x7f;
    let cleaned: String = raw.chars().map(|c| if forbidden(c) { '_' } else { c }).collect();
    let clean = if cleaned.is_empty() { "LAYER".to_string() } else { cleaned };
    let max_string = 255.0;
    let mut name = encoded_prefix(&clean, escapes, max_string);
    let mut k = 2;
    while taken.iter().any(|t| *t == name.to_lowercase()) {
        let suffix = format!("_{}", k);
        name = encoded_prefix(&clean, escapes, max_string - suffix.len() as f64) + &suffix;
        k += 1;
    }
    Ok(name)
}

/// The layout and placement operations (see the top of this file). Returns None for an operation this module does not have.
pub fn call(op: u32, input: &Value) -> Result<Value, String> {
    Ok(match op {
        152 => insert_of(input),
        153 => insert_of3d(input),
        154 => design_point(input),
        155 => dimension_layout(input),
        156 => angular_layout(input),
        157 => radial_layout(input),
        158 => ordinate_layout(input),
        159 => {
            let s = input.at(0).as_str().unwrap_or("");
            let version = input.at(1).as_str().unwrap_or("");
            Value::Str(encoded_prefix(s, escapes_text(version), n(input, 2)))
        }
        160 => Value::Str(modern_name(input)?),
        _ => return Err(format!("no operation {op}")),
    })
}
