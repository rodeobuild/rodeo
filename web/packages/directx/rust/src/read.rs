//! ../../src/read.ts in Rust, step for step: the DirectX .x reader (template 0302 and 0303, text and bin, 32 or 64-bit
//! floats). The file's rules and the reasons for them are in read.ts; this follows its steps in the same order, with
//! JavaScript's number, text, array and string rules (rodeo_format::js).

use crate::flat;
use rodeo_codecs::picture::picture_of;
use rodeo_format::geometry::triangulate;
use rodeo_format::js::{self, at, index_of, map_key, num_to_string, slice_str};
use rodeo_format::text::base_key;
use rodeo_format::{Obj, Value};
use std::borrow::Cow;
use std::collections::HashMap;

type Pt = [f64; 3];
type M16 = [f64; 16];

// ---- the token list ----

#[derive(Clone, Debug)]
enum Tok<'a> {
    Name(Cow<'a, str>),
    Str(Cow<'a, str>),
    Num(f64),
    Sym(char),
}

const IDENTITY: M16 = [1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0];

fn need(b: &[u8], p: usize, n: u64) -> Result<(), String> {
    if p as u64 + n > b.len() as u64 {
        return Err("the binary .x file is cut short".into());
    }
    Ok(())
}

fn u32_at(b: &[u8], p: &mut usize) -> Result<u32, String> {
    need(b, *p, 4)?;
    let v = u32::from_le_bytes([b[*p], b[*p + 1], b[*p + 2], b[*p + 3]]);
    *p += 4;
    Ok(v)
}

fn float_at(b: &[u8], p: &mut usize, float_size: usize) -> Result<f64, String> {
    if float_size == 8 {
        need(b, *p, 8)?;
        let mut a = [0u8; 8];
        a.copy_from_slice(&b[*p..*p + 8]);
        *p += 8;
        return Ok(f64::from_le_bytes(a));
    }
    need(b, *p, 4)?;
    let v = f32::from_le_bytes([b[*p], b[*p + 1], b[*p + 2], b[*p + 3]]);
    *p += 4;
    Ok(v as f64)
}

/// The symbol a binary token code stands for (the braces and punctuation of the .x format).
fn symbol_of(code: u16) -> Option<char> {
    Some(match code {
        10 => '{',
        11 => '}',
        12 => '(',
        13 => ')',
        14 => '[',
        15 => ']',
        16 => '<',
        17 => '>',
        18 => '.',
        19 => ',',
        20 => ';',
        _ => return None,
    })
}

/// The name a binary type-word code stands for.
fn type_word(code: u16) -> Option<&'static str> {
    Some(match code {
        40 => "word",
        41 => "dword",
        42 => "float",
        43 => "double",
        44 => "char",
        45 => "uchar",
        46 => "sword",
        47 => "sdword",
        48 => "void",
        49 => "lpstr",
        50 => "unicode",
        51 => "cstring",
        52 => "array",
        _ => return None,
    })
}

fn read_binary(b: &[u8], start: usize, float_size: usize) -> Result<Vec<Tok<'static>>, String> {
    let mut out: Vec<Tok<'static>> = Vec::new();
    let mut p = start;
    while p + 2 <= b.len() {
        let code = u16::from_le_bytes([b[p], b[p + 1]]);
        p += 2;
        match code {
            1 | 2 => {
                let n = u32_at(b, &mut p)? as u64;
                need(b, p, n)?;
                let s = js::decode_utf8(&b[p..p + n as usize]);
                p += n as usize;
                out.push(if code == 1 { Tok::Name(Cow::Owned(s)) } else { Tok::Str(Cow::Owned(s)) });
            }
            3 => out.push(Tok::Num(u32_at(b, &mut p)? as i32 as f64)),
            5 => {
                need(b, p, 16)?;
                p += 16;
            }
            6 => {
                let n = u32_at(b, &mut p)? as u64;
                for _ in 0..n {
                    out.push(Tok::Num(u32_at(b, &mut p)? as i32 as f64));
                }
            }
            7 => {
                let n = u32_at(b, &mut p)? as u64;
                for _ in 0..n {
                    out.push(Tok::Num(float_at(b, &mut p, float_size)?));
                }
            }
            31 => out.push(Tok::Name(Cow::Borrowed("template"))),
            _ => {
                if let Some(c) = symbol_of(code) {
                    out.push(Tok::Sym(c));
                } else if let Some(w) = type_word(code) {
                    out.push(Tok::Name(Cow::Borrowed(w)));
                } else {
                    return Err(format!("the binary .x file has an unknown token code {code} at byte {}", p - 2));
                }
            }
        }
    }
    Ok(out)
}

/// The end of a number token at s, as the text regex `([-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)(?![A-Za-z_])` takes
/// it: the first way the pattern can match, backtracking the way the regex engine does, that the lookahead allows.
fn number_end(b: &[u8], s: usize) -> Option<usize> {
    let n = b.len();
    let s1 = if s < n && (b[s] == b'+' || b[s] == b'-') { s + 1 } else { s };
    let digits = |from: usize| -> usize {
        let mut k = 0;
        while from + k < n && b[from + k].is_ascii_digit() {
            k += 1;
        }
        k
    };
    let look_ok = |x: usize| x >= n || !(b[x].is_ascii_alphabetic() || b[x] == b'_');
    // the end of the main part at e, with its exponent (taken when it can be, then without), as the regex tries them
    let finish = |e: usize| -> Option<usize> {
        if e < n && (b[e] == b'e' || b[e] == b'E') {
            let f = if e + 1 < n && (b[e + 1] == b'+' || b[e + 1] == b'-') { e + 2 } else { e + 1 };
            let g = digits(f);
            for m in (1..=g).rev() {
                if look_ok(f + m) {
                    return Some(f + m);
                }
            }
        }
        if look_ok(e) {
            Some(e)
        } else {
            None
        }
    };
    let d = digits(s1);
    if d >= 1 {
        for k in (1..=d).rev() {
            let q = s1 + k;
            if q < n && b[q] == b'.' {
                let q2 = q + 1;
                let e2 = digits(q2);
                for j in (0..=e2).rev() {
                    if let Some(x) = finish(q2 + j) {
                        return Some(x);
                    }
                }
                if let Some(x) = finish(q) {
                    return Some(x);
                }
            } else {
                let e2 = digits(q);
                for j in (0..=e2).rev() {
                    if let Some(x) = finish(q + j) {
                        return Some(x);
                    }
                }
            }
        }
        return None;
    }
    if s1 < n && b[s1] == b'.' {
        let e2 = digits(s1 + 1);
        for k in (1..=e2).rev() {
            if let Some(x) = finish(s1 + 1 + k) {
                return Some(x);
            }
        }
    }
    None
}

/// The text file's tokens: names, strings, numbers and punctuation, skipping spaces and the comments the regex skips.
fn read_text(text: &str) -> Result<Vec<Tok<'_>>, String> {
    let b = text.as_bytes();
    let n = b.len();
    let mut out: Vec<Tok<'_>> = Vec::new();
    let mut i = 0usize;
    let line_end = |from: usize| -> usize {
        let mut j = from;
        while j < n && b[j] != b'\n' {
            j += 1;
        }
        j
    };
    while i < n {
        let c = text[i..].chars().next().unwrap_or('\0');
        if js::is_space(c) {
            i += c.len_utf8();
            continue;
        }
        let ch = b[i];
        if ch == b'/' && b.get(i + 1) == Some(&b'/') {
            i = line_end(i + 2);
            continue;
        }
        if ch == b'#' {
            i = line_end(i + 1);
            continue;
        }
        if ch == b'<' {
            // <[^>\n]*>: a closing '>' before the line ends
            let mut j = i + 1;
            while j < n && b[j] != b'>' && b[j] != b'\n' {
                j += 1;
            }
            if j < n && b[j] == b'>' {
                i = j + 1;
                continue;
            }
        }
        if ch == b'"' {
            if let Some(rel) = b[i + 1..].iter().position(|&x| x == b'"') {
                let j = i + 1 + rel;
                out.push(Tok::Str(Cow::Borrowed(&text[i + 1..j])));
                i = j + 1;
                continue;
            }
        }
        if let Some(end) = number_end(b, i) {
            out.push(Tok::Num(js::to_number(&text[i..end])));
            i = end;
            continue;
        }
        if ch.is_ascii_alphabetic() || ch == b'_' {
            let mut j = i + 1;
            while j < n && (b[j].is_ascii_alphanumeric() || b[j] == b'_' || b[j] == b'-') {
                j += 1;
            }
            out.push(Tok::Name(Cow::Borrowed(&text[i..j])));
            i = j;
            continue;
        }
        if b"{}[]()<>;,.".contains(&ch) {
            out.push(Tok::Sym(ch as char));
            i += 1;
            continue;
        }
        return Err(format!("the text .x file has an unexpected character \"{c}\""));
    }
    Ok(out)
}

// ---- the generic tree ----

#[derive(Default)]
struct Node {
    ty: String,
    name: String,
    nums: Vec<f64>,
    strs: Vec<String>,
    kids: Vec<Node>,
}

struct Parser<'a> {
    toks: Vec<Tok<'a>>,
    p: usize,
}

impl Parser<'_> {
    fn is_sym(&self, i: usize, c: char) -> bool {
        matches!(self.toks.get(i), Some(Tok::Sym(s)) if *s == c)
    }

    fn is_name(&self, i: usize) -> bool {
        matches!(self.toks.get(i), Some(Tok::Name(_)))
    }

    /// skipTemplate: the template's name, then its braces
    fn skip_template(&mut self) {
        self.p += 1;
        while self.p < self.toks.len() && !self.is_sym(self.p, '{') {
            self.p += 1;
        }
        let mut depth: i64 = 0;
        while self.p < self.toks.len() {
            if self.is_sym(self.p, '{') {
                depth += 1;
            } else if self.is_sym(self.p, '}') {
                depth -= 1;
                if depth == 0 {
                    self.p += 1;
                    return;
                }
            }
            self.p += 1;
        }
    }

    fn body(&mut self, node: &mut Node) {
        while self.p < self.toks.len() {
            let p = self.p;
            if self.is_sym(p, '}') {
                self.p += 1;
                return;
            }
            if self.is_sym(p, '{') {
                // a reference: { name }
                if let Some(Tok::Name(r)) = self.toks.get(p + 1) {
                    if self.is_sym(p + 2, '}') {
                        node.kids.push(Node { ty: "ref".into(), name: r.to_string(), ..Default::default() });
                        self.p += 3;
                        continue;
                    }
                }
                self.p += 1;
                continue;
            }
            if let Tok::Num(v) = self.toks[p] {
                node.nums.push(v);
            } else if let Tok::Str(s) = &self.toks[p] {
                node.strs.push(s.to_string());
            } else if self.is_name(p) && (self.is_sym(p + 1, '{') || (self.is_name(p + 1) && self.is_sym(p + 2, '{'))) {
                let o = self.object();
                node.kids.push(o);
                continue;
            }
            self.p += 1;
        }
    }

    fn object(&mut self) -> Node {
        let ty = match &self.toks[self.p] {
            Tok::Name(s) | Tok::Str(s) => s.to_string(),
            Tok::Num(v) => num_to_string(*v),
            Tok::Sym(c) => c.to_string(),
        };
        self.p += 1;
        let mut name = String::new();
        if self.is_name(self.p) {
            if let Tok::Name(s) = &self.toks[self.p] {
                name = s.to_string();
            }
            self.p += 1;
        }
        let mut node = Node { ty, name, ..Default::default() };
        if self.is_sym(self.p, '{') {
            self.p += 1;
            self.body(&mut node);
        }
        node
    }
}

fn build_tree(toks: Vec<Tok<'_>>) -> Vec<Node> {
    let mut ps = Parser { toks, p: 0 };
    let mut top = Vec::new();
    while ps.p < ps.toks.len() {
        let p = ps.p;
        let (is_name, is_template) = match &ps.toks[p] {
            Tok::Name(s) => (true, s == "template"),
            _ => (false, false),
        };
        if is_template {
            ps.skip_template();
        } else if is_name {
            let o = ps.object();
            top.push(o);
        } else {
            ps.p += 1;
        }
    }
    top
}

// ---- matrices, row-major, for row vectors ----

fn mul(a: &M16, b: &M16) -> M16 {
    let mut out = [0.0f64; 16];
    for i in 0..4 {
        for j in 0..4 {
            let mut s = 0.0f64;
            for k in 0..4 {
                s += a[i * 4 + k] * b[k * 4 + j];
            }
            out[i * 4 + j] = s;
        }
    }
    out
}

/// p * M for a row vector, with w = 1
fn transform(m: &M16, x: f64, y: f64, z: f64) -> Pt {
    [x * m[0] + y * m[4] + z * m[8] + m[12], x * m[1] + y * m[5] + z * m[9] + m[13], x * m[2] + y * m[6] + z * m[10] + m[14]]
}

/// The part being built for one material index: its colour, opacity, texture and faces.
struct Bucket {
    color: Option<Pt>,
    opacity: Option<f64>,
    texture: Option<usize>,
    faces: Vec<f64>,
    uvs: Option<Vec<f64>>,
}

const SKIPPED_TYPES: [&str; 3] = ["AnimationSet", "Animation", "SkinWeights"];

/// The file's texture pictures, with the warnings for those it cannot give. A picture that fails is not remembered, so
/// each part that asks for it warns again (as the TypeScript does).
#[derive(Default)]
struct Textures {
    list: Vec<Value>,
    index: HashMap<String, usize>,
    warnings: Vec<String>,
}

impl Textures {
    fn load(&mut self, files: &[(&str, &[u8])], file: &str) -> Option<usize> {
        if let Some(&hit) = self.index.get(file) {
            return Some(hit);
        }
        let base = base_key(file);
        let mut found: Option<&[u8]> = None;
        for &(k, v) in files {
            if base_key(k) == base {
                found = Some(v);
            }
        }
        let Some(found) = found else {
            self.warnings.push(format!("texture \"{file}\" is not among the picked files"));
            return None;
        };
        let Some((image, mime)) = picture_of(found, file) else {
            self.warnings.push(format!("texture \"{file}\" is not a PNG, JPEG, WebP, GIF, BMP or readable TGA"));
            return None;
        };
        let leaf = file.rsplit(['/', '\\']).next().unwrap_or(file);
        let name = match leaf.rfind('.') {
            Some(dot) if dot > 0 => &leaf[..dot],
            _ => leaf,
        };
        self.list.push(Value::from(Obj::new().set("name", name).set("image", image).set("mime", mime).set("size", 1u32)));
        self.index.insert(file.to_string(), self.list.len() - 1);
        Some(self.list.len() - 1)
    }
}

struct Ctx<'a, 'f> {
    files: &'f [(&'f str, &'f [u8])],
    mats: HashMap<String, &'a Node>,
    textures: Textures,
    parts: Vec<Value>,
    skipped: Obj,
}

/// collect: every Material with a name, in the tree's order (a later one with the same name replaces the earlier)
fn collect<'a>(n: &'a Node, out: &mut HashMap<String, &'a Node>) {
    if n.ty == "Material" && !n.name.is_empty() {
        out.insert(n.name.clone(), n);
    }
    for k in &n.kids {
        collect(k, out);
    }
}

impl<'a> Ctx<'a, '_> {
    fn new_bucket(&mut self, mat: Option<&'a Node>) -> Bucket {
        let color = match mat {
            Some(m) if m.nums.len() >= 3 => Some([m.nums[0], m.nums[1], m.nums[2]]),
            _ => None,
        };
        let opacity = match mat {
            Some(m) if m.nums.len() >= 4 && m.nums[3] < 1.0 => Some(m.nums[3]),
            _ => None,
        };
        let file = mat.and_then(|m| m.kids.iter().find(|k| k.ty == "TextureFilename")).and_then(|t| t.strs.first()).filter(|s| !s.is_empty());
        let mut texture = None;
        if let Some(file) = file {
            texture = self.textures.load(self.files, file);
        }
        Bucket { color, opacity, texture, faces: Vec::new(), uvs: texture.map(|_| Vec::new()) }
    }

    fn emit_mesh(&mut self, mesh: &'a Node, world: &M16, label: &str) -> Result<(), String> {
        let n = &mesh.nums;
        let mut p = 0.0f64;
        // the vertices: their count, then x y z for each
        let nv = at(n, p).unwrap_or(0.0);
        p += 1.0;
        let mut verts: Vec<Pt> = Vec::new();
        let mut i = 0.0f64;
        // each count stops where the numbers run out, as read.ts does, so a made-up count can't loop past the data
        while i < nv {
            let (Some(x), Some(y), Some(z)) = (at(n, p), at(n, p + 1.0), at(n, p + 2.0)) else {
                break;
            };
            verts.push(transform(world, x, y, z));
            p += 3.0;
            i += 1.0;
        }
        // the faces: their count, then a count and the indices for each
        let nf = at(n, p).unwrap_or(0.0);
        p += 1.0;
        let mut faces: Vec<Vec<f64>> = Vec::new();
        let mut f = 0.0f64;
        while f < nf {
            if at(n, p).is_none() {
                break;
            }
            let c = at(n, p).unwrap_or(0.0);
            p += 1.0;
            faces.push(js::slice(n, p, p + c));
            p += c;
            // the face ran past the data: keep what there is, and stop
            if p > n.len() as f64 {
                break;
            }
            f += 1.0;
        }
        // texture coordinates, per vertex (a Map from the index to [u, 1 - v])
        let mut uv_list: Vec<(Option<f64>, f64)> = Vec::new();
        if let Some(tc) = mesh.kids.iter().find(|k| k.ty == "MeshTextureCoords") {
            let nt = at(&tc.nums, 0.0).unwrap_or(0.0);
            let mut k = 0usize;
            while (k as f64) < nt {
                let (Some(u), Some(v)) = (at(&tc.nums, 1.0 + 2.0 * k as f64), at(&tc.nums, 2.0 + 2.0 * k as f64)) else {
                    break;
                };
                uv_list.push((Some(u), 1.0 - v));
                k += 1;
            }
        }
        // materials: one part per material index
        let mut mat_nodes: Vec<Option<&'a Node>> = Vec::new();
        let mut face_mat: Vec<f64> = Vec::new();
        if let Some(ml) = mesh.kids.iter().find(|k| k.ty == "MeshMaterialList") {
            let n_face_idx = at(&ml.nums, 1.0).unwrap_or(0.0);
            face_mat = js::slice(&ml.nums, 2.0, 2.0 + n_face_idx);
            for k in &ml.kids {
                if k.ty == "Material" {
                    mat_nodes.push(Some(k));
                } else if k.ty == "ref" {
                    mat_nodes.push(self.mats.get(&k.name).copied());
                }
            }
        }

        let mut order: Vec<Bucket> = Vec::new();
        let mut by_key: HashMap<u64, usize> = HashMap::new();
        for (fi, idx) in faces.iter().enumerate() {
            let mi = if face_mat.len() == faces.len() {
                face_mat[fi]
            } else if face_mat.len() == 1 {
                face_mat[0]
            } else {
                0.0
            };
            let bi = match by_key.get(&map_key(mi)) {
                Some(&bi) => bi,
                None => {
                    let mat = index_of(mi, mat_nodes.len()).and_then(|k| mat_nodes[k]);
                    let bucket = self.new_bucket(mat);
                    order.push(bucket);
                    by_key.insert(map_key(mi), order.len() - 1);
                    order.len() - 1
                }
            };
            let mut pts: Vec<Pt> = Vec::with_capacity(idx.len());
            for &i in idx {
                match index_of(i, verts.len()) {
                    Some(k) => pts.push(verts[k]),
                    None => return Err(format!("a face of \"{label}\" uses a vertex that the mesh does not have")),
                }
            }
            // left-handed to right-handed: z is negated, so each triangle's corners are reversed
            let conv: Vec<Pt> = pts.iter().map(|q| [q[0], q[1], -q[2]]).collect();
            let tris = triangulate(&conv);
            let bucket = &mut order[bi];
            for [a, b, c] in tris {
                let (ca, cb, cc) = (conv[a], conv[b], conv[c]);
                bucket.faces.extend_from_slice(&[ca[0], ca[1], ca[2], cc[0], cc[1], cc[2], cb[0], cb[1], cb[2]]);
                if let Some(uvs) = &mut bucket.uvs {
                    let uv = |corner: usize| -> (Option<f64>, f64) {
                        let vi = idx[corner];
                        match index_of(vi, uv_list.len()) {
                            Some(k) => uv_list[k],
                            None => (Some(0.0), 0.0),
                        }
                    };
                    let (ua, uc, ub) = (uv(a), uv(c), uv(b));
                    uvs.extend_from_slice(&[ua.0.unwrap_or(f64::NAN), ua.1, uc.0.unwrap_or(f64::NAN), uc.1, ub.0.unwrap_or(f64::NAN), ub.1]);
                }
            }
        }
        for b in order {
            if b.faces.is_empty() {
                continue;
            }
            let (xyz, starts) = flat::runs(&b.faces, 9);
            let faces_n = starts.len();
            let mut part = Obj::new()
                .set("name", label)
                .set("xyz", Value::F64s(xyz))
                .set("starts", Value::U32s(starts))
                .set_opt("color", b.color.map(|c| Obj::new().set("r", c[0]).set("g", c[1]).set("b", c[2])))
                .set_opt("opacity", b.opacity)
                .set_opt("texture", b.texture);
            if let Some(u) = &b.uvs {
                let (uvs, us) = flat::runs(u, 6);
                let follows = us.len() == faces_n;
                part = part.set("uvs", Value::F64s(uvs)).set_opt("uvStarts", (!follows).then(|| Value::U32s(us)));
            }
            self.parts.push(Value::from(part));
        }
        Ok(())
    }

    fn walk(&mut self, n: &'a Node, parent: &M16, label: &str) -> Result<(), String> {
        if n.ty == "Frame" {
            let local: M16 = match n.kids.iter().find(|k| k.ty == "FrameTransformMatrix") {
                Some(fm) if fm.nums.len() >= 16 => {
                    let mut m = [0.0f64; 16];
                    m.copy_from_slice(&fm.nums[..16]);
                    m
                }
                _ => IDENTITY,
            };
            let world = mul(&local, parent);
            let frame_label = if n.name.is_empty() { label.to_string() } else { n.name.clone() };
            for k in &n.kids {
                if k.ty == "Frame" {
                    self.walk(k, &world, &frame_label)?;
                } else if k.ty == "Mesh" {
                    let lbl = if k.name.is_empty() { frame_label.clone() } else { k.name.clone() };
                    self.emit_mesh(k, &world, &lbl)?;
                }
            }
        } else if n.ty == "Mesh" {
            let lbl = if n.name.is_empty() { label.to_string() } else { n.name.clone() };
            self.emit_mesh(n, parent, &lbl)?;
        } else if SKIPPED_TYPES.contains(&n.ty.as_str()) {
            let key = match n.ty.as_str() {
                "AnimationSet" => "animation set",
                "Animation" => "animation",
                _ => "skin weights",
            };
            let count = match self.skipped.get(key) {
                Some(Value::Num(c)) => *c,
                _ => 0.0,
            };
            self.skipped.put(key, count + 1.0);
        }
        Ok(())
    }
}

/// readDirectX(bytes, name, files): the file's parts, a MeshModel as read.ts gives it, or the message read.ts throws.
/// `files` are the picked files' names and bytes, in the order the program gave them (a Map's order).
/// The window a block of a compressed .x file inflates after (directx/src/read.ts's MSZIP_WINDOW).
const MSZIP_WINDOW: usize = 32768;

/// A compressed .x file (form "tzip" or "bzip") as its plain file: the header's form made "txt " or "bin ", and the body
/// inflated block by block (see read.ts's unMszip: a 32-bit size of the plain file, then blocks of a 16-bit inflated size,
/// a 16-bit size taken counting its "CK", the "CK", and raw deflate after the 32 KB before). None when the blocks do not
/// hold the size the header gives.
fn un_mszip(bytes: &[u8], form: &str) -> Option<Vec<u8>> {
    if bytes.len() < 20 {
        return None;
    }
    let u16_at = |i: usize| u16::from_le_bytes([bytes[i], bytes[i + 1]]) as usize;
    let total = u32::from_le_bytes([bytes[16], bytes[17], bytes[18], bytes[19]]) as usize;
    if total < 16 {
        return None;
    }
    let mut body: Vec<u8> = Vec::new();
    let mut pos = 20usize;
    while body.len() < total - 16 {
        if pos + 6 > bytes.len() {
            return None;
        }
        let inflated = u16_at(pos);
        let takes = u16_at(pos + 2);
        if bytes[pos + 4] != 0x43 || bytes[pos + 5] != 0x4b || takes < 2 || pos + 4 + takes > bytes.len() {
            return None;
        }
        let window = body.len().min(MSZIP_WINDOW);
        let dictionary = body[body.len() - window..].to_vec();
        let block = rodeo_codecs::flate::inflate_raw(&bytes[pos + 6..pos + 4 + takes], &dictionary).ok()?;
        if block.len() != inflated {
            return None;
        }
        body.extend_from_slice(&block);
        pos += 4 + takes;
    }
    if body.len() != total - 16 {
        return None;
    }
    let mut out = Vec::with_capacity(16 + body.len());
    out.extend_from_slice(&bytes[..16]);
    out[8..12].copy_from_slice(if form == "tzip" { b"txt " } else { b"bin " });
    out.extend_from_slice(&body);
    Some(out)
}

pub fn read_directx(bytes: &[u8], name: &str, files: &[(&str, &[u8])]) -> Result<Value, String> {
    if bytes.len() < 16 {
        return Err("the .x file is too short for its header".into());
    }
    let head = js::decode_utf8(&bytes[..16]);
    if !head.starts_with("xof ") {
        return Err(format!("not a DirectX .x file: it starts \"{}\"", slice_str(&head, 0.0, 4.0)));
    }
    let form = slice_str(&head, 8.0, 12.0);
    if form == "tzip" || form == "bzip" {
        let plain = un_mszip(bytes, &form).ok_or_else(|| {
            format!("this compressed .x file ({form}) does not inflate: its blocks are damaged or not MSZIP")
        })?;
        return read_directx(&plain, name, files);
    }
    let float_size = if slice_str(&head, 12.0, 16.0) == "0064" { 8 } else { 4 };
    if form != "txt " && form != "bin " {
        return Err(format!("the .x format \"{form}\" is not read"));
    }
    if !(head.starts_with("xof 0302") || head.starts_with("xof 0303")) {
        return Err(format!("the .x template version \"{}\" is not read: 0302 and 0303", slice_str(&head, 4.0, 8.0)));
    }

    let text = if form == "bin " { String::new() } else { js::decode_utf8(&bytes[16..]) };
    let toks: Vec<Tok<'_>> = if form == "bin " { read_binary(bytes, 16, float_size)? } else { read_text(&text)? };
    let top = build_tree(toks);

    let mut mats: HashMap<String, &Node> = HashMap::new();
    for n in &top {
        collect(n, &mut mats);
    }

    let mut ctx = Ctx { files, mats, textures: Textures::default(), parts: Vec::new(), skipped: Obj::new() };
    for n in &top {
        ctx.walk(n, &IDENTITY, name)?;
    }

    if ctx.parts.is_empty() {
        return Err("the .x file has no mesh to draw".into());
    }
    let warnings = std::mem::take(&mut ctx.textures.warnings);
    let texture_list = std::mem::take(&mut ctx.textures.list);
    Ok(Obj::new()
        .set("parts", Value::Arr(ctx.parts))
        .set("skipped", ctx.skipped)
        .set("frame", Obj::new().set("mm", 1000u32).set("yUp", true))
        .set_opt("textures", (!texture_list.is_empty()).then(|| Value::Arr(texture_list)))
        .set_opt("warnings", (!warnings.is_empty()).then(|| Value::from(warnings)))
        .into())
}
