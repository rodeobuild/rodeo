//! earcut 3.0.1 (Mapbox, ISC licence, https://github.com/mapbox/earcut), step for step, so a polygon gives the
//! same triangles, in the same order, as the JavaScript the TypeScript packages use. Its nodes live in an arena
//! (index NIL for null) in place of JavaScript's objects; its quirks are kept: the bounding box for the z-order
//! hash starts at the second point, and z-order takes ToInt32 of each coordinate.
//!
//! ISC License, Copyright (c) 2016, Mapbox. Permission to use, copy, modify, and/or distribute this software for any
//! purpose with or without fee is hereby granted, provided that the above copyright notice and this permission
//! notice appear in all copies. THE SOFTWARE IS PROVIDED "AS IS" AND ISC DISCLAIMS ALL WARRANTIES WITH REGARD TO
//! THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL ISC BE LIABLE
//! FOR ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS OF USE,
//! DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF OR IN
//! CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.

use rodeo_format::js;

const NIL: usize = usize::MAX;

/// JavaScript's `undefined`, as a coordinate: a read of data past its end (a flat list with an odd count, a dim of 2
/// over three numbers a point, reads `data[length]`). Arithmetic reads it as NaN, as undefined is; `===` does not:
/// undefined === undefined is true, NaN === NaN false. So it is a NaN with its own bits, and `same` tells them apart.
const UNDEF: f64 = f64::from_bits(0x7ff8_dead_0000_0000);

fn is_undef(x: f64) -> bool {
    x.to_bits() == UNDEF.to_bits()
}

/// `data[i]` as JavaScript reads it: undefined past the end.
fn at(data: &[f64], i: usize) -> f64 {
    data.get(i).copied().unwrap_or(UNDEF)
}

/// JavaScript's `===` on two coordinates (see UNDEF): NaN is never equal to NaN, undefined is equal to undefined.
fn same(a: f64, b: f64) -> bool {
    if a.is_nan() || b.is_nan() {
        return is_undef(a) && is_undef(b);
    }
    a == b
}

#[derive(Clone, Copy)]
struct Node {
    i: usize,
    x: f64,
    y: f64,
    prev: usize,
    next: usize,
    z: i32,
    prev_z: usize,
    next_z: usize,
    steiner: bool,
}

struct Earcut {
    n: Vec<Node>,
    triangles: Vec<usize>,
}

/// earcut(data, holeIndices, dim): the triangles of a polygon given as flat coordinates, as indices of its points.
pub fn earcut(data: &[f64], hole_indices: &[usize], dim: usize) -> Vec<usize> {
    let has_holes = !hole_indices.is_empty();
    let outer_len = if has_holes { hole_indices[0] * dim } else { data.len() };
    let mut e = Earcut { n: Vec::with_capacity(data.len() / dim.max(1) * 3 / 2 + 4), triangles: Vec::new() };
    let mut outer = e.linked_list(data, 0, outer_len, dim, true);
    if outer == NIL || e.n[outer].next == e.n[outer].prev {
        return e.triangles;
    }
    let (mut min_x, mut min_y, mut inv_size) = (f64::NAN, f64::NAN, 0.0);
    let mut hashed = false;
    if has_holes {
        outer = e.eliminate_holes(data, hole_indices, outer, dim);
    }
    if data.len() > 80 * dim {
        min_x = f64::INFINITY;
        min_y = f64::INFINITY;
        let mut max_x = f64::NEG_INFINITY;
        let mut max_y = f64::NEG_INFINITY;
        let mut i = dim;
        while i < outer_len {
            let x = at(data, i);
            let y = at(data, i + 1);
            if x < min_x {
                min_x = x;
            }
            if y < min_y {
                min_y = y;
            }
            if x > max_x {
                max_x = x;
            }
            if y > max_y {
                max_y = y;
            }
            i += dim;
        }
        inv_size = js::max(max_x - min_x, max_y - min_y);
        inv_size = if inv_size != 0.0 { 32767.0 / inv_size } else { 0.0 };
        hashed = true;
    }
    // `invSize` is falsy when 0 or NaN
    let inv = if hashed && inv_size != 0.0 && !inv_size.is_nan() { Some((min_x, min_y, inv_size)) } else { None };
    e.earcut_linked(outer, dim, inv, 0);
    e.triangles
}

fn z_order(x: f64, y: f64, min_x: f64, min_y: f64, inv_size: f64) -> i32 {
    let mut x = js::to_int32((x - min_x) * inv_size);
    let mut y = js::to_int32((y - min_y) * inv_size);
    x = (x | x.wrapping_shl(8)) & 0x00FF00FF;
    x = (x | x.wrapping_shl(4)) & 0x0F0F0F0F;
    x = (x | x.wrapping_shl(2)) & 0x33333333;
    x = (x | x.wrapping_shl(1)) & 0x55555555;
    y = (y | y.wrapping_shl(8)) & 0x00FF00FF;
    y = (y | y.wrapping_shl(4)) & 0x0F0F0F0F;
    y = (y | y.wrapping_shl(2)) & 0x33333333;
    y = (y | y.wrapping_shl(1)) & 0x55555555;
    x | y.wrapping_shl(1)
}

fn signed_area(data: &[f64], start: usize, end: usize, dim: usize) -> f64 {
    let mut sum = 0.0;
    if end < dim {
        return sum;
    }
    let mut j = end - dim;
    let mut i = start;
    while i < end {
        sum += (at(data, j) - at(data, i)) * (at(data, i + 1) + at(data, j + 1));
        j = i;
        i += dim;
    }
    sum
}

fn point_in_triangle(ax: f64, ay: f64, bx: f64, by: f64, cx: f64, cy: f64, px: f64, py: f64) -> bool {
    (cx - px) * (ay - py) >= (ax - px) * (cy - py) && (ax - px) * (by - py) >= (bx - px) * (ay - py) && (bx - px) * (cy - py) >= (cx - px) * (by - py)
}

fn point_in_triangle_except_first(ax: f64, ay: f64, bx: f64, by: f64, cx: f64, cy: f64, px: f64, py: f64) -> bool {
    !(same(ax, px) && same(ay, py)) && point_in_triangle(ax, ay, bx, by, cx, cy, px, py)
}

fn sign(n: f64) -> i32 {
    if n > 0.0 {
        1
    } else if n < 0.0 {
        -1
    } else {
        0
    }
}

/// a number's truthiness: not 0 and not NaN
fn truthy(n: f64) -> bool {
    n != 0.0 && !n.is_nan()
}

impl Earcut {
    fn create_node(&mut self, i: usize, x: f64, y: f64) -> usize {
        self.n.push(Node { i, x, y, prev: NIL, next: NIL, z: 0, prev_z: NIL, next_z: NIL, steiner: false });
        self.n.len() - 1
    }

    fn insert_node(&mut self, i: usize, x: f64, y: f64, last: usize) -> usize {
        let p = self.create_node(i, x, y);
        if last == NIL {
            self.n[p].prev = p;
            self.n[p].next = p;
        } else {
            let ln = self.n[last].next;
            self.n[p].next = ln;
            self.n[p].prev = last;
            self.n[ln].prev = p;
            self.n[last].next = p;
        }
        p
    }

    fn remove_node(&mut self, p: usize) {
        let (prev, next, pz, nz) = (self.n[p].prev, self.n[p].next, self.n[p].prev_z, self.n[p].next_z);
        self.n[next].prev = prev;
        self.n[prev].next = next;
        if pz != NIL {
            self.n[pz].next_z = nz;
        }
        if nz != NIL {
            self.n[nz].prev_z = pz;
        }
    }

    fn equals(&self, a: usize, b: usize) -> bool {
        same(self.n[a].x, self.n[b].x) && same(self.n[a].y, self.n[b].y)
    }

    fn area(&self, p: usize, q: usize, r: usize) -> f64 {
        let (p, q, r) = (&self.n[p], &self.n[q], &self.n[r]);
        (q.y - p.y) * (r.x - q.x) - (q.x - p.x) * (r.y - q.y)
    }

    fn linked_list(&mut self, data: &[f64], start: usize, end: usize, dim: usize, clockwise: bool) -> usize {
        let mut last = NIL;
        if clockwise == (signed_area(data, start, end, dim) > 0.0) {
            let mut i = start;
            while i < end {
                last = self.insert_node(i / dim, at(data, i), at(data, i + 1), last);
                i += dim;
            }
        } else if end >= dim {
            let mut i = end as isize - dim as isize;
            while i >= start as isize {
                let u = i as usize;
                last = self.insert_node(u / dim, at(data, u), at(data, u + 1), last);
                i -= dim as isize;
            }
        }
        if last != NIL && self.equals(last, self.n[last].next) {
            self.remove_node(last);
            last = self.n[last].next;
        }
        last
    }

    fn filter_points(&mut self, start: usize, end: usize) -> usize {
        if start == NIL {
            return start;
        }
        let mut end = if end == NIL { start } else { end };
        let mut p = start;
        loop {
            let mut again = false;
            let (pp, pn) = (self.n[p].prev, self.n[p].next);
            if !self.n[p].steiner && (self.equals(p, pn) || self.area(pp, p, pn) == 0.0) {
                self.remove_node(p);
                p = self.n[p].prev;
                end = p;
                if p == self.n[p].next {
                    break;
                }
                again = true;
            } else {
                p = self.n[p].next;
            }
            if !(again || p != end) {
                break;
            }
        }
        end
    }

    fn earcut_linked(&mut self, ear: usize, dim: usize, inv: Option<(f64, f64, f64)>, pass: u32) {
        if ear == NIL {
            return;
        }
        let mut ear = ear;
        if pass == 0 {
            if let Some((min_x, min_y, inv_size)) = inv {
                self.index_curve(ear, min_x, min_y, inv_size);
            }
        }
        let mut stop = ear;
        while self.n[ear].prev != self.n[ear].next {
            let prev = self.n[ear].prev;
            let next = self.n[ear].next;
            let is_ear = match inv {
                Some((min_x, min_y, inv_size)) => self.is_ear_hashed(ear, min_x, min_y, inv_size),
                None => self.is_ear(ear),
            };
            if is_ear {
                self.triangles.push(self.n[prev].i);
                self.triangles.push(self.n[ear].i);
                self.triangles.push(self.n[next].i);
                self.remove_node(ear);
                ear = self.n[next].next;
                stop = self.n[next].next;
                continue;
            }
            ear = next;
            if ear == stop {
                if pass == 0 {
                    let f = self.filter_points(ear, NIL);
                    self.earcut_linked(f, dim, inv, 1);
                } else if pass == 1 {
                    let f = self.filter_points(ear, NIL);
                    let e = self.cure_local_intersections(f);
                    self.earcut_linked(e, dim, inv, 2);
                } else if pass == 2 {
                    self.split_earcut(ear, dim, inv);
                }
                break;
            }
        }
    }

    fn is_ear(&self, ear: usize) -> bool {
        let a = self.n[ear].prev;
        let b = ear;
        let c = self.n[ear].next;
        if self.area(a, b, c) >= 0.0 {
            return false;
        }
        let (ax, bx, cx, ay, by, cy) = (self.n[a].x, self.n[b].x, self.n[c].x, self.n[a].y, self.n[b].y, self.n[c].y);
        let x0 = js::min(js::min(ax, bx), cx);
        let y0 = js::min(js::min(ay, by), cy);
        let x1 = js::max(js::max(ax, bx), cx);
        let y1 = js::max(js::max(ay, by), cy);
        let mut p = self.n[c].next;
        while p != a {
            let (px, py) = (self.n[p].x, self.n[p].y);
            if px >= x0 && px <= x1 && py >= y0 && py <= y1 && point_in_triangle_except_first(ax, ay, bx, by, cx, cy, px, py) && self.area(self.n[p].prev, p, self.n[p].next) >= 0.0 {
                return false;
            }
            p = self.n[p].next;
        }
        true
    }

    fn is_ear_hashed(&self, ear: usize, min_x: f64, min_y: f64, inv_size: f64) -> bool {
        let a = self.n[ear].prev;
        let b = ear;
        let c = self.n[ear].next;
        if self.area(a, b, c) >= 0.0 {
            return false;
        }
        let (ax, bx, cx, ay, by, cy) = (self.n[a].x, self.n[b].x, self.n[c].x, self.n[a].y, self.n[b].y, self.n[c].y);
        let x0 = js::min(js::min(ax, bx), cx);
        let y0 = js::min(js::min(ay, by), cy);
        let x1 = js::max(js::max(ax, bx), cx);
        let y1 = js::max(js::max(ay, by), cy);
        let min_z = z_order(x0, y0, min_x, min_y, inv_size);
        let max_z = z_order(x1, y1, min_x, min_y, inv_size);
        let inside = |p: usize| -> bool {
            let (px, py) = (self.n[p].x, self.n[p].y);
            px >= x0 && px <= x1 && py >= y0 && py <= y1 && p != a && p != c && point_in_triangle_except_first(ax, ay, bx, by, cx, cy, px, py) && self.area(self.n[p].prev, p, self.n[p].next) >= 0.0
        };
        let mut p = self.n[ear].prev_z;
        let mut n = self.n[ear].next_z;
        while p != NIL && self.n[p].z >= min_z && n != NIL && self.n[n].z <= max_z {
            if inside(p) {
                return false;
            }
            p = self.n[p].prev_z;
            if inside(n) {
                return false;
            }
            n = self.n[n].next_z;
        }
        while p != NIL && self.n[p].z >= min_z {
            if inside(p) {
                return false;
            }
            p = self.n[p].prev_z;
        }
        while n != NIL && self.n[n].z <= max_z {
            if inside(n) {
                return false;
            }
            n = self.n[n].next_z;
        }
        true
    }

    fn cure_local_intersections(&mut self, start: usize) -> usize {
        let mut start = start;
        let mut p = start;
        loop {
            let a = self.n[p].prev;
            let b = self.n[self.n[p].next].next;
            let pn = self.n[p].next;
            if !self.equals(a, b) && self.intersects(a, p, pn, b) && self.locally_inside(a, b) && self.locally_inside(b, a) {
                self.triangles.push(self.n[a].i);
                self.triangles.push(self.n[p].i);
                self.triangles.push(self.n[b].i);
                self.remove_node(p);
                let pn = self.n[p].next;
                self.remove_node(pn);
                p = b;
                start = b;
            }
            p = self.n[p].next;
            if p == start {
                break;
            }
        }
        self.filter_points(p, NIL)
    }

    fn split_earcut(&mut self, start: usize, dim: usize, inv: Option<(f64, f64, f64)>) {
        let mut a = start;
        loop {
            let mut b = self.n[self.n[a].next].next;
            while b != self.n[a].prev {
                if self.n[a].i != self.n[b].i && self.is_valid_diagonal(a, b) {
                    let mut c = self.split_polygon(a, b);
                    let an = self.n[a].next;
                    a = self.filter_points(a, an);
                    let cn = self.n[c].next;
                    c = self.filter_points(c, cn);
                    self.earcut_linked(a, dim, inv, 0);
                    self.earcut_linked(c, dim, inv, 0);
                    return;
                }
                b = self.n[b].next;
            }
            a = self.n[a].next;
            if a == start {
                break;
            }
        }
    }

    fn eliminate_holes(&mut self, data: &[f64], hole_indices: &[usize], outer: usize, dim: usize) -> usize {
        let mut queue = Vec::with_capacity(hole_indices.len());
        let len = hole_indices.len();
        for i in 0..len {
            let start = hole_indices[i] * dim;
            let end = if i < len - 1 { hole_indices[i + 1] * dim } else { data.len() };
            let list = self.linked_list(data, start, end, dim, false);
            // a hole with no points: earcut reads `list.next` of undefined there and throws, so the module does too
            if list == NIL {
                panic!("earcut: a hole with no points (the TypeScript throws)");
            }
            if list == self.n[list].next {
                self.n[list].steiner = true;
            }
            queue.push(self.get_leftmost(list));
        }
        // queue.sort(compareXYSlope): V8's sort, which takes the comparator's NaN as 0 and never panics
        js::sort_by(&mut queue, |&a, &b| self.compare_xy_slope(a, b));
        let mut outer = outer;
        for &h in &queue {
            outer = self.eliminate_hole(h, outer);
        }
        outer
    }

    fn compare_xy_slope(&self, a: usize, b: usize) -> f64 {
        let (na, nb) = (&self.n[a], &self.n[b]);
        let mut result = na.x - nb.x;
        if result == 0.0 {
            result = na.y - nb.y;
            if result == 0.0 {
                let (an, bn) = (&self.n[na.next], &self.n[nb.next]);
                let a_slope = (an.y - na.y) / (an.x - na.x);
                let b_slope = (bn.y - nb.y) / (bn.x - nb.x);
                result = a_slope - b_slope;
            }
        }
        result
    }

    fn eliminate_hole(&mut self, hole: usize, outer: usize) -> usize {
        let bridge = self.find_hole_bridge(hole, outer);
        if bridge == NIL {
            return outer;
        }
        let bridge_reverse = self.split_polygon(bridge, hole);
        let brn = self.n[bridge_reverse].next;
        self.filter_points(bridge_reverse, brn);
        let bn = self.n[bridge].next;
        self.filter_points(bridge, bn)
    }

    fn find_hole_bridge(&self, hole: usize, outer: usize) -> usize {
        let mut p = outer;
        let hx = self.n[hole].x;
        let hy = self.n[hole].y;
        let mut qx = f64::NEG_INFINITY;
        let mut m = NIL;
        if self.equals(hole, p) {
            return p;
        }
        loop {
            let pn = self.n[p].next;
            if self.equals(hole, pn) {
                return pn;
            } else if hy <= self.n[p].y && hy >= self.n[pn].y && !same(self.n[pn].y, self.n[p].y) {
                let x = self.n[p].x + (hy - self.n[p].y) * (self.n[pn].x - self.n[p].x) / (self.n[pn].y - self.n[p].y);
                if x <= hx && x > qx {
                    qx = x;
                    m = if self.n[p].x < self.n[pn].x { p } else { pn };
                    if x == hx {
                        return m;
                    }
                }
            }
            p = pn;
            if p == outer {
                break;
            }
        }
        if m == NIL {
            return NIL;
        }
        let stop = m;
        let mx = self.n[m].x;
        let my = self.n[m].y;
        let mut tan_min = f64::INFINITY;
        p = m;
        loop {
            let (px, py) = (self.n[p].x, self.n[p].y);
            if hx >= px && px >= mx && !same(hx, px) && point_in_triangle(if hy < my { hx } else { qx }, hy, mx, my, if hy < my { qx } else { hx }, hy, px, py) {
                let tan = (hy - py).abs() / (hx - px);
                if self.locally_inside(p, hole) && (tan < tan_min || (tan == tan_min && (px > self.n[m].x || (px == self.n[m].x && self.sector_contains_sector(m, p))))) {
                    m = p;
                    tan_min = tan;
                }
            }
            p = self.n[p].next;
            if p == stop {
                break;
            }
        }
        m
    }

    fn sector_contains_sector(&self, m: usize, p: usize) -> bool {
        self.area(self.n[m].prev, m, self.n[p].prev) < 0.0 && self.area(self.n[p].next, m, self.n[m].next) < 0.0
    }

    fn index_curve(&mut self, start: usize, min_x: f64, min_y: f64, inv_size: f64) {
        let mut p = start;
        loop {
            if self.n[p].z == 0 {
                self.n[p].z = z_order(self.n[p].x, self.n[p].y, min_x, min_y, inv_size);
            }
            self.n[p].prev_z = self.n[p].prev;
            self.n[p].next_z = self.n[p].next;
            p = self.n[p].next;
            if p == start {
                break;
            }
        }
        let pz = self.n[p].prev_z;
        self.n[pz].next_z = NIL;
        self.n[p].prev_z = NIL;
        self.sort_linked(p);
    }

    fn sort_linked(&mut self, list: usize) -> usize {
        let mut list = list;
        let mut in_size = 1usize;
        loop {
            let mut p = list;
            let mut e;
            list = NIL;
            let mut tail = NIL;
            let mut num_merges = 0;
            while p != NIL {
                num_merges += 1;
                let mut q = p;
                let mut p_size = 0;
                for _ in 0..in_size {
                    p_size += 1;
                    q = self.n[q].next_z;
                    if q == NIL {
                        break;
                    }
                }
                let mut q_size = in_size;
                while p_size > 0 || (q_size > 0 && q != NIL) {
                    if p_size != 0 && (q_size == 0 || q == NIL || self.n[p].z <= self.n[q].z) {
                        e = p;
                        p = self.n[p].next_z;
                        p_size -= 1;
                    } else {
                        e = q;
                        q = self.n[q].next_z;
                        q_size -= 1;
                    }
                    if tail != NIL {
                        self.n[tail].next_z = e;
                    } else {
                        list = e;
                    }
                    self.n[e].prev_z = tail;
                    tail = e;
                }
                p = q;
            }
            self.n[tail].next_z = NIL;
            in_size *= 2;
            if num_merges <= 1 {
                break;
            }
        }
        list
    }

    fn get_leftmost(&self, start: usize) -> usize {
        let mut p = start;
        let mut leftmost = start;
        loop {
            if self.n[p].x < self.n[leftmost].x || (same(self.n[p].x, self.n[leftmost].x) && self.n[p].y < self.n[leftmost].y) {
                leftmost = p;
            }
            p = self.n[p].next;
            if p == start {
                break;
            }
        }
        leftmost
    }

    fn is_valid_diagonal(&self, a: usize, b: usize) -> bool {
        let (na, nb) = (&self.n[a], &self.n[b]);
        self.n[na.next].i != nb.i
            && self.n[na.prev].i != nb.i
            && !self.intersects_polygon(a, b)
            && ((self.locally_inside(a, b) && self.locally_inside(b, a) && self.middle_inside(a, b) && (truthy(self.area(na.prev, a, nb.prev)) || truthy(self.area(a, nb.prev, b))))
                || (self.equals(a, b) && self.area(na.prev, a, na.next) > 0.0 && self.area(nb.prev, b, nb.next) > 0.0))
    }

    fn intersects(&self, p1: usize, q1: usize, p2: usize, q2: usize) -> bool {
        let o1 = sign(self.area(p1, q1, p2));
        let o2 = sign(self.area(p1, q1, q2));
        let o3 = sign(self.area(p2, q2, p1));
        let o4 = sign(self.area(p2, q2, q1));
        if o1 != o2 && o3 != o4 {
            return true;
        }
        if o1 == 0 && self.on_segment(p1, p2, q1) {
            return true;
        }
        if o2 == 0 && self.on_segment(p1, q2, q1) {
            return true;
        }
        if o3 == 0 && self.on_segment(p2, p1, q2) {
            return true;
        }
        if o4 == 0 && self.on_segment(p2, q1, q2) {
            return true;
        }
        false
    }

    fn on_segment(&self, p: usize, q: usize, r: usize) -> bool {
        let (p, q, r) = (&self.n[p], &self.n[q], &self.n[r]);
        q.x <= js::max(p.x, r.x) && q.x >= js::min(p.x, r.x) && q.y <= js::max(p.y, r.y) && q.y >= js::min(p.y, r.y)
    }

    fn intersects_polygon(&self, a: usize, b: usize) -> bool {
        let mut p = a;
        let (ai, bi) = (self.n[a].i, self.n[b].i);
        loop {
            let pn = self.n[p].next;
            if self.n[p].i != ai && self.n[pn].i != ai && self.n[p].i != bi && self.n[pn].i != bi && self.intersects(p, pn, a, b) {
                return true;
            }
            p = pn;
            if p == a {
                break;
            }
        }
        false
    }

    fn locally_inside(&self, a: usize, b: usize) -> bool {
        let (ap, an) = (self.n[a].prev, self.n[a].next);
        if self.area(ap, a, an) < 0.0 {
            self.area(a, b, an) >= 0.0 && self.area(a, ap, b) >= 0.0
        } else {
            self.area(a, b, ap) < 0.0 || self.area(a, an, b) < 0.0
        }
    }

    fn middle_inside(&self, a: usize, b: usize) -> bool {
        let mut p = a;
        let mut inside = false;
        let px = (self.n[a].x + self.n[b].x) / 2.0;
        let py = (self.n[a].y + self.n[b].y) / 2.0;
        loop {
            let pn = self.n[p].next;
            let (p_, n_) = (&self.n[p], &self.n[pn]);
            if ((p_.y > py) != (n_.y > py)) && !same(n_.y, p_.y) && (px < (n_.x - p_.x) * (py - p_.y) / (n_.y - p_.y) + p_.x) {
                inside = !inside;
            }
            p = pn;
            if p == a {
                break;
            }
        }
        inside
    }

    fn split_polygon(&mut self, a: usize, b: usize) -> usize {
        let a2 = self.create_node(self.n[a].i, self.n[a].x, self.n[a].y);
        let b2 = self.create_node(self.n[b].i, self.n[b].x, self.n[b].y);
        let an = self.n[a].next;
        let bp = self.n[b].prev;
        self.n[a].next = b;
        self.n[b].prev = a;
        self.n[a2].next = an;
        self.n[an].prev = a2;
        self.n[b2].next = a2;
        self.n[a2].prev = b2;
        self.n[bp].next = b2;
        self.n[b2].prev = bp;
        b2
    }
}
