//! The 3MF reader (../../src/read.ts), step for step, so it gives the TypeScript's MeshModel exactly: the package's
//! model parts, objects with their components and build items, colours and textures per triangle, the beam lattices
//! (lattice.rs) and their clipping (geom.rs). read.ts says what each step is for; this follows it line for line with
//! JavaScript's number and text rules (rodeo_format::js).

use crate::flat;
use crate::geom::{self, ClipMode, Solid, V3};
use crate::lattice::{lattice_triangles, ClipRef};
use crate::model::*;
use rodeo_codecs::unzip::{unzip, Zip};
use rodeo_codecs::xml::{parse_xml, XmlNode};
use rodeo_format::js;
use rodeo_format::{Obj, Value};
use std::collections::{HashMap, HashSet};
use std::rc::Rc;

/// How many components deep an object may nest before the rest are left out.
const MAX_DEPTH: usize = 16;

/// The millimetres in each unit a model's `unit` attribute names (read.ts's UNIT_MM, own keys only).
fn unit_mm(unit: &str) -> Option<f64> {
    Some(match unit {
        "micron" => 0.001,
        "millimeter" => 1.0,
        "centimeter" => 10.0,
        "inch" => 25.4,
        "foot" => 304.8,
        "meter" => 1000.0,
        _ => return None,
    })
}

/// The object types that hold printable geometry.
fn printed(typ: &str) -> bool {
    typ == "model" || typ == "surface"
}

/// The local part of a name: "m:colorgroup" is "colorgroup".
pub fn local(name: &str) -> &str {
    match name.find(':') {
        Some(at) => &name[at + 1..],
        None => name,
    }
}

/// An attribute by its local name ("p:path" is found as "path"), or None.
pub fn attr<'a>(node: &'a XmlNode, name: &str) -> Option<&'a str> {
    if let Some((_, v)) = node.attrs.iter().find(|(k, _)| k == name) {
        return Some(v.as_str());
    }
    node.attrs.iter().find(|(k, _)| local(k) == name).map(|(_, v)| v.as_str())
}

/// The child elements with a local name.
pub fn kids<'a>(node: &'a XmlNode, name: &str) -> Vec<&'a XmlNode> {
    node.children.iter().filter(|c| local(&c.name) == name).collect()
}

/// Number(attr(el, name)): a missing attribute is null, which is 0.
fn attr_num(el: &XmlNode, name: &str) -> f64 {
    attr(el, name).map_or(0.0, js::to_number)
}

/// Number(attr(el, name) ?? fallback).
fn attr_num_or(el: &XmlNode, name: &str, fallback: f64) -> f64 {
    attr(el, name).map_or(fallback, js::to_number)
}

/// A hex colour, #RRGGBB or #RRGGBBAA (case free), or None.
fn hex_colour(s: Option<&str>) -> Option<Rgba> {
    let t = js::trim(s?);
    if !t.is_ascii() {
        return None;
    }
    let t = t.strip_prefix('#').unwrap_or(t);
    let hex = |x: &str| x.bytes().all(|b| b.is_ascii_hexdigit());
    let (main, alpha) = match t.len() {
        6 => (t, None),
        8 => (&t[..6], Some(&t[6..])),
        _ => return None,
    };
    if !hex(main) || alpha.is_some_and(|a| !hex(a)) {
        return None;
    }
    let v = u32::from_str_radix(main, 16).ok()?;
    let a = match alpha {
        Some(a) => u32::from_str_radix(a, 16).ok()? as f64,
        None => 255.0,
    };
    Some(Rgba { r: ((v >> 16) & 255) as f64, g: ((v >> 8) & 255) as f64, b: (v & 255) as f64, a })
}

const IDENTITY: [f64; 16] = [1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0];

/// A 4 × 4 matrix from a transform attribute's twelve numbers (identity when absent or not twelve numbers).
fn matrix_of(s: Option<&str>) -> [f64; 16] {
    let Some(s) = s else {
        return IDENTITY;
    };
    let n = js::numbers(js::trim(s));
    if n.len() != 12 || n.iter().any(|v| !v.is_finite()) {
        return IDENTITY;
    }
    [n[0], n[1], n[2], 0.0, n[3], n[4], n[5], 0.0, n[6], n[7], n[8], 0.0, n[9], n[10], n[11], 1.0]
}

/// a × b for 4 × 4 row-major matrices.
fn mul(a: &[f64; 16], b: &[f64; 16]) -> [f64; 16] {
    let mut out = [0.0f64; 16];
    for r in 0..4 {
        for c in 0..4 {
            let mut s = 0.0;
            for k in 0..4 {
                s += a[r * 4 + k] * b[k * 4 + c];
            }
            out[r * 4 + c] = s;
        }
    }
    out
}

/// The determinant of a matrix's 3 × 3 part: negative when it mirrors.
fn det3(m: &[f64; 16]) -> f64 {
    m[0] * (m[5] * m[10] - m[6] * m[9]) - m[1] * (m[4] * m[10] - m[6] * m[8]) + m[2] * (m[4] * m[9] - m[5] * m[8])
}

/// A point through a matrix, as a row vector times it.
fn apply(m: &[f64; 16], x: f64, y: f64, z: f64) -> V3 {
    [x * m[0] + y * m[4] + z * m[8] + m[12], x * m[1] + y * m[5] + z * m[9] + m[13], x * m[2] + y * m[6] + z * m[10] + m[14]]
}

/// `arr[n]` for a number n, by reference (for items that are not Copy): None where JavaScript gives undefined.
fn get_at<T>(a: &[T], n: f64) -> Option<&T> {
    js::index_of(n, a.len()).map(|i| &a[i])
}

/// The colour a (pid, index) pair names in a model part, or None.
fn colour_of(part: &ModelPart, pid: Option<&str>, index: f64) -> Option<Rgba> {
    let pid = pid?;
    get_at(part.colours.get(pid)?, index).copied().flatten()
}

/// The mean of some colours, channel by channel, rounded.
fn mean_of(colours: &[Rgba]) -> Rgba {
    let n = colours.len() as f64;
    let mean = |k: fn(&Rgba) -> f64| -> f64 {
        let mut sum = 0.0;
        for c in colours {
            sum += k(c);
        }
        js::round(sum / n)
    };
    Rgba { r: mean(|c| c.r), g: mean(|c| c.g), b: mean(|c| c.b), a: mean(|c| c.a) }
}

/// What a triangle's (pid, p1) names: its colour, and whether it mixes colours.
#[derive(Clone, Copy)]
struct Resolved {
    colour: Option<Rgba>,
    mixed: bool,
}

/// The colour a triangle's (pid, p1) names (read.ts's resolveColour).
fn resolve_colour(part: &ModelPart, pid: Option<&str>, index: f64) -> Resolved {
    let Some(pid) = pid else {
        return Resolved { colour: None, mixed: false };
    };
    if let Some(multi) = part.multi.get(pid) {
        let empty: Vec<f64> = Vec::new();
        let combo: &Vec<f64> = get_at(&multi.combos, index).unwrap_or(&empty);
        let mut first: Option<Rgba> = None;
        let mut coloured = 0usize;
        for (k, p) in multi.pids.iter().enumerate() {
            let c = js::at(combo, k as f64).and_then(|idx| colour_of(part, Some(p.as_str()), idx));
            if let Some(c) = c {
                coloured += 1;
                if first.is_none() {
                    first = Some(c);
                }
            }
        }
        return Resolved { colour: first, mixed: coloured > 1 };
    }
    if let Some(comp) = part.composite.get(pid) {
        let dominant = js::at(&comp.dominant, index).unwrap_or(f64::NAN);
        let colour = colour_of(part, Some(comp.matid.as_str()), dominant);
        let mixed = js::at(&comp.mixed, index).unwrap_or(false);
        return Resolved { colour, mixed };
    }
    Resolved { colour: colour_of(part, Some(pid), index), mixed: false }
}

/// Number.isFinite on a numbers pair (a texture coordinate).
fn finite2(x: [f64; 2]) -> bool {
    x[0].is_finite() && x[1].is_finite()
}

/// read.ts's readObject: an object element's mesh and components, with its type, name and default colour.
fn read_object(el: &XmlNode) -> ObjectDef {
    let pindex = attr_num_or(el, "pindex", 0.0);
    let mut obj = ObjectDef {
        typ: attr(el, "type").unwrap_or("model").to_string(),
        name: attr(el, "name").map(str::to_string),
        pid: attr(el, "pid").map(str::to_string),
        pindex,
        xyz: Vec::new(),
        sliced: attr(el, "slicestackid").is_some(),
        ..Default::default()
    };
    for mesh in kids(el, "mesh") {
        let verts: Vec<&XmlNode> = kids(mesh, "vertices").into_iter().flat_map(|v| kids(v, "vertex")).collect();
        obj.xyz = vec![0.0; 3 * verts.len()];
        for (i, v) in verts.iter().enumerate() {
            obj.xyz[3 * i] = attr_num(v, "x");
            obj.xyz[3 * i + 1] = attr_num(v, "y");
            obj.xyz[3 * i + 2] = attr_num(v, "z");
        }
        if !kids(mesh, "beamlattice").is_empty() {
            obj.has_lattice = true;
        }
        for list in kids(mesh, "triangles") {
            for t in kids(list, "triangle") {
                let p1 = attr_num_or(t, "p1", pindex);
                let p2 = match attr(t, "p2") {
                    None => p1,
                    Some(_) => attr_num(t, "p2"),
                };
                let p3 = match attr(t, "p3") {
                    None => p1,
                    Some(_) => attr_num(t, "p3"),
                };
                obj.tris.push(Tri {
                    v: [attr_num(t, "v1"), attr_num(t, "v2"), attr_num(t, "v3")],
                    pid: attr(t, "pid").map(str::to_string).or_else(|| obj.pid.clone()),
                    p: [p1, p2, p3],
                });
            }
        }
    }
    for comps in kids(el, "components") {
        for c in kids(comps, "component") {
            if let Some(object_id) = attr(c, "objectid") {
                obj.components.push(Component { object_id: object_id.to_string(), matrix: matrix_of(attr(c, "transform")), path: attr(c, "path").map(str::to_string) });
            }
        }
    }
    obj
}

/// read.ts's normal: the name with forward slashes, no leading slash, in lower case.
fn normal(name: &str) -> String {
    name.replace('\\', "/").trim_start_matches('/').to_lowercase()
}

/// One model part, as read: its objects and resources, and its build items.
pub struct Loaded {
    part: ModelPart,
    build: Vec<BuildItem>,
    unit: Option<String>,
    required: Option<String>,
}

/// read.ts's readModel: the part's resources and objects, the beam lattices drawn once every object is read, and the
/// build items.
fn read_model(root: &XmlNode) -> (ModelPart, Vec<BuildItem>) {
    let mut part = ModelPart::default();
    // every object element, in order (a Map keeps only the last object given an id; each is still latticed)
    let mut latticed: Vec<(String, usize, &XmlNode)> = Vec::new();
    for res in kids(root, "resources") {
        for el in &res.children {
            let Some(id) = attr(el, "id") else {
                continue;
            };
            let id = id.to_string();
            match local(&el.name) {
                "basematerials" => {
                    let cols = kids(el, "base").into_iter().map(|b| hex_colour(attr(b, "displaycolor"))).collect();
                    part.colours.insert(id, cols);
                }
                "colorgroup" => {
                    let cols = kids(el, "color").into_iter().map(|c| hex_colour(attr(c, "color"))).collect();
                    part.colours.insert(id, cols);
                }
                "texture2d" => {
                    if let Some(path) = attr(el, "path") {
                        part.images.insert(id, normal(path));
                    }
                }
                "multiproperties" => {
                    let pids: Vec<String> = js::split_ws(attr(el, "pids").unwrap_or(""))
                        .into_iter()
                        .filter(|x| !x.is_empty())
                        .map(str::to_string)
                        .collect();
                    let combos = kids(el, "multi").into_iter().map(|m| js::numbers(attr(m, "pindices").unwrap_or(""))).collect();
                    part.multi.insert(id, MultiGroup { pids, combos });
                }
                "compositematerials" => {
                    let matid = attr(el, "matid");
                    let indices = js::numbers(attr(el, "matindices").unwrap_or(""));
                    if let Some(matid) = matid {
                        let composites = kids(el, "composite");
                        let dominant = composites
                            .iter()
                            .map(|c| {
                                let shares = js::numbers(attr(c, "values").unwrap_or(""));
                                let mut best = 0usize;
                                for (k, &v) in shares.iter().enumerate() {
                                    let cur = shares.get(best).copied().unwrap_or(f64::NEG_INFINITY);
                                    if v > cur {
                                        best = k;
                                    }
                                }
                                indices.get(best).copied().unwrap_or(f64::NAN)
                            })
                            .collect();
                        let mixed = composites
                            .iter()
                            .map(|c| js::split_ws(attr(c, "values").unwrap_or("")).into_iter().filter(|v| js::to_number(v) > 0.0).count() > 1)
                            .collect();
                        part.composite.insert(id, Composite { matid: matid.to_string(), dominant, mixed });
                    }
                }
                "texture2dgroup" => {
                    if let Some(texid) = attr(el, "texid") {
                        let uvs = kids(el, "tex2coord").into_iter().map(|c| [attr_num(c, "u"), attr_num(c, "v")]).collect();
                        part.tex_groups.insert(id, TexGroup { texid: texid.to_string(), uvs });
                    }
                }
                "object" => {
                    let obj = read_object(el);
                    let idx = part.objects.len();
                    part.objects.push(obj);
                    if !part.object_index.contains_key(&id) {
                        part.object_order.push(id.clone());
                    }
                    part.object_index.insert(id.clone(), idx);
                    latticed.push((id, idx, el));
                }
                _ => {}
            }
        }
    }
    // a beam lattice is drawn once every object of the part is read: its clipping mesh is another object of the part
    let mut solids: HashMap<String, Result<Solid, String>> = HashMap::new();
    for (id, idx, el) in latticed {
        let mut obj = std::mem::take(&mut part.objects[idx]);
        add_lattices(&part, &id, &mut obj, el, &mut solids);
        part.objects[idx] = obj;
    }
    let mut build = Vec::new();
    for b in kids(root, "build") {
        for item in kids(b, "item") {
            if let Some(object_id) = attr(item, "objectid") {
                build.push(BuildItem {
                    object_id: object_id.to_string(),
                    matrix: matrix_of(attr(item, "transform")),
                    path: attr(item, "path").map(str::to_string),
                    label: attr(item, "partnumber").map(str::to_string),
                });
            }
        }
    }
    (part, build)
}

/// read.ts's clipOf: the clipping a lattice names, or why it is not applied.
fn clip_of<'s>(
    part: &ModelPart,
    id: &str,
    lattice: &XmlNode,
    mode: &str,
    solids: &'s mut HashMap<String, Result<Solid, String>>,
) -> (Option<ClipMode>, Option<&'s mut Solid>, Option<String>) {
    if mode == "none" {
        return (None, None, None);
    }
    let clip_mode = match mode {
        "inside" => ClipMode::Inside,
        "outside" => ClipMode::Outside,
        _ => return (None, None, Some(format!("its clipping mode \"{mode}\" is not one the spec names"))),
    };
    let Some(reference) = attr(lattice, "clippingmesh") else {
        return (None, None, Some("it names no clipping mesh".into()));
    };
    if reference == id {
        return (None, None, Some("its clipping mesh is its own object".into()));
    }
    let Some(&ti) = part.object_index.get(reference) else {
        return (None, None, Some(format!("its clipping mesh {reference} is not an object of this model")));
    };
    let target = &part.objects[ti];
    if target.typ != "model" {
        return (None, None, Some(format!("its clipping mesh is of type {}, not a mesh of type model", target.typ)));
    }
    if target.has_lattice {
        return (None, None, Some("its clipping mesh holds a beam lattice".into()));
    }
    if !solids.contains_key(reference) {
        let solid = geom::solid_of(target, &part.tex_groups);
        solids.insert(reference.to_string(), solid);
    }
    match solids.get_mut(reference) {
        Some(Ok(solid)) => (Some(clip_mode), Some(solid), None),
        Some(Err(why)) => (None, None, Some(format!("its clipping mesh is not closed: {why}"))),
        None => (None, None, None),
    }
}

/// read.ts's addLattices: the beam lattices of one object, drawn once every object of its part is read.
fn add_lattices(part: &ModelPart, id: &str, obj: &mut ObjectDef, el: &XmlNode, solids: &mut HashMap<String, Result<Solid, String>>) {
    for mesh in kids(el, "mesh") {
        for lattice in kids(mesh, "beamlattice") {
            // the older name of the clipping mode is `clipping`; the spec names it `clippingmode`
            let mode = attr(lattice, "clippingmode").or_else(|| attr(lattice, "clipping")).unwrap_or("none");
            let (clip_mode, solid, unclipped) = clip_of(part, id, lattice, mode, solids);
            obj.lattice = Some(LatticeInfo {
                from: obj.tris.len(),
                representation: attr(lattice, "representationmesh").map(str::to_string),
                clip_mode,
                unclipped,
            });
            let clip = match (clip_mode, solid) {
                (Some(mode), Some(solid)) => Some(ClipRef { mode, solid }),
                _ => None,
            };
            lattice_triangles(lattice, obj, clip);
        }
    }
}

/// The package's files by normal name, in first-seen order, each with the zip entry it reads (the last of its name).
struct PackageFiles {
    order: Vec<String>,
    index: HashMap<String, usize>,
}

/// read.ts's packageOf: the root model part's name, found by _rels/.rels, else the usual one.
fn find_root(zip: &Zip, files: &PackageFiles) -> Result<String, String> {
    let mut root_name: Option<String> = None;
    if let Some(&ri) = files.index.get("_rels/.rels") {
        let rels = zip.read_at(ri)?;
        let parsed = parse_xml(&js::decode_utf8(&rels))?;
        for r in kids(&parsed, "Relationship") {
            let target = attr(r, "Target");
            let ty = attr(r, "Type").unwrap_or("");
            if let Some(target) = target {
                if !target.is_empty() && ty.to_ascii_lowercase().ends_with("/3dmodel") {
                    root_name = Some(normal(target));
                    break;
                }
            }
        }
    }
    if root_name.as_ref().is_none_or(|n| !files.index.contains_key(n)) {
        root_name = if files.index.contains_key("3d/3dmodel.model") { Some("3d/3dmodel.model".to_string()) } else { None };
    }
    if root_name.is_none() {
        root_name = files.order.iter().find(|n| n.ends_with(".model")).cloned();
    }
    root_name.ok_or_else(|| "not a 3MF file (no 3D model part in the package)".to_string())
}

/// A PNG or JPEG's type from its first bytes, or None.
fn image_mime(b: &[u8]) -> Option<&'static str> {
    if b.len() >= 8 && b[0] == 0x89 && b[1] == 0x50 && b[2] == 0x4e && b[3] == 0x47 {
        return Some("image/png");
    }
    if b.len() >= 3 && b[0] == 0xff && b[1] == 0xd8 && b[2] == 0xff {
        return Some("image/jpeg");
    }
    None
}

/// The last part of a package name.
fn base_name(path: &str) -> &str {
    path.rsplit('/').next().unwrap_or(path)
}

/// `n.toLocaleString("en")` for a whole number: thousands grouped with commas.
fn en(n: usize) -> String {
    let s = n.to_string();
    let mut out = String::new();
    for (i, ch) in s.chars().enumerate() {
        if i > 0 && (s.len() - i) % 3 == 0 {
            out.push(',');
        }
        out.push(ch);
    }
    out
}

/// A texture as the reader gives it.
struct Texture {
    name: String,
    image: Vec<u8>,
    mime: &'static str,
}

/// One output part being built: its group (in several-item files), name, texture or colour, and its faces (nine
/// numbers each) with their texture coordinates (six each).
struct Entry {
    group: Option<String>,
    name: String,
    colour: Option<Rgba>,
    texture: Option<usize>,
    faces: Vec<f64>,
    uvs: Vec<f64>,
}

/// The reader's state while it places the objects: the loaded parts, the warnings and counts, and the output parts.
struct Emitter<'a> {
    zip: &'a Zip<'a>,
    files: &'a PackageFiles,
    cache: HashMap<String, Rc<Loaded>>,
    grouped: bool,
    warnings: Vec<String>,
    skipped: Vec<(String, f64)>,
    textures: Vec<Texture>,
    texture_index: HashMap<String, i64>,
    plain_corners: usize,
    sliced_drawn: usize,
    lattice_beams: usize,
    lattice_balls: usize,
    lattice_caps: usize,
    represented: usize,
    clipped_lattices: usize,
    beams_cut: usize,
    beams_dropped: usize,
    balls_dropped: usize,
    beams_short: usize,
    unclipped: Vec<(String, usize)>,
    gradients: usize,
    tiled: usize,
    mixed: usize,
    acc: Vec<Entry>,
    acc_index: HashMap<String, usize>,
    /// the last triangle's part (group, name, texture, colour as Map keys) and its slot: the next triangle of the same
    /// part takes it without making its key
    last: Option<(String, String, Option<usize>, Option<[u64; 4]>, usize)>,
}

impl<'a> Emitter<'a> {
    fn count(&mut self, kind: &str) {
        match self.skipped.iter_mut().find(|(k, _)| k == kind) {
            Some((_, n)) => *n += 1.0,
            None => self.skipped.push((kind.to_string(), 1.0)),
        }
    }

    fn note_unclipped(&mut self, reason: &str) {
        match self.unclipped.iter_mut().find(|(k, _)| k == reason) {
            Some((_, n)) => *n += 1,
            None => self.unclipped.push((reason.to_string(), 1)),
        }
    }

    /// read.ts's load: a model part by its normal name, read once.
    fn load(&mut self, key: &str) -> Result<Rc<Loaded>, String> {
        if let Some(m) = self.cache.get(key) {
            return Ok(m.clone());
        }
        let Some(&i) = self.files.index.get(key) else {
            return Err(format!("not a 3MF file (no model part named {key})"));
        };
        let bytes = self.zip.read_at(i)?;
        let root = parse_xml(&js::decode_utf8(&bytes))?;
        let (part, build) = read_model(&root);
        let m = Rc::new(Loaded {
            part,
            build,
            unit: attr(&root, "unit").map(str::to_string),
            required: attr(&root, "requiredextensions").map(str::to_string),
        });
        self.cache.insert(key.to_string(), m.clone());
        Ok(m)
    }

    /// read.ts's textureOf: a texture for a package image, once per path; -1 when it can't be made.
    fn texture_of(&mut self, path: &str) -> Result<i64, String> {
        if let Some(&made) = self.texture_index.get(path) {
            return Ok(made);
        }
        let bytes = match self.files.index.get(path) {
            Some(&i) => Some(self.zip.read_at(i)?),
            None => None,
        };
        let mut index: i64 = -1;
        match bytes {
            None => self.warnings.push(format!("texture image {} is not in the package, so its faces are drawn plain", base_name(path))),
            Some(b) => match image_mime(&b) {
                None => self.warnings.push(format!("texture image {} is not a PNG or JPEG, so its faces are drawn plain", base_name(path))),
                Some(mime) => {
                    self.textures.push(Texture { name: base_name(path).to_string(), image: b, mime });
                    index = self.textures.len() as i64 - 1;
                }
            },
        }
        self.texture_index.insert(path.to_string(), index);
        Ok(index)
    }

    /// read.ts's emit: an object's triangles, placed by `m`, into the output parts; its components recurse.
    #[allow(clippy::too_many_arguments)]
    fn emit(&mut self, part_key: &str, part: Rc<Loaded>, id: &str, m: [f64; 16], inherited: Option<Rgba>, group: &str, depth: usize, stack: &[String]) -> Result<(), String> {
        let key = format!("{part_key}#{id}");
        let Some(&oi) = part.part.object_index.get(id) else {
            self.count("component");
            return Ok(());
        };
        if depth > MAX_DEPTH || stack.iter().any(|s| *s == key) {
            self.count("component");
            return Ok(());
        }
        let obj = &part.part.objects[oi];
        if !printed(&obj.typ) {
            let typ = obj.typ.clone();
            self.count(&typ);
            return Ok(());
        }
        // a lattice its file says a representation mesh shows is drawn as that mesh, not as its beams
        let rep: Option<&str> = obj.lattice.as_ref().and_then(|l| l.representation.as_deref());
        let shown = rep.is_some_and(|r| r != id && part.part.object_index.contains_key(r));
        if shown {
            self.represented += 1;
        } else {
            self.lattice_beams += obj.beams;
            self.lattice_balls += obj.balls;
            self.lattice_caps += obj.caps;
            self.beams_short += obj.beams_short;
            if let Some(l) = &obj.lattice {
                if l.clip_mode.is_some() {
                    self.clipped_lattices += 1;
                    self.beams_cut += obj.beams_cut;
                    self.beams_dropped += obj.beams_dropped;
                    self.balls_dropped += obj.balls_dropped;
                }
                if let Some(u) = &l.unclipped {
                    self.note_unclipped(u);
                }
            }
        }
        if obj.sliced {
            // a slice stack's own mesh is its low-resolution shape; the slices themselves are not read
            if obj.tris.is_empty() {
                self.count("slice stack");
            } else {
                self.sliced_drawn += 1;
            }
        }
        let flip = det3(&m) < 0.0;
        let own = colour_of(&part.part, obj.pid.as_deref(), obj.pindex).or(inherited);
        // the object's own triangles, less its lattice's when the representation mesh stands for it
        let end = if shown { obj.lattice.as_ref().map_or(obj.tris.len(), |l| l.from) } else { obj.tris.len() };
        let own3 = &obj.tris[..end.min(obj.tris.len())];
        let usable = |v: f64| geom::usable(obj, v);
        for t in own3 {
            let [a, b, c] = t.v;
            if !(usable(a) && usable(b) && usable(c) && a != b && b != c && a != c) {
                self.count("bad face");
                continue;
            }
            let corners: [V3; 3] = [a, b, c].map(|v| {
                let i = v as usize;
                apply(&m, obj.xyz[3 * i], obj.xyz[3 * i + 1], obj.xyz[3 * i + 2])
            });
            // a texture group names an image and a tex2coord for each corner; a texture group is not a colour
            let mut texture: Option<usize> = None;
            let mut uv: Option<[[f64; 2]; 3]> = None;
            if let Some(tg) = t.pid.as_ref().and_then(|p| part.part.tex_groups.get(p)) {
                let at: [Option<[f64; 2]>; 3] = t.p.map(|i| js::at(&tg.uvs, i));
                let image = part.part.images.get(&tg.texid).cloned();
                let bad = at.iter().any(|x| x.is_none_or(|x| !finite2(x)));
                match (bad, image) {
                    (false, Some(image)) => {
                        let index = self.texture_of(&image)?;
                        if index >= 0 {
                            texture = Some(index as usize);
                            let u = [at[0].unwrap_or([0.0; 2]), at[1].unwrap_or([0.0; 2]), at[2].unwrap_or([0.0; 2])];
                            // a coordinate past the image's edge is tiled, or clamped, by the file's tile style, which is not read
                            if u.iter().any(|c| c[0] < 0.0 || c[0] > 1.0 || c[1] < 0.0 || c[1] > 1.0) {
                                self.tiled += 1;
                            }
                            uv = Some(u);
                        } else {
                            self.plain_corners += 1;
                        }
                    }
                    _ => self.plain_corners += 1,
                }
            }
            // each corner's colour (p1, p2, p3); a triangle whose corners differ takes their mean, as a part has one colour
            let corner_colours: [Resolved; 3] = t.p.map(|i| resolve_colour(&part.part, t.pid.as_deref(), i));
            let mut picked = corner_colours[0];
            let seen: Vec<Rgba> = corner_colours.iter().filter_map(|c| c.colour).collect();
            if texture.is_none() && seen.len() > 1 && seen.iter().any(|c| c.r != seen[0].r || c.g != seen[0].g || c.b != seen[0].b || c.a != seen[0].a) {
                picked = Resolved { colour: Some(mean_of(&seen)), mixed: corner_colours[0].mixed };
                self.gradients += 1;
            }
            if picked.mixed {
                self.mixed += 1;
            }
            let colour = if texture.is_some() { None } else { picked.colour.or(own) };
            // a mirrored placement turns the triangle inside out: its winding is put back, and its corners' coordinates with it
            let order: [usize; 3] = if flip { [0, 2, 1] } else { [0, 1, 2] };
            let placed: [V3; 3] = order.map(|i| corners[i]);
            let name_ref: &str = obj.name.as_deref().unwrap_or(group);
            // the key below joins the colour's numbers as text, so two colours share a part as their numbers do as Map keys
            let colour_bits = colour.map(|c| [js::map_key(c.r), js::map_key(c.g), js::map_key(c.b), js::map_key(c.a)]);
            let cached = match &self.last {
                Some((lg, ln, lt, lc, ls)) if lg == group && ln == name_ref && *lt == texture && *lc == colour_bits => Some(*ls),
                _ => None,
            };
            let slot = if let Some(s) = cached { s } else {
                let name = name_ref.to_string();
                let colour_key = match colour {
                    Some(c) => format!("{},{},{},{}", js::num_to_string(c.r), js::num_to_string(c.g), js::num_to_string(c.b), js::num_to_string(c.a)),
                    None => "-".to_string(),
                };
                let texture_key = match texture {
                    Some(t) => js::num_to_string(t as f64),
                    None => "-".to_string(),
                };
                let k = format!("{group}\u{1}{name}\u{1}{texture_key}\u{1}{colour_key}");
                let slot = match self.acc_index.get(&k) {
                    Some(&s) => s,
                    None => {
                        self.acc.push(Entry {
                            group: if self.grouped { Some(group.to_string()) } else { None },
                            name: name.clone(),
                            colour,
                            texture,
                            faces: Vec::new(),
                            uvs: Vec::new(),
                        });
                        self.acc_index.insert(k, self.acc.len() - 1);
                        self.acc.len() - 1
                    }
                };
                self.last = Some((group.to_string(), name_ref.to_string(), texture, colour_bits, slot));
                slot
            };
            let entry = &mut self.acc[slot];
            for c in placed {
                entry.faces.extend_from_slice(&c);
            }
            if let (Some(_), Some(uv)) = (texture, uv) {
                for i in order {
                    entry.uvs.extend_from_slice(&uv[i]);
                }
            }
        }
        if shown {
            if let Some(rep) = rep {
                let mut next_stack = stack.to_vec();
                next_stack.push(key.clone());
                self.emit(part_key, part.clone(), rep, m, own, group, depth + 1, &next_stack)?;
            }
        }
        for comp in &obj.components {
            let next = match &comp.path {
                None => part_key.to_string(),
                Some(p) => normal(p),
            };
            let target = match &comp.path {
                None => part.clone(),
                Some(_) => self.load(&next)?,
            };
            let mut next_stack = stack.to_vec();
            next_stack.push(key.clone());
            let placed = mul(&comp.matrix, &m);
            self.emit(&next, target, &comp.object_id, placed, own, group, depth + 1, &next_stack)?;
        }
        Ok(())
    }
}

/// A 3MF file's triangles as a MeshModel (read.ts's parse3mf). Err with the message read.ts throws.
pub fn parse_3mf(bytes: &[u8]) -> Result<Value, String> {
    let zip = unzip(bytes).map_err(|_| "not a 3MF file (it isn't a zip package)".to_string())?;
    let mut order: Vec<String> = Vec::new();
    let mut index: HashMap<String, usize> = HashMap::new();
    for (i, name) in zip.names().into_iter().enumerate() {
        let k = normal(name);
        if !index.contains_key(&k) {
            order.push(k.clone());
        }
        index.insert(k, i);
    }
    let files = PackageFiles { order, index };
    let root_name = find_root(&zip, &files)?;

    let mut em = Emitter {
        zip: &zip,
        files: &files,
        cache: HashMap::new(),
        grouped: false,
        warnings: Vec::new(),
        skipped: Vec::new(),
        textures: Vec::new(),
        texture_index: HashMap::new(),
        plain_corners: 0,
        sliced_drawn: 0,
        lattice_beams: 0,
        lattice_balls: 0,
        lattice_caps: 0,
        represented: 0,
        clipped_lattices: 0,
        beams_cut: 0,
        beams_dropped: 0,
        balls_dropped: 0,
        beams_short: 0,
        unclipped: Vec::new(),
        gradients: 0,
        tiled: 0,
        mixed: 0,
        acc: Vec::new(),
        acc_index: HashMap::new(),
        last: None,
    };
    let root_model = em.load(&root_name)?;
    // the extensions the file needs, by their prefixes: secure content can't be read, and the others are read in part
    let required: Vec<String> = js::split_ws(root_model.required.as_deref().unwrap_or(""))
        .into_iter()
        .filter(|x| !x.is_empty())
        .map(str::to_string)
        .collect();
    if required.iter().any(|r| r == "sc") {
        return Err("this 3MF file is secure content (encrypted parts), which isn't read".into());
    }
    let unit_name = root_model.unit.as_deref().unwrap_or("millimeter").to_lowercase();
    let mm = match unit_mm(&unit_name) {
        Some(v) => v,
        None => {
            em.warnings.push(format!(
                "the file's unit {} is not one 3MF names, so its sizes are taken as millimetres",
                root_model.unit.as_deref().unwrap_or("")
            ));
            1.0
        }
    };

    // the build's items; without any, the objects that no other object places
    let mut items: Vec<BuildItem> = root_model.build.clone();
    if items.is_empty() {
        let mut placed: HashSet<String> = HashSet::new();
        for id in &root_model.part.object_order {
            let o = &root_model.part.objects[root_model.part.object_index[id]];
            for c in &o.components {
                if c.path.is_none() {
                    placed.insert(c.object_id.clone());
                }
            }
        }
        items = root_model
            .part
            .object_order
            .iter()
            .filter(|id| !placed.contains(*id))
            .map(|id| BuildItem { object_id: id.clone(), matrix: IDENTITY, path: None, label: None })
            .collect();
    }
    em.grouped = items.len() > 1;

    for item in &items {
        let next = match &item.path {
            None => root_name.clone(),
            Some(p) => normal(p),
        };
        let part = em.load(&next)?;
        let obj_name = part.part.object_index.get(&item.object_id).and_then(|&i| part.part.objects[i].name.clone());
        let group = match &item.label {
            Some(l) => l.clone(),
            None => obj_name.unwrap_or_else(|| format!("Object {}", item.object_id)),
        };
        em.emit(&next, part, &item.object_id, item.matrix, None, &group, 0, &[])?;
    }

    let w = &mut em.warnings;
    if em.lattice_beams > 0 || em.lattice_balls > 0 {
        let lb = em.lattice_beams;
        let lc = em.lattice_caps;
        let lbl = em.lattice_balls;
        w.push(format!(
            "{} lattice {} drawn as six-sided struts{}{}",
            en(lb),
            if lb == 1 { "beam is" } else { "beams are" },
            if lc > 0 {
                format!(", {} {} capped with {}", en(lc), if lc == 1 { "end" } else { "ends" }, if lc == 1 { "a sphere or half sphere" } else { "spheres or half spheres" })
            } else {
                String::new()
            },
            if lbl > 0 { format!(", and {} {} as octahedra", en(lbl), if lbl == 1 { "ball" } else { "balls" }) } else { String::new() },
        ));
    }
    if em.beams_short > 0 {
        let bs = em.beams_short;
        w.push(format!("{} lattice {} shorter than the lattice's minlength and ignored", en(bs), if bs == 1 { "beam is" } else { "beams are" }));
    }
    if em.represented > 0 {
        let r = em.represented;
        w.push(format!(
            "{} {} drawn from {} representation {}, not from the beams",
            en(r),
            if r == 1 { "lattice is" } else { "lattices are" },
            if r == 1 { "its" } else { "their" },
            if r == 1 { "mesh" } else { "meshes" }
        ));
    }
    if em.clipped_lattices > 0 {
        let cl = em.clipped_lattices;
        w.push(format!(
            "{} {} clipped by {} clipping mesh: {} {} cut, {} {} and {} {} dropped",
            en(cl),
            if cl == 1 { "lattice is" } else { "lattices are" },
            if cl == 1 { "its" } else { "their" },
            en(em.beams_cut),
            if em.beams_cut == 1 { "beam" } else { "beams" },
            en(em.beams_dropped),
            if em.beams_dropped == 1 { "beam" } else { "beams" },
            en(em.balls_dropped),
            if em.balls_dropped == 1 { "ball" } else { "balls" }
        ));
    }
    for (reason, n) in em.unclipped.clone() {
        w.push(format!("{} {} drawn whole, not clipped: {}", en(n), if n == 1 { "lattice is" } else { "lattices are" }, reason));
    }
    if em.gradients > 0 {
        let g = em.gradients;
        w.push(format!(
            "{} {} colour across {} corners, drawn in the mean of the corners' colours",
            en(g),
            if g == 1 { "triangle changes" } else { "triangles change" },
            if g == 1 { "its" } else { "their" }
        ));
    }
    if em.acc.is_empty() {
        return Err(if em.beams_dropped > 0 || em.balls_dropped > 0 {
            "the clipping mesh drops every beam and ball of the lattices in this 3MF file, so nothing is left to draw".into()
        } else {
            "no meshes in this 3MF file".into()
        });
    }
    if em.mixed > 0 {
        let m = em.mixed;
        w.push(format!(
            "{} {} colours, which a part can't show, so {} drawn in the first",
            en(m),
            if m == 1 { "triangle mixes" } else { "triangles mix" },
            if m == 1 { "it is" } else { "they are" }
        ));
    }
    if em.tiled > 0 {
        let t = em.tiled;
        w.push(format!(
            "{} {} texture coordinates past the image's edge; the file's tile style is not read, so their tiling is not drawn",
            en(t),
            if t == 1 { "triangle has" } else { "triangles have" }
        ));
    }
    if em.sliced_drawn > 0 {
        let s = em.sliced_drawn;
        w.push(format!(
            "{} {} built from slices: drawn from {} own mesh, the slices are not read",
            en(s),
            if s == 1 { "object is" } else { "objects are" },
            if s == 1 { "its" } else { "their" }
        ));
    }
    for prefix in &required {
        let text = match prefix.as_str() {
            "b" => Some("the beam lattice extension (its beams are drawn as struts with their caps, and clipped by a closed clipping mesh)"),
            "s" => Some("the slice extension (a slice stack is drawn from its own mesh)"),
            "d" => Some("the displacement extension (its maps are not applied)"),
            _ => None,
        };
        if let Some(text) = text {
            w.push(format!("the file needs {text}"));
        }
    }
    if em.plain_corners > 0 {
        let p = em.plain_corners;
        w.push(format!("{} {} not read, so drawn plain", en(p), if p == 1 { "triangle's texture is" } else { "triangles' textures are" }));
    }

    // an object split into several colours names its parts "name 1", "name 2"…
    let key_of = |e: &Entry| format!("{}\u{1}{}", e.group.as_deref().unwrap_or(""), e.name);
    let mut per_name: HashMap<String, usize> = HashMap::new();
    for e in &em.acc {
        *per_name.entry(key_of(e)).or_insert(0) += 1;
    }
    let mut numbered: HashMap<String, usize> = HashMap::new();
    let mut parts: Vec<Value> = Vec::with_capacity(em.acc.len());
    for e in &em.acc {
        let k = key_of(e);
        let mut name = e.name.clone();
        if per_name.get(&k).copied().unwrap_or(0) > 1 {
            let n = numbered.get(&k).copied().unwrap_or(0) + 1;
            numbered.insert(k, n);
            name = format!("{} {}", e.name, n);
        }
        let (xyz, starts) = flat::runs(&e.faces, 9);
        let faces_n = starts.len();
        let mut out = Obj::new().set("name", name).set("xyz", Value::F64s(xyz)).set("starts", Value::U32s(starts));
        if let Some(g) = &e.group {
            out = out.set("group", g.as_str());
        }
        if let Some(t) = e.texture {
            out = out.set("texture", t as f64);
            let (uvs, uv_starts) = flat::runs(&e.uvs, 6);
            let follows = uv_starts.len() == faces_n;
            out = out.set("uvs", Value::F64s(uvs)).set_opt("uvStarts", (!follows).then(|| Value::U32s(uv_starts)));
        } else if let Some(c) = e.colour {
            out = out.set("color", Obj::new().set("r", c.r / 255.0).set("g", c.g / 255.0).set("b", c.b / 255.0));
            if c.a < 255.0 {
                out = out.set("opacity", c.a / 255.0);
            }
        }
        parts.push(out.into());
    }
    let mut skipped = Obj::new();
    for (kind, n) in &em.skipped {
        skipped = skipped.set(kind, *n);
    }
    let mut out = Obj::new()
        .set("parts", Value::Arr(parts))
        .set("skipped", skipped)
        .set("frame", Obj::new().set("mm", mm).set("yUp", false));
    if !em.textures.is_empty() {
        let textures: Vec<Value> = em
            .textures
            .iter()
            .map(|t| Obj::new().set("name", t.name.as_str()).set("image", Value::Bytes(t.image.clone())).set("mime", t.mime).set("size", 1.0).into())
            .collect();
        out = out.set("textures", Value::Arr(textures));
    }
    if !em.warnings.is_empty() {
        out = out.set("warnings", Value::from(em.warnings.clone()));
    }
    Ok(out.into())
}
