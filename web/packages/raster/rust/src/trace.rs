//! ../../src/trace.ts (traceOutlines, traceCentrelines, and the simplifyPath and simplifyRing they call), step for
//! step. Module 10: trace (Modify > Trace Bitmap, and the outlines of text).
//!   1001 traceOutlines(ink, w, h, tol, minArea) -> F64s, see `outlines_wire`
//!   1002 traceCentrelines(ink, w, h, tol, minLength) -> F64s, see `centres_wire`
//! ink is w × h bytes from the top. Rings and centrelines read a byte as ink only when it is exactly 1, and thinning
//! reads any non-zero byte as ink, as trace.ts does (the TypeScript's mask holds 0 and 1, but the same bytes give the
//! same answer either way). Lists of points come back as flat f64s, and the TypeScript rebuilds the objects.

use rodeo_format::js;
use rodeo_format::Value;
use std::collections::HashSet;

#[derive(Clone, Copy, PartialEq, Debug)]
pub struct Pt {
    pub x: f64,
    pub y: f64,
}

/// A patch of ink: its outer ring and the rings of its holes.
pub struct Patch {
    pub outer: Vec<Pt>,
    pub holes: Vec<Vec<Pt>>,
}

// crack directions, turning clockwise on screen: right, down, left, up
const DX: [isize; 4] = [1, 0, -1, 0];
const DY: [isize; 4] = [0, 1, 0, -1];

/// Twice the signed area of a ring; positive when it runs clockwise on screen (y down).
fn area2(ring: &[Pt]) -> f64 {
    let n = ring.len();
    if n == 0 {
        return 0.0;
    }
    let mut a = 0.0;
    let mut j = n - 1;
    for i in 0..n {
        a += ring[j].x * ring[i].y - ring[i].x * ring[j].y;
        j = i;
    }
    a
}

fn inside(p: Pt, ring: &[Pt]) -> bool {
    let n = ring.len();
    if n == 0 {
        return false;
    }
    let mut hit = false;
    let mut j = n - 1;
    for i in 0..n {
        let a = ring[i];
        let b = ring[j];
        if (a.y > p.y) != (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x {
            hit = !hit;
        }
        j = i;
    }
    hit
}

/// Distance from p to the segment ab.
fn seg_dist(p: Pt, a: Pt, b: Pt) -> f64 {
    let dx = b.x - a.x;
    let dy = b.y - a.y;
    let l2 = dx * dx + dy * dy;
    let t = if l2 > 0.0 { js::max(0.0, js::min(1.0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) } else { 0.0 };
    js::hypot2(p.x - a.x - t * dx, p.y - a.y - t * dy)
}

/// Douglas–Peucker: the points of an open path that keep it within `tol` of the original.
pub fn simplify_path(pts: &[Pt], tol: f64) -> Vec<Pt> {
    if pts.len() <= 2 || !(tol > 0.0) {
        return pts.to_vec();
    }
    let n = pts.len();
    let mut keep = vec![false; n];
    keep[0] = true;
    keep[n - 1] = true;
    let mut stack: Vec<(usize, usize)> = vec![(0, n - 1)];
    while let Some((i, j)) = stack.pop() {
        let mut far: Option<usize> = None;
        let mut worst = tol;
        for k in i + 1..j {
            let d = seg_dist(pts[k], pts[i], pts[j]);
            if d > worst {
                worst = d;
                far = Some(k);
            }
        }
        if let Some(f) = far {
            keep[f] = true;
            stack.push((i, f));
            stack.push((f, j));
        }
    }
    (0..n).filter(|&k| keep[k]).map(|k| pts[k]).collect()
}

/// A closed ring simplified: split at its first point and the point farthest from it.
pub fn simplify_ring(ring: &[Pt], tol: f64) -> Vec<Pt> {
    if ring.len() <= 4 || !(tol > 0.0) {
        return ring.to_vec();
    }
    let mut far = 0usize;
    let mut best = -1.0f64;
    for k in 1..ring.len() {
        let d = js::hypot2(ring[k].x - ring[0].x, ring[k].y - ring[0].y);
        if d > best {
            best = d;
            far = k;
        }
    }
    let a = simplify_path(&ring[..far + 1], tol);
    let mut tail: Vec<Pt> = ring[far..].to_vec();
    tail.push(ring[0]);
    let b = simplify_path(&tail, tol);
    let mut out = a;
    if b.len() >= 2 {
        out.extend_from_slice(&b[1..b.len() - 1]);
    }
    out
}

/// The cracks round the ink, chained into rings: each runs with the ink on its right on screen.
fn rings(ink: &[u8], w: usize, h: usize) -> Vec<Vec<Pt>> {
    let at = |x: isize, y: isize| -> bool {
        x >= 0 && y >= 0 && (x as usize) < w && (y as usize) < h && ink[y as usize * w + x as usize] == 1
    };
    let stride = w + 1;
    let size = stride * (h + 1);
    // each pixel corner starts at most two cracks (two where ink touches ink only at that corner)
    let mut first = vec![-1i8; size];
    let mut second = vec![-1i8; size];
    fn start(first: &mut [i8], second: &mut [i8], v: usize, dir: i8) {
        if first[v] < 0 {
            first[v] = dir;
        } else {
            second[v] = dir;
        }
    }
    for y in 0..h as isize {
        for x in 0..w as isize {
            if !at(x, y) {
                continue;
            }
            let v = |cx: isize, cy: isize| cy as usize * stride + cx as usize;
            if !at(x, y - 1) {
                start(&mut first, &mut second, v(x, y), 0);
            }
            if !at(x + 1, y) {
                start(&mut first, &mut second, v(x + 1, y), 1);
            }
            if !at(x, y + 1) {
                start(&mut first, &mut second, v(x + 1, y + 1), 2);
            }
            if !at(x - 1, y) {
                start(&mut first, &mut second, v(x, y + 1), 3);
            }
        }
    }
    let mut out: Vec<Vec<Pt>> = Vec::new();
    for v0 in 0..size {
        while first[v0] >= 0 {
            let mut ring: Vec<Pt> = Vec::new();
            let mut v = v0 as isize;
            let mut dir: i8 = -1;
            loop {
                if v < 0 || v as usize >= size {
                    break;
                }
                let vu = v as usize;
                // take the crack that turns right (keeping ink touching at a corner apart), else the only one
                let next: i8;
                if second[vu] >= 0 && dir >= 0 && second[vu] == (dir + 1) % 4 {
                    next = second[vu];
                    second[vu] = -1;
                } else if first[vu] >= 0 {
                    next = first[vu];
                    first[vu] = second[vu];
                    second[vu] = -1;
                } else {
                    break;
                }
                if next != dir {
                    ring.push(Pt { x: (vu % stride) as f64, y: (vu / stride) as f64 });
                }
                dir = next;
                v += DY[dir as usize] * stride as isize + DX[dir as usize];
            }
            if ring.len() >= 3 {
                out.push(ring);
            }
        }
    }
    out
}

struct Outer {
    ring: Vec<Pt>,
    area: f64,
    bx: [f64; 4],
    holes: Vec<Vec<Pt>>,
}

/// trace.ts's traceOutlines: the patches of ink, outer rings with their holes, simplified to within `tol`.
pub fn trace_outlines(ink: &[u8], w: usize, h: usize, tol: f64, min_area: f64) -> Vec<Patch> {
    let mut outers: Vec<Outer> = Vec::new();
    let mut holes: Vec<Vec<Pt>> = Vec::new();
    for ring in rings(ink, w, h) {
        let a = area2(&ring) / 2.0;
        if a.abs() < min_area {
            continue;
        }
        if a > 0.0 {
            let mut bx = [f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY];
            for p in &ring {
                bx[0] = bx[0].min(p.x);
                bx[1] = bx[1].min(p.y);
                bx[2] = bx[2].max(p.x);
                bx[3] = bx[3].max(p.y);
            }
            outers.push(Outer { ring, area: a, bx, holes: Vec::new() });
        } else {
            holes.push(ring);
        }
    }
    // a hole belongs to the smallest patch holding the ink just beside its first crack
    for hole in holes {
        let a = hole[0];
        let b = hole[1];
        let dx = js::sign(b.x - a.x);
        let dy = js::sign(b.y - a.y);
        // the ink is on the right of travel on screen: (dx, dy) turned clockwise is (-dy, dx)
        let p = Pt { x: a.x + dx * 0.5 - dy * 0.25, y: a.y + dy * 0.5 + dx * 0.25 };
        let mut owner: Option<usize> = None;
        for (oi, o) in outers.iter().enumerate() {
            if p.x < o.bx[0] || p.x > o.bx[2] || p.y < o.bx[1] || p.y > o.bx[3] {
                continue;
            }
            let better = match owner {
                None => true,
                Some(ow) => o.area < outers[ow].area,
            };
            if better && inside(p, &o.ring) {
                owner = Some(oi);
            }
        }
        if let Some(ow) = owner {
            outers[ow].holes.push(hole);
        }
    }
    outers
        .into_iter()
        .map(|o| Patch {
            outer: simplify_ring(&o.ring, tol),
            holes: o.holes.iter().map(|r| simplify_ring(r, tol)).collect(),
        })
        .collect()
}

/// Zhang–Suen thinning: the ink worn down to lines one pixel wide. Reads a byte as ink when it is non-zero.
fn thin(ink: &[u8], w: usize, h: usize) -> Vec<u8> {
    let mut px = ink.to_vec();
    let get = |px: &[u8], x: isize, y: isize| -> i64 {
        if x >= 0 && y >= 0 && (x as usize) < w && (y as usize) < h {
            px[y as usize * w + x as usize] as i64
        } else {
            0
        }
    };
    let mut changed = true;
    while changed {
        changed = false;
        for pass in 0..2 {
            let mut gone: Vec<usize> = Vec::new();
            for y in 0..h {
                for x in 0..w {
                    if px[y * w + x] == 0 {
                        continue;
                    }
                    let (xi, yi) = (x as isize, y as isize);
                    // the eight neighbours clockwise from the one above
                    let n: [i64; 8] = [
                        get(&px, xi, yi - 1),
                        get(&px, xi + 1, yi - 1),
                        get(&px, xi + 1, yi),
                        get(&px, xi + 1, yi + 1),
                        get(&px, xi, yi + 1),
                        get(&px, xi - 1, yi + 1),
                        get(&px, xi - 1, yi),
                        get(&px, xi - 1, yi - 1),
                    ];
                    let count: i64 = n.iter().sum();
                    if !(2..=6).contains(&count) {
                        continue;
                    }
                    let mut rises = 0;
                    for k in 0..8 {
                        if n[k] == 0 && n[(k + 1) % 8] != 0 {
                            rises += 1;
                        }
                    }
                    if rises != 1 {
                        continue;
                    }
                    let blocked = if pass == 0 {
                        n[0] * n[2] * n[4] != 0 || n[2] * n[4] * n[6] != 0
                    } else {
                        n[0] * n[2] * n[6] != 0 || n[0] * n[4] * n[6] != 0
                    };
                    if blocked {
                        continue;
                    }
                    gone.push(y * w + x);
                }
            }
            for i in &gone {
                px[*i] = 0;
            }
            if !gone.is_empty() {
                changed = true;
            }
        }
    }
    px
}

const NX: [isize; 8] = [0, 1, 1, 1, 0, -1, -1, -1];
const NY: [isize; 8] = [-1, -1, 0, 1, 1, 1, 0, -1];

/// The thinned ink, with the neighbour and walk maths of trace.ts's traceCentrelines.
struct Lines {
    px: Vec<u8>,
    w: usize,
    h: usize,
}

impl Lines {
    fn on(&self, x: isize, y: isize) -> bool {
        x >= 0 && y >= 0 && (x as usize) < self.w && (y as usize) < self.h && self.px[y as usize * self.w + x as usize] == 1
    }

    /// A diagonal step counts only where no pixel beside both ends links them already.
    fn neighbours(&self, i: usize) -> Vec<usize> {
        let x = (i % self.w) as isize;
        let y = ((i as isize) - x) / self.w as isize;
        let mut out = Vec::new();
        for k in 0..8usize {
            if !self.on(x + NX[k], y + NY[k]) {
                continue;
            }
            if k % 2 == 1 && (self.on(x + NX[k - 1], y + NY[k - 1]) || self.on(x + NX[(k + 1) % 8], y + NY[(k + 1) % 8])) {
                continue;
            }
            out.push(((y + NY[k]) * self.w as isize + x + NX[k]) as usize);
        }
        out
    }

    /// A step's key, computed as trace.ts computes it (f64, so the same keys collide the same way).
    fn key(&self, a: usize, b: usize) -> u64 {
        let (w, h) = (self.w as f64, self.h as f64);
        // a * w * h + b, rounded in the same order as the TypeScript
        let k = if a < b { a as f64 * w * h + b as f64 } else { b as f64 * w * h + a as f64 };
        k.to_bits()
    }

    fn centre(&self, i: usize) -> Pt {
        Pt { x: (i % self.w) as f64 + 0.5, y: ((i as f64) / (self.w as f64)).floor() + 0.5 }
    }

    fn walk(&self, from: usize, to: usize, walked: &mut HashSet<u64>, out: &mut Vec<(Vec<Pt>, bool)>, tol: f64, min_length: f64) {
        let mut path = vec![from];
        walked.insert(self.key(from, to));
        let mut prev = from;
        let mut cur = to;
        loop {
            path.push(cur);
            let next = self.neighbours(cur);
            if next.len() != 2 || cur == from {
                break;
            }
            let ahead = if next[0] == prev { next[1] } else { next[0] };
            if walked.contains(&self.key(cur, ahead)) {
                break;
            }
            walked.insert(self.key(cur, ahead));
            prev = cur;
            cur = ahead;
        }
        let closed = path.len() > 3 && path[path.len() - 1] == path[0];
        let ids: &[usize] = if closed { &path[..path.len() - 1] } else { &path[..] };
        let pts: Vec<Pt> = ids.iter().map(|&i| self.centre(i)).collect();
        let mut length = 0.0;
        for k in 1..pts.len() {
            length += js::hypot2(pts[k].x - pts[k - 1].x, pts[k].y - pts[k - 1].y);
        }
        if length < min_length {
            return;
        }
        let simplified = if closed { simplify_ring(&pts, tol) } else { simplify_path(&pts, tol) };
        out.push((simplified, closed));
    }
}

/// trace.ts's traceCentrelines: open paths and closed loops through the middles of the thinned ink, simplified.
pub fn trace_centrelines(ink: &[u8], w: usize, h: usize, tol: f64, min_length: f64) -> Vec<(Vec<Pt>, bool)> {
    let lines = Lines { px: thin(ink, w, h), w, h };
    let mut walked: HashSet<u64> = HashSet::new();
    let mut out: Vec<(Vec<Pt>, bool)> = Vec::new();
    // paths run between ends and junctions; what is left over is loops
    let mut nodes: Vec<usize> = Vec::new();
    for i in 0..lines.px.len() {
        if lines.px[i] != 0 && lines.neighbours(i).len() != 2 {
            nodes.push(i);
        }
    }
    for &n in &nodes {
        for next in lines.neighbours(n) {
            if !walked.contains(&lines.key(n, next)) {
                lines.walk(n, next, &mut walked, &mut out, tol, min_length);
            }
        }
    }
    for i in 0..lines.px.len() {
        if lines.px[i] == 0 {
            continue;
        }
        for next in lines.neighbours(i) {
            if !walked.contains(&lines.key(i, next)) {
                lines.walk(i, next, &mut walked, &mut out, tol, min_length);
            }
        }
    }
    out
}

/// The wire for traceOutlines: [patches, then per patch: outer length, hole count, each hole's length; then every
/// ring's x and y, the outer ring first and then each hole, patch by patch].
fn outlines_wire(patches: &[Patch]) -> Vec<f64> {
    let mut head: Vec<f64> = vec![patches.len() as f64];
    for p in patches {
        head.push(p.outer.len() as f64);
        head.push(p.holes.len() as f64);
        for hole in &p.holes {
            head.push(hole.len() as f64);
        }
    }
    for p in patches {
        for pt in &p.outer {
            head.push(pt.x);
            head.push(pt.y);
        }
        for hole in &p.holes {
            for pt in hole {
                head.push(pt.x);
                head.push(pt.y);
            }
        }
    }
    head
}

/// The wire for traceCentrelines: [paths, then per path: closed (1 or 0), point count; then every path's x and y].
fn centres_wire(paths: &[(Vec<Pt>, bool)]) -> Vec<f64> {
    let mut head: Vec<f64> = vec![paths.len() as f64];
    for (pts, closed) in paths {
        head.push(if *closed { 1.0 } else { 0.0 });
        head.push(pts.len() as f64);
    }
    for (pts, _) in paths {
        for pt in pts {
            head.push(pt.x);
            head.push(pt.y);
        }
    }
    head
}

fn bytes_of(v: &Value) -> Result<&[u8], String> {
    match v {
        Value::Bytes(b) => Ok(b),
        _ => Err("a Uint8Array was expected".into()),
    }
}

fn num(v: &Value) -> f64 {
    v.as_f64().unwrap_or(f64::NAN)
}

pub fn call(own: u32, input: Value) -> Result<Value, String> {
    match own {
        1 => {
            let ink = bytes_of(input.at(0))?;
            let (w, h) = (num(input.at(1)) as usize, num(input.at(2)) as usize);
            let (tol, min_area) = (num(input.at(3)), num(input.at(4)));
            if ink.len() != w * h {
                return Err("a mask of its size".into());
            }
            Ok(Value::F64s(outlines_wire(&trace_outlines(ink, w, h, tol, min_area))))
        }
        2 => {
            let ink = bytes_of(input.at(0))?;
            let (w, h) = (num(input.at(1)) as usize, num(input.at(2)) as usize);
            let (tol, min_length) = (num(input.at(3)), num(input.at(4)));
            if ink.len() != w * h {
                return Err("a mask of its size".into());
            }
            Ok(Value::F64s(centres_wire(&trace_centrelines(ink, w, h, tol, min_length))))
        }
        _ => Err(format!("no operation {own}")),
    }
}
