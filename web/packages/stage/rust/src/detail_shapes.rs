//! detailShapes.ts's remaining shapes, step for step (the same float operations in the same order as the TypeScript, which
//! runs without stage.wasm as the *Ts bodies): module 0, ops 4 steelOutline, 5 lumberSection, 8 boltSide, 9 weldSymbol,
//! 10 plantPlan, 12 screwSide, 13 nailSide, 14 anchorSide, 15 stippleDots. Op 6 (placed) and the ops in detail.rs are not
//! here. A drawing is {outlines, lines, circles}, as the TypeScript's Drawing. A number that is not finite is handed to the
//! TypeScript (to_typescript).

use std::f64::consts::PI;

use rodeo_format::js;
use rodeo_format::{Obj, Value};

use crate::detail::{dist, finite, num_arg, pt_arg, pt_value, pts_value, P};

/// the lobes of a scalloped canopy, how deep they are (a share of the radius), and the points along each
const CANOPY_LOBES: f64 = 10.0;
const LOBE_DEPTH: f64 = 0.12;
const LOBE_STEPS: u32 = 10;
/// points along each quarter turn of a tube's corners
const TUBE_CORNER_STEPS: u32 = 16;
/// most dots one stipple places
const MAX_DOTS: f64 = 4000.0;
/// an I-beam's flanges thicken toward the web 1 in 6
const I_BEAM_SLOPE: f64 = 1.0 / 6.0;

fn p(x: f64, y: f64) -> P {
    P { x, y }
}

/// The frame along the line from a to b (detailShapes' frame): its length, and the point s along it and t to its left.
struct Frame {
    len: f64,
    ux: f64,
    uy: f64,
    a: P,
}

impl Frame {
    fn new(a: P, b: P) -> Frame {
        let len = dist(a, b);
        let (ux, uy) = if len > 0.0 { ((b.x - a.x) / len, (b.y - a.y) / len) } else { (1.0, 0.0) };
        Frame { len, ux, uy, a }
    }

    fn at(&self, s: f64, t: f64) -> P {
        p(self.a.x + self.ux * s - self.uy * t, self.a.y + self.uy * s + self.ux * t)
    }
}

/// roundedOutline: a rectangle w by h centred at the origin, its corners rounded to r, anticlockwise from its right side's middle.
fn rounded_outline(w: f64, h: f64, r: f64) -> Vec<P> {
    let x = w / 2.0 - r;
    let y = h / 2.0 - r;
    let corners = [p(x, y), p(-x, y), p(-x, -y), p(x, -y)];
    let mut pts: Vec<P> = vec![p(w / 2.0, 0.0)];
    for (q, c) in corners.iter().enumerate() {
        for k in 0..=TUBE_CORNER_STEPS {
            let a = (PI / 2.0) * ((q as f64) + (k as f64) / (TUBE_CORNER_STEPS as f64));
            let pt = p(c.x + r * js::cos(a), c.y + r * js::sin(a));
            if dist(pt, *pts.last().unwrap()) > 1e-9 {
                pts.push(pt);
            }
        }
    }
    if dist(pts[0], *pts.last().unwrap()) <= 1e-9 {
        pts.pop();
    }
    pts
}

/// tube: a tube w by h with walls t thick, its outside, then its inside joined in as a hole.
fn tube(w: f64, h: f64, t: f64, round: bool) -> Option<Vec<P>> {
    if !(w > 0.0 && h > 0.0 && t > 0.0 && 2.0 * t < js::min(w, h)) {
        return None;
    }
    let half = js::min(w, h) / 2.0;
    let r = if round { half } else { js::min(2.0 * t, half) };
    let outside = rounded_outline(w, h, r);
    let inside = rounded_outline(w - 2.0 * t, h - 2.0 * t, r - t);
    let mut out = outside.clone();
    out.push(outside[0]);
    out.push(inside[0]);
    out.extend(inside[1..].iter().rev().copied());
    out.push(inside[0]);
    Some(out)
}

/// steelOutline: a steel section's outline, centred on its bounding box, depth up y. Shape codes: w, c, l, t, z, i, rt, st, rd.
fn steel_outline(shape: &str, d: f64, b: f64, tw: f64, tf: f64) -> Result<Option<Vec<P>>, String> {
    if shape == "rt" || shape == "st" || shape == "rd" {
        return Ok(tube(if shape == "rt" { b } else { d }, d, tw, shape == "rd"));
    }
    let x = b / 2.0;
    let y = d / 2.0;
    if !(d > 0.0 && b > 0.0 && tw > 0.0 && tw < b && (shape == "l" || (tf > 0.0 && 2.0 * tf < d))) {
        return Ok(None);
    }
    let pts = match shape {
        "w" => vec![
            p(-x, -y),
            p(x, -y),
            p(x, -y + tf),
            p(tw / 2.0, -y + tf),
            p(tw / 2.0, y - tf),
            p(x, y - tf),
            p(x, y),
            p(-x, y),
            p(-x, y - tf),
            p(-tw / 2.0, y - tf),
            p(-tw / 2.0, -y + tf),
            p(-x, -y + tf),
        ],
        "c" => vec![p(-x, -y), p(x, -y), p(x, -y + tf), p(-x + tw, -y + tf), p(-x + tw, y - tf), p(x, y - tf), p(x, y), p(-x, y)],
        "l" => {
            if tw < d {
                vec![p(-x, -y), p(x, -y), p(x, -y + tw), p(-x + tw, -y + tw), p(-x + tw, y), p(-x, y)]
            } else {
                return Ok(None);
            }
        }
        "t" => vec![p(-x, y), p(-x, y - tf), p(-tw / 2.0, y - tf), p(-tw / 2.0, -y), p(tw / 2.0, -y), p(tw / 2.0, y - tf), p(x, y - tf), p(x, y)],
        "z" => {
            let w = b - tw / 2.0;
            vec![p(-w, -y), p(tw / 2.0, -y), p(tw / 2.0, y - tf), p(w, y - tf), p(w, y), p(-tw / 2.0, y), p(-tw / 2.0, -y + tf), p(-w, -y + tf)]
        }
        "i" => {
            // the mean thickness is halfway along the flange from its toe to the web
            let taper = (I_BEAM_SLOPE * (b - tw)) / 4.0;
            let toe = tf - taper;
            let root = tf + taper;
            if !(toe > 0.0 && 2.0 * root < d) {
                return Ok(None);
            }
            vec![
                p(-x, -y),
                p(x, -y),
                p(x, -y + toe),
                p(tw / 2.0, -y + root),
                p(tw / 2.0, y - root),
                p(x, y - toe),
                p(x, y),
                p(-x, y),
                p(-x, y - toe),
                p(-tw / 2.0, y - root),
                p(-tw / 2.0, -y + root),
                p(-x, -y + toe),
            ]
        }
        _ => return Err(format!("no steel shape {shape}")),
    };
    Ok(Some(pts))
}

/// lumberSection: the outline of a lumber section width by depth, and its marks ("continuous" crosses it twice, else once).
fn lumber_section(width: f64, depth: f64, mark: &str) -> Option<(Vec<P>, Vec<Vec<P>>)> {
    if !(width > 0.0 && depth > 0.0) {
        return None;
    }
    let x = width / 2.0;
    let y = depth / 2.0;
    let outline = vec![p(-x, -y), p(x, -y), p(x, y), p(-x, y)];
    let diagonal = vec![outline[0], outline[2]];
    let marks = if mark == "continuous" { vec![diagonal, vec![outline[1], outline[3]]] } else { vec![diagonal] };
    Some((outline, marks))
}

/// A drawing: outlines, open lines and circles, as the TypeScript's Drawing (its keys in that order).
struct Drawing {
    outlines: Vec<Vec<P>>,
    lines: Vec<Vec<P>>,
    circles: Vec<(P, f64)>,
}

fn drawing_value(d: &Drawing) -> Value {
    Value::from(
        Obj::new()
            .set("outlines", Value::Arr(d.outlines.iter().map(|o| pts_value(o)).collect()))
            .set("lines", Value::Arr(d.lines.iter().map(|l| pts_value(l)).collect()))
            .set("circles", Value::Arr(d.circles.iter().map(|(c, r)| Value::from(Obj::new().set("center", pt_value(*c)).set("radius", *r))).collect())),
    )
}

fn bolt_side(a: P, b: P, diameter: f64) -> Option<Drawing> {
    let f = Frame::new(a, b);
    let d = diameter;
    if !(d > 0.0) || f.len < d {
        return None;
    }
    let head = 0.7 * d;
    let corners = (1.5 * d) / js::cos(PI / 6.0);
    let chamfer = 0.1 * d;
    let thread = js::min(f.len - chamfer, 2.0 * d + 6.0);
    let root = 0.85 * d;
    let at = |s: f64, t: f64| f.at(s, t);
    let l = f.len;
    Some(Drawing {
        outlines: vec![
            vec![at(-head, -corners / 2.0), at(0.0, -corners / 2.0), at(0.0, corners / 2.0), at(-head, corners / 2.0)],
            vec![
                at(0.0, -d / 2.0),
                at(l - chamfer, -d / 2.0),
                at(l, -d / 2.0 + chamfer),
                at(l, d / 2.0 - chamfer),
                at(l - chamfer, d / 2.0),
                at(0.0, d / 2.0),
            ],
        ],
        lines: vec![
            vec![at(-head, -corners / 4.0), at(0.0, -corners / 4.0)],
            vec![at(-head, corners / 4.0), at(0.0, corners / 4.0)],
            vec![at(l - thread, -d / 2.0), at(l - thread, d / 2.0)],
            vec![at(l - thread, -root / 2.0), at(l - chamfer, -root / 2.0)],
            vec![at(l - thread, root / 2.0), at(l - chamfer, root / 2.0)],
        ],
        circles: Vec::new(),
    })
}

fn weld_symbol(tip: P, elbow: P, kind: &str, side: &str, size: f64, all_around: bool) -> Option<Drawing> {
    let arrow = dist(tip, elbow);
    if !(size > 0.0) || arrow < size {
        return None;
    }
    let fillet = kind == "fillet";
    let vgroove = kind == "vgroove";
    let dir: f64 = if tip.x <= elbow.x { 1.0 } else { -1.0 };
    let reference = 5.0 * size;
    let end = p(elbow.x + dir * reference, elbow.y);
    // the arrowhead: a third of the symbol wide, as long as the symbol
    let u = ((tip.x - elbow.x) / arrow, (tip.y - elbow.y) / arrow);
    let back = p(tip.x - u.0 * size, tip.y - u.1 * size);
    let half = size / 6.0;
    let head = vec![tip, p(back.x - u.1 * half, back.y + u.0 * half), p(back.x + u.1 * half, back.y - u.0 * half)];
    // the symbol sits on the reference line a third of the way out
    let m = elbow.x + (dir * reference) / 3.0;
    let symbol = |up: f64| -> Vec<P> {
        if fillet {
            vec![p(m, elbow.y), p(m, elbow.y + up * size), p(m + size, elbow.y)]
        } else {
            vec![p(m - size / 2.0, elbow.y + up * size), p(m, elbow.y), p(m + size / 2.0, elbow.y + up * size)]
        }
    };
    let sides: Vec<f64> = if side == "arrow" {
        vec![-1.0]
    } else if side == "other" {
        vec![1.0]
    } else {
        vec![-1.0, 1.0]
    };
    let marks: Vec<Vec<P>> = sides.iter().map(|&s| symbol(s)).collect();
    let mut outlines = vec![head];
    if fillet {
        outlines.extend(marks.iter().cloned());
    }
    let mut lines = vec![vec![back, elbow], vec![elbow, end]];
    if vgroove {
        lines.extend(marks.iter().cloned());
    }
    Some(Drawing { outlines, lines, circles: if all_around { vec![(elbow, size / 2.0)] } else { Vec::new() } })
}

fn plant_plan(at: P, spread: f64, style: &str) -> Option<Drawing> {
    if !(spread > 0.0) {
        return None;
    }
    let r = spread / 2.0;
    let trunk = spread / 24.0;
    let cross = spread / 8.0;
    let lines = vec![vec![p(at.x - cross, at.y), p(at.x + cross, at.y)], vec![p(at.x, at.y - cross), p(at.x, at.y + cross)]];
    if style == "circle" {
        return Some(Drawing { outlines: Vec::new(), lines, circles: vec![(at, r), (at, trunk)] });
    }
    let n = CANOPY_LOBES as u32 * LOBE_STEPS;
    let mut outline: Vec<P> = Vec::with_capacity(n as usize);
    for i in 0..n {
        let phi = (2.0 * PI * (i as f64)) / (n as f64);
        let rho = r * (1.0 - LOBE_DEPTH + LOBE_DEPTH * js::sin((CANOPY_LOBES * phi) / 2.0).abs());
        outline.push(p(at.x + rho * js::cos(phi), at.y + rho * js::sin(phi)));
    }
    Some(Drawing { outlines: vec![outline], lines, circles: vec![(at, trunk)] })
}

fn screw_side(a: P, b: P, d: f64) -> Option<Drawing> {
    let f = Frame::new(a, b);
    if !(d > 0.0) || f.len < 3.0 * d {
        return None;
    }
    let l = f.len;
    let point = l - 1.5 * d;
    let pitch = 0.45 * d;
    let mut lines: Vec<Vec<P>> = vec![vec![f.at(0.5 * d, -d / 2.0), f.at(0.5 * d, d / 2.0)]];
    let mut s = js::max(0.4 * l, 0.5 * d);
    while s + pitch / 2.0 <= point {
        lines.push(vec![f.at(s, -d / 2.0), f.at(s + pitch / 2.0, d / 2.0)]);
        s += pitch;
    }
    Some(Drawing {
        outlines: vec![vec![
            f.at(0.0, -d),
            f.at(0.0, d),
            f.at(0.5 * d, d / 2.0),
            f.at(point, d / 2.0),
            f.at(l, 0.0),
            f.at(point, -d / 2.0),
            f.at(0.5 * d, -d / 2.0),
        ]],
        lines,
        circles: Vec::new(),
    })
}

fn nail_side(a: P, b: P, d: f64) -> Option<Drawing> {
    let f = Frame::new(a, b);
    if !(d > 0.0) || f.len < 3.0 * d {
        return None;
    }
    let l = f.len;
    let head = 0.3 * d;
    let w = 1.3 * d;
    let point = l - 1.2 * d;
    Some(Drawing {
        outlines: vec![vec![
            f.at(0.0, -w),
            f.at(0.0, w),
            f.at(head, w),
            f.at(head, d / 2.0),
            f.at(point, d / 2.0),
            f.at(l, 0.0),
            f.at(point, -d / 2.0),
            f.at(head, -d / 2.0),
            f.at(head, -w),
        ]],
        lines: Vec::new(),
        circles: Vec::new(),
    })
}

fn anchor_side(a: P, b: P, d: f64) -> Option<Drawing> {
    let f = Frame::new(a, b);
    if !(d > 0.0) || f.len < 5.0 * d {
        return None;
    }
    let l = f.len;
    let rect = |s0: f64, s1: f64, half: f64| -> Vec<P> { vec![f.at(s0, -half), f.at(s1, -half), f.at(s1, half), f.at(s0, half)] };
    let nut = (1.5 * d) / js::cos(PI / 6.0) / 2.0;
    let chamfer = 0.1 * d;
    let root = 0.85 * d;
    let sleeve = [l - 3.2 * d, l - 0.6 * d];
    let thread = js::min(1.4 * d + 2.5 * d, sleeve[0]);
    Some(Drawing {
        outlines: vec![
            vec![
                f.at(0.0, -d / 2.0 + chamfer),
                f.at(chamfer, -d / 2.0),
                f.at(0.4 * d, -d / 2.0),
                f.at(0.4 * d, d / 2.0),
                f.at(chamfer, d / 2.0),
                f.at(0.0, d / 2.0 - chamfer),
            ],
            rect(0.4 * d, 1.2 * d, nut),
            rect(1.2 * d, 1.4 * d, 1.1 * d),
            rect(1.4 * d, sleeve[0], d / 2.0),
            rect(sleeve[0], sleeve[1], 0.6 * d),
            vec![f.at(sleeve[1], -0.45 * d), f.at(l, -0.6 * d), f.at(l, 0.6 * d), f.at(sleeve[1], 0.45 * d)],
        ],
        lines: vec![
            vec![f.at(0.4 * d, -nut / 2.0), f.at(1.2 * d, -nut / 2.0)],
            vec![f.at(0.4 * d, nut / 2.0), f.at(1.2 * d, nut / 2.0)],
            vec![f.at(1.4 * d, -root / 2.0), f.at(thread, -root / 2.0)],
            vec![f.at(1.4 * d, root / 2.0), f.at(thread, root / 2.0)],
            vec![f.at(sleeve[0], 0.0), f.at(sleeve[1], 0.0)],
        ],
        circles: Vec::new(),
    })
}

/// stippleDots: dots in the rectangle with corners a and b, seeded by the rectangle (mulberry32, as the TypeScript's).
fn stipple_dots(a: P, b: P, per_area: f64, gradient: bool) -> Option<Vec<P>> {
    let w = b.x - a.x;
    let h = b.y - a.y;
    let factor = if gradient { 2.0 } else { 1.0 };
    let n = js::round((w * h).abs() * per_area * factor);
    if !(n > 0.0) || n > MAX_DOTS * factor {
        return None;
    }
    let mut seed = (js::to_int32(js::round(a.x * 7.0 + a.y * 13.0 + w * 17.0 + h * 19.0)) as u32) as u32;
    let mut random = move || -> f64 {
        seed = seed.wrapping_add(0x6d2b79f5);
        let mut t = seed;
        t = (t ^ (t >> 15)).wrapping_mul(t | 1);
        t ^= t.wrapping_add((t ^ (t >> 7)).wrapping_mul(t | 61));
        ((t ^ (t >> 14)) as f64) / 4294967296.0
    };
    let mut dots: Vec<P> = Vec::new();
    for _ in 0..(n as u64) {
        let s = random();
        let t = random();
        // twice the candidates for a gradient, kept the more often the nearer a's side
        if gradient && random() > 1.0 - s {
            continue;
        }
        dots.push(p(a.x + s * w, a.y + t * h));
    }
    if dots.is_empty() {
        None
    } else {
        Some(dots)
    }
}

fn pt_at(input: &rodeo_format::Value, i: usize) -> Result<P, String> {
    pt_arg(input.at(i))
}

fn num_at(input: &rodeo_format::Value, i: usize, what: &str) -> Result<f64, String> {
    let v = num_arg(input.at(i), what)?;
    finite(&[v])?;
    Ok(v)
}

fn str_at<'a>(input: &'a rodeo_format::Value, i: usize) -> Result<&'a str, String> {
    input.at(i).as_str().ok_or_else(|| "a shape is a word".to_string())
}

/// The module's operations of this file: called by lib.rs for the detail ops it holds.
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // steelOutline(shape, [depth, width, web, flange])
        4 => {
            let shape = str_at(input, 0)?;
            let s = input.at(1).nums().ok_or("the steel size is four numbers")?;
            if s.len() != 4 {
                return Err("the steel size is four numbers".into());
            }
            finite(&s)?;
            Ok(match steel_outline(shape, s[0], s[1], s[2], s[3])? {
                Some(pts) => pts_value(&pts),
                None => Value::Null,
            })
        }
        // lumberSection(width, depth, mark)
        5 => {
            let width = num_at(input, 0, "the width")?;
            let depth = num_at(input, 1, "the depth")?;
            let mark = str_at(input, 2)?;
            Ok(match lumber_section(width, depth, mark) {
                Some((outline, marks)) => Value::from(
                    Obj::new()
                        .set("outline", pts_value(&outline))
                        .set("marks", Value::Arr(marks.iter().map(|m| pts_value(m)).collect())),
                ),
                None => Value::Null,
            })
        }
        // boltSide(a, b, diameter)
        8 => {
            let a = pt_at(input, 0)?;
            let b = pt_at(input, 1)?;
            let d = num_at(input, 2, "the diameter")?;
            Ok(bolt_side(a, b, d).map_or(Value::Null, |g| drawing_value(&g)))
        }
        // weldSymbol(tip, elbow, kind, side, size, allAround: 1 or 0)
        9 => {
            let tip = pt_at(input, 0)?;
            let elbow = pt_at(input, 1)?;
            let kind = str_at(input, 2)?;
            let side = str_at(input, 3)?;
            let size = num_at(input, 4, "the size")?;
            let all = num_at(input, 5, "all round")? != 0.0;
            Ok(weld_symbol(tip, elbow, kind, side, size, all).map_or(Value::Null, |g| drawing_value(&g)))
        }
        // plantPlan(at, spread, style)
        10 => {
            let at = pt_at(input, 0)?;
            let spread = num_at(input, 1, "the spread")?;
            let style = str_at(input, 2)?;
            Ok(plant_plan(at, spread, style).map_or(Value::Null, |g| drawing_value(&g)))
        }
        // screwSide(a, b, diameter)
        12 => {
            let a = pt_at(input, 0)?;
            let b = pt_at(input, 1)?;
            let d = num_at(input, 2, "the diameter")?;
            Ok(screw_side(a, b, d).map_or(Value::Null, |g| drawing_value(&g)))
        }
        // nailSide(a, b, diameter)
        13 => {
            let a = pt_at(input, 0)?;
            let b = pt_at(input, 1)?;
            let d = num_at(input, 2, "the diameter")?;
            Ok(nail_side(a, b, d).map_or(Value::Null, |g| drawing_value(&g)))
        }
        // anchorSide(a, b, diameter)
        14 => {
            let a = pt_at(input, 0)?;
            let b = pt_at(input, 1)?;
            let d = num_at(input, 2, "the diameter")?;
            Ok(anchor_side(a, b, d).map_or(Value::Null, |g| drawing_value(&g)))
        }
        // stippleDots(a, b, perArea, gradient: 1 or 0)
        15 => {
            let a = pt_at(input, 0)?;
            let b = pt_at(input, 1)?;
            let per_area = num_at(input, 2, "the density")?;
            let gradient = num_at(input, 3, "the gradient")? != 0.0;
            Ok(stipple_dots(a, b, per_area, gradient).map_or(Value::Null, |d| pts_value(&d)))
        }
        _ => Err(format!("no operation {own}")),
    }
}
