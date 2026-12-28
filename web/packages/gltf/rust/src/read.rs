//! read.ts's parseGltf in Rust, step for step: a .glb or a .gltf (its buffers as data: URIs, from the GLB's BIN chunk, or
//! from the files given beside it), its scene's meshes placed by their nodes into a tree of parts and symbols, with
//! materials, textures, vertex colours, lines and points (point primitives as point clouds), lights, cameras,
//! meshopt-compressed buffers and quantised attributes. The steps, their order and their error messages are read.ts's, so the model, the skipped counts and the
//! warnings are the same. The shape check (GLTF_SHAPE and fit, read.ts's GLTF_SHAPE and fit) comes first.

use crate::jsx::{base_lower, data_uri_payload, decode_uri_component, is, lossy, to_value, u};
use crate::meshopt;
use rodeo_codecs::picture::image_mime;
use rodeo_format::json::{self, J};
use rodeo_format::{js, Obj, Value};
use std::borrow::Cow;
use std::collections::{HashMap, HashSet};
use std::rc::Rc;

/// A failed read: an Error (its message is the thrown one) or an Unreadable primitive or accessor, counted under its kind.
pub enum Fail {
    Unreadable(String),
    Error(String),
}
type R<T> = Result<T, Fail>;

impl From<String> for Fail {
    fn from(s: String) -> Fail {
        Fail::Error(s)
    }
}

fn err<T>(s: impl Into<String>) -> R<T> {
    Err(Fail::Error(s.into()))
}

fn unreadable<T>(kind: impl Into<String>) -> R<T> {
    Err(Fail::Unreadable(kind.into()))
}

const GLB_MAGIC: u32 = 0x46546c67;
const CHUNK_JSON: u32 = 0x4e4f534a;
const CHUNK_BIN: u32 = 0x004e4942;
const POINTS: f64 = 0.0;
const LINES: f64 = 1.0;
const LINE_LOOP: f64 = 2.0;
const TRIANGLES: f64 = 4.0;
const TRIANGLE_STRIP: f64 = 5.0;
const TRIANGLE_FAN: f64 = 6.0;
/// the most values an accessor with no buffer view may have: it is all zeros, so nothing in its bytes bounds it
const MAX_ZERO_VALUES: f64 = 16_777_216.0;
/// the most colours one primitive's vertex colours (COLOR_0) may have before they are not split (the Blender rule)
const MAX_VERTEX_COLOURS: usize = 64;
/// glTF's sampler wrap for repeat (the one wrap that is kept as it is)
const REPEAT: f64 = 10497.0;
/// deepest node nesting followed
const MAX_DEPTH: usize = 64;
/// the most nodes one walk of the tree places or counts (read.ts's MAX_NODE_VISITS): a cycle or shared children are cut here
const MAX_NODE_VISITS: usize = 1 << 22;
/// the extensions a file may require and this reader applies or ignores; any other required one is refused
const ACCEPTED_REQUIRED: [&str; 4] = ["KHR_mesh_quantization", "EXT_mesh_gpu_instancing", "EXT_meshopt_compression", "KHR_meshopt_compression"];
/// those that change how a surface looks or moves, never its shape: read or left out, but no reason to refuse the file
const LOOKS_ONLY: [&str; 9] = ["KHR_materials_", "KHR_texture_", "KHR_technique", "KHR_animation", "KHR_lights_", "KHR_xmp", "EXT_texture_", "EXT_lights_", "MSFT_texture_"];
/// the meshopt compression a buffer view may carry
const MESHOPT: [&str; 2] = ["EXT_meshopt_compression", "KHR_meshopt_compression"];
/// the image types a texture comes in with
const IMAGE_MIMES: [&str; 5] = ["image/png", "image/jpeg", "image/webp", "image/gif", "image/bmp"];
const IDENTITY: [f64; 16] = [1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0];

// ---- the shape of the JSON the reader reads (read.ts's GLTF_SHAPE, and fit) ----

enum Sh {
    Num,
    Int,
    Nat,
    Str,
    Bool,
    Any,
    Obj(&'static [(&'static str, Sh)]),
    List(&'static Sh),
    Map(&'static Sh),
    Req(&'static Sh),
}

const NUM_LIST: Sh = Sh::List(&Sh::Num);
const TEXTURE_INFO: Sh = Sh::Obj(&[
    ("index", Sh::Int),
    ("texCoord", Sh::Int),
    ("extensions", Sh::Obj(&[("KHR_texture_transform", Sh::Obj(&[("offset", NUM_LIST), ("rotation", Sh::Num), ("scale", NUM_LIST), ("texCoord", Sh::Int)]))])),
]);
const MESHOPT_VIEW: Sh = Sh::Obj(&[
    ("buffer", Sh::Int),
    ("byteOffset", Sh::Nat),
    ("byteLength", Sh::Nat),
    ("byteStride", Sh::Nat),
    ("count", Sh::Nat),
    ("mode", Sh::Str),
    ("filter", Sh::Str),
    ("fallback", Sh::Any),
]);
const NODE: Sh = Sh::Obj(&[
    ("name", Sh::Str),
    ("mesh", Sh::Int),
    ("weights", NUM_LIST),
    ("camera", Sh::Int),
    ("children", Sh::List(&Sh::Int)),
    ("matrix", NUM_LIST),
    ("translation", NUM_LIST),
    ("rotation", NUM_LIST),
    ("scale", NUM_LIST),
    ("extras", Sh::Any),
    ("extensions", Sh::Obj(&[("EXT_mesh_gpu_instancing", Sh::Obj(&[("attributes", Sh::Map(&Sh::Int))])), ("KHR_lights_punctual", Sh::Obj(&[("light", Sh::Int)]))])),
]);
const PRIMITIVE: Sh = Sh::Obj(&[
    ("attributes", Sh::Map(&Sh::Int)),
    ("targets", Sh::List(&Sh::Obj(&[("POSITION", Sh::Int)]))),
    ("indices", Sh::Int),
    ("mode", Sh::Any),
    ("material", Sh::Int),
    ("extensions", Sh::Obj(&[])),
]);
const MESH: Sh = Sh::Obj(&[("name", Sh::Str), ("extras", Sh::Any), ("weights", NUM_LIST), ("primitives", Sh::List(&PRIMITIVE))]);
const CAMERA: Sh = Sh::Obj(&[
    ("name", Sh::Str),
    ("type", Sh::Str),
    ("perspective", Sh::Obj(&[("yfov", Sh::Num), ("aspectRatio", Sh::Num), ("znear", Sh::Num)])),
    ("orthographic", Sh::Obj(&[("xmag", Sh::Num), ("ymag", Sh::Num), ("znear", Sh::Num)])),
]);
const ACCESSOR: Sh = Sh::Obj(&[
    ("bufferView", Sh::Int),
    ("byteOffset", Sh::Nat),
    ("componentType", Sh::Int),
    ("normalized", Sh::Bool),
    ("count", Sh::Req(&Sh::Nat)),
    ("type", Sh::Str),
    (
        "sparse",
        Sh::Obj(&[
            ("count", Sh::Req(&Sh::Nat)),
            ("indices", Sh::Req(&Sh::Obj(&[("bufferView", Sh::Int), ("byteOffset", Sh::Nat), ("componentType", Sh::Int)]))),
            ("values", Sh::Req(&Sh::Obj(&[("bufferView", Sh::Int), ("byteOffset", Sh::Nat)]))),
        ]),
    ),
]);
const BUFFER_VIEW: Sh = Sh::Obj(&[
    ("buffer", Sh::Int),
    ("byteOffset", Sh::Nat),
    ("byteLength", Sh::Nat),
    ("byteStride", Sh::Nat),
    ("extensions", Sh::Obj(&[("EXT_meshopt_compression", MESHOPT_VIEW), ("KHR_meshopt_compression", MESHOPT_VIEW)])),
]);
const MATERIAL: Sh = Sh::Obj(&[
    ("name", Sh::Str),
    ("alphaMode", Sh::Str),
    ("alphaCutoff", Sh::Num),
    ("pbrMetallicRoughness", Sh::Obj(&[("baseColorFactor", NUM_LIST), ("baseColorTexture", TEXTURE_INFO)])),
    ("extensions", Sh::Obj(&[("KHR_materials_pbrSpecularGlossiness", Sh::Obj(&[("diffuseFactor", NUM_LIST), ("diffuseTexture", TEXTURE_INFO)]))])),
]);
const LIGHT: Sh = Sh::Obj(&[
    ("name", Sh::Str),
    ("type", Sh::Str),
    ("color", NUM_LIST),
    ("intensity", Sh::Num),
    ("spot", Sh::Obj(&[("innerConeAngle", Sh::Num), ("outerConeAngle", Sh::Num)])),
]);
const GLTF_SHAPE: Sh = Sh::Obj(&[
    ("asset", Sh::Req(&Sh::Obj(&[("version", Sh::Str)]))),
    ("scene", Sh::Int),
    ("scenes", Sh::List(&Sh::Obj(&[("nodes", Sh::List(&Sh::Int))]))),
    ("nodes", Sh::List(&NODE)),
    ("meshes", Sh::List(&MESH)),
    ("skins", Sh::List(&Sh::Any)),
    ("animations", Sh::List(&Sh::Any)),
    ("samplers", Sh::List(&Sh::Obj(&[("wrapS", Sh::Int), ("wrapT", Sh::Int)]))),
    ("cameras", Sh::List(&CAMERA)),
    ("accessors", Sh::List(&ACCESSOR)),
    ("bufferViews", Sh::List(&BUFFER_VIEW)),
    ("buffers", Sh::List(&Sh::Obj(&[("uri", Sh::Str), ("extensions", Sh::Obj(&[]))]))),
    ("materials", Sh::List(&MATERIAL)),
    ("textures", Sh::List(&Sh::Obj(&[("name", Sh::Str), ("source", Sh::Int), ("sampler", Sh::Int), ("extensions", Sh::Obj(&[("EXT_texture_webp", Sh::Obj(&[("source", Sh::Int)]))]))]))),
    ("images", Sh::List(&Sh::Obj(&[("name", Sh::Str), ("uri", Sh::Str), ("mimeType", Sh::Str), ("bufferView", Sh::Int)]))),
    ("extensionsRequired", Sh::List(&Sh::Str)),
    ("extensions", Sh::Obj(&[("KHR_lights_punctual", Sh::Obj(&[("lights", Sh::List(&LIGHT))]))])),
]);

/// A step of the path to the field being fitted, for a refusal's message (read.ts's fitPath).
enum Seg {
    Name(&'static str),
    Key(Vec<u16>),
    At(usize),
}

/// read.ts's fitPathText
fn path_text(path: &[Seg]) -> String {
    let mut s = String::new();
    for p in path {
        match p {
            Seg::At(i) => {
                s.push('[');
                s.push_str(&i.to_string());
                s.push(']');
            }
            Seg::Name(k) => {
                if !s.is_empty() {
                    s.push('.');
                }
                s.push_str(k);
            }
            Seg::Key(k) => {
                if !s.is_empty() {
                    s.push('.');
                }
                s.push_str(&lossy(k));
            }
        }
    }
    s
}

/// read.ts's fit: within `v`, a field or map entry that doesn't fit its shape is removed, as if the file had left it out, and a
/// list with an element that doesn't fit is removed whole; a required field that is missing or doesn't fit refuses the file.
/// Returns what is wrong with `v` itself ("" when it fits), for its parent to remove it.
fn fit(v: &mut J, s: &Sh, path: &mut Vec<Seg>) -> Result<&'static str, String> {
    Ok(match s {
        Sh::Req(of) => {
            let wrong = fit(v, of, path)?;
            if !wrong.is_empty() {
                return Err(format!("the glTF's {} {wrong}", path_text(path)));
            }
            ""
        }
        Sh::Any => "",
        Sh::Num => {
            if matches!(v, J::Num(_)) {
                ""
            } else {
                "is not a number"
            }
        }
        Sh::Int => {
            if matches!(v, J::Num(n) if is_int(*n)) {
                ""
            } else {
                "is not a whole number"
            }
        }
        Sh::Nat => {
            if matches!(v, J::Num(n) if is_int(*n) && *n >= 0.0) {
                ""
            } else {
                "is not a whole number of 0 or more"
            }
        }
        Sh::Str => {
            if matches!(v, J::Str(_)) {
                ""
            } else {
                "is not text"
            }
        }
        Sh::Bool => {
            if matches!(v, J::Bool(_)) {
                ""
            } else {
                "is not true or false"
            }
        }
        Sh::Obj(fields) => {
            let J::Obj(entries) = v else { return Ok("is not an object") };
            for (k, of) in fields.iter() {
                path.push(Seg::Name(k));
                match entries.iter().position(|(key, _)| is(key, k)) {
                    None => {
                        if let Sh::Req(_) = of {
                            return Err(format!("the glTF's {} is missing", path_text(path)));
                        }
                    }
                    Some(i) => {
                        if !fit(&mut entries[i].1, of, path)?.is_empty() {
                            entries.remove(i);
                        }
                    }
                }
                path.pop();
            }
            ""
        }
        Sh::Map(of) => {
            let J::Obj(entries) = v else { return Ok("is not an object") };
            let mut i = 0;
            while i < entries.len() {
                path.push(Seg::Key(entries[i].0.clone()));
                let wrong = fit(&mut entries[i].1, of, path)?;
                path.pop();
                if wrong.is_empty() {
                    i += 1;
                } else {
                    entries.remove(i);
                }
            }
            ""
        }
        Sh::List(of) => {
            let J::Arr(items) = v else { return Ok("is not a list") };
            for (i, x) in items.iter_mut().enumerate() {
                path.push(Seg::At(i));
                let wrong = fit(x, of, path)?;
                path.pop();
                if !wrong.is_empty() {
                    return Ok("has an element that doesn't fit");
                }
            }
            ""
        }
    })
}

// ---- JSON access (after the shape check, each field has the type the reader reads) ----

fn get<'a>(o: &'a J, key: &str) -> Option<&'a J> {
    match o {
        J::Obj(e) => e.iter().find(|(k, _)| is(k, key)).map(|(_, v)| v),
        _ => None,
    }
}

fn get_opt<'a>(o: Option<&'a J>, key: &str) -> Option<&'a J> {
    o.and_then(|x| get(x, key))
}

fn num(v: Option<&J>) -> Option<f64> {
    match v {
        Some(J::Num(n)) => Some(*n),
        _ => None,
    }
}

fn text<'a>(v: Option<&'a J>) -> Option<&'a [u16]> {
    match v {
        Some(J::Str(s)) => Some(s),
        _ => None,
    }
}

fn list<'a>(v: Option<&'a J>) -> Option<&'a [J]> {
    match v {
        Some(J::Arr(a)) => Some(a),
        _ => None,
    }
}

/// a list of numbers (NaN where an element is not one: the shape check has made them numbers)
fn nums(v: Option<&J>) -> Option<Vec<f64>> {
    list(v).map(|a| a.iter().map(|x| num(Some(x)).unwrap_or(f64::NAN)).collect())
}

/// `list[n]` for a number n that may be undefined (read.ts's `json.x?.[n]`)
fn item<'a>(l: Option<&'a [J]>, n: Option<f64>) -> Option<&'a J> {
    let (l, n) = (l?, n?);
    js::index_of(n, l.len()).map(|i| &l[i])
}

fn is_str(v: Option<&[u16]>, s: &str) -> bool {
    v.is_some_and(|x| is(x, s))
}

/// a JavaScript truthy value (undefined, null, false, 0, NaN and "" are not)
fn truthy(v: Option<&J>) -> bool {
    match v {
        None | Some(J::Null) => false,
        Some(J::Bool(b)) => *b,
        Some(J::Num(n)) => *n != 0.0 && !n.is_nan(),
        Some(J::Str(s)) => !s.is_empty(),
        Some(_) => true,
    }
}

/// `v[k]` of a number array, NaN past its end (a JavaScript undefined in arithmetic)
fn el(v: &[f64], k: usize) -> f64 {
    v.get(k).copied().unwrap_or(f64::NAN)
}

/// `v[k]` of a number array at a number index (NaN when the index is not one of its elements)
fn arr_at(v: &[f64], k: f64) -> f64 {
    js::index_of(k, v.len()).map(|i| v[i]).unwrap_or(f64::NAN)
}

fn is_int(n: f64) -> bool {
    n.is_finite() && n.fract() == 0.0
}

/// a number's bits for a map key, with -0 read as 0 (as JavaScript's string keys read them)
fn key(x: f64) -> u64 {
    (if x == 0.0 { 0.0 } else { x }).to_bits()
}

fn cat(parts: &[&[u16]]) -> Vec<u16> {
    let mut out = Vec::new();
    for p in parts {
        out.extend_from_slice(p);
    }
    out
}

/// The JSON value as a Value (object keys lossy where a key has an unpaired surrogate).
fn j_value(j: &J) -> Value {
    match j {
        J::Null => Value::Null,
        J::Bool(b) => Value::Bool(*b),
        J::Num(n) => Value::Num(*n),
        J::Str(s) => to_value(s),
        J::Arr(items) => Value::Arr(items.iter().map(j_value).collect()),
        J::Obj(entries) => Value::Obj(entries.iter().map(|(k, v)| (lossy(k).into(), j_value(v))).collect()),
    }
}

// ---- the parts the model is made of ----

#[derive(Clone, Copy, PartialEq, Debug)]
pub struct Rgb {
    pub r: f64,
    pub g: f64,
    pub b: f64,
}

impl Rgb {
    fn value(self) -> Value {
        Obj::new().set("r", self.r).set("g", self.g).set("b", self.b).into()
    }
    fn bits(self) -> (u64, u64, u64) {
        (key(self.r), key(self.g), key(self.b))
    }
}

/// A part of the model: the faces of one colour, texture, opacity and material, held flat. `xyz` has each face's three
/// corners' x, y, z (nine numbers a triangle), one face after another; `uvs`, when the part is textured, has each corner's
/// (u, v), six a face. Face i is xyz[9 i .. 9 i + 9], so its starts are every nine numbers.
#[derive(Clone)]
pub struct Part {
    pub name: Vec<u16>,
    pub xyz: Vec<f64>,
    pub color: Option<Rgb>,
    pub opacity: Option<f64>,
    pub texture: Option<usize>,
    pub uvs: Option<Vec<f64>>,
    pub extras: Option<Rc<Value>>,
}

impl Part {
    /// The part as the answer gives it: `flat` gives xyz and starts (typed arrays, what TypeScript's flatPart makes), else
    /// the faces one number list each (the shape 3dtiles and gdtf read through parse_gltf).
    fn value(&self, flat: bool) -> Value {
        let mut o = Obj::new().set("name", to_value(&self.name));
        if flat {
            let starts: Vec<u32> = (0..=self.xyz.len() / 9).map(|i| (i * 9) as u32).collect();
            o = o.set("xyz", Value::F64s(self.xyz.clone())).set("starts", Value::U32s(starts));
        } else {
            o = o.set("faces", Value::Arr(self.xyz.chunks_exact(9).map(|f| Value::Nums(f.to_vec())).collect()));
        }
        let uvs = self.uvs.as_ref().map(|list| if flat { Value::F64s(list.clone()) } else { Value::Arr(list.chunks_exact(6).map(|f| Value::Nums(f.to_vec())).collect()) });
        o.set_opt("color", self.color.map(|c| c.value()))
            .set_opt("opacity", self.opacity)
            .set_opt("texture", self.texture.map(|t| t as f64))
            .set_opt("uvs", uvs)
            .set_opt("extras", self.extras.as_ref().map(|e| (**e).clone()))
            .into()
    }
}

#[derive(Clone)]
struct Texture {
    name: Vec<u16>,
    image: Vec<u8>,
    mime: &'static str,
    /// a texture a MASK or BLEND material cuts out: Some(its cutoff, None for a BLEND material's)
    cutout: Option<Option<f64>>,
}

impl Texture {
    fn value(&self) -> Value {
        let mut o = Obj::new().set("name", to_value(&self.name)).set("image", Value::Bytes(self.image.clone())).set("mime", self.mime).set("size", 1.0);
        if let Some(cutoff) = self.cutout {
            o = o.set("cutout", true).set_opt("cutoff", cutoff);
        }
        o.into()
    }
}

struct Light {
    kind: &'static str,
    brightness: f64,
    at: [f64; 3],
    direction: Option<[f64; 3]>,
    color: Rgb,
    /// a spot's outer cone (spread) and inner cone (beam)
    spot: Option<(f64, f64)>,
    name: Option<Vec<u16>>,
}

impl Light {
    fn value(&self) -> Value {
        Obj::new()
            .set("kind", self.kind)
            .set("on", true)
            .set("brightness", self.brightness)
            .set("at", Value::Nums(self.at.to_vec()))
            .set_opt("direction", self.direction.map(|d| Value::Nums(d.to_vec())))
            .set("color", self.color.value())
            .set_opt("spread", self.spot.map(|s| s.0))
            .set_opt("beam", self.spot.map(|s| s.1))
            .set_opt("name", self.name.as_ref().map(|n| to_value(n)))
            .into()
    }

    /// the light in the tree's frame: its position and direction turned to z up
    fn turned(&self) -> Light {
        Light {
            kind: self.kind,
            brightness: self.brightness,
            at: turn3(self.at),
            direction: self.direction.map(turn3),
            color: self.color,
            spot: self.spot,
            name: self.name.clone(),
        }
    }
}

struct View {
    name: Vec<u16>,
    perspective: bool,
    location: [f64; 3],
    direction: [f64; 3],
    up: [f64; 3],
    right: [f64; 3],
    /// left, right, bottom, top, near
    frustum: [f64; 5],
}

impl View {
    fn value(&self) -> Value {
        let f = self.frustum;
        let frustum = Obj::new().set("left", f[0]).set("right", f[1]).set("bottom", f[2]).set("top", f[3]).set("near", f[4]);
        Obj::new()
            .set("name", to_value(&self.name))
            .set("projection", if self.perspective { "perspective" } else { "parallel" })
            .set("location", Value::Nums(self.location.to_vec()))
            .set("direction", Value::Nums(self.direction.to_vec()))
            .set("up", Value::Nums(self.up.to_vec()))
            .set("right", Value::Nums(self.right.to_vec()))
            .set("frustum", frustum)
            .set("target", Value::Null)
            .into()
    }
}

struct Line {
    points: Vec<f64>,
    closed: bool,
    tag: Vec<u16>,
}

/// read.ts's MeshCloud: a point primitive at one placement, z up, its colours as sRGB bytes
struct Cloud {
    name: Vec<u16>,
    tag: Vec<u16>,
    xyz: Vec<f64>,
    rgb: Option<Vec<u8>>,
}

struct Symbol {
    name: Vec<u16>,
    parts: Vec<Part>,
}

struct Instance {
    symbol: usize,
    matrix: [f64; 12],
    name: Option<Vec<u16>>,
}

/// A primitive's geometry: its positions (with morph targets), indices, texture coordinates and vertex colours
struct Geo {
    p: Vec<f64>,
    idx: Vec<f64>,
    uv: Option<Vec<f64>>,
    vc: Option<Vec<f64>>,
    vc_size: usize,
}

/// What a mesh is drawn at: the symbol's own frame (identity), or a node's world matrix (and its instances)
#[derive(Clone, Copy)]
enum Placing<'a> {
    Identity,
    Node(&'a J, [f64; 16]),
}

/// A key of a part within one drawMesh call: its colour, texture, opacity and material index
type PartKey = (Option<(u64, u64, u64)>, Option<usize>, Option<u64>, Option<u64>);

/// What the faces of one primitive share, for the parts they go in
struct PartCtx {
    name: Vec<u16>,
    material_colour: Option<Rgb>,
    texture: Option<usize>,
    opacity: Option<f64>,
    mat_index: Option<f64>,
    extras: Option<Rc<Value>>,
}

#[derive(Clone)]
enum PropVal {
    Num(f64),
    Bool(bool),
    Text(Vec<u16>),
}

/// an Object Info property (name, kind and value), as read.ts's jsonProps makes it
#[derive(Clone)]
struct Prop {
    name: Vec<u16>,
    val: PropVal,
}

impl Prop {
    fn value(&self) -> Value {
        let (kind, v) = match &self.val {
            PropVal::Num(n) => ("number", Value::Num(*n)),
            PropVal::Bool(b) => ("boolean", Value::Bool(*b)),
            PropVal::Text(t) => ("text", to_value(t)),
        };
        Obj::new().set("name", to_value(&self.name)).set("kind", kind).set("value", v).into()
    }
}

/// read.ts's jsonProps: a JSON value as Object Info properties
fn json_props(v: Option<&J>, path: &[u16], out: &mut Vec<Prop>) {
    let name = if path.is_empty() { u("value") } else { path.to_vec() };
    let Some(v) = v else { return };
    match v {
        J::Null => {}
        J::Arr(items) => {
            let plain = items.iter().all(|x| matches!(x, J::Num(_) | J::Str(_) | J::Bool(_)));
            let value: Vec<u16> = if plain {
                let mut joined: Vec<u16> = Vec::new();
                for (i, x) in items.iter().enumerate() {
                    if i > 0 {
                        joined.extend(u(", "));
                    }
                    match x {
                        J::Num(n) => joined.extend(u(&js::num_to_string(*n))),
                        J::Str(s) => joined.extend_from_slice(s),
                        J::Bool(b) => joined.extend(u(if *b { "true" } else { "false" })),
                        _ => {}
                    }
                }
                joined
            } else {
                let mut out_text: Vec<u16> = Vec::new();
                json::stringify(v, &mut out_text);
                out_text
            };
            out.push(Prop { name, val: PropVal::Text(value) });
        }
        J::Obj(entries) => {
            for (k, x) in entries {
                let child = if path.is_empty() { k.clone() } else { cat(&[path, &u("."), k]) };
                json_props(Some(x), &child, out);
            }
        }
        J::Num(n) => {
            if n.is_finite() {
                out.push(Prop { name, val: PropVal::Num(*n) });
            }
        }
        J::Bool(b) => out.push(Prop { name, val: PropVal::Bool(*b) }),
        J::Str(s) => out.push(Prop { name, val: PropVal::Text(s.clone()) }),
    }
}

// ---- the arithmetic ----

fn clamp01(v: f64) -> f64 {
    if v.is_finite() {
        js::min(1.0, js::max(0.0, v))
    } else {
        0.0
    }
}

/// A linear light value as sRGB, 0 to 1.
fn srgb(v: f64) -> f64 {
    let c = clamp01(v);
    if c <= 0.0031308 {
        12.92 * c
    } else {
        1.055 * js::pow(c, 1.0 / 2.4) - 0.055
    }
}

/// A sRGB channel quantised to 32 levels, as the Blender colour attribute is (0 to 1).
fn quantise(v: f64) -> f64 {
    js::round(clamp01(v) * 31.0) / 31.0
}

/// read.ts's localMatrix from a node's translation, rotation and scale (each a list that may be short: its missing parts are NaN,
/// as a JavaScript destructuring of it gives undefined), column-major
fn local_trs(t: Option<&[f64]>, r: Option<&[f64]>, s: Option<&[f64]>) -> [f64; 16] {
    let (tx, ty, tz) = match t {
        Some(v) => (el(v, 0), el(v, 1), el(v, 2)),
        None => (0.0, 0.0, 0.0),
    };
    let (x, y, z, w) = match r {
        Some(v) => (el(v, 0), el(v, 1), el(v, 2), el(v, 3)),
        None => (0.0, 0.0, 0.0, 1.0),
    };
    let (sx, sy, sz) = match s {
        Some(v) => (el(v, 0), el(v, 1), el(v, 2)),
        None => (1.0, 1.0, 1.0),
    };
    [
        (1.0 - 2.0 * (y * y + z * z)) * sx,
        2.0 * (x * y + z * w) * sx,
        2.0 * (x * z - y * w) * sx,
        0.0,
        2.0 * (x * y - z * w) * sy,
        (1.0 - 2.0 * (x * x + z * z)) * sy,
        2.0 * (y * z + x * w) * sy,
        0.0,
        2.0 * (x * z + y * w) * sz,
        2.0 * (y * z - x * w) * sz,
        (1.0 - 2.0 * (x * x + y * y)) * sz,
        0.0,
        tx,
        ty,
        tz,
        1.0,
    ]
}

/// read.ts's localMatrix of a node: its matrix when it has one of 16 finite numbers, else its translation, rotation and scale
fn local_matrix(n: &J) -> [f64; 16] {
    if let Some(m) = nums(get(n, "matrix")) {
        if m.len() == 16 && m.iter().all(|x| x.is_finite()) {
            let mut out = [0.0; 16];
            out.copy_from_slice(&m);
            return out;
        }
    }
    let t = nums(get(n, "translation"));
    let r = nums(get(n, "rotation"));
    let s = nums(get(n, "scale"));
    local_trs(t.as_deref(), r.as_deref(), s.as_deref())
}

/// a · b, both column-major 4 × 4
fn multiply(a: &[f64; 16], b: &[f64; 16]) -> [f64; 16] {
    let mut out = [0.0; 16];
    for c in 0..4 {
        for r in 0..4 {
            out[4 * c + r] = a[r] * b[4 * c] + a[4 + r] * b[4 * c + 1] + a[8 + r] * b[4 * c + 2] + a[12 + r] * b[4 * c + 3];
        }
    }
    out
}

/// the determinant of the 3 × 3 part
fn determinant(m: &[f64; 16]) -> f64 {
    m[0] * (m[5] * m[10] - m[9] * m[6]) - m[4] * (m[1] * m[10] - m[9] * m[2]) + m[8] * (m[1] * m[6] - m[5] * m[2])
}

/// A glTF point (x, y, z), y up, as a tree's (x, -z, y), z up
fn turn3(v: [f64; 3]) -> [f64; 3] {
    [v[0], -v[2], v[1]]
}

fn turn9(f: [f64; 9]) -> [f64; 9] {
    let a = turn3([f[0], f[1], f[2]]);
    let b = turn3([f[3], f[4], f[5]]);
    let c = turn3([f[6], f[7], f[8]]);
    [a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]]
}

/// turn9 over every face of a flat xyz list, in place.
fn turn_in_place(xyz: &mut [f64]) {
    for c in xyz.chunks_exact_mut(9) {
        let t = turn9(c.try_into().unwrap());
        c.copy_from_slice(&t);
    }
}

/// read.ts's turnPoints over a list of points (three numbers each)
fn turn_points(q: &[f64]) -> Vec<f64> {
    let mut out = q.to_vec();
    let mut i = 0;
    while i + 2 < q.len() {
        out[i] = q[i];
        out[i + 1] = -q[i + 2];
        out[i + 2] = q[i + 1];
        i += 3;
    }
    out
}

/// A placement's column-major world matrix (metres, y up) as a tree instance's 12 numbers in the tree's frame (metres, z up):
/// the images of x, y and z, then the origin.
fn tree_matrix(m: &[f64; 16]) -> [f64; 12] {
    let c0 = turn3([m[0], m[1], m[2]]);
    let c1 = turn3([m[8], m[9], m[10]]);
    let c1 = [-c1[0], -c1[1], -c1[2]];
    let c2 = turn3([m[4], m[5], m[6]]);
    let t = turn3([m[12], m[13], m[14]]);
    [c0[0], c0[1], c0[2], c1[0], c1[1], c1[2], c2[0], c2[1], c2[2], t[0], t[1], t[2]]
}

/// A corner of a primitive, `i`th of `p` (x, y, z triples), at a placement's matrix `w` (column-major).
fn world_at(w: &[f64; 16], p: &[f64], i: f64) -> [f64; 3] {
    let x = arr_at(p, 3.0 * i);
    let y = arr_at(p, 3.0 * i + 1.0);
    let z = arr_at(p, 3.0 * i + 2.0);
    [w[0] * x + w[4] * y + w[8] * z + w[12], w[1] * x + w[5] * y + w[9] * z + w[13], w[2] * x + w[6] * y + w[10] * z + w[14]]
}

/// one component at `at` of a buffer, as a number: a normalised integer is scaled to 0..1 (unsigned) or -1..1 (signed)
fn component(b: &[u8], at: usize, ct: f64, normalized: bool) -> f64 {
    fn le<const N: usize>(b: &[u8], at: usize) -> [u8; N] {
        let mut out = [0u8; N];
        if let Some(s) = b.get(at..at + N) {
            out.copy_from_slice(s);
        }
        out
    }
    if ct == 5126.0 {
        return f32::from_le_bytes(le::<4>(b, at)) as f64;
    }
    let v: f64 = if ct == 5125.0 {
        u32::from_le_bytes(le::<4>(b, at)) as f64
    } else if ct == 5123.0 {
        u16::from_le_bytes(le::<2>(b, at)) as f64
    } else if ct == 5121.0 {
        b.get(at).copied().unwrap_or(0) as f64
    } else if ct == 5122.0 {
        i16::from_le_bytes(le::<2>(b, at)) as f64
    } else {
        (b.get(at).copied().unwrap_or(0) as i8) as f64
    };
    if !normalized {
        return v;
    }
    if ct == 5121.0 {
        v / 255.0
    } else if ct == 5123.0 {
        v / 65535.0
    } else if ct == 5125.0 {
        v / 4294967295.0
    } else if ct == 5120.0 {
        js::max(v / 127.0, -1.0)
    } else {
        js::max(v / 32767.0, -1.0)
    }
}

/// read.ts's dataUri: the bytes of a base64 data: URI, None when the URI is no such one; a refused base64 is an error
fn data_uri_bytes(uri: &[u16]) -> R<Option<Vec<u8>>> {
    let Some(payload) = data_uri_payload(uri) else { return Ok(None) };
    match crate::jsx::atob_bytes(payload) {
        Some(b) => Ok(Some(b)),
        None => err("a data: URI's base64 is not valid"),
    }
}

/// the type a data: URI names: the text after "data:" up to its first ";" or "," (None when it names none)
fn data_type(uri: &[u16]) -> Option<Vec<u16>> {
    if !uri.starts_with(&u("data:")) {
        return None;
    }
    let rest = &uri[5..];
    let end = rest.iter().position(|&c| c == b';' as u16 || c == b',' as u16).unwrap_or(rest.len());
    if end == 0 {
        None
    } else {
        Some(rest[..end].to_vec())
    }
}

/// read.ts's punctualLight: a KHR_lights_punctual light, placed by `m` (its node's frame, metres, y up). A point light's rotation
/// does not matter; a spot and a directional light shine along the node's -z. None when the type is none of the three.
#[allow(clippy::too_many_arguments)]
fn punctual_light(kind_text: Option<&[u16]>, color: Option<Vec<f64>>, intensity: Option<f64>, spot_outer: Option<f64>, spot_inner: Option<f64>, m: &[f64; 16], name: Option<Vec<u16>>) -> Option<Light> {
    let kind: &'static str = if is_str(kind_text, "point") {
        "point"
    } else if is_str(kind_text, "spot") {
        "spot"
    } else if is_str(kind_text, "directional") {
        "directional"
    } else {
        return None;
    };
    let c: [f64; 3] = match color {
        Some(c) if c.len() >= 3 && c[..3].iter().all(|x| x.is_finite()) => [c[0], c[1], c[2]],
        _ => [1.0, 1.0, 1.0],
    };
    let intensity = intensity.unwrap_or(1.0);
    // the node's -z axis in the frame: minus its third column (elements 8, 9, 10), not scaled
    let col = [m[8], m[9], m[10]];
    let len = js::hypot3(col[0], col[1], col[2]);
    let outer = spot_outer.unwrap_or(std::f64::consts::FRAC_PI_4);
    let inner = js::min(spot_inner.unwrap_or(0.0), outer);
    let direction = if kind != "point" && len > 0.0 { Some([-col[0] / len, -col[1] / len, -col[2] / len]) } else { None };
    Some(Light {
        kind,
        brightness: if intensity > 0.0 && intensity <= 10.0 { intensity } else { 1.0 },
        at: [m[12], m[13], m[14]],
        direction,
        color: Rgb { r: srgb(c[0]), g: srgb(c[1]), b: srgb(c[2]) },
        spot: if kind == "spot" && outer > 0.0 { Some((2.0 * outer, 2.0 * inner)) } else { None },
        name: name.filter(|n| !n.is_empty()),
    })
}

/// read.ts's partExtras: a part's Object Info sets from its glTF ("glTF extras": its node's extras, then its mesh's with "Mesh: "
/// in front; "glTF material"), in extras.ifc.psets, with the node's own extras beside them. None when the file gives neither.
fn part_extras(node: &J, mesh: &J, material: Option<&J>) -> Option<Value> {
    let mut extra: Vec<Prop> = Vec::new();
    json_props(get(node, "extras"), &[], &mut extra);
    let mut mesh_extra: Vec<Prop> = Vec::new();
    json_props(get(mesh, "extras"), &[], &mut mesh_extra);
    for q in mesh_extra {
        extra.push(Prop { name: cat(&[&u("Mesh: "), &q.name]), val: q.val });
    }
    let mut sets: Vec<(&str, Vec<Prop>)> = Vec::new();
    if !extra.is_empty() {
        sets.push(("glTF extras", extra));
    }
    if let Some(m) = material {
        let mut props: Vec<Prop> = Vec::new();
        json_props(Some(m), &[], &mut props);
        sets.push(("glTF material", props));
    }
    if sets.is_empty() {
        return get(node, "extras").map(j_value);
    }
    let mut own = Obj::new();
    if let Some(J::Obj(entries)) = get(node, "extras") {
        for (k, v) in entries {
            own.put(&lossy(k), j_value(v));
        }
    }
    let mut psets = Obj::new();
    for (name, props) in sets {
        psets.put(name, Value::Arr(props.iter().map(Prop::value).collect()));
    }
    own.put("ifc", Obj::new().set("psets", psets));
    Some(Value::Obj(own.0))
}

/// read.ts's fileOf: a file given beside the .gltf, by its lower-case base name
fn file_of<'a>(files: Option<&'a [(Vec<u16>, &'a [u8])]>, uri: &[u16]) -> Option<&'a [u8]> {
    let files = files?;
    let path = decode_uri_component(uri).unwrap_or_else(|| uri.to_vec());
    let name = base_lower(&path);
    files.iter().find(|(k, _)| *k == name).map(|(_, b)| *b)
}

/// The files a Map of name to bytes holds (the readers' `files` argument), or None.
pub fn files_of(v: &Value) -> Option<Vec<(Vec<u16>, &[u8])>> {
    match v {
        Value::Map(entries) => Some(
            entries
                .iter()
                .filter_map(|(k, x)| {
                    let name = match k {
                        Value::Str(s) => u(s),
                        Value::Str16(s) => s.clone(),
                        _ => return None,
                    };
                    Some((name, x.as_bytes()?))
                })
                .collect(),
        ),
        _ => None,
    }
}

/// read.ts's Reader: the accumulators the steps of parseGltf fill, in the order they are filled
struct Reader<'a> {
    json: &'a J,
    buffers: Vec<Cow<'a, [u8]>>,
    files: Option<&'a [(Vec<u16>, &'a [u8])]>,
    faces_only: bool,
    parts: Vec<Part>,
    skipped: Vec<(String, f64)>,
    warnings: Vec<Vec<u16>>,
    views: Vec<View>,
    lights: Vec<Light>,
    lines: Vec<Line>,
    clouds: Vec<Cloud>,
    top_parts: Vec<Part>,
    symbols: Vec<Symbol>,
    symbol_of: HashMap<u64, i64>,
    symbolable: HashSet<u64>,
    instances: Vec<Instance>,
    line_tags: Vec<(Vec<u16>, Option<Rgb>)>,
    line_tag_at: HashMap<Vec<u16>, usize>,
    textures: Vec<Texture>,
    texture_made: HashMap<Option<u64>, Option<usize>>,
    cutout_made: HashMap<(Option<u64>, Option<u64>), Option<usize>>,
}

impl<'a> Reader<'a> {
    fn skip(&mut self, kind: &str) {
        match self.skipped.iter_mut().find(|(k, _)| k == kind) {
            Some(e) => e.1 += 1.0,
            None => self.skipped.push((kind.to_string(), 1.0)),
        }
    }

    /// read.ts's note: counted as left out, except in a symbol's own frame (which counts nothing)
    fn note(&mut self, own: bool, kind: &str) {
        if !own {
            self.skip(kind);
        }
    }

    fn warn(&mut self, w: Vec<u16>) {
        self.warnings.push(w);
    }

    fn node(&self, i: f64) -> Option<&'a J> {
        item(list(get(self.json, "nodes")), Some(i))
    }

    fn accessor(&self, i: Option<f64>) -> Option<&'a J> {
        item(list(get(self.json, "accessors")), i)
    }

    fn buffer_view(&self, i: Option<f64>) -> Option<&'a J> {
        item(list(get(self.json, "bufferViews")), i)
    }

    /// `buffers[i]`: the decoded buffer of the file's `i`th buffer
    fn buffer(&self, i: Option<f64>) -> Option<&[u8]> {
        let i = i?;
        js::index_of(i, self.buffers.len()).map(|k| &*self.buffers[k])
    }

    /// read.ts's readValues: `count` elements of `size` components from a buffer view, at `offset` into it, `stride` apart
    /// (0: packed); a compressed view is decoded whole first.
    #[allow(clippy::too_many_arguments)]
    fn read_values(&self, view_index: Option<f64>, offset: f64, component_type: Option<f64>, count: f64, size: f64, stride: f64, normalized: bool) -> R<Vec<f64>> {
        let width = match component_type {
            Some(c) if c == 5120.0 || c == 5121.0 => 1.0,
            Some(c) if c == 5122.0 || c == 5123.0 => 2.0,
            Some(c) if c == 5125.0 || c == 5126.0 => 4.0,
            _ => return unreadable("unreadable primitive"),
        };
        let Some(view) = self.buffer_view(view_index) else { return err("an accessor's buffer view is missing") };
        let element = width * size;
        let exts = get(view, "extensions");
        let codec = MESHOPT.iter().copied().find(|e| get_opt(exts, e).is_some());
        let (bytes, base, step): (Cow<'_, [u8]>, f64, f64) = if let Some(codec) = codec {
            // a compressed view is decoded whole, from its own bytes in its buffer, and read as if it were uncompressed
            let ext = get_opt(exts, codec).unwrap_or(&J::Null);
            let Some(source) = self.buffer(num(get(ext, "buffer"))) else { return err("a buffer is missing") };
            let ext_count = num(get(ext, "count"));
            let ext_stride = num(get(ext, "byteStride"));
            let (Some(ext_count), Some(ext_stride)) = (ext_count, ext_stride) else {
                return err(format!("a compressed view ({codec}) has no count or byte stride"));
            };
            if !is_int(ext_count) || !is_int(ext_stride) || ext_stride <= 0.0 {
                return err(format!("a compressed view ({codec}) has no count or byte stride"));
            }
            let from = num(get(ext, "byteOffset")).unwrap_or(0.0);
            let byte_length = num(get(ext, "byteLength")).unwrap_or(f64::NAN);
            if from + byte_length > source.len() as f64 {
                return err(format!("a compressed view ({codec}) runs past its buffer"));
            }
            let filter = text(get(ext, "filter")).map(lossy).unwrap_or_else(|| "NONE".to_string());
            if !["NONE", "EXPONENTIAL", "OCTAHEDRAL", "QUATERNION"].contains(&filter.as_str()) {
                return unreadable(format!("compressed primitive ({codec}, {filter} filter)"));
            }
            let mode = text(get(ext, "mode")).map(lossy).unwrap_or_else(|| "ATTRIBUTES".to_string());
            let src = js::subarray(source, from, from + byte_length);
            let decoded = meshopt::decode_meshopt(&mode, ext_count, ext_stride, src)?;
            // the post-decompression filter, as Appendix B of the extension gives it; a filter whose stride is wrong is refused
            let bytes = match filter.as_str() {
                "EXPONENTIAL" => meshopt::decode_exponential(&decoded)?,
                "OCTAHEDRAL" => meshopt::decode_octahedral(&decoded, ext_stride)?,
                "QUATERNION" => {
                    if ext_stride == 8.0 {
                        meshopt::decode_quaternion(&decoded)?
                    } else {
                        return err("a quaternion-filtered view's byte stride is not 8");
                    }
                }
                _ => decoded,
            };
            (Cow::Owned(bytes), offset, ext_stride)
        } else {
            let Some(plain) = self.buffer(num(get(view, "buffer"))) else { return err("a buffer is missing") };
            let base = num(get(view, "byteOffset")).unwrap_or(0.0) + offset;
            // `stride || element`: a stride of 0 (or none) is packed
            let step = if stride != 0.0 && !stride.is_nan() { stride } else { element };
            (Cow::Borrowed(plain), base, step)
        };
        if count > 0.0 && base + step * (count - 1.0) + element > bytes.len() as f64 {
            return err("an accessor runs past its buffer");
        }
        let n = count as usize;
        let sz = size as usize;
        let mut out = Vec::with_capacity(n * sz);
        for i in 0..n {
            for k in 0..sz {
                let at = base + (i as f64) * step + (k as f64) * width;
                out.push(component(&bytes, at as usize, component_type.unwrap_or(f64::NAN), normalized));
            }
        }
        Ok(out)
    }

    /// read.ts's read: an accessor's values as numbers, `size` to an element; a sparse accessor's replaced elements are put in
    /// place.
    fn read(&self, index: Option<f64>, size: f64) -> R<Vec<f64>> {
        let Some(a) = self.accessor(index) else { return unreadable("unreadable primitive") };
        let normalized = matches!(get(a, "normalized"), Some(J::Bool(true)));
        let count = num(get(a, "count")).unwrap_or(f64::NAN);
        let component_type = num(get(a, "componentType"));
        // an accessor with no buffer view is all zeros, which nothing bounds but its count: past MAX_ZERO_VALUES it is refused
        if num(get(a, "bufferView")).is_none() && count * size > MAX_ZERO_VALUES {
            return err(format!("an accessor with no buffer view has {} values, more than can be read", js::num_to_string(count * size)));
        }
        let mut out = match num(get(a, "bufferView")) {
            Some(bv) => {
                let stride = num(get_opt(self.buffer_view(Some(bv)), "byteStride")).unwrap_or(0.0);
                self.read_values(Some(bv), num(get(a, "byteOffset")).unwrap_or(0.0), component_type, count, size, stride, normalized)?
            }
            None => vec![0.0; (count * size) as usize],
        };
        if let Some(sp) = get(a, "sparse") {
            let si = get(sp, "indices");
            let sv = get(sp, "values");
            let sp_count = num(get(sp, "count")).unwrap_or(f64::NAN);
            let at_values = self.read_values(num(get_opt(si, "bufferView")), num(get_opt(si, "byteOffset")).unwrap_or(0.0), num(get_opt(si, "componentType")), sp_count, 1.0, 0.0, false)?;
            let values = self.read_values(num(get_opt(sv, "bufferView")), num(get_opt(sv, "byteOffset")).unwrap_or(0.0), component_type, sp_count, size, 0.0, normalized)?;
            let sz = size as usize;
            for i in 0..sp_count as usize {
                let e = at_values[i];
                if !(e >= 0.0 && e < count) {
                    return err("a sparse accessor's index is past its count");
                }
                for k in 0..sz {
                    // out[e * size + k]: a slot that is no whole number is a property of the array, not an element
                    let slot = e * size + k as f64;
                    if is_int(slot) {
                        out[slot as usize] = values[i * sz + k];
                    }
                }
            }
        }
        Ok(out)
    }

    /// read.ts's instanceCountOf: how many copies a node places (one, or one per instance of its instancing attributes)
    fn instance_count_of(&self, node: &J) -> f64 {
        let attrs = get_opt(get_opt(Some(node), "extensions"), "EXT_mesh_gpu_instancing").and_then(|x| get(x, "attributes"));
        let first = attrs.and_then(|a| ["TRANSLATION", "ROTATION", "SCALE"].iter().find_map(|k| num(get(a, k))));
        match first {
            None => 1.0,
            Some(f) => num(get_opt(self.accessor(Some(f)), "count")).unwrap_or(0.0),
        }
    }

    /// read.ts's placementsOf: the world matrices a node's mesh is drawn at (one per instance, EXT_mesh_gpu_instancing); `report`
    /// counts an unreadable instancing as left out
    fn placements_of(&mut self, node: &'a J, m: [f64; 16], report: bool) -> R<Vec<[f64; 16]>> {
        let attrs = get_opt(get_opt(Some(node), "extensions"), "EXT_mesh_gpu_instancing").and_then(|x| get(x, "attributes"));
        let Some(attrs) = attrs else { return Ok(vec![m]) };
        let first = ["TRANSLATION", "ROTATION", "SCALE"].iter().find_map(|k| num(get(attrs, k)));
        let Some(first) = first else { return Ok(vec![m]) };
        match self.placements_try(attrs, m, first) {
            Ok(v) => Ok(v),
            Err(Fail::Unreadable(_)) => {
                if report {
                    self.skip("unreadable instancing");
                }
                Ok(Vec::new())
            }
            Err(e) => Err(e),
        }
    }

    fn placements_try(&self, attrs: &J, m: [f64; 16], first: f64) -> R<Vec<[f64; 16]>> {
        let count = num(get_opt(self.accessor(Some(first)), "count")).unwrap_or(0.0);
        let t = match num(get(attrs, "TRANSLATION")) {
            Some(i) => Some(self.read(Some(i), 3.0)?),
            None => None,
        };
        let r = match num(get(attrs, "ROTATION")) {
            Some(i) => Some(self.read(Some(i), 4.0)?),
            None => None,
        };
        let s = match num(get(attrs, "SCALE")) {
            Some(i) => Some(self.read(Some(i), 3.0)?),
            None => None,
        };
        let mut out = Vec::new();
        for i in 0..count as usize {
            let fi = i as f64;
            let tr: Option<Vec<f64>> = t.as_ref().map(|t| js::slice(t, 3.0 * fi, 3.0 * fi + 3.0));
            let ro: Option<Vec<f64>> = r.as_ref().map(|r| js::slice(r, 4.0 * fi, 4.0 * fi + 4.0));
            let sc: Option<Vec<f64>> = s.as_ref().map(|s| js::slice(s, 3.0 * fi, 3.0 * fi + 3.0));
            let local = local_trs(tr.as_deref(), ro.as_deref(), sc.as_deref());
            out.push(multiply(&m, &local));
        }
        Ok(out)
    }

    /// the placements a drawing is made at: the symbol's own frame, or the node's placements
    fn places(&mut self, p: Placing<'a>) -> R<Vec<[f64; 16]>> {
        match p {
            Placing::Identity => Ok(vec![IDENTITY]),
            Placing::Node(node, m) => self.placements_of(node, m, true),
        }
    }

    /// read.ts's viewOf: a camera node as a view (it looks down its own -z; glTF is metres and y up, a view millimetres and z up)
    fn view_of(&self, cam: &J, name: Vec<u16>, m: &[f64; 16]) -> Option<View> {
        let to_z = |x: f64, y: f64, z: f64, scale: f64| -> [f64; 3] { [x * scale, -z * scale, y * scale] };
        let column = |c: usize| -> [f64; 3] { [m[4 * c], m[4 * c + 1], m[4 * c + 2]] };
        let unit = |v: [f64; 3]| -> [f64; 3] {
            let l = js::hypot3(v[0], v[1], v[2]);
            let len = if l == 0.0 || l.is_nan() { 1.0 } else { l };
            [v[0] / len, v[1] / len, v[2] / len]
        };
        let right = unit(column(0));
        let up = unit(column(1));
        let back = unit(column(2));
        let location = column(3);
        let ty = text(get(cam, "type"));
        let persp = if is_str(ty, "perspective") { get(cam, "perspective") } else { None };
        let ortho = if is_str(ty, "orthographic") { get(cam, "orthographic") } else { None };
        let yfov = num(get_opt(persp, "yfov"));
        let frustum: [f64; 5] = if let (Some(p), Some(yf)) = (persp, yfov.filter(|y| y.is_finite() && *y > 0.0)) {
            let znear = num(get(p, "znear")).unwrap_or(f64::NAN);
            let top = znear * js::tan(yf / 2.0) * 1000.0;
            let across = top * num(get(p, "aspectRatio")).unwrap_or(1.0);
            [-across, across, -top, top, znear * 1000.0]
        } else if let Some(o) = ortho {
            let xmag = num(get(o, "xmag")).unwrap_or(f64::NAN);
            let ymag = num(get(o, "ymag")).unwrap_or(f64::NAN);
            let znear = num(get(o, "znear")).unwrap_or(f64::NAN);
            [-xmag * 1000.0, xmag * 1000.0, -ymag * 1000.0, ymag * 1000.0, znear * 1000.0]
        } else {
            return None;
        };
        Some(View {
            name,
            perspective: persp.is_some(),
            location: to_z(location[0], location[1], location[2], 1000.0),
            direction: to_z(-back[0], -back[1], -back[2], 1.0),
            up: to_z(up[0], up[1], up[2], 1.0),
            right: to_z(right[0], right[1], right[2], 1.0),
            frustum,
        })
    }

    /// read.ts's materialTag: a line or point's class is its material's name, with the material's base colour where it has one
    fn material_tag(&mut self, index: Option<f64>, material: Option<&J>, colour: Option<Rgb>) -> Vec<u16> {
        let name: Vec<u16> = match text(get_opt(material, "name")) {
            Some(n) if !n.is_empty() => n.to_vec(),
            _ => match index {
                Some(i) => u(&format!("Material {}", js::num_to_string(i + 1.0))),
                None => u("glTF line"),
            },
        };
        if !self.line_tag_at.contains_key(&name) {
            self.line_tag_at.insert(name.clone(), self.line_tags.len());
            self.line_tags.push((name.clone(), colour));
        }
        name
    }

    /// read.ts's textureOf for a texture the parts show (not a cut-out copy): made the first time a part uses it
    fn texture_plain(&mut self, index: Option<f64>, material: &[u16]) -> R<Option<usize>> {
        let memo = index.map(key);
        if let Some(made) = self.texture_made.get(&memo) {
            return Ok(*made);
        }
        let json = self.json;
        let t = item(list(get(json, "textures")), index);
        let source = num(get_opt(get_opt(t, "extensions"), "EXT_texture_webp").and_then(|w| get(w, "source"))).or_else(|| num(get_opt(t, "source")));
        let image = item(list(get(json, "images")), source);
        let image_uri = text(get_opt(image, "uri"));
        // a picture given beside the .gltf (not a data: URI)
        let beside: Option<&'a [u8]> = match image_uri {
            Some(uri) if !uri.starts_with(&u("data:")) => file_of(self.files, uri),
            _ => None,
        };
        // the type: the file's mimeType, else the data: URI's, else the picture's own bytes
        let mime_text: Option<Vec<u16>> = match text(get_opt(image, "mimeType")) {
            Some(m) => Some(m.to_vec()),
            None => image_uri
                .filter(|uri| !uri.is_empty())
                .and_then(data_type)
                .or_else(|| beside.and_then(image_mime).map(u)),
        };
        let mime_static: Option<&'static str> = mime_text.as_ref().and_then(|m| IMAGE_MIMES.iter().copied().find(|known| is(m, known)));
        let mut made: Option<usize> = None;
        let mime_show = mime_text.as_ref().map(|m| lossy(m)).unwrap_or_else(|| "of no known type".to_string());
        if image.is_none() {
            let ktx2 = truthy(get(get_opt(t, "extensions").unwrap_or(&J::Null), "KHR_texture_basisu"));
            self.warn(u(if ktx2 { "a texture's image is KTX2, not read" } else { "a texture has no image" }));
        } else if image_uri.is_some_and(|uri| !uri.starts_with(&u("data:"))) && beside.is_none() {
            let uri = image_uri.unwrap_or(&[]);
            self.warn(cat(&[&u("a texture's image is in a separate file ("), uri, &u("), not given with the .gltf")]));
        } else if mime_static.is_none() {
            self.warn(u(&format!("a texture's image is {mime_show}, not read")));
        } else {
            let mut data: Option<Vec<u8>> = None;
            if let Some(bv) = num(get_opt(image, "bufferView")) {
                let view = self.buffer_view(Some(bv));
                if let (Some(view), Some(buf)) = (view, self.buffer(num(get_opt(view, "buffer")))) {
                    let start = num(get(view, "byteOffset")).unwrap_or(0.0);
                    let end = start + num(get(view, "byteLength")).unwrap_or(f64::NAN);
                    data = Some(js::subarray(buf, start, end).to_vec());
                }
            } else if let Some(uri) = image_uri {
                // dataUri(uri) ?? beside
                data = match data_uri_bytes(uri)? {
                    Some(d) => Some(d),
                    None => beside.map(|b| b.to_vec()),
                };
            }
            match data {
                None => {
                    let shown = match image_uri {
                        Some(uri) => lossy(uri),
                        None => "undefined".to_string(),
                    };
                    self.warn(u(&format!("a texture's image is in a separate file ({shown}), not given with the .gltf")));
                }
                Some(d) => {
                    let name: Vec<u16> = if !material.is_empty() {
                        material.to_vec()
                    } else if let Some(n) = text(get_opt(t, "name")).filter(|n| !n.is_empty()) {
                        n.to_vec()
                    } else if let Some(n) = text(get_opt(image, "name")).filter(|n| !n.is_empty()) {
                        n.to_vec()
                    } else {
                        u("Texture")
                    };
                    self.textures.push(Texture { name, image: d, mime: mime_static.unwrap_or("image/png"), cutout: None });
                    made = Some(self.textures.len() - 1);
                }
            }
        }
        // the sampler's wrap: read, and said when it is not repeat (the picture is kept as it is)
        let sampler = item(list(get(json, "samplers")), num(get_opt(t, "sampler")));
        for (axis, wrap) in [("S", num(get_opt(sampler, "wrapS"))), ("T", num(get_opt(sampler, "wrapT")))] {
            if let Some(w) = wrap.filter(|&w| w != REPEAT) {
                let name = match w {
                    33071.0 => "CLAMP_TO_EDGE".to_string(),
                    33648.0 => "MIRRORED_REPEAT".to_string(),
                    _ => format!("wrap {}", js::num_to_string(w)),
                };
                self.warn(u(&format!("a texture's sampler wraps {axis} as {name}, which is not kept (the picture is taken as it is)")));
            }
        }
        self.texture_made.insert(memo, made);
        Ok(made)
    }

    /// read.ts's textureOf for a MASK or BLEND material: a copy of the plain texture, cut out by its alpha
    fn texture_cut(&mut self, index: Option<f64>, material: &[u16], cutoff: Option<f64>) -> R<Option<usize>> {
        let memo = (index.map(key), cutoff.map(key));
        if let Some(made) = self.cutout_made.get(&memo) {
            return Ok(*made);
        }
        let made = match self.texture_plain(index, material)? {
            Some(plain) => {
                let p = self.textures[plain].clone();
                let name = if !material.is_empty() { material.to_vec() } else { p.name };
                self.textures.push(Texture { name, image: p.image, mime: p.mime, cutout: Some(cutoff) });
                Some(self.textures.len() - 1)
            }
            None => None,
        };
        self.cutout_made.insert(memo, made);
        Ok(made)
    }

    /// read.ts's symbolFor: a mesh placed by two or more nodes is drawn once in its own frame, as a symbol (-1: none)
    fn symbol_for(&mut self, index: f64, node: &'a J, mesh: &'a J) -> R<i64> {
        let k = key(index);
        if !self.symbolable.contains(&k) {
            return Ok(-1);
        }
        if let Some(&known) = self.symbol_of.get(&k) {
            return Ok(known);
        }
        let drawn = self.draw_mesh(node, mesh, Placing::Identity, true, true)?;
        let content: Vec<Part> = drawn
            .into_iter()
            .map(|mut p| {
                turn_in_place(&mut p.xyz);
                p
            })
            .collect();
        if content.is_empty() {
            self.symbol_of.insert(k, -1);
            return Ok(-1);
        }
        let name = match text(get(mesh, "name")).filter(|n| !n.is_empty()) {
            Some(n) => n.to_vec(),
            None => u(&format!("Mesh {}", js::num_to_string(index + 1.0))),
        };
        self.symbols.push(Symbol { name, parts: content });
        let id = (self.symbols.len() - 1) as i64;
        self.symbol_of.insert(k, id);
        Ok(id)
    }

    /// read.ts's primitive reads inside drawMesh's try: the positions (with morph targets), indices, texture coordinates and
    /// vertex colours. An Unreadable one is counted by the caller.
    fn primitive_geometry(&self, node: &'a J, mesh: &'a J, prim: &'a J, uv_set: Option<f64>, colours: bool) -> R<Geo> {
        let attrs = get(prim, "attributes");
        let pos = num(get_opt(attrs, "POSITION"));
        let acc = self.accessor(pos);
        if pos.is_none() || acc.is_none() || text(get_opt(acc, "type")) != Some(&u("VEC3")[..]) {
            return unreadable("unreadable primitive");
        }
        // a Draco primitive's accessors have no bytes of their own: those bytes are compressed, so none is made up as zeros
        let draco = get_opt(get_opt(Some(prim), "extensions"), "KHR_draco_mesh_compression").is_some();
        let indices = num(get(prim, "indices"));
        if draco && (get_opt(acc, "bufferView").is_none() || (indices.is_some() && get_opt(self.accessor(indices), "bufferView").is_none())) {
            return unreadable("compressed primitive (KHR_draco_mesh_compression)");
        }
        let mut p = self.read(pos, 3.0)?;
        // morph targets: each target's POSITION displacement, scaled by its weight (the node's weights, else the mesh's); a zero weight adds nothing
        let weights: Vec<f64> = match nums(get(node, "weights")) {
            Some(w) => w,
            None => nums(get(mesh, "weights")).unwrap_or_default(),
        };
        for (i, target) in list(get(prim, "targets")).unwrap_or(&[]).iter().enumerate() {
            let w = weights.get(i).copied().unwrap_or(0.0);
            let Some(tp) = num(get(target, "POSITION")) else { continue };
            if w == 0.0 {
                continue;
            }
            let d = self.read(Some(tp), 3.0)?;
            for k in 0..p.len().min(d.len()) {
                p[k] += w * d[k];
            }
        }
        let idx: Vec<f64> = match indices {
            Some(i) => self.read(Some(i), 1.0)?,
            None => (0..p.len() / 3).map(|i| i as f64).collect(),
        };
        let uv_attr = uv_set.and_then(|s| num(get_opt(attrs, &format!("TEXCOORD_{}", js::num_to_string(s)))));
        let uv_acc = self.accessor(uv_attr);
        let uv = if uv_attr.is_some() && is_str(text(get_opt(uv_acc, "type")), "VEC2") { Some(self.read(uv_attr, 2.0)?) } else { None };
        // the vertex colours (COLOR_0), VEC3 or VEC4 (the alpha is not used)
        // the vertex colours of faces and of points (`colours`)
        let col_attr = if colours { num(get_opt(attrs, "COLOR_0")) } else { None };
        let col_acc = self.accessor(col_attr);
        let vc_size: usize = if is_str(text(get_opt(col_acc, "type")), "VEC4") {
            4
        } else if is_str(text(get_opt(col_acc, "type")), "VEC3") {
            3
        } else {
            0
        };
        let vc = if col_attr.is_some() && vc_size > 0 { Some(self.read(col_attr, vc_size as f64)?) } else { None };
        Ok(Geo { p, idx, uv, vc, vc_size })
    }

    /// read.ts's drawMesh: a mesh's faces, one part per colour, texture, opacity and material, each face at every placement;
    /// its lines and points in the placements too (unless a symbol's own frame, `own`)
    fn draw_mesh(&mut self, node: &'a J, mesh: &'a J, places: Placing<'a>, own: bool, place_faces: bool) -> R<Vec<Part>> {
        let json = self.json;
        let mut parts: Vec<Part> = Vec::new();
        let mut by_key: HashMap<PartKey, usize> = HashMap::new();
        for prim in list(get(mesh, "primitives")).unwrap_or(&[]) {
            // modes 0 to 3 are the file's points and lines; 4 to 6 are triangles (a strip and a fan are split into them)
            let mode = match get(prim, "mode") {
                None | Some(J::Null) => Some(TRIANGLES),
                Some(J::Num(n)) => Some(*n),
                Some(_) => None,
            };
            let mode = match mode {
                Some(m) if is_int(m) && m >= POINTS && m <= TRIANGLE_FAN => m,
                _ => {
                    self.note(own, "primitive of an unknown mode");
                    continue;
                }
            };
            let faces = mode >= TRIANGLES;
            let mat_index = num(get(prim, "material"));
            let material = item(list(get(json, "materials")), mat_index);
            // a deprecated KHR_materials_pbrSpecularGlossiness material with no metallic-roughness block takes its diffuse colour and texture as its base colour
            let spec_gloss = get_opt(get_opt(material, "extensions"), "KHR_materials_pbrSpecularGlossiness");
            let (factor, info): (Option<Vec<f64>>, Option<&'a J>) = if let Some(mr) = get_opt(material, "pbrMetallicRoughness") {
                (nums(get(mr, "baseColorFactor")), get(mr, "baseColorTexture"))
            } else if let Some(sg) = spec_gloss {
                (nums(get(sg, "diffuseFactor")), get(sg, "diffuseTexture"))
            } else {
                (None, None)
            };
            // the texture's coordinates: the transform's own set when it names one, else the texture's
            let uv_set: Option<f64> = info.map(|i| {
                num(get_opt(get_opt(get_opt(Some(i), "extensions"), "KHR_texture_transform"), "texCoord"))
                    .or_else(|| num(get(i, "texCoord")))
                    .unwrap_or(0.0)
            });
            // a MASK material is cut out where its alpha is under alphaCutoff (0.5 when not given)
            let factor_alpha = match &factor {
                Some(f) if f.len() >= 4 => clamp01(f[3]),
                _ => 1.0,
            };
            let alpha_mode = text(get_opt(material, "alphaMode"));
            let alpha_cutoff = num(get_opt(material, "alphaCutoff"));
            if faces && is_str(alpha_mode, "MASK") && factor_alpha < alpha_cutoff.unwrap_or(0.5) {
                self.note(own, "primitive cut out by its alpha cutoff");
                continue;
            }
            let geo = match self.primitive_geometry(node, mesh, prim, uv_set, faces || mode == POINTS) {
                Ok(g) => g,
                Err(Fail::Unreadable(kind)) => {
                    self.note(own, &kind);
                    continue;
                }
                Err(e) => return Err(e),
            };
            let nv = (geo.p.len() / 3) as f64;
            let usable = |i: f64| is_int(i) && i >= 0.0 && i < nv;
            // a material's base colour, in sRGB, as the drawing's colours are
            let material_colour = match &factor {
                Some(f) if f.len() >= 3 => Some(Rgb { r: srgb(f[0]), g: srgb(f[1]), b: srgb(f[2]) }),
                _ => None,
            };
            if !faces && self.faces_only {
                self.note(own, if mode == POINTS { "point primitive" } else { "line primitive" });
                continue;
            }
            if !faces {
                // a symbol of the mesh draws its faces only: its lines and points are the placed copies' own
                if own {
                    continue;
                }
                // the file's own points and lines: each placement gets them at its own transform; a line or point takes its
                // material's name as its class, and that material's base colour as the class's colour
                let tag = self.material_tag(mat_index, material, material_colour);
                for w in self.places(places)? {
                    if mode == POINTS {
                        // one cloud a placement: z up as the tree is, (x, -z, y); its vertex colours times the material's, as sRGB bytes
                        let used: Vec<f64> = geo.idx.iter().copied().filter(|&i| usable(i)).collect();
                        if used.is_empty() {
                            continue;
                        }
                        let base: [f64; 3] = match &factor {
                            Some(f) if f.len() >= 3 => [f[0], f[1], f[2]],
                            _ => [1.0, 1.0, 1.0],
                        };
                        let mut xyz = vec![0.0; used.len() * 3];
                        let mut rgb: Option<Vec<u8>> = geo.vc.as_ref().map(|_| vec![0u8; used.len() * 3]);
                        for (k, &i) in used.iter().enumerate() {
                            let q = world_at(&w, &geo.p, i);
                            xyz[3 * k] = q[0];
                            xyz[3 * k + 1] = -q[2];
                            xyz[3 * k + 2] = q[1];
                            if let (Some(out), Some(vc)) = (rgb.as_mut(), geo.vc.as_ref()) {
                                for c in 0..3 {
                                    let v = vc.get(i as usize * geo.vc_size + c).copied().unwrap_or(f64::NAN);
                                    out[3 * k + c] = js::round(srgb(v * base[c]) * 255.0) as u8;
                                }
                            }
                        }
                        let name: Vec<u16> = match text(get(node, "name")).filter(|n| !n.is_empty()) {
                            Some(n) => n.to_vec(),
                            None => text(get(mesh, "name")).filter(|n| !n.is_empty()).map(|n| n.to_vec()).unwrap_or_default(),
                        };
                        self.clouds.push(Cloud { name, tag: tag.clone(), xyz, rgb });
                    } else if mode == LINES {
                        let mut k = 0;
                        while k + 1 < geo.idx.len() {
                            let (a, b) = (geo.idx[k], geo.idx[k + 1]);
                            if usable(a) && usable(b) {
                                let mut points = world_at(&w, &geo.p, a).to_vec();
                                points.extend_from_slice(&world_at(&w, &geo.p, b));
                                self.lines.push(Line { points, closed: false, tag: tag.clone() });
                            }
                            k += 2;
                        }
                    } else if geo.idx.len() >= 2 && geo.idx.iter().all(|&i| usable(i)) {
                        // a strip is open, a loop closes through its first point
                        let points: Vec<f64> = geo.idx.iter().flat_map(|&i| world_at(&w, &geo.p, i)).collect();
                        self.lines.push(Line { points, closed: mode == LINE_LOOP, tag: tag.clone() });
                    }
                }
                continue;
            }

            let idx = &geo.idx;
            let mut tris: Vec<f64> = Vec::new();
            if mode == TRIANGLES {
                let mut i = 0;
                while i + 2 < idx.len() {
                    tris.extend_from_slice(&[idx[i], idx[i + 1], idx[i + 2]]);
                    i += 3;
                }
            } else if mode == TRIANGLE_STRIP {
                let mut i = 0;
                while i + 2 < idx.len() {
                    if i % 2 == 1 {
                        tris.extend_from_slice(&[idx[i + 1], idx[i], idx[i + 2]]);
                    } else {
                        tris.extend_from_slice(&[idx[i], idx[i + 1], idx[i + 2]]);
                    }
                    i += 1;
                }
            } else {
                let mut i = 1;
                while i + 1 < idx.len() {
                    tris.extend_from_slice(&[idx[0], idx[i], idx[i + 1]]);
                    i += 1;
                }
            }
            // a texture needs its coordinates; without them the primitive is drawn plain, and that is said
            if info.is_some() && geo.uv.is_none() {
                self.warn(u("a textured primitive has no texture coordinates, so it is drawn plain"));
            }
            let cutout_mode = is_str(alpha_mode, "MASK") || is_str(alpha_mode, "BLEND");
            let cutoff: Option<f64> = if is_str(alpha_mode, "MASK") {
                Some(js::min(1.0, alpha_cutoff.unwrap_or(0.5) / js::max(factor_alpha, 1e-6)))
            } else {
                None
            };
            let material_name: Vec<u16> = text(get_opt(material, "name")).map(|n| n.to_vec()).unwrap_or_default();
            let texture: Option<usize> = match info {
                Some(i) if geo.uv.is_some() => {
                    let index = num(get(i, "index"));
                    if cutout_mode {
                        self.texture_cut(index, &material_name, cutoff)?
                    } else {
                        self.texture_plain(index, &material_name)?
                    }
                }
                _ => None,
            };
            // KHR_texture_transform: its scale, turn and move, applied to the texture's coordinates
            let transform = get_opt(get_opt(info, "extensions"), "KHR_texture_transform");
            // only a see-through (BLEND) material takes its alpha as opacity; OPAQUE ignores it, and a MASK material's kept fragments are opaque
            let opacity = if is_str(alpha_mode, "BLEND") && factor_alpha < 1.0 { Some(factor_alpha) } else { None };
            // the vertex colours (COLOR_0): each face takes its corners' average, multiplied by the base colour, and quantised to
            // 32 levels a channel; a textured face keeps its picture; more than 64 colours in the primitive are not split
            let mut face_colours: Vec<Option<Rgb>> = Vec::new();
            if let (Some(vc), None) = (geo.vc.as_deref(), texture) {
                let base: [f64; 3] = match &factor {
                    Some(f) if f.len() >= 3 => [f[0], f[1], f[2]],
                    _ => [1.0, 1.0, 1.0],
                };
                let vs = geo.vc_size as f64;
                let mut seen: HashSet<(u64, u64, u64)> = HashSet::new();
                let mut t = 0;
                while t + 2 < tris.len() {
                    let (a, b, c) = (tris[t], tris[t + 1], tris[t + 2]);
                    if !usable(a) || !usable(b) || !usable(c) {
                        face_colours.push(None);
                    } else {
                        let lin: [f64; 3] = [0usize, 1, 2].map(|k| {
                            let kk = k as f64;
                            ((arr_at(vc, a * vs + kk) + arr_at(vc, b * vs + kk) + arr_at(vc, c * vs + kk)) / 3.0) * base[k]
                        });
                        let colour = Rgb { r: quantise(srgb(lin[0])), g: quantise(srgb(lin[1])), b: quantise(srgb(lin[2])) };
                        seen.insert(colour.bits());
                        face_colours.push(Some(colour));
                    }
                    t += 3;
                }
                if seen.len() > MAX_VERTEX_COLOURS {
                    face_colours.clear();
                    self.note(own, "colour attribute with too many colours");
                }
            }
            // the parts a face goes in: one per colour, texture, opacity and material (a material's name, props and extensions are its part's)
            let ctx = PartCtx {
                name: match text(get(node, "name")).filter(|n| !n.is_empty()) {
                    Some(n) => n.to_vec(),
                    None => text(get(mesh, "name")).filter(|n| !n.is_empty()).map(|n| n.to_vec()).unwrap_or_default(),
                },
                material_colour,
                texture,
                opacity,
                mat_index,
                extras: part_extras(node, mesh, material).map(Rc::new),
            };
            let mut tri_parts: Vec<usize> = Vec::new();
            let mut t = 0;
            while t + 2 < tris.len() {
                let colour = face_colours.get(t / 3).copied().flatten();
                tri_parts.push(part_for(&mut parts, &mut by_key, &ctx, colour));
                t += 3;
            }
            // each placement (an instance, or the node itself) gets the same faces at its own transform
            let placements = if place_faces { self.places(places)? } else { Vec::new() };
            for w in placements {
                // a mirroring transform turns the faces over, so their corners go the other way round
                let flip = determinant(&w) < 0.0;
                let mut n = 0usize;
                let mut t = 0;
                while t + 2 < tris.len() {
                    let (a, b, c) = if flip { (tris[t], tris[t + 2], tris[t + 1]) } else { (tris[t], tris[t + 1], tris[t + 2]) };
                    if !(a == b || b == c || a == c || js::max(js::max(a, b), c) >= nv) {
                        let pi = tri_parts[n];
                        let (pa, pb, pc) = (world_at(&w, &geo.p, a), world_at(&w, &geo.p, b), world_at(&w, &geo.p, c));
                        parts[pi].xyz.extend_from_slice(&[pa[0], pa[1], pa[2], pb[0], pb[1], pb[2], pc[0], pc[1], pc[2]]);
                        if parts[pi].uvs.is_some() {
                            let ua = uv_at(geo.uv.as_deref(), transform, a);
                            let ub = uv_at(geo.uv.as_deref(), transform, b);
                            let uc = uv_at(geo.uv.as_deref(), transform, c);
                            if let Some(list) = parts[pi].uvs.as_mut() {
                                list.extend_from_slice(&[ua[0], ua[1], ub[0], ub[1], uc[0], uc[1]]);
                            }
                        }
                    }
                    t += 3;
                    n += 1;
                }
            }
        }
        Ok(parts.into_iter().filter(|p| !p.xyz.is_empty()).collect())
    }

    /// read.ts's place: a node's mesh, camera and light in the tree, and its children
    fn place(&mut self, node: &'a J, index: f64, parent: [f64; 16], depth: usize, path: &mut HashSet<u64>, visits: &mut usize) -> R<()> {
        if depth > MAX_DEPTH {
            return Ok(());
        }
        if path.contains(&key(index)) {
            self.skip("a node within its own children");
            return Ok(());
        }
        *visits += 1;
        if *visits > MAX_NODE_VISITS {
            self.skip("a node past the tree's limit");
            return Ok(());
        }
        path.insert(key(index));
        let json = self.json;
        let m = multiply(&parent, &local_matrix(node));
        let mesh_index = num(get(node, "mesh"));
        let mesh = item(list(get(json, "meshes")), mesh_index);
        let camera = item(list(get(json, "cameras")), num(get(node, "camera")));
        if let Some(cam) = camera {
            // each view a name of its own, as saved views need: a second "Camera" is "Camera 2"
            let base: Vec<u16> = match text(get(node, "name")).filter(|n| !n.is_empty()) {
                Some(n) => n.to_vec(),
                None => text(get(cam, "name")).filter(|n| !n.is_empty()).map(|n| n.to_vec()).unwrap_or_else(|| u("Camera")),
            };
            let mut name = base.clone();
            let mut n = 2;
            while self.views.iter().any(|v| v.name == name) {
                name = cat(&[&base, &u(" "), &u(&js::num_to_string(n as f64))]);
                n += 1;
            }
            if let Some(view) = self.view_of(cam, name, &m) {
                self.views.push(view);
            }
        }
        // a KHR_lights_punctual light on the node, in the node's frame, as the parts are (metres, y up)
        if let Some(li) = num(get_opt(get_opt(Some(node), "extensions"), "KHR_lights_punctual").and_then(|k| get(k, "light"))) {
            let def = item(list(get_opt(get_opt(Some(json), "extensions"), "KHR_lights_punctual").and_then(|k| get(k, "lights"))), Some(li));
            let name: Option<Vec<u16>> = match text(get(node, "name")) {
                Some(n) => Some(n.to_vec()),
                None => text(get_opt(def, "name")).map(|n| n.to_vec()),
            };
            let made = match def {
                Some(d) => {
                    let spot = get_opt(Some(d), "spot");
                    punctual_light(
                        text(get(d, "type")),
                        nums(get(d, "color")),
                        num(get(d, "intensity")),
                        num(get_opt(spot, "outerConeAngle")),
                        num(get_opt(spot, "innerConeAngle")),
                        &m,
                        name,
                    )
                }
                None => None,
            };
            match made {
                Some(l) => self.lights.push(l),
                None => self.skip(if def.is_some() { "light of unknown type" } else { "missing light" }),
            }
        }
        if let (Some(mi), Some(mesh)) = (mesh_index, mesh) {
            // a symbol's mesh is drawn once, in its own frame (symbol_for), and placed by its instances: its copies' faces are not made
            let symbol = self.symbol_for(mi, node, mesh)?;
            let stays_copies = symbol < 0;
            let drawn = self.draw_mesh(node, mesh, Placing::Node(node, m), false, stays_copies)?;
            for part in drawn {
                if stays_copies {
                    self.top_parts.push(part.clone());
                }
                self.parts.push(part);
            }
            if !stays_copies {
                // each placement is an instance of the symbol, its matrix in the tree's frame; a node's name is kept unless it only repeats the symbol's
                let symbol_name = self.symbols[symbol as usize].name.clone();
                let same_name: Option<Vec<u16>> = match text(get(node, "name")) {
                    Some(n) if !n.is_empty() && n != symbol_name.as_slice() => Some(n.to_vec()),
                    _ => None,
                };
                for w in self.placements_of(node, m, false)? {
                    self.instances.push(Instance { symbol: symbol as usize, matrix: tree_matrix(&w), name: same_name.clone() });
                }
            }
        }
        for c in nums(get(node, "children")).unwrap_or_default() {
            if let Some(child) = self.node(c) {
                self.place(child, c, m, depth + 1, path, visits)?;
            }
        }
        path.remove(&key(index));
        Ok(())
    }

    /// read.ts's census: how often each mesh is placed (an instanced node counts its instances), and whether a node placing it has
    /// extras (such a mesh stays copies), in the order the meshes are first met
    fn census(&self, node: &'a J, index: f64, depth: usize, placed: &mut Vec<(f64, f64, bool)>, pos: &mut HashMap<u64, usize>, path: &mut HashSet<u64>, visits: &mut usize) {
        if depth > MAX_DEPTH || path.contains(&key(index)) {
            return;
        }
        *visits += 1;
        if *visits > MAX_NODE_VISITS {
            return;
        }
        path.insert(key(index));
        if let Some(mi) = num(get(node, "mesh")) {
            let at = match pos.get(&key(mi)) {
                Some(&i) => i,
                None => {
                    placed.push((mi, 0.0, false));
                    pos.insert(key(mi), placed.len() - 1);
                    placed.len() - 1
                }
            };
            placed[at].1 += self.instance_count_of(node);
            if get(node, "extras").is_some() {
                placed[at].2 = true;
            }
        }
        for c in nums(get(node, "children")).unwrap_or_default() {
            if let Some(child) = self.node(c) {
                self.census(child, c, depth + 1, placed, pos, path, visits);
            }
        }
        path.remove(&key(index));
    }
}

/// read.ts's uv function of a corner: the coordinates after KHR_texture_transform (scale, then turn, then move), with v counted
/// up from the lower left
fn uv_at(uv: Option<&[f64]>, transform: Option<&J>, i: f64) -> [f64; 2] {
    let Some(uv) = uv else { return [0.0, 0.0] };
    let mut u_ = arr_at(uv, 2.0 * i);
    let mut v_ = arr_at(uv, 2.0 * i + 1.0);
    if let Some(tr) = transform {
        let (sx, sy) = match nums(get(tr, "scale")) {
            Some(s) => (el(&s, 0), el(&s, 1)),
            None => (1.0, 1.0),
        };
        let r = num(get(tr, "rotation")).unwrap_or(0.0);
        let x = u_ * sx;
        let y = v_ * sy;
        let (ox, oy) = match nums(get(tr, "offset")) {
            Some(o) => (el(&o, 0), el(&o, 1)),
            None => (0.0, 0.0),
        };
        u_ = js::cos(r) * x - js::sin(r) * y + ox;
        v_ = js::sin(r) * x + js::cos(r) * y + oy;
    }
    [u_, 1.0 - v_]
}

/// the part a face of `colour` goes in (made the first time its colour, texture, opacity and material are met)
fn part_for(parts: &mut Vec<Part>, by_key: &mut HashMap<PartKey, usize>, ctx: &PartCtx, colour: Option<Rgb>) -> usize {
    let shown = colour.or(ctx.material_colour);
    let pk: PartKey = (shown.map(|c| c.bits()), ctx.texture, ctx.opacity.map(key), ctx.mat_index.map(key));
    if let Some(&i) = by_key.get(&pk) {
        return i;
    }
    parts.push(Part {
        name: ctx.name.clone(),
        xyz: Vec::new(),
        color: shown,
        opacity: ctx.opacity,
        texture: ctx.texture,
        uvs: ctx.texture.map(|_| Vec::new()),
        extras: ctx.extras.clone(),
    });
    by_key.insert(pk, parts.len() - 1);
    parts.len() - 1
}

/// read.ts's readJson: the text as a parsed document, or the reader's own refusal
fn read_json(text: &str) -> R<J> {
    let units: Vec<u16> = text.encode_utf16().collect();
    match json::parse(&units) {
        Some(j) => Ok(j),
        None => err("it isn't a glTF file"),
    }
}

/// read.ts's parseGltf: a .glb or a .gltf (its buffers and pictures as data: URIs, or the files given beside it), read to the
/// model the TypeScript returns, as the Value that wasm.ts turns into the same plain objects.
pub fn parse_gltf<'a>(bytes: &'a [u8], files: Option<&'a [(Vec<u16>, &'a [u8])]>, faces_only: bool) -> Result<Value, String> {
    finish_read(parse_inner(bytes, files, faces_only, |rd| build(rd, false)))
}

/// parseGltf as the flat form (the answer of op 0): each part's xyz and starts, its uvs flat.
pub fn parse_gltf_flat<'a>(bytes: &'a [u8], files: Option<&'a [(Vec<u16>, &'a [u8])]>, faces_only: bool) -> Result<Value, String> {
    finish_read(parse_inner(bytes, files, faces_only, |rd| build(rd, true)))
}

/// The parts of a glTF read with faces_only, held flat, for a crate that reads them itself (rvt's building model).
pub fn read_parts<'a>(bytes: &'a [u8], files: Option<&'a [(Vec<u16>, &'a [u8])]>, faces_only: bool) -> Result<Vec<Part>, String> {
    finish_read(parse_inner(bytes, files, faces_only, |rd| rd.parts.clone()))
}

fn finish_read<T>(r: R<T>) -> Result<T, String> {
    match r {
        Ok(v) => Ok(v),
        Err(Fail::Error(m)) => Err(m),
        // an Unreadable primitive or accessor is always caught where it is read, so it never gets here
        Err(Fail::Unreadable(kind)) => Err(kind),
    }
}

fn parse_inner<'a, T>(bytes: &'a [u8], files: Option<&'a [(Vec<u16>, &'a [u8])]>, faces_only: bool, finish: impl FnOnce(&Reader<'_>) -> T) -> R<T> {
    // the GLB's JSON chunk (the first) and BIN chunk (the first), or the whole file as JSON text
    let mut bin: Option<&'a [u8]> = None;
    let mut root: J = if bytes.len() >= 12 && u32::from_le_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]) == GLB_MAGIC {
        let word = |at: usize| -> u32 { u32::from_le_bytes([bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]]) };
        if word(4) != 2 {
            return err("it is a glTF 1 file; only glTF 2 is read");
        }
        let mut at = 12usize;
        let mut json_text: Option<String> = None;
        while at + 8 <= bytes.len() {
            let length = word(at) as usize;
            let typ = word(at + 4);
            let body: &'a [u8] = js::subarray(bytes, (at + 8) as f64, (at + 8 + length) as f64);
            if typ == CHUNK_JSON && json_text.is_none() {
                json_text = Some(js::decode_utf8(body));
            } else if typ == CHUNK_BIN && bin.is_none() {
                bin = Some(body);
            }
            at += 8 + length;
        }
        let Some(json_text) = json_text else { return err("the file has no glTF description") };
        read_json(&json_text)?
    } else {
        read_json(&js::decode_utf8(bytes))?
    };
    // read.ts: !json.asset, then fit, the glTF 2 version, the required extensions
    if !truthy(get(&root, "asset")) {
        return err("it isn't a glTF file");
    }
    fit(&mut root, &GLTF_SHAPE, &mut Vec::new())?;
    if let Some(v) = text(get_opt(get(&root, "asset"), "version")).filter(|v| !v.is_empty()) {
        if v.first() != Some(&(b'2' as u16)) {
            return err(format!("it is a glTF {} file; only glTF 2 is read", lossy(v)));
        }
    }
    let needs: Vec<String> = list(get(&root, "extensionsRequired"))
        .unwrap_or(&[])
        .iter()
        .filter_map(|e| text(Some(e)))
        .filter(|e| !ACCEPTED_REQUIRED.iter().any(|a| is(e, a)) && !LOOKS_ONLY.iter().any(|p| e.starts_with(&u(p))))
        .map(lossy)
        .collect();
    if !needs.is_empty() {
        return err(format!("it needs {} (compressed or extended geometry), which isn't read yet", needs.join(", ")));
    }

    // the buffers, each as its data: URI, its file beside the .gltf, the GLB's BIN chunk (the first), or none (a fallback)
    let mut buffers: Vec<Cow<'a, [u8]>> = Vec::new();
    for (i, b) in list(get(&root, "buffers")).unwrap_or(&[]).iter().enumerate() {
        match text(get(b, "uri")) {
            None => {
                if i == 0 && bin.is_some() {
                    buffers.push(Cow::Borrowed(bin.unwrap_or(&[])));
                } else {
                    buffers.push(Cow::Owned(Vec::new()));
                }
            }
            Some(uri) => {
                let data: Option<Cow<'a, [u8]>> = match data_uri_bytes(uri)? {
                    Some(d) => Some(Cow::Owned(d)),
                    None => file_of(files, uri).map(Cow::Borrowed),
                };
                if let Some(d) = data {
                    buffers.push(d);
                    continue;
                }
                // meshopt's fallback buffer holds the uncompressed bytes for readers without the extension: this one decodes, so it may be missing
                let fallback = MESHOPT.iter().any(|e| truthy(get_opt(get_opt(Some(b), "extensions"), e).and_then(|x| get(x, "fallback"))));
                if fallback {
                    buffers.push(Cow::Owned(Vec::new()));
                } else {
                    return err(format!("its geometry is in a separate file ({}): pick or drop the .gltf together with it, or export it as a single .glb", lossy(uri)));
                }
            }
        }
    }

    let json: &J = &root;
    let mut rd = Reader {
        json,
        buffers,
        files,
        faces_only,
        parts: Vec::new(),
        skipped: Vec::new(),
        warnings: Vec::new(),
        views: Vec::new(),
        lights: Vec::new(),
        lines: Vec::new(),
        clouds: Vec::new(),
        top_parts: Vec::new(),
        symbols: Vec::new(),
        symbol_of: HashMap::new(),
        symbolable: HashSet::new(),
        instances: Vec::new(),
        line_tags: Vec::new(),
        line_tag_at: HashMap::new(),
        textures: Vec::new(),
        texture_made: HashMap::new(),
        cutout_made: HashMap::new(),
    };
    let all_nodes: &[J] = list(get(json, "nodes")).unwrap_or(&[]);
    let scene_index = num(get(json, "scene")).unwrap_or(0.0);
    let scene = item(list(get(json, "scenes")), Some(scene_index));
    // the scene's root nodes, or, with no scene, every node no other node holds
    let mut held: HashSet<u64> = HashSet::new();
    for n in all_nodes {
        for c in nums(get(n, "children")).unwrap_or_default() {
            held.insert(key(c));
        }
    }
    let roots: Vec<f64> = match scene.and_then(|s| nums(get(s, "nodes"))) {
        Some(r) => r,
        None => (0..all_nodes.len()).map(|i| i as f64).filter(|&i| !held.contains(&key(i))).collect(),
    };
    // how often each mesh is placed, and whether a node placing it has extras; a reader that takes only parts gets no symbols
    let mut placed: Vec<(f64, f64, bool)> = Vec::new();
    let mut pos: HashMap<u64, usize> = HashMap::new();
    if !faces_only {
        for &i in &roots {
            if let Some(node) = rd.node(i) {
                rd.census(node, i, 0, &mut placed, &mut pos, &mut HashSet::new(), &mut 0);
            }
        }
        for &(index, times, extras) in &placed {
            let mesh = item(list(get(json, "meshes")), Some(index));
            let has_targets = list(get_opt(mesh, "primitives")).is_some_and(|ps| ps.iter().any(|p| list(get(p, "targets")).is_some_and(|t| !t.is_empty())));
            if mesh.is_some() && times >= 2.0 && !extras && !has_targets {
                rd.symbolable.insert(key(index));
            }
        }
    }
    for &i in &roots {
        if let Some(node) = rd.node(i) {
            rd.place(node, i, IDENTITY, 0, &mut HashSet::new(), &mut 0)?;
        }
    }
    // skins and animations are counted as left out: a skinned mesh is drawn at its bind pose, and no animation is played
    if let Some(s) = list(get(json, "skins")).filter(|s| !s.is_empty()) {
        rd.skipped.push(("skin".to_string(), s.len() as f64));
    }
    if let Some(a) = list(get(json, "animations")).filter(|a| !a.is_empty()) {
        rd.skipped.push(("animation".to_string(), a.len() as f64));
    }
    // the clouds keep 1 in n of their points past CLOUD_POINTS_MAX in all, evenly through the file
    let total: f64 = rd.clouds.iter().map(|c| (c.xyz.len() / 3) as f64).sum();
    let stride = cloud_stride(total, CLOUD_POINTS_MAX);
    if stride > 1.0 {
        rd.warn(u(&format!("kept 1 in {} of the {} points", js::num_to_string(stride), grouped(&js::num_to_string(total)))));
        let step = stride as usize;
        let mut seen = 0usize;
        for c in rd.clouds.iter_mut() {
            let count = c.xyz.len() / 3;
            let kept: Vec<usize> = (0..count).filter(|_| {
                let keep = seen % step == 0;
                seen += 1;
                keep
            }).collect();
            let mut xyz = Vec::with_capacity(kept.len() * 3);
            let mut rgb: Option<Vec<u8>> = c.rgb.as_ref().map(|_| Vec::with_capacity(kept.len() * 3));
            for &i in &kept {
                xyz.extend_from_slice(&c.xyz[3 * i..3 * i + 3]);
                if let (Some(out), Some(src)) = (rgb.as_mut(), c.rgb.as_ref()) {
                    out.extend_from_slice(&src[3 * i..3 * i + 3]);
                }
            }
            c.xyz = xyz;
            c.rgb = rgb;
        }
    }
    Ok(finish(&rd))
}

/// read.ts's return value, as the Value: the flat parts, or the tree when there are lines, points or symbols
fn build(rd: &Reader<'_>, flat: bool) -> Value {
    let skipped = rd.skipped.iter().fold(Obj::new(), |o, (k, n)| o.set(k, *n));
    let warnings: Vec<Vec<u16>> = {
        let mut seen: HashSet<Vec<u16>> = HashSet::new();
        rd.warnings.iter().filter(|w| seen.insert((*w).clone())).cloned().collect()
    };
    let textures: Option<Value> = (!rd.textures.is_empty()).then(|| Value::Arr(rd.textures.iter().map(|t| t.value()).collect()));
    let views: Option<Value> = (!rd.views.is_empty()).then(|| {
        Obj::new()
            .set("named", Value::Arr(rd.views.iter().map(|v| v.value()).collect()))
            .set("model", Value::Arr(Vec::new()))
            .into()
    });
    let warned: Option<Value> = (!warnings.is_empty()).then(|| Value::Arr(warnings.iter().map(|w| to_value(w)).collect()));
    if rd.lines.is_empty() && rd.clouds.is_empty() && rd.symbols.is_empty() {
        let parts: Vec<Value> = rd.parts.iter().map(|p| p.value(flat)).collect();
        let lights: Option<Value> = (!rd.lights.is_empty()).then(|| Value::Arr(rd.lights.iter().map(|l| l.value()).collect()));
        return Obj::new()
            .set("parts", Value::Arr(parts))
            .set("skipped", skipped)
            .set_opt("textures", textures)
            .set_opt("views", views)
            .set_opt("lights", lights)
            .set_opt("warnings", warned)
            .into();
    }
    // a tree: its top level holds the flat parts of the meshes that stay copies, turned to z up, with the instances, lines and points
    let tags: Vec<Value> = rd
        .line_tags
        .iter()
        .map(|(name, color)| {
            let o = Obj::new().set("name", to_value(name));
            match color {
                Some(c) => o.set("color", c.value()).into(),
                None => o.into(),
            }
        })
        .collect();
    let symbols: Vec<Value> = rd
        .symbols
        .iter()
        .map(|s| {
            let content = Obj::new()
                .set("parts", Value::Arr(s.parts.iter().map(|p| p.value(flat)).collect()))
                .set("groups", Value::Arr(Vec::new()))
                .set("instances", Value::Arr(Vec::new()));
            Obj::new().set("name", to_value(&s.name)).set("content", content).into()
        })
        .collect();
    let top_parts: Vec<Value> = rd
        .top_parts
        .iter()
        .map(|p| {
            let mut q = p.clone();
            turn_in_place(&mut q.xyz);
            q.value(flat)
        })
        .collect();
    let instances: Vec<Value> = rd
        .instances
        .iter()
        .map(|i| Obj::new().set("symbol", i.symbol as f64).set("matrix", Value::Nums(i.matrix.to_vec())).set_opt("name", i.name.as_ref().map(|n| to_value(n))).into())
        .collect();
    let mut top = Obj::new()
        .set("parts", Value::Arr(top_parts))
        .set("groups", Value::Arr(Vec::new()))
        .set("instances", Value::Arr(instances));
    if !rd.lines.is_empty() {
        let lines: Vec<Value> = rd
            .lines
            .iter()
            .map(|l| Obj::new().set("points", Value::Nums(turn_points(&l.points))).set("closed", l.closed).set("tag", to_value(&l.tag)).into())
            .collect();
        top = top.set("lines", Value::Arr(lines));
    }
    if !rd.clouds.is_empty() {
        let clouds: Vec<Value> = rd
            .clouds
            .iter()
            .filter(|c| !c.xyz.is_empty())
            .map(|c| {
                let o = Obj::new().set("name", to_value(&c.name)).set("tag", to_value(&c.tag)).set("xyz", Value::F64s(c.xyz.clone()));
                match &c.rgb {
                    Some(v) => o.set("rgb", Value::Bytes(v.clone())).into(),
                    None => o.into(),
                }
            })
            .collect();
        top = top.set("clouds", Value::Arr(clouds));
    }
    let lights: Option<Value> = (!rd.lights.is_empty()).then(|| Value::Arr(rd.lights.iter().map(|l| l.turned().value()).collect()));
    Obj::new()
        .set("parts", Value::Arr(Vec::new()))
        .set("skipped", skipped)
        .set("tree", Obj::new().set("symbols", Value::Arr(symbols)).set("top", top))
        .set("frame", Obj::new().set("mm", 1000.0).set("yUp", false))
        .set("tags", Value::Arr(tags))
        .set_opt("textures", textures)
        .set_opt("views", views)
        .set_opt("lights", lights)
        .set_opt("warnings", warned)
        .into()
}

/// toLocaleString("en") of a whole number's digits: a comma every three from the right
fn grouped(digits: &str) -> String {
    let mut out = String::new();
    for (i, c) in digits.chars().enumerate() {
        if i > 0 && (digits.len() - i) % 3 == 0 {
            out.push(',');
        }
        out.push(c);
    }
    out
}

/// mesh.ts's CLOUD_POINTS_MAX: the most points a reader brings in from one file's clouds; past it, 1 in n. Each reader of
/// clouds holds its own copy (not rodeo-format), so a change to it rebuilds only their modules.
const CLOUD_POINTS_MAX: f64 = 40_000_000.0;

/// mesh.ts's cloudStride: the 1-in-n stride that keeps at most `max` of `n` points (1 when they all fit).
fn cloud_stride(n: f64, max: f64) -> f64 {
    rodeo_format::js::max(1.0, (n / max).ceil())
}
