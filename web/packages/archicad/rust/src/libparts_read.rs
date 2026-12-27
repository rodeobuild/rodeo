//! readLibParts (libparts.ts) step for step: the doors, windows, skylights, objects and lamps with their library parts and
//! GDL parameters, the catalogue of library parts, and the operations the module gives (60 to 65; probes 220 to 223).
//! A Map of the TypeScript's lists (lists and references share one object in the TypeScript; here each element gets its
//! own copy of the same values, which reads the same).

use crate::gdl_params::{self, Names, ParamList, LAYOUT_21, LAYOUT_25};
use crate::libparts::*;
use crate::objects::{byte, f64 as read_f64, parse_guid, u16, u32, Guid, Object, Objects, OBJECT_DATA};
use crate::text_value;
use rodeo_format::js;
use rodeo_format::{Obj, Value};
use std::borrow::Cow;
use std::collections::HashMap;
use std::rc::Rc;

/// The library part a placed element uses (libPart in libparts.ts).
pub struct LibUse {
    pub file_name: Vec<u16>,
    pub name: Vec<u16>,
    pub main: String,
    pub revision: String,
    pub subtype: String,
    pub library: Vec<u16>,
    pub user: Option<Guid>,
    pub current: Option<Guid>,
    pub value: Value,
}

/// The fields every placed element has (placed() in libparts.ts).
pub struct Placed {
    pub guid: Guid,
    pub floor: Option<Guid>,
    pub layer: i64,
    pub lib: Option<Rc<LibUse>>,
    pub params: Rc<ParamList>,
    pub group: Option<Guid>,
    pub database: Option<Guid>,
}

/// The library parts and parameter lists that a read's placed records point at. A placed record carries a slot number under
/// `libPart` (its part's Value, stored once per part) and under `params` (its list, stored once per list; slot 0 is the empty
/// list). A record with no library part has Null under `libPart`. Op 60 materialises the slots into its answer.
#[derive(Default)]
pub struct PartTable {
    pub uses: Vec<Value>,
    pub lists: Vec<ParamList>,
}

impl PartTable {
    /// A record's library part: the table's Value for its slot, or the field itself when it holds no slot (Null or a Value a
    /// caller built with the part in it, as the probes' records have).
    pub fn lib_part<'t>(&'t self, rec: &'t Value) -> &'t Value {
        match rec.get("libPart") {
            Value::Num(i) => &self.uses[*i as usize],
            v => v,
        }
    }

    /// A record's parameter list as rows, when the record has its slot (None when it holds its own field).
    pub fn param_list<'t>(&'t self, rec: &'t Value) -> Option<&'t ParamList> {
        match rec.get("params") {
            Value::Num(i) => Some(&self.lists[*i as usize]),
            _ => None,
        }
    }

    /// A record's parameter list: the table's list for its slot, or the field itself when it holds no slot.
    pub fn params<'t>(&'t self, rec: &'t Value) -> Cow<'t, Value> {
        match rec.get("params") {
            Value::Num(i) => Cow::Owned(self.lists[*i as usize].to_value()),
            v => Cow::Borrowed(v),
        }
    }
}

/// The records of a read with each slot replaced by its table Value (the answer of op 60: the same Values as before the slots).
/// One record with its slots replaced by their table Values (a record with no slots comes back as it is).
pub fn materialized_record(mut rec: Value, table: &PartTable) -> Value {
    if let Value::Obj(kv) = &mut rec {
        for (rk, rv) in kv.iter_mut() {
            let Value::Num(i) = rv else { continue };
            let slot = *i as usize;
            match rk.as_str() {
                "libPart" => *rv = table.uses[slot].clone(),
                "params" => *rv = table.lists[slot].to_value(),
                _ => {}
            }
        }
    }
    rec
}

pub fn materialized(mut lp: Value, table: &PartTable) -> Value {
    if let Value::Obj(fields) = &mut lp {
        for (k, v) in fields.iter_mut() {
            if !matches!(k.as_str(), "doors" | "windows" | "skylights" | "objects" | "lamps") {
                continue;
            }
            if let Value::Arr(recs) = v {
                for rec in recs.iter_mut() {
                    *rec = materialized_record(rec.take(), table);
                }
            }
        }
    }
    lp
}

/// A library part in the catalogue (its Mutable<LibraryPart> in libparts.ts).
#[derive(Default)]
struct Part {
    file_name: Vec<u16>,
    name: Option<Vec<u16>>,
    main: Option<String>,
    revision: Option<String>,
    subtype: Option<String>,
    library: Option<Vec<u16>>,
    header: Option<String>,
    content: Option<String>,
    embedded: Option<String>,
    uses: u64,
    /// the kinds it has, as bits: door 1, window 2, skylight 4, lamp 8, object 16
    kinds: u8,
}

fn kind_bit(kind: &str) -> u8 {
    match kind {
        "door" => 1,
        "window" => 2,
        "skylight" => 4,
        "lamp" => 8,
        "object" => 16,
        _ => 0,
    }
}

/// The units of a text Value (a string, or the units of one with a lone surrogate).
pub fn units_of(v: &Value) -> Vec<u16> {
    match v {
        Value::Str(s) => s.encode_utf16().collect(),
        Value::Str16(u) => u.clone(),
        _ => Vec::new(),
    }
}

/// A text as its Value, or null for none.
fn opt_text(u: Option<&Vec<u16>>) -> Value {
    match u {
        Some(u) => text_value(u),
        None => Value::Null,
    }
}

fn opt_str(s: Option<&String>) -> Value {
    match s {
        Some(s) => Value::Str(s.clone()),
        None => Value::Null,
    }
}

fn units(s: &str) -> Vec<u16> {
    s.encode_utf16().collect()
}

/// A list of text as the JavaScript strings' units, with "file:" in front.
fn file_key(lower_name: &[u16]) -> Vec<u16> {
    let mut k = units("file:");
    k.extend_from_slice(lower_name);
    k
}

/// readGdlParams: a VBElem::User/Current/ProgramGDLParamList object's parameters, in their order.
pub fn read_gdl_params(d: &[u8], names: &mut Names) -> R<ParamList> {
    let len = d.len() as i64;
    let is21 = u16(d, OBJECT_DATA + 2) == 5;
    let b = OBJECT_DATA + if is21 { 11 } else { 18 };
    if u16(d, OBJECT_DATA) != 1 || b + 4 > len {
        return Err("not a parameter list".to_string());
    }
    if b + u32(d, b - 4) as i64 > len {
        return Err("parameter list runs past the object".to_string());
    }
    gdl_params::read_param_list_at(d, b, if is21 { LAYOUT_21 } else { LAYOUT_25 }, names)
}

/// numberParam: the value of the first parameter with that name (ASCII letters of any case) when it is a finite number.
fn number_param(list: &ParamList, name: &str) -> Option<f64> {
    let i = (0..list.len()).find(|&i| list.name(i).eq_ignore_ascii_case(name))?;
    match list.num(i) {
        Some(x) if x.is_finite() => Some(x),
        _ => None,
    }
}

/// ZZYZX, gs_light_* and the other names are ASCII, so an ASCII match is the TypeScript's lowercase match.
const EXCLUDED_21: &[&str] = &["marker", "title", "break", "numbering", "description", "up-down", "zigzag", "contour", "junction", "sun shade", "stringer", "beam", "walking", "landing", "grid"];

/// EXCLUDED_21.test(name): one of the words, in any case, somewhere in the name.
fn excluded_21(name: &[u16]) -> bool {
    EXCLUDED_21.iter().any(|w| (0..name.len()).any(|i| ascii_ci_at_pub(name, i, w)))
}

fn ascii_ci_at_pub(u: &[u16], at: usize, text: &str) -> bool {
    u.len() >= at + text.len() && u[at..at + text.len()].iter().zip(text.bytes()).all(|(c, t)| *c < 128 && (*c as u8).to_ascii_lowercase() == t)
}

/// STAIR_STEP_21: the stair's tread and riser library parts of Archicad 21, "tread 21.gsm" or "riser 21.gsm" in any case.
fn is_stair_step_21(name: &[u16]) -> bool {
    name.len() == 12 && (ascii_ci_at_pub(name, 0, "tread 21.gsm") || ascii_ci_at_pub(name, 0, "riser 21.gsm"))
}

/// OWNER_LINKS: the kind of the element a Symb refers to, by its reference type.
fn owner_kind(key: &Guid) -> Option<&'static str> {
    OWNER_LINKS.iter().find(|(g, _)| g == key).map(|(_, k)| *k)
}

struct Reader<'r, 'a> {
    objects: &'r Objects<'a>,
    problems: Vec<(&'static str, u64)>,
    /// the parameter lists by GUID (null when unreadable), read once each
    lists: HashMap<Guid, Option<Rc<ParamList>>>,
    /// the parameter list objects by class, in the order current, user, program
    param_objs: [(&'static str, HashMap<Guid, &'r Object<'a>>); 3],
    uses: HashMap<Guid, Option<Rc<LibUse>>>,
    refs: HashMap<Guid, &'r Object<'a>>,
    refs21: HashMap<Guid, &'r Object<'a>>,
    cat: Vec<(Vec<u16>, Part)>,
    cat_index: HashMap<Vec<u16>, usize>,
    story_by_referee: Option<HashMap<Guid, Guid>>,
    /// the slots the placed records point at, and the shared values behind them (kept alive by the map's Rc)
    table: PartTable,
    use_slots: HashMap<*const LibUse, (usize, Rc<LibUse>)>,
    list_slots: HashMap<*const ParamList, (usize, Rc<ParamList>)>,
    /// the parameter names of the lists read (shared by their rows)
    names: Names,
}

fn by_guid<'r, 'a>(objects: &'r Objects<'a>, cls: &str) -> HashMap<Guid, &'r Object<'a>> {
    let mut m = HashMap::new();
    for o in objects.get(cls) {
        m.insert(o.guid, o);
    }
    m
}

/// readLibParts' state: the catalogue, the caches of lists and uses, and the problems, in the order the TypeScript makes them.
impl<'r, 'a> Reader<'r, 'a> {
    fn new(objects: &'r Objects<'a>) -> Self {
        Reader {
            objects,
            problems: Vec::new(),
            lists: HashMap::new(),
            param_objs: [
                (CLS_CURRENT_PARAMS, by_guid(objects, CLS_CURRENT_PARAMS)),
                (CLS_USER_PARAMS, by_guid(objects, CLS_USER_PARAMS)),
                (CLS_PROGRAM_PARAMS, by_guid(objects, CLS_PROGRAM_PARAMS)),
            ],
            uses: HashMap::new(),
            refs: by_guid(objects, CLS_REFERENCE),
            refs21: by_guid(objects, CLS_REFERENCE21),
            cat: Vec::new(),
            cat_index: HashMap::new(),
            story_by_referee: None,
            table: PartTable { uses: Vec::new(), lists: vec![ParamList::default()] },
            names: Names::new(),
            use_slots: HashMap::new(),
            list_slots: HashMap::new(),
        }
    }

    /// The slot of a library part's Value, stored on first use.
    fn use_slot(&mut self, u: &Rc<LibUse>) -> usize {
        let key = Rc::as_ptr(u);
        if let Some((i, _)) = self.use_slots.get(&key) {
            return *i;
        }
        // a placeholder: into_table moves the value out of its Rc once the reader's own copies are gone (no clone here)
        let i = self.table.uses.len();
        self.table.uses.push(Value::Undefined);
        self.use_slots.insert(key, (i, u.clone()));
        i
    }

    /// The slot of a parameter list, stored on first use (an empty list is always slot 0).
    fn list_slot(&mut self, l: &Rc<ParamList>) -> usize {
        if l.is_empty() {
            return 0;
        }
        let key = Rc::as_ptr(l);
        if let Some((i, _)) = self.list_slots.get(&key) {
            return *i;
        }
        // a placeholder: into_table moves the list out of its Rc (the reader's cache and this slot held two copies until then)
        let i = self.table.lists.len();
        self.table.lists.push(ParamList::default());
        self.list_slots.insert(key, (i, l.clone()));
        i
    }

    /// The finished table: each slot's Value moved out of the Rc that held it, and cloned only where another holder keeps the Rc.
    /// The caches (the lists and the uses by GUID) are dropped first, so the moved values are the only copies.
    fn into_table(mut self) -> PartTable {
        let mut table = std::mem::take(&mut self.table);
        self.lists.clear();
        self.uses.clear();
        // each copy is made exact-sized (a clone trims the parse's spare capacity) and the original freed at once, so the peak
        // is the one copy of the lists, not two
        for (_, (i, rc)) in std::mem::take(&mut self.list_slots) {
            table.lists[i] = match Rc::try_unwrap(rc) {
                Ok(v) => v,
                Err(rc) => (*rc).clone(),
            };
        }
        self.names.clear();
        for (_, (i, u)) in std::mem::take(&mut self.use_slots) {
            table.uses[i] = match Rc::try_unwrap(u) {
                Ok(lu) => lu.value.clone(),
                Err(u) => u.value.clone(),
            };
        }
        table
    }

    fn fail(&mut self, name: &'static str) {
        add_problem(&mut self.problems, name);
    }

    fn lower(&mut self, u: &[u16]) -> Vec<u16> {
        lower_units(u)
    }

    /// partFor: the catalogue's entry under `key`, made with its file name when it is new.
    fn part_for(&mut self, key: Vec<u16>, file_name: Vec<u16>) -> usize {
        if let Some(&i) = self.cat_index.get(&key) {
            return i;
        }
        let i = self.cat.len();
        self.cat.push((key.clone(), Part { file_name, ..Part::default() }));
        self.cat_index.insert(key, i);
        i
    }

    /// listOf: the parameters of the list `guid` (null when there is none or it doesn't read), each list read once.
    fn list_of(&mut self, guid: Option<Guid>) -> Option<Rc<ParamList>> {
        let g = guid?;
        if let Some(v) = self.lists.get(&g) {
            return v.clone();
        }
        let found = self.param_objs.iter().find_map(|(cls, m)| m.get(&g).map(|o| (*cls, *o)));
        let got = match found {
            // a list of a whole-model gather is kept packed (objects.rs LAZY_PARAM_CLASSES): its payload is decoded here, for this read only
            Some((cls, o)) => match self.objects.payload(cls, o).map(|p| {
                // the decode records the classification scan's link facts for this stored object (Objects::note_decoded)
                self.objects.note_decoded(cls, o, &p);
                p
            }) {
                Ok(p) => match read_gdl_params(&p, &mut self.names) {
                    Ok(v) => Some(Rc::new(v)),
                    Err(_) => {
                        self.fail(class_name(cls));
                        None
                    }
                },
                Err(_) => {
                    self.fail(class_name(cls));
                    None
                }
            },
            None => None,
        };
        self.lists.insert(g, got.clone());
        got
    }

    /// useOf: the library part a reference object describes (LibPartReference, or Archicad 21's), read once each.
    fn use_of(&mut self, guid: Option<Guid>) -> Option<Rc<LibUse>> {
        let g = guid?;
        if let Some(v) = self.uses.get(&g) {
            return v.clone();
        }
        let o = self.refs.get(&g).copied();
        let o21 = if o.is_none() { self.refs21.get(&g).copied() } else { None };
        let mut result = None;
        if let Some(o21) = o21 {
            match reference_of_21(o21.data) {
                Ok(r) => {
                    let value = Obj::new()
                        .set("reference", guid_hex(&g))
                        .set("fileName", text_value(&r.file_name))
                        .set("name", text_value(&r.name))
                        .set("mainGuid", r.main.as_str())
                        .set("revisionGuid", r.revision.as_str())
                        .set("subtype", r.subtype.as_str())
                        .set("library", text_value(&r.library))
                        .set("userParams", Value::Null)
                        .set("currentParams", Value::Null)
                        .set("programParams", Value::Null);
                    result = Some(Rc::new(LibUse {
                        file_name: r.file_name,
                        name: r.name,
                        main: r.main,
                        revision: r.revision,
                        subtype: r.subtype,
                        library: r.library,
                        user: None,
                        current: None,
                        value: value.into(),
                    }));
                }
                Err(_) => self.fail(class_name(CLS_REFERENCE21)),
            }
        } else if let Some(o) = o {
            match reference_of(o.data) {
                Ok(r) => {
                    let user = one(&r.links, LINK_USER_PARAMS);
                    let current = one(&r.links, LINK_CURRENT_PARAMS);
                    let program = one(&r.links, LINK_PROGRAM_PARAMS);
                    let value = Obj::new()
                        .set("reference", guid_hex(&g))
                        .set("fileName", text_value(&r.file_name))
                        .set("name", text_value(&r.name))
                        .set("mainGuid", r.main.as_str())
                        .set("revisionGuid", r.revision.as_str())
                        .set("subtype", r.subtype.as_str())
                        .set("library", text_value(&r.library))
                        .set("userParams", opt_hex(user))
                        .set("currentParams", opt_hex(current))
                        .set("programParams", opt_hex(program));
                    result = Some(Rc::new(LibUse {
                        file_name: r.file_name,
                        name: r.name,
                        main: r.main,
                        revision: r.revision,
                        subtype: r.subtype,
                        library: r.library,
                        user,
                        current,
                        value: value.into(),
                    }));
                }
                Err(_) => self.fail(class_name(CLS_REFERENCE)),
            }
        }
        self.uses.insert(g, result.clone());
        result
    }

    /// The parameters of an element: its own lists (Archicad 21) or its part's, the Current list first.
    fn params_of(&mut self, fr: &Frame, lib: &Option<Rc<LibUse>>) -> Rc<ParamList> {
        let Some(u) = lib else { return Rc::new(ParamList::default()) };
        let got = if fr.version == 21 {
            let cur = one(&fr.links, LINK21_CURRENT_PARAMS);
            let usr = one(&fr.links, LINK21_USER_PARAMS);
            match self.list_of(cur) {
                Some(x) => Some(x),
                None => self.list_of(usr),
            }
        } else {
            let (cur, usr) = (u.current, u.user);
            match self.list_of(cur) {
                Some(x) => Some(x),
                None => self.list_of(usr),
            }
        };
        got.unwrap_or_default()
    }

    /// placed(): the element's fields, and its part (added to the catalogue, as a use).
    fn placed(&mut self, guid: Guid, fr: &Frame, story_key: Guid, part_keys: &[Guid], kind: &'static str) -> Placed {
        let keys: Vec<Guid> = if fr.version == 21 { vec![LINK21_PART] } else { part_keys.to_vec() };
        let mut lib = None;
        for k in keys {
            lib = self.use_of(one(&fr.links, k));
            if lib.is_some() {
                break;
            }
        }
        let params = self.params_of(fr, &lib);
        if let Some(u) = &lib {
            // a 21 part has no GUID in its reference: it is catalogued by its file name
            let key = if u.main.is_empty() {
                let lower = self.lower(&u.file_name);
                file_key(&lower)
            } else {
                units(&u.main)
            };
            let idx = self.part_for(key, u.file_name.clone());
            let p = &mut self.cat[idx].1;
            if p.name.is_none() {
                p.name = Some(u.name.clone());
            }
            if p.main.is_none() && !u.main.is_empty() {
                p.main = Some(u.main.clone());
            }
            if p.revision.is_none() && !u.revision.is_empty() {
                p.revision = Some(u.revision.clone());
            }
            if p.subtype.is_none() && !u.subtype.is_empty() {
                p.subtype = Some(u.subtype.clone());
            }
            if p.library.is_none() && !u.library.is_empty() {
                p.library = Some(u.library.clone());
            }
            p.uses += 1;
            p.kinds |= kind_bit(kind);
        }
        Placed { guid, floor: one(&fr.links, story_key), layer: fr.layer, lib, params, group: one(&fr.links, LINK_GROUP), database: one(&fr.links, LINK_DATABASE) }
    }

    /// The first fields of a placed element, in placed()'s order.
    fn placed_fields(&mut self, p: &Placed, floor: Option<Guid>, id: &[u16]) -> Obj {
        let lib = match &p.lib {
            Some(u) => Value::Num(self.use_slot(u) as f64),
            None => Value::Null,
        };
        let params = Value::Num(self.list_slot(&p.params) as f64);
        Obj::new()
            .set("guid", guid_hex(&p.guid))
            .set("floor", opt_hex(floor))
            .set("layer", p.layer as f64)
            .set("id", text_value(id))
            .set("libPart", lib)
            .set("params", params)
            .set("group", opt_hex(p.group))
            .set("database", opt_hex(p.database))
    }

    /// A door or window (the try block of readLibParts' opening loop).
    fn wall_opening(&mut self, o: &Object<'a>, kind: &'static str, wall_key: Guid) -> R<Value> {
        let d = o.data;
        let fr = frame_for(d, false)?;
        let q = fr.f + fr.s;
        let id = if fr.version == 21 { id_of_21(d) } else { id_at(d, q + 0x6e, fr.block_end)? };
        let b = fr.block_end;
        if b + 0x72 > fr.links.at {
            return Err("opening data runs short".to_string());
        }
        let width = read_f64(d, q + 0x1c)?;
        let height = read_f64(d, q + 0x24)?;
        // its middle's place; in 21 the edge's its anchor names
        let edge = if fr.version == 21 { byte(d, b + 0x0c) as u8 as i8 } else { 0 };
        let along = read_f64(d, b + 0x0f)? + if edge < 0 { width / 2.0 } else if edge > 0 { -width / 2.0 } else { 0.0 };
        let vertical = u16(d, b + 0x68);
        let stored = read_f64(d, b + 0x37)?;
        let sill = if vertical == 3 { stored - height } else { stored };
        let mut rest = [0.0f64; 6];
        let offs: [i64; 6] = [0x3f, 0x47, 0x4f, 0x57, 0x5f, 0x6a];
        for (i, off) in offs.iter().enumerate() {
            rest[i] = read_f64(d, b + *off)?;
        }
        finite(&[width, height, along, stored, rest[0], rest[1], rest[2], rest[3], rest[4], rest[5]])?;
        let base = self.placed(o.guid, &fr, LINK_OPENING_STORY, &[LINK_OPENING_PART, LINK_OBJECT_PART], kind);
        let head = sill + height;
        Ok(self.placed_fields(&base, base.floor, &id)
            .set("wall", opt_hex(one(&fr.links, wall_key)))
            .set("width", width)
            .set("height", height)
            .set("along", along)
            .set("sill", sill)
            .set("head", head)
            .set("sillFrom", if vertical == 0 || vertical == 3 { "wall" } else { "story" })
            .set("mirrored", ne0(d, q + 0x17))
            .set("otherSide", ne0(d, q + 0x18))
            .set("refSide", ne0(d, q + 0x19))
            .set("anchor", (byte(d, b + 0x0c) as u8 as i8) as f64)
            .set("reveal", ne0(d, b + 0x67))
            .set("revealDepthOffset", rest[0])
            .set("jambDepthHead", rest[1])
            .set("jambDepthSill", rest[2])
            .set("jambDepth", rest[3])
            .set("jambDepth2", rest[4])
            .set("revealDepthFromSide", rest[5])
            .set("marker", opt_hex(one(&fr.links, LINK_MARKER)))
            .into())
    }

    /// A skylight (frameOf only, as in libparts.ts).
    fn skylight(&mut self, o: &Object<'a>) -> R<Value> {
        let d = o.data;
        let fr = frame_of(d)?;
        let q = fr.f + fr.s;
        let id = id_at(d, q + 0x6e, fr.block_end)?;
        let b = fr.block_end + 10;
        if b + 88 > fr.links.at {
            return Err("skylight data runs short".to_string());
        }
        let width = read_f64(d, q + 0x1c)?;
        let height = read_f64(d, q + 0x24)?;
        let mut v = [0.0f64; 11];
        for (i, x) in v.iter_mut().enumerate() {
            *x = read_f64(d, b + 8 * i as i64)?;
        }
        let mut all = vec![width, height];
        all.extend_from_slice(&v);
        finite(&all)?;
        let base = self.placed(o.guid, &fr, LINK_SKYLIGHT_STORY, &[LINK_OPENING_PART, LINK_OBJECT_PART], "skylight");
        Ok(self.placed_fields(&base, base.floor, &id)
            .set("roof", opt_hex(one(&fr.links, LINK_SKYLIGHT_ROOF)))
            .set("width", width)
            .set("height", height)
            .set("mirrored", ne0(d, q + 0x17))
            .set("otherSide", ne0(d, q + 0x18))
            .set("position", Obj::new().set("x", v[2]).set("y", v[3]))
            .set("level", v[6])
            .set("azimuth", v[7])
            .set("pitch", v[8])
            .into())
    }

    /// The story of an element that refers to a stair part's element (storyOfReferee), built once from every object.
    fn story_of_referee(&mut self, guid: Guid) -> Option<Guid> {
        if self.story_by_referee.is_none() {
            let mut m: HashMap<Guid, Guid> = HashMap::new();
            let objects = self.objects;
            // a stored class's bad allocation is the classifications read's error: that read runs over these objects first
            let _ = objects.for_each_payload(|o| {
                let Some(l) = links_of(o.data) else { return };
                let Some(story) = one(&l, LINK_OBJECT_STORY) else { return };
                for en in &l.entries {
                    for r in &en.refs {
                        m.entry(*r).or_insert(story);
                    }
                }
            });
            self.story_by_referee = Some(m);
        }
        self.story_by_referee.as_ref().and_then(|m| m.get(&guid).copied())
    }

    /// A Symb or a Light: `Some((is a lamp, value))`, or None when Archicad 21 leaves it to its own decoder.
    fn object_of(&mut self, o: &Object<'a>, light: bool) -> R<Option<(bool, Value)>> {
        let d = o.data;
        let fr = frame_for(d, true)?;
        let q = fr.f + fr.s;
        let id = if fr.is22 {
            fr.id22.clone().unwrap_or_default()
        } else if fr.version == 21 {
            id_of_21(d)
        } else {
            id_at(d, q + 0x77, fr.block_end)?
        };
        let x = read_f64(d, q + 0x26)?;
        let y = read_f64(d, q + 0x2e)?;
        let angle = read_f64(d, q + 0x36)?;
        let z = read_f64(d, q + 0x3e)?;
        let a = read_f64(d, q + 0x46)?;
        let b = read_f64(d, q + 0x4e)?;
        finite(&[x, y, angle, z, a, b])?;
        let base = self.placed(o.guid, &fr, LINK_OBJECT_STORY, &[LINK_OBJECT_PART, LINK_OPENING_PART], if light { "lamp" } else { "object" });
        let mut owner: Option<(&'static str, Guid)> = None;
        for e in &fr.links.entries {
            if let Some(kind) = owner_kind(&e.key) {
                if !e.refs.is_empty() {
                    owner = Some((kind, e.refs[0]));
                    break;
                }
            }
        }
        let (file_name, name): (&[u16], &[u16]) = match &base.lib {
            Some(u) => (u.file_name.as_slice(), u.name.as_slice()),
            None => (&[], &[]),
        };
        // (an Archicad 22 element is placed as 25 to 29's are: its markers and parts are kept, see layout_22_of)
        let legacy21 = fr.version == 21 && !fr.is22;
        let step_of_21 = legacy21 && owner.is_some_and(|(k, _)| k == "stair part") && is_stair_step_21(file_name);
        if legacy21 && !step_of_21 && (owner.is_some() || excluded_21(name)) {
            return Ok(None);
        }
        if legacy21 && is_stair_step_21(file_name) && x == 0.0 && y == 0.0 && z == 0.0 {
            return Ok(None);
        }
        let stair_story = match owner {
            Some((_, g)) if step_of_21 => self.story_of_referee(g),
            _ => None,
        };
        let floor = base.floor.or(stair_story);
        let height = number_param(&base.params, "ZZYZX");
        let owner_value = match owner {
            Some((kind, g)) => Obj::new().set("kind", kind).set("guid", guid_hex(&g)).into(),
            None => Value::Null,
        };
        let obj = self.placed_fields(&base, floor, &id)
            .set("position", Obj::new().set("x", x).set("y", y).set("z", z))
            .set("angle", angle)
            .set("mirrored", ne0(d, q + 0x21))
            .set("a", a)
            .set("b", b)
            .set("height", opt_num(height))
            .set("owner", owner_value);
        if !light {
            return Ok(Some((false, obj.into())));
        }
        let sw = number_param(&base.params, "gs_light_switch");
        let rgb = [number_param(&base.params, "gs_color_red"), number_param(&base.params, "gs_color_green"), number_param(&base.params, "gs_color_blue")];
        let channel = |v: f64| js::round(js::min(1.0, js::max(0.0, v)) * 255.0);
        let on = match sw {
            None => ne0(d, q + 0x22),
            Some(s) => s != 0.0,
        };
        let color = match (rgb[0], rgb[1], rgb[2]) {
            (Some(r), Some(g), Some(bl)) => Obj::new().set("r", channel(r)).set("g", channel(g)).set("b", channel(bl)).into(),
            _ => Value::Null,
        };
        let lamp = obj.set("on", on).set("color", color).set("intensity", opt_num(number_param(&base.params, "gs_light_intensity")));
        Ok(Some((true, lamp.into())))
    }

    /// The readLibParts' whole: the packed library's files, the headers, and the embedded library (the catalogue's last part).
    fn finish_catalogue(&mut self) -> Vec<Value> {
        // every catalogued part, in the order it was first added
        let mut out = Vec::new();
        let cat = std::mem::take(&mut self.cat);
        for (_, p) in cat {
            let from_subtype = p.subtype.as_ref().and_then(|s| kind_of(std::slice::from_ref(s)));
            let kind = [(1u8, "door"), (2, "window"), (4, "skylight"), (8, "lamp"), (16, "object")]
                .iter()
                .find(|(bit, _)| p.kinds & bit != 0)
                .map(|(_, k)| *k)
                .or(from_subtype)
                .unwrap_or("other");
            out.push(
                Obj::new()
                    .set("fileName", text_value(&p.file_name))
                    .set("name", opt_text(p.name.as_ref()))
                    .set("mainGuid", opt_str(p.main.as_ref()))
                    .set("revisionGuid", opt_str(p.revision.as_ref()))
                    .set("subtype", opt_str(p.subtype.as_ref()))
                    .set("kind", kind)
                    .set("library", opt_text(p.library.as_ref()))
                    .set("header", opt_str(p.header.as_ref()))
                    .set("content", opt_str(p.content.as_ref()))
                    .set("embedded", opt_str(p.embedded.as_ref()))
                    .set("uses", p.uses as f64)
                    .into(),
            );
        }
        out
    }
}

fn opt_num(v: Option<f64>) -> Value {
    match v {
        Some(x) => Value::Num(x),
        None => Value::Null,
    }
}

/// readLibParts(objects): the library part elements, the parts they place, and the library catalogue. Returns the
/// LibParts object, or the hand-off for the TypeScript when a name must be lower-cased that Rust cannot lower to the bit.
/// readLibParts with each placed record carrying slots (see PartTable), and the table they point at.
pub fn read_lib_parts_indexed(objects: &Objects) -> R<(Value, PartTable)> {
    read_lib_parts_with(objects, &library_links(objects))
}

/// read_lib_parts_indexed with the packed library's links taken already (`library_links` or `packed_library`), so the
/// gathered class they were read from need not be there.
pub fn read_lib_parts_with(objects: &Objects, links: &LibLinks) -> R<(Value, PartTable)> {
    let mut rd = Reader::new(objects);
    let mut doors: Vec<Value> = Vec::new();
    let mut windows: Vec<Value> = Vec::new();
    for (cls, kind, wall_key) in [(CLS_DOOR, "door", LINK_DOOR_WALL), (CLS_WINDOW, "window", LINK_WINDOW_WALL)] {
        for o in objects.get(cls) {
            match rd.wall_opening(o, kind, wall_key) {
                Ok(v) => {
                    if kind == "door" {
                        doors.push(v)
                    } else {
                        windows.push(v)
                    }
                }
                Err(_) => rd.fail(class_name(cls)),
            }
        }
    }
    let mut skylights: Vec<Value> = Vec::new();
    for o in objects.get(CLS_SKYLIGHT) {
        match rd.skylight(o) {
            Ok(v) => skylights.push(v),
            Err(_) => rd.fail(class_name(CLS_SKYLIGHT)),
        }
    }
    let mut objects_out: Vec<Value> = Vec::new();
    let mut lamps: Vec<Value> = Vec::new();
    for (cls, light) in [(CLS_SYMB, false), (CLS_LIGHT, true)] {
        for o in objects.get(cls) {
            match rd.object_of(o, light) {
                Ok(Some((true, v))) => lamps.push(v),
                Ok(Some((false, v))) => objects_out.push(v),
                Ok(None) => {}
                Err(_) => rd.fail(class_name(cls)),
            }
        }
    }

    // the packed library: one header per file, linked to its content
    for &(k, v) in &links.problems {
        add_problems(&mut rd.problems, k, v);
    }
    let mut files_by_guid: HashMap<Guid, &LinkFile> = HashMap::new();
    for f in &links.files {
        files_by_guid.insert(f.guid, f);
    }
    // byFile: a lower-cased file name to the catalogue key of the part with that file (the last one wins)
    let mut by_file: HashMap<Vec<u16>, Vec<u16>> = HashMap::new();
    for i in 0..rd.cat.len() {
        let name = rd.cat[i].1.file_name.clone();
        let lower = rd.lower(&name);
        let key = rd.cat[i].0.clone();
        by_file.insert(lower, key);
    }
    let (headers, header_problems) = read_library_headers(objects);
    for (k, v) in header_problems {
        add_problems(&mut rd.problems, k, v);
    }
    for h in &headers {
        let file = h.content.and_then(|c| files_by_guid.get(&c).copied());
        if !h.gdl {
            continue;
        }
        match file {
            Some(f) => {
                if f.gsm.is_none() {
                    continue;
                }
            }
            None => {
                if !ends_with_gsm_pub(&h.file_name) {
                    continue;
                }
            }
        }
        let key = match file.and_then(|f| f.gsm.as_ref()) {
            Some(gsm) => units(&gsm.main),
            None => {
                let lower = rd.lower(&h.file_name);
                match by_file.get(&lower) {
                    Some(k) => k.clone(),
                    None => file_key(&lower),
                }
            }
        };
        let idx = rd.part_for(key, h.file_name.clone());
        let header_text = guid_hex(&h.header);
        let content_text = h.content.as_ref().map(guid_hex);
        let p = &mut rd.cat[idx].1;
        p.header = Some(header_text);
        p.content = content_text;
        if let Some(gsm) = file.and_then(|f| f.gsm.as_ref()) {
            if p.main.is_none() {
                p.main = Some(gsm.main.clone());
            }
            if p.revision.is_none() {
                p.revision = Some(gsm.revision.clone());
            }
            if let Some(k) = kind_of(&gsm.ancestry) {
                p.kinds |= kind_bit(k);
            }
        }
    }
    for o in objects.get(CLS_EMBEDDED) {
        match read_embedded(o.data) {
            Ok((path, Some(bytes))) => {
                let Some(gsm) = read_gsm(bytes) else { continue };
                let file_name = path.last().cloned().unwrap_or_default();
                let idx = rd.part_for(units(&gsm.main), file_name);
                let p = &mut rd.cat[idx].1;
                p.embedded = Some(guid_hex(&o.guid));
                if p.main.is_none() {
                    p.main = Some(gsm.main.clone());
                }
                if p.revision.is_none() {
                    p.revision = Some(gsm.revision.clone());
                }
                if let Some(k) = kind_of(&gsm.ancestry) {
                    p.kinds |= kind_bit(k);
                }
            }
            Ok((_, None)) => {}
            Err(_) => rd.fail(class_name(CLS_EMBEDDED)),
        }
    }
    let library_parts = rd.finish_catalogue();
    let problems = rd.problems.iter().fold(Obj::new(), |o, (k, n)| o.set(*k, *n as f64));
    let table = rd.into_table();
    let lp = Obj::new()
        .set("doors", Value::Arr(doors))
        .set("windows", Value::Arr(windows))
        .set("skylights", Value::Arr(skylights))
        .set("objects", Value::Arr(objects_out))
        .set("lamps", Value::Arr(lamps))
        .set("libraryParts", Value::Arr(library_parts))
        .set("problems", problems)
        .into();
    Ok((lp, table))
}

/// readLibParts with the placed records made whole (op 60 answers this).
pub fn read_lib_parts_value(objects: &Objects) -> R<Value> {
    let (lp, table) = read_lib_parts_indexed(objects)?;
    Ok(materialized(lp, &table))
}

fn ends_with_gsm_pub(u: &[u16]) -> bool {
    let n = u.len();
    n >= 4 && u[n - 4] == b'.' as u16 && ascii_ci_at_pub(u, n - 3, "gsm")
}

// ---- the operations --------------------------------------------------------------------------------------

fn gsm_value(g: &GsmFile) -> Value {
    let sections: Vec<Value> = g.sections.iter().map(|s| Obj::new().set("name", s.name.as_str()).set("offset", s.offset as f64).set("length", s.length as f64).into()).collect();
    Obj::new()
        .set("version", g.version as f64)
        .set("signature", g.signature.as_str())
        .set("mainGuid", g.main.as_str())
        .set("revisionGuid", g.revision.as_str())
        .set("sections", Value::Arr(sections))
        .set("ancestry", Value::Arr(g.ancestry.iter().map(|a| Value::Str(a.clone())).collect()))
        .into()
}

fn gsm_or_null(g: Option<GsmFile>) -> Value {
    match g {
        Some(g) => gsm_value(&g),
        None => Value::Null,
    }
}

fn problems_value(p: &[(&'static str, u64)]) -> Value {
    p.iter().fold(Obj::new(), |o, (k, n)| o.set(*k, *n as f64)).into()
}

/// The LibraryFile list and its problems (op 61).
fn library_files_value(objects: &Objects) -> Value {
    let (files, problems) = read_library_files(objects);
    let list: Vec<Value> = files
        .iter()
        .map(|f| {
            Obj::new()
                .set("guid", guid_hex(&f.guid))
                .set("fileName", text_value(&f.file_name))
                .set("mime", text_value(&f.mime))
                .set("bytes", Value::Bytes(f.bytes.to_vec()))
                .set("gsm", gsm_or_null(f.gsm.as_ref().map(clone_gsm)))
                .set("library", opt_text(f.library.as_ref()))
                .into()
        })
        .collect();
    Obj::new().set("files", Value::Arr(list)).set("problems", problems_value(&problems)).into()
}

fn clone_gsm(g: &GsmFile) -> GsmFile {
    GsmFile {
        version: g.version,
        signature: g.signature.clone(),
        main: g.main.clone(),
        revision: g.revision.clone(),
        sections: g.sections.iter().map(|s| GsmSection { name: s.name.clone(), offset: s.offset, length: s.length }).collect(),
        ancestry: g.ancestry.clone(),
    }
}

/// The folders as a Map's pairs (op 62).
fn folders_value(objects: &Objects) -> Value {
    let f = read_library_folders(objects);
    Value::Arr(
        f.list
            .iter()
            .map(|(g, fo)| Value::Arr(vec![Value::Str(guid_hex(g)), Obj::new().set("name", text_value(&fo.name)).set("parent", opt_hex(fo.parent)).into()]))
            .collect(),
    )
}

fn headers_value(objects: &Objects) -> Value {
    let (headers, problems) = read_library_headers(objects);
    let list: Vec<Value> = headers
        .iter()
        .map(|h| {
            Obj::new()
                .set("header", guid_hex(&h.header))
                .set("fileName", text_value(&h.file_name))
                .set("gdl", h.gdl)
                .set("content", opt_hex(h.content))
                .set("folder", opt_hex(h.folder))
                .into()
        })
        .collect();
    Obj::new().set("headers", Value::Arr(list)).set("problems", problems_value(&problems)).into()
}

/// Folders from the Map's pairs the module is given (libraryOf's input).
fn folders_from(v: &Value) -> Folders {
    let mut out = Folders { list: Vec::new(), index: HashMap::new() };
    for pair in v.as_arr().unwrap_or(&[]) {
        let g = parse_guid(pair.at(0).as_str().unwrap_or(""));
        let f = pair.at(1);
        let parent = f.get("parent").as_str().map(parse_guid);
        let fo = LibraryFolder { name: units_of(f.get("name")), parent };
        match out.index.get(&g) {
            Some(&i) => out.list[i].1 = fo,
            None => {
                out.index.insert(g, out.list.len());
                out.list.push((g, fo));
            }
        }
    }
    out
}

fn links_value(l: &Links) -> Value {
    let entries: Vec<Value> = l
        .entries
        .iter()
        .map(|e| Obj::new().set("tag", e.tag as f64).set("key", guid_hex(&e.key)).set("refs", Value::Arr(e.refs.iter().map(|r| Value::Str(guid_hex(r))).collect())).into())
        .collect();
    Obj::new().set("at", l.at as f64).set("entries", Value::Arr(entries)).into()
}

/// The operations of this file, in lib.rs's numbering: 60 readLibParts, 61 readLibraryFiles, 62 readLibraryFolders,
/// 63 readLibraryHeaders, 64 readGsm, 65 gsmScript (libparts.ts). Probes: 220 guidText, 221 readGdlParams,
/// 222 readLibPartReference, 223 libraryOf.
pub fn call(op: u32, input: &Value) -> R<Value> {
    match op {
        60 => read_lib_parts_value(&Objects::from_value(input)?),
        61 => Ok(library_files_value(&Objects::from_value(input)?)),
        62 => Ok(folders_value(&Objects::from_value(input)?)),
        63 => Ok(headers_value(&Objects::from_value(input)?)),
        64 => Ok(gsm_or_null(read_gsm(input.as_bytes().unwrap_or(&[])))),
        65 => {
            let bytes = input.at(0).as_bytes().unwrap_or(&[]);
            let name = input.at(1).as_str().unwrap_or("");
            let gsm = read_gsm(bytes).ok_or_else(|| rodeo_format::wasm::to_typescript("not a library part file"))?;
            Ok(match gsm_script(bytes, &gsm, name) {
                Some(s) => Value::Str(s),
                None => Value::Null,
            })
        }
        220 => {
            let bytes = input.at(0).as_bytes().unwrap_or(&[]);
            let o = input.at(1).as_f64().unwrap_or(f64::NAN) as i64;
            // past the end the TypeScript throws its own TypeError: it reads the call
            Ok(Value::Str(guid_text(bytes, o).map_err(|_| rodeo_format::wasm::to_typescript("guidText past the end"))?))
        }
        221 => Ok(read_gdl_params(input.as_bytes().unwrap_or(&[]), &mut Names::new())?.to_value()),
        222 => {
            let r = reference_of(input.as_bytes().unwrap_or(&[]))?;
            Ok(Obj::new()
                .set("fileName", text_value(&r.file_name))
                .set("name", text_value(&r.name))
                .set("mainGuid", r.main.as_str())
                .set("revisionGuid", r.revision.as_str())
                .set("subtype", r.subtype.as_str())
                .set("library", text_value(&r.library))
                .set("links", links_value(&r.links))
                .into())
        }
        223 => {
            let folders = folders_from(input.at(0));
            let folder = input.at(1).as_str().map(parse_guid);
            Ok(match library_of(folder, &folders) {
                Some(u) => text_value(&u),
                None => Value::Null,
            })
        }
        _ => Err(format!("no library part operation {op}")),
    }
}
