//! ../../src/sliceMath.ts's autoSlices, step for step. Module 13 (slices).
//!   1301 autoSlices(w, h, users: x0, y0, x1, y1 for each user slice, flat) -> x0, y0, x1, y1 for each auto slice, flat,
//!        in the TypeScript's order (bands top to bottom, spans left to right, a piece merged into the one above it
//!        when both have the same left and right edges). The TypeScript rebuilds the objects.
//! The other slice maths stay in TypeScript: they run on a few rectangles per pointer event, and cropRgba is already
//! one copy per row of a slice (porting it would copy the whole picture into the module on each slice).

use rodeo_format::Value;
use std::cmp::Ordering;

/// A rectangle as autoSlices builds its pieces.
#[derive(Clone, Copy)]
struct Piece {
    x0: f64,
    x1: f64,
    y0: f64,
    y1: f64,
}

/// uniqueSorted (sliceMath.ts): the values without repeats, in numeric order. A stable sort keeps the first of each
/// equal run in its original place, which is the first occurrence a Set keeps.
fn unique_sorted(values: &[f64]) -> Vec<f64> {
    let mut v = values.to_vec();
    v.sort_by(|a, b| a.partial_cmp(b).unwrap_or(Ordering::Equal));
    v.dedup_by(|a, b| a == b);
    v
}

/// autoSlices (sliceMath.ts), step for step. Requires finite numbers (the TypeScript routes only those).
fn auto_slices(w: f64, h: f64, users: &[[f64; 4]]) -> Vec<Piece> {
    // the horizontal bands are cut at every user slice's top and bottom edge
    let mut ys_in = vec![0.0, h];
    for u in users {
        ys_in.push(u[1]);
        ys_in.push(u[3]);
    }
    let ys_in: Vec<f64> = ys_in.into_iter().filter(|&v| v >= 0.0 && v <= h).collect();
    let ys = unique_sorted(&ys_in);
    // each band's pieces, top band first
    let mut bands: Vec<(f64, f64, Vec<(f64, f64)>)> = Vec::new();
    for j in 0..ys.len().saturating_sub(1) {
        let (y0, y1) = (ys[j], ys[j + 1]);
        // a user slice spans the band when it covers it top to bottom
        let spanning: Vec<&[f64; 4]> = users.iter().filter(|u| u[1] <= y0 && u[3] >= y1).collect();
        let mut xs_in = vec![0.0, w];
        for u in &spanning {
            xs_in.push(u[0]);
            xs_in.push(u[2]);
        }
        let xs_in: Vec<f64> = xs_in.into_iter().filter(|&v| v >= 0.0 && v <= w).collect();
        let xs = unique_sorted(&xs_in);
        let cy = (y0 + y1) / 2.0;
        let mut spans = Vec::new();
        for i in 0..xs.len().saturating_sub(1) {
            let cx = (xs[i] + xs[i + 1]) / 2.0;
            let inside = spanning.iter().any(|u| cx >= u[0] && cx <= u[2] && cy >= u[1] && cy <= u[3]);
            if !inside {
                spans.push((xs[i], xs[i + 1]));
            }
        }
        bands.push((y0, y1, spans));
    }
    // a piece merges into the piece above it when both have the same left and right edges
    let mut out: Vec<Piece> = Vec::new();
    let mut above: Vec<usize> = Vec::new();
    for (y0, y1, spans) in bands {
        let mut current: Vec<usize> = Vec::new();
        for (x0, x1) in spans {
            let found = above.iter().copied().find(|&i| out[i].x0 == x0 && out[i].x1 == x1 && out[i].y1 == y0);
            match found {
                Some(i) => {
                    out[i].y1 = y1;
                    current.push(i);
                }
                None => {
                    out.push(Piece { x0, x1, y0, y1 });
                    current.push(out.len() - 1);
                }
            }
        }
        above = current;
    }
    out
}

fn num(v: &Value) -> f64 {
    v.as_f64().unwrap_or(f64::NAN)
}

pub fn call(own: u32, input: Value) -> Result<Value, String> {
    match own {
        1 => {
            let (w, h) = (num(input.at(0)), num(input.at(1)));
            let flat = match input.at(2) {
                Value::F64s(a) => a,
                _ => return Err("a Float64Array of users was expected".into()),
            };
            if flat.len() % 4 != 0 {
                return Err("four numbers a user slice".into());
            }
            let users: Vec<[f64; 4]> = flat.chunks(4).map(|c| [c[0], c[1], c[2], c[3]]).collect();
            let pieces = auto_slices(w, h, &users);
            let mut out = Vec::with_capacity(pieces.len() * 4);
            for p in pieces {
                out.extend_from_slice(&[p.x0, p.y0, p.x1, p.y1]);
            }
            Ok(Value::F64s(out))
        }
        _ => Err(format!("no operation {own}")),
    }
}
