//! Small path and dash functions of svg's writer (write.ts): pathData, visiblePathData and dashPattern, step for step, so the
//! same strings and numbers to the bit. A coordinate is written as write.ts's num does: toFixed(3), its trailing zeros and
//! point taken off, and "-0" as "0"; a non-finite one is "0".
//!
//! Operations (see lib.rs):
//!   41 pathData(closed (1 or 0), points as a flat list of x and y)                      string or null
//!   42 visiblePathData(closed (1 or 0), hidden indexes, points as a flat list of x, y)  string or null
//!   43 dashPattern(needed (1 or 0), scale, the dashes of the line style)                 numbers or null
//!   44 the batch of pathData and visiblePathData requests svgFromGather defers          a string per request (see below)

use rodeo_format::js;
use rodeo_format::Value;

/// write.ts's num: a coordinate in SVG's text.
pub fn num(v: f64) -> String {
    if !v.is_finite() {
        return "0".to_string();
    }
    let mut s = js::to_fixed(v, 3);
    if s.contains('.') {
        while s.ends_with('0') {
            s.pop();
        }
        if s.ends_with('.') {
            s.pop();
        }
    }
    if s == "-0" {
        "0".to_string()
    } else {
        s
    }
}

/// The points of a flat list of x and y.
fn points_of(flat: &[f64]) -> Vec<[f64; 2]> {
    flat.chunks_exact(2).map(|c| [c[0], c[1]]).collect()
}

/// write.ts's pathData.
fn path_data(points: &[[f64; 2]], closed: bool) -> Option<String> {
    if points.len() < 2 {
        return None;
    }
    let mut d = String::from("M");
    for (k, p) in points.iter().enumerate() {
        if k > 0 {
            d.push_str(" L");
        }
        d.push_str(&num(p[0]));
        d.push(' ');
        d.push_str(&num(-p[1]));
    }
    Some(if closed { format!("{d} Z") } else { d })
}

/// write.ts's visiblePathData: the path's segments, the hidden ones left out (a segment is hidden by its index).
fn visible_path_data(points: &[[f64; 2]], hidden: &[f64], closed: bool) -> Option<String> {
    let n = points.len();
    let segs: isize = if closed { n as isize } else { n as isize - 1 };
    let mut d = String::new();
    let mut open = false;
    for i in 0..segs.max(0) as usize {
        if hidden.iter().any(|&h| h == i as f64) {
            open = false;
            continue;
        }
        let a = points[i];
        let b = points[(i + 1) % n];
        if !open {
            d.push_str(&format!("M{} {}", num(a[0]), num(-a[1])));
        }
        d.push_str(&format!(" L{} {}", num(b[0]), num(-b[1])));
        open = true;
    }
    if d.is_empty() {
        None
    } else {
        Some(d)
    }
}

/// write.ts's dashPattern: the dash lengths in millimetres at the scale; an odd list is repeated. Null when a length is
/// not a finite non-negative one, or none is positive.
fn dash_pattern(list0: &[f64], scale: f64) -> Option<Vec<f64>> {
    let list: Vec<f64> = if list0.len() % 2 == 1 { list0.iter().chain(list0.iter()).copied().collect() } else { list0.to_vec() };
    let pattern: Vec<f64> = list.iter().map(|&d| d * 25.4 * scale).collect();
    if !pattern.iter().all(|d| d.is_finite() && *d >= 0.0) || !pattern.iter().any(|&d| d > 0.0) {
        return None;
    }
    Some(pattern)
}

/// Operations 41 to 43 (see the top of this file).
pub fn call(op: u32, input: &Value) -> Result<Value, String> {
    let flag = |i: usize| input.at(i).as_f64() == Some(1.0);
    let nums = |i: usize| input.at(i).nums().unwrap_or_default();
    Ok(match op {
        41 => match path_data(&points_of(&nums(1)), flag(0)) {
            Some(d) => Value::Str(d),
            None => Value::Null,
        },
        42 => match visible_path_data(&points_of(&nums(2)), &nums(1), flag(0)) {
            Some(d) => Value::Str(d),
            None => Value::Null,
        },
        43 => {
            let scale = input.at(1).as_f64().unwrap_or(f64::NAN);
            if !flag(0) {
                Value::Null
            } else {
                match dash_pattern(&nums(2), scale) {
                    Some(p) => Value::Nums(p),
                    None => Value::Null,
                }
            }
        }
        44 => {
            // a batch of pathData (visible 0) and visiblePathData (visible 1) requests, all of them non-null on the
            // TypeScript's test: hdr holds, per request, visible, closed, its point count, its hidden count and the hidden
            // indexes; flat holds every request's points as x and y. Answers a string per request, in order (null where
            // a request is empty, which the TypeScript then writes itself).
            let hdr = nums(0);
            let flat = nums(1);
            let mut out = Vec::new();
            let (mut at, mut p) = (0usize, 0usize);
            while at < hdr.len() {
                if at + 4 > hdr.len() {
                    return Err("path batch: header cut short".to_string());
                }
                let visible = hdr[at] == 1.0;
                let closed = hdr[at + 1] == 1.0;
                let n = hdr[at + 2] as usize;
                let nh = hdr[at + 3] as usize;
                if at + 4 + nh > hdr.len() || p + 2 * n > flat.len() {
                    return Err("path batch: request cut short".to_string());
                }
                let hidden = &hdr[at + 4..at + 4 + nh];
                let points = points_of(&flat[p..p + 2 * n]);
                let text = if visible { visible_path_data(&points, hidden, closed) } else { path_data(&points, closed) };
                out.push(match text {
                    Some(d) => Value::Str(d),
                    None => Value::Null,
                });
                at += 4 + nh;
                p += 2 * n;
            }
            Value::Arr(out)
        }
        _ => return Err(format!("no operation {op}")),
    })
}
