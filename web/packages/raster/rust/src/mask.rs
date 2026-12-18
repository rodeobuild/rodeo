//! ../../src/select/ops.ts's mask builders, step for step: rectMask, ellipseMask and polygonMask, each a whole mask in one
//! call. Module 8. Operations (op % 100):
//!   1 rectMask(w, h, x0, y0, x1, y1)                 -> the mask's bytes
//!   2 ellipseMask(w, h, x0, y0, x1, y1, antiAlias)   -> bytes (the points come from js::cos and js::sin, as Math's do)
//!   3 polygonMask(w, h, xy, antiAlias)               xy: x and y of each point, flat -> bytes (even-odd, four sub-rows)
//! Every number is a finite f64 of at most 1e12 and every size a whole positive count; the TypeScript checks that
//! before it calls, so an out-of-range input never reaches here as a number that would overflow a sort.

use rodeo_format::js;
use rodeo_format::Value;

use crate::select::to255;

/// `Math.max(0, Math.min(a1, b1) - Math.max(a0, b0))`: the overlap of two spans, never negative.
fn overlap(a0: f64, a1: f64, b0: f64, b1: f64) -> f64 {
    js::max(0.0, js::min(a1, b1) - js::max(a0, b0))
}

/// rectMask: each pixel's covered share of the box x0…x1 × y0…y1 (pixel edges, fractional allowed).
pub fn rect_mask(w: usize, h: usize, x0: f64, y0: f64, x1: f64, y1: f64) -> Vec<u8> {
    let mut out = vec![0u8; w * h];
    for y in 0..h {
        let yf = y as f64;
        let oy = overlap(yf, yf + 1.0, y0, y1);
        if oy <= 0.0 {
            continue;
        }
        for x in 0..w {
            let xf = x as f64;
            let ox = overlap(xf, xf + 1.0, x0, x1);
            if ox > 0.0 {
                out[y * w + x] = to255(ox * oy * 255.0);
            }
        }
    }
    out
}

/// polygonMask: the area inside a closed polygon of points (even-odd; anti-aliased from four sub-rows, or the middle
/// of each pixel when not). `pts` are the points in order, the last joined back to the first.
pub fn polygon_mask(w: usize, h: usize, pts: &[(f64, f64)], anti_alias: bool) -> Vec<u8> {
    let mut out = vec![0u8; w * h];
    if pts.len() < 3 {
        return out;
    }
    let sub = if anti_alias { 4usize } else { 1 };
    let mut acc = vec![0f64; w * h];
    let mut xs: Vec<f64> = Vec::new();
    for y in 0..h {
        for s in 0..sub {
            let yy = y as f64 + (s as f64 + 0.5) / sub as f64;
            xs.clear();
            for k in 0..pts.len() {
                let a = pts[k];
                let b = pts[(k + 1) % pts.len()];
                if (a.1 <= yy && b.1 > yy) || (b.1 <= yy && a.1 > yy) {
                    xs.push(a.0 + ((yy - a.1) * (b.0 - a.0)) / (b.1 - a.1));
                }
            }
            // a stable sort on finite values gives the order JavaScript's (p, q) => p - q sort gives
            xs.sort_by(|p, q| p.partial_cmp(q).unwrap_or(std::cmp::Ordering::Equal));
            let mut k = 0;
            while k + 1 < xs.len() {
                let xa = xs[k];
                let xb = xs[k + 1];
                if !anti_alias {
                    let mut x = js::max(0.0, (xa - 0.5).ceil());
                    while x < w as f64 && x + 0.5 < xb {
                        acc[y * w + x as usize] += 1.0;
                        x += 1.0;
                    }
                } else {
                    let mut x = js::max(0.0, xa.floor());
                    while x < w as f64 && x < xb {
                        let cover = js::min(xb, x + 1.0) - js::max(xa, x);
                        if cover > 0.0 {
                            acc[y * w + x as usize] += cover;
                        }
                        x += 1.0;
                    }
                }
                k += 2;
            }
        }
    }
    for p in 0..out.len() {
        out[p] = to255((acc[p] / sub as f64) * 255.0);
    }
    out
}

/// ellipseMask: the polygon of an ellipse inscribed in the box, with 96 to 4096 points by its larger radius.
pub fn ellipse_mask(w: usize, h: usize, x0: f64, y0: f64, x1: f64, y1: f64, anti_alias: bool) -> Vec<u8> {
    let rx = (x1 - x0).abs() / 2.0;
    let ry = (y1 - y0).abs() / 2.0;
    let cx = (x0 + x1) / 2.0;
    let cy = (y0 + y1) / 2.0;
    let n = (2.0 * std::f64::consts::PI * js::max(rx, ry)).ceil();
    let n = if n < 96.0 {
        96
    } else if n > 4096.0 {
        4096
    } else {
        n as usize
    };
    let mut pts = Vec::with_capacity(n);
    for k in 0..n {
        let a = (k as f64 / n as f64) * 2.0 * std::f64::consts::PI;
        pts.push((cx + rx * js::cos(a), cy + ry * js::sin(a)));
    }
    polygon_mask(w, h, &pts, anti_alias)
}

fn flag(v: &Value) -> bool {
    matches!(v, Value::Bool(true))
}

fn num(v: &Value) -> f64 {
    v.as_f64().unwrap_or(f64::NAN)
}

pub fn call(own: u32, input: Value) -> Result<Value, String> {
    let w = num(input.at(0)) as usize;
    let h = num(input.at(1));
    let h = h as usize;
    match own {
        1 => Ok(Value::Bytes(rect_mask(
            w,
            h,
            num(input.at(2)),
            num(input.at(3)),
            num(input.at(4)),
            num(input.at(5)),
        ))),
        2 => Ok(Value::Bytes(ellipse_mask(
            w,
            h,
            num(input.at(2)),
            num(input.at(3)),
            num(input.at(4)),
            num(input.at(5)),
            flag(input.at(6)),
        ))),
        3 => {
            let xy = input.at(2).nums().unwrap_or_default();
            let pts: Vec<(f64, f64)> = xy.chunks_exact(2).map(|c| (c[0], c[1])).collect();
            Ok(Value::Bytes(polygon_mask(w, h, &pts, flag(input.at(3)))))
        }
        _ => Err(format!("no operation {own} in mask")),
    }
}
