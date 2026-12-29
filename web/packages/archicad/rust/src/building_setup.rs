//! archicadSetup (../src/building.ts, the setup stage of archicadBuilding), step for step: the storeys, the categories
//! (the layers), the materials (the surfaces), the pens' attributes, the line types' dashes and symbol styles, and the
//! maps the later stages read. Operation 432 (lib.rs): the input is `{ attributes, penColours, penIndexes }`, where
//! `attributes` is the read's attributes as the TypeScript has them, `penColours` is the palette's answer for each entry
//! of attributes.pens.modelPens (the TypeScript's palette callback, given as data), and `penIndexes` are the pen indexes
//! whose penOf answer is asked for. It returns the state the TypeScript's setup leaves: storeys, categories, materials,
//! the maps (byFloor, byIndex, byLayer, bySurface, buildingMaterials, composites, approximated) in insertion order as
//! Value::Map, moduleFloors as the Set's values, penAttrs (penOf of each penIndexes entry) and lineStyles (dashesOfLineType
//! and symbolStyleOf of each line type, in order).
//!
//! The setup's helpers are methods of `Setup` (the state the TypeScript's closures share): storeyOf, elevation, categoryOf,
//! materialOfSurface, materialOfBuilding, paintOf, componentsOf, typeOf, penOf, colorOfPen, hexOfPen, lineOf, putLined,
//! gradientOf and classified. Operation 433 (`probe`) runs a script of those calls in order, given as
//! `{ f, a, scale }` objects with the same `attributes`, `penColours`, and `classifications` and `properties` (the read's
//! own), and returns each call's answer, then the state the calls leave: categories, skipped, approximated, lineCounts and
//! symbolBudget. A call the TypeScript would throw on hands back to it (to_typescript) rather than guessing.

use crate::bodies::P;
use crate::building_geom::{fnum, pt_of, truthy};
use crate::jsx;
use crate::line_types;
use rodeo_format::{js, Obj, Value};
use std::collections::HashMap;

/// building.ts's M (millimetres in a metre) and MILS (paper millimetres to mils).
const M: f64 = 1000.0;
pub(crate) const MILS: f64 = 1.0 / 0.0254;
/// building.ts's SYMBOL_PIECE_BUDGET: the budget object symbolBudget starts with.
const SYMBOL_PIECE_BUDGET: f64 = 400000.0;

/// building.ts's round: Math.round(v * 1000) / 1000.
pub(crate) fn round3(v: f64) -> f64 {
    js::round(v * 1000.0) / 1000.0
}

/// A name the TypeScript trims: text, or (for anything else the TypeScript would fail on) the handover to TypeScript.
pub(crate) fn text_of(v: &Value) -> Result<&str, String> {
    v.as_str().ok_or_else(|| rodeo_format::wasm::to_typescript("a name that is not text"))
}

/// `${x}` for an index or number: its JavaScript text, or the handover for anything but a number.
fn index_text(v: &Value) -> Result<String, String> {
    match v.as_f64() {
        Some(x) => Ok(js::num_to_string(x)),
        None => Err(rodeo_format::wasm::to_typescript("an index that is not a number")),
    }
}

/// `${v}` for a value a template string takes: text, a number, a boolean, undefined or null; anything else hands over.
fn template_text(v: &Value) -> Result<String, String> {
    Ok(match v {
        Value::Str(s) => s.clone(),
        Value::Num(x) => js::num_to_string(*x),
        Value::Bool(b) => b.to_string(),
        Value::Undefined => "undefined".to_string(),
        Value::Null => "null".to_string(),
        _ => return Err(rodeo_format::wasm::to_typescript("a template value that is not a plain value")),
    })
}

pub(crate) fn arr(v: &Value) -> &[Value] {
    v.as_arr().unwrap_or(&[])
}

/// `v === undefined || v === null`.
pub(crate) fn nullish(v: &Value) -> bool {
    matches!(v, Value::Undefined | Value::Null)
}

/// `a === b` for the values the readers give (NaN is never equal to itself).
pub(crate) fn strict_eq(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Num(x), Value::Num(y)) => x == y,
        (Value::Str(x), Value::Str(y)) => x == y,
        (Value::Bool(x), Value::Bool(y)) => x == y,
        (Value::Undefined, Value::Undefined) | (Value::Null, Value::Null) => true,
        _ => false,
    }
}

/// Map keys as JavaScript's Map compares them: NaN is one key, -0 is 0, strings by their text.
pub(crate) fn key_eq(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Num(x), Value::Num(y)) => x == y || (x.is_nan() && y.is_nan()),
        _ => strict_eq(a, b),
    }
}

/// The entries of a Map as the crate keeps them: `map.get(k)`, or None when it has no such key.
pub(crate) fn entries_get<'a>(entries: &'a [(Value, Value)], k: &Value) -> Option<&'a Value> {
    entries.iter().find(|(key, _)| key_eq(key, k)).map(|(_, v)| v)
}

/// A hash index over a Map's entries: the position of each string or number key (the first, as entries_get finds it). The
/// entries an index is built over are the Map the setup holds, which never change, so the index answers what the scan would.
#[derive(Default)]
pub(crate) struct KeyIndex(HashMap<IdxKey, usize>);

#[derive(Hash, PartialEq, Eq)]
enum IdxKey {
    Str(String),
    /// the bits of a number, with -0 as 0 and every NaN as one NaN (key_eq's equality)
    Num(u64),
}

fn idx_key(v: &Value) -> Option<IdxKey> {
    match v {
        Value::Str(s) => Some(IdxKey::Str(s.clone())),
        Value::Num(x) => Some(IdxKey::Num(if x.is_nan() {
            f64::NAN.to_bits()
        } else if *x == 0.0 {
            0
        } else {
            x.to_bits()
        })),
        _ => None,
    }
}

impl KeyIndex {
    pub(crate) fn of(entries: &[(Value, Value)]) -> KeyIndex {
        let mut m = HashMap::with_capacity(entries.len());
        for (i, (k, _)) in entries.iter().enumerate() {
            if let Some(key) = idx_key(k) {
                m.entry(key).or_insert(i);
            }
        }
        KeyIndex(m)
    }

    /// The index over a list's keys, each at its last place (a Map built from the list keeps the last value of a key).
    fn last<'a>(keys: impl Iterator<Item = &'a Value>) -> KeyIndex {
        KeyIndex(keys.enumerate().filter_map(|(i, k)| Some((idx_key(k)?, i))).collect())
    }
}

/// A Map built by `set` (map.set's semantics: a key keeps its first place and takes the last value) with its string and
/// number keys indexed, so a build and its lookups are not a scan each.
#[derive(Default)]
pub(crate) struct KeyedMap {
    pub(crate) entries: Vec<(Value, Value)>,
    index: KeyIndex,
}

impl KeyedMap {
    pub(crate) fn set(&mut self, k: Value, v: Value) {
        let found = match idx_key(&k) {
            Some(key) => self.index.0.get(&key).copied(),
            None => self.entries.iter().position(|(kk, _)| key_eq(kk, &k)),
        };
        match found {
            Some(i) => self.entries[i].1 = v,
            None => {
                if let Some(key) = idx_key(&k) {
                    self.index.0.insert(key, self.entries.len());
                }
                self.entries.push((k, v));
            }
        }
    }

    pub(crate) fn get(&self, k: &Value) -> Option<&Value> {
        entries_get_at(&self.entries, &self.index, k)
    }
}

/// A KeyedMap whose values are borrowed from the input (no copy of each value): the same keys, the same order and the same
/// answers as KeyedMap, for a Map the TypeScript builds from a list of objects.
#[derive(Default)]
pub(crate) struct KeyedRefs<'a> {
    entries: Vec<(Value, &'a Value)>,
    index: KeyIndex,
}

impl<'a> KeyedRefs<'a> {
    pub(crate) fn set(&mut self, k: Value, v: &'a Value) {
        let found = match idx_key(&k) {
            Some(key) => self.index.0.get(&key).copied(),
            None => self.entries.iter().position(|(kk, _)| key_eq(kk, &k)),
        };
        match found {
            Some(i) => self.entries[i].1 = v,
            None => {
                if let Some(key) = idx_key(&k) {
                    self.index.0.insert(key, self.entries.len());
                }
                self.entries.push((k, v));
            }
        }
    }

    pub(crate) fn get(&self, k: &Value) -> Option<&'a Value> {
        match idx_key(k) {
            Some(key) => self.index.0.get(&key).map(|&i| self.entries[i].1),
            None => self.entries.iter().find(|(kk, _)| key_eq(kk, k)).map(|(_, v)| *v),
        }
    }
}

/// entries_get through the index built over the same entries (a key of another kind is scanned, as entries_get does).
pub(crate) fn entries_get_at<'a>(entries: &'a [(Value, Value)], index: &KeyIndex, k: &Value) -> Option<&'a Value> {
    match idx_key(k) {
        Some(key) => index.0.get(&key).map(|&i| &entries[i].1),
        None => entries_get(entries, k),
    }
}

/// `map.set(k, v)` on a Map kept as its entries: an existing key keeps its place and takes the new value.
pub(crate) fn map_set(entries: &mut Vec<(Value, Value)>, k: Value, v: Value) {
    match entries.iter_mut().find(|(key, _)| key_eq(key, &k)) {
        Some(slot) => slot.1 = v,
        None => entries.push((k, v)),
    }
}

/// `new Map(list.map(f))`: the pairs in order, a repeated key keeping its first place and its last value.
fn map_of(pairs: Vec<(Value, Value)>) -> Vec<(Value, Value)> {
    let mut entries = Vec::new();
    for (k, v) in pairs {
        map_set(&mut entries, k, v);
    }
    entries
}

/// A Map value of the read (encoded as Value::Map), its entries; the handover for anything else (the TypeScript would
/// call a method of it that is not there).
fn map_entries(v: &Value) -> Result<&[(Value, Value)], String> {
    match v {
        Value::Map(entries) => Ok(entries),
        _ => Err(rodeo_format::wasm::to_typescript("a Map the read did not give as one")),
    }
}

/// The story list the setup uses: the project's stories, or one default story when it has none.
fn stories_of(a: &Value) -> Vec<Value> {
    let list = arr(a.get("stories"));
    if !list.is_empty() {
        return list.to_vec();
    }
    vec![Value::Obj(
        Obj::new()
            .set("guid", "")
            .set("index", 0.0)
            .set("name", "Ground Floor")
            .set("level", 0.0)
            .set("height", 3.0)
            .set("showOnSections", true)
            .0,
    )]
}

/// `${x}` joined with a space and trimmed, as the classification's system line reads.
fn system_text(system: &Value) -> Result<String, String> {
    let line = format!("{} {}", template_text(system.get("name"))?, template_text(system.get("version"))?);
    Ok(js::trim(&line).to_string())
}

/// A stored property value as a property (building.ts's propertyRow): a number with its unit in its name (when it has one),
/// integer or number by the definition's kind, Number(value.toPrecision(6)), a boolean, or text.
fn property_row(def: &Value, value: &Value) -> Result<Value, String> {
    let name = if truthy(def.get("unit")) && matches!(value, Value::Num(_)) { Value::Str(format!("{} ({})", template_text(def.get("name"))?, template_text(def.get("unit"))?)) } else { def.get("name").clone() };
    Ok(Value::Obj(match value {
        Value::Num(x) => {
            let kind = if def.get("kind").as_str() == Some("integer") { "integer" } else { "number" };
            Obj::new().set("name", name).set("kind", kind).set("value", jsx::to_precision_number(*x, 6))
        }
        Value::Bool(b) => Obj::new().set("name", name).set("kind", "boolean").set("value", *b),
        other => Obj::new().set("name", name).set("kind", "text").set("value", other.clone()),
    }
    .0))
}

/// A Property of kind text, as building.ts's text(name, value).
pub(crate) fn text_row(name: &str, value: Value) -> Value {
    Value::Obj(Obj::new().set("name", name).set("kind", "text").set("value", value).0)
}

/// `(x).toString(16).padStart(2, "0")` for Math.round(v): a hexadecimal of an integer (NaN and the infinities as their
/// names, a minus sign for a negative one); beyond what a u64 holds the module hands over.
fn hex_channel(v: f64) -> Result<String, String> {
    let r = js::round(v);
    if r.is_nan() {
        return Ok("NaN".to_string());
    }
    if r.is_infinite() {
        return Ok(if r > 0.0 { "Infinity" } else { "-Infinity" }.to_string());
    }
    if r.abs() >= 18446744073709551616.0 {
        return Err(rodeo_format::wasm::to_typescript("a colour channel too big for a u64"));
    }
    let digits = format!("{:x}", r.abs() as u64);
    let text = if r < 0.0 { format!("-{digits}") } else { digits };
    Ok(format!("{text:0>2}"))
}

/// A radial or linear gradient's rings, points as pt_of reads them.
fn rings_of(v: &Value) -> Vec<Vec<P>> {
    arr(v).iter().map(|ring| arr(ring).iter().map(pt_of).collect()).collect()
}

/// A point value as the TypeScript's `{ x, y }` (crate::building_geom::pt_value, kept here so the gradient's keys stay in order).
fn point(x: f64, y: f64) -> Value {
    Value::Obj(Obj::new().set("x", x).set("y", y).0)
}

/// The counts the line types and symbol lines give the import (lineCounts in building.ts).
#[derive(Clone, Copy, Default)]
pub struct LineCounts {
    pub dashed: f64,
    pub symbols: f64,
    pub solid_symbols: f64,
    pub symbol_lines: f64,
    pub symbol_pieces: f64,
}

/// The state of the setup, as the TypeScript's archicadSetup holds it (its closures' variables) once it is built.
pub struct Setup {
    pub storeys: Vec<Value>,
    pub by_floor: Vec<(Value, Value)>,
    pub by_index: Vec<(Value, Value)>,
    pub module_floors: Vec<Value>,
    ground: f64,
    pub categories: Vec<Value>,
    /// how many working layer combinations show each layer (layers_shown_in), for the notes
    pub shown_in: Option<Vec<f64>>,
    by_layer: Vec<(Value, Value)>,
    /// what the project's renovation filter hides, for the reads made after the setup (the chain sets it), and the categories
    /// its elements are on
    pub renovation: Option<std::rc::Rc<crate::renovation::Renovation>>,
    renovated: Vec<f64>,
    pub materials: Vec<Value>,
    by_surface: Vec<(Value, Value)>,
    pub building_materials: Vec<(Value, Value)>,
    pub composites: Vec<(Value, Value)>,
    /// the model view pens, in the order of attributes.pens.modelPens, and the palette's colour of each
    pens: Vec<Value>,
    pen_colours: Vec<f64>,
    /// the place of each pen by its index: every item drawn looks its pen up
    pen_places: KeyIndex,
    line_types: Vec<(Value, Value)>,
    symbol_styles: Vec<(Value, Value)>,
    pub skipped: Vec<(String, f64)>,
    pub approximated: Vec<(String, f64)>,
    pub line_counts: LineCounts,
    /// the symbol pieces the import may still make (symbolBudget.left)
    pub symbol_left: f64,
    /// the read's classifications and properties (or undefined when the read has none)
    classes: Value,
    stored: Value,
    /// the hash indexes over the classes' and the properties' Maps (classified's lookups by guid)
    class_index: ClassIndex,
    /// the objects each element is made as (indices into the model's objects, by its GUID), for the solid element operations
    /// (archicadSetup's `made`, set by `made_as` after each objects push)
    pub made: HashMap<String, Vec<usize>>,
    /// the meshes whose two surfaces differ and whose side surface paints (archicadMeshesMorphs' list): the object's index, and
    /// the paint of the top and of the side surface (building.ts's MeshSurfaces); split_mesh_surfaces reads it after the solids
    pub mesh_surfaces: Vec<(usize, Value, Value)>,
}

/// The indexes classified looks up: the classes' elements and items, the properties' values and definitions.
#[derive(Default)]
struct ClassIndex {
    elements: KeyIndex,
    items: KeyIndex,
    values: KeyIndex,
    definitions: KeyIndex,
}

impl ClassIndex {
    fn of(classes: &Value, stored: &Value) -> ClassIndex {
        let of = |v: &Value| match v {
            Value::Map(e) => KeyIndex::of(e),
            _ => KeyIndex::default(),
        };
        ClassIndex {
            elements: of(classes.get("elements")),
            items: of(classes.get("items")),
            values: of(stored.get("values")),
            definitions: of(stored.get("definitions")),
        }
    }
}

impl Setup {
    /// archicadSetup's first half: the storeys, categories, materials, pens, line types and symbol styles, as built.
    pub fn new(input: &Value) -> Result<Setup, String> {
        let a = input.get("attributes");
        let stories = stories_of(a);

        // storeys: name trimmed or "Story <index>", elevation round(level * M)
        let mut storeys = Vec::with_capacity(stories.len());
        for s in &stories {
            let trimmed = js::trim(text_of(s.get("name"))?);
            let name = if trimmed.is_empty() { format!("Story {}", index_text(s.get("index"))?) } else { trimmed.to_string() };
            let level = fnum(s.get("level"));
            storeys.push(Value::Obj(Obj::new().set("name", name).set("elevation", round3(level * M)).0));
        }
        let by_floor = map_of(stories.iter().enumerate().map(|(i, s)| (s.get("guid").clone(), Value::Num(i as f64))).collect());
        let by_index = map_of(stories.iter().enumerate().map(|(i, s)| (s.get("index").clone(), Value::Num(i as f64))).collect());
        let mut module_floors: Vec<Value> = Vec::new();
        for m in arr(a.get("modules")) {
            for s in arr(m.get("stories")) {
                let g = s.get("guid");
                if !module_floors.iter().any(|x| key_eq(x, g)) {
                    module_floors.push(g.clone());
                }
            }
        }
        // Math.max(0, stories.findIndex(s => s.index === 0))
        let first_ground = stories.iter().position(|s| strict_eq(s.get("index"), &Value::Num(0.0)));
        let ground = js::max(0.0, first_ground.map_or(-1.0, |p| p as f64));

        // categories: the layers, a name trimmed or "Layer <index>", hidden as the value when it is true, else undefined; the
        // layer no project can do without is stored with the character 0x14 for a name
        let layers = arr(a.get("layers"));
        let mut categories = Vec::with_capacity(layers.len());
        for l in layers {
            let stored = text_of(l.get("name"))?;
            let trimmed = js::trim(stored);
            let name = if stored == "\u{14}" {
                "Archicad Layer".to_string()
            } else if trimmed.is_empty() {
                format!("Layer {}", index_text(l.get("index"))?)
            } else {
                trimmed.to_string()
            };
            let hidden = if truthy(l.get("hidden")) { l.get("hidden").clone() } else { Value::Undefined };
            categories.push(Value::Obj(Obj::new().set("name", name).set("hidden", hidden).0));
        }
        let shown_in = layers_shown_in(a);
        let by_layer = map_of(layers.iter().enumerate().map(|(i, l)| (l.get("index").clone(), Value::Num(i as f64))).collect());

        // materials: the surfaces, name trimmed or "Surface <index>", colour in 0..1, transparency / 100 or undefined
        let surfaces = arr(a.get("surfaces"));
        let mut materials = Vec::with_capacity(surfaces.len());
        for s in surfaces {
            let trimmed = js::trim(text_of(s.get("name"))?);
            let name = if trimmed.is_empty() { format!("Surface {}", index_text(s.get("index"))?) } else { trimmed.to_string() };
            let c = s.get("color");
            let colour = Obj::new().set("r", fnum(c.get("r")) / 255.0).set("g", fnum(c.get("g")) / 255.0).set("b", fnum(c.get("b")) / 255.0);
            let t = fnum(s.get("transparency")) / 100.0;
            let transparency = if t != 0.0 && !t.is_nan() { Value::Num(t) } else { Value::Undefined };
            materials.push(Value::Obj(Obj::new().set("name", name).set("color", Value::Obj(colour.0)).set("transparency", transparency).0));
        }
        let by_surface = map_of(surfaces.iter().enumerate().map(|(i, s)| (s.get("index").clone(), Value::Num(i as f64))).collect());
        let building_materials = map_of(arr(a.get("buildingMaterials")).iter().map(|b| (b.get("index").clone(), b.clone())).collect());
        let composites = map_of(arr(a.get("composites")).iter().map(|c| (c.get("index").clone(), c.clone())).collect());

        // lineTypes: each line type's dashes and its symbol style (lineTypes.ts, symbolLines.ts), last one per index
        let line_list = arr(a.get("lineTypes"));
        let line_types = map_of(line_list.iter().map(|t| (t.get("index").clone(), line_types::dashes_of_line_type(t))).collect());
        let symbol_styles = map_of(line_list.iter().map(|t| (t.get("index").clone(), line_types::symbol_style_of(t))).collect());

        Ok(Setup {
            storeys,
            by_floor,
            by_index,
            module_floors,
            ground,
            categories,
            shown_in,
            by_layer,
            renovation: None,
            renovated: layers.iter().enumerate().filter(|(_, l)| truthy(l.get("renovation"))).map(|(i, _)| i as f64).collect(),
            materials,
            by_surface,
            building_materials,
            composites,
            pens: arr(a.get("pens").get("modelPens")).to_vec(),
            pen_places: KeyIndex::last(arr(a.get("pens").get("modelPens")).iter().map(|p| p.get("index"))),
            // a plain number[] crosses packed (Value::Nums), so the colours are read with nums()
            pen_colours: input.get("penColours").nums().unwrap_or_default(),
            line_types,
            symbol_styles,
            skipped: Vec::new(),
            approximated: Vec::new(),
            line_counts: LineCounts::default(),
            symbol_left: SYMBOL_PIECE_BUDGET,
            class_index: ClassIndex::of(input.get("classifications"), input.get("properties")),
            classes: input.get("classifications").clone(),
            stored: input.get("properties").clone(),
            made: HashMap::new(),
            mesh_surfaces: Vec::new(),
        })
    }

    /// `madeAs(guid, index)`: the element `guid` is made as the object at `index` (a guid that isn't text is no key, as the
    /// TypeScript's Map has none that a lookup by an operation's guid finds).
    pub fn made_as(&mut self, guid: &Value, index: usize) {
        if let Some(g) = guid.as_str() {
            self.made.entry(g.to_string()).or_default().push(index);
        }
    }

    /// skip(kind, n = 1): counts what the import left out (a count of 0 or less, or NaN, adds nothing).
    pub fn skip(&mut self, kind: &str, n: f64) {
        if n > 0.0 {
            match self.skipped.iter_mut().find(|(k, _)| k == kind) {
                Some(slot) => slot.1 += n,
                None => self.skipped.push((kind.to_string(), n)),
            }
        }
    }

    /// approx(note): counts one more of a note the import makes about what it approximated.
    pub fn approx(&mut self, note: &str) {
        match self.approximated.iter_mut().find(|(k, _)| k == note) {
            Some(slot) => slot.1 += 1.0,
            None => self.approximated.push((note.to_string(), 1.0)),
        }
    }

    /// storeyOf(floor, story): the storey of an element on the story `floor` (its EDB::Floor) or numbered `story`; null for
    /// a hotlinked module's own copy; the ground storey when neither names one.
    pub fn story_of(&self, floor: &Value, story: &Value) -> Value {
        if truthy(floor) {
            if let Some(i) = entries_get(&self.by_floor, floor) {
                return i.clone();
            }
            if self.module_floors.iter().any(|g| key_eq(g, floor)) {
                return Value::Null;
            }
        }
        if !nullish(story) {
            if let Some(i) = entries_get(&self.by_index, story) {
                return i.clone();
            }
        }
        Value::Num(self.ground)
    }

    /// elevation(storey): the storey's elevation in millimetres (a storey index that is not one of the storeys hands over).
    pub fn elevation(&self, storey: &Value) -> Result<Value, String> {
        match storey {
            Value::Num(i) if i.fract() == 0.0 && *i >= 0.0 && (*i as usize) < self.storeys.len() => Ok(self.storeys[*i as usize].get("elevation").clone()),
            _ => Err(rodeo_format::wasm::to_typescript("a storey that is not one of the storeys")),
        }
    }

    /// renovated.has(category): whether a category holds what the project's renovation filter hides.
    pub fn renovated(&self, category: &Value) -> bool {
        matches!(category, Value::Num(i) if self.renovated.contains(i))
    }

    /// filteredOut(layer): whether an element's layer is one of those.
    pub fn filtered_out(&self, layer: &Value) -> bool {
        !self.renovated.is_empty() && entries_get(&self.by_layer, layer).is_some_and(|c| self.renovated(c))
    }

    /// categoryOf(layer): the category of a layer; a layer the file does not list gets one of its own, named for it.
    pub fn category_of(&mut self, layer: &Value) -> Result<Value, String> {
        if !nullish(layer) {
            if let Some(i) = entries_get(&self.by_layer, layer) {
                return Ok(i.clone());
            }
        }
        // `layer && layer > 0 ? layer : 0`: a number above zero is its own key; anything else is key 0
        let key = match layer {
            Value::Num(x) if *x > 0.0 => Value::Num(*x),
            Value::Num(_) | Value::Undefined | Value::Null | Value::Bool(false) => Value::Num(0.0),
            _ => return Err(rodeo_format::wasm::to_typescript("a layer that is not a number")),
        };
        let name = match key {
            Value::Num(x) if x != 0.0 => format!("Archicad Layer {}", js::num_to_string(x)),
            _ => "Archicad Layer".to_string(),
        };
        let found = self.categories.iter().position(|c| strict_eq(c.get("name"), &Value::Str(name.clone())));
        let i = match found {
            Some(i) => i,
            None => {
                self.categories.push(Value::Obj(Obj::new().set("name", name).0));
                self.categories.len() - 1
            }
        };
        map_set(&mut self.by_layer, key, Value::Num(i as f64));
        Ok(Value::Num(i as f64))
    }

    /// materialOfSurface(index): the material of a surface number, undefined for none or one the file does not list.
    pub fn material_of_surface(&self, index: &Value) -> Value {
        if nullish(index) {
            return Value::Undefined;
        }
        entries_get(&self.by_surface, index).cloned().unwrap_or(Value::Undefined)
    }

    /// materialOfBuilding(index): the material of a building material, through its surface.
    pub fn material_of_building(&self, index: &Value) -> Value {
        let surface = if nullish(index) { Value::Undefined } else { entries_get(&self.building_materials, index).map_or(Value::Undefined, |b| b.get("surface").clone()) };
        self.material_of_surface(&surface)
    }

    /// paintOf(index): a body's colour and material for a surface, nothing for none.
    pub fn paint_of(&self, index: &Value) -> Result<Value, String> {
        let m = self.material_of_surface(index);
        Ok(match m {
            Value::Undefined => Value::Obj(Obj::new().0),
            Value::Num(k) => {
                let material = self.materials.get(k as usize).ok_or_else(|| rodeo_format::wasm::to_typescript("a material past the list"))?;
                Value::Obj(Obj::new().set("color", material.get("color").clone()).set("material", Value::Num(k)).0)
            }
            _ => return Err(rodeo_format::wasm::to_typescript("a material that is not a number")),
        })
    }

    /// surfaceOfBuilding(index): a building material's surface, when the project has both.
    pub fn surface_of_building(&self, index: &Value) -> Value {
        let s = if nullish(index) { Value::Undefined } else { entries_get(&self.building_materials, index).map_or(Value::Undefined, |b| b.get("surface").clone()) };
        if matches!(self.material_of_surface(&s), Value::Undefined) {
            Value::Undefined
        } else {
            s
        }
    }

    /// topPaint(x): a roof's or shell's paint: its first surface where that overrides, else its building material's (a
    /// composite's first skin's).
    pub fn top_paint(&self, x: &Value, first: &Value) -> Result<Value, String> {
        if truthy(first.get("overridden")) {
            return self.paint_of(first.get("index"));
        }
        let s = if strict_eq(x.get("structure"), &Value::Str("composite".into())) {
            entries_get(&self.composites, x.get("composite")).map_or(Value::Undefined, |c| self.surface_of_building(c.get("skins").at(0).get("buildingMaterial")))
        } else {
            self.surface_of_building(x.get("buildingMaterial"))
        };
        self.paint_of(if nullish(&s) { first.get("index") } else { &s })
    }

    /// The material of a roof or shell: its first surface's where that overrides, else a basic one's building material's.
    pub fn top_material(&self, x: &Value, first: &Value) -> Value {
        if truthy(first.get("overridden")) {
            self.material_of_surface(first.get("index"))
        } else if strict_eq(x.get("structure"), &Value::Str("basic".into())) {
            self.material_of_building(x.get("buildingMaterial"))
        } else {
            Value::Undefined
        }
    }

    /// componentsOf(structure, composite): a composite wall's skins as components; nothing for another structure or a
    /// composite with no skins.
    pub fn components_of(&self, structure: &Value, composite: &Value) -> Result<Value, String> {
        let c = if strict_eq(structure, &Value::Str("composite".into())) { entries_get(&self.composites, composite) } else { None };
        let Some(c) = c else { return Ok(Value::Undefined) };
        let skins = c.get("skins").as_arr().ok_or_else(|| rodeo_format::wasm::to_typescript("a composite with no skin list"))?;
        if skins.is_empty() {
            return Ok(Value::Undefined);
        }
        let mut out = Vec::with_capacity(skins.len());
        for s in skins {
            let bm = s.get("buildingMaterial");
            let name = match entries_get(&self.building_materials, bm) {
                None => Value::Undefined,
                Some(b) => {
                    let trimmed = js::trim(text_of(b.get("name"))?);
                    if trimmed.is_empty() {
                        Value::Undefined
                    } else {
                        Value::Str(trimmed.to_string())
                    }
                }
            };
            out.push(Value::Obj(
                Obj::new().set("material", self.material_of_building(bm)).set("thickness", round3(fnum(s.get("thickness")) * M)).set("name", name).0,
            ));
        }
        Ok(Value::Arr(out))
    }

    /// typeOf(structure, buildingMaterial, composite): the name of the composite or building material, trimmed ("" for none).
    pub fn type_of(&self, structure: &Value, building_material: &Value, composite: &Value) -> Result<String, String> {
        let entry = if strict_eq(structure, &Value::Str("composite".into())) { entries_get(&self.composites, composite) } else { entries_get(&self.building_materials, building_material) };
        match entry.map_or(Value::Undefined, |e| e.get("name").clone()) {
            Value::Undefined | Value::Null => Ok(String::new()),
            Value::Str(s) => Ok(js::trim(&s).to_string()),
            _ => Err(rodeo_format::wasm::to_typescript("a type name that is not text")),
        }
    }

    /// penOf(pen): the pen's palette colour and weight in mils, from the last pen with that index; nothing when it has none.
    pub fn pen_of(&self, pen: &Value) -> Value {
        match self.pen_index(pen) {
            Some(k) => {
                let p = &self.pens[k];
                let fore = self.pen_colours.get(k).copied().unwrap_or(f64::NAN);
                let weight = fnum(p.get("weight")) * MILS;
                Value::Obj(Obj::new().set("penFore", fore).set("lineWeight", js::max(1.0, js::round(weight))).0)
            }
            None => Value::Obj(Obj::new().0),
        }
    }

    /// The position of the last model pen with this index (pens.get(pen) in the TypeScript, whose Map keeps the last).
    fn pen_index(&self, pen: &Value) -> Option<usize> {
        match idx_key(pen) {
            Some(key) => self.pen_places.0.get(&key).copied(),
            None => self.pens.iter().rposition(|p| key_eq(p.get("index"), pen)),
        }
    }

    /// colorOfPen(pen): the palette's colour index of a pen, undefined for a pen the file does not list.
    pub fn color_of_pen(&self, pen: &Value) -> Value {
        match self.pen_index(pen) {
            Some(k) => self.pen_colours.get(k).map_or(Value::Undefined, |c| Value::Num(*c)),
            None => Value::Undefined,
        }
    }

    /// A pen's own colour (0..255 channels), None for a pen the file does not list.
    pub fn rgb_of_pen(&self, pen: &Value) -> Option<[f64; 3]> {
        let c = self.pens[self.pen_index(pen)?].get("color");
        Some([fnum(c.get("r")), fnum(c.get("g")), fnum(c.get("b"))])
    }

    /// hexOfPen(pen): the pen's colour as a "#rrggbb" text (its channels rounded), undefined for a pen with no colour.
    pub fn hex_of_pen(&self, pen: &Value) -> Result<Value, String> {
        let Some(k) = self.pen_index(pen) else { return Ok(Value::Undefined) };
        let c = self.pens[k].get("color");
        if nullish(c) {
            return Ok(Value::Undefined);
        }
        let mut out = String::from("#");
        for ch in [c.get("r"), c.get("g"), c.get("b")] {
            out.push_str(&hex_channel(fnum(ch))?);
        }
        Ok(Value::Str(out))
    }

    /// lineOf(index): the dashes of a line type (undefined for a solid one or one the file does not list), counting what
    /// the import does with a symbol or a line with too many dashes.
    pub fn line_of(&mut self, index: &Value) -> Value {
        let Some(t) = entries_get(&self.line_types, index).cloned() else { return Value::Undefined };
        let line = t.get("line").clone();
        let has_line = truthy(&line);
        if truthy(t.get("symbols")) {
            if has_line {
                self.line_counts.symbols += 1.0;
                self.approx("symbol line types: their runs drawn as dashes");
            } else {
                self.line_counts.solid_symbols += 1.0;
                self.approx(if t.get("solidBecause").as_str() == Some("symbols only") {
                    "symbol line types with no runs or symbols drawn: drawn solid"
                } else {
                    "symbol line types whose runs fill their period: drawn solid"
                });
            }
        }
        if !has_line && t.get("solidBecause").as_str() == Some("too many dashes") {
            self.approx("line types with more than five dash pairs: drawn solid");
        }
        if has_line {
            self.line_counts.dashed += 1.0;
        }
        if nullish(&line) {
            Value::Undefined
        } else {
            line
        }
    }

    /// putLined(out, category, shape, attrs, index): a drafting shape in its line type, its dashes, and the symbols of a
    /// symbol line type laid along it (one copy per period from the start, in the shape's pen). Each put is appended to
    /// `out` as `{ category, shape, attrs, gradient, line, symbol }` (what the TypeScript's sink receives, undefined where
    /// it gets none).
    pub fn put_lined(&mut self, out: &mut Vec<Value>, scale: f64, category: &Value, shape: &Value, attrs: &Value, index: &Value) -> Result<(), String> {
        let style = entries_get(&self.symbol_styles, index).cloned().unwrap_or(Value::Undefined);
        let styled = truthy(&style);
        let path = if styled { path_points(shape) } else { None };
        let (pieces, over) = match (styled, path) {
            (true, Some(path)) => {
                let st = line_types::style_of(&style);
                let unit = line_types::symbol_unit(&style, scale);
                let (shapes, _, over) = line_types::lay_symbols(&path, &st, unit, &mut self.symbol_left);
                (shapes, over)
            }
            _ => (Vec::new(), false),
        };
        if over {
            self.approx(&format!("symbol line types: symbols past {} pieces left out", js::num_to_string(SYMBOL_PIECE_BUDGET)));
        }
        if styled && fnum(style.get("unread")) > 0.0 && !pieces.is_empty() {
            self.approx("symbol line types: items of kinds not read left out");
        }
        if !pieces.is_empty() {
            self.line_counts.symbol_lines += 1.0;
            self.line_counts.symbol_pieces += pieces.len() as f64;
            self.approx("symbol line types: symbols drawn beside each line, one per period from its start");
        }
        let unread_zero = matches!(style.get("unread"), Value::Num(x) if *x == 0.0);
        let omit_base = styled && style.get("alone").as_bool() == Some(true) && !pieces.is_empty() && unread_zero;
        if !omit_base {
            let line = self.line_of(index);
            out.push(put_record(category, shape, attrs, Value::Undefined, line, Value::Undefined));
        }
        // a symbol's circles and arcs are lines only, never filled: { ...attrs, fillPattern: 0 }
        let Value::Obj(entries) = attrs else { return Err(rodeo_format::wasm::to_typescript("attributes that are not an object")) };
        let mut piece_attrs = Obj(entries.clone());
        piece_attrs.put("fillPattern", 0.0);
        let piece_attrs = Value::from(piece_attrs);
        for piece in &pieces {
            out.push(put_record(category, piece, &piece_attrs, Value::Undefined, Value::Undefined, Value::Bool(true)));
        }
        Ok(())
    }

    /// gradientOf(def, f, rings): a gradient fill from its pen's colour to its background pen's (or to clear), laid by its
    /// own axes or across its outline (the TypeScript's gradientOf, step for step).
    pub fn gradient_of(&self, def: &Value, f: &Value, rings: &[Vec<P>]) -> Result<Value, String> {
        let from = self.hex_of_pen(f.get("pen"))?;
        let Value::Str(from) = from else { return Ok(Value::Undefined) };
        let bg = f.get("backgroundPen");
        let to = if fnum(bg) >= 0.0 { self.hex_of_pen(bg)? } else { Value::Undefined };
        let radial = def.get("kind").as_str() == Some("radial-gradient");
        // the matrix is a plain number list (packed as Value::Nums): a missing entry is undefined, so NaN
        let m = f.get("matrix").nums().unwrap_or_default();
        let at = |i: usize| m.get(i).copied().unwrap_or(f64::NAN);
        let (m00, m10, m01, m11) = (at(0), at(1), at(2), at(3));
        let (origin, u, v) = if fnum(f.get("orientation")) >= 2.0 && js::hypot2(m00, m10) > 0.0 {
            let o = pt_of(f.get("origin"));
            let origin = P { x: o.x * M, y: o.y * M };
            let u = P { x: origin.x + m00 * M, y: origin.y + m10 * M };
            let v = P { x: origin.x + m01 * M, y: origin.y + m11 * M };
            (origin, u, v)
        } else {
            let pts: Vec<P> = rings.iter().flatten().copied().collect();
            let xs: Vec<f64> = pts.iter().map(|p| p.x).collect();
            let ys: Vec<f64> = pts.iter().map(|p| p.y).collect();
            let (x0, x1) = (js::min_of(&xs), js::max_of(&xs));
            let (y0, y1) = (js::min_of(&ys), js::max_of(&ys));
            let origin = if radial { P { x: (x0 + x1) / 2.0, y: (y0 + y1) / 2.0 } } else { P { x: x0, y: (y0 + y1) / 2.0 } };
            (origin, P { x: x1, y: origin.y }, P { x: origin.x, y: y1 })
        };
        let trimmed = js::trim(text_of(def.get("name"))?).to_string();
        let name = if trimmed.is_empty() { if radial { "Radial gradient" } else { "Linear gradient" }.to_string() } else { trimmed };
        let to_colour = match &to {
            Value::Str(s) => Value::Str(s.clone()),
            _ => Value::Str(from.clone()),
        };
        let to_opacity = if matches!(to, Value::Str(_)) { 1.0 } else { 0.0 };
        let stop = |at: f64, color: Value, opacity: f64| Value::Obj(Obj::new().set("at", at).set("color", color).set("opacity", opacity).set("midpoint", 0.5).0);
        Ok(Value::Obj(
            Obj::new()
                .set("name", name)
                .set("stops", Value::Arr(vec![stop(0.0, Value::Str(from.clone()), 1.0), stop(1.0, to_colour, to_opacity)]))
                .set("map", Value::Obj(Obj::new().set("origin", point(origin.x, origin.y)).set("u", point(u.x, u.y)).set("v", point(v.x, v.y)).set("shape", if radial { 2.0 } else { 1.0 }).0))
                .0,
        ))
    }

    /// classified(guid): an element's classification item (its name and its system's name and version) and its stored property
    /// values, as building.ts's classified gives them (the property sets, keyed as the TypeScript keys them).
    pub fn classified(&self, guid: &Value) -> Result<Value, String> {
        let mut sets = Obj::new();
        let classes = &self.classes;
        if !nullish(classes) {
            let elements = map_entries(classes.get("elements"))?;
            let key = entries_get_at(elements, &self.class_index.elements, guid).cloned().unwrap_or(Value::Str(String::new()));
            let items = map_entries(classes.get("items"))?;
            if let Some(item) = entries_get_at(items, &self.class_index.items, &key).filter(|i| truthy(i)) {
                let systems = classes.get("systems").as_arr().ok_or_else(|| rodeo_format::wasm::to_typescript("classification systems that are not a list"))?;
                let system = systems.iter().find(|x| strict_eq(x.get("guid"), item.get("system")));
                let mut rows = vec![text_row("Item", item.get("name").clone())];
                if let Some(system) = system.filter(|s| truthy(s)) {
                    rows.push(text_row("System", Value::Str(system_text(system)?)));
                }
                sets.put("Archicad Classification", Value::Arr(rows));
            }
        }
        if !nullish(&self.stored) {
            let values = map_entries(self.stored.get("values"))?;
            let list = match entries_get_at(values, &self.class_index.values, guid) {
                None => &[][..],
                Some(v) => v.as_arr().ok_or_else(|| rodeo_format::wasm::to_typescript("property values that are not a list"))?,
            };
            let definitions = map_entries(self.stored.get("definitions"))?;
            let mut rows = Vec::new();
            for v in list {
                let def = entries_get_at(definitions, &self.class_index.definitions, v.get("definition")).filter(|d| truthy(d));
                let Some(def) = def else { continue };
                if truthy(def.get("expression")) {
                    continue;
                }
                rows.push(property_row(def, v.get("value"))?);
            }
            if !rows.is_empty() {
                sets.put("Archicad Properties", Value::Arr(rows));
            }
        }
        Ok(Value::from(sets))
    }

    /// The state the calls leave, as the probe returns it.
    pub(crate) fn state(&self) -> Value {
        let approximated = Value::Map(self.approximated.iter().map(|(k, v)| (Value::Str(k.clone()), Value::Num(*v))).collect());
        let skipped = self.skipped.iter().fold(Obj::new(), |o, (k, v)| o.set(k.clone(), *v));
        let lc = self.line_counts;
        Value::from(
            Obj::new()
                .set("categories", Value::Arr(self.categories.clone()))
                .set("shownIn", self.shown_in.clone().map_or(Value::Undefined, Value::Nums))
                .set("skipped", Value::Obj(skipped.0))
                .set("approximated", approximated)
                .set("lineCounts", Value::Obj(Obj::new().set("dashed", lc.dashed).set("symbols", lc.symbols).set("solidSymbols", lc.solid_symbols).set("symbolLines", lc.symbol_lines).set("symbolPieces", lc.symbol_pieces).0))
                .set("symbolBudget", Value::Obj(Obj::new().set("left", self.symbol_left).0)),
        )
    }
}

/// Fewer layer combinations than this that hide something say too little of which layers are helpers (building_notes.rs).
const WORKING_COMBINATIONS: usize = 5;

/// How many of the layer combinations that hide some layer show each of the file's layers (building.ts's layersShownIn). None unless
/// the project was saved with every layer showing, as one of its combinations has it, and WORKING_COMBINATIONS others hide some.
fn layers_shown_in(a: &Value) -> Option<Vec<f64>> {
    let layers = arr(a.get("layers"));
    if layers.iter().any(|l| truthy(l.get("hidden")) && !truthy(l.get("renovation"))) {
        return None;
    }
    let combinations = arr(a.get("layerCombinations"));
    let off: Vec<Vec<&Value>> = combinations.iter().map(|c| arr(c.get("layers")).iter().filter(|l| truthy(l.get("hidden"))).map(|l| l.get("layer")).collect()).collect();
    let working: Vec<&Vec<&Value>> = off.iter().filter(|s| !s.is_empty()).collect();
    if working.len() < WORKING_COMBINATIONS || working.len() == off.len() {
        return None;
    }
    Some(layers.iter().map(|l| working.iter().filter(|s| !s.iter().any(|x| key_eq(x, l.get("index")))).count() as f64).collect())
}

/// One put of the sink: `{ category, shape, attrs, gradient, line, symbol }`.
fn put_record(category: &Value, shape: &Value, attrs: &Value, gradient: Value, line: Value, symbol: Value) -> Value {
    Value::Obj(Obj::new().set("category", category.clone()).set("shape", shape.clone()).set("attrs", attrs.clone()).set("gradient", gradient).set("line", line).set("symbol", symbol).0)
}

/// pathOf(shape) as the points of a path, or None for a shape with no path.
fn path_points(shape: &Value) -> Option<Vec<(f64, f64)>> {
    match line_types::path_of(shape) {
        Value::Arr(points) => Some(points.iter().map(|p| (fnum(p.get("x")), fnum(p.get("y")))).collect()),
        _ => None,
    }
}

/// archicadSetup's state (operation 432): the storeys, categories, materials, maps, penAttrs and lineStyles.
pub fn setup_state(input: &Value) -> Result<Value, String> {
    let s = Setup::new(input)?;
    let a = input.get("attributes");
    let mut pen_attrs = Vec::new();
    // a plain number[] crosses packed (Value::Nums), so the indexes are read with nums()
    for want in input.get("penIndexes").nums().unwrap_or_default() {
        pen_attrs.push(s.pen_of(&Value::Num(want)));
    }
    let line_styles: Vec<Value> = arr(a.get("lineTypes"))
        .iter()
        .map(|t| Value::Obj(Obj::new().set("dashes", line_types::dashes_of_line_type(t)).set("symbols", line_types::symbol_style_of(t)).0))
        .collect();
    let pairs = |entries: &[(Value, Value)]| Value::Map(entries.to_vec());
    Ok(Value::Obj(
        Obj::new()
            .set("storeys", Value::Arr(s.storeys.clone()))
            .set("categories", Value::Arr(s.categories.clone()))
            .set("materials", Value::Arr(s.materials.clone()))
            .set("byFloor", pairs(&s.by_floor))
            .set("byIndex", pairs(&s.by_index))
            .set("moduleFloors", Value::Arr(s.module_floors.clone()))
            .set("byLayer", pairs(&s.by_layer))
            .set("bySurface", pairs(&s.by_surface))
            .set("buildingMaterials", pairs(&s.building_materials))
            .set("composites", pairs(&s.composites))
            .set("approximated", Value::Map(Vec::new()))
            .set("skipped", Value::Obj(Obj::new().0))
            .set("symbolBudget", Value::Obj(Obj::new().set("left", SYMBOL_PIECE_BUDGET).0))
            .set("penAttrs", Value::Arr(pen_attrs))
            .set("lineStyles", Value::Arr(line_styles))
            .0,
    ))
}

/// The script of setup calls (operation 433): each `{ f, a, scale }` in order, then the state they leave.
pub fn probe(input: &Value) -> Result<Value, String> {
    let mut s = Setup::new(input)?;
    let mut results = Vec::new();
    for call in arr(input.get("calls")) {
        // an argument list of plain numbers crosses packed (Value::Nums): it is read as its values
        let a: Vec<Value> = match call.get("a") {
            Value::Nums(list) => list.iter().map(|x| Value::Num(*x)).collect(),
            other => arr(other).to_vec(),
        };
        let a = &a[..];
        let at = |i: usize| a.get(i).unwrap_or(&Value::Undefined);
        let r = match call.get("f").as_str().unwrap_or("") {
            "storeyOf" => s.story_of(at(0), at(1)),
            "elevation" => s.elevation(at(0))?,
            "categoryOf" => s.category_of(at(0))?,
            "materialOfSurface" => s.material_of_surface(at(0)),
            "materialOfBuilding" => s.material_of_building(at(0)),
            "paintOf" => s.paint_of(at(0))?,
            "componentsOf" => s.components_of(at(0), at(1))?,
            "typeOf" => Value::Str(s.type_of(at(0), at(1), at(2))?),
            "penOf" => s.pen_of(at(0)),
            "colorOfPen" => s.color_of_pen(at(0)),
            "hexOfPen" => s.hex_of_pen(at(0))?,
            "lineOf" => s.line_of(at(0)),
            "putLined" => {
                let mut out = Vec::new();
                s.put_lined(&mut out, fnum(call.get("scale")), at(0), at(1), at(2), at(3))?;
                Value::Arr(out)
            }
            "gradientOf" => s.gradient_of(at(0), at(1), &rings_of(at(2)))?,
            "classified" => s.classified(at(0))?,
            "skip" => {
                let kind = text_of(at(0))?.to_string();
                let n = if matches!(at(1), Value::Undefined) { 1.0 } else { fnum(at(1)) };
                s.skip(&kind, n);
                Value::Undefined
            }
            "approx" => {
                let note = text_of(at(0))?.to_string();
                s.approx(&note);
                Value::Undefined
            }
            other => return Err(format!("no setup call {other}")),
        };
        results.push(r);
    }
    results.push(s.state());
    Ok(Value::Arr(results))
}

/// The operations of this file (see the module comment): 432 setup_state(input); 433 probe(input), the helper script.
pub fn call(op: u32, input: &Value) -> Result<Value, String> {
    match op {
        432 => setup_state(input),
        433 => probe(input),
        _ => Err(format!("no operation {op}")),
    }
}
