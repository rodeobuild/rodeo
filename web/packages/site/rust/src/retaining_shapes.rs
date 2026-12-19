//! retainingShapes.ts's sums for a retaining wall site modifier, step for step (the same float operations in the same
//! order as the TypeScript, so the same values to the bit): op 1901 chainRuns (connected runs as one line, their heights
//! at each corner), 1902 thinRun (the straight run an extrude stands on), 1903 retainingBand (the band's outline and its
//! heights along each edge), 1904 carriedHeights (new corners keeping the heights of the old ones). The band calls
//! path_shapes' pathway_sections and path_outline from Rust, not through the module, so the loop over the corners stays
//! in one call. A run is seven numbers (start x and y, end x and y, top, bottom, thickness); a vertex five (x, y, left,
//! right, pad); the options six (width, left, right, start, end as 0 or 1, padOffset). A run list, vertex list, point
//! or option that is not finite is handed back to the TypeScript, and so is a band whose sections are not one to a
//! vertex (the TypeScript throws there).

use crate::path_shapes::{length, path_outline, pathway_sections, Sec};
use crate::points2;
use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;
use rodeo_geom::geom::P;
use std::cmp::Ordering;

/// SLIVER and MOST_ALONG in retainingShapes.ts.
const SLIVER: f64 = 0.02;
const MOST_ALONG: f64 = 300.0;

#[derive(Clone, Copy)]
struct Run {
    start: P,
    end: P,
    top: f64,
    bottom: f64,
    thickness: f64,
}

#[derive(Clone, Copy)]
struct Vtx {
    x: f64,
    y: f64,
    left: f64,
    right: f64,
    pad: f64,
}

#[derive(Clone, Copy)]
struct Opts {
    width: f64,
    left: bool,
    right: bool,
    start: bool,
    end: bool,
    pad_offset: f64,
}

fn hand_off<T>(what: &str) -> Result<T, String> {
    Err(to_typescript(what))
}

fn finite_all(xs: &[f64]) -> Result<(), String> {
    if xs.iter().all(|x| x.is_finite()) {
        Ok(())
    } else {
        hand_off("a number is not finite")
    }
}

fn nums_of(v: &Value) -> Result<Vec<f64>, String> {
    let n = v.nums().ok_or_else(|| to_typescript("expected a list of numbers"))?;
    finite_all(&n)?;
    Ok(n)
}

fn num(v: &Value) -> Result<f64, String> {
    match v.as_f64() {
        Some(x) if x.is_finite() => Ok(x),
        _ => hand_off("a number is not finite"),
    }
}

/// Math.hypot of the difference, as the TypeScript's dist(a, b).
fn dist(a: P, b: P) -> f64 {
    js::hypot(&[b.x - a.x, b.y - a.y])
}

/// mix(a, b, t) in retainingShapes.ts.
fn mix(a: P, b: P, t: f64) -> P {
    P { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }
}

fn lerp(a: f64, b: f64, t: f64) -> f64 {
    a + (b - a) * t
}

/// `x || 1` for a denominator: a zero or NaN becomes 1.
fn or1(x: f64) -> f64 {
    if x == 0.0 || x.is_nan() {
        1.0
    } else {
        x
    }
}

fn flipped(r: Run) -> Run {
    Run { start: r.end, end: r.start, ..r }
}

fn runs_in(v: &Value) -> Result<Vec<Run>, String> {
    let n = nums_of(v)?;
    if n.len() % 7 != 0 {
        return hand_off("the runs come in sevens");
    }
    Ok(n.chunks_exact(7)
        .map(|c| Run { start: P { x: c[0], y: c[1] }, end: P { x: c[2], y: c[3] }, top: c[4], bottom: c[5], thickness: c[6] })
        .collect())
}

fn vtx_in(v: &Value) -> Result<Vec<Vtx>, String> {
    let n = nums_of(v)?;
    if n.len() % 5 != 0 {
        return hand_off("the vertices come in fives");
    }
    Ok(n.chunks_exact(5).map(|c| Vtx { x: c[0], y: c[1], left: c[2], right: c[3], pad: c[4] }).collect())
}

fn vtx_value(v: &[Vtx]) -> Value {
    let mut f = Vec::with_capacity(v.len() * 5);
    for q in v {
        f.extend_from_slice(&[q.x, q.y, q.left, q.right, q.pad]);
    }
    Value::F64s(f)
}

fn opts_in(v: &Value) -> Result<Opts, String> {
    let n = nums_of(v)?;
    if n.len() != 6 {
        return hand_off("the options are six numbers");
    }
    Ok(Opts {
        width: n[0],
        left: n[1] != 0.0,
        right: n[2] != 0.0,
        start: n[3] != 0.0,
        end: n[4] != 0.0,
        pad_offset: n[5],
    })
}

fn points_of(v: &Value) -> Result<Vec<P>, String> {
    Ok(points2(v)?.into_iter().map(|q| P { x: q[0], y: q[1] }).collect())
}

struct Chain {
    width: f64,
    line: Vec<P>,
    tops: Vec<f64>,
    bottoms: Vec<f64>,
}

/// chainRuns in retainingShapes.ts: runs in any order and either way round, as one line going the way the first was
/// drawn; None if they don't all connect.
fn chain_runs(sources: &[Run]) -> Option<Chain> {
    if sources.is_empty() {
        return None;
    }
    let thick: Vec<f64> = sources.iter().map(|r| r.thickness).collect();
    let width = js::max_of(&thick);
    // joined walls' lines needn't quite meet at a corner
    let reach = width * 2.0 + 1.0;
    let mut left: Vec<Run> = sources[1..].to_vec();
    let mut chain: Vec<Run> = vec![sources[0]];
    let mut found = true;
    while found && !left.is_empty() {
        found = false;
        for i in 0..left.len() {
            let r = left[i];
            let (head, tail) = (chain[0].start, chain[chain.len() - 1].end);
            if dist(tail, r.start) <= reach {
                chain.push(r);
            } else if dist(tail, r.end) <= reach {
                chain.push(flipped(r));
            } else if dist(head, r.end) <= reach {
                chain.insert(0, r);
            } else if dist(head, r.start) <= reach {
                chain.insert(0, flipped(r));
            } else {
                continue;
            }
            left.remove(i);
            found = true;
            break;
        }
    }
    if !left.is_empty() {
        return None;
    }
    let inner: Vec<(P, f64, f64)> = chain[1..]
        .iter()
        .enumerate()
        .map(|(i, r)| (mix(chain[i].end, r.start, 0.5), (chain[i].top + r.top) / 2.0, (chain[i].bottom + r.bottom) / 2.0))
        .collect();
    let (first, last) = (chain[0], chain[chain.len() - 1]);
    let mut line = vec![first.start];
    line.extend(inner.iter().map(|q| q.0));
    line.push(last.end);
    let mut tops = vec![first.top];
    tops.extend(inner.iter().map(|q| q.1));
    tops.push(last.top);
    let mut bottoms = vec![first.bottom];
    bottoms.extend(inner.iter().map(|q| q.2));
    bottoms.push(last.bottom);
    Some(Chain { width, line, tops, bottoms })
}

/// hullOf in retainingShapes.ts: a monotone chain, the sort by x then y (stable, as the TypeScript's sort is).
fn hull_of(points: &[P]) -> Vec<P> {
    let mut sorted = points.to_vec();
    sorted.sort_by(|a, b| {
        let mut c = a.x - b.x;
        if c == 0.0 {
            c = a.y - b.y;
        }
        if c < 0.0 {
            Ordering::Less
        } else if c > 0.0 {
            Ordering::Greater
        } else {
            Ordering::Equal
        }
    });
    let cross = |o: P, a: P, b: P| (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
    let half = |from: &[P]| -> Vec<P> {
        let mut out: Vec<P> = Vec::new();
        for &p in from {
            while out.len() >= 2 && cross(out[out.len() - 2], out[out.len() - 1], p) <= 0.0 {
                out.pop();
            }
            out.push(p);
        }
        out.pop();
        out
    };
    let mut reversed = sorted.clone();
    reversed.reverse();
    let mut hull = half(&sorted);
    hull.extend(half(&reversed));
    hull
}

/// thinRun in retainingShapes.ts: the long way along the tightest box round a footprint, the short way its thickness.
fn thin_run(points: &[P], top: f64, bottom: f64) -> Option<Run> {
    let hull = hull_of(points);
    if hull.len() < 3 {
        return None;
    }
    let mut best: Option<(f64, Run)> = None;
    for (i, &p) in hull.iter().enumerate() {
        let q = hull[(i + 1) % hull.len()];
        let len = dist(p, q);
        if !(len > 0.0) {
            continue;
        }
        let (ux, uy) = ((q.x - p.x) / len, (q.y - p.y) / len);
        let along: Vec<f64> = hull.iter().map(|h| h.x * ux + h.y * uy).collect();
        let across: Vec<f64> = hull.iter().map(|h| -h.x * uy + h.y * ux).collect();
        let (a0, a1) = (js::min_of(&along), js::max_of(&along));
        let (c0, c1) = (js::min_of(&across), js::max_of(&across));
        let (long, short) = (a1 - a0, c1 - c0);
        let area = long * short;
        if let Some((best_area, _)) = best {
            if area >= best_area {
                continue;
            }
        }
        let boxed = |a: f64, c: f64| P { x: a * ux - c * uy, y: a * uy + c * ux };
        let middle = (c0 + c1) / 2.0;
        let run = if long >= short {
            Run { start: boxed(a0, middle), end: boxed(a1, middle), top, bottom, thickness: short }
        } else {
            Run { start: boxed((a0 + a1) / 2.0, c0), end: boxed((a0 + a1) / 2.0, c1), top, bottom, thickness: long }
        };
        best = Some((area, run));
    }
    best.map(|b| b.1)
}

/// bandSections in retainingShapes.ts: the sections of the centre line, thin on a side left out.
fn band_sections(v: &[Vtx], o: &Opts) -> Vec<Sec> {
    let line: Vec<P> = v.iter().map(|q| P { x: q.x, y: q.y }).collect();
    pathway_sections(&line, o.width)
        .into_iter()
        .map(|c| Sec {
            at: c.at,
            c: c.c,
            left: if o.left { c.left } else { mix(c.c, c.left, SLIVER) },
            right: if o.right { c.right } else { mix(c.c, c.right, SLIVER) },
        })
        .collect()
}

fn put(s: &mut Vec<[f64; 3]>, p: P, z: f64) {
    s.push([p.x, p.y, z]);
}

type Band = (Vec<P>, Vec<[f64; 3]>);

/// retainingBand in retainingShapes.ts: the outline and the heights along each edge that's in; None if there is no band.
fn retaining_band(v: &[Vtx], o: &Opts) -> Result<Option<Band>, String> {
    let sections = band_sections(v, o);
    let line: Vec<P> = v.iter().map(|q| P { x: q.x, y: q.y }).collect();
    let len = length(&line);
    if sections.len() < 2 || !(len > 0.0) || !(o.width > 0.0) {
        return Ok(None);
    }
    if sections.len() != v.len() {
        return hand_off("the band's sections are not one to a vertex");
    }
    // close enough together to keep the ground from cutting across the band
    let step = js::max(o.width, len / MOST_ALONG);
    // without an end edge the pad stops short, and the ground runs round the wall's end
    let clear = js::min(o.width, len / 4.0);
    let mut samples: Vec<[f64; 3]> = Vec::new();
    for i in 0..sections.len() - 1 {
        let (a, b, p, q) = (sections[i], sections[i + 1], v[i], v[i + 1]);
        let count = js::max(1.0, ((b.at - a.at) / step).ceil());
        let mut k = if i == 0 { 0.0 } else { 1.0 };
        while k <= count {
            let t = k / count;
            if o.left {
                put(&mut samples, mix(a.left, b.left, t), lerp(p.left, q.left, t));
            }
            if o.right {
                put(&mut samples, mix(a.right, b.right, t), lerp(p.right, q.right, t));
            }
            let at = lerp(a.at, b.at, t);
            if (o.start || at >= clear) && (o.end || at <= len - clear) {
                put(&mut samples, mix(a.c, b.c, t), lerp(p.pad, q.pad, t) + o.pad_offset);
            }
            k += 1.0;
        }
    }
    let across = |c: Sec, q: Vtx, s: &mut Vec<[f64; 3]>| {
        let pad = q.pad + o.pad_offset;
        if o.left {
            put(s, mix(c.c, c.left, 0.5), (pad + q.left) / 2.0);
        }
        if o.right {
            put(s, mix(c.c, c.right, 0.5), (pad + q.right) / 2.0);
        }
    };
    if o.start {
        across(sections[0], v[0], &mut samples);
    }
    if o.end {
        across(sections[sections.len() - 1], v[v.len() - 1], &mut samples);
    }
    Ok(Some((path_outline(&sections), samples)))
}

/// carriedHeights in retainingShapes.ts: new corners keep the heights of the old ones, by order if there are as many, or
/// else from the nearest place along the old line.
fn carried_heights(old: &[Vtx], line: &[P]) -> Result<Vec<Vtx>, String> {
    if old.len() == line.len() {
        return Ok(line
            .iter()
            .zip(old)
            .map(|(p, o)| Vtx { x: p.x, y: p.y, left: o.left, right: o.right, pad: o.pad })
            .collect());
    }
    if old.is_empty() {
        return hand_off("no old heights to carry");
    }
    Ok(line
        .iter()
        .map(|p| {
            let mut best = Vtx { x: p.x, y: p.y, left: old[0].left, right: old[0].right, pad: old[0].pad };
            let mut far = f64::INFINITY;
            for i in 0..old.len() - 1 {
                let (a, b) = (old[i], old[i + 1]);
                let (dx, dy) = (b.x - a.x, b.y - a.y);
                let t = js::max(0.0, js::min(1.0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / or1(dx * dx + dy * dy)));
                let off = js::hypot(&[a.x + dx * t - p.x, a.y + dy * t - p.y]);
                if off < far {
                    far = off;
                    best = Vtx {
                        x: p.x,
                        y: p.y,
                        left: lerp(a.left, b.left, t),
                        right: lerp(a.right, b.right, t),
                        pad: lerp(a.pad, b.pad, t),
                    };
                }
            }
            best
        })
        .collect())
}

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => {
            let runs = runs_in(input.at(0))?;
            Ok(match chain_runs(&runs) {
                Some(c) => {
                    let n = c.line.len();
                    let mut f = vec![c.width, n as f64];
                    f.extend(c.line.iter().flat_map(|p| [p.x, p.y]));
                    f.extend(c.tops);
                    f.extend(c.bottoms);
                    Value::F64s(f)
                }
                None => Value::Null,
            })
        }
        2 => {
            let points = points_of(input.at(0))?;
            let (top, bottom) = (num(input.at(1))?, num(input.at(2))?);
            Ok(match thin_run(&points, top, bottom) {
                Some(r) => Value::F64s(vec![r.start.x, r.start.y, r.end.x, r.end.y, r.top, r.bottom, r.thickness]),
                None => Value::Null,
            })
        }
        3 => {
            let v = vtx_in(input.at(0))?;
            let o = opts_in(input.at(1))?;
            Ok(match retaining_band(&v, &o)? {
                Some((ring, samples)) => {
                    let mut f = vec![ring.len() as f64];
                    f.extend(ring.iter().flat_map(|p| [p.x, p.y]));
                    f.extend(samples.iter().flat_map(|s| s.iter().copied()));
                    Value::F64s(f)
                }
                None => Value::Null,
            })
        }
        4 => {
            let old = vtx_in(input.at(0))?;
            let line = points_of(input.at(1))?;
            Ok(vtx_value(&carried_heights(&old, &line)?))
        }
        _ => Err(format!("no retaining operation {own}")),
    }
}
