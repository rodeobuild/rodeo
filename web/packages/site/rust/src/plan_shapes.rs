//! planShapes.ts's builders, step for step (module 17, ops 1701 to 1713; spaceOf stays TypeScript, see below): the furniture, fixtures and space-planning
//! shapes the Furniture and Space Planning tools draw. The float operations are the TypeScript's and in the same order
//! (Math.cos and Math.sin, Math.hypot through js::, Math.floor and Math.ceil, Math.min and Math.max as js::min and js::max
//! so NaN goes the same way, Math.round as js::round), so the same values to the bit.
//!
//! Each builder is one call. Its output is a list of polylines (a Lines: flat x, y pairs and the count of each, as
//! polyline.rs has it) or a few such lists with the plain numbers they need, and the TypeScript rebuilds the objects in
//! the same key order. A null result (Value::Null) is the TypeScript's null. The bowls of a compartment sink are bounded
//! (MAX_BOWLS, the tool's own maximum) in both bodies, and so are the seats of a seating section (its own MAX_SEATS).
//!
//! Booleans cross as 0 or 1, enums as their index in the TypeScript's union (DeskConfig: straight 0, left 1, right 2;
//! BathKind: tub 0, shower 1; CabinetKind: base 0, utility 1, wall 2; DoorSwing: in 0, out 1; SeatAlignment: align 0,
//! offset 1).

use crate::paving_shapes::grid_lines;
use crate::polyline::{signed_area, Lines, P};
use rodeo_format::{js, Value};
use std::f64::consts::PI;

/// planShapes.ts's SEAT, BACK, TUCK, PLACE, ROUND_STEPS, MAX_CHAIRS
const SEAT: f64 = 450.0;
const BACK: f64 = 60.0;
const TUCK: f64 = 50.0;
const PLACE: f64 = 600.0;
const ROUND_STEPS: usize = 48;
const MAX_CHAIRS: f64 = 40.0;
/// DRAIN_RADIUS, BASIN_RADIUS, FLANGE, FLANGE_THICK, CORNER_STEPS
const DRAIN: f64 = 25.0;
const BASIN: f64 = 150.0;
const FLANGE: f64 = 75.0;
const FLANGE_THICK: f64 = 10.0;
const CORNER_STEPS: usize = 8;
/// MAX_TOILET_STALLS, TANK, BOWL, TURNING_RADIUS
const MAX_TOILET_STALLS: f64 = 20.0;
const TANK_W: f64 = 460.0;
const TANK_D: f64 = 200.0;
const BOWL_RX: f64 = 180.0;
const BOWL_RY: f64 = 230.0;
const TURNING_RADIUS: f64 = 762.0;
/// MAX_SEATS and EDGE_TOLERANCE
const MAX_SEATS: f64 = 2000.0;
const EDGE_TOLERANCE: f64 = 0.01;
/// MAX_BOWLS: the most bowls in one compartment sink (the tool's maximum); a count above it is refused in both bodies
pub(crate) const MAX_BOWLS: f64 = 20.0;

fn p(x: f64, y: f64) -> P {
    P { x, y }
}

/// planShapes.ts's box: the rectangle from (x0, y0) to (x1, y1), anticlockwise
fn bx(x0: f64, y0: f64, x1: f64, y1: f64) -> [P; 4] {
    [p(x0, y0), p(x1, y0), p(x1, y1), p(x0, y1)]
}

/// planShapes.ts's chair: its seat and its back, for an edge point and the direction n pointing away from the table
fn chair(edge: P, n: P) -> ([P; 4], [P; 4]) {
    let t = p(-n.y, n.x);
    let at = |out: f64, side: f64| p(edge.x + n.x * out + t.x * side, edge.y + n.y * out + t.y * side);
    let rect = |o0: f64, o1: f64| [at(o0, -SEAT / 2.0), at(o1, -SEAT / 2.0), at(o1, SEAT / 2.0), at(o0, SEAT / 2.0)];
    (rect(-TUCK, SEAT - TUCK), rect(SEAT - TUCK, SEAT - TUCK + BACK))
}

/// a chair's seat then back, as two polylines
fn push_chair(lines: &mut Lines, c: &([P; 4], [P; 4])) {
    lines.push(&c.0);
    lines.push(&c.1);
}

/// planShapes.ts's roundedBox: the rectangle with each corner rounded to r, anticlockwise
fn rounded_box(x0: f64, y0: f64, x1: f64, y1: f64, r: f64) -> Vec<P> {
    let corners = [(x1 - r, y0 + r, -PI / 2.0), (x1 - r, y1 - r, 0.0), (x0 + r, y1 - r, PI / 2.0), (x0 + r, y0 + r, PI)];
    let mut out = Vec::with_capacity(4 * (CORNER_STEPS + 1));
    for (cx, cy, from) in corners {
        for i in 0..=CORNER_STEPS {
            let a = from + (PI / 2.0) * (i as f64 / CORNER_STEPS as f64);
            out.push(p(cx + r * js::cos(a), cy + r * js::sin(a)));
        }
    }
    out
}

/// geom's pointInPolygon (the crossing count, the same order of terms)
fn point_in_polygon(q: P, pts: &[P]) -> bool {
    let mut inside = false;
    let n = pts.len();
    let mut j = n.wrapping_sub(1);
    for i in 0..n {
        let a = pts[i];
        let b = pts[j];
        if (a.y > q.y) != (b.y > q.y) && q.x < ((b.x - a.x) * (q.y - a.y)) / (b.y - a.y) + a.x {
            inside = !inside;
        }
        j = i;
    }
    inside
}

/// planShapes.ts's rectTable (op 1701): length, width, ends (0 or 1). The table's outline, then each chair's seat and back.
fn rect_table(length: f64, width: f64, ends: bool) -> Value {
    if !(length > 0.0) || !(width > 0.0) {
        return Value::Null;
    }
    let per_side = js::max(1.0, (length / PLACE).floor());
    if 2.0 * per_side + if ends { 2.0 } else { 0.0 } > MAX_CHAIRS {
        return Value::Null;
    }
    let mut lines = Lines::default();
    let l = length / 2.0;
    let w = width / 2.0;
    lines.push(&[p(-l, -w), p(l, -w), p(l, w), p(-l, w)]);
    let mut i = 0.0;
    while i < per_side {
        let x = -length / 2.0 + (length * (i + 0.5)) / per_side;
        push_chair(&mut lines, &chair(p(x, width / 2.0), p(0.0, 1.0)));
        push_chair(&mut lines, &chair(p(x, -width / 2.0), p(0.0, -1.0)));
        i += 1.0;
    }
    if ends {
        push_chair(&mut lines, &chair(p(length / 2.0, 0.0), p(1.0, 0.0)));
        push_chair(&mut lines, &chair(p(-length / 2.0, 0.0), p(-1.0, 0.0)));
    }
    lines.value()
}

/// planShapes.ts's roundTable (op 1702): diameter, count. The chairs' seats and backs, the first on +x.
fn round_table(diameter: f64, count: f64) -> Value {
    if !(diameter > 0.0) || !(count >= 1.0) || count > MAX_CHAIRS {
        return Value::Null;
    }
    let r = diameter / 2.0;
    let mut lines = Lines::default();
    let mut k = 0.0;
    while k < count {
        let a = (2.0 * PI * k) / count;
        let n = p(js::cos(a), js::sin(a));
        push_chair(&mut lines, &chair(p(n.x * r, n.y * r), n));
        k += 1.0;
    }
    lines.value()
}

/// planShapes.ts's desk (op 1703): width, depth, config (0 straight, 1 left, 2 right), return width, return depth,
/// with a chair (0 or 1). The top, then the chair's seat and back when there is one.
fn desk(width: f64, depth: f64, config: u32, return_width: f64, return_depth: f64, with_chair: bool) -> Value {
    if !(width > 0.0) || !(depth > 0.0) {
        return Value::Null;
    }
    let l = width / 2.0;
    let mut lines = Lines::default();
    if config == 0 {
        lines.push(&bx(-l, -depth, l, 0.0));
        if with_chair {
            push_chair(&mut lines, &chair(p(0.0, -depth), p(0.0, -1.0)));
        }
        return lines.value();
    }
    if !(return_width > 0.0) || !(return_depth > 0.0) || return_depth >= width {
        return Value::Null;
    }
    if with_chair && width - return_depth < SEAT {
        return Value::Null;
    }
    let front = -depth - return_width;
    let left = config == 1;
    let top = if left {
        [p(-l, front), p(-l + return_depth, front), p(-l + return_depth, -depth), p(l, -depth), p(l, 0.0), p(-l, 0.0)]
    } else {
        [p(l - return_depth, front), p(l, front), p(l, 0.0), p(-l, 0.0), p(-l, -depth), p(l - return_depth, -depth)]
    };
    lines.push(&top);
    if with_chair {
        let open = if left { return_depth / 2.0 } else { -return_depth / 2.0 };
        push_chair(&mut lines, &chair(p(open, -depth), p(0.0, -1.0)));
    }
    lines.value()
}

/// planShapes.ts's shelving (op 1704): width, depth, thickness, back (0 or 1). The shelf, the two sides, and the back.
fn shelving(width: f64, depth: f64, thickness: f64, back: bool) -> Value {
    if !(width > 0.0) || !(depth > 0.0) || !(thickness > 0.0) || 2.0 * thickness >= width || (back && thickness >= depth) {
        return Value::Null;
    }
    let l = width / 2.0;
    let t = thickness;
    let mut lines = Lines::default();
    lines.push(&bx(-l + t, -depth, l - t, if back { -t } else { 0.0 }));
    lines.push(&bx(-l, -depth, -l + t, 0.0));
    lines.push(&bx(l - t, -depth, l, 0.0));
    if back {
        lines.push(&bx(-l + t, -t, l - t, 0.0));
    }
    lines.value()
}

/// planShapes.ts's clothesRod (op 1705): length, rodFrom, has a shelf (0 or 1), shelf depth. The shelf when there is
/// one, then the rod's two points.
fn clothes_rod(length: f64, rod_from: f64, has_shelf: bool, shelf_depth: f64) -> Value {
    if !(length > 0.0) || !(rod_from > 0.0) {
        return Value::Null;
    }
    if has_shelf && !(shelf_depth > rod_from) {
        return Value::Null;
    }
    let l = length / 2.0;
    let mut lines = Lines::default();
    if has_shelf {
        lines.push(&bx(-l, -shelf_depth, l, 0.0));
    }
    lines.push(&[p(-l, -rod_from), p(l, -rod_from)]);
    lines.value()
}

/// planShapes.ts's bath (op 1706): kind (0 tub, 1 shower), width, depth, side, drainFrom. The outline, the basin, the
/// drain's centre (a one-point list), and for a shower each fall as a two-point list from a basin corner to the drain.
fn bath(shower: bool, width: f64, depth: f64, side: f64, drain_from: f64) -> Value {
    if !(width > 0.0) || !(depth > 0.0) || !(side > 0.0) {
        return Value::Null;
    }
    let l = width / 2.0;
    let x0 = -l + side;
    let x1 = l - side;
    let y0 = -depth + side;
    let y1 = -side;
    if x1 - x0 <= 2.0 * DRAIN || y1 - y0 <= 2.0 * DRAIN {
        return Value::Null;
    }
    let mut lines = Lines::default();
    lines.push(&bx(-l, -depth, l, 0.0));
    if shower {
        let center = p(0.0, -depth / 2.0);
        let basin = bx(x0, y0, x1, y1);
        lines.push(&basin);
        lines.push(&[center]);
        for c in basin {
            let d = js::hypot2(c.x - center.x, c.y - center.y);
            lines.push(&[c, p(center.x + ((c.x - center.x) * DRAIN) / d, center.y + ((c.y - center.y) * DRAIN) / d)]);
        }
        return lines.value();
    }
    if !(drain_from >= DRAIN) || drain_from > x1 - x0 - DRAIN {
        return Value::Null;
    }
    let r = js::min(js::min(BASIN, (x1 - x0) / 2.0), (y1 - y0) / 2.0);
    lines.push(&rounded_box(x0, y0, x1, y1, r));
    lines.push(&[p(x0 + drain_from, (y0 + y1) / 2.0)]);
    lines.value()
}

/// planShapes.ts's grabBar (op 1707): length, diameter, clearance. The bar's outline, then a flange plate at each end.
fn grab_bar(length: f64, diameter: f64, clearance: f64) -> Value {
    if !(length > 0.0) || !(diameter > 0.0) || !(clearance > 0.0) || 2.0 * diameter >= length {
        return Value::Null;
    }
    let l = length / 2.0;
    let d = diameter;
    let out = -clearance - d;
    let mut lines = Lines::default();
    lines.push(&[p(-l, 0.0), p(-l, out), p(l, out), p(l, 0.0), p(l - d, 0.0), p(l - d, -clearance), p(-l + d, -clearance), p(-l + d, 0.0)]);
    let flange = |x: f64| bx(x - FLANGE / 2.0, -FLANGE_THICK, x + FLANGE / 2.0, 0.0);
    lines.push(&flange(-l + d / 2.0));
    lines.push(&flange(l - d / 2.0));
    lines.value()
}

/// planShapes.ts's fireplace (op 1708): width, rearWidth, depth, openingWidth, fireboxDepth, has a flue (0 or 1),
/// flue diameter, flue offset. The outline and the firebox; the flue's circle is the TypeScript's to build (its
/// centre and radius come from the same numbers), once the module has checked it fits.
fn fireplace(width: f64, rear_width: f64, depth: f64, opening: f64, firebox_depth: f64, flue: Option<(f64, f64)>) -> Value {
    if !(width > 0.0) || !(rear_width > 0.0) || !(depth > 0.0) || !(opening > 0.0) || !(firebox_depth > 0.0) {
        return Value::Null;
    }
    if opening >= width || firebox_depth >= depth {
        return Value::Null;
    }
    let taper = rear_width / width;
    let back_width = opening * taper;
    let side_at = |y: f64| (width + ((rear_width - width) * (y + depth)) / depth) / 2.0;
    let back_y = -depth + firebox_depth;
    if back_width / 2.0 >= side_at(back_y) {
        return Value::Null;
    }
    let mut lines = Lines::default();
    lines.push(&[p(-width / 2.0, -depth), p(width / 2.0, -depth), p(rear_width / 2.0, 0.0), p(-rear_width / 2.0, 0.0)]);
    lines.push(&[p(-opening / 2.0, -depth), p(opening / 2.0, -depth), p(back_width / 2.0, back_y), p(-back_width / 2.0, back_y)]);
    if let Some((diameter, offset)) = flue {
        let r = diameter / 2.0;
        if !(r > 0.0) || !(offset >= r) || offset + r > depth || r >= side_at(-offset) {
            return Value::Null;
        }
    }
    lines.value()
}

/// planShapes.ts's toiletStalls (op 1709). Output: the partitions (a list), the door leaves (a list), the doors' numbers
/// (hinge x, hinge y, radius, start, sweep, five each), the fixtures (a list), and the turning circles' numbers (centre
/// x, centre y, radius, three each).
#[allow(clippy::too_many_arguments)]
fn toilet_stalls(
    count: f64,
    w: f64,
    d: f64,
    t: f64,
    flags: [bool; 6],
    door: Option<(f64, f64, bool)>,
) -> Value {
    let [left, dividing, right, front, fixture, turning] = flags;
    if !(count >= 1.0) || count > MAX_TOILET_STALLS || !(w > 0.0) || !(d > 0.0) || !(t > 0.0) || t >= w {
        return Value::Null;
    }
    if fixture && (w < TANK_W + t || d < TANK_D + 2.0 * BOWL_RY + t) {
        return Value::Null;
    }
    if turning && (w < 2.0 * TURNING_RADIUS + t || d < 2.0 * TURNING_RADIUS + t) {
        return Value::Null;
    }
    let door = if front { door } else { None };
    if let Some((dw, doff, _)) = door {
        if !(dw > 0.0) || !(doff >= 0.0) || t / 2.0 + doff + dw > w - t / 2.0 {
            return Value::Null;
        }
    }
    let x0 = (-count * w) / 2.0;
    let mut panels = Lines::default();
    let mut k = 0.0;
    while k <= count {
        let on = if k == 0.0 {
            left
        } else if k == count {
            right
        } else {
            dividing
        };
        let x = x0 + k * w;
        if on {
            panels.push(&bx(x - t / 2.0, -d, x + t / 2.0, 0.0));
        }
        k += 1.0;
    }
    let mut leaves = Lines::default();
    let mut door_nums: Vec<f64> = Vec::new();
    let mut fixtures = Lines::default();
    let mut circles: Vec<f64> = Vec::new();
    let mut i = 0.0;
    while i < count {
        let a = x0 + i * w + t / 2.0;
        let b = x0 + (i + 1.0) * w - t / 2.0;
        if front {
            match door {
                None => panels.push(&bx(a, -d - t / 2.0, b, -d + t / 2.0)),
                Some((dw, doff, swing_out)) => {
                    let hinge = a + doff;
                    let end = hinge + dw;
                    if hinge > a {
                        panels.push(&bx(a, -d - t / 2.0, hinge, -d + t / 2.0));
                    }
                    if end < b {
                        panels.push(&bx(end, -d - t / 2.0, b, -d + t / 2.0));
                    }
                    let inward = !swing_out;
                    if inward {
                        leaves.push(&bx(hinge, -d, hinge + t, -d + dw));
                    } else {
                        leaves.push(&bx(hinge, -d - dw, hinge + t, -d));
                    }
                    door_nums.extend([hinge, -d, dw, if inward { 0.0 } else { -90.0 }, 90.0]);
                }
            }
        }
        let cx = (a + b) / 2.0;
        if fixture {
            let cy = -TANK_D - BOWL_RY;
            let bowl: Vec<P> = (0..ROUND_STEPS)
                .map(|j| {
                    let ang = (2.0 * PI * j as f64) / ROUND_STEPS as f64;
                    p(cx + BOWL_RX * js::cos(ang), cy + BOWL_RY * js::sin(ang))
                })
                .collect();
            fixtures.push(&bx(cx - TANK_W / 2.0, -TANK_D, cx + TANK_W / 2.0, 0.0));
            fixtures.push(&bowl);
        }
        if turning {
            circles.extend([cx, -d / 2.0, TURNING_RADIUS]);
        }
        i += 1.0;
    }
    Value::Arr(vec![panels.value(), leaves.value(), Value::F64s(door_nums), fixtures.value(), Value::F64s(circles)])
}

/// planShapes.ts's cabinet (op 1710): kind (0 base, 1 utility, 2 wall), length, depth, has a counter (0 or 1), overhang,
/// has a splash (0 or 1), splash. Output: the carcass, the marks (two-point lists), the counter (none or one), the
/// splash (none or one).
fn cabinet(kind: u32, length: f64, depth: f64, has_counter: bool, overhang: f64, has_splash: bool, splash: f64) -> Value {
    if !(length > 0.0) || !(depth > 0.0) {
        return Value::Null;
    }
    let l = length / 2.0;
    let carcass = bx(-l, -depth, l, 0.0);
    let [a, b, c, d] = carcass;
    let mut carcass_l = Lines::default();
    carcass_l.push(&carcass);
    let mut marks = Lines::default();
    let mut counter_l = Lines::default();
    let mut splash_l = Lines::default();
    if kind == 1 {
        marks.push(&[a, c]);
        marks.push(&[b, d]);
    } else if kind == 2 {
        marks.push(&[d, b]);
    } else if has_counter {
        let front = -depth - js::max(0.0, overhang);
        if has_splash && !(splash > 0.0 && splash < -front) {
            return Value::Null;
        }
        counter_l.push(&bx(-l, front, l, 0.0));
        if has_splash {
            splash_l.push(&bx(-l, -splash, l, 0.0));
        }
    }
    Value::Arr(vec![carcass_l.value(), marks.value(), counter_l.value(), splash_l.value()])
}

/// planShapes.ts's compartmentSink (op 1711): the eleven numbers in the order of its CompartmentSink fields. Output: the
/// counter, the rim and the splash (none or one each), the bowls, and each bowl's drain centre (x, y).
fn compartment_sink(v: [f64; 11]) -> Value {
    let [length, width, edge, splash, bowls, bowl_length, bowl_width, bowl_radius, offset_length, offset_width, between] = v;
    if !(length > 0.0) || !(width > 0.0) || !(edge >= 0.0) || !(splash >= 0.0) || edge + splash >= width || 2.0 * edge >= length {
        return Value::Null;
    }
    let l = length / 2.0;
    let mut counter_l = Lines::default();
    counter_l.push(&bx(-l, -width, l, 0.0));
    let mut rim_l = Lines::default();
    if edge > 0.0 {
        rim_l.push(&bx(-l + edge, -width + edge, l - edge, -splash));
    }
    let mut splash_l = Lines::default();
    if splash > 0.0 {
        splash_l.push(&bx(-l, -splash, l, 0.0));
    }
    let n = js::round(bowls);
    let mut bowls_l = Lines::default();
    let mut drains: Vec<f64> = Vec::new();
    if n <= 0.0 {
        return Value::Arr(vec![counter_l.value(), rim_l.value(), splash_l.value(), bowls_l.value(), Value::F64s(drains)]);
    }
    if !(bowl_length > 2.0 * DRAIN) || !(bowl_width > 2.0 * DRAIN) || !(between >= 0.0) || !(bowl_radius >= 0.0) {
        return Value::Null;
    }
    if n > MAX_BOWLS {
        return Value::Null;
    }
    let row = n * bowl_length + (n - 1.0) * between;
    let x0 = offset_length - row / 2.0;
    let yc = (-width - splash) / 2.0 + offset_width;
    let tol = 1e-6;
    if x0 < -l + edge - tol
        || x0 + row > l - edge + tol
        || yc - bowl_width / 2.0 < -width + edge - tol
        || yc + bowl_width / 2.0 > -splash + tol
    {
        return Value::Null;
    }
    let r = js::min(js::min(bowl_radius, bowl_length / 2.0), bowl_width / 2.0);
    let mut i = 0.0;
    while i < n {
        let a = x0 + i * (bowl_length + between);
        let (y0, y1) = (yc - bowl_width / 2.0, yc + bowl_width / 2.0);
        if r > 0.0 {
            bowls_l.push(&rounded_box(a, y0, a + bowl_length, y1, r));
        } else {
            bowls_l.push(&bx(a, y0, a + bowl_length, y1));
        }
        drains.extend([a + bowl_length / 2.0, yc]);
        i += 1.0;
    }
    Value::Arr(vec![counter_l.value(), rim_l.value(), splash_l.value(), bowls_l.value(), Value::F64s(drains)])
}

/// planShapes.ts's seatingSection (op 1712): the corners (x, y pairs), facing, seatSpacing, rowSpacing, alignment (0 align,
/// 1 offset). The outline anticlockwise, then each chair's seat and back.
fn seating_section(corners: &[P], facing: f64, seat_spacing: f64, row_spacing: f64, offset: bool) -> Value {
    if corners.len() < 3 || !(seat_spacing >= SEAT) || !(row_spacing >= SEAT + BACK) {
        return Value::Null;
    }
    let signed = signed_area(corners);
    if signed.abs() < 1e-9 {
        return Value::Null;
    }
    let outline: Vec<P> = if signed > 0.0 { corners.to_vec() } else { corners.iter().rev().copied().collect() };
    let f = p(js::cos(facing), js::sin(facing));
    let u = p(-f.y, f.x);
    let nn = p(-f.x, -f.y);
    let fs: Vec<f64> = outline.iter().map(|q| q.x * f.x + q.y * f.y).collect();
    let us: Vec<f64> = outline.iter().map(|q| q.x * u.x + q.y * u.y).collect();
    let front = js::max_of(&fs);
    let back = js::min_of(&fs);
    let mid = (js::min_of(&us) + js::max_of(&us)) / 2.0;
    let half = (js::max_of(&us) - js::min_of(&us)) / 2.0;
    let rows = ((front - back - SEAT - BACK) / row_spacing + 1e-9).floor() + 1.0;
    let across = (half / seat_spacing).ceil() + 1.0;
    let mut lines = Lines::default();
    lines.push(&outline);
    if rows < 1.0 {
        return lines.value();
    }
    if rows * (2.0 * across + 1.0) > 50.0 * MAX_SEATS {
        return Value::Null;
    }
    // corners pulled a hair toward the middle, so a seat whose edge lies on the outline counts as inside
    let inside = |pts: &[P]| -> bool {
        let cx = pts.iter().fold(0.0, |t, q| t + q.x) / pts.len() as f64;
        let cy = pts.iter().fold(0.0, |t, q| t + q.y) / pts.len() as f64;
        pts.iter().all(|q| {
            let d0 = js::hypot2(q.x - cx, q.y - cy);
            let d = if d0 == 0.0 || d0.is_nan() { 1.0 } else { d0 };
            point_in_polygon(p(q.x + ((cx - q.x) * EDGE_TOLERANCE) / d, q.y + ((cy - q.y) * EDGE_TOLERANCE) / d), &outline)
        })
    };
    let mut count = 0.0;
    let mut r = 0.0;
    while r < rows {
        let along = front - r * row_spacing;
        let shift = if offset && r % 2.0 == 1.0 { seat_spacing / 2.0 } else { 0.0 };
        let mut j = -across;
        while j <= across {
            let at = mid + shift + j * seat_spacing;
            let pt = p(f.x * along + u.x * at, f.y * along + u.y * at);
            let c = chair(p(pt.x + nn.x * TUCK, pt.y + nn.y * TUCK), nn);
            if inside(&c.0) && inside(&c.1) {
                push_chair(&mut lines, &c);
                count += 1.0;
                if count > MAX_SEATS {
                    return Value::Null;
                }
            }
            j += 1.0;
        }
        r += 1.0;
    }
    lines.value()
}

/// planShapes.ts's ceilingGrid (op 1713): the corners (x, y pairs), width, length, angle, centred (0 or 1). The outline
/// anticlockwise, then each grid line as two points.
fn ceiling_grid(corners: &[P], width: f64, length: f64, angle: f64, centred: bool) -> Value {
    if corners.len() < 3 || !(width > 0.0) || !(length > 0.0) {
        return Value::Null;
    }
    let signed = signed_area(corners);
    if signed.abs() < 1e-9 {
        return Value::Null;
    }
    let outline: Vec<P> = if signed > 0.0 { corners.to_vec() } else { corners.iter().rev().copied().collect() };
    let mut origin = p(0.0, 0.0);
    if centred {
        let u = p(js::cos(angle), js::sin(angle));
        let v = p(-u.y, u.x);
        let us: Vec<f64> = outline.iter().map(|q| q.x * u.x + q.y * u.y).collect();
        let vs: Vec<f64> = outline.iter().map(|q| q.x * v.x + q.y * v.y).collect();
        let mu = (js::min_of(&us) + js::max_of(&us)) / 2.0 + width / 2.0;
        let mv = (js::min_of(&vs) + js::max_of(&vs)) / 2.0 + length / 2.0;
        origin = p(u.x * mu + v.x * mv, u.y * mu + v.y * mv);
    }
    let Some(lines) = grid_lines(&outline, width, length, angle, origin) else {
        return Value::Null;
    };
    let mut out = Lines::default();
    out.push(&outline);
    for (a, b) in lines {
        out.push(&[a, b]);
    }
    out.value()
}

/// The number at input[i], or an error for a value that is not a number.
fn num(input: &Value, i: usize) -> Result<f64, String> {
    input.at(i).as_f64().ok_or_else(|| format!("argument {i} is a number"))
}

/// The corners (a flat list of x, y pairs), a point that is not finite handed back to the TypeScript.
fn corners(input: &Value, i: usize) -> Result<Vec<P>, String> {
    Ok(crate::points2(input.at(i))?.into_iter().map(|[x, y]| p(x, y)).collect())
}

/// Operations 1701 to 1714, one per builder (see each function above). Each takes its numbers in the order of the
/// TypeScript's parameters; a boolean is 0 or 1.
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    let n = |i: usize| num(input, i);
    let flag = |i: usize| -> Result<bool, String> { Ok(n(i)? != 0.0) };
    Ok(match own {
        1 => rect_table(n(0)?, n(1)?, flag(2)?),
        2 => round_table(n(0)?, n(1)?),
        3 => desk(n(0)?, n(1)?, n(2)? as u32, n(3)?, n(4)?, flag(5)?),
        4 => shelving(n(0)?, n(1)?, n(2)?, flag(3)?),
        5 => clothes_rod(n(0)?, n(1)?, flag(2)?, n(3)?),
        6 => bath(n(0)? != 0.0, n(1)?, n(2)?, n(3)?, n(4)?),
        7 => grab_bar(n(0)?, n(1)?, n(2)?),
        8 => {
            let flue = if flag(5)? { Some((n(6)?, n(7)?)) } else { None };
            fireplace(n(0)?, n(1)?, n(2)?, n(3)?, n(4)?, flue)
        }
        9 => {
            let door = if flag(8)? { Some((n(9)?, n(10)?, n(11)? != 0.0)) } else { None };
            toilet_stalls(
                n(0)?,
                n(1)?,
                n(2)?,
                n(3)?,
                [flag(4)?, flag(5)?, flag(6)?, flag(7)?, flag(12)?, flag(13)?],
                door,
            )
        }
        10 => cabinet(n(0)? as u32, n(1)?, n(2)?, flag(3)?, n(4)?, flag(5)?, n(6)?),
        11 => compartment_sink([n(0)?, n(1)?, n(2)?, n(3)?, n(4)?, n(5)?, n(6)?, n(7)?, n(8)?, n(9)?, n(10)?]),
        12 => seating_section(&corners(input, 0)?, n(1)?, n(2)?, n(3)?, n(4)? != 0.0),
        13 => ceiling_grid(&corners(input, 0)?, n(1)?, n(2)?, n(3)?, flag(4)?),
        _ => return Err(format!("no planShapes operation {own}")),
    })
}
