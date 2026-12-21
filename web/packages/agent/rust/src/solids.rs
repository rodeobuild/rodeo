//! build.ts's plain solids in Rust, step for step: box, prism, cylinder, sphere and cone (buildSolid), with the Reader's
//! checks and messages (its num, int, color, pt, size and pts), the prism and mesh makers (prismOf, meshOf, the fan, the
//! loft, the icosahedron sphere, the cone's rings) and the fields each one reads, so the element's notes come out the
//! same. Operation 2 of the build module: solid(where, kind, spec) gives { color, shape, used } (used: the field names
//! read, for the TypeScript's Reader to mark), or the error the TypeScript throws.

use crate::build::{ccw_loop, circle, is_num, is_simple, nums_n, point_of, signed_area, tidy, P};
use rodeo_format::js;
use rodeo_format::{Obj, Value};

/// A shape as build.ts's BuildPart shape: an upright prism or a mesh of convex faces (each its flat x y z corners).
pub enum Shape {
    Prism { outline: Vec<P>, z0: f64, z1: f64 },
    Mesh { faces: Vec<Vec<[f64; 3]>> },
}

type V3 = [f64; 3];

/// Math.round to thousandths, with NaN and -0 read as 0 (r3 in build.ts).
fn r3(v: f64) -> f64 {
    let x = js::round(v * 1000.0) / 1000.0;
    if x == 0.0 || x.is_nan() {
        0.0
    } else {
        x
    }
}

/// build.ts's fmt: a whole number as it is, anything else to a tenth.
pub(crate) fn fmt(v: f64) -> String {
    if (v - js::round(v)).abs() < 0.05 {
        js::num_to_string(js::round(v))
    } else {
        js::to_fixed(v, 1)
    }
}

/// The Reader's units: " of millimetres" or " of degrees" in a message that needs a number, and " mm" or "°" after a bound.
#[derive(Clone, Copy, PartialEq)]
pub(crate) enum Unit {
    Mm,
    Deg,
    /// no unit in the message (build.ts's num with unit "")
    Plain,
}

impl Unit {
    pub(crate) fn needed(self) -> &'static str {
        match self {
            Unit::Mm => " of millimetres",
            Unit::Deg => " of degrees",
            Unit::Plain => "",
        }
    }
    pub(crate) fn bound(self) -> &'static str {
        match self {
            Unit::Mm => " mm",
            Unit::Deg => "°",
            Unit::Plain => "",
        }
    }
}

/// build.ts's reader over one element: the fields it reads, and where errors say they are.
pub(crate) struct Rd<'a> {
    pub(crate) wh: String,
    pub(crate) spec: &'a Value,
    /// the fields read so far (a reader's first is "kind", as in build.ts's reader)
    pub(crate) used: Vec<&'static str>,
    /// set while a dormer's window is read: "color" reads windowColor (build.ts's wq)
    pub(crate) window_alias: bool,
}

impl<'a> Rd<'a> {
    pub(crate) fn new(wh: &str, spec: &'a Value) -> Rd<'a> {
        Rd { wh: wh.to_string(), spec, used: vec!["kind"], window_alias: false }
    }
}

impl<'a> Rd<'a> {
    pub(crate) fn fail(&self, m: &str) -> String {
        format!("{}: {m}", self.wh)
    }

    /// reads a field (marking it used) as the spec holds it: Undefined when absent.
    pub(crate) fn raw(&mut self, key: &'static str) -> &'a Value {
        self.used.push(key);
        let spec: &'a Value = self.spec;
        spec.get(key)
    }

    pub(crate) fn absent(v: &Value) -> bool {
        matches!(v, Value::Undefined | Value::Null)
    }

    /// num: a number within [lo, hi]; `def` when absent (None: the field is needed).
    pub(crate) fn num(&mut self, key: &'static str, def: Option<f64>, lo: f64, hi: f64, unit: Unit) -> Result<f64, String> {
        let v = self.raw(key);
        if Self::absent(v) {
            return match def {
                Some(d) => Ok(d),
                None => Err(self.fail(&format!("{key} is needed (a number{})", unit.needed()))),
            };
        }
        let Some(x) = is_num(v) else {
            return Err(self.fail(&format!("{key} must be a number")));
        };
        if x < lo || x > hi {
            return Err(self.fail(&format!("{key} must be between {} and {}{}", fmt(lo), fmt(hi), unit.bound())));
        }
        Ok(x)
    }

    /// int: a whole number within [lo, hi]; `def` when absent.
    pub(crate) fn int(&mut self, key: &'static str, def: f64, lo: f64, hi: f64) -> Result<f64, String> {
        let v = self.raw(key);
        if Self::absent(v) {
            return Ok(def);
        }
        let Some(x) = is_num(v).filter(|x| x.fract() == 0.0) else {
            return Err(self.fail(&format!("{key} must be a whole number")));
        };
        if x < lo || x > hi {
            return Err(self.fail(&format!("{key} must be between {} and {}", js::num_to_string(lo), js::num_to_string(hi))));
        }
        Ok(x)
    }

    /// color: "#rrggbb" or "#rgb" (any case), as lower-case "#rrggbb"; `def` when absent.
    pub(crate) fn color(&mut self, key: &'static str, def: &str) -> Result<String, String> {
        let key = if self.window_alias && key == "color" { "windowColor" } else { key };
        let v = self.raw(key);
        if Self::absent(v) {
            return Ok(def.to_string());
        }
        let body = match v {
            Value::Str(s) => s.strip_prefix('#').filter(|b| (b.len() == 3 || b.len() == 6) && b.chars().all(|c| c.is_ascii_hexdigit())),
            _ => None,
        };
        let Some(body) = body else {
            return Err(self.fail(&format!("{key} must be a colour \"#rrggbb\"")));
        };
        let h = body.to_ascii_lowercase();
        Ok(if h.len() == 3 {
            let c: Vec<char> = h.chars().collect();
            format!("#{}{}{}{}{}{}", c[0], c[0], c[1], c[1], c[2], c[2])
        } else {
            format!("#{h}")
        })
    }

    /// point: [x, y] or {x, y} in millimetres.
    pub(crate) fn point(&self, v: &Value, what: &str) -> Result<P, String> {
        match point_of(v) {
            Some(q) => Ok(q),
            None => Err(self.fail(&format!("{what} must be a point {{x, y}} in millimetres"))),
        }
    }

    /// pt: a required point.
    pub(crate) fn pt(&mut self, key: &'static str) -> Result<P, String> {
        let v = self.raw(key);
        if Self::absent(v) {
            return Err(self.fail(&format!("{key} is needed (a point {{x, y}})")));
        }
        self.point(v, key)
    }

    /// size: one number for every component, or a list of three, each within [lo, hi] (mm).
    pub(crate) fn size(&mut self, key: &'static str, def: [f64; 3], lo: f64, hi: f64) -> Result<[f64; 3], String> {
        let v = self.raw(key);
        if Self::absent(v) {
            return Ok(def);
        }
        let list: Option<Vec<f64>> = match is_num(v) {
            Some(x) => Some(vec![x, x, x]),
            None => nums_n(v, 3),
        };
        let Some(list) = list else {
            return Err(self.fail(&format!("{key} must be a number or a list of 3 numbers")));
        };
        if list.iter().any(|&x| x < lo || x > hi) {
            return Err(self.fail(&format!("{key} must be between {} and {} mm", fmt(lo), fmt(hi))));
        }
        Ok([list[0], list[1], list[2]])
    }

    /// pts: a list of at least `min` points, each [x, y] or {x, y}.
    pub(crate) fn pts(&mut self, key: &'static str, min: usize) -> Result<Vec<P>, String> {
        let v = self.raw(key);
        if Self::absent(v) {
            return Err(self.fail(&format!("{key} is needed (a list of at least {min} points {{x, y}})")));
        }
        let items: Vec<Value> = match v {
            Value::Arr(items) => items.clone(),
            Value::Nums(ns) => ns.iter().map(|&x| Value::Num(x)).collect(),
            _ => return Err(self.fail(&format!("{key} must be a list of points {{x, y}}"))),
        };
        let mut out = Vec::with_capacity(items.len());
        for (i, item) in items.iter().enumerate() {
            out.push(self.point(item, &format!("{key}[{i}]"))?);
        }
        if out.len() < min {
            return Err(self.fail(&format!("{key} needs at least {min} points")));
        }
        Ok(out)
    }
}

/// A rectangle w along `angle` by d across, centred on c, counter-clockwise (rectAround).
pub(crate) fn rect_around(c: P, w: f64, d: f64, angle: f64) -> Vec<P> {
    let rad = (angle * std::f64::consts::PI) / 180.0;
    let u = P { x: js::cos(rad), y: js::sin(rad) };
    let v = P { x: -u.y, y: u.x };
    let at = |s: f64, t: f64| -> P {
        let a = P { x: u.x * s, y: u.y * s };
        let b = P { x: v.x * t, y: v.y * t };
        P { x: c.x + (a.x + b.x), y: c.y + (a.y + b.y) }
    };
    vec![at(-w / 2.0, -d / 2.0), at(w / 2.0, -d / 2.0), at(w / 2.0, d / 2.0), at(-w / 2.0, d / 2.0)]
}

/// prismOf: an upright prism, or None when the outline or the height comes to nothing.
pub(crate) fn prism_of(outline: &[P], z0: f64, z1: f64) -> Option<Shape> {
    prism_of_tidied(tidy(outline, 0.01), z0, z1)
}

/// prism_of for an outline that tidy leaves as it is (a rectangle with its sides over 0.02, walls.rs fbox): the same
/// result with no tidy pass and no copy of the corners.
pub(crate) fn prism_of_clean(outline: &[P], z0: f64, z1: f64) -> Option<Shape> {
    let o: Vec<P> = outline.to_vec();
    prism_of_tidied(o, z0, z1)
}

fn prism_of_tidied(mut o: Vec<P>, z0: f64, z1: f64) -> Option<Shape> {
    if o.len() < 3 || !(z1 - z0 > 0.05) || signed_area(&o).abs() < 0.5 {
        return None;
    }
    // ccw_loop, in place: reversed when the loop runs clockwise, then each corner rounded (one buffer, not three)
    if signed_area(&o) < 0.0 {
        o.reverse();
    }
    for p in o.iter_mut() {
        *p = P { x: r3(p.x), y: r3(p.y) };
    }
    Some(Shape::Prism { outline: o, z0: r3(z0), z1: r3(z1) })
}

fn same3(a: V3, b: V3) -> bool {
    (a[0] - b[0]).abs() < 1e-7 && (a[1] - b[1]).abs() < 1e-7 && (a[2] - b[2]).abs() < 1e-7
}

/// fan: a face of more than ten corners as faces of ten or fewer, sharing its first corner.
fn fan(face: Vec<V3>) -> Vec<Vec<V3>> {
    if face.len() <= 10 {
        return vec![face];
    }
    let mut out = Vec::new();
    let mut i = 1;
    while i < face.len() - 1 {
        let mut g = vec![face[0]];
        g.extend_from_slice(&face[i..(i + 9).min(face.len())]);
        out.push(g);
        i += 8;
    }
    out
}

fn det3(a: V3, b: V3, c: V3) -> f64 {
    a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])
}

/// meshOf: a closed mesh from consistently wound faces, or None when fewer than four faces or no volume.
pub(crate) fn mesh_of(faces: &[Vec<V3>]) -> Option<Shape> {
    let mut loops: Vec<Vec<V3>> = Vec::new();
    for f in faces {
        let n = f.len();
        let g: Vec<V3> = (0..n).filter(|&i| !same3(f[i], f[(i + 1) % n])).map(|i| f[i]).collect();
        if g.len() >= 3 {
            loops.extend(fan(g));
        }
    }
    if loops.len() < 4 {
        return None;
    }
    let mut vol = 0.0;
    for g in &loops {
        for i in 1..g.len().saturating_sub(1) {
            vol += det3(g[0], g[i], g[i + 1]);
        }
    }
    if vol.abs() < 1e-3 {
        return None;
    }
    if vol < 0.0 {
        for g in loops.iter_mut() {
            g.reverse();
        }
    }
    Some(Shape::Mesh { faces: loops.iter().map(|g| g.iter().map(|p| [r3(p[0]), r3(p[1]), r3(p[2])]).collect()).collect() })
}

/// loft: the faces of a solid between two loops whose corners correspond, wound alike.
pub(crate) fn loft(a: &[V3], b: &[V3]) -> Vec<Vec<V3>> {
    let n = a.len();
    let mut faces: Vec<Vec<V3>> = vec![a.iter().rev().copied().collect(), b.to_vec()];
    for i in 0..n {
        let j = (i + 1) % n;
        faces.push(vec![a[i], a[j], b[j], b[i]]);
    }
    faces
}

/// (1 + sqrt 5) / 2, as build.ts's GOLD
fn gold() -> f64 {
    (1.0 + 5f64.sqrt()) / 2.0
}

/// The icosahedron's corners, normalised, as ICO_V in build.ts.
pub(crate) fn ico_v() -> Vec<V3> {
    let g = gold();
    let raw: [[f64; 3]; 12] = [
        [-1.0, g, 0.0],
        [1.0, g, 0.0],
        [-1.0, -g, 0.0],
        [1.0, -g, 0.0],
        [0.0, -1.0, g],
        [0.0, 1.0, g],
        [0.0, -1.0, -g],
        [0.0, 1.0, -g],
        [g, 0.0, -1.0],
        [g, 0.0, 1.0],
        [-g, 0.0, -1.0],
        [-g, 0.0, 1.0],
    ];
    raw.iter()
        .map(|v| {
            let k = js::hypot3(v[0], v[1], v[2]);
            [v[0] / k, v[1] / k, v[2] / k]
        })
        .collect()
}

pub(crate) const ICO_F: [[usize; 3]; 20] = [
    [0, 11, 5],
    [0, 5, 1],
    [0, 1, 7],
    [0, 7, 10],
    [0, 10, 11],
    [1, 5, 9],
    [5, 11, 4],
    [11, 10, 2],
    [10, 7, 6],
    [7, 1, 8],
    [3, 9, 4],
    [3, 4, 2],
    [3, 2, 6],
    [3, 6, 8],
    [3, 8, 9],
    [4, 9, 5],
    [2, 4, 11],
    [6, 2, 10],
    [8, 6, 7],
    [9, 8, 1],
];

/// sphere: an icosahedron split once, 80 faces (build.ts's sphere).
fn sphere(c: V3, r: f64) -> Option<Shape> {
    let iv = ico_v();
    let at = |v: V3| -> V3 { [c[0] + v[0] * r, c[1] + v[1] * r, c[2] + v[2] * r] };
    let midway = |a: V3, b: V3| -> V3 {
        let m: V3 = [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
        let k = js::hypot3(m[0], m[1], m[2]);
        [m[0] / k, m[1] / k, m[2] / k]
    };
    let mut faces: Vec<Vec<V3>> = Vec::new();
    for f in ICO_F {
        let (a, b, d) = (iv[f[0]], iv[f[1]], iv[f[2]]);
        let ab = midway(a, b);
        let bd = midway(b, d);
        let da = midway(d, a);
        faces.push(vec![a, ab, da]);
        faces.push(vec![b, bd, ab]);
        faces.push(vec![d, da, bd]);
        faces.push(vec![ab, bd, da]);
    }
    mesh_of(&faces.iter().map(|f| f.iter().map(|&v| at(v)).collect::<Vec<V3>>()).collect::<Vec<_>>())
}

/// cone: a cone, or a frustum when r1 > 0, on n sides (build.ts's cone, phase 0).
fn cone(c: P, r0: f64, r1: f64, z0: f64, z1: f64, n: usize) -> Option<Shape> {
    let ring = |r: f64, z: f64| -> Vec<V3> { circle(c, r, n).iter().map(|p| [p.x, p.y, z]).collect() };
    let bottom = ring(r0, z0);
    if r1 > 0.0 {
        return mesh_of(&loft(&bottom, &ring(r1, z1)));
    }
    let apex: V3 = [c.x, c.y, z1];
    let mut faces: Vec<Vec<V3>> = vec![bottom.iter().rev().copied().collect()];
    for i in 0..bottom.len() {
        faces.push(vec![bottom[i], bottom[(i + 1) % n], apex]);
    }
    mesh_of(&faces)
}

/// The value of a shape for the TypeScript: { kind, outline, z0, z1 } or { kind, faces } with x, y (prism) and flat faces.
pub(crate) fn shape_value(s: &Shape) -> Value {
    match s {
        Shape::Prism { outline, z0, z1 } => Obj::new()
            .set("kind", "prism")
            .set("outline", Value::Arr(outline.iter().map(|p| Obj::new().set("x", p.x).set("y", p.y).into()).collect()))
            .set("z0", *z0)
            .set("z1", *z1)
            .into(),
        Shape::Mesh { faces } => Obj::new()
            .set("kind", "mesh")
            .set(
                "faces",
                Value::Arr(faces.iter().map(|f| Value::Arr(f.iter().flat_map(|p| p.iter().map(|&x| Value::Num(x))).collect())).collect()),
            )
            .into(),
    }
}

/// buildSolid for one of the five kinds (build.ts's order of reads and checks).
pub(crate) fn build_solid(rd: &mut Rd, kind: &str) -> Result<(String, Option<Shape>), String> {
    let color = rd.color("color", "#bfbfbf")?;
    let base = if kind == "sphere" { 0.0 } else { rd.num("base", Some(0.0), -1e6, 1e6, Unit::Mm)? };
    let top_of = |rd: &mut Rd| -> Result<f64, String> {
        let top = rd.num("top", None, -1e6, 1e6, Unit::Mm)?;
        if top <= base {
            return Err(rd.fail("top must be above base"));
        }
        Ok(top)
    };
    let shape = match kind {
        "box" => {
            let at = rd.pt("at")?;
            let [x, y, z] = rd.size("size", [1000.0, 1000.0, 1000.0], 1.0, 1e6)?;
            let angle = rd.num("angle", Some(0.0), -360.0, 360.0, Unit::Deg)?;
            prism_of(&rect_around(at, x, y, angle), base, base + z)
        }
        "prism" => {
            let poly = polygon_of(rd, "outline")?;
            let top = top_of(rd)?;
            prism_of(&poly, base, top)
        }
        "sphere" => {
            let at = rd.pt("at")?;
            let z = rd.num("z", None, -1e6, 1e6, Unit::Mm)?;
            let radius = rd.num("radius", None, 1.0, 1e6, Unit::Mm)?;
            sphere([at.x, at.y, z], radius)
        }
        _ => {
            let at = rd.pt("at")?;
            let radius = rd.num("radius", None, 1.0, 1e6, Unit::Mm)?;
            let top = top_of(rd)?;
            let sides = rd.int("sides", 16.0, 3.0, 64.0)? as usize;
            if kind == "cylinder" {
                prism_of(&circle(at, radius, sides), base, top)
            } else {
                let top_radius = rd.num("topRadius", Some(0.0), 0.0, 1e6, Unit::Mm)?;
                cone(at, radius, top_radius, base, top, sides)
            }
        }
    };
    Ok((color, shape))
}

/// polygonOf: a polygon's corners, tidied, simple, counter-clockwise.
pub(crate) fn polygon_of(rd: &mut Rd, key: &'static str) -> Result<Vec<P>, String> {
    let poly = tidy(&rd.pts(key, 3)?, 0.5);
    if poly.len() < 3 {
        return Err(rd.fail(&format!("{key} needs at least 3 distinct corners")));
    }
    if !is_simple(&poly) {
        return Err(rd.fail(&format!("{key} crosses itself")));
    }
    Ok(ccw_loop(&poly))
}

/// A part's mesh from its cleaned triangles (x y z a corner, 9 numbers a triangle): buildPart's faces, then meshOf.
pub fn part_mesh(tris: &[f64]) -> Option<Shape> {
    let mut faces: Vec<Vec<V3>> = Vec::new();
    let mut i = 0;
    while i + 8 < tris.len() {
        faces.push(vec![[tris[i], tris[i + 1], tris[i + 2]], [tris[i + 3], tris[i + 4], tris[i + 5]], [tris[i + 6], tris[i + 7], tris[i + 8]]]);
        i += 9;
    }
    mesh_of(&faces)
}

/// The operations of this module: 2 solid(where, kind, spec).
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    if own != 2 {
        return Err(format!("no operation {}", own + 600));
    }
    let wh = input.at(0).as_str().ok_or("the element's name is a string")?;
    let kind = input.at(1).as_str().ok_or("the kind is a string")?;
    if !["box", "prism", "cylinder", "sphere", "cone"].contains(&kind) {
        return Err(format!("{wh}: no solid kind {kind}"));
    }
    let spec = input.at(2);
    let mut rd = Rd::new(wh, spec);
    let (color, shape) = build_solid(&mut rd, kind)?;
    let shape_out = match &shape {
        Some(s) => shape_value(s),
        None => Value::Null,
    };
    let used: Vec<Value> = rd.used.iter().skip(1).map(|k| Value::Str(k.to_string())).collect();
    Ok(Obj::new().set("color", color).set("shape", shape_out).set("used", Value::Arr(used)).into())
}
