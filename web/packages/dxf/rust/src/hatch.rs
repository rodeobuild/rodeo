//! read.ts's HATCH (read.ts 2657 to 3010): its loops and pattern lines (hatchOf), its gradient (hatchGradient, gradientColorAt,
//! tinted), an arc edge (edgeArc), a loop's edges joined (chain), a pattern's strokes (patternStrokes), and what the hatch
//! draws (hatch, as hatch_out: the walk's push and skip are the caller's). Step for step with ../../src/read.ts.

use std::borrow::Cow;
use crate::entry::num_of;
use crate::fill::island_keep;
use crate::geom::{apply_pt, same, Affine, Pt, Vertex, DEG, STEP_DEG};
use crate::read::{Entry, Pair};
use crate::shapes::trace_points;
use crate::tables::aci_color;
use crate::curves::{fit_points, nurbs_points, through_points};
use crate::xclip::DxfShape;
use rodeo_format::js;
use rodeo_format::wasm::{is_to_typescript, to_typescript};

/// One line family of a hatch pattern: its angle (degrees), a point it passes through, the step to the next line, and its
/// dashes (read.ts's PatternLine).
#[derive(Clone, Debug, PartialEq)]
pub struct PatternLine {
    pub angle: f64,
    pub base: Pt,
    pub offset: Pt,
    pub dashes: Vec<f64>,
}

/// A HATCH's loops and pattern lines, as hatchOf gives them.
#[derive(Clone, Debug, PartialEq)]
pub struct HatchLoops {
    pub rings: Vec<Vec<Pt>>,
    pub lines: Vec<PatternLine>,
}

/// read.ts's GradientStop as hatchGradient makes it: opacity 1 and midpoint 0.5 always.
#[derive(Clone, Debug, PartialEq)]
pub struct GradientStop {
    pub at: f64,
    pub color: String,
}

/// read.ts's FillMapping (the gradient's map): an origin and two axes, in file units once the transform is applied, and
/// the shape (1 linear or band, 2 radial).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct FillMapping {
    pub origin: Pt,
    pub u: Pt,
    pub v: Pt,
    pub shape: f64,
}

/// read.ts's DrawnGradient.
#[derive(Clone, Debug, PartialEq)]
pub struct Gradient {
    pub name: String,
    pub stops: Vec<GradientStop>,
    pub map: FillMapping,
}

/// The cursor hatchOf reads its groups with: each read takes the pair at the cursor when its code is the one asked for,
/// and throws (as the TypeScript does) when that pair is not a number.
struct Cursor<'a> {
    ps: &'a [Pair],
    i: usize,
}

impl Cursor<'_> {
    fn at_code(&self, code: f64) -> bool {
        self.ps.get(self.i).is_some_and(|p| p.code == code)
    }
    /// hatchOf's num: the group's number, or the error when it is not one.
    fn num(&mut self, code: f64) -> Result<f64, String> {
        let n = if self.at_code(code) { self.ps[self.i].value.parse() } else { f64::NAN };
        if !n.is_finite() {
            return Err(format!("group {} expected", js::num_to_string(code)));
        }
        self.i += 1;
        Ok(n)
    }
    /// hatchOf's opt: the group's number when the cursor is on that code, else the fallback.
    fn opt(&mut self, code: f64, fallback: f64) -> Result<f64, String> {
        if self.at_code(code) {
            self.num(code)
        } else {
            Ok(fallback)
        }
    }
    /// hatchOf's pt: the point in two codes.
    fn pt(&mut self, x: f64, y: f64) -> Result<Pt, String> {
        let x = self.num(x)?;
        let y = self.num(y)?;
        Ok(Pt { x, y })
    }
}

/// read.ts's hatchOf: a HATCH's loops and pattern lines, read in order after its loop count (91). Each loop is a polyline
/// with bulges, or a chain of edges: lines (1), circular arcs (2), elliptical arcs (3) and splines (4). A clockwise arc's
/// angles are stored mirrored (360 minus each). Errors where the TypeScript throws, with its messages.
pub fn hatch_of(e: &Entry) -> Result<HatchLoops, String> {
    let ps: &[Pair] = &e.pairs;
    let start = match ps.iter().position(|p| p.code == 91.0) {
        Some(i) => i,
        None => return Err("no loops".to_string()),
    };
    let mut c = Cursor { ps, i: start };
    let mut rings: Vec<Vec<Pt>> = Vec::new();
    let mut marks: Vec<f64> = Vec::new();
    let loops = c.num(91.0)?;
    let mut k = 0.0;
    while k < loops {
        let flags = c.num(92.0)?;
        marks.push(flags);
        if (js::to_int32(flags) & 2) != 0 {
            let bulged = c.num(72.0)? != 0.0;
            c.opt(73.0, 1.0)?;
            let n = c.num(93.0)?;
            let mut verts: Vec<Vertex> = Vec::new();
            let mut j = 0.0;
            while j < n {
                let p = c.pt(10.0, 20.0)?;
                let bulge = if bulged { c.opt(42.0, 0.0)? } else { 0.0 };
                verts.push(Vertex { p, bulge, start: None, end: None });
                j += 1.0;
            }
            rings.push(trace_points(&verts, true));
        } else {
            let n = c.num(93.0)?;
            let mut pieces: Vec<Vec<Pt>> = Vec::new();
            let mut j = 0.0;
            while j < n {
                let kind = c.num(72.0)?;
                if kind == 1.0 {
                    let a = c.pt(10.0, 20.0)?;
                    let b = c.pt(11.0, 21.0)?;
                    pieces.push(vec![a, b]);
                } else if kind == 2.0 || kind == 3.0 {
                    let centre = c.pt(10.0, 20.0)?;
                    let major = if kind == 3.0 { Some(c.pt(11.0, 21.0)?) } else { None };
                    let r = c.num(40.0)?;
                    let s0 = c.num(50.0)?;
                    let s1 = c.num(51.0)?;
                    let ccw = c.opt(73.0, 1.0)? != 0.0;
                    // an elliptical arc's 40 is its minor axis over its major; a circular one's its radius
                    let u = major.unwrap_or(Pt { x: r, y: 0.0 });
                    let v = match major {
                        Some(m) => Pt { x: -m.y * r, y: m.x * r },
                        None => Pt { x: 0.0, y: r },
                    };
                    let (from, to) = if ccw { (s0, s1) } else { (360.0 - s0, 360.0 - s1) };
                    pieces.push(edge_arc(centre, u, v, from, to, ccw));
                } else if kind == 4.0 {
                    let degree = c.num(94.0)?;
                    let rational = c.opt(73.0, 0.0)? != 0.0;
                    c.opt(74.0, 0.0)?;
                    let nk = c.num(95.0)?;
                    let nc = c.num(96.0)?;
                    let mut knots: Vec<f64> = Vec::new();
                    let mut q = 0.0;
                    while q < nk {
                        knots.push(c.num(40.0)?);
                        q += 1.0;
                    }
                    let mut ctrl: Vec<Pt> = Vec::new();
                    let mut weights: Vec<f64> = Vec::new();
                    q = 0.0;
                    while q < nc {
                        ctrl.push(c.pt(10.0, 20.0)?);
                        if rational {
                            weights.push(c.opt(42.0, 1.0)?);
                        }
                        q += 1.0;
                    }
                    // fit points, from 2010 (a loop's own 97, its source objects, comes after its last edge)
                    let mut fit: Vec<Pt> = Vec::new();
                    let mut t0: Option<Pt> = None;
                    let mut t1: Option<Pt> = None;
                    if c.at_code(97.0) && [11.0, 12.0, 72.0, 97.0].contains(&c.ps.get(c.i + 1).map_or(-1.0, |p| p.code)) {
                        let nf = c.num(97.0)?;
                        let mut q = 0.0;
                        while q < nf {
                            fit.push(c.pt(11.0, 21.0)?);
                            q += 1.0;
                        }
                        if c.at_code(12.0) {
                            t0 = Some(c.pt(12.0, 22.0)?);
                        }
                        if c.at_code(13.0) {
                            t1 = Some(c.pt(13.0, 23.0)?);
                        }
                    }
                    let weights_used: &[f64] = if weights.len() == ctrl.len() { &weights } else { &[] };
                    let from_nurbs = if ctrl.len() >= 2 { nurbs_points(&ctrl, &knots, weights_used, js::max(1.0, degree)) } else { None };
                    let pts = match from_nurbs {
                        Some(p) => Some(p),
                        None if fit.len() >= 2 => Some(match fit_points(&fit, t0, t1) {
                            Some(p) => p,
                            None => through_points(&fit, false),
                        }),
                        None => None,
                    };
                    match pts {
                        Some(p) => pieces.push(p),
                        None => return Err("a spline edge without points".to_string()),
                    }
                } else {
                    return Err(format!("edge type {}", js::num_to_string(kind)));
                }
                j += 1.0;
            }
            rings.push(chain(&pieces)?);
        }
        // the objects the loop was made from
        let sources = c.opt(97.0, 0.0)?;
        let mut j = 0.0;
        while j < sources && c.at_code(330.0) {
            c.i += 1;
            j += 1.0;
        }
        k += 1.0;
    }
    let mut lines: Vec<PatternLine> = Vec::new();
    let island = c.opt(75.0, 0.0)?;
    c.opt(76.0, 1.0)?;
    if num_of(e, 70.0, 0.0) != 1.0 {
        c.opt(52.0, 0.0)?;
        c.opt(41.0, 1.0)?;
        c.opt(77.0, 0.0)?;
        let count = c.opt(78.0, 0.0)?;
        let mut k = 0.0;
        while k < count {
            let angle = c.num(53.0)?;
            let base = c.pt(43.0, 44.0)?;
            let offset = c.pt(45.0, 46.0)?;
            let n = c.opt(79.0, 0.0)?;
            let mut dashes: Vec<f64> = Vec::new();
            let mut j = 0.0;
            while j < n {
                dashes.push(c.num(49.0)?);
                j += 1.0;
            }
            lines.push(PatternLine { angle, base, offset, dashes });
            k += 1.0;
        }
    }
    // islandRings: the loops the island style (1 Outer, 2 Ignore) keeps
    if island == 1.0 || island == 2.0 {
        let tuples: Vec<Vec<(f64, f64)>> = rings.iter().map(|r| r.iter().map(|p| (p.x, p.y)).collect()).collect();
        let keep = island_keep(&tuples, island, &marks);
        rings = rings.into_iter().zip(keep).filter(|(_, k)| *k).map(|(r, _)| r).collect();
    }
    Ok(HatchLoops { rings, lines })
}

/// read.ts's edgeArc: an arc edge's points, c + u cos t + v sin t from `from` to `to` (degrees), counter-clockwise, or
/// clockwise when `ccw` is false.
pub fn edge_arc(c: Pt, u: Pt, v: Pt, from: f64, to: f64, ccw: bool) -> Vec<Pt> {
    let mut span = if ccw { to - from } else { from - to };
    span = js::rem(js::rem(span, 360.0) + 360.0, 360.0);
    if crate::geom::full_turn(span, from, to) {
        span = 360.0;
    }
    let steps = js::max(2.0, (span / STEP_DEG).ceil());
    let mut out: Vec<Pt> = Vec::new();
    let mut k = 0.0;
    while k <= steps {
        let signed = if ccw { span } else { -span };
        let t = (from + (signed * k) / steps) * DEG;
        out.push(Pt { x: c.x + u.x * js::cos(t) + v.x * js::sin(t), y: c.y + u.y * js::cos(t) + v.y * js::sin(t) });
        k += 1.0;
    }
    out
}

/// read.ts's MAX_LOOSE_EDGES: the most edges of a loop that is looked through for a better order than the file's.
const MAX_LOOSE_EDGES: usize = 2000;

/// read.ts's chain: a loop's edges joined end to end, in the file's order when they meet in it, else each time the nearest one
/// left, unless that leaves wider gaps. A piece with no points is handed to the TypeScript (whose own error for it is caught
/// the same way).
pub fn chain(pieces: &[Vec<Pt>]) -> Result<Vec<Pt>, String> {
    if pieces.iter().any(|p| p.is_empty()) {
        return Err(to_typescript("an edge with no points"));
    }
    let (points, gap, length) = joined(pieces, false);
    if pieces.len() < 3 || pieces.len() > MAX_LOOSE_EDGES || gap <= 1e-6 * length {
        return Ok(points);
    }
    let nearest = joined(pieces, true);
    Ok(if nearest.1 < gap { nearest.0 } else { points })
}

/// read.ts's joined: the points of the edges joined in the file's order (or each time the `nearest` one left), the gaps between
/// them added up, and their lengths from end to end.
fn joined(pieces: &[Vec<Pt>], nearest: bool) -> (Vec<Pt>, f64, f64) {
    let d2 = |a: Pt, b: Pt| js::pow(a.x - b.x, 2.0) + js::pow(a.y - b.y, 2.0);
    let mut left: Vec<&Vec<Pt>> = if nearest { pieces.iter().collect() } else { Vec::new() };
    let mut out: Vec<Pt> = Vec::new();
    let mut gap = 0.0;
    let mut length = 0.0;
    for k in 0..pieces.len() {
        let last = out.last().copied();
        let mut piece = &pieces[k];
        if nearest {
            let mut best = 0;
            if let Some(last) = last {
                let mut best_d = f64::INFINITY;
                for (i, p) in left.iter().enumerate() {
                    let d = js::min(d2(last, p[0]), d2(last, p[p.len() - 1]));
                    if d < best_d {
                        best_d = d;
                        best = i;
                    }
                }
            }
            piece = left.remove(best);
        }
        let mut run: Vec<Pt> = piece.clone();
        match last {
            None if pieces.len() > 1 => {
                // the first edge runs towards whichever end of the second it is nearer
                let next = &pieces[1];
                let near = |p: Pt| js::min(d2(p, next[0]), d2(p, next[next.len() - 1]));
                if near(piece[0]) < near(piece[piece.len() - 1]) {
                    run.reverse();
                }
            }
            Some(last) if d2(last, piece[piece.len() - 1]) < d2(last, piece[0]) => run.reverse(),
            _ => {}
        }
        if let Some(last) = last {
            gap += d2(last, run[0]).sqrt();
        }
        length += d2(run[0], run[run.len() - 1]).sqrt();
        for p in run {
            if out.last().map_or(true, |l| !same(*l, p)) {
                out.push(p);
            }
        }
    }
    if out.len() > 1 {
        gap += d2(out[0], out[out.len() - 1]).sqrt();
        if same(out[0], out[out.len() - 1]) {
            out.pop();
        }
    }
    (out, gap, length)
}

/// read.ts's tinted: a colour (0xRRGGBB) moved toward white by `tint` (0 to 1): 0 is the colour, 1 is white.
pub fn tinted(c: f64, tint: f64) -> f64 {
    let t = js::min(1.0, js::max(0.0, tint));
    let ci = js::to_int32(c);
    let mix = |shift: u32| -> i32 {
        let v = (ci >> shift) & 255;
        js::to_int32(js::round(v as f64 + (255.0 - v as f64) * t))
    };
    ((mix(16) << 16) | (mix(8) << 8) | mix(0)) as f64
}

/// read.ts's gradientColorAt: a gradient colour's RGB, from the colour block that follows its 463 position (0 for the first
/// colour, 1 for the second): the 421 true colour, else the 63 index colour, read up to the next colour, loop or name
/// group. None when the block has neither.
pub fn gradient_color_at(e: &Entry, position: f64) -> Option<f64> {
    let ps = &e.pairs;
    let from = match ps.iter().position(|p| p.code == 463.0 && p.value.parse() == position) {
        Some(i) => i,
        None => return None,
    };
    let mut index: Option<f64> = None;
    let mut i = from + 1;
    while i < ps.len() && ![463.0, 470.0, 91.0].contains(&ps[i].code) {
        let n = ps[i].value.parse();
        if n.is_finite() {
            if ps[i].code == 421.0 {
                return Some((js::to_int32(n) & 0xffffff) as f64);
            }
            if ps[i].code == 63.0 && (1.0..=255.0).contains(&n) {
                index = Some(aci_color(n));
            }
        }
        i += 1;
    }
    index
}

/// The gradient kinds (read.ts's GRADIENT_KINDS): the shape the colours are laid in and whether the INV name turns them.
#[derive(Clone, Copy, PartialEq)]
enum Laid {
    Linear,
    Band,
    Radial,
}

fn gradient_kind(named: &str) -> Option<(Laid, bool)> {
    Some(match named {
        "LINEAR" => (Laid::Linear, false),
        "CYLINDER" => (Laid::Band, false),
        "INVCYLINDER" => (Laid::Band, true),
        "SPHERICAL" => (Laid::Radial, false),
        "INVSPHERICAL" => (Laid::Radial, true),
        "HEMISPHERICAL" => (Laid::Radial, false),
        "INVHEMISPHERICAL" => (Laid::Radial, true),
        _ => return None,
    })
}

/// read.ts's hatchGradient: a gradient HATCH as a Rodeo gradient, in the file's units after the hatch's transform (m): the
/// colours of its 463 blocks 0 and 1, the second being the first tinted toward white by 462 when 452 says one colour. A
/// block with no colour of its own takes the hatch's colour `own`. None when there is no length or no gradient for its
/// name. A colour that is not a whole 0xRRGGBB is handed to the TypeScript (its hex is not made here).
pub fn hatch_gradient(e: &Entry, rings: &[Vec<Pt>], m: &Affine, own: f64) -> Result<Option<Gradient>, String> {
    let named_raw = e.pairs.iter().find(|p| p.code == 470.0).map_or(Cow::Borrowed(""), |p| p.value.text());
    let upper = js::trim(&named_raw).to_uppercase();
    let named = if upper.is_empty() { "LINEAR".to_string() } else { upper };
    let (shape, inverted) = match gradient_kind(&named) {
        Some(k) => k,
        None => return Ok(None),
    };
    let first = gradient_color_at(e, 0.0).unwrap_or(own);
    let second = if num_of(e, 452.0, 0.0) == 1.0 { tinted(first, num_of(e, 462.0, 0.0)) } else { gradient_color_at(e, 1.0).unwrap_or(first) };
    let pts: Vec<Pt> = rings.iter().flatten().copied().collect();
    let origin: Pt;
    let u: Pt;
    let v: Pt;
    if shape != Laid::Radial {
        let a = num_of(e, 460.0, 0.0);
        let d = Pt { x: js::cos(a), y: js::sin(a) };
        let mut t0 = f64::INFINITY;
        let mut t1 = f64::NEG_INFINITY;
        for p in &pts {
            let t = p.x * d.x + p.y * d.y;
            if t < t0 {
                t0 = t;
            }
            if t > t1 {
                t1 = t;
            }
        }
        if !(t1 > t0) {
            return Ok(None);
        }
        origin = Pt { x: d.x * t0, y: d.y * t0 };
        u = Pt { x: d.x * t1, y: d.y * t1 };
        v = Pt { x: origin.x - d.y * (t1 - t0), y: origin.y + d.x * (t1 - t0) };
    } else {
        let (mut x0, mut y0, mut x1, mut y1) = (f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
        for p in &pts {
            if p.x < x0 {
                x0 = p.x;
            }
            if p.x > x1 {
                x1 = p.x;
            }
            if p.y < y0 {
                y0 = p.y;
            }
            if p.y > y1 {
                y1 = p.y;
            }
        }
        let cx = (x0 + x1) / 2.0;
        let cy = (y0 + y1) / 2.0;
        let mut r = 0.0;
        for p in &pts {
            r = js::max(r, js::hypot2(p.x - cx, p.y - cy));
        }
        if !(r > 0.0) {
            return Ok(None);
        }
        origin = Pt { x: cx, y: cy };
        u = Pt { x: cx + r, y: cy };
        v = Pt { x: cx, y: cy + r };
    }
    let stop = |at: f64, c: f64| -> Result<GradientStop, String> {
        if !(c.fract() == 0.0 && (0.0..=16777215.0).contains(&c)) {
            return Err(to_typescript("a gradient colour that is not a whole 0xRRGGBB"));
        }
        Ok(GradientStop { at, color: format!("#{:06x}", c as u32) })
    };
    // the edge colour and the middle (highlight) colour, swapped by the INV names
    let (edge, middle) = if inverted { (second, first) } else { (first, second) };
    let stops = match shape {
        Laid::Linear => vec![stop(0.0, first)?, stop(1.0, second)?],
        Laid::Band => vec![stop(0.0, edge)?, stop(0.5, middle)?, stop(1.0, edge)?],
        Laid::Radial => vec![stop(0.0, middle)?, stop(1.0, edge)?],
    };
    let name = {
        let lower = named[1..].to_lowercase();
        format!("{}{}", &named[..1], lower)
    };
    Ok(Some(Gradient {
        name,
        stops,
        map: FillMapping {
            origin: apply_pt(m, origin),
            u: apply_pt(m, u),
            v: apply_pt(m, v),
            shape: if shape == Laid::Radial { 2.0 } else { 1.0 },
        },
    }))
}

/// read.ts's patternStrokes: a hatch pattern's lines over loops (even-odd), cut to their dashes: each line family runs
/// through its base point at its angle, the next line one offset on, and its dashes repeat from where each line starts.
/// A dot (a 0 dash) is a short dash.
/// The most work one hatch pattern may cost: its lines, its dash steps and its strokes, each counted once (read.ts's
/// MAX_PATTERN_WORK).
pub const MAX_PATTERN_WORK: u64 = 4_000_000;

pub fn pattern_strokes(rings: &[Vec<Pt>], lines: &[PatternLine]) -> Option<Vec<[Pt; 2]>> {
    let mut out: Vec<[Pt; 2]> = Vec::new();
    let mut work: u64 = 0;
    for fam in lines {
        let u = Pt { x: js::cos(fam.angle * DEG), y: js::sin(fam.angle * DEG) };
        let n = Pt { x: -u.y, y: u.x };
        // how far apart the lines lie, across them
        let step = fam.offset.x * n.x + fam.offset.y * n.y;
        if !(step.abs() > 1e-12) {
            continue;
        }
        let mut lo = f64::INFINITY;
        let mut hi = f64::NEG_INFINITY;
        for r in rings {
            for q in r {
                let k = ((q.x - fam.base.x) * n.x + (q.y - fam.base.y) * n.y) / step;
                lo = js::min(lo, k);
                hi = js::max(hi, k);
            }
        }
        let period = fam.dashes.iter().fold(0.0, |sum, d| sum + d.abs());
        let dot = period / 50.0;
        let mut k = lo.ceil();
        while k <= hi.floor() {
            work += 1;
            if work > MAX_PATTERN_WORK {
                return None;
            }
            let q = Pt { x: fam.base.x + k * fam.offset.x, y: fam.base.y + k * fam.offset.y };
            let along = |t: f64| -> Pt { Pt { x: q.x + u.x * t, y: q.y + u.y * t } };
            // where line k crosses the loops, along it from q
            let mut at: Vec<f64> = Vec::new();
            for r in rings {
                let len = r.len();
                for i in 0..len {
                    let a = r[i];
                    let b = r[(i + 1) % len];
                    let sa = (a.x - q.x) * n.x + (a.y - q.y) * n.y;
                    let sb = (b.x - q.x) * n.x + (b.y - q.y) * n.y;
                    // an edge crosses when its ends lie on different sides (a point on the line counts as below it)
                    if (sa > 0.0) == (sb > 0.0) {
                        continue;
                    }
                    let f = sa / (sa - sb);
                    at.push((a.x + (b.x - a.x) * f - q.x) * u.x + (a.y + (b.y - a.y) * f - q.y) * u.y);
                }
            }
            js::sort_by(&mut at, |a, b| a - b);
            let mut j = 0;
            while j + 1 < at.len() {
                let t0 = at[j];
                let t1 = at[j + 1];
                if t1 > t0 {
                    if !(period > 0.0) || !fam.dashes.iter().any(|d| *d < 0.0) {
                        work += 1;
                        if work > MAX_PATTERN_WORK {
                            return None;
                        }
                        out.push([along(t0), along(t1)]);
                    } else {
                        let mut s0 = (t0 / period).floor() * period;
                        while s0 < t1 {
                            work += 1;
                            if work > MAX_PATTERN_WORK {
                                return None;
                            }
                            let mut d0 = s0;
                            for d in &fam.dashes {
                                if *d >= 0.0 {
                                    let a = js::max(d0, t0);
                                    let b = js::min(d0 + if *d == 0.0 { dot } else { *d }, t1);
                                    if b > a {
                                        work += 1;
                                        if work > MAX_PATTERN_WORK {
                                            return None;
                                        }
                                        out.push([along(a), along(b)]);
                                    }
                                }
                                d0 += d.abs();
                            }
                            s0 += period;
                        }
                    }
                }
                j += 2;
            }
            k += 1.0;
        }
    }
    Some(out)
}

/// What read.ts's hatch draws, without the walk: nothing (a skip), a filled shape in the file's plan (`rings`, transformed),
/// its colour (None keeps the entity's) and its gradient (None keeps the entity's), or a pattern's strokes (None when it
/// has none, a skip).
#[derive(Clone, Debug, PartialEq)]
pub enum HatchOut {
    Skip,
    Fill { rings: Vec<Vec<Pt>>, color: Option<f64>, gradient: Option<Gradient> },
    Pattern { shape: Option<DxfShape> },
    /// a pattern whose lines all miss its loops: drawn as nothing and not counted
    Nothing,
}

/// read.ts's hatch, without the walk: a HATCH is filled in its colour when it is solid, or in a gradient when it is one (its
/// first colour stays the fallback); otherwise its pattern's lines cut to its loops and to their dashes. `own` is the
/// entity's colour (style.color).
pub fn hatch_out(m: &Affine, e: &Entry, own: f64) -> Result<HatchOut, String> {
    let read = match hatch_of(e) {
        Ok(r) => r,
        Err(e) if is_to_typescript(&e) => return Err(e),
        Err(_) => return Ok(HatchOut::Skip),
    };
    let rings: Vec<Vec<Pt>> = read.rings.into_iter().filter(|r| r.len() >= 3).collect();
    if rings.is_empty() {
        return Ok(HatchOut::Skip);
    }
    let gradient = num_of(e, 450.0, 0.0) == 1.0;
    if num_of(e, 70.0, 0.0) == 1.0 || gradient {
        let color = if gradient { gradient_color_at(e, 0.0) } else { None };
        let laid = if gradient { hatch_gradient(e, &rings, m, own)? } else { None };
        let mapped: Vec<Vec<Pt>> = rings.iter().map(|r| r.iter().map(|p| apply_pt(m, *p)).collect()).collect();
        return Ok(HatchOut::Fill { rings: mapped, color, gradient: laid });
    }
    let shape = match pattern_strokes(&rings, &read.lines) {
        Some(segments) if segments.is_empty() => return Ok(HatchOut::Nothing),
        Some(segments) => {
            Some(DxfShape::Strokes { segments: segments.iter().map(|[a, b]| [apply_pt(m, *a), apply_pt(m, *b)]).collect() })
        }
        _ => None,
    };
    Ok(HatchOut::Pattern { shape })
}
