//! structure.ts's stairs (../../src/structure.ts: placementAfter, partsOf, stepLines, schemePolygons, treadOutlinesOf,
//! flightOf, walkOf, walkTreads, alignSteps, withWalkSteps, withFlightSteps, readStair21, readStair and their helpers),
//! step for step, on structure.rs's framework. A structure is a Value, as the TypeScript has it: the with-functions give
//! back the same object with the keys they change put in place (JavaScript's spread), so the key order is the TypeScript's.

use crate::construction;
use crate::objects::{byte, f64 as f64_at, g, guid_at, guid_text, u32, Guid};
use crate::structure::{
    element_start, finite, floor_of, frame_of, header_at, id_of, indirect_floor, links_of, linked, linked_first, p3_value, text_or_null, ByGuid, P2, P3, CLASS_RISER, CLASS_STAIR_BEAM, CLASS_STAIR_STRUCTURE, CLASS_TREAD, LINK_STAIR_TOP, R,
};
use crate::text_value;
use rodeo_format::{js, Obj, Value};
use std::collections::{HashMap, HashSet, VecDeque};

pub const LINK_STAIR_SCHEME: Guid = g("3f141750bd7ce14683e68cf63b89a01c");
pub const LINK_STAIR_SYMBOL: Guid = g("382c50615e11ba488491fbccad008f5d");
pub const LINK_STAIR_SYMBOL2: Guid = g("d1d250935c71fa4284e2faa5862a710e");
/// a stair's flight stringers by side, then a stringer's path, its flight's first and last treads and its two ends
const LINK_LEFT_STRINGERS: Guid = g("b97fb8de268bd241b2edc11111781d1d");
const LINK_RIGHT_STRINGERS: Guid = g("c6a1a6a50eddfa4f9ac92822c246b387");
const LINK_STRINGER_PATH: Guid = g("325f25e13fd2ab40a3c22dd877259d24");
const LINK_STRINGER_FIRST_TREAD: Guid = g("1cd2b86f43660740b8232e92027090a2");
const LINK_STRINGER_LAST_TREAD: Guid = g("4f1a9470ec36a44381c7789e8f1cba03");
const LINK_STRINGER_START: Guid = g("25e61238abe3be42be6496ecb5752246");
const LINK_STRINGER_END: Guid = g("cd8887e458bd9742885afd3fbdc1de05");

/// STAIR_PARTS: the classes partsOf gathers for a stair (its treads and risers).
pub const STAIR_PARTS: [Guid; 2] = [CLASS_TREAD, CLASS_RISER];

/// A step line: two ends (structure.ts's `{ a: Point2; b: Point2 }`).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Seg2 {
    pub a: P2,
    pub b: P2,
}

/// Rd: an f64 read where the TypeScript reads in range (the reads below are guarded by their loops).
/// The sort comparator for numbers that never returns NaN (structure.ts's byNumber): -1, 0 or 1. It orders as a - b does
/// where that is a number, and calls NaN and NaN (or two infinities) equal, as V8 does with a NaN from a - b.
fn by_number(a: f64, b: f64) -> f64 {
    if a < b {
        -1.0
    } else if a > b {
        1.0
    } else {
        0.0
    }
}

fn rd(d: &[u8], o: i64) -> f64 {
    f64_at(d, o).unwrap_or(f64::NAN)
}

fn fine(x: f64) -> bool {
    x.is_finite() && x.abs() < 1e7
}

fn p2_value(p: P2) -> Value {
    crate::structure::p2_value(p)
}

pub fn seg_value(s: &Seg2) -> Value {
    Obj::new().set("a", p2_value(s.a)).set("b", p2_value(s.b)).into()
}

pub fn points_value(ps: &[P2]) -> Value {
    Value::Arr(ps.iter().map(|p| p2_value(*p)).collect())
}

fn strs_value(v: &[Guid]) -> Value {
    Value::Arr(v.iter().map(|g| Value::Str(guid_text(g))).collect())
}

/// A number from a Value (NaN where it is not one).
pub fn num(v: &Value) -> f64 {
    v.as_f64().unwrap_or(f64::NAN)
}

/// A Point2 read from a Value's x and y.
pub fn p2_of(v: &Value) -> P2 {
    P2 { x: num(v.get("x")), y: num(v.get("y")) }
}

/// A list of Point2s read from an array Value.
pub fn points_of(v: &Value) -> Vec<P2> {
    v.as_arr().unwrap_or(&[]).iter().map(p2_of).collect()
}

/// JavaScript's truthiness for the values a structure holds (objects and arrays are truthy).
pub fn truthy(v: &Value) -> bool {
    match v {
        Value::Undefined | Value::Null | Value::Bool(false) => false,
        Value::Num(n) => *n != 0.0 && !n.is_nan(),
        Value::Str(s) => !s.is_empty(),
        _ => true,
    }
}

/// A copy of an object Value with keys set in place (replaced where present, appended otherwise), as `{ ...o, k: v }`.
pub fn spread_with(o: &Value, kvs: Vec<(&'static str, Value)>) -> Value {
    match o {
        Value::Obj(kv) => {
            let mut out = Obj(kv.clone());
            for (k, v) in kvs {
                out.put(k, v);
            }
            out.into()
        }
        _ => o.clone(),
    }
}

// ---- placement ---------------------------------------------------------------------------------------------------

/// placementAfter: a point followed by a 3x3 rotation (|det| = 1, unit rows; with `plan`, a turn about z only), the
/// first after `from`, tried at every byte.
pub fn placement_after(d: &[u8], from: i64, to: i64, plan: bool) -> R<Option<Value>> {
    let mut v = [0.0f64; 12];
    let mut p = from;
    'next: while p + 96 <= to {
        for k in 0..12 {
            let x = f64_at(d, p + 8 * k as i64)?;
            if !(x.is_finite() && x.abs() < 1e7) {
                p += 1;
                continue 'next;
            }
            v[k] = x;
        }
        let det = v[3] * (v[7] * v[11] - v[8] * v[10]) - v[4] * (v[6] * v[11] - v[8] * v[9]) + v[5] * (v[6] * v[10] - v[7] * v[9]);
        if (det.abs() - 1.0).abs() > 1e-6 {
            p += 1;
            continue;
        }
        if (js::hypot(&[v[3], v[4], v[5]]) - 1.0).abs() > 1e-6
            || (js::hypot(&[v[6], v[7], v[8]]) - 1.0).abs() > 1e-6
            || (js::hypot(&[v[9], v[10], v[11]]) - 1.0).abs() > 1e-6
        {
            p += 1;
            continue;
        }
        if plan && ((v[11] - 1.0).abs() > 1e-9 || v[5].abs() > 1e-9 || v[8].abs() > 1e-9) {
            p += 1;
            continue;
        }
        let origin = P3 { x: v[0], y: v[1], z: v[2] };
        let matrix: Vec<f64> = v[3..12].to_vec();
        return Ok(Some(Obj::new().set("origin", p3_value(origin)).set("matrix", Value::Nums(matrix)).into()));
    }
    Ok(None)
}

// ---- framework ---------------------------------------------------------------------------------------------------

/// partsOf: every object owned (01/11 links) from `root`, through objects of the given classes, by class (a Map's
/// entries in the order each class is first found; each list in the order its objects are).
pub fn parts_of(root: &[construction::Link], by: &ByGuid, classes: &[Guid]) -> Vec<(Guid, Vec<Guid>)> {
    let mut out: Vec<(Guid, Vec<Guid>)> = Vec::new();
    let mut seen: HashSet<Guid> = HashSet::new();
    let mut queue: VecDeque<Guid> = VecDeque::new();
    let push = |links: &[construction::Link], seen: &mut HashSet<Guid>, queue: &mut VecDeque<Guid>| {
        for l in links {
            if l.tag == 0x01 || l.tag == 0x11 {
                for t in &l.targets {
                    if seen.insert(*t) {
                        queue.push_back(*t);
                    }
                }
            }
        }
    };
    push(root, &mut seen, &mut queue);
    while let Some(gid) = queue.pop_front() {
        let Some(&d) = by.get(&gid) else { continue };
        let cls = guid_at(d, 0);
        if !classes.contains(&cls) {
            continue;
        }
        match out.iter_mut().find(|(c, _)| *c == cls) {
            Some(e) => e.1.push(gid),
            None => out.push((cls, vec![gid])),
        }
        push(&links_of(d), &mut seen, &mut queue);
    }
    out
}

/// The guids a parts list holds for one class (`parts.get(cls) ?? []`).
pub fn of_class(parts: &[(Guid, Vec<Guid>)], cls: &Guid) -> Vec<Guid> {
    parts.iter().find(|(c, _)| c == cls).map(|(_, l)| l.clone()).unwrap_or_default()
}

/// ownedOfClass: the objects a payload owns (01/11 links) that are of one class, in stored order.
fn owned_of_class(links: &[construction::Link], by: &ByGuid, cls: &Guid) -> Vec<Guid> {
    let mut out = Vec::new();
    for l in links {
        if l.tag == 0x01 || l.tag == 0x11 {
            for t in &l.targets {
                if let Some(d) = by.get(t) {
                    if guid_at(d, 0) == *cls {
                        out.push(*t);
                    }
                }
            }
        }
    }
    out
}

/// partNumbers: a number of each part, `at` bytes after its ID's end, kept when it is above 0 and at most `max`.
fn part_numbers(parts: &[Guid], by: &ByGuid, at: i64, max: f64) -> Obj {
    let mut out = Obj::new();
    for g in parts {
        let Some(d) = by.get(g) else { continue };
        let Some((end, limit)) = id_of(d) else { continue };
        if end + at + 8 > limit {
            continue;
        }
        let v = rd(d, end + at);
        if v.is_finite() && v > 1e-6 && v <= max {
            out.put(guid_text(g), v);
        }
    }
    out
}

/// STAIR_TEMPLATE_LINKS: the links by which a stair owns its settings copies of each kind of part, which Archicad never draws.
const STAIR_TEMPLATE_LINKS: [Guid; 10] = [
    g("8dd2ed316fa43a4cae73aa5f3ef32ea3"), // treads
    g("e02bffc9d0f4f142932963baf8d4ca56"),
    g("c0e52610198c7048a95897d9946e8965"), // risers
    g("c6d928d65476c2478de1f02fd1bea872"),
    g("e3f6c1b26ee9f747b5dd83777e922c9f"), // a flight's stringers
    g("9bfa725f2c980f41932b256f9aed901c"),
    g("b0b13a22feb50c4599e65f18da4ba344"), // a landing's stringers
    g("3a39026568cc3040b1dcbcfe88327035"),
    g("deb6450e9528d54491435d0f0eb7aacc"), // beams: a flight's, a landing's
    g("cdb33e5d8ba2c2499dc5d3d6b4c65e42"),
];

/// hiddenPart: a tread, riser, stringer or beam turned off in its stair's settings (the u32 9 bytes after its ID is 1).
fn hidden_part(d: &[u8]) -> bool {
    id_of(d).is_some_and(|(end, limit)| end + 13 <= limit && u32(d, end + 9) == 1)
}

/// unusedStairParts: a stair's parts that Archicad doesn't draw, in the order given.
fn unused_stair_parts(links: &[construction::Link], parts: &[Guid], by: &ByGuid) -> Vec<Guid> {
    let mut templates: HashSet<Guid> = HashSet::new();
    for l in links {
        if (l.tag == 0x01 || l.tag == 0x11) && STAIR_TEMPLATE_LINKS.contains(&l.typ) {
            templates.extend(l.targets.iter().copied());
        }
    }
    parts.iter().copied().filter(|g| templates.contains(g) || by.get(g).is_some_and(|d| hidden_part(d))).collect()
}

/// flightStringers: a stair's drawn straight flight stringers, by GUID.
fn flight_stringers(links: &[construction::Link], unused: &[Guid], by: &ByGuid) -> Obj {
    let mut out = Obj::new();
    for l in links {
        let side = if l.typ == LINK_LEFT_STRINGERS {
            1.0
        } else if l.typ == LINK_RIGHT_STRINGERS {
            -1.0
        } else {
            continue;
        };
        if l.tag != 0x01 && l.tag != 0x11 {
            continue;
        }
        for g in &l.targets {
            if unused.contains(g) {
                continue;
            }
            if let Some(s) = by.get(g).and_then(|d| read_stringer(d, side, by)) {
                out.put(guid_text(g), s);
            }
        }
    }
    out
}

/// readStringer: a flight stringer's section, path and ends, or None for one that isn't a straight band of a rectangular section.
fn read_stringer(d: &[u8], side: f64, by: &ByGuid) -> Option<Value> {
    let (id_end, limit) = id_of(d)?;
    if id_end + 55 > limit || u32(d, id_end + 19) != 2 {
        return None;
    }
    let links = links_of(d);
    let one = |typ: &Guid, owned: bool| -> Option<Guid> { links.iter().find(|l| l.typ == *typ && (l.tag == 0x02 || l.tag == 0x12) != owned).and_then(|l| l.targets.first().copied()) };
    let first = one(&LINK_STRINGER_FIRST_TREAD, false)?;
    let last = one(&LINK_STRINGER_LAST_TREAD, false)?;
    let path = by.get(&one(&LINK_STRINGER_PATH, true)?)?;
    let start = by.get(&one(&LINK_STRINGER_START, true)?)?;
    let end = by.get(&one(&LINK_STRINGER_END, true)?)?;
    let (start_cut, drop) = cut_of(start)?;
    let (end_cut, _) = cut_of(end)?;
    let (a, b) = path_of(path)?;
    let (thickness, width, offset) = (rd(d, id_end + 23), rd(d, id_end + 39), rd(d, id_end + 47));
    if !finite(&[thickness, width, offset]) || thickness < 1e-3 || width < 1e-3 || offset.abs() > 5.0 {
        return None;
    }
    Some(
        Obj::new()
            .set("side", side)
            .set("from", p2_value(a))
            .set("to", p2_value(b))
            .set("first", guid_text(&first))
            .set("last", guid_text(&last))
            .set("thickness", thickness)
            .set("width", width)
            .set("offset", offset)
            .set("start", start_cut)
            .set("end", end_cut)
            .set("drop", drop)
            .into(),
    )
}

/// cutOf: a stringer end's cut and how far down it stands off, or None in another layout.
fn cut_of(d: &[u8]) -> Option<(f64, f64)> {
    if d.len() < 77 || d[51] != 1 || d[52] != 2 {
        return None;
    }
    let drop = rd(d, 69);
    (finite(&[drop]) && drop.abs() <= 5.0).then(|| (u32(d, 57) as f64, drop))
}

/// pathOf: the two ends of a path record whose points all lie on one straight line, one after the other; None for any other.
fn path_of(d: &[u8]) -> Option<(P2, P2)> {
    const P: i64 = 52;
    if (d.len() as i64) < P + 96 || d[52..56] != [3, 0, 0x39, 0] {
        return None;
    }
    let n = u32(d, P + 36) as i64;
    if !(2..=1000).contains(&n) || u32(d, P + 40) != 0 || P + 64 + 16 * n > d.len() as i64 {
        return None;
    }
    let pts: Vec<P2> = (0..n).map(|k| P2 { x: rd(d, P + 64 + 16 * k), y: rd(d, P + 72 + 16 * k) }).collect();
    if !pts.iter().all(|q| finite(&[q.x, q.y])) {
        return None;
    }
    let (a, b) = (pts[0], pts[pts.len() - 1]);
    let len = js::hypot2(b.x - a.x, b.y - a.y);
    if len < 1e-3 {
        return None;
    }
    let (ux, uy) = ((b.x - a.x) / len, (b.y - a.y) / len);
    let mut along = 0.0;
    for q in &pts {
        let t = (q.x - a.x) * ux + (q.y - a.y) * uy;
        if ((q.y - a.y) * ux - (q.x - a.x) * uy).abs() > 1e-4 || t < along - 1e-6 {
            return None;
        }
        along = t;
    }
    Some((a, b))
}

// ---- step lines, schemes, flights and walks ----------------------------------------------------------------------

/// stepLines: the two-point line records of a scheme (03 00 3d 00), each line's ends (from the record's own ends
/// when they lie in its box, from its box otherwise).
pub fn step_lines(d: Option<&[u8]>) -> Vec<Seg2> {
    let mut out = Vec::new();
    let Some(d) = d else { return out };
    let len = d.len() as i64;
    let mut p: i64 = 39;
    while p + 36 <= len {
        if byte(d, p) != 3 || byte(d, p + 1) != 0 || byte(d, p + 2) != 0x3d || byte(d, p + 3) != 0 {
            p += 1;
            continue;
        }
        let (x0, y0, x1, y1) = (rd(d, p + 4), rd(d, p + 12), rd(d, p + 20), rd(d, p + 28));
        let (mut ax, mut ay, mut bx, mut by) = (x0, y0, x1, y1);
        if u32(d, p + 36) == 2 && p + 96 <= len {
            let (ex, ey, fx, fy) = (rd(d, p + 64), rd(d, p + 72), rd(d, p + 80), rd(d, p + 88));
            let in_box = ex >= x0 - 1e-6
                && ex <= x1 + 1e-6
                && ey >= y0 - 1e-6
                && ey <= y1 + 1e-6
                && fx >= x0 - 1e-6
                && fx <= x1 + 1e-6
                && fy >= y0 - 1e-6
                && fy <= y1 + 1e-6;
            if fine(ex) && fine(ey) && fine(fx) && fine(fy) && in_box {
                ax = ex;
                ay = ey;
                bx = fx;
                by = fy;
            }
        }
        if !(fine(ax) && fine(ay) && fine(bx) && fine(by)) || (ax == bx && ay == by) {
            p += 1;
            continue;
        }
        out.push(Seg2 { a: P2 { x: ax, y: ay }, b: P2 { x: bx, y: by } });
        p += 36;
    }
    out
}

/// schemePolygons: records 00 01 1f 00, the polygon's box, its vertex count and the closed vertex list.
pub fn scheme_polygons(d: &[u8]) -> Vec<Vec<P2>> {
    let mut out: Vec<Vec<P2>> = Vec::new();
    let len = d.len() as i64;
    let mut q: i64 = 39;
    'next: while q + 64 <= len {
        if byte(d, q) != 0 || byte(d, q + 1) != 1 || byte(d, q + 2) != 0x1f || byte(d, q + 3) != 0 {
            q += 1;
            continue;
        }
        let (x0, y0, x1, y1) = (rd(d, q + 4), rd(d, q + 12), rd(d, q + 20), rd(d, q + 28));
        let n = u32(d, q + 36) as i64;
        if !(fine(x0) && fine(y0) && fine(x1) && fine(y1)) || x0 > x1 || y0 > y1 || !(4..=4096).contains(&n) || q + 64 + 16 * n > len {
            q += 1;
            continue;
        }
        for i in 0..n {
            let x = rd(d, q + 64 + 16 * i);
            let y = rd(d, q + 72 + 16 * i);
            if !(fine(x) && fine(y) && x >= x0 - 1e-6 && x <= x1 + 1e-6 && y >= y0 - 1e-6 && y <= y1 + 1e-6) {
                q += 1;
                continue 'next;
            }
        }
        let first = (rd(d, q + 64), rd(d, q + 72));
        let last = (rd(d, q + 64 + 16 * (n - 1)), rd(d, q + 72 + 16 * (n - 1)));
        if js::hypot(&[first.0 - last.0, first.1 - last.1]) > 1e-6 {
            q += 1;
            continue;
        }
        let pts: Vec<P2> = (0..n - 1).map(|i| P2 { x: rd(d, q + 64 + 16 * i), y: rd(d, q + 72 + 16 * i) }).collect();
        out.push(pts);
        q += 64 + 16 * n;
    }
    out
}

/// treadOutlinesOf: each step line's tread outline, the first scheme polygon with both ends of that line and of the
/// next among its vertices; None (no key) when the scheme has none.
pub fn tread_outlines(o: Option<&[u8]>, steps: &[Seg2]) -> Option<Vec<Option<Vec<P2>>>> {
    let o = o?;
    if steps.len() < 2 {
        return None;
    }
    let polygons = scheme_polygons(o);
    if polygons.is_empty() {
        return None;
    }
    let has = |poly: &[P2], p: P2| poly.iter().any(|v| js::hypot(&[v.x - p.x, v.y - p.y]) < 1e-4);
    let mut outlines: Vec<Option<Vec<P2>>> = Vec::new();
    for (k, l) in steps.iter().enumerate() {
        let found = match steps.get(k + 1) {
            None => None,
            Some(nx) => polygons.iter().find(|poly| has(poly, l.a) && has(poly, l.b) && has(poly, nx.a) && has(poly, nx.b)).cloned(),
        };
        outlines.push(found);
    }
    if outlines.iter().any(|x| x.is_some()) {
        Some(outlines)
    } else {
        None
    }
}

/// The two ends of the two-point line record at `p` (its ends from +64), or None when they aren't finite.
fn line_at(d: &[u8], p: i64) -> Option<[P2; 2]> {
    let v = [rd(d, p + 64), rd(d, p + 72), rd(d, p + 80), rd(d, p + 88)];
    if !finite(&v) {
        return None;
    }
    Some([P2 { x: v[0], y: v[1] }, P2 { x: v[2], y: v[3] }])
}

/// flightOf: a straight flight's sides from its two-point line records (bottom end first), or None.
pub fn flight_of(d: &[u8]) -> Option<([P2; 2], [P2; 2])> {
    let len = d.len() as i64;
    let mut lines: Vec<[P2; 2]> = Vec::new();
    let same = |p: P2, q: P2| js::hypot(&[p.x - q.x, p.y - q.y]) < 1e-6;
    let mut p: i64 = 39;
    while p + 96 <= len {
        if byte(d, p) != 3 || byte(d, p + 1) != 0 || byte(d, p + 2) != 0x3d || byte(d, p + 3) != 0 || u32(d, p + 36) != 2 {
            p += 1;
            continue;
        }
        if let Some(l) = line_at(d, p) {
            if !same(l[0], l[1]) && !lines.iter().any(|m| same(m[0], l[0]) && same(m[1], l[1])) {
                lines.push(l);
            }
        }
        p += 1;
    }
    let mid = |p: P2, q: P2| P2 { x: (p.x + q.x) / 2.0, y: (p.y + q.y) / 2.0 };
    let near = |p: P2, q: P2| js::hypot(&[p.x - q.x, p.y - q.y]) < 1e-4;
    for (wi, w) in lines.iter().enumerate() {
        for (ai, a) in lines.iter().enumerate() {
            for (bi, b) in lines.iter().enumerate() {
                if ai == bi || ai == wi || bi == wi {
                    continue;
                }
                if near(mid(a[0], b[0]), w[0]) && near(mid(a[1], b[1]), w[1]) {
                    return Some((*a, *b));
                }
            }
        }
    }
    None
}

fn area(ps: &[P2]) -> f64 {
    let n = ps.len();
    let s = ps.iter().enumerate().fold(0.0, |t, (k, q)| {
        let nx = ps[(k + 1) % n];
        t + q.x * nx.y - nx.x * q.y
    });
    s.abs() / 2.0
}

/// walkOf: an older stair layout's outline, walking line and flight bounds from its polyline records, or None.
pub fn walk_of(d: &[u8]) -> Option<(Vec<P2>, Vec<P2>, Vec<(P2, P2)>)> {
    let len = d.len() as i64;
    let same = |p: P2, q: P2| js::hypot(&[p.x - q.x, p.y - q.y]) < 1e-6;
    let mut records: Vec<Vec<P2>> = Vec::new();
    let mut p: i64 = 39;
    while p + 64 <= len {
        if byte(d, p) != 3 || byte(d, p + 1) != 0 || byte(d, p + 2) != 0x3d || byte(d, p + 3) != 0 {
            p += 1;
            continue;
        }
        let n = u32(d, p + 36) as i64;
        if n < 2 || n > 1000 || u32(d, p + 40) != 0 || p + 64 + 16 * n > len {
            p += 1;
            continue;
        }
        let mut pts: Vec<P2> = Vec::new();
        for k in 0..n {
            let q = P2 { x: rd(d, p + 64 + 16 * k), y: rd(d, p + 64 + 16 * k + 8) };
            if !finite(&[q.x, q.y]) || q.x.abs() > 1e5 || q.y.abs() > 1e5 {
                break;
            }
            if pts.last().is_none_or(|l| !same(*l, q)) {
                pts.push(q);
            }
        }
        if pts.len() >= 2 {
            records.push(pts);
        }
        p += 1;
    }
    let mut outline: Option<Vec<P2>> = None;
    for ps in &records {
        if ps.len() >= 3 && outline.as_ref().is_none_or(|b| area(ps) > area(b) + 1e-9) {
            outline = Some(ps.clone());
        }
    }
    let outline = outline?;
    if area(&outline) < 1e-6 {
        return None;
    }
    let n = outline.len();
    let inside = |q: P2| -> bool {
        let mut c = false;
        let mut j = n - 1;
        for i in 0..n {
            let a = outline[i];
            let b = outline[j];
            if (a.y > q.y) != (b.y > q.y) && q.x < ((b.x - a.x) * (q.y - a.y)) / (b.y - a.y) + a.x {
                c = !c;
            }
            j = i;
        }
        c
    };
    let back_and_forth = |ps: &[P2]| ps.len() >= 3 && (0..ps.len()).all(|k| same(ps[k], ps[ps.len() - 1 - k]));
    let mut bounds: Vec<(P2, P2)> = (0..n).map(|k| (outline[k], outline[(k + 1) % n])).collect();
    for ps in &records {
        if back_and_forth(ps) {
            let mut k = 0usize;
            while 2 * (k + 1) <= ps.len() - 1 {
                bounds.push((ps[k], ps[k + 1]));
                k += 1;
            }
        }
    }
    let lines: Vec<&Vec<P2>> = records
        .iter()
        .filter(|ps| !back_and_forth(ps) && area(ps) < area(&outline) - 1e-6 && ps.iter().all(|q| inside(*q)) && !same(ps[0], ps[ps.len() - 1]))
        .collect();
    let line = (*lines.first()?).clone();
    if lines.iter().any(|ps| ps.len() != line.len() || ps.iter().enumerate().any(|(k, q)| !same(*q, line[k]))) {
        return None;
    }
    if bounds.len() > n {
        Some((outline, line, bounds))
    } else {
        None
    }
}

/// alignSteps: step lines turned the same way (each a end on the side the previous one's a end was), by which pairing joins nearer.
pub fn align_steps(lines: &[Seg2]) -> Vec<Seg2> {
    let gap = |p: P2, q: P2| js::hypot(&[p.x - q.x, p.y - q.y]);
    let mut out: Vec<Seg2> = Vec::new();
    for l in lines {
        let pushed = match out.last() {
            Some(prev) if gap(prev.a, l.b) + gap(prev.b, l.a) < gap(prev.a, l.a) + gap(prev.b, l.b) => Seg2 { a: l.b, b: l.a },
            _ => *l,
        };
        out.push(pushed);
    }
    out
}

/// walkTreads: each step's tread from line k to line k + 1, along the outline (the corners it passes, the shorter way).
pub fn walk_treads(lines: &[Seg2], outline: &[P2]) -> Vec<Option<Vec<P2>>> {
    let n = outline.len();
    let edge: Vec<f64> = (0..n)
        .map(|i| {
            let p = outline[i];
            let q = outline[(i + 1) % n];
            js::hypot(&[q.x - p.x, q.y - p.y])
        })
        .collect();
    let cum: Vec<f64> = (0..n)
        .map(|i| {
            let mut t = 0.0;
            for e in &edge[..i] {
                t += *e;
            }
            t
        })
        .collect();
    let total = edge.iter().fold(0.0, |t, e| t + e);
    let ring_at = |p: P2| -> Option<f64> {
        for i in 0..n {
            let a = outline[i];
            let b = outline[(i + 1) % n];
            if edge[i] < 1e-9 {
                continue;
            }
            let t = ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / (edge[i] * edge[i]);
            if t < -1e-6 || t > 1.0 + 1e-6 {
                continue;
            }
            if js::hypot(&[a.x + t * (b.x - a.x) - p.x, a.y + t * (b.y - a.y) - p.y]) < 1e-3 {
                return Some(cum[i] + t * edge[i]);
            }
        }
        None
    };
    let between = |p: P2, q: P2| -> Vec<P2> {
        let (Some(sp), Some(sq)) = (ring_at(p), ring_at(q)) else { return Vec::new() };
        let fwd = js::rem(js::rem(sq - sp, total) + total, total);
        let mut out: Vec<(f64, P2)> = Vec::new();
        for i in 0..n {
            let dd = if fwd <= total / 2.0 { js::rem(js::rem(cum[i] - sp, total) + total, total) } else { js::rem(js::rem(sp - cum[i], total) + total, total) };
            if dd > 1e-6 && dd < js::min(fwd, total - fwd) - 1e-6 {
                out.push((dd, outline[i]));
            }
        }
        js::sort_by(&mut out, |x, y| by_number(x.0, y.0));
        out.into_iter().map(|x| x.1).collect()
    };
    let same = |p: P2, q: P2| js::hypot(&[p.x - q.x, p.y - q.y]) < 1e-6;
    (0..lines.len())
        .map(|k| {
            let l = lines[k];
            let next = lines.get(k + 1)?;
            let mut ring = vec![l.a];
            ring.extend(between(l.a, next.a));
            ring.push(next.a);
            ring.push(next.b);
            ring.extend(between(next.b, l.b));
            ring.push(l.b);
            let m = ring.len();
            let pts: Vec<P2> = (0..m).filter(|&i| !same(ring[i], ring[(i + 1) % m])).map(|i| ring[i]).collect();
            if pts.len() >= 3 {
                Some(pts)
            } else {
                None
            }
        })
        .collect()
}

/// The stairs of a structure Value, as a Vec of their Values.
fn stairs_list(structure: &Value) -> Vec<Value> {
    structure.get("stairs").as_arr().unwrap_or(&[]).to_vec()
}

/// The placement's origin and 9-number matrix of a stair Value.
fn placement_parts(s: &Value) -> Option<(P3, Vec<f64>)> {
    let pl = s.get("placement");
    if !truthy(pl) {
        return None;
    }
    let o = pl.get("origin");
    let origin = P3 { x: num(o.get("x")), y: num(o.get("y")), z: num(o.get("z")) };
    let m = pl.get("matrix").nums()?;
    Some((origin, m))
}

/// The guids of a Value's string list (`treads`, `risers`).
fn guids_of(v: &Value) -> Vec<String> {
    v.as_arr().unwrap_or(&[]).iter().filter_map(|x| x.as_str().map(|s| s.to_string())).collect()
}

/// The owner-and-position parts a with-function reads: `o.owner?.kind === "stair part"` and the owner's guid.
fn part_owner(o: &Value) -> Option<(String, String)> {
    let owner = o.get("owner");
    if !truthy(owner) || owner.get("kind").as_str() != Some("stair part") {
        return None;
    }
    Some((owner.get("kind").as_str()?.to_string(), owner.get("guid").as_str()?.to_string()))
}

/// Where each part stands in its stair's own plan coordinates (the local point of a placed part), if placed.
fn local_of(pos: P3, origin: P3, m: &[f64]) -> Option<P3> {
    let det = m[0] * m[4] - m[3] * m[1];
    if det.abs() < 1e-9 {
        return None;
    }
    let dx = pos.x - origin.x;
    let dy = pos.y - origin.y;
    Some(P3 { x: (m[4] * dx - m[3] * dy) / det, y: ((-m[1]) * dx + m[0] * dy) / det, z: pos.z })
}

fn position_of(o: &Value) -> P3 {
    let p = o.get("position");
    P3 { x: num(p.get("x")), y: num(p.get("y")), z: num(p.get("z")) }
}

/// withWalkSteps: step lines for each stair laid out by its walking line, where its placed treads and risers stand.
pub fn with_walk_steps(structure: &Value, parts: &Value) -> Value {
    let stairs = stairs_list(structure);
    let qualifies = |s: &Value| truthy(s.get("walk")) && truthy(s.get("placement")) && s.get("stepLines").as_arr().is_none_or(|a| a.is_empty());
    if !stairs.iter().any(|s| qualifies(s)) {
        return structure.clone();
    }
    let mut stair_of_part: HashMap<String, usize> = HashMap::new();
    for (i, s) in stairs.iter().enumerate() {
        if qualifies(s) {
            for g in guids_of(s.get("treads")).into_iter().chain(guids_of(s.get("risers"))) {
                stair_of_part.insert(g, i);
            }
        }
    }
    let mut placed: Vec<Vec<P3>> = vec![Vec::new(); stairs.len()];
    for o in parts.as_arr().unwrap_or(&[]) {
        let Some((_, gid)) = part_owner(o) else { continue };
        let Some(&si) = stair_of_part.get(&gid) else { continue };
        let pos = position_of(o);
        if js::hypot(&[pos.x, pos.y]) < 1e-9 {
            continue;
        }
        let Some((origin, m)) = placement_parts(&stairs[si]) else { continue };
        let Some(local) = local_of(pos, origin, &m) else { continue };
        let list = &mut placed[si];
        if !list.iter().any(|q| js::hypot(&[q.x - local.x, q.y - local.y]) < 1e-3) {
            list.push(local);
        }
    }
    let mut out_stairs: Vec<Value> = Vec::with_capacity(stairs.len());
    for (si, s) in stairs.iter().enumerate() {
        let at = &placed[si];
        if at.len() < 2 {
            out_stairs.push(s.clone());
            continue;
        }
        let walk = s.get("walk");
        let line = points_of(walk.get("line"));
        let outline = points_of(walk.get("outline"));
        let bounds: Vec<(P2, P2)> = walk
            .get("bounds")
            .as_arr()
            .unwrap_or(&[])
            .iter()
            .map(|b| (p2_of(b.at(0)), p2_of(b.at(1))))
            .collect();
        match walk_steps_for(at, &line, &outline, &bounds) {
            Some((lines, treads)) => {
                let steps: Vec<Value> = lines.iter().map(seg_value).collect();
                let tv: Vec<Value> = treads.into_iter().map(|t| t.map_or(Value::Null, |p| points_value(&p))).collect();
                out_stairs.push(spread_with(
                    s,
                    vec![
                        ("stepLines", Value::Arr(steps)),
                        ("outline", walk.get("outline").clone()),
                        ("walkingLine", walk.get("line").clone()),
                        ("treadOutlines", Value::Arr(tv)),
                    ],
                ));
            }
            None => out_stairs.push(s.clone()),
        }
    }
    spread_with(structure, vec![("stairs", Value::Arr(out_stairs))])
}

/// The step lines and tread outlines of one stair laid out by its walk (None where the TypeScript returns the stair as it was).
fn walk_steps_for(at: &[P3], line: &[P2], outline: &[P2], bounds: &[(P2, P2)]) -> Option<(Vec<Seg2>, Vec<Option<Vec<P2>>>)> {
    // the walking line's direction where it passes nearest a point
    let along = |q: P2| -> Option<P2> {
        let mut best = f64::INFINITY;
        let mut dir: Option<P2> = None;
        for k in 0..line.len().saturating_sub(1) {
            let a = line[k];
            let b = line[k + 1];
            let vx = b.x - a.x;
            let vy = b.y - a.y;
            let l2 = vx * vx + vy * vy;
            if l2 < 1e-12 {
                continue;
            }
            let t = js::max(0.0, js::min(1.0, ((q.x - a.x) * vx + (q.y - a.y) * vy) / l2));
            let dist = js::hypot(&[a.x + t * vx - q.x, a.y + t * vy - q.y]);
            if dist < best - 1e-9 {
                best = dist;
                dir = Some(P2 { x: vx / l2.sqrt(), y: vy / l2.sqrt() });
            }
        }
        if best < 0.05 {
            dir
        } else {
            None
        }
    };
    // how far from q along u to the nearest bound
    let reach = |q: P2, u: P2| -> f64 {
        let mut best = f64::INFINITY;
        for &(a, b) in bounds {
            let ex = b.x - a.x;
            let ey = b.y - a.y;
            let len = js::hypot(&[ex, ey]);
            let den = u.x * ey - u.y * ex;
            if den.abs() < 1e-6 * len {
                if ((q.x - a.x) * ey - (q.y - a.y) * ex).abs() / len > 0.01 {
                    continue;
                }
                for e in [a, b] {
                    let t = (e.x - q.x) * u.x + (e.y - q.y) * u.y;
                    if t > 1e-6 {
                        best = js::min(best, t);
                    }
                }
                continue;
            }
            let t = ((a.x - q.x) * ey - (a.y - q.y) * ex) / den;
            let v = ((a.x - q.x) * u.y - (a.y - q.y) * u.x) / den;
            if t > 1e-6 && v >= -1e-6 && v <= 1.0 + 1e-6 {
                best = js::min(best, t);
            }
        }
        best
    };
    let mut sorted: Vec<P3> = at.to_vec();
    js::sort_by(&mut sorted, |p, r| by_number(p.z, r.z));
    let mut steps: Vec<Seg2> = Vec::new();
    for q in sorted {
        let qp = P2 { x: q.x, y: q.y };
        let w = along(qp)?;
        let n = P2 { x: -w.y, y: w.x };
        let ta = reach(qp, n);
        let tb = reach(qp, P2 { x: -n.x, y: -n.y });
        if !ta.is_finite() || !tb.is_finite() {
            return None;
        }
        steps.push(Seg2 { a: P2 { x: qp.x + n.x * ta, y: qp.y + n.y * ta }, b: P2 { x: qp.x - n.x * tb, y: qp.y - n.y * tb } });
    }
    let lines = align_steps(&steps);
    let treads = walk_treads(&lines, outline);
    Some((lines, treads))
}

/// withFlightSteps: step lines for each stair that has a flight but no scheme, from where its placed parts stand along the flight.
pub fn with_flight_steps(structure: &Value, parts: &Value) -> Value {
    let stairs = stairs_list(structure);
    let qualifies = |s: &Value| truthy(s.get("flight")) && truthy(s.get("placement")) && s.get("stepLines").as_arr().is_none_or(|a| a.is_empty());
    if !stairs.iter().any(|s| qualifies(s)) {
        return structure.clone();
    }
    let mut stair_of_part: HashMap<String, usize> = HashMap::new();
    for (i, s) in stairs.iter().enumerate() {
        if qualifies(s) {
            for g in guids_of(s.get("treads")).into_iter().chain(guids_of(s.get("risers"))) {
                stair_of_part.insert(g, i);
            }
        }
    }
    let mut along: Vec<Vec<f64>> = vec![Vec::new(); stairs.len()];
    for o in parts.as_arr().unwrap_or(&[]) {
        let Some((_, gid)) = part_owner(o) else { continue };
        let Some(&si) = stair_of_part.get(&gid) else { continue };
        let pos = position_of(o);
        if js::hypot(&[pos.x, pos.y]) < 1e-9 {
            continue;
        }
        let Some((origin, m)) = placement_parts(&stairs[si]) else { continue };
        let Some(local3) = local_of(pos, origin, &m) else { continue };
        let local = P2 { x: local3.x, y: local3.y };
        let fl = stairs[si].get("flight");
        let a = points_of(fl.get("a"));
        let b = points_of(fl.get("b"));
        let w0 = P2 { x: (a[0].x + b[0].x) / 2.0, y: (a[0].y + b[0].y) / 2.0 };
        let w = P2 { x: (a[1].x + b[1].x) / 2.0 - w0.x, y: (a[1].y + b[1].y) / 2.0 - w0.y };
        let len2 = w.x * w.x + w.y * w.y;
        let t = ((local.x - w0.x) * w.x + (local.y - w0.y) * w.y) / len2;
        if len2 > 1e-12 && t > -0.01 && t < 1.01 {
            along[si].push(t);
        }
    }
    let mut out_stairs: Vec<Value> = Vec::with_capacity(stairs.len());
    for (si, s) in stairs.iter().enumerate() {
        let mut ts = along[si].clone();
        js::sort_by(&mut ts, |p, q| by_number(*p, *q));
        let distinct: Vec<f64> = ts.iter().enumerate().filter(|(i, t)| *i == 0 || **t - ts[*i - 1] > 1e-4).map(|(_, t)| *t).collect();
        let mut gaps: Vec<f64> = (1..distinct.len()).map(|i| distinct[i] - distinct[i - 1]).collect();
        js::sort_by(&mut gaps, |p, q| by_number(*p, *q));
        if gaps.is_empty() {
            out_stairs.push(s.clone());
            continue;
        }
        let n = js::round(1.0 / gaps[gaps.len() >> 1]);
        if !(n >= 1.0 && n <= 500.0) {
            out_stairs.push(s.clone());
            continue;
        }
        let n = n as usize;
        let fl = s.get("flight");
        let a = points_of(fl.get("a"));
        let b = points_of(fl.get("b"));
        let at = |l: &[P2], t: f64| P2 { x: l[0].x + (l[1].x - l[0].x) * t, y: l[0].y + (l[1].y - l[0].y) * t };
        let steps: Vec<Seg2> = (0..=n)
            .map(|k| {
                let f = k as f64 / n as f64;
                Seg2 { a: at(&a, f), b: at(&b, f) }
            })
            .collect();
        let outline: Vec<P2> = steps.iter().map(|l| l.a).chain(steps.iter().rev().map(|l| l.b)).collect();
        let walking: Vec<P2> = steps.iter().map(|l| P2 { x: (l.a.x + l.b.x) / 2.0, y: (l.a.y + l.b.y) / 2.0 }).collect();
        out_stairs.push(spread_with(
            s,
            vec![
                ("stepLines", Value::Arr(steps.iter().map(seg_value).collect())),
                ("outline", points_value(&outline)),
                ("walkingLine", points_value(&walking)),
            ],
        ));
    }
    spread_with(structure, vec![("stairs", Value::Arr(out_stairs))])
}

// ---- reading a stair -----------------------------------------------------------------------------------------------

/// readStair21: an Archicad 21 stair (its element header is a slab's; its treads and risers are their own library parts).
pub fn read_stair_21(guid: Guid, d: &[u8], by: &ByGuid) -> R<Value> {
    let h = construction::header_of(d, false, true)?;
    let links = links_of(d);
    let parts = parts_of(&links, by, &STAIR_PARTS);
    let placement = placement_after(d, h.end, h.frame.end, true)?;
    let (treads, risers) = (of_class(&parts, &CLASS_TREAD), of_class(&parts, &CLASS_RISER));
    let structures = [owned_of_class(&links, by, &CLASS_STAIR_STRUCTURE), owned_of_class(&links, by, &CLASS_STAIR_BEAM)].concat();
    let unused = unused_stair_parts(&links, &[treads.clone(), risers.clone(), structures.clone()].concat(), by);
    let mut o = Obj::new()
        .set("guid", guid_text(&guid))
        .set("story", h.story as f64)
        .set("layer", h.layer as f64)
        .set("id", text_value(&h.id))
        .set("floor", text_or_null(floor_of(&links)))
        .set("topFloor", text_or_null(indirect_floor(&links, &LINK_STAIR_TOP, by)))
        .set("treads", strs_value(&treads))
        .set("risers", strs_value(&risers))
        .set("stepLines", Value::Arr(Vec::new()))
        .set("outline", Value::Arr(Vec::new()))
        .set("walkingLine", Value::Arr(Vec::new()))
        .set("placement", placement.unwrap_or(Value::Null))
        .set("symbols", strs_value(&[linked(&links, &LINK_STAIR_SYMBOL, false), linked(&links, &LINK_STAIR_SYMBOL2, false)].concat()))
        .set("treadThickness", part_numbers(&treads, by, 13, 1.0))
        .set("structures", strs_value(&structures));
    if !unused.is_empty() {
        o.put("unusedParts", strs_value(&unused));
    }
    let o = o.set("riserThickness", part_numbers(&risers, by, 17, 0.2)).set("riserSlant", part_numbers(&risers, by, 33, std::f64::consts::FRAC_PI_2));
    Ok(o.into())
}

/// readStair: a stair as the TypeScript's object, or None where it doesn't read.
pub fn read_stair(guid: Guid, d: &[u8], by: &ByGuid) -> R<Option<Value>> {
    let f = frame_of(d);
    if let Some(f) = &f {
        if f.version == 21 {
            return read_stair_21(guid, d, by).map(Some);
        }
    }
    let Some(f) = f else { return Ok(None) };
    let Some((header, _)) = element_start(d, &f, false) else { return Ok(None) };
    let Some(h) = header_at(d, header, f.end, f.version, 1) else { return Ok(None) };
    let links = links_of(d);
    let parts = parts_of(&links, by, &STAIR_PARTS);
    let scheme = linked_first(&links, &LINK_STAIR_SCHEME, false);
    let scheme_obj: Option<&[u8]> = scheme.and_then(|s| by.get(&s).copied());
    let steps = align_steps(&step_lines(scheme_obj));
    let flight = if steps.is_empty() { flight_of(d) } else { None };
    let walk = if !steps.is_empty() || flight.is_some() { None } else { walk_of(d) };
    let outline: Vec<P2> = if steps.len() > 1 { steps.iter().map(|l| l.a).chain(steps.iter().rev().map(|l| l.b)).collect() } else { Vec::new() };
    let walking: Vec<P2> = steps.iter().map(|l| P2 { x: (l.a.x + l.b.x) / 2.0, y: (l.a.y + l.b.y) / 2.0 }).collect();
    let (treads, risers) = (of_class(&parts, &CLASS_TREAD), of_class(&parts, &CLASS_RISER));
    let placement = placement_after(d, h.end, f.end, true)?;
    let symbols = [linked(&links, &LINK_STAIR_SYMBOL, false), linked(&links, &LINK_STAIR_SYMBOL2, false)].concat();
    let structures = [owned_of_class(&links, by, &CLASS_STAIR_STRUCTURE), owned_of_class(&links, by, &CLASS_STAIR_BEAM)].concat();
    let unused = unused_stair_parts(&links, &[treads.clone(), risers.clone(), structures.clone()].concat(), by);
    let stringers = flight_stringers(&links, &unused, by);
    let mut o = Obj::new()
        .set("guid", guid_text(&guid))
        .set("story", h.story as f64)
        .set("layer", h.layer as f64)
        .set("id", text_value(&h.id))
        .set("floor", text_or_null(floor_of(&links)))
        .set("topFloor", text_or_null(indirect_floor(&links, &LINK_STAIR_TOP, by)))
        .set("treads", strs_value(&treads))
        .set("risers", strs_value(&risers))
        .set("stepLines", Value::Arr(steps.iter().map(seg_value).collect()))
        .set("outline", points_value(&outline))
        .set("walkingLine", points_value(&walking));
    if let Some(tr) = tread_outlines(scheme_obj, &steps) {
        let tv: Vec<Value> = tr.into_iter().map(|t| t.map_or(Value::Null, |p| points_value(&p))).collect();
        o.put("treadOutlines", Value::Arr(tv));
    }
    if let Some((a, b)) = flight {
        o.put("flight", Obj::new().set("a", points_value(&a)).set("b", points_value(&b)));
    }
    if let Some((wo, wl, wb)) = walk {
        let bv: Vec<Value> = wb.into_iter().map(|(p, q)| Value::Arr(vec![p2_value(p), p2_value(q)])).collect();
        o.put("walk", Obj::new().set("outline", points_value(&wo)).set("line", points_value(&wl)).set("bounds", Value::Arr(bv)));
    }
    let mut o = o
        .set("placement", placement.unwrap_or(Value::Null))
        .set("symbols", strs_value(&symbols))
        .set("treadThickness", part_numbers(&treads, by, 13, 1.0))
        .set("structures", strs_value(&structures));
    if !unused.is_empty() {
        o.put("unusedParts", strs_value(&unused));
    }
    if !stringers.0.is_empty() {
        o.put("stringers", stringers);
    }
    let o = o.set("riserThickness", part_numbers(&risers, by, 17, 0.2)).set("riserSlant", part_numbers(&risers, by, 33, std::f64::consts::FRAC_PI_2));
    Ok(Some(o.into()))
}
