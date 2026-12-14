//! The glTF writer's pure step (../../src/write.ts, glbBytes) in Rust: the same binary glTF, to the byte, from the GlbScene
//! that gatherGlb makes. Operation 5 of lib.rs writes [scene]. Each number of the JSON is written as JSON.stringify
//! writes it (rodeo_format::js::push_num), and every float is stored as a 32-bit float, as the TypeScript's Float32Arrays
//! store it. A colour that is not ASCII is handed back to the TypeScript (its trim and its regular expression are read as
//! ASCII here).
//!
//! The JSON is written straight into one String as its bytes are needed: the keys are fixed text, the names are copied
//! from the input as UTF-8 (escaped as JSON.stringify escapes them), and no JSON tree or UTF-16 copy is made. The binary
//! chunk is built in one buffer as the meshes are read: each mesh's corners and normals are computed into two buffers
//! reused from mesh to mesh, and their bytes appended to the chunk, so no float is copied more than once.

use std::collections::HashMap;
use std::fmt::Write as _;

use rodeo_format::{js, wasm::to_typescript, Value};

const M_PER_MM: f64 = 0.001;
const FLOAT: f64 = 5126.0;
const ARRAY_BUFFER: f64 = 34962.0;
const TRIANGLES: f64 = 4.0;
/// The colour white, what a colour that doesn't read is.
const WHITE: [f64; 3] = [1.0, 1.0, 1.0];

/// One mesh of a layer: its name (as the input holds it), colour, opacity and triangles.
struct Mesh<'a> {
    name: &'a Value,
    color: &'a str,
    opacity: f64,
    tris: &'a [f32],
}

/// One layer: its name and its meshes, in order.
struct Group<'a> {
    name: &'a Value,
    meshes: Vec<Mesh<'a>>,
}

/// A node of the file, as the TypeScript's nodes array holds it: a layer (with its children) or a mesh's node.
enum NodeRec<'a> {
    Layer { name: &'a Value, children: Vec<f64> },
    Mesh { name: &'a Value, mesh: f64 },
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
    // a triangle's three corners share one normal, so it is made unit length once and its three copies stored
    let mut zero = false;
    for c in p.chunks_exact(9) {
        let (ax, ay, az) = (c[0] as f64, c[1] as f64, c[2] as f64);
        let (bx, by, bz) = (c[3] as f64, c[4] as f64, c[5] as f64);
        let (cx, cy, cz) = (c[6] as f64, c[7] as f64, c[8] as f64);
        let (ux, uy, uz) = (cx - bx, cy - by, cz - bz);
        let (vx, vy, vz) = (ax - bx, ay - by, az - bz);
        let mut k = [(uy * vz - uz * vy) as f32, (uz * vx - ux * vz) as f32, (ux * vy - uy * vx) as f32];
        unit3(&mut k, &mut zero);
        n.extend_from_slice(&k);
        n.extend_from_slice(&k);
        n.extend_from_slice(&k);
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

/// A number as JSON.stringify writes it into `out`: a non-finite one is null.
fn num(out: &mut String, x: f64) {
    if x.is_finite() {
        js::push_num(out, x);
    } else {
        out.push_str("null");
    }
}

/// A numbers list as a JSON array's items (no brackets), separated by commas.
fn nums(out: &mut String, xs: &[f64]) {
    for (i, &x) in xs.iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        num(out, x);
    }
}

/// One character as JSON.stringify writes it inside a string: the escapes it takes, a control character as \u00xx, the
/// rest as it is.
fn escape_char(out: &mut String, c: char) {
    match c {
        '"' => out.push_str("\\\""),
        '\\' => out.push_str("\\\\"),
        '\u{8}' => out.push_str("\\b"),
        '\u{c}' => out.push_str("\\f"),
        '\n' => out.push_str("\\n"),
        '\r' => out.push_str("\\r"),
        '\t' => out.push_str("\\t"),
        c if (c as u32) < 0x20 => {
            let _ = write!(out, "\\u{:04x}", c as u32);
        }
        c => out.push(c),
    }
}

/// A name's text as it is quoted: the input's name when it is a string (its characters are written as they are, escaped
/// as above), its units when it is a UTF-16 string (a lone surrogate escaped as \udxxx), and nothing else (an empty name).
fn write_name(out: &mut String, v: &Value) {
    out.push('"');
    match v {
        Value::Str(s) => {
            for c in s.chars() {
                escape_char(out, c);
            }
        }
        Value::Str16(u) => {
            for r in char::decode_utf16(u.iter().copied()) {
                match r {
                    Ok(c) => escape_char(out, c),
                    Err(e) => {
                        let _ = write!(out, "\\u{:04x}", e.unpaired_surrogate());
                    }
                }
            }
        }
        _ => {}
    }
    out.push('"');
}

/// The groups of the scene as the TypeScript's gatherGlb gives them. A mesh whose numbers are not whole triangles is
/// handed back, as the TypeScript reads a short triangle with undefined corners.
fn groups_of(input: &Value) -> Result<Vec<Group<'_>>, String> {
    let mut out = Vec::new();
    for g in input.get("groups").as_arr().unwrap_or(&[]) {
        let mut meshes = Vec::new();
        for m in g.get("meshes").as_arr().unwrap_or(&[]) {
            let color = m.get("color").as_str().unwrap_or("");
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
            meshes.push(Mesh { name: m.get("name"), color, opacity: m.get("opacity").as_f64().unwrap_or(f64::NAN), tris });
        }
        out.push(Group { name: g.get("name"), meshes });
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
    let mut material_of: HashMap<(&str, u64), usize> = HashMap::new();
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
        nodes.push(NodeRec::Layer { name: g.name, children: Vec::new() });
        scene_nodes.push(index as f64);
        for m in &g.meshes {
            let k = (m.color, num_key(m.opacity));
            let material = match material_of.get(&k) {
                Some(&at) => at,
                None => {
                    let [r, gg, b] = linear_rgb(m.color);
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
            nodes.push(NodeRec::Mesh { name: m.name, mesh: mesh_index as f64 });
        }
    }

    // the JSON, in the key order JSON.stringify gives the TypeScript's object
    let mut json = String::with_capacity(512 + nodes.len() * 64 + accessors.len() * 160 + materials.len() * 120 + meshes.len() * 120);
    json.push_str("{\"asset\":{\"version\":\"2.0\",\"generator\":\"@rodeo.build/gltf\"},\"scenes\":[");
    if scene_nodes.is_empty() {
        json.push_str("{}");
    } else {
        json.push_str("{\"nodes\":[");
        nums(&mut json, &scene_nodes);
        json.push_str("]}");
    }
    json.push_str("],\"scene\":0");
    if !nodes.is_empty() {
        json.push_str(",\"nodes\":[");
        for (i, n) in nodes.iter().enumerate() {
            if i > 0 {
                json.push(',');
            }
            match n {
                NodeRec::Layer { name, children } => {
                    json.push_str("{\"name\":");
                    write_name(&mut json, name);
                    json.push_str(",\"children\":[");
                    nums(&mut json, children);
                    json.push_str("]}");
                }
                NodeRec::Mesh { name, mesh } => {
                    json.push_str("{\"name\":");
                    write_name(&mut json, name);
                    json.push_str(",\"mesh\":");
                    num(&mut json, *mesh);
                    json.push('}');
                }
            }
        }
        json.push(']');
    }
    if !views.is_empty() {
        json.push_str(",\"bufferViews\":[");
        for (i, &(at, len)) in views.iter().enumerate() {
            if i > 0 {
                json.push(',');
            }
            json.push_str("{\"buffer\":0,\"byteOffset\":");
            num(&mut json, at as f64);
            json.push_str(",\"byteLength\":");
            num(&mut json, len as f64);
            let _ = write!(json, ",\"target\":{},\"byteStride\":12}}", ARRAY_BUFFER);
        }
        json.push(']');
        json.push_str(",\"buffers\":[{\"byteLength\":");
        num(&mut json, bin.len() as f64);
        json.push_str("}]");
        json.push_str(",\"accessors\":[");
        for (i, a) in accessors.iter().enumerate() {
            if i > 0 {
                json.push(',');
            }
            json.push_str("{\"bufferView\":");
            num(&mut json, a.view as f64);
            json.push_str(",\"componentType\":");
            num(&mut json, FLOAT);
            json.push_str(",\"count\":");
            num(&mut json, a.count as f64);
            json.push_str(",\"max\":[");
            nums(&mut json, &a.max);
            json.push_str("],\"min\":[");
            nums(&mut json, &a.min);
            json.push_str("],\"type\":\"VEC3\"}");
        }
        json.push(']');
        json.push_str(",\"materials\":[");
        for (i, m) in materials.iter().enumerate() {
            if i > 0 {
                json.push(',');
            }
            json.push_str("{\"pbrMetallicRoughness\":{");
            if let Some(f) = m.factor {
                json.push_str("\"baseColorFactor\":[");
                nums(&mut json, &f);
                json.push_str("],");
            }
            json.push_str("\"metallicFactor\":0,\"roughnessFactor\":0.8}");
            if m.blend {
                json.push_str(",\"alphaMode\":\"BLEND\"");
            }
            json.push_str(",\"doubleSided\":true}");
        }
        json.push(']');
        json.push_str(",\"meshes\":[");
        for (i, &(material, position, normal)) in meshes.iter().enumerate() {
            if i > 0 {
                json.push(',');
            }
            json.push_str("{\"primitives\":[{\"mode\":");
            num(&mut json, TRIANGLES);
            json.push_str(",\"attributes\":{\"POSITION\":");
            num(&mut json, position as f64);
            json.push_str(",\"NORMAL\":");
            num(&mut json, normal as f64);
            json.push_str("},\"material\":");
            num(&mut json, material as f64);
            json.push_str("}]}");
        }
        json.push(']');
    }
    json.push('}');
    Ok(Value::Bytes(glb_bytes(json.as_bytes(), &bin)))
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
