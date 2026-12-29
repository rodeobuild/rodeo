//! The records-to-model reader of ../../src/read.ts in Rust (Fields, Reader, the approximations and the geometry
//! helpers), step for step, building the output as the TypeScript's BrepBody values: the same keys in the same order.
//! Pointers and numbers are f64 as JavaScript has them; a record is found by its pointer (`rec_at`) as `records[p]`.
//! Fixed in the TypeScript with this port (see the report): the pointer chains of lumps, shells, faces and loops stop
//! at a pointer they have been to, and a knot vector that names more control points than the record holds is refused
//! before it is expanded.

use crate::sat::{json_str, AcisFile, Rec, AV};
use rodeo_format::js::{self, num_to_string as s};
use rodeo_format::{Obj, Value};
use std::collections::{HashMap, HashSet};

pub type V3 = [f64; 3];

const ID_FROM: f64 = 700.0;
const PARAMS_FROM: f64 = 500.0;
const TAU: f64 = 2.0 * std::f64::consts::PI;

/// `TOLERANT_OF`: the tolerant records that stand in for a plain topology record.
fn tolerant_of(name: &str) -> Option<&'static str> {
    match name {
        "coedge" => Some("tcoedge-coedge"),
        "edge" => Some("tedge-edge"),
        "vertex" => Some("tvertex-vertex"),
        _ => None,
    }
}

fn vec_value(v: &[f64]) -> Value {
    Value::Nums(v.to_vec())
}

/// `JSON.stringify` of a value of an AcisValue (the message of a value that was not the kind its field needs).
fn json_of(v: &AV) -> String {
    let num = |x: f64| if x.is_finite() { s(x) } else { "null".to_string() };
    match v {
        AV::Ptr(i) => format!("{{\"kind\":\"ptr\",\"index\":{}}}", num(*i)),
        AV::Int(x) => format!("{{\"kind\":\"int\",\"value\":{}}}", num(*x)),
        AV::Dbl(x) => format!("{{\"kind\":\"dbl\",\"value\":{}}}", num(*x)),
        AV::Str(t) => format!("{{\"kind\":\"str\",\"value\":{}}}", json_str(t)),
        AV::Flag(b) => format!("{{\"kind\":\"flag\",\"value\":{b}}}"),
        AV::Word(t) => format!("{{\"kind\":\"word\",\"value\":{}}}", json_str(t)),
        AV::Open => "{\"kind\":\"open\"}".to_string(),
        AV::Close => "{\"kind\":\"close\"}".to_string(),
    }
}

/// A record's values read in order, checked as each field needs (the TypeScript's Fields).
pub struct Fields<'a> {
    rec: &'a Rec,
    sab: bool,
    at: usize,
    /// the attribute pointer the record opens with
    pub attribute: f64,
}

impl<'a> Fields<'a> {
    fn new(rec: &'a Rec, sab: bool) -> Fields<'a> {
        Fields { rec, sab, at: 0, attribute: -1.0 }
    }

    fn get(&self, i: usize) -> Option<&'a AV> {
        self.rec.values.get(i)
    }

    fn left(&self) -> usize {
        self.rec.values.len() - self.at
    }

    fn open_brace(&mut self) -> bool {
        if matches!(self.get(self.at), Some(AV::Open)) {
            self.at += 1;
            return true;
        }
        false
    }

    fn word(&mut self) -> Option<String> {
        if let Some(AV::Word(w)) = self.get(self.at) {
            self.at += 1;
            return Some(w.clone());
        }
        None
    }

    fn optional_flag(&mut self) {
        if matches!(self.get(self.at), Some(AV::Flag(_))) {
            self.at += 1;
        }
    }

    /// skipIntsLast: skips the whole numbers before the next value, and gives the last (None when there were none).
    fn skip_ints_last(&mut self) -> Option<f64> {
        let mut last = None;
        while let Some(AV::Int(v)) = self.get(self.at) {
            last = Some(*v);
            self.at += 1;
        }
        last
    }

    /// wordOrEnum: a word, or in SAB a number (0 is the `zero` word, another number matches no word).
    fn word_or_enum(&mut self, zero: &str) -> Option<String> {
        match self.get(self.at) {
            Some(AV::Word(w)) => {
                let w = w.clone();
                self.at += 1;
                Some(w)
            }
            Some(AV::Int(v)) if self.sab => {
                let v = *v;
                self.at += 1;
                Some(if v == 0.0 { zero.to_string() } else { format!("#{}", s(v)) })
            }
            _ => None,
        }
    }

    fn peek_word(&self) -> Option<&'a str> {
        match self.get(self.at) {
            Some(AV::Word(w)) => Some(w.as_str()),
            _ => None,
        }
    }

    fn optional_int(&mut self) {
        if matches!(self.get(self.at), Some(AV::Int(_))) && matches!(self.get(self.at + 1), Some(AV::Ptr(_))) {
            self.at += 1;
        }
    }

    fn take(&mut self) -> Result<&'a AV, String> {
        match self.get(self.at) {
            None => Err(format!("{} has no value {}", self.rec.name, self.at + 1)),
            Some(v) => {
                self.at += 1;
                Ok(v)
            }
        }
    }

    fn wrong(&self, what: &str, v: &AV) -> String {
        format!("{} value {}: expected {}, found {}", self.rec.name, self.at, what, json_of(v))
    }

    pub fn ptr(&mut self) -> Result<f64, String> {
        let v = self.take()?;
        match v {
            AV::Ptr(i) => Ok(*i),
            _ => Err(self.wrong("a pointer", v)),
        }
    }

    pub fn int(&mut self) -> Result<f64, String> {
        let v = self.take()?;
        match v {
            AV::Int(i) => Ok(*i),
            _ => Err(self.wrong("an integer", v)),
        }
    }

    fn num(&mut self) -> Result<f64, String> {
        let v = self.take()?;
        match v {
            AV::Int(x) | AV::Dbl(x) => Ok(*x),
            _ => Err(self.wrong("a number", v)),
        }
    }

    fn flag(&mut self) -> Result<bool, String> {
        let v = self.take()?;
        match v {
            AV::Int(x) if *x == 0.0 || *x == 1.0 => Ok(*x == 1.0),
            AV::Flag(b) => Ok(*b),
            _ => Err(self.wrong("a flag", v)),
        }
    }

    fn vec(&mut self) -> Result<V3, String> {
        Ok([self.num()?, self.num()?, self.num()?])
    }

    /// One bound of an interval: a number, or the infinite I.
    fn bound(&mut self) -> Result<f64, String> {
        let v = self.take()?;
        match v {
            AV::Int(x) | AV::Dbl(x) => Ok(*x),
            AV::Flag(b) => {
                if *b || !self.sab {
                    self.num()
                } else {
                    Ok(f64::INFINITY)
                }
            }
            _ => Err(self.wrong("an interval bound", v)),
        }
    }
}

/// A placement: the 3x3 part (row-major), its inverse, the translation, and the cube root of |det| (the radius scale).
#[derive(Clone)]
pub struct Placement {
    m: [f64; 9],
    inv: [f64; 9],
    t: V3,
    scale: f64,
}

fn identity() -> Placement {
    Placement { m: [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0], inv: [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0], t: [0.0; 3], scale: 1.0 }
}

/// scaled: every length multiplied by k.
fn scaled(pl: &Placement, k: f64) -> Placement {
    if k == 1.0 {
        return pl.clone();
    }
    let mut m = pl.m;
    let mut inv = pl.inv;
    for x in m.iter_mut() {
        *x *= k;
    }
    for x in inv.iter_mut() {
        *x /= k;
    }
    Placement { m, inv, t: [pl.t[0] * k, pl.t[1] * k, pl.t[2] * k], scale: pl.scale * k }
}

fn place_vector(pl: &Placement, v: V3) -> V3 {
    let m = &pl.m;
    [
        v[0] * m[0] + v[1] * m[3] + v[2] * m[6],
        v[0] * m[1] + v[1] * m[4] + v[2] * m[7],
        v[0] * m[2] + v[1] * m[5] + v[2] * m[8],
    ]
}

fn place_point(pl: &Placement, p: V3) -> V3 {
    let v = place_vector(pl, p);
    [v[0] + pl.t[0], v[1] + pl.t[1], v[2] + pl.t[2]]
}

fn place_normal(pl: &Placement, n: V3) -> Result<V3, String> {
    let i = &pl.inv;
    let out = [
        n[0] * i[0] + n[1] * i[1] + n[2] * i[2],
        n[0] * i[3] + n[1] * i[4] + n[2] * i[5],
        n[0] * i[6] + n[1] * i[7] + n[2] * i[8],
    ];
    let len = js::hypot3(out[0], out[1], out[2]);
    if len == 0.0 {
        return Err("zero normal".to_string());
    }
    Ok([out[0] / len, out[1] / len, out[2] / len])
}

fn det3(m: &[f64; 9]) -> f64 {
    m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6])
}

fn invert3(m: &[f64; 9]) -> Result<[f64; 9], String> {
    let d = det3(m);
    if d.abs() < 1e-300 {
        return Err("transform is singular".to_string());
    }
    Ok([
        (m[4] * m[8] - m[5] * m[7]) / d,
        (m[2] * m[7] - m[1] * m[8]) / d,
        (m[1] * m[5] - m[2] * m[4]) / d,
        (m[5] * m[6] - m[3] * m[8]) / d,
        (m[0] * m[8] - m[2] * m[6]) / d,
        (m[2] * m[3] - m[0] * m[5]) / d,
        (m[3] * m[7] - m[4] * m[6]) / d,
        (m[1] * m[6] - m[0] * m[7]) / d,
        (m[0] * m[4] - m[1] * m[3]) / d,
    ])
}

fn dot(a: V3, b: V3) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

fn cross(a: V3, b: V3) -> V3 {
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}

/// A curve as the model keeps it (BrepCurve).
#[derive(Clone)]
pub enum Curve {
    Line { origin: V3, dir: V3 },
    Ellipse { center: V3, normal: V3, major: V3, ratio: f64 },
    Nurbs { degree: f64, knots: Vec<f64>, points: Vec<V3>, weights: Option<Vec<f64>> },
    Unknown { name: String },
}

impl Curve {
    fn to_value(&self) -> Value {
        match self {
            Curve::Line { origin, dir } => Obj::new().set("kind", "line").set("origin", origin.to_vec()).set("dir", dir.to_vec()).into(),
            Curve::Ellipse { center, normal, major, ratio } => Obj::new()
                .set("kind", "ellipse")
                .set("center", center.to_vec())
                .set("normal", normal.to_vec())
                .set("major", major.to_vec())
                .set("ratio", *ratio)
                .into(),
            Curve::Nurbs { degree, knots, points, weights } => Obj::new()
                .set("kind", "nurbs")
                .set("degree", *degree)
                .set("knots", knots.clone())
                .set("points", Value::Arr(points.iter().map(|p| vec_value(p)).collect()))
                .set("weights", weights.clone().map_or(Value::Null, Value::Nums))
                .into(),
            Curve::Unknown { name } => Obj::new().set("kind", "unknown").set("name", name.as_str()).into(),
        }
    }
}

/// A surface as the model keeps it (BrepSurface).
#[derive(Clone)]
pub enum Surface {
    Plane { origin: V3, normal: V3, u_dir: V3 },
    Cone { origin: V3, axis: V3, major: V3, ratio: f64, sin_half: f64, cos_half: f64 },
    Sphere { center: V3, radius: f64, u_dir: V3, pole: V3 },
    Torus { center: V3, axis: V3, major: f64, minor: f64, u_dir: V3 },
    Nurbs { degree_u: f64, degree_v: f64, knots_u: Vec<f64>, knots_v: Vec<f64>, count_u: f64, count_v: f64, points: Vec<V3>, weights: Option<Vec<f64>> },
    Unknown { name: String },
}

impl Surface {
    fn to_value(&self) -> Value {
        match self {
            Surface::Plane { origin, normal, u_dir } => Obj::new()
                .set("kind", "plane")
                .set("origin", origin.to_vec())
                .set("normal", normal.to_vec())
                .set("uDir", u_dir.to_vec())
                .into(),
            Surface::Cone { origin, axis, major, ratio, sin_half, cos_half } => Obj::new()
                .set("kind", "cone")
                .set("origin", origin.to_vec())
                .set("axis", axis.to_vec())
                .set("major", major.to_vec())
                .set("ratio", *ratio)
                .set("sinHalf", *sin_half)
                .set("cosHalf", *cos_half)
                .into(),
            Surface::Sphere { center, radius, u_dir, pole } => Obj::new()
                .set("kind", "sphere")
                .set("center", center.to_vec())
                .set("radius", *radius)
                .set("uDir", u_dir.to_vec())
                .set("pole", pole.to_vec())
                .into(),
            Surface::Torus { center, axis, major, minor, u_dir } => Obj::new()
                .set("kind", "torus")
                .set("center", center.to_vec())
                .set("axis", axis.to_vec())
                .set("major", *major)
                .set("minor", *minor)
                .set("uDir", u_dir.to_vec())
                .into(),
            Surface::Nurbs { degree_u, degree_v, knots_u, knots_v, count_u, count_v, points, weights } => Obj::new()
                .set("kind", "nurbs")
                .set("degreeU", *degree_u)
                .set("degreeV", *degree_v)
                .set("knotsU", knots_u.clone())
                .set("knotsV", knots_v.clone())
                .set("countU", *count_u)
                .set("countV", *count_v)
                .set("points", Value::Arr(points.iter().map(|p| vec_value(p)).collect()))
                .set("weights", weights.clone().map_or(Value::Null, Value::Nums))
                .into(),
            Surface::Unknown { name } => Obj::new().set("kind", "unknown").set("name", name.as_str()).into(),
        }
    }
}

/// A surface and whether its own sense is reversed (only a spline surface says so).
#[derive(Clone)]
pub struct SurfaceRead {
    surface: Surface,
    sense_reversed: Option<bool>,
}

/// An edge as the model keeps it (BrepEdge).
#[derive(Clone)]
pub struct Edge {
    start: V3,
    end: V3,
    curve: Option<Curve>,
    t0: f64,
    t1: f64,
    reversed: bool,
}

impl Edge {
    fn to_value(&self) -> Value {
        Obj::new()
            .set("start", self.start.to_vec())
            .set("end", self.end.to_vec())
            .set("curve", self.curve.as_ref().map_or(Value::Null, |c| c.to_value()))
            .set("t0", self.t0)
            .set("t1", self.t1)
            .set("reversed", self.reversed)
            .into()
    }
}

/// The result of a surface's approximating B-spline (readSurfaceApproximation).
struct SurfApprox {
    degree_u: f64,
    degree_v: f64,
    knots_u: Vec<f64>,
    knots_v: Vec<f64>,
    count_u: f64,
    count_v: f64,
    points: Vec<V3>,
    weights: Option<Vec<f64>>,
}

/// The result of a curve's approximating B-spline (readCurveApproximation).
struct CurveApprox {
    degree: f64,
    knots: Vec<f64>,
    points: Vec<V3>,
    weights: Option<Vec<f64>>,
}

/// approximationHead: `{ name full nurbs|nubs`: Some(true) for rational, Some(false) for not, None when the block has none in full.
fn approximation_head(f: &mut Fields) -> Option<bool> {
    if !f.open_brace() {
        return None;
    }
    f.word()?;
    let last = f.skip_ints_last();
    let level = if f.peek_word() == Some("full") {
        f.word()
    } else if f.sab && last == Some(0.0) {
        Some("full".to_string())
    } else {
        None
    };
    if level.as_deref() != Some("full") {
        return None;
    }
    match f.word().as_deref() {
        Some("nurbs") => Some(true),
        Some("nubs") => Some(false),
        _ => None,
    }
}

struct Knots {
    knots: Vec<f64>,
    count: f64,
}

/// readKnotVector: each distinct knot once with its multiplicity; the full vector repeats the first and last once more.
/// A vector that names more control points than the record has values left is refused before it is expanded: each
/// control point takes at least one value, so the points could not be read after it.
fn read_knot_vector(f: &mut Fields, distinct: f64, degree: f64) -> Result<Knots, String> {
    let mut values: Vec<f64> = Vec::new();
    let mut mults: Vec<f64> = Vec::new();
    let mut i = 0.0;
    while i < distinct {
        values.push(f.num()?);
        let m = f.int()?;
        if m < 1.0 {
            return Err("knot multiplicity below 1".to_string());
        }
        mults.push(m);
        i += 1.0;
    }
    let total: f64 = mults.iter().sum();
    let count = total - degree + 1.0;
    if degree < 1.0 || count < degree + 1.0 {
        return Err("B-spline knots do not fit their degree".to_string());
    }
    if count > f.left() as f64 {
        return Err("B-spline control points do not fit their record".to_string());
    }
    let mut inner: Vec<f64> = Vec::with_capacity(total as usize);
    for (v, m) in values.iter().zip(mults.iter()) {
        for _ in 0..(*m as usize) {
            inner.push(*v);
        }
    }
    let mut knots = Vec::with_capacity(inner.len() + 2);
    knots.push(values[0]);
    knots.extend_from_slice(&inner);
    knots.push(values[values.len() - 1]);
    Ok(Knots { knots, count })
}

/// readSurfaceApproximation: an exact B-spline in full, open with no singularity; any other block is None.
fn read_surface_approx(f: &mut Fields) -> Result<Option<SurfApprox>, String> {
    let rational = match approximation_head(f) {
        None => return Ok(None),
        Some(r) => r,
    };
    let degree_u = f.int()?;
    let degree_v = f.int()?;
    if rational {
        f.word();
    }
    let form_u = f.word_or_enum("open");
    let form_v = f.word_or_enum("open");
    let sing_u = f.word_or_enum("none");
    let sing_v = f.word_or_enum("none");
    if form_u.as_deref() != Some("open") || form_v.as_deref() != Some("open") || sing_u.as_deref() != Some("none") || sing_v.as_deref() != Some("none") {
        return Ok(None);
    }
    let distinct_u = f.int()?;
    let distinct_v = f.int()?;
    let u = read_knot_vector(f, distinct_u, degree_u)?;
    let v = read_knot_vector(f, distinct_v, degree_v)?;
    let total = u.count * v.count;
    let mut raw: Vec<V3> = Vec::new();
    let mut raw_weights: Vec<f64> = Vec::new();
    let mut n = 0.0;
    while n < total {
        raw.push([f.num()?, f.num()?, f.num()?]);
        if rational {
            raw_weights.push(f.num()?);
        }
        n += 1.0;
    }
    // the file lists the points with u running fastest; the model takes them with v fastest
    let cu = u.count as usize;
    let cv = v.count as usize;
    let mut points: Vec<V3> = vec![[0.0; 3]; cu * cv];
    let mut weights: Option<Vec<f64>> = if rational { Some(vec![0.0; cu * cv]) } else { None };
    for iv in 0..cv {
        for iu in 0..cu {
            let src = iv * cu + iu;
            let dst = iu * cv + iv;
            points[dst] = raw[src];
            if let Some(w) = weights.as_mut() {
                w[dst] = raw_weights[src];
            }
        }
    }
    Ok(Some(SurfApprox {
        degree_u,
        degree_v,
        knots_u: u.knots,
        knots_v: v.knots,
        count_u: u.count,
        count_v: v.count,
        points,
        weights,
    }))
}

/// readCurveApproximation: an exact B-spline in full; a closed one too when clamped.
fn read_curve_approx(f: &mut Fields) -> Result<Option<CurveApprox>, String> {
    let rational = match approximation_head(f) {
        None => return Ok(None),
        Some(r) => r,
    };
    let degree = f.int()?;
    let form = match f.word_or_enum("open") {
        None => return Ok(None),
        Some(form) => form,
    };
    let distinct = f.int()?;
    let k = read_knot_vector(f, distinct, degree)?;
    // a closed or periodic curve is read when its knots are clamped at both ends, as an open one's are
    let last = k.knots.len() - 1;
    let d = degree as usize;
    if form != "open" && (k.knots[0] != k.knots[d] || k.knots[last] != k.knots[last - d]) {
        return Ok(None);
    }
    let mut points: Vec<V3> = Vec::new();
    let mut weights: Option<Vec<f64>> = if rational { Some(Vec::new()) } else { None };
    let mut i = 0.0;
    while i < k.count {
        points.push([f.num()?, f.num()?, f.num()?]);
        if let Some(w) = weights.as_mut() {
            w.push(f.num()?);
        }
        i += 1.0;
    }
    Ok(Some(CurveApprox { degree, knots: k.knots, points, weights }))
}

/// tryRead: the block's data, or None when it breaks off (such a block is left unknown; the body still reads).
fn try_read<T>(read: impl FnOnce() -> Result<Option<T>, String>) -> Option<T> {
    read().ok().flatten()
}

/// `subtypeName`: a record's name with its first word (a subtype's name).
fn subtype_name(rec: &Rec) -> String {
    for v in &rec.values {
        if let AV::Word(w) = v {
            return format!("{} {}", rec.name, w);
        }
    }
    rec.name.clone()
}

/// Reads the bodies of one model: the Reader class of read.ts.
pub struct Reader<'a> {
    file: &'a AcisFile,
    scale: f64,
    place: Placement,
    points: HashMap<u64, V3>,
    curves: HashMap<u64, Curve>,
    surfaces: HashMap<u64, SurfaceRead>,
    edges: HashMap<u64, Edge>,
}

impl<'a> Reader<'a> {
    pub fn new(file: &'a AcisFile, scale: f64) -> Reader<'a> {
        Reader { file, scale, place: identity(), points: HashMap::new(), curves: HashMap::new(), surfaces: HashMap::new(), edges: HashMap::new() }
    }

    /// The fields of a record after its attribute pointer, and after the id and pattern from version 700.
    fn open(&self, index: f64, name: &str, pattern: bool) -> Result<Fields<'a>, String> {
        let rec = self.record(index, name)?;
        let mut f = Fields::new(rec, self.file.sab);
        f.attribute = f.ptr()?;
        if self.file.version >= ID_FROM {
            f.int()?;
            if pattern && self.file.version >= 2000.0 && self.file.version < 10000.0 {
                f.int()?;
            }
            if pattern {
                f.ptr()?;
            }
        }
        Ok(f)
    }

    /// The record a pointer names, which must have the name asked for (a tolerant record stands in for its plain one).
    fn record(&self, index: f64, name: &str) -> Result<&'a Rec, String> {
        let rec = self.file.rec_at(index).ok_or_else(|| format!("pointer {} is past the last record", s(index)))?;
        if rec.name != name && tolerant_of(name) != Some(rec.name.as_str()) {
            return Err(format!("pointer {} is a {}, not a {}", s(index), rec.name, name));
        }
        Ok(rec)
    }

    /// colourOf: the first rgb_color attribute along the chain from `first`, its last three values in 0 to 1.
    fn colour_of(&self, first: f64) -> Option<V3> {
        let mut at = first;
        let mut guard = 0;
        while at >= 0.0 && guard < 64 {
            let rec = self.file.rec_at(at)?;
            if rec.name == "rgb_color-st-attrib" {
                let n = rec.values.len();
                if n < 3 {
                    return None;
                }
                let mut out = [0.0; 3];
                for (k, v) in rec.values[n - 3..].iter().enumerate() {
                    let x = match v {
                        AV::Int(x) | AV::Dbl(x) => *x,
                        _ => return None,
                    };
                    if !(x >= 0.0 && x <= 1.0) {
                        return None;
                    }
                    out[k] = x;
                }
                return Some(out);
            }
            let idx = if self.file.version >= ID_FROM { 2 } else { 1 };
            at = match rec.values.get(idx) {
                Some(AV::Ptr(p)) => *p,
                _ => -1.0,
            };
            guard += 1;
        }
        None
    }

    fn transform(&self, index: f64) -> Result<Placement, String> {
        let mut f = self.open(index, "transform", false)?;
        let mut m = [0.0; 9];
        for x in m.iter_mut() {
            *x = f.num()?;
        }
        let t = [f.num()?, f.num()?, f.num()?];
        let inv = invert3(&m)?;
        Ok(Placement { m, inv, t, scale: det3(&m).abs().cbrt() })
    }

    /// body(index): the model of one body record.
    pub fn body(&mut self, index: f64) -> Result<Value, String> {
        let mut f = self.open(index, "body", true)?;
        f.optional_int();
        let lump = f.ptr()?;
        f.ptr()?; // wire
        let transform = f.ptr()?;
        let t = if transform < 0.0 { identity() } else { self.transform(transform)? };
        self.place = scaled(&t, self.scale);
        let colour = self.colour_of(f.attribute);
        let mut shells: Vec<Value> = Vec::new();
        let mut seen_lumps: HashSet<u64> = HashSet::new();
        let mut l = lump;
        while l >= 0.0 {
            if !seen_lumps.insert(js::map_key(l)) {
                return Err(format!("lump chain of body {} loops back to lump {}", s(index), s(l)));
            }
            let mut lf = self.open(l, "lump", true)?;
            let next = lf.ptr()?;
            let mut sh = lf.ptr()?;
            let mut seen_shells: HashSet<u64> = HashSet::new();
            while sh >= 0.0 {
                if !seen_shells.insert(js::map_key(sh)) {
                    return Err(format!("shell chain of lump {} loops back to shell {}", s(l), s(sh)));
                }
                let (shell, n) = self.shell(sh)?;
                shells.push(shell);
                sh = n;
            }
            l = next;
        }
        let mut out = Obj::new().set("shells", Value::Arr(shells));
        if let Some(c) = colour {
            out = out.set("colour", c.to_vec());
        }
        Ok(Value::Obj(out.0))
    }

    /// shell(index): its faces, and the next shell.
    fn shell(&mut self, index: f64) -> Result<(Value, f64), String> {
        let mut f = self.open(index, "shell", true)?;
        let next = f.ptr()?;
        let subshell = f.ptr()?;
        let first_face = f.ptr()?;
        if f.left() > 1 {
            f.ptr()?; // wire
        }
        f.ptr()?; // lump
        let mut faces: Vec<Value> = Vec::new();
        let mut seen: HashSet<u64> = HashSet::new();
        let mut fi = first_face;
        let mut walked: HashSet<u64> = HashSet::new();
        while fi >= 0.0 {
            if !walked.insert(js::map_key(fi)) {
                return Err(format!("face chain of shell {} loops back to face {}", s(index), s(fi)));
            }
            let (face, n) = self.face(fi)?;
            faces.push(face);
            seen.insert(js::map_key(fi));
            fi = n;
        }
        if subshell >= 0.0 {
            for first in self.subshell_faces(subshell, &mut HashSet::new())? {
                let mut fi = first;
                while fi >= 0.0 && !seen.contains(&js::map_key(fi)) {
                    let (face, n) = self.face(fi)?;
                    faces.push(face);
                    seen.insert(js::map_key(fi));
                    fi = n;
                }
            }
        }
        Ok((Obj::new().set("faces", Value::Arr(faces)).into(), next))
    }

    /// The faces a subshell holds, by the pointers it makes to face records and to nested subshells.
    fn subshell_faces(&self, index: f64, visited: &mut HashSet<u64>) -> Result<Vec<f64>, String> {
        if visited.contains(&js::map_key(index)) {
            return Ok(Vec::new());
        }
        visited.insert(js::map_key(index));
        let rec = self.file.rec_at(index);
        let rec = match rec {
            Some(r) if r.name == "subshell" => r,
            _ => return Err(format!("pointer {} is not a subshell", s(index))),
        };
        let mut out = Vec::new();
        for v in &rec.values {
            let AV::Ptr(p) = v else { continue };
            if *p < 0.0 {
                continue;
            }
            match self.file.rec_at(*p).map(|t| t.name.as_str()) {
                Some("face") => out.push(*p),
                Some("subshell") => out.extend(self.subshell_faces(*p, visited)?),
                _ => {}
            }
        }
        Ok(out)
    }

    /// face(index): its surface, loops and senses.
    fn face(&mut self, index: f64) -> Result<(Value, f64), String> {
        let mut f = self.open(index, "face", true)?;
        let next = f.ptr()?;
        let loop_ = f.ptr()?;
        f.ptr()?; // shell
        f.ptr()?; // subshell
        let surface = f.ptr()?;
        let reversed_sense = f.flag()?;
        let double_sided = f.flag()?;
        if double_sided {
            f.flag()?;
        }
        if surface < 0.0 {
            return Err(format!("face {} has no surface", s(index)));
        }
        let read = self.surface_of(surface)?;
        let mut loops: Vec<Value> = Vec::new();
        let mut li = loop_;
        let mut walked: HashSet<u64> = HashSet::new();
        while li >= 0.0 {
            if !walked.insert(js::map_key(li)) {
                return Err(format!("loop chain of face {} loops back to loop {}", s(index), s(li)));
            }
            let (lp, n) = self.loop_(li)?;
            loops.push(lp);
            li = n;
        }
        let reversed = reversed_sense != (read.sense_reversed == Some(true));
        let colour = self.colour_of(f.attribute);
        let mut out = Obj::new()
            .set("surface", read.surface.to_value())
            .set("reversed", reversed)
            .set("loops", Value::Arr(loops))
            .set("doubleSided", double_sided);
        if let Some(c) = colour {
            out = out.set("colour", c.to_vec());
        }
        Ok((Value::Obj(out.0), next))
    }

    /// loop(index): its coedges, which close into a ring.
    fn loop_(&mut self, index: f64) -> Result<(Value, f64), String> {
        let mut f = self.open(index, "loop", true)?;
        let next = f.ptr()?;
        let first = f.ptr()?;
        f.ptr()?; // face
        let mut coedges: Vec<Value> = Vec::new();
        let mut c = first;
        let mut guard = 0usize;
        loop {
            if guard > self.file.js_len {
                return Err(format!("loop {} coedges do not close", s(index)));
            }
            let (ce, n) = self.coedge(c)?;
            coedges.push(ce);
            c = n;
            if c == first {
                break;
            }
            if c < 0.0 {
                return Err(format!("loop {} coedge ring is open", s(index)));
            }
            guard += 1;
        }
        Ok((Obj::new().set("coedges", Value::Arr(coedges)).into(), next))
    }

    fn coedge(&mut self, index: f64) -> Result<(Value, f64), String> {
        let mut f = self.open(index, "coedge", true)?;
        let next = f.ptr()?;
        f.ptr()?; // previous
        f.ptr()?; // partner
        let edge = f.ptr()?;
        let reversed = f.flag()?;
        f.ptr()?; // loop
        f.optional_int();
        f.ptr()?; // pcurve
        let e = self.edge_of(edge)?;
        Ok((Obj::new().set("edge", e.to_value()).set("reversed", reversed).into(), next))
    }

    fn has_params(&self) -> bool {
        self.file.version >= PARAMS_FROM
    }

    fn edge_of(&mut self, index: f64) -> Result<Edge, String> {
        let key = js::map_key(index);
        if let Some(known) = self.edges.get(&key) {
            return Ok(known.clone());
        }
        let mut f = self.open(index, "edge", true)?;
        let start_vertex = f.ptr()?;
        let start_param = if self.has_params() { Some(f.num()?) } else { None };
        let end_vertex = f.ptr()?;
        let end_param = if self.has_params() { Some(f.num()?) } else { None };
        f.ptr()?; // coedge
        let curve = f.ptr()?;
        let reversed = f.flag()?;
        let start = self.point_of(start_vertex)?;
        let end = self.point_of(end_vertex)?;
        let model = if curve < 0.0 { None } else { Some(self.curve_of(curve)?) };
        let (mut t0, mut t1);
        match (start_param, end_param) {
            (Some(sp), Some(ep)) => {
                // the file gives them along the edge, so an edge against its curve has them negated
                t0 = if reversed { -sp } else { sp };
                t1 = if reversed { -ep } else { ep };
                if let Some(c @ Curve::Line { .. }) = &model {
                    if line_misses(c, t0, start) || line_misses(c, t1, end) {
                        t0 = param_of(c, start);
                        t1 = param_of(c, end);
                    }
                }
            }
            _ => match &model {
                None => {
                    t0 = 0.0;
                    t1 = 0.0;
                }
                Some(c) => {
                    t0 = param_of(c, start);
                    t1 = wrap_param(c, t0, param_of(c, end), reversed);
                }
            },
        }
        let edge = Edge { start, end, curve: model, t0, t1, reversed };
        self.edges.insert(key, edge.clone());
        Ok(edge)
    }

    fn point_of(&mut self, vertex: f64) -> Result<V3, String> {
        let key = js::map_key(vertex);
        if let Some(known) = self.points.get(&key) {
            return Ok(*known);
        }
        let mut f = self.open(vertex, "vertex", true)?;
        f.ptr()?; // edge
        f.optional_int();
        let point = f.ptr()?;
        if point < 0.0 {
            return Err(format!("vertex {} has no point", s(vertex)));
        }
        let mut pf = self.open(point, "point", true)?;
        let p = place_point(&self.place, pf.vec()?);
        self.points.insert(key, p);
        Ok(p)
    }

    fn curve_of(&mut self, index: f64) -> Result<Curve, String> {
        let key = js::map_key(index);
        if let Some(known) = self.curves.get(&key) {
            return Ok(known.clone());
        }
        let rec = self.file.rec_at(index).ok_or_else(|| format!("pointer {} is past the last record", s(index)))?;
        let pl = self.place.clone();
        let curve = match rec.name.as_str() {
            "straight-curve" => {
                let mut f = self.open(index, &rec.name, true)?;
                let origin = f.vec()?;
                let dir = f.vec()?;
                Curve::Line { origin: place_point(&pl, origin), dir: place_vector(&pl, dir) }
            }
            "ellipse-curve" => {
                let mut f = self.open(index, &rec.name, true)?;
                let center = f.vec()?;
                let normal = f.vec()?;
                let major = f.vec()?;
                let ratio = f.num()?;
                Curve::Ellipse {
                    center: place_point(&pl, center),
                    normal: place_normal(&pl, normal)?,
                    major: place_vector(&pl, major),
                    ratio,
                }
            }
            "intcurve-curve" => {
                // an intersection curve carries an approximating B-spline; a reversed one is not read
                let mut f = self.open(index, &rec.name, true)?;
                let reversed_sense = f.flag()?;
                let approx = if reversed_sense { None } else { try_read(|| read_curve_approx(&mut f)) };
                match approx {
                    Some(a) => Curve::Nurbs {
                        degree: a.degree,
                        knots: a.knots,
                        points: a.points.iter().map(|p| place_point(&pl, *p)).collect(),
                        weights: a.weights,
                    },
                    None => Curve::Unknown { name: subtype_name(rec) },
                }
            }
            _ => Curve::Unknown { name: subtype_name(rec) },
        };
        self.curves.insert(key, curve.clone());
        Ok(curve)
    }

    fn surface_of(&mut self, index: f64) -> Result<SurfaceRead, String> {
        let key = js::map_key(index);
        if let Some(known) = self.surfaces.get(&key) {
            return Ok(known.clone());
        }
        let rec = self.file.rec_at(index).ok_or_else(|| format!("pointer {} is past the last record", s(index)))?;
        let read = self.read_surface(index, rec)?;
        self.surfaces.insert(key, read.clone());
        Ok(read)
    }

    fn read_surface(&mut self, index: f64, rec: &Rec) -> Result<SurfaceRead, String> {
        let p = self.place.clone();
        let plain = |surface: Surface| SurfaceRead { surface, sense_reversed: None };
        Ok(match rec.name.as_str() {
            "plane-surface" => {
                let mut f = self.open(index, &rec.name, true)?;
                let origin = f.vec()?;
                let normal = f.vec()?;
                let u_dir = f.vec()?;
                f.optional_flag(); // reverse_v
                plain(Surface::Plane { origin: place_point(&p, origin), normal: place_normal(&p, normal)?, u_dir: place_vector(&p, u_dir) })
            }
            "cone-surface" => {
                let mut f = self.open(index, &rec.name, true)?;
                let origin = f.vec()?;
                let axis = f.vec()?;
                let major = f.vec()?;
                let ratio = f.num()?;
                f.bound()?;
                f.bound()?;
                let sin_half = f.num()?;
                let cos_half = f.num()?;
                f.num()?; // the u parameter's scale
                f.optional_flag();
                plain(Surface::Cone {
                    origin: place_point(&p, origin),
                    axis: place_vector(&p, axis),
                    major: place_vector(&p, major),
                    ratio,
                    sin_half,
                    cos_half,
                })
            }
            "sphere-surface" => {
                let mut f = self.open(index, &rec.name, true)?;
                let center = f.vec()?;
                let radius = f.num()?;
                let pole = f.vec()?;
                let u_dir = f.vec()?;
                f.optional_flag();
                plain(Surface::Sphere { center: place_point(&p, center), radius: radius * p.scale, u_dir: place_vector(&p, u_dir), pole: place_vector(&p, pole) })
            }
            "torus-surface" => {
                let mut f = self.open(index, &rec.name, true)?;
                let center = f.vec()?;
                let axis = f.vec()?;
                let major = f.num()?;
                let minor = f.num()?;
                let u_dir = f.vec()?;
                f.optional_flag();
                plain(Surface::Torus {
                    center: place_point(&p, center),
                    axis: place_vector(&p, axis),
                    major: major * p.scale,
                    minor: minor * p.scale,
                    u_dir: place_vector(&p, u_dir),
                })
            }
            "spline-surface" => {
                let mut f = self.open(index, &rec.name, true)?;
                let sense_reversed = f.flag()?;
                match try_read(|| read_surface_approx(&mut f)) {
                    None => plain(Surface::Unknown { name: subtype_name(rec) }),
                    Some(a) => SurfaceRead {
                        surface: Surface::Nurbs {
                            degree_u: a.degree_u,
                            degree_v: a.degree_v,
                            knots_u: a.knots_u,
                            knots_v: a.knots_v,
                            count_u: a.count_u,
                            count_v: a.count_v,
                            points: a.points.iter().map(|q| place_point(&p, *q)).collect(),
                            weights: a.weights,
                        },
                        sense_reversed: Some(sense_reversed),
                    },
                }
            }
            _ => plain(Surface::Unknown { name: subtype_name(rec) }),
        })
    }
}

/// transform_point helpers and the edge geometry.
fn line_misses(curve: &Curve, t: f64, p: V3) -> bool {
    let Curve::Line { origin, dir } = curve else { return false };
    let at = [origin[0] + t * dir[0], origin[1] + t * dir[1], origin[2] + t * dir[2]];
    let tol = 1e-6 * (1.0 + js::hypot3(p[0], p[1], p[2]));
    js::hypot3(at[0] - p[0], at[1] - p[1], at[2] - p[2]) > tol
}

/// paramOf: the curve parameter of the point on the curve nearest to p, from its position in the curve's frame.
fn param_of(curve: &Curve, p: V3) -> f64 {
    match curve {
        Curve::Line { origin, dir } => {
            let d = [p[0] - origin[0], p[1] - origin[1], p[2] - origin[2]];
            dot(d, *dir) / dot(*dir, *dir)
        }
        Curve::Ellipse { center, normal, major, ratio } => {
            let n = cross(*normal, *major);
            let nn = [n[0] * ratio, n[1] * ratio, n[2] * ratio];
            let d = [p[0] - center[0], p[1] - center[1], p[2] - center[2]];
            js::atan2(dot(d, nn) / dot(nn, nn), dot(d, *major) / dot(*major, *major))
        }
        _ => f64::NAN,
    }
}

/// wrapParam: the end parameter of an edge without parameters in the file, from its end vertex, in the edge's direction.
fn wrap_param(curve: &Curve, t0: f64, te: f64, reversed: bool) -> f64 {
    if !matches!(curve, Curve::Ellipse { .. }) {
        return te;
    }
    let modulo = |x: f64| js::rem(js::rem(x, TAU) + TAU, TAU);
    let mut span = if reversed { -modulo(t0 - te) } else { modulo(te - t0) };
    if span.abs() < 1e-12 {
        span = if reversed { -TAU } else { TAU };
    }
    t0 + span
}

/// The model's bodies of a tokenized file, each with its record's index: `file.records.forEach(...)` with the Reader.
pub fn bodies(file: &AcisFile, scale: f64) -> (Vec<Value>, Vec<(f64, String)>) {
    let mut out = Vec::new();
    let mut failed = Vec::new();
    for (index, pos) in file.each() {
        if file.records[pos].name != "body" {
            continue;
        }
        let mut reader = Reader::new(file, scale);
        match reader.body(index) {
            Ok(b) => out.push(b),
            Err(e) => failed.push((index, e)),
        }
    }
    (out, failed)
}
