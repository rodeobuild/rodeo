//! gdlParts.ts in Rust (slice G4 of the archicad port): what a library part's scripts drew, made into the building model's
//! terms. partBodies gives the part's 3D bodies as faces in millimetres where the part stands, one body per material (so
//! each keeps its surface's colour); partPlan gives its plan symbol as shapes with their attributes; partKey names parts that
//! come out alike. The looks (SurfaceLook, PlanLook) are closures the caller gives, as the TypeScript's are; the operation
//! (gdl_host.rs, 482) gives them as tables. Each function gives the TypeScript's values to the bit.

use crate::bodies::{keyhole, P};
use crate::gdl::runtime::{Body, DefinedMaterial, PartMaterials, PlanItem, Wire};
use crate::gdl::runtime::Units;
use crate::jsx;
use rodeo_format::{js, Obj, Value as Tree};
use std::collections::HashMap;

/// Millimetres per metre.
const M: f64 = 1000.0;

/// Square millimetres under which a face has no area to draw.
const MIN_AREA: f64 = 1e-6;

/// Where a part stands: its origin in mm (z absolute) and its x and y axes in plan, each of length 1 (gdlParts.ts's PartFrame).
pub struct Frame {
    pub o: [f64; 3],
    pub x: [f64; 2],
    pub y: [f64; 2],
}

/// Whether a frame mirrors: its x and y axes turn clockwise.
fn mirrors(f: &Frame) -> bool {
    f.x[0] * f.y[1] - f.x[1] * f.y[0] < 0.0
}

/// A point of the part's frame (metres) in the project (mm).
fn at3(f: &Frame, x: f64, y: f64, z: f64) -> [f64; 3] {
    [f.o[0] + (x * f.x[0] + y * f.y[0]) * M, f.o[1] + (x * f.x[1] + y * f.y[1]) * M, f.o[2] + z * M]
}

fn at2(f: &Frame, x: f64, y: f64) -> P {
    P { x: f.o[0] + (x * f.x[0] + y * f.y[0]) * M, y: f.o[1] + (x * f.x[1] + y * f.y[1]) * M }
}

/// The part's own look for a material its scripts defined (gdlParts.ts's ownLook): its colour, its opacity where it is not
/// whole, and a textured dark one is grey.
fn own_look(m: &DefinedMaterial) -> (Tree, Option<f64>) {
    let dark = m.rgb.iter().all(|&c| c < 0.02);
    let rgb = if m.textured && dark { [0.6, 0.6, 0.6] } else { m.rgb };
    let (r, g, b) = (js::round(rgb[0] * 255.0), js::round(rgb[1] * 255.0), js::round(rgb[2] * 255.0));
    let color: Tree = Obj::new().set("r", r).set("g", g).set("b", b).into();
    let mut opacity = js::round(100.0 * (1.0 - m.transparency));
    if m.cut_out {
        opacity = js::min(opacity, 35.0);
    }
    if opacity < 100.0 {
        (color, Some(opacity))
    } else {
        (color, None)
    }
}

/// A face's area, its corners as a flat x y z list: the fan of triangles from its first corner (gdlParts.ts's faceArea).
fn face_area(flat: &[f64]) -> f64 {
    let (mut nx, mut ny, mut nz) = (0.0, 0.0, 0.0);
    let mut i = 3;
    while i + 5 < flat.len() {
        let ax = flat[i] - flat[0];
        let ay = flat[i + 1] - flat[1];
        let az = flat[i + 2] - flat[2];
        let bx = flat[i + 3] - flat[0];
        let by = flat[i + 4] - flat[1];
        let bz = flat[i + 5] - flat[2];
        nx += ay * bz - az * by;
        ny += az * bx - ax * bz;
        nz += ax * by - ay * bx;
        i += 3;
    }
    js::hypot3(nx, ny, nz) / 2.0
}

/// The look of one material: a colour and opacity, a model material, each optional, as the TypeScript's SurfaceLook gives it.
struct Look {
    color: Option<Tree>,
    opacity: Option<f64>,
    material: Option<f64>,
}

/// A look from its object: { color?, opacity?, material? }; an undefined look is {}.
fn look_of(t: &Tree) -> Look {
    let present = |k: &str| match t.get(k) {
        Tree::Undefined => None,
        v => Some(v.clone()),
    };
    Look { color: present("color"), opacity: t.get("opacity").as_f64(), material: t.get("material").as_f64() }
}

/// partBodies: the part's bodies in the project, one per material it uses, faces as flat x y z lists (Nums); faces of no area
/// are left out. `look` gives a material's look as an object (the surface's colour, opacity and model material).
pub fn part_bodies(bodies: &[Body], materials: Option<&PartMaterials>, f: &Frame, look: &dyn Fn(f64) -> Tree) -> Vec<Tree> {
    let flip = mirrors(f);
    let mut order: Vec<f64> = Vec::new();
    let mut groups: Vec<Vec<Vec<f64>>> = Vec::new();
    let mut at_key: HashMap<u64, usize> = HashMap::new();
    for b in bodies {
        for face in &b.faces {
            if face.pts.len() < 3 {
                continue;
            }
            let pts: Vec<[f64; 3]> = if flip { face.pts.iter().rev().copied().collect() } else { face.pts.clone() };
            let mut flat: Vec<f64> = Vec::with_capacity(pts.len() * 3);
            let mut ok = true;
            for p in &pts {
                let q = at3(f, p[0], p[1], p[2]);
                if !q[0].is_finite() || !q[1].is_finite() || !q[2].is_finite() {
                    ok = false;
                }
                flat.extend_from_slice(&q);
            }
            // a face of no area (a script that drew its body at one point, for want of a size) isn't drawn
            if !ok || !(face_area(&flat) > MIN_AREA) {
                continue;
            }
            let key = js::map_key(face.material);
            let i = match at_key.get(&key) {
                Some(&i) => i,
                None => {
                    order.push(face.material);
                    groups.push(Vec::new());
                    at_key.insert(key, groups.len() - 1);
                    groups.len() - 1
                }
            };
            groups[i].push(flat);
        }
    }
    let mut out = Vec::with_capacity(order.len());
    for (material, faces) in order.into_iter().zip(groups) {
        let own = materials.and_then(|m| m.get(material));
        let (color, opacity, m) = match own {
            Some(d) => {
                let (c, o) = own_look(d);
                (Some(c), o, None)
            }
            None => {
                let l = look_of(&look(material));
                (l.color, l.opacity, l.material)
            }
        };
        let mut o = Obj::new().set("faces", Tree::Arr(faces.into_iter().map(Tree::Nums).collect()));
        if let Some(c) = color {
            o = o.set("color", c);
        }
        if let Some(op) = opacity.filter(|&x| x < 100.0) {
            o = o.set("opacity", op);
        }
        if let Some(mat) = m {
            o = o.set("material", mat);
        }
        if let Some(p) = own.and_then(|d| d.picture.as_ref().map(|p| (p, d.cut_out))) {
            let (p, cut_out) = p;
            o = o.set("picture", Obj::new().set("key", Tree::Str16(p.key.clone())).set("width", p.width * M).set("height", p.height * M).set("cutOut", cut_out));
        }
        out.push(o.into());
    }
    out
}

/// A copy of an attributes object with more keys set (JavaScript's `{ ...a, ...b }` order: a's keys, then b's new ones).
fn spread(a: &Tree, b: &[(&str, Tree)]) -> Obj {
    let mut o = Obj::new();
    if let Tree::Obj(pairs) = a {
        for (k, v) in pairs {
            o = o.set(k.as_str().to_string(), v.clone());
        }
    }
    for (k, v) in b {
        o = o.set(k.to_string(), v.clone());
    }
    o
}

fn pt_tree(p: P) -> Tree {
    Obj::new().set("x", p.x).set("y", p.y).into()
}

fn pts_tree(v: &[P]) -> Tree {
    Tree::Arr(v.iter().map(|&p| pt_tree(p)).collect())
}

/// The plan's look: a pen's attributes (PlanLook.pen), a fill's (PlanLook.fill: null where it has none), the text height.
pub struct PlanLook<'l> {
    pub pen: &'l dyn Fn(f64) -> Tree,
    pub fill: &'l dyn Fn(f64, f64, f64) -> Option<Tree>,
    pub text_height: f64,
}

/// partLines: the lines the part drew in 3D (LIN_, ARC, CIRCLE), in the project: each open, in its pen, with no fill. One with a
/// point that is no number, or reaching over a kilometre from the part, is left out (gdlParts.ts's partLines).
pub fn part_lines(wires: &[Wire], f: &Frame, pen: &dyn Fn(f64) -> Tree) -> Vec<Tree> {
    let mut out = Vec::new();
    for w in wires {
        let mut points: Vec<f64> = Vec::with_capacity(w.pts.len() * 3);
        for p in &w.pts {
            points.extend_from_slice(&at3(f, p[0], p[1], p[2]));
        }
        if points.iter().enumerate().all(|(k, v)| (v - f.o[k % 3]).abs() < crate::run_of::SANE_MM) {
            let attrs: Tree = spread(&pen(w.pen), &[("fillPattern", Tree::Num(0.0))]).into();
            out.push(Obj::new().set("points", Tree::Nums(points)).set("closed", false).set("attrs", attrs).into());
        }
    }
    out
}

/// partPlan: the part's plan symbol in the project, as { shape, attrs } objects (gdlParts.ts's partPlan).
pub fn part_plan(items: &[PlanItem], f: &Frame, look: &PlanLook) -> Vec<Tree> {
    let mut out: Vec<Tree> = Vec::new();
    let flip = mirrors(f);
    let turn = (js::atan2(f.x[1], f.x[0]) * 180.0) / std::f64::consts::PI;
    let line_attrs = |pen: f64| -> Tree { spread(&(look.pen)(pen), &[("fillPattern", Tree::Num(0.0))]).into() };
    let entry = |shape: Obj, attrs: Tree| -> Tree { Obj::new().set("shape", shape).set("attrs", attrs).into() };
    for item in items {
        match item {
            PlanItem::Line { a, b, pen, .. } => {
                let pa = at2(f, a[0], a[1]);
                let pb = at2(f, b[0], b[1]);
                if [pa.x, pa.y, pb.x, pb.y].iter().all(|v| v.is_finite()) && (pa.x != pb.x || pa.y != pb.y) {
                    out.push(entry(Obj::new().set("kind", "line").set("a", pt_tree(pa)).set("b", pt_tree(pb)), line_attrs(*pen)));
                }
            }
            PlanItem::Arc { c, r, from, to, pen, .. } => {
                let center = at2(f, c[0], c[1]);
                let sweep = to - from;
                if !(*r > 0.0) || !center.x.is_finite() || !center.y.is_finite() || !sweep.is_finite() {
                    continue;
                }
                let whole = sweep.abs() >= 360.0 - 1e-9;
                // in a mirrored frame the arc runs clockwise from the mirror image of its start
                let start = if flip { turn - from } else { turn + from };
                let start_angle = if whole { 0.0 } else { js::rem(js::rem(start, 360.0) + 360.0, 360.0) };
                let sweep_angle = if whole {
                    360.0
                } else if flip {
                    -sweep
                } else {
                    sweep
                };
                let shape = Obj::new()
                    .set("kind", "arc")
                    .set("center", pt_tree(center))
                    .set("radius", r * M)
                    .set("startAngle", start_angle)
                    .set("sweepAngle", sweep_angle);
                out.push(entry(shape, line_attrs(*pen)));
            }
            PlanItem::Poly { contours, edges, pen, fill, .. } => {
                let rings: Vec<Vec<P>> = contours
                    .iter()
                    .map(|c| c.iter().map(|p| at2(f, p[0], p[1])).collect::<Vec<P>>())
                    .filter(|r| r.len() >= 2 && r.iter().all(|p| p.x.is_finite() && p.y.is_finite()))
                    .collect();
                if rings.is_empty() {
                    continue;
                }
                let fill_look = match fill {
                    Some(fl) => (look.fill)(fl.pattern, fl.pen, fl.background),
                    None => None,
                };
                let closed_rings: Vec<&Vec<P>> = rings.iter().filter(|r| r.len() >= 3).collect();
                let all_edges = edges.iter().all(|e| e.iter().all(|&b| b));
                if let (Some(fl), false) = (&fill_look, closed_rings.is_empty()) {
                    // the fill with no line of its own; its drawn edges come after it
                    let shape: Vec<P> = if closed_rings.len() > 1 {
                        let holes: Vec<Vec<P>> = closed_rings[1..].iter().map(|r| (*r).clone()).collect();
                        keyhole(closed_rings[0], &holes)
                    } else {
                        closed_rings[0].clone()
                    };
                    let outlined = all_edges && closed_rings.len() == 1;
                    let attrs = if outlined {
                        spread(&(look.pen)(*pen), &[]).into_iter_merge(fl)
                    } else {
                        spread(fl, &[("lineStyle", Tree::Num(0.0))])
                    };
                    out.push(entry(Obj::new().set("kind", "polygon").set("points", pts_tree(&shape)).set("closed", true), attrs.into()));
                    if outlined {
                        continue;
                    }
                }
                for (k, ring) in rings.iter().enumerate() {
                    let shown: &[bool] = edges.get(k).map(|v| v.as_slice()).unwrap_or(&[]);
                    if !shown.is_empty() && shown.iter().all(|&b| b) {
                        out.push(entry(Obj::new().set("kind", "polygon").set("points", pts_tree(ring)).set("closed", ring.len() >= 3), line_attrs(*pen)));
                        continue;
                    }
                    // the drawn edges as open runs
                    let mut run: Vec<P> = Vec::new();
                    for i in 0..ring.len() {
                        if shown.get(i) == Some(&false) {
                            if run.len() >= 2 {
                                out.push(entry(Obj::new().set("kind", "polygon").set("points", pts_tree(&run)).set("closed", false), line_attrs(*pen)));
                            }
                            run = Vec::new();
                            continue;
                        }
                        if run.is_empty() {
                            run.push(ring[i]);
                        }
                        run.push(ring[(i + 1) % ring.len()]);
                    }
                    if run.len() >= 2 {
                        out.push(entry(Obj::new().set("kind", "polygon").set("points", pts_tree(&run)).set("closed", false), line_attrs(*pen)));
                    }
                }
            }
            PlanItem::Text { at, text, angle, pen, anchor, size, .. } => {
                if jsx::trim(text).is_empty() {
                    continue;
                }
                let p = at2(f, at[0], at[1]);
                if !p.x.is_finite() || !p.y.is_finite() {
                    continue;
                }
                // GDL's anchor 1–9 runs top left to bottom right; Rodeo's alignment is 1 left, 2 centre, 3 right and 1 top, 3 centre, 5 bottom.
                let anchor = anchor.unwrap_or(1.0);
                let height = match size {
                    Some(s) if *s > 0.0 && *s <= 100.0 => (look.text_height * s) / 2.0,
                    _ => look.text_height,
                };
                let h_align = js::rem(anchor - 1.0, 3.0) + 1.0;
                let row = ((anchor - 1.0) / 3.0).floor();
                let v_align = match row as i64 {
                    0 if row >= 0.0 => Tree::Num(1.0),
                    1 => Tree::Num(3.0),
                    2 => Tree::Num(5.0),
                    _ => Tree::Undefined,
                };
                let shape = Obj::new()
                    .set("kind", "text")
                    .set("at", pt_tree(p))
                    .set("text", Tree::Str16(text.clone()))
                    .set("height", height)
                    .set("angle", if flip { turn - angle } else { turn + angle })
                    .set("hAlign", h_align)
                    .set("vAlign", v_align);
                out.push(entry(shape, (look.pen)(*pen)));
            }
        }
    }
    out
}

/// Obj helpers for the spread of a fill over a pen's attributes.
trait MergeFill {
    fn into_iter_merge(self, fill: &Tree) -> Obj;
}

impl MergeFill for Obj {
    fn into_iter_merge(self, fill: &Tree) -> Obj {
        let mut o = self;
        if let Tree::Obj(pairs) = fill {
            for (k, v) in pairs {
                o = o.set(k.as_str().to_string(), v.clone());
            }
        }
        o
    }
}

/// partKey: a key for parts that come out alike: the same library part with the same parameters (the JSON of their names and
/// values, hashed as 31 * h + unit, 32-bit, in base 36). Units, as the file's name without .gsm, a space, then the hash.
pub fn part_key(file: &[u16], params: &[(Units, Tree)]) -> Units {
    let list: Vec<rodeo_format::json::J> = params.iter().map(|(name, v)| rodeo_format::json::J::Arr(vec![rodeo_format::json::J::Str(name.clone()), json_of(v)])).collect();
    let mut text: Vec<u16> = Vec::new();
    rodeo_format::json::stringify(&rodeo_format::json::J::Arr(list), &mut text);
    let mut h: i32 = 0;
    for &u in &text {
        h = js::to_int32(h as f64 * 31.0 + u as f64) as i32;
    }
    let mut out = strip_gsm_units(file);
    out.extend(jsx::ascii(" "));
    out.extend(jsx::ascii(&to_base36(js::to_uint32(h as f64) as f64)));
    out
}

/// A parameter value as JSON.stringify writes it: a number (non-finite as null), text, a flag, or a list of those.
fn json_of(v: &Tree) -> rodeo_format::json::J {
    use rodeo_format::json::J;
    match v {
        Tree::Num(x) => {
            if x.is_finite() {
                J::Num(*x)
            } else {
                J::Null
            }
        }
        Tree::Bool(b) => J::Bool(*b),
        Tree::Str(s) => J::Str(s.encode_utf16().collect()),
        Tree::Str16(u) => J::Str(u.clone()),
        Tree::Nums(n) => J::Arr(n.iter().map(|x| if x.is_finite() { J::Num(*x) } else { J::Null }).collect()),
        Tree::Arr(items) => J::Arr(items.iter().map(json_of).collect()),
        _ => J::Null,
    }
}

fn strip_gsm_units(u: &[u16]) -> Units {
    let n = u.len();
    if n >= 4 && u[n - 4] == b'.' as u16 && [b'g', b's', b'm'].iter().zip(&u[n - 3..]).all(|(&c, &x)| x < 128 && (x as u8).to_ascii_lowercase() == c) {
        return u[..n - 4].to_vec();
    }
    u.to_vec()
}

/// (x).toString(36) for a whole number from 0 to 2^32 - 1.
fn to_base36(mut x: f64) -> String {
    if x == 0.0 {
        return "0".to_string();
    }
    let digits = b"0123456789abcdefghijklmnopqrstuvwxyz";
    let mut out = Vec::new();
    while x >= 1.0 {
        let d = (x % 36.0) as usize;
        out.push(digits[d]);
        x = (x / 36.0).floor();
    }
    out.reverse();
    String::from_utf8(out).unwrap_or_default()
}
