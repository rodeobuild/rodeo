//! The glTF writer's pure step (../../src/write.ts, glbBytes) in Rust: the same binary glTF, to the byte, from the GlbScene
//! that gatherGlb makes. Operation 5 of lib.rs writes [scene]. Each number of the JSON is written as JSON.stringify
//! writes it (rodeo_format::json), and every float is stored as a 32-bit float, as the TypeScript's Float32Arrays store it.
//! A colour that is not ASCII is handed back to the TypeScript (its trim and its regular expression are read as ASCII here).
//!
//! The binary chunk is built in one buffer as the meshes are read: each mesh's corners and normals are computed into two
//! buffers reused from mesh to mesh, and their bytes appended to the chunk, so no float is copied more than once.

use std::collections::HashMap;

use rodeo_format::json::{self, J};
use rodeo_format::{js, wasm::to_typescript, Value};

const M_PER_MM: f64 = 0.001;
const FLOAT: f64 = 5126.0;
const ARRAY_BUFFER: f64 = 34962.0;
const TRIANGLES: f64 = 4.0;
/// The colour white, what a colour that doesn't read is.
const WHITE: [f64; 3] = [1.0, 1.0, 1.0];

/// One mesh of a layer: its name, colour, opacity and triangles.
struct Mesh<'a> {
    name: Vec<u16>,
    color: String,
    opacity: f64,
    tris: &'a [f32],
}

/// One layer: its name and its meshes, in order.
struct Group<'a> {
    name: Vec<u16>,
    meshes: Vec<Mesh<'a>>,
}

/// A node of the file, as the TypeScript's nodes array holds it: a layer (with its children) or a mesh's node.
enum NodeRec {
    Layer { name: Vec<u16>, children: Vec<f64> },
    Mesh { name: Vec<u16>, mesh: f64 },
}

/// A material: its base colour (None when white and opaque, which glTF's default is) and whether it blends.
struct Material {
    factor: Option<[f64; 4]>,
    blend: bool,
}

/// An accessor: its buffer view, its count and its bounds.
struct Accessor {
    view: usize,
    count: usize,
    min: [f64; 3],
    max: [f64; 3],
}

/// A key for a number a JavaScript string key would tell apart: -0 is 0, every NaN is one.
fn num_key(v: f64) -> u64 {
    if v == 0.0 {
        0
    } else if v.is_nan() {
        0x7ff8_0000_0000_0000
    } else {
        v.to_bits()
    }
}

/// The sRGB transfer function's linear value of a channel (the TypeScript's linear).
fn linear(c: f64) -> f64 {
    if c < 0.04045 {
        c * 0.0773993808
    } else {
        js::pow(c * 0.9478672986 + 0.0521327014, 2.4)
    }
}

/// A CSS hex colour (#rgb or #rrggbb, case-insensitive, after trimming) as linear RGB; white when it is neither.
fn linear_rgb(hex: &str) -> [f64; 3] {
    let t = js::trim(hex);
    let digits = match t.strip_prefix('#') {
        Some(d) if (d.len() == 3 || d.len() == 6) && d.bytes().all(|c| c.is_ascii_hexdigit()) => d,
        _ => return WHITE,
    };
    let h: String = if digits.len() == 3 { digits.chars().flat_map(|c| [c, c]).collect() } else { digits.to_string() };
    let n = u32::from_str_radix(&h, 16).unwrap_or(0);
    [linear(((n >> 16) & 255) as f64 / 255.0), linear(((n >> 8) & 255) as f64 / 255.0), linear((n & 255) as f64 / 255.0)]
}

/// The corners in glTF's axes and metres, each stored as a 32-bit float, into `out` (positionsOf). Returns whether any is NaN.
fn positions_into(t: &[f32], out: &mut Vec<f32>) -> bool {
    out.clear();
    out.resize(t.len(), 0.0);
    let mut nan = false;
    for (d, s) in out.chunks_exact_mut(3).zip(t.chunks_exact(3)) {
        d[0] = (s[0] as f64 * M_PER_MM) as f32;
        d[1] = (s[2] as f64 * M_PER_MM) as f32;
        d[2] = ((-(s[1] as f64)) * M_PER_MM) as f32;
        nan |= d[0].is_nan() | d[1].is_nan() | d[2].is_nan();
    }
    nan
}

/// Normalises one vector of a normal in place, as the TypeScript's unit does: length || 1, the product stored as a 32-bit float.
#[inline]
fn unit3(c: &mut [f32], zero: &mut bool) {
    let (x, y, z) = (c[0] as f64, c[1] as f64, c[2] as f64);
    let length = (x * x + y * y + z * z).sqrt();
    if length == 0.0 {
        *zero = true;
    }
    // length || 1: zero and NaN both read as 1
    let d = if length == 0.0 || length.is_nan() { 1.0 } else { length };
    let s = 1.0 / d;
    c[0] = (x * s) as f32;
    c[1] = (y * s) as f32;
    c[2] = (z * s) as f32;
}

/// Each corner's face normal, unit length, as the TypeScript's normalsOf computes it, every value a 32-bit float, into `n`.
/// `p` holds whole triangles (nine numbers each), checked by the caller.
fn normals_into(p: &[f32], n: &mut Vec<f32>) {
    n.clear();
    n.resize(p.len(), 0.0);
    for (dst, c) in n.chunks_exact_mut(9).zip(p.chunks_exact(9)) {
        let (ax, ay, az) = (c[0] as f64, c[1] as f64, c[2] as f64);
        let (bx, by, bz) = (c[3] as f64, c[4] as f64, c[5] as f64);
        let (cx, cy, cz) = (c[6] as f64, c[7] as f64, c[8] as f64);
        let (ux, uy, uz) = (cx - bx, cy - by, cz - bz);
        let (vx, vy, vz) = (ax - bx, ay - by, az - bz);
        let k = [(uy * vz - uz * vy) as f32, (uz * vx - ux * vz) as f32, (ux * vy - uy * vx) as f32];
        for corner in dst.chunks_exact_mut(3) {
            corner.copy_from_slice(&k);
        }
    }
    let mut zero = false;
    for corner in n.chunks_exact_mut(3) {
        unit3(corner, &mut zero);
    }
    // a triangle with no area keeps (0, 0, 0) until the end; then, if any has, every normal is made unit length once more
    // and those become (1, 0, 0), as glTF needs unit normals
    if zero {
        for corner in n.chunks_exact_mut(3) {
            if corner[0] == 0.0 && corner[1] == 0.0 && corner[2] == 0.0 {
                corner[0] = 1.0;
            } else {
                unit3(corner, &mut zero);
            }
        }
    }
}

/// The smallest and largest value of each of x, y and z (bounds). Read as 32-bit floats: a float's order and its
/// conversion to 64 bits are the same either way (no corner is NaN here), so the bounds are the TypeScript's.
fn bounds_of(v: &[f32]) -> ([f64; 3], [f64; 3]) {
    let mut min = [f32::INFINITY; 3];
    let mut max = [f32::NEG_INFINITY; 3];
    for corner in v.chunks_exact(3) {
        for k in 0..3 {
            let x = corner[k];
            if x < min[k] {
                min[k] = x;
            }
            if x > max[k] {
                max[k] = x;
            }
        }
    }
    ([min[0] as f64, min[1] as f64, min[2] as f64], [max[0] as f64, max[1] as f64, max[2] as f64])
}

fn key(s: &str) -> Vec<u16> {
    s.encode_utf16().collect()
}

fn obj(pairs: Vec<(&str, J)>) -> J {
    J::Obj(pairs.into_iter().map(|(k, v)| (key(k), v)).collect())
}

fn text(s: &str) -> J {
    J::Str(key(s))
}

fn num(x: f64) -> J {
    J::Num(x)
}

fn units(v: &Value) -> Vec<u16> {
    match v {
        Value::Str(s) => s.encode_utf16().collect(),
        Value::Str16(u) => u.clone(),
        _ => Vec::new(),
    }
}

/// The groups of the scene as the TypeScript's gatherGlb gives them. A mesh whose numbers are not whole triangles is
/// handed back, as the TypeScript reads a short triangle with undefined corners.
fn groups_of(input: &Value) -> Result<Vec<Group<'_>>, String> {
    let mut out = Vec::new();
    for g in input.get("groups").as_arr().unwrap_or(&[]) {
        let mut meshes = Vec::new();
        for m in g.get("meshes").as_arr().unwrap_or(&[]) {
            let color = m.get("color").as_str().unwrap_or("").to_string();
            if !color.is_ascii() {
                return Err(to_typescript("a colour that is not ASCII"));
            }
            let tris: &[f32] = match m.get("triangles") {
                Value::F32s(t) => t,
                _ => return Err(to_typescript("the triangles are not a Float32Array")),
            };
            if tris.len() % 9 != 0 {
                return Err(to_typescript("the triangles are not whole triangles"));
            }
            meshes.push(Mesh {
                name: units(m.get("name")),
                color,
                opacity: m.get("opacity").as_f64().unwrap_or(f64::NAN),
                tris,
            });
        }
        out.push(Group { name: units(g.get("name")), meshes });
    }
    Ok(out)
}

/// Appends a float array's bytes, as little-endian 32-bit floats, to the binary chunk.
fn push_floats(bin: &mut Vec<u8>, v: &[f32]) {
    let start = bin.len();
    bin.resize(start + v.len() * 4, 0);
    for (d, x) in bin[start..].chunks_exact_mut(4).zip(v) {
        d.copy_from_slice(&x.to_le_bytes());
    }
}

/// Appends a VEC3 float accessor over its own buffer view to the binary chunk: the view, the accessor, and the bytes.
fn push_accessor(v: &[f32], bin: &mut Vec<u8>, views: &mut Vec<(usize, usize)>, accessors: &mut Vec<Accessor>) -> usize {
    views.push((bin.len(), v.len() * 4));
    let (min, max) = bounds_of(v);
    accessors.push(Accessor { view: views.len() - 1, count: v.len() / 3, min, max });
    push_floats(bin, v);
    accessors.len() - 1
}

/// The binary glTF of a scene (the TypeScript's glbBytes).
pub fn write_glb(input: &Value) -> Result<Value, String> {
    let groups = groups_of(input)?;
    let mut nodes: Vec<NodeRec> = Vec::new();
    let mut scene_nodes: Vec<f64> = Vec::new();
    let mut materials: Vec<Material> = Vec::new();
    let mut material_of: HashMap<(String, u64), usize> = HashMap::new();
    // the meshes: each one's primitive's material and its POSITION and NORMAL accessors
    let mut meshes: Vec<(usize, usize, usize)> = Vec::new();
    let mut accessors: Vec<Accessor> = Vec::new();
    // each buffer view: its byte offset and length
    let mut views: Vec<(usize, usize)> = Vec::new();
    // the binary chunk, and the two buffers each mesh's corners and normals are computed in
    // sized up front: a corner and a normal a float each, so the chunk is eight bytes a number of the meshes
    let numbers: usize = groups.iter().flat_map(|g| g.meshes.iter()).map(|m| m.tris.len()).sum();
    let largest = groups.iter().flat_map(|g| g.meshes.iter()).map(|m| m.tris.len()).max().unwrap_or(0);
    let mut bin: Vec<u8> = Vec::with_capacity(numbers * 8);
    let mut pos: Vec<f32> = Vec::with_capacity(largest);
    let mut nrm: Vec<f32> = Vec::with_capacity(largest);
    for g in &groups {
        let index = nodes.len();
        nodes.push(NodeRec::Layer { name: g.name.clone(), children: Vec::new() });
        scene_nodes.push(index as f64);
        for m in &g.meshes {
            let k = (m.color.clone(), num_key(m.opacity));
            let material = match material_of.get(&k) {
                Some(&at) => at,
                None => {
                    let [r, gg, b] = linear_rgb(&m.color);
                    let factor = [r, gg, b, m.opacity];
                    let white = factor.iter().all(|&c| c == 1.0);
                    materials.push(Material { factor: if white { None } else { Some(factor) }, blend: m.opacity < 1.0 });
                    let at = materials.len() - 1;
                    material_of.insert(k, at);
                    at
                }
            };
            let positions_nan = positions_into(m.tris, &mut pos);
            normals_into(&pos, &mut nrm);
            // a NaN's sign comes from its arithmetic, which the engine decides (the TypeScript's negation keeps it, the
            // module's does not), so a scene with a NaN corner or normal is written by the TypeScript
            if positions_nan || nrm.iter().any(|v| v.is_nan()) {
                return Err(to_typescript("a NaN corner: the sign of a NaN is the engine's, so the TypeScript writes it"));
            }
            let position = push_accessor(&pos, &mut bin, &mut views, &mut accessors);
            let normal = push_accessor(&nrm, &mut bin, &mut views, &mut accessors);
            meshes.push((material, position, normal));
            let mesh_index = meshes.len() - 1;
            let child = nodes.len();
            if let NodeRec::Layer { children, .. } = &mut nodes[index] {
                children.push(child as f64);
            }
            nodes.push(NodeRec::Mesh { name: m.name.clone(), mesh: mesh_index as f64 });
        }
    }
    let node_json: Vec<J> = nodes
        .iter()
        .map(|n| match n {
            NodeRec::Layer { name, children } => {
                J::Obj(vec![(key("name"), J::Str(name.clone())), (key("children"), J::Arr(children.iter().map(|&c| num(c)).collect()))])
            }
            NodeRec::Mesh { name, mesh } => J::Obj(vec![(key("name"), J::Str(name.clone())), (key("mesh"), num(*mesh))]),
        })
        .collect();
    let scene_json = if scene_nodes.is_empty() {
        J::Obj(vec![])
    } else {
        obj(vec![("nodes", J::Arr(scene_nodes.iter().map(|&n| num(n)).collect()))])
    };
    let mut top: Vec<(&str, J)> = vec![
        ("asset", obj(vec![("version", text("2.0")), ("generator", text("@rodeo.build/gltf"))])),
        ("scenes", J::Arr(vec![scene_json])),
        ("scene", num(0.0)),
    ];
    if !nodes.is_empty() {
        top.push(("nodes", J::Arr(node_json)));
    }
    if !views.is_empty() {
        top.push((
            "bufferViews",
            J::Arr(
                views
                    .iter()
                    .map(|&(at, len)| {
                        obj(vec![
                            ("buffer", num(0.0)),
                            ("byteOffset", num(at as f64)),
                            ("byteLength", num(len as f64)),
                            ("target", num(ARRAY_BUFFER)),
                            ("byteStride", num(12.0)),
                        ])
                    })
                    .collect(),
            ),
        ));
        top.push(("buffers", J::Arr(vec![obj(vec![("byteLength", num(bin.len() as f64))])])));
        top.push((
            "accessors",
            J::Arr(
                accessors
                    .iter()
                    .map(|a| {
                        obj(vec![
                            ("bufferView", num(a.view as f64)),
                            ("componentType", num(FLOAT)),
                            ("count", num(a.count as f64)),
                            ("max", J::Arr(a.max.iter().map(|&x| num(x)).collect())),
                            ("min", J::Arr(a.min.iter().map(|&x| num(x)).collect())),
                            ("type", text("VEC3")),
                        ])
                    })
                    .collect(),
            ),
        ));
        top.push((
            "materials",
            J::Arr(
                materials
                    .iter()
                    .map(|m| {
                        let mut prm = Vec::new();
                        if let Some(f) = m.factor {
                            prm.push((key("baseColorFactor"), J::Arr(f.iter().map(|&x| num(x)).collect())));
                        }
                        prm.push((key("metallicFactor"), num(0.0)));
                        prm.push((key("roughnessFactor"), num(0.8)));
                        let mut pairs = vec![(key("pbrMetallicRoughness"), J::Obj(prm))];
                        if m.blend {
                            pairs.push((key("alphaMode"), text("BLEND")));
                        }
                        pairs.push((key("doubleSided"), J::Bool(true)));
                        J::Obj(pairs)
                    })
                    .collect(),
            ),
        ));
        top.push((
            "meshes",
            J::Arr(
                meshes
                    .iter()
                    .map(|&(material, position, normal)| {
                        let primitive = obj(vec![
                            ("mode", num(TRIANGLES)),
                            ("attributes", obj(vec![("POSITION", num(position as f64)), ("NORMAL", num(normal as f64))])),
                            ("material", num(material as f64)),
                        ]);
                        obj(vec![("primitives", J::Arr(vec![primitive]))])
                    })
                    .collect(),
            ),
        ));
    }
    let json_top = J::Obj(top.into_iter().map(|(k, v)| (key(k), v)).collect());
    let mut json_text: Vec<u16> = Vec::new();
    json::stringify(&json_top, &mut json_text);
    let text_bytes = String::from_utf16_lossy(&json_text).into_bytes();
    Ok(Value::Bytes(glb_bytes(&text_bytes, &bin)))
}

/// The GLB container: its header, the JSON chunk padded with spaces and the binary chunk padded with zeros, to 4 bytes.
fn glb_bytes(text: &[u8], bin: &[u8]) -> Vec<u8> {
    let json_length = (text.len() + 3) & !3;
    let bin_padded = (bin.len() + 3) & !3;
    let total = 12 + 8 + json_length + if !bin.is_empty() { 8 + bin_padded } else { 0 };
    let mut out: Vec<u8> = Vec::with_capacity(total);
    out.extend_from_slice(&0x46546c67u32.to_le_bytes());
    out.extend_from_slice(&2u32.to_le_bytes());
    out.extend_from_slice(&(total as u32).to_le_bytes());
    out.extend_from_slice(&(json_length as u32).to_le_bytes());
    out.extend_from_slice(&0x4e4f534au32.to_le_bytes());
    out.extend_from_slice(text);
    out.resize(20 + json_length, 0x20);
    if !bin.is_empty() {
        out.extend_from_slice(&(bin_padded as u32).to_le_bytes());
        out.extend_from_slice(&0x004e4942u32.to_le_bytes());
        out.extend_from_slice(bin);
        out.resize(total, 0);
    }
    out
}
