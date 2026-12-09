//! c4dPrimitives.ts: Cinema 4D's parametric primitives (cube, sphere, cylinder, cone, torus, plane), each built from its
//! parameter container, and the object frames they sit under. The tessellation is Rodeo's own, as the TypeScript's is.
//! Maths that JavaScript runs as Math functions goes through rodeo_format::js, so the numbers are the TypeScript's.

use crate::walk::{Item, Walk};
use rodeo_format::js;
use std::collections::HashMap;
use std::f64::consts::PI;

pub type V3 = [f64; 3];
pub type Tri = [V3; 3];

/// An object's own frame: position, scale and rotation (heading, pitch, bank in radians).
#[derive(Clone, Copy, Debug)]
pub struct Frame {
    pub position: V3,
    pub scale: V3,
    pub rotation: V3,
}

/// A parameter's value: a number (an INT32 or a REAL) or a vector.
#[derive(Clone, Copy, Debug)]
pub enum Param {
    Num(f64),
    Vec3(V3),
}

/// The parameter values a primitive's container holds, by parameter id (read by key only, never iterated).
pub type Params = HashMap<i32, Param>;

/// C4dPrimitive: the object record's kind, name and offset, its wrapper's offset, its frame, its parameters and the
/// frames it sits under (nearest parent first).
pub struct Primitive {
    pub kind: &'static str,
    pub name: String,
    pub at: usize,
    pub wrapper: usize,
    pub frame: Frame,
    pub params: Params,
    pub parents: Vec<Frame>,
}

/// What the walk of the primitives found: the primitive objects, and the other objects left out by their label, in
/// the order first met.
pub struct Found {
    pub objects: Vec<Primitive>,
    pub other: Vec<(String, usize)>,
}

const SILENT: [i32; 2] = [5140, 5153];

fn primitive_kind(t: i32) -> Option<&'static str> {
    Some(match t {
        5159 => "Cube",
        5160 => "Sphere",
        5162 => "Cone",
        5163 => "Torus",
        5168 => "Plane",
        5170 => "Cylinder",
        _ => return None,
    })
}

/// The name of another object type, as the import says it leaves it out (OTHER_TYPES, else "object of type N").
fn other_label(t: i32) -> String {
    let name = match t {
        5101 => "spline",
        5102 => "light",
        5103 => "camera",
        5104 => "floor",
        5105 => "sky",
        5106 => "environment",
        5107 => "loft",
        5108 => "FFD deformer",
        5109 => "particle emitter",
        5116 => "extrude",
        5117 => "lathe",
        5118 => "sweep",
        5121 => "foreground",
        5122 => "background",
        5125 => "metaball",
        5126 => "instance",
        5128 => "bend deformer",
        5129 => "bulge deformer",
        5131 => "shear deformer",
        5133 => "taper deformer",
        5134 => "twist deformer",
        5142 => "symmetry",
        5143 => "wrap deformer",
        5150 => "array",
        5161 => "platonic",
        5164 => "disc",
        5165 => "tube",
        5166 => "figure",
        5167 => "pyramid",
        5169 => "landscape",
        5171 => "capsule",
        5172 => "oil tank",
        5173 => "relief",
        1001002 => "atom array",
        1007455 => "subdivision surface",
        1010865 => "boole",
        1011010 => "connector",
        1017305 => "hair",
        _ => return format!("object of type {t}"),
    };
    name.to_string()
}

/// primitiveParams(): the key, type and value of each parameter in a node's subtree (later ones overwrite).
fn params_visit(w: &Walk, n: usize, out: &mut Params) {
    if w.nodes[n].id == 132 {
        let it = &w.nodes[n].items;
        if it.len() >= 3 {
            for k in 0..it.len() - 2 {
                if let Item::I32 { value: key, .. } = it[k] {
                    match (&it[k + 1], &it[k + 2]) {
                        (Item::I32 { value: 15, .. }, Item::I32 { value, .. }) => {
                            out.insert(key, Param::Num(*value as f64));
                        }
                        (Item::I32 { value: 19, .. }, Item::F64 { value, .. }) => {
                            out.insert(key, Param::Num(*value));
                        }
                        (Item::I32 { value: 23, .. }, Item::Vec3 { value, .. }) => {
                            out.insert(key, Param::Vec3(*value));
                        }
                        _ => {}
                    }
                }
            }
        }
    }
    for &c in w.kids(n) {
        params_visit(w, c, out);
    }
}

fn primitive_params(w: &Walk, n: usize) -> Params {
    let mut out = HashMap::new();
    params_visit(w, n, &mut out);
    out
}

/// wrapperFrame(): the frame of an object wrapper (its transform block), or None when it has none.
fn wrapper_frame(w: &Walk, n: usize) -> Option<Frame> {
    let transform = w.kids(n).iter().copied().find(|&c| w.nodes[c].id == 110052 && w.nodes[c].items.iter().any(|x| matches!(x, Item::Vec3 { .. })))?;
    let vecs: Vec<V3> = w.nodes[transform]
        .items
        .iter()
        .filter_map(|x| match x {
            Item::Vec3 { value, .. } => Some(*value),
            _ => None,
        })
        .collect();
    Some(Frame {
        position: vecs.first().copied().unwrap_or([0.0, 0.0, 0.0]),
        scale: vecs.get(1).copied().unwrap_or([1.0, 1.0, 1.0]),
        rotation: vecs.get(2).copied().unwrap_or([0.0, 0.0, 0.0]),
    })
}

fn bump(list: &mut Vec<(String, usize)>, label: String) {
    match list.iter_mut().find(|(k, _)| *k == label) {
        Some(entry) => entry.1 += 1,
        None => list.push((label, 1)),
    }
}

fn visit(w: &Walk, n: usize, ancestors: &[Frame], out: &mut Found) {
    let mut extended: Option<Vec<Frame>> = None;
    if w.nodes[n].id == 5154 {
        let record = w.kids(n).iter().copied().find(|&c| w.nodes[c].id == 110064);
        let frame = wrapper_frame(w, n);
        // the record's first item, when it is an INT32 (the object's type)
        let ty: Option<i32> = record.and_then(|r| match w.nodes[r].items.first() {
            Some(Item::I32 { value, .. }) => Some(*value),
            _ => None,
        });
        if let (Some(r), Some(t)) = (record, ty) {
            let kind = primitive_kind(t);
            match (kind, frame) {
                (Some(kind), Some(f)) => {
                    let name = w.first_str(r).map(str::to_string).unwrap_or_else(|| kind.to_string());
                    out.objects.push(Primitive {
                        kind,
                        name,
                        at: w.nodes[r].at,
                        wrapper: w.nodes[n].at,
                        frame: f,
                        params: primitive_params(w, n),
                        parents: ancestors.iter().rev().copied().collect(),
                    });
                }
                (None, _) if t != 5100 && !SILENT.contains(&t) => bump(&mut out.other, other_label(t)),
                _ => {}
            }
        }
        // only a Null (5140) passes its frame on: a cloner, effector or deformer does not place its children by its frame
        if let (Some(f), Some(5140)) = (frame, ty) {
            let mut next = ancestors.to_vec();
            next.push(f);
            extended = Some(next);
        }
    }
    let here: &[Frame] = match &extended {
        Some(v) => v,
        None => ancestors,
    };
    for &c in w.kids(n) {
        visit(w, c, here, out);
    }
}

/// c4dPrimitives(): the primitive objects of a walked scene and the other objects it leaves out.
pub fn primitives(w: &Walk) -> Found {
    let mut out = Found { objects: Vec::new(), other: Vec::new() };
    visit(w, w.root, &[], &mut out);
    out
}

fn num(p: &Params, id: i32, def: f64) -> f64 {
    match p.get(&id) {
        Some(Param::Num(v)) => *v,
        _ => def,
    }
}

fn flag(p: &Params, id: i32, def: bool) -> bool {
    match p.get(&id) {
        Some(Param::Num(v)) => *v != 0.0,
        _ => def,
    }
}

fn vec3(p: &Params, id: i32, def: V3) -> V3 {
    match p.get(&id) {
        Some(Param::Vec3(v)) => *v,
        _ => def,
    }
}

fn subs(n: f64, min: f64) -> f64 {
    js::max(min, js::round(n))
}

/// Quads of an (nu x nv) grid, each quad as two triangles. f maps (u, v) in [0,1] to a point.
fn grid(nu: f64, nv: f64, f: impl Fn(f64, f64) -> V3) -> Vec<Tri> {
    let mut out = Vec::new();
    for i in 0..(nu as usize) {
        for j in 0..(nv as usize) {
            let (fi, fj) = (i as f64, j as f64);
            let a = f(fi / nu, fj / nv);
            let b = f((fi + 1.0) / nu, fj / nv);
            let c = f((fi + 1.0) / nu, (fj + 1.0) / nv);
            let d = f(fi / nu, (fj + 1.0) / nv);
            out.push([a, b, c]);
            out.push([a, c, d]);
        }
    }
    out
}

fn fan(center: V3, ring: &[V3]) -> Vec<Tri> {
    (0..ring.len()).map(|k| [center, ring[k], ring[(k + 1) % ring.len()]]).collect()
}

/// boxTris(): a box of side lengths `len` centred on the origin, each face subdivided.
pub fn box_tris(len: V3, sub: V3) -> Vec<Tri> {
    let (hx, hy, hz) = (len[0] / 2.0, len[1] / 2.0, len[2] / 2.0);
    let l = [hx, hy, hz];
    // a face fixed on one axis at h, spanning the other two axes
    let face = |axis: usize, h: f64, nu: f64, nv: f64| -> Vec<Tri> {
        let others: Vec<usize> = (0..3).filter(|&a| a != axis).collect();
        let (o0, o1) = (others[0], others[1]);
        grid(nu, nv, |u, v| {
            let mut p: V3 = [0.0, 0.0, 0.0];
            p[axis] = h;
            p[o0] = -l[o0] + 2.0 * l[o0] * u;
            p[o1] = -l[o1] + 2.0 * l[o1] * v;
            p
        })
    };
    let mut faces = Vec::new();
    faces.extend(face(1, hy, sub[0], sub[2]));
    faces.extend(face(1, -hy, sub[0], sub[2]));
    faces.extend(face(0, hx, sub[1], sub[2]));
    faces.extend(face(0, -hx, sub[1], sub[2]));
    faces.extend(face(2, hz, sub[0], sub[1]));
    faces.extend(face(2, -hz, sub[0], sub[1]));
    faces
}

/// sphereTris(): a UV sphere: rings from pole to pole, segments around the Y axis.
pub fn sphere_tris(radius: f64, rings: f64, segments: f64) -> Vec<Tri> {
    grid(segments, rings, |u, v| {
        let theta = PI * v;
        let phi = 2.0 * PI * u;
        [radius * js::sin(theta) * js::cos(phi), radius * js::cos(theta), radius * js::sin(theta) * js::sin(phi)]
    })
}

/// frustumTris(): a cylinder or cone along Y from y = -h/2 to h/2 with a top and a bottom radius, optional caps.
pub fn frustum_tris(r_top: f64, r_bottom: f64, h: f64, segments: f64, height_segs: f64, caps: bool) -> Vec<Tri> {
    let mut out = grid(segments, height_segs, |u, v| {
        let phi = 2.0 * PI * u;
        let r = r_bottom + (r_top - r_bottom) * v;
        [r * js::cos(phi), h / 2.0 - h * v, r * js::sin(phi)]
    });
    if caps {
        let ring = |y: f64, r: f64| -> Vec<V3> {
            (0..(segments as usize))
                .map(|k| {
                    let phi = (2.0 * PI * k as f64) / segments;
                    [r * js::cos(phi), y, r * js::sin(phi)]
                })
                .collect()
        };
        if r_top > 0.0 {
            out.extend(fan([0.0, h / 2.0, 0.0], &ring(h / 2.0, r_top)));
        }
        if r_bottom > 0.0 {
            out.extend(fan([0.0, -h / 2.0, 0.0], &ring(-h / 2.0, r_bottom)));
        }
    }
    out
}

/// torusTris(): a torus lying in the XZ plane, major radius and tube radius.
pub fn torus_tris(major: f64, minor: f64, csub: f64, segments: f64) -> Vec<Tri> {
    grid(segments, csub, |u, v| {
        let phi = 2.0 * PI * u;
        let theta = 2.0 * PI * v;
        let ring = major + minor * js::cos(theta);
        [ring * js::cos(phi), minor * js::sin(theta), ring * js::sin(phi)]
    })
}

/// planeTris(): a rectangle in the XY plane centred on the origin.
pub fn plane_tris(w: f64, h: f64, sw: f64, sh: f64) -> Vec<Tri> {
    grid(sw, sh, |u, v| [-w / 2.0 + w * u, -h / 2.0 + h * v, 0.0])
}

/// primitiveTris(): the triangles of one primitive, in its own space (centred on its pivot), or None for a kind
/// with no shape.
pub fn primitive_tris(prim: &Primitive) -> Option<Vec<Tri>> {
    let p = &prim.params;
    Some(match prim.kind {
        "Cube" => {
            let len = vec3(p, 1100, [100.0, 100.0, 100.0]);
            box_tris(len, [subs(num(p, 1102, 1.0), 1.0), subs(num(p, 1103, 1.0), 1.0), subs(num(p, 1104, 1.0), 1.0)])
        }
        "Sphere" => {
            let seg = subs(num(p, 1111, 16.0), 2.0);
            sphere_tris(num(p, 1110, 100.0), seg, 2.0 * seg)
        }
        "Cylinder" => frustum_tris(
            num(p, 5000, 50.0),
            num(p, 5000, 50.0),
            num(p, 5005, 200.0),
            subs(num(p, 5008, 16.0), 3.0),
            subs(num(p, 5006, 1.0), 1.0),
            flag(p, 5001, true),
        ),
        "Cone" => frustum_tris(
            num(p, 1130, 0.0),
            num(p, 1131, 50.0),
            num(p, 1132, 100.0),
            subs(num(p, 1135, 16.0), 3.0),
            subs(num(p, 1133, 1.0), 1.0),
            flag(p, 1144, true),
        ),
        "Torus" => {
            let outer = num(p, 1150, 200.0);
            let inner = num(p, 1151, 50.0);
            torus_tris((outer + inner) / 2.0, (outer - inner) / 2.0, subs(num(p, 1152, 8.0), 3.0), subs(num(p, 1153, 16.0), 3.0))
        }
        "Plane" => plane_tris(num(p, 1230, 100.0), num(p, 1231, 100.0), subs(num(p, 1232, 1.0), 1.0), subs(num(p, 1233, 1.0), 1.0)),
        _ => return None,
    })
}

/// placeIn(): moves a point from an object's space into its parent's: scale, then heading (Y), pitch (X), bank (Z),
/// then the position.
pub fn place_in(p: V3, f: &Frame) -> V3 {
    let (mut x, mut y, mut z) = (p[0] * f.scale[0], p[1] * f.scale[1], p[2] * f.scale[2]);
    let [h, pt, b] = f.rotation;
    let (nx, nz) = (x * js::cos(h) + z * js::sin(h), -x * js::sin(h) + z * js::cos(h));
    x = nx;
    z = nz;
    let (ny, nz) = (y * js::cos(pt) - z * js::sin(pt), y * js::sin(pt) + z * js::cos(pt));
    y = ny;
    z = nz;
    let (nx, ny) = (x * js::cos(b) - y * js::sin(b), x * js::sin(b) + y * js::cos(b));
    x = nx;
    y = ny;
    [x + f.position[0], y + f.position[1], z + f.position[2]]
}

/// placePoint(): places a primitive's point in the scene: its own frame, then each parent's frame, nearest first.
pub fn place_point(p: V3, prim: &Primitive) -> V3 {
    let mut q = place_in(p, &prim.frame);
    for parent in &prim.parents {
        q = place_in(q, parent);
    }
    q
}
