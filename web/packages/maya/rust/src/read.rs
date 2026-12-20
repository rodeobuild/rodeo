//! mayaScene.ts's model and read.ts: parseMaya reads a Maya file (ASCII or binary) into its scene and turns the scene
//! into parts. Each mesh shape is placed under each transform it sits under; its geometry is the stored vertices and
//! faces (with the tweaks added) or the primitive or mesh it takes its input from; its faces are fanned into
//! triangles, and each face a shading group holds takes that group's colour. Steps, arithmetic and warnings follow
//! read.ts line for line.

use crate::ascii::parse_maya_ascii;
use crate::binary::{is_maya_binary, parse_maya_binary};
use rodeo_format::js::slice_range;
use crate::primitives::make_primitive;
use crate::scene::{number_attr, plug_of, short_name, triple_of, word_attr, MayaValue, Scene};
use rodeo_format::js;
use rodeo_format::{Obj, Value};
use std::collections::HashMap;

type Matrix = [f64; 16];

const UNIT_NAMES: &[(&str, f64)] = &[
    ("mm", 1.0),
    ("millimeter", 1.0),
    ("millimetre", 1.0),
    ("cm", 10.0),
    ("centimeter", 10.0),
    ("centimetre", 10.0),
    ("m", 1000.0),
    ("meter", 1000.0),
    ("metre", 1000.0),
    ("km", 1_000_000.0),
    ("kilometer", 1_000_000.0),
    ("kilometre", 1_000_000.0),
    ("in", 25.4),
    ("inch", 25.4),
    ("ft", 304.8),
    ("foot", 304.8),
    ("yd", 914.4),
    ("yard", 914.4),
    ("mi", 1_609_344.0),
    ("mile", 1_609_344.0),
];
const PRIMITIVES: &[&str] = &["polyCube", "polyPlane", "polySphere", "polyCylinder", "polyCone", "polyTorus"];
/// Modifiers that change a mesh's UVs, normals or colours and not its vertices or faces: their input is the geometry.
const PASS_THROUGH: &[&str] = &[
    "polyTweakUV",
    "polyAutoProj",
    "polySmoothFace",
    "polySoftEdge",
    "polyColorPerVertex",
    "polyNormal",
    "polySetToFaceNormal",
    "polyMapCut",
    "polyLayoutUV",
    "polyProjection",
    "groupParts",
    "groupId",
    "polyMapSewMove",
];
/// The input plugs of a mesh-making node: a shape's inMesh, a polyX node's ip (inputPolymesh), a transform's ig.
const INPUT_ATTRS: &[&str] = &["i", "inMesh", "ip", "inputPolymesh", "ig"];
const COLOUR_TYPES: &[&str] = &["lambert", "blinn", "phong", "phongE", "standardSurface", "aiStandardSurface"];
const ROTATE_ORDERS: [&str; 6] = ["xyz", "yzx", "zxy", "xzy", "yxz", "zyx"];
const MAX_DEPTH: usize = 256;
const NONE: usize = usize::MAX;

fn identity() -> Matrix {
    [1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0]
}

fn mul(a: Matrix, b: Matrix) -> Matrix {
    let mut out = [0.0f64; 16];
    for r in 0..4 {
        for c in 0..4 {
            let mut s = 0.0;
            for k in 0..4 {
                s += a[r * 4 + k] * b[k * 4 + c];
            }
            out[r * 4 + c] = s;
        }
    }
    out
}

fn translation(x: f64, y: f64, z: f64) -> Matrix {
    let mut m = identity();
    m[3] = x;
    m[7] = y;
    m[11] = z;
    m
}

fn scaling(x: f64, y: f64, z: f64) -> Matrix {
    [x, 0.0, 0.0, 0.0, 0.0, y, 0.0, 0.0, 0.0, 0.0, z, 0.0, 0.0, 0.0, 0.0, 1.0]
}

/// A rotation about one axis (0 = x, 1 = y, 2 = z), by an angle in radians, right-handed.
fn axis_rotation(axis: usize, a: f64) -> Matrix {
    let c = js::cos(a);
    let s = js::sin(a);
    match axis {
        0 => [1.0, 0.0, 0.0, 0.0, 0.0, c, -s, 0.0, 0.0, s, c, 0.0, 0.0, 0.0, 0.0, 1.0],
        1 => [c, 0.0, s, 0.0, 0.0, 1.0, 0.0, 0.0, -s, 0.0, c, 0.0, 0.0, 0.0, 0.0, 1.0],
        _ => [c, -s, 0.0, 0.0, s, c, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0],
    }
}

fn axis_index(c: char) -> usize {
    match c {
        'x' => 0,
        'y' => 1,
        _ => 2,
    }
}

/// Euler angles in the rotate order `order` names: the first axis of the order turns first.
fn euler_rotation(order: &str, angle: [f64; 3]) -> Matrix {
    let o: Vec<char> = order.chars().collect();
    let (a, b, c) = (axis_index(o[0]), axis_index(o[1]), axis_index(o[2]));
    mul(axis_rotation(c, angle[c]), mul(axis_rotation(b, angle[b]), axis_rotation(a, angle[a])))
}

fn determinant3(m: &Matrix) -> f64 {
    m[0] * (m[5] * m[10] - m[6] * m[9]) - m[1] * (m[4] * m[10] - m[6] * m[8]) + m[2] * (m[4] * m[9] - m[5] * m[8])
}

fn apply(m: &Matrix, x: f64, y: f64, z: f64) -> [f64; 3] {
    [
        m[0] * x + m[1] * y + m[2] * z + m[3],
        m[4] * x + m[5] * y + m[6] * z + m[7],
        m[8] * x + m[9] * y + m[10] * z + m[11],
    ]
}

/// The unit an angle attribute is in: Maya writes rotations in the file's angle unit (degrees by default).
fn angle_scale(scene: &Scene) -> f64 {
    match scene.units.angle.as_deref() {
        Some("rad") | Some("radian") => 1.0,
        _ => std::f64::consts::PI / 180.0,
    }
}

/// A transform's own matrix: translate, rotate about its pivots in its rotate order with joint orientation, scale,
/// shear. A NaN rotate order leaves no order to turn about, which the TypeScript fails on.
fn local_matrix(scene: &Scene, node: usize, angle: f64) -> Result<Matrix, String> {
    let n = &scene.nodes[node];
    let t = triple_of(n, "t", [0.0, 0.0, 0.0]);
    let r = triple_of(n, "r", [0.0, 0.0, 0.0]);
    let s = triple_of(n, "s", [1.0, 1.0, 1.0]);
    let jo = triple_of(n, "jo", [0.0, 0.0, 0.0]);
    let rp = triple_of(n, "rp", [0.0, 0.0, 0.0]);
    let sp = triple_of(n, "sp", [0.0, 0.0, 0.0]);
    let rpt = triple_of(n, "rpt", [0.0, 0.0, 0.0]);
    let spt = triple_of(n, "spt", [0.0, 0.0, 0.0]);
    let sh = triple_of(n, "sh", [0.0, 0.0, 0.0]);
    let ra = triple_of(n, "ra", [0.0, 0.0, 0.0]);
    let ro = js::max(0.0, js::min(5.0, js::round(number_attr(n, "ro", 0.0))));
    if ro.is_nan() {
        return Err("Cannot read properties of undefined (reading 'split')".into());
    }
    let order = ROTATE_ORDERS[ro as usize];
    // Maya's transform matrix, written for row vectors, is SP⁻¹·S·SH·SP·ST·RP⁻¹·RA·R·JO·RP·RT·T (for column vectors
    // the product runs the other way): the rotate axis (always XYZ) turns first, then the rotation in the node's own
    // order, then the joint orientation (always XYZ).
    let rotation = mul(
        euler_rotation("xyz", [jo[0] * angle, jo[1] * angle, jo[2] * angle]),
        mul(euler_rotation(order, [r[0] * angle, r[1] * angle, r[2] * angle]), euler_rotation("xyz", [ra[0] * angle, ra[1] * angle, ra[2] * angle])),
    );
    let shear: Matrix = [1.0, sh[0], sh[1], 0.0, 0.0, 1.0, sh[2], 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0];
    // translate (with the rotate pivot's translation), rotate about the rotate pivot, move by the scale pivot's
    // translation, then scale and shear about the scale pivot
    let mut m = translation(t[0] + rpt[0], t[1] + rpt[1], t[2] + rpt[2]);
    m = mul(m, translation(rp[0], rp[1], rp[2]));
    m = mul(m, rotation);
    m = mul(m, translation(-rp[0], -rp[1], -rp[2]));
    m = mul(m, translation(spt[0], spt[1], spt[2]));
    m = mul(m, translation(sp[0], sp[1], sp[2]));
    m = mul(m, shear);
    m = mul(m, scaling(s[0], s[1], s[2]));
    m = mul(m, translation(-sp[0], -sp[1], -sp[2]));
    Ok(m)
}

/// Whether a node or any transform above it is hidden (its visibility is 0).
fn hidden_by(scene: &Scene, node: usize, depth: usize) -> bool {
    let n = &scene.nodes[node];
    if number_attr(n, "v", 1.0) == 0.0 {
        return true;
    }
    let parent = n.parents.first().and_then(|p| scene.find_node(p));
    depth < MAX_DEPTH && parent.is_some_and(|p| hidden_by(scene, p, depth + 1))
}

/// The world matrix of a transform: its parents' matrices, then its own.
fn world_of(scene: &Scene, name: &str, angle: f64, cache: &mut HashMap<usize, Matrix>, warnings: &mut Vec<String>, depth: usize) -> Result<Matrix, String> {
    if name.is_empty() {
        return Ok(identity());
    }
    let Some(node) = scene.find_node(name) else {
        warnings.push(format!("a transform named {name} is not in the file: its geometry is placed at the origin"));
        return Ok(identity());
    };
    if let Some(hit) = cache.get(&node) {
        return Ok(*hit);
    }
    if depth > MAX_DEPTH {
        return Ok(identity());
    }
    let parent = scene.nodes[node].parents.first().cloned().unwrap_or_default();
    let above = world_of(scene, &parent, angle, cache, warnings, depth + 1)?;
    let own = local_matrix(scene, node, angle)?;
    let m = mul(above, own);
    cache.insert(node, m);
    Ok(m)
}

/// One link of a connection, seen from the node at one end: the attribute on that node, and the node and attribute
/// at the other end (None when the file names no node there).
struct Link {
    attr: String,
    other: Option<usize>,
    other_attr: String,
}

/// The links a scene's connections make, indexed by the node at each end: what feeds a node, and what it feeds.
struct Links {
    into: Vec<Vec<Link>>,
    out: Vec<Vec<Link>>,
}

fn links_of(scene: &Scene) -> Links {
    let n = scene.nodes.len();
    let mut into: Vec<Vec<Link>> = (0..n).map(|_| Vec::new()).collect();
    let mut out: Vec<Vec<Link>> = (0..n).map(|_| Vec::new()).collect();
    for (src, dst) in &scene.connections {
        let (sn_name, sattr) = plug_of(src);
        let (dn_name, dattr) = plug_of(dst);
        let sn = scene.find_node(sn_name);
        let dn = scene.find_node(dn_name);
        if let Some(d) = dn {
            into[d].push(Link { attr: dattr.to_string(), other: sn, other_attr: sattr.to_string() });
        }
        if let Some(s) = sn {
            out[s].push(Link { attr: sattr.to_string(), other: dn, other_attr: dattr.to_string() });
        }
    }
    Links { into, out }
}

/// A polygon mesh: vertices as x, y, z triples, and each polygon as its vertex indexes (as numbers, which a file's
/// own indexes may make NaN or fractional, as JavaScript's would be).
struct Geometry {
    vertices: Vec<f64>,
    polygons: Vec<Vec<f64>>,
}

/// The skipped counts: a plain object made from nothing (`Object.create(null)`), its keys in the order first counted.
#[derive(Default)]
struct Skipped(Vec<(String, f64)>);

impl Skipped {
    /// `skipped[key] = (skipped[key] ?? 0) + 1`
    fn bump(&mut self, key: &str) {
        match self.0.iter_mut().find(|(k, _)| k == key) {
            Some(entry) => entry.1 += 1.0,
            None => self.0.push((key.to_string(), 1.0)),
        }
    }
}

/// The counts and warnings a build collects: `skipped` by node type, and the warnings in the order they are raised.
struct Ctx {
    skipped: Skipped,
    warnings: Vec<String>,
}

/// A JavaScript number from a file's value: Number(value).
fn num(v: &MayaValue) -> f64 {
    match v {
        MayaValue::Num(x) => *x,
        MayaValue::Str(s) => js::to_number(s),
    }
}

/// `arr[i]` for a list of values: None past its end, and for a number that is not a whole index.
fn value_at(v: &[MayaValue], i: f64) -> Option<&MayaValue> {
    if i >= 0.0 && i.fract() == 0.0 && (i as usize) < v.len() {
        Some(&v[i as usize])
    } else {
        None
    }
}

/// `Number(arr[i])`, which is NaN where there is no value.
fn num_at(v: &[MayaValue], i: f64) -> f64 {
    value_at(v, i).map_or(f64::NAN, num)
}

fn is_word(v: Option<&MayaValue>, word: &str) -> bool {
    matches!(v, Some(MayaValue::Str(s)) if s == word)
}

/// The key a number is by in a Map: its SameValueZero form (-0 is 0).
fn map_key(x: f64) -> u64 {
    (x + 0.0).to_bits()
}

/// The stored vertices of a shape: its vt pieces with its pt tweaks added. None when it has no vt.
fn stored_vertices(node: &crate::scene::MayaNode) -> Option<Vec<f64>> {
    let pieces = node.pieces("vt");
    if pieces.is_empty() {
        return None;
    }
    let mut out: Vec<f64> = Vec::new();
    let mut count = 0.0f64;
    for piece in pieces {
        let start = piece.start.unwrap_or(0.0);
        let v = &piece.values;
        let mut i = 0;
        while i + 2 < v.len() {
            let at = (start + (i / 3) as f64) * 3.0;
            let idx = at as usize;
            if out.len() < idx + 3 {
                out.resize(idx + 3, 0.0);
            }
            out[idx] = num(&v[i]);
            out[idx + 1] = num(&v[i + 1]);
            out[idx + 2] = num(&v[i + 2]);
            count = js::max(count, at / 3.0 + 1.0);
            i += 3;
        }
    }
    out.resize(count as usize * 3, 0.0);
    for piece in node.pieces("pt") {
        let start = piece.start.unwrap_or(0.0);
        let v = &piece.values;
        let mut i = 0;
        while i + 2 < v.len() {
            let at = (start + (i / 3) as f64) * 3.0;
            if at + 2.0 < out.len() as f64 {
                let idx = at as usize;
                out[idx] += num(&v[i]);
                out[idx + 1] += num(&v[i + 1]);
                out[idx + 2] += num(&v[i + 2]);
            }
            i += 3;
        }
    }
    Some(out)
}

/// A range in a face's component list: `f[a]` or `f[a:b]`, as its two numbers (the second is the first when alone).
fn face_range(s: &str) -> Option<(f64, f64)> {
    let inner = s.strip_prefix("f[")?.strip_suffix(']')?;
    let digits = |t: &str| !t.is_empty() && t.bytes().all(|c| c.is_ascii_digit());
    match inner.find(':') {
        None => digits(inner).then(|| {
            let a = js::to_number(inner);
            (a, a)
        }),
        Some(p) => {
            let (x, y) = (&inner[..p], &inner[p + 1..]);
            (digits(x) && digits(y)).then(|| (js::to_number(x), js::to_number(y)))
        }
    }
}

/// The stored polygons of a shape: its ed edges (a, b, hard) and its fc polyFaces, each face a loop of signed edge
/// indexes. None when it has no fc.
fn stored_polygons(node: &crate::scene::MayaNode, ctx: &mut Ctx) -> Option<Vec<Vec<f64>>> {
    let face_pieces = node.pieces("fc");
    if face_pieces.is_empty() {
        return None;
    }
    let mut edges: HashMap<u64, (f64, f64)> = HashMap::new();
    for piece in node.pieces("ed") {
        let start = piece.start.unwrap_or(0.0);
        let v = &piece.values;
        let mut i = 0;
        while i + 1 < v.len() {
            edges.insert(map_key(start + (i / 3) as f64), (num(&v[i]), num(&v[i + 1])));
            i += 3;
        }
    }
    let mut polygons: Vec<Vec<f64>> = Vec::new();
    let mut holes = 0usize;
    let mut open = 0usize;
    let mut missing = 0usize;
    for piece in face_pieces {
        let v = &piece.values;
        let mut i = 0.0f64;
        while i < v.len() as f64 {
            let word = value_at(v, i);
            if is_word(word, "f") {
                let n = num_at(v, i + 1.0);
                if n < 0.0 {
                    break;
                }
                let (from_i, to_i) = slice_range(v.len(), i + 2.0, i + 2.0 + n);
                let refs: Vec<f64> = v[from_i..to_i].iter().map(num).collect();
                i += 2.0 + n;
                let mut face: Vec<f64> = Vec::new();
                let mut closed = true;
                let mut prev_to = -1.0f64;
                for &r in &refs {
                    let forward = r >= 0.0;
                    let e = if forward { r } else { -r - 1.0 };
                    let Some(&(a, b)) = edges.get(&map_key(e)) else {
                        closed = false;
                        missing += 1;
                        break;
                    };
                    let (from, to) = if forward { (a, b) } else { (b, a) };
                    if prev_to >= 0.0 && prev_to != from {
                        closed = false;
                    }
                    face.push(from);
                    prev_to = to;
                }
                if face.len() >= 3 && closed {
                    polygons.push(face);
                } else if face.len() >= 3 {
                    open += 1;
                    polygons.push(face);
                }
            } else if is_word(word, "h") {
                holes += 1;
                let n = num_at(v, i + 1.0);
                if n < 0.0 {
                    break;
                }
                i += 2.0 + n;
            } else if is_word(word, "mu") || is_word(word, "mf") || is_word(word, "mh") {
                // a set index, a count, then that many values (texture or colour entries this reader does not keep)
                let n = num_at(v, i + 2.0);
                if n < 0.0 {
                    break;
                }
                i += 3.0 + n;
            } else {
                i += 1.0;
            }
        }
    }
    if holes > 0 {
        ctx.warnings.push(format!(
            "{holes} face{} with holes {} filled without {} hole",
            if holes == 1 { "" } else { "s" },
            if holes == 1 { "is" } else { "are" },
            if holes == 1 { "its" } else { "their" }
        ));
    }
    if open > 0 {
        ctx.warnings.push(format!("{open} face{} whose edges do not close {} kept as read", if open == 1 { "" } else { "s" }, if open == 1 { "is" } else { "are" }));
    }
    if missing > 0 {
        ctx.warnings.push(format!("{missing} face edge{} name an edge the shape does not have: those faces are left out", if missing == 1 { "" } else { "s" }));
    }
    Some(polygons)
}

/// The offsets a polyTweak node moves its vertices by (its tk pieces: a float3 for each vertex index).
fn tweak_offsets(node: &crate::scene::MayaNode, vertex_count: f64, vertices: &mut [f64]) {
    for piece in node.pieces("tk") {
        let start = piece.start.unwrap_or(0.0);
        let v = &piece.values;
        let mut i = 0;
        while i + 2 < v.len() {
            let idx = start + (i / 3) as f64;
            if idx < vertex_count {
                let at = idx as usize * 3;
                vertices[at] += num(&v[i]);
                vertices[at + 1] += num(&v[i + 1]);
                vertices[at + 2] += num(&v[i + 2]);
            }
            i += 3;
        }
    }
}

/// The matrix a transformGeometry node moves its vertices by: its txf input, a fourByFourMatrix node's in00 to in33
/// (Maya's row-vector matrix, so its rows are the columns used here). Identity when nothing feeds txf.
fn transform_geometry_matrix(scene: &Scene, links: &Links, node: usize) -> Matrix {
    let Some(m) = links.into[node].iter().find(|l| l.attr == "txf").and_then(|l| l.other) else {
        return identity();
    };
    let mn = &scene.nodes[m];
    if mn.type_ != "fourByFourMatrix" {
        return identity();
    }
    let mut out = [0.0f64; 16];
    for r in 0..4 {
        for c in 0..4 {
            out[r * 4 + c] = number_attr(mn, &format!("in{r}{c}"), if r == c { 1.0 } else { 0.0 });
        }
    }
    // Maya multiplies row vectors by the matrix, so the vertex is multiplied by its transpose.
    let mut t = [0.0f64; 16];
    for r in 0..4 {
        for c in 0..4 {
            t[r * 4 + c] = out[c * 4 + r];
        }
    }
    t
}

fn skip(ctx: &mut Ctx, what: &str) {
    ctx.skipped.bump(what);
}

/// The geometry a mesh shape has: its input's primitive, its input mesh's, or its own stored data.
fn geometry_of(scene: &Scene, links: &Links, node: usize, ctx: &mut Ctx, depth: usize) -> Result<Option<Geometry>, String> {
    if depth > 64 {
        return Ok(None);
    }
    if let Some(input) = links.into[node].iter().find(|l| INPUT_ATTRS.contains(&l.attr.as_str())) {
        let Some(src) = input.other else {
            let what = if input.other_attr.is_empty() { "a plug" } else { "a node" };
            ctx.warnings.push(format!("{} takes its mesh from {what} the file does not hold", scene.nodes[node].name));
            return Ok(None);
        };
        let src_type = scene.nodes[src].type_.as_str();
        if PRIMITIVES.contains(&src_type) {
            let sn = &scene.nodes[src];
            let attr = |key: &str, fallback: f64| number_attr(sn, key, fallback);
            return Ok(make_primitive(src_type, &attr)?.map(|m| Geometry { vertices: m.vertices, polygons: m.polygons.into_iter().map(|p| p.into_iter().map(|i| i as f64).collect()).collect() }));
        }
        if src_type == "mesh" {
            return geometry_of(scene, links, src, ctx, depth + 1);
        }
        if PASS_THROUGH.contains(&src_type) || src_type == "polyTweak" || src_type == "transformGeometry" {
            let mut below = geometry_of(scene, links, src, ctx, depth + 1)?;
            if let Some(b) = below.as_mut() {
                if src_type == "polyTweak" {
                    let count = (b.vertices.len() / 3) as f64;
                    tweak_offsets(&scene.nodes[src], count, &mut b.vertices);
                }
                if src_type == "transformGeometry" {
                    let m = transform_geometry_matrix(scene, links, src);
                    let mut i = 0;
                    while i + 2 < b.vertices.len() {
                        let [x, y, z] = apply(&m, b.vertices[i], b.vertices[i + 1], b.vertices[i + 2]);
                        b.vertices[i] = x;
                        b.vertices[i + 1] = y;
                        b.vertices[i + 2] = z;
                        i += 3;
                    }
                }
            }
            return Ok(below);
        }
        skip(ctx, src_type);
        return Ok(None);
    }
    let shape = &scene.nodes[node];
    let Some(vertices) = stored_vertices(shape) else {
        skip(ctx, "mesh without vertices");
        return Ok(None);
    };
    let Some(polygons) = stored_polygons(shape, ctx) else {
        skip(ctx, "mesh without faces");
        return Ok(None);
    };
    Ok(Some(Geometry { vertices, polygons }))
}

/// Which face of a shape is in which shading group: an ordered map of face to group (the TypeScript's Map, whose
/// keys keep their first position when set again).
struct FaceGroups {
    slot: Vec<usize>,
    entries: Vec<(usize, usize)>,
}

impl FaceGroups {
    fn set(&mut self, face: usize, sg: usize) {
        if self.slot[face] == NONE {
            self.slot[face] = self.entries.len();
            self.entries.push((face, sg));
        } else {
            let at = self.slot[face];
            self.entries[at].1 = sg;
        }
    }

    fn get(&self, face: usize) -> Option<usize> {
        match self.slot.get(face) {
            Some(&at) if at != NONE => Some(self.entries[at].1),
            _ => None,
        }
    }

    /// The groups the faces are in, each once, in the order they first appear.
    fn values(&self) -> Vec<usize> {
        let mut seen: Vec<usize> = Vec::new();
        for &(_, sg) in &self.entries {
            if !seen.contains(&sg) {
                seen.push(sg);
            }
        }
        seen
    }
}

/// `iog`, `iog.og[k]` (k is 0 when absent): the group number, or None when the attribute is another.
fn iog_group(attr: &str) -> Option<f64> {
    if attr == "iog" {
        return Some(0.0);
    }
    let inner = attr.strip_prefix("iog.og[")?.strip_suffix(']')?;
    (!inner.is_empty() && inner.bytes().all(|c| c.is_ascii_digit())).then(|| js::to_number(inner))
}

/// `iog[0].og[k].gcl` as the group number k.
fn gcl_group(key: &str) -> Option<f64> {
    let inner = key.strip_prefix("iog[0].og[")?.strip_suffix("].gcl")?;
    (!inner.is_empty() && inner.bytes().all(|c| c.is_ascii_digit())).then(|| js::to_number(inner))
}

/// The shading group a shape's face is in, by its gcl component lists and its connections to a group (instance 0).
fn face_groups(scene: &Scene, links: &Links, node: usize, face_count: usize) -> FaceGroups {
    // Group k of instance 0 is connected to a shading engine by its plug `iog.og[k]` (`iog` alone is group 0, binary).
    let mut group_set: Vec<(f64, usize)> = Vec::new();
    for l in &links.out[node] {
        let Some(k) = iog_group(&l.attr) else {
            continue;
        };
        let Some(to) = l.other else {
            continue;
        };
        if scene.nodes[to].type_ != "shadingEngine" || l.other_attr != "dsm" {
            continue;
        }
        match group_set.iter_mut().find(|(gk, _)| *gk == k) {
            Some(slot) => slot.1 = to,
            None => group_set.push((k, to)),
        }
    }
    let mut out = FaceGroups { slot: vec![NONE; face_count], entries: Vec::new() };
    let mut listed: Vec<f64> = Vec::new();
    for (key, pieces) in &scene.nodes[node].attrs {
        let Some(k) = gcl_group(key) else {
            continue;
        };
        let Some(&(_, sg)) = group_set.iter().find(|(gk, _)| *gk == k) else {
            continue;
        };
        listed.push(k);
        for piece in pieces {
            for value in &piece.values {
                let MayaValue::Str(s) = value else {
                    continue;
                };
                let Some((a, b)) = face_range(s) else {
                    continue;
                };
                let mut f = a;
                while f <= b && f < face_count as f64 {
                    out.set(f as usize, sg);
                    f += 1.0;
                }
            }
        }
    }
    // A shape with one shading group and no component list (a binary file's, which keeps only the connection) takes
    // it for every face.
    if group_set.len() == 1 {
        let (only, sg) = group_set[0];
        if !listed.contains(&only) {
            for f in 0..face_count {
                if out.slot[f] == NONE {
                    out.set(f, sg);
                }
            }
        }
    }
    out
}

/// A shading group's colour and opacity, from the material its surfaceShader connects to it.
#[derive(Clone, Copy, Default)]
struct Material {
    color: Option<[f64; 3]>,
    opacity: Option<f64>,
}

fn material_of(scene: &Scene, links: &Links, sg: usize, ctx: &mut Ctx) -> Material {
    let Some(mat) = links.into[sg].iter().find(|l| l.attr == "ss" || l.attr == "surfaceShader").and_then(|l| l.other) else {
        return Material::default();
    };
    let mt = scene.nodes[mat].type_.as_str();
    if !COLOUR_TYPES.contains(&mt) {
        return Material::default();
    }
    let surface = mt == "standardSurface" || mt == "aiStandardSurface";
    // A colour a texture drives is not read: its picture is beside the file, so it is named in the warnings instead.
    let colour_key = if surface { "bc" } else { "c" };
    if let Some(driven) = links.into[mat].iter().find(|l| l.attr == colour_key) {
        if let Some(src) = driven.other {
            if scene.nodes[src].type_ == "file" {
                let texture = word_attr(&scene.nodes[src], "ftn");
                ctx.warnings.push(format!(
                    "{}'s colour is the texture {}, which is not read: the part takes no colour",
                    scene.nodes[mat].name,
                    texture.as_deref().unwrap_or("(unnamed)")
                ));
            }
        }
        return Material::default();
    }
    let mn = &scene.nodes[mat];
    // Maya's defaults for an unset colour: a lambert or blinn is 50% grey; a standard surface's base colour is 80% white.
    let rgb = triple_of(mn, colour_key, if surface { [0.8, 0.8, 0.8] } else { [0.5, 0.5, 0.5] });
    let mut out = Material { color: Some(rgb), opacity: None };
    // A standard surface's opacity is how much passes (1 is solid); a lambert's transparency is how much does not (0 is solid).
    if surface {
        let o = triple_of(mn, "opacity", [1.0, 1.0, 1.0]);
        let pass = (o[0] + o[1] + o[2]) / 3.0;
        if pass < 1.0 {
            out.opacity = Some(js::max(0.0, pass));
        }
    } else {
        let tc = triple_of(mn, "tc", [0.0, 0.0, 0.0]);
        let blocked = (tc[0] + tc[1] + tc[2]) / 3.0;
        if blocked > 0.0 {
            out.opacity = Some(js::max(0.0, js::min(1.0, 1.0 - blocked)));
        }
    }
    out
}

/// The file's linear unit in millimetres, and a warning when the file names no unit Rodeo knows. Only the listed names
/// are known (`Object.hasOwn` in the TypeScript), so a name such as `constructor` gets the same warning as any other.
fn unit_mm(scene: &Scene, warnings: &mut Vec<String>) -> f64 {
    let Some(unit) = scene.units.linear.as_deref() else {
        warnings.push("the file names no linear unit, so centimetres are taken (Maya's default)".into());
        return 10.0;
    };
    if let Some((_, mm)) = UNIT_NAMES.iter().find(|(name, _)| *name == unit) {
        return *mm;
    }
    warnings.push(format!("the linear unit {unit} is not one Rodeo knows, so centimetres are taken"));
    10.0
}

/// A placed part of the output: its name, faces (each triangle's nine numbers), colour, opacity, and whether it is
/// hidden.
struct OutPart {
    name: String,
    faces: Vec<[f64; 9]>,
    material: Material,
    hidden: bool,
}

/// A value at an index of a list of numbers, as a JavaScript array gives it: NaN where the index is not a whole
/// position within it (`placed[i]` is undefined there, and arithmetic on it is NaN).
fn at_index(list: &[f64], i: f64) -> f64 {
    if i >= 0.0 && i.fract() == 0.0 && (i as usize) < list.len() {
        list[i as usize]
    } else {
        f64::NAN
    }
}

/// buildMayaModel: the scene's mesh shapes placed under their transforms, with their colours, as a MeshFile.
pub fn build_maya_model(scene: &Scene, name: &str) -> Result<Value, String> {
    let mut ctx = Ctx { skipped: Skipped::default(), warnings: scene.warnings.clone() };
    let angle = angle_scale(scene);
    let mut cache: HashMap<usize, Matrix> = HashMap::new();
    let mut parts: Vec<OutPart> = Vec::new();
    let mut hidden = false;
    let links = links_of(scene);

    for r in &scene.references {
        ctx.warnings.push(format!("the file references {r}, which is not read"));
    }
    for node in &scene.nodes {
        if node.type_ == "nurbsSurface" {
            skip(&mut ctx, "nurbs surface");
        } else if node.type_ == "nurbsCurve" {
            skip(&mut ctx, "nurbs curve");
        }
        if node.type_ == "file" {
            if let Some(texture) = word_attr(node, "ftn") {
                if !texture.is_empty() {
                    ctx.warnings.push(format!("texture {texture} is not beside the file and is not read"));
                }
            }
        }
    }

    for shape_i in 0..scene.nodes.len() {
        let shape = &scene.nodes[shape_i];
        if shape.type_ != "mesh" || number_attr(shape, "io", 0.0) != 0.0 {
            continue;
        }
        let Some(geometry) = geometry_of(scene, &links, shape_i, &mut ctx, 0)? else {
            continue;
        };
        let placements: Vec<String> = if shape.parents.is_empty() { vec![String::new()] } else { shape.parents.iter().map(|p| p.to_string()).collect() };
        let face_sg = face_groups(scene, &links, shape_i, geometry.polygons.len());
        let mut materials: HashMap<usize, Material> = HashMap::new();
        for sg in face_sg.values() {
            let m = material_of(scene, &links, sg, &mut ctx);
            materials.insert(sg, m);
        }
        for under in &placements {
            let world = world_of(scene, under, angle, &mut cache, &mut ctx.warnings, 0)?;
            let mirrored = determinant3(&world) < 0.0;
            let part_name = if under.is_empty() { shape.name.to_string() } else { short_name(under).to_string() };
            let under_node = if under.is_empty() { None } else { scene.find_node(under) };
            let is_hidden = number_attr(shape, "v", 1.0) == 0.0 || under_node.is_some_and(|u| hidden_by(scene, u, 0));
            if is_hidden {
                hidden = true;
            }
            let placed = &geometry.vertices;
            let at = |v: f64| -> [f64; 3] { apply(&world, at_index(placed, v * 3.0), at_index(placed, v * 3.0 + 1.0), at_index(placed, v * 3.0 + 2.0)) };
            // the faces of each shading group, in the order each group is first met
            let mut by_material: Vec<(Option<usize>, Vec<[f64; 9]>)> = Vec::new();
            let mut key_index: HashMap<Option<usize>, usize> = HashMap::new();
            for (index, poly) in geometry.polygons.iter().enumerate() {
                let key = face_sg.get(index);
                let slot = match key_index.get(&key) {
                    Some(&s) => s,
                    None => {
                        by_material.push((key, Vec::new()));
                        key_index.insert(key, by_material.len() - 1);
                        by_material.len() - 1
                    }
                };
                let list = &mut by_material[slot].1;
                let mut k = 1;
                while k + 1 < poly.len() {
                    let (b, c) = if mirrored { (k + 1, k) } else { (k, k + 1) };
                    let tri = [poly[0], poly[b], poly[c]];
                    let mut flat = [0.0f64; 9];
                    for (corner, &v) in tri.iter().enumerate() {
                        if v * 3.0 + 2.0 >= placed.len() as f64 {
                            flat[corner * 3..corner * 3 + 3].fill(0.0);
                        } else {
                            flat[corner * 3..corner * 3 + 3].copy_from_slice(&at(v));
                        }
                    }
                    list.push(flat);
                    k += 1;
                }
            }
            for (key, faces) in by_material {
                if faces.is_empty() {
                    continue;
                }
                let material = key.and_then(|sg| materials.get(&sg).copied()).unwrap_or_default();
                parts.push(OutPart { name: part_name.clone(), faces, material, hidden: is_hidden });
            }
        }
    }

    let mm = unit_mm(scene, &mut ctx.warnings);
    if parts.is_empty() {
        ctx.warnings.push(format!("{name} holds no mesh that could be read"));
    }
    let mut out_parts: Vec<Value> = Vec::with_capacity(parts.len());
    for p in parts {
        // the faces flat, as flatFaces.ts holds a part's: each triangle's nine numbers one after another, starts where each
        // begins (the last entry the total)
        let mut xyz: Vec<f64> = Vec::with_capacity(9 * p.faces.len());
        let mut starts: Vec<u32> = Vec::with_capacity(p.faces.len() + 1);
        for f in &p.faces {
            starts.push(xyz.len() as u32);
            xyz.extend_from_slice(f);
        }
        starts.push(xyz.len() as u32);
        let mut o = Obj::new().set("name", p.name).set("xyz", Value::F64s(xyz)).set("starts", Value::U32s(starts));
        if let Some([r, g, b]) = p.material.color {
            o = o.set("color", Obj::new().set("r", r).set("g", g).set("b", b));
        }
        if let Some(opacity) = p.material.opacity {
            o = o.set("opacity", opacity);
        }
        if p.hidden {
            o = o.set("tag", "hidden");
        }
        out_parts.push(Value::Obj(o.0));
    }
    let skipped = Value::Obj(ctx.skipped.0.iter().map(|(k, n)| (k.clone().into(), Value::Num(*n))).collect());
    let mut out = Obj::new()
        .set("parts", Value::Arr(out_parts))
        .set("skipped", skipped)
        .set("warnings", Value::Arr(ctx.warnings.iter().map(|w| Value::Str(w.clone())).collect()))
        .set("frame", Obj::new().set("mm", mm).set("yUp", true));
    if hidden {
        out = out.set("hiddenTags", Value::Arr(vec![Value::Str("hidden".into())]));
    }
    Ok(out.into())
}

/// Whether a text begins the way a Maya ASCII file does: a `//` comment, or one of its first statements, on some
/// line of the first 4096 bytes (`/^\s*\/\/|^\s*(requires|createNode|fileInfo|currentUnit)\b/m`).
fn maya_ascii_head(head: &str) -> bool {
    let mut starts = vec![0usize];
    for (i, c) in head.char_indices() {
        if matches!(c, '\n' | '\r' | '\u{2028}' | '\u{2029}') {
            starts.push(i + c.len_utf8());
        }
    }
    starts.iter().any(|&p| {
        let t = head[p..].trim_start_matches(js::is_space);
        if t.starts_with("//") {
            return true;
        }
        ["requires", "createNode", "fileInfo", "currentUnit"].iter().any(|kw| {
            t.strip_prefix(*kw).is_some_and(|after| !after.starts_with(|c: char| c.is_ascii_alphanumeric() || c == '_'))
        })
    })
}

/// mayaSceneOf: reads a Maya file (ASCII or binary) into its scene. Refuses bytes that are neither.
pub fn maya_scene_of(bytes: &[u8], name: &str) -> Result<Scene, String> {
    if is_maya_binary(bytes) {
        return parse_maya_binary(bytes);
    }
    let head = js::decode_utf8(js::subarray(bytes, 0.0, 4096.0));
    if !maya_ascii_head(&head) {
        return Err(format!("{name} is not a Maya file: it is neither Maya ASCII (.ma) nor Maya binary (.mb)"));
    }
    parse_maya_ascii(&js::decode_utf8(bytes))
}

/// parseMaya: reads a Maya ASCII or binary file into the model Rodeo imports.
pub fn parse_maya(bytes: &[u8], name: &str) -> Result<Value, String> {
    let scene = maya_scene_of(bytes, name)?;
    build_maya_model(&scene, name)
}
