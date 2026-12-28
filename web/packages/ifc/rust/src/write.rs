//! ../src/write.ts in Rust, slice 6c: the gathered input (IfcInput, kept as the document's plain data), the helpers
//! (pictureFormat, layersKey, flatTopOf, unitReal, real, ifcValue, prismTriangles), and the Writer: the state writeIfc
//! keeps (its lines, next id, GUID pool, the owner history), the frame (the header lines through the building and
//! the Space map), the styles, the textured pieces, the face sets and tessellate. Each step gives the TypeScript's
//! lines and values to the bit; the probes (ops 48 to 65) run them against writeIfcInner's seam (probeIfc).


use crate::fx::HashMap;

use rodeo_format::earcut;
use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};

use crate::num;
use crate::polygons;
use crate::vwx_space::{self, Field};

/// A mesh the writer reads (Mesh3D's fields it uses): its object, layer, triangles (9 numbers each), uvs, colour,
/// opacity, texture, texture clamp, and the part and insert it belongs to.
#[derive(Clone, Debug)]
pub struct MeshIn {
    pub object_id: String,
    pub layer_id: String,
    pub triangles: Vec<f64>,
    pub uvs: Option<Vec<f64>>,
    pub color: String,
    pub opacity: f64,
    pub texture: f64,
    pub clamp_u: bool,
    pub clamp_v: bool,
    pub part_id: Option<String>,
    pub insert_id: Option<String>,
}

/// A record field as the writer reads it: name, kind (FieldKind, or none) and value (boolean, text or number), borrowed
/// from the field's Value. An object's parametric fields are read again for every wall it is set in (dimsOf, cutOf):
/// copying them each time was most of op 100's time on a drawing with doors and windows.
#[derive(Clone, Copy, Debug)]
pub struct FieldIn<'v> {
    pub name: &'v str,
    pub kind: Option<&'v str>,
    pub value: &'v Value,
}

/// A Space as the writer reads it: id, layer, plug-in format, its fields (each as the input's field object), and its
/// boundary ring (null when none).
#[derive(Clone, Debug)]
pub struct SpaceIn {
    pub id: String,
    pub layer_id: String,
    pub format: f64,
    pub fields: Vec<Value>,
    pub ring: Option<Vec<(f64, f64)>>,
}

impl SpaceIn {
    /// The Space's fields as the writer reads them.
    pub fn field_list(&self) -> Vec<FieldIn<'_>> {
        self.fields.iter().map(field_in).collect()
    }
}

/// What the writer reads of one object by its id: the object, its records, its wall and its slab (Values as the
/// gathering sends them: ObjectInfo, ObjectRecord[], WallInfo and SlabInfo, or null).
#[derive(Clone, Debug)]
pub struct EntryIn {
    pub id: String,
    pub object: Value,
    pub records: Value,
    pub wall: Value,
    pub slab: Value,
}

/// A line of a grid (GridLine): the object it is drawn by, its label and its corners in plan.
#[derive(Clone, Debug)]
pub struct GridLineIn {
    pub id: String,
    pub tag: String,
    pub points: Vec<(f64, f64)>,
}

/// Everything the writer reads (IfcInput): the version, the file name, `now` in milliseconds, the chosen layers, the
/// units, the layers, the storeys, the picture resources, the meshes, each layer's objects, its grid lines and its Spaces, the
/// entries by id, and the GUID pool (16 bytes a GUID; none when the caller gives none).
#[derive(Clone, Debug)]
pub struct IfcInput {
    pub version: String,
    pub file_name: String,
    pub now_ms: f64,
    pub layer_ids: Vec<String>,
    pub units: Option<String>,
    pub layers: Value,
    pub stories: Value,
    pub resources: Value,
    pub meshes: Vec<MeshIn>,
    pub layer_objects: Vec<(String, Value)>,
    pub grid_lines: Vec<(String, Vec<GridLineIn>)>,
    pub spaces_on: Vec<(String, Vec<SpaceIn>)>,
    pub entries: Vec<EntryIn>,
    pub guid_pool: Option<Vec<u8>>,
}

/// A picture the writer textures pieces with: its bytes and its IFC raster format.
#[derive(Clone, Debug)]
pub struct Picture {
    pub bytes: Vec<u8>,
    pub format: &'static str,
}

pub(crate) fn truthy(v: &Value) -> bool {
    match v {
        Value::Bool(b) => *b,
        Value::Num(x) => *x != 0.0 && !x.is_nan(),
        Value::Str(s) => !s.is_empty(),
        Value::Undefined | Value::Null => false,
        _ => true,
    }
}

fn opt_str(v: &Value) -> Option<String> {
    v.as_str().map(|s| s.to_string())
}

pub(crate) fn str_or_empty(v: &Value) -> String {
    v.as_str().unwrap_or("").to_string()
}

/// codecs' step21::step_string, with its common case written as one piece: printable ASCII with no quote and no
/// backslash (each such character is pushed as it is there, so the text is the quotes around it).
pub(crate) fn step_string(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 2);
    push_step(&mut out, s);
    out
}

/// step_string appended to `out` (the same text, with no String of its own).
pub(crate) fn push_step(out: &mut String, s: &str) {
    if s.bytes().all(|b| (0x20..0x7f).contains(&b) && b != b'\'' && b != b'\\') {
        out.push('\'');
        out.push_str(s);
        out.push('\'');
    } else {
        out.push_str(&rodeo_codecs::step21::step_string(s));
    }
}

pub(crate) fn arr(v: &Value) -> &[Value] {
    v.as_arr().unwrap_or(&[])
}

impl MeshIn {
    /// A Mesh3D as the gathering sends it (typed arrays crossing as they are).
    pub fn from_value(v: &Value) -> MeshIn {
        let uvs = match v.get("uvs") {
            Value::Undefined | Value::Null => None,
            u => Some(crate::nums(u)),
        };
        let clamp = v.get("textureClamp");
        MeshIn {
            object_id: str_or_empty(v.get("objectId")),
            layer_id: str_or_empty(v.get("layerId")),
            triangles: crate::nums(v.get("triangles")),
            uvs,
            color: str_or_empty(v.get("color")),
            opacity: num(v.get("opacity")),
            texture: num(v.get("texture")),
            clamp_u: truthy(clamp.get("u")),
            clamp_v: truthy(clamp.get("v")),
            part_id: opt_str(v.get("partId")),
            insert_id: opt_str(v.get("insertId")),
        }
    }

    /// from_value with the Value given up: its strings moved out, not copied.
    pub fn from_owned(mut v: Value) -> MeshIn {
        let uvs = match v.get("uvs") {
            Value::Undefined | Value::Null => None,
            u => Some(crate::nums(u)),
        };
        let clamp = v.get("textureClamp");
        let (clamp_u, clamp_v) = (truthy(clamp.get("u")), truthy(clamp.get("v")));
        MeshIn {
            object_id: take_str(&mut v, "objectId"),
            layer_id: take_str(&mut v, "layerId"),
            triangles: crate::nums(v.get("triangles")),
            uvs,
            color: take_str(&mut v, "color"),
            opacity: num(v.get("opacity")),
            texture: num(v.get("texture")),
            clamp_u,
            clamp_v,
            part_id: opt_str(v.get("partId")),
            insert_id: opt_str(v.get("insertId")),
        }
    }
}

/// The value at `key` of an object, moved out (Undefined left in its place), or a copy of what `get` gives for anything
/// else (a Map).
fn take_key(v: &mut Value, key: &str) -> Value {
    if let Value::Obj(kv) = v {
        return kv.iter_mut().find(|(k, _)| &**k == key).map(|(_, x)| x.take()).unwrap_or(Value::Undefined);
    }
    v.get(key).clone()
}

/// str_or_empty of the value at `key`, moved out.
fn take_str(v: &mut Value, key: &str) -> String {
    match take_key(v, key) {
        Value::Str(s) => s,
        _ => String::new(),
    }
}

/// The items of the array at `key`, moved out (none for anything else).
fn take_arr(v: &mut Value, key: &str) -> Vec<Value> {
    match take_key(v, key) {
        Value::Arr(a) => a,
        _ => Vec::new(),
    }
}

impl IfcInput {
    /// The gathered input from the Value gatherIfc gives (IfcInput's keys).
    pub fn from_value(v: &Value) -> IfcInput {
        IfcInput::from_owned(v.clone())
    }

    /// from_value with the Value given up: the layers, objects and entries are moved out of it, not copied (on a drawing
    /// of 8,048 objects the copies and their freeing were a fifth of op 100's time).
    pub fn from_owned(mut v: Value) -> IfcInput {
        let guid_pool = match take_key(&mut v, "guidPool") {
            Value::Bytes(b) => Some(b),
            _ => None,
        };
        IfcInput {
            version: take_str(&mut v, "version"),
            file_name: take_str(&mut v, "fileName"),
            now_ms: num(v.get("nowMs")),
            layer_ids: arr(v.get("layerIds")).iter().map(str_or_empty).collect(),
            units: opt_str(v.get("units")),
            layers: take_key(&mut v, "layers"),
            stories: take_key(&mut v, "stories"),
            resources: take_key(&mut v, "resources"),
            meshes: take_arr(&mut v, "meshes").into_iter().map(MeshIn::from_owned).collect(),
            layer_objects: take_arr(&mut v, "layerObjects").into_iter().map(|mut e| (take_str(&mut e, "layerId"), take_key(&mut e, "objects"))).collect(),
            grid_lines: arr(v.get("gridLines"))
                .iter()
                .map(|e| (str_or_empty(e.get("layerId")), arr(e.get("lines")).iter().map(grid_line_in).collect()))
                .collect(),
            spaces_on: arr(v.get("spacesOn"))
                .iter()
                .map(|e| (str_or_empty(e.get("layerId")), arr(e.get("spaces")).iter().map(space_in).collect()))
                .collect(),
            entries: take_arr(&mut v, "entries")
                .into_iter()
                .map(|mut e| EntryIn {
                    id: take_str(&mut e, "id"),
                    object: take_key(&mut e, "object"),
                    records: take_key(&mut e, "records"),
                    wall: take_key(&mut e, "wall"),
                    slab: take_key(&mut e, "slab"),
                })
                .collect(),
            guid_pool,
        }
    }
}

fn grid_line_in(v: &Value) -> GridLineIn {
    GridLineIn {
        id: str_or_empty(v.get("id")),
        tag: str_or_empty(v.get("tag")),
        points: arr(v.get("points")).iter().map(|p| (num(p.get("x")), num(p.get("y")))).collect(),
    }
}

fn space_in(v: &Value) -> SpaceIn {
    SpaceIn {
        id: str_or_empty(v.get("id")),
        layer_id: str_or_empty(v.get("layerId")),
        format: num(v.get("format")),
        fields: arr(v.get("fields")).to_vec(),
        ring: match v.get("ring") {
            Value::Arr(pts) => Some(pts.iter().map(|p| (num(p.get("x")), num(p.get("y")))).collect()),
            _ => None,
        },
    }
}

/// A field as the input gives it, borrowed.
pub(crate) fn field_in(v: &Value) -> FieldIn<'_> {
    FieldIn { name: v.get("name").as_str().unwrap_or(""), kind: v.get("kind").as_str(), value: v.get("value") }
}

/// JavaScript's String(v) for a plain value (what a template literal gives it), for the layer keys' parts.
fn js_text(v: &Value) -> String {
    match v {
        Value::Str(s) => s.clone(),
        Value::Num(x) => js::num_to_string(*x),
        Value::Bool(b) => (if *b { "true" } else { "false" }).to_string(),
        Value::Null => "null".to_string(),
        _ => "undefined".to_string(),
    }
}

/// pictureFormat (write.ts): the format of a picture's bytes as IFC names it, or None for any other image.
pub fn picture_format(bytes: &[u8]) -> Option<&'static str> {
    let b = |i: usize| bytes.get(i).copied();
    if b(0) == Some(0x89) && b(1) == Some(0x50) && b(2) == Some(0x4e) && b(3) == Some(0x47) {
        return Some("PNG");
    }
    if b(0) == Some(0xff) && b(1) == Some(0xd8) && b(2) == Some(0xff) {
        return Some("JPEG");
    }
    None
}

/// layersKey (write.ts): each component layer's name, start and thickness, joined.
pub fn layers_key(layers: &Value) -> String {
    arr(layers)
        .iter()
        .map(|l| format!("{}:{}:{}", js_text(l.get("name")), js::num_to_string(num(l.get("start"))), js::num_to_string(num(l.get("thickness")))))
        .collect::<Vec<_>>()
        .join(",")
}

/// flatTopOf (write.ts): a slab's top above its storey's elevation when its pieces' z runs over exactly its thickness.
pub fn flat_top_of(pieces: &[MeshIn], thickness: f64, elevation: f64) -> Option<f64> {
    let mut low = f64::INFINITY;
    let mut high = f64::NEG_INFINITY;
    for m in pieces {
        let mut i = 2;
        while i < m.triangles.len() {
            let z = m.triangles[i];
            if z < low {
                low = z;
            }
            if z > high {
                high = z;
            }
            i += 3;
        }
    }
    if low.is_finite() && (high - low - thickness).abs() < 0.01 {
        Some(high - elevation)
    } else {
        None
    }
}

/// A STEP real's text from a number's String (String(n)), appended to `out`: always with a point, and an exponent
/// as `E` (`1.E+21`).
fn push_real_text(out: &mut String, n: f64) {
    let start = out.len();
    js::push_num(out, n);
    // the first 'e' and whether there is a '.', found in one pass over the bytes just written
    let (exp_at, has_point) = {
        let mut exp_at = None;
        let mut has_point = false;
        for (i, &b) in out.as_bytes()[start..].iter().enumerate() {
            match b {
                b'e' if exp_at.is_none() => exp_at = Some(i),
                b'.' => has_point = true,
                _ => {}
            }
        }
        (exp_at, has_point)
    };
    match exp_at {
        None => {
            if !has_point {
                out.push('.');
            }
        }
        Some(i) => {
            let at = start + i;
            out.replace_range(at..at + 1, if has_point { "E" } else { ".E" });
        }
    }
}

/// unitReal (write.ts): a unit direction's component to 12 places, as a STEP real.
pub fn unit_real(v: f64) -> String {
    let r = js::round(v * 1e12) / 1e12;
    if r == 0.0 {
        return "0.".to_string();
    }
    let mut s = String::with_capacity(24);
    push_real_text(&mut s, r);
    s
}

/// real(v) (write.ts): the value to a ten-thousandth, as a STEP real.
pub fn real(v: f64) -> String {
    let mut s = String::with_capacity(24);
    push_real_text(&mut s, real_num(v));
    s
}

/// A written point's key: its three numbers' bits (each already real_num's, so -0 is 0, and finite).
fn point_key(xyz: &[f64; 3]) -> [u64; 3] {
    [xyz[0].to_bits(), xyz[1].to_bits(), xyz[2].to_bits()]
}

/// A written point's text, `(x,y,z)` with each number as real writes it.
/// Appends `n` in decimal, as String(n) writes a whole number (no format! machinery: the writer's ids and indexes).
pub(crate) fn push_usize(s: &mut String, mut n: usize) {
    let mut digits = [0u8; 20];
    let mut at = digits.len();
    loop {
        at -= 1;
        digits[at] = b'0' + (n % 10) as u8;
        n /= 10;
        if n == 0 {
            break;
        }
    }
    // the digits are ASCII, so the text is whole: one push of the slice, not a char at a time
    s.push_str(std::str::from_utf8(&digits[at..]).unwrap_or(""));
}

/// Appends the indexes, one-based as given, with commas between (`[1, 2, 3].join(",")`).
fn push_indexes(s: &mut String, ix: &[usize]) {
    for (k, &i) in ix.iter().enumerate() {
        if k > 0 {
            s.push(',');
        }
        push_usize(s, i);
    }
}

fn point_text(xyz: &[f64; 3]) -> String {
    let mut p = String::with_capacity(40);
    p.push('(');
    push_real_text(&mut p, xyz[0]);
    p.push(',');
    push_real_text(&mut p, xyz[1]);
    p.push(',');
    push_real_text(&mut p, xyz[2]);
    p.push(')');
    p
}

/// real(v, true) (write.ts): the value to a ten-thousandth, with negative zero made zero.
pub fn real_num(v: f64) -> f64 {
    // a finite value too large to scale by 1e4 is itself (rule 8: the TypeScript writes it, not Infinity)
    let scaled = js::round(v * 1e4) / 1e4;
    let r = if scaled.is_finite() { scaled } else { v };
    if r == 0.0 {
        0.0
    } else {
        r
    }
}

/// ifcValue (write.ts): a record field as IFC's typed value; `$` when it has none. A text with a lone surrogate is
/// handed to the TypeScript (its STEP string is the engine's).
pub fn if_value(kind: Option<&str>, value: &Value) -> Result<String, String> {
    check_if_value(value)?;
    let mut out = String::with_capacity(32);
    push_if_value(&mut out, kind, value);
    Ok(out)
}

/// Whether if_value can write the value: a text with a lone surrogate is handed to the TypeScript.
pub fn check_if_value(value: &Value) -> Result<(), String> {
    match value {
        Value::Str16(_) => Err(to_typescript("a text with a lone surrogate")),
        _ => Ok(()),
    }
}

/// if_value appended to `out` (the same text, with no String of its own) for a value check_if_value let through.
pub fn push_if_value(out: &mut String, kind: Option<&str>, value: &Value) {
    match value {
        Value::Bool(b) => out.push_str(if *b { "IFCBOOLEAN(.T.)" } else { "IFCBOOLEAN(.F.)" }),
        Value::Str(s) => {
            if kind == Some("other") {
                out.push('$');
            } else {
                out.push_str("IFCLABEL(");
                push_step(out, s);
                out.push(')');
            }
        }
        Value::Num(x) if x.is_finite() => {
            // an integer field is an IfcInteger (Math.round, as write.ts: a whole number a JS safe integer)
            if kind == Some("integer") {
                let r = (*x + 0.5).floor();
                if r.abs() <= 9007199254740991.0 {
                    out.push_str(&format!("IFCINTEGER({})", r as i64));
                    return;
                }
            }
            out.push_str("IFCREAL(");
            push_real_text(out, real_num(*x));
            out.push(')');
        }
        _ => out.push('$'),
    }
}

/// prismTriangles (write.ts): the triangles (9 numbers each, mm, z up) of a prism over `ring` from z0 to z1, each of
/// its faces cut by earcut.
pub fn prism_triangles(ring: &[(f64, f64)], z0: f64, z1: f64) -> Vec<f64> {
    let mut out: Vec<f64> = Vec::new();
    for face in vwx_space::prism_faces(ring, z0, z1) {
        let mut flat: Vec<f64> = Vec::new();
        let mut k = 0;
        while k < face.len() {
            flat.push(face[k]);
            flat.push(face[k + 1]);
            k += 3;
        }
        let index = earcut::earcut(&flat, &[], 2);
        let mut t = 0;
        while t < index.len() {
            for &corner in &index[t..(t + 3).min(index.len())] {
                out.push(face[3 * corner]);
                out.push(face[3 * corner + 1]);
                out.push(face[3 * corner + 2]);
            }
            t += 3;
        }
    }
    out
}

/// The writer's fields of a Space, as vwx's space helpers read them (the first of a name is what measured reads).
pub fn space_fields(s: &SpaceIn) -> Vec<Field<'_>> {
    s.fields.iter().map(field_in).map(|f| Field { name: f.name, value: f.value, kind: f.kind }).collect()
}

/// The colour of a `#rrggbb` text as the TypeScript reads it: parseInt of its first six digits, or 0 when none.
fn colour_number(colour: &str) -> f64 {
    let hex = js::slice_str(&colour.replacen('#', "", 1), 0.0, 6.0);
    let n = js::parse_int(&hex, 16);
    if n.is_nan() || n == 0.0 {
        0.0
    } else {
        n
    }
}

/// The three channels of a colour as STEP reals, as the TypeScript's real(((n >> 16) & 255) / 255) etc. give them.
fn channels(colour: &str) -> (String, String, String) {
    let n = js::to_int32(colour_number(colour));
    (
        real((((n >> 16) & 255) as f64) / 255.0),
        real((((n >> 8) & 255) as f64) / 255.0),
        real(((n & 255) as f64) / 255.0),
    )
}

/// The Writer: writeIfc's state. `input` is what it reads; `lines` the lines it has written (each `#id=ENTITY;`).
pub struct Writer<'a> {
    pub(crate) input: &'a IfcInput,
    pub(crate) is2x3: bool,
    pub(crate) is4x3: bool,
    pool_at: usize,
    pub lines: Vec<String>,
    next: usize,
    pub(crate) owner: String,
    /// the frame's origin placement and its Body sub-context (write.ts's placement and body)
    pub(crate) placement: String,
    pub(crate) body: String,
    entries: HashMap<&'a str, &'a EntryIn>,
    rings: HashMap<String, Option<Vec<(f64, f64)>>>,
    pub(crate) spaces: HashMap<String, &'a SpaceIn>,
    pub(crate) used_guids: crate::fx::HashSet<String>,
    pub(crate) first_of: HashMap<String, String>,
    pub(crate) wall_of: HashMap<String, String>,
    /// wall_of's keys in the order they were first set (a JavaScript Map's order, which the cut-outs sum in)
    pub(crate) wall_order: Vec<String>,
    pub(crate) by_layer: Vec<(String, Vec<(String, Vec<&'a MeshIn>)>)>,
    /// each key's index in its layer's by_layer list, a map a layer, in by_layer's order
    pub(crate) piece_at: Vec<HashMap<String, usize>>,
    pub(crate) spaces_on: Vec<(&'a str, Vec<&'a SpaceIn>)>,
    styles: HashMap<String, String>,
    pub(crate) pictures: HashMap<u64, Picture>,
    blobs: HashMap<String, String>,
    textured_styles: HashMap<String, String>,
    /// the layer sets made so far, by build-up (layerSets in write.ts)
    pub(crate) layer_sets: HashMap<String, crate::write_sets::LayerSet>,
    /// the types made so far, in order (typed in write.ts), and each one's index by key
    pub(crate) typed: Vec<crate::write_sets::TypeEntry>,
    pub(crate) typed_at: HashMap<String, usize>,
    /// the building and its local placement (write.ts's building and buildingPlace), set by the frame
    pub(crate) building: String,
    pub(crate) building_place: String,
    /// each object's parametric fields, by id, read once (fieldsOf and dimsOf read them for every wall an opening is in)
    params: std::cell::RefCell<HashMap<String, std::rc::Rc<Vec<FieldIn<'a>>>>>,
    /// cutsIn by wall, made on its first use (the pieces have set every wall by then, as write.ts makes it once)
    pub(crate) cuts: std::cell::RefCell<Option<HashMap<String, Vec<f64>>>>,
}

impl<'a> Writer<'a> {
    /// A writer for `input`, with no lines yet (its frame is written by `frame`).
    pub fn new(input: &'a IfcInput) -> Writer<'a> {
        let mut entries = HashMap::default();
        for e in &input.entries {
            entries.insert(e.id.as_str(), e);
        }
        Writer {
            input,
            is2x3: input.version == "2x3",
            is4x3: input.version == "4x3",
            pool_at: 0,
            lines: Vec::new(),
            next: 1,
            owner: "$".to_string(),
            placement: String::new(),
            body: String::new(),
            entries,
            rings: HashMap::default(),
            spaces: HashMap::default(),
            used_guids: crate::fx::HashSet::default(),
            first_of: HashMap::default(),
            params: std::cell::RefCell::new(HashMap::default()),
            cuts: std::cell::RefCell::new(None),
            wall_of: HashMap::default(),
            wall_order: Vec::new(),
            by_layer: Vec::new(),
            piece_at: Vec::new(),
            spaces_on: Vec::new(),
            styles: HashMap::default(),
            pictures: HashMap::default(),
            blobs: HashMap::default(),
            textured_styles: HashMap::default(),
            layer_sets: HashMap::default(),
            typed: Vec::new(),
            typed_at: HashMap::default(),
            building: String::new(),
            building_place: String::new(),
        }
    }

    /// add (write.ts): writes `entity` as the next line and returns its id (`#n`).
    pub fn add(&mut self, entity: &str) -> String {
        self.add_with(|line| line.push_str(entity), entity.len())
    }

    /// add, with the entity text written by `f` into the line itself (the same line `add` makes of that text, but no
    /// String of its own for the text); `size` is about how long the text is.
    pub fn add_with(&mut self, f: impl FnOnce(&mut String), size: usize) -> String {
        let mut id = String::with_capacity(8);
        id.push('#');
        push_usize(&mut id, self.next);
        self.next += 1;
        let mut line = String::with_capacity(id.len() + size + 2);
        line.push_str(&id);
        line.push('=');
        f(&mut line);
        line.push(';');
        self.lines.push(line);
        id
    }

    /// takeBytes (write.ts): the next 16 bytes of the GUID pool. Without a pool the TypeScript draws its own, so this
    /// hands the file to the TypeScript.
    pub(crate) fn take_bytes(&mut self) -> Result<[u8; 16], String> {
        let pool = match &self.input.guid_pool {
            Some(p) => p,
            None => return Err(to_typescript("no GUID pool: the engine draws the GUIDs")),
        };
        if self.pool_at + 16 > pool.len() {
            return Err("IFC GUID pool ran out".to_string());
        }
        let mut out = [0u8; 16];
        out.copy_from_slice(&pool[self.pool_at..self.pool_at + 16]);
        self.pool_at += 16;
        Ok(out)
    }

    /// guidFor (write.ts): the GlobalId of a UUID's 32 hex digits, else of the next 16 pool bytes.
    pub fn guid_for(&mut self, uuid: Option<&str>) -> Result<String, String> {
        // no UUID is no hex digits: the pool's bytes (no text is made for an empty UUID)
        if let Some(u) = uuid {
            let hex: String = u.chars().filter(|c| c.is_ascii_hexdigit()).collect();
            if hex.len() == 32 {
                return Ok(crate::guid::ifc_guid(Some(&hex), &[]));
            }
        }
        let bytes = self.take_bytes()?;
        Ok(crate::guid::ifc_guid(None, &bytes))
    }

    /// root (write.ts): a rooted entity's GlobalId and owner history, the start of its attributes.
    pub fn root(&self, guid: &str) -> String {
        let mut s = String::with_capacity(guid.len() + self.owner.len() + 3);
        s.push('\'');
        s.push_str(guid);
        s.push_str("',");
        s.push_str(&self.owner);
        s
    }

    /// entryOf (write.ts): the entry gathered for `id`.
    pub fn entry_of(&self, id: &str) -> Result<&'a EntryIn, String> {
        match self.entries.get(id) {
            Some(e) => Ok(*e),
            None => Err(format!("IFC writer: {id} was not gathered")),
        }
    }

    /// The fields of the object's parametric record (`recordsOf(id).find(r => r.parametric)?.fields ?? []`), read once
    /// per object and shared after.
    pub fn params_of(&self, id: &str) -> Result<std::rc::Rc<Vec<FieldIn<'a>>>, String> {
        if let Some(f) = self.params.borrow().get(id) {
            return Ok(f.clone());
        }
        let f = std::rc::Rc::new(crate::write_space::parametric_fields(self.records_of(id)?));
        self.params.borrow_mut().insert(id.to_string(), f.clone());
        Ok(f)
    }

    /// recordsOf, objectOf, wallInfoOf and slabInfoOf (write.ts): one part of an entry.
    pub fn records_of(&self, id: &str) -> Result<&'a Value, String> {
        Ok(&self.entry_of(id)?.records)
    }

    pub fn object_of(&self, id: &str) -> Result<&'a Value, String> {
        Ok(&self.entry_of(id)?.object)
    }

    pub fn wall_info_of(&self, id: &str) -> Result<&'a Value, String> {
        Ok(&self.entry_of(id)?.wall)
    }

    pub fn slab_info_of(&self, id: &str) -> Result<&'a Value, String> {
        Ok(&self.entry_of(id)?.slab)
    }

    /// objectsOn (write.ts): a layer's objects as objects(layerId) listed them (none when not gathered).
    pub fn objects_on(&self, layer_id: &str) -> &'a [Value] {
        self.input.layer_objects.iter().find(|(id, _)| id.as_str() == layer_id).map(|(_, v)| arr(v)).unwrap_or(&[])
    }

    /// ringOf (write.ts): a Space's boundary ring, or None.
    pub fn ring_of(&self, id: &str) -> Option<Vec<(f64, f64)>> {
        self.rings.get(id).cloned().flatten()
    }

    /// The frame (writeIfc's first lines): the owner history of IFC2X3, the placements, the context, the units, the
    /// project, site and building with their aggregates; then the Space map and the pictures (no lines of their own).
    pub fn frame(&mut self) -> Result<(), String> {
        if self.is2x3{
            let secs = js::num_to_string((self.input.now_ms / 1000.0).floor());
            let person = self.add("IFCPERSON($,'Rodeo',$,$,$,$,$,$)");
            let org = self.add("IFCORGANIZATION($,'Rodeo',$,$,$)");
            let app = self.add(&format!("IFCAPPLICATION({org},'','Rodeo','Rodeo')"));
            let user = self.add(&format!("IFCPERSONANDORGANIZATION({person},{org},$)"));
            self.owner = self.add(&format!("IFCOWNERHISTORY({user},{app},$,.ADDED.,$,$,$,{secs})"));
        }
        let origin = self.add("IFCCARTESIANPOINT((0.,0.,0.))");
        let placement = self.add(&format!("IFCAXIS2PLACEMENT3D({origin},$,$)"));
        self.placement = placement.clone();
        let context = self.add(&format!("IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,{placement},$)"));
        self.body = self.add(&format!("IFCGEOMETRICREPRESENTATIONSUBCONTEXT('Body','Model',*,*,*,*,{context},$,.MODEL_VIEW.,$)"));
        let si = [
            self.add("IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.)"),
            self.add("IFCSIUNIT(*,.AREAUNIT.,$,.SQUARE_METRE.)"),
            self.add("IFCSIUNIT(*,.VOLUMEUNIT.,$,.CUBIC_METRE.)"),
            self.add("IFCSIUNIT(*,.PLANEANGLEUNIT.,$,.RADIAN.)"),
        ];
        let units = self.add(&format!("IFCUNITASSIGNMENT(({}))", si.join(",")));
        let file_name = self.input.file_name.clone();
        let stem = match file_name.rfind('.') {
            Some(i) => &file_name[..i],
            None => file_name.as_str(),
        };
        let title = if stem.is_empty() { "Project".to_string() } else { stem.to_string() };
        let g = self.guid_for(None)?;
        let root = self.root(&g);
        let project = self.add(&format!("IFCPROJECT({root},{},$,$,$,$,({context}),{units})", step_string(&title)));
        let site_place = self.add(&format!("IFCLOCALPLACEMENT($,{placement})"));
        let g = self.guid_for(None)?;
        let root = self.root(&g);
        let site = self.add(&format!("IFCSITE({root},'Site',$,$,{site_place},$,$,.ELEMENT.,$,$,$,$,$)"));
        let building_place = self.add(&format!("IFCLOCALPLACEMENT({site_place},{placement})"));
        self.building_place = building_place.clone();
        let g = self.guid_for(None)?;
        let root = self.root(&g);
        let building = self.add(&format!("IFCBUILDING({root},{},$,$,{building_place},$,$,.ELEMENT.,$,$,$)", step_string(&title)));
        self.building = building.clone();
        let g = self.guid_for(None)?;
        let root = self.root(&g);
        self.add(&format!("IFCRELAGGREGATES({root},$,$,{project},({site}))"));
        let g = self.guid_for(None)?;
        let root = self.root(&g);
        self.add(&format!("IFCRELAGGREGATES({root},$,$,{site},({building}))"));

        // the Space objects on these layers (no lines): their rings, their list per layer and each Space by id
        let input = self.input;
        for (layer, spaces) in &input.spaces_on {
            if spaces.is_empty() {
                continue;
            }
            let mut list: Vec<&'a SpaceIn> = Vec::new();
            for sp in spaces {
                self.rings.insert(sp.id.clone(), sp.ring.clone());
                self.spaces.insert(sp.id.clone(), sp);
                list.push(sp);
            }
            match self.spaces_on.iter_mut().find(|(l, _)| *l == layer.as_str()) {
                Some(slot) => slot.1 = list,
                None => self.spaces_on.push((layer.as_str(), list)),
            }
        }
        if !self.is2x3 {
            // the pictures the textured pieces show: each texture with a PNG or JPEG image (none in IFC2X3)
            for r in arr(&input.resources) {
                if r.get("kind").as_str() != Some("texture") {
                    continue;
                }
                if let Value::Bytes(bytes) = r.get("image") {
                    if let Some(format) = picture_format(bytes) {
                        self.pictures.insert(js::map_key(num(r.get("index"))), Picture { bytes: bytes.clone(), format });
                    }
                }
            }
        }
        Ok(())
    }

    /// styleOf (write.ts): a colour's surface style, cached per colour and opacity. IFC2X3 styles a face through a
    /// presentation style assignment and a rendering; the later versions through the shading alone.
    pub fn style_of(&mut self, m: &MeshIn) -> String {
        let key = format!("{}/{}", m.color, js::num_to_string(m.opacity));
        if let Some(s) = self.styles.get(&key) {
            return s.clone();
        }
        let (r, g, b) = channels(&m.color);
        let rgb = self.add(&format!("IFCCOLOURRGB($,{r},{g},{b})"));
        let s = if self.is2x3 {
            let rendering = self.add(&format!("IFCSURFACESTYLERENDERING({rgb},{},$,$,$,$,$,$,.FLAT.)", real(1.0 - m.opacity)));
            let surface = self.add(&format!("IFCSURFACESTYLE($,.BOTH.,({rendering}))"));
            self.add(&format!("IFCPRESENTATIONSTYLEASSIGNMENT(({surface}))"))
        } else {
            let shading = self.add(&format!("IFCSURFACESTYLESHADING({rgb},{})", real(1.0 - m.opacity)));
            self.add(&format!("IFCSURFACESTYLE($,.BOTH.,({shading}))"))
        };
        self.styles.insert(key, s.clone());
        s
    }

    /// texturedStyleOf (write.ts): the picture's blob (once per picture and repeat setting) and the surface style with
    /// textures (once per colour, opacity, picture and repeat setting). Returns (style, blob).
    pub fn textured_style_of(&mut self, m: &MeshIn, picture: &Picture) -> (String, String) {
        let repeat_s = if m.clamp_u { ".F." } else { ".T." };
        let repeat_t = if m.clamp_v { ".F." } else { ".T." };
        let texture = js::num_to_string(m.texture);
        let key = format!("{}/{}/{}/{}{}", m.color, js::num_to_string(m.opacity), texture, repeat_s, repeat_t);
        let blob_key = format!("{}/{}{}", texture, repeat_s, repeat_t);
        let blob = match self.blobs.get(&blob_key) {
            Some(b) => b.clone(),
            None => {
                let hex: String = picture.bytes.iter().map(|b| format!("{:02x}", b)).collect::<String>().to_uppercase();
                let b = self.add(&format!("IFCBLOBTEXTURE({repeat_s},{repeat_t},'DIFFUSE',$,$,'{}',\"0{hex}\")", picture.format));
                self.blobs.insert(blob_key, b.clone());
                b
            }
        };
        if let Some(style) = self.textured_styles.get(&key) {
            return (style.clone(), blob);
        }
        let (r, g, b) = channels(&m.color);
        let rgb = self.add(&format!("IFCCOLOURRGB($,{r},{g},{b})"));
        let shading = self.add(&format!("IFCSURFACESTYLESHADING({rgb},{})", real(1.0 - m.opacity)));
        let with_textures = self.add(&format!("IFCSURFACESTYLEWITHTEXTURES(({blob}))"));
        let style = self.add(&format!("IFCSURFACESTYLE($,.BOTH.,({shading},{with_textures}))"));
        self.textured_styles.insert(key, style.clone());
        (style, blob)
    }

    /// texturedSet (write.ts): a textured piece's triangles as a triangulated face set with an
    /// IfcIndexedTriangleTextureMap over it. None when the uvs don't match the triangles or none is left.
    pub fn textured_set(&mut self, m: &MeshIn, elevation: f64, dx: f64, dy: f64, turn: f64, blob: &str) -> Option<String> {
        let uvs = m.uvs.as_ref()?;
        if (uvs.len() as f64) != (m.triangles.len() as f64 / 9.0) * 6.0 {
            return None;
        }
        let cos = js::cos(turn);
        let sin = js::sin(turn);
        let tri = |i: usize| m.triangles.get(i).copied().unwrap_or(f64::NAN);
        let uv = |i: usize| uvs.get(i).copied().unwrap_or(f64::NAN);
        let mut at: HashMap<[u64; 3], usize> = HashMap::default();
        let mut coords: Vec<String> = Vec::new();
        let mut rows: Vec<String> = Vec::new();
        let mut pairs: Vec<String> = Vec::new();
        let mut tex_rows: Vec<String> = Vec::new();
        let mut i = 0usize;
        // whole triangles only, as write.ts: a short tail past the last nine numbers is no triangle
        while i + 9 <= m.triangles.len() {
            let base = (i / 9) * 6;
            // the corners' written coordinates first: a triangle with a coordinate, or a (u, v), that is NaN or infinite is
            // left out whole (the file would write NaN. or Infinity. for it; write.ts does the same)
            let mut xyzs: Vec<[f64; 3]> = Vec::with_capacity(3);
            for k in [0usize, 3, 6] {
                let x = tri(i + k) - dx;
                let y = tri(i + k + 1) - dy;
                xyzs.push([real_num(x * cos + y * sin), real_num(y * cos - x * sin), real_num(tri(i + k + 2) - elevation)]);
            }
            let finite = xyzs.iter().all(|xyz| xyz.iter().all(|v| v.is_finite())) && (0..6).all(|j| uv(base + j).is_finite());
            if !finite {
                i += 9;
                continue;
            }
            let mut corner: Vec<usize> = Vec::with_capacity(3);
            for xyz in &xyzs {
                // keyed by the numbers' bits, as tessellate's points
                let n = *at.entry(point_key(xyz)).or_insert_with(|| {
                    coords.push(point_text(xyz));
                    coords.len()
                });
                corner.push(n);
            }
            if corner[0] != corner[1] && corner[1] != corner[2] && corner[0] != corner[2] {
                rows.push(format!("({})", corner.iter().map(|c| c.to_string()).collect::<Vec<_>>().join(",")));
                for c in 0..3 {
                    pairs.push(format!("({},{})", real(uv(base + 2 * c)), real(uv(base + 2 * c + 1))));
                }
                let k = rows.len();
                tex_rows.push(format!("({},{},{})", 3 * k - 2, 3 * k - 1, 3 * k));
            }
            i += 9;
        }
        if rows.is_empty() {
            return None;
        }
        let trailer = if self.is4x3 { ",$" } else { "" };
        let points = self.add(&format!("IFCCARTESIANPOINTLIST3D(({}){trailer})", coords.join(",")));
        let set = self.add(&format!("IFCTRIANGULATEDFACESET({points},$,.F.,({}),$)", rows.join(",")));
        let tex_list = self.add(&format!("IFCTEXTUREVERTEXLIST(({}))", pairs.join(",")));
        self.add(&format!("IFCINDEXEDTRIANGLETEXTUREMAP(({blob}),{set},{tex_list},({}))", tex_rows.join(",")));
        Some(set)
    }

    /// faceSet (write.ts): the triangles as one representation item: a face-based surface model of poly loops in
    /// IFC2X3, else a polygonal face set (faces with holes as IfcIndexedPolygonalFaceWithVoids).
    pub fn face_set(&mut self, coords: &[String], corners: &[[usize; 3]], pts: &[[f64; 3]]) -> String {
        if self.is2x3 {
            let points: Vec<String> = coords.iter().map(|p| self.add(&format!("IFCCARTESIANPOINT({p})"))).collect();
            let mut faces: Vec<String> = Vec::new();
            for c in corners {
                let refs: Vec<String> = c.iter().map(|k| points[k - 1].clone()).collect();
                let loop_id = self.add(&format!("IFCPOLYLOOP(({}))", refs.join(",")));
                let bound = self.add(&format!("IFCFACEOUTERBOUND({loop_id},.T.)"));
                faces.push(self.add(&format!("IFCFACE(({bound}))")));
            }
            let shell = self.add(&format!("IFCOPENSHELL(({}))", faces.join(",")));
            return self.add(&format!("IFCFACEBASEDSURFACEMODEL(({shell}))"));
        }
        let trailer = if self.is4x3 { ",$" } else { "" };
        let mut list = String::with_capacity(coords.iter().map(|c| c.len() + 1).sum::<usize>() + 32);
        list.push_str("IFCCARTESIANPOINTLIST3D((");
        for (k, c) in coords.iter().enumerate() {
            if k > 0 {
                list.push(',');
            }
            list.push_str(c);
        }
        list.push(')');
        list.push_str(trailer);
        list.push(')');
        let points = self.add(&list);
        let tris: Vec<[usize; 3]> = corners.iter().map(|c| [c[0] - 1, c[1] - 1, c[2] - 1]).collect();
        let mut faces = String::new();
        let mut text = String::new();
        for (n, f) in polygons::polygon_faces(pts, &tris).into_iter().enumerate() {
            text.clear();
            if f.holes.is_empty() {
                text.push_str("IFCINDEXEDPOLYGONALFACE((");
                push_indexes(&mut text, &f.outer);
                text.push_str("))");
            } else {
                text.push_str("IFCINDEXEDPOLYGONALFACEWITHVOIDS((");
                push_indexes(&mut text, &f.outer);
                text.push_str("),(");
                for (k, h) in f.holes.iter().enumerate() {
                    if k > 0 {
                        text.push(',');
                    }
                    text.push('(');
                    push_indexes(&mut text, h);
                    text.push(')');
                }
                text.push_str("))");
            }
            if n > 0 {
                faces.push(',');
            }
            faces.push_str(&self.add(&text));
        }
        self.add(&format!("IFCPOLYGONALFACESET({points},$,({faces}),$)"))
    }

    /// tessellate (write.ts): an object's triangles (9 numbers each, absolute z) as one face set, about the placement's
    /// origin (dx, dy) and turned by `turn`, with the storey at `elevation`. None when no triangle is a face.
    pub fn tessellate(&mut self, t: &[f64], elevation: f64, dx: f64, dy: f64, turn: f64) -> Option<String> {
        let cos = js::cos(turn);
        let sin = js::sin(turn);
        let get = |i: usize| t.get(i).copied().unwrap_or(f64::NAN);
        let mut at: HashMap<[u64; 3], usize> = HashMap::default();
        let mut coords: Vec<String> = Vec::new();
        let mut pts: Vec<[f64; 3]> = Vec::new();
        let mut corners: Vec<[usize; 3]> = Vec::with_capacity(t.len() / 9);
        let mut i = 0usize;
        // whole triangles only, as write.ts: a short tail past the last nine numbers is no triangle
        while i + 9 <= t.len() {
            // a triangle with a coordinate that is NaN or infinite is left out whole: the file would write NaN. or Infinity. for it
            let mut xyzs = [[0.0f64; 3]; 3];
            for (c, k) in [0usize, 3, 6].into_iter().enumerate() {
                let x = get(i + k) - dx;
                let y = get(i + k + 1) - dy;
                xyzs[c] = [real_num(x * cos + y * sin), real_num(y * cos - x * sin), real_num(get(i + k + 2) - elevation)];
            }
            if !xyzs.iter().all(|xyz| xyz.iter().all(|v| v.is_finite())) {
                i += 9;
                continue;
            }
            let mut corner = [0usize; 3];
            for (c, xyz) in xyzs.into_iter().enumerate() {
                // the point's text is a function of its three numbers, and no two numbers print alike (real_num made -0
                // zero; NaN and the infinities were left out above): so its numbers' bits are its text's key
                let n = *at.entry(point_key(&xyz)).or_insert_with(|| {
                    coords.push(point_text(&xyz));
                    pts.push(xyz);
                    coords.len()
                });
                corner[c] = n;
            }
            if corner[0] != corner[1] && corner[1] != corner[2] && corner[0] != corner[2] {
                corners.push(corner);
            }
            i += 9;
        }
        if corners.is_empty() {
            return None;
        }
        Some(self.face_set(&coords, &corners, &pts))
    }

    /// repType (write.ts): the representation's type.
    pub fn rep_type(&self) -> &'static str {
        if self.is2x3 {
            "FaceBasedSurfaceModel"
        } else {
            "Tessellation"
        }
    }
}

/// A probe's picture (`{bytes, format}`).
fn picture_of(v: &Value) -> Picture {
    let bytes = match v.get("bytes") {
        Value::Bytes(b) => b.clone(),
        _ => Vec::new(),
    };
    let format = if v.get("format").as_str() == Some("JPEG") { "JPEG" } else { "PNG" };
    Picture { bytes, format }
}

/// The result object of a probe: its value and the lines written.
pub(crate) fn probed(result: Value, lines: &[String]) -> Value {
    Value::Obj(Obj::new().set("result", result).set("lines", Value::Arr(lines.iter().map(|l| Value::Str(l.clone())).collect())).0)
}

pub(crate) fn opt_value(v: Option<String>) -> Value {
    match v {
        Some(s) => Value::Str(s),
        None => Value::Null,
    }
}

fn opt_num(x: Option<f64>) -> Value {
    match x {
        Some(n) => Value::Num(n),
        None => Value::Null,
    }
}

/// The probe operations (48 to 65) the checks call (ifcWriteWasm.check.ts). Ops 49 to 56 are the helpers; the others
/// build a Writer from the gathered input in `ifc`, run the frame and one step, and return the step's result with the
/// lines written so far.
pub fn probe(op: u32, input: &Value) -> Result<Value, String> {
    match op {
        49 => {
            let bytes = input.get("bytes").as_bytes().unwrap_or(&[]);
            return Ok(match picture_format(bytes) {
                Some(f) => Value::Str(f.to_string()),
                None => Value::Null,
            });
        }
        50 => return Ok(Value::Str(layers_key(input.get("layers")))),
        51 => {
            let pieces: Vec<MeshIn> = arr(input.get("pieces")).iter().map(MeshIn::from_value).collect();
            return Ok(opt_num(flat_top_of(&pieces, num(input.get("thickness")), num(input.get("elevation")))));
        }
        52 => return Ok(Value::Str(unit_real(num(input)))),
        53 => return Ok(Value::Str(real(num(input)))),
        54 => return Ok(Value::Num(real_num(num(input)))),
        55 => {
            let f = field_in(input.get("field"));
            return if_value(f.kind.as_deref(), &f.value).map(Value::Str);
        }
        56 => {
            let ring: Vec<(f64, f64)> = arr(input.get("ring")).iter().map(|p| (num(p.get("x")), num(p.get("y")))).collect();
            return Ok(Value::Nums(prism_triangles(&ring, num(input.get("z0")), num(input.get("z1")))));
        }
        78 => return Ok(crate::write_props::probe_space(input)),
        _ => {}
    }
    let ifc = IfcInput::from_value(input.get("ifc"));
    let mut w = Writer::new(&ifc);
    w.frame()?;
    w.pieces()?;
    if (79..=90).contains(&op) {
        return crate::write_sets::probe_sets(op, input, &mut w);
    }
    if (91..=99).contains(&op) {
        return crate::write_space::probe_space_ops(op, input, &mut w);
    }
    if (66..=77).contains(&op) {
        let result = crate::write_props::probe_props(op, input, &mut w)?;
        return Ok(probed(result, &w.lines));
    }
    match op {
        48 => Ok(probed(Value::Null, &w.lines)),
        57 => {
            let m = MeshIn::from_value(input.get("mesh"));
            let s = w.style_of(&m);
            Ok(probed(Value::Str(s), &w.lines))
        }
        58 => {
            let m = MeshIn::from_value(input.get("mesh"));
            let (style, blob) = w.textured_style_of(&m, &picture_of(input.get("picture")));
            Ok(probed(Value::Obj(Obj::new().set("style", style).set("blob", blob).0), &w.lines))
        }
        59 => {
            let m = MeshIn::from_value(input.get("mesh"));
            let set = w.textured_set(
                &m,
                num(input.get("elevation")),
                num(input.get("dx")),
                num(input.get("dy")),
                num(input.get("turn")),
                input.get("blob").as_str().unwrap_or(""),
            );
            Ok(probed(opt_value(set), &w.lines))
        }
        60 => {
            let coords: Vec<String> = arr(input.get("coords")).iter().map(str_or_empty).collect();
            let corners: Vec<[usize; 3]> = arr(input.get("corners")).iter().map(|c| {
                let n = crate::nums(c);
                [n[0] as usize, n[1] as usize, n[2] as usize]
            }).collect();
            let pts: Vec<[f64; 3]> = arr(input.get("pts")).iter().map(|p| {
                let n = crate::nums(p);
                [n[0], n[1], n[2]]
            }).collect();
            let set = w.face_set(&coords, &corners, &pts);
            Ok(probed(Value::Str(set), &w.lines))
        }
        61 => {
            let t = crate::nums(input.get("t"));
            let set = w.tessellate(&t, num(input.get("elevation")), num(input.get("dx")), num(input.get("dy")), num(input.get("turn")));
            Ok(probed(opt_value(set), &w.lines))
        }
        62 => {
            let g = w.guid_for(input.get("uuid").as_str())?;
            Ok(probed(Value::Str(g), &w.lines))
        }
        63 => Ok(probed(Value::Str(w.root(input.get("guid").as_str().unwrap_or(""))), &w.lines)),
        64 => {
            let id = w.add(input.get("entity").as_str().unwrap_or(""));
            Ok(probed(Value::Str(id), &w.lines))
        }
        65 => Ok(probed(Value::Str(w.rep_type().to_string()), &w.lines)),
        _ => Err(format!("no operation {op}")),
    }
}
