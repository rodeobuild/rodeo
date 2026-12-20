//! The 2D tools' per-pointer-move hit tests (module 26, ops 2601 and 2602), ported step for step from the editor's
//! reshape tool (web/src/app/tools/reshape.ts: nearest, edgeAt) and ../src/toolHits.ts, which keeps the TypeScript
//! bodies. The view comes as six numbers (View.toScreen: the centre, the scale, half the canvas, the plan's rotation),
//! and every point as x, y pairs, one list per target, so the module maps each point to the screen and scans them in
//! one call.
//!
//! Input, one flat list of numbers: [cx, cy, scale, halfW, halfH, rotation, reach, sx, sy, nT, offsets (nT + 1
//! numbers: target t's points are the pairs from offsets[t] to offsets[t + 1]), edges (nT numbers, op 2602 only),
//! then the x, y pairs]. Op 2601 (nearest) answers the point nearest the screen point (sx, sy) within reach, as
//! [target, index]; op 2602 (edge) the edge (index to index + 1, wrapping) nearest it, with target t's first `edges[t]`
//! edges. [-1, -1] is no hit. Ties keep the first found (a strict `<`), as the TypeScript does.

use rodeo_format::js;
use rodeo_format::Value;

/// The view as View.toScreen maps a point: the rotation's cosine and sine are read once (View.turn reads them for each
/// point, to the same values).
struct Screen {
    cx: f64,
    cy: f64,
    scale: f64,
    half_w: f64,
    half_h: f64,
    rotation: f64,
    c: f64,
    s: f64,
}

impl Screen {
    fn new(v: &[f64]) -> Screen {
        let rotation = n(v, 5);
        let (c, s) = if rotation == 0.0 { (1.0, 0.0) } else { (js::cos(rotation), js::sin(rotation)) };
        Screen { cx: n(v, 0), cy: n(v, 1), scale: n(v, 2), half_w: n(v, 3), half_h: n(v, 4), rotation, c, s }
    }

    /// View.toScreen of the world point (x, y).
    fn map(&self, x: f64, y: f64) -> (f64, f64) {
        let (dx, dy) = (x - self.cx, y - self.cy);
        let (rx, ry) = if self.rotation == 0.0 {
            (dx, dy)
        } else {
            (self.c * dx - self.s * dy, self.s * dx + self.c * dy)
        };
        (rx * self.scale + self.half_w, self.half_h - ry * self.scale)
    }
}

/// The number at `i`, or NaN past the end (JavaScript's undefined read as a number).
fn n(v: &[f64], i: usize) -> f64 {
    v.get(i).copied().unwrap_or(f64::NAN)
}

/// The header of a call: the screen mapping, the reach, the pointer, and the target count.
struct Call {
    screen: Screen,
    reach: f64,
    sx: f64,
    sy: f64,
    offsets: Vec<usize>,
    edges: Vec<usize>,
    xy: usize,
}

fn read(v: &[f64], with_edges: bool) -> Call {
    let nt = n(v, 9) as usize;
    let offsets: Vec<usize> = (0..=nt).map(|i| n(v, 10 + i) as usize).collect();
    let mut at = 10 + nt + 1;
    let mut edges = Vec::new();
    if with_edges {
        edges = (0..nt).map(|i| n(v, at + i) as usize).collect();
        at += nt;
    }
    Call { screen: Screen::new(v), reach: n(v, 6), sx: n(v, 7), sy: n(v, 8), offsets, edges, xy: at }
}

/// The screen point of the k-th point (x, y pair) of the list.
fn point(v: &[f64], c: &Call, k: usize) -> (f64, f64) {
    let i = c.xy + 2 * k;
    c.screen.map(n(v, i), n(v, i + 1))
}

/// distToSegment (geom.ts) of the screen point p to the segment a to b.
fn dist_to_segment(p: (f64, f64), a: (f64, f64), b: (f64, f64)) -> f64 {
    let vx = b.0 - a.0;
    let vy = b.1 - a.1;
    let len2 = vx * vx + vy * vy;
    let t = if len2 > 0.0 {
        let q = ((p.0 - a.0) * vx + (p.1 - a.1) * vy) / len2;
        if q < 0.0 {
            0.0
        } else if q > 1.0 {
            1.0
        } else {
            q
        }
    } else {
        0.0
    };
    js::hypot(&[a.0 + vx * t - p.0, a.1 + vy * t - p.1])
}

pub fn call(own: u32, input: Value) -> Result<Value, String> {
    let v = input.nums().ok_or("the tool hit test's numbers")?;
    match own {
        1 => Ok(nearest(&v)),
        2 => Ok(edge(&v)),
        3 => Ok(wall_crossings(&v)),
        4 => Ok(Value::Num(side_of_outline(&v))),
        _ => Err(format!("no operation {}", 2600 + own)),
    }
}

/// reshape's nearest: the point of any target nearest the pointer within reach, the first on a tie.
fn nearest(v: &[f64]) -> Value {
    let c = read(v, false);
    let mut best: Option<(usize, usize)> = None;
    let mut best_d = c.reach;
    for t in 0..c.offsets.len() - 1 {
        for k in c.offsets[t]..c.offsets[t + 1] {
            let a = point(v, &c, k);
            let d = js::hypot(&[a.0 - c.sx, a.1 - c.sy]);
            if d < best_d {
                best = Some((t, k - c.offsets[t]));
                best_d = d;
            }
        }
    }
    hit(best)
}

/// reshape's edgeAt: the edge of any target nearest the pointer within reach; a target's edge i runs from point i to
/// point (i + 1) % n, n being the target's point count.
fn edge(v: &[f64]) -> Value {
    let c = read(v, true);
    let mut best: Option<(usize, usize)> = None;
    let mut best_d = c.reach;
    let p = (c.sx, c.sy);
    for t in 0..c.offsets.len() - 1 {
        let base = c.offsets[t];
        let len = c.offsets[t + 1] - base;
        for i in 0..c.edges[t] {
            let a = point(v, &c, base + i);
            let b = point(v, &c, base + (i + 1) % len);
            let d = dist_to_segment(p, a, b);
            if d < best_d {
                best = Some((t, i));
                best_d = d;
            }
        }
    }
    hit(best)
}

fn hit(best: Option<(usize, usize)>) -> Value {
    match best {
        Some((t, i)) => Value::Nums(vec![t as f64, i as f64]),
        None => Value::Nums(vec![-1.0, -1.0]),
    }
}

/// split's wallCrossings (op 2603): input [ax, ay, bx, by, then each wall's start x, y and end x, y]. The answer is
/// three numbers a wall the line crosses: its index, and the point where they cross (t in (0, 1), u in [0, 1]), in
/// list order. A wall parallel to the line (den 0) is never crossed; NaN fails the tests, as in the TypeScript.
fn wall_crossings(v: &[f64]) -> Value {
    let (ax, ay) = (n(v, 0), n(v, 1));
    let (lx, ly) = (n(v, 2) - ax, n(v, 3) - ay);
    let mut out = Vec::new();
    for i in 0..(v.len() - 4) / 4 {
        let s = 4 + 4 * i;
        let (sx, sy) = (v[s], v[s + 1]);
        let (dx, dy) = (v[s + 2] - sx, v[s + 3] - sy);
        let den = dx * ly - dy * lx;
        if den == 0.0 {
            continue;
        }
        let t = ((ax - sx) * ly - (ay - sy) * lx) / den;
        let u = ((ax - sx) * dy - (ay - sy) * dx) / den;
        if t > 0.0 && t < 1.0 && u >= 0.0 && u <= 1.0 {
            out.extend([i as f64, sx + dx * t, sy + dy * t]);
        }
    }
    Value::Nums(out)
}

/// split's sideOfShape from an outline (op 2604): input [ax, ay, bx, by, closed (0 or 1), then the outline's x, y
/// pairs]. A closed outline is judged by the average of its points, an open one by the middle of its length (the
/// TypeScript's sideOfOutlineTs). No points give 0.
fn side_of_outline(v: &[f64]) -> f64 {
    let a = (n(v, 0), n(v, 1));
    let b = (n(v, 2), n(v, 3));
    let closed = n(v, 4) != 0.0;
    let pts = &v[5..];
    let count = pts.len() / 2;
    if count == 0 {
        return 0.0;
    }
    if closed {
        let (mut cx, mut cy) = (0.0, 0.0);
        for i in 0..count {
            cx = cx + pts[2 * i] / count as f64;
            cy = cy + pts[2 * i + 1] / count as f64;
        }
        return side_of_point(cx, cy, a, b);
    }
    let mut total = 0.0;
    for i in 1..count {
        total += js::hypot(&[pts[2 * (i - 1)] - pts[2 * i], pts[2 * (i - 1) + 1] - pts[2 * i + 1]]);
    }
    let mut left = total / 2.0;
    for i in 1..count {
        let (px, py) = (pts[2 * (i - 1)], pts[2 * (i - 1) + 1]);
        let d = js::hypot(&[px - pts[2 * i], py - pts[2 * i + 1]]);
        if d >= left && d > 0.0 {
            let t = left / d;
            return side_of_point(px + (pts[2 * i] - px) * t, py + (pts[2 * i + 1] - py) * t, a, b);
        }
        left -= d;
    }
    side_of_point(pts[2 * (count - 1)], pts[2 * (count - 1) + 1], a, b)
}

/// geom's sideOf: which side of the line a to b the point lies on, 0 on it (within 1e-9).
fn side_of_point(px: f64, py: f64, a: (f64, f64), b: (f64, f64)) -> f64 {
    let len = js::hypot(&[a.0 - b.0, a.1 - b.1]);
    if len <= 1e-9 {
        return 0.0;
    }
    let offset = ((b.0 - a.0) * (py - a.1) - (b.1 - a.1) * (px - a.0)) / len;
    if offset > 1e-9 {
        1.0
    } else if offset < -1e-9 {
        -1.0
    } else {
        0.0
    }
}
