//! ../src/write.ts's writeIfcInner from the storeys to the joined parts, in Rust (slice 6e): each storey (a layer with a
//! body or a Space, named by its story when it is the layer's only one written), the element loop over the pieces (each
//! element's class, placement, shape, kept identity, property sets, quantities, type, and its opening filling a wall),
//! the wholes written once, the types' occurrences and layer sets, and the file's parts joined as joinParts joins them.
//! Op 100 (write_ifc) is writeIfc: from an IfcInput to the file's parts. Whatever the module can't give to the bit (a
//! GUID pool that runs out, a text with a lone surrogate, a record the writer can't read) is handed to the TypeScript.
//!
//! The order of every `add` and every GUID draw follows the TypeScript's evaluation order: a template literal's arguments
//! are evaluated left to right, so the nested adds and GUIDs come before the add that holds them.

use crate::fx::{HashMap, HashSet};
use std::f64::consts::PI;

use rodeo_codecs::parts::join_parts;
use crate::write::step_string;
use rodeo_format::js;
use rodeo_format::json::{self, J};
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;

use crate::num;
use crate::quantities::measure_triangles;
use crate::write::{arr, flat_top_of, layers_key, real, real_num, truthy, unit_real, IfcInput, MeshIn, Picture, SpaceIn, Writer};
use crate::write_props::{json_of, ClassKind, KeptWhole, CLASSES};
use crate::write_sets::{name_text, LayerSet};
use crate::write_space::{parametric_name, plugin_class};

/// IfcObject's WALL_TYPE in Vectorworks' object types (write.ts's WALL_TYPE).
const WALL_TYPE: f64 = 68.0;

/// A part of a whole an imported element's parts are aggregated under (write.ts's `wholeParts` parts).
struct WholePart {
    element: String,
    storey: String,
    storey_place: String,
    elevation: f64,
}

/// The wholes the storeys' parts are aggregated under, across every storey, in the order each was first met (a Map's
/// order in write.ts); `at` finds a whole's group by its GlobalId.
#[derive(Default)]
struct Wholes {
    list: Vec<(KeptWhole, Vec<WholePart>)>,
    at: HashMap<String, usize>,
}

/// The storey being written: its id and placement, its elevation, and the walls, rooms, elements and openings gathered
/// for it (writeIfcInner's per-layer `walls`, `rooms`, `elements` and `inserts`).
struct Storey {
    id: String,
    place: String,
    elevation: f64,
    walls: HashMap<String, String>,
    rooms: Vec<String>,
    elements: Vec<String>,
    inserts: Vec<String>,
}

/// An ordered text: a JavaScript string's value, or none (`undefined` or `null`). A lone surrogate hands the file over.
fn text_or_none(v: &Value) -> Result<Option<String>, String> {
    match v {
        Value::Str(s) => Ok(Some(s.clone())),
        Value::Str16(_) => Err(to_typescript("a text with a lone surrogate")),
        _ => Ok(None),
    }
}

/// `v ?? default` for a text field.
fn text_or(v: &Value, default: &str) -> Result<String, String> {
    Ok(text_or_none(v)?.unwrap_or_else(|| default.to_string()))
}

/// A number, or `default` when the value is `undefined` or `null` (`v ?? default`).
fn num_or(v: &Value, default: f64) -> f64 {
    match v {
        Value::Undefined | Value::Null => default,
        _ => num(v),
    }
}

/// A point as `at?.x ?? 0` and `at?.y ?? 0` read it: a missing coordinate is 0, a NaN one stays NaN. None when the value
/// is not an object (JavaScript's `at` is then not truthy, or has no coordinates to give).
fn point_of(v: &Value) -> Option<(f64, f64)> {
    match v {
        Value::Obj(_) => Some((num_or(v.get("x"), 0.0), num_or(v.get("y"), 0.0))),
        _ => None,
    }
}

/// A number as a template literal writes it (`${n}`): a number's text, or the word `undefined` or `null`.
fn template_num(v: &Value) -> String {
    match v {
        Value::Undefined => "undefined".to_string(),
        Value::Null => "null".to_string(),
        Value::Num(x) => js::num_to_string(*x),
        Value::Str(s) => s.clone(),
        _ => "undefined".to_string(),
    }
}

/// `token[i] = v` on a list that may be shorter (JavaScript grows it; the holes join as nothing).
fn set_token(tokens: &mut Vec<String>, i: usize, v: String) {
    while tokens.len() <= i {
        tokens.push(String::new());
    }
    tokens[i] = v;
}

/// /^\d+$/: one or more ASCII digits.
fn is_digits(s: &str) -> bool {
    !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit())
}

/// The IFC schema name each version writes (write.ts's SCHEMA_NAME).
fn schema_name(version: &str) -> &'static str {
    match version {
        "2x3" => "IFC2X3",
        "4" => "IFC4",
        _ => "IFC4X3_ADD2",
    }
}

/// The file's stamp: `now.toISOString().slice(0, 19)` for a year from 0 to 9999 (its milliseconds in `ms`), else none.
fn stamp_of(ms: f64) -> Option<String> {
    if !ms.is_finite() {
        return None;
    }
    let day_ms = 86_400_000f64;
    let days = (ms / day_ms).floor();
    let rest = ms - days * day_ms;
    // civil from days (Howard Hinnant's algorithm), for the proleptic Gregorian calendar
    let z = days as i64 + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let mut y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    if m <= 2 {
        y += 1;
    }
    if !(0..=9999).contains(&y) {
        return None;
    }
    let secs = (rest / 1000.0).floor() as i64;
    Some(format!("{:04}-{:02}-{:02}T{:02}:{:02}:{:02}", y, m, d, secs / 3600, (secs / 60) % 60, secs % 60))
}

impl<'a> Writer<'a> {
    /// The layer of `id` in the chosen layers' records (`layers.find(l => l.id === id)`), or undefined.
    fn layer_of(&self, id: &str) -> &'a Value {
        arr(&self.input.layers).iter().find(|l| l.get("id").as_str() == Some(id)).unwrap_or(&Value::Undefined)
    }

    /// storyOf (write.ts): a layer's story number, when it is truthy (`layer?.story || undefined`).
    fn story_of(&self, layer_id: &str) -> Option<f64> {
        let s = num(self.layer_of(layer_id).get("story"));
        if s.is_finite() && s != 0.0 {
            Some(s)
        } else {
            None
        }
    }

    /// storyNames.get(story): the name of the last story with that index (a Map keeps the last of a repeated key), or none.
    fn story_name(&self, story: f64) -> Result<Option<String>, String> {
        match arr(&self.input.stories).iter().rev().find(|st| num(st.get("index")) == story) {
            Some(st) => text_or_none(st.get("name")),
            None => Ok(None),
        }
    }

    /// The name of an object's parametric record (`recordsOf(id).find(r => r.parametric)?.name ?? ""`).
    fn plugin_name(&self, id: &str) -> Result<String, String> {
        let records = self.records_of(id)?;
        match arr(records).iter().find(|r| truthy(r.get("parametric"))) {
            Some(r) => match r.get("name") {
                Value::Str16(_) => Err(to_typescript("a plug-in name with a lone surrogate")),
                _ => Ok(parametric_name(records).unwrap_or_default()),
            },
            None => Ok(String::new()),
        }
    }

    /// JSON.stringify(fieldsOf(id)): the parametric record's fields as JSON (`[]` when there are none, `?? []`), as the
    /// engine writes them.
    fn parameters_json(&self, id: &str) -> Result<String, String> {
        let records = self.records_of(id)?;
        let empty = Value::Arr(Vec::new());
        let fields: &Value = match arr(records).iter().find(|r| truthy(r.get("parametric"))) {
            Some(r) if !matches!(r.get("fields"), Value::Undefined | Value::Null) => r.get("fields"),
            _ => &empty,
        };
        // straight into the text, when nothing in it needs the code-unit path (see push_json)
        let mut text = String::new();
        if push_json(fields, &mut text) {
            return Ok(text);
        }
        let tree = json_of(fields).unwrap_or(J::Null);
        let mut units = Vec::new();
        json::stringify(&tree, &mut units);
        String::from_utf16(&units).map_err(|_| to_typescript("a parameter with a lone surrogate"))
    }

    /// The storeys, the element loop, the wholes, the types and the header and footer lines, as the parts of the file
    /// (writeIfcInner from `const layers = input.layers` to joinParts). The frame and the pieces must be done first.
    pub fn write_main(&mut self) -> Result<Vec<String>, String> {
        let input: &'a IfcInput = self.input;

        // the chosen layers, once each, in the order given (a Set's order)
        let mut layer_order: Vec<String> = Vec::new();
        for l in &input.layer_ids {
            if !layer_order.contains(l) {
                layer_order.push(l.clone());
            }
        }

        // the plug-in objects Vectorworks names an IfcSpace or an IfcGrid, by layer (identifiedOn), in layer order
        // (each object is the layer's own copy, as write.ts's identifiedOn holds it, not the entry's)
        let mut identified_on: Vec<(String, Vec<&'a Value>)> = Vec::new();
        for layer in &layer_order {
            let mut named: Vec<&'a Value> = Vec::new();
            for o in self.objects_on(layer) {
                if !matches!(o.get("parentId"), Value::Null) {
                    continue;
                }
                let Some(id) = o.get("id").as_str() else { continue };
                if matches!(self.vw_entity_of(id)?.as_deref(), Some("IFCSPACE") | Some("IFCGRID")) {
                    named.push(o);
                }
            }
            if !named.is_empty() {
                identified_on.push((layer.clone(), named));
            }
        }

        // the storey layers: byLayer's, then the Spaces', then the identified objects' (each once, a Set's order)
        let mut store_layers: Vec<String> = Vec::new();
        {
            let mut seen: HashSet<String> = HashSet::default();
            let all = self
                .by_layer
                .iter()
                .map(|(l, _)| l.clone())
                .chain(self.spaces_on.iter().map(|(l, _)| l.to_string()))
                .chain(identified_on.iter().map(|(l, _)| l.clone()))
                .chain(input.grid_lines.iter().map(|(l, _)| l.clone()));
            for l in all {
                if seen.insert(l.clone()) {
                    store_layers.push(l);
                }
            }
        }

        // storeys per story: how many of the storey layers each story number has (layersOnStory)
        let mut layers_on_story: HashMap<u64, usize> = HashMap::default();
        for layer in &store_layers {
            if let Some(story) = self.story_of(layer) {
                *layers_on_story.entry(js::map_key(story)).or_insert(0) += 1;
            }
        }

        let mut storeys: Vec<String> = Vec::new();
        // the wholes are one map over every storey (write.ts's wholeParts is made once, before the storey loop)
        let mut wholes = Wholes::default();

        for layer_id in &store_layers {
            let layer: &'a Value = self.layer_of(layer_id);
            let objects_list: Vec<(String, Vec<&'a MeshIn>)> = self.by_layer.iter().find(|(l, _)| l == layer_id).map(|(_, o)| o.clone()).unwrap_or_default();
            let objects: HashMap<String, Vec<&'a MeshIn>> = objects_list.iter().cloned().collect();

            let elevation = num_or(layer.get("elevation"), 0.0);
            // the storey stands at its elevation (when that is truthy: not zero, not NaN), and its elements are written from there
            let storey_axes = if elevation != 0.0 && !elevation.is_nan() {
                let p = self.add(&format!("IFCCARTESIANPOINT((0.,0.,{}))", real(elevation)));
                self.add(&format!("IFCAXIS2PLACEMENT3D({p},$,$)"))
            } else {
                self.placement.clone()
            };
            let building_place = self.building_place.clone();
            let storey_place = self.add(&format!("IFCLOCALPLACEMENT({building_place},{storey_axes})"));

            // (storyOf(layerId) === 1 layer of its story) && storyNames.get(story), then layer.name, then "Layer"
            let story = self.story_of(layer_id);
            let named_story = match story {
                Some(s) if layers_on_story.get(&js::map_key(s)) == Some(&1) => self.story_name(s)?.filter(|n| !n.is_empty()),
                _ => None,
            };
            let storey_name = match named_story {
                Some(n) => n,
                None => {
                    let own = text_or(layer.get("name"), "")?;
                    if own.is_empty() {
                        "Layer".to_string()
                    } else {
                        own
                    }
                }
            };
            let g = self.guid_for(Some(layer_id))?;
            let root = self.root(&g);
            let storey = self.add(&format!("IFCBUILDINGSTOREY({root},{},$,$,{storey_place},$,$,.ELEMENT.,{})", step_string(&storey_name), real(elevation)));
            storeys.push(storey.clone());
            let mut st = Storey { id: storey, place: storey_place, elevation, walls: HashMap::default(), rooms: Vec::new(), elements: Vec::new(), inserts: Vec::new() };

            // a Space is a spatial element: aggregated under its storey, not contained in it
            let spaces_here: Vec<&'a SpaceIn> = self.spaces_on.iter().find(|(l, _)| *l == layer_id.as_str()).map(|(_, s)| s.clone()).unwrap_or_default();
            for sp in spaces_here {
                let pieces = objects.get(&sp.id).cloned().unwrap_or_default();
                let line = self.space_element(sp, &pieces, &st.place, elevation)?;
                st.rooms.push(line);
            }
            // the plug-in objects Vectorworks names as spaces (aggregated) and grids (contained, as elements)
            let named: Vec<&'a Value> = identified_on.iter().find(|(l, _)| l == layer_id).map(|(_, n)| n.clone()).unwrap_or_default();
            for o in &named {
                let id = o.get("id").as_str().unwrap_or("").to_string();
                if self.vw_entity_of(&id)?.as_deref() == Some("IFCSPACE") {
                    let line = self.identified_space_of(o, &id, &st.place)?;
                    st.rooms.push(line);
                }
            }
            for o in &named {
                let id = o.get("id").as_str().unwrap_or("").to_string();
                if self.vw_entity_of(&id)?.as_deref() != Some("IFCGRID") {
                    continue;
                }
                if let Some(grid) = self.grid_element_of_obj(o, &id, layer_id, &st.place)? {
                    st.elements.push(grid);
                }
            }
            for (_, lines) in input.grid_lines.iter().filter(|(l, _)| l == layer_id) {
                if let Some(grid) = self.lines_grid(lines, &st.place)? {
                    st.elements.push(grid);
                }
            }

            // the walls and everything else first, then the doors and windows set in walls (a stable sort on wallOf)
            let keys: Vec<String> = objects_list.iter().map(|(k, _)| k.clone()).collect();
            let order: Vec<String> = keys
                .iter()
                .filter(|k| !self.wall_of.contains_key(*k))
                .chain(keys.iter().filter(|k| self.wall_of.contains_key(*k)))
                .cloned()
                .collect();

            // the objects of one imported element (the same key on this layer) are one element: the first is written,
            // with the pieces of all of them
            let mut first_of_element: HashMap<Vec<u16>, String> = HashMap::default();
            let mut copies_of: HashMap<String, Vec<String>> = HashMap::default();
            let mut copies: HashSet<String> = HashSet::default();
            for oid in &order {
                let Some(key) = self.once_key_of(oid)? else { continue };
                match first_of_element.get(&key).cloned() {
                    None => {
                        first_of_element.insert(key, oid.clone());
                    }
                    Some(first) => {
                        copies_of.entry(first).or_default().push(oid.clone());
                        copies.insert(oid.clone());
                    }
                }
            }

            for oid in &order {
                if copies.contains(oid) {
                    continue;
                }
                let mut pieces: Vec<&'a MeshIn> = objects.get(oid).cloned().unwrap_or_default();
                if let Some(cs) = copies_of.get(oid) {
                    for c in cs {
                        if let Some(ms) = objects.get(c) {
                            pieces.extend(ms.iter().copied());
                        }
                    }
                }
                if self.spaces.contains_key(oid) {
                    continue;
                }
                self.write_element(&mut st, &mut wholes, oid, &pieces)?;
            }

            // the openings are in the storey too, with what they hold; IFC4X3's rule forbids an opening a spatial
            // structure contains, so there they are only voided and filled
            if !self.is4x3 {
                let inserts = st.inserts.clone();
                st.elements.extend(inserts);
            }
            if !st.elements.is_empty() {
                let g = self.guid_for(None)?;
                let root = self.root(&g);
                let line = format!("IFCRELCONTAINEDINSPATIALSTRUCTURE({root},$,$,({}),{})", st.elements.join(","), st.id);
                self.add(&line);
            }
            if !st.rooms.is_empty() {
                let g = self.guid_for(None)?;
                let root = self.root(&g);
                let line = format!("IFCRELAGGREGATES({root},$,$,{},({}))", st.id, st.rooms.join(","));
                self.add(&line);
            }
        }

        let building = self.building.clone();
        if !storeys.is_empty() {
            let g = self.guid_for(None)?;
            let root = self.root(&g);
            let line = format!("IFCRELAGGREGATES({root},$,$,{building},({}))", storeys.join(","));
            self.add(&line);
        }

        // each whole an imported element's parts are aggregated under is written once, placed in the storey of its lowest
        // part (the first of them at the lowest elevation) and contained there; its parts are aggregated under it
        for (group, parts) in &wholes.list {
            let mut home = &parts[0];
            for p in &parts[1..] {
                if p.elevation < home.elevation {
                    home = p;
                }
            }
            let frame_placement = self.placement.clone();
            let place = self.add(&format!("IFCLOCALPLACEMENT({},{frame_placement})", home.storey_place));
            let element = self.whole_element_of(group, &place);
            let g = self.guid_for(None)?;
            let root = self.root(&g);
            let line = format!("IFCRELCONTAINEDINSPATIALSTRUCTURE({root},$,$,({element}),{})", home.storey);
            self.add(&line);
            let g = self.guid_for(None)?;
            let root = self.root(&g);
            let parts_ids: Vec<String> = parts.iter().map(|p| p.element.clone()).collect();
            let line = format!("IFCRELAGGREGATES({root},$,$,{element},({}))", parts_ids.join(","));
            self.add(&line);
        }

        // each type's occurrences, and the layer set a wall's or slab's type takes
        let typed: Vec<(String, Option<String>, Vec<String>)> = self.typed.iter().map(|t| (t.id.clone(), t.set.clone(), t.occurrences.clone())).collect();
        for (id, set, occurrences) in typed {
            if !occurrences.is_empty() {
                let g = self.guid_for(None)?;
                let root = self.root(&g);
                let line = format!("IFCRELDEFINESBYTYPE({root},$,$,({}),{id})", occurrences.join(","));
                self.add(&line);
            }
            if let Some(set) = set {
                let g = self.guid_for(None)?;
                let root = self.root(&g);
                let line = format!("IFCRELASSOCIATESMATERIAL({root},$,$,({id}),{set})");
                self.add(&line);
            }
        }

        let stamp = stamp_of(input.now_ms).ok_or_else(|| to_typescript("a date the file's stamp can't give"))?;
        let stem = match input.file_name.rfind('.') {
            Some(i) => &input.file_name[..i],
            None => input.file_name.as_str(),
        };
        let title = if stem.is_empty() { "Project".to_string() } else { stem.to_string() };
        let view = if self.is2x3 { "CoordinationView_V2.0" } else { "ReferenceView_V1.2" };
        let head: [String; 7] = [
            "ISO-10303-21;".into(),
            "HEADER;".into(),
            format!("FILE_DESCRIPTION(('ViewDefinition [{view}]'),'2;1');"),
            format!("FILE_NAME({},'{stamp}',(''),(''),'Rodeo','Rodeo','');", step_string(&format!("{title}.ifc"))),
            format!("FILE_SCHEMA(('{}'));", schema_name(&input.version)),
            "ENDSEC;".into(),
            "DATA;".into(),
        ];
        // the lines are joined in place (no copy of each line): the same pieces join_parts gives for them
        let tail: [&str; 3] = ["ENDSEC;", "END-ISO-10303-21;", ""];
        let refs: Vec<&str> = head.iter().map(String::as_str).chain(self.lines.iter().map(String::as_str)).chain(tail).collect();
        Ok(join_lines(&refs))
    }

    /// One element of a storey's loop (the body of writeIfcInner's `for (const objectId of order)`): its class, placement,
    /// shape, kept identity, sets, quantities, type, and its opening in its wall or its place in its storey.
    fn write_element(&mut self, st: &mut Storey, wholes: &mut Wholes, oid: &str, pieces: &[&'a MeshIn]) -> Result<(), String> {
        let is2x3 = self.is2x3;
        let insert = self.wall_of.contains_key(oid);
        let o: &'a Value = self.object_of(oid)?;
        let none = Value::Null;
        // wallInfo: the wall's info for a wall object (o.type === WALL_TYPE), else null
        let is_wall = o.get("type").as_f64() == Some(WALL_TYPE);
        let wall_info: &Value = if is_wall { self.wall_info_of(oid)? } else { &none };
        let slab_info: &Value = self.slab_info_of(oid)?;
        // a wall whose start or end is not a point throws in the TypeScript (its quantities read wallInfo.end.x), so the
        // file is handed over and the TypeScript throws the same error
        if truthy(wall_info) && !(matches!(wall_info.get("start"), Value::Obj(_)) && matches!(wall_info.get("end"), Value::Obj(_))) {
            return Err(to_typescript("a wall whose start or end is not a point"));
        }
        // layered = wallInfo?.layers ? wallInfo : null
        let layered = truthy(wall_info.get("layers"));

        // an insertion that is truthy but not a point is used as one by the TypeScript (its x and y read undefined): handed over
        if insert && truthy(o.get("insertion")) && !matches!(o.get("insertion"), Value::Obj(_)) {
            return Err(to_typescript("a door or window whose insertion is not a point"));
        }
        // the point the element is written about: a door's or window's insertion, a layered wall's start
        let at: Option<(f64, f64)> = if insert {
            point_of(o.get("insertion"))
        } else if layered {
            point_of(wall_info.get("start"))
        } else {
            None
        };
        let (dx, dy) = at.unwrap_or((0.0, 0.0));
        // turned as its wall runs: a door or window in a wall along Y has its own x axis along that wall
        let turn = if at.is_some() && insert {
            (num_or(o.get("turned"), 0.0) * PI) / 180.0
        } else if layered {
            let (s, e) = (wall_info.get("start"), wall_info.get("end"));
            js::atan2(num(e.get("y")) - num(s.get("y")), num(e.get("x")) - num(s.get("x")))
        } else {
            0.0
        };

        // the element's faces: its pieces' textured or coloured face sets (a textured one only with its picture and uvs)
        let mut items: Vec<String> = Vec::new();
        for m in pieces {
            let picture: Option<Picture> = if m.texture > 0.0 { self.pictures.get(&js::map_key(m.texture)).cloned() } else { None };
            if let (Some(pic), Some(_)) = (picture, m.uvs.as_ref()) {
                let (style, blob) = self.textured_style_of(m, &pic);
                if let Some(textured) = self.textured_set(m, st.elevation, dx, dy, turn, &blob) {
                    self.add(&format!("IFCSTYLEDITEM({textured},({style}),$)"));
                    items.push(textured);
                    continue;
                }
            }
            if let Some(set) = self.tessellate(&m.triangles, st.elevation, dx, dy, turn) {
                let style = self.style_of(m);
                self.add(&format!("IFCSTYLEDITEM({set},({style}),$)"));
                items.push(set);
            }
        }
        if items.is_empty() {
            return Ok(());
        }

        // the class: a wall's, else the identity's, else the plug-in's, else a slab's, else the kept one
        let plugin = self.plugin_name(oid)?;
        let from_vw: Option<&'static ClassKind> = self.vw_class_of(oid)?;
        let kind: Option<&'static ClassKind> = if is_wall {
            Some(&CLASSES[1])
        } else if from_vw.is_some() {
            from_vw
        } else if !plugin.is_empty() {
            plugin_class(&plugin)
        } else if truthy(slab_info) {
            Some(&CLASSES[2])
        } else {
            self.kept_class(oid)?
        };
        let kind_entity: Option<&'static str> = kind.map(|k| k.entity);
        let roof_faces = !insert && kind_entity == Some("IFCROOF");

        let shape = if roof_faces {
            "$".to_string()
        } else {
            let body = self.body.clone();
            let rep_type = self.rep_type();
            let rep = self.add(&format!("IFCSHAPEREPRESENTATION({body},'Body','{rep_type}',({}))", items.join(",")));
            self.add(&format!("IFCPRODUCTDEFINITIONSHAPE($,$,({rep}))"))
        };

        // a placed wall, door or window gives its Z axis too, and a layered wall its direction to 12 places
        let origin = match at {
            Some((ax, ay)) => {
                let p = self.add(&format!("IFCCARTESIANPOINT(({},{},0.))", real(ax), real(ay)));
                let z = self.add("IFCDIRECTION((0.,0.,1.))");
                let dir = if layered {
                    format!("IFCDIRECTION(({},{},0.))", unit_real(js::cos(turn)), unit_real(js::sin(turn)))
                } else {
                    format!("IFCDIRECTION(({},{},0.))", real(js::cos(turn)), real(js::sin(turn)))
                };
                let x = self.add(&dir);
                self.add(&format!("IFCAXIS2PLACEMENT3D({p},{z},{x})"))
            }
            None => self.placement.clone(),
        };
        let place = self.add(&format!("IFCLOCALPLACEMENT({},{origin})", st.place));

        // an element an IFC file brought in as an IfcSpace is one, aggregated under its storey as a Space object is
        let kept = self.kept_fields_of(oid, "IFC")?;
        let kept_class_text = kept.as_ref().and_then(|k| k.get("Class").cloned()).unwrap_or_default();
        if kept_class_text.to_uppercase() == "IFCSPACE" {
            let line = self.kept_space_element(oid, &shape, &place)?;
            st.rooms.push(line);
            return Ok(());
        }

        // a slab's component layers run down from its top, which its meshes give when they are flat
        let slab_top: Option<f64> = if truthy(slab_info.get("layers")) {
            let owned: Vec<MeshIn> = pieces.iter().map(|m| (*m).clone()).collect();
            flat_top_of(&owned, num(slab_info.get("thickness")), st.elevation)
        } else {
            None
        };
        let built: Option<LayerSet> = if truthy(wall_info) {
            let style = text_or(wall_info.get("style"), "Wall")?;
            if truthy(wall_info.get("layers")) {
                let layers = wall_info.get("layers");
                let first = arr(layers).first().ok_or_else(|| to_typescript("a wall's layers are empty"))?;
                Some(self.component_set_of(&style, layers, "AXIS2", num(first.get("start")))?)
            } else {
                self.layer_set_of(&style, num(wall_info.get("thickness")))
            }
        } else if truthy(slab_info) {
            let style = text_or(slab_info.get("style"), "Slab")?;
            match slab_top {
                Some(top) if truthy(slab_info.get("layers")) => Some(self.component_set_of(&style, slab_info.get("layers"), "AXIS3", top)?),
                _ => self.layer_set_of(&style, num(slab_info.get("thickness"))),
            }
        } else {
            None
        };
        let usage: Option<String> = built.as_ref().map(|b| b.usage.clone());

        let door_or_window = matches!(kind_entity, Some("IFCDOOR") | Some("IFCWINDOW"));
        let size: Option<(String, String)> = match kind {
            Some(k) if door_or_window => {
                let hn = self.height_names(oid, k.entity)?;
                let wn = self.width_names(oid, k.entity)?;
                self.size_of(oid, &hn, &wn)?
            }
            _ => None,
        };
        // a railing Vectorworks wrote is a handrail (or not typed): the others are not typed
        let railing_type: Option<String> = if from_vw.map(|k| k.entity) == Some("IFCRAILING") {
            let lower = plugin.to_ascii_lowercase();
            let handrail = lower.contains("handrail") || lower.contains("grab bar");
            Some(format!(",.{}.", if handrail { "HANDRAIL" } else { "NOTDEFINED" }))
        } else {
            None
        };
        let rest: String = match (railing_type, kind) {
            (Some(r), _) => r,
            (None, Some(k)) => (if is2x3 { k.tail_2x3 } else { k.tail }).to_string(),
            (None, None) => String::new(),
        };
        // IFC2X3 writes a wall with its layers as an IfcWallStandardCase, which needs a layer set usage
        let entity: Option<String> = if is2x3 && usage.is_some() && kind_entity == Some("IFCWALL") && truthy(wall_info) {
            Some("IFCWALLSTANDARDCASE".to_string())
        } else if is2x3 {
            kind.map(|k| k.entity_2x3.unwrap_or(k.entity).to_string())
        } else {
            kind.map(|k| k.entity.to_string())
        };
        let source = if entity.is_some() { rest } else { ",$".to_string() };
        let mut tokens: Vec<String> = source.split(',').skip(1).map(String::from).collect();
        if let Some((h, w)) = size {
            set_token(&mut tokens, 0, h);
            set_token(&mut tokens, 1, w);
        }
        let moved = self.kept_in_tokens(entity.as_deref(), &mut tokens, kept.as_ref());
        // kept?.ObjectType ?? moved: an empty ObjectType is still a value (??), though it writes as $ below (typeOut truthy)
        let type_out: Option<String> = kept.as_ref().and_then(|k| k.get("ObjectType").cloned()).or(moved);
        let tail = if tokens.is_empty() { String::new() } else { format!(",{}", tokens.join(",")) };

        // the element's name as the file gave it, when Rodeo's object still has it: a repeated name is numbered by the
        // drawing ("Door 2"); a file's empty name is written as $ (except for a proxy, which keeps the class name)
        let object_name = name_text(o.get("name"))?;
        let numbered = |base: &str| -> bool { object_name == base || (object_name.starts_with(&format!("{base} ")) && is_digits(&object_name[base.len() + 1..])) };
        let kept_name: Option<String> = kept.as_ref().and_then(|k| k.get("Name").cloned()).filter(|s| !s.is_empty());
        let kept_class: Option<String> = kept.as_ref().and_then(|k| k.get("Class").cloned()).filter(|s| !s.is_empty());
        let name_out: String = match &kept_name {
            Some(n) if numbered(n) => step_string(n),
            None if entity.is_some() && kept.is_some() && kept_class.as_deref().map(numbered).unwrap_or(false) => "$".to_string(),
            _ => {
                let type_name = name_text(o.get("typeName"))?;
                let base = [object_name.as_str(), plugin.as_str(), type_name.as_str()].into_iter().find(|s| !s.is_empty()).unwrap_or("Object");
                step_string(base)
            }
        };
        let description = match kept.as_ref().and_then(|k| k.get("Description")).filter(|s| !s.is_empty()) {
            Some(d) => step_string(d),
            None => "$".to_string(),
        };
        let type_text = if !plugin.is_empty() {
            step_string(&plugin)
        } else if let Some(t) = type_out.as_deref().filter(|t| !t.is_empty()) {
            step_string(t)
        } else {
            "$".to_string()
        };
        // (door or window: tagOf) ?? kept.Tag ?? null, written when it has text
        let tag_from_fields: Option<String> = if door_or_window { self.tag_of(oid)? } else { None };
        let tag: Option<String> = tag_from_fields.or_else(|| kept.as_ref().and_then(|k| k.get("Tag").cloned()));
        let tag_text = match tag.as_deref().filter(|t| !t.is_empty()) {
            Some(t) => step_string(t),
            None => "$".to_string(),
        };
        let guid = self.guid_of(oid)?;
        let head = format!("{},{name_out},{description},{type_text},{place},{shape},{tag_text}", self.root(&guid));
        let element = match &entity {
            Some(e) => self.add(&format!("{e}({head}{tail})")),
            None => self.add(&format!("IFCBUILDINGELEMENTPROXY({head}{tail})")),
        };

        // a wall's or slab's style name as the Reference of its Pset_WallCommon or Pset_SlabCommon, where Rodeo keeps a style
        let style_name: Option<String> = if truthy(wall_info) {
            text_or_none(wall_info.get("style"))?
        } else if truthy(slab_info) {
            text_or_none(slab_info.get("style"))?
        } else {
            None
        };
        // a set of that name the object keeps takes the style as its Reference (property_sets_styled), so only one without one gets its own
        let style_set = if truthy(wall_info) { "Pset_WallCommon" } else { "Pset_SlabCommon" };
        let kept_set = arr(self.records_of(oid)?).iter().any(|r| r.get("name").as_str() == Some(style_set));
        if let Some(style) = style_name.clone().filter(|s| !s.is_empty()).filter(|_| !kept_set) {
            let reference = self.add(&format!("IFCPROPERTYSINGLEVALUE('Reference',$,IFCIDENTIFIER({}),$)", step_string(&style)));
            let g = self.guid_for(None)?;
            let root = self.root(&g);
            let set = self.add(&format!("IFCPROPERTYSET({root},'{style_set}',$,({reference}))"));
            let g = self.guid_for(None)?;
            let root = self.root(&g);
            self.add(&format!("IFCRELDEFINESBYPROPERTIES({root},$,$,({element}),{set})"));
        }

        if roof_faces {
            // each face is an IfcSlab of the roof's placement (not contained in the storey: the roof is), aggregated under the roof
            let rep_type = self.rep_type();
            let body = self.body.clone();
            let frame_placement = self.placement.clone();
            let mut slabs: Vec<String> = Vec::new();
            for set in &items {
                let rep = self.add(&format!("IFCSHAPEREPRESENTATION({body},'Body','{rep_type}',({set}))"));
                let face_shape = self.add(&format!("IFCPRODUCTDEFINITIONSHAPE($,$,({rep}))"));
                let face_place = self.add(&format!("IFCLOCALPLACEMENT({place},{frame_placement})"));
                let g = self.guid_for(None)?;
                let root = self.root(&g);
                slabs.push(self.add(&format!("IFCSLAB({root},$,$,$,{face_place},{face_shape},$,.ROOF.)")));
            }
            let g = self.guid_for(None)?;
            let root = self.root(&g);
            self.add(&format!("IFCRELAGGREGATES({root},$,$,{element},({}))", slabs.join(",")));
        }

        let style_for = style_name.as_deref().filter(|s| !s.is_empty()).map(|s| (style_set, s));
        self.property_sets_styled(oid, &element, style_for)?;
        if let (true, Some(k)) = (door_or_window, kind) {
            self.common_set_of(oid, &element, k.entity)?;
        }
        if let Some(u) = &usage {
            let g = self.guid_for(None)?;
            let root = self.root(&g);
            self.add(&format!("IFCRELASSOCIATESMATERIAL({root},$,$,({element}),{u})"));
        }

        // the element's type: a wall's or slab's build-up, or a door's, window's, column's or beam's definition
        let dims: Option<(f64, f64)> = match kind {
            Some(k) if door_or_window => {
                let hn = self.height_names(oid, k.entity)?;
                let wn = self.width_names(oid, k.entity)?;
                self.dims_of(oid, &hn, &wn)?
            }
            _ => None,
        };
        let slab_layers_key = if truthy(slab_info.get("layers")) && slab_top.is_some() { format!("/{}", layers_key(slab_info.get("layers"))) } else { String::new() };
        let type_key: Option<String> = if truthy(wall_info) {
            let layers = if truthy(wall_info.get("layers")) { format!("/{}", layers_key(wall_info.get("layers"))) } else { String::new() };
            let style = text_or(wall_info.get("style"), "Wall")?;
            Some(format!("wall:{style}/{}{layers}", template_num(wall_info.get("thickness"))))
        } else if truthy(slab_info) {
            let style = text_or(slab_info.get("style"), "Slab")?;
            Some(format!("slab:{style}/{}{slab_layers_key}", template_num(slab_info.get("thickness"))))
        } else {
            match kind {
                Some(k) if !plugin.is_empty() && ["IFCDOOR", "IFCWINDOW", "IFCCOLUMN", "IFCBEAM"].contains(&k.entity) => Some(format!("{}:{}", k.entity, self.parameters_json(oid)?)),
                _ => None,
            }
        };
        if let Some(key) = type_key {
            let type_name: String = if truthy(wall_info) {
                text_or(wall_info.get("style"), "Wall")?
            } else if truthy(slab_info) {
                text_or(slab_info.get("style"), "Slab")?
            } else if let Some((h, w)) = dims {
                format!("{plugin} {} x {}", js::num_to_string(real_num(w)), js::num_to_string(real_num(h)))
            } else {
                plugin.clone()
            };
            let el_text = if plugin.is_empty() { "$".to_string() } else { step_string(&plugin) };
            let wall_set: Option<String> = built.as_ref().map(|b| b.set.clone());
            let is_wall_element = truthy(wall_info);
            let is_slab_element = truthy(slab_info);
            let kind_owned: Option<&'static str> = kind_entity;
            let index = self.type_for(&key, |w: &mut Writer<'a>| {
                let g = w.guid_for(None)?;
                let root = w.root(&g);
                let attrs_with = |root: &str, sets: &str| format!("{root},{},$,$,{sets},$,$", step_string(&type_name));
                let attrs = attrs_with(&root, "$");
                if is_wall_element {
                    let id = w.add(&format!("IFCWALLTYPE({attrs},$,.STANDARD.)"));
                    return Ok((id, wall_set));
                }
                if is_slab_element {
                    let id = w.add(&format!("IFCSLABTYPE({attrs},$,.NOTDEFINED.)"));
                    return Ok((id, wall_set));
                }
                if kind_owned == Some("IFCDOOR") {
                    // IFC2X3 has no door type: its door style takes the operation (and a construction Rodeo doesn't keep)
                    let lining = w.lining_of(oid)?;
                    let panel = w.door_panel_of(oid)?;
                    let mut own: Vec<String> = Vec::new();
                    if let Some(l) = lining.filter(|l| !l.is_empty()) {
                        own.push(l);
                    }
                    if let Some((_, p)) = &panel {
                        if !p.is_empty() {
                            own.push(p.clone());
                        }
                    }
                    let sets = if own.is_empty() { "$".to_string() } else { format!("({})", own.join(",")) };
                    let operation = match &panel {
                        Some((op, _)) => format!(".{op}."),
                        None => ".NOTDEFINED.".to_string(),
                    };
                    let door = if is2x3 {
                        let g = w.guid_for(None)?;
                        let with = attrs_with(&w.root(&g), &sets);
                        w.add(&format!("IFCDOORSTYLE({with},{operation},.NOTDEFINED.,.T.,.T.)"))
                    } else {
                        let g = w.guid_for(None)?;
                        let with = attrs_with(&w.root(&g), &sets);
                        w.add(&format!("IFCDOORTYPE({with},{el_text},.DOOR.,{operation},$,$)"))
                    };
                    return Ok((door, None));
                }
                if kind_owned == Some("IFCWINDOW") {
                    // IFC2X3 has no window type either: a window style, its construction then its operation
                    let (sets_list, partitioning_name) = w.window_parts_of(oid)?;
                    let sets = if sets_list.is_empty() { "$".to_string() } else { format!("({})", sets_list.join(",")) };
                    let partitioning = match partitioning_name {
                        Some(p) => format!(".{p}."),
                        None => ".NOTDEFINED.".to_string(),
                    };
                    let id = if is2x3 {
                        let g = w.guid_for(None)?;
                        let with = attrs_with(&w.root(&g), &sets);
                        w.add(&format!("IFCWINDOWSTYLE({with},.NOTDEFINED.,{partitioning},.T.,.T.)"))
                    } else {
                        let g = w.guid_for(None)?;
                        let with = attrs_with(&w.root(&g), &sets);
                        w.add(&format!("IFCWINDOWTYPE({with},{el_text},.WINDOW.,{partitioning},$,$)"))
                    };
                    return Ok((id, None));
                }
                let column_or_beam = if kind_owned == Some("IFCCOLUMN") { "IFCCOLUMNTYPE" } else { "IFCBEAMTYPE" };
                Ok((w.add(&format!("{column_or_beam}({attrs},{el_text},.NOTDEFINED.)")), None))
            })?;
            self.typed[index].occurrences.push(element.clone());
        }

        // a wall whose geometry is finite gets its quantities (Qto_WallBaseQuantities)
        if truthy(wall_info) {
            let sx = num(wall_info.get("start").get("x"));
            let sy = num(wall_info.get("start").get("y"));
            let ex = num(wall_info.get("end").get("x"));
            let ey = num(wall_info.get("end").get("y"));
            let top = num(wall_info.get("top"));
            let bottom = num(wall_info.get("bottom"));
            let thickness = num(wall_info.get("thickness"));
            if [sx, sy, ex, ey, top, bottom, thickness].iter().all(|v| v.is_finite()) {
                let len = js::hypot(&[ex - sx, ey - sy]);
                let high = top - bottom;
                let thick = thickness;
                let cut: f64 = self.cuts_for(oid)?.iter().fold(0.0, |n, a| n + a);
                let net_side = js::max(0.0, len * high - cut);
                let qs = [
                    self.quantity("IFCQUANTITYLENGTH", "Length", &real(len)),
                    self.quantity("IFCQUANTITYLENGTH", "Width", &real(thick)),
                    self.quantity("IFCQUANTITYLENGTH", "Height", &real(high)),
                    self.quantity("IFCQUANTITYAREA", "GrossFootprintArea", &real((len * thick) / 1e6)),
                    self.quantity("IFCQUANTITYAREA", "GrossSideArea", &real((len * high) / 1e6)),
                    self.quantity("IFCQUANTITYVOLUME", "GrossVolume", &real((len * high * thick) / 1e9)),
                    self.quantity("IFCQUANTITYAREA", "NetSideArea", &real(net_side / 1e6)),
                    self.quantity("IFCQUANTITYVOLUME", "NetVolume", &real((net_side * thick) / 1e9)),
                ];
                let g = self.guid_for(None)?;
                let root = self.root(&g);
                let set = self.add(&format!("IFCELEMENTQUANTITY({root},'Qto_WallBaseQuantities',$,$,({}))", qs.join(",")));
                let g = self.guid_for(None)?;
                let root = self.root(&g);
                self.add(&format!("IFCRELDEFINESBYPROPERTIES({root},$,$,({element}),{set})"));
            }
        }

        // a slab's, a column's or a beam's quantities, measured from its triangles (a slab's depth is its thickness)
        if truthy(slab_info) || kind_entity == Some("IFCCOLUMN") || kind_entity == Some("IFCBEAM") {
            let tris: Vec<Vec<f64>> = pieces.iter().map(|p| p.triangles.clone()).collect();
            let m = measure_triangles(&tris);
            let rectangular = m.top > 0.0 && (m.top - m.x * m.y).abs() <= 1e-3 * m.x * m.y;
            let qs: Vec<String> = if truthy(slab_info) {
                let thickness = num(slab_info.get("thickness"));
                let width = if thickness.is_finite() && thickness > 0.0 { thickness } else { m.z };
                let mut out = vec![self.quantity("IFCQUANTITYLENGTH", "Width", &real(width))];
                if rectangular {
                    out.push(self.quantity("IFCQUANTITYLENGTH", "Length", &real(js::max(m.x, m.y))));
                    out.push(self.quantity("IFCQUANTITYLENGTH", "Depth", &real(js::min(m.x, m.y))));
                }
                out.push(self.quantity("IFCQUANTITYLENGTH", "Perimeter", &real(m.perimeter)));
                out.push(self.quantity("IFCQUANTITYAREA", "GrossArea", &real(m.top / 1e6)));
                out.push(self.quantity("IFCQUANTITYAREA", "NetArea", &real(m.top / 1e6)));
                out.push(self.quantity("IFCQUANTITYVOLUME", "GrossVolume", &real(m.volume / 1e9)));
                out.push(self.quantity("IFCQUANTITYVOLUME", "NetVolume", &real(m.volume / 1e9)));
                out
            } else {
                vec![
                    self.quantity("IFCQUANTITYLENGTH", "Length", &real(js::max_of(&[m.x, m.y, m.z]))),
                    self.quantity("IFCQUANTITYAREA", "GrossSurfaceArea", &real(m.area / 1e6)),
                    self.quantity("IFCQUANTITYVOLUME", "GrossVolume", &real(m.volume / 1e9)),
                    self.quantity("IFCQUANTITYVOLUME", "NetVolume", &real(m.volume / 1e9)),
                ]
            };
            let set_name = if truthy(slab_info) {
                "Qto_SlabBaseQuantities"
            } else if kind_entity == Some("IFCCOLUMN") {
                "Qto_ColumnBaseQuantities"
            } else {
                "Qto_BeamBaseQuantities"
            };
            let g = self.guid_for(None)?;
            let root = self.root(&g);
            let set = self.add(&format!("IFCELEMENTQUANTITY({root},'{set_name}',$,$,({}))", qs.join(",")));
            let g = self.guid_for(None)?;
            let root = self.root(&g);
            self.add(&format!("IFCRELDEFINESBYPROPERTIES({root},$,$,({element}),{set})"));
        }

        // a door's or window's size as its own quantities: its width and height from its parameters, and its area
        if let Some((h, w)) = dims {
            let set_name = if kind_entity == Some("IFCDOOR") { "Qto_DoorBaseQuantities" } else { "Qto_WindowBaseQuantities" };
            let qs = [
                self.quantity("IFCQUANTITYLENGTH", "Width", &real(w)),
                self.quantity("IFCQUANTITYLENGTH", "Height", &real(h)),
                self.quantity("IFCQUANTITYLENGTH", "Perimeter", &real(2.0 * (w + h))),
                self.quantity("IFCQUANTITYAREA", "Area", &real((w * h) / 1e6)),
            ];
            let g = self.guid_for(None)?;
            let root = self.root(&g);
            let set = self.add(&format!("IFCELEMENTQUANTITY({root},'{set_name}',$,$,({}))", qs.join(",")));
            let g = self.guid_for(None)?;
            let root = self.root(&g);
            self.add(&format!("IFCRELDEFINESBYPROPERTIES({root},$,$,({element}),{set})"));
        }

        if insert {
            // set in its wall: an opening of the wall (its faces already have the hole, so the opening has no shape of its
            // own) that the door or window fills
            if let Some(wall) = self.wall_of.get(oid).and_then(|w| st.walls.get(w)).cloned() {
                // the opening has a placement of its own: IFC2X3 lets a local placement place one product only
                let open_place = self.add(&format!("IFCLOCALPLACEMENT({},{origin})", st.place));
                let g = self.guid_for(None)?;
                let root = self.root(&g);
                let opening_tail = if is2x3 { "" } else { ",.OPENING." };
                let opening = self.add(&format!("IFCOPENINGELEMENT({root},{name_out},$,$,{open_place},$,${opening_tail})"));
                let g = self.guid_for(None)?;
                let root = self.root(&g);
                self.add(&format!("IFCRELVOIDSELEMENT({root},$,$,{wall},{opening})"));
                let g = self.guid_for(None)?;
                let root = self.root(&g);
                self.add(&format!("IFCRELFILLSELEMENT({root},$,$,{opening},{element})"));
                st.inserts.push(opening);
            }
        } else {
            st.walls.insert(oid.to_string(), element.clone());
        }

        // a part of an imported whole is aggregated under that whole (written once), not contained in the storey
        let whole = if insert { None } else { self.kept_whole_of(oid)? };
        match whole {
            Some(w) => {
                let part = WholePart { element, storey: st.id.clone(), storey_place: st.place.clone(), elevation: st.elevation };
                match wholes.at.get(&w.guid).copied() {
                    Some(i) => wholes.list[i].1.push(part),
                    None => {
                        wholes.at.insert(w.guid.clone(), wholes.list.len());
                        wholes.list.push((w, vec![part]));
                    }
                }
            }
            None => st.elements.push(element),
        }
        Ok(())
    }

    /// The cut-outs (mm²) of the doors and windows set in a wall, in the order they were set (cutsIn's list for it).
    fn cuts_for(&self, wall_id: &str) -> Result<Vec<f64>, String> {
        if self.cuts.borrow().is_none() {
            // every wall's at once, the first time (each wall read them all again: a wall-heavy drawing's walls times
            // its doors and windows)
            let all: HashMap<String, Vec<f64>> = self.cuts_in()?.into_iter().collect();
            *self.cuts.borrow_mut() = Some(all);
        }
        Ok(self.cuts.borrow().as_ref().and_then(|m| m.get(wall_id).cloned()).unwrap_or_default())
    }
}

/// JSON.stringify of a gathered value (json_of, then json::stringify, then the text) written straight into `out`, for the
/// type keys of doors, windows, columns and beams (their parametric fields: a twentieth of op 100 on a drawing of 3,170
/// objects through the tree and its code units). false, with `out` part written, where it would differ from that path: a
/// string with a lone surrogate (Str16) or an object with an array-index key (whose keys JavaScript reorders); the caller
/// takes the tree path then. undefined is null, as at the top and in an array, except in an object, where it is left out.
fn push_json(v: &Value, out: &mut String) -> bool {
    match v {
        Value::Undefined | Value::Null => out.push_str("null"),
        Value::Bool(true) => out.push_str("true"),
        Value::Bool(false) => out.push_str("false"),
        Value::Num(x) => push_json_num(*x, out),
        Value::Str(s) => push_json_str(s, out),
        Value::Str16(_) => return false,
        Value::Arr(items) => {
            out.push('[');
            for (i, x) in items.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                if !push_json(x, out) {
                    return false;
                }
            }
            out.push(']');
        }
        Value::Obj(entries) => {
            if entries.iter().any(|(k, _)| k.as_bytes().first().is_some_and(|c| c.is_ascii_digit())) {
                // a key that may be an array index: JavaScript's order (js_order) on the tree path
                return false;
            }
            out.push('{');
            let mut first = true;
            for (k, x) in entries.iter() {
                if x.is_undefined() {
                    continue;
                }
                if !first {
                    out.push(',');
                }
                first = false;
                push_json_str(k, out);
                out.push(':');
                if !push_json(x, out) {
                    return false;
                }
            }
            out.push('}');
        }
        Value::Nums(a) | Value::F64s(a) => {
            out.push('[');
            for (i, x) in a.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                push_json_num(*x, out);
            }
            out.push(']');
        }
        _ => out.push_str("null"),
    }
    true
}

/// A number as JSON.stringify writes it: String(x), or null when it is NaN or infinite.
fn push_json_num(x: f64, out: &mut String) {
    if x.is_finite() {
        out.push_str(&js::num_to_string(x));
    } else {
        out.push_str("null");
    }
}

/// A string as JSON.stringify writes it (json.rs's quote, on a string that has no lone surrogate).
fn push_json_str(s: &str, out: &mut String) {
    out.push('"');
    // a text with nothing JSON writes differently (no quote, backslash or control character) goes in whole
    if !s.bytes().any(|b| b == b'"' || b == b'\\' || b < 0x20) {
        out.push_str(s);
        out.push('"');
        return;
    }
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\u{8}' => out.push_str("\\b"),
            '\u{c}' => out.push_str("\\f"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => {
                const HEX: &[u8; 16] = b"0123456789abcdef";
                out.push_str("\\u00");
                out.push(HEX[(c as usize) >> 4] as char);
                out.push(HEX[(c as usize) & 15] as char);
            }
            c => out.push(c),
        }
    }
    out.push('"');
}

/// rodeo-codecs' joinParts(lines, "\n"), made in one piece when the file is short. A line's UTF-16 length is never more
/// than its UTF-8 length, so while the bytes of the lines and their newlines stay under joinParts' piece size
/// (16 M characters), joinParts gives the one piece lines.join("\n") and measures nothing; past that, joinParts itself.
fn join_lines(lines: &[&str]) -> Vec<String> {
    const PIECE_CHARS: usize = 16 * 1024 * 1024;
    if lines.is_empty() {
        return Vec::new();
    }
    let bytes: usize = lines.iter().map(|l| l.len() + 1).sum();
    if bytes >= PIECE_CHARS {
        return join_parts(lines, "\n");
    }
    let mut s = String::with_capacity(bytes - 1);
    for (i, l) in lines.iter().enumerate() {
        if i > 0 {
            s.push('\n');
        }
        s.push_str(l);
    }
    vec![s]
}

/// op 100: writeIfc from an IfcInput to the file's parts (a Value::Arr of strings). Whatever the module can't give to the
/// bit is handed to the TypeScript (to_typescript), which writes the file itself.
pub fn write_ifc(input: Value) -> Result<Value, String> {
    let ifc = IfcInput::from_owned(input);
    let mut w = Writer::new(&ifc);
    let parts = (|| -> Result<Vec<String>, String> {
        w.frame()?;
        w.pieces()?;
        w.write_main()
    })()
    .map_err(|e| if e.starts_with(rodeo_format::wasm::TO_TYPESCRIPT) { e } else { to_typescript(&e) })?;
    Ok(Value::Arr(parts.into_iter().map(Value::Str).collect()))
}
