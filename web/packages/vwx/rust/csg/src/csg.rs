//! csg.ts in Rust, step for step: the same trees, the same order of visiting, the same arithmetic in
//! the same order, so every number out is the TypeScript's to the bit. Comments name the TypeScript
//! function each part follows; read csg.ts for why each step is there.

use crate::js::{self, hypot3, weld_key, Key3, Map, Set};

/// MAX_CSG_TRIANGLES
pub const MAX_TRIANGLES: f64 = 300_000.0;
/// Points this close, as a share of the meshes' size, are one point.
const EPSILON: f64 = 1e-7;

#[derive(Clone)]
struct Poly {
    /// corners, x y z each, round the face
    p: Vec<f64>,
    nx: f64,
    ny: f64,
    nz: f64,
    w: f64,
}

#[derive(Clone, Copy)]
struct Plane {
    nx: f64,
    ny: f64,
    nz: f64,
    w: f64,
}

impl Plane {
    fn of(q: &Poly) -> Plane {
        Plane { nx: q.nx, ny: q.ny, nz: q.nz, w: q.w }
    }
}

const COPLANAR: u8 = 0;
const FRONT: u8 = 1;
const BACK: u8 = 2;
const SPANNING: u8 = 3;

/// flip, of a face that is still wanted
fn flip(q: &Poly) -> Poly {
    let mut p = Vec::with_capacity(q.p.len());
    let mut i = q.p.len() as isize - 3;
    while i >= 0 {
        let i0 = i as usize;
        p.extend_from_slice(&q.p[i0..i0 + 3]);
        i -= 3;
    }
    Poly { p, nx: -q.nx, ny: -q.ny, nz: -q.nz, w: -q.w }
}

/// flip, of a face that isn't
fn flipped(mut q: Poly) -> Poly {
    let n = q.p.len() / 3;
    for i in 0..n / 2 {
        for k in 0..3 {
            q.p.swap(3 * i + k, 3 * (n - 1 - i) + k);
        }
    }
    q.nx = -q.nx;
    q.ny = -q.ny;
    q.nz = -q.nz;
    q.w = -q.w;
    q
}

enum Split {
    /// in the plane, facing its way (true) or the other
    Coplanar(bool, Poly),
    Front(Poly),
    Back(Poly),
    Spanning(Option<Poly>, Option<Poly>),
}

/// split: `q` sorted against `plane`'s side, split when it spans
fn split(plane: &Plane, q: Poly, eps: f64, types: &mut Vec<u8>) -> Split {
    let n = q.p.len() / 3;
    types.clear();
    let mut kind = 0u8;
    for i in 0..n {
        let t = plane.nx * q.p[3 * i] + plane.ny * q.p[3 * i + 1] + plane.nz * q.p[3 * i + 2] - plane.w;
        let ty = if t < -eps {
            BACK
        } else if t > eps {
            FRONT
        } else {
            COPLANAR
        };
        kind |= ty;
        types.push(ty);
    }
    match kind {
        COPLANAR => {
            let facing = plane.nx * q.nx + plane.ny * q.ny + plane.nz * q.nz > 0.0;
            Split::Coplanar(facing, q)
        }
        FRONT => Split::Front(q),
        BACK => Split::Back(q),
        _ => {
            let mut f: Vec<f64> = Vec::with_capacity(q.p.len() + 6);
            let mut b: Vec<f64> = Vec::with_capacity(q.p.len() + 6);
            for i in 0..n {
                let j = (i + 1) % n;
                let (ti, tj) = (types[i], types[j]);
                let (x, y, z) = (q.p[3 * i], q.p[3 * i + 1], q.p[3 * i + 2]);
                if ti != BACK {
                    f.extend_from_slice(&[x, y, z]);
                }
                if ti != FRONT {
                    b.extend_from_slice(&[x, y, z]);
                }
                if (ti | tj) == SPANNING {
                    let (dx, dy, dz) = (q.p[3 * j] - x, q.p[3 * j + 1] - y, q.p[3 * j + 2] - z);
                    let t = (plane.w - (plane.nx * x + plane.ny * y + plane.nz * z)) / (plane.nx * dx + plane.ny * dy + plane.nz * dz);
                    let at = [x + t * dx, y + t * dy, z + t * dz];
                    f.extend_from_slice(&at);
                    b.extend_from_slice(&at);
                }
            }
            let make = |p: Vec<f64>| Poly { p, nx: q.nx, ny: q.ny, nz: q.nz, w: q.w };
            let front = if f.len() >= 9 { Some(make(f)) } else { None };
            let back = if b.len() >= 9 { Some(make(b)) } else { None };
            Split::Spanning(front, back)
        }
    }
}

const NONE: u32 = u32::MAX;

struct Node {
    plane: Option<Plane>,
    front: u32,
    back: u32,
    polys: Vec<Poly>,
}

impl Node {
    fn new() -> Node {
        Node { plane: None, front: NONE, back: NONE, polys: Vec::new() }
    }
}

/// class Node: the tree's nodes in one list, the root first
struct Tree {
    nodes: Vec<Node>,
    eps: f64,
}

impl Tree {
    fn new(eps: f64) -> Tree {
        Tree { nodes: vec![Node::new()], eps }
    }

    /// nodes(): every node, in the order the TypeScript visits them
    fn order(&self) -> Vec<u32> {
        let mut out = Vec::with_capacity(self.nodes.len());
        let mut stack = vec![0u32];
        while let Some(n) = stack.pop() {
            out.push(n);
            let node = &self.nodes[n as usize];
            if node.front != NONE {
                stack.push(node.front);
            }
            if node.back != NONE {
                stack.push(node.back);
            }
        }
        out
    }

    fn child(&mut self, n: u32, front: bool) -> u32 {
        let existing = if front { self.nodes[n as usize].front } else { self.nodes[n as usize].back };
        if existing != NONE {
            return existing;
        }
        let id = self.nodes.len() as u32;
        self.nodes.push(Node::new());
        if front {
            self.nodes[n as usize].front = id;
        } else {
            self.nodes[n as usize].back = id;
        }
        id
    }

    fn build(&mut self, polys: Vec<Poly>) {
        let eps = self.eps;
        let mut types = Vec::new();
        let mut stack: Vec<(u32, Vec<Poly>)> = vec![(0, polys)];
        while let Some((n, list)) = stack.pop() {
            if list.is_empty() {
                continue;
            }
            let plane = *self.nodes[n as usize].plane.get_or_insert_with(|| Plane::of(&list[0]));
            let mut front = Vec::new();
            let mut back = Vec::new();
            for q in list {
                match split(&plane, q, eps, &mut types) {
                    Split::Coplanar(_, q) => self.nodes[n as usize].polys.push(q),
                    Split::Front(q) => front.push(q),
                    Split::Back(q) => back.push(q),
                    Split::Spanning(f, b) => {
                        if let Some(f) = f {
                            front.push(f);
                        }
                        if let Some(b) = b {
                            back.push(b);
                        }
                    }
                }
            }
            if !front.is_empty() {
                let c = self.child(n, true);
                stack.push((c, front));
            }
            if !back.is_empty() {
                let c = self.child(n, false);
                stack.push((c, back));
            }
        }
    }

    fn invert(&mut self) {
        for node in &mut self.nodes {
            let polys = std::mem::take(&mut node.polys);
            node.polys = polys.into_iter().map(flipped).collect();
            if let Some(p) = node.plane {
                node.plane = Some(Plane { nx: -p.nx, ny: -p.ny, nz: -p.nz, w: -p.w });
            }
            std::mem::swap(&mut node.front, &mut node.back);
        }
    }

    /// clip: the parts of `polys` outside this tree's solid
    fn clip(&self, polys: Vec<Poly>) -> Vec<Poly> {
        let eps = self.eps;
        let mut types = Vec::new();
        let mut out = Vec::new();
        let mut stack: Vec<(u32, Vec<Poly>)> = vec![(0, polys)];
        while let Some((n, list)) = stack.pop() {
            let node = &self.nodes[n as usize];
            let Some(plane) = node.plane else {
                out.extend(list);
                continue;
            };
            let mut front = Vec::new();
            let mut back = Vec::new();
            for q in list {
                match split(&plane, q, eps, &mut types) {
                    Split::Coplanar(true, q) | Split::Front(q) => front.push(q),
                    Split::Coplanar(false, q) | Split::Back(q) => back.push(q),
                    Split::Spanning(f, b) => {
                        if let Some(f) = f {
                            front.push(f);
                        }
                        if let Some(b) = b {
                            back.push(b);
                        }
                    }
                }
            }
            // as the TypeScript, which goes down with empty lists too
            if node.front != NONE {
                stack.push((node.front, front));
            } else {
                out.extend(front);
            }
            if node.back != NONE {
                stack.push((node.back, back));
            }
        }
        out
    }

    fn clip_to(&mut self, other: &Tree) {
        for n in self.order() {
            let polys = std::mem::take(&mut self.nodes[n as usize].polys);
            self.nodes[n as usize].polys = other.clip(polys);
        }
    }

    fn all(&self) -> Vec<Poly> {
        let mut out = Vec::new();
        for n in self.order() {
            out.extend(self.nodes[n as usize].polys.iter().cloned());
        }
        out
    }
}

/// A part of a mesh joined across its sides (csg.ts's Piece): its triangles, whether it is a closed solid as given
/// (`whole`), whether none of its triangles was turned, whether a side of it belongs to more than two triangles, and six
/// times its volume.
struct Piece {
    tris: Vec<u32>,
    whole: bool,
    as_given: bool,
    busy: bool,
    volume: f64,
}

/// The most triangles gone through to tell which solids of a mesh are hollows in others (csg.ts's MAX_NEST).
const MAX_NEST: i64 = 20_000_000;

/// The welded corners of a mesh and the triangles on each of its sides, slivers (two corners one point) left out.
struct Sides {
    corners: Vec<u32>,
    /// where each lower corner's sides start in `bucket`
    first: Vec<u32>,
    /// (higher corner, slot) by lower corner, slots in order: slot 3t + k is the side from corner k of triangle t to the next
    bucket: Vec<(u32, u32)>,
}

impl Sides {
    fn new(corners: Vec<u32>, points: usize) -> Sides {
        let mut s = Sides { corners, first: vec![0; points + 1], bucket: Vec::new() };
        let slots = s.corners.len();
        for slot in 0..slots {
            if !s.sliver(slot / 3) {
                let lo = s.ends(slot).0 as usize;
                s.first[lo + 1] += 1;
            }
        }
        for v in 0..points {
            s.first[v + 1] += s.first[v];
        }
        let mut fill = s.first.clone();
        s.bucket = vec![(0, 0); s.first[points] as usize];
        for slot in 0..slots {
            if s.sliver(slot / 3) {
                continue;
            }
            let (lo, hi) = s.ends(slot);
            let at = &mut fill[lo as usize];
            s.bucket[*at as usize] = (hi, slot as u32);
            *at += 1;
        }
        s
    }

    fn sliver(&self, t: usize) -> bool {
        let c = &self.corners[3 * t..3 * t + 3];
        c[0] == c[1] || c[1] == c[2] || c[2] == c[0]
    }

    /// a slot's side as it came: from, to
    fn run(&self, slot: usize) -> (u32, u32) {
        (self.corners[slot], self.corners[3 * (slot / 3) + (slot % 3 + 1) % 3])
    }

    fn ends(&self, slot: usize) -> (u32, u32) {
        let (a, b) = self.run(slot);
        if a < b {
            (a, b)
        } else {
            (b, a)
        }
    }

    /// the slots on a slot's side, itself among them, in order
    fn on(&self, slot: usize) -> impl Iterator<Item = usize> + '_ {
        let (lo, hi) = self.ends(slot);
        self.bucket[self.first[lo as usize] as usize..self.first[lo as usize + 1] as usize].iter().filter(move |x| x.0 == hi).map(|x| x.1 as usize)
    }

    /// whether every side of the triangles runs as often one way as the other among those `among` takes
    fn balanced(&self, tris: &[u32], among: impl Fn(usize) -> bool) -> bool {
        tris.iter().all(|&t| {
            (0..3).all(|k| {
                let slot = 3 * t as usize + k;
                let from = self.run(slot).0;
                let mut net = 0i64;
                for u in self.on(slot) {
                    if among(u / 3) {
                        net += if self.run(u).0 == from { 1 } else { -1 };
                    }
                }
                net == 0
            })
        })
    }
}

/// Six times the volume under triangles as they now run, measured from the first one's corner, where the numbers are small.
fn volume_of(xyz: &[f64], tris: &[u32], turned: &[u8]) -> f64 {
    let mut volume = 0.0;
    let o = 9 * tris[0] as usize;
    for &t in tris {
        let i = 9 * t as usize;
        let (j, k) = if turned[t as usize] != 0 { (i + 6, i + 3) } else { (i + 3, i + 6) };
        let (ax, ay, az) = (xyz[i] - xyz[o], xyz[i + 1] - xyz[o + 1], xyz[i + 2] - xyz[o + 2]);
        let (bx, by, bz) = (xyz[j] - xyz[o], xyz[j + 1] - xyz[o + 1], xyz[j + 2] - xyz[o + 2]);
        let (cx, cy, cz) = (xyz[k] - xyz[o], xyz[k + 1] - xyz[o + 1], xyz[k + 2] - xyz[o + 2]);
        volume += ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx);
    }
    volume
}

/// The box round some of a mesh's triangles: its low corner, then its high one.
fn piece_box(xyz: &[f64], tris: &[u32]) -> [f64; 6] {
    let mut b = [f64::INFINITY, f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY];
    for &t in tris {
        for i in 0..9 {
            let v = xyz[9 * t as usize + i];
            if v < b[i % 3] {
                b[i % 3] = v;
            }
            if v > b[3 + i % 3] {
                b[3 + i % 3] = v;
            }
        }
    }
    b
}

/// Whether the solid of triangles `outer` holds the one of `inner`, by the angle the outer one fills round a point of the inner.
fn holds(xyz: &[f64], outer: &[u32], inner: &[u32]) -> bool {
    // the middle of a triangle that lies on the outer solid says neither: the next one is asked
    for &n in inner.iter().take(8) {
        let o = 9 * n as usize;
        let mid = |k: usize| (xyz[o + k] + xyz[o + 3 + k] + xyz[o + 6 + k]) / 3.0;
        let (x, y, z) = (mid(0), mid(1), mid(2));
        let mut angle = 0.0;
        for &t in outer {
            let i = 9 * t as usize;
            let (ax, ay, az) = (xyz[i] - x, xyz[i + 1] - y, xyz[i + 2] - z);
            let (bx, by, bz) = (xyz[i + 3] - x, xyz[i + 4] - y, xyz[i + 5] - z);
            let (cx, cy, cz) = (xyz[i + 6] - x, xyz[i + 7] - y, xyz[i + 8] - z);
            let (a, b, c) = ((ax * ax + ay * ay + az * az).sqrt(), (bx * bx + by * by + bz * bz).sqrt(), (cx * cx + cy * cy + cz * cz).sqrt());
            let det = ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx);
            angle += f64::atan2(det, a * b * c + (ax * bx + ay * by + az * bz) * c + (bx * cx + by * cy + bz * cz) * a + (cx * ax + cy * ay + cz * az) * b);
        }
        // the whole way round is 2 pi of these halves
        let share = angle.abs() / (2.0 * std::f64::consts::PI);
        if share > 0.75 {
            return true;
        }
        if share < 0.25 {
            return false;
        }
    }
    false
}

fn root_of(root: &mut [u32], mut i: u32) -> u32 {
    while root[i as usize] != i {
        root[i as usize] = root[root[i as usize] as usize];
        i = root[i as usize];
    }
    i
}

/// outward: `tris` turned to face outward, points within `weld` one. The two triangles on a side are made to run along it
/// in opposite directions, and each piece joined so is turned round if it encloses a negative volume. A side more triangles
/// share (solids that touch along it) joins nothing, and a closed solid wound inward inside another is a hollow in it and
/// stays one.
pub fn outward(tris: &[f64], weld: f64) -> Vec<f64> {
    const NONE: u32 = u32::MAX;
    let mut out = tris.to_vec();
    let count = out.len() / 9;
    let mut ids: Map<Key3, u32> = Map::default();
    let mut corners = vec![0u32; 3 * count];
    for t in 0..count {
        for k in 0..3 {
            let i = 9 * t + 3 * k;
            let next = ids.len() as u32;
            corners[3 * t + k] = *ids.entry(weld_key(out[i], out[i + 1], out[i + 2], weld)).or_insert(next);
        }
    }
    let points = ids.len();
    drop(ids);
    let sides = Sides::new(corners, points);
    let mut turned = vec![0u8; count];
    let mut piece_of = vec![NONE; count];
    let mut pieces: Vec<Piece> = Vec::new();
    let mut queue: Vec<u32> = Vec::new();
    for start in 0..count {
        if piece_of[start] != NONE || sides.sliver(start) {
            continue;
        }
        let me = pieces.len() as u32;
        let mut piece = Piece { tris: Vec::new(), whole: true, as_given: true, busy: false, volume: 0.0 };
        queue.push(start as u32);
        piece_of[start] = me;
        while let Some(t) = queue.pop() {
            piece.tris.push(t);
            let t = t as usize;
            for k in 0..3 {
                let slot = 3 * t + k;
                let (mut n, mut other) = (0, slot);
                for u in sides.on(slot) {
                    n += 1;
                    if u != slot {
                        other = u;
                    }
                }
                if n > 2 {
                    piece.busy = true;
                } else if n < 2 {
                    piece.whole = false;
                }
                if n != 2 {
                    continue;
                }
                // two triangles run along their side in opposite directions, or one of them has to be turned
                let same = sides.run(other).0 == sides.run(slot).0;
                if same {
                    piece.as_given = false;
                }
                let u = other / 3;
                if piece_of[u] != NONE {
                    continue;
                }
                piece_of[u] = me;
                turned[u] = if same { turned[t] ^ 1 } else { turned[t] };
                queue.push(u as u32);
            }
        }
        piece.whole = piece.whole && piece.as_given;
        piece.volume = volume_of(&out, &piece.tris, &turned);
        pieces.push(piece);
    }
    // a busy side has to balance within the piece (solids that touch), or else within the pieces it joins (solids that
    // share a face, each with its own copy of it)
    let loose: Vec<u32> = (0..pieces.len() as u32)
        .filter(|&i| {
            let p = &pieces[i as usize];
            p.busy && p.whole && !sides.balanced(&p.tris, |u| piece_of[u] == i)
        })
        .collect();
    if !loose.is_empty() {
        let mut is_loose = vec![false; pieces.len()];
        for &i in &loose {
            is_loose[i as usize] = true;
        }
        let mut root: Vec<u32> = (0..pieces.len() as u32).collect();
        for &i in &loose {
            for &t in &pieces[i as usize].tris {
                for k in 0..3 {
                    for u in sides.on(3 * t as usize + k) {
                        let j = piece_of[u / 3];
                        if !is_loose[j as usize] {
                            continue;
                        }
                        let (x, y) = (root_of(&mut root, i), root_of(&mut root, j));
                        if x != y {
                            root[x.max(y) as usize] = x.min(y);
                        }
                    }
                }
            }
        }
        // the groups in the order of their first members, which their roots are
        for i in 0..root.len() as u32 {
            let r = root_of(&mut root, i);
            root[i as usize] = r;
        }
        let mut members: Vec<Vec<u32>> = vec![Vec::new(); pieces.len()];
        for &i in &loose {
            members[root[i as usize] as usize].push(i);
        }
        for i in 0..members.len() {
            if members[i].is_empty() {
                continue;
            }
            let all: Vec<u32> = members[i].iter().flat_map(|&m| pieces[m as usize].tris.iter().copied()).collect();
            let whole = sides.balanced(&all, |u| is_loose[piece_of[u] as usize] && root[piece_of[u] as usize] == i as u32);
            for &m in &members[i] {
                pieces[m as usize].whole = false;
                if whole && m as usize != i {
                    pieces[m as usize].tris.clear();
                }
            }
            if whole {
                // judged as one solid
                let volume = volume_of(&out, &all, &turned);
                pieces[i] = Piece { tris: all, whole: true, as_given: true, busy: true, volume };
            }
        }
    }
    let mut inward: Vec<bool> = pieces.iter().map(|p| p.volume < 0.0).collect();
    let mut by_size: Vec<usize> = (0..pieces.len()).filter(|&i| pieces[i].whole && !pieces[i].tris.is_empty()).collect();
    if by_size.len() > 1 && by_size.iter().any(|&i| inward[i]) {
        // a solid inside others is turned with the outermost of them: a hollow wound inward stays one
        let size = |i: usize| pieces[i].volume.abs();
        by_size.sort_by(|&x, &y| size(y).partial_cmp(&size(x)).unwrap_or(std::cmp::Ordering::Equal).then(x.cmp(&y)));
        let boxes: Vec<[f64; 6]> = by_size.iter().map(|&i| piece_box(&out, &pieces[i].tris)).collect();
        let mut left = MAX_NEST;
        let mut decided: Vec<(usize, bool)> = Vec::new();
        for n in 1..by_size.len() {
            if left <= 0 {
                break;
            }
            let (i, b) = (by_size[n], &boxes[n]);
            for m in 0..n {
                if left <= 0 {
                    break;
                }
                let c = &boxes[m];
                left -= 1;
                if !(c[0] <= b[0] && c[1] <= b[1] && c[2] <= b[2] && c[3] >= b[3] && c[4] >= b[4] && c[5] >= b[5]) {
                    continue;
                }
                let around = &pieces[by_size[m]];
                left -= around.tris.len() as i64;
                if !holds(&out, &around.tris, &pieces[i].tris) {
                    continue;
                }
                decided.push((i, around.volume < 0.0));
                break;
            }
        }
        if left > 0 {
            for (i, turn) in decided {
                inward[i] = turn;
            }
        }
    }
    for (p, turn) in pieces.iter().zip(&inward) {
        if *turn {
            for &t in &p.tris {
                turned[t as usize] ^= 1;
            }
        }
    }
    // a sliver runs both ways along its side: it turns with a neighbour
    if (0..count).any(|t| sides.sliver(t)) {
        let mut near = vec![NONE; points];
        for i in (0..3 * count).rev() {
            if !sides.sliver(i / 3) {
                near[sides.corners[i] as usize] = (i / 3) as u32;
            }
        }
        for t in 0..count {
            if !sides.sliver(t) {
                continue;
            }
            if let Some(by) = (0..3).map(|k| near[sides.corners[3 * t + k] as usize]).find(|&u| u != NONE) {
                turned[t] = turned[by as usize];
            }
        }
    }
    for t in 0..count {
        if turned[t] == 0 {
            continue;
        }
        let i = 9 * t;
        for k in 0..3 {
            out.swap(i + 3 + k, i + 6 + k);
        }
    }
    out
}

fn polys_of(tris: &[f64], cx: f64, cy: f64, cz: f64) -> Vec<Poly> {
    let mut out = Vec::with_capacity(tris.len() / 9);
    for i in (0..tris.len().saturating_sub(8)).step_by(9) {
        let p = [
            tris[i] - cx,
            tris[i + 1] - cy,
            tris[i + 2] - cz,
            tris[i + 3] - cx,
            tris[i + 4] - cy,
            tris[i + 5] - cz,
            tris[i + 6] - cx,
            tris[i + 7] - cy,
            tris[i + 8] - cz,
        ];
        let (ux, uy, uz, vx, vy, vz) = (p[3] - p[0], p[4] - p[1], p[5] - p[2], p[6] - p[0], p[7] - p[1], p[8] - p[2]);
        let (nx, ny, nz) = (uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
        let len = hypot3(nx, ny, nz);
        if !(len > 0.0) {
            continue;
        }
        out.push(Poly { p: p.to_vec(), nx: nx / len, ny: ny / len, nz: nz / len, w: (nx * p[0] + ny * p[1] + nz * p[2]) / len });
    }
    out
}

#[derive(Clone, Copy)]
struct Frame {
    cx: f64,
    cy: f64,
    cz: f64,
    eps: f64,
}

/// frameOf
fn frame_of(meshes: &[&[f64]]) -> Option<Frame> {
    let mut lo = [f64::INFINITY; 3];
    let mut hi = [f64::NEG_INFINITY; 3];
    for m in meshes {
        for (i, &v) in m.iter().enumerate() {
            lo[i % 3] = js::min(lo[i % 3], v);
            hi[i % 3] = js::max(hi[i % 3], v);
        }
    }
    if !lo.iter().all(|v| v.is_finite()) {
        return None;
    }
    let size = [f64::NEG_INFINITY, hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2], 1.0].into_iter().reduce(js::max).unwrap();
    Some(Frame { cx: (lo[0] + hi[0]) / 2.0, cy: (lo[1] + hi[1]) / 2.0, cz: (lo[2] + hi[2]) / 2.0, eps: EPSILON * size })
}

/// stitch: each polygon with the corners of others along its sides put into those sides; with
/// whether it is to be fanned from its middle
fn stitch(polys: Vec<Poly>, tol: f64) -> Vec<(Vec<f64>, bool)> {
    let mut size = 0.0;
    for q in &polys {
        for &v in &q.p {
            size = js::max(size, v.abs());
        }
    }
    // cells about a side long (a 64th of the size at most), so each holds a few corners however many there are
    let (mut total, mut count) = (0.0, 0usize);
    for q in &polys {
        let n = q.p.len() / 3;
        for i in 0..n {
            let j = (i + 1) % n;
            let (dx, dy, dz) = (q.p[3 * j] - q.p[3 * i], q.p[3 * j + 1] - q.p[3 * i + 1], q.p[3 * j + 2] - q.p[3 * i + 2]);
            total += (dx * dx + dy * dy + dz * dz).sqrt();
        }
        count += n;
    }
    let mean = if count > 0 { total / count as f64 } else { f64::INFINITY };
    let cell_size = js::max(js::min((2.0 * size) / 64.0, mean), tol * 4.0);
    let cell = |v: f64| (v / cell_size).floor() as i64;
    let mut cells: Map<(i64, i64, i64), Vec<u32>> = Map::default();
    let mut pts: Vec<f64> = Vec::new();
    let mut seen: Set<Key3> = Set::default();
    for q in &polys {
        for i in (0..q.p.len()).step_by(3) {
            let (x, y, z) = (q.p[i], q.p[i + 1], q.p[i + 2]);
            if !seen.insert(weld_key(x, y, z, tol)) {
                continue;
            }
            let n = (pts.len() / 3) as u32;
            pts.extend_from_slice(&[x, y, z]);
            cells.entry((cell(x), cell(y), cell(z))).or_default().push(n);
        }
    }
    let mut keys: Vec<(i64, i64, i64)> = Vec::new();
    let mut key_set: Set<(i64, i64, i64)> = Set::default();
    let mut found: Vec<(f64, u32)> = Vec::new();
    // between: the corners lying on the side from p to q, strictly between them, in order from p
    let mut between = |p: &[f64], q: &[f64], out: &mut Vec<f64>| {
        let d = [q[0] - p[0], q[1] - p[1], q[2] - p[2]];
        let len = hypot3(d[0], d[1], d[2]);
        if !(len > 2.0 * tol) {
            return;
        }
        keys.clear();
        // the cells of the side's box, tol bigger, when they are few (most sides are a cell or two long)
        let lo = [cell(p[0].min(q[0]) - tol), cell(p[1].min(q[1]) - tol), cell(p[2].min(q[2]) - tol)];
        let hi = [cell(p[0].max(q[0]) + tol), cell(p[1].max(q[1]) + tol), cell(p[2].max(q[2]) + tol)];
        if (hi[0] - lo[0] + 1) * (hi[1] - lo[1] + 1) * (hi[2] - lo[2] + 1) <= 27 {
            for i in lo[0]..=hi[0] {
                for j in lo[1]..=hi[1] {
                    for k in lo[2]..=hi[2] {
                        keys.push((i, j, k));
                    }
                }
            }
        } else {
            // else those round samples half a cell apart: every point of the side is within a quarter
            // cell of one, so the cells a quarter cell (and tol) either way of each hold every corner near it
            key_set.clear();
            let steps = (len / (cell_size / 2.0)).ceil();
            let o = cell_size / 4.0 + tol;
            let mut s = 0.0;
            while s <= steps {
                let t = s / steps;
                let at = [p[0] + d[0] * t, p[1] + d[1] * t, p[2] + d[2] * t];
                for dx in [-o, o] {
                    for dy in [-o, o] {
                        for dz in [-o, o] {
                            let k = (cell(at[0] + dx), cell(at[1] + dy), cell(at[2] + dz));
                            if key_set.insert(k) {
                                keys.push(k);
                            }
                        }
                    }
                }
                s += 1.0;
            }
        }
        found.clear();
        for k in &keys {
            let Some(list) = cells.get(k) else { continue };
            for &n in list {
                let n3 = 3 * n as usize;
                let v = [pts[n3] - p[0], pts[n3 + 1] - p[1], pts[n3 + 2] - p[2]];
                let t = (v[0] * d[0] + v[1] * d[1] + v[2] * d[2]) / (len * len);
                if t * len <= tol || (1.0 - t) * len <= tol {
                    continue;
                }
                if hypot3(v[0] - d[0] * t, v[1] - d[1] * t, v[2] - d[2] * t) <= tol {
                    found.push((t, n));
                }
            }
        }
        // along the side, and two as far along in the order they were first seen, so the cells' size doesn't matter
        found.sort_unstable_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal).then(a.1.cmp(&b.1)));
        for &(_, n) in found.iter() {
            let n3 = 3 * n as usize;
            out.extend_from_slice(&pts[n3..n3 + 3]);
        }
    };
    let mut result = Vec::with_capacity(polys.len());
    let mut sides: Vec<Vec<f64>> = Vec::new();
    for q in polys {
        let n = q.p.len() / 3;
        sides.clear();
        for i in 0..n {
            let j = (i + 1) % n;
            let mut side = q.p[3 * i..3 * i + 3].to_vec();
            between(&q.p[3 * i..3 * i + 3], &q.p[3 * j..3 * j + 3], &mut side);
            sides.push(side);
        }
        if sides.iter().all(|s| s.len() == 3) {
            result.push((q.p, false));
            continue;
        }
        // fanned from a corner neither of whose sides gained one; with none, from its middle
        let start = (0..n).find(|&i| sides[i].len() == 3 && sides[(i + n - 1) % n].len() == 3);
        let from = start.unwrap_or(0);
        let mut p = Vec::new();
        for k in 0..n {
            p.extend_from_slice(&sides[(from + k) % n]);
        }
        result.push((p, start.is_none()));
    }
    result
}

type Face = [u32; 3];

/// indexed: corners shared by index, welded at `weld`, and the faces round them. The same as csg.ts's: corners
/// in cells two welds long, each looked for in its own cell and in those a weld across it reaches.
fn indexed(tris: &[f64], weld: f64) -> (Vec<f64>, Vec<Option<Face>>) {
    let cell = 2.0 * weld;
    let mut cells: Map<(i64, i64, i64), Vec<u32>> = Map::default();
    let mut at: Vec<f64> = Vec::new();
    // the offsets (-1 and 0, or 0 and 1, or 0) of the cells a weld across a corner reaches, and how many
    fn reach(c: f64, v: f64, cell: f64, weld: f64) -> ([i64; 2], usize) {
        if v - c * cell < weld {
            ([-1, 0], 2)
        } else if (c + 1.0) * cell - v < weld {
            ([0, 1], 2)
        } else {
            ([0, 0], 1)
        }
    }
    let mut corner = |i: usize, at: &mut Vec<f64>| -> u32 {
        let (x, y, z) = (tris[i], tris[i + 1], tris[i + 2]);
        let (fx, fy, fz) = ((x / cell).floor(), (y / cell).floor(), (z / cell).floor());
        let (rx, ry, rz) = (reach(fx, x, cell, weld), reach(fy, y, cell, weld), reach(fz, z, cell, weld));
        for a in 0..rx.1 {
            for b in 0..ry.1 {
                for c in 0..rz.1 {
                    let key = (fx as i64 + rx.0[a], fy as i64 + ry.0[b], fz as i64 + rz.0[c]);
                    for &id in cells.get(&key).map(|v| v.as_slice()).unwrap_or(&[]) {
                        let p = &at[3 * id as usize..3 * id as usize + 3];
                        if (p[0] - x).abs() <= weld && (p[1] - y).abs() <= weld && (p[2] - z).abs() <= weld {
                            return id;
                        }
                    }
                }
            }
        }
        let id = (at.len() / 3) as u32;
        at.extend_from_slice(&tris[i..i + 3]);
        cells.entry((fx as i64, fy as i64, fz as i64)).or_default().push(id);
        id
    };
    let mut faces = Vec::with_capacity(tris.len() / 9);
    for i in (0..tris.len().saturating_sub(8)).step_by(9) {
        let a = corner(i, &mut at);
        let b = corner(i + 3, &mut at);
        let c = corner(i + 6, &mut at);
        faces.push(Some([a, b, c]));
    }
    (at, faces)
}

fn flat(at: &[f64], faces: &[Option<Face>]) -> Vec<f64> {
    let mut out = Vec::with_capacity(faces.len() * 9);
    for f in faces.iter().flatten() {
        for &v in f {
            let v = 3 * v as usize;
            out.extend_from_slice(&at[v..v + 3]);
        }
    }
    out
}

/// flipSlivers: triangles with a corner within `weld` of their long side taken out, and the
/// triangle across that side split at the corner instead
fn flip_slivers(at: &[f64], faces: &mut [Option<Face>], weld: f64) {
    let mut side: Map<(u32, u32), u32> = Map::default();
    fn link(side: &mut Map<(u32, u32), u32>, faces: &[Option<Face>], t: usize) {
        if let Some(f) = faces[t] {
            for k in 0..3 {
                side.insert((f[k], f[(k + 1) % 3]), t as u32);
            }
        }
    }
    fn unlink(side: &mut Map<(u32, u32), u32>, faces: &[Option<Face>], t: usize) {
        if let Some(f) = faces[t] {
            for k in 0..3 {
                let key = (f[k], f[(k + 1) % 3]);
                if side.get(&key) == Some(&(t as u32)) {
                    side.remove(&key);
                }
            }
        }
    }
    for t in 0..faces.len() {
        link(&mut side, faces, t);
    }
    let d2 = |a: u32, b: u32| -> f64 {
        let (a, b) = (3 * a as usize, 3 * b as usize);
        let (x, y, z) = (at[a] - at[b], at[a + 1] - at[b + 1], at[a + 2] - at[b + 2]);
        x * x + y * y + z * z
    };
    // the face's index of the corner lying on its long side when it is flat, -1 when it isn't, -2 when two corners are one
    let flat_at = |f: Face| -> i32 {
        let [a, b, c] = f;
        if a == b || b == c || c == a {
            return -2;
        }
        let (a3, b3, c3) = (3 * a as usize, 3 * b as usize, 3 * c as usize);
        let u = [at[b3] - at[a3], at[b3 + 1] - at[a3 + 1], at[b3 + 2] - at[a3 + 2]];
        let v = [at[c3] - at[a3], at[c3 + 1] - at[a3 + 1], at[c3 + 2] - at[a3 + 2]];
        let twice = hypot3(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]);
        let sides = [d2(b, c), d2(c, a), d2(a, b)];
        let longest = sides.into_iter().fold(f64::NEG_INFINITY, js::max);
        // indexOf: strict equality, so NaN finds nothing, and then the TypeScript's sides[-1] is undefined
        let Some(k) = sides.iter().position(|&s| s == longest) else { return -1 };
        if twice / sides[k].sqrt() < weld {
            k as i32
        } else {
            -1
        }
    };
    for _pass in 0..3 {
        let mut flipped = 0;
        for t in 0..faces.len() {
            let Some(f) = faces[t] else { continue };
            let k = flat_at(f);
            if k == -1 {
                continue;
            }
            if k == -2 {
                unlink(&mut side, faces, t);
                faces[t] = None;
                continue;
            }
            let k = k as usize;
            // b lies on the side from c to a; the face across it runs a to c
            let b = f[k];
            let c = f[(k + 1) % 3];
            let a = f[(k + 2) % 3];
            let Some(&n) = side.get(&(a, c)) else { continue };
            let n = n as usize;
            let Some(g) = faces[n] else { continue };
            if n == t {
                continue;
            }
            let ia = g.iter().position(|&v| v == a).map_or(-1, |i| i as i32);
            let d = g[((ia + 2) % 3) as usize];
            let one: Face = [a, b, d];
            let two: Face = [b, c, d];
            if d == b || flat_at(one) != -1 || flat_at(two) != -1 {
                continue;
            }
            unlink(&mut side, faces, t);
            unlink(&mut side, faces, n);
            faces[t] = Some(one);
            faces[n] = Some(two);
            link(&mut side, faces, t);
            link(&mut side, faces, n);
            flipped += 1;
        }
        if flipped == 0 {
            break;
        }
    }
}

/// cleanMesh: sides shorter than `shortest` collapsed and flat triangles split into their neighbours
pub fn clean_mesh(tris: &[f64], shortest: f64) -> Vec<f64> {
    let (at, mut faces) = indexed(tris, shortest / 100.0);
    let mut into: Vec<u32> = (0..(at.len() / 3) as u32).collect();
    fn root(into: &mut [u32], mut v: u32) -> u32 {
        while into[v as usize] != v {
            let next = into[into[v as usize] as usize];
            into[v as usize] = next;
            v = next;
        }
        v
    }
    let near = |a: u32, b: u32| -> bool {
        let (a, b) = (3 * a as usize, 3 * b as usize);
        hypot3(at[a] - at[b], at[a + 1] - at[b + 1], at[a + 2] - at[b + 2]) < shortest
    };
    for f in faces.iter().flatten() {
        for k in 0..3 {
            let (a, b) = (root(&mut into, f[k]), root(&mut into, f[(k + 1) % 3]));
            if a != b && near(a, b) {
                into[a.max(b) as usize] = a.min(b);
            }
        }
    }
    for t in 0..faces.len() {
        let Some(f) = faces[t] else { continue };
        let g = [root(&mut into, f[0]), root(&mut into, f[1]), root(&mut into, f[2])];
        faces[t] = if g[0] == g[1] || g[1] == g[2] || g[2] == g[0] { None } else { Some(g) };
    }
    flip_slivers(&at, &mut faces, shortest / 10.0);
    flat(&at, &faces)
}

type Bounds = [f64; 6];

fn box_of<'a>(polys: impl IntoIterator<Item = &'a Poly>) -> Bounds {
    let mut b = [f64::INFINITY, f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY];
    for q in polys {
        for i in (0..q.p.len()).step_by(3) {
            for k in 0..3 {
                b[k] = js::min(b[k], q.p[i + k]);
                b[k + 3] = js::max(b[k + 3], q.p[i + k]);
            }
        }
    }
    b
}

fn apart(a: &Bounds, b: &Bounds, eps: f64) -> bool {
    a[0] > b[3] + eps || a[1] > b[4] + eps || a[2] > b[5] + eps || b[0] > a[3] + eps || b[1] > a[4] + eps || b[2] > a[5] + eps
}

/// clipNear: the parts of `polys` outside `tree`'s solid; those clear of `bounds` (the solid's) kept whole
fn clip_near(tree: &Tree, bounds: &Bounds, polys: Vec<Poly>, eps: f64) -> Vec<Poly> {
    let mut near = Vec::new();
    let mut out = Vec::new();
    for q in polys {
        if apart(&box_of([&q]), bounds, eps) {
            out.push(q);
        } else {
            near.push(q);
        }
    }
    out.extend(tree.clip(near));
    out
}

/// less: the closed solid `a` less the closed solid `b`, as faces
fn less(a: Vec<Poly>, b: Vec<Poly>, eps: f64) -> Vec<Poly> {
    let mut outside = Tree::new(eps);
    outside.build(a.iter().map(flip).collect());
    let mut tb = Tree::new(eps);
    tb.build(b.clone());
    let a_box = box_of(&a);
    let b_box = box_of(&b);
    let kept = clip_near(&tb, &b_box, a.into_iter().map(flipped).collect(), eps);
    let in_a = outside.clip(b.into_iter().filter(|q| !apart(&box_of([q]), &a_box, eps)).collect());
    let walls = outside.clip(in_a.into_iter().map(flipped).collect());
    kept.into_iter().chain(walls.into_iter().map(flipped)).map(flipped).collect()
}

/// more: the closed solids `a` and `b` together, as faces
fn more(a: Vec<Poly>, b: Vec<Poly>, eps: f64) -> Vec<Poly> {
    let mut ta = Tree::new(eps);
    ta.build(a.clone());
    let mut tb = Tree::new(eps);
    tb.build(b.clone());
    let a_box = box_of(&a);
    let b_box = box_of(&b);
    let mut kept = clip_near(&tb, &b_box, a, eps);
    let out_a = clip_near(&ta, &a_box, b, eps);
    let rest = clip_near(&ta, &a_box, out_a.into_iter().map(flipped).collect(), eps);
    kept.extend(rest.into_iter().map(flipped));
    kept
}

fn too_many(meshes: &[&[f64]], max: f64) -> bool {
    meshes.iter().map(|m| m.len()).sum::<usize>() as f64 / 9.0 > max
}

/// A boolean's result: triangles, 9 numbers each, and crease edges, 6 numbers each.
pub struct Mesh {
    pub triangles: Vec<f64>,
    pub edges: Vec<f64>,
}

/// finish: `result`'s faces as triangles back about the origin, with its crease edges
fn finish(result: Vec<Poly>, f: Frame, cos: f64) -> Mesh {
    let Frame { cx, cy, cz, eps } = f;
    let mut tris: Vec<f64> = Vec::new();
    for (p, fan) in stitch(result, eps * 10.0) {
        let n = p.len() / 3;
        if fan {
            let mut m = [0.0; 3];
            for (k, mk) in m.iter_mut().enumerate() {
                let mut s = 0.0;
                for i in 0..n {
                    s += p[3 * i + k];
                }
                *mk = s / n as f64;
            }
            for i in 0..n {
                let j = (i + 1) % n;
                tris.extend_from_slice(&[m[0] + cx, m[1] + cy, m[2] + cz, p[3 * i] + cx, p[3 * i + 1] + cy, p[3 * i + 2] + cz, p[3 * j] + cx, p[3 * j + 1] + cy, p[3 * j + 2] + cz]);
            }
            continue;
        }
        let mut i = 3;
        while i + 5 < p.len() {
            tris.extend_from_slice(&[p[0] + cx, p[1] + cy, p[2] + cz, p[i] + cx, p[i + 1] + cy, p[i + 2] + cz, p[i + 3] + cx, p[i + 4] + cy, p[i + 5] + cz]);
            i += 3;
        }
    }
    let (at, mut faces) = indexed(&tris, eps * 10.0);
    flip_slivers(&at, &mut faces, eps * 10.0);
    let triangles = flat(&at, &faces);
    let edges = crease_edges(&triangles, eps * 10.0, cos);
    Mesh { triangles, edges }
}

/// subtractMeshes: `a` with each of `cuts` taken away; None past `max` triangles. `cos` is
/// Math.cos of the crease angle (20°), from JavaScript, since libm's cos may differ in the last bit.
pub fn subtract(a: &[f64], cuts: &[&[f64]], max: f64, cos: f64) -> Option<Mesh> {
    let all: Vec<&[f64]> = std::iter::once(a).chain(cuts.iter().copied()).collect();
    if too_many(&all, max) {
        return None;
    }
    let Some(f) = frame_of(&all) else { return Some(Mesh { triangles: Vec::new(), edges: Vec::new() }) };
    let mut result = polys_of(&outward(a, 10.0 * f.eps), f.cx, f.cy, f.cz);
    for cut in cuts {
        result = less(result, polys_of(&outward(cut, 10.0 * f.eps), f.cx, f.cy, f.cz), f.eps);
    }
    Some(finish(result, f, cos))
}

/// intersectMeshes: the volume all of `meshes` enclose
pub fn intersect(meshes: &[&[f64]], max: f64, cos: f64) -> Option<Mesh> {
    if too_many(meshes, max) {
        return None;
    }
    let Some(f) = frame_of(meshes) else { return Some(Mesh { triangles: Vec::new(), edges: Vec::new() }) };
    let eps = f.eps;
    let mut result = polys_of(&outward(meshes[0], 10.0 * eps), f.cx, f.cy, f.cz);
    for m in &meshes[1..] {
        // an empty tree clips nothing away, so stop once nothing is left
        if result.is_empty() {
            break;
        }
        let mut ta = Tree::new(eps);
        ta.build(result);
        let mut tb = Tree::new(eps);
        tb.build(polys_of(&outward(m, 10.0 * eps), f.cx, f.cy, f.cz));
        ta.invert();
        tb.clip_to(&ta);
        tb.invert();
        ta.clip_to(&tb);
        tb.clip_to(&ta);
        ta.build(tb.all());
        ta.invert();
        result = ta.all();
    }
    Some(finish(result, f, cos))
}

/// trimmedMesh: the parts of `a` inside or outside the closed `cutter`, with no new faces where it's cut
pub fn trimmed(a: &[f64], cutter: &[f64], keep_inside: bool, max: f64, cos: f64) -> Option<Mesh> {
    if too_many(&[a, cutter], max) {
        return None;
    }
    let Some(f) = frame_of(&[a, cutter]) else { return Some(Mesh { triangles: Vec::new(), edges: Vec::new() }) };
    let mut tb = Tree::new(f.eps);
    tb.build(polys_of(&outward(cutter, 10.0 * f.eps), f.cx, f.cy, f.cz));
    if keep_inside {
        tb.invert();
    }
    let kept = tb.clip(polys_of(a, f.cx, f.cy, f.cz));
    Some(finish(kept, f, cos))
}

/// unionMeshes: the volume any of `meshes` enclose
pub fn union(meshes: &[&[f64]], max: f64, cos: f64) -> Option<Mesh> {
    if too_many(meshes, max) {
        return None;
    }
    let Some(f) = frame_of(meshes) else { return Some(Mesh { triangles: Vec::new(), edges: Vec::new() }) };
    let mut result = polys_of(&outward(meshes[0], 10.0 * f.eps), f.cx, f.cy, f.cz);
    for m in &meshes[1..] {
        result = more(result, polys_of(&outward(m, 10.0 * f.eps), f.cx, f.cy, f.cz), f.eps);
    }
    Some(finish(result, f, cos))
}

/// creaseEdges: sides two triangles share, welded at `weld`, where their faces meet at an angle
/// whose cosine is below `cos`
pub fn crease_edges(tris: &[f64], weld: f64, cos: f64) -> Vec<f64> {
    struct Side {
        at: [f64; 6],
        count: u32,
        n0: [f64; 3],
        n1: [f64; 3],
    }
    let key = |i: usize| weld_key(tris[i], tris[i + 1], tris[i + 2], weld);
    let mut index: Map<(Key3, Key3), u32> = Map::default();
    let mut sides: Vec<Side> = Vec::new();
    for i in (0..tris.len().saturating_sub(8)).step_by(9) {
        let (ux, uy, uz, vx, vy, vz) = (tris[i + 3] - tris[i], tris[i + 4] - tris[i + 1], tris[i + 5] - tris[i + 2], tris[i + 6] - tris[i], tris[i + 7] - tris[i + 1], tris[i + 8] - tris[i + 2]);
        let n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
        let len = hypot3(n[0], n[1], n[2]);
        if !(len > 0.0) {
            continue;
        }
        let unit = [n[0] / len, n[1] / len, n[2] / len];
        for (s, t) in [(i, i + 3), (i + 3, i + 6), (i + 6, i)] {
            let (ks, kt) = (key(s), key(t));
            if ks == kt {
                continue;
            }
            // the side either way round; the TypeScript orders its two keys as strings, any order does
            let k = if ks < kt { (ks, kt) } else { (kt, ks) };
            let next = sides.len() as u32;
            let at = *index.entry(k).or_insert(next) as usize;
            if at == sides.len() {
                sides.push(Side { at: [tris[s], tris[s + 1], tris[s + 2], tris[t], tris[t + 1], tris[t + 2]], count: 0, n0: [0.0; 3], n1: [0.0; 3] });
            }
            let side = &mut sides[at];
            match side.count {
                0 => side.n0 = unit,
                1 => side.n1 = unit,
                _ => {}
            }
            side.count += 1;
        }
    }
    let mut out = Vec::new();
    for s in &sides {
        if s.count == 2 && s.n0[0] * s.n1[0] + s.n0[1] * s.n1[1] + s.n0[2] * s.n1[2] < cos {
            out.extend_from_slice(&s.at);
        }
    }
    out
}
