//! wallJoints.ts (../../src/wallJoints.ts): how the walls that stand together cut each other where they meet, step for step.
//! The rules and what they were measured against are told there and in docs/formats/pln.md (Wall joins).

use std::cmp::Ordering;

use rodeo_format::js;

/// A straight wall, as its joints see it (JointWall).
pub struct JointWall {
    pub begin: (f64, f64),
    pub end: (f64, f64),
    pub left: f64,
    pub right: f64,
    pub bottom: f64,
    pub top: f64,
    pub group: f64,
    pub serial: f64,
    pub leans: bool,
}

/// What one end of a wall is cut to over some of its height (JointCut).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct JointCut {
    pub bottom: f64,
    pub top: f64,
    pub left: f64,
    pub right: f64,
}

/// A wall's begin and end.
pub type Joint = [Vec<JointCut>; 2];

const MEET: f64 = 0.005;
const PARALLEL: f64 = 0.02;
const EPS: f64 = 1e-6;
const SLIVER: f64 = 1e-3;
const REACH: f64 = 8.0;

#[derive(Clone, Copy, PartialEq)]
enum State {
    Free,
    Corner,
    Run,
    Cut,
    Through,
}

/// One wall seen from a joint: the way it leaves, and its faces to the left of that way (`l` >= `r`).
#[derive(Clone, Copy)]
struct Arm {
    wall: usize,
    through: bool,
    px: f64,
    py: f64,
    ax: f64,
    ay: f64,
    l: f64,
    r: f64,
    tl: f64,
    tr: f64,
    state: State,
}

fn arm_of(w: &JointWall, wall: usize, at_end: bool, through: bool, p: (f64, f64)) -> Arm {
    let (dx, dy) = (w.end.0 - w.begin.0, w.end.1 - w.begin.1);
    let length = (dx * dx + dy * dy).sqrt();
    let (ux, uy) = (dx / length, dy / length);
    let at = if through {
        p
    } else if at_end {
        w.end
    } else {
        w.begin
    };
    if at_end {
        Arm { wall, through, px: at.0, py: at.1, ax: -ux, ay: -uy, l: -w.right, r: -w.left, tl: 0.0, tr: 0.0, state: State::Free }
    } else {
        Arm { wall, through, px: at.0, py: at.1, ax: ux, ay: uy, l: w.left, r: w.right, tl: 0.0, tr: 0.0, state: State::Free }
    }
}

fn cross(a: &Arm, b: &Arm) -> f64 {
    a.ax * b.ay - a.ay * b.ax
}

fn dot(a: &Arm, b: &Arm) -> f64 {
    a.ax * b.ax + a.ay * b.ay
}

fn along(a: &Arm, b: &Arm) -> bool {
    cross(a, b).abs() < PARALLEL
}

fn same_way(a: &Arm, b: &Arm) -> bool {
    along(a, b) && dot(a, b) > 0.0
}

fn opposite(a: &Arm, b: &Arm) -> bool {
    along(a, b) && dot(a, b) < 0.0
}

/// Where the face of `a` standing `q` to its left meets the face of `b` standing `s` to its left, from a's end.
fn meets(a: &Arm, q: f64, b: &Arm, s: f64) -> f64 {
    let (fx, fy) = (a.px - a.ay * q, a.py + a.ax * q);
    let (gx, gy) = (b.px - b.ay * s, b.py + b.ax * s);
    ((gx - fx) * b.ay - (gy - fy) * b.ax) / cross(a, b)
}

/// The face of `b` that `a` comes to first.
fn near_face(a: &Arm, b: &Arm) -> f64 {
    if cross(a, b) > 0.0 {
        b.r
    } else {
        b.l
    }
}

/// Walls on one line that cover some of the same strip.
fn overlap(a: &Arm, b: &Arm) -> bool {
    let off = (b.px - a.px) * -a.ay + (b.py - a.py) * a.ax;
    let turned = dot(a, b) < 0.0;
    let l = off + if turned { -b.r } else { b.l };
    let r = off + if turned { -b.l } else { b.r };
    js::min(a.l, l) - js::max(a.r, r) > 1e-4
}

fn reaches(a: &Arm, b: &Arm, t: &[f64]) -> bool {
    let most = REACH * js::max(a.l - a.r, b.l - b.r) + js::max(js::max(a.l.abs(), a.r.abs()), js::max(b.l.abs(), b.r.abs()));
    t.iter().all(|v| v.abs() <= most)
}

/// Two walls that turn a corner: the left face of each runs to the right face of the other.
fn corner(arms: &mut [Arm], i: usize, j: usize) -> bool {
    let (a, b) = (arms[i], arms[j]);
    let (al, ar) = (meets(&a, a.l, &b, b.r), meets(&a, a.r, &b, b.l));
    let (bl, br) = (meets(&b, b.l, &a, a.r), meets(&b, b.r, &a, a.l));
    if !reaches(&a, &b, &[al, ar, bl, br]) {
        return false;
    }
    (arms[i].tl, arms[i].tr, arms[i].state) = (al, ar, State::Corner);
    (arms[j].tl, arms[j].tr, arms[j].state) = (bl, br, State::Corner);
    true
}

/// Which of two ends joins first: the thicker, to a tenth of a millimetre, and then the older (first).
fn first(a: &Arm, b: &Arm, walls: &[JointWall]) -> Ordering {
    let thickness = |x: &Arm| js::round((x.l - x.r) * 1e4);
    thickness(b).total_cmp(&thickness(a)).then(walls[a.wall].serial.total_cmp(&walls[b.wall].serial)).then(a.wall.cmp(&b.wall))
}

/// Joins the arms of one joint, those of the walls standing there at one height (join); `laid`, the walls laid along one that
/// joins before them, at any height.
fn join(arms: &mut [Arm], walls: &[JointWall], laid: &[usize]) {
    let mut there: Vec<usize> = Vec::new();
    let mut ends: Vec<usize> = Vec::new();
    for (i, a) in arms.iter_mut().enumerate() {
        if a.through {
            a.state = State::Through;
            there.push(i);
        } else {
            ends.push(i);
        }
    }
    ends.sort_by(|&i, &j| first(&arms[i], &arms[j], walls));
    for &i in &ends {
        let a = arms[i];
        let doubled = there.iter().any(|&j| same_way(&a, &arms[j]));
        let crossing: Vec<usize> = there.iter().copied().filter(|&j| !along(&a, &arms[j])).collect();
        let on = there.iter().copied().find(|&j| opposite(&a, &arms[j]) && arms[j].state == State::Free && overlap(&a, &arms[j]));
        if let (Some(j), false) = (on, doubled) {
            arms[i].state = State::Run;
            arms[j].state = State::Run;
            there.push(i);
            continue;
        }
        let like = if laid.contains(&a.wall) {
            ends.iter().copied().find(|&j| j != i && arms[j].state == State::Free && !there.contains(&j) && !along(&a, &arms[j]) && laid.contains(&arms[j].wall))
        } else {
            None
        };
        let open = like.or(if !doubled && crossing.len() == 1 && arms[crossing[0]].state == State::Free { Some(crossing[0]) } else { None });
        if let Some(j) = open {
            if a.state == State::Free && corner(arms, i, j) {
                there.push(i);
                continue;
            }
        }
        if a.state == State::Corner {
            if !there.contains(&i) {
                there.push(i);
            }
            continue;
        }
        let mut most = f64::NEG_INFINITY;
        for &j in &crossing {
            let b = arms[j];
            let s = near_face(&a, &b);
            let (tl, tr) = (meets(&a, a.l, &b, s), meets(&a, a.r, &b, s));
            if !reaches(&a, &b, &[tl, tr]) || tl + tr <= most {
                continue;
            }
            most = tl + tr;
            arms[i].tl = tl;
            arms[i].tr = tr;
        }
        if most > f64::NEG_INFINITY {
            arms[i].state = State::Cut;
        }
        there.push(i);
    }
}

/// A wall's reference line's box, a little larger, with the wall's place in the list.
struct Reach {
    i: usize,
    x0: f64,
    x1: f64,
    y0: f64,
    y1: f64,
}

/// How a wall stands at a joint: by its begin, by its end, or running on through it.
#[derive(Clone, Copy, PartialEq)]
enum At {
    Begin,
    End,
    Through,
}

/// The arms of wall `k` at the joint at `p`: one, or one each way when it runs on through it (armsAt).
fn arms_at(w: &JointWall, k: usize, at: At, p: (f64, f64)) -> Vec<Arm> {
    if at == At::Through {
        vec![arm_of(w, k, false, true, p), arm_of(w, k, true, true, p)]
    } else {
        vec![arm_of(w, k, at == At::End, false, p)]
    }
}

/// Each wall's two ends as its neighbours cut them, lowest first (wallJoints); an end no other wall cuts has none.
pub fn wall_joints(walls: &[JointWall]) -> Vec<Joint> {
    let mut out: Vec<Joint> = walls.iter().map(|_| [Vec::new(), Vec::new()]).collect();
    let mut groups: Vec<(f64, Vec<usize>)> = Vec::new();
    for (i, w) in walls.iter().enumerate() {
        let (dx, dy) = (w.end.0 - w.begin.0, w.end.1 - w.begin.1);
        if w.group != 0.0 && !w.group.is_nan() && w.left > w.right && w.top > w.bottom && dx * dx + dy * dy > MEET * MEET {
            match groups.iter_mut().find(|(g, _)| *g == w.group) {
                Some((_, list)) => list.push(i),
                None => groups.push((w.group, vec![i])),
            }
        }
    }
    for (_, list) in &groups {
        let mut boxes: Vec<Reach> = list
            .iter()
            .map(|&i| {
                let (b, e) = (walls[i].begin, walls[i].end);
                Reach { i, x0: js::min(b.0, e.0) - MEET, x1: js::max(b.0, e.0) + MEET, y0: js::min(b.1, e.1) - MEET, y1: js::max(b.1, e.1) + MEET }
            })
            .collect();
        boxes.sort_by(|a, b| a.x0.total_cmp(&b.x0).then(a.i.cmp(&b.i)));
        for &i in list {
            if walls[i].leans {
                continue;
            }
            for e in 0..2 {
                let w = &walls[i];
                let p = if e == 1 { w.end } else { w.begin };
                let close = |q: (f64, f64)| (q.0 - p.0) * (q.0 - p.0) + (q.1 - p.1) * (q.1 - p.1) < MEET * MEET;
                let mut near: Vec<(usize, At)> = Vec::new();
                for b in &boxes {
                    if b.x0 > p.0 {
                        break;
                    }
                    if b.i == i || b.x1 < p.0 || b.y0 > p.1 || b.y1 < p.1 {
                        continue;
                    }
                    let o = &walls[b.i];
                    if close(o.begin) || close(o.end) {
                        if !o.leans {
                            near.push((b.i, if close(o.begin) { At::Begin } else { At::End }));
                        }
                    } else {
                        let (dx, dy) = (o.end.0 - o.begin.0, o.end.1 - o.begin.1);
                        let l = (dx * dx + dy * dy).sqrt();
                        let t = ((p.0 - o.begin.0) * dx + (p.1 - o.begin.1) * dy) / l;
                        let q = ((p.1 - o.begin.1) * dx - (p.0 - o.begin.0) * dy) / l;
                        if t > 0.0 && t < l && q.abs() < MEET {
                            near.push((b.i, At::Through));
                        }
                    }
                }
                if near.is_empty() {
                    continue;
                }
                near.push((i, if e == 1 { At::End } else { At::Begin }));
                near.sort_by_key(|n| n.0);
                // the ends laid along a wall that joins before them, at some height they share
                let mut all: Vec<Arm> = Vec::new();
                for &(k, at) in &near {
                    all.extend(arms_at(&walls[k], k, at, p));
                }
                let meet = |a: &Arm, b: &Arm| walls[a.wall].bottom < walls[b.wall].top - EPS && walls[b.wall].bottom < walls[a.wall].top - EPS;
                let laid: Vec<usize> = all
                    .iter()
                    .filter(|a| !a.through && all.iter().any(|b| b.wall != a.wall && same_way(a, b) && meet(a, b) && (b.through || first(b, a, walls) == Ordering::Less)))
                    .map(|a| a.wall)
                    .collect();
                // the heights its neighbours start and stop at, but for a sliver
                let mut levels = vec![w.bottom, w.top];
                for n in &near {
                    for z in [walls[n.0].bottom, walls[n.0].top] {
                        if z - w.bottom > SLIVER && w.top - z > SLIVER {
                            levels.push(z);
                        }
                    }
                }
                levels.sort_by(f64::total_cmp);
                let mut cuts: Vec<JointCut> = Vec::new();
                let mut from = levels[0];
                for &to in &levels {
                    if to == from || (to - from < SLIVER && to != w.top) {
                        continue;
                    }
                    let mid = (from + to) / 2.0;
                    let mut arms: Vec<Arm> = Vec::new();
                    for &(k, at) in &near {
                        let o = &walls[k];
                        if o.bottom >= mid || o.top <= mid {
                            continue;
                        }
                        arms.extend(arms_at(o, k, at, p));
                    }
                    join(&mut arms, walls, &laid);
                    let Some(me) = arms.iter().find(|a| a.wall == i && !a.through) else { continue };
                    // at its end the arm's left is the wall's right
                    let (left, right) = if e == 1 { (me.tr, me.tl) } else { (me.tl, me.tr) };
                    match cuts.last_mut() {
                        Some(last) if (last.left - left).abs() < EPS && (last.right - right).abs() < EPS => last.top = to,
                        _ => cuts.push(JointCut { bottom: from, top: to, left, right }),
                    }
                    from = to;
                }
                if cuts.iter().all(|c| c.left.abs() < EPS && c.right.abs() < EPS) {
                    cuts.clear();
                }
                out[i][e] = cuts;
            }
        }
    }
    out
}

// ---- wallEnds.ts (vwx/src/wallEnds.ts): a wall's ends as its solid takes them ----

const SQUARE: JointCut = JointCut { bottom: f64::NEG_INFINITY, top: f64::INFINITY, left: 0.0, right: 0.0 };

/// An end's cuts with the lowest and the highest running on (whole).
fn whole(cuts: &[JointCut]) -> Vec<JointCut> {
    if cuts.is_empty() {
        return vec![SQUARE];
    }
    let n = cuts.len();
    cuts.iter()
        .enumerate()
        .map(|(i, c)| JointCut { bottom: if i > 0 { c.bottom } else { f64::NEG_INFINITY }, top: if i + 1 < n { c.top } else { f64::INFINITY }, ..*c })
        .collect()
}

/// Whether something of both faces is left between the two ends at every height (endsFit).
pub fn ends_fit(length: f64, ends: &Joint) -> bool {
    let (starts, stops) = (whole(&ends[0]), whole(&ends[1]));
    starts.iter().all(|s| {
        stops.iter().all(|e| js::min(s.top, e.top) - js::max(s.bottom, e.bottom) <= EPS || (length - s.left - e.left > 1.0 && length - s.right - e.right > 1.0))
    })
}

/// Where the lines across the wall at a step's two corners cross: along the wall and up, and across it from its right face (0) to its left (1).
#[derive(Clone, Copy, PartialEq)]
pub struct Over {
    pub x: f64,
    pub y: f64,
    pub across: f64,
}

/// A wall's elevation (its rectangle) as each of its faces has it, corner for corner (cutFaces of one ring).
pub struct CutRing {
    pub left: Vec<(f64, f64)>,
    pub right: Vec<(f64, f64)>,
    pub over: Vec<Option<Over>>,
}

pub fn cut_face(ring: &[(f64, f64)], length: f64, ends: &Joint) -> CutRing {
    let side_of = |p: (f64, f64)| -> Option<usize> {
        if p.0.abs() < EPS {
            Some(0)
        } else if (p.0 - length).abs() < EPS {
            Some(1)
        } else {
            None
        }
    };
    let same = |a: (f64, f64), b: (f64, f64)| (a.0 - b.0).abs() < EPS && (a.1 - b.1).abs() < EPS;
    let (mut left, mut right): (Vec<(f64, f64)>, Vec<(f64, f64)>) = (Vec::new(), Vec::new());
    let push = |left: &mut Vec<(f64, f64)>, right: &mut Vec<(f64, f64)>, l: (f64, f64), r: (f64, f64)| {
        if let (Some(&a), Some(&b)) = (left.last(), right.last()) {
            if same(a, l) && same(b, r) {
                return;
            }
        }
        left.push(l);
        right.push(r);
    };
    let at = |e: usize, c: &JointCut, z: f64| if e == 1 { ((length - c.left, z), (length - c.right, z)) } else { ((c.left, z), (c.right, z)) };
    let n = ring.len();
    for (i, &p) in ring.iter().enumerate() {
        let (q, before) = (ring[(i + 1) % n], ring[(i + n - 1) % n]);
        let Some(e) = side_of(p) else {
            push(&mut left, &mut right, p, p);
            continue;
        };
        if side_of(q) == Some(e) && (q.1 - p.1).abs() > EPS {
            let (lo, hi) = (js::min(p.1, q.1), js::max(p.1, q.1));
            let mut cuts: Vec<JointCut> = whole(&ends[e]).into_iter().filter(|c| c.top > lo + EPS && c.bottom < hi - EPS).collect();
            let up = q.1 > p.1;
            if !up {
                cuts.reverse();
            }
            for c in &cuts {
                let (a, b) = (js::max(lo, c.bottom), js::min(hi, c.top));
                let (l, r) = at(e, c, if up { a } else { b });
                push(&mut left, &mut right, l, r);
                let (l, r) = at(e, c, if up { b } else { a });
                push(&mut left, &mut right, l, r);
            }
        } else if !(side_of(before) == Some(e) && (before.1 - p.1).abs() > EPS) {
            let c = whole(&ends[e]).into_iter().find(|c| p.1 <= c.top + EPS).unwrap_or(SQUARE);
            let (l, r) = at(e, &c, p.1);
            push(&mut left, &mut right, l, r);
        }
    }
    let n = left.len();
    if n > 1 && same(left[0], left[n - 1]) && same(right[0], right[n - 1]) {
        left.pop();
        right.pop();
    }
    let n = left.len();
    let mut over: Vec<Option<Over>> = vec![None; n];
    for i in 0..n {
        let j = (i + 1) % n;
        let (a, b) = (left[j].0 - left[i].0, right[j].0 - right[i].0);
        if (left[j].1 - left[i].1).abs() > EPS || !(a * b < 0.0) {
            continue;
        }
        let across = b / (b - a);
        let o = Some(Over { x: right[i].0 + across * (left[i].0 - right[i].0), y: left[i].1, across });
        over[i] = o;
        over[j] = o;
    }
    CutRing { left, right, over }
}
