//! kit.ts's solids and rings, copied for the modules that build whole objects in Rust (furniture so far). Each function
//! names the kit.ts function it copies and keeps its float operations in the same order, so the faces come out to the
//! bit. The ring and solid helpers that stair.rs already copies are copied again here rather than shared, so a module
//! can change its own copy without touching the others.

use rodeo_format::js;
use std::f64::consts::PI;

/** A 2D point. */
#[derive(Clone, Copy, Debug)]
pub struct P {
    pub x: f64,
    pub y: f64,
}

pub type P3 = [f64; 3];
/** A flat face: its corners' x, y, z one after another. */
pub type Face = Vec<f64>;

/** JavaScript's truthiness of a number: not 0, not -0, not NaN. */
pub fn truthy(x: f64) -> bool {
    x != 0.0 && !x.is_nan()
}

/** kit.ts's ringArea: half the shoelace sum, positive counter-clockwise. */
pub fn ring_area(ring: &[P]) -> f64 {
    let mut a = 0.0;
    for i in 0..ring.len() {
        let (p, q) = (ring[i], ring[(i + 1) % ring.len()]);
        a += p.x * q.y - q.x * p.y;
    }
    a / 2.0
}

/** kit.ts's ccw: the ring running counter-clockwise (a copy). */
pub fn kit_ccw(ring: &[P]) -> Vec<P> {
    if ring_area(ring) < 0.0 {
        ring.iter().rev().copied().collect()
    } else {
        ring.to_vec()
    }
}

pub fn dist(a: P, b: P) -> f64 {
    js::hypot(&[b.x - a.x, b.y - a.y])
}

/** kit.ts's cleanRing with the default tolerance 0.01. */
pub fn clean_ring(ring: &[P]) -> Vec<P> {
    let tol = 0.01;
    let mut out: Vec<P> = Vec::new();
    for &p in ring {
        if out.is_empty() || dist(out[out.len() - 1], p) > tol {
            out.push(p);
        }
    }
    while out.len() > 1 && dist(out[0], out[out.len() - 1]) <= tol {
        out.pop();
    }
    out
}

/** kit.ts's rectRing. */
pub fn rect_ring(x0: f64, y0: f64, x1: f64, y1: f64) -> Vec<P> {
    vec![
        P { x: js::min(x0, x1), y: js::min(y0, y1) },
        P { x: js::max(x0, x1), y: js::min(y0, y1) },
        P { x: js::max(x0, x1), y: js::max(y0, y1) },
        P { x: js::min(x0, x1), y: js::max(y0, y1) },
    ]
}

/** kit.ts's arcPoints: `steps` rounded (at least 1), the first point at a0 and the last at a1, in degrees. */
pub fn arc_points(center: P, radius: f64, a0: f64, a1: f64, steps: f64) -> Vec<P> {
    let n = js::max(1.0, js::round(steps));
    (0..=(n as usize))
        .map(|i| {
            let a = ((a0 + ((a1 - a0) * i as f64) / n) * PI) / 180.0;
            P { x: center.x + radius * js::cos(a), y: center.y + radius * js::sin(a) }
        })
        .collect()
}

/** kit.ts's circleRing: arcPoints over a whole turn, without its last point. */
pub fn circle_ring(center: P, radius: f64, sides: f64) -> Vec<P> {
    let mut pts = arc_points(center, radius, 0.0, 360.0, sides);
    pts.pop();
    pts
}

/** kit.ts's slopedPrism with no holes: bottom and top give the height at each ring point. */
pub fn sloped_prism(ring: &[P], bottom: &dyn Fn(P) -> f64, top: &dyn Fn(P) -> f64) -> Vec<Face> {
    let outer = kit_ccw(&clean_ring(ring));
    if outer.len() < 3 {
        return Vec::new();
    }
    let mut faces: Vec<Face> = Vec::new();
    let n = outer.len();
    for i in 0..n {
        let (a, b) = (outer[i], outer[(i + 1) % n]);
        let mut side = vec![a.x, a.y, bottom(a), b.x, b.y, bottom(b), b.x, b.y, top(b), a.x, a.y, top(a)];
        let (ta, ba) = (top(a), bottom(a));
        let (tb, bb) = (top(b), bottom(b));
        // a side with no height at one end is a triangle
        if (ta - ba).abs() < 1e-9 {
            side.drain(9..12);
        } else if (tb - bb).abs() < 1e-9 {
            side.drain(6..9);
        }
        if side.len() >= 9 && ((ta - ba).abs() > 1e-9 || (tb - bb).abs() > 1e-9) {
            faces.push(side);
        }
    }
    faces.push(outer.iter().flat_map(|&p| [p.x, p.y, top(p)]).collect());
    faces.push(outer.iter().rev().flat_map(|&p| [p.x, p.y, bottom(p)]).collect());
    faces
}

/** kit.ts's prism with no holes. */
pub fn prism(ring: &[P], z0: f64, z1: f64) -> Vec<Face> {
    let (lo, hi) = (js::min(z0, z1), js::max(z0, z1));
    sloped_prism(ring, &|_| lo, &|_| hi)
}

/** kit.ts's box: a box between two opposite corners. */
pub fn boxed(x0: f64, y0: f64, z0: f64, x1: f64, y1: f64, z1: f64) -> Vec<Face> {
    prism(&rect_ring(x0, y0, x1, y1), z0, z1)
}

/** kit.ts's cylinder: a prism over circleRing. */
pub fn cylinder(center: P, radius: f64, z0: f64, z1: f64, sides: f64) -> Vec<Face> {
    prism(&circle_ring(center, radius, sides), z0, z1)
}

/** kit.ts's norm: a unit vector, or zero for a zero vector. */
pub fn norm3(a: P3) -> P3 {
    let l = js::hypot3(a[0], a[1], a[2]);
    if l > 1e-12 {
        [a[0] / l, a[1] / l, a[2] / l]
    } else {
        [0.0, 0.0, 0.0]
    }
}

pub fn sub3(a: P3, b: P3) -> P3 {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

pub fn cross3(a: P3, b: P3) -> P3 {
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}

pub fn at3(p: P3, s: P3, a: f64, n: P3, b: f64) -> P3 {
    [p[0] + s[0] * a + n[0] * b, p[1] + s[1] * a + n[1] * b, p[2] + s[2] * a + n[2] * b]
}

/** kit.ts's frame: the side (level, to the left of travel) and the up of a section standing across direction u. */
pub fn frame3(u: P3) -> (P3, P3) {
    let level = js::hypot(&[u[0], u[1]]);
    let side: P3 = if level > 1e-9 { [-u[1] / level, u[0] / level, 0.0] } else { [0.0, 1.0, 0.0] };
    (side, norm3(cross3(u, side)))
}

/** kit.ts's skin: faces joining a run of sections, capped at both ends. */
pub fn skin(sections: &[Vec<P3>]) -> Vec<Face> {
    let mut faces: Vec<Face> = Vec::new();
    for i in 0..sections.len().saturating_sub(1) {
        let (a, b) = (&sections[i], &sections[i + 1]);
        for k in 0..a.len() {
            let n = (k + 1) % a.len();
            let mut face: Face = Vec::with_capacity(12);
            face.extend_from_slice(&a[k]);
            face.extend_from_slice(&a[n]);
            face.extend_from_slice(&b[n]);
            face.extend_from_slice(&b[k]);
            faces.push(face);
        }
    }
    if let Some(first) = sections.first() {
        faces.push(first.iter().rev().flat_map(|p| p.iter().copied()).collect());
        faces.push(sections[sections.len() - 1].iter().flat_map(|p| p.iter().copied()).collect());
    }
    faces
}

/** kit.ts's swept: a section (across, up) swept along the path, mitred at the bends. */
pub fn swept(path: &[P3], section: &[(f64, f64)]) -> Vec<Face> {
    let (mut lens, mut coords) = (Vec::new(), Vec::new());
    swept_flat(path, section, &mut lens, &mut coords);
    let mut out = Vec::with_capacity(lens.len());
    let mut at = 0usize;
    for &l in &lens {
        let n = l as usize;
        out.push(coords[at..at + n].to_vec());
        at += n;
    }
    out
}

/// swept as flat numbers: each face's corner count into `lens`, its coordinates one after another into `coords`, the
/// faces in the order skin gives them (the same values, to the bit, as swept's faces). Nothing is made per corner.
pub fn swept_flat(path: &[P3], section: &[(f64, f64)], lens: &mut Vec<f64>, coords: &mut Vec<f64>) {
    // the path without the points that repeat the one before (a step of nothing)
    let mut pts: Vec<P3> = Vec::with_capacity(path.len());
    for (i, p) in path.iter().enumerate() {
        if i == 0 {
            pts.push(*p);
            continue;
        }
        let d = sub3(*p, path[i - 1]);
        if js::hypot3(d[0], d[1], d[2]) > 1e-6 {
            pts.push(*p);
        }
    }
    if pts.len() < 2 {
        return;
    }
    let np = pts.len();
    let m = section.len();
    let dir = |i: usize| norm3(sub3(pts[i + 1], pts[i]));
    // the section at each path point, point j of section i at sections[i * m + j]
    let mut sections: Vec<P3> = Vec::with_capacity(np * m);
    for i in 0..np {
        let before = dir(i.saturating_sub(1));
        let after = dir((np - 2).min(i));
        let t = norm3([before[0] + after[0], before[1] + after[1], before[2] + after[2]]);
        // JavaScript's `t[0] || t[1] || t[2]`: a NaN is not truthy either
        let across = if truthy(t[0]) || truthy(t[1]) || truthy(t[2]) { t } else { after };
        let (side, up) = frame3(across);
        // a mitre is wider than the bar by one over the cosine of half the bend
        let cos = js::max(0.3, before[0] * t[0] + before[1] * t[1] + before[2] * t[2]);
        let level = js::hypot(&[before[0], before[1]]) > 1e-9 && js::hypot(&[after[0], after[1]]) > 1e-9;
        let (ka, kb) = if level { (1.0 / cos, 1.0) } else { (1.0, 1.0 / cos) };
        for &(a, b) in section {
            sections.push(at3(pts[i], side, a * ka, up, b * kb));
        }
    }
    // skin: a quad between each pair of neighbouring sections' corners, then the two caps
    for i in 0..np - 1 {
        for k in 0..m {
            let n = (k + 1) % m;
            lens.push(12.0);
            for p in [sections[i * m + k], sections[i * m + n], sections[(i + 1) * m + n], sections[(i + 1) * m + k]] {
                coords.extend_from_slice(&p);
            }
        }
    }
    lens.push((3 * m) as f64);
    for j in (0..m).rev() {
        coords.extend_from_slice(&sections[j]);
    }
    lens.push((3 * m) as f64);
    for j in 0..m {
        coords.extend_from_slice(&sections[(np - 1) * m + j]);
    }
}

/** kit.ts's roundBar: a round bar of `sides` corners swept along the path. */
pub fn round_bar(path: &[P3], radius: f64, sides: usize) -> Vec<Face> {
    let section: Vec<(f64, f64)> = (0..sides)
        .map(|i| {
            let t = (2.0 * PI * i as f64) / sides as f64;
            (radius * js::cos(t), radius * js::sin(t))
        })
        .collect();
    swept(path, &section)
}

/** kit.ts's moved: faces moved by (dx, dy, dz). */
pub fn moved(faces: &[Face], dx: f64, dy: f64, dz: f64) -> Vec<Face> {
    faces
        .iter()
        .map(|f| f.iter().enumerate().map(|(i, &v)| v + if i % 3 == 0 { dx } else if i % 3 == 1 { dy } else { dz }).collect())
        .collect()
}

/** kit.ts's turned about the origin: faces turned `deg` degrees counter-clockwise about an upright line. */
pub fn turned(faces: &[Face], deg: f64) -> Vec<Face> {
    let r = (deg * PI) / 180.0;
    let (c, s) = (js::cos(r), js::sin(r));
    faces
        .iter()
        .map(|f| {
            let mut out = f.clone();
            let mut i = 0;
            while i < f.len() {
                let (dx, dy) = (f[i] - 0.0, f[i + 1] - 0.0);
                out[i] = 0.0 + dx * c - dy * s;
                out[i + 1] = 0.0 + dx * s + dy * c;
                i += 3;
            }
            out
        })
        .collect()
}

/** kit.ts's rot about the origin: a point turned `deg` degrees counter-clockwise. */
pub fn rot(p: P, deg: f64) -> P {
    let r = (deg * PI) / 180.0;
    let (c, s) = (js::cos(r), js::sin(r));
    let (dx, dy) = (p.x - 0.0, p.y - 0.0);
    P { x: 0.0 + dx * c - dy * s, y: 0.0 + dx * s + dy * c }
}

/// kit.ts's turned about a point: faces turned `deg` degrees counter-clockwise about an upright line through `about`.
pub fn turned_about(faces: &[Face], deg: f64, about: P) -> Vec<Face> {
    let r = (deg * PI) / 180.0;
    let (c, s) = (js::cos(r), js::sin(r));
    faces
        .iter()
        .map(|f| {
            let mut out = f.clone();
            let mut i = 0;
            while i < f.len() {
                let (dx, dy) = (f[i] - about.x, f[i + 1] - about.y);
                out[i] = about.x + dx * c - dy * s;
                out[i + 1] = about.y + dx * s + dy * c;
                i += 3;
            }
            out
        })
        .collect()
}
