//! model3d.ts's build of the 3D model (slice 9d), in Rust, step for step, from the pieces of it that take no drawing
//! object but numbers and the held drawing's records: the corners of a triangle soup, a face's opacity, the creases of a
//! mesh, a part drawn simpler where it is placed many times (forRepeat), and how often each symbol definition is placed
//! (placementsOf, over a held drawing). The walk (walkChildren, emit) and buildModel3d still need the Model's attributes,
//! resources, colours and design-layer viewports, which are not ported yet (see the vwx ledger's Rust row).
//!
//! Probe operations (the input is an array, its items the arguments in order):
//!   947  minusOf(p, q)                                model3d.ts  -> [x,y,z] (number[])
//!   948  dotOf(p, q)                                  model3d.ts  -> number
//!   949  crossOf(p, q)                                 model3d.ts  -> [x,y,z] (number[])
//!   950  lowerCornerOf(tris)                          model3d.ts  -> [x,y,z] (number[])
//!   951  upperCornerOf(tris)                          model3d.ts  -> [x,y,z] (number[])
//!   952  opacityOf(fillOpacity | null, shadeOpacity)  model3d.ts  -> number
//!   953  creases(points, triangles)                   model3d.ts  -> Float64Array
//!   954  forRepeat(g, repeat, raw)                    model3d.ts  -> BodyGeometry
//!   955  placementsOf(heldId)                         model3d.ts  -> [definitionRecordIndex, count][] (insertion order)

use std::collections::HashMap;

/// The walk and the build of a held drawing (ops 940, 962 to 966; see model3d_walk.rs). Its file sits beside this one.
#[path = "model3d_walk.rs"]
pub mod model3d_walk;

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};

use crate::decimate::simplify_mesh;
use crate::dview;
use crate::held_doc::with_records;
use crate::model3d_faces::{cross, dot, minus, Vec3};

type R<T> = Result<T, String>;

/// REPEAT_BUDGET: the most triangles one part takes over all its placements before it is drawn simpler
pub const REPEAT_BUDGET: f64 = 2_000_000.0;
/// REPEAT_FLOOR: the fewest triangles a simpler part keeps
pub const REPEAT_FLOOR: f64 = 48.0;
/// MAX_SYMBOL_DEPTH: how deep symbol definitions nest when they are counted
pub const MAX_SYMBOL_DEPTH: f64 = 12.0;
/// SYMBOL_INSTANCE and SYMBOL_DEFINITION record types
const SYMBOL_INSTANCE: u8 = 15;
const SYMBOL_DEFINITION: u8 = 16;

/// SIMPLER_CREASE: where the triangles each side of an edge turn more than this (cos 40 degrees), it is drawn.
fn simpler_crease() -> f64 {
    js::cos((40.0 * std::f64::consts::PI) / 180.0)
}

/// `Math.hypot(nx, ny, nz) || 1`: the divisor of a normal, where the length is 0 or NaN it is 1.
fn or_one(x: f64) -> f64 {
    if x == 0.0 || x.is_nan() {
        1.0
    } else {
        x
    }
}

/// `arr[i]` for a number index, NaN where JavaScript gives undefined (a read of a number array past its end).
fn at_or_nan(a: &[f64], i: f64) -> f64 {
    js::at(a, i).unwrap_or(f64::NAN)
}

/// Math.min / Math.max over a list of points: the lower or upper corner of a triangle soup (lowerCornerOf, upperCornerOf).
pub fn lower_corner(tris: &[f64]) -> [f64; 3] {
    let mut lo = [f64::INFINITY; 3];
    let mut i = 0usize;
    while i + 2 < tris.len() {
        lo[0] = js::min(lo[0], tris[i]);
        lo[1] = js::min(lo[1], tris[i + 1]);
        lo[2] = js::min(lo[2], tris[i + 2]);
        i += 3;
    }
    lo
}

pub fn upper_corner(tris: &[f64]) -> [f64; 3] {
    let mut hi = [f64::NEG_INFINITY; 3];
    let mut i = 0usize;
    while i + 2 < tris.len() {
        hi[0] = js::max(hi[0], tris[i]);
        hi[1] = js::max(hi[1], tris[i + 1]);
        hi[2] = js::max(hi[2], tris[i + 2]);
        i += 3;
    }
    hi
}

/// opacityOf(a, shade): a face's fill opacity (a's fillOpacity over 100, clamped to 0..1; 1 with no attributes), lowered
/// to its texture's opacity where that is lower. `fill_opacity` is None when the attributes are null; `shade` None when
/// the texture has no opacity (undefined).
pub fn opacity_of(fill_opacity: Option<f64>, shade: Option<f64>) -> f64 {
    let fill = match fill_opacity {
        Some(f) => js::max(0.0, js::min(1.0, f / 100.0)),
        None => 1.0,
    };
    match shade {
        Some(o) => js::min(fill, o),
        None => fill,
    }
}

/// The map key of a point: its three coordinates as a Map keys them (js::map_key). Points are whole triangles' corners,
/// so a corner index is always in range (simplifyMesh and the bodies give whole triangles).
fn point_key(points: &[f64], v: f64) -> [u64; 3] {
    [
        js::map_key(at_or_nan(points, 3.0 * v)),
        js::map_key(at_or_nan(points, 3.0 * v + 1.0)),
        js::map_key(at_or_nan(points, 3.0 * v + 2.0)),
    ]
}

/// creases(points, triangles): the edges of a mesh that are open, or where it turns more than 40 degrees, as pairs of
/// points (six numbers an edge). An edge is one pair of points whatever the vertices' numbers; the triangles are
/// whole (three corners each), as simplifyMesh and the bodies give them.
pub fn creases(points: &[f64], triangles: &[f64]) -> R<Vec<f64>> {
    if triangles.len() % 3 != 0 {
        return Err(to_typescript("creases of a list of corners that is not whole triangles"));
    }
    let crease_cos = simpler_crease();
    let mut normals: Vec<Vec3> = Vec::with_capacity(triangles.len() / 3);
    // sides in the order they are first set (a Map's order), each with the first corners it was set with and its triangles
    let mut sides: Vec<(f64, f64, Vec<usize>)> = Vec::new();
    let mut index: HashMap<([u64; 3], [u64; 3]), usize> = HashMap::new();
    for t in 0..triangles.len() / 3 {
        let (a, b, c) = (triangles[3 * t], triangles[3 * t + 1], triangles[3 * t + 2]);
        let pa = [0, 1, 2].map(|k| at_or_nan(points, 3.0 * a + k as f64));
        let pb = [0, 1, 2].map(|k| at_or_nan(points, 3.0 * b + k as f64));
        let pc = [0, 1, 2].map(|k| at_or_nan(points, 3.0 * c + k as f64));
        let u = minus(pb, pa);
        let w = minus(pc, pa);
        let n = cross(u, w);
        let len = or_one(js::hypot3(n[0], n[1], n[2]));
        normals.push([n[0] / len, n[1] / len, n[2] / len]);
        for (p, q) in [(a, b), (b, c), (c, a)] {
            let (kp, kq) = (point_key(points, p), point_key(points, q));
            let key = if kp <= kq { (kp, kq) } else { (kq, kp) };
            match index.get(&key) {
                Some(&i) => sides[i].2.push(t),
                None => {
                    index.insert(key, sides.len());
                    sides.push((p, q, vec![t]));
                }
            }
        }
    }
    let mut out: Vec<f64> = Vec::new();
    for (a, b, tris) in &sides {
        if tris.len() == 2 {
            let (n0, n1) = (normals[tris[0]], normals[tris[1]]);
            if dot(n0, n1) > crease_cos {
                continue;
            }
        }
        for v in [*a, *b] {
            out.push(at_or_nan(points, 3.0 * v));
            out.push(at_or_nan(points, 3.0 * v + 1.0));
            out.push(at_or_nan(points, 3.0 * v + 2.0));
        }
    }
    Ok(out)
}

/// A BodyGeometry as the build reads it: its triangles and edges (flat numbers), its texture and part, its clamp and its
/// uvs (2 numbers a corner, when it has them).
#[derive(Clone)]
pub struct Geo {
    pub triangles: Vec<f64>,
    pub edges: Vec<f64>,
    pub texture: Option<f64>,
    pub texture_part: Option<f64>,
    pub texture_clamp: Option<Value>,
    pub uvs: Option<Vec<f64>>,
}

impl Geo {
    /// The object in the TypeScript's key order (triangles, edges, texture, texturePart, textureClamp, uvs).
    pub fn to_value(&self) -> Value {
        let mut o = Obj::new().set("triangles", Value::F64s(self.triangles.clone())).set("edges", Value::F64s(self.edges.clone()));
        o = o.set_opt("texture", self.texture);
        o = o.set_opt("texturePart", self.texture_part);
        if let Some(c) = &self.texture_clamp {
            o = o.set("textureClamp", c.clone());
        }
        if let Some(u) = &self.uvs {
            o = o.set("uvs", Value::F64s(u.clone()));
        }
        o.into()
    }
}

/// forRepeat(ctx, g, owner): `g` as drawn where it is placed `repeat` times: itself, or the simpler mesh (simplifyMesh to
/// the triangles the budget keeps, its outline the creases of what is left) when that would take too many triangles.
/// `raw`: the context collects triangles at full precision (ctx.raw), which never simplifies.
pub fn for_repeat(g: &Geo, repeat: f64, raw: bool) -> R<Geo> {
    if g.triangles.len() % 9 != 0 {
        return Err(to_typescript("a body whose triangles are not whole"));
    }
    let n = (g.triangles.len() / 9) as f64;
    if raw || repeat <= 1.0 || n <= REPEAT_FLOOR || n * repeat <= REPEAT_BUDGET {
        return Ok(g.clone());
    }
    let keep = js::max(REPEAT_FLOOR, (REPEAT_BUDGET / repeat).floor());
    let corners = n * 3.0;
    let uvs = match &g.uvs {
        Some(u) if (u.len() as f64) == corners * 2.0 => Some(u.as_slice()),
        _ => None,
    };
    let ntri = corners as usize;
    let tri_ids: Vec<f64> = (0..ntri).map(|i| i as f64).collect();
    let parts = vec![0.0f64; n as usize];
    let s = simplify_mesh(&g.triangles, uvs.map(|u| (u, 2usize)), &tri_ids, &parts, keep / n)?;
    let mut triangles = vec![0.0f64; s.triangles.len() * 3];
    for (i, &v) in s.triangles.iter().enumerate() {
        for k in 0..3 {
            triangles[3 * i + k] = js::at(&s.points, 3.0 * v + k as f64).unwrap_or(0.0);
        }
    }
    // a part of a split object has its edges only where the first piece does: those are not redrawn per piece
    let edges = if g.texture_part.is_some() && g.edges.is_empty() { Vec::new() } else { creases(&s.points, &s.triangles)? };
    let out_uvs = uvs.map(|_| {
        let mut u = Vec::with_capacity(s.triangles.len() * 2);
        for &v in &s.triangles {
            u.push(at_or_nan(&s.carried, 2.0 * v));
            u.push(at_or_nan(&s.carried, 2.0 * v + 1.0));
        }
        u
    });
    Ok(Geo { triangles, edges, texture: g.texture, texture_part: g.texture_part, texture_clamp: g.texture_clamp.clone(), uvs: out_uvs })
}

/// placementsOf(doc): how many times each symbol definition of the held drawing is placed. An instance inside a
/// definition counts once for each time that one is placed; a definition that holds itself counts once. Returns the
/// definitions' record indexes with their counts, in the Map's order (see below).
pub fn placements_of(recs: &[&[u8]], parents: &[i32]) -> R<Vec<(usize, f64)>> {
    // doc.symbols: the definition of each name index (the last one set under it wins)
    let mut symbols: HashMap<u16, usize> = HashMap::new();
    for (i, d) in recs.iter().enumerate() {
        if d[0x19] == SYMBOL_DEFINITION {
            symbols.insert(dview::u16(d, 0x1a)?, i);
        }
    }
    // uses: each definition with the holding definition (None for none) of each instance placed
    let mut order: Vec<usize> = Vec::new();
    let mut uses: HashMap<usize, Vec<Option<usize>>> = HashMap::new();
    for (i, d) in recs.iter().enumerate() {
        if d[0x19] != SYMBOL_INSTANCE {
            continue;
        }
        let Some(&def) = symbols.get(&dview::u16(d, 0x8e)?) else { continue };
        // the record's holder that is a definition (None when there is none)
        let mut p: Option<usize> = match parents[i] {
            x if x >= 0 => Some(x as usize),
            _ => None,
        };
        while let Some(q) = p {
            if recs[q][0x19] == SYMBOL_DEFINITION {
                break;
            }
            p = match parents[q] {
                x if x >= 0 => Some(x as usize),
                _ => None,
            };
        }
        match uses.get_mut(&def) {
            Some(list) => list.push(p),
            None => {
                order.push(def);
                uses.insert(def, vec![p]);
            }
        }
    }
    // the Map placementsOf returns: every definition counted, the holders the walk reaches included, in the order
    // each was first set
    let mut out = Counts::default();
    for &def in &order {
        count_placements(def, 0.0, &uses, &mut out);
    }
    Ok(out.order.iter().map(|&def| (def, out.at[&def])).collect())
}

/// A Map from a definition's record index to its count, iterated in the order each key was first set (a JavaScript Map).
#[derive(Default)]
struct Counts {
    order: Vec<usize>,
    at: HashMap<usize, f64>,
}

impl Counts {
    fn get(&self, k: usize) -> Option<f64> {
        self.at.get(&k).copied()
    }
    fn set(&mut self, k: usize, v: f64) {
        if self.at.insert(k, v).is_none() {
            self.order.push(k);
        }
    }
}

fn count_placements(def: usize, depth: f64, uses: &HashMap<usize, Vec<Option<usize>>>, out: &mut Counts) -> f64 {
    if let Some(known) = out.get(def) {
        return known;
    }
    // a definition that holds itself counts once
    out.set(def, 1.0);
    let mut n = 0.0;
    if let Some(list) = uses.get(&def) {
        for p in list {
            n += match p {
                Some(p) if depth < MAX_SYMBOL_DEPTH => count_placements(*p, depth + 1.0, uses, out),
                _ => 1.0,
            };
        }
    }
    let total = js::max(1.0, n);
    out.set(def, total);
    total
}

fn nums(v: &Value, what: &str) -> R<Vec<f64>> {
    v.nums().ok_or_else(|| format!("{what} is not numbers"))
}

fn vec3(v: &Value) -> R<Vec3> {
    let n = nums(v, "a point")?;
    if n.len() != 3 {
        return Err("a point is 3 numbers".into());
    }
    Ok([n[0], n[1], n[2]])
}

fn geo_in(v: &Value) -> R<Geo> {
    let triangles = nums(v.get("triangles"), "triangles")?;
    let edges = nums(v.get("edges"), "edges")?;
    let texture = match v.get("texture") {
        Value::Undefined => None,
        t => Some(t.as_f64().ok_or("texture is not a number")?),
    };
    let texture_part = match v.get("texturePart") {
        Value::Undefined => None,
        t => Some(t.as_f64().ok_or("texturePart is not a number")?),
    };
    let texture_clamp = match v.get("textureClamp") {
        Value::Undefined => None,
        c => Some(c.clone()),
    };
    let uvs = match v.get("uvs") {
        Value::Undefined => None,
        u => Some(nums(u, "uvs")?),
    };
    Ok(Geo { triangles, edges, texture, texture_part, texture_clamp, uvs })
}

/// The module's probe operations 947 to 955 (lib.rs dispatches 940 to 999 here).
pub fn call(op: u32, input: &Value) -> R<Value> {
    let a = |i: usize| input.at(i);
    if (940..=946).contains(&op) || (962..=966).contains(&op) {
        return model3d_walk::call(op, input);
    }
    if (956..=969).contains(&op) {
        return crate::model_doc::call(op, input);
    }
    Ok(match op {
        947 => Value::Nums(minus(vec3(a(0))?, vec3(a(1))?).to_vec()),
        948 => Value::Num(dot(vec3(a(0))?, vec3(a(1))?)),
        949 => Value::Nums(cross(vec3(a(0))?, vec3(a(1))?).to_vec()),
        950 => Value::Nums(lower_corner(&nums(a(0), "tris")?).to_vec()),
        951 => Value::Nums(upper_corner(&nums(a(0), "tris")?).to_vec()),
        952 => {
            let fill = match a(0) {
                Value::Null => None,
                v => Some(v.as_f64().ok_or("fillOpacity is not a number")?),
            };
            let shade = match a(1) {
                Value::Undefined => None,
                v => Some(v.as_f64().ok_or("shade opacity is not a number")?),
            };
            Value::Num(opacity_of(fill, shade))
        }
        953 => Value::F64s(creases(&nums(a(0), "points")?, &nums(a(1), "triangles")?)?),
        954 => {
            let g = geo_in(a(0))?;
            let repeat = a(1).as_f64().ok_or("repeat is not a number")?;
            let raw = a(2).as_bool().unwrap_or(false);
            for_repeat(&g, repeat, raw)?.to_value()
        }
        955 => {
            let id = a(0).as_f64().ok_or("the held id is not a number")?;
            let pairs = with_records(id, |recs, parents| placements_of(recs, parents))?;
            Value::Arr(pairs.into_iter().map(|(d, n)| Value::Nums(vec![d as f64, n])).collect())
        }
        _ => return Err(format!("no build operation {op}")),
    })
}
