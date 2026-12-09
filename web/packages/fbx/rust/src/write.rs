//! The FBX writer's pure step (../../src/write.ts, fbxBytes) in Rust: the same file, to the bit, from the FbxScene that
//! gatherFbx makes (the scene's fields are read as the TypeScript lays them out). Operation 1 of lib.rs writes [scene].
//! A nesting of symbols deeper than the module's stack allows, or a time it can't stamp, is handed back to the
//! TypeScript, which makes the file (or fails as it always has).

use std::collections::HashMap;
use std::rc::Rc;

use rodeo_format::{js, wasm::to_typescript, Value};

const MAGIC: [u8; 23] = [
    b'K', b'a', b'y', b'd', b'a', b'r', b'a', b' ', b'F', b'B', b'X', b' ', b'B', b'i', b'n', b'a', b'r', b'y', 0x20, 0x20, 0x00,
    0x1a, 0x00,
];
const FOOTER_ID: [u8; 16] = [0xfa, 0xbc, 0xab, 0x09, 0xd0, 0xc8, 0xd4, 0x66, 0xb1, 0x76, 0xfb, 0x83, 0x1c, 0xf7, 0x26, 0x7e];
const FOOTER_MAGIC: [u8; 16] = [0xf8, 0x5a, 0x8c, 0x6a, 0xde, 0xf5, 0xd9, 0x7e, 0xec, 0xe9, 0x0c, 0xe3, 0x75, 0x8f, 0x29, 0x0b];
/** The bits V8 writes for a NaN (a canonical quiet NaN). */
const CANON_NAN: u64 = 0x7ff8_0000_0000_0000;
/** Nesting of symbols past which the module hands the file to the TypeScript. */
const MAX_DEPTH: usize = 200;

const SUFFIX_MODEL: &[u8] = b"\x00\x01Model";
const SUFFIX_GEOMETRY: &[u8] = b"\x00\x01Geometry";
const SUFFIX_MATERIAL: &[u8] = b"\x00\x01Material";

/// A property of a record, typed for the binary writer (the TypeScript's Prop).
enum Prop {
    I(i32),
    L(i64),
    D(f64),
    C(bool),
    S(Vec<u8>),
    R(Vec<u8>),
    Dd(Vec<f64>),
    Ii(Vec<i32>),
}

/// A record: its name, properties and the records inside it; `size` and `plen` are set by `layout`.
struct Rec {
    name: Vec<u8>,
    props: Vec<Prop>,
    children: Vec<Rec>,
    size: usize,
    plen: usize,
}

/// A floating-point list as the value carries it (a Float32Array, a Float64Array or a plain number[]).
#[derive(Clone, Copy)]
enum Floats<'a> {
    F32(&'a [f32]),
    F64(&'a [f64]),
}

impl Floats<'_> {
    fn len(&self) -> usize {
        match self {
            Floats::F32(a) => a.len(),
            Floats::F64(a) => a.len(),
        }
    }
    fn get(&self, i: usize) -> f64 {
        match self {
            Floats::F32(a) => a[i] as f64,
            Floats::F64(a) => a[i],
        }
    }
}

fn floats_of(v: &Value) -> Floats<'_> {
    match v {
        Value::F32s(a) => Floats::F32(a),
        Value::F64s(a) | Value::Nums(a) => Floats::F64(a),
        _ => Floats::F64(&[]),
    }
}

/// A piece of an object: its colour (0xrrggbb), opacity and triangles.
#[derive(Clone, Copy)]
struct Piece<'a> {
    rgb: u32,
    opacity: f64,
    tris: Floats<'a>,
}

/// An object of the scene: how it is placed and the pieces its geometry is made of.
struct Node<'a> {
    name: &'a [u8],
    groups: Vec<(usize, &'a [u8])>,
    inst: bool,
    kind: u32,
    symbol: usize,
    trs: [f64; 9],
    pieces: Vec<Piece<'a>>,
}

/// A symbol placed: its name and the indices of its objects.
struct Symbol<'a> {
    name: &'a [u8],
    objects: Vec<usize>,
}

/// The scene as the TypeScript's FbxScene gives it.
struct Scene<'a> {
    now: i64,
    file_version: u32,
    objects: Vec<Node<'a>>,
    symbols: Vec<Option<Symbol<'a>>>,
    layers: Vec<(&'a [u8], Vec<usize>)>,
}

/// A material: a colour and an opacity, as the TypeScript's Material (the colour is `rgb`).
#[derive(Clone, Copy)]
struct Mat {
    rgb: u32,
    opacity: f64,
}

/// The vertices, polygons and material indexes of an object's mesh, and the materials it uses.
struct Mesh {
    verts: Vec<f64>,
    polys: Vec<i32>,
    mat_of: Vec<i32>,
    materials: Rc<Vec<Mat>>,
}

/// Where a model sits: a translation (cm), XYZ Euler angles (degrees) and a scale.
#[derive(Clone, Copy)]
struct Trs {
    t: [f64; 3],
    r: [f64; 3],
    s: [f64; 3],
}

const NO_MOVE: Trs = Trs { t: [0.0; 3], r: [0.0; 3], s: [1.0; 3] };

/// The bit pattern a number is written with: JavaScript's NaN is the canonical one.
fn bits_of(v: f64) -> u64 {
    if v.is_nan() {
        CANON_NAN
    } else {
        v.to_bits()
    }
}

/// A key for a number that the TypeScript's String(x) would tell apart: -0 is 0, every NaN is one.
fn num_key(v: f64) -> u64 {
    if v == 0.0 {
        0
    } else {
        bits_of(v)
    }
}

/// A key for a material: its colour and opacity (an opacity is never -0 here).
fn mat_key(rgb: u32, opacity: f64) -> (u32, u64) {
    (rgb, num_key(opacity))
}

fn joined(a: &[u8], b: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(a.len() + b.len());
    out.extend_from_slice(a);
    out.extend_from_slice(b);
    out
}

fn prop_size(p: &Prop) -> usize {
    match p {
        Prop::I(_) => 5,
        Prop::L(_) | Prop::D(_) => 9,
        Prop::C(_) => 2,
        Prop::S(v) | Prop::R(v) => 5 + v.len(),
        Prop::Dd(v) => 13 + 8 * v.len(),
        Prop::Ii(v) => 13 + 4 * v.len(),
    }
}

fn put_f64(out: &mut [u8], at: usize, v: f64) {
    out[at..at + 8].copy_from_slice(&bits_of(v).to_le_bytes());
}

/// Writes a property at `at`, returning where the next one starts.
fn write_prop(out: &mut [u8], at: usize, p: &Prop) -> usize {
    let tag = match p {
        Prop::I(_) => b'I',
        Prop::L(_) => b'L',
        Prop::D(_) => b'D',
        Prop::C(_) => b'C',
        Prop::S(_) => b'S',
        Prop::R(_) => b'R',
        Prop::Dd(_) => b'd',
        Prop::Ii(_) => b'i',
    };
    out[at] = tag;
    let q = at + 1;
    match p {
        Prop::I(v) => {
            out[q..q + 4].copy_from_slice(&v.to_le_bytes());
            q + 4
        }
        Prop::L(v) => {
            out[q..q + 8].copy_from_slice(&v.to_le_bytes());
            q + 8
        }
        Prop::D(v) => {
            put_f64(out, q, *v);
            q + 8
        }
        Prop::C(v) => {
            out[q] = if *v { 1 } else { 0 };
            q + 1
        }
        Prop::S(v) | Prop::R(v) => {
            out[q..q + 4].copy_from_slice(&(v.len() as u32).to_le_bytes());
            out[q + 4..q + 4 + v.len()].copy_from_slice(v);
            q + 4 + v.len()
        }
        Prop::Dd(v) => {
            let bytes = 8 * v.len();
            out[q..q + 4].copy_from_slice(&(v.len() as u32).to_le_bytes());
            out[q + 4..q + 8].copy_from_slice(&0u32.to_le_bytes());
            out[q + 8..q + 12].copy_from_slice(&(bytes as u32).to_le_bytes());
            for (k, &x) in v.iter().enumerate() {
                put_f64(out, q + 12 + 8 * k, x);
            }
            q + 12 + bytes
        }
        Prop::Ii(v) => {
            let bytes = 4 * v.len();
            out[q..q + 4].copy_from_slice(&(v.len() as u32).to_le_bytes());
            out[q + 4..q + 8].copy_from_slice(&0u32.to_le_bytes());
            out[q + 8..q + 12].copy_from_slice(&(bytes as u32).to_le_bytes());
            for (k, &x) in v.iter().enumerate() {
                out[q + 12 + 4 * k..q + 16 + 4 * k].copy_from_slice(&x.to_le_bytes());
            }
            q + 12 + bytes
        }
    }
}

fn header_of(wide: bool) -> usize {
    if wide {
        24
    } else {
        12
    }
}

fn null_of(wide: bool) -> usize {
    header_of(wide) + 1
}

fn put_word(out: &mut [u8], at: usize, v: u64, wide: bool) {
    if wide {
        out[at..at + 8].copy_from_slice(&v.to_le_bytes());
    } else {
        out[at..at + 4].copy_from_slice(&(v as u32).to_le_bytes());
    }
}

/// Sizes a record and those inside it, as the TypeScript's layout does.
fn layout(r: &mut Rec, last: bool, wide: bool) -> usize {
    let plen: usize = r.props.iter().map(prop_size).sum();
    let mut size = null_of(wide) + r.name.len() + plen;
    r.plen = plen;
    if !r.children.is_empty() {
        let n = r.children.len();
        for i in 0..n {
            size += layout(&mut r.children[i], i == n - 1, wide);
        }
        size += null_of(wide);
    } else if r.props.is_empty() && !last {
        size += null_of(wide);
    }
    r.size = size;
    size
}

fn write_rec(out: &mut [u8], at: usize, r: &Rec, wide: bool) {
    let word = if wide { 8 } else { 4 };
    put_word(out, at, (at + r.size) as u64, wide);
    put_word(out, at + word, r.props.len() as u64, wide);
    put_word(out, at + 2 * word, r.plen as u64, wide);
    let head = header_of(wide);
    // a Uint8Array keeps the low byte of the name's length
    out[at + head] = (r.name.len() & 0xff) as u8;
    out[at + head + 1..at + head + 1 + r.name.len()].copy_from_slice(&r.name);
    let mut p = at + head + 1 + r.name.len();
    for pr in &r.props {
        p = write_prop(out, p, pr);
    }
    let mut q = p;
    for c in &r.children {
        write_rec(out, q, c, wide);
        q += c.size;
    }
}

fn rec(name: &str, props: Vec<Prop>, children: Vec<Rec>) -> Rec {
    Rec { name: name.as_bytes().to_vec(), props, children, size: 0, plen: 0 }
}

fn rec_b(name: Vec<u8>, props: Vec<Prop>, children: Vec<Rec>) -> Rec {
    Rec { name, props, children, size: 0, plen: 0 }
}

fn s(v: &str) -> Prop {
    Prop::S(v.as_bytes().to_vec())
}

fn entry(name: &str, ty: &str, label: &str, flags: &str, values: Vec<Prop>) -> Rec {
    let mut props = vec![s(name), s(ty), s(label), s(flags)];
    props.extend(values);
    rec("P", props, vec![])
}

fn connect(child: i64, parent: i64) -> Rec {
    rec("C", vec![s("OO"), Prop::L(child), Prop::L(parent)], vec![])
}

/// A Model: a Null for a layer, a group or a symbol's instance, a Mesh for an object; placed by `at` in its parent.
fn model_rec(id: i64, name: &[u8], kind: &str, at: Trs) -> Rec {
    let dbls = |v: [f64; 3]| v.iter().map(|&x| Prop::D(x)).collect::<Vec<_>>();
    rec_b(
        b"Model".to_vec(),
        vec![Prop::L(id), Prop::S(joined(name, SUFFIX_MODEL)), s(kind)],
        vec![
            rec("Version", vec![Prop::I(232)], vec![]),
            rec(
                "Properties70",
                vec![],
                vec![
                    entry("Lcl Translation", "Lcl Translation", "", "A", dbls(at.t)),
                    entry("Lcl Rotation", "Lcl Rotation", "", "A", dbls(at.r)),
                    entry("Lcl Scaling", "Lcl Scaling", "", "A", dbls(at.s)),
                    entry("Visibility", "Visibility", "", "A", vec![Prop::D(1.0)]),
                    entry("InheritType", "enum", "", "", vec![Prop::I(1)]),
                ],
            ),
            rec("MultiLayer", vec![Prop::I(0)], vec![]),
            rec("MultiTake", vec![Prop::I(0)], vec![]),
            rec("Shading", vec![Prop::C(true)], vec![]),
            rec("Culling", vec![s("CullingOff")], vec![]),
        ],
    )
}

/// A Geometry: its vertices and polygons, and a material index for each polygon.
fn geometry_rec(id: i64, name: &[u8], mesh: &Mesh) -> Rec {
    rec_b(
        b"Geometry".to_vec(),
        vec![Prop::L(id), Prop::S(joined(name, SUFFIX_GEOMETRY)), s("Mesh")],
        vec![
            rec("GeometryVersion", vec![Prop::I(124)], vec![]),
            rec("Vertices", vec![Prop::Dd(mesh.verts.clone())], vec![]),
            rec("PolygonVertexIndex", vec![Prop::Ii(mesh.polys.clone())], vec![]),
            rec(
                "LayerElementMaterial",
                vec![Prop::I(0)],
                vec![
                    rec("Version", vec![Prop::I(101)], vec![]),
                    rec("Name", vec![s("")], vec![]),
                    rec("MappingInformationType", vec![s("ByPolygon")], vec![]),
                    rec("ReferenceInformationType", vec![s("IndexToDirect")], vec![]),
                    rec("Materials", vec![Prop::Ii(mesh.mat_of.clone())], vec![]),
                ],
            ),
            rec(
                "Layer",
                vec![Prop::I(0)],
                vec![
                    rec("Version", vec![Prop::I(100)], vec![]),
                    rec(
                        "LayerElement",
                        vec![],
                        vec![rec("Type", vec![s("LayerElementMaterial")], vec![]), rec("TypedIndex", vec![Prop::I(0)], vec![])],
                    ),
                ],
            ),
        ],
    )
}

/// A Phong material: its diffuse colour, its opacity and the transparency that is left.
fn material_rec(id: i64, name: &str, m: Mat) -> Rec {
    let r = ((m.rgb >> 16) & 255) as f64 / 255.0;
    let g = ((m.rgb >> 8) & 255) as f64 / 255.0;
    let b = (m.rgb & 255) as f64 / 255.0;
    rec_b(
        b"Material".to_vec(),
        vec![Prop::L(id), Prop::S(joined(name.as_bytes(), SUFFIX_MATERIAL)), s("")],
        vec![
            rec("Version", vec![Prop::I(102)], vec![]),
            rec("ShadingModel", vec![s("phong")], vec![]),
            rec("MultiLayer", vec![Prop::I(0)], vec![]),
            rec(
                "Properties70",
                vec![],
                vec![
                    entry("DiffuseColor", "Color", "", "A", vec![Prop::D(r), Prop::D(g), Prop::D(b)]),
                    entry("Opacity", "double", "Number", "", vec![Prop::D(m.opacity)]),
                    entry("TransparencyFactor", "double", "Number", "", vec![Prop::D(1.0 - m.opacity)]),
                ],
            ),
        ],
    )
}

/// The Sixteen bytes of a file id, from the time it is written (the TypeScript's linear congruential generator).
fn file_id_of(ms: i64) -> [u8; 16] {
    let mut out = [0u8; 16];
    let low = (ms as i128).rem_euclid(1 << 32) as u32;
    let mut seed = low ^ 0x2545_f491;
    for slot in out.iter_mut() {
        seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        *slot = (seed >> 24) as u8;
    }
    out
}

/// The UTC calendar of a millisecond time: year, month (1 to 12), day, hour, minute, second and millisecond.
fn utc_of(ms: i64) -> [i64; 7] {
    let days = ms.div_euclid(86_400_000);
    let rem = ms.rem_euclid(86_400_000);
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + if m <= 2 { 1 } else { 0 };
    [y, m, d, rem / 3_600_000, (rem / 60_000) % 60, (rem / 1000) % 60, rem % 1000]
}

/// The mesh of a piece list, as the TypeScript's meshOf makes it: vertices shared by position, degenerate triangles
/// dropped, the materials of every piece with a triangle list of at least nine numbers.
fn mesh_of(pieces: &[Piece]) -> Option<Mesh> {
    let mut verts: Vec<f64> = Vec::new();
    let mut index: HashMap<(u64, u64, u64), i32> = HashMap::new();
    let mut polys: Vec<i32> = Vec::new();
    let mut mat_of: Vec<i32> = Vec::new();
    let mut materials: Vec<Mat> = Vec::new();
    let mut local: HashMap<(u32, u64), i32> = HashMap::new();
    for piece in pieces {
        let t = piece.tris;
        let n = t.len();
        if n < 9 {
            continue;
        }
        let m = Mat { rgb: piece.rgb, opacity: piece.opacity };
        let at = *local.entry(mat_key(m.rgb, m.opacity)).or_insert_with(|| {
            materials.push(m);
            (materials.len() - 1) as i32
        });
        let mut i = 0;
        while i + 8 < n {
            let mut corner = [0i32; 3];
            for (k, c) in corner.iter_mut().enumerate() {
                let o = i + 3 * k;
                // z up, mm to y up, cm: (x, y, z) becomes (x, z, -y) / 10
                let x = t.get(o) / 10.0;
                let y = t.get(o + 2) / 10.0;
                let z = (0.0 - t.get(o + 1)) / 10.0;
                let key = (num_key(x), num_key(y), num_key(z));
                let v = match index.get(&key) {
                    Some(&v) => v,
                    None => {
                        let v = index.len() as i32;
                        index.insert(key, v);
                        verts.extend_from_slice(&[x, y, z]);
                        v
                    }
                };
                *c = v;
            }
            if corner[0] == corner[1] || corner[1] == corner[2] || corner[0] == corner[2] {
                i += 9;
                continue;
            }
            polys.extend_from_slice(&[corner[0], corner[1], !corner[2]]);
            mat_of.push(at);
            i += 9;
        }
    }
    if polys.is_empty() {
        return None;
    }
    Some(Mesh { verts, polys, mat_of, materials: Rc::new(materials) })
}

/// The scene's node tree, read from the value the TypeScript sends.
fn scene_of(input: &Value) -> Result<Scene<'_>, String> {
    let now = input.get("now").as_f64().unwrap_or(f64::NAN);
    if !now.is_finite() {
        return Err(to_typescript("the time is not a number"));
    }
    let file_version = input.get("fileVersion").as_f64().unwrap_or(f64::NAN);
    if !(file_version.is_finite() && file_version >= 0.0) {
        return Err(to_typescript("the file version is not a number"));
    }
    let mut objects = Vec::new();
    for o in input.get("objects").as_arr().unwrap_or(&[]) {
        let groups = o
            .get("groups")
            .as_arr()
            .unwrap_or(&[])
            .iter()
            .map(|g| (g.get("key").as_f64().unwrap_or(0.0) as usize, g.get("name").as_bytes().unwrap_or(&[])))
            .collect();
        let mut trs = [0.0; 9];
        let t = floats_of(o.get("trs"));
        if t.len() == 9 {
            for (k, slot) in trs.iter_mut().enumerate() {
                *slot = t.get(k);
            }
        }
        let mut pieces = Vec::new();
        for p in o.get("pieces").as_arr().unwrap_or(&[]) {
            pieces.push(Piece {
                rgb: p.get("rgb").as_f64().unwrap_or(0.0) as u32,
                opacity: p.get("opacity").as_f64().unwrap_or(f64::NAN),
                tris: floats_of(p.get("tris")),
            });
        }
        objects.push(Node {
            name: o.get("name").as_bytes().unwrap_or(&[]),
            groups,
            inst: o.get("inst").as_bool().unwrap_or(false),
            kind: o.get("kind").as_f64().unwrap_or(0.0) as u32,
            symbol: o.get("symbol").as_f64().unwrap_or(0.0) as usize,
            trs,
            pieces,
        });
    }
    let mut symbols = Vec::new();
    for sym in input.get("symbols").as_arr().unwrap_or(&[]) {
        symbols.push(match sym {
            Value::Obj(_) => Some(Symbol {
                name: sym.get("name").as_bytes().unwrap_or(&[]),
                objects: sym.get("objects").nums().unwrap_or_default().iter().map(|&x| x as usize).collect(),
            }),
            _ => None,
        });
    }
    let mut layers = Vec::new();
    for l in input.get("layers").as_arr().unwrap_or(&[]) {
        layers.push((l.get("name").as_bytes().unwrap_or(&[]), l.get("objects").nums().unwrap_or_default().iter().map(|&x| x as usize).collect()));
    }
    Ok(Scene { now: now as i64, file_version: file_version as u32, objects, symbols, layers })
}

/// The builder's state: the records made so far and the ids handed out, as the TypeScript's writer keeps them.
struct Builder {
    last: i64,
    objects: Vec<Rec>,
    conns: Vec<Rec>,
    /// the materials made, in the order they were first connected: (colour, opacity, id)
    materials: Vec<(Mat, i64)>,
    material_at: HashMap<(u32, u64), usize>,
    n_models: i64,
    n_geoms: i64,
    /// each symbol's geometries, by object: the geometry's id and its object's materials
    shared: HashMap<usize, Rc<HashMap<usize, (i64, Rc<Vec<Mat>>)>>>,
}

impl Builder {
    fn id(&mut self) -> i64 {
        self.last += 1;
        self.last
    }

    /// A model's materials, connected in the order its material indexes count them.
    fn connect_materials(&mut self, mats: &[Mat], model: i64) {
        for &m in mats {
            let key = mat_key(m.rgb, m.opacity);
            let at = match self.material_at.get(&key) {
                Some(&at) => at,
                None => {
                    let id = self.id();
                    self.materials.push((m, id));
                    self.material_at.insert(key, self.materials.len() - 1);
                    self.materials.len() - 1
                }
            };
            let mat_id = self.materials[at].1;
            self.conns.push(connect(mat_id, model));
        }
    }

    /// A Mesh model under `parent` showing a Geometry.
    fn mesh_model(&mut self, name: &[u8], parent: i64, geom: i64, mats: &[Mat], at: Trs) {
        let model = self.id();
        self.objects.push(model_rec(model, name, "Mesh", at));
        self.n_models += 1;
        self.conns.push(connect(model, parent));
        self.conns.push(connect(geom, model));
        self.connect_materials(mats, model);
    }

    /// The parent of an object in its groups, made under `root` the first time each group is met.
    fn group_parent(&mut self, groups: &mut HashMap<usize, i64>, root: i64, node: &Node) -> i64 {
        let mut parent = root;
        for &(key, name) in &node.groups {
            let id = match groups.get(&key) {
                Some(&id) => id,
                None => {
                    let id = self.id();
                    groups.insert(key, id);
                    self.objects.push(model_rec(id, name, "Null", NO_MOVE));
                    self.n_models += 1;
                    self.conns.push(connect(id, parent));
                    id
                }
            };
            parent = id;
        }
        parent
    }

    /// Each symbol's objects as Geometries, named after it, made the first time an instance places it.
    fn geometries_of(&mut self, scene: &Scene, k: usize) -> Rc<HashMap<usize, (i64, Rc<Vec<Mat>>)>> {
        if let Some(made) = self.shared.get(&k) {
            return Rc::clone(made);
        }
        let mut made: HashMap<usize, (i64, Rc<Vec<Mat>>)> = HashMap::new();
        if let Some(Some(symbol)) = scene.symbols.get(k) {
            for &oi in &symbol.objects {
                let obj = &scene.objects[oi];
                if obj.inst {
                    continue;
                }
                let Some(mesh) = mesh_of(&obj.pieces) else { continue };
                let geom = self.id();
                self.objects.push(geometry_rec(geom, symbol.name, &mesh));
                self.n_geoms += 1;
                made.insert(oi, (geom, Rc::clone(&mesh.materials)));
            }
        }
        let made = Rc::new(made);
        self.shared.insert(k, Rc::clone(&made));
        made
    }

    /// An object under `parent`: its own Geometry, or the symbol it places sharing the symbol's.
    fn place(&mut self, scene: &Scene, oi: usize, parent: i64, depth: usize) -> Result<(), String> {
        if depth > MAX_DEPTH {
            return Err(to_typescript("symbols nested too deep for the module"));
        }
        let obj = &scene.objects[oi];
        if obj.kind == 1 {
            let k = obj.symbol;
            let Some(Some(symbol)) = scene.symbols.get(k) else { return Err(to_typescript("a placed symbol is missing")) };
            let geoms = self.geometries_of(scene, k);
            let at = Trs { t: [obj.trs[0], obj.trs[1], obj.trs[2]], r: [obj.trs[3], obj.trs[4], obj.trs[5]], s: [obj.trs[6], obj.trs[7], obj.trs[8]] };
            if symbol.objects.len() == 1 {
                if let Some((geom, mats)) = geoms.get(&symbol.objects[0]).cloned() {
                    self.mesh_model(obj.name, parent, geom, &mats, at);
                    return Ok(());
                }
            }
            let null = self.id();
            self.objects.push(model_rec(null, obj.name, "Null", at));
            self.n_models += 1;
            self.conns.push(connect(null, parent));
            let mut groups: HashMap<usize, i64> = HashMap::new();
            for &o in &symbol.objects {
                let member = &scene.objects[o];
                if let Some((geom, mats)) = geoms.get(&o).cloned() {
                    let p = self.group_parent(&mut groups, null, member);
                    self.mesh_model(member.name, p, geom, &mats, NO_MOVE);
                } else if member.inst {
                    let p = self.group_parent(&mut groups, null, member);
                    self.place(scene, o, p, depth + 1)?;
                }
            }
            return Ok(());
        }
        // an object's own faces, or an instance's that no translation, rotation and scale place
        let Some(mesh) = mesh_of(&obj.pieces) else { return Ok(()) };
        let geom = self.id();
        self.objects.push(geometry_rec(geom, obj.name, &mesh));
        self.n_geoms += 1;
        self.mesh_model(obj.name, parent, geom, &mesh.materials, NO_MOVE);
        Ok(())
    }
}

/// The FBX file of a gathered scene (the TypeScript's fbxBytes).
pub fn write_fbx(input: &Value) -> Result<Vec<u8>, String> {
    let scene = scene_of(input)?;
    let file_version = scene.file_version;
    let wide = file_version >= 7500;
    let mut b = Builder {
        last: 1000,
        objects: Vec::new(),
        conns: Vec::new(),
        materials: Vec::new(),
        material_at: HashMap::new(),
        n_models: 0,
        n_geoms: 0,
        shared: HashMap::new(),
    };
    for (name, objs) in &scene.layers {
        let layer = b.id();
        b.objects.push(model_rec(layer, name, "Null", NO_MOVE));
        b.n_models += 1;
        b.conns.push(connect(layer, 0));
        let mut groups: HashMap<usize, i64> = HashMap::new();
        for &oi in objs {
            let p = b.group_parent(&mut groups, layer, &scene.objects[oi]);
            b.place(&scene, oi, p, 0)?;
        }
    }
    let mut mat_records = Vec::new();
    for &(m, id) in &b.materials {
        let pct = if m.opacity < 1.0 { format!(" {}%", js::num_to_string(js::round(m.opacity * 100.0))) } else { String::new() };
        mat_records.push(material_rec(id, &format!("#{:06x}{}", m.rgb, pct), m));
    }
    let doc = b.id();
    let n_mats = b.materials.len() as i64;
    let ms = scene.now;
    let [y, mo, d, h, mi, sec, msec] = utc_of(ms);
    let time_text = format!("{}-{:02}-{:02} {:02}:{:02}:{:02}:{:03}", y, mo, d, h, mi, sec, msec);

    let mut definitions = vec![rec("ObjectType", vec![s("GlobalSettings")], vec![rec("Count", vec![Prop::I(1)], vec![])])];
    if b.n_models != 0 {
        definitions.push(rec(
            "ObjectType",
            vec![s("Model")],
            vec![
                rec("Count", vec![Prop::I(b.n_models as i32)], vec![]),
                rec(
                    "PropertyTemplate",
                    vec![s("FbxNode")],
                    vec![rec(
                        "Properties70",
                        vec![],
                        vec![
                            entry("Lcl Translation", "Lcl Translation", "", "A", vec![Prop::D(0.0), Prop::D(0.0), Prop::D(0.0)]),
                            entry("Lcl Rotation", "Lcl Rotation", "", "A", vec![Prop::D(0.0), Prop::D(0.0), Prop::D(0.0)]),
                            entry("Lcl Scaling", "Lcl Scaling", "", "A", vec![Prop::D(1.0), Prop::D(1.0), Prop::D(1.0)]),
                        ],
                    )],
                ),
            ],
        ));
    }
    if b.n_geoms != 0 {
        definitions.push(rec(
            "ObjectType",
            vec![s("Geometry")],
            vec![
                rec("Count", vec![Prop::I(b.n_geoms as i32)], vec![]),
                rec(
                    "PropertyTemplate",
                    vec![s("FbxMesh")],
                    vec![rec("Properties70", vec![], vec![entry("Color", "ColorRGB", "Color", "", vec![Prop::D(0.8), Prop::D(0.8), Prop::D(0.8)])])],
                ),
            ],
        ));
    }
    if n_mats != 0 {
        definitions.push(rec(
            "ObjectType",
            vec![s("Material")],
            vec![
                rec("Count", vec![Prop::I(n_mats as i32)], vec![]),
                rec(
                    "PropertyTemplate",
                    vec![s("FbxSurfacePhong")],
                    vec![rec(
                        "Properties70",
                        vec![],
                        vec![
                            entry("DiffuseColor", "Color", "", "A", vec![Prop::D(0.8), Prop::D(0.8), Prop::D(0.8)]),
                            entry("Opacity", "double", "Number", "", vec![Prop::D(1.0)]),
                            entry("TransparencyFactor", "double", "Number", "", vec![Prop::D(0.0)]),
                        ],
                    )],
                ),
            ],
        ));
    }

    let mut objects = b.objects;
    objects.extend(mat_records);
    let total_defs = 1 + b.n_models + b.n_geoms + n_mats;
    let mut definitions_rec = vec![rec("Version", vec![Prop::I(100)], vec![]), rec("Count", vec![Prop::I(total_defs as i32)], vec![])];
    definitions_rec.extend(definitions);
    let time_fields = [("Year", y), ("Month", mo), ("Day", d), ("Hour", h), ("Minute", mi), ("Second", sec), ("Millisecond", msec)];

    let mut top: Vec<Rec> = vec![
        rec(
            "FBXHeaderExtension",
            vec![],
            vec![
                rec("FBXHeaderVersion", vec![Prop::I(1003)], vec![]),
                rec("FBXVersion", vec![Prop::I(file_version as i32)], vec![]),
                rec(
                    "CreationTimeStamp",
                    vec![],
                    std::iter::once(rec("Version", vec![Prop::I(1000)], vec![]))
                        .chain(time_fields.iter().map(|&(name, v)| rec(name, vec![Prop::I(v as i32)], vec![])))
                        .collect(),
                ),
                rec("Creator", vec![s("Rodeo")], vec![]),
            ],
        ),
        rec("FileId", vec![Prop::R(file_id_of(ms).to_vec())], vec![]),
        rec("CreationTime", vec![s(&time_text)], vec![]),
        rec("Creator", vec![s("Rodeo")], vec![]),
        rec(
            "GlobalSettings",
            vec![],
            vec![
                rec("Version", vec![Prop::I(1000)], vec![]),
                rec(
                    "Properties70",
                    vec![],
                    vec![
                        entry("UpAxis", "int", "Integer", "", vec![Prop::I(1)]),
                        entry("UpAxisSign", "int", "Integer", "", vec![Prop::I(1)]),
                        entry("FrontAxis", "int", "Integer", "", vec![Prop::I(2)]),
                        entry("FrontAxisSign", "int", "Integer", "", vec![Prop::I(1)]),
                        entry("CoordAxis", "int", "Integer", "", vec![Prop::I(0)]),
                        entry("CoordAxisSign", "int", "Integer", "", vec![Prop::I(1)]),
                        entry("OriginalUpAxis", "int", "Integer", "", vec![Prop::I(2)]),
                        entry("OriginalUpAxisSign", "int", "Integer", "", vec![Prop::I(1)]),
                        entry("UnitScaleFactor", "double", "Number", "", vec![Prop::D(1.0)]),
                        entry("OriginalUnitScaleFactor", "double", "Number", "", vec![Prop::D(1.0)]),
                        entry("AmbientColor", "ColorRGB", "Color", "", vec![Prop::D(0.0), Prop::D(0.0), Prop::D(0.0)]),
                        entry("TimeMode", "enum", "", "", vec![Prop::I(11)]),
                        entry("TimeSpanStart", "KTime", "Time", "", vec![Prop::L(0)]),
                        entry("TimeSpanStop", "KTime", "Time", "", vec![Prop::L(0)]),
                        entry("CustomFrameRate", "double", "Number", "", vec![Prop::D(24.0)]),
                    ],
                ),
            ],
        ),
        rec(
            "Documents",
            vec![],
            vec![
                rec("Count", vec![Prop::I(1)], vec![]),
                rec("Document", vec![Prop::L(doc), s("Scene"), s("Scene")], vec![rec("RootNode", vec![Prop::L(0)], vec![])]),
            ],
        ),
        rec("References", vec![], vec![]),
        rec("Definitions", vec![], definitions_rec),
        rec("Objects", vec![], objects),
        rec("Connections", vec![], b.conns),
        rec("Takes", vec![], vec![rec("Current", vec![s("")], vec![])]),
    ];

    // size the whole file first: the header, the top level and its null record, then the footer
    let mut body = 27;
    let n = top.len();
    for (i, r) in top.iter_mut().enumerate() {
        body += layout(r, i == n - 1, wide);
    }
    let foot_id = body + null_of(wide);
    let ofs = foot_id + FOOTER_ID.len() + 4;
    let mut pad = ((ofs + 15) & !15) - ofs;
    if pad == 0 {
        pad = 16;
    }
    let version_at = ofs + pad;
    let total = version_at + 4 + 120 + FOOTER_MAGIC.len();

    let mut out = vec![0u8; total];
    out[..MAGIC.len()].copy_from_slice(&MAGIC);
    out[23..27].copy_from_slice(&file_version.to_le_bytes());
    let mut at = 27;
    for r in &top {
        write_rec(&mut out, at, r, wide);
        at += r.size;
    }
    out[foot_id..foot_id + FOOTER_ID.len()].copy_from_slice(&FOOTER_ID);
    out[version_at..version_at + 4].copy_from_slice(&file_version.to_le_bytes());
    out[version_at + 4 + 120..version_at + 4 + 120 + FOOTER_MAGIC.len()].copy_from_slice(&FOOTER_MAGIC);
    Ok(out)
}
