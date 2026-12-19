//! focusPathShapes.ts's focusTargets, step for step (the same float operations in the same order as the TypeScript body):
//! module 32, op 3201, every device's beam point in one call. Its helpers (segments, the path's length, the point along it,
//! the closest point on it) are kept as the TypeScript has them, in the same order.
//!
//! focusTargets(devices, path, closed, mode): devices and the path as lists of x, y pairs, closed (1 or 0), and the mode
//! (0 closest, 1 evenly between, 2 evenly inside). Output: each device's beam point as x, y pairs, in the devices' order.

use std::cmp::Ordering;

use rodeo_format::js;
use rodeo_format::Value;

use crate::cable_shapes::{code_in, flag, flat_points};
use crate::detail::{finite, P};

fn at(x: f64, y: f64) -> P {
    P { x, y }
}

/** size(a, b): the distance between two points (Math.hypot). */
fn size(a: P, b: P) -> f64 {
    js::hypot2(b.x - a.x, b.y - a.y)
}

/** segments(path, closed): the path's segments, and a closed path's last back to its first when it doesn't already meet it. */
fn segments(path: &[P], closed: bool) -> Vec<(P, P)> {
    let mut out = Vec::new();
    for i in 0..path.len().saturating_sub(1) {
        out.push((path[i], path[i + 1]));
    }
    if closed && path.len() > 2 {
        let last = path[path.len() - 1];
        if js::hypot2(last.x - path[0].x, last.y - path[0].y) > 1e-9 {
            out.push((last, path[0]));
        }
    }
    out
}

/** pathLength(path, closed) */
fn path_length(path: &[P], closed: bool) -> f64 {
    let mut total = 0.0;
    for (a, b) in segments(path, closed) {
        total = total + size(a, b);
    }
    total
}

/** pointAlong(path, closed, s): the point s along the path from its start. */
fn point_along(path: &[P], closed: bool, s: f64) -> P {
    let mut left = s;
    let segs = segments(path, closed);
    for &(a, b) in &segs {
        let d = size(a, b);
        if left <= d && d > 0.0 {
            return at(a.x + ((b.x - a.x) * left) / d, a.y + ((b.y - a.y) * left) / d);
        }
        left -= d;
    }
    match segs.last() {
        Some(&(_, end)) => end,
        None => path.first().copied().unwrap_or(at(0.0, 0.0)),
    }
}

/** closestOnPath(p, path, closed): the path's closest point to p, and how far along it that is. */
fn closest_on_path(p: P, path: &[P], closed: bool) -> (P, f64) {
    let mut best_at = path[0];
    let mut best_along = 0.0;
    let mut best_d = f64::INFINITY;
    let mut walked = 0.0;
    for (a, b) in segments(path, closed) {
        let d = size(a, b);
        let t = if d > 0.0 {
            js::min(1.0, js::max(0.0, ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / (d * d)))
        } else {
            0.0
        };
        let q = at(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t);
        let away = js::hypot2(q.x - p.x, q.y - p.y);
        if away < best_d {
            best_d = away;
            best_at = q;
            best_along = walked + d * t;
        }
        walked += d;
    }
    (best_at, best_along)
}

/** focusTargets(devices, path, closed, mode): each device's beam point, in the devices' order. */
fn focus_targets(devices: &[P], path: &[P], closed: bool, mode: u8) -> Vec<P> {
    if path.is_empty() {
        return Vec::new();
    }
    if mode == 0 {
        return devices.iter().map(|&d| closest_on_path(d, path, closed).0).collect();
    }
    let length = path_length(path, closed);
    let n = devices.len();
    if !(length > 0.0) {
        return devices.iter().map(|_| path[0]).collect();
    }
    let spot = |i: usize| -> f64 {
        if mode == 2 {
            ((i as f64 + 0.5) * length) / n as f64
        } else if closed {
            (i as f64 * length) / n as f64
        } else if n == 1 {
            length / 2.0
        } else {
            (i as f64 * length) / (n as f64 - 1.0)
        }
    };
    // (device index, along, x, y), ordered along the path, then by x, then by y
    let mut order: Vec<(usize, f64, f64, f64)> = devices
        .iter()
        .enumerate()
        .map(|(i, d)| (i, closest_on_path(*d, path, closed).1, d.x, d.y))
        .collect();
    order.sort_by(|a, b| {
        let c1 = a.1 - b.1;
        if c1 < 0.0 {
            return Ordering::Less;
        }
        if c1 > 0.0 {
            return Ordering::Greater;
        }
        let c2 = a.2 - b.2;
        if c2 < 0.0 {
            return Ordering::Less;
        }
        if c2 > 0.0 {
            return Ordering::Greater;
        }
        let c3 = a.3 - b.3;
        if c3 < 0.0 {
            Ordering::Less
        } else if c3 > 0.0 {
            Ordering::Greater
        } else {
            Ordering::Equal
        }
    });
    let mut out = vec![at(0.0, 0.0); n];
    for (rank, d) in order.iter().enumerate() {
        out[d.0] = point_along(path, closed, spot(rank));
    }
    out
}

/** focusTargets(devices, path, closed, mode): module 32, op 3201. */
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => {
            let devices_flat = input.at(0).nums().ok_or_else(|| rodeo_format::wasm::to_typescript("the devices are not a list of numbers"))?;
            finite(&devices_flat)?;
            let path_flat = input.at(1).nums().ok_or_else(|| rodeo_format::wasm::to_typescript("the path is not a list of numbers"))?;
            finite(&path_flat)?;
            let devices: Vec<P> = devices_flat.chunks_exact(2).map(|c| at(c[0], c[1])).collect();
            let path: Vec<P> = path_flat.chunks_exact(2).map(|c| at(c[0], c[1])).collect();
            let closed = flag(input.at(2), "closed")?;
            let mode = code_in(input.at(3), "the distribution", 2.0)?;
            Ok(Value::from(flat_points(&focus_targets(&devices, &path, closed, mode))))
        }
        _ => Err(format!("no operation {own} in focus_path")),
    }
}
