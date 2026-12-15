//! read.ts's parse3ds and parse3dsZip, step for step: the same chunks, the same parts, pictures, views and lights, the
//! same warnings in the same order, and the same keys in the same order. Every byte read is bounds-checked (DataView's
//! RangeError, here "Offset is outside the bounds of the DataView"), though the chunk walk keeps each read inside its chunk.

use rodeo_codecs::tga::tga_png;
use rodeo_codecs::unzip::unzip;
use rodeo_format::js::{self, num_to_string as s};
use rodeo_format::text::decode_latin1;
use rodeo_format::{Obj, Value};
use std::collections::HashMap;
use std::f64::consts::PI;

type R<T> = Result<T, String>;

const MAIN: u16 = 0x4d4d;
const MASTER_SCALE: u16 = 0x0100;
const EDITOR: u16 = 0x3d3d;
const MATERIAL: u16 = 0xafff;
const MAT_NAME: u16 = 0xa000;
const MAT_DIFFUSE: u16 = 0xa020;
const MAT_TRANSPARENCY: u16 = 0xa050;
const MAT_TEXMAP: u16 = 0xa200;
const MAP_NAME: u16 = 0xa300;
const MAP_TILING: u16 = 0xa351;
const MAP_USCALE: u16 = 0xa354;
const MAP_VSCALE: u16 = 0xa356;
const MAP_UOFFSET: u16 = 0xa358;
const MAP_VOFFSET: u16 = 0xa35a;
const COLOR_F: u16 = 0x0010;
const COLOR_24: u16 = 0x0011;
const COLOR_24_GAMMA: u16 = 0x0012;
const COLOR_F_GAMMA: u16 = 0x0013;
const PCT_INT: u16 = 0x0030;
const PCT_FLOAT: u16 = 0x0031;
const OBJECT: u16 = 0x4000;
const TRIMESH: u16 = 0x4100;
const VERTICES: u16 = 0x4110;
const FACES: u16 = 0x4120;
const FACE_MATERIAL: u16 = 0x4130;
const TEX_VERTS: u16 = 0x4140;
const LIGHT: u16 = 0x4600;
const LIGHT_SPOT: u16 = 0x4610;
const LIGHT_OFF: u16 = 0x4620;
const LIGHT_MULTIPLIER: u16 = 0x465b;
const CAMERA: u16 = 0x4700;

/// the tiling flags of a map (assimp reads the same two): mirrored, or a decal (not repeated)
const TILE_MIRROR: u16 = 0x2;
const TILE_DECAL: u16 = 0x10;

/// the camera's aspect (width over height) when the file gives none: 4:3, the usual still frame
const CAMERA_ASPECT: f64 = 4.0 / 3.0;
/// the near plane of a camera read from a file, in millimetres (0.1 of a metre)
const CAMERA_NEAR_MM: f64 = 100.0;

#[derive(Clone, Copy)]
struct Chunk {
    id: u16,
    body: usize,
    end: usize,
}

/// The file's bytes, read as a DataView reads them (little-endian), each read checked.
struct Bytes<'a>(&'a [u8]);

impl<'a> Bytes<'a> {
    fn at(&self, i: usize, n: usize) -> R<&'a [u8]> {
        self.0.get(i..i + n).ok_or_else(|| js::DATAVIEW_OUTSIDE.to_string())
    }

    fn u8(&self, i: usize) -> R<u8> {
        Ok(self.at(i, 1)?[0])
    }

    fn u16(&self, i: usize) -> R<u16> {
        let b = self.at(i, 2)?;
        Ok(u16::from_le_bytes([b[0], b[1]]))
    }

    fn u32(&self, i: usize) -> R<u32> {
        let b = self.at(i, 4)?;
        Ok(u32::from_le_bytes([b[0], b[1], b[2], b[3]]))
    }

    fn f32(&self, i: usize) -> R<f64> {
        Ok(f32::from_bits(self.u32(i)?) as f64)
    }

    /// The chunks from `start` to `end`: each chunk's id, where its body starts and where it ends.
    fn chunks(&self, start: usize, end: usize) -> R<Vec<Chunk>> {
        let mut out = Vec::new();
        let mut at = start;
        while at + 6 <= end {
            let id = self.u16(at)?;
            let length = self.u32(at + 2)? as u64;
            if length < 6 || at as u64 + length > end as u64 {
                break;
            }
            out.push(Chunk { id, body: at + 6, end: at + length as usize });
            at += length as usize;
        }
        Ok(out)
    }

    /// A zero-ended text from `at` (within `end`), and the position after its zero (at most `end`).
    fn cstring(&self, at: usize, end: usize) -> R<(String, usize)> {
        let mut z = at;
        while z < end && self.0.get(z).is_some_and(|&b| b != 0) {
            z += 1;
        }
        let text = decode_latin1(self.at(at, z - at)?);
        Ok((text, (z + 1).min(end)))
    }
}

fn find(list: &[Chunk], id: u16) -> Option<Chunk> {
    list.iter().find(|c| c.id == id).copied()
}

/// read.ts's picMime: the image type of a file's first bytes, for the types a browser opens as they are.
fn pic_mime(b: &[u8]) -> Option<&'static str> {
    if b.len() >= 8 && b[0] == 0x89 && b[1] == 0x50 && b[2] == 0x4e && b[3] == 0x47 {
        return Some("image/png");
    }
    if b.len() >= 3 && b[0] == 0xff && b[1] == 0xd8 && b[2] == 0xff {
        return Some("image/jpeg");
    }
    if b.len() >= 4 && b[0] == 0x47 && b[1] == 0x49 && b[2] == 0x46 && b[3] == 0x38 {
        return Some("image/gif");
    }
    if b.len() >= 2 && b[0] == 0x42 && b[1] == 0x4d {
        return Some("image/bmp");
    }
    None
}

/// The last part of a path, split at either slash (read.ts's split(/[\\/]/).pop()).
fn last_segment(path: &str) -> String {
    path.rsplit(|c| c == '\\' || c == '/').next().unwrap_or("").to_string()
}

/// A file's base name in lower case (read.ts's picKey).
fn pic_key(path: &str) -> String {
    last_segment(path).to_lowercase()
}

/// Unit vector of `v`, or None when it has no length.
fn unit_of(v: [f64; 3]) -> Option<[f64; 3]> {
    let len = js::hypot3(v[0], v[1], v[2]);
    if len > 0.0 {
        Some([v[0] / len, v[1] / len, v[2] / len])
    } else {
        None
    }
}

/// Cross product a x b.
fn cross(a: [f64; 3], b: [f64; 3]) -> [f64; 3] {
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}

/// read.ts's clamp01: a finite number in 0 to 1, else 0.
fn clamp01(v: f64) -> f64 {
    if v.is_finite() {
        js::min(1.0, js::max(0.0, v))
    } else {
        0.0
    }
}

/// A 3DS camera as a view, in millimetres, z up (read.ts's cameraView).
fn camera_view(name: String, p: [f64; 3], target: [f64; 3], roll: f64, lens: f64) -> Option<View> {
    let dir = unit_of([target[0] - p[0], target[1] - p[1], target[2] - p[2]])?;
    // the up vector: world z, or y for a camera that looks straight up or down
    let base = if dir[2].abs() < 0.999 { [0.0, 0.0, 1.0] } else { [0.0, 1.0, 0.0] };
    let d = dir[0] * base[0] + dir[1] * base[1] + dir[2] * base[2];
    let mut up = unit_of([base[0] - d * dir[0], base[1] - d * dir[1], base[2] - d * dir[2]]).unwrap_or([0.0, 0.0, 1.0]);
    // the bank angle turns the up and right vectors about the view direction
    let a = (roll * PI) / 180.0;
    let mut right = cross(dir, up);
    up = [
        up[0] * js::cos(a) + right[0] * js::sin(a),
        up[1] * js::cos(a) + right[1] * js::sin(a),
        up[2] * js::cos(a) + right[2] * js::sin(a),
    ];
    right = cross(dir, up);
    // a lens of 0, or one that gives no angle inside 0 to 180 degrees, is the default 45
    let fov = if lens > 0.0 && 2400.0 / lens < 180.0 { 2400.0 / lens } else { 45.0 };
    let across = CAMERA_NEAR_MM * js::tan((fov * PI) / 360.0);
    let top = across / CAMERA_ASPECT;
    let mm = |v: [f64; 3]| [v[0] * 1000.0, v[1] * 1000.0, v[2] * 1000.0];
    Some(View {
        name,
        location: mm(p),
        direction: dir,
        up,
        right,
        frustum: [-across, across, -top, top, CAMERA_NEAR_MM],
        target: mm(target),
    })
}

#[derive(Clone, Copy, Default)]
struct Uv {
    su: f64,
    sv: f64,
    ou: f64,
    ov: f64,
}

#[derive(Clone, Default)]
struct Material {
    colour: Option<[f64; 3]>,
    opacity: Option<f64>,
    map: Option<String>,
    uv: Option<Uv>,
    tiling: Option<&'static str>,
}

/// What a face needs of its material, copied out so the faces can be read while textures are made.
#[derive(Clone, Copy)]
struct MatInfo {
    has_map: bool,
    colour: Option<[f64; 3]>,
    opacity: Option<f64>,
    uv: Uv,
}

struct View {
    name: String,
    location: [f64; 3],
    direction: [f64; 3],
    up: [f64; 3],
    right: [f64; 3],
    /// left, right, bottom, top, near
    frustum: [f64; 5],
    target: [f64; 3],
}

struct Light {
    kind: &'static str,
    name: String,
    on: bool,
    brightness: f64,
    at: [f64; 3],
    direction: Option<[f64; 3]>,
    color: Option<[f64; 3]>,
    /// (spread, beam), both or neither
    cone: Option<(f64, f64)>,
}

struct Texture {
    name: String,
    image: Vec<u8>,
    mime: &'static str,
}

struct Part {
    name: String,
    /// nine numbers a face: its three corners' x, y, z
    faces: Vec<f64>,
    material: Option<String>,
    texture: Option<i64>,
    /// six numbers a face: its three corners' u, v
    uvs: Option<Vec<f64>>,
    color: Option<[f64; 3]>,
    opacity: Option<f64>,
}

fn rgb(c: [f64; 3]) -> Value {
    Obj::new().set("r", c[0]).set("g", c[1]).set("b", c[2]).into()
}

/// The count with thousands separated by commas, as `toLocaleString("en")` gives it.
fn en_grouped(n: usize) -> String {
    let digits = n.to_string();
    let mut out = String::new();
    for (i, ch) in digits.chars().enumerate() {
        if i > 0 && (digits.len() - i) % 3 == 0 {
            out.push(',');
        }
        out.push(ch);
    }
    out
}

/// read.ts's parse3ds state: the file, the materials, the pictures and what is collected from it.
struct State<'a> {
    d: Bytes<'a>,
    files: &'a [(String, Vec<u8>)],
    warnings: Vec<String>,
    skipped: Vec<(&'static str, f64)>,
    views: Vec<View>,
    lights: Vec<Light>,
    textures: Vec<Texture>,
    texture_of: HashMap<String, i64>,
    material_ids: HashMap<String, usize>,
    mats: Vec<Material>,
    pictures: HashMap<String, usize>,
    plain_faces: usize,
}

impl State<'_> {
    fn count(&mut self, kind: &'static str) {
        match self.skipped.iter_mut().find(|(k, _)| *k == kind) {
            Some(slot) => slot.1 += 1.0,
            None => self.skipped.push((kind, 1.0)),
        }
    }

    /// read.ts's textureFor: the picture a material maps, made the first time a face of it asks (-1 when there is none).
    fn texture_for(&mut self, mat_name: &str) -> i64 {
        if let Some(&made) = self.texture_of.get(mat_name) {
            return made;
        }
        let mut index: i64 = -1;
        let mat = self.material_ids.get(mat_name).map(|&i| self.mats[i].clone());
        if let Some(map) = mat.as_ref().and_then(|m| m.map.clone()) {
            let who = if mat_name.is_empty() { "its material".to_string() } else { mat_name.to_string() };
            let key = pic_key(&map);
            let mut image: Option<Vec<u8>> = None;
            let mut mime: Option<&'static str> = None;
            let files = self.files;
            match self.pictures.get(&key).map(|&i| files[i].1.as_slice()) {
                None => self.warnings.push(format!("texture image {key} is not with the 3DS, so {who} is drawn plain")),
                Some(b) => {
                    if let Some(m) = pic_mime(b) {
                        image = Some(b.to_vec());
                        mime = Some(m);
                    } else if map.to_ascii_lowercase().ends_with(".tga") {
                        // a TGA is the usual 3DS picture: decoded to a PNG the browser shows
                        match tga_png(b) {
                            Ok(png) => {
                                image = Some(png);
                                mime = Some("image/png");
                            }
                            Err(e) => self.warnings.push(format!("texture image {key} is a TGA Rodeo cannot read ({e}), so {who} is drawn plain")),
                        }
                    } else {
                        self.warnings.push(format!("texture image {key} is not a PNG, JPEG, GIF or BMP, so {who} is drawn plain"));
                    }
                }
            }
            if let (Some(image), Some(mime)) = (image, mime) {
                if let Some(t) = mat.as_ref().and_then(|m| m.tiling) {
                    self.warnings.push(format!("{who} maps a {} picture, which is drawn repeating", if t == "mirror" { "mirrored" } else { "decal" }));
                }
                let name = if mat_name.is_empty() { key.clone() } else { mat_name.to_string() };
                self.textures.push(Texture { name, image, mime });
                index = self.textures.len() as i64 - 1;
            }
        }
        self.texture_of.insert(mat_name.to_string(), index);
        index
    }

    /// read.ts's lightOf: a LIGHT chunk as a light named after its object, or None when its position is cut short.
    fn light_of(&self, name: &str, c: Chunk) -> R<Option<Light>> {
        if c.end - c.body < 12 {
            return Ok(None);
        }
        let d = &self.d;
        let f = |at: usize| d.f32(at);
        let at = [f(c.body)?, f(c.body + 4)?, f(c.body + 8)?];
        let mut color: Option<[f64; 3]> = None;
        let mut multiplier = 1.0;
        let mut off = false;
        let mut spot: Option<([f64; 3], f64, f64)> = None;
        for v in d.chunks(c.body + 12, c.end)? {
            if (v.id == COLOR_F || v.id == COLOR_F_GAMMA) && v.end - v.body >= 12 && color.is_none() {
                color = Some([clamp01(f(v.body)?), clamp01(f(v.body + 4)?), clamp01(f(v.body + 8)?)]);
            } else if (v.id == COLOR_24 || v.id == COLOR_24_GAMMA) && v.end - v.body >= 3 && color.is_none() {
                color = Some([d.u8(v.body)? as f64 / 255.0, d.u8(v.body + 1)? as f64 / 255.0, d.u8(v.body + 2)? as f64 / 255.0]);
            } else if v.id == LIGHT_SPOT && v.end - v.body >= 20 {
                spot = Some(([f(v.body)?, f(v.body + 4)?, f(v.body + 8)?], f(v.body + 12)?, f(v.body + 16)?));
            } else if v.id == LIGHT_MULTIPLIER && v.end - v.body >= 4 {
                let m = f(v.body)?;
                multiplier = if m.is_finite() && m > 0.0 { m } else { 1.0 };
            } else if v.id == LIGHT_OFF {
                off = true;
            }
        }
        let aim = spot.and_then(|(target, _, _)| unit_of([target[0] - at[0], target[1] - at[1], target[2] - at[2]]).map(|a| (target, a)));
        let degrees = |v: f64| if v.is_finite() && v > 0.0 { (v * PI) / 180.0 } else { 0.0 };
        let fall = spot.map_or(0.0, |(_, _, fall)| degrees(fall));
        let is_spot = spot.is_some() && aim.is_some();
        let cone = match (spot, aim) {
            (Some((_, hot, _)), Some(_)) if fall > 0.0 => Some((fall, js::min(degrees(hot), fall))),
            _ => None,
        };
        Ok(Some(Light {
            kind: if is_spot { "spot" } else { "point" },
            name: name.to_string(),
            on: !off,
            brightness: multiplier,
            at,
            direction: if is_spot { aim.map(|(_, a)| a) } else { None },
            color,
            cone,
        }))
    }
}

/// read.ts's parse3ds: the file's parts, pictures, views and lights, as the MeshFile's Value.
/// The id of a name in `names` (added the first time it is seen).
fn intern(names: &mut Vec<String>, ids: &mut HashMap<String, u32>, name: &str) -> u32 {
    if let Some(&id) = ids.get(name) {
        return id;
    }
    names.push(name.to_string());
    let id = names.len() as u32 - 1;
    ids.insert(name.to_string(), id);
    id
}

pub fn parse3ds(bytes: &[u8], files: &[(String, Vec<u8>)]) -> R<Value> {
    let d = Bytes(bytes);
    if bytes.len() < 6 || d.u16(0)? != MAIN {
        return Err("it isn't a 3DS file".to_string());
    }
    let top = *d.chunks(0, (d.u32(2)? as usize).min(bytes.len()))?.first().ok_or("it isn't a 3DS file")?;
    let mut warnings: Vec<String> = Vec::new();
    let top_kids = d.chunks(top.body, top.end)?;
    if let Some(scale) = find(&top_kids, MASTER_SCALE) {
        if scale.end - scale.body >= 4 {
            let m = d.f32(scale.body)?;
            if m != 1.0 {
                warnings.push(format!("the file's master scale is {}, not applied: its vertices are read as the file has them", s(m)));
            }
        }
    }
    let Some(editor) = find(&top_kids, EDITOR) else {
        return Ok(Obj::new().set("parts", Value::Arr(Vec::new())).set("skipped", Obj::new()).into());
    };
    let mut st = State {
        d: Bytes(bytes),
        files,
        warnings,
        skipped: Vec::new(),
        views: Vec::new(),
        lights: Vec::new(),
        textures: Vec::new(),
        texture_of: HashMap::new(),
        material_ids: HashMap::new(),
        mats: Vec::new(),
        pictures: HashMap::new(),
        plain_faces: 0,
    };
    let in_editor = d.chunks(editor.body, editor.end)?;

    // the materials by name (a later one of the same name replaces it)
    for m in in_editor.iter().filter(|c| c.id == MATERIAL) {
        let mut name = String::new();
        let mut mat = Material::default();
        for c in d.chunks(m.body, m.end)? {
            if c.id == MAT_NAME {
                name = d.cstring(c.body, c.end)?.0;
            } else if c.id == MAT_DIFFUSE {
                for v in d.chunks(c.body, c.end)? {
                    if (v.id == COLOR_24 || v.id == COLOR_24_GAMMA) && v.end - v.body >= 3 && mat.colour.is_none() {
                        mat.colour = Some([d.u8(v.body)? as f64 / 255.0, d.u8(v.body + 1)? as f64 / 255.0, d.u8(v.body + 2)? as f64 / 255.0]);
                    } else if (v.id == COLOR_F || v.id == COLOR_F_GAMMA) && v.end - v.body >= 12 && mat.colour.is_none() {
                        mat.colour = Some([clamp01(d.f32(v.body)?), clamp01(d.f32(v.body + 4)?), clamp01(d.f32(v.body + 8)?)]);
                    }
                }
            } else if c.id == MAT_TRANSPARENCY {
                // a percentage of transparency: opacity is what it leaves
                for v in d.chunks(c.body, c.end)? {
                    if v.id == PCT_INT && v.end - v.body >= 2 && mat.opacity.is_none() {
                        mat.opacity = Some(1.0 - d.u16(v.body)? as f64 / 100.0);
                    } else if v.id == PCT_FLOAT && v.end - v.body >= 4 && mat.opacity.is_none() {
                        mat.opacity = Some(1.0 - d.f32(v.body)? / 100.0);
                    }
                }
            } else if c.id == MAT_TEXMAP {
                // the diffuse map: its picture, its tiling and the scale and offset of its coordinates (a zero scale reads as 1)
                let mut uv = Uv { su: 1.0, sv: 1.0, ou: 0.0, ov: 0.0 };
                for v in d.chunks(c.body, c.end)? {
                    if v.id == MAP_NAME {
                        mat.map = Some(d.cstring(v.body, v.end)?.0);
                    } else if v.id == MAP_TILING && v.end - v.body >= 2 {
                        let flags = d.u16(v.body)?;
                        if flags & TILE_MIRROR != 0 {
                            mat.tiling = Some("mirror");
                        } else if flags & TILE_DECAL != 0 {
                            mat.tiling = Some("decal");
                        }
                    } else if v.end - v.body >= 4 && (v.id == MAP_USCALE || v.id == MAP_VSCALE || v.id == MAP_UOFFSET || v.id == MAP_VOFFSET) {
                        let f = d.f32(v.body)?;
                        if v.id == MAP_USCALE {
                            uv.su = if f == 0.0 || f.is_nan() { 1.0 } else { f };
                        } else if v.id == MAP_VSCALE {
                            uv.sv = if f == 0.0 || f.is_nan() { 1.0 } else { f };
                        } else if v.id == MAP_UOFFSET {
                            uv.ou = f;
                        } else {
                            uv.ov = f;
                        }
                    }
                }
                mat.uv = Some(uv);
            }
        }
        if let Some(o) = mat.opacity {
            mat.opacity = Some(js::min(1.0, js::max(0.0, o)));
        }
        match st.material_ids.get(&name).copied() {
            Some(i) => st.mats[i] = mat,
            None => {
                st.material_ids.insert(name, st.mats.len());
                st.mats.push(mat);
            }
        }
    }

    // the pictures by base name, lower case: a later file of the same base name wins
    for (i, (path, _)) in files.iter().enumerate() {
        st.pictures.insert(pic_key(path), i);
    }

    let mut parts: Vec<Part> = Vec::new();
    for o in in_editor.iter().filter(|c| c.id == OBJECT) {
        let (name, next) = d.cstring(o.body, o.end)?;
        let kids = d.chunks(next, o.end)?;
        for c in kids.iter().copied() {
            if c.id == LIGHT {
                match st.light_of(&name, c)? {
                    Some(made) => st.lights.push(made),
                    None => st.count("light"),
                }
            } else if c.id == CAMERA {
                // a camera: its position, target, bank angle and lens, as a view named for its object
                let f = |i: usize| d.f32(c.body + 4 * i);
                let view = if c.end - c.body >= 28 {
                    let lens = if c.end - c.body >= 32 { f(7)? } else { 0.0 };
                    let base = if name.is_empty() { "Camera".to_string() } else { name.clone() };
                    camera_view(base, [f(0)?, f(1)?, f(2)?], [f(3)?, f(4)?, f(5)?], f(6)?, lens)
                } else {
                    None
                };
                match view {
                    None => st.count("camera"),
                    Some(mut v) => {
                        // each view a name of its own, as saved views need: a second "Camera" is "Camera 2"
                        let base = v.name.clone();
                        let mut shown = base.clone();
                        let mut n = 2;
                        while st.views.iter().any(|x| x.name == shown) {
                            shown = format!("{base} {n}");
                            n += 1;
                        }
                        v.name = shown;
                        st.views.push(v);
                    }
                }
            }
        }
        for mesh in kids.iter().filter(|c| c.id == TRIMESH).copied() {
            let in_mesh = d.chunks(mesh.body, mesh.end)?;
            let (Some(vc), Some(fc)) = (find(&in_mesh, VERTICES), find(&in_mesh, FACES)) else { continue };
            if vc.end - vc.body < 2 || fc.end - fc.body < 2 {
                continue;
            }
            let nv = (d.u16(vc.body)? as usize).min((vc.end - vc.body - 2) / 12);
            let mut p = vec![0.0f64; 3 * nv];
            for (i, slot) in p.iter_mut().enumerate() {
                *slot = d.f32(vc.body + 2 + 4 * i)?;
            }
            // the texture coordinates, one (u, v) per vertex, when the mesh has them
            let tc = find(&in_mesh, TEX_VERTS);
            let nuv = match tc {
                Some(t) if t.end - t.body >= 2 => (d.u16(t.body)? as usize).min((t.end - t.body - 2) / 8),
                _ => 0,
            };
            let mut uv = vec![0.0f64; 2 * nuv];
            if let Some(t) = tc {
                for (i, slot) in uv.iter_mut().enumerate() {
                    *slot = d.f32(t.body + 2 + 4 * i)?;
                }
            }
            let nf = (d.u16(fc.body)? as usize).min((fc.end - fc.body - 2) / 8);
            // each face's material name, as a number: a group's name is interned once and each face carries its id
            // (faces no group names read the empty name, as the TypeScript's `?? ""` does)
            let mut names: Vec<String> = Vec::new();
            let mut name_id: HashMap<String, u32> = HashMap::new();
            let none_id = intern(&mut names, &mut name_id, "");
            let mut face_name: Vec<u32> = vec![none_id; nf];
            for g in d.chunks(fc.body + 2 + 8 * nf, fc.end)?.into_iter().filter(|c| c.id == FACE_MATERIAL) {
                let (text, at) = d.cstring(g.body, g.end)?;
                if at + 2 > g.end {
                    continue;
                }
                let n = (d.u16(at)? as usize).min((g.end - at - 2) / 2);
                let id = intern(&mut names, &mut name_id, &text);
                for k in 0..n {
                    let f = d.u16(at + 2 + 2 * k)? as usize;
                    if f < nf {
                        face_name[f] = id;
                    }
                }
            }
            // what each name's faces need of its material: the materials do not change while the faces are read
            let name_info: Vec<(Option<MatInfo>, bool)> = names
                .iter()
                .map(|n| {
                    let mid = st.material_ids.get(n).copied();
                    let info = mid.map(|i| {
                        let m = &st.mats[i];
                        MatInfo { has_map: m.map.is_some(), colour: m.colour, opacity: m.opacity, uv: m.uv.unwrap_or(Uv { su: 1.0, sv: 1.0, ou: 0.0, ov: 0.0 }) }
                    });
                    // the material's name as the file gives it, for a face that names a material the file declares
                    (info, !n.is_empty() && mid.is_some())
                })
                .collect();
            // the picture each name maps, made the first time one of its faces asks (texture_for caches it too)
            let mut name_texture: Vec<Option<i64>> = vec![None; names.len()];
            let mut by_key: Vec<Part> = Vec::new();
            // the part of each (name, texture) pair, in the order the parts are made
            let mut key_at: HashMap<(u32, i64), usize> = HashMap::new();
            for f in 0..nf {
                let at = fc.body + 2 + 8 * f;
                let (a, b, c) = (d.u16(at)? as usize, d.u16(at + 2)? as usize, d.u16(at + 4)? as usize);
                if a >= nv || b >= nv || c >= nv || a == b || b == c || a == c {
                    st.count("bad face");
                    continue;
                }
                let id = face_name[f];
                let (info, named) = name_info[id as usize];
                // the face is textured when its material maps a picture and its corners have coordinates
                let has_uv = nuv > 0 && a < nuv && b < nuv && c < nuv;
                let mut texture: i64 = -1;
                if info.is_some_and(|m| m.has_map) {
                    if has_uv {
                        texture = match name_texture[id as usize] {
                            Some(t) => t,
                            None => {
                                let t = st.texture_for(&names[id as usize]);
                                name_texture[id as usize] = Some(t);
                                t
                            }
                        };
                    } else {
                        st.plain_faces += 1;
                    }
                }
                let idx = match key_at.get(&(id, texture)).copied() {
                    Some(i) => i,
                    None => {
                        let mut part = Part {
                            name: name.clone(),
                            faces: Vec::new(),
                            material: if named { Some(names[id as usize].clone()) } else { None },
                            texture: None,
                            uvs: None,
                            color: None,
                            opacity: None,
                        };
                        if texture >= 0 {
                            part.texture = Some(texture);
                            part.uvs = Some(Vec::new());
                        } else if let Some(c) = info.and_then(|m| m.colour) {
                            part.color = Some(c);
                        }
                        if let Some(o) = info.and_then(|m| m.opacity) {
                            if o < 1.0 {
                                part.opacity = Some(o);
                            }
                        }
                        by_key.push(part);
                        key_at.insert((id, texture), by_key.len() - 1);
                        by_key.len() - 1
                    }
                };
                let part = &mut by_key[idx];
                part.faces.extend_from_slice(&[
                    p[3 * a], p[3 * a + 1], p[3 * a + 2], p[3 * b], p[3 * b + 1], p[3 * b + 2], p[3 * c], p[3 * c + 1], p[3 * c + 2],
                ]);
                if let Some(uvs) = part.uvs.as_mut() {
                    let t = info.map_or(Uv { su: 1.0, sv: 1.0, ou: 0.0, ov: 0.0 }, |m| m.uv);
                    let corner = |i: usize| [uv[2 * i] * t.su + t.ou, uv[2 * i + 1] * t.sv + t.ov];
                    let (ca, cb, cc) = (corner(a), corner(b), corner(c));
                    uvs.extend_from_slice(&[ca[0], ca[1], cb[0], cb[1], cc[0], cc[1]]);
                }
            }
            parts.extend(by_key);
        }
    }

    let warnings_tail = st.plain_faces;
    if warnings_tail > 0 {
        let n = en_grouped(warnings_tail);
        st.warnings.push(format!(
            "{n} {} no texture coordinates, so drawn plain",
            if warnings_tail == 1 { "face of a textured material has" } else { "faces of textured materials have" }
        ));
    }

    let parts_value = Value::Arr(parts.into_iter().map(part_value).collect());
    let skipped = Value::Obj(st.skipped.iter().map(|(k, n)| (k.to_string().into(), Value::Num(*n))).collect());
    let mut out = Obj::new().set("parts", parts_value).set("skipped", skipped);
    if !st.textures.is_empty() {
        let items: Vec<Value> = st
            .textures
            .iter()
            .map(|t| Obj::new().set("name", t.name.as_str()).set("image", Value::Bytes(t.image.clone())).set("mime", t.mime).set("size", 1.0).into())
            .collect();
        out.put("textures", Value::Arr(items));
    }
    if !st.views.is_empty() {
        let named: Vec<Value> = st.views.iter().map(view_value).collect();
        out.put("views", Obj::new().set("named", Value::Arr(named)).set("model", Value::Arr(Vec::new())));
    }
    if !st.lights.is_empty() {
        let items: Vec<Value> = st.lights.iter().map(light_value).collect();
        out.put("lights", Value::Arr(items));
    }
    if !st.warnings.is_empty() {
        out.put("warnings", Value::Arr(st.warnings.into_iter().map(Value::Str).collect()));
    }
    Ok(out.into())
}

/// A part's faces flat, as format's flatFaces.ts: xyz is every corner's x, y, z one face after another, starts where each
/// face begins (nine numbers a face, so starts counts 0, 9, 18, … with the last at xyz's length).
fn part_value(p: Part) -> Value {
    let faces = p.faces.len() / 9;
    let starts: Vec<u32> = (0..=faces).map(|i| (i * 9) as u32).collect();
    let mut o = Obj::new().set("name", p.name.as_str()).set("xyz", Value::F64s(p.faces)).set("starts", Value::U32s(starts));
    o = o.set_opt("material", p.material);
    o = o.set_opt("texture", p.texture.map(|t| t as f64));
    // six numbers a face follow its nine (every corner's places, u and v), so uvStarts is never needed
    o = o.set_opt("uvs", p.uvs.map(Value::F64s));
    o = o.set_opt("color", p.color.map(rgb));
    o = o.set_opt("opacity", p.opacity);
    o.into()
}

fn view_value(v: &View) -> Value {
    let f = v.frustum;
    Obj::new()
        .set("name", v.name.as_str())
        .set("projection", "perspective")
        .set("location", Value::Nums(v.location.to_vec()))
        .set("direction", Value::Nums(v.direction.to_vec()))
        .set("up", Value::Nums(v.up.to_vec()))
        .set("right", Value::Nums(v.right.to_vec()))
        .set("frustum", Obj::new().set("left", f[0]).set("right", f[1]).set("bottom", f[2]).set("top", f[3]).set("near", f[4]))
        .set("target", Value::Nums(v.target.to_vec()))
        .into()
}

fn light_value(l: &Light) -> Value {
    let mut o = Obj::new().set("kind", l.kind).set("name", l.name.as_str()).set("on", l.on).set("brightness", l.brightness).set("at", Value::Nums(l.at.to_vec()));
    o = o.set_opt("direction", l.direction.map(|d| Value::Nums(d.to_vec())));
    o = o.set_opt("color", l.color.map(rgb));
    o = o.set_opt("spread", l.cone.map(|c| c.0));
    o = o.set_opt("beam", l.cone.map(|c| c.1));
    o.into()
}

/// read.ts's parse3dsZip: the first .3ds of a zip, read with the zip's other files beside it.
pub fn parse3ds_zip(bytes: &[u8]) -> R<Value> {
    let z = unzip(bytes)?;
    let mut files: Vec<(String, Vec<u8>)> = Vec::new();
    let mut index: HashMap<String, usize> = HashMap::new();
    let mut models: Vec<String> = Vec::new();
    for (i, path) in z.names().into_iter().enumerate() {
        if path.ends_with('/') {
            continue;
        }
        if path.to_ascii_lowercase().ends_with(".3ds") {
            models.push(path.to_string());
        }
        let data = z.read_at(i)?;
        let key = last_segment(path);
        match index.get(&key).copied() {
            Some(j) => files[j].1 = data,
            None => {
                index.insert(key.clone(), files.len());
                files.push((key, data));
            }
        }
    }
    if models.is_empty() {
        return Err("the zip holds no 3DS file".to_string());
    }
    let name = last_segment(&models[0]);
    let file_bytes = index.get(&name).map(|&j| files[j].1.clone()).unwrap_or_default();
    let mut out = parse3ds(&file_bytes, &files)?;
    if models.len() == 1 {
        return Ok(out);
    }
    let n = models.len() - 1;
    let msg = format!(
        "{n} more 3DS {} in the zip {} not read",
        if models.len() == 2 { "file" } else { "files" },
        if models.len() == 2 { "is" } else { "are" }
    );
    // the file's warnings, then this one (the key keeps its place if the file had one)
    if let Value::Obj(kv) = &mut out {
        let mut all: Vec<Value> = match kv.iter().find(|(k, _)| k == "warnings") {
            Some((_, Value::Arr(items))) => items.clone(),
            _ => Vec::new(),
        };
        all.push(Value::Str(msg));
        match kv.iter_mut().find(|(k, _)| k == "warnings") {
            Some(slot) => slot.1 = Value::Arr(all),
            None => kv.push(("warnings".into(), Value::Arr(all))),
        }
    }
    Ok(out)
}
