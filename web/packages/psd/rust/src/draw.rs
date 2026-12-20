//! shapes.ts's drawing helpers for the editor's Photoshop look, in psd.wasm (ops 5 to 10): outlinesBox, strokeOutlines,
//! gradientMapPx, paintRgba, coverageOf and regionOf. Each mirrors its TypeScript body (shapes.ts's ...Ts functions) step
//! for step, so its values are the TypeScript's to the bit. A pixel stored in a Uint8ClampedArray is clamped and rounded
//! half to even here (clamp_u8, ToUint8Clamp). What the module cannot give that way (a size that is not whole, a gradient
//! with no stops, a flat list of the wrong shape) goes back to the TypeScript with to_typescript, which does the work.

use crate::shapes::{coverage_of, outline_of, region_of, Px};
use crate::vector::{Knot, Subpath, VectorMask};
use rodeo_format::{js, polyclip, wasm::to_typescript, Obj, Value};
use std::f64::consts::PI;

/// A whole, non-negative, finite number: a size the TypeScript's typed arrays take as it is.
fn whole(x: f64) -> bool {
    x.is_finite() && x >= 0.0 && x.fract() == 0.0
}

/// The numbers of a value, or a hand-over to the TypeScript when it is not a list of numbers.
fn flat(v: &Value) -> Result<Vec<f64>, String> {
    v.nums().ok_or_else(|| to_typescript("not a list of numbers"))
}

/// The subpaths of a flat list the TypeScript writes (subpathsFlat): [count, then per subpath: closed (1 or 0), operation,
/// knot count, then six numbers a knot: preceding, anchor and leaving, x then y each]. A list of another shape goes back
/// to the TypeScript.
fn subpaths_of(nums: &[f64]) -> Result<Vec<Subpath>, String> {
    let bad = || to_typescript("the subpaths are not the flat list");
    let count = *nums.first().ok_or_else(bad)?;
    if !whole(count) {
        return Err(bad());
    }
    let mut at = 1usize;
    let mut out: Vec<Subpath> = Vec::new();
    for _ in 0..count as usize {
        if nums.len() < at + 3 {
            return Err(bad());
        }
        let closed = nums[at] != 0.0;
        let operation = nums[at + 1];
        let n = nums[at + 2];
        if !whole(n) {
            return Err(bad());
        }
        let n = n as usize;
        at += 3;
        if nums.len() < at + 6 * n {
            return Err(bad());
        }
        let mut knots: Vec<Knot> = Vec::with_capacity(n);
        for k in 0..n {
            let b = at + 6 * k;
            knots.push(Knot {
                preceding: [nums[b], nums[b + 1]],
                anchor: [nums[b + 2], nums[b + 3]],
                leaving: [nums[b + 4], nums[b + 5]],
            });
        }
        at += 6 * n;
        out.push(Subpath { closed, operation, knots });
    }
    if at != nums.len() {
        return Err(bad());
    }
    Ok(out)
}

/// An outline as the TypeScript's: { closed, points } with the points flat (x, y each).
fn outline_value(pts: &[Px], closed: bool) -> Value {
    let flat: Vec<f64> = pts.iter().flat_map(|p| [p.0, p.1]).collect();
    Obj::new().set("closed", Value::Bool(closed)).set("points", Value::F64s(flat)).into()
}

/// outlinesBox: the box round a flat list of points (x, y each): [x0, y0, x1, y1], or undefined when there are none.
pub fn outlines_box(input: &Value) -> Result<Value, String> {
    let nums = flat(input)?;
    let mut bx: Option<[f64; 4]> = None;
    for c in nums.chunks_exact(2) {
        bx = Some(match bx {
            None => [c[0], c[1], c[0], c[1]],
            Some([x0, y0, x1, y1]) => [js::min(x0, c[0]), js::min(y0, c[1]), js::max(x1, c[0]), js::max(y1, c[1])],
        });
    }
    Ok(match bx {
        Some(b) => Value::F64s(b.to_vec()),
        None => Value::Undefined,
    })
}

/// strokeOutlines: each subpath's outline (outlineOf) that has two points or more, as { closed, points } (flat).
pub fn stroke_outlines(input: &Value) -> Result<Value, String> {
    let subs = subpaths_of(&flat(input)?)?;
    let mut out: Vec<Value> = Vec::new();
    for sp in &subs {
        let pts = outline_of(&sp.knots, sp.closed);
        if pts.len() >= 2 {
            out.push(outline_value(&pts, sp.closed));
        }
    }
    Ok(Value::Arr(out))
}

/// A gradient's settings the map needs: its offset (per cent), angle, scale, and whether it is radial.
pub struct Grad {
    pub off: (f64, f64),
    pub angle: f64,
    pub scale: f64,
    pub radial: bool,
}

/// gradientMapPx over the box (x0, y0) to (x1, y1): the origin, the far point u, and the shape (1 linear, 2 radial).
pub fn map_of(g: &Grad, x0: f64, y0: f64, x1: f64, y1: f64) -> (Px, Px, f64) {
    let w = x1 - x0;
    let h = y1 - y0;
    let cx = x0 + w / 2.0 + (g.off.0 * w) / 100.0;
    let cy = y0 + h / 2.0 + (g.off.1 * h) / 100.0;
    let ratio = ((g.angle % 90.0) + 90.0) % 90.0;
    let length = (g.scale / 100.0) * (((90.0 - ratio) / 90.0) * w + (ratio / 90.0) * h);
    if g.radial {
        return ((cx, cy), (cx + length / 2.0, cy), 2.0);
    }
    let rad = (g.angle * PI) / 180.0;
    let dx = js::cos(rad);
    let dy = -js::sin(rad);
    ((cx - (dx * length) / 2.0, cy - (dy * length) / 2.0), (cx + (dx * length) / 2.0, cy + (dy * length) / 2.0), 1.0)
}

/// gradientMapPx: input [offset x, offset y, angle, scale, radial (1 or 0), box x0, y0, x1, y1]; gives [origin x, origin y,
/// u x, u y, shape].
pub fn gradient_map(input: &Value) -> Result<Value, String> {
    let n = flat(input)?;
    if n.len() != 9 {
        return Err(to_typescript("the gradient's numbers are not nine"));
    }
    let g = Grad { off: (n[0], n[1]), angle: n[2], scale: n[3], radial: n[4] != 0.0 };
    let (o, u, shape) = map_of(&g, n[5], n[6], n[7], n[8]);
    Ok(Value::F64s(vec![o.0, o.1, u.0, u.1, shape]))
}

/// A gradient colour stop: where it is, its colour, its opacity and its midpoint.
struct Stop {
    at: f64,
    rgb: [f64; 3],
    opacity: f64,
    midpoint: f64,
}

/// stopAt: the colour and opacity at t along the stops, the blend between the two either side bent by the midpoint.
fn stop_at(stops: &[Stop], t: f64) -> ([f64; 3], f64) {
    let first = &stops[0];
    let last = &stops[stops.len() - 1];
    if t <= first.at {
        return (first.rgb, first.opacity);
    }
    if t >= last.at {
        return (last.rgb, last.opacity);
    }
    for i in 0..stops.len() - 1 {
        let a = &stops[i];
        let b = &stops[i + 1];
        if t < a.at || t > b.at {
            continue;
        }
        let gap = b.at - a.at;
        let f0 = if gap > 0.0 { (t - a.at) / gap } else { 0.0 };
        let m = a.midpoint;
        let f = if f0 <= m {
            if m > 0.0 {
                (0.5 * f0) / m
            } else {
                1.0
            }
        } else if m < 1.0 {
            0.5 + (0.5 * (f0 - m)) / (1.0 - m)
        } else {
            1.0
        };
        let mix = |x: f64, y: f64| x + (y - x) * f;
        return ([mix(a.rgb[0], b.rgb[0]), mix(a.rgb[1], b.rgb[1]), mix(a.rgb[2], b.rgb[2])], mix(a.opacity, b.opacity));
    }
    (last.rgb, last.opacity)
}

/// ToUint8Clamp: what a Uint8ClampedArray stores for a number (NaN as 0, clamped to 0 to 255, half to even).
pub fn clamp_u8(x: f64) -> u8 {
    if x.is_nan() || x <= 0.0 {
        return 0;
    }
    if x >= 255.0 {
        return 255;
    }
    let f = x.floor();
    if f + 0.5 < x {
        return (f + 1.0) as u8;
    }
    if x < f + 0.5 {
        return f as u8;
    }
    let fi = f as u8;
    if fi % 2 == 0 {
        fi
    } else {
        fi + 1
    }
}

/// paintRgba: input { kind (0 solid, 1 gradient, 2 pattern), rgb (solid: three numbers), grad (the gradient's settings:
/// offset x, offset y, angle, scale, radial, reverse), stops (six numbers a stop: at, r, g, b, opacity, midpoint), w, h,
/// alpha (bytes, or undefined) }. Gives w × h × 4 bytes of straight RGBA.
pub fn paint_rgba(input: &Value) -> Result<Value, String> {
    let (w, h) = match (input.get("w").as_f64(), input.get("h").as_f64()) {
        (Some(w), Some(h)) if whole(w) && whole(h) => (w as usize, h as usize),
        _ => return Err(to_typescript("the picture's size is not whole")),
    };
    let kind = input.get("kind").as_f64().unwrap_or(f64::NAN);
    let mut out = vec![0u8; w * h * 4];
    if kind == 2.0 {
        return Ok(Value::Bytes(out));
    }
    let alpha = input.get("alpha").as_bytes();
    if kind == 0.0 {
        let c = flat(input.get("rgb"))?;
        if c.len() != 3 {
            return Err(to_typescript("the solid colour is not three numbers"));
        }
        let rgb = [c[0], c[1], c[2]];
        for i in 0..w * h {
            let af = match alpha {
                Some(a) => a.get(i).map_or(f64::NAN, |&v| v as f64 / 255.0),
                None => 1.0,
            };
            let o = i * 4;
            out[o] = clamp_u8(rgb[0]);
            out[o + 1] = clamp_u8(rgb[1]);
            out[o + 2] = clamp_u8(rgb[2]);
            out[o + 3] = clamp_u8(js::round(255.0 * 1.0 * af));
        }
        return Ok(Value::Bytes(out));
    }
    // a gradient
    let gr = flat(input.get("grad"))?;
    let st = flat(input.get("stops"))?;
    if gr.len() != 6 || st.is_empty() || st.len() % 6 != 0 {
        return Err(to_typescript("the gradient's settings or stops are not the flat list"));
    }
    let stops: Vec<Stop> = st
        .chunks_exact(6)
        .map(|s| Stop { at: s[0], rgb: [s[1], s[2], s[3]], opacity: s[4], midpoint: s[5] })
        .collect();
    let g = Grad { off: (gr[0], gr[1]), angle: gr[2], scale: gr[3], radial: gr[4] != 0.0 };
    let reverse = gr[5] != 0.0;
    let (origin, u, shape) = map_of(&g, 0.0, 0.0, w as f64, h as f64);
    let dx = u.0 - origin.0;
    let dy = u.1 - origin.1;
    let l = dx * dx + dy * dy;
    let len2 = if l == 0.0 || l.is_nan() { 1.0 } else { l };
    for y in 0..h {
        for x in 0..w {
            let i = y * w + x;
            let px = x as f64 + 0.5 - origin.0;
            let py = y as f64 + 0.5 - origin.1;
            let mut t = if shape == 2.0 { (px * px + py * py).sqrt() / len2.sqrt() } else { (px * dx + py * dy) / len2 };
            t = js::min(1.0, js::max(0.0, t));
            if reverse {
                t = 1.0 - t;
            }
            let (rgb, opacity) = stop_at(&stops, t);
            let af = match alpha {
                Some(a) => a.get(i).map_or(f64::NAN, |&v| v as f64 / 255.0),
                None => 1.0,
            };
            let o = i * 4;
            out[o] = clamp_u8(rgb[0]);
            out[o + 1] = clamp_u8(rgb[1]);
            out[o + 2] = clamp_u8(rgb[2]);
            out[o + 3] = clamp_u8(js::round(255.0 * opacity * af));
        }
    }
    Ok(Value::Bytes(out))
}

/// coverageOf: input { regions (each polygon its rings, each ring its flat points), left, top, w, h }; gives the w × h
/// coverage (0 or 1) as a Float32Array's values.
pub fn coverage(input: &Value) -> Result<Value, String> {
    let bad = || to_typescript("the regions are not the flat rings");
    let mut regions: polyclip::MultiPoly = Vec::new();
    for poly in input.get("regions").as_arr().ok_or_else(bad)? {
        let mut rings: polyclip::Poly = Vec::new();
        for ring in poly.as_arr().ok_or_else(bad)? {
            let n = ring.nums().ok_or_else(bad)?;
            rings.push(n.chunks_exact(2).map(|c| [c[0], c[1]]).collect());
        }
        regions.push(rings);
    }
    let left = input.get("left").as_f64().ok_or_else(bad)?;
    let top = input.get("top").as_f64().ok_or_else(bad)?;
    let (w, h) = match (input.get("w").as_f64(), input.get("h").as_f64()) {
        (Some(w), Some(h)) if whole(w) && whole(h) => (w as usize, h as usize),
        _ => return Err(to_typescript("the box is not whole")),
    };
    let out = coverage_of(&regions, left, top, w, h);
    Ok(Value::F32s(out.iter().map(|&v| v as f32).collect()))
}

/// regionOf: input { subpaths (the flat list of subpathsFlat), inverted, w, h }; gives the polygons, each its rings, each
/// ring its flat points. A clipping that fails goes back to the TypeScript.
pub fn region(input: &Value) -> Result<Value, String> {
    let subpaths = subpaths_of(&flat(input.get("subpaths"))?)?;
    let inverted = input.get("inverted").as_bool() == Some(true);
    let w = input.get("w").as_f64().ok_or_else(|| to_typescript("the canvas is not a number"))?;
    let h = input.get("h").as_f64().ok_or_else(|| to_typescript("the canvas is not a number"))?;
    let vm = VectorMask { disabled: false, inverted, subpaths };
    let polys = region_of(&vm, w, h)?;
    let out: Vec<Value> = polys
        .iter()
        .map(|poly| {
            Value::Arr(
                poly.iter()
                    .map(|ring| Value::F64s(ring.iter().flat_map(|p: &[f64; 2]| [p[0], p[1]]).collect()))
                    .collect(),
            )
        })
        .collect();
    Ok(Value::Arr(out))
}
