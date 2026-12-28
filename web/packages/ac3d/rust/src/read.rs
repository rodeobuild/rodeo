//! ../../src/read.ts in Rust, step for step: the AC3D reader (.ac, .acc), AC3Db. The file's rules and the reasons for them are
//! in read.ts; this follows its steps in the same order, with JavaScript's number and text rules (rodeo_format::js).

use crate::flat;
use rodeo_codecs::picture::picture_of;
use rodeo_format::geometry::triangulate;
use rodeo_format::js::{self, num_to_string};
use rodeo_format::text::{base_key, decode_text};
use rodeo_format::{Obj, Value};
use std::collections::HashMap;

type Vec3 = [f64; 3];
type Mat = [f64; 9];

/// a transform from an object's own space to the world: world = m * p + t
#[derive(Clone, Copy)]
struct Xf {
    m: Mat,
    t: Vec3,
}

const IDENT: Mat = [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0];

/// parent * child: (Mp, tp) after (Mc, tc)
fn compose(parent: &Xf, child: &Xf) -> Xf {
    let pm = &parent.m;
    let cm = &child.m;
    let mut m = [0.0f64; 9];
    for r in 0..3 {
        for c in 0..3 {
            m[r * 3 + c] = pm[r * 3] * cm[c] + pm[r * 3 + 1] * cm[3 + c] + pm[r * 3 + 2] * cm[6 + c];
        }
    }
    let mut t = [0.0f64; 3];
    for r in 0..3 {
        t[r] = pm[r * 3] * child.t[0] + pm[r * 3 + 1] * child.t[1] + pm[r * 3 + 2] * child.t[2] + parent.t[r];
    }
    Xf { m, t }
}

fn apply(x: &Xf, p: &Vec3) -> Vec3 {
    let m = &x.m;
    [
        m[0] * p[0] + m[1] * p[1] + m[2] * p[2] + x.t[0],
        m[3] * p[0] + m[4] * p[1] + m[5] * p[2] + x.t[1],
        m[6] * p[0] + m[7] * p[1] + m[8] * p[2] + x.t[2],
    ]
}

struct Material {
    rgb: Vec3,
    trans: f64,
}

struct Ref {
    v: f64,
    u: f64,
    w: f64,
}

struct Surf {
    flags: f64,
    mat: f64,
    refs: Vec<Ref>,
}

struct Obj3 {
    ty: String,
    name: String,
    loc: Vec3,
    rot: Mat,
    /// "" when the object has no texture line (as the TypeScript's `o.texture ? ... : undefined` reads it)
    texture: String,
    texrep: [f64; 2],
    verts: Vec<Vec3>,
    surfs: Vec<Surf>,
    kids: Vec<Obj3>,
}

/// a line split into tokens, a quoted string kept whole without its quotes (`/"([^"]*)"|(\S+)/g`)
fn tokens(line: &str) -> Vec<&str> {
    let mut out = Vec::new();
    let n = line.len();
    let mut i = 0;
    while i < n {
        let c = line[i..].chars().next().unwrap_or('\0');
        if js::is_space(c) {
            i += c.len_utf8();
            continue;
        }
        if c == '"' {
            if let Some(rel) = line[i + 1..].find('"') {
                out.push(&line[i + 1..i + 1 + rel]);
                i = i + 1 + rel + 1;
                continue;
            }
        }
        let mut j = i;
        for ch in line[i..].chars() {
            if js::is_space(ch) {
                break;
            }
            j += ch.len_utf8();
        }
        out.push(&line[i..j]);
        i = j;
    }
    out
}

struct Lines<'a> {
    i: usize,
    lines: Vec<&'a str>,
}

impl<'a> Lines<'a> {
    /// the next line with tokens, as tokens
    fn next(&mut self) -> Option<Vec<&'a str>> {
        while self.i < self.lines.len() {
            let t = tokens(self.lines[self.i]);
            self.i += 1;
            if !t.is_empty() {
                return Some(t);
            }
        }
        None
    }
}

/// nums(t, from, count): `count` numbers from token `from` on, each finite, else the TypeScript's message
fn nums(t: &[&str], from: usize, count: usize) -> Result<Vec<f64>, String> {
    let mut out = Vec::new();
    for k in 0..count {
        let v = match t.get(from + k) {
            Some(s) => js::to_number(s),
            None => f64::NAN,
        };
        if !v.is_finite() {
            return Err(format!("\"{}\" should have {count} numbers", t.join(" ")));
        }
        out.push(v);
    }
    Ok(out)
}

fn nums3(t: &[&str], from: usize) -> Result<Vec3, String> {
    let v = nums(t, from, 3)?;
    Ok([v[0], v[1], v[2]])
}

fn nums1(t: &[&str], from: usize) -> Result<f64, String> {
    Ok(nums(t, from, 1)?[0])
}

/// The number's place in a JavaScript array: `arr[n]` is an element only for a whole number from 0 up to its length
/// (`-0` is index 0), and undefined otherwise.
fn index_of(n: f64, len: usize) -> Option<usize> {
    if n.trunc() == n && n >= 0.0 && n < len as f64 {
        Some(n as usize)
    } else {
        None
    }
}

fn parse_object(l: &mut Lines, type_tokens: &[&str]) -> Result<Obj3, String> {
    let mut obj = Obj3 {
        ty: type_tokens.get(1).copied().unwrap_or("").to_string(),
        name: String::new(),
        loc: [0.0; 3],
        rot: IDENT,
        texture: String::new(),
        texrep: [1.0, 1.0],
        verts: Vec::new(),
        surfs: Vec::new(),
        kids: Vec::new(),
    };
    loop {
        let Some(t) = l.next() else {
            return Err(format!("the {} object is cut short before its kids line", obj.ty));
        };
        let k = t[0];
        if k == "OBJECT" {
            // a kid began without a kids line: the object ended early
            return Err("an object has no kids line before the next OBJECT".into());
        }
        match k {
            "name" => obj.name = t.get(1).copied().unwrap_or("").to_string(),
            "loc" => obj.loc = nums3(&t, 1)?,
            "rot" => {
                let r = nums(&t, 1, 9)?;
                obj.rot = [r[0], r[1], r[2], r[3], r[4], r[5], r[6], r[7], r[8]];
            }
            "texture" => obj.texture = t.get(1).copied().unwrap_or("").to_string(),
            "texrep" => {
                let r = nums(&t, 1, 2)?;
                obj.texrep = [r[0], r[1]];
            }
            "data" => {
                // the data block, one line
                l.next();
            }
            "numvert" => {
                let n = nums1(&t, 1)?;
                let mut v = 0.0;
                while v < n {
                    let Some(row) = l.next() else {
                        return Err("a numvert list is cut short".into());
                    };
                    obj.verts.push(nums3(&row, 0)?);
                    v += 1.0;
                }
            }
            "numsurf" => {
                let n = nums1(&t, 1)?;
                let mut s = 0.0;
                while s < n {
                    let st = l.next();
                    let st = match st {
                        Some(st) if st[0] == "SURF" => st,
                        _ => return Err("a numsurf count does not match its SURF sections".into()),
                    };
                    let flags = match st.get(1) {
                        Some(x) => js::to_number(x),
                        None => f64::NAN,
                    };
                    if !flags.is_finite() {
                        return Err(format!("SURF flags \"{}\" are not a number", st.get(1).copied().unwrap_or("undefined")));
                    }
                    let mut surf = Surf { flags, mat: 0.0, refs: Vec::new() };
                    loop {
                        let Some(r) = l.next() else {
                            return Err("a SURF section is cut short".into());
                        };
                        if r[0] == "mat" {
                            surf.mat = nums1(&r, 1)?;
                        } else if r[0] == "refs" {
                            let rn = nums1(&r, 1)?;
                            let mut q = 0.0;
                            while q < rn {
                                let Some(rr) = l.next() else {
                                    return Err("a refs list is cut short".into());
                                };
                                let [v, u, w] = nums3(&rr, 0)?;
                                surf.refs.push(Ref { v, u, w });
                                q += 1.0;
                            }
                            break;
                        } else {
                            // the next keyword: hand the line back
                            l.i -= 1;
                            break;
                        }
                    }
                    obj.surfs.push(surf);
                    s += 1.0;
                }
            }
            "kids" => {
                let n = nums1(&t, 1)?;
                let mut c = 0.0;
                while c < n {
                    let ct = match l.next() {
                        Some(ct) if ct[0] == "OBJECT" => ct,
                        _ => return Err("a kids count does not match its OBJECT sections".into()),
                    };
                    obj.kids.push(parse_object(l, &ct)?);
                    c += 1.0;
                }
                return Ok(obj);
            }
            _ => {
                // url, subdiv, crease and other keywords this reader does not use
            }
        }
    }
}

/// SURF type 1 (closed line) and 2 (line) are lines; the rest are polygons. The bits above 0x3 are not part of the type.
fn is_line(flags: f64) -> bool {
    let t = js::to_int32(flags) & 0x3;
    t == 1 || t == 2
}

/// The part being built for one object, material and texture, with its faces (and uvs when it is textured).
struct Bucket {
    part_name: String,
    color: Option<Vec3>,
    opacity: Option<f64>,
    texture: Option<usize>,
    faces: Vec<f64>,
    uvs: Option<Vec<f64>>,
}

/// The textures a read makes and the warnings for those it cannot find or read. A failed path is remembered, so it
/// warns once (textureIndex holds -1 for it).
#[derive(Default)]
struct Textures {
    list: Vec<Value>,
    index: HashMap<String, Option<usize>>,
    warnings: Vec<String>,
}

impl Textures {
    fn load(&mut self, files: &[(&str, &[u8])], path: &str) -> Option<usize> {
        // AC3D's own "no texture" name is not a file
        if path == "empty_texture_no_mapping" {
            return None;
        }
        if let Some(hit) = self.index.get(path) {
            return *hit;
        }
        let base = base_key(path);
        let mut found: Option<&[u8]> = None;
        for &(k, v) in files {
            if base_key(k) == base {
                found = Some(v);
            }
        }
        let Some(found) = found else {
            self.warnings.push(format!("texture \"{path}\" is not among the picked files"));
            self.index.insert(path.to_string(), None);
            return None;
        };
        let Some((image, mime)) = picture_of(found, path) else {
            self.warnings.push(format!("texture \"{path}\" is not a PNG, JPEG, WebP, GIF, BMP or readable TGA"));
            self.index.insert(path.to_string(), None);
            return None;
        };
        let leaf = path.rsplit(['/', '\\']).next().unwrap_or(path);
        let name = match leaf.rfind('.') {
            Some(dot) if dot > 0 => &leaf[..dot],
            _ => leaf,
        };
        self.list.push(Value::from(Obj::new().set("name", name).set("image", image).set("mime", mime).set("size", 1u32)));
        let idx = self.list.len() - 1;
        self.index.insert(path.to_string(), Some(idx));
        Some(idx)
    }
}

struct Walk<'a> {
    name: &'a str,
    files: &'a [(&'a str, &'a [u8])],
    materials: Vec<Material>,
    parts: Vec<Value>,
    skipped: Obj,
    textures: Textures,
    /// the line surfaces (closed or open) as tree lines, and, for a file of vertices alone, every vertex in the world
    lines: Vec<Value>,
    points: Vec<f64>,
    any_surface: bool,
}

impl Walk<'_> {
    fn skip(&mut self, key: &str) {
        let n = match self.skipped.get(key) {
            Some(Value::Num(n)) => *n,
            _ => 0.0,
        };
        self.skipped.put(key.to_string(), n + 1.0);
    }

    fn visit(&mut self, o: &Obj3, parent: &Xf) -> Result<(), String> {
        let xf = compose(parent, &Xf { m: o.rot, t: o.loc });
        if o.ty == "light" {
            self.skip("light");
        }
        if o.ty == "poly" {
            let mut buckets: Vec<Bucket> = Vec::new();
            let mut by_key: HashMap<(u64, Option<usize>), usize> = HashMap::new();
            if o.surfs.is_empty() {
                for v in &o.verts {
                    self.points.extend_from_slice(&apply(&xf, v));
                }
            }
            for s in &o.surfs {
                self.any_surface = true;
                if is_line(s.flags) {
                    if s.refs.len() < 2 {
                        self.skip("line");
                        continue;
                    }
                    let mut flat_pts: Vec<f64> = Vec::with_capacity(3 * s.refs.len());
                    for r in &s.refs {
                        let v = match index_of(r.v, o.verts.len()) {
                            Some(i) => o.verts[i],
                            None => {
                                return Err(format!(
                                    "object \"{}\" refers to vertex {}, but has {}",
                                    o.name,
                                    num_to_string(r.v),
                                    o.verts.len()
                                ))
                            }
                        };
                        flat_pts.extend_from_slice(&apply(&xf, &v));
                    }
                    // flags & 3: 1 a closed line, 2 an open one
                    let closed = js::to_int32(s.flags) & 0x3 == 1;
                    self.lines.push(Value::Obj(Obj::new().set("points", Value::Nums(flat_pts)).set("closed", closed).0));
                    continue;
                }
                if s.refs.len() < 3 {
                    self.skip("face");
                    continue;
                }
                let texture = if !o.texture.is_empty() { self.textures.load(self.files, &o.texture) } else { None };
                // the key is the TypeScript's `${s.mat}|${texture}`: -0 prints as 0
                let mat_bits = if s.mat == 0.0 { 0 } else { s.mat.to_bits() };
                let bi = match by_key.get(&(mat_bits, texture)) {
                    Some(&bi) => bi,
                    None => {
                        let mat = index_of(s.mat, self.materials.len()).map(|i| &self.materials[i]);
                        let bucket = Bucket {
                            part_name: if o.name.is_empty() { self.name.to_string() } else { o.name.clone() },
                            color: mat.map(|m| m.rgb),
                            opacity: match mat {
                                Some(m) if m.trans > 0.0 => Some(1.0 - m.trans),
                                _ => None,
                            },
                            texture,
                            faces: Vec::new(),
                            uvs: texture.map(|_| Vec::new()),
                        };
                        buckets.push(bucket);
                        by_key.insert((mat_bits, texture), buckets.len() - 1);
                        buckets.len() - 1
                    }
                };
                let mut pts: Vec<Vec3> = Vec::with_capacity(s.refs.len());
                for r in &s.refs {
                    let v = match index_of(r.v, o.verts.len()) {
                        Some(i) => o.verts[i],
                        None => {
                            return Err(format!(
                                "object \"{}\" refers to vertex {}, but has {}",
                                o.name,
                                num_to_string(r.v),
                                o.verts.len()
                            ))
                        }
                    };
                    pts.push(apply(&xf, &v));
                }
                let tris = triangulate(&pts);
                let bucket = &mut buckets[bi];
                for [a, c, d] in tris {
                    bucket.faces.extend_from_slice(&[
                        pts[a][0], pts[a][1], pts[a][2], pts[c][0], pts[c][1], pts[c][2], pts[d][0], pts[d][1], pts[d][2],
                    ]);
                    if let Some(uvs) = &mut bucket.uvs {
                        let uv = |i: usize| -> [f64; 2] {
                            let r = &s.refs[i];
                            [r.u * o.texrep[0], r.w * o.texrep[1]]
                        };
                        let (ua, uc, ud) = (uv(a), uv(c), uv(d));
                        uvs.extend_from_slice(&[ua[0], ua[1], uc[0], uc[1], ud[0], ud[1]]);
                    }
                }
            }
            for b in buckets {
                if b.faces.is_empty() {
                    continue;
                }
                let (xyz, starts) = flat::runs(&b.faces, 9);
                let faces_n = starts.len();
                let mut part = Obj::new()
                    .set("name", b.part_name)
                    .set("xyz", Value::F64s(xyz))
                    .set("starts", Value::U32s(starts))
                    .set_opt("color", b.color.map(|c| Obj::new().set("r", c[0]).set("g", c[1]).set("b", c[2])))
                    .set_opt("opacity", b.opacity)
                    .set_opt("texture", b.texture);
                if let Some(u) = &b.uvs {
                    let (uvs, uv_starts) = flat::runs(u, 6);
                    let follows = uv_starts.len() == faces_n;
                    part = part.set("uvs", Value::F64s(uvs)).set_opt("uvStarts", (!follows).then(|| Value::U32s(uv_starts)));
                }
                self.parts.push(Value::from(part));
            }
        }
        for k in &o.kids {
            self.visit(k, &xf)?;
        }
        Ok(())
    }
}

/// readAc3d(bytes, name, files): the file's parts, a MeshModel as read.ts gives it, or the message read.ts throws.
/// `files` are the picked files' names and bytes, in the order the program gave them (a Map's order).
pub fn read_ac3d(bytes: &[u8], name: &str, files: &[(&str, &[u8])]) -> Result<Value, String> {
    let text = decode_text(bytes);
    let mut l = Lines { i: 0, lines: js::split_lines(&text) };
    let head = l.next();
    let head_word = head.as_ref().and_then(|h| h.first().copied()).unwrap_or("");
    if !head_word.starts_with("AC3D") {
        return Err(format!("not an AC3D file: it starts \"{head_word}\""));
    }
    // slice(4, 5): the UTF-16 unit after "AC3D" (a lone surrogate, which a Rust string can't hold, comes out as U+FFFD)
    let version: String = head_word.encode_utf16().skip(4).take(1).map(|u| String::from_utf16_lossy(&[u])).collect();
    if version != "b" {
        return Err(format!("AC3D version \"{version}\" is not read: only AC3Db"));
    }

    let mut materials: Vec<Material> = Vec::new();
    let mut roots: Vec<Obj3> = Vec::new();
    // the MATERIAL lines, then the OBJECT trees
    loop {
        let save = l.i;
        let Some(t) = l.next() else { break };
        if t[0] == "MATERIAL" {
            let i = t.iter().position(|&x| x == "rgb");
            let j = t.iter().position(|&x| x == "trans");
            let rgb = match i {
                Some(i) => nums3(&t, i + 1)?,
                None => [1.0, 1.0, 1.0],
            };
            let trans = match j {
                Some(j) => {
                    let v = match t.get(j + 1) {
                        Some(s) => js::to_number(s),
                        None => f64::NAN,
                    };
                    // `Number(...) || 0`: NaN and zeros (-0 too) are 0
                    if v.is_nan() || v == 0.0 {
                        0.0
                    } else {
                        v
                    }
                }
                None => 0.0,
            };
            materials.push(Material { rgb, trans });
        } else if t[0] == "OBJECT" {
            roots.push(parse_object(&mut l, &t)?);
        } else {
            l.i = save + 1;
        }
    }

    let mut w = Walk {
        name,
        files,
        materials,
        parts: Vec::new(),
        skipped: Obj::new(),
        textures: Textures::default(),
        lines: Vec::new(),
        points: Vec::new(),
        any_surface: false,
    };
    let identity = Xf { m: IDENT, t: [0.0; 3] };
    for r in &roots {
        w.visit(r, &identity)?;
    }

    // a file of vertices alone (no surfaces at all): a point cloud, as read.ts makes it
    let mut clouds: Vec<Value> = Vec::new();
    let mut stride_warning: Option<String> = None;
    if !w.any_surface && !w.points.is_empty() {
        let nv = (w.points.len() / 3) as f64;
        let stride = js::max(1.0, (nv / 40_000_000.0).ceil());
        if stride > 1.0 {
            let digits = num_to_string(nv);
            let mut grouped = String::new();
            for (i, c) in digits.chars().enumerate() {
                if i > 0 && (digits.len() - i) % 3 == 0 {
                    grouped.push(',');
                }
                grouped.push(c);
            }
            stride_warning = Some(format!("kept 1 in {} of the {} points", num_to_string(stride), grouped));
        }
        let kept = (nv / stride).ceil() as usize;
        let mut xyz: Vec<f64> = Vec::with_capacity(kept * 3);
        for k in 0..kept {
            let i = k * (stride as usize) * 3;
            xyz.extend_from_slice(&w.points[i..i + 3]);
        }
        clouds.push(Value::Obj(Obj::new().set("tag", "Points").set("xyz", Value::F64s(xyz)).0));
    }

    if w.parts.is_empty() && w.lines.is_empty() && clouds.is_empty() {
        return Err("the AC3D file has no polygon faces to draw".into());
    }
    let mut warnings = std::mem::take(&mut w.textures.warnings);
    if let Some(sw) = stride_warning {
        warnings.push(sw);
    }
    let texture_list = std::mem::take(&mut w.textures.list);
    if !w.lines.is_empty() || !clouds.is_empty() {
        // lines and clouds have no place in the flat parts: the file's model is a tree, its faces on its top
        let mut top = Obj::new().set("parts", Value::Arr(w.parts)).set("groups", Value::Arr(Vec::new())).set("instances", Value::Arr(Vec::new()));
        if !w.lines.is_empty() {
            top = top.set("lines", Value::Arr(w.lines));
        }
        if !clouds.is_empty() {
            top = top.set("clouds", Value::Arr(clouds));
        }
        let tree = Obj::new().set("symbols", Value::Arr(Vec::new())).set("top", top);
        return Ok(Obj::new()
            .set("parts", Value::Arr(Vec::new()))
            .set("skipped", w.skipped)
            .set("tree", tree)
            .set_opt("textures", (!texture_list.is_empty()).then(|| Value::Arr(texture_list)))
            .set_opt("warnings", (!warnings.is_empty()).then(|| Value::from(warnings)))
            .into());
    }
    Ok(Obj::new()
        .set("parts", Value::Arr(w.parts))
        .set("skipped", w.skipped)
        .set_opt("textures", (!texture_list.is_empty()).then(|| Value::Arr(texture_list)))
        .set_opt("warnings", (!warnings.is_empty()).then(|| Value::from(warnings)))
        .into())
}
