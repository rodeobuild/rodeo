//! ../src/read.ts in Rust (parseObj, readObj, parseObjZip), with curves.rs and surfaces.rs, step for step: the same
//! statements read in the same order, the same warnings in the same order, the same model to the bit. read.ts says what
//! each step is for; the comments here say only where the Rust differs in shape.
//!
//! The TypeScript's Map keys (a material's name, a bucket's group, material and texture) are kept as the same strings,
//! `\u{1}`-joined, so two buckets the TypeScript would merge are merged here too.

use crate::curves::{self, Curve};
use crate::jsx::{self, en, strip_comment};
use crate::surfaces::{self, Surf, TrimCurve, TrimGroup, TrimPiece};
use rodeo_codecs::picture::picture_of;
use rodeo_codecs::unzip::unzip;
use crate::fast::{self as f, to_number};
use rodeo_format::js;
use rodeo_format::text::{base_key, decode_text};
use rodeo_format::{Obj, Value};
use std::collections::{HashMap, HashSet};
use std::rc::Rc;

/// readObj's result: the model, and how many materials the `.mtl` libraries held.
pub struct ObjRead {
    pub file: Value,
    pub materials: usize,
}

/// A number clamped to 0..1, 0 when it is not finite.
fn clamp01(v: f64) -> f64 {
    if v.is_finite() {
        js::min(1.0, js::max(0.0, v))
    } else {
        0.0
    }
}

/// `Number(words[i])`: NaN past the words (Number(undefined) is NaN, where the TypeScript used to push undefined).
fn num_at(words: &[&str], i: usize) -> f64 {
    words.get(i).map_or(f64::NAN, |w| to_number(w))
}

/// `/^[+-]?\d+$/`
fn is_int_text(s: &str) -> bool {
    let d = if s.starts_with('+') || s.starts_with('-') { &s[1..] } else { s };
    !d.is_empty() && d.bytes().all(|b| b.is_ascii_digit())
}

/// `/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i`: a plain number as a statement writes it.
fn is_number(w: &str) -> bool {
    let b = w.as_bytes();
    let n = b.len();
    let mut i = 0usize;
    if i < n && (b[i] == b'+' || b[i] == b'-') {
        i += 1;
    }
    let digits = |i: &mut usize| -> usize {
        let s = *i;
        while *i < n && b[*i].is_ascii_digit() {
            *i += 1;
        }
        *i - s
    };
    if digits(&mut i) > 0 {
        if i < n && b[i] == b'.' {
            i += 1;
            digits(&mut i);
        }
    } else {
        if !(i < n && b[i] == b'.') {
            return false;
        }
        i += 1;
        if digits(&mut i) == 0 {
            return false;
        }
    }
    if i < n && (b[i] == b'e' || b[i] == b'E') {
        i += 1;
        if i < n && (b[i] == b'+' || b[i] == b'-') {
            i += 1;
        }
        if digits(&mut i) == 0 {
            return false;
        }
    }
    i == n
}

/// indexOf(text, count): the 1-based index a statement's number names among `count` items (back from the latest when
/// negative); None when it names none.
fn index_of(text: &str, count: usize) -> Option<usize> {
    // an integer of up to 15 digits is read here as its own value (exact, so the same as Number's and the float compare)
    if let Some(i) = f::small_int(text) {
        let c = count as i64;
        let at = if i > 0 {
            i - 1
        } else if i < 0 {
            c + i
        } else {
            -1
        };
        return if at >= 0 && at < c { Some(at as usize) } else { None };
    }
    if !is_int_text(text) {
        return None;
    }
    let i = to_number(text);
    let c = count as f64;
    let at = if i > 0.0 {
        i - 1.0
    } else if i < 0.0 {
        c + i
    } else {
        -1.0
    };
    if at >= 0.0 && at < c {
        Some(at as usize)
    } else {
        None
    }
}

/// curv2Ref: a curv2 number in a trim or hole statement, from 1, or back from the last curv2 read; NaN when it names none.
fn curv2_ref(text: &str, count: usize) -> f64 {
    if !is_int_text(text) {
        return f64::NAN;
    }
    let d = to_number(text);
    let c = count as f64;
    let at = if d > 0.0 {
        d
    } else if d < 0.0 {
        c + d + 1.0
    } else {
        f64::NAN
    };
    if at >= 1.0 && at <= c {
        at
    } else {
        f64::NAN
    }
}

/// `w.split("/")[0]`
fn first_part(w: &str) -> &str {
    f::first_part(w)
}

/// `s.search(/\s/)` then the head before it and the rest after it, trimmed.
fn split_head(s: &str) -> (&str, &str) {
    f::split_head(s)
}

/// `text.replace(/\\\r?\n/g, " ")`
fn join_continuations(text: &str) -> std::borrow::Cow<'_, str> {
    if !text.as_bytes().contains(&b'\\') {
        return std::borrow::Cow::Borrowed(text);
    }
    let b = text.as_bytes();
    let mut out = String::with_capacity(text.len());
    let mut last = 0usize;
    let mut i = 0usize;
    while i < b.len() {
        if b[i] == b'\\' {
            if i + 1 < b.len() && b[i + 1] == b'\n' {
                out.push_str(&text[last..i]);
                out.push(' ');
                i += 2;
                last = i;
                continue;
            }
            if i + 2 < b.len() && b[i + 1] == b'\r' && b[i + 2] == b'\n' {
                out.push_str(&text[last..i]);
                out.push(' ');
                i += 3;
                last = i;
                continue;
            }
        }
        i += 1;
    }
    out.push_str(&text[last..]);
    std::borrow::Cow::Owned(out)
}

/// `line.replace(/\\ /g, "\0").split(/\s+/).filter(n => n !== "").map(n => n.replace(/\0/g, " "))`: an mtllib's names.
fn library_names(rest: &str) -> Vec<String> {
    let replaced = rest.replace("\\ ", "\u{0}");
    js::split_ws_iter(&replaced).filter(|n| !n.is_empty()).map(|n| n.replace('\u{0}', " ")).collect()
}

/// An all-ASCII line (joined[start..end], with its first '#' at `hash`, usize::MAX for none) as statements, split_head and
/// split_ws_into give it, in one pass: the comment cut, the trim, the head, the rest and its words. None for a blank line.
fn ascii_line<'s>(joined: &'s str, start: usize, end: usize, hash: usize, words: &mut Vec<&'s str>) -> Option<(&'s str, &'s str)> {
    let b = joined.as_bytes();
    let ws = |c: u8| c == b' ' || (9..=13).contains(&c);
    let stop = end.min(hash);
    let mut k = start;
    while k < stop && ws(b[k]) {
        k += 1;
    }
    if k >= stop {
        words.clear();
        return None;
    }
    let head_start = k;
    while k < stop && !ws(b[k]) {
        k += 1;
    }
    let head = &joined[head_start..k];
    let mut e = stop;
    while e > k && ws(b[e - 1]) {
        e -= 1;
    }
    let mut r = k;
    while r < e && ws(b[r]) {
        r += 1;
    }
    words.clear();
    let mut i = r;
    while i < e {
        let s0 = i;
        while i < e && !ws(b[i]) {
            i += 1;
        }
        words.push(&joined[s0..i]);
        while i < e && ws(b[i]) {
            i += 1;
        }
    }
    Some((head, &joined[r..e]))
}

/// The word at the start of `s` (`/^\S+/`), or "".
fn word(s: &str) -> &str {
    let end = s.char_indices().find(|&(_, c)| js::is_space(c)).map_or(s.len(), |(i, _)| i);
    &s[..end]
}

/// read.ts's take: the word at the start, and the rest of the text after it with its spaces trimmed.
fn take<'a>(s: &mut &'a str) -> &'a str {
    let cur: &'a str = *s;
    let w = word(cur);
    *s = js::trim_start(&cur[w.len()..]);
    w
}

/// The options a `map_Kd` line takes that the reader knows, each with how many words it takes after it.
const MAP_OPTIONS: [(&str, usize); 10] = [
    ("-blendu", 1),
    ("-blendv", 1),
    ("-cc", 1),
    ("-clamp", 1),
    ("-bm", 1),
    ("-imfchan", 1),
    ("-type", 1),
    ("-texres", 1),
    ("-boost", 1),
    ("-mm", 2),
];

/// The material lines Rodeo counts as not read (see read.ts's UNREAD_MTL). Only the table's own keys count: a line
/// headed `constructor` or `__proto__` is not one of them.
const UNREAD_MTL: [(&str, &str); 13] = [
    ("Pr", "physically based setting"),
    ("Pm", "physically based setting"),
    ("Ps", "physically based setting"),
    ("Pc", "physically based setting"),
    ("Pcr", "physically based setting"),
    ("aniso", "physically based setting"),
    ("anisor", "physically based setting"),
    ("norm", "other material map"),
    ("bump", "other material map"),
    ("Bump", "other material map"),
    ("disp", "other material map"),
    ("decal", "other material map"),
    ("refl", "other material map"),
];

/// unreadKind: the kind of a material line Rodeo counts, or None.
fn unread_kind(head: &str, words: &[&str]) -> Option<&'static str> {
    if head.starts_with("map_") && head != "map_Kd" {
        return Some("other material map");
    }
    if head == "Ke" {
        return if words.iter().take(3).any(|w| to_number(w) > 0.0) { Some("emissive colour") } else { None };
    }
    UNREAD_MTL.iter().find(|(k, _)| *k == head).map(|(_, v)| *v)
}

/// A `map_Kd` line's image: its file name (as written) and its `-s` and `-o` values.
struct MapRef {
    file: String,
    scale: Vec<f64>,
    offset: Vec<f64>,
}

/// readMap: a `map_Kd` line after its keyword.
fn read_map(raw: &str) -> Option<MapRef> {
    let mut s: &str = js::trim(raw);
    let mut scale: Vec<f64> = Vec::new();
    let mut offset: Vec<f64> = Vec::new();
    while s.starts_with('-') {
        let opt = take(&mut s);
        if opt == "-s" || opt == "-o" || opt == "-t" {
            let mut nums: Vec<f64> = Vec::new();
            while nums.len() < 3 && is_number(word(s)) {
                nums.push(to_number(take(&mut s)));
            }
            if opt == "-s" {
                scale = nums;
            } else if opt == "-o" {
                offset = nums;
            }
        } else if let Some(&(_, n)) = MAP_OPTIONS.iter().find(|(k, _)| *k == opt) {
            for _ in 0..n {
                take(&mut s);
            }
        } else if !word(s).is_empty() && !word(s).starts_with('-') && !word(s).contains('.') {
            // an option this reader does not know takes one word, which a file name (with its extension) does not
            take(&mut s);
        }
    }
    if s.is_empty() {
        None
    } else {
        Some(MapRef { file: s.to_string(), scale, offset })
    }
}

/// placeUvs: u' = s * u + o, the placement of the map's -s and -o.
fn place_uvs(uv: &mut [f64], map: &MapRef) {
    let sx = map.scale.first().copied().unwrap_or(1.0);
    let sy = map.scale.get(1).copied().unwrap_or(1.0);
    let ox = map.offset.first().copied().unwrap_or(0.0);
    let oy = map.offset.get(1).copied().unwrap_or(0.0);
    if sx == 1.0 && sy == 1.0 && ox == 0.0 && oy == 0.0 {
        return;
    }
    let mut i = 0usize;
    while i + 1 < uv.len() {
        uv[i] = sx * uv[i] + ox;
        uv[i + 1] = sy * uv[i + 1] + oy;
        i += 2;
    }
}

#[derive(Default)]
struct Mat {
    color: Option<[f64; 3]>,
    opacity: Option<f64>,
    map: Option<MapRef>,
}

/// The materials by name (a Map: a name read again replaces its material, and the count is of names).
#[derive(Default)]
struct Mats {
    list: Vec<Mat>,
    index: HashMap<String, usize>,
}

impl Mats {
    fn new_mat(&mut self, name: &str) -> usize {
        let i = self.list.len();
        self.list.push(Mat::default());
        self.index.insert(name.to_string(), i);
        i
    }

    fn get(&self, name: &str) -> Option<&Mat> {
        self.index.get(name).map(|&i| &self.list[i])
    }
}

fn add_skip(skips: &mut Vec<(&'static str, f64)>, kind: &'static str) {
    match skips.iter_mut().find(|(k, _)| *k == kind) {
        Some(entry) => entry.1 += 1.0,
        None => skips.push((kind, 1.0)),
    }
}

/// readMtl: a `.mtl` file's materials into `mats`.
fn read_mtl(text: &str, mats: &mut Mats, skips: &mut Vec<(&'static str, f64)>) {
    let mut cur: Option<usize> = None;
    let mut has_d = false;
    let mut counted: Vec<&'static str> = Vec::new();
    let mut words: Vec<&str> = Vec::new();
    for raw in jsx::lines(text) {
        let line = js::trim(strip_comment(raw));
        if line.is_empty() {
            continue;
        }
        let (head, rest) = split_head(line);
        words.clear();
        if !rest.is_empty() {
            words.extend(js::split_ws_iter(rest));
        }
        if head == "newmtl" {
            cur = Some(mats.new_mat(rest));
            has_d = false;
            counted.clear();
            continue;
        }
        let Some(ci) = cur else { continue };
        if let Some(kind) = unread_kind(head, &words) {
            if !counted.contains(&kind) {
                counted.push(kind);
                add_skip(skips, kind);
            }
        }
        match head {
            "Kd" => {
                if words.len() >= 3 {
                    let c = [to_number(words[0]), to_number(words[1]), to_number(words[2])];
                    if c.iter().all(|x| x.is_finite()) {
                        mats.list[ci].color = Some([clamp01(c[0]), clamp01(c[1]), clamp01(c[2])]);
                    }
                }
            }
            "d" | "Tr" => {
                // the value is the last number on the line: `d -halo 0.5` gives 0.5
                let Some(last) = words.iter().rev().find(|w| is_number(w)) else { continue };
                let v = to_number(last);
                if head == "d" {
                    mats.list[ci].opacity = Some(clamp01(v));
                    has_d = true;
                } else if !has_d {
                    mats.list[ci].opacity = Some(clamp01(1.0 - v));
                }
            }
            "map_Kd" => mats.list[ci].map = read_map(rest),
            _ => {}
        }
    }
}

/// A bucket: one group's faces of one material and one texture (-1 for none), the part they make. Its faces are held flat
/// as format's flatFaces.ts holds a part's: every corner's x, y, z one face after another in `xyz`, where each face
/// starts in `starts` (the last entry, the end, is added when the part is built).
struct Bucket {
    group: String,
    material: String,
    texture: i64,
    raw_color: Option<[f64; 3]>,
    xyz: Vec<f64>,
    starts: Vec<u32>,
    /// a textured bucket's places: (u, v) at each corner, so they follow the corners (two numbers a corner)
    uvs: Option<Vec<f64>>,
}

impl Bucket {
    /// Starts a face and gives its corners (x, y, z triples).
    fn push_face(&mut self, corners: &[f64]) {
        self.starts.push(self.xyz.len() as u32);
        self.xyz.extend_from_slice(corners);
    }
}

struct Texture {
    name: String,
    image: Vec<u8>,
    mime: &'static str,
}

struct RawPiece {
    u0: f64,
    u1: f64,
    num: f64,
}

struct RawGroup {
    outer: Option<Vec<RawPiece>>,
    holes: Vec<Vec<RawPiece>>,
}

struct SurfRec {
    surf: Surf,
    group: String,
    material: String,
    raw_color: Option<[f64; 3]>,
}

/// The reader's state, as read.ts's closures and lets keep it.
struct Reader<'a> {
    files: HashMap<String, &'a [u8]>,
    mats: Mats,
    skips: Vec<(&'static str, f64)>,
    warnings: Vec<String>,
    warned: HashSet<String>,
    verts: Vec<f64>,
    raw_colors: Vec<Option<[f64; 3]>>,
    uvs: Vec<f64>,
    vps: Vec<[f64; 2]>,
    normals: usize,
    group: String,
    material: String,
    buckets: Vec<Bucket>,
    bucket_index: HashMap<String, usize>,
    /// the bucket of the last face, while the group and material are the ones it was read under (a statement that changes
    /// either clears it)
    last_bucket: Option<usize>,
    /// the texture of the current material, found the first time a face asks (a usemtl clears it)
    cur_tex: Option<i64>,
    lines: Vec<Vec<f64>>,
    points: Vec<[f64; 3]>,
    textures: Vec<Texture>,
    texture_of: HashMap<String, i64>,
    curv2s: Vec<Option<Rc<TrimCurve>>>,
    curv2_count: usize,
    bad_uv_refs: usize,
    bad_normal_refs: usize,
    bad_normal_lines: usize,
    plain_no_uv: usize,
    untrimmed: usize,
    basis: String,
    degree: f64,
    degree_v: f64,
    knots: Vec<f64>,
    knots_v: Vec<f64>,
    curves: Vec<Curve>,
    curv2_pending: Vec<(usize, Vec<i64>)>,
    surfaces: Vec<SurfRec>,
    groups: Vec<RawGroup>,
    /// the corners and places of the face being read (kept, so a face makes no buffer of its own)
    face_corners: Vec<f64>,
    face_uv: Vec<f64>,
}

impl<'a> Reader<'a> {
    fn new(files: &[(&str, &'a [u8])]) -> Reader<'a> {
        // byBase: the last file with a base name is the one found by it
        let mut by_base: HashMap<String, &'a [u8]> = HashMap::new();
        for (path, bytes) in files {
            by_base.insert(base_key(path), bytes);
        }
        Reader {
            files: by_base,
            mats: Mats::default(),
            skips: Vec::new(),
            warnings: Vec::new(),
            warned: HashSet::new(),
            verts: Vec::new(),
            raw_colors: Vec::new(),
            uvs: Vec::new(),
            vps: Vec::new(),
            normals: 0,
            group: String::new(),
            material: String::new(),
            buckets: Vec::new(),
            bucket_index: HashMap::new(),
            last_bucket: None,
            cur_tex: None,
            lines: Vec::new(),
            points: Vec::new(),
            textures: Vec::new(),
            texture_of: HashMap::new(),
            curv2s: Vec::new(),
            curv2_count: 0,
            bad_uv_refs: 0,
            bad_normal_refs: 0,
            bad_normal_lines: 0,
            plain_no_uv: 0,
            untrimmed: 0,
            basis: String::new(),
            degree: 0.0,
            degree_v: 0.0,
            knots: Vec::new(),
            knots_v: Vec::new(),
            curves: Vec::new(),
            curv2_pending: Vec::new(),
            surfaces: Vec::new(),
            groups: Vec::new(),
            face_corners: Vec::new(),
            face_uv: Vec::new(),
        }
    }

    fn skip(&mut self, kind: &'static str) {
        add_skip(&mut self.skips, kind);
    }

    fn warn_once(&mut self, key: String, text: String) {
        if !self.warned.contains(&key) {
            self.warned.insert(key);
            self.warnings.push(text);
        }
    }

    fn read_library(&mut self, name: &str) -> bool {
        let Some(bytes) = self.files.get(&base_key(name)).copied() else {
            return false;
        };
        let text = decode_text(bytes);
        read_mtl(&text, &mut self.mats, &mut self.skips);
        true
    }

    /// textureFor: the texture index of a material's image, -1 for none, made the first time a face asks.
    fn texture_for(&mut self, name: &str) -> i64 {
        if let Some(&t) = self.texture_of.get(name) {
            return t;
        }
        let mut index = -1i64;
        let found = self.mats.get(name).map(|m| m.map.as_ref().map(|mm| mm.file.clone()));
        match found {
            None => self.warn_once(
                format!("no-mat:{name}"),
                format!("material {name} is not in a material library, so it is drawn in the default colour"),
            ),
            Some(None) => {}
            Some(Some(file)) => {
                let bytes: Option<&'a [u8]> = self.files.get(&base_key(&file)).copied();
                let pic = bytes.and_then(|b| picture_of(b, &file));
                match (bytes, pic) {
                    (None, _) => self.warn_once(
                        format!("no-img:{name}"),
                        format!("texture image {file} is not with the OBJ, so {name} is drawn plain"),
                    ),
                    (Some(_), None) => self.warn_once(
                        format!("bad-img:{name}"),
                        format!("texture image {file} is not a PNG, JPEG, GIF, WebP, BMP or TGA, so {name} is drawn plain"),
                    ),
                    (Some(_), Some((image, mime))) => {
                        self.textures.push(Texture { name: name.to_string(), image, mime });
                        index = self.textures.len() as i64 - 1;
                    }
                }
            }
        }
        self.texture_of.insert(name.to_string(), index);
        index
    }

    /// The texture of the current material (the caller has checked it is named).
    fn texture_of_material(&mut self) -> i64 {
        let cached = self.texture_of.get(self.material.as_str()).copied();
        match cached {
            Some(t) => t,
            None => {
                let m = self.material.clone();
                self.texture_for(&m)
            }
        }
    }

    /// The bucket for a key: the group, material and texture as read.ts keys them.
    fn bucket_at(&mut self, group: String, material: String, texture: i64, raw: Option<[f64; 3]>) -> usize {
        let key = format!("{}\u{1}{}\u{1}{}", group, material, texture);
        if let Some(&i) = self.bucket_index.get(&key) {
            return i;
        }
        let i = self.buckets.len();
        let uvs = if texture >= 0 { Some(Vec::new()) } else { None };
        self.buckets.push(Bucket { group, material, texture, raw_color: raw, xyz: Vec::new(), starts: Vec::new(), uvs });
        self.bucket_index.insert(key, i);
        i
    }

    /// The bucket of the face being read, with the last one's lookup skipped while the face's group, material and
    /// texture are the same as the last face's.
    fn face_bucket(&mut self, tex: i64, raw: Option<[f64; 3]>) -> usize {
        if let Some(i) = self.last_bucket {
            if self.buckets[i].texture == tex {
                return i;
            }
        }
        let (g, m) = (self.group.clone(), self.material.clone());
        let i = self.bucket_at(g, m, tex, raw);
        self.last_bucket = Some(i);
        i
    }

    fn piece_of(&self, r: &RawPiece) -> TrimPiece {
        let curve = if r.num.is_finite() { self.curv2s.get(r.num as usize - 1).cloned().flatten() } else { None };
        TrimPiece { u0: r.u0, u1: r.u1, curve }
    }

    /// endBlock: the body's curves, its curv2 curves, and its surfaces (cut to its trims), at a `cstype`, an `end` or the end.
    fn end_block(&mut self) {
        let curves = std::mem::take(&mut self.curves);
        for c in &curves {
            match curves::eval_curve(&self.basis, self.degree, &self.knots, c, &self.verts) {
                Some(pts) => self.lines.push(pts),
                None => self.skip("curve or surface"),
            }
        }
        let pending = std::mem::take(&mut self.curv2_pending);
        for (num, refs) in pending {
            let ctrl = if refs.iter().all(|&i| i >= 0) {
                Some(refs.iter().map(|&i| [self.vps[i as usize][0], self.vps[i as usize][1]]).collect())
            } else {
                None
            };
            if self.curv2s.len() < num {
                self.curv2s.resize(num, None);
            }
            self.curv2s[num - 1] = Some(Rc::new(TrimCurve { basis: self.basis.clone(), deg: self.degree, knots: self.knots.clone(), ctrl }));
        }
        let groups = std::mem::take(&mut self.groups);
        let trims: Vec<TrimGroup> = groups
            .iter()
            .map(|g| TrimGroup {
                outer: g.outer.as_ref().map(|o| o.iter().map(|r| self.piece_of(r)).collect()),
                holes: g.holes.iter().map(|h| h.iter().map(|r| self.piece_of(r)).collect()).collect(),
            })
            .collect();
        let surfaces = std::mem::take(&mut self.surfaces);
        for s in surfaces {
            let Some(st) = surfaces::setup(&self.basis, self.degree, self.degree_v, &self.knots, &self.knots_v, &s.surf, &self.verts) else {
                self.skip("curve or surface");
                continue;
            };
            let grid = surfaces::grid(&st);
            let cut = if trims.is_empty() { None } else { surfaces::cut(&st, &trims) };
            if !trims.is_empty() && cut.is_none() {
                self.untrimmed += 1;
            }
            let b = self.bucket_at(s.group, s.material, -1, s.raw_color);
            let tris = match cut {
                Some(c) => c,
                None => surfaces::triangles(&grid),
            };
            for t in &tris {
                self.buckets[b].push_face(t);
            }
        }
        self.groups = Vec::new();
        self.knots = Vec::new();
        self.knots_v = Vec::new();
    }

    fn face(&mut self, words: &[&str]) {
        let nv = self.verts.len() / 3;
        let nt = self.uvs.len() / 2;
        let nn = self.normals;
        // the corner and place buffers are the reader's, kept from face to face (cleared here)
        let mut corners = std::mem::take(&mut self.face_corners);
        let mut uv = std::mem::take(&mut self.face_uv);
        corners.clear();
        uv.clear();
        let mut first: Option<usize> = None;
        let mut ok = true;
        let mut has_uv = true;
        let mut bad_uv = 0usize;
        let mut bad_normal = 0usize;
        for w in words {
            let (v, t, n) = f::slash_parts(w);
            let Some(at) = index_of(v, nv) else {
                ok = false;
                break;
            };
            if first.is_none() {
                first = Some(at);
            }
            corners.extend_from_slice(&self.verts[3 * at..3 * at + 3]);
            // a texture or normal reference that names nothing is said, and its face drawn without it
            let ti = match t {
                Some(t) if !t.is_empty() => index_of(t, nt),
                _ => None,
            };
            match ti {
                Some(ti) if self.uvs[2 * ti].is_finite() && self.uvs[2 * ti + 1].is_finite() => {
                    uv.push(self.uvs[2 * ti]);
                    uv.push(self.uvs[2 * ti + 1]);
                }
                _ => {
                    has_uv = false;
                    if matches!(t, Some(t) if !t.is_empty()) {
                        bad_uv += 1;
                    }
                }
            }
            if let Some(n) = n {
                if !n.is_empty() && index_of(n, nn).is_none() {
                    bad_normal += 1;
                }
            }
        }
        if !ok || corners.len() < 9 || !corners.iter().all(|x| x.is_finite()) {
            self.skip("bad face");
            self.face_corners = corners;
            self.face_uv = uv;
            return;
        }
        let first = first.unwrap_or(0);
        self.bad_uv_refs += bad_uv;
        self.bad_normal_refs += bad_normal;
        let tex_avail = if self.material.is_empty() {
            -1
        } else {
            match self.cur_tex {
                Some(t) => t,
                None => {
                    let t = self.texture_of_material();
                    self.cur_tex = Some(t);
                    t
                }
            }
        };
        let tex = if has_uv { tex_avail } else { -1 };
        if tex >= 0 {
            if let Some(map) = self.mats.get(self.material.as_str()).and_then(|m| m.map.as_ref()) {
                place_uvs(&mut uv, map);
            }
        }
        if tex_avail >= 0 && !has_uv {
            self.plain_no_uv += 1;
        }
        let raw = self.raw_colors[first];
        let bi = self.face_bucket(tex, raw);
        let b = &mut self.buckets[bi];
        b.push_face(&corners);
        if let Some(u) = b.uvs.as_mut() {
            u.extend_from_slice(&uv);
        }
        self.face_corners = corners;
        self.face_uv = uv;
    }

    fn points_stmt(&mut self, words: &[&str]) {
        let nv = self.verts.len() / 3;
        for w in words {
            match index_of(first_part(w), nv) {
                None => self.skip("bad point"),
                Some(i) => self.points.push([self.verts[3 * i], self.verts[3 * i + 1], self.verts[3 * i + 2]]),
            }
        }
    }

    fn line(&mut self, words: &[&str]) {
        let nv = self.verts.len() / 3;
        let at: Vec<Option<usize>> = words.iter().map(|w| index_of(first_part(w), nv)).collect();
        if at.len() < 2 || at.iter().any(|i| i.is_none()) {
            self.skip("bad line");
            return;
        }
        let mut pts: Vec<f64> = Vec::with_capacity(at.len() * 3);
        for i in at.into_iter().flatten() {
            pts.extend_from_slice(&self.verts[3 * i..3 * i + 3]);
        }
        self.lines.push(pts);
    }

    /// One statement (its head, its rest and its words) in the order the file gives them.
    fn statement(&mut self, head: &str, rest: &str, words: &[&str]) {
        match head {
            "v" => {
                self.verts.push(num_at(words, 0));
                self.verts.push(num_at(words, 1));
                self.verts.push(num_at(words, 2));
                let (r, g, b) = (num_at(words, 3), num_at(words, 4), num_at(words, 5));
                self.raw_colors.push(if words.len() >= 6 && [r, g, b].iter().all(|x| x.is_finite()) { Some([r, g, b]) } else { None });
            }
            "vt" => {
                self.uvs.push(num_at(words, 0));
                self.uvs.push(if words.len() >= 2 { num_at(words, 1) } else { 0.0 });
            }
            "vn" => {
                self.normals += 1;
                if words.len() < 3 || !(0..3).all(|i| num_at(words, i).is_finite()) {
                    self.bad_normal_lines += 1;
                }
            }
            "o" | "g" => {
                self.group = rest.to_string();
                self.last_bucket = None;
            }
            "usemtl" => {
                self.material = rest.to_string();
                self.last_bucket = None;
                self.cur_tex = None;
                if self.mats.index.get(rest).is_none() {
                    self.warn_once(
                        format!("no-mat:{rest}"),
                        format!("material {rest} is not in a material library, so it is drawn in the default colour"),
                    );
                }
            }
            "f" => self.face(words),
            "l" => self.line(words),
            "p" => self.points_stmt(words),
            "cstype" => {
                self.end_block();
                self.basis = rest.to_string();
            }
            "deg" => {
                self.degree = num_at(words, 0);
                self.degree_v = num_at(words, 1);
            }
            "parm" => match words.first().copied() {
                Some("u") => self.knots = words[1..].iter().map(|w| to_number(w)).collect(),
                Some("v") => self.knots_v = words[1..].iter().map(|w| to_number(w)).collect(),
                _ => {}
            },
            "vp" => {
                // u, then v (0 for a curve's one-dimensional vp); a third value (a weight) is read past
                let u = num_at(words, 0);
                let v = num_at(words, 1);
                self.vps.push([u, if words.len() >= 2 { v } else { 0.0 }]);
            }
            "curv2" => {
                let nvp = self.vps.len();
                self.curv2_count += 1;
                let refs: Vec<i64> = words.iter().map(|w| index_of(first_part(w), nvp).map_or(-1, |i| i as i64)).collect();
                self.curv2_pending.push((self.curv2_count, refs));
            }
            "curv" => {
                let nv = self.verts.len() / 3;
                let refs: Vec<i64> = words.get(2..).unwrap_or(&[]).iter().map(|w| index_of(first_part(w), nv).map_or(-1, |i| i as i64)).collect();
                self.curves.push(Curve { u0: num_at(words, 0), u1: num_at(words, 1), refs });
            }
            "surf" => {
                // s0 s1 t0 t1, then the control vertices (u varies fastest); a surface's colour is its first vertex's
                let nv = self.verts.len() / 3;
                let refs: Vec<i64> = words.get(4..).unwrap_or(&[]).iter().map(|w| index_of(first_part(w), nv).map_or(-1, |i| i as i64)).collect();
                let raw = match refs.first() {
                    Some(&r) if r >= 0 => self.raw_colors[r as usize],
                    _ => None,
                };
                let surf = Surf { s0: num_at(words, 0), s1: num_at(words, 1), t0: num_at(words, 2), t1: num_at(words, 3), refs };
                self.surfaces.push(SurfRec { surf, group: self.group.clone(), material: self.material.clone(), raw_color: raw });
            }
            "trim" | "hole" => {
                // u0 u1 curv2d, repeated: the pieces of one loop, in order; a count that is not a multiple of three is a
                // loop that cannot be read
                let mut lp: Vec<RawPiece> = Vec::new();
                let mut k = 0usize;
                while k + 2 < words.len() {
                    lp.push(RawPiece { u0: to_number(words[k]), u1: to_number(words[k + 1]), num: curv2_ref(words[k + 2], self.curv2_count) });
                    k += 3;
                }
                if words.is_empty() || words.len() % 3 != 0 {
                    lp.push(RawPiece { u0: f64::NAN, u1: f64::NAN, num: f64::NAN });
                }
                if head == "trim" {
                    self.groups.push(RawGroup { outer: Some(lp), holes: Vec::new() });
                } else if let Some(g) = self.groups.last_mut() {
                    g.holes.push(lp);
                } else {
                    // a hole with no trim before it in its body: the outer loop is the surface's parameter range
                    self.groups.push(RawGroup { outer: None, holes: vec![lp] });
                }
            }
            "end" => self.end_block(),
            _ => {}
        }
    }

    fn run(&mut self, joined: &str) {
        let b = joined.as_bytes();
        let mut words: Vec<&str> = Vec::new();
        let mut at = 0usize;
        loop {
            // one line, from `at` to its break: where its first '#' is, and whether it is all ASCII (then it is read in one
            // pass; any other line goes the way statements() does it)
            let start = at;
            let mut i = start;
            let mut hash = usize::MAX;
            let mut ascii = true;
            while i < b.len() && b[i] != b'\r' && b[i] != b'\n' {
                let c = b[i];
                if c == b'#' && hash == usize::MAX {
                    hash = i;
                }
                ascii &= c < 0x80;
                i += 1;
            }
            let stmt = if ascii {
                ascii_line(joined, start, i, hash, &mut words)
            } else {
                let s = f::trim(strip_comment(&joined[start..i]));
                if s.is_empty() {
                    None
                } else {
                    let (head, rest) = split_head(s);
                    words.clear();
                    if !rest.is_empty() {
                        f::split_ws_into(rest, &mut words);
                    }
                    Some((head, rest))
                }
            };
            if let Some((head, rest)) = stmt {
                self.statement(head, rest, &words);
            }
            if i >= b.len() {
                break;
            }
            at = if b[i] == b'\r' && i + 1 < b.len() && b[i + 1] == b'\n' { i + 2 } else { i + 1 };
        }
        self.end_block();
    }

    /// The model's parts and what was said, as readObj builds it.
    fn build(mut self) -> ObjRead {
        let materials = self.mats.index.len();
        if self.untrimmed > 0 {
            let n = self.untrimmed;
            self.warnings.push(format!(
                "{} trimmed {} drawn untrimmed (a trim or hole loop could not be read: a curv2 it names is missing, or its curve, knots or vertices do not fit)",
                en(n),
                if n == 1 { "surface is" } else { "surfaces are" }
            ));
        }
        if self.bad_uv_refs > 0 {
            let n = self.bad_uv_refs;
            self.warnings.push(format!(
                "{} texture coordinate {} nothing, so {} drawn plain",
                en(n),
                if n == 1 { "reference names" } else { "references name" },
                if n == 1 { "its face is" } else { "those faces are" }
            ));
        }
        if self.plain_no_uv > 0 {
            let n = self.plain_no_uv;
            self.warnings.push(format!(
                "{} {} no texture coordinates, so drawn plain",
                en(n),
                if n == 1 { "face of a textured material has" } else { "faces of textured materials have" }
            ));
        }
        if self.bad_normal_refs > 0 || self.bad_normal_lines > 0 {
            let (l, r) = (self.bad_normal_lines, self.bad_normal_refs);
            self.warnings.push(format!(
                "normals read and not used: {} bad normal {}, {} bad normal {} (faces kept)",
                en(l),
                if l == 1 { "line" } else { "lines" },
                en(r),
                if r == 1 { "reference" } else { "references" }
            ));
        }

        // a colour file: when any vertex's three values are all past 1, the file's colours are 0..255, not 0..1
        let is255 = self.raw_colors.iter().any(|c| matches!(c, Some(c) if c[0] > 1.0 && c[1] > 1.0 && c[2] > 1.0));
        let scale = if is255 { 255.0 } else { 1.0 };
        let colour_of = |c: [f64; 3]| -> [f64; 3] { [clamp01(c[0] / scale), clamp01(c[1] / scale), clamp01(c[2] / scale)] };

        // a group's name carries its material when the group has more than one
        let mut mats_of: HashMap<&str, HashSet<&str>> = HashMap::new();
        for b in &self.buckets {
            mats_of.entry(b.group.as_str()).or_default().insert(b.material.as_str());
        }
        let several: Vec<bool> = self.buckets.iter().map(|b| mats_of.get(b.group.as_str()).map_or(0, |s| s.len()) > 1).collect();
        drop(mats_of);

        let buckets = std::mem::take(&mut self.buckets);
        let mut parts: Vec<Value> = Vec::with_capacity(buckets.len());
        for (b, several) in buckets.into_iter().zip(several) {
            let name = if several && !b.material.is_empty() {
                if !b.group.is_empty() {
                    format!("{} ({})", b.group, b.material)
                } else {
                    b.material.clone()
                }
            } else {
                b.group.clone()
            };
            let mat = if b.material.is_empty() { None } else { self.mats.get(&b.material) };
            let color = match b.raw_color {
                Some(c) => Some(colour_of(c)),
                None if b.texture < 0 => mat.and_then(|m| m.color),
                None => None,
            };
            let opacity = mat.and_then(|m| m.opacity).filter(|&o| o < 1.0);
            // the faces flat, as flatPart leaves them: xyz, then starts with the part's length last; the places (when
            // textured) follow the corners, so they need no uvStarts
            let mut starts = b.starts;
            starts.push(b.xyz.len() as u32);
            let mut o = Obj::new()
                .set("name", name)
                .set("xyz", Value::F64s(b.xyz))
                .set("starts", Value::U32s(starts))
                .set_opt("color", color.map(|c| Value::Obj(Obj::new().set("r", c[0]).set("g", c[1]).set("b", c[2]).0)))
                .set_opt("opacity", opacity);
            if b.texture >= 0 {
                if let Some(uvs) = b.uvs {
                    o = o.set("texture", b.texture as f64).set("uvs", Value::F64s(uvs));
                }
            }
            parts.push(Value::Obj(o.0));
        }

        let mut skipped = Obj::new();
        for (k, n) in &self.skips {
            skipped = skipped.set(k, *n);
        }
        let mut textures_out: Vec<Value> = Vec::with_capacity(self.textures.len());
        for t in std::mem::take(&mut self.textures) {
            textures_out.push(Value::Obj(Obj::new().set("name", t.name).set("image", Value::Bytes(t.image)).set("mime", t.mime).set("size", 1.0).0));
        }
        let mut file = Obj::new();
        let lines = std::mem::take(&mut self.lines);
        let points = std::mem::take(&mut self.points);
        // vertices and nothing else: a point cloud (a scan or a MeshLab export), its points with their colours when every vertex has one
        let mut clouds: Vec<Value> = Vec::new();
        if parts.is_empty() && lines.is_empty() && points.is_empty() && self.curves.is_empty() && self.surfaces.is_empty() && self.skips.is_empty() && self.verts.len() >= 3 {
            let nv = self.verts.len() / 3;
            let stride = js::max(1.0, (nv as f64 / 40_000_000.0).ceil()) as usize;
            if stride > 1 {
                self.warnings.push(format!("kept 1 in {} of the {} points", en(stride), en(nv)));
            }
            let kept = nv.div_ceil(stride);
            let mut xyz: Vec<f64> = Vec::with_capacity(kept * 3);
            let all_coloured = self.raw_colors.iter().all(|c| c.is_some());
            let mut rgb: Vec<u8> = Vec::with_capacity(if all_coloured { kept * 3 } else { 0 });
            for k in 0..kept {
                let i = k * stride;
                xyz.extend_from_slice(&self.verts[3 * i..3 * i + 3]);
                if all_coloured {
                    if let Some(c) = self.raw_colors[i] {
                        // Math.round(clamp01(c / scale) * 255) stored in a Uint8Array
                        for a in 0..3 {
                            let v = js::round(clamp01(c[a] / scale) * 255.0);
                            rgb.push(if v.is_nan() { 0 } else { v as u8 });
                        }
                    }
                }
            }
            let mut c = Obj::new().set("tag", "Points").set("xyz", Value::F64s(xyz));
            if all_coloured {
                c.put("rgb", Value::Bytes(rgb));
            }
            clouds.push(c.into());
        }
        if !lines.is_empty() || !points.is_empty() || !clouds.is_empty() {
            // lines and points have no place in the flat parts: the file's model is a tree, its faces on its top
            let mut top = Obj::new().set("parts", Value::Arr(parts)).set("groups", Value::Arr(Vec::new())).set("instances", Value::Arr(Vec::new()));
            if !lines.is_empty() {
                let ls: Vec<Value> = lines.into_iter().map(|pts| Value::Obj(Obj::new().set("points", Value::Nums(pts)).set("closed", false).0)).collect();
                top = top.set("lines", Value::Arr(ls));
            }
            if !points.is_empty() {
                let ps: Vec<Value> = points.into_iter().map(|p| Value::Obj(Obj::new().set("at", Value::Nums(p.to_vec())).0)).collect();
                top = top.set("points", Value::Arr(ps));
            }
            if !clouds.is_empty() {
                top = top.set("clouds", Value::Arr(clouds));
            }
            let tree = Obj::new().set("symbols", Value::Arr(Vec::new())).set("top", top);
            file = file.set("parts", Value::Arr(Vec::new())).set("skipped", skipped).set("tree", tree);
        } else {
            file = file.set("parts", Value::Arr(parts)).set("skipped", skipped);
        }
        if !textures_out.is_empty() {
            file = file.set("textures", Value::Arr(textures_out));
        }
        if !self.warnings.is_empty() {
            file = file.set("warnings", Value::Arr(self.warnings.into_iter().map(Value::Str).collect()));
        }
        ObjRead { file: Value::Obj(file.0), materials }
    }
}

/// readObj(text, files, objName): the model and the materials count. `files` are the other files the OBJ came with, by
/// path (found by base name, lower case); `obj_name` is the OBJ's own name, whose `.mtl` is read when no library is named.
pub fn read_obj<'a>(text: &str, files: &[(&str, &'a [u8])], obj_name: Option<&str>) -> ObjRead {
    let mut r = Reader::new(files);
    let joined = join_continuations(text);
    // the material libraries first, so every usemtl finds its materials whichever line comes first
    // (only the lines that say mtllib somewhere are looked at: a line with no such word is no mtllib statement)
    let mut libraries: Vec<String> = Vec::new();
    let mut last_line: Option<usize> = None;
    for (at, _) in joined.match_indices("mtllib") {
        let b = joined.as_bytes();
        let start = b[..at].iter().rposition(|&c| c == b'\n' || c == b'\r').map_or(0, |p| p + 1);
        if last_line == Some(start) {
            continue;
        }
        last_line = Some(start);
        let end = b[at..].iter().position(|&c| c == b'\n' || c == b'\r').map_or(b.len(), |p| at + p);
        let s = f::trim(strip_comment(&joined[start..end]));
        let (head, rest) = split_head(s);
        if head == "mtllib" {
            libraries.extend(library_names(rest));
        }
    }
    for lib in &libraries {
        if !r.read_library(lib) {
            r.warnings.push(format!("material library {lib} is not with the OBJ, so its materials are not read"));
        }
    }
    // with no mtllib line, the .mtl with the .obj's own name is its library
    if libraries.is_empty() {
        if let Some(n) = obj_name {
            if !n.is_empty() {
                r.read_library(&format!("{n}.mtl"));
            }
        }
    }
    r.run(&joined);
    r.build()
}

/// parseObj(text, files, objName): readObj's model.
pub fn parse_obj<'a>(text: &str, files: &[(&str, &'a [u8])], obj_name: Option<&str>) -> Value {
    read_obj(text, files, obj_name).file
}

/// /\.obj$/i
fn is_obj_name(path: &str) -> bool {
    path.get(path.len().wrapping_sub(4)..).is_some_and(|s| path.len() >= 4 && s.eq_ignore_ascii_case(".obj"))
}

/// parseObjZip(bytes): the zip's first OBJ with the zip's other files for its libraries and pictures.
pub fn parse_obj_zip(bytes: &[u8]) -> Result<Value, String> {
    let zip = unzip(bytes)?;
    // the files by base name, a repeated name keeping its first place and its last file (a Map's)
    let mut files: Vec<(String, Vec<u8>)> = Vec::new();
    let mut index: HashMap<String, usize> = HashMap::new();
    let mut objs: Vec<String> = Vec::new();
    for (i, name) in zip.names().into_iter().enumerate() {
        if name.ends_with('/') {
            continue;
        }
        if is_obj_name(name) {
            objs.push(name.to_string());
        }
        let data = zip.read_at(i)?;
        let key = base_key(name);
        match index.get(&key) {
            Some(&k) => files[k].1 = data,
            None => {
                index.insert(key.clone(), files.len());
                files.push((key, data));
            }
        }
    }
    if objs.is_empty() {
        return Err("the zip holds no OBJ file".into());
    }
    let first = objs[0].clone();
    let refs: Vec<(&str, &[u8])> = files.iter().map(|(k, v)| (k.as_str(), v.as_slice())).collect();
    let first_bytes: &[u8] = index.get(&base_key(&first)).map_or(&[], |&k| files[k].1.as_slice());
    let text = decode_text(first_bytes);
    let base = first.rsplit(['/', '\\']).next().unwrap_or("");
    let obj_name = if is_obj_name(base) { &base[..base.len() - 4] } else { base };
    let mut out = parse_obj(&text, &refs, Some(obj_name));
    if objs.len() > 1 {
        let n = objs.len() - 1;
        let mut warnings: Vec<Value> = match out.get("warnings") {
            Value::Arr(a) => a.clone(),
            _ => Vec::new(),
        };
        warnings.push(Value::Str(format!(
            "{n} more OBJ {} in the zip {} not read",
            if objs.len() == 2 { "file" } else { "files" },
            if objs.len() == 2 { "is" } else { "are" }
        )));
        if let Value::Obj(kv) = out {
            out = Value::Obj(Obj(kv).set("warnings", Value::Arr(warnings)).0);
        }
    }
    Ok(out)
}
