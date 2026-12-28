//! read.ts's `sceneOf` in Rust, step for step: the layer's prims are walked from the root (or the default prim) through
//! their transforms, variants and references, and each Mesh, primitive, light, curve, point and instancer comes out as
//! the same parts, lights, lines, points, instances and symbols the TypeScript makes, with the same skipped counts.

use crate::flat::Runs;
use crate::curves::{basis_line, nurbs_lines, triples_of, P3};
use crate::layer::{Arena, Parser, Prim, MAX_DEPTH};
use crate::lval::{asset_of, entries_js, is_str, nums, path_of, str_or, str_of, LVal, OMap};
use rodeo_format::{js, tree, Value};
use rodeo_subdiv::{sharp_runs, smooth_levels, subdivide, Mesh, SMOOTH_MAX_FACES};
use std::collections::{HashMap, HashSet};
use std::rc::Rc;

pub type R<T> = Result<T, String>;
pub type Mat = [f64; 16];
const RAD: f64 = std::f64::consts::PI / 180.0;
const SEGMENTS: usize = 24;
const MAX_LINE_TAGS: usize = 64;
/// A chain of references longer than this ends there.
const MAX_REFERENCES: usize = 64;
const PREVIEW_INPUTS: [&str; 12] = [
    "roughness", "metallic", "emissiveColor", "specularColor", "useSpecularWorkflow", "ior", "clearcoat", "clearcoatRoughness", "opacityThreshold", "normal", "displacement", "occlusion",
];
const PRIMITIVES: [&str; 6] = ["Cube", "Sphere", "Cylinder", "Cone", "Capsule", "Plane"];
const LIGHT_TYPES: [&str; 6] = ["DistantLight", "SphereLight", "DiskLight", "RectLight", "CylinderLight", "DomeLight"];

/// The asset reader: the bytes of a file the layer names, None when the package doesn't hold it. Its errors propagate.
pub type AssetFn<'a> = &'a dyn Fn(&str) -> R<Option<Vec<u8>>>;

pub fn identity() -> Mat {
    let mut m = [0.0; 16];
    m[0] = 1.0;
    m[5] = 1.0;
    m[10] = 1.0;
    m[15] = 1.0;
    m
}

pub fn mul(a: &Mat, b: &Mat) -> Mat {
    let mut o = [0.0; 16];
    for c in 0..4 {
        for r in 0..4 {
            let mut s = 0.0;
            for k in 0..4 {
                s += a[k * 4 + r] * b[c * 4 + k];
            }
            o[c * 4 + r] = s;
        }
    }
    o
}

fn invert(a: &Mat) -> Mat {
    let mut inv = [0.0; 16];
    inv[0] = a[5] * a[10] * a[15] - a[5] * a[11] * a[14] - a[9] * a[6] * a[15] + a[9] * a[7] * a[14] + a[13] * a[6] * a[11] - a[13] * a[7] * a[10];
    inv[4] = -a[4] * a[10] * a[15] + a[4] * a[11] * a[14] + a[8] * a[6] * a[15] - a[8] * a[7] * a[14] - a[12] * a[6] * a[11] + a[12] * a[7] * a[10];
    inv[8] = a[4] * a[9] * a[15] - a[4] * a[11] * a[13] - a[8] * a[5] * a[15] + a[8] * a[7] * a[13] + a[12] * a[5] * a[11] - a[12] * a[7] * a[9];
    inv[12] = -a[4] * a[9] * a[14] + a[4] * a[10] * a[13] + a[8] * a[5] * a[14] - a[8] * a[6] * a[13] - a[12] * a[5] * a[10] + a[12] * a[6] * a[9];
    inv[1] = -a[1] * a[10] * a[15] + a[1] * a[11] * a[14] + a[9] * a[2] * a[15] - a[9] * a[3] * a[14] - a[13] * a[2] * a[11] + a[13] * a[3] * a[10];
    inv[5] = a[0] * a[10] * a[15] - a[0] * a[11] * a[14] - a[8] * a[2] * a[15] + a[8] * a[3] * a[14] + a[12] * a[2] * a[11] - a[12] * a[3] * a[10];
    inv[9] = -a[0] * a[9] * a[15] + a[0] * a[11] * a[13] + a[8] * a[1] * a[15] - a[8] * a[3] * a[13] - a[12] * a[1] * a[11] + a[12] * a[3] * a[9];
    inv[13] = a[0] * a[9] * a[14] - a[0] * a[10] * a[13] - a[8] * a[1] * a[14] + a[8] * a[2] * a[13] + a[12] * a[1] * a[10] - a[12] * a[2] * a[9];
    inv[2] = a[1] * a[6] * a[15] - a[1] * a[7] * a[14] - a[5] * a[2] * a[15] + a[5] * a[3] * a[14] + a[13] * a[2] * a[7] - a[13] * a[3] * a[6];
    inv[6] = -a[0] * a[6] * a[15] + a[0] * a[7] * a[14] + a[4] * a[2] * a[15] - a[4] * a[3] * a[14] - a[12] * a[2] * a[7] + a[12] * a[3] * a[6];
    inv[10] = a[0] * a[5] * a[15] - a[0] * a[7] * a[13] - a[4] * a[1] * a[15] + a[4] * a[3] * a[13] + a[12] * a[1] * a[7] - a[12] * a[3] * a[5];
    inv[14] = -a[0] * a[5] * a[14] + a[0] * a[6] * a[13] + a[4] * a[1] * a[14] - a[4] * a[2] * a[13] - a[12] * a[1] * a[6] + a[12] * a[2] * a[5];
    inv[3] = -a[1] * a[6] * a[11] + a[1] * a[7] * a[10] + a[5] * a[2] * a[11] - a[5] * a[3] * a[10] - a[9] * a[2] * a[7] + a[9] * a[3] * a[6];
    inv[7] = a[0] * a[6] * a[11] - a[0] * a[7] * a[10] - a[4] * a[2] * a[11] + a[4] * a[3] * a[10] + a[8] * a[2] * a[7] - a[8] * a[3] * a[6];
    inv[11] = -a[0] * a[5] * a[11] + a[0] * a[7] * a[9] + a[4] * a[1] * a[11] - a[4] * a[3] * a[9] - a[8] * a[1] * a[7] + a[8] * a[3] * a[5];
    inv[15] = a[0] * a[5] * a[10] - a[0] * a[6] * a[9] - a[4] * a[1] * a[10] + a[4] * a[2] * a[9] + a[8] * a[1] * a[6] - a[8] * a[2] * a[5];
    let det = a[0] * inv[0] + a[1] * inv[4] + a[2] * inv[8] + a[3] * inv[12];
    if det == 0.0 || det.is_nan() {
        return identity();
    }
    for v in inv.iter_mut() {
        *v /= det;
    }
    inv
}

fn translate(x: f64, y: f64, z: f64) -> Mat {
    let mut m = identity();
    m[12] = x;
    m[13] = y;
    m[14] = z;
    m
}

fn scale3(x: f64, y: f64, z: f64) -> Mat {
    let mut m = identity();
    m[0] = x;
    m[5] = y;
    m[10] = z;
    m
}

fn rotate(axis: usize, deg: f64) -> Mat {
    let mut m = identity();
    let c = js::cos(deg * RAD);
    let s = js::sin(deg * RAD);
    let (a, b) = match axis {
        0 => (1, 2),
        1 => (2, 0),
        _ => (0, 1),
    };
    m[a * 4 + a] = c;
    m[a * 4 + b] = s;
    m[b * 4 + a] = -s;
    m[b * 4 + b] = c;
    m
}

/// A quaternion (real first, as USD writes it) as a rotation; missing components are NaN, as `undefined` is.
fn orient(q: &[f64]) -> Mat {
    let g = |i: usize| q.get(i).copied().unwrap_or(f64::NAN);
    let (w, x, y, z) = (g(0), g(1), g(2), g(3));
    let n0 = js::hypot(&[w, x, y, z]);
    let n = if n0 == 0.0 || n0.is_nan() { 1.0 } else { n0 };
    let (a, b, c, d) = (w / n, x / n, y / n, z / n);
    let mut m = identity();
    m[0] = 1.0 - 2.0 * (c * c + d * d);
    m[1] = 2.0 * (b * c + a * d);
    m[2] = 2.0 * (b * d - a * c);
    m[4] = 2.0 * (b * c - a * d);
    m[5] = 1.0 - 2.0 * (b * b + d * d);
    m[6] = 2.0 * (c * d + a * b);
    m[8] = 2.0 * (b * d + a * c);
    m[9] = 2.0 * (c * d - a * b);
    m[10] = 1.0 - 2.0 * (b * b + c * c);
    m
}

/// One xformOp as a matrix; None for an op the prim doesn't hold.
fn op_matrix(op: &str, v: Option<&LVal>) -> Option<Mat> {
    let v = v?;
    let kind = op.split(':').nth(1).unwrap_or("");
    let n = nums(Some(v));
    let at = |i: usize, d: f64| n.get(i).copied().unwrap_or(d);
    match kind {
        "translate" => return Some(translate(at(0, 0.0), at(1, 0.0), at(2, 0.0))),
        "scale" => {
            return Some(if n.len() == 1 { scale3(n[0], n[0], n[0]) } else { scale3(at(0, 1.0), at(1, 1.0), at(2, 1.0)) });
        }
        "orient" => return Some(orient(&n)),
        "transform" => {
            if n.len() == 16 {
                let mut m = [0.0; 16];
                m.copy_from_slice(&n);
                return Some(m);
            }
            return None;
        }
        _ => {}
    }
    let letters = kind.strip_prefix("rotate")?;
    let axis = |c: char| "XYZ".find(c);
    if letters.len() == 1 && matches!(axis(letters.chars().next()?), Some(_)) {
        return Some(rotate(axis(letters.chars().next()?)?, at(0, 0.0)));
    }
    if letters.len() == 3 && letters.chars().all(|c| "XYZ".contains(c)) {
        let mut seen = HashSet::new();
        if !letters.chars().all(|c| seen.insert(c)) {
            return None;
        }
        let mut m = identity();
        for ch in letters.chars() {
            let k = axis(ch)?;
            m = mul(&rotate(k, at(k, 0.0)), &m);
        }
        return Some(m);
    }
    None
}

/// A prim's own transform from its xformOpOrder, and whether it resets the stack.
fn local_transform(attrs: &OMap<LVal>) -> (Mat, bool) {
    let mut m = identity();
    let mut reset = false;
    let order = match attrs.get("xformOpOrder") {
        Some(LVal::List(items)) => items,
        _ => return (m, reset),
    };
    for raw in order {
        let raw = match raw {
            LVal::Str(s) => s,
            _ => continue,
        };
        if raw == "!resetXformStack!" {
            reset = true;
            m = identity();
            continue;
        }
        let inverse = raw.starts_with("!invert!");
        let op: &str = if inverse { &raw[8..] } else { raw };
        if let Some(o) = op_matrix(op, attrs.get(op)) {
            m = if inverse { mul(&m, &invert(&o)) } else { mul(&m, &o) };
        }
    }
    (m, reset)
}

fn apply(m: &Mat, x: f64, y: f64, z: f64) -> [f64; 3] {
    [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]]
}

fn row_major(m: &Mat) -> [f64; 16] {
    let mut o = [0.0; 16];
    for (k, v) in o.iter_mut().enumerate() {
        *v = m[(k & 3) * 4 + (k >> 2)];
    }
    o
}

/// `(k) => …` for a JavaScript string key: a variant selection `{set=variant}` takes no slash on either side.
pub fn key_of(path: &str) -> String {
    // the regex is /\/?(\{[^=}]+=[^}]+\})\/?/g with replacement $1
    let b: Vec<char> = path.chars().collect();
    let mut out = String::new();
    let mut i = 0;
    while i < b.len() {
        if let Some((group, end)) = variant_at(&b, i) {
            out.push_str(&group);
            i = end;
        } else {
            out.push(b[i]);
            i += 1;
        }
    }
    out
}

/// A `{set=variant}` group at `i` (after an optional slash), with where the match ends (after an optional slash).
fn variant_at(b: &[char], i: usize) -> Option<(String, usize)> {
    let mut j = i;
    if b.get(j) == Some(&'/') {
        j += 1;
    }
    if b.get(j) != Some(&'{') {
        return None;
    }
    let start = j;
    let mut k = j + 1;
    while k < b.len() && b[k] != '=' && b[k] != '}' {
        k += 1;
    }
    if k == j + 1 || k >= b.len() || b[k] != '=' {
        return None;
    }
    let mut close = k + 1;
    while close < b.len() && b[close] != '}' {
        close += 1;
    }
    if close == k + 1 || close >= b.len() {
        return None;
    }
    let group: String = b[start..=close].iter().collect();
    let mut end = close + 1;
    if b.get(end) == Some(&'/') {
        end += 1;
    }
    Some((group, end))
}

/// A bucket of what the walk puts somewhere: the top of the model, or a prototype.
#[derive(Default)]
struct Bucket {
    parts: Vec<Value>,
    lines: Vec<Value>,
    points: Vec<Value>,
    instances: Vec<Value>,
}

#[derive(Clone, Copy)]
struct Color {
    r: f64,
    g: f64,
    b: f64,
}

impl Color {
    fn value(self) -> Value {
        Value::Obj(vec![("r".into(), Value::Num(self.r)), ("g".into(), Value::Num(self.g)), ("b".into(), Value::Num(self.b))])
    }
}

#[derive(Clone, Copy, PartialEq)]
enum Wrap {
    Clamp,
    Mirror,
    Other,
}

#[derive(Clone)]
struct Step {
    sx: f64,
    sy: f64,
    rot: f64,
    tx: f64,
    ty: f64,
}

#[derive(Clone)]
struct UvMap {
    steps: Vec<Step>,
    wrap_s: Wrap,
    wrap_t: Wrap,
}

impl UvMap {
    fn apply(&self, u: f64, v: f64) -> (f64, f64) {
        let (mut x, mut y) = (u, v);
        for st in self.steps.iter().rev() {
            let a = x * st.sx;
            let b = y * st.sy;
            let c = js::cos(st.rot * RAD);
            let sn = js::sin(st.rot * RAD);
            x = a * c - b * sn + st.tx;
            y = a * sn + b * c + st.ty;
        }
        (wrap(self.wrap_s, x), wrap(self.wrap_t, y))
    }
}

fn wrap(mode: Wrap, x: f64) -> f64 {
    match mode {
        Wrap::Clamp => js::min(1.0, js::max(0.0, x)),
        Wrap::Mirror => {
            let f = js::rem(js::rem(x, 2.0) + 2.0, 2.0);
            if f > 1.0 {
                2.0 - f
            } else {
                f
            }
        }
        Wrap::Other => x,
    }
}

struct Image {
    name: String,
    bytes: Vec<u8>,
    mime: &'static str,
}

/// What a material's surface gives the parts bound to it.
#[derive(Clone, Default)]
struct Surface {
    color: Option<Color>,
    opacity: Option<f64>,
    image: Option<Rc<Image>>,
    uv: Option<UvMap>,
    props: Option<Vec<Value>>,
}

struct Layer {
    index: Rc<HashMap<String, usize>>,
    default_prim: Option<String>,
}

/// The scene under construction: the arena of prims, the index of the prims by path, and what the walk has found.
pub struct Scene<'a> {
    pub arena: Arena,
    /// where a path is looked up: the prims of the file a reference went to, then those of the files it was reached from
    by_path: Scope,
    layers: HashMap<String, Option<Rc<Layer>>>,
    asset: Option<AssetFn<'a>>,
    stack: Vec<Bucket>,
    symbols: Vec<Value>,
    lights: Vec<Value>,
    textures: Vec<Value>,
    texture_of: HashMap<String, usize>,
    tags: Vec<Value>,
    tag_names: HashSet<String>,
    skipped: OMap<f64>,
    /// the faces the file's subdivision surfaces may still have
    room: f64,
    counted: HashSet<String>,
    meters_per_unit: f64,
    /// the pictures and layers it names that it was not given (read.ts's missingFiles)
    missing: Vec<String>,
}

/// The properties of a layer value (read.ts's `propOf`): a number, a boolean, text, or a list or asset as text.
fn prop_of(name: &str, v: Option<&LVal>) -> Option<Value> {
    let prop = |kind: &str, value: Value| Value::Obj(vec![("name".into(), Value::Str(name.to_string())), ("kind".into(), Value::Str(kind.into())), ("value".into(), value)]);
    match v? {
        LVal::Num(n) => {
            if n.is_finite() {
                Some(prop("number", Value::Num(*n)))
            } else {
                None
            }
        }
        LVal::Bool(b) => Some(prop("boolean", Value::Bool(*b))),
        LVal::Str(s) => Some(prop("text", Value::Str(s.clone()))),
        LVal::List(items) => {
            let mut flat: Vec<&LVal> = Vec::new();
            flatten3(items, &mut flat);
            let text: Vec<String> = flat
                .into_iter()
                .map(|x| match x {
                    LVal::Asset(a) | LVal::AssetPath(a, _) => a.clone(),
                    LVal::Path(p) => p.clone(),
                    _ => str_of(x),
                })
                .collect();
            Some(prop("text", Value::Str(text.join(", "))))
        }
        LVal::Asset(a) | LVal::AssetPath(a, _) => Some(prop("text", Value::Str(a.clone()))),
        _ => None,
    }
}

fn flatten3<'a>(items: &'a [LVal], out: &mut Vec<&'a LVal>) {
    for x in items {
        match x {
            LVal::List(inner) => {
                for y in inner {
                    match y {
                        LVal::List(deeper) => {
                            for z in deeper {
                                match z {
                                    LVal::List(_) => out.push(z),
                                    _ => out.push(z),
                                }
                            }
                        }
                        _ => out.push(y),
                    }
                }
            }
            _ => out.push(x),
        }
    }
}

/// `dictProps`: a dictionary's entries as dotted names, else the value as one property.
fn dict_props(v: Option<&LVal>, name: &str, out: &mut Vec<Value>) {
    if let Some(LVal::Dict(m)) = v {
        for (k, x) in entries_js(m) {
            dict_props(Some(&x), &format!("{}.{}", name, k), out);
        }
        return;
    }
    if let Some(p) = prop_of(name, v) {
        out.push(p);
    }
}

/// `"#rrggbb"` for a colour, with each channel clamped to [0, 1] and rounded, as read.ts's `hexOf` writes it.
fn hex_of(c: Color) -> String {
    let h = |v: f64| {
        let r = js::round(js::min(1.0, js::max(0.0, v)) * 255.0);
        if r.is_nan() {
            "NaN".to_string()
        } else {
            format!("{:02x}", r as u64)
        }
    };
    format!("#{}{}{}", h(c.r), h(c.g), h(c.b))
}

fn targets_of(v: Option<&LVal>) -> Vec<String> {
    let items: Vec<&LVal> = match v {
        Some(LVal::List(items)) => items.iter().collect(),
        Some(x) => vec![x],
        None => Vec::new(),
    };
    items
        .into_iter()
        .filter_map(|x| match x {
            LVal::Path(p) | LVal::AssetPath(_, p) => Some(p.clone()),
            _ => None,
        })
        .collect()
}

/// `triplesOf` over a value's numbers, and the colour a point or curve gets from its colour list at `i`.
fn colour_at(colours: &[P3], i: usize) -> Option<Color> {
    let c = if colours.is_empty() {
        None
    } else if colours.len() == 1 {
        Some(colours[0])
    } else {
        colours.get(i).copied()
    };
    c.map(|c| Color { r: c[0], g: c[1], b: c[2] })
}

fn display_colour(attrs: &OMap<LVal>) -> Option<Color> {
    let n = nums(attrs.get("primvars:displayColor"));
    if n.len() >= 3 {
        Some(Color { r: n[0], g: n[1], b: n[2] })
    } else {
        None
    }
}

/// The part's faces for a primitive (Cube, Sphere, Cylinder, Cone, Capsule or Plane), as x, y, z triples.
/// A NurbsPatch as triangles (x, y, z per corner), tessellated from its knots, control points and
/// weights (USD lists the points U fastest), or the reason it is left out. Mirrors nurbsPatchFaces in usd/src/read.ts.
fn nurbs_patch_faces(attrs: &OMap<LVal>) -> Result<Vec<Vec<f64>>, String> {
    let count = |k: &str| nums(attrs.get(k)).first().copied().unwrap_or(f64::NAN);
    let (nu, nv) = (count("uVertexCount"), count("vVertexCount"));
    if !(nu >= 2.0 && nv >= 2.0 && nu.fract() == 0.0 && nv.fract() == 0.0) {
        return Err("surface with no control points".into());
    }
    let points = nums(attrs.get("points"));
    if points.len() as f64 != 3.0 * nu * nv {
        return Err("surface whose points do not fit its counts".into());
    }
    let (nu_i, nv_i) = (nu as usize, nv as usize);
    let weights = nums(attrs.get("pointWeights"));
    let mut ctrl = vec![0.0f64; 4 * nu_i * nv_i];
    for i in 0..nu_i * nv_i {
        ctrl[4 * i] = points[3 * i];
        ctrl[4 * i + 1] = points[3 * i + 1];
        ctrl[4 * i + 2] = points[3 * i + 2];
        ctrl[4 * i + 3] = if weights.len() == nu_i * nv_i { weights[i] } else { 1.0 };
    }
    let form = |k: &str| if crate::lval::is_str(attrs.get(k), "periodic") { "Periodic".to_string() } else { "Open".to_string() };
    let fields = crate::surface::SurfaceFields {
        order: [count("uOrder"), count("vOrder")],
        dimensions: [nu, nv],
        form: [form("uForm"), form("vForm")],
        knots: [nums(attrs.get("uKnots")), nums(attrs.get("vKnots"))],
        points: ctrl,
        step: [8.0, 8.0],
    };
    let triangles = crate::surface::tessellate(&fields)?;
    Ok(triangles.into_iter().map(|t| t.iter().flat_map(|c| c.iter().copied()).collect()).collect())
}

fn primitive_faces(ty: &str, attrs: &OMap<LVal>) -> Option<Vec<Vec<f64>>> {
    let num = |k: &str, d: f64| match attrs.get(k) {
        Some(LVal::Num(n)) => *n,
        _ => d,
    };
    if ty == "Cube" {
        let h = num("size", 2.0) / 2.0;
        let c = |i: usize| -> [f64; 3] {
            [if i & 1 != 0 { h } else { -h }, if i & 2 != 0 { h } else { -h }, if i & 4 != 0 { h } else { -h }]
        };
        let faces: [[usize; 4]; 6] = [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]];
        return Some(faces.iter().map(|f| f.iter().flat_map(|&i| c(i)).collect()).collect());
    }
    let along: usize = if is_str(attrs.get("axis"), "X") {
        0
    } else if is_str(attrs.get("axis"), "Y") {
        1
    } else {
        2
    };
    let at = |a: f64, r: f64, h: f64| -> [f64; 3] {
        let u = r * js::cos(a);
        let v = r * js::sin(a);
        if along == 2 {
            [u, v, h]
        } else if along == 0 {
            [h, u, v]
        } else {
            [v, h, u]
        }
    };
    let ring = |r: f64, h: f64| -> Vec<[f64; 3]> { (0..SEGMENTS).map(|i| at(2.0 * std::f64::consts::PI * i as f64 / SEGMENTS as f64, r, h)).collect() };
    let pi = std::f64::consts::PI;
    if ty == "Sphere" {
        let r = num("radius", 1.0);
        let rows = SEGMENTS / 2;
        let mut faces: Vec<Vec<f64>> = Vec::new();
        for j in 0..rows {
            let a0 = -pi / 2.0 + (pi * j as f64) / rows as f64;
            let a1 = -pi / 2.0 + (pi * (j + 1) as f64) / rows as f64;
            let lo = ring(r * js::cos(a0), r * js::sin(a0));
            let hi = ring(r * js::cos(a1), r * js::sin(a1));
            for i in 0..SEGMENTS {
                let k = (i + 1) % SEGMENTS;
                let f: Vec<[f64; 3]> = if j == 0 {
                    vec![lo[i], hi[k], hi[i]]
                } else if j == rows - 1 {
                    vec![lo[i], lo[k], hi[i]]
                } else {
                    vec![lo[i], lo[k], hi[k], hi[i]]
                };
                faces.push(f.iter().flat_map(|p| p.iter().copied()).collect());
            }
        }
        return Some(faces);
    }
    if ty == "Cylinder" || ty == "Cone" {
        let r = num("radius", 1.0);
        let h = num("height", 2.0) / 2.0;
        let lo = ring(r, -h);
        let mut faces: Vec<Vec<f64>> = vec![lo.iter().rev().flat_map(|p| p.iter().copied()).collect()];
        if ty == "Cylinder" {
            let hi = ring(r, h);
            faces.push(hi.iter().flat_map(|p| p.iter().copied()).collect());
            for i in 0..SEGMENTS {
                let j = (i + 1) % SEGMENTS;
                faces.push([lo[i], lo[j], hi[j], hi[i]].iter().flat_map(|p| p.iter().copied()).collect());
            }
        } else {
            let tip = at(0.0, 0.0, h);
            for i in 0..SEGMENTS {
                let j = (i + 1) % SEGMENTS;
                faces.push([lo[i], lo[j], tip].iter().flat_map(|p| p.iter().copied()).collect());
            }
        }
        return Some(faces);
    }
    if ty == "Capsule" {
        let r = num("radius", 0.5);
        let h = num("height", 1.0) / 2.0;
        let mut profile: Vec<(f64, f64)> = Vec::new();
        for j in 0..=6 {
            let a = -pi / 2.0 + ((pi / 2.0) * j as f64) / 6.0;
            profile.push((r * js::cos(a), -h + r * js::sin(a)));
        }
        for j in 0..=6 {
            let a = ((pi / 2.0) * j as f64) / 6.0;
            profile.push((r * js::cos(a), h + r * js::sin(a)));
        }
        let rings: Vec<Vec<[f64; 3]>> = profile.iter().map(|&(rr, hh)| ring(rr, hh)).collect();
        let mut faces: Vec<Vec<f64>> = Vec::new();
        for k in 0..rings.len().saturating_sub(1) {
            for i in 0..SEGMENTS {
                let j = (i + 1) % SEGMENTS;
                let corners = [rings[k][i], rings[k][j], rings[k + 1][j], rings[k + 1][i]];
                let kept: Vec<[f64; 3]> = corners
                    .iter()
                    .enumerate()
                    .filter(|(n, c)| !(*n > 0 && (0..3).all(|d| c[d] == corners[n - 1][d])))
                    .map(|(_, c)| *c)
                    .collect();
                if kept.len() >= 3 {
                    faces.push(kept.iter().flat_map(|p| p.iter().copied()).collect());
                }
            }
        }
        return Some(faces);
    }
    if ty == "Plane" {
        let w = num("width", 2.0) / 2.0;
        let l = num("length", 2.0) / 2.0;
        let corners = [(-w, -l), (w, -l), (w, l), (-w, l)];
        let mut pts: Vec<[f64; 3]> = corners
            .iter()
            .map(|&(u, v)| if along == 2 { [u, v, 0.0] } else if along == 1 { [u, 0.0, v] } else { [0.0, v, u] })
            .collect();
        if along != 2 {
            pts.reverse();
        }
        return Some(vec![pts.iter().flat_map(|p| p.iter().copied()).collect()]);
    }
    None
}

/// A UsdLux light as a MeshLight at the place its prim's transform gives, or the reason it is left out. The flag says
/// whether a colour temperature was enabled (it is counted by the caller).
fn light_of(ty: &str, name: &str, attrs: &OMap<LVal>, m: &Mat) -> Result<(Value, bool), String> {
    let num = |k: &str, fallback: f64| -> f64 {
        let n = nums(attrs.get(k));
        if !n.is_empty() && n[0].is_finite() {
            n[0]
        } else {
            fallback
        }
    };
    if ty == "DomeLight" {
        return Err("ambient light".into());
    }
    let shaped = attrs.has("inputs:shaping:cone:angle");
    if ty != "DistantLight" && !shaped && ty != "SphereLight" {
        return Err("area light".into());
    }
    let kind = if ty == "DistantLight" {
        "directional"
    } else if shaped {
        "spot"
    } else {
        "point"
    };
    let v = num("inputs:intensity", 1.0) * js::pow(2.0, num("inputs:exposure", 0.0));
    let at = apply(m, 0.0, 0.0, 0.0);
    let brightness = if v > 0.0 && v <= 10.0 { v } else { 1.0 };
    let mut o: Vec<(rodeo_format::Key, Value)> = vec![
        ("kind".into(), Value::Str(kind.into())),
        ("name".into(), Value::Str(name.into())),
        ("on".into(), Value::Bool(v != 0.0)),
        ("brightness".into(), Value::Num(brightness)),
        ("at".into(), Value::Nums(at.to_vec())),
    ];
    if kind != "point" {
        let tip = apply(m, 0.0, 0.0, -1.0);
        let d = [tip[0] - at[0], tip[1] - at[1], tip[2] - at[2]];
        let len = js::hypot3(d[0], d[1], d[2]);
        if !(len > 1e-12) {
            return Err("light pointing nowhere".into());
        }
        o.push(("direction".into(), Value::Nums(vec![d[0] / len, d[1] / len, d[2] / len])));
    }
    if kind == "spot" {
        let spread = 2.0 * num("inputs:shaping:cone:angle", 90.0) * RAD;
        let soft = js::min(1.0, js::max(0.0, num("inputs:shaping:cone:softness", 0.0)));
        o.push(("spread".into(), Value::Num(spread)));
        o.push(("beam".into(), Value::Num(spread * (1.0 - soft))));
    }
    let c = nums(attrs.get("inputs:color"));
    if c.len() >= 3 {
        o.push(("color".into(), Color { r: c[0], g: c[1], b: c[2] }.value()));
    }
    let temp = matches!(attrs.get("inputs:enableColorTemperature"), Some(LVal::Bool(true)));
    Ok((Value::Obj(o), temp))
}

/// Where a path is looked up: the prims of the file a reference went to, then those of the files it was reached from.
type Scope = Rc<Vec<Rc<HashMap<String, usize>>>>;

fn in_scope(scope: &Scope, key: &str) -> Option<usize> {
    scope.iter().find_map(|m| m.get(key).copied())
}

/// `first`, then the scope it was reached from (read.ts's `scopeOf`).
fn scope_of(first: &Rc<HashMap<String, usize>>, outer: &Scope) -> Scope {
    let mut maps = vec![first.clone()];
    maps.extend(outer.iter().filter(|m| !Rc::ptr_eq(m, first)).cloned());
    Rc::new(maps)
}

/// The index of a layer's prims by path, a variant's contents under its `{set=variant}` path.
fn index_prims(arena: &Arena, prims: &[usize]) -> R<HashMap<String, usize>> {
    fn index(arena: &Arena, p: usize, path: &str, out: &mut HashMap<String, usize>, depth: u32) {
        if depth > MAX_DEPTH {
            panic!("the layer nests too deep");
        }
        out.insert(path.to_string(), p);
        let prim = &arena.prims[p];
        for &c in &prim.children {
            let cp = key_of(&format!("{}/{}", path, arena.prims[c].name));
            index(arena, c, &cp, out, depth + 1);
        }
        for (set, variants) in &prim.variants {
            for (name, v) in variants {
                let vp = key_of(&format!("{}/{{{}={}}}", path, set, name));
                index(arena, *v, &vp, out, depth + 1);
            }
        }
    }
    let mut out = HashMap::new();
    for &p in prims {
        let path = format!("/{}", arena.prims[p].name);
        index(arena, p, &path, &mut out, 0);
    }
    Ok(out)
}

/// `new TextDecoder().decode`'s text, checked for a text layer's header: /^\s*#usda\b/.
pub fn is_usda_header(text: &str) -> bool {
    let t = text.trim_start_matches(|c: char| js::is_space(c));
    match t.strip_prefix("#usda") {
        Some(rest) => !rest.chars().next().map_or(false, |c| c.is_ascii_alphanumeric() || c == '_'),
        None => false,
    }
}

/// A layer's bytes (binary or text) as its metadata and root prims in `arena`.
pub fn parse_layer(bytes: &[u8], arena: &mut Arena) -> R<(OMap<LVal>, Vec<usize>)> {
    if bytes.len() >= 8 && &bytes[..8] == b"PXR-USDC" {
        return match crate::crate_file::read_crate(bytes, arena) {
            Ok(v) => Ok(v),
            Err(crate::crate_file::CErr::Range) => Err("the binary USD is cut short or damaged".into()),
            Err(crate::crate_file::CErr::Msg(m)) => Err(m),
        };
    }
    let text = js::decode_utf8(bytes);
    if !is_usda_header(&text) {
        return Err("it isn't a text USD layer".into());
    }
    let toks = crate::layer::tokenize(&text);
    Parser::new(&toks, arena).layer()
}

impl<'a> Scene<'a> {
    pub fn new(arena: Arena, asset: Option<AssetFn<'a>>, meters_per_unit: f64) -> Self {
        Scene {
            arena,
            by_path: Rc::new(Vec::new()),
            layers: HashMap::new(),
            asset,
            stack: vec![Bucket::default()],
            symbols: Vec::new(),
            lights: Vec::new(),
            textures: Vec::new(),
            texture_of: HashMap::new(),
            tags: Vec::new(),
            tag_names: HashSet::new(),
            skipped: OMap::new(),
            room: SMOOTH_MAX_FACES,
            counted: HashSet::new(),
            meters_per_unit,
            missing: Vec::new(),
        }
    }

    fn skip(&mut self, kind: &str) {
        let n = self.skipped.get(kind).copied().unwrap_or(0.0);
        self.skipped.set(kind, n + 1.0);
    }

    fn by(&self, key: &str) -> Option<usize> {
        in_scope(&self.by_path, key)
    }

    fn attrs(&self, p: usize) -> &OMap<LVal> {
        &self.arena.prims[p].attrs
    }

    fn sink(&mut self) -> &mut Bucket {
        self.stack.last_mut().expect("a bucket")
    }

    fn asset_bytes(&self, name: &str) -> R<Option<Vec<u8>>> {
        match self.asset {
            Some(f) => f(name),
            None => Ok(None),
        }
    }

    /// A reference's layer: read and indexed once; None when the package doesn't hold it or it is damaged.
    fn layer_named(&mut self, name: &str) -> R<Option<Rc<Layer>>> {
        let key = name.strip_prefix("./").unwrap_or(name).to_string();
        if let Some(l) = self.layers.get(&key) {
            return Ok(l.clone());
        }
        let mut layer: Option<Rc<Layer>> = None;
        if let Some(bytes) = self.asset_bytes(&key)? {
            match parse_layer(&bytes, &mut self.arena) {
                Ok((meta, prims)) => {
                    let index = index_prims(&self.arena, &prims)?;
                    let default_prim = match meta.get("defaultPrim") {
                        Some(LVal::Str(s)) => Some(format!("/{}", s)),
                        _ => None,
                    };
                    layer = Some(Rc::new(Layer { index: Rc::new(index), default_prim }));
                }
                Err(_) => self.skip("damaged reference file"),
            }
        }
        self.layers.insert(key, layer.clone());
        Ok(layer)
    }

    fn with_variants(&mut self, p: usize) -> usize {
        let mut out = p;
        let mut done: HashSet<String> = HashSet::new();
        let mut selected: Vec<(String, String)> = pairs_of(self.arena.prims[p].meta.get("variantSelection"));
        for _ in 0..64 {
            let variants = self.arena.prims[out].variants.clone();
            if variants.is_empty() {
                break;
            }
            let pick = selected.iter().find(|(set, name)| {
                !done.contains(set) && variants.iter().any(|(s, list)| s == set && list.iter().any(|(n, _)| n == name))
            });
            let (set, name) = match pick {
                Some(x) => x.clone(),
                None => break,
            };
            let variant = match variants.iter().find(|(s, _)| *s == set).and_then(|(_, list)| list.iter().find(|(n, _)| *n == name)) {
                Some((_, v)) => *v,
                None => break,
            };
            done.insert(set.clone());
            selected.extend(pairs_of(self.arena.prims[variant].meta.get("variantSelection")));
            let names: HashSet<String> = self.arena.prims[out].children.iter().map(|&c| self.arena.prims[c].name.clone()).collect();
            let o = self.arena.prims[out].clone();
            let vp = self.arena.prims[variant].clone();
            let mut meta = OMap::new();
            for (k, v) in vp.meta.items.iter().chain(o.meta.items.iter()) {
                meta.set(k, v.clone());
            }
            let mut attrs = OMap::new();
            for (k, v) in vp.attrs.items.iter().chain(o.attrs.items.iter()) {
                attrs.set(k, v.clone());
            }
            let mut children = o.children.clone();
            for &c in &vp.children {
                if !names.contains(&self.arena.prims[c].name) {
                    children.push(c);
                }
            }
            let mut vars = o.variants.clone();
            for (s, list) in vp.variants.iter() {
                match vars.iter_mut().find(|(x, _)| x == s) {
                    Some(e) => e.1 = list.clone(),
                    None => vars.push((s.clone(), list.clone())),
                }
            }
            out = self.arena.push(Prim { spec: o.spec.clone(), ty: o.ty.clone(), name: o.name.clone(), meta, attrs, children, variants: vars, order: o.order.clone() });
        }
        out
    }

    fn image_of(&mut self, node: Option<usize>) -> R<Option<Rc<Image>>> {
        let name = match node.and_then(|n| asset_of(self.attrs(n).get("inputs:file"))) {
            Some(n) if !n.is_empty() => n,
            _ => return Ok(None),
        };
        let lower = name.to_ascii_lowercase();
        let mime: &'static str = if lower.ends_with(".png") {
            "image/png"
        } else if lower.ends_with(".jpg") || lower.ends_with(".jpeg") {
            "image/jpeg"
        } else {
            self.skip("texture image type");
            return Ok(None);
        };
        match self.asset_bytes(&name)? {
            Some(bytes) => Ok(Some(Rc::new(Image { name, bytes, mime }))),
            None => {
                self.skip("texture outside the file");
                if !self.missing.contains(&name) {
                    self.missing.push(name);
                }
                Ok(None)
            }
        }
    }

    fn uv_map_of(&mut self, node: Option<usize>) -> UvMap {
        let mut steps = Vec::new();
        let mut at: Option<String> = node.and_then(|n| path_of(self.attrs(n).get("inputs:st.connect"))).filter(|s| !s.is_empty());
        let mut guard = 0;
        while let Some(a) = at.clone() {
            if guard >= 32 {
                break;
            }
            guard += 1;
            let n = match self.by(&key_of(a.split('.').next().unwrap_or(""))) {
                Some(n) => n,
                None => break,
            };
            if !is_str(self.attrs(n).get("info:id"), "UsdTransform2d") {
                break;
            }
            let sc = nums(self.attrs(n).get("inputs:scale"));
            let tr = nums(self.attrs(n).get("inputs:translation"));
            let rot = nums(self.attrs(n).get("inputs:rotation")).first().copied().unwrap_or(0.0);
            steps.push(Step {
                sx: sc.first().copied().unwrap_or(1.0),
                sy: sc.get(1).copied().unwrap_or(1.0),
                rot,
                tx: tr.first().copied().unwrap_or(0.0),
                ty: tr.get(1).copied().unwrap_or(0.0),
            });
            at = path_of(self.attrs(n).get("inputs:in.connect")).filter(|s| !s.is_empty());
        }
        let mode = |v: Option<&LVal>| -> Wrap {
            match v {
                Some(LVal::Str(s)) if s == "clamp" => Wrap::Clamp,
                Some(LVal::Str(s)) if s == "mirror" => Wrap::Mirror,
                _ => Wrap::Other,
            }
        };
        let (ws, wt) = match node {
            Some(n) => (self.attrs(n).get("inputs:wrapS").cloned(), self.attrs(n).get("inputs:wrapT").cloned()),
            None => (None, None),
        };
        if is_str(ws.as_ref(), "black") || is_str(wt.as_ref(), "black") {
            self.skip("texture wrap black");
        }
        UvMap { steps, wrap_s: mode(ws.as_ref()), wrap_t: mode(wt.as_ref()) }
    }

    fn surface_of(&mut self, path: Option<&str>) -> R<Surface> {
        let path = match path {
            Some(p) if !p.is_empty() => p.to_string(),
            _ => return Ok(Surface::default()),
        };
        let mat = match self.by(&key_of(&path)) {
            Some(m) => m,
            None => return Ok(Surface::default()),
        };
        let link = path_of(self.attrs(mat).get("outputs:surface.connect")).filter(|s| !s.is_empty());
        let children = self.arena.prims[mat].children.clone();
        let shader = match &link {
            Some(s) => self.by(&key_of(s.split('.').next().unwrap_or(""))),
            None => children.iter().copied().find(|&c| is_str(self.attrs(c).get("info:id"), "UsdPreviewSurface")),
        };
        for &c in &children {
            if let Some(LVal::Str(id)) = self.attrs(c).get("info:id").cloned() {
                if !id.starts_with("Usd") && !self.counted.contains(&format!("{}|{}", path, id)) {
                    self.counted.insert(format!("{}|{}", path, id));
                    self.skip(&format!("shader {}", id));
                }
            }
        }
        let shader = match shader {
            Some(s) => s,
            None => return Ok(Surface::default()),
        };
        let id = self.attrs(shader).get("info:id").cloned();
        if id.is_some() && !is_str(id.as_ref(), "UsdPreviewSurface") {
            return Ok(Surface::default());
        }
        let mut out = Surface::default();
        let c = nums(self.attrs(shader).get("inputs:diffuseColor"));
        if c.len() >= 3 {
            out.color = Some(Color { r: c[0], g: c[1], b: c[2] });
        }
        let o = nums(self.attrs(shader).get("inputs:opacity"));
        if o.len() == 1 && o[0].is_finite() && o[0] < 1.0 {
            out.opacity = Some(js::max(0.0, o[0]));
        }
        if path_of(self.attrs(shader).get("inputs:opacity.connect")).filter(|s| !s.is_empty()).is_some() {
            self.skip("opacity texture");
        }
        let tex = path_of(self.attrs(shader).get("inputs:diffuseColor.connect")).filter(|s| !s.is_empty());
        if let Some(tex) = tex {
            let node = self.by(&key_of(tex.split('.').next().unwrap_or("")));
            let fallback = match node {
                Some(n) => nums(self.attrs(n).get("inputs:fallback")),
                None => Vec::new(),
            };
            if out.color.is_none() && fallback.len() >= 3 {
                out.color = Some(Color { r: fallback[0], g: fallback[1], b: fallback[2] });
            }
            out.image = self.image_of(node)?;
            if out.image.is_some() {
                out.uv = Some(self.uv_map_of(node));
                let scale = match node {
                    Some(n) => nums(self.attrs(n).get("inputs:scale")),
                    None => Vec::new(),
                };
                let bias = match node {
                    Some(n) => nums(self.attrs(n).get("inputs:bias")),
                    None => Vec::new(),
                };
                if scale.iter().any(|&x| x != 1.0) || bias.iter().any(|&x| x != 0.0) {
                    self.skip("texture colour scale or bias");
                }
            }
        }
        let mut props = vec![Value::Obj(vec![("name".into(), Value::Str("material".into())), ("kind".into(), Value::Str("text".into())), ("value".into(), Value::Str(path.clone()))])];
        for name in PREVIEW_INPUTS {
            let link = path_of(self.attrs(shader).get(&format!("inputs:{}.connect", name))).filter(|s| !s.is_empty());
            if let Some(link) = link {
                let file = self.by(&key_of(link.split('.').next().unwrap_or(""))).and_then(|n| asset_of(self.attrs(n).get("inputs:file"))).filter(|s| !s.is_empty());
                let value = match file {
                    Some(f) => format!("texture {}", f),
                    None => format!("linked to {}", link),
                };
                props.push(Value::Obj(vec![("name".into(), Value::Str(name.into())), ("kind".into(), Value::Str("text".into())), ("value".into(), Value::Str(value))]));
            } else if let Some(p) = prop_of(name, self.attrs(shader).get(&format!("inputs:{}", name))) {
                props.push(p);
            }
        }
        out.props = Some(props);
        Ok(out)
    }

    /// The tag of a line or point: its prim's name, with its colour when it has one; past 64 classes None (counted).
    fn tag_for(&mut self, name: &str, colour: Option<Color>) -> Option<String> {
        let tag = match colour {
            Some(c) => format!("{} {}", name, hex_of(c)),
            None => name.to_string(),
        };
        if !self.tag_names.contains(&tag) {
            if self.tag_names.len() >= MAX_LINE_TAGS {
                self.skip(&format!("line or point on None (past {} classes)", MAX_LINE_TAGS));
                return None;
            }
            self.tag_names.insert(tag.clone());
            let mut o = vec![("name".into(), Value::Str(tag.clone()))];
            if let Some(c) = colour {
                o.push(("color".into(), c.value()));
            }
            self.tags.push(Value::Obj(o));
        }
        Some(tag)
    }

    #[allow(clippy::too_many_arguments)]
    fn add_part(&mut self, name: String, polys: Vec<Vec<f64>>, m: &Mat, surface: &Surface, colour: Option<Color>, group: &str, flip: bool, uvs: Option<Vec<Vec<f64>>>) {
        if polys.is_empty() {
            return;
        }
        let texture = if surface.image.is_some() && uvs.is_some() { surface.image.clone() } else { None };
        if surface.image.is_some() && texture.is_none() {
            self.skip("texture without coordinates");
        }
        let mut faces = Runs::new();
        for f in polys.iter() {
            let mut pts: Vec<f64> = Vec::with_capacity(f.len());
            let mut i = 0;
            while i < f.len() {
                let p = apply(m, f[i], f[i + 1], f[i + 2]);
                pts.extend_from_slice(&p);
                i += 3;
            }
            if flip {
                let mut rev: Vec<f64> = Vec::with_capacity(pts.len());
                let mut k = pts.len() as isize - 3;
                while k >= 0 {
                    let u = k as usize;
                    rev.extend_from_slice(&pts[u..u + 3]);
                    k -= 3;
                }
                faces.push(&rev);
            } else {
                faces.push(&pts);
            }
        }
        let mut tex_index: Option<usize> = None;
        if let Some(img) = &texture {
            let idx = match self.texture_of.get(&img.name) {
                Some(&i) => i,
                None => {
                    let i = self.textures.len();
                    let stem = match img.name.rfind('.') {
                        Some(p) if p + 1 < img.name.len() && !img.name[p + 1..].contains('.') => img.name[..p].to_string(),
                        _ => img.name.clone(),
                    };
                    self.textures.push(Value::Obj(vec![
                        ("name".into(), Value::Str(stem)),
                        ("image".into(), Value::Bytes(img.bytes.clone())),
                        ("mime".into(), Value::Str(img.mime.into())),
                        ("size".into(), Value::Num(1.0 / self.meters_per_unit)),
                    ]));
                    self.texture_of.insert(img.name.clone(), i);
                    i
                }
            };
            tex_index = Some(idx);
        }
        let face_uv: Option<Runs> = match (&texture, &uvs) {
            (Some(_), Some(uvs)) => {
                let mut places = Runs::new();
                for uv in uvs.iter() {
                    let mut mapped: Vec<f64> = Vec::with_capacity(uv.len());
                    let mut i = 0;
                    while i + 1 < uv.len() {
                        let (a, b) = match &surface.uv {
                            Some(mu) => mu.apply(uv[i], uv[i + 1]),
                            None => (uv[i], uv[i + 1]),
                        };
                        mapped.push(a);
                        mapped.push(b);
                        i += 2;
                    }
                    if flip {
                        let mut pairs: Vec<f64> = Vec::with_capacity(mapped.len());
                        let mut k = mapped.len() as isize - 2;
                        while k >= 0 {
                            let u = k as usize;
                            pairs.push(mapped[u]);
                            pairs.push(mapped[u + 1]);
                            k -= 2;
                        }
                        places.push(&pairs);
                    } else {
                        places.push(&mapped);
                    }
                }
                Some(places)
            }
            _ => None,
        };
        let surface_colour = surface.color.or(colour);
        // the texture places follow the corners when each face has as many places as corners, else they keep their starts
        let follows = face_uv.as_ref().is_none_or(|u| u.starts.len() == faces.starts.len() && u.starts.iter().zip(&faces.starts).all(|(&a, &b)| a == b / 3 * 2));
        let mut part: Vec<(rodeo_format::Key, Value)> =
            vec![("name".into(), Value::Str(name)), ("xyz".into(), Value::F64s(faces.xyz)), ("starts".into(), Value::U32s(faces.starts))];
        if let Some(c) = surface_colour {
            part.push(("color".into(), c.value()));
        }
        if let Some(o) = surface.opacity {
            part.push(("opacity".into(), Value::Num(o)));
        }
        if let (Some(t), Some(uv)) = (tex_index, face_uv) {
            part.push(("texture".into(), Value::Num(t as f64)));
            part.push(("uvs".into(), Value::F64s(uv.xyz)));
            if !follows {
                part.push(("uvStarts".into(), Value::U32s(uv.starts)));
            }
        }
        if !group.is_empty() {
            part.push(("group".into(), Value::Str(group.to_string())));
        }
        if let Some(props) = &surface.props {
            part.push((
                "extras".into(),
                Value::Obj(vec![("ifc".into(), Value::Obj(vec![("psets".into(), Value::Obj(vec![("USD material".into(), Value::Arr(props.clone()))]))]))]),
            ));
        }
        self.sink().parts.push(Value::Obj(part));
    }

    fn curves_of(&mut self, p: usize, m: &Mat) -> R<()> {
        let attrs = self.arena.prims[p].attrs.clone();
        let name = self.arena.prims[p].name.clone();
        let ty = self.arena.prims[p].ty.clone();
        let ctrl = triples_of(&nums(attrs.get("points")));
        let counts = nums(attrs.get("curveVertexCounts"));
        let colours = triples_of(&nums(attrs.get("primvars:displayColor")));
        let lines: Vec<Option<(Vec<f64>, bool)>> = if ty == "BasisCurves" {
            let kind = str_or(attrs.get("type"), "linear");
            let basis = str_or(attrs.get("basis"), "bezier");
            let periodic = is_str(attrs.get("wrap"), "periodic");
            let mut at = 0.0f64;
            let mut out = Vec::new();
            for &c in &counts {
                let pts = js::slice(&ctrl, at, at + c);
                at += c;
                out.push(basis_line(&pts, &kind, &basis, periodic).map(|l| (l.points, l.closed)));
            }
            out
        } else {
            let order = nums(attrs.get("order"));
            let knots = nums(attrs.get("knots"));
            let ranges = nums(attrs.get("ranges"));
            let weights = nums(attrs.get("pointWeights"));
            nurbs_lines(&ctrl, &counts, &order, &knots, &ranges, &weights).into_iter().map(|l| l.map(|l| (l.points, l.closed))).collect()
        };
        for (i, line) in lines.into_iter().enumerate() {
            let (pts, closed) = match line {
                Some(l) => l,
                None => {
                    self.skip("curve not read");
                    continue;
                }
            };
            let colour = colour_at(&colours, i);
            let mut points: Vec<f64> = Vec::with_capacity(pts.len());
            let mut k = 0;
            while k + 2 < pts.len() {
                points.extend_from_slice(&apply(m, pts[k], pts[k + 1], pts[k + 2]));
                k += 3;
            }
            let tag = self.tag_for(&name, colour);
            self.sink().lines.push(Value::Obj(vec![("points".into(), Value::Nums(points)), ("closed".into(), Value::Bool(closed)), ("tag".into(), tag.map_or(Value::Undefined, Value::Str))]));
        }
        Ok(())
    }

    fn points_of(&mut self, p: usize, m: &Mat) {
        let attrs = self.arena.prims[p].attrs.clone();
        let name = self.arena.prims[p].name.clone();
        let pts = triples_of(&nums(attrs.get("points")));
        let colours = triples_of(&nums(attrs.get("primvars:displayColor")));
        for (i, q) in pts.iter().enumerate() {
            let colour = colour_at(&colours, i);
            let at = apply(m, q[0], q[1], q[2]);
            let tag = self.tag_for(&name, colour);
            self.sink().points.push(Value::Obj(vec![("at".into(), Value::Nums(at.to_vec())), ("tag".into(), tag.map_or(Value::Undefined, Value::Str))]));
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn instancer_of(&mut self, p: usize, m: &Mat, bound: Option<&str>, group: &str, depth: u32, seen: &[usize]) -> R<()> {
        let attrs = self.arena.prims[p].attrs.clone();
        let here = self.stack.len() - 1;
        let protos = targets_of(attrs.get("prototypes"));
        let base = self.symbols.len();
        for path in &protos {
            let pp = self.by(&key_of(path));
            let lights_before = self.lights.len();
            self.stack.push(Bucket::default());
            let res = match pp {
                Some(pp) => self.walk(pp, path, &identity(), bound, "", depth + 1, seen),
                None => Ok(()),
            };
            let bucket = self.stack.pop().expect("a bucket");
            res?;
            if self.lights.len() > lights_before {
                self.lights.truncate(lights_before);
                self.skip("light in a point instancer");
            }
            let name = match pp {
                Some(pp) => self.arena.prims[pp].name.clone(),
                None => path.clone(),
            };
            let mut content: Vec<(rodeo_format::Key, Value)> = vec![
                ("parts".into(), Value::Arr(bucket.parts)),
                ("groups".into(), Value::Arr(Vec::new())),
                ("instances".into(), Value::Arr(bucket.instances)),
            ];
            if !bucket.lines.is_empty() {
                content.push(("lines".into(), Value::Arr(bucket.lines)));
            }
            if !bucket.points.is_empty() {
                content.push(("points".into(), Value::Arr(bucket.points)));
            }
            self.symbols.push(Value::Obj(vec![("name".into(), Value::Str(name)), ("content".into(), Value::Obj(content))]));
        }
        let pos = triples_of(&nums(attrs.get("positions")));
        let quats = nums(attrs.get("orientations"));
        let sizes = triples_of(&nums(attrs.get("scales")));
        let which = nums(attrs.get("protoIndices"));
        let ids: Option<Vec<f64>> = if attrs.has("ids") { Some(nums(attrs.get("ids"))) } else { None };
        let hidden: HashSet<u64> = nums(attrs.get("invisibleIds")).into_iter().map(js::map_key).collect();
        for (i, q) in pos.iter().enumerate() {
            let id = match &ids {
                Some(v) => js::at(v, i as f64),
                None => Some(i as f64),
            };
            if let Some(id) = id {
                if hidden.contains(&js::map_key(id)) {
                    continue;
                }
            }
            let k = js::at(&which, i as f64).unwrap_or(0.0);
            let valid = k.fract() == 0.0 && k >= 0.0 && k < protos.len() as f64;
            if !valid {
                self.skip("instance with no prototype");
                continue;
            }
            let mut world = mul(m, &translate(q[0], q[1], q[2]));
            if quats.len() >= 4 * (i + 1) {
                world = mul(&world, &orient(&quats[4 * i..4 * i + 4]));
            }
            if sizes.len() > i {
                let s = sizes[i];
                world = mul(&world, &scale3(s[0], s[1], s[2]));
            }
            let matrix = tree::placement_of(&row_major(&world));
            let mut inst: Vec<(rodeo_format::Key, Value)> = vec![("symbol".into(), Value::Num((base + k as usize) as f64)), ("matrix".into(), Value::Nums(matrix.to_vec()))];
            if !group.is_empty() {
                inst.push(("group".into(), Value::Str(group.to_string())));
            }
            self.stack[here].instances.push(Value::Obj(inst));
        }
        Ok(())
    }

    /// A prim with what it references (read.ts's `composed`): the variant each set selects comes in first; then each prim of
    /// this file, or of another file, that it names, itself with what it references (`inside` holds the ones being read,
    /// so a loop ends), with the prim's own attributes over it; and where the paths in it are looked up.
    fn composed(&mut self, p0: usize, scope: &Scope, inside: &[usize]) -> R<(usize, Scope)> {
        let p = self.with_variants(p0);
        let mut body = p;
        let mut at = scope.clone();
        let mut refs: Vec<(Option<String>, Option<String>)> = Vec::new();
        for v in [self.arena.prims[p].meta.get("references").cloned(), self.arena.prims[p].meta.get("payload").cloned()].iter().flatten() {
            refs_of(v, &mut refs);
        }
        for (asset, rpath) in refs {
            let mut target: Option<usize> = None;
            let mut from = at.clone();
            if let Some(asset) = asset {
                let layer = match self.layer_named(&asset)? {
                    Some(l) => l,
                    None => {
                        self.skip("reference to another file");
                        if !self.missing.contains(&asset) {
                            self.missing.push(asset.clone());
                        }
                        continue;
                    }
                };
                let want = match &rpath {
                    Some(r) => Some(r.clone()),
                    None => layer.default_prim.clone(),
                };
                target = match want {
                    Some(w) if !w.is_empty() => layer.index.get(&key_of(&w)).copied(),
                    _ => None,
                };
                from = scope_of(&layer.index, &at);
            } else if let Some(r) = rpath.filter(|r| !r.is_empty()) {
                target = in_scope(scope, &key_of(&r));
            }
            let t = match target {
                Some(t) if !inside.contains(&t) && inside.len() < MAX_REFERENCES => t,
                _ => continue,
            };
            let mut within = inside.to_vec();
            within.push(t);
            let (tv, reached) = self.composed(t, &from, &within)?;
            let (tp, bp) = (self.arena.prims[tv].clone(), self.arena.prims[body].clone());
            let mut attrs = OMap::new();
            for (k, v) in tp.attrs.items.iter().chain(bp.attrs.items.iter()) {
                attrs.set(k, v.clone());
            }
            let mut children = tp.children.clone();
            children.extend(bp.children.iter().copied());
            body = self.arena.push(Prim {
                spec: tp.spec.clone(),
                ty: tp.ty.clone(),
                name: self.arena.prims[p].name.clone(),
                meta: bp.meta.clone(),
                attrs,
                children,
                variants: tp.variants.clone(),
                order: tp.order.clone(),
            });
            at = reached;
        }
        Ok((body, at))
    }

    /// The meshes under `p`, through `parent`'s transform, bound to `binding` unless they bind their own.
    #[allow(clippy::too_many_arguments)]
    fn walk(&mut self, p0: usize, path: &str, parent: &Mat, binding: Option<&str>, group: &str, depth: u32, seen: &[usize]) -> R<()> {
        if depth > MAX_DEPTH {
            panic!("the prims nest too deep");
        }
        if self.arena.prims[p0].spec != "def" || matches!(self.arena.prims[p0].meta.get("active"), Some(LVal::Bool(false))) || seen.contains(&p0) {
            return Ok(());
        }
        let outer = self.by_path.clone();
        let (body, scope) = self.composed(p0, &outer, &[p0])?;
        self.by_path = scope;
        let res = self.walk_body(body, p0, path, parent, binding, group, depth, seen);
        self.by_path = outer;
        res
    }

    #[allow(clippy::too_many_arguments)]
    fn walk_body(&mut self, body: usize, p0: usize, path: &str, parent: &Mat, binding: Option<&str>, group: &str, depth: u32, seen: &[usize]) -> R<()> {
        let attrs = self.arena.prims[body].attrs.clone();
        let visible = !is_str(attrs.get("visibility"), "invisible") && !is_str(attrs.get("purpose"), "guide") && !is_str(attrs.get("purpose"), "proxy");
        if !visible {
            return Ok(());
        }
        let (local, reset) = local_transform(&attrs);
        let m = if reset { local } else { mul(parent, &local) };
        let bound: Option<String> = path_of(attrs.get("material:binding")).or_else(|| binding.map(|s| s.to_string()));
        let children = self.arena.prims[body].children.clone();
        let name = self.arena.prims[body].name.clone();
        let ty = self.arena.prims[body].ty.clone();
        let g = if depth == 1 && !children.is_empty() { name.clone() } else { group.to_string() };
        if ty == "NurbsPatch" {
            match nurbs_patch_faces(&attrs) {
                Ok(polys) => {
                    let surface = self.surface_of(bound.as_deref())?;
                    let colour = display_colour(&attrs);
                    self.add_part(name.clone(), polys, &m, &surface, colour, &g, false, None);
                }
                Err(reason) => self.skip(&reason),
            }
        } else if LIGHT_TYPES.contains(&ty.as_str()) {
            match light_of(&ty, &name, &attrs, &m) {
                Ok((mut light, temp)) => {
                    if temp {
                        self.skip("light colour temperature");
                    }
                    if !g.is_empty() {
                        if let Value::Obj(o) = &mut light {
                            o.push(("tag".into(), Value::Str(g.clone())));
                        }
                    }
                    self.lights.push(light);
                }
                Err(reason) => self.skip(&reason),
            }
        } else if PRIMITIVES.contains(&ty.as_str()) {
            if let Some(polys) = primitive_faces(&ty, &attrs) {
                let surface = self.surface_of(bound.as_deref())?;
                let colour = display_colour(&attrs);
                self.add_part(name.clone(), polys, &m, &surface, colour, &g, false, None);
            }
        } else if ty == "Mesh" {
            self.mesh(body, &attrs, &m, bound.as_deref(), &g)?;
        } else if ty == "BasisCurves" || ty == "NurbsCurves" {
            self.curves_of(body, &m)?;
        } else if ty == "Points" {
            self.points_of(body, &m);
        } else if ty == "PointInstancer" {
            self.instancer_of(body, &m, bound.as_deref(), &g, depth, seen)?;
        } else if ty == "Skeleton" {
            self.skip("skeleton");
        } else if ty == "SkelAnimation" {
            self.skip("animation");
        }
        let mut next: Vec<usize> = seen.to_vec();
        next.push(p0);
        if ty != "PointInstancer" {
            for c in children {
                let ct = self.arena.prims[c].ty.clone();
                if ct == "GeomSubset" || ct == "Material" || ct == "Shader" {
                    continue;
                }
                let cname = self.arena.prims[c].name.clone();
                self.walk(c, &format!("{}/{}", path, cname), &m, bound.as_deref(), &g, depth + 1, &next)?;
            }
        }
        Ok(())
    }

    /// read.ts's smoothed: a mesh that says catmullClark, subdivided; its faces, their texture coordinates and each
    /// face's pieces.
    #[allow(clippy::type_complexity)]
    fn smoothed(&mut self, attrs: &OMap<LVal>, pts: &[f64], idx: &[f64], counts: &[f64], polys: &[Vec<f64>], uv_all: Option<&[Vec<f64>]>) -> Option<(Vec<Vec<f64>>, Option<Vec<Vec<f64>>>, Vec<Vec<usize>>)> {
        if !is_str(attrs.get("subdivisionScheme"), "catmullClark") {
            return None;
        }
        let n = pts.len() / 3;
        let mut of: Vec<usize> = Vec::new();
        let mut faces: Vec<Vec<usize>> = Vec::new();
        let mut at = 0.0;
        for (f, &c) in counts.iter().enumerate() {
            let start = at;
            at += c;
            if polys[f].is_empty() || c.fract() != 0.0 {
                continue;
            }
            let ring: Option<Vec<usize>> = (0..c as usize)
                .map(|k| js::at(idx, start + k as f64).filter(|v| v.fract() == 0.0 && *v >= 0.0 && *v < n as f64).map(|v| v as usize))
                .collect();
            let Some(ring) = ring else { continue };
            of.push(f);
            faces.push(ring);
        }
        if faces.is_empty() {
            return None;
        }
        let sides: usize = faces.iter().map(|f| f.len()).sum();
        let levels = smooth_levels(sides as f64, 2.0, self.room);
        if levels == 0.0 {
            self.skip("smooth mesh kept as its cage");
            return None;
        }
        self.room -= sides as f64 * 4f64.powf(levels - 1.0);
        let (creases, corners) = sharp_runs(
            &nums(attrs.get("creaseIndices")),
            &nums(attrs.get("creaseLengths")),
            &nums(attrs.get("creaseSharpnesses")),
            &nums(attrs.get("cornerIndices")),
            &nums(attrs.get("cornerSharpnesses")),
        );
        let mesh = Mesh {
            points: (0..n).map(|i| [pts[3 * i], pts[3 * i + 1], pts[3 * i + 2]]).collect(),
            faces,
            creases,
            corners,
            keep_corners: !is_str(attrs.get("interpolateBoundary"), "edgeOnly"),
            uvs: uv_all.map(|u| of.iter().map(|&f| u[f].clone()).collect()),
            from: Vec::new(),
        };
        let fine = subdivide(&mesh, levels);
        let mut pieces: Vec<Vec<usize>> = vec![Vec::new(); counts.len()];
        for k in 0..fine.faces.len() {
            pieces[of[fine.from[k]]].push(k);
        }
        let polys = fine.faces.iter().map(|f| f.iter().flat_map(|&v| fine.points[v]).collect()).collect();
        Some((polys, fine.uvs, pieces))
    }

    /// A Mesh's faces, with each GeomSubset bound to a material of its own as a part of its own.
    fn mesh(&mut self, body: usize, attrs: &OMap<LVal>, m: &Mat, bound: Option<&str>, g: &str) -> R<()> {
        let pts = nums(attrs.get("points"));
        let counts = nums(attrs.get("faceVertexCounts"));
        let idx = nums(attrs.get("faceVertexIndices"));
        let mut polys: Vec<Vec<f64>> = Vec::with_capacity(counts.len().min(idx.len() + 1));
        let mut at = 0.0f64;
        for &c in &counts {
            let mut f: Vec<f64> = Vec::new();
            let mut valid = true;
            let mut k = 0.0f64;
            while k < c {
                let v = js::at(&idx, at + k);
                match v {
                    None => {
                        valid = false;
                        break;
                    }
                    Some(v) => {
                        for d in 0..3 {
                            match js::at(&pts, v * 3.0 + d as f64) {
                                Some(x) => f.push(x),
                                None => {
                                    valid = false;
                                }
                            }
                        }
                        if !valid {
                            break;
                        }
                    }
                }
                k += 1.0;
            }
            at += c;
            let poly = if c >= 3.0 && valid && f.iter().all(|x| x.is_finite()) { f } else { Vec::new() };
            polys.push(poly);
        }
        let geom_bind = nums(attrs.get("primvars:skel:geomBindTransform"));
        let mm = if geom_bind.len() == 16 {
            let mut g16 = [0.0; 16];
            g16.copy_from_slice(&geom_bind);
            mul(m, &g16)
        } else {
            *m
        };
        let flip = is_str(attrs.get("orientation"), "leftHanded");
        let mut uv_all = face_uvs(attrs, &counts, &idx);
        // a subdivision surface comes in smoothed; a face's pieces stand for it from here on
        let mut pieces: Option<Vec<Vec<usize>>> = None;
        if let Some((fine, uvs, of)) = self.smoothed(attrs, &pts, &idx, &counts, &polys, uv_all.as_deref()) {
            polys = fine;
            uv_all = uvs;
            pieces = Some(of);
        }
        let colour = display_colour(attrs);
        let mut taken: HashSet<usize> = HashSet::new();
        let children = self.arena.prims[body].children.clone();
        for s in children {
            let sp = self.arena.prims[s].clone();
            if sp.ty != "GeomSubset" || !is_str(sp.attrs.get("familyName"), "materialBind") {
                continue;
            }
            let sub = path_of(sp.attrs.get("material:binding"));
            let named = nums(sp.attrs.get("indices"));
            let wanted: Vec<f64> = match &pieces {
                Some(p) => named.iter().filter_map(|&i| js::index_of(i, p.len())).flat_map(|k| p[k].iter().map(|&n| n as f64)).collect(),
                None => named,
            };
            let ids: Vec<usize> = wanted
                .iter()
                .filter_map(|&i| js::index_of(i, polys.len()).filter(|&k| !polys[k].is_empty() && !taken.contains(&k)))
                .collect();
            for &i in &ids {
                taken.insert(i);
            }
            let surface = self.surface_of(match &sub {
                Some(s) => Some(s.as_str()),
                None => bound,
            })?;
            let part_polys: Vec<Vec<f64>> = ids.iter().map(|&i| polys[i].clone()).collect();
            let part_uvs = uv_all.as_ref().map(|u| ids.iter().map(|&i| u[i].clone()).collect());
            let name = format!("{}_{}", self.arena.prims[body].name, sp.name);
            self.add_part(name, part_polys, &mm, &surface, colour, g, flip, part_uvs);
        }
        let rest: Vec<usize> = (0..polys.len()).filter(|&i| !polys[i].is_empty() && !taken.contains(&i)).collect();
        let surface = self.surface_of(bound)?;
        let rest_polys: Vec<Vec<f64>> = rest.iter().map(|&i| polys[i].clone()).collect();
        let rest_uvs = uv_all.as_ref().map(|u| rest.iter().map(|&i| u[i].clone()).collect());
        let name = self.arena.prims[body].name.clone();
        self.add_part(name, rest_polys, &mm, &surface, colour, g, flip, rest_uvs);
        Ok(())
    }
}

fn pairs_of(v: Option<&LVal>) -> Vec<(String, String)> {
    let mut out = Vec::new();
    if let Some(LVal::List(items)) = v {
        for x in items {
            if let LVal::List(pair) = x {
                if let (Some(LVal::Str(a)), Some(LVal::Str(b))) = (pair.first(), pair.get(1)) {
                    out.push((a.clone(), b.clone()));
                }
            }
        }
    }
    out
}

/// A reference or payload value as (asset, path) pairs, lists flattened.
fn refs_of(v: &LVal, out: &mut Vec<(Option<String>, Option<String>)>) {
    match v {
        LVal::List(items) => {
            for x in items {
                refs_of(x, out);
            }
        }
        LVal::Asset(a) if !a.is_empty() => out.push((Some(a.clone()), None)),
        LVal::Path(p) if !p.is_empty() => out.push((None, Some(p.clone()))),
        LVal::AssetPath(a, p) => {
            let asset = if a.is_empty() { None } else { Some(a.clone()) };
            let path = if p.is_empty() { None } else { Some(p.clone()) };
            if asset.is_some() || path.is_some() {
                out.push((asset, path));
            }
        }
        _ => {}
    }
}

/// Each corner's (u, v) of a mesh's primvars:st, per face, as flat pairs, or None when the mesh has none.
fn face_uvs(attrs: &OMap<LVal>, counts: &[f64], face_vertices: &[f64]) -> Option<Vec<Vec<f64>>> {
    let values = nums(attrs.get("primvars:st"));
    if values.len() < 2 {
        return None;
    }
    let count = values.len() as f64 / 2.0;
    let points = nums(attrs.get("points")).len() as f64 / 3.0;
    let mode: String = match attrs.get("primvars:st#interpolation") {
        Some(LVal::Str(s)) => s.clone(),
        _ => {
            if count == face_vertices.len() as f64 {
                "faceVarying".into()
            } else if count == points {
                "vertex".into()
            } else if count == counts.len() as f64 {
                "uniform".into()
            } else if count == 1.0 {
                "constant".into()
            } else {
                return None;
            }
        }
    };
    let indices: Option<Vec<f64>> = if attrs.has("primvars:st:indices") { Some(nums(attrs.get("primvars:st:indices"))) } else { None };
    let mut out: Vec<Vec<f64>> = Vec::new();
    let mut corner = 0.0f64;
    for (f, &cnt) in counts.iter().enumerate() {
        let mut uv: Vec<f64> = Vec::new();
        let mut j = 0.0f64;
        while j < cnt {
            let domain: Option<f64> = if mode == "faceVarying" {
                Some(corner + j)
            } else if mode == "vertex" {
                js::at(face_vertices, corner + j)
            } else if mode == "uniform" {
                Some(f as f64)
            } else {
                Some(0.0)
            };
            let at: Option<f64> = match (&indices, domain) {
                (Some(ix), Some(d)) => js::at(ix, d),
                (Some(_), None) => None,
                (None, d) => d,
            };
            let at = at?;
            let a = js::at(&values, at * 2.0)?;
            let b = js::at(&values, at * 2.0 + 1.0)?;
            if !a.is_finite() || !b.is_finite() {
                return None;
            }
            uv.push(a);
            uv.push(b);
            j += 1.0;
        }
        out.push(uv);
        corner += cnt;
    }
    Some(out)
}

/// The scene of a layer: its prims walked from the default prim (or the roots), and the UsdFile's value.
pub fn scene_of(arena: Arena, meta: &OMap<LVal>, prims: &[usize], asset: Option<AssetFn<'_>>) -> R<Value> {
    let mpu = match meta.get("metersPerUnit") {
        Some(LVal::Num(x)) if *x > 0.0 => *x,
        _ => 0.01,
    };
    let mut scene = Scene::new(arena, asset, mpu);
    let index = index_prims(&scene.arena, prims)?;
    scene.by_path = Rc::new(vec![Rc::new(index)]);
    let default_prim = match meta.get("defaultPrim") {
        Some(LVal::Str(s)) => Some(format!("/{}", s)),
        _ => None,
    };
    let roots: Vec<usize> = match default_prim.as_ref().and_then(|d| scene.by(d)) {
        Some(p) => vec![p],
        None => prims.to_vec(),
    };
    for p in roots {
        let path = format!("/{}", scene.arena.prims[p].name);
        scene.walk(p, &path, &identity(), None, "", 0, &[])?;
    }

    let mut layer_props: Vec<Value> = Vec::new();
    for k in ["startTimeCode", "endTimeCode", "timeCodesPerSecond", "doc", "documentation", "comment"] {
        dict_props(meta.get(k), k, &mut layer_props);
    }
    dict_props(meta.get("customLayerData"), "customLayerData", &mut layer_props);
    if let Some(LVal::List(subs)) = meta.get("subLayers") {
        for _ in 0..subs.len() {
            scene.skip("sublayer");
        }
    }

    let top = scene.stack.pop().unwrap_or_default();
    let has_tree = !scene.symbols.is_empty() || !top.lines.is_empty() || !top.points.is_empty() || !top.instances.is_empty();
    let mut out: Vec<(rodeo_format::Key, Value)> = Vec::new();
    let mut tree_part: Option<Value> = None;
    let mut parts = Vec::new();
    if has_tree {
        let node = tree::tree_top(top.parts.clone(), top.instances.clone(), Vec::new());
        let mut topv: Vec<(rodeo_format::Key, Value)> = match node {
            Value::Obj(o) => o,
            _ => Vec::new(),
        };
        if !top.lines.is_empty() {
            topv.push(("lines".into(), Value::Arr(top.lines.clone())));
        }
        if !top.points.is_empty() {
            topv.push(("points".into(), Value::Arr(top.points.clone())));
        }
        tree_part = Some(Value::Obj(vec![("symbols".into(), Value::Arr(scene.symbols.clone())), ("top".into(), Value::Obj(topv))]));
    } else {
        parts = top.parts.clone();
    }
    out.push(("parts".into(), Value::Arr(if has_tree { Vec::new() } else { parts })));
    if let Some(t) = tree_part {
        out.push(("tree".into(), t));
    }
    let skipped: Vec<(rodeo_format::Key, Value)> = scene.skipped.items.iter().map(|(k, v)| (k.clone().into(), Value::Num(*v))).collect();
    out.push(("skipped".into(), Value::Obj(skipped)));
    out.push(("metersPerUnit".into(), Value::Num(mpu)));
    let up = if matches!(meta.get("upAxis"), Some(LVal::Str(s)) if s == "Z") { "Z" } else { "Y" };
    out.push(("upAxis".into(), Value::Str(up.into())));
    if !scene.textures.is_empty() {
        out.push(("textures".into(), Value::Arr(scene.textures.clone())));
    }
    if !scene.lights.is_empty() {
        out.push(("lights".into(), Value::Arr(scene.lights.clone())));
    }
    if !scene.tags.is_empty() {
        out.push(("tags".into(), Value::Arr(scene.tags.clone())));
    }
    if !layer_props.is_empty() {
        out.push(("layerSets".into(), Value::Obj(vec![("USD layer".into(), Value::Arr(layer_props))])));
    }
    if !scene.missing.is_empty() {
        out.push(("missingFiles".into(), Value::Arr(scene.missing.iter().map(|m| Value::Str(m.clone())).collect())));
    }
    Ok(Value::Obj(out))
}
