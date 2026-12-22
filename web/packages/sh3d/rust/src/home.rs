//! read.ts's readHome in Rust: a .sh3d's Home.xml read into z-up millimetre parts, step for step with the TypeScript (see
//! ../src/read.ts for what each step is for). The models come from rodeo-obj, rodeo-3ds and rodeo-collada as Values, and
//! their parts are read back out of those Values here.

use crate::cut::{self, arc_centre, cut_wall_faces, footprint_meets_arc, half_of, hole_of, is_rectangle, mm, Csg, Hole, HoleOf, Opening, StraightWall, V};
use crate::jsx::{self, keyword_arg, split_lines};
use crate::model::{self, image_mime, model_kind, model_of, y_up, ModelFile, ModelPart, Rgb};
use crate::outline::{path_outlines, Pt};
use rodeo_codecs::{unzip::{unzip, Zip}, xml::{attr, children_named, parse_xml, XmlNode}};
use rodeo_format::{js, text::{base_key, decode_text}, Obj, Value};
use std::borrow::Cow;
use std::collections::{HashMap, HashSet};
use std::rc::{Rc, Weak};

type R<T> = Result<T, String>;

/// The grey of a part with no colour (read.ts's GREY).
const GREY: Rgb = Rgb { r: 0.83, g: 0.83, b: 0.83 };

/// A level as the home gives it, in centimetres.
#[derive(Clone, Debug)]
struct LevelRec {
    id: String,
    name: Option<String>,
    elevation: f64,
    index: f64,
    floor: f64,
    height: f64,
    viewable: bool,
}

/// A level, by its place in the home's levels; None is read.ts's noLevel.
type Lv = Option<usize>;

/// A texture a material child gives.
#[derive(Clone, Debug)]
struct TextureSpec {
    name: String,
    image: String,
    width: f64,
    height: f64,
    scale: f64,
    angle: f64,
    x_offset: f64,
    y_offset: f64,
    left_to_right: bool,
}

/// A `material` child of a piece.
#[derive(Clone, Debug)]
struct MaterialChild {
    name: String,
    color: Option<Rgb>,
    texture: Option<TextureSpec>,
    shininess: Option<f64>,
}

/// A staircase's cut-out.
struct Stair {
    ground: f64,
    height: f64,
    outlines: Vec<Vec<Pt>>,
}

/// A part of the output, with the keys read.ts gives it: a wall or room floor (`piece` false), or a piece's part.
struct OutPart {
    name: String,
    faces: Vec<Vec<f64>>,
    color: Option<Rgb>,
    opacity: Option<f64>,
    texture: Option<f64>,
    uvs: Option<Vec<Vec<f64>>>,
    tag: &'static str,
    group: Option<String>,
    piece: bool,
}

impl OutPart {
    fn into_value(self) -> Value {
        let color: Value = match self.color {
            Some(c) => Obj::new().set("r", c.r).set("g", c.g).set("b", c.b).into(),
            None => Value::Undefined,
        };
        // the faces flat, as flatPart gives them: xyz and starts where faces stood, the places (when a piece has them)
        // where uvs stood, with uvStarts after them only where they do not follow the corners
        let (xyz, starts) = crate::flat::faces_flat(&self.faces);
        let group: Value = self.group.map(Value::Str).unwrap_or(Value::Undefined);
        if self.piece {
            let mut o = Obj::new()
                .set("name", self.name.as_str())
                .set("xyz", Value::F64s(xyz))
                .set("starts", Value::U32s(starts.clone()))
                .set("color", color)
                .set("opacity", self.opacity)
                .set("texture", self.texture);
            // a piece with no places has no uvs key at all (flatPart leaves it out)
            if let Some(u) = self.uvs {
                let (uvs, uv_starts) = crate::flat::places_flat(&u, &starts);
                o = o.set("uvs", Value::F64s(uvs));
                if let Some(us) = uv_starts {
                    o = o.set("uvStarts", Value::U32s(us));
                }
            }
            o.set("tag", self.tag).set("group", group).into()
        } else {
            Obj::new()
                .set("name", self.name.as_str())
                .set("xyz", Value::F64s(xyz))
                .set("starts", Value::U32s(starts))
                .set("color", color)
                .set("tag", self.tag)
                .set("group", group)
                .into()
        }
    }
}

/// A model entry as read: its path, kind, bytes and file.
struct ParsedModel {
    path: String,
    kind: &'static str,
    file: Rc<ModelFile>,
    /// an OBJ's declared material names (declaredMaterials, found while its text is decoded once)
    declared: Option<HashSet<String>>,
}

#[derive(Clone)]
enum Parsed {
    Model(Rc<ParsedModel>),
    Reason(String),
}

/// A model read for pieces: its file, the textures' index base, its declared or part materials, and (for an OBJ read by
/// material) the extra textures' base and each part's material.
struct Model {
    file: Rc<ModelFile>,
    texture_base: usize,
    path: String,
    declared: Option<HashSet<String>>,
    part_materials: Option<HashSet<String>>,
    extra_base: usize,
    material_of: Option<HashMap<String, String>>,
}

#[derive(Clone)]
enum ModelRes {
    Model(Rc<Model>),
    Reason(String),
}

/// A directory's files, by path, in the archive's order.
type Sibs = Vec<(String, Rc<Vec<u8>>)>;

/// The result of one read: the file and the cuts.
pub struct Read {
    pub file: Value,
    pub cuts: Value,
}

/// read.ts's num(s, fallback).
fn num(s: Option<&str>, fallback: f64) -> f64 {
    match s {
        None => fallback,
        Some(s) if js::trim(s).is_empty() => fallback,
        Some(s) => {
            let v = js::to_number(s);
            if v.is_finite() {
                v
            } else {
                fallback
            }
        }
    }
}

/// colourOf: a home's ARGB colour as 0..1 channels (the alpha ignored), or None.
fn colour_of(hex: Option<&str>) -> Option<Rgb> {
    let h = hex?;
    if !jsx::is_hex(h, 6, 8) {
        return None;
    }
    let v = u32::from_str_radix(&h[h.len() - 6..], 16).ok()?;
    Some(Rgb { r: ((v >> 16) & 255) as f64 / 255.0, g: ((v >> 8) & 255) as f64 / 255.0, b: (v & 255) as f64 / 255.0 })
}

/// argbColourOf: a material's colour, taken only when its alpha byte is set.
fn argb_colour_of(hex: Option<&str>) -> Option<Rgb> {
    if let Some(h) = hex {
        if jsx::is_hex(h, 8, 8) && u32::from_str_radix(&h[0..2], 16).ok() == Some(0) {
            return None;
        }
    }
    colour_of(hex)
}

/// decodeURIComponent, or the string as it is where the escapes are not valid (safeDecode).
fn safe_decode(s: &str) -> String {
    rodeo_collada::jsx::decode_uri_component(s).unwrap_or_else(|| s.to_string())
}

/// libraryKind: the kind of library a .sh3f, .sh3t or .sh3p name is.
fn library_kind(name: &str) -> Option<&'static str> {
    let n = name.to_lowercase();
    if n.ends_with(".sh3f") {
        return Some("furniture library (.sh3f)");
    }
    if n.ends_with(".sh3t") {
        return Some("texture library (.sh3t)");
    }
    if n.ends_with(".sh3p") {
        return Some("plugin (.sh3p)");
    }
    None
}

/// The archive's folder part of a path: everything up to and including its last `/`.
fn dir_of(path: &str) -> &str {
    match path.rfind('/') {
        Some(i) => &path[..i + 1],
        None => "",
    }
}

/// mm2: a plan point (2D) in the output's z-up millimetres at z.
fn mm_at(p: Pt, z: f64) -> V {
    mm(p[0], p[1], z)
}

/// A texture transform applied to (s, v): Object3DBranch.getTextureAttributes (offset and angle first, then the scale).
fn texture_uv(t: &TextureSpec, s: f64, v: f64, scaled: bool) -> [f64; 2] {
    let k = 1.0 / (if t.scale > 0.0 { t.scale } else { 1.0 });
    let bad = t.width == -1.0 || t.height == -1.0;
    let w = if bad { 100.0 } else { t.width };
    let h = if bad { 100.0 } else { t.height };
    let tx = if scaled { s - (t.x_offset / k) * w } else { s - t.x_offset / k };
    let ty = if scaled { v - (t.y_offset / k) * h } else { v - t.y_offset / k };
    let c = js::cos(t.angle);
    let sn = js::sin(t.angle);
    let rx = c * tx - sn * ty;
    let ry = sn * tx + c * ty;
    if scaled {
        [rx * (k / w), ry * (k / h)]
    } else {
        [rx * k, ry * k]
    }
}

/// The wall-or-room colour chain: left side, right side, top, then grey.
fn wall_colour(w: &XmlNode) -> Rgb {
    colour_of(attr(w, "leftSideColor"))
        .or_else(|| colour_of(attr(w, "rightSideColor")))
        .or_else(|| colour_of(attr(w, "topColor")))
        .unwrap_or(GREY)
}

/// roomTriangles, on plan centimetres.
fn room_tris(pts: &[Pt], cuts: &[Vec<Pt>]) -> R<Vec<[Pt; 3]>> {
    cut::room_triangles(pts, cuts)
}

/// A room part's triangles with the staircases that open it (read.ts's triangles): a refused cut draws the room whole, and is counted.
fn room_part_tris(home: &mut Home, pts: &[Pt], cuts: &[usize]) -> R<Vec<[Pt; 3]>> {
    if cuts.is_empty() {
        return room_tris(pts, &[]);
    }
    let outlines: Vec<Vec<Pt>> = cuts.iter().flat_map(|&si| home.stairs[si].outlines.iter().cloned()).collect();
    match room_tris(pts, &outlines) {
        Ok(t) => Ok(t),
        Err(_) => {
            home.skip("room part not cut by a staircase", 1.0);
            room_tris(pts, &[])
        }
    }
}

/// The Home's reader state (the closure variables of readHome).
pub struct Home<'z> {
    zip: Zip<'z>,
    names: Vec<String>,
    index: HashMap<String, usize>,
    csg: Csg,
    levels: Vec<LevelRec>,
    by_id: HashMap<String, usize>,
    no_level: LevelRec,
    ordered: Vec<usize>,
    parts: Vec<OutPart>,
    model_textures: Vec<Value>,
    extra: Vec<Value>,
    deferred: Vec<(usize, usize)>,
    skipped: Vec<(String, f64)>,
    warnings: Vec<String>,
    /// a folder's files as they were last read, while a reader holds them (a Weak: the bytes go when the last reader is done)
    dir_cache: HashMap<String, Weak<Sibs>>,
    /// the folders asked for again after their bytes went (several models in one folder), held from then on: a folder is
    /// inflated twice at most, however many models it has
    dirs_kept: Vec<Rc<Sibs>>,
    /// each entry inflated once while its bytes are held, by its index (a model and its folder's files share the bytes)
    inflated: Vec<Option<Weak<Vec<u8>>>>,
    parsed: HashMap<String, Parsed>,
    front_outlines: HashMap<String, Option<Vec<Vec<Pt>>>>,
    openings: Vec<Opening>,
    cut_into: HashSet<usize>,
    through: HashSet<usize>,
    skewed: HashSet<usize>,
    curved_near: HashSet<usize>,
    box_fallback: HashSet<usize>,
    model_cache: HashMap<String, ModelRes>,
    split_models: HashMap<String, Option<Rc<Model>>>,
    material_textures: HashMap<String, usize>,
    stairs: Vec<Stair>,
}

impl<'z> Home<'z> {
    fn skip(&mut self, kind: &str, n: f64) {
        match self.skipped.iter_mut().find(|(k, _)| k == kind) {
            Some(e) => e.1 += n,
            None => self.skipped.push((kind.to_string(), n)),
        }
    }

    fn level(&self, lv: Lv) -> &LevelRec {
        match lv {
            Some(i) => &self.levels[i],
            None => &self.no_level,
        }
    }

    /// levelOf: the level an element names, else the inherited one, else noLevel.
    fn level_of(&self, el: &XmlNode, inherit: Option<Lv>) -> Lv {
        match attr(el, "level") {
            Some(id) => self.by_id.get(id).copied(),
            None => inherit.unwrap_or(None),
        }
    }

    /// groupOf: a level's name as a part's group (None for noLevel).
    fn group_of(&self, lv: Lv) -> Option<String> {
        let l = self.level(lv);
        if lv.is_none() {
            return None;
        }
        match &l.name {
            Some(n) => Some(n.clone()),
            None if !l.id.is_empty() => Some(l.id.clone()),
            None => None,
        }
    }

    /// ceilingOf: the next level's floor underside, else the level's own height.
    fn ceiling_of(&self, lv: Lv) -> f64 {
        let l = self.level(lv);
        let mut next: Option<usize> = None;
        for (oi, o) in self.levels.iter().enumerate() {
            if o.elevation > l.elevation && next.is_none_or(|n| o.elevation < self.levels[n].elevation) {
                next = Some(oi);
            }
        }
        match next {
            Some(n) => self.levels[n].elevation - self.levels[n].floor,
            None => l.elevation + l.height,
        }
    }

    fn is_last(&self, lv: Lv) -> bool {
        match (lv, self.ordered.last()) {
            (Some(i), Some(&last)) => i == last,
            _ => false,
        }
    }

    /// The archive's entry by its name (the Map's get), read.
    fn read_named(&self, name: &str) -> R<Option<Vec<u8>>> {
        match self.index.get(name) {
            Some(&i) => Ok(Some(self.zip.read_at(i)?)),
            None => Ok(None),
        }
    }

    /// The bytes of the archive's entry i, inflated once while a reader holds them (a later read gives the same bytes
    /// from here, and the bytes go when the last reader is done).
    fn entry(&mut self, i: usize) -> R<Rc<Vec<u8>>> {
        if let Some(b) = self.inflated[i].as_ref().and_then(Weak::upgrade) {
            return Ok(b);
        }
        let b = Rc::new(self.zip.read_at(i)?);
        self.inflated[i] = Some(Rc::downgrade(&b));
        Ok(b)
    }

    /// siblingsOf: the files of an entry's folder, read, in the archive's order.
    fn siblings_of(&mut self, path: &str) -> R<Rc<Sibs>> {
        let dir = dir_of(path).to_string();
        if let Some(found) = self.dir_cache.get(&dir).and_then(Weak::upgrade) {
            return Ok(found);
        }
        let mut found: Sibs = Vec::new();
        if !dir.is_empty() {
            let picks: Vec<usize> = self.names.iter().enumerate().filter(|(_, p)| p.starts_with(&dir) && !p.ends_with('/') && !p[dir.len()..].contains('/')).map(|(i, _)| i).collect();
            for i in picks {
                let name = self.names[i].clone();
                found.push((name, self.entry(i)?));
            }
        }
        let rc = Rc::new(found);
        if self.dir_cache.insert(dir, Rc::downgrade(&rc)).is_some() {
            self.dirs_kept.push(rc.clone());
        }
        Ok(rc)
    }

    /// parseModelEntry: a model entry read and parsed once (a string when it does not read).
    fn parse_model_entry(&mut self, given: &str) -> R<Parsed> {
        let path = if self.index.contains_key(given) { given.to_string() } else { safe_decode(given) };
        if let Some(known) = self.parsed.get(&path) {
            return Ok(known.clone());
        }
        let result: Parsed = match self.index.get(&path).copied() {
            None => Parsed::Reason("missing model".to_string()),
            Some(i) => {
                let bytes = self.entry(i)?;
                let kind = model_kind(&bytes);
                let siblings = self.siblings_of(&path)?;
                let mut declared = None;
                match self.parse_model_body(&path, kind, bytes.as_slice(), &siblings, &mut declared) {
                    Ok(Some(file)) => Parsed::Model(Rc::new(ParsedModel { path: path.clone(), kind: kind.unwrap_or(""), file: Rc::new(file), declared })),
                    Ok(None) => Parsed::Reason("unknown model format".to_string()),
                    Err(_) => Parsed::Reason("model that would not read".to_string()),
                }
            }
        };
        self.parsed.insert(path, result.clone());
        Ok(result)
    }

    /// The try block of parseModelEntry: Ok(None) where no reader takes the entry, Err where one fails.
    fn parse_model_body(&self, path: &str, kind: Option<&'static str>, bytes: &[u8], siblings: &Sibs, declared: &mut Option<HashSet<String>>) -> R<Option<ModelFile>> {
        let files: Vec<(&str, &[u8])> = siblings.iter().map(|(p, b)| (p.as_str(), b.as_slice())).collect();
        match kind {
            Some("3ds") => {
                // parse3ds takes its files as owned bytes (a copy here, 3DS models only)
                let owned: Vec<(String, Vec<u8>)> = siblings.iter().map(|(p, b)| (p.clone(), b.to_vec())).collect();
                let v = rodeo_3ds::parse3ds(bytes, &owned)?;
                let mut f = model_of(&v);
                // a 3DS model is z up in its file: Max3DSLoader turns it by rotX(-PI/2) before the piece is sized and placed
                f.frame_y_up = Some(false);
                Ok(Some(y_up(f)))
            }
            Some("obj") => {
                let text = text_of(bytes);
                let obj_nm = model::obj_name(path);
                *declared = Some(declared_materials(&text, siblings, &obj_nm));
                let v = rodeo_obj::parse_obj(&text, &files, Some(obj_nm.as_str()));
                Ok(Some(model_of(&v)))
            }
            Some("collada") => {
                let text = decode_text(bytes);
                // a picture is named relative to the model's folder, in its own subfolder too; one the name does not reach is
                // taken by its base name in the folder
                let mut by_base: HashMap<String, usize> = HashMap::new();
                for (i, (p, _)) in siblings.iter().enumerate() {
                    by_base.insert(base_key(p), i);
                }
                let dir = dir_of(path).to_string();
                let picture = |p: &str| -> R<Option<Vec<u8>>> {
                    let rel = model::normalise_rel(p);
                    if let Some(bytes) = self.read_named(&format!("{dir}{rel}"))? {
                        return Ok(Some(bytes));
                    }
                    Ok(by_base.get(&base_key(p)).map(|&i| siblings[i].1.to_vec()))
                };
                let v = rodeo_collada::read::parse_collada(&text, &picture)?;
                Ok(Some(y_up(model_of(&v))))
            }
            Some("zip") => {
                let inner = unzip(bytes)?;
                let inner_names: Vec<&str> = inner.names();
                if inner_names.iter().any(|p| jsx::ends_with_ci(p, ".dae")) {
                    let v = rodeo_collada::read::parse_kmz(bytes)?;
                    Ok(Some(y_up(model_of(&v))))
                } else if inner_names.iter().any(|p| jsx::ends_with_ci(p, ".obj")) {
                    let v = rodeo_obj::parse_obj_zip(bytes)?;
                    Ok(Some(model_of(&v)))
                } else {
                    Ok(None)
                }
            }
            _ => Ok(None),
        }
    }

    /// frontOutlineOf: the front outline of a door or window's model, turned by its rotation.
    fn front_outline_of(&mut self, el: &XmlNode) -> R<Option<Vec<Vec<Pt>>>> {
        let Some(model_name) = attr(el, "model").filter(|s| !s.is_empty()) else { return Ok(None) };
        let parsed = match self.parse_model_entry(model_name)? {
            Parsed::Model(m) => m,
            Parsed::Reason(_) => return Ok(None),
        };
        let rot: Vec<f64> = js::split_ws(js::trim(attr(el, "modelRotation").unwrap_or(""))).into_iter().map(js::to_number).collect();
        let r: Vec<f64> = if rot.len() == 9 && rot.iter().all(|x| x.is_finite()) { rot } else { vec![1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0] };
        let key = format!("{}|{}", parsed.path, r.iter().map(|&x| js::num_to_string(x)).collect::<Vec<_>>().join(" "));
        if !self.front_outlines.contains_key(&key) {
            let f = model::front_outline(&parsed.file.parts, &r);
            self.front_outlines.insert(key.clone(), f);
        }
        Ok(self.front_outlines[&key].clone())
    }

    /// openingOf: a door or window as the home places it.
    fn opening_of(&mut self, el: &XmlNode, lv: Lv) -> R<Option<Opening>> {
        let w = num(attr(el, "width"), f64::NAN);
        let d = num(attr(el, "depth"), f64::NAN);
        let h = num(attr(el, "height"), f64::NAN);
        if !(w > 0.0 && d > 0.0 && h > 0.0) {
            return Ok(None);
        }
        let x = num(attr(el, "x"), 0.0);
        let y = num(attr(el, "y"), 0.0);
        let bottom = self.level(lv).elevation + num(attr(el, "elevation"), 0.0);
        let wl = num(attr(el, "wallLeft"), 0.0);
        let ww = num(attr(el, "wallWidth"), 1.0);
        let wh = num(attr(el, "wallHeight"), 1.0);
        let wt = num(attr(el, "wallTop"), 0.0);
        let mirror = attr(el, "modelMirrored") == Some("true");
        let lx_of = |px: f64| if mirror { (0.5 - px * ww - wl) * w } else { (px * ww + wl - 0.5) * w };
        let z_of = |py: f64| bottom + (py * wh + 1.0 - wh - wt) * h;
        let mut outline: Option<Vec<Vec<Pt>>> = None;
        let mut unread = false;
        let shape = attr(el, "cutOutShape");
        let shapeless = shape.is_none();
        if shapeless {
            if let Some(front) = self.front_outline_of(el)? {
                outline = Some(front.iter().map(|s| s.iter().map(|&[px, py]| [lx_of(px), z_of(1.0 - py)]).collect()).collect());
            }
        } else if let Some(s) = shape.filter(|s| !s.is_empty() && *s != "M0,0 v1 h1 v-1 z") {
            match path_outlines(s) {
                Some(subs) => outline = Some(subs.iter().map(|s| s.iter().map(|&[px, py]| [lx_of(px), z_of(1.0 - py)]).collect()).collect()),
                None => unread = true,
            }
        }
        let pts: Vec<Pt> = match &outline {
            Some(o) => o.iter().flatten().copied().collect(),
            None => vec![[lx_of(0.0), z_of(0.0)], [lx_of(1.0), z_of(1.0)]],
        };
        if let Some(o) = &outline {
            if o.len() == 1 && is_rectangle(&o[0]) {
                outline = None;
            }
        }
        let lx0 = model::min_all(pts.iter().map(|p| p[0]));
        let lx1 = model::max_all(pts.iter().map(|p| p[0]));
        let z_lo = model::min_all(pts.iter().map(|p| p[1]));
        let z_hi = model::max_all(pts.iter().map(|p| p[1]));
        Ok(Some(Opening {
            x,
            y,
            angle: num(attr(el, "angle"), 0.0),
            depth: d,
            reach: js::hypot(&[w, d]) / 2.0,
            both: attr(el, "wallCutOutOnBothSides") == Some("true"),
            lx0,
            lx1,
            z_lo,
            z_hi,
            from_model: shapeless && outline.is_some(),
            outline,
            unread,
        }))
    }

    /// collectOpenings: the doors and windows drawn, in the home's order (into self.openings).
    fn collect_openings(&mut self, el: &XmlNode, inherit: Option<Lv>, hidden: bool, depth: usize) -> R<()> {
        if depth > MAX_DEPTH {
            panic!("nesting too deep");
        }
        let lv = self.level_of(el, inherit);
        if el.name == "furnitureGroup" {
            if hidden || attr(el, "visible") == Some("false") || !self.level(lv).viewable {
                return Ok(());
            }
            for c in &el.children {
                if is_piece_name(&c.name) {
                    self.collect_openings(c, Some(lv), false, depth + 1)?;
                }
            }
            return Ok(());
        }
        if el.name != "doorOrWindow" || hidden || !self.level(lv).viewable || attr(el, "visible") == Some("false") {
            return Ok(());
        }
        if let Some(o) = self.opening_of(el, lv)? {
            self.openings.push(o);
        }
        Ok(())
    }

    /// collectStairs: the staircase cut-outs of the home's pieces.
    fn collect_stairs(&mut self, el: &XmlNode, inherit: Option<Lv>, hidden: bool, depth: usize) {
        if depth > MAX_DEPTH {
            panic!("nesting too deep");
        }
        let lv = self.level_of(el, inherit);
        if el.name == "furnitureGroup" {
            if hidden || attr(el, "visible") == Some("false") || !self.level(lv).viewable {
                return;
            }
            for c in &el.children {
                if is_piece_name(&c.name) {
                    self.collect_stairs(c, Some(lv), false, depth + 1);
                }
            }
            return;
        }
        let shape = match attr(el, "staircaseCutOutShape") {
            Some(s) if s != "false" && !s.is_empty() => s,
            _ => return,
        };
        if hidden || !self.level(lv).viewable || attr(el, "visible") == Some("false") {
            return;
        }
        let w = num(attr(el, "width"), f64::NAN);
        let d = num(attr(el, "depth"), f64::NAN);
        let h = num(attr(el, "height"), f64::NAN);
        if !(w > 0.0 && d > 0.0 && h > 0.0) {
            return;
        }
        let Some(outlines) = path_outlines(shape) else {
            self.skip("staircase cut-out shape not read", 1.0);
            return;
        };
        let x = num(attr(el, "x"), 0.0);
        let y = num(attr(el, "y"), 0.0);
        let angle = num(attr(el, "angle"), 0.0);
        let mirror = attr(el, "modelMirrored") == Some("true");
        let cos_a = js::cos(angle);
        let sin_a = js::sin(angle);
        let plan = |u0: f64, v0: f64| -> Pt {
            let u = if mirror { 1.0 - u0 } else { u0 };
            let lx = (u - 0.5) * w;
            let ly = (v0 - 0.5) * d;
            [x + lx * cos_a - ly * sin_a, y + lx * sin_a + ly * cos_a]
        };
        let ground = (if attr(el, "level").is_some() { self.level(lv).elevation } else { 0.0 }) + num(attr(el, "elevation"), 0.0);
        self.stairs.push(Stair { ground, height: h, outlines: outlines.iter().map(|s| s.iter().map(|&[u, v]| plan(u, v)).collect()).collect() });
    }

    /// loadModel: a model read once for pieces (its textures taken into the home's list).
    fn load_model(&mut self, given: &str) -> R<ModelRes> {
        let path = if self.index.contains_key(given) { given.to_string() } else { safe_decode(given) };
        if let Some(c) = self.model_cache.get(&path) {
            return Ok(c.clone());
        }
        let parsed = self.parse_model_entry(given)?;
        let result = match parsed {
            Parsed::Reason(r) => ModelRes::Reason(r),
            Parsed::Model(pm) => {
                let base = self.model_textures.len();
                let file = pm.file.clone();
                self.model_textures.extend(file.textures.iter().cloned());
                let part_materials = if pm.kind != "obj" { Some(file.parts.iter().filter_map(|p| p.material.clone()).collect::<HashSet<String>>()) } else { None };
                let declared = pm.declared.clone();
                ModelRes::Model(Rc::new(Model { file, texture_base: base, path: path.clone(), declared, part_materials, extra_base: 0, material_of: None }))
            }
        };
        self.model_cache.insert(path, result.clone());
        Ok(result)
    }

    /// splitModel: an OBJ model read with a group for each of its materials (None where it is not an OBJ, or does not read).
    fn split_model(&mut self, m: &Model) -> R<Option<Rc<Model>>> {
        if m.declared.is_none() {
            return Ok(None);
        }
        if let Some(c) = self.split_models.get(&m.path) {
            return Ok(c.clone());
        }
        let mut found: Option<Rc<Model>> = None;
        if let Some(i) = self.index.get(&m.path).copied() {
            // the whole of it is read in the try block (a read or a folder that fails is no split)
            let attempt = (|| -> R<(ModelFile, Vec<Value>, HashMap<String, String>)> {
                let bytes = self.entry(i)?;
                let by_material = objby_material(&text_of(bytes.as_slice()));
                let siblings = self.siblings_of(&m.path)?;
                let files: Vec<(&str, &[u8])> = siblings.iter().map(|(p, b)| (p.as_str(), b.as_slice())).collect();
                let obj_nm = model::obj_name(&m.path);
                let v = rodeo_obj::parse_obj(&by_material.0, &files, Some(obj_nm.as_str()));
                let file = model_of(&v);
                Ok((file.clone(), file.textures.clone(), by_material.1))
            })();
            if let Ok((file, textures, material_of)) = attempt {
                let extra_base = self.extra.len();
                self.extra.extend(textures);
                found = Some(Rc::new(Model {
                    file: Rc::new(file),
                    texture_base: 0,
                    path: m.path.clone(),
                    declared: m.declared.clone(),
                    part_materials: None,
                    extra_base,
                    material_of: Some(material_of),
                }));
            }
        }
        self.split_models.insert(m.path.clone(), found.clone());
        Ok(found)
    }

    /// materialTexture: the index in the home's extra textures of a material child's texture (None when its picture does not read).
    fn material_texture(&mut self, t: &TextureSpec) -> R<Option<usize>> {
        if let Some(&k) = self.material_textures.get(&t.image) {
            return Ok(Some(k));
        }
        let bytes = match self.read_named(&t.image)? {
            Some(b) => Some(b),
            None => self.read_named(&safe_decode(&t.image))?,
        };
        let mime = bytes.as_deref().and_then(image_mime);
        let (bytes, mime) = match (bytes, mime) {
            (Some(b), Some(m)) => (b, m),
            _ => {
                self.skip("material texture not read", 1.0);
                return Ok(None);
            }
        };
        let size = (if t.width == -1.0 || t.height == -1.0 { 100.0 } else { t.width }) * 10.0;
        let name = if t.name.is_empty() { t.image.clone() } else { t.name.clone() };
        self.extra.push(Obj::new().set("name", name.as_str()).set("image", Value::Bytes(bytes)).set("mime", mime).set("size", size).into());
        let k = self.extra.len() - 1;
        self.material_textures.insert(t.image.clone(), k);
        Ok(Some(k))
    }

    /// addPiece: one piece (or door, window or light) written into the parts: its model scaled, turned and placed.
    fn add_piece(&mut self, el: &XmlNode, lv: Lv, tag: &'static str, elevation_base: f64) -> R<()> {
        let name = attr(el, "name").unwrap_or("Piece").to_string();
        let w = num(attr(el, "width"), f64::NAN);
        let d = num(attr(el, "depth"), f64::NAN);
        let h = num(attr(el, "height"), f64::NAN);
        if !(w > 0.0 && d > 0.0 && h > 0.0) {
            self.skip("piece with no size", 1.0);
            return Ok(());
        }
        let model_name = match attr(el, "model").filter(|s| !s.is_empty()) {
            Some(m) => m.to_string(),
            None => {
                self.skip("piece with no model", 1.0);
                return Ok(());
            }
        };
        let m = match self.load_model(&model_name)? {
            ModelRes::Reason(r) => {
                self.skip(&r, 1.0);
                if r == "unknown model format" {
                    self.warnings.push(format!("{name}: model {model_name} is in a format no reader here reads"));
                }
                return Ok(());
            }
            ModelRes::Model(m) => m,
        };
        // a piece's colour paints every part of its model and wins over its material children (HomePieceOfFurniture3D)
        let piece_colour = colour_of(attr(el, "color"));
        let children: Vec<MaterialChild> = if piece_colour.is_some() {
            Vec::new()
        } else {
            children_named(el, "material").into_iter().filter_map(material_child_of).collect()
        };
        let empty: HashSet<String> = HashSet::new();
        let declared: &HashSet<String> = m.declared.as_ref().or(m.part_materials.as_ref()).unwrap_or(&empty);
        let mut by_name: HashMap<String, MaterialChild> = HashMap::new();
        for c in &children {
            if !declared.contains(&c.name) {
                self.skip("material child naming no material of the model", 1.0);
            } else if !by_name.contains_key(&c.name) {
                by_name.insert(c.name.clone(), c.clone());
            }
            if c.shininess.is_some() {
                self.skip("material shininess (not drawn)", 1.0);
            }
        }
        // an OBJ with a child for one of its materials is read again by material; a Collada or 3DS model's parts already are
        let split = if !by_name.is_empty() { self.split_model(&m)? } else { None };
        let use_m: Rc<Model> = match &split {
            Some(s) => s.clone(),
            None => m.clone(),
        };
        let rot: Vec<f64> = js::split_ws(js::trim(attr(el, "modelRotation").unwrap_or(""))).into_iter().map(js::to_number).collect();
        let r: [f64; 9] = if rot.len() == 9 && rot.iter().all(|x| x.is_finite()) {
            [rot[0], rot[1], rot[2], rot[3], rot[4], rot[5], rot[6], rot[7], rot[8]]
        } else {
            [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0]
        };
        let mirror = attr(el, "modelMirrored") == Some("true");
        let x = num(attr(el, "x"), 0.0);
        let y = num(attr(el, "y"), 0.0);
        let angle = num(attr(el, "angle"), 0.0);
        let z_base = elevation_base + num(attr(el, "elevation"), 0.0);
        let cos_a = js::cos(angle);
        let sin_a = js::sin(angle);
        let roll = num(attr(el, "roll"), 0.0);
        let pitch = num(attr(el, "pitch"), 0.0);
        let cos_r = js::cos(roll);
        let sin_r = js::sin(roll);
        let cos_p = js::cos(pitch);
        let sin_p = js::sin(pitch);
        let rotate = |v: [f64; 3]| -> V {
            let mx = r[0] * v[0] + r[1] * v[1] + r[2] * v[2];
            let my = r[3] * v[0] + r[4] * v[1] + r[5] * v[2];
            let mz = r[6] * v[0] + r[7] * v[1] + r[8] * v[2];
            let rx = mx * cos_r - my * sin_r;
            let ry = mx * sin_r + my * cos_r;
            [rx, ry * cos_p - mz * sin_p, ry * sin_p + mz * cos_p]
        };
        let mut lo = [f64::INFINITY; 3];
        let mut hi = [f64::NEG_INFINITY; 3];
        for p in &use_m.file.parts {
            for f in &p.faces {
                let mut i = 0;
                while i + 2 < f.len() {
                    let rr = rotate([f[i], f[i + 1], f[i + 2]]);
                    for k in 0..3 {
                        if rr[k] < lo[k] {
                            lo[k] = rr[k];
                        }
                        if rr[k] > hi[k] {
                            hi[k] = rr[k];
                        }
                    }
                    i += 3;
                }
            }
        }
        if !lo[0].is_finite() {
            // a model the reader gives no faces (a wireframe of lines, or a Collada file its reader reads empty)
            self.skip("model with no faces read", 1.0);
            return Ok(());
        }
        let size = [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]];
        let place = |rr: V| -> V {
            let u: [f64; 3] = [0usize, 1, 2].map(|k| if size[k] > 0.0 { (rr[k] - lo[k]) / size[k] } else { 0.5 });
            let ux = if mirror { 1.0 - u[0] } else { u[0] };
            let lx = (ux - 0.5) * w;
            let ly = (u[2] - 0.5) * d;
            let lz = u[1] * h;
            let qx = lx * cos_a - ly * sin_a;
            let qy = lx * sin_a + ly * cos_a;
            mm(x + qx, y + qy, z_base + lz)
        };
        let group = self.group_of(lv);
        let planar = |rr: V, ltr: bool| -> [f64; 2] {
            let ext = |k: usize| if size[k] > 0.0 { size[k] } else { 1.0 };
            let sx = w / ext(0);
            let ty = h / ext(1);
            let tz = d / ext(2);
            if ltr {
                [sx * (rr[0] - lo[0]), ty * (rr[1] - lo[1]) + tz * (lo[2] + size[2] - rr[2])]
            } else {
                [sx * rr[0], ty * rr[1] - tz * rr[2]]
            }
        };
        for p in &use_m.file.parts {
            let faces: Vec<Vec<f64>> = p
                .faces
                .iter()
                .map(|f| {
                    let mut out: Vec<f64> = Vec::with_capacity(f.len());
                    let mut i = 0;
                    while i + 2 < f.len() {
                        let q = place(rotate([f[i], f[i + 1], f[i + 2]]));
                        out.extend_from_slice(&q);
                        i += 3;
                    }
                    out
                })
                .collect();
            // a piece's own colour paints every part of its model (and drops its textures); a texture of the model's own read is
            // indexed now, one of a read by material (or a material's picture) is in the extra textures
            let mut color: Option<Rgb> = piece_colour.or(p.color);
            let mut texture: Option<f64> = None;
            let mut extra_texture: Option<usize> = None;
            if let (Some(pt), None) = (p.texture, piece_colour) {
                match &split {
                    Some(s) => extra_texture = Some(s.extra_base + pt as usize),
                    None => texture = Some(pt + m.texture_base as f64),
                }
            }
            let mut uvs: Option<Vec<Vec<f64>>> = if texture.is_some() || extra_texture.is_some() { p.uvs.clone() } else { None };
            // the material this part uses: an OBJ read by material gives it; a Collada or 3DS part carries its own
            let used: Option<String> = match &split {
                Some(s) => s.material_of.as_ref().and_then(|mo| mo.get(&p.name).cloned()),
                None => {
                    if use_m.part_materials.is_some() {
                        p.material.clone()
                    } else {
                        None
                    }
                }
            };
            let child: Option<&MaterialChild> = used.as_ref().and_then(|u| by_name.get(u));
            if let Some(c) = child.filter(|c| c.color.is_some()) {
                color = c.color;
                texture = None;
                extra_texture = None;
                uvs = None;
            } else if let Some(spec) = child.and_then(|c| c.texture.as_ref()) {
                if let Some(index) = self.material_texture(spec)? {
                    texture = None;
                    extra_texture = Some(index);
                    color = None;
                    uvs = if let (Some(pu), Some(_)) = (&p.uvs, p.texture) {
                        Some(pu.iter().map(|face| own_uvs(face, spec)).collect())
                    } else {
                        Some(generated_uvs(p, spec, &rotate, &planar))
                    };
                }
            }
            let index = self.parts.len();
            self.parts.push(OutPart {
                name: name.clone(),
                faces,
                color,
                opacity: p.opacity,
                texture,
                uvs,
                tag,
                group: group.clone(),
                piece: true,
            });
            if let Some(e) = extra_texture {
                self.deferred.push((index, e));
            }
        }
        Ok(())
    }

    /// walk: a piece or a group's children, recursively (a group's children carry their own positions).
    fn walk(&mut self, el: &XmlNode, inherit: Option<Lv>, hidden: bool, depth: usize) -> R<()> {
        if depth > MAX_DEPTH {
            panic!("nesting too deep");
        }
        let lv = self.level_of(el, inherit);
        if el.name == "furnitureGroup" {
            if hidden || attr(el, "visible") == Some("false") || !self.level(lv).viewable {
                self.skip("hidden furniture group", 1.0);
                return Ok(());
            }
            for c in &el.children {
                if is_piece_name(&c.name) {
                    self.walk(c, Some(lv), false, depth + 1)?;
                }
            }
            return Ok(());
        }
        if hidden || !self.level(lv).viewable {
            self.skip(if hidden { "piece of a hidden group" } else { "piece of a hidden level" }, 1.0);
            return Ok(());
        }
        if attr(el, "visible") == Some("false") {
            self.skip("invisible piece", 1.0);
            return Ok(());
        }
        let tag = if el.name == "doorOrWindow" { "Doors and Windows" } else { "Furniture" };
        let base = self.level(lv).elevation;
        self.add_piece(el, lv, tag, base)
    }
}

/// The depth past which a home's nested groups are not read (the wasm stack runs out well before it; see RUST.md). A
/// trap hands the file to read.ts, which reads what it can.
const MAX_DEPTH: usize = 2000;

/// The element names a group's children may be.
fn is_piece_name(n: &str) -> bool {
    matches!(n, "pieceOfFurniture" | "doorOrWindow" | "light" | "furnitureGroup")
}

/// materialChildOf: a `material` child of a piece (None without a name).
fn material_child_of(m: &XmlNode) -> Option<MaterialChild> {
    let name = attr(m, "name")?;
    let mut child = MaterialChild { name: name.to_string(), color: None, texture: None, shininess: None };
    child.color = argb_colour_of(attr(m, "color"));
    if let Some(s) = attr(m, "shininess") {
        if !js::trim(s).is_empty() {
            child.shininess = Some(num(Some(s), 0.0));
        }
    }
    if let Some(t) = children_named(m, "texture").into_iter().next() {
        if let Some(image) = attr(t, "image") {
            child.texture = Some(TextureSpec {
                name: attr(t, "name").unwrap_or("").to_string(),
                image: image.to_string(),
                width: num(attr(t, "width"), -1.0),
                height: num(attr(t, "height"), -1.0),
                scale: num(attr(t, "scale"), 1.0),
                angle: num(attr(t, "angle"), 0.0),
                x_offset: num(attr(t, "xOffset"), 0.0),
                y_offset: num(attr(t, "yOffset"), 0.0),
                left_to_right: attr(t, "leftToRightOriented") != Some("false"),
            });
        }
    }
    Some(child)
}

/// ownUvs: a part's own coordinates through a material texture's transform (the unscaled one).
fn own_uvs(face: &[f64], spec: &TextureSpec) -> Vec<f64> {
    let mut out: Vec<f64> = Vec::new();
    let mut i = 0;
    while i + 1 < face.len() {
        out.extend_from_slice(&texture_uv(spec, face[i], face[i + 1], false));
        i += 2;
    }
    out
}

/// generatedUvs: planar texture coordinates for a part with none (HomePieceOfFurniture3D.getTextureCoordinates).
fn generated_uvs(p: &ModelPart, spec: &TextureSpec, rotate: &dyn Fn([f64; 3]) -> V, planar: &dyn Fn(V, bool) -> [f64; 2]) -> Vec<Vec<f64>> {
    p.faces
        .iter()
        .map(|f| {
            let mut out: Vec<f64> = Vec::new();
            let mut i = 0;
            while i + 2 < f.len() {
                let rr = rotate([f[i], f[i + 1], f[i + 2]]);
                let [s, t] = planar(rr, spec.left_to_right);
                out.extend_from_slice(&texture_uv(spec, s, t, true));
                i += 3;
            }
            out
        })
        .collect()
}

/// decodeText(bytes), borrowed from the bytes when they are UTF-8 as they are (no byte order mark, all valid): the same text
/// with no copy of it.
fn text_of(bytes: &[u8]) -> Cow<'_, str> {
    if bytes.starts_with(&[0xff, 0xfe]) || bytes.starts_with(&[0xfe, 0xff]) || bytes.starts_with(&[0xef, 0xbb, 0xbf]) {
        return Cow::Owned(decode_text(bytes));
    }
    match std::str::from_utf8(bytes) {
        Ok(s) => Cow::Borrowed(s),
        Err(_) => Cow::Owned(decode_text(bytes)),
    }
}

/// declaredMaterials: the material names an OBJ's libraries declare (newmtl).
fn declared_materials(text: &str, files: &Sibs, obj_name: &str) -> HashSet<String> {
    let mut by_base: HashMap<String, usize> = HashMap::new();
    for (i, (p, _)) in files.iter().enumerate() {
        by_base.insert(base_key(p), i);
    }
    let mut names: HashSet<String> = HashSet::new();
    let read_lib = |names: &mut HashSet<String>, bytes: &[u8]| {
        for line in split_lines(&text_of(bytes)) {
            if let Some(n) = keyword_arg(line, "newmtl") {
                names.insert(n);
            }
        }
    };
    let libs = jsx::mtllib_names(text);
    if !libs.is_empty() {
        // a library is named by its file name, and a line may name several (separated by spaces)
        for lib in &libs {
            if let Some(&i) = by_base.get(&base_key(lib)) {
                read_lib(&mut names, &files[i].1);
            } else {
                for one in js::split_ws(lib) {
                    if let Some(&i) = by_base.get(&base_key(one)) {
                        read_lib(&mut names, &files[i].1);
                    }
                }
            }
        }
    } else {
        if let Some(&i) = by_base.get(&base_key(&format!("{obj_name}.mtl"))) {
            read_lib(&mut names, &files[i].1);
        }
    }
    names
}

/// objByMaterial: the OBJ text with each run of faces of one group and one material put in a group of its own (m0, m1…),
/// and the material each name stands for. The lines are written to one buffer, joined with "\n" as the lines were before.
fn objby_material(text: &str) -> (String, HashMap<String, String>) {
    let mut names: HashMap<String, String> = HashMap::new();
    let mut material_of: HashMap<String, String> = HashMap::new();
    let mut group = String::new();
    let mut material = String::new();
    let mut out = String::with_capacity(text.len() + 64);
    let mut first = true;
    for line in split_lines(text) {
        // a line's head and rest (word_and_rest's), borrowed; a line that gives none is an ordinary one
        let (head, rest) = head_and_rest(line).unwrap_or(("", ""));
        if !first {
            out.push('\n');
        }
        first = false;
        if head == "o" || head == "g" {
            // a new group keeps the material in use, as OBJ's state does
            group = rest.to_string();
            if !material.is_empty() {
                let nm = name_of(&mut names, &mut material_of, &group, &material);
                out.push_str(line);
                out.push_str("\ng ");
                out.push_str(&nm);
            } else {
                out.push_str(line);
            }
        } else if head == "usemtl" {
            material = rest.to_string();
            let nm = name_of(&mut names, &mut material_of, &group, &material);
            out.push_str("g ");
            out.push_str(&nm);
            out.push('\n');
            out.push_str(line);
        } else {
            out.push_str(line);
        }
    }
    (out, material_of)
}

/// word_and_rest on a borrowed line: the first word and the rest with its spaces at both ends taken off; None where
/// word_and_rest gives none.
fn head_and_rest(line: &str) -> Option<(&str, &str)> {
    let t = line.trim_start_matches(jsx::is_ws);
    if t.is_empty() {
        return None;
    }
    let word_end = t.find(jsx::is_ws).unwrap_or(t.len());
    let after = t[word_end..].trim_start_matches(jsx::is_ws);
    let rest = after.trim_end_matches(jsx::is_ws);
    if rest.chars().any(jsx::is_term) {
        return None;
    }
    Some((&t[..word_end], rest))
}

fn name_of(names: &mut HashMap<String, String>, material_of: &mut HashMap<String, String>, group: &str, material: &str) -> String {
    let key = format!("{group}\u{1}{material}");
    if let Some(n) = names.get(&key) {
        return n.clone();
    }
    let n = format!("m{}", names.len());
    names.insert(key, n.clone());
    material_of.insert(n.clone(), material.to_string());
    n
}

/// The arc's step bound: no wall sweeps more than two turns (Sweet Home 3D's own limit is one; a longer arc is refused rather
/// than sampled into millions of segments).
const MAX_ARC: f64 = 4.0 * std::f64::consts::PI;

/// The whole read: the home's file and the cuts its doors and windows make.
pub fn read_home(bytes: &[u8], name: &str, csg: Csg) -> R<Read> {
    if let Some(lib) = library_kind(name) {
        return Err(format!("{name} is a Sweet Home 3D {lib}, not a home. Import it through Sweet Home 3D, or open a home (.sh3d) instead."));
    }
    let zip = unzip(bytes)?;
    let names: Vec<String> = zip.names().iter().map(|s| s.to_string()).collect();
    let entries = names.len();
    let index: HashMap<String, usize> = names.iter().enumerate().map(|(i, n)| (n.clone(), i)).collect();
    let xml_at = index.get("Home.xml").copied();
    let Some(xml_at) = xml_at else {
        if index.contains_key("Home") {
            return Err(format!(
                "{name} was saved by a Sweet Home 3D older than 5.3 (it holds only the serialized Home, with no Home.xml). Open it in a current Sweet Home 3D, save it, and import it again."
            ));
        }
        return Err(format!("{name} is not a Sweet Home 3D home (it has no Home.xml entry)"));
    };
    let xml_bytes = zip.read_at(xml_at)?;
    let root = parse_xml(&js::decode_utf8(&xml_bytes))?;
    if root.name != "home" {
        return Err(format!("{name}'s Home.xml has no home element"));
    }
    let wall_height = num(attr(&root, "wallHeight"), 250.0);
    let levels: Vec<LevelRec> = children_named(&root, "level")
        .into_iter()
        .map(|e| LevelRec {
            id: attr(e, "id").unwrap_or("").to_string(),
            name: attr(e, "name").map(|s| s.to_string()),
            elevation: num(attr(e, "elevation"), 0.0),
            index: num(attr(e, "elevationIndex"), 0.0),
            floor: num(attr(e, "floorThickness"), 12.0),
            height: num(attr(e, "height"), wall_height),
            viewable: attr(e, "viewable") != Some("false") && attr(e, "visible") != Some("false"),
        })
        .collect();
    let mut by_id: HashMap<String, usize> = HashMap::new();
    for (i, l) in levels.iter().enumerate() {
        by_id.insert(l.id.clone(), i);
    }
    let no_level = LevelRec { id: String::new(), name: None, elevation: 0.0, index: 0.0, floor: 0.0, height: wall_height, viewable: true };
    let mut ordered: Vec<usize> = (0..levels.len()).collect();
    js::sort_by(&mut ordered, |&a, &b| {
        let d = levels[a].elevation - levels[b].elevation;
        if d == 0.0 || d.is_nan() {
            levels[a].index - levels[b].index
        } else {
            d
        }
    });
    let mut home = Home {
        zip,
        names,
        index,
        csg,
        levels,
        by_id,
        no_level,
        ordered,
        parts: Vec::new(),
        model_textures: Vec::new(),
        extra: Vec::new(),
        deferred: Vec::new(),
        skipped: Vec::new(),
        warnings: Vec::new(),
        dir_cache: HashMap::new(),
        dirs_kept: Vec::new(),
        inflated: vec![None; entries],
        parsed: HashMap::new(),
        front_outlines: HashMap::new(),
        openings: Vec::new(),
        cut_into: HashSet::new(),
        through: HashSet::new(),
        skewed: HashSet::new(),
        curved_near: HashSet::new(),
        box_fallback: HashSet::new(),
        model_cache: HashMap::new(),
        split_models: HashMap::new(),
        material_textures: HashMap::new(),
        stairs: Vec::new(),
    };
    let first_elevation = if home.ordered.is_empty() { 0.0 } else { home.levels[home.ordered[0]].elevation };

    // ---- models, read before the openings: a door or window with no cut-out shape takes its model's front outline ----
    // ---- openings: the doors and windows drawn, each with the part of it that cuts a wall ----
    for el in &root.children {
        if is_piece_name(&el.name) {
            home.collect_openings(el, None, false, 0)?;
        }
    }

    // ---- walls ----
    for w in children_named(&root, "wall") {
        let lv = home.level_of(w, None);
        if !home.level(lv).viewable {
            home.skip("wall of a hidden level", 1.0);
            continue;
        }
        let x0 = num(attr(w, "xStart"), f64::NAN);
        let y0 = num(attr(w, "yStart"), f64::NAN);
        let x1 = num(attr(w, "xEnd"), f64::NAN);
        let y1 = num(attr(w, "yEnd"), f64::NAN);
        if ![x0, y0, x1, y1].iter().all(|v| v.is_finite()) || js::hypot(&[x1 - x0, y1 - y0]) == 0.0 {
            home.skip("wall with no length", 1.0);
            continue;
        }
        let t = num(attr(w, "thickness"), 0.0);
        let h0 = num(attr(w, "height"), wall_height);
        let h1 = num(attr(w, "heightAtEnd"), h0);
        let arc = num(attr(w, "arcExtent"), 0.0);
        if arc.abs() > MAX_ARC {
            home.skip("wall with an arc of more than two turns", 1.0);
            continue;
        }
        let zb = home.level(lv).elevation;
        let curve = if arc != 0.0 { arc_centre(x0, y0, x1, y1, arc) } else { None };
        // stations along the wall's centre: the sides at each, as plan points (left, right), in centimetres
        let (n, left, right): (usize, Vec<Pt>, Vec<Pt>) = match &curve {
            Some(c) => {
                let n = js::max(2.0, (arc.abs() / (std::f64::consts::PI / 36.0)).ceil()) as usize;
                let ro = c.r + t / 2.0;
                let ri = c.r - t / 2.0;
                let mut left = Vec::with_capacity(n + 1);
                let mut right = Vec::with_capacity(n + 1);
                for i in 0..=n {
                    let a = c.a0 + (arc * i as f64) / n as f64;
                    left.push([c.cx + ro * js::cos(a), c.cy + ro * js::sin(a)]);
                    right.push([c.cx + ri * js::cos(a), c.cy + ri * js::sin(a)]);
                }
                (n, left, right)
            }
            None => {
                let len = js::hypot(&[x1 - x0, y1 - y0]);
                let nx = (-(y1 - y0) / len) * (t / 2.0);
                let ny = ((x1 - x0) / len) * (t / 2.0);
                (1, vec![[x0 + nx, y0 + ny], [x1 + nx, y1 + ny]], vec![[x0 - nx, y0 - ny], [x1 - nx, y1 - ny]])
            }
        };
        let len = js::hypot(&[x1 - x0, y1 - y0]);
        let sw = StraightWall { x0, y0, sx: (x1 - x0) / len, sy: (y1 - y0) / len, l: len, t, zb, h0, h1 };
        let mut holes: Vec<Hole> = Vec::new();
        let mut outlined: Vec<(usize, Hole)> = Vec::new();
        let side_xs: Vec<f64> = left.iter().chain(right.iter()).map(|p| p[0]).collect();
        let side_ys: Vec<f64> = left.iter().chain(right.iter()).map(|p| p[1]).collect();
        let mut curved_cuts: Vec<usize> = Vec::new();
        for oi in 0..home.openings.len() {
            let o = home.openings[oi].clone();
            if let Some(c) = &curve {
                let (min_x, max_x) = (model::min_all(side_xs.iter().copied()), model::max_all(side_xs.iter().copied()));
                let (min_y, max_y) = (model::min_all(side_ys.iter().copied()), model::max_all(side_ys.iter().copied()));
                let reach = o.reach;
                if o.x >= min_x - reach && o.x <= max_x + reach && o.y >= min_y - reach && o.y <= max_y + reach {
                    home.curved_near.insert(oi);
                    if footprint_meets_arc(&o, t, c.cx, c.cy, c.r, c.a0, arc, zb, zb + js::max(h0, h1)) {
                        curved_cuts.push(oi);
                    }
                }
                continue;
            }
            match hole_of(&o, &sw) {
                HoleOf::Skew => {
                    home.skewed.insert(oi);
                }
                HoleOf::Cut(r) => {
                    home.cut_into.insert(oi);
                    if r.n0 <= -t / 2.0 + 1e-6 && r.n1 >= t / 2.0 - 1e-6 {
                        home.through.insert(oi);
                    }
                    if o.outline.is_some() {
                        outlined.push((oi, r));
                    } else {
                        holes.push(r);
                    }
                }
                HoleOf::Nothing => {}
            }
        }
        if curve.is_none() {
            // a straight wall is always built by cutWallFaces, with or without cuts
            let mut faces = cut_wall_faces(&sw, &holes);
            if !outlined.is_empty() {
                let cutters: Vec<Vec<f64>> = outlined.iter().flat_map(|(oi, _)| cut::cutter_meshes(&home.openings[*oi], t)).collect();
                match cut::carve(&faces, &cutters, home.csg) {
                    Some(cut) => faces = cut,
                    None => {
                        // csg refused the outlines: each is cut by its box, as it was before outlines were read
                        for (oi, r) in &outlined {
                            holes.push(*r);
                            home.box_fallback.insert(*oi);
                        }
                        faces = cut_wall_faces(&sw, &holes);
                    }
                }
            }
            let colour = wall_colour(w);
            let group = home.group_of(lv);
            home.parts.push(OutPart {
                name: attr(w, "id").unwrap_or("Wall").to_string(),
                faces,
                color: Some(colour),
                opacity: None,
                texture: None,
                uvs: None,
                tag: "Walls",
                group,
                piece: false,
            });
            continue;
        }
        // a curved wall: its faces are built between its sides, then the openings in its band are carved out of it
        let top = |i: usize| zb + h0 + ((h1 - h0) * i as f64) / n as f64;
        let mut faces: Vec<Vec<f64>> = Vec::new();
        for i in 0..n {
            let (l0, l1, r0, r1) = (left[i], left[i + 1], right[i], right[i + 1]);
            let lb0 = mm_at(l0, zb);
            let lb1 = mm_at(l1, zb);
            let lt0 = mm_at(l0, top(i));
            let lt1 = mm_at(l1, top(i + 1));
            let rb0 = mm_at(r0, zb);
            let rb1 = mm_at(r1, zb);
            let rt0 = mm_at(r0, top(i));
            let rt1 = mm_at(r1, top(i + 1));
            cut::quad(&mut faces, lt0, lt1, rt1, rt0);
            cut::quad(&mut faces, lb0, lb1, lt1, lt0);
            cut::quad(&mut faces, rb0, rb1, rt1, rt0);
            cut::quad(&mut faces, lb0, rb0, rb1, lb1);
        }
        cut::quad(&mut faces, mm_at(left[0], zb), mm_at(right[0], zb), mm_at(right[0], top(0)), mm_at(left[0], top(0)));
        cut::quad(&mut faces, mm_at(left[n], zb), mm_at(right[n], zb), mm_at(right[n], top(n)), mm_at(left[n], top(n)));
        // the arc is turned outward first: csg.ts turns each connected piece round by its volume
        let turned = rodeo_csg::outward(&faces.iter().flat_map(|f| f.iter().copied()).collect::<Vec<f64>>(), 0.01);
        let outward_faces: Vec<Vec<f64>> = turned.chunks_exact(9).map(|c| c.to_vec()).collect();
        let mut wall_faces = outward_faces.clone();
        if !curved_cuts.is_empty() {
            let cutters: Vec<Vec<f64>> = curved_cuts.iter().flat_map(|oi| cut::cutter_meshes(&home.openings[*oi], t)).collect();
            if let Some(cut) = cut::carve(&outward_faces, &cutters, home.csg) {
                wall_faces = cut;
                for &oi in &curved_cuts {
                    home.cut_into.insert(oi);
                    if half_of(&home.openings[oi], t) >= t / 2.0 {
                        home.through.insert(oi);
                    }
                }
            }
        }
        let colour = wall_colour(w);
        let group = home.group_of(lv);
        home.parts.push(OutPart {
            name: attr(w, "id").unwrap_or("Wall").to_string(),
            faces: wall_faces,
            color: Some(colour),
            opacity: None,
            texture: None,
            uvs: None,
            tag: "Walls",
            group,
            piece: false,
        });
    }

    // ---- stairs: the cut-outs that open the floors and ceilings above them ----
    for el in &root.children {
        if is_piece_name(&el.name) {
            home.collect_stairs(el, None, false, 0);
        }
    }

    // ---- rooms: floors and ceilings ----
    for r in children_named(&root, "room") {
        let lv = home.level_of(r, None);
        if !home.level(lv).viewable {
            home.skip("room of a hidden level", 1.0);
            continue;
        }
        let mut pts: Vec<Pt> = children_named(r, "point")
            .into_iter()
            .map(|p| [num(attr(p, "x"), f64::NAN), num(attr(p, "y"), f64::NAN)])
            .filter(|p| p[0].is_finite() && p[1].is_finite())
            .collect();
        if pts.len() > 1 && pts[0][0] == pts[pts.len() - 1][0] && pts[0][1] == pts[pts.len() - 1][1] {
            pts.pop();
        }
        if pts.len() < 3 {
            home.skip("room with fewer than three points", 1.0);
            continue;
        }
        let group = home.group_of(lv);
        let floor_colour = colour_of(attr(r, "floorColor")).unwrap_or(GREY);
        let ceil_colour = colour_of(attr(r, "ceilingColor")).unwrap_or(GREY);
        let ceil_z = home.ceiling_of(lv);
        let lvl = home.level(lv).clone();
        let has_level = lv.is_some();
        let floor_cuts: Vec<usize> = if has_level {
            (0..home.stairs.len())
                .filter(|&si| {
                    let s = &home.stairs[si];
                    s.ground < lvl.elevation && s.ground + s.height >= lvl.elevation - (if lvl.elevation == first_elevation { 0.0 } else { lvl.floor })
                })
                .collect()
        } else {
            Vec::new()
        };
        let ceil_cuts: Vec<usize> = if has_level && !home.is_last(lv) {
            (0..home.stairs.len())
                .filter(|&si| {
                    let s = &home.stairs[si];
                    s.ground < lvl.elevation + lvl.height && s.ground + s.height >= lvl.elevation + lvl.height
                })
                .collect()
        } else {
            Vec::new()
        };
        let slab = |tris: &[[Pt; 3]], z: f64, up: bool| -> Vec<Vec<f64>> {
            let mut out: Vec<Vec<f64>> = Vec::new();
            for [a, b, c] in tris {
                let aa = mm_at(*a, z);
                let bb = mm_at(*b, z);
                let cc = mm_at(*c, z);
                let cross = (bb[0] - aa[0]) * (cc[1] - aa[1]) - (bb[1] - aa[1]) * (cc[0] - aa[0]);
                let f = |p: V, q: V, s: V| vec![p[0], p[1], p[2], q[0], q[1], q[2], s[0], s[1], s[2]];
                if up {
                    out.push(if cross >= 0.0 { f(aa, bb, cc) } else { f(aa, cc, bb) });
                } else {
                    out.push(if cross >= 0.0 { f(aa, cc, bb) } else { f(aa, bb, cc) });
                }
            }
            out
        };
        let mut floor_faces: Vec<Vec<f64>> = Vec::new();
        let mut ceil_faces: Vec<Vec<f64>> = Vec::new();
        if attr(r, "floorVisible") != Some("false") {
            let tris = room_part_tris(&mut home, &pts, &floor_cuts)?;
            floor_faces = slab(&tris, lvl.elevation, true);
        }
        if attr(r, "ceilingVisible") != Some("false") {
            let tris = room_part_tris(&mut home, &pts, &ceil_cuts)?;
            ceil_faces = slab(&tris, ceil_z, false);
        }
        if !floor_faces.is_empty() {
            home.parts.push(OutPart {
                name: attr(r, "name").unwrap_or("Floor").to_string(),
                faces: floor_faces,
                color: Some(floor_colour),
                opacity: None,
                texture: None,
                uvs: None,
                tag: "Floors",
                group: group.clone(),
                piece: false,
            });
        }
        if !ceil_faces.is_empty() {
            home.parts.push(OutPart {
                name: attr(r, "name").unwrap_or("Ceiling").to_string(),
                faces: ceil_faces,
                color: Some(ceil_colour),
                opacity: None,
                texture: None,
                uvs: None,
                tag: "Ceilings",
                group,
                piece: false,
            });
        }
    }

    // ---- models: the pieces, furniture, doors and windows, lights ----
    for el in &root.children {
        if is_piece_name(&el.name) {
            home.walk(el, None, false, 0)?;
        }
    }

    // plan items that are not drawn in 3D
    for (tag, kind) in [("dimensionLine", "dimension line"), ("label", "label"), ("polyline", "polyline"), ("compass", "compass")] {
        let n = children_named(&root, tag).len();
        if n > 0 {
            home.skip(kind, n as f64);
        }
    }
    // baseboards and the rest of the plan's own items are not drawn here either
    let mut baseboards = 0usize;
    for e in children_named(&root, "wall").into_iter().chain(children_named(&root, "room")) {
        baseboards += children_named(e, "baseboard").len();
    }
    if baseboards > 0 {
        home.skip("baseboard", baseboards as f64);
    }

    // the extra textures follow the models' own in the output, and each part that takes one gets its index now
    let extra_base = home.model_textures.len();
    for &(pi, e) in &home.deferred.clone() {
        home.parts[pi].texture = Some((extra_base + e) as f64);
    }
    let mut textures: Vec<Value> = std::mem::take(&mut home.model_textures);
    textures.extend(std::mem::take(&mut home.extra));

    let count = |set: &HashSet<usize>| set.len() as f64;
    let openings_n = home.openings.len();
    let cuts_openings = openings_n as f64;
    let cut_n = count(&home.cut_into);
    let through_n = count(&home.through);
    let skewed_n = home.skewed.iter().filter(|o| !home.cut_into.contains(o)).count() as f64;
    let curved_n = home.curved_near.iter().filter(|o| !home.cut_into.contains(o) && !home.skewed.contains(o)).count() as f64;
    let outlined_n = (0..openings_n).filter(|&i| home.openings[i].outline.is_some() && home.cut_into.contains(&i) && !home.box_fallback.contains(&i)).count() as f64;
    let front_n = (0..openings_n)
        .filter(|&i| home.openings[i].from_model && home.openings[i].outline.is_some() && home.cut_into.contains(&i) && !home.box_fallback.contains(&i))
        .count() as f64;
    let unread_n = (0..openings_n).filter(|&i| home.openings[i].unread).count() as f64;
    let outline_failed = count(&home.box_fallback);
    if front_n > 0.0 {
        let n = front_n;
        let s1 = if n == 1.0 { "" } else { "s" };
        let s2 = if n == 1.0 { "" } else { "s" };
        let is = if n == 1.0 { "is" } else { "are" };
        let its = if n == 1.0 { "its" } else { "their" };
        home.warnings.push(format!(
            "{} door{s1} or window{s2} with no cut-out shape {is} cut by the front outline of {its} model, as Sweet Home 3D cuts them",
            js::num_to_string(n)
        ));
    }

    let has_ceilings = home.parts.iter().any(|p| p.tag == "Ceilings");
    let skipped_v = Value::Obj(home.skipped.iter().map(|(k, v)| (k.clone().into(), Value::Num(*v))).collect());
    let parts_v = Value::Arr(std::mem::take(&mut home.parts).into_iter().map(OutPart::into_value).collect());
    let mut file = Obj::new()
        .set("parts", parts_v)
        .set("skipped", skipped_v)
        .set("frame", Obj::new().set("mm", 1.0).set("yUp", false));
    if has_ceilings {
        file = file.set("hiddenTags", Value::Arr(vec![Value::Str("Ceilings".into())]));
    }
    let warnings = std::mem::take(&mut home.warnings);
    file = file
        .set("textures", if textures.is_empty() { Value::Undefined } else { Value::Arr(textures) })
        .set("warnings", if warnings.is_empty() { Value::Undefined } else { Value::Arr(warnings.into_iter().map(Value::Str).collect()) });
    let cuts = Obj::new()
        .set("openings", cuts_openings)
        .set("cut", cut_n)
        .set("through", through_n)
        .set("skewed", skewed_n)
        .set("curved", curved_n)
        .set("outlined", outlined_n)
        .set("frontOutlined", front_n)
        .set("unread", unread_n)
        .set("outlineFailed", outline_failed);
    Ok(Read { file: file.into(), cuts: cuts.into() })
}

