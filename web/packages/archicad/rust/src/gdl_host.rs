//! host.ts in Rust (slice G4 of the archicad port): makeLibrary indexes the project's packed library parts, and runPart runs
//! one placed door, window, object or lamp: it finds the part's file (content GUID, then main or revision GUID, then the
//! ancestry, then the name), starts its variables from its PARD defaults and the placed element's values, sets the globals
//! Archicad sets for a running part, runs the 2D or 3D drawing with the master script in front (interp.rs's run_host), and
//! places what was drawn (an opening in its wall's frame, an object by its position and turn). Step for step with host.ts.
//!
//! Operation 480 (runParts) runs a whole list of parts over one library: each part gives its PartRun as a Value (or null when
//! runPart gives null), or { handedOver: true } where a command or a value needs the TypeScript (the whole part is then run
//! there). Its input: { read, files, parts }. `read` carries the fields host.ts reads (see `Library::new`), `files` the packed
//! library files ({ fileName, guid, library, bytes }, gsm read from the bytes as readGsm does), `parts` the placed elements.

use crate::building_geom::truthy;
use crate::component_globals::{self, Placed as CPlaced, Read as CRead};
use crate::libparts::{gsm_locked, gsm_script, read_gsm, GsmFile};
use crate::libparts_read::units_of;
use crate::pard::read_pard;
use crate::railing_globals::{self, Read as RRead};
use crate::gdl::attribute_requests::{attribute_requests, AttributeRequests, Attributes};
use crate::gdl::ast::Program;
use crate::gdl::functions::{copy_value, random_draws, seed_random, Param, RequestHost, RequestIo};
use crate::gdl::binary::{read_binary3d, Binary3d};
use crate::gdl::interp::{run_host_project, Hand, MacroSrc, OrdMap};
use crate::gdl::parser::{parse, Fail};
use crate::gdl::runtime::{
    mul, rotation_z, scaling, text, translation, AttrKind, Body, Face, GdlArray, Mat, PartMaterials, PlanItem,
    Runtime, ScriptKind, Units, Value, Vec3, IDENTITY, Wire,
};
use crate::gdl::runtime_probes::from_tree;
use crate::gdl::interp::VarMap;
use crate::jsx;
use rodeo_format::{js, Obj, Value as Tree};
use std::cell::{OnceCell, RefCell};
use std::collections::HashMap;
use std::rc::Rc;

/// The instruction budget for each drawing of a part (host.ts's PART_BUDGET).
const PART_BUDGET: i64 = 20_000_000;

// ---- small helpers -------------------------------------------------------------------------------------------

/// A JavaScript string of ASCII text as units (keys written in the source).
fn ascii(s: &str) -> Units {
    jsx::ascii(s)
}

/// host.ts's stripGsm: s.replace(/\.gsm$/i, "").
fn strip_gsm(u: &[u16]) -> Units {
    let n = u.len();
    if n >= 4 && u[n - 4] == b'.' as u16 && [b'g', b's', b'm'].iter().zip(&u[n - 3..]).all(|(&c, &x)| x < 128 && (x as u8).to_ascii_lowercase() == c) {
        return u[..n - 4].to_vec();
    }
    u.to_vec()
}

/// The key a name is looked up by: its lower case.
fn lower(u: &[u16]) -> Units {
    jsx::to_lower(u)
}

/// The upper-case String key of a variable name (a name with a lone surrogate is the TypeScript's: it gives the hand-over).
fn upper_key(u: &[u16]) -> Result<String, Hand> {
    match String::from_utf16(&jsx::to_upper(u)) {
        Ok(s) => Ok(s),
        Err(_) => Err(Hand("a variable name with a lone surrogate".into())),
    }
}

/// Map(lower key) get for a String key that is a GUID: GUIDs are kept as lower-case text.
fn lower_s(s: &str) -> String {
    crate::jsx::lower_str(&s)
}

/// A flag field of a Tree: true only for `true`.
fn is_true(t: &Tree) -> bool {
    matches!(t, Tree::Bool(true))
}

/// A pair of numbers (a point's x and y, or a list of two): NaN where it is not one.
fn pair_of(t: &Tree) -> (f64, f64) {
    match t.nums() {
        Some(n) if n.len() >= 2 => (n[0], n[1]),
        _ => (f64::NAN, f64::NAN),
    }
}

/// A string field of a Tree: Some when it is text (Str or Str16), None otherwise.
fn text_of(t: &Tree) -> Option<String> {
    t.as_str().map(|s| s.to_string())
}

/// A number field, NaN when it is not one (the TypeScript's undefined in arithmetic).
fn num_of(t: &Tree) -> f64 {
    t.as_f64().unwrap_or(f64::NAN)
}

fn list_of(t: &Tree) -> &[Tree] {
    t.as_arr().unwrap_or(&[])
}

/// A placed parameter's value as a GDL value (host.ts's placedValue): booleans as 0 or 1, arrays with their dims.
pub fn placed_value(p: &Tree) -> Value {
    let v = p.get("value");
    match v {
        Tree::Num(x) => Value::Num(*x),
        Tree::Str(_) | Tree::Str16(_) => text(units_of(v)),
        Tree::Bool(b) => Value::Num(if *b { 1.0 } else { 0.0 }),
        // a plain number[] crosses packed (Tree::Nums): the same array as the TypeScript's, with its numbers
        Tree::Nums(ns) => {
            let data: Vec<Value> = ns.iter().map(|&x| Value::Num(x)).collect();
            let (rows, cols) = rows_cols(p.get("dims"), data.len());
            Value::Arr(Rc::new(RefCell::new(GdlArray { rows, cols, data, dynamic: false })))
        }
        Tree::Arr(items) => {
            let data: Vec<Value> = items
                .iter()
                .map(|x| match x {
                    Tree::Bool(b) => Value::Num(if *b { 1.0 } else { 0.0 }),
                    Tree::Num(n) => Value::Num(*n),
                    Tree::Str(_) | Tree::Str16(_) => text(units_of(x)),
                    _ => Value::Num(f64::NAN),
                })
                .collect();
            let (rows, cols) = rows_cols(p.get("dims"), data.len());
            Value::Arr(Rc::new(RefCell::new(GdlArray { rows, cols, data, dynamic: false })))
        }
        _ => Value::Num(0.0),
    }
}

/// host.ts's sameShape: a number for a number, a string for a string, an array for an array.
fn same_shape(v: &Value, d: &Value) -> bool {
    match d {
        Value::Num(_) => matches!(v, Value::Num(_)),
        Value::Str(_) => matches!(v, Value::Str(_)),
        Value::Arr(_) => matches!(v, Value::Arr(_)),
        Value::Dict(_) => matches!(v, Value::Dict(_)),
    }
}

/// An array's rows and columns from its placed dims: a packed number[] or an array of numbers; the item count and 0 without them.
fn rows_cols(dims: &Tree, count: usize) -> (f64, f64) {
    let d: Option<Vec<f64>> = match dims {
        Tree::Nums(d) => Some(d.clone()),
        Tree::Arr(d) => Some(d.iter().map(num_of).collect()),
        _ => None,
    };
    match d {
        Some(d) if d.len() >= 2 => (d[0], d[1]),
        _ => (count as f64, 0.0),
    }
}

/// A library part's macro parameter default: the stored value (a model view option) over the PARD default when it has the
/// same shape, else the default.
fn copy_vars(vars: &VarMap) -> VarMap {
    let mut out: VarMap = OrdMap::new();
    for (k, v) in vars.iter() {
        out.set(k.as_str(), copy_value(v));
    }
    out
}

// ---- the project's library ----------------------------------------------------------------------------------------

/// A stored story (readAttributes' stories): its GUID, index, level and height.
struct Story {
    guid: Option<String>,
    index: f64,
    level: f64,
    height: f64,
}

/// A wall as wallTop and the opening frames read it.
struct WallIn {
    guid: String,
    begin: (f64, f64),
    end: (f64, f64),
    thickness: f64,
    centre: Option<(f64, f64)>,
    bottom_offset: f64,
    top_floor: Option<String>,
    floor: Option<String>,
    top_offset: f64,
    height: f64,
}

/// One packed library file that is a library part (its gsm read), with its parameters and its scripts read on first use.
pub struct HostFile<'a> {
    file_name: Units,
    guid: String,
    library: Option<Units>,
    gsm: GsmFile,
    bytes: &'a [u8],
    /// the PARD defaults in their order (read_pard from the bytes on first use: a file whose part is never run is not parsed)
    pard: OnceCell<Vec<(Units, Value)>>,
    scripts: OnceCell<PartScripts>,
    macro_src: OnceCell<MacroSrc>,
    /// its binary 3D model (the 3DBN section BINARY draws), read on first call and kept; None when it has none
    binary: OnceCell<Option<Rc<Binary3d>>>,
}

impl HostFile<'_> {
    /// The PARD defaults in their order: the name and the value as the variables start with it.
    fn params(&self) -> &[(Units, Value)] {
        self.pard.get_or_init(|| read_pard(self.bytes).iter().map(|p| (units_of(p.get("name")), from_tree(p.get("value")))).collect())
    }
}

/// The parsed scripts of one part (host.ts's PartScripts); the texts they came from are kept for a macro's scripts.
pub struct PartScripts {
    master: Option<Program>,
    script2d: Option<Program>,
    script3d: Option<Program>,
    errors: Vec<String>,
    /// the master script's text, and each drawing's text with the master in front (None where the section is absent)
    master_text: Option<Rc<Units>>,
    text2d: Option<Rc<Units>>,
    text3d: Option<Rc<Units>>,
}

/// The project's library (host.ts's Library): the files, the indexes that find a part's file, the attributes by name, the
/// stories and walls, and the component and railing readers' views of the read.
pub struct Library<'a> {
    files: Vec<HostFile<'a>>,
    by_content: HashMap<String, usize>,
    by_main: HashMap<String, usize>,
    by_revision: HashMap<String, usize>,
    by_ancestor: HashMap<String, Vec<usize>>,
    by_name: HashMap<Units, Vec<usize>>,
    /// the catalogue: per lower-case file name, each (main, content) GUID pair, both lower case
    contents_of: HashMap<Units, Vec<(String, String)>>,
    /// the attribute name tables (lower-case trimmed name → index), by kind
    names_material: HashMap<Units, f64>,
    names_building_material: HashMap<Units, f64>,
    names_fill: HashMap<Units, f64>,
    names_line_type: HashMap<Units, f64>,
    names_profile: HashMap<Units, f64>,
    /// a building material index → its surface (Map: last wins; None where the surface is not a number)
    surface_of: HashMap<u64, Option<f64>>,
    attr_requests: AttributeRequests,
    stories: Vec<Story>,
    walls: Vec<WallIn>,
    /// the Model View Options by lower-case file key (modelViewOptions.get), each parameter as { name, value, dims }
    stored: HashMap<Units, Vec<Tree>>,
    comp: CRead,
    rail: RRead,
}

/// A placed element as runPart takes it: a door or window (opening) or an object or lamp.
pub struct PartIn {
    pub placed: CPlaced,
    pub opening: bool,
    pub guid: String,
    pub floor: Option<String>,
    /// the library part it uses: its file name, main GUID, revision GUID and subtype (None when it has none)
    pub lib: Option<LibUse>,
    /// the placed parameters, each as the variables get it (placedValue)
    pub params: Vec<(Units, Value)>,
    pub mirrored: bool,
    pub has_owner: bool,
    pub x: f64,
    pub y: f64,
    pub z: f64,
    pub angle: f64,
    pub a: f64,
    pub b: f64,
    /// PlacedObject.height ?? 0 (the Z size of an object's symbol)
    pub placed_height: f64,
    /// a window or door: its wall GUID, width, along (its middle), sill, its sides, its frame's thickness, and its reveal and jambs
    pub wall: Option<String>,
    pub width: f64,
    pub along: f64,
    pub sill: f64,
    pub other_side: bool,
    pub ref_side: bool,
    /// its part's own frame thickness (frame_setting)
    pub frame: (f64, bool),
    pub reveal: bool,
    pub reveal_depth_from_side: f64,
    pub jamb_depth: f64,
    pub jamb_depth2: f64,
    pub jamb_depth_head: f64,
    pub jamb_depth_sill: f64,
}

pub struct LibUse {
    pub file_name: Units,
    pub main: String,
    pub revision: String,
    pub subtype: String,
}

/// The run's result (host.ts's PartRun, without the timing).
pub struct PartRun {
    pub bodies: Vec<Body>,
    pub plan: Vec<PlanItem>,
    pub warnings: OrdMap<Units, f64>,
    pub place: Mat,
    pub place_flat: Mat,
    pub file: Units,
    pub via: &'static str,
    pub has3d: bool,
    pub materials: PartMaterials,
    /// whether the scripts drew random numbers; None for a built-in part (its run has none)
    pub random: Option<bool>,
    /// where the 3D script's first LIGHT stood, in the part's frame (metres); None when it ran none, and for a built-in part
    pub light: Option<Vec3>,
    /// the lines its 3D script drew (LIN_, ARC, CIRCLE) in the part's frame, metres
    pub wires: Vec<Wire>,
}

/// The state of one part's file the run looks things up in.
struct Found<'l, 'a> {
    file: &'l HostFile<'a>,
    via: &'static str,
}

impl<'a> Library<'a> {
    /// makeLibrary(read, files): `read` is the read's fields host.ts uses (attributes, walls, libraryParts, modelViewOptions,
    /// and the objects, stairs, railings, curtainWalls and materials of the component and railing readers); `files` the packed
    /// library files, each { fileName, guid, library, bytes }.
    pub fn new(read: &Tree, files: &[Tree], bytes: &[&'a [u8]]) -> Library<'a> {
        let at = read.get("attributes");
        let stories: Vec<Story> = list_of(at.get("stories"))
            .iter()
            .map(|s| Story {
                guid: text_of(s.get("guid")),
                index: num_of(s.get("index")),
                level: num_of(s.get("level")),
                height: num_of(s.get("height")),
            })
            .collect();
        let walls: Vec<WallIn> = list_of(read.get("walls"))
            .iter()
            .map(|w| {
                let xy = pair_of;
                WallIn {
                    guid: text_of(w.get("guid")).unwrap_or_default(),
                    begin: xy(w.get("begin")),
                    end: xy(w.get("end")),
                    thickness: num_of(w.get("thickness")),
                    centre: match w.get("centre") {
                        Tree::Null | Tree::Undefined => None,
                        c => Some(xy(c)),
                    },
                    bottom_offset: num_of(w.get("bottomOffset")),
                    top_floor: text_of(w.get("topFloor")),
                    floor: text_of(w.get("floor")),
                    top_offset: num_of(w.get("topOffset")),
                    height: num_of(w.get("height")),
                }
            })
            .collect();
        let mut libs = Vec::new();
        for (i, f) in files.iter().enumerate() {
            let bytes: &'a [u8] = bytes[i];
            let Some(gsm) = read_gsm(bytes) else { continue };
            let fname = units_of(f.get("fileName"));
            libs.push(HostFile {
                file_name: fname,
                guid: text_of(f.get("guid")).unwrap_or_default(),
                library: match f.get("library") {
                    Tree::Str(_) | Tree::Str16(_) => Some(units_of(f.get("library"))),
                    _ => None,
                },
                gsm,
                bytes,
                pard: OnceCell::new(),
                scripts: OnceCell::new(),
                macro_src: OnceCell::new(),
                binary: OnceCell::new(),
            });
        }
        let mut by_content = HashMap::new();
        let mut by_main = HashMap::new();
        let mut by_revision = HashMap::new();
        let mut by_ancestor: HashMap<String, Vec<usize>> = HashMap::new();
        let mut by_name: HashMap<Units, Vec<usize>> = HashMap::new();
        for (i, f) in libs.iter().enumerate() {
            by_content.insert(lower_s(&f.guid), i);
            by_main.insert(lower_s(&f.gsm.main), i);
            by_revision.insert(lower_s(&f.gsm.revision), i);
            for a in &f.gsm.ancestry {
                by_ancestor.entry(lower_s(a)).or_default().push(i);
            }
            let l = lower(&f.file_name);
            let s = lower(&strip_gsm(&f.file_name));
            let mut keys = vec![l.clone()];
            if s != l {
                keys.push(s);
            }
            for k in keys {
                by_name.entry(k).or_default().push(i);
            }
        }
        let mut contents_of: HashMap<Units, Vec<(String, String)>> = HashMap::new();
        for lp in list_of(read.get("libraryParts")) {
            let Some(content) = text_of(lp.get("content")).filter(|c| !c.is_empty()) else { continue };
            let main = text_of(lp.get("mainGuid")).unwrap_or_default();
            contents_of.entry(lower(&units_of(lp.get("fileName")))).or_default().push((lower_s(&main), lower_s(&content)));
        }
        let table = |list: &Tree| -> HashMap<Units, f64> {
            let mut m = HashMap::new();
            for x in list_of(list) {
                m.insert(lower(&jsx::trim(&units_of(x.get("name")))), num_of(x.get("index")));
            }
            m
        };
        let mut surface_of = HashMap::new();
        for b in list_of(at.get("buildingMaterials")) {
            surface_of.insert(js::map_key(num_of(b.get("index"))), b.get("surface").as_f64());
        }
        let stored = match read.get("modelViewOptions") {
            Tree::Map(pairs) => pairs
                .iter()
                .filter_map(|(k, v)| match k {
                    Tree::Str(_) | Tree::Str16(_) => Some((units_of(k), list_of(v).to_vec())),
                    _ => None,
                })
                .collect(),
            _ => HashMap::new(),
        };
        let attrs = Attributes::from_tree(at);
        Library {
            files: libs,
            by_content,
            by_main,
            by_revision,
            by_ancestor,
            by_name,
            contents_of,
            names_material: table(at.get("surfaces")),
            names_building_material: table(at.get("buildingMaterials")),
            names_fill: table(at.get("fills")),
            names_line_type: table(at.get("lineTypes")),
            names_profile: table(at.get("profiles")),
            surface_of,
            attr_requests: attribute_requests(attrs),
            stories,
            walls,
            stored,
            comp: component_globals::read_of(read),
            rail: railing_globals::read_of(read),
        }
    }

    /// host.ts's named(name, from): the file of a name (lower case, then without .gsm), the one of `from` when it has it.
    fn named(&self, name: &[u16], from: Option<&Units>) -> Option<&HostFile<'a>> {
        let all = self.by_name.get(&lower(name)).or_else(|| self.by_name.get(&lower(&strip_gsm(name))))?;
        let pick = from.filter(|f| !f.is_empty()).and_then(|f| all.iter().find(|&&i| self.files[i].library.as_ref() == Some(f)));
        Some(&self.files[*pick.or(all.last())?])
    }

    /// host.ts's contentOf: the content GUID (lower case) of a library part file, for its main GUID.
    fn content_of(&self, file_name: &[u16], main: &str) -> Option<String> {
        let all = self.contents_of.get(&lower(file_name))?;
        let want = lower_s(main);
        if let Some(own) = all.iter().find(|(m, _)| !m.is_empty() && *m == want) {
            return Some(own.1.clone());
        }
        // a file of the same name but another main GUID is taken only when no file has the part's own: a project's embedded
        // library can hold its own part under a packed one's name
        if self.by_main.contains_key(&want) {
            return None;
        }
        Some(all.last()?.1.clone())
    }

    /// Why a part that gave no run can't be drawn (building.ts's runOf.undrawn): the project packs its libraries (an archive) and
    /// the part isn't in them, or its scripts are locked; None for neither.
    pub fn undrawn(&self, part: &PartIn) -> Option<&'static str> {
        if let Some(found) = self.find(part) {
            return gsm_locked(found.file.bytes, &found.file.gsm).then_some("objects whose library part is locked with a password");
        }
        let packed = self.files.iter().any(|f| f.library.as_ref().is_some_and(|l| !l.is_empty()));
        packed.then_some("objects whose library part is missing from the archive")
    }

    /// host.ts's find(part): the file a placed part uses, by content GUID, main or revision GUID, ancestry, then name.
    fn find(&self, part: &PartIn) -> Option<Found<'_, 'a>> {
        let u = part.lib.as_ref()?;
        if let Some(c) = self.content_of(&u.file_name, &u.main) {
            if let Some(&i) = self.by_content.get(&c) {
                return Some(Found { file: &self.files[i], via: "content" });
            }
        }
        let main = lower_s(&u.main);
        if let Some(&i) = self.by_main.get(&main).or_else(|| self.by_revision.get(&lower_s(&u.revision))) {
            return Some(Found { file: &self.files[i], via: "main" });
        }
        let anc = self.by_ancestor.get(&main).and_then(|v| v.first().copied()).or_else(|| self.by_main.get(&lower_s(&u.subtype)).copied());
        if let Some(i) = anc {
            return Some(Found { file: &self.files[i], via: "ancestry" });
        }
        self.named(&u.file_name, None).map(|f| Found { file: f, via: "name" })
    }

    /// The attribute index a kind and name give (host.ts's attribute); 0 when none.
    fn attribute(&self, kind: AttrKind, name: &[u16]) -> f64 {
        let key = lower(&jsx::trim(name));
        let table = match kind {
            AttrKind::Material => Some(&self.names_material),
            AttrKind::Fill => Some(&self.names_fill),
            AttrKind::LineType => Some(&self.names_line_type),
            AttrKind::Profile => Some(&self.names_profile),
            AttrKind::BuildingMaterial => Some(&self.names_building_material),
            AttrKind::BuildingMaterialSurface => {
                let n = if key.is_empty() { f64::NAN } else { js::to_number(&String::from_utf16_lossy(&key)) };
                let index = if n.is_finite() && !key.is_empty() { n } else { self.names_building_material.get(&key).copied().unwrap_or(0.0) };
                return self.surface_of.get(&js::map_key(index)).copied().flatten().unwrap_or(0.0);
            }
            _ => None,
        };
        table.and_then(|t| t.get(&key).copied()).unwrap_or(0.0)
    }

    /// host.ts's macro(name, from): the macro a name gives, its parameters with the model view options' values.
    fn macro_for(&self, name: &[u16], from: Option<&Units>) -> Option<&MacroSrc> {
        let f = self.named(name, from)?;
        Some(f.macro_src(self))
    }

    /// A story by its floor GUID, else the one with index 0 (host.ts's globalsFor).
    fn story_of(&self, floor: Option<&str>) -> Option<&Story> {
        self.story_by_floor(floor).or_else(|| self.stories.iter().find(|s| s.index == 0.0))
    }

    /// The story a floor GUID names (host.ts's storyLevel, which has no fallback).
    fn story_by_floor(&self, floor: Option<&str>) -> Option<&Story> {
        floor.filter(|id| !id.is_empty()).and_then(|id| self.stories.iter().find(|s| s.guid.as_deref() == Some(id)))
    }

    /// The level of a floor (its story's), when it has one.
    fn level_of(&self, floor: &str) -> Option<f64> {
        self.stories.iter().find(|x| x.guid.as_deref() == Some(floor)).map(|s| s.level)
    }
}

impl<'a> HostFile<'a> {
    fn name_text(&self) -> Units {
        strip_gsm(&self.file_name)
    }

    /// host.ts's scriptsOf: the master, the 2D and the 3D script, each compiled with the master in front; a script that
    /// doesn't parse is None and its error is kept.
    fn scripts(&self) -> Result<&PartScripts, Hand> {
        if let Some(s) = self.scripts.get() {
            return Ok(s);
        }
        let s = self.compute_scripts()?;
        let _ = self.scripts.set(s);
        Ok(self.scripts.get().expect("set just now"))
    }

    fn compute_scripts(&self) -> Result<PartScripts, Hand> {
        let mut errors = Vec::new();
        let master_text = gsm_script(self.bytes, &self.gsm, "1DSC").map(|s| Rc::new(s.encode_utf16().collect::<Units>()));
        let compile = |section: &str, text: &Option<Rc<Units>>, errors: &mut Vec<String>| -> Result<Option<Program>, Hand> {
            let Some(t) = text else { return Ok(None) };
            match parse(t) {
                Ok(p) => Ok(Some(p)),
                Err(Fail::Syntax(message)) => {
                    errors.push(format!("{section}: {message}"));
                    Ok(None)
                }
                Err(Fail::Hand) => Err(Hand("GDL script nested past the module's limit".into())),
            }
        };
        let with_master = |section: &str| -> Option<Rc<Units>> {
            let own = gsm_script(self.bytes, &self.gsm, section)?;
            let mut t: Units = Vec::new();
            if let Some(m) = &master_text {
                t.extend_from_slice(m);
                t.extend(ascii("\n"));
            }
            t.extend(own.encode_utf16());
            Some(Rc::new(t))
        };
        let master = compile("1DSC", &master_text, &mut errors)?;
        let text2d = with_master("2DSC");
        let text3d = with_master("3DSC");
        let script2d = compile("2DSC", &text2d, &mut errors)?;
        let script3d = compile("3DSC", &text3d, &mut errors)?;
        Ok(PartScripts { master, script2d, script3d, errors, master_text, text2d, text3d })
    }

    fn binary(&self) -> Option<Rc<Binary3d>> {
        self.binary
            .get_or_init(|| {
                let s = self.gsm.sections.iter().find(|s| s.name == "3DBN")?;
                read_binary3d(&self.bytes[s.offset as usize..(s.offset + s.length) as usize]).map(Rc::new)
            })
            .clone()
    }

    /// The macro's scripts and parameters (host.ts's macroOf): the stored model view option where it keeps a value.
    fn macro_src(&self, lib: &Library<'a>) -> &MacroSrc {
        if let Some(m) = self.macro_src.get() {
            return m;
        }
        let stored = lib.stored.get(&lower(&self.name_text()));
        let params: Vec<Param> = self
            .params()
            .iter()
            .map(|(name, default)| {
                let kept = stored.and_then(|s| s.iter().find(|x| lower(&units_of(x.get("name"))) == lower(name)));
                let value = match kept {
                    Some(k) => placed_value(k),
                    None => default.clone(),
                };
                Param { name: name.clone(), value: if same_shape(&value, default) { value } else { default.clone() } }
            })
            .collect();
        let scripts = self.scripts().ok();
        let (master, s2, s3) = match scripts {
            Some(s) => (s.master_text.clone(), s.text2d.clone(), s.text3d.clone()),
            None => (None, None, None),
        };
        let _ = self.macro_src.set(MacroSrc::new(params, master, s2, s3, Some(self.binary())));
        self.macro_src.get().expect("set just now")
    }
}

// ---- running a part -------------------------------------------------------------------------------------------------

/// libparts.ts's openingStand: how a door's or window's scripts stand in its wall.
pub struct Stand {
    /// 1 where their plan y runs along the wall's left normal, -1 against it
    pub y: f64,
    /// 1 where the reveal is measured from the wall's left face, -1 from its right one
    pub face: f64,
    /// the reveal is behind the frame (WIDO_REVEAL_SIDE)
    pub reveal_side: bool,
    /// the frame's thickness (WIDO_FRAME_THICKNESS), metres
    pub frame: f64,
    /// how far inside that face their origin is, metres
    pub depth: f64,
}

pub fn opening_stand(other_side: bool, ref_side: bool, reveal: f64, frame: (f64, bool), wall: f64) -> Stand {
    let reveal_side = other_side != ref_side;
    let frame = if frame.1 { wall } else { frame.0 };
    Stand { y: if other_side { 1.0 } else { -1.0 }, face: if ref_side { 1.0 } else { -1.0 }, reveal_side, frame, depth: reveal + if reveal_side { frame } else { 0.0 } }
}

/// libparts.ts's frameSetting: a part's gs_frame_thk (0 when it has none or keeps it hidden), and whether its frame is as
/// thick as the wall (gs_frame_wthk).
pub fn frame_setting(params: &Tree) -> (f64, bool) {
    let (thk, as_wall) = (ascii("gs_frame_thk"), ascii("gs_frame_wthk"));
    let mut out = (0.0, false);
    for p in params.as_arr().unwrap_or(&[]) {
        let name = lower(&units_of(p.get("name")));
        if name == thk {
            let hidden = js::to_int32(p.get("flags").as_f64().unwrap_or(0.0)) & 0x80 != 0;
            out.0 = match p.get("value") {
                Tree::Num(x) if !hidden && *x > 0.0 => *x,
                _ => 0.0,
            };
        } else if name == as_wall {
            out.1 = truthy(p.get("value"));
        }
    }
    out
}

/// The opening's frame in plan (host.ts's OpeningFrame).
struct OpeningFrame {
    ux: f64,
    uy: f64,
    nx: f64,
    ny: f64,
    ox: f64,
    oy: f64,
}

fn opening_frame(part: &PartIn, wall: Option<&WallIn>) -> Option<OpeningFrame> {
    let w = wall?;
    let dx = w.end.0 - w.begin.0;
    let dy = w.end.1 - w.begin.1;
    let len = js::hypot(&[dx, dy]);
    if len == 0.0 {
        return None;
    }
    let ux = dx / len;
    let uy = dy / len;
    let stand = stand_of(part, w.thickness);
    let nx = uy * stand.y;
    let ny = -ux * stand.y;
    let cx = w.begin.0 + ux * part.along;
    let cy = w.begin.1 + uy * part.along;
    let off = stand.face * (w.thickness / 2.0 - stand.depth);
    Some(OpeningFrame { ux: ux * stand.y, uy: uy * stand.y, nx, ny, ox: cx - uy * off, oy: cy + ux * off })
}

fn stand_of(part: &PartIn, wall: f64) -> Stand {
    opening_stand(part.other_side, part.ref_side, part.reveal_depth_from_side, part.frame, wall)
}

/// host.ts's widoOrigDist: a curved wall's radius with the sign of its side (0 for a straight wall).
fn wido_orig_dist(part: &PartIn, wall: Option<&WallIn>) -> f64 {
    let Some(w) = wall else { return 0.0 };
    let Some(c) = w.centre else { return 0.0 };
    let Some(f) = opening_frame(part, wall) else { return 0.0 };
    let dx = c.0 - f.ox;
    let dy = c.1 - f.oy;
    let r = js::hypot(&[dx, dy]);
    if dx * f.nx + dy * f.ny > 0.0 {
        -r
    } else {
        r
    }
}

/// host.ts's openingMat: where a door or window stands (the plan frame when `plan`).
fn opening_mat(part: &PartIn, wall: Option<&WallIn>, story: f64, plan: bool) -> Option<Mat> {
    let f = opening_frame(part, wall)?;
    let xs = if part.mirrored { -1.0 } else { 1.0 };
    let z = story + part.sill;
    if plan {
        return Some([f.ux * xs, -f.nx, 0.0, f.ox, f.uy * xs, -f.ny, 0.0, f.oy, 0.0, 0.0, 0.0, 0.0]);
    }
    Some([f.ux * xs, -f.nx, 0.0, f.ox, f.uy * xs, -f.ny, 0.0, f.oy, 0.0, 0.0, 1.0, z])
}

/// host.ts's objectTurn: a placed object's or lamp's turn about the vertical and its mirror.
pub fn object_turn(angle: f64, mirrored: bool) -> Mat {
    let mirror = if mirrored { scaling(-1.0, 1.0, 1.0) } else { IDENTITY };
    mul(&rotation_z((angle * 180.0) / std::f64::consts::PI), &mirror)
}

/// host.ts's objectMat: the placement of an object or lamp: its position, its turn about the vertical, its mirror.
fn object_mat(part: &PartIn, plan: bool, angle: f64) -> Mat {
    mul(&translation(part.x, part.y, if plan { 0.0 } else { part.z }), &object_turn(angle, part.mirrored))
}

/// host.ts's toPlanFrame: a window's or door's 3D bodies turned into the plan's frame (x, -z, y).
fn to_plan_frame(b: Body) -> Body {
    Body {
        closed: b.closed,
        faces: b.faces.into_iter().map(|f| Face { material: f.material, pts: f.pts.into_iter().map(|[x, y, z]| [x, -z, y]).collect() }).collect(),
    }
}

/// host.ts's globalsFor: the globals Archicad sets for a part being run, from its story and placement.
fn globals_for(lib: &Library<'_>, part: &PartIn, file: &HostFile<'_>, context: u32, owned: &[(String, Value)], angle: f64) -> HashMap<Units, Value> {
    let mut g: HashMap<Units, Value> = HashMap::new();
    let mut set = |k: &str, v: Value| {
        g.insert(ascii(k), v);
    };
    let story = lib.story_of(part.floor.as_deref());
    let level = story.map_or(0.0, |s| s.level);
    let height = story.map_or(0.0, |s| s.height);
    let z = if part.opening { part.sill } else { part.z };
    let n = |x: f64| Value::Num(x);
    set("GLOB_CONTEXT", n(context as f64));
    set("GLOB_SCRIPT_TYPE", n(if context == 3 { 3.0 } else { 2.0 }));
    set("GLOB_VIEW_TYPE", n(if context == 3 { 3.0 } else { 1.0 }));
    set("GLOB_MODPAR_NAME", text(strip_gsm(&file.file_name)));
    set("GLOB_SCALE", n(100.0));
    set("GLOB_NORTH_DIR", n(0.0));
    set("GLOB_FRAME_NR", n(-1.0));
    set("GLOB_FEEDBACK_MODE", n(0.0));
    set("GLOB_DRAWING_BGD_PEN", n(0.0));
    set("GLOB_HSTORY_ELEV", n(level));
    set("GLOB_CSTORY_ELEV", n(level));
    set("GLOB_HSTORY_HEIGHT", n(height));
    set("GLOB_CSTORY_HEIGHT", n(height));
    set("GLOB_ELEVATION", n(level + z));
    for k in [
        "GLOB_PROJECT_LONGITUDE", "GLOB_PROJECT_LATITUDE", "GLOB_PROJECT_ALTITUDE", "GLOB_EYEPOS_X", "GLOB_EYEPOS_Y", "GLOB_EYEPOS_Z", "GLOB_TARGPOS_X",
        "GLOB_TARGPOS_Y", "GLOB_TARGPOS_Z", "GLOB_SUN_AZIMUTH", "GLOB_SUN_ALTITUDE", "GLOB_PREVIEW_MODE", "GLOB_UI_BUTTON_ID", "GLOB_INTGUID",
        "GLOB_STRUCTURE_DISPLAY", "GLOB_DIAGNOSTICS_MODE", "GLOB_SEO_TOOL_MODE", "GLOB_CUTPLANES_INFO", "GLOB_ISSUE_SCHEME", "GLOB_CHANGE_SCHEME",
        "GLOB_ID", "GLOB_ELEM_TYPE", "GLOB_MVO_STAIR_FLOOR_PLAN_OPT", "GLOB_MVO_STAIR_FLOOR_PLAN_COMP", "GLOB_MVO_CWFRAME_DETLEVEL",
        "GLOB_MVO_CWACC_DETLEVEL", "GLOB_MVO_CWPANEL_DETLEVEL", "GLOB_MVO_CWJUNCT_DETLEVEL", "GLOB_MVO_RAILING_PLAN_COMP", "GLOB_FILL_INDEX_BACKGROUND",
        "GLOB_UI_BUTTON_ID", "GLOB_PROJECT_DATE",
    ] {
        set(k, n(0.0));
    }
    let (px, py, pz) = (part.x, part.y, part.z);
    set("SYMB_POS_X", n(if part.opening { 0.0 } else { px }));
    set("SYMB_POS_Y", n(if part.opening { 0.0 } else { py }));
    set("SYMB_POS_Z", n(if part.opening { 0.0 } else { pz }));
    set("SYMB_POS_Z_TEMP", n(if part.opening { 0.0 } else { pz }));
    set("SYMB_ROTANGLE", n(if part.opening { 0.0 } else { (angle * 180.0) / std::f64::consts::PI }));
    set("SYMB_MIRRORED", n(if part.mirrored { 1.0 } else { 0.0 }));
    set("SYMB_VIEW_PEN", n(1.0));
    set("SYMB_SECT_PEN", n(1.0));
    set("SYMB_LINETYPE", n(1.0));
    set("SYMB_FILL", n(1.0));
    set("SYMB_FILL_PEN", n(1.0));
    set("SYMB_FBGD_PEN", n(0.0));
    if !part.opening {
        set("SYMB_A_SIZE", n(part.a));
        set("SYMB_B_SIZE", n(part.b));
        set("SYMB_Z_SIZE", n(part.placed_height));
    }
    if part.opening {
        let wall = part.wall.as_deref().and_then(|w| lib.walls.iter().find(|x| x.guid == w));
        set("WALL_THICKNESS", n(wall.map_or(0.2, |w| w.thickness)));
        let wall_height = match wall {
            Some(w) => {
                let top = match (&w.top_floor, &w.floor) {
                    (Some(tf), Some(fl)) => match (lib.level_of(tf), lib.level_of(fl)) {
                        (Some(t), Some(hm)) => Some(t + w.top_offset - hm),
                        _ => None,
                    },
                    _ => None,
                };
                top.unwrap_or(w.bottom_offset + w.height) - w.bottom_offset
            }
            None => 2.8,
        };
        set("WALL_HEIGHT", n(wall_height));
        set("WALL_INCL", n(0.0));
        set("WALL_DIRECTION", n(0.0));
        set("WALL_MAT_A", n(1.0));
        set("WALL_MAT_B", n(1.0));
        set("WALL_MAT_EDGE", n(1.0));
        set("WALL_SKINS_NUMBER", n(1.0));
        set("WALL_RESOL", n(36.0));
        set("WALL_LINETYPE", n(1.0));
        set("WALL_SECT_PEN", n(1.0));
        set("WALL_VIEW_PEN", n(1.0));
        set("WALL_FILL", n(1.0));
        set("WALL_HUNG", n(0.0));
        set("WALL_CAB", n(0.0));
        set("WALL_MOUNT", n(0.0));
        let thick = wall.map_or(0.2, |w| w.thickness);
        set("WALL_SKINS_PARAMS", Value::Arr(Rc::new(RefCell::new(GdlArray { rows: 1.0, cols: 0.0, data: vec![n(thick)], dynamic: false }))));
        set("WIDO_SILL", n(part.reveal_depth_from_side));
        set("WIDO_SILL_HEIGHT", n(part.sill));
        let stand = stand_of(part, thick);
        set("WIDO_REVEAL_SIDE", n(if stand.reveal_side { 1.0 } else { 0.0 }));
        set("WIDO_REVEAL_ON", n(if part.reveal { 1.0 } else { 0.0 }));
        set("WIDO_ORIG_DIST", n(wido_orig_dist(part, wall)));
        set("WIDO_RIGHT_JAMB", n(part.jamb_depth));
        set("WIDO_LEFT_JAMB", n(part.jamb_depth2));
        set("WIDO_HEAD_DEPTH", n(part.jamb_depth_head));
        set("WIDO_THRES_DEPTH", n(part.jamb_depth_sill));
        set("WIDO_ORIENTATION", n(0.0));
        set("WIDO_FRAME_THICKNESS", n(stand.frame));
        set("WIDO_SUBFL_THICKNESS", n(0.0));
    }
    for (k, v) in owned {
        g.insert(ascii(&crate::jsx::upper_str(&k)), v.clone());
    }
    g
}

/// host.ts's runPart: runs one placed part; None when its library part isn't in the project and it has no built-in
/// geometry, or its scripts don't parse. Err(Hand) where the TypeScript must run it.
pub fn run_part(lib: &Library<'_>, part: &PartIn) -> Result<Option<PartRun>, Hand> {
    let found = lib.find(part);
    let owned: Vec<(String, Value)> = if !part.opening && part.has_owner { merged_owned(lib, part) } else { Vec::new() };
    let angle = if part.opening { 0.0 } else { component_angle_of(lib, part).unwrap_or(part.angle) };
    let scripts = match &found {
        Some(f) => Some(f.file.scripts()?),
        None => None,
    };
    let no_scripts = match scripts {
        None => true,
        Some(s) => s.master.is_none() && s.script3d.is_none() && s.script2d.is_none(),
    };
    if found.is_none() || no_scripts {
        if part.opening {
            return Ok(None);
        }
        let Some(faces) = builtin_faces(lib, part) else { return Ok(None) };
        let bodies: Vec<Body> = vec![Body {
            closed: true,
            faces: faces.iter().map(|pts| Face { material: 0.0, pts: pts.clone() }).collect(),
        }];
        return Ok(Some(PartRun {
            bodies,
            plan: Vec::new(),
            warnings: OrdMap::new(),
            place: object_mat(part, false, angle),
            place_flat: object_mat(part, true, angle),
            file: ascii("built-in"),
            via: "builtin",
            has3d: true,
            materials: PartMaterials::new(),
            random: None,
            light: None,
            wires: Vec::new(),
        }));
    }
    let found = found.expect("found above");
    let scripts = scripts.expect("scripts above");
    let file = found.file;
    let mut warnings: OrdMap<Units, f64> = OrdMap::new();
    for e in &scripts.errors {
        // warnings.set(`parse ${e.slice(0, 80)}`): the first 80 units of the message
        let units: Units = e.encode_utf16().collect();
        let cut = &units[..units.len().min(80)];
        let mut key = ascii("parse ");
        key.extend_from_slice(cut);
        bump(&mut warnings, key, 1.0);
    }
    let mut vars: VarMap = OrdMap::new();
    for (name, value) in file.params() {
        vars.set(upper_key(name)?.as_str(), copy_value(value));
    }
    for (name, value) in &part.params {
        vars.set(upper_key(name)?.as_str(), copy_value(value));
    }
    let part_name = strip_gsm(&file.file_name);
    let wall = if part.opening { part.wall.as_deref().and_then(|w| lib.walls.iter().find(|x| x.guid == w)) } else { None };
    let story = lib.story_by_floor(part.floor.as_deref()).map_or(0.0, |s| s.level);
    let draws = random_draws();
    let three = drawing(lib, part, file, scripts, 3, &vars, &owned, angle, &mut warnings, &part_name, None)?;
    // PROJECT2 in the 2D drawing runs the part's 3D again, from the variables the 2D drawing started with (host.ts's drawing):
    // a fresh run each time it is asked, its own warnings and budget, and the random numbers it draws as it draws them.
    let project_3d = || -> Result<(Vec<Body>, OrdMap<Units, f64>), Hand> {
        if scripts.script3d.is_none() {
            return Ok((Vec::new(), OrdMap::new()));
        }
        let mut own_warnings: OrdMap<Units, f64> = OrdMap::new();
        let d = drawing(lib, part, file, scripts, 3, &vars, &owned, angle, &mut own_warnings, &part_name, None)?;
        Ok((d.bodies, own_warnings))
    };
    let two = drawing(lib, part, file, scripts, 2, &vars, &owned, angle, &mut warnings, &part_name, Some(&project_3d))?;
    let random = random_draws() > draws;
    let place = if part.opening { opening_mat(part, wall, story, false).unwrap_or(IDENTITY) } else { object_mat(part, false, angle) };
    let place_flat = if part.opening { opening_mat(part, wall, story, true).unwrap_or(IDENTITY) } else { object_mat(part, true, angle) };
    if part.opening && wall.is_none() {
        bump(&mut warnings, ascii("opening without its wall"), 1.0);
    }
    Ok(Some(PartRun {
        bodies: three.bodies,
        plan: two.plan,
        warnings,
        place,
        place_flat,
        file: file.file_name.clone(),
        via: found.via,
        has3d: scripts.script3d.is_some(),
        materials: three.materials,
        random: Some(random),
        light: three.lights.first().copied(),
        wires: three.wires,
    }))
}

fn bump(m: &mut OrdMap<Units, f64>, key: Units, by: f64) {
    let n = m.get(&key).copied().unwrap_or(0.0);
    m.set(&key, n + by);
}

struct Drawn {
    bodies: Vec<Body>,
    plan: Vec<PlanItem>,
    materials: PartMaterials,
    lights: Vec<Vec3>,
    wires: Vec<Wire>,
}

/// host.ts's drawing: the part's 3D (context 3) or 2D (context 2) script with its master in front, run from the variables the
/// part started with; the warnings it counts join `warnings`.
#[allow(clippy::too_many_arguments)]
fn drawing(
    lib: &Library<'_>,
    part: &PartIn,
    file: &HostFile<'_>,
    scripts: &PartScripts,
    context: u32,
    vars: &VarMap,
    owned: &[(String, Value)],
    angle: f64,
    warnings: &mut OrdMap<Units, f64>,
    part_name: &[u16],
    project: Option<&dyn Fn() -> Result<(Vec<Body>, OrdMap<Units, f64>), Hand>>,
) -> Result<Drawn, Hand> {
    let _ = part_name;
    let kind_3d = context == 3;
    let kind_name = if kind_3d { "3d" } else { "2d" };
    let prog: Option<&Program> = if kind_3d { scripts.script3d.as_ref() } else { scripts.script2d.as_ref() }.or(scripts.master.as_ref());
    let mut out = Drawn { bodies: Vec::new(), plan: Vec::new(), materials: PartMaterials::new(), lights: Vec::new(), wires: Vec::new() };
    seed_random(&units_of(&Tree::Str(format!("{} {}", part.guid, kind_name))));
    let Some(prog) = prog else { return Ok(out) };
    let script = if kind_3d { ScriptKind::ThreeD } else { ScriptKind::TwoD };
    let mut rt = Runtime::new(script);
    rt.materials.file = file.file_name.clone();
    let mut state_vars = copy_vars(vars);
    let globals = globals_for(lib, part, file, context, owned, angle);
    let macro_of = |n: &[u16]| lib.macro_for(n, file.library.as_ref());
    let attr_of = |kind: AttrKind, n: &[u16]| lib.attribute(kind, n);
    let request = Requests { attr: &lib.attr_requests, part_name: strip_gsm(&file.file_name), main: file.gsm.main.clone() };
    let run_warnings = run_host_project(&mut rt, prog, script, &mut state_vars, &globals, &macro_of, &attr_of, Some(&request), project, Some(file.binary()), PART_BUDGET)?;
    for (k, v) in run_warnings.iter() {
        bump(warnings, k.clone(), *v);
    }
    let mut bodies = std::mem::take(&mut rt.model.out);
    if kind_3d && part.opening {
        bodies = bodies.into_iter().map(to_plan_frame).collect();
    }
    out.bodies = bodies;
    out.plan = std::mem::take(&mut rt.plan.out);
    out.materials = std::mem::replace(&mut rt.materials, PartMaterials::new());
    out.lights = std::mem::take(&mut rt.model.lights);
    out.wires = std::mem::take(&mut rt.model.wires);
    if kind_3d && part.opening {
        for w in &mut out.wires {
            for p in &mut w.pts {
                *p = [p[0], -p[2], p[1]];
            }
        }
    }
    let _ = file;
    Ok(out)
}

/// host.ts's answerRequest, then the attribute requests: NAME_OF_MAIN, ID_OF_MAIN and WORKING_LENGTH_UNIT.
struct Requests<'r> {
    attr: &'r AttributeRequests,
    part_name: Units,
    main: String,
}

impl RequestHost for Requests<'_> {
    fn answer(&self, name: &[u16], arg: &Value, io: &mut dyn RequestIo) -> Option<f64> {
        let up = String::from_utf16_lossy(&jsx::to_upper(name));
        match up.as_str() {
            "NAME_OF_MAIN" => {
                io.outs(&[Some(text(self.part_name.clone()))]);
                Some(1.0)
            }
            "ID_OF_MAIN" => {
                io.outs(&[Some(Value::Str(Rc::new(self.main.encode_utf16().collect())))]);
                Some(1.0)
            }
            "WORKING_LENGTH_UNIT" => Some(1.0),
            _ => self.attr.answer(name, arg, io),
        }
    }
}

/// host.ts's mergeOwned: the globals of a stair part or railing (componentGlobals, else railingGlobals), keyed as written.
fn merged_owned(lib: &Library<'_>, part: &PartIn) -> Vec<(String, Value)> {
    let own = component_globals::component_globals(&lib.comp, &part.placed).or_else(|| railing_globals::railing_globals(&lib.rail, &part.placed));
    match own {
        None => Vec::new(),
        Some(o) => o.0.iter().map(|(k, v)| (k.to_string(), from_tree(v))).collect(),
    }
}

/// host.ts's componentAngle: a stair tread's true plan angle (radians), when its stair gives one.
fn component_angle_of(lib: &Library<'_>, part: &PartIn) -> Option<f64> {
    component_globals::component_angle(&lib.comp, &part.placed)
}

/// host.ts's builtinComponent for a part with no GDL: its faces (one list of corners per face), or None.
fn builtin_faces(lib: &Library<'_>, part: &PartIn) -> Option<Vec<Vec<[f64; 3]>>> {
    railing_globals::builtin_component(&lib.rail, &part.placed)
}

/// The PartRun as the operation gives it: { bodies, plan, warnings, place, placeFlat, file, via, has3d, materials, random }.
/// The bodies' keys are the model's (closed, then faces); materials lists each defined index with its look.
pub fn part_run_tree(run: &PartRun) -> Tree {
    let bodies = Tree::Arr(
        run.bodies
            .iter()
            .map(|b| {
                let faces = Tree::Arr(
                    b.faces
                        .iter()
                        .map(|f| Obj::new().set("material", f.material).set("pts", Tree::Arr(f.pts.iter().map(|p| Tree::Nums(p.to_vec())).collect())).into())
                        .collect(),
                );
                Obj::new().set("closed", b.closed).set("faces", faces).into()
            })
            .collect(),
    );
    let warnings = Tree::Arr(run.warnings.iter().map(|(k, v)| Tree::Arr(vec![Tree::Str16(k.clone()), Tree::Num(*v)])).collect());
    let materials = Tree::Arr(
        run.materials
            .defined()
            .iter()
            .enumerate()
            .map(|(i, m)| {
                let mut look = Obj::new()
                    .set("rgb", Tree::Nums(m.rgb.to_vec()))
                    .set("transparency", m.transparency)
                    .set("textured", m.textured)
                    .set("cutOut", m.cut_out);
                if let Some(p) = &m.picture {
                    look = look.set("picture", crate::gdl::interp::picture_tree(p));
                }
                Tree::Arr(vec![Tree::Num(PartMaterials::BASE + i as f64), look.into()])
            })
            .collect(),
    );
    let mut o = Obj::new()
        .set("bodies", bodies)
        .set("plan", crate::gdl::interp::plan_tree(&run.plan))
        .set("warnings", warnings)
        .set("place", Tree::Nums(run.place.to_vec()))
        .set("placeFlat", Tree::Nums(run.place_flat.to_vec()))
        .set("file", Tree::Str16(run.file.clone()))
        .set("via", run.via)
        .set("has3d", run.has3d)
        .set("materials", materials);
    if let Some(r) = run.random {
        o = o.set("random", r);
    }
    o = o.set("light", match run.light {
        Some(p) => Tree::Nums(p.to_vec()),
        None => Tree::Null,
    });
    if !run.wires.is_empty() {
        o = o.set("wires", crate::gdl::interp::wires_tree(&run.wires));
    }
    o.into()
}

/// The operation (480): the list of parts over one library. Input { read, files, parts }; output per part: the PartRun tree,
/// null where runPart gives null, or { handedOver: true } where the TypeScript runs the part.
pub fn run_parts(input: &Tree) -> Result<Tree, String> {
    let read = input.get("read");
    let files_t = list_of(input.get("files"));
    let bytes: Vec<&[u8]> = files_t.iter().map(|f| f.get("bytes").as_bytes().unwrap_or(&[])).collect();
    let lib = Library::new(read, files_t, &bytes);
    Ok(Tree::Arr(run_each(&lib, list_of(input.get("parts")))))
}

/// Each placed part's run over one library (the loop of operation 480, shared with host_read.rs's probe): the PartRun tree,
/// null where runPart gives null, or { handedOver: true } where the part must run in TypeScript.
pub fn run_each(lib: &Library<'_>, parts: &[Tree]) -> Vec<Tree> {
    let mut out = Vec::with_capacity(parts.len());
    for p in parts {
        let part = part_in(p);
        match run_part(lib, &part) {
            Ok(Some(run)) => out.push(part_run_tree(&run)),
            Ok(None) => out.push(Tree::Null),
            Err(_) => out.push(Obj::new().set("handedOver", true).into()),
        }
    }
    out
}

/// A placed element from its Tree: the fields runPart reads.
pub fn part_in(p: &Tree) -> PartIn {
    let lib = match p.get("libPart") {
        Tree::Obj(_) => Some(LibUse {
            file_name: units_of(p.get("libPart").get("fileName")),
            main: text_of(p.get("libPart").get("mainGuid")).unwrap_or_default(),
            revision: text_of(p.get("libPart").get("revisionGuid")).unwrap_or_default(),
            subtype: text_of(p.get("libPart").get("subtype")).unwrap_or_default(),
        }),
        _ => None,
    };
    let params = list_of(p.get("gdlParams")).iter().map(|x| (units_of(x.get("name")), placed_value(x))).collect();
    let pos = p.get("pos").nums().unwrap_or_default();
    let at3 = |i: usize| pos.get(i).copied().unwrap_or(f64::NAN);
    PartIn {
        placed: component_globals::placed_of_value(p),
        opening: is_true(p.get("opening")),
        guid: text_of(p.get("guid")).unwrap_or_default(),
        floor: text_of(p.get("floor")),
        lib,
        params,
        mirrored: is_true(p.get("mirrored")),
        has_owner: !matches!(p.get("owner"), Tree::Null | Tree::Undefined),
        x: at3(0),
        y: at3(1),
        z: at3(2),
        angle: num_of(p.get("angle")),
        a: num_of(p.get("a")),
        b: num_of(p.get("b")),
        placed_height: p.get("height").as_f64().unwrap_or(0.0),
        wall: text_of(p.get("wall")),
        width: num_of(p.get("width")),
        along: num_of(p.get("along")),
        sill: num_of(p.get("sill")),
        other_side: is_true(p.get("otherSide")),
        ref_side: is_true(p.get("refSide")),
        frame: (num_of(p.get("frame")), is_true(p.get("frameAsWall"))),
        reveal: is_true(p.get("reveal")),
        reveal_depth_from_side: num_of(p.get("revealDepthFromSide")),
        jamb_depth: num_of(p.get("jambDepth")),
        jamb_depth2: num_of(p.get("jambDepth2")),
        jamb_depth_head: num_of(p.get("jambDepthHead")),
        jamb_depth_sill: num_of(p.get("jambDepthSill")),
    }
}

// ---- operations 480 to 483 -------------------------------------------------------------------------------------------

/// A table entry's pen or fill key: a JavaScript Map key (NaN one key, -0 as 0).
fn same_key(a: f64, b: f64) -> bool {
    js::map_key(a) == js::map_key(b)
}

/// The operations of this file (see the module comment): 480 runParts(input); 481 partKey([file, [[name, value]…]]);
/// 482 partsOut(input): per part, its bodies and plan symbol through the given looks ({ read, files, parts: [{ part, frame:
/// {o, x, y}, looks: [[material, look]…], pens: [[pen, attrs]…], fills: [[pattern, pen, background, attrs or null]…],
/// textHeight }] }); 483 panelParts(input): per part, its panel's bodies ({ read, files, parts: [{ part, polygon, flipped, along,
/// looks }] }). A part the TypeScript must run gives { handedOver: true }; one runPart gives null for gives null.
pub fn call(op: u32, input: &Tree) -> Result<Tree, String> {
    match op {
        480 => run_parts(input),
        481 => {
            let file = units_of(input.at(0));
            let params: Vec<(Units, Tree)> = list_of(input.at(1)).iter().map(|p| (units_of(p.at(0)), p.at(1).clone())).collect();
            Ok(Tree::Str16(crate::gdl_parts::part_key(&file, &params)))
        }
        482 => parts_out(input),
        483 => panel_out(input),
        _ => Err(format!("no operation {op}")),
    }
}

/// A frame from its Tree: { o: [x, y, z], x: [x, y], y: [x, y] } (numbers as lists).
fn frame_of(t: &Tree) -> crate::gdl_parts::Frame {
    let o = t.get("o").nums().unwrap_or_default();
    let x = t.get("x").nums().unwrap_or_default();
    let y = t.get("y").nums().unwrap_or_default();
    let at = |v: &[f64], i: usize| v.get(i).copied().unwrap_or(f64::NAN);
    crate::gdl_parts::Frame { o: [at(&o, 0), at(&o, 1), at(&o, 2)], x: [at(&x, 0), at(&x, 1)], y: [at(&y, 0), at(&y, 1)] }
}

/// The look objects of a table: the first entry whose key is the given number, else undefined (an empty object).
fn table_look(table: &Tree, key: f64) -> Tree {
    list_of(table).iter().find(|e| num_of(e.at(0)).is_nan() == key.is_nan() && same_key(num_of(e.at(0)), key)).map(|e| e.at(1).clone()).unwrap_or(Tree::Undefined)
}

/// 482: the part's bodies and symbol, for each part, from its run (or { handedOver: true }, or null).
fn parts_out(input: &Tree) -> Result<Tree, String> {
    let read = input.get("read");
    let files_t = list_of(input.get("files"));
    let bytes: Vec<&[u8]> = files_t.iter().map(|f| f.get("bytes").as_bytes().unwrap_or(&[])).collect();
    let lib = Library::new(read, files_t, &bytes);
    let mut out = Vec::new();
    for entry in list_of(input.get("parts")) {
        let part = part_in(entry.get("part"));
        let run = match run_part(&lib, &part) {
            Ok(r) => r,
            Err(_) => {
                out.push(Obj::new().set("handedOver", true).into());
                continue;
            }
        };
        let Some(run) = run else {
            out.push(Tree::Null);
            continue;
        };
        let frame = frame_of(entry.get("frame"));
        let looks = entry.get("looks");
        let look = |m: f64| table_look(looks, m);
        let bodies = crate::gdl_parts::part_bodies(&run.bodies, Some(&run.materials), &frame, &look);
        let pens = entry.get("pens");
        let fills = entry.get("fills");
        let pen_of = |p: f64| -> Tree {
            let found = list_of(pens).iter().find(|e| same_key(num_of(e.at(0)), p)).map(|e| e.at(1).clone());
            found.unwrap_or(Tree::Obj(Vec::new()))
        };
        let fill_of = |pattern: f64, pen: f64, bg: f64| -> Option<Tree> {
            let hit = list_of(fills).iter().find(|e| same_key(num_of(e.at(0)), pattern) && same_key(num_of(e.at(1)), pen) && same_key(num_of(e.at(2)), bg));
            match hit.map(|e| e.at(3)) {
                None | Some(Tree::Null) | Some(Tree::Undefined) => None,
                Some(v) => Some(v.clone()),
            }
        };
        let plan_look = crate::gdl_parts::PlanLook { pen: &pen_of, fill: &fill_of, text_height: num_of(entry.get("textHeight")) };
        let symbol = crate::gdl_parts::part_plan(&run.plan, &frame, &plan_look);
        out.push(Obj::new().set("bodies", Tree::Arr(bodies)).set("symbol", Tree::Arr(symbol)).into());
    }
    Ok(Tree::Arr(out))
}

/// 483: panelPartBodies of each part's run, for its panel's corners (see building_geom.rs).
fn panel_out(input: &Tree) -> Result<Tree, String> {
    let read = input.get("read");
    let files_t = list_of(input.get("files"));
    let bytes: Vec<&[u8]> = files_t.iter().map(|f| f.get("bytes").as_bytes().unwrap_or(&[])).collect();
    let lib = Library::new(read, files_t, &bytes);
    let mut out = Vec::new();
    for entry in list_of(input.get("parts")) {
        let part = part_in(entry.get("part"));
        let run = match run_part(&lib, &part) {
            Ok(r) => r,
            Err(_) => {
                out.push(Obj::new().set("handedOver", true).into());
                continue;
            }
        };
        let Some(run) = run else {
            out.push(Tree::Null);
            continue;
        };
        let polygon: Vec<[f64; 3]> = list_of(entry.get("polygon")).iter().map(|p| {
            let v = p.nums().unwrap_or_default();
            [v.first().copied().unwrap_or(f64::NAN), v.get(1).copied().unwrap_or(f64::NAN), v.get(2).copied().unwrap_or(f64::NAN)]
        }).collect();
        let flipped = entry.get("flipped").as_bool().unwrap_or(false);
        let along = entry.get("along").nums().unwrap_or_default();
        let looks = entry.get("looks");
        let look = |m: f64| table_look(looks, m);
        let bodies = crate::building_geom::panel_part_bodies(&run.bodies, Some(&run.materials), &polygon, [along.first().copied().unwrap_or(f64::NAN), along.get(1).copied().unwrap_or(f64::NAN)], flipped, &look)?;
        out.push(Tree::Arr(bodies));
    }
    Ok(Tree::Arr(out))
}
