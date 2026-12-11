//! building.ts's wall, opening, section and member helpers (slice G3): alongWall, footprintOnWall, wallOutline,
//! openingCentre, lowestCorner, footprint, placer, memberBody, sectionName, sectionOutline and unitAlong, step for step.
//! Probe operations 450 to 469 (building_geom.rs routes them here); each takes the plain data the TypeScript reads.

use crate::bodies::{clean_ring, member_box, member_cylinder, P, V3};
use crate::building_geom::{field, fnum, nat, nums_of, or_num, pt_of, pt_value, pts_value, truthy, v3_of, M};
use rodeo_format::{js, Obj, Value};

/// The wall's reference line in millimetres: its begin and its end.
fn line_of(w: &Value) -> (P, P) {
    (P { x: field(w.get("begin"), "x") * M, y: field(w.get("begin"), "y") * M }, P { x: field(w.get("end"), "x") * M, y: field(w.get("end"), "y") * M })
}

fn centre_of(w: &Value) -> P {
    P { x: field(w.get("centre"), "x") * M, y: field(w.get("centre"), "y") * M }
}

/// building.ts's unitAlong: a wall's direction along its line, from its start.
pub fn unit_along(start: P, end: P) -> P {
    let len = or_num(js::hypot2(end.x - start.x, end.y - start.y), 1.0);
    P { x: (end.x - start.x) / len, y: (end.y - start.y) / len }
}

/// A point `d` mm along a wall's reference line (an arc when it is curved), and the direction there (alongWall).
pub fn along_wall(w: &Value, d: f64) -> (P, P) {
    let (b, e) = line_of(w);
    let arc = field(w, "arcAngle");
    if truthy(w.get("arcAngle")) && truthy(w.get("centre")) {
        let c = centre_of(w);
        let r = or_num(js::hypot2(b.x - c.x, b.y - c.y), 1.0);
        let a0 = js::atan2(b.y - c.y, b.x - c.x);
        let sign = js::sign(arc);
        let t = a0 + (sign * d) / r;
        return (P { x: c.x + r * js::cos(t), y: c.y + r * js::sin(t) }, P { x: -js::sin(t) * sign, y: js::cos(t) * sign });
    }
    let len = or_num(js::hypot2(e.x - b.x, e.y - b.y), 1.0);
    let dir = P { x: (e.x - b.x) / len, y: (e.y - b.y) / len };
    (P { x: b.x + dir.x * d, y: b.y + dir.y * d }, dir)
}

/// building.ts's footprintOnWall: whether a straight wall's cached footprint lies along it (curved walls: always).
pub fn footprint_on_wall(w: &Value, footprint: &Value) -> bool {
    if truthy(w.get("arcAngle")) {
        return true;
    }
    let (bx, by) = (field(w.get("begin"), "x"), field(w.get("begin"), "y"));
    let dx = field(w.get("end"), "x") - bx;
    let dy = field(w.get("end"), "y") - by;
    let len = js::hypot2(dx, dy);
    if len == 0.0 || len.is_nan() {
        // `!len` (NaN is falsy too)
        return true;
    }
    let reach = js::max(fnum(w.get("thickness")), fnum(w.get("endThickness"))) + field(w, "referenceOffset").abs() + 0.05;
    footprint.get("contours").as_arr().unwrap_or(&[]).iter().all(|c| {
        c.as_arr().unwrap_or(&[]).iter().all(|p| {
            let (px, py) = (field(p, "x"), field(p, "y"));
            let along = ((px - bx) * dx + (py - by) * dy) / len;
            let across = (-(px - bx) * dy + (py - by) * dx) / len;
            along > -reach && along < len + reach && across.abs() < reach
        })
    })
}

/// building.ts's wallOutline: a wall's plan outline from its reference line and faces, mm; None when it has no length.
pub fn wall_outline(w: &Value) -> Result<Option<Vec<Vec<P>>>, String> {
    let (b, e) = line_of(w);
    let len = js::hypot2(e.x - b.x, e.y - b.y);
    if len == 0.0 || len.is_nan() {
        return Ok(None);
    }
    let faces = w.get("faces");
    let (outside, in_begin, in_end) = (field(faces, "outside") * M, field(faces, "insideBegin") * M, field(faces, "insideEnd") * M);
    let arc = field(w, "arcAngle");
    if truthy(w.get("arcAngle")) && truthy(w.get("centre")) {
        // the faces are arcs about the same centre, offset from the reference arc
        let c = centre_of(w);
        let r = js::hypot2(b.x - c.x, b.y - c.y);
        let a0 = js::atan2(b.y - c.y, b.x - c.x);
        let n = js::max(2.0, (arc.abs() / (std::f64::consts::PI / 18.0)).ceil());
        // Array.from({ length: n + 1 }) past the length a JavaScript array can hold throws
        if !(n <= 4294967295.0) {
            return Err("Invalid array length".to_string());
        }
        // the left normal of a counter-clockwise arc points to its centre
        let side = |k: f64, off: f64| -> P {
            let t = a0 + (arc * k) / n;
            let rr = r - js::sign(arc) * off;
            P { x: c.x + rr * js::cos(t), y: c.y + rr * js::sin(t) }
        };
        let mut out: Vec<P> = Vec::new();
        let mut k = 0.0;
        while k <= n {
            out.push(side(k, outside));
            k += 1.0;
        }
        let mut inner: Vec<P> = Vec::new();
        let mut k = 0.0;
        while k <= n {
            inner.push(side(n - k, in_begin + ((in_end - in_begin) * (n - k)) / n));
            k += 1.0;
        }
        out.extend(inner);
        return Ok(Some(vec![clean_ring(&out)]));
    }
    let nx = -(e.y - b.y) / len;
    let ny = (e.x - b.x) / len;
    let at = |p: P, off: f64| -> P { P { x: p.x + nx * off, y: p.y + ny * off } };
    Ok(Some(vec![vec![at(b, outside), at(e, outside), at(e, in_end), at(b, in_begin)]]))
}

/// building.ts's openingCentre: where along its wall an opening's middle is, metres from the wall's begin.
pub fn opening_centre(o: &Value) -> f64 {
    let anchor = field(o, "anchor");
    let width = field(o, "width");
    field(o, "along") + if anchor < 0.0 { width / 2.0 } else if anchor > 0.0 { -width / 2.0 } else { 0.0 }
}

/// building.ts's lowestCorner: a flat roof's lowest-numbered outline corner (Archicad's vertex ids), mm; None when it
/// has none.
pub fn lowest_corner(poly: &Value) -> Option<P> {
    let ids = nums_of(poly.get("vertexIds").at(0));
    let contour = poly.get("contours").at(0);
    let index = if ids.is_empty() {
        0.0
    } else {
        // indexOf(Math.min(...ids)): NaN is never found
        let m = js::min_of(&ids);
        match ids.iter().position(|&x| x == m) {
            Some(i) => i as f64,
            None => -1.0,
        }
    };
    if index < 0.0 {
        return None;
    }
    let p = contour.as_arr()?.get(index as usize)?;
    if p.is_undefined() {
        return None;
    }
    let q = pt_of(p);
    Some(P { x: q.x * M, y: q.y * M })
}

/// building.ts's footprint: the plan rectangle from `corner` along `dir` for `a` and across it (along `n`) for `b`.
pub fn footprint(corner: V3, dir: P, n: P, a: f64, b: f64) -> Vec<P> {
    let o = P { x: corner[0], y: corner[1] };
    vec![o, P { x: o.x + dir.x * a, y: o.y + dir.y * a }, P { x: o.x + dir.x * a + n.x * b, y: o.y + dir.y * a + n.y * b }, P { x: o.x + n.x * b, y: o.y + n.y * b }]
}

/// building.ts's placer: a stair's or railing's plan point to world millimetres.
pub fn placer(pl: &Value, p: P) -> P {
    let m = nums_of(pl.get("matrix"));
    let origin = pl.get("origin");
    let (ox, oy) = (field(origin, "x"), field(origin, "y"));
    P { x: (ox + nat(&m, 0.0) * p.x + nat(&m, 1.0) * p.y) * M, y: (oy + nat(&m, 3.0) * p.x + nat(&m, 4.0) * p.y) * M }
}

/// Math.round(n * M) as the names built from a section read.
fn round_mm(v: f64) -> f64 {
    js::round(v * M)
}

/// building.ts's sectionName: "Rectangular 300 × 500", "Round Ø 400", "Profile", or "" for none.
pub fn section_name(s: &Value) -> String {
    let kind = s.get("kind").as_str().unwrap_or("").to_string();
    if !truthy(s) {
        return String::new();
    }
    if kind == "rectangular" {
        return format!("Rectangular {} × {}", js::num_to_string(round_mm(field(s, "width"))), js::num_to_string(round_mm(field(s, "height"))));
    }
    if kind == "circular" {
        return format!("Round Ø {}", js::num_to_string(round_mm(field(s, "diameter"))));
    }
    "Profile".to_string()
}

/// building.ts's sectionOutline: a column's section in plan about its origin, turned by `rotation`; mm.
pub fn section_outline(s: &Value, bounds: &Value, o: P, rotation: f64) -> Option<Vec<P>> {
    let (c, sn) = (js::cos(rotation), js::sin(rotation));
    let at = |x: f64, y: f64| -> P { P { x: o.x + x * c - y * sn, y: o.y + x * sn + y * c } };
    let kind = s.get("kind").as_str().unwrap_or("");
    let is_rect = kind == "rectangular";
    if kind == "circular" && field(s, "diameter") > 0.0 {
        let r = (field(s, "diameter") * M) / 2.0;
        let k_pi = std::f64::consts::PI;
        return Some((0..24).map(|k| at(r * js::cos((k as f64 * k_pi) / 12.0), r * js::sin((k as f64 * k_pi) / 12.0))).collect());
    }
    let (w, h) = if is_rect {
        (field(s, "width") * M, field(s, "height") * M)
    } else if truthy(bounds) {
        ((field(bounds, "maxX") - field(bounds, "minX")) * M, (field(bounds, "maxY") - field(bounds, "minY")) * M)
    } else {
        (0.0, 0.0)
    };
    if !(w > 0.0 && h > 0.0) {
        return None;
    }
    Some(vec![at(-w / 2.0, -h / 2.0), at(w / 2.0, -h / 2.0), at(w / 2.0, h / 2.0), at(-w / 2.0, h / 2.0)])
}

/// building.ts's memberBody: a member's body along `from` → `to`; a profiled one is the box of its profile, drawn
/// see-through. Gives the body's faces (and whether it is the profile's box), or None.
pub fn member_body(from: V3, to: V3, section: &Value, bounds: &Value, turn_by: f64) -> Option<Vec<(Vec<Vec<f64>>, bool)>> {
    let kind = section.get("kind").as_str().unwrap_or("").to_string();
    if truthy(section) && kind == "rectangular" && field(section, "width") > 0.0 && field(section, "height") > 0.0 {
        return Some(vec![(member_box(from, to, field(section, "width") * M, field(section, "height") * M, turn_by), false)]);
    }
    if truthy(section) && kind == "circular" && field(section, "diameter") > 0.0 {
        return Some(vec![(member_cylinder(from, to, field(section, "diameter") * M, 16.0), false)]);
    }
    if truthy(bounds) && field(bounds, "maxX") > field(bounds, "minX") && field(bounds, "maxY") > field(bounds, "minY") {
        let (w, d) = ((field(bounds, "maxX") - field(bounds, "minX")) * M, (field(bounds, "maxY") - field(bounds, "minY")) * M);
        return Some(vec![(member_box(from, to, w, d, turn_by), true)]);
    }
    None
}

/// The operations of this file: 450 alongWall([wall, d]), 451 footprintOnWall([wall, footprint]), 452 wallOutline(wall),
/// 453 openingCentre(opening), 454 lowestCorner(polygon), 455 footprint([corner, dir, n, a, b]), 456 placer([placed, p]),
/// 457 memberBody([from, to, section, bounds, turnBy]), 458 sectionName(section), 459 sectionOutline([section, bounds, o,
/// rotation]), 460 unitAlong([start, end]).
pub fn call(op: u32, input: &Value) -> Result<Value, String> {
    let at = |i: usize| input.at(i);
    Ok(match op {
        450 => {
            let (p, dir) = along_wall(at(0), fnum(at(1)));
            Value::from(Obj::new().set("p", pt_value(p)).set("dir", pt_value(dir)))
        }
        451 => Value::Bool(footprint_on_wall(at(0), at(1))),
        452 => match wall_outline(at(0))? {
            Some(rings) => Value::Arr(rings.into_iter().map(pts_value).collect()),
            None => Value::Null,
        },
        453 => Value::Num(opening_centre(at(0))),
        454 => match lowest_corner(at(0)) {
            Some(q) => pt_value(q),
            None => Value::Null,
        },
        455 => pts_value(footprint(v3_of(at(0)), pt_of(at(1)), pt_of(at(2)), fnum(at(3)), fnum(at(4)))),
        456 => pt_value(placer(at(0), pt_of(at(1)))),
        457 => match member_body(v3_of(at(0)), v3_of(at(1)), at(2), at(3), fnum(at(4))) {
            Some(bodies) => {
                let (faces, box_) = &bodies[0];
                let mut o = Obj::new().set("faces", Value::Arr(faces.iter().cloned().map(Value::Nums).collect()));
                if *box_ {
                    o = o.set("box", true);
                }
                Value::from(o)
            }
            None => Value::Null,
        },
        458 => Value::Str(section_name(at(0))),
        459 => match section_outline(at(0), at(1), pt_of(at(2)), fnum(at(3))) {
            Some(pts) => pts_value(pts),
            None => Value::Null,
        },
        460 => pt_value(unit_along(pt_of(at(0).get("start")), pt_of(at(0).get("end")))),
        _ => return Err(format!("no operation {op}")),
    })
}
