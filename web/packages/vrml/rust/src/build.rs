//! The Build of ../src/read.ts: one file's parts, textures, skipped counts, lines, points and warnings, and the MeshModel
//! it finishes to. Output keys come in read.ts's order (parts, skipped, frame, textures, warnings, tree, tags).

use crate::flat::Runs;
use std::collections::HashMap;

use rodeo_codecs::bytes::crc32;
use rodeo_codecs::flate::deflate;
use rodeo_codecs::picture::picture_of;
use rodeo_format::{js, Obj, Value};

use crate::geo::{is_int, reverse_pairs, Geo, Rgb};
use crate::jsx::hex_of;
use crate::matrix::{at, det3, M4};
use crate::scene::{base_name, sibling_of, Budget, Files, VNode};
use crate::{FACE_LIMIT, LINE_LIMIT, POINT_LIMIT};

/// A texture's picture: its name, its image bytes and mime, and its size in metres of one image's width (1000 / mm).
pub struct Texture {
    pub name: String,
    pub image: Vec<u8>,
    pub mime: &'static str,
    pub size: f64,
}

/// A part: the faces of one name, colour, opacity and texture, with their (u, v) when textured.
pub struct Part {
    pub name: String,
    pub faces: Runs,
    pub uvs: Runs,
    pub rgb: Option<Rgb>,
    pub opacity: Option<f64>,
    pub texture: Option<usize>,
}

/// A TextureTransform: centre, scale, rotation about the centre in radians, translation.
#[derive(Clone, Copy)]
pub struct Tt {
    pub c: [f64; 2],
    pub s: [f64; 2],
    pub r: f64,
    pub t: [f64; 2],
}

/// What a Shape's appearance gives its faces.
#[derive(Clone, Copy, Default)]
pub struct Look {
    pub rgb: Option<Rgb>,
    pub opacity: Option<f64>,
    pub texture: Option<usize>,
    pub tt: Option<Tt>,
}

/// The canonical bits of a number for keys: JavaScript's String(x) is equal for two numbers exactly when these are.
pub fn canon_bits(x: f64) -> u64 {
    if x.is_nan() {
        0x7ff8_0000_0000_0000
    } else {
        (x + 0.0).to_bits()
    }
}

/// The inputs a face's part key is made from, as bits: its colour, its opacity, its texture, and whether it is textured.
type RawKey = (Option<[u64; 3]>, Option<u64>, Option<usize>, bool);

/// `data:image/png;base64,…` or `data:image/jpeg;base64,…`: the kind (png or jpeg) and the data.
fn data_image(url: &str) -> Option<(&'static str, &str)> {
    let rest = url.strip_prefix("data:image/")?;
    if let Some(d) = rest.strip_prefix("png;base64,") {
        return Some(("png", d));
    }
    rest.strip_prefix("jpeg;base64,").map(|d| ("jpeg", d))
}

/// The bytes a base64 text is, as atob reads it (whitespace removed, one or two trailing `=` dropped, a length of 4n + 1 or
/// a character outside the alphabet refused): None where atob throws.
pub fn from_base64(text: &str) -> Option<Vec<u8>> {
    let mut s: String = text.chars().filter(|c| !matches!(c, '\t' | '\n' | '\x0c' | '\r' | ' ')).collect();
    if s.len() % 4 == 0 {
        if s.ends_with("==") {
            s.truncate(s.len() - 2);
        } else if s.ends_with('=') {
            s.truncate(s.len() - 1);
        }
    }
    if s.len() % 4 == 1 || !s.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'+' || c == b'/') {
        return None;
    }
    let bytes = s.as_bytes();
    let mut out = vec![0u8; (bytes.len() * 6) / 8];
    let mut buf: u32 = 0;
    let mut bits: u32 = 0;
    let mut n = 0usize;
    for &c in bytes {
        let v: u32 = match c {
            65..=90 => (c - 65) as u32,
            97..=122 => (c - 71) as u32,
            48..=57 => (c + 4) as u32,
            b'+' => 62,
            _ => 63,
        };
        buf = ((buf << 6) | v) & 0xffff;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out[n] = ((buf >> bits) & 255) as u8;
            n += 1;
        }
    }
    Some(out)
}

fn pad2(s: &str) -> String {
    if s.len() >= 2 {
        s.to_string()
    } else {
        format!("{}{}", "0".repeat(2 - s.len()), s)
    }
}

/// A PNG of packed pixel values at 8 bits a channel: grey (1), grey and alpha (2), RGB (3) or RGBA (4).
pub fn encode_png(w: usize, h: usize, comp: usize, values: &[f64]) -> Vec<u8> {
    let row = w * comp;
    let mut raw = vec![0u8; (row + 1) * h];
    for y in 0..h {
        for x in 0..w {
            let v = js::to_uint32(values[y * w + x]);
            for c in 0..comp {
                raw[y * (row + 1) + 1 + x * comp + c] = ((v >> (8 * (comp - 1 - c))) & 255) as u8;
            }
        }
    }
    let mut ihdr = vec![0u8; 13];
    ihdr[0..4].copy_from_slice(&(w as u32).to_be_bytes());
    ihdr[4..8].copy_from_slice(&(h as u32).to_be_bytes());
    ihdr[8] = 8;
    ihdr[9] = match comp {
        1 => 0,
        2 => 4,
        3 => 2,
        _ => 6,
    };
    let chunks = [png_chunk("IHDR", &ihdr), png_chunk("IDAT", &deflate(&raw)), png_chunk("IEND", &[])];
    let mut out = vec![137u8, 80, 78, 71, 13, 10, 26, 10];
    for c in chunks {
        out.extend_from_slice(&c);
    }
    out
}

fn png_chunk(kind: &str, data: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(12 + data.len());
    out.extend_from_slice(&(data.len() as u32).to_be_bytes());
    out.extend_from_slice(kind.as_bytes());
    out.extend_from_slice(data);
    out.extend_from_slice(&crc32(&out[4..8 + data.len()]).to_be_bytes());
    out
}

/// A TextureTransform's (u, v): moved to its centre, scaled, turned, moved back, then translated.
fn transform_uv(tt: &Tt, u: f64, v: f64) -> [f64; 2] {
    let x = (u - tt.c[0]) * tt.s[0];
    let y = (v - tt.c[1]) * tt.s[1];
    let cos = js::cos(tt.r);
    let sin = js::sin(tt.r);
    [cos * x - sin * y + tt.c[0] + tt.t[0], sin * x + cos * y + tt.c[1] + tt.t[1]]
}

/// Collects one file's parts, textures, skipped counts, lines, points and warnings.
pub struct Build<'a> {
    pub mm: f64,
    files: Option<&'a Files<'a>>,
    budget: &'a Budget,
    pub parts: Vec<Part>,
    part_index: HashMap<String, usize>,
    pub skipped: Vec<(String, f64)>,
    pub warnings: Vec<String>,
    pub textures: Vec<Texture>,
    pub lines: Vec<(Vec<f64>, Option<Rgb>)>,
    pub loci: Vec<(Vec<f64>, Option<Rgb>)>,
    /// the base names of the files being read (the scene, then each Inline's file within it), for a loop to be seen
    pub inlining: Vec<String>,
    texture_made: HashMap<String, Option<usize>>,
    faces: usize,
    cut: bool,
    lines_cut: bool,
    loci_cut: bool,
    /// nodes the walk has visited (a USE shares its node, so one scene can reach the same node many times)
    pub visits: usize,
}

impl<'a> Build<'a> {
    /// `mm` is the scene's millimetres per unit; `files` are the files beside it, by base name in lower case
    pub fn new(mm: f64, files: Option<&'a Files<'a>>, root: &str, budget: &'a Budget) -> Build<'a> {
        let mut inlining = Vec::new();
        if !root.is_empty() {
            inlining.push(base_name(root));
        }
        Build {
            mm,
            files,
            budget,
            parts: Vec::new(),
            part_index: HashMap::new(),
            skipped: Vec::new(),
            warnings: Vec::new(),
            textures: Vec::new(),
            lines: Vec::new(),
            loci: Vec::new(),
            inlining,
            texture_made: HashMap::new(),
            faces: 0,
            cut: false,
            lines_cut: false,
            loci_cut: false,
            visits: 0,
        }
    }

    pub fn files(&self) -> Option<&'a Files<'a>> {
        self.files
    }

    pub fn budget(&self) -> &'a Budget {
        self.budget
    }

    pub fn skip(&mut self, kind: &str, n: f64) {
        match self.skipped.iter_mut().find(|(k, _)| k == kind) {
            Some(entry) => entry.1 += n,
            None => self.skipped.push((kind.to_string(), n)),
        }
    }

    /// The bytes of the file beside the scene that a URL names, or None when none is in the import.
    pub fn sibling(&self, url: &str) -> Option<&'a [u8]> {
        sibling_of(self.files, url)
    }

    pub fn warn(&mut self, msg: String) {
        if !self.warnings.contains(&msg) {
            self.warnings.push(msg);
        }
    }

    /// Adds a polyline (x, y, z flat, placed in the file's units, y up) with its colour when it has one.
    pub fn line(&mut self, flat: Vec<f64>, rgb: Option<Rgb>) {
        if flat.len() < 6 {
            self.skip("line with fewer than two points", 1.0);
            return;
        }
        if self.lines.len() >= LINE_LIMIT {
            if !self.lines_cut {
                self.warn(format!("the file has more than {LINE_LIMIT} lines; the rest are left out"));
            }
            self.lines_cut = true;
            self.skip("line past the limit", 1.0);
            return;
        }
        self.lines.push((flat, rgb));
    }

    /// Adds a point (x, y, z placed, y up) with its colour when it has one.
    pub fn point(&mut self, p: Vec<f64>, rgb: Option<Rgb>) {
        if self.loci.len() >= POINT_LIMIT {
            if !self.loci_cut {
                self.warn(format!("the file has more than {POINT_LIMIT} points; the rest are left out"));
            }
            self.loci_cut = true;
            self.skip("point past the limit", 1.0);
            return;
        }
        self.loci.push((p, rgb));
    }

    /// The texture index of an ImageTexture or PixelTexture node (made once per image), None when its image is not in the file.
    pub fn texture(&mut self, node: &VNode) -> Option<usize> {
        if node.kind == "PixelTexture" {
            let img = node.nums("image");
            let dims = (img.first().copied(), img.get(1).copied(), img.get(2).copied());
            let usable = match dims {
                (Some(w), Some(h), Some(comp)) => {
                    is_int(w) && is_int(h) && is_int(comp) && w > 0.0 && h > 0.0 && (1.0..=4.0).contains(&comp) && (img.len() as f64) >= 3.0 + w * h
                }
                _ => false,
            };
            if !usable {
                self.warn("a PixelTexture with no usable image is left plain".to_string());
                return None;
            }
            let (w, h, comp) = (img[0] as usize, img[1] as usize, img[2] as usize);
            let values = &img[3..3 + w * h];
            let key = format!("pixels:{}x{}x{}:{}", w, h, comp, values.iter().map(|&x| format!("{:x}", canon_bits(x))).collect::<Vec<_>>().join(","));
            if let Some(cached) = self.texture_made.get(&key) {
                return *cached;
            }
            let name = node.def.clone().unwrap_or_else(|| format!("pixels {}", self.textures.len() + 1));
            let image = encode_png(w, h, comp, values);
            self.textures.push(Texture { name, image, mime: "image/png", size: 1000.0 / self.mm });
            let index = self.textures.len() - 1;
            self.texture_made.insert(key, Some(index));
            return Some(index);
        }
        let urls: Vec<String> = node.strs("url").to_vec();
        let url: String = urls
            .iter()
            .find(|u| u.starts_with("data:"))
            .cloned()
            .or_else(|| urls.iter().find(|u| self.sibling(u).is_some()).cloned())
            .or_else(|| urls.first().cloned())
            .unwrap_or_default();
        if url.is_empty() {
            return None;
        }
        let seen = format!("url:{url}");
        if let Some(cached) = self.texture_made.get(&seen) {
            return *cached;
        }
        let mut index: Option<usize> = None;
        if let Some((kind, data)) = data_image(&url) {
            let stripped: String = data.chars().filter(|c| !js::is_space(*c)).collect();
            match from_base64(&stripped) {
                Some(image) => {
                    let name = node.def.clone().unwrap_or_else(|| format!("texture {}", self.textures.len() + 1));
                    let mime = if kind == "png" { "image/png" } else { "image/jpeg" };
                    self.textures.push(Texture { name, image, mime, size: 1000.0 / self.mm });
                    index = Some(self.textures.len() - 1);
                }
                None => self.warn("an embedded texture whose data is not base64 is left plain".to_string()),
            }
        } else if url.starts_with("data:") {
            self.warn("an embedded texture that is not PNG or JPEG is left plain".to_string());
        } else {
            // a picture beside the scene is read as it is (PNG, JPEG, GIF, BMP or WebP); one not picked or dropped is not in the import
            let bytes = self.sibling(&url);
            let pic = bytes.and_then(|b| picture_of(b, &url));
            match (pic, bytes) {
                (Some((image, mime)), _) => {
                    let name = node.def.clone().unwrap_or_else(|| base_name(&url));
                    self.textures.push(Texture { name, image, mime, size: 1000.0 / self.mm });
                    index = Some(self.textures.len() - 1);
                }
                (None, Some(_)) => self.warn(format!("texture {url} is not a picture this reader reads: its faces are plain")),
                (None, None) => self.warn(format!("texture {url} is not in the import (pick or drop it with the scene): its faces are plain")),
            }
        }
        self.texture_made.insert(seen, index);
        index
    }

    /// Adds a geometry's faces, placed by `m`, to the part for each name, colour, opacity and texture.
    pub fn emit(&mut self, geo: &Geo, m: &M4, name: &str, look: &Look) {
        let flip = det3(m) < 0.0;
        let p = &geo.pts;
        // the part of the last face, by the inputs its key is made from: a face with the same inputs takes that part without
        // the key being made again (the usual case, a mesh's faces share one look)
        let mut last: Option<(RawKey, usize)> = None;
        for poly in &geo.polys {
            if self.faces >= FACE_LIMIT {
                if !self.cut {
                    self.warn(format!("the file has more than {FACE_LIMIT} faces; the rest are left out"));
                }
                self.cut = true;
                self.skip("face past the limit", 1.0);
                continue;
            }
            self.faces += 1;
            let n = poly.v.len();
            let mut flat: Vec<f64> = Vec::with_capacity(n * 3);
            for t in 0..n {
                let v = if flip { poly.v[n - 1 - t] } else { poly.v[t] };
                let q = at(m, crate::geo::pget(p, 3.0 * v), crate::geo::pget(p, 3.0 * v + 1.0), crate::geo::pget(p, 3.0 * v + 2.0));
                flat.extend_from_slice(&q);
            }
            let textured = look.texture.is_some() && poly.uv.is_some();
            let mut uv: Vec<f64> = Vec::new();
            if let (true, Some(puv)) = (textured, poly.uv.as_ref()) {
                let rev: Vec<f64>;
                let src: &[f64] = if flip {
                    rev = reverse_pairs(puv);
                    &rev
                } else {
                    puv
                };
                let mut i = 0;
                while i + 1 < src.len() {
                    match look.tt {
                        Some(tt) => {
                            let t = transform_uv(&tt, src[i], src[i + 1]);
                            uv.extend_from_slice(&t);
                        }
                        None => uv.extend_from_slice(&[src[i], src[i + 1]]),
                    }
                    i += 2;
                }
            }
            let rgb = poly.rgb.or(look.rgb);
            let raw: RawKey = (
                rgb.map(|c| [canon_bits(c[0]), canon_bits(c[1]), canon_bits(c[2])]),
                look.opacity.map(canon_bits),
                if textured { look.texture } else { None },
                textured,
            );
            let idx = match last {
                Some((prev, i)) if prev == raw => i,
                _ => {
                    // faces whose colours agree to 1/32 share a part (a per-vertex grid would otherwise make one part a face); the part keeps its first face's colour
                    let shade = match rgb {
                        Some(c) => c.iter().map(|x| js::num_to_string(js::round(x * 32.0))).collect::<Vec<_>>().join(","),
                        None => "-".to_string(),
                    };
                    let opacity = look.opacity.unwrap_or(1.0);
                    let tex = if textured { look.texture.map(|t| t.to_string()).unwrap_or_default() } else { "-".to_string() };
                    let key = format!("{}|{}|{}|{}|{}", name.len(), name, shade, js::num_to_string(opacity), tex);
                    let i = match self.part_index.get(&key) {
                        Some(&i) => i,
                        None => {
                            self.parts.push(Part {
                                name: name.to_string(),
                                faces: Runs::new(),
                                uvs: Runs::new(),
                                rgb,
                                opacity: look.opacity.filter(|&o| o < 1.0),
                                texture: if textured { look.texture } else { None },
                            });
                            let i = self.parts.len() - 1;
                            self.part_index.insert(key, i);
                            i
                        }
                    };
                    last = Some((raw, i));
                    i
                }
            };
            self.parts[idx].faces.push(&flat);
            if textured {
                self.parts[idx].uvs.push(&uv);
            }
        }
    }

    /// The MeshModel this file reads to (read.ts's finish), with its keys in read.ts's order.
    pub fn finish(self) -> Value {
        let tree = !self.lines.is_empty() || !self.loci.is_empty();
        let mut file = Obj::new();
        // the parts move out here: as the file's own parts (no tree), or as the tree's top parts, their faces turned
        let (file_parts, top_parts): (Vec<Value>, Vec<Value>) = if tree {
            (Vec::new(), self.parts.into_iter().map(|p| part_value(p, true)).collect())
        } else {
            (self.parts.into_iter().map(|p| part_value(p, false)).collect(), Vec::new())
        };
        file = file.set("parts", file_parts);
        let mut skipped = Obj::new();
        for (k, n) in &self.skipped {
            skipped = skipped.set(k, *n);
        }
        file = file.set("skipped", skipped);
        file = file.set("frame", Obj::new().set("mm", self.mm).set("yUp", !tree));
        if !self.textures.is_empty() {
            let items: Vec<Value> = self
                .textures
                .into_iter()
                .map(|t| Value::from(Obj::new().set("name", t.name.as_str()).set("image", t.image).set("mime", t.mime).set("size", t.size)))
                .collect();
            file = file.set("textures", items);
        }
        if !self.warnings.is_empty() {
            file = file.set("warnings", self.warnings);
        }
        if tree {
            // lines and points come in through the tree, which is z up: the model's y-up coordinates are turned here (y becomes
            // -z and z becomes y, as the frame's turn does), and the frame then says metres, z up, with no further turn
            let mut tags: Vec<(String, Option<Rgb>)> = Vec::new();
            let mut tag_of = |kind: &str, rgb: Option<Rgb>| -> String {
                let name = match rgb {
                    Some(c) => format!("{} {}", kind, c.iter().map(|&x| pad2(&hex_of(js::round(x * 255.0)))).collect::<String>()),
                    None => kind.to_string(),
                };
                if !tags.iter().any(|(n, _)| *n == name) {
                    tags.push((name.clone(), rgb));
                }
                name
            };
            let lines: Vec<Value> = self
                .lines
                .into_iter()
                .map(|(pts, rgb)| Value::from(Obj::new().set("points", turn(pts)).set("closed", false).set("tag", tag_of("Lines", rgb))))
                .collect();
            let points: Vec<Value> = self
                .loci
                .into_iter()
                .map(|(pos, rgb)| Value::from(Obj::new().set("at", turn(pos)).set("tag", tag_of("Points", rgb))))
                .collect();
            let top = Obj::new()
                .set("parts", top_parts)
                .set("groups", Vec::<Value>::new())
                .set("instances", Vec::<Value>::new())
                .set("lines", lines)
                .set("points", points);
            let tree_obj = Obj::new().set("symbols", Vec::<Value>::new()).set("top", top);
            file = file.set("tree", tree_obj);
            if !tags.is_empty() {
                let items: Vec<Value> = tags
                    .iter()
                    .map(|(name, rgb)| {
                        let o = Obj::new().set("name", name.as_str());
                        Value::from(match rgb {
                            Some(c) => o.set("color", Obj::new().set("r", c[0]).set("g", c[1]).set("b", c[2])),
                            None => o,
                        })
                    })
                    .collect();
                file = file.set("tags", items);
            }
        }
        Value::from(file)
    }
}

/// A part as the model has it: its name, faces, colour, opacity, and texture with its (u, v). With `turned`, its faces are
/// turned to the tree's axes.
fn part_value(p: Part, turned: bool) -> Value {
    let Part { name, mut faces, uvs, rgb, opacity, texture } = p;
    if turned {
        turn_faces(&mut faces.xyz, &faces.starts);
    }
    // the texture places follow the corners when each face has as many places as corners, else they keep their starts (flatUvs)
    let follows = uvs.starts.len() == faces.starts.len() && uvs.starts.iter().zip(&faces.starts).all(|(&u, &s)| u == s / 3 * 2);
    let mut o = Obj::new().set("name", name.as_str()).set("xyz", Value::F64s(faces.xyz)).set("starts", Value::U32s(faces.starts));
    if let Some(c) = rgb {
        o = o.set("color", Obj::new().set("r", c[0]).set("g", c[1]).set("b", c[2]));
    }
    if let Some(op) = opacity {
        o = o.set("opacity", op);
    }
    if let Some(t) = texture {
        o = o.set("texture", t as f64).set("uvs", Value::F64s(uvs.xyz));
        o = o.set_opt("uvStarts", (!follows).then(|| Value::U32s(uvs.starts)));
    }
    Value::from(o)
}

/// Each face of a flat run turned in place, as `turn` turns a face: its x, y, z triples from the model's y-up axes to z-up.
fn turn_faces(xyz: &mut [f64], starts: &[u32]) {
    for w in starts.windows(2) {
        let (a, b) = (w[0] as usize, w[1] as usize);
        let mut i = a;
        while i + 2 < b {
            let y = xyz[i + 1];
            let z = xyz[i + 2];
            xyz[i + 1] = -z;
            xyz[i + 2] = y;
            i += 3;
        }
    }
}

/// A flat x, y, z list turned from the model's y-up axes to the tree's z-up ones (y becomes -z, z becomes y).
fn turn(mut q: Vec<f64>) -> Vec<f64> {
    let mut i = 0;
    while i + 2 < q.len() {
        let y = q[i + 1];
        let z = q[i + 2];
        q[i + 1] = -z;
        q[i + 2] = y;
        i += 3;
    }
    q
}

