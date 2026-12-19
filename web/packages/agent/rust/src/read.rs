//! plan.ts's read(), from the walls on (operation 21): the runs and their gaps, the walls, the junctions, the openings and
//! the rooms, as one unit with the state they share. The TypeScript does the head (the lines, families, doors and bands)
//! and hands it over; this returns the walls, openings and rooms, the lines' uses and doors' used flags, and the counts
//! the notes are made from. The notes stay in the TypeScript for now.

use crate::grid::Grid;
use crate::plan::{covers, cross_at, crosses, fit_run, inside, intersect, measure, nearest_on, runs_of, signed_area, subtract, union, SwPiece};
use rodeo_format::{js, Obj, Value};
use std::collections::{HashMap, HashSet};

type Pt = (f64, f64);
type Span = [f64; 2];

const SNAP: f64 = 25.0;
const SAME: f64 = 8.0;
const MIN_OPENING: f64 = 250.0;
const PLAIN_OPENING: f64 = 2500.0;
const MAX_OPENING: f64 = 6000.0;
const MIN_ROOM: f64 = 300_000.0;
const BUCKET: f64 = 1000.0;
const DEG: f64 = std::f64::consts::PI / 180.0;

fn add(a: Pt, b: Pt) -> Pt {
    (a.0 + b.0, a.1 + b.1)
}
fn mul(a: Pt, k: f64) -> Pt {
    (a.0 * k, a.1 * k)
}
fn sub(a: Pt, b: Pt) -> Pt {
    (a.0 - b.0, a.1 - b.1)
}
fn dot(a: Pt, b: Pt) -> f64 {
    a.0 * b.0 + a.1 * b.1
}
fn cross(a: Pt, b: Pt) -> f64 {
    a.0 * b.1 - a.1 * b.0
}
fn dist(a: Pt, b: Pt) -> f64 {
    js::hypot2(a.0 - b.0, a.1 - b.1)
}
/** `x || 1` for a length */
fn nz(x: f64) -> f64 {
    if x == 0.0 || x.is_nan() {
        1.0
    } else {
        x
    }
}
/** plan.ts's unit */
fn unit(a: Pt) -> Pt {
    let l = nz(js::hypot2(a.0, a.1));
    (a.0 / l, a.1 / l)
}
fn perp(a: Pt) -> Pt {
    (-a.1, a.0)
}
fn lerp(a: Pt, b: Pt, t: f64) -> Pt {
    (a.0 + (b.0 - a.0) * t, a.1 + (b.1 - a.1) * t)
}
/** plan.ts's round: to a tenth */
fn round(n: f64) -> f64 {
    js::round(n * 10.0) / 10.0
}
fn rpt(p: Pt) -> Pt {
    (round(p.0), round(p.1))
}
fn pt_value(p: Pt) -> Value {
    Obj::new().set("x", p.0).set("y", p.1).into()
}
fn num(v: &Value) -> f64 {
    v.as_f64().unwrap_or(0.0)
}
fn pt_of(v: &Value) -> Pt {
    (num(v.get("x")), num(v.get("y")))
}
fn str_of(v: &Value) -> String {
    v.as_str().unwrap_or("").to_string()
}
/// a list of numbers, as a typed number list or as an array
fn list_nums(v: &Value) -> Vec<f64> {
    v.nums().unwrap_or_else(|| items(v).iter().map(num).collect())
}
fn items(v: &Value) -> &[Value] {
    v.as_arr().unwrap_or(&[])
}
fn push_id(out: &mut Vec<String>, id: &str) {
    if !out.iter().any(|x| x == id) {
        out.push(id.to_string());
    }
}

/** a line as the stages read it */
#[derive(Clone)]
struct Ln {
    a: Pt,
    b: Pt,
    len: f64,
    src: Vec<usize>,
    hint: String,
    x0: f64,
    x1: f64,
    y0: f64,
    y1: f64,
}

struct Fam {
    u: Pt,
    n: Pt,
}

/** a door swing: its hinge centre, radius and ends, the end it is open at, and its leaves (source ids, line index or -1) */
struct Door {
    id: String,
    c: Pt,
    r: f64,
    ends: [Pt; 2],
    open: i64,
    leaf: Vec<(Vec<usize>, i64)>,
    used: bool,
}

/** a run along a family's line: its fit, and the pieces it is made of */
#[derive(Clone)]
struct Rn {
    f: usize,
    x0: f64,
    x1: f64,
    al: f64,
    be: f64,
    t: f64,
    members: Vec<usize>,
}

#[derive(Clone)]
struct Wall {
    f: usize,
    a: Pt,
    b: Pt,
    a0: Pt,
    b0: Pt,
    t: f64,
    hinted: bool,
    gone: &'static str,
}

#[derive(Clone, Copy)]
struct Meet {
    i: usize,
    j: usize,
    at: Pt,
    si: f64,
    sj: f64,
    sin: f64,
}

struct Opening {
    wall: i64,
    at: Pt,
    width: f64,
    typ: &'static str,
    ids: Vec<String>,
    hinge: Option<Pt>,
    swing: Option<&'static str>,
}

fn run_at(fams: &[Fam], r: &Rn, x: f64) -> Pt {
    add(mul(fams[r.f].u, x), mul(fams[r.f].n, r.al + r.be * x))
}

fn y_at(l: &Ln, x: f64) -> f64 {
    if l.x1 - l.x0 > 1e-9 {
        l.y0 + ((l.y1 - l.y0) * (x - l.x0)) / (l.x1 - l.x0)
    } else {
        (l.y0 + l.y1) / 2.0
    }
}

/** the state the stages share */
struct State {
    bx: (f64, f64, f64, f64),
    cell: f64,
    max_t: f64,
    parallel: f64,
    sin_min: f64,
    seg_ids: Vec<String>,
    lines: Vec<Ln>,
    uses: Vec<String>,
    fams: Vec<Fam>,
    pieces: Vec<crate::plan::SwPiece>,
    doors: Vec<Door>,
    grid: Grid,
    door_grid: Grid,
    all_runs: Vec<Rn>,
    run_grid: Grid,
    fam_buckets: HashMap<(usize, i64), Vec<usize>>,
}

impl State {
    fn swings_at(&mut self, p: Pt, q: Pt, t: f64) -> Vec<usize> {
        let g = dist(p, q);
        let u = unit(sub(q, p));
        let mut out = Vec::new();
        for k in self.door_grid.along(p, q, 150.0 + t) {
            let c = self.doors[k].c;
            let along = dot(sub(c, p), u);
            if cross(u, sub(c, p)).abs() > t / 2.0 + 150.0 {
                continue;
            }
            if along.abs() > 150.0 && (along - g).abs() > 150.0 {
                continue;
            }
            let ratio = self.doors[k].r / g;
            if (ratio >= 0.7 && ratio <= 1.35) || (ratio >= 0.35 && ratio <= 0.65) {
                out.push(k);
            }
        }
        out
    }

    fn lines_along(&mut self, p: Pt, q: Pt, t: f64) -> f64 {
        let g = dist(p, q);
        if g <= 0.0 {
            return 0.0;
        }
        let u = unit(sub(q, p));
        let mut spans: Vec<Span> = Vec::new();
        for k in self.grid.along(p, q, t / 2.0 + SNAP) {
            let l = &self.lines[k];
            let use_ = self.uses[k].as_str();
            if !use_.is_empty() && use_ != "wall" {
                continue;
            }
            if cross(unit(sub(l.b, l.a)), u).abs() > self.parallel {
                continue;
            }
            if cross(u, sub(l.a, p)).abs() > t / 2.0 + 10.0 || cross(u, sub(l.b, p)).abs() > t / 2.0 + 10.0 {
                continue;
            }
            let sa = dot(sub(l.a, p), u);
            let sb = dot(sub(l.b, p), u);
            if sa.min(sb) < -SNAP || sa.max(sb) > g + SNAP {
                continue;
            }
            spans.push([0f64.max(sa.min(sb)), g.min(sa.max(sb))]);
        }
        measure(&union(&spans)) / g
    }

    fn runs_on(&self, r: &Rn, xa: f64, xb: f64) -> Vec<Span> {
        let mut spans: Vec<Span> = Vec::new();
        let mut seen: HashSet<usize> = HashSet::new();
        let (b0, b1) = ((xa / BUCKET).floor() as i64, (xb / BUCKET).floor() as i64);
        for b in b0..=b1 {
            let Some(list) = self.fam_buckets.get(&(r.f, b)) else { continue };
            for &k in list {
                if !seen.insert(k) {
                    continue;
                }
                let p = &self.pieces[k];
                let lo = xa.max(p.x0);
                let hi = xb.min(p.x1);
                if hi <= lo {
                    continue;
                }
                let xm = (lo + hi) / 2.0;
                let c = r.al + r.be * xm;
                let ys: Vec<f64> = p.lines.iter().map(|&i| y_at(&self.lines[i], xm)).collect();
                if ys.iter().any(|y| (y - (c - r.t / 2.0)).abs() <= SAME + 2.0) && ys.iter().any(|y| (y - (c + r.t / 2.0)).abs() <= SAME + 2.0) {
                    spans.push([lo, hi]);
                }
            }
        }
        union(&spans)
    }

    fn passed_through_runs(&mut self, p: Pt, q: Pt, f: usize) -> bool {
        let u = unit(sub(q, p));
        let pa = add(p, mul(u, SNAP));
        let qb = sub(q, mul(u, SNAP));
        if dist(p, q) <= 2.0 * SNAP {
            return false;
        }
        for k in self.run_grid.along(pa, qb, SNAP) {
            let r = &self.all_runs[k];
            let (s0, s1) = (run_at(&self.fams, r, r.x0), run_at(&self.fams, r, r.x1));
            if r.f != f && crosses(pa, qb, s0, s1) {
                return true;
            }
        }
        false
    }

    /** plan.ts's runGap: whether the gap between run cur and run r is an opening, or room that is not the wall's */
    fn run_gap(&mut self, cur: &Rn, r: &Rn) -> bool {
        let t = (cur.t + r.t) / 2.0;
        let blocked = self.runs_on(cur, cur.x1, r.x0);
        let open = subtract(&[[cur.x1, r.x0]], &blocked);
        for [xa, xb] in open {
            let gap = xb - xa;
            if gap <= self.max_t + SNAP {
                continue;
            }
            if gap > MAX_OPENING {
                return false;
            }
            let p = run_at(&self.fams, cur, xa);
            let q = run_at(&self.fams, cur, xb);
            let ok = !self.swings_at(p, q, t).is_empty() || self.lines_along(p, q, t) >= 0.5 || (gap <= PLAIN_OPENING && !self.passed_through_runs(p, q, cur.f));
            if !ok {
                return false;
            }
        }
        true
    }

    fn fits(&self, f: usize, members: &[usize]) -> Rn {
        let refs: Vec<&SwPiece> = members.iter().map(|&k| &self.pieces[k]).collect();
        let s = fit_run(&refs, self.parallel);
        Rn { f, x0: s.x0, x1: s.x1, al: s.al, be: s.be, t: s.t, members: members.to_vec() }
    }

    /** plan.ts's extendJunctions: moves the walls' ends to where they meet others; returns how many ran on through an opening */
    fn extend_junctions(&mut self, walls: &mut [Wall]) -> usize {
        let mut all = Grid::new(self.bx.0, self.bx.1, self.cell, walls.len());
        for (k, w) in walls.iter().enumerate() {
            all.segment(k, w.a, w.b, w.t / 2.0 + SNAP);
        }
        let mut moved: Vec<[Option<Pt>; 2]> = vec![[None, None]; walls.len()];
        let mut through = 0;
        for i in 0..walls.len() {
            let w = walls[i].clone();
            let u = unit(sub(w.b, w.a));
            for end in 0..2 {
                let p = if end == 1 { w.b } else { w.a };
                let d = if end == 1 { u } else { mul(u, -1.0) };
                let mut best: Option<(Pt, f64)> = None;
                for j in all.around(p, self.max_t + 2.0 * SNAP) {
                    if j == i {
                        continue;
                    }
                    let o = walls[j].clone();
                    let v = unit(sub(o.b, o.a));
                    let s = cross(u, v).abs();
                    if s < self.sin_min {
                        continue;
                    }
                    let Some(hit) = cross_at(p, d, o.a, v) else { continue };
                    let e = hit[0];
                    let half = o.t / 2.0 / s + SNAP;
                    let reach = w.t / 2.0 / s + SNAP;
                    if e < -half || e > half || hit[1] < -reach || hit[1] > dist(o.a, o.b) + reach {
                        continue;
                    }
                    if best.map_or(true, |(_, be)| e.abs() < be.abs()) {
                        best = Some((add(p, mul(d, e)), e));
                    }
                }
                if best.is_none() {
                    // a door or window between this end and a wall across its way: the wall runs on through it
                    let far = add(p, mul(d, MAX_OPENING + self.max_t));
                    let mut reach_best: Option<(Pt, f64)> = None;
                    for j in all.along(p, far, w.t) {
                        if j == i {
                            continue;
                        }
                        let o = walls[j].clone();
                        let v = unit(sub(o.b, o.a));
                        let s = cross(u, v).abs();
                        if s < self.sin_min {
                            continue;
                        }
                        let Some(hit) = cross_at(p, d, o.a, v) else { continue };
                        let face = hit[0] - o.t / 2.0 / s;
                        let reach = w.t / 2.0 / s + SNAP;
                        if face <= SNAP || face > MAX_OPENING || hit[1] < -reach || hit[1] > dist(o.a, o.b) + reach {
                            continue;
                        }
                        if reach_best.map_or(false, |(_, rf)| face >= rf) {
                            continue;
                        }
                        let big_f = add(p, mul(d, face));
                        if self.swings_at(p, big_f, w.t).is_empty() && self.lines_along(p, big_f, w.t) < 0.5 {
                            continue;
                        }
                        let snap: Vec<(Pt, Pt, i64)> = walls.iter().map(|x| (x.a, x.b, x.f as i64)).collect();
                        let blocked = passed_through(p, big_f, -1, &mut all, &|k| if k == i || k == j { None } else { Some(snap[k]) });
                        if blocked {
                            continue;
                        }
                        reach_best = Some((add(p, mul(d, hit[0])), face));
                    }
                    if let Some((at, _)) = reach_best {
                        best = Some((at, 0.0));
                        through += 1;
                    }
                }
                if let Some((at, _)) = best {
                    moved[i][end] = Some(at);
                }
            }
        }
        for (i, w) in walls.iter_mut().enumerate() {
            if let Some(a) = moved[i][0] {
                w.a = a;
            }
            if let Some(b) = moved[i][1] {
                w.b = b;
            }
        }
        through
    }

    /** plan.ts's meetsOf over the walls that live says are kept */
    fn meets_of(&self, walls: &[Wall], live: &dyn Fn(usize) -> bool) -> Vec<Meet> {
        let mut g = Grid::new(self.bx.0, self.bx.1, self.cell, walls.len());
        for (k, w) in walls.iter().enumerate() {
            if live(k) {
                g.segment(k, w.a, w.b, SNAP);
            }
        }
        let sin5 = js::sin(5.0 * DEG);
        let mut out = Vec::new();
        for (i, w) in walls.iter().enumerate() {
            if !live(i) {
                continue;
            }
            let u = unit(sub(w.b, w.a));
            let li = dist(w.a, w.b);
            for j in g.along(w.a, w.b, SNAP) {
                if j <= i || !live(j) {
                    continue;
                }
                let o = &walls[j];
                let v = unit(sub(o.b, o.a));
                let s = cross(u, v).abs();
                if s < sin5 {
                    continue;
                }
                let Some([si, sj]) = cross_at(w.a, u, o.a, v) else { continue };
                let tol = 2.0 * SNAP;
                if si < -tol || si > li + tol || sj < -tol || sj > dist(o.a, o.b) + tol {
                    continue;
                }
                out.push(Meet { i, j, at: add(w.a, mul(u, si)), si: 0f64.max(li.min(si)), sj: 0f64.max(dist(o.a, o.b).min(sj)), sin: s });
            }
        }
        out
    }
}

/** plan.ts's overlaps: whether wall c overlaps one taken (the same way along, or, unless same_only, lying inside another) */
fn overlaps(c: &Wall, taken: &[Wall], g: &mut Grid, fams: &[Fam], max_t: f64, same_only: bool) -> bool {
    let l = dist(c.a, c.b);
    let near = g.along(c.a, c.b, max_t);
    let (u, n) = (fams[c.f].u, fams[c.f].n);
    let ca = dot(c.a, u);
    let cb = dot(c.b, u);
    for &k in &near {
        let w = &taken[k];
        if w.f != c.f {
            continue;
        }
        let wa = dot(w.a, u);
        let wb = dot(w.b, u);
        let lo = ca.min(cb).max(wa.min(wb));
        let hi = ca.max(cb).min(wa.max(wb));
        if hi - lo < 0.5 * l.min((wb - wa).abs()) {
            continue;
        }
        let xm = (lo + hi) / 2.0;
        let cc = dot(lerp(c.a, c.b, (xm - ca) / nz(cb - ca)), n);
        let wc = dot(lerp(w.a, w.b, (xm - wa) / nz(wb - wa)), n);
        if (cc + c.t / 2.0).min(wc + w.t / 2.0) - (cc - c.t / 2.0).max(wc - w.t / 2.0) > SAME {
            return true;
        }
    }
    if same_only {
        return false;
    }
    let mut within = 0;
    for s in 1..=7 {
        let p = lerp(c.a, c.b, s as f64 / 8.0);
        if near.iter().any(|&k| taken[k].f != c.f && in_rect(&taken[k], p, SNAP)) {
            within += 1;
        }
    }
    within >= 4
}

fn in_rect(w: &Wall, p: Pt, m: f64) -> bool {
    let d = sub(w.b, w.a);
    let l = js::hypot2(d.0, d.1);
    let u = unit(d);
    let s = dot(sub(p, w.a), u);
    s >= -m && s <= l + m && cross(u, sub(p, w.a)).abs() <= w.t / 2.0 + m
}

/** plan.ts's passedThrough: whether a segment from p to q crosses one of grid's segments not of family f */
fn passed_through(p: Pt, q: Pt, f: i64, grid: &mut Grid, seg_of: &dyn Fn(usize) -> Option<(Pt, Pt, i64)>) -> bool {
    let u = unit(sub(q, p));
    let pa = add(p, mul(u, SNAP));
    let qb = sub(q, mul(u, SNAP));
    if dist(p, q) <= 2.0 * SNAP {
        return false;
    }
    for k in grid.along(pa, qb, SNAP) {
        if let Some((a, b, sf)) = seg_of(k) {
            if sf != f && crosses(pa, qb, a, b) {
                return true;
            }
        }
    }
    false
}

/** plan.ts's nodeAt: the node within SNAP of p, or a new one */
struct Nodes {
    pts: Vec<Pt>,
    cells: HashMap<(i64, i64), Vec<usize>>,
}

impl Nodes {
    fn at(&mut self, p: Pt) -> usize {
        let ci = (p.0 / SNAP).floor() as i64;
        let cj = (p.1 / SNAP).floor() as i64;
        for i in -1..=1 {
            for j in -1..=1 {
                if let Some(list) = self.cells.get(&(ci + i, cj + j)) {
                    for &k in list {
                        if dist(self.pts[k], p) <= SNAP {
                            return k;
                        }
                    }
                }
            }
        }
        self.pts.push(p);
        let id = self.pts.len() - 1;
        self.cells.entry((ci, cj)).or_default().push(id);
        id
    }
}

/** a JS regex test of /[a-z]/i: an ASCII letter */
fn has_letter(s: &str) -> bool {
    s.bytes().any(|c| c.is_ascii_alphabetic())
}

/** a JS regex test of /^[\d\s.,]+(m²|m2|sq\.? ?(m|ft)|ft²|mm)?$/i */
fn number_like(s: &str) -> bool {
    let is_pre = |c: char| c.is_ascii_digit() || js::is_space(c) || c == '.' || c == ',';
    let cut = s.char_indices().find(|&(_, c)| !is_pre(c)).map_or(s.len(), |(i, _)| i);
    if cut == 0 {
        return false;
    }
    let rest = s[cut..].to_lowercase();
    if rest.is_empty() || ["m²", "m2", "ft²", "mm"].contains(&rest.as_str()) {
        return true;
    }
    for base in ["sq", "sq."] {
        for space in ["", " "] {
            for unit in ["m", "ft"] {
                if rest == format!("{base}{space}{unit}") {
                    return true;
                }
            }
        }
    }
    false
}

// text.replace(/\s*[\r\n]+\s*/g, " "): a run of white space holding a line break becomes one space
fn collapse_breaks(s: &str) -> String {
    let mut out = String::new();
    let mut run = String::new();
    let flush = |run: &mut String, out: &mut String| {
        if run.is_empty() {
            return;
        }
        if run.contains('\r') || run.contains('\n') {
            out.push(' ');
        } else {
            out.push_str(run);
        }
        run.clear();
    };
    for c in s.chars() {
        if js::is_space(c) {
            run.push(c);
        } else {
            flush(&mut run, &mut out);
            out.push(c);
        }
    }
    flush(&mut run, &mut out);
    out
}

/** the walls' sides-ends union-find, for the groups of walls that meet */
fn find(parent: &mut [usize], mut i: usize) -> usize {
    while parent[i] != i {
        parent[i] = parent[parent[i]];
        i = parent[i];
    }
    i
}

/** the stages: operation 21 */
pub fn stages(input: &Value) -> Result<Value, String> {
    let b = input.get("box");
    let bx = (num(b.get("x0")), num(b.get("y0")), num(b.get("x1")), num(b.get("y1")));
    let cell = num(input.get("cell"));
    let max_t = num(input.get("maxT"));
    let parallel = num(input.get("parallel"));
    let sin_min = js::sin(20.0 * DEG);
    let seg_ids: Vec<String> = items(input.get("segIds")).iter().map(str_of).collect();
    let lines: Vec<Ln> = items(input.get("lines"))
        .iter()
        .map(|o| Ln {
            a: pt_of(o.get("a")),
            b: pt_of(o.get("b")),
            len: num(o.get("len")),
            src: list_nums(o.get("src")).into_iter().map(|x| x as usize).collect(),
            hint: str_of(o.get("hint")),
            x0: num(o.get("x0")),
            x1: num(o.get("x1")),
            y0: num(o.get("y0")),
            y1: num(o.get("y1")),
        })
        .collect();
    let uses: Vec<String> = items(input.get("lines")).iter().map(|o| str_of(o.get("use"))).collect();
    let fams: Vec<Fam> = items(input.get("fams")).iter().map(|o| Fam { u: pt_of(o.get("u")), n: pt_of(o.get("n")) }).collect();
    let pieces: Vec<SwPiece> = items(input.get("pieces"))
        .iter()
        .map(|o| SwPiece {
            f: num(o.get("f")) as usize,
            x0: num(o.get("x0")),
            x1: num(o.get("x1")),
            lo0: num(o.get("lo0")),
            hi0: num(o.get("hi0")),
            lo1: num(o.get("lo1")),
            hi1: num(o.get("hi1")),
            lines: list_nums(o.get("lines")).into_iter().map(|x| x as usize).collect(),
        })
        .collect();
    let doors: Vec<Door> = items(input.get("doors"))
        .iter()
        .map(|o| Door {
            id: str_of(o.get("id")),
            c: pt_of(o.get("c")),
            r: num(o.get("r")),
            ends: [pt_of(&items(o.get("ends"))[0]), pt_of(&items(o.get("ends"))[1])],
            open: num(o.get("open")) as i64,
            leaf: items(o.get("leaf")).iter().map(|l| (list_nums(l.get("src")).into_iter().map(|x| x as usize).collect(), num(l.get("line")) as i64)).collect(),
            used: false,
        })
        .collect();
    let texts: Vec<(Pt, String)> = items(input.get("texts")).iter().map(|o| (pt_of(o.get("at")), str_of(o.get("text")))).collect();

    let mut grid = Grid::new(bx.0, bx.1, cell, lines.len());
    for (k, l) in lines.iter().enumerate() {
        grid.segment(k, l.a, l.b, 0.0);
    }
    let mut door_grid = Grid::new(bx.0, bx.1, cell, doors.len());
    for (k, d) in doors.iter().enumerate() {
        door_grid.segment(k, d.c, d.c, 0.0);
    }
    let groups_raw = runs_of(&pieces, max_t, parallel);
    let groups: Vec<Vec<Rn>> = groups_raw
        .iter()
        .map(|g| g.iter().map(|r| Rn { f: r.f, x0: r.run.x0, x1: r.run.x1, al: r.run.al, be: r.run.be, t: r.run.t, members: r.members.clone() }).collect())
        .collect();
    let all_runs: Vec<Rn> = groups.iter().flatten().cloned().collect();
    let mut run_grid = Grid::new(bx.0, bx.1, cell, all_runs.len());
    for (k, r) in all_runs.iter().enumerate() {
        run_grid.segment(k, run_at(&fams, r, r.x0), run_at(&fams, r, r.x1), 0.0);
    }
    let mut fam_buckets: HashMap<(usize, i64), Vec<usize>> = HashMap::new();
    for (k, p) in pieces.iter().enumerate() {
        for bkt in (p.x0 / BUCKET).floor() as i64..=(p.x1 / BUCKET).floor() as i64 {
            fam_buckets.entry((p.f, bkt)).or_default().push(k);
        }
    }

    let mut st = State { bx, cell, max_t, parallel, sin_min, seg_ids, lines, uses, fams, pieces, doors, grid, door_grid, all_runs, run_grid, fam_buckets };
    let mut nothing = |code: f64| Obj::new().set("none", code).into();

    // ---- candidates: the runs, joined across gaps that are openings
    let mut candidates: Vec<Rn> = Vec::new();
    for g in &groups {
        let mut cur = g[0].clone();
        for r in &g[1..] {
            if st.run_gap(&cur, r) {
                let joined: Vec<usize> = [cur.members.clone(), r.members.clone()].concat();
                cur = st.fits(cur.f, &joined);
            } else {
                candidates.push(cur);
                cur = r.clone();
            }
        }
        candidates.push(cur);
    }
    let solid = |r: &Rn| r.members.iter().fold(0.0, |s, &k| s + st.pieces[k].x1 - st.pieces[k].x0);
    let mut keyed: Vec<(f64, Rn)> = candidates.into_iter().map(|r| (solid(&r), r)).collect();
    keyed.sort_by(|p, q| q.0.partial_cmp(&p.0).unwrap_or(std::cmp::Ordering::Equal));

    // ---- walls: the most band first
    let mut first: Vec<Wall> = Vec::new();
    let mut first_grid = Grid::new(bx.0, bx.1, cell, keyed.len());
    let mut overlapping = 0;
    for (_, c) in &keyed {
        if c.x1 - c.x0 < 30f64.max(0.2 * c.t) {
            continue;
        }
        let hinted = c.members.iter().any(|&m| st.pieces[m].lines.iter().any(|&k| st.lines[k].hint == "wall"));
        let a = run_at(&st.fams, c, c.x0);
        let b = run_at(&st.fams, c, c.x1);
        let w = Wall { f: c.f, a, b, a0: a, b0: b, t: c.t, hinted, gone: "" };
        if overlaps(&w, &first, &mut first_grid, &st.fams, max_t, false) {
            overlapping += 1;
            continue;
        }
        first.push(w);
        first_grid.segment(first.len() - 1, a, b, c.t / 2.0 + SNAP);
    }
    if first.is_empty() {
        return Ok(nothing(1.0));
    }

    // ---- junctions
    st.extend_junctions(&mut first);
    let mut walls: Vec<Wall> = Vec::new();
    let mut wall_grid = Grid::new(bx.0, bx.1, cell, first.len());
    for w in &first {
        if overlaps(w, &walls, &mut wall_grid, &st.fams, max_t, true) {
            overlapping += 1;
            continue;
        }
        walls.push(w.clone());
        wall_grid.segment(walls.len() - 1, w.a, w.b, w.t / 2.0 + SNAP);
    }
    for w in walls.iter_mut() {
        w.a = w.a0;
        w.b = w.b0;
    }
    let through_doors = st.extend_junctions(&mut walls);

    let mut meets = st.meets_of(&walls, &|_| true);
    // separate small pieces are furniture; short thick stubs with a free end are cupboards and worktops
    let mut parent: Vec<usize> = (0..walls.len()).collect();
    for m in &meets {
        let (ra, rb) = (find(&mut parent, m.i), find(&mut parent, m.j));
        parent[ra] = rb;
    }
    let root: Vec<usize> = (0..walls.len()).map(|i| find(&mut parent, i)).collect();
    let mut comp_len: HashMap<usize, f64> = HashMap::new();
    let mut comp_hinted: HashSet<usize> = HashSet::new();
    for (i, w) in walls.iter().enumerate() {
        let r = root[i];
        *comp_len.entry(r).or_insert(0.0) += dist(w.a, w.b);
        if w.hinted {
            comp_hinted.insert(r);
        }
    }
    let largest = comp_len.values().fold(f64::NEG_INFINITY, |m, &v| m.max(v));
    for (i, w) in walls.iter_mut().enumerate() {
        let r = root[i];
        if !comp_hinted.contains(&r) && comp_len[&r] < 3000f64.max(0.1 * largest) {
            w.gone = "alone";
        }
    }
    let end_met = |walls: &[Wall], i: usize, end: usize, ms: &[Meet]| -> bool {
        let w = &walls[i];
        let l = dist(w.a, w.b);
        let target = if end == 1 { l } else { 0.0 };
        ms.iter().any(|m| (m.i == i && (m.si - target).abs() <= w.t + SNAP) || (m.j == i && (m.sj - target).abs() <= w.t + SNAP))
    };
    for i in 0..walls.len() {
        if !walls[i].gone.is_empty() || walls[i].hinted {
            continue;
        }
        let l = dist(walls[i].a, walls[i].b);
        let w = &walls[i];
        if w.t >= 300.0 && l < 1.5 * w.t && (!end_met(&walls, i, 0, &meets) || !end_met(&walls, i, 1, &meets)) {
            walls[i].gone = "stub";
        }
    }
    meets.retain(|m| walls[m.i].gone.is_empty() && walls[m.j].gone.is_empty());
    let kept: Vec<usize> = (0..walls.len()).filter(|&i| walls[i].gone.is_empty()).collect();
    if kept.is_empty() {
        return Ok(nothing(2.0));
    }
    let mut out_index = vec![-1i64; walls.len()];
    for (k, &i) in kept.iter().enumerate() {
        out_index[i] = k as i64;
    }
    let alone = walls.iter().filter(|w| w.gone == "alone").count();
    let stubs = walls.iter().filter(|w| w.gone == "stub").count();

    // ---- openings: where a wall's lines stop or change along it
    let mut out_walls: Vec<(Pt, Pt, f64, Vec<String>)> = Vec::new();
    let mut openings: Vec<Opening> = Vec::new();
    let mut cavity = 0;
    let mut doubles = 0;
    let ids_of = |st: &State, ks: &[usize]| -> Vec<String> {
        let mut out = Vec::new();
        for &k in ks {
            for &s in &st.lines[k].src {
                push_id(&mut out, &st.seg_ids[s]);
            }
        }
        out
    };
    for &wi in &kept {
        let w = walls[wi].clone();
        let l = dist(w.a, w.b);
        let u = unit(sub(w.b, w.a));
        let n = perp(u);
        let h = w.t / 2.0;
        let tol_b = 10f64.max(0.1 * w.t);
        // (k, o, s0, s1, face, odd)
        let mut band: Vec<(usize, f64, f64, f64, i32, bool)> = Vec::new();
        let mut across: Vec<usize> = Vec::new();
        for k in st.grid.along(w.a, w.b, h + SNAP) {
            let lk = &st.lines[k];
            let use_ = st.uses[k].as_str();
            if !use_.is_empty() && use_ != "wall" {
                continue;
            }
            let oa = dot(sub(lk.a, w.a), n);
            let ob = dot(sub(lk.b, w.a), n);
            let sa = dot(sub(lk.a, w.a), u);
            let sb = dot(sub(lk.b, w.a), u);
            if cross(unit(sub(lk.b, lk.a)), u).abs() <= st.parallel {
                if oa.abs().max(ob.abs()) > h + tol_b {
                    continue;
                }
                let s0 = 0f64.max(sa.min(sb));
                let s1 = l.min(sa.max(sb));
                if s1 - s0 <= 0.5 {
                    continue;
                }
                let o = (oa + ob) / 2.0;
                let odd = lk.hint == "window" || lk.hint == "door";
                let face = if odd {
                    0
                } else if o <= -h + tol_b {
                    -1
                } else if o >= h - tol_b {
                    1
                } else {
                    0
                };
                band.push((k, o, s0, s1, face, odd));
            } else if oa.abs().max(ob.abs()) <= h + SNAP && sa.min(sb) >= -SNAP && sa.max(sb) <= l + SNAP {
                across.push(k);
            }
        }
        let f0 = union(&band.iter().filter(|x| x.4 == -1).map(|x| [x.2, x.3]).collect::<Vec<Span>>());
        let f1 = union(&band.iter().filter(|x| x.4 == 1).map(|x| [x.2, x.3]).collect::<Vec<Span>>());
        let both = intersect(&f0, &f1);
        let both_len = measure(&both);
        // lines between the faces: cavity and lining lines run with the faces, window lines don't
        let mut inner: Vec<(usize, f64, f64, f64)> = band.iter().filter(|x| x.4 == 0 && !x.5).map(|x| (x.0, x.1, x.2, x.3)).collect();
        inner.sort_by(|p, q| (p.1 - q.1).partial_cmp(&0.0).unwrap_or(std::cmp::Ordering::Equal));
        let mut regular: Vec<Vec<Span>> = Vec::new();
        let mut is_regular: HashSet<usize> = HashSet::new();
        let mut i = 0;
        while i < inner.len() {
            let mut j = i + 1;
            while j < inner.len() && inner[j].1 - inner[j - 1].1 <= SAME {
                j += 1;
            }
            let track = &inner[i..j];
            let spans = union(&track.iter().map(|x| [x.2, x.3]).collect::<Vec<Span>>());
            if both_len > 0.0 && measure(&intersect(&spans, &both)) >= 0.6 * both_len {
                for x in track {
                    is_regular.insert(x.0);
                }
                regular.push(spans);
            }
            i = j;
        }
        if !regular.is_empty() {
            cavity += 1;
        }
        let odd: Vec<(f64, f64)> = band.iter().filter(|x| x.5 || (x.4 == 0 && !is_regular.contains(&x.0))).map(|x| (x.2, x.3)).collect();
        // cut points: 0, L and every band end, within the wall, sorted and unique
        let mut cuts: Vec<f64> = vec![0.0, l];
        for x in &band {
            cuts.push(x.2);
            cuts.push(x.3);
        }
        let mut uniq: Vec<f64> = Vec::new();
        for c in cuts {
            if c >= 0.0 && c <= l && !uniq.contains(&c) {
                uniq.push(c);
            }
        }
        uniq.sort_by(|p, q| p.partial_cmp(q).unwrap_or(std::cmp::Ordering::Equal));
        let mut breaks: Vec<Span> = Vec::new();
        for pair in uniq.windows(2) {
            let (p, q) = (pair[0], pair[1]);
            if q - p < 0.5 {
                continue;
            }
            let m = (p + q) / 2.0;
            let whole = covers(&f0, m) && covers(&f1, m) && regular.iter().all(|s| covers(s, m)) && !odd.iter().any(|x| x.0 < m && x.1 > m);
            if whole {
                continue;
            }
            match breaks.last_mut() {
                Some(last) if p - last[1] < 1.0 => last[1] = q,
                _ => breaks.push([p, q]),
            }
        }
        // where other walls meet it is not an opening
        let mut zones: Vec<Span> = Vec::new();
        for m in &meets {
            if m.i != wi && m.j != wi {
                continue;
            }
            let s = if m.i == wi { m.si } else { m.sj };
            let o = &walls[if m.i == wi { m.j } else { m.i }];
            let half = o.t / 2.0 / m.sin;
            zones.push([s - half, s + half]);
        }
        // a run of window lines inside a wider break is the window, and the rest is read on its own
        let glazed_all = union(&band.iter().filter(|x| st.lines[x.0].hint == "window").map(|x| [x.2, x.3]).collect::<Vec<Span>>());
        let mut gaps: Vec<Span> = Vec::new();
        for [p, q] in subtract(&breaks, &union(&zones)) {
            if q - p < MIN_OPENING {
                continue;
            }
            let mut parts: Vec<Span> = vec![[p, q]];
            let glazed = intersect(&glazed_all, &[[p, q]]);
            if !glazed.is_empty() && measure(&glazed) < 0.5 * (q - p) {
                let mut runs: Vec<Span> = Vec::new();
                for [c, d] in glazed {
                    match runs.last_mut() {
                        Some(last) if c - last[1] <= 2.0 * SNAP => last[1] = d,
                        _ => runs.push([c, d]),
                    }
                }
                // slivers beside a run, too narrow to be openings, are its frame
                for r in runs.iter_mut() {
                    if r[0] - p < MIN_OPENING {
                        r[0] = p;
                    }
                    if q - r[1] < MIN_OPENING {
                        r[1] = q;
                    }
                }
                let rest = subtract(&[[p, q]], &runs);
                parts = [runs, rest].concat();
            }
            for [c, d] in parts {
                if d - c < MIN_OPENING {
                    continue;
                }
                let open: Vec<Span> = subtract(&[[c, d]], &both).into_iter().filter(|[e, f]| f - e >= MIN_OPENING).collect();
                if open.len() >= 2 {
                    gaps.extend(open);
                } else {
                    gaps.push([c, d]);
                }
            }
        }
        let mut taken: HashSet<usize> = HashSet::new();
        for [p, q] in gaps {
            let width = q - p;
            let in_gap: Vec<usize> = (0..band.len()).filter(|&xi| band[xi].3.min(q) - band[xi].2.max(p) > 0.5).collect();
            let span_of = |xs: &[usize]| -> f64 { measure(&union(&xs.iter().map(|&xi| [band[xi].2.max(p), band[xi].3.min(q)]).collect::<Vec<Span>>())) };
            let own: Vec<usize> = in_gap
                .iter()
                .copied()
                .filter(|&xi| {
                    let x = band[xi];
                    (x.2 >= p - SNAP && x.3 <= q + SNAP) || x.5 || (x.4 == 0 && !is_regular.contains(&x.0))
                })
                .collect();
            let cover = span_of(&own) / width;
            let glass = span_of(&in_gap.iter().copied().filter(|&xi| band[xi].5).collect::<Vec<usize>>()) / width;
            let faces = [-1, 1].iter().filter(|&&f| span_of(&in_gap.iter().copied().filter(|&xi| band[xi].4 == f && !own.contains(&xi)).collect::<Vec<usize>>()) >= 0.9 * width).count();
            let lopsided = faces > 0
                || (span_of(&in_gap.iter().copied().filter(|&xi| band[xi].4 == -1).collect::<Vec<usize>>()) - span_of(&in_gap.iter().copied().filter(|&xi| band[xi].4 == 1).collect::<Vec<usize>>())).abs() >= 0.5 * width;
            if faces > 0 && glass < 0.5 {
                continue;
            }
            let at = add(w.a, mul(u, (p + q) / 2.0));
            let mut op = Opening { wall: out_index[wi], at: rpt(at), width: round(width), typ: "opening", ids: Vec::new(), hinge: None, swing: None };
            let mut ids: Vec<String> = Vec::new();
            // a door: a swing hinged at one jamb, as wide as the gap, or two hinged at both, half as wide
            let mut single: Option<(usize, i64, f64)> = None;
            let mut halves: Vec<(usize, i64)> = Vec::new();
            let candidates_d: Vec<usize> = if faces > 0 { Vec::new() } else { st.door_grid.along(add(w.a, mul(u, p)), add(w.a, mul(u, q)), h + 150.0) };
            for k in candidates_d {
                let d = &st.doors[k];
                if d.used {
                    continue;
                }
                let along = dot(sub(d.c, w.a), u);
                if dot(sub(d.c, w.a), n).abs() > h + 150.0 {
                    continue;
                }
                let end: i64 = if (along - p).abs() <= 150.0 {
                    0
                } else if (along - q).abs() <= 150.0 {
                    1
                } else {
                    -1
                };
                if end < 0 {
                    continue;
                }
                let ratio = d.r / width;
                if ratio >= 0.75 && ratio <= 1.3 {
                    let miss = (ratio - 1.0).abs();
                    if single.map_or(true, |(_, _, m)| miss < m) {
                        single = Some((k, end, miss));
                    }
                } else if ratio >= 0.38 && ratio <= 0.65 {
                    halves.push((k, end));
                }
            }
            let swing_of = |d: &Door, hinge: Pt| -> &'static str {
                let tip = if d.open >= 0 {
                    d.ends[d.open as usize]
                } else if dot(sub(d.ends[0], w.a), n).abs() >= dot(sub(d.ends[1], w.a), n).abs() {
                    d.ends[0]
                } else {
                    d.ends[1]
                };
                if dot(sub(tip, hinge), n) >= 0.0 {
                    "left"
                } else {
                    "right"
                }
            };
            let pair = halves.iter().copied().find(|x| halves.iter().any(|y| y.1 != x.1));
            if let Some((k, end, _)) = single {
                st.doors[k].used = true;
                let hinge = add(w.a, mul(u, if end == 1 { q } else { p }));
                op.typ = "door";
                op.hinge = Some(rpt(hinge));
                op.swing = Some(swing_of(&st.doors[k], hinge));
                push_id(&mut ids, &st.doors[k].id.clone());
                for (srcs, _) in st.doors[k].leaf.clone() {
                    for s in srcs {
                        push_id(&mut ids, &st.seg_ids[s]);
                    }
                }
            } else if let Some(pr) = pair {
                let other = halves.iter().copied().find(|y| y.1 != pr.1);
                op.typ = "door";
                for x in [Some(pr), other].into_iter().flatten() {
                    st.doors[x.0].used = true;
                    push_id(&mut ids, &st.doors[x.0].id.clone());
                    for (srcs, _) in st.doors[x.0].leaf.clone() {
                        for s in srcs {
                            push_id(&mut ids, &st.seg_ids[s]);
                        }
                    }
                }
                op.swing = Some(swing_of(&st.doors[pr.0], add(w.a, mul(u, if pr.1 == 1 { q } else { p }))));
                doubles += 1;
            }
            // its own lines along it, within the wall's thickness: a window (or a door's threshold)
            if op.typ == "opening" && (if lopsided { glass } else { cover }) >= 0.5 {
                op.typ = "window";
            }
            if op.typ == "opening" && lopsided {
                continue;
            }
            for &xi in &own {
                taken.insert(band[xi].0);
                for id in ids_of(&st, &[band[xi].0]) {
                    push_id(&mut ids, &id);
                }
            }
            op.ids = ids;
            openings.push(op);
        }
        // the lines it was read from; others across it are its jambs and ends, or hatching
        let mut used: Vec<usize> = Vec::new();
        for x in &band {
            if taken.contains(&x.0) {
                st.uses[x.0] = "opening".to_string();
            } else {
                st.uses[x.0] = "wall".to_string();
                if !used.contains(&x.0) {
                    used.push(x.0);
                }
            }
        }
        for &k in &across {
            if !st.uses[k].is_empty() {
                continue;
            }
            let s = cross(unit(sub(st.lines[k].b, st.lines[k].a)), u).abs();
            if s >= 0.9 && st.lines[k].len >= 0.6 * w.t {
                st.uses[k] = "wall".to_string();
                if !used.contains(&k) {
                    used.push(k);
                }
            } else {
                st.uses[k] = "inside".to_string();
            }
        }
        let mut wall_ids: Vec<String> = Vec::new();
        for id in ids_of(&st, &used) {
            push_id(&mut wall_ids, &id);
        }
        out_walls.push((rpt(w.a), rpt(w.b), round(w.t), wall_ids));
    }

    // ---- rooms: the regions the centre lines enclose
    let mut nodes = Nodes { pts: Vec::new(), cells: HashMap::new() };
    let mut stops: Vec<Vec<(f64, Pt)>> = walls.iter().map(|w| vec![(0.0, w.a), (dist(w.a, w.b), w.b)]).collect();
    for m in &meets {
        stops[m.i].push((m.si, m.at));
        stops[m.j].push((m.sj, m.at));
    }
    // free ends near another wall (a jog, a junction drawn loosely) are linked to it
    let mut links: Vec<(Pt, Pt)> = Vec::new();
    let mut kept_grid = Grid::new(bx.0, bx.1, cell, walls.len());
    for &i in &kept {
        kept_grid.segment(i, walls[i].a, walls[i].b, walls[i].t / 2.0 + SNAP);
    }
    for &i in &kept {
        let w = walls[i].clone();
        for end in 0..2 {
            if end_met(&walls, i, end, &meets) {
                continue;
            }
            let p = if end == 1 { w.b } else { w.a };
            let mut best: Option<(usize, Pt, f64)> = None;
            for j in kept_grid.around(p, max_t) {
                if j == i {
                    continue;
                }
                let o = &walls[j];
                let q = nearest_on(p, o.a, o.b);
                let d = dist(p, q);
                if d <= (w.t + o.t) / 2.0 + SNAP && best.map_or(true, |(_, _, bd)| d < bd) {
                    best = Some((j, q, d));
                }
            }
            if let Some((j, q, _)) = best {
                stops[j].push((dist(walls[j].a, q), q));
                links.push((p, q));
            }
        }
    }
    let mut edges: Vec<(usize, usize, i64)> = Vec::new();
    let mut edge_set: HashSet<(usize, usize)> = HashSet::new();
    let mut add_edge = |a: usize, b: usize, wall: i64, edges: &mut Vec<(usize, usize, i64)>| {
        if a == b {
            return;
        }
        let key = (a.min(b), a.max(b));
        if edge_set.insert(key) {
            edges.push((key.0, key.1, wall));
        }
    };
    for &i in &kept {
        let mut list = stops[i].clone();
        list.sort_by(|p, q| (p.0 - q.0).partial_cmp(&0.0).unwrap_or(std::cmp::Ordering::Equal));
        let ids: Vec<usize> = list.iter().map(|x| nodes.at(x.1)).collect();
        for k in 0..ids.len().saturating_sub(1) {
            add_edge(ids[k], ids[k + 1], i as i64, &mut edges);
        }
    }
    for (p, q) in &links {
        let (a, b) = (nodes.at(*p), nodes.at(*q));
        add_edge(a, b, -1, &mut edges);
    }
    let nn = nodes.pts.len();
    let mut adj: Vec<Vec<(usize, i64)>> = vec![Vec::new(); nn];
    for &(a, b, wall) in &edges {
        adj[a].push((b, wall));
        adj[b].push((a, wall));
    }
    // spurs (walls ending inside a room) enclose nothing
    let mut queue: Vec<usize> = (0..nn).filter(|&v| adj[v].len() == 1).collect();
    while let Some(v) = queue.pop() {
        if adj[v].len() != 1 {
            continue;
        }
        let (w, _) = adj[v][0];
        adj[v].clear();
        adj[w].retain(|&(x, _)| x != v);
        if adj[w].len() == 1 {
            queue.push(w);
        }
    }
    let pts_of = nodes.pts.clone();
    let order: Vec<Vec<usize>> = (0..nn)
        .map(|v| {
            let mut list: Vec<usize> = adj[v].iter().map(|x| x.0).collect();
            let ang = |p: usize| js::atan2(pts_of[p].1 - pts_of[v].1, pts_of[p].0 - pts_of[v].0);
            list.sort_by(|&p, &q| ang(p).partial_cmp(&ang(q)).unwrap_or(std::cmp::Ordering::Equal));
            list
        })
        .collect();
    let mut seen: HashSet<usize> = HashSet::new();
    let mut faces: Vec<(Vec<usize>, f64)> = Vec::new();
    for v in 0..nn {
        for &w0 in &order[v] {
            if seen.contains(&(v * nn + w0)) {
                continue;
            }
            let mut lp: Vec<usize> = Vec::new();
            let (mut a, mut b) = (v, w0);
            for _guard in 0..=(2 * edges.len() + 2) {
                seen.insert(a * nn + b);
                lp.push(a);
                let list = &order[b];
                let idx = list.iter().position(|&x| x == a).map_or(-1i64, |p| p as i64);
                let len = list.len() as i64;
                let c = list[((idx - 1 + len).rem_euclid(len)) as usize];
                a = b;
                b = c;
                if a == v && b == w0 {
                    break;
                }
            }
            let area = signed_area(&lp.iter().map(|&k| pts_of[k]).collect::<Vec<Pt>>());
            faces.push((lp, area));
        }
    }
    let mut rooms: Vec<(Vec<Pt>, f64, Option<String>)> = Vec::new();
    let mut label_used: HashSet<usize> = HashSet::new();
    let mut big: Vec<&(Vec<usize>, f64)> = faces.iter().filter(|f| f.1 >= MIN_ROOM).collect();
    big.sort_by(|p, q| q.1.partial_cmp(&p.1).unwrap_or(std::cmp::Ordering::Equal));
    for f in big {
        // corners only: points along a straight wall are dropped
        let all: Vec<Pt> = f.0.iter().map(|&k| pts_of[k]).collect();
        let n = all.len();
        let pts: Vec<Pt> = (0..n)
            .filter(|&i| {
                let (p, prev, next) = (all[i], all[(i + n - 1) % n], all[(i + 1) % n]);
                cross(unit(sub(p, prev)), unit(sub(next, p))).abs() > 1e-3 || dot(sub(p, prev), sub(next, p)) < 0.0
            })
            .map(|i| all[i])
            .collect();
        let mut cx = 0.0;
        let mut cy = 0.0;
        for p in &pts {
            cx += p.0 / pts.len() as f64;
            cy += p.1 / pts.len() as f64;
        }
        let mut best: Option<usize> = None;
        let mut best_score = f64::NEG_INFINITY;
        for (k, (at, text)) in texts.iter().enumerate() {
            if label_used.contains(&k) || !inside(*at, &pts) {
                continue;
            }
            let s = js_trim(text);
            // a name rather than a number or an area
            let score = (if has_letter(&s) { 2.0 } else { 0.0 }) - (if number_like(&s) { 1.0 } else { 0.0 }) - dist(*at, (cx, cy)) / 1e6;
            if score > best_score {
                best_score = score;
                best = Some(k);
            }
        }
        let label = best.map(|k| {
            label_used.insert(k);
            collapse_breaks(&js_trim(&texts[k].1))
        });
        rooms.push((pts, js::round(f.1), label));
    }

    // ---- what the notes need: the outer loop's walls, and the free ends
    let outer = faces.iter().filter(|f| f.1 < 0.0).fold(None::<&(Vec<usize>, f64)>, |best, f| match best {
        Some(b) if b.1 <= f.1 => Some(b),
        _ => Some(f),
    });
    let mut around_count = 0;
    let mut outer_area = 0.0;
    let has_outer = outer.is_some() && !rooms.is_empty();
    if let Some(o) = outer {
        outer_area = o.1;
        let mut around: Vec<i64> = Vec::new();
        for k in 0..o.0.len() {
            let (a, b) = (o.0[k], o.0[(k + 1) % o.0.len()]);
            if let Some(&(_, wall)) = adj[a].iter().find(|x| x.0 == b) {
                if wall >= 0 && !around.contains(&out_index[wall as usize]) {
                    around.push(out_index[wall as usize]);
                }
            }
        }
        around_count = around.len();
    }
    let free: usize = kept.iter().map(|&i| (if end_met(&walls, i, 0, &meets) { 0 } else { 1 }) + (if end_met(&walls, i, 1, &meets) { 0 } else { 1 })).sum();

    // ---- what is returned
    let kw: Vec<&Wall> = kept.iter().map(|&i| &walls[i]).collect();
    let (mut x0, mut y0, mut x1, mut y1) = (f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
    for w in &kw {
        for p in [w.a, w.b] {
            x0 = x0.min(p.0 - w.t / 2.0);
            y0 = y0.min(p.1 - w.t / 2.0);
            x1 = x1.max(p.0 + w.t / 2.0);
            y1 = y1.max(p.1 + w.t / 2.0);
        }
    }
    let total = kw.iter().fold(0.0, |s, w| s + dist(w.a, w.b));
    let thick: Vec<f64> = kw.iter().map(|w| js::round(w.t)).collect();
    let bounds = if x0 <= x1 {
        Obj::new().set("x0", round(x0)).set("y0", round(y0)).set("x1", round(x1)).set("y1", round(y1))
    } else {
        Obj::new().set("x0", bx.0).set("y0", bx.1).set("x1", bx.2).set("y1", bx.3)
    };
    let walls_out: Vec<Value> = out_walls
        .into_iter()
        .map(|(a, b, t, ids)| Obj::new().set("a", pt_value(a)).set("b", pt_value(b)).set("thickness", t).set("ids", ids).into())
        .collect();
    let openings_out: Vec<Value> = openings
        .into_iter()
        .map(|o| {
            let obj = Obj::new().set("wall", o.wall as f64).set("at", pt_value(o.at)).set("width", o.width).set("type", o.typ).set("ids", o.ids);
            let obj = obj.set_opt("hinge", o.hinge.map(pt_value));
            obj.set_opt("swing", o.swing).into()
        })
        .collect();
    let rooms_out: Vec<Value> = rooms
        .into_iter()
        .map(|(pts, area, label)| {
            let obj = Obj::new().set("outline", Value::Arr(pts.into_iter().map(|p| pt_value(rpt(p))).collect())).set("area", area);
            obj.set_opt("label", label).into()
        })
        .collect();
    let door_used: Vec<Value> = st.doors.iter().map(|d| Value::Bool(d.used)).collect();
    Ok(Obj::new()
        .set("none", 0.0)
        .set("walls", Value::Arr(walls_out))
        .set("openings", Value::Arr(openings_out))
        .set("rooms", Value::Arr(rooms_out))
        .set("bounds", bounds)
        .set("total", total)
        .set("thick", thick)
        .set("uses", st.uses.clone())
        .set("doorsUsed", Value::Arr(door_used))
        .set("cavity", cavity as f64)
        .set("doubles", doubles as f64)
        .set("overlapping", overlapping as f64)
        .set("throughDoors", through_doors as f64)
        .set("alone", alone as f64)
        .set("stubs", stubs as f64)
        .set("hasOuter", Value::Bool(has_outer))
        .set("around", around_count as f64)
        .set("outerArea", outer_area)
        .set("free", free as f64)
        .into())
}

/** plan.ts's `.trim()` */
fn js_trim(s: &str) -> String {
    js::trim(s).to_string()
}
