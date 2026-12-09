//! The glTF writer's pure step (../../src/write.ts, glbBytes) in Rust: the same binary glTF, to the byte, from the GlbScene
//! that gatherGlb makes. Operation 5 of lib.rs writes [scene]. Each number of the JSON is written as JSON.stringify
//! writes it (rodeo_format::json), and every float is stored as a 32-bit float, as the TypeScript's Float32Arrays store it.
//! A colour that is not ASCII is handed back to the TypeScript (its trim and its regular expression are read as ASCII here).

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

/// The corners in glTF's axes and metres, each stored as a 32-bit float (positionsOf).
fn positions_of(t: &[f32]) -> Vec<f32> {
    let mut p = vec![0f32; t.len()];
    let mut i = 0;
    while i < t.len() {
        p[i] = (t[i] as f64 * M_PER_MM) as f32;
        p[i + 1] = (t[i + 2] as f64 * M_PER_MM) as f32;
        p[i + 2] = ((-(t[i + 1] as f64)) * M_PER_MM) as f32;
        i += 3;
    }
    p
}

/// Each corner's face normal, unit length, as the TypeScript's normalsOf computes it, every value a 32-bit float.
fn normals_of(p: &[f32]) -> Vec<f32> {
    let mut n = vec![0f32; p.len()];
    let mut i = 0;
    while i + 8 < p.len() {
        let (ax, ay, az) = (p[i] as f64, p[i + 1] as f64, p[i + 2] as f64);
        let (bx, by, bz) = (p[i + 3] as f64, p[i + 4] as f64, p[i + 5] as f64);
        let (cx, cy, cz) = (p[i + 6] as f64, p[i + 7] as f64, p[i + 8] as f64);
        let (ux, uy, uz) = (cx - bx, cy - by, cz - bz);
        let (vx, vy, vz) = (ax - bx, ay - by, az - bz);
        let c = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
        for k in [0usize, 3, 6] {
            n[i + k] = c[0] as f32;
            n[i + k + 1] = c[1] as f32;
            n[i + k + 2] = c[2] as f32;
        }
        i += 9;
    }
    let mut zero = false;
    let unit = |n: &mut [f32], i: usize, zero: &mut bool| {
        let (x, y, z) = (n[i] as f64, n[i + 1] as f64, n[i + 2] as f64);
        let length = (x * x + y * y + z * z).sqrt();
        if length == 0.0 {
            *zero = true;
        }
        // length || 1: zero and NaN both read as 1
        let d = if length == 0.0 || length.is_nan() { 1.0 } else { length };
        let s = 1.0 / d;
        n[i] = (x * s) as f32;
        n[i + 1] = (y * s) as f32;
        n[i + 2] = (z * s) as f32;
    };
    let mut i = 0;
    while i < n.len() {
        unit(&mut n[..], i, &mut zero);
        i += 3;
    }
    if zero {
        let mut i = 0;
        while i < n.len() {
            if n[i] == 0.0 && n[i + 1] == 0.0 && n[i + 2] == 0.0 {
                n[i] = 1.0;
            } else {
                unit(&mut n, i, &mut zero);
            }
            i += 3;
        }
    }
    n
}

/// The smallest and largest value of each of x, y and z (bounds).
fn bounds_of(v: &[f32]) -> ([f64; 3], [f64; 3]) {
    let mut min = [f64::INFINITY; 3];
    let mut max = [f64::NEG_INFINITY; 3];
    let mut i = 0;
    while i < v.len() {
        for k in 0..3 {
            let x = v[i + k] as f64;
            if x < min[k] {
                min[k] = x;
            }
            if x > max[k] {
                max[k] = x;
            }
        }
        i += 3;
    }
    (min, max)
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

/// The groups of the scene as the TypeScript's gatherGlb gives them.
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
    let mut chunks: Vec<Vec<f32>> = Vec::new();
    let mut offset = 0usize;
    let mut accessor = |v: &[f32], views: &mut Vec<(usize, usize)>, accessors: &mut Vec<Accessor>, chunks: &mut Vec<Vec<f32>>| -> usize {
        views.push((offset, v.len() * 4));
        chunks.push(v.to_vec());
        offset += v.len() * 4;
        let (min, max) = bounds_of(v);
        accessors.push(Accessor { view: views.len() - 1, count: v.len() / 3, min, max });
        accessors.len() - 1
    };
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
            let positions = positions_of(m.tris);
            let normals = normals_of(&positions);
            // a NaN's sign comes from its arithmetic, which the engine decides (the TypeScript's negation keeps it, the
            // module's does not), so a scene with a NaN corner or normal is written by the TypeScript
            if positions.iter().chain(normals.iter()).any(|v| v.is_nan()) {
                return Err(to_typescript("a NaN corner: the sign of a NaN is the engine's, so the TypeScript writes it"));
            }
            let position = accessor(&positions, &mut views, &mut accessors, &mut chunks);
            let normal = accessor(&normals, &mut views, &mut accessors, &mut chunks);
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
        top.push(("buffers", J::Arr(vec![obj(vec![("byteLength", num(offset as f64))])])));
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
    Ok(Value::Bytes(glb_bytes(&text_bytes, &chunks, offset)))
}

/// The GLB container: its header, the JSON chunk padded with spaces and the binary chunk padded with zeros, to 4 bytes.
fn glb_bytes(text: &[u8], chunks: &[Vec<f32>], bin_length: usize) -> Vec<u8> {
    let json_length = (text.len() + 3) & !3;
    let bin_padded = (bin_length + 3) & !3;
    let total = 12 + 8 + json_length + if bin_length != 0 { 8 + bin_padded } else { 0 };
    let mut out = vec![0u8; total];
    out[0..4].copy_from_slice(&0x46546c67u32.to_le_bytes());
    out[4..8].copy_from_slice(&2u32.to_le_bytes());
    out[8..12].copy_from_slice(&(total as u32).to_le_bytes());
    out[12..16].copy_from_slice(&(json_length as u32).to_le_bytes());
    out[16..20].copy_from_slice(&0x4e4f534au32.to_le_bytes());
    out[20..20 + text.len()].copy_from_slice(text);
    for b in &mut out[20 + text.len()..20 + json_length] {
        *b = 0x20;
    }
    if bin_length != 0 {
        let mut at = 20 + json_length;
        out[at..at + 4].copy_from_slice(&(bin_padded as u32).to_le_bytes());
        out[at + 4..at + 8].copy_from_slice(&0x004e4942u32.to_le_bytes());
        at += 8;
        for c in chunks {
            for x in c {
                out[at..at + 4].copy_from_slice(&x.to_le_bytes());
                at += 4;
            }
        }
    }
    out
}
