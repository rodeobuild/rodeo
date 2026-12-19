//! railingShapes.ts's railing, step for step (the same float operations in the same order as the TypeScript): op 901
//! railing(path, closed, rail). The path is one flat Float64Array of (x, y) pairs; the rail is the object the TypeScript
//! takes. The whole plan (the infill, the top rail, the posts) is built in one call and comes back as flat lists:
//! for each drawing its outlines and lines as a list of point counts plus one flat list of (x, y) pairs, and its circles
//! as one flat list of (x, y, radius) triples. A refusal comes back as the TypeScript's message string. Input the
//! TypeScript would read differently (a field that is not a number, a boolean or a name it does not know) is handed to
//! the TypeScript.
//!
//! The offset (geom's offsetPolyline) is copied from geom's Rust, the same functions in the same order.

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};
use std::cmp::Ordering;
use std::f64::consts::PI;

/** railingShapes.ts MAX_POSTS and MAX_BARS, and the EPS of its own */
const MAX_POSTS: usize = 1000;
const MAX_BARS: usize = 5000;
const EPS: f64 = 1e-6;
/** points round a round post or bar (ROUND_STEPS) */
const ROUND_STEPS: usize = 24;

/** geom's EPS, used by its offset and its normalised vectors */
const GEOM_EPS: f64 = 1e-9;

#[derive(Clone, Copy, Debug)]
pub(crate) struct P {
    pub(crate) x: f64,
    pub(crate) y: f64,
}

fn add(a: P, b: P, k: f64) -> P {
    P { x: a.x + b.x * k, y: a.y + b.y * k }
}

/// geom's dist: Math.hypot of the difference.
pub(crate) fn dist(a: P, b: P) -> f64 {
    js::hypot(&[a.x - b.x, a.y - b.y])
}

/// railingShapes' unit: the unit direction from a to b, or (1, 0) when they meet.
fn unit(a: P, b: P) -> P {
    let l = dist(a, b);
    if l > 0.0 {
        P { x: (b.x - a.x) / l, y: (b.y - a.y) / l }
    } else {
        P { x: 1.0, y: 0.0 }
    }
}

// ---- geom's offset (copied from geom's Rust, geom.rs: sub, add, scale_by, dot, normalized, unit_vector,
// intersect_lines, offset_polyline)

fn g_sub(a: P, b: P) -> P {
    P { x: a.x - b.x, y: a.y - b.y }
}

fn g_add(a: P, b: P) -> P {
    P { x: a.x + b.x, y: a.y + b.y }
}

fn scale_by(a: P, k: f64) -> P {
    P { x: a.x * k, y: a.y * k }
}

fn dot(a: P, b: P) -> f64 {
    a.x * b.x + a.y * b.y
}

fn cross(a: P, b: P) -> f64 {
    a.x * b.y - a.y * b.x
}

fn normalized(v: P) -> P {
    let len = js::hypot(&[v.x, v.y]);
    if len > GEOM_EPS {
        scale_by(v, 1.0 / len)
    } else {
        P { x: 0.0, y: 0.0 }
    }
}

pub(crate) fn unit_vector(a: P, b: P) -> P {
    normalized(g_sub(b, a))
}

pub(crate) fn intersect_lines(p: P, pd: P, q: P, qd: P) -> Option<P> {
    let den = cross(pd, qd);
    let scale = js::hypot(&[pd.x, pd.y]) * js::hypot(&[qd.x, qd.y]);
    if !(den.abs() > 1e-12 * scale) {
        return None;
    }
    let s = cross(g_sub(q, p), qd) / den;
    Some(g_add(p, scale_by(pd, s)))
}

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
    let start = |e: usize| -> P { g_add(src[e], scale_by(normals[e], d)) };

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
            (Some(ie), None) => out.push(g_add(src[i], scale_by(normals[ie], d))),
            (Some(ie), Some(oe)) => out.push(intersect_lines(start(ie), dirs[ie], start(oe), dirs[oe]).unwrap_or_else(|| start(oe))),
            (None, None) => return None,
        }
    }

    // an offset edge that turns back on itself or shrinks to nothing means the offset has collapsed
    for e in 0..edges {
        let a = out[e];
        let b = out[(e + 1) % n];
        if dist(a, b) <= GEOM_EPS || dot(g_sub(b, a), dirs[e]) <= 0.0 {
            return None;
        }
    }
    Some(out)
}

// ---- the railing

#[derive(Clone, Copy, PartialEq)]
enum PostProfile {
    Round,
    Rect,
    Octagon,
}

#[derive(Clone, Copy, PartialEq)]
enum CornerPosts {
    None,
    One,
    Two,
}

#[derive(Clone, Copy, PartialEq)]
enum Arrangement {
    Approximate,
    Fixed,
    Number,
}

#[derive(Clone, Copy, PartialEq)]
enum Infill {
    None,
    Vertical,
    Horizontal,
    Panel,
}

#[derive(Clone, Copy, PartialEq)]
enum BarProfile {
    Round,
    Rect,
}

/** The railing's fields as the TypeScript reads them (railingShapes.ts's Railing). */
struct Rail {
    offset: f64,
    top_rail: bool,
    rail_width: f64,
    rail_ends_at_post: bool,
    posts: bool,
    show_posts: bool,
    post_profile: PostProfile,
    post_width: f64,
    post_depth: f64,
    start_post: bool,
    start_distance: f64,
    end_post: bool,
    end_distance: f64,
    corner_posts: CornerPosts,
    corner_distance: f64,
    arrangement: Arrangement,
    spacing: f64,
    count: f64,
    infill: Infill,
    bar_profile: BarProfile,
    bar_size: f64,
    bar_spacing: f64,
    panel_thickness: f64,
}

/** A drawing as the TypeScript builds it: outlines and lines of points, circles of a centre and a radius. */
#[derive(Default)]
struct Drawing {
    outlines: Vec<Vec<P>>,
    lines: Vec<Vec<P>>,
    circles: Vec<(P, f64)>,
}

/** The railing's plan: the infill, the top rail and the posts, bottom first. */
struct Plan {
    infill: Drawing,
    rail: Drawing,
    posts: Drawing,
    post_count: usize,
}

/** The run along the railing's line (a closed one twice round). */
struct Run {
    pts: Vec<P>,
    cum: Vec<f64>,
    length: f64,
    closed: bool,
}

fn run(line: &[P], closed: bool) -> Run {
    let mut pts: Vec<P> = Vec::with_capacity(line.len() * 2 + 1);
    if closed {
        pts.extend_from_slice(line);
        pts.push(line[0]);
        pts.extend_from_slice(&line[1..]);
        pts.push(line[0]);
    } else {
        pts.extend_from_slice(line);
    }
    let mut cum: Vec<f64> = vec![0.0];
    for i in 1..pts.len() {
        let prev = cum[i - 1];
        cum.push(prev + dist(pts[i - 1], pts[i]));
    }
    let length = if closed { cum[line.len()] } else { cum[cum.len() - 1] };
    Run { pts, cum, length, closed }
}

/** The point s along the run and the way it runs there. */
fn point_at(r: &Run, s: f64) -> (P, P) {
    let mut i = 0usize;
    while i + 2 < r.pts.len() && r.cum[i + 1] < s {
        i += 1;
    }
    let a = r.pts[i];
    let b = r.pts[i + 1];
    let u = unit(a, b);
    (add(a, u, s - r.cum[i]), u)
}

/** The stretch of the run from s0 to s1, its corners included. */
fn stretch(r: &Run, s0: f64, s1: f64) -> Vec<P> {
    let mut out = vec![point_at(r, s0).0];
    for i in 0..r.pts.len() {
        if r.cum[i] > s0 + EPS && r.cum[i] < s1 - EPS {
            out.push(r.pts[i]);
        }
    }
    out.push(point_at(r, s1).0);
    out
}

/** A band `width` wide centred on an open path, as one outline; None where it folds. */
fn band(path: &[P], width: f64) -> Option<Vec<P>> {
    let left = offset_polyline(path, false, width / 2.0);
    let right = offset_polyline(path, false, -width / 2.0);
    match (left, right) {
        (Some(l), Some(mut r)) => {
            r.reverse();
            let mut out = l;
            out.extend(r);
            Some(out)
        }
        _ => None,
    }
}

/** A post's or bar's outline at p, u the way the path runs there. */
fn section(profile: PostProfile, width: f64, depth: f64, p: P, u: P) -> Vec<P> {
    let n = P { x: -u.y, y: u.x };
    if profile == PostProfile::Rect {
        let a = depth / 2.0;
        let b = width / 2.0;
        return vec![add(add(p, u, -a), n, -b), add(add(p, u, a), n, -b), add(add(p, u, a), n, b), add(add(p, u, -a), n, b)];
    }
    let octagon = profile == PostProfile::Octagon;
    let sides = if octagon { 8 } else { ROUND_STEPS };
    // an octagon's diameter is across its flats, its flats square to the path
    let r = if octagon { width / 2.0 / js::cos(PI / 8.0) } else { width / 2.0 };
    let turn = js::atan2(u.y, u.x) + if octagon { PI / 8.0 } else { 0.0 };
    (0..sides)
        .map(|k| {
            let t = turn + (2.0 * PI * k as f64) / sides as f64;
            P { x: p.x + r * js::cos(t), y: p.y + r * js::sin(t) }
        })
        .collect()
}

/** A post's place along the run, and the way it faces (a corner's posts square to the corner's bisector). */
#[derive(Clone, Copy)]
struct Post {
    s: f64,
    drawn: bool,
    u: Option<P>,
}

/** Where the drawn posts stand along the run, in order, or why they can't (the TypeScript's message). */
fn place_posts(r: &Run, corners: &[(f64, P)], rail: &Rail) -> Result<Vec<Post>, String> {
    let closed = r.closed;
    let l = r.length;
    // the fixed posts in order along the run (a closed one from its first corner)
    let mut fixed: Vec<Post> = Vec::new();
    let start = if closed { 0.0 } else { rail.start_distance };
    let end = if closed { l } else { l - rail.end_distance };
    if !closed && !(end - start > EPS) {
        return Err("The start and end posts' distances leave no railing between them: draw a longer path or set shorter distances.".into());
    }
    if !closed {
        fixed.push(Post { s: start, drawn: rail.start_post, u: None });
    }
    let two_at = rail.corner_posts == CornerPosts::Two;
    if two_at && !(rail.corner_distance > 0.0) {
        return Err("Two posts at a corner need a distance from the corner more than 0.".into());
    }
    for &(cs, cu) in corners {
        if rail.corner_posts == CornerPosts::One {
            fixed.push(Post { s: cs, drawn: true, u: Some(cu) });
        } else if two_at {
            fixed.push(Post { s: cs - rail.corner_distance, drawn: true, u: None });
            fixed.push(Post { s: cs + rail.corner_distance, drawn: true, u: None });
        }
    }
    if closed && two_at {
        // the first corner's post before it lies at the end of the loop
        let first = fixed.remove(0);
        fixed.push(Post { s: first.s + l, ..first });
    } else if closed && rail.corner_posts == CornerPosts::None {
        fixed.push(Post { s: 0.0, drawn: true, u: None });
    }
    if !closed {
        fixed.push(Post { s: end, drawn: rail.end_post, u: None });
    }
    for i in 1..fixed.len() {
        if !(fixed[i].s - fixed[i - 1].s > EPS) {
            return Err("Posts at the corners overlap each other or the start and end posts: set a shorter corner distance.".into());
        }
    }
    if !closed && (fixed[0].s < -EPS || fixed[fixed.len() - 1].s > l + EPS) {
        return Err("Posts at the corners lie past the path's ends: set a shorter corner distance.".into());
    }

    // the posts between: a closed loop's last stretch runs from its last fixed post round to its first
    let mut stretches: Vec<(f64, f64)> = Vec::new();
    for i in 1..fixed.len() {
        stretches.push((fixed[i - 1].s, fixed[i].s));
    }
    if closed {
        stretches.push((fixed[fixed.len() - 1].s, fixed[0].s + l));
    }
    let mut between: Vec<Post> = Vec::new();
    if rail.arrangement == Arrangement::Number {
        let count = js::round(rail.count);
        if !(count >= if closed { 1.0 } else { 2.0 }) {
            return Err(if closed {
                "Number of Posts must be 1 or more.".into()
            } else {
                "Number of Posts must be 2 or more: the start's and the end's.".to_string()
            });
        }
        if count > MAX_POSTS as f64 {
            return Err(format!("A railing draws at most {MAX_POSTS} posts: set fewer."));
        }
        let steps = if closed { count } else { count - 1.0 };
        let mut k = if closed { 0.0 } else { 1.0 };
        let k_end = if closed { count } else { count - 1.0 };
        while k < k_end {
            between.push(Post { s: start + ((end - start) * k) / steps, drawn: true, u: None });
            k += 1.0;
        }
    } else {
        if !(rail.spacing > 0.0) {
            return Err("Set a post spacing more than 0.".into());
        }
        for &(s0, s1) in &stretches {
            // two posts either side of a corner have no posts between them
            if two_at {
                let mid = (s0 + s1) / 2.0;
                if corners.iter().any(|c| (mid - c.0).abs() < EPS || (mid - c.0 - l).abs() < EPS) {
                    continue;
                }
            }
            let len = s1 - s0;
            let approx = rail.arrangement == Arrangement::Approximate;
            let bays = if approx { js::max(1.0, js::round(len / rail.spacing)) } else { (len / rail.spacing - EPS).ceil() };
            if between.len() as f64 + bays > MAX_POSTS as f64 {
                return Err(format!("A railing draws at most {MAX_POSTS} posts: set a wider spacing."));
            }
            let mut k = 1.0;
            while k < bays {
                let s = s0 + if approx { (len * k) / bays } else { rail.spacing * k };
                between.push(Post { s, drawn: true, u: None });
                k += 1.0;
            }
        }
    }
    // a closed loop's posts once round; posts in one place drawn once
    let mut all: Vec<Post> = fixed
        .iter()
        .chain(between.iter())
        .filter(|p| p.drawn)
        .map(|p| if closed { Post { s: p.s % l, ..*p } } else { *p })
        .collect();
    all.sort_by(|a, b| cmp_num(a.s - b.s));
    let mut kept: Vec<Post> = Vec::with_capacity(all.len());
    for i in 0..all.len() {
        if i == 0 || all[i].s - all[i - 1].s > EPS {
            kept.push(all[i]);
        }
    }
    Ok(kept)
}

/** A JavaScript comparator's sign: NaN counts as equal. */
fn cmp_num(d: f64) -> Ordering {
    if d < 0.0 {
        Ordering::Less
    } else if d > 0.0 {
        Ordering::Greater
    } else {
        Ordering::Equal
    }
}

/** railing(path, closed, rail): the plan, or the refusal the TypeScript returns as a string. */
fn railing(path: &[P], closed: bool, rail: &Rail) -> Result<Plan, String> {
    let line = match offset_polyline(path, closed, rail.offset) {
        Some(line) => line,
        None => return Err("The offset from the path folds the railing back on itself: draw a longer path or set a smaller offset.".into()),
    };
    let r = run(&line, closed);
    let n = line.len();
    // the corners, where they lie along the run and the way their bisector runs
    let mut corners: Vec<(f64, P)> = Vec::new();
    let (lo, hi) = if closed { (0, n) } else { (1, n - 1) };
    for i in lo..hi {
        let prev = line[(i + n - 1) % n];
        let next = line[(i + 1) % n];
        let a = unit(prev, line[i]);
        let b = unit(line[i], next);
        let bis = P { x: a.x + b.x, y: a.y + b.y };
        let l = js::hypot(&[bis.x, bis.y]);
        let u = if l > EPS { P { x: bis.x / l, y: bis.y / l } } else { b };
        corners.push((r.cum[i], u));
    }

    let posts: Vec<Post> = if rail.posts { place_posts(&r, &corners, rail)? } else { Vec::new() };

    let mut posts_d = Drawing::default();
    if rail.posts && rail.show_posts {
        if !(rail.post_width > 0.0) || (rail.post_profile == PostProfile::Rect && !(rail.post_depth > 0.0)) {
            return Err("Set the posts' size more than 0.".into());
        }
        for post in &posts {
            let (at_p, at_u) = point_at(&r, post.s);
            let u = post.u.unwrap_or(at_u);
            if rail.post_profile == PostProfile::Round {
                posts_d.circles.push((at_p, rail.post_width / 2.0));
            } else {
                posts_d.outlines.push(section(rail.post_profile, rail.post_width, rail.post_depth, at_p, u));
            }
        }
    }

    let mut rail_d = Drawing::default();
    if rail.top_rail {
        if !(rail.rail_width > 0.0) {
            return Err("Set the top rail's width more than 0.".into());
        }
        if closed {
            // both edges as lines round the loop, so the area inside isn't filled
            for side in [1.0, -1.0] {
                match offset_polyline(&line, true, side * rail.rail_width / 2.0) {
                    Some(edge) => {
                        let mut closed_edge = edge.clone();
                        closed_edge.push(edge[0]);
                        rail_d.lines.push(closed_edge);
                    }
                    None => return Err("The top rail is too wide for the path's corners: set a narrower rail.".into()),
                }
            }
        } else {
            let ends = if rail.rail_ends_at_post && posts.len() >= 2 {
                [posts[0].s, posts[posts.len() - 1].s]
            } else {
                [0.0, r.length]
            };
            match band(&stretch(&r, ends[0], ends[1]), rail.rail_width) {
                Some(outline) => rail_d.outlines.push(outline),
                None => return Err("The top rail is too wide for the path's corners: set a narrower rail.".into()),
            }
        }
    }

    let mut infill_d = Drawing::default();
    if rail.posts && rail.infill != Infill::None {
        let mut bays: Vec<(f64, f64)> = Vec::new();
        for i in 1..posts.len() {
            bays.push((posts[i - 1].s, posts[i].s));
        }
        if closed && !posts.is_empty() {
            bays.push((posts[posts.len() - 1].s, posts[0].s + r.length));
        }
        if rail.infill == Infill::Panel && !(rail.panel_thickness > 0.0) {
            return Err("Set the panel's thickness more than 0.".into());
        }
        if rail.infill == Infill::Vertical && !(rail.bar_size > 0.0 && rail.bar_spacing > 0.0) {
            return Err("Set the frame bars' size and spacing more than 0.".into());
        }
        let mut bars = 0.0_f64;
        for (s0, s1) in bays {
            if !(s1 - s0 > EPS) {
                continue;
            }
            if rail.infill == Infill::Panel {
                match band(&stretch(&r, s0, s1), rail.panel_thickness) {
                    Some(outline) => infill_d.outlines.push(outline),
                    None => return Err("The panel is too thick for the path's corners: set a thinner panel.".into()),
                }
            } else if rail.infill == Infill::Horizontal {
                infill_d.lines.push(stretch(&r, s0, s1));
            } else {
                let k = ((s1 - s0) / rail.bar_spacing - EPS).ceil();
                bars += k - 1.0;
                if bars > MAX_BARS as f64 {
                    return Err(format!("A railing draws at most {MAX_BARS} frame bars: set a wider bar spacing."));
                }
                let mut j = 1.0;
                while j < k {
                    let (at_p, at_u) = point_at(&r, s0 + ((s1 - s0) * j) / k);
                    if rail.bar_profile == BarProfile::Round {
                        infill_d.circles.push((at_p, rail.bar_size / 2.0));
                    } else {
                        infill_d.outlines.push(section(PostProfile::Rect, rail.bar_size, rail.bar_size, at_p, at_u));
                    }
                    j += 1.0;
                }
            }
        }
    }
    Ok(Plan {
        infill: infill_d,
        rail: rail_d,
        posts: posts_d,
        post_count: if rail.posts { posts.len() } else { 0 },
    })
}

// ---- the wire

/** A number field; anything else is handed to the TypeScript. */
fn num(v: &Value) -> Result<f64, String> {
    match v {
        Value::Num(n) => Ok(*n),
        _ => Err(to_typescript("a railing's number is not a number")),
    }
}

fn flag(v: &Value) -> Result<bool, String> {
    v.as_bool().ok_or_else(|| to_typescript("a railing's flag is not a boolean"))
}

fn name<'a>(v: &'a Value) -> Result<&'a str, String> {
    v.as_str().ok_or_else(|| to_typescript("a railing's name is not a string"))
}

fn read_rail(v: &Value) -> Result<Rail, String> {
    let post_profile = match name(v.get("postProfile"))? {
        "round" => PostProfile::Round,
        "rect" => PostProfile::Rect,
        "octagon" => PostProfile::Octagon,
        _ => return Err(to_typescript("a railing's post profile is not one it draws")),
    };
    let corner_posts = match name(v.get("cornerPosts"))? {
        "none" => CornerPosts::None,
        "one" => CornerPosts::One,
        "two" => CornerPosts::Two,
        _ => return Err(to_typescript("a railing's corner posts are not one it draws")),
    };
    let arrangement = match name(v.get("arrangement"))? {
        "approximate" => Arrangement::Approximate,
        "fixed" => Arrangement::Fixed,
        "number" => Arrangement::Number,
        _ => return Err(to_typescript("a railing's arrangement is not one it draws")),
    };
    let infill = match name(v.get("infill"))? {
        "none" => Infill::None,
        "vertical" => Infill::Vertical,
        "horizontal" => Infill::Horizontal,
        "panel" => Infill::Panel,
        _ => return Err(to_typescript("a railing's infill is not one it draws")),
    };
    let bar_profile = match name(v.get("barProfile"))? {
        "round" => BarProfile::Round,
        "rect" => BarProfile::Rect,
        _ => return Err(to_typescript("a railing's bar profile is not one it draws")),
    };
    Ok(Rail {
        offset: num(v.get("offset"))?,
        top_rail: flag(v.get("topRail"))?,
        rail_width: num(v.get("railWidth"))?,
        rail_ends_at_post: flag(v.get("railEndsAtPost"))?,
        posts: flag(v.get("posts"))?,
        show_posts: flag(v.get("showPosts"))?,
        post_profile,
        post_width: num(v.get("postWidth"))?,
        post_depth: num(v.get("postDepth"))?,
        start_post: flag(v.get("startPost"))?,
        start_distance: num(v.get("startDistance"))?,
        end_post: flag(v.get("endPost"))?,
        end_distance: num(v.get("endDistance"))?,
        corner_posts,
        corner_distance: num(v.get("cornerDistance"))?,
        arrangement,
        spacing: num(v.get("spacing"))?,
        count: num(v.get("count"))?,
        infill,
        bar_profile,
        bar_size: num(v.get("barSize"))?,
        bar_spacing: num(v.get("barSpacing"))?,
        panel_thickness: num(v.get("panelThickness"))?,
    })
}

/** A drawing as flat lists: the point counts of its outlines and of its lines, the points of each, and its circles. */
fn drawing_value(d: &Drawing) -> Value {
    let mut outline_lens: Vec<f64> = Vec::new();
    let mut outline_pts: Vec<f64> = Vec::new();
    for o in &d.outlines {
        outline_lens.push(o.len() as f64);
        for p in o {
            outline_pts.push(p.x);
            outline_pts.push(p.y);
        }
    }
    let mut line_lens: Vec<f64> = Vec::new();
    let mut line_pts: Vec<f64> = Vec::new();
    for l in &d.lines {
        line_lens.push(l.len() as f64);
        for p in l {
            line_pts.push(p.x);
            line_pts.push(p.y);
        }
    }
    let mut circles: Vec<f64> = Vec::with_capacity(d.circles.len() * 3);
    for (c, r) in &d.circles {
        circles.push(c.x);
        circles.push(c.y);
        circles.push(*r);
    }
    Value::from(
        Obj::new()
            .set("outlines", Value::Nums(outline_lens))
            .set("outlinePts", Value::Nums(outline_pts))
            .set("lines", Value::Nums(line_lens))
            .set("linePts", Value::Nums(line_pts))
            .set("circles", Value::Nums(circles)),
    )
}

/** railing(path, closed, rail): the plan as flat lists, or the refusal as a string. */
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // railing(path, closed, rail)
        1 => {
            let flat = input.at(0).nums().ok_or_else(|| to_typescript("the path is a list of numbers"))?;
            if flat.len() % 2 != 0 {
                return Err(to_typescript("the path comes in pairs"));
            }
            let path: Vec<P> = flat.chunks_exact(2).map(|c| P { x: c[0], y: c[1] }).collect();
            let closed = flag(input.at(1))?;
            let rail = read_rail(input.at(2))?;
            match railing(&path, closed, &rail) {
                Err(message) => Ok(Value::Str(message)),
                Ok(plan) => Ok(Value::from(
                    Obj::new()
                        .set("infill", drawing_value(&plan.infill))
                        .set("rail", drawing_value(&plan.rail))
                        .set("posts", drawing_value(&plan.posts))
                        .set("postCount", plan.post_count as f64),
                )),
            }
        }
        _ => Err(format!("no operation {own}")),
    }
}
