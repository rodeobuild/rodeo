//! ../../src/read.ts in Rust, step for step: the MilkShape 3D reader (.ms3d), versions 3 and 4. The layout and the
//! reasons for each rule are in read.ts; this follows its steps in the same order, with JavaScript's number and text
//! rules (rodeo_format::js), and format's decodeLatin1 for the names.

use rodeo_format::text::{base_key, decode_latin1};
use crate::flat;
use rodeo_codecs::picture::picture_of;
use rodeo_format::{Obj, Value};
use std::collections::HashMap;

const VERTEX_SIZE: usize = 15;
const TRIANGLE_SIZE: usize = 70;
const MATERIAL_SIZE: usize = 361;

/// cstring(bytes, at, len): the bytes up to the first zero within len, as windows-1252. Reads past the file's end
/// count as not zero, and the text is cut at the file's end, as subarray cuts it.
fn cstring(b: &[u8], at: usize, len: usize) -> String {
    let mut end = at;
    while end < at + len && b.get(end) != Some(&0) {
        end += 1;
    }
    decode_latin1(&b[at.min(b.len())..end.min(b.len())])
}

/// The cursor over the file, with the `need` that throws when a read would pass its end.
struct Rd<'a> {
    b: &'a [u8],
    p: usize,
}

const CUT_SHORT: &str = "the MilkShape 3D file is cut short";

impl Rd<'_> {
    fn need(&self, n: usize) -> Result<(), String> {
        if self.p + n > self.b.len() {
            return Err(CUT_SHORT.into());
        }
        Ok(())
    }
    fn u16(&mut self) -> Result<u16, String> {
        self.need(2)?;
        let v = u16::from_le_bytes([self.b[self.p], self.b[self.p + 1]]);
        self.p += 2;
        Ok(v)
    }
    fn f32(&mut self) -> Result<f64, String> {
        self.need(4)?;
        let v = f32::from_le_bytes([self.b[self.p], self.b[self.p + 1], self.b[self.p + 2], self.b[self.p + 3]]);
        self.p += 4;
        Ok(v as f64)
    }
}

struct Material {
    diffuse: [f64; 4],
    transparency: f64,
    texture: String,
}

/// The textures a read makes, in the order it first loads them, with the warnings for those it cannot.
#[derive(Default)]
struct Textures {
    list: Vec<Value>,
    index: HashMap<String, usize>,
    warnings: Vec<String>,
}

impl Textures {
    /// loadTexture(path): the index of the texture in the list, or None (with a warning) when it can't be read.
    fn load(&mut self, files: &[(&str, &[u8])], path: &str) -> Option<usize> {
        if let Some(&hit) = self.index.get(path) {
            return Some(hit);
        }
        let base = base_key(path);
        // the last picked file with that base name wins, as the loop over the Map leaves it
        let mut found: Option<&[u8]> = None;
        for &(k, v) in files {
            if base_key(k) == base {
                found = Some(v);
            }
        }
        let Some(found) = found else {
            self.warnings.push(format!("texture \"{path}\" is not among the picked files"));
            return None;
        };
        let Some((image, mime)) = picture_of(found, path) else {
            self.warnings.push(format!("texture \"{path}\" is not a PNG, JPEG, WebP, GIF, BMP or readable TGA"));
            return None;
        };
        let leaf = path.rsplit(['/', '\\']).next().unwrap_or(path);
        let name = match leaf.rfind('.') {
            Some(dot) if dot > 0 => &leaf[..dot],
            _ => leaf,
        };
        self.list.push(Value::from(Obj::new().set("name", name).set("image", image).set("mime", mime).set("size", 1u32)));
        self.index.insert(path.to_string(), self.list.len() - 1);
        Some(self.list.len() - 1)
    }
}

/// readMs3d(bytes, name, files): the file's parts, a MeshModel as read.ts gives it, or the message read.ts throws.
/// `files` are the picked files' names and bytes, in the order the program gave them (a Map's order).
pub fn read_ms3d(bytes: &[u8], _name: &str, files: &[(&str, &[u8])]) -> Result<Value, String> {
    if bytes.len() < 14 || cstring(bytes, 0, 10) != "MS3D000000" {
        return Err("not a MilkShape 3D file: it does not start MS3D000000".into());
    }
    let version = i32::from_le_bytes([bytes[10], bytes[11], bytes[12], bytes[13]]);
    if version != 3 && version != 4 {
        return Err(format!("MilkShape 3D version {version} is not read: 3 and 4"));
    }
    let mut r = Rd { b: bytes, p: 14 };

    let nv = r.u16()? as usize;
    r.need(nv * VERTEX_SIZE)?;
    let mut verts: Vec<[f64; 3]> = Vec::new();
    for _ in 0..nv {
        r.p += 1; // flags
        verts.push([r.f32()?, r.f32()?, r.f32()?]);
        r.p += 2; // bone id, reference count
    }

    let nt = r.u16()? as usize;
    r.need(nt * TRIANGLE_SIZE)?;
    let mut tris: Vec<([usize; 3], [f64; 3], [f64; 3])> = Vec::new();
    for _ in 0..nt {
        r.p += 2; // flags
        let v = [r.u16()? as usize, r.u16()? as usize, r.u16()? as usize];
        r.p += 36; // vertex normals
        let s = [r.f32()?, r.f32()?, r.f32()?];
        let t = [r.f32()?, r.f32()?, r.f32()?];
        r.p += 2; // smoothing group, group index
        tris.push((v, s, t));
    }

    let ng = r.u16()? as usize;
    let mut groups: Vec<(String, Vec<usize>, i8)> = Vec::new();
    for _ in 0..ng {
        r.p += 1; // flags
        r.need(32)?;
        let gname = cstring(bytes, r.p, 32);
        r.p += 32;
        let n = r.u16()? as usize;
        r.need(n * 2 + 1)?;
        let mut idx: Vec<usize> = Vec::new();
        for _ in 0..n {
            idx.push(r.u16()? as usize);
        }
        let material = bytes[r.p] as i8;
        r.p += 1;
        groups.push((gname, idx, material));
    }

    let nm = r.u16()? as usize;
    r.need(nm * MATERIAL_SIZE)?;
    let mut materials: Vec<Material> = Vec::new();
    for _ in 0..nm {
        r.p += 32; // name
        r.p += 16; // ambient
        let diffuse = [r.f32()?, r.f32()?, r.f32()?, r.f32()?];
        r.p += 16 + 16; // specular, emissive
        r.p += 4; // shininess
        let transparency = r.f32()?;
        r.p += 1; // mode
        let texture = cstring(bytes, r.p, 128);
        r.p += 128 + 128; // texture, alpha map
        materials.push(Material { diffuse, transparency, texture });
    }

    let mut skipped = Obj::new();
    // animation header: fps, current time, total frames, then the joint count
    r.p += 12;
    let mut joints = 0u16;
    if r.p + 2 <= bytes.len() {
        joints = r.u16()?;
    }
    if joints != 0 {
        skipped.put("joint", joints as u32);
    }

    let mut textures = Textures::default();
    let mut parts: Vec<Value> = Vec::new();
    for (gi, (gname, tri_ids, material)) in groups.iter().enumerate() {
        let name = if gname.is_empty() { format!("group {}", gi + 1) } else { gname.clone() };
        let mat = if *material >= 0 && (*material as usize) < materials.len() { Some(&materials[*material as usize]) } else { None };
        let mut color: Option<(f64, f64, f64)> = None;
        let mut opacity: Option<f64> = None;
        let mut texture: Option<usize> = None;
        if let Some(m) = mat {
            color = Some((m.diffuse[0], m.diffuse[1], m.diffuse[2]));
            if m.transparency > 0.0 && m.transparency < 1.0 {
                opacity = Some(m.transparency);
            }
            if !m.texture.is_empty() {
                texture = textures.load(files, &m.texture);
            }
        }
        let textured = texture.is_some();

        let mut faces: Vec<f64> = Vec::new();
        let mut uvs: Vec<f64> = Vec::new();
        for &ti in tri_ids {
            let Some((v, s, t)) = tris.get(ti) else {
                return Err(format!("group \"{gname}\" uses triangle {ti}, but the file has {nt}"));
            };
            let mut pts = [[0.0f64; 3]; 3];
            for k in 0..3 {
                match verts.get(v[k]) {
                    Some(p) => pts[k] = *p,
                    None => return Err(format!("a triangle uses vertex {}, but the file has {nv}", v[k])),
                }
            }
            faces.extend_from_slice(&[
                pts[0][0], pts[0][1], pts[0][2], pts[1][0], pts[1][1], pts[1][2], pts[2][0], pts[2][1], pts[2][2],
            ]);
            if textured {
                uvs.extend_from_slice(&[s[0], t[0], s[1], t[1], s[2], t[2]]);
            }
        }
        if faces.is_empty() {
            continue;
        }
        let (xyz, starts) = flat::runs(&faces, 9);
        let faces_n = starts.len();
        let mut part = Obj::new()
            .set("name", name)
            .set("xyz", Value::F64s(xyz))
            .set("starts", Value::U32s(starts))
            .set_opt("color", color.map(|(r, g, b)| Obj::new().set("r", r).set("g", g).set("b", b)))
            .set_opt("opacity", opacity)
            .set_opt("texture", texture);
        if textured {
            let (u, us) = flat::runs(&uvs, 6);
            let follows = us.len() == faces_n;
            part = part.set("uvs", Value::F64s(u)).set_opt("uvStarts", (!follows).then(|| Value::U32s(us)));
        }
        parts.push(Value::from(part));
    }

    if parts.is_empty() {
        return Err("the MilkShape 3D file has no triangles to draw".into());
    }
    let warnings = textures.warnings;
    let texture_list = textures.list;
    Ok(Obj::new()
        .set("parts", Value::Arr(parts))
        .set("skipped", skipped)
        .set_opt("textures", (!texture_list.is_empty()).then(|| Value::Arr(texture_list)))
        .set_opt("warnings", (!warnings.is_empty()).then(|| Value::from(warnings)))
        .into())
}
