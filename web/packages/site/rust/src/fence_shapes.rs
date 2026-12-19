//! fenceShapes.ts's fence, step for step (the same float operations in the same order, Math.round as js::round, the
//! trigonometry and Math.hypot through js::, so the same values to the bit): op 701 fence. The path crosses as a flat list
//! of x, y pairs, the options as one flat list of numbers in the order fenceShapes.ts's fenceOpts writes them (enums as
//! small integers, booleans as 0 or 1). The offset of the line is geom's offsetPolyline, copied here as geom's Rust has it.
//!
//! The result is `[1, message]` when the fence can't be drawn as set, or `[0, postCount, line, hidden, infill, rails,
//! posts]` otherwise: each drawing is `[outlineFlat, outlineLengths, lineFlat, lineLengths, circleTriples]`, the line is
//! `[flat, lengths]`, a flat list of x, y pairs and the number of points in each polyline.

use rodeo_format::js;
use rodeo_format::Value;
use std::f64::consts::PI;

/// fenceShapes.ts's EPS, and geom's (offsetPolyline and dist's) EPS
const EPS: f64 = 1e-6;
const GEOM_EPS: f64 = 1e-9;
/// most posts and infill boards one fence draws
const MAX_FENCE_POSTS: f64 = 2000.0;
const MAX_FENCE_BOARDS: f64 = 10000.0;

#[derive(Clone, Copy, Debug)]
struct P {
    x: f64,
    y: f64,
}

fn add(a: P, b: P, k: f64) -> P {
    P { x: a.x + b.x * k, y: a.y + b.y * k }
}

fn sub(a: P, b: P) -> P {
    P { x: a.x - b.x, y: a.y - b.y }
}

fn scale_by(a: P, k: f64) -> P {
    P { x: a.x * k, y: a.y * k }
}

fn cross(a: P, b: P) -> f64 {
    a.x * b.y - a.y * b.x
}

fn dot(a: P, b: P) -> f64 {
    a.x * b.x + a.y * b.y
}

/// geom's dist: Math.hypot of the difference
fn dist(a: P, b: P) -> f64 {
    js::hypot(&[a.x - b.x, a.y - b.y])
}

fn normalized(v: P) -> P {
    let len = js::hypot(&[v.x, v.y]);
    if len > GEOM_EPS {
        scale_by(v, 1.0 / len)
    } else {
        P { x: 0.0, y: 0.0 }
    }
}

fn unit_vector(a: P, b: P) -> P {
    normalized(sub(b, a))
}

fn intersect_lines(p: P, pd: P, q: P, qd: P) -> Option<P> {
    let den = cross(pd, qd);
    let scale = js::hypot(&[pd.x, pd.y]) * js::hypot(&[qd.x, qd.y]);
    if !(den.abs() > 1e-12 * scale) {
        return None;
    }
    let s = cross(sub(q, p), qd) / den;
    Some(add(p, pd, s))
}

/// geom's offsetPolyline (geom.rs offset_polyline, which mirrors geom.ts): None when the offset folds the line.
fn offset_polyline(pts: &[P], closed: bool, d: f64) -> Option<Vec<P>> {
    if !d.is_finite() {
        return None;
    }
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
    let start = |e: usize| -> P { add(src[e], normals[e], d) };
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
            (Some(ie), None) => out.push(add(src[i], normals[ie], d)),
            (Some(ie), Some(oe)) => out.push(intersect_lines(start(ie), dirs[ie], start(oe), dirs[oe]).unwrap_or_else(|| start(oe))),
            (None, None) => return None,
        }
    }
    for e in 0..edges {
        let a = out[e];
        let b = out[(e + 1) % n];
        if dist(a, b) <= GEOM_EPS || dot(sub(b, a), dirs[e]) <= 0.0 {
            return None;
        }
    }
    Some(out)
}

/// the options, read from the flat list (fenceShapes.ts's fenceOpts writes them in this order)
struct Opts {
    draw: u32,
    offset: f64,
    face_left: bool,
    start_post: bool,
    end_post: bool,
    corner: u32,
    fixed: bool,
    distance: f64,
    post_round: bool,
    post_width: f64,
    post_depth: f64,
    footer: u32,
    footer_width: f64,
    footer_depth: f64,
    drainage: f64,
    rails: f64,
    rail_width: f64,
    continuous_rail: bool,
    rail_offset: u32,
    rail_custom: f64,
    switch_sides: bool,
    rail_extend: f64,
    infill: u32,
    continuous_infill: bool,
    infill_offset: f64,
    infill_width: f64,
    infill_thickness: f64,
    infill_spacing: f64,
    diagonal: f64,
    gravel_board: bool,
    gravel_thickness: f64,
}

fn opts_of(n: &[f64]) -> Result<Opts, String> {
    if n.len() != 31 {
        return Err("the fence's options come as 31 numbers".into());
    }
    let b = |i: usize| n[i] != 0.0;
    Ok(Opts {
        draw: n[0] as u32,
        offset: n[1],
        face_left: n[2] == 0.0,
        start_post: b(3),
        end_post: b(4),
        corner: n[5] as u32,
        fixed: n[6] == 0.0,
        distance: n[7],
        post_round: n[8] == 1.0,
        post_width: n[9],
        post_depth: n[10],
        footer: n[11] as u32,
        footer_width: n[12],
        footer_depth: n[13],
        drainage: n[14],
        rails: n[15],
        rail_width: n[16],
        continuous_rail: b(17),
        rail_offset: n[18] as u32,
        rail_custom: n[19],
        switch_sides: b(20),
        rail_extend: n[21],
        infill: n[22] as u32,
        continuous_infill: b(23),
        infill_offset: n[24],
        infill_width: n[25],
        infill_thickness: n[26],
        infill_spacing: n[27],
        diagonal: n[28],
        gravel_board: b(29),
        gravel_thickness: n[30],
    })
}

/// A drawing: closed outlines, open lines and circles (centre and radius).
#[derive(Default)]
struct Drawing {
    outlines: Vec<Vec<P>>,
    lines: Vec<Vec<P>>,
    circles: Vec<(P, f64)>,
}

/// A rectangle `along` long and `across` wide centred on `p`, its length along `u`.
fn box_pts(p: P, u: P, along: f64, across: f64) -> Vec<P> {
    let n = P { x: -u.y, y: u.x };
    let a = along / 2.0;
    let b = across / 2.0;
    vec![
        add(add(p, u, -a), n, -b),
        add(add(p, u, a), n, -b),
        add(add(p, u, a), n, b),
        add(add(p, u, -a), n, b),
    ]
}

#[derive(Clone, Copy)]
struct Segment {
    a: P,
    len: f64,
    u: P,
    f: P,
}

#[derive(Clone, Copy)]
struct Post {
    s: f64,
    u: P,
    stands: bool,
}

#[derive(Clone, Copy)]
struct Bay {
    sg: Segment,
    s0: f64,
    s1: f64,
    post0: bool,
    post1: bool,
}

#[derive(Clone, Copy)]
struct Stretch {
    sg: Segment,
    s0: f64,
    s1: f64,
}

/// one segment's end pair, for a band: the band `width` wide along the stretch [s0, s1], `c` toward the front
fn band(sg: Segment, s0: f64, s1: f64, c: f64, width: f64) -> Vec<P> {
    box_pts(add(add(sg.a, sg.u, (s0 + s1) / 2.0), sg.f, c), sg.u, s1 - s0, width)
}

/// A band `width` wide along the whole fence, `c` toward the front of its line; None where it folds.
fn whole(f: &Opts, line: &[P], closed: bool, c: f64, width: f64) -> Option<Drawing> {
    let left = (if f.face_left { 1.0 } else { -1.0 }) * c;
    let near = offset_polyline(line, closed, left - width / 2.0)?;
    let mut far = offset_polyline(line, closed, left + width / 2.0)?;
    if closed {
        let mut n1 = near.clone();
        n1.push(near[0]);
        far.push(far[0]);
        return Some(Drawing { outlines: vec![], lines: vec![n1, far], circles: vec![] });
    }
    let mut o = near.clone();
    far.reverse();
    o.extend(far);
    Some(Drawing { outlines: vec![o], lines: vec![], circles: vec![] })
}

fn error(msg: &str) -> Value {
    Value::Arr(vec![Value::Num(1.0), Value::Str(msg.to_string())])
}

fn pts_flat(pts: &[P]) -> Vec<f64> {
    let mut out = Vec::with_capacity(pts.len() * 2);
    for p in pts {
        out.push(p.x);
        out.push(p.y);
    }
    out
}

fn drawing_value(d: &Drawing) -> Value {
    let mut o_flat = Vec::new();
    let mut o_lens = Vec::new();
    for o in &d.outlines {
        o_flat.extend(pts_flat(o));
        o_lens.push(o.len() as f64);
    }
    let mut l_flat = Vec::new();
    let mut l_lens = Vec::new();
    for l in &d.lines {
        l_flat.extend(pts_flat(l));
        l_lens.push(l.len() as f64);
    }
    let mut circles = Vec::with_capacity(d.circles.len() * 3);
    for (c, r) in &d.circles {
        circles.push(c.x);
        circles.push(c.y);
        circles.push(*r);
    }
    Value::Arr(vec![Value::F64s(o_flat), Value::Nums(o_lens), Value::F64s(l_flat), Value::Nums(l_lens), Value::F64s(circles)])
}

fn line_value(lines: &[Vec<P>]) -> Value {
    let mut flat = Vec::new();
    let mut lens = Vec::new();
    for l in lines {
        flat.extend(pts_flat(l));
        lens.push(l.len() as f64);
    }
    Value::Arr(vec![Value::F64s(flat), Value::Nums(lens)])
}

/// fence(path, closed, f): the plan, or the message the TypeScript returns instead (the validation is done there).
pub fn fence(path: &[P], closed: bool, f: &Opts) -> Value {
    let line = match offset_polyline(path, closed, -f.offset) {
        Some(l) if l.len() >= 2 => l,
        _ => return error("The offset from the path folds the fence back on itself: draw a longer path or set a smaller offset."),
    };
    let n = line.len();
    let mut segs: Vec<Segment> = Vec::new();
    let edges = if closed { n } else { n - 1 };
    for i in 0..edges {
        let a = line[i];
        let b = line[(i + 1) % n];
        let len = dist(a, b);
        if !(len > EPS) {
            continue;
        }
        let u = P { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
        let fr = if f.face_left { P { x: -u.y, y: u.x } } else { P { x: u.y, y: -u.x } };
        segs.push(Segment { a, len, u, f: fr });
    }
    if segs.is_empty() {
        return error("Draw a fence longer than 0.");
    }
    let mut hidden = Drawing::default();
    let mut infill = Drawing::default();
    let mut rails = Drawing::default();
    let mut posts_d = Drawing::default();
    let mut plan_line: Vec<Vec<P>> = Vec::new();
    let mut post_count = 0.0_f64;
    let closed_line = |line: &[P]| -> Vec<P> {
        if closed {
            let mut v = line.to_vec();
            v.push(line[0]);
            v
        } else {
            line.to_vec()
        }
    };
    if f.draw == 0 {
        plan_line.push(closed_line(&line));
        return plan_value(post_count, &plan_line, &hidden, &infill, &rails, &posts_d);
    }

    let along = f.post_width;
    let across = if f.post_round { f.post_width } else { f.post_depth };
    let panel = f.draw == 3 && f.infill == 1;
    let step = if panel { f.infill_width + along } else { f.distance };
    let nseg = segs.len();
    let corner = |i: usize| -> P {
        let prev = segs[(i + nseg - 1) % nseg].u;
        let next = segs[i % nseg].u;
        if f.corner == 0 {
            return prev;
        }
        if f.corner == 1 {
            return next;
        }
        let bis = P { x: prev.x + next.x, y: prev.y + next.y };
        let l = js::hypot(&[bis.x, bis.y]);
        if l > EPS {
            P { x: bis.x / l, y: bis.y / l }
        } else {
            next
        }
    };
    let mut posts: Vec<Vec<Post>> = Vec::with_capacity(nseg);
    let mut count = 0.0_f64;
    for (i, sg) in segs.iter().enumerate() {
        let first = i == 0 && !closed;
        let last = i == nseg - 1 && !closed;
        let mut row = vec![Post { s: 0.0, u: if first { sg.u } else { corner(i) }, stands: if first { f.start_post } else { true } }];
        let bays = if panel || f.fixed { ((sg.len / step) - EPS).ceil() } else { js::round(sg.len / step).max(1.0) };
        count += bays;
        if count > MAX_FENCE_POSTS {
            return error("A fence draws at most 2000 posts: set a wider spacing or draw a shorter fence.");
        }
        let mut k = 1.0_f64;
        while k < bays {
            let s = if panel || f.fixed { step * k } else { (sg.len * k) / bays };
            row.push(Post { s, u: sg.u, stands: true });
            k += 1.0;
        }
        row.push(Post { s: sg.len, u: if last { sg.u } else { corner(i + 1) }, stands: if last { f.end_post } else { true } });
        posts.push(row);
    }

    // posts: each corner once (the next segment's first)
    for (i, row) in posts.iter().enumerate() {
        for (k, p) in row.iter().enumerate() {
            if !p.stands || (k == row.len() - 1 && (closed || i < nseg - 1)) {
                continue;
            }
            let at = add(segs[i].a, segs[i].u, p.s);
            post_count += 1.0;
            let round = f.draw == 2 || (f.draw == 3 && f.post_round);
            if round {
                posts_d.circles.push((at, f.post_width / 2.0));
            } else {
                posts_d.outlines.push(box_pts(at, p.u, along, if f.draw == 1 { along } else { across }));
            }
            if f.draw != 3 || f.footer == 0 {
                continue;
            }
            let grows: &[f64] = if f.drainage > 0.0 { &[0.0, f.drainage] } else { &[0.0] };
            for &grow in grows {
                if f.footer == 2 {
                    hidden.circles.push((at, f.footer_width / 2.0 + grow));
                } else {
                    hidden.outlines.push(box_pts(at, p.u, f.footer_width + 2.0 * grow, f.footer_depth + 2.0 * grow));
                }
            }
        }
    }
    if f.draw != 3 {
        plan_line.push(closed_line(&line));
        return plan_value(post_count, &plan_line, &hidden, &infill, &rails, &posts_d);
    }

    // the rails' centre toward the front of the posts' centre
    let rail_at = match f.rail_offset {
        1 => across / 2.0 - f.rail_width / 2.0,
        2 => f.rail_width / 2.0 - across / 2.0,
        3 => across / 2.0 + f.rail_width / 2.0,
        4 => f.rail_custom,
        _ => 0.0,
    };
    let reach = if f.rail_offset == 3 { 0.0 } else { along / 2.0 };
    let mut bays: Vec<Bay> = Vec::new();
    for (i, row) in posts.iter().enumerate() {
        for k in 1..row.len() {
            bays.push(Bay { sg: segs[i], s0: row[k - 1].s, s1: row[k].s, post0: row[k - 1].stands, post1: row[k].stands });
        }
    }

    if f.rails > 0.0 {
        if f.continuous_rail {
            let d = match whole(f, &line, closed, rail_at, f.rail_width) {
                Some(d) => d,
                None => return error("The rails are too wide for the fence's corners: set narrower rails."),
            };
            rails.outlines.extend(d.outlines);
            rails.lines.extend(d.lines);
        } else {
            for (j, b) in bays.iter().enumerate() {
                let c = if f.switch_sides && j % 2 == 1 { -rail_at } else { rail_at };
                let ext = f.rail_extend > 0.0;
                let cut = if ext { -reach - f.rail_extend } else { reach };
                let s0 = b.s0 + if b.post0 { cut } else { 0.0 };
                let s1 = b.s1 - if b.post1 { cut } else { 0.0 };
                if s1 - s0 > EPS {
                    rails.outlines.push(band(b.sg, s0, s1, c, f.rail_width));
                }
            }
        }
    }

    // the infill on the rails' front (centred on the posts for a panel), between the posts' faces
    let rail_front = if f.rails > 0.0 { rail_at + f.rail_width / 2.0 } else { across / 2.0 };
    let infill_at = (if f.infill == 1 { 0.0 } else { rail_front + f.infill_thickness / 2.0 }) + f.infill_offset;
    let stretches: Vec<Stretch> = if f.continuous_infill && f.infill != 1 {
        segs.iter().map(|sg| Stretch { sg: *sg, s0: 0.0, s1: sg.len }).collect()
    } else {
        bays.iter()
            .map(|b| Stretch {
                sg: b.sg,
                s0: b.s0 + if b.post0 { along / 2.0 } else { 0.0 },
                s1: b.s1 - if b.post1 { along / 2.0 } else { 0.0 },
            })
            .collect()
    };
    if f.infill == 3 && f.continuous_infill {
        let d = match whole(f, &line, closed, infill_at, f.infill_thickness) {
            Some(d) => d,
            None => return error("The infill is too thick for the fence's corners: set thinner boards."),
        };
        infill.outlines.extend(d.outlines);
        infill.lines.extend(d.lines);
    } else if f.infill == 3 || f.infill == 1 {
        for s in &stretches {
            if s.s1 - s.s0 > EPS {
                infill.outlines.push(band(s.sg, s.s0, s.s1, infill_at, f.infill_thickness));
            }
        }
    } else if f.infill == 2 {
        let turn = (f.diagonal * PI) / 180.0;
        let mut boards = 0.0_f64;
        for s in &stretches {
            let len = s.s1 - s.s0;
            if !(len > EPS) {
                continue;
            }
            let k = js::round(len / f.infill_spacing).max(1.0);
            boards += k;
            if boards > MAX_FENCE_BOARDS {
                return error("A fence draws at most 10000 boards: set a wider board spacing.");
            }
            let u = P {
                x: s.sg.u.x * js::cos(turn) - s.sg.u.y * js::sin(turn),
                y: s.sg.u.x * js::sin(turn) + s.sg.u.y * js::cos(turn),
            };
            let mut j = 0.0_f64;
            while j < k {
                let along_at = s.s0 + (len * (j + 0.5)) / k;
                infill.outlines.push(box_pts(add(add(s.sg.a, s.sg.u, along_at), s.sg.f, infill_at), u, f.infill_width, f.infill_thickness));
                j += 1.0;
            }
        }
    }
    if f.gravel_board {
        for b in &bays {
            let s0 = b.s0 + if b.post0 { along / 2.0 } else { 0.0 };
            let s1 = b.s1 - if b.post1 { along / 2.0 } else { 0.0 };
            if s1 - s0 > EPS {
                infill.outlines.push(band(b.sg, s0, s1, 0.0, f.gravel_thickness));
            }
        }
    }
    plan_value(post_count, &plan_line, &hidden, &infill, &rails, &posts_d)
}

fn plan_value(post_count: f64, line: &[Vec<P>], hidden: &Drawing, infill: &Drawing, rails: &Drawing, posts: &Drawing) -> Value {
    Value::Arr(vec![
        Value::Num(0.0),
        Value::Num(post_count),
        line_value(line),
        drawing_value(hidden),
        drawing_value(infill),
        drawing_value(rails),
        drawing_value(posts),
    ])
}

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => {
            let path = match input.at(0) {
                Value::F64s(f) => f,
                _ => return Err("the path must be a Float64Array".into()),
            };
            if path.len() % 2 != 0 {
                return Err("the path comes in pairs".into());
            }
            if path.iter().any(|v| !v.is_finite()) {
                return Err("a fence point is not finite".into());
            }
            let pts: Vec<P> = path.chunks_exact(2).map(|c| P { x: c[0], y: c[1] }).collect();
            let closed = input.at(1).as_f64().ok_or("closed is a number")? != 0.0;
            let nums = input.at(2).nums().ok_or("the options are a number list")?;
            if !nums.iter().all(|v| v.is_finite()) {
                return Err("a fence option is not finite".into());
            }
            let opts = opts_of(&nums)?;
            Ok(fence(&pts, closed, &opts))
        }
        _ => Err(format!("no fence operation {own}")),
    }
}
