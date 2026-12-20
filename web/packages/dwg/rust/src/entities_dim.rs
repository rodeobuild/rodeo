//! read.ts's DIMENSION (every dimension kind, with its points, and the class dimensions with none): dimensionEntity,
//! dimensionPoints and dimensionPointPairs. Step for step with the TypeScript.

use rodeo_dxf::read::PairValue;
use std::f64::consts::PI;

use crate::bits::Bits;
use crate::bytes::R;
use crate::entities::{at3, extrusion, num, Body};
use crate::objects::{text, Ctx};
use crate::records::Pair;

const DEG: f64 = PI / 180.0;

/// The DXF kind (group 70's low bits) of each fixed DIMENSION type: 20 ordinate (6) to 26 diameter (3).
fn dimension_kind(typ: i64) -> Option<f64> {
    match typ {
        20 => Some(6.0),
        21 => Some(0.0),
        22 => Some(1.0),
        23 => Some(5.0),
        24 => Some(2.0),
        25 => Some(4.0),
        26 => Some(3.0),
        _ => None,
    }
}

/// dimensionEntity: the common data of a dimension (its text, its clone point and its flags), then the points of its kind.
/// Class dimensions (ARC_DIMENSION, LARGE_RADIAL_DIMENSION) come with type 0 and no points here.
pub fn dimension_entity(c: &mut Ctx, typ: i64) -> R<Body> {
    let v = c.m.v;
    if v >= 1024 {
        c.m.byte(); // version
    }
    let n = c.m.bd3();
    let mid = c.m.rd2(); // text middle point
    // the elevation is the z of the text middle point and of the clone point (and of the arc point of an angular dimension)
    let elevation = c.m.bd();
    // the flags (group 70 apart from the kind, as LibreDWG's dwg.spec decodes them): bit 0 clear is 128 (the text moved off
    // its default place), bit 1 is 32 (the block is the dimension's own); bit 3 is set in every public sample and not known
    let flags = c.m.byte();
    let typed = text(c)?; // the override text, as typed (empty when the measurement is shown)
    c.m.bd(); // text rotation
    c.m.bd(); // horizontal direction
    c.m.bd3(); // insertion scale
    c.m.bd(); // insertion rotation
    if v >= 1015 {
        c.m.bs(); // attachment point
        c.m.bs(); // line spacing style
        c.m.bd(); // line spacing factor
        c.m.bd(); // measurement
    }
    if v >= 1021 {
        c.m.bit();
        c.m.bit();
        c.m.bit(); // flipped arrows
    }
    let clone = c.m.rd2();
    // the defining points of this type come after the common data and before the handles
    let (points, x_type) = dimension_points(&mut c.m, typ, elevation)?;
    c.h.handle(c.handle)?; // dimension style
    let mut group70: Vec<Pair> = Vec::new();
    if let Some(kind) = dimension_kind(typ) {
        let mut value = kind as i64;
        if flags & 2 != 0 {
            value |= 32;
        }
        if flags & 1 == 0 {
            value |= 128;
        }
        if x_type {
            value |= 64;
        }
        group70.push(num(70.0, value as f64));
    }
    let mut pairs: Vec<Pair> = Vec::new();
    pairs.extend(at3(11.0, [mid.0, mid.1, elevation]));
    pairs.extend(at3(12.0, [clone.0, clone.1, elevation]));
    pairs.extend(group70);
    if !typed.is_empty() {
        pairs.push(Pair { code: 1.0, value: PairValue::Text(rodeo_dxf::read::Text::from(typed)) });
    }
    pairs.extend(points);
    pairs.extend(extrusion([n.x, n.y, n.z]));
    let r#ref = c.h.handle(c.handle)?;
    Ok(Body { typ: "DIMENSION".to_string(), pairs, r#ref: Some(r#ref), data: None, style: None })
}

/// dimensionPoints: the defining points of a dimension kind, and an ordinate dimension's X type from its flags byte.
fn dimension_points(m: &mut Bits, typ: i64, elevation: f64) -> R<(Vec<Pair>, bool)> {
    let pairs = dimension_point_pairs(m, typ, elevation)?;
    // an ordinate dimension ends with a flags byte whose bit 0 is its X type (group 70's 64)
    let x_type = if typ == 20 { (m.byte() & 1) == 1 } else { false };
    Ok((pairs, x_type))
}

fn dimension_point_pairs(m: &mut Bits, typ: i64, elevation: f64) -> R<Vec<Pair>> {
    let flat = |p: (f64, f64)| -> [f64; 3] { [p.0, p.1, elevation] };
    Ok(match typ {
        20 => {
            // ordinate: definition point, feature location, leader end (the flags byte after them is read by dimension_points)
            let d = m.bd3();
            let f = m.bd3();
            let l = m.bd3();
            let mut p = at3(10.0, [d.x, d.y, d.z]);
            p.extend(at3(13.0, [f.x, f.y, f.z]));
            p.extend(at3(14.0, [l.x, l.y, l.z]));
            p
        }
        21 | 22 => {
            // linear and aligned: the two extension line points, the definition point, the extension line rotation;
            // a linear one then has its dimension rotation
            let f = m.bd3();
            let s = m.bd3();
            let d = m.bd3();
            let ext = m.bd();
            let mut p = at3(13.0, [f.x, f.y, f.z]);
            p.extend(at3(14.0, [s.x, s.y, s.z]));
            p.extend(at3(10.0, [d.x, d.y, d.z]));
            p.push(num(52.0, ext / DEG));
            if typ == 21 {
                let r = m.bd();
                p.push(num(50.0, r / DEG));
            }
            p
        }
        23 => {
            // angular, three points: the definition point, the two line ends and the angle's vertex
            let d = m.bd3();
            let f = m.bd3();
            let s = m.bd3();
            let vertex = m.bd3();
            let mut p = at3(10.0, [d.x, d.y, d.z]);
            p.extend(at3(13.0, [f.x, f.y, f.z]));
            p.extend(at3(14.0, [s.x, s.y, s.z]));
            p.extend(at3(15.0, [vertex.x, vertex.y, vertex.z]));
            p
        }
        24 => {
            // angular, two lines: the arc's point (2RD, at the text's elevation), the line ends, the vertex and the definition point
            let arc = m.rd2();
            let f = m.bd3();
            let s = m.bd3();
            let vertex = m.bd3();
            let d = m.bd3();
            let mut p = at3(16.0, flat(arc));
            p.extend(at3(13.0, [f.x, f.y, f.z]));
            p.extend(at3(14.0, [s.x, s.y, s.z]));
            p.extend(at3(15.0, [vertex.x, vertex.y, vertex.z]));
            p.extend(at3(10.0, [d.x, d.y, d.z]));
            p
        }
        25 | 26 => {
            // radius and diameter: the definition point and the vertex (a diameter has its vertex first), then the leader length
            let first = m.bd3();
            let second = m.bd3();
            let (d, vertex) = if typ == 25 { (first, second) } else { (second, first) };
            let leader = m.bd();
            let mut p = at3(10.0, [d.x, d.y, d.z]);
            p.extend(at3(15.0, [vertex.x, vertex.y, vertex.z]));
            p.push(num(40.0, leader));
            p
        }
        _ => Vec::new(),
    })
}

