//! polygon-clipping 0.15.7 (Mike Fogel, MIT: "The MIT License (MIT), Copyright (c) 2018 Mike Fogel", and the martinez
//! code it forked from, Copyright (c) 2016 Alexander Milevski), step for step as dist/polygon-clipping.esm.js runs it:
//! the same comparisons in the same order, the same splay trees (splay.rs), the same orient2d (robust.rs), the same
//! sort (js::sort_by), so the rings come out with the same points in the same order, to the bit.
//!
//! Objects become arenas with indices, NIL for null: points (the point objects of JavaScript, whose identity matters:
//! `===` on points is index equality), sweep events, segments, rings and polygons of the input, and of the output.
//! The module-wide state of the JavaScript (the segment id counter, the rounder, the operation) is kept the same way:
//! the segment ids run on across calls, as JavaScript's do, and the rounder is reset at the start and the end of
//! each run.
//!
//! The JavaScript's `throw`s are `Err` with the same messages. Where JavaScript would throw a TypeError on a null
//! (a consumed segment's rings, say), the message JavaScript gives is returned. A sweep that runs deeper than the
//! JavaScript engine's stack allows is not reproduced: the recursion here is the JavaScript's, but it is limited by
//! Rust's stack.

use std::rc::Rc;
use std::sync::atomic::{AtomicU64, Ordering};

use crate::js;
use crate::robust::orient2d;
use crate::splay::{Tree, NIL};

pub type Pair = [f64; 2];
pub type Ring = Vec<Pair>;
pub type Poly = Vec<Ring>;
pub type MultiPoly = Vec<Poly>;

const ERR_INPUT: &str = "Input geometry is not a valid Polygon or MultiPolygon";
const MAX_QUEUE_SIZE: usize = 1_000_000;
const MAX_SWEEPLINE_SEGMENTS: usize = 1_000_000;
const NULL_LENGTH: &str = "Cannot read properties of null (reading 'length')";
/// the RangeError JavaScript throws when its recursion never ends (a ring that encloses itself, through a cycle)
const RANGE_STACK: &str = "Maximum call stack size exceeded";

/// polygon-clipping's `segmentId`: module-wide, never reset, so ids run on across calls (messages quote them).
static SEGMENT_ID: AtomicU64 = AtomicU64::new(0);

#[derive(Clone, Copy, PartialEq)]
enum Op {
    Union,
    Intersection,
    Xor,
    Difference,
}

#[derive(Clone, Copy)]
struct BBox {
    ll: Pair,
    ur: Pair,
}

/// A point object: its coordinates, and the sweep events at it (`events` is set once an event is made at it, as
/// `point.events` is in JavaScript; `linked` says so).
struct Point {
    x: f64,
    y: f64,
    linked: bool,
    events: Vec<usize>,
}

struct Event {
    point: usize,
    is_left: bool,
    segment: usize,
    other_se: usize,
    consumed_by: usize,
}

struct Seg {
    id: u64,
    left_se: usize,
    right_se: usize,
    /// None once consumed (JavaScript's null)
    rings: Option<Vec<usize>>,
    windings: Option<Vec<i64>>,
    prev: usize,
    consumed_by: usize,
    ring_out: usize,
    /// JavaScript's `_prevInResult`: undefined (None), null (Some(None)) or a segment
    prev_in_result: Option<Option<usize>>,
    before: Option<Rc<State>>,
    after: Option<Rc<State>>,
    in_result: Option<bool>,
}

#[derive(Default)]
struct State {
    rings: Vec<usize>,
    windings: Vec<i64>,
    multi_polys: Vec<usize>,
}

struct RingIn {
    poly: usize,
    is_exterior: bool,
    segments: Vec<usize>,
    bbox: BBox,
}

struct PolyIn {
    exterior: usize,
    interiors: Vec<usize>,
    bbox: BBox,
    multi: usize,
}

struct MultiIn {
    polys: Vec<usize>,
    bbox: BBox,
    is_subject: bool,
}

struct RingOut {
    events: Vec<usize>,
    /// index of the PolyOut, NIL for null
    poly: usize,
    is_exterior: Option<bool>,
    enclosing: Option<Option<usize>>,
    /// set while isExteriorRing (enclosing_ring) is running on this ring: a call on it again never returns in
    /// JavaScript, so it throws the RangeError
    busy_ext: bool,
    busy_enc: bool,
}

struct PolyOut {
    exterior: usize,
    interiors: Vec<usize>,
}

// ---- JavaScript's arithmetic and comparators ----------------------------------------------------------------------

fn is_in_bbox(b: &BBox, p: Pair) -> bool {
    b.ll[0] <= p[0] && p[0] <= b.ur[0] && b.ll[1] <= p[1] && p[1] <= b.ur[1]
}

/// getBboxOverlap: the overlap of two boxes, or None.
fn bbox_overlap(b1: &BBox, b2: &BBox) -> Option<BBox> {
    if b2.ur[0] < b1.ll[0] || b1.ur[0] < b2.ll[0] || b2.ur[1] < b1.ll[1] || b1.ur[1] < b2.ll[1] {
        return None;
    }
    let lower_x = if b1.ll[0] < b2.ll[0] { b2.ll[0] } else { b1.ll[0] };
    let upper_x = if b1.ur[0] < b2.ur[0] { b1.ur[0] } else { b2.ur[0] };
    let lower_y = if b1.ll[1] < b2.ll[1] { b2.ll[1] } else { b1.ll[1] };
    let upper_y = if b1.ur[1] < b2.ur[1] { b1.ur[1] } else { b2.ur[1] };
    Some(BBox { ll: [lower_x, lower_y], ur: [upper_x, upper_y] })
}

const EPS: f64 = f64::EPSILON;
const EPS_SQ: f64 = EPS * EPS;

/// the FLP comparator: "equal" within a rounding error (used by the coordinate rounder only)
fn flp_cmp(a: f64, b: f64) -> i32 {
    if -EPS < a && a < EPS && -EPS < b && b < EPS {
        return 0;
    }
    let ab = a - b;
    if ab * ab < EPS_SQ * a * b {
        return 0;
    }
    if a < b {
        -1
    } else {
        1
    }
}

/// splaytree's default comparator for numbers (NaN compares equal to everything, as there)
fn default_cmp(a: f64, b: f64) -> i32 {
    if a > b {
        1
    } else if a < b {
        -1
    } else {
        0
    }
}

/// SweepEvent.comparePoints
fn compare_points(a: Pair, b: Pair) -> i32 {
    if a[0] < b[0] {
        return -1;
    }
    if a[0] > b[0] {
        return 1;
    }
    if a[1] < b[1] {
        return -1;
    }
    if a[1] > b[1] {
        return 1;
    }
    0
}

fn cross(a: Pair, b: Pair) -> f64 {
    a[0] * b[1] - a[1] * b[0]
}

fn dot(a: Pair, b: Pair) -> f64 {
    a[0] * b[0] + a[1] * b[1]
}

fn length(v: Pair) -> f64 {
    dot(v, v).sqrt()
}

fn sine_of_angle(shared: Pair, base: Pair, angle: Pair) -> f64 {
    let vb = [base[0] - shared[0], base[1] - shared[1]];
    let va = [angle[0] - shared[0], angle[1] - shared[1]];
    cross(va, vb) / length(va) / length(vb)
}

fn cosine_of_angle(shared: Pair, base: Pair, angle: Pair) -> f64 {
    let vb = [base[0] - shared[0], base[1] - shared[1]];
    let va = [angle[0] - shared[0], angle[1] - shared[1]];
    dot(va, vb) / length(va) / length(vb)
}

fn horizontal_intersection(pt: Pair, v: Pair, y: f64) -> Option<Pair> {
    if v[1] == 0.0 {
        return None;
    }
    Some([pt[0] + v[0] / v[1] * (y - pt[1]), y])
}

fn vertical_intersection(pt: Pair, v: Pair, x: f64) -> Option<Pair> {
    if v[0] == 0.0 {
        return None;
    }
    Some([x, pt[1] + v[1] / v[0] * (x - pt[0])])
}

/// intersection(pt1, v1, pt2, v2): where two lines meet, or None when parallel
fn line_intersection(pt1: Pair, v1: Pair, pt2: Pair, v2: Pair) -> Option<Pair> {
    if v1[0] == 0.0 {
        return vertical_intersection(pt2, v2, pt1[0]);
    }
    if v2[0] == 0.0 {
        return vertical_intersection(pt1, v1, pt2[0]);
    }
    if v1[1] == 0.0 {
        return horizontal_intersection(pt2, v2, pt1[1]);
    }
    if v2[1] == 0.0 {
        return horizontal_intersection(pt1, v1, pt2[1]);
    }
    let kross = cross(v1, v2);
    if kross == 0.0 {
        return None;
    }
    let ve = [pt2[0] - pt1[0], pt2[1] - pt1[1]];
    let d1 = cross(ve, v1) / kross;
    let d2 = cross(ve, v2) / kross;
    let x1 = pt1[0] + d2 * v1[0];
    let x2 = pt2[0] + d1 * v2[0];
    let y1 = pt1[1] + d2 * v1[1];
    let y2 = pt2[1] + d1 * v2[1];
    Some([(x1 + x2) / 2.0, (y1 + y2) / 2.0])
}

/// The rounder's splay tree of one coordinate (CoordRounder): a coordinate near one already seen is snapped to it.
fn round_coord(tree: &mut Tree<f64>, coord: f64) -> f64 {
    let node = tree.add(coord, &mut default_cmp);
    if let Some(prev) = tree.prev(node, &mut default_cmp) {
        if flp_cmp(tree.key(node), tree.key(prev)) == 0 {
            tree.remove(coord, &mut default_cmp);
            return tree.key(prev);
        }
    }
    if let Some(next) = tree.next(node, &mut default_cmp) {
        if flp_cmp(tree.key(node), tree.key(next)) == 0 {
            tree.remove(coord, &mut default_cmp);
            return tree.key(next);
        }
    }
    coord
}

/// PtRounder: a rounder for x and one for y. CoordRounder's constructor rounds 0 first.
struct Rounder {
    x: Tree<f64>,
    y: Tree<f64>,
}

fn coord_rounder() -> Tree<f64> {
    let mut t = Tree::new();
    round_coord(&mut t, 0.0);
    t
}

impl Rounder {
    fn new() -> Rounder {
        Rounder { x: coord_rounder(), y: coord_rounder() }
    }
}

/// `new SplayTree(...)` for the sweep queue and sweep line: keys are arena indices, comparators are on `Geo`.
fn num(x: f64) -> String {
    js::num_to_string(x)
}

// ---- the arenas: points, events and segments, with the methods on them that only touch those ---------------------

struct Geo {
    pts: Vec<Point>,
    evs: Vec<Event>,
    segs: Vec<Seg>,
    rounder: Rounder,
}

impl Geo {
    fn xy(&self, p: usize) -> Pair {
        [self.pts[p].x, self.pts[p].y]
    }

    /// rounder.round(x, y): a new point object
    fn round_pt(&mut self, x: f64, y: f64) -> usize {
        let rx = round_coord(&mut self.rounder.x, x);
        let ry = round_coord(&mut self.rounder.y, y);
        self.pts.push(Point { x: rx, y: ry, linked: false, events: Vec::new() });
        self.pts.len() - 1
    }

    fn lpt(&self, s: usize) -> usize {
        self.evs[self.segs[s].left_se].point
    }

    fn rpt(&self, s: usize) -> usize {
        self.evs[self.segs[s].right_se].point
    }

    fn lxy(&self, s: usize) -> Pair {
        self.xy(self.lpt(s))
    }

    fn rxy(&self, s: usize) -> Pair {
        self.xy(self.rpt(s))
    }

    fn new_event(&mut self, point: usize, is_left: bool) -> usize {
        let e = self.evs.len();
        self.evs.push(Event { point, is_left, segment: NIL, other_se: NIL, consumed_by: NIL });
        let p = &mut self.pts[point];
        p.linked = true;
        p.events.push(e);
        e
    }

    fn new_segment(&mut self, left_se: usize, right_se: usize, rings: Vec<usize>, windings: Vec<i64>) -> usize {
        let id = SEGMENT_ID.fetch_add(1, Ordering::Relaxed) + 1;
        let s = self.segs.len();
        self.segs.push(Seg {
            id,
            left_se,
            right_se,
            rings: Some(rings),
            windings: Some(windings),
            prev: NIL,
            consumed_by: NIL,
            ring_out: NIL,
            prev_in_result: None,
            before: None,
            after: None,
            in_result: None,
        });
        self.evs[left_se].segment = s;
        self.evs[left_se].other_se = right_se;
        self.evs[right_se].segment = s;
        self.evs[right_se].other_se = left_se;
        s
    }

    /// Segment.fromRing
    fn from_ring(&mut self, pt1: usize, pt2: usize, ring: usize) -> Result<usize, String> {
        let c = compare_points(self.xy(pt1), self.xy(pt2));
        let (left, right, winding) = if c < 0 {
            (pt1, pt2, 1)
        } else if c > 0 {
            (pt2, pt1, -1)
        } else {
            let p = self.xy(pt1);
            return Err(format!("Tried to create degenerate segment at [{}, {}]", num(p[0]), num(p[1])));
        };
        let le = self.new_event(left, true);
        let re = self.new_event(right, false);
        Ok(self.new_segment(le, re, vec![ring], vec![winding]))
    }

    /// Segment.bbox
    fn bbox(&self, s: usize) -> BBox {
        let l = self.lxy(s);
        let r = self.rxy(s);
        let (y1, y2) = (l[1], r[1]);
        BBox {
            ll: [l[0], if y1 < y2 { y1 } else { y2 }],
            ur: [r[0], if y1 > y2 { y1 } else { y2 }],
        }
    }

    fn vector(&self, s: usize) -> Pair {
        let l = self.lxy(s);
        let r = self.rxy(s);
        [r[0] - l[0], r[1] - l[1]]
    }

    fn is_an_endpoint(&self, s: usize, p: Pair) -> bool {
        let l = self.lxy(s);
        let r = self.rxy(s);
        (p[0] == l[0] && p[1] == l[1]) || (p[0] == r[0] && p[1] == r[1])
    }

    /// Segment.comparePoint: 1 above the segment, 0 colinear, -1 below
    fn compare_point(&self, s: usize, p: Pair) -> i32 {
        if self.is_an_endpoint(s, p) {
            return 0;
        }
        let l = self.lxy(s);
        let r = self.rxy(s);
        let v = [r[0] - l[0], r[1] - l[1]];
        if l[0] == r[0] {
            if p[0] == l[0] {
                return 0;
            }
            return if p[0] < l[0] { 1 } else { -1 };
        }
        let y_dist = (p[1] - l[1]) / v[1];
        let x_from_y_dist = l[0] + y_dist * v[0];
        if p[0] == x_from_y_dist {
            return 0;
        }
        let x_dist = (p[0] - l[0]) / v[0];
        let y_from_x_dist = l[1] + x_dist * v[1];
        if p[1] == y_from_x_dist {
            return 0;
        }
        if p[1] < y_from_x_dist {
            -1
        } else {
            1
        }
    }

    /// Segment.compare: the order of segments in the sweep line
    fn seg_compare(&self, a: usize, b: usize) -> i32 {
        let al = self.lxy(a);
        let ar = self.rxy(a);
        let bl = self.lxy(b);
        let br = self.rxy(b);
        let (alx, arx, aly, ary) = (al[0], ar[0], al[1], ar[1]);
        let (blx, brx, bly, bry) = (bl[0], br[0], bl[1], br[1]);

        if brx < alx {
            return 1;
        }
        if arx < blx {
            return -1;
        }

        if alx < blx {
            if bly < aly && bly < ary {
                return 1;
            }
            if bly > aly && bly > ary {
                return -1;
            }
            let a_cmp_bleft = self.compare_point(a, bl);
            if a_cmp_bleft < 0 {
                return 1;
            }
            if a_cmp_bleft > 0 {
                return -1;
            }
            let b_cmp_aright = self.compare_point(b, ar);
            if b_cmp_aright != 0 {
                return b_cmp_aright;
            }
            return -1;
        }

        if alx > blx {
            if aly < bly && aly < bry {
                return -1;
            }
            if aly > bly && aly > bry {
                return 1;
            }
            let b_cmp_aleft = self.compare_point(b, al);
            if b_cmp_aleft != 0 {
                return b_cmp_aleft;
            }
            let a_cmp_bright = self.compare_point(a, br);
            if a_cmp_bright < 0 {
                return 1;
            }
            if a_cmp_bright > 0 {
                return -1;
            }
            return 1;
        }

        if aly < bly {
            return -1;
        }
        if aly > bly {
            return 1;
        }

        if arx < brx {
            let b_cmp_aright = self.compare_point(b, ar);
            if b_cmp_aright != 0 {
                return b_cmp_aright;
            }
        }

        if arx > brx {
            let a_cmp_bright = self.compare_point(a, br);
            if a_cmp_bright < 0 {
                return 1;
            }
            if a_cmp_bright > 0 {
                return -1;
            }
        }

        if arx != brx {
            let ay = ary - aly;
            let ax = arx - alx;
            let by = bry - bly;
            let bx = brx - blx;
            if ay > ax && by < bx {
                return 1;
            }
            if ay < ax && by > bx {
                return -1;
            }
        }

        if arx > brx {
            return 1;
        }
        if arx < brx {
            return -1;
        }

        if ary < bry {
            return -1;
        }
        if ary > bry {
            return 1;
        }

        let (ia, ib) = (self.segs[a].id, self.segs[b].id);
        if ia < ib {
            return -1;
        }
        if ia > ib {
            return 1;
        }
        0
    }

    /// SweepEvent.compare: the order of the sweep queue. It may link two events at equal points (a side effect the
    /// order of the queue depends on), so it is not a pure function.
    fn sweep_event_compare(&mut self, a: usize, b: usize) -> i32 {
        let (pa, pb) = (self.evs[a].point, self.evs[b].point);
        let c = compare_points(self.xy(pa), self.xy(pb));
        if c != 0 {
            return c;
        }
        if pa != pb {
            self.link(a, b);
        }
        let (la, lb) = (self.evs[a].is_left, self.evs[b].is_left);
        if la != lb {
            return if la { 1 } else { -1 };
        }
        let (sa, sb) = (self.evs[a].segment, self.evs[b].segment);
        self.seg_compare(sa, sb)
    }

    /// SweepEvent.link: `a` takes the events at `b`'s point, then checks for segments that now consume each other.
    fn link(&mut self, a: usize, b: usize) {
        let this_pt = self.evs[a].point;
        let other_pt = self.evs[b].point;
        let n = self.pts[other_pt].events.len();
        for i in 0..n {
            let evt = self.pts[other_pt].events[i];
            self.pts[this_pt].events.push(evt);
            self.evs[evt].point = this_pt;
        }
        self.check_for_consuming(a);
    }

    /// SweepEvent.checkForConsuming: pairs of events at this point whose other ends are at one point too
    fn check_for_consuming(&mut self, e: usize) {
        let p = self.evs[e].point;
        let n = self.pts[p].events.len();
        for i in 0..n {
            let evt1 = self.pts[p].events[i];
            let s1 = self.evs[evt1].segment;
            if self.segs[s1].consumed_by != NIL {
                continue;
            }
            for j in i + 1..n {
                let evt2 = self.pts[p].events[j];
                if self.evs[evt2].consumed_by != NIL {
                    continue;
                }
                let o1 = self.evs[self.evs[evt1].other_se].point;
                let o2 = self.evs[self.evs[evt2].other_se].point;
                if o1 != o2 {
                    continue;
                }
                let s2 = self.evs[evt2].segment;
                self.consume(s1, s2);
            }
        }
    }

    /// Segment.consume: `b`'s rings go under `a`'s wing (or the other way round, by sweep order)
    fn consume(&mut self, a: usize, b: usize) {
        let mut consumer = a;
        let mut consumee = b;
        while self.segs[consumer].consumed_by != NIL {
            consumer = self.segs[consumer].consumed_by;
        }
        while self.segs[consumee].consumed_by != NIL {
            consumee = self.segs[consumee].consumed_by;
        }
        let c = self.seg_compare(consumer, consumee);
        if c == 0 {
            return;
        }
        if c > 0 {
            std::mem::swap(&mut consumer, &mut consumee);
        }
        if self.segs[consumer].prev == consumee {
            std::mem::swap(&mut consumer, &mut consumee);
        }
        let rings = self.segs[consumee].rings.take().unwrap_or_default();
        let windings = self.segs[consumee].windings.take().unwrap_or_default();
        for i in 0..rings.len() {
            let ring = rings[i];
            let winding = windings[i];
            let pos = self.segs[consumer].rings.as_ref().and_then(|r| r.iter().position(|&x| x == ring));
            match pos {
                None => {
                    self.segs[consumer].rings.get_or_insert_with(Vec::new).push(ring);
                    self.segs[consumer].windings.get_or_insert_with(Vec::new).push(winding);
                }
                Some(idx) => {
                    if let Some(w) = self.segs[consumer].windings.as_mut() {
                        w[idx] += winding;
                    }
                }
            }
        }
        self.segs[consumee].consumed_by = consumer;
        let (cl, cr) = (self.segs[consumee].left_se, self.segs[consumee].right_se);
        let (ql, qr) = (self.segs[consumer].left_se, self.segs[consumer].right_se);
        self.evs[cl].consumed_by = ql;
        self.evs[cr].consumed_by = qr;
    }

    /// Segment.getIntersection: the first non-trivial intersection of two segments, as a point, or None
    fn get_intersection(&mut self, this: usize, other: usize) -> Option<usize> {
        let t_bbox = self.bbox(this);
        let o_bbox = self.bbox(other);
        let overlap = bbox_overlap(&t_bbox, &o_bbox)?;

        let tlp = self.lpt(this);
        let trp = self.rpt(this);
        let olp = self.lpt(other);
        let orp = self.rpt(other);
        let tl = self.xy(tlp);
        let tr = self.xy(trp);
        let ol = self.xy(olp);
        let or = self.xy(orp);

        let touches_other_lse = is_in_bbox(&t_bbox, ol) && self.compare_point(this, ol) == 0;
        let touches_this_lse = is_in_bbox(&o_bbox, tl) && self.compare_point(other, tl) == 0;
        let touches_other_rse = is_in_bbox(&t_bbox, or) && self.compare_point(this, or) == 0;
        let touches_this_rse = is_in_bbox(&o_bbox, tr) && self.compare_point(other, tr) == 0;

        if touches_this_lse && touches_other_lse {
            if touches_this_rse && !touches_other_rse {
                return Some(trp);
            }
            if !touches_this_rse && touches_other_rse {
                return Some(orp);
            }
            return None;
        }

        if touches_this_lse {
            if touches_other_rse && tl[0] == or[0] && tl[1] == or[1] {
                return None;
            }
            return Some(tlp);
        }

        if touches_other_lse {
            if touches_this_rse && tr[0] == ol[0] && tr[1] == ol[1] {
                return None;
            }
            return Some(olp);
        }

        if touches_this_rse && touches_other_rse {
            return None;
        }
        if touches_this_rse {
            return Some(trp);
        }
        if touches_other_rse {
            return Some(orp);
        }

        let pt = line_intersection(tl, self.vector(this), ol, self.vector(other))?;
        if !is_in_bbox(&overlap, pt) {
            return None;
        }
        Some(self.round_pt(pt[0], pt[1]))
    }

    /// Segment.swapEvents
    fn swap_events(&mut self, s: usize) {
        let l = self.segs[s].left_se;
        let r = self.segs[s].right_se;
        self.segs[s].left_se = r;
        self.segs[s].right_se = l;
        self.evs[r].is_left = true;
        self.evs[l].is_left = false;
        if let Some(w) = self.segs[s].windings.as_mut() {
            for x in w.iter_mut() {
                *x = -*x;
            }
        }
    }

    /// Segment.split: cuts `s` at `point`; returns the new events, the new right event first.
    fn split(&mut self, s: usize, point: usize) -> Vec<usize> {
        let mut new_events = Vec::new();
        let already_linked = self.pts[point].linked;
        let new_left = self.new_event(point, true);
        let new_right = self.new_event(point, false);
        let old_right = self.segs[s].right_se;
        // replaceRightSE
        self.segs[s].right_se = new_right;
        self.evs[new_right].segment = s;
        let ls = self.segs[s].left_se;
        self.evs[new_right].other_se = ls;
        self.evs[ls].other_se = new_right;
        new_events.push(new_right);
        new_events.push(new_left);

        let rings = self.segs[s].rings.clone().unwrap_or_default();
        let windings = self.segs[s].windings.clone().unwrap_or_default();
        let ns = self.new_segment(new_left, old_right, rings, windings);

        let (nl, nr) = (self.lpt(ns), self.rpt(ns));
        if compare_points(self.xy(nl), self.xy(nr)) > 0 {
            self.swap_events(ns);
        }
        let (tl, tr) = (self.lpt(s), self.rpt(s));
        if compare_points(self.xy(tl), self.xy(tr)) > 0 {
            self.swap_events(s);
        }
        if already_linked {
            self.check_for_consuming(new_left);
            self.check_for_consuming(new_right);
        }
        new_events
    }
}

// ---- the sweep (SweepLine), the input and output objects ----------------------------------------------------------

struct Ctx {
    geo: Geo,
    op: Op,
    num_multi: usize,
    rings_in: Vec<RingIn>,
    polys_in: Vec<PolyIn>,
    multis: Vec<MultiIn>,
    rings_out: Vec<RingOut>,
    polys_out: Vec<PolyOut>,
    queue: Tree<usize>,
    tree: Tree<usize>,
    line_segments: Vec<usize>,
}

/// the leftmost comparator of getLeftmostComparator, over (event, sine, cosine) with the sine and cosine computed
/// already (they are pure functions, so computing them ahead changes nothing)
fn leftmost_compare(a: &(usize, f64, f64), b: &(usize, f64, f64)) -> f64 {
    let (asine, acos) = (a.1, a.2);
    let (bsine, bcos) = (b.1, b.2);
    if asine >= 0.0 && bsine >= 0.0 {
        if acos < bcos {
            return 1.0;
        }
        if acos > bcos {
            return -1.0;
        }
        return 0.0;
    }
    if asine < 0.0 && bsine < 0.0 {
        if acos < bcos {
            return -1.0;
        }
        if acos > bcos {
            return 1.0;
        }
        return 0.0;
    }
    if bsine < asine {
        return -1.0;
    }
    if bsine > asine {
        return 1.0;
    }
    0.0
}

impl Ctx {
    fn new(op: Op) -> Ctx {
        Ctx {
            geo: Geo { pts: Vec::new(), evs: Vec::new(), segs: Vec::new(), rounder: Rounder::new() },
            op,
            num_multi: 0,
            rings_in: Vec::new(),
            polys_in: Vec::new(),
            multis: Vec::new(),
            rings_out: Vec::new(),
            polys_out: Vec::new(),
            queue: Tree::new(),
            tree: Tree::new(),
            line_segments: Vec::new(),
        }
    }

    // ---- the queue and the sweep line: their comparators are the Geo methods ----

    fn queue_insert(&mut self, e: usize) {
        self.queue.insert(e, &mut |a: usize, b: usize| self.geo.sweep_event_compare(a, b));
    }

    fn queue_remove(&mut self, e: usize) {
        self.queue.remove(e, &mut |a: usize, b: usize| self.geo.sweep_event_compare(a, b));
    }

    fn queue_pop(&mut self) -> Option<usize> {
        self.queue.pop(&mut |a: usize, b: usize| self.geo.sweep_event_compare(a, b))
    }

    fn tree_add(&mut self, s: usize) -> usize {
        self.tree.add(s, &mut |a: usize, b: usize| self.geo.seg_compare(a, b))
    }

    fn tree_remove(&mut self, s: usize) {
        self.tree.remove(s, &mut |a: usize, b: usize| self.geo.seg_compare(a, b));
    }

    fn tree_find(&mut self, s: usize) -> Option<usize> {
        self.tree.find(s, &mut |a: usize, b: usize| self.geo.seg_compare(a, b))
    }

    // ---- input: RingIn, PolyIn, MultiPolyIn ----

    fn ring_in(&mut self, geom: &Ring, poly: usize, is_exterior: bool) -> Result<usize, String> {
        if geom.is_empty() {
            return Err(ERR_INPUT.to_string());
        }
        let ring = self.rings_in.len();
        self.rings_in.push(RingIn { poly, is_exterior, segments: Vec::new(), bbox: BBox { ll: [0.0; 2], ur: [0.0; 2] } });
        let first = self.geo.round_pt(geom[0][0], geom[0][1]);
        let f = self.geo.xy(first);
        let mut bbox = BBox { ll: f, ur: f };
        let mut prev = first;
        for g in &geom[1..] {
            let point = self.geo.round_pt(g[0], g[1]);
            let p = self.geo.xy(point);
            let q = self.geo.xy(prev);
            if p[0] == q[0] && p[1] == q[1] {
                continue;
            }
            let seg = self.geo.from_ring(prev, point, ring)?;
            self.rings_in[ring].segments.push(seg);
            if p[0] < bbox.ll[0] {
                bbox.ll[0] = p[0];
            }
            if p[1] < bbox.ll[1] {
                bbox.ll[1] = p[1];
            }
            if p[0] > bbox.ur[0] {
                bbox.ur[0] = p[0];
            }
            if p[1] > bbox.ur[1] {
                bbox.ur[1] = p[1];
            }
            prev = point;
        }
        let pf = self.geo.xy(first);
        let pp = self.geo.xy(prev);
        if pf[0] != pp[0] || pf[1] != pp[1] {
            let seg = self.geo.from_ring(prev, first, ring)?;
            self.rings_in[ring].segments.push(seg);
        }
        self.rings_in[ring].bbox = bbox;
        Ok(ring)
    }

    fn poly_in(&mut self, geom: &Poly, multi: usize) -> Result<usize, String> {
        let poly = self.polys_in.len();
        self.polys_in.push(PolyIn { exterior: NIL, interiors: Vec::new(), bbox: BBox { ll: [0.0; 2], ur: [0.0; 2] }, multi });
        if geom.is_empty() {
            return Err(ERR_INPUT.to_string());
        }
        let ext = self.ring_in(&geom[0], poly, true)?;
        let mut bbox = self.rings_in[ext].bbox;
        let mut interiors = Vec::new();
        for g in &geom[1..] {
            let r = self.ring_in(g, poly, false)?;
            let rb = self.rings_in[r].bbox;
            if rb.ll[0] < bbox.ll[0] {
                bbox.ll[0] = rb.ll[0];
            }
            if rb.ll[1] < bbox.ll[1] {
                bbox.ll[1] = rb.ll[1];
            }
            if rb.ur[0] > bbox.ur[0] {
                bbox.ur[0] = rb.ur[0];
            }
            if rb.ur[1] > bbox.ur[1] {
                bbox.ur[1] = rb.ur[1];
            }
            interiors.push(r);
        }
        self.polys_in[poly] = PolyIn { exterior: ext, interiors, bbox, multi };
        Ok(poly)
    }

    fn multi_in(&mut self, geom: &MultiPoly, is_subject: bool) -> Result<usize, String> {
        let mp = self.multis.len();
        let inf = f64::INFINITY;
        self.multis.push(MultiIn { polys: Vec::new(), bbox: BBox { ll: [inf, inf], ur: [-inf, -inf] }, is_subject });
        let mut bbox = BBox { ll: [inf, inf], ur: [-inf, -inf] };
        let mut polys = Vec::new();
        for g in geom {
            let p = self.poly_in(g, mp)?;
            let pb = self.polys_in[p].bbox;
            if pb.ll[0] < bbox.ll[0] {
                bbox.ll[0] = pb.ll[0];
            }
            if pb.ll[1] < bbox.ll[1] {
                bbox.ll[1] = pb.ll[1];
            }
            if pb.ur[0] > bbox.ur[0] {
                bbox.ur[0] = pb.ur[0];
            }
            if pb.ur[1] > bbox.ur[1] {
                bbox.ur[1] = pb.ur[1];
            }
            polys.push(p);
        }
        self.multis[mp] = MultiIn { polys, bbox, is_subject };
        Ok(mp)
    }

    fn ring_events(&self, r: usize) -> Vec<usize> {
        let mut out = Vec::new();
        for &s in &self.rings_in[r].segments {
            out.push(self.geo.segs[s].left_se);
            out.push(self.geo.segs[s].right_se);
        }
        out
    }

    fn poly_events(&self, p: usize) -> Vec<usize> {
        let mut out = self.ring_events(self.polys_in[p].exterior);
        for &r in &self.polys_in[p].interiors {
            out.extend(self.ring_events(r));
        }
        out
    }

    fn multi_events(&self, mp: usize) -> Vec<usize> {
        let mut out = Vec::new();
        for &p in &self.multis[mp].polys {
            out.extend(self.poly_events(p));
        }
        out
    }

    // ---- the states of a segment and what is in the result ----

    fn prev_in_result(&mut self, s: usize) -> Result<Option<usize>, String> {
        if let Some(c) = self.geo.segs[s].prev_in_result {
            return Ok(c);
        }
        let prev = self.geo.segs[s].prev;
        let res = if prev == NIL {
            None
        } else if self.is_in_result(prev)? {
            Some(prev)
        } else {
            self.prev_in_result(prev)?
        };
        self.geo.segs[s].prev_in_result = Some(res);
        Ok(res)
    }

    fn before_state(&mut self, s: usize) -> Result<Rc<State>, String> {
        if let Some(b) = &self.geo.segs[s].before {
            return Ok(b.clone());
        }
        let prev = self.geo.segs[s].prev;
        let st = if prev == NIL {
            Rc::new(State::default())
        } else {
            let c = self.geo.segs[prev].consumed_by;
            let seg = if c != NIL { c } else { prev };
            self.after_state(seg)?
        };
        self.geo.segs[s].before = Some(st.clone());
        Ok(st)
    }

    fn after_state(&mut self, s: usize) -> Result<Rc<State>, String> {
        if let Some(a) = &self.geo.segs[s].after {
            return Ok(a.clone());
        }
        let before = self.before_state(s)?;
        let mut rings_after = before.rings.clone();
        let mut windings_after = before.windings.clone();
        let this_rings = match self.geo.segs[s].rings.clone() {
            Some(r) => r,
            None => return Err(NULL_LENGTH.to_string()),
        };
        let this_windings = self.geo.segs[s].windings.clone().unwrap_or_default();
        for i in 0..this_rings.len() {
            let ring = this_rings[i];
            let winding = this_windings[i];
            match rings_after.iter().position(|&r| r == ring) {
                None => {
                    rings_after.push(ring);
                    windings_after.push(winding);
                }
                Some(idx) => windings_after[idx] += winding,
            }
        }

        let mut polys_after: Vec<usize> = Vec::new();
        let mut polys_exclude: Vec<usize> = Vec::new();
        for i in 0..rings_after.len() {
            if windings_after[i] == 0 {
                continue;
            }
            let ring = rings_after[i];
            let poly = self.rings_in[ring].poly;
            if polys_exclude.contains(&poly) {
                continue;
            }
            if self.rings_in[ring].is_exterior {
                polys_after.push(poly);
            } else {
                if !polys_exclude.contains(&poly) {
                    polys_exclude.push(poly);
                }
                if let Some(idx) = polys_after.iter().position(|&p| p == poly) {
                    polys_after.remove(idx);
                }
            }
        }

        let mut mps_after: Vec<usize> = Vec::new();
        for &p in &polys_after {
            let mp = self.polys_in[p].multi;
            if !mps_after.contains(&mp) {
                mps_after.push(mp);
            }
        }
        let st = Rc::new(State { rings: rings_after, windings: windings_after, multi_polys: mps_after });
        self.geo.segs[s].after = Some(st.clone());
        Ok(st)
    }

    fn is_in_result(&mut self, s: usize) -> Result<bool, String> {
        if self.geo.segs[s].consumed_by != NIL {
            return Ok(false);
        }
        if let Some(r) = self.geo.segs[s].in_result {
            return Ok(r);
        }
        let before = self.before_state(s)?;
        let after = self.after_state(s)?;
        let (nb, na) = (before.multi_polys.len(), after.multi_polys.len());
        let r = match self.op {
            Op::Union => (nb == 0) != (na == 0),
            Op::Intersection => {
                let (least, most) = if nb < na { (nb, na) } else { (na, nb) };
                most == self.num_multi && least < most
            }
            Op::Xor => (nb as i64 - na as i64).abs() % 2 == 1,
            Op::Difference => {
                let multis = &self.multis;
                let just = |mps: &[usize]| mps.len() == 1 && multis[mps[0]].is_subject;
                just(&before.multi_polys) != just(&after.multi_polys)
            }
        };
        self.geo.segs[s].in_result = Some(r);
        Ok(r)
    }

    /// RingOut's getAvailableLinkedEvents: the other events at this point that are in the result, on no ring yet
    fn available_linked(&mut self, e: usize) -> Result<Vec<usize>, String> {
        let p = self.geo.evs[e].point;
        let n = self.geo.pts[p].events.len();
        let mut out = Vec::new();
        for i in 0..n {
            let evt = self.geo.pts[p].events[i];
            if evt == e {
                continue;
            }
            let s = self.geo.evs[evt].segment;
            if self.geo.segs[s].ring_out != NIL {
                continue;
            }
            if self.is_in_result(s)? {
                out.push(evt);
            }
        }
        Ok(out)
    }

    // ---- the sweep ----

    /// SweepLine.process: one event; returns the events it makes or moves
    fn process(&mut self, event: usize) -> Result<Vec<usize>, String> {
        let segment = self.geo.evs[event].segment;
        let mut new_events: Vec<usize> = Vec::new();

        if self.geo.evs[event].consumed_by != NIL {
            if self.geo.evs[event].is_left {
                let other = self.geo.evs[event].other_se;
                self.queue_remove(other);
            } else {
                self.tree_remove(segment);
            }
            return Ok(new_events);
        }

        let node = if self.geo.evs[event].is_left { Some(self.tree_add(segment)) } else { self.tree_find(segment) };
        let node = match node {
            Some(n) => n,
            None => {
                let l = self.geo.lxy(segment);
                let r = self.geo.rxy(segment);
                return Err(format!(
                    "Unable to find segment #{} [{}, {}] -> [{}, {}] in SweepLine tree.",
                    self.geo.segs[segment].id,
                    num(l[0]),
                    num(l[1]),
                    num(r[0]),
                    num(r[1])
                ));
            }
        };

        // skip consumed segments still in the tree
        let mut prev_node = node;
        let mut prev_seg: Option<usize> = None;
        loop {
            match self.tree.prev(prev_node, &mut |a: usize, b: usize| self.geo.seg_compare(a, b)) {
                None => break,
                Some(pn) => {
                    prev_node = pn;
                    let k = self.tree.key(pn);
                    if self.geo.segs[k].consumed_by == NIL {
                        prev_seg = Some(k);
                        break;
                    }
                }
            }
        }
        let mut next_node = node;
        let mut next_seg: Option<usize> = None;
        loop {
            match self.tree.next(next_node, &mut |a: usize, b: usize| self.geo.seg_compare(a, b)) {
                None => break,
                Some(nn) => {
                    next_node = nn;
                    let k = self.tree.key(nn);
                    if self.geo.segs[k].consumed_by == NIL {
                        next_seg = Some(k);
                        break;
                    }
                }
            }
        }

        if self.geo.evs[event].is_left {
            let mut prev_my: Option<usize> = None;
            if let Some(ps) = prev_seg {
                if let Some(pi) = self.geo.get_intersection(ps, segment) {
                    let pxy = self.geo.xy(pi);
                    if !self.geo.is_an_endpoint(segment, pxy) {
                        prev_my = Some(pi);
                    }
                    if !self.geo.is_an_endpoint(ps, pxy) {
                        let evs = self.split_safely(ps, pi);
                        new_events.extend(evs);
                    }
                }
            }

            let mut next_my: Option<usize> = None;
            if let Some(ns) = next_seg {
                if let Some(ni) = self.geo.get_intersection(ns, segment) {
                    let nxy = self.geo.xy(ni);
                    if !self.geo.is_an_endpoint(segment, nxy) {
                        next_my = Some(ni);
                    }
                    if !self.geo.is_an_endpoint(ns, nxy) {
                        let evs = self.split_safely(ns, ni);
                        new_events.extend(evs);
                    }
                }
            }

            // the earliest of the intersections (sweep-line style) is where this segment is split
            let my_splitter = match (prev_my, next_my) {
                (None, None) => None,
                (Some(p), None) => Some(p),
                (None, Some(n)) => Some(n),
                (Some(p), Some(n)) => {
                    if compare_points(self.geo.xy(p), self.geo.xy(n)) <= 0 {
                        Some(p)
                    } else {
                        Some(n)
                    }
                }
            };
            if let Some(my) = my_splitter {
                let right = self.geo.segs[segment].right_se;
                self.queue_remove(right);
                new_events.push(right);
                let evs = self.geo.split(segment, my);
                new_events.extend(evs);
            }

            if !new_events.is_empty() {
                self.tree_remove(segment);
                new_events.push(event);
            } else {
                self.line_segments.push(segment);
                self.geo.segs[segment].prev = prev_seg.unwrap_or(NIL);
            }
        } else {
            if let (Some(ps), Some(ns)) = (prev_seg, next_seg) {
                if let Some(inter) = self.geo.get_intersection(ps, ns) {
                    let ixy = self.geo.xy(inter);
                    if !self.geo.is_an_endpoint(ps, ixy) {
                        let evs = self.split_safely(ps, inter);
                        new_events.extend(evs);
                    }
                    if !self.geo.is_an_endpoint(ns, ixy) {
                        let evs = self.split_safely(ns, inter);
                        new_events.extend(evs);
                    }
                }
            }
            self.tree_remove(segment);
        }
        Ok(new_events)
    }

    /// SweepLine._splitSafely: a segment other than the one being processed, split with it out of the tree
    fn split_safely(&mut self, s: usize, pt: usize) -> Vec<usize> {
        self.tree_remove(s);
        let right = self.geo.segs[s].right_se;
        self.queue_remove(right);
        let mut evs = self.geo.split(s, pt);
        evs.push(right);
        if self.geo.segs[s].consumed_by == NIL {
            self.tree_add(s);
        }
        evs
    }

    // ---- the output: RingOut, PolyOut, MultiPolyOut ----

    fn ring_out_opt(&self, s: usize) -> Option<usize> {
        let r = self.geo.segs[s].ring_out;
        if r == NIL {
            None
        } else {
            Some(r)
        }
    }

    fn new_ring_out(&mut self, events: Vec<usize>) -> usize {
        let idx = self.rings_out.len();
        for &e in &events {
            let s = self.geo.evs[e].segment;
            self.geo.segs[s].ring_out = idx;
        }
        self.rings_out.push(RingOut { events, poly: NIL, is_exterior: None, enclosing: None, busy_ext: false, busy_enc: false });
        idx
    }

    /// RingOut.factory: the rings of the segments in the result, from the sweep's segments in their order
    fn ring_factory(&mut self, all: &[usize]) -> Result<Vec<usize>, String> {
        let mut rings = Vec::new();
        for &segment in all {
            if !self.is_in_result(segment)? || self.geo.segs[segment].ring_out != NIL {
                continue;
            }
            let mut prev_event: usize;
            let mut event = self.geo.segs[segment].left_se;
            let mut next_event = self.geo.segs[segment].right_se;
            let mut events = vec![event];
            let starting_point = self.geo.evs[event].point;
            // (index in events, point) of each intersection passed
            let mut intersection_les: Vec<(usize, usize)> = Vec::new();

            loop {
                prev_event = event;
                event = next_event;
                events.push(event);

                if self.geo.evs[event].point == starting_point {
                    break;
                }
                loop {
                    let avail = self.available_linked(event)?;
                    if avail.is_empty() {
                        let first = self.geo.xy(self.geo.evs[events[0]].point);
                        let last = self.geo.xy(self.geo.evs[events[events.len() - 1]].point);
                        return Err(format!(
                            "Unable to complete output ring starting at [{}, {}]. Last matching segment found ends at [{}, {}].",
                            num(first[0]),
                            num(first[1]),
                            num(last[0]),
                            num(last[1])
                        ));
                    }
                    if avail.len() == 1 {
                        next_event = self.geo.evs[avail[0]].other_se;
                        break;
                    }

                    let ep = self.geo.evs[event].point;
                    if let Some(j) = intersection_les.iter().position(|&(_, p)| p == ep) {
                        let (index, _) = intersection_les[j];
                        intersection_les.truncate(j);
                        let mut ring_events = events.split_off(index);
                        let first_other = self.geo.evs[ring_events[0]].other_se;
                        ring_events.insert(0, first_other);
                        ring_events.reverse();
                        let r = self.new_ring_out(ring_events);
                        rings.push(r);
                        continue;
                    }
                    intersection_les.push((events.len(), ep));

                    // the left-most option: getLeftmostComparator(prevEvent) on the available events
                    let shared = self.geo.xy(ep);
                    let base = self.geo.xy(self.geo.evs[prev_event].point);
                    let mut items: Vec<(usize, f64, f64)> = avail
                        .iter()
                        .map(|&e| {
                            let next = self.geo.xy(self.geo.evs[self.geo.evs[e].other_se].point);
                            (e, sine_of_angle(shared, base, next), cosine_of_angle(shared, base, next))
                        })
                        .collect();
                    js::sort_by(&mut items, |a, b| leftmost_compare(a, b));
                    next_event = self.geo.evs[items[0].0].other_se;
                    break;
                }
            }
            let r = self.new_ring_out(events);
            rings.push(r);
        }
        Ok(rings)
    }

    /// RingOut.isExteriorRing
    fn is_exterior_ring(&mut self, r: usize) -> Result<bool, String> {
        if let Some(e) = self.rings_out[r].is_exterior {
            return Ok(e);
        }
        if self.rings_out[r].busy_ext {
            return Err(RANGE_STACK.to_string());
        }
        self.rings_out[r].busy_ext = true;
        let v = self.exterior_of_enclosing(r);
        self.rings_out[r].busy_ext = false;
        let v = v?;
        self.rings_out[r].is_exterior = Some(v);
        Ok(v)
    }

    /// The part of isExteriorRing after its cache check: the negation of the enclosing ring's answer.
    fn exterior_of_enclosing(&mut self, r: usize) -> Result<bool, String> {
        let enclosing = self.enclosing_ring(r)?;
        Ok(match enclosing {
            Some(e) => !self.is_exterior_ring(e)?,
            None => true,
        })
    }

    /// RingOut.enclosingRing
    fn enclosing_ring(&mut self, r: usize) -> Result<Option<usize>, String> {
        if let Some(e) = self.rings_out[r].enclosing {
            return Ok(e);
        }
        if self.rings_out[r].busy_enc {
            return Err(RANGE_STACK.to_string());
        }
        self.rings_out[r].busy_enc = true;
        let v = self.calc_enclosing(r);
        self.rings_out[r].busy_enc = false;
        let v = v?;
        self.rings_out[r].enclosing = Some(v);
        Ok(v)
    }

    /// RingOut._calcEnclosingRing
    fn calc_enclosing(&mut self, r: usize) -> Result<Option<usize>, String> {
        let events = self.rings_out[r].events.clone();
        let mut left_most = events[0];
        for i in 1..events.len() {
            let evt = events[i];
            if self.geo.sweep_event_compare(left_most, evt) > 0 {
                left_most = evt;
            }
        }
        let lm_seg = self.geo.evs[left_most].segment;
        let mut prev_seg = self.prev_in_result(lm_seg)?;
        let mut prev_prev = match prev_seg {
            Some(p) => self.prev_in_result(p)?,
            None => None,
        };
        loop {
            let ps = match prev_seg {
                None => return Ok(None),
                Some(p) => p,
            };
            let pps = match prev_prev {
                None => return Ok(self.ring_out_opt(ps)),
                Some(p) => p,
            };
            let ro_pps = self.ring_out_opt(pps);
            let ro_ps = self.ring_out_opt(ps);
            if ro_pps != ro_ps {
                let pps_ring = match ro_pps {
                    Some(x) => x,
                    None => return Err("Cannot read properties of undefined (reading 'enclosingRing')".to_string()),
                };
                let enc = self.enclosing_ring(pps_ring)?;
                if enc != ro_ps {
                    return Ok(ro_ps);
                }
                return match ro_ps {
                    Some(x) => self.enclosing_ring(x),
                    None => Err("Cannot read properties of undefined (reading 'enclosingRing')".to_string()),
                };
            }
            prev_seg = self.prev_in_result(pps)?;
            prev_prev = match prev_seg {
                Some(p) => self.prev_in_result(p)?,
                None => None,
            };
        }
    }

    /// PolyOut.getGeom's ring: the points without the superfluous ones, closed, exterior counter-clockwise (in the
    /// order JavaScript gives). None when the ring is all colinear.
    fn ring_geom(&mut self, r: usize) -> Result<Option<Ring>, String> {
        let events = self.rings_out[r].events.clone();
        let ev_pts: Vec<usize> = events.iter().map(|&e| self.geo.evs[e].point).collect();
        let n = ev_pts.len();
        let mut prev_pt = ev_pts[0];
        let mut points: Vec<usize> = vec![prev_pt];
        for i in 1..n.saturating_sub(1) {
            let pt = ev_pts[i];
            let next = ev_pts[i + 1];
            if self.geo.cva(pt, prev_pt, next) == 0 {
                continue;
            }
            points.push(pt);
            prev_pt = pt;
        }
        if points.len() == 1 {
            return Ok(None);
        }
        let pt = points[0];
        let next = points[1];
        if self.geo.cva(pt, prev_pt, next) == 0 {
            points.remove(0);
        }
        let p0 = points[0];
        points.push(p0);
        let exterior = self.is_exterior_ring(r)?;
        let coords: Vec<Pair> = points.iter().map(|&p| self.geo.xy(p)).collect();
        Ok(Some(if exterior { coords } else { coords.into_iter().rev().collect() }))
    }

    /// PolyOut.getGeom
    fn poly_geom(&mut self, p: usize) -> Result<Option<Poly>, String> {
        let ext = self.polys_out[p].exterior;
        let first = match self.ring_geom(ext)? {
            None => return Ok(None),
            Some(g) => g,
        };
        let mut geom = vec![first];
        let interiors = self.polys_out[p].interiors.clone();
        for ir in interiors {
            if let Some(g) = self.ring_geom(ir)? {
                geom.push(g);
            }
        }
        Ok(Some(geom))
    }

    /// MultiPolyOut's _composePolys: the polygons of the rings, interior rings put with their enclosing ring
    fn compose_polys(&mut self, rings: &[usize]) -> Result<Vec<usize>, String> {
        let mut polys = Vec::new();
        for &ring in rings {
            if self.rings_out[ring].poly != NIL {
                continue;
            }
            if self.is_exterior_ring(ring)? {
                polys.push(self.new_poly_out(ring));
            } else {
                let enc = match self.enclosing_ring(ring)? {
                    Some(e) => e,
                    None => return Err("Cannot read properties of null (reading 'poly')".to_string()),
                };
                if self.rings_out[enc].poly == NIL {
                    polys.push(self.new_poly_out(enc));
                }
                let pid = self.rings_out[enc].poly;
                self.polys_out[pid].interiors.push(ring);
                self.rings_out[ring].poly = pid;
            }
        }
        Ok(polys)
    }

    fn new_poly_out(&mut self, exterior: usize) -> usize {
        let id = self.polys_out.len();
        self.polys_out.push(PolyOut { exterior, interiors: Vec::new() });
        self.rings_out[exterior].poly = id;
        id
    }

    // ---- Operation.run ----

    fn run(op: Op, geom: &MultiPoly, more: &[MultiPoly]) -> Result<MultiPoly, String> {
        let mut cx = Ctx::new(op);

        let first = cx.multi_in(geom, true)?;
        let mut multipolys = vec![first];
        for g in more {
            let m = cx.multi_in(g, false)?;
            multipolys.push(m);
        }
        cx.num_multi = multipolys.len();

        if op == Op::Difference {
            let subject = multipolys[0];
            let mut i = 1;
            while i < multipolys.len() {
                if bbox_overlap(&cx.multis[multipolys[i]].bbox, &cx.multis[subject].bbox).is_some() {
                    i += 1;
                } else {
                    multipolys.remove(i);
                }
            }
        }

        if op == Op::Intersection {
            for i in 0..multipolys.len() {
                for j in i + 1..multipolys.len() {
                    if bbox_overlap(&cx.multis[multipolys[i]].bbox, &cx.multis[multipolys[j]].bbox).is_none() {
                        return Ok(Vec::new());
                    }
                }
            }
        }

        for &mp in &multipolys {
            for e in cx.multi_events(mp) {
                cx.queue_insert(e);
                if cx.queue.size() > MAX_QUEUE_SIZE {
                    return Err("Infinite loop when putting segment endpoints in a priority queue (queue size too big).".to_string());
                }
            }
        }

        let mut prev_queue_size = cx.queue.size();
        let mut node = cx.queue_pop();
        while let Some(evt) = node {
            if cx.queue.size() == prev_queue_size {
                let seg = cx.geo.evs[evt].segment;
                let p = cx.geo.xy(cx.geo.evs[evt].point);
                let l = cx.geo.lxy(seg);
                let r = cx.geo.rxy(seg);
                return Err(format!(
                    "Unable to pop() {} SweepEvent [{}, {}] from segment #{} [{}, {}] -> [{}, {}] from queue.",
                    if cx.geo.evs[evt].is_left { "left" } else { "right" },
                    num(p[0]),
                    num(p[1]),
                    cx.geo.segs[seg].id,
                    num(l[0]),
                    num(l[1]),
                    num(r[0]),
                    num(r[1])
                ));
            }
            if cx.queue.size() > MAX_QUEUE_SIZE {
                return Err("Infinite loop when passing sweep line over endpoints (queue size too big).".to_string());
            }
            if cx.line_segments.len() > MAX_SWEEPLINE_SEGMENTS {
                return Err("Infinite loop when passing sweep line over endpoints (too many sweep line segments).".to_string());
            }
            let new_events = cx.process(evt)?;
            for e in new_events {
                if cx.geo.evs[e].consumed_by == NIL {
                    cx.queue_insert(e);
                }
            }
            prev_queue_size = cx.queue.size();
            node = cx.queue_pop();
        }

        cx.geo.rounder = Rounder::new();

        let segs = cx.line_segments.clone();
        let rings = cx.ring_factory(&segs)?;
        let polys = cx.compose_polys(&rings)?;
        let mut out: MultiPoly = Vec::new();
        for p in polys {
            if let Some(g) = cx.poly_geom(p)? {
                out.push(g);
            }
        }
        Ok(out)
    }
}

impl Geo {
    /// RingOut.compareVectorAngles: the angle at `base` from `e1` to `e2`, by orient2d
    fn cva(&self, base: usize, e1: usize, e2: usize) -> i32 {
        let (b, a, c) = (self.xy(base), self.xy(e1), self.xy(e2));
        let res = orient2d(b[0], b[1], a[0], a[1], c[0], c[1]);
        if res > 0.0 {
            -1
        } else if res < 0.0 {
            1
        } else {
            0
        }
    }
}

/// polygon-clipping's union(geom, ...more): the union of the geometries (MultiPolygons, `[polygon, ...]`)
pub fn union(geom: &MultiPoly, more: &[MultiPoly]) -> Result<MultiPoly, String> {
    Ctx::run(Op::Union, geom, more)
}

/// intersection(geom, ...more)
pub fn intersection(geom: &MultiPoly, more: &[MultiPoly]) -> Result<MultiPoly, String> {
    Ctx::run(Op::Intersection, geom, more)
}

/// xor(geom, ...more)
pub fn xor(geom: &MultiPoly, more: &[MultiPoly]) -> Result<MultiPoly, String> {
    Ctx::run(Op::Xor, geom, more)
}

/// difference(subject, ...clips)
pub fn difference(subject: &MultiPoly, clips: &[MultiPoly]) -> Result<MultiPoly, String> {
    Ctx::run(Op::Difference, subject, clips)
}
