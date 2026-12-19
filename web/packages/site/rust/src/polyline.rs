//! geom's polyline maths as a crate module: the points, offsetPolyline (geom.rs offset_polyline, which mirrors geom.ts) and
//! what it uses. Copied for the site's builders (the fence, the curb, the road), the same operations in the same order,
//! so the same values to the bit.

use rodeo_format::{js, Value};

const GEOM_EPS: f64 = 1e-9;

#[derive(Clone, Copy, Debug)]
pub(crate) struct P {
    pub(crate) x: f64,
    pub(crate) y: f64,
}

pub(crate) fn add(a: P, b: P, k: f64) -> P {
    P { x: a.x + b.x * k, y: a.y + b.y * k }
}

pub(crate) fn sub(a: P, b: P) -> P {
    P { x: a.x - b.x, y: a.y - b.y }
}

pub(crate) fn scale_by(a: P, k: f64) -> P {
    P { x: a.x * k, y: a.y * k }
}

pub(crate) fn cross(a: P, b: P) -> f64 {
    a.x * b.y - a.y * b.x
}

pub(crate) fn dot(a: P, b: P) -> f64 {
    a.x * b.x + a.y * b.y
}

/// geom's dist: Math.hypot of the difference
pub(crate) fn dist(a: P, b: P) -> f64 {
    js::hypot(&[a.x - b.x, a.y - b.y])
}

pub(crate) fn normalized(v: P) -> P {
    let len = js::hypot(&[v.x, v.y]);
    if len > GEOM_EPS {
        scale_by(v, 1.0 / len)
    } else {
        P { x: 0.0, y: 0.0 }
    }
}

pub(crate) fn unit_vector(a: P, b: P) -> P {
    normalized(sub(b, a))
}

pub(crate) fn intersect_lines(p: P, pd: P, q: P, qd: P) -> Option<P> {
    let den = cross(pd, qd);
    let scale = js::hypot(&[pd.x, pd.y]) * js::hypot(&[qd.x, qd.y]);
    if !(den.abs() > 1e-12 * scale) {
        return None;
    }
    let s = cross(sub(q, p), qd) / den;
    Some(add(p, pd, s))
}

/// Offsets an open or closed polyline by d along the left normal of each edge (offsetPolyline). None when the offset
/// collapses an edge, or d is not finite.
pub(crate) fn offset_polyline(pts: &[P], closed: bool, d: f64) -> Option<Vec<P>> {
    if !d.is_finite() {
        return None;
    }
    // repeated points have no direction; a closed outline may repeat its first point at the end
    let mut src: Vec<P> = Vec::new();
    for &p in pts {
        let keep = match src.last() {
            None => true,
            Some(&last) => dist(last, p) > GEOM_EPS,
        };
        if keep {
            src.push(p);
        }
    }
    if closed && src.len() > 1 && dist(src[0], src[src.len() - 1]) <= GEOM_EPS {
        src.pop();
    }
    let n = src.len();
    if n < if closed { 3 } else { 2 } {
        return None;
    }
    let edges = if closed { n } else { n - 1 };
    let mut dirs: Vec<P> = Vec::with_capacity(edges);
    let mut normals: Vec<P> = Vec::with_capacity(edges);
    for e in 0..edges {
        let u = unit_vector(src[e], src[(e + 1) % n]);
        dirs.push(u);
        normals.push(P { x: -u.y, y: u.x });
    }
    // where edge e starts on its offset line
    let start = |e: usize| -> P { add(src[e], normals[e], d) };

    let mut out: Vec<P> = Vec::with_capacity(n);
    for i in 0..n {
        let in_edge: Option<usize> = if closed {
            Some((i + n - 1) % n)
        } else if i > 0 {
            Some(i - 1)
        } else {
            None
        };
        let out_edge: Option<usize> = if i < edges { Some(i) } else { None };
        match (in_edge, out_edge) {
            (None, Some(o)) => out.push(start(o)),
            (Some(ie), None) => out.push(add(src[i], normals[ie], d)),
            (Some(ie), Some(oe)) => out.push(intersect_lines(start(ie), dirs[ie], start(oe), dirs[oe]).unwrap_or_else(|| start(oe))),
            (None, None) => return None,
        }
    }

    // an offset edge that turns back on itself or shrinks to nothing means the offset has collapsed
    for e in 0..edges {
        let a = out[e];
        let b = out[(e + 1) % n];
        if dist(a, b) <= GEOM_EPS || dot(sub(b, a), dirs[e]) <= 0.0 {
            return None;
        }
    }
    Some(out)
}

/// A list of polylines, kept as one flat list of x, y pairs and the number of points in each. Shared by the site's builders.
#[derive(Default)]
pub(crate) struct Lines {
    flat: Vec<f64>,
    counts: Vec<f64>,
}

impl Lines {
    pub(crate) fn push(&mut self, pts: &[P]) {
        for p in pts {
            self.flat.push(p.x);
            self.flat.push(p.y);
        }
        self.counts.push(pts.len() as f64);
    }

    pub(crate) fn value(&self) -> Value {
        Value::Arr(vec![Value::F64s(self.flat.clone()), Value::Nums(self.counts.clone())])
    }
}

/// geom's signedArea (the shoelace sum, half, the same order of terms). Shared by the site's builders.
pub(crate) fn signed_area(pts: &[P]) -> f64 {
    let mut sum = 0.0;
    let n = pts.len();
    let mut j = n.wrapping_sub(1);
    for i in 0..n {
        sum += pts[j].x * pts[i].y - pts[i].x * pts[j].y;
        j = i;
    }
    sum / 2.0
}
