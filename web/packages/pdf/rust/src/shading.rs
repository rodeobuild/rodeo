//! pdfShading.ts's geometry for shadings painted as bands of solid colour, and read.ts's meshAverage, step for step
//! (../src/pdfShading.ts: bandCount, totalVariation, clipToConvex, boxOfPoints, boxesMeet, axialStrip, discPolygon,
//! mapPoints, fitStops; ../src/read.ts: meshAverage). Every shape is in the shading's own space; the TypeScript maps it
//! onto the page. Nothing here paints: the caller passes the colour space and function it reads with.

use crate::colour::ColorSpace;
use crate::file::{Dict, Obj, Reader, Stream};
use crate::function::{bits_at, function_outputs, num, numbers_of};
use crate::geometry::{BBox, Pt};
use rodeo_format::js;
use std::rc::Rc;

/// Most bands one shading is cut into: a colour run of total variation 2 is still 256 bands, one a level apart.
pub const MAX_BANDS: f64 = 256.0;
/// Corner points of a strip reaches this many axis lengths past its ends and sides, so it covers any region.
pub const STRIP_REACH: f64 = 1e4;
/// Sides of the polygon a radial shading's disc is drawn as.
pub const DISC_SIDES: usize = 96;
/// Most colour stops a gradient fill takes (Rodeo's gradient record holds 2 to 255).
pub const MAX_STOPS: usize = 255;
/// The error, in 8-bit levels per channel, that a straight blend between two stops may have from the run it stands for.
pub const STOP_TOLERANCE: f64 = 1.0;

/// A colour stop: where it lies along the gradient (0 to 1) and its colour (0 to 1 each channel).
#[derive(Clone, Debug, PartialEq)]
pub struct FittedStop {
    pub at: f64,
    pub rgb: Vec<f64>,
}

/// The number at `i` of a sample, or NaN past its end (JavaScript's undefined in arithmetic).
fn at_or_nan(v: &[f64], i: usize) -> f64 {
    v.get(i).copied().unwrap_or(f64::NAN)
}

/// How many bands a colour run needs (a `variation` of its channel's total, 0 to 1 scale), at most MAX_BANDS.
pub fn band_count(variation: f64) -> f64 {
    if !(variation > 0.0) {
        return 1.0;
    }
    js::max(1.0, js::min(MAX_BANDS, (variation * 255.0 / 2.0).ceil()))
}

/// The largest total variation of any channel over a run of colours sampled in order.
pub fn total_variation(samples: &[Vec<f64>]) -> f64 {
    let channels = samples.first().map_or(0, |s| s.len());
    let mut most = 0.0;
    for c in 0..channels {
        let mut sum = 0.0;
        for i in 1..samples.len() {
            sum += (at_or_nan(&samples[i], c) - at_or_nan(&samples[i - 1], c)).abs();
        }
        most = js::max(most, sum);
    }
    most
}

/// Twice the signed area of a polygon: positive when its corners run anticlockwise.
fn double_area(pts: &[Pt]) -> f64 {
    let mut a = 0.0;
    for i in 0..pts.len() {
        let p = pts[i];
        let q = pts[(i + 1) % pts.len()];
        a += p.x * q.y - q.x * p.y;
    }
    a
}

/// The point where the segment p to q crosses a cutting line, given the signed side of each end (opposite signs).
fn crossing(p: Pt, q: Pt, sp: f64, sq: f64) -> Pt {
    let t = sp / (sp - sq);
    Pt { x: p.x + t * (q.x - p.x), y: p.y + t * (q.y - p.y) }
}

/// A polygon of any shape cut to a convex polygon (Sutherland and Hodgman, one edge of the convex one at a time).
/// The convex polygon may run either way round. Empty when nothing is left, or fewer than 3 corners.
pub fn clip_to_convex(subject: &[Pt], convex: &[Pt]) -> Vec<Pt> {
    if subject.len() < 3 || convex.len() < 3 {
        return Vec::new();
    }
    let edges: Vec<Pt> = if double_area(convex) >= 0.0 { convex.to_vec() } else { convex.iter().rev().copied().collect() };
    let mut out: Vec<Pt> = subject.to_vec();
    let mut i = 0;
    while i < edges.len() && !out.is_empty() {
        let a = edges[i];
        let b = edges[(i + 1) % edges.len()];
        // the side of the edge a to b a point is on: 0 or more is inside
        let side = |p: Pt| (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
        let mut next: Vec<Pt> = Vec::new();
        let n = out.len();
        for j in 0..n {
            let cur = out[j];
            let prev = out[(j + n - 1) % n];
            let sc = side(cur);
            let sp = side(prev);
            if sc >= 0.0 {
                if sp < 0.0 {
                    next.push(crossing(prev, cur, sp, sc));
                }
                next.push(cur);
            } else if sp >= 0.0 {
                next.push(crossing(prev, cur, sp, sc));
            }
        }
        out = next;
        i += 1;
    }
    if out.len() >= 3 {
        out
    } else {
        Vec::new()
    }
}

/// The box round a set of points, or None for none.
pub fn box_of_points(pts: &[Pt]) -> Option<BBox> {
    if pts.is_empty() {
        return None;
    }
    let (mut x0, mut y0, mut x1, mut y1) = (f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
    for p in pts {
        if p.x < x0 {
            x0 = p.x;
        }
        if p.y < y0 {
            y0 = p.y;
        }
        if p.x > x1 {
            x1 = p.x;
        }
        if p.y > y1 {
            y1 = p.y;
        }
    }
    Some(BBox { x0, y0, x1, y1 })
}

/// Whether two boxes share any area.
pub fn boxes_meet(a: &BBox, b: &BBox) -> bool {
    a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1
}

/// The strip of an axial shading between the axis positions `sa` and `sb`: a quadrilateral across the axis, reaching
/// STRIP_REACH axis lengths either side.
pub fn axial_strip(x0: f64, y0: f64, x1: f64, y1: f64, sa: f64, sb: f64) -> Vec<Pt> {
    let dx = x1 - x0;
    let dy = y1 - y0;
    let nx = -dy * STRIP_REACH;
    let ny = dx * STRIP_REACH;
    let at = |s: f64, side: f64| Pt { x: x0 + s * dx + side * nx, y: y0 + s * dy + side * ny };
    vec![at(sa, -1.0), at(sb, -1.0), at(sb, 1.0), at(sa, 1.0)]
}

/// A circle of radius `r` about (cx, cy) as a polygon of DISC_SIDES corners, anticlockwise.
pub fn disc_polygon(cx: f64, cy: f64, r: f64) -> Vec<Pt> {
    (0..DISC_SIDES)
        .map(|i| {
            let a = (2.0 * std::f64::consts::PI * i as f64) / DISC_SIDES as f64;
            Pt { x: cx + r * js::cos(a), y: cy + r * js::sin(a) }
        })
        .collect()
}

/// A corner-by-corner map of a polygon.
pub fn map_points(pts: &[Pt], f: impl Fn(f64, f64) -> Pt) -> Vec<Pt> {
    pts.iter().map(|p| f(p.x, p.y)).collect()
}

/// Colour stops for a colour run, from `samples` (the run's colour at evenly spaced places, first end to last). Stops
/// are added where a straight blend between two stops strays furthest from the run, until every stretch between stops
/// is within STOP_TOLERANCE levels in each channel. The stops' colours are taken in 8 bits. None when that takes more
/// than MAX_STOPS stops.
pub fn fit_stops(samples: &[Vec<f64>]) -> Option<Vec<FittedStop>> {
    if samples.len() < 2 {
        return None;
    }
    let n = samples.len() - 1;
    let channels = samples[0].len();
    // the stop colours in levels, 0 to 255, as the gradient will hold them
    let levels: Vec<Vec<f64>> = samples
        .iter()
        .map(|s| s.iter().map(|v| js::round(js::min(1.0, js::max(0.0, *v)) * 255.0)).collect())
        .collect();
    // the largest error in levels, and where it is, of the blend between samples i and j
    let worst_between = |i: usize, j: usize| -> (f64, f64) {
        let mut at = -1.0;
        let mut err = 0.0;
        for k in i + 1..j {
            let t = (k - i) as f64 / (j - i) as f64;
            for c in 0..channels {
                let blend = at_or_nan(&levels[i], c) + t * (at_or_nan(&levels[j], c) - at_or_nan(&levels[i], c));
                let e = (blend - at_or_nan(&samples[k], c) * 255.0).abs();
                if e > err {
                    err = e;
                    at = k as f64;
                }
            }
        }
        (at, err)
    };
    let mut stops: Vec<usize> = vec![0, n];
    for _pass in 0..64 {
        let mut next: Vec<usize> = vec![stops[0]];
        let mut added = false;
        for p in 0..stops.len() - 1 {
            let (at, err) = worst_between(stops[p], stops[p + 1]);
            if at >= 0.0 && err >= STOP_TOLERANCE {
                next.push(at as usize);
                added = true;
            }
            next.push(stops[p + 1]);
        }
        if !added {
            break;
        }
        if next.len() > MAX_STOPS {
            return None;
        }
        stops = next;
    }
    Some(stops.iter().map(|&k| FittedStop { at: k as f64 / n as f64, rgb: samples[k].clone() }).collect())
}

/// A field of the dictionary read through its references, or null when absent (read.ts's `r.get(d.get(key))`).
fn entry(r: &mut Reader, d: &Dict, key: &str) -> Result<Obj, String> {
    match d.get(key) {
        Some(o) => r.get(o),
        None => Ok(Obj::Null),
    }
}

/// The average colour of a mesh shading (types 4 to 7): every vertex's colour, or every patch corner's, averaged over
/// the components of its colour space. A function gives each colour as its output at the vertex's parameter. Vertices
/// are byte-aligned in type 4 and patches in types 6 and 7; a lattice (type 5) is read as it comes. None when the
/// mesh has no colour to read.
pub fn mesh_average(r: &mut Reader, sh: &Rc<Stream>, typ: u32, cs: &ColorSpace, fnobj: Option<&Obj>) -> Result<Option<Vec<f64>>, String> {
    let d = &sh.dict;
    let bpcoord = num(&entry(r, d, "BitsPerCoordinate")?, 0.0);
    let bpcomp = num(&entry(r, d, "BitsPerComponent")?, 0.0);
    let bpflag = num(&entry(r, d, "BitsPerFlag")?, 8.0);
    let decode = numbers_of(r, d.get("Decode"))?.unwrap_or_default();
    let ok_coord = [1.0, 2.0, 4.0, 8.0, 12.0, 16.0, 24.0, 32.0].contains(&bpcoord);
    let ok_comp = [1.0, 2.0, 4.0, 8.0, 12.0, 16.0].contains(&bpcomp);
    let ok_flag = [2.0, 4.0, 8.0].contains(&bpflag);
    if !(ok_coord && ok_comp && ok_flag) {
        return Ok(None);
    }
    let (bpcoord, bpcomp, bpflag) = (bpcoord as usize, bpcomp as usize, bpflag as usize);
    let n = if fnobj.is_some() { 1 } else { cs.n };
    if n < 1 {
        return Ok(None);
    }
    let data = r.decode(sh)?;
    let total_bits = data.len() * 8;
    let mut pos: usize = 0;
    let mut sum = vec![0.0f64; cs.n];
    let mut count: u64 = 0;
    let mut guard = 0u32;
    while guard < 1_000_000 && pos < total_bits {
        guard += 1;
        if typ == 4 {
            if bits_at(&data, pos as f64, bpflag as u32).is_none() {
                break;
            }
            pos += bpflag + 2 * bpcoord;
            if !read_corner(r, &data, &mut pos, n, bpcomp, &decode, fnobj, cs.n, &mut sum, &mut count)? {
                break;
            }
            pos = pos.div_ceil(8) * 8;
        } else if typ == 5 {
            if bits_at(&data, pos as f64, 1).is_none() {
                break;
            }
            pos += 2 * bpcoord;
            if !read_corner(r, &data, &mut pos, n, bpcomp, &decode, fnobj, cs.n, &mut sum, &mut count)? {
                break;
            }
        } else {
            let flag = match bits_at(&data, pos as f64, bpflag as u32) {
                Some(f) => f,
                None => break,
            };
            pos += bpflag;
            let points = match (flag == 0.0, typ == 6) {
                (true, true) => 12,
                (true, false) => 16,
                (false, true) => 8,
                (false, false) => 12,
            };
            pos += points * 2 * bpcoord;
            if pos > total_bits {
                break;
            }
            let corners = if flag == 0.0 { 4 } else { 2 };
            let mut ok = true;
            for _ in 0..corners {
                ok = read_corner(r, &data, &mut pos, n, bpcomp, &decode, fnobj, cs.n, &mut sum, &mut count)?;
                if !ok {
                    break;
                }
            }
            if !ok {
                break;
            }
            pos = pos.div_ceil(8) * 8;
        }
    }
    Ok(if count > 0 { Some(sum.iter().map(|v| v / count as f64).collect()) } else { None })
}

/// One corner colour of a mesh: its `n` components at `pos` (advancing it), through the function when there is one,
/// added into `sum` when it has at least `cs_n` components. False when the data ends first (read.ts's `corner`).
#[allow(clippy::too_many_arguments)]
fn read_corner(
    r: &mut Reader,
    data: &[u8],
    pos: &mut usize,
    n: usize,
    bpcomp: usize,
    decode: &[f64],
    fnobj: Option<&Obj>,
    cs_n: usize,
    sum: &mut [f64],
    count: &mut u64,
) -> Result<bool, String> {
    let mut v: Vec<f64> = Vec::with_capacity(n);
    for k in 0..n {
        let raw = match bits_at(data, *pos as f64, bpcomp as u32) {
            Some(x) => x,
            None => return Ok(false),
        };
        *pos += bpcomp;
        let lo = decode.get(4 + 2 * k).copied().unwrap_or(0.0);
        let hi = decode.get(5 + 2 * k).copied().unwrap_or(1.0);
        v.push(lo + (raw * (hi - lo)) / (js::pow(2.0, bpcomp as f64) - 1.0));
    }
    let out = match fnobj {
        Some(f) => function_outputs(r, f, &v)?,
        None => Some(v),
    };
    if let Some(out) = out {
        if out.len() >= cs_n {
            for k in 0..cs_n {
                sum[k] += out[k];
            }
            *count += 1;
        }
    }
    Ok(true)
}
