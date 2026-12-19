//! plan.ts's helpers, step for step (the same float operations in the same order, the same comparisons): the intervals
//! along a line (union, intersect, subtract, measure, covers) and the segment and polygon maths (crossAt, crosses,
//! nearestOn, signedArea, inside). Operations 1 to 10, by the module's own numbers.
//!
//! Spans are [a, b] pairs and points are {x, y}. Any number that is not finite is handed back to the TypeScript
//! (to_typescript), since the TypeScript's sort and comparisons on such numbers are not worth matching here.

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};
use std::cmp::Ordering;
use std::collections::{HashMap, HashSet};
use crate::grid::Grid;

type Span = [f64; 2];
type Pt = (f64, f64);

/// A span: a pair of finite numbers.
fn span(v: &Value) -> Result<Span, String> {
    let n = v.nums().filter(|n| n.len() == 2).ok_or("a span is a pair of numbers")?;
    if !n.iter().all(|x| x.is_finite()) {
        return Err(to_typescript("a span is not finite"));
    }
    Ok([n[0], n[1]])
}

/// A list of spans (an empty list may come as no items at all).
fn spans(v: &Value) -> Result<Vec<Span>, String> {
    match v {
        Value::Arr(items) => items.iter().map(span).collect(),
        other => match other.nums() {
            Some(n) if n.is_empty() => Ok(Vec::new()),
            _ => Err("a list of spans is expected".to_string()),
        },
    }
}

/// A point {x, y}, finite.
fn pt(v: &Value) -> Result<Pt, String> {
    let x = v.get("x").as_f64().ok_or_else(|| to_typescript("a point has no x"))?;
    let y = v.get("y").as_f64().ok_or_else(|| to_typescript("a point has no y"))?;
    if !(x.is_finite() && y.is_finite()) {
        return Err(to_typescript("a point is not finite"));
    }
    Ok((x, y))
}

fn points(v: &Value) -> Result<Vec<Pt>, String> {
    let items = v.as_arr().ok_or("a point list is expected")?;
    items.iter().map(pt).collect()
}

fn num(v: &Value) -> Result<f64, String> {
    let x = v.as_f64().ok_or("a number is expected")?;
    if !x.is_finite() {
        return Err(to_typescript("a number is not finite"));
    }
    Ok(x)
}

fn spans_value(list: &[Span]) -> Value {
    Value::Arr(list.iter().map(|s| Value::Nums(s.to_vec())).collect())
}

fn pt_value(p: Pt) -> Value {
    Obj::new().set("x", p.0).set("y", p.1).into()
}

// ---- intervals along a line ----

/// union(spans): the spans that are not empty, sorted by start, the touching ones joined.
pub fn union(list: &[Span]) -> Vec<Span> {
    let mut s: Vec<Span> = list.iter().copied().filter(|p| p[1] > p[0]).collect();
    s.sort_by(|p, q| p[0].partial_cmp(&q[0]).unwrap_or(Ordering::Equal));
    let mut out: Vec<Span> = Vec::new();
    for [a, b] in s {
        match out.last_mut() {
            Some(last) if a <= last[1] => last[1] = js::max(last[1], b),
            _ => out.push([a, b]),
        }
    }
    out
}

/// intersect(p, q): the parts both lists cover.
pub fn intersect(p: &[Span], q: &[Span]) -> Vec<Span> {
    let mut out = Vec::new();
    let (mut i, mut j) = (0, 0);
    while i < p.len() && j < q.len() {
        let a = js::max(p[i][0], q[j][0]);
        let b = js::min(p[i][1], q[j][1]);
        if b > a {
            out.push([a, b]);
        }
        if p[i][1] < q[j][1] {
            i += 1;
        } else {
            j += 1;
        }
    }
    out
}

/// subtract(p, q): p without q.
pub fn subtract(p: &[Span], q: &[Span]) -> Vec<Span> {
    let mut out: Vec<Span> = p.to_vec();
    for &[c, d] in q {
        let mut next = Vec::new();
        for [a, b] in out {
            if d <= a || c >= b {
                next.push([a, b]);
            } else {
                if c > a {
                    next.push([a, c]);
                }
                if d < b {
                    next.push([d, b]);
                }
            }
        }
        out = next;
    }
    out
}

/// measure(s): the total length of the spans, summed in order.
pub fn measure(s: &[Span]) -> f64 {
    let mut n = 0.0;
    for &[a, b] in s {
        n = n + b - a;
    }
    n
}

/// covers(s, x): whether some span holds x, ends included.
pub fn covers(s: &[Span], x: f64) -> bool {
    s.iter().any(|&[a, b]| a <= x && x <= b)
}

// ---- segments and polygons ----

fn dot(a: Pt, b: Pt) -> f64 {
    a.0 * b.0 + a.1 * b.1
}

fn cross(a: Pt, b: Pt) -> f64 {
    a.0 * b.1 - a.1 * b.0
}

fn sub(a: Pt, b: Pt) -> Pt {
    (a.0 - b.0, a.1 - b.1)
}

/// crossAt(p, r, q, w): [s, t] where p + s·r and q + t·w cross, or None when they are parallel.
pub fn cross_at(p: Pt, r: Pt, q: Pt, w: Pt) -> Option<[f64; 2]> {
    let d = cross(r, w);
    let mut scale = js::hypot2(r.0, r.1) * js::hypot2(w.0, w.1);
    if scale.is_nan() || scale == 0.0 {
        scale = 1.0;
    }
    if d.abs() < 1e-12 * scale {
        return None;
    }
    let qp = sub(q, p);
    Some([cross(qp, w) / d, cross(qp, r) / d])
}

/// crosses(a, b, c, d): whether ab and cd cross, each strictly inside the other.
pub fn crosses(a: Pt, b: Pt, c: Pt, d: Pt) -> bool {
    match cross_at(a, sub(b, a), c, sub(d, c)) {
        Some([s, t]) => s > 0.0 && s < 1.0 && t > 0.0 && t < 1.0,
        None => false,
    }
}

/// nearestOn(p, a, b): the nearest point to p on segment ab.
pub fn nearest_on(p: Pt, a: Pt, b: Pt) -> Pt {
    let d = sub(b, a);
    let l2 = dot(d, d);
    let t = if l2 > 0.0 { js::max(0.0, js::min(1.0, dot(sub(p, a), d) / l2)) } else { 0.0 };
    (a.0 + (b.0 - a.0) * t, a.1 + (b.1 - a.1) * t)
}

/// signedArea(pts): half the shoelace sum.
pub fn signed_area(pts: &[Pt]) -> f64 {
    let mut s = 0.0;
    for i in 0..pts.len() {
        s += cross(pts[i], pts[(i + 1) % pts.len()]);
    }
    s / 2.0
}

/// inside(p, poly): the even-odd rule.
pub fn inside(p: Pt, poly: &[Pt]) -> bool {
    let mut hit = false;
    let mut j = poly.len().wrapping_sub(1);
    for i in 0..poly.len() {
        let (a, b) = (poly[i], poly[j]);
        if (a.1 > p.1) != (b.1 > p.1) && p.0 < ((b.0 - a.0) * (p.1 - a.1)) / (b.1 - a.1) + a.0 {
            hit = !hit;
        }
        j = i;
    }
    hit
}

// ---- the line families ----

const DEG: f64 = std::f64::consts::PI / 180.0;
const BINS: usize = 720;
const FAMILY_DEG: f64 = 3.0;

/// The fields findFamilies reads of a Line, and what it sets (fam, the frame).
pub struct Line {
    pub a: Pt,
    pub b: Pt,
    pub len: f64,
    pub used: bool,
    pub fam: f64,
    pub x0: f64,
    pub x1: f64,
    pub y0: f64,
    pub y1: f64,
}

/// A family: its direction along (u) and across (n).
pub struct Family {
    pub u: Pt,
    pub n: Pt,
}

/// plan.ts's angle180: a direction as degrees in [0, 180).
fn angle180(d: Pt) -> f64 {
    ((((js::atan2(d.1, d.0) * 180.0) / std::f64::consts::PI) % 180.0) + 180.0) % 180.0
}

/// plan.ts's apart: the angle between two directions, in [0, 90].
fn apart(a: f64, b: f64) -> f64 {
    let d = (a - b).abs() % 180.0;
    js::min(d, 180.0 - d)
}

fn perp(a: Pt) -> Pt {
    (-a.1, a.0)
}

/// plan.ts's setFrame: along and across at each end, a and b swapped so x0 <= x1.
fn set_frame(l: &mut Line, f: &Family) -> bool {
    let mut xa = dot(l.a, f.u);
    let mut xb = dot(l.b, f.u);
    let mut swapped = false;
    if xb < xa {
        std::mem::swap(&mut l.a, &mut l.b);
        std::mem::swap(&mut xa, &mut xb);
        swapped = true;
    }
    l.x0 = xa;
    l.x1 = xb;
    l.y0 = dot(l.a, f.n);
    l.y1 = dot(l.b, f.n);
    swapped
}

/// findFamilies: the directions most of the line work runs along, from a length-weighted histogram of angles. The
/// returned lines' fam is set where a family took it, and set_frame's swap is reported (the TypeScript swaps the same
/// references); a line with no family has none reported.
pub fn find_families(lines: &mut [Line]) -> (Vec<Family>, Vec<Option<bool>>) {
    let mut hist = vec![0.0f64; BINS];
    let ang: Vec<f64> = lines.iter().map(|l| angle180((l.b.0 - l.a.0, l.b.1 - l.a.1))).collect();
    let bin = |a: f64| js::min((BINS - 1) as f64, (a * 4.0).floor()) as usize;
    let mut total = 0.0;
    for (i, l) in lines.iter().enumerate() {
        if l.used {
            continue;
        }
        hist[bin(ang[i])] += l.len;
        total += l.len;
    }
    let mut fams: Vec<Family> = Vec::new();
    let least = js::max(400.0, total * 0.002);
    for _round in 0..24 {
        let mut best: i64 = -1;
        let mut best_w = 0.0;
        for i in 0..BINS {
            let mut w = 0.0;
            for j in -4i64..=4 {
                w += hist[((i as i64 + j + BINS as i64) % BINS as i64) as usize];
            }
            if w > best_w {
                best_w = w;
                best = i as i64;
            }
        }
        if best < 0 || best_w < least {
            break;
        }
        let peak = (best as f64 + 0.5) / 4.0;
        // the length-weighted mean of the free lines near it (doubled angles, as directions wrap at 180°)
        let mut sx = 0.0;
        let mut sy = 0.0;
        for (i, l) in lines.iter().enumerate() {
            if l.used || l.fam >= 0.0 || apart(ang[i], peak) > 1.5 {
                continue;
            }
            sx += l.len * js::cos(ang[i] * 2.0 * DEG);
            sy += l.len * js::sin(ang[i] * 2.0 * DEG);
        }
        let mean = (((js::atan2(sy, sx) / DEG / 2.0) % 180.0) + 180.0) % 180.0;
        let f = fams.len();
        let u = (js::cos(mean * DEG), js::sin(mean * DEG));
        fams.push(Family { u, n: perp(u) });
        let mut took = 0;
        for (i, l) in lines.iter_mut().enumerate() {
            if l.used || l.fam >= 0.0 || apart(ang[i], mean) > FAMILY_DEG {
                continue;
            }
            l.fam = f as f64;
            hist[bin(ang[i])] -= l.len;
            took += 1;
        }
        if took == 0 {
            for j in -4i64..=4 {
                hist[((best + j + BINS as i64) % BINS as i64) as usize] = 0.0;
            }
        }
    }
    let mut swaps = Vec::with_capacity(lines.len());
    for l in lines.iter_mut() {
        if l.fam >= 0.0 {
            let f = &fams[l.fam as usize];
            swaps.push(Some(set_frame(l, f)));
        } else {
            swaps.push(None);
        }
    }
    (fams, swaps)
}

/// The lines of the input: {ax, ay, bx, by, len, used, fam}, every number finite (else the TypeScript runs).
fn line_list(v: &Value) -> Result<Vec<Line>, String> {
    let items = v.as_arr().ok_or("a line list is expected")?;
    items
        .iter()
        .map(|o| {
            let n = |k: &str| -> Result<f64, String> {
                let x = o.get(k).as_f64().ok_or_else(|| to_typescript("a line has no number"))?;
                if !x.is_finite() {
                    return Err(to_typescript("a line is not finite"));
                }
                Ok(x)
            };
            Ok(Line {
                a: (n("ax")?, n("ay")?),
                b: (n("bx")?, n("by")?),
                len: n("len")?,
                used: o.get("used").as_bool().unwrap_or(false),
                fam: n("fam")?,
                x0: 0.0,
                x1: 0.0,
                y0: 0.0,
                y1: 0.0,
            })
        })
        .collect()
}

fn families_value(lines: &[Line], fams: &[Family], swaps: &[Option<bool>]) -> Value {
    let fams_v = fams
        .iter()
        .map(|f| Obj::new().set("u", pt_value(f.u)).set("n", pt_value(f.n)).into())
        .collect();
    let lines_v = lines
        .iter()
        .zip(swaps)
        .map(|(l, s)| match s {
            Some(swapped) => Obj::new()
                .set("fam", l.fam)
                .set("swapped", *swapped)
                .set("x0", l.x0)
                .set("x1", l.x1)
                .set("y0", l.y0)
                .set("y1", l.y1)
                .into(),
            None => Value::Null,
        })
        .collect();
    Obj::new().set("fams", Value::Arr(fams_v)).set("lines", Value::Arr(lines_v)).into()
}

// ---- mergeCollinear ----

const SNAP: f64 = 25.0;
const SAME: f64 = 8.0;
const TWO25: f64 = 33554432.0;
const TWO26: f64 = 67108864.0;

/// A line as mergeCollinear reads and sets it: the fields of the TypeScript Line it touches, and where it came from
/// (base, the raw line whose other fields a joined line keeps).
#[derive(Clone)]
pub struct Piece {
    pub base: usize,
    pub a: Pt,
    pub b: Pt,
    pub len: f64,
    pub src: Vec<f64>,
    pub hint: String,
    pub fam: f64,
    pub x0: f64,
    pub x1: f64,
    pub y0: f64,
    pub y1: f64,
    pub used: bool,
}

/// What mergeCollinear hands back for one line: the raw line itself (kept), or a line made from raw line `base`.
pub enum Item {
    Keep(usize),
    Made(Piece),
}

fn mid_y(l: &Piece) -> f64 {
    (l.y0 + l.y1) / 2.0
}

/// A comparator's answer for a difference (the sign is all a sort reads).
fn by_diff(d: f64) -> Ordering {
    if d < 0.0 {
        Ordering::Less
    } else if d > 0.0 {
        Ordering::Greater
    } else {
        Ordering::Equal
    }
}

/// The key of a grid cell, as plan.ts's key(i, j) (the same float operations).
fn cell_key(i: f64, j: f64) -> u64 {
    ((i + TWO25) * TWO26 + (j + TWO25) + 0.0).to_bits()
}

/// mergeCollinear: pieces of one line joined into one (the same line drawn twice, pieces overlapping, and pieces meeting
/// end to end or a few millimetres apart where nothing else ends). Pieces are grouped by family and by window or door
/// hint, in the order their groups first appear, as the TypeScript's Map does.
pub fn merge_collinear(raw: &[Piece], fams: &[Family]) -> Vec<Item> {
    const R: f64 = 12.0;
    let mut ends: HashMap<u64, u32> = HashMap::new();
    for l in raw {
        for p in [l.a, l.b] {
            let k = cell_key((p.0 / R).floor(), (p.1 / R).floor());
            *ends.entry(k).or_insert(0) += 1;
        }
    }
    let ends_near = |p: Pt| -> u32 {
        let ci = (p.0 / R).floor();
        let cj = (p.1 / R).floor();
        let mut n = 0;
        for i in -1..=1 {
            for j in -1..=1 {
                n += ends.get(&cell_key(ci + i as f64, cj + j as f64)).copied().unwrap_or(0);
            }
        }
        n
    };
    let mut out: Vec<Item> = Vec::new();
    let mut groups: Vec<(f64, u8, Vec<Piece>)> = Vec::new();
    for (i, l) in raw.iter().enumerate() {
        if l.fam < 0.0 || l.used {
            out.push(Item::Keep(i));
            continue;
        }
        // window and door lines stay apart from the rest
        let tag: u8 = match l.hint.as_str() {
            "door" => 1,
            "window" => 2,
            _ => 0,
        };
        match groups.iter_mut().find(|g| g.0 == l.fam && g.1 == tag) {
            Some(g) => g.2.push(l.clone()),
            None => groups.push((l.fam, tag, vec![l.clone()])),
        }
    }
    for (fam, _tag, mut list) in groups {
        let f = &fams[fam as usize];
        list.sort_by(|p, q| by_diff(mid_y(p) - mid_y(q)));
        let mut i = 0;
        while i < list.len() {
            let mut j = i + 1;
            while j < list.len() && mid_y(&list[j]) - mid_y(&list[j - 1]) <= SAME && mid_y(&list[j]) - mid_y(&list[i]) <= 1.5 * SAME {
                j += 1;
            }
            let mut run: Vec<Piece> = list[i..j].to_vec();
            run.sort_by(|p, q| by_diff(p.x0 - q.x0));
            let mut cur = run[0].clone();
            for it in &run[1..] {
                let gap = it.x0 - cur.x1;
                let mid = lerp_pt(cur.b, it.a, 0.5);
                let join = it.x1 <= cur.x1 + SNAP || gap < -SNAP || (gap <= 10.0 && ends_near(mid) <= 2);
                if join {
                    if it.x1 > cur.x1 {
                        cur.b = it.b;
                        cur.x1 = it.x1;
                        cur.y1 = it.y1;
                    }
                    cur.src.extend_from_slice(&it.src);
                    if it.hint == "wall" {
                        cur.hint = "wall".to_string();
                    }
                } else {
                    cur.len = js::hypot2(cur.a.0 - cur.b.0, cur.a.1 - cur.b.1);
                    out.push(Item::Made(cur));
                    cur = it.clone();
                }
            }
            cur.len = js::hypot2(cur.a.0 - cur.b.0, cur.a.1 - cur.b.1);
            let mut tmp = Line { a: cur.a, b: cur.b, len: cur.len, used: cur.used, fam: cur.fam, x0: cur.x0, x1: cur.x1, y0: cur.y0, y1: cur.y1 };
            set_frame(&mut tmp, f);
            cur.a = tmp.a;
            cur.b = tmp.b;
            cur.x0 = tmp.x0;
            cur.x1 = tmp.x1;
            cur.y0 = tmp.y0;
            cur.y1 = tmp.y1;
            out.push(Item::Made(cur));
            i = j;
        }
    }
    out
}

/// plan.ts's lerp on points.
fn lerp_pt(a: Pt, b: Pt, t: f64) -> Pt {
    (a.0 + (b.0 - a.0) * t, a.1 + (b.1 - a.1) * t)
}

/// The pieces of the input (mergeCollinear's raw lines, each with a base index) and the families. Every number is
/// finite and every hint a string (else the TypeScript runs).
fn piece_list(v: &Value) -> Result<Vec<Piece>, String> {
    let items = v.as_arr().ok_or("a line list is expected")?;
    items
        .iter()
        .enumerate()
        .map(|(base, o)| {
            let n = |k: &str| -> Result<f64, String> {
                let x = o.get(k).as_f64().ok_or_else(|| to_typescript("a line has no number"))?;
                if !x.is_finite() {
                    return Err(to_typescript("a line is not finite"));
                }
                Ok(x)
            };
            let src = o.get("src").nums().ok_or_else(|| to_typescript("a line has no src"))?;
            if !src.iter().all(|x| x.is_finite()) {
                return Err(to_typescript("a line's src is not finite"));
            }
            let hint = o.get("hint").as_str().ok_or_else(|| to_typescript("a line has no hint"))?.to_string();
            Ok(Piece {
                base,
                a: (n("ax")?, n("ay")?),
                b: (n("bx")?, n("by")?),
                len: n("len")?,
                src,
                hint,
                fam: n("fam")?,
                x0: n("x0")?,
                x1: n("x1")?,
                y0: n("y0")?,
                y1: n("y1")?,
                used: o.get("used").as_bool().ok_or_else(|| to_typescript("a line has no used flag"))?,
            })
        })
        .collect()
}

fn family_list(v: &Value) -> Result<Vec<Family>, String> {
    let items = v.as_arr().ok_or("a family list is expected")?;
    items.iter().map(|f| -> Result<Family, String> { Ok(Family { u: pt(f.get("u"))?, n: pt(f.get("n"))? }) }).collect()
}

fn items_value(items: &[Item]) -> Value {
    Value::Arr(
        items
            .iter()
            .map(|it| match it {
                Item::Keep(i) => Obj::new().set("base", *i as f64).set("keep", true).into(),
                Item::Made(p) => Obj::new()
                    .set("base", p.base as f64)
                    .set("keep", false)
                    .set("a", pt_value(p.a))
                    .set("b", pt_value(p.b))
                    .set("len", p.len)
                    .set("src", Value::Nums(p.src.clone()))
                    .set("hint", Value::Str(p.hint.clone()))
                    .set("x0", p.x0)
                    .set("x1", p.x1)
                    .set("y0", p.y0)
                    .set("y1", p.y1)
                    .into(),
            })
            .collect(),
    )
}

// ---- findDimensions ----

/// A line as findDimensions reads it and sets it: its ends, length, class hint and use.
pub struct Ln {
    pub a: Pt,
    pub b: Pt,
    pub len: f64,
    pub hint: String,
    pub usage: String,
}

fn unit_pt(a: Pt) -> Pt {
    let l0 = js::hypot2(a.0, a.1);
    let l = if l0 == 0.0 || l0.is_nan() { 1.0 } else { l0 };
    (a.0 / l, a.1 / l)
}

/// plan.ts's findDimensions' `loose` test: no other line (but i and k) runs within SNAP / 2 of p, near it.
fn loose_at(grid: &mut Grid, lines: &[Ln], p: Pt, i: usize, k: usize) -> bool {
    grid.around(p, SNAP).into_iter().all(|j| {
        if j == k || j == i {
            return true;
        }
        let o = &lines[j];
        dist_pt(p, nearest_on(p, o.a, o.b)) > SNAP / 2.0
    })
}

fn dist_pt(a: Pt, b: Pt) -> f64 {
    js::hypot2(a.0 - b.0, a.1 - b.1)
}

/// plan.ts's findDimensions: dimension lines (long lines crossed by at least two slanted ticks whose own ends touch
/// nothing), with their ticks and the extension lines that end at them. Sets the lines' use to "dim" as the TypeScript
/// does, one by one, and returns how many dimension lines were found and which lines changed to "dim".
pub fn find_dimensions(lines: &mut [Ln], grid: &mut Grid) -> (usize, Vec<usize>) {
    let initial: Vec<bool> = lines.iter().map(|l| l.usage == "dim").collect();
    let mut dims: Vec<usize> = Vec::new();
    for (i, l) in lines.iter().enumerate() {
        if l.usage == "dim" && l.len >= 300.0 {
            dims.push(i);
        }
    }
    let mut found = 0;
    for i in 0..lines.len() {
        let (da, db, dlen) = (lines[i].a, lines[i].b, lines[i].len);
        if lines[i].usage != "" || lines[i].hint == "wall" || dlen < 300.0 {
            continue;
        }
        let r = sub(db, da);
        let mut ticks: Vec<usize> = Vec::new();
        for k in grid.along(da, db, 300.0) {
            if k == i {
                continue;
            }
            let s = &lines[k];
            if (s.usage != "" && s.usage != "dim") || s.len > js::min(500.0, dlen * 0.5) {
                continue;
            }
            let (sa, sb) = (s.a, s.b);
            let w = sub(sb, sa);
            let sv = cross(unit_pt(r), unit_pt(w)).abs();
            // architectural ticks are slashes at about 45°
            if !(0.42..=0.91).contains(&sv) {
                continue;
            }
            let Some(hit) = cross_at(da, r, sa, w) else { continue };
            if hit[1] < 0.3 || hit[1] > 0.7 || hit[0] < -0.05 || hit[0] > 1.05 {
                continue;
            }
            if !loose_at(grid, lines, sa, i, k) || !loose_at(grid, lines, sb, i, k) {
                continue;
            }
            ticks.push(k);
        }
        if ticks.len() < 2 {
            continue;
        }
        lines[i].usage = "dim".to_string();
        for k in ticks {
            lines[k].usage = "dim".to_string();
        }
        dims.push(i);
        found += 1;
    }
    for &i in &dims {
        let (da, db, dlen) = (lines[i].a, lines[i].b, lines[i].len);
        let r = sub(db, da);
        for k in grid.along(da, db, SNAP) {
            let (ea, eb, elen) = (lines[k].a, lines[k].b, lines[k].len);
            if lines[k].usage != "" || lines[k].hint == "wall" || elen > 4000.0 {
                continue;
            }
            let w = sub(eb, ea);
            if cross(unit_pt(r), unit_pt(w)).abs() < 0.85 {
                continue;
            }
            let Some([td, te]) = cross_at(da, r, ea, w) else { continue };
            if td < -SNAP / dlen || td > 1.0 + SNAP / dlen {
                continue;
            }
            // meeting the dimension line near one of its own ends, a little short or a little past
            let off = if te < 0.0 {
                -te * elen
            } else if te > 1.0 {
                (te - 1.0) * elen
            } else {
                0.0
            };
            let from_end = js::min(te.abs(), (1.0 - te).abs()) * elen;
            if off > SNAP || from_end > js::max(SNAP, 0.25 * elen) {
                continue;
            }
            lines[k].usage = "dim".to_string();
        }
    }
    let changed = (0..lines.len()).filter(|&k| lines[k].usage == "dim" && !initial[k]).collect();
    (found, changed)
}

/// The lines of findDimensions' input: {ax, ay, bx, by, len, hint, use}, every number finite (else the TypeScript runs).
fn dim_lines(v: &Value) -> Result<Vec<Ln>, String> {
    let items = v.as_arr().ok_or("a line list is expected")?;
    items
        .iter()
        .map(|o| {
            let n = |k: &str| -> Result<f64, String> {
                let x = o.get(k).as_f64().ok_or_else(|| to_typescript("a line has no number"))?;
                if !x.is_finite() {
                    return Err(to_typescript("a line is not finite"));
                }
                Ok(x)
            };
            let text = |k: &str| -> Result<String, String> {
                o.get(k).as_str().map(|s| s.to_string()).ok_or_else(|| to_typescript("a line has no class text"))
            };
            Ok(Ln { a: (n("ax")?, n("ay")?), b: (n("bx")?, n("by")?), len: n("len")?, hint: text("hint")?, usage: text("use")? })
        })
        .collect()
}

// ---- findDoors ----

/// An arc as findDoors reads it: its centre, radius, start and sweep (degrees), id and class name.
pub struct Arc {
    pub c: Pt,
    pub radius: f64,
    pub start: f64,
    pub sweep: f64,
    pub id: String,
    pub class: String,
}

/// A door as findDoors makes it (the TypeScript's Door, with its leaf as indices into the lines).
pub struct DoorOut {
    pub arc: usize,
    pub id: String,
    pub c: Pt,
    pub r: f64,
    pub ends: [Pt; 2],
    pub open: i64,
    pub leaf: Vec<usize>,
}

/// plan.ts's findDoors: door swings (quarter arcs about a hinge) and the leaves drawn from their hinges. Each leaf's use
/// is set as the TypeScript sets it, one door after another, so a later door does not take a line an earlier one took.
pub fn find_doors(arcs: &[Arc], lines: &mut [Ln], grid: &mut Grid) -> Vec<DoorOut> {
    let mut out = Vec::new();
    for (k, arc) in arcs.iter().enumerate() {
        let hint = hint_of(&arc.class, false);
        if !hint.is_empty() && hint != "door" && hint != "wall" && hint != "window" {
            continue;
        }
        let sweep = arc.sweep.abs();
        let r = arc.radius;
        if !(300.0..=2200.0).contains(&r) {
            continue;
        }
        let ok = if hint == "door" { !(sweep < 20.0 || sweep > 185.0) } else { !(sweep < 45.0 || sweep > 135.0) };
        if !ok {
            continue;
        }
        let start = (if arc.sweep < 0.0 { arc.start + arc.sweep } else { arc.start }) * DEG;
        let c = arc.c;
        let e0 = (c.0 + r * js::cos(start), c.1 + r * js::sin(start));
        let e1 = (c.0 + r * js::cos(start + sweep * DEG), c.1 + r * js::sin(start + sweep * DEG));
        let ends = [e0, e1];
        let mut leaves: [Vec<usize>; 2] = [Vec::new(), Vec::new()];
        let mut weight = [0.0f64; 2];
        for (j, &e) in ends.iter().enumerate() {
            let d = unit_pt(sub(e, c));
            for i in grid.along(c, e, 100.0) {
                let l = &lines[i];
                if !l.usage.is_empty() || l.len < 0.05 * r {
                    continue;
                }
                let within = |p: Pt| -> bool {
                    let along = dot(sub(p, c), d);
                    along >= -40.0 && along <= r + 40.0 && cross(d, sub(p, c)).abs() <= 80.0
                };
                if within(l.a) && within(l.b) {
                    leaves[j].push(i);
                    weight[j] += l.len;
                }
            }
        }
        // a leaf drawn at one end only says which way it opens; lines at both are a leaf and a threshold
        let open: i64 = if weight[0] > 0.0 && weight[1] == 0.0 {
            0
        } else if weight[1] > 0.0 && weight[0] == 0.0 {
            1
        } else {
            -1
        };
        // the two ends' lines, each once, in the order first seen (a JavaScript Set's), then those of the open end
        let mut seen: Vec<usize> = Vec::new();
        for &i in leaves[0].iter().chain(leaves[1].iter()) {
            if !seen.contains(&i) {
                seen.push(i);
            }
        }
        let leaf: Vec<usize> = seen.into_iter().filter(|i| open < 0 || leaves[open as usize].contains(i)).collect();
        for &i in &leaf {
            lines[i].usage = "leaf".to_string();
        }
        out.push(DoorOut { arc: k, id: arc.id.clone(), c, r, ends, open, leaf });
    }
    out
}

/// The arcs of findDoors' input: {c, radius, start, sweep, id, className}; every number finite, else the TypeScript.
fn arc_list(v: &Value) -> Result<Vec<Arc>, String> {
    let items = v.as_arr().ok_or("an arc list is expected")?;
    items
        .iter()
        .map(|o| {
            let n = |k: &str| -> Result<f64, String> {
                let x = o.get(k).as_f64().ok_or_else(|| to_typescript("an arc has no number"))?;
                if !x.is_finite() {
                    return Err(to_typescript("an arc is not finite"));
                }
                Ok(x)
            };
            let text = |k: &str| -> Result<String, String> {
                o.get(k).as_str().map(|s| s.to_string()).ok_or_else(|| to_typescript("an arc has no text"))
            };
            Ok(Arc { c: pt(o.get("c"))?, radius: n("radius")?, start: n("start")?, sweep: n("sweep")?, id: text("id")?, class: text("className")? })
        })
        .collect()
}

// ---- findLadders ----

/// A line as findLadders reads it: its frame, family, length, class hint and use.
pub struct Lad {
    pub x0: f64,
    pub x1: f64,
    pub y0: f64,
    pub y1: f64,
    pub len: f64,
    pub fam: f64,
    pub hint: String,
    pub usage: String,
}

/// findLadders' result: the treads, flights and hatch lines counted, and the lines whose use was set (with that use).
pub struct Ladders {
    pub treads: usize,
    pub flights: usize,
    pub hatch: usize,
    pub set: Vec<(usize, &'static str)>,
}

/// plan.ts's findLadders: runs of at least four equal parallel lines, evenly spaced and side by side, as stair treads
/// when spaced and sized like treads, hatching otherwise. Each line is taken by at most one run, as the TypeScript's
/// done flags say.
pub fn find_ladders(lines: &[Lad], nfams: usize) -> Ladders {
    let mut by_fam: Vec<Vec<usize>> = vec![Vec::new(); nfams];
    for (i, l) in lines.iter().enumerate() {
        if l.fam >= 0.0 && l.usage.is_empty() && l.hint != "wall" && l.hint != "door" && l.hint != "window" {
            by_fam[l.fam as usize].push(i);
        }
    }
    let mut out = Ladders { treads: 0, flights: 0, hatch: 0, set: Vec::new() };
    let mid = |l: &Lad| (l.y0 + l.y1) / 2.0;
    for list in by_fam.iter_mut() {
        list.sort_by(|&i, &j| by_diff(mid(&lines[i]) - mid(&lines[j])));
        let y: Vec<f64> = list.iter().map(|&i| mid(&lines[i])).collect();
        let mut done = vec![false; list.len()];
        for s in 0..list.len() {
            if done[s] {
                continue;
            }
            let first_len = lines[list[s]].len;
            let mut chain = vec![s];
            let mut spacing = 0.0f64;
            let mut cur = s;
            loop {
                let c = &lines[list[cur]];
                let mut next: Option<usize> = None;
                for k in cur + 1..list.len() {
                    let gap = y[k] - y[cur];
                    if gap > 450.0 {
                        break;
                    }
                    if done[k] || gap < 20.0 {
                        continue;
                    }
                    if spacing != 0.0 && gap > spacing + js::max(15.0, 0.12 * spacing) {
                        break;
                    }
                    if spacing != 0.0 && gap < spacing - js::max(15.0, 0.12 * spacing) {
                        continue;
                    }
                    let l = &lines[list[k]];
                    if (l.len - first_len).abs() > 0.15 * first_len {
                        continue;
                    }
                    // side by side: hatching at 45° across a wall overlaps its neighbour by little more than half
                    if js::min(l.x1, c.x1) - js::max(l.x0, c.x0) < 0.5 * js::min(l.len, c.len) {
                        continue;
                    }
                    next = Some(k);
                    break;
                }
                let Some(nx) = next else { break };
                if spacing == 0.0 {
                    spacing = y[nx] - y[cur];
                }
                chain.push(nx);
                cur = nx;
            }
            if chain.len() < 4 {
                continue;
            }
            let mut lens: Vec<f64> = chain.iter().map(|&k| lines[list[k]].len).collect();
            lens.sort_by(|a, b| by_diff(a - b));
            let median = lens[lens.len() >> 1];
            if y[chain[chain.len() - 1]] - y[chain[0]] < 0.6 * median {
                continue;
            }
            let stair = spacing >= 150.0 && spacing <= 400.0 && median >= 500.0 && median <= 2500.0;
            let use_ = if stair { "stair" } else { "hatch" };
            for &k in &chain {
                done[k] = true;
                out.set.push((list[k], use_));
            }
            if stair {
                out.treads += chain.len();
                out.flights += 1;
            } else {
                out.hatch += chain.len();
            }
        }
    }
    out
}

/// The lines of findLadders' input: {x0, x1, y0, y1, len, fam, hint, use}; every number finite, else the TypeScript.
fn ladder_lines(v: &Value) -> Result<Vec<Lad>, String> {
    let items = v.as_arr().ok_or("a line list is expected")?;
    items
        .iter()
        .map(|o| {
            let n = |k: &str| -> Result<f64, String> {
                let x = o.get(k).as_f64().ok_or_else(|| to_typescript("a line has no number"))?;
                if !x.is_finite() {
                    return Err(to_typescript("a line is not finite"));
                }
                Ok(x)
            };
            let text = |k: &str| -> Result<String, String> {
                o.get(k).as_str().map(|s| s.to_string()).ok_or_else(|| to_typescript("a line has no class text"))
            };
            Ok(Lad { x0: n("x0")?, x1: n("x1")?, y0: n("y0")?, y1: n("y1")?, len: n("len")?, fam: n("fam")?, hint: text("hint")?, usage: text("use")? })
        })
        .collect()
}

// ---- hintOf ----

/// Whether `s` holds one of the (lowercase ASCII) words, in any ASCII case.
fn has_word(s: &str, words: &[&str]) -> bool {
    let b = s.as_bytes();
    words.iter().any(|w| b.windows(w.len()).any(|x| x.eq_ignore_ascii_case(w.as_bytes())))
}

/// /dim(?!m)/i: "dim" not followed by an m in either case.
fn has_dim(s: &str) -> bool {
    let b = s.as_bytes();
    (0..b.len()).any(|p| b.len() >= p + 3 && b[p..p + 3].eq_ignore_ascii_case(b"dim") && !(b.len() > p + 3 && b[p + 3].eq_ignore_ascii_case(&b'm')))
}

/// plan.ts's hintOf: what a class name says a line is. Its regular expressions are not unicode ones, so a case-insensitive
/// match folds ASCII letters only (a non-ASCII letter never folds to an ASCII one there), which is what this does.
pub fn hint_of(cls: &str, fill: bool) -> &'static str {
    if cls.is_empty() {
        return "";
    }
    // a filled shape's outline is a wall's outline, whatever its hatch
    if has_word(cls, &["hatch", "poch"]) && !fill {
        return "hatch";
    }
    if has_dim(cls) {
        return "dim";
    }
    if has_word(cls, &["door"]) {
        return "door";
    }
    if has_word(cls, &["window", "glaz"]) {
        return "window";
    }
    if has_word(cls, &["wall"]) {
        return "wall";
    }
    if has_word(cls, &["stair", "tread"]) {
        return "stair";
    }
    if has_word(cls, &["grid"]) {
        return "grid";
    }
    if has_word(cls, &["furn", "fixture", "fitting", "equip", "applian", "sanitar", "plumb", "casework", "joinery"]) {
        return "furniture";
    }
    ""
}

/// plan.ts's helpers by operation (the module's own numbers, 1 to 10; 11 is findFamilies; 12 is mergeCollinear; 13 is
/// hintOf).
// ---- bands (sweepBands and fitRun: operations 17 and 18) ----

const CAVITY: f64 = 150.0;

/// A line as sweepBands reads it: its extent along its family and across at each end.
pub struct Sw {
    pub x0: f64,
    pub x1: f64,
    pub y0: f64,
    pub y1: f64,
}

/// A piece of band (plan.ts's Piece). Its lines are kept in the order they joined, each once.
pub struct SwPiece {
    pub f: usize,
    pub x0: f64,
    pub x1: f64,
    pub lo0: f64,
    pub hi0: f64,
    pub lo1: f64,
    pub hi1: f64,
    pub lines: Vec<usize>,
}

/// A run of pieces along one line (plan.ts's Run, without the pieces).
pub struct SwRun {
    pub x0: f64,
    pub x1: f64,
    pub al: f64,
    pub be: f64,
    pub t: f64,
}

fn sw_mid_y(l: &Sw) -> f64 {
    (l.y0 + l.y1) / 2.0
}

/// plan.ts's yAt: the line's across at x (its middle when it is too short to slope).
fn sw_y_at(l: &Sw, x: f64) -> f64 {
    if l.x1 - l.x0 > 1e-9 {
        l.y0 + ((l.y1 - l.y0) * (x - l.x0)) / (l.x1 - l.x0)
    } else {
        (l.y0 + l.y1) / 2.0
    }
}

fn sw_list(v: &Value) -> Result<Vec<Sw>, String> {
    let items = v.as_arr().ok_or("a line list is expected")?;
    items
        .iter()
        .map(|o| {
            let n = |k: &str| -> Result<f64, String> {
                let x = o.get(k).as_f64().ok_or_else(|| to_typescript("a line has no number"))?;
                if !x.is_finite() {
                    return Err(to_typescript("a line is not finite"));
                }
                Ok(x)
            };
            Ok(Sw { x0: n("x0")?, x1: n("x1")?, y0: n("y0")?, y1: n("y1")? })
        })
        .collect()
}

/// A band list as fitRun reads it: the extents and the across at each end (lines are not needed).
fn band_list(v: &Value) -> Result<Vec<SwPiece>, String> {
    let items = v.as_arr().ok_or("a piece list is expected")?;
    items
        .iter()
        .map(|o| {
            let n = |k: &str| -> Result<f64, String> {
                let x = o.get(k).as_f64().ok_or_else(|| to_typescript("a piece has no number"))?;
                if !x.is_finite() {
                    return Err(to_typescript("a piece is not finite"));
                }
                Ok(x)
            };
            Ok(SwPiece { f: index(o.get("f"))?, x0: n("x0")?, x1: n("x1")?, lo0: n("lo0")?, hi0: n("hi0")?, lo1: n("lo1")?, hi1: n("hi1")?, lines: Vec::new() })
        })
        .collect()
}

/// A non-negative whole number (an index).
fn index(v: &Value) -> Result<usize, String> {
    match v.as_f64() {
        Some(x) if x.is_finite() && x >= 0.0 && x.fract() == 0.0 => Ok(x as usize),
        _ => Err(to_typescript("an index is expected")),
    }
}

/// A list of indices (given as numbers, or as an empty list).
fn index_list(v: &Value) -> Result<Vec<usize>, String> {
    let nums: Vec<f64> = match v {
        Value::Arr(items) => items.iter().map(|x| x.as_f64().ok_or_else(|| to_typescript("an index is expected"))).collect::<Result<_, _>>()?,
        other => other.nums().ok_or_else(|| to_typescript("a list of indices is expected"))?,
    };
    nums.iter()
        .map(|&x| if x.is_finite() && x >= 0.0 && x.fract() == 0.0 { Ok(x as usize) } else { Err(to_typescript("an index is expected")) })
        .collect()
}

/// The bounds of each fill's polygon (plan.ts's fillBoxes): x0, y0, x1, y1.
fn fill_boxes(polys: &[Vec<Pt>]) -> Vec<[f64; 4]> {
    polys
        .iter()
        .map(|p| {
            let (mut x0, mut y0, mut x1, mut y1) = (f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
            for q in p {
                x0 = x0.min(q.0);
                y0 = y0.min(q.1);
                x1 = x1.max(q.0);
                y1 = y1.max(q.1);
            }
            [x0, y0, x1, y1]
        })
        .collect()
}

/// readPlan's solid(f, x, y): the point at x along family f and y across lies in a solid fill.
fn solid_at(fams: &[Family], polys: &[Vec<Pt>], boxes: &[[f64; 4]], f: usize, x: f64, y: f64) -> bool {
    if polys.is_empty() {
        return false;
    }
    let (u, n) = (fams[f].u, fams[f].n);
    let p = (u.0 * x + n.0 * y, u.1 * x + n.1 * y);
    (0..polys.len()).any(|k| {
        let b = boxes[k];
        p.0 >= b[0] && p.0 <= b[2] && p.1 >= b[1] && p.1 <= b[3] && inside(p, &polys[k])
    })
}

/// sweepBands: sweeps family f's lines (idx) along its direction and groups them into bands (plan.ts's sweepBands,
/// the same steps, the same order of pieces and of lines in each).
pub fn sweep_bands(lines: &[Sw], f: usize, idx: &[usize], min_t: f64, max_t: f64, fams: &[Family], polys: &[Vec<Pt>]) -> Vec<SwPiece> {
    let boxes = fill_boxes(polys);
    let solid = |x: f64, y: f64| solid_at(fams, polys, &boxes, f, x, y);
    // (x, line, is an add)
    let mut events: Vec<(f64, usize, bool)> = Vec::new();
    for &k in idx {
        events.push((lines[k].x0, k, true));
        events.push((lines[k].x1, k, false));
    }
    events.sort_by(|p, q| by_diff(p.0 - q.0));
    let mut act: Vec<usize> = Vec::new();
    let mut out: Vec<SwPiece> = Vec::new();
    let mut sets: Vec<HashSet<usize>> = Vec::new();
    let mut open: Vec<usize> = Vec::new();
    let mut tracks: Vec<(f64, Vec<usize>)> = Vec::new();
    let mut stack: Vec<(usize, usize)> = Vec::new();
    let mut e = 0;
    while e < events.len() {
        let x = events[e].0;
        while e < events.len() && events[e].0 == x {
            let (_, k, adding) = events[e];
            let y = sw_mid_y(&lines[k]);
            if adding {
                let (mut lo, mut hi) = (0usize, act.len());
                while lo < hi {
                    let m = (lo + hi) >> 1;
                    if sw_mid_y(&lines[act[m]]) < y {
                        lo = m + 1;
                    } else {
                        hi = m;
                    }
                }
                act.insert(lo, k);
            } else if let Some(at) = act.iter().position(|&a| a == k) {
                act.remove(at);
            }
            e += 1;
        }
        if e >= events.len() {
            break;
        }
        let xn = events[e].0;
        if act.len() < 2 {
            open.clear();
            continue;
        }
        if xn - x < 0.5 {
            continue;
        }
        let xm = (x + xn) / 2.0;
        let mut ys: Vec<(usize, f64)> = act.iter().map(|&k| (k, sw_y_at(&lines[k], xm))).collect();
        // nearly in order already: an insertion sort, as plan.ts
        for i in 1..ys.len() {
            let v = ys[i];
            let mut j = i;
            while j > 0 && ys[j - 1].1 > v.1 {
                ys[j] = ys[j - 1];
                j -= 1;
            }
            ys[j] = v;
        }
        tracks.clear();
        for &(k, y) in &ys {
            let joined = match tracks.last_mut() {
                Some(last) if y - last.0 <= SAME => {
                    last.1.push(k);
                    true
                }
                _ => false,
            };
            if !joined {
                tracks.push((y, vec![k]));
            }
        }
        let nt = tracks.len();
        let mut bands: Vec<(f64, f64, Vec<usize>)> = Vec::new();
        stack.clear();
        let mut s = 0usize;
        for m in 1..=nt {
            if m < nt && tracks[m].0 - tracks[m - 1].0 <= max_t {
                continue;
            }
            stack.push((s, m - 1));
            s = m;
            while let Some((i, j)) = stack.pop() {
                if j <= i {
                    continue;
                }
                let total = tracks[j].0 - tracks[i].0;
                if total < min_t {
                    continue;
                }
                let mut g = -1.0f64;
                for q in i..j {
                    g = g.max(tracks[q + 1].0 - tracks[q].0);
                }
                // the widest gap, the one nearest the middle among equals, so even runs split evenly
                let mut k = i;
                let mut best = f64::INFINITY;
                let mid = (i as f64 + j as f64 - 1.0) / 2.0;
                for q in i..j {
                    let d = tracks[q + 1].0 - tracks[q].0;
                    if d >= g - 1.0 && (q as f64 - mid).abs() < best {
                        best = (q as f64 - mid).abs();
                        k = q;
                    }
                }
                let viable = |a: usize, b: usize| b > a && tracks[b].0 - tracks[a].0 >= min_t;
                let room = j - i >= 2 && g > CAVITY && g >= 2.0 * (total - g) && (viable(i, k) || viable(k + 1, j)) && !solid(xm, (tracks[k].0 + tracks[k + 1].0) / 2.0);
                if total > max_t || room {
                    stack.push((i, k));
                    stack.push((k + 1, j));
                    continue;
                }
                let mut ks = Vec::new();
                for q in i..=j {
                    ks.extend(tracks[q].1.iter().copied());
                }
                bands.push((tracks[i].0, tracks[j].0, ks));
            }
        }
        let mut next: Vec<usize> = Vec::new();
        for (lo, hi, ks) in bands {
            let found = open.iter().copied().find(|&pi| (out[pi].lo1 - lo).abs() <= SAME && (out[pi].hi1 - hi).abs() <= SAME);
            match found {
                Some(pi) => {
                    out[pi].x1 = xn;
                    out[pi].lo1 = lo;
                    out[pi].hi1 = hi;
                    for k in ks {
                        if sets[pi].insert(k) {
                            out[pi].lines.push(k);
                        }
                    }
                    next.push(pi);
                }
                None => {
                    let mut set = HashSet::new();
                    let mut order = Vec::new();
                    for k in ks {
                        if set.insert(k) {
                            order.push(k);
                        }
                    }
                    out.push(SwPiece { f, x0: x, x1: xn, lo0: lo, hi0: hi, lo1: lo, hi1: hi, lines: order });
                    sets.push(set);
                    next.push(out.len() - 1);
                }
            }
        }
        open = next;
    }
    out.retain(|p| p.x1 - p.x0 >= 15.0);
    out
}

/// fitRun: the centre line of a run of pieces (across = al + be·along) and their mean thickness.
pub fn fit_run(pieces: &[&SwPiece], parallel: f64) -> SwRun {
    let (mut sw, mut sx, mut sc, mut st) = (0.0f64, 0.0f64, 0.0f64, 0.0f64);
    for p in pieces {
        let w = (p.x1 - p.x0).max(1.0);
        sw += 2.0 * w;
        sx += w * (p.x0 + p.x1);
        sc += w * ((p.lo0 + p.hi0) / 2.0 + (p.lo1 + p.hi1) / 2.0);
        st += w * (p.hi0 - p.lo0 + (p.hi1 - p.lo1));
    }
    let mx = sx / sw;
    let mc = sc / sw;
    let (mut sxx, mut sxc) = (0.0f64, 0.0f64);
    for p in pieces {
        let w = (p.x1 - p.x0).max(1.0);
        for (x, c) in [(p.x0, (p.lo0 + p.hi0) / 2.0), (p.x1, (p.lo1 + p.hi1) / 2.0)] {
            sxx += w * ((x - mx) * (x - mx));
            sxc += w * (x - mx) * (c - mc);
        }
    }
    let be = if sxx > 1e-6 { (sxc / sxx).min(parallel).max(-parallel) } else { 0.0 };
    let mut x0 = f64::INFINITY;
    let mut x1 = f64::NEG_INFINITY;
    for p in pieces {
        x0 = x0.min(p.x0);
        x1 = x1.max(p.x1);
    }
    SwRun { x0, x1, al: mc - be * mx, be, t: st / sw }
}

/// A run as runs_of hands it back: its family, the pieces it is made of (indices into the input, in order), and its fit.
pub struct RunOut {
    pub f: usize,
    pub members: Vec<usize>,
    pub run: SwRun,
}

fn find_root(parent: &mut [usize], mut i: usize) -> usize {
    while parent[i] != i {
        parent[i] = parent[parent[i]];
        i = parent[i];
    }
    i
}

/// The fit of the pieces `members` (of `pieces`), as plan.ts's fitRun.
fn run_of(pieces: &[SwPiece], members: &[usize], parallel: f64) -> RunOut {
    let refs: Vec<&SwPiece> = members.iter().map(|&i| &pieces[i]).collect();
    RunOut { f: pieces[members[0]].f, members: members.to_vec(), run: fit_run(&refs, parallel) }
}

/// runsOf: the pieces of each family joined across junctions (centres within 12 and thickness within 15), each
/// group of joined pieces ordered along its family and cut into runs where the gap is more than a wall's
/// thickness plus SNAP, each run fitted. One list of runs per group, in the order the groups first appear.
pub fn runs_of(pieces: &[SwPiece], max_t: f64, parallel: f64) -> Vec<Vec<RunOut>> {
    let n = pieces.len();
    let pc: Vec<f64> = pieces.iter().map(|p| (p.lo0 + p.hi0 + p.lo1 + p.hi1) / 4.0).collect();
    let pt: Vec<f64> = pieces.iter().map(|p| (p.hi0 - p.lo0 + p.hi1 - p.lo1) / 2.0).collect();
    let mut parent: Vec<usize> = (0..n).collect();
    // each family's pieces, in the order the families first appear
    let mut fam_pos: HashMap<usize, usize> = HashMap::new();
    let mut fam_lists: Vec<Vec<usize>> = Vec::new();
    for (i, p) in pieces.iter().enumerate() {
        let at = *fam_pos.entry(p.f).or_insert_with(|| {
            fam_lists.push(Vec::new());
            fam_lists.len() - 1
        });
        fam_lists[at].push(i);
    }
    for list in fam_lists.iter_mut() {
        list.sort_by(|&i, &j| by_diff(pc[i] - pc[j]));
        for k in 0..list.len() {
            let mut m = k + 1;
            while m < list.len() && pc[list[m]] - pc[list[k]] <= 12.0 {
                if (pt[list[m]] - pt[list[k]]).abs() <= 15.0 {
                    let a = find_root(&mut parent, list[k]);
                    let b = find_root(&mut parent, list[m]);
                    if a != b {
                        parent[a] = b;
                    }
                }
                m += 1;
            }
        }
    }
    // groups by their root, in the order each first appears
    let mut root_at: HashMap<usize, usize> = HashMap::new();
    let mut groups: Vec<Vec<usize>> = Vec::new();
    for i in 0..n {
        let r = find_root(&mut parent, i);
        let at = *root_at.entry(r).or_insert_with(|| {
            groups.push(Vec::new());
            groups.len() - 1
        });
        groups[at].push(i);
    }
    let mut out = Vec::new();
    for mut g in groups {
        g.sort_by(|&i, &j| by_diff(pieces[i].x0 - pieces[j].x0));
        let mut runs = Vec::new();
        let mut cur = vec![g[0]];
        let mut end = pieces[g[0]].x1;
        for &i in &g[1..] {
            let p = &pieces[i];
            if p.x0 - end <= max_t + SNAP {
                cur.push(i);
                end = js::max(end, p.x1);
            } else {
                runs.push(run_of(pieces, &cur, parallel));
                cur = vec![i];
                end = p.x1;
            }
        }
        runs.push(run_of(pieces, &cur, parallel));
        out.push(runs);
    }
    out
}

fn run_out_value(r: &RunOut) -> Value {
    Obj::new()
        .set("f", r.f as f64)
        .set("members", Value::Nums(r.members.iter().map(|&i| i as f64).collect()))
        .set("x0", r.run.x0)
        .set("x1", r.run.x1)
        .set("al", r.run.al)
        .set("be", r.run.be)
        .set("t", r.run.t)
        .into()
}

fn sw_piece_value(p: &SwPiece) -> Value {
    Obj::new()
        .set("f", p.f as f64)
        .set("x0", p.x0)
        .set("x1", p.x1)
        .set("lo0", p.lo0)
        .set("hi0", p.hi0)
        .set("lo1", p.lo1)
        .set("hi1", p.hi1)
        .set("lines", Value::Nums(p.lines.iter().map(|&k| k as f64).collect()))
        .into()
}

// ---- extentOf (operation 19) ----

/// A point as plan.ts's fine() reads it: an object with finite x and y.
fn fine_pt(v: &Value) -> Option<Pt> {
    let x = v.get("x").as_f64()?;
    let y = v.get("y").as_f64()?;
    if x.is_finite() && y.is_finite() {
        Some((x, y))
    } else {
        None
    }
}

/// A list's items (a missing or non-list value has none).
fn items(v: &Value) -> &[Value] {
    v.as_arr().unwrap_or(&[])
}

/// extentOf: the box round the input's points, each arc's centre taken out to its radius (plan.ts's extentOf, the
/// same min and max, rounded to a tenth). An input with no points gives the zero box.
pub fn extent_of(input: &Value) -> [f64; 4] {
    let (mut x0, mut y0, mut x1, mut y1) = (f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
    let mut take = |p: Option<Pt>, r: Option<f64>| {
        if let (Some(p), Some(r)) = (p, r) {
            if r.is_finite() {
                x0 = js::min(x0, p.0 - r);
                y0 = js::min(y0, p.1 - r);
                x1 = js::max(x1, p.0 + r);
                y1 = js::max(y1, p.1 + r);
            }
        }
    };
    for s in items(input.get("segments")) {
        take(fine_pt(s.get("a")), Some(0.0));
        take(fine_pt(s.get("b")), Some(0.0));
    }
    for a in items(input.get("arcs")) {
        // Math.abs(radius ?? 0): a missing or null radius is 0, a non-number is not finite
        let r = match a.get("radius") {
            Value::Null | Value::Undefined => Some(0.0),
            other => other.as_f64().map(f64::abs),
        };
        take(fine_pt(a.get("center")), r);
    }
    for f in items(input.get("fills")) {
        for p in items(f.get("points")) {
            take(fine_pt(p), Some(0.0));
        }
    }
    for t in items(input.get("texts")) {
        take(fine_pt(t.get("at")), Some(0.0));
    }
    if x0 <= x1 {
        [round1(x0), round1(y0), round1(x1), round1(y1)]
    } else {
        [0.0, 0.0, 0.0, 0.0]
    }
}

/// plan.ts's round: Math.round(n * 10) / 10.
fn round1(n: f64) -> f64 {
    js::round(n * 10.0) / 10.0
}

pub fn call(op: u32, input: &Value) -> Result<Value, String> {
    if op == 23 {
        return crate::wallpaths::wall_paths(input.at(0));
    }
    if op == 22 {
        return crate::readplan::read_plan(input.at(0), input.at(1));
    }
    if op == 21 {
        return crate::read::stages(input.at(0));
    }
    if op == 11 {
        let mut lines = line_list(input.at(0))?;
        let (fams, swaps) = find_families(&mut lines);
        return Ok(families_value(&lines, &fams, &swaps));
    }
    if op == 16 {
        let arcs = arc_list(input.at(0))?;
        let mut lines = dim_lines(input.at(1))?;
        let geo = input.at(2);
        let finite = |k: &str| -> Result<f64, String> {
            geo.get(k).as_f64().filter(|x| x.is_finite()).ok_or_else(|| to_typescript("the grid has no number"))
        };
        let (x0, y0, size) = (finite("x0")?, finite("y0")?, finite("size")?);
        if size <= 0.0 {
            return Err(to_typescript("the grid's cell is not positive"));
        }
        // the grid of the lines' own segments (plan.ts's gridOf, at pad 0)
        let mut grid = Grid::new(x0, y0, size, lines.len());
        for (k, l) in lines.iter().enumerate() {
            grid.segment(k, l.a, l.b, 0.0);
        }
        let doors = find_doors(&arcs, &mut lines, &mut grid);
        let rows = doors
            .iter()
            .map(|d| {
                Obj::new()
                    .set("arc", d.arc as f64)
                    .set("id", Value::Str(d.id.clone()))
                    .set("c", pt_value(d.c))
                    .set("r", d.r)
                    .set("ends", Value::Arr(vec![pt_value(d.ends[0]), pt_value(d.ends[1])]))
                    .set("open", d.open as f64)
                    .set("leaf", Value::Nums(d.leaf.iter().map(|&i| i as f64).collect()))
                    .into()
            })
            .collect();
        return Ok(Value::Arr(rows));
    }
    if op == 15 {
        let lines = ladder_lines(input.at(0))?;
        let nfams = input.at(1).as_f64().filter(|x| x.is_finite() && *x >= 0.0).ok_or_else(|| to_typescript("a family count is expected"))? as usize;
        if lines.iter().any(|l| l.fam >= 0.0 && (l.fam as usize) >= nfams) {
            return Err(to_typescript("a family is out of range"));
        }
        let r = find_ladders(&lines, nfams);
        let set = r.set.iter().map(|(k, u)| Obj::new().set("k", *k as f64).set("use", *u).into()).collect();
        return Ok(Obj::new()
            .set("treads", r.treads as f64)
            .set("flights", r.flights as f64)
            .set("hatch", r.hatch as f64)
            .set("set", Value::Arr(set))
            .into());
    }
    if op == 14 {
        let mut lines = dim_lines(input.at(0))?;
        let geo = input.at(1);
        let finite = |k: &str| -> Result<f64, String> {
            geo.get(k).as_f64().filter(|x| x.is_finite()).ok_or_else(|| to_typescript("the grid has no number"))
        };
        let (x0, y0, size) = (finite("x0")?, finite("y0")?, finite("size")?);
        if size <= 0.0 {
            return Err(to_typescript("the grid's cell is not positive"));
        }
        // the grid of the lines' own segments (plan.ts's gridOf, at pad 0)
        let mut grid = Grid::new(x0, y0, size, lines.len());
        for (k, l) in lines.iter().enumerate() {
            grid.segment(k, l.a, l.b, 0.0);
        }
        let (found, changed) = find_dimensions(&mut lines, &mut grid);
        return Ok(Obj::new().set("found", found as f64).set("set", Value::Nums(changed.iter().map(|&k| k as f64).collect())).into());
    }
    if op == 13 {
        let cls = input.at(0).as_str().ok_or_else(|| to_typescript("a class name is a string"))?;
        let fill = input.at(1).as_bool().ok_or("a fill flag is expected")?;
        return Ok(Value::Str(hint_of(cls, fill).to_string()));
    }
    if op == 19 {
        let r = extent_of(input.at(0));
        return Ok(Obj::new().set("x0", r[0]).set("y0", r[1]).set("x1", r[2]).set("y1", r[3]).into());
    }
    if op == 20 {
        let pieces = band_list(input.at(0))?;
        let max_t = num(input.at(1))?;
        let parallel = num(input.at(2))?;
        let groups = runs_of(&pieces, max_t, parallel);
        return Ok(Value::Arr(groups.iter().map(|g| Value::Arr(g.iter().map(run_out_value).collect())).collect()));
    }
    if op == 17 {
        let lines = sw_list(input.at(0))?;
        let f = index(input.at(1))?;
        let idx = index_list(input.at(2))?;
        let min_t = num(input.at(3))?;
        let max_t = num(input.at(4))?;
        let fams = family_list(input.at(5))?;
        let polys: Vec<Vec<Pt>> = input.at(6).as_arr().ok_or("a fill list is expected")?.iter().map(points).collect::<Result<_, _>>()?;
        if f >= fams.len() || idx.iter().any(|&k| k >= lines.len()) {
            return Err(to_typescript("a line or family is out of range"));
        }
        let pieces = sweep_bands(&lines, f, &idx, min_t, max_t, &fams, &polys);
        return Ok(Value::Arr(pieces.iter().map(sw_piece_value).collect()));
    }
    if op == 18 {
        let pieces = band_list(input.at(0))?;
        let parallel = num(input.at(2))?;
        if pieces.is_empty() {
            return Err(to_typescript("a run has no pieces"));
        }
        let refs: Vec<&SwPiece> = pieces.iter().collect();
        let r = fit_run(&refs, parallel);
        return Ok(Obj::new().set("x0", r.x0).set("x1", r.x1).set("al", r.al).set("be", r.be).set("t", r.t).into());
    }
    if op == 12 {
        let raw = piece_list(input.at(0))?;
        let fams = family_list(input.at(1))?;
        if raw.iter().any(|l| l.fam >= 0.0 && !l.used && (l.fam as usize) >= fams.len()) {
            return Err(to_typescript("a family is out of range"));
        }
        return Ok(items_value(&merge_collinear(&raw, &fams)));
    }
    let arg = |i: usize| input.at(i);
    match op {
        1 => Ok(spans_value(&union(&spans(arg(0))?))),
        2 => Ok(spans_value(&intersect(&spans(arg(0))?, &spans(arg(1))?))),
        3 => Ok(spans_value(&subtract(&spans(arg(0))?, &spans(arg(1))?))),
        4 => Ok(Value::Num(measure(&spans(arg(0))?))),
        5 => Ok(Value::Bool(covers(&spans(arg(0))?, num(arg(1))?))),
        6 => Ok(match cross_at(pt(arg(0))?, pt(arg(1))?, pt(arg(2))?, pt(arg(3))?) {
            Some(st) => Value::Nums(st.to_vec()),
            None => Value::Null,
        }),
        7 => Ok(Value::Bool(crosses(pt(arg(0))?, pt(arg(1))?, pt(arg(2))?, pt(arg(3))?))),
        8 => Ok(pt_value(nearest_on(pt(arg(0))?, pt(arg(1))?, pt(arg(2))?))),
        9 => Ok(Value::Num(signed_area(&points(arg(0))?))),
        10 => Ok(Value::Bool(inside(pt(arg(0))?, &points(arg(1))?))),
        _ => Err(format!("no operation {op}")),
    }
}
