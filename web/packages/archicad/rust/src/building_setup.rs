//! archicadSetup (../src/building.ts, the setup stage of archicadBuilding), step for step: the storeys, the categories
//! (the layers), the materials (the surfaces), the pens' attributes, the line types' dashes and symbol styles, and the
//! maps the later stages read. Operation 432 (lib.rs): the input is `{ attributes, penColours, penIndexes }`, where
//! `attributes` is the read's attributes as the TypeScript has them, `penColours` is the palette's answer for each entry
//! of attributes.pens.modelPens (the TypeScript's palette callback, given as data), and `penIndexes` are the pen indexes
//! whose penOf answer is asked for. It returns the state the TypeScript's setup leaves: storeys, categories, materials,
//! the maps (byFloor, byIndex, byLayer, bySurface, buildingMaterials, composites, approximated) in insertion order as
//! Value::Map, moduleFloors as the Set's values, penAttrs (penOf of each penIndexes entry) and lineStyles (dashesOfLineType
//! and symbolStyleOf of each line type, in order).
//! Not here yet: classified, storeyOf, categoryOf, materialOfSurface, materialOfBuilding, paintOf, componentsOf, typeOf,
//! lineOf, putLined, colorOfPen, hexOfPen and gradientOf: closures of the seam, to come with the walls stage.

use crate::building_geom::{fnum, truthy};
use crate::line_types;
use rodeo_format::{js, Obj, Value};

/// building.ts's M (millimetres in a metre) and MILS (paper millimetres to mils).
const M: f64 = 1000.0;
const MILS: f64 = 1.0 / 0.0254;
/// building.ts's SYMBOL_PIECE_BUDGET: the budget object symbolBudget starts with.
const SYMBOL_PIECE_BUDGET: f64 = 400000.0;

/// building.ts's round: Math.round(v * 1000) / 1000.
fn round3(v: f64) -> f64 {
    js::round(v * 1000.0) / 1000.0
}

/// A name the TypeScript trims: text, or (for anything else the TypeScript would fail on) the handover to TypeScript.
fn text_of(v: &Value) -> Result<&str, String> {
    v.as_str().ok_or_else(|| rodeo_format::wasm::to_typescript("a name that is not text"))
}

/// `${x}` for an index or number: its JavaScript text, or the handover for anything but a number.
fn index_text(v: &Value) -> Result<String, String> {
    match v.as_f64() {
        Some(x) => Ok(js::num_to_string(x)),
        None => Err(rodeo_format::wasm::to_typescript("an index that is not a number")),
    }
}

fn arr(v: &Value) -> &[Value] {
    v.as_arr().unwrap_or(&[])
}

/// Map keys as JavaScript's Map compares them: NaN is one key, -0 is 0, strings by their text.
fn key_eq(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Num(x), Value::Num(y)) => x == y || (x.is_nan() && y.is_nan()),
        (Value::Str(x), Value::Str(y)) => x == y,
        (Value::Undefined, Value::Undefined) | (Value::Null, Value::Null) => true,
        (Value::Bool(x), Value::Bool(y)) => x == y,
        _ => false,
    }
}

/// `map.set(k, v)` on a Map kept as its entries: an existing key keeps its place and takes the new value.
fn map_set(entries: &mut Vec<(Value, Value)>, k: Value, v: Value) {
    match entries.iter_mut().find(|(key, _)| key_eq(key, &k)) {
        Some(slot) => slot.1 = v,
        None => entries.push((k, v)),
    }
}

/// `new Map(list.map(f))`: the pairs in order, a repeated key keeping its first place and its last value.
fn map_of(pairs: Vec<(Value, Value)>) -> Value {
    let mut entries = Vec::new();
    for (k, v) in pairs {
        map_set(&mut entries, k, v);
    }
    Value::Map(entries)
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

/// The state of the setup, as the TypeScript's archicadBuilding has it when the setup ends.
pub fn setup_state(input: &Value) -> Result<Value, String> {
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

    // byFloor, byIndex: the stories' guid and index → position; moduleFloors: the modules' story guids (a Set)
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

    // categories: the layers, a name trimmed or "Layer <index>", hidden as the value when it is true, else undefined
    let layers = arr(a.get("layers"));
    let mut categories = Vec::with_capacity(layers.len());
    for l in layers {
        let trimmed = js::trim(text_of(l.get("name"))?);
        let name = if trimmed.is_empty() { format!("Layer {}", index_text(l.get("index"))?) } else { trimmed.to_string() };
        let hidden = if truthy(l.get("hidden")) { l.get("hidden").clone() } else { Value::Undefined };
        categories.push(Value::Obj(Obj::new().set("name", name).set("hidden", hidden).0));
    }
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

    // penOf: the pen's palette index and weight in mils, from the last pen with that index; none when it has no pen
    let pen_list = arr(a.get("pens").get("modelPens"));
    let colours = input.get("penColours").nums().unwrap_or_default();
    let mut pen_attrs = Vec::new();
    // a plain number[] crosses packed (Value::Nums), so the indexes are read with nums()
    for want in input.get("penIndexes").nums().unwrap_or_default() {
        let want = Value::Num(want);
        let found = pen_list.iter().enumerate().rev().find(|(_, p)| key_eq(p.get("index"), &want));
        pen_attrs.push(match found {
            Some((k, p)) => {
                let weight = fnum(p.get("weight")) * MILS;
                let fore = colours.get(k).copied().unwrap_or(f64::NAN);
                Value::Obj(Obj::new().set("penFore", fore).set("lineWeight", js::max(1.0, js::round(weight))).0)
            }
            None => Value::Obj(Obj::new().0),
        });
    }

    // lineTypes: each line type's dashes and its symbol style (lineTypes.ts, symbolLines.ts), in the order of the list
    let line_styles: Vec<Value> = arr(a.get("lineTypes"))
        .iter()
        .map(|t| Value::Obj(Obj::new().set("dashes", line_types::dashes_of_line_type(t)).set("symbols", line_types::symbol_style_of(t)).0))
        .collect();

    Ok(Value::Obj(
        Obj::new()
            .set("storeys", Value::Arr(storeys))
            .set("categories", Value::Arr(categories))
            .set("materials", Value::Arr(materials))
            .set("byFloor", by_floor)
            .set("byIndex", by_index)
            .set("moduleFloors", Value::Arr(module_floors))
            .set("byLayer", by_layer)
            .set("bySurface", by_surface)
            .set("buildingMaterials", building_materials)
            .set("composites", composites)
            .set("approximated", Value::Map(Vec::new()))
            .set("skipped", Value::Obj(Obj::new().0))
            .set("symbolBudget", Value::Obj(Obj::new().set("left", SYMBOL_PIECE_BUDGET).0))
            .set("penAttrs", Value::Arr(pen_attrs))
            .set("lineStyles", Value::Arr(line_styles))
            .0,
    ))
}

/// The operations of this file (see the module comment): 432 setup_state(input).
pub fn call(op: u32, input: &Value) -> Result<Value, String> {
    match op {
        432 => setup_state(input),
        _ => Err(format!("no operation {op}")),
    }
}
