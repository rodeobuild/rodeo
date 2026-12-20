//! The 3DS writer (../../src/write.ts's export3ds) step for step: the chunks of the file from each mesh's triangles and its
//! material, which the TypeScript gathers from the drawing (the document's meshes, their colours and see-through
//! percentages, and the key write.ts makes of a material).

use rodeo_format::js;
use std::collections::HashMap;

/// the most vertices (and faces) one 3DS mesh holds
const MAX_VERTS: usize = 65535;
const M_PER_MM: f64 = 0.001;

const MAIN: u16 = 0x4d4d;
const VERSION: u16 = 0x0002;
const EDITOR: u16 = 0x3d3d;
const MESH_VERSION: u16 = 0x3d3e;
const MASTER_SCALE: u16 = 0x0100;
const MATERIAL: u16 = 0xafff;
const MAT_NAME: u16 = 0xa000;
const MAT_AMBIENT: u16 = 0xa010;
const MAT_DIFFUSE: u16 = 0xa020;
const MAT_TRANSPARENCY: u16 = 0xa050;
const COLOR_24: u16 = 0x0011;
const PERCENT_INT: u16 = 0x0030;
const OBJECT: u16 = 0x4000;
const TRIMESH: u16 = 0x4100;
const VERTICES: u16 = 0x4110;
const FACES: u16 = 0x4120;
const FACE_MATERIAL: u16 = 0x4130;
const LOCAL_AXES: u16 = 0x4160;
/// all three edges of a face drawn
const FACE_EDGES: u16 = 0x0007;

/// A chunk: its id, a u16, and its length, a u32 with its own six bytes, then its body (the bytes given, in order).
fn chunk(id: u16, body: &[Vec<u8>]) -> Vec<u8> {
    let len: usize = body.iter().map(|b| b.len()).sum::<usize>() + 6;
    let mut out = Vec::with_capacity(len);
    out.extend_from_slice(&id.to_le_bytes());
    out.extend_from_slice(&(len as u32).to_le_bytes());
    for b in body {
        out.extend_from_slice(b);
    }
    out
}

/// `setUint16` of each value (ToUint16: the value's integer, wrapped).
fn u16s(v: &[f64]) -> Vec<u8> {
    let mut out = Vec::with_capacity(2 * v.len());
    for x in v {
        out.extend_from_slice(&((js::to_uint32(*x) & 0xffff) as u16).to_le_bytes());
    }
    out
}

/// `setFloat32` of each value, a NaN as the canonical quiet NaN (write.ts does the same).
fn f32s(v: &[f64]) -> Vec<u8> {
    let mut out = Vec::with_capacity(4 * v.len());
    for x in v {
        let bits = if x.is_nan() { 0x7fc0_0000u32 } else { (*x as f32).to_bits() };
        out.extend_from_slice(&bits.to_le_bytes());
    }
    out
}

/// A NUL-terminated name; the names written here are ASCII.
fn name(s: &str) -> Vec<u8> {
    let mut out = s.as_bytes().to_vec();
    out.push(0);
    out
}

/// `t[i]` as a float, or NaN past the end (where write.ts's `undefined` gives NaN).
fn at(t: &[f32], i: usize) -> f64 {
    t.get(i).map_or(f64::NAN, |x| *x as f64)
}

/// One part of a mesh: its vertices (x, y, z, metres) and its faces as three vertex indices each.
struct Part {
    verts: Vec<f64>,
    faces: Vec<usize>,
}

/// write.ts's `parts`: a mesh's triangles as shared vertices and faces, a new part when the next face could take the
/// vertex count past MAX_VERTS. A corner's vertex is shared when its three numbers read the same to six places.
fn parts_of(t: &[f32]) -> Vec<Part> {
    let mut out: Vec<Part> = Vec::new();
    let mut cur = Part { verts: Vec::new(), faces: Vec::new() };
    let mut index: HashMap<String, usize> = HashMap::new();
    // one key's text, made in place for each corner (its text is cloned only when the corner is new)
    let mut key = String::with_capacity(40);
    let mut i = 0;
    while i < t.len() {
        if index.len() + 3 > MAX_VERTS || cur.faces.len() / 3 + 1 > MAX_VERTS {
            out.push(std::mem::replace(&mut cur, Part { verts: Vec::new(), faces: Vec::new() }));
            index = HashMap::new();
        }
        let mut corner = [0usize; 3];
        for (c, slot) in corner.iter_mut().enumerate() {
            let k = 3 * c;
            let (x, y, z) = (at(t, i + k) * M_PER_MM, at(t, i + k + 1) * M_PER_MM, at(t, i + k + 2) * M_PER_MM);
            key.clear();
            js::push_fixed(&mut key, x, 6);
            key.push(',');
            js::push_fixed(&mut key, y, 6);
            key.push(',');
            js::push_fixed(&mut key, z, 6);
            let n = match index.get(key.as_str()) {
                Some(n) => *n,
                None => {
                    let n = index.len();
                    index.insert(key.clone(), n);
                    cur.verts.extend_from_slice(&[x, y, z]);
                    n
                }
            };
            *slot = n;
        }
        if corner[0] != corner[1] && corner[1] != corner[2] && corner[0] != corner[2] {
            cur.faces.extend_from_slice(&corner);
        }
        i += 9;
    }
    if !cur.faces.is_empty() {
        out.push(cur);
    }
    out.retain(|p| !p.faces.is_empty());
    out
}

/// `count.toString(36).toUpperCase()`.
fn base36(mut n: usize) -> String {
    const DIGITS: &[u8] = b"0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
    let mut out = Vec::new();
    loop {
        out.push(DIGITS[n % 36]);
        n /= 36;
        if n == 0 {
            break;
        }
    }
    out.reverse();
    String::from_utf8(out).unwrap_or_default()
}

/// One mesh of the drawing as write.ts's export3ds reads it: its triangles, its material's key, and the material's
/// colour (`parseInt` of its hex, 0 when none) and see-through percentage.
pub struct Mesh<'a> {
    pub key: &'a str,
    pub colour: f64,
    pub transparency: f64,
    pub triangles: &'a [f32],
}

/// export3ds: the materials in the order their keys are first met, then each mesh's parts as objects.
pub fn export(meshes: &[Mesh]) -> Vec<u8> {
    let mut editor: Vec<Vec<u8>> = vec![chunk(MESH_VERSION, &[u32_bytes(3)]), chunk(MASTER_SCALE, &[f32s(&[1.0])])];
    let mut materials: HashMap<&str, String> = HashMap::new();
    for m in meshes {
        if materials.contains_key(m.key) {
            continue;
        }
        let material = format!("MAT{}", materials.len() + 1);
        materials.insert(m.key, material.clone());
        let n = m.colour as u32;
        let rgb = || chunk(COLOR_24, &[vec![((n >> 16) & 255) as u8, ((n >> 8) & 255) as u8, (n & 255) as u8]]);
        editor.push(chunk(
            MATERIAL,
            &[
                chunk(MAT_NAME, &[name(&material)]),
                chunk(MAT_AMBIENT, &[rgb()]),
                chunk(MAT_DIFFUSE, &[rgb()]),
                chunk(MAT_TRANSPARENCY, &[chunk(PERCENT_INT, &[u16s(&[m.transparency])])]),
            ],
        ));
    }
    let mut count = 0usize;
    for m in meshes {
        let material = materials.get(m.key).cloned().unwrap_or_default();
        for p in parts_of(m.triangles) {
            count += 1;
            let n = p.faces.len() / 3;
            let mut list = vec![n as f64];
            for f in p.faces.chunks_exact(3) {
                list.extend_from_slice(&[f[0] as f64, f[1] as f64, f[2] as f64, FACE_EDGES as f64]);
            }
            let mut material_indices = vec![n as f64];
            material_indices.extend((0..n).map(|i| i as f64));
            let faces = chunk(FACES, &[u16s(&list), chunk(FACE_MATERIAL, &[name(&material), u16s(&material_indices)])]);
            let mesh = chunk(
                TRIMESH,
                &[
                    chunk(VERTICES, &[u16s(&[(p.verts.len() / 3) as f64]), f32s(&p.verts)]),
                    faces,
                    chunk(LOCAL_AXES, &[f32s(&[1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0])]),
                ],
            );
            let object_name: String = format!("OBJ{}", base36(count)).chars().take(10).collect();
            editor.push(chunk(OBJECT, &[name(&object_name), mesh]));
        }
    }
    chunk(MAIN, &[chunk(VERSION, &[u32_bytes(3)]), chunk(EDITOR, &editor)])
}

fn u32_bytes(v: u32) -> Vec<u8> {
    v.to_le_bytes().to_vec()
}
