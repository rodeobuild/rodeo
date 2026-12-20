//! ../src/brepStep.ts's writeBrepTs in Rust, step for step: the same entities in the same order (each one's number is
//! its place in the file, so the order is the output), the same text for every number (`real` for a STEP real, String(n)
//! for a count or a degree), the same shared vertices and edges, and the same entities left behind where the TypeScript
//! leaves them (a face whose surface is written but whose loops are not keeps its surface, as the TypeScript does).
//!
//! Each entity is written as it is made, straight into the file's text: an entity's parts are its literal text and the
//! numbers and references it holds, so no entity is built as a string of its own.

use crate::model::{handed, model, Curve, Face, Model, Surface, R, V3};
use rodeo_codecs::step21::step_string;
use rodeo_format::js::{self, num_to_string};
use rodeo_format::Value;
use std::collections::HashMap;

/// One piece of an entity's text.
#[derive(Clone, Copy)]
enum P<'a> {
    /// literal text
    L(&'static str),
    /// precomposed text
    S(&'a str),
    /// a reference: `#n`
    Id(usize),
    /// references, comma-separated
    Ids(&'a [usize]),
    /// a number as String(n) gives it: a degree
    N(f64),
    /// a number as a STEP real: real(n)
    R(f64),
    /// reals, comma-separated
    Reals(&'a [f64]),
    /// whole counts (knot multiplicities), comma-separated
    Counts(&'a [usize]),
}

fn push_usize(out: &mut String, mut n: usize) {
    let mut buf = [0u8; 20];
    let mut i = buf.len();
    loop {
        i -= 1;
        buf[i] = b'0' + (n % 10) as u8;
        n /= 10;
        if n == 0 {
            break;
        }
    }
    out.push_str(std::str::from_utf8(&buf[i..]).unwrap_or("0"));
}

/// String(n)
fn push_num(out: &mut String, x: f64) {
    out.push_str(&num_to_string(x));
}

/// A STEP real, written as given: always with a point, and an exponent for the very small or large (real(n)).
fn push_real(out: &mut String, x: f64) {
    let v = if x == 0.0 && x.is_sign_negative() { 0.0 } else { x };
    let s = num_to_string(v);
    match s.find('e') {
        None => {
            out.push_str(&s);
            if !s.contains('.') {
                out.push('.');
            }
        }
        Some(e) => {
            let mantissa = &s[..e];
            out.push_str(mantissa);
            if !mantissa.contains('.') {
                out.push('.');
            }
            out.push('E');
            out.push_str(&s[e + 1..]);
        }
    }
}

fn dot(a: V3, b: V3) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

fn len(a: V3) -> f64 {
    js::hypot3(a[0], a[1], a[2])
}

fn sub(a: V3, b: V3) -> V3 {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

fn scale(a: V3, k: f64) -> V3 {
    [a[0] * k, a[1] * k, a[2] * k]
}

fn unit(a: V3) -> V3 {
    scale(a, 1.0 / len(a))
}

/// The knot vector as STEP has it: ACIS may leave out the first and last knot, count + degree − 1 knots, and they are
/// the ends of the list. None when the length fits neither. A list that would take an undefined end is handed back.
fn full_knots(knots: &[f64], count: f64, degree: f64) -> R<Option<Vec<f64>>> {
    let n = knots.len() as f64;
    if n == count + degree + 1.0 {
        return Ok(Some(knots.to_vec()));
    }
    if n == count + degree - 1.0 {
        let (Some(&first), Some(&last)) = (knots.first(), knots.last()) else {
            return handed();
        };
        let mut out = Vec::with_capacity(knots.len() + 2);
        out.push(first);
        out.extend_from_slice(knots);
        out.push(last);
        return Ok(Some(out));
    }
    Ok(None)
}

/// A knot vector as its distinct knots and their multiplicities, the form a STEP B-spline takes.
fn knot_runs(knots: &[f64]) -> (Vec<f64>, Vec<usize>) {
    let mut values: Vec<f64> = Vec::new();
    let mut mults: Vec<usize> = Vec::new();
    for &k in knots {
        if values.last().is_some_and(|&last| last == k) {
            if let Some(m) = mults.last_mut() {
                *m += 1;
            }
        } else {
            values.push(k);
            mults.push(1);
        }
    }
    (values, mults)
}

/// The key a vertex is shared by: its coordinates as text (`p.join(",")`), so -0 is 0 and every NaN one key.
fn vertex_key(p: V3) -> [u64; 3] {
    p.map(|x| {
        if x == 0.0 {
            0
        } else if x.is_nan() {
            f64::NAN.to_bits()
        } else {
            x.to_bits()
        }
    })
}

/// A grid of references as the B-spline surfaces take it: rows of `cols` points, each row in parentheses.
fn grid_text(ids: &[usize], count_u: f64, count_v: f64) -> String {
    let mut out = String::from("(");
    let mut iu = 0.0;
    let mut first = true;
    while iu < count_u {
        if !first {
            out.push(',');
        }
        first = false;
        out.push('(');
        for (k, id) in js::slice(ids, iu * count_v, (iu + 1.0) * count_v).iter().enumerate() {
            if k > 0 {
                out.push(',');
            }
            out.push('#');
            push_usize(&mut out, *id);
        }
        out.push(')');
        iu += 1.0;
    }
    out.push(')');
    out
}

/// The writer's state: the file's text so far, and what it has written (vertices, edges, the count of entities).
struct W<'a> {
    m: &'a Model,
    out: String,
    count: usize,
    /// (point, vertex) by coordinates
    vertices: HashMap<[u64; 3], (usize, usize)>,
    /// per edge: None until written, then its EDGE_CURVE or null
    edges: Vec<Option<Option<usize>>>,
}

impl<'a> W<'a> {
    /// Writes an entity from its parts; gives its number.
    fn emit(&mut self, parts: &[P]) -> usize {
        self.count += 1;
        let id = self.count;
        self.out.push('#');
        push_usize(&mut self.out, id);
        self.out.push('=');
        for p in parts {
            match *p {
                P::L(s) | P::S(s) => self.out.push_str(s),
                P::Id(i) => {
                    self.out.push('#');
                    push_usize(&mut self.out, i);
                }
                P::Ids(v) => {
                    for (k, &i) in v.iter().enumerate() {
                        if k > 0 {
                            self.out.push(',');
                        }
                        self.out.push('#');
                        push_usize(&mut self.out, i);
                    }
                }
                P::N(x) => push_num(&mut self.out, x),
                P::R(x) => push_real(&mut self.out, x),
                P::Reals(v) => {
                    for (k, &x) in v.iter().enumerate() {
                        if k > 0 {
                            self.out.push(',');
                        }
                        push_real(&mut self.out, x);
                    }
                }
                P::Counts(v) => {
                    for (k, &x) in v.iter().enumerate() {
                        if k > 0 {
                            self.out.push(',');
                        }
                        push_usize(&mut self.out, x);
                    }
                }
            }
        }
        self.out.push_str(";\n");
        id
    }

    fn point(&mut self, p: V3) -> usize {
        self.emit(&[P::L("CARTESIAN_POINT('',("), P::R(p[0]), P::L(","), P::R(p[1]), P::L(","), P::R(p[2]), P::L("))")])
    }

    fn direction(&mut self, d: V3) -> usize {
        let u = unit(d);
        self.emit(&[P::L("DIRECTION('',("), P::R(u[0]), P::L(","), P::R(u[1]), P::L(","), P::R(u[2]), P::L("))")])
    }

    /// An AXIS2_PLACEMENT_3D at `origin` with `z` as its axis and `x` as its reference direction, made to stand square to it.
    fn placement(&mut self, origin: V3, z: V3, x: V3) -> usize {
        let zu = unit(z);
        let xu = unit(sub(x, scale(zu, dot(x, zu))));
        let p = self.point(origin);
        let dz = self.direction(zu);
        let dx = self.direction(xu);
        self.emit(&[P::L("AXIS2_PLACEMENT_3D('',"), P::Id(p), P::L(","), P::Id(dz), P::L(","), P::Id(dx), P::L(")")])
    }

    /// A vertex at `p`, shared by coordinates: (its point, its vertex).
    fn vertex_of(&mut self, p: V3) -> (usize, usize) {
        let key = vertex_key(p);
        if let Some(&v) = self.vertices.get(&key) {
            return v;
        }
        let id = self.point(p);
        let vertex = self.emit(&[P::L("VERTEX_POINT('',"), P::Id(id), P::L(")")]);
        self.vertices.insert(key, (id, vertex));
        (id, vertex)
    }

    /// A curve as the STEP curve it is, and whether the STEP curve runs the other way; None when it has none.
    fn curve_of(&mut self, c: &Curve) -> R<Option<(usize, bool)>> {
        match c {
            Curve::Line { origin, dir } => {
                let p = self.point(*origin);
                let d = self.direction(*dir);
                let v = self.emit(&[P::L("VECTOR('',"), P::Id(d), P::L(",1.)")]);
                Ok(Some((self.emit(&[P::L("LINE('',"), P::Id(p), P::L(","), P::Id(v), P::L(")")]), false)))
            }
            Curve::Ellipse { center, normal, major, ratio } => {
                let a = len(*major);
                let place = self.placement(*center, *normal, *major);
                let flip = *ratio < 0.0;
                let r = if ((ratio.abs() - 1.0).abs()) < 1e-9 {
                    self.emit(&[P::L("CIRCLE('',"), P::Id(place), P::L(","), P::R(a), P::L(")")])
                } else {
                    self.emit(&[P::L("ELLIPSE('',"), P::Id(place), P::L(","), P::R(a), P::L(","), P::R(ratio.abs() * a), P::L(")")])
                };
                Ok(Some((r, flip)))
            }
            Curve::Nurbs { degree, knots, points, weights } => {
                let Some(knots) = full_knots(knots, points.len() as f64, *degree)? else {
                    return Ok(None);
                };
                let ids: Vec<usize> = points.iter().map(|&p| self.point(p)).collect();
                let (values, mults) = knot_runs(&knots);
                match weights {
                    None => {
                        let curve = self.emit(&[
                            P::L("B_SPLINE_CURVE_WITH_KNOTS('',"),
                            P::N(*degree),
                            P::L(",("),
                            P::Ids(&ids),
                            P::L("),.UNSPECIFIED.,.F.,.F.,("),
                            P::Counts(&mults),
                            P::L("),("),
                            P::Reals(&values),
                            P::L("),.UNSPECIFIED.)"),
                        ]);
                        Ok(Some((curve, false)))
                    }
                    Some(w) => {
                        let rational = self.emit(&[
                            P::L("(BOUNDED_CURVE() B_SPLINE_CURVE("),
                            P::N(*degree),
                            P::L(",("),
                            P::Ids(&ids),
                            P::L("),.UNSPECIFIED.,.F.,.F.) B_SPLINE_CURVE_WITH_KNOTS(("),
                            P::Counts(&mults),
                            P::L("),("),
                            P::Reals(&values),
                            P::L("),.UNSPECIFIED.) CURVE() GEOMETRIC_REPRESENTATION_ITEM() RATIONAL_B_SPLINE_CURVE(("),
                            P::Reals(w),
                            P::L(")) REPRESENTATION_ITEM(''))"),
                        ]);
                        Ok(Some((rational, false)))
                    }
                }
            }
            Curve::None | Curve::Unknown | Curve::Other => Ok(None),
        }
    }

    /// The edge's EDGE_CURVE by its index in the model, written once: None for an edge with no STEP curve.
    fn edge_of(&mut self, idx: usize) -> R<Option<usize>> {
        if let Some(known) = self.edges[idx] {
            return Ok(known);
        }
        let m = self.m;
        let e = &m.edges[idx];
        let curve = match &e.curve {
            Curve::None => None,
            Curve::Unknown => {
                // a straight LINE from the start to the end, for an edge on an unknown curve; none when it has no length
                let d = sub(e.end, e.start);
                if len(d) == 0.0 {
                    None
                } else {
                    self.curve_of(&Curve::Line { origin: e.start, dir: d })?
                }
            }
            c => self.curve_of(c)?,
        };
        let id = match curve {
            Some((cref, flip)) => {
                let (_, sv) = self.vertex_of(e.start);
                let (_, ev) = self.vertex_of(e.end);
                let sense = if (!e.reversed) != flip { ".T." } else { ".F." };
                Some(self.emit(&[P::L("EDGE_CURVE('',"), P::Id(sv), P::L(","), P::Id(ev), P::L(","), P::Id(cref), P::L(","), P::L(sense), P::L(")")]))
            }
            None => None,
        };
        self.edges[idx] = Some(id);
        Ok(id)
    }

    /// A surface as its STEP entity and the sign of its normal against the ACIS one; None when it has no STEP form.
    fn surface_of(&mut self, s: &Surface) -> R<Option<(usize, f64)>> {
        match s {
            Surface::Plane { origin, normal, u_dir } => {
                let p = self.placement(*origin, *normal, *u_dir);
                Ok(Some((self.emit(&[P::L("PLANE('',"), P::Id(p), P::L(")")]), 1.0)))
            }
            Surface::Cone { origin, axis, major, ratio, sin_half, cos_half } => {
                let (sin_half, cos_half, ratio) = (*sin_half, *cos_half, *ratio);
                if sin_half == 0.0 && cos_half == 0.0 {
                    return Ok(None);
                }
                let flip = if ratio < 0.0 { -1.0 } else { 1.0 };
                let major_len = len(*major);
                let circular = ((ratio.abs() - 1.0).abs()) < 1e-9;
                if sin_half == 0.0 {
                    // a cylinder, or an elliptical one as its ellipse swept along the axis; the normal is the cosHalf's side
                    let sign = js::sign(cos_half) * flip;
                    if circular {
                        let p = self.placement(*origin, *axis, *major);
                        return Ok(Some((self.emit(&[P::L("CYLINDRICAL_SURFACE('',"), P::Id(p), P::L(","), P::R(major_len), P::L(")")]), sign)));
                    }
                    let p = self.placement(*origin, *axis, *major);
                    let ellipse = self.emit(&[P::L("ELLIPSE('',"), P::Id(p), P::L(","), P::R(major_len), P::L(","), P::R(ratio.abs() * major_len), P::L(")")]);
                    let dir = self.direction(*axis);
                    let v = self.emit(&[P::L("VECTOR('',"), P::Id(dir), P::L(",1.)")]);
                    return Ok(Some((self.emit(&[P::L("SURFACE_OF_LINEAR_EXTRUSION('',"), P::Id(ellipse), P::L(","), P::Id(v), P::L(")")]), sign)));
                }
                // STEP cones open along their axis, and this one's radius may shrink along it: the axis then turns to the
                // side the cone opens to, and the normal follows the cosHalf and the ratio
                if !circular {
                    return Ok(None);
                }
                let sign = js::sign(cos_half) * flip;
                let axis = scale(unit(*axis), sign * js::sign(sin_half));
                let semi = js::atan2(sin_half.abs(), cos_half.abs());
                let p = self.placement(*origin, axis, *major);
                Ok(Some((self.emit(&[P::L("CONICAL_SURFACE('',"), P::Id(p), P::L(","), P::R(major_len), P::L(","), P::R(semi), P::L(")")]), sign)))
            }
            Surface::Sphere { center, radius, u_dir, pole } => {
                if *radius == 0.0 {
                    return Ok(None);
                }
                let p = self.placement(*center, *pole, *u_dir);
                Ok(Some((self.emit(&[P::L("SPHERICAL_SURFACE('',"), P::Id(p), P::L(","), P::R(radius.abs()), P::L(")")]), js::sign(*radius))))
            }
            Surface::Torus { center, axis, major, minor, u_dir } => {
                if *minor == 0.0 {
                    return Ok(None);
                }
                let p = self.placement(*center, *axis, *u_dir);
                Ok(Some((self.emit(&[P::L("TOROIDAL_SURFACE('',"), P::Id(p), P::L(","), P::R(major.abs()), P::L(","), P::R(minor.abs()), P::L(")")]), js::sign(*minor))))
            }
            Surface::Nurbs { degree_u, degree_v, count_u, count_v, knots_u, knots_v, points, weights } => {
                let ku = full_knots(knots_u, *count_u, *degree_u)?;
                let kv = full_knots(knots_v, *count_v, *degree_v)?;
                let (Some(ku), Some(kv)) = (ku, kv) else {
                    return Ok(None);
                };
                if points.len() as f64 != count_u * count_v {
                    return Ok(None);
                }
                let ids: Vec<usize> = points.iter().map(|&p| self.point(p)).collect();
                let grid = grid_text(&ids, *count_u, *count_v);
                let (u_values, u_mults) = knot_runs(&ku);
                let (v_values, v_mults) = knot_runs(&kv);
                match weights {
                    None => {
                        let r = self.emit(&[
                            P::L("B_SPLINE_SURFACE_WITH_KNOTS('',"),
                            P::N(*degree_u),
                            P::L(","),
                            P::N(*degree_v),
                            P::L(","),
                            P::S(&grid),
                            P::L(",.UNSPECIFIED.,.F.,.F.,.F.,("),
                            P::Counts(&u_mults),
                            P::L("),("),
                            P::Counts(&v_mults),
                            P::L("),("),
                            P::Reals(&u_values),
                            P::L("),("),
                            P::Reals(&v_values),
                            P::L("),.UNSPECIFIED.)"),
                        ]);
                        Ok(Some((r, 1.0)))
                    }
                    Some(w) => {
                        let mut wrows = String::new();
                        let mut iu = 0.0;
                        let mut first = true;
                        while iu < *count_u {
                            if !first {
                                wrows.push(',');
                            }
                            first = false;
                            wrows.push('(');
                            for (k, x) in js::slice(w, iu * count_v, (iu + 1.0) * count_v).iter().enumerate() {
                                if k > 0 {
                                    wrows.push(',');
                                }
                                push_real(&mut wrows, *x);
                            }
                            wrows.push(')');
                            iu += 1.0;
                        }
                        let r = self.emit(&[
                            P::L("(BOUNDED_SURFACE() B_SPLINE_SURFACE("),
                            P::N(*degree_u),
                            P::L(","),
                            P::N(*degree_v),
                            P::L(","),
                            P::S(&grid),
                            P::L(",.UNSPECIFIED.,.F.,.F.,.F.) B_SPLINE_SURFACE_WITH_KNOTS(("),
                            P::Counts(&u_mults),
                            P::L("),("),
                            P::Counts(&v_mults),
                            P::L("),("),
                            P::Reals(&u_values),
                            P::L("),("),
                            P::Reals(&v_values),
                            P::L("),.UNSPECIFIED.) GEOMETRIC_REPRESENTATION_ITEM() RATIONAL_B_SPLINE_SURFACE(("),
                            P::S(&wrows),
                            P::L(")) REPRESENTATION_ITEM('') SURFACE())"),
                        ]);
                        Ok(Some((r, 1.0)))
                    }
                }
            }
            Surface::Other => Ok(None),
        }
    }

    /// A loop as a FACE_BOUND, or None when it cannot be written; `uses` collects the edges it runs along.
    fn loop_of(&mut self, codes: &[usize], uses: &mut Vec<usize>) -> R<Option<usize>> {
        if codes.is_empty() {
            return Ok(None);
        }
        let m = self.m;
        // a loop of curve-less edges is a single point, a cone's apex
        if codes.iter().all(|&c| matches!(m.edges[c >> 1].curve, Curve::None)) {
            let (_, vertex) = self.vertex_of(m.edges[codes[0] >> 1].start);
            let vl = self.emit(&[P::L("VERTEX_LOOP('',"), P::Id(vertex), P::L(")")]);
            return Ok(Some(self.emit(&[P::L("FACE_BOUND('',"), P::Id(vl), P::L(",.T.)")])));
        }
        let mut oriented: Vec<usize> = Vec::with_capacity(codes.len());
        for &code in codes {
            let (idx, reversed) = (code >> 1, code & 1 == 1);
            let Some(e) = self.edge_of(idx)? else {
                return Ok(None);
            };
            uses.push(idx);
            let sense = if reversed { ".F." } else { ".T." };
            oriented.push(self.emit(&[P::L("ORIENTED_EDGE('',*,*,"), P::Id(e), P::L(","), P::L(sense), P::L(")")]));
        }
        let el = self.emit(&[P::L("EDGE_LOOP('',("), P::Ids(&oriented), P::L("))")]);
        Ok(Some(self.emit(&[P::L("FACE_BOUND('',"), P::Id(el), P::L(",.T.)")])))
    }

    /// A face as an ADVANCED_FACE with the edges its loops use; None when it cannot be written.
    fn face_of(&mut self, face: &Face) -> R<Option<(usize, Vec<usize>)>> {
        let Some((sref, sign)) = self.surface_of(&face.surface)? else {
            return Ok(None);
        };
        if face.loops.is_empty() {
            return Ok(None);
        }
        let mut uses: Vec<usize> = Vec::new();
        let mut bounds: Vec<usize> = Vec::with_capacity(face.loops.len());
        for codes in &face.loops {
            match self.loop_of(codes, &mut uses)? {
                Some(b) => bounds.push(b),
                None => return Ok(None),
            }
        }
        // the STEP surface's normal is the face's outward normal when the two signs agree
        let same_sense = sign * (if face.reversed { -1.0 } else { 1.0 }) > 0.0;
        let sense = if same_sense { ".T." } else { ".F." };
        let id = self.emit(&[P::L("ADVANCED_FACE('',("), P::Ids(&bounds), P::L("),"), P::Id(sref), P::L(","), P::L(sense), P::L(")")]);
        Ok(Some((id, uses)))
    }
}

/// writeBrepTs for the packed model: (text, skipped, written) as the TypeScript gives them.
pub fn write_brep(input: &Value) -> R<(String, usize, usize)> {
    let stamp = match input.get("stamp") {
        Value::Str(s) => s.as_str(),
        _ => return handed(),
    };
    let nums: &[f64] = match input.get("nums") {
        Value::F64s(v) => v,
        _ => return handed(),
    };
    let m = model(stamp, nums)?;
    let header = format!(
        "ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('Rodeo B-rep solids'),'2;1');\nFILE_NAME('solids.stp','{}',(''),(''),'Rodeo','Rodeo','');\nFILE_SCHEMA(('AUTOMOTIVE_DESIGN {{ 1 0 10303 214 1 1 1 1 }}'));\nENDSEC;\nDATA;\n",
        m.stamp
    );
    let mut w = W { m: &m, out: header, count: 0, vertices: HashMap::new(), edges: vec![None; m.edges.len()] };

    // the part, its units and its frame, as packages/step/src/write.ts writes them
    let app = w.emit(&[P::L("APPLICATION_CONTEXT('core data for automotive mechanical design processes')")]);
    w.emit(&[P::L("APPLICATION_PROTOCOL_DEFINITION('international standard','automotive_design',2000,"), P::Id(app), P::L(")")]);
    let pctx = w.emit(&[P::L("PRODUCT_CONTEXT('',"), P::Id(app), P::L(",'mechanical')")]);
    let product = w.emit(&[P::L("PRODUCT('solid','solid','',("), P::Id(pctx), P::L("))")]);
    w.emit(&[P::L("PRODUCT_RELATED_PRODUCT_CATEGORY('part',$,("), P::Id(product), P::L("))")]);
    let formation = w.emit(&[P::L("PRODUCT_DEFINITION_FORMATION('','',"), P::Id(product), P::L(")")]);
    let dctx = w.emit(&[P::L("PRODUCT_DEFINITION_CONTEXT('part definition',"), P::Id(app), P::L(",'design')")]);
    let definition = w.emit(&[P::L("PRODUCT_DEFINITION('design','',"), P::Id(formation), P::L(","), P::Id(dctx), P::L(")")]);
    let shape = w.emit(&[P::L("PRODUCT_DEFINITION_SHAPE('','',"), P::Id(definition), P::L(")")]);
    let mm = w.emit(&[P::L("(LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.))")]);
    let radian = w.emit(&[P::L("(NAMED_UNIT(*) PLANE_ANGLE_UNIT() SI_UNIT($,.RADIAN.))")]);
    let steradian = w.emit(&[P::L("(NAMED_UNIT(*) SI_UNIT($,.STERADIAN.) SOLID_ANGLE_UNIT())")]);
    let accuracy = w.emit(&[P::L("UNCERTAINTY_MEASURE_WITH_UNIT(LENGTH_MEASURE(1.E-06),"), P::Id(mm), P::L(",'distance_accuracy_value','confusion accuracy')")]);
    let ctx = w.emit(&[
        P::L("(GEOMETRIC_REPRESENTATION_CONTEXT(3) GLOBAL_UNCERTAINTY_ASSIGNED_CONTEXT(("),
        P::Id(accuracy),
        P::L(")) GLOBAL_UNIT_ASSIGNED_CONTEXT(("),
        P::Id(mm),
        P::L(","),
        P::Id(radian),
        P::L(","),
        P::Id(steradian),
        P::L(")) REPRESENTATION_CONTEXT('Context #1','3D Context with UNIT and UNCERTAINTY'))"),
    ]);
    let origin = w.emit(&[P::L("CARTESIAN_POINT('',(0.,0.,0.))")]);
    let fz = w.emit(&[P::L("DIRECTION('',(0.,0.,1.))")]);
    let fx = w.emit(&[P::L("DIRECTION('',(1.,0.,0.))")]);
    let frame = w.emit(&[P::L("AXIS2_PLACEMENT_3D('',"), P::Id(origin), P::L(","), P::Id(fz), P::L(","), P::Id(fx), P::L(")")]);
    let root = w.emit(&[P::L("SHAPE_REPRESENTATION('',("), P::Id(frame), P::L("),"), P::Id(ctx), P::L(")")]);
    w.emit(&[P::L("SHAPE_DEFINITION_REPRESENTATION("), P::Id(shape), P::L(","), P::Id(root), P::L(")")]);

    let mut skipped = 0usize;
    let mut written = 0usize;
    let mut solids: Vec<usize> = Vec::new();
    let mut surfaces: Vec<usize> = Vec::new();
    for (i, body) in m.bodies.iter().enumerate() {
        let name = step_string(&format!("body {}", i + 1));
        let mut closed: Vec<usize> = Vec::new();
        let mut open: Vec<usize> = Vec::new();
        for faces_in in body {
            let mut faces: Vec<(usize, Vec<usize>)> = Vec::new();
            for face in faces_in {
                match w.face_of(face)? {
                    Some(f) => {
                        faces.push(f);
                        written += 1;
                    }
                    // a sphere or torus with no loops is meshed as a grid instead of written
                    None => {
                        if !(face.loops.is_empty() && face.surface.is_sphere_or_torus()) {
                            skipped += 1;
                        }
                    }
                }
            }
            if faces.is_empty() {
                continue;
            }
            // the edges the shell's faces use, counted by index
            let mut uses: HashMap<usize, u32> = HashMap::new();
            for (_, us) in &faces {
                for &e in us {
                    *uses.entry(e).or_insert(0) += 1;
                }
            }
            let is_closed = !uses.is_empty() && uses.values().all(|&n| n == 2);
            let ids: Vec<usize> = faces.iter().map(|(id, _)| *id).collect();
            if is_closed {
                closed.push(w.emit(&[P::L("CLOSED_SHELL('',("), P::Ids(&ids), P::L("))")]));
            } else {
                open.push(w.emit(&[P::L("OPEN_SHELL('',("), P::Ids(&ids), P::L("))")]));
            }
        }
        if let Some((&outer, voids)) = closed.split_first() {
            let solid = if voids.is_empty() {
                w.emit(&[P::L("MANIFOLD_SOLID_BREP("), P::S(&name), P::L(","), P::Id(outer), P::L(")")])
            } else {
                let mut refs: Vec<usize> = Vec::with_capacity(voids.len());
                for &v in voids {
                    refs.push(w.emit(&[P::L("ORIENTED_CLOSED_SHELL('',*,"), P::Id(v), P::L(",.F.)")]));
                }
                w.emit(&[P::L("BREP_WITH_VOIDS("), P::S(&name), P::L(","), P::Id(outer), P::L(",("), P::Ids(&refs), P::L("))")])
            };
            solids.push(solid);
        }
        if !open.is_empty() {
            surfaces.push(w.emit(&[P::L("SHELL_BASED_SURFACE_MODEL("), P::S(&name), P::L(",("), P::Ids(&open), P::L("))")]));
        }
    }

    if !solids.is_empty() {
        let mut list = vec![frame];
        list.extend_from_slice(&solids);
        let ar = w.emit(&[P::L("ADVANCED_BREP_SHAPE_REPRESENTATION('',("), P::Ids(&list), P::L("),"), P::Id(ctx), P::L(")")]);
        w.emit(&[P::L("SHAPE_REPRESENTATION_RELATIONSHIP('','',"), P::Id(root), P::L(","), P::Id(ar), P::L(")")]);
    }
    if !surfaces.is_empty() {
        let mut list = vec![frame];
        list.extend_from_slice(&surfaces);
        let ar = w.emit(&[P::L("MANIFOLD_SURFACE_SHAPE_REPRESENTATION('',("), P::Ids(&list), P::L("),"), P::Id(ctx), P::L(")")]);
        w.emit(&[P::L("SHAPE_REPRESENTATION_RELATIONSHIP('','',"), P::Id(root), P::L(","), P::Id(ar), P::L(")")]);
    }

    w.out.push_str("ENDSEC;\nEND-ISO-10303-21;\n");
    Ok((w.out, skipped, written))
}
