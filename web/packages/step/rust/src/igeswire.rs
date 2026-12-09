//! ../src/igesWire.ts: the wireframe of an IGES file (the curves, points and notes it draws as lines, read by iges.rs),
//! placed by each entity's directory transformation (124) and by subfigure instances (408), in millimetres. Step for
//! step. Where the TypeScript spread a long list into a call's arguments (which throws past about a hundred thousand
//! items) the list is pushed one item at a time here; where a count runs past the data it stops there (see iges.rs).

use crate::iges::{
    arc_samples, conic_samples, curve_samples, edge_list, level_names_of, notes_of_entity, num_at, point_at, read_iges_text, unit_millimetres_of,
    Entity, IgesFile, IgesNote, Param, P3,
};
use rodeo_format::js;
use std::borrow::Cow;
use std::collections::{HashMap, HashSet};

/// Counts by key, in the order the keys were first counted (a JavaScript object's keys, which put integer-like keys
/// first when they are read back).
pub type Counts = Vec<(String, f64)>;

/// `into[key] = (into[key] ?? 0) + 1`.
fn count(into: &mut Counts, key: &str) {
    match into.iter_mut().find(|(k, _)| k == key) {
        Some((_, n)) => *n += 1.0,
        None => into.push((key.to_string(), 1.0)),
    }
}

/// An entity's type as an integer, or i64::MIN for one that is not (NaN or a fraction), so a match on it is exact.
pub fn type_code(t: f64) -> i64 {
    if t.is_finite() && t.trunc() == t && t.abs() < 1e15 {
        t as i64
    } else {
        i64::MIN
    }
}

const CURVES: [i64; 7] = [100, 102, 104, 106, 110, 112, 126];
const DRAWN: [i64; 10] = [100, 102, 104, 106, 110, 112, 116, 126, 212, 408];
/// Recursion limit for subfigures placed in subfigures, and composites in composites.
const MAX_DEPTH: usize = 8;

/// A drawn polyline in the file's own units, with the level it is on (0 for none).
#[derive(Clone, Debug, Default)]
pub struct Piece {
    pub points: Vec<P3>,
    pub closed: bool,
    pub level: f64,
}

/// What one entity draws, in the frame it is in: lines, points (with their levels) and notes (with theirs).
#[derive(Clone, Debug, Default)]
pub struct Geometry {
    pub lines: Vec<Piece>,
    pub points: Vec<(P3, f64)>,
    pub notes: Vec<(IgesNote, f64)>,
}

/// A line in millimetres (a flat list of x, y, z triples), its closed flag and its class's name.
#[derive(Clone, Debug)]
pub struct WireLine {
    pub points: Vec<f64>,
    pub closed: bool,
    pub tag: Option<String>,
}

/// A point in millimetres and its class's name.
#[derive(Clone, Debug)]
pub struct WirePoint {
    pub at: P3,
    pub tag: Option<String>,
}

/// A note as text: its origin, height and width in millimetres, its rotation in degrees and its class's name.
#[derive(Clone, Debug)]
pub struct WireText {
    pub at: P3,
    pub text: String,
    pub height: f64,
    pub width: f64,
    pub rotation: f64,
    pub tag: Option<String>,
}

/// The wireframe of a file (IgesWire): its lines, points and texts in millimetres, the unit's millimetres, and the
/// counts of what was drawn and what was left out.
#[derive(Clone, Debug)]
pub struct Wire {
    pub lines: Vec<WireLine>,
    pub points: Vec<WirePoint>,
    pub texts: Vec<WireText>,
    pub unit_mm: f64,
    pub drawn: Counts,
    pub skipped: Counts,
}

/// A 124 transformation matrix: a row-major 3 by 3 rotation and a translation, in the file's units.
#[derive(Clone, Copy, Debug)]
struct Placement {
    rotation: [f64; 9],
    translation: P3,
}

/// placementOf: the placement a 124 entity gives (None when the entity is not a 124, or is missing).
fn placement_of(e: Option<&Entity>) -> Option<Placement> {
    let e = e?;
    if e.typ != 124.0 {
        return None;
    }
    let p = |i: usize, d: f64| if i < e.params.len() { num_at(&e.params, i as f64) } else { d };
    Some(Placement {
        rotation: [p(0, 1.0), p(1, 0.0), p(2, 0.0), p(4, 0.0), p(5, 1.0), p(6, 0.0), p(8, 0.0), p(9, 0.0), p(10, 1.0)],
        translation: [p(3, 0.0), p(7, 0.0), p(11, 0.0)],
    })
}

/// A point put through a placement: its rotation, then its translation.
fn place(pl: &Placement, p: P3) -> P3 {
    let r = pl.rotation;
    let [x, y, z] = p;
    [
        r[0] * x + r[1] * y + r[2] * z + pl.translation[0],
        r[3] * x + r[4] * y + r[5] * z + pl.translation[1],
        r[6] * x + r[7] * y + r[8] * z + pl.translation[2],
    ]
}

/// Every point of a geometry put through a function.
fn map_geometry(g: Geometry, fn_: impl Fn(P3) -> P3) -> Geometry {
    Geometry {
        lines: g.lines.into_iter().map(|l| Piece { points: l.points.into_iter().map(&fn_).collect(), closed: l.closed, level: l.level }).collect(),
        points: g.points.into_iter().map(|(p, lv)| (fn_(p), lv)).collect(),
        notes: g
            .notes
            .into_iter()
            .map(|(mut n, lv)| {
                n.at = fn_(n.at);
                (n, lv)
            })
            .collect(),
    }
}

/// Whether a conic (104) is an ellipse or a circle (a parabola or hyperbola is left out).
fn is_ellipse(e: &Entity) -> bool {
    let (a, b, c) = (num_at(&e.params, 0.0), num_at(&e.params, 1.0), num_at(&e.params, 2.0));
    4.0 * a * c - b * b > 0.0
}

/// cubicSplineSamples: a cubic parametric spline (112, CTYPE 3) sampled per segment. N segments, N + 1 breakpoints,
/// then the coefficients a, b, c, d of each coordinate for each segment, and one more group for the end point. A planar
/// spline gives two coordinates per group, a space one three. None where the TypeScript gives null: and where its
/// segments' data is past the end (it found no coefficients there, so no layout fits).
pub fn cubic_spline_samples(e: &Entity, steps: usize) -> Option<Vec<P3>> {
    if num_at(&e.params, 0.0) != 3.0 {
        return None;
    }
    let n = num_at(&e.params, 3.0);
    if !(n.trunc() == n && n >= 1.0) {
        return None;
    }
    // the rest of the parameters begin at 5 + n: with none there, no layout fits
    if 5.0 + n >= e.params.len() as f64 {
        return None;
    }
    let n = n as usize;
    let knots: Vec<f64> = (0..=n).map(|i| num_at(&e.params, 4.0 + i as f64)).collect();
    let rest: Vec<f64> = e.params[5 + n..].iter().map(|p| if let Param::Num(x) = p { *x } else { 0.0 }).collect();
    let rl = rest.len();
    let dims = if rl == 12 * (n + 1) || rl == 12 * n {
        3
    } else if rl == 8 * (n + 1) || rl == 8 * n {
        2
    } else {
        0
    };
    if dims == 0 {
        return None;
    }
    let mut out = Vec::new();
    for i in 0..n {
        let t0 = knots[i];
        let span = knots[i + 1] - t0;
        let base = i * 4 * dims;
        for s in 0..=steps {
            if i > 0 && s == 0 {
                continue; // the joint is the previous segment's last point
            }
            let u = (span * s as f64) / steps as f64;
            let mut c = [0.0f64; 3];
            for (k, ck) in c.iter_mut().enumerate() {
                if k >= dims {
                    continue;
                }
                let a = rest[base + 4 * k];
                let b = rest[base + 4 * k + 1];
                let cc = rest[base + 4 * k + 2];
                let d = rest[base + 4 * k + 3];
                *ck = a + b * u + cc * u * u + d * u * u * u;
            }
            out.push(c);
        }
    }
    Some(out)
}

/// The entities a subfigure instance or composite lists: the positive integers among the `n` pointers at `at + 1`
/// (the TypeScript's subfigureOrCompositeChildren). The pointers past the data are zero, so the list stops there.
fn children_at(e: &Entity, at: f64) -> Vec<f64> {
    let n = num_at(&e.params, at);
    let mut out = Vec::new();
    let mut i = 1.0;
    while i <= n {
        let idx = at + i;
        if js::index_of(idx, e.params.len()).is_none() {
            break;
        }
        out.push(num_at(&e.params, idx));
        i += 1.0;
    }
    out.retain(|&v| v.trunc() == v && v > 0.0);
    out
}

/// The entities a subfigure definition (308) places: its N pointers, from the third parameter's count (definitionChildren).
fn definition_children(e: &Entity) -> Vec<f64> {
    let n = num_at(&e.params, 2.0);
    let mut out = Vec::new();
    let mut i = 0.0;
    while i < n {
        let idx = 3.0 + i;
        if js::index_of(idx, e.params.len()).is_none() {
            break;
        }
        out.push(num_at(&e.params, idx));
        i += 1.0;
    }
    out.retain(|&v| v.trunc() == v && v > 0.0);
    out
}

/// The pointers a surface boundary refers to (boundaryRefs): its curves, and a composite's parts.
fn boundary_refs(f: &IgesFile, e: &Entity) -> Vec<f64> {
    let p = &e.params;
    // the pointers at these parameter indices that name a curve or a 141 or 142
    let pick = |at: &[f64]| -> Vec<f64> {
        at.iter()
            .map(|&i| num_at(p, i))
            .filter(|v| v.trunc() == *v && *v > 0.0 && f.get(*v).is_some_and(|t| CURVES.contains(&type_code(t.typ)) || t.typ == 141.0 || t.typ == 142.0))
            .collect()
    };
    let t = type_code(e.typ);
    if t == 102 {
        return children_at(e, 0.0);
    }
    if t == 142 {
        return pick(&[2.0, 3.0]); // BPTR (parameter-space curve) and CPTR (model-space curve)
    }
    if t == 141 || t == 143 {
        let idx: Vec<f64> = (2..p.len()).map(|i| i as f64).collect();
        return pick(&idx);
    }
    if t == 144 {
        // the inner boundaries: as many pointers as the count says, and no more than the parameters hold
        let inner = num_at(p, 2.0);
        let cnt = if inner.is_nan() { 0 } else { (js::max(0.0, inner).floor() as usize).min(p.len()) };
        let mut idx = vec![3.0];
        idx.extend((0..cnt).map(|i| (4 + i) as f64));
        return pick(&idx);
    }
    Vec::new()
}

/// What one entity draws in its own frame, before its directory transformation. `fallback` is the level of the entity
/// placing it, for a part with none of its own.
fn own_geometry(f: &IgesFile, e: &Entity, depth: usize, fallback: f64, drawn: &mut Counts, skipped: &mut Counts) -> Geometry {
    let mut g = Geometry::default();
    if depth > MAX_DEPTH {
        count(skipped, &format!("nested too deep ({})", js::num_to_string(e.typ)));
        return g;
    }
    let level = if e.level == 0.0 { fallback } else { e.level };
    let t = type_code(e.typ);
    match t {
        100 => g.lines.push(Piece { points: arc_samples(e, 64), closed: false, level }),
        104 => {
            if !is_ellipse(e) {
                count(skipped, "conic not an ellipse (104)");
                return g;
            }
            g.lines.push(Piece { points: conic_samples(e, 64), closed: false, level });
        }
        110 => {
            if e.form != 0.0 {
                count(skipped, &format!("line form {} (110)", js::num_to_string(e.form)));
                return g;
            }
            g.lines.push(Piece { points: vec![point_at(&e.params, 0.0), point_at(&e.params, 3.0)], closed: false, level });
        }
        102 => {
            // a composite's parts chain into one line; each part is drawn only through this composite
            let mut chained: Vec<P3> = Vec::new();
            for child in definition_of(f, e) {
                let cg = geometry_of(f, child, depth + 1, level, &mut Counts::new(), skipped);
                for l in cg.lines {
                    chained.extend_from_slice(&l.points);
                }
            }
            if chained.len() < 2 {
                count(skipped, "composite with no curve (102)");
                return g;
            }
            g.lines.push(Piece { points: chained, closed: false, level });
        }
        106 => {
            if e.form == 1.0 || e.form == 2.0 || e.form == 11.0 {
                // 2D points: the interpretation flag, N, the Z displacement, then N pairs; past the data, the list stops
                let n = num_at(&e.params, 1.0);
                let zt = num_at(&e.params, 2.0);
                let mut pts: Vec<P3> = Vec::new();
                let mut i = 0.0;
                while i < n {
                    let at = 3.0 + 2.0 * i;
                    if js::index_of(at, e.params.len()).is_none() {
                        break;
                    }
                    pts.push([num_at(&e.params, at), num_at(&e.params, at + 1.0), zt]);
                    i += 1.0;
                }
                if pts.len() < 2 {
                    return g;
                }
                g.lines.push(Piece { points: pts, closed: false, level });
            } else if e.form == 12.0 {
                let n = num_at(&e.params, 1.0);
                let mut pts: Vec<P3> = Vec::new();
                let mut i = 0.0;
                while i < n {
                    let at = 2.0 + 3.0 * i;
                    if js::index_of(at, e.params.len()).is_none() {
                        break;
                    }
                    pts.push(point_at(&e.params, at));
                    i += 1.0;
                }
                if pts.len() < 2 {
                    return g;
                }
                g.lines.push(Piece { points: pts, closed: false, level });
            } else {
                count(skipped, &format!("copious data form {} (106) not read", js::num_to_string(e.form)));
                return g;
            }
        }
        112 => match cubic_spline_samples(e, 8) {
            None => {
                count(skipped, &format!("spline type {} (112) not read", js::num_to_string(num_at(&e.params, 0.0))));
                return g;
            }
            Some(pts) => g.lines.push(Piece { points: pts, closed: false, level }),
        },
        116 => g.points.push((point_at(&e.params, 0.0), level)),
        126 => match curve_samples(e, 64) {
            None => {
                count(skipped, "rational B-spline not readable (126)");
                return g;
            }
            Some(pts) => g.lines.push(Piece { points: pts, closed: num_at(&e.params, 3.0) == 1.0, level }),
        },
        212 => {
            for note in notes_of_entity(e) {
                g.notes.push((note, level));
            }
        }
        408 => {
            // a subfigure instance: the definition's entities, each scaled, then moved to the instance's origin
            let def = f.get(num_at(&e.params, 0.0));
            let Some(def) = def.filter(|d| d.typ == 308.0) else {
                count(skipped, "instance of no subfigure (408)");
                return g;
            };
            let s = match num_at(&e.params, 4.0) {
                v if v == 0.0 || v.is_nan() => 1.0,
                v => v,
            };
            let origin: P3 = [num_at(&e.params, 1.0), num_at(&e.params, 2.0), num_at(&e.params, 3.0)];
            let place2 = |p: P3| -> P3 { [s * p[0] + origin[0], s * p[1] + origin[1], s * p[2] + origin[2]] };
            for child in definition_children_of(f, def) {
                let cg = map_geometry(geometry_of(f, child, depth + 1, level, drawn, skipped), place2);
                g.lines.extend(cg.lines);
                g.points.extend(cg.points);
                g.notes.extend(cg.notes);
            }
        }
        _ => return g,
    }
    count(drawn, drawn_key(e, t).as_ref());
    g
}

/// The key an entity is counted under in `drawn`: its type, or its type and form for a 106 (`106/11`).
fn drawn_key(e: &Entity, t: i64) -> Cow<'static, str> {
    match t {
        100 => Cow::Borrowed("100"),
        102 => Cow::Borrowed("102"),
        104 => Cow::Borrowed("104"),
        110 => Cow::Borrowed("110"),
        112 => Cow::Borrowed("112"),
        116 => Cow::Borrowed("116"),
        126 => Cow::Borrowed("126"),
        212 => Cow::Borrowed("212"),
        408 => Cow::Borrowed("408"),
        106 => match type_code(e.form) {
            1 => Cow::Borrowed("106/1"),
            2 => Cow::Borrowed("106/2"),
            11 => Cow::Borrowed("106/11"),
            12 => Cow::Borrowed("106/12"),
            _ => Cow::Owned(format!("106/{}", js::num_to_string(e.form))),
        },
        _ => Cow::Owned(js::num_to_string(e.typ)),
    }
}

/// The entities a composite (102) is made of, in order (the ones the file has).
fn definition_of<'a>(f: &'a IgesFile, e: &Entity) -> Vec<&'a Entity> {
    children_at(e, 0.0).into_iter().filter_map(|p| f.get(p)).collect()
}

/// The entities a subfigure definition places, in order.
fn definition_children_of<'a>(f: &'a IgesFile, def: &Entity) -> Vec<&'a Entity> {
    definition_children(def).into_iter().filter_map(|p| f.get(p)).collect()
}

/// What one entity draws in the root frame: its own geometry put through its directory transformation (124).
fn geometry_of(f: &IgesFile, e: &Entity, depth: usize, fallback: f64, drawn: &mut Counts, skipped: &mut Counts) -> Geometry {
    let g = own_geometry(f, e, depth, fallback, drawn, skipped);
    match placement_of(f.get(e.transform)) {
        Some(pl) => map_geometry(g, |p| place(&pl, p)),
        None => g,
    }
}

/// wireOf: the wireframe of a file (the top of igesWire.ts says what is drawn and what is left out). `names` gives
/// each level's name (levelNamesOf's entries); a level without one is called `Level n`, and level 0 is no class.
pub fn wire_of(f: &IgesFile, names: &[(f64, String)]) -> Wire {
    let unit_mm = unit_millimetres_of(&f.global);
    let mut drawn: Counts = Vec::new();
    let mut skipped: Counts = Vec::new();
    let name_at: HashMap<u64, &str> = names.iter().map(|(n, s)| (js::map_key(*n), s.as_str())).collect();
    let tag_of = |level: f64| -> Option<String> {
        if level == 0.0 {
            None
        } else {
            Some(match name_at.get(&js::map_key(level)) {
                Some(s) => s.to_string(),
                None => format!("Level {}", js::num_to_string(level)),
            })
        }
    };

    // the curves a surface's boundary uses (and a composite's parts of them), the definitions' entities and the
    // composites' parts: each is drawn only through its use
    let mut bounding: HashSet<u64> = HashSet::new();
    let mut queue: Vec<f64> = Vec::new();
    for e in &f.entities {
        if matches!(type_code(e.typ), 141..=144) {
            queue.extend(boundary_refs(f, e));
        }
    }
    // a solid's edge list (504) names the curves of its edges: those are the solid's outline, which occt draws with it
    for e in &f.entities {
        if type_code(e.typ) == 504 {
            for ed in edge_list(e) {
                queue.push(ed.curve);
            }
        }
    }
    while let Some(p) = queue.pop() {
        if bounding.contains(&js::map_key(p)) {
            continue;
        }
        let Some(t) = f.get(p) else {
            continue;
        };
        bounding.insert(js::map_key(p));
        queue.extend(boundary_refs(f, t));
    }
    let mut definitions: HashSet<u64> = HashSet::new();
    let mut consumed: HashSet<u64> = HashSet::new();
    for e in &f.entities {
        let t = type_code(e.typ);
        if t == 308 {
            for c in definition_children(e) {
                definitions.insert(js::map_key(c));
            }
        }
        if t == 102 {
            for c in children_at(e, 0.0) {
                consumed.insert(js::map_key(c));
            }
        }
    }

    let mut lines: Vec<WireLine> = Vec::new();
    let mut points: Vec<WirePoint> = Vec::new();
    let mut texts: Vec<WireText> = Vec::new();
    let to_mm = |p: P3| -> P3 { [p[0] * unit_mm, p[1] * unit_mm, p[2] * unit_mm] };
    for e in &f.entities {
        let t = type_code(e.typ);
        if t == 124 || t == 308 {
            continue; // placements and definitions: drawn through their uses
        }
        let key = js::map_key(e.pointer);
        if definitions.contains(&key) || consumed.contains(&key) {
            continue;
        }
        if !DRAWN.contains(&t) {
            continue;
        }
        if bounding.contains(&key) {
            count(&mut skipped, &format!("surface boundary ({})", js::num_to_string(e.typ)));
            continue;
        }
        if e.status[2] == b'0' && e.status[3] == b'1' {
            count(&mut skipped, &format!("physically dependent ({})", js::num_to_string(e.typ)));
            continue;
        }
        let g = geometry_of(f, e, 0, 0.0, &mut drawn, &mut skipped);
        for l in &g.lines {
            if l.points.len() < 2 {
                continue;
            }
            let mut flat = Vec::with_capacity(l.points.len() * 3);
            for p in &l.points {
                let m = to_mm(*p);
                flat.extend_from_slice(&m);
            }
            lines.push(WireLine { points: flat, closed: l.closed, tag: tag_of(l.level) });
        }
        for (q, lv) in &g.points {
            points.push(WirePoint { at: to_mm(*q), tag: tag_of(*lv) });
        }
        for (note, lv) in &g.notes {
            texts.push(WireText {
                at: to_mm(note.at),
                text: note.text.clone(),
                height: note.height * unit_mm,
                width: note.width * unit_mm,
                rotation: (note.rotation * 180.0) / std::f64::consts::PI,
                tag: tag_of(*lv),
            });
        }
    }
    Wire { lines, points, texts, unit_mm, drawn, skipped }
}

/// A text shape for MeshFile.shapes: flat in plan (a note's z is left out), its class's name.
#[derive(Clone, Debug)]
pub struct TextShape {
    pub at: [f64; 2],
    pub text: String,
    pub height: f64,
    pub angle: f64,
    pub tag: Option<String>,
}

/// textShapesOf: the wireframe's texts as MeshFile.shapes take them.
pub fn text_shapes_of(w: &Wire) -> Vec<TextShape> {
    w.texts.iter().map(|t| TextShape { at: [t.at[0], t.at[1]], text: t.text.clone(), height: t.height, angle: t.rotation, tag: t.tag.clone() }).collect()
}

/// wireOfBytes: the wireframe of an IGES file's bytes, read by Rodeo's own reader (the level names from its LEVELDEF
/// entities). None where the bytes are not an IGES file the reader can read.
pub fn wire_of_bytes(bytes: &[u8]) -> Option<Wire> {
    let f = read_iges_text(bytes).ok()?;
    Some(wire_of(&f, &level_names_of(&f)))
}
