//! read.ts's drawing geometry, step for step: the matrix product, boxes, the picture cut, the clip rectangles, and the
//! cuts of polygons, segments and polylines to a rectangle (Sutherland and Hodgman, Liang and Barsky), with the clip
//! helpers that use them and the dash pattern (../src/read.ts: mul, boxMeet, boxEmpty, pictureCut, inBox, sameAt,
//! uniquePoints, rectOf, cutPolygon, cutSegment, cutPolyline, clipSubpaths, clipRings, lineDashes).

use rodeo_format::js;

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Pt {
    pub x: f64,
    pub y: f64,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct BBox {
    pub x0: f64,
    pub y0: f64,
    pub x1: f64,
    pub y1: f64,
}

/// A subpath: its points, and whether it is closed (read.ts's PdfSubpath).
#[derive(Clone, Debug, PartialEq)]
pub struct Sub {
    pub points: Vec<Pt>,
    pub closed: bool,
}

/// A clip in force (read.ts's Clip): its rectangle, whether a clip that isn't a rectangle is set, and that outline.
#[derive(Clone, Debug)]
pub struct Clip {
    pub rect: Option<BBox>,
    pub shaped: bool,
    pub shape: Option<Vec<Sub>>,
}

/// [a b c d e f]: x' = a·x + c·y + e, y' = b·x + d·y + f
pub type M6 = [f64; 6];
pub const IDENTITY: M6 = [1.0, 0.0, 0.0, 1.0, 0.0, 0.0];

/// `m` then `n` (read.ts's mul).
pub fn mul(m: &M6, n: &M6) -> M6 {
    [
        m[0] * n[0] + m[1] * n[2],
        m[0] * n[1] + m[1] * n[3],
        m[2] * n[0] + m[3] * n[2],
        m[2] * n[1] + m[3] * n[3],
        m[4] * n[0] + m[5] * n[2] + n[4],
        m[4] * n[1] + m[5] * n[3] + n[5],
    ]
}

pub fn box_meet(a: &BBox, b: &BBox) -> BBox {
    BBox {
        x0: js::max(a.x0, b.x0),
        y0: js::max(a.y0, b.y0),
        x1: js::min(a.x1, b.x1),
        y1: js::min(a.y1, b.y1),
    }
}

pub fn box_empty(b: &BBox) -> bool {
    !(b.x1 > b.x0 && b.y1 > b.y0)
}

/// The pixels of a picture that a clip lets through (read.ts's PictureCut): the pixel rectangle, and the box it fills.
#[derive(Clone, Copy, Debug)]
pub struct PictureCut {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    pub bx0: f64,
    pub bx1: f64,
    pub by1: f64,
    pub by0: f64,
}

/// read.ts's pictureCut: `vis` is the visible part of `bx`, the box the picture fills.
pub fn picture_cut(bx: &BBox, vis: &BBox, width: f64, height: f64) -> PictureCut {
    let bw = bx.x1 - bx.x0;
    let bh = bx.y1 - bx.y0;
    let x = js::max(0.0, (((vis.x0 - bx.x0) / bw) * width + 1e-9).floor());
    let x1 = js::min(width, (((vis.x1 - bx.x0) / bw) * width - 1e-9).ceil());
    let y = js::max(0.0, (((bx.y1 - vis.y1) / bh) * height + 1e-9).floor());
    let y1 = js::min(height, (((bx.y1 - vis.y0) / bh) * height - 1e-9).ceil());
    PictureCut {
        x,
        y,
        width: x1 - x,
        height: y1 - y,
        bx0: bx.x0 + (x / width) * bw,
        bx1: bx.x0 + (x1 / width) * bw,
        by1: bx.y1 - (y / height) * bh,
        by0: bx.y1 - (y1 / height) * bh,
    }
}

pub fn in_box(p: &Pt, b: &BBox) -> bool {
    p.x >= b.x0 && p.x <= b.x1 && p.y >= b.y0 && p.y <= b.y1
}

pub fn same_at(a: &Pt, b: &Pt) -> bool {
    (a.x - b.x).abs() < 1e-6 && (a.y - b.y).abs() < 1e-6
}

/// The points without repeats in a row, and without the closing point that repeats the first.
pub fn unique_points(points: &[Pt]) -> Vec<Pt> {
    let mut out: Vec<Pt> = Vec::new();
    for p in points {
        if out.last().map_or(true, |last| !same_at(last, p)) {
            out.push(*p);
        }
    }
    if out.len() > 1 && same_at(&out[0], &out[out.len() - 1]) {
        out.pop();
    }
    out
}

/// The rectangle a clip path is when it is one axis-aligned rectangle; None for anything else.
pub fn rect_of(subs: &[Sub]) -> Option<BBox> {
    if subs.len() != 1 {
        return None;
    }
    let pts = unique_points(&subs[0].points);
    if pts.len() != 4 {
        return None;
    }
    let xs: Vec<f64> = pts.iter().map(|p| p.x).collect();
    let ys: Vec<f64> = pts.iter().map(|p| p.y).collect();
    let x0 = js::min_of(&xs);
    let x1 = js::max_of(&xs);
    let y0 = js::min_of(&ys);
    let y1 = js::max_of(&ys);
    if !(x1 > x0 && y1 > y0) {
        return None;
    }
    let corner = |p: &Pt| {
        ((p.x - x0).abs() < 1e-6 || (p.x - x1).abs() < 1e-6) && ((p.y - y0).abs() < 1e-6 || (p.y - y1).abs() < 1e-6)
    };
    if pts.iter().all(corner) {
        Some(BBox { x0, y0, x1, y1 })
    } else {
        None
    }
}

/// One Sutherland and Hodgman pass: each edge of the polygon against one side of the rectangle.
fn halve(ps: &[Pt], inside: impl Fn(&Pt) -> bool, cut: impl Fn(&Pt, &Pt) -> Pt) -> Vec<Pt> {
    let n = ps.len();
    let mut out: Vec<Pt> = Vec::new();
    for i in 0..n {
        let cur = ps[i];
        let prev = ps[(i + n - 1) % n];
        let ci = inside(&cur);
        let pi = inside(&prev);
        if ci {
            if !pi {
                out.push(cut(&prev, &cur));
            }
            out.push(cur);
        } else if pi {
            out.push(cut(&prev, &cur));
        }
    }
    out
}

/// A polygon cut to a rectangle, one edge of the rectangle at a time.
pub fn cut_polygon(pts: &[Pt], r: &BBox) -> Vec<Pt> {
    let at_x = |x: f64| move |a: &Pt, b: &Pt| Pt { x, y: a.y + ((x - a.x) / (b.x - a.x)) * (b.y - a.y) };
    let at_y = |y: f64| move |a: &Pt, b: &Pt| Pt { x: a.x + ((y - a.y) / (b.y - a.y)) * (b.x - a.x), y };
    let mut out = halve(pts, |p| p.x >= r.x0, at_x(r.x0));
    if !out.is_empty() {
        out = halve(&out, |p| p.x <= r.x1, at_x(r.x1));
    }
    if !out.is_empty() {
        out = halve(&out, |p| p.y >= r.y0, at_y(r.y0));
    }
    if !out.is_empty() {
        out = halve(&out, |p| p.y <= r.y1, at_y(r.y1));
    }
    out
}

/// One edge of Liang and Barsky: `p * t <= q`, narrowing the range [t0, t1]; false when none is left.
fn edge(p: f64, q: f64, t0: &mut f64, t1: &mut f64) -> bool {
    if p == 0.0 {
        return q >= 0.0;
    }
    let t = q / p;
    if p < 0.0 {
        if t > *t1 {
            return false;
        }
        if t > *t0 {
            *t0 = t;
        }
    } else {
        if t < *t0 {
            return false;
        }
        if t < *t1 {
            *t1 = t;
        }
    }
    true
}

/// The part of the segment a to b inside a rectangle, or None when none is.
pub fn cut_segment(a: &Pt, b: &Pt, r: &BBox) -> Option<(Pt, Pt)> {
    let mut t0 = 0.0;
    let mut t1 = 1.0;
    let dx = b.x - a.x;
    let dy = b.y - a.y;
    if !(edge(-dx, a.x - r.x0, &mut t0, &mut t1)
        && edge(dx, r.x1 - a.x, &mut t0, &mut t1)
        && edge(-dy, a.y - r.y0, &mut t0, &mut t1)
        && edge(dy, r.y1 - a.y, &mut t0, &mut t1))
    {
        return None;
    }
    Some((
        Pt { x: a.x + t0 * dx, y: a.y + t0 * dy },
        Pt { x: a.x + t1 * dx, y: a.y + t1 * dy },
    ))
}

/// The pieces of an open polyline (or a closed one's outline) that lie inside a rectangle; runs of two or more points.
pub fn cut_polyline(pts: &[Pt], closed: bool, r: &BBox) -> Vec<Vec<Pt>> {
    let n = pts.len();
    let mut runs: Vec<Vec<Pt>> = Vec::new();
    let mut cur: Option<usize> = None;
    let steps = if closed { n } else { n.saturating_sub(1) };
    for i in 0..steps {
        let seg = cut_segment(&pts[i], &pts[(i + 1) % n], r);
        let (a, b) = match seg {
            None => {
                cur = None;
                continue;
            }
            Some(s) => s,
        };
        let start_new = match cur {
            None => true,
            Some(k) => !same_at(&runs[k][runs[k].len() - 1], &a),
        };
        if start_new {
            runs.push(vec![a]);
            cur = Some(runs.len() - 1);
        }
        if let Some(k) = cur {
            runs[k].push(b);
        }
    }
    runs.into_iter().filter(|x| x.len() >= 2).collect()
}

/// A painted path's subpaths cut to a clip rectangle: a filled outline as a polygon, a stroke as lines.
pub fn clip_subpaths(subs: &[Sub], r: &BBox, filled: bool) -> Vec<Sub> {
    let mut out: Vec<Sub> = Vec::new();
    for s in subs {
        if s.points.iter().all(|p| in_box(p, r)) {
            out.push(s.clone());
        } else if s.closed && filled {
            let pts = cut_polygon(&s.points, r);
            if pts.len() >= 3 {
                out.push(Sub { points: pts, closed: true });
            }
        } else {
            for pts in cut_polyline(&s.points, s.closed, r) {
                out.push(Sub { points: pts, closed: false });
            }
        }
    }
    out
}

/// The outlines a shading covers under a clip (read.ts's clipRings); None when the clip has no single outline.
pub fn clip_rings(clip: &Clip) -> Option<Vec<Vec<Pt>>> {
    if clip.shaped {
        let shape = clip.shape.as_ref()?;
        let rings: Vec<Vec<Pt>> = shape
            .iter()
            .map(|q| match &clip.rect {
                Some(rect) => cut_polygon(&q.points, rect),
                None => q.points.clone(),
            })
            .filter(|q| q.len() >= 3)
            .collect();
        return Some(rings);
    }
    let c = clip.rect?;
    Some(vec![vec![
        Pt { x: c.x0, y: c.y0 },
        Pt { x: c.x1, y: c.y0 },
        Pt { x: c.x1, y: c.y1 },
        Pt { x: c.x0, y: c.y1 },
    ]])
}

/// A PDF dash array as a line type in points (read.ts's lineDashes): a dash positive, a gap negative, a dot 0; empty
/// when solid.
pub fn line_dashes(pattern: &[f64], k: f64) -> Vec<f64> {
    let arr: Vec<f64> = if pattern.len() % 2 == 1 {
        pattern.iter().chain(pattern.iter()).copied().collect()
    } else {
        pattern.to_vec()
    };
    if !arr.iter().any(|&v| v > 0.0) {
        return Vec::new();
    }
    arr.iter()
        .enumerate()
        .map(|(i, &v)| {
            let p = v.abs() * k;
            if i % 2 == 0 {
                p
            } else if p > 0.0 {
                -p
            } else {
                -1e-6
            }
        })
        .collect()
}
