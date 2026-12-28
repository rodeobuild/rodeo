//! The property sets, quantities, layer sets, types and door and window parts of write.ts (slice 6d part 2): propertySets,
//! quantity, layerSetOf, componentSetOf, typeFor, fieldsOf, parameterOf, commonSetOf, liningOf, textOf, doorPanelOf and
//! windowPartsOf, each step for step as the TypeScript writes them (the lines in the same order, the GUIDs drawn in the
//! same order). tagOf, which commonSetOf reads, is here too.

use crate::fx::HashSet;

use crate::write::{push_if_value, push_step, step_string};
use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};

use crate::num;
use crate::write::{arr, check_if_value, field_in, layers_key, opt_value, real, str_or_empty, truthy, FieldIn, Writer};
use crate::write_props::is_vw_name;

/// A material layer set made for a build-up (layerSets in write.ts): the set and its usage.
#[derive(Clone, Debug)]
pub struct LayerSet {
    pub set: String,
    pub usage: String,
}

/// A type of the file (typed in write.ts): its id, its layer set (a wall's or slab's, or none) and its occurrences.
#[derive(Clone, Debug)]
pub struct TypeEntry {
    pub id: String,
    pub set: Option<String>,
    pub occurrences: Vec<String>,
}

/// A name the writer writes into the file as text: a string is itself, a text with a lone surrogate is handed to the
/// TypeScript (its STEP string is the engine's), and anything else is none (the empty text, as `name || ...` reads it).
pub(crate) fn name_text(v: &Value) -> Result<String, String> {
    match v {
        Value::Str(s) => Ok(s.clone()),
        Value::Str16(_) => Err(to_typescript("a name with a lone surrogate")),
        _ => Ok(String::new()),
    }
}

/// A real for an optional number, or `$` when there is none.
fn opt_real(v: Option<f64>) -> String {
    match v {
        Some(x) => real(x),
        None => "$".to_string(),
    }
}

/// parameterOf (write.ts): a number parameter that is set (above zero) under one of `names`. The first field of each name
/// is the one read; it counts when its value is a finite number above zero.
pub fn parameter_of(fields: &[FieldIn], names: &[&str]) -> Option<f64> {
    for n in names {
        if let Some(f) = fields.iter().find(|f| f.name == *n) {
            if let &Value::Num(v) = f.value {
                if v.is_finite() && v > 0.0 {
                    return Some(v);
                }
            }
        }
    }
    None
}

/// textOf (write.ts): the first field of the name, when its value is a text. A text with a lone surrogate is handed to
/// the TypeScript.
pub fn text_of(fields: &[FieldIn], name: &str) -> Result<Option<String>, String> {
    match fields.iter().find(|f| f.name == name) {
        Some(f) => match &f.value {
            Value::Str(s) => Ok(Some(s.clone())),
            Value::Str16(_) => Err(to_typescript("a text with a lone surrogate")),
            _ => Ok(None),
        },
        None => Ok(None),
    }
}

impl<'a> Writer<'a> {
    /// fieldsOf (write.ts): the fields of the object's parametric record (its plug-in's parameters), or none.
    pub fn fields_of(&self, id: &str) -> Result<std::rc::Rc<Vec<FieldIn<'a>>>, String> {
        self.params_of(id)
    }

    /// tagOf (write.ts): a door's or window's tag (its ID prefix, label and suffix), or none when it has none.
    pub fn tag_of(&self, id: &str) -> Result<Option<String>, String> {
        let fields = self.fields_of(id)?;
        let mut tag = String::new();
        for n in ["IDPrefix", "IDLabel", "IDSuffix"] {
            tag.push_str(&text_of(&fields, n)?.unwrap_or_default());
        }
        let t = js::trim(&tag);
        Ok(if t.is_empty() { None } else { Some(t.to_string()) })
    }

    /// quantity (write.ts): one IfcQuantity line; no formula from IFC2X3 on.
    pub fn quantity(&mut self, entity: &str, name: &str, value: &str) -> String {
        let tail = if self.is2x3 { "" } else { ",$" };
        self.add(&format!("{entity}('{name}',$,$,{value}{tail})"))
    }

    /// layerSetOf (write.ts): a wall's or slab's material layer set of one layer as thick as the element, made once per
    /// name and thickness. None when the thickness is not a finite number above zero.
    pub fn layer_set_of(&mut self, name: &str, thickness: f64) -> Option<LayerSet> {
        if !(thickness.is_finite() && thickness > 0.0) {
            return None;
        }
        let key = format!("{}/{}", name, js::num_to_string(thickness));
        if let Some(made) = self.layer_sets.get(&key) {
            return Some(made.clone());
        }
        let is2x3 = self.is2x3;
        let n = step_string(name);
        let material = self.add(&if is2x3 { format!("IFCMATERIAL({n})") } else { format!("IFCMATERIAL({n},$,$)") });
        let layer = self.add(&if is2x3 {
            format!("IFCMATERIALLAYER({material},{},$)", real(thickness))
        } else {
            format!("IFCMATERIALLAYER({material},{},$,$,$,$,$)", real(thickness))
        });
        let set = self.add(&format!("IFCMATERIALLAYERSET(({layer}),{n}{})", if is2x3 { "" } else { ",$" }));
        let usage = self.add(&if is2x3 {
            format!("IFCMATERIALLAYERSETUSAGE({set},.AXIS2.,.POSITIVE.,0.)")
        } else {
            format!("IFCMATERIALLAYERSETUSAGE({set},.AXIS2.,.POSITIVE.,0.,$)")
        });
        let made = LayerSet { set, usage };
        self.layer_sets.insert(key, made.clone());
        Some(made)
    }

    /// componentSetOf (write.ts): a wall's or slab's component layers in one layer set, made once per build-up. Each layer
    /// with no finite thickness is left out, and an offset that is not finite is taken as zero (rule 8).
    pub fn component_set_of(&mut self, name: &str, layers: &Value, axis: &str, offset: f64) -> Result<LayerSet, String> {
        let key = format!("{}/{}/{}/{}", name, axis, js::num_to_string(offset), layers_key(layers));
        if let Some(made) = self.layer_sets.get(&key) {
            return Ok(made.clone());
        }
        let is2x3 = self.is2x3;
        let mut ids: Vec<String> = Vec::new();
        for (i, l) in arr(layers).iter().enumerate() {
            let thickness = num(l.get("thickness"));
            if !thickness.is_finite() {
                continue;
            }
            let own = name_text(l.get("name"))?;
            let component = step_string(&if own.is_empty() { format!("Component {i}") } else { own });
            let material = self.add(&if is2x3 { format!("IFCMATERIAL({component})") } else { format!("IFCMATERIAL({component},$,$)") });
            let id = self.add(&if is2x3 {
                format!("IFCMATERIALLAYER({material},{},$)", real(thickness))
            } else {
                format!("IFCMATERIALLAYER({material},{},$,$,$,$,$)", real(thickness))
            });
            ids.push(id);
        }
        let at = if offset.is_finite() { offset } else { 0.0 };
        let n = step_string(name);
        let set = self.add(&format!("IFCMATERIALLAYERSET(({}),{n}{})", ids.join(","), if is2x3 { "" } else { ",$" }));
        let usage = self.add(&if is2x3 {
            format!("IFCMATERIALLAYERSETUSAGE({set},.{axis}.,.NEGATIVE.,{})", real(at))
        } else {
            format!("IFCMATERIALLAYERSETUSAGE({set},.{axis}.,.NEGATIVE.,{},$)", real(at))
        });
        let made = LayerSet { set, usage };
        self.layer_sets.insert(key, made.clone());
        Ok(made)
    }

    /// typeFor (write.ts): the type under `key`, made by `make` (which writes its lines) the first time only. Returns its
    /// index in `typed`.
    pub fn type_for<F>(&mut self, key: &str, make: F) -> Result<usize, String>
    where
        F: FnOnce(&mut Writer<'a>) -> Result<(String, Option<String>), String>,
    {
        if let Some(&at) = self.typed_at.get(key) {
            return Ok(at);
        }
        let (id, set) = make(self)?;
        self.typed.push(TypeEntry { id, set, occurrences: Vec::new() });
        let at = self.typed.len() - 1;
        self.typed_at.insert(key.to_string(), at);
        Ok(at)
    }

    /// commonSetOf (write.ts): Pset_DoorCommon or Pset_WindowCommon from the object's own fields (its tag, FireRating and
    /// IsExternal), each only when the object has it.
    pub fn common_set_of(&mut self, id: &str, element: &str, entity: &str) -> Result<(), String> {
        let fields = self.fields_of(id)?;
        let mut props: Vec<String> = Vec::new();
        if let Some(tag) = self.tag_of(id)? {
            props.push(self.add(&format!("IFCPROPERTYSINGLEVALUE('Reference',$,IFCIDENTIFIER({}),$)", step_string(&tag))));
        }
        let fire = fields.iter().find(|f| {
            f.name == "FireRating"
                && match &f.value {
                    Value::Str(s) => !js::trim(s).is_empty(),
                    Value::Str16(_) => true,
                    _ => false,
                }
        });
        if let Some(f) = fire {
            match &f.value {
                Value::Str(s) => props.push(self.add(&format!("IFCPROPERTYSINGLEVALUE('FireRating',$,IFCLABEL({}),$)", step_string(js::trim(s))))),
                _ => return Err(to_typescript("a fire rating with a lone surrogate")),
            }
        }
        if let Some(f) = fields.iter().find(|f| f.name == "IsExternal" && matches!(f.value, Value::Bool(_))) {
            if let &Value::Bool(b) = f.value {
                props.push(self.add(&format!("IFCPROPERTYSINGLEVALUE('IsExternal',$,IFCBOOLEAN(.{}.),$)", if b { "T" } else { "F" })));
            }
        }
        if props.is_empty() {
            return Ok(());
        }
        let name = if entity == "IFCDOOR" { "Pset_DoorCommon" } else { "Pset_WindowCommon" };
        let g = self.guid_for(None)?;
        let root = self.root(&g);
        let set = self.add(&format!("IFCPROPERTYSET({root},'{name}',$,({}))", props.join(",")));
        let g2 = self.guid_for(None)?;
        let root2 = self.root(&g2);
        self.add(&format!("IFCRELDEFINESBYPROPERTIES({root2},$,$,({element}),{set})"));
        Ok(())
    }

    /// propertySets (write.ts): one property set per record with a named field, each linked to `element` by its own
    /// relation. The IFC identity record and the whole an imported part is aggregated under are skipped, as are
    /// Vectorworks' NNA_TIfc identity records.
    pub fn property_sets(&mut self, object_id: &str, element: &str) -> Result<(), String> {
        self.property_sets_styled(object_id, element, None)
    }

    /// propertySets (write.ts) with a wall's or slab's style (`(set, name)`): a record of the set takes the style as its
    /// Reference, unless the record has a Reference of its own.
    pub fn property_sets_styled(&mut self, object_id: &str, element: &str, style: Option<(&str, &str)>) -> Result<(), String> {
        let records = arr(self.records_of(object_id)?);
        for record in records {
            let name: &str = match record.get("name") {
                Value::Str(s) => s,
                Value::Str16(_) => return Err(to_typescript("a name with a lone surrogate")),
                _ => "",
            };
            let fields = arr(record.get("fields"));
            let has_global = fields.iter().any(|f| f.get("name").as_str() == Some("GlobalId"));
            if (name == "IFC" || name == "IFC whole") && has_global {
                continue;
            }
            if is_vw_name(name) {
                continue;
            }
            let mut props: Vec<String> = Vec::with_capacity(fields.len());
            // the names written so far, borrowed from the record (a name is left out once it has been written)
            let mut named: HashSet<&str> = HashSet::with_capacity_and_hasher(fields.len(), Default::default());
            if let Some((set, style_name)) = style {
                let own_reference = fields.iter().any(|f| {
                    f.get("name").as_str() == Some("Reference") && f.get("kind").as_str() == Some("text") && matches!(f.get("value"), Value::Str(v) if !v.is_empty())
                });
                if name == set && !own_reference {
                    let mut text = String::new();
                    push_step(&mut text, style_name);
                    props.push(self.add(&format!("IFCPROPERTYSINGLEVALUE('Reference',$,IFCIDENTIFIER({text}),$)")));
                }
            }
            for f in fields {
                let fname: &str = match f.get("name") {
                    Value::Str(s) => s,
                    Value::Str16(_) => return Err(to_typescript("a name with a lone surrogate")),
                    _ => "",
                };
                if fname.is_empty() || named.contains(fname) {
                    continue;
                }
                let (kind, value) = (f.get("kind").as_str(), f.get("value"));
                // an empty text is left out (write.ts): it is a value the drawing doesn't have. Skipped before the name is
                // taken, so a later field of the same name can still be written
                if kind == Some("text") && matches!(value, Value::Str(s) if s.is_empty()) {
                    continue;
                }
                check_if_value(value)?;
                // the value written into the line itself (push_if_value), not into a String of its own
                let size = fname.len() + value.as_str().map_or(24, str::len) + 48;
                let id = self.add_with(
                    |line| {
                        line.push_str("IFCPROPERTYSINGLEVALUE(");
                        push_step(line, fname);
                        line.push_str(",$,");
                        push_if_value(line, kind, value);
                        line.push_str(",$)");
                    },
                    size,
                );
                props.push(id);
                named.insert(fname);
            }
            if props.is_empty() {
                continue;
            }
            let set_name = if name.is_empty() { "Record" } else { name };
            let g = self.guid_for(None)?;
            let root = self.root(&g);
            let size = root.len() + set_name.len() + props.iter().map(|p| p.len() + 1).sum::<usize>() + 32;
            let set = self.add_with(
                |line| {
                    line.push_str("IFCPROPERTYSET(");
                    line.push_str(&root);
                    line.push(',');
                    push_step(line, set_name);
                    line.push_str(",$,(");
                    for (k, p) in props.iter().enumerate() {
                        if k > 0 {
                            line.push(',');
                        }
                        line.push_str(p);
                    }
                    line.push_str("))");
                },
                size,
            );
            let g2 = self.guid_for(None)?;
            let root2 = self.root(&g2);
            self.add_with(
                |line| {
                    line.push_str("IFCRELDEFINESBYPROPERTIES(");
                    line.push_str(&root2);
                    line.push_str(",$,$,(");
                    line.push_str(element);
                    line.push_str("),");
                    line.push_str(&set);
                    line.push(')');
                },
                root2.len() + element.len() + set.len() + 40,
            );
        }
        Ok(())
    }

    /// liningOf (write.ts): a door's lining (IfcDoorLiningProperties); none for a door with neither jamb parameter.
    pub fn lining_of(&mut self, id: &str) -> Result<Option<String>, String> {
        let fields = self.fields_of(id)?;
        let depth = parameter_of(&fields, &["JambDepth"]);
        let thickness = parameter_of(&fields, &["JambWidth"]);
        if depth.is_none() && thickness.is_none() {
            return Ok(None);
        }
        let after = if self.is2x3 { 9 } else { 11 };
        let mut values = vec![opt_real(depth), opt_real(thickness)];
        values.extend(std::iter::repeat("$".to_string()).take(after));
        let g = self.guid_for(None)?;
        let root = self.root(&g);
        Ok(Some(self.add(&format!("IFCDOORLININGPROPERTIES({root},'Lining',$,{})", values.join(",")))))
    }

    /// doorPanelOf (write.ts): the operation and panel of a single swing door hinged and swinging as Vectorworks' export
    /// shows (SINGLE_SWING_LEFT with one IfcDoorPanelProperties), or none.
    pub fn door_panel_of(&mut self, id: &str) -> Result<Option<(String, String)>, String> {
        let fields = self.fields_of(id)?;
        if text_of(&fields, "Configuration")?.as_deref() != Some("Swing") || text_of(&fields, "SwingOperation")?.as_deref() != Some("Single") {
            return Ok(None);
        }
        let side = text_of(&fields, "SwingHingeSide")?;
        let way = text_of(&fields, "SwingDirection")?;
        let hinged = (side.as_deref() == Some("Left") && way.as_deref() == Some("In")) || (side.as_deref() == Some("Right") && way.as_deref() == Some("Out"));
        if !hinged {
            return Ok(None);
        }
        let depth = parameter_of(&fields, &["DoorThickness"]);
        let g = self.guid_for(None)?;
        let root = self.root(&g);
        let panel = self.add(&format!("IFCDOORPANELPROPERTIES({root},'Panel',$,{},.SWINGING.,$,.MIDDLE.,$)", opt_real(depth)));
        Ok(Some(("SINGLE_SWING_LEFT".to_string(), panel)))
    }

    /// windowPartsOf (write.ts): a window's lining and, for a casement with its hinge off, its single panel and partitioning.
    pub fn window_parts_of(&mut self, id: &str) -> Result<(Vec<String>, Option<&'static str>), String> {
        let fields = self.fields_of(id)?;
        let mut sets: Vec<String> = Vec::new();
        let depth = parameter_of(&fields, &["JambDepth"]);
        let thickness = parameter_of(&fields, &["JambWidth"]);
        if depth.is_some() || thickness.is_some() {
            let mut values = vec![opt_real(depth), opt_real(thickness)];
            values.extend(std::iter::repeat("$".to_string()).take(if self.is2x3 { 7 } else { 10 }));
            let g = self.guid_for(None)?;
            let root = self.root(&g);
            sets.push(self.add(&format!("IFCWINDOWLININGPROPERTIES({root},'Lining',$,{})", values.join(","))));
        }
        let configured = text_of(&fields, "Configuration")?.as_deref() == Some("Casement") && text_of(&fields, "SashOperation")?.as_deref() == Some("Casement");
        let hinge_off = fields.iter().find(|f| f.name == "HingeDirection").map(|f| matches!(f.value, Value::Bool(false))).unwrap_or(false);
        let casement = configured && hinge_off;
        if casement {
            let g = self.guid_for(None)?;
            let root = self.root(&g);
            sets.push(self.add(&format!("IFCWINDOWPANELPROPERTIES({root},'Panel',$,.SIDEHUNGRIGHTHAND.,.MIDDLE.,$,$,$)")));
        }
        Ok((sets, if casement { Some("SINGLE_PANEL") } else { None }))
    }
}

fn ids_in(input: &Value, key: &str) -> Vec<String> {
    arr(input.get(key)).iter().map(str_or_empty).collect()
}

fn pair(a: &'static str, av: Value, b: &'static str, bv: Value) -> Value {
    Value::Obj(Obj::new().set(a, av).set(b, bv).0)
}

/// The step-3 probes (ops 79 to 90 in write.rs's dispatcher): each method on the given objects or cases, in order, on one
/// writer. The result is `{result, added}`: what the calls returned, and the lines they added after the frame.
pub fn probe_sets(op: u32, input: &Value, w: &mut Writer<'_>) -> Result<Value, String> {
    let base = w.lines.len();
    let mut out: Vec<Value> = Vec::new();
    match op {
        79 => {
            for c in arr(input.get("cases")) {
                w.property_sets(&str_or_empty(c.get("objectId")), &str_or_empty(c.get("element")))?;
                out.push(Value::Null);
            }
        }
        80 => {
            for c in arr(input.get("cases")) {
                let line = w.quantity(&str_or_empty(c.get("entity")), &str_or_empty(c.get("name")), &str_or_empty(c.get("value")));
                out.push(Value::Str(line));
            }
        }
        81 => {
            for c in arr(input.get("cases")) {
                let name = name_text(c.get("name"))?;
                out.push(match w.layer_set_of(&name, num(c.get("thickness"))) {
                    Some(m) => pair("set", Value::Str(m.set), "usage", Value::Str(m.usage)),
                    None => Value::Null,
                });
            }
        }
        82 => {
            for c in arr(input.get("cases")) {
                let name = name_text(c.get("name"))?;
                let m = w.component_set_of(&name, c.get("layers"), &str_or_empty(c.get("axis")), num(c.get("offset")))?;
                out.push(pair("set", Value::Str(m.set), "usage", Value::Str(m.usage)));
            }
        }
        83 => {
            for c in arr(input.get("cases")) {
                let key = name_text(c.get("key"))?;
                let with_set = truthy(c.get("withSet"));
                let at = w.type_for(&key, |w| {
                    let id = w.add(&format!("IFCTYPEPROBE({})", step_string(&key)));
                    let set = if with_set { Some(w.add(&format!("IFCMATERIALLAYERSET((),{},$)", step_string(&key)))) } else { None };
                    Ok((id, set))
                })?;
                let t = w.typed[at].clone();
                out.push(Value::Obj(
                    Obj::new()
                        .set("id", Value::Str(t.id))
                        .set("set", opt_value(t.set))
                        .set("occurrences", Value::Arr(t.occurrences.into_iter().map(Value::Str).collect()))
                        .0,
                ));
            }
        }
        84 => {
            for id in ids_in(input, "ids") {
                let fields = w.fields_of(&id)?;
                out.push(Value::Arr(fields.iter().map(|f| pair("name", Value::Str(f.name.to_string()), "value", f.value.clone())).collect()));
            }
        }
        85 => {
            for c in arr(input.get("cases")) {
                let fields: Vec<FieldIn> = arr(c.get("fields")).iter().map(field_in).collect();
                let names: Vec<String> = arr(c.get("names")).iter().map(str_or_empty).collect();
                let refs: Vec<&str> = names.iter().map(|s| s.as_str()).collect();
                out.push(match parameter_of(&fields, &refs) {
                    Some(x) => Value::Num(x),
                    None => Value::Null,
                });
            }
        }
        86 => {
            for c in arr(input.get("cases")) {
                w.common_set_of(&str_or_empty(c.get("objectId")), &str_or_empty(c.get("element")), &str_or_empty(c.get("entity")))?;
                out.push(Value::Null);
            }
        }
        87 => {
            for id in ids_in(input, "ids") {
                out.push(opt_value(w.lining_of(&id)?));
            }
        }
        88 => {
            for c in arr(input.get("cases")) {
                let fields: Vec<FieldIn> = arr(c.get("fields")).iter().map(field_in).collect();
                out.push(opt_value(text_of(&fields, &str_or_empty(c.get("name")))?));
            }
        }
        89 => {
            for id in ids_in(input, "ids") {
                out.push(match w.door_panel_of(&id)? {
                    Some((operation, panel)) => pair("operation", Value::Str(operation), "panel", Value::Str(panel)),
                    None => Value::Null,
                });
            }
        }
        90 => {
            for id in ids_in(input, "ids") {
                let (sets, partitioning) = w.window_parts_of(&id)?;
                out.push(Value::Obj(
                    Obj::new()
                        .set("sets", Value::Arr(sets.into_iter().map(Value::Str).collect()))
                        .set("partitioning", opt_value(partitioning.map(String::from)))
                        .0,
                ));
            }
        }
        _ => return Err(format!("no property-set operation {op}")),
    }
    let added: Vec<Value> = w.lines[base..].iter().map(|l| Value::Str(l.clone())).collect();
    Ok(Value::Obj(Obj::new().set("result", Value::Arr(out)).set("added", Value::Arr(added)).0))
}
