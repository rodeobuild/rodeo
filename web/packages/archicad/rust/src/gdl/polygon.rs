//! polygon.ts in Rust (slice F3a of the GDL port): GDL polygon lists with status codes turned into contours with their arcs
//! divided, the signed area of a ring, and the triangulation of a polygon with holes (ear clipping after bridging each hole
//! to the outline). Probes: 321 contours (its contours and warnings), 322 signedArea, 323 triangulate.
//! Math functions go through js (the engine's own), `**` through js::pow, and Math.hypot through js::hypot2.

use super::runtime::{arc_segments, default_state, DrawState, TRIANGULATE_SHARE};
use rodeo_format::{js, Value as Tree};

/// A point of a GDL polygon list: its coordinates, its status (a sum of bits, or a code of 100 and up) and its tag.
#[derive(Clone, Copy)]
pub struct PolyPoint {
    pub x: f64,
    pub y: f64,
    pub status: f64,
    pub tag: f64,
}

/// A closed contour: its points, and per edge i (pts[i] to pts[i+1]) the status bits and tag of the point it starts from.
pub struct Contour {
    pub pts: Vec<[f64; 2]>,
    pub edge_status: Vec<f64>,
    pub edge_tag: Vec<f64>,
}

const EPS: f64 = 1e-9;
const TWO_PI: f64 = 2.0 * std::f64::consts::PI;

fn near(a: [f64; 2], b: [f64; 2]) -> bool {
    (a[0] - b[0]).abs() <= EPS && (a[1] - b[1]).abs() <= EPS
}

fn mod2pi(a: f64) -> f64 {
    ((a % TWO_PI) + TWO_PI) % TWO_PI
}

/// Signed area of a ring: positive when it runs counter-clockwise.
pub fn signed_area(pts: &[[f64; 2]]) -> f64 {
    let n = pts.len();
    let mut s = 0.0;
    for i in 0..n {
        let a = pts[i];
        let b = pts[(i + 1) % n];
        s += a[0] * b[1] - b[0] * a[1];
    }
    s / 2.0
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Kind {
    Vertex,
    Start,
    Close,
    Tangent,
    Centre,
    Relative,
    Polar,
    TangentLength,
    TangentialArc,
    RadiusArc,
    CentreEnd,
    CentreAngle,
    Unknown,
}

/// What a status row does: its kind and the bits it carries.
fn decode(status: f64) -> (Kind, f64) {
    if status < 100.0 {
        return (Kind::Vertex, status);
    }
    if status >= 600.0 && status < 700.0 {
        return (Kind::Start, status - 600.0);
    }
    if status >= 700.0 && status < 800.0 {
        return (Kind::Close, status - 700.0);
    }
    if status >= 800.0 && status < 900.0 {
        return (Kind::Tangent, status - 800.0);
    }
    if status >= 900.0 && status < 1000.0 {
        return (Kind::Centre, status - 900.0);
    }
    if status < 200.0 {
        return (Kind::Relative, status - 100.0);
    }
    if status < 300.0 {
        return (Kind::Polar, status - 200.0);
    }
    if status < 400.0 {
        return (Kind::TangentLength, status - 300.0);
    }
    if status >= 1000.0 && status < 2000.0 {
        return (Kind::TangentialArc, status - 1000.0);
    }
    if status >= 2000.0 && status < 3000.0 {
        return (Kind::RadiusArc, status - 2000.0);
    }
    if status >= 3000.0 && status < 4000.0 {
        return (Kind::CentreEnd, status - 3000.0);
    }
    if status >= 4000.0 && status < 5000.0 {
        return (Kind::CentreAngle, status - 4000.0);
    }
    (Kind::Unknown, 15.0)
}

#[derive(Clone, Copy)]
struct Node {
    p: [f64; 2],
    bits: f64,
    tag: f64,
}

/// The contour being built and the state the status codes read: the last centre and the direction of travel.
struct Builder<'a> {
    state: &'a DrawState,
    /// charges the budget for the arc points made (a non-finite count charges nothing)
    spend: &'a mut dyn FnMut(f64),
    /// the budget left, read before each arc's points are made (its segments are cut to it)
    room: &'a mut dyn FnMut() -> f64,
    out: Vec<Contour>,
    cur: Vec<Node>,
    centre: Option<[f64; 2]>,
    tangent: Option<[f64; 2]>,
    /// the points the arcs of this call have made (see arc_count)
    made: f64,
}

impl<'a> Builder<'a> {
    fn charge(&mut self, n: f64) {
        if n.is_finite() {
            (self.spend)(n);
        }
    }

    /// The points an arc may make, at most `want`: the triangulation is quadratic in the points, so the charge for the
    /// arcs is the square of their total (an arc pays the growth of that square) and an arc keeps within the room left.
    fn arc_count(&mut self, want: f64) -> f64 {
        let r = (self.room)();
        let made = self.made;
        let cap = if r.is_finite() { (made * made + r.max(0.0) * TRIANGULATE_SHARE).sqrt().floor() - made } else { f64::INFINITY };
        let n = js::max(1.0, js::min(want, cap));
        self.charge(((n * (2.0 * made + n)) / TRIANGULATE_SHARE).ceil());
        self.made += n;
        n
    }

    fn last(&self) -> [f64; 2] {
        match self.cur.last() {
            Some(n) => n.p,
            None => [0.0, 0.0],
        }
    }

    /// Adds a point; a point equal to the last one is the same point, so it takes the new bits when `override_`.
    fn add(&mut self, p: [f64; 2], bits: f64, tag: f64, override_: bool) {
        if let Some(prev) = self.cur.last_mut() {
            if near(prev.p, p) {
                if override_ {
                    prev.bits = bits;
                    prev.tag = tag;
                }
                return;
            }
        }
        self.cur.push(Node { p, bits, tag });
    }

    fn ensure_start(&mut self) {
        if self.cur.is_empty() {
            self.add([0.0, 0.0], 15.0, 0.0, true);
        }
    }

    fn move_to(&mut self, p: [f64; 2], bits: f64, tag: f64) {
        // A plain point after a closed contour opens the next one: there is no earlier point to travel from.
        let from = self.last();
        let d = [p[0] - from[0], p[1] - from[1]];
        let len = js::hypot2(d[0], d[1]);
        if !self.cur.is_empty() && len > EPS {
            self.tangent = Some([d[0] / len, d[1] / len]);
        }
        self.add(p, bits, tag, true);
    }

    /// The arc segments from the last point about c (sweep in radians, anticlockwise positive); its interior points carry
    /// the arc's bits and its end is `end` or the point the sweep reaches.
    #[allow(clippy::too_many_arguments)]
    fn arc(&mut self, c: [f64; 2], r: f64, a0: f64, sweep: f64, bits: f64, tag: f64, end: Option<[f64; 2]>) {
        self.ensure_start();
        let li = self.cur.len() - 1;
        self.cur[li].bits = bits;
        self.cur[li].tag = tag;
        let n = self.arc_count(arc_segments(self.state, r, (sweep.abs() * 180.0) / std::f64::consts::PI));
        let mut k = 1.0;
        while k < n {
            let a = a0 + (sweep * k) / n;
            self.add([c[0] + r * js::cos(a), c[1] + r * js::sin(a)], bits, tag, true);
            k += 1.0;
        }
        let e = match end {
            Some(e) => e,
            None => [c[0] + r * js::cos(a0 + sweep), c[1] + r * js::sin(a0 + sweep)],
        };
        self.add(e, 15.0, 0.0, false);
        // The direction of travel at the end: perpendicular to the radius, on the side the arc turns.
        let rx = e[0] - c[0];
        let ry = e[1] - c[1];
        let rl = js::hypot2(rx, ry);
        if rl > EPS {
            let s = if sweep >= 0.0 { 1.0 } else { -1.0 };
            self.tangent = Some([(-ry / rl) * s, (rx / rl) * s]);
        }
    }

    fn finish(&mut self) {
        let n = self.cur.len();
        if n > 1 && near(self.cur[n - 1].p, self.cur[0].p) {
            self.cur.pop();
        }
        // A contour of fewer than three points encloses nothing: a stray start point is dropped.
        if self.cur.len() >= 3 {
            let pts = self.cur.iter().map(|n| n.p).collect();
            let edge_status = self.cur.iter().map(|n| n.bits).collect();
            let edge_tag = self.cur.iter().map(|n| n.tag).collect();
            self.out.push(Contour { pts, edge_status, edge_tag });
        }
        self.cur.clear();
        self.tangent = None;
    }
}

/// The arc from s, leaving along the unit direction t, that reaches e: centre, radius, start angle and signed sweep.
struct TangentArc {
    c: [f64; 2],
    r: f64,
    a0: f64,
    sweep: f64,
}

/// None when e lies on the travel direction (a straight line).
fn tangent_arc(s: [f64; 2], t: [f64; 2], e: [f64; 2]) -> Option<TangentArc> {
    let n = [-t[1], t[0]];
    let d = [e[0] - s[0], e[1] - s[1]];
    let nd = n[0] * d[0] + n[1] * d[1];
    if nd.abs() < 1e-12 {
        return None;
    }
    let k = (d[0] * d[0] + d[1] * d[1]) / (2.0 * nd);
    let c = [s[0] + k * n[0], s[1] + k * n[1]];
    let a0 = js::atan2(s[1] - c[1], s[0] - c[0]);
    let a1 = js::atan2(e[1] - c[1], e[0] - c[0]);
    let sweep = if k > 0.0 { mod2pi(a1 - a0) } else { -mod2pi(a0 - a1) };
    Some(TangentArc { c, r: k.abs(), a0, sweep })
}

/// The contours of a GDL polygon list, the outline first and then the holes, each oriented (outline counter-clockwise,
/// holes clockwise) with its arcs divided by arc_segments. `on_warn` hears about a status it does not know (such a point
/// is drawn as a plain vertex) and about a centre status with no centre.
pub fn contours(points: &[PolyPoint], state: &DrawState, on_warn: &mut dyn FnMut(String), spend: &mut dyn FnMut(f64), room: &mut dyn FnMut() -> f64) -> Vec<Contour> {
    let mut b = Builder { state, spend, room, out: Vec::new(), cur: Vec::new(), centre: None, tangent: None, made: 0.0 };
    for pt in points {
        let p = [pt.x, pt.y];
        let tag = pt.tag;
        if pt.status == -1.0 {
            if b.cur.is_empty() {
                continue;
            }
            b.add(p, 15.0, tag, false);
            b.finish();
            continue;
        }
        let (kind, bits) = decode(pt.status);
        match kind {
            Kind::Vertex => b.move_to(p, bits, tag),
            // A new start point (600) opens a contour when the current one has been closed; otherwise it is a vertex.
            Kind::Start => b.move_to(p, 15.0, tag),
            Kind::Close => b.finish(),
            Kind::Tangent => {
                let l = js::hypot2(pt.x, pt.y);
                if l > EPS {
                    b.tangent = Some([pt.x / l, pt.y / l]);
                }
            }
            Kind::Centre => b.centre = Some(p),
            Kind::Relative => {
                let s = b.last();
                b.move_to([s[0] + pt.x, s[1] + pt.y], bits, tag);
            }
            Kind::Polar => {
                let s = b.last();
                let a = (pt.y * std::f64::consts::PI) / 180.0;
                b.move_to([s[0] + pt.x * js::cos(a), s[1] + pt.x * js::sin(a)], bits, tag);
            }
            Kind::TangentLength => {
                let s = b.last();
                let t = b.tangent.unwrap_or([1.0, 0.0]);
                b.move_to([s[0] + pt.x * t[0], s[1] + pt.x * t[1]], bits, tag);
            }
            Kind::TangentialArc => {
                b.ensure_start();
                let s = b.last();
                let t = b.tangent.unwrap_or([1.0, 0.0]);
                match tangent_arc(s, t, p) {
                    None => b.move_to(p, bits, tag),
                    Some(solved) => b.arc(solved.c, solved.r, solved.a0, solved.sweep, bits, tag, Some(p)),
                }
            }
            Kind::RadiusArc => {
                // (radius, angle): an arc from the last point that starts along the travel direction and turns by the angle.
                b.ensure_start();
                let s = b.last();
                let t = b.tangent.unwrap_or([1.0, 0.0]);
                let r = pt.x.abs();
                let a = (pt.y * std::f64::consts::PI) / 180.0;
                if r <= EPS || a.abs() <= EPS {
                    b.move_to(s, bits, tag);
                } else {
                    let sign = if a >= 0.0 { 1.0 } else { -1.0 };
                    let c = [s[0] - sign * r * t[1], s[1] + sign * r * t[0]];
                    let a0 = js::atan2(s[1] - c[1], s[0] - c[0]);
                    b.arc(c, r, a0, a, bits, tag, None);
                    let tan = js::atan2(t[1], t[0]) + a;
                    b.tangent = Some([js::cos(tan), js::sin(tan)]);
                }
            }
            Kind::CentreEnd => {
                b.ensure_start();
                match b.centre {
                    None => {
                        on_warn(format!("status {} without a centre", js::num_to_string(pt.status)));
                        b.move_to(p, bits, tag);
                    }
                    Some(c) => {
                        let s = b.last();
                        let r = js::hypot2(s[0] - c[0], s[1] - c[1]);
                        let a0 = js::atan2(s[1] - c[1], s[0] - c[0]);
                        let a1 = js::atan2(p[1] - c[1], p[0] - c[0]);
                        // the point is on the arc's final radius: the arc goes the shorter way round (see polygon.ts).
                        let ccw = mod2pi(a1 - a0);
                        let sweep = if ccw > std::f64::consts::PI { ccw - TWO_PI } else { ccw };
                        b.arc(c, r, a0, sweep, bits, tag, None);
                    }
                }
            }
            Kind::CentreAngle => {
                b.ensure_start();
                match b.centre {
                    None => {
                        on_warn(format!("status {} without a centre", js::num_to_string(pt.status)));
                        b.move_to(p, bits, tag);
                    }
                    Some(c) => {
                        if pt.x > EPS && (pt.y - 360.0).abs() < 1e-6 {
                            // A full circle of radius x about the centre, a contour of its own.
                            let n = b.arc_count(arc_segments(state, pt.x, 360.0));
                            let mut pts: Vec<[f64; 2]> = Vec::new();
                            let mut k = 0.0;
                            while k < n {
                                let a = (TWO_PI * k) / n;
                                pts.push([c[0] + pt.x * js::cos(a), c[1] + pt.x * js::sin(a)]);
                                k += 1.0;
                            }
                            let len = pts.len();
                            b.out.push(Contour { pts, edge_status: vec![bits; len], edge_tag: vec![tag; len] });
                        } else {
                            b.ensure_start();
                            let s = b.last();
                            let r = js::hypot2(s[0] - c[0], s[1] - c[1]);
                            let a0 = js::atan2(s[1] - c[1], s[0] - c[0]);
                            b.arc(c, r, a0, (pt.y * std::f64::consts::PI) / 180.0, bits, tag, None);
                        }
                    }
                }
            }
            Kind::Unknown => {
                on_warn(format!("status {}", js::num_to_string(pt.status)));
                b.move_to(p, 15.0, tag);
            }
        }
    }
    b.finish();

    // Orientation: the outline counter-clockwise, the holes clockwise; a reversed ring keeps each edge's bits with that edge.
    let mut out = Vec::with_capacity(b.out.len());
    for (i, c) in b.out.into_iter().enumerate() {
        let area = signed_area(&c.pts);
        let want = if i == 0 { 1.0 } else { -1.0 };
        if js::sign(area) == want || area == 0.0 {
            out.push(c);
            continue;
        }
        let n = c.pts.len();
        let pts: Vec<[f64; 2]> = c.pts.iter().rev().copied().collect();
        let idx = |j: usize| (3 * n - 2 - j) % n;
        let edge_status = (0..n).map(|j| c.edge_status[idx(j)]).collect();
        let edge_tag = (0..n).map(|j| c.edge_tag[idx(j)]).collect();
        out.push(Contour { pts, edge_status, edge_tag });
    }
    out
}

// ---- triangulation -------------------------------------------------------------------------------------

fn cross3(a: [f64; 2], b: [f64; 2], c: [f64; 2]) -> f64 {
    (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
}

/// Whether segments ab and cd cross at a point interior to both.
fn proper_cross(a: [f64; 2], b: [f64; 2], c: [f64; 2], d: [f64; 2]) -> bool {
    let d1 = cross3(a, b, c);
    let d2 = cross3(a, b, d);
    let d3 = cross3(c, d, a);
    let d4 = cross3(c, d, b);
    ((d1 > EPS && d2 < -EPS) || (d1 < -EPS && d2 > EPS)) && ((d3 > EPS && d4 < -EPS) || (d3 < -EPS && d4 > EPS))
}

fn orient_ring(ring: &[usize], pts: &[[f64; 2]], sign: f64) -> Vec<usize> {
    let v: Vec<[f64; 2]> = ring.iter().map(|&i| pts[i]).collect();
    let area = signed_area(&v);
    if js::sign(area) == sign || area == 0.0 {
        ring.to_vec()
    } else {
        ring.iter().rev().copied().collect()
    }
}

/// Largest x of a ring (Math.max over the points: NaN when one x is NaN).
fn max_x(ring: &[usize], pts: &[[f64; 2]]) -> f64 {
    let mut m = f64::NEG_INFINITY;
    for &i in ring {
        m = js::max(m, pts[i][0]);
    }
    m
}

/// Triangles of a polygon with holes: the first contour is the outline, the rest are holes. Returns index triples into the
/// concatenation of the contours' points (the outline's first, then each hole's), counter-clockwise seen from above.
pub fn triangulate(cs: &[Vec<[f64; 2]>]) -> Vec<[usize; 3]> {
    let mut pts: Vec<[f64; 2]> = Vec::new();
    let mut rings: Vec<Vec<usize>> = Vec::new();
    for c in cs {
        let mut idx = Vec::with_capacity(c.len());
        for p in c {
            idx.push(pts.len());
            pts.push(*p);
        }
        rings.push(idx);
    }
    if rings.is_empty() || rings[0].len() < 3 {
        return Vec::new();
    }
    let outer = orient_ring(&rings[0], &pts, 1.0);
    let mut holes: Vec<Vec<usize>> = rings[1..].iter().filter(|r| r.len() >= 3).map(|r| orient_ring(r, &pts, -1.0)).collect();
    // Holes sort by their largest x, rightmost first. A NaN x sorts as -Infinity, so the order is total.
    let top = |r: &[usize]| {
        let m = max_x(r, &pts);
        if m.is_nan() {
            f64::NEG_INFINITY
        } else {
            m
        }
    };
    js::sort_by(&mut holes, |a, b| {
        let (x, y) = (top(b), top(a));
        if x > y {
            1.0
        } else if x < y {
            -1.0
        } else {
            0.0
        }
    });
    let mut ring = outer;
    for h in &holes {
        ring = bridge(&ring, h, &pts);
    }
    ear_clip(&ring, &pts)
}

/// Joins a hole into the outline: from the hole's rightmost point, the nearest outline point that a straight bridge reaches
/// without crossing an edge of either ring; the ring is then walked out to the hole, round it, and back.
fn bridge(outer: &[usize], hole: &[usize], pts: &[[f64; 2]]) -> Vec<usize> {
    let mut mi = 0;
    for i in 1..hole.len() {
        if pts[hole[i]][0] > pts[hole[mi]][0] {
            mi = i;
        }
    }
    let m = pts[hole[mi]];
    let mut edges: Vec<([f64; 2], [f64; 2])> = Vec::with_capacity(outer.len() + hole.len());
    for ring in [outer, hole] {
        let n = ring.len();
        for i in 0..n {
            edges.push((pts[ring[i]], pts[ring[(i + 1) % n]]));
        }
    }
    let mut best: Option<usize> = None;
    let mut best_d = f64::INFINITY;
    for i in 0..outer.len() {
        let v = pts[outer[i]];
        let d = js::pow(v[0] - m[0], 2.0) + js::pow(v[1] - m[1], 2.0);
        if d >= best_d {
            continue;
        }
        let mut blocked = false;
        for &(a, b) in &edges {
            if near(a, v) || near(b, v) || near(a, m) || near(b, m) {
                continue;
            }
            if proper_cross(m, v, a, b) {
                blocked = true;
                break;
            }
        }
        if !blocked {
            best = Some(i);
            best_d = d;
        }
    }
    let best = match best {
        Some(b) => b,
        None => {
            // the outline's rightmost point, then the first position of its value (indexOf)
            let mut acc = outer[0];
            for &b in &outer[1..] {
                if pts[b][0] > pts[acc][0] {
                    acc = b;
                }
            }
            outer.iter().position(|&x| x == acc).unwrap_or(0)
        }
    };
    let mut h: Vec<usize> = hole[mi..].to_vec();
    h.extend_from_slice(&hole[..mi]);
    let mut out: Vec<usize> = outer[..best + 1].to_vec();
    out.extend_from_slice(&h);
    out.push(h[0]);
    out.extend_from_slice(&outer[best..]);
    out
}

/// Ear clipping of a ring (counter-clockwise, possibly with bridged repeats). Degenerate corners are dropped.
fn ear_clip(ring: &[usize], pts: &[[f64; 2]]) -> Vec<[usize; 3]> {
    let mut idx: Vec<usize> = ring.to_vec();
    let mut tris: Vec<[usize; 3]> = Vec::new();
    let mut guard: i64 = (idx.len() * idx.len()) as i64 + 10;
    while idx.len() > 3 {
        let g = guard;
        guard -= 1;
        if g <= 0 {
            break;
        }
        let n = idx.len();
        let mut clipped = false;
        for i in 0..n {
            let a = idx[(i + n - 1) % n];
            let b = idx[i];
            let c = idx[(i + 1) % n];
            let (pa, pb, pc) = (pts[a], pts[b], pts[c]);
            if cross3(pa, pb, pc) <= EPS {
                continue;
            }
            let mut inside = false;
            for j in 0..n {
                if inside {
                    break;
                }
                let q = idx[j];
                if q == a || q == b || q == c {
                    continue;
                }
                let p = pts[q];
                if near(p, pa) || near(p, pb) || near(p, pc) {
                    continue;
                }
                if cross3(pa, pb, p) >= -EPS && cross3(pb, pc, p) >= -EPS && cross3(pc, pa, p) >= -EPS {
                    inside = true;
                }
            }
            if inside {
                continue;
            }
            tris.push([a, b, c]);
            idx.remove(i);
            clipped = true;
            break;
        }
        if !clipped {
            // Nothing ears: a collinear or repeated corner goes, otherwise the ring is broken and stops.
            let mut k: Option<usize> = None;
            for i in 0..n {
                if cross3(pts[idx[(i + n - 1) % n]], pts[idx[i]], pts[idx[(i + 1) % n]]).abs() <= EPS {
                    k = Some(i);
                    break;
                }
            }
            match k {
                Some(k) => {
                    idx.remove(k);
                }
                None => break,
            }
        }
    }
    if idx.len() == 3 && cross3(pts[idx[0]], pts[idx[1]], pts[idx[2]]).abs() > EPS {
        tris.push([idx[0], idx[1], idx[2]]);
    }
    tris.into_iter().map(|t| if cross3(pts[t[0]], pts[t[1]], pts[t[2]]) < 0.0 { [t[0], t[2], t[1]] } else { t }).collect()
}

// ---- probes (operations 321 to 323) ---------------------------------------------------------------------

/// The items of a list: an array's items (a packed number[] gives its numbers as trees).
fn list(t: &Tree) -> Vec<Tree> {
    match t {
        Tree::Arr(v) => v.clone(),
        Tree::Nums(v) | Tree::F64s(v) => v.iter().map(|&x| Tree::Num(x)).collect(),
        _ => Vec::new(),
    }
}

/// The [x, y] points of a list of pairs.
fn pairs(t: &Tree) -> Vec<[f64; 2]> {
    list(t)
        .iter()
        .map(|p| {
            let v = p.nums().unwrap_or_default();
            [v.first().copied().unwrap_or(f64::NAN), v.get(1).copied().unwrap_or(f64::NAN)]
        })
        .collect()
}

fn probe_contours(input: &Tree) -> Tree {
    let points: Vec<PolyPoint> = list(input.get("points"))
        .iter()
        .map(|p| {
            let v = p.nums().unwrap_or_default();
            let at = |i: usize| v.get(i).copied().unwrap_or(f64::NAN);
            PolyPoint { x: at(0), y: at(1), status: at(2), tag: at(3) }
        })
        .collect();
    let mut state = default_state();
    state.resol = input.get("resol").as_f64().unwrap_or(f64::NAN);
    state.toler = input.get("toler").as_f64();
    state.radius = input.get("radius").nums().map(|r| (r.first().copied().unwrap_or(f64::NAN), r.get(1).copied().unwrap_or(f64::NAN)));
    let mut warnings: Vec<Tree> = Vec::new();
    let cs = contours(&points, &state, &mut |w| warnings.push(Tree::Str(w)), &mut |_| {}, &mut || f64::INFINITY);
    Tree::Obj(vec![
        (
            "contours".into(),
            Tree::Arr(
                cs.iter()
                    .map(|c| {
                        Tree::Obj(vec![
                            ("pts".into(), Tree::Arr(c.pts.iter().map(|p| Tree::Nums(p.to_vec())).collect())),
                            ("edgeStatus".into(), Tree::Nums(c.edge_status.clone())),
                            ("edgeTag".into(), Tree::Nums(c.edge_tag.clone())),
                        ])
                    })
                    .collect(),
            ),
        ),
        ("warnings".into(), Tree::Arr(warnings)),
    ])
}

/// Operations 321 to 323: contours (with its warnings), signedArea and triangulate on the same input.
pub fn probe(op: u32, input: &Tree) -> Result<Tree, String> {
    Ok(match op {
        321 => probe_contours(input),
        322 => Tree::Num(signed_area(&pairs(input.get("pts")))),
        323 => {
            let cs: Vec<Vec<[f64; 2]>> = list(input.get("contours")).iter().map(pairs).collect();
            Tree::Arr(triangulate(&cs).iter().map(|t| Tree::Nums(t.iter().map(|&i| i as f64).collect())).collect())
        }
        _ => return Err(format!("no polygon operation {op}")),
    })
}
