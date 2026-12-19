//! hedgerowShapes.ts's hedgerow, step for step (the same float operations in the same order, trigonometry, Math.round,
//! Math.min, Math.max and Math.sign through js::, so the same values to the bit): op 1001 hedgerow. The path crosses as a
//! flat list of x, y pairs; the options as one flat list of numbers in the order hedgerowOpts writes them. The seeded
//! random (the sine hash of a billow or segment) is hedgerowShapes.ts's `random`, the same arithmetic. The outlines use
//! polyline.rs's dist, add, sub and intersect_lines.
//!
//! The result is `[1, message]` when the hedgerow can't be drawn as set, or `[0, outlines, length, area]` otherwise, the
//! outlines as a list of polylines `[flat, counts]` (a flat list of x, y pairs and the number of points in each).

use crate::polyline::{add, dist, intersect_lines, sub, P};
use rodeo_format::{js, Value};

/// hedgerowShapes.ts's MAX_POINTS: most points an edge draws
const MAX_POINTS: f64 = 50000.0;
const EPS: f64 = 1e-6;
/// a rounded corner's step, radians
const ARC_STEP: f64 = std::f64::consts::PI / 18.0;
/// an edge turning more than this at a corner starts a new run of billows or plant line there
const SHARP: f64 = (25.0 * std::f64::consts::PI) / 180.0;
/// points of a billow's arc
const BILLOW_STEPS: f64 = 6.0;
/// a mitre reaching further than this many times its offset is cut square
const MITRE_LIMIT: f64 = 4.0;

const MSG_LONGER: &str = "Click a longer path for the hedgerow.";
const MSG_TOO_WIDE: &str = "The hedgerow is too wide for its path's tightest corner; narrow it or widen the corner.";
const MSG_TOO_MANY: &str = "That makes too many billows or plant line segments; set them longer.";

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

/// hedgerowShapes.ts's Hedgerow options, read from the flat list.
struct Opts {
    smooth: bool,
    /// 0 centre, 1 left, 2 right
    align: u32,
    width: f64,
    /// 0 standard, 1 cloud, 2 line
    border: u32,
    concave: bool,
    billow_size: f64,
    billow_height: f64,
    variability: f64,
    segment: f64,
    thickness: f64,
}

fn opts_of(n: &[f64]) -> Result<Opts, String> {
    if n.len() != 10 {
        return Err("the hedgerow's options come as 10 numbers".into());
    }
    Ok(Opts {
        smooth: n[0] != 0.0,
        align: n[1] as u32,
        width: n[2],
        border: n[3] as u32,
        concave: n[4] != 0.0,
        billow_size: n[5],
        billow_height: n[6],
        variability: n[7],
        segment: n[8],
        thickness: n[9],
    })
}

fn error(msg: &str) -> Value {
    Value::Arr(vec![Value::Num(1.0), Value::Str(msg.to_string())])
}

/// unit(a, b): the direction from a to b (no guard for a zero length, as the TypeScript)
fn unit(a: P, b: P) -> P {
    let d = dist(a, b);
    P { x: (b.x - a.x) / d, y: (b.y - a.y) / d }
}

/// left(u)
fn left(u: P) -> P {
    P { x: -u.y, y: u.x }
}

/// right(u)
fn right(u: P) -> P {
    P { x: u.y, y: -u.x }
}

/// geom's signedArea: half the shoelace sum, the same order of terms
fn signed_area(pts: &[P]) -> f64 {
    let mut sum = 0.0;
    let n = pts.len();
    let mut j = n.wrapping_sub(1);
    for i in 0..n {
        sum += pts[j].x * pts[i].y - pts[i].x * pts[j].y;
        j = i;
    }
    sum / 2.0
}

/// `pts` offset `d` to its left, each corner where its offset sides meet (cut square past MITRE_LIMIT, or with `smooth`
/// rounded about the corner where it is the turn's outside). None when an offset side turns back on itself.
fn side(pts: &[P], closed: bool, d: f64, smooth: bool) -> Option<Vec<P>> {
    if d.abs() <= EPS {
        return Some(pts.to_vec());
    }
    let n = pts.len();
    let edges = if closed { n } else { n - 1 };
    let dirs: Vec<P> = (0..edges).map(|e| unit(pts[e], pts[(e + 1) % n])).collect();
    let mut corners: Vec<Vec<P>> = Vec::with_capacity(n);
    for i in 0..n {
        let v = pts[i];
        let in_e: Option<usize> = if closed {
            Some((i + n - 1) % n)
        } else if i > 0 {
            Some(i - 1)
        } else {
            None
        };
        let out_e: Option<usize> = if i < edges { Some(i) } else { None };
        let (ie, oe) = match (in_e, out_e) {
            (Some(ie), Some(oe)) => (ie, oe),
            (None, Some(oe)) => {
                corners.push(vec![add(v, left(dirs[oe]), d)]);
                continue;
            }
            (Some(ie), None) => {
                corners.push(vec![add(v, left(dirs[ie]), d)]);
                continue;
            }
            (None, None) => return None,
        };
        let u = dirs[ie];
        let w = dirs[oe];
        let cross = u.x * w.y - u.y * w.x;
        let dot = u.x * w.x + u.y * w.y;
        let turn = js::atan2(cross, dot);
        let a = add(v, left(u), d);
        let b = add(v, left(w), d);
        if turn.abs() < EPS {
            corners.push(vec![b]);
        } else if d * cross < 0.0 && smooth {
            // the turn's outside, rounded about the corner
            let from = js::atan2(a.y - v.y, a.x - v.x);
            let steps = js::max(1.0, (turn.abs() / ARC_STEP).ceil());
            let k_count = steps as usize;
            let mut arc = Vec::with_capacity(k_count + 1);
            for k in 0..=k_count {
                let ang = from + (turn * k as f64) / steps;
                let off = P { x: js::cos(ang), y: js::sin(ang) };
                arc.push(add(v, off, d.abs()));
            }
            corners.push(arc);
        } else {
            let m = intersect_lines(a, u, b, w);
            match m {
                Some(m) if dist(m, v) <= MITRE_LIMIT * d.abs() => corners.push(vec![m]),
                _ => corners.push(vec![a, b]),
            }
        }
    }
    // each offset side runs forwards, from its start corner's last point to its end corner's first
    for e in 0..edges {
        let p = *corners[e].last()?;
        let q = corners[(e + 1) % n][0];
        let s = sub(q, p);
        if s.x * dirs[e].x + s.y * dirs[e].y <= EPS {
            return None;
        }
    }
    Some(corners.into_iter().flatten().collect())
}

/// The point `t` along the polyline `run`.
fn point_at(run: &[P], t: f64) -> P {
    let mut t = t;
    for i in 1..run.len() {
        let len = dist(run[i - 1], run[i]);
        if t <= len || i == run.len() - 1 {
            return if len > 0.0 { add(run[i - 1], unit(run[i - 1], run[i]), js::min(t, len)) } else { run[i] };
        }
        t -= len;
    }
    run[0]
}

/// The polyline's direction `t` along it.
fn tangent_at(run: &[P], t: f64) -> P {
    let mut t = t;
    for i in 1..run.len() {
        let len = dist(run[i - 1], run[i]);
        if (t <= len || i == run.len() - 1) && len > 0.0 {
            return unit(run[i - 1], run[i]);
        }
        t -= len;
    }
    P { x: 1.0, y: 0.0 }
}

/// Points of an arc from `p` towards `q` rising `rise` to the right of p→q (negative: to its left).
fn billow(p: P, q: P, rise: f64) -> Vec<P> {
    let c = dist(p, q);
    if !(c > EPS) || rise.abs() <= EPS {
        return vec![p];
    }
    let u = unit(p, q);
    let n = right(u);
    let s = js::min(rise.abs(), c / 2.0);
    let sign = js::sign(rise);
    let r = (c * c) / 4.0 / (2.0 * s) + s / 2.0;
    let mid = add(p, u, c / 2.0);
    let centre = add(mid, n, -sign * (r - s));
    // the rise is at most a semicircle's, so the arc is its circle's short way round
    let half = js::asin(js::min(1.0, c / 2.0 / r));
    let mut out = Vec::with_capacity(BILLOW_STEPS as usize);
    for i in 0..(BILLOW_STEPS as usize) {
        let phi = -half + (2.0 * half * i as f64) / BILLOW_STEPS;
        out.push(add(add(centre, n, sign * r * js::cos(phi)), u, r * js::sin(phi)));
    }
    out
}

/// A repeatable number from 0 to 1 for billow or segment `k` of run `r` of outline `seed`.
fn random(seed: f64, r: f64, k: f64) -> f64 {
    let x = js::sin(k * 12.9898 + r * 78.233 + seed * 37.719) * 43758.5453;
    x - x.floor()
}

/// The closed ring cut at its sharp corners into runs, each from one sharp corner to the next (its end the next run's
/// start); a ring without one is one run round from its first point back to it.
fn runs_of(ring: &[P]) -> Vec<Vec<P>> {
    let n = ring.len();
    let mut sharp: Vec<usize> = Vec::new();
    for i in 0..n {
        let u = unit(ring[(i + n - 1) % n], ring[i]);
        let w = unit(ring[i], ring[(i + 1) % n]);
        if js::atan2(u.x * w.y - u.y * w.x, u.x * w.x + u.y * w.y).abs() > SHARP {
            sharp.push(i);
        }
    }
    if sharp.is_empty() {
        let mut run = ring.to_vec();
        run.push(ring[0]);
        return vec![run];
    }
    let m = sharp.len();
    (0..m)
        .map(|j| {
            let s = sharp[j];
            let end = sharp[(j + 1) % m];
            let mut run: Vec<P> = Vec::new();
            let mut i = s;
            loop {
                run.push(ring[i]);
                if i == end && run.len() > 1 {
                    break;
                }
                i = (i + 1) % n;
            }
            run
        })
        .collect()
}

/// ring's edge as the hedgerow draws it, its outside away from the hedge when `outside`; None when that makes too many points.
fn edge(ring: &[P], outside: bool, o: &Opts, seed: f64) -> Option<Vec<P>> {
    if o.border == 0 {
        return Some(ring.to_vec());
    }
    // counter-clockwise, so the right of travel is out of the ring
    let ccw: Vec<P> = if signed_area(ring) > 0.0 {
        ring.to_vec()
    } else {
        ring.iter().rev().copied().collect()
    };
    let mut out: Vec<P> = Vec::new();
    for (r, run) in runs_of(&ccw).iter().enumerate() {
        let r = r as f64;
        let mut len = 0.0;
        for i in 1..run.len() {
            len += dist(run[i - 1], run[i]);
        }
        if !(len > EPS) {
            continue;
        }
        let size = if o.border == 1 { o.billow_size } else { o.segment };
        let count = js::max(1.0, js::round(len / size));
        if out.len() as f64 + count * BILLOW_STEPS > MAX_POINTS {
            return None;
        }
        // a NaN count is no steps, as Array.from's length NaN is none
        let steps = count as usize;
        if o.border == 1 {
            // billows' lengths vary about the set size, fitted to the run
            let weights: Vec<f64> = (0..steps)
                .map(|k| 1.0 + (o.variability / 100.0) * (random(seed, r, k as f64) - 0.5))
                .collect();
            let total: f64 = weights.iter().fold(0.0, |s, w| s + w);
            // out of the hedge is out of the ring for its outside outline, into the ring for its inside one
            let sign = if outside != o.concave { 1.0 } else { -1.0 };
            let mut at = 0.0;
            for w in weights {
                let p = point_at(run, at);
                at += (len * w) / total;
                let q = point_at(run, js::min(at, len));
                let chord = dist(p, q);
                out.extend(billow(p, q, sign * js::min(chord / 2.0, (o.billow_height * chord) / o.billow_size)));
            }
        } else {
            for k in 0..steps {
                let kf = k as f64;
                let t = (len * kf) / count;
                let p = point_at(run, t);
                if k == 0 {
                    out.push(p);
                    continue;
                }
                let n = right(tangent_at(run, t));
                out.push(add(p, n, (random(seed, r, kf) - 0.5) * o.thickness));
            }
        }
    }
    if out.len() >= 3 {
        Some(out)
    } else {
        None
    }
}

/// hedgerow(path, closed, h): the outlines, the length and the area; or the message the TypeScript gives (the options'
/// problems are checked there, once).
fn hedgerow(path: &[P], closed: bool, o: &Opts) -> Result<(Vec<Vec<P>>, f64, f64), &'static str> {
    let mut pts: Vec<P> = path.iter().enumerate().filter(|(i, p)| *i == 0 || dist(**p, path[i - 1]) > EPS).map(|(_, p)| *p).collect();
    if closed && pts.len() > 1 && dist(pts[0], pts[pts.len() - 1]) <= EPS {
        pts.pop();
    }
    if pts.len() < (if closed { 3 } else { 2 }) {
        return Err(MSG_LONGER);
    }
    let (l, r) = match o.align {
        1 => (o.width, 0.0),
        2 => (0.0, -o.width),
        _ => (o.width / 2.0, -o.width / 2.0),
    };
    let a = side(&pts, closed, l, o.smooth);
    let b = side(&pts, closed, r, o.smooth);
    let (a, b) = match (a, b) {
        (Some(a), Some(b)) => (a, b),
        _ => return Err(MSG_TOO_WIDE),
    };
    let mut length = 0.0;
    for i in 1..pts.len() {
        length += dist(pts[i - 1], pts[i]);
    }
    if closed {
        length += dist(pts[pts.len() - 1], pts[0]);
    }
    let bands: Vec<Vec<P>> = if closed {
        if signed_area(&a).abs() >= signed_area(&b).abs() {
            vec![a, b]
        } else {
            vec![b, a]
        }
    } else {
        let mut band = a.clone();
        band.extend(b.iter().rev().copied());
        vec![band]
    };
    let area = if closed {
        signed_area(&bands[0]).abs() - signed_area(&bands[1]).abs()
    } else {
        signed_area(&bands[0]).abs()
    };
    if !(area > EPS) {
        return Err(MSG_LONGER);
    }
    // a closed hedge's outside is out of its outer outline and into its inner one
    let outlines: Vec<Option<Vec<P>>> = bands.iter().enumerate().map(|(i, ring)| edge(ring, i == 0, o, i as f64)).collect();
    if outlines.iter().any(|x| x.is_none()) {
        return Err(MSG_TOO_MANY);
    }
    Ok((outlines.into_iter().flatten().collect(), length, area))
}

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => {
            let path = match input.at(0) {
                Value::F64s(f) => f,
                _ => return Err("the path must be a Float64Array".into()),
            };
            if path.len() % 2 != 0 {
                return Err("the path comes in pairs".into());
            }
            if path.iter().any(|v| !v.is_finite()) {
                return Err("a hedgerow point is not finite".into());
            }
            let pts: Vec<P> = path.chunks_exact(2).map(|c| P { x: c[0], y: c[1] }).collect();
            let closed = input.at(1).as_f64().ok_or("closed is a number")? != 0.0;
            let nums = input.at(2).nums().ok_or("the options are a number list")?;
            if !nums.iter().all(|v| v.is_finite()) {
                return Err("a hedgerow option is not finite".into());
            }
            let o = opts_of(&nums)?;
            Ok(match hedgerow(&pts, closed, &o) {
                Ok((outlines, length, area)) => {
                    let mut lines = Lines::default();
                    for ring in &outlines {
                        lines.push(ring);
                    }
                    Value::Arr(vec![Value::Num(0.0), lines.value(), Value::Num(length), Value::Num(area)])
                }
                Err(msg) => error(msg),
            })
        }
        _ => Err(format!("no hedgerow operation {own}")),
    }
}
